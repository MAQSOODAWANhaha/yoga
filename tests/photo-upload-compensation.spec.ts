import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import sharp from "sharp";

async function success<T>(response: APIResponse): Promise<T> {
  expect(response.status(), response.url()).toBeLessThan(300);
  return response.json() as Promise<T>;
}

async function signIn(api: APIRequestContext, email: string, password: string) {
  await success(await api.post("/api/auth/sign-in/email", { data: { email, password } }));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

for (const deleteAllowed of [true, false]) {
  test(deleteAllowed
    ? "a photo upload rejected after a teacher transfer removes only its own stored object"
    : "a rejected upload retains its authorization error when storage denies compensation", async ({ playwright, baseURL }) => {
    const { ADMIN_EMAIL: adminEmail, ADMIN_PASSWORD: adminPassword } = process.env;
    if (!adminEmail || !adminPassword || !baseURL) throw new Error("Provide the isolated E2E environment");

    const objects = new Map<string, Buffer>();
    const deleted: { path: string; version: string | null }[] = [];
    const storedDuringTransfer = deferred<string>();
    const completeUpload = deferred<void>();
    let pauseUpload = false;
    const server = createServer(async (request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method === "PUT") {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        objects.set(url.pathname, Buffer.concat(chunks));
        if (pauseUpload) {
          storedDuringTransfer.resolve(url.pathname);
          await completeUpload.promise;
        }
        response.writeHead(200, { "x-amz-version-id": "fixture-version" }).end();
      } else if (request.method === "DELETE") {
        deleted.push({ path: url.pathname, version: url.searchParams.get("versionId") });
        if (deleteAllowed) {
          objects.delete(url.pathname);
          response.writeHead(204).end();
        } else {
          response.writeHead(403).end("<Error><Code>AccessDenied</Code></Error>");
        }
      } else if (request.method === "GET" && objects.has(url.pathname)) {
        response.writeHead(200, { "Content-Type": "image/jpeg" }).end(objects.get(url.pathname));
      } else {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const settings = {
      rustfs_endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      rustfs_bucket: "fixture-photos",
      rustfs_access_key_id: "fixture-access-key",
      rustfs_secret_access_key: "fixture-secret-key",
    };
    const [admin, formerOwner, newOwner] = await Promise.all(
      Array.from({ length: 3 }, () => playwright.request.newContext({ baseURL })),
    );
    let upload: Promise<APIResponse> | undefined;
    let configuredStorage = false;
    try {
      await signIn(admin, adminEmail, adminPassword);
      const teacherPassword = `Pw-${randomUUID()}`;
      async function addTeacher(name: string) {
        const email = `photo-${randomUUID()}@example.test`;
        const { user } = await success<{ user: { id: string } }>(
          await admin.post("/api/teachers", { data: { name, email, password: teacherPassword } }),
        );
        return { id: user.id, email };
      }
      const source = await addTeacher("合成原教练");
      const target = await addTeacher("合成接手教练");
      await signIn(formerOwner, source.email, teacherPassword);
      await signIn(newOwner, target.email, teacherPassword);
      await success(await admin.patch("/api/settings", { data: { values: settings } }));
      configuredStorage = true;

      const { student } = await success<{ student: { id: string } }>(
        await formerOwner.post("/api/students", { data: { name: "合成照片归属测试" } }),
      );
      const { assessment } = await success<{ assessment: { id: string } }>(
        await formerOwner.post(`/api/students/${student.id}/assessments`, { data: { kind: "initial" } }),
      );
      const buffer = await sharp({
        create: { width: 80, height: 120, channels: 3, background: "#d2d6cf" },
      }).png().toBuffer();
      const submitPhoto = (view: string) => formerOwner.post(`/api/assessments/${assessment.id}/photos`, {
        multipart: { view, file: { name: "fixture.png", mimeType: "image/png", buffer } },
      });
      const { photo } = await success<{ photo: { id: string } }>(await submitPhoto("front"));
      expect(objects.size).toBe(1);
      const [originalPath] = objects.keys();

      pauseUpload = true;
      upload = submitPhoto("back");
      const rejectedPath = await Promise.race([
        storedDuringTransfer.promise,
        upload.then((result) => { throw new Error(`Upload finished before the transfer at status ${result.status()}`); }),
      ]);
      await success(await admin.post(`/api/teachers/${source.id}/transfer`, { data: { target_teacher_id: target.id } }));
      completeUpload.resolve();

      expect((await upload).status()).toBe(404);
      expect(deleted).toEqual([{ path: rejectedPath, version: "fixture-version" }]);
      expect([...objects.keys()]).toEqual(deleteAllowed ? [originalPath] : [originalPath, rejectedPath]);
      const detail = await success<{ assessments: { id: string; photos: { id: string }[] }[] }>(
        await newOwner.get(`/api/students/${student.id}`),
      );
      expect(detail.assessments.find(({ id }) => id === assessment.id)?.photos.map(({ id }) => id)).toEqual([photo.id]);
      expect((await newOwner.get(`/api/photos/${photo.id}`)).ok()).toBe(true);
    } finally {
      completeUpload.resolve();
      await upload?.catch(() => undefined);
      try {
        if (configuredStorage) {
          const values = Object.fromEntries(Object.keys(settings).map((key) => [key, null]));
          await success(await admin.patch("/api/settings", { data: { values } }));
        }
      } finally {
        await Promise.all([admin.dispose(), formerOwner.dispose(), newOwner.dispose()]);
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  });
}
