import { BufferJSON } from "@whiskeysockets/baileys";
import type { SessionSnapshot } from "./types.js";

export function serializeSnapshot(snapshot: SessionSnapshot): string {
  return JSON.stringify(snapshot, BufferJSON.replacer);
}

export function deserializeSnapshot(value: string): SessionSnapshot {
  const snapshot = JSON.parse(value, BufferJSON.reviver) as SessionSnapshot;
  if (snapshot.schemaVersion !== 1 || snapshot.auth?.algorithm !== "aes-256-gcm" || !snapshot.lease) {
    throw new Error("O snapshot da sessão é inválido ou incompatível");
  }
  snapshot.needsPairing ??= false;
  return snapshot;
}
