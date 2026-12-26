import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase } from '../src/storage/db.js';
import { SqliteSyncerStore } from '../src/storage/syncer-store.js';
import { TradeSyncer } from '../src/tradovate/syncer.js';
import type { ITradovateClient } from '../src/tradovate/ws-client.js';

interface SentCall {
  endpoint: string;
  body: Record<string, unknown>;
}

class MockTradovateClient extends EventEmitter implements ITradovateClient {
  sent: SentCall[] = [];
  nextResponses = new Map<string, Record<string, unknown>>();
  private nextOrderId = 9000;

  async request<T = Record<string, unknown>>(endpoint: string, body: unknown = {}): Promise<T> {
    this.sent.push({ endpoint, body: body as Record<string, unknown> });
    const custom = this.nextResponses.get(endpoint);
    if (custom) {
      this.nextResponses.delete(endpoint);
      return custom as T;
    }
    if (endpoint === 'order/placeorder') {
      return { orderId: ++this.nextOrderId } as T;
    }
    return {} as T;
  }

  async fetchContractSymbol(contractId: number): Promise<string | null> {
    return contractId === 555 ? 'MNQH6' : null;
  }

  close(): void {}
}

function flush(): Promise<void> {
  return new Promise((r) => setTimeout(r, 15));
}

