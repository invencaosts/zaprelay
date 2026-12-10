import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config.js";
import { SessionLease, sessionStatus } from "../src/lease.js";
import { SendResultUnknownError, SessionLoggedOutError } from "../src/types.js";
import { resolveSelfJid, WhatsAppService, type SocketLike } from "../src/whatsapp.js";
import { encryptionKey, MemoryRepository } from "./helpers.js";

function config(repository: MemoryRepository): AppConfig {
  return {
    port: 0, apiKey: "secret", targetNumber: "5571999999999", encryptionKey,
    leaseTtlMs: 120_000, renewIntervalMs: 30_000, connectTimeoutMs: 30_000,
    pairTimeoutMs: 30_000, repository,
  };
}

async function paired(repository: MemoryRepository): Promise<void> {
  const lease = await SessionLease.acquire(repository, encryptionKey, 120_000);
  await lease.updateCreds({ me: { id: "5571999999999:1@s.whatsapp.net", name: "ZapRelay" } });
  await lease.release();
}

function socketThat(
  emissions: Array<[string, unknown]>,
  sendMessage: any = vi.fn(async () => ({ key: { id: "message-id" } })),
  disconnect: any = vi.fn(async () => undefined),
  acknowledge = true,
): SocketLike {
  const emitter = new EventEmitter();
  queueMicrotask(() => {
    for (const [event, value] of emissions) emitter.emit(event, value);
  });
  return {
    ev: emitter as unknown as SocketLike["ev"],
    sendMessage: (async (...args: any[]) => {
      const message = await sendMessage(...args);
      if (acknowledge && message?.key?.id) {
        queueMicrotask(() => emitter.emit("messages.update", [{
          key: { id: message.key.id }, update: { status: 3 },
        }]));
      }
      return message;
    }) as unknown as SocketLike["sendMessage"],
    disconnect,
  };
}

