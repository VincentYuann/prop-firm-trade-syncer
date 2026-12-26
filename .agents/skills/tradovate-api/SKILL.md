---
name: tradovate-api
description: >-
  Authoritative Tradovate REST & WebSocket API reference for tradovate-syncer,
  grounded in api.tradovate.com guides and the OpenAPI 3.0 spec (openapi.json).
  Use whenever modifying order mirroring, WebSocket framing, user/syncrequest,
  or Tradovate REST/WS payloads. Never guess field names or enums.
---

# Tradovate API Grounding Skill

## Rule 0: Never Guess or Rely on Search Summaries
- **Do NOT** rely on `search_web` summaries or memory for Tradovate field names, enums, or WebSocket behavior.
- **Full spec (local, gitignored):** [`.agents/skills/tradovate-api/references/openapi.json`](references/openapi.json) (701 endpoints, 418 schemas). **Never `read_file` the whole JSON**—always query only the needed key via Python/Node:
  * *If `references/openapi.json` is missing locally:* `api.tradovate.com` is a JS-rendered app (direct `/openapi.json` HTTP GET returns `404`), and sandboxed subagents have no network/write access. **Stop and ask the user** to open `https://api.tradovate.com/`, click **Download** under *Org Admin Tradovate API*, and save it to `.agents/skills/tradovate-api/references/openapi.json` (or use `/browser` to read the live page for the specific endpoint you need).
- If you need to verify an endpoint or schema not listed below:
  1. Query `references/openapi.json` on disk via Python/Node, for example:
     ```powershell
     python.exe -c "import json; d=json.load(open('.agents/skills/tradovate-api/references/openapi.json', encoding='utf-8')); print(json.dumps(d['components']['schemas']['Order'], indent=2))"
     ```
  2. For narrative guide rules (WebSockets, Automated Orders, Error Handling, Market Data), use the `browser` subagent (`/browser`) on `https://api.tradovate.com/`.

---

## 1. Automated Orders & Compliance (`Guides -> Conventions -> Automated Orders`)
- **`isAutomated: true` is MANDATORY** on all code/bot-placed orders (`order/placeorder`, `order/modifyorder`, `order/cancelorder`, `order/liquidateposition`). It defaults to `false`, and omitting it violates exchange policies.
- **Do NOT put arbitrary strings in `customTag50`** (`<= 64` chars): it maps to FIX Tag 50 (Operator ID) and is validated against registered Tag 50 IDs.

---

## 2. Order Tagging & Schema Separation (`openapi.json`)
- **`Order` schema** (`snapshot.orders`, `props` `entityType: "order"`):
  - Fields: `id`, `accountId`, `contractId`, `spreadDefinitionId`, `timestamp`, `action`, `ordStatus`, `executionProviderId`, `ocoId`, `parentId`, `linkedId`, `admin`, `clOrdId`.
  - **Note:** `Order` has **`clOrdId`**, **NOT** `text`.
  - `ordStatus` enum: `"Canceled"`, `"Completed"`, `"Expired"`, `"Filled"`, `"PendingCancel"`, `"PendingNew"`, `"PendingReplace"`, `"Rejected"`, `"Suspended"`, `"Unknown"`, `"Working"`. (Note: `"Accepted"` and `"DoneForDay"` are NOT in `Order.ordStatus`.)
- **`OrderVersion` schema** (`snapshot.orderVersions`, `props` `entityType: "orderVersion"`):
  - Fields: `id`, `orderId`, `orderQty`, `orderType`, `price`, `stopPrice`, `limitIfTouchedPrice`, `maxShow`, `pegDifference`, `timeInForce`, `expireTime`, `text`.
  - **`text`** (`<= 64` chars) lives here, NOT on `Order`.
- **`ExecutionReport` schema** (`props` `entityType: "executionReport"` or `"ExecutionReport"`):
  - Fields: `id`, `commandId`, `name`, `accountId`, `contractId`, `timestamp`, `tradeDate`, `orderId`, `execType`, `execRefId`, `ordStatus`, `action`, `cumQty`, `avgPx`, `lastQty`, `lastPx`, `rejectReason`, `text` (`<= 8192` chars), `exchangeOrderId`.
  - `execType` enum includes `"Canceled"`, `"Completed"`, `"DoneForDay"`, `"Expired"`, `"New"`, `"OrderStatus"`, `"PendingCancel"`, `"PendingNew"`, `"PendingReplace"`, `"Rejected"`, `"Replaced"`, `"Stopped"`, `"Suspended"`, `"Trade"`, `"TradeCancel"`, `"TradeCorrect"`.
- **Copier Tagging Rule:** Always send **both** `clOrdId` and `text` (`<= 64` chars, e.g. `"tradesync:<masterOrderId>"`) on `order/placeorder` and `order/modifyorder`, and check `order.clOrdId ?? orderVersion?.text ?? order.text` when reconciling.

---

