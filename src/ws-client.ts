import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { maskToken } from './auth.js';
import type { SyncSnapshotData, TradovateContract, TradovatePropsEvent } from './types.js';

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
      // ignore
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
      });
      if (!res.ok) return null;
      const data = (await res.json()) as Partial<TradovateContract>;
      return typeof data?.name === 'string' ? data.name : null;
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
              failInitial(err instanceof Error ? err : new Error(String(err)));
              ws.close();
            });
          return;
        }

        if (msg === 'h') {
          return;
        }

        if (msg.startsWith('c[')) {
          console.warn(`[ws] Server closed socket: ${msg}`);
          let closeCode: number | undefined;
          let closeReason = '';
          try {
            const parsed = JSON.parse(msg.slice(1)) as [number?, string?];
            closeCode = typeof parsed[0] === 'number' ? parsed[0] : undefined;
            closeReason = typeof parsed[1] === 'string' ? parsed[1] : '';
          } catch {
            // ignore malformed close frame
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
              // ignore
            }
          }
          return;
        }

        if (!msg.startsWith('a[')) return;

        let frames: Array<{ i?: number; s?: number; d?: unknown; e?: string }> = [];
        try {
          frames = JSON.parse(msg.slice(1)) as typeof frames;
        } catch {
          return;
        }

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

          if (frame.e === 'props' && frame.d && typeof frame.d === 'object') {
            this.emit('props', frame.d as TradovatePropsEvent);
          }
        }
      });

      ws.on('error', (err) => {
        const error = err instanceof Error ? err : new Error(String(err));
        console.error(`[ws] Error: ${error.message}`);
        failInitial(error);
      });

      ws.on('close', (code, reason) => {
        this.clearHeartbeatAndWatchdog();
        this.rejectAllPending(new Error(`WebSocket closed (code=${code})`));
        const reasonText = reason.toString();
        console.log(`[ws] Disconnected (code=${code}${reasonText ? `, reason=${reasonText}` : ''})`);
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
    console.warn(`[ws] ${reason} — pausing reconnects and requesting fresh login.`);
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    this.emit('authExpired');
  }

  private async handleOpenFrame(): Promise<void> {
    console.log(`[ws] Connected to ${this.options.wsUrl}; authorizing (${maskToken(this.options.accessToken)})...`);
    try {
      await this.request('authorize', this.options.accessToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('status=401') || msg.includes('Expired Access Token')) {
        this.triggerAuthExpired('Access token expired (WS 401)');
      }
      throw err;
    }
    console.log('[ws] Authorized. Requesting user/syncrequest...');
    const syncBody = typeof this.options.userId === 'number' ? { users: [this.options.userId] } : {};
    const snapshot = await this.request<SyncSnapshotData>('user/syncrequest', syncBody);
    this.emit('sync', snapshot);
  }

  private startHeartbeatAndWatchdog(): void {
    this.clearHeartbeatAndWatchdog();
    this.lastMessageAt = Date.now();

    this.heartbeatTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send('[]');
      }
    }, HEARTBEAT_MS);

    this.watchdogTimer = setInterval(() => {
      if (Date.now() - this.lastMessageAt > STALE_TIMEOUT_MS) {
        console.warn('[ws] Watchdog: no server traffic in 15s, forcing reconnect...');
        this.ws?.terminate();
      }
    }, 5000);
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.closedManually) return;
    const delayMs = Math.min(30_000, 1000 * 2 ** Math.min(this.reconnectAttempt, 5));
    this.reconnectAttempt += 1;
    console.log(`[ws] Reconnecting in ${Math.round(delayMs / 1000)}s...`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openSocket().catch((err) => {
        console.error(`[ws] Reconnect failed: ${err instanceof Error ? err.message : String(err)}`);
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
        // Renew 10 minutes before expiry (or in 5s if already within 10 minutes)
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
      const url = `${this.options.restBaseUrl}/auth/renewaccesstoken`;
      let res = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.options.accessToken}`,
          Accept: 'application/json',
        },
      });
      if (this.closedManually) return;
      if (res.status === 405) {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.options.accessToken}`,
            Accept: 'application/json',
          },
        });
        if (this.closedManually) return;
      }
      if (res.status === 401) {
        this.triggerAuthExpired('Token renewal returned HTTP 401');
        return;
      }
      if (!res.ok) {
        console.warn(`[ws] Token renewal returned HTTP ${res.status}; retrying in 2m.`);
        this.renewTimer = setTimeout(() => void this.performTokenRenewal(), 120_000);
        return;
      }
      const data = (await res.json()) as {
        accessToken?: string;
        expirationTime?: string;
        errorText?: string;
      };
      if (this.closedManually) return;
      if (data?.errorText) {
        console.warn(`[ws] Token renewal returned errorText: ${data.errorText}`);
        if (/expired|unauthorized|invalid/i.test(data.errorText)) {
          this.triggerAuthExpired(`Token renewal errorText: ${data.errorText}`);
        } else {
          this.renewTimer = setTimeout(() => void this.performTokenRenewal(), 120_000);
        }
        return;
      }
      if (data?.accessToken) {
        this.options.accessToken = data.accessToken;
        this.options.expirationTime = data.expirationTime ?? null;
        this.options.onTokenRenewed?.(data.accessToken, this.options.expirationTime);
        console.log(`[ws] Token renewed (${maskToken(data.accessToken)}, expires ${this.options.expirationTime ?? 'unknown'})`);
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
