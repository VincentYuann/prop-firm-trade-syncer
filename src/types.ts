export type TradovateEnv = 'demo' | 'live';

/** Branded semantic primitive types for internal boundary safety. */
export type AccountId = number & { readonly __brand: 'AccountId' };
export type OrderId = number & { readonly __brand: 'OrderId' };
export type ContractId = number & { readonly __brand: 'ContractId' };

export function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export function isAccountId(value: unknown): value is AccountId {
  return isPositiveInt(value);
}

export function isOrderId(value: unknown): value is OrderId {
  return isPositiveInt(value);
}

export function isContractId(value: unknown): value is ContractId {
  return isPositiveInt(value);
}

export function parseAccountId(value: unknown): AccountId {
  if (!isAccountId(value)) throw new Error(`Invalid AccountId: ${String(value)}`);
  return value;
}

export function parseOrderId(value: unknown): OrderId {
  if (!isOrderId(value)) throw new Error(`Invalid OrderId: ${String(value)}`);
  return value;
}

export function parseContractId(value: unknown): ContractId {
  if (!isContractId(value)) throw new Error(`Invalid ContractId: ${String(value)}`);
  return value;
}

export interface TradovateAccount {
  id: number;
  name: string;
  userId: number;
  accountType?: string;
  active?: boolean;
  clearingHouseId?: number;
  riskCategoryId?: number;
  autoLiqProfileId?: number;
  marginAccountType?: string;
  legalStatus?: string;
}

export interface CapturedAuth {
  env: TradovateEnv;
  restBaseUrl: string;
  wsUrl: string;
  accessToken: string;
  observedFrom: string;
}

export interface SavedTokenFile {
  env: TradovateEnv;
  restBaseUrl: string;
  wsUrl: string;
  accessToken: string;
  expirationTime: string | null;
  userId: number | null;
  username: string | null;
  accounts: Array<Pick<TradovateAccount, 'id' | 'name' | 'accountType' | 'active'>>;
  wsVerified: boolean;
  capturedAt: string;
}

export interface SavedTokenStore {
  connections: SavedTokenFile[];
}

export type OrderAction = 'Buy' | 'Sell';
export type OrderType =
  | 'Market'
  | 'Limit'
  | 'Stop'
  | 'StopLimit'
  | 'LimitIfTouched'
  | 'MIT'
  | 'MarketLimit'
  | 'MarketStopWithProtection'
  | 'MarketWithProtection'
  | 'QTS'
  | 'TrailingStop'
  | 'TrailingStopLimit';
export type TimeInForce = 'Day' | 'GTC' | 'IOC' | 'FOK' | 'GTD';
export type OrderStatus =
  | 'Canceled'
  | 'Completed'
  | 'DoneForDay'
  | 'Expired'
  | 'Filled'
  | 'PendingCancel'
  | 'PendingNew'
  | 'PendingReplace'
  | 'Rejected'
  | 'Suspended'
  | 'Unknown'
  | 'Working';

export type PropsEventType = 'Created' | 'Updated' | 'Deleted';

export interface TradovateOrder {
  id: number;
  accountId: number;
  contractId: number;
  action: OrderAction;
  ordStatus: OrderStatus;
  orderType?: OrderType;
  orderQty?: number;
  cumQty?: number;
  price?: number;
  stopPrice?: number;
  timeInForce?: TimeInForce;
  clOrdId?: string;
  parentId?: number;
  text?: string;
  timestamp?: string;
}

export interface TradovateOrderVersion {
  id: number;
  orderId: number;
  orderQty?: number;
  orderType?: OrderType;
  price?: number;
  stopPrice?: number;
  timeInForce?: TimeInForce;
  text?: string;
  timestamp?: string;
}

export interface TradovateExecutionReport {
  id?: number;
  orderId?: number;
  accountId?: number;
  cumQty?: number;
  lastQty?: number;
  ordStatus?: OrderStatus;
  action?: OrderAction;
  contractId?: number;
  price?: number;
  stopPrice?: number;
  text?: string;
  timestamp?: string;
}

export interface TradovatePosition {
  id: number;
  accountId: number;
  contractId: number;
  netPos: number;
  netPrice?: number;
}

export interface TradovateContract {
  id: number;
  name: string;
}

export interface TradovateCashBalance {
  id?: number;
  accountId: number;
  amount?: number;
  realizedPnL?: number;
  weekRealizedPnL?: number;
}

export interface TradovateAutoLiq {
  id?: number;
  accountId?: number;
  changesLocked?: boolean;
  trailingMaxDrawdown?: number;
  trailingMaxDrawdownLimit?: number;
  trailingMaxDrawdownMode?: string;
  dailyLossAutoLiq?: number;
  dailyProfitAutoLiq?: number;
}

