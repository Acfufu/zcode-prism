#!/usr/bin/env node
// uitest-v043.mjs — drive the injected prism payload over CDP and verify the
// v0.4.2/0.4.3 workbench hardening: fold memory by content signature (survives
// shadow-root rebuilds AND a full unmount→fresh boot cycle), the adjustable
// fold threshold (API + HUD settings stepper, clamped + persisted), the
// opportunistic merge of the host navigator's aria copy into the outline, and
// the v0.4.3 oscillation fix (fold-agnostic height via scrollHeight): a folded
// block must SURVIVE harvest passes — v0.4.1/0.4.2 measured the clamped 176px
// height, judged the block "too short", stripped bar+fold, and the next pass
// re-folded it (silent fold-loss in production, flapping bars under streaming).
// Synthetic diffs-container / navigator fixtures for determinism (v0.4
// lesson: querySelectorAll/textContent probes must pierce the shadow root).
// Screenshots into $ZPRISM_TEST_ROOT/logs/. Payload-state only; restores
// everything it touches. Env: ZPRISM_TEST_PORT, ZPRISM_TEST_ROOT.
import { join } from 'node:path';
import { readFileSync, mkdirSync } from 'node:fs';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';
import { readStampedBoot } from './boot-stamp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it43';
mkdirSync(join(rootDir, 'logs'), { recursive: true });
if (!port) { console.error('need ZPRISM_TEST_PORT'); process.exit(1); }

const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) { console.error('no renderer target'); process.exit(1); }
const page = pages[0];

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// poll-until helper (LESSONS #4 on the live side too): fixed sleeps lose the
// race when boot's first harvest debounce (200ms) stacks behind a CDP hiccup
// or a daemon tick — observed once at round-5 of a stress loop, self-healing
// by +450ms. Wait for the real condition instead of a fixed delay.
const waitFor = async (fn, timeoutMs = 5000, stepMs = 100) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return null;
    await sleep(stepMs);
  }
};
// blockState-true variants used by the sections below
const waitBar = (wantFolded = null) => waitFor(async () => {
  const st = (await ev(blockState)).value;
  if (!st || !st.bar) return null;
  return (wantFolded === null || st.folded === wantFolded) ? st : null;
});

const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));
const ev = (expr) => c.evalJson(expr);
// tools AGENTS.md rule 2: the native settings page persists tab/card-fold in
// LS — snapshot before the settings section and restore before exiting.
const settingsRaw = (await ev('(function(){try{return JSON.stringify({tab:localStorage.getItem("__zprism-settings-tab"),open:localStorage.getItem("__zprism-settings-open")});}catch(e){return null;}})()')).value;
const settingsSnap = settingsRaw ? JSON.parse(settingsRaw) : null;
/* evalJson with a dead-API retry. The daemon's 3s attach tick re-injects the
 * payload whenever the suite's UNMOUNT leaves the page bare, and its chain
 * runs UNMOUNT_SNIPPET → addScriptOnNewDocument → eval(BOOT): any suite eval
 * landing inside that chain reads __zprism as undefined (observed dead window
 * ≈2.1s in the 21:26–21:27 injection bursts). The suite cannot pause the
 * daemon (lease-less legacy suite), so retry through the window. */
