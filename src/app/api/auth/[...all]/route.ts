import { getStaffAuth } from "@/server/auth";
import { HttpError, json } from "@/server/http";
import { signInStaff } from "@/server/staff-login";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request) {
  const path = new URL(request.url).pathname;
  if (path === "/api/auth/sign-in/staff" && request.method === "POST") {
    try {
      return await signInStaff(request);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error("Staff sign-in failed", error instanceof Error ? error.name : "UnknownError");
      return json({ error: "登录暂时不可用，请稍后重试。" }, 500);
    }
  }
  if (!["/api/auth/sign-in/email", "/api/auth/sign-out", "/api/auth/get-session"].includes(path)) {
    return json({ error: "此身份操作不可用" }, 404);
  }
  return getStaffAuth().handler(request);
}

export { handle as GET, handle as POST };
