import fs from 'node:fs';
import path from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { createLogger } from '../logger.js';
import { isRecord, parseTradovateAccounts } from './parse.js';
import type { CapturedAuth, TradovateAccount, TradovateEnv } from '../types.js';

const log = createLogger('auth');

const TRADOVATE_WEB_URL = 'https://trader.tradovate.com';
const LOGIN_TIMEOUT_MS = 180_000;
const FETCH_TIMEOUT_MS = 10_000;

export function maskToken(token: string): string {
  if (token.length <= 16) return '***';
  return `${token.slice(0, 10)}...${token.slice(-6)}`;
}

export function getRestBaseUrl(env: TradovateEnv): string {
  return env === 'live'
    ? 'https://live.tradovateapi.com/v1'
    : 'https://demo.tradovateapi.com/v1';
}

export function getWsUrl(env: TradovateEnv): string {
  return env === 'live'
    ? 'wss://live.tradovateapi.com/v1/websocket'
    : 'wss://demo.tradovateapi.com/v1/websocket';
}

function detectEnvFromUrl(url: string): TradovateEnv | null {
  const lower = url.toLowerCase();
  if (lower.includes('demo')) return 'demo';
  if (lower.includes('live')) return 'live';
  return null;
}

function isTradingApiUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    (lower.includes('tradovateapi.com') || lower.includes('.ninjatrader.com/v1')) &&
    !lower.includes('md-')
  );
}

function extractApiOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (
      parsed.hostname.includes('tradovateapi.com') ||
      (parsed.hostname.endsWith('.ninjatrader.com') && parsed.pathname.startsWith('/v1'))
    ) {
      if (parsed.hostname.startsWith('md-')) return null;
      return `${parsed.protocol === 'wss:' ? 'https:' : parsed.protocol}//${parsed.host}`;
    }
  } catch {
  }
  return null;
}

async function probeAccountOrigins(
  token: string,
  candidateOrigins: Array<{ env: TradovateEnv; origin: string }>,
): Promise<{ env: TradovateEnv; restBaseUrl: string; wsUrl: string; accounts: TradovateAccount[] } | null> {
  const seen = new Set<string>();
  for (const item of candidateOrigins) {
    if (seen.has(item.origin)) continue;
    seen.add(item.origin);
    const restBaseUrl = `${item.origin}/v1`;
    try {
      const res = await fetch(`${restBaseUrl}/account/list`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) continue;
      const data: unknown = await res.json();
      const accounts = parseTradovateAccounts(data);
      if (accounts && accounts.length > 0) {
        const wsOrigin = item.origin.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
        return {
          env: item.env,
          restBaseUrl,
          wsUrl: `${wsOrigin}/v1/websocket`,
          accounts,
        };
      }
    } catch {
    }
  }
  return null;
}

async function launchBrowserContext(sessionDir: string): Promise<BrowserContext> {
  const launchOptions = {
    headless: false,
    viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  };

  for (const channel of ['chrome', 'msedge'] as const) {
    try {
      log.info('browser_launch', { channel, sessionDir });
      return await chromium.launchPersistentContext(sessionDir, {
        ...launchOptions,
        ignoreDefaultArgs: ['--enable-automation'],
        channel,
      });
    } catch {
    }
  }

  throw new Error(
    'Could not launch Google Chrome or Microsoft Edge. Please ensure one of them is installed.',
  );
}

