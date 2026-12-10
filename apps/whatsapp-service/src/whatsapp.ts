import { Browsers, DisconnectReason, makeWASocket, type ConnectionState, type WASocket } from "@whiskeysockets/baileys";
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
      const socket = await this.connectSocket(lease, this.config.connectTimeoutMs, () => undefined, operationSignal);
      let rejectAbort!: (error: Error) => void;
      const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
      const abortDuringSend = () => {
        rejectAbort(new Error("O resultado do envio é incerto porque a operação foi interrompida"));
        void socket.disconnect(new Error("Envio cancelado ou expirado")).catch(() => undefined);
      };
      operationSignal.addEventListener("abort", abortDuringSend, { once: true });
      let sendStarted = false;
      try {
        await lease.renew();
        if (operationSignal.aborted) throw new Error("Operação cancelada antes do envio");
        // Após esta chamada começar, um erro é ambíguo e o serviço jamais repete o envio.
        sendStarted = true;
        await Promise.race([
          socket.sendMessage(`${this.config.targetNumber}@s.whatsapp.net`, { text }),
          aborted,
        ]);
        await lease.flush();
      } catch (error) {
        if (sendStarted) throw new SendResultUnknownError();
        throw error;
      } finally {
        operationSignal.removeEventListener("abort", abortDuringSend);
        await socket.disconnect(new Error("Envio concluído")).catch(() => undefined);
      }
    }, signal);
  }
}