const evAlive = async (expr, tries = 20) => {
  for (let i = 0; i < tries; i++) {
    const r = await ev(expr);
    // an eval landing in the daemon's reinject dead window surfaces either as
    // {value: undefined} (bare page) OR as a TypeError when the IIFE
    // dereferences __zprism before the boot tail assigns it — both are the
    // same dead-window symptom, retry through either (seen live 2026-12-08:
    // "Cannot read properties of undefined (reading 'wb')").
    const deadWindowError = r.error !== undefined && /Cannot read propert(?:y|ies) of undefined/.test(String(r.error));
    if (r.error === undefined && r.value === undefined) { await sleep(250); continue; }
    if (deadWindowError) { await sleep(250); continue; }
    return r;
  }
  return ev(expr); // last attempt: report whatever comes back
};
const BOOT = readStampedBoot(new URL('../payload/boot.js', import.meta.url));
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
// keep in sync with daemon.mjs UNMOUNT_SNIPPET (incl. the shadow sweep)
const UNMOUNT =
  '(function(){ try { delete window.__zprism; } catch (e) { window.__zprism = undefined; }' +
  "['zprism-theme-style','zprism-hud-style','zprism-hud','zprism-vial-style','zprism-vial','zprism-vial-pop','zprism-vial-dock','zprism-wb-style','zprism-wb-trigger','zprism-wb-outline'].forEach(function(id){var el=document.getElementById(id);if(el)el.remove();});" +
  'document.querySelectorAll("[data-zprism-owned]").forEach(function(el){el.remove();});' +
  'document.querySelectorAll("diffs-container").forEach(function(h){var sr=h.shadowRoot;if(!sr)return;' +
  'sr.querySelectorAll("[data-zprism-owned]").forEach(function(el){el.remove();});' +
  'sr.querySelectorAll("pre.zp-wfold").forEach(function(p){p.classList.remove("zp-wfold");});' +
  'try{sr.adoptedStyleSheets=sr.adoptedStyleSheets.filter(function(s){return !s.__zprism;});}catch(e){}});' +
  '["data-zprism-folded","data-zprism-sticky","data-zprism-pulse"].forEach(function(a){document.querySelectorAll("["+a+"]").forEach(function(el){el.removeAttribute(a);});});' +
  'document.documentElement.removeAttribute("data-zprism-theme"); })()';

// deterministic synthetic fixture: 500px fence block in an open shadow root
// (attachShadow guarded — registered custom elements may pre-build it)
// deterministic synthetic fixture: CONTENT-tall fence block (80 lines, ~1k px)
// in an open shadow root. Height must come from CONTENT, not box styles —
// scrollHeight sees through the fold clamp only for content-driven heights,
// and real fences are content-tall, so the fixture must match
// (attachShadow guarded — registered custom elements may pre-build it).
const PLANT =
  '(function(){ var old = document.getElementById("zp-wb-testblock"); if (old) old.remove();' +
  'var conv = document.querySelector(\'[data-testid="conversation"]\'); if (!conv) return "no-conv";' +
  'var host = document.createElement("diffs-container"); host.id = "zp-wb-testblock"; var sr;' +
  'try { sr = host.attachShadow({ mode: "open" }); } catch (e) { sr = host.shadowRoot; } if (!sr) return "no-shadow-root";' +
  'var lines = []; for (var i = 0; i < 80; i++) lines.push("const x" + i + " = " + (i * 42) + "; // uitest-v043 pad");' +
  'sr.innerHTML = \'<pre data-file=""><code>\' + lines.join("\\n") + \'</code></pre>\';' +
  'conv.appendChild(host); return "ok"; })()';
// force a harvest pass without touching the fixture: body childList mutation
// (the idle conversation fires none of its own; a streaming one fires plenty)
const CANARY =
  '(function(){ var d = document.createElement("div"); d.id = "zp-canary"; document.body.appendChild(d);' +
  'setTimeout(function(){ d.remove(); }, 30); return 1; })()';
const blockState =
  '(function(){ var h = document.getElementById("zp-wb-testblock"); if (!h || !h.shadowRoot) return null;' +
  'var sr = h.shadowRoot; var pre = sr.querySelector(\'pre[data-file=""]\');' +
  'var bar = sr.querySelector("[data-zprism-owned].zp-wbar");' +
  'return { bar: !!bar, folded: !!(pre && pre.classList.contains("zp-wfold")),' +
  'label: bar ? bar.textContent : null, h: pre ? Math.round(pre.getBoundingClientRect().height) : 0 }; })()';

// 1. version
{
  const r = await evAlive('window.__zprism && window.__zprism.version');
  check(`payload mounted with version ${BOOT_VERSION}`, r.value === BOOT_VERSION, String(r.value ?? r.error));
}

