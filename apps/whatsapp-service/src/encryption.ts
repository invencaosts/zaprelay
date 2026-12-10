import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { BufferJSON } from "@whiskeysockets/baileys";
import type { EncryptedAuthState, StoredAuthState } from "./types.js";

export function decodeEncryptionKey(value: string): Buffer {
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64").replace(/=+$/, "") !== value.trim().replace(/=+$/, "")) {
    throw new Error("SESSION_ENCRYPTION_KEY deve conter exatamente 32 bytes em Base64");
  }
  return key;
}

export function encryptAuth(auth: StoredAuthState, key: Buffer): EncryptedAuthState {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify(auth, BufferJSON.replacer);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    algorithm: "aes-256-gcm",
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptAuth(value: EncryptedAuthState, key: Buffer): StoredAuthState {
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(value.iv, "base64"));
    decipher.setAuthTag(Buffer.from(value.tag, "base64"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(value.ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
    const auth = JSON.parse(plaintext, BufferJSON.reviver) as StoredAuthState;
    if (!auth?.creds || !auth?.keys) throw new Error("invalid auth");
    return auth;
  } catch {
    throw new Error("Não foi possível decifrar a sessão do WhatsApp");
  }
}
