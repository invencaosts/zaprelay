import {
  Browsers,
  DisconnectReason,
  jidNormalizedUser,
  makeWASocket,
  proto,
  type ConnectionState,
  type WASocket,
} from "@whiskeysockets/baileys";
import pino from "pino";
import type { AppConfig } from "./config.js";
import { SessionLease } from "./lease.js";
import { SendResultUnknownError, SessionLoggedOutError } from "./types.js";

export interface SocketLike {
  ev: WASocket["ev"];
  sendMessage: WASocket["sendMessage"];
  disconnect(error?: Error): Promise<void>;
}
export type SocketFactory = (lease: SessionLease) => SocketLike;

function disconnectCode(update: Partial<ConnectionState>): number | undefined {
  const error = update.lastDisconnect?.error as Error & { output?: { statusCode?: number }; statusCode?: number };
  return error?.output?.statusCode ?? error?.statusCode;
}

function sameBrazilianNumber(left: string, right: string): boolean {
  if (!left.startsWith("55") || !right.startsWith("55")) return false;
  const [longer, shorter] = left.length > right.length ? [left, right] : [right, left];
  // Brasil: DDI 55 + DDD de 2 dígitos + nono dígito 9 + número de 8 dígitos.
  return longer.length === 13
    && shorter.length === 12
    && longer[4] === "9"
    && `${longer.slice(0, 4)}${longer.slice(5)}` === shorter;
}

export function resolveSelfJid(configuredNumber: string, authenticatedId: string | undefined): string {
  if (!authenticatedId) throw new SessionLoggedOutError();
  const jid = jidNormalizedUser(authenticatedId);
  const number = jid.split("@", 1)[0] ?? "";
  if (!/^\d{10,15}$/.test(number)) throw new Error("A identidade autenticada do WhatsApp não contém um número válido");
  if (configuredNumber !== number && !sameBrazilianNumber(configuredNumber, number)) {
    throw new Error("O número configurado não corresponde à conta autenticada do WhatsApp");
  }
  return jid;
}

export class WhatsAppService {
  private readonly socketFactory: SocketFactory;

  constructor(private readonly config: AppConfig, socketFactory?: SocketFactory) {
    this.socketFactory = socketFactory ?? ((lease) => makeWASocket({
      auth: lease.authState(),
      logger: pino({ level: "silent" }),
      browser: Browsers.ubuntu("ZapRelay"),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      connectTimeoutMs: config.connectTimeoutMs,
      defaultQueryTimeoutMs: config.connectTimeoutMs,
      autoConnect: true,
    }));
  }

  private async connectSocket(lease: SessionLease, timeoutMs: number, onQr: (qr: string) => void, signal: AbortSignal): Promise<SocketLike> {
    const deadline = Date.now() + timeoutMs;
    for (let restart = 0; restart < 3; restart += 1) {
      if (signal.aborted) throw new Error("Operação cancelada");
      const socket = this.socketFactory(lease);
      const outcome = await new Promise<"open" | "restart">((resolve, reject) => {
        const settle = <T>(action: () => T) => {
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
          return action();
        };
        const abort = () => settle(() => reject(new Error("Operação cancelada")));
        const timer = setTimeout(
          () => settle(() => reject(new Error("O WhatsApp não conectou dentro do tempo esperado"))),
          Math.max(1, deadline - Date.now()),
        );
        signal.addEventListener("abort", abort, { once: true });
        socket.ev.on("creds.update", (update) => { void lease.updateCreds(update).catch(reject); });
        socket.ev.on("connection.update", (update) => {
          if (update.qr) onQr(update.qr);
          if (update.connection === "open") {
            settle(() => { void lease.flush().then(() => resolve("open"), reject); });
          } else if (update.connection === "close") {
            settle(() => {
              const code = disconnectCode(update);
              if (code === DisconnectReason.restartRequired) void lease.flush().then(() => resolve("restart"), reject);
              else if (code === DisconnectReason.loggedOut) {
                void lease.markNeedsPairing().then(() => reject(new SessionLoggedOutError()), reject);
              }
              else reject(new Error("A conexão com o WhatsApp foi encerrada antes de ficar pronta"));
            });
          }
        });
      }).catch(async (error) => {
        await socket.disconnect(new Error("ZapRelay encerrou a tentativa")).catch(() => undefined);
        throw error;
      });
      if (outcome === "open") return socket;
      await socket.disconnect(new Error("Reiniciando após pareamento")).catch(() => undefined);
    }
    throw new Error("O WhatsApp pediu reinicializações demais durante a conexão");
  }

