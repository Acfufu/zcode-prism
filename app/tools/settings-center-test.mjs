#!/usr/bin/env node
// settings-center-test.mjs — P0 settings-center card (tabs / presets / dim /
// dynamic hint / whitelist export / validated import / reset) offline
// verification. Drives the schema-driven card mounted in a synthetic host
// settings-page fixture; zero touch on live ZCode.
// Usage: node app/tools/settings-center-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../cdp.mjs';
import { findChrome, chromeHeadlessArgs, isCiEnvironment, rmRf } from './find-chrome.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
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
  ['zp-sc-th-dark', 'zp-sc-th-light', 'zp-sc-lang', 'zp-sc-beam', 'zp-sc-rim',
   'zp-sc-vial', 'zp-sc-layer', 'zp-sc-quota', 'zp-sc-omni', 'zp-sc-mode', 'zp-sc-eng'].forEach(function (id) {
    var c = document.getElementById(id);
    vals[id] = c ? c.getAttribute('data-value') : null;
  });
  var hide = document.getElementById('zp-sc-hide');
  var fmin = document.getElementById('zp-sc-fmin-val');
  return {
    present: true,
    tab: window.__zprism.settings.tab(),
    tabs: tabs, groups: groups, pills: pills, vals: vals,
    hideSw: hide ? hide.checked : null,
    foldMin: fmin ? fmin.textContent : null,
    summary: document.getElementById('zp-sc-sum') ? document.getElementById('zp-sc-sum').textContent : null,
    engDim: card.querySelector('.zp-sc-row[data-row="zp-sc-eng"]').classList.contains('zp-sc-dim'),
    omniDim: card.querySelector('.zp-sc-row[data-row="zp-sc-omni"]').classList.contains('zp-sc-dim'),
    lightWarn: card.querySelector('[data-dsc="zp-sc-th-light"]').classList.contains('zp-sc-warn'),
    lightWarnText: card.querySelector('[data-dsc="zp-sc-th-light"]').textContent,
    foldHeadAria: card.querySelector('.zp-sc-head').getAttribute('aria-expanded'),
    rowsInDom: card.querySelectorAll('.zp-sc-row').length
  };
})()`;

try {
  let cdpPort = 0;
  const ready = await waitFor(() => {
    const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, 10_000, 100);
  ok(ready, 'headless Chrome booted with synthetic page', ready ? '' : stderr.slice(-200));

  const target = (await listTargets(cdpPort)).find((t) => t.type === 'page');
  if (!target) throw new Error(`no page target on cdp ${cdpPort} (stderr tail: ${stderr.slice(-200)})`);
  const c = new CdpClient(target.webSocketDebuggerUrl);
  await c.connect();
  const ev = (expr) => c.evalJson(expr);
  await waitFor(async () => (await ev(`!!document.querySelector('[data-session-id]')`)).value === true, 10_000, 50);

  await ev(BOOT_SRC);
  await sleep(80);

  // clean preference slate for deterministic defaults
  await ev(`(function(){
    ['__zprism-theme-scopes','__zprism-lang','__zprism-quota-mode','__zprism-layer','__zprism-beam',
     '__zprism-rim','__zprism-vial-mode','__zprism-wb-foldmin','__zprism-hud-hidden',
     '__zprism-thought-mode','__zprism-thought-engine','__zprism-omni-linktarget',
     '__zprism-settings-open','__zprism-settings-tab'].forEach(function (k) {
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
      s.vals['zp-sc-beam'] === 'off' && s.vals['zp-sc-rim'] === 'prism' &&
      s.vals['zp-sc-vial'] === 'vial' && s.vals['zp-sc-layer'] === 'top' &&
      s.vals['zp-sc-quota'] === 'used' && s.vals['zp-sc-omni'] === 'panel' &&
      s.vals['zp-sc-mode'] === 'bilingual' && s.vals['zp-sc-eng'] === 'mt' &&
      s.hideSw === false && s.foldMin === '360px',
      'all 13 rows render with factory defaults via data-value (switch/steps included)',
      { vals: s.vals, hideSw: s.hideSw, foldMin: s.foldMin },
    );
    ok(
      typeof s.summary === 'string' && s.summary.length > 0 && s.summary.includes('·'),
      'folded-head summary renders (theme · fx segments)',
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
      s2.rowsInDom === 13,
      'tab switch hides groups but keeps every row mounted (quota still in DOM)',
      { tab: s2.tab, groups: s2.groups, rowsInDom: s2.rowsInDom },
    );
    const lsTab = (await ev(`localStorage.getItem('__zprism-settings-tab')`)).value;
    ok(lsTab === 'thought', 'tab choice persists to __zprism-settings-tab', lsTab);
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
      s.vals['zp-sc-beam'] === 'off' && s.vals['zp-sc-rim'] === 'theme' && s.vals['zp-sc-vial'] === 'vial' &&
      s.vals['zp-sc-th-dark'] === 'prism' && s.hideSw === false,
      'focus preset writes beam/rim/vial via the real setters and lights up (theme/HUD untouched)',
      { r1, pills: s.pills, vals: { beam: s.vals['zp-sc-beam'], rim: s.vals['zp-sc-rim'], vial: s.vals['zp-sc-vial'] } },
    );
    const ls = (await ev(`({ beam: localStorage.getItem('__zprism-beam'), rim: localStorage.getItem('__zprism-rim'), vial: localStorage.getItem('__zprism-vial-mode') })`)).value;
    // vial 'vial' is the module default → its LS key is REMOVED, not written
    ok(ls.beam === 'off' && ls.rim === 'theme' && ls.vial === null, 'preset writes persist to the owning LS keys (vial default = key absent)', ls);
    await ev(`window.__zprism.settings.preset('silent')`);
    s = (await ev(SNAP)).value;
    ok(
      s.pills.silent && !s.pills.focus && s.vals['zp-sc-rim'] === 'off' && s.vals['zp-sc-vial'] === 'bar',
      'silent preset switches highlight to silent (off/off/bar)',
      { pills: s.pills, vals: { rim: s.vals['zp-sc-rim'], vial: s.vals['zp-sc-vial'] } },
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
    ok(s.engDim === true && s.omniDim === false, 'subtitles off dims the engine row (linkTarget unaffected)', { engDim: s.engDim, omniDim: s.omniDim });
    await ev('window.__zprism.omni.configure({ enabled: false })');
    await ev('window.__zprism.settings.refresh()');
    s = (await ev(SNAP)).value;
    ok(s.engDim === true && s.omniDim === true, 'omni disabled also dims the link-target row', { engDim: s.engDim, omniDim: s.omniDim });
    await ev('window.__zprism.omni.configure({ enabled: true })');
    await ev('window.__zprism.thought.set({ mode: "bilingual" })');
    await ev('window.__zprism.settings.refresh()');
    s = (await ev(SNAP)).value;
    ok(s.engDim === false && s.omniDim === false, 'restoring dependencies clears both dims', { engDim: s.engDim, omniDim: s.omniDim });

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
      m.keys.length === 12 && m.keys.indexOf('__zprism-omni-meta') < 0 &&
      m.keys.indexOf('__zprism-pending-drafts') < 0 && m.keys.indexOf('__zprism-thought-cache') < 0,
      'export shape {schema, version, exportedAt, settings} with exactly the 12 whitelisted keys',
      { schema: m.schema, keys: m.keys },
    );
    ok(m.leaks === false && !/LEAK-PROBE/.test(exp), 'export contains none of the seeded token/draft/cache probes', m.leaks);
    ok(
      m.keys.indexOf('__zprism-theme-scopes') >= 0 && m.keys.indexOf('__zprism-wb-foldmin') >= 0 &&
      m.keys.indexOf('__zprism-omni-linktarget') >= 0 && m.keys.indexOf('__zprism-hud-hidden') >= 0,
      'theme scopes / foldmin / link target / hud-hidden are all exported',
      m.keys,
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
  }

  /* ---- 7. reset --------------------------------------------------------- */
  console.log('7. reset to defaults:');
  {
    const r = (await ev(`window.__zprism.settings.resetPrefs()`)).value;
    const s = (await ev(SNAP)).value;
    const ls = (await ev(`({ lang: localStorage.getItem('__zprism-lang'), beam: localStorage.getItem('__zprism-beam'), layer: localStorage.getItem('__zprism-layer') })`)).value;
    ok(
      r.ok === true && r.reset === 12 &&
      s.vals['zp-sc-lang'] === 'en' && s.vals['zp-sc-beam'] === 'off' && s.vals['zp-sc-rim'] === 'prism' &&
      s.vals['zp-sc-vial'] === 'vial' && s.vals['zp-sc-layer'] === 'top' && s.vals['zp-sc-quota'] === 'used' &&
      s.vals['zp-sc-mode'] === 'bilingual' && s.vals['zp-sc-eng'] === 'mt' && s.vals['zp-sc-omni'] === 'panel' &&
      s.vals['zp-sc-th-dark'] === 'prism' && s.hideSw === false && s.foldMin === '360px' &&
      ls.lang === 'en' && ls.beam === 'off' && ls.layer === 'top',
      'reset restores every whitelisted preference (controls + LS) to factory defaults',
      { r, vals: s.vals, ls },
    );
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
