import type { EvolutionConfig } from "./env";

export class EvolutionError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "EvolutionError";
  }
}

type Fetcher = typeof fetch;

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function evolutionFetch(
  fetcher: Fetcher,
  config: EvolutionConfig,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("apikey", config.apiKey);
  if (init.body !== undefined) headers.set("content-type", "application/json");

  try {
    return await fetcher(`${config.apiUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch {
    throw new EvolutionError("A Evolution API não respondeu dentro do tempo esperado");
  }
}

function isOpenConnection(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const object = payload as { instance?: { state?: unknown }; state?: unknown };
  return object.instance?.state === "open" || object.state === "open";
}

export async function waitUntilConnected(config: EvolutionConfig, fetcher: Fetcher = fetch): Promise<void> {
  const instance = encodeURIComponent(config.instanceName);

  for (let attempt = 1; attempt <= config.readyAttempts; attempt += 1) {
    try {
      const response = await evolutionFetch(fetcher, config, `/instance/connectionState/${instance}`);
      if (response.ok && isOpenConnection(await response.json())) return;
    } catch (error) {
      if (!(error instanceof EvolutionError)) throw error;
    }

    if (attempt < config.readyAttempts) await delay(config.readyIntervalMs);
  }

  throw new EvolutionError(
    "A instância do WhatsApp não ficou conectada. Abra o gerenciador da Evolution e confira a sessão.",
  );
}

export async function sendTextMessage(
  config: EvolutionConfig,
  text: string,
  fetcher: Fetcher = fetch,
): Promise<void> {
  await waitUntilConnected(config, fetcher);

  // Não repita esta chamada automaticamente: depois que o envio começa, uma falha de rede
  // é ambígua e um retry poderia duplicar a mensagem no WhatsApp.
  const response = await evolutionFetch(
    fetcher,
    config,
    `/message/sendText/${encodeURIComponent(config.instanceName)}`,
    {
      method: "POST",
      body: JSON.stringify({ number: config.targetNumber, text }),
    },
  );

  if (!response.ok) {
    throw new EvolutionError("A Evolution API recusou o envio da mensagem", response.status);
  }
}
