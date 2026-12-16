# Trado Synco — Tradovate Trade Syncer

Local Master → Follower trade copier and risk cockpit for Tradovate accounts (including prop-firm-hosted Tradovate logins) using browser-captured session tokens and WebSockets.

![Trado Synco Cockpit](docs/cockpit-demo.png)

## Quick Start

### Option 1: Double-click launcher (Windows)
Double-click **`start.bat`** in the project folder. It installs dependencies if needed, starts the backend + UI, and opens `http://localhost:5173`.

### Option 2: 1-line terminal command
```powershell
npm start
```
Then open `http://localhost:5173`, go to **Connections → Connect Tradovate**, sign in once in the Chrome/Edge window, and switch to **Cockpit**.

### Option 3: Auto-launch on weekday mornings (Windows)
`morning-launch.ps1` checks on weekday mornings (9:30 AM – 11:30 AM) whether port `5173` is already listening; if not, it launches `start.bat` and shows a Windows notification. Run this once in PowerShell from the repo folder to register it with Windows Task Scheduler (works even when no editor is open):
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

See [ARCHITECTURE.md](ARCHITECTURE.md) for non-obvious syncer, risk, and security rules.
