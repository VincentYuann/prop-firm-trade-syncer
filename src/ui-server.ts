import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { AnalyticsStore, type AnalyticsStoreFile } from './storage/analytics.js';
import { getDatabase } from './storage/db.js';
import { SqliteSyncerStore } from './storage/syncer-store.js';
import { captureTokenWithPlaywright } from './tradovate/auth.js';
import { TradeSyncer } from './tradovate/syncer.js';
import {
  FETCH_TIMEOUT_MS,
  HttpError,
  SECURITY_HEADERS,
  createAllowedOrigins,
  isAllowedFetchSite,
  isAllowedOrigin as checkAllowedOrigin,
  readJsonBody,
  sendJson,
} from './server/http.js';
import {
  type PersistedUiConfig,
  type SavedCredential,
  getConnectionKey,
  getSessionDirForKey as resolveSessionDir,
  isValidAccountId,
  loadUiConfig,
  readCredentialsStore as loadCredentialsStore,
  readTokenStore as loadTokenStore,
  saveUiConfig as persistUiConfig,
  writeCredentialsStore as persistCredentialsStore,
  writeTokenStore as persistTokenStore,
} from './server/stores.js';
import { acquireInstanceLock, notifyInstanceBlockedAndExit } from './server/instance-lock.js';
import { getNext1700CtEpochMs } from './server/time.js';
import type {
  AccountLockoutStatus,
  RiskConfig,
  SavedTokenFile,
  SyncGroup,
  SyncSnapshotData,
  TradovateAccount,
  TradovateAutoLiq,
  TradovateCashBalance,
  TradovateCashBalanceLog,
  TradovateContract,
  TradovateFill,
  TradovateFillFee,
  TradovateFillPair,
  TradovateOrder,
  TradovateOrderVersion,
  TradovatePosition,
  TradovateProduct,
  TradovatePropsEvent,
  TradovateRiskStatus,
} from './types.js';

export type { AccountLockoutStatus, RiskConfig, SyncGroup };
import { validateTradovateToken } from './tradovate/validate.js';
import { TradovateWsClient, type ITradovateClient } from './tradovate/ws-client.js';

const ROOT_DIR = process.cwd();
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT_DIR, 'data');
const TOKEN_FILE = path.join(DATA_DIR, '.token.json');
const SESSION_DIR = path.join(DATA_DIR, '.session');
const CREDENTIALS_FILE = path.join(DATA_DIR, '.credentials.json');
const analyticsStore = new AnalyticsStore(DATA_DIR);
const syncerStore = new SqliteSyncerStore(DATA_DIR);
const PORT = Number(process.env.PORT ?? 3847);
const CLIENT_PORT = Number(process.env.CLIENT_PORT ?? 5173);

const RISK_MAX_AMOUNT = 1_000_000;
const MAX_RATIO = 100;

const ALLOWED_ORIGINS = createAllowedOrigins([PORT, CLIENT_PORT]);

function isAllowedOrigin(origin: string | undefined, requireOrigin = false): boolean {
  return checkAllowedOrigin(ALLOWED_ORIGINS, origin, requireOrigin);
}

function saveUiConfig(cfg: PersistedUiConfig): void {
  persistUiConfig(DATA_DIR, cfg);
}

const uiConfig = loadUiConfig(DATA_DIR);

interface ClientEntry {
  token: SavedTokenFile;
  ws: TradovateWsClient;
  connected: boolean;
  lastError: string | null;
}

class CompositeTradovateClient extends EventEmitter implements ITradovateClient {
  private readonly onLeaderSync = (snapshot: SyncSnapshotData) => {
    if (!replayingSnapshot) this.emit('sync', snapshot);
  };
  private readonly onLeaderProps = (event: TradovatePropsEvent) => {
    this.emit('props', event);
  };
  private readonly onFollowerSync = (snapshot: SyncSnapshotData) => {
    if (!replayingSnapshot) this.emit('sync', snapshot);
  };
  private readonly onFollowerProps = (event: TradovatePropsEvent) => {
    this.emit('props', event);
  };

  constructor(
    private readonly leaderWs: TradovateWsClient,
    private readonly followerWs: TradovateWsClient,
  ) {
    super();
    this.leaderWs.on('sync', this.onLeaderSync);
    this.leaderWs.on('props', this.onLeaderProps);
    this.followerWs.on('sync', this.onFollowerSync);
    this.followerWs.on('props', this.onFollowerProps);
  }

  request<T = Record<string, unknown>>(endpoint: string, body?: unknown): Promise<T> {
    return this.followerWs.request<T>(endpoint, body);
  }

  async fetchContractSymbol(contractId: number): Promise<string | null> {
    const symbol = await this.followerWs.fetchContractSymbol(contractId);
    if (symbol) return symbol;
    return this.leaderWs.fetchContractSymbol(contractId);
  }

  close(): void {
    this.leaderWs.off('sync', this.onLeaderSync);
    this.leaderWs.off('props', this.onLeaderProps);
    this.followerWs.off('sync', this.onFollowerSync);
    this.followerWs.off('props', this.onFollowerProps);
  }
}

const clientsByKey = new Map<string, ClientEntry>();
const accountConnectionKey = new Map<number, string>();
const authConnectingKeys = new Set<string>();
let addingConnection = false;
let globalAuthError: string | null = null;
let activeSyncers: TradeSyncer[] = [];
let activeCompositeClients: CompositeTradovateClient[] = [];
let replayingSnapshot = false;
let broadcastTimer: NodeJS.Timeout | null = null;

function getSessionDirForKey(key: string): string {
  return resolveSessionDir(SESSION_DIR, key);
}

function readTokenStore(): SavedTokenFile[] {
  return loadTokenStore(TOKEN_FILE);
}

function writeTokenStore(connections: SavedTokenFile[]): void {
  persistTokenStore(DATA_DIR, TOKEN_FILE, connections);
}

function persistClientsToTokenFile(): void {
  writeTokenStore(Array.from(clientsByKey.values()).map((c) => c.token));
}

function readCredentialsStore() {
  return loadCredentialsStore(CREDENTIALS_FILE);
}

function writeCredentialsStore(store: ReturnType<typeof readCredentialsStore>): void {
  persistCredentialsStore(DATA_DIR, CREDENTIALS_FILE, store);
}

const savedCredentialsByKey: Record<string, SavedCredential> = readCredentialsStore();
const lastAutoRefreshByKey = new Map<string, number>();

const accountsMap = new Map<number, TradovateAccount>();
const cashBalancesMap = new Map<number, TradovateCashBalance>();
const positionsMap = new Map<number, TradovatePosition>();
const ordersMap = new Map<number, TradovateOrder>();
const orderVersionsMap = new Map<number, TradovateOrderVersion>();
const contractsMap = new Map<number, string>();
const autoLiqMap = new Map<number, TradovateAutoLiq>();
const permissionedAutoLiqMap = new Map<number, TradovateAutoLiq>();
const riskStatusMap = new Map<number, TradovateRiskStatus>();
const lockoutStatusMap = new Map<number, AccountLockoutStatus>();
const eventLogs: Array<{ time: string; message: string }> = [];

interface SyncAlert {
  id: string;
  time: string;
  level: 'warn' | 'error';
  title: string;
  message: string;
  accountName?: string;
}

const syncAlerts: SyncAlert[] = [];
let alertSeq = 0;

function pushAlert(
  level: 'warn' | 'error',
  title: string,
  message: string,
  accountName?: string,
): void {
  const time = new Date().toTimeString().slice(0, 8);
  const alert: SyncAlert = {
    id: `${Date.now()}-${++alertSeq}`,
    time,
    level,
    title,
    message,
    accountName,
  };
  syncAlerts.unshift(alert);
  if (syncAlerts.length > 20) syncAlerts.pop();
  if (wss.clients.size > 0) {
    const payload = JSON.stringify({ type: 'alert', data: alert });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }
  broadcastState();
}

let calendarCache: { fetchedAt: number; items: unknown[] } = { fetchedAt: 0, items: [] };

const wss = new WebSocketServer({ noServer: true });

function formatConnectionLabel(key: string): string {
  return key.replace(':unknown:', ':');
}

function pushLog(message: string): void {
  const time = new Date().toTimeString().slice(0, 8);
  eventLogs.unshift({ time, message });
  if (eventLogs.length > 80) eventLogs.pop();
}

function getActiveGroup(): SyncGroup {
  return (
    uiConfig.groups.find((g) => g.id === uiConfig.activeGroupId) ??
    uiConfig.groups[0]
  );
}

function reconcileGroupAccounts(accounts: TradovateAccount[]): void {
  if (accounts.length === 0) return;
  for (const group of uiConfig.groups) {
    if (!group.leaderAccountId || !accounts.some((a) => a.id === group.leaderAccountId)) {
      group.leaderAccountId = accounts[0].id;
    }
    for (const acc of accounts) {
      if (acc.id !== group.leaderAccountId && !group.followers[acc.id]) {
        group.followers[acc.id] = { enabled: true, ratio: 1 };
      }
    }
  }
  saveUiConfig(uiConfig);
}

