#!/usr/bin/env node
// sandbox-test.mjs — offline + headless-Chrome verification for v0.9.0 MCP
// iframe side injection (target filtering, CdpClient event routing, sandbox
// CSS injection beating inline & :root[data-theme] specificity, theme cycles,
// stock/unmount restoration, sanitization, and Browser-WS Target discovery).
// Zero touch on production ZCode. Usage: node tools/sandbox-test.mjs
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { CdpClient, listTargets, getBrowserWsUrl, sandboxIframeTargets, mainRendererPages, auxiliaryRendererPages } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, rmRf } from './find-chrome.mjs';

const APP_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const SANDBOX_SRC = readFileSync(join(APP_DIR, 'payload', 'sandbox.js'), 'utf8');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const SANDBOX_VER = (SANDBOX_SRC.match(/SANDBOX_VERSION = '([^']+)'/) || [])[1];

let pass = 0;
let fail = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''}`); }
}

async function until(fn, { ms = 10_000, every = 120, label = '', diag = null } = {}) {
  const t0 = Date.now();
  let lastErr;
  while (Date.now() - t0 < ms) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { lastErr = e; }
    await new Promise((r) => setTimeout(r, every));
  }
  /* A timeout on a runner nobody can attach to must name the state it timed out
   * on (LESSONS #27, #24 同族). The dump is best-effort and can never mask the original
   * error — same rule `persist-orphan-test.mjs` follows for its mount waits. */
  let extra = '';
  if (diag) {
    try { extra = ' :: ' + JSON.stringify(await diag()); } catch (e) { extra = ' :: diag unavailable: ' + e.message; }
  }
  throw new Error(`timeout waiting for ${label}${lastErr ? ': ' + lastErr.message : ''}${extra}`);
}

/* One-shot self-report of either side of the OOPIF pair, read on the failure
   path only: document, payload identity on both host and sandbox channels. */
const pageDiag = (c) => async () => (await c.evalJson(`(function () {
  var z = window.__zprism, s = window.__zprismSandbox;
  return {
    ready: document.readyState, href: location.href.slice(-46), vis: document.visibilityState || '?',
    root: Boolean(document.getElementById('root')), styles: document.querySelectorAll('style').length,
    host: z ? { ver: z.version, sandboxTheme: typeof z.sandboxTheme } : null,
    sandbox: s ? { ver: s.version, mounted: Boolean(document.getElementById('zprism-sandbox-style')) } : null,
    gate: window.__zpReloadGate || null
  };
})()`)).value;

/* ---- 1. Pure target filtering & config wiring ---------------------------- */
console.log('1. target filter & static contracts:');
{
  const h64 = 'a'.repeat(64);
  const sample = [
    { id: 'p1', type: 'page', url: 'file:///Applications/ZCode.app/Contents/Resources/app.asar/out/renderer/index.html', webSocketDebuggerUrl: 'ws://127.0.0.1:1/p1' },
    { id: 'p2', type: 'page', url: 'file:///Applications/ZCode.app/Contents/Resources/app.asar/out/renderer/index.html?restoreSession=false&supportsSettings=false&windowKind=update-status&locale=zh-CN', webSocketDebuggerUrl: 'ws://127.0.0.1:1/p2' },
    { id: 'w1', type: 'webview', url: `zcode-sandbox://shell-${h64}/instance/sb-1/`, webSocketDebuggerUrl: 'ws://127.0.0.1:1/w1' },
    { id: 'i1', type: 'iframe', url: `zcode-sandbox://plugin-${h64}/instance/sb-1/index.html`, webSocketDebuggerUrl: 'ws://127.0.0.1:1/i1' },
    { id: 'i2', type: 'iframe', url: 'https://example.com/embed', webSocketDebuggerUrl: 'ws://127.0.0.1:1/i2' },
    { id: 'w2', type: 'webview', url: 'https://z.ai/manage-apikey/subscription', webSocketDebuggerUrl: 'ws://127.0.0.1:1/w2' },
    { id: 'i3', type: 'iframe', url: `zcode-sandbox://plugin-${'b'.repeat(64)}/instance/sb-2/index.html` }, // missing ws url
    { id: 'i4', type: 'iframe', url: 'zcode-sandbox://plugin-short/instance/sb-3/index.html', webSocketDebuggerUrl: 'ws://127.0.0.1:1/i4' },
  ];
  const pages = mainRendererPages(sample);
  const aux = auxiliaryRendererPages(sample);
  const sbs = sandboxIframeTargets(sample);
  ok(pages.length === 1 && pages[0].id === 'p1', 'mainRendererPages matches only main renderer (excludes update-status)');
  ok(aux.length === 1 && aux[0].id === 'p2', 'auxiliaryRendererPages identifies update-status dialog');
  ok(sbs.length === 1 && sbs[0].id === 'i1', 'sandboxIframeTargets matches only zcode-sandbox://plugin-<64hex> iframe with WS', sbs);

  const daemon = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
  ok(daemon.includes('SANDBOX_SOURCE') && daemon.includes('attachToSandboxes'), 'daemon wires sandbox injection');
  ok(daemon.includes('Target.setDiscoverTargets'), 'daemon enables fast target discovery watcher');
  ok(daemon.includes('zprism-sandbox-style'), 'daemon unmount cleans sandbox style');
  ok(daemon.includes('--zprism-sync'), 'daemon unmount cleans --zprism-sync');
  const defCfg = JSON.parse(readFileSync(join(APP_DIR, 'config.default.json'), 'utf8'));
  ok(defCfg.mcpIframe === 'on', 'config.default.json defaults mcpIframe=on');
}

