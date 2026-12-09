import type { ConsentDescription } from "@cloudflare/workers-oauth-provider";
import type { Env } from "./env";
import { constantTimeEqual, escapeHtml } from "./security";

const MAX_AUTH_BODY_BYTES = 8 * 1024;
const MAX_EMAIL_LENGTH = 254;
const MAX_PASSWORD_LENGTH = 256;
const MAX_HANDLE_LENGTH = 1024;

function html(body: string, status = 200, headers = new Headers()): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("content-type", "text/html; charset=utf-8");
  responseHeaders.set("cache-control", "no-store");
  responseHeaders.set("x-content-type-options", "nosniff");
  responseHeaders.set("referrer-policy", "no-referrer");
  responseHeaders.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>ZapRelay</title><style>body{font:16px system-ui;max-width:34rem;margin:4rem auto;padding:0 1rem;color:#172033}main{border:1px solid #d9deea;border-radius:14px;padding:1.5rem}label{display:block;margin:.9rem 0 .35rem}input{box-sizing:border-box;width:100%;padding:.7rem}button{margin-top:1rem;padding:.7rem 1rem}button[value=deny]{margin-left:.5rem;background:#fff}.error{color:#a00020}.warning{padding:.7rem;background:#fff4cf;border-radius:.4rem}</style><main>${body}</main></html>`, { status, headers: responseHeaders });
}

function configurationError(): Response {
  return html("<h1>ZapRelay não configurado</h1><p>Defina os segredos ADMIN_EMAIL e ADMIN_PASSWORD no Worker.</p>", 503);
}

export function renderConsentForm(consent: ConsentDescription, handle: string): string {
  const scopes = consent.scope.map(escapeHtml).join(", ") || "enviar mensagem";
  const identity = consent.clientDomain
    ? `<p>Domínio verificado do cliente: <strong>${escapeHtml(consent.clientDomain)}</strong></p>`
    : '<p class="warning">O nome deste cliente foi informado pelo próprio cliente e não possui domínio verificado.</p>';
  const loopbackWarning = consent.redirectIsLoopback
    ? '<p class="warning">O retorno usa um endereço local. Qualquer programa neste dispositivo pode estar escutando nesse endereço.</p>'
    : "";

  return `<h1>Autorizar ZapRelay</h1><p><strong>${escapeHtml(consent.clientName)}</strong> quer acessar este MCP.</p>${identity}<p>Destino de retorno: <code>${escapeHtml(consent.redirectHost)}</code><br>Permissão: ${scopes}</p>${loopbackWarning}<form method="post" action="/authorize"><input type="hidden" name="handle" value="${escapeHtml(handle)}"><label for="email">E-mail do proprietário</label><input id="email" name="email" type="email" autocomplete="username" maxlength="${MAX_EMAIL_LENGTH}" required><label for="password">Senha</label><input id="password" name="password" type="password" autocomplete="current-password" maxlength="${MAX_PASSWORD_LENGTH}" required><button name="action" value="approve">Entrar e autorizar</button><button name="action" value="deny">Cancelar</button></form>`;
}

export async function readLimitedAuthorizationForm(request: Request): Promise<URLSearchParams | Response> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/x-www-form-urlencoded") {
    return new Response("Unsupported media type", { status: 415 });
  }

  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_AUTH_BODY_BYTES) {
    return new Response("Payload too large", { status: 413 });
  }

  const reader = request.body?.getReader();
  if (!reader) return new URLSearchParams();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_AUTH_BODY_BYTES) {
      await reader.cancel();
      return new Response("Payload too large", { status: 413 });
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new URLSearchParams(new TextDecoder().decode(bytes));
}

export const oauthUiHandler: ExportedHandler<Env> = {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ status: "ok", service: "zaprelay-mcp" });
    }

    if (url.pathname === "/") {
      return html("<h1>ZapRelay</h1><p>Servidor MCP privado ativo.</p>");
    }

    if (url.pathname !== "/authorize" || !env.OAUTH_PROVIDER) return new Response("Not found", { status: 404 });
    if (!env.ADMIN_EMAIL?.trim() || !env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 12) return configurationError();

    if (request.method === "GET") {
      try {
        const authRequest = await env.OAUTH_PROVIDER.parseAuthRequest(request);
        const consent = await env.OAUTH_PROVIDER.describeConsent(authRequest);
        const transaction = await env.OAUTH_PROVIDER.beginConsent(authRequest);
        return html(
          renderConsentForm(consent, transaction.handle),
          200,
          transaction.headers,
        );
      } catch {
        return html("<h1>Solicitação inválida</h1><p>Não foi possível iniciar a autorização.</p>", 400);
      }
    }

    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

    const form = await readLimitedAuthorizationForm(request);
    if (form instanceof Response) return form;
    const handle = form.get("handle") ?? "";
    const action = form.get("action") ?? "";
    if (handle.length === 0 || handle.length > MAX_HANDLE_LENGTH || !["approve", "deny"].includes(action)) {
      return html("<h1>Solicitação inválida</h1><p>O formulário de autorização é inválido.</p>", 400);
    }

    try {
      if (action === "deny") {
        const denied = await env.OAUTH_PROVIDER.denyConsent(request, handle);
        const headers = new Headers(denied.headers);
        headers.set("location", denied.redirectTo);
        return new Response(null, { status: 302, headers });
      }

      const email = (form.get("email") ?? "").trim();
      const password = form.get("password") ?? "";
      if (email.length === 0 || email.length > MAX_EMAIL_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
        return html(
          '<h1>Acesso negado</h1><p class="error">E-mail ou senha inválidos. Volte e inicie a autorização novamente.</p>',
          401,
        );
      }
      const [emailMatches, passwordMatches] = await Promise.all([
        constantTimeEqual(email, env.ADMIN_EMAIL.trim()),
        constantTimeEqual(password, env.ADMIN_PASSWORD),
      ]);
      if (!emailMatches || !passwordMatches) {
        return html(
          '<h1>Acesso negado</h1><p class="error">E-mail ou senha inválidos. Volte e inicie a autorização novamente.</p>',
          401,
        );
      }

      const approved = await env.OAUTH_PROVIDER.approveConsent(request, handle);
      const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
        request: approved.request,
        userId: encodeURIComponent(env.ADMIN_EMAIL.trim()),
        metadata: { label: "Proprietário do ZapRelay" },
        scope: approved.request.scope,
        props: { owner: true },
      });
      const headers = new Headers(approved.headers);
      headers.set("location", redirectTo);
      return new Response(null, { status: 302, headers });
    } catch {
      return html("<h1>Autorização expirada</h1><p>Volte ao ChatGPT e tente conectar novamente.</p>", 400);
    }
  },
};
