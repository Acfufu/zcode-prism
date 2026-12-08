# install-win.ps1 — bootstrap the zcode-prism daemon on Windows.
#
# Supervisor: a Task Scheduler logon task running daemon.mjs through
# powershell -WindowStyle Hidden. There is no launchd/systemd equivalent that
# a user-level zero-dependency script can register, and a service would run in
# session 0 where the app's windows do not exist — the logon task, like the
# Linux XDG-autostart fallback, runs inside the interactive desktop session and
# therefore sees the real %APPDATA% and the real window station.
#
# The daemon starts PAUSED (config.json paused=true) exactly like macOS and
# Linux: it never touches ZCode until `prismctl-win.ps1 resume` records the
# human opt-in.
#
# Usage:  powershell -ExecutionPolicy Bypass -File install-win.ps1

$ErrorActionPreference = 'Stop'

$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$TaskName = 'ZCodePrism'
$StateDir = if ($env:ZPRISM_STATE_DIR) { $env:ZPRISM_STATE_DIR } else { Join-Path $env:LOCALAPPDATA 'zcode-prism' }
$LogFile = Join-Path $StateDir 'daemon.log'
$ConfigPath = if ($env:ZPRISM_CONFIG) { $env:ZPRISM_CONFIG } else { Join-Path $Dir 'config.json' }
$NodeBin = if ($env:ZPRISM_NODE_BIN) { $env:ZPRISM_NODE_BIN } else { (Get-Command node -ErrorAction SilentlyContinue).Source }
$AppPath = if ($env:ZPRISM_APP_PATH) { $env:ZPRISM_APP_PATH } else { Join-Path $env:ProgramFiles 'ZCode\ZCode.exe' }

# ---- preflight -------------------------------------------------------------
if (-not $NodeBin -or -not (Test-Path $NodeBin)) {
  Write-Error "node not found (install Node.js 24+ or set ZPRISM_NODE_BIN)"
  exit 1
}
$NodeVersion = & $NodeBin -p 'process.versions.node'
$NodeMajor = [int]($NodeVersion.Split('.')[0])
if ($NodeMajor -lt 24) {
  Write-Error ("node >= 24 required (found {0} at {1})" -f $NodeVersion, $NodeBin)
  exit 1
}
if (-not (Test-Path (Join-Path $Dir 'daemon.mjs'))) {
  Write-Error "daemon.mjs missing next to install-win.ps1"
  exit 1
}
if (-not (Test-Path (Join-Path $Dir 'payload\boot.js'))) {
  Write-Error "payload\boot.js missing - run: node app/payload/build.mjs"
  exit 1
}
if (-not (Test-Path $AppPath)) {
  Write-Warning "ZCode not found at $AppPath (install the ZCode desktop app or set ZPRISM_APP_PATH)"
}

# ---- managed install (release artifact) vs in-place (dev repo) ----
# An artifact tree carries INSTALL.md next to daemon.mjs; it is copied into
# %LOCALAPPDATA%\zcode-prism\runtime so the extract location may move or vanish.
# Override: ZPRISM_INSTALL_MODE = auto | managed | inplace, ZPRISM_RUNTIME_DIR.
$RuntimeDir = if ($env:ZPRISM_RUNTIME_DIR) { $env:ZPRISM_RUNTIME_DIR } else { Join-Path $env:LOCALAPPDATA 'zcode-prism\runtime' }
$InstallMode = if ($env:ZPRISM_INSTALL_MODE) { $env:ZPRISM_INSTALL_MODE } else { 'auto' }
if ($InstallMode -eq 'auto') {
  $InstallMode = if (Test-Path (Join-Path $Dir 'INSTALL.md')) { 'managed' } else { 'inplace' }
}
$sameRuntimeDir = (Test-Path $RuntimeDir) -and ((Get-Item $Dir).FullName -eq (Get-Item $RuntimeDir).FullName)
if ($InstallMode -eq 'managed' -and -not $sameRuntimeDir) {
  $stage = "$RuntimeDir.new"
  $old = "$RuntimeDir.old"
  Remove-Item $stage, $old -Recurse -Force -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path $stage | Out-Null
  Copy-Item (Join-Path $Dir '*') $stage -Recurse -Force
  Remove-Item (Join-Path $stage 'config.json') -Force -ErrorAction SilentlyContinue
  if (Test-Path (Join-Path $RuntimeDir 'config.json')) {
    Copy-Item (Join-Path $RuntimeDir 'config.json') $stage -Force
  }
  Set-Content -Path (Join-Path $stage '.zprism-managed') -Value 'managed' -Encoding ASCII
  if (Test-Path $RuntimeDir) { Move-Item $RuntimeDir $old }
  Move-Item $stage $RuntimeDir
  Remove-Item $old -Recurse -Force -ErrorAction SilentlyContinue
  $Dir = $RuntimeDir
  Write-Host "runtime copied (atomic swap): $Dir"
} elseif ($InstallMode -eq 'managed') {
  Set-Content -Path (Join-Path $Dir '.zprism-managed') -Value 'managed' -Encoding ASCII
}
$ConfigPath = if ($env:ZPRISM_CONFIG) { $env:ZPRISM_CONFIG } else { Join-Path $Dir 'config.json' }