/* ---- 2. Mock-DOM VM unit checks on sandbox.js ---------------------------- */
console.log('2. sandbox.js unit checks (sanitization & idempotency):');
{
  const attrs = new Map();
  const styles = [];
  const makeEl = (tag) => ({
    tagName: tag.toUpperCase(),
    id: '',
    textContent: '',
    isConnected: false,
    setAttribute(k, v) { if (k === 'id') this.id = v; },
    remove() {
      this.isConnected = false;
      const idx = styles.indexOf(this);
      if (idx >= 0) styles.splice(idx, 1);
    },
  });
  const doc = {
    documentElement: {
      setAttribute(k, v) { attrs.set(k, v); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(el) { el.isConnected = true; styles.push(el); },
    },
    createElement(tag) { return makeEl(tag); },
    getElementById(id) { return styles.find((e) => e.id === id) || null; },
    querySelectorAll(sel) {
      const m = /^#(.+)$/.exec(sel);
      return m ? styles.filter((e) => e.id === m[1]) : [];
    },
  };
  const win = { document: doc };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(SANDBOX_SRC, win);
  ok(win.__zprismSandbox && win.__zprismSandbox.version === SANDBOX_VER, 'sandbox mounts API');

  const st1 = win.__zprismSandbox.apply({
    theme: 'forest',
    dark: true,
    sig: 'forest|d|1',
    vars: {
      '--color-brand': '#34d399',
      '--bad-inject': 'red; } body{display:none}',
      'not-a-var': 'blue',
      '--color-background-primary': '#101713',
    },
  });
  ok(st1.theme === 'forest' && st1.activeRules && styles.length === 1, 'apply mounts single style');
  ok(styles[0].textContent.includes('--color-brand:#34d399 !important;') &&
     styles[0].textContent.includes('color-scheme:dark !important;') &&
     !styles[0].textContent.includes('--bad-inject') &&
     !styles[0].textContent.includes('not-a-var'),
  'sanitizes CSS variable keys and values');
  ok(attrs.get('data-zprism-theme') === 'forest', 'sets data-zprism-theme');

  const stCached = win.__zprismSandbox.apply({
    theme: 'forest', dark: true, sig: 'forest|d|1', vars: { '--color-brand': '#34d399' },
  });
  ok(stCached.cached === true, 'identical sig short-circuits apply');

  // Re-eval same version is idempotent
  vm.runInNewContext(SANDBOX_SRC, win);
  ok(styles.length === 1, 'same-version re-eval preserves single style');

  // Switch to none clears rule & attr
  const stNone = win.__zprismSandbox.apply({ theme: 'none', dark: true, sig: 'none|d', vars: {} });
  ok(stNone.theme === 'none' && !stNone.activeRules && !attrs.has('data-zprism-theme'), 'none restores clean root');

  // Unmount removes style + API
  win.__zprismSandbox.apply({ theme: 'ember', dark: false, sig: 'ember|l|1', vars: { '--color-brand': '#d97706' } });
  win.__zprismSandbox.unmount();
  ok(styles.length === 0 && !attrs.has('data-zprism-theme') && !win.__zprismSandbox, 'unmount leaves zero residue');
}

/* ---- 3. Headless Chrome cross-origin OOPIF + boot.js end-to-end ---------- */
const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP headless Chrome OOPIF checks (Chrome binary not found)');
  process.exit(fail ? 1 : 0);
}

