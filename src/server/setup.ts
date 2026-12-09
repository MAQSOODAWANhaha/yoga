import { CreateBucketCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { getStaffAuth } from "./auth";
import { db, pool } from "./db";
import { getEvaluationQueue } from "./queue";
import { user } from "./schema";

async function ensurePhotoBucket() {
  if (process.env.INIT_RUSTFS_BUCKET !== "1") return;
  const endpoint = process.env.RUSTFS_ENDPOINT;
  const bucket = process.env.RUSTFS_BUCKET;
  const accessKeyId = process.env.RUSTFS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.RUSTFS_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error("Set RustFS connection and credentials before creating the photo bucket");
  }
  const client = new S3Client({
    endpoint,
    region: "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  try {
    for (let attempt = 1; attempt <= 8; attempt++) {
      try {
        await client.send(new HeadBucketCommand({ Bucket: bucket }));
        return;
      } catch (error) {
        const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
        if (status === 404) {
          await client.send(new CreateBucketCommand({ Bucket: bucket }));
          return;
        }
        if ((status && status < 500) || attempt === 8) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }
  } finally {
    client.destroy();
  }
}

async function bootstrapAdmin() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email && !password) return;
  if (!email || !password || password.length < 12) throw new Error("Set ADMIN_EMAIL and a password of at least 12 characters");
  const [existing] = await db.select({ id: user.id, role: user.role }).from(user).where(eq(user.email, email));
  if (existing?.role === "admin") return;
  if (existing) throw new Error("The bootstrap email already belongs to another role");
  await getStaffAuth().api.createUser({
    body: { name: process.env.ADMIN_NAME?.trim() || "馆内管理员", email, password, role: "admin" },
  });
}

async function main() {
  try {
    await migrate(db, { migrationsFolder: "drizzle" });
    const queue = await getEvaluationQueue();
    await queue.stop();
    await ensurePhotoBucket();
    await bootstrapAdmin();
    console.log("Yoga database, evaluation queue and configured bootstrap resources are ready.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Setup failed:", error instanceof Error ? error.name : "Unknown error");
  process.exitCode = 1;
});
