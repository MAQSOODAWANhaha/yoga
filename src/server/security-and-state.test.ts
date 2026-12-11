import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError, verifyOrigin } from "@/server/http";
import { pgErrorCode } from "@/server/pg-error";
import { assertSafeServiceUrl, getRuntimeSettings, seal, SettingsError, unseal } from "@/server/settings";

test("seal and unseal round-trip secrets and reject tampered envelopes", async () => {
  const prevKey = process.env.APP_CONFIG_ENCRYPTION_KEY;
  process.env.APP_CONFIG_ENCRYPTION_KEY = "a".repeat(64);
  try {
    const encrypted = seal("sk-test-secret", "OPENAI_API_KEY");
    assert.equal(unseal(encrypted, "OPENAI_API_KEY"), "sk-test-secret");
    assert.throws(() => unseal(encrypted, "WRONG_CONTEXT"), SettingsError);

    const [, tag, ciphertext] = encrypted.split(".");
    const shortIv = Buffer.from([1, 2, 3]).toString("base64url");
    assert.throws(() => unseal(`${shortIv}.${tag}.${ciphertext}`, "OPENAI_API_KEY"), SettingsError);

    const shortTag = Buffer.from([1, 2, 3, 4]).toString("base64url");
    const validIv = Buffer.alloc(12, 7).toString("base64url");
    assert.throws(() => unseal(`${validIv}.${shortTag}.${ciphertext}`, "OPENAI_API_KEY"), SettingsError);
  } finally {
    if (prevKey === undefined) delete process.env.APP_CONFIG_ENCRYPTION_KEY;
    else process.env.APP_CONFIG_ENCRYPTION_KEY = prevKey;
  }
});

test("assertSafeServiceUrl blocks cloud metadata and link-local addresses", async () => {
  await assert.rejects(() => assertSafeServiceUrl("openai_base_url", "http://169.254.169.254/latest/meta-data"), SettingsError);
  await assert.rejects(() => assertSafeServiceUrl("rustfs_endpoint", "http://169.254.169.254:9000"), SettingsError);
  await assert.rejects(() => assertSafeServiceUrl("openai_base_url", "http://[fe80::1]/v1"), SettingsError);
  await assert.rejects(() => assertSafeServiceUrl("openai_base_url", "http://metadata.google.internal/computeMetadata/v1"), SettingsError);
  await assert.doesNotReject(() => assertSafeServiceUrl("openai_base_url", "https://api.openai.com/v1"));
});

test("OPENAI_TIMEOUT_MS defaults to 180000 ms when unset", async () => {
  const prevTimeout = process.env.OPENAI_TIMEOUT_MS;
  delete process.env.OPENAI_TIMEOUT_MS;
  try {
    const config = await getRuntimeSettings({}, {
      select: () => ({
        from: async () => [],
      }),
    } as never);
    assert.equal(config.openai.timeout_ms, 180_000);
  } finally {
    if (prevTimeout === undefined) delete process.env.OPENAI_TIMEOUT_MS;
    else process.env.OPENAI_TIMEOUT_MS = prevTimeout;
  }
});

test("verifyOrigin checks Origin, Sec-Fetch-Site, and Referer", () => {
  const prevAppUrl = process.env.APP_URL;
  process.env.APP_URL = "https://yoga.example.com";
  try {
    assert.doesNotThrow(() => verifyOrigin(new Request("https://yoga.example.com/api/students", {
      method: "POST",
      headers: { origin: "https://yoga.example.com" },
    })));
    assert.throws(() => verifyOrigin(new Request("https://yoga.example.com/api/students", {
      method: "POST",
      headers: { origin: "https://evil.example.com" },
    })), HttpError);
    assert.throws(() => verifyOrigin(new Request("https://yoga.example.com/api/students", {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site" },
    })), HttpError);
    assert.throws(() => verifyOrigin(new Request("https://yoga.example.com/api/students", {
      method: "POST",
      headers: { referer: "https://evil.example.com/form" },
    })), HttpError);
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
});

test("pgErrorCode unwraps Error nested inside a plain object wrapper", () => {
  const leaf = Object.assign(new Error("unique violation"), { code: "23505" });
  const middle = new Error("query wrapper", { cause: leaf });
  assert.equal(pgErrorCode({ cause: middle }), "23505");
});
