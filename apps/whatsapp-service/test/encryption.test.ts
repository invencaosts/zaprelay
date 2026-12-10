import { initAuthCreds } from "@whiskeysockets/baileys";
import { describe, expect, it } from "vitest";
import { decodeEncryptionKey, decryptAuth, encryptAuth } from "../src/encryption.js";
import { encryptionKey } from "./helpers.js";

describe("cifragem da sessão", () => {
  it("restaura buffers sem expor o conteúdo no snapshot", () => {
    const auth = { creds: initAuthCreds(), keys: {} };
    const encrypted = encryptAuth(auth, encryptionKey);
    expect(encrypted.ciphertext).not.toContain(Buffer.from(auth.creds.noiseKey.private).toString("base64"));
    expect(decryptAuth(encrypted, encryptionKey).creds.noiseKey.private).toEqual(auth.creds.noiseKey.private);
  });

  it("exige chave Base64 com 32 bytes", () => {
    expect(decodeEncryptionKey(encryptionKey.toString("base64"))).toEqual(encryptionKey);
    expect(() => decodeEncryptionKey(Buffer.alloc(16).toString("base64"))).toThrow("32 bytes");
  });
});
