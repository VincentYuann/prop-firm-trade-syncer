import type { DatabaseSync } from 'node:sqlite';
import { getDatabase } from './db.js';
import { isRecord } from '../tradovate/parse.js';
import type { OrderType, TimeInForce } from '../types.js';

export interface PersistedMirroredOrder {
  masterOrderId: number;
  followerAccountId: number;
  followerOrderId?: number;
  contractId?: number;
  filledCopiedQty: number;
  canceled: boolean;
  lastSent?: {
    orderQty: number;
    orderType: OrderType;
    price?: number;
    stopPrice?: number;
    timeInForce: TimeInForce;
  };
}

export interface OrderAuditEntry {
  timestamp: string;
  accountId: number | null;
  orderId: number | null;
  eventType: string;
  entityType: string;
  ordStatus?: string | null;
  action?: string | null;
  contractId?: number | null;
  qty?: number | null;
  cumQty?: number | null;
  price?: number | null;
  stopPrice?: number | null;
  text?: string | null;
  rawJson?: string | null;
}

export interface SyncerPersistence {
  loadMappings(followerAccountId: number): PersistedMirroredOrder[];
  saveMapping(entry: PersistedMirroredOrder): void;
  appendAudit(entry: OrderAuditEntry): void;
}

function parseLastSent(raw: string | null): PersistedMirroredOrder['lastSent'] {
  if (!raw) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (
    !isRecord(parsed) ||
    typeof parsed.orderQty !== 'number' ||
    typeof parsed.orderType !== 'string' ||
    typeof parsed.timeInForce !== 'string'
  ) {
    return undefined;
  }
  return {
    orderQty: parsed.orderQty,
    orderType: parsed.orderType as OrderType,
    price: typeof parsed.price === 'number' ? parsed.price : undefined,
    stopPrice: typeof parsed.stopPrice === 'number' ? parsed.stopPrice : undefined,
    timeInForce: parsed.timeInForce as TimeInForce,
  };
}

export class SqliteSyncerStore implements SyncerPersistence {
  private readonly db: DatabaseSync;
  private readonly loadMappingsStmt: ReturnType<DatabaseSync['prepare']>;
  private readonly saveMappingStmt: ReturnType<DatabaseSync['prepare']>;
  private readonly appendAuditStmt: ReturnType<DatabaseSync['prepare']>;

  constructor(dataDir: string) {
    this.db = getDatabase(dataDir);
    this.loadMappingsStmt = this.db.prepare(
      `SELECT master_order_id, follower_account_id, follower_order_id, contract_id,
              filled_copied_qty, canceled, last_sent_json
       FROM copier_order_map
       WHERE follower_account_id = ?`,
    );
    this.saveMappingStmt = this.db.prepare(
      `INSERT INTO copier_order_map (
         master_order_id, follower_account_id, follower_order_id, contract_id,
         filled_copied_qty, canceled, last_sent_json, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(master_order_id, follower_account_id) DO UPDATE SET
         follower_order_id = excluded.follower_order_id,
         contract_id = excluded.contract_id,
         filled_copied_qty = excluded.filled_copied_qty,
         canceled = excluded.canceled,
         last_sent_json = excluded.last_sent_json,
         updated_at = excluded.updated_at`,
    );
    this.appendAuditStmt = this.db.prepare(
      `INSERT INTO order_audit_log (
         timestamp, account_id, order_id, event_type, entity_type,
         ord_status, action, contract_id, qty, cum_qty, price, stop_price, text, raw_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
  }

  loadMappings(followerAccountId: number): PersistedMirroredOrder[] {
    const rows = this.loadMappingsStmt.all(followerAccountId) as Array<{
      master_order_id: number;
      follower_account_id: number;
      follower_order_id: number | null;
      contract_id: number | null;
      filled_copied_qty: number;
      canceled: number;
      last_sent_json: string | null;
    }>;

    return rows.map((r) => ({
      masterOrderId: r.master_order_id,
      followerAccountId: r.follower_account_id,
      followerOrderId: r.follower_order_id ?? undefined,
      contractId: r.contract_id ?? undefined,
      filledCopiedQty: r.filled_copied_qty,
      canceled: Boolean(r.canceled),
      lastSent: parseLastSent(r.last_sent_json),
    }));
  }

  saveMapping(entry: PersistedMirroredOrder): void {
    this.saveMappingStmt.run(
        entry.masterOrderId,
        entry.followerAccountId,
        entry.followerOrderId ?? null,
        entry.contractId ?? null,
        entry.filledCopiedQty,
        entry.canceled ? 1 : 0,
        entry.lastSent ? JSON.stringify(entry.lastSent) : null,
        new Date().toISOString(),
      );
  }

  appendAudit(entry: OrderAuditEntry): void {
    this.appendAuditStmt.run(
        entry.timestamp,
        entry.accountId ?? null,
        entry.orderId ?? null,
        entry.eventType,
        entry.entityType,
        entry.ordStatus ?? null,
        entry.action ?? null,
        entry.contractId ?? null,
        entry.qty ?? null,
        entry.cumQty ?? null,
        entry.price ?? null,
        entry.stopPrice ?? null,
        entry.text ?? null,
        entry.rawJson ?? null,
      );
  }
}