describe("WhatsAppService", () => {
  it("envia uma única vez somente para o destino fixo", async () => {
    const repository = new MemoryRepository();
    await paired(repository);
    const sendMessage = vi.fn(async () => ({ key: { id: "message-id" } }));
    const service = new WhatsAppService(config(repository), () => socketThat([
      ["connection.update", { connection: "open" }],
    ], sendMessage));

    await service.sendText("lembrete");
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sendMessage).toHaveBeenCalledWith("5571999999999@s.whatsapp.net", { text: "lembrete" });
  });

  it("normaliza o JID próprio e aceita somente a variante brasileira do nono dígito", () => {
    expect(resolveSelfJid("5511987654321", "5511987654321:42@s.whatsapp.net"))
      .toBe("5511987654321@s.whatsapp.net");
    expect(resolveSelfJid("5511987654321", "551187654321:7@s.whatsapp.net"))
      .toBe("551187654321@s.whatsapp.net");
    expect(() => resolveSelfJid("5511987654321", "551187654320:7@s.whatsapp.net"))
      .toThrow("não corresponde");
    expect(() => resolveSelfJid("12025550123", "12025550124:2@s.whatsapp.net"))
      .toThrow("não corresponde");
  });

  it("bloqueia número divergente antes de abrir socket ou enviar", async () => {
    const repository = new MemoryRepository();
    await paired(repository);
    const factory = vi.fn(() => socketThat([["connection.update", { connection: "open" }]]));
    const mismatched = config(repository);
    mismatched.targetNumber = "5511888888888";
    const service = new WhatsAppService(mismatched, factory);
    await expect(service.sendText("não enviar")).rejects.toThrow("não corresponde");
    expect(factory).not.toHaveBeenCalled();
  });

  it("marca logout e exige pareamento explícito antes de reutilizar a sessão", async () => {
    const repository = new MemoryRepository();
    await paired(repository);
    const loggedOut = Object.assign(new Error("logged out"), { output: { statusCode: 401 } });
    const service = new WhatsAppService(config(repository), () => socketThat([
      ["connection.update", { connection: "close", lastDisconnect: { error: loggedOut, date: new Date() } }],
    ]));

    await expect(service.sendText("teste")).rejects.toBeInstanceOf(SessionLoggedOutError);
    await expect(sessionStatus(repository, encryptionKey)).resolves.toMatchObject({ paired: false });

    const qrs: string[] = [];
    const reconnect = new WhatsAppService(config(repository), () => socketThat([
      ["connection.update", { qr: "new-qr" }],
      ["creds.update", { me: { id: "5571999999999:1@s.whatsapp.net", name: "ZapRelay" } }],
      ["connection.update", { connection: "open" }],
    ]));
    await reconnect.connect((qr) => qrs.push(qr));
    expect(qrs).toEqual(["new-qr"]);
    await expect(sessionStatus(repository, encryptionKey)).resolves.toMatchObject({ paired: true });
  });

  it("recria o socket quando o WhatsApp exige restart após parear", async () => {
    const repository = new MemoryRepository();
    const restart = Object.assign(new Error("restart"), { output: { statusCode: 515 } });
    let calls = 0;
    const service = new WhatsAppService(config(repository), () => {
      calls += 1;
      return calls === 1
        ? socketThat([["connection.update", { qr: "qr" }], ["connection.update", {
            connection: "close", lastDisconnect: { error: restart, date: new Date() },
          }]])
        : socketThat([["creds.update", {
            me: { id: "5571999999999:1@s.whatsapp.net", name: "ZapRelay" },
          }], ["connection.update", { connection: "open" }]]);
    });
    await service.connect(() => undefined);
    expect(calls).toBe(2);
    await expect(sessionStatus(repository, encryptionKey)).resolves.toMatchObject({ paired: true });
  });

  it("interrompe envio pendente sem tentar novamente", async () => {
    const repository = new MemoryRepository();
    await paired(repository);
    const sendMessage = vi.fn(() => new Promise(() => undefined));
    const disconnect = vi.fn(async () => { throw new Error("transport already closed"); });
    const service = new WhatsAppService(config(repository), () => socketThat([
      ["connection.update", { connection: "open" }],
    ], sendMessage, disconnect));
    const controller = new AbortController();
    const sending = service.sendText("teste", controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    await expect(sending).rejects.toThrow("incerto");
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it("classifica rejeição do POST e falha posterior de persistência como resultado incerto", async () => {
    const rejectedRepository = new MemoryRepository();
    await paired(rejectedRepository);
    const rejectedSend = vi.fn(async () => { throw new Error("connection reset"); });
    const rejectedService = new WhatsAppService(config(rejectedRepository), () => socketThat([
      ["connection.update", { connection: "open" }],
    ], rejectedSend));
    await expect(rejectedService.sendText("teste")).rejects.toBeInstanceOf(SendResultUnknownError);
    expect(rejectedSend).toHaveBeenCalledOnce();

    const persistenceRepository = new MemoryRepository();
    await paired(persistenceRepository);
    let persistLease: SessionLease;
    const sent = vi.fn(async () => {
      const pending = persistLease.updateCreds({ platform: "after-send" });
      persistenceRepository.failWrites = true;
      void pending.catch(() => undefined);
      return { key: { id: "message-id" } };
    });
    const persistenceService = new WhatsAppService(config(persistenceRepository), (lease) => {
      persistLease = lease;
      return socketThat([["connection.update", { connection: "open" }]], sent);
    });
    await expect(persistenceService.sendText("teste")).rejects.toBeInstanceOf(SendResultUnknownError);
    expect(sent).toHaveBeenCalledOnce();
  });

  it("não fecha como sucesso antes da confirmação SERVER_ACK", async () => {
    const repository = new MemoryRepository();
    await paired(repository);
    const unacknowledged = vi.fn(async () => ({ key: { id: "message-id" } }));
    const shortConfig = config(repository);
    shortConfig.connectTimeoutMs = 50;
    const service = new WhatsAppService(shortConfig, () => socketThat([
      ["connection.update", { connection: "open" }],
    ], unacknowledged, vi.fn(async () => undefined), false));
    await expect(service.sendText("teste")).rejects.toBeInstanceOf(SendResultUnknownError);
    expect(unacknowledged).toHaveBeenCalledOnce();
  });
});
