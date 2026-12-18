#!/usr/bin/env node
// sandbox-test.mjs — offline + headless-Chrome verification for v0.9.0 MCP
// iframe side injection (target filtering, CdpClient event routing, sandbox
// CSS injection beating inline & :root[data-theme] specificity, theme cycles,
// stock/unmount restoration, sanitization, and Browser-WS Target discovery).
// Zero touch on production ZCode. Usage: node tools/sandbox-test.mjs
import { readFileSync, mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync, openSync, closeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import vm from 'node:vm';
import { CdpClient, listTargets, getBrowserWsUrl, sandboxIframeTargets, mainRendererPages, auxiliaryRendererPages } from '../cdp.mjs';
import { OmniGateway } from '../omni.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, makeMockZCodeApp, rmRf } from './find-chrome.mjs';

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
  // event-driven sandbox theme sync replaced the 800ms poll
  const daemonCode = daemon.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  ok(!/\b(pollSandboxTheme|syncSandboxThemeTimer|sandboxThemeTimer|sandboxThemeChecking|lastMainPageWsUrl)\b/.test(daemonCode),
    'daemon has no sandbox-theme timer/poll symbols left');
  ok(!/setInterval\([^;\n]*\b800\b/.test(daemonCode), 'daemon schedules no 800ms interval');
  ok(daemon.includes('sandboxTheme: sandboxThemeProvider') && /async function sandboxThemeProvider\(snap\)/.test(daemon),
    'daemon wires the event-driven sandboxThemeProvider into the gateway');
  ok(/lastThemeSnapshot\.sig === snap\.sig/.test(daemon) && /if \(sandboxInjected\.size > 0\) await syncSandboxesNow\(\)/.test(daemon),
    'daemon provider dedupes unchanged sigs and pushes changed ones to attached sandboxes');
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

  // Event-driven sandbox theme sync: replacing the daemon's 800ms poll, every
  // theme change best-effort POSTs the fresh snapshot to the local gateway
  // (POST /api/sandbox-theme) — dedupe by sig, silent on failure, resend when
  // omni meta arrives. Exercised against a real OmniGateway with the same
  // provider seam the daemon injects.
  const themePosts = [];
  const themeGw = new OmniGateway({
    sandboxTheme: async (snap) => { themePosts.push(snap); return { updated: true }; },
  });
  const themeGwInfo = await themeGw.start();
  try {
    ok(themePosts.length === 0, 'theme switches with no omni meta emit no POST', themePosts.length);

    // meta arrival resends the current snapshot (covers boot-before-meta ordering)
    const beforeMeta = (await hostClient.evalJson('window.__zprism.sandboxTheme()')).value;
    const metaRes = await hostClient.evalJson(`window.__zprism.omni.setMeta(${JSON.stringify({ baseUrl: themeGwInfo.baseUrl, token: themeGwInfo.token })})`);
    await until(() => themePosts.some((p) => p.sig === beforeMeta.sig), { ms: 5_000, every: 40, label: 'sandbox-theme POST on meta arrival' });
    const firstPost = themePosts.find((p) => p.sig === beforeMeta.sig);
    ok(metaRes.value === 'ready' && firstPost && firstPost.theme === beforeMeta.theme && firstPost.dark === beforeMeta.dark &&
       JSON.stringify(firstPost.vars) === JSON.stringify(beforeMeta.vars),
      'meta arrival posts the current snapshot matching sandboxTheme()', { meta: metaRes.value, sig: beforeMeta.sig });

    // setTheme → one POST carrying the full snapshot whose sig matches readback
    await hostClient.evalJson(`window.__zprism.setTheme('forest')`);
    const forestNow = (await hostClient.evalJson('window.__zprism.sandboxTheme()')).value;
    await until(() => themePosts.some((p) => p.sig === forestNow.sig), { ms: 5_000, every: 40, label: 'sandbox-theme POST on setTheme(forest)' });
    const forestPost = themePosts.find((p) => p.sig === forestNow.sig);
    ok(forestPost && forestPost.sig === forestNow.sig && forestPost.theme === 'forest' && forestPost.dark === true &&
       forestPost.vars['--color-background-primary'] === '#101713' && JSON.stringify(forestPost).length < 32 * 1024,
      'setTheme(forest) posts the full dark snapshot under the 32KB cap', { sig: forestNow.sig, bytes: JSON.stringify(forestPost).length });

    // repeat unchanged theme → no repost (sig dedupe)
    const countAfterForest = themePosts.length;
    await hostClient.evalJson(`window.__zprism.setTheme('forest')`);
    await new Promise((r) => setTimeout(r, 250)); // allow a would-be duplicate loopback POST to land
    ok(themePosts.length === countAfterForest, 'repeat unchanged theme does not repost (sig dedupe)', { before: countAfterForest, after: themePosts.length });

    // host dark→light flip goes through the class MutationObserver → applyTheme → POST
    await hostClient.evalJson(`document.documentElement.classList.remove('dark')`);
    const lightNow = await until(async () => {
      const s = (await hostClient.evalJson('window.__zprism.sandboxTheme()')).value;
      return s && s.dark === false && themePosts.some((p) => p.sig === s.sig) ? s : null;
    }, { ms: 5_000, every: 60, label: 'sandbox-theme POST on host dark→light flip' });
    ok(Boolean(lightNow) && themePosts.some((p) => p.sig === lightNow.sig && p.dark === false && p.theme === 'forest'),
      'host dark→light flip posts a new snapshot', { sig: lightNow && lightNow.sig });
    await hostClient.evalJson(`document.documentElement.classList.add('dark')`);
    const backDark = await until(async () => {
      const s = (await hostClient.evalJson('window.__zprism.sandboxTheme()')).value;
      if (!s || s.dark !== true) return null;
      // the earlier dark-forest POST + the one this flip must add (count 2)
      return themePosts.filter((p) => p.sig === s.sig).length >= 2 ? s : null;
    }, { ms: 5_000, every: 60, label: 'sandbox-theme POST on host light→dark flip' });
    ok(Boolean(backDark) && backDark.sig === forestNow.sig, 'host light→dark flip posts the restored dark snapshot again', { sig: backDark && backDark.sig });

    // unreachable gateway: theme change still succeeds, no toast / no throw
    const postsBeforeDead = themePosts.length;
    const deadMeta = await hostClient.evalJson(`window.__zprism.omni.setMeta(${JSON.stringify({ baseUrl: 'http://127.0.0.1:65534', token: 'f'.repeat(64) })})`);
    const deadRes = await hostClient.evalJson(`window.__zprism.setTheme('prism')`);
    const deadSnap = (await hostClient.evalJson('window.__zprism.sandboxTheme()')).value;
    await new Promise((r) => setTimeout(r, 300)); // let the failed fetch reject and clear the dedupe key
    const deadToast = (await hostClient.evalJson(`(function(){ var t = document.getElementById('zprism-omni-toast'); return t ? t.classList.contains('show') : false; })()`)).value;
    ok(deadMeta.value === 'ready' && deadRes.value === 'prism' && !deadRes.error && deadSnap.theme === 'prism' &&
       themePosts.length === postsBeforeDead && deadToast !== true,
      'unreachable gateway: theme change still succeeds and never surfaces a toast',
      { deadRes, posts: themePosts.length, toast: deadToast });

    // omni meta (re)push resends the current snapshot → recovers a failed delivery
    const prismNow = (await hostClient.evalJson('window.__zprism.sandboxTheme()')).value;
    await hostClient.evalJson(`window.__zprism.omni.setMeta(${JSON.stringify({ baseUrl: themeGwInfo.baseUrl, token: themeGwInfo.token })})`);
    const recovered = await until(() => themePosts.find((p) => p.sig === prismNow.sig), { ms: 5_000, every: 40, label: 'sandbox-theme POST resend after meta re-push' });
    ok(Boolean(recovered) && recovered.theme === 'prism', 'meta re-push resends the current snapshot (recovers a failed delivery)', { sig: prismNow.sig });

    // cleared meta → theme changes go back to silent
    await hostClient.evalJson('window.__zprism.omni.setMeta(null)');
    const postsBeforeNull = themePosts.length;
    await hostClient.evalJson(`window.__zprism.setTheme('forest')`);
    await new Promise((r) => setTimeout(r, 250));
    const nullSnap = (await hostClient.evalJson('window.__zprism.sandboxTheme()')).value;
    ok(themePosts.length === postsBeforeNull && nullSnap && nullSnap.theme === 'forest',
      'cleared omni meta stops theme POSTs', { before: postsBeforeNull, after: themePosts.length, theme: nullSnap && nullSnap.theme });
  } finally {
    await themeGw.stop();
  }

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

/* ---- 4. Daemon event path over mock CDP ---------------------------------- */
console.log('4. daemon sandbox-theme event path (mock CDP):');
{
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
    if (len < 126) hdr = Buffer.from([0x81, len]);
    else if (len < 65536) { hdr = Buffer.alloc(4); hdr[0] = 0x81; hdr[1] = 126; hdr.writeUInt16BE(len, 2); }
    else { hdr = Buffer.alloc(10); hdr[0] = 0x81; hdr[1] = 127; hdr.writeBigUInt64BE(BigInt(len), 2); }
    return Buffer.concat([hdr, payload]);
  }
  const extractJsonAt = (expr, idx) => {
    if (expr[idx] !== '{') return null;
    let depth = 0, inStr = false, esc = false;
    for (let i = idx; i < expr.length; i++) {
      const ch = expr[i];
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (!depth) return expr.slice(idx, i + 1); }
    }
    return null;
  };
  const BOOT_VER = (BOOT_SRC.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
  const mkSnap = (sig, theme, dark, vars) => ({ theme, dark, scopes: { dark: theme, light: theme }, sig, vars });
  const seedSnap = mkSnap('prism|d|seed', 'prism', true, { '--color-brand': '#2dd4bf' });
  const state = { lease: false, themeSnap: seedSnap, sandboxSig: '', meta: null, applied: [] };
  let cdpPort = 0;
  let activeTargets = [];
  const server = createServer((req, res) => {
    if (req.url === '/json/version') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ Browser: 'mock/1.0', webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort}/devtools/browser/mock` }));
      return;
    }
    if (req.url === '/json/list') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(activeTargets));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  server.on('upgrade', (req, socket) => {
    socket.on('error', () => {});
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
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
        if (msg.method === 'Page.enable' || msg.method === 'Page.removeScriptToEvaluateOnNewDocument') {
          result = {};
        } else if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
          result = { identifier: '1' };
        } else if (msg.method === 'Runtime.evaluate') {
          const expr = msg.params?.expression || '';
          let value;
          if (expr.includes('__zprism-omni-linktarget')) {
            value = state.lease ? { lease: true }
              : { version: BOOT_VER, sid: null, hasOmniMeta: !!state.meta, customCssRev: null,
                  theme: state.themeSnap, mods: null, box: 0, ltSet: true };
          } else if (expr.includes('.omni.setMeta(')) {
            const raw = extractJsonAt(expr, expr.indexOf('.omni.setMeta(') + '.omni.setMeta('.length);
            if (raw) { try { state.meta = JSON.parse(raw); } catch {} }
          } else if (expr.includes('__zprismSandbox.state()')) {
            value = { version: SANDBOX_VER, styleMounted: state.sandboxSig !== '', sig: state.sandboxSig, activeRules: state.sandboxSig !== '' };
          } else if (expr.includes('__zprismSandbox.apply(')) {
            const raw = extractJsonAt(expr, expr.indexOf('__zprismSandbox.apply(') + '__zprismSandbox.apply('.length);
            if (raw) {
              try {
                const snap = JSON.parse(raw);
                state.applied.push(snap);
                state.sandboxSig = snap.sig;
              } catch {}
            }
          } else if (expr.includes('__zprism-cfg-outbox')) {
            value = [];
          }
          result = { result: { type: typeof value, value } };
        }
        socket.write(encodeTextFrame(JSON.stringify({ id: msg.id, result })));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => { cdpPort = server.address().port; r(); }));
  {
    const pageBase = 'file:///Applications/ZCode.app/Contents/Resources/app.asar/out/renderer/index.html';
    activeTargets = [
      { id: 'main-1', type: 'page', url: `${pageBase}?restoreSession=true&supportsSettings=true`, webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort}/page/main-1` },
      { id: 'sb-1', type: 'iframe', url: `zcode-sandbox://plugin-${'a'.repeat(64)}/instance/sb-1/index.html`, webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort}/iframe/sb-1` },
    ];
  }

  const root = mkdtempSync(join(tmpdir(), 'zprism-theme-daemon-'));
  const bin = join(root, 'Mock.app', 'Contents', 'MacOS');
  const sessionDir = join(root, 'session');
  const stateDir = join(root, 'state');
  mkdirSync(bin, { recursive: true });
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  const mock = makeMockZCodeApp(bin, `
const { openSync } = require('node:fs');
const { join } = require('node:path');
process.title = 'ZCode';
const fd = openSync(join(process.env.ZPRISM_SESSION_DIR, 'lock-marker'), 'a');
setInterval(() => {}, 60000);
`);
  writeFileSync(join(root, 'v2-config.json'), JSON.stringify({ provider: { 'builtin:bigmodel-coding-plan': { options: { apiKey: 'dummy' } } } }));
  writeFileSync(join(root, 'config.json'), JSON.stringify({ paused: false, omniModule: 'on', mcpIframe: 'on' }));
  writeFileSync(join(sessionDir, 'DevToolsActivePort'), `${cdpPort}\n/devtools/browser/mock\n`);
  const dbPath = join(root, 'usage.sqlite');
  const dbw = new DatabaseSync(dbPath);
  dbw.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT, time_updated INTEGER);
    CREATE TABLE session_runtime_presence (session_id TEXT PRIMARY KEY);
    CREATE TABLE model_usage (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, turn_id TEXT, query_source TEXT,
      provider_id TEXT, model_id TEXT, status TEXT, started_at INTEGER,
      first_token_at INTEGER, completed_at INTEGER, duration_ms INTEGER,
      time_to_first_token_ms INTEGER, input_tokens INTEGER, output_tokens INTEGER,
      reasoning_tokens INTEGER, cache_creation_input_tokens INTEGER, cache_read_input_tokens INTEGER
    );
  `);
  dbw.close();

  const logFile = join(root, 'daemon.log');
  const out = openSync(logFile, 'a');
  const mockApp = spawn(mock.command, [...mock.argsPrefix, '--remote-debugging-port=0'], {
    cwd: root, stdio: 'ignore', env: { ...process.env, ZPRISM_SESSION_DIR: sessionDir },
  });
  const daemon = spawn(process.execPath, [join(APP_DIR, 'daemon.mjs')], {
    cwd: root,
    stdio: ['ignore', out, out],
    env: {
      ...process.env,
      ZPRISM_APP_PATH: mock.appPath,
      ZPRISM_SESSION_DIR: sessionDir,
      ZPRISM_STATE_DIR: stateDir,
      ZPRISM_CONFIG: join(root, 'config.json'),
      ZPRISM_V2_CONFIG: join(root, 'v2-config.json'),
      ZPRISM_USAGE_DB: dbPath,
      ZPRISM_NO_RELAUNCH: '1',
    },
  });
  try {
    const gotSeed = await until(() => state.meta && state.applied.some((s) => s.sig === seedSnap.sig), {
      ms: 25_000, every: 120, label: 'daemon attach + seed sandbox apply',
      diag: () => ({ meta: Boolean(state.meta), applied: state.applied.map((s) => s.sig), log: readFileSync(logFile, 'utf8').slice(-400) }),
    }).catch(() => false);
    ok(Boolean(gotSeed) && /^http:\/\/127\.0\.0\.1:\d+$/.test(state.meta?.baseUrl || '') && /^[a-f0-9]{64}$/.test(state.meta?.token || ''),
      'daemon pushes gateway meta and applies the seed theme to the sandbox target', { hasMeta: Boolean(state.meta), applied: state.applied.map((s) => s.sig) });

    if (gotSeed) {
      // Lease the main-page probe so periodic ticks cannot race the event phase
      // (mirrors TEST_LEASE_EXPR in live suites; ticks then only run the
      // existing syncSandboxesNow pass with the cached snapshot).
      state.lease = true;
      const sUrl = `${state.meta.baseUrl}/api/sandbox-theme`;
      const postSnap = (snap) => fetch(sUrl, {
        method: 'POST',
        headers: { 'x-zprism-token': state.meta.token, 'content-type': 'application/json' },
        body: JSON.stringify(snap),
      });
      const forest = mkSnap('forest|d|evt1', 'forest', true, { '--color-background-primary': '#101713' });
      const r1 = await postSnap(forest);
      const b1 = await r1.json();
      await until(() => state.applied.some((s) => s.sig === forest.sig), { ms: 8_000, every: 60, label: 'event push applies forest to sandbox' });
      const appliedForest = state.applied.find((s) => s.sig === forest.sig);
      ok(r1.status === 200 && b1.ok === true && b1.updated === true && appliedForest &&
         appliedForest.theme === 'forest' && appliedForest.vars['--color-background-primary'] === '#101713',
        'POST /api/sandbox-theme pushes the changed snapshot into the sandbox iframe',
        { status: r1.status, body: b1, applied: state.applied.map((s) => s.sig) });

      const r2 = await postSnap(forest);
      const b2 = await r2.json();
      ok(r2.status === 200 && b2.ok === true && b2.updated === false && b2.ignored === false,
        'same sig again → 200 updated:false (daemon dedupes unchanged snapshots)', { status: r2.status, body: b2 });

      const ember = mkSnap('ember|d|evt2', 'ember', true, { '--color-background-primary': '#191411' });
      const r3 = await postSnap(ember);
      const b3 = await r3.json();
      await until(() => state.applied.some((s) => s.sig === ember.sig), { ms: 8_000, every: 60, label: 'event push applies ember to sandbox' });
      const sigs = state.applied.map((s) => s.sig);
      ok(r3.status === 200 && b3.updated === true &&
         sigs.filter((s) => s === forest.sig).length === 1 && sigs.filter((s) => s === ember.sig).length === 1 &&
         sigs.indexOf(forest.sig) < sigs.indexOf(ember.sig),
        'changed sig pushes once; duplicate push never re-applies (ordered, no repeats)', sigs);

      const logTail = readFileSync(logFile, 'utf8');
      ok(!logTail.includes('sandbox theme poll error') && !logTail.includes(state.meta.token),
        'daemon log carries no poll errors and never leaks the gateway token', logTail.slice(-200));
    }
  } finally {
    try { process.kill(daemon.pid, 'SIGKILL'); } catch {}
    try { process.kill(mockApp.pid, 'SIGKILL'); } catch {}
    try { closeSync(out); } catch {}
    server.close();
    await rmRf(root);
  }
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
