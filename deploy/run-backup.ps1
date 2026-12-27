
# Wrapper for the scheduled task: runs every 15 minutes, backup-lib decides if a snapshot is due.
$Root = Split-Path -Parent $PSScriptRoot
$env:MED_DATA_DIR = Join-Path $Root 'data'
& (Get-Command node).Source (Join-Path $Root 'scripts\backup.mjs')
