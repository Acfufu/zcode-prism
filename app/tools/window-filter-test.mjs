#!/usr/bin/env node
// window-filter-test.mjs — isolated regression for excluding ZCode's auxiliary
// windows (e.g. ?windowKind=update-status) from CDP attachment & boot.js mount.
// §4 also owns the C1 capability-report contract: a seam that really fails must
// stop its own chain, name the cause, leave unrelated modules alone, and keep the
// version+hash identity the daemon compares (no re-injection storm).
// Zero touch on production ZCode. Usage: node tools/window-filter-test.mjs
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { isMainRendererUrl, mainRendererPages, auxiliaryRendererPages, CdpClient, listTargets } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, makeMockZCodeApp, pickPageTarget, rmRf, waitForFixtureDocument, waitForPageTarget } from './find-chrome.mjs';
import { virtualClock, virtualClockClean, virtualClockHolds, virtualClockRestore, virtualClockRestored } from './virtual-clock.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const DAEMON = join(APP_DIR, 'daemon.mjs');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 15_000, stepMs = 200) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

/* ---- 1. URL & target filtering ------------------------------------------- */
console.log('1. CDP URL & target filtering:');
{
  const base = 'file:///Applications/ZCode.app/Contents/Resources/app.asar/out/renderer/index.html';
  ok(isMainRendererUrl(base), 'bare index.html accepted');
  ok(isMainRendererUrl(`${base}?restoreSession=true&supportsSettings=true&zcodeLaunchMarks=%7B%7D`), 'normal main window URL accepted');
  ok(isMainRendererUrl(`${base}?restoreSession=false&supportsSettings=true&initialWorkspacePath=%2Ftmp%2Fproj`), 'secondary workspace window URL accepted');
  ok(isMainRendererUrl(`${base}?windowKind=workspace`), 'explicit windowKind=workspace accepted');
  ok(isMainRendererUrl(`${base}?windowKind=main`), 'explicit windowKind=main accepted');
  ok(!isMainRendererUrl(`${base}?restoreSession=false&supportsSettings=false&windowKind=update-status&locale=zh-CN`), 'update-status windowKind rejected');
  ok(!isMainRendererUrl(`${base}?windowKind=changelog`), 'other auxiliary windowKind rejected');
  ok(!isMainRendererUrl(`${base}#/update-status`), 'update-status hash route rejected');
  ok(!isMainRendererUrl('file:///Applications/ZCode.app/Contents/Resources/app.asar/out/renderer/resource-manager.html'), 'resource-manager.html rejected');
  ok(!isMainRendererUrl('file:///Applications/ZCode.app/Contents/Resources/app.asar/out/renderer/cua-permission-panel.html'), 'cua-permission-panel.html rejected');

  const targets = [
    { id: 'main-1', type: 'page', url: `${base}?restoreSession=true&supportsSettings=true`, webSocketDebuggerUrl: 'ws://127.0.0.1:1/m1' },
    { id: 'upd-1', type: 'page', url: `${base}?restoreSession=false&supportsSettings=false&windowKind=update-status&locale=zh-CN`, webSocketDebuggerUrl: 'ws://127.0.0.1:1/u1' },
    { id: 'res-1', type: 'page', url: 'file:///Applications/ZCode.app/Contents/Resources/app.asar/out/renderer/resource-manager.html', webSocketDebuggerUrl: 'ws://127.0.0.1:1/r1' },
    { id: 'wv-1', type: 'webview', url: `${base}?restoreSession=true`, webSocketDebuggerUrl: 'ws://127.0.0.1:1/w1' },
  ];
  const mains = mainRendererPages(targets);
  const aux = auxiliaryRendererPages(targets);
  ok(mains.length === 1 && mains[0].id === 'main-1', 'mainRendererPages returns only main-1', mains);
  ok(aux.length === 1 && aux[0].id === 'upd-1', 'auxiliaryRendererPages returns only upd-1', aux);

  /* ---- harness contract: which tab a fixture suite attaches to ------------
   * A browser may answer with a landing/about:blank page before the served URL
   * appears, and Edge on the Windows runner has been measured returning a first
   * page that is not the fixture tab. These run on fabricated target lists so
   * the contract holds even when the local browser only ever opens one tab. */
  const blankFirst = [
    { id: 'blank', type: 'page', url: 'about:blank' },
    { id: 'fixture', type: 'page', url: 'http://127.0.0.1:9/index.html?windowKind=update-status' },
  ];
  ok(pickPageTarget(blankFirst, 'windowKind=update-status').id === 'fixture',
    'urlIncludes prefers the URL-carrying page over the first page', pickPageTarget(blankFirst, 'windowKind=update-status').id);
  ok(pickPageTarget(blankFirst).id === 'blank', 'without urlIncludes the first page still wins (default unchanged)');
  ok(pickPageTarget(blankFirst, 'never-served').id === 'blank',
    'a stale needle degrades to the first page so the commit gate can still name the URL');
  ok(pickPageTarget([{ id: 'wv', type: 'webview', url: 'http://127.0.0.1:9/index.html' }], '127.0.0.1:9') === null,
    'a non-page target is never chosen even when its URL matches the needle');

  /* Both shared waiters warn once on their failure path (see the contract block
   * below). Every timeout exercised here is deliberate, so these tests swallow
   * the line: a green suite must not train anyone to ignore a real timeout. */
  const captureWarn = async (fn) => {
    const real = console.warn;
    const lines = [];
    console.warn = (...a) => lines.push(a.join(' '));
    try { return { out: await fn(), lines }; } finally { console.warn = real; }
  };

  let listCalls = 0;
  const lateFixture = async () => (++listCalls < 3 ? [blankFirst[0]] : blankFirst);
  const polledRun = await captureWarn(() => waitForPageTarget(lateFixture, 0, { ms: 2_000, every: 10, urlIncludes: 'windowKind=update-status' }));
  const polled = polledRun.out;
  ok(polled?.id === 'fixture' && listCalls >= 3,
    'waitForPageTarget keeps polling for the URL match instead of returning the early blank page', { polled: polled?.id, listCalls });
  ok(polledRun.lines.length === 0,
    'the URL hunt that found its match stays silent — the warn line belongs to misses only', polledRun.lines);
  const starvedRun = await captureWarn(() => waitForPageTarget(async () => [blankFirst[0]], 0, { ms: 80, every: 10, urlIncludes: 'never-served' }));
  const starved = starvedRun.out;
  ok(starved?.id === 'blank', 'a timed-out URL hunt still returns the first page rather than null', starved?.id);
  const deadEndpoint = await captureWarn(() => waitForPageTarget(
    async () => { throw new Error('endpoint down'); }, 0, { ms: 40, every: 10 }));
  ok(deadEndpoint.out === null,
    'a dead endpoint still resolves to null (callers keep their own hard failure)', deadEndpoint.out);

  const scripted = (rows) => {
    let i = 0;
    return { evalJson: async () => ({ value: rows[Math.min(i++, rows.length - 1)] }) };
  };
  const committed = await waitForFixtureDocument(scripted([
    { href: 'about:blank', ready: 'complete', hit: false },
    { href: 'http://127.0.0.1:9/index.html', ready: 'complete', hit: true },
  ]), '127.0.0.1:9/index.html', '#root', { ms: 1_500, every: 10 });
  ok(Boolean(committed), 'the commit gate waits out about:blank and reports the real document', committed);
  ok((await captureWarn(() => waitForFixtureDocument(scripted([{ href: 'http://127.0.0.1:9/index.html', ready: 'loading', hit: true }]),
    '127.0.0.1:9/index.html', '#root', { ms: 80, every: 10 }))).out === null,
    'a still-loading document never counts as committed (boot.js would defer to DOMContentLoaded)');
  ok((await captureWarn(() => waitForFixtureDocument(scripted([{ href: 'http://127.0.0.1:9/index.html', ready: 'complete', hit: false }]),
    '127.0.0.1:9/index.html', '#root', { ms: 80, every: 10 }))).out === null,
    'the fixture marker is required — URL alone would pass on a wiped document');
  let probeTries = 0;
  const flakyClient = {
    evalJson: async () => {
      if (++probeTries < 2) throw new Error('Cannot find context with specified id');
      return { value: { href: 'http://127.0.0.1:9/index.html', ready: 'interactive', hit: true } };
    },
  };
  ok(Boolean(await waitForFixtureDocument(flakyClient, '127.0.0.1:9/index.html', '#root', { ms: 1_500, every: 10 })),
    'a mid-navigation eval failure is retried, not treated as a timeout', probeTries);

  /* ---- harness contract: a waiter timeout must name the page state -----------
   * Both shared waiters return `null`/fallback on exhaustion, so the caller's
   * `ok(Boolean(x), …)` prints nothing about WHY — which is exactly why the
   * `linux-fast` `persist-orphan` page-J timeout (`settings card mounted on page
   * J`) could not be attributed from the log. The gate now warns once on the
   * failure path; these pin the line's content AND that the return value stayed
   * falsy, so instrumentation can never become a false green. */
  const quiet = await captureWarn(() => waitForFixtureDocument(scripted([
    { href: 'http://127.0.0.1:9/index.html', ready: 'complete', hit: true },
  ]), '127.0.0.1:9/index.html', '#root', { ms: 200, every: 10 }));
  ok(Boolean(quiet.out) && quiet.lines.length === 0,
    'the success path stays silent — diagnostics ride the failure path only', quiet.lines);
  const loadingDoc = await captureWarn(() => waitForFixtureDocument(scripted([
    { href: 'http://127.0.0.1:9/index.html', ready: 'loading', hit: true },
  ]), '127.0.0.1:9/index.html', '#root', { ms: 80, every: 10 }));
  ok(loadingDoc.out === null && loadingDoc.lines.length === 1
    && loadingDoc.lines[0].includes('ready":"loading"'),
    'a loading-document timeout still returns null and prints the last probe', loadingDoc.lines);
  const noMarker = await captureWarn(() => waitForFixtureDocument(scripted([
    { href: 'http://127.0.0.1:9/index.html', ready: 'complete', hit: false },
  ]), '127.0.0.1:9/index.html', '#root', { ms: 80, every: 10 }));
  ok(noMarker.out === null && noMarker.lines.length === 1
    && noMarker.lines[0].includes('hit":false') && noMarker.lines[0].includes('"#root"'),
    'the line separates a missing marker from a wrong URL — it names the selector and the probe', noMarker.lines);
  const wrongHref = await captureWarn(() => waitForFixtureDocument(scripted([
    { href: 'about:blank', ready: 'complete', hit: true },
  ]), '127.0.0.1:9/index.html', '#root', { ms: 80, every: 10 }));
  ok(wrongHref.out === null && wrongHref.lines.length === 1
    && wrongHref.lines[0].includes('about:blank'),
    'a never-committed URL is readable straight off the line', wrongHref.lines);
  const deadEval = await captureWarn(() => waitForFixtureDocument(
    { evalJson: async () => { throw new Error('Cannot find context with specified id'); } },
    '127.0.0.1:9/index.html', '#root', { ms: 80, every: 10 }));
  ok(deadEval.out === null && deadEval.lines.length === 1
    && deadEval.lines[0].includes('Cannot find context') && !deadEval.lines[0].includes('probe: null'),
    'a page that answers nothing prints the eval error instead of a bare null probe', deadEval.lines);
  const starvedNamed = await captureWarn(() => waitForPageTarget(
    async () => [blankFirst[0]], 0, { ms: 60, every: 10, urlIncludes: 'never-served' }));
  ok(starvedNamed.out?.id === 'blank' && starvedNamed.lines.length === 1
    && starvedNamed.lines[0].includes('first page as fallback') && starvedNamed.lines[0].includes('about:blank'),
    'a starved URL hunt says it fell back and shows which urls it actually saw', starvedNamed.lines);
  const foundNoExpect = await captureWarn(() => waitForPageTarget(
    async () => [blankFirst[0]], 0, { ms: 60, every: 10 }));
  ok(foundNoExpect.out?.id === 'blank' && foundNoExpect.lines.length === 0,
    'without urlIncludes, handing back the first page is documented behaviour — not logged as a miss', foundNoExpect.lines);
  const blindNoExpect = await captureWarn(() => waitForPageTarget(
    async () => { throw new Error('endpoint down'); }, 0, { ms: 40, every: 10 }));
  ok(blindNoExpect.out === null && blindNoExpect.lines.length === 1
    && blindNoExpect.lines[0].includes('no urlIncludes') && blindNoExpect.lines[0].includes('returning null')
    && blindNoExpect.lines[0].includes('endpoint down'),
    'zero page targets is a miss even without a URL expectation, so no caller is left with a bare timeout', blindNoExpect.lines);

  /* ---- harness contract: the controllable clock really shifts Date.now ------
   * `virtualClockClean()` used to compare ONE native read against the requested
   * offset, so whenever the shifted read and that reference straddled a
   * millisecond boundary the value landed one short and the exact-equality
   * assertion went red while the wrapper was correct (`third-party-provider`,
   * `windows-fast`, run `48315274695`). These drive the emitted source against a
   * scripted clock, so both the old flake and every state the guard must refuse
   * are decided deterministically instead of by a runner's clock luck. */
  const runClock = (setup, realSteps) => {
    let i = 0;
    const clock = { now: () => realSteps[Math.min(i++, realSteps.length - 1)] };
    const ctx = vm.createContext({ window: {}, Date: clock });
    vm.runInContext(setup, ctx);
    return vm.runInContext(virtualClockClean(), ctx);
  };
  const winMs = runClock(virtualClock(40000), [1000, 1000, 1001]);
  ok(winMs.delta === 39999 && winMs.max === 40000,
    'the probe brackets a 1ms straddle exactly as the Windows runner measured it', winMs);
  ok(virtualClockHolds(winMs, 40000), 'a bracketed 1ms straddle still counts as pinned', winMs);
  ok(!(winMs.delta === 40000),
    'the old `delta === offset` form is what flaked — the same probe fails it', winMs);
  ok(virtualClockHolds(runClock(virtualClock(40000), [1000, 1000, 1000]), 40000),
    'a probe that lands dead-on still holds');
  ok(!virtualClockHolds(runClock('window.__zpRealNow = Date.now; window.__zpOff = 40000;',
    [1000, 1000, 1001]), 40000),
    'a leftover __zpOff that never reached Date.now is refused (bracket sits at ~0)');
  ok(!virtualClockHolds(runClock(virtualClock(80000), [1000, 1000, 1000]), 40000),
    'a doubled shift is refused even though it is "more ahead" than requested');
  ok(!virtualClockHolds(runClock(`${virtualClock(40000)} window.__zpOff = 0;`, [1000, 1000, 1000]), 40000),
    'the knob and the measured shift must agree');
  ok(!virtualClockHolds(runClock('window.__zpOff = 40000;', [1000, 1000, 1000]), 40000),
    'no wrapper at all is refused (injected is false)');
  ok(!virtualClockHolds({ injected: true, offset: 40000, delta: 0, max: 60000 }, 40000),
    'a bracket loose enough to contain anything proves nothing (spread > VIRTUAL_CLOCK_SPREAD_MS)');
  const restored = runClock(`${virtualClock(40000)} ${virtualClockRestore()}`, [1000, 1000, 1000]);
  ok(virtualClockRestored(restored), 'restore really hands Date.now back to the page', restored);
  ok(!virtualClockRestored({ injected: false, offset: 40000, delta: 0, max: 0 }),
    'a leaked __zpOff after restore is refused — it would block the next install');
  ok(!virtualClockRestored({ injected: true, offset: 0, delta: 0, max: 0 }),
    'a live wrapper with a zero offset still counts as injected');
}

