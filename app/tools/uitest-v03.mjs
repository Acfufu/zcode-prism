#!/usr/bin/env node
// uitest-v03.mjs — drive the injected prism payload over CDP and verify the
// v0.3 features: per-scope theme presets (follow-system switch between
// presets), quota-row display-only (v0.12.4 cut the browser jump; openUsage
// API remains for the vial link), context vial (mount,
// composer dock / HUD fallback dock, popover, threshold colors), legacy
// theme migration, and unmount→fresh-boot survivability. Screenshots into
// $ZPRISM_TEST_ROOT/logs/. Payload-state only; restores everything it
// touches. Env: ZPRISM_TEST_PORT (cdp port), ZPRISM_TEST_ROOT (artifact dir).
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it3';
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
const UNMOUNT =
  '(function(){ try { if (typeof window.__zpCleanup === "function") window.__zpCleanup(); } catch (e) {}' +
  'try { delete window.__zpCleanup; } catch (e) { window.__zpCleanup = undefined; }' +
  'try { delete window.__zprism; } catch (e) { window.__zprism = undefined; }' +
  "['zprism-theme-style','zprism-hud-style','zprism-hud','zprism-vial-style','zprism-vial','zprism-vial-pop','zprism-vial-dock'].forEach(function(id){var el=document.getElementById(id);if(el)el.remove();});" +
  'document.documentElement.removeAttribute("data-zprism-theme"); })()';

// environment-adaptive baseline: the profile may carry any persisted theme
// (e.g. forest/forest from HUD use) — scope assertions compare against what
// was actually live before the suite, and section 14 restores exactly that.
const pre = (await ev('JSON.stringify(window.__zprism.getScopes())')).value;
const preObj = JSON.parse(pre);

// 1. version
{
  const r = await ev('window.__zprism && window.__zprism.version');
  check(`payload mounted with version ${BOOT_VERSION}`, r.value === BOOT_VERSION, String(r.value ?? r.error));
}

// 2. scopes API present (migrated from the v0.2 legacy key on this profile)
{
  const r = await ev('JSON.stringify(window.__zprism.getScopes())');
  check('scopes API returns dark+light', r.value === pre && /"dark":"[a-z]+","light":"[a-z]+"/.test(pre), String(r.value ?? r.error));
}

// 3. unmount → fresh boot survives, state preserved (hot re-inject path)
{
  await ev(UNMOUNT);
  await ev(BOOT);
  const r = await ev('window.__zprism.version + " " + JSON.stringify(window.__zprism.getScopes())');
  check('fresh boot after unmount: version + scopes preserved',
    r.value === `${BOOT_VERSION} ${pre}`, String(r.value ?? r.error));
  const vialless = await ev('!!document.getElementById("zprism-vial") || (document.getElementById("zprism-vial-dock") && document.getElementById("zprism-vial-dock").style.display !== "none")');
  check('no external vial or dock pill before context/speed data', vialless.value === false, String(vialless.value ?? vialless.error));
}

// 4. legacy single-theme migration (v0.2 key → both scopes)
{
  await ev(UNMOUNT);
  await ev('localStorage.removeItem("__zprism-theme-scopes"); localStorage.setItem("__zprism-theme", "ember")');
  await ev(BOOT);
  const r = await ev('JSON.stringify(window.__zprism.getScopes())');
  check('legacy LS theme migrates into both scopes', r.value === '{"dark":"ember","light":"ember"}', String(r.value ?? r.error));
  await ev("window.__zprism.setTheme('prism')"); // restore
}

// 5. follow-system: per-scope presets flip with the host's light/dark root
{
  await ev("window.__zprism.setScopeTheme('dark', 'prism')");
  await ev("window.__zprism.setScopeTheme('light', 'ember')");
  await ev('document.documentElement.classList.remove("dark")'); // host → light
  await sleep(300);
  const light = await ev('document.documentElement.getAttribute("data-zprism-theme")');
  check('light host resolves light-scope preset (ember)', light.value === 'ember', String(light.value ?? light.error));
  await ev('document.documentElement.classList.add("dark")'); // host → dark
  await sleep(300);
  const dark = await ev('document.documentElement.getAttribute("data-zprism-theme")');
  check('dark host resolves dark-scope preset (prism)', dark.value === 'prism', String(dark.value ?? dark.error));
  await ev("window.__zprism.setScopeTheme('light', 'prism')"); // restore
}

