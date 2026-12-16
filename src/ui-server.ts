import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { captureTokenWithPlaywright } from './auth.js';
import { TradeSyncer } from './syncer.js';
import type {
  SavedTokenFile,
  SyncSnapshotData,
  TradovateAccount,
  TradovateAutoLiq,
  TradovateCashBalance,
  TradovateOrder,
  TradovateOrderVersion,
  TradovatePosition,
  TradovatePropsEvent,
  TradovateRiskStatus,
} from './types.js';
import { validateTradovateToken } from './validate.js';
import { TradovateWsClient } from './ws-client.js';

const ROOT_DIR = process.cwd();
const TOKEN_FILE = path.join(ROOT_DIR, '.token.json');
const SESSION_DIR = path.join(ROOT_DIR, '.session');
const UI_CONFIG_FILE = path.join(ROOT_DIR, '.ui-config.json');
const PORT = Number(process.env.PORT ?? 3001);

export interface SyncGroup {
  id: string;
  name: string;
  leaderAccountId: number | null;
  followers: Record<number, { enabled: boolean; ratio: number }>;
}

export interface RiskConfig {
  dllEnabled: boolean;
  dllLimit: number;
  dptEnabled: boolean;
  dptTarget: number;
  intradayLocked: boolean;
  sessionLocked: boolean;
  lockReason: string;
}

interface PersistedUiConfig {
  nicknames: Record<number, string>;
  groups: SyncGroup[];
  activeGroupId: string;
  dryRun: boolean;
  failsafe: boolean;
  risk: RiskConfig;
}

const DEFAULT_CONFIG: PersistedUiConfig = {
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
  dryRun: true,
  failsafe: true,
  risk: {
    dllEnabled: true,
    dllLimit: 1000,
    dptEnabled: true,
    dptTarget: 1500,
    intradayLocked: false,
    sessionLocked: false,
    lockReason: '',
  },
};

function loadUiConfig(): PersistedUiConfig {
  try {
    if (fs.existsSync(UI_CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(UI_CONFIG_FILE, 'utf8')) as Partial<PersistedUiConfig>;
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
        risk: { ...DEFAULT_CONFIG.risk, ...(parsed.risk ?? {}) },
        groups: parsed.groups?.length ? parsed.groups : DEFAULT_CONFIG.groups,
      };
    }
  } catch {
    // ignore corrupt config
  }
  return structuredClone(DEFAULT_CONFIG);
}

