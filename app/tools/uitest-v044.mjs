#!/usr/bin/env node
// uitest-v044.mjs — drive the injected prism payload over CDP and verify the
// v0.4.4 effort strip: the bridge to the host's NATIVE thought-effort slider
// (composer-model-panel → React-controlled input range 0..2 = 低/高/最高).
// Covers: API surface, aria↔get() parse contract, programmatic set (native
// prototype value setter, panel auto-open/close, no stray panel left), label
// aliases, HUD row sync + click-to-cycle (wrap at max), row hiding when the
// model has no effort suffix (and recovery), unmount→fresh boot rebuild, and
// restoring the user's original level. Synthetic MOUSE events only — the
// v0.4.3-session lesson: a synthetic Escape trips the desktop CLI's
// interrupt shortcut in this very renderer. Restores everything it touches.
// Screenshots into $ZPRISM_TEST_ROOT/logs/. Env: ZPRISM_TEST_PORT, ZPRISM_TEST_ROOT.
import { join } from 'node:path';
import { readFileSync, mkdirSync } from 'node:fs';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it44';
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
const BOOT = readFileSync(new URL('../payload/boot.js', import.meta.url), 'utf8');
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

// poll the effort result slot until this seq resolves (CDP cannot await)
async function waitEffort(seq, timeoutMs = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await ev('(function(){ var l = window.__zprism.effort.last; return { seq: l.seq, pending: l.pending, ok: l.ok, level: l.level, label: l.label, error: l.error }; })()');
    if (r.value && r.value.seq === seq && !r.value.pending) return r.value;
    await sleep(150);
  }
  return null;
}
const ariaNow = async () => (await ev('document.querySelector(\'[data-testid="chat-model-select-trigger"]\')?.getAttribute("aria-label") || null')).value;
const panelOpen = async () => (await ev(`!!document.querySelector('[data-testid="composer-model-panel"]')`)).value;
const rowText = async () => (await ev('(function(){ var r = document.getElementById("zp-eff"); return r ? r.querySelector(".zp-eff-val").textContent : null; })()')).value;
// the HUD row syncs on a 2s tick — poll instead of reading once
async function waitRow(label, timeoutMs = 3200) {
  const t0 = Date.now();
  let txt = null;
  while (Date.now() - t0 < timeoutMs) { await sleep(200); txt = await rowText(); if (txt === label) return txt; }
  return txt;
}

const origAria = await ariaNow();
console.log('start: aria =', origAria);
const orig = (await ev('window.__zprism.effort.get()')).value;
const origLevel = orig ? orig.level : 2;
let pass = true; // global restore guard

// 1. version
{
  const r = await ev('window.__zprism && window.__zprism.version');
  check(`payload mounted with version ${BOOT_VERSION}`, r.value === BOOT_VERSION, String(r.value ?? r.error));
}

// 2. API surface
{
  const r = await ev('(function(){ var e = window.__zprism.effort; return e && JSON.stringify(e.levels) === \'["低","高","最高"]\' && typeof e.get === "function" && typeof e.set === "function" && typeof e.cycle === "function" && e.last && typeof e.last.seq === "number" ? "ok" : "missing"; })()');
  check('effort API surface (levels/get/set/cycle/last)', r.value === 'ok', String(r.value ?? r.error));
}

// 3. parse contract: get() label is the trigger aria's trailing token
{
  const r = await ev('(function(){ var g = window.__zprism.effort.get(); var a = document.querySelector(\'[data-testid="chat-model-select-trigger"]\').getAttribute("aria-label"); return g && a.endsWith(g.label) && g.level === ["低","高","最高"].indexOf(g.label) ? "ok" : JSON.stringify({ g: g, a: a }); })()');
  check('get() ↔ trigger aria suffix contract', r.value === 'ok', String(r.value ?? r.error));
}

// 4. bad input rejected without side effects
{
  const before = (await ev('window.__zprism.effort.last.seq')).value;
  const r = await ev('(function(){ window.__zprism.effort.set("nope"); return window.__zprism.effort.last; })()');
  const l = r.value || {};
  check('bad level → immediate bad-level, no pending',
    l.seq === before + 1 && l.error === 'bad-level' && l.pending === false, JSON.stringify(l));
}

// 5. set(0) → host follows (低), no stray panel
{
  const seq = (await ev('window.__zprism.effort.set(0)')).value;
  const l = await waitEffort(seq);
  const aria = await ariaNow();
  const stray = await panelOpen();
  check('set(0) → aria suffix 低', !!l && l.ok && l.label === '低' && aria === 'GLM-5.3-Flash 低', `last=${JSON.stringify(l)} aria=${aria}`);
  check('set(0) left no stray panel', stray === false, String(stray));
}

