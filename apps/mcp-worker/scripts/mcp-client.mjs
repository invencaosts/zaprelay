import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const appDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseEnv(source) {
  return Object.fromEntries(
    source
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => {
        const separator = line.indexOf("=");
        const key = line.slice(0, separator);
        const value = line.slice(separator + 1).replace(/^['"]|['"]$/g, "");
        return [key, value];
      }),
  );
}

async function localToken() {
  if (process.env.DEV_BEARER_TOKEN) return process.env.DEV_BEARER_TOKEN;
  try {
    const variables = parseEnv(await readFile(resolve(appDirectory, ".dev.vars"), "utf8"));
    if (variables.DEV_BEARER_TOKEN) return variables.DEV_BEARER_TOKEN;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  throw new Error("DEV_BEARER_TOKEN ausente. Execute npm run env:init primeiro.");
}

const command = process.argv[2];
if (command !== "tools" && command !== "send") {
  throw new Error("Uso: npm run mcp:tools | npm run mcp:send -- <texto>");
}

const text = process.argv.slice(3).join(" ").trim();
if (command === "send" && !text) throw new Error("Informe o texto da mensagem após --.");

const endpoint = new URL(process.env.MCP_URL || "http://localhost:8787/mcp");
const transport = new StreamableHTTPClientTransport(endpoint, {
  authProvider: { token: localToken },
});
const client = new Client({ name: "zaprelay-local-client", version: "0.1.0" });

try {
  await client.connect(transport);
  if (command === "tools") {
    const result = await client.listTools();
    for (const tool of result.tools) console.log(`${tool.name}: ${tool.description || "sem descrição"}`);
  } else {
    const result = await client.callTool({ name: "enviar_whatsapp", arguments: { texto: text } });
    const output = result.content
      .filter((item) => item.type === "text")
      .map((item) => item.text)
      .join("\n");
    if (result.isError) throw new Error(output || "A ferramenta recusou o envio.");
    console.log(output || "Mensagem enviada.");
  }
} finally {
  await client.close();
}
