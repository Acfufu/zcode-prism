// platform.mjs — OS-specific facts for the zcode-prism daemon.
//
// macOS (primary): /Applications/ZCode.app + launchd agent + lsof instance
// ownership. Linux (Beta): /opt/ZCode/zcode (deb/rpm) + XDG paths + /proc fd
// ownership. Everything here is pure Node standard library and injectable so
// the offline suite can pin both platform branches without a live app.
import { readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** Default ZCode executable/bundle path when ZPRISM_APP_PATH is unset. */
export function defaultAppPath(platform = process.platform, env = process.env) {
  if (env.ZPRISM_APP_PATH) return env.ZPRISM_APP_PATH;
  return platform === 'linux' ? '/opt/ZCode/zcode' : '/Applications/ZCode.app';
}

/**
 * ZCode session-data directory (where Electron writes DevToolsActivePort).
 * Resolution order: ZPRISM_SESSION_DIR → ZCODE_DESKTOP_SESSION_DATA_DIR →
 * platform default. macOS: ~/Library/Application Support/ZCode/session;
 * Linux: ${XDG_CONFIG_HOME:-~/.config}/ZCode/session (verified on 4.1.2 deb).
 */
export function defaultSessionDir(platform = process.platform, env = process.env, home = homedir()) {
  if (env.ZPRISM_SESSION_DIR) return env.ZPRISM_SESSION_DIR;
  if (env.ZCODE_DESKTOP_SESSION_DATA_DIR) return env.ZCODE_DESKTOP_SESSION_DATA_DIR;
  if (platform === 'linux') {
    const configHome = env.XDG_CONFIG_HOME || join(home, '.config');
    return join(configHome, 'ZCode', 'session');
  }
  return join(home, 'Library', 'Application Support', 'ZCode', 'session');
}

/** Runtime state (state.json/cooldown/custom.css/daemon.pid) directory. */
export function defaultStateDir(platform = process.platform, env = process.env, home = homedir()) {
  if (env.ZPRISM_STATE_DIR) return env.ZPRISM_STATE_DIR;
  if (platform === 'linux') {
    const stateHome = env.XDG_STATE_HOME || join(home, '.local', 'state');
    return join(stateHome, 'zcode-prism');
  }
  return join(home, 'Library', 'Application Support', 'zcode-prism');
}

/** True when `target` is exactly `dir` or lives underneath it (boundary-safe). */
export function pathWithinDir(target, dir) {
  if (typeof target !== 'string' || typeof dir !== 'string' || !target || !dir) return false;
  const t = target.endsWith(' (deleted)') ? target.slice(0, -' (deleted)'.length) : target;
  const d = dir.length > 1 ? dir.replace(/\/+$/, '') : dir;
  if (d === '/') return t.startsWith('/');
  return t === d || t.startsWith(`${d}/`);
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
 * on both macOS and Linux 4.1.2 (helpers are "ZCode Helper (…)" / "zcode").
 * On Linux, additionally reject any cmdline carrying Chromium's --type=
 * (defense in depth; a helper must never be mistaken for the managed app).
 */
export function isMainAppProcess({ comm, cmdline = '', platform = process.platform } = {}) {
  if (comm !== 'ZCode') return false;
  if (platform === 'linux') return !/(^|\0)--type=/.test(cmdline);
  return true;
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

/** Direct-spawn spec for the Linux app (deb/rpm installs /opt/ZCode/zcode). */
export function linuxLaunchSpec(appPath, port = 0) {
  return {
    command: appPath,
    args: [`--remote-debugging-port=${port}`],
    cwd: dirname(appPath),
  };
}

/** Best-effort desktop notification command (never fatal). */
export function notificationCommand(platform, msg) {
  if (platform === 'linux') return { command: 'notify-send', args: ['ZCode Prism', msg] };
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
