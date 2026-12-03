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

  // 3. Panel row: EN labels, top active; click 普通 → attr + LS + demote trio
  {
    await ev('document.getElementById("zp-gear").click()');
    const row = (await ev(`(function(){
      var p = document.getElementById('zp-panel');
      return {
        open: p.style.display,
        lab: p.querySelector('.zp-scope[title]') && Array.from(p.querySelectorAll('.zp-scope')).map(function(s){return s.textContent;}).join('|'),
        topCur: document.getElementById('zp-layer-top')?.classList.contains('cur'),
        normCur: document.getElementById('zp-layer-normal')?.classList.contains('cur'),
        topText: document.getElementById('zp-layer-top')?.textContent,
        normText: document.getElementById('zp-layer-normal')?.textContent
      };
    })()`)).value;
    ok(
      row.open === 'grid' && row.lab.includes('layer') && row.topCur && !row.normCur &&
      row.topText === 'top' && row.normText === 'normal',
      'settings panel renders the LAYER row (layer: top|normal) with top active',
      row,
    );

    await ev('document.getElementById("zp-layer-normal").click()');
    const s = (await ev(SNAP)).value;
    ok(
      s.attr === 'normal' && s.api === 'normal' && s.ls === 'normal' &&
      s.hud === 42 && s.vial === 41 && s.trig === 40,
      'normal mode: root attr set, LS kept, ambient trio demoted to 42/41/40 (order HUD>vial>trigger)',
      s,
    );
    const cur = (await ev(`({
      topCur: document.getElementById('zp-layer-top')?.classList.contains('cur'),
      normCur: document.getElementById('zp-layer-normal')?.classList.contains('cur')
    })`)).value;
    ok(!cur.topCur && cur.normCur, 'panel pills follow the switch (normal .cur, top cleared)', cur);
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

    // floating settings panel opened from popover ⚙ sits above both overlay & popover while HUD stays demoted at 42
    await ev('document.getElementById("zp-vc-gear").click()');
    const floatHit = (await ev(`(function(){
      var hud = document.getElementById('zprism-hud');
      var panel = document.getElementById('zp-panel');
      var hr = hud.getBoundingClientRect();
      var pr = panel.getBoundingClientRect();
      var hudEl = document.elementFromPoint(hr.left + hr.width / 2, hr.top + hr.height / 2);
      var panelEl = document.elementFromPoint(pr.left + pr.width / 2, pr.top + pr.height / 2);
      return {
        hudZ: Number(getComputedStyle(hud).zIndex),
        panelZ: Number(getComputedStyle(panel).zIndex),
        hudCovered: !!(hudEl && !hudEl.closest('#zprism-hud')),
        panelHit: !!(panelEl && panel.contains(panelEl))
      };
    })()`)).value;
    ok(
      floatHit.hudZ === 42 && floatHit.hudCovered &&
      floatHit.panelZ === 2147483647 && floatHit.panelHit,
      'normal mode: floating popover settings panel paints above host overlay & popover while HUD stays demoted at 42',
      floatHit,
    );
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

  // 7. ZH localization of the LAYER row
  {
    await ev('window.__zprism.setLang("zh")');
    const zh = (await ev(`(function(){
      var p = document.getElementById('zp-panel');
      if (p.style.display === 'none') document.getElementById('zp-gear').click();
      return {
        topText: document.getElementById('zp-layer-top')?.textContent,
        normText: document.getElementById('zp-layer-normal')?.textContent,
        hasLab: p.textContent.includes('层级'),
        topTitle: document.getElementById('zp-layer-normal')?.title
      };
    })()`)).value;
    ok(
      zh.topText === '置顶' && zh.normText === '普通' && zh.hasLab &&
      (zh.topTitle || '').includes('宿主弹窗'),
      'ZH mode localizes the LAYER row (层级: 置顶|普通 + tooltips)',
      zh,
    );
    await ev('window.__zprism.setLang("en")');
  }

  // 8. Persistence across reload (localStorage -> fresh boot)
  {
    await c.send('Page.reload');
    await sleep(400);
    await ev(BOOT_SRC);
    await ev(`window.__zprism.setContext(${JSON.stringify(CTX)})`);
    const s = (await ev(SNAP)).value;
    ok(
      s.api === 'normal' && s.attr === 'normal' && s.ls === 'normal' &&
      s.hud === 42 && s.vial === 41 && s.trig === 40,
      'normal preference persists across reload and re-demotes the ambient trio',
      s,
    );
    await ev('document.getElementById("zp-gear").click()');
    const cur = (await ev(`document.getElementById('zp-layer-normal').classList.contains('cur')`)).value;
    ok(cur === true, 'panel pills reflect the persisted mode after a fresh boot', cur);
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
