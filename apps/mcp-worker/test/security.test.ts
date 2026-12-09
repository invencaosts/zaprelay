import { describe, expect, it } from "vitest";
import { developmentFetch } from "../src/development";
import { bearerToken, constantTimeEqual, escapeHtml, validMcpResource } from "../src/security";
import { testEnv } from "./fixtures";

describe("segurança do Worker", () => {
  it("nega o MCP local sem o bearer de desenvolvimento", async () => {
    const response = await developmentFetch(new Request("http://localhost:8787/mcp"), testEnv());
    expect(response.status).toBe(401);
  });

  it("aceita o bearer somente no formato esperado", () => {
    expect(bearerToken(new Request("https://mcp.test", { headers: { authorization: "Bearer token" } }))).toBe("token");
    expect(bearerToken(new Request("https://mcp.test", { headers: { authorization: "Basic token" } }))).toBeNull();
  });

  it("compara credenciais e escapa conteúdo não confiável", async () => {
    await expect(constantTimeEqual("segredo", "segredo")).resolves.toBe(true);
    await expect(constantTimeEqual("segredo", "outro")).resolves.toBe(false);
    expect(escapeHtml('<script>alert("x")</script>')).toBe("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
  });

  it("aceita somente recurso MCP HTTPS ou localhost HTTP sem query", () => {
    expect(validMcpResource("https://mcp.example.com/mcp")).toBe(true);
    expect(validMcpResource("http://localhost:8787/mcp")).toBe(true);
    expect(validMcpResource("ftp://localhost/mcp")).toBe(false);
    expect(validMcpResource("https://mcp.example.com/mcp?token=segredo")).toBe(false);
  });
});
