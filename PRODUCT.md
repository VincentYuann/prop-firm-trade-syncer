# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Static standalone HTML/CSS/JS prototype (`prototype.html`) for direct Chrome preview with interactive simulated Tradovate data (no build step). Existing backend/CLI lives in TypeScript (`src/`).

## Users

Solo futures trader using Tradovate (including prop-firm-hosted Tradovate accounts) who wants a local, zero-cost Master → Follower trade syncer and risk cockpit.

## Product Purpose

Provide a live-feeling control cockpit for Master → Follower trade copying and Tradovate-native personal risk lockouts, using only data and controls that Tradovate's API actually exposes (balances, realized/unrealized P&L, positions, working orders, `userAccountRiskParameter` / `userAccountAutoLiqs`, and WebSocket/token health) without fabricating prop-firm-portal-only metrics.

## Positioning

Truthful, zero-cost local trade syncer cockpit built directly on Tradovate's WebSocket (`user/syncrequest` + `props`) and personal risk endpoints—separating what Tradovate exposes from prop-firm-portal-only rules.

## Operating Context

- Desktop trading desk environment (typically dark ambient light alongside TradingView / Tradovate).
- Left rail houses interactive toggles and controls (sync state, dry-run/live mode, Master/Follower pairing & ratio, Tradovate personal risk lock parameters, and simulation scenario triggers).
- Right main cockpit displays account lockings, Master & Follower account cards, open positions, working orders, and the live mirrored order log.

## Capabilities and Constraints

- No hardcoded prop-firm account names or cluster URLs in `src/`.
- Prototype uses realistic simulated Tradovate API state (`cashBalances`, `positions`, `orders`, `userAccountRiskParameter`, `accountRiskStatuses`) with interactive state transitions (normal trading, near daily loss limit, daily loss lockout, flatten-all kill switch).
- Cannot mutate firm-level `userAccountAutoLiq` rules; personal risk lockouts reflect what Tradovate's UI/API supports plus local syncer guardian lockouts.

## Product Principles

1. **Truthful API boundaries:** Show only real Tradovate-exposed fields and clearly distinguish broker-enforced locks from local syncer locks.
2. **Instant scanability:** Position size, net P&L, lock status, and Master/Follower alignment must read at a glance.
3. **Safe-by-default controls:** Dry-run mode, explicit lockout indicators, and confirmation before destructive flatten/kill-switch actions.
