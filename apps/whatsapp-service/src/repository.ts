import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { deserializeSnapshot, serializeSnapshot } from "./serialization.js";
import { ConcurrentUpdateError, type SessionSnapshot, type SnapshotRepository } from "./types.js";

function etagFor(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export class FileSnapshotRepository implements SnapshotRepository {
  private operation: Promise<void> = Promise.resolve();

  constructor(private readonly path: string) {}

  private async serialized<T>(action: () => Promise<T>): Promise<T> {
    const previous = this.operation;
    let release!: () => void;
    this.operation = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await action();
    } finally {
      release();
    }
  }

  private async readUnsafe() {
    try {
      const value = await readFile(this.path, "utf8");
      return { etag: etagFor(value), snapshot: deserializeSnapshot(value) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  read() {
    return this.serialized(() => this.readUnsafe());
  }

  compareAndSwap(expectedEtag: string | null, snapshot: SessionSnapshot): Promise<string> {
    return this.serialized(async () => {
      const current = await this.readUnsafe();
      if ((current?.etag ?? null) !== expectedEtag) {
        throw new ConcurrentUpdateError();
      }
      const value = serializeSnapshot(snapshot);
      await mkdir(dirname(this.path), { recursive: true });
      const temporary = `${this.path}.${randomUUID()}.tmp`;
      await writeFile(temporary, value, { encoding: "utf8", mode: 0o600, flag: "wx" });
      await rename(temporary, this.path);
      return etagFor(value);
    });
  }
}

export interface R2RepositoryConfig {
  endpoint: string;
  bucket: string;
  key: string;
  accessKeyId: string;
  secretAccessKey: string;
}

interface S3Sender {
  send(command: unknown): Promise<any>;
}

export class R2SnapshotRepository implements SnapshotRepository {
  private readonly client: S3Sender;
  private lastWriteAt = 0;

  constructor(private readonly config: R2RepositoryConfig, client?: S3Sender) {
    this.client = client ?? new S3Client({
      region: "auto",
      endpoint: config.endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }

  async read() {
    try {
      const output = await this.client.send(new GetObjectCommand({
        Bucket: this.config.bucket,
        Key: this.config.key,
      }));
      const etag = output.ETag;
      if (!etag || !output.Body) throw new Error("O R2 retornou um snapshot sem conteúdo ou ETag");
      return { etag, snapshot: deserializeSnapshot(await output.Body.transformToString()) };
    } catch (error) {
      if (error instanceof NoSuchKey || (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)) {
        return null;
      }
      throw error;
    }
  }

  async compareAndSwap(expectedEtag: string | null, snapshot: SessionSnapshot): Promise<string> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const remaining = 1_050 - (Date.now() - this.lastWriteAt);
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
      try {
        const output = await this.client.send(new PutObjectCommand({
          Bucket: this.config.bucket,
          Key: this.config.key,
          Body: serializeSnapshot(snapshot),
          ContentType: "application/json",
          ...(expectedEtag === null ? { IfNoneMatch: "*" } : { IfMatch: expectedEtag }),
        }));
        if (!output.ETag) throw new Error("O R2 não retornou o ETag da sessão gravada");
        this.lastWriteAt = Date.now();
        return output.ETag;
      } catch (error) {
        if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412) {
          throw new ConcurrentUpdateError();
        }
        if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 429 && attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 1_100 * (attempt + 1)));
          continue;
        }
        throw error;
      }
    }
    throw new Error("O R2 recusou repetidamente a gravação da sessão");
  }
}
