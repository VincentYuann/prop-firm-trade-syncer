$now = Get-Date
if ($now.DayOfWeek -eq [DayOfWeek]::Saturday -or $now.DayOfWeek -eq [DayOfWeek]::Sunday) {
    exit 0
}

$time = $now.TimeOfDay
$start = [TimeSpan]::new(9, 30, 0)
$end = [TimeSpan]::new(11, 30, 0)
if ($time -lt $start -or $time -gt $end) {
    exit 0
}

$projectDir = $PSScriptRoot
$dataDir = Join-Path $projectDir "data"
if (-not (Test-Path $dataDir)) {
    New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
}

$todayStamp = Join-Path $dataDir (".morning-launched-" + $now.ToString("yyyy-MM-dd"))
if (Test-Path $todayStamp) {
    exit 0
}

$listening = Get-NetTCPConnection -LocalPort 3847, 5173 -State Listen -ErrorAction SilentlyContinue
if ($listening) {
    Set-Content -Path $todayStamp -Value $now.ToString("o") -Encoding ASCII
    exit 0
}

Set-Content -Path $todayStamp -Value $now.ToString("o") -Encoding ASCII

$batPath = Join-Path $projectDir "start.bat"
Start-Process -FilePath "cmd.exe" -ArgumentList "/c `"$batPath`"" -WorkingDirectory $projectDir

Add-Type -AssemblyName System.Windows.Forms
$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = [System.Drawing.SystemIcons]::Information
$notify.Visible = $true
$notify.ShowBalloonTip(5000, "TradeSyncer Morning Launch", "TradeSyncer has been started.", [System.Windows.Forms.ToolTipIcon]::Info)
Start-Sleep -Seconds 2
$notify.Dispose()
