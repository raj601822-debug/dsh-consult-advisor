# 收尾：放行暂存的 0.4.1，然后把索引切到 npm source。
# 前提：npm trust 已建立（CI 用 OIDC 发版），暂存包还在暂存区。

$ErrorActionPreference = 'Continue'
$registry = 'https://registry.npmjs.org/'

$pkgDir = (Get-ChildItem (Join-Path $env:USERPROFILE 'Documents') -Directory |
  Where-Object { Test-Path (Join-Path $_.FullName 'consult-advisor\package.json') } |
  Select-Object -First 1).FullName
if (-not $pkgDir) { Write-Host 'plugin dir not found' -ForegroundColor Red; exit 1 }
$pkgDir = Join-Path $pkgDir 'consult-advisor'

Write-Host '--- staged packages ---' -ForegroundColor Cyan
$staged = & npm stage list "--registry=$registry" 2>&1 | Where-Object { $_ -notmatch 'node-get-windows-binary-host-mirror' }
$staged | ForEach-Object { Write-Host $_ }
$id = ($staged | Select-String -Pattern '^id:\s*(\S+)' | Select-Object -First 1).Matches.Groups[1].Value
if (-not $id) { Write-Host 'no staged package found' -ForegroundColor Red; exit 1 }
Write-Host "stage id: $id" -ForegroundColor Green

Write-Host '--- approve ---' -ForegroundColor Cyan
Push-Location $pkgDir
try {
  & npm stage approve $id "--registry=$registry" 2>&1 | Where-Object { $_ -notmatch 'node-get-windows-binary-host-mirror' } | ForEach-Object { Write-Host $_ }
  $code = $LASTEXITCODE
} finally { Pop-Location }
Write-Host "approve exit: $code" -ForegroundColor Yellow

# 核验
Write-Host '--- registry state ---' -ForegroundColor Cyan
$version = (Get-Content (Join-Path $pkgDir 'package.json') -Raw | ConvertFrom-Json).version
$packument = $null
for ($i = 0; $i -lt 12; $i++) {
  try { $packument = Invoke-RestMethod -Uri 'https://registry.npmjs.org/dsh-consult-advisor' -TimeoutSec 20; break }
  catch { Start-Sleep -Seconds 5 }
}
if (-not $packument) { Write-Host 'no packument' -ForegroundColor Red; exit 4 }
Write-Host "package version: $($packument.version)" -ForegroundColor Green
Write-Host "dist-tags.latest: $($packument.'dist-tags'.latest)" -ForegroundColor Green
Write-Host "versions: $($packument.versions.PSObject.Properties.Name -join ', ')" -ForegroundColor Green

$stagedVersion = ($packument.versions.PSObject.Properties.Name | Where-Object { $_ -ne '0.0.0-stage' } | Select-Object -First 1)
if ($stagedVersion) {
  $tarball = $packument.versions.$stagedVersion.dist.tarball
  Write-Host "tarball: $tarball" -ForegroundColor Cyan
  try {
    $head = Invoke-WebRequest -Uri $tarball -Method Head -TimeoutSec 25 -UseBasicParsing
    Write-Host "tarball reachable: HTTP $($head.StatusCode)" -ForegroundColor Green
  } catch { Write-Host "tarball not reachable yet: $($_.Exception.Message)" -ForegroundColor Yellow }
}
exit 0
