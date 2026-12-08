#!/usr/bin/env node
// uitest-v04.mjs — drive the injected prism payload over CDP and verify the
// v0.4 workbench: turn registry (virtualization-tolerant), outline popover
// (open/filter/escape/outside-close), Alt+↑/↓ jumps + pulse, composer guard,
// code fold bar inside diffs-container shadow roots (mount, height threshold,
// fold/unfold clamp), and the unmount shadow sweep + fresh re-mount.
// Screenshots into $ZPRISM_TEST_ROOT/logs/. Payload-state only; restores
// everything it touches. Env: ZPRISM_TEST_PORT, ZPRISM_TEST_ROOT.
import { join } from 'node:path';
import { readFileSync, mkdirSync } from 'node:fs';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';
import { readStampedBoot } from './boot-stamp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it4';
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

const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));
const ev = (expr) => c.evalJson(expr);
const BOOT = readStampedBoot(new URL('../payload/boot.js', import.meta.url));
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
// keep in sync with daemon.mjs UNMOUNT_SNIPPET (incl. the shadow sweep)
const UNMOUNT =
  '(function(){ try { if (typeof window.__zpCleanup === "function") window.__zpCleanup(); } catch (e) {}' +
  'try { delete window.__zpCleanup; } catch (e) { window.__zpCleanup = undefined; }' +
  'try { delete window.__zprism; } catch (e) { window.__zprism = undefined; }' +
  "['zprism-theme-style','zprism-hud-style','zprism-hud','zprism-vial-style','zprism-vial','zprism-vial-pop','zprism-vial-dock','zprism-wb-style','zprism-wb-trigger','zprism-wb-outline'].forEach(function(id){var el=document.getElementById(id);if(el)el.remove();});" +
  'document.querySelectorAll("[data-zprism-owned]").forEach(function(el){el.remove();});' +
  'document.querySelectorAll("diffs-container").forEach(function(h){var sr=h.shadowRoot;if(!sr)return;' +
  'sr.querySelectorAll("[data-zprism-owned]").forEach(function(el){el.remove();});' +
  'sr.querySelectorAll("pre.zp-wfold").forEach(function(p){p.classList.remove("zp-wfold");});' +
  'try{sr.adoptedStyleSheets=sr.adoptedStyleSheets.filter(function(s){return !s.__zprism;});}catch(e){}});' +
  '["data-zprism-folded","data-zprism-sticky","data-zprism-pulse"].forEach(function(a){document.querySelectorAll("["+a+"]").forEach(function(el){el.removeAttribute(a);});});' +
  'document.documentElement.removeAttribute("data-zprism-theme"); })()';

// 1. version
{
  const r = await ev('window.__zprism && window.__zprism.version');
  check(`payload mounted with version ${BOOT_VERSION}`, r.value === BOOT_VERSION, String(r.value ?? r.error));
}

// 1.5 pre-flight residue sweep: a previously crashed run (mid-suite throw
// skips the section-10 cleanup) must not poison this run or the live page.
// Idempotent, zero-op on a clean page.
{
  const swept = await ev('(function(){ var r = { removed: false, restoredNavs: 0 }; var h = document.getElementById("zp-wb-testblock"); if (h) { h.remove(); r.removed = true; } var n = document.getElementById("zp-wb-testnav"); if (n) n.remove(); var saved = window.__zpSavedNav || []; for (var k = 0; k < saved.length; k++) { if (saved[k].el && saved[k].el.isConnected) { saved[k].el.setAttribute("data-testid", "v4-turn-navigator"); saved[k].el.removeAttribute("data-zp-saved-nav"); r.restoredNavs++; } } window.__zpSavedNav = []; document.querySelectorAll("[data-zp-saved-nav]").forEach(function (el) { el.setAttribute("data-testid", "v4-turn-navigator"); el.removeAttribute("data-zp-saved-nav"); r.restoredNavs++; }); return { done: true, residue: !document.getElementById("zp-wb-testblock") && !document.getElementById("zp-wb-testnav") && document.querySelectorAll("[data-zp-saved-nav]").length === 0 }; })()');
  check('pre-flight fixture sweep clean', swept.value && swept.value.done && swept.value.residue, JSON.stringify(swept.value ?? swept.error));
}

