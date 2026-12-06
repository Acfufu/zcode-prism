#!/usr/bin/env node
// relaunch-guard-test.mjs — v0.9.1 relaunch 防误杀三重门的隔离回归。
//
// 背景(2026-11-29/12-01 三次误杀事故):daemon 每 3s 的 tick 里同步跑
// execSync('lsof')(>1s 冻结事件循环),与并发 tick 的 CDP 探针互相踩踏,
// 单次探活超时即把「明明开着调试口、正在跑任务」的实例误判为 unflagged
// 并 TERM。修复 = ①确认制守卫(凡应答过 CDP 的 pid 永不 TERM)②两级耐心
// 探针 + 连续错过阈值③串行 tick + 检测缓存④relaunch 前活端点最终守卫。
//
// 场景 S1(事故直接复现):已确认 flagged 的实例,端点被拖慢到超过两级
//   探针预算 → daemon 必须守着不 TERM,只记日志等待。
// 场景 S2(原功能保留):真未开调试口的实例 + 陈旧死端口文件 → 连续错过
//   阈值后仍温和重启拉起 flagged 实例。
//
// 全程隔离:ZPRISM_APP_PATH / ZPRISM_SESSION_DIR / ZPRISM_STATE_DIR /
// ZPRISM_CONFIG / ZPRISM_V2_CONFIG 全部指向临时目录,永不触碰真实 ZCode。
import { spawn } from 'node:child_process';
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..'); // app/
const DAEMON = join(APP_DIR, 'daemon.mjs');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs, stepMs = 500) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

/* ---- mock ZCode main binary (CJS, extensionless entry) ------------------- */

const MOCK_SCRIPT = `#!/usr/bin/env node
const { createServer } = require('node:http');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');
process.title = 'ZCode'; // ps comm must match the daemon's instance scan
const sessionDir = process.env.ZPRISM_SESSION_DIR;
const stateDir = process.env.ZPRISM_STATE_DIR;
const flagged = process.argv.includes('--remote-debugging-port=0');
const delayFile = join(stateDir, 'mock-delay.json');
function readDelay() { try { return JSON.parse(readFileSync(delayFile, 'utf8')).ms || 0; } catch { return 0; } }
process.on('SIGTERM', () => {
  try { writeFileSync(join(stateDir, 'mock-terminated-' + process.pid), String(Date.now())); } catch {}
  process.exit(0);
});
if (!flagged) {
  setInterval(() => {}, 60000); // idle until TERMed
} else {
  mkdirSync(sessionDir, { recursive: true });
  const server = createServer((req, res) => {
    res.on('error', () => {}); // probe aborts mid-stall are expected
    setTimeout(() => {
      if (req.url === '/json/version') { res.writeHead(200, {'content-type':'application/json'}); res.end('{"Browser":"mock/1.0"}'); }
      else if (req.url === '/json/list') { res.writeHead(200, {'content-type':'application/json'}); res.end('[]'); }
      else { res.writeHead(404); res.end(); }
    }, readDelay());
  });
  server.listen(0, '127.0.0.1', () => {
    writeFileSync(join(sessionDir, 'DevToolsActivePort'), server.address().port + '\\n/devtools/browser/mock\\n');
    writeFileSync(join(stateDir, 'mock-flagged-pid'), String(process.pid));
  });
}
`;

function makeRoot(label) {
  const root = mkdtempSync(join(tmpdir(), `zprism-rgt-${label}-`));
  const bin = join(root, 'Mock.app', 'Contents', 'MacOS');
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(root, 'session'), { recursive: true });
  mkdirSync(join(root, 'state'), { recursive: true });
  const mockPath = join(bin, 'ZCode');
  writeFileSync(mockPath, MOCK_SCRIPT);
  chmodSync(mockPath, 0o755);
  // fake v2 config so the quota loop never touches the real API
  writeFileSync(join(root, 'v2-config.json'), JSON.stringify({ provider: { 'builtin:bigmodel-coding-plan': { options: { apiKey: 'dummy' } } } }));
  writeFileSync(join(root, 'config.json'), JSON.stringify({ paused: false, omniModule: 'off', mcpIframe: 'off' }));
  return {
    root,
    sessionDir: join(root, 'session'),
    stateDir: join(root, 'state'),
    mockPath,
    portFile: join(root, 'session', 'DevToolsActivePort'),
    logFile: join(root, 'daemon.log'),
  };
}

