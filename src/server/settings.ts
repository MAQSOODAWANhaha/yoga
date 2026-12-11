import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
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
  openai_base_url: { secret: false, fallback: "https://api.openai.com/v1" },
  openai_api_key: { secret: true, fallback: "" },
  openai_model: { secret: false, fallback: "" },
  openai_timeout_ms: { secret: false, fallback: "180000" },
  rustfs_endpoint: { secret: false, fallback: "" },
  rustfs_bucket: { secret: false, fallback: "" },
  rustfs_access_key_id: { secret: true, fallback: "" },
  rustfs_secret_access_key: { secret: true, fallback: "" },
} as const;

type SettingKey = keyof typeof fields;
type SettingsOverride = Record<string, string | null>;
type SettingsConnection = typeof db | Transaction;

export type OpenAIConfig = {
  base_url: string;
  api_key: string;
  model_id: string;
  timeout_ms: number;
};

export class SettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsError";
  }
}

function encryptionKey() {
  const raw = process.env.APP_CONFIG_ENCRYPTION_KEY?.trim() ?? "";
  let key: Buffer;
  if (/^[\da-f]{64}$/i.test(raw)) {
    key = Buffer.from(raw, "hex");
  } else if (/^[A-Za-z0-9+/=-]+$/.test(raw)) {
    key = Buffer.from(raw, "base64");
  } else {
    key = Buffer.alloc(0);
  }
  if (key.length !== 32) {
    throw new SettingsError("请设置有效的 APP_CONFIG_ENCRYPTION_KEY 后重试。");
  }
  return key;
}

export function seal(value: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const bytes = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), bytes].map((entry) => entry.toString("base64url")).join(".");
}

