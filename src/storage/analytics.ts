import type { DatabaseSync } from 'node:sqlite';
import { getDatabase, runInTransaction } from './db.js';
import type {
  TradovateAccount,
  TradovateCashBalance,
  TradovateCashBalanceLog,
  TradovateFill,
  TradovateFillFee,
  TradovateFillPair,
  TradovateOrder,
  TradovatePosition,
  TradovateProduct,
} from '../types.js';

export interface StoredFill {
  id: number;
  orderId: number;
  accountId: number | null;
  contractId: number;
  contractName: string;
  timestamp: string;
  tradeDate: string;
  action: 'Buy' | 'Sell';
  qty: number;
  price: number;
  fee: number;
}

export interface StoredTrade {
  id: number;
  positionId: number;
  accountId: number | null;
  accountName: string;
  contractId: number;
  symbol: string;
  side: 'Long' | 'Short';
  qty: number;
  entryPrice: number;
  exitPrice: number;
  entryTime: string;
  exitTime: string;
  tradeDate: string;
  grossPnl: number;
  fees: number;
  netPnl: number;
  durationSec: number;
  source: 'tradovate-pair' | 'tradovate-log';
}

export interface StoredDailyAccountSnapshot {
  key: string; // `${accountId}:${date}`
  date: string; // YYYY-MM-DD
  accountId: number;
  accountName: string;
  realizedPnL: number;
  fees: number;
  balance: number | null;
  tradesCount: number;
  updatedAt: string;
}

export interface AnalyticsStoreFile {
  version: 1;
  consistencyTargetPct: number;
  lastSyncedAt: string | null;
  fills: Record<string, StoredFill>;
  fillFees: Record<string, number>;
  trades: Record<string, StoredTrade>;
  dailySnapshots: Record<string, StoredDailyAccountSnapshot>;
  cashBalanceLogsSeen: Record<string, boolean>;
  contractMultipliers: Record<string, number>;
}

export interface AnalyticsQuery {
  accountId?: number | null;
  from?: string | null;
  to?: string | null;
}

export interface DailyAnalyticsPoint {
  date: string;
  tradesCount: number;
  wins: number;
  losses: number;
  grossPnl: number;
  fees: number;
  netPnl: number;
  cumulativePnl: number;
  drawdown: number;
}

export interface InstrumentAnalyticsRow {
  symbol: string;
  trades: number;
  contracts: number;
  wins: number;
  losses: number;
  winRate: number;
  grossPnl: number;
  fees: number;
  netPnl: number;
}

export interface AnalyticsResponse {
  kpis: {
    netPnl: number;
    grossPnl: number;
    totalFees: number;
    totalTrades: number;
    winningTrades: number;
    losingTrades: number;
    winRate: number;
    profitFactor: number | null;
    avgWin: number;
    avgLoss: number;
    expectancy: number;
    maxDrawdown: number;
    currentDrawdown: number;
    totalContracts: number;
    tradingDays: number;
    winningDays: number;
    dayWinRate: number;
    bestDayPnl: number;
    worstDayPnl: number;
    consistencyPct: number | null;
    consistencyTargetPct: number;
    consistencyPass: boolean;
    additionalProfitNeeded: number;
  };
  dailySeries: DailyAnalyticsPoint[];
  byInstrument: InstrumentAnalyticsRow[];
  trades: StoredTrade[];
  syncMeta: {
    lastSyncedAt: string | null;
    storedFills: number;
    storedTrades: number;
    storedDailySnapshots: number;
    storedLogs: number;
  };
}

const ROOT_MULTIPLIERS: Record<string, number> = {
  MNQ: 2,
  NQ: 20,
  MES: 5,
  ES: 50,
  MYM: 0.5,
  YM: 5,
  M2K: 5,
  RTY: 50,
  MCL: 100,
  CL: 1000,
  MGC: 10,
  GC: 100,
  SIL: 1000,
  SI: 5000,
  MNG: 1000,
  NG: 10000,
  ZB: 1000,
  ZN: 1000,
  ZF: 1000,
  ZT: 2000,
  ZC: 50,
  ZS: 50,
  ZW: 50,
  HE: 400,
  LE: 400,
  '6E': 125000,
  M6E: 12500,
  '6J': 12500000,
  MBT: 0.1,
  MET: 0.1,
};

