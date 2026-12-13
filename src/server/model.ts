import { randomInt } from "node:crypto";
import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { Response, ResponseCreateParamsStreaming } from "openai/resources/responses/responses";
import sharp from "sharp";
import { z } from "zod";
import type { OpenAIConfig } from "./settings";

export class ModelError extends Error {
  constructor(
    message: string,
    readonly connected: boolean,
    readonly retryable = false,
    readonly request_id?: string,
  ) {
    super(message);
    this.name = "ModelError";
  }
}

export function openAIClient(config: OpenAIConfig, timeout = config.timeout_ms) {
  if (!config.api_key || !config.model_id || !config.base_url) {
    throw new ModelError("OpenAI 配置不完整，请联系管理员检查模型、接口地址和凭据。", false);
  }
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 300_000) {
    throw new ModelError("OpenAI 请求超时设置无效，请联系管理员。", false);
  }
  return new OpenAI({
    apiKey: config.api_key,
    baseURL: config.base_url,
    timeout,
    maxRetries: 0,
    fetch: (input, init) => fetch(input, { ...init, redirect: "error" }),
  });
}

export function modelFailure(error: unknown): ModelError {
  if (error instanceof ModelError) return error;
  if (error instanceof OpenAI.APIError) {
    const { status, code, requestID } = error;
    const requestId = requestID ?? undefined;
    if (status === 401 || status === 403) {
      return new ModelError("OpenAI 已响应，但凭据或模型访问权限验证失败。", true, false, requestId);
    }
    if (status === 429 && !["insufficient_quota", "billing_hard_limit_reached"].includes(code ?? "")) {
      return new ModelError("OpenAI 暂时限流，请稍后重试。", true, true, requestId);
    }
    if (status === 429) return new ModelError("OpenAI 配额不可用，请联系管理员。", true, false, requestId);
    if (status === 503) return new ModelError("OpenAI 服务暂时不可用。", true, true, requestId);
    if (status === 400 || status === 404) {
      return new ModelError("OpenAI 已响应，但当前模型或接口不支持指定的图片与输出设置。", true, false, requestId);
    }
    if (status) return new ModelError("OpenAI 未返回有效分析，暂时无法确认结果。", true, false, requestId);
  }
  return new ModelError("OpenAI 连接或请求超时，无法确认本次结果，请检查服务后重试。", false);
}

/** 流式调用整体上限：留在队列任务过期（600 秒）之内 */
const STREAM_TOTAL_MS = 540_000;

/**
 * 通过 Responses API 的 SSE 流式接口调用模型。配置的超时作为「空闲超时」：
 * 只要模型持续返回事件就不中断，连续超过该时长没有新事件才判定超时。
 */
export async function streamResponse(
  client: OpenAI,
  params: Omit<ResponseCreateParamsStreaming, "stream">,
  idleMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const forward = () => controller.abort(signal?.reason);
  if (signal?.aborted) forward();
  signal?.addEventListener("abort", forward, { once: true });
  let stalled: "idle" | "total" | null = null;
  const stall = (kind: "idle" | "total") => () => { stalled = kind; controller.abort(); };
  let idleTimer = setTimeout(stall("idle"), idleMs);
  const totalTimer = setTimeout(stall("total"), STREAM_TOTAL_MS);
  try {
    // 只取原始事件，结果由 completedOutput 与业务校验统一检查，不让 SDK 预先解析
    const stream = await client.responses.create({ ...params, stream: true }, { signal: controller.signal });
    let final: Response | undefined;
    for await (const event of stream) {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(stall("idle"), idleMs);
      if (event.type === "error") throw new ModelError("OpenAI 在生成过程中返回错误，请稍后重试。", true, true);
      if (event.type === "response.completed" || event.type === "response.failed" || event.type === "response.incomplete") {
        final = event.response;
      }
    }
    if (!final) throw new ModelError("模型连接中断，未返回完整结果，请重试。", true, true);
    return final;
  } catch (error) {
    if (stalled === "idle") {
      throw new ModelError(`模型连续 ${Math.round(idleMs / 1000)} 秒没有返回新内容，请稍后重试。`, true, true);
    }
    if (stalled === "total") throw new ModelError("模型生成时间过长，请稍后重试。", true, true);
    throw error;
  } finally {
    clearTimeout(idleTimer);
    clearTimeout(totalTimer);
    signal?.removeEventListener("abort", forward);
  }
}

export function completedOutput(response: Response) {
  // 流式响应没有 x-request-id 头，用响应编号追踪
  const requestId = (response as Response & { _request_id?: string | null })._request_id ?? (response.id || undefined);
  const messages = response.output.flatMap((entry) => entry.type === "message" ? entry.content : []);
  const refusal = messages.some((part) => part.type === "refusal");
  const outputText = response.output_text || messages.flatMap((part) => part.type === "output_text" ? [part.text] : []).join("");
  if (refusal || response.status !== "completed" || !outputText) {
    throw new ModelError("模型未完成分析，请检查评估资料和服务配置后重试。", true, false, requestId);
  }
  let value: unknown;
  try {
    value = JSON.parse(outputText);
  } catch {
    throw new ModelError("模型返回的结构无法验证，请重新生成。", true, false, requestId);
  }
  return { value, request_id: requestId };
}

export function isEvaluationMock() {
  return process.env.YOGA_MODEL_MODE === "mock" && process.env.NODE_ENV !== "production";
}

export async function probeOpenAI(config: OpenAIConfig) {
  const client = openAIClient(config, Math.min(config.timeout_ms, 15000));
  const colors = ["red", "green", "blue"] as const;
  const expected = colors[randomInt(colors.length)];
  const palette = { red: "#ff0000", green: "#00ff00", blue: "#0000ff" };
  const image = await sharp({
    create: { width: 96, height: 96, channels: 3, background: palette[expected] },
  }).png().toBuffer();
  const schema = z.strictObject({ color: z.enum(colors) });
  try {
    const response = await streamResponse(client, {
      model: config.model_id,
      instructions: "识别合成图片的主色。根据图片返回 red、green 或 blue。",
      input: [{ role: "user", content: [
        { type: "input_text", text: "请识别这张图片的颜色。" },
        { type: "input_image", image_url: `data:image/png;base64,${image.toString("base64")}`, detail: "low" },
      ] }],
      text: { format: zodTextFormat(schema, "color_probe") },
      store: false,
      max_output_tokens: 512,
    }, Math.min(config.timeout_ms, 15000));
    const { value, request_id: requestId } = completedOutput(response);
    const verified = schema.safeParse(value);
    if (!verified.success || verified.data.color !== expected) {
      throw new ModelError("服务已响应，但合成图片的识别结果或输出结构未通过核对。", true, false, requestId);
    }
  } catch (error) {
    throw modelFailure(error);
  }
}
