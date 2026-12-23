# TikTok Card Game - run / install (Windows). Started by run.bat.
# First run downloads a private copy of Node.js 24 LTS into .runtime\ (no admin rights, nothing system-wide),
# verifies its SHA-256, then installs the pinned npm packages. Later runs skip what is already there.
# Usage:  run.bat            (menu)
#         run.bat <command> [option]  (doctor | setup | tiktok | studio-check | assets | test | check | game | studio | play | sim | giftlab | lan | repair), e.g. run.bat tiktok --anon
# Updating: after `git pull` just run run.bat again. It notices a changed package-lock.json or Node version and
# reinstalls automatically. `run.bat repair` forces a clean reinstall of Node + packages (your data is untouched).
# run.bat strips leading dashes from the option (PowerShell 5.1 would read "--anon" as a parameter name); we add "--" back here.
param([string]$Command = '', [string]$Extra = '')

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # makes Invoke-WebRequest much faster on PowerShell 5.1
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$NodeMajor = 24
$Root = Split-Path -Parent $PSScriptRoot
$Runtime = Join-Path $Root '.runtime'
$NodeDir = Join-Path $Runtime 'node'
$AppDir = Join-Path $Root 'spikes'   # Phase 0 tools (TikTok recorder, LIVE Studio check, ...)

function Say($m)  { Write-Host $m -ForegroundColor Cyan }
function Warn($m) { Write-Host "! $m" -ForegroundColor Yellow }
function Die($m)  { Write-Host "x $m" -ForegroundColor Red; exit 1 }

if (-not (Test-Path (Join-Path $Root '.tcg-root'))) { Die 'run.bat must stay in the project root folder (.tcg-root not found).' }

function Get-NodeMajor($exe) {
  try { return [int](& $exe -p "process.versions.node.split('.')[0]") } catch { return 0 }
}

function Ensure-Node {
  if ($env:TCG_USE_SYSTEM_NODE -eq '1' -and (Get-Command node -ErrorAction SilentlyContinue)) {
    Warn "Using system Node $(node -v) because TCG_USE_SYSTEM_NODE=1"; return
  }
  $exe = Join-Path $NodeDir 'node.exe'
  if ((Test-Path $exe) -and ((Get-NodeMajor $exe) -eq $NodeMajor)) {
    $env:Path = "$NodeDir;$env:Path"; return
  }
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  Say "Node.js $NodeMajor not found in .runtime\ - downloading the official build from nodejs.org ..."
  try { $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing }
  catch { Die "Could not reach nodejs.org ($($_.Exception.Message)). Check your internet connection." }
  $release = $index | Where-Object { $_.version -like "v$NodeMajor.*" } | Select-Object -First 1
  if (-not $release) { Die "Could not find a Node $NodeMajor release." }
  $version = $release.version
  $file = "node-$version-win-$arch.zip"
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("tcg-node-" + [guid]::NewGuid())
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    Invoke-WebRequest -Uri "https://nodejs.org/dist/$version/$file" -OutFile (Join-Path $tmp $file) -UseBasicParsing
    $sums = (Invoke-WebRequest -Uri "https://nodejs.org/dist/$version/SHASUMS256.txt" -UseBasicParsing).Content
    if ($sums -is [byte[]]) { $sums = [Text.Encoding]::UTF8.GetString($sums) }
    $line = ($sums -split "`n") | Where-Object { $_ -match "\s$([regex]::Escape($file))\s*$" } | Select-Object -First 1
    if (-not $line) { Die "No checksum found for $file." }
    $expected = ($line -split '\s+')[0].ToLower()
    Say 'Verifying SHA-256 ...'
    $actual = (Get-FileHash -Algorithm SHA256 -Path (Join-Path $tmp $file)).Hash.ToLower()
    if ($actual -ne $expected) { Die 'Checksum mismatch - download corrupted. Run again.' }
    Expand-Archive -Path (Join-Path $tmp $file) -DestinationPath $tmp -Force
    if (Test-Path $NodeDir) { Remove-Item -Recurse -Force $NodeDir }
    New-Item -ItemType Directory -Path $Runtime -Force | Out-Null
    Move-Item -Path (Join-Path $tmp "node-$version-win-$arch") -Destination $NodeDir
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }
  $env:Path = "$NodeDir;$env:Path"
  Say "OK Node $(node -v) installed in .runtime\node"
}

