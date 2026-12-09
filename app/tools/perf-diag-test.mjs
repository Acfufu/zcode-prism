#!/usr/bin/env node
// perf-diag-test.mjs — on-demand render-perf checkup sub-card (Phase 2 of
// docs/absorption-plan-zcode-lagfix.md, plan A) offline verification.
//
// Proves the four contracts the plan locked:
//   • folded / armed states start NOTHING (0 rAF, 0 PerformanceObserver,
//     0 document listeners) — falsified by wrapping those APIs before the
//     payload boots and comparing counters across every state transition;
//   • the armed burst starts on the 19d cover→chat edge, samples ~10s, closes
//     itself and tears down rAF + observers + listeners to zero residue;
//   • zcode-prism-boot.js is billed as PRISM while the host bundle is not, and
//     no-input scroll jumps classify as follow / bottom / other (a scroll
//     right after user input is not a jump);
//   • nothing is persisted, the sampler is module-owned (survives the card
//     unmount), and a new generation resets the sub-card to folded standby.
//
// Usage: node app/tools/perf-diag-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, rmRf, waitForFixtureDocument, waitForPageTarget } from './find-chrome.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 10_000, stepMs = 60) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP: headless Chrome binary not found');
  process.exit(0);
}

console.log('Render-perf on-demand checkup sub-card:');

/* ---- 0. pure guards (Node-side, no browser) -----------------------------
 * pdPercent / pdVerdict / pdClassSrc are read straight out of the bundle so
 * the thresholds and the attribution rule have a deterministic assertion that
 * cannot be fooled by a fast or slow machine. */
console.log('0. pure guards (Node-side over boot.js):');
{
  const from = BOOT_SRC.indexOf('function pdPercent(');
  const to = BOOT_SRC.indexOf('var PD_I18N =');
  let pure = null;
  try {
    const body = from > -1 && to > from ? BOOT_SRC.slice(from, to) : '';
    if (body.includes('function pdClassSrc(')) {
      pure = new Function(`${body}; return { pdPercent, pdVerdict, pdClassSrc };`)();
    }
  } catch (e) {
    console.log(`  compile error: ${e.message}`);
  }
  ok(Boolean(pure), 'pdPercent / pdVerdict / pdClassSrc extract & compile from boot.js');
  if (pure) {
    const s = [10, 20, 30, 40, 50];
    ok(pure.pdPercent(s, 0.5) === 30 && pure.pdPercent(s, 0.95) === 50, 'pdPercent ranks an ascending ms list');
    ok(pure.pdPercent([], 0.95) === 0, 'pdPercent never returns NaN on an empty window');
    ok(eq(
      [pure.pdVerdict(16.8, 0), pure.pdVerdict(34, 0), pure.pdVerdict(33, 1),
        pure.pdVerdict(74.2, 2), pure.pdVerdict(90, 0), pure.pdVerdict(186, 19)],
      ['ok', 'ok', 'warn', 'warn', 'warn', 'bad'],
    ), 'verdict thresholds: ≤34ms with no slow frame = ok, ≤90ms = warn, else bad');
    ok(eq(
      [pure.pdClassSrc('zcode-prism-boot.js'), pure.pdClassSrc('zcode-prism-sandbox.js'),
        pure.pdClassSrc('index-Dh92kLmN.js'), pure.pdClassSrc('about:client#main'),
        pure.pdClassSrc(''), pure.pdClassSrc(null)],
      ['prism', 'prism', 'host', 'other', 'other', 'other'],
    ), 'attribution: only the PRISM sourceURL is prism; host bundle is not');
  }
  // i18n parity is checked on the source tables (module scope is unreachable
  // from Runtime.evaluate, and a missing key silently falls back to en)
  const pdBlock = BOOT_SRC.slice(BOOT_SRC.indexOf('var PD_I18N ='), BOOT_SRC.indexOf('var PD_STAT_KEYS'));
  const keySet = (lang) => {
    const m = new RegExp(`\\n {4}${lang}: \\{([\\s\\S]*?)\\n {4}\\},`, 'm').exec(pdBlock);
    return m ? (m[1].match(/^\s+(\w+):/gm) || []).map((s) => s.trim().replace(':', '')) : [];
  };
  const enKeys = keySet('en');
  const zhKeys = keySet('zh');
  ok(enKeys.length >= 25 && eq(enKeys.slice().sort(), zhKeys.slice().sort()),
    `PD_I18N en/zh key sets are identical (${enKeys.length} keys)`, { en: enKeys.length, zh: zhKeys.length });
  ok(BOOT_SRC.includes("UI_I18N[langs[i]]") && /pdMergeI18n/.test(BOOT_SRC),
    'PD_I18N is merged into UI_I18N at boot (no 04-i18n-format.js line debt)');

  /* The 10s window must not depend on rAF delivery alone: an occluded window or
   * a compositor without damage starves frames, and a burst that never closes
   * keeps its listeners and observers alive. Asserted on the source because the
   * leak is invisible whenever the harness happens to deliver frames. */
  const stopBlock = BOOT_SRC.slice(BOOT_SRC.indexOf('function pdStopRun('), BOOT_SRC.indexOf('function pdCollect('));
  const startBlock = BOOT_SRC.slice(BOOT_SRC.indexOf('function pdStartRun('), BOOT_SRC.indexOf('function pdFinish('));
  ok(/st\.timer\s*=\s*setTimeout\(/.test(startBlock) && /PD_MS \+ 250/.test(startBlock),
    'a burst arms a one-shot deadline timer, so the window closes without rAF');
  ok(/clearTimeout\(st\.timer\)/.test(stopBlock) && /cancelAnimationFrame\(st\.rafId\)/.test(stopBlock),
    'teardown clears both the deadline timer and the pending rAF handle');
  ok(/if \(st\.ltObs\)[\s\S]*?disconnect\(\)/.test(stopBlock) && /st\.binds\[i\][\s\S]*?removeEventListener/.test(stopBlock),
    'teardown disconnects both observers and unbinds every captured listener');

  /* The tally operators are the reason the badge reads "over 100ms": a drift to
   * >= is invisible on a fast machine (no frame lands on the boundary) and the
   * displayed max is rounded to 0.1ms, so a raw 100.04ms frame bills while the
   * cell shows exactly 100ms — asserted on the source (user screenshot 12-06
   * landed on that boundary: 最长单帧 100ms with no tally and a green verdict). */
  const collectBlock = BOOT_SRC.slice(BOOT_SRC.indexOf('function pdCollect('), BOOT_SRC.indexOf('function pdStartRun('));
  ok(/sorted\[i\] > 33\.4\) gt33\+\+/.test(collectBlock) && /sorted\[i\] > 50\) gt50\+\+/.test(collectBlock) &&
    /sorted\[i\] > 100\) gt100\+\+/.test(collectBlock) && !/sorted\[i\] >= /.test(collectBlock),
    'slow-frame tallies are strict > (the "over 100ms" copy stays literally true)',
    collectBlock.match(/sorted\[i\] >=? [0-9.]+\) gt\w+\+\+/g));
}