console.log('3. headless Chrome OOPIF + boot.js theme bridge:');
let pHost, pChild;
const childHtml = `<!doctype html><html data-theme="dark" style="color-scheme: dark; --color-background-primary: #161616; --color-background-secondary: #202020; --color-background-info: #0f3d3880; --color-text-info: #38bdf8;">
<head><style>
:root[data-theme=dark]{--z-bg:var(--color-background-secondary,#202020);--z-page:var(--color-background-primary,#161616);--z-accent:#60a5fa;--z-agent:#b39dfa;}
body{margin:0;background:var(--z-bg);color:var(--z-agent);}
</style></head><body><div id="app">sandbox child</div></body></html>`;

const hostHtml = (childPort) => `<!doctype html><html class="dark theme-zai-dark">
<head><style>
:root{--color-background:#f8f8f8;--color-panel:#ffffff;--color-surface:#0d0d0d08;--color-primary:#000;--color-primary-foreground:#fff;--color-secondary:#e5e5e5;--color-hover:#0d0d0d0d;--color-accent:#ebf4ff;--color-destructive:#e03131;--color-success:#1e8a3e;--color-warning:#e07b00;--color-foreground:#262626;--color-foreground-subtle:#737373;--color-foreground-subtlest:#a3a3a3;--color-brand:#0d9488;--color-border:#0d0d0d1a;--color-border-hover:#0d0d0d26;--color-card:#fff;--color-card-border:#0d0d0d1a;--color-input:#fff;--color-input-focused:#fff;--color-input-border:#0d0d0d1a;--color-input-border-hover:#0d0d0d26;--color-input-border-focused:#0d0d0d26;--color-selected:#0d0d0d0d;}
html.dark{--color-background:#161616;--color-panel:#202020;--color-surface:#ffffff0d;--color-primary:#fff;--color-primary-foreground:#000;--color-secondary:#363636;--color-hover:#ffffff0d;--color-accent:#1e3a5f;--color-destructive:#ff5c5c;--color-success:#46bf72;--color-warning:#ff8a30;--color-foreground:oklch(97% 0 0);--color-foreground-subtle:#999;--color-foreground-subtlest:#555;--color-brand:#38bdf8;--color-border:#ffffff1a;--color-border-hover:#ffffff26;--color-card:#2b2b2b;--color-card-border:#ffffff1a;--color-input:#2b2b2b;--color-input-focused:#2b2b2b;--color-input-border:#ffffff1a;--color-input-border-hover:#ffffff26;--color-input-border-focused:#ffffff26;--color-selected:#ffffff1a;}
</style></head><body><div id="root">host</div><iframe id="f1" src="http://localhost:${childPort}/frame"></iframe></body></html>`;

const sChild = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(childHtml);
});
const sHost = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(hostHtml(pChild));
});
await new Promise((r) => sChild.listen(0, '127.0.0.1', () => { pChild = sChild.address().port; r(); }));
await new Promise((r) => sHost.listen(0, '127.0.0.1', () => { pHost = sHost.address().port; r(); }));

const profile = mkdtempSync(join(tmpdir(), 'zprism-sandbox-chrome-'));
const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
  `http://127.0.0.1:${pHost}/`,
]), { stdio: ['ignore', 'ignore', 'pipe'] });
const chromeExited = new Promise((r) => chrome.once('exit', r));
let stderrAll = '';
chrome.stderr.on('data', (c) => { stderrAll += c; });

