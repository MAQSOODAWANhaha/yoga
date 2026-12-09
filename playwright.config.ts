import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";

const envFile = process.env.PLAYWRIGHT_ENV_FILE || ".env.e2e";
if (existsSync(envFile)) process.loadEnvFile(envFile);
const webkit = process.env.PLAYWRIGHT_BROWSER === "webkit";

export default defineConfig({
  testDir: "./tests",
  timeout: 120_000,
  workers: 1,
  use: {
    ...devices[webkit ? "Desktop Safari" : "Desktop Chrome"],
    baseURL: process.env.PLAYWRIGHT_BASE_URL || process.env.APP_URL || "http://localhost:3100",
    channel: webkit ? undefined : process.env.PLAYWRIGHT_CHANNEL as "msedge" | "chrome" | undefined,
  },
});