function Ensure-Packages([string]$dir) {
  # Reinstall only when the lockfile or the Node version changed (that is how updates after `git pull` work)
  if (-not (Test-Path (Join-Path $dir 'package-lock.json'))) { return }
  $stamp = Join-Path $dir 'node_modules\.tcg-install-stamp'
  $lockHash = (Get-FileHash -Algorithm SHA256 -Path (Join-Path $dir 'package-lock.json')).Hash.ToLower()
  $want = "$(node -v)-$lockHash"
  if ((Test-Path $stamp) -and ((Get-Content $stamp -Raw).Trim() -eq $want)) { return }
  $name = if ($dir -eq $Root) { 'platform' } else { Split-Path -Leaf $dir }
  Say "Installing pinned packages for $name (npm ci) ..."
  Push-Location $dir
  try {
    & npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { Die "npm ci failed in $name (see messages above)." }
  } finally { Pop-Location }
  Set-Content -Path $stamp -Value $want -Encoding ASCII
  Say "OK Packages installed ($name)"
}

function Ensure-AllPackages { Ensure-Packages $Root; Ensure-Packages $AppDir }

function Repair {
  Say 'Repair: removing .runtime\ and installed packages, then reinstalling ...'
  foreach ($p in @($Runtime, (Join-Path $Root 'node_modules'), (Join-Path $AppDir 'node_modules'))) {
    if (Test-Path $p) { Remove-Item -LiteralPath $p -Recurse -Force }
  }
  Ensure-Node
  Ensure-AllPackages
  Say 'OK Repair done'
}

function Run-Cmd([string]$cmd, [string[]]$rest) {
  # node is called directly (not through npm) so Q / Ctrl+C stops only the tool and we come back to the menu
  $scripts = @{
    'doctor' = @('doctor.mjs'); 'setup' = @('tiktok\setup.mjs'); 'tiktok' = @('tiktok\record.mjs');
    'studio-check' = @('livestudio-check\server.mjs'); 'assets' = @('assets\optimize.mjs');
    'test' = @('--test', 'tiktok\normalize.test.mjs')
  }
  if ($cmd -eq 'check') {
    # Platform (Phase 1+) typecheck + unit tests
    Push-Location $Root
    try {
      & node (Join-Path $Root 'node_modules\typescript\bin\tsc') -p tsconfig.json
      if ($LASTEXITCODE -eq 0) { Say 'OK Typecheck passed' } else { Warn 'Typecheck failed' }
      & node (Join-Path $Root 'node_modules\svelte-check\bin\svelte-check') --workspace packages\game-client --output human
      if ($LASTEXITCODE -eq 0) { Say 'OK Game client check passed' } else { Warn 'Game client check failed' }
      & node (Join-Path $Root 'node_modules\vitest\vitest.mjs') run
    } finally { Pop-Location }
    return
  }
  if ($cmd -eq 'game' -or $cmd -eq 'studio') {
    # Play / Studio launcher: ONE window, game OR Studio (never both). Switch with the buttons in the browser
    # ("Edit in Studio" / "Play") or keys G / S in this window. Q or Ctrl+C comes back to this menu.
    Push-Location $Root
    try {
      Say 'Building game + Studio pages...'
      & node (Join-Path $Root 'node_modules\vite\bin\vite.js') build packages\game-client --logLevel warn
      if ($LASTEXITCODE -ne 0) { Warn 'Client build failed'; return }
      & node --disable-warning=ExperimentalWarning packages\runtime\cli\launch.ts --mode $cmd @rest
    } finally { Pop-Location }
    return
  }
  if ($cmd -eq 'lan') {
    # Local network access (phone / other PC): show, --on, --off, --new-code
    Push-Location $Root
    try { & node --disable-warning=ExperimentalWarning packages\runtime\cli\lan.ts @rest } finally { Pop-Location }
    return
  }
  if ($cmd -eq 'play' -or $cmd -eq 'sim' -or $cmd -eq 'giftlab') {
    # Phase 2/3 tools (TypeScript run directly by Node 24, no build step)
    $tool = if ($cmd -eq 'play') { 'packages\mode-roguelike\cli\play.ts' } elseif ($cmd -eq 'sim') { 'packages\mode-roguelike\cli\sim.ts' } else { 'packages\gift-pipeline\cli\gift-lab.ts' }
    Push-Location $Root
    try { & node --disable-warning=ExperimentalWarning $tool @rest } finally { Pop-Location }
    return
  }
  if (-not $scripts.ContainsKey($cmd)) { Warn "Unknown command '$cmd'. Use: $(($scripts.Keys + 'check', 'game', 'studio', 'play', 'sim', 'giftlab', 'lan', 'repair') -join ' | ')"; return }
  Push-Location $AppDir
  try { & node @($scripts[$cmd] + $rest) } finally { Pop-Location }
}

