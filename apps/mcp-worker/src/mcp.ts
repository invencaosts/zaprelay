import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Env } from "./env";
import { evolutionConfig } from "./env";
import { EvolutionError, sendTextMessage } from "./evolution";

export type EvolutionSender = typeof sendTextMessage;

export function createZapRelayServer(env: Env, sender: EvolutionSender = sendTextMessage): McpServer {
  const server = new McpServer({ name: "ZapRelay", version: "0.1.0" });

  server.registerTool(
    "enviar_whatsapp",
    {
      title: "Enviar mensagem para meu WhatsApp",
      description:
        "Envia uma mensagem de texto exclusivamente para o número pessoal fixado pelo proprietário do ZapRelay.",
      inputSchema: z.object({
        texto: z.string().trim().min(1, "A mensagem não pode ser vazia").max(4096, "A mensagem é muito longa"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ texto }) => {
      try {
        await sender(evolutionConfig(env), texto);
        return { content: [{ type: "text" as const, text: "Mensagem enviada para seu WhatsApp." }] };
      } catch (error) {
        const message = error instanceof EvolutionError ? error.message : "Não foi possível enviar a mensagem";
        return {
          isError: true,
          content: [{ type: "text" as const, text: message }],
        };
      }
    },
  );

  return server;
}

export function createZapRelayHandler(env: Env, sender: EvolutionSender = sendTextMessage) {
  return createMcpHandler(() => createZapRelayServer(env, sender), { responseMode: "json" });
}
