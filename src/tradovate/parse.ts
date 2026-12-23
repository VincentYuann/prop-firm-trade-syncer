import type {
  OrderAction,
  OrderStatus,
  PropsEventType,
  TradovateAccount,
  TradovateAutoLiq,
  TradovateCashBalance,
  TradovateContract,
  TradovateExecutionReport,
  TradovateFill,
  TradovateFillFee,
  TradovateFillPair,
  TradovateOrder,
  TradovateOrderVersion,
  TradovatePosition,
  TradovatePropsEvent,
  TradovateRiskStatus,
} from '../types.js';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const PROPS_EVENT_TYPES = new Set<PropsEventType>(['Created', 'Updated', 'Deleted']);

const ORDER_STATUSES = new Set<OrderStatus>([
  'Canceled',
  'Completed',
  'DoneForDay',
  'Expired',
  'Filled',
  'PendingCancel',
  'PendingNew',
  'PendingReplace',
  'Rejected',
  'Suspended',
  'Unknown',
  'Working',
]);

export function isPropsEventType(value: unknown): value is PropsEventType {
  return typeof value === 'string' && PROPS_EVENT_TYPES.has(value as PropsEventType);
}

export function isOrderAction(value: unknown): value is OrderAction {
  return value === 'Buy' || value === 'Sell';
}

export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === 'string' && ORDER_STATUSES.has(value as OrderStatus);
}

export interface WsFrame {
  i?: number;
  s?: number;
  d?: unknown;
  e?: string;
}

export function parseWsFrames(rawJsonArray: string): WsFrame[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonArray);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const frames: WsFrame[] = [];
  for (const item of parsed) {
    if (!isRecord(item)) continue;
    frames.push({
      i: typeof item.i === 'number' ? item.i : undefined,
      s: typeof item.s === 'number' ? item.s : undefined,
      d: item.d,
      e: typeof item.e === 'string' ? item.e : undefined,
    });
  }
  return frames;
}

export function isTradovateAccount(value: unknown): value is TradovateAccount {
  return (
    isRecord(value) &&
    typeof value.id === 'number' &&
    typeof value.name === 'string' &&
    typeof value.userId === 'number'
  );
}

export function parseTradovateAccounts(value: unknown): TradovateAccount[] | null {
  if (!Array.isArray(value)) return null;
  const accounts: TradovateAccount[] = [];
  for (const item of value) {
    if (!isTradovateAccount(item)) return null;
    accounts.push(item);
  }
  return accounts;
}

/**
 * Validates and narrows an untyped WebSocket `props` payload into a discriminated
 * `TradovatePropsEvent`, returning `null` for unsupported entity types or malformed payloads.
 */
export function parseTradovatePropsEvent(value: unknown): TradovatePropsEvent | null {
  if (!isRecord(value)) return null;
  const { entityType, eventType, entity } = value;
  if (!isPropsEventType(eventType) || !isRecord(entity)) return null;

  switch (entityType) {
    case 'account':
      if (typeof entity.id !== 'number') return null;
      return {
        entityType,
        eventType,
        entity: entity as Partial<TradovateAccount> & { id: number },
      };
    case 'contract':
      if (typeof entity.id !== 'number') return null;
      return {
        entityType,
        eventType,
        entity: entity as Partial<TradovateContract> & { id: number },
      };
    case 'order':
      if (typeof entity.id !== 'number') return null;
      return {
        entityType,
        eventType,
        entity: entity as Partial<TradovateOrder> & { id: number },
      };
    case 'orderVersion':
      if (typeof entity.orderId !== 'number') return null;
      return {
        entityType,
        eventType,
        entity: entity as Partial<TradovateOrderVersion> & { orderId: number },
      };
    case 'executionReport':
    case 'ExecutionReport':
      return {
        entityType: 'executionReport',
        eventType,
        entity: entity as TradovateExecutionReport,
      };
    case 'position':
      return {
        entityType,
        eventType,
        entity: entity as Partial<TradovatePosition> & { id?: number; contractId?: number },
      };
    case 'cashBalance':
      if (typeof entity.accountId !== 'number') return null;
      return {
        entityType,
        eventType,
        entity: entity as Partial<TradovateCashBalance> & { accountId: number },
      };
    case 'fill':
      if (
        typeof entity.id !== 'number' ||
        typeof entity.orderId !== 'number' ||
        typeof entity.contractId !== 'number' ||
        typeof entity.timestamp !== 'string' ||
        !isOrderAction(entity.action) ||
        typeof entity.qty !== 'number' ||
        typeof entity.price !== 'number'
      ) {
        return null;
      }
      return { entityType, eventType, entity: entity as unknown as TradovateFill };
    case 'fillFee':
      if (typeof entity.id !== 'number') return null;
      return { entityType, eventType, entity: entity as unknown as TradovateFillFee };
    case 'fillPair':
      if (
        typeof entity.id !== 'number' ||
        typeof entity.positionId !== 'number' ||
        typeof entity.buyFillId !== 'number' ||
        typeof entity.sellFillId !== 'number' ||
        typeof entity.qty !== 'number' ||
        typeof entity.buyPrice !== 'number' ||
        typeof entity.sellPrice !== 'number'
      ) {
        return null;
      }
      return { entityType, eventType, entity: entity as unknown as TradovateFillPair };
    case 'accountRiskStatus':
      return { entityType, eventType, entity: entity as TradovateRiskStatus };
    case 'userAccountAutoLiq':
      return { entityType, eventType, entity: entity as TradovateAutoLiq };
    case 'permissionedAccountAutoLiq':
      return { entityType, eventType, entity: entity as TradovateAutoLiq };
    default:
      return null;
  }
}
