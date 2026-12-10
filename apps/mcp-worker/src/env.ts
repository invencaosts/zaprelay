import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export interface Env {
  APP_ENV?: string;
  MCP_RESOURCE: string;
  OAUTH_KV?: KVNamespace;
  OAUTH_PROVIDER?: OAuthHelpers;
  ADMIN_EMAIL: string;
  ADMIN_PASSWORD: string;
  DEV_BEARER_TOKEN?: string;
  WHATSAPP_API_URL: string;
  WHATSAPP_API_KEY: string;
  WHATSAPP_API_TIMEOUT_MS?: string;
}

export interface WhatsAppApiConfig {
  apiUrl: string;
  apiKey: string;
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

export function whatsappApiConfig(env: Env): WhatsAppApiConfig {
  const rawUrl = required(env.WHATSAPP_API_URL, "WHATSAPP_API_URL");
  const apiUrl = new URL(rawUrl);
  if (apiUrl.protocol !== "http:" && apiUrl.protocol !== "https:") {
    throw new Error("WHATSAPP_API_URL deve usar HTTP ou HTTPS");
  }

  return {
    apiUrl: apiUrl.toString().replace(/\/$/, ""),
    apiKey: required(env.WHATSAPP_API_KEY, "WHATSAPP_API_KEY"),
    timeoutMs: integer(env.WHATSAPP_API_TIMEOUT_MS, 120_000, 1_000, 300_000),
  };
}
