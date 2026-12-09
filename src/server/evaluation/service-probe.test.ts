import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import sharp from "sharp";
import { ModelError, probeOpenAI } from "@/server/model";
import { normalizePhoto, StorageError } from "@/server/storage";

test("photo normalization uses verified image data and strips metadata", async () => {
  for (const format of ["jpeg", "png", "webp"] as const) {
    const bytes = await sharp({ create: {
      width: 12,
      height: 25,
      channels: 3,
      background: "#245238",
    } }).toFormat(format).toBuffer();
    const normalized = await normalizePhoto(new Blob([new Uint8Array(bytes)]));
    assert.equal(normalized.contentType, "image/jpeg");
    assert.equal(normalized.width, 12);
    assert.equal(normalized.height, 25);
    const decoded = await sharp(normalized.bytes).metadata();
    assert.equal(decoded.format, "jpeg");
    assert.equal(decoded.exif, undefined);
  }
  await assert.rejects(normalizePhoto(new Blob(["<svg/>"])), StorageError);
});

test("OpenAI probe sends a synthetic image and rejects an incorrect structured result", async () => {
  let incorrect = false;
  let requestError: unknown;
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.url, "/v1/responses");
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      assert.equal(body.store, false);
      assert.equal(body.text.format.type, "json_schema");
      assert.equal(body.text.format.strict, true);
      const item = body.input[0].content[1];
      assert.equal(item.type, "input_image");
      assert.match(item.image_url, /^data:image\/png;base64,/);
      const pixels = await sharp(Buffer.from(item.image_url.split(",")[1], "base64")).raw().toBuffer();
      const actual = pixels[0] === 255 ? "red" : pixels[1] === 255 ? "green" : "blue";
      const color = incorrect ? (actual === "red" ? "blue" : "red") : actual;
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        id: "resp_local",
        status: "completed",
        output: [{
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: JSON.stringify({ color }) }],
        }],
      }));
    } catch (error) {
      requestError = error;
      response.writeHead(500).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const config = {
      baseURL: `http://127.0.0.1:${address.port}/v1`,
      apiKey: "test-local",
      model: "stub-vision",
      timeout: 4000,
    };
    await probeOpenAI(config);
    incorrect = true;
    await assert.rejects(probeOpenAI(config), (error) => error instanceof ModelError && error.connected);
    assert.equal(requestError, undefined);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
