#!/usr/bin/env node
// hud-layer-test.mjs — v0.12.5 ambient floating-layer switch (top / normal)
// offline verification: ambient trio (HUD/pebble, vial, wb trigger) follows
// the switch via the data-zp-layer root attr; summoned surfaces (vial pop,
// wb outline, omni panel/menu/toast CSS, thought subs) always stay top-tier;
// behavioral stacking against a synthetic host overlay via elementFromPoint.
// Runs in Headless Chrome with zero touch on live ZCode.
// Usage: node app/tools/hud-layer-test.mjs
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

console.log('HUD floating-layer switch (headless Chrome):');

const SID = 'sess_layer1234-1111-2222-3333-444444444444';
const profile = mkdtempSync(join(tmpdir(), 'zprism-layer-chrome-'));
let portHttp = 0;
const srv = createServer((req, res) => {
  const html = `<!doctype html><html class="dark"><body>
<div id="root"></div>
<button data-testid="chat-model-select-trigger" aria-label="GLM-5.3-Flash 最高">GLM-5.3-Flash 最高</button>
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

const CTX = {
  sessionId: SID,
  model: 'GLM-5.3-Flash',
  input: 120_000,
  output: 12_000,
  cacheRead: 110_000,
  cacheWrite: 1_500,
  tokens: 132_000,
  capacity: 1_048_576,
  at: Date.now(),
  compacted: false,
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
  ok(await waitFor(async () => (await ev('Boolean(window.__zprism && window.__zprism.setLayerMode && window.__zprism.setContext)')).value === true), 'boot.js mounts the layer API before the first context push');
  await ev(`window.__zprism.setContext(${JSON.stringify(CTX)})`);
  await sleep(100);

  // z snapshot helper: computed z-index of every prism surface + layer state
  const SNAP = `(function(){
    var z = function(id){ var el = document.getElementById(id); return el ? Number(getComputedStyle(el).zIndex) : null; };
    return {
      attr: document.documentElement.getAttribute('data-zp-layer'),
      api: window.__zprism.getLayerMode(),
      ls: localStorage.getItem('__zprism-layer'),
      hud: z('zprism-hud'), vial: z('zprism-vial-dock'), trig: z('zprism-wb-trigger'),
      vpop: z('zprism-vial-pop'), outline: z('zprism-wb-outline'),
      omniStyle: (document.getElementById('zprism-omni-style')||{textContent:''}).textContent,
      thStyle: (document.getElementById('zprism-thought-style')||{textContent:''}).textContent
    };
  })()`;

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
    return 'fixture-off';
  })()`;
  /* settings-card control driver (C mixed layout): seg/dual rows are button
   * groups — click the matching button and return the container's data-value */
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

  // 1. Factory defaults: top tier, no root attr, LS empty
  {
    const s = (await ev(SNAP)).value;
    ok(
      s.attr === null && s.api === 'top' && s.ls === null &&
      s.hud === 2147483647 && s.vial === 2147483646 && s.trig === 2147483645,
      'defaults to top: no data-zp-layer attr, ambient trio at int32 tier',
      s,
    );
    ok(
      s.vpop === 2147483647 && s.outline === 2147483646 &&
      s.omniStyle.includes('z-index:2147483000') && s.omniStyle.includes('z-index:2147483001') &&
      s.omniStyle.includes('z-index:2147482999') && s.thStyle.includes('z-index:2147482998'),
      'summoned surfaces and omni/thought CSS sit at their usual top tiers',
      { vpop: s.vpop, outline: s.outline, omni: s.omniStyle.match(/z-index:214748\d+/g), th: s.thStyle.match(/z-index:214748\d+/g) },
    );
  }

  // 2. Behavioral top mode: a z=60 host overlay cannot cover the HUD
  {
    await ev(`(function(){
      var ov = document.createElement('div');
      ov.id = 'zp-layer-test-overlay';
      ov.style.cssText = 'position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.35)';
      document.body.appendChild(ov);
      return 'added';
    })()`);
    const hit = (await ev(`(function(){
      var r = document.getElementById('zprism-hud').getBoundingClientRect();
      var el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return el ? (el.closest('#zprism-hud') ? 'hud' : el.id || el.tagName) : 'none';
    })()`)).value;
    ok(hit === 'hud', 'top mode: HUD floats above a z=60 host overlay (elementFromPoint hits HUD)', hit);
  }

  // 3. Settings card LAYER row: EN labels, top active; switch to 普通 → attr + LS + demote trio
  {
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    const row = (await ev(`(function(){
      var c = document.getElementById('zp-sc-layer');
      return {
        present: !!c,
        val: c && c.getAttribute('data-value'),
        topText: c && c.querySelector('button[data-v="top"]') && c.querySelector('button[data-v="top"]').textContent,
        normText: c && c.querySelector('button[data-v="normal"]') && c.querySelector('button[data-v="normal"]').textContent,
        cardHasLab: document.getElementById('zprism-settings-card').textContent.includes('layer')
      };
    })()`)).value;
    ok(
      row.present && row.val === 'top' && row.topText === 'top' && row.normText === 'normal' && row.cardHasLab,
      'settings card renders the LAYER row (layer dual toggle: top|normal) with top active',
      row,
    );

    await ev(fireSetting('zp-sc-layer', 'normal'));
    const s = (await ev(SNAP)).value;
    ok(
      s.attr === 'normal' && s.api === 'normal' && s.ls === 'normal' &&
      s.hud === 42 && s.vial === 41 && s.trig === 40,
      'normal mode: root attr set, LS kept, ambient trio demoted to 42/41/40 (order HUD>vial>trigger)',
      s,
    );
    const cur = (await ev(`document.getElementById('zp-sc-layer').getAttribute('data-value')`)).value;
    ok(cur === 'normal', 'card layer toggle follows the switch (normal selected)', cur);
  }

  // 4. Summoned surfaces unaffected by the demotion
  {
    const s = (await ev(SNAP)).value;
    ok(
      s.vpop === 2147483647 && s.outline === 2147483646 &&
      s.omniStyle.includes('z-index:2147483000') && s.omniStyle.includes('z-index:2147482999') &&
      s.thStyle.includes('z-index:2147482998'),
      'normal mode leaves vial pop / wb outline / omni toast+menu+panel / thought subs at top tier',
      { vpop: s.vpop, outline: s.outline, omni: s.omniStyle.match(/z-index:214748\d+/g), th: s.thStyle.match(/z-index:214748\d+/g) },
    );
  }

  // 5. Behavioral normal mode: overlay covers ambient trio, summoned pop stays above
  {
    const hits = (await ev(`(function(){
      var ov = document.getElementById('zp-layer-test-overlay');
      var at = function(el){
        var r = el.getBoundingClientRect();
        var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return hit ? (hit.closest('#zprism-hud') ? 'hud' : (hit.closest('#zprism-vial-dock') ? 'vial' : (hit.id || hit.tagName))) : 'none';
      };
      return {
        hud: at(document.getElementById('zprism-hud')),
        vial: at(document.getElementById('zprism-vial-dock')),
        ovExists: !!ov
      };
    })()`)).value;
    ok(
      hits.ovExists && hits.hud !== 'hud' && hits.hud !== 'none' && hits.vial !== 'vial' && hits.vial !== 'none',
      'normal mode: z=60 host overlay covers both HUD and vial dock (elementFromPoint hits the overlay)',
      hits,
    );

    // summoned vial pop floats above the overlay even in normal mode
    // (programmatic click bypasses hit-testing, so the covered dock pill still opens it)
    await ev('document.getElementById("zp-vd-ring").click()');
    const popHit = (await ev(`(function(){
      var pop = document.getElementById('zprism-vial-pop');
      var r = pop.getBoundingClientRect();
      var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit ? (hit.closest('#zprism-vial-pop') ? 'pop' : (hit.id || hit.tagName)) : 'none';
    })()`)).value;
    ok(popHit === 'pop', 'normal mode: summoned vial pop still floats above the host overlay', popHit);

    // the settings card rides inside the host settings page flow (no float
    // layer of its own); the popover gear jump must still reach it in normal
    // mode — card already mounted above, so the gear flow should reveal it
    await ev('document.getElementById("zp-vc-gear").click()');
    await sleep(200);
    const jumpOk = (await ev(`!!document.getElementById('zprism-settings-card')`)).value;
    ok(jumpOk === true, 'normal mode: popover gear jump keeps the settings card mounted (float panel retired)', jumpOk);
    await ev('window.__zprism.vial.close()');

    // pebble (hidden HUD) follows the same demotion — one element, one tier
    await ev('window.__zprism.hide()');
    const peb = (await ev(`Number(getComputedStyle(document.getElementById('zprism-hud')).zIndex)`)).value;
    ok(peb === 42, 'normal mode: gem pebble (zp-hidden HUD) stays demoted at 42', peb);
    await ev('window.__zprism.show()');
  }

  // 6. Aliases normalize, invalid values keep current mode
  {
    const apiRes = (await ev(`({
      zhTop: window.__zprism.setLayerMode('置顶'),
      attrAfterTop: document.documentElement.getAttribute('data-zp-layer'),
      zhNormal: window.__zprism.setLayerMode('普通'),
      aliasTop: window.__zprism.setLayerMode(' ONTOP '),
      backNormal: window.__zprism.setLayerMode('normal'),
      bad: window.__zprism.setLayerMode('bogus'),
      empty: window.__zprism.setLayerMode(''),
      num: window.__zprism.setLayerMode(1)
    })`)).value;
    ok(
      apiRes.zhTop === 'top' && apiRes.attrAfterTop === null &&
      apiRes.zhNormal === 'normal' && apiRes.aliasTop === 'top' &&
      apiRes.backNormal === 'normal' && apiRes.bad === 'normal' &&
      apiRes.empty === 'normal' && apiRes.num === 'normal',
      'setLayerMode normalizes 置顶/普通/ONTOP aliases and ignores invalid values',
      apiRes,
    );
  }

  // 7. ZH localization of the LAYER row in the settings card
  {
    await ev('window.__zprism.setLang("zh")');
    await ev('window.__zprism.settings.refresh()'); // tick sync would also rebuild (≤1s)
    const zh = (await ev(`(function(){
      var c = document.getElementById('zp-sc-layer');
      return {
        topText: c && c.querySelector('button[data-v="top"]') && c.querySelector('button[data-v="top"]').textContent,
        normText: c && c.querySelector('button[data-v="normal"]') && c.querySelector('button[data-v="normal"]').textContent,
        hasLab: document.getElementById('zprism-settings-card').textContent.includes('层级'),
        descHasHostWord: document.getElementById('zprism-settings-card').textContent.includes('宿主')
      };
    })()`)).value;
    ok(
      zh.topText === '置顶' && zh.normText === '普通' && zh.hasLab && zh.descHasHostWord,
      'ZH mode rebuilds the card and localizes the LAYER row (层级: 置顶|普通 + 描述)',
      zh,
    );
    await ev('window.__zprism.setLang("en")');
    await ev('window.__zprism.settings.refresh()');
  }

  // 8. Persistence across reload (localStorage -> fresh boot)
  {
    await ev('window.__zpReloadGate = (Date.now() + Math.random()).toString(); null');
    await c.send('Page.reload');
    ok(await waitFor(async () => ((await ev('!window.__zpReloadGate && document.readyState !== "loading" && Boolean(document.body)')).value === true), 10_000, 60), 'reload landed on a fresh document before boot re-injection');
    await ev(BOOT_SRC);
    await ev(`window.__zprism.setContext(${JSON.stringify(CTX)})`);
    const s = (await ev(SNAP)).value;
    ok(
      s.api === 'normal' && s.attr === 'normal' && s.ls === 'normal' &&
      s.hud === 42 && s.vial === 41 && s.trig === 40,
      'normal preference persists across reload and re-demotes the ambient trio',
      s,
    );
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev(fireSetting('zp-sc-layer', 'top'));
    const cur = (await ev(`document.getElementById('zp-sc-layer').getAttribute('data-value')`)).value;
    ok(cur === 'top', 'card layer toggle reflects the persisted switch to top', cur);
    await ev(SETTINGS_FIXTURE_OFF);
  }

  // 9. Boot-time top restore: switching back to top survives a fresh mount too
  {
    await ev('document.getElementById("zp-layer-top").click()');
    await ev(`(function(){
      try { if (typeof window.__zpCleanup === 'function') window.__zpCleanup(); } catch (e) {}
      try { delete window.__zpCleanup; } catch (e) { window.__zpCleanup = undefined; }
      try { delete window.__zprism; } catch (e) { window.__zprism = undefined; }
      ['zprism-theme-style','zprism-hud-style','zprism-hud','zprism-vial-style','zprism-vial',
       'zprism-vial-pop','zprism-vial-dock','zprism-wb-style','zprism-wb-trigger','zprism-wb-outline','zprism-peak-style'].forEach(function(id){
        var el = document.getElementById(id); if (el) el.remove();
      });
      document.querySelectorAll('#zprism-omni-style,#zprism-thought-style,[data-zprism-owned],[data-zprism-peak]').forEach(function(el){ el.remove(); });
      document.documentElement.removeAttribute('data-zp-layer');
      return 'unmounted';
    })()`);
    await ev(BOOT_SRC);
    await ev(`window.__zprism.setContext(${JSON.stringify(CTX)})`);
    const s = (await ev(SNAP)).value;
    ok(
      s.api === 'top' && s.attr === null && s.ls === 'top' &&
      s.hud === 2147483647 && s.vial === 2147483646 && s.trig === 2147483645,
      'switching back to top persists (LS="top") and a fresh mount restores the int32 tier',
      s,
    );
  }

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  await sleep(150);
  rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
