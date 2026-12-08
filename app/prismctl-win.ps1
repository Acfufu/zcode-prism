# prismctl-win.ps1 — control the zcode-prism daemon on Windows.
#   status | pause | resume | suspend | logs [n] | config | doctor [--json]
#   | update --check | close [--force]
#
# `resume` is the Windows consent path: it asks in the terminal, records optIn
# in state.json, then restarts the daemon so the first relaunch needs no GUI
# dialog. `close` is the manual escape hatch for the tray-hide trap: a plain
# close asks ZCode to quit through the same session-end pair the daemon uses
# (WM_QUERYENDSESSION + WM_ENDSESSION; WM_CLOSE alone only hides to tray) and
# reports honestly what happened; --force is the explicit hard kill (drops an
# in-flight turn).
#
# Usage:  powershell -ExecutionPolicy Bypass -File prismctl-win.ps1 <command>

param(
  [Parameter(Position = 0)]
  [string]$Command = 'status',
  [Parameter(Position = 1)]
  [string]$Argument,
  [switch]$Force,
  # PowerShell strips one leading dash before binding, so a documented
  # `doctor --json` arrives as the parameter name `-json`: without a declared
  # switch it throws NamedParameterNotFound before the body runs (measured on a
  # Windows 11 arm64 guest, 2026-12-08 — the macOS/Linux shells forward $@ and
  # never see this).
  [switch]$Json,
  [switch]$Check
)

$ErrorActionPreference = 'Stop'

$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$TaskName = 'ZCodePrism'
# An extracted release artifact carries INSTALL.md beside the script. Once the
# installer has staged the managed copy, control it — not the throwaway extract
# tree — or `resume` would edit a config.json the daemon never reads.
$RuntimeDir = if ($env:ZPRISM_RUNTIME_DIR) { $env:ZPRISM_RUNTIME_DIR } else { Join-Path $env:LOCALAPPDATA 'zcode-prism\runtime' }
if ((Test-Path (Join-Path $Dir 'INSTALL.md')) -and (Test-Path (Join-Path $RuntimeDir '.zprism-managed')) -and
    ((Get-Item $Dir).FullName -ne (Get-Item $RuntimeDir).FullName)) {
  $Dir = $RuntimeDir
}
$StateDir = if ($env:ZPRISM_STATE_DIR) { $env:ZPRISM_STATE_DIR } else { Join-Path $env:LOCALAPPDATA 'zcode-prism' }
$LogFile = Join-Path $StateDir 'daemon.log'
$ConfigPath = if ($env:ZPRISM_CONFIG) { $env:ZPRISM_CONFIG } else { Join-Path $Dir 'config.json' }
$StatePath = Join-Path $StateDir 'state.json'
$PidFile = Join-Path $StateDir 'daemon.pid'
$AppPath = if ($env:ZPRISM_APP_PATH) { $env:ZPRISM_APP_PATH } else { Join-Path $env:ProgramFiles 'ZCode\ZCode.exe' }
$NodeBin = if ($env:ZPRISM_NODE_BIN) { $env:ZPRISM_NODE_BIN } else { (Get-Command node -ErrorAction SilentlyContinue).Source }

function Require-Node {
  if (-not $NodeBin -or -not (Test-Path $NodeBin)) {
    Write-Error "node not found (set ZPRISM_NODE_BIN)"
    exit 1
  }
}

# Run a JS snippet through node. The snippet is written to a temp file instead
# of being passed to `node -e`: Windows PowerShell 5.1 re-quotes native-command
# arguments and strips the inner double quotes, so `require("node:fs")` reached
# node as `require(node:fs)` — a SyntaxError that nobody saw because the exit
# code was never checked, and `resume` then reported success over an unchanged
# config.json.
function Invoke-NodeScript([string]$Js, [string[]]$ScriptArgs) {
  $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('zcode-prism-' + [guid]::NewGuid().ToString('N') + '.cjs')
  try {
    Set-Content -Path $tmp -Value $Js -Encoding UTF8
    & $NodeBin $tmp @ScriptArgs
    if ($LASTEXITCODE -ne 0) { throw "node helper failed (exit $LASTEXITCODE)" }
  } finally {
    Remove-Item $tmp -ErrorAction SilentlyContinue
  }
}