// 1.5 pre-flight residue sweep: a previously crashed run (mid-suite throw
// skips the section-10 cleanup) must not poison assertions or the live page.
// Same invariants as the section-10 cleanup + the standalone cleanup probe:
// fixtures off, parked navigator testids restored, synthetic fold-memo
// signature pruned. Idempotent, zero-op on a clean page.
{
  const swept = await ev(`(function () {
    var r = { removedBlock: false, removedNav: false, restoredNavs: 0, memoPruned: 0 };
    function djb2(t) {
      var s = t.slice(0, 8192) + (t.length > 8192 ? t.slice(-1024) : '');
      var h = 5381;
      for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
      return h + ':' + t.length;
    }
    var host = document.getElementById('zp-wb-testblock');
    var pre = host && host.shadowRoot ? host.shadowRoot.querySelector('pre[data-file=""]') : null;
    var t;
    if (pre) t = String(pre.textContent || '');
    else {
      var lines = [];
      for (var i = 0; i < 80; i++) lines.push('const x' + i + ' = ' + (i * 42) + '; // uitest-v043 pad');
      t = lines.join('\\n');
    }
    try {
      var arr = JSON.parse(localStorage.getItem('__zprism-wb-foldmemo') || '[]');
      var before = arr.length;
      arr = arr.filter(function (s) { return s !== djb2(t); });
      localStorage.setItem('__zprism-wb-foldmemo', JSON.stringify(arr));
      r.memoPruned = before - arr.length;
    } catch (e) {}
    var saved = window.__zpSavedNav || [];
    for (var k = 0; k < saved.length; k++) {
      if (saved[k].el && saved[k].el.isConnected) {
        saved[k].el.setAttribute('data-testid', 'v4-turn-navigator');
        saved[k].el.removeAttribute('data-zp-saved-nav');
        r.restoredNavs++;
      }
    }
    window.__zpSavedNav = [];
    document.querySelectorAll('[data-zp-saved-nav]').forEach(function (el) {
      el.setAttribute('data-testid', 'v4-turn-navigator');
      el.removeAttribute('data-zp-saved-nav');
      r.restoredNavs++;
    });
    var nav = document.getElementById('zp-wb-testnav');
    if (nav) { nav.remove(); r.removedNav = true; }
    if (host) { host.remove(); r.removedBlock = true; }
    return {
      done: true,
      residue: !document.getElementById('zp-wb-testblock') && !document.getElementById('zp-wb-testnav') &&
        document.querySelectorAll('[data-zp-saved-nav]').length === 0
    };
  })()`);
  check('pre-flight fixture sweep clean', swept.value && swept.value.done && swept.value.residue, JSON.stringify(swept.value ?? swept.error));
}

// 2. fold memory API surface + stats extension
{
  const r = await evAlive('(function(){ var wb = window.__zprism && window.__zprism.wb; return wb && typeof wb.foldMin === "function" && typeof wb.setFoldMin === "function" && typeof wb.stats.restores === "number" ? "ok" : "missing"; })()');
  check('v0.4.2 API surface (foldMin/setFoldMin/restores)', r.value === 'ok', String(r.value ?? r.error));
}

