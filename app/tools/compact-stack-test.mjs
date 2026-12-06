#!/usr/bin/env node
// compact-stack-test.mjs — offline Headless Chrome verification for the
// summon-layer paint-order contract (v0.21.3).
//
// Why this suite exists: the v0.21.2 stacking scheme mounts BOTH compaction
// floaters (#zprism-compact-card panel / 08i, #zprism-compact-submit confirm
// card / 08j) as <html> children with the SAME max z-index (2147483647), so
// the visible stacking is pure DOM sibling order and the contract is "last
// opened wins". The bug: opening an ALREADY-BUILT panel does not reorder it,
// so a confirm card built afterwards stays painted on top and hides the panel
// the user just asked for ("查看压缩面板" appeared covered).
//
// Assertions (both orders are exercised — the contract must be symmetric):
//   A. panel first, confirm card second  → confirm card paints above panel
//   B. click "查看压缩面板" (panel already built) → panel is raised on top
//   C. confirm card re-opened afterwards         → confirm card on top again
//   D. hit-test: an overlap point resolves into the expected card, not just
//      a DOM-order claim (real DOM existence/hit assertion, per the payload
//      red line about never trusting "no exception thrown")
//   E. same z-index is asserted so the DOM-order contract is meaningful
//   F. UNMOUNT_SNIPPET leaves zero floaters behind
// Usage: node app/tools/compact-stack-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, rmRf } from './find-chrome.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const DAEMON_SRC = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
const UNMOUNT_MATCH = DAEMON_SRC.match(/const UNMOUNT_SNIPPET =\s*([\s\S]*?);\nconst PORT_FILE/);
if (!UNMOUNT_MATCH) throw new Error('failed to extract UNMOUNT_SNIPPET from daemon.mjs');
const UNMOUNT_SNIPPET = Function(`return (${UNMOUNT_MATCH[1]});`)();

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 10_000, stepMs = 80) {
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

console.log('Compaction floaters paint order (headless Chrome):');

const SID = 'sess_cmpstack-1111-2222-333344445555';
const profile = mkdtempSync(join(tmpdir(), 'zprism-cmpstack-chrome-'));
let portHttp = 0;
const srv = createServer((req, res) => {
  const html = `<!doctype html><html class="dark">
<head><meta charset="utf-8"><style>
:root{--color-foreground:#e5e5e5;--color-popover:#161616;--color-sidebar:#0a0a0a;--color-brand:#2dd4bf;--color-warning:#f59e0b;--color-destructive:#ef4444;--color-error:#ef4444;--color-success:#22c55e}
body{margin:0;height:100vh;background:#0f0f10}
</style></head>
<body>
<div id="root"></div>
<div data-workspace-shell="true">
  <section data-workspace-conversation-frame="true">
    <div data-testid="v4-session-pane-workspace-main" data-session-id="${SID}" data-session-lifecycle="ready">
      <div data-testid="v4-timeline"></div>
      <div data-testid="v4-composer" style="position:fixed;left:40px;right:40px;bottom:20px;height:60px"></div>
    </div>
  </section>
  <button data-testid="chat-context-usage-trigger" aria-label="上下文 138641 / 总量 256000" style="position:fixed;left:24px;top:24px">ctx</button>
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

/* badge click: the badge is mounted inside the vial pop title row; a real
 * pointerdown+pointerup+click sequence matches the live host path */
const CLICK_BADGE = `(function(){
  var b = document.querySelector('#zprism-vial-pop [data-zp-cmp-badge]');
  if (!b) return 'no-badge';
  ['pointerdown','pointerup','click'].forEach(function(t){
    b.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
  });
  return 'clicked';
})()`;

/* open the vial popover through the API (deterministic vs dock geometry) */
const OPEN_POP = `(function(){
  var a = window.__zprism;
  if (!a || !a.vial) return 'no-api';
  return a.vial.open() ? 'open' : 'failed';
})()`;

/* stacking probe: DOM sibling order among <html> children + computed
 * z-index + a real hit-test on the overlap of both floaters */
const STACK_PROBE = `(function(){
  function idx(el){
    if (!el) return -1;
    return Array.prototype.indexOf.call(document.documentElement.children, el);
  }
  var card = document.getElementById('zprism-compact-submit');
  var panel = document.getElementById('zprism-compact-card');
  var cardOpen = !!(card && card.classList.contains('open'));
  var panelOpen = !!(panel && panel.classList.contains('open'));
  var out = {
    cardOpen: cardOpen,
    panelOpen: panelOpen,
    cardIdx: cardOpen ? idx(card) : -1,
    panelIdx: panelOpen ? idx(panel) : -1,
    cardZ: card ? getComputedStyle(card).zIndex : '',
    panelZ: panel ? getComputedStyle(panel).zIndex : '',
  };
  /* DOM order says which one paints on top (same z-index, no stacking ctx) */
  out.panelAboveCard = out.panelOpen && out.cardOpen && out.panelIdx > out.cardIdx;
  out.cardAbovePanel = out.panelOpen && out.cardOpen && out.cardIdx > out.panelIdx;
  /* hit-test on a point inside BOTH rects: proves paint order, not just order
   * of childNodes (a stacking context or a transform could still lie) */
  if (out.panelOpen && out.cardOpen) {
    var rp = panel.getBoundingClientRect(), rc = card.getBoundingClientRect();
    var x0 = Math.max(rp.left, rc.left), x1 = Math.min(rp.right, rc.right);
    var y0 = Math.max(rp.top, rc.top), y1 = Math.min(rp.bottom, rc.bottom);
    out.overlap = { x: x1 - x0, y: y1 - y0 };
    if (x1 > x0 + 2 && y1 > y0 + 2) {
      var hit = document.elementFromPoint((x0 + x1) / 2, (y0 + y1) / 2);
      out.hitInPanel = !!(hit && panel.contains(hit));
      out.hitInCard = !!(hit && card.contains(hit));
    }
  }
  return out;
})()`;

let cdp = null;
try {
  let portCdp = 0;
  const ready = await waitFor(() => {
    const m = devToolsPortMatch(profile, stderr);
    if (m) { portCdp = Number(m[1]); return true; }
    return false;
  }, 15_000, 100);
  ok(ready && portCdp > 0, 'headless Chrome DevTools port discovered');

  let page = null;
  await waitFor(async () => {
    try {
      const list = await listTargets(portCdp);
      page = list.find((t) => t.type === 'page' && t.url.includes(`127.0.0.1:${portHttp}`));
      return Boolean(page);
    } catch { return false; }
  }, 10_000, 100);
  ok(Boolean(page), 'page target attached');

  cdp = new CdpClient(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  const ev = async (expr) => {
    const r = await cdp.evalJson(expr);
    if (r?.error) throw new Error(`eval error: ${r.error}`);
    return r?.value;
  };
  const evObj = async (expr) => JSON.parse(await ev(`JSON.stringify(${expr})`));
  const probe = () => evObj(STACK_PROBE);

  /* desktop-ish viewport: the stacking placement clamps against innerHeight,
   * and headless defaults (800x600) would compress both floaters */
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

  await waitFor(() => ev(`location.href.includes('127.0.0.1') && !!document.querySelector('[data-testid="v4-composer"]')`), 10_000, 80);
  await ev(BOOT_SRC);
  const booted = await waitFor(() => ev('Boolean(window.__zprism && window.__zprism.setData)'), 10_000, 80);
  ok(booted, 'boot.js mounted cleanly');

  await ev(`window.__zprism.setLang('zh')`);
  await ev(`window.__zprism.setContext({ sessionId: '${SID}', tokens: 138641, capacity: 256000, empty: false })`);
  const popOpened = await ev(OPEN_POP);
  const popReady = await waitFor(() => ev(`document.getElementById('zprism-vial-pop')?.style.display === 'block'`), 5_000, 50);
  ok(popReady, 'vial popover opens', popOpened);

  /* ---------- A. panel first (busy badge → panel), card second ---------- */
  {
    /* busy state routes the badge click to the info panel (cmpPanelToggle).
     * The compaction fixture must carry the focused session id: setCompaction
     * is session-guarded (zpSessionFresh) and a mismatched/'' id is dropped. */
    await ev(`window.__zprism.setCompaction({ sessionId: '${SID}', threshold: null, events: [{ at: ${Date.now()}, status: 'running', running: true, trigger: 'manual' }] })`);
    await sleep(220);
    const clicked = await ev(CLICK_BADGE);
    await sleep(260);
    const st = await probe();
    ok(clicked === 'clicked' && st.panelOpen && !st.cardOpen, 'busy badge click opens the compaction panel', { clicked, st });
    ok(st.panelZ === st.cardZ || st.cardOpen === false, 'panel and confirm card share one z-index tier (DOM order decides paint order)', st);
  }

  /* clear the busy fixture so the badge returns to idle (→ confirm card) */
  await ev(`window.__zprism.setCompaction({ sessionId: '${SID}', threshold: null, events: [] })`);
  await sleep(200);
  {
    const clicked = await ev(CLICK_BADGE);
    await sleep(260);
    const st = await probe();
    ok(clicked === 'clicked' && st.cardOpen && st.panelOpen, 'idle badge click opens the confirm card WITH the panel still open (coexistence)', { clicked, st });
    ok(st.cardIdx > st.panelIdx && st.cardAbovePanel, 'card opened last paints above the earlier panel (last-opened-wins)', st);
    ok(st.cardZ === st.panelZ, 'both floaters computed at the same max z-index', st);
  }

  /* ---------- B. 「查看压缩面板」 must RAISE the already-built panel ------ */
  {
    await ev(`(function(){
      var l = document.querySelector('#zprism-compact-submit [data-zp-cs-link]');
      if (!l) return 'no-link';
      l.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return 'link';
    })()`);
    await sleep(260);
    const st = await probe();
    ok(st.cardOpen && st.panelOpen, 'panel link keeps the confirm card open underneath (v0.21.2 coexistence)', st);
    ok(st.panelIdx > st.cardIdx && st.panelAboveCard,
      're-opened (already-built) panel is raised on top of the confirm card', st);
    ok(st.hitInPanel === true && st.hitInCard !== true,
      'hit-test: the overlap point resolves into the panel, not the confirm card', st);
    /* the panel must be genuinely interactive on top, not merely ordered */
    const ctaHit = await ev(`(function(){
      var panel = document.getElementById('zprism-compact-card');
      var cta = panel && panel.querySelector('[data-zp-cs-cta]');
      if (!cta) return { ok: false, why: 'no-cta' };
      var r = cta.getBoundingClientRect();
      var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { ok: !!(hit && cta.contains(hit)), why: String(hit && hit.className || hit && hit.tagName) };
    })()`);
    ok(ctaHit && ctaHit.ok, 'panel CTA is the topmost element at its own centre (panel fully uncovered)', ctaHit);
  }

  /* ---------- C. card re-opened afterwards → card on top again ---------- */
  {
    /* the confirm card is still open; toggling it re-opens → must raise */
    await ev(CLICK_BADGE);   // idle → toggle closes it
    await sleep(200);
    const closed = await probe();
    ok(closed.cardOpen === false && closed.panelOpen === true, 'badge click toggles only the confirm card (panel untouched)', closed);
    await ev(CLICK_BADGE);   // reopen → raise above the panel
    await sleep(260);
    const st = await probe();
    ok(st.cardOpen && st.panelIdx > -1 && st.cardIdx > st.panelIdx,
      'confirm card re-opened later is raised above the panel (symmetric contract)', st);
  }

  /* ---------- D. a real outside pointerdown closes both floaters -------- */
  {
    await ev(`(function(){
      var probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:auto';
      document.documentElement.appendChild(probe);
      probe.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, view: window }));
      probe.remove();
      return 'down';
    })()`);
    await sleep(220);
    const st = await probe();
    ok(st.panelOpen === false && st.cardOpen === false, 'outside pointerdown closes both floaters (red-line: no Escape)', st);
  }

  /* ---------- E. UNMOUNT_SNIPPET leaves zero floaters ------------------- */
  {
    await ev(`window.__zprism.vial.open()`);
    await sleep(200);
    await ev(CLICK_BADGE);
    await sleep(220);
    await ev(UNMOUNT_SNIPPET);
    const remnants = await evObj(`({
      panel: Boolean(document.getElementById('zprism-compact-card')),
      panelStyle: Boolean(document.getElementById('zprism-compact-style')),
      card: Boolean(document.getElementById('zprism-compact-submit')),
      cardStyle: Boolean(document.getElementById('zprism-compact-submit-style')),
      apiGone: !window.__zprism
    })`);
    ok(!remnants.panel && !remnants.panelStyle && !remnants.card && !remnants.cardStyle && remnants.apiGone,
      'UNMOUNT_SNIPPET removes both floaters, their styles and the API', remnants);
  }
} catch (e) {
  ok(false, 'suite crashed', String((e && e.stack) || e));
} finally {
  try { cdp?.close(); } catch {}
  try { chrome.kill('SIGKILL'); } catch {}
  await new Promise((r) => srv.close(() => r()));
  rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
