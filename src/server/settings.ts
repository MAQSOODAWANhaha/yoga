import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { eq } from "drizzle-orm";
import type { ServiceTest, SettingsView } from "@/lib/contracts";
import { db, type Transaction } from "@/server/db";
import { serviceSettings, storageLocations } from "@/server/schema";
import type { ObjectStorageConfig } from "@/server/storage";

const fields = {
  OPENAI_BASE_URL: { secret: false, fallback: "https://api.openai.com/v1" },
  OPENAI_API_KEY: { secret: true, fallback: "" },
  OPENAI_MODEL: { secret: false, fallback: "" },
  OPENAI_TIMEOUT_MS: { secret: false, fallback: "60000" },
  RUSTFS_ENDPOINT: { secret: false, fallback: "" },
  RUSTFS_BUCKET: { secret: false, fallback: "" },
  RUSTFS_ACCESS_KEY_ID: { secret: true, fallback: "" },
  RUSTFS_SECRET_ACCESS_KEY: { secret: true, fallback: "" },
} as const;

type SettingKey = keyof typeof fields;
type SettingsOverride = Record<string, string | null>;
type SettingsConnection = typeof db | Transaction;

export type OpenAIConfig = {
  baseURL: string;
  apiKey: string;
  model: string;
  timeout: number;
};

export class SettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsError";
  }
}

function encryptionKey() {
  const raw = process.env.APP_CONFIG_ENCRYPTION_KEY?.trim() ?? "";
  const key = /^[\da-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new SettingsError("请设置有效的 APP_CONFIG_ENCRYPTION_KEY 后重试。");
  }
  return key;
}

function seal(value: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const bytes = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), bytes].map((entry) => entry.toString("base64url")).join(".");
}

