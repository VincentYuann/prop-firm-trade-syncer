import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dbCache = new Map<string, DatabaseSync>();

const DB_FILENAME = 'tradesync.db';
const LEGACY_DB_FILENAME = 'tradosynco.db';

function migrateLegacyDatabase(rootDir: string, dbPath: string): void {
  if (fs.existsSync(dbPath)) return;
  const legacyPath = path.resolve(rootDir, LEGACY_DB_FILENAME);
  if (!fs.existsSync(legacyPath)) return;
  for (const suffix of ['', '-wal', '-shm']) {
    const src = `${legacyPath}${suffix}`;
    const dest = `${dbPath}${suffix}`;
    if (fs.existsSync(src) && !fs.existsSync(dest)) {
      fs.renameSync(src, dest);
    }
  }
}

export function getDatabase(rootDir: string): DatabaseSync {
  const dbPath = path.resolve(rootDir, DB_FILENAME);
  const existing = dbCache.get(dbPath);
  if (existing) return existing;

  fs.mkdirSync(rootDir, { recursive: true });
  migrateLegacyDatabase(rootDir, dbPath);
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fills (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL,
      account_id INTEGER,
      contract_id INTEGER NOT NULL,
      contract_name TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      trade_date TEXT NOT NULL,
      action TEXT NOT NULL,
      qty REAL NOT NULL,
      price REAL NOT NULL,
      fee REAL NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_fills_trade_date ON fills(trade_date);
    CREATE INDEX IF NOT EXISTS idx_fills_account_id ON fills(account_id);

    CREATE TABLE IF NOT EXISTS fill_fees (
      fill_id INTEGER PRIMARY KEY,
      total_fee REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trades (
      id INTEGER PRIMARY KEY,
      position_id INTEGER NOT NULL,
      account_id INTEGER,
      account_name TEXT NOT NULL,
      contract_id INTEGER NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      qty REAL NOT NULL,
      entry_price REAL NOT NULL,
      exit_price REAL NOT NULL,
      entry_time TEXT NOT NULL,
      exit_time TEXT NOT NULL,
      trade_date TEXT NOT NULL,
      gross_pnl REAL NOT NULL,
      fees REAL NOT NULL,
      net_pnl REAL NOT NULL,
      duration_sec INTEGER NOT NULL,
      source TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_trades_account_date ON trades(account_id, trade_date);
    CREATE INDEX IF NOT EXISTS idx_trades_exit_time ON trades(exit_time);

    CREATE TABLE IF NOT EXISTS daily_snapshots (
      key TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      account_id INTEGER NOT NULL,
      account_name TEXT NOT NULL,
      realized_pnl REAL NOT NULL,
      fees REAL NOT NULL,
      balance REAL,
      trades_count INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_daily_snapshots_account_date ON daily_snapshots(account_id, date);

    CREATE TABLE IF NOT EXISTS cash_balance_logs_seen (
      id TEXT PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS contract_multipliers (
      symbol TEXT PRIMARY KEY,
      multiplier REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ui_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      config_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS copier_order_map (
      master_order_id INTEGER NOT NULL,
      follower_account_id INTEGER NOT NULL,
      follower_order_id INTEGER,
      contract_id INTEGER,
      filled_copied_qty REAL NOT NULL DEFAULT 0,
      canceled INTEGER NOT NULL DEFAULT 0,
      last_sent_json TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (master_order_id, follower_account_id)
    );
    CREATE INDEX IF NOT EXISTS idx_copier_order_map_follower ON copier_order_map(follower_account_id, follower_order_id);

    CREATE TABLE IF NOT EXISTS order_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL,
      account_id INTEGER,
      order_id INTEGER,
      event_type TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      ord_status TEXT,
      action TEXT,
      contract_id INTEGER,
      qty REAL,
      cum_qty REAL,
      price REAL,
      stop_price REAL,
      text TEXT,
      raw_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_order_audit_log_account_ts ON order_audit_log(account_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_order_audit_log_order ON order_audit_log(order_id);
  `);

  dbCache.set(dbPath, db);
  return db;
}

export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
    }
    throw err;
  }
}

export function closeDatabase(rootDir: string): void {
  const dbPath = path.resolve(rootDir, DB_FILENAME);
  const db = dbCache.get(dbPath);
  if (db) {
    try {
      db.close();
    } catch {
    }
    dbCache.delete(dbPath);
  }
}
