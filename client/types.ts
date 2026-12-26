import type {
  AccountLockoutStatus,
  AnalyticsResponse,
  DailyAnalyticsPoint,
  InstrumentAnalyticsRow,
  OrderAction,
  OrderStatus,
  RiskConfig,
  StoredTrade,
  SyncGroup,
  TradovateAutoLiq,
  TradovateEnv,
  TradovateRiskStatus,
} from '../src/types';

export type {
  AnalyticsResponse,
  DailyAnalyticsPoint,
  InstrumentAnalyticsRow,
  RiskConfig,
  StoredTrade as AnalyticsTrade,
  SyncGroup,
};

export type NavTab = 'cockpit' | 'analytics' | 'connections' | 'risk' | 'calendar';

export interface AccountView {
  id: number;
  name: string;
  nickname: string;
  accountType?: string;
  active?: boolean;
  cashBalance: number;
  realizedPnL: number;
  autoLiq: Omit<TradovateAutoLiq, 'id' | 'accountId'> | null;
  riskStatus: Omit<TradovateRiskStatus, 'id' | 'accountId'> | null;
  lockout: AccountLockoutStatus | null;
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
  action: OrderAction;
  ordStatus: OrderStatus;
  orderType: string;
  orderQty: number;
  price?: number;
  stopPrice?: number;
  timestamp?: string;
}

export interface ConnectionView {
  key: string;
  username: string | null;
  env: TradovateEnv;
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
    env: TradovateEnv | null;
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
  failsafe: boolean;
  risk: RiskConfig;
  logs: Array<{ time: string; message: string }>;
  alerts: SyncAlert[];
}

export interface SyncAlert {
  id: string;
  time: string;
  level: 'warn' | 'error';
  title: string;
  message: string;
  accountName?: string;
}

export interface AccountSizingLimit {
  active: boolean;
  totalBy?: string;
  longLimit?: number | null;
  shortLimit?: number | null;
  exposedLimit?: number | null;
  maxOpeningOrderQty?: number | null;
  maxClosingOrderQty?: number | null;
}

export interface AccountSizingLimitsResponse {
  accountId: number;
  limits: AccountSizingLimit[];
}

export interface CalendarItem {
  title: string;
  country: string;
  date: string;
  impact: string;
  forecast: string;
  previous: string;
}
