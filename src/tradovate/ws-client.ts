import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { maskToken, renewAccessToken } from './auth.js';
import { createLogger } from '../logger.js';
import { isRecord, parseTradovatePropsEvent, parseWsFrames } from './parse.js';
import type { SyncSnapshotData } from '../types.js';

const log = createLogger('ws');

export interface ITradovateClient extends EventEmitter {
  request<T = Record<string, unknown>>(endpoint: string, body?: unknown): Promise<T>;
  fetchContractSymbol(contractId: number): Promise<string | null>;
  close(): void;
}

interface PendingRequest {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const HEARTBEAT_MS = 2500;
const STALE_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 10_000;

export class TradovateWsClient extends EventEmitter implements ITradovateClient {
  private ws: WebSocket | null = null;
  private seq = 0;
  private pending = new Map<number, PendingRequest>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private renewTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private closedManually = false;
  private pausedForAuth = false;
  private reconnectAttempt = 0;
  private lastMessageAt = 0;

  constructor(
    private readonly options: {
      restBaseUrl: string;
      wsUrl: string;
      accessToken: string;
      expirationTime: string | null;
      userId?: number | null;
      onTokenRenewed?: (nextToken: string, nextExpiration: string | null) => void;
    },
  ) {
    super();
  }

  updateToken(nextToken: string, nextExpiration: string | null, nextUserId?: number | null): void {
    this.options.accessToken = nextToken;
    this.options.expirationTime = nextExpiration;
    if (nextUserId !== undefined) {
      this.options.userId = nextUserId;
    }
  }

  async connect(): Promise<void> {
    this.closedManually = false;
    this.pausedForAuth = false;
    this.scheduleTokenRenewal();
    await this.openSocket();
  }

  close(): void {
    this.closedManually = true;
    this.clearTimers();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.rejectAllPending(new Error('Client closed'));
    try {
      this.ws?.close();
    } catch {
    }
    this.ws = null;
  }