if ($Command -eq 'repair') { Repair; exit 0 }
Ensure-Node
Ensure-AllPackages

if ($Command) {
  $rest = @(); if ($Extra) { $rest = @("--$($Extra.TrimStart('-'))") }
  Run-Cmd $Command $rest
  exit $LASTEXITCODE
}

$menu = @{ '1' = 'doctor'; '2' = 'setup'; '3' = 'tiktok'; '4' = 'studio-check'; '5' = 'assets'; '6' = 'test' }
while ($true) {
  Write-Host ''
  Say '=== TikTok Card Game ==='
  Write-Host '  P) PLAY  - game + control panel   (Enter = this)' -ForegroundColor Green
  Write-Host '  S) STUDIO - edit cards, monsters, gift rules, art' -ForegroundColor Green
  Write-Host '     Switch any time: "Edit in Studio" in the game, "Play" in the Studio (or keys G / S in the window).' -ForegroundColor DarkGray
  Write-Host ''
  Write-Host '  1) Doctor (check environment)'
  Write-Host '  2) TikTok setup (username + optional Euler key)'
  Write-Host '  3) TikTok LIVE recorder'
  Write-Host '  4) LIVE Studio check (game view + overlay server)'
  Write-Host '  5) Asset pipeline test'
  Write-Host '  6) Unit tests'
  Write-Host '  7) Repair (force clean reinstall)'
  Write-Host '  8) Platform checks (typecheck + unit tests)'
  Write-Host '  9) Play the game engine in this window (text mode)'
  Write-Host ' 10) Balance simulation (bot plays 200 runs)'
  Write-Host ' 11) Gift Lab (play + simulated TikTok gifts, no LIVE needed)'
  Write-Host ' 12) Play, choosing the difficulty first'
  Write-Host ' 13) Studio (same as S)'
  Write-Host ' 14) Local network access (phone / other PC): on, off, new code'
  Write-Host '  0) Exit'
  $c = Read-Host 'Choose'
  if ($null -eq $c -or $c -eq '0' -or $c -eq 'q') { break }
  $c = $c.Trim().ToLower()
  if ($c -eq '' -or $c -eq 'p') { Run-Cmd 'game' @() }
  elseif ($c -eq 's') { Run-Cmd 'studio' @() }
  elseif ($c -eq '7') { Repair }
  elseif ($c -eq '8') { Run-Cmd 'check' @() }
  elseif ($c -eq '9') {
    $d = Read-Host 'Difficulty: normal / hard / nightmare (Enter = normal)'
    if (-not $d) { $d = 'normal' }
    Run-Cmd 'play' @('--difficulty', $d)
  }
  elseif ($c -eq '10') {
    $d = Read-Host 'Difficulty: normal / hard / nightmare (Enter = normal)'
    if (-not $d) { $d = 'normal' }
    Run-Cmd 'sim' @('200', $d)
  }
  elseif ($c -eq '11') {
    $d = Read-Host 'Difficulty: normal / hard / nightmare (Enter = normal)'
    if (-not $d) { $d = 'normal' }
    Run-Cmd 'giftlab' @('--difficulty', $d)
  }
  elseif ($c -eq '12') {
    $d = Read-Host 'Difficulty: normal / hard / nightmare (Enter = normal)'
    if (-not $d) { $d = 'normal' }
    Run-Cmd 'game' @('--difficulty', $d)
  }
  elseif ($c -eq '13') { Run-Cmd 'studio' @() }
  elseif ($c -eq '14') {
    Run-Cmd 'lan' @()
    $d = (Read-Host 'Type on / off / new (new access code), or Enter to keep').Trim().ToLower()
    if ($d -eq 'on' -or $d -eq 'off') { Run-Cmd 'lan' @("--$d") }
    elseif ($d -eq 'new') { Run-Cmd 'lan' @('--new-code') }
  }
  elseif ($menu.ContainsKey($c)) { Run-Cmd $menu[$c] @() } else { Warn 'Pick P, S or 0-14' }
}
