# TikTok Card Game - run / install (Windows). Started by run.bat.
# First run downloads a private copy of Node.js 24 LTS into .runtime\ (no admin rights, nothing system-wide),
# verifies its SHA-256, then installs the pinned npm packages. Later runs skip what is already there.
# Usage:  run.bat            (menu)
#         run.bat <command> [option]  (doctor | setup | tiktok | studio-check | assets | test | check | game | studio | play | sim | giftlab | repair), e.g. run.bat tiktok --anon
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
  if ($cmd -eq 'game') {
    # Phase 4/5: build the browser client, start the runtime server, open the game view + control panel
    Push-Location $Root
    try {
      Say 'Building game client...'
      & node (Join-Path $Root 'node_modules\vite\bin\vite.js') build packages\game-client --logLevel warn
      if ($LASTEXITCODE -ne 0) { Warn 'Game client build failed'; return }
      $url = 'http://127.0.0.1:7420/game.html'
      $ctl = 'http://127.0.0.1:7420/control.html'
      Start-Process powershell -WindowStyle Hidden -ArgumentList @('-NoProfile', '-Command', "Start-Sleep -Seconds 2; Start-Process '$ctl'; Start-Sleep -Milliseconds 700; Start-Process '$url'")
      & node --disable-warning=ExperimentalWarning packages\runtime\cli\serve.ts @rest
    } finally { Pop-Location }
    return
  }
  if ($cmd -eq 'studio') {
    # Phase 6: Studio (projects, asset library, art, validator, Build for Live) on 127.0.0.1:7430
    Push-Location $Root
    try {
      Say 'Building Studio + game client...'
      & node (Join-Path $Root 'node_modules\vite\bin\vite.js') build packages\game-client --logLevel warn
      if ($LASTEXITCODE -ne 0) { Warn 'Client build failed'; return }
      $url = 'http://127.0.0.1:7430/studio.html'
      Start-Process powershell -WindowStyle Hidden -ArgumentList @('-NoProfile', '-Command', "Start-Sleep -Seconds 2; Start-Process '$url'")
      & node --disable-warning=ExperimentalWarning packages\studio\cli\studio.ts @rest
    } finally { Pop-Location }
    return
  }
  if ($cmd -eq 'play' -or $cmd -eq 'sim' -or $cmd -eq 'giftlab') {
    # Phase 2/3 tools (TypeScript run directly by Node 24, no build step)
    $tool = if ($cmd -eq 'play') { 'packages\mode-roguelike\cli\play.ts' } elseif ($cmd -eq 'sim') { 'packages\mode-roguelike\cli\sim.ts' } else { 'packages\gift-pipeline\cli\gift-lab.ts' }
    Push-Location $Root
    try { & node --disable-warning=ExperimentalWarning $tool @rest } finally { Pop-Location }
    return
  }
  if (-not $scripts.ContainsKey($cmd)) { Warn "Unknown command '$cmd'. Use: $(($scripts.Keys + 'check', 'game', 'studio', 'play', 'sim', 'giftlab', 'repair') -join ' | ')"; return }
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
  Write-Host ' 12) PLAY IN BROWSER (game view + control panel: gifts, Super Attack, TikTok LIVE, overlays)'
  Write-Host ' 13) STUDIO (projects, art upload, validate, Build for Live)'
  Write-Host '  0) Exit'
  $c = Read-Host 'Choose'
  if ($null -eq $c -or $c -eq '0' -or $c -eq 'q') { break }
  if ($c -eq '7') { Repair }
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
  elseif ($menu.ContainsKey($c)) { Run-Cmd $menu[$c] @() } else { Warn 'Pick 0-13' }
}