function pruneExpiredIntradayLock(notify = false): boolean {
  const now = Date.now();
  if (
    uiConfig.risk.intradayLocked &&
    typeof uiConfig.risk.intradayLockedUntil === 'number' &&
    uiConfig.risk.intradayLockedUntil <= now
  ) {
    uiConfig.risk.intradayLocked = false;
    delete uiConfig.risk.intradayLockedUntil;
    pushLog('[risk] Intraday rule lock expired at 17:00 CT.');
    saveUiConfig(uiConfig);
    if (notify) {
      rebuildSyncers();
      broadcastState();
    }
    return true;
  }
  return false;
}

function isAccountLocked(accountId: number): boolean {
  if (uiConfig.risk.sessionLocked) return true;
  return Boolean(lockoutStatusMap.get(accountId)?.locked);
}

async function refreshAccountLockoutStatuses(): Promise<void> {
  if (accountsMap.size === 0 || clientsByKey.size === 0) return;
  const idsByKey = new Map<string, number[]>();
  for (const accountId of accountsMap.keys()) {
    const key = accountConnectionKey.get(accountId);
    if (!key) continue;
    const list = idsByKey.get(key) ?? [];
    list.push(accountId);
    idsByKey.set(key, list);
  }

  let updated = false;
  await Promise.all(
    Array.from(idsByKey.entries()).map(async ([key, accountIds]) => {
      const entry = clientsByKey.get(key);
      if (!entry?.token.accessToken || !entry.token.restBaseUrl || accountIds.length === 0) return;
      try {
        const res = await fetch(`${entry.token.restBaseUrl}/user/accountlockoutstatus`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${entry.token.accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ accountIds }),
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          statuses?: Array<{
            accountId?: number;
            locked?: boolean;
            endTime?: string | null;
            expirationTime?: string | null;
            lockedUntil?: string | null;
          }>;
        };
        if (!Array.isArray(data.statuses)) return;
        for (const s of data.statuses) {
          if (typeof s.accountId === 'number') {
            const nextLocked = Boolean(s.locked);
            const nextExpiration = s.endTime ?? s.expirationTime ?? s.lockedUntil ?? null;
            const prev = lockoutStatusMap.get(s.accountId);
            if (!prev || prev.locked !== nextLocked || prev.expirationTime !== nextExpiration) {
              lockoutStatusMap.set(s.accountId, {
                locked: nextLocked,
                expirationTime: nextExpiration,
              });
              updated = true;
            }
          }
        }
      } catch (err) {
        console.warn('[lockout] Failed to refresh lockout status:', err instanceof Error ? err.message : String(err));
      }
    }),
  );

  if (updated) {
    rebuildSyncers();
    broadcastState();
  }
}

function buildCurrentSnapshot(): SyncSnapshotData {
  return {
    contracts: Array.from(contractsMap.entries()).map(([id, name]) => ({ id, name })),
    accounts: Array.from(accountsMap.values()),
    orders: Array.from(ordersMap.values()),
    orderVersions: Array.from(orderVersionsMap.values()),
    positions: Array.from(positionsMap.values()),
    cashBalances: Array.from(cashBalancesMap.values()),
    userAccountAutoLiqs: Array.from(autoLiqMap.values()),
    accountRiskStatuses: Array.from(riskStatusMap.values()),
  };
}

function rebuildSyncers(): void {
  for (const s of activeSyncers) s.stop();
  activeSyncers = [];
  for (const c of activeCompositeClients) c.close();
  activeCompositeClients = [];
  if (uiConfig.risk.sessionLocked) return;

  const group = getActiveGroup();
  const leader = group.leaderAccountId ? accountsMap.get(group.leaderAccountId) : undefined;
  if (!leader || isAccountLocked(leader.id)) return;
  const leaderKey = accountConnectionKey.get(leader.id);
  const leaderEntry = leaderKey ? clientsByKey.get(leaderKey) : undefined;
  if (!leaderEntry) return;

  const clientsToReplay = new Set<ITradovateClient>();

  for (const [followerIdStr, settings] of Object.entries(group.followers)) {
    const followerId = Number(followerIdStr);
    if (!settings.enabled || followerId === leader.id || isAccountLocked(followerId)) continue;
    const follower = accountsMap.get(followerId);
    if (!follower) continue;
    const followerKey = accountConnectionKey.get(followerId);
    const followerEntry = followerKey ? clientsByKey.get(followerKey) : undefined;
    if (!followerEntry) continue;

    let pairClient: ITradovateClient;
    if (leaderEntry.ws === followerEntry.ws) {
      pairClient = followerEntry.ws;
      if (followerEntry.connected) clientsToReplay.add(followerEntry.ws);
    } else {
      const composite = new CompositeTradovateClient(leaderEntry.ws, followerEntry.ws);
      activeCompositeClients.push(composite);
      pairClient = composite;
      if (leaderEntry.connected || followerEntry.connected) clientsToReplay.add(composite);
    }

    activeSyncers.push(
      new TradeSyncer(pairClient, {
        masterAccountId: leader.id,
        masterAccountName: leader.name,
        followerAccountId: follower.id,
        followerAccountName: follower.name,
        ratio: settings.ratio,
        failsafe: uiConfig.failsafe,
        persistence: syncerStore,
        onEvent: (ev) => {
          pushLog(`[sync:${ev.level}] ${ev.message}`);
          const title =
            ev.code === 'order_skipped_qty'
              ? `Order Skipped · ${ev.followerAccountName}`
              : ev.code === 'order_skipped_orphan'
                ? `Orphan TP/SL Skipped · ${ev.followerAccountName}`
                : ev.code === 'order_uncertain'
                  ? `Uncertain Order · ${ev.followerAccountName}`
                  : `TradeSync Error · ${ev.followerAccountName}`;
          pushAlert(ev.level, title, ev.message, ev.followerAccountName);
        },
      }),
    );
  }

  if (activeSyncers.length > 0 && clientsToReplay.size > 0) {
    const snapshot = buildCurrentSnapshot();
    replayingSnapshot = true;
    try {
      for (const client of clientsToReplay) {
        client.emit('sync', snapshot);
      }
    } finally {
      replayingSnapshot = false;
    }
  }
}

function buildStatePayload() {
  pruneExpiredIntradayLock(false);
  const accounts = Array.from(accountsMap.values());
  const orders = Array.from(ordersMap.values())
    .sort((a, b) => b.id - a.id)
    .slice(0, 120)
    .map((o) => {
      const ov = orderVersionsMap.get(o.id);
      return {
        ...o,
        orderType: ov?.orderType ?? o.orderType ?? 'Market',
        orderQty: ov?.orderQty ?? o.orderQty ?? 0,
        price: ov?.price ?? o.price,
        stopPrice: ov?.stopPrice ?? o.stopPrice,
        contractName: contractsMap.get(o.contractId) ?? `#${o.contractId}`,
      };
    });

  const positions = Array.from(positionsMap.values())
    .filter((p) => p.netPos !== 0)
    .map((p) => ({
      ...p,
      contractName: contractsMap.get(p.contractId) ?? `#${p.contractId}`,
    }));

  const connections = Array.from(clientsByKey.entries()).map(([key, entry]) => ({
    key,
    username: entry.token.username ?? null,
    env: entry.token.env,
    wsUrl: entry.token.wsUrl,
    wsConnected: entry.connected,
    authConnecting: authConnectingKeys.has(key),
    hasSavedCredentials: Boolean(savedCredentialsByKey[key]?.username && savedCredentialsByKey[key]?.password),
    expirationTime: entry.token.expirationTime ?? null,
    lastError: entry.lastError,
    accountIds: Array.from(accountConnectionKey.entries())
      .filter(([, ownerKey]) => ownerKey === key)
      .map(([accountId]) => accountId),
  }));

  const entries = Array.from(clientsByKey.values());
  const primary = entries.find((e) => e.connected) ?? entries[0] ?? null;

  return {
    connection: {
      hasToken: entries.length > 0,
      wsConnected: entries.some((e) => e.connected),
      authConnecting: addingConnection || authConnectingKeys.size > 0,
      env: primary?.token.env ?? null,
      wsUrl: primary?.token.wsUrl ?? null,
      restBaseUrl: primary?.token.restBaseUrl ?? null,
      username: primary?.token.username ?? null,
      userId: primary?.token.userId ?? null,
      expirationTime: primary?.token.expirationTime ?? null,
      lastError: globalAuthError ?? entries.find((e) => e.lastError)?.lastError ?? null,
    },
    connections,
    accounts: accounts.map((a) => ({
      ...a,
      nickname: uiConfig.nicknames[a.id] ?? '',
      cashBalance: cashBalancesMap.get(a.id)?.amount ?? 0,
      realizedPnL: cashBalancesMap.get(a.id)?.realizedPnL ?? 0,
      autoLiq: (() => {
        const base = autoLiqMap.get(a.id);
        const perm = permissionedAutoLiqMap.get(a.id);
        if (!base && !perm) return null;
        return { ...base, ...perm };
      })(),
      riskStatus: riskStatusMap.get(a.id) ?? null,
      lockout: lockoutStatusMap.get(a.id) ?? null,
    })),
    positions,
    orders,
    groups: uiConfig.groups,
    activeGroupId: uiConfig.activeGroupId,
    failsafe: uiConfig.failsafe,
    risk: uiConfig.risk,
    logs: eventLogs.slice(0, 40),
    alerts: syncAlerts,
  };
}

