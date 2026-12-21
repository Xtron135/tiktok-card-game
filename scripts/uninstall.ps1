# TikTok Card Game - uninstall (Windows). Started by uninstall.bat.
# Removes everything the run script installed or the app generated. Your source code and .git are never touched.
#   uninstall.bat            (asks what to keep)
#   uninstall.bat --keep     (keep assets + leaderboard/gift CSV, no questions)
#   uninstall.bat --clean    (delete data too; still asks you to type DELETE)
param([string]$Mode = '')

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
if (-not (Test-Path (Join-Path $Root '.tcg-root'))) { Write-Host 'x uninstall.bat must stay in the project root folder (.tcg-root not found).' -ForegroundColor Red; exit 1 }

# Always removed: runtime, installed packages, build output, caches, logs, local settings
$Remove = @(
  '.runtime',
  '.local-ai',                 # local AI (ComfyUI + models, several GB; the Studio can download it again)
  'node_modules', 'spikes\node_modules', 'apps\*\node_modules', 'packages\*\node_modules',
  'projects\*\.build', 'examples\*\.build',
  'spikes\.local\tiktok.json', 'spikes\.local\assets-out',
  'userdata\logs', 'userdata\cache', 'userdata\config', 'userdata\backups',
  'logs'
)
# Your data: removed only in clean mode
$Data = @(
  'projects',                  # your game projects incl. assets\ (cards, monsters, backgrounds, audio...)
  'userdata\leaderboards',     # leaderboard CSV (session / daily / all-time)
  'userdata\sessions',         # gift ledger CSV + journals
  'userdata\settings',         # saved TikTok username + Euler key (encrypted for your Windows account)
  'userdata\trash',            # projects deleted in Studio (recoverable)
  'spikes\.local\recordings'   # Phase 0 TikTok gift recordings
)

switch ($Mode.TrimStart('-')) {
  'keep'    { $Mode = 'keep' }
  'clean'   { $Mode = 'clean' }
  ''        { $Mode = '' }
  default   { Write-Host 'Usage: uninstall.bat [--keep|--clean]'; exit 1 }
}

if (-not $Mode) {
  Write-Host '=== Uninstall TikTok Card Game ===' -ForegroundColor Cyan
  Write-Host '  1) Uninstall, KEEP my assets + leaderboard/gift CSV  (recommended)'
  Write-Host '  2) CLEAN delete: also delete projects, assets, leaderboards and recordings'
  Write-Host '  0) Cancel'
  $c = Read-Host 'Choose'
  if ($c -eq '1') { $Mode = 'keep' } elseif ($c -eq '2') { $Mode = 'clean' } else { Write-Host 'Cancelled.'; exit 0 }
}

$targets = @($Remove)
if ($Mode -eq 'clean') {
  $targets += $Data
  Write-Host ''
  Write-Host 'This permanently deletes (no Recycle Bin):' -ForegroundColor Yellow
  foreach ($d in $Data) { if (Test-Path $d) { Write-Host "   - $d" } }
  $ok = Read-Host 'Type DELETE to confirm'
  if ($ok -cne 'DELETE') { Write-Host 'Cancelled.'; exit 0 }
}

$removed = 0
foreach ($pattern in $targets) {
  foreach ($item in @(Get-Item -Path (Join-Path $Root $pattern) -Force -ErrorAction SilentlyContinue)) {
    $full = $item.FullName
    # safety: must be inside the project root and never .git
    if (-not $full.StartsWith($Root, [StringComparison]::OrdinalIgnoreCase)) { continue }
    if ($full -match '\\\.git(\\|$)') { continue }
    try {
      Remove-Item -LiteralPath $full -Recurse -Force
      Write-Host "  removed $($full.Substring($Root.Length + 1))"
      $removed++
    } catch {
      Write-Host "! could not remove $full ($($_.Exception.Message)). Is the game or a terminal still running from it?" -ForegroundColor Yellow
    }
  }
}
foreach ($d in 'spikes\.local', 'userdata') {
  if ((Test-Path $d) -and -not (Get-ChildItem $d -Force)) { Remove-Item $d -Force }
}

Write-Host ''
Write-Host "OK Done ($removed item(s) removed, mode: $Mode)." -ForegroundColor Green
if ($Mode -eq 'keep') { Write-Host '  Kept: projects\ (assets), userdata\leaderboards, userdata\sessions, userdata\settings, userdata\trash, spikes\.local\recordings (where they exist).' }
Write-Host '  Source code and git history were not touched. To remove the whole folder, delete it yourself.'
Write-Host "  Note: npm's shared download cache (%LocalAppData%\npm-cache) is used by other apps too and was left alone."
