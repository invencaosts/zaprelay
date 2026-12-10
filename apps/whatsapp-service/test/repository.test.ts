import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { S3ServiceException } from "@aws-sdk/client-s3";
import { initAuthCreds } from "@whiskeysockets/baileys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encryptAuth } from "../src/encryption.js";
import { SessionLease, sessionStatus } from "../src/lease.js";
import { FileSnapshotRepository, R2SnapshotRepository } from "../src/repository.js";
import { ConcurrentUpdateError, type SessionSnapshot } from "../src/types.js";
import { encryptionKey } from "./helpers.js";

function snapshot(): SessionSnapshot {
  return {
    schemaVersion: 1,
    lease: { owner: "owner", expiresAt: 123 },
    auth: encryptAuth({ creds: initAuthCreds(), keys: {} }, encryptionKey),
    needsPairing: false,
  };
}

const r2Config = {
  endpoint: "https://example.r2.cloudflarestorage.com",
  bucket: "sessions",
  key: "pessoal.json",
  accessKeyId: "access",
  secretAccessKey: "secret",
};

afterEach(() => vi.useRealTimers());

describe("repositórios de sessão", () => {
  it("usa precondições atômicas para criar e atualizar no R2", async () => {
    const send = vi.fn(async (_command: any) => ({ ETag: '"etag-new"' }));
    const repository = new R2SnapshotRepository(r2Config, { send });
    await repository.compareAndSwap(null, snapshot());
    expect(send.mock.calls[0]?.[0].input).toMatchObject({ IfNoneMatch: "*" });

    vi.useFakeTimers();
    const updating = repository.compareAndSwap('"etag-old"', snapshot());
    await vi.runAllTimersAsync();
    await updating;
    expect(send.mock.calls[1]?.[0].input).toMatchObject({ IfMatch: '"etag-old"' });
  });

  it("converte 412 em fencing e repete 429 sem repetir qualquer envio", async () => {
    const precondition = new S3ServiceException({
      name: "PreconditionFailed", message: "stale", $fault: "client", $metadata: { httpStatusCode: 412 },
    });
    const stale = new R2SnapshotRepository(r2Config, { send: vi.fn(async () => { throw precondition; }) });
    await expect(stale.compareAndSwap('"old"', snapshot())).rejects.toBeInstanceOf(ConcurrentUpdateError);

    vi.useFakeTimers();
    const throttled = new S3ServiceException({
      name: "SlowDown", message: "slow", $fault: "client", $metadata: { httpStatusCode: 429 },
    });
    const send = vi.fn()
      .mockRejectedValueOnce(throttled)
      .mockResolvedValueOnce({ ETag: '"ok"' });
    const retrying = new R2SnapshotRepository(r2Config, { send });
    const result = retrying.compareAndSwap('"old"', snapshot());
    await vi.runAllTimersAsync();
    await expect(result).resolves.toBe('"ok"');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("restaura uma sessão cifrada após recriar o repositório local", async () => {
    const directory = await mkdtemp(join(tmpdir(), "zaprelay-session-"));
    const path = join(directory, "session.json");
    try {
      const first = new FileSnapshotRepository(path);
      const lease = await SessionLease.acquire(first, encryptionKey, 120_000);
      await lease.updateCreds({ me: { id: "5571999999999:1@s.whatsapp.net", name: "ZapRelay" } });
      await lease.release();
      const restarted = new FileSnapshotRepository(path);
      await expect(sessionStatus(restarted, encryptionKey)).resolves.toEqual({ paired: true, busy: false });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
