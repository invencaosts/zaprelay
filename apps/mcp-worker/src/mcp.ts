import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Env } from "./env";
import { whatsappApiConfig } from "./env";
import { sendTextMessage, WhatsAppApiError } from "./whatsapp";

export type WhatsAppSender = typeof sendTextMessage;

export function createZapRelayServer(env: Env, sender: WhatsAppSender = sendTextMessage): McpServer {
  const server = new McpServer({ name: "ZapRelay", version: "0.2.0" });

  server.registerTool(
    "enviar_whatsapp",
    {
      title: "Enviar mensagem para meu WhatsApp",
      description:
        "Envia uma mensagem de texto exclusivamente para o número pessoal fixado pelo proprietário do ZapRelay. Se o resultado ficar ambíguo, não tente novamente automaticamente.",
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
        await sender(whatsappApiConfig(env), texto);
        return { content: [{ type: "text" as const, text: "O serviço processou o envio. Confirme a chegada da mensagem no seu WhatsApp." }] };
      } catch (error) {
        const message = error instanceof WhatsAppApiError ? error.message : "Não foi possível enviar a mensagem";
        return {
          isError: true,
          content: [{ type: "text" as const, text: message }],
        };
      }
    },
  );

  return server;
}

export function createZapRelayHandler(env: Env, sender: WhatsAppSender = sendTextMessage) {
  return createMcpHandler(() => createZapRelayServer(env, sender), { responseMode: "json" });
}
