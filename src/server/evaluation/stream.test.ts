import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import test from "node:test";
import { completedOutput, ModelError, openAIClient, streamResponse } from "../model";

const output = [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "{\"ok\":true}" }] }];

function send(response: ServerResponse, event: Record<string, unknown>) {
  response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

async function withServer(handler: (response: ServerResponse) => Promise<void>, run: (baseUrl: string) => Promise<void>) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    void handler(response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  try {
    await run(`http://127.0.0.1:${address.port}/v1`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const config = (base_url: string) => ({ base_url, api_key: "test-local", model_id: "stub", timeout_ms: 1000 });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const params = { model: "stub", input: "合成输入", store: false } as const;

test("SSE keeps a slow but steady response alive beyond the idle timeout", async () => {
  await withServer(async (response) => {
    send(response, { type: "response.created", sequence_number: 0, response: { id: "resp_slow", status: "in_progress", output: [] } });
    // 总时长约 2.4 秒，超过 1 秒的空闲超时，但每段间隔都短于 1 秒
    for (let index = 1; index <= 4; index++) {
      await wait(600);
      send(response, { type: "response.in_progress", sequence_number: index, response: { id: "resp_slow", status: "in_progress", output: [] } });
    }
    send(response, { type: "response.completed", sequence_number: 5, response: { id: "resp_slow", status: "completed", output } });
    response.end();
  }, async (baseUrl) => {
    const settings = config(baseUrl);
    const result = await streamResponse(openAIClient(settings), params, settings.timeout_ms);
    assert.deepEqual(completedOutput(result), { value: { ok: true }, request_id: "resp_slow" });
  });
});

test("SSE stops with a retryable error when the model goes quiet", async () => {
  await withServer(async (response) => {
    send(response, { type: "response.created", sequence_number: 0, response: { id: "resp_quiet", status: "in_progress", output: [] } });
  }, async (baseUrl) => {
    const settings = config(baseUrl);
    await assert.rejects(streamResponse(openAIClient(settings), params, settings.timeout_ms), (error: unknown) => {
      assert.ok(error instanceof ModelError);
      assert.match(error.message, /连续 1 秒没有返回新内容/);
      assert.equal(error.retryable, true);
      return true;
    });
  });
});

test("SSE without a terminal event is reported as an interrupted response", async () => {
  await withServer(async (response) => {
    send(response, { type: "response.created", sequence_number: 0, response: { id: "resp_cut", status: "in_progress", output: [] } });
    response.end();
  }, async (baseUrl) => {
    const settings = config(baseUrl);
    await assert.rejects(streamResponse(openAIClient(settings), params, settings.timeout_ms), /未返回完整结果/);
  });
});
