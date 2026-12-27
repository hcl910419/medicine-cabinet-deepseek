
# Registers Windows scheduled tasks. MUST be run as Administrator.
#   MedCab-Caddy  : at startup, HTTPS reverse proxy
#   MedCab-Server : at startup, Node API serving dist/
#   MedCab-Backup: every 15 minutes, scheduled JSON snapshots
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$ps = (Get-Command powershell).Source
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest

$caddy = Join-Path $Root 'caddy\caddy.exe'
if (-not (Test-Path $caddy)) { Write-Host "WARNING: $caddy not found. Caddy task will be skipped." -ForegroundColor Yellow }

$common = @('-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass')
$arg = ($common + @('-File', "`"$Root\deploy\run-backup.ps1`"")) -join ' '
$actionBackup = New-ScheduledTaskAction -Execute $ps -Argument $arg -WorkingDirectory $Root
$triggerBackup = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) `
    -RepetitionInterval (New-TimeSpan -Minutes 15) -RepetitionDuration (New-TimeSpan -Days 3650)
$settingsBackup = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'MedCab-Backup' -Action $actionBackup -Trigger $triggerBackup `
    -Settings $settingsBackup -Principal $principal -Description 'MedCab scheduled JSON snapshot' -Force | Out-Null
Write-Host 'Registered: MedCab-Backup (every 15 min)'

$argServer = ($common + @('-File', "`"$Root\deploy\run-server.ps1`"")) -join ' '
$actionServer = New-ScheduledTaskAction -Execute $ps -Argument $argServer -WorkingDirectory $Root
$triggerStartup = New-ScheduledTaskTrigger -AtStartup
$settingsDaemon = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'MedCab-Server' -Action $actionServer -Trigger $triggerStartup `
    -Settings $settingsDaemon -Principal $principal -Description 'MedCab Node API + static site' -Force | Out-Null
Write-Host 'Registered: MedCab-Server (at startup)'

if (Test-Path $caddy) {
    $actionCaddy = New-ScheduledTaskAction -Execute $caddy `
        -Argument "run --config `"$Root\deploy\Caddyfile`" --adapter caddyfile" -WorkingDirectory $Root
    Register-ScheduledTask -TaskName 'MedCab-Caddy' -Action $actionCaddy -Trigger $triggerStartup `
        -Settings $settingsDaemon -Principal $principal -Description 'MedCab HTTPS reverse proxy' -Force | Out-Null
    Write-Host 'Registered: MedCab-Caddy (at startup)'
}

Write-Host ''
Write-Host 'Starting tasks now...' -ForegroundColor Green
Start-ScheduledTask -TaskName 'MedCab-Server'
if (Test-Path $caddy) { Start-ScheduledTask -TaskName 'MedCab-Caddy' }
Start-ScheduledTask -TaskName 'MedCab-Backup'
Write-Host 'Check with: Get-ScheduledTask -TaskName MedCab-* | Select TaskName,State'
