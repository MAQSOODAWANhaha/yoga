import { createHash, randomUUID } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import sharp from "sharp";
import type { Transaction } from "@/server/db";
import { getRuntimeSettings, getStorageLocation, rememberStorageLocation } from "@/server/settings";

export type ObjectStorageConfig = {
  endpoint: string;
  bucket: string;
  access_key_id: string;
  secret_access_key: string;
};

export type NormalizedPhoto = {
  bytes: Buffer;
  content_type: "image/jpeg";
  width_px: number;
  height_px: number;
};

export class StorageError extends Error {
  constructor(message: string, readonly kind: "photo" | "connection" | "access") {
    super(message);
    this.name = "StorageError";
  }
}

export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
const MAX_INPUT_PIXELS = 50_000_000;
const storageTimeout = 15_000;
const jpegSignature = Buffer.from([0xff, 0xd8, 0xff]);
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function photoFormat(bytes: Buffer) {
  if (bytes.subarray(0, jpegSignature.length).equals(jpegSignature)) return "jpeg";
  if (bytes.subarray(0, pngSignature.length).equals(pngSignature)) return "png";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    return "webp";
  }
}

export async function normalizePhoto(file: Blob): Promise<NormalizedPhoto> {
  if (file.size < 1 || file.size > MAX_PHOTO_BYTES) {
    throw new StorageError("请选择不超过 15 MB 的单张照片。", "photo");
  }
  const source = Buffer.from(await file.arrayBuffer());
  const format = photoFormat(source);
  if (!format) {
    throw new StorageError("请选择 JPEG、PNG 或 WebP 格式的照片。", "photo");
  }
  try {
    const input = sharp(source, {
      failOn: "warning",
      limitInputPixels: MAX_INPUT_PIXELS,
    });
    const metadata = await input.metadata();
    if (metadata.format !== format || (metadata.pages ?? 1) > 1) {
      throw new Error("unsupported image structure");
    }
    const { data, info } = await input.autoOrient().flatten({ background: "#fff" })
      .jpeg({ quality: 92 }).toBuffer({ resolveWithObject: true });
    if (data.length > MAX_ARCHIVE_BYTES) {
      throw new Error("normalized image exceeds archive limit");
    }
    return {
      bytes: data,
      content_type: "image/jpeg",
      width_px: info.width,
      height_px: info.height,
    };
  } catch {
    throw new StorageError("照片无法解码、像素过大或含有多个画面，请检查文件后重新上传。", "photo");
  }
}

const s3ClientCache = new Map<string, S3Client>();

function clientFor(config: ObjectStorageConfig, cached = true) {
  if (!config.endpoint || !config.bucket || !config.access_key_id || !config.secret_access_key) {
    throw new StorageError("RustFS 配置不完整，请联系管理员。", "connection");
  }
  const create = () => new S3Client({
    endpoint: config.endpoint,
    region: "us-east-1",
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.access_key_id,
      secretAccessKey: config.secret_access_key,
    },
    maxAttempts: 1,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  if (!cached) return create();
  const cacheKey = createHash("sha256").update(JSON.stringify([
    config.endpoint, config.bucket, config.access_key_id, config.secret_access_key,
  ])).digest("hex");
  const existing = s3ClientCache.get(cacheKey);
  if (existing) {
    s3ClientCache.delete(cacheKey);
    s3ClientCache.set(cacheKey, existing);
    return existing;
  }
  if (s3ClientCache.size >= 4) {
    const oldest = s3ClientCache.keys().next().value;
    if (oldest) {
      s3ClientCache.get(oldest)?.destroy();
      s3ClientCache.delete(oldest);
    }
  }
  const client = create();
  s3ClientCache.set(cacheKey, client);
  return client;
}

function storageFailure(error: unknown) {
  if (error instanceof StorageError) return error;
  const details = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  if (details?.$metadata?.httpStatusCode) {
    return new StorageError("RustFS 已响应，但对象或存储桶无法访问，请核对配置及权限。", "access");
  }
  return new StorageError("无法连接 RustFS，请核对地址和服务状态。", "connection");
}

async function putPhoto(config: ObjectStorageConfig, photo: NormalizedPhoto) {
  const client = clientFor(config);
  const key = `assessments/${randomUUID()}.jpg`;
  try {
    const { VersionId: versionId } = await client.send(new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: photo.bytes,
      ContentType: photo.content_type,
    }), { abortSignal: AbortSignal.timeout(storageTimeout) });
    return {
      bucket: config.bucket,
      object_key: key,
      version_id: versionId,
      content_type: photo.content_type,
      width_px: photo.width_px,
      height_px: photo.height_px,
    };
  } catch (error) {
    throw storageFailure(error);
  }
}

