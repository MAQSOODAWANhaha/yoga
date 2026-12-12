import type { ServerResponse } from "node:http";

/**
 * 测试用：按 Responses API 的 SSE 格式返回一次完整结果（response.created → response.completed）。
 * 只用于本地合成的模型替身服务。
 */
export function sendModelStream(response: ServerResponse, result: { id?: string; status?: string; output: unknown[] }) {
  const full = { object: "response", id: result.id ?? "resp_fixture", status: result.status ?? "completed", output: result.output };
  const events = [
    { type: "response.created", sequence_number: 0, response: { ...full, status: "in_progress", output: [] } },
    { type: `response.${full.status === "completed" ? "completed" : full.status === "failed" ? "failed" : "incomplete"}`, sequence_number: 1, response: full },
  ];
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  response.end(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
}

/** 包成一条助手消息的 JSON 文本输出 */
export function modelTextOutput(value: unknown) {
  return [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(value) }] }];
}
