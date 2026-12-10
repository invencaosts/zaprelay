import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { toDataURL } from "qrcode";
import type { AppConfig } from "./config.js";
import { sessionStatus } from "./lease.js";
import { SendResultUnknownError, SessionBusyError, SessionLoggedOutError } from "./types.js";
import type { WhatsAppService } from "./whatsapp.js";

function secureEqual(left: string, right: string): boolean {
  const a = createHash("sha256").update(left).digest();
  const b = createHash("sha256").update(right).digest();
  return timingSafeEqual(a, b);
}

function authorized(request: IncomingMessage, secret: string): boolean {
  const header = request.headers.authorization;
  const match = typeof header === "string" ? /^Bearer[ \t]+([^\s]+)$/i.exec(header) : null;
  return Boolean(match?.[1] && secureEqual(match[1], secret));
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage, maximum = 32 * 1024): Promise<unknown> {
  const declared = Number(request.headers["content-length"]);
  if (Number.isFinite(declared) && declared > maximum) throw new RangeError("Corpo muito grande");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maximum) throw new RangeError("Corpo muito grande");
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new SyntaxError("JSON inválido");
  }
}

function publicError(error: unknown): { status: number; message: string; code?: string } {
  if (error instanceof SessionBusyError) return { status: 409, message: error.message };
  if (error instanceof SessionLoggedOutError) return { status: 412, message: error.message };
  if (error instanceof SendResultUnknownError) return { status: 504, message: error.message, code: error.code };
  if (error instanceof RangeError || error instanceof SyntaxError) return { status: 400, message: error.message };
  return { status: 503, message: "O serviço do WhatsApp não conseguiu concluir a operação" };
}

export function createHttpServer(config: AppConfig, whatsapp: Pick<WhatsAppService, "connect" | "sendText">) {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "GET" && url.pathname === "/health") {
      return json(response, 200, { status: "ok", service: "zaprelay-whatsapp" });
    }
    if (!authorized(request, config.apiKey)) {
      response.setHeader("www-authenticate", "Bearer");
      return json(response, 401, { error: "Unauthorized" });
    }

    if (request.method === "GET" && url.pathname === "/session/status") {
      try {
        return json(response, 200, await sessionStatus(config.repository, config.encryptionKey));
      } catch {
        return json(response, 503, { error: "Não foi possível ler o estado da sessão" });
      }
    }

    if (request.method === "POST" && url.pathname === "/session/connect") {
      response.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      });
      const emit = (event: string, data: unknown) => {
        if (!response.destroyed && !response.writableEnded) {
          response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        }
      };
      const controller = new AbortController();
      response.on("close", () => controller.abort());
      const keepAlive = setInterval(() => { if (!response.destroyed) response.write(": keepalive\n\n"); }, 15_000);
      const pendingQrEvents: Promise<void>[] = [];
      emit("status", { state: "connecting" });
      try {
        await whatsapp.connect((qr) => {
          const pending = toDataURL(qr, { errorCorrectionLevel: "M", margin: 2 })
            .then((dataUrl) => emit("qr", { qr, dataUrl }))
            .catch(() => emit("qr", { qr }));
          pendingQrEvents.push(pending);
        }, controller.signal);
        await Promise.all(pendingQrEvents);
        emit("connected", { state: "open" });
      } catch (error) {
        await Promise.allSettled(pendingQrEvents);
        const safe = publicError(error);
        emit("error", { message: safe.message });
      } finally {
        clearInterval(keepAlive);
        await Promise.allSettled(pendingQrEvents);
        response.end();
      }
      return;
    }

    if (request.method === "POST" && url.pathname === "/messages/send") {
      try {
        const body = await readJson(request);
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new SyntaxError("O corpo deve ser um objeto JSON");
        const object = body as Record<string, unknown>;
        if (Object.keys(object).length !== 1 || typeof object.text !== "string") {
          throw new SyntaxError("O corpo deve conter somente o campo text");
        }
        const text = object.text.trim();
        if (!text || text.length > 4096) throw new SyntaxError("text deve conter entre 1 e 4096 caracteres");
        const controller = new AbortController();
        request.on("aborted", () => controller.abort());
        response.on("close", () => { if (!response.writableFinished) controller.abort(); });
        await whatsapp.sendText(text, controller.signal);
        return json(response, 200, { sent: true });
      } catch (error) {
        const safe = publicError(error);
        return json(response, safe.status, { error: safe.message, ...(safe.code ? { code: safe.code } : {}) });
      }
    }

    return json(response, 404, { error: "Not found" });
  });
}
