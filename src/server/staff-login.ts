import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getStaffAuth } from "./auth";
import { db } from "./db";
import { parseJson } from "./http";
import { user } from "./schema";

const defaultStudioLabel = "禅逸瑜伽";

export function loginStudio() {
  return { label: process.env.YOGA_STUDIO_NAME?.trim() || defaultStudioLabel };
}

function normalizeStaffAlias(value: string) {
  const normalized = value.normalize("NFKC").trim().toLowerCase();
  const phone = normalized.replace(/[\s()-]/g, "");
  if (/^(?:\+?86)?1\d{10}$/.test(phone)) return phone.slice(-11);
  if (/^\+[1-9]\d{6,14}$/.test(phone)) return phone;
  return /^[a-z0-9][a-z0-9_-]{2,31}$/.test(normalized) ? normalized : null;
}

export const staffAliasInput = z.string().trim().max(64)
  .transform((value) => value ? normalizeStaffAlias(value) ?? "" : null)
  .refine((value) => value !== "", "请输入有效的手机号或员工编号").nullable().optional();

const staffSignInInput = z.object({
  identifier: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(128),
  remember_me: z.boolean(),
});

export async function signInStaff(request: Request) {
  const { identifier, password, remember_me: rememberMe } = await parseJson(request, staffSignInInput);
  const normalized = identifier.normalize("NFKC").trim().toLowerCase();
  let email: string | undefined;
  if (z.email().safeParse(normalized).success) {
    email = normalized;
  } else {
    const loginAlias = normalizeStaffAlias(normalized);
    if (loginAlias) {
      const [account] = await db.select({ email: user.email }).from(user).where(eq(user.login_alias, loginAlias));
      email = account?.email;
    }
  }
  // Unknown identifiers follow the same failure and rate-limit path as an unknown email.
  email ??= `${randomUUID()}@staff.invalid`;
  const target = new URL(request.url);
  target.pathname = "/api/auth/sign-in/email";
  target.search = "";
  const headers = new Headers(request.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  return getStaffAuth().handler(new Request(target, {
    method: "POST", headers, signal: request.signal, body: JSON.stringify({ email, password, rememberMe }),
  }));
}