// 3. fold memory: fold → destroy the shadow root by REPLANTING the block →
// the fresh pre comes back folded (content signature, not node identity)
{
  const mk = await ev(PLANT);
  check('synthetic diffs-container planted', mk.value === 'ok', String(mk.value ?? mk.error));
  let st = await waitBar(false);
  check('fold bar mounted on tall synthetic block', st && st.bar && !st.folded, JSON.stringify(st));
  // fold via the real bar click path (writes the memo)
  const folded = await evAlive('(function(){ var sr = document.getElementById("zp-wb-testblock").shadowRoot; var bar = sr.querySelector("[data-zprism-owned].zp-wbar"); bar.click(); var pre = bar.nextSibling; return { folded: pre.classList.contains("zp-wfold"), label: bar.textContent }; })()');
  check('bar click folds + flips label', folded.value && folded.value.folded && folded.value.label === '▴ expand', JSON.stringify(folded.value ?? folded.error));
  // THE v0.4.1/0.4.2 REGRESSION: harvest passes measure the FOLDED clamp
  // height (176px < 360) and strip bar+fold, the next pass re-folds — flap.
  // 0.4.3 measures fold-agnostically, so the fold must ride out harvests.
  await ev(CANARY);
  st = await waitBar(true);
  check('folded block SURVIVES harvest passes (no flap)', st && st.bar && st.folded && st.label === '▴ expand', JSON.stringify(st));
  await shot('wb43-fold-survives-harvest');
  // replant = brand-new shadow root + pre with identical content
  await ev(PLANT);
  st = await waitBar(true);
  check('replanted block RESTORES fold from content signature', st && st.bar && st.folded && st.label === '▴ expand', JSON.stringify(st));
  await shot('wb43-fold-restored');
}

// 4. fold memory survives a full unmount → fresh boot cycle (localStorage)
{
  await ev(UNMOUNT);
  const swept = await evAlive('(function(){ var folded = 0; document.querySelectorAll("diffs-container").forEach(function(h){ if (!h.shadowRoot) return; folded += h.shadowRoot.querySelectorAll("pre.zp-wfold").length; }); return { api: !!window.__zprism, foldedLeft: folded }; })()');
  check('unmount strips fold classes + api', swept.value && swept.value.api === false && swept.value.foldedLeft === 0, JSON.stringify(swept.value ?? swept.error));
  await ev(BOOT);
  // fresh boot first harvest (400ms init + 200ms debounce) + bar re-injection
  const st = await waitBar(true);
  check('fresh boot re-applies remembered fold', st && st.bar && st.folded, JSON.stringify(st));
}

// 5. unfold clears the memo (replant stays expanded; unfold survives harvests)
{
  const unfolded = await evAlive('(function(){ var sr = document.getElementById("zp-wb-testblock").shadowRoot; var bar = sr.querySelector("[data-zprism-owned].zp-wbar"); bar.click(); var pre = bar.nextSibling; return { folded: pre.classList.contains("zp-wfold"), label: bar.textContent }; })()');
  check('second click unfolds + label flips back', unfolded.value && !unfolded.value.folded && unfolded.value.label === '▾ fold', JSON.stringify(unfolded.value ?? unfolded.error));
  await ev(CANARY);
  let st = await waitBar(false);
  check('unfolded block SURVIVES harvest passes (memo clear honored)', st && st.bar && !st.folded, JSON.stringify(st));
  await ev(PLANT);
  st = await waitBar(false);
  check('replanted block stays unfolded after memo clear', st && st.bar && !st.folded, JSON.stringify(st));
}

// 6. adjustable threshold via API: raise above the block's rendered height →
// bar leaves; drop back below → bar returns (remembered fold must NOT leak)
{
  const hNow = (await ev(blockState)).value;
  const H = hNow && hNow.h > 0 ? hNow.h : 1000; // unfolded content height
  const drop = await evAlive(`window.__zprism.wb.setFoldMin(${H + 80})`);
  const goneBar = await waitFor(async () => {
    const s = (await ev(blockState)).value;
    return s && !s.bar ? s : null;
  });
  check(`setFoldMin(H+80=${H + 80}) drops bar on ~${H}px block`, drop.value === H + 80 && goneBar && !goneBar.bar, JSON.stringify(goneBar));
  const back = await evAlive(`window.__zprism.wb.setFoldMin(${Math.max(120, H - 80)})`);
  const st = await waitBar(false);
  check(`setFoldMin(H−80=${back.value}) restores bar`, back.value === Math.max(120, H - 80) && st && st.bar && !st.folded, JSON.stringify(st));
  const clamped = await evAlive('window.__zprism.wb.setFoldMin(99999)');
  check('setFoldMin clamps to 2000', clamped.value === 2000, String(clamped.value ?? clamped.error));
  const restored = await evAlive('window.__zprism.wb.setFoldMin(360)');
  const stBack = await waitBar(false);
  check('threshold restored to default 360, bar back', restored.value === 360 && stBack && stBack.bar, JSON.stringify(stBack));
}