describe('TradeSyncer (Design A)', () => {
  const baseConfig = {
    masterAccountId: 100,
    masterAccountName: 'MASTER-01',
    followerAccountId: 200,
    followerAccountName: 'FOLLOWER-01',
    ratio: 1,
    failsafeDelayMs: 30,
  };

  it('mirrors immediate Market fills and ignores baseline orders', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, baseConfig);

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH6' }],
      orders: [{ id: 1, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Filled', orderType: 'Market', orderQty: 1, cumQty: 1 }],
      positions: [],
    });

    await flush();
    expect(client.sent.length).toBe(0);

    client.emit('props', {
      entityType: 'order',
      eventType: 'Created',
      entity: { id: 10, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Filled', orderType: 'Market', orderQty: 2, cumQty: 2 },
    });

    await flush();
    expect(client.sent).toEqual([
      {
        endpoint: 'order/placeorder',
        body: {
          accountSpec: 'FOLLOWER-01',
          accountId: 200,
          action: 'Buy',
          symbol: 'MNQH6',
          orderQty: 2,
          orderType: 'Market',
          timeInForce: 'Day',
          clOrdId: 'tradesync:10',
          text: 'tradesync:10',
          isAutomated: true,
        },
      },
    ]);

    syncer.stop();
  });

  it('mirrors Working Limit/TP/SL orders, handles Modify (dragged handle), and handles Cancel', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, baseConfig);

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH6' }],
      orders: [],
      positions: [],
    });

    // 1. Place working Stop Loss
    client.emit('props', {
      entityType: 'order',
      eventType: 'Created',
      entity: { id: 20, accountId: 100, contractId: 555, action: 'Sell', ordStatus: 'Working' },
    });
    client.emit('props', {
      entityType: 'orderVersion',
      eventType: 'Created',
      entity: { id: 2001, orderId: 20, orderQty: 2, orderType: 'Stop', stopPrice: 21500, timeInForce: 'Day' },
    });

    await flush();
    expect(client.sent[0]).toEqual({
      endpoint: 'order/placeorder',
      body: {
        accountSpec: 'FOLLOWER-01',
        accountId: 200,
        action: 'Sell',
        symbol: 'MNQH6',
        orderQty: 2,
        orderType: 'Stop',
        stopPrice: 21500,
        timeInForce: 'Day',
        clOrdId: 'tradesync:20',
        text: 'tradesync:20',
        isAutomated: true,
      },
    });
    expect(syncer.getMirroredState(20)?.followerOrderId).toBe(9001);

    // 2. Drag SL handle -> orderVersion updated
    client.emit('props', {
      entityType: 'orderVersion',
      eventType: 'Updated',
      entity: { id: 2001, orderId: 20, orderQty: 2, orderType: 'Stop', stopPrice: 21525, timeInForce: 'Day' },
    });

    await flush();
    expect(client.sent[1]).toEqual({
      endpoint: 'order/modifyorder',
      body: {
        orderId: 9001,
        orderQty: 2,
        orderType: 'Stop',
        stopPrice: 21525,
        timeInForce: 'Day',
        clOrdId: 'tradesync:20',
        text: 'tradesync:20',
        isAutomated: true,
      },
    });

    // 3. Cancel order
    client.emit('props', {
      entityType: 'order',
      eventType: 'Updated',
      entity: { id: 20, accountId: 100, contractId: 555, action: 'Sell', ordStatus: 'Canceled' },
    });

    await flush();
    expect(client.sent[2]).toEqual({
      endpoint: 'order/cancelorder',
      body: {
        orderId: 9001,
        isAutomated: true,
      },
    });

    syncer.stop();
  });

  it('triggers flat-position failsafe if Master goes flat while Follower still has open position', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, baseConfig);

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH6' }],
      orders: [],
      positions: [
        { id: 1, accountId: 100, contractId: 555, netPos: 2 },
        { id: 2, accountId: 200, contractId: 555, netPos: 2 },
      ],
    });

    // Master goes flat
    client.emit('props', {
      entityType: 'position',
      eventType: 'Updated',
      entity: { id: 1, accountId: 100, contractId: 555, netPos: 0 },
    });

    await new Promise((r) => setTimeout(r, 60));
    expect(client.sent).toEqual([
      {
        endpoint: 'order/liquidateposition',
        body: {
          accountId: 200,
          contractId: 555,
          admin: false,
          isAutomated: true,
        },
      },
    ]);

    syncer.stop();
  });

  it('mirrors Market fills when orderType/orderQty live on orderVersion and order.cumQty is omitted', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, baseConfig);

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH7' }],
      orders: [],
      positions: [],
    });

    client.emit('props', {
      entityType: 'order',
      eventType: 'Created',
      entity: { id: 30, accountId: 100, contractId: 555, action: 'Sell', ordStatus: 'Filled' },
    });
    client.emit('props', {
      entityType: 'orderVersion',
      eventType: 'Created',
      entity: { id: 300, orderId: 30, orderType: 'Market', orderQty: 1, timeInForce: 'Day' },
    });

    await flush();
    expect(client.sent).toEqual([
      {
        endpoint: 'order/placeorder',
        body: {
          accountSpec: 'FOLLOWER-01',
          accountId: 200,
          action: 'Sell',
          symbol: 'MNQH7',
          orderQty: 1,
          orderType: 'Market',
          timeInForce: 'Day',
          clOrdId: 'tradesync:30',
          text: 'tradesync:30',
          isAutomated: true,
        },
      },
    ]);

    syncer.stop();
  });

  it('does not trigger flat-position failsafe when failsafe is false', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, { ...baseConfig, failsafe: false });

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH6' }],
      orders: [],
      positions: [
        { id: 1, accountId: 100, contractId: 555, netPos: 2 },
        { id: 2, accountId: 200, contractId: 555, netPos: 2 },
      ],
    });

    client.emit('props', {
      entityType: 'position',
      eventType: 'Updated',
      entity: { id: 1, accountId: 100, contractId: 555, netPos: 0 },
    });

    await new Promise((r) => setTimeout(r, 60));
    expect(client.sent).toEqual([]);

    syncer.stop();
  });

  it('does not mark follower order canceled when order/cancelorder returns failureReason', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, baseConfig);

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH6' }],
      orders: [],
      positions: [],
    });

    client.emit('props', {
      entityType: 'order',
      eventType: 'Created',
      entity: { id: 40, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Working' },
    });
    client.emit('props', {
      entityType: 'orderVersion',
      eventType: 'Created',
      entity: { id: 4001, orderId: 40, orderQty: 1, orderType: 'Limit', price: 21000, timeInForce: 'GTC' },
    });

    await flush();
    expect(syncer.getMirroredState(40)?.followerOrderId).toBe(9001);

    client.nextResponses.set('order/cancelorder', {
      failureReason: 'TooLateToCancel',
      failureText: 'Order already filled',
    });

    client.emit('props', {
      entityType: 'order',
      eventType: 'Updated',
      entity: { id: 40, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Canceled' },
    });

    await flush();
    expect(client.sent[1]).toEqual({
      endpoint: 'order/cancelorder',
      body: { orderId: 9001, isAutomated: true },
    });
    expect(syncer.getMirroredState(40)?.canceled).toBe(false);

    syncer.stop();
  });

  it('handles failureReason in order/liquidateposition without unhandled rejection', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, baseConfig);

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH6' }],
      orders: [],
      positions: [
        { id: 1, accountId: 100, contractId: 555, netPos: 1 },
        { id: 2, accountId: 200, contractId: 555, netPos: 1 },
      ],
    });

    client.nextResponses.set('order/liquidateposition', {
      failureReason: 'AccountClosed',
      failureText: 'Account is closed',
    });

    client.emit('props', {
      entityType: 'position',
      eventType: 'Updated',
      entity: { id: 1, accountId: 100, contractId: 555, netPos: 0 },
    });

    await new Promise((r) => setTimeout(r, 60));
    expect(client.sent).toEqual([
      {
        endpoint: 'order/liquidateposition',
        body: {
          accountId: 200,
          contractId: 555,
          admin: false,
          isAutomated: true,
        },
      },
    ]);

    syncer.stop();
  });

  it('preserves orderVersion timeInForce on modify instead of forcing Day', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, baseConfig);

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH6' }],
      orders: [],
      positions: [],
    });

    client.emit('props', {
      entityType: 'order',
      eventType: 'Created',
      entity: { id: 50, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Working', timeInForce: 'Day' },
    });
    client.emit('props', {
      entityType: 'orderVersion',
      eventType: 'Created',
      entity: { id: 5001, orderId: 50, orderQty: 1, orderType: 'Limit', price: 21000, timeInForce: 'GTC' },
    });

    await flush();
    expect(client.sent[0].body.timeInForce).toBe('GTC');

    client.emit('props', {
      entityType: 'orderVersion',
      eventType: 'Updated',
      entity: { id: 5001, orderId: 50, orderQty: 1, orderType: 'Limit', price: 21010, timeInForce: 'GTC' },
    });

    await flush();
    expect(client.sent[1]).toEqual({
      endpoint: 'order/modifyorder',
      body: {
        orderId: 9001,
        orderQty: 1,
        orderType: 'Limit',
        price: 21010,
        timeInForce: 'GTC',
        clOrdId: 'tradesync:50',
        text: 'tradesync:50',
        isAutomated: true,
      },
    });

    syncer.stop();
  });

  it('skips Market exit when Follower is already flat (manually closed first)', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, baseConfig);

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH6' }],
      orders: [],
      positions: [
        { id: 1, accountId: 100, contractId: 555, netPos: 1 },
        { id: 2, accountId: 200, contractId: 555, netPos: 0 },
      ],
    });

    client.emit('props', {
      entityType: 'order',
      eventType: 'Created',
      entity: { id: 60, accountId: 100, contractId: 555, action: 'Sell', ordStatus: 'Filled', orderType: 'Market', orderQty: 1, cumQty: 1 },
    });

    await flush();
    expect(client.sent.length).toBe(0);

    syncer.stop();
  });

  it('clamps Market exit so Follower closes to flat instead of flipping when Follower has fewer contracts', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, baseConfig);

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH6' }],
      orders: [],
      positions: [
        { id: 1, accountId: 100, contractId: 555, netPos: 2 },
        { id: 2, accountId: 200, contractId: 555, netPos: 1 },
      ],
    });

    client.emit('props', {
      entityType: 'order',
      eventType: 'Created',
      entity: { id: 61, accountId: 100, contractId: 555, action: 'Sell', ordStatus: 'Filled', orderType: 'Market', orderQty: 2, cumQty: 2 },
    });

    await flush();
    expect(client.sent).toHaveLength(1);
    expect(client.sent[0].body.orderQty).toBe(1);
    expect(client.sent[0].body.action).toBe('Sell');

    syncer.stop();
  });

  it('cancels orphaned follower TP/SL orders when Master exits to flat even if Follower is already flat', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, { ...baseConfig, failsafeDelayMs: 25 });

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH6' }],
      orders: [],
      positions: [
        { id: 1, accountId: 100, contractId: 555, netPos: -1 },
        { id: 2, accountId: 200, contractId: 555, netPos: -1 },
      ],
    });

    // Master places TP (Buy Limit) and SL (Buy Stop)
    client.emit('props', {
      entityType: 'order',
      eventType: 'Created',
      entity: { id: 70, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Working', orderType: 'Limit', orderQty: 1, price: 27300 },
    });
    client.emit('props', {
      entityType: 'order',
      eventType: 'Created',
      entity: { id: 71, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Working', orderType: 'Stop', orderQty: 1, stopPrice: 27500 },
    });

    await flush();
    expect(client.sent).toHaveLength(2);
    const followerTpId = syncer.getMirroredState(70)?.followerOrderId;
    const followerSlId = syncer.getMirroredState(71)?.followerOrderId;
    expect(followerTpId).toBe(9001);
    expect(followerSlId).toBe(9002);

    // Master exits via Market Buy and both positions go flat; Master TP/SL silently disappear/complete
    client.emit('props', {
      entityType: 'order',
      eventType: 'Created',
      entity: { id: 72, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Filled', orderType: 'Market', orderQty: 1, cumQty: 1 },
    });
    client.emit('props', {
      entityType: 'order',
      eventType: 'Updated',
      entity: { id: 70, accountId: 100, contractId: 555, ordStatus: 'Completed' },
    });
    client.emit('props', {
      entityType: 'order',
      eventType: 'Deleted',
      entity: { id: 71, accountId: 100, contractId: 555 },
    });
    client.emit('props', {
      entityType: 'position',
      eventType: 'Updated',
      entity: { id: 2, accountId: 200, contractId: 555, netPos: 0 },
    });
    client.emit('props', {
      entityType: 'position',
      eventType: 'Updated',
      entity: { id: 1, accountId: 100, contractId: 555, netPos: 0 },
    });

    await new Promise((r) => setTimeout(r, 80));

    const cancelCalls = client.sent.filter((s) => s.endpoint === 'order/cancelorder');
    const canceledOrderIds = cancelCalls.map((c) => c.body.orderId).sort();
    expect(canceledOrderIds).toEqual([9001, 9002]);
    expect(syncer.getMirroredState(70)?.canceled).toBe(true);
    expect(syncer.getMirroredState(71)?.canceled).toBe(true);

    syncer.stop();
  });

  it('tags follower orders with text and hydrates mappings across restart so cancels still propagate', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tradesync-syncer-'));
    try {
      const store = new SqliteSyncerStore(tmpDir);
      const client1 = new MockTradovateClient();
      const syncer1 = new TradeSyncer(client1, {
        masterAccountId: 100,
        masterAccountName: 'MASTER-01',
        followerAccountId: 200,
        followerAccountName: 'FOLLOWER-01',
        ratio: 1,
        persistence: store,
      });

      client1.emit('sync', { contracts: [{ id: 555, name: 'MNQH7' }], orders: [], positions: [] });
      client1.emit('props', {
        entityType: 'order',
        eventType: 'Created',
        entity: {
          id: 80,
          accountId: 100,
          contractId: 555,
          action: 'Buy',
          orderType: 'Limit',
          orderQty: 6,
          price: 27571.25,
          ordStatus: 'Working',
        },
      });
      await flush();

      const placeCall = client1.sent.find((s) => s.endpoint === 'order/placeorder');
      expect(placeCall?.body.clOrdId).toBe('tradesync:80');
      expect(placeCall?.body.text).toBe('tradesync:80');
      expect(placeCall?.body.customTag50).toBeUndefined();
      syncer1.stop();

      // Simulate restart with a new client and new TradeSyncer hydrated from SQLite
      const client2 = new MockTradovateClient();
      const syncer2 = new TradeSyncer(client2, {
        masterAccountId: 100,
        masterAccountName: 'MASTER-01',
        followerAccountId: 200,
        followerAccountName: 'FOLLOWER-01',
        ratio: 1,
        persistence: store,
      });

      client2.emit('sync', {
        contracts: [{ id: 555, name: 'MNQH7' }],
        orders: [
          {
            id: 80,
            accountId: 100,
            contractId: 555,
            action: 'Buy',
            orderType: 'Limit',
            orderQty: 6,
            price: 27571.25,
            ordStatus: 'Working',
          },
          {
            id: 9001,
            accountId: 200,
            contractId: 555,
            action: 'Buy',
            orderType: 'Limit',
            orderQty: 6,
            price: 27571.25,
            ordStatus: 'Working',
            text: 'tradesync:80',
          },
        ],
        positions: [],
      });
      await flush();

      // Master cancels order 80 after reconnect -> must cancel 9001 (not ignored as baseline)
      client2.emit('props', {
        entityType: 'order',
        eventType: 'Deleted',
        entity: { id: 80, accountId: 100, contractId: 555, ordStatus: 'Canceled' },
      });
      await flush();

      const cancelCall = client2.sent.find((s) => s.endpoint === 'order/cancelorder');
      expect(cancelCall?.body.orderId).toBe(9001);
      expect(syncer2.getMirroredState(80)?.canceled).toBe(true);

      const db = getDatabase(tmpDir);
      const auditCount = (db.prepare('SELECT COUNT(*) AS c FROM order_audit_log').get() as { c: number }).c;
      expect(auditCount).toBeGreaterThanOrEqual(2);

      syncer2.stop();
    } finally {
      closeDatabase(tmpDir);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('cancels orphaned copier-tagged follower orders on snapshot when master order is missing or terminal', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, {
      masterAccountId: 100,
      masterAccountName: 'MASTER-01',
      followerAccountId: 200,
      followerAccountName: 'FOLLOWER-01',
      failsafe: true,
    });

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH7' }],
      orders: [
        {
          id: 9055,
          accountId: 200,
          contractId: 555,
          action: 'Buy',
          orderType: 'Limit',
          orderQty: 6,
          price: 27571.25,
          ordStatus: 'Working',
          clOrdId: 'tradesync:88',
        },
      ],
      positions: [],
    });
    await flush();

    const cancelCall = client.sent.find((s) => s.endpoint === 'order/cancelorder');
    expect(cancelCall?.body.orderId).toBe(9055);
    syncer.stop();
  });

  it('triggers flat-position failsafe if Follower opens a position while Master is already flat', async () => {
    const client = new MockTradovateClient();
    const syncer = new TradeSyncer(client, {
      masterAccountId: 100,
      masterAccountName: 'MASTER-01',
      followerAccountId: 200,
      followerAccountName: 'FOLLOWER-01',
      failsafe: true,
      failsafeDelayMs: 25,
    });

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH7' }],
      orders: [],
      positions: [{ id: 1, accountId: 100, contractId: 555, netPos: 0 }],
    });

    // Follower fills an orphaned Limit order while Master is already flat (0)
    client.emit('props', {
      entityType: 'position',
      eventType: 'Updated',
      entity: { id: 2, accountId: 200, contractId: 555, netPos: 6 },
    });

    await new Promise((r) => setTimeout(r, 80));

    const liqCall = client.sent.find((s) => s.endpoint === 'order/liquidateposition');
    expect(liqCall).toBeDefined();
    expect(liqCall?.body).toEqual({ accountId: 200, contractId: 555, admin: false, isAutomated: true });
    syncer.stop();
  });

  it('treats failureReason === "Success" as success on order/placeorder and order/cancelorder', async () => {
    const client = new MockTradovateClient();
    client.nextResponses.set('order/placeorder', { orderId: 9123, failureReason: 'Success' });
    const syncer = new TradeSyncer(client, baseConfig);

    client.emit('sync', {
      contracts: [{ id: 555, name: 'MNQH7' }],
      orders: [],
      positions: [],
    });

    client.emit('props', {
      entityType: 'order',
      eventType: 'Created',
      entity: {
        id: 95,
        accountId: 100,
        contractId: 555,
        action: 'Buy',
        orderType: 'Limit',
        orderQty: 1,
        price: 27500,
        ordStatus: 'Working',
      },
    });
    await flush();
    expect(syncer.getMirroredState(95)?.followerOrderId).toBe(9123);

    client.nextResponses.set('order/cancelorder', { failureReason: 'Success' });
    client.emit('props', {
      entityType: 'order',
      eventType: 'Deleted',
      entity: { id: 95, accountId: 100, contractId: 555, ordStatus: 'Canceled' },
    });
    await flush();
    expect(syncer.getMirroredState(95)?.canceled).toBe(true);

    syncer.stop();
  });

  it('consistently skips 1-lot Market and Limit orders when fractional ratio rounds to 0 and emits order_skipped_qty', async () => {
    const client = new MockTradovateClient();
    const events: Array<{ code: string; level: string }> = [];
    const syncer = new TradeSyncer(client, {
      masterAccountId: 100,
      masterAccountName: 'MASTER-01',
      followerAccountId: 200,
      followerAccountName: 'FOLLOWER-01',
      ratio: 0.25,
      onEvent: (ev) => events.push({ code: ev.code, level: ev.level }),
    });

    client.emit('sync', { contracts: [{ id: 555, name: 'MNQH7' }], orders: [], positions: [] });
    client.emit('props', {
      eventType: 'Created',
      entityType: 'orderVersion',
      entity: { id: 1, orderId: 201, orderQty: 1, orderType: 'Limit', price: 21500, timeInForce: 'Day' },
    });
    client.emit('props', {
      eventType: 'Created',
      entityType: 'order',
      entity: { id: 201, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Working' },
    });
    client.emit('props', {
      eventType: 'Created',
      entityType: 'orderVersion',
      entity: { id: 2, orderId: 202, orderQty: 1, orderType: 'Market', timeInForce: 'Day' },
    });
    client.emit('props', {
      eventType: 'Created',
      entityType: 'order',
      entity: { id: 202, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Filled', cumQty: 1 },
    });
    await flush();

    expect(client.sent).toEqual([]);
    expect(events).toEqual([
      { code: 'order_skipped_qty', level: 'warn' },
      { code: 'order_skipped_qty', level: 'warn' },
    ]);

    syncer.stop();
  });

  it('emits order_error with Tradovate failureReason when order/placeorder is rejected for size limit', async () => {
    const client = new MockTradovateClient();
    const events: Array<{ code: string; message: string }> = [];
    client.nextResponses.set('order/placeorder', {
      failureReason: 'MaxPosLimitReached',
      failureText: 'Position limit exceeded',
    });
    const syncer = new TradeSyncer(client, {
      masterAccountId: 100,
      masterAccountName: 'MASTER-01',
      followerAccountId: 200,
      followerAccountName: 'FOLLOWER-01',
      ratio: 10,
      onEvent: (ev) => events.push({ code: ev.code, message: ev.message }),
    });

    client.emit('sync', { contracts: [{ id: 555, name: 'MNQH7' }], orders: [], positions: [] });
    client.emit('props', {
      eventType: 'Created',
      entityType: 'orderVersion',
      entity: { id: 1, orderId: 203, orderQty: 5, orderType: 'Market', timeInForce: 'Day' },
    });
    client.emit('props', {
      eventType: 'Created',
      entityType: 'order',
      entity: { id: 203, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Filled', cumQty: 5 },
    });
    await flush();

    expect(events.length).toBe(1);
    expect(events[0].code).toBe('order_error');
    expect(events[0].message).toContain('Position limit exceeded');

    syncer.stop();
  });

  it('does not blindly resend after placeorder timeout and reconciles by clOrdId tag', async () => {
    const client = new MockTradovateClient();
    const events: Array<{ code: string; message: string }> = [];
    const origRequest = client.request.bind(client);
    client.request = async <T = Record<string, unknown>>(endpoint: string, body: unknown = {}): Promise<T> => {
      if (endpoint === 'order/placeorder') {
        client.sent.push({ endpoint, body: body as Record<string, unknown> });
        throw new Error('Request timed out');
      }
      return origRequest<T>(endpoint, body);
    };

    const syncer = new TradeSyncer(client, {
      masterAccountId: 100,
      masterAccountName: 'MASTER-01',
      followerAccountId: 200,
      followerAccountName: 'FOLLOWER-01',
      ratio: 1,
      onEvent: (ev) => events.push({ code: ev.code, message: ev.message }),
    });

    client.emit('sync', { contracts: [{ id: 555, name: 'MNQH7' }], orders: [], positions: [] });
    client.emit('props', {
      eventType: 'Created',
      entityType: 'orderVersion',
      entity: { id: 1, orderId: 401, orderQty: 1, orderType: 'Limit', price: 21000, timeInForce: 'Day' },
    });
    client.emit('props', {
      eventType: 'Created',
      entityType: 'order',
      entity: { id: 401, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Working' },
    });
    await flush();

    expect(events.some((e) => e.code === 'order_uncertain')).toBe(true);
    expect(client.sent.filter((s) => s.endpoint === 'order/placeorder').length).toBe(1);

    // Follow-up master update must NOT resend a second order/placeorder
    client.emit('props', {
      eventType: 'Updated',
      entityType: 'order',
      entity: { id: 401, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Working' },
    });
    await flush();
    expect(client.sent.filter((s) => s.endpoint === 'order/placeorder').length).toBe(1);

    // When Tradovate later reports the follower order with matching clOrdId, reconcile cleanly
    client.emit('props', {
      eventType: 'Created',
      entityType: 'order',
      entity: {
        id: 9401,
        accountId: 200,
        contractId: 555,
        action: 'Buy',
        ordStatus: 'Working',
        clOrdId: 'tradesync:401',
      },
    });
    await flush();
    expect(syncer.getMirroredState(401)?.followerOrderId).toBe(9401);

    syncer.stop();
  });

  it('skips child TP/SL orders when parent entry was rejected on follower', async () => {
    const client = new MockTradovateClient();
    const events: Array<{ code: string; message: string }> = [];
    client.nextResponses.set('order/placeorder', {
      failureReason: 'MaxPosLimitReached',
      failureText: 'Position limit exceeded',
    });

    const syncer = new TradeSyncer(client, {
      masterAccountId: 100,
      masterAccountName: 'MASTER-01',
      followerAccountId: 200,
      followerAccountName: 'FOLLOWER-01',
      ratio: 1,
      onEvent: (ev) => events.push({ code: ev.code, message: ev.message }),
    });

    client.emit('sync', { contracts: [{ id: 555, name: 'MNQH7' }], orders: [], positions: [] });
    // Parent entry #500 fills on master, gets rejected on follower
    client.emit('props', {
      eventType: 'Created',
      entityType: 'orderVersion',
      entity: { id: 1, orderId: 500, orderQty: 2, orderType: 'Market', timeInForce: 'Day' },
    });
    client.emit('props', {
      eventType: 'Created',
      entityType: 'order',
      entity: { id: 500, accountId: 100, contractId: 555, action: 'Buy', ordStatus: 'Filled', cumQty: 2 },
    });
    await flush();

    // Child SL #501 with parentId: 500 activates on master -> must be skipped on follower
    client.emit('props', {
      eventType: 'Created',
      entityType: 'orderVersion',
      entity: { id: 2, orderId: 501, orderQty: 2, orderType: 'Stop', stopPrice: 20950, timeInForce: 'GTC' },
    });
    client.emit('props', {
      eventType: 'Created',
      entityType: 'order',
      entity: { id: 501, accountId: 100, contractId: 555, action: 'Sell', ordStatus: 'Working', parentId: 500 },
    });
    await flush();

    // Only the rejected parent entry should have been attempted
    expect(client.sent.filter((s) => s.endpoint === 'order/placeorder').length).toBe(1);
    expect(events.some((e) => e.code === 'order_skipped_orphan')).toBe(true);

    syncer.stop();
  });
});
