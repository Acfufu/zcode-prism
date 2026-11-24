#!/usr/bin/env node
// daemon.mjs — ZCode Prism daemon.
// Watches for the ZCode desktop app; when it runs without a debugging port,
// (after one explicit opt-in) quits it gently, relaunches with
// --remote-debugging-port=0 (loopback, random port), discovers the port via
// the DevToolsActivePort file, and injects the prism payload into renderer
// pages. Pushes quota/usage data to the mounted HUD.
//
// Env overrides for testing (production defaults touch the real app):
//   ZPRISM_APP_PATH     default /Applications/ZCode.app
//   ZPRISM_SESSION_DIR  default ~/Library/Application Support/ZCode/session
//   ZPRISM_STATE_DIR    default ~/Library/Application Support/zcode-prism
//   ZPRISM_NO_RELAUNCH  =1 → never quit/relaunch, only attach to live CDP
//   ZPRISM_AUTO_APPROVE =1 → skip confirm dialog (tests only)
import { execSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets, isCdpAlive, mainRendererPages } from './cdp.mjs';
import { fetchQuota, fetchUsage } from './data.mjs';

const APP_DIR = dirname(fileURLToPath(import.meta.url));
const CFG = {
  appPath: process.env.ZPRISM_APP_PATH || '/Applications/ZCode.app',
  sessionDir: process.env.ZPRISM_SESSION_DIR || join(homedir(), 'Library', 'Application Support', 'ZCode', 'session'),
  stateDir: process.env.ZPRISM_STATE_DIR || join(homedir(), 'Library', 'Application Support', 'zcode-prism'),
  noRelaunch: process.env.ZPRISM_NO_RELAUNCH === '1',
  autoApprove: process.env.ZPRISM_AUTO_APPROVE === '1',
  pollMs: 3_000,
  dataPushMs: 60_000,
  quotaMs: 5 * 60_000,
  relaunchTimeoutMs: 25_000,
  declineCooldownMs: 30 * 60_000,
};

let config = { paused: false, theme: null };
try {
  config = { ...config, ...JSON.parse(readFileSync(join(APP_DIR, 'config.json'), 'utf8')) };
} catch {}

const BOOT_SOURCE = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const PORT_FILE = join(CFG.sessionDir, 'DevToolsActivePort');
const STATE_FILE = join(CFG.stateDir, 'state.json');
const COOLDOWN_FILE = join(CFG.stateDir, 'cooldown');

const log = (...a) => console.log(new Date().toISOString(), ...a);

/* ---- state ----------------------------------------------------------- */

const injected = new Map(); // targetId -> { attachedAt }
let attachedPort = null;
let relaunching = false;
let graceUntil = 0;
let lastQuota = null;
let lastQuotaAt = 0;
let lastUsage = null;

function loadState() {
  try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
}
function saveState(patch) {
  mkdirSync(CFG.stateDir, { recursive: true });
  const next = { ...loadState(), ...patch };
  writeFileSync(STATE_FILE, JSON.stringify(next, null, 2));
  return next;
}
function inCooldown() {
  try {
    const at = Number(readFileSync(COOLDOWN_FILE, 'utf8').trim());
    return Date.now() - at < CFG.declineCooldownMs;
  } catch { return false; }
}
function markCooldown() {
  mkdirSync(CFG.stateDir, { recursive: true });
  writeFileSync(COOLDOWN_FILE, String(Date.now()));
}

/* ---- app detection ---------------------------------------------------- */
/* Electron rewrites the main process title to just "ZCode", so ps args are
 * useless; pgrep is unreliable for LaunchServices-launched mains here. Scan
 * ps for comm == "ZCode" (helpers keep longer names), and every instance of
 * the same .app shares one bundle path — lsof txt cannot tell them apart
 * (this once made a test daemon TERM the user's real app). Discriminate by
 * open file descriptors: the managed instance keeps files open under THIS
 * daemon's configured userData dir (Cookies/Preferences/SingletonSocket all
 * live there). "Has CDP" is decided by port-file liveness plus a
 * post-relaunch grace window. */

