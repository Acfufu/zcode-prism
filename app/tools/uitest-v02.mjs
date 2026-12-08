#!/usr/bin/env node
// uitest-v02.mjs — drive the injected prism payload over CDP and verify the
// v0.2 features: dual-scope theme engine (dark/light follow), stock reset,
// settings panel open/close, HUD drag, sync-age line. Screenshots at each
// state into $ZPRISM_TEST_ROOT/logs/. Read-only w.r.t. the daemon.
// Env: ZPRISM_TEST_PORT (cdp port), ZPRISM_TEST_ROOT (artifact dir).
import { join } from 'node:path';
import { readFileSync, mkdirSync } from 'node:fs';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it2';
if (!port) { console.error('need ZPRISM_TEST_PORT'); process.exit(1); }
mkdirSync(join(rootDir, 'logs'), { recursive: true }); // tools AGENTS.md rule 6: never trust a fresh root

const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) { console.error('no renderer target'); process.exit(1); }
const page = pages[0];

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));
const ev = (expr) => c.evalJson(expr);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// an eval landing in the daemon's 3s reinject dead window (or during React's
// settings-page remount) can read a not-yet-mounted card — poll instead of
// one-shot gambling (LESSONS #4)
const waitFor = async (fn, timeoutMs = 5000, stepMs = 100) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return null;
    await sleep(stepMs);
  }
};
// tools AGENTS.md rule 2: the native settings page persists tab/card-fold in
// LS — snapshot before any settings.open() and restore before exiting.
const settingsRaw = (await ev('(function(){try{return JSON.stringify({tab:localStorage.getItem("__zprism-settings-tab"),open:localStorage.getItem("__zprism-settings-open")});}catch(e){return null;}})()')).value;
const settingsSnap = settingsRaw ? JSON.parse(settingsRaw) : null;

// 1. version + mounted (expected version pulled from payload source, not hardcoded)
{
  const expected = (readFileSync(new URL('../payload/boot.js', import.meta.url), 'utf8')
    .match(/PRISM_VERSION = '([^']+)'/) || [])[1];
  const r = await ev('window.__zprism && window.__zprism.version');
  check(`payload mounted with version ${expected}`, r.value === expected, String(r.value ?? r.error));
}

// 2. theme cycle + screenshots. The cycle order drifts when the preset table
//    gains or loses entries, so assert the returned SET covers every preset
//    and that the third step lands back on prism (not a hardcoded sequence).
//    Self-normalize first: a previous crashed run can leave dark="none"
//    (§4's stock terminal), and cycleTheme from 'none' starts at the LAST
//    preset, so the 3-step "lands back on prism" assumption breaks (seen
//    live 2026-12-08: seq ember,prism,forest).
{
  await ev("window.__zprism.setTheme('prism')");
  const seq = [];
  for (let i = 0; i < 3; i++) {
    const r = await ev('window.__zprism.cycleTheme()');
    seq.push(r.value);
  }
  const themed = (await ev('window.__zprism.themes')).value;
  const expectSet = [...themed].sort().join(',');
  const gotSet = [...new Set(seq)].sort().join(',');
  check('cycleTheme returns every preset then lands back on prism', gotSet === expectSet && seq[2] === 'prism', `${seq.join(',')} vs themes=${expectSet}`);
}
await ev("window.__zprism.setTheme('forest')");
await new Promise((r) => setTimeout(r, 400));
await shot('theme-forest');
{
  const r = await ev('document.getElementById("zprism-theme-style").textContent.indexOf("html.dark[data-zprism-theme=\\"forest\\"]")');
  check('forest injects dark-scoped rule', r.value === 0, String(r.value ?? r.error));
}
await ev("window.__zprism.setTheme('ember')");
await new Promise((r) => setTimeout(r, 400));
await shot('theme-ember');
await ev("window.__zprism.setTheme('prism')");
await new Promise((r) => setTimeout(r, 400));
await shot('theme-prism');

