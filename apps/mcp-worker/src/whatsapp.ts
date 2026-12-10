import type { WhatsAppApiConfig } from "./env";

export class WhatsAppApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "WhatsAppApiError";
  }
}

type Fetcher = typeof fetch;

export async function sendTextMessage(
  config: WhatsAppApiConfig,
  text: string,
  fetcher: Fetcher = fetch,
): Promise<void> {
  let response: Response;
  try {
    response = await fetcher(`${config.apiUrl}/messages/send`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch {
    // Nunca repita automaticamente. Depois do POST, timeout e falha de rede são
    // ambíguos: o WhatsApp pode ter aceitado a mensagem.
    throw new WhatsAppApiError("O resultado do envio é incerto; não repita automaticamente");
  }

  if (!response.ok) {
    const message = response.status === 409
      ? "A sessão do WhatsApp está ocupada; tente novamente em instantes"
      : response.status === 412
        ? "A sessão do WhatsApp precisa ser conectada novamente"
        : response.status >= 500
          ? "O serviço não confirmou o envio; não repita automaticamente"
          : "O serviço do WhatsApp recusou o envio";
    throw new WhatsAppApiError(message, response.status);
  }
}
