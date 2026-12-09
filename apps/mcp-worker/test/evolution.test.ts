import { describe, expect, it, vi } from "vitest";
import { evolutionConfig } from "../src/env";
import { EvolutionError, sendTextMessage } from "../src/evolution";
import { testEnv } from "./fixtures";

function jsonResponse(value: unknown, status = 200): Response {
  return Response.json(value, { status });
}

describe("cliente Evolution", () => {
  it("espera a conexão antes de fazer um único envio", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ instance: { state: "connecting" } }))
      .mockResolvedValueOnce(jsonResponse({ instance: { state: "open" } }))
      .mockResolvedValueOnce(jsonResponse({ key: { id: "message-id" } }));
    const config = evolutionConfig(testEnv());

    await sendTextMessage(config, "Lembrete", fetcher);

    const posts = fetcher.mock.calls.filter(([, init]) => init?.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.[0]).toBe("http://evolution.test/message/sendText/pessoal");
    expect(JSON.parse(String(posts[0]?.[1]?.body))).toEqual({
      number: "5571999999999",
      text: "Lembrete",
    });
    expect(new Headers(posts[0]?.[1]?.headers).get("apikey")).toBe("evolution-secret-key");
  });

  it("não repete um envio recusado e não inclui o corpo remoto no erro", async () => {
    const secretFromRemote = "remote-secret-that-must-not-leak";
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ instance: { state: "open" } }))
      .mockResolvedValueOnce(new Response(secretFromRemote, { status: 503 }));

    let thrown: unknown;
    try {
      await sendTextMessage(evolutionConfig(testEnv()), "Teste", fetcher);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(EvolutionError);
    expect(String(thrown)).not.toContain(secretFromRemote);
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("não tenta reenviar quando a resposta do POST é ambígua", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ instance: { state: "open" } }))
      .mockRejectedValueOnce(new Error("connection reset"));

    await expect(sendTextMessage(evolutionConfig(testEnv()), "Teste", fetcher)).rejects.toThrow(
      "não respondeu",
    );
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });
});