  async request<T = Record<string, unknown>>(endpoint: string, body: unknown = {}): Promise<T> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      throw new Error(`WebSocket is not open (cannot send ${endpoint})`);
    }
    const id = ++this.seq;
    const payload = typeof body === 'string' ? body : JSON.stringify(body ?? {});
    const frame = `${endpoint}\n${id}\n\n${payload}`;

    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`WS request ${endpoint} (id=${id}) timed out after ${REQUEST_TIMEOUT_MS}ms`));
      }, REQUEST_TIMEOUT_MS);

      this.pending.set(id, {
        resolve: resolve as (d: unknown) => void,
        reject,
        timer,
      });
      ws.send(frame);
    });
  }

  async fetchContractSymbol(contractId: number): Promise<string | null> {
    try {
      const res = await fetch(`${this.options.restBaseUrl}/contract/item?id=${contractId}`, {
        headers: {
          Authorization: `Bearer ${this.options.accessToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const data: unknown = await res.json();
      return isRecord(data) && typeof data.name === 'string' ? data.name : null;
    } catch {
      return null;
    }
  }

  private openSocket(): Promise<void> {
    return new Promise((resolve, reject) => {
      let initialSettled = false;
      const ws = new WebSocket(this.options.wsUrl);
      this.ws = ws;
      this.seq = 0;

      const failInitial = (err: Error) => {
        if (!initialSettled) {
          initialSettled = true;
          reject(err);
        }
      };

      ws.on('message', (raw) => {
        this.lastMessageAt = Date.now();
        const msg = raw.toString();

        if (msg === 'o') {
          void this.handleOpenFrame()
            .then(() => {
              this.reconnectAttempt = 0;
              this.startHeartbeatAndWatchdog();
              if (!initialSettled) {
                initialSettled = true;
                resolve();
              }
            })
            .catch((err) => {
              failInitial(err instanceof Error ? err : new Error(String(err), { cause: err }));
              ws.close();
            });
          return;
        }

        if (msg === 'h') {
          return;
        }

        if (msg.startsWith('c[')) {
          log.warn('server_close', { raw: msg });
          let closeCode: number | undefined;
          let closeReason = '';
          try {
            const parsed: unknown = JSON.parse(msg.slice(1));
            if (Array.isArray(parsed)) {
              closeCode = typeof parsed[0] === 'number' ? parsed[0] : undefined;
              closeReason = typeof parsed[1] === 'string' ? parsed[1] : '';
            }
          } catch {
          }
          failInitial(
            new Error(
              `Server closed WebSocket (${closeCode ?? 'unknown'}${closeReason ? `: ${closeReason}` : ''})`,
            ),
          );
          if (
            closeCode === 401 ||
            /expired|unauthorized|invalid.*token/i.test(closeReason)
          ) {
            this.triggerAuthExpired(
              `Server closed socket (${closeCode ?? 'auth'}: ${closeReason || msg})`,
            );
          } else {
            try {
              ws.close();
            } catch {
            }
          }
          return;
        }

        if (!msg.startsWith('a[')) return;

        const frames = parseWsFrames(msg.slice(1));

        for (const frame of frames) {
          if (typeof frame.i === 'number') {
            const req = this.pending.get(frame.i);
            if (req) {
              this.pending.delete(frame.i);
              clearTimeout(req.timer);
              if (frame.s === 200) {
                req.resolve(frame.d);
              } else {
                req.reject(
                  new Error(`WS error (id=${frame.i}, status=${frame.s}): ${JSON.stringify(frame.d)}`),
                );
              }
            }
            continue;
          }

          if (frame.e === 'props') {
            const parsedEvent = parseTradovatePropsEvent(frame.d);
            if (parsedEvent) {
              this.emit('props', parsedEvent);
            }
          } else if (frame.e === 'shutdown' && isRecord(frame.d)) {
            const reasonCode = typeof frame.d.reasonCode === 'string' ? frame.d.reasonCode : undefined;
            const reason = typeof frame.d.reason === 'string' ? frame.d.reason : undefined;
            log.warn('server_shutdown', { reasonCode: reasonCode ?? 'unknown', reason: reason ?? '' });
            this.emit('shutdown', { reasonCode, reason });
          }
        }
      });

      ws.on('error', (err) => {
        const error = err instanceof Error ? err : new Error(String(err), { cause: err });
        log.error('error', { message: error.message });
        failInitial(error);
      });

      ws.on('close', (code, reason) => {
        this.clearHeartbeatAndWatchdog();
        this.rejectAllPending(new Error(`WebSocket closed (code=${code})`));
        const reasonText = reason.toString();
        log.info('disconnected', { code, reason: reasonText || undefined });
        failInitial(new Error(`WebSocket closed before ready (code=${code})`));

        if (!this.closedManually && !this.pausedForAuth) {
          this.scheduleReconnect();
        }
      });
    });
  }

  private triggerAuthExpired(reason: string): void {
    if (this.pausedForAuth || this.closedManually) return;
    this.pausedForAuth = true;
    this.clearTimers();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    log.warn('auth_expired', { reason });
    try {
      this.ws?.close();
    } catch {
    }
    this.emit('authExpired');
  }

  private async handleOpenFrame(): Promise<void> {
    log.info('authorizing', { wsUrl: this.options.wsUrl, token: maskToken(this.options.accessToken) });
    try {
      await this.request('authorize', this.options.accessToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('status=401') || msg.includes('Expired Access Token')) {
        this.triggerAuthExpired('Access token expired (WS 401)');
      }
      throw err;
    }
    log.info('authorized');
    const syncBody = typeof this.options.userId === 'number' ? { users: [this.options.userId] } : {};
    const snapshot = await this.request<SyncSnapshotData>('user/syncrequest', syncBody);
    this.emit('sync', snapshot);
  }

  private startHeartbeatAndWatchdog(): void {
    this.clearHeartbeatAndWatchdog();
    this.lastMessageAt = Date.now();

    this.heartbeatTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        try {
          this.ws.send('[]');
        } catch {
        }
      }
    }, HEARTBEAT_MS);

    this.watchdogTimer = setInterval(() => {
      if (Date.now() - this.lastMessageAt > STALE_TIMEOUT_MS) {
        log.warn('watchdog_timeout', { staleMs: STALE_TIMEOUT_MS });
        this.ws?.terminate();
      }
    }, 5000);
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.closedManually) return;
    const delayMs = Math.min(30_000, 1000 * 2 ** Math.min(this.reconnectAttempt, 5));
    this.reconnectAttempt += 1;
    log.info('reconnect_scheduled', { delaySec: Math.round(delayMs / 1000) });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openSocket().catch((err) => {
        log.error('reconnect_failed', { message: err instanceof Error ? err.message : String(err) });
      });
    }, delayMs);
  }

  private scheduleTokenRenewal(): void {
    if (this.renewTimer) {
      clearTimeout(this.renewTimer);
      this.renewTimer = null;
    }

    const DEFAULT_RENEW_INTERVAL_MS = 45 * 60 * 1000;
    let msUntilRenew = DEFAULT_RENEW_INTERVAL_MS;
    if (this.options.expirationTime) {
      const expMs = Date.parse(this.options.expirationTime);
      if (Number.isFinite(expMs)) {
        msUntilRenew = Math.max(5_000, expMs - Date.now() - 10 * 60 * 1000);
      }
    }

    this.renewTimer = setTimeout(() => {
      this.renewTimer = null;
      void this.performTokenRenewal();
    }, msUntilRenew);
  }

  private async performTokenRenewal(): Promise<void> {
    if (this.closedManually) return;
    try {
      const data = await renewAccessToken(this.options.restBaseUrl, this.options.accessToken);
      if (this.closedManually) return;
      if (data.status === 401) {
        this.triggerAuthExpired('Token renewal returned HTTP 401');
        return;
      }
      if (data.status < 200 || data.status >= 300) {
        console.warn(`[ws] Token renewal returned HTTP ${data.status}; retrying in 2m.`);
        this.renewTimer = setTimeout(() => void this.performTokenRenewal(), 120_000);
        return;
      }
      if (data.errorText) {
        console.warn(`[ws] Token renewal returned errorText: ${data.errorText}`);
        if (/expired|unauthorized|invalid/i.test(data.errorText)) {
          this.triggerAuthExpired(`Token renewal errorText: ${data.errorText}`);
        } else {
          this.renewTimer = setTimeout(() => void this.performTokenRenewal(), 120_000);
        }
        return;
      }
      if (data.accessToken) {
        this.options.accessToken = data.accessToken;
        this.options.expirationTime = data.expirationTime ?? null;
        this.options.onTokenRenewed?.(data.accessToken, this.options.expirationTime);
        log.info('token_renewed', {
          token: maskToken(data.accessToken),
          expirationTime: this.options.expirationTime ?? 'unknown',
        });
        this.scheduleTokenRenewal();
      } else {
        console.warn('[ws] Token renewal response missing accessToken; retrying in 2m.');
        this.renewTimer = setTimeout(() => void this.performTokenRenewal(), 120_000);
      }
    } catch (err) {
      if (this.closedManually) return;
      console.warn(`[ws] Token renewal error: ${err instanceof Error ? err.message : String(err)}`);
      this.renewTimer = setTimeout(() => void this.performTokenRenewal(), 120_000);
    }
  }

  private clearHeartbeatAndWatchdog(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearHeartbeatAndWatchdog();
    if (this.renewTimer) {
      clearTimeout(this.renewTimer);
      this.renewTimer = null;
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [, req] of this.pending) {
      clearTimeout(req.timer);
      req.reject(err);
    }
    this.pending.clear();
  }
}