/* ---- 2. Minimal RFC-6455 mock CDP server + isolated daemon e2e ----------- */
console.log('2. isolated daemon + mock CDP multi-target routing:');
function decodeFrames(buf) {
  const msgs = [];
  let off = 0;
  while (off + 2 <= buf.length) {
    const b1 = buf[off];
    const b2 = buf[off + 1];
    const opcode = b1 & 0x0f;
    const masked = (b2 & 0x80) !== 0;
    let len = b2 & 0x7f;
    let p = off + 2;
    if (len === 126) {
      if (p + 2 > buf.length) break;
      len = buf.readUInt16BE(p);
      p += 2;
    } else if (len === 127) {
      if (p + 8 > buf.length) break;
      len = Number(buf.readBigUInt64BE(p));
      p += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (p + maskLen + len > buf.length) break;
    const mask = masked ? buf.subarray(p, p + 4) : null;
    p += maskLen;
    const payload = Buffer.alloc(len);
    for (let i = 0; i < len; i++) payload[i] = masked ? (buf[p + i] ^ mask[i & 3]) : buf[p + i];
    off = p + len;
    if (opcode === 8) msgs.push({ close: true });
    else if (opcode === 1) msgs.push({ text: payload.toString('utf8') });
  }
  return { msgs, rest: buf.subarray(off) };
}
function encodeTextFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let hdr;
  if (len < 126) {
    hdr = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    hdr = Buffer.alloc(4);
    hdr[0] = 0x81; hdr[1] = 126; hdr.writeUInt16BE(len, 2);
  } else {
    hdr = Buffer.alloc(10);
    hdr[0] = 0x81; hdr[1] = 127; hdr.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([hdr, payload]);
}

{
  const root = mkdtempSync(join(tmpdir(), 'zprism-wft-'));
  const bin = join(root, 'Mock.app', 'Contents', 'MacOS');
  const sessionDir = join(root, 'session');
  const stateDir = join(root, 'state');
  mkdirSync(bin, { recursive: true });
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });

  // Mock ZCode holding a file under sessionDir so detectApp() identifies it.
  // POSIX: a shebang script named ZCode. Windows: node.exe copied to ZCode.exe
  // (Win32_Process reports an image name, not a script name).
  const mock = makeMockZCodeApp(bin, `
const { openSync } = require('node:fs');
const { join } = require('node:path');
process.title = 'ZCode';
const fd = openSync(join(process.env.ZPRISM_SESSION_DIR, 'lock-marker'), 'a');
setInterval(() => {}, 60000);
`);
  writeFileSync(join(root, 'v2-config.json'), JSON.stringify({ provider: { 'builtin:bigmodel-coding-plan': { options: { apiKey: 'dummy' } } } }));
  writeFileSync(join(root, 'config.json'), JSON.stringify({ paused: false, omniModule: 'off', mcpIframe: 'off' }));

  const base = 'file:///Applications/ZCode.app/Contents/Resources/app.asar/out/renderer/index.html';
  const pageState = {
    'main-1': { mountedVer: null, wsConnects: 0, bootEvals: 0, addScripts: 0, unmounts: 0 },
    // Pre-polluted update window (simulating hot-upgrade from 0.9.0 while update popup was open)
    'upd-polluted': { mountedVer: '0.9.0', wsConnects: 0, bootEvals: 0, addScripts: 0, unmounts: 0 },
    // Brand new update window opened after daemon is running
    'upd-fresh': { mountedVer: null, wsConnects: 0, bootEvals: 0, addScripts: 0, unmounts: 0 },
  };
  let activeTargets = [];
  let cdpPort = 0;

  const server = createServer((req, res) => {
    if (req.url === '/json/version') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ Browser: 'mock/1.0', webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort}/devtools/browser/mock` }));
      return;
    }
    if (req.url === '/json/list') {
      res.writeHead(200, { 'content-type': 'application/json' });
      // Put update window FIRST at index 0 to verify daemon doesn't pick it as pages[0]
      res.end(JSON.stringify(activeTargets));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    /* Teardown SIGKILLs the daemon under test; the peer's RST (ECONNRESET on
     * Windows) must not surface as an unhandled 'error' event and crash the
     * suite after every assertion passed (same family as session-follow). */
    socket.on('error', () => {});
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    const tid = (req.url || '').split('/').pop();
    const st = pageState[tid];
    if (st) st.wsConnects++;
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const { msgs, rest } = decodeFrames(buf);
      buf = rest;
      for (const m of msgs) {
        if (m.close) { socket.end(); return; }
        let msg;
        try { msg = JSON.parse(m.text); } catch { continue; }
        let result = {};
        if (msg.method === 'Page.enable') {
          result = {};
        } else if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
          if (st) st.addScripts++;
          result = { identifier: '1' };
        } else if (msg.method === 'Runtime.evaluate') {
          const expr = msg.params?.expression || '';
          let value = null;
          if (!st) {
            value = null;
          } else if (expr.includes('PRISM_VERSION')) {
            st.bootEvals++;
            const vm = /PRISM_VERSION = '([^']+)'/.exec(expr);
            st.mountedVer = vm ? vm[1] : 'unknown';
            value = undefined;
          } else if (expr.includes('delete window.__zprism')) {
            st.unmounts++;
            st.mountedVer = null;
            value = undefined;
          } else if (expr.includes('__zprism-omni-linktarget')) {
            // P1 probe: reads localStorage facts around the __zprism ternary;
            // report the bare shape when unmounted so the daemon injects
            value = st.mountedVer
              ? { version: st.mountedVer, hasOmniMeta: false, theme: { theme: 'prism' }, box: 0, ltSet: true }
              : { bare: true, box: 0, ltSet: true };
          } else if (expr.includes('Boolean(window.__zprism')) {
            value = Boolean(st.mountedVer);
          } else if (expr.includes('sandboxTheme')) {
            value = { theme: 'prism' };
          }
          result = { result: { type: typeof value, value } };
        }
        socket.write(encodeTextFrame(JSON.stringify({ id: msg.id, result })));
      }
    });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', () => { cdpPort = server.address().port; r(); }));
  activeTargets = [
    { id: 'upd-polluted', type: 'page', url: `${base}?restoreSession=false&supportsSettings=false&windowKind=update-status&locale=zh-CN`, webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort}/page/upd-polluted` },
    { id: 'main-1', type: 'page', url: `${base}?restoreSession=true&supportsSettings=true`, webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort}/page/main-1` },
  ];
  writeFileSync(join(sessionDir, 'DevToolsActivePort'), `${cdpPort}\n/devtools/browser/mock\n`);

  const mockApp = spawn(mock.command, [...mock.argsPrefix, '--remote-debugging-port=0'], {
    cwd: root,
    stdio: 'ignore',
    env: { ...process.env, ZPRISM_SESSION_DIR: sessionDir },
  });
  const logFile = join(root, 'daemon.log');
  const out = openSync(logFile, 'a');
  const daemon = spawn(process.execPath, [DAEMON], {
    cwd: root,
    stdio: ['ignore', out, out],
    env: {
      ...process.env,
      ZPRISM_APP_PATH: mock.appPath,
      ZPRISM_SESSION_DIR: sessionDir,
      ZPRISM_STATE_DIR: stateDir,
      ZPRISM_CONFIG: join(root, 'config.json'),
      ZPRISM_V2_CONFIG: join(root, 'v2-config.json'),
      ZPRISM_NO_RELAUNCH: '1',
    },
  });
  closeSync(out);

  try {
    const ready = await waitFor(() => pageState['main-1'].bootEvals >= 1 && pageState['upd-polluted'].unmounts >= 1, 15_000);
    ok(ready, 'daemon injects main-1 and unmounts pre-polluted upd-polluted');
    ok(pageState['main-1'].addScripts === 1 && pageState['main-1'].mountedVer !== null, 'main-1 receives addScript + boot', pageState['main-1']);
    ok(pageState['upd-polluted'].bootEvals === 0 && pageState['upd-polluted'].addScripts === 0 && pageState['upd-polluted'].mountedVer === null, 'upd-polluted is unmounted and never re-injected', pageState['upd-polluted']);

    // Add a fresh update-status target after initial sweep; daemon must not even connect to it.
    activeTargets = [
      { id: 'upd-fresh', type: 'page', url: `${base}?restoreSession=false&supportsSettings=false&windowKind=update-status&locale=zh-CN`, webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort}/page/upd-fresh` },
      { id: 'main-1', type: 'page', url: `${base}?restoreSession=true&supportsSettings=true`, webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort}/page/main-1` },
    ];
    await sleep(4_000);
    ok(pageState['upd-fresh'].wsConnects === 0 && pageState['upd-fresh'].bootEvals === 0 && pageState['upd-fresh'].addScripts === 0, 'new update-status window gets zero CDP WS connections & zero injection', pageState['upd-fresh']);
    const logTxt = readFileSync(logFile, 'utf8');
    ok(logTxt.includes('unmounted stale payload from auxiliary target upd-polluted'), 'daemon logs auxiliary unmount');
    ok(logTxt.includes('targets=1'), 'pushData sees targets=1 (not 2)', logTxt.slice(-1000));
  } finally {
    try { process.kill(daemon.pid, 'SIGKILL'); } catch {}
    try { process.kill(mockApp.pid, 'SIGKILL'); } catch {}
    server.close();
    await rmRf(root);
  }
}

/* ---- 3. Headless Chrome check on boot.js windowKind guard --------------- */
const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP headless Chrome boot.js guard check (Chrome not found)');
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

console.log('3. headless Chrome boot.js windowKind guard:');
{
  const profile = mkdtempSync(join(tmpdir(), 'zprism-wft-chrome-'));
  let portHttp = 0;
  const srv = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html class="dark"><body><div id="root">ok</div></body></html>');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => { portHttp = srv.address().port; r(); }));
  const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
    `http://127.0.0.1:${portHttp}/index.html?restoreSession=false&supportsSettings=false&windowKind=update-status&locale=zh-CN`,
  ]), { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  chrome.stderr.on('data', (c) => { stderr += c; });
  try {
    let cdpPort = 0;
    await waitFor(() => {
      const m = devToolsPortMatch(profile, stderr);
      if (m) { cdpPort = Number(m[1]); return true; }
      return false;
    }, 25_000, 100);
    const t = await waitForPageTarget(listTargets, cdpPort, { ms: 12_000, urlIncludes: 'windowKind=update-status' });
    ok(Boolean(t), 'page target attached for the served URL', `port=${cdpPort}`);
    const c = new CdpClient(t.webSocketDebuggerUrl);
    await c.connect();
    const updDoc = await waitForFixtureDocument(c, 'windowKind=update-status', '#root');
    ok(Boolean(updDoc), 'update-status document committed before boot injection',
      `attached=${JSON.stringify(t.url)} seen=${JSON.stringify(updDoc ? updDoc.href : null)}`);
    if (updDoc) {
      await c.evalJson(BOOT_SRC);
      const updState = await c.evalJson('({ api: !!window.__zprism, hud: !!document.getElementById("zprism-hud"), attr: document.documentElement.getAttribute("data-zprism") })');
      ok(updState.value && updState.value.api === false && updState.value.hud === false && updState.value.attr === null,
        'boot.js refuses to mount in ?windowKind=update-status page', JSON.stringify(updState.value));
    } else {
      console.log('  not evaluated — boot.js refuses to mount in ?windowKind=update-status page (document never committed)');
    }

    await c.send('Page.enable');
    const mainUrl = `http://127.0.0.1:${portHttp}/index.html?restoreSession=true&supportsSettings=true`;
    await c.send('Page.navigate', { url: mainUrl });
    const mainDoc = await waitForFixtureDocument(c, 'restoreSession=true', '#root');
    ok(Boolean(mainDoc), 'main document committed before boot injection', `seen=${JSON.stringify(mainDoc ? mainDoc.href : null)}`);
    if (!mainDoc) {
      console.log('  not evaluated — boot.js mounts normally on main index.html URL (document never committed)');
    } else {
      await c.evalJson(BOOT_SRC);
      const mainState = await c.evalJson('({ api: !!window.__zprism, hud: !!document.getElementById("zprism-hud"), attr: document.documentElement.getAttribute("data-zprism") })');
      ok(mainState.value && mainState.value.api === true && mainState.value.hud === true && mainState.value.attr === 'on',
        'boot.js mounts normally on main index.html URL', JSON.stringify(mainState.value));
    }
    c.close();
  } finally {
    try { process.kill(chrome.pid, 'SIGKILL'); } catch {}
    srv.close();
    await rmRf(profile);
  }
}