function detectApp() {
  let rows;
  try {
    rows = execSync('ps -axo pid=,ppid=,comm=', { encoding: 'utf8' });
  } catch (e) {
    log('ps failed:', e.message);
    return null;
  }
  const userDataDir = dirname(CFG.sessionDir); // e.g. .../ZCode or the test profile
  for (const line of rows.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const pid = Number(parts[0]);
    const comm = parts.slice(2).join(' ');
    if (comm !== 'ZCode') continue; // mains only; helpers keep longer names
    let txt;
    try {
      txt = execSync(`lsof -p ${pid} 2>/dev/null`, { encoding: 'utf8', timeout: 8000 });
    } catch { continue; }
    // managed instance = the one holding files under THIS daemon's userData
    const ours = txt.split('\n').some((l) => l.includes(userDataDir));
    if (ours) return { pid };
  }
  return null;
}

/* ---- port discovery ---------------------------------------------------- */

async function discoverPort() {
  let raw;
  try { raw = readFileSync(PORT_FILE, 'utf8'); } catch { return null; }
  const port = Number(raw.split('\n')[0]?.trim());
  if (!port || port < 1024 || port > 65535) return null;
  return (await isCdpAlive(port)) ? port : null;
}

/* ---- opt-in dialog ------------------------------------------------------ */

function confirmDialog() {
  if (CFG.autoApprove) { log('auto-approve (test mode)'); return true; }
  const script =
    `display dialog "ZCode Prism 需要为 ZCode 开启本地调试通道(loopback 随机端口)以挂载主题与配额面板。\\n\\n" +
     "ZCode 将温和重启一次,会话已自动持久化。\\n\\n随时可用 uninstall.sh 完全还原。" ` +
    `with title "ZCode Prism" buttons {"取消", "启用"} default button "启用" giving up after 90`;
  try {
    const out = execSync(`osascript -e ${JSON.stringify(script)} 2>/dev/null`, { encoding: 'utf8', timeout: 120_000 });
    return /button returned:启用/.test(out);
  } catch {
    return false; // gave up / error / cancelled
  }
}

/* ---- relaunch sequence --------------------------------------------------- */

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function relaunchWithCdp(app) {
  if (CFG.noRelaunch) { log('NO_RELAUNCH set; skipping relaunch'); return false; }
  if (relaunching) return false;
  // belt and braces (TOCTOU): never TERM a pid that is no longer the
  // instance holding this daemon's userData open.
  const current = detectApp();
  if (!current || current.pid !== app.pid) {
    log(`relaunch abort: pid ${app.pid} is no longer the managed instance`);
    return false;
  }
  relaunching = true;
  graceUntil = Date.now() + 90_000; // don't judge "unflagged" while relaunching/booting
  log(`relaunch: quitting pid ${app.pid} (TERM)`);
  try { process.kill(app.pid, 'SIGTERM'); } catch (e) { log('kill failed:', e.message); }
  const deadline = Date.now() + CFG.relaunchTimeoutMs;
  let exited = false;
  while (Date.now() < deadline) {
    try { process.kill(app.pid, 0); } catch { exited = true; break; }
    await sleep(300);
  }
  if (!exited) {
    log('relaunch abort: app did not exit in time; will retry later');
    relaunching = false;
    return false;
  }
  await sleep(700); // let the singleton lock settle
  // Spawn the binary directly (not `open`) so the child inherits this
  // daemon's env — in production that's launchd's minimal user env and the
  // app resolves its real profile paths; in tests the isolation trio flows
  // through. detached+unref: the app outlives daemon restarts.
  log('relaunch: starting app with --remote-debugging-port=0');
  const child = spawn(join(CFG.appPath, 'Contents', 'MacOS', 'ZCode'), ['--remote-debugging-port=0'], {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  });
  child.unref();
  relaunching = false;
  return true;
}

async function handleUnflaggedApp(app) {
  if (inCooldown()) return;
  const state = loadState();
  if (!state.optIn) {
    log('unflagged app detected; asking for opt-in');
    const approved = confirmDialog();
    if (!approved) {
      log('opt-in declined; cooling down');
      saveState({ optIn: false });
      markCooldown();
      return;
    }
    saveState({ optIn: true, optedInAt: Date.now() });
    log('opt-in granted');
  }
  await relaunchWithCdp(app);
}

/* ---- attach + inject ------------------------------------------------------- */

async function withPage(targetUrl, fn) {
  const c = new CdpClient(targetUrl);
  try {
    await c.connect();
    return await fn(c);
  } catch (e) {
    return { error: e.message };
  } finally {
    c.close();
  }
}

