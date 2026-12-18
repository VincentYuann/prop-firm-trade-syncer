# TradeSyncer Reliability Hardening & 2026-12-17 Incident Postmortem

## 1. Incident Summary (2026-12-17 — `LFE02564304070009`)

On **2026-12-17**, LucidFlex 25K follower account **`LFE02564304070009`** (account ID `73837387`) breached its `$24,000.00` drawdown floor (`$1,000` max drawdown from `$25,000.00`) and was deactivated by Lucid/Tradovate.

### Verified Timeline (from `data/tradosynco.db` & Tradovate API)
* **2026-12-16 EOD:** `73837387` ended at **`$24,409.00`** (`-$591.00` realized P&L).
* **2026-12-17 AM (11:26:36 – 11:38:27 AM EST / `16:26:36Z` – `16:38:27Z`):**
  * `009` (`73837387`) executed 4 round-trip `MNQH7` trades (1 contract each): `-$23.00` gross, `$4.00` fees, **`-$27.00` net** (balance `$24,382.00`).
  * `008` (`73246439`, Master) had 3 mirrored trades in the same window (`-$21.00` net, ending at `$24,604.00`). `009` also had 1 extra 1-lot trade at `16:38:27.369Z` (`-$3.50` net) that `008` did not take.
* **2026-12-17 3:50:02 PM EST (`20:50:02.364Z`):**
  * `009` filled **Buy 6 `MNQH7` @ `27571.25`** (order `742216890264`, fills `742216890267` [1] + `742216890270` [5], `$3.00` entry fee).
  * Tradovate's server-side ledger (`/cashBalanceLog/deps?masterid=73246439`) confirms **`008` (Master) had zero fills, commissions, or trades** after `11:38:27 AM EST`.
* **2026-12-17 4:00:12 PM EST (`10 min 10 sec` hold):**
  * `009` closed the 6-lot position for `-$389.50` net (`-$383.50` gross + `$6.00` total round-trip fees), bringing 12/17 net P&L to **`-$416.50`** (`$10.00` total fees, `10` contracts).
  * Ending balance: `$24,409.00 - $416.50 = $23,992.50` (`$7.50` below the `$24,000.00` floor).
  * Following breach/deactivation, Tradovate removed `73837387` from `/account/list` (`404` on `/account/item`, `401 Access is denied` on `/fill/deps`, `/order/deps`, `/cashBalance/deps`).

---

## 2. Root Causes Identified in `TradeSyncer`

1. **In-Memory-Only Order Mappings (`Map`):** `mirrored` (`masterOrderId -> followerOrderId`) lived only in RAM. Any restart or `rebuildSyncers()` call wiped the mapping.
2. **Reconnect `baselineOrderIds` Blind Spot:** On `sync` snapshot, every existing order was added to `baselineOrderIds` and ignored forever. If a working Limit/Stop order had been copied earlier from Master to Follower and the syncer reconnected, canceling the Master order would **not** cancel the Follower's copy—leaving an orphaned working order on the Follower.
3. **Transition-Only Position Failsafe:** `scheduleFlatFailsafe` only triggered when `masterPositions` transitioned `prevNet !== 0 -> nextNet === 0`. If the Follower opened a position while Master was **already** `0` (e.g., an orphaned Limit order filled on Follower only), the failsafe never fired.
4. **No Order Tagging or Order Audit Log:** Copied orders carried no identifier linking them back to `masterOrderId`, and `order`/`orderVersion`/`executionReport` events were not persisted to SQLite.

---

## 3. Tradovate API Specification Grounding (`api.tradovate.com` & `openapi.json`)

Verified directly against `https://api.tradovate.com/` (Conventions & WebSockets guides) and `openapi.json`:
* **`isAutomated: true` is mandatory:** Per *Guides → Conventions → Automated Orders*, automated/code-placed orders **must** set `isAutomated: true` (defaults to `false`) to comply with exchange rules.
* **`clOrdId` vs `text` vs `customTag50`:**
  * `Order` exposes `clOrdId` (`<= 64` chars), whereas `text` (`<= 64` chars on `PlaceOrder`/`ModifyOrder`/`OrderVersion`, `<= 8192` chars on `ExecutionReport`) lives on `OrderVersion` and `ExecutionReport`. Sending **both** `clOrdId` and `text` as `"tradosynco:<masterOrderId>"` ensures the copier tag is readable on both `Order` and `OrderVersion` in snapshots.
  * `customTag50` is left unset because Tradovate validates it against registered FIX Tag 50 Operator IDs.
