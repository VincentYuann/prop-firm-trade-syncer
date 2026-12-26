import type {
  OrderAction,
  OrderStatus,
  OrderType,
  SyncSnapshotData,
  TimeInForce,
  TradovateOrder,
  TradovateOrderVersion,
  TradovatePropsEvent,
} from '../types.js';
import type { ITradovateClient } from './ws-client.js';
import type { SyncerPersistence } from '../storage/syncer-store.js';
import { createLogger } from '../logger.js';

const log = createLogger('sync');

const COPIER_TAG_PREFIX = 'tradesync:';
const LEGACY_COPIER_TAG_PREFIX = 'tradosynco:';

function parseCopierMasterId(tag: string | undefined): number | null {
  if (!tag) return null;
  const prefix = tag.startsWith(COPIER_TAG_PREFIX)
    ? COPIER_TAG_PREFIX
    : tag.startsWith(LEGACY_COPIER_TAG_PREFIX)
      ? LEGACY_COPIER_TAG_PREFIX
      : null;
  if (!prefix) return null;
  const masterId = Number(tag.slice(prefix.length));
  return Number.isFinite(masterId) ? masterId : null;
}
const TERMINAL_ORDER_STATUSES = new Set<OrderStatus>([
  'Filled',
  'Canceled',
  'Completed',
  'DoneForDay',
  'Expired',
  'Rejected',
]);
const ACTIVE_ORDER_STATUSES = new Set<OrderStatus>([
  'Working',
  'PendingNew',
  'PendingReplace',
]);

interface OrderCommandResult {
  failureReason?: string;
  failureText?: string;
}

function isOrderFailure(res: OrderCommandResult | undefined): boolean {
  return Boolean((res?.failureReason && res.failureReason !== 'Success') || res?.failureText);
}

function assertOrderSuccess(endpoint: string, res: OrderCommandResult | undefined): void {
  if (isOrderFailure(res)) {
    throw new Error(`${endpoint} rejected: ${res?.failureText || res?.failureReason}`);
  }
}

export interface SyncerEvent {
  level: 'warn' | 'error';
  code: 'order_skipped_qty' | 'order_skipped_orphan' | 'order_uncertain' | 'order_error';
  followerAccountName: string;
  masterOrderId?: number;
  message: string;
}

export interface SyncerConfig {
  masterAccountId: number;
  masterAccountName: string;
  followerAccountId: number;
  followerAccountName: string;
  ratio?: number;
  failsafe?: boolean;
  failsafeDelayMs?: number;
  persistence?: SyncerPersistence;
  onEvent?: (event: SyncerEvent) => void;
}

interface MirroredOrderState {
  masterOrderId: number;
  contractId?: number;
  followerOrderId?: number;
  filledCopiedQty: number;
  canceled: boolean;
  uncertain?: boolean;
  lastSent?: {
    orderQty: number;
    orderType: OrderType;
    price?: number;
    stopPrice?: number;
    timeInForce: TimeInForce;
  };
}

export class TradeSyncer {
  private readonly ratio: number;
  private readonly failsafe: boolean;
  private readonly failsafeDelayMs: number;
  private readonly persistence?: SyncerPersistence;

  private readonly contractNames = new Map<number, string>();
  private readonly baselineOrderIds = new Set<number>();
  private readonly orders = new Map<number, TradovateOrder>();
  private readonly followerOrders = new Map<number, TradovateOrder>();
  private readonly orderVersions = new Map<number, TradovateOrderVersion>();
  private readonly execFilledQty = new Map<number, number>();
  private readonly mirrored = new Map<number, MirroredOrderState>();
  private readonly orderQueues = new Map<number, Promise<void>>();

  private readonly masterPositions = new Map<number, number>();
  private readonly masterPrevPositions = new Map<number, number>();
  private readonly followerPositions = new Map<number, number>();
  private readonly failsafeTimers = new Map<number, NodeJS.Timeout>();

  private readonly onSync = (snapshot: SyncSnapshotData): void => {
    this.handleSyncSnapshot(snapshot);
  };

  private readonly onProps = (event: TradovatePropsEvent): void => {
    this.handleProps(event);
  };

