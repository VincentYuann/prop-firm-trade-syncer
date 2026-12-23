import fs from 'node:fs';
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

export function readCredentialsStore(credentialsFile: string): Record<string, SavedCredential> {
  if (!fs.existsSync(credentialsFile)) return {};
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(credentialsFile, 'utf8'));
    if (!isRecord(parsed)) return {};
    const result: Record<string, SavedCredential> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (isRecord(value) && typeof value.username === 'string' && typeof value.password === 'string') {
        result[key] = { username: value.username, password: value.password };
      }
    }
    return result;
  } catch (err) {
    console.warn('[auth] Failed to read credentials store:', err instanceof Error ? err.message : String(err));
    return {};
  }
}

export function writeCredentialsStore(
  dataDir: string,
  credentialsFile: string,
  store: Record<string, SavedCredential>,
): void {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(credentialsFile, JSON.stringify(store, null, 2), 'utf8');
}