/* ---- 4. C1 capability report under a real seam failure ------------------ */
const BROKEN_VER = '9.9.9-cap';
const BROKEN_BOOT = BOOT_SRC.replace(/var PRISM_VERSION = '[^']+';/, `var PRISM_VERSION = '${BROKEN_VER}';`);
console.log('4. headless Chrome capability report when a seam really fails:');
{
  ok(BROKEN_BOOT !== BOOT_SRC, 'test can stamp a distinct PRISM_VERSION into the bundle');
  const profile = mkdtempSync(join(tmpdir(), 'zprism-cap-chrome-'));
  let portHttp = 0;
  const srv = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html class="dark"><body>
      <div data-testid="v4-session-pane-workspace-main" data-session-id="sess_cap1-1111-2222-3333-444444444444">
        <div data-testid="v4-composer"><div class="chat-composer-input-surface">
          <form><div id="form-card"><div data-testid="v4-composer-input" contenteditable="true" role="textbox"></div></div></form>
        </div></div>
      </div></body></html>`);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => { portHttp = srv.address().port; r(); }));
  const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
    `http://127.0.0.1:${portHttp}/index.html`,
  ]), { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  chrome.stderr.on('data', (c) => { stderr += c; });
  const REPORT = `(function(){
     var api = window.__zprism;
     if (!api || typeof api.modules !== 'function' || typeof api.modulesDigest !== 'function') return { missing: true };
     var m = api.modules(), rows = {};
     m.mods.forEach(function (x) { rows[x.id] = x.status + ':' + (x.reason || '-'); });
     return { gen: m.gen, version: m.version, hash: m.hash, attr: document.documentElement.getAttribute('data-zprism'),
       digest: window.__zprism.modulesDigest(), rows: rows,
       hud: !!document.getElementById('zprism-hud'), style: !!document.getElementById('zprism-view-style'),
       thoughtStyle: !!document.getElementById('zprism-thought-style'),
       nodes: document.querySelectorAll('[id^="zprism-"]').length };
   })()`;
  const row = (h, id) => ((h && h.rows && h.rows[id]) || 'absent');
  try {
    let cdpPort = 0;
    await waitFor(() => {
      const mm = devToolsPortMatch(profile, stderr);
      if (mm) { cdpPort = Number(mm[1]); return true; }
      return false;
    }, 25_000, 100);
    const t = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${portHttp}/index.html` });
    const c = new CdpClient(t.webSocketDebuggerUrl);
    await c.connect();
    await c.send('Page.enable');
    ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${portHttp}/index.html`, '[data-testid="v4-composer-input"]')), 'fixture document committed before boot injection');
    await c.evalJson(BOOT_SRC);
    ok(await waitFor(async () => Boolean((await c.evalJson('Boolean(window.__zprism && window.__zprism.modulesDigest)')).value), 8_000, 60), 'boot.js capability report is live before the report assertions');
    const h = (await c.evalJson(REPORT)).value;

    /* ---- healthy mount: nothing blocked, consumers honestly "waiting" ------ */
    ok(h && h.attr === 'on' && h.digest && h.digest.bad.length === 0 && h.digest.ready > 15,
      'healthy mount: report is clean and most capabilities are ready', h && h.digest);
    ok(row(h, 'session') === 'ready:-' && row(h, 'theme') === 'ready:-' && row(h, 'hud') === 'ready:-' && row(h, 'view') === 'ready:-' && row(h, 'thought') === 'ready:-',
      'session/theme/hud/view/thought seams all report ready', h.rows);
    ok(row(h, 'settings') === 'not-applicable:-',
      'settings reads not-applicable off the Appearance route (applicability is never a fault)', row(h, 'settings'));
    ok(row(h, 'vial') === 'waiting:-' && row(h, 'lanes') === 'waiting:-' && row(h, 'compact') === 'waiting:-',
      'data-plane consumers read waiting before the first push, not failed', h.rows);

    /* ---- the real failure: the session attribute observer cannot attach ---- */
    const patched = (await c.evalJson(`(function(){
       var o = MutationObserver.prototype.observe;
       window.__obsOrig = o;
       Object.defineProperty(MutationObserver.prototype, 'observe', {
         configurable: true, writable: true,
         value: function (tgt, opt) {
           if (opt && Array.isArray(opt.attributeFilter) && opt.attributeFilter.indexOf('data-session-id') !== -1) throw new Error('injected');
           return o.apply(this, arguments);
         },
       });
       return typeof MutationObserver.prototype.observe === 'function';
     })()`)).value;
    ok(patched === true, 'session-observer patch applied to the live document', patched);
    await c.evalJson(BROKEN_BOOT); // same document, new generation — no reload
    await waitFor(async () => (await c.evalJson('window.__zpGen')).value === 2, 4_000, 60);
    const b = (await c.evalJson(REPORT)).value;

    ok(row(b, 'session') === 'failed:threw', 'the failing seam records its own outcome (session:failed:threw)', row(b, 'session'));
    ok(row(b, 'thought') === 'failed:blocked:session' && row(b, 'vial') === 'failed:blocked:session' && row(b, 'compact') === 'failed:blocked:session',
      'chains that need the session seam stop and name the cause', [row(b, 'thought'), row(b, 'vial'), row(b, 'compact')]);
    ok(row(b, 'lanes') === 'waiting:-' && row(b, 'theme') === 'ready:-' && row(b, 'hud') === 'ready:-' && row(b, 'view') === 'ready:-',
      'unrelated capabilities keep their own state (no blanket failed)', [row(b, 'lanes'), row(b, 'theme'), row(b, 'hud'), row(b, 'view')]);

    /* double-track: the table must match what the DOM actually holds */
    ok(b.hud === true && b.style === true && b.attr === 'on' && b.thoughtStyle === false,
      'DOM agrees with the table: HUD + gate survive, the blocked subtitle chain never mounted',
      { hud: b.hud, style: b.style, attr: b.attr, thoughtStyle: b.thoughtStyle });
    ok(b.digest && b.digest.bad.length === 4 && b.digest.total === (h.digest || {}).total,
      'daemon digest carries exactly the four stopped chains, same total row count', b.digest);

    /* a partial failure must not look like a stale payload (re-injection storm) */
    ok(b.version === BROKEN_VER && b.hash === h.hash,
      'the broken mount still reports the same version+hash the daemon compares', { got: b.version, hash: b.hash, want: h.hash });
    const n0 = b.nodes;
    await c.evalJson(BROKEN_BOOT); // same bytes: must land on the touch() early return
    await sleep(150);
    const again = (await c.evalJson(REPORT)).value;
    ok(again.gen === b.gen && again.nodes === n0,
      're-eval of the same version+hash allocates nothing new (no remount storm)', { gen: again.gen, want: b.gen, nodes: again.nodes, wantNodes: n0 });

    /* ---- the failure was injectable only: restore the native method -------- */
    const restored = (await c.evalJson(`(function(){
       Object.defineProperty(MutationObserver.prototype, 'observe', { configurable: true, writable: true, value: window.__obsOrig });
       return true;
     })()`)).value;
    await c.evalJson(BOOT_SRC.replace(/var PRISM_VERSION = '[^']+';/, "var PRISM_VERSION = '9.9.9-heal';"));
    await sleep(120);
    const r2 = (await c.evalJson(REPORT)).value;
    ok(restored === true && row(r2, 'session') === 'ready:-' && row(r2, 'thought') === 'ready:-' && r2.digest && r2.digest.bad.length === 0,
      'a new generation with the seam intact heals every blocked chain', row(r2, 'session') + '/' + row(r2, 'thought'));
    c.close();
  } finally {
    try { process.kill(chrome.pid, 'SIGKILL'); } catch {}
    srv.close();
    await rmRf(profile);
  }
}