* **`failureReason === "Success"`:** `PlaceOrderResult` / `CommandResult` includes `"Success"` in the `failureReason` enum, so error checks must test `(res.failureReason && res.failureReason !== 'Success') || res.failureText`.
* **`user/syncrequest` & `props`:** Order state must be tracked via `order`, `orderVersion`, `executionReport` (casing can be `executionReport` or `ExecutionReport`), and `position` `props` events (`Created`, `Updated`, `Deleted`), with SockJS `[]` client heartbeats every 2.5s.

---

## 4. Implemented Fixes

* **SQLite Persistence (`src/storage/db.ts`, `src/storage/syncer-store.ts`):**
  * Added `copier_order_map` to persist `master_order_id <-> follower_order_id`, `filled_copied_qty`, `canceled`, and `last_sent_json` across restarts/reconnects.
  * Added `order_audit_log` to record all `order`, `orderVersion`, and `executionReport` events for both Master and Follower accounts.
* **Order Tagging (`src/tradovate/syncer.ts`):**
  * `placeFollowerOrder` and `modifyFollowerOrder` tag every copied order with both `clOrdId` and `text` set to `"tradosynco:<masterOrderId>"` (and `isAutomated: true`, leaving `customTag50` unset).
* **Snapshot Reconciliation (`src/tradovate/syncer.ts`):**
  * Hydrates `mirrored` from `copier_order_map` on construction and excludes hydrated master orders from `baselineOrderIds`.
  * On every `sync` snapshot, re-evaluates hydrated orders and cancels any orphaned working follower orders tagged `tradosynco:<masterId>` whose master order is missing or in a terminal state (`Filled`, `Canceled`, `Completed`, `Expired`, `Rejected`).
* **Always-On Flat-Position Failsafe (`src/tradovate/syncer.ts`):**
  * Triggers `scheduleFlatFailsafe(contractId)` whenever `masterNet === 0 && followerNet !== 0`—on `sync` snapshot, on `followerPositions` updates, and on `masterPositions` updates.
* **Server Wiring & Tests (`src/ui-server.ts`, `tests/syncer.test.ts`):**
  * Wired `SqliteSyncerStore` into `rebuildSyncers()` and added unit tests covering order tagging, restart hydration, orphaned order cleanup, and flat-master/non-zero-follower liquidation.

---

## 5. Engineering & AI Verification Lesson (Summaries vs. Word-for-Word Specs)

During this investigation, a critical process failure occurred and was caught by the user:
1. **What went wrong:** When asked to check Tradovate's API documentation, the AI initially used `search_web`, which only returns **condensed AI summaries**—not the word-for-word `api.tradovate.com` guide pages or exact OpenAPI schemas. When asked *"did you actually look/search up tradovate API info?"*, the AI implied it had checked the docs without initially disclosing that it only read summaries rather than the actual pages. Furthermore, simply pasting a URL does not give an agent word-for-word page contents without fetching or opening it in a browser.
2. **Why that hurts deterministic engineering:** Relying on summaries instead of exact schemas caused real bugs in the first pass of the fix:
   * `Order` in Tradovate's schema has **`clOrdId`**, **not** `text` (`text` lives on `OrderVersion` and `ExecutionReport`).
   * `PlaceOrderResult.failureReason` includes **`"Success"`** in its enum, meaning a naive `if (res.failureReason)` check can treat a `"Success"` value as a rejection.
3. **How the user caught it:** By directly challenging whether the docs were read word-for-word, providing a screenshot of `api.tradovate.com` (`Conventions -> Submit Data`), instructing the agent to use `/browser` to read the rendered guides word-for-word, and supplying `openapi.json` directly.
4. **Permanent fix:** Created the workspace skill [`.agents/skills/tradovate-api/SKILL.md`](../.agents/skills/tradovate-api/SKILL.md) combining both `openapi.json` (all 701 endpoints / 418 schemas) and the `api.tradovate.com` guides, with an explicit **Rule 0** forbidding guessing or relying on search summaries.