function Set-Cfg([string]$Key, [string]$JsonValue) {
  Require-Node
  if (-not (Test-Path $ConfigPath)) { Copy-Item (Join-Path $Dir 'config.default.json') $ConfigPath }
  Invoke-NodeScript @'
const fs = require("node:fs");
const [p, k, raw] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(p, "utf8"));
d[k] = JSON.parse(raw);
fs.writeFileSync(p, JSON.stringify(d, null, 2) + "\n");
'@ @($ConfigPath, $Key, $JsonValue)
}

function Update-State([string]$Mode) {
  Require-Node
  New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
  Invoke-NodeScript @'
const fs = require("node:fs");
const path = require("node:path");
const [p, mode] = process.argv.slice(2);
let d = {};
try { d = JSON.parse(fs.readFileSync(p, "utf8")) || {}; } catch {}
if (mode === "resume") {
  for (const k of ["suspended", "suspendedAt", "suspendedReason", "relaunchFails", "nextRetryAt"]) delete d[k];
  d.optIn = true;
  d.optedInAt = Date.now();
} else if (mode === "suspend") {
  d.suspended = true;
  d.suspendedAt = Date.now();
  d.suspendedReason = "manual";
}
fs.mkdirSync(path.dirname(p), { recursive: true });
fs.writeFileSync(p, JSON.stringify(d, null, 2) + "\n");
'@ @($StatePath, $Mode)
}

# The daemon is "ours" only if the live command line still mentions the daemon
# entry points: a recycled pid must never be signalled blind (mirrors the Linux
# pid guard). Matches the watchdog wrapper as well as the bare daemon so stop
# paths can reach both generations.
function Get-DaemonProcess {
  $candidates = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like '*daemon.mjs*' }
  if (Test-Path $PidFile) {
    $wanted = (Get-Content $PidFile -Raw).Trim()
    $candidates = @($candidates | Where-Object { "$($_.ProcessId)" -eq $wanted })
  }
  return @($candidates)[0]
}

# The supervisor PowerShell hosting run-daemon-watchdog.ps1. It must die with
# the daemon or it would immediately restart what we just stopped.
function Get-WatchdogProcess {
  return Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like '*run-daemon-watchdog.ps1*' } |
    Select-Object -First 1
}

# Deliberate-stop protocol: write the token BEFORE killing anything so a racing
# watchdog loop honours it instead of resurrecting the daemon; the daemon's
# single-instance gate also treats a fresh token as "supervisor stopped us".
function Set-StopToken {
  New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
  Set-Content -Path (Join-Path $StateDir 'daemon.stop') -Value (Get-Date -Format o) -Encoding UTF8
}

function Stop-Daemon {
  Set-StopToken
  $proc = Get-DaemonProcess
  if ($proc) {
    Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
    for ($i = 0; $i -lt 10; $i++) {
      if (-not (Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue)) { break }
      Start-Sleep -Milliseconds 300
    }
    Write-Host "daemon stopped (pid $($proc.ProcessId))"
  }
  $wd = Get-WatchdogProcess
  if ($wd) {
    Stop-Process -Id $wd.ProcessId -Force -ErrorAction SilentlyContinue
    Write-Host "watchdog stopped (pid $($wd.ProcessId))"
  }
  Remove-Item $PidFile -ErrorAction SilentlyContinue
}

function Start-Daemon {
  $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  # Same entry as the logon task: the watchdog wrapper, so a manual start gets
  # the same crash-restart supervision. The token from a previous deliberate
  # stop must not mute this start.
  $watchdog = Join-Path $Dir 'run-daemon-watchdog.ps1'
  Remove-Item (Join-Path $StateDir 'daemon.stop') -Force -ErrorAction SilentlyContinue
  $daemonArgs = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}"' -f $watchdog
  Start-Process -FilePath $psExe -ArgumentList $daemonArgs -WindowStyle Hidden
  Start-Sleep -Milliseconds 800
}

# Stop then start, in a detached hidden PowerShell so the daemon outlives this
# console. Both the Task Scheduler install and the startup-folder fallback use
# the same manual start: a login task only fires at logon, so nothing else would
# bring the daemon back within this session.
function Restart-Daemon {
  Stop-Daemon
  Start-Daemon
}

