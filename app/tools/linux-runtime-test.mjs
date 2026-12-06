#!/usr/bin/env node
// linux-runtime-test.mjs — Linux runtime support guards (pure Node + /proc on
// Linux). Pins the platform path resolver (macOS defaults must stay
// byte-identical), the boundary-safe instance-ownership rule that killed the
// old lsof substring match (sibling profiles ZCode-dev / ZCodePrismTest), the
// Linux main-process matcher, /proc/<pid>/fd ownership, and the install /
// control / uninstall script invariants (KillMode=process, terminal opt-in,
// pid-reuse guard, custom.css preservation).
// Usage: node app/tools/linux-runtime-test.mjs
import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  defaultAppPath,
  defaultSessionDir,
  defaultStateDir,
  pathWithinDir,
  pathWithinDirLoose,
  isMainAppProcess,
  procFdHoldsDir,
  linuxLaunchSpec,
  notificationCommand,
  readProcEnv,
  withSessionEnv,
  hasGraphicalSession,
  parseEnvText,
  LINUX_SESSION_ENV_KEYS,
} from '../platform.mjs';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const APP_DIR = dirname(TOOLS_DIR);
const read = (f) => readFileSync(join(APP_DIR, f), 'utf8');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}

console.log('linux-runtime guards:');

/* ---- 1. platform defaults ---------------------------------------------- */
console.log('1. platform path defaults:');
{
  ok(defaultAppPath('darwin', {}) === '/Applications/ZCode.app', 'macOS app path unchanged');
  ok(defaultAppPath('linux', {}) === '/opt/ZCode/zcode', 'Linux app path = deb/rpm install location');
  ok(defaultAppPath('linux', { ZPRISM_APP_PATH: '/opt/Alt/zcode' }) === '/opt/Alt/zcode', 'ZPRISM_APP_PATH wins on Linux');

  ok(
    defaultSessionDir('darwin', {}, '/Users/u') === '/Users/u/Library/Application Support/ZCode/session',
    'macOS session dir unchanged',
  );
  ok(defaultSessionDir('linux', {}, '/home/u') === '/home/u/.config/ZCode/session', 'Linux session dir = ~/.config/ZCode/session (verified 4.1.2 deb)');
  ok(defaultSessionDir('linux', { XDG_CONFIG_HOME: '/xdg/cfg' }, '/home/u') === '/xdg/cfg/ZCode/session', 'XDG_CONFIG_HOME honored');
  ok(
    defaultSessionDir('linux', { ZCODE_DESKTOP_SESSION_DATA_DIR: '/tmp/zs' }, '/home/u') === '/tmp/zs',
    'ZCODE_DESKTOP_SESSION_DATA_DIR honored (test isolation)',
  );
  ok(
    defaultSessionDir('linux', { ZPRISM_SESSION_DIR: '/tmp/ps', ZCODE_DESKTOP_SESSION_DATA_DIR: '/tmp/zs' }, '/home/u') === '/tmp/ps',
    'ZPRISM_SESSION_DIR beats the ZCode env',
  );

  ok(
    defaultStateDir('darwin', {}, '/Users/u') === '/Users/u/Library/Application Support/zcode-prism',
    'macOS state dir unchanged',
  );
  ok(defaultStateDir('linux', {}, '/home/u') === '/home/u/.local/state/zcode-prism', 'Linux state dir = XDG_STATE_HOME default');
  ok(defaultStateDir('linux', { XDG_STATE_HOME: '/xdg/state' }, '/home/u') === '/xdg/state/zcode-prism', 'XDG_STATE_HOME honored');
  ok(defaultStateDir('linux', { ZPRISM_STATE_DIR: '/tmp/s' }, '/home/u') === '/tmp/s', 'ZPRISM_STATE_DIR wins on Linux');
}

/* ---- 2. boundary-safe ownership ---------------------------------------- */
console.log('2. boundary-safe path containment (audit #1 regression):');
{
  const dir = '/home/u/.config/ZCode';
  ok(pathWithinDir(dir, dir) === true, 'exact dir matches');
  ok(pathWithinDir(`${dir}/session/Cookies`, dir) === true, 'descendant matches');
  ok(pathWithinDir('/home/u/.config/ZCode-dev/session/Cookies', dir) === false, 'sibling ZCode-dev does NOT match');
  ok(pathWithinDir('/home/u/.config/ZCodePrismTest/session/Cookies', dir) === false, 'sibling ZCodePrismTest does NOT match');
  ok(pathWithinDir('/home/u/.config/ZCod', dir) === false, 'bare prefix ZCod does NOT match');
  ok(pathWithinDir(`${dir}/`, `${dir}/`) === true, 'trailing slashes normalize');
  ok(pathWithinDir(`${dir}/session/DIPS (deleted)`, dir) === true, 'Linux "(deleted)" suffix tolerated');
  ok(pathWithinDir('/home/u/.config/ZCode-dev/DIPS (deleted)', dir) === false, 'sibling with "(deleted)" still rejected');
  ok(pathWithinDirLoose('/private/var/folders/x/Cookies', '/var/folders/x') === true, 'macOS /private prefix compared canonically');
  ok(pathWithinDirLoose('/private/var/folders/x-dev/Cookies', '/var/folders/x') === false, 'macOS /private sibling still rejected');
}