function formatTradeDateObj(td?: { year: number; month: number; day: number }, fallbackIso?: string): string {
  if (td && td.year && td.month && td.day) {
    const mm = String(td.month).padStart(2, '0');
    const dd = String(td.day).padStart(2, '0');
    return `${td.year}-${mm}-${dd}`;
  }
  if (fallbackIso && fallbackIso.length >= 10) {
    return fallbackIso.slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function getRootSymbol(contractName: string): string {
  const clean = contractName.trim().toUpperCase();
  const match = /^([A-Z0-9]+?)(?:[FGHJKMNQUVXZ]\d{1,4})?$/.exec(clean);
  if (match && match[1]) return match[1];
  return clean.replace(/[FGHJKMNQUVXZ]\d+$/i, '');
}

function sumFillFee(fee: TradovateFillFee): number {
  return (
    (fee.commission ?? 0) +
    (fee.clearingFee ?? 0) +
    (fee.exchangeFee ?? 0) +
    (fee.nfaFee ?? 0) +
    (fee.brokerageFee ?? 0) +
    (fee.ipFee ?? 0) +
    (fee.orderRoutingFee ?? 0)
  );
}

interface FillRow {
  id: number;
  order_id: number;
  account_id: number | null;
  contract_id: number;
  contract_name: string;
  timestamp: string;
  trade_date: string;
  action: 'Buy' | 'Sell';
  qty: number;
  price: number;
  fee: number;
}

interface TradeRow {
  id: number;
  position_id: number;
  account_id: number | null;
  account_name: string;
  contract_id: number;
  symbol: string;
  side: 'Long' | 'Short';
  qty: number;
  entry_price: number;
  exit_price: number;
  entry_time: string;
  exit_time: string;
  trade_date: string;
  gross_pnl: number;
  fees: number;
  net_pnl: number;
  duration_sec: number;
  source: 'tradovate-pair' | 'tradovate-log';
}

interface DailySnapshotRow {
  key: string;
  date: string;
  account_id: number;
  account_name: string;
  realized_pnl: number;
  fees: number;
  balance: number | null;
  trades_count: number;
  updated_at: string;
}

function mapFillRow(r: FillRow): StoredFill {
  return {
    id: r.id,
    orderId: r.order_id,
    accountId: r.account_id,
    contractId: r.contract_id,
    contractName: r.contract_name,
    timestamp: r.timestamp,
    tradeDate: r.trade_date,
    action: r.action,
    qty: r.qty,
    price: r.price,
    fee: r.fee,
  };
}

function mapTradeRow(r: TradeRow): StoredTrade {
  return {
    id: r.id,
    positionId: r.position_id,
    accountId: r.account_id,
    accountName: r.account_name,
    contractId: r.contract_id,
    symbol: r.symbol,
    side: r.side,
    qty: r.qty,
    entryPrice: r.entry_price,
    exitPrice: r.exit_price,
    entryTime: r.entry_time,
    exitTime: r.exit_time,
    tradeDate: r.trade_date,
    grossPnl: r.gross_pnl,
    fees: r.fees,
    netPnl: r.net_pnl,
    durationSec: r.duration_sec,
    source: r.source,
  };
}

function mapSnapshotRow(r: DailySnapshotRow): StoredDailyAccountSnapshot {
  return {
    key: r.key,
    date: r.date,
    accountId: r.account_id,
    accountName: r.account_name,
    realizedPnL: r.realized_pnl,
    fees: r.fees,
    balance: r.balance,
    tradesCount: r.trades_count,
    updatedAt: r.updated_at,
  };
}

export class AnalyticsStore {
  private readonly db: DatabaseSync;

  constructor(dataDir: string) {
    this.db = getDatabase(dataDir);
  }

  private getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  private setMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  private getConsistencyTarget(): number {
    const raw = this.getMeta('consistencyTargetPct');
    const parsed = raw ? Number(raw) : 40;
    return Number.isFinite(parsed) && parsed >= 10 && parsed <= 100 ? parsed : 40;
  }

  private inferMultiplier(contractName: string): number {
    const upper = contractName.trim().toUpperCase();
    const rowExact = this.db
      .prepare('SELECT multiplier FROM contract_multipliers WHERE symbol = ?')
      .get(upper) as { multiplier: number } | undefined;
    if (rowExact?.multiplier) return rowExact.multiplier;

    const root = getRootSymbol(upper);
    const rowRoot = this.db
      .prepare('SELECT multiplier FROM contract_multipliers WHERE symbol = ?')
      .get(root) as { multiplier: number } | undefined;
    if (rowRoot?.multiplier) return rowRoot.multiplier;

    if (ROOT_MULTIPLIERS[root]) return ROOT_MULTIPLIERS[root];
    return 1;
  }

  setConsistencyTarget(pct: number): void {
    const clamped = Math.max(10, Math.min(100, Math.round(pct)));
    this.setMeta('consistencyTargetPct', String(clamped));
  }

  markSynced(): void {
    this.setMeta('lastSyncedAt', new Date().toISOString());
  }

  ingestProducts(products: TradovateProduct[]): void {
    if (products.length === 0) return;
    const stmt = this.db.prepare(
      'INSERT INTO contract_multipliers (symbol, multiplier) VALUES (?, ?) ON CONFLICT(symbol) DO UPDATE SET multiplier = excluded.multiplier',
    );
    runInTransaction(this.db, () => {
      for (const p of products) {
        if (p.name && typeof p.valuePerPoint === 'number' && p.valuePerPoint > 0) {
          stmt.run(p.name.trim().toUpperCase(), p.valuePerPoint);
        }
      }
    });
  }

  ingestFillFees(fees: TradovateFillFee[]): void {
    if (fees.length === 0) return;
    const upsertFee = this.db.prepare(
      'INSERT INTO fill_fees (fill_id, total_fee) VALUES (?, ?) ON CONFLICT(fill_id) DO UPDATE SET total_fee = excluded.total_fee',
    );
    const updateFill = this.db.prepare('UPDATE fills SET fee = ? WHERE id = ?');
    runInTransaction(this.db, () => {
      for (const fee of fees) {
        if (!fee.id) continue;
        const total = Math.abs(sumFillFee(fee));
        upsertFee.run(fee.id, total);
        updateFill.run(total, fee.id);
      }
    });
  }

  ingestFills(
    fills: TradovateFill[],
    ctx: {
      ordersMap: Map<number, TradovateOrder>;
      contractsMap: Map<number, string>;
    },
  ): number {
    if (fills.length === 0) return 0;
    const selectFill = this.db.prepare('SELECT account_id, contract_name, fee FROM fills WHERE id = ?');
    const selectFee = this.db.prepare('SELECT total_fee FROM fill_fees WHERE fill_id = ?');
    const upsertFill = this.db.prepare(`
      INSERT INTO fills (id, order_id, account_id, contract_id, contract_name, timestamp, trade_date, action, qty, price, fee)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        order_id = excluded.order_id,
        account_id = excluded.account_id,
        contract_id = excluded.contract_id,
        contract_name = excluded.contract_name,
        timestamp = excluded.timestamp,
        trade_date = excluded.trade_date,
        action = excluded.action,
        qty = excluded.qty,
        price = excluded.price,
        fee = excluded.fee
    `);

    let added = 0;
    runInTransaction(this.db, () => {
      for (const f of fills) {
        if (!f.id) continue;
        const existing = selectFill.get(f.id) as { account_id: number | null; contract_name: string; fee: number } | undefined;
        const feeRow = selectFee.get(f.id) as { total_fee: number } | undefined;
        const order = ctx.ordersMap.get(f.orderId);
        const contractName =
          ctx.contractsMap.get(f.contractId) ?? existing?.contract_name ?? `C#${f.contractId}`;
        const accountId = order?.accountId ?? existing?.account_id ?? null;
        const fee = feeRow?.total_fee ?? existing?.fee ?? 0;
        const tradeDate = formatTradeDateObj(f.tradeDate, f.timestamp);

        if (!existing) added++;
        upsertFill.run(
          f.id,
          f.orderId,
          accountId,
          f.contractId,
          contractName,
          f.timestamp,
          tradeDate,
          f.action,
          f.qty,
          f.price,
          fee,
        );
      }
    });
    return added;
  }

  ingestFillPairs(
    pairs: TradovateFillPair[],
    ctx: {
      positionsMap: Map<number, TradovatePosition>;
      accountsMap: Map<number, TradovateAccount>;
      accountNicknames: Record<number, string>;
      contractsMap: Map<number, string>;
    },
  ): number {
    if (pairs.length === 0) return 0;
    const selectFill = this.db.prepare('SELECT * FROM fills WHERE id = ?');
    const selectTrade = this.db.prepare('SELECT account_id, account_name, symbol FROM trades WHERE id = ?');
    const upsertTrade = this.db.prepare(`
      INSERT INTO trades (
        id, position_id, account_id, account_name, contract_id, symbol, side, qty,
        entry_price, exit_price, entry_time, exit_time, trade_date,
        gross_pnl, fees, net_pnl, duration_sec, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        position_id = excluded.position_id,
        account_id = excluded.account_id,
        account_name = excluded.account_name,
        contract_id = excluded.contract_id,
        symbol = excluded.symbol,
        side = excluded.side,
        qty = excluded.qty,
        entry_price = excluded.entry_price,
        exit_price = excluded.exit_price,
        entry_time = excluded.entry_time,
        exit_time = excluded.exit_time,
        trade_date = excluded.trade_date,
        gross_pnl = excluded.gross_pnl,
        fees = excluded.fees,
        net_pnl = excluded.net_pnl,
        duration_sec = excluded.duration_sec,
        source = excluded.source
    `);

    let added = 0;
    runInTransaction(this.db, () => {
      for (const pair of pairs) {
        if (!pair.id) continue;
        const buyFillRow = selectFill.get(pair.buyFillId) as FillRow | undefined;
        const sellFillRow = selectFill.get(pair.sellFillId) as FillRow | undefined;
        const buyFill = buyFillRow ? mapFillRow(buyFillRow) : undefined;
        const sellFill = sellFillRow ? mapFillRow(sellFillRow) : undefined;
        const existingTrade = selectTrade.get(pair.id) as
          | { account_id: number | null; account_name: string; symbol: string }
          | undefined;

        const pos = ctx.positionsMap.get(pair.positionId);
        const accountId =
          buyFill?.accountId ??
          sellFill?.accountId ??
          pos?.accountId ??
          existingTrade?.account_id ??
          null;
        const acc = accountId !== null ? ctx.accountsMap.get(accountId) : undefined;
        const accountName =
          (accountId !== null ? ctx.accountNicknames[accountId] : undefined) ||
          acc?.name ||
          existingTrade?.account_name ||
          (accountId !== null ? `Account ${accountId}` : 'Unknown');

        const contractId = buyFill?.contractId ?? sellFill?.contractId ?? pos?.contractId ?? 0;
        const contractName =
          buyFill?.contractName ??
          sellFill?.contractName ??
          (contractId ? ctx.contractsMap.get(contractId) : undefined) ??
          existingTrade?.symbol ??
          'UNKNOWN';

        const buyTime = buyFill?.timestamp ?? new Date().toISOString();
        const sellTime = sellFill?.timestamp ?? new Date().toISOString();
        const isLong = buyTime <= sellTime;
        const entryTime = isLong ? buyTime : sellTime;
        const exitTime = isLong ? sellTime : buyTime;
        const entryPrice = isLong ? pair.buyPrice : pair.sellPrice;
        const exitPrice = isLong ? pair.sellPrice : pair.buyPrice;
        const tradeDate = (isLong ? sellFill?.tradeDate : buyFill?.tradeDate) ?? exitTime.slice(0, 10);

        const multiplier = this.inferMultiplier(contractName);
        const grossPnl = (pair.sellPrice - pair.buyPrice) * pair.qty * multiplier;
        const fees = (buyFill?.fee ?? 0) + (sellFill?.fee ?? 0);
        const netPnl = grossPnl - fees;
        const durationSec = Math.max(
          0,
          Math.round((new Date(exitTime).getTime() - new Date(entryTime).getTime()) / 1000),
        );
        const symbol = getRootSymbol(contractName) || contractName;

        if (!existingTrade) added++;
        upsertTrade.run(
          pair.id,
          pair.positionId,
          accountId,
          accountName,
          contractId,
          symbol,
          isLong ? 'Long' : 'Short',
          pair.qty,
          entryPrice,
          exitPrice,
          entryTime,
          exitTime,
          tradeDate,
          grossPnl,
          fees,
          netPnl,
          durationSec,
          'tradovate-pair',
        );
      }
    });
    return added;
  }

  ingestCashBalance(
    cb: TradovateCashBalance,
    ctx: { accountsMap: Map<number, TradovateAccount>; accountNicknames: Record<number, string> },
  ): void {
    if (!cb.accountId) return;
    const date = new Date().toISOString().slice(0, 10);
    const key = `${cb.accountId}:${date}`;
    const acc = ctx.accountsMap.get(cb.accountId);
    const accountName = ctx.accountNicknames[cb.accountId] || acc?.name || `Account ${cb.accountId}`;

    const prev = this.db.prepare('SELECT realized_pnl, fees, balance, trades_count FROM daily_snapshots WHERE key = ?').get(key) as
      | { realized_pnl: number; fees: number; balance: number | null; trades_count: number }
      | undefined;

    const countRow = this.db
      .prepare('SELECT COUNT(*) as cnt FROM trades WHERE account_id = ? AND trade_date = ?')
      .get(cb.accountId, date) as { cnt: number };

    const realizedPnL = typeof cb.realizedPnL === 'number' ? cb.realizedPnL : prev?.realized_pnl ?? 0;
    const balance = typeof cb.amount === 'number' ? cb.amount : prev?.balance ?? null;
    const tradesCount = Math.max(prev?.trades_count ?? 0, countRow?.cnt ?? 0);

    this.db
      .prepare(`
        INSERT INTO daily_snapshots (key, date, account_id, account_name, realized_pnl, fees, balance, trades_count, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          account_name = excluded.account_name,
          realized_pnl = excluded.realized_pnl,
          balance = excluded.balance,
          trades_count = excluded.trades_count,
          updated_at = excluded.updated_at
      `)
      .run(key, date, cb.accountId, accountName, realizedPnL, prev?.fees ?? 0, balance, tradesCount, new Date().toISOString());
  }

  ingestCashBalanceLogs(
    logs: TradovateCashBalanceLog[],
    ctx: { accountsMap: Map<number, TradovateAccount>; accountNicknames: Record<number, string> },
  ): number {
    if (logs.length === 0) return 0;
    const checkSeen = this.db.prepare('SELECT 1 FROM cash_balance_logs_seen WHERE id = ?');
    const insertSeen = this.db.prepare('INSERT INTO cash_balance_logs_seen (id) VALUES (?)');
    const selectTrade = this.db.prepare('SELECT fees FROM trades WHERE id = ?');
    const updateTradePnl = this.db.prepare("UPDATE trades SET gross_pnl = ?, net_pnl = ?, source = 'tradovate-log' WHERE id = ?");
    const selectSnap = this.db.prepare('SELECT * FROM daily_snapshots WHERE key = ?');
    const upsertSnap = this.db.prepare(`
      INSERT INTO daily_snapshots (key, date, account_id, account_name, realized_pnl, fees, balance, trades_count, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        account_name = excluded.account_name,
        realized_pnl = excluded.realized_pnl,
        fees = excluded.fees,
        balance = excluded.balance,
        trades_count = excluded.trades_count,
        updated_at = excluded.updated_at
    `);

    let added = 0;
    runInTransaction(this.db, () => {
      for (const log of logs) {
        if (!log.id) continue;
        const logKey = String(log.id);
        if (checkSeen.get(logKey)) continue;
        insertSeen.run(logKey);
        added++;

        if (log.fillPairId && log.cashChangeType === 'TradePaired') {
          const trade = selectTrade.get(log.fillPairId) as { fees: number } | undefined;
          if (trade) {
            updateTradePnl.run(log.delta, log.delta - trade.fees, log.fillPairId);
          }
        }

        const date = formatTradeDateObj(log.tradeDate, log.timestamp);
        const snapKey = `${log.accountId}:${date}`;
        const acc = ctx.accountsMap.get(log.accountId);
        const accountName = ctx.accountNicknames[log.accountId] || acc?.name || `Account ${log.accountId}`;
        const existing = selectSnap.get(snapKey) as DailySnapshotRow | undefined;
        const isFee =
          log.cashChangeType === 'Commission' ||
          log.cashChangeType === 'ClearingFee' ||
          log.cashChangeType === 'ExchangeFee' ||
          log.cashChangeType === 'NfaFee' ||
          log.cashChangeType === 'BrokerageFee' ||
          log.cashChangeType === 'IPFee' ||
          log.cashChangeType === 'OrderRoutingFee';

        if (!existing) {
          upsertSnap.run(
            snapKey,
            date,
            log.accountId,
            accountName,
            typeof log.realizedPnL === 'number' ? log.realizedPnL : 0,
            isFee ? Math.abs(log.delta) : 0,
            typeof log.amount === 'number' ? log.amount : null,
            log.cashChangeType === 'TradePaired' ? 1 : 0,
            log.timestamp,
          );
        } else {
          const fees = existing.fees + (isFee ? Math.abs(log.delta) : 0);
          const tradesCount = existing.trades_count + (log.cashChangeType === 'TradePaired' ? 1 : 0);
          let realizedPnL = existing.realized_pnl;
          let balance = existing.balance;
          let updatedAt = existing.updated_at;
          if (log.timestamp >= existing.updated_at) {
            if (typeof log.realizedPnL === 'number') realizedPnL = log.realizedPnL;
            if (typeof log.amount === 'number') balance = log.amount;
            updatedAt = log.timestamp;
          }
          upsertSnap.run(snapKey, date, log.accountId, accountName, realizedPnL, fees, balance, tradesCount, updatedAt);
        }
      }
    });
    return added;
  }

  exportBackup(): AnalyticsStoreFile {
    const fills: Record<string, StoredFill> = {};
    for (const r of this.db.prepare('SELECT * FROM fills').all() as unknown as FillRow[]) {
      fills[String(r.id)] = mapFillRow(r);
    }

    const fillFees: Record<string, number> = {};
    for (const r of this.db.prepare('SELECT fill_id, total_fee FROM fill_fees').all() as Array<{
      fill_id: number;
      total_fee: number;
    }>) {
      fillFees[String(r.fill_id)] = r.total_fee;
    }

    const trades: Record<string, StoredTrade> = {};
    for (const r of this.db.prepare('SELECT * FROM trades').all() as unknown as TradeRow[]) {
      trades[String(r.id)] = mapTradeRow(r);
    }

    const dailySnapshots: Record<string, StoredDailyAccountSnapshot> = {};
    for (const r of this.db.prepare('SELECT * FROM daily_snapshots').all() as unknown as DailySnapshotRow[]) {
      dailySnapshots[r.key] = mapSnapshotRow(r);
    }

    const cashBalanceLogsSeen: Record<string, boolean> = {};
    for (const r of this.db.prepare('SELECT id FROM cash_balance_logs_seen').all() as Array<{ id: string }>) {
      cashBalanceLogsSeen[r.id] = true;
    }

    const contractMultipliers: Record<string, number> = {};
    for (const r of this.db.prepare('SELECT symbol, multiplier FROM contract_multipliers').all() as Array<{
      symbol: string;
      multiplier: number;
    }>) {
      contractMultipliers[r.symbol] = r.multiplier;
    }

    return {
      version: 1,
      consistencyTargetPct: this.getConsistencyTarget(),
      lastSyncedAt: this.getMeta('lastSyncedAt'),
      fills,
      fillFees,
      trades,
      dailySnapshots,
      cashBalanceLogsSeen,
      contractMultipliers,
    };
  }

  importBackup(payload: Partial<AnalyticsStoreFile>): { importedTrades: number; importedSnapshots: number } {
    let importedTrades = 0;
    let importedSnapshots = 0;

    runInTransaction(this.db, () => {
      if (payload.contractMultipliers && typeof payload.contractMultipliers === 'object') {
        const stmt = this.db.prepare(
          'INSERT OR IGNORE INTO contract_multipliers (symbol, multiplier) VALUES (?, ?)',
        );
        for (const [sym, mult] of Object.entries(payload.contractMultipliers)) {
          if (typeof mult === 'number' && mult > 0) stmt.run(sym, mult);
        }
      }

      if (payload.fillFees && typeof payload.fillFees === 'object') {
        const stmt = this.db.prepare('INSERT OR IGNORE INTO fill_fees (fill_id, total_fee) VALUES (?, ?)');
        for (const [idStr, total] of Object.entries(payload.fillFees)) {
          const id = Number(idStr);
          if (Number.isFinite(id) && typeof total === 'number') stmt.run(id, total);
        }
      }

      if (payload.fills && typeof payload.fills === 'object') {
        const stmt = this.db.prepare(`
          INSERT OR IGNORE INTO fills (id, order_id, account_id, contract_id, contract_name, timestamp, trade_date, action, qty, price, fee)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const v of Object.values(payload.fills)) {
          if (v && typeof v.id === 'number' && Number.isFinite(v.id)) {
            stmt.run(
              v.id,
              typeof v.orderId === 'number' ? v.orderId : 0,
              v.accountId ?? null,
              typeof v.contractId === 'number' ? v.contractId : 0,
              typeof v.contractName === 'string' ? v.contractName : 'UNKNOWN',
              typeof v.timestamp === 'string' ? v.timestamp : new Date().toISOString(),
              typeof v.tradeDate === 'string' ? v.tradeDate : new Date().toISOString().slice(0, 10),
              v.action === 'Sell' ? 'Sell' : 'Buy',
              typeof v.qty === 'number' ? v.qty : 0,
              typeof v.price === 'number' ? v.price : 0,
              typeof v.fee === 'number' ? v.fee : 0,
            );
          }
        }
      }

      if (payload.trades && typeof payload.trades === 'object') {
        const stmt = this.db.prepare(`
          INSERT OR IGNORE INTO trades (
            id, position_id, account_id, account_name, contract_id, symbol, side, qty,
            entry_price, exit_price, entry_time, exit_time, trade_date,
            gross_pnl, fees, net_pnl, duration_sec, source
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const v of Object.values(payload.trades)) {
          if (v && typeof v.id === 'number' && Number.isFinite(v.id)) {
            const info = stmt.run(
              v.id,
              typeof v.positionId === 'number' ? v.positionId : 0,
              v.accountId ?? null,
              typeof v.accountName === 'string' ? v.accountName : 'Unknown',
              typeof v.contractId === 'number' ? v.contractId : 0,
              typeof v.symbol === 'string' ? v.symbol : 'UNKNOWN',
              v.side === 'Short' ? 'Short' : 'Long',
              typeof v.qty === 'number' ? v.qty : 0,
              typeof v.entryPrice === 'number' ? v.entryPrice : 0,
              typeof v.exitPrice === 'number' ? v.exitPrice : 0,
              typeof v.entryTime === 'string' ? v.entryTime : new Date().toISOString(),
              typeof v.exitTime === 'string' ? v.exitTime : new Date().toISOString(),
              typeof v.tradeDate === 'string' ? v.tradeDate : new Date().toISOString().slice(0, 10),
              typeof v.grossPnl === 'number' ? v.grossPnl : 0,
              typeof v.fees === 'number' ? v.fees : 0,
              typeof v.netPnl === 'number' ? v.netPnl : 0,
              typeof v.durationSec === 'number' ? v.durationSec : 0,
              v.source === 'tradovate-log' ? 'tradovate-log' : 'tradovate-pair',
            );
            if (info.changes > 0) importedTrades++;
          }
        }
      }

      if (payload.dailySnapshots && typeof payload.dailySnapshots === 'object') {
        const stmt = this.db.prepare(`
          INSERT OR IGNORE INTO daily_snapshots (key, date, account_id, account_name, realized_pnl, fees, balance, trades_count, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const v of Object.values(payload.dailySnapshots)) {
          if (v && v.key && v.date) {
            const info = stmt.run(
              v.key,
              v.date,
              v.accountId,
              v.accountName,
              v.realizedPnL ?? 0,
              v.fees ?? 0,
              v.balance ?? null,
              v.tradesCount ?? 0,
              v.updatedAt ?? new Date().toISOString(),
            );
            if (info.changes > 0) importedSnapshots++;
          }
        }
      }

      if (payload.cashBalanceLogsSeen && typeof payload.cashBalanceLogsSeen === 'object') {
        const stmt = this.db.prepare('INSERT OR IGNORE INTO cash_balance_logs_seen (id) VALUES (?)');
        for (const [id, seen] of Object.entries(payload.cashBalanceLogsSeen)) {
          if (seen) stmt.run(id);
        }
      }

      if (typeof payload.consistencyTargetPct === 'number') {
        this.setConsistencyTarget(payload.consistencyTargetPct);
      }
    });

    return { importedTrades, importedSnapshots };
  }

  query(q: AnalyticsQuery = {}): AnalyticsResponse {
    const tradeWhere: string[] = [];
    const tradeParams: Array<string | number> = [];
    if (q.accountId) {
      tradeWhere.push('account_id = ?');
      tradeParams.push(q.accountId);
    }
    if (q.from) {
      tradeWhere.push('trade_date >= ?');
      tradeParams.push(q.from);
    }
    if (q.to) {
      tradeWhere.push('trade_date <= ?');
      tradeParams.push(q.to);
    }
    const tradeSql = `SELECT * FROM trades${tradeWhere.length ? ` WHERE ${tradeWhere.join(' AND ')}` : ''} ORDER BY exit_time DESC`;
    const allTrades = (this.db.prepare(tradeSql).all(...tradeParams) as unknown as TradeRow[]).map(mapTradeRow);

    const dayMap = new Map<
      string,
      { grossPnl: number; fees: number; netPnl: number; trades: number; wins: number; losses: number }
    >();
    for (const t of allTrades) {
      const cur = dayMap.get(t.tradeDate) ?? { grossPnl: 0, fees: 0, netPnl: 0, trades: 0, wins: 0, losses: 0 };
      cur.grossPnl += t.grossPnl;
      cur.fees += t.fees;
      cur.netPnl += t.netPnl;
      cur.trades += 1;
      if (t.netPnl > 0) cur.wins += 1;
      else if (t.netPnl < 0) cur.losses += 1;
      dayMap.set(t.tradeDate, cur);
    }

    const snapWhere: string[] = [];
    const snapParams: Array<string | number> = [];
    if (q.accountId) {
      snapWhere.push('account_id = ?');
      snapParams.push(q.accountId);
    }
    if (q.from) {
      snapWhere.push('date >= ?');
      snapParams.push(q.from);
    }
    if (q.to) {
      snapWhere.push('date <= ?');
      snapParams.push(q.to);
    }
    const snapSql = `SELECT * FROM daily_snapshots${snapWhere.length ? ` WHERE ${snapWhere.join(' AND ')}` : ''}`;
    const snapshots = (this.db.prepare(snapSql).all(...snapParams) as unknown as DailySnapshotRow[]).map(mapSnapshotRow);

    for (const snap of snapshots) {
      if (!dayMap.has(snap.date) && (snap.realizedPnL !== 0 || snap.tradesCount > 0)) {
        dayMap.set(snap.date, {
          grossPnl: snap.realizedPnL,
          fees: snap.fees,
          netPnl: snap.realizedPnL - snap.fees,
          trades: snap.tradesCount,
          wins: snap.realizedPnL > 0 ? 1 : 0,
          losses: snap.realizedPnL < 0 ? 1 : 0,
        });
      }
    }

    const sortedDates = Array.from(dayMap.keys()).sort();
    let cumulative = 0;
    let peak = 0;
    let maxDrawdown = 0;
    let currentDrawdown = 0;

    const dailySeries: DailyAnalyticsPoint[] = sortedDates.map((date) => {
      const d = dayMap.get(date)!;
      cumulative += d.netPnl;
      if (cumulative > peak) peak = cumulative;
      const dd = peak - cumulative;
      if (dd > maxDrawdown) maxDrawdown = dd;
      currentDrawdown = dd;
      return {
        date,
        tradesCount: d.trades,
        wins: d.wins,
        losses: d.losses,
        grossPnl: d.grossPnl,
        fees: d.fees,
        netPnl: d.netPnl,
        cumulativePnl: cumulative,
        drawdown: dd,
      };
    });

    let grossProfit = 0;
    let grossLoss = 0;
    let winningTrades = 0;
    let losingTrades = 0;
    let totalGross = 0;
    let totalFees = 0;
    let totalContracts = 0;

    const instMap = new Map<string, InstrumentAnalyticsRow>();
    for (const t of allTrades) {
      totalGross += t.grossPnl;
      totalFees += t.fees;
      totalContracts += t.qty;
      if (t.netPnl > 0) {
        winningTrades++;
        grossProfit += t.netPnl;
      } else if (t.netPnl < 0) {
        losingTrades++;
        grossLoss += Math.abs(t.netPnl);
      }

      const inst = instMap.get(t.symbol) ?? {
        symbol: t.symbol,
        trades: 0,
        contracts: 0,
        wins: 0,
        losses: 0,
        winRate: 0,
        grossPnl: 0,
        fees: 0,
        netPnl: 0,
      };
      inst.trades += 1;
      inst.contracts += t.qty;
      if (t.netPnl > 0) inst.wins += 1;
      else if (t.netPnl < 0) inst.losses += 1;
      inst.grossPnl += t.grossPnl;
      inst.fees += t.fees;
      inst.netPnl += t.netPnl;
      instMap.set(t.symbol, inst);
    }

    const byInstrument = Array.from(instMap.values())
      .map((row) => ({
        ...row,
        winRate: row.trades > 0 ? (row.wins / row.trades) * 100 : 0,
      }))
      .sort((a, b) => b.netPnl - a.netPnl);

    const totalTrades = allTrades.length;
    const netPnl = allTrades.length > 0 ? totalGross - totalFees : cumulative;
    const grossPnl = allTrades.length > 0 ? totalGross : dailySeries.reduce((s, d) => s + d.grossPnl, 0);
    if (allTrades.length === 0) {
      totalFees = dailySeries.reduce((s, d) => s + d.fees, 0);
    }

    const winRate = totalTrades > 0 ? (winningTrades / totalTrades) * 100 : 0;
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? null : 0;
    const avgWin = winningTrades > 0 ? grossProfit / winningTrades : 0;
    const avgLoss = losingTrades > 0 ? grossLoss / losingTrades : 0;
    const expectancy = totalTrades > 0 ? netPnl / totalTrades : 0;

    const tradingDays = dailySeries.length;
    const winningDays = dailySeries.filter((d) => d.netPnl > 0).length;
    const dayWinRate = tradingDays > 0 ? (winningDays / tradingDays) * 100 : 0;
    const bestDayPnl = tradingDays > 0 ? Math.max(...dailySeries.map((d) => d.netPnl)) : 0;
    const worstDayPnl = tradingDays > 0 ? Math.min(...dailySeries.map((d) => d.netPnl)) : 0;

    const consistencyTargetPct = this.getConsistencyTarget();
    const consistencyPct = netPnl > 0 && bestDayPnl > 0 ? (bestDayPnl / netPnl) * 100 : null;
    const consistencyPass = consistencyPct === null ? true : consistencyPct <= consistencyTargetPct;
    const requiredTotalForConsistency = bestDayPnl > 0 ? bestDayPnl / (consistencyTargetPct / 100) : 0;
    const additionalProfitNeeded =
      netPnl > 0 && bestDayPnl > 0 && !consistencyPass
        ? Math.max(0, requiredTotalForConsistency - netPnl)
        : 0;

    const countOf = (table: string) =>
      (this.db.prepare(`SELECT COUNT(*) as cnt FROM ${table}`).get() as { cnt: number }).cnt;

    return {
      kpis: {
        netPnl,
        grossPnl,
        totalFees,
        totalTrades,
        winningTrades,
        losingTrades,
        winRate,
        profitFactor,
        avgWin,
        avgLoss,
        expectancy,
        maxDrawdown,
        currentDrawdown,
        totalContracts,
        tradingDays,
        winningDays,
        dayWinRate,
        bestDayPnl,
        worstDayPnl,
        consistencyPct,
        consistencyTargetPct,
        consistencyPass,
        additionalProfitNeeded,
      },
      dailySeries,
      byInstrument,
      trades: allTrades,
      syncMeta: {
        lastSyncedAt: this.getMeta('lastSyncedAt'),
        storedFills: countOf('fills'),
        storedTrades: countOf('trades'),
        storedDailySnapshots: countOf('daily_snapshots'),
        storedLogs: countOf('cash_balance_logs_seen'),
      },
    };
  }
}
