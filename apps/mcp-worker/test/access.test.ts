import { describe, expect, it, vi } from "vitest";
import { authorizeMcpAccess } from "../src/access";

describe("escopo OAuth do MCP", () => {
  it("recusa token sem send_message antes de encaminhar", () => {
    const allowed = vi.fn(() => new Response("mcp"));
    const missing = vi.fn(() => new Response("missing scope", { status: 403 }));
    const response = authorizeMcpAccess({ scope: [] }, true, allowed, missing);

    expect(response).toBeInstanceOf(Response);
    expect((response as Response).status).toBe(403);
    expect(missing).toHaveBeenCalledWith({ scope: [] }, ["send_message"]);
    expect(allowed).not.toHaveBeenCalled();
  });

  it("encaminha apenas token do proprietário com escopo", () => {
    const allowed = vi.fn(() => "ok");
    const missing = vi.fn(() => new Response("missing", { status: 403 }));

    expect(authorizeMcpAccess({ scope: ["send_message"] }, true, allowed, missing)).toBe("ok");
    expect(allowed).toHaveBeenCalledOnce();
    expect(missing).not.toHaveBeenCalled();
  });

  it("recusa token válido que não pertence ao proprietário", () => {
    const response = authorizeMcpAccess(
      { scope: ["send_message"] },
      false,
      () => new Response("mcp"),
      () => new Response("missing", { status: 403 }),
    );
    expect((response as Response).status).toBe(403);
  });
});