// 3. light-scope follow (MutationObserver on html.class)
{
  // flip host to light; prism has a light map → scope should drop .dark
  await ev("document.documentElement.classList.remove('dark')");
  await new Promise((r) => setTimeout(r, 300));
  const r1 = await ev('document.getElementById("zprism-theme-style").textContent.slice(0, 40)');
  check('light host: prism re-scopes without .dark', /html\[data-zprism-theme="prism"\]/.test(r1.value || ''), String(r1.value ?? r1.error));
  await shot('theme-prism-light-scope');
  // forest light map injects under the light root (no .dark scope)
  await ev("window.__zprism.setTheme('forest')");
  await new Promise((r2) => setTimeout(r2, 300));
  const r2 = await ev('document.getElementById("zprism-theme-style").textContent.indexOf("html[data-zprism-theme=\\"forest\\"]")');
  check('light host: forest injects light-scoped map', r2.value === 0, String(r2.value ?? r2.error));
  // back to dark host; observer re-applies dark map without touching LS
  await ev("document.documentElement.classList.add('dark')");
  await new Promise((r3) => setTimeout(r3, 300));
  const r3 = await ev('document.getElementById("zprism-theme-style").textContent.indexOf("html.dark[data-zprism-theme=\\"forest\\"]")');
  check('dark again: observer re-applies forest dark map', r3.value === 0, String(r3.value ?? r3.error));
  await ev("window.__zprism.setTheme('prism')");
}

