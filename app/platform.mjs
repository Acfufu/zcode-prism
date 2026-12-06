// platform.mjs — OS-specific facts for the zcode-prism daemon.
//
// macOS (primary): /Applications/ZCode.app + launchd agent + lsof instance
// ownership. Linux (Beta): /opt/ZCode/zcode (deb/rpm) + XDG paths + /proc fd
// ownership. Windows (Beta): C:\Program Files\ZCode\ZCode.exe + %APPDATA%
// paths + Win32_Process.CommandLine instance ownership. Everything here is
// pure Node standard library and injectable so the offline suite can pin
// every platform branch without a live app.
import { readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, posix, win32 } from 'node:path';

/* Every path helper below takes the TARGET platform as a parameter, so the
 * separator must come from that platform, not from the host. Using the
 * host-flavoured `join` here produced backslash paths for the darwin/linux
 * branches whenever the suite ran on Windows (caught live in the Windows VM:
 * `defaultSessionDir('darwin', …)` returned "C:\Users\…\Library\Application
 * Support" style separators). `posix.join` / `win32.join` keep each branch
 * byte-identical to what it would be on its own OS. */
const HOST_HOMEDIR_JOIN = (platform) => (platform === 'win32' ? win32 : posix);

/**
 * Default ZCode executable/bundle path when ZPRISM_APP_PATH is unset.
 * Windows installs the NSIS package under %ProgramFiles%\ZCode (verified on
 * ZCode 4.1.2 win-arm64: C:\Program Files\ZCode\ZCode.exe).
 */
export function defaultAppPath(platform = process.platform, env = process.env) {
  if (env.ZPRISM_APP_PATH) return env.ZPRISM_APP_PATH;
  if (platform === 'win32') {
    const programFiles = env.ProgramFiles || env.PROGRAMFILES || 'C:\\Program Files';
    return win32.join(programFiles, 'ZCode', 'ZCode.exe');
  }
  return platform === 'linux' ? '/opt/ZCode/zcode' : '/Applications/ZCode.app';
}

/**
 * ZCode session-data directory (where Electron writes DevToolsActivePort).
 * Resolution order: ZPRISM_SESSION_DIR → ZCODE_DESKTOP_SESSION_DATA_DIR →
 * platform default. macOS: ~/Library/Application Support/ZCode/session;
 * Linux: ${XDG_CONFIG_HOME:-~/.config}/ZCode/session (verified on 4.1.2 deb);
 * Windows: %APPDATA%\ZCode\session (verified on ZCode 4.1.2 win-arm64 — the
 * DevToolsActivePort file landed there with the same two-line format).
 */
export function defaultSessionDir(platform = process.platform, env = process.env, home = homedir()) {
  if (env.ZPRISM_SESSION_DIR) return env.ZPRISM_SESSION_DIR;
  if (env.ZCODE_DESKTOP_SESSION_DATA_DIR) return env.ZCODE_DESKTOP_SESSION_DATA_DIR;
  if (platform === 'win32') {
    const appData = env.APPDATA || win32.join(home, 'AppData', 'Roaming');
    return win32.join(appData, 'ZCode', 'session');
  }
  const j = HOST_HOMEDIR_JOIN(platform);
  if (platform === 'linux') {
    const configHome = env.XDG_CONFIG_HOME || j.join(home, '.config');
    return j.join(configHome, 'ZCode', 'session');
  }
  return j.join(home, 'Library', 'Application Support', 'ZCode', 'session');
}

/**
 * Runtime state (state.json/cooldown/custom.css/daemon.pid) directory.
 * Windows uses %LOCALAPPDATA%\zcode-prism: per-machine state does not belong
 * in the roaming profile (a domain roaming copy would follow the user across
 * computers and race two daemons onto one pid/cooldown file).
 */
export function defaultStateDir(platform = process.platform, env = process.env, home = homedir()) {
  if (env.ZPRISM_STATE_DIR) return env.ZPRISM_STATE_DIR;
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || win32.join(home, 'AppData', 'Local');
    return win32.join(localAppData, 'zcode-prism');
  }
  const j = HOST_HOMEDIR_JOIN(platform);
  if (platform === 'linux') {
    const stateHome = env.XDG_STATE_HOME || j.join(home, '.local', 'state');
    return j.join(stateHome, 'zcode-prism');
  }
  return j.join(home, 'Library', 'Application Support', 'zcode-prism');
}

