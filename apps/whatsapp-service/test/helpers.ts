import { deserializeSnapshot, serializeSnapshot } from "../src/serialization.js";
import { ConcurrentUpdateError, type SessionSnapshot, type SnapshotRepository } from "../src/types.js";

export class MemoryRepository implements SnapshotRepository {
  value: SessionSnapshot | null = null;
  version = 0;
  writes = 0;
  failWrites = false;

  private clone(value: SessionSnapshot): SessionSnapshot {
    return deserializeSnapshot(serializeSnapshot(value));
  }

  async read() {
    return this.value ? { etag: `v${this.version}`, snapshot: this.clone(this.value) } : null;
  }

  async compareAndSwap(expectedEtag: string | null, snapshot: SessionSnapshot): Promise<string> {
    if (this.failWrites) throw new Error("storage unavailable");
    const current = this.value ? `v${this.version}` : null;
    if (current !== expectedEtag) throw new ConcurrentUpdateError();
    this.value = this.clone(snapshot);
    this.version += 1;
    this.writes += 1;
    return `v${this.version}`;
  }
}

export const encryptionKey = Buffer.alloc(32, 7);
