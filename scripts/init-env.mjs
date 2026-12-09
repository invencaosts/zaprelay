import { randomBytes } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(root, ".env.example");
const destination = resolve(root, ".env");
const workerSecrets = resolve(root, "apps/mcp-worker/.dev.vars");

const template = await readFile(source, "utf8");
const apiKey = randomBytes(32).toString("hex");
const contents = template
  .replace("EVOLUTION_API_KEY=GERADO_PELO_SCRIPT", `EVOLUTION_API_KEY=${apiKey}`)
  .replace("POSTGRES_PASSWORD=GERADO_PELO_SCRIPT", `POSTGRES_PASSWORD=${randomBytes(24).toString("hex")}`);
const targetNumber = /^WHATSAPP_TARGET_NUMBER=(\d+)$/m.exec(contents)?.[1];
if (!targetNumber) throw new Error("WHATSAPP_TARGET_NUMBER ausente ou inválido no .env.example");

let createdEnv = false;
try {
  await writeFile(destination, contents, { encoding: "utf8", flag: "wx", mode: 0o600 });
  await chmod(destination, 0o600);
  createdEnv = true;
  console.log("Arquivo .env criado.");
} catch (error) {
  if (error?.code === "EEXIST") {
    console.error("O arquivo .env já existe; nenhuma alteração foi feita.");
  } else {
    throw error;
  }
}

if (createdEnv) {
  const devVars = [
    `EVOLUTION_API_KEY=\"${apiKey}\"`,
    `WHATSAPP_TARGET_NUMBER=\"${targetNumber}\"`,
    `DEV_BEARER_TOKEN=\"${randomBytes(32).toString("hex")}\"`,
    'ADMIN_EMAIL="voce@example.com"',
    'ADMIN_PASSWORD="nao-usado-no-modo-local"',
    "",
  ].join("\n");
  try {
    await writeFile(workerSecrets, devVars, { encoding: "utf8", flag: "wx", mode: 0o600 });
    await chmod(workerSecrets, 0o600);
    console.log("Arquivo apps/mcp-worker/.dev.vars criado com a mesma chave da Evolution.");
  } catch (error) {
    if (error?.code === "EEXIST") {
      console.error("apps/mcp-worker/.dev.vars já existe; sincronize EVOLUTION_API_KEY manualmente.");
    } else {
      throw error;
    }
  }
  console.log("Ajuste WHATSAPP_TARGET_NUMBER no .env e em apps/mcp-worker/.dev.vars antes de iniciar.");
} else {
  process.exitCode = 1;
}
