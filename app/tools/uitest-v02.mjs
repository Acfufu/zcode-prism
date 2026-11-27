#!/usr/bin/env node
// uitest-v02.mjs — drive the injected prism payload over CDP and verify the
// v0.2 features: dual-scope theme engine (dark/light follow), stock reset,
// settings panel open/close, HUD drag, sync-age line. Screenshots at each
// state into $ZPRISM_TEST_ROOT/logs/. Read-only w.r.t. the daemon.
// Env: ZPRISM_TEST_PORT (cdp port), ZPRISM_TEST_ROOT (artifact dir).
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it2';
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

const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));
const ev = (expr) => c.evalJson(expr);

// 1. version + mounted (expected version pulled from payload source, not hardcoded)
{
  const expected = (readFileSync(new URL('../payload/boot.js', import.meta.url), 'utf8')
    .match(/PRISM_VERSION = '([^']+)'/) || [])[1];
  const r = await ev('window.__zprism && window.__zprism.version');
  check(`payload mounted with version ${expected}`, r.value === expected, String(r.value ?? r.error));
}

// 2. theme cycle + screenshots
{
  const seq = [];
  for (let i = 0; i < 3; i++) {
    const r = await ev('window.__zprism.cycleTheme()');
    seq.push(r.value);
  }
  check('cycleTheme prism→forest→ember→prism', seq.join(',') === 'forest,ember,prism', seq.join(','));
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

// 4. unknown theme falls back to prism; stock reset via the real panel path
{
  const r = await ev('window.__zprism.setTheme("unknown-x")');
  check('unknown theme name falls back to prism', r.value === 'prism', String(r.value ?? r.error));
  // open panel and click the stock item — exercises the real clearTheme path
  await ev('document.getElementById("zp-gear").click()');
  await new Promise((r0) => setTimeout(r0, 200));
  const clicked = await ev('(function(){ var b = document.querySelector(\'#zp-panel .zp-th[data-th="none"]\'); if (!b) return false; b.click(); return true; })()');
  check('panel stock item clickable', clicked.value === true, String(clicked.value));
  await new Promise((r0) => setTimeout(r0, 200));
  // v0.3+ truth is the per-scope LS key; the legacy single key only mirrors
  // it when both scopes agree, so assert the real source here
  const r2 = await ev('JSON.parse(localStorage.getItem("__zprism-theme-scopes")||"null")');
  check('stock via panel → scopes LS dark="none"', !!r2.value && r2.value.dark === 'none', JSON.stringify(r2.value ?? r2.error));
  const r3 = await ev('document.documentElement.getAttribute("data-zprism-theme")');
  check('stock via panel → theme attribute removed', r3.value === null, String(r3.value ?? r3.error));
  await ev("window.__zprism.setTheme('prism')"); // restore for screenshots
  await ev('document.body.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true}))'); // close panel
  await new Promise((r0) => setTimeout(r0, 200));
}

// 5. settings panel open/close
{
  await ev('document.getElementById("zp-gear").click()');
  await new Promise((r) => setTimeout(r, 200));
  const open = await ev('document.getElementById("zp-panel").style.display');
  check('gear click opens panel (display grid)', open.value === 'grid', String(open.value ?? open.error));
  // count-invariant: theme pickers = 2 scopes × (presets + stock); the panel
  // may carry extra rows (fold stepper, subtitle/engine cyclers since v0.4/v0.6)
  const nThemes = await ev('(function(){ var a = window.__zprism; return { n: document.querySelectorAll("#zp-panel .zp-th[data-scope]").length, per: a.themes.length + 1 }; })()');
  check('panel lists stock + presets for both scopes', nThemes.value.n === nThemes.value.per * 2, `theme buttons=${nThemes.value.n} expected=2×${nThemes.value.per}`);
  await shot('hud-panel-open');
  await ev('document.body.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true}))');
  await new Promise((r) => setTimeout(r, 200));
  const closed = await ev('document.getElementById("zp-panel").style.display');
  check('outside pointerdown closes panel', closed.value === 'none', String(closed.value ?? closed.error));
}

// 6. HUD drag (synthetic pointer sequence on the head)
{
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
  await ev('(function(){ try { localStorage.removeItem("__zprism-hud-pos"); } catch(e){} var h = document.getElementById("zprism-hud"); h.style.left="14px"; h.style.top="auto"; h.style.bottom="14px"; return true; })()');
}

// 7. sync-age line present
{
  const r = await ev('!!document.getElementById("zp-age")');
  check('sync-age line element exists', r.value === true, String(r.value));
}

await shot('hud-final-dark');
c.close();

const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 2 : 0);