  constructor(
    private readonly client: ITradovateClient,
    private readonly config: SyncerConfig,
  ) {
    this.ratio = config.ratio ?? 1;
    this.failsafe = config.failsafe ?? true;
    this.failsafeDelayMs = config.failsafeDelayMs ?? 500;
    this.persistence = config.persistence;

    if (this.persistence) {
      for (const saved of this.persistence.loadMappings(config.followerAccountId)) {
        this.mirrored.set(saved.masterOrderId, {
          masterOrderId: saved.masterOrderId,
          contractId: saved.contractId,
          followerOrderId: saved.followerOrderId,
          filledCopiedQty: saved.filledCopiedQty,
          canceled: saved.canceled,
          lastSent: saved.lastSent,
        });
      }
    }

    this.client.on('sync', this.onSync);
    this.client.on('props', this.onProps);
  }

  getMirroredState(masterOrderId: number): MirroredOrderState | undefined {
    return this.mirrored.get(masterOrderId);
  }

  stop(): void {
    this.client.off('sync', this.onSync);
    this.client.off('props', this.onProps);
    for (const timer of this.failsafeTimers.values()) {
      clearTimeout(timer);
    }
    this.failsafeTimers.clear();
  }

  private handleSyncSnapshot(snapshot: SyncSnapshotData): void {
    for (const c of snapshot.contracts ?? []) {
      if (c.id && c.name) this.contractNames.set(c.id, c.name);
    }
    for (const ov of snapshot.orderVersions ?? []) {
      if (ov.orderId) this.orderVersions.set(ov.orderId, ov);
    }
    for (const o of snapshot.orders ?? []) {
      this.orders.set(o.id, o);
      if (o.accountId === this.config.followerAccountId) {
        this.followerOrders.set(o.id, o);
      }
      if (!this.mirrored.has(o.id)) {
        this.baselineOrderIds.add(o.id);
      }
    }
    for (const p of snapshot.positions ?? []) {
      if (p.accountId === this.config.masterAccountId) {
        this.masterPositions.set(p.contractId, p.netPos ?? 0);
      } else if (p.accountId === this.config.followerAccountId) {
        this.followerPositions.set(p.contractId, p.netPos ?? 0);
      }
    }

    log.info('snapshot_loaded', {
      contracts: this.contractNames.size,
      baselineOrders: this.baselineOrderIds.size,
      hydrated: this.mirrored.size,
    });

    this.reconcileAfterSnapshot();
  }

  private persistState(state: MirroredOrderState): void {
    if (!this.persistence) return;
    try {
      this.persistence.saveMapping({
        masterOrderId: state.masterOrderId,
        followerAccountId: this.config.followerAccountId,
        followerOrderId: state.followerOrderId,
        contractId: state.contractId,
        filledCopiedQty: state.filledCopiedQty,
        canceled: state.canceled,
        lastSent: state.lastSent,
      });
    } catch (err) {
      console.warn('[sync] Failed to persist mapping:', err instanceof Error ? err.message : String(err));
    }
  }

  private recordAudit(
    eventType: string,
    entityType: string,
    entity: Record<string, unknown>,
  ): void {
    if (!this.persistence) return;
    const accountId = typeof entity.accountId === 'number' ? entity.accountId : null;
    if (
      accountId !== null &&
      accountId !== this.config.masterAccountId &&
      accountId !== this.config.followerAccountId
    ) {
      return;
    }
    try {
      this.persistence.appendAudit({
        timestamp: typeof entity.timestamp === 'string' ? entity.timestamp : new Date().toISOString(),
        accountId,
        orderId:
          typeof entity.orderId === 'number'
            ? entity.orderId
            : typeof entity.id === 'number' && entityType === 'order'
              ? entity.id
              : null,
        eventType,
        entityType,
        ordStatus: typeof entity.ordStatus === 'string' ? entity.ordStatus : null,
        action: typeof entity.action === 'string' ? entity.action : null,
        contractId: typeof entity.contractId === 'number' ? entity.contractId : null,
        qty: typeof entity.orderQty === 'number' ? entity.orderQty : typeof entity.lastQty === 'number' ? entity.lastQty : null,
        cumQty: typeof entity.cumQty === 'number' ? entity.cumQty : null,
        price: typeof entity.price === 'number' ? entity.price : null,
        stopPrice: typeof entity.stopPrice === 'number' ? entity.stopPrice : null,
        text: typeof entity.text === 'string' ? entity.text : null,
        rawJson: JSON.stringify(entity),
      });
    } catch (err) {
      console.warn('[sync] Failed to append order audit:', err instanceof Error ? err.message : String(err));
    }
  }

