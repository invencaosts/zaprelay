import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { encryptionKey } from "./helpers.js";

const original = { ...process.env };
afterEach(() => { process.env = { ...original }; });

describe("configuração", () => {
  it("recusa heartbeat que pode deixar o lease expirar", () => {
    Object.assign(process.env, {
      WHATSAPP_API_KEY: "secret",
      WHATSAPP_TARGET_NUMBER: "5571999999999",
      SESSION_ENCRYPTION_KEY: encryptionKey.toString("base64"),
      SESSION_STORAGE: "file",
      SESSION_LEASE_TTL_MS: "30000",
      SESSION_RENEW_INTERVAL_MS: "20000",
    });
    expect(() => loadConfig()).toThrow("um terço");
  });
});