function broadcastStateNow(): void {
  if (broadcastTimer) {
    clearTimeout(broadcastTimer);
    broadcastTimer = null;
  }
  if (wss.clients.size === 0) return;
  const payload = JSON.stringify({ type: 'state', data: buildStatePayload() });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

function broadcastState(): void {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    broadcastStateNow();
  }, 50);
}

function isOrderCommandSuccess(res: { failureReason?: string; failureText?: string } | undefined): boolean {
  return (!res?.failureReason || res.failureReason === 'Success') && !res?.failureText;
}

async function postTradovateAutoLiq(
  accountId: number,
  patch: Record<string, unknown>,
): Promise<{
  errorText?: string;
  userAccountAutoLiq?: TradovateAutoLiq;
  permissionedAccountAutoLiq?: TradovateAutoLiq;
}> {
  const key = accountConnectionKey.get(accountId);
  const entry = key ? clientsByKey.get(key) : undefined;
  if (!entry?.token.accessToken || !entry.token.restBaseUrl) {
    throw new HttpError(400, `Account ${accountId} is not connected to Tradovate`);
  }
  const tvRes = await fetch(`${entry.token.restBaseUrl}/userAccountAutoLiq/updateuserautoliq`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${entry.token.accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ accountId, ...patch }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  let tvData: {
    errorText?: string;
    userAccountAutoLiq?: TradovateAutoLiq;
    permissionedAccountAutoLiq?: TradovateAutoLiq;
  } = {};
  try {
    tvData = (await tvRes.json()) as typeof tvData;
  } catch {
  }
  if (!tvRes.ok || tvData.errorText) {
    throw new HttpError(
      400,
      tvData.errorText || `Tradovate rejected AutoLiq update for account ${accountId} (HTTP ${tvRes.status})`,
    );
  }
  return tvData;
}

async function flattenPositions(positions: TradovatePosition[]): Promise<{ succeeded: number; failed: number }> {
  if (positions.length === 0) {
    return { succeeded: 0, failed: 0 };
  }
  const results = await Promise.allSettled(
    positions.map((pos) => {
      const key = accountConnectionKey.get(pos.accountId);
      const entry = key ? clientsByKey.get(key) : undefined;
      if (!entry || !entry.connected) {
        return Promise.reject(new Error(`Account ${pos.accountId} is not connected`));
      }
      return entry.ws.request<{ failureReason?: string; failureText?: string }>('order/liquidateposition', {
        accountId: pos.accountId,
        contractId: pos.contractId,
        admin: false,
        isAutomated: true,
      });
    }),
  );
  let succeeded = 0;
  let failed = 0;
  for (const r of results) {
    if (r.status === 'fulfilled' && isOrderCommandSuccess(r.value)) {
      succeeded++;
    } else {
      failed++;
    }
  }
  return { succeeded, failed };
}

async function enforceRiskLimits(): Promise<void> {
  if (uiConfig.risk.sessionLocked) return;
  const group = getActiveGroup();
  const leaderId = group.leaderAccountId ?? Array.from(accountsMap.keys())[0];
  if (!leaderId) return;

  const cb = cashBalancesMap.get(leaderId);
  if (!cb || typeof cb.realizedPnL !== 'number') return;
  const realizedPnL = cb.realizedPnL;

  let lockReason: string | null = null;
  if (uiConfig.risk.dllEnabled && uiConfig.risk.dllLimit > 0 && realizedPnL <= -uiConfig.risk.dllLimit) {
    lockReason = `Daily Loss Limit ($${uiConfig.risk.dllLimit}) reached (PnL: $${realizedPnL.toFixed(2)})`;
  } else if (uiConfig.risk.dptEnabled && uiConfig.risk.dptTarget > 0 && realizedPnL >= uiConfig.risk.dptTarget) {
    lockReason = `Daily Profit Target ($${uiConfig.risk.dptTarget}) reached (PnL: $${realizedPnL.toFixed(2)})`;
  }
  if (!lockReason) return;

  uiConfig.risk.sessionLocked = true;
  uiConfig.risk.lockReason = lockReason;
  saveUiConfig(uiConfig);
  rebuildSyncers();
  pushLog(`[risk] AUTO-LOCK: ${lockReason}. Flattening open positions...`);
  broadcastState();

  const openPos = Array.from(positionsMap.values()).filter((p) => p.netPos !== 0);
  if (openPos.length > 0) {
    const { succeeded, failed } = await flattenPositions(openPos);
    pushLog(`[risk] Auto-flatten complete: ${succeeded} succeeded, ${failed} failed.`);
    broadcastState();
  }
}

function ingestSnapshot(connectionKey: string, snapshot: SyncSnapshotData): void {
  for (const c of snapshot.contracts ?? []) {
    if (c.id && c.name) contractsMap.set(c.id, c.name);
  }
  for (const a of snapshot.accounts ?? []) {
    if (a.id) {
      accountsMap.set(a.id, a);
      accountConnectionKey.set(a.id, connectionKey);
    }
  }
  for (const cb of snapshot.cashBalances ?? []) {
    if (cb.accountId) cashBalancesMap.set(cb.accountId, cb);
  }
  for (const p of snapshot.positions ?? []) {
    if (p.id) positionsMap.set(p.id, p);
  }
  for (const ov of snapshot.orderVersions ?? []) {
    if (ov.orderId) orderVersionsMap.set(ov.orderId, ov);
  }
  for (const o of snapshot.orders ?? []) {
    if (o.id) ordersMap.set(o.id, o);
  }
  for (const al of snapshot.userAccountAutoLiqs ?? []) {
    const accountId = al.accountId ?? al.id;
    if (accountId) autoLiqMap.set(accountId, al);
  }
  for (const pal of snapshot.permissionedAccountAutoLiqs ?? []) {
    const accountId = pal.accountId ?? pal.id;
    if (accountId) permissionedAutoLiqMap.set(accountId, pal);
  }
  for (const rs of snapshot.accountRiskStatuses ?? []) {
    const accountId = rs.accountId ?? rs.id;
    if (accountId) riskStatusMap.set(accountId, rs);
  }

  if (snapshot.products?.length) {
    analyticsStore.ingestProducts(snapshot.products);
  }
  if (snapshot.fillFees?.length) {
    analyticsStore.ingestFillFees(snapshot.fillFees);
  }
  if (snapshot.fills?.length) {
    analyticsStore.ingestFills(snapshot.fills, { ordersMap, contractsMap });
  }
  if (snapshot.fillPairs?.length) {
    analyticsStore.ingestFillPairs(snapshot.fillPairs, {
      positionsMap,
      accountsMap,
      accountNicknames: uiConfig.nicknames,
      contractsMap,
    });
  }
  for (const cb of snapshot.cashBalances ?? []) {
    if (cb.accountId) {
      analyticsStore.ingestCashBalance(cb, {
        accountsMap,
        accountNicknames: uiConfig.nicknames,
      });
    }
  }

  reconcileGroupAccounts(Array.from(accountsMap.values()));
  const openPositions = Array.from(positionsMap.values()).filter((p) => (p.netPos ?? 0) !== 0).length;
  const workingOrders = Array.from(ordersMap.values()).filter(
    (o) =>
      o.ordStatus === 'Working' ||
      o.ordStatus === 'PendingNew' ||
      o.ordStatus === 'PendingReplace' ||
      o.ordStatus === 'Suspended',
  ).length;
  pushLog(
    `[ws] Synced (${formatConnectionLabel(connectionKey)}): ${accountsMap.size} accounts, ${openPositions} open positions, ${workingOrders} working orders`,
  );
  broadcastState();
  void refreshAccountLockoutStatuses();
}

function handleProps(connectionKey: string, event: TradovatePropsEvent): void {
  const isDeleted = event.eventType === 'Deleted';
  let checkRisk = false;

  switch (event.entityType) {
    case 'cashBalance': {
      const e = event.entity;
      if (isDeleted) {
        cashBalancesMap.delete(e.accountId);
      } else {
        const prev = cashBalancesMap.get(e.accountId);
        const merged: TradovateCashBalance = { ...prev, ...e };
        cashBalancesMap.set(e.accountId, merged);
        analyticsStore.ingestCashBalance(merged, {
          accountsMap,
          accountNicknames: uiConfig.nicknames,
        });
        checkRisk = true;
      }
      break;
    }
    case 'fillFee': {
      if (!isDeleted) analyticsStore.ingestFillFees([event.entity]);
      break;
    }
    case 'fill': {
      if (!isDeleted) analyticsStore.ingestFills([event.entity], { ordersMap, contractsMap });
      break;
    }
    case 'fillPair': {
      if (!isDeleted) {
        analyticsStore.ingestFillPairs([event.entity], {
          positionsMap,
          accountsMap,
          accountNicknames: uiConfig.nicknames,
          contractsMap,
        });
      }
      break;
    }
    case 'position': {
      const e = event.entity;
      if (typeof e.id === 'number') {
        if (isDeleted) {
          positionsMap.delete(e.id);
        } else {
          const prev = positionsMap.get(e.id);
          const merged: TradovatePosition = {
            accountId: e.accountId ?? prev?.accountId ?? 0,
            contractId: e.contractId ?? prev?.contractId ?? 0,
            netPos: e.netPos ?? prev?.netPos ?? 0,
            ...prev,
            ...e,
            id: e.id,
          };
          positionsMap.set(e.id, merged);
        }
      }
      break;
    }
    case 'order': {
      const e = event.entity;
      if (isDeleted) {
        ordersMap.delete(e.id);
      } else {
        const prev = ordersMap.get(e.id);
        const merged: TradovateOrder = {
          accountId: e.accountId ?? prev?.accountId ?? 0,
          contractId: e.contractId ?? prev?.contractId ?? 0,
          action: e.action ?? prev?.action ?? 'Buy',
          ordStatus: e.ordStatus ?? prev?.ordStatus ?? 'Unknown',
          ...prev,
          ...e,
          id: e.id,
        };
        ordersMap.set(e.id, merged);
      }
      break;
    }
    case 'orderVersion': {
      const e = event.entity;
      if (isDeleted) {
        orderVersionsMap.delete(e.orderId);
      } else {
        const prev = orderVersionsMap.get(e.orderId);
        const merged: TradovateOrderVersion = {
          id: e.id ?? prev?.id ?? 0,
          ...prev,
          ...e,
        };
        orderVersionsMap.set(e.orderId, merged);
      }
      break;
    }
    case 'accountRiskStatus': {
      const e = event.entity;
      const accountId = typeof e.accountId === 'number' ? e.accountId : typeof e.id === 'number' ? e.id : null;
      if (accountId !== null) {
        if (isDeleted) {
          riskStatusMap.delete(accountId);
        } else {
          const prev = riskStatusMap.get(accountId);
          riskStatusMap.set(accountId, { ...prev, ...e });
        }
      }
      break;
    }
    case 'userAccountAutoLiq': {
      const e = event.entity;
      const accountId = typeof e.accountId === 'number' ? e.accountId : typeof e.id === 'number' ? e.id : null;
      if (accountId !== null) {
        if (isDeleted) {
          autoLiqMap.delete(accountId);
        } else {
          const prev = autoLiqMap.get(accountId);
          autoLiqMap.set(accountId, { ...prev, ...e });
        }
      }
      break;
    }
    case 'permissionedAccountAutoLiq': {
      const e = event.entity;
      const accountId = typeof e.accountId === 'number' ? e.accountId : typeof e.id === 'number' ? e.id : null;
      if (accountId !== null) {
        if (isDeleted) {
          permissionedAutoLiqMap.delete(accountId);
        } else {
          const prev = permissionedAutoLiqMap.get(accountId);
          permissionedAutoLiqMap.set(accountId, { ...prev, ...e });
        }
      }
      break;
    }
    case 'contract': {
      const e = event.entity;
      if (isDeleted) {
        contractsMap.delete(e.id);
      } else if (typeof e.name === 'string') {
        contractsMap.set(e.id, e.name);
      }
      break;
    }
    case 'account': {
      const e = event.entity;
      if (isDeleted) {
        accountsMap.delete(e.id);
        accountConnectionKey.delete(e.id);
      } else {
        const prev = accountsMap.get(e.id);
        const merged: TradovateAccount = {
          name: e.name ?? prev?.name ?? '',
          userId: e.userId ?? prev?.userId ?? 0,
          ...prev,
          ...e,
          id: e.id,
        };
        accountsMap.set(e.id, merged);
        accountConnectionKey.set(e.id, connectionKey);
      }
      break;
    }
    case 'executionReport':
      break;
    default: {
      const _exhaustive: never = event;
      void _exhaustive;
    }
  }

  if (checkRisk) {
    void enforceRiskLimits();
  }
  broadcastState();
}

function buildSavedTokenFromReport(
  report: Awaited<ReturnType<typeof validateTradovateToken>>,
): SavedTokenFile {
  return {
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
}

function createClientEntry(key: string, tokenFile: SavedTokenFile, initialError: string | null = null): ClientEntry {
  const existing = clientsByKey.get(key);
  if (existing) {
    existing.ws.close();
  }

  for (const acc of tokenFile.accounts ?? []) {
    if (acc.id) accountConnectionKey.set(acc.id, key);
  }

  const ws = new TradovateWsClient({
    restBaseUrl: tokenFile.restBaseUrl,
    wsUrl: tokenFile.wsUrl,
    accessToken: tokenFile.accessToken,
    expirationTime: tokenFile.expirationTime,
    userId: tokenFile.userId,
    onTokenRenewed: (nextToken, nextExpiration) => {
      const current = clientsByKey.get(key);
      if (current) {
        current.token.accessToken = nextToken;
        current.token.expirationTime = nextExpiration;
        persistClientsToTokenFile();
        pushLog(`[auth] Renewed Tradovate access token (${formatConnectionLabel(key)}).`);
        broadcastState();
      }
    },
  });

  const entry: ClientEntry = {
    token: tokenFile,
    ws,
    connected: false,
    lastError: initialError,
  };

  ws.on('sync', (snapshot: SyncSnapshotData) => {
    if (replayingSnapshot) return;
    entry.connected = true;
    entry.lastError = null;
    ingestSnapshot(key, snapshot);
  });

  ws.on('props', (event: TradovatePropsEvent) => handleProps(key, event));

  ws.on('authExpired', () => {
    entry.connected = false;
    entry.lastError = 'Access token expired. Click Refresh to reconnect.';
    pushLog(`[auth] Token expired (${formatConnectionLabel(key)}) — WebSocket paused.`);
    const creds = savedCredentialsByKey[key];
    const hasCreds = Boolean(creds?.username && creds?.password);
    pushAlert(
      hasCreds ? 'warn' : 'error',
      `Tradovate Session Expired (${formatConnectionLabel(key)})`,
      hasCreds
        ? 'WebSocket paused. Attempting automatic re-login with saved credentials.'
        : 'WebSocket paused. Open Connections and sign in again to resume copying.',
    );
    broadcastState();

    const lastAttempt = lastAutoRefreshByKey.get(key) ?? 0;
    if (hasCreds && Date.now() - lastAttempt > 120_000) {
      lastAutoRefreshByKey.set(key, Date.now());
      pushLog(`[auth] Auto-refreshing expired session (${formatConnectionLabel(key)}) using saved credentials...`);
      void connectRefreshSession(key);
    }
  });

  clientsByKey.set(key, entry);
  return entry;
}

async function connectTokenEntry(key: string, tokenFile: SavedTokenFile): Promise<void> {
  const entry = createClientEntry(key, tokenFile);
  rebuildSyncers();
  await entry.ws.connect();
}

async function movePendingSessionDir(pendingDir: string, key: string): Promise<void> {
  const targetDir = getSessionDirForKey(key);
  if (pendingDir === targetDir || !fs.existsSync(pendingDir)) return;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
      }
      fs.renameSync(pendingDir, targetDir);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  try {
    fs.cpSync(pendingDir, targetDir, { recursive: true, force: true });
    fs.rmSync(pendingDir, { recursive: true, force: true });
  } catch {
  }
}

async function connectAddSession(): Promise<void> {
  if (addingConnection) return;
  addingConnection = true;
  globalAuthError = null;
  pushLog('[auth] Opening browser login to add Tradovate connection...');
  broadcastState();

  const pendingDir = path.join(SESSION_DIR, `pending-${Date.now()}`);
  try {
    const captured = await captureTokenWithPlaywright({ sessionDir: pendingDir, fresh: true });
    const report = await validateTradovateToken(captured.env, captured.accessToken, {
      restBaseUrl: captured.restBaseUrl,
      wsUrl: captured.wsUrl,
    });
    const tokenFile = buildSavedTokenFromReport(report);
    const key = getConnectionKey(tokenFile);
    await movePendingSessionDir(pendingDir, key);
    await connectTokenEntry(key, tokenFile);
    persistClientsToTokenFile();
    pushLog(`[auth] Connected ${formatConnectionLabel(key)}.`);
  } catch (err) {
    globalAuthError = err instanceof Error ? err.message : String(err);
    pushLog(`[auth] Connection error: ${globalAuthError}`);
    try {
      if (fs.existsSync(pendingDir)) {
        fs.rmSync(pendingDir, { recursive: true, force: true });
      }
    } catch {
    }
  } finally {
    addingConnection = false;
    broadcastState();
  }
}

async function connectRefreshSession(connectionKey?: string, forceBrowser = false): Promise<void> {
  const targetKey = connectionKey ?? clientsByKey.keys().next().value;
  if (!targetKey) {
    await connectAddSession();
    return;
  }
  if (authConnectingKeys.has(targetKey)) return;
  authConnectingKeys.add(targetKey);
  globalAuthError = null;
  const existingEntry = clientsByKey.get(targetKey);
  if (existingEntry) existingEntry.lastError = null;
  broadcastState();

  try {
    let tokenFile: SavedTokenFile | null = null;
    if (existingEntry && !forceBrowser) {
      try {
        const report = await validateTradovateToken(existingEntry.token.env, existingEntry.token.accessToken, {
          restBaseUrl: existingEntry.token.restBaseUrl,
          wsUrl: existingEntry.token.wsUrl,
        });
        tokenFile = buildSavedTokenFromReport(report);
      } catch (err) {
        console.warn('[auth] Existing token validation failed; falling back to browser login:', err instanceof Error ? err.message : String(err));
      }
    }

    if (!tokenFile) {
      pushLog(`[auth] Opening browser login to refresh ${formatConnectionLabel(targetKey)}...`);
      broadcastState();
      const captured = await captureTokenWithPlaywright({
        sessionDir: getSessionDirForKey(targetKey),
        credentials: savedCredentialsByKey[targetKey] ?? null,
        preferredEnv: existingEntry?.token.env ?? null,
      });
      const report = await validateTradovateToken(captured.env, captured.accessToken, {
        restBaseUrl: captured.restBaseUrl,
        wsUrl: captured.wsUrl,
      });
      tokenFile = buildSavedTokenFromReport(report);
    }

    const nextKey = getConnectionKey(tokenFile);
    if (nextKey !== targetKey && existingEntry) {
      existingEntry.ws.close();
      clientsByKey.delete(targetKey);
    }
    await connectTokenEntry(nextKey, tokenFile);
    persistClientsToTokenFile();
    pushLog(`[auth] Refreshed ${formatConnectionLabel(nextKey)}.`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const current = clientsByKey.get(targetKey);
    if (current) {
      current.lastError = msg;
    } else {
      globalAuthError = msg;
    }
    pushLog(`[auth] Refresh error (${formatConnectionLabel(targetKey)}): ${msg}`);
  } finally {
    authConnectingKeys.delete(targetKey);
    broadcastState();
  }
}

async function initializeSession(interactiveIfNeeded: boolean): Promise<void> {
  const savedList = readTokenStore();
  if (savedList.length === 0) {
    if (!interactiveIfNeeded) {
      pushLog('[auth] No .token.json found. Use Connections -> Add Connection.');
      return;
    }
    await connectAddSession();
    return;
  }

  for (const existing of savedList) {
    const existingKey = getConnectionKey(existing);
    authConnectingKeys.add(existingKey);
    broadcastState();
    let shouldAutoLogin = false;
    try {
      const report = await validateTradovateToken(existing.env, existing.accessToken, {
        restBaseUrl: existing.restBaseUrl,
        wsUrl: existing.wsUrl,
      });
      const tokenFile = buildSavedTokenFromReport(report);
      const nextKey = getConnectionKey(tokenFile);
      await connectTokenEntry(nextKey, tokenFile);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      createClientEntry(existingKey, existing, msg);
      pushLog(`[auth] Saved token invalid (${formatConnectionLabel(existingKey)}): ${msg}`);
      const creds = savedCredentialsByKey[existingKey];
      if (creds?.username && creds?.password) {
        shouldAutoLogin = true;
      }
    } finally {
      authConnectingKeys.delete(existingKey);
    }
    if (shouldAutoLogin) {
      lastAutoRefreshByKey.set(existingKey, Date.now());
      pushLog(`[auth] Auto-logging in (${formatConnectionLabel(existingKey)}) with saved credentials...`);
      void connectRefreshSession(existingKey);
    }
  }

  persistClientsToTokenFile();
  broadcastState();
}

const server = http.createServer(async (req, res) => {
  try {
    if (!isAllowedFetchSite(req.headers['sec-fetch-site'])) {
      return sendJson(res, 403, { error: 'Forbidden cross-site request' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && !isAllowedOrigin(req.headers.origin)) {
      return sendJson(res, 403, { error: 'Forbidden origin' });
    }

    let pathname: string;
    let requestUrl: URL;
    try {
      requestUrl = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
      pathname = requestUrl.pathname;
    } catch {
      return sendJson(res, 400, { error: 'Invalid request URL' });
    }

    if (req.method === 'POST' && pathname === '/api/alerts/dismiss') {
      const body = await readJsonBody<{ id?: string }>(req);
      if (body.id) {
        const idx = syncAlerts.findIndex((a) => a.id === body.id);
        if (idx !== -1) syncAlerts.splice(idx, 1);
      } else {
        syncAlerts.length = 0;
      }
      broadcastStateNow();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'GET' && pathname === '/api/accounts/limits') {
      const accountId = Number(requestUrl.searchParams.get('accountId'));
      if (!isValidAccountId(accountId)) {
        throw new HttpError(400, 'Valid accountId is required');
      }
      const key = accountConnectionKey.get(accountId);
      const entry = key ? clientsByKey.get(key) : undefined;
      if (!entry?.token.accessToken || !entry.token.restBaseUrl) {
        throw new HttpError(400, `Account ${accountId} is not connected to Tradovate`);
      }

      const fetchLimitJson = async <T,>(endpoint: string): Promise<T | null> => {
        try {
          const r = await fetch(`${entry.token.restBaseUrl}${endpoint}`, {
            headers: {
              Authorization: `Bearer ${entry.token.accessToken}`,
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          });
          if (!r.ok) return null;
          return (await r.json()) as T;
        } catch {
          return null;
        }
      };

      const rawLimits = await fetchLimitJson<
        Array<{
          id?: number;
          active?: boolean;
          totalBy?: string;
          longLimit?: number | null;
          shortLimit?: number | null;
          exposedLimit?: number | null;
        }>
      >(`/userAccountPositionLimit/deps?masterid=${accountId}`);

      const limits = await Promise.all(
        (Array.isArray(rawLimits) ? rawLimits : []).map(async (lim) => {
          let maxOpeningOrderQty: number | null = null;
          let maxClosingOrderQty: number | null = null;
          if (typeof lim.id === 'number') {
            const params = await fetchLimitJson<
              Array<{ maxOpeningOrderQty?: number | null; maxClosingOrderQty?: number | null }>
            >(`/userAccountRiskParameter/deps?masterid=${lim.id}`);
            if (Array.isArray(params)) {
              for (const p of params) {
                if (typeof p.maxOpeningOrderQty === 'number') {
                  maxOpeningOrderQty =
                    maxOpeningOrderQty === null
                      ? p.maxOpeningOrderQty
                      : Math.min(maxOpeningOrderQty, p.maxOpeningOrderQty);
                }
                if (typeof p.maxClosingOrderQty === 'number') {
                  maxClosingOrderQty =
                    maxClosingOrderQty === null
                      ? p.maxClosingOrderQty
                      : Math.min(maxClosingOrderQty, p.maxClosingOrderQty);
                }
              }
            }
          }
          return {
            active: Boolean(lim.active),
            totalBy: lim.totalBy,
            longLimit: typeof lim.longLimit === 'number' ? lim.longLimit : null,
            shortLimit: typeof lim.shortLimit === 'number' ? lim.shortLimit : null,
            exposedLimit: typeof lim.exposedLimit === 'number' ? lim.exposedLimit : null,
            maxOpeningOrderQty,
            maxClosingOrderQty,
          };
        }),
      );

      return sendJson(res, 200, { accountId, limits });
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/auth/connect') {
      const body = await readJsonBody<{ mode?: 'add' | 'refresh'; connectionKey?: string; forceBrowser?: boolean }>(req);
      if (body.mode !== undefined && body.mode !== 'add' && body.mode !== 'refresh') {
        throw new HttpError(400, 'Invalid mode (expected add or refresh)');
      }
      if (body.connectionKey !== undefined && typeof body.connectionKey !== 'string') {
        throw new HttpError(400, 'Invalid connectionKey');
      }
      const mode = body.mode ?? (clientsByKey.size === 0 ? 'add' : 'refresh');
      if (mode === 'add') {
        void connectAddSession();
      } else {
        if (body.connectionKey && !clientsByKey.has(body.connectionKey)) {
          throw new HttpError(404, 'Connection not found');
        }
        void connectRefreshSession(body.connectionKey, Boolean(body.forceBrowser));
      }
      return sendJson(res, 202, { started: true });
    }

    if (req.method === 'POST' && pathname === '/api/auth/refresh-all') {
      void (async () => {
        for (const key of Array.from(clientsByKey.keys())) {
          await connectRefreshSession(key);
        }
      })();
      return sendJson(res, 202, { started: true });
    }

    if (req.method === 'GET' && pathname === '/api/auth/credentials') {
      const connectionKey = requestUrl.searchParams.get('connectionKey') ?? '';
      if (!connectionKey) {
        throw new HttpError(400, 'connectionKey is required');
      }
      if (!clientsByKey.has(connectionKey)) {
        throw new HttpError(404, 'Connection not found');
      }
      const saved = savedCredentialsByKey[connectionKey];
      return sendJson(res, 200, {
        username: saved?.username ?? '',
        password: saved?.password ?? '',
      });
    }

    if (req.method === 'POST' && pathname === '/api/auth/credentials') {
      const body = await readJsonBody<{
        connectionKey?: string;
        username?: string;
        password?: string;
        clear?: boolean;
      }>(req);
      if (typeof body.connectionKey !== 'string' || !body.connectionKey) {
        throw new HttpError(400, 'connectionKey is required');
      }
      if (!clientsByKey.has(body.connectionKey)) {
        throw new HttpError(404, 'Connection not found');
      }
      if (body.clear) {
        delete savedCredentialsByKey[body.connectionKey];
        writeCredentialsStore(savedCredentialsByKey);
        pushLog(`[auth] Cleared auto-login credentials for ${formatConnectionLabel(body.connectionKey)}.`);
      } else {
        const username = String(body.username ?? '').trim();
        const password = String(body.password ?? '');
        if (!username || !password) {
          throw new HttpError(400, 'Username and password are required');
        }
        savedCredentialsByKey[body.connectionKey] = { username, password };
        writeCredentialsStore(savedCredentialsByKey);
        pushLog(`[auth] Saved local auto-login credentials for ${formatConnectionLabel(body.connectionKey)}.`);
      }
      const entry = clientsByKey.get(body.connectionKey);
      if (entry && entry.lastError && /auto-login failed|saved credentials|saved username or password/i.test(entry.lastError)) {
        entry.lastError = null;
      }
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/auth/remove') {
      const body = await readJsonBody<{ connectionKey?: string }>(req);
      if (typeof body.connectionKey !== 'string' || !body.connectionKey) {
        throw new HttpError(400, 'connectionKey is required');
      }
      const entry = clientsByKey.get(body.connectionKey);
      if (!entry) {
        throw new HttpError(404, 'Connection not found');
      }

      entry.ws.close();
      clientsByKey.delete(body.connectionKey);
      authConnectingKeys.delete(body.connectionKey);
      if (savedCredentialsByKey[body.connectionKey]) {
        delete savedCredentialsByKey[body.connectionKey];
        writeCredentialsStore(savedCredentialsByKey);
      }

      const removedAccountIds = new Set<number>();
      for (const [accountId, ownerKey] of accountConnectionKey.entries()) {
        if (ownerKey === body.connectionKey) {
          removedAccountIds.add(accountId);
        }
      }

      for (const accountId of removedAccountIds) {
        accountConnectionKey.delete(accountId);
        accountsMap.delete(accountId);
        cashBalancesMap.delete(accountId);
        autoLiqMap.delete(accountId);
        riskStatusMap.delete(accountId);
        lockoutStatusMap.delete(accountId);
      }

      for (const [posId, pos] of positionsMap.entries()) {
        if (removedAccountIds.has(pos.accountId)) positionsMap.delete(posId);
      }
      for (const [orderId, ord] of ordersMap.entries()) {
        if (removedAccountIds.has(ord.accountId)) {
          ordersMap.delete(orderId);
          orderVersionsMap.delete(orderId);
        }
      }

      const remainingAccounts = Array.from(accountsMap.values());
      for (const group of uiConfig.groups) {
        for (const accountId of removedAccountIds) {
          delete group.followers[accountId];
        }
        if (group.leaderAccountId && removedAccountIds.has(group.leaderAccountId)) {
          group.leaderAccountId = remainingAccounts[0]?.id ?? null;
        }
      }

      saveUiConfig(uiConfig);
      persistClientsToTokenFile();
      const sessionDir = getSessionDirForKey(body.connectionKey);
      try {
        if (fs.existsSync(sessionDir)) {
          fs.rmSync(sessionDir, { recursive: true, force: true });
        }
      } catch (err) {
        console.warn('[auth] Failed to remove browser session dir:', err instanceof Error ? err.message : String(err));
      }
      rebuildSyncers();
      pushLog(`[auth] Removed connection ${formatConnectionLabel(body.connectionKey)}.`);
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/accounts/nickname') {
      const body = await readJsonBody<{ accountId: number; nickname: string }>(req);
      if (!isValidAccountId(body.accountId)) {
        throw new HttpError(400, 'Invalid accountId');
      }
      uiConfig.nicknames[body.accountId] = String(body.nickname ?? '').trim().slice(0, 64);
      saveUiConfig(uiConfig);
      rebuildSyncers();
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/groups') {
      const body = await readJsonBody<{ name: string }>(req);
      const name = String(body.name ?? '').trim().slice(0, 64);
      if (!name) {
        throw new HttpError(400, 'Group name is required');
      }
      const id = `grp_${Date.now()}`;
      const accounts = Array.from(accountsMap.values());
      const leaderId = accounts[0]?.id ?? null;
      const followers: Record<number, { enabled: boolean; ratio: number }> = {};
      for (const a of accounts) {
        if (a.id !== leaderId) followers[a.id] = { enabled: true, ratio: 1 };
      }
      uiConfig.groups.push({ id, name, leaderAccountId: leaderId, followers });
      uiConfig.activeGroupId = id;
      saveUiConfig(uiConfig);
      rebuildSyncers();
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/groups/select') {
      const body = await readJsonBody<{ groupId: string }>(req);
      if (typeof body.groupId !== 'string' || !uiConfig.groups.some((g) => g.id === body.groupId)) {
        throw new HttpError(400, 'Invalid groupId');
      }
      uiConfig.activeGroupId = body.groupId;
      saveUiConfig(uiConfig);
      rebuildSyncers();
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/groups/delete') {
      const body = await readJsonBody<{ groupId: string }>(req);
      if (typeof body.groupId !== 'string' || !uiConfig.groups.some((g) => g.id === body.groupId)) {
        throw new HttpError(400, 'Invalid groupId');
      }
      if (uiConfig.groups.length <= 1) {
        throw new HttpError(400, 'Cannot delete the last remaining group');
      }
      uiConfig.groups = uiConfig.groups.filter((g) => g.id !== body.groupId);
      if (uiConfig.activeGroupId === body.groupId) {
        uiConfig.activeGroupId = uiConfig.groups[0].id;
      }
      saveUiConfig(uiConfig);
      rebuildSyncers();
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/sync/config') {
      const body = await readJsonBody<{
        failsafe?: boolean;
        leaderAccountId?: number;
        unfollowAll?: boolean;
        followerUpdate?: { accountId: number; enabled?: boolean; ratio?: number };
      }>(req);

      if (body.leaderAccountId !== undefined && !isValidAccountId(body.leaderAccountId)) {
        throw new HttpError(400, 'Invalid leaderAccountId');
      }
      if (body.followerUpdate !== undefined) {
        if (!body.followerUpdate || typeof body.followerUpdate !== 'object' || !isValidAccountId(body.followerUpdate.accountId)) {
          throw new HttpError(400, 'Invalid followerUpdate.accountId');
        }
        if (
          body.followerUpdate.ratio !== undefined &&
          (typeof body.followerUpdate.ratio !== 'number' ||
            !Number.isFinite(body.followerUpdate.ratio) ||
            body.followerUpdate.ratio <= 0 ||
            body.followerUpdate.ratio > MAX_RATIO)
        ) {
          throw new HttpError(400, `Invalid ratio (must be > 0 and <= ${MAX_RATIO})`);
        }
      }

      if (typeof body.failsafe === 'boolean') uiConfig.failsafe = body.failsafe;

      const group = getActiveGroup();
      if (typeof body.leaderAccountId === 'number') {
        const prevLeader = group.leaderAccountId;
        group.leaderAccountId = body.leaderAccountId;
        delete group.followers[body.leaderAccountId];
        if (prevLeader && prevLeader !== body.leaderAccountId) {
          group.followers[prevLeader] = { enabled: false, ratio: 1 };
        }
      }
      if (body.unfollowAll) {
        for (const f of Object.values(group.followers)) f.enabled = false;
      }
      if (body.followerUpdate) {
        const { accountId, enabled, ratio } = body.followerUpdate;
        const cur = group.followers[accountId] ?? { enabled: true, ratio: 1 };
        group.followers[accountId] = {
          enabled: typeof enabled === 'boolean' ? enabled : cur.enabled,
          ratio: typeof ratio === 'number' ? ratio : cur.ratio,
        };
      }

      saveUiConfig(uiConfig);
      rebuildSyncers();
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/risk') {
      const body = await readJsonBody<Partial<RiskConfig>>(req);

      if (
        body.dllLimit !== undefined &&
        (typeof body.dllLimit !== 'number' || !Number.isFinite(body.dllLimit) || body.dllLimit < 0 || body.dllLimit > RISK_MAX_AMOUNT)
      ) {
        throw new HttpError(400, `Invalid dllLimit (must be 0..${RISK_MAX_AMOUNT})`);
      }
      if (
        body.dptTarget !== undefined &&
        (typeof body.dptTarget !== 'number' || !Number.isFinite(body.dptTarget) || body.dptTarget < 0 || body.dptTarget > RISK_MAX_AMOUNT)
      ) {
        throw new HttpError(400, `Invalid dptTarget (must be 0..${RISK_MAX_AMOUNT})`);
      }

      if (uiConfig.risk.intradayLocked) {
        if (body.intradayLocked === false) {
          throw new HttpError(403, 'Intraday risk rules cannot be unlocked');
        }
        if (typeof body.sessionLocked === 'boolean') uiConfig.risk.sessionLocked = body.sessionLocked;
        if (typeof body.lockReason === 'string') uiConfig.risk.lockReason = body.lockReason.slice(0, 200);
      } else {
        if (typeof body.dllEnabled === 'boolean') uiConfig.risk.dllEnabled = body.dllEnabled;
        if (typeof body.dllLimit === 'number') uiConfig.risk.dllLimit = body.dllLimit;
        if (typeof body.dptEnabled === 'boolean') uiConfig.risk.dptEnabled = body.dptEnabled;
        if (typeof body.dptTarget === 'number') uiConfig.risk.dptTarget = body.dptTarget;
        if (typeof body.intradayLocked === 'boolean') {
          if (body.intradayLocked) {
            const group = getActiveGroup();
            const targetIds = new Set<number>();
            if (group.leaderAccountId && accountsMap.has(group.leaderAccountId)) {
              targetIds.add(group.leaderAccountId);
            }
            for (const [fIdStr, settings] of Object.entries(group.followers)) {
              const fId = Number(fIdStr);
              if (settings.enabled && accountsMap.has(fId)) targetIds.add(fId);
            }
            if (targetIds.size === 0) {
              throw new HttpError(400, 'Connect to Tradovate before locking AutoLiq rules');
            }

            for (const accountId of targetIds) {
              const key = accountConnectionKey.get(accountId);
              const entry = key ? clientsByKey.get(key) : undefined;
              if (!entry?.token.accessToken || !entry.token.restBaseUrl) {
                throw new HttpError(400, `Account ${accountId} is not connected to Tradovate`);
              }
              const tvData = await postTradovateAutoLiq(accountId, { changesLocked: true });
              if (tvData.userAccountAutoLiq) {
                autoLiqMap.set(accountId, tvData.userAccountAutoLiq);
              }
            }

            uiConfig.risk.intradayLocked = true;
            uiConfig.risk.intradayLockedUntil = getNext1700CtEpochMs();
            pushLog(`[risk] Sent Tradovate AutoLiq changesLocked=true for ${targetIds.size} account(s).`);
          } else {
            uiConfig.risk.intradayLocked = false;
          }
        }
        if (typeof body.sessionLocked === 'boolean') uiConfig.risk.sessionLocked = body.sessionLocked;
        if (typeof body.lockReason === 'string') uiConfig.risk.lockReason = body.lockReason.slice(0, 200);
      }
      saveUiConfig(uiConfig);
      rebuildSyncers();
      pushLog(`[risk] Updated risk settings (sessionLocked=${uiConfig.risk.sessionLocked}).`);
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/risk/autoliq') {
      const body = await readJsonBody<{
        accountId: number;
        dailyLossAutoLiq?: number | null;
        dailyProfitAutoLiq?: number | null;
        changesLocked?: boolean;
      }>(req);

      if (!isValidAccountId(body.accountId)) {
        throw new HttpError(400, 'Invalid accountId');
      }

      const patch: Record<string, unknown> = {};
      if (body.dailyLossAutoLiq !== undefined) {
        if (
          body.dailyLossAutoLiq !== null &&
          (typeof body.dailyLossAutoLiq !== 'number' ||
            !Number.isFinite(body.dailyLossAutoLiq) ||
            body.dailyLossAutoLiq < 0 ||
            body.dailyLossAutoLiq > RISK_MAX_AMOUNT)
        ) {
          throw new HttpError(400, `Invalid dailyLossAutoLiq (must be 0..${RISK_MAX_AMOUNT})`);
        }
        patch.dailyLossAutoLiq = body.dailyLossAutoLiq;
      }
      if (body.dailyProfitAutoLiq !== undefined) {
        if (
          body.dailyProfitAutoLiq !== null &&
          (typeof body.dailyProfitAutoLiq !== 'number' ||
            !Number.isFinite(body.dailyProfitAutoLiq) ||
            body.dailyProfitAutoLiq < 0 ||
            body.dailyProfitAutoLiq > RISK_MAX_AMOUNT)
        ) {
          throw new HttpError(400, `Invalid dailyProfitAutoLiq (must be 0..${RISK_MAX_AMOUNT})`);
        }
        patch.dailyProfitAutoLiq = body.dailyProfitAutoLiq;
      }
      if (typeof body.changesLocked === 'boolean') {
        patch.changesLocked = body.changesLocked;
      }
      if (Object.keys(patch).length === 0) {
        throw new HttpError(400, 'No AutoLiq fields provided');
      }

      const tvData = await postTradovateAutoLiq(body.accountId, patch);
      if (tvData.userAccountAutoLiq) {
        autoLiqMap.set(body.accountId, tvData.userAccountAutoLiq);
      }
      if (tvData.permissionedAccountAutoLiq) {
        permissionedAutoLiqMap.set(body.accountId, tvData.permissionedAccountAutoLiq);
      }
      if (!tvData.userAccountAutoLiq && !tvData.permissionedAccountAutoLiq) {
        const key = accountConnectionKey.get(body.accountId);
        const entry = key ? clientsByKey.get(key) : undefined;
        if (entry?.token.accessToken && entry.token.restBaseUrl) {
          const [uRes, pRes] = await Promise.all([
            fetch(`${entry.token.restBaseUrl}/userAccountAutoLiq/item?id=${body.accountId}`, {
              headers: { Authorization: `Bearer ${entry.token.accessToken}`, Accept: 'application/json' },
              signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            }),
            fetch(`${entry.token.restBaseUrl}/permissionedAccountAutoLiq/item?id=${body.accountId}`, {
              headers: { Authorization: `Bearer ${entry.token.accessToken}`, Accept: 'application/json' },
              signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            }),
          ]);
          if (uRes.ok) {
            autoLiqMap.set(body.accountId, (await uRes.json()) as TradovateAutoLiq);
          }
          if (pRes.ok) {
            permissionedAutoLiqMap.set(body.accountId, (await pRes.json()) as TradovateAutoLiq);
          }
        }
      }
      pushLog(`[risk] Updated Tradovate AutoLiq for account ${body.accountId}.`);
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/risk/lock-accounts') {
      if (clientsByKey.size === 0) {
        throw new HttpError(400, 'Connect to Tradovate before locking accounts');
      }
      const body = await readJsonBody<{
        locks: Array<{ accountId: number; durationMinutes: number; label: string }>;
      }>(req);
      if (!Array.isArray(body.locks) || body.locks.length === 0) {
        throw new HttpError(400, 'Invalid locks array');
      }
      for (const item of body.locks) {
        if (!item || typeof item !== 'object' || !isValidAccountId(item.accountId)) {
          throw new HttpError(400, 'Invalid accountId in locks');
        }
        if (
          typeof item.durationMinutes !== 'number' ||
          !Number.isFinite(item.durationMinutes) ||
          item.durationMinutes < 0 ||
          item.durationMinutes > 10_080
        ) {
          throw new HttpError(400, 'Invalid durationMinutes in locks');
        }
        const key = accountConnectionKey.get(item.accountId);
        const entry = key ? clientsByKey.get(key) : undefined;
        if (!entry?.token.accessToken || !entry?.token.restBaseUrl) {
          throw new HttpError(400, `No active Tradovate connection for account ${item.accountId}`);
        }
      }

      for (const item of body.locks) {
        const key = accountConnectionKey.get(item.accountId)!;
        const entry = clientsByKey.get(key)!;
        const durationMinutes =
          item.durationMinutes === 0
            ? Math.max(1, Math.ceil((getNext1700CtEpochMs() - Date.now()) / 60_000))
            : Math.round(item.durationMinutes);

        const tvRes = await fetch(`${entry.token.restBaseUrl}/user/createaccountlockout`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${entry.token.accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            accountId: item.accountId,
            durationMinutes,
          }),
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });

        let tvData: { ok?: boolean; errorText?: string } = {};
        try {
          tvData = (await tvRes.json()) as typeof tvData;
        } catch {
        }

        if (!tvRes.ok || tvData.ok === false || tvData.errorText) {
          throw new HttpError(
            400,
            tvData.errorText || `Tradovate rejected lockout for account ${item.accountId} (HTTP ${tvRes.status})`,
          );
        }

        pushLog(`[risk] Tradovate locked account ${item.accountId} for ${durationMinutes}m.`);
      }

      await refreshAccountLockoutStatuses();
      rebuildSyncers();
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/orders/flatten') {
      const body = await readJsonBody<{ accountId: number }>(req);
      if (!isValidAccountId(body.accountId)) {
        throw new HttpError(400, 'Invalid accountId');
      }
      const key = accountConnectionKey.get(body.accountId);
      const entry = key ? clientsByKey.get(key) : undefined;
      if (!entry?.connected) {
        throw new HttpError(400, `Account ${body.accountId} is not connected`);
      }
      const openPos = Array.from(positionsMap.values()).filter(
        (p) => p.accountId === body.accountId && p.netPos !== 0,
      );
      const { succeeded, failed } = await flattenPositions(openPos);
      pushLog(`[order] Liquidated ${succeeded}/${openPos.length} position(s) on account ${body.accountId}${failed ? ` (${failed} failed)` : ''}.`);
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/orders/flatten-all') {
      if (Array.from(clientsByKey.values()).some((c) => c.connected)) {
        const openPos = Array.from(positionsMap.values()).filter((p) => p.netPos !== 0);
        const { succeeded, failed } = await flattenPositions(openPos);
        pushLog(`[order] Flatten All executed (${succeeded}/${openPos.length} liquidated${failed ? `, ${failed} failed` : ''}).`);
      }
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/orders/cancel-all') {
      if (Array.from(clientsByKey.values()).some((c) => c.connected)) {
        const cancelableStatuses = new Set(['Working', 'PendingNew', 'PendingReplace', 'Suspended']);
        const working = Array.from(ordersMap.values()).filter((o) => cancelableStatuses.has(o.ordStatus));
        const results = await Promise.allSettled(
          working.map((o) => {
            const key = accountConnectionKey.get(o.accountId);
            const entry = key ? clientsByKey.get(key) : undefined;
            if (!entry || !entry.connected) {
              return Promise.reject(new Error(`Account ${o.accountId} is not connected`));
            }
            return entry.ws.request<{ failureReason?: string; failureText?: string }>('order/cancelorder', {
              orderId: o.id,
              isAutomated: true,
            });
          }),
        );
        let succeeded = 0;
        let failed = 0;
        for (const r of results) {
          if (r.status === 'fulfilled' && isOrderCommandSuccess(r.value)) {
            succeeded++;
          } else {
            failed++;
          }
        }
        pushLog(`[order] Canceled ${succeeded}/${working.length} working order(s)${failed ? ` (${failed} failed)` : ''}.`);
      }
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'GET' && pathname === '/api/calendar') {
      const now = Date.now();
      if (now - calendarCache.fetchedAt > 5 * 60_000 || calendarCache.items.length === 0) {
        try {
          const resp = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          });
          if (resp.ok) {
            const items = (await resp.json()) as unknown[];
            calendarCache = { fetchedAt: now, items };
          }
        } catch (err) {
          console.warn('[calendar] Failed to fetch economic calendar:', err instanceof Error ? err.message : String(err));
        }
      }
      return sendJson(res, 200, { items: calendarCache.items });
    }

    if (req.method === 'GET' && pathname === '/api/analytics') {
      const acctParam = requestUrl.searchParams.get('accountId');
      const accountId = acctParam && acctParam !== 'all' ? Number(acctParam) : null;
      const from = requestUrl.searchParams.get('from');
      const to = requestUrl.searchParams.get('to');
      const payload = analyticsStore.query({
        accountId: accountId && Number.isFinite(accountId) ? accountId : null,
        from: from || null,
        to: to || null,
      });
      return sendJson(res, 200, payload);
    }

    if (req.method === 'POST' && pathname === '/api/analytics/config') {
      const body = await readJsonBody<{ consistencyTargetPct?: unknown }>(req);
      if (typeof body.consistencyTargetPct === 'number' && Number.isFinite(body.consistencyTargetPct)) {
        analyticsStore.setConsistencyTarget(body.consistencyTargetPct);
      }
      return sendJson(res, 200, analyticsStore.query());
    }

    if (req.method === 'POST' && pathname === '/api/analytics/sync') {
      const entries = Array.from(clientsByKey.values());
      if (entries.length === 0) {
        throw new HttpError(400, 'No active Tradovate connections. Connect an account first.');
      }

      let syncedConnections = 0;
      let addedFills = 0;
      let addedTrades = 0;
      let addedLogs = 0;
      const warnings: string[] = [];

      const fetchTvJson = async <T,>(baseUrl: string, token: string, endpoint: string): Promise<T | null> => {
        try {
          const r = await fetch(`${baseUrl}${endpoint}`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          });
          if (!r.ok) {
            warnings.push(`${endpoint}: HTTP ${r.status}`);
            return null;
          }
          return (await r.json()) as T;
        } catch (err) {
          warnings.push(`${endpoint}: ${err instanceof Error ? err.message : 'fetch error'}`);
          return null;
        }
      };

      for (const [entryKey, entry] of clientsByKey.entries()) {
        const { accessToken, restBaseUrl } = entry.token;
        if (!accessToken || !restBaseUrl) continue;
        syncedConnections++;

        const [products, fillFees, orders, fills, fillPairs] = await Promise.all([
          fetchTvJson<TradovateProduct[]>(restBaseUrl, accessToken, '/product/list'),
          fetchTvJson<TradovateFillFee[]>(restBaseUrl, accessToken, '/fillFee/list'),
          fetchTvJson<TradovateOrder[]>(restBaseUrl, accessToken, '/order/list'),
          fetchTvJson<TradovateFill[]>(restBaseUrl, accessToken, '/fill/list'),
          fetchTvJson<TradovateFillPair[]>(restBaseUrl, accessToken, '/fillPair/list'),
        ]);

        if (products) analyticsStore.ingestProducts(products);
        if (fillFees) analyticsStore.ingestFillFees(fillFees);
        if (orders) {
          for (const o of orders) {
            if (o.id) ordersMap.set(o.id, o);
          }
        }

        // Resolve any unknown contract IDs from fills in batches of 50
        if (fills) {
          const missingContractIds = Array.from(
            new Set(fills.map((f) => f.contractId).filter((id) => id && !contractsMap.has(id))),
          );
          for (let i = 0; i < missingContractIds.length; i += 50) {
            const batch = missingContractIds.slice(i, i + 50);
            const contracts = await fetchTvJson<TradovateContract[]>(
              restBaseUrl,
              accessToken,
              `/contract/items?ids=${batch.join(',')}`,
            );
            if (contracts) {
              for (const c of contracts) {
                if (c.id && c.name) contractsMap.set(c.id, c.name);
              }
            }
          }
          addedFills += analyticsStore.ingestFills(fills, { ordersMap, contractsMap });
        }

        if (fillPairs) {
          addedTrades += analyticsStore.ingestFillPairs(fillPairs, {
            positionsMap,
            accountsMap,
            accountNicknames: uiConfig.nicknames,
            contractsMap,
          });
        }

        const liveAccountIds = Array.from(accountConnectionKey.entries())
          .filter(([, ownerKey]) => ownerKey === entryKey)
          .map(([accountId]) => accountId);
        const connAccountIds = liveAccountIds.length > 0 ? liveAccountIds : entry.token.accounts.map((a) => a.id);
        for (const accountId of connAccountIds) {
          const logs = await fetchTvJson<TradovateCashBalanceLog[]>(
            restBaseUrl,
            accessToken,
            `/cashBalanceLog/deps?masterid=${accountId}`,
          );
          if (logs) {
            addedLogs += analyticsStore.ingestCashBalanceLogs(logs, {
              accountsMap,
              accountNicknames: uiConfig.nicknames,
            });
          }
        }
      }

      analyticsStore.markSynced();
      pushLog(
        `[analytics] Synced ${syncedConnections} connection(s): +${addedTrades} trade(s), +${addedFills} fill(s), +${addedLogs} balance log(s).`,
      );
      broadcastState();
      return sendJson(res, 200, {
        analytics: analyticsStore.query(),
        syncResult: { syncedConnections, addedFills, addedTrades, addedLogs, warnings },
      });
    }

    if (req.method === 'GET' && pathname === '/api/analytics/export') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="tradovate-syncer-analytics-${new Date().toISOString().slice(0, 10)}.json"`,
        ...SECURITY_HEADERS,
      });
      res.end(JSON.stringify(analyticsStore.exportBackup(), null, 2));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/analytics/import') {
      const body = await readJsonBody<Partial<AnalyticsStoreFile>>(req, 4 * 1024 * 1024);
      const result = analyticsStore.importBackup(body);
      pushLog(`[analytics] Imported backup: +${result.importedTrades} trade(s), +${result.importedSnapshots} daily snapshot(s).`);
      broadcastState();
      return sendJson(res, 200, { analytics: analyticsStore.query(), importResult: result });
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    if (err instanceof HttpError) {
      return sendJson(res, err.status, { error: err.message });
    }
    console.error('[ui-server] Unhandled request error:', err);
    sendJson(res, 500, { error: 'Internal server error' });
  }
});

server.on('upgrade', (request, socket, head) => {
  // Node drops its default socket error handler on `upgrade`; prevent unhandled ECONNRESET crashes.
  socket.on('error', () => {});

  let pathname: string | null = null;
  try {
    pathname = new URL(request.url ?? '/', `http://127.0.0.1:${PORT}`).pathname;
  } catch {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    return;
  }

  if (pathname !== '/ws' || !isAllowedOrigin(request.headers.origin, true)) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    return;
  }

  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request);
  });
});

wss.on('connection', (ws) => {
  ws.on('error', () => {
  });
  ws.send(JSON.stringify({ type: 'state', data: buildStatePayload() }));
});

setInterval(() => {
  pruneExpiredIntradayLock(true);
  void refreshAccountLockoutStatuses();
}, 30_000).unref();

acquireInstanceLock(DATA_DIR, PORT);

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    notifyInstanceBlockedAndExit(
      `TradeSync port ${PORT} is already in use by another process. Close the existing TradeSync window before starting another copy.`,
    );
  }
  console.error('[ui-server] Server error:', err);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[ui-server] Listening on http://127.0.0.1:${PORT}`);
  void initializeSession(false);
});
