
# Creates a local CA, signs a certificate for the LAN IP, and prepares files for phone installation.
# Run from <ROOT>: powershell -ExecutionPolicy Bypass -File .\deploy\setup-https.ps1
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$CertDir = Join-Path $Root 'certs'
$CaDir = Join-Path $Root 'ca'
New-Item -ItemType Directory -Force -Path $CertDir | Out-Null
New-Item -ItemType Directory -Force -Path $CaDir | Out-Null

$mkcert = Get-Command mkcert -ErrorAction SilentlyContinue
if (-not $mkcert) {
    Write-Host 'ERROR: mkcert not found in PATH. Install it first (choco install mkcert / scoop install mkcert).' -ForegroundColor Red
    exit 1
}

Write-Host '[1/5] Installing local CA into this machine trust store...'
& mkcert -install
$caRoot = (& mkcert -CAROOT).Trim()
Write-Host "      CA root: $caRoot"

Write-Host '[2/5] Signing certificate for 192.168.2.136 ...'
& mkcert -cert-file (Join-Path $CertDir '192.168.2.136.pem') `
         -key-file  (Join-Path $CertDir '192.168.2.136-key.pem') `
         192.168.2.136 localhost 127.0.0.1 ::1

$rootPem = Join-Path $caRoot 'rootCA.pem'
if (-not (Test-Path $rootPem)) { Write-Host "ERROR: rootCA.pem not found at $rootPem" -ForegroundColor Red; exit 1 }
Copy-Item $rootPem (Join-Path $CaDir 'rootCA.pem') -Force

Write-Host '[3/5] Creating DER copy for Android...'
$b64 = ((Get-Content $rootPem | Where-Object { $_ -notmatch '-----' }) -join '')
[IO.File]::WriteAllBytes((Join-Path $CaDir 'rootCA.der.crt'), [Convert]::FromBase64String($b64))

Write-Host '[4/5] Creating iOS .mobileconfig profile...'
$guidOuter = [guid]::NewGuid().ToString().ToUpper()
$guidInner = [guid]::NewGuid().ToString().ToUpper()
$mobileConfig = @"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadCertificateFileName</key><string>mkcert-rootCA.crt</string>
      <key>PayloadContent</key><data>$b64</data>
      <key>PayloadDescription</key><string>Local CA for family medicine cabinet</string>
      <key>PayloadDisplayName</key><string>MedCab Local CA</string>
      <key>PayloadIdentifier</key><string>com.medcab.localca.cert</string>
      <key>PayloadType</key><string>com.apple.security.root</string>
      <key>PayloadUUID</key><string>$guidInner</string>
      <key>PayloadVersion</key><integer>1</integer>
    </dict>
  </array>
  <key>PayloadDisplayName</key><string>MedCab Local CA</string>
  <key>PayloadDescription</key><string>Installs local CA for trusted LAN HTTPS</string>
  <key>PayloadIdentifier</key><string>com.medcab.localca</string>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadUUID</key><string>$guidOuter</string>
  <key>PayloadVersion</key><integer>1</integer>
</dict>
</plist>
"@
[IO.File]::WriteAllText((Join-Path $CaDir 'mkcert-rootCA.mobileconfig'), $mobileConfig, (New-Object Text.UTF8Encoding($false)))

Write-Host '[5/5] Publishing certificate download page (HTTP :8080)...'
Copy-Item (Join-Path $PSScriptRoot 'ca-index.html') (Join-Path $CaDir 'index.html') -Force

Write-Host ''
Write-Host 'DONE.' -ForegroundColor Green
Write-Host "  cert : $CertDir\192.168.2.136.pem"
Write-Host "  key  : $CertDir\192.168.2.136-key.pem"
Write-Host "  CA   : $CaDir (rootCA.pem / rootCA.der.crt / mkcert-rootCA.mobileconfig)"
Write-Host 'Next: start Caddy, then open http://192.168.2.136:8080 on every phone to install the CA.'
