export type TradovateEnv = 'demo' | 'live';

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
  accounts: Array<{
    id: number;
    name: string;
    accountType?: string;
    active?: boolean;
  }>;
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
  | 'Expired'
  | 'Filled'
  | 'PendingCancel'
  | 'PendingNew'
  | 'PendingReplace'
  | 'Rejected'
  | 'Suspended'
  | 'Unknown'
  | 'Working';

export interface TradovateOrder {
  id: number;
  accountId: number;
  contractId: number;
  action: OrderAction;
  ordStatus: string;
  orderType?: OrderType;
  orderQty?: number;
  cumQty?: number;
  price?: number;
  stopPrice?: number;
  timeInForce?: TimeInForce;
  clOrdId?: string;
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

export interface TradovatePropsEvent {
  entityType: string;
  eventType: 'Created' | 'Updated' | 'Deleted';
  entity: Record<string, unknown>;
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