function saveUiConfig(cfg: PersistedUiConfig): void {
  fs.writeFileSync(UI_CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}

const uiConfig = loadUiConfig();

let savedToken: SavedTokenFile | null = null;
let wsClient: TradovateWsClient | null = null;
let activeSyncers: TradeSyncer[] = [];
let wsConnected = false;
let authConnecting = false;
let lastError: string | null = null;

// Live state maps from Tradovate user/syncrequest + props
const accountsMap = new Map<number, TradovateAccount>();
const cashBalancesMap = new Map<number, TradovateCashBalance>();
const positionsMap = new Map<number, TradovatePosition>();
const ordersMap = new Map<number, TradovateOrder>();
const orderVersionsMap = new Map<number, TradovateOrderVersion>();
const contractsMap = new Map<number, string>();
const autoLiqMap = new Map<number, TradovateAutoLiq>();
const riskStatusMap = new Map<number, TradovateRiskStatus>();
const eventLogs: Array<{ time: string; message: string }> = [];

// Calendar cache
let calendarCache: { fetchedAt: number; items: unknown[] } = { fetchedAt: 0, items: [] };

const wss = new WebSocketServer({ noServer: true });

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

function rebuildSyncers(): void {
  for (const s of activeSyncers) s.stop();
  activeSyncers = [];
  if (!wsClient || uiConfig.risk.sessionLocked) return;

  const group = getActiveGroup();
  const leader = group.leaderAccountId ? accountsMap.get(group.leaderAccountId) : undefined;
  if (!leader) return;

  for (const [followerIdStr, settings] of Object.entries(group.followers)) {
    const followerId = Number(followerIdStr);
    if (!settings.enabled || followerId === leader.id) continue;
    const follower = accountsMap.get(followerId);
    if (!follower) continue;

    activeSyncers.push(
      new TradeSyncer(wsClient, {
        masterAccountId: leader.id,
        masterAccountName: uiConfig.nicknames[leader.id] || leader.name,
        followerAccountId: follower.id,
        followerAccountName: uiConfig.nicknames[follower.id] || follower.name,
        ratio: settings.ratio,
        dryRun: uiConfig.dryRun,
      }),
    );
  }
}

function buildStatePayload() {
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

  return {
    connection: {
      hasToken: Boolean(savedToken),
      wsConnected,
      authConnecting,
      env: savedToken?.env ?? null,
      wsUrl: savedToken?.wsUrl ?? null,
      restBaseUrl: savedToken?.restBaseUrl ?? null,
      username: savedToken?.username ?? null,
      userId: savedToken?.userId ?? null,
      expirationTime: savedToken?.expirationTime ?? null,
      lastError,
    },
    accounts: accounts.map((a) => ({
      ...a,
      nickname: uiConfig.nicknames[a.id] ?? '',
      cashBalance: cashBalancesMap.get(a.id)?.amount ?? 0,
      realizedPnL: cashBalancesMap.get(a.id)?.realizedPnL ?? 0,
      autoLiq: autoLiqMap.get(a.id) ?? null,
      riskStatus: riskStatusMap.get(a.id) ?? null,
    })),
    positions,
    orders,
    groups: uiConfig.groups,
    activeGroupId: uiConfig.activeGroupId,
    dryRun: uiConfig.dryRun,
    failsafe: uiConfig.failsafe,
    risk: uiConfig.risk,
    logs: eventLogs.slice(0, 40),
  };
}

function broadcastState(): void {
  const payload = JSON.stringify({ type: 'state', data: buildStatePayload() });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

function ingestSnapshot(snapshot: SyncSnapshotData): void {
  for (const c of snapshot.contracts ?? []) {
    if (c.id && c.name) contractsMap.set(c.id, c.name);
  }
  for (const a of snapshot.accounts ?? []) {
    if (a.id) accountsMap.set(a.id, a);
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
    if (al.accountId) autoLiqMap.set(al.accountId, al);
  }
  for (const rs of snapshot.accountRiskStatuses ?? []) {
    if (rs.accountId) riskStatusMap.set(rs.accountId, rs);
  }

  reconcileGroupAccounts(Array.from(accountsMap.values()));
  pushLog(`[ws] Synced snapshot: accounts=${accountsMap.size}, positions=${positionsMap.size}, orders=${ordersMap.size}`);
  broadcastState();
}

function handleProps(event: TradovatePropsEvent): void {
  const e = event.entity;
  if (event.entityType === 'cashBalance' && typeof e.accountId === 'number') {
    cashBalancesMap.set(e.accountId, e as unknown as TradovateCashBalance);
  } else if (event.entityType === 'position' && typeof e.id === 'number') {
    positionsMap.set(e.id, e as unknown as TradovatePosition);
  } else if (event.entityType === 'order' && typeof e.id === 'number') {
    ordersMap.set(e.id, e as unknown as TradovateOrder);
  } else if (event.entityType === 'orderVersion' && typeof e.orderId === 'number') {
    orderVersionsMap.set(e.orderId, e as unknown as TradovateOrderVersion);
  } else if (event.entityType === 'accountRiskStatus' && typeof e.accountId === 'number') {
    riskStatusMap.set(e.accountId, e as unknown as TradovateRiskStatus);
  }
  broadcastState();
}

async function connectSocketWithToken(tokenFile: SavedTokenFile): Promise<void> {
  wsClient?.close();
  wsConnected = false;

  const client = new TradovateWsClient({
    restBaseUrl: tokenFile.restBaseUrl,
    wsUrl: tokenFile.wsUrl,
    accessToken: tokenFile.accessToken,
    expirationTime: tokenFile.expirationTime,
    onTokenRenewed: (nextToken, nextExpiration) => {
      if (savedToken) {
        savedToken.accessToken = nextToken;
        savedToken.expirationTime = nextExpiration;
        fs.writeFileSync(TOKEN_FILE, JSON.stringify(savedToken, null, 2), 'utf8');
        pushLog('[auth] Renewed Tradovate access token.');
        broadcastState();
      }
    },
  });

  client.on('sync', (snapshot: SyncSnapshotData) => {
    wsConnected = true;
    lastError = null;
    ingestSnapshot(snapshot);
  });

  client.on('props', handleProps);
  client.on('authExpired', () => {
    wsConnected = false;
    lastError = 'Access token expired. Click Connect Tradovate to refresh.';
    pushLog('[auth] Token expired — WebSocket paused.');
    broadcastState();
  });

  wsClient = client;
  rebuildSyncers();
  await client.connect();
}

async function initializeSession(interactiveIfNeeded: boolean): Promise<void> {
  if (authConnecting) return;
  authConnecting = true;
  lastError = null;
  broadcastState();

  try {
    if (fs.existsSync(TOKEN_FILE)) {
      const existing = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')) as SavedTokenFile;
      try {
        const report = await validateTradovateToken(existing.env, existing.accessToken, {
          restBaseUrl: existing.restBaseUrl,
          wsUrl: existing.wsUrl,
        });
        savedToken = {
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
        fs.writeFileSync(TOKEN_FILE, JSON.stringify(savedToken, null, 2), 'utf8');
        await connectSocketWithToken(savedToken);
        return;
      } catch (err) {
        if (!interactiveIfNeeded) {
          lastError = err instanceof Error ? err.message : String(err);
          pushLog(`[auth] Saved token invalid: ${lastError}`);
          return;
        }
      }
    }

    if (!interactiveIfNeeded) {
      pushLog('[auth] No .token.json found. Use Connections -> Connect Tradovate.');
      return;
    }

    pushLog('[auth] Opening browser login to capture Tradovate session...');
    broadcastState();
    const captured = await captureTokenWithPlaywright({ sessionDir: SESSION_DIR });
    const report = await validateTradovateToken(captured.env, captured.accessToken, {
      restBaseUrl: captured.restBaseUrl,
      wsUrl: captured.wsUrl,
    });
    savedToken = {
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
    fs.writeFileSync(TOKEN_FILE, JSON.stringify(savedToken, null, 2), 'utf8');
    await connectSocketWithToken(savedToken);
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    pushLog(`[auth] Connection error: ${lastError}`);
  } finally {
    authConnecting = false;
    broadcastState();
  }
}

async function readJsonBody<T = Record<string, unknown>>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return (raw ? JSON.parse(raw) : {}) as T;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const pathname = url.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/state') {
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/auth/connect') {
      void initializeSession(true);
      return sendJson(res, 202, { started: true });
    }

    if (req.method === 'POST' && pathname === '/api/accounts/nickname') {
      const body = await readJsonBody<{ accountId: number; nickname: string }>(req);
      if (typeof body.accountId === 'number') {
        uiConfig.nicknames[body.accountId] = String(body.nickname ?? '').trim();
        saveUiConfig(uiConfig);
        rebuildSyncers();
        broadcastState();
      }
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/groups') {
      const body = await readJsonBody<{ name: string }>(req);
      const name = String(body.name ?? '').trim();
      if (name) {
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
      }
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/groups/select') {
      const body = await readJsonBody<{ groupId: string }>(req);
      if (uiConfig.groups.some((g) => g.id === body.groupId)) {
        uiConfig.activeGroupId = body.groupId;
        saveUiConfig(uiConfig);
        rebuildSyncers();
        broadcastState();
      }
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/sync/config') {
      const body = await readJsonBody<{
        dryRun?: boolean;
        failsafe?: boolean;
        leaderAccountId?: number;
        unfollowAll?: boolean;
        followerUpdate?: { accountId: number; enabled?: boolean; ratio?: number };
      }>(req);

      if (typeof body.dryRun === 'boolean') uiConfig.dryRun = body.dryRun;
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
          ratio: typeof ratio === 'number' && ratio > 0 ? ratio : cur.ratio,
        };
      }

      saveUiConfig(uiConfig);
      rebuildSyncers();
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/risk') {
      const body = await readJsonBody<Partial<RiskConfig>>(req);
      if (uiConfig.risk.intradayLocked && body.intradayLocked !== false) {
        // Only allow tightening or session lockout when intraday settings are locked
        if (typeof body.sessionLocked === 'boolean') uiConfig.risk.sessionLocked = body.sessionLocked;
        if (typeof body.lockReason === 'string') uiConfig.risk.lockReason = body.lockReason;
      } else {
        uiConfig.risk = { ...uiConfig.risk, ...body };
      }
      saveUiConfig(uiConfig);
      rebuildSyncers();
      pushLog(`[risk] Updated risk settings (sessionLocked=${uiConfig.risk.sessionLocked}).`);
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/orders/flatten') {
      const body = await readJsonBody<{ accountId: number }>(req);
      if (wsClient && wsConnected) {
        const openPos = Array.from(positionsMap.values()).filter(
          (p) => p.accountId === body.accountId && p.netPos !== 0,
        );
        for (const pos of openPos) {
          await wsClient.request('order/liquidateposition', {
            accountId: pos.accountId,
            contractId: pos.contractId,
            admin: false,
          });
        }
        pushLog(`[order] Liquidated ${openPos.length} position(s) on account ${body.accountId}.`);
      } else {
        pushLog(`[order] Flatten requested for account ${body.accountId} (not connected).`);
      }
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/orders/flatten-all') {
      if (wsClient && wsConnected) {
        const openPos = Array.from(positionsMap.values()).filter((p) => p.netPos !== 0);
        for (const pos of openPos) {
          await wsClient.request('order/liquidateposition', {
            accountId: pos.accountId,
            contractId: pos.contractId,
            admin: false,
          });
        }
        pushLog(`[order] Flatten All executed (${openPos.length} position(s) liquidated).`);
      }
      for (const f of Object.values(getActiveGroup().followers)) f.enabled = false;
      saveUiConfig(uiConfig);
      rebuildSyncers();
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'POST' && pathname === '/api/orders/cancel-all') {
      if (wsClient && wsConnected) {
        const working = Array.from(ordersMap.values()).filter((o) => o.ordStatus === 'Working');
        for (const o of working) {
          await wsClient.request('order/cancelorder', { orderId: o.id });
        }
        pushLog(`[order] Canceled ${working.length} working order(s).`);
      }
      broadcastState();
      return sendJson(res, 200, buildStatePayload());
    }

    if (req.method === 'GET' && pathname === '/api/calendar') {
      const now = Date.now();
      if (now - calendarCache.fetchedAt > 5 * 60_000 || calendarCache.items.length === 0) {
        try {
          const resp = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json');
          if (resp.ok) {
            const items = (await resp.json()) as unknown[];
            calendarCache = { fetchedAt: now, items };
          }
        } catch {
          // keep stale cache if offline
        }
      }
      return sendJson(res, 200, { items: calendarCache.items });
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: msg });
  }
});

server.on('upgrade', (request, socket, head) => {
  if (request.url === '/ws') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'state', data: buildStatePayload() }));
});

server.listen(PORT, () => {
  console.log(`[ui-server] Listening on http://localhost:${PORT}`);
  void initializeSession(false);
});
