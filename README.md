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

## Automation (Windows)

The repo includes two Windows-only automation helpers (these do not affect macOS or Linux users):

- **`start.bat`** *(Windows)* — One-click launcher that installs missing dependencies, starts the app, and opens the browser.
- **`morning-launch.ps1`** *(Windows)* — Weekday morning auto-launcher (9:30 AM – 11:30 AM). Checks if port `5173` is already listening; if not, launches `start.bat` and shows a Windows notification.

To register `morning-launch.ps1` with **Windows Task Scheduler** (runs automatically even when no editor is open), run this once in PowerShell from the repo folder:
```powershell
$script = Join-Path (Get-Location) "morning-launch.ps1"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$weekly = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At "9:30AM"
$weekly.Repetition = (New-ScheduledTaskTrigger -Once -At "9:30AM" -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Hours 2)).Repetition
$logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "TradeSync Morning Launch" -Action $action -Trigger @($weekly, $logon) -Settings $settings -Force
```

## Safety & Reliability
This tool is built to protect against the most common trade-copier failure modes (especially leftover orders after disconnects or exits):

- **No leftover orders:** Every copied order is tagged and saved locally so if the app restarts or reconnects, it can recognize and cancel any follower orders left behind after your main account exits.
- **Flat-account safety net:** If your main account is flat but a follower account is still holding contracts (from a manual close, partial fill, or ratio mismatch), the failsafe automatically closes the stray position and cancels leftover orders.
- **No accidental direction flips:** Closing orders are capped to the follower's actual open size so exiting your main account never flips a follower into the opposite direction.
- **Consistent small-multiplier handling:** Market and Limit/Stop orders follow the same rounding rule, so very small multipliers (like `0.25x` on a 1-contract trade) consistently skip instead of sneaking in a 1-contract order.
- **Clear error reporting:** Rejections from Tradovate (such as exceeding a firm's size limit or trading while locked) are surfaced with Tradovate's exact message rather than failing silently.
- **Desktop alerts & Cockpit banner:** Click **Enable Alerts** in Cockpit to receive Windows/macOS pop-up notifications for warnings and errors (skipped trades, order rejections, expired sessions) even while trading on TradingView. Alerts also stay pinned inside Cockpit until dismissed.
- **Ratio limit heads-up:** When you adjust a follower's multiplier, TradeSync checks Tradovate's real account limits (`userAccountPositionLimit` / `userAccountRiskParameter`, nothing hardcoded) and warns right away if the ratio looks too large or rounds 1-lot orders down to `0`. Actual per-product size limits are left to Tradovate itself (since caps differ across MNQ/NQ/ES/MES and eval vs. funded accounts).
- **Single-instance lock:** Launching a second copy on the same computer is blocked automatically (`data/.tradesync.lock` + port check) with a native OS pop-up (Windows, macOS, Linux fallback) so two copiers can't double-trade the same accounts.
- **Cross-platform encrypted saved credentials:** Saved auto-login passwords in `data/.credentials.json` are encrypted with AES-256-GCM (Node built-in `crypto`) using a random key stored outside OneDrive (`%LOCALAPPDATA%\tradesync\credentials.key` on Windows, `~/Library/Application Support/tradesync/credentials.key` on macOS, `~/.config/tradesync/credentials.key` on Linux). Clicking **Auto** still decrypts in memory so you can inspect or edit them.
- **No blind retries on order timeouts:** If an `order/placeorder` call times out or disconnects without a clear answer, TradeSync marks the order uncertain instead of resending (preventing duplicate fills), alerts you in Cockpit, and reconciles it automatically via its `clOrdId` tag if Tradovate confirms it.
- **Safe offline testing & honest limits:** Automated tests run completely offline against a fake simulated broker — they never touch a real or prop-firm account. While the code is checked against Tradovate's official API spec and unit-tested for known failure modes, no mock test can guarantee 100% live broker behavior. Always double-check positions directly in Tradovate after trading or network drops.

## Dev & Test Commands
- `npm test` — Run unit tests (`vitest`)
- `npm run build` — Typecheck and build client bundle
- `npm run typecheck` — Run TypeScript checks

## Tradovate API Spec (Optional for AI Agents / Contributors)
`openapi.json` is gitignored so we don't redistribute Tradovate's spec. To enable local schema lookups for [`.agents/skills/tradovate-api/SKILL.md`](.agents/skills/tradovate-api/SKILL.md), open `https://api.tradovate.com/`, click **Download** under *Org Admin Tradovate API*, and save the file to `.agents/skills/tradovate-api/references/openapi.json`.

See [ARCHITECTURE.md](ARCHITECTURE.md) for non-obvious syncer, risk, and security rules, and [docs/open-source-research.md](docs/open-source-research.md) for notes comparing public Tradovate copiers.
