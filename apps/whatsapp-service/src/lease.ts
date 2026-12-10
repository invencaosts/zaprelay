import { randomUUID } from "node:crypto";
import { initAuthCreds, proto, type AuthenticationState, type SignalDataTypeMap } from "@whiskeysockets/baileys";
import { decryptAuth, encryptAuth } from "./encryption.js";
import type { SessionSnapshot, SnapshotRepository, StoredAuthState } from "./types.js";
import { SessionBusyError } from "./types.js";

export class SessionLease {
  private queue: Promise<void> = Promise.resolve();
  private persistenceError: unknown;
  private dirty = false;
  private pendingPersist: Promise<void> | null = null;
  private released = false;

  private constructor(
    private readonly repository: SnapshotRepository,
    readonly owner: string,
    private etag: string,
    private readonly ttlMs: number,
    private snapshot: SessionSnapshot,
    private readonly auth: StoredAuthState,
    private readonly encryptionKey: Buffer,
  ) {}

  static async acquire(repository: SnapshotRepository, encryptionKey: Buffer, ttlMs: number, now = Date.now()): Promise<SessionLease> {
    const owner = randomUUID();
    const current = await repository.read();
    if (current && current.snapshot.lease.expiresAt > now) throw new SessionBusyError();
    const auth: StoredAuthState = current
      ? decryptAuth(current.snapshot.auth, encryptionKey)
      : { creds: initAuthCreds(), keys: {} };
    const snapshot: SessionSnapshot = current?.snapshot ?? {
      schemaVersion: 1,
      lease: { owner: "", expiresAt: 0 },
      auth: encryptAuth(auth, encryptionKey),
      needsPairing: false,
    };
    snapshot.lease = { owner, expiresAt: now + ttlMs };
    const etag = await repository.compareAndSwap(current?.etag ?? null, snapshot);
    return new SessionLease(repository, owner, etag, ttlMs, snapshot, auth, encryptionKey);
  }

  get paired(): boolean {
    // Baileys 7 usa creds.me.id para decidir entre login e novo registro no fluxo por QR.
    // `registered` é atualizado por outros fluxos e pode continuar false após um QR válido.
    return Boolean(this.auth.creds.me?.id && !this.snapshot.needsPairing);
  }

  private enqueue(action: () => Promise<void>): Promise<void> {
    const result = this.queue.then(() => {
      if (this.persistenceError) throw this.persistenceError;
      return action();
    });
    this.queue = result.catch((error) => {
      this.persistenceError ??= error;
    });
    return result;
  }

  private async write(extendLease: boolean): Promise<void> {
    if (this.released || this.snapshot.lease.owner !== this.owner) throw new SessionBusyError();
    if (extendLease) this.snapshot.lease.expiresAt = Date.now() + this.ttlMs;
    this.snapshot.auth = encryptAuth(this.auth, this.encryptionKey);
    this.etag = await this.repository.compareAndSwap(this.etag, this.snapshot);
  }

  renew(): Promise<void> {
    return this.enqueue(() => this.write(true));
  }

  private schedulePersist(): Promise<void> {
    if (!this.pendingPersist) {
      this.pendingPersist = new Promise((resolve) => setTimeout(resolve, 75))
        .then(async () => {
          while (this.dirty) {
            this.dirty = false;
            await this.enqueue(() => this.write(true));
          }
        })
        .finally(() => {
          this.pendingPersist = null;
          if (this.dirty && !this.persistenceError) void this.schedulePersist();
        });
    }
    return this.pendingPersist;
  }

  persist(): Promise<void> {
    this.dirty = true;
    return this.schedulePersist();
  }

  async assertActive(): Promise<void> {
    await this.flush();
    if (this.released || this.snapshot.lease.owner !== this.owner || this.snapshot.lease.expiresAt <= Date.now()) {
      throw new SessionBusyError();
    }
  }

  authState(): AuthenticationState {
    return {
      creds: this.auth.creds,
      keys: {
        get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
          const values: { [id: string]: SignalDataTypeMap[T] } = {};
          const bucket = this.auth.keys[type] as Record<string, SignalDataTypeMap[T]> | undefined;
          for (const id of ids) {
            let value = bucket?.[id];
            if (type === "app-state-sync-key" && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value as unknown as Record<string, unknown>) as unknown as SignalDataTypeMap[T];
            }
            if (value) values[id] = value;
          }
          return values;
        },
        set: async (data) => {
          for (const type of Object.keys(data) as Array<keyof SignalDataTypeMap>) {
            const bucket = (this.auth.keys[type] ??= {}) as Record<string, unknown>;
            for (const [id, value] of Object.entries(data[type] ?? {})) {
              if (value === null || value === undefined) delete bucket[id];
              else bucket[id] = value;
            }
          }
          await this.persist();
        },
      },
    };
  }

  updateCreds(update: Partial<typeof this.auth.creds>): Promise<void> {
    Object.assign(this.auth.creds, update);
    return this.persist();
  }

  markNeedsPairing(): Promise<void> {
    this.snapshot.needsPairing = true;
    return this.persist();
  }

  async preparePairing(): Promise<void> {
    if (!this.snapshot.needsPairing) return;
    this.auth.creds = initAuthCreds();
    this.auth.keys = {};
    this.snapshot.needsPairing = false;
    await this.persist();
  }

  async flush(): Promise<void> {
    while (this.pendingPersist || this.dirty) {
      await (this.pendingPersist ?? this.schedulePersist());
    }
    return this.queue.then(() => {
      if (this.persistenceError) throw this.persistenceError;
    });
  }

  release(): Promise<void> {
    return this.flush().then(() => this.enqueue(async () => {
      if (this.released) return;
      this.snapshot.lease.expiresAt = 0;
      await this.write(false);
      this.released = true;
    }));
  }
}

export async function sessionStatus(repository: SnapshotRepository, encryptionKey: Buffer) {
  const current = await repository.read();
  const auth = current ? decryptAuth(current.snapshot.auth, encryptionKey) : null;
  return {
    paired: Boolean(current && !current.snapshot.needsPairing && auth?.creds.me?.id),
    busy: Boolean(current && current.snapshot.lease.expiresAt > Date.now()),
  };
}