  private reconcileAfterSnapshot(): void {
    // 0. Reconcile any uncertain orders by matching clOrdId/text tag before re-evaluating
    for (const fOrder of this.followerOrders.values()) {
      const tag = fOrder.clOrdId ?? this.orderVersions.get(fOrder.id)?.text ?? fOrder.text;
      const masterId = parseCopierMasterId(tag);
      if (masterId === null) continue;
      const state = this.mirrored.get(masterId);
      if (state && !state.followerOrderId) {
        state.followerOrderId = fOrder.id;
        state.uncertain = false;
        this.persistState(state);
        log.info('order_reconciled_by_tag', { masterOrderId: masterId, followerOrderId: fOrder.id });
      }
    }

    // 1. Re-evaluate hydrated master orders that are present in the snapshot
    for (const [masterOrderId, state] of this.mirrored) {
      if (state.canceled || state.uncertain) continue;
      if (this.orders.has(masterOrderId)) {
        this.enqueueOrder(masterOrderId);
      }
    }

    // 2. Cancel any orphaned working follower orders tagged by this copier whose master order is gone or terminal
    if (this.failsafe) {
      for (const fOrder of this.followerOrders.values()) {
        if (TERMINAL_ORDER_STATUSES.has(fOrder.ordStatus)) continue;
        const tag = fOrder.clOrdId ?? this.orderVersions.get(fOrder.id)?.text ?? fOrder.text;
        const masterId = parseCopierMasterId(tag);
        if (masterId === null) continue;
        const masterOrder = this.orders.get(masterId);
        if (!masterOrder || TERMINAL_ORDER_STATUSES.has(masterOrder.ordStatus)) {
          const state = this.mirrored.get(masterId);
          if (state?.canceled) continue;
          console.warn(`[reconcile] Canceling orphaned followerOrder=${fOrder.id} (masterOrder=${masterId} status=${masterOrder?.ordStatus ?? 'missing'})`);
          void this.client
            .request<OrderCommandResult>('order/cancelorder', {
              orderId: fOrder.id,
              isAutomated: true,
            })
            .then((res) => {
              if (!isOrderFailure(res) && state) {
                state.canceled = true;
                this.persistState(state);
              }
            })
            .catch((err) => {
              console.warn('[reconcile] Failed to cancel orphaned follower order:', err instanceof Error ? err.message : String(err));
            });
        }
      }

      // 3. Reconcile positions: if Master is flat on a contract while Follower is non-zero, schedule failsafe
      for (const [contractId, followerNet] of this.followerPositions) {
        if (followerNet !== 0 && (this.masterPositions.get(contractId) ?? 0) === 0) {
          this.scheduleFlatFailsafe(contractId);
        }
      }
    }
  }

