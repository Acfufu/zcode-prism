#!/usr/bin/env node
// window-filter-test.mjs — isolated regression for excluding ZCode's auxiliary
// windows (e.g. ?windowKind=update-status) from CDP attachment & boot.js mount.
// Zero touch on production ZCode. Usage: node tools/window-filter-test.mjs
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainRendererUrl, mainRendererPages, auxiliaryRendererPages, CdpClient, listTargets } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, makeMockZCodeApp, rmRf, waitForPageTarget } from './find-chrome.mjs';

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
    const t = await waitForPageTarget(listTargets, cdpPort);
    const c = new CdpClient(t.webSocketDebuggerUrl);
    await c.connect();
    await waitFor(async () => String((await c.evalJson('location.href')).value || '').includes('windowKind=update-status'), 5_000, 50);
    await c.evalJson(BOOT_SRC);
    const updState = await c.evalJson('({ api: !!window.__zprism, hud: !!document.getElementById("zprism-hud"), attr: document.documentElement.getAttribute("data-zprism") })');
    ok(updState.value && updState.value.api === false && updState.value.hud === false && updState.value.attr === null,
      'boot.js refuses to mount in ?windowKind=update-status page', JSON.stringify(updState.value));

    await c.send('Page.enable');
    await c.send('Page.navigate', { url: `http://127.0.0.1:${portHttp}/index.html?restoreSession=true&supportsSettings=true` });
    await sleep(500);
    await c.evalJson(BOOT_SRC);
    const mainState = await c.evalJson('({ api: !!window.__zprism, hud: !!document.getElementById("zprism-hud"), attr: document.documentElement.getAttribute("data-zprism") })');
    ok(mainState.value && mainState.value.api === true && mainState.value.hud === true && mainState.value.attr === 'on',
      'boot.js mounts normally on main index.html URL', mainState.value);
    c.close();
  } finally {
    try { process.kill(chrome.pid, 'SIGKILL'); } catch {}
    srv.close();
    await rmRf(profile);
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