async function attachToPages(pages, port) {
  if (attachedPort !== port) { injected.clear(); attachedPort = port; }
  let touched = 0;
  for (const page of pages) {
    const tid = page.id;
    const already = injected.has(tid);
    const res = await withPage(page.webSocketDebuggerUrl, async (c) => {
      const probe = await c.evalJson('!!window.__zprism');
      const mounted = probe.value === true;
      if (!mounted) {
        await c.addScriptOnNewDocument(BOOT_SOURCE);
        await c.evalJson(BOOT_SOURCE);
        touched++;
        log(`injected payload into target ${tid}`);
      }
      if (config.theme) {
        await c.evalJson(`window.__zprism&&window.__zprism.setTheme(${JSON.stringify(config.theme)})`);
      }
      if (lastQuota && lastUsage) {
        const payload = JSON.stringify({ quota: lastQuota, usage: lastUsage, ts: Date.now() });
        await c.evalJson(`window.__zprism&&window.__zprism.setData(${payload})`);
      }
      return { mounted };
    });
    if (res && !res.error && !already) injected.set(tid, { attachedAt: Date.now() });
    if (res?.error) log(`attach ${tid}:`, res.error);
  }
  // forget dead targets
  const live = new Set(pages.map((p) => p.id));
  for (const tid of [...injected.keys()]) if (!live.has(tid)) injected.delete(tid);
  return touched;
}

async function pushData(pages) {
  if (!injected.size) return;
  let quota = lastQuota;
  try {
    quota = (await fetchQuota());
    lastQuota = quota;
    lastQuotaAt = Date.now();
  } catch (e) {
    log('quota fetch failed:', e.message);
  }
  try {
    const t0 = Date.now();
    lastUsage = fetchUsage();
    log(`usage fetched in ${Date.now() - t0}ms`);
  } catch (e) {
    log('usage query failed:', e.message);
  }
  const payload = JSON.stringify({ quota: lastQuota, usage: lastUsage, ts: Date.now() });
  log(`pushData: quota=${!!lastQuota} usage=${!!lastUsage} targets=${injected.size}`);
  const targets = await listTargets(attachedPort);
  for (const page of mainRendererPages(targets)) {
    if (!injected.has(page.id)) continue;
    const res = await withPage(page.webSocketDebuggerUrl, (c) =>
      c.evalJson(`window.__zprism&&window.__zprism.setData(${payload})`));
    if (res?.error) log(`data push ${page.id}:`, res.error);
  }
}

/* ---- main loop ------------------------------------------------------------ */

let lastDataPush = 0;

function portFileFresh() {
  try {
    return Date.now() - statSync(PORT_FILE).mtimeMs < 60_000;
  } catch { return false; }
}

async function tick() {
  if (config.paused) return;
  const app = detectApp();
  if (!app) {
    if (injected.size) log('app gone; detaching');
    injected.clear();
    attachedPort = null;
    return;
  }
  const port = await discoverPort();
  if (!port) {
    // no live CDP: either unflagged run, or boot-in-progress (fresh port file)
    if (Date.now() < graceUntil || portFileFresh()) return;
    await handleUnflaggedApp(app);
    return;
  }
  const targets = await listTargets(port);
  const pages = mainRendererPages(targets);
  if (!pages.length) return;
  await attachToPages(pages, port);
  if (Date.now() - lastDataPush >= CFG.dataPushMs) {
    lastDataPush = Date.now();
    await pushData(pages);
  }
}

async function quotaLoop() {
  if (config.paused) return;
  try {
    lastQuota = await fetchQuota();
    lastQuotaAt = Date.now();
  } catch (e) {
    log('quota loop:', e.message);
  }
}

function main() {
  log(`zcode-prism daemon start (pid ${process.pid})`);
  log(`app=${CFG.appPath} sessionDir=${CFG.sessionDir} noRelaunch=${CFG.noRelaunch} paused=${config.paused}`);
  mkdirSync(CFG.stateDir, { recursive: true });
  setInterval(() => { tick().catch((e) => log('tick error:', e.message)); }, CFG.pollMs);
  setInterval(quotaLoop, CFG.quotaMs);
  quotaLoop();
  process.on('SIGTERM', () => { log('SIGTERM; bye'); process.exit(0); });
  process.on('SIGINT', () => { log('SIGINT; bye'); process.exit(0); });
}

main();