/* ---- 3. main-process matcher ------------------------------------------- */
console.log('3. main-process matcher:');
{
  ok(isMainAppProcess({ comm: 'ZCode', platform: 'darwin' }) === true, 'macOS main (comm=ZCode) matches');
  ok(isMainAppProcess({ comm: 'ZCode Helper (Renderer)', platform: 'darwin' }) === false, 'macOS helper does not match');
  ok(isMainAppProcess({ comm: 'ZCode', cmdline: 'ZCode\0--remote-debugging-port=0', platform: 'linux' }) === true, 'Linux main matches');
  ok(isMainAppProcess({ comm: 'zcode', cmdline: '/opt/ZCode/zcode\0--type=renderer', platform: 'linux' }) === false, 'Linux helper (lowercase comm) does not match');
  ok(isMainAppProcess({ comm: 'ZCode', cmdline: 'ZCode\0--type=gpu-process', platform: 'linux' }) === false, 'defensive --type= rejection on Linux');
}

/* ---- 4. /proc/<pid>/fd ownership --------------------------------------- */
console.log('4. /proc/<pid>/fd ownership:');
{
  const fake = (entries, realDir) => ({
    readdirSync: () => Object.keys(entries),
    readlinkSync: (p) => {
      const fd = p.split('/').pop();
      if (!(fd in entries)) throw new Error('ENOENT');
      return entries[fd];
    },
    realpathSync: () => realDir,
  });
  const dir = '/home/u/.config/ZCode';
  ok(
    procFdHoldsDir(42, dir, fake({ 1: '/usr/lib/libx.so', 2: `${dir}-dev/session/Cookies` }, dir)) === false,
    'fake fd scan rejects sibling profile',
  );
  ok(
    procFdHoldsDir(42, dir, fake({ 1: '/usr/lib/libx.so', 2: `${dir}/session/Cookies` }, dir)) === true,
    'fake fd scan accepts a file under the managed userData dir',
  );
  ok(
    procFdHoldsDir(42, '/tmp/link/ZCode', fake({ 7: '/tmp/real/ZCode/session/DIPS' }, '/tmp/real/ZCode')) === true,
    'symlinked configured dir matches via realpath',
  );

  if (process.platform === 'linux') {
    const tmp = mkdtempSync(join(tmpdir(), 'zprism-proc-'));
    const file = join(tmp, 'held.txt');
    writeFileSync(file, 'x');
    const fd = openSync(file, 'r');
    try {
      ok(procFdHoldsDir(process.pid, tmp) === true, 'real /proc/self/fd detects a held file');
      ok(procFdHoldsDir(process.pid, `${tmp}-dev`) === false, 'real /proc scan rejects a sibling prefix');
    } finally {
      closeSync(fd);
      rmSync(tmp, { recursive: true, force: true });
    }
  } else {
    console.log('  SKIP real /proc/self/fd (not Linux) — fake-fs branch above covers the rule');
  }
}

/* ---- 5. launch + notification specs ------------------------------------ */
console.log('5. launch + notification specs:');
{
  const spec = linuxLaunchSpec('/opt/ZCode/zcode', 0);
  ok(spec.command === '/opt/ZCode/zcode' && spec.args[0] === '--remote-debugging-port=0' && spec.cwd === '/opt/ZCode', 'Linux direct-spawn spec carries the loopback CDP flag');
  const notif = notificationCommand('linux', 'hi');
  ok(notif.command === 'notify-send' && notif.args[1] === 'hi', 'Linux notification uses notify-send');
  ok(notificationCommand('darwin', 'hi').command === 'osascript', 'macOS notification still uses osascript');
}