export interface TradovateRiskStatus {
  id?: number;
  accountId?: number;
  adminAlert?: boolean;
  adminAction?: string;
  liquidateOnly?: boolean;
  status?: string;
}

export interface TradovateFill {
  id: number;
  orderId: number;
  contractId: number;
  timestamp: string;
  tradeDate?: { year: number; month: number; day: number };
  action: OrderAction;
  qty: number;
  price: number;
  active?: boolean;
  finallyPaired?: number;
}

export interface TradovateFillFee {
  id: number;
  clearingFee?: number;
  exchangeFee?: number;
  nfaFee?: number;
  brokerageFee?: number;
  ipFee?: number;
  commission?: number;
  orderRoutingFee?: number;
}

export interface TradovateFillPair {
  id: number;
  positionId: number;
  buyFillId: number;
  sellFillId: number;
  qty: number;
  buyPrice: number;
  sellPrice: number;
  active?: boolean;
}

export interface TradovateProduct {
  id: number;
  name: string;
  valuePerPoint?: number;
  tickSize?: number;
}

export interface TradovateCashBalanceLog {
  id: number;
  accountId: number;
  timestamp: string;
  tradeDate?: { year: number; month: number; day: number };
  amount: number;
  realizedPnL?: number;
  cashChangeType: string;
  fillPairId?: number;
  fillId?: number;
  delta: number;
  comment?: string;
}

/** Discriminated union of Tradovate WebSocket `props` events. */
export type TradovatePropsEvent =
  | {
      entityType: 'account';
      eventType: PropsEventType;
      entity: Partial<TradovateAccount> & { id: number };
    }
  | {
      entityType: 'contract';
      eventType: PropsEventType;
      entity: Partial<TradovateContract> & { id: number };
    }
  | {
      entityType: 'order';
      eventType: PropsEventType;
      entity: Partial<TradovateOrder> & { id: number };
    }
  | {
      entityType: 'orderVersion';
      eventType: PropsEventType;
      entity: Partial<TradovateOrderVersion> & { orderId: number };
    }
  | {
      entityType: 'executionReport';
      eventType: PropsEventType;
      entity: TradovateExecutionReport;
    }
  | {
      entityType: 'position';
      eventType: PropsEventType;
      entity: Partial<TradovatePosition> & { id?: number; contractId?: number };
    }
  | {
      entityType: 'cashBalance';
      eventType: PropsEventType;
      entity: Partial<TradovateCashBalance> & { accountId: number };
    }
  | {
      entityType: 'fill';
      eventType: PropsEventType;
      entity: TradovateFill;
    }
  | {
      entityType: 'fillFee';
      eventType: PropsEventType;
      entity: TradovateFillFee;
    }
  | {
      entityType: 'fillPair';
      eventType: PropsEventType;
      entity: TradovateFillPair;
    }
  | {
      entityType: 'accountRiskStatus';
      eventType: PropsEventType;
      entity: TradovateRiskStatus;
    }
  | {
      entityType: 'userAccountAutoLiq';
      eventType: PropsEventType;
      entity: TradovateAutoLiq;
    }
  | {
      entityType: 'permissionedAccountAutoLiq';
      eventType: PropsEventType;
      entity: TradovateAutoLiq;
    };

export interface SyncSnapshotData {
  accounts?: TradovateAccount[];
  orders?: TradovateOrder[];
  orderVersions?: TradovateOrderVersion[];
  positions?: TradovatePosition[];
  contracts?: TradovateContract[];
  products?: TradovateProduct[];
  fills?: TradovateFill[];
  fillFees?: TradovateFillFee[];
  fillPairs?: TradovateFillPair[];
  cashBalances?: TradovateCashBalance[];
  userAccountAutoLiqs?: TradovateAutoLiq[];
  permissionedAccountAutoLiqs?: TradovateAutoLiq[];
  accountRiskStatuses?: TradovateRiskStatus[];
}

/* Shared domain & API types used by both server and client. */

export interface SyncGroup {
  id: string;
  name: string;
  leaderAccountId: number | null;
  followers: Record<number, { enabled: boolean; ratio: number }>;
}

export interface AccountLockoutStatus {
  locked: boolean;
  expirationTime: string | null;
}

export interface RiskConfig {
  dllEnabled: boolean;
  dllLimit: number;
  dptEnabled: boolean;
  dptTarget: number;
  intradayLocked: boolean;
  intradayLockedUntil?: number;
  sessionLocked: boolean;
  lockReason: string;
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