function startDaemon(env) {
  const out = openSync(env.__logFile, 'a');
  const child = spawn(process.execPath, [DAEMON], {
    cwd: env.__root,
    stdio: ['ignore', out, out],
    env: {
      ...process.env,
      ZPRISM_APP_PATH: join(env.__root, 'Mock.app'),
      ZPRISM_SESSION_DIR: env.sessionDir,
      ZPRISM_STATE_DIR: env.stateDir,
      ZPRISM_CONFIG: join(env.__root, 'config.json'),
      ZPRISM_V2_CONFIG: join(env.__root, 'v2-config.json'),
      ZPRISM_AUTO_APPROVE: '1',
    },
  });
  closeSync(out);
  return child;
}
const readLog = (env) => { try { return readFileSync(env.logFile, 'utf8'); } catch { return ''; } };
// Guard pid > 0: process.kill(0, …) signals the caller's whole process group
// (a failed scenario reading pid 0 would otherwise kill the test suite itself).
const killTree = async (pid) => { if (Number(pid) > 0) { try { process.kill(pid, 'SIGKILL'); } catch {} } };
const isAlive = (pid) => { try { process.kill(Number(pid), 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// Each scenario mkdtemp's a root; leaving them behind littered 130 dirs in
// $TMPDIR across one afternoon of runs. A SIGKILLed child can still finish a
// pending write ~ms later and recreate the tree after we deleted it (S2's
// state.json did exactly that), so wait for the pids to really disappear and
// re-check the path after a beat instead of deleting once.
const cleanupRoot = async (root, ...pids) => {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && pids.some((p) => Number(p) > 0 && isAlive(p))) await sleep(100);
  for (let i = 0; i < 4; i++) {
    try { rmSync(root, { recursive: true, force: true }); } catch {}
    await sleep(200);
    try { rmSync(root, { recursive: true, force: true }); } catch {}
    if (!existsSync(root)) return;
  }
};

/* ---- static preflight: LaunchServices launch ----------------------------- */
// 2026-12-05: real app bundles must go through `open`, not a direct spawn. A
// spawned app inherits this node daemon as its TCC "responsible process", so
// macOS silently denies microphone access (promptPolicy=4) and ZCode never
// appears in System Settings → Privacy → Microphone. Bare mock apps (no
// Info.plist) still take the direct-spawn path covered by S1/S2 below.
{
  const src = readFileSync(DAEMON, 'utf8');
  ok(src.includes("pexec('/usr/bin/open'"), 'daemon launches real app bundles via LaunchServices (TCC responsible process)');
}

/* ---- S1: confirmed flagged instance must survive a stalled endpoint ------ */

async function scenario1() {
  console.log('\nS1 — 确认 flagged 的实例,端点拖慢超过两级探针预算,必须守着不 TERM');
  const env = makeRoot('s1');
  env.__root = env.root; env.__logFile = env.logFile;

  const mock = spawn(env.mockPath, ['--remote-debugging-port=0'], { cwd: env.root, stdio: 'ignore', env: { ...process.env, ZPRISM_SESSION_DIR: env.sessionDir, ZPRISM_STATE_DIR: env.stateDir } });
  const portFileReady = await waitFor(() => { try { return Number(readFileSync(env.portFile, 'utf8').split('\n')[0]) > 0; } catch { return false; } }, 5000);
  ok(portFileReady, 'S1 mock flagged 启动并写出端口文件');
  // backdate the port file so portFileFresh() never shields the decision path
  utimesSync(env.portFile, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000));

  const daemon = startDaemon(env);
  // healthy phase: endpoint answers instantly → confirmation must arm
  const confirmed = await waitFor(() => readLog(env).includes(`app ${mock.pid} confirmed flagged`), 15000);
  ok(confirmed, 'S1 端点应答后武装守卫 (confirmed flagged)');

  // incident phase: stall the endpoint beyond both probe budgets (3s+6s)
  writeFileSync(join(env.stateDir, 'mock-delay.json'), JSON.stringify({ ms: 8000 }));
  await sleep(45_000); // ≥3 miss ticks, each costing ~9s of probe patience
  const log = readLog(env);
  ok(log.includes('holding (relaunch cannot restore'), 'S1 探针连续失败只记 holding,不升级', log.slice(-2000));
  ok(!readLog(env).includes('relaunch: quitting'), 'S1 全程零 TERM');
  ok(!readLog(env).includes('relaunch: starting app'), 'S1 全程零重启');
  let alive = true;
  try { process.kill(mock.pid, 0); } catch { alive = false; }
  ok(alive, 'S1 mock 实例存活(未被误杀)');
  ok(log.includes('confirmed flagged'), 'S1 守卫处于武装态');

  console.log('S1 cleanup');
  await killTree(daemon.pid);
  await killTree(mock.pid);
  await cleanupRoot(env.root, daemon.pid, mock.pid);
}

/* ---- S2: genuinely unflagged instance + stale dead port file → relaunch -- */

async function scenario2() {
  console.log('\nS2 — 真未开调试口 + 陈旧死端口文件,连续错过阈值后仍温和重启(原功能保留)');
  const env = makeRoot('s2');
  env.__root = env.root; env.__logFile = env.logFile;

  // stale DevToolsActivePort pointing at a dead port, mtime backdated
  const srv = spawn(env.mockPath, [], { cwd: env.root, stdio: 'ignore', env: { ...process.env, ZPRISM_SESSION_DIR: env.sessionDir, ZPRISM_STATE_DIR: env.stateDir } });
  await sleep(300);
  // grab a definitely-dead port: bind, read, close
  const { createServer } = await import('node:http');
  const probe = createServer(() => {});
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const deadPort = probe.address().port;
  await new Promise((r) => probe.close(r));
  writeFileSync(env.portFile, `${deadPort}\n/devtools/browser/stale\n`);
  utimesSync(env.portFile, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000));

  const daemon = startDaemon(env);
  const relaunched = await waitFor(() => readLog(env).includes('relaunch: starting app'), 40_000, 1000);
  ok(relaunched, 'S2 连续错过阈值后执行温和重启');
  const termDone = await waitFor(() => readdirSync(env.stateDir).some((f) => f.startsWith('mock-terminated-')), 15_000);
  ok(termDone, 'S2 旧未开flag实例被 TERM(按设计)');
  const newPidReady = await waitFor(() => { try { return Number(readFileSync(join(env.stateDir, 'mock-flagged-pid'), 'utf8')) > 0; } catch { return false; } }, 15_000);
  ok(newPidReady, 'S2 新 flagged 实例被拉起');
  const portLive = await waitFor(() => {
    try {
      const port = Number(readFileSync(env.portFile, 'utf8').split('\n')[0]);
      return port > 0 && port !== deadPort;
    } catch { return false; }
  }, 15_000);
  ok(portLive, 'S2 端口文件指向活端点');
  const confirmed2 = await waitFor(() => readLog(env).includes('confirmed flagged'), 15_000);
  ok(confirmed2, 'S2 新实例守卫武装');

  console.log('S2 cleanup');
  await killTree(daemon.pid);
  let relaunchedPid = 0;
  try { relaunchedPid = Number(readFileSync(join(env.stateDir, 'mock-flagged-pid'), 'utf8')); } catch {}
  if (relaunchedPid > 0) { try { process.kill(relaunchedPid, 'SIGKILL'); } catch {} }
  if (srv.pid > 0) { try { process.kill(srv.pid, 'SIGKILL'); } catch {} }
  await cleanupRoot(env.root, daemon.pid, relaunchedPid, srv.pid);
}

