import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import { developmentFetch } from "../src/development";
import { testEnv } from "./fixtures";

describe("MCP Streamable HTTP", () => {
  it("negocia o protocolo e lista ferramentas pelo fetch real do Worker", async () => {
    const env = testEnv();
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost:8787/mcp"), {
      authProvider: { token: async () => env.DEV_BEARER_TOKEN! },
      fetch: async (input, init) => developmentFetch(new Request(input, init), env),
    });
    const client = new Client({ name: "http-smoke-test", version: "1.0.0" });

    try {
      await client.connect(transport);
      const result = await client.listTools();
      expect(result.tools.map((tool) => tool.name)).toEqual(["enviar_whatsapp"]);
    } finally {
      await client.close();
    }
  });
});