// 6. settings panel: two theme-scope rows × (stock + presets); the panel may
//    carry extra non-theme rows (fold stepper v0.4.3, subtitle/engine v0.6)
{
  await ev('document.getElementById("zp-gear").click()');
  await sleep(200);
  const rows = await ev('(function(){ var n = 0; document.querySelectorAll("#zp-panel .zp-scoperow").forEach(function (r) { if (r.querySelector(".zp-th[data-scope]")) n++; }); return n; })()');
  check('panel shows 2 theme-scope rows (others allowed)', rows.value === 2, String(rows.value ?? rows.error));
  const ths = await ev('(function(){ var a = window.__zprism; return { n: document.querySelectorAll("#zp-panel .zp-th[data-scope]").length, per: a.themes.length + 1 }; })()');
  check('panel shows scope×theme buttons for both scopes', ths.value.n === ths.value.per * 2, `theme buttons=${ths.value.n} expected=2×${ths.value.per}`);
  const cur = await ev('(function(){ var b = document.querySelector(\'#zp-panel .zp-th[data-scope="dark"].cur\'); return b ? b.getAttribute("data-th") : null; })()');
  check('dark scope current button highlighted', cur.value === 'prism', String(cur.value ?? cur.error));
  const clicked = await ev('(function(){ var b = document.querySelector(\'#zp-panel .zp-th[data-scope="light"][data-th="forest"]\'); if (!b) return false; b.click(); return true; })()');
  const scopes = await ev('JSON.stringify(window.__zprism.getScopes())');
  check('panel click sets light-scope preset (forest)',
    clicked.value === true && scopes.value === '{"dark":"prism","light":"forest"}',
    `clicked=${clicked.value} scopes=${scopes.value}`);
  await ev('document.body.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true}))');
  await ev("window.__zprism.setScopeTheme('light', 'prism')"); // restore
}

// 7. unknown scope preset falls back to prism
{
  const r = await ev('JSON.stringify((window.__zprism.setScopeTheme("dark", "nope-x"), window.__zprism.getScopes()))');
  check('unknown preset falls back to prism', r.value === '{"dark":"prism","light":"prism"}', String(r.value ?? r.error));
}

// 8. quota rows are display-only (v0.12.4 cut the browser jump — reset/usage
//    live in the host's native quota panel); openUsage API remains
{
  await ev(`window.__zprism.setData({ quota: { fiveHour: { used: 12, limit: 100, resetAt: ${Date.now() + 3600_000} } }, ts: ${Date.now()} })`);
  await sleep(100);
  const n = await ev('document.querySelectorAll("#zp-body .zp-link").length');
  check('quota row rendered without link affordance', n.value === 0, String(n.value ?? n.error));
  const stub = await ev(`(function(){
    window.__zpOpenCalls = [];
    window.__zpRealOpen = window.open;
    window.open = function(u, t) { window.__zpOpenCalls.push(String(u) + "|" + String(t)); return null; };
    document.querySelector("#zp-body .zp-row").click();
    return window.__zpOpenCalls.length;
  })()`);
  await ev('window.open = window.__zpRealOpen; delete window.__zpRealOpen;');
  check('row click does not open any browser URL', stub.value === 0, String(stub.value ?? stub.error));
  await ev('(function(){ window.__zpRealOpen2 = window.open; window.open = function() { return null; }; })()');
  const api = await ev('window.__zprism.openUsage()');
  // live pages already carry a daemon-pushed usageUrl (bigmodel here), so the
  // z.ai constant only holds pre-push; assert shape, pushed-follow does the rest
  check('openUsage API returns an https console URL', /^https:\/\/\S+$/.test(String(api.value)), String(api.value ?? api.error));
  // v0.12.6: region-aware console link — daemon-pushed usageUrl wins, non-https ignored
  await ev(`window.__zprism.setData({ usageUrl: 'https://bigmodel.cn/coding-plan/team/plans', ts: ${Date.now()} })`);
  const apiBm = await ev('window.__zprism.openUsage()');
  check('openUsage follows daemon-pushed region URL', apiBm.value === 'https://bigmodel.cn/coding-plan/team/plans', String(apiBm.value ?? apiBm.error));
  await ev(`window.__zprism.setData({ usageUrl: 'javascript:alert(1)', ts: ${Date.now()} })`);
  const apiBad = await ev('window.__zprism.openUsage()');
  check('non-https usageUrl push is ignored', apiBad.value === 'https://bigmodel.cn/coding-plan/team/plans', String(apiBad.value ?? apiBad.error));
  await ev('window.open = window.__zpRealOpen2; delete window.__zpRealOpen2;');
}

