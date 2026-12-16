export type NavTab = 'cockpit' | 'connections' | 'risk' | 'calendar';

export interface AccountView {
  id: number;
  name: string;
  nickname: string;
  accountType?: string;
  active?: boolean;
  cashBalance: number;
  realizedPnL: number;
  autoLiq: {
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