## 3. Order Endpoints & Error Handling (`Guides -> Conventions -> Error Handling` + `openapi.json`)
- **`POST /order/placeorder`** (`required`: `action`, `symbol`, `orderQty`, `orderType`):
  - Optional: `accountSpec`, `accountId`, `clOrdId`, `price`, `stopPrice`, `limitIfTouchedPrice`, `maxShow`, `pegDifference`, `timeInForce`, `expireTime`, `text`, `activationTime`, `customTag50`, `isAutomated`, `funding`.
  - `orderType` enum: `"Limit"`, `"LimitIfTouched"`, `"MIT"`, `"Market"`, `"MarketLimit"`, `"MarketStopWithProtection"`, `"MarketWithProtection"`, `"QTS"`, `"Stop"`, `"StopLimit"`, `"TrailingStop"`, `"TrailingStopLimit"`.
  - `timeInForce` enum: `"Day"`, `"FOK"`, `"GTC"`, `"GTD"`, `"IOC"`.
- **`POST /order/modifyorder`** (`required`: `orderId`, `orderQty`, `orderType`).
- **`POST /order/cancelorder`** (`required`: `orderId`; has `clOrdId`, `customTag50`, `isAutomated`; NO `text`).
- **`POST /order/liquidateposition`** (`required`: `accountId`, `contractId`, `admin`; has `customTag50`, `isAutomated`; NO `text` or `clOrdId`).
- **Error Handling Rule:**
  - HTTP/WS status `200` does **not** guarantee business-logic success. Always check `failureReason`, `failureText`, and `errorText`.
  - **`failureReason` enum includes `"Success"`** — always guard with:
    `(res?.failureReason && res.failureReason !== 'Success') || res?.failureText`

---

## 4. WebSocket Protocol (`Guides -> WebSockets` + `/user/syncrequest`)
- **SockJS Framing:**
  - `'o'`: Open frame.
  - `'h'`: Server heartbeat (~every 2.5s when idle).
  - `'a'`: JSON array of messages (`a[{...}]`).
  - `'c'`: Close frame (`c[code, "reason"]`).
- **Client Heartbeats:** Client **must** send `'[]'` every ~2.5s (based on time since last received message) to avoid server disconnect.
- **Client Request Frame:** 4 fields separated by `'\n'`:
  `"<endpoint>\n<id>\n<queryParams>\n<jsonBody>"`
- **`user/syncrequest`:** WebSocket-only (`{"users": [userId]}`). Cannot be unsubscribed except by closing the socket. Streams `props` events (`eventType`: `"Created" | "Updated" | "Deleted"`, `entityType`, `entity`) and `"shutdown"` notifications (`reasonCode`: `"Maintenance" | "ConnectionQuotaReached" | "IPQuotaReached"`).

---

## 5. Risk, Lockout & Auth Schemas (`openapi.json`)
- **`AccountRiskStatus` & `UserAccountAutoLiq`:** Neither schema has an `accountId` field—their **`id`** field IS the account ID (`entity.accountId ?? entity.id`).
- **`POST /user/accountlockoutstatus`:** Returns `{ statuses: [{ accountId, locked, endTime }] }` (`endTime`, not `expirationTime` or `lockedUntil`).
- **`/auth/renewaccesstoken`:** Call with `GET` and fall back to `POST` on HTTP `405`; returns `{ accessToken, expirationTime, errorText }`.

---

## 6. Sizing Limits, Pre-Trade Checks & P&L Scope (`openapi.json` + `api.tradovate.com`)
- **Pre-trade dry-run:** `POST /order/dryrun` (`DryRun` → `DryRunResponse`) evaluates up to 4 orders and returns `rejectReason`, `comment`, `errorText`, `fees`, and `details` (`RiskEvaluationDetails`: `initialMarginReq`, `totalCashRequired`, `excess`, `hypoLongPos`, `hypoShortPos`, etc.).
- **Account sizing limits:**
  - `GET /userAccountPositionLimit/deps?masterid=<accountId>` (`UserAccountPositionLimit`: `longLimit`, `shortLimit`, `exposedLimit`, `fungibleExposedLimit`, `active`, `totalBy`).
  - `GET /userAccountRiskParameter/deps?masterid=<userAccountPositionLimitId>` (`UserAccountRiskParameter`: `maxOpeningOrderQty`, `maxClosingOrderQty`, `hardLimit`, `marginPercentage`, `marginDollarValue`, `minTradeDurationSeconds`).
  - **Non-existent endpoints:** `order/checkmargin` and `productRiskParameter` do **not** exist in Tradovate's spec.
- **Official `PlaceOrderResult.failureReason` limit/risk enums:** `MaxOrderQtyLimitReached`, `MaxOrderQtyIsNotSpecified`, `MaxPosLimitReached`, `MaxTotalPosLimitReached`, `MaxPosLimitMisconfigured`, `LiquidationOnly`, `LiquidationOnlyBeforeExpiration`, `TradingLocked`, `AccountClosed`, `RiskCheckTimeout`, `MinTradeDurationNotElapsed`. There is **no** distinct `InsufficientMargin` enum value (margin failures surface via `DryRunResponse.details` and `failureText`).
- **`CashBalance` P&L scope:** Fields are `id`, `accountId`, `timestamp`, `tradeDate`, `currencyId`, `amount`, `realizedPnL`, `weekRealizedPnL`, `amountSOD`. Neither `CashBalance` nor `Position` exposes an `unrealizedPnL` field.
