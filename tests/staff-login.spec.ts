import { randomUUID } from "node:crypto";
import { expect, test, type APIResponse, type BrowserContext, type Page } from "@playwright/test";

async function success<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), response.url()).toBe(true);
  return response.json() as Promise<T>;
}

function loginFields(page: Page) {
  return {
    identifier: page.getByLabel("手机号 / 教练工号", { exact: true }),
    password: page.getByLabel("登录密码", { exact: true }),
    remember: page.getByRole("checkbox", { name: /保持登录/ }),
    submit: page.getByRole("button", { name: "登录工作台", exact: true }),
  };
}

async function assertLogin(page: Page, context: BrowserContext, expected: {
  identifier: string;
  email: string;
  rememberMe: boolean;
}) {
  const pending = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/auth/sign-in/staff");
  await loginFields(page).submit.click();
  const payload = (await pending).postDataJSON();
  const { identifier, rememberMe } = payload;
  expect(Object.keys(payload).sort()).toEqual(["identifier", "password", "rememberMe"]);
  expect({ identifier, rememberMe }).toEqual({ identifier: expected.identifier, rememberMe: expected.rememberMe });
  await expect(page).toHaveURL(/\/workspace$/);
  const { user } = await success<{ user: { email: string; role: string } }>(await context.request.get("/api/me"));
  expect(user).toMatchObject({ email: expected.email, role: "teacher" });
  const session = (await context.cookies()).find((cookie) => cookie.name.endsWith("session_token"));
  expect(session?.httpOnly).toBe(true);
  if (expected.rememberMe) expect(session?.expires).toBeGreaterThan(Date.now() / 1000);
  else expect(session?.expires).toBe(-1);
}

test("responsive staff login authenticates by alias and remembers only on request", async ({ playwright, browser, baseURL }, testInfo) => {
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword || !baseURL) throw new Error("Provide the isolated E2E environment");

  const stamp = randomUUID().slice(0, 8);
  const email = `login-${stamp}@example.test`;
  const alias = `QA-${stamp.toUpperCase()}`;
  const password = randomUUID();
  const admin = await playwright.request.newContext({ baseURL });
  const remembered = await browser.newContext({ viewport: { width: 1280, height: 1024 } });
  const sessionOnly = await browser.newContext({ viewport: { width: 390, height: 884 }, isMobile: true, hasTouch: true });

  try {
    expect((await admin.post("/api/auth/sign-in/email", { data: { email: adminEmail, password: adminPassword } })).ok()).toBe(true);
    const { user: teacher } = await success<{ user: { loginAlias: string } }>(await admin.post("/api/teachers", {
      data: { email, loginAlias: alias, name: `登录验收 ${stamp}`, password },
    }));
    expect(teacher.loginAlias).toBe(alias.toLowerCase());

    const page = await remembered.newPage();
    await page.goto("/login");
    await page.addStyleTag({ content: "nextjs-portal { display: none }" });
    const fields = loginFields(page);
    await expect(page.locator("select")).toHaveCount(0);
    for (const { width, height } of [{ width: 1280, height: 1024 }, { width: 768, height: 1024 }, { width: 390, height: 884 }, { width: 320, height: 760 }]) {
      await page.setViewportSize({ width, height });
      await expect(page.getByText("请使用门店教练账号或绑定手机号登录", { exact: true })).toBeVisible();
      if (width <= 390) {
        await expect(page.getByText("融合三视角站姿采集与 AI 体态链路分析，让每一次体态评估与周期规划都有据可依。", { exact: true })).toBeVisible();
      }
      await expect(fields.identifier).toBeVisible();
      await expect(fields.password).toBeVisible();
      await expect(fields.remember).toBeVisible();
      await expect(fields.submit).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (process.env.YOGA_CAPTURE_LAYOUT === "1" && (width === 1280 || width === 390)) {
        await page.evaluate(async () => {
          await document.fonts.ready;
          window.scrollTo({ top: 0, left: 0, behavior: "instant" });
          await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        });
        const path = testInfo.outputPath(`staff-login-${width}.png`);
        await page.screenshot({ path, fullPage: true, animations: "disabled" });
        await testInfo.attach(`staff-login-${width}`, { path, contentType: "image/png" });
      }
    }

    await page.setViewportSize({ width: 1280, height: 1024 });
    const forgot = page.getByRole("button", { name: "忘记密码？", exact: true });
    await forgot.click();
    await expect(forgot).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText("请联系所属门店店长核对账号并重置登录密码。", { exact: true })).toBeVisible();
    await forgot.click();
    await fields.identifier.fill(alias);
    await fields.password.fill(randomUUID());
    const showPassword = page.getByRole("button", { name: "显示或隐藏密码", exact: true });
    await expect(fields.password).toHaveAttribute("type", "password");
    await showPassword.click();
    await expect(showPassword).toHaveAttribute("aria-pressed", "true");
    await expect(fields.password).toHaveAttribute("type", "text");
    await showPassword.click();
    await expect(showPassword).toHaveAttribute("aria-pressed", "false");
    await expect(fields.password).toHaveAttribute("type", "password");
    await fields.submit.click();
    await expect(page.getByText("账号或密码不正确。", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
    expect((await remembered.request.get("/api/me")).status()).toBe(401);
    expect((await remembered.cookies()).some((cookie) => cookie.name.endsWith("session_token"))).toBe(false);

    await fields.password.fill(password);
    await fields.remember.check();
    await assertLogin(page, remembered, { identifier: alias, email, rememberMe: true });

    const mobile = await sessionOnly.newPage();
    await mobile.goto("/login");
    const mobileFields = loginFields(mobile);
    await expect(mobile.locator("select")).toHaveCount(0);
    await mobileFields.identifier.fill(email);
    await mobileFields.password.fill(password);
    await mobileFields.remember.uncheck();
    await assertLogin(mobile, sessionOnly, { identifier: email, email, rememberMe: false });
  } finally {
    await Promise.all([remembered.close(), sessionOnly.close(), admin.dispose()]);
  }
});
