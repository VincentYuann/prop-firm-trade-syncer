# TradeSync — Tradovate Trade Copier

Local Master → Follower trade copier and risk cockpit for Tradovate accounts (including prop-firm-hosted Tradovate logins) using browser-captured session tokens and WebSockets.

![TradeSync Cockpit](docs/cockpit-demo.png)

## Quick Start

### Universal (Windows / macOS / Linux)
```bash
npm start
```
Then open `http://localhost:5173`, go to **Connections → Add Connection**, sign in once in the Chrome/Edge window, and switch to **Cockpit**.

### Windows Double-Click Launcher
Double-click **`start.bat`** *(Windows only)* in the project folder. It installs dependencies if needed, starts the backend + UI, and opens `http://localhost:5173`.

## Windows Launcher

- **`start.bat`** *(Windows)* — One-click launcher that installs missing dependencies, starts the app, and opens `http://localhost:5173`. (Does not affect macOS or Linux users.)

## Safety & Reliability
- **Tagged orders:** Copies are tagged (`clOrdId`/`text`) and persisted in SQLite so restarts clean up leftover orders.
- **Orphan TP/SL guard:** Child orders whose parent entry failed on a follower are skipped immediately.
- **Flat-account failsafe:** Closes stray follower positions if the main account goes flat while a follower stays open.
- **No accidental flips:** Closing orders are capped to the follower's actual open size.
- **No blind retries:** Timed-out orders are marked uncertain and reconciled by tag instead of resent.
- **Consistent rounding:** Small multipliers (e.g., `0.25x` on 1 lot) skip consistently across Market and Limit/Stop orders.
- **Broker-driven limits:** Warns using Tradovate's real account limits (`userAccountPositionLimit` / `userAccountRiskParameter`) — nothing hardcoded.
- **Single-instance lock:** Blocks a second copy on the same PC with a native OS warning pop-up.
- **Encrypted local creds:** `data/.credentials.json` uses AES-256-GCM with the key stored outside OneDrive.
- **Clear alerts:** Tradovate rejections and warnings show in Cockpit and via optional desktop notifications.
- **Offline tests:** Unit tests run against a mock broker (never real accounts); always verify positions directly in Tradovate after disconnects.

## Dev & Test Commands
- `npm test` — Run unit tests (`vitest`)
- `npm run build` — Typecheck and build client bundle
- `npm run typecheck` — Run TypeScript checks

## Tradovate API Spec (Optional for AI Agents / Contributors)
`openapi.json` is gitignored so we don't redistribute Tradovate's spec. To enable local schema lookups for [`.agents/skills/tradovate-api/SKILL.md`](.agents/skills/tradovate-api/SKILL.md), open `https://api.tradovate.com/`, click **Download** under *Org Admin Tradovate API*, and save the file to `.agents/skills/tradovate-api/references/openapi.json`.

See [ARCHITECTURE.md](ARCHITECTURE.md) for non-obvious syncer, risk, and security rules, and [docs/open-source-research.md](docs/open-source-research.md) for notes comparing public Tradovate copiers.
