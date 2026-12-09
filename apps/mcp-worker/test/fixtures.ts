import type { Env } from "../src/env";

export function testEnv(overrides: Partial<Env> = {}): Env {
  return {
    APP_ENV: "development",
    MCP_RESOURCE: "http://localhost:8787/mcp",
    ADMIN_EMAIL: "owner@example.com",
    ADMIN_PASSWORD: "a-long-test-password",
    DEV_BEARER_TOKEN: "local-test-token",
    EVOLUTION_API_URL: "http://evolution.test",
    EVOLUTION_API_KEY: "evolution-secret-key",
    EVOLUTION_INSTANCE_NAME: "pessoal",
    WHATSAPP_TARGET_NUMBER: "5571999999999",
    EVOLUTION_READY_ATTEMPTS: "3",
    EVOLUTION_READY_INTERVAL_MS: "0",
    EVOLUTION_TIMEOUT_MS: "1000",
    ...overrides,
  };
}