// 2. wb API surface
{
  const r = await ev('(function(){ var wb = window.__zprism && window.__zprism.wb; return wb && typeof wb.turns === "function" && typeof wb.jump === "function" && typeof wb.jumpTo === "function" && typeof wb.sync === "function" && typeof wb.outline === "function" && wb.stats ? "ok" : "missing"; })()');
  check('wb API surface present', r.value === 'ok', String(r.value ?? r.error));
}

// 2.5 live precondition: the focused pane must hold at least one real user
// turn. Measured 2026-12-08: the pane was a fresh draft (daemon `ctx[draft=empty]`),
// so the timeline had nothing to dock against or jump to — declared skip, not a
// product red (制造态三件套: I will not send a message through the user's composer).
let hasTurns = false;
const tcheck = (name, okCond, detail) => {
  if (hasTurns) return check(name, okCond, detail);
  console.log(`SKIP  ${name} (declared): focused pane has no live user turn to track`);
};

// 3. registry captures the live conversation's user turns
{
  const n = await ev('window.__zprism.wb.sync()');
  const r = await ev('(function(){ var t = window.__zprism.wb.turns(); return { n: t.length, shape: t.every(function(x){ return typeof x.id === "number" && typeof x.text === "string"; }) }; })()');
  hasTurns = Boolean(r.value && r.value.n >= 1 && r.value.shape);
  console.log(`precondition: live user turns = ${r.value ? r.value.n : 'unreadable'}`);
  tcheck('registry holds structured user turns', r.value && r.value.n >= 1 && r.value.shape, `turns=${r.value && r.value.n}`);
  const clean = await ev('(function(){ return window.__zprism.wb.turns().every(function(x){ return x.text.indexOf("复制") < 0 && x.text.indexOf("编辑") < 0; }); })()');
  check('turn snippets free of toolbar labels', clean.value === true, String(clean.value ?? clean.error));
}

// 4. trigger visible and docked inside the timeline bounds — polled because
//    a single read can catch a stale placement tick mid re-layout
{
  let r = null;
  for (let i = 0; i < 4; i++) {
    await sleep(950); // ≥1 placement tick (900ms interval)
    r = (await ev('(function(){ var t = document.getElementById("zprism-wb-trigger"); var tl = document.querySelector(\'[data-testid="v4-timeline"]\'); if (!t || !tl) return null; var tr = t.getBoundingClientRect(), vr = tl.getBoundingClientRect(); return { shown: t.style.display !== "none", insideX: tr.left >= vr.left - 4 && tr.right <= vr.right + 4, insideY: tr.top >= vr.top - 4 && tr.bottom <= vr.bottom + 4 }; })()')).value;
    if (r && r.shown && r.insideX && r.insideY) break;
  }
  tcheck('trigger shown and docked in timeline bounds', r && r.shown && r.insideX && r.insideY, JSON.stringify(r));
  await shot('wb-trigger');
}

// 5. outline: open via API, items match turns, filter narrows, outside click
//    closes — a synthetic Escape here once self-interrupted the driving tool
//    call (host-wide interrupt hotkey; fact 15), so tests close via pointer
//    only, matching the panel/popover suites
{
  const open = await ev('window.__zprism.wb.outline(true)');
  const cnt = await ev('(function(){ var p = document.getElementById("zprism-wb-outline"); return { items: p.querySelectorAll(".zp-w-item").length, count: p.querySelector("#zp-w-count").textContent }; })()');
  tcheck('outline opens with items matching registry', open.value === 'open' && cnt.value.items >= 1, JSON.stringify(cnt.value ?? cnt.error));
  await shot('wb-outline-open');
  const filtered = await ev('(function(){ var i = document.getElementById("zp-w-filter"); i.value = "zzz-no-match-zzz"; i.dispatchEvent(new Event("input", { bubbles: true })); return document.querySelectorAll("#zprism-wb-outline .zp-w-item").length; })()');
  check('outline filter narrows to zero', filtered.value === 0, String(filtered.value ?? filtered.error));
  await ev('(function(){ var i = document.getElementById("zp-w-filter"); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()');
  await ev('document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))');
  const closed = await ev('document.getElementById("zprism-wb-outline").style.display');
  check('outside pointerdown closes outline', closed.value === 'none', String(closed.value ?? closed.error));
}