try {
  const port = await until(() => {
    const m = devToolsPortMatch(profile, stderrAll);
    return m ? Number(m[1]) : null;
  }, { ms: 25_000, label: 'headless chrome port' });

  const bwsUrl = await until(() => getBrowserWsUrl(port), { ms: 25_000, every: 120, label: 'browser WS url' });
  ok(Boolean(bwsUrl), 'getBrowserWsUrl returns browser WS');

  // Verify Browser-WS Target.setDiscoverTargets event routing via CdpClient
  const browserClient = new CdpClient(bwsUrl);
  await browserClient.connect();
  const seenTargets = [];
  browserClient.on('Target.targetCreated', (p) => { if (p?.targetInfo) seenTargets.push(p.targetInfo); });
  await browserClient.send('Target.setDiscoverTargets', { discover: true });

  const targets = await until(async () => {
    const t = await listTargets(port);
    const hp = t.find((x) => x.type === 'page' && (x.url || '').includes(`127.0.0.1:${pHost}`));
    const cf = t.find((x) => x.type === 'iframe' && (x.url || '').includes(`localhost:${pChild}`));
    return hp && cf ? { hp, cf } : null;
  }, { label: 'host page and OOPIF target', diag: async () => (await listTargets(port)).map((x) => x.type + ':' + String(x.url || '').slice(-40)) });

  // Target.targetCreated arrives asynchronously over the browser WS and may trail
  // the HTTP /json/list poll above by a few ticks under CI CPU contention.
  const sawIframeEvent = await until(
    () => seenTargets.some((t) => t.type === 'iframe'),
    { ms: 3_000, every: 40, label: 'OOPIF Target.targetCreated event' },
  ).catch(() => false);
  ok(sawIframeEvent, 'Target.setDiscoverTargets delivers OOPIF targetCreated event', seenTargets.map((t) => t.type));

  const hostClient = new CdpClient(targets.hp.webSocketDebuggerUrl);
  const childClient = new CdpClient(targets.cf.webSocketDebuggerUrl);
  await hostClient.connect();
  await childClient.connect();

  // Boot main payload in host page & install sandbox payload in OOPIF
  await until(async () => (await hostClient.evalJson(`document.readyState !== 'loading' && Boolean(document.getElementById('root'))`)).value === true, { label: 'host page DOM ready', diag: pageDiag(hostClient) });
  const bootRes = await hostClient.evalJson(BOOT_SRC);
  await until(async () => (await hostClient.evalJson(`Boolean(window.__zprism && window.__zprism.sandboxTheme)`)).value === true, { label: 'boot.js mounted in host', diag: pageDiag(hostClient) });
  ok(!bootRes.error, 'boot.js runs cleanly in host', bootRes.error);

  // Attach MutationObserver on host style to prove --zprism-sync wakes ZCode's native Gen-UI/Extension observer
  await hostClient.evalJson(`(function(){
    window.__syncObsHits = 0;
    new MutationObserver(function(){ window.__syncObsHits++; }).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  })()`);

  const id = await childClient.addScriptOnNewDocument(SANDBOX_SRC);
  ok(Boolean(id), 'addScriptOnNewDocument works on OOPIF iframe target');
  const sbBoot = await childClient.evalJson(SANDBOX_SRC);
  ok(!sbBoot.error, 'sandbox.js evals cleanly on OOPIF iframe', sbBoot.error);

  const readChildVars = async () => (await childClient.evalJson(`(function(){
    var cs = getComputedStyle(document.documentElement);
    return {
      attr: document.documentElement.getAttribute('data-zprism-theme'),
      bgPrimary: cs.getPropertyValue('--color-background-primary').trim(),
      bgSecondary: cs.getPropertyValue('--color-background-secondary').trim(),
      textInfo: cs.getPropertyValue('--color-text-info').trim(),
      zAgent: cs.getPropertyValue('--z-agent').trim(),
      zAccent: cs.getPropertyValue('--z-accent').trim(),
      genPrimary: cs.getPropertyValue('--gen-ui-primary').trim(),
      scheme: cs.colorScheme
    };
  })()`)).value;

  // Forest dark: overrides inline #161616/#38bdf8 AND :root[data-theme=dark] --z-agent:#b39dfa
  await hostClient.evalJson(`window.__zprism.setScopeTheme('dark', 'forest')`);
  const forestSnap = (await hostClient.evalJson('window.__zprism.sandboxTheme()')).value;
  ok(forestSnap.theme === 'forest' && forestSnap.dark === true && forestSnap.vars['--color-background-primary'] === '#101713', 'boot sandboxTheme() builds forest dark snapshot', forestSnap);
  await childClient.evalJson(`window.__zprismSandbox.apply(${JSON.stringify(forestSnap)})`);
  const vForest = await readChildVars();
  ok(vForest.attr === 'forest' && vForest.bgPrimary === '#101713' && vForest.textInfo === '#34d399' && vForest.zAgent === '#34d399' && vForest.zAccent === '#34d399',
    'forest overrides inline host vars and hardcoded :root[data-theme=dark] tokens', vForest);

  // Ember dark
  await hostClient.evalJson(`window.__zprism.setScopeTheme('dark', 'ember')`);
  const emberSnap = (await hostClient.evalJson('window.__zprism.sandboxTheme()')).value;
  await childClient.evalJson(`window.__zprismSandbox.apply(${JSON.stringify(emberSnap)})`);
  const vEmber = await readChildVars();
  ok(vEmber.attr === 'ember' && vEmber.bgPrimary === '#191411' && vEmber.textInfo === '#f59e0b' && vEmber.zAgent === '#f59e0b',
    'ember switches live inside OOPIF', vEmber);

  // Light flip + light scope (prism light)
  await hostClient.evalJson(`document.documentElement.classList.remove('dark'); window.__zprism.setScopeTheme('light', 'ember');`);
  const emberLightSnap = (await hostClient.evalJson('window.__zprism.sandboxTheme()')).value;
  await childClient.evalJson(`window.__zprismSandbox.apply(${JSON.stringify(emberLightSnap)})`);
  const vEmberLight = await readChildVars();
  ok(vEmberLight.attr === 'ember' && vEmberLight.dark !== true && vEmberLight.bgPrimary === '#f6f1ea' && vEmberLight.textInfo === '#d97706' && vEmberLight.scheme === 'light',
    'light scope ember applies light palette & color-scheme', vEmberLight);

  // None (stock) restores original inline & stylesheet values
  await hostClient.evalJson(`document.documentElement.classList.add('dark'); window.__zprism.setScopeTheme('dark', 'none');`);
  const noneSnap = (await hostClient.evalJson('window.__zprism.sandboxTheme()')).value;
  await childClient.evalJson(`window.__zprismSandbox.apply(${JSON.stringify(noneSnap)})`);
  const vNone = await readChildVars();
  ok(vNone.attr === null && vNone.bgPrimary === '#161616' && vNone.textInfo === '#38bdf8' && vNone.zAgent === '#b39dfa',
    'stock (none) cleanly restores original inline + stylesheet values', vNone);

  // Host style MutationObserver woke on theme changes
  const obsHits = (await hostClient.evalJson('window.__syncObsHits')).value;
  ok(obsHits >= 3, 'theme transitions wake host style MutationObserver for native Gen-UI/Extension sync', obsHits);

  // Navigate/reload child frame to prove addScriptOnNewDocument re-runs on OOPIF reload.
  // Gate the reload: a busy runner can defer the commit, so "sandbox mounted"
  // would otherwise pass on the OLD document (which already has it mounted).
  await childClient.evalJson('window.__zpReloadGate = (Date.now() + Math.random()).toString(); location.reload();');
  await until(async () => {
    const r = await childClient.evalJson(`(!window.__zpReloadGate) && Boolean(window.__zprismSandbox && window.__zprismSandbox.version)`);
    return r?.value === true;
  }, { label: 'OOPIF reload persist script', diag: pageDiag(childClient) });
  ok(true, 'addScriptOnNewDocument persists across OOPIF reload');

  // Unmount cleanup
  await childClient.evalJson('window.__zprismSandbox.unmount()');
  const afterUnmount = (await childClient.evalJson(`({
    api: typeof window.__zprismSandbox,
    style: document.querySelectorAll('#zprism-sandbox-style').length,
    attr: document.documentElement.getAttribute('data-zprism-theme')
  })`)).value;
  ok(afterUnmount.api === 'undefined' && afterUnmount.style === 0 && afterUnmount.attr === null, 'OOPIF unmount leaves zero residue', afterUnmount);

  hostClient.close();
  childClient.close();
  browserClient.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  await Promise.race([chromeExited, new Promise((r) => setTimeout(r, 2000))]);
  sHost.close();
  sChild.close();
  await rmRf(profile); // try/catch rmSync would silently leak on ENOTEMPTY
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