/* ---- 5b. session env recovery ------------------------------------------ */
console.log('5b. Linux session env recovery (reboot / unit env race):');
{
  const fake = (raw) => ({ readFileSync: () => raw });
  const raw = 'DISPLAY=:0\0WAYLAND_DISPLAY=wayland-0\0XAUTHORITY=/run/user/1000/.mutter-Xwaylandauth.X\0SECRET=no\0PATH=/usr/bin\0';
  const env = readProcEnv(4242, LINUX_SESSION_ENV_KEYS, fake(raw));
  ok(env.DISPLAY === ':0' && env.WAYLAND_DISPLAY === 'wayland-0', 'readProcEnv extracts session keys');
  ok(!('SECRET' in env) && !('PATH' in env), 'readProcEnv drops non-whitelisted keys');
  ok(
    Object.keys(readProcEnv(1, undefined, { readFileSync: () => { throw new Error('ENOENT'); } })).length === 0,
    'readProcEnv returns {} when /proc entry is unreadable',
  );
  let defaultFs;
  try { defaultFs = readProcEnv(999999999); } catch { defaultFs = 'threw'; }
  ok(
    defaultFs && typeof defaultFs === 'object' && Object.keys(defaultFs).length === 0,
    'readProcEnv default fs returns {} for a missing pid (no ReferenceError)',
  );
  const merged = withSessionEnv({ PATH: '/usr/bin', DISPLAY: ':9' }, { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0', XAUTHORITY: '' });
  ok(merged.DISPLAY === ':0', 'recovered env overrides a stale DISPLAY');
  ok(merged.WAYLAND_DISPLAY === 'wayland-0' && merged.PATH === '/usr/bin', 'merge keeps base keys and adds recovered ones');
  ok(!('XAUTHORITY' in merged), 'empty recovered values are skipped');
  ok(
    hasGraphicalSession({ DISPLAY: ':0' }) === true && hasGraphicalSession({ WAYLAND_DISPLAY: 'wayland-0' }) === true,
    'hasGraphicalSession accepts X11 or Wayland',
  );
  ok(hasGraphicalSession({ XDG_RUNTIME_DIR: '/run/user/1000' }) === false, 'runtime dir alone is not a graphical session');
  const mgr = parseEnvText('DISPLAY=:0\nWAYLAND_DISPLAY=wayland-0\nXAUTHORITY=/run/user/1000/auth\nPATH=/usr/bin\nLANG=C\n');
  ok(mgr.DISPLAY === ':0' && mgr.WAYLAND_DISPLAY === 'wayland-0' && mgr.XAUTHORITY === '/run/user/1000/auth', 'parseEnvText extracts manager session keys');
  ok(!('PATH' in mgr) && !('LANG' in mgr), 'parseEnvText drops non-session keys');
  ok(Object.keys(parseEnvText('')).length === 0, 'parseEnvText handles empty output');
  const appEnv = { DISPLAY: ':1' };
  const mergedWithManager = { ...mgr, ...appEnv };
  ok(mergedWithManager.DISPLAY === ':1' && mergedWithManager.WAYLAND_DISPLAY === 'wayland-0', 'app env wins over manager env on key conflicts');
  if (process.platform === 'linux') {
    const live = readProcEnv(process.pid);
    ok(typeof live === 'object' && !Array.isArray(live), 'real /proc/self/environ is readable on Linux');
  } else {
    console.log('  SKIP real /proc/self/environ (not Linux) — fake-fs branch above covers the parser');
  }
}

/* ---- 6. Linux control scripts ------------------------------------------ */
console.log('6. Linux control scripts:');
{
  // This suite is registered as platform:'all' so it also runs in Windows CI.
  // bash/sh and the POSIX exec bit do not exist there; the scripts' CONTENT
  // invariants below still matter on every host (they are what a Linux user
  // will run), so only the interpreter-dependent probes are gated.
  const canRunPosix = process.platform !== 'win32';
  const bashScripts = ['install-linux.sh', 'prismctl-linux', 'uninstall-linux.sh'];
  for (const f of bashScripts) {
    const r = spawnSync('bash', ['-n', join(APP_DIR, f)], { encoding: 'utf8' });
    if (canRunPosix) {
      ok(r.status === 0, `bash -n ${f}`, r.stderr);
      let mode = 0;
      try { mode = statSync(join(APP_DIR, f)).mode; } catch {}
      ok((mode & 0o111) !== 0, `${f} is executable`);
    } else {
      console.log(`  SKIP bash -n ${f} (no bash on Windows) — control-script invariants below still run`);
    }
  }
  const shRes = spawnSync('sh', ['-n', join(APP_DIR, 'daemon-linux.sh')], { encoding: 'utf8' });
  if (canRunPosix) ok(shRes.status === 0, 'sh -n daemon-linux.sh', shRes.stderr);
  else console.log('  SKIP sh -n daemon-linux.sh (no POSIX sh on Windows)');

  const inst = read('install-linux.sh');
  ok(inst.includes('KillMode=process'), 'systemd unit keeps the spawned ZCode out of control-group kill');
  ok(inst.includes('Restart=on-failure'), 'systemd unit restarts a crashed daemon');
  ok(inst.includes('systemctl --user'), 'systemd user-unit install path present');
  ok(inst.includes('X-GNOME-Autostart-enabled=true'), 'XDG autostart fallback present');
  ok(inst.includes('daemon-linux.sh'), 'both modes share the single daemon runner');
  ok(inst.includes('paused=true'), 'install starts paused (no app touch before opt-in)');

  const ctl = read('prismctl-linux');
  ok(ctl.includes('d.optIn = true'), 'resume records the terminal opt-in');
  ok(ctl.includes('ZPRISM_ASSUME_YES'), 'non-interactive consent needs an explicit env');
  ok(ctl.includes("grep -q 'daemon.mjs'"), 'pid-reuse guard checks the live cmdline');
  ok(ctl.includes('systemctl --user restart'), 'systemd restart path present');

  const un = read('uninstall-linux.sh');
  ok(un.includes('--purge') && un.includes('custom.css'), 'uninstall preserves custom.css unless --purge');
  ok(un.includes('disable --now'), 'uninstall stops the systemd unit');
  ok(un.includes('daemon-linux.sh'), 'uninstall only removes a managed autostart entry');

  const runner = read('daemon-linux.sh');
  ok(runner.includes('daemon.log'), 'runner logs to the state dir (prismctl logs works in both modes)');
}

/* ---- 7. daemon wiring guards ------------------------------------------- */
console.log('7. daemon wiring guards:');
{
  const daemon = read('daemon.mjs');
  ok(daemon.includes("from './platform.mjs'"), 'daemon imports the platform module');
  ok(daemon.includes('defaultAppPath()') && daemon.includes('defaultSessionDir()') && daemon.includes('defaultStateDir()'), 'CFG defaults come from platform.mjs');
  ok(daemon.includes('procFdHoldsDir(pid, userDataDir)'), 'Linux ownership uses /proc fd scan');
  ok(daemon.includes('pathWithinDirLoose(line.slice(1), dir)'), 'macOS lsof ownership is boundary-safe');
  ok(!/l\.includes\(userDataDir\)/.test(daemon), 'old lsof substring match is gone (audit #1)');
  ok(daemon.includes('linuxLaunchSpec(CFG.appPath)'), 'Linux relaunch uses the direct-spawn spec');
  ok(daemon.includes('linuxConfirmDialog'), 'Linux has a native confirm-dialog path');
  ok(daemon.includes('DAEMON_PID_FILE'), 'daemon publishes its pid for the Linux control script');
  ok(daemon.includes('readProcEnv(app.pid)'), 'relaunch recovers the live session env from the running app');
  ok(daemon.includes("'show-environment'") && daemon.includes('parseEnvText(stdout)'), 'relaunch falls back to the systemd user-manager env');
  ok(daemon.includes('{ ...mgrEnv, ...sessionEnv }'), 'app env wins over manager env when both are present');
  ok(daemon.includes('withSessionEnv(process.env, sessionEnv)'), 'Linux spawn merges the recovered session env');
  const abortLogAt = daemon.indexOf('relaunch abort: no DISPLAY/WAYLAND_DISPLAY');
  const abortReturnAt = daemon.indexOf('return false;', abortLogAt);
  const termKillAt = daemon.indexOf("process.kill(app.pid, 'SIGTERM')");
  ok(
    daemon.includes('hasGraphicalSession(') && abortLogAt !== -1 && abortReturnAt !== -1 && abortReturnAt < termKillAt,
    'display-less relaunch is refused before TERM',
  );
  ok(daemon.includes('launchManagedApp(sessionEnv)'), 'relaunch passes the recovered env to the spawn');
  const relaunch = daemon.slice(daemon.indexOf('async function relaunchWithCdp'), daemon.indexOf('async function launchManagedApp'));
  const envReadAt = relaunch.indexOf('readProcEnv(app.pid)');
  const termAt = relaunch.indexOf("process.kill(app.pid, 'SIGTERM')");
  ok(envReadAt !== -1 && termAt !== -1 && envReadAt < termAt, 'session env is read BEFORE the app is TERM-ed');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
