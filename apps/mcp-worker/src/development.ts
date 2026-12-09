import type { Env } from "./env";
import { createZapRelayHandler } from "./mcp";
import { bearerToken, constantTimeEqual } from "./security";

export async function developmentFetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return Response.json({ status: "ok", service: "zaprelay-mcp", mode: "development" });
  }
  if (url.pathname !== "/mcp") return new Response("Not found", { status: 404 });

  const presented = bearerToken(request) ?? "";
  if (!env.DEV_BEARER_TOKEN || !(await constantTimeEqual(presented, env.DEV_BEARER_TOKEN))) {
    return new Response("Unauthorized", { status: 401 });
  }
  return createZapRelayHandler(env).fetch(request);
}