export async function storePhoto(file: Blob, transaction?: Transaction) {
  const photo = await normalizePhoto(file);
  const { storage } = await getRuntimeSettings({}, transaction);
  const storageId = await rememberStorageLocation(storage, transaction);
  const { bucket, version_id: versionId, ...stored } = await putPhoto(storage, photo);
  return {
    photo: { storage_location_id: storageId, ...stored },
    version_id: versionId,
    async discard() {
      try {
        await clientFor(storage).send(new DeleteObjectCommand({
          Bucket: bucket,
          Key: stored.object_key,
          VersionId: versionId,
        }), { abortSignal: AbortSignal.timeout(storageTimeout) });
      } catch (error) {
        throw storageFailure(error);
      }
    },
  };
}

export async function readObject(config: ObjectStorageConfig, bucket: string, key: string) {
  const client = clientFor(config);
  try {
    const response = await client.send(new GetObjectCommand({
      Bucket: bucket,
      Key: key,
    }), { abortSignal: AbortSignal.timeout(storageTimeout) });
    if (!response.Body || (response.ContentLength ?? 0) > MAX_ARCHIVE_BYTES) {
      throw new StorageError("照片数据无法读取。", "access");
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > MAX_ARCHIVE_BYTES) {
        throw new StorageError("照片数据超过读取上限。", "access");
      }
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks, size);
  } catch (error) {
    throw storageFailure(error);
  }
}

export async function readPhoto(storageId: string, key: string) {
  const storage = await getStorageLocation(storageId);
  return readObject(storage, storage.bucket, key);
}

/** 删除已无任何记录引用的照片对象；单个失败只记录日志，不影响业务结果 */
export async function deletePhotoObjects(objects: { storage_location_id: string; object_key: string }[]) {
  let failed = 0;
  for (const object of objects) {
    try {
      const storage = await getStorageLocation(object.storage_location_id);
      await clientFor(storage).send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: object.object_key }),
        { abortSignal: AbortSignal.timeout(storageTimeout) });
    } catch {
      failed += 1;
    }
  }
  return { deleted: objects.length - failed, failed };
}

export async function probeStorage(config: ObjectStorageConfig) {
  const client = clientFor(config, false);
  const key = "_system/connection-check.txt";
  const expected = "yoga-storage-connection-check-v1";
  try {
    await client.send(new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: expected,
      ContentType: "text/plain",
    }), { abortSignal: AbortSignal.timeout(storageTimeout) });
    const response = await client.send(new GetObjectCommand({
      Bucket: config.bucket,
      Key: key,
    }), { abortSignal: AbortSignal.timeout(storageTimeout) });
    const actual = await response.Body?.transformToString();
    if (actual !== expected) {
      throw new StorageError("RustFS 已响应，但探针写入和读回的内容不一致。", "access");
    }
  } catch (error) {
    throw storageFailure(error);
  } finally {
    client.destroy();
  }
}

export async function prepareModelImage(bytes: Buffer) {
  const { data, info } = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS })
    .resize({ width: 1536, height: 1536, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  // 模型看到的就是这张图，标志点百分比坐标按它的宽高比换算角度。
  return { url: `data:image/jpeg;base64,${data.toString("base64")}`, aspect: info.width / info.height };
}
