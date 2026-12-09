export class RequestError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = "RequestError";
  }
}

export async function request<T = unknown>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...options });
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    const reason = body as { message?: string; error?: string | { message?: string } } | undefined;
    const message = reason?.message ??
      (typeof reason?.error === "string" ? reason.error : reason?.error?.message);
    throw new RequestError(message ?? "请求失败，请稍后重试。", response.status);
  }
  return body as T;
}

export function send<T = unknown>(path: string, method: string, data?: unknown) {
  return request<T>(path, {
    method,
    ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  });
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "操作失败，请稍后重试。";
}
