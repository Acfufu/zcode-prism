#!/usr/bin/env node
// persist-orphan-test.mjs — tech-debt #6 closure: orphan persist-script
// neutralization + fresh-generation persist-script claim contracts.
//
// After a daemon kickstart the previous process's Page.addScriptToEvaluateOnNewDocument
// registrations are unreachable (CDP has no enumeration), so every new document
// used to first mount the ORPHAN's stale payload and stay on it until the
// daemon's next poll healed the live document. Two changes close this:
//   1. daemon.mjs claims its own persist-script even when the live mount already
//      matches the current version (fresh process over a mounted target);
//   2. boot.js entry guard: same version → touch (unchanged); stale version →
//      zpSweepStale() + fresh boot, so orphans neutralize at document-load time.
//
// Sections 1-2 are static contract checks (no browser). Section 3 runs a real
// headless Chrome: a fake stale-generation orphan persist-script + the current
// boot.js are registered in order, navigation replays the orphan scenario, and
// the same-version double-registration idempotency is asserted. Zero touch on
// production ZCode. Usage: node tools/persist-orphan-test.mjs
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets, getBrowserWsUrl } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, rmRf } from './find-chrome.mjs';

const APP_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const BOOT_VER = (BOOT_SRC.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
const DAEMON_SRC = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');

let pass = 0;
let fail = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''}`); }
}

async function until(fn, { ms = 15_000, every = 120, label = '', diag = null } = {}) {
  const t0 = Date.now();
  let lastErr;
  while (Date.now() - t0 < ms) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { lastErr = e; }
    await new Promise((r) => setTimeout(r, every));
  }
  /* A mount timeout on a runner you cannot attach to is only worth the red if it
   * names the page state (LESSONS #27, #24 同族：instrument before guessing). Best-effort:
   * a dump that itself throws must never mask the original timeout. */
  let extra = '';
  if (diag) {
    try { extra = ' :: ' + JSON.stringify(await diag()); } catch (e) { extra = ' :: diag unavailable: ' + e.message; }
  }
  throw new Error(`timeout waiting for ${label}${lastErr ? ': ' + lastErr.message : ''}${extra}`);
}

/* One-shot self-report of a fixture page, used ONLY to decorate a timeout:
 * document, generation stamp, payload identity, and the three capability rows
 * this suite's mount waits actually depend on. */
const pageReport = (c) => async () => (await c.evalJson(`(function () {
  var z = window.__zprism, caps = null;
  try {
    if (z && typeof z.modules === 'function') {
      var rows = {};
      z.modules().mods.forEach(function (x) { rows[x.id] = x.status + ':' + (x.reason || '-'); });
      caps = { settings: rows.settings, view: rows.view, hud: rows.hud };
    }
  } catch (e) { caps = 'modules() threw: ' + e.message; }
  return {
    ready: document.readyState, href: location.href.slice(-40),
    vis: document.visibilityState || '?',
    gen: (typeof window.__zpGen === 'number') ? window.__zpGen : null,
    mounted: !!z, ver: z ? z.version : null, hash: z ? z.hash : null,
    seam: !!document.getElementById('fixture-settings-page'),
    card: !!document.getElementById('zprism-settings-card'),
    res: !!window.__zpRes,
    ivs: window.__zpRes ? window.__zpRes.intervals.size : null,
    styles: document.querySelectorAll('style').length,
    caps: caps
  };
})()`)).value;

/* Stamp the live document before evalJson('location.reload()'), then wait for
 * the stamp to disappear plus readyState/body. A busy runner can defer the
 * reload commit past the first until() poll (12ms), so conditions like
 * "DOM ready" pass on the OLD document and every later seed/eval/snapshot
 * evaporates when the reload finally lands. The stamp only survives on the
 * pre-reload document — its disappearance is a cross-document proof. */
async function reloadAndWait(client, label) {
  await client.evalJson(`window.__zpReloadGate = (Date.now() + Math.random()).toString(); location.reload();`);
  await until(async () => {
    const r = await client.evalJson(`(!window.__zpReloadGate) && document.readyState !== 'loading' && Boolean(document.body)`);
    return r.value === true;
  }, { label: `new document after reload (${label})` });
}

/* ---- 1. Static contracts: daemon claim branches -------------------------- */
console.log('1. daemon claim-branch contracts:');
{
  ok(DAEMON_SRC.includes('} else if (isNewTarget) {') &&
     DAEMON_SRC.includes('claimed persist-script'),
    'attachToPages claims a persist-script for fresh processes over current mounts');
  ok(DAEMON_SRC.includes('} else if (!prev) {') &&
     DAEMON_SRC.includes('claimed sandbox persist-script'),
    'attachToSandboxes claims a persist-script for fresh processes over current mounts');
  // the claim must register the same source the live inject uses
  ok(/else if \(isNewTarget\) \{\s*\n[\s\S]*?addScriptOnNewDocument\(BOOT_SOURCE\)/.test(DAEMON_SRC),
    'pages claim registers BOOT_SOURCE itself');
  ok(/else if \(!prev\) \{\s*\n[\s\S]*?addScriptOnNewDocument\(SANDBOX_SOURCE\)/.test(DAEMON_SRC),
    'sandbox claim registers SANDBOX_SOURCE itself');
  ok(DAEMON_SRC.includes('BOOT_HASH') && DAEMON_SRC.includes('SANDBOX_HASH') &&
     DAEMON_SRC.includes('hashOk'),
    'daemon computes BOOT_HASH / SANDBOX_HASH and checks content hash on attach');
  ok(DAEMON_SRC.includes('//# sourceURL=zcode-prism-boot.js') &&
     DAEMON_SRC.includes('//# sourceURL=zcode-prism-sandbox.js'),
    'daemon tags BOOT_SOURCE & SANDBOX_SOURCE with //# sourceURL= for LoAF/profiler attribution');
  ok(DAEMON_SRC.includes('function atomicWriteFile(') &&
     DAEMON_SRC.includes("openSync(tmp, 'wx'") &&
     DAEMON_SRC.includes('renameSync(tmp, filePath)') &&
     !DAEMON_SRC.includes('writeFileSync(STATE_FILE') &&
     !DAEMON_SRC.includes('writeFileSync(COOLDOWN_FILE'),
    'daemon uses atomicWriteFile (wx + 0o600 + renameSync) for state.json & cooldown');
}

/* ---- 2. Static contracts: boot.js stale-entry guard ---------------------- */
console.log('2. boot.js stale-entry guard contracts:');
{
  const guardIdx = BOOT_SRC.indexOf('if (window.__zprism) {');
  const verIdx = BOOT_SRC.indexOf("var PRISM_VERSION = '" + BOOT_VER + "'");
  ok(guardIdx >= 0 && verIdx >= 0 && verIdx < guardIdx,
    'PRISM_VERSION declared before the entry guard (guard compares versions)');
  ok(BOOT_SRC.includes("var PRISM_HASH = '';") &&
     /version === PRISM_VERSION && hashOk\)\s*\{\s*window\.__zprism\.touch\(\);\s*return;\s*\}/.test(BOOT_SRC),
    'same version + matching hash short-circuits via touch()');
  ok(BOOT_SRC.includes('zpSweepStale()') && BOOT_SRC.includes('function zpSweepStale()'),
    'stale branch sweeps and falls through to a fresh boot');
  ok(BOOT_SRC.includes('deleteBuffer') && BOOT_SRC.includes('deleteProgram') &&
     BOOT_SRC.includes("getExtension('WEBGL_lose_context')"),
    'boot.js disposer explicitly deletes WebGL buffer/program and calls WEBGL_lose_context');
  ok(BOOT_SRC.includes('pauseWhenHidden') &&
     BOOT_SRC.includes('zpAddInterval(effortRowSync, 2000, { pauseWhenHidden: true })') &&
     BOOT_SRC.includes('zpAddInterval(omniScan, 2500, { pauseWhenHidden: true })') &&
     BOOT_SRC.includes('zpAddInterval(thoughtTick, TH_TICK_MS, { pauseWhenHidden: true })'),
    'boot.js pauses DOM-polling intervals when document.hidden is true');
  const SANDBOX_SRC = readFileSync(join(APP_DIR, 'payload', 'sandbox.js'), 'utf8');
  ok(SANDBOX_SRC.includes("var SANDBOX_HASH = '';") &&
     SANDBOX_SRC.includes('window.__zprismSandbox.hash === SANDBOX_HASH'),
    'sandbox.js enforces SANDBOX_HASH check on re-injection');
  for (const marker of ['zprism-hud', 'zprism-vial', 'zprism-wb-trigger', 'zprism-omni-style',
    'zprism-thought-style', 'data-zprism-owned', 'zp-omni-url', 'zp-wfold', '--zprism-sync',
    'data-zprism-theme', 'data-zprism-folded']) {
    ok(BOOT_SRC.includes(marker), `sweep covers ${marker}`);
  }
  ok(/var zpBootMain = function \(\) \{[\s\S]*\n\};[\s\S]*?if \(document\.readyState === 'loading'\) \{\s*\n\s*document\.addEventListener\('DOMContentLoaded', zpBootMain\);/.test(BOOT_SRC),
    'whole payload deferred to DOMContentLoaded on loading documents');
  // the payload top level must be DOM-free except the deferral itself
  const bodyStart = BOOT_SRC.indexOf('var zpBootMain = function () {');
  const bodyEnd = BOOT_SRC.indexOf('if (document.readyState');
  const topLevelProbe = BOOT_SRC.slice(0, bodyStart);
  ok(!/(document\.body|document\.head|querySelector|createElement|appendChild|getElementById|new MutationObserver)/.test(topLevelProbe.replace(/^\/\*[\s\S]*?\*\//, '')),
    'wrapper top level (before the deferred body) touches no DOM');
}

/* ---- 3. Headless Chrome: orphan replay + double-registration idempotency -- */
console.log('3. headless Chrome orphan scenarios:');
const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
  } else {
    console.log('SKIP headless Chrome scenarios (Chrome binary not found)');
  }
} else {
  // tiny static page to navigate/reload against
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><html><body><p>persist-orphan fixture</p></body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r()));
  const httpPort = server.address().port;
  const fixtureUrl = `http://127.0.0.1:${httpPort}/`;

  // A stand-in for a stale-generation persist-script that mounts like the
  // current boot.js does (deferred to DOMContentLoaded — the fixed generation
  // shape; pre-0.9.3 orphans died at document start and never mounted at all).
  const ORPHAN_SRC = `(function () {
  var orphanMain = function () {
    var PRISM_VERSION = '0.8.0';
    if (window.__zprism && window.__zprism.version === PRISM_VERSION) { window.__zprism.touch(); return; }
    window.__zpGen = (parseInt(window.__zpGen || '0', 10) || 0) + 1;
    window.__zpOrphanRuns = (window.__zpOrphanRuns || 0) + 1;
    window.__zprism = { version: PRISM_VERSION, touch: function () { window.__zpOrphanTouches = (window.__zpOrphanTouches || 0) + 1; } };
    var st = document.createElement('style');
    st.id = 'zprism-theme-style';
    st.setAttribute('data-zprism-owned', '1');
    st.setAttribute('data-zp-orphan', '1');
    document.documentElement.appendChild(st);
    var hud = document.createElement('div');
    hud.id = 'zprism-hud';
    hud.setAttribute('data-zprism-owned', '1');
    hud.setAttribute('data-zp-orphan', '1');
    document.documentElement.appendChild(hud);
    document.documentElement.setAttribute('data-zprism-theme', 'orphan-stale');
    document.documentElement.setAttribute('data-zprism-folded', '1');
    document.documentElement.style.setProperty('--zprism-sync', '1');
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', orphanMain);
  } else {
    orphanMain();
  }
})()`;

  const profile = mkdtempSync(join(tmpdir(), 'zprism-orphan-chrome-'));
  const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
    fixtureUrl,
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
    const browserClient = new CdpClient(bwsUrl);
    await browserClient.connect();

    const pageTargets = async (urlPart) => {
      const t = await listTargets(port);
      return t.filter((x) => x.type === 'page' && (x.url || '').includes(urlPart));
    };

    // -- scenario A: orphan (old generation) + current boot, replayed on reload
    const pageA = await until(async () => (await pageTargets(`127.0.0.1:${httpPort}`))[0], { label: 'page A target' });
    const cA = new CdpClient(pageA.webSocketDebuggerUrl);
    await cA.connect();
    const idOrphan = await cA.addScriptOnNewDocument(ORPHAN_SRC);
    const idBoot = await cA.addScriptOnNewDocument(BOOT_SRC);
    ok(Boolean(idOrphan) && Boolean(idBoot) && idOrphan !== idBoot,
      'A: orphan + current boot registered as persist-scripts (in this order)');

    await reloadAndWait(cA, 'page A');

    const a = (await cA.evalJson(`(function () {
      return {
        version: window.__zprism && window.__zprism.version,
        gen: window.__zpGen,
        orphanRuns: window.__zpOrphanRuns || 0,
        orphanTouches: window.__zpOrphanTouches || 0,
        orphanDom: document.querySelectorAll('[data-zp-orphan]').length,
        huds: document.querySelectorAll('#zprism-hud').length,
        themeStyles: document.querySelectorAll('#zprism-theme-style').length,
        staleThemeAttr: document.documentElement.getAttribute('data-zprism-theme') === 'orphan-stale',
        foldedAttr: document.documentElement.hasAttribute('data-zprism-folded')
      };
    })()`)).value;
    ok(a.version === BOOT_VER, `A: current payload lives after reload (${BOOT_VER})`, a);
    ok(a.gen === 2, 'A: stale mount was swept and fully re-booted (gen 1 → 2, not touch)', a);
    ok(a.orphanRuns === 1, 'A: orphan ran once on this document', a);
    ok(a.orphanTouches === 0, 'A: stale API was replaced before any touch could hit it', a);
    ok(a.orphanDom === 0, 'A: orphan DOM swept', a);
    ok(a.huds === 1 && a.themeStyles === 1, 'A: single mount, no double HUD/theme-style', a);
    ok(!a.staleThemeAttr && !a.foldedAttr, 'A: stale documentElement state swept', a);

    // -- scenario B: same-version double registration stays idempotent
    const opened = await browserClient.send('Target.createTarget', { url: fixtureUrl });
    const tidB = opened?.result?.targetId;
    ok(Boolean(tidB), 'B: second target created');
    const pageB = await until(async () => (await pageTargets(`127.0.0.1:${httpPort}`)).find((x) => x.id === tidB), { label: 'page B target' });
    const cB = new CdpClient(pageB.webSocketDebuggerUrl);
    await cB.connect();
    await cB.addScriptOnNewDocument(BOOT_SRC);
    await cB.addScriptOnNewDocument(BOOT_SRC); // simulates kickstart-without-upgrade: two generations, same source
    await reloadAndWait(cB, 'page B');
    const b = (await cB.evalJson(`(function () {
      return { gen: window.__zpGen, huds: document.querySelectorAll('#zprism-hud').length };
    })()`)).value;
    ok(b.gen === 1, 'B: second same-source script only touches (gen stays 1)', b);
    ok(b.huds === 1, 'B: single mount across two same-version persist-scripts', b);

    // -- scenario C: live-eval of current boot over a stale live mount
    // (upgrade-path robustness: daemon unmounts first, but a direct BOOT eval
    // over a stale mount must now also heal thanks to the sweep)
    await cA.evalJson(`(function () {
      window.__zprism = { version: '0.7.0', touch: function () {} };
      var el = document.createElement('div');
      el.id = 'zprism-hud';
      el.setAttribute('data-zprism-owned', '1');
      el.setAttribute('data-zp-orphan', '1');
      document.documentElement.appendChild(el);
      document.documentElement.setAttribute('data-zprism-folded', '1');
    })()`);
    const cRes = await cA.evalJson(BOOT_SRC);
    ok(!cRes.error, 'C: boot.js evals cleanly over a stale live mount', cRes.error);
    const c = (await cA.evalJson(`(function () {
      return {
        version: window.__zprism && window.__zprism.version,
        gen: window.__zpGen,
        orphanDom: document.querySelectorAll('[data-zp-orphan]').length,
        huds: document.querySelectorAll('#zprism-hud').length,
        foldedAttr: document.documentElement.hasAttribute('data-zprism-folded')
      };
    })()`)).value;
    ok(c.version === BOOT_VER && c.orphanDom === 0 && c.huds === 1 && !c.foldedAttr,
      'C: stale live mount swept + fresh boot in one eval', c);
    ok(c.gen === (a.gen ?? 2) + 1, 'C: generation advanced past the swept mount', c);

    // -- scenario D: same-version live re-eval still short-circuits (touch)
    const dGen = (await cA.evalJson('window.__zpGen')).value;
    const dRes = await cA.evalJson(BOOT_SRC);
    ok(!dRes.error, 'D: boot.js evals cleanly over a current live mount', dRes.error);
    const dGenAfter = (await cA.evalJson('window.__zpGen')).value;
    ok(dGen === dGenAfter, 'D: same-version eval stays a touch (no re-boot, gen unchanged)', { dGen, dGenAfter });
    const dHuds = (await cA.evalJson("document.querySelectorAll('#zprism-hud').length")).value;
    ok(dHuds === 1, 'D: no double HUD after same-version re-eval', dHuds);

    // -- scenario E: document-start zero-error regression (the root bug behind
    // tech-debt #6's stale window: the payload's own persist-script used to die
    // on its first top-level observe — documentElement/body don't exist at
    // document start — and only the daemon's poll live-eval ever mounted it)
    const openedE = await browserClient.send('Target.createTarget', { url: fixtureUrl });
    const tidE = openedE?.result?.targetId;
    const pageE = await until(async () => (await pageTargets(`127.0.0.1:${httpPort}`)).find((x) => x.id === tidE), { label: 'page E target' });
    const cE = new CdpClient(pageE.webSocketDebuggerUrl);
    await cE.connect();
    await cE.addScriptOnNewDocument(`(function () {
      window.addEventListener('error', function (e) { window.__zpErrs = (window.__zpErrs || []); window.__zpErrs.push(String(e.message || e.error)); }, true);
    })()`);
    await cE.addScriptOnNewDocument(BOOT_SRC);
    await reloadAndWait(cE, 'page E');
    await until(async () => {
      const r = await cE.evalJson('window.__zprism && window.__zprism.version');
      return r.value === BOOT_VER;
    }, { label: 'boot on page E', diag: pageReport(cE) });
    const e = (await cE.evalJson(`(function () {
      return {
        errs: window.__zpErrs || [],
        gen: window.__zpGen,
        huds: document.querySelectorAll('#zprism-hud').length
      };
    })()`)).value;
    ok(e.errs.length === 0, 'E: zero uncaught errors from the document-start persist-script', e);
    ok(e.gen === 1 && e.huds === 1, 'E: payload mounts itself from the persist-script (gen 1, single HUD)', e);

    // -- scenario F: generation cleanup + ResizeObserver placement + bounded omni-open LS
    // Instruments setInterval/clearInterval, document/window add/removeEventListener,
    // MutationObserver & ResizeObserver across 3 full hot-upgrade cycles and a
    // same-version touch(). Verifies zero leaked intervals/observers/listeners,
    // absence of 700ms/900ms placement polling, bounded token-free omni-open LS,
    // and single #zprism-thought-sub.
    const openedF = await browserClient.send('Target.createTarget', { url: fixtureUrl });
    const tidF = openedF?.result?.targetId;
    const pageF = await until(async () => (await pageTargets(`127.0.0.1:${httpPort}`)).find((x) => x.id === tidF), { label: 'page F target' });
    const cF = new CdpClient(pageF.webSocketDebuggerUrl);
    await cF.connect();
    await cF.addScriptOnNewDocument(`(function () {
      var S = window.__zpTrack = {
        intervals: new Map(),
        listeners: 0,
        mutObs: 0,
        resObs: 0,
        opened: []
      };
      var origSI = window.setInterval.bind(window);
      var origCI = window.clearInterval.bind(window);
      window.setInterval = function (fn, ms) {
        var id = origSI.apply(null, arguments);
        S.intervals.set(id, ms);
        return id;
      };
      window.clearInterval = function (id) {
        S.intervals.delete(id);
        return origCI.apply(null, arguments);
      };
      var origDocAdd = Document.prototype.addEventListener;
      var origDocRem = Document.prototype.removeEventListener;
      Document.prototype.addEventListener = function (t, fn, o) {
        if (this === document && t !== 'DOMContentLoaded') S.listeners++;
        return origDocAdd.apply(this, arguments);
      };
      Document.prototype.removeEventListener = function (t, fn, o) {
        if (this === document && t !== 'DOMContentLoaded') S.listeners--;
        return origDocRem.apply(this, arguments);
      };
      var origWinAdd = window.addEventListener.bind(window);
      var origWinRem = window.removeEventListener.bind(window);
      window.addEventListener = function () { S.listeners++; return origWinAdd.apply(null, arguments); };
      window.removeEventListener = function () { S.listeners--; return origWinRem.apply(null, arguments); };
      var OrigMO = window.MutationObserver;
      window.MutationObserver = function (cb) {
        var inst = new OrigMO(cb);
        var active = false;
        var oObs = inst.observe.bind(inst);
        var oDis = inst.disconnect.bind(inst);
        inst.observe = function () { if (!active) { active = true; S.mutObs++; } return oObs.apply(null, arguments); };
        inst.disconnect = function () { if (active) { active = false; S.mutObs--; } return oDis.apply(null, arguments); };
        return inst;
      };
      var OrigRO = window.ResizeObserver;
      if (OrigRO) {
        window.ResizeObserver = function (cb) {
          var inst = new OrigRO(cb);
          var active = false;
          var oObs = inst.observe.bind(inst);
          var oDis = inst.disconnect.bind(inst);
          inst.observe = function () { if (!active) { active = true; S.resObs++; } return oObs.apply(null, arguments); };
          inst.disconnect = function () { if (active) { active = false; S.resObs--; } return oDis.apply(null, arguments); };
          return inst;
        };
      }
      S.glOps = [];
      if (typeof WebGL2RenderingContext !== 'undefined') {
        var gp = WebGL2RenderingContext.prototype;
        var oDelBuf = gp.deleteBuffer;
        var oDelProg = gp.deleteProgram;
        var oGetExt = gp.getExtension;
        gp.deleteBuffer = function () { S.glOps.push('deleteBuffer'); return oDelBuf.apply(this, arguments); };
        gp.deleteProgram = function () { S.glOps.push('deleteProgram'); return oDelProg.apply(this, arguments); };
        gp.getExtension = function (name) {
          var ext = oGetExt.apply(this, arguments);
          if (name === 'WEBGL_lose_context' && ext && !ext.__zpWrapped) {
            var oLose = ext.loseContext.bind(ext);
            ext.loseContext = function () { S.glOps.push('loseContext'); return oLose(); };
            ext.__zpWrapped = true;
          }
          return ext;
        };
      }
      window.open = function (u) { S.opened.push(String(u)); return {}; };
    })()`);
    await reloadAndWait(cF, 'page F');
    // Seed legacy unbounded __zprism-omni-open:* keys + host composer/timeline before first boot
    await cF.evalJson(`(function () {
      for (var i = 0; i < 5; i++) localStorage.setItem('__zprism-omni-open:http://127.0.0.1:9999/viewer?token=secret' + i, String(Date.now()));
      var comp = document.createElement('div');
      comp.setAttribute('data-testid', 'v4-composer');
      comp.style.cssText = 'position:fixed;left:100px;bottom:20px;width:400px;height:60px;';
      document.body.appendChild(comp);
      var tl = document.createElement('div');
      tl.setAttribute('data-testid', 'v4-timeline');
      tl.style.cssText = 'position:fixed;left:20px;top:20px;width:600px;height:400px;overflow:auto;';
      var conv = document.createElement('div');
      conv.setAttribute('data-testid', 'conversation');
      tl.appendChild(conv);
      document.body.appendChild(tl);
    })()`);
    const snapF = () => cF.evalJson(`(function () {
      var S = window.__zpTrack;
      var legacyKeys = 0;
      for (var i = 0; i < localStorage.length; i++) {
        if (String(localStorage.key(i) || '').indexOf('__zprism-omni-open:') === 0) legacyKeys++;
      }
      return {
        gen: window.__zpGen,
        intervals: Array.from(S.intervals.values()).sort(function(a,b){return a-b;}),
        intervalCount: S.intervals.size,
        listeners: S.listeners,
        mutObs: S.mutObs,
        resObs: S.resObs,
        thoughtSubs: document.querySelectorAll('#zprism-thought-sub').length,
        legacyKeys: legacyKeys,
        glOps: S.glOps.slice(),
        vialMode: window.__zprism && window.__zprism.vial ? window.__zprism.vial.mode() : null
      };
    })()`);
    // Mount gen 1 + open vial stage + workbench sync (binds timeline ResizeObserver)
    await cF.evalJson(BOOT_SRC);
    await until(async () => (await cF.evalJson('Boolean(window.__zprism && window.__zpGen >= 1)')).value, { label: 'boot.js gen 1 mounted on page F', diag: pageReport(cF) });
    await cF.evalJson('window.__zprism.setContext({ sessionId:"s1", model:"m", input:100, output:50, cacheRead:0, cacheWrite:0, tokens:150, capacity:1000, at:Date.now() }); window.__zprism.vial.open(); window.__zprism.wb.sync();');
    const f1 = (await snapF()).value;
    ok(f1.gen === 1 && f1.legacyKeys === 0, 'F1: first mount clears legacy __zprism-omni-open:* keys', f1);
    ok(!f1.intervals.includes(700) && !f1.intervals.includes(900),
      'F1: no 700ms/900ms placement polling intervals registered', f1.intervals);
    ok(f1.resObs >= 2, 'F1: vial and workbench register ResizeObservers', f1);
    // Same-version touch() must allocate zero extra intervals/observers/listeners
    await cF.evalJson(BOOT_SRC);
    const fTouch = (await snapF()).value;
    ok(
      fTouch.gen === f1.gen && fTouch.intervalCount === f1.intervalCount &&
      fTouch.listeners === f1.listeners && fTouch.mutObs === f1.mutObs && fTouch.resObs === f1.resObs,
      'F2: same-version touch() allocates zero intervals, listeners, or observers', { f1, fTouch },
    );
    // 3 full upgrade cycles (simulating daemon hot upgrades) must keep live counts constant
    const olderBoot = BOOT_SRC.replace(`var PRISM_VERSION = '${BOOT_VER}'`, "var PRISM_VERSION = '0.99.0'");
    await cF.evalJson(olderBoot);
    await cF.evalJson('window.__zprism.setContext({ sessionId:"s1", model:"m", input:100, output:50, cacheRead:0, cacheWrite:0, tokens:150, capacity:1000, at:Date.now() }); window.__zprism.vial.open(); window.__zprism.wb.sync();');
    await cF.evalJson(BOOT_SRC);
    await cF.evalJson('window.__zprism.setContext({ sessionId:"s1", model:"m", input:100, output:50, cacheRead:0, cacheWrite:0, tokens:150, capacity:1000, at:Date.now() }); window.__zprism.vial.open(); window.__zprism.wb.sync();');
    await cF.evalJson(olderBoot);
    await cF.evalJson(BOOT_SRC);
    await cF.evalJson('window.__zprism.setContext({ sessionId:"s1", model:"m", input:100, output:50, cacheRead:0, cacheWrite:0, tokens:150, capacity:1000, at:Date.now() }); window.__zprism.vial.open(); window.__zprism.wb.sync();');
    const fUp = (await snapF()).value;
    ok(
      fUp.gen === 5 && fUp.intervalCount === f1.intervalCount &&
      fUp.listeners === f1.listeners && fUp.mutObs === f1.mutObs && fUp.resObs === f1.resObs &&
      fUp.thoughtSubs === 1,
      'F3: after 4 hot-upgrade generations, live intervals/listeners/observers/thoughtSubs remain constant (zero leak)',
      { f1, fUp },
    );
    // Unmount cleanup releases 100% of intervals, observers, and global listeners
    await cF.evalJson('window.__zpCleanup && window.__zpCleanup()');
    const fClean = (await snapF()).value;
    ok(
      fClean.intervalCount === 0 && fClean.listeners === 0 && fClean.mutObs === 0 && fClean.resObs === 0,
      'F4: __zpCleanup() releases 100% of intervals, listeners, and observers', fClean,
    );
    // Bounded single-key omni-open dedupe (caps at 16, strips token=)
    await cF.evalJson(BOOT_SRC);
    const omniOpenRes = (await cF.evalJson(`(function () {
      for (var i = 0; i < 25; i++) {
        window.__zprism.omni.open('https://example.com/p/' + i + '?token=SECRET_TOK_' + i);
      }
      var raw = localStorage.getItem('__zprism-omni-open') || '{}';
      var map = JSON.parse(raw);
      var legacy = 0;
      for (var j = 0; j < localStorage.length; j++) {
        if (String(localStorage.key(j) || '').indexOf('__zprism-omni-open:') === 0) legacy++;
      }
      return { count: Object.keys(map).length, hasSecret: raw.indexOf('SECRET_TOK_') >= 0, legacy: legacy };
    })()`)).value;
    ok(
      omniOpenRes && omniOpenRes.count === 16 && !omniOpenRes.hasSecret && omniOpenRes.legacy === 0,
      'F5: omni-open uses single bounded LS key (cap=16, token stripped, zero legacy keys)', omniOpenRes,
    );
    // WebGL2 explicit disposal verification (real GPU when available, mock GL fallback when headless lacks GPU)
    if (fUp.vialMode === 'webgl2') {
      const idxBuf = fClean.glOps.indexOf('deleteBuffer');
      const idxProg = fClean.glOps.indexOf('deleteProgram');
      const idxLose = fClean.glOps.indexOf('loseContext');
      ok(idxBuf >= 0 && idxProg > idxBuf && idxLose > idxProg,
        'F6: __zpCleanup() calls deleteBuffer → deleteProgram → WEBGL_lose_context.loseContext()', fClean.glOps);
    } else {
      const glMockRes = (await cF.evalJson(`(function () {
        if (window.__zpCleanup) window.__zpCleanup();
        var ops = [];
        var origGetCtx = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type) {
          if (type === 'webgl2') {
            return {
              VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
              ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7,
              createShader: function () { return {}; },
              shaderSource: function () {}, compileShader: function () {},
              getShaderParameter: function () { return true; },
              createProgram: function () { return {}; },
              attachShader: function () {}, linkProgram: function () {},
              deleteShader: function () {}, getProgramParameter: function () { return true; },
              getUniformLocation: function () { return {}; },
              createBuffer: function () { return { id: 'vbo' }; },
              bindBuffer: function () {}, bufferData: function () {},
              getAttribLocation: function () { return 0; },
              enableVertexAttribArray: function () {}, vertexAttribPointer: function () {},
              useProgram: function () {},
              deleteBuffer: function () { ops.push('deleteBuffer'); },
              deleteProgram: function () { ops.push('deleteProgram'); },
              getExtension: function (n) {
                return n === 'WEBGL_lose_context' ? { loseContext: function () { ops.push('loseContext'); } } : null;
              }
            };
          }
          return origGetCtx.apply(this, arguments);
        };
        try {
          ${BOOT_SRC};
          window.__zprism.setContext({ sessionId:"s1", model:"m", input:100, output:50, cacheRead:0, cacheWrite:0, tokens:150, capacity:1000, at:Date.now() });
          window.__zprism.vial.open();
          window.__zpCleanup();
        } finally {
          HTMLCanvasElement.prototype.getContext = origGetCtx;
        }
        return ops;
      })()`)).value;
      ok(Array.isArray(glMockRes) && glMockRes[0] === 'deleteBuffer' && glMockRes[1] === 'deleteProgram' && glMockRes[2] === 'loseContext',
        'F6: __zpCleanup() calls deleteBuffer → deleteProgram → WEBGL_lose_context.loseContext() (stubbed GL)', glMockRes);
    }
    cF.close();

    // -- scenario G: same PRISM_VERSION, different PRISM_HASH triggers sweep + reboot
    const stampBoot = (h) => BOOT_SRC.replace("var PRISM_HASH = '';", `var PRISM_HASH = '${h}';`);
    const openedG = await browserClient.send('Target.createTarget', { url: fixtureUrl });
    const tidG = openedG?.result?.targetId;
    const pageG = await until(async () => (await pageTargets(`127.0.0.1:${httpPort}`)).find((x) => x.id === tidG), { label: 'page G target' });
    const cG = new CdpClient(pageG.webSocketDebuggerUrl);
    await cG.connect();
    await cG.addScriptOnNewDocument(stampBoot('aaaa1111bbbb2222'));
    await cG.addScriptOnNewDocument(stampBoot('cccc3333dddd4444'));
    await reloadAndWait(cG, 'page G');
    await until(async () => {
      const r = await cG.evalJson('window.__zprism && window.__zprism.hash');
      return r.value === 'cccc3333dddd4444';
    }, { label: 'hash-stamped boot on page G', diag: pageReport(cG) });
    const g1 = (await cG.evalJson(`({
      version: window.__zprism.version,
      hash: window.__zprism.hash,
      gen: window.__zpGen,
      huds: document.querySelectorAll('#zprism-hud').length
    })`)).value;
    ok(g1.version === BOOT_VER && g1.hash === 'cccc3333dddd4444' && g1.gen === 2 && g1.huds === 1,
      'G1: same-version different-hash orphan triggers sweep + fresh boot on reload', g1);

    await cG.evalJson(stampBoot('eeee5555ffff6666'));
    const g2 = (await cG.evalJson(`({
      hash: window.__zprism.hash,
      gen: window.__zpGen,
      huds: document.querySelectorAll('#zprism-hud').length
    })`)).value;
    ok(g2.hash === 'eeee5555ffff6666' && g2.gen === 3 && g2.huds === 1,
      'G2: live eval of same-version different-hash sweeps + upgrades cleanly', g2);

    await cG.evalJson(stampBoot('eeee5555ffff6666'));
    const g3Gen = (await cG.evalJson('window.__zpGen')).value;
    ok(g3Gen === 3, 'G3: same-version same-hash live eval short-circuits via touch()', g3Gen);
    cG.close();

    // -- scenario H: pauseWhenHidden skips hidden ticks & visibilitychange wakes immediately
    const openedH = await browserClient.send('Target.createTarget', { url: fixtureUrl });
    const tidH = openedH?.result?.targetId;
    const pageH = await until(async () => (await pageTargets(`127.0.0.1:${httpPort}`)).find((x) => x.id === tidH), { label: 'page H target' });
    const cH = new CdpClient(pageH.webSocketDebuggerUrl);
    await cH.connect();
    await until(async () => (await cH.evalJson(`document.readyState !== 'loading' && Boolean(document.body)`)).value, { label: 'page H DOM ready' });
    await cH.evalJson(`(function () {
      window.__zpFakeHidden = true;
      Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return Boolean(window.__zpFakeHidden); } });
      var conv = document.createElement('div');
      conv.setAttribute('data-testid', 'conversation');
      conv.innerHTML = '<p>See https://hidden-wake.example/docs</p>';
      document.body.appendChild(conv);
      var trig = document.createElement('div');
      trig.setAttribute('data-slot', 'collapsible-trigger');
      var st = document.createElement('span');
      st.setAttribute('data-reasoning-streaming-text', '');
      st.textContent = 'Analyzing hidden-tab throttling behavior in detail.';
      trig.appendChild(st);
      conv.appendChild(trig);
    })()`);
    await cH.evalJson(BOOT_SRC);
    await until(async () => (await cH.evalJson('Boolean(window.__zprism && window.__zprism.thought && window.__zprism.omni)')).value, { label: 'boot.js mounted on page H', diag: pageReport(cH) });
    await new Promise((r) => setTimeout(r, 700)); // > TH_TICK_MS (350ms), while document.hidden === true
    const hHidden = (await cH.evalJson('({ thought: window.__zprism.thought.get(), omni: window.__zprism.omni.stats() })')).value;
    ok(hHidden && hHidden.thought.active === false && hHidden.omni.urls === 0,
      'H1: thoughtTick & omniScan skip polling while document.hidden is true', hHidden);
    const hWake = (await cH.evalJson(`(function () {
      window.__zpFakeHidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      return { thought: window.__zprism.thought.get(), omni: window.__zprism.omni.stats() };
    })()`)).value;
    ok(hWake && hWake.thought.active === true && hWake.omni.urls >= 1,
      'H2: visibilitychange to visible triggers immediate catch-up scans', hWake);
    cH.close();

    // -- scenario I: a module that throws mid-mount releases its own bucket only
    // (C1 half-mount contract: resources reclaimable, siblings intact, identity
    // unchanged so the daemon never sees a stale payload, no leak after the heal)
    const RES_TRACK = `(function () {
      var S = window.__zpRes = { intervals: new Map(), listeners: 0, mutObs: 0 };
      var origSI = window.setInterval.bind(window), origCI = window.clearInterval.bind(window);
      window.setInterval = function (fn, ms) { var id = origSI.apply(null, arguments); S.intervals.set(id, ms); return id; };
      window.clearInterval = function (id) { S.intervals.delete(id); return origCI.apply(null, arguments); };
      var origAdd = Document.prototype.addEventListener, origRem = Document.prototype.removeEventListener;
      Document.prototype.addEventListener = function (t, f, o) { if (this === document && t !== 'DOMContentLoaded') S.listeners++; return origAdd.apply(this, arguments); };
      Document.prototype.removeEventListener = function (t, f, o) { if (this === document && t !== 'DOMContentLoaded') S.listeners--; return origRem.apply(this, arguments); };
      var OrigMO = window.MutationObserver;
      window.MutationObserver = function (cb) {
        var inst = new OrigMO(cb), on = false;
        var oo = inst.observe.bind(inst), od = inst.disconnect.bind(inst);
        inst.observe = function () { if (!on) { on = true; S.mutObs++; } return oo.apply(null, arguments); };
        inst.disconnect = function () { if (on) { on = false; S.mutObs--; } return od.apply(null, arguments); };
        return inst;
      };
      return 'tracking';
    })()`;
    const SETTINGS_ROUTE = `(function () {
      if (document.getElementById('fixture-settings-page')) return 'already';
      var pg = document.createElement('div');
      pg.id = 'fixture-settings-page';
      pg.setAttribute('data-testid', 'settings-page');
      pg.innerHTML = '<aside><nav>' +
        '<button data-testid="settings-section-nav-general">General</button>' +
        '<button data-testid="settings-section-nav-appearance" aria-current="page">Appearance</button>' +
        '</nav></aside><button data-testid="settings-back-button">Back</button>' +
        '<section><main><div class="mx-auto"><div data-slot="card">host card</div></div></main></section>';
      document.body.appendChild(pg);
      return 'mounted';
    })()`;
    const SNAP_RES = `(function () {
      var S = window.__zpRes, rows = {};
      window.__zprism.modules().mods.forEach(function (x) { rows[x.id] = x.status + ':' + (x.reason || '-'); });
      return {
        gen: window.__zpGen, iv: S.intervals.size, li: S.listeners, mo: S.mutObs,
        style: !!document.getElementById('zprism-settings-style'),
        card: !!document.getElementById('zprism-settings-card'),
        hud: !!document.getElementById('zprism-hud'),
        version: window.__zprism.version, hash: window.__zprism.hash, rows: rows,
      };
    })()`;
    const HALF_BOOT = BOOT_SRC.replace(`var PRISM_VERSION = '${BOOT_VER}'`, "var PRISM_VERSION = '0.97.0-half'");
    const HEAL_BOOT = BOOT_SRC.replace(`var PRISM_VERSION = '${BOOT_VER}'`, "var PRISM_VERSION = '0.96.0-heal'");
    const openedI = await browserClient.send('Target.createTarget', { url: fixtureUrl });
    const tidI = openedI?.result?.targetId;
    const pageI = await until(async () => (await pageTargets(`127.0.0.1:${httpPort}`)).find((x) => x.id === tidI), { label: 'page I target' });
    const cI = new CdpClient(pageI.webSocketDebuggerUrl);
    await cI.connect();
    await until(async () => (await cI.evalJson(`document.readyState !== 'loading' && Boolean(document.body)`)).value, { label: 'page I DOM ready' });
    await cI.evalJson(RES_TRACK);
    await cI.evalJson(SETTINGS_ROUTE);
    await cI.evalJson(BOOT_SRC);
    await until(async () => (await cI.evalJson(`Boolean(document.getElementById('zprism-settings-card'))`)).value, { label: 'settings card mounted on page I', diag: pageReport(cI) });
    const i1 = (await cI.evalJson(SNAP_RES)).value;
    ok(i1.rows.settings === 'ready:-' && i1.style && i1.card,
      'I1: healthy mount on the Appearance route — settings seam ready with style + card', i1.rows.settings);
    // break only the card append: style is already mounted, listeners + interval are
    // already registered, so the seam fails with a real half-finished bucket
    await cI.evalJson(`(function () {
      var orig = Element.prototype.appendChild;
      window.__appendChildOrig = orig;
      Object.defineProperty(Element.prototype, 'appendChild', {
        configurable: true, writable: true,
        value: function (n) { if (n && n.id === 'zprism-settings-card') throw new Error('injected'); return orig.apply(this, arguments); },
      });
      return true;
    })()`);
    await cI.evalJson(HALF_BOOT);
    await until(async () => (await cI.evalJson('window.__zpGen')).value === 2, { label: 'half-mount generation' });
    await new Promise((r) => setTimeout(r, 1_300)); // > SET_TICK_MS: no retry may re-add resources
    const i2 = (await cI.evalJson(SNAP_RES)).value;
    ok(i2.rows.settings === 'failed:threw' && !i2.style && !i2.card,
      'I2: the throwing seam is recorded and its own root nodes are gone', i2.rows.settings);
    ok(i2.iv === i1.iv - 1 && i2.li === i1.li - 3 && i2.mo <= i1.mo,
      'I3: exactly the settings bucket released (mount-tick interval + click/keydown/visibilitychange listeners), nothing else grows', { i1, i2 });
    ok(i2.hud && i2.rows.theme === 'ready:-' && i2.rows.hud === 'ready:-' && i2.rows.view === 'ready:-' && i2.rows.workbench === 'ready:-',
      'I4: sibling capabilities keep mounting — a half-mount never aborts the boot', i2.rows);
    ok(i2.version === '0.97.0-half' && i2.hash === i1.hash && i2.rows.vial !== 'failed:threw',
      'I5: a partial failure keeps the identity the daemon compares (same hash, no re-injection trigger)', { ver: i2.version, hash: i2.hash });
    await cI.evalJson(HALF_BOOT); // same version + hash bytes again
    await new Promise((r) => setTimeout(r, 200));
    const i3 = (await cI.evalJson(SNAP_RES)).value;
    ok(i3.gen === 2 && i3.iv === i2.iv && i3.li === i2.li,
      'I6: re-eval of identical bytes short-circuits on the failed mount too (no per-tick remount storm)', { g2: i2.gen, g3: i3.gen, iv: i3.iv, li: i3.li });
    // heal: remove the injection, new generation, same page — must land clean
    await cI.evalJson(`Object.defineProperty(Element.prototype, 'appendChild', { configurable: true, writable: true, value: window.__appendChildOrig });`);
    await cI.evalJson(HEAL_BOOT);
    await until(async () => (await cI.evalJson(`Boolean(document.getElementById('zprism-settings-card'))`)).value, { label: 'settings card remounted after the heal', diag: pageReport(cI) });
    const i4 = (await cI.evalJson(SNAP_RES)).value;
    ok(i4.rows.settings === 'ready:-' && i4.gen === 3 && i4.iv === i1.iv && i4.li === i1.li && i4.mo === i1.mo,
      'I7: healed generation is resource-identical to the healthy one — the failed mount leaked nothing', { i1, i4 });
    cI.close();

    // -- scenario J: the C2 capability fold adds zero resident work when opened
    // and leaves zero residue when the card goes away (plan C2 完成门: a
    // diagnostic surface must never become the load it reports)
    const SNAP_MD = `(function () {
      var S = window.__zpRes, card = document.getElementById('zprism-settings-card');
      var q = function (sel) { return document.querySelectorAll(sel).length; };
      return {
        gen: window.__zpGen, iv: S.intervals.size, li: S.listeners, mo: S.mutObs,
        card: Boolean(card), root: q('[data-mdiag]'), rows: q('[data-mdiag-row]'),
        ev: q('[data-mdiag-ev]'), top: q('body > [data-mdiag]'), styles: q('style'),
        style: Boolean(document.getElementById('zprism-settings-style')),
        ls: Object.keys(localStorage).length, lsMd: Object.keys(localStorage).filter(function (k) { return /mdiag|module|cap/i.test(k); }),
      };
    })()`;
    const openedJ = await browserClient.send('Target.createTarget', { url: fixtureUrl });
    const tidJ = openedJ?.result?.targetId;
    const pageJ = await until(async () => (await pageTargets(`127.0.0.1:${httpPort}`)).find((x) => x.id === tidJ), { label: 'page J target' });
    const cJ = new CdpClient(pageJ.webSocketDebuggerUrl);
    await cJ.connect();
    await until(async () => (await cJ.evalJson(`document.readyState !== 'loading' && Boolean(document.body)`)).value, { label: 'page J DOM ready' });
    await cJ.evalJson(RES_TRACK);
    await cJ.evalJson(SETTINGS_ROUTE);
    await cJ.evalJson(BOOT_SRC);
    await until(async () => (await cJ.evalJson(`Boolean(document.getElementById('zprism-settings-card'))`)).value, { label: 'settings card mounted on page J', diag: pageReport(cJ) });
    await new Promise((r) => setTimeout(r, 1_300)); // settle past a mount tick
    const j1 = (await cJ.evalJson(SNAP_MD)).value;
    ok(j1.card && j1.root > 0 && j1.rows === 0 && j1.ev === 0 && j1.top === 0,
      'J1: folded standby costs a header + badge only — no rows, no evidence lines, nothing outside the card', j1);
    await cJ.evalJson(`window.__zprism.settings.modDiag.open(true)`);
    await new Promise((r) => setTimeout(r, 300));
    const j2 = (await cJ.evalJson(SNAP_MD)).value;
    ok(j2.rows >= 20 && j2.ev === 5, 'J2: opening builds the live table inside the card', { rows: j2.rows, ev: j2.ev });
    ok(j2.iv === j1.iv && j2.li === j1.li && j2.mo === j1.mo && j2.top === 0,
      'J3: the open fold registers no interval, no document listener, no observer', { j1, j2 });
    ok(j2.ls === j1.ls && j2.lsMd.length === 0, 'J4: the fold persists nothing (no localStorage key of its own)', j2);
    // leave the settings route: the card and every sub-card node must go with it
    await cJ.evalJson(`(function(){ var pg = document.getElementById('fixture-settings-page'); if (pg) pg.remove(); return Boolean(pg); })()`);
    await new Promise((r) => setTimeout(r, 1_600));
    const j3 = (await cJ.evalJson(SNAP_MD)).value;
    ok(j3.card === false && j3.root === 0 && j3.rows === 0 && j3.top === 0,
      'J5: leaving the route removes the card and every sub-card node (no orphan in the document)', j3);
    /* the fold owns no bucket of its own: the tape, the stylesheet count and the
     * localStorage keys all stay exactly where the mounted baseline put them */
    ok(j3.iv === j1.iv && j3.li === j1.li && j3.mo === j1.mo && j3.styles === j1.styles,
      'J6: an open → unmount round trip leaves no timer, listener, observer or style residue', { j1, j3 });
    ok((await cJ.evalJson(`window.__zprism.settings.modDiag.state().open`)).value === false,
      'J7: the fold does not carry an open state across a page visit', j3);
    cJ.close();
  } finally {
    try { chrome.kill('SIGKILL'); } catch {}
    await Promise.race([chromeExited, new Promise((r) => setTimeout(r, 2000))]);
    await rmRf(profile); // try/catch rmSync would silently leak on ENOTEMPTY
    try { server.close(); } catch {}
  }
}

console.log(`\npersist-orphan-test: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