function Show-Status {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    $info = Get-ScheduledTaskInfo -TaskName $TaskName -ErrorAction SilentlyContinue
    Write-Host ("task: {0} (last result {1})" -f $TaskName, $(if ($info) { $info.LastTaskResult } else { 'unknown' }))
  } elseif (Test-Path (Join-Path ([Environment]::GetFolderPath('Startup')) 'zcode-prism.cmd')) {
    Write-Host 'task: startup-folder fallback'
  } else {
    Write-Host 'task: not installed'
  }
  $proc = Get-DaemonProcess
  if ($proc) { Write-Host "daemon: running pid $($proc.ProcessId)" } else { Write-Host 'daemon: not running' }
  Write-Host ("app: {0} ({1})" -f $AppPath, $(if (Test-Path $AppPath) { 'present' } else { 'missing' }))
  if (Test-Path $ConfigPath) { Write-Host ("config: " + ((Get-Content $ConfigPath -Raw) -replace '\s+', ' ')) }
  if (Test-Path $StatePath) { Write-Host ("state: " + ((Get-Content $StatePath -Raw) -replace '\s+', ' ')) }
  Write-Host "log: $LogFile"
}

# Manual app close. Same channel the daemon uses: WM_QUERYENDSESSION +
# WM_ENDSESSION quits ZCode in ~1s (measured), while WM_CLOSE is turned into a
# hide-to-tray by the default setting. The message script is NOT duplicated
# here — it is generated from platform.mjs so the two exit paths can never
# drift. --force stays the explicit hard kill.
function Get-QuitScript([int]$Target) {
  Require-Node
  $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('zcode-prism-' + [guid]::NewGuid().ToString('N') + '.cjs')
  try {
    # A .cjs cannot `require` the ESM platform module; dynamic import it. The
    # path must go through pathToFileURL — a bare C:\… path parses as URL
    # scheme `c:` on Windows and throws ERR_UNSUPPORTED_ESM_URL_SCHEME.
    Set-Content -Path $tmp -Encoding UTF8 -Value @'
const { pathToFileURL } = require("node:url");
const [mod, target] = process.argv.slice(2);
import(pathToFileURL(mod).href).then((m) => {
  process.stdout.write(m.windowsQuitScript(Number(target)));
}, (e) => { console.error(e.message); process.exit(1); });
'@
    $out = & $NodeBin $tmp (Join-Path $Dir 'platform.mjs') $Target
    if ($LASTEXITCODE -ne 0 -or -not $out) { throw "quit-script generation failed (exit $LASTEXITCODE)" }
    return ($out -join "`n")
  } finally {
    Remove-Item $tmp -ErrorAction SilentlyContinue
  }
}

function Close-App {
  # Same discriminator as the daemon: the bundled CLI runtime and per-plugin
  # `__zcode-plugin-host` processes share the ZCode.exe image but own no
  # window, so asking them to quit only produces misleading "ignored the
  # request" lines.
  $mains = @(Get-CimInstance Win32_Process -Filter "Name='ZCode.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
      $_.CommandLine -and
      $_.CommandLine -notmatch '--type=' -and
      $_.CommandLine -notmatch 'resources\\glm\\zcode\.cjs' -and
      $_.CommandLine -notmatch '__zcode-plugin-host'
    })
  if (-not $mains.Count) { Write-Host 'ZCode is not running'; return }
  foreach ($m in $mains) {
    if ($Force) {
      & taskkill /PID $m.ProcessId /F | Out-Null
      Write-Host "force-terminated pid $($m.ProcessId) (an in-flight turn may be lost)"
      continue
    }
    $asked = $false
    try {
      $quit = Get-QuitScript $m.ProcessId
      $ps1 = Join-Path ([System.IO.Path]::GetTempPath()) ('zcode-prism-quit-' + [guid]::NewGuid().ToString('N') + '.ps1')
      Set-Content -Path $ps1 -Encoding UTF8 -Value $quit
      & (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $ps1 | Out-Null
      Remove-Item $ps1 -ErrorAction SilentlyContinue
      $asked = $true
    } catch {
      Write-Host ("session-end request failed: " + $_.Exception.Message)
    }
    for ($i = 0; $i -lt 12; $i++) {
      if (-not (Get-Process -Id $m.ProcessId -ErrorAction SilentlyContinue)) { break }
      Start-Sleep -Milliseconds 500
    }
    if (-not (Get-Process -Id $m.ProcessId -ErrorAction SilentlyContinue)) {
      Write-Host "closed pid $($m.ProcessId) (session-end request, clean quit)"
      continue
    }
    if ($asked) { Write-Host "pid $($m.ProcessId) ignored the session-end request; trying WM_CLOSE" }
    & taskkill /PID $m.ProcessId | Out-Null
    Start-Sleep -Milliseconds 1200
    if (Get-Process -Id $m.ProcessId -ErrorAction SilentlyContinue) {
      Write-Host "pid $($m.ProcessId) is still running: ZCode hid to the tray (its default close behaviour)."
      Write-Host 'Quit it from the tray menu, or rerun with --force to terminate it.'
    } else {
      Write-Host "closed pid $($m.ProcessId)"
    }
  }
}

