import { once } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config.js";
import { createHttpServer } from "../src/server.js";
import { SendResultUnknownError } from "../src/types.js";
import { encryptionKey, MemoryRepository } from "./helpers.js";

async function runningServer(whatsapp: { connect: any; sendText: any }) {
  const config: AppConfig = {
    port: 0, apiKey: "api-secret", targetNumber: "5571999999999", encryptionKey,
    leaseTtlMs: 120_000, renewIntervalMs: 30_000, connectTimeoutMs: 30_000,
    pairTimeoutMs: 30_000, repository: new MemoryRepository(),
  };
  const server = createHttpServer(config, whatsapp);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server address unavailable");
  return { server, url: `http://127.0.0.1:${address.port}` };
}

describe("HTTP API", () => {
  it("mantém health público e protege o restante", async () => {
    const app = await runningServer({ connect: vi.fn(), sendText: vi.fn() });
    try {
      expect((await fetch(`${app.url}/health`)).status).toBe(200);
      expect((await fetch(`${app.url}/session/status`)).status).toBe(401);
    } finally { app.server.close(); }
  });

  it("aceita somente text e nunca recebe destinatário", async () => {
    const sendText = vi.fn(async () => undefined);
    const app = await runningServer({ connect: vi.fn(), sendText });
    try {
      const headers = { authorization: "Bearer api-secret", "content-type": "application/json" };
      const invalid = await fetch(`${app.url}/messages/send`, {
        method: "POST", headers, body: JSON.stringify({ text: "teste", number: "5511888888888" }),
      });
      expect(invalid.status).toBe(400);
      expect(sendText).not.toHaveBeenCalled();
      const valid = await fetch(`${app.url}/messages/send`, {
        method: "POST", headers, body: JSON.stringify({ text: "teste" }),
      });
      expect(valid.status).toBe(200);
      expect(sendText).toHaveBeenCalledWith("teste", expect.any(AbortSignal));
    } finally { app.server.close(); }
  });

  it("emite QR como data URL no stream", async () => {
    const connect = vi.fn(async (onQr: (qr: string) => void) => { onQr("qr-value"); });
    const app = await runningServer({ connect, sendText: vi.fn() });
    try {
      const response = await fetch(`${app.url}/session/connect`, {
        method: "POST", headers: { authorization: "Bearer api-secret" },
      });
      const body = await response.text();
      expect(body).toContain("event: qr");
      expect(body).toContain("data:image/png;base64,");
      expect(body).toContain("event: connected");
    } finally { app.server.close(); }
  });

  it("termina o SSE com segurança quando há QR pendente e a conexão falha", async () => {
    const connect = vi.fn(async (onQr: (qr: string) => void) => {
      onQr("qr-before-error");
      throw new Error("remote failure");
    });
    const app = await runningServer({ connect, sendText: vi.fn() });
    try {
      const response = await fetch(`${app.url}/session/connect`, {
        method: "POST", headers: { authorization: "Bearer api-secret" },
      });
      const body = await response.text();
      expect(body).toContain("event: qr");
      expect(body).toContain("event: error");
    } finally { app.server.close(); }
  });

  it("retorna código explícito quando o resultado do envio é ambíguo", async () => {
    const sendText = vi.fn(async () => { throw new SendResultUnknownError(); });
    const app = await runningServer({ connect: vi.fn(), sendText });
    try {
      const response = await fetch(`${app.url}/messages/send`, {
        method: "POST",
        headers: { authorization: "Bearer api-secret", "content-type": "application/json" },
        body: JSON.stringify({ text: "teste" }),
      });
      expect(response.status).toBe(504);
      await expect(response.json()).resolves.toMatchObject({ code: "SEND_RESULT_UNKNOWN" });
      expect(sendText).toHaveBeenCalledOnce();
    } finally { app.server.close(); }
  });
});