function unseal(value: string, context: string) {
  try {
    const [iv, tag, bytes, extra] = value.split(".");
    if (!iv || !tag || bytes === undefined || extra !== undefined) throw new Error("invalid envelope");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(bytes, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch (error) {
    if (error instanceof SettingsError) throw error;
    throw new SettingsError("无法解密已有服务配置，请核对部署密钥。");
  }
}

function knownField(key: string): key is SettingKey {
  return Object.hasOwn(fields, key);
}

function validateValue(key: SettingKey, candidate: string) {
  const value = candidate.trim();
  if (!value || value.length > 2048) {
    throw new SettingsError("请填写有效配置值，或选择使用环境变量。");
  }
  if (key === "OPENAI_BASE_URL" || key === "RUSTFS_ENDPOINT") {
    let uri: URL;
    try {
      uri = new URL(value);
    } catch {
      throw new SettingsError("请填写完整的服务地址，如 https://example.com。");
    }
    if (!["http:", "https:"].includes(uri.protocol) || uri.username || uri.password || uri.search || uri.hash) {
      throw new SettingsError("服务地址须为 HTTP 或 HTTPS 地址，认证凭据请单独填写。");
    }
    return uri.toString().replace(/\/$/, "");
  }
  if (key === "OPENAI_TIMEOUT_MS" && (!/^\d+$/.test(value) || Number(value) < 1000 || Number(value) > 120000)) {
    throw new SettingsError("OpenAI 超时须为 1000 到 120000 毫秒。");
  }
  if (key === "RUSTFS_BUCKET" && !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(value)) {
    throw new SettingsError("RustFS 存储桶名称格式无效。");
  }
  return value;
}

function readOverride(values: SettingsOverride) {
  return Object.entries(values).map(([key, value]) => {
    if (!knownField(key)) throw new SettingsError("包含无法识别的配置项。");
    return { key, value: value === null ? null : validateValue(key, value) };
  });
}

async function resolveConfiguration(overrides: SettingsOverride = {}, connection: SettingsConnection = db) {
  const rows = await connection.select().from(serviceSettings);
  const manual = new Map<string, string | null>();
  for (const row of rows) {
    if (knownField(row.key)) {
      manual.set(row.key, fields[row.key].secret ? unseal(row.value, row.key) : row.value);
    }
  }
  for (const { key, value } of readOverride(overrides)) manual.set(key, value);

  const values = {} as Record<SettingKey, string>;
  const view: SettingsView = {};
  for (const key of Object.keys(fields) as SettingKey[]) {
    const field = fields[key];
    const manualValue = manual.get(key);
    const fallback = process.env[key]?.trim() || field.fallback;
    const value = manualValue ?? fallback;
    values[key] = value;
    view[key] = {
      value: field.secret ? null : value || null,
      source: manualValue ? "manual" : fallback ? "env" : "unset",
      configured: Boolean(value),
      secret: field.secret,
    };
  }

  return {
    view,
    revision: createHash("sha256").update(JSON.stringify({
      saved: rows.map(({ key, updatedAt }) => [key, updatedAt.toISOString()]).sort(),
      effective: view,
    })).digest("hex"),
    openai: {
      baseURL: values.OPENAI_BASE_URL,
      apiKey: values.OPENAI_API_KEY,
      model: values.OPENAI_MODEL,
      timeout: Number(values.OPENAI_TIMEOUT_MS),
    } satisfies OpenAIConfig,
    storage: {
      endpoint: values.RUSTFS_ENDPOINT,
      bucket: values.RUSTFS_BUCKET,
      accessKeyId: values.RUSTFS_ACCESS_KEY_ID,
      secretAccessKey: values.RUSTFS_SECRET_ACCESS_KEY,
    } satisfies ObjectStorageConfig,
  };
}

export const getRuntimeSettings = resolveConfiguration;

export async function getSettingsView() {
  return (await resolveConfiguration()).view;
}

export async function saveServiceSettings(values: SettingsOverride) {
  const entries = readOverride(values);
  await db.transaction(async (tx) => {
    for (const { key, value } of entries) {
      if (value === null) {
        await tx.delete(serviceSettings).where(eq(serviceSettings.key, key));
        continue;
      }
      const stored = fields[key].secret ? seal(value, key) : value;
      const updatedAt = new Date();
      await tx.insert(serviceSettings).values({ key, value: stored, updatedAt })
        .onConflictDoUpdate({ target: serviceSettings.key, set: { value: stored, updatedAt } });
    }
  });
  return getSettingsView();
}

function storageFingerprint(config: ObjectStorageConfig) {
  const endpoint = config.endpoint.replace(/\/$/, "");
  return createHash("sha256").update(JSON.stringify([endpoint, config.bucket])).digest("hex");
}

export async function rememberStorageLocation(config: ObjectStorageConfig, connection: SettingsConnection = db) {
  const fingerprint = storageFingerprint(config);
  const serialized = JSON.stringify(config);
  const [known] = await connection.select().from(storageLocations).where(eq(storageLocations.fingerprint, fingerprint));
  if (known && unseal(known.config, fingerprint) === serialized) return known.id;
  const encryptedConfig = seal(serialized, fingerprint);
  const [location] = await connection.insert(storageLocations).values({ fingerprint, config: encryptedConfig })
    .onConflictDoUpdate({ target: storageLocations.fingerprint, set: { config: encryptedConfig } })
    .returning({ id: storageLocations.id });
  if (!location) throw new SettingsError("照片存储位置无法保存。");
  return location.id;
}

export async function getStorageLocation(storageId: string): Promise<ObjectStorageConfig> {
  const [location] = await db.select().from(storageLocations).where(eq(storageLocations.id, storageId));
  if (!location) throw new SettingsError("找不到照片的存储位置。");
  const active = (await resolveConfiguration()).storage;
  if (storageFingerprint(active) === location.fingerprint) return active;
  return JSON.parse(unseal(location.config, location.fingerprint)) as ObjectStorageConfig;
}

export async function testService(service: "openai" | "rustfs", values: SettingsOverride = {}): Promise<ServiceTest> {
  const started = Date.now();
  const config = await resolveConfiguration(values);
  if (service === "openai") {
    const { probeOpenAI, ModelError } = await import("@/server/model");
    try {
      await probeOpenAI(config.openai);
      return { connected: true, available: true, elapsedMs: Date.now() - started, message: "请求成功，模型通过图片识别与结构化输出核对。" };
    } catch (error) {
      if (error instanceof ModelError) {
        return { connected: error.connected, available: false, elapsedMs: Date.now() - started, message: error.message };
      }
    }
  } else {
    const { probeStorage, StorageError } = await import("@/server/storage");
    try {
      await probeStorage(config.storage);
      return { connected: true, available: true, elapsedMs: Date.now() - started, message: "RustFS 已通过私有桶的写入和读回验证。" };
    } catch (error) {
      if (error instanceof StorageError) {
        return { connected: error.kind === "access", available: false, elapsedMs: Date.now() - started, message: error.message };
      }
    }
  }
  return { connected: false, available: false, elapsedMs: Date.now() - started, message: "服务测试未完成，请核对配置后重试。" };
}