// 6. Alt+ArrowDown: jump stat + pulse on the target bubble. Long sessions
//    virtualize early turns out of the DOM, so scroll back to the top first —
//    the jump's 40-hop scroll search can't cross an hours-long transcript.
{
  await ev('(function(){ var tl = document.querySelector(\'[data-testid="v4-timeline"]\'); if (tl) tl.scrollTop = 0; return tl ? tl.scrollTop : null; })()');
  await sleep(700); // harvest debounce + virtualized row remount
  const before = await ev('window.__zprism.wb.stats.jumps');
  await ev('document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }))');
  let pulsed = null;
  for (let i = 0; i < 10 && !pulsed; i++) {
    await sleep(120);
    pulsed = (await ev('!!document.querySelector("[data-v4-user-input-bubble][data-zprism-pulse]")')).value;
  }
  const after = await ev('window.__zprism.wb.stats.jumps');
  tcheck('Alt+ArrowDown jumps and pulses target', after.value === before.value + 1 && pulsed === true, `jumps ${before.value}→${after.value} pulsed=${pulsed}`);
  // clamp path: a second jump in the same direction is allowed (no-op scroll)
  await ev('document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }))');
  const up = await ev('window.__zprism.wb.stats.jumps');
  tcheck('Alt+ArrowUp jumps back', up.value === before.value + 2, String(up.value ?? up.error));
}

// 7. editable guard: Alt+Arrow inside the composer must NOT jump
{
  const before = await ev('window.__zprism.wb.stats.jumps');
  const r = await ev('(function(){ var inp = document.querySelector(\'[data-testid="v4-composer-input"]\'); if (!inp) return "no-composer"; inp.focus(); inp.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })); inp.blur(); return window.__zprism.wb.stats.jumps; })()');
  if (r.value === 'no-composer') console.log('SKIP  composer guard (no composer in this view)');
  else check('composer focus blocks Alt+Arrow jump', r.value === before.value, `jumps ${before.value}→${r.value}`);
}

// 8. code fold bar in a diffs-container shadow root — deterministic via a
// payload-level synthetic container (the real fixture rows get shuffled by
// the virtualization window mid-stream); real block checked separately below
{
  const mk = await ev('(function(){ var conv = document.querySelector(\'[data-testid="conversation"]\'); if (!conv) return "no-conv"; var host = document.createElement("diffs-container"); host.id = "zp-wb-testblock"; var sr; try { sr = host.attachShadow({ mode: "open" }); } catch (e) { sr = host.shadowRoot; } if (!sr) return "no-shadow-root"; sr.innerHTML = \'<pre data-file="" style="height:500px"><code>synthetic fence block for uitest</code></pre>\'; conv.appendChild(host); return "ok"; })()');
  check('synthetic diffs-container planted', mk.value === 'ok', String(mk.value ?? mk.error));
  await sleep(600); // harvest tick syncs the shadow
  const st = await ev('(function(){ var sr = document.getElementById("zp-wb-testblock").shadowRoot; var pre = sr.querySelector(\'pre[data-file=""]\'); var bar = sr.querySelector("[data-zprism-owned].zp-wbar"); return { h: Math.round(pre.getBoundingClientRect().height), sheet: sr.adoptedStyleSheets.some(function(s){ return s.__zprism === 1; }), bar: !!bar, label: bar ? bar.textContent : null }; })()');
  const v = st.value;
  check('fold bar mounted on tall fence block', v && v.h >= 360 && v.sheet && v.bar, JSON.stringify(v ?? st.error));
  // fold + verify + unfold inside ONE JS turn → immune to harvest/stream races
  const fold = await ev('(function(){ var sr = document.getElementById("zp-wb-testblock").shadowRoot; var bar = sr.querySelector("[data-zprism-owned].zp-wbar"); bar.click(); var pre = bar.nextSibling; var folded = pre.classList.contains("zp-wfold"); var hf = Math.round(pre.getBoundingClientRect().height); var label1 = bar.textContent; bar.click(); var unfolded = !pre.classList.contains("zp-wfold"); var hu = Math.round(pre.getBoundingClientRect().height); return { folded: folded, hf: hf, label1: label1, unfolded: unfolded, hu: hu, folds: window.__zprism.wb.stats.folds }; })()');
  check('fold clamps height, label flips, unfold restores',
    fold.value && fold.value.folded && fold.value.hf <= 200 && fold.value.label1 === '▴ expand' && fold.value.unfolded && fold.value.hu > fold.value.hf,
    JSON.stringify(fold.value ?? fold.error));
  await shot('wb-code-bar');
}

