import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function parseEnv(source) {
  return Object.fromEntries(
    source
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => {
        const separator = line.indexOf("=");
        return [line.slice(0, separator), line.slice(separator + 1).replace(/^['"]|['"]$/g, "")];
      }),
  );
}

const fileEnv = parseEnv(await readFile(resolve(root, ".env"), "utf8"));
const env = { ...fileEnv, ...process.env };
const baseUrl = (env.EVOLUTION_API_URL || "http://127.0.0.1:8080").replace(/\/$/, "");
const apiKey = env.EVOLUTION_API_KEY;
const instance = env.EVOLUTION_INSTANCE_NAME || "pessoal";

if (!apiKey) throw new Error("EVOLUTION_API_KEY ausente no .env");

async function request(path, init = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      apikey: apiKey,
      ...init.headers,
    },
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!response.ok) {
    const error = new Error(`Evolution respondeu HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

async function saveQr(data) {
  const raw = data?.base64 || data?.qrcode?.base64 || data?.code?.base64;
  if (!raw || typeof raw !== "string") return false;
  const match = raw.match(/^data:image\/png;base64,(.+)$/);
  const encoded = match?.[1] || raw;
  const directory = resolve(root, ".local");
  const output = resolve(directory, "whatsapp-qr.png");
  await mkdir(directory, { recursive: true });
  await writeFile(output, Buffer.from(encoded, "base64"), { mode: 0o600 });
  console.log(`QR Code salvo em ${output}`);
  return true;
}

async function connect() {
  const data = await request(`/instance/connect/${encodeURIComponent(instance)}`);
  if (data?.pairingCode || data?.qrcode?.pairingCode) {
    console.log(`Código de pareamento: ${data.pairingCode || data.qrcode.pairingCode}`);
  }
  if (!(await saveQr(data))) {
    console.log("Nenhum QR Code retornado. A instância pode já estar conectada.");
  }
}

async function setup() {
  let found = [];
  try {
    found = await request(
      `/instance/fetchInstances?instanceName=${encodeURIComponent(instance)}`,
    );
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  const instances = Array.isArray(found) ? found : [found];
  const exists = instances.some((entry) =>
    [entry?.name, entry?.instanceName, entry?.instance?.instanceName].includes(instance),
  );
  if (exists) {
    console.log(`A instância ${instance} já existe; solicitando conexão.`);
    await connect();
    return;
  }

  const created = await request("/instance/create", {
    method: "POST",
    body: JSON.stringify({
      instanceName: instance,
      integration: "WHATSAPP-BAILEYS",
      qrcode: true,
    }),
  });
  console.log(`Instância ${instance} criada.`);
  if (!(await saveQr(created))) await connect();
}

async function status() {
  const data = await request(`/instance/connectionState/${encodeURIComponent(instance)}`);
  console.log(JSON.stringify(data, null, 2));
}

const command = process.argv[2];
if (command === "setup") await setup();
else if (command === "connect") await connect();
else if (command === "status") await status();
else {
  console.error("Uso: node scripts/evolution.mjs <setup|connect|status>");
  process.exitCode = 1;
}
