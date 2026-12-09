import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export interface Env {
  APP_ENV?: string;
  MCP_RESOURCE: string;
  OAUTH_KV?: KVNamespace;
  OAUTH_PROVIDER?: OAuthHelpers;
  ADMIN_EMAIL: string;
  ADMIN_PASSWORD: string;
  DEV_BEARER_TOKEN?: string;
  EVOLUTION_API_URL: string;
  EVOLUTION_API_KEY: string;
  EVOLUTION_INSTANCE_NAME: string;
  WHATSAPP_TARGET_NUMBER: string;
  EVOLUTION_READY_ATTEMPTS?: string;
  EVOLUTION_READY_INTERVAL_MS?: string;
  EVOLUTION_TIMEOUT_MS?: string;
}

export interface EvolutionConfig {
  apiUrl: string;
  apiKey: string;
  instanceName: string;
  targetNumber: string;
  readyAttempts: number;
  readyIntervalMs: number;
  timeoutMs: number;
}

function required(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new Error(`Configuração obrigatória ausente: ${name}`);
  return value.trim();
}

function integer(value: string | undefined, fallback: number, minimum: number, maximum: number): number {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) return fallback;
  return parsed;
}

export function evolutionConfig(env: Env): EvolutionConfig {
  const rawUrl = required(env.EVOLUTION_API_URL, "EVOLUTION_API_URL");
  const apiUrl = new URL(rawUrl);
  if (apiUrl.protocol !== "http:" && apiUrl.protocol !== "https:") {
    throw new Error("EVOLUTION_API_URL deve usar HTTP ou HTTPS");
  }

  const instanceName = required(env.EVOLUTION_INSTANCE_NAME, "EVOLUTION_INSTANCE_NAME");
  const targetNumber = required(env.WHATSAPP_TARGET_NUMBER, "WHATSAPP_TARGET_NUMBER");
  if (!/^\d{10,15}$/.test(targetNumber)) {
    throw new Error("WHATSAPP_TARGET_NUMBER deve conter de 10 a 15 dígitos, incluindo DDI e DDD");
  }

  return {
    apiUrl: apiUrl.toString().replace(/\/$/, ""),
    apiKey: required(env.EVOLUTION_API_KEY, "EVOLUTION_API_KEY"),
    instanceName,
    targetNumber,
    readyAttempts: integer(env.EVOLUTION_READY_ATTEMPTS, 8, 1, 30),
    readyIntervalMs: integer(env.EVOLUTION_READY_INTERVAL_MS, 1_500, 0, 10_000),
    timeoutMs: integer(env.EVOLUTION_TIMEOUT_MS, 15_000, 1_000, 60_000),
  };
}