export function unseal(value: string, context: string) {
  try {
    const [iv, tag, bytes, extra] = value.split(".");
    if (!iv || !tag || bytes === undefined || extra !== undefined) throw new Error("invalid envelope");
    const ivBuf = Buffer.from(iv, "base64url");
    const tagBuf = Buffer.from(tag, "base64url");
    if (ivBuf.length !== 12 || tagBuf.length !== 16) throw new Error("invalid envelope lengths");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), ivBuf, { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(tagBuf);
    return Buffer.concat([
      decipher.update(Buffer.from(bytes, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch (error) {
    if (error instanceof SettingsError) throw error;
    throw new SettingsError("无法解密已有服务配置，请核对部署密钥。");
  }
}

function normalizeIp(address: string) {
  const lower = address.toLowerCase();
  if (lower.startsWith("::ffff:")) {
    const mapped = lower.slice(7);
    if (isIP(mapped) === 4) return mapped;
  }
  return lower;
}

function isAlwaysBlockedIp(address: string) {
  const ip = normalizeIp(address);
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    // 0.0.0.0/8 (unspecified), 169.254.0.0/16 (link-local & cloud metadata)
    return a === 0 || (a === 169 && b === 254);
  }
  if (isIP(ip) === 6) {
    // :: (unspecified), fe80::/10 (link-local), fd00:ec2::254 (AWS IPv6 metadata)
    return ip === "::" || ip === "0:0:0:0:0:0:0:0" || /^fe[89ab][0-9a-f]:/i.test(ip) || ip === "fd00:ec2::254";
  }
  return false;
}

function isPrivateOrLoopbackIp(address: string) {
  const ip = normalizeIp(address);
  if (isAlwaysBlockedIp(ip)) return true;
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10
      || a === 127
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127);
  }
  if (isIP(ip) === 6) {
    const bare = ip.replace(/^0+:0+:0+:0+:0+:0+:0+:0*/, "::");
    return ip === "::1" || bare === "::1" || /^f[cd][0-9a-f]{2}:/i.test(ip);
  }
  return false;
}

function safeUrlOrigin(raw: string | undefined) {
  if (!raw?.trim()) return null;
  try {
    return new URL(raw.trim()).origin;
  } catch {
    return null;
  }
}

export async function assertSafeServiceUrl(key: "openai_base_url" | "rustfs_endpoint", rawUrl: string) {
  if (!rawUrl.trim()) return;
  let uri: URL;
  try {
    uri = new URL(rawUrl);
  } catch {
    throw new SettingsError("请填写完整的服务地址，如 https://example.com。");
  }
  const host = uri.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "metadata.google.internal" || host === "metadata.goog" || host.endsWith(".internal") && host.includes("metadata")) {
    throw new SettingsError("出于安全限制，不能使用云元数据或受限内网地址。");
  }
  const envOrigin = safeUrlOrigin(process.env[key.toUpperCase()]);
  const strictPublicOnly = key === "openai_base_url"
    && process.env.NODE_ENV === "production"
    && process.env.ALLOW_PRIVATE_OPENAI_URL !== "1"
    && uri.origin !== envOrigin;

  const checkAddress = (address: string) => {
    if (isAlwaysBlockedIp(address)) {
      throw new SettingsError("出于安全限制，服务地址不能指向链路本地或元数据地址。");
    }
    if (strictPublicOnly && isPrivateOrLoopbackIp(address)) {
      throw new SettingsError("生产环境中 OpenAI 服务地址须为公网地址；如确需内网网关，请通过环境变量 ALLOW_PRIVATE_OPENAI_URL=1 授权。");
    }
  };

  if (strictPublicOnly && (host === "localhost" || host.endsWith(".localhost"))) {
    throw new SettingsError("生产环境中 OpenAI 服务地址不能使用本机回环地址。");
  }
  if (isIP(host)) {
    checkAddress(host);
    return;
  }
  try {
    const resolved = await lookup(host, { all: true });
    for (const entry of resolved) checkAddress(entry.address);
  } catch (error) {
    if (error instanceof SettingsError) throw error;
    // Let probe/caller report DNS connection failures clearly unless strict IP guard threw above.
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
  if (key === "openai_base_url" || key === "rustfs_endpoint") {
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
  if (key === "openai_timeout_ms" && (!/^\d+$/.test(value) || Number(value) < 1000 || Number(value) > 300000)) {
    throw new SettingsError("OpenAI 超时须为 1000 到 300000 毫秒。");
  }
  if (key === "rustfs_bucket" && !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(value)) {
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

async function resolveConfiguration(
  overrides: SettingsOverride = {},
  connection: SettingsConnection = db,
  options: { includeSecrets?: boolean } = {},
) {
  const includeSecrets = options.includeSecrets ?? true;
  const rows = await connection.select().from(serviceSettings);
  const manual = new Map<string, string | null>();
  for (const row of rows) {
    if (knownField(row.key)) {
      manual.set(
        row.key,
        fields[row.key].secret ? (includeSecrets ? unseal(row.value, row.key) : (row.value ? "__configured__" : null)) : row.value,
      );
    }
  }
  for (const { key, value } of readOverride(overrides)) {
    manual.set(key, fields[key].secret && !includeSecrets ? (value ? "__configured__" : null) : value);
  }

  const values = {} as Record<SettingKey, string>;
  const view: SettingsView = {};
  for (const key of Object.keys(fields) as SettingKey[]) {
    const field = fields[key];
    const manualValue = manual.get(key);
    const fallback = process.env[key.toUpperCase()]?.trim() || field.fallback;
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
      saved: rows.map(({ key, updated_at: updatedAt }) => [key, updatedAt.toISOString()]).sort(),
      effective: view,
    })).digest("hex"),
    openai: {
      base_url: values.openai_base_url,
      api_key: values.openai_api_key,
      model_id: values.openai_model,
      timeout_ms: Number(values.openai_timeout_ms),
    } satisfies OpenAIConfig,
    storage: {
      endpoint: values.rustfs_endpoint,
      bucket: values.rustfs_bucket,
      access_key_id: values.rustfs_access_key_id,
      secret_access_key: values.rustfs_secret_access_key,
    } satisfies ObjectStorageConfig,
  };
}

export const getRuntimeSettings = resolveConfiguration;

export async function getSettingsView() {
  return (await resolveConfiguration({}, db, { includeSecrets: false })).view;
}

async function assertOverridesSafe(overrides: SettingsOverride) {
  const entries = readOverride(overrides);
  const overrideMap = new Map(entries.map(({ key, value }) => [key, value]));
  const current = await resolveConfiguration({}, db, { includeSecrets: false });

  const openAIOverride = overrideMap.get("openai_base_url");
  if (openAIOverride !== undefined) {
    const nextUrl = openAIOverride ?? (process.env.OPENAI_BASE_URL?.trim() || fields.openai_base_url.fallback);
    await assertSafeServiceUrl("openai_base_url", nextUrl);
    if (openAIOverride !== null) {
      const nextOrigin = safeUrlOrigin(nextUrl);
      const currentOrigin = safeUrlOrigin(current.openai.base_url);
      const providedKey = overrideMap.get("openai_api_key");
      if (nextOrigin && nextOrigin !== currentOrigin && !(typeof providedKey === "string" && providedKey.length > 0)) {
        throw new SettingsError("更换 OpenAI 服务地址时须同时重新填写 API Key。");
      }
    }
  }

  const rustfsOverride = overrideMap.get("rustfs_endpoint");
  if (rustfsOverride !== undefined) {
    const nextUrl = rustfsOverride ?? (process.env.RUSTFS_ENDPOINT?.trim() || fields.rustfs_endpoint.fallback);
    await assertSafeServiceUrl("rustfs_endpoint", nextUrl);
    if (rustfsOverride !== null) {
      const nextOrigin = safeUrlOrigin(nextUrl);
      const currentOrigin = safeUrlOrigin(current.storage.endpoint);
      const providedKey = overrideMap.get("rustfs_access_key_id");
      const providedSecret = overrideMap.get("rustfs_secret_access_key");
      const hasBothSecrets = typeof providedKey === "string" && providedKey.length > 0
        && typeof providedSecret === "string" && providedSecret.length > 0;
      if (nextOrigin && nextOrigin !== currentOrigin && !hasBothSecrets) {
        throw new SettingsError("更换 RustFS 服务地址时须同时重新填写访问凭据。");
      }
    }
  }
  return entries;
}

export async function saveServiceSettings(values: SettingsOverride) {
  const entries = await assertOverridesSafe(values);
  await db.transaction(async (tx) => {
    for (const { key, value } of entries) {
      if (value === null) {
        await tx.delete(serviceSettings).where(eq(serviceSettings.key, key));
        continue;
      }
      const stored = fields[key].secret ? seal(value, key) : value;
      const updatedAt = new Date();
      await tx.insert(serviceSettings).values({ key, value: stored, updated_at: updatedAt })
        .onConflictDoUpdate({ target: serviceSettings.key, set: { value: stored, updated_at: updatedAt } });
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
  if (known && unseal(known.encrypted_config, fingerprint) === serialized) return known.id;
  const encryptedConfig = seal(serialized, fingerprint);
  const [location] = await connection.insert(storageLocations).values({ fingerprint, encrypted_config: encryptedConfig })
    .onConflictDoUpdate({ target: storageLocations.fingerprint, set: { encrypted_config: encryptedConfig } })
    .returning({ id: storageLocations.id });
  if (!location) throw new SettingsError("照片存储位置无法保存。");
  return location.id;
}

export async function getStorageLocation(storageId: string): Promise<ObjectStorageConfig> {
  const [location] = await db.select().from(storageLocations).where(eq(storageLocations.id, storageId));
  if (!location) throw new SettingsError("找不到照片的存储位置。");
  const active = (await resolveConfiguration()).storage;
  if (storageFingerprint(active) === location.fingerprint) return active;
  return JSON.parse(unseal(location.encrypted_config, location.fingerprint)) as ObjectStorageConfig;
}

export async function testService(service: "openai" | "rustfs", values: SettingsOverride = {}): Promise<ServiceTest> {
  const started = Date.now();
  await assertOverridesSafe(values);
  const config = await resolveConfiguration(values);
  if (service === "openai") {
    await assertSafeServiceUrl("openai_base_url", config.openai.base_url);
    const { probeOpenAI, ModelError } = await import("@/server/model");
    try {
      await probeOpenAI(config.openai);
      return { connected: true, available: true, elapsed_ms: Date.now() - started, message: "请求成功，模型通过图片识别与结构化输出核对。" };
    } catch (error) {
      if (error instanceof ModelError) {
        return { connected: error.connected, available: false, elapsed_ms: Date.now() - started, message: error.message };
      }
    }
  } else {
    await assertSafeServiceUrl("rustfs_endpoint", config.storage.endpoint);
    const { probeStorage, StorageError } = await import("@/server/storage");
    try {
      await probeStorage(config.storage);
      return { connected: true, available: true, elapsed_ms: Date.now() - started, message: "RustFS 已通过私有桶的写入和读回验证。" };
    } catch (error) {
      if (error instanceof StorageError) {
        return { connected: error.kind === "access", available: false, elapsed_ms: Date.now() - started, message: error.message };
      }
    }
  }
  return { connected: false, available: false, elapsed_ms: Date.now() - started, message: "服务测试未完成，请核对配置后重试。" };
}