// 9. composer telemetry dock (no external mini vial) + live ctx sync
{
  await ev('window.__zprism.setContext({ sessionId: "s1", model: "GLM-5.3-Flash", input: 90000, output: 10000, cacheRead: 85000, cacheWrite: 0, tokens: 100000, capacity: 1000000, at: ' + Date.now() + ' })');
  await sleep(900); // ≥1 placement tick (700ms interval)
  // pill readout must be self-consistent with the CURRENT ctx snapshot in the
  // same JS turn — the daemon's push may overwrite fake data mid-test, and
  // that's fine: whatever ctx is live, the dock pill must match it exactly
  const r = await ev('(function(){ var api = window.__zprism; var d = document.getElementById("zprism-vial-dock"); var ring = document.getElementById("zp-vd-ring"); if (!d || !ring || !api.getContext()) return null; var ctx = api.getContext(); var expect = ctx.capacity > 0 ? Math.min(100, ctx.tokens / ctx.capacity * 100) : 0; var pctText = ring.querySelector(".zp-vd-pct") ? ring.querySelector(".zp-vd-pct").textContent : ""; var ok = ctx.empty ? pctText === "–" : (pctText === Math.round(expect) + "%" && ring.title.indexOf(expect.toFixed(1) + "%") >= 0); return { noExtVial: document.getElementById("zprism-vial") === null, pctText: pctText, expect: expect, title: ring.title, display: d.style.display, ok: ok }; })()');
  check('dock pill mounts (no external vial), readout matches live ctx ratio', r.value && r.value.noExtVial && r.value.ok && r.value.display !== 'none', JSON.stringify(r.value ?? r.error));
  const comp = await ev('(function(){ var comp = document.querySelector(\'[data-testid="v4-composer"]\'); if (!comp) return "no-composer"; var cr = comp.getBoundingClientRect(); var d = document.getElementById("zprism-vial-dock"); var dr = d.getBoundingClientRect(); return { inBar: d.classList.contains("zp-vd-inbar"), insideComp: dr.left >= cr.left && dr.right <= cr.right && dr.top >= cr.top && dr.bottom <= cr.bottom, dxOut: Math.round(dr.left - cr.right), dyOut: Math.round(dr.bottom - cr.bottom), w: Math.round(dr.width) }; })()');
  if (comp.value === 'no-composer') {
    console.log('SKIP  composer dock (no composer in this view; fallback covered below)');
  } else {
    const docked = comp.value && (comp.value.inBar
      ? comp.value.insideComp
      : (comp.value.w > 0 && Math.abs(comp.value.dyOut) <= 12));
    check('dock pill anchors inside composer toolbar (or falls back right)', docked === true, JSON.stringify(comp.value));
    await sleep(750); // one placement tick with popup closed
    await shot('vial-composer-dock');
  }
}

