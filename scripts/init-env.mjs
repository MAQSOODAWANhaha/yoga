import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const target = ".env";
if (existsSync(target)) {
  console.log(".env already exists");
  process.exit(0);
}

const password = randomBytes(18).toString("hex");
const values = {
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  APP_CONFIG_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  ADMIN_PASSWORD: randomBytes(18).toString("hex"),
  RUSTFS_SECRET_ACCESS_KEY: randomBytes(18).toString("hex"),
};
let contents = readFileSync(".env.example", "utf8").replaceAll("replace-with-a-random-hex-password", password);
for (const [name, value] of Object.entries(values)) {
  contents = contents.replace(new RegExp(`^${name}=.*$`, "m"), `${name}=${value}`);
}
writeFileSync(target, contents, { flag: "wx", mode: 0o600 });
console.log("Created .env. The local administrator credentials are in that file.");