New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
if (-not (Test-Path $ConfigPath)) {
  Copy-Item (Join-Path $Dir 'config.default.json') $ConfigPath
}

# ---- scheduled task --------------------------------------------------------
# Register-ScheduledTask is the supported API (schtasks.exe is the fallback for
# older/Server images). -WindowStyle Hidden keeps the console off the desktop;
# the daemon itself writes to the state log, never to a console.

# The account the logon task runs as. $env:USERNAME is right in a normal
# desktop session, but under session 0 (SYSTEM / hypervisor push) this script
# sees the machine account (`HOSTNAME$`) or straight-up `SYSTEM` — neither is
# an interactive user, and a task registered under them starts outside the
# user's window station where %APPDATA% and DevToolsActivePort do not exist.
# So: accept the current identity only when it is a real, logged-on user.
function Test-InteractiveUser([string]$Name) {
  if (-not $Name) { return $false }
  if ($Name -eq 'SYSTEM' -or $Name.EndsWith('$')) { return $false }
  return $true
}

function Get-InteractiveUser {
  try {
    $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    if ($me) {
      $short = ($me -split '\\')[-1]
      if (Test-InteractiveUser $short) { return $short }
    }
  } catch {}
  if (Test-InteractiveUser $env:USERNAME) { return $env:USERNAME }
  # last resort: the owner of explorer.exe is the logged-on interactive user
  try {
    $expl = Get-CimInstance Win32_Process -Filter "Name='explorer.exe'" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($expl) {
      $owner = Invoke-CimMethod -InputObject $expl -MethodName GetOwner -ErrorAction SilentlyContinue
      if ($owner -and (Test-InteractiveUser $owner.User)) { return $owner.User }
    }
  } catch {}
  return $null
}

function New-PrismTask {
  param([string]$Action, [string]$Arguments)

  $user = Get-InteractiveUser
  if (-not $user) {
    throw 'cannot resolve an interactive user account (running as SYSTEM/machine account?)'
  }

  $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($existing) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }

  $taskAction = New-ScheduledTaskAction -Execute $Action -Argument $Arguments -WorkingDirectory $Dir
  # AtLogOn: the task must start inside the interactive session so %APPDATA%
  # and the window station are the user's. -DelayTime gives Explorer a moment
  # to finish bringing up the shell.
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
  $trigger.Delay = 'PT20S'
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero)
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited

  Register-ScheduledTask -TaskName $TaskName -Action $taskAction -Trigger $trigger -Settings $settings -Principal $principal -Description 'ZCode Prism daemon (local CDP injection)' | Out-Null
}

$psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
# Start the self-supervising watchdog, not daemon.mjs directly: the logon task
# fires once per sign-in, so a daemon that dies mid-session (crash, accidental
# kill) used to leave the whole session without a daemon — live incident
# 2026-12-06, ZCode reopen was not taken over for 15+ minutes. The wrapper
# restarts non-zero exits (systemd Restart=on-failure semantics) and honours
# the daemon.stop token written by uninstall/prismctl.
$watchdog = Join-Path $Dir 'run-daemon-watchdog.ps1'
if (-not (Test-Path $watchdog)) {
  Write-Error "run-daemon-watchdog.ps1 missing next to install-win.ps1"
  exit 1
}
$daemonArgs = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}"' -f $watchdog

# A leftover stop token (previous uninstall / manual suspend) must not mute
# this install's fresh watchdog: clear it before starting.
Remove-Item (Join-Path $StateDir 'daemon.stop') -Force -ErrorAction SilentlyContinue

# Mirrors ZPRISM_SKIP_LAUNCHCTL / ZPRISM_SKIP_SYSTEMD: stage the runtime and
# config, but register no supervisor and start no watchdog (offline behaviour
# tests, CI). Everything before this block still happens.
$SkipTask = [bool]$env:ZPRISM_SKIP_TASK

if (-not $SkipTask) {
try {
  New-PrismTask -Action $psExe -Arguments $daemonArgs
  Write-Host "installed (scheduled logon task): $TaskName"
} catch {
  Write-Warning ("Register-ScheduledTask failed ({0}); falling back to the Startup folder" -f $_.Exception.Message)
  # GetFolderPath('Startup') resolves to '' under a non-interactive account
  # (session 0 / SYSTEM, e.g. pushed from the hypervisor host). Joining an empty
  # path used to throw and abort the whole install, so fall back to the
  # literal %APPDATA% location and bail out with a clear message if even that
  # is unavailable — never leave a half-installed state behind.
  $startupDir = [Environment]::GetFolderPath('Startup')
  if (-not $startupDir) {
    $profileDir = $env:APPDATA
    if ($profileDir) { $startupDir = Join-Path $profileDir 'Microsoft\Windows\Start Menu\Programs\Startup' }
  }
  if (-not $startupDir) {
    Write-Error 'cannot resolve the Startup folder (non-interactive account) - run install-win.ps1 from a normal desktop session, or set ZPRISM_STATE_DIR and start daemon.mjs manually'
    exit 1
  }
  New-Item -ItemType Directory -Force -Path $startupDir | Out-Null
  $cmdPath = Join-Path $startupDir 'zcode-prism.cmd'
  @(
    '@echo off',
    ('start "" /b "{0}" -NoProfile -NonInteractive -WindowStyle Hidden -Command "& ''{1}'' ''{2}'' *>> ''{3}''"' -f $psExe, $NodeBin, (Join-Path $Dir 'daemon.mjs'), $LogFile)
  ) | Set-Content -Path $cmdPath -Encoding ASCII
  Write-Host "installed (Startup folder fallback): $cmdPath"
}
} else {
  Write-Host 'supervisor registration skipped (ZPRISM_SKIP_TASK=1): no scheduled task, no Startup entry, no watchdog start'
}

# Start it now as well — AtLogOn alone would leave the current session without
# a daemon until the next sign-in.
$running = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -like '*daemon.mjs*' }
if (-not $SkipTask -and -not $running) {
  Start-Process -FilePath $psExe -ArgumentList $daemonArgs -WindowStyle Hidden
  Start-Sleep -Milliseconds 800
}

$nowRunning = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -like '*daemon.mjs*' }
$daemonNote = if ($SkipTask) { 'not started (ZPRISM_SKIP_TASK=1)' } `
              elseif ($nowRunning) { 'running' } `
              else { 'not running (check ' + $LogFile + ')' }
Write-Host ("daemon: {0} - log: {1}" -f $daemonNote, $LogFile)

Write-Host ''
Write-Host '! daemon starts PAUSED (config.json paused=true) - ZCode is untouched.'
Write-Host ("activate: {0} resume  (terminal confirm, then one gentle ZCode restart)" -f (Join-Path $Dir 'prismctl-win.ps1'))