/* ---- S3: stale-but-fresh port file must not shield a NEWER instance ------ */
// The user-visible bug this guards (2026-12-06 Windows review): quit ZCode,
// reopen from the Start menu. Chromium leaves DevToolsActivePort behind (the
// file survived a clean quit with the OLD port inside), so for the next 60s
// portFileFresh() waved the unflagged instance through and nothing happened.
// Measured live: 57s of silence before the daemon even looked at the instance.
async function scenario3() {
  console.log('\nS3 — 陈旧但仍「新鲜」的端口文件不得屏蔽刚重开的新实例');
  const env = makeRoot('s3');
  env.__root = env.root; env.__logFile = env.logFile;

  // 1. write a stale port file pointing at a dead port, mtime = now (fresh)
  const { createServer } = await import('node:http');
  const probe = createServer(() => {});
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const deadPort = probe.address().port;
  await new Promise((r) => probe.close(r));
  writeFileSync(env.portFile, `${deadPort}\n/devtools/browser/stale\n`);
  // 2. only THEN start the unflagged instance: it is strictly newer than the file
  await sleep(1500);
  const app = spawn(env.mockPath, [], { cwd: env.root, stdio: 'ignore', env: { ...process.env, ZPRISM_SESSION_DIR: env.sessionDir, ZPRISM_STATE_DIR: env.stateDir } });
  await sleep(500);

  const daemon = startDaemon(env);
  // Without the age comparison this never happens: the fresh file shields the
  // instance for a full minute and the log stays silent.
  const relaunched = await waitFor(() => readLog(env).includes('relaunch: quitting'), 25_000, 1000);
  ok(relaunched, 'S3 新实例不因陈旧端口文件被放行(25s 内进入重启)');
  const termDone = await waitFor(() => readdirSync(env.stateDir).some((f) => f.startsWith('mock-terminated-')), 15_000);
  ok(termDone, 'S3 未开 flag 的新实例被温和重启(按设计)');
  const newPidReady = await waitFor(() => { try { return Number(readFileSync(join(env.stateDir, 'mock-flagged-pid'), 'utf8')) > 0; } catch { return false; } }, 20_000);
  ok(newPidReady, 'S3 flagged 实例被拉起');

  console.log('S3 cleanup');
  await killTree(daemon.pid);
  try {
    const pid = Number(readFileSync(join(env.stateDir, 'mock-flagged-pid'), 'utf8'));
    if (pid > 0) process.kill(pid, 'SIGKILL');
  } catch {}
  if (app.pid > 0) { try { process.kill(app.pid, 'SIGKILL'); } catch {} }
  await cleanupRoot(env.root, daemon.pid, app.pid);
}

/* ---- main ----------------------------------------------------------------- */

console.log('relaunch-guard-test: 隔离环境(临时目录 + mock app),不触碰真实 ZCode');
await scenario1();
await scenario2();
await scenario3();
console.log(`\n==== ${pass}/${pass + fail} PASS ====`);
process.exit(fail ? 1 : 0);
