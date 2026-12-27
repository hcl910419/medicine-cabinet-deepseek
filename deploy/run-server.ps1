
# Wrapper for the scheduled task: Node API + static site on port 3000.
$Root = Split-Path -Parent $PSScriptRoot
$env:NODE_ENV = 'production'
$env:MED_DATA_DIR = Join-Path $Root 'data'
$env:PORT = '3000'
New-Item -ItemType Directory -Force -Path $env:MED_DATA_DIR | Out-Null
Set-Location $Root
& (Get-Command node).Source (Join-Path $Root 'dist\server.mjs')
