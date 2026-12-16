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
