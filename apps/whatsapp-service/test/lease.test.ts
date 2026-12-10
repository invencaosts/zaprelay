import { describe, expect, it } from "vitest";
import { SessionLease, sessionStatus } from "../src/lease.js";
import { SessionBusyError } from "../src/types.js";
import { encryptionKey, MemoryRepository } from "./helpers.js";

describe("SessionLease", () => {
  it("impede dois donos e cifra o estado persistido", async () => {
    const repository = new MemoryRepository();
    const lease = await SessionLease.acquire(repository, encryptionKey, 120_000);
    await expect(SessionLease.acquire(repository, encryptionKey, 120_000)).rejects.toBeInstanceOf(SessionBusyError);
    expect(repository.value?.auth.algorithm).toBe("aes-256-gcm");
    expect(JSON.stringify(repository.value)).not.toContain("noiseKey");
    await lease.release();
  });

  it("coalesce rajadas e propaga falha no flush", async () => {
    const repository = new MemoryRepository();
    const lease = await SessionLease.acquire(repository, encryptionKey, 120_000);
    const initialWrites = repository.writes;
    await Promise.all(Array.from({ length: 12 }, (_, index) => lease.updateCreds({ platform: `platform-${index}` })));
    await lease.flush();
    expect(repository.writes - initialWrites).toBe(1);

    repository.failWrites = true;
    void lease.updateCreds({ platform: "failure" }).catch(() => undefined);
    await expect(lease.flush()).rejects.toThrow("storage unavailable");
  });

  it("marca logout e só reinicia credenciais no pareamento explícito", async () => {
    const repository = new MemoryRepository();
    const lease = await SessionLease.acquire(repository, encryptionKey, 120_000);
    await lease.updateCreds({ me: { id: "5571999999999:1@s.whatsapp.net", name: "ZapRelay" } });
    await lease.markNeedsPairing();
    await lease.release();
    await expect(sessionStatus(repository, encryptionKey)).resolves.toMatchObject({ paired: false });

    const reconnect = await SessionLease.acquire(repository, encryptionKey, 120_000);
    await reconnect.preparePairing();
    expect(reconnect.paired).toBe(false);
    await reconnect.release();
  });
});