/**
 * True when `target` is exactly `dir` or lives underneath it (boundary-safe).
 *
 * Separator-agnostic on purpose: Windows paths arrive with backslashes from
 * Win32_Process.CommandLine while Node-side defaults are already joined with
 * win32 separators, and a mixed-spelling compare must not silently miss the
 * managed instance. Windows compares case-insensitively (NTFS is
 * case-insensitive; `C:\PROGRAM FILES` and `C:\Program Files` are one dir).
 * The boundary rule itself is what keeps sibling profiles (ZCode-dev,
 * ZCodePrismTest) from matching.
 */
export function pathWithinDir(target, dir) {
  if (typeof target !== 'string' || typeof dir !== 'string' || !target || !dir) return false;
  const isWin = /^[a-zA-Z]:[\\/]/.test(dir) || /^[a-zA-Z]:[\\/]/.test(target) || dir.includes('\\');
  const norm = (p) => {
    let s = p.endsWith(' (deleted)') ? p.slice(0, -' (deleted)'.length) : p;
    s = isWin ? s.replace(/\//g, '\\') : s;
    if (s.length > 1) s = s.replace(/[\\/]+$/, '');
    return isWin ? s.toLowerCase() : s;
  };
  const t = norm(target);
  const d = norm(dir);
  if (d === '/' || d === '\\') return t.startsWith(d);
  const sep = isWin ? '\\' : '/';
  return t === d || t.startsWith(`${d}${sep}`);
}

/**
 * macOS lsof reports the canonical root (/private/var/...) while a configured
 * temp dir is often /var/...; compare both spellings. The plain boundary rule
 * is what keeps sibling profiles (ZCode-dev, ZCodePrismTest) from matching.
 */
export function pathWithinDirLoose(target, dir) {
  const strip = (p) => (typeof p === 'string' && p.startsWith('/private/') ? p.slice('/private'.length) : p);
  return pathWithinDir(target, dir) || pathWithinDir(strip(target), strip(dir));
}

/**
 * The Electron main process is the only one whose `comm` is exactly "ZCode"
 * on macOS and Linux 4.1.2 (helpers are "ZCode Helper (…)" / "zcode").
 * On Windows the image name is "ZCode.exe"; helpers are still ZCode.exe but
 * always carry Chromium's --type= switch, so the --type= rule does the
 * discriminating there too.
 */
export function isMainAppProcess({ comm, cmdline = '', platform = process.platform } = {}) {
  // Windows image names carry the .exe suffix and keep their on-disk case
  // ("zcode.exe"); Windows compares them case-insensitively.
  const win = platform === 'win32';
  const base = String(comm || '').replace(/\.exe$/i, '');
  const matched = win ? base.toLowerCase() === 'zcode' : base === 'ZCode';
  if (!matched) return false;
  if (platform === 'linux' || win) return !/(^|\0|\s)--type=/.test(cmdline);
  return true;
}

/**
 * Windows instance-ownership probe. There is no /proc and no lsof, and both
 * helper types and the main process share the image name ZCode.exe. What
 * separates them is the command line Chromium builds for each process: every
 * child carries `--user-data-dir=<the userData dir>` plus a `--type=` switch,
 * while the main process carries neither --type= nor a user-data-dir for the
 * default profile (verified on ZCode 4.1.2 win-arm64: the main process cmdline
 * is exactly `"C:\Program Files\ZCode\ZCode.exe" --remote-debugging-port=0`).
 *
 * So ownership == "main process (no --type=) whose image path matches
 * ZPRISM_APP_PATH". A sibling profile is a different MAIN process, which the
 * caller excludes by comparing the userData dir it derives from the session
 * dir against the `--user-data-dir=` some launches carry. The comparison stays
 * boundary-safe through pathWithinDir.
 *
 * `--type=` alone is NOT enough to identify the Electron main process on this
 * host: ZCode also spawns its own CLI runtime through the same image
 * (`ZCode.exe ...\resources\glm\zcode.cjs app-server --stdio --surface desktop`
 * and one `__zcode-plugin-host <server.mjs>` per MCP plugin). Those carry no
 * --type= switch, so they used to pass as "main" — verified on 4.1.2
 * win-arm64, where one unflagged launch produced NINE matches and the
 * daemon's first-match-wins pick could land on an app-server child. Killing
 * that child leaves the user's window untouched (it is not the window owner),
 * and the relaunch then hits the singleton lock: the instance silently never
 * gets a debug port.
 *
 * The discriminator is the bundled CLI entry point, which every one of those
 * children names explicitly. It must NOT be "has a positional argument": a
 * real main process legitimately takes one when the user opens a file with
 * ZCode (`ZCode.exe C:\src\a.ts`), and rejecting those would leave every
 * file-open instance unattachable — caught by the offline suites, whose mock
 * app is spawned as `ZCode.exe <script.js>`.
 */
export function windowsProcessIsMain({ name, cmdline = '', exePath = '' } = {}) {
  // Image names come from Win32_Process and preserve the on-disk case; Windows
  // itself compares them case-insensitively, so "zcode.exe" is the same app.
  const base = String(name || '').replace(/\.exe$/i, '').toLowerCase();
  if (base !== 'zcode') return false;
  if (/(^|\s)--type=/.test(cmdline)) return false;
  if (exePath && !/[/\\]ZCode\.exe$/i.test(exePath)) return false;
  if (windowsRunsBundledCli(cmdline)) return false;
  return true;
}

/**
 * True when a ZCode.exe command line is the bundled CLI runtime rather than
 * the Electron shell. Every CLI child names `resources\glm\zcode.cjs` (or the
 * `__zcode-plugin-host` entry) as its script; the shell never does — it only
 * carries switches and, optionally, a file to open.
 */
export function windowsRunsBundledCli(cmdline = '') {
  const text = String(cmdline);
  return /[/\\]resources[/\\]glm[/\\]zcode\.cjs/i.test(text) || /(^|\s)__zcode-plugin-host(\s|$)/.test(text);
}

/**
 * Extract `--user-data-dir=<path>` from a Chromium/Electron command line.
 * Chromium quotes the value when it contains spaces, so both the quoted and
 * bare forms must parse. Returns null when absent.
 */
export function parseUserDataDir(cmdline = '') {
  const m = String(cmdline).match(/--user-data-dir=(?:"([^"]+)"|(\S+))/);
  if (!m) return null;
  return m[1] ?? m[2] ?? null;
}

/**
 * Direct-spawn spec for the Linux app (deb/rpm installs /opt/ZCode/zcode).
 * The Windows package takes the same shape: Chromium on Windows honours
 * `--remote-debugging-port=0` exactly like elsewhere (verified on ZCode 4.1.2
 * win-arm64 — DevToolsActivePort appeared under %APPDATA%\ZCode\session).
 */
export function linuxLaunchSpec(appPath, port = 0) {
  return {
    command: appPath,
    args: [`--remote-debugging-port=${port}`],
    cwd: dirname(appPath),
  };
}

/**
 * Windows direct-spawn spec. The app lives at <ProgramFiles>\ZCode\ZCode.exe
 * and, unlike macOS, needs no LaunchServices hop: there is no TCC responsible-
 * process attribution, so a plain CreateProcess keeps working (the reason
 * macOS must go through `open` does not exist here).
 */
export function windowsLaunchSpec(appPath, port = 0) {
  return {
    command: appPath,
    args: [`--remote-debugging-port=${port}`],
    cwd: win32.dirname(appPath),
  };
}

/**
 * Windows graceful-close spec: `taskkill /PID <pid>` WITHOUT `/F` asks the
 * window to close (WM_CLOSE). Verified on ZCode 4.1.2 win-arm64: with the
 * default "hide to tray when closing window" the window merely hides and the
 * main process stays alive for minutes — so taskkill alone is NOT a reliable
 * quit channel. The daemon therefore prefers CDP `Browser.close` when the
 * endpoint is reachable, and falls back to this only when it is not.
 *
 * `/F` (TerminateProcess) loses an in-flight turn; it is never automatic.
 * Escalation stays the user's call via `prismctl-win.ps1 close --force`.
 */
export function windowsTaskkillSpec(pid, { force = false } = {}) {
  const args = ['/PID', String(pid)];
  if (force) args.push('/F');
  return { command: 'taskkill', args };
}

/**
 * The Windows graceful-quit script (write it to a temp .ps1 and run it with
 * `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File …`).
 *
 * Why not taskkill: `/PID` without `/F` posts WM_CLOSE, and ZCode's default
 * "hide to tray when closing window" turns that into a hide — measured 3/3
 * runs still alive after 25 s on 4.1.2 win-arm64, so the daemon's relaunch
 * could never land. Why WM_ENDSESSION: it is the message Windows itself sends
 * on logoff/shutdown, so Electron's normal quit path runs (app 'before-quit'
 * → window-all-closed → session persisted). Measured in the same session: the
 * process exited in 1 s.
 *
 * WM_QUERYENDSESSION goes first because an app may veto the end-session; only
 * a TRUE answer is followed by WM_ENDSESSION. Windows whose query is refused
 * (IME helper windows and friends) are skipped.
 *
 * A script file is used instead of `powershell -Command` because Windows
 * PowerShell 5.1 re-quotes native arguments and strips inner double quotes —
 * the same defect that once made `node -e 'require("node:fs")'` a SyntaxError.
 */
export function windowsQuitScript(pid) {
  const target = Number(pid);
  return `# zcode-prism: ask the ZCode main process to quit the way a logoff would.
$ErrorActionPreference = 'Continue'
$src = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class ZpQuit {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
  public static string Run(uint target) {
    var handles = new List<IntPtr>();
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      uint owner;
      GetWindowThreadProcessId(h, out owner);
      if (owner == target) handles.Add(h);
      return true;
    }, IntPtr.Zero);
    int accepted = 0;
    int asked = 0;
    foreach (IntPtr h in handles) {
      StringBuilder cls = new StringBuilder(64);
      GetClassNameW(h, cls, 64);
      IntPtr result;
      IntPtr q = SendMessageTimeout(h, 0x0011, IntPtr.Zero, IntPtr.Zero, 2, 3000, out result);
      if (q == IntPtr.Zero || result == IntPtr.Zero) continue;
      asked++;
      IntPtr e = SendMessageTimeout(h, 0x0016, new IntPtr(1), IntPtr.Zero, 2, 3000, out result);
      if (e != IntPtr.Zero) accepted++;
    }
    return "windows=" + handles.Count + " queried=" + asked + " accepted=" + accepted;
  }
}
'@
try { Add-Type -TypeDefinition $src -ErrorAction Stop } catch { Write-Output 'addtype-failed'; exit 0 }
try { Write-Output ([ZpQuit]::Run([uint32]${Number.isFinite(target) ? target : 0})) } catch { Write-Output 'run-failed' }
`;
}

/**
 * Parse the `windows=<n> queried=<n> accepted=<n>` line the quit script prints.
 * `accepted > 0` means at least one window agreed to end the session, i.e. the
 * quit request was delivered. A missing/!malformed line reports zero.
 */
export function parseWindowsQuitResult(stdout) {
  const text = String(stdout || '');
  const num = (key) => {
    const m = text.match(new RegExp(`${key}=(\\d+)`));
    return m ? Number(m[1]) : 0;
  };
  return { windows: num('windows'), queried: num('queried'), accepted: num('accepted') };
}

/**
 * Windows process census command. Win32_Process is the only stdlib-visible
 * source of a command line on Windows (no /proc, `wmic` is deprecated and
 * absent from recent images). Selecting the exact three fields keeps the
 * payload small enough to parse without a streaming JSON reader.
 */
export function windowsProcessListCommand() {
  return {
    command: 'powershell',
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_Process -Filter "Name=\'ZCode.exe\'" | Select-Object ProcessId,CommandLine,ExecutablePath | ConvertTo-Json -Compress',
    ],
  };
}