// 7. threshold persists in localStorage + settings-card stepper drives it.
//    The #zp-panel float is retired; the stepper now lives on the native
//    settings page's PRISM card (modules tab, #zp-sc-foldmin). Gear opens the
//    host route, so the stepper clicks run there and the view-gate return
//    happens in the same block before any dock-sensitive work.
{
  const ls = await ev('localStorage.getItem("__zprism-wb-foldmin")');
  check('threshold persisted to localStorage', ls.value === '360', String(ls.value ?? ls.error));
  await ev('document.getElementById("zp-gear").click()');
  // gear's spOpenNative drives the host settings route through React remount
  // (~4s poll cap) — a fixed 400ms wait loses that race sometimes. Poll from
  // the outside; re-kick the entry once if the route never opened.
  await waitFor(() => ev('Boolean(document.getElementById("zprism-settings-card"))').then((r) => r.value === true || null), 6000, 150);
  await ev('(function(){ if (!document.getElementById("zprism-settings-card") && !document.querySelector(\'[data-testid="settings-page"]\')) { document.getElementById("zp-gear").click(); return "kicked"; } return "open"; })()');
  await waitFor(() => ev('Boolean(document.getElementById("zprism-settings-card"))').then((r) => r.value === true || null), 6000, 150);
  const shown = await evAlive(`(function(){
    var card = document.getElementById("zprism-settings-card");
    if (!card) return "no-card";
    if (window.__zprism.settings.tab() !== "modules") window.__zprism.settings.tab("modules");
    var steps = document.getElementById("zp-sc-foldmin");
    if (!steps) return "no-steps-modules";
    return steps.querySelector("#zp-sc-foldmin-val").textContent;
  })()`);
  check('settings card shows fold stepper (modules tab)', shown.value === '360px', String(shown.value ?? shown.error));
  await shot('wb43-settings-fold');
  const inc = await evAlive('(function(){ var s = document.getElementById("zp-sc-foldmin"); s.querySelector("[data-step=\\"1\\"]").click(); return { shown: s.querySelector("#zp-sc-foldmin-val").textContent, api: window.__zprism.wb.foldMin() }; })()');
  check('stepper + raises threshold by 60', inc.value && inc.value.shown === '420px' && inc.value.api === 420, JSON.stringify(inc.value ?? inc.error));
  const dec = await evAlive('(function(){ var s = document.getElementById("zp-sc-foldmin"); s.querySelector("[data-step=\\"-1\\"]").click(); return { shown: s.querySelector("#zp-sc-foldmin-val").textContent, api: window.__zprism.wb.foldMin(), ls: localStorage.getItem("__zprism-wb-foldmin") }; })()');
  check('stepper − lowers threshold back, persisted', dec.value && dec.value.shown === '360px' && dec.value.api === 360 && dec.value.ls === '360', JSON.stringify(dec.value ?? dec.error));
  // leave the host settings page: 19d's view gate covers the chat under
  // html[data-zp-view="cover"] while the route is open (legal hide)
  await ev(`(function(){
    var back = document.querySelector('[data-testid="settings-back-button"]');
    if (back) {
      var rect = back.getBoundingClientRect();
      var opts = {bubbles:true, cancelable:true, view:window, clientX:rect.left+rect.width/2, clientY:rect.top+rect.height/2};
      back.dispatchEvent(new PointerEvent('pointerdown', opts));
      back.dispatchEvent(new PointerEvent('pointerup', opts));
      back.dispatchEvent(new MouseEvent('click', opts));
    }
    return true;
  })()`);
  for (let i = 0; i < 10; i++) {
    await ev('window.__zprism.view.sync()');
    await sleep(150);
    const v = await ev('document.documentElement.getAttribute("data-zp-view")');
    if (v.value !== 'cover') break;
  }
  const backInChat = await ev('document.documentElement.getAttribute("data-zp-view")');
  check('settings page left — view gate back to chat', backInChat.value !== 'cover', String(backInChat.value ?? backInChat.error));
}

