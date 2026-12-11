import { NextResponse } from "next/server";
import { z } from "zod";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function fail(status: number, message: string): never {
  throw new HttpError(status, message);
}

export function json(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function parseJson<T extends z.ZodType>(request: Request, schema: T): Promise<z.output<T>> {
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    fail(415, "请提交 JSON 数据");
  }
  if (Number(request.headers.get("content-length")) > 120_000) fail(413, "提交的资料过大");
  let value: unknown;
  try {
    const text = await request.text();
    if (text.length > 120_000) fail(413, "提交的资料过大");
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    fail(400, "提交的数据格式有误");
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join(".");
    fail(400, field ? `请核对字段 ${field}` : "请核对提交内容");
  }
  return result.data;
}

export function verifyOrigin(request: Request) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") fail(403, "此来源无法执行当前操作");
  const expected = new URL(process.env.APP_URL || request.url).origin;
  const origin = request.headers.get("origin");
  if (origin) {
    if (origin !== expected) fail(403, "此来源无法执行当前操作");
    return;
  }
  const referer = request.headers.get("referer");
  if (referer) {
    let refererOrigin: string;
    try {
      refererOrigin = new URL(referer).origin;
    } catch {
      fail(403, "此来源无法执行当前操作");
    }
    if (refererOrigin !== expected) fail(403, "此来源无法执行当前操作");
  }
}

export function idFrom(value: string) {
  if (!z.uuid().safeParse(value).success) fail(404, "记录不存在");
  return value;
}