  private handleProps(event: TradovatePropsEvent): void {
    switch (event.entityType) {
      case 'contract': {
        const { id, name } = event.entity;
        if (id && name) this.contractNames.set(id, name);
        return;
      }

      case 'orderVersion': {
        this.recordAudit(event.eventType, event.entityType, { ...event.entity });
        const ov = event.entity;
        const prev = this.orderVersions.get(ov.orderId);
        const merged: TradovateOrderVersion = {
          id: ov.id ?? prev?.id ?? 0,
          ...prev,
          ...ov,
        };
        this.orderVersions.set(ov.orderId, merged);
        const existingOrder = this.orders.get(ov.orderId);
        if (existingOrder && existingOrder.accountId === this.config.masterAccountId) {
          this.enqueueOrder(ov.orderId);
        }
        return;
      }

      case 'executionReport': {
        this.recordAudit(event.eventType, event.entityType, { ...event.entity });
        const exec = event.entity;
        if (!exec.orderId || exec.accountId !== this.config.masterAccountId) return;
        const prev = this.execFilledQty.get(exec.orderId) ?? 0;
        const next =
          typeof exec.cumQty === 'number'
            ? Math.max(prev, exec.cumQty)
            : typeof exec.lastQty === 'number'
              ? prev + exec.lastQty
              : prev;
        this.execFilledQty.set(exec.orderId, next);
        this.enqueueOrder(exec.orderId);
        return;
      }

      case 'order': {
        this.recordAudit(event.eventType, event.entityType, { ...event.entity });
        const incoming = event.entity;
        const prev = this.orders.get(incoming.id);
        const merged: TradovateOrder = {
          accountId: incoming.accountId ?? prev?.accountId ?? 0,
          contractId: incoming.contractId ?? prev?.contractId ?? 0,
          action: incoming.action ?? prev?.action ?? 'Buy',
          ordStatus:
            event.eventType === 'Deleted'
              ? 'Canceled'
              : (incoming.ordStatus ?? prev?.ordStatus ?? 'Unknown'),
          ...prev,
          ...incoming,
          id: incoming.id,
        };
        if (event.eventType === 'Deleted') {
          merged.ordStatus = 'Canceled';
        }
        this.orders.set(incoming.id, merged);

        if (merged.accountId === this.config.followerAccountId) {
          if (event.eventType === 'Deleted') {
            this.followerOrders.delete(incoming.id);
          } else {
            this.followerOrders.set(incoming.id, merged);
            const tag = merged.clOrdId ?? this.orderVersions.get(merged.id)?.text ?? merged.text;
            const masterId = parseCopierMasterId(tag);
            if (masterId !== null) {
              const state = this.mirrored.get(masterId);
              if (state && (!state.followerOrderId || state.uncertain)) {
                state.followerOrderId = merged.id;
                state.uncertain = false;
                this.persistState(state);
                log.info('order_reconciled_by_tag', { masterOrderId: masterId, followerOrderId: merged.id });
              }
            }
          }
          return;
        }

        if (merged.accountId === this.config.masterAccountId) {
          this.enqueueOrder(merged.id);
        }
        return;
      }

      case 'position': {
        const pos = event.entity;
        if (!pos.contractId) return;

        if (pos.accountId === this.config.followerAccountId) {
          const nextNet = pos.netPos ?? 0;
          this.followerPositions.set(pos.contractId, nextNet);
          if (this.failsafe && nextNet !== 0 && (this.masterPositions.get(pos.contractId) ?? 0) === 0) {
            this.scheduleFlatFailsafe(pos.contractId);
          }
          return;
        }

        if (pos.accountId === this.config.masterAccountId) {
          const prevNet = this.masterPositions.get(pos.contractId) ?? 0;
          const nextNet = pos.netPos ?? 0;
          this.masterPrevPositions.set(pos.contractId, prevNet);
          this.masterPositions.set(pos.contractId, nextNet);

          if (this.failsafe && prevNet !== 0 && nextNet === 0) {
            this.scheduleFlatFailsafe(pos.contractId);
          } else if (nextNet !== 0) {
            const existingTimer = this.failsafeTimers.get(pos.contractId);
            if (existingTimer) {
              clearTimeout(existingTimer);
              this.failsafeTimers.delete(pos.contractId);
            }
          }
        }
        return;
      }

      case 'account':
      case 'cashBalance':
      case 'fill':
      case 'fillFee':
      case 'fillPair':
      case 'accountRiskStatus':
      case 'userAccountAutoLiq':
      case 'permissionedAccountAutoLiq':
        return;

      default: {
        const _exhaustive: never = event;
        void _exhaustive;
      }
    }
  }

