import type { Env } from "../src/env";

export function testEnv(overrides: Partial<Env> = {}): Env {
  return {
    APP_ENV: "development",
    MCP_RESOURCE: "http://localhost:8787/mcp",
    ADMIN_EMAIL: "owner@example.com",
    ADMIN_PASSWORD: "a-long-test-password",
    DEV_BEARER_TOKEN: "local-test-token",
    WHATSAPP_API_URL: "http://whatsapp.test",
    WHATSAPP_API_KEY: "whatsapp-api-secret-key",
    WHATSAPP_API_TIMEOUT_MS: "1000",
    ...overrides,
  };
}
