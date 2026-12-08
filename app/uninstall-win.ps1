# uninstall-win.ps1 — stop the Windows daemon, remove its scheduled task /
# startup entry, and clear runtime state. Preserves user custom.css by default
# unless -Purge/--purge is passed.
#
# ZCode itself is untouched: quit and reopen it normally and no injection
# remains (the payload only lives in attached renderer pages).
#
# Usage:  powershell -ExecutionPolicy Bypass -File uninstall-win.ps1 [-Purge]

param([switch]$Purge, [string]$PurgeLong)

$ErrorActionPreference = 'Continue'

# Accept both `-Purge` (PowerShell style) and `--purge` (the Linux/macOS
# spelling) so the documented command works verbatim.
$doPurge = $Purge.IsPresent -or ($PurgeLong -eq '-purge') -or ($args -contains '--purge')

$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$TaskName = 'ZCodePrism'
$StateDir = if ($env:ZPRISM_STATE_DIR) { $env:ZPRISM_STATE_DIR } else { Join-Path $env:LOCALAPPDATA 'zcode-prism' }
$LogFile = Join-Path $StateDir 'daemon.log'
$PidFile = Join-Path $StateDir 'daemon.pid'

# ---- helpers (must be declared before first use) ---------------------------
# PowerShell resolves functions at call time, not parse time: this used to sit
# ~60 lines below its first call, so the managed-copy cleanup threw
# CommandNotFoundException and every uninstall silently kept the whole runtime
# (measured on a real Windows 11 arm64 guest, 2026-12-08).
#
# `-PathType Link` is PowerShell 7+ only (5.1 has Any/Container/Leaf and throws
# ParameterBindingException — measured live: the whole state cleanup was dead
# code and every uninstall silently kept state.json/cooldown). A reparse point
# check is the 5.1-safe equivalent of "not a symlink/junction".
function Test-ReparsePoint([string]$Path) {
  $item = Get-Item $Path -Force -ErrorAction SilentlyContinue
  return ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))
}

function Get-PrismStartupCmd {
  # GetFolderPath('Startup') resolves to '' for a non-interactive account
  # (SYSTEM / session 0, e.g. an agent-driven uninstall), and Join-Path then
  # throws on the empty string. Same fallback chain as install-win.ps1.
  $startupDir = [Environment]::GetFolderPath('Startup')
  if (-not $startupDir -and $env:APPDATA) {
    $startupDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
  }
  if (-not $startupDir) { return $null }
  return Join-Path $startupDir 'zcode-prism.cmd'
}

Write-Host "uninstalling zcode-prism from $Dir"

# ---- scheduled task --------------------------------------------------------
$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "scheduled task removed: $TaskName"
}

# ---- startup-folder fallback ----------------------------------------------
$startupCmd = Get-PrismStartupCmd
if ($startupCmd -and (Test-Path $startupCmd) -and ((Get-Content $startupCmd -Raw) -match 'daemon\.mjs')) {
  Remove-Item $startupCmd -Force
  Write-Host "startup entry removed: $startupCmd"
}

# ---- daemon process --------------------------------------------------------
# Write the stop token BEFORE killing anything: the watchdog loop honours it
# and a deliberate stop is never resurrected (the daemon's startup gate reads
# the same token).
New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
Set-Content -Path (Join-Path $StateDir 'daemon.stop') -Value (Get-Date -Format o) -Encoding UTF8
# Only a process whose live cmdline still mentions daemon.mjs is ours; a
# recycled pid must never be killed blind.
$daemon = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -like '*daemon.mjs*' })
foreach ($p in $daemon) {
  Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
  Write-Host "daemon stopped (pid $($p.ProcessId))"
}
# The watchdog supervisor must go too, or it restarts the daemon immediately.
$watchdog = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -like '*run-daemon-watchdog.ps1*' })
foreach ($p in $watchdog) {
  Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
  Write-Host "watchdog stopped (pid $($p.ProcessId))"
}
if (Test-Path $PidFile) { Remove-Item $PidFile -Force -ErrorAction SilentlyContinue }

# ---- managed runtime copy --------------------------------------------------
$RuntimeDir = if ($env:ZPRISM_RUNTIME_DIR) { $env:ZPRISM_RUNTIME_DIR } else { Join-Path $env:LOCALAPPDATA 'zcode-prism\runtime' }
if ((Test-Path (Join-Path $RuntimeDir '.zprism-managed')) -and (Test-Path $RuntimeDir) -and
    ((Get-Item $Dir).FullName -eq (Get-Item $RuntimeDir).FullName)) {
  # Running from inside the managed copy: Windows cannot delete a script file
  # that is still open, so re-exec from %TEMP% and let that copy clean up.
  $tmpScript = Join-Path ([IO.Path]::GetTempPath()) 'zprism-uninstall.ps1'
  Copy-Item $PSCommandPath $tmpScript -Force
  $reArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $tmpScript)
  if ($doPurge) { $reArgs += '-Purge' }
  $child = Start-Process -FilePath 'powershell' -ArgumentList $reArgs -Wait -PassThru
  exit $child.ExitCode
}
if ((Test-Path (Join-Path $RuntimeDir '.zprism-managed')) -and (Test-Path $RuntimeDir) -and
    -not (Test-ReparsePoint $RuntimeDir)) {
  if ($doPurge) {
    Remove-Item $RuntimeDir -Recurse -Force
    Write-Host "managed runtime purged: $RuntimeDir"
  } elseif (Test-Path (Join-Path $RuntimeDir 'config.json')) {
    $cfgKeep = Join-Path ([IO.Path]::GetTempPath()) ('zprism-config-' + [guid]::NewGuid().ToString('N') + '.json')
    Copy-Item (Join-Path $RuntimeDir 'config.json') $cfgKeep -Force
    Remove-Item $RuntimeDir -Recurse -Force
    New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null
    Move-Item $cfgKeep (Join-Path $RuntimeDir 'config.json')
    Write-Host "managed runtime removed; preserved config.json at $RuntimeDir\config.json (use -Purge to delete)."
  } else {
    Remove-Item $RuntimeDir -Recurse -Force
    Write-Host "managed runtime removed: $RuntimeDir"
  }
}

# ---- runtime state ---------------------------------------------------------
if ((Test-Path $StateDir) -and -not (Test-ReparsePoint $StateDir)) {
  Remove-Item (Join-Path $StateDir 'state.json') -Force -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $StateDir 'cooldown') -Force -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $StateDir 'daemon.pid') -Force -ErrorAction SilentlyContinue
  $customCss = Join-Path $StateDir 'custom.css'
  if ($doPurge) {
    Remove-Item $customCss -Force -ErrorAction SilentlyContinue
    Remove-Item $StateDir -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host 'state + custom.css purged.'
  } else {
    if (Test-Path $customCss) {
      Write-Host "runtime state removed; preserved custom.css at $customCss (use -Purge to delete)."
    } else {
      Write-Host 'runtime state removed.'
    }
    if (Test-Path $LogFile) { Write-Host "log kept: $LogFile (delete manually or use -Purge)" }
  }
}

$residualCfg = if (Test-Path (Join-Path $RuntimeDir 'config.json')) { Join-Path $RuntimeDir 'config.json' } else { Join-Path $Dir 'config.json' }
Write-Host "residual config at $residualCfg (delete manually)"
Write-Host 'If ZCode is running with a debug port right now: quit and reopen it once to fully detach.'