/* Browser fixtures -----------------------------------------------------
 * The timeline container carries the host's real `overflow-y-auto` class (that
 * is what the sampler keys on — the data-v4-timeline-scroll attribute only
 * appears past ~100 messages) and enough height for 120px+ jumps.
 * The offscreen 1px "frame heartbeat" animation is not decoration: headless
 * Chrome only emits BeginFrames while the compositor has damage, so an idle
 * page starves requestAnimationFrame (probe: 4 callbacks/1.2s without it,
 * ~72 with). Without frames the burst could not measure real deltas. */
const SID = 'sess_perfdiag-1111-2222-3333-444444444444';
const profile = mkdtempSync(join(tmpdir(), 'zprism-perfdiag-chrome-'));
let portHttp = 0;
/* Two real script files (not eval tags): headless Chrome only reports a LoAF
 * script entry when the callback was created by a fetched script, and an eval
 * whose text ends with `//# sourceURL=` yields an entry with an EMPTY scripts
 * array — which is exactly the unattributed state section 4b needs. */
const PD_FIXTURE_SCRIPTS = {
  '/zcode-prism-fixture.js': 'window.__zpPrismStall = function zpPrismStall() { var t = Date.now(); while (Date.now() - t < 170) {} };\n',
  '/host-fixture.js': 'window.__zpHostStall = function zpHostStall() { var t = Date.now(); while (Date.now() - t < 170) {} };\n',
};
const srv = createServer((req, res) => {
  const js = PD_FIXTURE_SCRIPTS[req.url];
  if (js) {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    res.end(js);
    return;
  }
  const html = `<!doctype html><html class="dark"><head>
<style>@keyframes zpFrameHeartbeat{0%{transform:translateX(0)}50%{transform:translateX(.5px)}100%{transform:translateX(0)}}</style>
<script src="/zcode-prism-fixture.js"></script><script src="/host-fixture.js"></script>
</head><body>
<div style="position:fixed;left:-9999px;top:0;width:1px;height:1px;animation:zpFrameHeartbeat 200ms linear infinite"></div>
<div data-workspace-shell="true">
  <section data-workspace-conversation-frame="true">
    <div data-testid="v4-session-pane-workspace-main" data-session-id="${SID}" data-session-lifecycle="ready">
      <div data-testid="v4-timeline" class="flex-1 min-h-0 overflow-y-auto relative" style="height:240px;overflow-y:auto">
        <div style="height:4000px">rows</div>
      </div>
      <div data-testid="v4-composer"><div class="flex items-center gap-2 shrink-0"><button aria-label="发送">send</button></div></div>
    </div>
  </section>
</div>
<div data-project-sidebar-panel="navigation">nav</div>
</body></html>`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', () => { portHttp = srv.address().port; r(); }));

const SETTINGS_FIXTURE = `(function(){
  var old = document.getElementById('fixture-settings-page');
  if (old) old.remove();
  var pg = document.createElement('div');
  pg.id = 'fixture-settings-page';
  pg.setAttribute('data-testid', 'settings-page');
  pg.innerHTML =
    '<aside><nav>' +
    '<button data-testid="settings-section-nav-general">General</button>' +
    '<button data-testid="settings-section-nav-appearance" aria-current="page">Appearance</button>' +
    '</nav></aside><section><main>' +
    '<button data-testid="settings-back-button">back</button>' + // HOST_FACTS #27: the real route ships it → 19d cover
    '<div class="mx-auto"><div data-slot="card">host card</div></div></main></section>';
  document.body.appendChild(pg);
  return 'fixture-on';
})()`;
const LEAVE_SETTINGS = `(function(){
  var pg = document.getElementById('fixture-settings-page');
  if (pg) pg.remove();
  return 'left';
})()`;

const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [`http://127.0.0.1:${portHttp}/`]), {
  stdio: ['ignore', 'ignore', 'pipe'],
});
let stderr = '';
chrome.stderr.on('data', (chunk) => { stderr += chunk; });

/* Cost instrumentation — installed BEFORE the payload boots. "折叠态 0 rAF /
 * 0 observer" is only falsifiable by counting what the code can create. */
