import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AnalyticsStore, type AnalyticsStoreFile } from '../src/storage/analytics.js';
import { closeDatabase } from '../src/storage/db.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tradosynco-sqlite-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    closeDatabase(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('AnalyticsStore (SQLite)', () => {
  it('persists trades, fills, and snapshots across database reopen', () => {
    const dir = makeTempDir();
    const backup: AnalyticsStoreFile = {
      version: 1,
      consistencyTargetPct: 30,
      lastSyncedAt: '2026-12-16T15:00:00.000Z',
      fills: {
        '101': {
          id: 101,
          orderId: 1,
          accountId: 500,
          contractId: 10,
          contractName: 'MNQH7',
          timestamp: '2026-12-16T14:00:00.000Z',
          tradeDate: '2026-12-16',
          action: 'Buy',
          qty: 2,
          price: 21000,
          fee: 1.24,
        },
      },
      fillFees: { '101': 1.24 },
      trades: {
        '201': {
          id: 201,
          positionId: 99,
          accountId: 500,
          accountName: 'Lucid Funded',
          contractId: 10,
          symbol: 'MNQ',
          side: 'Long',
          qty: 2,
          entryPrice: 21000,
          exitPrice: 21025,
          entryTime: '2026-12-16T14:00:00.000Z',
          exitTime: '2026-12-16T14:05:00.000Z',
          tradeDate: '2026-12-16',
          grossPnl: 100,
          fees: 2.48,
          netPnl: 97.52,
          durationSec: 300,
          source: 'tradovate-pair',
        },
      },
      dailySnapshots: {
        '500:2026-12-16': {
          key: '500:2026-12-16',
          date: '2026-12-16',
          accountId: 500,
          accountName: 'Lucid Funded',
          realizedPnL: 100,
          fees: 2.48,
          balance: 25097.52,
          tradesCount: 1,
          updatedAt: '2026-12-16T14:05:00.000Z',
        },
      },
      cashBalanceLogsSeen: { '9001': true },
      contractMultipliers: { MNQ: 2 },
    };

    const store = new AnalyticsStore(dir);
    store.importBackup(backup);
    expect(fs.existsSync(path.join(dir, 'tradosynco.db'))).toBe(true);

    const res = store.query();
    expect(res.kpis.totalTrades).toBe(1);
    expect(res.kpis.netPnl).toBeCloseTo(97.52, 2);
    expect(res.kpis.consistencyTargetPct).toBe(30);
    expect(res.syncMeta.storedFills).toBe(1);
    expect(res.syncMeta.storedTrades).toBe(1);
    expect(res.syncMeta.storedLogs).toBe(1);

    closeDatabase(dir);
    const reopened = new AnalyticsStore(dir);
    const exported = reopened.exportBackup();
    expect(exported.trades['201']?.accountName).toBe('Lucid Funded');
    expect(exported.fills['101']?.contractName).toBe('MNQH7');
  });
});
