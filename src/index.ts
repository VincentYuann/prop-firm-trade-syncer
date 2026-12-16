import fs from 'node:fs';
import path from 'node:path';
import { captureTokenWithPlaywright, maskToken } from './auth.js';
import type { SavedTokenFile } from './types.js';
import { saveTokenFile, validateTradovateToken } from './validate.js';

const ROOT_DIR = process.cwd();
const SESSION_DIR = path.join(ROOT_DIR, '.session');
const TOKEN_FILE = path.join(ROOT_DIR, '.token.json');

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const validateOnly = args.has('--validate-only');
  const fresh = args.has('--fresh');

  let env: 'demo' | 'live';
  let token: string;
  let restBaseUrl: string | undefined;
  let wsUrl: string | undefined;

  if (validateOnly) {
    if (!fs.existsSync(TOKEN_FILE)) {
      throw new Error(`No ${TOKEN_FILE} found. Run "npm run auth" first.`);
    }
    const saved = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')) as SavedTokenFile;
    env = saved.env;
    token = saved.accessToken;
    restBaseUrl = saved.restBaseUrl;
    wsUrl = saved.wsUrl;
    console.log(`[cli] Loaded saved token from .token.json (${env.toUpperCase()}, ${maskToken(token)})`);
  } else {
    const captured = await captureTokenWithPlaywright({
      sessionDir: SESSION_DIR,
      fresh,
    });
    env = captured.env;
    token = captured.accessToken;
    restBaseUrl = captured.restBaseUrl;
    wsUrl = captured.wsUrl;
  }

  const report = await validateTradovateToken(env, token, { restBaseUrl, wsUrl });
  const output = saveTokenFile(TOKEN_FILE, report);

  console.log('\n=== Tradovate Token Validated ===');
  console.log(`Environment : ${output.env.toUpperCase()}`);
  console.log(`REST Base   : ${output.restBaseUrl}`);
  console.log(`WS Endpoint : ${output.wsUrl}`);
  console.log(`User        : ${output.username ?? 'N/A'} (id: ${output.userId ?? 'N/A'})`);
  console.log(`Token       : ${maskToken(output.accessToken)}`);
  console.log(`Expires At  : ${output.expirationTime ?? 'Unknown'}`);
  console.log(`WebSocket   : ${report.wsVerified ? 'VERIFIED' : 'FAILED'} (${report.wsSummary})`);
  console.log(`Accounts    : ${output.accounts.length}`);
  for (const acct of output.accounts) {
    console.log(`  - ${acct.name} (id=${acct.id}, type=${acct.accountType ?? 'N/A'}, active=${acct.active ?? 'N/A'})`);
  }
  console.log(`\nSaved validated session to ${TOKEN_FILE}`);
}

main().catch((err) => {
  console.error('\n[error]', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
