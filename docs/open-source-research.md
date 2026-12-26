# Open-Source Research & Architecture Notes

> December 25, 2026 — High-level comparison with public GitHub Tradovate copiers, kept out of `README.md` to keep public docs concise.

## The Landscape

Open-source Tradovate trade copiers are rare. GitHub searches returned only **9–19 repos** (mostly 0–4 stars, prototypes, closed-source trackers, or MT4/MT5 tools).

- **`Youcxf/Localfill`** (22 ★, MIT, active) is the **only** polished, active peer.
- **Other repos** (`cascade`, `futures-broker-copytrader`, `copier-service`, `tradovate-copier`, `trade-copier-proof`) are early prototypes, platform-specific add-ons, or simulations—useful as occasional ideas, not real competitors.

## Two Different Architectures

| | **`Localfill`** | **`prop-firm-trade-syncer` (ours)** |
|---|---|---|
| **Trigger** | Webhooks (TradingView alerts) & REST API | Direct Tradovate `user/syncrequest` WebSocket |
| **Workflow** | Automated strategies & scripts | Manual Master → Follower copying |
| **Dependencies** | Paid TradingView plan + tunnel (for TV alerts) | Free; no TradingView plan or tunnel needed |
| **Runtime** | Headless Python + Docker | Local Node.js + visible Playwright login |

## Implemented Safety Upgrades

1. **Single-instance lock** (`src/server/instance-lock.ts`) — PID lockfile + `EADDRINUSE` check with native OS popup (Windows, macOS, Linux fallback) so two copies can't double-trade the same accounts.
2. **Cross-platform encrypted credentials** (`src/server/stores.ts`) — AES-256-GCM encryption for `data/.credentials.json` with a random 32-byte key stored outside OneDrive in the OS local app-data folder.
3. **No blind retries on timeouts** (`src/tradovate/syncer.ts`) — Marks uncertain orders instead of resending, reconciles via `clOrdId`/`text` tag when WebSocket updates arrive, and alerts in Cockpit.

## Intentionally Skipped (For Now)

- **Flat local `maxQty` cap** — Different markets (`MNQ` vs `NQ`, `MES` vs `ES`) and account tiers (eval vs funded) have different limits; we let Tradovate enforce true per-product limits and surface its rejection messages directly.
- **Target-position sync (`position` mode)** — Our order-level mirroring + `clampMarketDelta` + flat-position failsafe already cover manual Limit/Stop/TP/SL trading cleanly.
- **Docker** — Our login flow uses a visible Chrome/Edge window (`headless: false`) for logins, 2FA, and captchas. Running natively via `npm start` / `start.bat` is simpler and cleaner than container GUI plumbing.
- **TradingView webhook scraping / extensions** — Unnecessary because Tradovate's WebSocket already broadcasts fills directly, even for orders placed through TradingView's Tradovate integration.
