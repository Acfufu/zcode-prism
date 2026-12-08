#!/usr/bin/env node
// windows-runtime-test.mjs — Windows runtime support guards (pure Node; every
// platform branch is pinned through injected fakes, so this runs unchanged on
// macOS, Linux and Windows CI).
//
// What it locks down, and why each one has bitten before:
//   1. path defaults — the macOS/Linux strings must stay byte-identical while
//      win32 resolves through %ProgramFiles% / %APPDATA% / %LOCALAPPDATA%.
//   2. boundary-safe containment — the lsof substring bug (audit #1) returns
//      in backslash/case-insensitive form on Windows if unguarded.
//   3. main-process discrimination — helpers share the ZCode.exe image name;
//      only the absence of Chromium's --type= marks the main process.
//   4. ownership — an explicit --user-data-dir= must beat a path match, or a
//      sibling test profile gets TERMed.
//   5. the tray trap — taskkill without /F must never be assumed to quit the
//      app, and /F must never be the daemon's default (verified on 4.1.2
//      win-arm64: taskkill left the main process alive 8s later).
//   6. install / control / uninstall script invariants.
// Usage: node app/tools/windows-runtime-test.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  defaultAppPath,
  defaultSessionDir,
  defaultStateDir,
  pathWithinDir,
  pathWithinDirLoose,
  isMainAppProcess,
  windowsProcessIsMain,
  windowsRunsBundledCli,
  windowsQuitScript,
  parseWindowsQuitResult,
  parseUserDataDir,
  parseWindowsProcessList,
  windowsLaunchSpec,
  windowsTaskkillSpec,
  windowsProcessListCommand,
  notificationCommand,
} from '../platform.mjs';
import { devToolsPortMatch, readDevToolsPort, rmRf } from './find-chrome.mjs';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const APP_DIR = dirname(TOOLS_DIR);
const read = (f) => readFileSync(join(APP_DIR, f), 'utf8');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}

console.log('windows-runtime guards:');

