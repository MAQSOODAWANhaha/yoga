import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const fixture = parseEnv(readFileSync(process.env.PLAYWRIGHT_ENV_FILE || ".env.e2e", "utf8"));
if (!fixture.DATABASE_URL || !fixture.RUSTFS_ENDPOINT || !fixture.RUSTFS_BUCKET) {
  throw new Error("Configure the isolated test database and photo bucket in the test environment file.");
}
const env = {
  ...process.env,
  OPENAI_BASE_URL: "",
  OPENAI_API_KEY: "",
  OPENAI_MODEL: "",
  OPENAI_TIMEOUT_MS: "",
  YOGA_MODEL_MODE: "",
  ...fixture,
};
const url = new URL(env.APP_URL || "http://localhost:3100");
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", url.hostname, "--port", url.port], {
  env,
  stdio: "inherit",
});
child.once("exit", (code) => { process.exitCode = code ?? 1; });
child.once("error", (error) => { console.error(error.message); process.exitCode = 1; });
