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
import { readFileSync, mkdirSync } from 'node:fs';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';
import { readStampedBoot } from './boot-stamp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it3';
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, timeoutMs = 5000, stepMs = 100) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return null;
    await sleep(stepMs);
  }
};

const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));
const ev = (expr) => c.evalJson(expr);
// tools AGENTS.md rule 2: the native settings page persists tab/card-fold in
// LS — snapshot before the settings section and restore before exiting.
const settingsRaw = (await ev('(function(){try{return JSON.stringify({tab:localStorage.getItem("__zprism-settings-tab"),open:localStorage.getItem("__zprism-settings-open")});}catch(e){return null;}})()')).value;
const settingsSnap = settingsRaw ? JSON.parse(settingsRaw) : null;
const BOOT = readStampedBoot(new URL('../payload/boot.js', import.meta.url));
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
  // the daemon's 3s tick re-pushes the LIVE session ctx the moment the
  // payload remounts (data push honors only __zprismTestLease, which this
  // legacy suite deliberately does not take — pausing the daemon would be
  // the alternative). On any profile with real history, "no ctx before
  // data" can no longer be observed from the outside; the no-data state IS
  // still covered by section 13 (null context hides dock). Assert the
  // observable invariant instead: no EXTERNAL vial (dock-only world).
  const vialless = await ev('!!document.getElementById("zprism-vial")');
  check('no external vial (dock-only telemetry world)', vialless.value === false, String(vialless.value ?? vialless.error));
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

// 5. follow-system: per-scope presets flip with the host's light/dark root.
//    The live host can re-add .dark asynchronously (its own appearance sync
//    races a bare 300ms sleep — seen live 2026-12-08, attr still 'prism'),
//    so poll the resolved attr instead of sleep-guessing; re-remove before
//    each poll (idempotent, re-asserts our intent).
{
  await ev("window.__zprism.setScopeTheme('dark', 'prism')");
  await ev("window.__zprism.setScopeTheme('light', 'ember')");
  // MutationObserver applies the attr on the tick AFTER the class mutation,
  // and the host's own appearance sync can re-add .dark — so each poll must
  // (a) re-assert the class, (b) give the observer a window, (c) then read.
  const flip = (cls, want) => waitFor(async () => {
    await ev(`document.documentElement.classList.${cls}("dark")`);
    await sleep(40);
    const r = await ev('document.documentElement.getAttribute("data-zprism-theme")');
    return r.value === want ? r.value : null;
  }, 4000, 80);
  const light = await flip('remove', 'ember');
  check('light host resolves light-scope preset (ember)', light === 'ember', String(light ?? 'never resolved to ember'));
  const dark = await flip('add', 'prism');
  check('dark host resolves dark-scope preset (prism)', dark === 'prism', String(dark ?? 'never resolved to prism'));
  await ev("window.__zprism.setScopeTheme('light', 'prism')"); // restore
}

