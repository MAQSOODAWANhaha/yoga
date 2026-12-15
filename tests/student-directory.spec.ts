import { randomInt, randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import type { StudentDirectoryEntry } from "../src/lib/student-directory";
import type { StudentDetail } from "../src/lib/contracts";

async function success<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), response.url()).toBe(true);
  return response.json() as Promise<T>;
}

async function signIn(api: APIRequestContext, email: string, password: string) {
  const response = await api.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(response.ok(), "Staff login").toBe(true);
}

test("student directory preserves roles and adapts the table to mobile cards", async ({ playwright, browser, baseURL }, testInfo) => {
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword || !baseURL) throw new Error("Provide the isolated E2E environment");

  const stamp = randomUUID().slice(0, 8);
  const password = randomUUID();
  const ownerEmail = `directory-owner-${stamp}@example.test`;
  const otherEmail = `directory-other-${stamp}@example.test`;
  const activeName = `采集样例 ${stamp}`;
  const archivedName = `归档样例 ${stamp}`;
  const otherName = `其他教练样例 ${stamp}`;
  const phoneTail = String(randomInt(1000, 10000));
  const phone = `1990000${phoneTail}`;
  const [admin, teacher, other] = await Promise.all([
    playwright.request.newContext({ baseURL }),
    playwright.request.newContext({ baseURL }),
    playwright.request.newContext({ baseURL }),
  ]);

  try {
    await signIn(admin, adminEmail, adminPassword);
    await success(await admin.post("/api/teachers", { data: { email: ownerEmail, name: `目录教练 ${stamp}`, password } }));
    await success(await admin.post("/api/teachers", { data: { email: otherEmail, name: `其他教练 ${stamp}`, password } }));
    await signIn(teacher, ownerEmail, password);
    await signIn(other, otherEmail, password);

    const { student: archived } = await success<{ student: { id: string } }>(
      await teacher.post("/api/students", { data: { name: archivedName } }),
    );
    const archivePath = `/api/students/${archived.id}/archive`;
    expect((await other.patch(archivePath, { data: { archived: true } })).status()).toBe(404);
    expect((await admin.patch(archivePath, { data: { archived: true } })).status()).toBe(403);
    expect(await success(await teacher.patch(archivePath, { data: { archived: true } }))).toEqual({ archived: true });
    const { student: unrelated } = await success<{ student: { id: string } }>(
      await other.post("/api/students", { data: { name: otherName, phone } }),
    );

    const context = await browser.newContext({ storageState: await teacher.storageState(), viewport: { width: 1280, height: 1024 } });
    try {
      const page = await context.newPage();
      await page.goto("/workspace");
      await expect(page.getByRole("heading", { name: "学生档案列表", exact: true })).toBeVisible();
      const desktopNav = page.getByRole("navigation", { name: "主导航" });
      const initialHeaderRect = await page.evaluate(() => {
        const header = document.querySelector("header")!;
        (window as unknown as { __workspaceHeader?: Element }).__workspaceHeader = header;
        const rect = header.getBoundingClientRect();
        return { x: rect.x, width: rect.width };
      });
      await desktopNav.getByRole("link", { name: "体态评估", exact: true }).click();
      await expect(page).toHaveURL(/\/workspace\/assessment\/new$/);
      await expect(page.getByRole("heading", { name: "会员身体信息", exact: true })).toBeVisible();
      expect(await page.evaluate(() => {
        const header = document.querySelector("header");
        const rect = header?.getBoundingClientRect();
        return {
          sameNode: header === (window as unknown as { __workspaceHeader?: Element }).__workspaceHeader,
          x: rect?.x,
          width: rect?.width,
        };
      })).toEqual({ sameNode: true, x: initialHeaderRect.x, width: initialHeaderRect.width });
      await desktopNav.getByRole("link", { name: "学生档案", exact: true }).click();
      await expect(page).toHaveURL(/\/workspace$/);
      expect(await page.evaluate(() => {
        const header = document.querySelector("header");
        const rect = header?.getBoundingClientRect();
        return {
          sameNode: header === (window as unknown as { __workspaceHeader?: Element }).__workspaceHeader,
          x: rect?.x,
          width: rect?.width,
        };
      })).toEqual({ sameNode: true, x: initialHeaderRect.x, width: initialHeaderRect.width });
      await desktopNav.getByRole("link", { name: "体态评估", exact: true }).click();
      await expect(page).toHaveURL(/\/workspace\/assessment\/new$/);
      await page.getByRole("group", { name: "客户身份", exact: true }).getByRole("button", { name: "正式会员", exact: true }).click();
      await page.getByLabel("会员姓名", { exact: true }).fill(activeName);
      await page.getByLabel("联系手机号（选填）", { exact: true }).fill(phone);
      await page.getByRole("button", { name: "保存资料", exact: true }).click();
      await expect(page).toHaveURL(/\/workspace\/students\/[\da-f-]+\/intake\/[\da-f-]+$/);
      await expect(page.getByRole("heading", { name: "会员身体信息", exact: true })).toBeVisible();
      await page.goto("/workspace");
      await page.addStyleTag({ content: "nextjs-portal { display: none }" });

      const readDirectory = (api: APIRequestContext) => api.get("/api/students")
        .then((response) => success<{ students: StudentDirectoryEntry[] }>(response));
      const { students: owned } = await readDirectory(teacher);
      const active = owned.find((entry) => entry.name === activeName)!;
      expect(owned).toHaveLength(2);
      expect(active).toMatchObject({ phone_display: `199****${phoneTail}`, phone_last4: phoneTail, status: "pending-capture" });
      expect(active).not.toHaveProperty("phone");
      expect(owned.find((entry) => entry.id === archived.id)?.status).toBe("archived");
      expect((await readDirectory(other)).students.map((entry) => entry.id)).toEqual([unrelated.id]);
      expect((await readDirectory(admin)).students.map((entry) => entry.id)).toEqual(expect.arrayContaining([active.id, archived.id, unrelated.id]));
      expect((await other.get(`/api/students/${active.id}`)).status()).toBe(404);

      const table = page.getByRole("table");
      const activeRow = table.getByRole("row").filter({ hasText: activeName });
      const archivedRow = table.getByRole("row").filter({ hasText: archivedName });
      const headings = table.getByRole("columnheader");
      const cells = activeRow.getByRole("cell");
      await expect(headings).toHaveText(["会员信息", "身体指标", "核心体态问题", "课程进度", "业务状态", "最近评估", "操作"]);
      await expect(cells).toHaveCount(7);
      await expect(page.locator(`a[href="/workspace/students/${active.id}"]`)).toHaveCount(0);
      await expect(page.locator(`a[href="/workspace/students/${archived.id}"]`)).toHaveCount(0);
      for (let position = 0; position < 7; position += 1) {
        const headerBox = (await headings.nth(position).boundingBox())!;
        const cellBox = (await cells.nth(position).boundingBox())!;
        expect(Math.abs(headerBox.x - cellBox.x)).toBeLessThan(2);
        expect(Math.abs(headerBox.width - cellBox.width)).toBeLessThan(2);
      }

      await expect(activeRow.getByText(`199****${phoneTail}`, { exact: true })).toBeVisible();
      const search = page.getByRole("searchbox", { name: "搜索学生", exact: true });
      await search.fill(phoneTail);
      await expect(activeRow).toBeVisible();
      await expect(archivedRow).toHaveCount(0);
      await expect(table.getByRole("row").filter({ hasText: otherName })).toHaveCount(0);
      await search.fill("");
      await expect(archivedRow).toBeVisible();
      const filters = page.getByRole("group", { name: "按业务状态筛选", exact: true });
      await filters.getByRole("button", { name: /^待采集/ }).click();
      await expect(activeRow).toBeVisible();
      await expect(archivedRow).toHaveCount(0);
      await filters.getByRole("button", { name: /^已结课/ }).click();
      await expect(activeRow).toHaveCount(0);
      await expect(archivedRow).toBeVisible();
      await filters.getByRole("button", { name: /^全部/ }).click();

      const mobileList = page.getByRole("region", { name: "会员档案卡片列表", exact: true });
      const activeCard = mobileList.getByRole("article").filter({ hasText: activeName });
      const archivedCard = mobileList.getByRole("article").filter({ hasText: archivedName });
      const mobileNavigation = page.getByRole("navigation", { name: "手机端底部导航", exact: true });

      for (const { width, height } of [{ width: 1280, height: 1024 }, { width: 768, height: 1024 }, { width: 390, height: 956 }, { width: 320, height: 760 }]) {
        await page.setViewportSize({ width, height });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        if (width === 390 || width === 320) {
          await expect(table).toBeHidden();
          await expect(activeCard).toBeVisible();
          await expect(archivedCard).toBeVisible();
          const cards = [(await activeCard.boundingBox())!, (await archivedCard.boundingBox())!].sort((a, b) => a.y - b.y);
          expect(Math.abs(cards[0].x - cards[1].x)).toBeLessThan(2);
          expect(cards[1].y).toBeGreaterThanOrEqual(cards[0].y + cards[0].height);
          await expect(mobileNavigation.getByRole("link", { name: /客户跟踪/ })).toBeVisible();
          await expect(mobileNavigation.getByRole("link", { name: "学生档案", exact: true })).toBeVisible();
          await expect(mobileNavigation.getByRole("link", { name: "体态评估", exact: true })).toBeVisible();
          await expect(page.getByRole("button", { name: "我的", exact: true })).toBeVisible();
        }
        if (process.env.YOGA_CAPTURE_LAYOUT === "1") {
          await page.evaluate(async () => {
            await document.fonts.ready;
            window.scrollTo({ top: 0, left: 0, behavior: "instant" });
            await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          });
          const path = testInfo.outputPath(`student-directory-${width}.png`);
          await page.screenshot({ path, fullPage: true, animations: "disabled" });
          await testInfo.attach(`student-directory-${width}`, { path, contentType: "image/png" });
        }
      }

      await page.setViewportSize({ width: 390, height: 956 });
      await mobileNavigation.getByRole("link", { name: "体态评估", exact: true }).click({ timeout: 10_000 });
      await expect(page).toHaveURL(/\/workspace\/assessment\/new$/);
      await page.goto("/workspace");
      await filters.getByRole("button", { name: /待采/ }).click();
      await expect(activeCard).toBeVisible();
      await expect(archivedCard).toHaveCount(0);
      await mobileNavigation.getByRole("link", { name: "学生档案", exact: true }).click({ timeout: 10_000 });
      await expect(archivedCard).toBeVisible();
      await page.getByRole("button", { name: "我的", exact: true }).click({ timeout: 10_000 });
      const account = page.getByRole("dialog", { name: "我的", exact: true });
      await expect(account.getByText(`目录教练 ${stamp}`, { exact: true })).toBeVisible();
      await expect(account.getByRole("link", { name: "服务配置", exact: true })).toHaveCount(0);
      await account.getByRole("button", { name: "关闭", exact: true }).click();

      expect(active.pending_assessment_id).toBeTruthy();
      await activeCard.getByRole("button", { name: "采集照片", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/workspace/students/${active.id}/intake/${active.pending_assessment_id}$`));
      await expect(page.getByRole("heading", { name: "会员身体信息", exact: true })).toBeVisible();
      const { assessments } = await success<StudentDetail>(await teacher.get(`/api/students/${active.id}`));
      expect(assessments).toHaveLength(1);
      expect(assessments[0]).toMatchObject({ kind: "initial", task: null });
    } finally {
      await context.close();
    }
  } finally {
    await Promise.all([admin.dispose(), teacher.dispose(), other.dispose()]);
  }
});
