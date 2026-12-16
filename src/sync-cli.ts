import fs from 'node:fs';
import path from 'node:path';
import { captureTokenWithPlaywright } from './auth.js';
import { TradeSyncer } from './syncer.js';
import type { SavedTokenFile } from './types.js';
import { validateTradovateToken } from './validate.js';
import { TradovateWsClient } from './ws-client.js';

const ROOT_DIR = process.cwd();
const SESSION_DIR = path.join(ROOT_DIR, '.session');
const TOKEN_FILE = path.join(ROOT_DIR, '.token.json');

function getArgValue(args: string[], prefix: string): string | undefined {
  const match = args.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length).trim() : undefined;
}

function saveTokenFile(report: Awaited<ReturnType<typeof validateTradovateToken>>): SavedTokenFile {
  const output: SavedTokenFile = {
    env: report.env,
    restBaseUrl: report.restBaseUrl,
    wsUrl: report.wsUrl,
    accessToken: report.accessToken,
    expirationTime: report.expirationTime,
    userId: report.userId,
    username: report.username,
    accounts: report.accounts.map((a) => ({
      id: a.id,
      name: a.name,
      accountType: a.accountType,
      active: a.active,
    })),
    wsVerified: report.wsVerified,
    capturedAt: new Date().toISOString(),
  };
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(output, null, 2), 'utf8');
  return output;
}

async function ensureVerifiedSession(): Promise<SavedTokenFile> {
  if (fs.existsSync(TOKEN_FILE)) {
    const existing = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')) as SavedTokenFile;
    try {
      console.log('[pipeline] Found .token.json — validating existing session...');
      const report = await validateTradovateToken(existing.env, existing.accessToken, {
        restBaseUrl: existing.restBaseUrl,
        wsUrl: existing.wsUrl,
      });
      return saveTokenFile(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`[pipeline] Saved token invalid or expired (${msg}). Opening browser login...`);
    }
  } else {
    console.log('[pipeline] No .token.json found. Opening browser login...');
  }

  const captured = await captureTokenWithPlaywright({ sessionDir: SESSION_DIR });
  const report = await validateTradovateToken(captured.env, captured.accessToken, {
    restBaseUrl: captured.restBaseUrl,
    wsUrl: captured.wsUrl,
  });
  return saveTokenFile(report);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const ratioRaw = getArgValue(args, '--ratio=');
  const ratio = ratioRaw ? Number(ratioRaw) : 1;
  if (!Number.isFinite(ratio) || ratio <= 0) {
    throw new Error(`Invalid --ratio=${ratioRaw}`);
  }

  const saved = await ensureVerifiedSession();
  if (saved.accounts.length < 2) {
    throw new Error(`Need at least 2 accounts in .token.json (found ${saved.accounts.length}).`);
  }

  const masterNameArg = getArgValue(args, '--master=');
  const followerNameArg = getArgValue(args, '--follower=');

  const master =
    (masterNameArg
      ? saved.accounts.find((a) => a.name === masterNameArg)
      : saved.accounts[0]) ?? saved.accounts[0];

  const follower =
    (followerNameArg
      ? saved.accounts.find((a) => a.name === followerNameArg)
      : saved.accounts.find((a) => a.id !== master.id)) ??
    saved.accounts.find((a) => a.id !== master.id);

  if (!master || !follower || master.id === follower.id) {
    throw new Error('Could not resolve distinct Master and Follower accounts.');
  }

  console.log('\n=== Tradovate Syncer (Design A) ===');
  console.log(`Mode     : ${dryRun ? 'DRY-RUN (no orders sent)' : 'LIVE EXECUTION'}`);
  console.log(`Master   : ${master.name} (id=${master.id})`);
  console.log(`Follower : ${follower.name} (id=${follower.id})`);
  console.log(`Ratio    : ${ratio}x`);
  console.log(`WS URL   : ${saved.wsUrl}\n`);

  const client = new TradovateWsClient({
    restBaseUrl: saved.restBaseUrl,
    wsUrl: saved.wsUrl,
    accessToken: saved.accessToken,
    expirationTime: saved.expirationTime,
    onTokenRenewed: (nextToken, nextExpiration) => {
      saved.accessToken = nextToken;
      saved.expirationTime = nextExpiration;
      fs.writeFileSync(TOKEN_FILE, JSON.stringify(saved, null, 2), 'utf8');
    },
  });

  const syncer = new TradeSyncer(client, {
    masterAccountId: master.id,
    masterAccountName: master.name,
    followerAccountId: follower.id,
    followerAccountName: follower.name,
    ratio,
    dryRun,
  });

  let refreshingAuth = false;
  client.on('authExpired', () => {
    if (refreshingAuth) return;
    refreshingAuth = true;
    void (async () => {
      try {
        const captured = await captureTokenWithPlaywright({ sessionDir: SESSION_DIR });
        const report = await validateTradovateToken(captured.env, captured.accessToken, {
          restBaseUrl: captured.restBaseUrl,
          wsUrl: captured.wsUrl,
        });
        const fresh = saveTokenFile(report);
        client.updateToken(fresh.accessToken, fresh.expirationTime);
        await client.connect();
        console.log('[cli] Re-authenticated and syncer is live again.');
      } catch (err) {
        console.error(
          '[cli] Auto re-auth failed:',
          err instanceof Error ? err.message : String(err),
        );
      } finally {
        refreshingAuth = false;
      }
    })();
  });

  const shutdown = () => {
    console.log('\n[cli] Shutting down...');
    syncer.stop();
    client.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await client.connect();
  console.log('[cli] Syncer is live. Waiting for Master trades (Ctrl+C to stop)...');
}

main().catch((err) => {
  console.error('\n[error]', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