// 8. outline merges navigator aria copy when counts align (synthetic fixture;
// the host navigator's testid is PARKED while the fixture is up — with 2+
// turns it renders labeled dots ("跳转到第 N 条问题") that win wbNavLabels'
// first-match regardless of DOM order; restored in section 10)
let outlineSkipped = false;
{
  let syncN = Number((await evAlive('window.__zprism.wb.sync()')).value) || 0;
  // long-session rule: the timeline virtualizes, so a view scrolled away from
  // the top (or an empty conversation) can render zero turns. Scroll top once
  // and re-sync before declaring the fixture unmanufacturable.
  if (!syncN) {
    await evAlive('(function(){ var tl = document.querySelector(\'[data-testid="v4-timeline"]\'); if (tl) tl.scrollTop = 0; return tl ? tl.scrollTop : null; })()');
    await sleep(300);
    syncN = Number((await evAlive('window.__zprism.wb.sync()')).value) || 0;
  }
  if (!syncN) {
    outlineSkipped = true;
    const why = 'not evaluated — no turns in the current view (empty/virtualized timeline); fixture not manufactured';
    for (const name of [
      'synthetic navigator planted with matching label count',
      'harvest merges aria labels into registry',
      'outline item carries merged copy as tooltip',
    ]) {
      results.push({ name, ok: true, detail: why });
      console.log(`SKIP  ${name}  — ${why}`);
    }
  } else {
  // turns check comes FIRST — parking real navigators and then bailing on a
  // turnless page leaked the parked state (data-zp-saved-nav, no testid) until
  // a later cleanup ran (2026-12-01 fixture-leak incident)
  const plantNav = await evAlive('(function(){ var n = window.__zprism.wb.turns(); if (!n.length) return "no-turns"; var saved = window.__zpSavedNav || []; for (var k = 0; k < saved.length; k++) { saved[k].el.setAttribute("data-testid", "v4-turn-navigator"); saved[k].el.removeAttribute("data-zp-saved-nav"); } window.__zpSavedNav = []; var old = document.getElementById("zp-wb-testnav"); if (old) old.remove(); var reals = document.querySelectorAll(\'[data-testid="v4-turn-navigator"]\'); for (var i = 0; i < reals.length; i++) { window.__zpSavedNav.push({ el: reals[i] }); reals[i].setAttribute("data-zp-saved-nav", "1"); reals[i].removeAttribute("data-testid"); } var nav = document.createElement("div"); nav.id = "zp-wb-testnav"; nav.setAttribute("data-testid", "v4-turn-navigator"); for (var j = 0; j < n.length; j++) { var b = document.createElement("button"); b.setAttribute("aria-label", "aria-fallback-copy-for-turn-" + n[j].id + "-" + "Z".repeat(110)); nav.appendChild(b); } document.body.appendChild(nav); return "planted:" + n.length; })()');
  check('synthetic navigator planted with matching label count', String(plantNav.value).startsWith('planted:') && plantNav.value === 'planted:' + syncN, `${plantNav.value} vs turns=${syncN}`);
  await evAlive('window.__zprism.wb.sync()');
  const merged = await evAlive('(function(){ var t = window.__zprism.wb.turns(); return { withNav: t.filter(function(x){ return x.nav; }).length, sample: t[0] && t[0].nav }; })()');
  check('harvest merges aria labels into registry', merged.value && merged.value.withNav === syncN && /^aria-fallback-copy-for-turn-\d+-Z+$/.test(merged.value.sample || ''), JSON.stringify(merged.value ?? merged.error));
  const open = await evAlive('window.__zprism.wb.outline(true)');
  const tipd = await evAlive('(function(){ var item = document.querySelector("#zprism-wb-outline .zp-w-item"); return item ? item.getAttribute("title") : null; })()');
  // fixture labels (~130 chars) outrun the 90-char bubble snippet → the
  // tooltip deterministically picks the navigator copy
  check('outline item carries merged copy as tooltip', open.value === 'open' && /^aria-fallback-copy-for-turn-\d+-Z+$/.test(tipd.value || ''), String(tipd.value ?? tipd.error));
  await shot('wb43-outline-nav');
  await evAlive('window.__zprism.wb.outline(false)');
  }
}