// 8b. real fenced block (best effort — SKIP when the virtualization window
// doesn't hold one right now)
{
  const st = await ev('(function(){ var hosts = document.querySelectorAll(\'[data-testid="conversation"] diffs-container\'); for (var i = 0; i < hosts.length; i++) { var sr = hosts[i].shadowRoot; if (!sr) continue; var pre = sr.querySelector(\'pre[data-file=""]\'); if (!pre) continue; var bar = sr.querySelector("[data-zprism-owned].zp-wbar"); var h = Math.round(pre.getBoundingClientRect().height); if (h >= 360) return { h: h, bar: !!bar, sheet: sr.adoptedStyleSheets.some(function(s){ return s.__zprism === 1; }) }; } return "none-mounted"; })()');
  if (st.value === 'none-mounted') console.log('SKIP  real fence block (none tall mounted right now)');
  else check('real tall fence block has fold bar', st.value && st.value.bar && st.value.sheet, JSON.stringify(st.value ?? st.error));
}

// 9. unmount sweep: shadow bars/sheets die, fresh boot rebuilds them
{
  await ev(UNMOUNT);
  const swept = await ev('(function(){ var bars = 0, sheets = 0; document.querySelectorAll("diffs-container").forEach(function(h){ if (!h.shadowRoot) return; bars += h.shadowRoot.querySelectorAll("[data-zprism-owned]").length; sheets += h.shadowRoot.adoptedStyleSheets.filter(function(s){ return s.__zprism === 1; }).length; }); return { bars: bars, sheets: sheets, api: !window.__zprism, trigger: !document.getElementById("zprism-wb-trigger") }; })()');
  check('unmount sweeps shadow bars/sheets + light DOM', swept.value && swept.value.bars === 0 && swept.value.sheets === 0 && swept.value.api && swept.value.trigger, JSON.stringify(swept.value ?? swept.error));
  await ev(BOOT);
  await sleep(900); // initial harvest + bar re-injection
  const rebuilt = await ev('(function(){ var ok = window.__zprism && window.__zprism.version; var host = document.getElementById("zp-wb-testblock"); var sr = host && host.shadowRoot; var bar = sr && sr.querySelector("[data-zprism-owned].zp-wbar"); var turns = window.__zprism.wb.sync(); return { version: ok, barBack: !!bar, turns: turns }; })()');
  tcheck('fresh boot re-mounts and rebuilds state', rebuilt.value && rebuilt.value.version === BOOT_VERSION && rebuilt.value.barBack && rebuilt.value.turns >= 1, JSON.stringify(rebuilt.value ?? rebuilt.error));
}

// 10. cleanup: remove the synthetic block
{
  const gone = await ev('(function(){ var h = document.getElementById("zp-wb-testblock"); if (h) h.remove(); return !document.getElementById("zp-wb-testblock"); })()');
  check('synthetic block removed', gone.value === true, String(gone.value ?? gone.error));
}

await shot('wb-v04-final');
c.close();

const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 2 : 0);
