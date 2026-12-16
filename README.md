# PropSync — Tradovate Trade Syncer

Local Master → Follower trade copier and risk cockpit for Tradovate accounts (including prop-firm-hosted Tradovate logins) using browser-captured session tokens and WebSockets.

## Quick Start

### Option 1: Double-click launcher (Windows)
Double-click **`start.bat`** in the project folder. It installs dependencies if needed, starts the backend + UI, and opens `http://localhost:5173`.

### Option 2: 1-line terminal command
```powershell
npm run ui
```
Then open `http://localhost:5173`, go to **Connections → Connect Tradovate**, sign in once in the Chrome/Edge window, and switch to **Cockpit**.

## Other Commands
- `npm run sync:dry` — CLI-only dry-run mode (logs mirrored orders without sending)
- `npm run sync` — CLI-only live execution mode
- `npm test` — Run unit tests (`vitest`)
- `npm run build` — Typecheck and build client bundle

See [ARCHITECTURE.md](ARCHITECTURE.md) for non-obvious syncer, risk, and security rules.
