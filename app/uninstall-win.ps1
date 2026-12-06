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

Write-Host "uninstalling zcode-prism from $Dir"

# ---- scheduled task --------------------------------------------------------
$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "scheduled task removed: $TaskName"
}

# ---- startup-folder fallback ----------------------------------------------
$startupCmd = Join-Path ([Environment]::GetFolderPath('Startup')) 'zcode-prism.cmd'
if ((Test-Path $startupCmd) -and ((Get-Content $startupCmd -Raw) -match 'daemon\.mjs')) {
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

# ---- runtime state ---------------------------------------------------------
# `-PathType Link` is PowerShell 7+ only (5.1 has Any/Container/Leaf and throws
# ParameterBindingException — measured live: the whole state cleanup was dead
# code and every uninstall silently kept state.json/cooldown). A reparse point
# check is the 5.1-safe equivalent of "not a symlink/junction".
function Test-ReparsePoint([string]$Path) {
  $item = Get-Item $Path -Force -ErrorAction SilentlyContinue
  return ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))
}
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

Write-Host "residual config at $(Join-Path $Dir 'config.json') (delete manually)"
Write-Host 'If ZCode is running with a debug port right now: quit and reopen it once to fully detach.'
