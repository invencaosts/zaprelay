import OAuthProvider, {
  insufficientScope,
  type OAuthResourceAuth,
  type OAuthResourceContext,
} from "@cloudflare/workers-oauth-provider";
import { hostHeaderValidationResponse, originValidationResponse } from "@modelcontextprotocol/server";
import { authorizeMcpAccess } from "./access";
import { developmentFetch } from "./development";
import type { Env } from "./env";
import { createZapRelayHandler } from "./mcp";
import { oauthUiHandler } from "./oauth-ui";
import { validMcpResource } from "./security";

function oauthProvider(env: Env) {
  if (!env.OAUTH_KV) throw new Error("OAUTH_KV não configurado");
  if (!validMcpResource(env.MCP_RESOURCE)) throw new Error("MCP_RESOURCE inválido");

  return new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler: {
      async fetch(request, requestEnv, rawContext) {
        const ctx = rawContext as OAuthResourceContext<{ owner?: boolean }>;
        const allowedHostname = new URL(requestEnv.MCP_RESOURCE).hostname;
        const rejected =
          hostHeaderValidationResponse(request, [allowedHostname]) ??
          originValidationResponse(request, [allowedHostname]);
        if (rejected) return rejected;
        return authorizeMcpAccess(
          ctx.auth,
          ctx.props?.owner === true,
          () => createZapRelayHandler(requestEnv).fetch(request),
          (auth, scopes) => insufficientScope(auth as OAuthResourceAuth, scopes),
        );
      },
    },
    defaultHandler: oauthUiHandler,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/token",
    clientRegistrationEndpoint: "/register",
    scopesSupported: ["send_message"],
    requiredScopes: ["send_message"],
    resourceMetadata: {
      resource: env.MCP_RESOURCE,
      resource_name: "ZapRelay",
    },
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (env.APP_ENV === "development") return developmentFetch(request, env);
    return oauthProvider(env).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