  private async withLease<T>(timeoutMs: number, action: (lease: SessionLease, signal: AbortSignal) => Promise<T>, outerSignal?: AbortSignal): Promise<T> {
    if (outerSignal?.aborted) throw new Error("Operação cancelada");
    const lease = await SessionLease.acquire(this.config.repository, this.config.encryptionKey, this.config.leaseTtlMs);
    const controller = new AbortController();
    const abort = () => controller.abort();
    outerSignal?.addEventListener("abort", abort, { once: true });
    if (outerSignal?.aborted) controller.abort();
    const deadline = setTimeout(() => controller.abort(), timeoutMs);
    let heartbeatError: unknown;
    const heartbeat = setInterval(() => {
      void lease.renew().catch((error) => { heartbeatError = error; controller.abort(); });
    }, this.config.renewIntervalMs);
    try {
      const result = await action(lease, controller.signal);
      if (heartbeatError) throw heartbeatError;
      await lease.flush();
      return result;
    } finally {
      clearTimeout(deadline);
      clearInterval(heartbeat);
      outerSignal?.removeEventListener("abort", abort);
      await lease.release().catch(() => undefined);
    }
  }

  private async sendOnceAndAwaitServerAck(
    socket: SocketLike,
    jid: string,
    text: string,
    aborted: Promise<never>,
  ): Promise<void> {
    let messageId: string | undefined;
    const acknowledged = new Set<string>();
    let resolveAck!: () => void;
    let ackTimer: NodeJS.Timeout | undefined;
    const ack = new Promise<void>((resolve) => {
      resolveAck = resolve;
    });
    const onUpdate = (updates: Array<{ key: { id?: string | null }; update: { status?: number | null } }>) => {
      for (const update of updates) {
        const id = update.key.id ?? undefined;
        if (id && (update.update.status ?? 0) >= proto.WebMessageInfo.Status.SERVER_ACK) {
          acknowledged.add(id);
          if (id === messageId) resolveAck();
        }
      }
    };
    socket.ev.on("messages.update", onUpdate);
    try {
      const message = await Promise.race([socket.sendMessage(jid, { text }), aborted]);
      messageId = message?.key.id ?? undefined;
      if (!messageId) throw new SendResultUnknownError();
      if (acknowledged.has(messageId)) resolveAck();
      const timeout = new Promise<never>((_, reject) => {
        ackTimer = setTimeout(
          () => reject(new SendResultUnknownError()),
          Math.min(10_000, this.config.connectTimeoutMs),
        );
        ackTimer.unref();
      });
      await Promise.race([ack, aborted, timeout]);
    } finally {
      if (ackTimer) clearTimeout(ackTimer);
      socket.ev.off("messages.update", onUpdate);
    }
  }

  connect(onQr: (qr: string) => void, signal?: AbortSignal): Promise<void> {
    return this.withLease(this.config.pairTimeoutMs, async (lease, operationSignal) => {
      await lease.preparePairing();
      const socket = await this.connectSocket(lease, this.config.pairTimeoutMs, onQr, operationSignal);
      try { await lease.flush(); }
      finally { await socket.disconnect(new Error("Pareamento concluído")).catch(() => undefined); }
    }, signal);
  }

  sendText(text: string, signal?: AbortSignal): Promise<void> {
    return this.withLease(this.config.connectTimeoutMs, async (lease, operationSignal) => {
      if (!lease.paired) throw new SessionLoggedOutError();
      const selfJid = resolveSelfJid(this.config.targetNumber, lease.authState().creds.me?.id);
      const socket = await this.connectSocket(lease, this.config.connectTimeoutMs, () => undefined, operationSignal);
      let abortDuringSend: (() => void) | undefined;
      let sendStarted = false;
      try {
        await lease.renew();
        if (operationSignal.aborted) throw new Error("Operação cancelada antes do envio");
        let rejectAbort!: (error: Error) => void;
        const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
        abortDuringSend = () => {
          rejectAbort(new Error("O resultado do envio é incerto porque a operação foi interrompida"));
          void socket.disconnect(new Error("Envio cancelado ou expirado")).catch(() => undefined);
        };
        operationSignal.addEventListener("abort", abortDuringSend, { once: true });
        // Após esta chamada começar, um erro é ambíguo e o serviço jamais repete o envio.
        sendStarted = true;
        await this.sendOnceAndAwaitServerAck(socket, selfJid, text, aborted);
        await lease.flush();
      } catch (error) {
        if (sendStarted) throw new SendResultUnknownError();
        throw error;
      } finally {
        if (abortDuringSend) operationSignal.removeEventListener("abort", abortDuringSend);
        await socket.disconnect(new Error("Envio concluído")).catch(() => undefined);
      }
    }, signal);
  }
}
