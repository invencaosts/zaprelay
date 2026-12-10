import type { AuthenticationCreds, SignalDataTypeMap } from "@whiskeysockets/baileys";

export type StoredSignalKeys = {
  [K in keyof SignalDataTypeMap]?: Record<string, SignalDataTypeMap[K]>;
};

export interface StoredAuthState {
  creds: AuthenticationCreds;
  keys: StoredSignalKeys;
}

export interface LeaseState {
  owner: string;
  expiresAt: number;
}

export interface EncryptedAuthState {
  algorithm: "aes-256-gcm";
  iv: string;
  ciphertext: string;
  tag: string;
}

export interface SessionSnapshot {
  schemaVersion: 1;
  lease: LeaseState;
  auth: EncryptedAuthState;
  needsPairing: boolean;
}

export interface VersionedSnapshot {
  etag: string;
  snapshot: SessionSnapshot;
}

export interface SnapshotRepository {
  read(): Promise<VersionedSnapshot | null>;
  compareAndSwap(expectedEtag: string | null, snapshot: SessionSnapshot): Promise<string>;
}

export class ConcurrentUpdateError extends Error {
  constructor() {
    super("A sessão foi alterada por outra execução");
    this.name = "ConcurrentUpdateError";
  }
}

export class SessionBusyError extends Error {
  constructor() {
    super("A sessão do WhatsApp já está sendo usada por outra execução");
    this.name = "SessionBusyError";
  }
}

export class SessionLoggedOutError extends Error {
  constructor() {
    super("A sessão do WhatsApp foi desconectada; faça o pareamento novamente");
    this.name = "SessionLoggedOutError";
  }
}

export class SendResultUnknownError extends Error {
  readonly code = "SEND_RESULT_UNKNOWN";
  constructor() {
    super("O resultado do envio é incerto; não repita a mensagem");
    this.name = "SendResultUnknownError";
  }
}
