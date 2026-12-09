#!/usr/bin/env node
// settings-center-test.mjs — P0 settings-center card (tabs / presets / dim /
// dynamic hint / whitelist export / validated import / reset) offline
// verification. Drives the schema-driven card mounted in a synthetic host
// settings-page fixture; zero touch on live ZCode. Also guards that the 19f
// render-perf sub-card folds into the config group without touching the
// control-row inventory.
// Usage: node app/tools/settings-center-test.mjs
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
/* The card prints PRISM_VERSION straight from the payload; pin the assertion
 * to the source of truth instead of a release-literal that rots on every bump. */
const PRISM_VER = (BOOT_SRC.match(/var PRISM_VERSION = '([^']+)'/) || [])[1] || '';

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 10_000, stepMs = 100) {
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

console.log('Settings center card (headless Chrome):');

const SID = 'sess_setcenter-1111-2222-3333-444444444444';
const profile = mkdtempSync(join(tmpdir(), 'zprism-setcenter-chrome-'));
let portHttp = 0;
const srv = createServer((req, res) => {
  const html = `<!doctype html><html class="dark"><body>
<div id="root"></div>
<div data-workspace-shell="true">
  <section data-workspace-conversation-frame="true">
    <div data-testid="v4-session-pane-workspace-main" data-session-id="${SID}" data-session-lifecycle="ready">
      <div data-testid="v4-timeline"></div>
      <div data-testid="v4-composer"></div>
    </div>
  </section>
</div>
</body></html>`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', () => { portHttp = srv.address().port; r(); }));

const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
  `http://127.0.0.1:${portHttp}/index.html`,
]), { stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
chrome.stderr.on('data', (chunk) => { stderr += chunk; });

// host settings-page fixture: the native settings card mounts inside it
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
    '</nav></aside>' +
    '<section><main><div class="mx-auto"><div data-slot="card">host card</div></div></main></section>';
  document.body.appendChild(pg);
  return 'fixture-on';
})()`;
const SETTINGS_FIXTURE_OFF = `(function(){
  var old = document.getElementById('fixture-settings-page');
  if (old) old.remove();
  ['zprism-settings-card', 'zprism-settings-style'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.remove();
  });
  try { localStorage.removeItem('__zprism-settings-tab'); } catch (e) {}
  try { localStorage.removeItem('__zprism-cfg-outbox'); } catch (e) {}
  try { localStorage.removeItem('__zprism-cfg-ack'); } catch (e) {}
  return 'fixture-off';
})()`;
/* settings-card control driver (C mixed layout): select containers drive the
 * inner <select>, seg/dual containers click the matching button */
const fireSetting = (id, v) => `(function(){
  var c = document.getElementById('${id}');
  if (!c) return 'no-control';
  var sel = c.tagName === 'SELECT' ? c : c.querySelector('select');
  if (sel) {
    var setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, '${v}');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return c.getAttribute('data-value');
  }
  var btn = c.querySelector('button[data-v="${v}"]');
  if (!btn) return 'no-option';
  btn.click();
  return c.getAttribute('data-value');
})()`;
/* slide-switch driver: native checked setter + bubbling change event */
const fireSwitch = (id, on) => `(function(){
  var sw = document.getElementById('${id}');
  if (!sw) return 'no-control';
  var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked').set;
  setter.call(sw, ${on ? 'true' : 'false'});
  sw.dispatchEvent(new Event('change', { bubbles: true }));
  return sw.checked;
})()`;
/* card snapshot: tab state, group visibility, presets, summary, dims */
const SNAP = `(function(){
  var card = document.getElementById('zprism-settings-card');
  if (!card) return { present: false };
  var tabs = {};
  card.querySelectorAll('.zp-sc-tab').forEach(function (b) {
    tabs[b.getAttribute('data-tab')] = b.getAttribute('aria-selected');
  });
  var groups = {};
  card.querySelectorAll('.zp-sc-group').forEach(function (g) {
    groups[g.getAttribute('data-group')] = !g.hidden;
  });
  var pills = {};
  card.querySelectorAll('.zp-sc-pill[data-preset]').forEach(function (p) {
    pills[p.getAttribute('data-preset')] = p.classList.contains('zp-sc-on');
  });
  var vals = {};
  ['zp-sc-th-dark', 'zp-sc-th-light', 'zp-sc-lang', 'zp-sc-motion', 'zp-sc-ambient',
   'zp-sc-beam', 'zp-sc-rim',
   'zp-sc-vial', 'zp-sc-layer', 'zp-sc-quota', 'zp-sc-omni', 'zp-sc-mode', 'zp-sc-trigger', 'zp-sc-eng',
   'zp-sc-tmodel', 'zp-sc-genfresh', 'zp-sc-foldmin', 'zp-sc-hudw', 'zp-sc-font-body', 'zp-sc-font-code'].forEach(function (id) {
    var c = document.getElementById(id);
    vals[id] = c ? c.getAttribute('data-value') : null;
  });
  var switches = {};
  ['zp-sc-hide', 'zp-sc-peak', 'zp-sc-unread', 'zp-sc-quotaref', 'zp-sc-sandbox', 'zp-sc-omnimod',
   'zp-sc-customcss', 'zp-sc-aura'].forEach(function (id) {
    var sw = document.getElementById(id);
    switches[id] = sw ? sw.checked : null;
  });
  var hide = document.getElementById('zp-sc-hide');
  var fmin = document.getElementById('zp-sc-foldmin-val');
  var hudw = document.getElementById('zp-sc-hudw-val');
  return {
    present: true,
    tab: window.__zprism.settings.tab(),
    tabs: tabs, groups: groups, pills: pills, vals: vals, switches: switches,
    hideSw: hide ? hide.checked : null,
    foldMin: fmin ? fmin.textContent : null,
    hudW: hudw ? hudw.textContent : null,
    summary: document.getElementById('zp-sc-sum') ? document.getElementById('zp-sc-sum').textContent : null,
    engDim: card.querySelector('.zp-sc-row[data-row="zp-sc-eng"]').classList.contains('zp-sc-dim'),
    trigDim: card.querySelector('.zp-sc-row[data-row="zp-sc-trigger"]').classList.contains('zp-sc-dim'),
    omniDim: card.querySelector('.zp-sc-row[data-row="zp-sc-omni"]').classList.contains('zp-sc-dim'),
    lightWarn: card.querySelector('[data-dsc="zp-sc-th-light"]').classList.contains('zp-sc-warn'),
    lightWarnText: card.querySelector('[data-dsc="zp-sc-th-light"]').textContent,
    foldHeadAria: card.querySelector('.zp-sc-head').getAttribute('aria-expanded'),
    rowsInDom: card.querySelectorAll('.zp-sc-row').length
  };
})()`;
/* bridge outbox/ack + snapshot state (P1) */
const BRIDGE_SNAP = `(function(){
  var outbox = null;
  try { outbox = JSON.parse(localStorage.getItem('__zprism-cfg-outbox') || 'null'); } catch (e) { outbox = 'parse-error'; }
  var ack = null;
  try { ack = JSON.parse(localStorage.getItem('__zprism-cfg-ack') || 'null'); } catch (e) { ack = 'parse-error'; }
  var dsc = function (row) {
    var el = document.querySelector('[data-dsc="' + row + '"]');
    return el ? { text: el.textContent, warn: el.classList.contains('zp-sc-warn'), err: el.classList.contains('zp-sc-err') } : null;
  };
  var dscs = {};
  ['zp-sc-omnimod', 'zp-sc-sandbox', 'zp-sc-peak', 'zp-sc-unread', 'zp-sc-customcss', 'zp-sc-tmodel'].forEach(function (row) {
    dscs[row] = dsc(row);
  });
  return {
    outbox: outbox,
    ack: ack,
    snapshot: window.__zprism.config ? window.__zprism.config.snapshot() : null,
    dscs: dscs
  };
})()`;
/* play the daemon's consume→ack cycle for whatever the card has queued: ack
 * every outbox entry with its own patch values, clear the box, tick the card
 * so receipts land (offline there is no daemon to do this). Returns the
 * number of acked entries. */
const settleBridge = async (ev) => {
  const n = (await ev(`(function(){
    var raw = null;
    try { raw = localStorage.getItem('__zprism-cfg-outbox'); } catch (e) {}
    var box = null;
    try { box = raw ? JSON.parse(raw) : null; } catch (e) { box = null; }
    if (!Array.isArray(box) || !box.length) return 0;
    var ack = { at: Date.now(), results: [] };
    box.forEach(function (e) { ack.results.push({ id: e.id, ok: true, values: e.patch || {} }); });
    try { localStorage.setItem('__zprism-cfg-ack', JSON.stringify(ack)); } catch (e) {}
    try { localStorage.removeItem('__zprism-cfg-outbox'); } catch (e) {}
    return box.length;
  })()`)).value;
  if (n) await ev('window.__zprism.settings.refresh()');
  return n;
};

try {
  let cdpPort = 0;
  const ready = await waitFor(() => {
    const m = devToolsPortMatch(profile, stderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, 25_000, 100);
  ok(ready, 'headless Chrome booted with synthetic page', ready ? '' : stderr.slice(-200));

  const target = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${portHttp}` });
  if (!target) throw new Error(`no page target on cdp ${cdpPort} (stderr tail: ${stderr.slice(-200)})`);
  const c = new CdpClient(target.webSocketDebuggerUrl);
  await c.connect();
  const ev = (expr) => c.evalJson(expr);
  ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${portHttp}`, '[data-session-id]')), 'fixture document committed before boot injection');

  await ev(BOOT_SRC);
  ok(await waitFor(async () => (await ev('Boolean(window.__zprism && window.__zprism.settings)')).value === true), 'boot.js mounts the settings API before the card assertions');
  await sleep(80);

  // clean preference slate for deterministic defaults
  await ev(`(function(){
    ['__zprism-theme-scopes','__zprism-lang','__zprism-quota-mode','__zprism-layer','__zprism-beam',
     '__zprism-rim','__zprism-vial-mode','__zprism-wb-foldmin','__zprism-hud-hidden',
     '__zprism-thought-mode','__zprism-thought-engine','__zprism-thought-trigger','__zprism-omni-linktarget',
     '__zprism-font-body','__zprism-font-code',
     '__zprism-settings-open','__zprism-settings-tab','__zprism-cfg-outbox','__zprism-cfg-ack'].forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) {}
    });
    return 'slate-clean';
  })()`);

  /* ---- 1. structure: tabs, groups, rows -------------------------------- */
  console.log('1. structure (tabs, groups, rows-in-DOM, summary):');
  {
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    const s = (await ev(SNAP)).value;
    ok(
      s.present && s.tab === 'appearance' && s.tabs.appearance === 'true' && s.tabs.all === 'false' &&
      s.groups.appearance && !s.groups.fx && !s.groups.modules && !s.groups.thought && !s.groups.config,
      'defaults to the appearance tab; other group cards hidden',
      { tab: s.tab, tabs: s.tabs, groups: s.groups },
    );
    ok(
      s.vals['zp-sc-th-dark'] === 'prism' && s.vals['zp-sc-lang'] === 'en' &&
      s.vals['zp-sc-motion'] === 'full' && s.vals['zp-sc-ambient'] === '100' &&
      s.vals['zp-sc-beam'] === 'off' && s.vals['zp-sc-rim'] === 'prism' &&
      s.vals['zp-sc-vial'] === 'vial' && s.vals['zp-sc-layer'] === 'top' &&
      s.vals['zp-sc-quota'] === 'used' && s.vals['zp-sc-omni'] === 'panel' &&
      s.vals['zp-sc-mode'] === 'off' && s.vals['zp-sc-trigger'] === 'stream' && s.vals['zp-sc-eng'] === 'mt' &&
      s.vals['zp-sc-tmodel'] === '' &&
      s.vals['zp-sc-genfresh'] === '90' &&
      s.vals['zp-sc-font-body'] === 'host' && s.vals['zp-sc-font-code'] === 'host' &&
      s.hideSw === false && s.foldMin === '360px' &&
      s.switches['zp-sc-peak'] === true && s.switches['zp-sc-unread'] === true &&
      s.switches['zp-sc-sandbox'] === true && s.switches['zp-sc-omnimod'] === true &&
      s.switches['zp-sc-customcss'] === false && s.switches['zp-sc-aura'] === false,
      'all 28 rows render with factory defaults via data-value (switch/steps included)',
      { vals: s.vals, switches: s.switches, hideSw: s.hideSw, foldMin: s.foldMin },
    );
    ok(
      typeof s.summary === 'string' && s.summary.length > 0 && s.summary.split('·').length === 3,
      'folded-head summary renders three segments (theme · motion · fx)',
      s.summary,
    );
    ok(
      s.foldHeadAria === 'true' &&
      (await ev(`document.querySelector('#zp-sc-th-dark select').getAttribute('aria-label') !== null &&
        document.getElementById('zp-sc-hide').getAttribute('aria-label') !== null`)).value === true,
      'fold head carries aria-expanded; select & switch controls carry aria-labels (§5.3)',
      s.foldHeadAria,
    );

    // all rows stay in the DOM when their tab is hidden
    await ev(`window.__zprism.settings.tab('thought')`);
    const s2 = (await ev(SNAP)).value;
    ok(
      s2.tab === 'thought' && s2.groups.thought && !s2.groups.appearance &&
      (await ev(`document.getElementById('zp-sc-quota') !== null`)).value === true &&
      s2.rowsInDom === 28,
      'tab switch hides groups but keeps every row mounted (quota still in DOM)',
      { tab: s2.tab, groups: s2.groups, rowsInDom: s2.rowsInDom },
    );
    const lsTab = (await ev(`localStorage.getItem('__zprism-settings-tab')`)).value;
    ok(lsTab === 'thought', 'tab choice persists to __zprism-settings-tab', lsTab);

    /* 19f coexistence: the render-perf checkup sub-card is injected into the
     * config group, arrives folded, and must not perturb this card's control
     * inventory (27 rows) or sit above the about footer. */
    await ev('window.__zprism.settings.tab("config")');
    const pd = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      var grp = card.querySelector('[data-group="config"]');
      var root = card.querySelector('[data-pdiag="root"]');
      var about = card.querySelector('.zp-sc-about');
      var body = root && root.querySelector('[data-pdiag="body"]');
      return {
        inConfig: Boolean(root && grp && grp.contains(root)),
        folded: Boolean(body && body.hidden),
        rows: card.querySelectorAll('.zp-sc-row').length,
        rowsInsideSubCard: card.querySelectorAll('[data-pdiag="root"] .zp-sc-row').length,
        beforeAbout: Boolean(root && about && about.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_PRECEDING),
        running: window.__zprism.settings.perf.state().running,
      };
    })()`)).value;
    ok(pd.inConfig && pd.folded && pd.rows === 28 && pd.rowsInsideSubCard === 0 && pd.beforeAbout && pd.running === false,
      '19f sub-card is folded inside the config group and leaves the 28-row inventory untouched', pd);
    await ev('window.__zprism.settings.tab("thought")'); // section 2 asserts the persisted thought tab
  }

  /* ---- 2. tab persistence across rebuild + language switch ------------- */
  console.log('2. tab & fold persistence across rebuild / language switch:');
  {
    await ev('window.__zprism.setLang("zh")');
    await ev('window.__zprism.settings.refresh()');
    const zh = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      return { lang: card._zpLang, tab: window.__zprism.settings.tab(),
        hasTabZh: card.textContent.includes('思考字幕') && card.textContent.includes('功能模块') };
    })()`)).value;
    ok(
      zh.lang === 'zh' && zh.tab === 'thought' && zh.hasTabZh,
      'language switch rebuilds the card and restores the persisted tab (thought, ZH labels)',
      zh,
    );
    // P2: 'auto' is the stored pref; uiLang resolves from navigator.language
    const auto = (await ev(`(function(){
      var r = window.__zprism.setLang('auto');
      var nav = String(navigator.language || '');
      var expect = /^zh($|[-_])/i.test(nav) ? 'zh' : 'en';
      return { resolved: r, expect: expect, pref: window.__zprism.getLangPref(),
        ls: localStorage.getItem('__zprism-lang'),
        cardVal: document.getElementById('zp-sc-lang').getAttribute('data-value') };
    })()`)).value;
    ok(
      auto.resolved === auto.expect && auto.pref === 'auto' && auto.ls === 'auto' && auto.cardVal === 'auto',
      "'auto' persists as the language preference, resolves uiLang from navigator.language, and the card row shows it",
      auto,
    );
    // fold keyboard reachability (§5.2): Enter on the head toggles + persists
    const kb = (await ev(`(function(){
      var head = document.querySelector('#zprism-settings-card .zp-sc-head');
      head.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      var folded = document.getElementById('zprism-settings-card').classList.contains('zp-sc-folded');
      var ls = localStorage.getItem('__zprism-settings-open');
      var aria = head.getAttribute('aria-expanded');
      head.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      return { folded: folded, ls: ls, aria: aria,
        reopened: !document.getElementById('zprism-settings-card').classList.contains('zp-sc-folded') };
    })()`)).value;
    ok(
      kb.folded && kb.ls === '0' && kb.aria === 'false' && kb.reopened,
      'fold head toggles via Enter/Space keydown with LS + aria-expanded follow-up (§5.2)',
      kb,
    );
    await ev('localStorage.removeItem("__zprism-settings-open")');
    await ev('window.__zprism.setLang("en")');
    await ev('window.__zprism.settings.refresh()');
    await ev(`window.__zprism.settings.tab('appearance')`);
  }

  /* ---- 3. presets: write + highlight + not touching theme/HUD ---------- */
  console.log('3. scene presets (write, exact-match highlight):');
  {
    let s = (await ev(SNAP)).value;
    ok(
      !s.pills.full && !s.pills.focus && !s.pills.silent,
      'factory defaults match no preset (beam off ≠ full-theme beam)',
      s.pills,
    );
    const r1 = (await ev(`window.__zprism.settings.preset('focus')`)).value;
    s = (await ev(SNAP)).value;
    ok(
      r1 === 'ok' && s.pills.focus && !s.pills.full && !s.pills.silent &&
      s.vals['zp-sc-motion'] === 'subtle' && s.vals['zp-sc-ambient'] === '35' &&
      s.vals['zp-sc-beam'] === 'off' && s.vals['zp-sc-rim'] === 'theme' && s.vals['zp-sc-vial'] === 'vial' &&
      s.switches['zp-sc-aura'] === false &&
      s.vals['zp-sc-th-dark'] === 'prism' && s.hideSw === false,
      'focus preset writes motion/ambient + beam/rim/vial/aura via the real setters and lights up (theme/HUD untouched)',
      { r1, pills: s.pills, vals: { motion: s.vals['zp-sc-motion'], ambient: s.vals['zp-sc-ambient'], beam: s.vals['zp-sc-beam'], rim: s.vals['zp-sc-rim'], vial: s.vals['zp-sc-vial'] } },
    );
    const ls = (await ev(`({ motion: localStorage.getItem('__zprism-motion'), ambient: localStorage.getItem('__zprism-ambient'), beam: localStorage.getItem('__zprism-beam'), rim: localStorage.getItem('__zprism-rim'), vial: localStorage.getItem('__zprism-vial-mode') })`)).value;
    // vial 'vial' is the module default → its LS key is REMOVED, not written
    ok(
      ls.motion === 'subtle' && ls.ambient === '35' && ls.beam === 'off' && ls.rim === 'theme' && ls.vial === null,
      'preset writes persist to the owning LS keys (vial default = key absent)',
      ls,
    );
    await ev(`window.__zprism.settings.preset('silent')`);
    s = (await ev(SNAP)).value;
    ok(
      s.pills.silent && !s.pills.focus &&
      s.vals['zp-sc-motion'] === 'off' && s.vals['zp-sc-ambient'] === '0' &&
      s.vals['zp-sc-rim'] === 'off' && s.vals['zp-sc-vial'] === 'bar',
      'silent preset switches highlight to silent (motion off · 0% · rim off · bar)',
      { pills: s.pills, vals: { motion: s.vals['zp-sc-motion'], ambient: s.vals['zp-sc-ambient'], rim: s.vals['zp-sc-rim'], vial: s.vals['zp-sc-vial'] } },
    );
    // drift one key → highlight vanishes
    await ev(fireSetting('zp-sc-beam', 'theme'));
    s = (await ev(SNAP)).value;
    ok(
      !s.pills.silent && !s.pills.focus && !s.pills.full,
      'drifting one key of the exact-match rule turns every preset pill off',
      s.pills,
    );
    const noPreset = (await ev(`window.__zprism.settings.preset('bogus')`)).value;
    ok(noPreset === 'no-preset', 'unknown preset id reports no-preset', noPreset);
  }

  /* ---- 4. dependency dimming + dynamic hint ---------------------------- */
  console.log('4. dependency dimming & dark-host light-theme hint:');
  {
    await ev('window.__zprism.thought.set({ mode: "off" })');
    await ev('window.__zprism.settings.refresh()');
    let s = (await ev(SNAP)).value;
    ok(s.engDim === true && s.trigDim === true && s.omniDim === false, 'subtitles off dims the engine & trigger rows (linkTarget unaffected)', { engDim: s.engDim, trigDim: s.trigDim, omniDim: s.omniDim });
    await ev('window.__zprism.omni.configure({ enabled: false })');
    await ev('window.__zprism.settings.refresh()');
    s = (await ev(SNAP)).value;
    ok(s.engDim === true && s.trigDim === true && s.omniDim === true, 'omni disabled also dims the link-target row', { engDim: s.engDim, trigDim: s.trigDim, omniDim: s.omniDim });
    await ev('window.__zprism.omni.configure({ enabled: true })');
    await ev('window.__zprism.thought.set({ mode: "bilingual" })');
    await ev('window.__zprism.settings.refresh()');
    s = (await ev(SNAP)).value;
    ok(s.engDim === false && s.trigDim === false && s.omniDim === false, 'restoring dependencies clears both dims', { engDim: s.engDim, trigDim: s.trigDim, omniDim: s.omniDim });

    // host fixture boots with html.dark → light-theme row shows the warn hint
    s = (await ev(SNAP)).value;
    ok(
      s.lightWarn === true && s.lightWarnText.includes('light theme'),
      'dark host flips the light-theme description to the warn hint',
      s.lightWarnText,
    );
    // drop the dark class → hint reverts + summary re-evaluates on next sync
    await ev('document.documentElement.classList.remove("dark")');
    await ev('window.__zprism.settings.refresh()');
    const light = (await ev(`({
      warn: document.querySelector('[data-dsc="zp-sc-th-light"]').classList.contains('zp-sc-warn'),
      text: document.querySelector('[data-dsc="zp-sc-th-light"]').textContent
    })`)).value;
    ok(!light.warn && light.text.includes('light appearance'), 'light host restores the regular description', light);
    await ev('document.documentElement.classList.add("dark")');
    await ev('window.__zprism.settings.refresh()');
  }

  /* ---- 5. whitelist export --------------------------------------------- */
  console.log('5. whitelist export (token/draft/cache never leak):');
  {
    // seed sensitive same-prefix payloads that must never be exported
    await ev(`localStorage.setItem('__zprism-omni-meta', JSON.stringify({ baseUrl: 'http://127.0.0.1:1', token: 'SPECIAL-LEAK-PROBE' }))`);
    await ev(`localStorage.setItem('__zprism-pending-drafts', JSON.stringify({ s1: { text: 'DRAFT-LEAK-PROBE', at: Date.now() } }))`);
    await ev(`localStorage.setItem('__zprism-thought-cache', JSON.stringify({ c1: 'CACHE-LEAK-PROBE' }))`);
    const exp = (await ev(`window.__zprism.settings.exportPrefs()`)).value;
    const m = (await ev(`(function(){
      var o = JSON.parse(window.__zprism.settings.exportPrefs());
      return {
        schema: o.schema, version: o.version, hasExportedAt: typeof o.exportedAt === 'string',
        keys: Object.keys(o.settings).sort(),
        leaks: /SPECIAL-LEAK-PROBE|DRAFT-LEAK-PROBE|CACHE-LEAK-PROBE/.test(window.__zprism.settings.exportPrefs())
      };
    })()`)).value;
    ok(
      m.schema === 'zcode-prism-settings-v1' && m.hasExportedAt && typeof m.version === 'string' &&
      m.keys.length === 27 && m.keys.indexOf('__zprism-omni-meta') < 0 &&
      m.keys.indexOf('__zprism-pending-drafts') < 0 && m.keys.indexOf('__zprism-thought-cache') < 0,
      'export shape {schema, version, exportedAt, settings} with exactly the 27 whitelisted keys (19 prefs + 8 on/off+model bridge keys + genFreshSeconds + hudWidth)',
      { schema: m.schema, keys: m.keys },
    );
    ok(m.leaks === false && !/LEAK-PROBE/.test(exp), 'export contains none of the seeded token/draft/cache probes', m.leaks);
    ok(
      m.keys.indexOf('__zprism-theme-scopes') >= 0 && m.keys.indexOf('__zprism-wb-foldmin') >= 0 &&
      m.keys.indexOf('__zprism-omni-linktarget') >= 0 && m.keys.indexOf('__zprism-hud-hidden') >= 0 &&
      m.keys.indexOf('__zprism-motion') >= 0 && m.keys.indexOf('__zprism-ambient') >= 0 &&
      m.keys.indexOf('__zprism-aura') >= 0 &&
      m.keys.indexOf('__zprism-font-body') >= 0 && m.keys.indexOf('__zprism-font-code') >= 0,
      'theme scopes / foldmin / link target / hud-hidden / motion / ambient / aura / font axes are all exported',
      m.keys,
    );
    const cfgKeys = (await ev(`(function(){
      var o = JSON.parse(window.__zprism.settings.exportPrefs());
      return { has: ['omniModule','mcpIframe','peakBadge','customCss','unreadBadge','genFreshSeconds','thoughtModel'].every(function (k) { return k in o.settings; }),
        vals: { omniModule: o.settings.omniModule, customCss: o.settings.customCss, genFreshSeconds: o.settings.genFreshSeconds, thoughtModel: o.settings.thoughtModel } };
    })()`)).value;
    ok(
      cfgKeys.has && cfgKeys.vals.omniModule === 'on' && cfgKeys.vals.customCss === 'off' && cfgKeys.vals.genFreshSeconds === 90 && cfgKeys.vals.thoughtModel === null,
      'the eight config.json bridge keys ride the export with live values',
      cfgKeys,
    );
    await ev(`localStorage.removeItem('__zprism-omni-meta')`);
    await ev(`localStorage.removeItem('__zprism-pending-drafts')`);
    await ev(`localStorage.removeItem('__zprism-thought-cache')`);
  }

  /* ---- 6. validated import --------------------------------------------- */
  console.log('6. import validation (unknown keys, illegal values, prototype, oversize):');
  {
    const bad1 = (await ev(`window.__zprism.settings.importPrefs('not json at all')`)).value;
    const bad2 = (await ev(`window.__zprism.settings.importPrefs('[]')`)).value;
    const bad3 = (await ev(`window.__zprism.settings.importPrefs(JSON.stringify({ '__zprism-unknown-key': 1, 'junk': 'x' }))`)).value;
    const big = 'x'.repeat(65 * 1024);
    const bad4 = (await ev(`window.__zprism.settings.importPrefs(JSON.stringify({ '__zprism-lang': 'zh', 'pad': '${big}' }))`)).value;
    ok(
      bad1.ok === false && bad2.ok === false && bad3.ok === false && bad4.ok === false,
      'garbage JSON / array root / no-legal-key / >64KB all rejected',
      { bad1, bad2, bad3: bad3.error, bad4: bad4.error },
    );
    const langAfterBad = (await ev(`window.__zprism.getLang()`)).value;
    ok(langAfterBad === 'en', 'rejected imports leave the language untouched', langAfterBad);

    // an ILLEGAL value on a whitelisted key falls back to the default (applied)
    const illegal = (await ev(`window.__zprism.settings.importPrefs(JSON.stringify({ '__zprism-quota-mode': 'bogus' }))`)).value;
    const quotaAfter = (await ev(`window.__zprism.getQuotaMode()`)).value;
    ok(illegal.ok === true && illegal.applied === 1 && quotaAfter === 'used', 'illegal value on a legal key falls back to the default', { illegal, quotaAfter });

    // illegal value falls back to default; unknown keys ignored; legal ones applied
    const good = (await ev(`window.__zprism.settings.importPrefs(JSON.stringify({
      '__zprism-lang': 'zh',
      '__zprism-quota-mode': 'bogus',
      '__zprism-beam': 'quota',
      '__zprism-unknown': { deep: true }
    }))`)).value;
    const after = (await ev(`({ lang: window.__zprism.getLang(), quota: window.__zprism.getQuotaMode(), beam: window.__zprism.beam.get() })`)).value;
    ok(
      good.ok === true && good.applied === 3 && after.lang === 'zh' &&
      after.quota === 'used' && after.beam === 'quota',
      'legal keys applied; illegal quota-mode fell back to used; unknown keys ignored',
      { good, after },
    );

    // prototype pollution keys are dropped, rest still applies
    const proto = (await ev(`(function(){
      var raw = '{"__proto__": {"zpPolluted": "yes"}, "constructor": {"x": 1}, "__zprism-layer": "normal"}';
      var res = window.__zprism.settings.importPrefs(raw);
      var polluted = ({}).zpPolluted !== undefined || Object.keys(Object.prototype).some(function (k) { return k === 'zpPolluted'; });
      return { res: res, polluted: polluted, layer: window.__zprism.getLayerMode() };
    })()`)).value;
    ok(
      proto.res.ok === true && proto.polluted === false && proto.layer === 'normal',
      '__proto__/constructor payload keys are dropped without polluting Object.prototype; the legal key still applies',
      proto,
    );

    // {settings: …} wrapper accepted; round-trip restores the export
    const round = (await ev(`(function(){
      var exported = window.__zprism.settings.exportPrefs();
      window.__zprism.settings.preset('silent');
      var drifted = window.__zprism.beam.get();
      var res = window.__zprism.settings.importPrefs(JSON.stringify({ settings: JSON.parse(exported).settings }));
      return { res: res, driftedBeam: drifted, beam: window.__zprism.beam.get(),
        lang: window.__zprism.getLang(), layer: window.__zprism.getLayerMode() };
    })()`)).value;
    ok(
      round.res.ok === true && round.driftedBeam === 'off' && round.beam === 'quota' &&
      round.lang === 'zh' && round.layer === 'normal',
      'wrapped {settings} import round-trips the exported snapshot over a drifted state',
      round,
    );
    // drain the round-trip's bridge patch (it queued the eight config keys —
    // settle like the daemon would so no orphan pending shadows section 9)
    await settleBridge(ev);
  }

  /* ---- 7. reset --------------------------------------------------------- */
  console.log('7. reset to defaults:');
  {
    await ev(`(function(){ try { localStorage.removeItem('__zprism-cfg-outbox'); } catch (e) {} return 'outbox-cleared'; })()`);
    const r = (await ev(`window.__zprism.settings.resetPrefs()`)).value;
    const s = (await ev(SNAP)).value;
    const ls = (await ev(`({ lang: localStorage.getItem('__zprism-lang'), motion: localStorage.getItem('__zprism-motion'), ambient: localStorage.getItem('__zprism-ambient'), beam: localStorage.getItem('__zprism-beam'), layer: localStorage.getItem('__zprism-layer'), aura: localStorage.getItem('__zprism-aura'), fontBody: localStorage.getItem('__zprism-font-body'), trigger: localStorage.getItem('__zprism-thought-trigger') })`)).value;
    ok(
      r.ok === true && r.reset === 27 &&
      s.vals['zp-sc-lang'] === 'en' && s.vals['zp-sc-motion'] === 'full' && s.vals['zp-sc-ambient'] === '100' &&
      s.vals['zp-sc-beam'] === 'off' && s.vals['zp-sc-rim'] === 'prism' &&
      s.vals['zp-sc-vial'] === 'vial' && s.vals['zp-sc-layer'] === 'top' && s.vals['zp-sc-quota'] === 'used' &&
      s.vals['zp-sc-mode'] === 'off' && s.vals['zp-sc-trigger'] === 'stream' && s.vals['zp-sc-eng'] === 'mt' && s.vals['zp-sc-omni'] === 'panel' &&
      s.vals['zp-sc-th-dark'] === 'prism' && s.hideSw === false && s.foldMin === '360px' &&
      s.switches['zp-sc-peak'] === true && s.switches['zp-sc-unread'] === true &&
      s.switches['zp-sc-sandbox'] === true && s.switches['zp-sc-omnimod'] === true &&
      s.switches['zp-sc-customcss'] === false && s.switches['zp-sc-quotaref'] === true &&
      s.switches['zp-sc-aura'] === false &&
      s.vals['zp-sc-tmodel'] === '' &&
      s.vals['zp-sc-font-body'] === 'host' && s.vals['zp-sc-font-code'] === 'host' &&
      ls.lang === 'en' && ls.motion === 'full' && ls.ambient === '100' && ls.beam === 'off' && ls.layer === 'top' && ls.aura === 'off' && ls.trigger === 'stream' &&
      ls.fontBody !== undefined && eq(JSON.parse(ls.fontBody), { m: 'host', v: '' }),
      'reset restores every whitelisted preference (controls + LS) to factory defaults',
      { r, vals: s.vals, switches: s.switches, ls },
    );
    const outbox = (await ev(`(function(){
      try { return JSON.parse(localStorage.getItem('__zprism-cfg-outbox') || 'null'); } catch (e) { return 'parse-error'; }
    })()`)).value;
    ok(
      Array.isArray(outbox) && outbox.length === 1 &&
      typeof outbox[0].id === 'string' && outbox[0].id.length > 0 &&
      eq(outbox[0].patch, { omniModule: 'on', mcpIframe: 'on', peakBadge: 'on', customCss: 'off', unreadBadge: 'on', quotaRefresh: 'on', genFreshSeconds: 90, thoughtModel: null, hudWidth: 280 }),
      'reset batches the nine bridge defaults into ONE outbox patch (single daemon consumption)',
      outbox && outbox[0],
    );
    await settleBridge(ev); // no daemon offline: ack the reset patch so §9 starts clean
  }

  /* ---- 8. React remount restores the tab -------------------------------- */
  console.log('8. React remount (node wipe → tick remount → tab restored):');
  {
    await ev(`window.__zprism.settings.tab('fx')`);
    await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      if (card) card.remove(); // simulate React wiping the unmanaged node
      return 'wiped';
    })()`);
    const came = await waitFor(async () => {
      await ev('window.__zprism.settings.mount()'); // the 1s tick does this in production
      return (await ev(`!!document.getElementById('zprism-settings-card')`)).value === true;
    }, 3000, 100);
    const s = (await ev(SNAP)).value;
    ok(
      came && s.present && s.tab === 'fx' && s.groups.fx &&
      s.vals['zp-sc-rim'] === 'prism',
      'card remounts at the fixture wrap and restores the persisted fx tab + live values',
      { came, tab: s.tab, groups: s.groups, rim: s.vals['zp-sc-rim'] },
    );
  }

  /* ---- 9. P1 config bridge (snapshot rows, outbox patches, ack receipts) - */
  console.log('9. P1 config bridge (snapshot-driven rows, outbox patches, receipts):');
  {
    // belt and braces: nothing should be queued after §6/§7 settled
    await settleBridge(ev);

    // 9a. the daemon snapshot drives the seven daemon-key rows
    await ev(`window.__zprism.config.setSnapshot({ omniModule: 'on', mcpIframe: 'on', peakBadge: 'off', customCss: 'on', unreadBadge: 'on', thoughtModel: 'glm-5.4' })`);
    let s = (await ev(SNAP)).value;
    let b = (await ev(BRIDGE_SNAP)).value;
    ok(
      s.switches['zp-sc-peak'] === false && s.switches['zp-sc-customcss'] === true &&
      s.vals['zp-sc-tmodel'] === 'glm-5.4' && b.snapshot && b.snapshot.thoughtModel === 'glm-5.4',
      'daemon snapshot drives peak/customCss switches and the thoughtModel select',
      { peak: s.switches['zp-sc-peak'], css: s.switches['zp-sc-customcss'], tm: s.vals['zp-sc-tmodel'] },
    );

    // 9b. toggling a bridge row enqueues a single-key patch + shows the saving hint
    await ev(`(function(){ try { localStorage.setItem('__zprism-cfg-outbox', '[]'); } catch (e) {} return 'cleared'; })()`);
    await ev(fireSwitch('zp-sc-peak', true)); // optimistic on (snapshot said off)
    s = (await ev(SNAP)).value;
    b = (await ev(BRIDGE_SNAP)).value;
    const entry = Array.isArray(b.outbox) ? b.outbox[b.outbox.length - 1] : null;
    ok(
      s.switches['zp-sc-peak'] === true && b.dscs['zp-sc-peak'] && b.dscs['zp-sc-peak'].warn &&
      b.dscs['zp-sc-peak'].text.includes('saving') &&
      entry && entry.patch && eq(entry.patch, { peakBadge: 'on' }) && typeof entry.id === 'string',
      'peak toggle enqueues {peakBadge:on} optimistically and the row shows the saving hint',
      { sw: s.switches['zp-sc-peak'], dsc: b.dscs['zp-sc-peak'], entry },
    );

    // 9c. ok receipt → "saved to config.json"; snapshot catch-up prunes the override
    const ackOk = { at: Date.now(), results: [{ id: entry.id, ok: true, values: { peakBadge: 'on' } }] };
    await ev(`localStorage.setItem('__zprism-cfg-ack', ${JSON.stringify(JSON.stringify(ackOk))})`);
    await ev('window.__zprism.settings.refresh()'); // stands in for the 1s tick
    b = (await ev(BRIDGE_SNAP)).value;
    ok(
      b.dscs['zp-sc-peak'] && b.dscs['zp-sc-peak'].warn && !b.dscs['zp-sc-peak'].err &&
      b.dscs['zp-sc-peak'].text.includes('saved to config.json'),
      'ok receipt flips the row description to "saved to config.json"',
      b.dscs['zp-sc-peak'],
    );
    await ev(`window.__zprism.config.setSnapshot({ omniModule: 'on', mcpIframe: 'on', peakBadge: 'on', customCss: 'on', unreadBadge: 'on', thoughtModel: 'glm-5.4' })`);

    // 9d. failure receipt reverts the optimistic override + failure hint
    await ev(`(function(){ try { localStorage.setItem('__zprism-cfg-outbox', '[]'); } catch (e) {} return 'cleared'; })()`);
    await ev(fireSwitch('zp-sc-customcss', false)); // snapshot says on → optimistic off
    b = (await ev(BRIDGE_SNAP)).value;
    const entry2 = Array.isArray(b.outbox) ? b.outbox[b.outbox.length - 1] : null;
    const ackBad = { at: Date.now() + 1, results: [{ id: entry2.id, ok: false, error: 'no-legal-key' }] };
    await ev(`localStorage.setItem('__zprism-cfg-ack', ${JSON.stringify(JSON.stringify(ackBad))})`);
    await ev('window.__zprism.settings.refresh()');
    s = (await ev(SNAP)).value;
    b = (await ev(BRIDGE_SNAP)).value;
    ok(
      s.switches['zp-sc-customcss'] === true && b.dscs['zp-sc-customcss'] && b.dscs['zp-sc-customcss'].err &&
      b.dscs['zp-sc-customcss'].text.includes('save failed'),
      'error receipt reverts the switch to the snapshot value and shows the failure hint',
      { sw: s.switches['zp-sc-customcss'], dsc: b.dscs['zp-sc-customcss'] },
    );

    // 9e. import applies LS prefs directly but batches bridge keys into ONE patch
    await ev(`(function(){ try { localStorage.setItem('__zprism-cfg-outbox', '[]'); } catch (e) {} return 'cleared'; })()`);
    const imp = (await ev(`window.__zprism.settings.importPrefs(JSON.stringify({ settings: { omniModule: 'off', thoughtModel: 'glm-5.3', '__zprism-lang': 'zh' } }))`)).value;
    b = (await ev(BRIDGE_SNAP)).value;
    const impEntry = Array.isArray(b.outbox) ? b.outbox[b.outbox.length - 1] : null;
    ok(
      imp.ok === true && imp.applied === 3 && impEntry &&
      eq(impEntry.patch, { omniModule: 'off', thoughtModel: 'glm-5.3' }),
      'import applies LS prefs directly but batches bridge keys into one outbox patch',
      { imp, impEntry },
    );
    await ev(`window.__zprism.setLang("en")`);
    await ev(`(function(){ try { localStorage.removeItem('__zprism-cfg-outbox'); localStorage.removeItem('__zprism-cfg-ack'); } catch (e) {} return 'cleared'; })()`);

    // 9f. steps 控制已按行参数化：hudWidth 走自己的域（步长 10 / 240–360 / 桥键），
    //     foldmin 保持原域（步长 60 / 120–2000 / localStorage）。两行同控件不同域
    //     —— 若通用化误把 step 写死成 10，420px 断言立刻变红。
    await ev(`window.__zprism.config.setSnapshot({ omniModule: 'on', mcpIframe: 'on', peakBadge: 'on', customCss: 'off', unreadBadge: 'on', genFreshSeconds: 90, thoughtModel: null, hudWidth: 280 })`);
    await ev('window.__zprism.settings.refresh()');
    await ev(`(function(){ try { localStorage.setItem('__zprism-cfg-outbox', '[]'); } catch (e) {} return 'cleared'; })()`);
    s = (await ev(SNAP)).value;
    b = (await ev(BRIDGE_SNAP)).value;
    ok(
      s.vals['zp-sc-hudw'] === '280' && s.hudW === '280px' &&
      (b.snapshot && b.snapshot.hudWidth === 280),
      '面板宽度 row renders the bridge value (280px) through data-value + value span',
      { v: s.vals['zp-sc-hudw'], txt: s.hudW },
    );
    const clickStep = (row, dir) => ev(`(function(){
      var c = document.getElementById('${row}');
      if (!c) return 'missing';
      var btn = c.querySelector('[data-step="${dir}"]');
      if (!btn) return 'no-button';
      if (btn.disabled) return 'disabled';
      btn.click();
      return 'clicked';
    })()`);
    const up1 = (await clickStep('zp-sc-hudw', '1')).value;
    s = (await ev(SNAP)).value;
    ok(
      up1 === 'clicked' && s.hudW === '290px' && s.vals['zp-sc-hudw'] === '290',
      '+ raises hudWidth by one 10px step (280 → 290px)',
      { r: up1, txt: s.hudW, v: s.vals['zp-sc-hudw'] },
    );
    b = (await ev(BRIDGE_SNAP)).value;
    const hudEntry = Array.isArray(b.outbox) ? b.outbox[b.outbox.length - 1] : null;
    ok(
      hudEntry && eq(hudEntry.patch, { hudWidth: 290 }),
      'each stepper click enqueues its own {hudWidth} patch (no debouncing, no coalescing)',
      hudEntry,
    );
    // 「12 条目末值胜出」页面侧：240 起步连点 12 次 → 12 条有序 outbox，末条 360
    await ev(`window.__zprism.settings.hudWidth(240)`);
    await ev(`(function(){ try { localStorage.setItem('__zprism-cfg-outbox', '[]'); } catch (e) {} return 'cleared'; })()`);
    for (let i = 0; i < 12; i++) await clickStep('zp-sc-hudw', '1');
    s = (await ev(SNAP)).value;
    b = (await ev(BRIDGE_SNAP)).value;
    const twelve = Array.isArray(b.outbox) ? b.outbox : [];
    ok(
      twelve.length === 12 &&
      twelve.every((e, i) => e.patch && e.patch.hudWidth === 240 + (i + 1) * 10) &&
      new Set(twelve.map((e) => e.id)).size === 12 &&
      s.hudW === '360px' && s.vals['zp-sc-hudw'] === '360',
      '12 rapid + clicks leave 12 ordered outbox entries (250…360) with distinct ids — the daemon folds last-wins',
      { n: twelve.length, first: twelve[0] && twelve[0].patch, last: twelve[twelve.length - 1] && twelve[twelve.length - 1].patch, txt: s.hudW },
    );
    const edge = (await ev(`(function(){
      var c = document.getElementById('zp-sc-hudw');
      var d = c.querySelector('[data-step="-1"]'), i = c.querySelector('[data-step="1"]');
      return { incDisabled: i.disabled, decDisabled: d.disabled };
    })()`)).value;
    ok(edge.incDisabled === true && edge.decDisabled === false, 'at 360 the + button is disabled and − stays live', edge);
    const edgeClick = (await clickStep('zp-sc-hudw', '1')).value;
    await ev('window.__zprism.settings.hudWidth(900)');
    const clamped = (await ev(SNAP)).value.vals['zp-sc-hudw'];
    await ev('window.__zprism.settings.hudWidth("abc")');
    const fallback = (await ev(SNAP)).value.vals['zp-sc-hudw'];
    ok(
      edgeClick === 'disabled' && clamped === '360' && fallback === '280',
      'api writes clamp into 240–360 and a non-numeric write falls back to 280',
      { edgeClick, clamped, fallback },
    );
    // foldmin keeps its own domain through the same control (60px steps, LS only)
    await ev(`window.__zprism.wb.setFoldMin(360)`);
    await ev('window.__zprism.settings.refresh()');
    await ev(`(function(){ try { localStorage.setItem('__zprism-cfg-outbox', '[]'); } catch (e) {} return 'cleared'; })()`);
    const foldClick = (await clickStep('zp-sc-foldmin', '1')).value;
    s = (await ev(SNAP)).value;
    const foldLs = (await ev(`localStorage.getItem('__zprism-wb-foldmin')`)).value;
    b = (await ev(BRIDGE_SNAP)).value;
    ok(
      foldClick === 'clicked' && s.foldMin === '420px' && s.vals['zp-sc-foldmin'] === '420' &&
      Number(foldLs) === 420 && (Array.isArray(b.outbox) ? b.outbox.length : -1) === 0,
      'foldmin + still uses its own 60px step (360 → 420) and persists to localStorage with zero bridge traffic',
      { foldMin: s.foldMin, v: s.vals['zp-sc-foldmin'], ls: foldLs, outbox: Array.isArray(b.outbox) ? b.outbox.length : b.outbox },
    );
    await ev(`window.__zprism.wb.setFoldMin(360)`);
    await ev(`window.__zprism.settings.hudWidth(280)`);
    await settleBridge(ev);
    await ev(`(function(){ try { localStorage.removeItem('__zprism-cfg-outbox'); localStorage.removeItem('__zprism-cfg-ack'); } catch (e) {} return 'cleared'; })()`);
  }

  /* ---- 9g. R9 — a hudWidth patch acked while the settings card is CLOSED
   * must not pin the override: setSnapshot settles the receipts even with the
   * card unmounted, so a later snapshot (hand-edit, another window) always
   * wins. Pre-fix the pending entry stayed alive, the `inflight` guard kept
   * the override forever, and every later getter answered the stale value.
   * The card really leaves the DOM here: with it mounted, the 1s spMountAttempt
   * tick syncs the bridge and would settle the patch behind our back. -- */
  {
    const SNAPG = (w) => `window.__zprism.config.setSnapshot({ omniModule: 'on', mcpIframe: 'on', peakBadge: 'on', customCss: 'off', unreadBadge: 'on', genFreshSeconds: 90, thoughtModel: null, hudWidth: ${w} })`;
    const gEff = async () => (await ev(`window.__zprism.settings.hudWidth()`)).value;
    await ev(SNAPG(280));
    await ev(`(function(){ try { localStorage.setItem('__zprism-cfg-outbox', '[]'); localStorage.removeItem('__zprism-cfg-ack'); } catch (e) {} return 'cleared'; })()`);
    await ev(`window.__zprism.settings.hudWidth(320)`); // optimistic override, pending patch
    let eff = await gEff();
    ok(eff === 320, 'the optimistic hudWidth(320) answers immediately through the bridge getter', eff);

    /* close the settings page: no nav holds aria-current → the tick unmounts */
    const wasNav = (await ev(`(function(){
      var pg = document.getElementById('fixture-settings-page');
      if (!pg) return null;
      var cur = pg.querySelector('[aria-current="page"]');
      var id = cur ? cur.getAttribute('data-testid') : null;
      if (cur) cur.removeAttribute('aria-current');
      window.__zprism.settings.mount();
      return id;
    })()`)).value;
    const gone = (await ev(`!document.getElementById('zprism-settings-card')`)).value;
    ok(typeof wasNav === 'string' && wasNav && gone === true,
      'the fixture really closed the settings page — the card left the DOM', { wasNav, gone });

    /* daemon stand-in with NO card to tick: consume → ok ack → clear box */
    const acked = (await ev(`(function(){
      var raw = null;
      try { raw = localStorage.getItem('__zprism-cfg-outbox'); } catch (e) {}
      var box = null;
      try { box = raw ? JSON.parse(raw) : null; } catch (e) { box = null; }
      if (!Array.isArray(box) || !box.length) return 0;
      var ack = { at: Date.now(), results: box.map(function (e) { return { id: e.id, ok: true, values: e.patch || {} }; }) };
      localStorage.setItem('__zprism-cfg-ack', JSON.stringify(ack));
      localStorage.removeItem('__zprism-cfg-outbox');
      return box.length;
    })()`)).value;
    ok(acked === 1, 'the daemon stand-in really acked exactly the one hudWidth patch', acked);

    await ev(SNAPG(320)); // daemon saved 320 and pushes its snapshot — page still closed
    eff = await gEff();
    ok(eff === 320, 'after the unmounted settle the effective width matches the saved snapshot', eff);

    /* the pin discriminator: a later snapshot hands hudWidth back to 280
     * (hand-edit / another window) — the closed-card override must not win */
    await ev(SNAPG(280));
    eff = await gEff();
    ok(eff === 280, 'a later snapshot with a different hudWidth wins — the closed-card override did not pin', eff);

    /* reopen the page: the fresh card must not resurrect the stale override */
    await ev(`(function(){
      var pg = document.getElementById('fixture-settings-page');
      var nav = pg.querySelector('[data-testid="${wasNav}"]');
      if (nav) nav.setAttribute('aria-current', 'page');
      window.__zprism.settings.mount();
      return Boolean(document.getElementById('zprism-settings-card'));
    })()`);
    eff = await gEff();
    ok(eff === 280, 'the snapshot value survives the card waking up — no stale override resurrection', eff);
    const hudDsc = (await ev(`(function(){
      var el = document.querySelector('[data-dsc="zp-sc-hudw"]');
      return el ? { text: el.textContent, err: el.classList.contains('zp-sc-err') } : null;
    })()`)).value;
    ok(hudDsc && !hudDsc.err && hudDsc.text.includes('saved to config.json'),
      'the hudWidth row reads 已保存 from the receipt settled while the card was closed', hudDsc);

    await ev(SNAPG(280));
    await ev('window.__zprism.settings.refresh()');
    await ev(`(function(){ try { localStorage.removeItem('__zprism-cfg-outbox'); localStorage.removeItem('__zprism-cfg-ack'); } catch (e) {} return 'cleared'; })()`);
  }

  /* ---- 10. section switch unmounts card when wrapper is reused ---------- */
  console.log('10. section switch (reused div.mx-auto unmounts on General, remounts on Appearance):');
  {
    // Simulate host React reusing main > div.mx-auto across section switches:
    // clicking nav moves aria-current="page" without wiping the unmanaged card.
    await ev(`(function(){
      var pg = document.getElementById('fixture-settings-page');
      var gen = pg.querySelector('[data-testid="settings-section-nav-general"]');
      var app = pg.querySelector('[data-testid="settings-section-nav-appearance"]');
      gen.addEventListener('click', function () {
        app.removeAttribute('aria-current');
        gen.setAttribute('aria-current', 'page');
      });
      app.addEventListener('click', function () {
        gen.removeAttribute('aria-current');
        app.setAttribute('aria-current', 'page');
      });
      return 'wired';
    })()`);
    await ev(`document.querySelector('[data-testid="settings-section-nav-general"]').click()`);
    const goneOnClick = await waitFor(async () => (await ev(`!document.getElementById('zprism-settings-card')`)).value === true, 500, 30);
    await ev(`window.__zprism.settings.mount()`);
    const staysGone = (await ev(`!document.getElementById('zprism-settings-card')`)).value;
    ok(
      goneOnClick && staysGone,
      'switching to General unmounts the card even when div.mx-auto is reused, and tick keeps it unmounted',
      { goneOnClick, staysGone },
    );
    await ev(`document.querySelector('[data-testid="settings-section-nav-appearance"]').click()`);
    const backOnApp = await waitFor(async () => (await ev(`!!document.getElementById('zprism-settings-card')`)).value === true, 500, 30);
    const inTail = (await ev(`(function(){
      var wrap = document.querySelector('#fixture-settings-page main > div.mx-auto');
      var card = document.getElementById('zprism-settings-card');
      return Boolean(wrap && card && wrap.lastElementChild === card);
    })()`)).value;
    ok(
      backOnApp && inTail,
      'switching back to Appearance remounts the card at the tail of div.mx-auto',
      { backOnApp, inTail },
    );
    // Programmatic section change without click → tick (mount()) still cleans up
    await ev(`(function(){
      var pg = document.getElementById('fixture-settings-page');
      pg.querySelector('[data-testid="settings-section-nav-appearance"]').removeAttribute('aria-current');
      pg.querySelector('[data-testid="settings-section-nav-general"]').setAttribute('aria-current', 'page');
      window.__zprism.settings.mount();
      return !document.getElementById('zprism-settings-card');
    })()`);
    const goneOnTick = (await ev(`!document.getElementById('zprism-settings-card')`)).value;
    ok(goneOnTick, 'programmatic section change without nav click is also cleaned up by spMountAttempt()', { goneOnTick });
  }

  /* ---- 11. capability check sub-card (C2) -------------------------------- */
  console.log('11. module capability check: fold, version evidence, probe discipline, privacy:');
  {
    await ev('window.__zprism.setLang("en")');
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev('window.__zprism.settings.tab("config")');

    /* folded = header + badge only: the 23-row table is not built, nothing is
     * probed, and the 27-control inventory of the card stays untouched */
    const md0 = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      var grp = card.querySelector('[data-group="config"]');
      var root = card.querySelector('[data-mdiag="root"]');
      var about = card.querySelector('.zp-sc-about');
      var body = root && root.querySelector('[data-mdiag="body"]');
      var badge = root && root.querySelector('[data-mdiag="badge"]');
      var st = window.__zprism.settings.modDiag.state();
      return {
        inConfig: Boolean(root && grp && grp.contains(root)),
        folded: Boolean(body && body.hidden),
        rowsBuilt: card.querySelectorAll('[data-mdiag-row]').length,
        evBuilt: card.querySelectorAll('[data-mdiag-ev]').length,
        statBuilt: card.querySelectorAll('[data-mdiag-stat]').length,
        btnBuilt: card.querySelectorAll('[data-mdiag="reprobe"], [data-mdiag="copy"]').length,
        controls: card.querySelectorAll('.zp-sc-row').length,
        beforeAbout: Boolean(root && about && about.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_PRECEDING),
        badge: badge ? badge.textContent : '',
        badgeState: badge ? badge.getAttribute('data-state') : '',
        apiBadge: st.badge, open: st.open, probed: st.probed,
        gateway: st.gatewayVersion, daemon: st.daemonBuild,
        caps: window.__zprism.modules().mods.length,
      };
    })()`)).value;
    ok(md0.inConfig && md0.folded && md0.rowsBuilt === 0 && md0.evBuilt === 0 &&
      md0.statBuilt === 0 && md0.btnBuilt === 0 && md0.controls === 28 && md0.beforeAbout,
      '19g sub-card arrives folded as a header + badge only: no body nodes built, 28-row inventory untouched', md0);
    ok(md0.badge === md0.apiBadge && md0.badge.length > 0 && ['ok', 'wait', 'fault'].indexOf(md0.badgeState) !== -1,
      'badge text is the same string the API reads and carries a state', md0);
    ok(md0.open === false && md0.probed === false && md0.gateway === null && md0.daemon === null,
      'mounting the card probes nothing: gateway and daemon evidence start empty', md0);
    ok(md0.caps === 23, 'the live capability table has 23 declared rows', md0.caps);

    /* opening paints the table, and every row is the live seam state (real DOM
     * and the capability report must agree — a table that contradicts the DOM is
     * worse than no table) */
    /* the product path is a real click on the sub-card header: 19b's existing
     * delegation must route it, and aria-expanded + [hidden] stay in step */
    const clicked = (await ev(`(function(){
      var b = document.querySelector('#zprism-settings-card [data-mdiag="toggle"]');
      b.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      var root = document.querySelector('#zprism-settings-card [data-mdiag="root"]');
      return { open: window.__zprism.settings.modDiag.state().open, expanded: b.getAttribute('aria-expanded'),
        hidden: root.querySelector('[data-mdiag="body"]').hidden, cls: root.classList.contains('zp-sc-diag-open') };
    })()`)).value;
    ok(clicked.open === true && clicked.expanded === 'true' && clicked.hidden === false && clicked.cls,
      'a click on the header opens the fold through the card delegation (state, aria and hidden agree)', clicked);
    await ev('window.__zprism.settings.modDiag.open(false)');
    const reclosed = (await ev(`(function(){
      var b = document.querySelector('#zprism-settings-card [data-mdiag="toggle"]');
      b.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      var root = document.querySelector('#zprism-settings-card [data-mdiag="root"]');
      return { open: window.__zprism.settings.modDiag.state().open, rows: document.querySelectorAll('#zprism-settings-card [data-mdiag-row]').length };
    })()`)).value;
    ok(reclosed.open === true && reclosed.rows === 23,
      'the API and the click drive the same fold (close then click re-opens the table)', reclosed);
    const md1 = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      var rows = Array.prototype.map.call(card.querySelectorAll('[data-mdiag-row]'), function (el) {
        return el.getAttribute('data-mdiag-row') + ':' + el.getAttribute('data-state');
      });
      var rep = window.__zprism.modules();
      var fromApi = rep.mods.map(function (m) { return m.id + ':' + m.status; });
      return {
        open: window.__zprism.settings.modDiag.state().open,
        bodyHidden: card.querySelector('[data-mdiag="body"]').hidden,
        rows: rows, rowsFromApi: fromApi,
        counts: card.querySelector('[data-mdiag-stat="total"]').textContent,
        evRows: card.querySelectorAll('[data-mdiag-ev]').length,
        fetches: (window.__mdFetches || []).length,
      };
    })()`)).value;
    const sameTable = md1.rows.slice().sort().join('|') === md1.rowsFromApi.slice().sort().join('|');
    ok(md1.open === true && md1.bodyHidden === false && md1.rows.length === 23 && sameTable,
      'the opened fold lists every live row exactly once with the state the report reads',
      { n: md1.rows.length, missing: md1.rowsFromApi.filter((r) => md1.rows.indexOf(r) === -1) });
    ok(md1.counts === '23' && md1.evRows === 5,
      'count grid declares the table size and five evidence rows are listed', md1);

    /* Two copy rules the maintainer pinned (docs/DECISIONS.md 模块能力体检卡): a row
     * with nothing to say leaves the reason column EMPTY rather than printing the
     * same sentence 23 times, and the hint is not repeated under the table while
     * there is no fault to explain. Both are asserted on the real DOM. */
    const mdCopy = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      var rows = card.querySelectorAll('[data-mdiag-row]');
      var quiet = 0, spoken = [], dangling = 0;
      for (var i = 0; i < rows.length; i++) {
        var d = rows[i].querySelector('.zp-sc-diag-dst');
        var t = d ? d.textContent : null;
        if (t === '') quiet++; else { spoken.push(rows[i].getAttribute('data-mdiag-row') + '=' + t); }
        if (t && /^ · /.test(t)) dangling++;
      }
      var foot = card.querySelector('[data-mdiag="hint"]');
      window.__mdHintRef = foot;
      var top = card.querySelector('[data-mdiag="status"]');
      return { quiet: quiet, spoken: spoken, dangling: dangling,
        footExists: Boolean(foot), footHidden: foot ? foot.hidden : null,
        footText: foot ? foot.textContent : null, topText: top ? top.textContent : null,
        faults: window.__zprism.settings.modDiag.state().faults };
    })()`)).value;
    ok(mdCopy.quiet === 23 && mdCopy.spoken.length === 0 && mdCopy.dangling === 0,
      'a fault-free table leaves all 23 reason columns empty instead of repeating one sentence',
      { quiet: mdCopy.quiet, spoken: mdCopy.spoken });
    ok(mdCopy.footExists && mdCopy.faults === 0 && mdCopy.footHidden === true &&
      mdCopy.footText === mdCopy.topText,
      'with no fault the bottom repeat is hidden (kept in the DOM so revealing it costs one property)', mdCopy);

    /* version evidence: the fixture mounts by direct eval, so PRISM_HASH is
     * unstamped — the row says unknown for the hash instead of inventing one */
    const mdEv0 = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      var l = card.querySelectorAll('[data-mdiag-ev]');
      var t = function (i) { return l[i].textContent; };
      return { payload: t(0), gen: t(1), daemon: t(2), sandbox: t(3), gateway: t(4),
        all: card.querySelector('[data-mdiag="root"]').textContent };
    })()`)).value;
    ok(mdEv0.payload.indexOf('PRISM v' + PRISM_VER) !== -1 && mdEv0.payload.indexOf('unknown') !== -1 &&
      /not stamped by the daemon|direct eval/i.test(mdEv0.payload),
      'payload row names the running version and admits an unstamped hash rather than guessing', mdEv0.payload);
    ok(/unknown/.test(mdEv0.daemon) && /unknown/.test(mdEv0.gateway) &&
      /gateway is off/.test(mdEv0.daemon) && /disabled/.test(mdEv0.gateway),
      'a gateway that was never probed stays unknown and names the controlled cause', { daemon: mdEv0.daemon, gateway: mdEv0.gateway });

    /* the probe is the subtitle card's own request path, once per settings
     * mount, and it is the only thing that can fill the daemon/gateway rows */
    await ev(`window.__zprism.omni.setMeta({ baseUrl: 'http://127.0.0.1:1', token: '0123456789abcdef0123456789abcdef' })`);
    await ev(`window.mdReal = window.fetch;
      window.__mdFetches = [];
      window.fetch = function (u, o) {
        var url = String(u);
        if (url.indexOf('/health') === -1) return window.mdReal.apply(this, arguments);
        window.__mdFetches.push({ url: url, tok: (o && o.headers && (o.headers['X-ZPrism-Token'] || o.headers['x-zprism-token'])) || null });
        if (window.__mdFail) return Promise.reject(new Error('ENOENT /Users/tester/secret/db.sqlite could not be read'));
        return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(window.__mdHealth); } });
      };
      window.__mdHealth = { ok: true, version: '0.10.0', build: { prism: '0.99.0', boot: 'ffffffffffffffff', sandbox: '0.99.1', sandboxBoot: 'eeeeeeeeeeeeeeee' } };
      'fetch-stubbed'`);
    await ev(`window.__mdT0 = Date.now();`);
    const probeRoute = (await ev(`window.__zprism.settings.modDiag.probe()`)).value;
    const probed = await waitFor(async () => {
      const s = (await ev(`(function(){ var p = window.__zprism.thought.probeState(); return { pending: p.pending, ok: !!(p.result && p.result.ok) }; })()`)).value;
      return s.ok === true && s.pending === false;
    }, 4000, 60);
    const md2 = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      var l = card.querySelectorAll('[data-mdiag-ev]');
      var t = function (i) { return l[i].textContent; };
      var st = window.__zprism.settings.modDiag.state();
      return {
        fetches: window.__mdFetches, route: st.probed, daemonSame: st.daemonSame,
        daemonBuild: st.daemonBuild, gatewayVersion: st.gatewayVersion,
        daemon: t(2), sandbox: t(3), gateway: t(4), sandboxState: l[3].getAttribute('data-state'),
      };
    })()`)).value;
    ok(probed && probeRoute === 'started' && md2.fetches.length === 1 && /\/health/.test(md2.fetches[0].url),
      'one probe = one /health round on the existing request path', { probeRoute, n: md2.fetches.length });
    ok(md2.fetches[0].tok === '0123456789abcdef0123456789abcdef',
      'the probe carries the gateway token header (and never renders it)', md2.fetches[0].tok && md2.fetches[0].tok.slice(0, 6));
    ok(/0\.99\.0/.test(md2.daemon) && /differs from the running payload/.test(md2.daemon) && md2.daemonSame === false,
      'a newer daemon build is shown as pending, not silently treated as the running version', md2.daemon);
    ok(md2.gatewayVersion === '0.10.0' && /GW v0\.10\.0/.test(md2.gateway) && /protocol version, not the payload version/.test(md2.gateway),
      'gateway row is labelled as a protocol measurement, not a payload version', md2.gateway);
    ok(md2.sandboxState === 'claim' && /another origin/.test(md2.sandbox) && /0\.99\.1/.test(md2.sandbox),
      'the sandbox build is marked as a daemon claim this document cannot verify', md2.sandbox);

    /* the probe callback repaints the fold without a second request, and the 1 s
     * settings tick must not poll or rebuild an unchanged table */
    const listNode = (await ev(`(function(){
      var list = document.querySelector('#zprism-settings-card [data-mdiag="list"]');
      window.__mdList = list;
      window.__mdRow0 = list.firstElementChild;
      return list.children.length;
    })()`)).value;
    await sleep(1500); // longer than the settings tick interval
    const md3 = (await ev(`(function(){
      var list = document.querySelector('#zprism-settings-card [data-mdiag="list"]');
      return {
        fetches: window.__mdFetches.length, sameNode: list === window.__mdList,
        sameRow0: list.firstElementChild === window.__mdRow0,
        sameChildren: list.children.length, pending: window.__zprism.settings.modDiag.state().pending,
      };
    })()`)).value;
    ok(md3.fetches === 1 && md3.sameNode === true && md3.sameRow0 === true &&
      md3.sameChildren === listNode && md3.pending === false,
      'idle ticks neither re-probe nor rebuild an unchanged table (signature skip; no self-made polling)', md3);

    /* the probe callback must land on the fold by itself: kill every page-side
     * interval, then require the new gateway version to appear. With the notify
     * hook removed this hop can only come from a tick — and there are none. */
    const timersKilled = (await ev(`(function(){
      var id = setInterval(function () {}, 1e6);
      clearInterval(id);
      for (var i = 1; i < id; i++) clearInterval(i);
      return id;
    })()`)).value;
    await ev(`window.__mdFetches = [];
      window.__mdHealth = { ok: true, version: '0.20.0', build: { prism: '${PRISM_VER}', boot: 'ffffffffffffffff', sandbox: '0.20.1', sandboxBoot: 'eeeeeeeeeeeeeeee' } };
      window.__zprism.settings.modDiag.probe();`);
    const hop = await waitFor(async () => (await ev(`(function(){
      var l = document.querySelectorAll('#zprism-settings-card [data-mdiag-ev]');
      return l[4] && /GW v0\.20\.0/.test(l[4].textContent) ? true : false;
    })()`)).value === true, 700, 40);
    const mdHop = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      var l = card.querySelectorAll('[data-mdiag-ev]');
      var st = window.__zprism.settings.modDiag.state();
      return { daemon: l[2].textContent, fetches: window.__mdFetches.length, same: st.daemonSame,
        ticks: (function(){ var id = setInterval(function () {}, 1e6); clearInterval(id); return id; })() };
    })()`)).value;
    ok(timersKilled > 0 && hop === true && mdHop.fetches === 1,
      'the /health callback repaints the fold with zero page intervals (reuses the existing round)', mdHop);
    ok(mdHop.same === true && /matches what is running/.test(mdHop.daemon),
      'a daemon build equal to the running payload is reported as current, not as pending', mdHop.daemon);

    /* unreachable gateway: unknown stays unknown, and the rejection text (which
     * carries an absolute path here) must never reach the panel */
    await ev(`window.__mdFail = true; window.__mdFetches = [];`);
    await ev(`window.__zprism.thought.probe(); `);
    const failed = await waitFor(async () => {
      const r = (await ev(`(function(){ var p = window.__zprism.thought.probeState(); return p.result && p.result.ok === false ? p.result.state : null; })()`)).value;
      return r === 'unreachable';
    }, 4000, 60);
    const md4 = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      var l = card.querySelectorAll('[data-mdiag-ev]');
      return { daemon: l[2].textContent, gateway: l[4].textContent, fetches: window.__mdFetches.length,
        cardText: card.textContent };
    })()`)).value;
    ok(failed === true && /probe failed \(unreachable\)/.test(md4.daemon) && /unknown/.test(md4.daemon),
      'a failed probe keeps the daemon row unknown and names only the controlled state', md4.daemon);
    ok(md4.cardText.indexOf('/Users/tester') === -1 && md4.cardText.indexOf('db.sqlite') === -1,
      'no exception text crosses into the settings card', md4.cardText.slice(0, 80));

    /* an older gateway that answers without version/build must not be filled in */
    await ev(`window.__mdFail = false; window.__mdHealth = { ok: true };`);
    await ev(`window.__zprism.thought.probe();`);
    const legacy = await waitFor(async () => (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      var l = card.querySelectorAll('[data-mdiag-ev]');
      return /without a version field/.test(l[4].textContent) ? true : false;
    })()`)).value === true, 4000, 60);
    const md5 = (await ev(`(function(){
      var l = document.querySelectorAll('#zprism-settings-card [data-mdiag-ev]');
      return { daemon: l[2].textContent, gateway: l[4].textContent };
    })()`)).value;
    ok(legacy === true && /reports no build/.test(md5.daemon) && /unknown/.test(md5.daemon) && /unknown/.test(md5.gateway),
      'a gateway without build/version fields yields unknown rows instead of a substituted number', md5);

    /* faults render first and are the only thing the badge counts */
    const parked = (await ev(`(function(){
      var gi = Document.prototype.getElementById;
      Document.prototype.getElementById = function (id) { if (id === 'zp-body') throw new Error('injected'); return gi.apply(this, arguments); };
      window.__zprism.setData({ quota: { total: 100, used: 60, pct: 60 } });
      window.__zprism.setData({ quota: { total: 100, used: 61, pct: 61 } });
      var d = window.__zprism.modulesDigest();
      Document.prototype.getElementById = gi;
      window.__zprism.settings.refresh();
      var card = document.getElementById('zprism-settings-card');
      var first = card.querySelector('[data-mdiag-row]');
      var st = window.__zprism.settings.modDiag.state();
      return { bad: d.bad, firstRow: first ? first.getAttribute('data-mdiag-row') + ':' + first.getAttribute('data-state') : null,
        firstText: first ? first.textContent : '', faults: st.faults, badge: st.badge,
        countsFailed: st.counts.failed,
        badgeState: card.querySelector('[data-mdiag="badge"]').getAttribute('data-state'),
        badgeErr: card.querySelector('[data-mdiag="badge"]').classList.contains('zp-sc-diag-err'),
        failedCells: card.querySelector('[data-mdiag-stat="failed"]').textContent };
    })()`)).value;
    ok(parked.bad.indexOf('hud:failed:threw') !== -1 && parked.firstRow === 'hud:failed',
      'a parked writer surfaces first in the list and reads failed in the DOM', parked);
    ok(/threw/.test(parked.firstText) && /resources it registered were released/.test(parked.firstText),
      'the controlled reason becomes a sentence about the released resources', parked.firstText);
    ok(parked.badgeState === 'fault' && parked.badgeErr === true &&
      parked.failedCells === String(parked.countsFailed) && parked.faults >= parked.countsFailed &&
      parked.badge === (parked.faults + ' stopped'),
      'the folded badge counts faults and switches to the alarm state', parked);

    /* The fault appeared under an ALREADY OPEN fold, so the bottom repeat has to
     * reveal itself through the cheap tick path (mdSync), not through a table
     * rebuild — and only the rows that carry a controlled reason may print text. */
    const mdFault = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      var foot = card.querySelector('[data-mdiag="hint"]');
      var top = card.querySelector('[data-mdiag="status"]');
      var rows = card.querySelectorAll('[data-mdiag-row]');
      var badQuiet = [], goodSpoken = [], dangling = 0, spokenIds = [];
      for (var i = 0; i < rows.length; i++) {
        var id = rows[i].getAttribute('data-mdiag-row');
        var st = rows[i].getAttribute('data-state');
        var d = rows[i].querySelector('.zp-sc-diag-dst');
        var t = d ? d.textContent : '';
        if (/^ · /.test(t)) dangling++;
        if (!t) { if (st === 'failed' || st === 'degraded') badQuiet.push(id); }
        else { spokenIds.push(id + ':' + st); if (st !== 'failed' && st !== 'degraded') goodSpoken.push(id); }
      }
      return { sameNode: foot === window.__mdHintRef, hidden: foot ? foot.hidden : null,
        text: foot ? foot.textContent : null, top: top ? top.textContent : null,
        badQuiet: badQuiet, goodSpoken: goodSpoken, dangling: dangling, spokenIds: spokenIds,
        faults: window.__zprism.settings.modDiag.state().faults };
    })()`)).value;
    ok(mdFault.faults > 0 && mdFault.sameNode === true && mdFault.hidden === false &&
      /A fault stops only its own chain/.test(mdFault.text) && mdFault.text === mdFault.top,
      'a fault appearing under an open fold reveals the bottom repeat on the tick, reusing the built node',
      { sameNode: mdFault.sameNode, hidden: mdFault.hidden, faults: mdFault.faults });
    ok(mdFault.badQuiet.length === 0 && mdFault.goodSpoken.length === 0 && mdFault.dangling === 0 &&
      mdFault.spokenIds.join(',') === 'hud:failed',
      'exactly the faulty rows print a reason sentence; quiet rows stay empty and no separator dangles',
      { badQuiet: mdFault.badQuiet, goodSpoken: mdFault.goodSpoken, spoken: mdFault.spokenIds });

    /* the copyable summary is desensitised by construction */
    const sum = (await ev(`(function(){
      var s = window.__zprism.settings.modDiag.summary();
      var j = null; try { j = JSON.parse(s); } catch (e) {}
      return { text: s, parsed: Boolean(j), mods: j && j.modules ? j.modules.length : -1,
        keys: j ? Object.keys(j).join(',') : '', hasToken: s.indexOf('0123456789abcdef') !== -1,
        hasPath: /\\/Users\\/|db\\.sqlite/.test(s) };
    })()`)).value;
    ok(sum.parsed && sum.mods === 23 && sum.hasToken === false && sum.hasPath === false,
      'summary is valid JSON with 23 rows, no token and no path', { mods: sum.mods, keys: sum.keys });
    ok(/prism,hash,gen,daemonBuild,gateway,gatewayProbe,counts,modules/.test(sum.keys),
      'summary keys are exactly the version-evidence + table fields', sum.keys);
    const san = (await ev(`({
      leaky: window.__zprism.settings.modDiag.reason('/Users/x/secret/db.sqlite: could not open'),
      blocked: window.__zprism.settings.modDiag.reason('blocked:session'),
      threw: window.__zprism.settings.modDiag.reason('threw'),
    })`)).value;
    ok(san.leaky.indexOf('/Users') === -1 && san.leaky === '',
      'a path-shaped reason is dropped to an empty column, never echoed', san.leaky);
    ok(/session/.test(san.blocked) && san.threw.indexOf('threw') !== -1,
      'known categories render their own sentences', san);

    /* leaving Settings closes the fold and the sub-card leaves with the card; a
     * new generation starts folded with no probe allowance */
    await ev(SETTINGS_FIXTURE_OFF);
    await ev('window.__zprism.settings.mount()');
    const mdGone = (await ev(`(function(){
      var st = window.__zprism.settings.modDiag.state();
      return {
        card: Boolean(document.getElementById('zprism-settings-card')),
        nodes: document.querySelectorAll('[data-mdiag]').length,
        open: st.open, probed: st.probed,
      };
    })()`)).value;
    ok(mdGone.card === false && mdGone.nodes === 0 && mdGone.open === false && mdGone.probed === false,
      'unmount drops every sub-card node and resets fold + probe allowance', mdGone);

    const HEAL_BOOT = BOOT_SRC.replace(/var PRISM_VERSION = '[^']+';/, "var PRISM_VERSION = '0.98.0-c2gen';");
    const beforeHeal = (await ev('window.__mdFetches.length')).value;
    await ev(HEAL_BOOT);
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev('window.__zprism.settings.tab("config")');
    const md6 = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      var st = window.__zprism.settings.modDiag.state();
      var hud = window.__zprism.modules().mods.filter(function (m) { return m.id === 'hud'; })[0];
      return { open: st.open, probed: st.probed, rowsBuilt: card.querySelectorAll('[data-mdiag-row]').length,
        faults: st.faults, hud: hud ? hud.status : 'absent', version: st.version,
        fetches: window.__mdFetches.length };
    })()`)).value;
    ok(md6.open === false && md6.probed === false && md6.rowsBuilt === 0 && md6.version === '0.98.0-c2gen',
      'a new generation resets the sub-card to folded standby (nothing is persisted)', md6);
    ok(md6.hud === 'ready' && md6.faults === 0 && md6.fetches === beforeHeal,
      'the new generation heals the parked chain and still sends no request of its own', { beforeHeal, ...md6 });

    /* the healed generation must not carry the alarm repeat over: the fold is
     * rebuilt from the CURRENT view, so the bottom line starts hidden and every
     * reason column starts empty again */
    await ev('window.__zprism.settings.modDiag.open(true)');
    const mdHeal = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      var foot = card.querySelector('[data-mdiag="hint"]');
      var rows = card.querySelectorAll('[data-mdiag-row]');
      var nonEmpty = 0;
      for (var i = 0; i < rows.length; i++) {
        var d = rows[i].querySelector('.zp-sc-diag-dst');
        if (d && d.textContent) nonEmpty++;
      }
      return { rows: rows.length, hidden: foot ? foot.hidden : null, text: foot ? foot.textContent : null,
        nonEmpty: nonEmpty, faults: window.__zprism.settings.modDiag.state().faults };
    })()`)).value;
    ok(mdHeal.rows === 23 && mdHeal.faults === 0 && mdHeal.hidden === true && mdHeal.nonEmpty === 0,
      'a healed generation rebuilds the fold silent: hidden repeat, zero printed reasons', mdHeal);

    await ev(`window.fetch = window.mdReal;`);
    await ev(SETTINGS_FIXTURE_OFF);
  }

  await ev(SETTINGS_FIXTURE_OFF);
  await ev(`window.__zprism.settings.tab('appearance')`);

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  try { rmRf(profile); } catch {}
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