// 4. unknown theme falls back to prism; stock reset via the real settings-card
//    path (the #zp-panel float is retired — gear now opens the host's native
//    settings page steered to the PRISM card)
{
  const r = await ev('window.__zprism.setTheme("unknown-x")');
  check('unknown theme name falls back to prism', r.value === 'prism', String(r.value ?? r.error));
  // open the host settings page and land on our card — exercises the real
  // gear → spOpenNative path; "ok" means page+nav+card all resolved. The
  // path can resolve before React finishes remounting rows, so the select
  // drive below is additionally guarded by waitFor on the select itself.
  const opened = await ev('window.__zprism.settings.open()');
  check('gear path opens native settings onto PRISM card', opened.value === 'ok', String(opened.value ?? opened.error));
  const selReady = await waitFor(() => ev('Boolean(document.querySelector("#zprism-settings-card #zp-sc-th-dark select"))').then((r) => r.value === true || null), 6000, 150);
  check('dark-scope select rendered in card', selReady === true, String(selReady));
  // drive the stock item through the card's dark-scope select (real
  // clearTheme path: change event on the select element)
  const clicked = await ev(`(function(){
    var sel = document.querySelector('#zprism-settings-card #zp-sc-th-dark select');
    if (!sel) return false;
    var setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, 'none');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  check('settings card stock item selectable', clicked.value === true, String(clicked.value));
  // v0.3+ truth is the per-scope LS key; the legacy single key only mirrors
  // it when both scopes agree, so assert the real source here. The change
  // handler writes LS asynchronously — poll until it lands, don't sleep-guess.
  const r2 = await waitFor(() => ev('JSON.parse(localStorage.getItem("__zprism-theme-scopes")||"null")').then((r) => (r.value && r.value.dark === 'none') ? r : null), 4000, 150);
  check('stock via settings card → scopes LS dark="none"', !!r2 && !!r2.value && r2.value.dark === 'none', JSON.stringify(r2 ? r2.value : 'never landed'));
  const r3 = await ev('document.documentElement.getAttribute("data-zprism-theme")');
  check('stock via settings card → theme attribute removed', r3.value === null, String(r3.value ?? r3.error));
  await ev("window.__zprism.setTheme('prism')"); // restore for screenshots
  await new Promise((r0) => setTimeout(r0, 200));
}

// 5. settings card open/close on the native settings page. The float panel's
//    display-grid/display-none contract is retired; the live contract is:
//    gear click → #zprism-settings-card mounts inside the host settings page,
//    leaving the appearance route wipes it (view-gate unmount).
{
  await ev('document.getElementById("zp-gear").click()');
  // poll instead of a fixed 400ms: spOpenNative + React remount can outrun it
  const open = await waitFor(() => ev(`(function(){
    var c = document.getElementById('zprism-settings-card');
    var pg = document.querySelector('[data-testid="settings-page"]');
    return { card: !!c, onAppearance: !!pg && !!pg.querySelector('[data-testid="settings-section-nav-appearance"][aria-current="page"]') };
  })()`).then((r) => (r.value && r.value.card && r.value.onAppearance) ? r.value : null), 6000, 150);
  check('gear click opens settings card on appearance section', !!open, JSON.stringify(open ?? 'card+appearance never resolved'));
  // count-invariant: theme pickers = 2 scopes × (presets + stock); the card
  // may carry extra rows (fold stepper, subtitle/engine cyclers since v0.4/v0.6)
  const nThemes = await ev('(function(){ var a = window.__zprism; return { n: document.querySelectorAll("#zprism-settings-card .zp-sc-selwrap[id^=\\"zp-sc-th-\\"]").length, per: a.themes.length + 1 }; })()');
  check('settings card lists stock + presets for both scopes', nThemes.value.n === 2, `scope selects=${nThemes.value.n} (each holds ${nThemes.value.per} options)`);
  const optCount = await ev('document.querySelectorAll("#zprism-settings-card #zp-sc-th-dark select option").length');
  check('dark-scope select holds presets + stock option', optCount.value === nThemes.value.per, `options=${optCount.value} expected=${nThemes.value.per}`);
  await shot('settings-card-open');
  // leave the host settings route: gear steered us into a full-page view and
  // 19d's view gate hides #zprism-hud under html[data-zp-view="cover"] — §6's
  // drag geometry would read a display:none HUD, and the user would be left
  // parked on the settings page.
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

// 6. HUD drag (synthetic pointer sequence on the head). A HUD the user hid
//    (zp-hidden/zp-gone) reads a zero rect and can't be dragged — force it
//    visible for the probe (v10/v22 pattern), restore the as-found class after.
{
  const asFound = (await ev('(function(){ var h = document.getElementById("zprism-hud"); return h ? h.className : ""; })()')).value || '';
  // capture the user's persisted position too: the drag handler writes
  // __zprism-hud-pos on pointerup and the item restores must not hardcode a
  // default corner (rule 2: no hardcoded restore)
  const posRaw = (await ev('(function(){ try { return localStorage.getItem("__zprism-hud-pos"); } catch (e) { return null; } })()')).value;
  await ev('(function(){ var h = document.getElementById("zprism-hud"); if (h) { h.classList.remove("zp-hidden"); h.classList.remove("zp-gone"); } return "expanded"; })()');
  const before = await ev('(function(){ var h = document.getElementById("zprism-hud"); return { l: h.style.left, t: h.style.top, b: h.style.bottom }; })()');
  await ev('(function(){ var h = document.getElementById("zprism-hud").querySelector("#zp-head"); var r = h.getBoundingClientRect(); var opts = { bubbles: true, pointerId: 1, clientX: r.left + 40, clientY: r.top + 8 }; h.dispatchEvent(new PointerEvent("pointerdown", opts)); h.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: r.left + 90, clientY: r.top + 48 })); h.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 })); return true; })()');
  await new Promise((r) => setTimeout(r, 200));
  const after = await ev('(function(){ var h = document.getElementById("zprism-hud"); return { l: h.style.left, t: h.style.top, b: h.style.bottom }; })()');
  const moved = after.value && after.value.b === 'auto' && (after.value.l !== before.value.l || after.value.t !== before.value.t);
  check('drag moves HUD and switches off bottom anchor', moved === true,
    `before=${JSON.stringify(before.value)} after=${JSON.stringify(after.value)}`);
  // collapse must NOT have toggled from the drag (moved flag)
  const collapsed = await ev('document.getElementById("zprism-hud").classList.contains("zp-collapsed")');
  check('drag does not toggle collapse', collapsed.value === false, String(collapsed.value));
  // restore inline geometry to the as-found values, drop the test position,
  // and put back the user's stored position exactly as captured
  await ev(`(function(){ try { localStorage.removeItem("__zprism-hud-pos"); } catch(e){} var h = document.getElementById("zprism-hud"); if (h) { h.style.left = ${JSON.stringify(before.value.l)}; h.style.top = ${JSON.stringify(before.value.t)}; h.style.bottom = ${JSON.stringify(before.value.b)}; } return true; })()`);
  if (posRaw !== null && posRaw !== undefined) {
    await ev(`(function(){ try { localStorage.setItem("__zprism-hud-pos", ${JSON.stringify(posRaw)}); } catch(e){} return true; })()`);
  }
  await ev(`(function(){ var h = document.getElementById("zprism-hud"); if (h) h.className = ${JSON.stringify(asFound)}; return "restored"; })()`);
}

// 7. sync-age line present
{
  const r = await ev('!!document.getElementById("zp-age")');
  check('sync-age line element exists', r.value === true, String(r.value));
}

await shot('hud-final-dark');
if (settingsSnap) {
  await ev(`(function(){try{var k=${JSON.stringify(settingsSnap)};if(k.tab===null)localStorage.removeItem("__zprism-settings-tab");else localStorage.setItem("__zprism-settings-tab",k.tab);if(k.open===null)localStorage.removeItem("__zprism-settings-open");else localStorage.setItem("__zprism-settings-open",k.open);return "restored";}catch(e){return "restore-failed";}})()`);
}
c.close();

const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 2 : 0);