// 10. fallback dock above the HUD when no composer (simulated at payload level)
{
  await ev('(function(){ var comp = document.querySelector(\'[data-testid="v4-composer"]\'); if (comp) { window.__zpRealQ = document.querySelector.bind(document); document.querySelector = function(s) { return s === "[data-testid=\\"v4-composer\\"]" ? null : window.__zpRealQ(s); }; } window.__zprism.vial.place(); return true; })()');
  await sleep(150);
  const r = await ev('(function(){ if (window.__zpRealQ) document.querySelector = window.__zpRealQ; var d = document.getElementById("zprism-vial-dock"); var hud = document.getElementById("zprism-hud"); if (!d || !hud) return null; var dr = d.getBoundingClientRect(); var hr = hud.getBoundingClientRect(); return { above: dr.bottom <= hr.top + 2, nearLeft: Math.abs(dr.left - hr.left) < 24 }; })()');
  check('no composer → dock pill falls back above HUD', r.value && r.value.above && r.value.nearLeft, JSON.stringify(r.value ?? r.error));
  await shot('vial-fallback-dock');
}

// 11. popover: open on click, two-column breakdown + vial/bar toggle, closes outside
{
  await ev('document.getElementById("zp-vd-ring").click()');
  await sleep(150);
  const open = await ev('(function(){ var p = document.getElementById("zprism-vial-pop"); return p && p.style.display === "block" ? { hasCtx: !!p.querySelector(".zp-vc-title") && /Context|上下文/.test(p.textContent), hasLink: !!p.querySelector("#zp-v-usage"), hasToggle: !!p.querySelector("#zp-vc-vialtoggle") } : null; })()');
  check('dock pill click opens breakdown popover', open.value && open.value.hasCtx && open.value.hasLink && open.value.hasToggle, JSON.stringify(open.value ?? open.error));
  await shot('vial-popover');
  await ev('document.body.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true}))');
  await sleep(120);
  const closed = await ev('document.getElementById("zprism-vial-pop").style.display');
  check('outside pointerdown closes popover', closed.value === 'none', String(closed.value ?? closed.error));
}

// 12. threshold colors: 60% → amber, 85% → red
{
  await ev('window.__zprism.vial.open(); window.__zprism.setContext({ tokens: 600000, capacity: 1000000, model: "m", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, at: 0 })');
  const amber = await ev('getComputedStyle(document.querySelector("#zprism-vial-pop .zp-vc-fbfill")).backgroundColor');
  check('60% fill turns amber', amber.value === 'rgb(245, 158, 11)', String(amber.value ?? amber.error));
  await ev('window.__zprism.setContext({ tokens: 850000, capacity: 1000000, model: "m", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, at: 0 })');
  const red = await ev('getComputedStyle(document.querySelector("#zprism-vial-pop .zp-vc-fbfill")).backgroundColor');
  check('85% fill turns red', red.value === 'rgb(239, 68, 68)', String(red.value ?? red.error));
  await ev('window.__zprism.vial.close()');
}

// 13. setContext(null) hides the dock when no speed data
{
  await ev('window.__zprism.setSpeed(null); window.__zprism.setContext(null)');
  await sleep(100);
  const hidden = await ev('document.getElementById("zprism-vial-dock").style.display');
  check('null context hides dock when no speed', hidden.value === 'none', String(hidden.value ?? hidden.error));
}

// 14. restore production state: pre-suite scopes, legacy key synced
{
  await ev(`window.__zprism.setScopeTheme('dark', ${JSON.stringify(preObj.dark)})`);
  await ev(`window.__zprism.setScopeTheme('light', ${JSON.stringify(preObj.light)})`);
  const r = await ev('JSON.stringify(window.__zprism.getScopes()) + "|" + localStorage.getItem("__zprism-theme")');
  const mirror = preObj.dark === preObj.light ? preObj.dark : null; // v0.3+: legacy key mirrors only when both scopes agree
  check('restored pre-suite scopes + legacy key synced', r.value === `${pre}|${mirror}`, String(r.value ?? r.error));
}

await shot('hud-v03-final');
c.close();

const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 2 : 0);
