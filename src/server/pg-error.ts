export function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth++) {
    if ("code" in current && typeof (current as { code?: unknown }).code === "string") {
      return (current as { code: string }).code;
    }
    current = current instanceof Error || "cause" in current
      ? (current as { cause?: unknown }).cause
      : undefined;
  }
  return undefined;
}
