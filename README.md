# Trado Synco — Tradovate Trade Syncer

Local Master → Follower trade copier and risk cockpit for Tradovate accounts (including prop-firm-hosted Tradovate logins) using browser-captured session tokens and WebSockets.

![Trado Synco Cockpit](docs/cockpit-demo.png)

## Quick Start

### Universal (Windows / macOS / Linux)
```bash
npm start
```
Then open `http://localhost:5173`, go to **Connections → Connect Tradovate**, sign in once in the Chrome/Edge window, and switch to **Cockpit**.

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
Register-ScheduledTask -TaskName "TradeSyncer Morning Launch" -Action $action -Trigger @($weekly, $logon) -Settings $settings -Force
```

## Dev & Test Commands
- `npm test` — Run unit tests (`vitest`)
- `npm run build` — Typecheck and build client bundle
- `npm run typecheck` — Run TypeScript checks

## Tradovate API Spec (Optional for AI Agents / Contributors)
`openapi.json` is gitignored so we don't redistribute Tradovate's spec. To enable local schema lookups for [`.agents/skills/tradovate-api/SKILL.md`](.agents/skills/tradovate-api/SKILL.md), open `https://api.tradovate.com/`, click **Download** under *Org Admin Tradovate API*, and save the file to `.agents/skills/tradovate-api/references/openapi.json`.

See [ARCHITECTURE.md](ARCHITECTURE.md) for non-obvious syncer, risk, and security rules.