// 6. settings card: two theme-scope select rows (stock + presets in one
//    dropdown each); the card may carry extra non-theme rows (fold stepper
//    v0.4.3, subtitle/engine v0.6). The #zp-panel float is retired — gear now
//    opens the host's native settings page steered to the PRISM card.
{
  await ev('document.getElementById("zp-gear").click()');
  await sleep(400);
  const rows = await ev('(function(){ var card = document.getElementById("zprism-settings-card"); if (!card) return -1; var n = 0; card.querySelectorAll(".zp-sc-selwrap[id^=\\"zp-sc-th-\\"]").forEach(function (r) { if (r.querySelector("select")) n++; }); return n; })()');
  check('settings card shows 2 theme-scope select rows (others allowed)', rows.value === 2, String(rows.value ?? rows.error));
  const ths = await ev('(function(){ var a = window.__zprism; if (!a) return null; return { n: document.querySelectorAll("#zprism-settings-card #zp-sc-th-dark select option, #zprism-settings-card #zp-sc-th-light select option").length, per: a.themes.length + 1 }; })()');
  check('settings card holds scope×(stock+presets) options for both scopes', ths.value && ths.value.n === ths.value.per * 2, JSON.stringify(ths.value ?? ths.error));
  const cur = await ev('document.querySelector("#zprism-settings-card #zp-sc-th-dark").getAttribute("data-value")');
  check('dark scope select reflects current preset', cur.value === 'prism', String(cur.value ?? cur.error));
  // drive the light-scope select to forest through the real change-event path
  const clicked = await ev(`(function(){
    var sel = document.querySelector('#zprism-settings-card #zp-sc-th-light select');
    if (!sel) return false;
    var setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, 'forest');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  const scopes = await ev('JSON.stringify(window.__zprism.getScopes())');
  check('settings card select sets light-scope preset (forest)',
    clicked.value === true && scopes.value === '{"dark":"prism","light":"forest"}',
    `clicked=${clicked.value} scopes=${scopes.value}`);
  await ev("window.__zprism.setScopeTheme('light', 'prism')"); // restore
  // LEAVE the host settings page: gear steered us into a full-page route, and
  // 19d's view gate hides #zprism-vial-dock under html[data-zp-view="cover"]
  // (legal hide, the 12-04 residue fix). Every dock assertion below would
  // read a display:none pill if we stayed. Back button + forced gate sync.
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
  // gate sync runs on a 1s interval; force it so the wait below is bounded
  for (let i = 0; i < 10; i++) {
    await ev('window.__zprism.view.sync()');
    await sleep(150);
    const v = await ev('document.documentElement.getAttribute("data-zp-view")');
    if (v.value !== 'cover') break;
  }
  const backInChat = await ev('document.documentElement.getAttribute("data-zp-view")');
  check('settings page left — view gate back to chat', backInChat.value !== 'cover', String(backInChat.value ?? backInChat.error));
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
  // §10 asserts dock-above-HUD geometry — a HUD the user hid (zp-hidden /
  // zp-gone) reads a zero rect and would fake-red the placement. Force it
  // visible for the probe (v10/v22 pattern), restore the as-found class after.
  const asFound = (await ev('(function(){ var h = document.getElementById("zprism-hud"); return h ? h.className : ""; })()')).value || '';
  await ev('(function(){ var h = document.getElementById("zprism-hud"); if (h) { h.classList.remove("zp-hidden"); h.classList.remove("zp-gone"); } return "expanded"; })()');
  await ev('(function(){ var comp = document.querySelector(\'[data-testid="v4-composer"]\'); if (comp) { window.__zpRealQ = document.querySelector.bind(document); document.querySelector = function(s) { return s === "[data-testid=\\"v4-composer\\"]" ? null : window.__zpRealQ(s); }; } window.__zprism.vial.place(); return true; })()');
  await sleep(150);
  const r = await ev('(function(){ if (window.__zpRealQ) document.querySelector = window.__zpRealQ; var d = document.getElementById("zprism-vial-dock"); var hud = document.getElementById("zprism-hud"); if (!d || !hud) return null; var dr = d.getBoundingClientRect(); var hr = hud.getBoundingClientRect(); return { above: dr.bottom <= hr.top + 2, nearLeft: Math.abs(dr.left - hr.left) < 24 }; })()');
  check('no composer → dock pill falls back above HUD', r.value && r.value.above && r.value.nearLeft, JSON.stringify(r.value ?? r.error));
  await shot('vial-fallback-dock');
  await ev(`(function(){ var h = document.getElementById("zprism-hud"); if (h) h.className = ${JSON.stringify(asFound)}; return "restored"; })()`);
}

// 11. popover: open on click, two-column breakdown + vial/bar toggle, closes outside.
//    The usage link row (#zp-v-usage) is plan-family only (vialIsNonPlan: the
//    live magpie/third-party ctx drops it), so assert it CONDITIONALLY — its
//    absence with a third-party provider is correct behavior, not rot.
{
  await ev('document.getElementById("zp-vd-ring").click()');
  await sleep(150);
  const open = await ev(`(function(){
    var p = document.getElementById("zprism-vial-pop");
    if (!p || p.style.display !== "block") return null;
    var ctx = window.__zprism.getContext() || {};
    var nonPlan = ctx.providerKind === "third" || ctx.providerKind === "apikey";
    return {
      hasCtx: !!p.querySelector(".zp-vc-title") && /Context|上下文/.test(p.textContent),
      hasLink: !!p.querySelector("#zp-v-usage"),
      expectLink: !nonPlan,
      hasToggle: !!p.querySelector("#zp-vc-vialtoggle")
    };
  })()`);
  check('dock pill click opens breakdown popover',
    open.value && open.value.hasCtx && open.value.hasToggle && open.value.hasLink === open.value.expectLink,
    JSON.stringify(open.value ?? open.error));
  await shot('vial-popover');
  await ev('document.body.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true}))');
  await sleep(120);
  const closed = await ev('document.getElementById("zprism-vial-pop").style.display');
  check('outside pointerdown closes popover', closed.value === 'none', String(closed.value ?? closed.error));
}

// 12. threshold colors: 60% → warning, 85% → destructive. The fill uses
//    var(--color-warning/--color-destructive) with Tailwind fallbacks, but the
//    live host theme overrides those tokens (zai: #ff8a30 / #ff5c5c), so pin
//    the SEMANTICS (resolves to the token, differs from brand) not a hex.
{
  /* This suite runs lease-less (§3 rationale), so the daemon's push cycle
   * CAN land inside the 1.2s settle window and overwrite the synthetic ctx
   * with the live session's (its sessionId passes zpSessionFresh against
   * the focused pane). Observed live 2026-12-08: pushLocalData at 22:01:59
   * reset the fill to 25% brand mid-assert. Take a short lease around the
   * two manufactured states, release before §13/§14. */
  await ev(`window.__zprismTestLease = { owner: 'uitest-v03-s12', until: Date.now() + 10000 }; 'leased'`);
  await ev('window.__zprism.vial.open(); window.__zprism.setContext({ tokens: 600000, capacity: 1000000, model: "m", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, at: 0 })');
  await sleep(1200); // fill settles toward target; color applies on sync
  const amber = await ev(`(function(){
    var fill = document.querySelector("#zprism-vial-pop .zp-vc-fbfill");
    var inline = fill.getAttribute("style") || "";
    var bg = getComputedStyle(fill).backgroundColor;
    var brand = getComputedStyle(document.documentElement).getPropertyValue("--color-brand").trim();
    return { tokenMatch: inline.indexOf("var(--color-warning") >= 0, bg: bg };
  })()`);
  check('60% fill turns warning (token-driven)', amber.value && amber.value.tokenMatch, JSON.stringify(amber.value ?? amber.error));
  await ev('window.__zprism.setContext({ tokens: 850000, capacity: 1000000, model: "m", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, at: 0 })');
  await sleep(1200);
  const red = await ev(`(function(){
    var fill = document.querySelector("#zprism-vial-pop .zp-vc-fbfill");
    var inline = fill.getAttribute("style") || "";
    return { tokenMatch: inline.indexOf("var(--color-destructive") >= 0, bg: getComputedStyle(fill).backgroundColor };
  })()`);
  check('85% fill turns destructive (token-driven)', red.value && red.value.tokenMatch, JSON.stringify(red.value ?? red.error));
  await ev('try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; } "released"');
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
if (settingsSnap) {
  await ev(`(function(){try{var k=${JSON.stringify(settingsSnap)};if(k.tab===null)localStorage.removeItem("__zprism-settings-tab");else localStorage.setItem("__zprism-settings-tab",k.tab);if(k.open===null)localStorage.removeItem("__zprism-settings-open");else localStorage.setItem("__zprism-settings-open",k.open);return "restored";}catch(e){return "restore-failed";}})()`);
}
c.close();

const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 2 : 0);
