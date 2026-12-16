# Architecture & Non-Obvious Rules

Important behavioral guarantees that are intentionally documented here rather than in inline code comments.

## Tradovate Auth & WebSocket (`src/auth.ts`, `src/validate.ts`, `src/ws-client.ts`)
- **Browser token capture:** `captureTokenWithPlaywright` restricts `localStorage`/`sessionStorage` token scanning to `tradovate.com` and `ninjatrader.com` hostnames.
- **Session scoping:** `user/syncrequest` sends `{"users": [userId]}` when `userId` is known so the snapshot and `props` stream bind to the authenticated user.
- **Token renewal:** Renewals run 10 minutes before `expirationTime` (or every 45 minutes if `expirationTime` is missing/unparseable). `performTokenRenewal` re-checks `closedManually` after async fetches so `close()` cannot race with a pending renewal.

## Order Mirroring & Safety (`src/syncer.ts`)
- **Position-aware Market exits (`clampMarketDelta`):** If Master closes to flat (`0`) while Follower is already flat (`0`), the closing Market order is skipped so Follower does not open an accidental opposite position. If Follower has fewer contracts than Master's exit, the exit is clamped to Follower's open size.
- **Time-in-force preservation:** Modifications preserve `orderVersion.timeInForce` before falling back to `order.timeInForce` or `'Day'`, preventing rejections on `'GTC'` orders.
- **Rejection checks:** `order/placeorder`, `order/modifyorder`, `order/cancelorder`, and `order/liquidateposition` all check `failureReason` / `failureText` even when the WS frame status is `200`.
- **Listener cleanup:** `TradeSyncer.stop()` detaches its bound `onSync` and `onProps` listeners from `TradovateWsClient` so `rebuildSyncers()` never leaks listeners.

## UI Server & Risk Enforcement (`src/ui-server.ts`)
- **Local-only binding & Origin checks:** Binds strictly to `127.0.0.1:3847` and rejects non-local `Origin` headers (`403`) on HTTP mutations and `/ws` upgrades.
- **Snapshot replay on rebuild:** `rebuildSyncers()` replays the current `accounts`/`orders`/`positions`/`contracts` snapshot into newly created `TradeSyncer` instances so baseline orders and positions are never lost after config changes.
- **No early unlock:** Account locks (`accountLocks`) and intraday rule locks (`intradayLocked`) cannot be unlocked early via the API; timed locks expire automatically and `17:00 CT` locks reset using `America/Chicago` timezone math (`getNext1700CtEpochMs`).
- **Real account names:** `TradeSyncer` always receives Tradovate's official `account.name` for `accountSpec`, never the user-editable UI nickname.