export async function captureTokenWithPlaywright(options: {
  sessionDir: string;
  fresh?: boolean;
  timeoutMs?: number;
  credentials?: { username: string; password: string } | null;
  preferredEnv?: TradovateEnv | null;
}): Promise<CapturedAuth> {
  if (options.fresh && fs.existsSync(options.sessionDir)) {
    fs.rmSync(options.sessionDir, { recursive: true, force: true });
  }
  fs.mkdirSync(options.sessionDir, { recursive: true });

  const timeoutMs = options.timeoutMs ?? LOGIN_TIMEOUT_MS;
  const context = await launchBrowserContext(options.sessionDir);

  let settled = false;
  let autoLoginAttempted = false;
  const seenTokens = new Set<string>();

  const cleanup = async () => {
    try {
      await context.close();
    } catch {
    }
  };

  return await new Promise<CapturedAuth>((resolve, reject) => {
    const overallTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      void cleanup().finally(() => {
        const hint = autoLoginAttempted
          ? ' Auto-login ran with your saved credentials — double-check your username/password via the Auto button on this connection (or check for 2FA/captcha).'
          : '';
        reject(new Error(`Login timed out after ${Math.round(timeoutMs / 1000)}s.${hint}`));
      });
    }, timeoutMs);

    const finishOk = (result: CapturedAuth) => {
      if (settled) return;
      settled = true;
      clearTimeout(overallTimer);
      void cleanup().finally(() => resolve(result));
    };

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(overallTimer);
      void cleanup().finally(() => reject(err));
    };

    const considerToken = async (
      observedEnv: TradovateEnv | null,
      observedOrigin: string | null,
      rawToken: string,
      observedFrom: string,
    ) => {
      const token = rawToken.replace(/^Bearer\s+/i, '').trim();
      if (token.length < 20 || settled) return;

      const dedupeKey = `${observedOrigin ?? observedEnv ?? 'unknown'}:${token}`;
      if (seenTokens.has(dedupeKey)) return;
      seenTokens.add(dedupeKey);

      log.info('candidate_token', {
        token: maskToken(token),
        observedFrom,
        observedEnv: observedEnv ?? 'unknown',
      });

      const candidateOrigins: Array<{ env: TradovateEnv; origin: string }> = [];
      if (observedOrigin) {
        candidateOrigins.push({ env: observedEnv ?? 'demo', origin: observedOrigin });
      }
      if (observedEnv === 'live') {
        candidateOrigins.push(
          { env: 'live', origin: 'https://live.tradovateapi.com' },
          { env: 'demo', origin: 'https://demo.tradovateapi.com' },
        );
      } else {
        candidateOrigins.push(
          { env: 'demo', origin: 'https://demo.tradovateapi.com' },
          { env: 'live', origin: 'https://live.tradovateapi.com' },
        );
      }

      const matched = await probeAccountOrigins(token, candidateOrigins);
      if (matched) {
        log.info('accounts_found', { count: matched.accounts.length, restBaseUrl: matched.restBaseUrl });
        finishOk({
          env: matched.env,
          restBaseUrl: matched.restBaseUrl,
          wsUrl: matched.wsUrl,
          accessToken: token,
          observedFrom,
        });
        return;
      }

      log.info('waiting_for_env_selection');
    };

    const attachPageListeners = (page: Page) => {
      page.on('request', (req) => {
        const url = req.url();
        if (!isTradingApiUrl(url)) return;
        const auth = req.headers()['authorization'];
        if (auth && /^Bearer\s+\S+/i.test(auth)) {
          void considerToken(
            detectEnvFromUrl(url),
            extractApiOrigin(url),
            auth,
            `HTTP request (${url.split('?')[0]})`,
          );
        }
      });

      page.on('response', async (res) => {
        const url = res.url();
        if (!isTradingApiUrl(url)) return;
        const contentType = res.headers()['content-type'] ?? '';
        if (!contentType.includes('application/json')) return;
        try {
          const json: unknown = await res.json();
          if (isRecord(json) && typeof json.accessToken === 'string') {
            void considerToken(
              detectEnvFromUrl(url),
              extractApiOrigin(url),
              json.accessToken,
              `HTTP response (${url.split('?')[0]})`,
            );
          }
        } catch {
        }
      });

      page.on('websocket', (ws) => {
        const wsUrl = ws.url();
        if (!isTradingApiUrl(wsUrl)) return;
        log.info('ws_opened', { wsUrl });
        ws.on('framesent', (frame) => {
          const payload = typeof frame.payload === 'string' ? frame.payload : '';
          if (payload.startsWith('authorize\n')) {
            const token = payload.split('\n\n')[1]?.trim();
            if (token) {
              void considerToken(
                detectEnvFromUrl(wsUrl),
                extractApiOrigin(wsUrl),
                token,
                `WebSocket (${wsUrl})`,
              );
            }
          }
        });
      });

      let clickedLogin = false;
      let clickedSim = false;
      let filledCredentials = false;
      let autoLoginClickedAt: number | null = null;

      const INVALID_CREDS_RE =
        /invalid\s+(user|username|email|password|credentials|login)|incorrect\s+(user|username|email|password|credentials)|wrong\s+(user|username|password)|authentication\s+failed|login\s+failed|unable\s+to\s+(log\s*in|sign\s*in)|bad\s+credentials/i;

      const autoAdvanceTimer = setInterval(async () => {
        if (settled) {
          clearInterval(autoAdvanceTimer);
          return;
        }
        try {
          if (!clickedSim) {
            const simPattern =
              options.preferredEnv === 'live'
                ? /start live trading|access live trading/i
                : /start simulated trading/i;
            const simBtn = page.getByRole('button', { name: simPattern }).first();
            if (await simBtn.isVisible().catch(() => false)) {
              clickedSim = true;
              console.log('[auth] Auto-clicking environment selection...');
              await simBtn.click().catch(() => {
                clickedSim = false;
              });
              return;
            }
          }

          if (clickedLogin && autoLoginClickedAt && Date.now() - autoLoginClickedAt > 1500) {
            const authErrorText = await page
              .evaluate(() => {
                const selectors = [
                  '[role="alert"]',
                  '.alert',
                  '.error',
                  '[class*="error" i]',
                  '[class*="alert" i]',
                ];
                const texts: string[] = [];
                for (const sel of selectors) {
                  for (const el of document.querySelectorAll(sel)) {
                    const htmlEl = el as HTMLElement;
                    if (htmlEl.offsetParent === null) continue;
                    const t = htmlEl.innerText?.trim();
                    if (t && t.length < 300) texts.push(t);
                  }
                }
                return texts;
              })
              .catch(() => [] as string[]);

            const matched = authErrorText.find((t) => INVALID_CREDS_RE.test(t));
            if (matched) {
              console.warn('[auth] Auto-login rejected by Tradovate:', matched);
              finishErr(
                new Error(
                  `Auto-login failed: saved username or password was rejected ("${matched}"). Click Auto on this connection to update or clear your saved credentials.`,
                ),
              );
              return;
            }
          }

          const hasSavedCredentials = Boolean(options.credentials?.username && options.credentials?.password);
          if (!clickedLogin && hasSavedCredentials) {
            const loginBtn = page.getByRole('button', { name: /^(log\s*in|sign\s*in)$/i }).first();
            if (await loginBtn.isVisible().catch(() => false)) {
              if (!filledCredentials) {
                const userInput = page
                  .locator('input[type="text"], input[type="email"], input[name*="user" i], input[name*="name" i]')
                  .first();
                const pwdInput = page.locator('input[type="password"]').first();
                if ((await userInput.isVisible().catch(() => false)) && (await pwdInput.isVisible().catch(() => false))) {
                  filledCredentials = true;
                  console.log('[auth] Auto-filling saved Tradovate credentials...');
                  await userInput.fill(options.credentials!.username).catch(() => {
                    filledCredentials = false;
                  });
                  await pwdInput.fill(options.credentials!.password).catch(() => {
                    filledCredentials = false;
                  });
                }
              }

              if (filledCredentials) {
                const autofilled = await page.evaluate(() => {
                  const pwd = document.querySelector('input[type="password"]') as HTMLInputElement | null;
                  const user = document.querySelector(
                    'input[type="text"], input[type="email"], input[name*="user" i], input[name*="name" i]',
                  ) as HTMLInputElement | null;
                  return Boolean(pwd?.value?.trim() && user?.value?.trim());
                });
                if (autofilled) {
                  clickedLogin = true;
                  autoLoginAttempted = true;
                  autoLoginClickedAt = Date.now();
                  console.log('[auth] Auto-clicking "Login" (saved credentials filled)...');
                  await loginBtn.click().catch(() => {
                    clickedLogin = false;
                    autoLoginAttempted = false;
                    autoLoginClickedAt = null;
                  });
                }
              }
            }
          }
        } catch {
        }
      }, 1000);

      const storageTimer = setInterval(async () => {
        if (settled) {
          clearInterval(storageTimer);
          return;
        }
        try {
          let isAllowedHost = false;
          try {
            const host = new URL(page.url()).hostname.toLowerCase();
            isAllowedHost =
              host === 'tradovate.com' ||
              host.endsWith('.tradovate.com') ||
              host === 'ninjatrader.com' ||
              host.endsWith('.ninjatrader.com');
          } catch {
            isAllowedHost = false;
          }
          if (!isAllowedHost) return;

          const found = await page.evaluate(() => {
            const tokens: string[] = [];
            for (const store of [window.localStorage, window.sessionStorage]) {
              for (let i = 0; i < store.length; i++) {
                const k = store.key(i);
                const v = k ? store.getItem(k) : null;
                if (!v) continue;
                if (v.startsWith('eyJ') && v.split('.').length === 3 && v.length > 60) {
                  tokens.push(v);
                } else if (v.includes('accessToken')) {
                  try {
                    const parsed = JSON.parse(v) as { accessToken?: string };
                    if (parsed?.accessToken) tokens.push(parsed.accessToken);
                  } catch {
                  }
                }
              }
            }
            return tokens;
          });
          for (const t of found) {
            void considerToken(null, null, t, 'browser storage');
          }
        } catch {
        }
      }, 2000);

      page.on('close', () => {
        clearInterval(storageTimer);
        clearInterval(autoAdvanceTimer);
      });
    };

    context.on('page', attachPageListeners);
    for (const existing of context.pages()) {
      attachPageListeners(existing);
    }

    context.on('close', () => {
      finishErr(new Error('Browser window was closed before a Tradovate token was captured.'));
    });

    const page = context.pages()[0] ?? null;
    const openLogin = async () => {
      const targetPage = page ?? (await context.newPage());
      log.info('opening_login_page', { url: TRADOVATE_WEB_URL });
      await targetPage.goto(TRADOVATE_WEB_URL, { waitUntil: 'domcontentloaded' });
    };

    void openLogin().catch((err) => {
      finishErr(err instanceof Error ? err : new Error(String(err), { cause: err }));
    });
  });
}

export interface RenewTokenResult {
  status: number;
  accessToken?: string;
  expirationTime?: string;
  errorText?: string;
}

export async function renewAccessToken(restBaseUrl: string, token: string): Promise<RenewTokenResult> {
  const url = `${restBaseUrl}/auth/renewaccesstoken`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  let res = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (res.status === 405) {
    res = await fetch(url, { method: 'POST', headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  }
  const raw: unknown = await res.json().catch(() => null);
  const data = isRecord(raw) ? raw : null;
  return {
    status: res.status,
    accessToken: typeof data?.accessToken === 'string' ? data.accessToken : undefined,
    expirationTime: typeof data?.expirationTime === 'string' ? data.expirationTime : undefined,
    errorText: typeof data?.errorText === 'string' ? data.errorText : undefined,
  };
}
