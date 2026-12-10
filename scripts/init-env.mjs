import { randomBytes } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = resolve(root, ".env");
const devVarsPath = resolve(root, "apps/mcp-worker/.dev.vars");

function parse(source) {
  return Object.fromEntries(source.split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => {
      const index = line.indexOf("=");
      return [line.slice(0, index), line.slice(index + 1).replace(/^['\"]|['\"]$/g, "")];
    }));
}

async function readOptional(path) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return "";
    throw error;
  }
}

function appendMissing(source, values) {
  const current = parse(source);
  const additions = Object.entries(values)
    .filter(([key]) => !Object.prototype.hasOwnProperty.call(current, key))
    .map(([key, value]) => `${key}=${value}`);
  if (additions.length === 0) return source;
  const prefix = source && !source.endsWith("\n") ? "\n" : "";
  return `${source}${prefix}${additions.join("\n")}\n`;
}

const [currentEnv, currentDevVars] = await Promise.all([readOptional(envPath), readOptional(devVarsPath)]);
const env = parse(currentEnv);
const devVars = parse(currentDevVars);
if (env.WHATSAPP_API_KEY && devVars.WHATSAPP_API_KEY && env.WHATSAPP_API_KEY !== devVars.WHATSAPP_API_KEY) {
  throw new Error("WHATSAPP_API_KEY diverge entre .env e apps/mcp-worker/.dev.vars");
}
const apiKey = env.WHATSAPP_API_KEY || devVars.WHATSAPP_API_KEY || randomBytes(32).toString("hex");
const targetNumber = env.WHATSAPP_TARGET_NUMBER || devVars.WHATSAPP_TARGET_NUMBER || "5571999999999";
const sessionKey = env.SESSION_ENCRYPTION_KEY || randomBytes(32).toString("base64");

const nextEnv = appendMissing(currentEnv, {
  PORT: "8090",
  WHATSAPP_HTTP_PORT: "8090",
  WHATSAPP_API_KEY: apiKey,
  WHATSAPP_TARGET_NUMBER: targetNumber,
  SESSION_ENCRYPTION_KEY: sessionKey,
  WHATSAPP_CONNECT_TIMEOUT_MS: "90000",
  WHATSAPP_PAIR_TIMEOUT_MS: "180000",
  SESSION_LEASE_TTL_MS: "120000",
  SESSION_RENEW_INTERVAL_MS: "30000",
  SESSION_STORAGE: "file",
  SESSION_FILE: "../../.local/baileys/session.json",
  R2_ENDPOINT: "",
  R2_BUCKET: "",
  R2_ACCESS_KEY_ID: "",
  R2_SECRET_ACCESS_KEY: "",
  R2_SESSION_KEY: "sessions/pessoal.json",
});
const nextDevVars = appendMissing(currentDevVars, {
  WHATSAPP_API_KEY: `\"${apiKey}\"`,
  WHATSAPP_API_URL: `\"http://localhost:${env.WHATSAPP_HTTP_PORT || "8090"}\"`,
  DEV_BEARER_TOKEN: `\"${devVars.DEV_BEARER_TOKEN || randomBytes(32).toString("hex")}\"`,
  ADMIN_EMAIL: `\"${devVars.ADMIN_EMAIL || "voce@example.com"}\"`,
  ADMIN_PASSWORD: `\"${devVars.ADMIN_PASSWORD || "nao-usado-no-modo-local"}\"`,
});

await Promise.all([
  writeFile(envPath, nextEnv, { encoding: "utf8", mode: 0o600 }),
  writeFile(devVarsPath, nextDevVars, { encoding: "utf8", mode: 0o600 }),
]);
await Promise.all([chmod(envPath, 0o600), chmod(devVarsPath, 0o600)]);

console.log("Ambiente atualizado sem substituir valores existentes.");
console.log("Ajuste WHATSAPP_TARGET_NUMBER no .env antes de conectar a nova sessão Baileys.");
