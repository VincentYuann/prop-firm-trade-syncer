import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { TradeSyncer } from '../src/syncer.js';
import type { ITradovateClient } from '../src/ws-client.js';

interface SentCall {
  endpoint: string;
  body: Record<string, unknown>;
}

class MockTradovateClient extends EventEmitter implements ITradovateClient {
  sent: SentCall[] = [];
  private nextOrderId = 9000;

  async request<T = Record<string, unknown>>(endpoint: string, body: unknown = {}): Promise<T> {
    this.sent.push({ endpoint, body: body as Record<string, unknown> });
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
          isAutomated: true,
        },
      },
    ]);

    syncer.stop();
  });
});