/* ---- 5. daemon notice dedupe (function extracted from daemon.mjs) -------- */
console.log('5. daemon module-notice dedupe:');
{
  const src = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
  const start = src.indexOf('function noteModuleStates(');
  ok(start >= 0, 'daemon.mjs defines noteModuleStates()');
  const open = start >= 0 ? src.indexOf('{', start) : -1;
  let depth = 0;
  let end = -1;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) { end = i + 1; break; }
  }
  const lines = [];
  const ctx = { moduleNotices: new Map(), log: (...a) => lines.push(a.join(' ')) };
  let run = null;
  try {
    run = vm.runInNewContext(`(${src.slice(start, end)})`, ctx);
  } catch (e) {
    ok(false, 'noteModuleStates() extracts as a callable function', e.message);
  }
  ok(Boolean(run), 'extracted noteModuleStates is callable');
  const digest = (gen, bad) => ({ gen, total: 23, ready: 23 - bad.length, bad });
  run('main-1', digest(7, ['vial:failed:threw']));
  run('main-1', digest(7, ['vial:failed:threw']));
  run('main-1', digest(7, ['vial:failed:threw', 'compact:failed:blocked:session']));
  ok(lines.length === 2, 'the same blocked chain logs once across ticks, a new entry logs on its own', lines);
  run('main-1', digest(7, ['vial:failed:threw', 'compact:failed:blocked:session']));
  ok(lines.length === 2, 'a repeat of the identical set in the same generation adds nothing', lines);
  run('main-1', digest(8, ['vial:failed:threw', 'compact:failed:blocked:session']));
  ok(lines.length === 4 && lines.filter((l) => l.includes('(gen 8)')).length === 2,
    'a new generation re-announces: that is a fresh mount attempt', lines);
  run('main-1', digest(8, []));
  ok(lines.length === 4, 'recovery stays silent (the surface reads the live table)', lines);
  run('other-2', digest(8, ['vial:failed:threw']));
  ok(lines.length === 5 && lines[4].includes('other-2'),
    'notices are per target — one degraded page cannot mute another', lines);
  run('main-1', null);
  run('main-1', { gen: 9 });
  ok(lines.length === 5, 'a page without the capability surface is ignored, not errored', lines);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
