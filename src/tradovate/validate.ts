import fs from 'node:fs';
import WebSocket from 'ws';
import { getRestBaseUrl, getWsUrl, maskToken, renewAccessToken } from './auth.js';
import { createLogger } from '../logger.js';
import { isRecord, parseTradovateAccounts, parseWsFrames } from './parse.js';
import type { SavedTokenFile, TradovateAccount, TradovateEnv } from '../types.js';

const log = createLogger('validate');

interface RenewResponse {
  accessToken?: string;
  expirationTime?: string;
  userId?: number;
  name?: string;
  errorText?: string;
}

export interface ValidationReport {
  env: TradovateEnv;
  restBaseUrl: string;
  wsUrl: string;
  accessToken: string;
  expirationTime: string | null;
  userId: number | null;
  username: string | null;
  accounts: TradovateAccount[];
  wsVerified: boolean;
  wsSummary: string;
}

async function fetchAccounts(restBaseUrl: string, token: string): Promise<TradovateAccount[]> {
  const res = await fetch(`${restBaseUrl}/account/list`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GET /account/list failed (HTTP ${res.status}): ${body}`);
  }
  const data: unknown = await res.json();
  const accounts = parseTradovateAccounts(data);
  if (!accounts) {
    throw new Error('GET /account/list returned unexpected account payload.');
  }
  return accounts;
}

async function renewToken(restBaseUrl: string, token: string): Promise<RenewResponse | null> {
  try {
    const res = await renewAccessToken(restBaseUrl, token);
    if (res.status < 200 || res.status >= 300 || res.errorText || !res.accessToken) return null;
    return { accessToken: res.accessToken, expirationTime: res.expirationTime };
  } catch {
    return null;
  }
}

function testWebSocketSmoke(
  wsUrl: string,
  token: string,
  userId?: number | null,
  timeoutMs = 12_000,
): Promise<{ verified: boolean; summary: string }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;
    let authorized = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ws.terminate();
      reject(new Error(`WebSocket smoke test timed out after ${timeoutMs}ms.`));
    }, timeoutMs);

    type SmokeResult =
      | { ok: true; value: { verified: boolean; summary: string } }
      | { ok: false; error: Error };

    const finish = (outcome: SmokeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
      }
      if (outcome.ok) resolve(outcome.value);
      else reject(outcome.error);
    };

    ws.on('message', (raw) => {
      const msg = raw.toString();
      if (msg === 'o') {
        ws.send(`authorize\n1\n\n${token}`);
        return;
      }
      if (msg === 'h') {
        return;
      }
      if (msg.startsWith('c[')) {
        finish({ ok: false, error: new Error(`Tradovate WebSocket closed by server: ${msg}`) });
        return;
      }
      if (!msg.startsWith('a[')) {
        return;
      }

      const frames = parseWsFrames(msg.slice(1));

      for (const frame of frames) {
        if (frame.i === 1) {
          if (frame.s !== 200) {
            finish({
              ok: false,
              error: new Error(`WebSocket authorize failed (status ${frame.s}): ${JSON.stringify(frame.d)}`),
            });
            return;
          }
          authorized = true;
          const syncPayload = typeof userId === 'number' ? JSON.stringify({ users: [userId] }) : '{}';
          ws.send(`user/syncrequest\n2\n\n${syncPayload}`);
        } else if (frame.i === 2 && authorized) {
          if (frame.s !== 200) {
            finish({
              ok: false,
              error: new Error(`user/syncrequest failed (status ${frame.s}): ${JSON.stringify(frame.d)}`),
            });
            return;
          }
          const d = isRecord(frame.d) ? frame.d : {};
          const acctCount = Array.isArray(d.accounts) ? d.accounts.length : 0;
          const posCount = Array.isArray(d.positions) ? d.positions.length : 0;
          const ordCount = Array.isArray(d.orders) ? d.orders.length : 0;
          finish({
            ok: true,
            value: {
              verified: true,
              summary: `WS authorized + user/syncrequest OK (accounts=${acctCount}, positions=${posCount}, orders=${ordCount})`,
            },
          });
          return;
        }
      }
    });

    ws.on('error', (err) => {
      finish({ ok: false, error: err instanceof Error ? err : new Error(String(err), { cause: err }) });
    });

    ws.on('close', (code) => {
      if (!settled) {
        finish({ ok: false, error: new Error(`WebSocket closed unexpectedly (code ${code}).`) });
      }
    });
  });
}

export async function validateTradovateToken(
  env: TradovateEnv,
  rawToken: string,
  endpoints?: { restBaseUrl?: string; wsUrl?: string },
): Promise<ValidationReport> {
  const restBaseUrl = endpoints?.restBaseUrl ?? getRestBaseUrl(env);
  const wsUrl = endpoints?.wsUrl ?? getWsUrl(env);
  let activeToken = rawToken.trim();
  log.info('rest_check_start', { restBaseUrl, token: maskToken(activeToken) });

  const accounts = await fetchAccounts(restBaseUrl, activeToken);
  log.info('rest_check_ok', { accountCount: accounts.length });

  let expirationTime: string | null = null;
  let userId: number | null = accounts[0]?.userId ?? null;
  let username: string | null = null;

  const renewed = await renewToken(restBaseUrl, activeToken);
  if (renewed?.accessToken) {
    activeToken = renewed.accessToken;
    expirationTime = renewed.expirationTime ?? null;
    userId = renewed.userId ?? userId;
    username = renewed.name ?? null;
    log.info('token_renewed', { expirationTime: expirationTime ?? 'unknown' });
  } else {
    log.info('token_renew_skipped');
  }

  log.info('ws_smoke_start', { wsUrl });
  const ws = await testWebSocketSmoke(wsUrl, activeToken, userId);
  log.info('ws_smoke_ok', { summary: ws.summary });

  return {
    env,
    restBaseUrl,
    wsUrl,
    accessToken: activeToken,
    expirationTime,
    userId,
    username,
    accounts,
    wsVerified: ws.verified,
    wsSummary: ws.summary,
  };
}

export function saveTokenFile(tokenFilePath: string, report: ValidationReport): SavedTokenFile {
  const output: SavedTokenFile = {
    env: report.env,
    restBaseUrl: report.restBaseUrl,
    wsUrl: report.wsUrl,
    accessToken: report.accessToken,
    expirationTime: report.expirationTime,
    userId: report.userId,
    username: report.username,
    accounts: report.accounts.map((a) => ({
      id: a.id,
      name: a.name,
      accountType: a.accountType,
      active: a.active,
    })),
    wsVerified: report.wsVerified,
    capturedAt: new Date().toISOString(),
  };
  fs.writeFileSync(tokenFilePath, JSON.stringify(output, null, 2), 'utf8');
  return output;
}