  private enqueueOrder(masterOrderId: number): void {
    const enqueuedAt = performance.now();
    const prev = this.orderQueues.get(masterOrderId) ?? Promise.resolve();
    const next = prev
      .then(() => this.processMasterOrder(masterOrderId, enqueuedAt))
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[sync] Error processing master order ${masterOrderId}:`, msg);
        this.config.onEvent?.({
          level: 'error',
          code: 'order_error',
          followerAccountName: this.config.followerAccountName,
          masterOrderId,
          message: `${this.config.followerAccountName} order ${masterOrderId} failed: ${msg}`,
        });
      });
    this.orderQueues.set(masterOrderId, next);
  }

  private async resolveSymbol(contractId: number): Promise<string | null> {
    const cached = this.contractNames.get(contractId);
    if (cached) return cached;
    const fetched = await this.client.fetchContractSymbol(contractId);
    if (fetched) {
      this.contractNames.set(contractId, fetched);
      return fetched;
    }
    return null;
  }

  private async processMasterOrder(masterOrderId: number, receivedAt: number): Promise<void> {
    if (this.baselineOrderIds.has(masterOrderId)) return;

    const order = this.orders.get(masterOrderId);
    if (!order) return;

    const ver = this.orderVersions.get(masterOrderId);
    const existingState = this.mirrored.get(masterOrderId);
    const orderType: OrderType | undefined = ver?.orderType ?? order.orderType;
    const orderQty = ver?.orderQty ?? order.orderQty;
    const price = ver?.price ?? order.price;
    const stopPrice = ver?.stopPrice ?? order.stopPrice;
    const timeInForce: TimeInForce =
      ver?.timeInForce ?? order.timeInForce ?? existingState?.lastSent?.timeInForce ?? 'Day';
    const ordStatus = order.ordStatus;
    const cumQty = Math.max(
      order.cumQty ?? 0,
      this.execFilledQty.get(masterOrderId) ?? 0,
      ordStatus === 'Filled' ? (orderQty ?? 0) : 0,
    );

    if (!orderType || !order.action || !order.contractId) {
      return;
    }

    let state = this.mirrored.get(masterOrderId);
    if (!state) {
      state = {
        masterOrderId,
        contractId: order.contractId,
        filledCopiedQty: 0,
        canceled: false,
      };
      this.mirrored.set(masterOrderId, state);
      this.persistState(state);
    } else if (!state.contractId) {
      state.contractId = order.contractId;
      this.persistState(state);
    }

    const symbol = await this.resolveSymbol(order.contractId);
    if (!symbol) {
      console.warn(`[sync] Could not resolve symbol for contractId=${order.contractId}`);
      return;
    }

    if (orderType === 'Market' || (!state.followerOrderId && ordStatus === 'Filled' && cumQty > 0)) {
      const targetFilled = Math.round(cumQty * this.ratio);
      if (targetFilled <= 0 && state.filledCopiedQty === 0) {
        log.info('order_skipped_qty', {
          orderType,
          action: order.action,
          qty: cumQty,
          ratio: this.ratio,
          symbol,
          follower: this.config.followerAccountName,
        });
        this.config.onEvent?.({
          level: 'warn',
          code: 'order_skipped_qty',
          followerAccountName: this.config.followerAccountName,
          masterOrderId,
          message: `Skipped ${orderType} ${order.action} ${cumQty} ${symbol} on ${this.config.followerAccountName} (ratio ${this.ratio}x rounds to 0 contracts).`,
        });
        return;
      }
      const rawDelta = targetFilled - state.filledCopiedQty;
      if (rawDelta <= 0) return;

      const delta = this.clampMarketDelta(order.contractId, order.action, rawDelta);
      if (delta <= 0) {
        state.filledCopiedQty += rawDelta;
        this.persistState(state);
        log.info('skipped_close_follower_flat', {
          action: order.action,
          rawDelta,
          symbol,
          follower: this.config.followerAccountName,
        });
        return;
      }

      if (state.uncertain) {
        log.warn('skip_uncertain_order', { masterOrderId, follower: this.config.followerAccountName });
        return;
      }

      await this.placeFollowerOrder(
        state,
        {
          action: order.action,
          symbol,
          orderQty: delta,
          orderType: 'Market',
          timeInForce: 'Day',
        },
        receivedAt,
      );
      state.filledCopiedQty += rawDelta;
      this.persistState(state);
      return;
    }

    if (ACTIVE_ORDER_STATUSES.has(ordStatus)) {
      if (!orderQty || orderQty <= 0) return;
      const targetQty = Math.round(orderQty * this.ratio);
      if (targetQty <= 0) {
        if (state.followerOrderId && !state.canceled) {
          await this.cancelFollowerOrder(state, receivedAt);
          return;
        }
        log.info('order_skipped_qty', {
          orderType,
          action: order.action,
          qty: orderQty,
          ratio: this.ratio,
          symbol,
          follower: this.config.followerAccountName,
        });
        this.config.onEvent?.({
          level: 'warn',
          code: 'order_skipped_qty',
          followerAccountName: this.config.followerAccountName,
          masterOrderId,
          message: `Skipped ${orderType} ${order.action} ${orderQty} ${symbol} on ${this.config.followerAccountName} (ratio ${this.ratio}x rounds to 0 contracts).`,
        });
        return;
      }

      if (!state.followerOrderId) {
        if (state.uncertain) {
          log.warn('skip_uncertain_order', { masterOrderId, follower: this.config.followerAccountName });
          return;
        }
        // Skip child TP/SL orders whose parent entry was rejected/failed/skipped on Follower
        if (typeof order.parentId === 'number' && order.parentId > 0) {
          const parentState = this.mirrored.get(order.parentId);
          if (parentState && !parentState.followerOrderId && !parentState.uncertain) {
            log.warn('order_skipped_orphan', {
              masterOrderId,
              parentId: order.parentId,
              symbol,
              follower: this.config.followerAccountName,
            });
            this.config.onEvent?.({
              level: 'warn',
              code: 'order_skipped_orphan',
              followerAccountName: this.config.followerAccountName,
              masterOrderId,
              message: `Skipped ${orderType} ${order.action} ${targetQty} ${symbol} on ${this.config.followerAccountName}: parent entry #${order.parentId} was not copied.`,
            });
            return;
          }
        }
        await this.placeFollowerOrder(
          state,
          {
            action: order.action,
            symbol,
            orderQty: targetQty,
            orderType,
            price,
            stopPrice,
            timeInForce,
          },
          receivedAt,
        );
        return;
      }

      const prev = state.lastSent;
      const changed =
        !prev ||
        prev.orderQty !== targetQty ||
        prev.orderType !== orderType ||
        prev.price !== price ||
        prev.stopPrice !== stopPrice ||
        prev.timeInForce !== timeInForce;

      if (changed) {
        await this.modifyFollowerOrder(
          state,
          {
            orderId: state.followerOrderId,
            orderQty: targetQty,
            orderType,
            price,
            stopPrice,
            timeInForce,
          },
          receivedAt,
        );
      }
      return;
    }

    if (
      TERMINAL_ORDER_STATUSES.has(ordStatus) &&
      ordStatus !== 'Filled' &&
      state.followerOrderId &&
      !state.canceled
    ) {
      await this.cancelFollowerOrder(state, receivedAt);
    }
  }

  private clampMarketDelta(contractId: number, action: OrderAction, delta: number): number {
    const masterPos = this.masterPositions.get(contractId) ?? 0;
    const prevMasterPos = this.masterPrevPositions.get(contractId) ?? 0;
    const followerPos = this.followerPositions.get(contractId) ?? 0;

    if (masterPos === 0 && prevMasterPos !== 0 && followerPos === 0) {
      const wasClosing =
        (prevMasterPos > 0 && action === 'Sell') || (prevMasterPos < 0 && action === 'Buy');
      if (wasClosing) return 0;
    }

    const isReducing = (masterPos > 0 && action === 'Sell') || (masterPos < 0 && action === 'Buy');
    if (!isReducing) return delta;

    const closableOnMaster = Math.max(1, Math.round(Math.abs(masterPos) * this.ratio));
    const closableOnFollower =
      action === 'Sell' && followerPos > 0
        ? followerPos
        : action === 'Buy' && followerPos < 0
          ? -followerPos
          : 0;

    const closePart = Math.min(delta, closableOnMaster);
    const openPart = Math.max(0, delta - closableOnMaster);
    return Math.min(closePart, closableOnFollower) + openPart;
  }

  private async placeFollowerOrder(
    state: MirroredOrderState,
    params: {
      action: OrderAction;
      symbol: string;
      orderQty: number;
      orderType: OrderType;
      price?: number;
      stopPrice?: number;
      timeInForce: TimeInForce;
    },
    receivedAt: number,
  ): Promise<void> {
    const payload: Record<string, unknown> = {
      accountSpec: this.config.followerAccountName,
      accountId: this.config.followerAccountId,
      action: params.action,
      symbol: params.symbol,
      orderQty: params.orderQty,
      orderType: params.orderType,
      timeInForce: params.timeInForce,
      clOrdId: `${COPIER_TAG_PREFIX}${state.masterOrderId}`,
      text: `${COPIER_TAG_PREFIX}${state.masterOrderId}`,
      isAutomated: true,
    };
    if (params.price !== undefined) payload.price = params.price;
    if (params.stopPrice !== undefined) payload.stopPrice = params.stopPrice;

    const sendStartedAt = performance.now();

    let res: { orderId?: number; failureReason?: string; failureText?: string };
    try {
      res = await this.client.request<{ orderId?: number; failureReason?: string; failureText?: string }>(
        'order/placeorder',
        payload,
      );
    } catch (err) {
      // Transport timeout / disconnect: do NOT blindly resend to avoid duplicate fills.
      state.uncertain = true;
      const errMsg = err instanceof Error ? err.message : String(err);
      log.warn('order_uncertain', {
        masterOrderId: state.masterOrderId,
        follower: this.config.followerAccountName,
        error: errMsg,
      });
      this.config.onEvent?.({
        level: 'error',
        code: 'order_uncertain',
        followerAccountName: this.config.followerAccountName,
        masterOrderId: state.masterOrderId,
        message: `Uncertain result for ${params.orderType} ${params.action} ${params.orderQty} ${params.symbol} on ${this.config.followerAccountName} (${errMsg}). Not resending automatically to avoid duplicate orders — check Tradovate.`,
      });
      throw err;
    }
    const doneAt = performance.now();
    const detectMs = Math.round(sendStartedAt - receivedAt);
    const wsRttMs = Math.round(doneAt - sendStartedAt);
    const totalMs = Math.round(doneAt - receivedAt);

    assertOrderSuccess('order/placeorder', res);
    if (res.orderId) {
      state.followerOrderId = res.orderId;
    }
    state.lastSent = { ...params };
    this.persistState(state);
    log.info('order_placed', {
      action: params.action,
      qty: params.orderQty,
      symbol: params.symbol,
      orderType: params.orderType,
      follower: this.config.followerAccountName,
      masterOrderId: state.masterOrderId,
      followerOrderId: res.orderId ?? null,
      detectMs,
      wsRttMs,
      totalMs,
    });
  }

  private async modifyFollowerOrder(
    state: MirroredOrderState,
    params: {
      orderId: number;
      orderQty: number;
      orderType: OrderType;
      price?: number;
      stopPrice?: number;
      timeInForce: TimeInForce;
    },
    receivedAt: number,
  ): Promise<void> {
    const payload: Record<string, unknown> = {
      orderId: params.orderId,
      orderQty: params.orderQty,
      orderType: params.orderType,
      timeInForce: params.timeInForce,
      clOrdId: `${COPIER_TAG_PREFIX}${state.masterOrderId}`,
      text: `${COPIER_TAG_PREFIX}${state.masterOrderId}`,
      isAutomated: true,
    };
    if (params.price !== undefined) payload.price = params.price;
    if (params.stopPrice !== undefined) payload.stopPrice = params.stopPrice;

    const sendStartedAt = performance.now();

    const res = await this.client.request<{ failureReason?: string; failureText?: string }>(
      'order/modifyorder',
      payload,
    );
    const doneAt = performance.now();
    const detectMs = Math.round(sendStartedAt - receivedAt);
    const wsRttMs = Math.round(doneAt - sendStartedAt);
    const totalMs = Math.round(doneAt - receivedAt);

    assertOrderSuccess('order/modifyorder', res);
    state.lastSent = { ...params };
    this.persistState(state);
    log.info('order_modified', {
      followerOrderId: params.orderId,
      qty: params.orderQty,
      price: params.price ?? null,
      stopPrice: params.stopPrice ?? null,
      detectMs,
      wsRttMs,
      totalMs,
    });
  }

  private async cancelFollowerOrder(state: MirroredOrderState, receivedAt: number): Promise<void> {
    const payload = {
      orderId: state.followerOrderId,
      isAutomated: true,
    };

    const sendStartedAt = performance.now();

    const res = await this.client.request<{ failureReason?: string; failureText?: string }>(
      'order/cancelorder',
      payload,
    );
    const doneAt = performance.now();
    const detectMs = Math.round(sendStartedAt - receivedAt);
    const wsRttMs = Math.round(doneAt - sendStartedAt);
    const totalMs = Math.round(doneAt - receivedAt);

    assertOrderSuccess('order/cancelorder', res);
    state.canceled = true;
    this.persistState(state);
    log.info('order_canceled', {
      followerOrderId: state.followerOrderId ?? null,
      masterOrderId: state.masterOrderId,
      detectMs,
      wsRttMs,
      totalMs,
    });
  }

  private scheduleFlatFailsafe(contractId: number): void {
    if (!this.failsafe) return;
    const existing = this.failsafeTimers.get(contractId);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      this.failsafeTimers.delete(contractId);
      const masterNet = this.masterPositions.get(contractId) ?? 0;
      const followerNet = this.followerPositions.get(contractId) ?? 0;
      if (masterNet !== 0) return;

      void this.cleanupFollowerWhenMasterFlat(contractId, followerNet).catch((err) => {
        console.error(
          `[failsafe] Cleanup error for ${this.config.followerAccountName}:`,
          err instanceof Error ? err.message : String(err),
        );
      });
    }, this.failsafeDelayMs);

    this.failsafeTimers.set(contractId, timer);
  }

  private async cleanupFollowerWhenMasterFlat(contractId: number, followerNet: number): Promise<void> {
    if (followerNet !== 0) {
      await this.liquidateFollower(contractId, followerNet);
    }

    const masterHasWorkingOrders = Array.from(this.orders.values()).some(
      (o) =>
        o.accountId === this.config.masterAccountId &&
        o.contractId === contractId &&
        !this.baselineOrderIds.has(o.id) &&
        ACTIVE_ORDER_STATUSES.has(o.ordStatus),
    );

    if (masterHasWorkingOrders) return;

    // Cancel any orphaned mirrored working orders on the follower for this contract
    const canceledIds = new Set<number>();
    for (const state of this.mirrored.values()) {
      if (!state.followerOrderId || state.canceled) continue;
      if (state.contractId !== contractId) continue;
      const fOrder = this.followerOrders.get(state.followerOrderId);
      if (fOrder && TERMINAL_ORDER_STATUSES.has(fOrder.ordStatus)) {
        continue;
      }
      canceledIds.add(state.followerOrderId);
      await this.cancelFollowerOrder(state, performance.now()).catch((err) => {
        console.warn(
          `[failsafe] Could not cancel orphaned followerOrder=${state.followerOrderId}:`,
          err instanceof Error ? err.message : String(err),
        );
      });
    }

    // Also cancel any remaining working follower orders on this contract not in mirrored map
    for (const fOrder of this.followerOrders.values()) {
      if (fOrder.contractId !== contractId || canceledIds.has(fOrder.id)) continue;
      if (!ACTIVE_ORDER_STATUSES.has(fOrder.ordStatus)) continue;
      await this.client
        .request<OrderCommandResult>('order/cancelorder', {
          orderId: fOrder.id,
          isAutomated: true,
        })
        .then((res) => assertOrderSuccess('order/cancelorder', res))
        .catch((err) => {
          console.warn(
            `[failsafe] Could not cancel followerOrder=${fOrder.id}:`,
            err instanceof Error ? err.message : String(err),
          );
        });
    }
  }

  private async liquidateFollower(contractId: number, followerNet: number): Promise<void> {
    const symbol = (await this.resolveSymbol(contractId)) ?? String(contractId);
    const payload = {
      accountId: this.config.followerAccountId,
      contractId,
      admin: false,
      isAutomated: true,
    };

    console.warn(
      `[failsafe] Master flat on ${symbol} while Follower netPos=${followerNet} — liquidating ${this.config.followerAccountName}!`,
    );
    const res = await this.client.request<OrderCommandResult>(
      'order/liquidateposition',
      payload,
    );
    assertOrderSuccess('order/liquidateposition', res);
  }
}