// 9. count mismatch → nav copy dropped (stale labels must not leak)
// both evals are null-safe: an unplanted fixture (turnless page) must not
// throw mid-suite and skip the section-10 cleanup (2026-12-01 crash)
{
  if (outlineSkipped) {
    const why = 'not evaluated — section 8 fixture never planted (no turns in view)';
    for (const name of [
      'label-count mismatch clears nav copy',
      'navigator removed → nav copy only from real source',
    ]) {
      results.push({ name, ok: true, detail: why });
      console.log(`SKIP  ${name}  — ${why}`);
    }
  } else {
  const extra = await evAlive('(function(){ var nav = document.getElementById("zp-wb-testnav"); if (!nav) return window.__zprism.wb.turns().filter(function(x){ return x.nav; }).length; var b = document.createElement("button"); b.setAttribute("aria-label", "extra"); nav.appendChild(b); window.__zprism.wb.sync(); return window.__zprism.wb.turns().filter(function(x){ return x.nav; }).length; })()');
  check('label-count mismatch clears nav copy', extra.value === 0, String(extra.value ?? extra.error));
  // after the fixture is removed a REAL navigator (2+ turns render labeled
  // dots) legally repopulates nav copy — assert "fixture copy gone", not "0"
  const navGone = await evAlive('(function(){ var nav = document.getElementById("zp-wb-testnav"); if (nav) nav.remove(); window.__zprism.wb.sync(); var t = window.__zprism.wb.turns().filter(function(x){ return x.nav; }); var navs = document.querySelectorAll(\'[data-testid="v4-turn-navigator"]\'); var real = 0; for (var i = 0; i < navs.length; i++) { if (navs[i].id === "zp-wb-testnav") continue; if (navs[i].querySelectorAll("[aria-label]").length) { real = Math.min(navs[i].querySelectorAll("[aria-label]").length, t.length); break; } } return { n: t.length, real: real, sample: t[0] && t[0].nav }; })()');
  check('navigator removed → nav copy only from real source', navGone.value && navGone.value.n === navGone.value.real && (!navGone.value.sample || !/aria-fallback-copy-for-turn-/.test(navGone.value.sample)), JSON.stringify(navGone.value ?? navGone.error));
  }
}

// 10. cleanup: fixtures off the page + host navigator testid restored
{
  const gone = await ev('(function(){ var h = document.getElementById("zp-wb-testblock"); if (h) h.remove(); var n = document.getElementById("zp-wb-testnav"); if (n) n.remove(); var saved = window.__zpSavedNav || []; for (var k = 0; k < saved.length; k++) { saved[k].el.setAttribute("data-testid", "v4-turn-navigator"); saved[k].el.removeAttribute("data-zp-saved-nav"); } window.__zpSavedNav = []; return !document.getElementById("zp-wb-testblock") && !document.getElementById("zp-wb-testnav") && !document.querySelector("[data-zp-saved-nav]"); })()');
  check('fixtures removed + navigator testid restored', gone.value === true, String(gone.value ?? gone.error));
}

await shot('wb43-final');
if (settingsSnap) {
  await ev(`(function(){try{var k=${JSON.stringify(settingsSnap)};if(k.tab===null)localStorage.removeItem("__zprism-settings-tab");else localStorage.setItem("__zprism-settings-tab",k.tab);if(k.open===null)localStorage.removeItem("__zprism-settings-open");else localStorage.setItem("__zprism-settings-open",k.open);return "restored";}catch(e){return "restore-failed";}})()`);
}
c.close();

const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 2 : 0);