/**
 * Parse the ConvertTo-Json payload from windowsProcessListCommand into a
 * plain array. `ConvertTo-Json` emits a bare object (not a one-element array)
 * for a single match and an empty string for no match — both shapes must
 * normalize here, and a malformed payload must yield [] rather than throw.
 */
export function parseWindowsProcessList(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  let data;
  try { data = JSON.parse(text); } catch { return []; }
  const rows = Array.isArray(data) ? data : [data];
  return rows
    .filter((r) => r && typeof r === 'object' && Number.isFinite(Number(r.ProcessId)))
    .map((r) => ({
      pid: Number(r.ProcessId),
      cmdline: typeof r.CommandLine === 'string' ? r.CommandLine : '',
      exePath: typeof r.ExecutablePath === 'string' ? r.ExecutablePath : '',
    }));
}

/**
 * Linux instance-ownership probe: the managed instance keeps files open under
 * THIS daemon's userData dir. Reads /proc/<pid>/fd symlinks (no lsof
 * dependency, no substring false positives on sibling profiles). Returns
 * false on any unreadable /proc entry instead of throwing.
 */
export function procFdHoldsDir(pid, dir, fs = { readdirSync, readlinkSync, realpathSync }) {
  let fds;
  try { fds = fs.readdirSync(`/proc/${pid}/fd`); } catch { return false; }
  let realDir = dir;
  try { realDir = fs.realpathSync(dir); } catch {}
  for (const fd of fds) {
    let target;
    try { target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`); } catch { continue; }
    if (pathWithinDir(target, dir) || (realDir !== dir && pathWithinDir(target, realDir))) return true;
  }
  return false;
}

/**
 * Best-effort desktop notification command (never fatal).
 * Windows has no `notify-send`/`osascript`; a WinRT toast needs PowerShell's
 * BurntToast-style assemblies, so the portable zero-dependency route is a
 * balloon through the shell's WScript.Shell COM object. It is best-effort by
 * design — a missing COM registration must never fail the caller.
 */
export function notificationCommand(platform, msg) {
  if (platform === 'linux') return { command: 'notify-send', args: ['ZCode Prism', msg] };
  if (platform === 'win32') {
    const safe = String(msg).replace(/'/g, "''");
    return {
      command: 'powershell',
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `try { $s = New-Object -ComObject WScript.Shell; $s.Popup('${safe}', 6, 'ZCode Prism', 64) | Out-Null } catch {}`,
      ],
    };
  }
  return {
    command: 'osascript',
    args: ['-e', `display notification ${JSON.stringify(msg)} with title "ZCode Prism" sound name "Glass"`],
  };
}

/** Env keys that identify a Linux graphical session (spawn needs these). */
export const LINUX_SESSION_ENV_KEYS = [
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XAUTHORITY',
  'XDG_RUNTIME_DIR',
  'XDG_SESSION_TYPE',
  'XDG_CURRENT_DESKTOP',
  'DBUS_SESSION_BUS_ADDRESS',
  'GDK_BACKEND',
  'QT_QPA_PLATFORM',
  'ELECTRON_OZONE_PLATFORM_HINT',
];

/**
 * Read a whitelisted subset of /proc/<pid>/environ (NUL-separated). A systemd
 * user unit can start before the desktop exports DISPLAY/WAYLAND_DISPLAY into
 * the manager environment; the already-running app still carries the real
 * session env, so relaunch tries to copy it from there first.
 *
 * Caveat (verified on ZCode 4.1.2 Linux): Chromium marks the browser process
 * non-dumpable and zeroes its environ, so /proc/<pid>/environ reads as size 0
 * for a live Electron main process. This lookup therefore usually returns {}
 * and the `systemctl --user show-environment` fallback is the effective path.
 * Returns {} on any failure.
 */
export function readProcEnv(pid, keys = LINUX_SESSION_ENV_KEYS, fs = { readFileSync }) {
  let raw;
  try { raw = fs.readFileSync(`/proc/${pid}/environ`, 'utf8'); } catch { return {}; }
  const out = {};
  for (const entry of raw.split('\0')) {
    const eq = entry.indexOf('=');
    if (eq <= 0) continue;
    const key = entry.slice(0, eq);
    if (keys.includes(key)) out[key] = entry.slice(eq + 1);
  }
  return out;
}

/** Overlay recovered session vars on a base env (recovered wins; empty skipped). */
export function withSessionEnv(baseEnv, recovered) {
  const merged = { ...baseEnv };
  for (const [k, v] of Object.entries(recovered || {})) {
    if (v !== undefined && v !== '') merged[k] = v;
  }
  return merged;
}

/**
 * Parse `systemctl --user show-environment` output (KEY=VALUE lines) down to
 * the session whitelist. The systemd user manager is the one place that holds
 * the desktop-imported DISPLAY/WAYLAND_DISPLAY even when the unit itself
 * started before gnome-session exported them.
 */
export function parseEnvText(raw, keys = LINUX_SESSION_ENV_KEYS) {
  const out = {};
  for (const line of String(raw || '').split('\n')) {
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq);
    if (keys.includes(key)) out[key] = line.slice(eq + 1);
  }
  return out;
}

/** True when the env can reach a Linux graphical session. */
export function hasGraphicalSession(env) {
  return Boolean(env && (env.DISPLAY || env.WAYLAND_DISPLAY));
}
