# Architecture & Non-Obvious Rules

Important behavioral guarantees that are intentionally documented here rather than in inline code comments.

## Tradovate Auth & WebSocket (`src/tradovate/auth.ts`, `src/tradovate/validate.ts`, `src/tradovate/ws-client.ts`)
- **Browser token capture:** `captureTokenWithPlaywright` restricts `localStorage`/`sessionStorage` token scanning to `tradovate.com` and `ninjatrader.com` hostnames.
- **Session scoping:** `user/syncrequest` sends `{"users": [userId]}` when `userId` is known so the snapshot and `props` stream bind to the authenticated user.
- **Token renewal:** Renewals run 10 minutes before `expirationTime` (or every 45 minutes if `expirationTime` is missing/unparseable). `performTokenRenewal` re-checks `closedManually` after async fetches so `close()` cannot race with a pending renewal.

## Order Mirroring & Safety (`src/tradovate/syncer.ts`, `src/storage/syncer-store.ts`)
- **Persistent order mapping & audit log:** `copier_order_map` and `order_audit_log` in SQLite persist `masterOrderId <-> followerOrderId` state and all `order`/`orderVersion`/`executionReport` events across restarts and `rebuildSyncers()`. Hydrated master orders are excluded from `baselineOrderIds` so cancels/modifies still propagate after reconnects.
- **Copier order tagging (`clOrdId` + `text`):** `order/placeorder` and `order/modifyorder` tag copied orders with both `clOrdId` and `text` set to `"tradesync:<masterOrderId>"` alongside `isAutomated: true` (never `customTag50`, which Tradovate validates against registered FIX Tag 50 IDs). On `sync` snapshots, orphaned working follower orders tagged `tradesync:` (or legacy `tradosynco:`, checked via `order.clOrdId ?? orderVersion?.text ?? order.text`) whose master order is missing or terminal are automatically canceled when `failsafe` is enabled.
- **Position-aware Market exits & always-on flat failsafe:** If Master closes to flat (`0`) while Follower is already flat (`0`), the closing Market order is skipped (`clampMarketDelta`). Whenever `failsafe` is enabled and `masterNet === 0 && followerNet !== 0` (on snapshot or any master/follower position update), `scheduleFlatFailsafe` liquidates the stray follower position and cancels orphaned working orders.
- **Time-in-force preservation:** Modifications preserve `orderVersion.timeInForce` before falling back to `order.timeInForce` or `'Day'`, preventing rejections on `'GTC'` orders.
- **Rejection checks:** `order/placeorder`, `order/modifyorder`, `order/cancelorder`, and `order/liquidateposition` all check `(res?.failureReason && res.failureReason !== 'Success') || res?.failureText` even when the WS frame status is `200`.
- **Listener cleanup:** `TradeSyncer.stop()` detaches its bound `onSync` and `onProps` listeners from `TradovateWsClient` so `rebuildSyncers()` never leaks listeners.
- **Postmortem & Tradovate API notes:** See [`docs/syncer-reliability-and-postmortem.md`](docs/syncer-reliability-and-postmortem.md).

## UI Server & Risk Enforcement (`src/ui-server.ts`)
- **Local-only binding & Origin checks:** Binds strictly to `127.0.0.1` (default port `3847`, configurable via `PORT`) and rejects non-local `Origin` headers (`403`) on HTTP mutations and `/ws` upgrades.
- **Snapshot replay on rebuild:** `rebuildSyncers()` replays the current `accounts`/`orders`/`positions`/`contracts` snapshot into newly created `TradeSyncer` instances so baseline orders and positions are never lost after config changes.
- **No early unlock:** Account lockouts (`lockoutStatusMap` via `/user/createaccountlockout` & `/user/accountlockoutstatus`) and intraday rule locks (`intradayLocked`) cannot be unlocked early via the API; timed locks expire automatically and `17:00 CT` locks reset using `America/Chicago` timezone math (`getNext1700CtEpochMs`).
- **Real account names:** `TradeSyncer` always receives Tradovate's official `account.name` for `accountSpec`, never the user-editable UI nickname.
