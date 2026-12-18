export type NavTab = 'cockpit' | 'analytics' | 'connections' | 'risk' | 'calendar';

export interface AccountView {
  id: number;
  name: string;
  nickname: string;
  accountType?: string;
  active?: boolean;
  cashBalance: number;
  realizedPnL: number;
  autoLiq: {
    changesLocked?: boolean;
    trailingMaxDrawdown?: number;
    trailingMaxDrawdownLimit?: number;
    trailingMaxDrawdownMode?: string;
    dailyLossAutoLiq?: number;
    dailyProfitAutoLiq?: number;
  } | null;
  riskStatus: {
    adminAlert?: boolean;
    liquidateOnly?: boolean;
    adminAction?: string;
    status?: string;
  } | null;
  lockout: {
    locked: boolean;
    expirationTime: string | null;
  } | null;
}

export interface PositionView {
  id: number;
  accountId: number;
  contractId: number;
  contractName: string;
  netPos: number;
  netPrice?: number;
}

export interface OrderView {
  id: number;
  accountId: number;
  contractId: number;
  contractName: string;
  action: 'Buy' | 'Sell';
  ordStatus: string;
  orderType: string;
  orderQty: number;
  price?: number;
  stopPrice?: number;
  timestamp?: string;
}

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

export interface ConnectionView {
  key: string;
  username: string | null;
  env: 'demo' | 'live';
  wsUrl: string;
  wsConnected: boolean;
  authConnecting: boolean;
  hasSavedCredentials?: boolean;
  expirationTime: string | null;
  lastError: string | null;
  accountIds: number[];
}

export interface AppState {
  connection: {
    hasToken: boolean;
    wsConnected: boolean;
    authConnecting: boolean;
    env: 'demo' | 'live' | null;
    wsUrl: string | null;
    restBaseUrl: string | null;
    username: string | null;
    userId: number | null;
    expirationTime: string | null;
    lastError: string | null;
  };
  connections: ConnectionView[];
  accounts: AccountView[];
  positions: PositionView[];
  orders: OrderView[];
  groups: SyncGroup[];
  activeGroupId: string;
  dryRun: boolean;
  failsafe: boolean;
  risk: RiskConfig;
  logs: Array<{ time: string; message: string }>;
}

export interface CalendarItem {
  title: string;
  country: string;
  date: string;
  impact: string;
  forecast: string;
  previous: string;
}

export interface AnalyticsTrade {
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
  trades: AnalyticsTrade[];
  syncMeta: {
    lastSyncedAt: string | null;
    storedFills: number;
    storedTrades: number;
    storedDailySnapshots: number;
    storedLogs: number;
  };
}