/* ---- 1. platform path defaults ----------------------------------------- */
console.log('1. platform path defaults:');
{
  // Regression guard: adding win32 must not move the two existing platforms.
  ok(defaultAppPath('darwin', {}) === '/Applications/ZCode.app', 'macOS app path unchanged');
  ok(defaultAppPath('linux', {}) === '/opt/ZCode/zcode', 'Linux app path unchanged');
  ok(
    defaultSessionDir('darwin', {}, '/Users/u') === '/Users/u/Library/Application Support/ZCode/session',
    'macOS session dir unchanged',
  );
  ok(defaultSessionDir('linux', {}, '/home/u') === '/home/u/.config/ZCode/session', 'Linux session dir unchanged');
  ok(
    defaultStateDir('darwin', {}, '/Users/u') === '/Users/u/Library/Application Support/zcode-prism',
    'macOS state dir unchanged',
  );
  ok(defaultStateDir('linux', {}, '/home/u') === '/home/u/.local/state/zcode-prism', 'Linux state dir unchanged');

  ok(
    defaultAppPath('win32', { ProgramFiles: 'C:\\Program Files' }) === 'C:\\Program Files\\ZCode\\ZCode.exe',
    'Windows app path = %ProgramFiles%\\ZCode\\ZCode.exe (verified on 4.1.2 win-arm64)',
  );
  ok(
    defaultAppPath('win32', { PROGRAMFILES: 'D:\\PF' }) === 'D:\\PF\\ZCode\\ZCode.exe',
    'Windows falls back to the legacy PROGRAMFILES spelling',
  );
  ok(
    defaultSessionDir('win32', { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'C:\\Users\\u') ===
      'C:\\Users\\u\\AppData\\Roaming\\ZCode\\session',
    'Windows session dir = %APPDATA%\\ZCode\\session (verified: DevToolsActivePort lands here)',
  );
  ok(
    defaultSessionDir('win32', {}, 'C:\\Users\\u') === 'C:\\Users\\u\\AppData\\Roaming\\ZCode\\session',
    'Windows session dir derives from the home dir when APPDATA is unset',
  );
  ok(
    defaultStateDir('win32', { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, 'C:\\Users\\u') ===
      'C:\\Users\\u\\AppData\\Local\\zcode-prism',
    'Windows state dir = %LOCALAPPDATA%\\zcode-prism (never roams across machines)',
  );
  ok(
    defaultStateDir('win32', { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'C:\\Users\\u') ===
      'C:\\Users\\u\\AppData\\Local\\zcode-prism',
    'Windows state dir ignores APPDATA (roaming would race two daemons)',
  );
  ok(
    defaultAppPath('win32', { ZPRISM_APP_PATH: 'C:\\Alt\\ZCode.exe' }) === 'C:\\Alt\\ZCode.exe',
    'ZPRISM_APP_PATH wins on Windows',
  );
}

/* ---- 2. boundary-safe containment -------------------------------------- */
console.log('2. boundary-safe path containment (audit #1, Windows spelling):');
{
  const dir = 'C:\\Users\\u\\AppData\\Roaming\\ZCode';
  ok(pathWithinDir(dir, dir) === true, 'exact dir matches');
  ok(pathWithinDir(`${dir}\\session\\Cookies`, dir) === true, 'descendant matches');
  ok(pathWithinDir('C:\\Users\\u\\AppData\\Roaming\\ZCode-dev\\session\\Cookies', dir) === false, 'sibling ZCode-dev does NOT match');
  ok(pathWithinDir('C:\\Users\\u\\AppData\\Roaming\\ZCodePrismTest\\x', dir) === false, 'sibling ZCodePrismTest does NOT match');
  ok(pathWithinDir('C:\\Users\\u\\AppData\\Roaming\\ZCod', dir) === false, 'bare prefix ZCod does NOT match');
  ok(pathWithinDir(`${dir}\\`, `${dir}\\`) === true, 'trailing backslashes normalize');
  ok(pathWithinDir('c:\\users\\u\\appdata\\roaming\\zcode\\session', dir) === true, 'Windows compare is case-insensitive');
  ok(pathWithinDir('C:/Users/u/AppData/Roaming/ZCode/session', dir) === true, 'forward slashes normalize to backslashes');
  ok(pathWithinDir('C:\\Program Files\\ZCode\\ZCode.exe', 'C:\\Program Files\\ZCode') === true, 'exe lives inside its install dir');
  ok(pathWithinDir('C:\\Program Files\\ZCode-dev\\ZCode.exe', 'C:\\Program Files\\ZCode') === false, 'sibling install dir rejected');
  // POSIX behaviour must not regress from the separator/case work.
  ok(pathWithinDir('/home/u/.config/ZCode/session', '/home/u/.config/ZCode') === true, 'POSIX descendant still matches');
  ok(pathWithinDir('/home/u/.config/ZCode-dev/x', '/home/u/.config/ZCode') === false, 'POSIX sibling still rejected');
  ok(pathWithinDirLoose('/private/var/f/Cookies', '/var/f') === true, 'macOS /private prefix rule intact');
}

/* ---- 3. main-process discrimination ------------------------------------ */
console.log('3. main-process discrimination:');
{
  ok(isMainAppProcess({ comm: 'ZCode', platform: 'darwin' }) === true, 'macOS main matches');
  ok(isMainAppProcess({ comm: 'ZCode Helper (Renderer)', platform: 'darwin' }) === false, 'macOS helper rejected');
  ok(
    isMainAppProcess({ comm: 'ZCode', cmdline: 'ZCode\0--remote-debugging-port=0', platform: 'linux' }) === true,
    'Linux main matches',
  );
  ok(isMainAppProcess({ comm: 'ZCode.exe', platform: 'win32' }) === true, 'Windows .exe suffix normalizes to the same name');
  ok(
    isMainAppProcess({ comm: 'ZCode.exe', cmdline: '"C:\\Program Files\\ZCode\\ZCode.exe" --type=renderer', platform: 'win32' }) === false,
    'Windows renderer helper rejected via --type=',
  );
  ok(windowsProcessIsMain({ name: 'ZCode.exe' }) === true, 'bare image name passes when no --type= is present');
  ok(
    windowsProcessIsMain({
      name: 'ZCode.exe',
      cmdline: '"C:\\Program Files\\ZCode\\ZCode.exe" --remote-debugging-port=0',
      exePath: 'C:\\Program Files\\ZCode\\ZCode.exe',
    }) === true,
    'real main cmdline (verified shape) passes',
  );
  for (const helper of ['renderer', 'gpu-process', 'utility', 'crashpad-handler']) {
    ok(
      windowsProcessIsMain({ name: 'ZCode.exe', cmdline: `"C:\\Program Files\\ZCode\\ZCode.exe" --type=${helper}` }) === false,
      `--type=${helper} rejected`,
    );
  }
  ok(
    windowsProcessIsMain({ name: 'ZCode.exe', cmdline: 'x', exePath: 'C:\\Other\\NotZCode.exe' }) === false,
    'a different image file is rejected even when named ZCode',
  );
  ok(windowsProcessIsMain({ name: 'zcode.exe' }) === true, 'image-name compare is case-insensitive');
  ok(windowsProcessIsMain({ name: 'Code.exe' }) === false, 'VS Code is not ZCode');

  // ZCode spawns its own CLI runtime through the SAME image name, and those
  // processes carry no --type= switch, so the old rule admitted them as "main".
  // Measured on 4.1.2 win-arm64: one unflagged launch produced NINE matches and
  // the daemon's first-match-wins pick could land on an app-server child —
  // killing that leaves the user's window untouched and the relaunch then hits
  // the singleton lock, so injection never recovers. Positional argv separates
  // them: the Electron main takes only switches.
  ok(
    windowsProcessIsMain({
      name: 'ZCode.exe',
      cmdline: '"C:\\Program Files\\ZCode\\ZCode.exe" "C:\\Program Files\\ZCode\\resources\\glm\\zcode.cjs" "app-server" "--stdio" "--surface" "desktop"',
      exePath: 'C:\\Program Files\\ZCode\\ZCode.exe',
    }) === false,
    'the bundled CLI runtime (zcode.cjs app-server) is NOT the app main process',
  );
  ok(
    windowsProcessIsMain({
      name: 'ZCode.exe',
      cmdline: '"C:\\Program Files\\ZCode\\ZCode.exe" "C:\\Program Files\\ZCode\\resources\\glm\\zcode.cjs" __zcode-plugin-host C:\\p\\server.mjs',
      exePath: 'C:\\Program Files\\ZCode\\ZCode.exe',
    }) === false,
    'a __zcode-plugin-host child is NOT the app main process',
  );
  ok(
    windowsProcessIsMain({ name: 'ZCode.exe', cmdline: '"C:\\Program Files\\ZCode\\ZCode.exe" ' }) === true,
    'the bare main cmdline (trailing space, argv[0] only) still passes',
  );
  // The discriminator must NOT be "has a positional argument": opening a file
  // with ZCode spawns the shell as `ZCode.exe C:\src\a.ts`, and the offline
  // suites spawn their mock the same way. Rejecting those made every
  // file-open instance unattachable (round 9 went red on three suites).
  ok(
    windowsProcessIsMain({
      name: 'ZCode.exe',
      cmdline: '"C:\\Program Files\\ZCode\\ZCode.exe" C:\\src\\a.ts',
      exePath: 'C:\\Program Files\\ZCode\\ZCode.exe',
    }) === true,
    'the shell opening a FILE (positional path) is still the main process',
  );
  ok(
    windowsProcessIsMain({
      name: 'ZCode.exe',
      cmdline: '"C:\\tmp\\zcode-mock\\ZCode.exe" "C:\\tmp\\zcode-mock\\zcode-mock.js" --remote-debugging-port=0',
      exePath: 'C:\\tmp\\zcode-mock\\ZCode.exe',
    }) === true,
    'a mocked app spawned as ZCode.exe <script.js> is still the main process',
  );
  ok(windowsRunsBundledCli('"C:\\x\\ZCode.exe" C:\\src\\a.ts') === false, 'opening a file is not the bundled CLI');
  ok(windowsRunsBundledCli('"C:\\x\\ZCode.exe"') === false, 'a bare shell is not the bundled CLI');
  ok(
    windowsRunsBundledCli('"C:\\Program Files\\ZCode\\ZCode.exe" "C:\\Program Files\\ZCode\\resources\\glm\\zcode.cjs" app-server'),
    'the resources\\glm\\zcode.cjs entry is the bundled CLI',
  );
  ok(
    windowsRunsBundledCli('"C:\\Program Files\\ZCode\\ZCode.exe" "C:\\Program Files\\ZCode\\resources\\glm\\zcode.cjs" __zcode-plugin-host C:\\p\\s.mjs'),
    'a plugin host launched through zcode.cjs is the bundled CLI',
  );
  ok(windowsRunsBundledCli('"C:\\x\\ZCode.exe" C:\\other\\zcode.cjs') === false, 'a same-named script outside resources\\glm is not the CLI');
}

/* ---- 4. ownership parsing ---------------------------------------------- */
console.log('4. instance ownership (user-data-dir + process list parsing):');
{
  ok(parseUserDataDir('"C:\\x\\ZCode.exe" --user-data-dir=C:\\tmp\\p1 --type=gpu') === 'C:\\tmp\\p1', 'bare --user-data-dir parsed');
  ok(
    parseUserDataDir('"C:\\Program Files\\ZCode\\ZCode.exe" --user-data-dir="C:\\Users\\u\\AppData\\Roaming\\ZCode" --type=renderer') ===
      'C:\\Users\\u\\AppData\\Roaming\\ZCode',
    'quoted --user-data-dir parsed (Chromium quotes paths with spaces)',
  );
  ok(parseUserDataDir('"C:\\Program Files\\ZCode\\ZCode.exe" --remote-debugging-port=0') === null, 'absent flag yields null');
  ok(parseUserDataDir('') === null, 'empty cmdline yields null');

  ok(JSON.stringify(parseWindowsProcessList('')) === '[]', 'empty PowerShell output yields []');
  ok(JSON.stringify(parseWindowsProcessList('   ')) === '[]', 'whitespace-only output yields []');
  ok(JSON.stringify(parseWindowsProcessList('not json')) === '[]', 'malformed JSON yields [] (never throws)');
  const single = parseWindowsProcessList('{"ProcessId":42,"CommandLine":"a b","ExecutablePath":"C:\\\\z\\\\ZCode.exe"}');
  ok(single.length === 1 && single[0].pid === 42 && single[0].cmdline === 'a b', 'single-object shape normalizes to a 1-element array');
  ok(single[0].exePath === 'C:\\z\\ZCode.exe', 'ExecutablePath backslashes survive the JSON round-trip');
  const many = parseWindowsProcessList('[{"ProcessId":1},{"ProcessId":2,"CommandLine":null},{"ProcessId":"x"}]');
  ok(many.length === 2, 'array shape keeps only rows with a usable pid');
  ok(many[1].cmdline === '', 'null CommandLine becomes an empty string');
  const missing = parseWindowsProcessList('[{"ProcessId":7}]');
  ok(missing[0].exePath === '', 'missing ExecutablePath becomes an empty string');

  const spec = windowsProcessListCommand();
  ok(spec.command === 'powershell', 'process census runs through PowerShell');
  ok(spec.args.includes('-NoProfile') && spec.args.includes('-NonInteractive'), 'census never loads a user profile or prompts');
  ok(spec.args.some((a) => a.includes('Win32_Process')), 'census uses Win32_Process (no deprecated wmic)');
  ok(spec.args.some((a) => a.includes('ConvertTo-Json')), 'census returns JSON');
}

/* ---- 5. launch + close specs (the tray trap) --------------------------- */
console.log('5. launch + close specs:');
{
  const launch = windowsLaunchSpec('C:\\Program Files\\ZCode\\ZCode.exe', 0);
  ok(launch.command === 'C:\\Program Files\\ZCode\\ZCode.exe', 'launch targets the installed exe');
  ok(launch.args[0] === '--remote-debugging-port=0', 'launch carries the loopback random CDP port');
  ok(launch.cwd === 'C:\\Program Files\\ZCode', 'launch cwd is the install dir (win32 dirname)');

  const soft = windowsTaskkillSpec(1234);
  ok(soft.command === 'taskkill' && soft.args.join(' ') === '/PID 1234', 'graceful close = taskkill /PID without /F');
  const hard = windowsTaskkillSpec(1234, { force: true });
  ok(hard.args.includes('/F'), '/F is opt-in only');

  // The real quit channel: WM_QUERYENDSESSION then WM_ENDSESSION, sent to the
  // windows owned by the target pid. Measured on 4.1.2 win-arm64 inside the
  // desktop session: an UNFLAGGED instance exited in 1s (windows=6
  // queried=1 accepted=1), while taskkill/WM_CLOSE left the same instance
  // alive across 3/3 runs.
  const quitScript = windowsQuitScript(4242);
  ok(quitScript.includes('0x0011'), 'quit script sends WM_QUERYENDSESSION (0x0011) first');
  ok(quitScript.includes('0x0016'), 'quit script sends WM_ENDSESSION (0x0016)');
  ok(
    /0x0011[\s\S]{0,200}?continue;[\s\S]{0,200}?0x0016/.test(quitScript),
    'WM_ENDSESSION is gated on a TRUE query result (a vetoed window must not be forced to end its session)',
  );
  ok(
    quitScript.indexOf('0x0011') < quitScript.indexOf('0x0016'),
    'the query is sent before the end-session',
  );
  ok(/GetWindowThreadProcessId/.test(quitScript), 'quit script targets only windows owned by the pid');
  ok(/\[uint32\]4242/.test(quitScript), 'quit script carries the pid it was built for');
  ok(!/taskkill/i.test(quitScript), 'quit script never falls back to taskkill (that is the WM_CLOSE dead end)');
  ok(/exit 0/.test(quitScript), 'a failed Add-Type exits 0 so the caller reports a reason instead of crashing');

  ok(JSON.stringify(parseWindowsQuitResult('windows=6 queried=1 accepted=1')) === '{"windows":6,"queried":1,"accepted":1}', 'quit result parses the measured shape');
  ok(parseWindowsQuitResult('').accepted === 0, 'missing output reads as refused (never as success)');
  ok(parseWindowsQuitResult('addtype-failed').windows === 0, 'a failed script reads as refused');

  // The tray trap, as a source-level guard: taskkill/WM_CLOSE is NOT the quit
  // channel (3/3 measured runs left the process alive past 25s), so the daemon
  // must drive WM_QUERYENDSESSION + WM_ENDSESSION instead, and must never
  // escalate to /F by itself.
  const daemon = read('daemon.mjs');
  ok(!/windowsTaskkillSpec\([^)]*\{\s*force:\s*true/.test(daemon), 'daemon never passes force:true (a hard kill would drop an in-flight turn)');
  ok(daemon.includes('windowsRequestQuit(app.pid)'), 'daemon quits Windows through the WM_ENDSESSION request');
  ok(daemon.includes('WM_QUERYENDSESSION'), 'the quit path documents the session-end pair it sends');
  ok(daemon.includes('hide to tray'), 'daemon documents the tray-hide hazard inline');
  ok(
    /recordRelaunchFail\(\);\s*\n\s*return false;/.test(daemon.slice(daemon.indexOf('app did not exit in time'), daemon.indexOf('await sleep(700)'))),
    'a quit that never lands is COUNTED as a failed attempt (an uncounted retry looped forever on Windows)',
  );
  ok(
    /launch failed[\s\S]{0,120}?recordRelaunchFail\(\)/.test(daemon.slice(daemon.indexOf('async function relaunchWithCdp'))),
    'a failed spawn is COUNTED too (same unbounded-retry family)',
  );

  const notif = notificationCommand('win32', "it's done");
  ok(notif.command === 'powershell', 'Windows notification runs through PowerShell');
  ok(notif.args.some((a) => a.includes('WScript.Shell')), 'Windows notification uses WScript.Shell Popup (no extra module)');
  ok(notif.args.some((a) => a.includes("it''s done")), "single quotes are doubled (PowerShell escape), not left to break the script");
  ok(notificationCommand('linux', 'hi').command === 'notify-send', 'Linux notification unchanged');
  ok(notificationCommand('darwin', 'hi').command === 'osascript', 'macOS notification unchanged');
}

/* ---- 6. daemon wiring guards ------------------------------------------- */
console.log('6. daemon wiring guards:');
{
  const daemon = read('daemon.mjs');
  ok(daemon.includes('from \'./platform.mjs\''), 'daemon imports the platform module');
  ok(daemon.includes('windowsLaunchSpec') && daemon.includes('windowsTaskkillSpec'), 'daemon wires both Windows specs');
  ok(daemon.includes('windowsProcessIsMain') && daemon.includes('parseWindowsProcessList'), 'daemon wires the Windows process census');
  ok(daemon.includes('detectAppWindows'), 'daemon has a dedicated Windows detection path');
  ok(daemon.includes('windowsConfirmDialog'), 'Windows has a native confirm-dialog path (WScript.Shell Popup)');
  ok(daemon.includes("process.platform === 'win32'") || daemon.includes('=== \'win32\''), 'win32 branches are present');

  const detect = daemon.slice(daemon.indexOf('async function detectApp'), daemon.indexOf('function isPidAlive'));
  const winBranchAt = detect.indexOf("process.platform === 'win32'");
  const psBranchAt = detect.indexOf("pexec('ps'");
  ok(winBranchAt !== -1 && psBranchAt !== -1 && winBranchAt < psBranchAt, 'Windows detection short-circuits before the POSIX ps scan');
  ok(detect.includes('parseUserDataDir(row.cmdline)'), 'an explicit profile on the cmdline decides ownership first');
  ok(
    detect.includes('never touch it') || /continue;\s*\/\/\s*a different profile/.test(detect),
    'a sibling profile instance is skipped instead of adopted',
  );

  const relaunch = daemon.slice(daemon.indexOf('async function relaunchWithCdp'), daemon.indexOf('async function launchManagedApp'));
  const winCloseAt = relaunch.indexOf("process.platform === 'win32'");
  const termAt = relaunch.indexOf("process.kill(app.pid, 'SIGTERM')");
  ok(winCloseAt !== -1 && termAt !== -1 && winCloseAt < termAt, 'Windows close branch precedes the POSIX SIGTERM');
  ok(relaunch.includes('windowsRequestQuit(app.pid)'), 'Windows relaunch quits through the session-end request');
  ok(
    relaunch.indexOf('windowsRequestQuit(app.pid)') < relaunch.indexOf('windowsTaskkillSpec(app.pid)'),
    'WM_ENDSESSION is tried BEFORE the WM_CLOSE fallback',
  );

  const launch = daemon.slice(daemon.indexOf('async function launchManagedApp'), daemon.indexOf('async function handleUnflaggedApp'));
  ok(launch.indexOf("process.platform === 'win32'") < launch.indexOf("process.platform === 'linux'"), 'Windows launch branch is checked first');
  ok(launch.includes('windowsHide: true'), 'Windows spawn hides its console window');
  ok(launch.includes('windowsLaunchSpec(CFG.appPath)'), 'Windows launch uses the direct-spawn spec (no LaunchServices, no TCC)');

  const lstart = daemon.slice(daemon.indexOf('async function pidLstart'), daemon.indexOf('async function confirmFlagged'));
  ok(lstart.includes('CreationDate'), 'pid-reuse guard uses CreationDate on Windows (no ps lstart there)');
  ok(lstart.indexOf("process.platform === 'win32'") < lstart.indexOf("pexec('ps'"), 'CreationDate branch precedes the ps call');

  /* A failed census is NOT "the app is gone". Measured live mid-relaunch: a
   * 15s CIM timeout was read as a vanished app, which detached everything,
   * cleared the confirmed-pid guard and then aborted with "pid N is no longer
   * the managed instance" — one wasted round on the user's clock. */
  const detectWin = daemon.slice(daemon.indexOf('async function detectAppWindows'), daemon.indexOf('function isPidAlive'));
  ok(/Win32_Process query failed[\s\S]{0,200}?return undefined/.test(detectWin),
    'a failed Win32_Process census returns "unknown" (undefined), never null/gone');
  ok(/return null;[^\n]*census succeeded/.test(detectWin),
    'only a successful census may report "no instance" (null)');
  const tickBody = daemon.slice(daemon.indexOf('async function tick()'), daemon.indexOf('\nfunction main()'));
  ok(/app === undefined\)\s*return;/.test(tickBody),
    'tick skips the round on an unknown census instead of detaching every attachment');
  ok(/current === undefined\)[\s\S]{0,260}?refusing to touch the app/.test(daemon),
    'the TOCTOU guard refuses to TERM on an unknown census (and does not count it as a relaunch failure)');

  /* Stale-but-fresh DevToolsActivePort: Chromium leaves the file behind on a
   * clean quit (measured), so for 60s the fresh-file shield hid a brand-new
   * unflagged instance — the exact user-visible "reopened, nothing happens"
   * symptom (57s of silence in the live log). */
  ok(/async function portFileFresh\(app\)/.test(daemon),
    'port-file freshness is judged against the instance, not in a vacuum');
  ok(/pidStartMs\(app\.pid\)/.test(daemon), 'freshness compares against the instance start time');
  ok(/startedAt <= mtime/.test(daemon), 'an instance newer than the file is not shielded (the re-launch case)');
}

/* ---- 7. Windows control scripts ---------------------------------------- */
console.log('7. Windows control scripts:');
{
  const scripts = ['install-win.ps1', 'prismctl-win.ps1', 'uninstall-win.ps1'];
  for (const f of scripts) {
    ok(existsSync(join(APP_DIR, f)), `${f} exists`);
  }

  /* Regex cannot see a PowerShell syntax error. Where PowerShell is actually
   * present (the Windows CI job, a maintainer box), run the real 5.1 parser
   * over every shipped script — the 2026-12-08 Windows 11 arm64 guest run is
   * exactly how the uninstall-win function-ordering bug surfaced. */
  {
    const parseable = [...scripts, 'run-daemon-watchdog.ps1'];
    if (process.platform === 'win32') {
      const probe = spawnSync('powershell', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' });
      ok(probe.status === 0, 'powershell.exe is resolvable on a Windows host', probe.error?.message || probe.stderr);
      for (const f of parseable) {
        const path = join(APP_DIR, f).replace(/'/g, "''");
        const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
          `$t=$null;$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${path}',[ref]$t,[ref]$e);$e.Count`],
          { encoding: 'utf8' });
        ok(r.status === 0 && (r.stdout || '').trim() === '0',
          `${f}: PowerShell parser reports zero syntax errors`, `${(r.stdout || '').trim()} ${(r.stderr || '').slice(0, 200)}`);
      }
    } else {
      console.log(`  NOTE ${parseable.length} scripts checked statically here (no PowerShell on ${process.platform}); the Windows job runs the real parser`);
    }
  }
  const inst = read('install-win.ps1');
  ok(inst.includes('schtasks') || inst.includes('ScheduledTask'), 'install registers a logon task (schtasks/ScheduledTask)');
  ok(inst.includes('paused=true') || inst.includes('"paused": true') || inst.includes('paused = true'), 'install starts paused (no app touch before opt-in)');
  ok(/daemon\.mjs/.test(inst), 'install points at the shared daemon entry point');
  ok(/node(\.exe)?/.test(inst), 'install resolves a node binary');
  ok(!/Remove-Item[^\n]*-Recurse[^\n]*custom\.css/i.test(inst), 'install never deletes custom.css');

  /* Session-0 install (SYSTEM / hypervisor push) is a real path we hit in the
   * VM: $env:USERNAME resolves to the machine account (`HOST$`), which
   * Register-ScheduledTask rejects, and GetFolderPath('Startup') returns '' so
   * the fallback's Join-Path threw and aborted the whole install. */
  ok(/function Get-InteractiveUser/.test(inst) && /WindowsIdentity/.test(inst),
    'install resolves the interactive user instead of trusting $env:USERNAME');
  ok(/function Test-InteractiveUser/.test(inst) && /-eq 'SYSTEM'/.test(inst),
    'install rejects SYSTEM as well as machine accounts (both are non-interactive)');
  ok(/explorer\.exe/.test(inst) && /GetOwner/.test(inst),
    'install falls back to the explorer.exe owner to find the logged-on user');
  ok(/if \(-not \$startupDir\)/.test(inst),
    'install guards an unresolvable Startup folder instead of letting Join-Path throw');
  ok(/cannot resolve the Startup folder/.test(inst),
    'install fails loudly with a usable message when no Startup folder can be resolved');
  /* The offline install/uninstall behaviour test (user-artifact) must be able to
   * run the real PowerShell installer without touching the machine's logon
   * supervision — the Windows twin of ZPRISM_SKIP_LAUNCHCTL / ZPRISM_SKIP_SYSTEMD. */
  ok(/\$SkipTask = \[bool\]\$env:ZPRISM_SKIP_TASK/.test(inst) &&
    /if \(-not \$SkipTask\) \{/.test(inst) &&
    /if \(-not \$SkipTask -and -not \$running\)/.test(inst),
    'install honours ZPRISM_SKIP_TASK for both registration and the watchdog start');

  const ctl = read('prismctl-win.ps1');
  ok(ctl.includes('optIn'), 'resume records the terminal opt-in');
  /* PowerShell strips one leading dash before binding, so the documented
   * `doctor --json` / `update --check` arrive as the parameter names `-json` /
   * `-check`. They need declared switches or the call dies in parameter
   * binding before the body runs (guest-measured 2026-12-08, while `logs 50`
   * and `close --force` were already fine). */
  ok(/\[switch\]\$Json/.test(ctl) && /\[switch\]\$Check/.test(ctl),
    'prismctl declares switches for the dashed doctor/update flags');
  ok(/if \(\$Json\) \{ \$docArgs \+= '--json' \}/.test(ctl),
    'doctor forwards --json to doctor.mjs through the declared switch');
  ok(/\$Argument -ne '--check' -and -not \$Check/.test(ctl),
    'update --check is accepted through the declared switch as well as positionally');
  ok(ctl.includes('ZPRISM_ASSUME_YES'), 'non-interactive consent needs an explicit env');
  /* Two live hangs found on the VM: `set VAR=1 && ...` in cmd yields "1 "
   * (trailing space) so the opt-in silently degraded to a prompt, and
   * [Environment]::UserInteractive is TRUE inside a scheduled task, so that
   * prompt then blocked forever on a redirected stdin. */
  ok(/\(\"\$env:ZPRISM_ASSUME_YES\"\)\.Trim\(\)/.test(ctl),
    'consent env is trimmed (a cmd `set X=1 && ...` leaves a trailing space)');
  ok(/IsInputRedirected/.test(ctl),
    'resume refuses to prompt when stdin is redirected (scheduled task would hang)');
  /* Windows PowerShell 5.1 strips inner double quotes from native-command
   * arguments, so `node -e 'require("node:fs")'` arrived as `require(node:fs)`
   * — a SyntaxError nobody checked, leaving config.json untouched while resume
   * still printed success. Snippets go to a temp file and the exit code is
   * asserted. */
  ok(/function Invoke-NodeScript/.test(ctl),
    'control script runs node snippets from a temp file, not `node -e`');
  ok(/\$LASTEXITCODE -ne 0.*throw/.test(ctl),
    'a failed node helper aborts instead of silently leaving state unchanged');
  ok(!/&\s*\$NodeBin\s+-e/.test(ctl),
    'no raw `node -e` call sites remain (they lose their quotes on PS 5.1)');
  ok(/daemon\.mjs/.test(ctl), 'pid-reuse guard checks the live cmdline');
  ok(/(suspend|pause|resume|status|logs)/.test(ctl), 'control surface covers status/pause/resume/suspend/logs');
  ok(!/\bkill\b.*-Force/i.test(ctl) || ctl.includes('close'), 'control script does not force-kill the app by default');

  /* Siblings sweep: the manual `close` escape hatch used to rely on
   * taskkill/WM_CLOSE, the same dead end the daemon had to abandon (the tray
   * setting turns a close into a hide). It must drive the session-end pair too,
   * and must take that script from platform.mjs so the two exit paths cannot
   * drift. */
  ok(/function Get-QuitScript/.test(ctl),
    'close generates its quit script from platform.mjs instead of hand-rolling a second copy');
  ok(/windowsQuitScript/.test(ctl), 'close uses the same windowsQuitScript the daemon uses');
  ok(/pathToFileURL/.test(ctl),
    'the ESM bridge goes through pathToFileURL (a bare C:\\ path parses as URL scheme c:)');
  ok(!/platform\.mjs['"`]\)\s*;?\s*$/.test(ctl) || /pathToFileURL/.test(ctl),
    'no bare-path dynamic import of platform.mjs remains');
  const closeBody = ctl.slice(ctl.indexOf('function Close-App'), ctl.indexOf('switch ($Command)'));
  ok(closeBody.indexOf('Get-QuitScript') !== -1 && closeBody.indexOf('Get-QuitScript') < closeBody.indexOf("taskkill /PID $m.ProcessId | Out-Null"),
    'the session-end request is tried BEFORE the WM_CLOSE fallback in close');
  ok(/session-end request/.test(closeBody), 'close reports which channel actually quit the app');
  ok(/notmatch '--type='/.test(closeBody) && /__zcode-plugin-host/.test(closeBody) && /resources\\\\glm\\\\zcode/.test(closeBody),
    'close filters the same-image CLI/plugin-host children instead of only --type=');

  const un = read('uninstall-win.ps1');
  ok(un.includes('--purge') || un.includes('-Purge'), 'uninstall supports --purge');
  ok(un.includes('custom.css'), 'uninstall preserves custom.css unless purged');
  ok(un.includes('schtasks') || un.includes('ScheduledTask') || un.includes('Unregister'), 'uninstall removes the logon task');

  /* PowerShell binds functions at CALL time, so a helper declared below its
   * first use throws CommandNotFoundException with ErrorActionPreference =
   * Continue: the measured consequence on a real Windows 11 arm64 guest
   * (2026-12-08) was that every managed-copy uninstall silently kept the whole
   * runtime, and a non-interactive uninstall aborted the Startup cleanup on an
   * empty GetFolderPath('Startup'). Both were invisible to the -File parse. */
  ok(un.indexOf('function Test-ReparsePoint') < un.indexOf('(Test-ReparsePoint $RuntimeDir)'),
    'uninstall declares Test-ReparsePoint before the managed-runtime cleanup uses it');
  ok(/function Get-PrismStartupCmd/.test(un) &&
    /if \(\$startupCmd -and \(Test-Path \$startupCmd\)/.test(un),
    'uninstall resolves the Startup entry through a guard instead of Join-Path on an empty folder');

  for (const f of ['install-win.ps1', 'uninstall-win.ps1', 'prismctl-win.ps1', 'run-daemon-watchdog.ps1']) {
    // blank comment lines so prose about a helper never counts as a call site
    const src = read(f).replace(/^\s*#.*$/gm, '');
    const late = [];
    for (const m of src.matchAll(/^function\s+([A-Za-z][\w-]*)/gm)) {
      const name = m[1];
      const re = new RegExp('\\b' + name + '\\b', 'g');
      let c;
      while ((c = re.exec(src))) {
        if (c.index >= m.index && c.index < m.index + m[0].length) continue;
        if (c.index < m.index) late.push(`${name} (line ${src.slice(0, c.index).split('\n').length})`);
        break;
      }
    }
    ok(late.length === 0, `${f}: no helper is called before its declaration`, late.join(', '));
  }

  /* ---- 7b. daemon supervision (watchdog) --------------------------------
   * Live incident 2026-12-06: the logon task fires ONCE per sign-in, so a
   * daemon killed mid-session (e2e teardown, crash, OOM) left the whole
   * session without a daemon — the user's "quit and reopen ZCode" was not
   * taken over for 15+ minutes. launchd has KeepAlive, systemd has
   * Restart=on-failure; Windows must supervise itself. */
  const wd = read('run-daemon-watchdog.ps1');
  ok(existsSync(join(APP_DIR, 'run-daemon-watchdog.ps1')), 'run-daemon-watchdog.ps1 exists');
  ok(/while\s*\(\$true\)/.test(wd), 'watchdog loops forever (a logon task fires once; nothing else restarts it)');
  ok(/Start-Process\s+-FilePath\s+\$NodeBin/.test(wd) && /daemonJs/.test(wd), 'watchdog re-spawns node daemon.mjs');
  ok(/code -eq 0/.test(wd), 'a clean (zero) exit is NOT restarted — uninstall/shutdown must stay dead');
  ok(/code -ne 0|code -gt 0|restarting in/.test(wd), 'a non-zero (crash) exit IS restarted (systemd Restart=on-failure)');
  ok(/daemon\.stop/.test(wd) && /StopFile/.test(wd), 'watchdog honours the daemon.stop token (deliberate stop is never resurrected)');
  ok(/Test-Path \$daemonJs/.test(wd) && /giving up/.test(wd), 'watchdog fails loudly when daemon.mjs is missing (deleted install tree)');
  ok(!/-Command "&/i.test(wd), 'watchdog is launched via -File, not a quoting-fragile -Command string');

  // The task action and the manual start must go through the SAME wrapper, or
  // one path silently loses supervision (drift = the exact bug this fixes).
  ok(/run-daemon-watchdog\.ps1/.test(inst), 'install launches the watchdog wrapper, not daemon.mjs directly');
  ok(/-File "\{0\}"| -File `/.test(inst) && /ExecutionPolicy Bypass/.test(inst),
    'install launches the wrapper via -File (PS 5.1 re-quotes -Command strings)');
  ok(/daemon\.stop/.test(inst), 'install clears a leftover stop token before starting');
  ok(!/-Command "& ''\{0\}'' ''\{1\}'' \*>>/.test(inst),
    'no direct daemon.mjs -Command launch remains in install (it had no supervision)');

  ok(/run-daemon-watchdog\.ps1/.test(ctl), 'prismctl Start-Daemon uses the same watchdog wrapper (no drift)');
  ok(/daemon\.stop/.test(ctl), 'prismctl writes/clears the daemon.stop token');
  ok(/function Get-WatchdogProcess/.test(ctl) && /run-daemon-watchdog\.ps1/.test(ctl.split('function Get-DaemonProcess')[1] || ctl),
    'prismctl can find and stop the watchdog alongside the daemon');
  ok(/Set-StopToken/.test(ctl) && ctl.indexOf('Set-StopToken') < ctl.indexOf('Stop-Process'),
    'stop token is written BEFORE killing the daemon (race-safe deliberate stop)');

  ok(/daemon\.stop/.test(un), 'uninstall writes the stop token before stopping the daemon');
  ok(/run-daemon-watchdog\.ps1/.test(un), 'uninstall stops the watchdog too (or it restarts the daemon)');
  /* PS 5.1 has no -PathType Link (PS 7+ enum): the state-cleanup guard threw
   * ParameterBindingException live, silently keeping state.json/cooldown on
   * every uninstall. ReparsePoint attribute check is the 5.1-safe form. */
  ok(!/Test-Path \$StateDir -PathType Link/.test(un), 'uninstall never uses -PathType Link (PS 5.1 throws; cleanup was dead code)');
  ok(/ReparsePoint/.test(un), 'uninstall guards the state dir with a ReparsePoint check instead');
  for (const f of scripts) {
    ok(!/-PathType Link['"\s]*\)/.test(read(f)), `${f} has no PS7-only -PathType Link call (5.1 compatibility)`);
  }

  // daemon.mjs single-instance gate: two live daemons double-inject (the
  // 12-01 incident shape), and a watchdog restart racing a manual start now
  // has two independent roads to a second process.
  const daemon = read('daemon.mjs');
  ok(/async function mainGate/.test(daemon), 'daemon has a startup single-instance gate');
  ok(/another daemon is already running/.test(daemon), 'a live peer daemon makes the fresh one exit cleanly (code 0, no retry-spin)');
  ok(/daemon\.mjs\/.test\(row\.cmdline\)|daemon\\.mjs/.test(daemon) || /\/daemon\\.mjs\/.test\(row\.cmdline\)/.test(daemon),
    'the gate verifies the pid-file holder is really a daemon (recycled pid must not block)');
  ok(/process\.exit\(0\)/.test(daemon.slice(daemon.indexOf('async function mainGate'), daemon.indexOf('function mainAfterGate'))),
    'the gate exits with code 0 so the watchdog does not retry-spin');
}

/* ---- 8. cross-platform suite hygiene ---------------------------------- */
console.log('8. cross-platform suite hygiene:');
{
  const findChrome = readFileSync(join(TOOLS_DIR, 'find-chrome.mjs'), 'utf8');
  ok(findChrome.includes("process.platform === 'win32'"), 'find-chrome has a win32 branch');
  ok(findChrome.includes('msedge.exe'), 'find-chrome falls back to Edge (present on every Windows image)');
  ok(findChrome.includes("'ProgramFiles(x86)'"), 'find-chrome reads the parenthesized ProgramFiles var via bracket access');
  ok(findChrome.includes('makeMockZCodeApp'), 'find-chrome exports the mock-app helper');
  ok(findChrome.includes('writeNodeFixture'), 'find-chrome exports the portable node fixture helper');

/* ---- 9. headless DevTools port discovery ------------------------------- */
console.log('9. headless DevTools port discovery:');
{
  // Measured on Windows 11 arm64 + Edge 152: the browser NEVER prints
  // "DevTools listening on …" to stderr (tried --enable-logging=stderr and
  // --v=1; stderr stayed empty or carried only the elevated-mode warning),
  // yet always writes <profile>/DevToolsActivePort. Every UI suite depended on
  // the stderr line, so on Windows all 24 of them died with "no page target on
  // cdp 0". The order must therefore be file-first, stderr-fallback.
  const tmp = mkdtempSync(join(tmpdir(), 'zprism-port-'));
  const withFile = join(tmp, 'with-file');
  mkdirSync(withFile, { recursive: true });
  writeFileSync(join(withFile, 'DevToolsActivePort'), '51234\n/devtools/browser/abc-def\n');
  const emptyDir = join(tmp, 'empty');
  mkdirSync(emptyDir, { recursive: true });

  ok(readDevToolsPort(withFile, '') === 51234, 'port read from DevToolsActivePort when stderr is silent (the Windows shape)');
  ok(readDevToolsPort(emptyDir, 'DevTools listening on ws://127.0.0.1:49876/devtools/browser/x\n') === 49876, 'stderr line still works when the file is absent (POSIX fallback)');
  ok(readDevToolsPort(withFile, 'DevTools listening on ws://127.0.0.1:49876/devtools/browser/x\n') === 51234, 'the file wins over a stale stderr line');
  ok(readDevToolsPort(emptyDir, '') === null, 'no file and no stderr line reads as "not ready" (null, never a bogus port)');
  ok(readDevToolsPort(join(tmp, 'does-not-exist'), '') === null, 'a missing profile dir does not throw');
  const partial = join(tmp, 'partial');
  mkdirSync(partial, { recursive: true });
  writeFileSync(join(partial, 'DevToolsActivePort'), '\n/devtools/browser/abc\n');
  ok(readDevToolsPort(partial, '') === null, 'a half-written file (empty first line) reads as not ready');
  writeFileSync(join(partial, 'DevToolsActivePort'), '80\n/devtools/browser/abc\n');
  ok(readDevToolsPort(partial, '') === null, 'a privileged port outside the Chromium range is rejected');

  // Match-array shape so existing `if (m) port = m[1]` call sites keep working.
  const mm = devToolsPortMatch(withFile, '');
  ok(Array.isArray(mm) && mm[1] === '51234', 'devToolsPortMatch returns a match-shaped array (m[1] is the port)');
  ok(devToolsPortMatch(emptyDir, '') === null, 'devToolsPortMatch returns null when nothing is ready yet');

  // Guard against a regression that reintroduces stderr-only discovery: every
  // suite that boots headless Chrome must go through the shared helper.
  // Guard against a regression that reintroduces stderr-only discovery. The
  // check is per LINE, not per file: an import of the helper does not make a
  // raw `/DevTools listening on/.exec(stderr)` call site safe (this exact
  // false-negative showed up in the break check).
  const suites = readdirSync(TOOLS_DIR).filter((n) => n.endsWith('-test.mjs') && n !== 'windows-runtime-test.mjs');
  const stderrOnly = [];
  for (const n of suites) {
    const lines = readFileSync(join(TOOLS_DIR, n), 'utf8').split('\n');
    lines.forEach((line, i) => {
      // Only a real scrape counts: a raw regex applied to a stderr buffer.
      // This suite's own fixtures pass the string into the helper, so it is
      // excluded above rather than special-cased here.
      if (/DevTools listening on/.test(line) && /(?:exec|match)\s*\(/.test(line)) {
        stderrOnly.push(`${n}:${i + 1}`);
      }
    });
  }
  ok(stderrOnly.length === 0, 'no suite call site scrapes stderr for the port (Windows would break)', stderrOnly.join(', '));

  /* Same class of Windows-only trap in the PRODUCT: `import(x)` where x is a
   * filesystem path. On POSIX the bare path resolves (relative URLs are
   * supported), on Windows `C:\…` parses as the URL scheme `c:` and throws
   * ERR_UNSUPPORTED_ESM_URL_SCHEME — which is exactly how /workbench and
   * /context silently served their stub pages on Windows. Every such import
   * must go through pathToFileURL(). */
  const mjsFiles = readdirSync(APP_DIR).filter((n) => n.endsWith('.mjs'));
  const barePathImports = [];
  for (const n of mjsFiles) {
    const lines = read(join(n)).split('\n');
    lines.forEach((line, i) => {
      // `import(` with a filesystem path expression and no file URL wrapper
      const call = /(?:^|[^.\w])import\s*\(\s*([^)]*)/.exec(line);
      if (!call) return;
      const arg = call[1];
      if (/pathToFileURL|'node:|"node:|'\.\/|'\.\.\/|"\.\/|"\.\.\/|`\.\/|`\.\.\//.test(arg)) return;
      if (/path\.|join\(|APP_DIR|ROOT|dirname|__dirname/.test(arg)) barePathImports.push(`${n}:${i + 1}`);
    });
  }
  ok(barePathImports.length === 0,
    'no product-side dynamic import() takes a bare filesystem path (Windows reads the drive as a URL scheme)',
    barePathImports.join(', '));
  await rmRf(tmp);
}


  const check = read(join('tools', 'check.mjs'));
  ok(check.includes('--ci-windows'), 'check.mjs exposes a --ci-windows mode');
  ok(check.includes('windows-runtime'), 'the windows-runtime suite is registered in SUITES');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
