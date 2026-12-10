import { resolve } from "node:path";
import { decodeEncryptionKey } from "./encryption.js";
import { FileSnapshotRepository, R2SnapshotRepository } from "./repository.js";
import type { SnapshotRepository } from "./types.js";

export interface AppConfig {
  port: number;
  apiKey: string;
  targetNumber: string;
  encryptionKey: Buffer;
  leaseTtlMs: number;
  renewIntervalMs: number;
  connectTimeoutMs: number;
  pairTimeoutMs: number;
  repository: SnapshotRepository;
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Variável obrigatória ausente: ${name}`);
  return value;
}

function integer(name: string, fallback: number, minimum: number, maximum: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} deve ser um inteiro entre ${minimum} e ${maximum}`);
  }
  return value;
}

export function loadConfig(): AppConfig {
  const targetNumber = required("WHATSAPP_TARGET_NUMBER");
  if (!/^\d{10,15}$/.test(targetNumber)) {
    throw new Error("WHATSAPP_TARGET_NUMBER deve conter DDI, DDD e número usando apenas dígitos");
  }
  const storage = process.env.SESSION_STORAGE?.trim() || "file";
  const repository = storage === "r2"
    ? new R2SnapshotRepository({
        endpoint: required("R2_ENDPOINT"),
        bucket: required("R2_BUCKET"),
        key: process.env.R2_SESSION_KEY?.trim() || "sessions/pessoal.json",
        accessKeyId: required("R2_ACCESS_KEY_ID"),
        secretAccessKey: required("R2_SECRET_ACCESS_KEY"),
      })
    : storage === "file"
      ? new FileSnapshotRepository(resolve(process.env.SESSION_FILE || ".local/baileys-session.json"))
      : (() => { throw new Error("SESSION_STORAGE deve ser file ou r2"); })();

  const leaseTtlMs = integer("SESSION_LEASE_TTL_MS", 120_000, 30_000, 600_000);
  const renewIntervalMs = integer("SESSION_RENEW_INTERVAL_MS", 30_000, 5_000, 120_000);
  if (renewIntervalMs * 3 > leaseTtlMs) {
    throw new Error("SESSION_RENEW_INTERVAL_MS deve ser no máximo um terço de SESSION_LEASE_TTL_MS");
  }

  return {
    port: integer("PORT", 8080, 1, 65_535),
    apiKey: required("WHATSAPP_API_KEY"),
    targetNumber,
    encryptionKey: decodeEncryptionKey(required("SESSION_ENCRYPTION_KEY")),
    leaseTtlMs,
    renewIntervalMs,
    connectTimeoutMs: integer("WHATSAPP_CONNECT_TIMEOUT_MS", 90_000, 10_000, 240_000),
    pairTimeoutMs: integer("WHATSAPP_PAIR_TIMEOUT_MS", 180_000, 30_000, 240_000),
    repository,
  };
}
