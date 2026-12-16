import fs from 'node:fs';
import WebSocket from 'ws';
import { getRestBaseUrl, getWsUrl, maskToken } from './auth.js';
import type { SavedTokenFile, TradovateAccount, TradovateEnv } from './types.js';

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
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GET /account/list failed (HTTP ${res.status}): ${body}`);
  }
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data)) {
    throw new Error('GET /account/list returned unexpected non-array response.');
  }
  return data as TradovateAccount[];
}

async function renewToken(restBaseUrl: string, token: string): Promise<RenewResponse | null> {
  const url = `${restBaseUrl}/auth/renewaccesstoken`;
  let res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 405) {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });
  }

  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as RenewResponse | null;
  if (!data || data.errorText || !data.accessToken) return null;
  return data;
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

    const finish = (err: Error | null, result?: { verified: boolean; summary: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve(result!);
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
        finish(new Error(`Tradovate WebSocket closed by server: ${msg}`));
        return;
      }
      if (!msg.startsWith('a[')) {
        return;
      }

      let frames: Array<{ i?: number; s?: number; d?: Record<string, unknown> }> = [];
      try {
        frames = JSON.parse(msg.slice(1)) as typeof frames;
      } catch {
        return;
      }

      for (const frame of frames) {
        if (frame.i === 1) {
          if (frame.s !== 200) {
            finish(new Error(`WebSocket authorize failed (status ${frame.s}): ${JSON.stringify(frame.d)}`));
            return;
          }
          authorized = true;
          const syncPayload = typeof userId === 'number' ? JSON.stringify({ users: [userId] }) : '{}';
          ws.send(`user/syncrequest\n2\n\n${syncPayload}`);
        } else if (frame.i === 2 && authorized) {
          if (frame.s !== 200) {
            finish(new Error(`user/syncrequest failed (status ${frame.s}): ${JSON.stringify(frame.d)}`));
            return;
          }
          const d = frame.d ?? {};
          const acctCount = Array.isArray(d.accounts) ? d.accounts.length : 0;
          const posCount = Array.isArray(d.positions) ? d.positions.length : 0;
          const ordCount = Array.isArray(d.orders) ? d.orders.length : 0;
          finish(null, {
            verified: true,
            summary: `WS authorized + user/syncrequest OK (accounts=${acctCount}, positions=${posCount}, orders=${ordCount})`,
          });
          return;
        }
      }
    });

    ws.on('error', (err) => {
      finish(err instanceof Error ? err : new Error(String(err)));
    });

    ws.on('close', (code) => {
      if (!settled) {
        finish(new Error(`WebSocket closed unexpectedly (code ${code}).`));
      }
    });
  });
}

/**
 * Validates a Tradovate accessToken via:
 * 1) GET /v1/account/list
 * 2) GET /v1/auth/renewaccesstoken
 * 3) WebSocket authorize + user/syncrequest smoke check
 */
export async function validateTradovateToken(
  env: TradovateEnv,
  rawToken: string,
  endpoints?: { restBaseUrl?: string; wsUrl?: string },
): Promise<ValidationReport> {
  const restBaseUrl = endpoints?.restBaseUrl ?? getRestBaseUrl(env);
  const wsUrl = endpoints?.wsUrl ?? getWsUrl(env);
  let activeToken = rawToken.trim();
  console.log(`[validate] Checking REST ${restBaseUrl}/account/list (${maskToken(activeToken)})...`);

  const accounts = await fetchAccounts(restBaseUrl, activeToken);
  console.log(`[validate] REST /account/list OK — ${accounts.length} account(s) found.`);

  let expirationTime: string | null = null;
  let userId: number | null = accounts[0]?.userId ?? null;
  let username: string | null = null;

  const renewed = await renewToken(restBaseUrl, activeToken);
  if (renewed?.accessToken) {
    activeToken = renewed.accessToken;
    expirationTime = renewed.expirationTime ?? null;
    userId = renewed.userId ?? userId;
    username = renewed.name ?? null;
    console.log(
      `[validate] REST /auth/renewaccesstoken OK (expires: ${expirationTime ?? 'unknown'}).`,
    );
  } else {
    console.log('[validate] /auth/renewaccesstoken unavailable or skipped; continuing with captured token.');
  }

  console.log(`[validate] Running WebSocket smoke test on ${wsUrl}...`);
  const ws = await testWebSocketSmoke(wsUrl, activeToken, userId);
  console.log(`[validate] ${ws.summary}`);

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
