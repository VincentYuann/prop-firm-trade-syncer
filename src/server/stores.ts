import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDatabase } from '../storage/db.js';
import { isRecord } from '../tradovate/parse.js';
import type { RiskConfig, SavedTokenFile, SavedTokenStore, SyncGroup } from '../types.js';

export interface PersistedUiConfig {
  nicknames: Record<number, string>;
  groups: SyncGroup[];
  activeGroupId: string;
  failsafe: boolean;
  risk: RiskConfig;
}

export interface SavedCredential {
  username: string;
  password: string;
}

export const DEFAULT_UI_CONFIG: PersistedUiConfig = {
  nicknames: {},
  groups: [
    {
      id: 'default',
      name: 'default',
      leaderAccountId: null,
      followers: {},
    },
  ],
  activeGroupId: 'default',
  failsafe: true,
  risk: {
    dllEnabled: false,
    dllLimit: 0,
    dptEnabled: false,
    dptTarget: 0,
    intradayLocked: false,
    sessionLocked: false,
    lockReason: '',
  },
};

export function isValidAccountId(id: unknown): id is number {
  return typeof id === 'number' && Number.isInteger(id) && id > 0;
}

export function normalizeUiConfig(parsed: Partial<PersistedUiConfig>): PersistedUiConfig {
  const risk: RiskConfig = {
    ...DEFAULT_UI_CONFIG.risk,
    ...(parsed.risk ?? {}),
    dllEnabled: false,
    dptEnabled: false,
    sessionLocked: false,
    lockReason: '',
  };
  return {
    ...DEFAULT_UI_CONFIG,
    ...parsed,
    risk,
    groups: parsed.groups?.length ? parsed.groups : DEFAULT_UI_CONFIG.groups,
  };
}

export function loadUiConfig(dataDir: string): PersistedUiConfig {
  const db = getDatabase(dataDir);
  try {
    const row = db.prepare('SELECT config_json FROM ui_config WHERE id = 1').get() as
      | { config_json: string }
      | undefined;
    if (row?.config_json) {
      const parsed: unknown = JSON.parse(row.config_json);
      if (isRecord(parsed)) {
        return normalizeUiConfig(parsed as Partial<PersistedUiConfig>);
      }
    }
  } catch (err) {
    console.warn('[config] Failed to load ui_config; using defaults:', err instanceof Error ? err.message : String(err));
  }
  return structuredClone(DEFAULT_UI_CONFIG);
}

export function saveUiConfig(dataDir: string, cfg: PersistedUiConfig): void {
  const db = getDatabase(dataDir);
  db.prepare(
    `INSERT INTO ui_config (id, config_json, updated_at) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`,
  ).run(JSON.stringify(cfg), new Date().toISOString());
}

export function getConnectionKey(token: Pick<SavedTokenFile, 'env' | 'username' | 'userId'>): string {
  const userPart = token.username?.trim() || 'unknown';
  const idPart = token.userId ?? 'unknown';
  return `${token.env}:${userPart}:${idPart}`;
}

export function sanitizeConnectionKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, '_') || 'default';
}

export function getSessionDirForKey(sessionDir: string, key: string): string {
  return path.join(sessionDir, sanitizeConnectionKey(key));
}

export function isSavedTokenFile(value: unknown): value is SavedTokenFile {
  return (
    isRecord(value) &&
    typeof value.accessToken === 'string' &&
    typeof value.restBaseUrl === 'string' &&
    typeof value.wsUrl === 'string' &&
    (value.env === 'demo' || value.env === 'live')
  );
}

export function readTokenStore(tokenFile: string): SavedTokenFile[] {
  if (!fs.existsSync(tokenFile)) return [];
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
    if (isRecord(parsed) && Array.isArray(parsed.connections)) {
      return parsed.connections.filter(isSavedTokenFile);
    }
    if (isSavedTokenFile(parsed)) {
      return [parsed];
    }
  } catch (err) {
    console.warn('[auth] Failed to read token store:', err instanceof Error ? err.message : String(err));
  }
  return [];
}

export function writeTokenStore(dataDir: string, tokenFile: string, connections: SavedTokenFile[]): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const payload: SavedTokenStore = { connections };
  fs.writeFileSync(tokenFile, JSON.stringify(payload, null, 2), 'utf8');
}

interface EncryptedCredentialsEnvelope {
  v: 1;
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  data: string;
}

export function getLocalCredentialsKeyPath(): string {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'tradesync', 'credentials.key');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'tradesync', 'credentials.key');
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'tradesync', 'credentials.key');
}

function getOrCreateCredentialsKey(): Buffer {
  const keyPath = getLocalCredentialsKeyPath();
  if (fs.existsSync(keyPath)) {
    const hex = fs.readFileSync(keyPath, 'utf8').trim();
    const buf = Buffer.from(hex, 'hex');
    if (buf.length === 32) return buf;
    throw new Error(`Invalid credentials key at ${keyPath} (expected 32 bytes).`);
  }
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return key;
}

function isEncryptedEnvelope(value: unknown): value is EncryptedCredentialsEnvelope {
  return (
    isRecord(value) &&
    value.v === 1 &&
    value.alg === 'aes-256-gcm' &&
    typeof value.iv === 'string' &&
    typeof value.tag === 'string' &&
    typeof value.data === 'string'
  );
}

export function readCredentialsStore(credentialsFile: string): Record<string, SavedCredential> {
  if (!fs.existsSync(credentialsFile)) return {};
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(credentialsFile, 'utf8'));
    if (!isEncryptedEnvelope(raw)) {
      console.warn(
        '[auth] Credentials file is not in encrypted AES-256-GCM format. Re-save credentials via Connections -> Auto.',
      );
      return {};
    }
    const keyPath = getLocalCredentialsKeyPath();
    if (!fs.existsSync(keyPath)) {
      console.warn(
        `[auth] Missing local encryption key (${keyPath}). Re-save credentials via Connections -> Auto.`,
      );
      return {};
    }
    const key = getOrCreateCredentialsKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(raw.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(raw.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(raw.data, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    const parsed: unknown = JSON.parse(decrypted);
    if (!isRecord(parsed)) return {};
    const result: Record<string, SavedCredential> = {};
    for (const [entryKey, value] of Object.entries(parsed)) {
      if (isRecord(value) && typeof value.username === 'string' && typeof value.password === 'string') {
        result[entryKey] = { username: value.username, password: value.password };
      }
    }
    return result;
  } catch (err) {
    console.warn(
      '[auth] Failed to decrypt credentials store (re-save via Connections -> Auto if moved from another computer):',
      err instanceof Error ? err.message : String(err),
    );
    return {};
  }
}

export function writeCredentialsStore(
  dataDir: string,
  credentialsFile: string,
  store: Record<string, SavedCredential>,
): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const key = getOrCreateCredentialsKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(store), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const envelope: EncryptedCredentialsEnvelope = {
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64'),
  };
  fs.writeFileSync(credentialsFile, JSON.stringify(envelope, null, 2), { encoding: 'utf8', mode: 0o600 });
}
