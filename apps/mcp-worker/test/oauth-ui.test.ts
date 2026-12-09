import type { ConsentDescription } from "@cloudflare/workers-oauth-provider";
import { describe, expect, it } from "vitest";
import { readLimitedAuthorizationForm, renderConsentForm } from "../src/oauth-ui";

function consent(overrides: Partial<ConsentDescription> = {}): ConsentDescription {
  return {
    clientId: "client-id",
    clientName: "ChatGPT",
    clientDomain: "chatgpt.com",
    redirectUri: "https://chatgpt.com/callback",
    redirectHost: "chatgpt.com",
    redirectIsLoopback: false,
    scope: ["send_message"],
    ...overrides,
  };
}

describe("interface OAuth", () => {
  it("destaca o domínio verificado do cliente", () => {
    const output = renderConsentForm(consent(), "handle");
    expect(output).toContain("Domínio verificado do cliente");
    expect(output).toContain("chatgpt.com");
    expect(output).not.toContain("nome deste cliente foi informado");
  });

  it("avisa sobre nome não verificado e retorno local", () => {
    const unverified = consent({ redirectHost: "localhost", redirectIsLoopback: true });
    delete unverified.clientDomain;
    const output = renderConsentForm(
      unverified,
      "handle",
    );
    expect(output).toContain("não possui domínio verificado");
    expect(output).toContain("retorno usa um endereço local");
  });

  it("limita o corpo mesmo sem Content-Length", async () => {
    const request = new Request("https://mcp.example.com/authorize", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `password=${"x".repeat(9_000)}`,
    });
    const result = await readLimitedAuthorizationForm(request);
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(413);
  });

  it("aceita apenas formulário urlencoded pequeno", async () => {
    const request = new Request("https://mcp.example.com/authorize", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "action=approve&handle=abc",
    });
    const result = await readLimitedAuthorizationForm(request);
    expect(result).toBeInstanceOf(URLSearchParams);
    expect((result as URLSearchParams).get("handle")).toBe("abc");
  });
});