switch ($Command) {
  'status' { Show-Status }
  'pause' {
    Set-Cfg 'paused' 'true'
    Restart-Daemon
    Write-Host 'paused (daemon restarted; ZCode untouched)'
  }
  'resume' {
    # `set ZPRISM_ASSUME_YES=1 && ...` in cmd puts a trailing space in the
    # value, which silently fell through to Read-Host and hung forever.
    $assumeYes = ("$env:ZPRISM_ASSUME_YES").Trim() -eq '1'
    if (-not $assumeYes) {
      # UserInteractive is true for a scheduled task (it has a window station)
      # even when stdin is a pipe, so it cannot gate Read-Host: a redirected
      # stdin blocks on an answer that can never arrive. Fail instead of hang.
      $stdinRedirected = $false
      try { $stdinRedirected = [Console]::IsInputRedirected } catch {}
      if (-not [Environment]::UserInteractive -or $stdinRedirected) {
        Write-Error 'non-interactive host: set ZPRISM_ASSUME_YES=1 to confirm this opt-in'
        exit 1
      }
      $answer = Read-Host 'ZCode Prism will restart ZCode once (the session persists). Continue? [y/N]'
      if ($answer -notmatch '^(y|yes)$') {
        Write-Host 'cancelled (nothing was changed)'
        exit 1
      }
    }
    Set-Cfg 'paused' 'false'
    Update-State 'resume'
    Restart-Daemon
    # The daemon never launches an app that is not already running (it only
    # relaunches a live instance that lacks a debug port). Saying "restarts it"
    # here promised a cold start that does not happen.
    Write-Host 'resumed - the next live ZCode instance gets the debug channel; if none is running, just start ZCode.'
  }
  'suspend' {
    Set-Cfg 'paused' 'true'
    Update-State 'suspend'
    Restart-Daemon
    Write-Host 'suspended - the daemon never touches ZCode; run prismctl-win.ps1 resume to lift it.'
  }
  'logs' {
    $n = if ($Argument) { [int]$Argument } else { 50 }
    if (Test-Path $LogFile) { Get-Content $LogFile -Tail $n } else { Write-Host 'no log yet' }
  }
  'config' {
    if (Test-Path $ConfigPath) { Get-Content $ConfigPath -Raw } else { Write-Host 'no config' }
  }
  'close' { Close-App }
  'doctor' {
    $docArgs = @()
    if ($Json) { $docArgs += '--json' }
    elseif ($Argument) { $docArgs += $Argument }
    & $NodeBin (Join-Path $Dir 'doctor.mjs') @docArgs
    exit $LASTEXITCODE
  }
  'update' {
    if ($Argument -ne '--check' -and -not $Check) { Write-Error 'usage: prismctl-win.ps1 update --check'; exit 2 }
    try {
      $rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/Acfufu/zcode-prism/releases/latest' -Headers @{ Accept = 'application/vnd.github+json' } -TimeoutSec 10
    } catch {
      Write-Error 'update check failed (network, rate limit ~60/h, or no release yet)'
      exit 2
    }
    $latest = ([string]$rel.tag_name) -replace '^v', ''
    if ($latest -notmatch '^\d+\.\d+\.\d+$') { Write-Host 'could not parse the latest release tag; treating as unknown'; exit 0 }
    $boot = Get-Content (Join-Path $Dir 'payload\boot.js') -Raw
    $current = if ($boot -match "PRISM_VERSION\s*=\s*'([^']+)'") { $Matches[1] } else { '0.0.0' }
    if ($latest -eq $current) { Write-Host "zcode-prism v$current is current"; exit 0 }
    if ([version]$latest -gt [version]$current) { Write-Host "update available: v$current -> v$latest (see INSTALL.md)"; exit 3 }
    Write-Host "zcode-prism v$current is newer than the latest release v$latest"
    exit 0
  }
  default {
    Write-Error 'usage: prismctl-win.ps1 status|pause|resume|suspend|logs [n]|config|doctor [--json]|update --check|close [--force]'
    exit 1
  }
}