const INSTRUMENT = `(function(){
  var c = { rafAdd: 0, rafCancel: 0, poNew: 0, poObs: 0, poDisc: 0, rem: 0, added: {}, types: [],
    toNew: 0, toClear: 0, tiNew: 0 };
  window.__zpc = c;
  var oRaf = window.requestAnimationFrame, oCancel = window.cancelAnimationFrame;
  window.requestAnimationFrame = function (fn) { c.rafAdd++; return oRaf.call(window, fn); };
  window.cancelAnimationFrame = function (id) { c.rafCancel++; return oCancel.call(window, id); };
  var oTo = window.setTimeout, oTc = window.clearTimeout, oTi = window.setInterval;
  window.setTimeout = function () { c.toNew++; return oTo.apply(window, arguments); };
  window.clearTimeout = function () { c.toClear++; return oTc.apply(window, arguments); };
  window.setInterval = function () { c.tiNew++; return oTi.apply(window, arguments); };
  var OPo = window.PerformanceObserver;
  if (typeof OPo === 'function') {
    var W = function (cb) {
      var inst = new OPo(cb);
      c.poNew++;
      var oObs = inst.observe, oDisc = inst.disconnect;
      inst.observe = function (opt) {
        c.poObs++;
        c.types.push((opt && (opt.type || (Array.isArray(opt.entryTypes) ? opt.entryTypes.join('+') : ''))) || '?');
        return oObs.call(inst, opt);
      };
      inst.disconnect = function () { c.poDisc++; return oDisc.call(inst); };
      return inst;
    };
    try { W.supportedEntryTypes = OPo.supportedEntryTypes; } catch (e) {}
    window.PerformanceObserver = W;
  }
  var WATCH = { wheel: 1, touchstart: 1, pointerdown: 1, keydown: 1, scroll: 1 };
  var oAdd = EventTarget.prototype.addEventListener, oRem = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (type) {
    if (this === document && WATCH[type]) c.added[type] = (c.added[type] || 0) + 1;
    return oAdd.apply(this, arguments);
  };
  EventTarget.prototype.removeEventListener = function (type) {
    if (this === document && WATCH[type]) c.rem++;
    return oRem.apply(this, arguments);
  };
  return true;
})()`;
const COST = `(function(){
  var c = window.__zpc, n = 0;
  for (var k in c.added) n += c.added[k];
  return { rafAdd: c.rafAdd, rafCancel: c.rafCancel, poNew: c.poNew, poObs: c.poObs,
    poDisc: c.poDisc, add: n, rem: c.rem, net: n - c.rem, types: c.types.join('+'),
    toNew: c.toNew, toClear: c.toClear, tiNew: c.tiNew };
})()`;
/* Starves frame delivery while keeping the request counter honest: the burst is
 * then a sampler whose rAF callback never runs, so only the generation disposer
 * can release its bindings (this is the occluded-window case in production). */
const STARVE_RAF = `(function(){
  var c = window.__zpc; window.__zpcRaf = window.requestAnimationFrame;
  window.requestAnimationFrame = function () { c.rafAdd++; return 0; };
  return 1;
})()`;
const RESTORE_RAF = `(function(){ if (window.__zpcRaf) window.requestAnimationFrame = window.__zpcRaf; return 1; })()`;
const LS_KEYS = `(function(){ var a = []; for (var i = 0; i < localStorage.length; i++) a.push(localStorage.key(i)); return a.sort().join(','); })()`;
const SNAP = `(function(){
  var card = document.getElementById('zprism-settings-card');
  var root = card ? card.querySelector('[data-pdiag="root"]') : null;
  var body = root ? root.querySelector('[data-pdiag="body"]') : null;
  var badge = root ? root.querySelector('[data-pdiag="badge"]') : null;
  var arm = root ? root.querySelector('[data-pdiag="arm"]') : null;
  var cell = function (k) {
    var el = root && root.querySelector('[data-pdiag-stat="' + k + '"]');
    return el ? el.textContent : null;
  };
  var grp = card ? card.querySelector('[data-group="config"]') : null;
  var about = card ? card.querySelector('.zp-sc-about') : null;
  return {
    hasRoot: !!root,
    title: (function () { var e = root && root.querySelector('.zp-sc-diag-title'); return e ? e.textContent : null; })(),
    inConfigGroup: !!(grp && root && grp.contains(root)),
    beforeAbout: !!(root && about && (root.compareDocumentPosition(about) & 4) === 4),
    open: !!(root && root.classList.contains('zp-sc-diag-open')),
    bodyHidden: body ? !!body.hidden : null,
    badge: badge ? badge.textContent : null,
    badgeCls: badge ? (badge.classList.contains('zp-sc-diag-ok') ? 'ok'
      : (badge.classList.contains('zp-sc-diag-err') ? 'err' : '')) : null,
    armLabel: arm ? { t: arm.textContent, dis: !!arm.disabled } : null,
    stats: { p95: cell('p95'), max: cell('max'), laf: cell('laf'), style: cell('style'), prism: cell('prism'), jump: cell('jump') },
    leg: (function () { var e = root && root.querySelector('[data-pdiag="leg"]'); return e ? e.textContent : null; })(),
    legHidden: (function () { var e = root && root.querySelector('[data-pdiag="leg"]'); return e ? !!e.hidden : null; })(),
    statCells: root ? root.querySelectorAll('[data-pdiag-stat]').length : -1,
    topCount: (function () { var e = root && root.querySelector('[data-pdiag="topCount"]'); return e ? e.textContent : null; })(),
    topList: (function () { var e = root && root.querySelector('[data-pdiag="topList"]'); return e ? e.textContent : null; })(),
    topLines: root ? [].map.call(root.querySelectorAll('[data-pdiag="topList"] .zp-sc-diag-line'), function (d) { return d.textContent; }) : null,
    segPrism: (function () { var e = root && root.querySelector('[data-pdiag-seg="prism"]'); return e ? e.style.width : null; })(),
    rowsInDom: card ? card.querySelectorAll('.zp-sc-row').length : -1,
    orphans: document.querySelectorAll('[data-pdiag]').length,
    state: window.__zprism.settings.perf.state(),
  };
})()`;
/* arm / expand strictly through the delegated DOM click path (the code a real
 * click runs) — never a synthetic Escape, never a private function call */
const clickPd = (which) => `(function(){
  var el = document.querySelector('#zprism-settings-card [data-pdiag="${which}"]');
  if (!el) return 'no-el';
  el.click();
  return 'clicked';
})()`;

let armedCost = null; // listener/observer baseline right before a burst
let parkedNet = 0; // net document listeners while parked (residue reference)

