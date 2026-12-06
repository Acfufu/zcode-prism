# run-daemon-watchdog.ps1 — self-supervising outer loop for daemon.mjs.
#
# Why this exists: the macOS daemon runs under launchd KeepAlive and the Linux
# one under systemd Restart=on-failure. The Windows logon task fires ONCE per
# sign-in — if daemon.mjs dies mid-session (crash, OOM, an accidental kill,
# someone deleting the install tree), nothing brings it back and the user's
# "quit and reopen ZCode" stops being taken over until the next logon. Live
# incident 2026-12-06: daemon killed during an e2e teardown, ZCode reopened 15
# minutes later, no takeover — no node.exe existed anywhere.
#
# The loop mirrors systemd's Restart=on-failure: a zero exit (SIGTERM-style
# shutdown, uninstall, "another daemon is running") stays dead; a non-zero
# exit (crash) is restarted after a short backoff, forever. Kept
# dependency-free on purpose — this is the same one-file shape as the rest of
# the Windows runtime.
#
# Stop protocol (daemon.stop in the state dir): uninstall-win.ps1 and
# prismctl-win.ps1 write the token BEFORE stopping the daemon, so a deliberate
# stop is never resurrected; both also stop this watchdog process itself (its
# cmdline mentions run-daemon-watchdog.ps1, a superset of the old daemon.mjs
# match). install-win.ps1 / Start-Daemon clear it on every start.
#
# Paired with install-win.ps1 / prismctl-win.ps1: both launch THIS script
# instead of daemon.mjs directly, so the manual start and the logon task share
# one supervisor and can never drift.

$ErrorActionPreference = 'Continue'

$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$StateDir = if ($env:ZPRISM_STATE_DIR) { $env:ZPRISM_STATE_DIR } else { Join-Path $env:LOCALAPPDATA 'zcode-prism' }
$LogFile = Join-Path $StateDir 'daemon.log'
$StopFile = Join-Path $StateDir 'daemon.stop'
$NodeBin = if ($env:ZPRISM_NODE_BIN) { $env:ZPRISM_NODE_BIN } else { (Get-Command node -ErrorAction SilentlyContinue).Source }

if (-not $NodeBin -or -not (Test-Path $NodeBin)) {
  Write-Output ("{0} watchdog: node not found (set ZPRISM_NODE_BIN); giving up" -f (Get-Date -Format o))
  exit 1
}
$daemonJs = Join-Path $Dir 'daemon.mjs'
if (-not (Test-Path $daemonJs)) {
  Write-Output ("{0} watchdog: daemon.mjs missing at {1}; giving up" -f (Get-Date -Format o), $daemonJs)
  exit 1
}

# Restart cadence: one quick retry for a one-off fault, then settle on a slow
# permanent loop. The daemon logs to the same file, so a flapping node shows up
# as alternating "daemon start" / watchdog lines.
$firstDelayMs = 3000
$steadyDelayMs = 30000
$delay = $firstDelayMs

Write-Output ("{0} watchdog: supervising {1}" -f (Get-Date -Format o), $daemonJs)

while ($true) {
  # A stop token present BEFORE a (re)start means a deliberate stop raced our
  # loop (e.g. uninstall between two iterations): honour it and exit.
  if (Test-Path $StopFile) {
    Write-Output ("{0} watchdog: stop token present; exiting without starting the daemon" -f (Get-Date -Format o))
    break
  }
  # stdout/stderr must land in the state log or every "daemon start"/tick line
  # vanishes into the discarded console handle — the VM ran a live daemon whose
  # log looked 20 minutes stale. Two files: Start-Process cannot merge them.
  $outLog = Join-Path $StateDir 'daemon.log'
  $errLog = Join-Path $StateDir 'daemon.err.log'
  $proc = Start-Process -FilePath $NodeBin -ArgumentList @($daemonJs) -PassThru -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog
  Wait-Process -Id $proc.Id -ErrorAction SilentlyContinue
  $code = 0
  try { $code = $proc.ExitCode } catch { $code = -1 }
  if ($code -eq 0) {
    Write-Output ("{0} watchdog: daemon exited cleanly (code 0); not restarting" -f (Get-Date -Format o))
    break
  }
  Write-Output ("{0} watchdog: daemon died with exit code {1}; restarting in {2}ms" -f (Get-Date -Format o), $code, $delay)
  Start-Sleep -Milliseconds $delay
  if ($delay -lt $steadyDelayMs) { $delay = $steadyDelayMs }
}
