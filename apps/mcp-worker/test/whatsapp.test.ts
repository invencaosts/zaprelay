import { describe, expect, it, vi } from "vitest";
import { whatsappApiConfig } from "../src/env";
import { sendTextMessage } from "../src/whatsapp";
import { testEnv } from "./fixtures";

describe("cliente do serviço WhatsApp", () => {
  it("envia somente o texto com autenticação bearer", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true }));
    await sendTextMessage(whatsappApiConfig(testEnv()), "Lembrete", fetcher);

    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("http://whatsapp.test/messages/send");
    expect(JSON.parse(String(init?.body))).toEqual({ text: "Lembrete" });
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer whatsapp-api-secret-key");
  });

  it("não repete um envio recusado nem inclui resposta remota no erro", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("segredo remoto", { status: 503 }));
    await expect(sendTextMessage(whatsappApiConfig(testEnv()), "Teste", fetcher)).rejects.toThrow(
      "não repita automaticamente",
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("não repete quando a resposta do POST é ambígua", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("connection reset"));
    await expect(sendTextMessage(whatsappApiConfig(testEnv()), "Teste", fetcher)).rejects.toThrow(
      "não repita automaticamente",
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
