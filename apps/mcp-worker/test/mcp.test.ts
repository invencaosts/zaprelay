import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { evolutionConfig } from "../src/env";
import { createZapRelayServer } from "../src/mcp";
import { testEnv } from "./fixtures";

describe("servidor MCP", () => {
  const connected: Array<{ client: Client; server: ReturnType<typeof createZapRelayServer> }> = [];

  afterEach(async () => {
    await Promise.all(connected.splice(0).map(async ({ client, server }) => {
      await client.close();
      await server.close();
    }));
  });

  async function connect(sender = vi.fn(async () => undefined)) {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createZapRelayServer(testEnv(), sender);
    const client = new Client({ name: "zaprelay-test", version: "1.0.0" });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    connected.push({ client, server });
    return { client, sender };
  }

  it("publica somente a ferramenta de destino fixo", async () => {
    const { client } = await connect();
    const result = await client.listTools();

    expect(result.tools.map((tool) => tool.name)).toEqual(["enviar_whatsapp"]);
    expect(result.tools[0]?.inputSchema.properties).toHaveProperty("texto");
    expect(result.tools[0]?.inputSchema.properties).not.toHaveProperty("numero");
    expect(result.tools[0]?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
  });

  it("envia o texto usando o destino vindo apenas do ambiente", async () => {
    const { client, sender } = await connect();
    const result = await client.callTool({ name: "enviar_whatsapp", arguments: { texto: "Bom dia" } });

    expect(result.isError).not.toBe(true);
    expect(sender).toHaveBeenCalledOnce();
    expect(sender).toHaveBeenCalledWith(
      expect.objectContaining({ targetNumber: "5571999999999", instanceName: "pessoal" }),
      "Bom dia",
    );
  });

  it("rejeita texto vazio antes de chamar a Evolution", async () => {
    const { client, sender } = await connect();
    const result = await client.callTool({ name: "enviar_whatsapp", arguments: { texto: "   " } });
    expect(result.isError).toBe(true);
    expect(sender).not.toHaveBeenCalled();
  });

  it("não devolve detalhes de erro inesperado nem segredos", async () => {
    const secret = testEnv().EVOLUTION_API_KEY;
    const sender = vi.fn(async () => { throw new Error(`falha interna: ${secret}`); });
    const { client } = await connect(sender);
    const result = await client.callTool({ name: "enviar_whatsapp", arguments: { texto: "Teste" } });
    const serialized = JSON.stringify(result);

    expect(result.isError).toBe(true);
    expect(serialized).not.toContain(secret);
    expect(serialized).toContain("Não foi possível enviar a mensagem");
  });

  it("valida o número fixo no ambiente", () => {
    expect(() => evolutionConfig(testEnv({ WHATSAPP_TARGET_NUMBER: "+55 71 99999-9999" }))).toThrow(
      "10 a 15 dígitos",
    );
  });
});