// 6. string alias set('high') → 高
{
  const seq = (await ev(`window.__zprism.effort.set("high")`)).value;
  const l = await waitEffort(seq);
  const aria = await ariaNow();
  check(`set("high") → aria suffix 高`, !!l && l.ok && aria === 'GLM-5.3-Flash 高', `aria=${aria}`);
}

// 7. HUD row syncs the label
{
  const txt = await waitRow('高');
  check('HUD row shows current label 高', txt === '高', String(txt));
  await shot('v44-effort-row');
}

// 8. row click cycles 高→最高 (UI path)
{
  await ev('document.getElementById("zp-eff").click()');
  const t0 = Date.now();
  let aria = await ariaNow();
  while (aria !== 'GLM-5.3-Flash 最高' && Date.now() - t0 < 6000) { await sleep(200); aria = await ariaNow(); }
  const txt = await waitRow('最高');
  check('row click cycles → 最高 (aria + row)', aria === 'GLM-5.3-Flash 最高' && txt === '最高', `aria=${aria} row=${txt}`);
}

// 9. wrap at max: set(2) then cycle → 低
{
  const seq = (await ev('window.__zprism.effort.set(2)')).value;
  await waitEffort(seq);
  await ev('document.getElementById("zp-eff").click()');
  const t0 = Date.now();
  let aria = await ariaNow();
  while (aria !== 'GLM-5.3-Flash 低' && Date.now() - t0 < 6000) { await sleep(200); aria = await ariaNow(); }
  check('cycle wraps at max (2 → 0 → 低)', aria === 'GLM-5.3-Flash 低', `aria=${aria}`);
}

// 10. model without effort suffix → row hides, get() null, recovers on restore
{
  const ariaBefore = await ariaNow();
  await ev('(function(){ var t = document.querySelector(\'[data-testid="chat-model-select-trigger"]\'); t.setAttribute("aria-label", "GLM-5.3-Flash"); return t.getAttribute("aria-label"); })()');
  await sleep(2600); // effort tick is 2s
  const gone = await ev('!document.getElementById("zp-eff")').then((x) => x.value);
  const g = (await ev('window.__zprism.effort.get()')).value;
  await ev(`(function(){ document.querySelector('[data-testid="chat-model-select-trigger"]').setAttribute("aria-label", ${JSON.stringify(ariaBefore)}); return 1; })()`);
  await sleep(2600);
  const back = await rowText();
  check('no-effort aria → row hidden + get() null', gone === true && g === null, `gone=${gone} get=${JSON.stringify(g)}`);
  check('aria restored → row returns with label 低', back === '低', String(back));
}

// 11. set() no-op when already at target (no panel flash, immediate ok)
{
  const t0 = Date.now();
  const seq = (await ev('window.__zprism.effort.set(0)')).value;
  const l = await waitEffort(seq);
  const fast = Date.now() - t0 < 1200;
  check('set() to same level is an instant no-op ok', !!l && l.ok && l.level === 0 && fast, `${JSON.stringify(l)} ${Date.now() - t0}ms`);
}

// 12. unmount → fresh boot → row rebuilt, API intact (row rides a 2s tick)
{
  await ev(UNMOUNT);
  await ev(BOOT);
  const t0 = Date.now();
  let txt = null;
  while (Date.now() - t0 < 4000) { await sleep(300); txt = await rowText(); if (txt) break; }
  const v = (await ev('window.__zprism.version')).value;
  const g = (await ev('window.__zprism.effort.get()')).value;
  check('fresh boot: version + get() + row rebuilt',
    v === BOOT_VERSION && g && g.label === '低' && txt === '低', `v=${v} g=${JSON.stringify(g)} row=${txt}`);
}

// 13. restore the user's original level
{
  const seq = (await ev(`window.__zprism.effort.set(${origLevel})`)).value;
  const l = await waitEffort(seq);
  const aria = await ariaNow();
  pass = !!l && l.ok && aria === origAria;
  check(`restored original effort (aria "${origAria}")`, pass, `last=${JSON.stringify(l)} aria=${aria}`);
}

await shot('v44-final');
c.close();

const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
if (!pass) console.log('NOTE: original effort restore failed — check aria:', origAria);
process.exit(fails.length ? 1 : 0);
