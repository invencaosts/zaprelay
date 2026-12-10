import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseEnv(source) {
  return Object.fromEntries(source.split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => {
      const index = line.indexOf("=");
      return [line.slice(0, index), line.slice(index + 1).replace(/^['\"]|['\"]$/g, "")];
    }));
}

let fileEnv = {};
try {
  fileEnv = parseEnv(await readFile(resolve(root, ".env"), "utf8"));
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}
const env = { ...fileEnv, ...process.env };
const apiUrl = (env.WHATSAPP_API_URL || `http://127.0.0.1:${env.WHATSAPP_HTTP_PORT || "8090"}`).replace(/\/$/, "");
const apiKey = env.WHATSAPP_API_KEY;
if (!apiKey) throw new Error("WHATSAPP_API_KEY ausente; execute npm run env:init");

async function request(path, init = {}) {
  return fetch(`${apiUrl}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${apiKey}`, ...init.headers },
  });
}

async function status() {
  const response = await request("/session/status");
  if (!response.ok) throw new Error(`Serviço WhatsApp respondeu HTTP ${response.status}`);
  console.log(JSON.stringify(await response.json(), null, 2));
}

async function saveQr(dataUrl) {
  const match = /^data:image\/png;base64,(.+)$/.exec(dataUrl || "");
  if (!match) return false;
  const directory = resolve(root, ".local");
  const output = resolve(directory, "whatsapp-qr.png");
  await mkdir(directory, { recursive: true });
  await writeFile(output, Buffer.from(match[1], "base64"), { mode: 0o600 });
  console.log(`QR Code salvo em ${output}`);
  return true;
}

async function connect() {
  const response = await request("/session/connect", { method: "POST" });
  if (!response.ok || !response.body) throw new Error(`Serviço WhatsApp respondeu HTTP ${response.status}`);

  let buffer = "";
  let event = "message";
  const decoder = new TextDecoder();
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const records = buffer.split("\n\n");
    buffer = records.pop() || "";
    for (const record of records) {
      let data = "";
      for (const line of record.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (!data) continue;
      const payload = JSON.parse(data);
      if (event === "qr") {
        if (!(await saveQr(payload.dataUrl))) {
          console.log("QR recebido, mas não foi possível gerar a imagem. Tente novamente.");
        }
      } else if (event === "connected") {
        console.log("WhatsApp conectado; sessão persistida.");
      } else if (event === "error") {
        throw new Error(payload.message || "Falha ao conectar a sessão");
      }
      event = "message";
    }
  }
}

const command = process.argv[2];
if (command === "status") await status();
else if (command === "connect") await connect();
else throw new Error("Uso: node scripts/whatsapp.mjs <connect|status>");