try {
  let cdpPort = 0;
  const ready = await waitFor(() => {
    const m = devToolsPortMatch(profile, stderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, 25_000, 100);
  ok(ready, 'headless Chrome booted with the timeline fixture', ready ? '' : stderr.slice(-240));

  const target = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${portHttp}` });
  if (!target) throw new Error(`no page target (stderr tail: ${stderr.slice(-240)})`);
  const c = new CdpClient(target.webSocketDebuggerUrl);
  await c.connect();
  const ev = (expr) => c.evalJson(expr);
  ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${portHttp}`, '[data-session-id]')), 'fixture document committed before boot injection');
  ok((await ev(INSTRUMENT)).value === true, 'rAF / PerformanceObserver / listener counters installed pre-boot');

  await ev(BOOT_SRC);
  ok(await waitFor(async () => (await ev('Boolean(window.__zprism && window.__zprism.settings)')).value === true), 'boot.js mounts the settings API before the sub-card assertions');
  await sleep(200);

  /* ---- 1. structure + i18n ---------------------------------------------- */
  console.log('1. sub-card structure (config group, folded by default):');
  {
    await ev(SETTINGS_FIXTURE);
    ok((await ev('window.__zprism.settings.mount()')).value === true, 'settings card mounts on the appearance fixture');
    const s = (await ev(SNAP)).value;
    ok(s.hasRoot && s.inConfigGroup, 'checkup sub-card renders inside the config group', s);
    ok(s.beforeAbout, 'sub-card sits between the export/import block and the about footer', s.beforeAbout);
    ok(s.rowsInDom === 28, 'control-row inventory unchanged by the sub-card (28 rows, incl. the hud-width stepper)', s.rowsInDom);
    ok(s.open === false && s.bodyHidden === true, 'folded by default: body hidden, no open class', s);
    ok(s.badgeCls === '' && /0 rAF/.test(s.badge || ''), 'idle badge is neutral and reads "standby · 0 rAF"', s.badge);
    ok(eq([s.state.open, s.state.armed, s.state.running, s.state.verdict], [false, false, false, 'none']),
      'fresh boot state = folded / unarmed / not running / no result', s.state);
    ok(Object.keys(s.stats).every((k) => s.stats[k] === '—'), 'metric cells show the empty placeholder', s.stats);

    /* locale parity is observed in the DOM: uiT() silently falls back to en
     * for a missing key, so a zh render is the only honest proof */
    ok(/checkup/i.test(s.title || '') && /Arm 10s/.test(s.armLabel.t || ''), 'panel copy renders in English', s.title);
    await ev(`(function(){ var w = document.getElementById('zp-sc-lang');
      var b = w && w.querySelector('button[data-v="zh"]'); if (b) b.click(); return 'zh'; })()`);
    await sleep(150);
    const zh = (await ev(SNAP)).value;
    ok(zh.title === '渲染性能按需体检' && /武装 10 秒/.test(zh.armLabel.t || ''),
      'language switch re-renders the sub-card from the zh table', { title: zh.title, arm: zh.armLabel.t });
    ok(/待命 · 0 rAF/.test(zh.badge || ''), 'badge copy is localised too', zh.badge);
    ok(zh.open === false && zh.bodyHidden === true, 'the rebuild after a language switch stays folded');
    await ev(`(function(){ var w = document.getElementById('zp-sc-lang');
      var b = w && w.querySelector('button[data-v="en"]'); if (b) b.click(); return 'en'; })()`);
    await sleep(150);

    ok((await ev('window.__zprism.settings.perf.verdict(16.8, 0)')).value === 'ok', 'API verdict() agrees with the pure guard (ok)');
    ok((await ev('window.__zprism.settings.perf.verdict(186, 19)')).value === 'bad', 'API verdict() agrees with the pure guard (bad)');
    ok(eq(
      (await ev(`['zcode-prism-boot.js','index-Dh92kLmN.js','about:client#main'].map(window.__zprism.settings.perf.classify)`)).value,
      ['prism', 'host', 'other'],
    ), 'API classify() bills PRISM, not the host bundle');
  }

  /* ---- 2. steady-state cost floor --------------------------------------- */
  console.log('2. steady-state cost floor (folded → expanded → armed):');
  {
    const lsBase = (await ev(LS_KEYS)).value;
    const base = (await ev(COST)).value;
    await sleep(1400); // spans a full 1s settings-card tick
    const idle = (await ev(COST)).value;
    ok(idle.rafAdd === base.rafAdd && idle.poNew === base.poNew && idle.add === base.add && idle.tiNew === base.tiNew,
      'folded sub-card over a full tick: 0 rAF / 0 observer / 0 document listeners / 0 interval', { base, idle });

    ok((await ev(clickPd('toggle'))).value === 'clicked', 'header toggles through the delegated click path');
    const open = (await ev(SNAP)).value;
    ok(open.open === true && open.bodyHidden === false, 'expanding reveals the body');
    ok(open.armLabel && /Arm/.test(open.armLabel.t) && open.armLabel.dis === false,
      'arm button is labelled and enabled in standby', open.armLabel);
    await sleep(1200);
    const opened = (await ev(COST)).value;
    ok(opened.rafAdd === idle.rafAdd && opened.poNew === idle.poNew && opened.add === idle.add && opened.tiNew === idle.tiNew,
      'an expanded panel with no burst still costs 0 rAF / 0 observer / 0 listeners / 0 interval', { idle, opened });

    ok((await ev(clickPd('arm'))).value === 'clicked', 'arming runs through the click path');
    const armed = (await ev(SNAP)).value;
    ok(armed.state.armed === true && armed.state.running === false, 'arming never starts a burst from the cover view', armed.state);
    ok(/back to chat/.test(armed.badge || ''), 'armed badge points at the chat flip', armed.badge);
    ok(/Cancel/.test(armed.armLabel.t), 'arm button flips to cancel while armed', armed.armLabel);
    await sleep(1200);
    armedCost = (await ev(COST)).value;
    parkedNet = armedCost.net;
    ok(armedCost.rafAdd === opened.rafAdd && armedCost.poNew === opened.poNew && armedCost.add === opened.add && armedCost.tiNew === opened.tiNew,
      'armed-and-waiting is still 0 rAF / 0 observer / 0 listeners / 0 interval', { opened, armedCost });
    ok((await ev(LS_KEYS)).value === lsBase, 'arming writes nothing to localStorage');
    await ev(clickPd('arm'));
    ok((await ev(SNAP)).value.state.armed === false, 'second click cancels the arm');
  }

  /* ---- 3. arm → cover→chat edge → auto-park ----------------------------- */
  console.log('3. arm → cover→chat flip → self-closing 10s burst:');
  {
    await ev(clickPd('arm'));
    ok((await ev('window.__zprism.view.sync()')).value === true, 'appearance settings page is a covered view');
    ok((await ev(SNAP)).value.state.running === false, 'still idle while the cover view is up');
    await ev(LEAVE_SETTINGS);
    ok((await ev('window.__zprism.view.sync()')).value === false, 'leaving settings flips the gate to the chat view');
    const started = await waitFor(async () => (await ev('window.__zprism.settings.perf.state().running')).value === true, 2000, 50);
    ok(started, 'cover→chat edge auto-started the armed burst through 19d (no API call)', started);
    const st = (await ev('window.__zprism.settings.perf.state()')).value;
    ok(st.armed === false, 'the arm flag is consumed once the window opens', st);
    await ev('window.__zprism.settings.mount()');
    ok((await ev(SNAP)).value.hasRoot === false, 'the burst keeps running with no settings card mounted');
    const inflight = (await ev(COST)).value;
    ok(inflight.rafAdd > armedCost.rafAdd, 'the burst really drives rAF (frame deltas)', inflight.rafAdd - armedCost.rafAdd);
    ok(inflight.toNew - armedCost.toNew >= 1 && inflight.tiNew === armedCost.tiNew,
      'the window schedules a one-shot deadline, never a repeating interval',
      { toNew: inflight.toNew - armedCost.toNew, tiNew: inflight.tiNew - armedCost.tiNew });

    const t1 = Date.now();
    const done = await waitFor(async () => (await ev('window.__zprism.settings.perf.state().running')).value === false, 16_000, 100);
    const windowMs = Date.now() - t1;
    ok(done && windowMs >= 9000 && windowMs <= 14_000, `window closes itself after ~10s (measured ${windowMs}ms)`, windowMs);
    await sleep(300);
    const cost = (await ev(COST)).value;
    ok(cost.poNew > armedCost.poNew && /longtask/.test(cost.types), 'longtask observer attached for the window', cost.types);
    ok(cost.rafCancel > armedCost.rafCancel, 'the pending rAF handle is cancelled on stop', cost.rafCancel - armedCost.rafCancel);
    ok(cost.toClear - inflight.toClear >= 1, 'the deadline timer is cleared on stop (no orphan timer)', cost.toClear - inflight.toClear);
    ok((cost.poDisc - armedCost.poDisc) >= (cost.poNew - armedCost.poNew), 'every observer the burst created was disconnected',
      { created: cost.poNew - armedCost.poNew, disconnected: cost.poDisc - armedCost.poDisc });
    ok(cost.net === parkedNet, 'every document listener the burst added is removed (net residue = parked baseline)',
      { net: cost.net, parkedNet });
    await sleep(1200);
    const after = (await ev(COST)).value;
    ok(after.rafAdd === cost.rafAdd && after.poNew === cost.poNew && after.net === cost.net,
      'post-burst steady state is back to 0 rAF / 0 observer / 0 listeners', { cost, after });
    parkedNet = after.net;

    const r = (await ev('window.__zprism.settings.perf.state()')).value;
    ok(r.running === false && r.armed === false, 'auto-park leaves nothing running or armed', r);
    ok(['ok', 'warn', 'bad'].includes(r.verdict), `burst produced a verdict (${r.verdict})`, r);
    ok(r.frames > 5 && r.p95Ms > 0 && r.maxMs >= r.p95Ms, 'frame percentiles are populated', r);
    ok(typeof r.gt100 === 'number' && r.gt100 >= 0, 'slow-frame counter is populated', r.gt100);
    /* rounding-safe: the max cell is shown to 0.1ms while the tally compares raw
     * deltas, so only these two directions can ever hold (a 100.04ms frame bills
     * and displays as 100ms — the boundary the user screenshot landed on) */
    ok(!(r.maxMs > 100) || r.gt100 > 0, 'a max above 100ms is always billed as a slow frame', { maxMs: r.maxMs, gt100: r.gt100 });
    ok(!(r.gt100 > 0) || r.maxMs >= 100, 'a billed slow frame never shows a max below 100ms', { maxMs: r.maxMs, gt100: r.gt100 });
    ok(r.jumpFollow + r.jumpBottom + r.jumpOther === r.jumps, 'jump classes partition the jump count', r);
  }

  /* ---- 4. results back in the card -------------------------------------- */
  console.log('4. result rendering, copy summary, clear:');
  let quietTopText = null; // section 4b compares the two "no rows" strings
  {
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await sleep(200);
    const s = (await ev(SNAP)).value;
    ok(s.hasRoot === true && s.open === true, 'sub-card survives the remount still expanded', s);
    const wantCls = s.state.verdict === 'ok' ? 'ok' : (s.state.verdict === 'bad' ? 'err' : '');
    ok(s.badgeCls === wantCls, 'badge tint follows the verdict (ok / warn-neutral / bad)', { wantCls, got: s.badgeCls, verdict: s.state.verdict });
    ok(/P95/.test(s.badge || ''), `badge carries the P95 summary: "${s.badge}"`, s.badge);
    ok(s.badge.split('·').length === (s.state.gt100 > 0 ? 3 : 2),
      'badge names the slow-frame count exactly when the verdict counted one', { badge: s.badge, gt100: s.state.gt100 });
    ok(/×>100/.test(s.stats.max) === (s.state.gt100 > 0),
      'the max cell takes the >100ms tally only when it is non-zero', s.stats.max);
    ok(Object.keys(s.stats).every((k) => s.stats[k] && s.stats[k] !== '—'), 'all six metric cells are filled', s.stats);
    ok(/ms/.test(s.stats.p95) && /ms/.test(s.stats.style) && /%/.test(s.stats.prism), 'cells carry units', s.stats);
    ok(/ms/.test(s.leg || '') && !/[{}]/.test(s.leg || '') && s.legHidden === false,
      'attribution legend is resolved text, not a raw template, and stays visible (shared .zp-sc-diag-errtxt class)', s.leg);

    const sum = (await ev('window.__zprism.settings.perf.summary()')).value;
    let parsed = null;
    try { parsed = JSON.parse(sum); } catch (e) {}
    ok(parsed && parsed.raf && parsed.loaf && parsed.attributionMs && parsed.prismSharePct !== undefined,
      'summary() is valid desensitised JSON', sum ? sum.slice(0, 70) : sum);
    ok(!parsed || !sum.includes(SID), 'summary contains no session id or message content');

    const cp = (await ev(`(function(){
      var out = null, orig = console.log;
      console.log = function () { out = Array.prototype.slice.call(arguments).join(' '); };
      document.querySelector('#zprism-settings-card [data-pdiag="copy"]').click();
      console.log = orig;
      return { out: out, st: document.querySelector('#zprism-settings-card [data-pdiag="status"]').textContent };
    })()`)).value;
    ok(/copied|blocked/.test(cp.st || ''), 'status line reports the copy outcome', cp.st);
    ok((cp.st || '').indexOf('{') === -1, 'status line has no unresolved template placeholder', cp.st);
    ok(!cp.out || /perf summary/.test(cp.out), 'console fallback line is tagged when execCommand is refused', cp.out);

    await ev(clickPd('clear'));
    const cl = (await ev(SNAP)).value;
    ok(cl.state.verdict === 'none' && cl.badgeCls === '' && /0 rAF/.test(cl.badge), 'clear returns the badge to standby', cl);
    ok(cl.stats.p95 === '—', 'metric cells fall back to the placeholder after clear', cl.stats);
    /* Captured AFTER the explicit clear, not before it: section 3's burst leaves
     * a result behind, and on Windows LoAF reports long frames there, so the
     * "no rows" wording was the unattributed one — making section 4b compare
     * that string against itself (red on Windows CI only). Post-clear is a
     * genuine no-result slate on every platform, so assert THAT property
     * directly rather than "the two strings differ" (which is vacuously true
     * on macOS, where the pre-clear slate already carries no LoAF frames). */
    quietTopText = cl.topList;
    ok(/no measurement|尚无测量/i.test(quietTopText || ''),
      'the quiet wording is the no-result copy, not a leftover verdict', quietTopText);
  }

  /* ---- 4b. attribution rows from real LoAF entries ------------------------
   * The live 4.1.2 settings route produced long frames whose LoAF entries
   * carry no script at all (docs/HOST_FACTS.md #32), so "no rows" has three
   * different meanings — the first copy claimed "no PRISM long frame" for all
   * of them. Fetched script files are the only way to get a real sourceURL
   * through headless Chrome, so this drives them through the live observers. */
  console.log('4b. LoAF attribution rows and the three "no rows" states:');
  {
    const msRaw = /var PD_SCRIPT_MS = (\d+)/.exec(BOOT_SRC);
    const PD_SCRIPT_MS = msRaw ? Number(msRaw[1]) : 0;
    ok(PD_SCRIPT_MS > 0 && PD_SCRIPT_MS < 60, 'the row threshold constant is readable and sane', PD_SCRIPT_MS);
    await ev(LEAVE_SETTINGS);
    await ev('window.__zprism.view.sync()');
    await ev('window.__zprism.settings.perf.reset()');
    await ev('window.__zprism.settings.perf.run(true)');
    await sleep(250);
    await ev('setTimeout(window.__zpPrismStall, 40)'); // fetched → PRISM bucket
    await ev('setTimeout(window.__zpHostStall, 340)'); // fetched → host bucket
    await ev(`setTimeout(function zpPlainStall(){var t=Date.now();while(Date.now()-t<170){}},640);`); // eval → other
    const billed = await waitFor(async () => (await ev('window.__zprism.settings.perf.state()')).value.running === false, 16_000, 100);
    const bs = (await ev('window.__zprism.settings.perf.state()')).value;
    ok(billed && bs.loafCount >= 3, 'three real long frames recorded', bs.loafCount);
    ok(bs.prismMs >= 150 && bs.topLen >= 3, 'a fetched PRISM script bills into both the bucket and a table row', { prismMs: bs.prismMs, topLen: bs.topLen });
    const bsum = JSON.parse((await ev('window.__zprism.settings.perf.summary()')).value);
    ok(bsum.attributionMs.prism >= 150 && bsum.attributionMs.host >= 150 && bsum.attributionMs.other >= 150,
      'the three buckets stay separate on real LoAF entries', bsum.attributionMs);

    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await sleep(200);
    const b4 = (await ev(SNAP)).value;
    ok(b4.open === true, 'the sub-card stays expanded across the burst', b4.open);
    ok(bs.gt100 >= 3, 'the three injected stalls bill as slow frames', bs.gt100);
    ok(b4.badge.split('·').length === 3 && (b4.badge || '').includes(String(bs.gt100)),
      'the folded badge shows the slow-frame count that drove the verdict', { badge: b4.badge, gt100: bs.gt100 });
    ok(/×>100/.test(b4.stats.max) && (b4.stats.max || '').includes(String(bs.gt100)),
      'the max cell merges the tally instead of the grid growing a 7th slot', b4.stats.max);
    ok(b4.statCells === 6, 'metric grid keeps its 6-cell 3-column rhythm (shared with subtitle diagnostics)', b4.statCells);
    ok(b4.topLines && b4.topLines.length === bs.topLen, 'one DOM row per attributed script', { dom: b4.topLines && b4.topLines.length, topLen: bs.topLen });
    ok(b4.topLines.some((l) => /zcode-prism-fixture\.js/.test(l) && /zpPrismStall/.test(l)), 'PRISM row names the script and its function', b4.topLines);
    ok(b4.topLines.some((l) => /host-fixture\.js/.test(l)), 'host row names the host bundle', b4.topLines);
    ok(b4.topLines.some((l) => /<anonymous>/.test(l)), 'untagged callback is listed as anonymous, never as host', b4.topLines);
    ok(b4.topLines.every((l) => /user-callback/.test(l)), 'every row carries the LoAF invoker type', b4.topLines);
    ok(parseFloat(b4.segPrism) > 0, 'the PRISM segment takes a real share of the bar', b4.segPrism);

    /* unattributed long frame: an eval whose text ends with //# sourceURL=
     * records the frame but no script — must not read as a PRISM verdict */
    await ev(LEAVE_SETTINGS);
    await ev('window.__zprism.view.sync()');
    await ev('window.__zprism.settings.perf.reset()');
    await ev('window.__zprism.settings.perf.run(true)');
    await sleep(250);
    await ev(`setTimeout(function zpEvalStall(){var t=Date.now();while(Date.now()-t<170){}},40);\n//# sourceURL=zcode-prism-fixture.js`);
    const unattr = await waitFor(async () => (await ev('window.__zprism.settings.perf.state()')).value.running === false, 16_000, 100);
    const ua = (await ev('window.__zprism.settings.perf.state()')).value;
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await sleep(200);
    const uaSnap = (await ev(SNAP)).value;
    ok(unattr && ua.loafCount >= 1 && ua.topLen === 0, 'a long frame with no script entry is still counted', { loaf: ua.loafCount, topLen: ua.topLen });
    ok(uaSnap.topCount === '0' && new RegExp(String(PD_SCRIPT_MS)).test(uaSnap.topList || ''),
      'the empty table states the script threshold instead of guessing', uaSnap.topList);
    ok(!/PRISM/i.test(uaSnap.topList || ''), 'the unattributed state makes no claim about PRISM', uaSnap.topList);
    ok(quietTopText !== uaSnap.topList, 'the quiet state and the unattributed state are different strings', { quiet: quietTopText, unattributed: uaSnap.topList });

    /* hand §5 a clean slate: its "reset slate before the lifecycle run" step
     * assumes no burst result is on screen */
    await ev(LEAVE_SETTINGS);
    await ev('window.__zprism.view.sync()');
    await ev('window.__zprism.settings.perf.reset()');
    ok((await ev('window.__zprism.settings.perf.state()')).value.verdict === 'none',
      'section 4b hands the lifecycle run an empty result slate');
  }

  /* ---- 5. cross-route lifecycle (arm → burst → cover interrupts) ---------- */
  console.log('5. cross-route lifecycle (cover interrupts, arm survives):');
  {
    await ev(LEAVE_SETTINGS);
    await sleep(1300);
    ok((await ev('window.__zprism.view.sync()')).value === false, 'leaving settings is the chat view');
    ok((await ev('window.__zprism.settings.perf.state()')).value.verdict === 'none', 'reset slate before the lifecycle run');
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    ok((await ev('window.__zprism.view.sync()')).value === true, 're-entering settings is a covered view');
    const fresh = (await ev(SNAP)).value;
    ok(fresh.state.running === false && fresh.state.armed === false, 'an unarmed cover→chat→cover round trip starts nothing', fresh.state);

    const netBase = (await ev(COST)).value.net;
    await ev(clickPd('arm'));
    ok((await ev(SNAP)).value.state.armed === true, 'armed from the settings card');
    await ev(LEAVE_SETTINGS);
    await ev('window.__zprism.view.sync()');
    ok((await ev('window.__zprism.settings.perf.state()')).value.running === true, 'flip back to chat opens the window');
    await sleep(900);
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev('window.__zprism.view.sync()'); // chat→cover edge
    await sleep(200);
    const cut = (await ev('window.__zprism.settings.perf.state()')).value;
    ok(cut.running === false && cut.armed === true && cut.verdict === 'none',
      'returning to Settings mid-burst discards the partial window and keeps the arm', cut);
    const badge = (await ev(SNAP)).value;
    ok(/back to chat/.test(badge.badge || ''), 'badge invites the retry instead of a result', badge.badge);
    const cutCost = (await ev(COST)).value;
    ok(cutCost.net === netBase, 'interrupted burst releases its own listeners on the cover edge',
      { net: cutCost.net, netBase });

    await ev(LEAVE_SETTINGS);
    await ev('window.__zprism.view.sync()');
    ok((await ev('window.__zprism.settings.perf.state()')).value.running === true, 'the kept arm auto-retries on the next flip');
    const stopped = (await ev('window.__zprism.settings.perf.stop()')).value;
    ok(stopped.running === false && stopped.armed === false && stopped.verdict !== 'none',
      'stop() closes a window early and still yields a verdict (test seam)', stopped);
    await ev('window.__zprism.settings.perf.reset()');
  }

  /* ---- 6. scroll-jump classification ------------------------------------ */
  console.log('6. scroll-jump classification (no-input vs user-input):');
  {
    await ev(LEAVE_SETTINGS);
    await ev('window.__zprism.view.sync()');
    await ev('window.__zprism.settings.perf.run(true)');
    const J = `(function(){ var el = document.querySelector('[data-testid="v4-timeline"]'); return { top: el.scrollTop, sh: el.scrollHeight, ch: el.clientHeight }; })()`;
    const geo = (await ev(J)).value;
    ok(geo.sh > geo.ch + 400, 'fixture timeline is actually scrollable', geo);

    // user-driven: wheel immediately followed by a big jump → must NOT count
    await ev(`(function(){
      var el = document.querySelector('[data-testid="v4-timeline"]');
      el.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
      el.scrollTop = 400;
      return 1;
    })()`);
    await sleep(400); // past the 200ms input window
    ok((await ev('window.__zprism.settings.perf.state()')).value.jumps === 0,
      'a scroll right after user input is not classified as a jump', (await ev('window.__zprism.settings.perf.state()')).value);

    await ev(`(function(){
      var el = document.querySelector('[data-testid="v4-timeline"]');
      el.setAttribute('data-following', 'true');
      el.scrollTop = 1600;
      return 1;
    })()`);
    await sleep(200);
    await ev(`(function(){
      var el = document.querySelector('[data-testid="v4-timeline"]');
      el.removeAttribute('data-following');
      el.scrollTop = el.scrollHeight; // lands pinned to the bottom
      return 1;
    })()`);
    await sleep(200);
    await ev(`(function(){
      var el = document.querySelector('[data-testid="v4-timeline"]');
      el.scrollTop = 1900; // upward teleport, not following, not bottom
      return 1;
    })()`);
    await sleep(250);
    const jp = (await ev('window.__zprism.settings.perf.stop()')).value;
    ok(jp.jumpFollow >= 1, 'following=true re-anchors bill as a follow jump', jp);
    ok(jp.jumpBottom >= 1, 'a pinned-to-bottom teleport bills as a bottom jump', jp);
    ok(jp.jumpOther >= 1, 'any other teleport bills as an other jump', jp);
    ok(jp.jumpFollow + jp.jumpBottom + jp.jumpOther === jp.jumps, 'jump classes partition the total', jp);
    ok(jp.frames > 0 && jp.verdict !== 'none', 'early stop() still yields a usable window', jp);

    // a small (sub-threshold) drift must never count
    await ev('window.__zprism.settings.perf.reset()');
    await ev('window.__zprism.settings.perf.run(true)');
    await sleep(350);
    await ev(`(function(){ var el = document.querySelector('[data-testid="v4-timeline"]'); el.scrollTop = 1960; return 1; })()`);
    await sleep(250);
    const small = (await ev('window.__zprism.settings.perf.stop()')).value;
    ok(small.jumps === 0, 'a <120px drift with no input is not a jump', small);
    await ev('window.__zprism.settings.perf.reset()');

    /* A programmatic run is not an armed window: interrupting it must discard
     * it without silently re-arming — that distinction is pdRun.fromArm. */
    await ev('window.__zprism.settings.perf.run(true)');
    await sleep(300);
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev('window.__zprism.view.sync()');
    const cutBack = await waitFor(async () => (await ev('window.__zprism.settings.perf.state()')).value.running === false, 2500, 100);
    const forced = (await ev('window.__zprism.settings.perf.state()')).value;
    ok(cutBack && forced.armed === false && forced.verdict === 'none',
      'a forced run cut by the cover view leaves no phantom arm behind', forced);
    await ev(LEAVE_SETTINGS);
    await ev('window.__zprism.view.sync()');
    await sleep(700); // spans 19d ticks: a phantom arm would auto-restart here
    ok((await ev('window.__zprism.settings.perf.state()')).value.running === false,
      'the discarded forced run does not auto-restart on the next flip');
    await ev('window.__zprism.settings.perf.reset()');
  }

  /* ---- 7. hot upgrade / teardown residue -------------------------------- */
  console.log('7. hot upgrade (new generation) leaves zero residue:');
  {
    await ev('window.__zprism.settings.perf.run(true)');
    await sleep(400);
    const before = (await ev(COST)).value;
    ok(before.net > parkedNet, 'live burst holds its listeners before the upgrade', { before, parkedNet });
    await ev('(function(){ delete window.__zprism; return 1; })()');
    await ev(BOOT_SRC); // zpStart → zpSweepStale → __zpCleanup (old gen disposers)
    await sleep(250);
    const st = (await ev('window.__zprism.settings.perf.state()')).value;
    ok(st.running === false && st.armed === false && st.open === false && st.verdict === 'none',
      'new generation resets the sub-card to folded standby with no result', st);
    const cost = (await ev(COST)).value;
    ok(cost.net === parkedNet, 'old generation released every listener on teardown', { cost, parkedNet });
    ok(cost.rafCancel > before.rafCancel, 'old generation cancelled its rAF handle', cost.rafCancel - before.rafCancel);

    /* Same proof with the rAF self-stop removed from the table: a burst whose
     * frame callbacks never arrive can only be released by __zpCleanup. */
    await ev(STARVE_RAF);
    await ev('window.__zprism.settings.perf.run(true)');
    await sleep(400);
    const starved = (await ev('window.__zprism.settings.perf.state()')).value;
    ok(starved.running === true && starved.frames === 0, 'the starved burst measured no frames (no tick ran)', starved);
    const sb = (await ev(COST)).value;
    await ev('(function(){ delete window.__zprism; return 1; })()');
    await ev(BOOT_SRC);
    await sleep(250);
    const sa = (await ev(COST)).value;
    ok(sa.rem - sb.rem >= 5, 'disposer unbound all five listeners without a single frame callback', sa.rem - sb.rem);
    ok(sa.poDisc - sb.poDisc >= 2, 'disposer disconnected both observers without a frame callback', sa.poDisc - sb.poDisc);
    await ev(RESTORE_RAF);
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    const s = (await ev(SNAP)).value;
    ok(s.hasRoot === true && s.open === false && s.state.running === false, 'remounted sub-card is folded standby', s);
    await ev(LEAVE_SETTINGS);
    await ev('window.__zprism.settings.mount()');
    await sleep(1200);
    ok((await ev('document.querySelectorAll("[data-pdiag]").length')).value === 0,
      'leaving settings removes every [data-pdiag] node (no orphan)');
    const fin = (await ev(COST)).value;
    await sleep(1300);
    const fin2 = (await ev(COST)).value;
    ok(fin2.rafAdd === fin.rafAdd && fin2.poNew === fin.poNew && fin2.net === parkedNet,
      'final idle: 0 rAF / 0 observer / 0 listener residue', { fin, fin2 });
  }
} catch (err) {
  ok(false, 'suite ran without harness errors', err && err.message);
} finally {
  try { chrome.kill('SIGKILL'); } catch (e) {}
  await sleep(150);
  srv.close();
  rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
