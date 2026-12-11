import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { admin } from "better-auth/plugins";
import type { StaffUser } from "@/lib/contracts";
import { db, type Transaction } from "./db";
import { fail } from "./http";
import { account, session, user, verification } from "./schema";

function createAuth(connection: typeof db | Transaction = db) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("BETTER_AUTH_SECRET requires at least 32 characters");
  const url = process.env.APP_URL || "http://localhost:3000";
  return betterAuth({
    appName: "瑜伽训练档案",
    baseURL: url,
    secret,
    database: drizzleAdapter(connection, { provider: "pg", transaction: connection === db, schema: { user, session, account, verification } }),
    trustedOrigins: [new URL(url).origin],
    disabledPaths: ["/sign-up/email"],
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12 },
    user: { additionalFields: { login_alias: { type: "string", required: false, unique: true, input: false, returned: false } } },
    plugins: [admin({ defaultRole: "user" })],
    advanced: {
      useSecureCookies: url.startsWith("https:"),
      ipAddress: process.env.TRUSTED_PROXY_IPS
        ? {
            trustedProxies: process.env.TRUSTED_PROXY_IPS.split(",").map((entry) => entry.trim()).filter(Boolean),
            ipAddressHeaders: ["x-forwarded-for", "x-real-ip"],
          }
        : process.env.TRUST_X_REAL_IP === "1"
          ? { ipAddressHeaders: ["x-real-ip"] }
          : { ipAddressHeaders: [] },
    },
  });
}

let staffAuth: ReturnType<typeof createAuth> | undefined;
export function getStaffAuth(transaction?: Transaction) {
  if (transaction) return createAuth(transaction);
  return staffAuth ??= createAuth();
}

export function staffView(value: Pick<typeof user.$inferSelect, "id" | "name" | "email" | "role">): StaffUser {
  return { id: value.id, name: value.name, email: value.email, role: value.role === "admin" ? "admin" : "teacher" };
}

export async function readStaff(headers: Headers) {
  const current = await getStaffAuth().api.getSession({ headers });
  if (!current?.user || current.user.banned) return null;
  return staffView({ ...current.user, role: current.user.role ?? "user" });
}

export async function requireStaff(headers: Headers) {
  const actor = await readStaff(headers);
  if (!actor) fail(401, "请先登录");
  return actor;
}

export function requireAdmin(actor: StaffUser) {
  if (actor.role !== "admin") fail(403, "此操作需要管理员权限");
}
