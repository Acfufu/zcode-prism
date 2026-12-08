#!/usr/bin/env node
// uitest-v07.mjs — drive the injected prism payload over CDP and verify the
// v0.7 optical context vial: WebGL2 engine mounts (canvas stage, zp-vial-gl
// class), the .zp-vfill contract layer stays authoritative (fill height +
// threshold colours, visually hidden while GL paints), poke → excite →
// settle-sleep lifecycle, amber/red tint states, dark-scope flip re-tint,
// WEBGL_lose_context fallback to CSS and recovery, and the
// prefers-reduced-motion static path. Screenshots into $ZPRISM_TEST_ROOT/logs/.
// Payload-state only; restores everything it touches.
// Env: ZPRISM_TEST_PORT (cdp port), ZPRISM_TEST_ROOT (artifact dir).
import { join } from 'node:path';
import { readFileSync, mkdirSync } from 'node:fs';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';
import { readStampedBoot } from './boot-stamp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it7';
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
// daemon 3s reinject dead window: __zprism is briefly undefined, so an eval
// dereferencing it throws a TypeError instead of returning a value. Retry
// through it rather than fail (same pattern as v043/v15).
const evAlive = async (expr, tries = 20) => {
  for (let i = 0; i < tries; i++) {
    const r = await ev(expr);
    const dead = r.error !== undefined
      ? /Cannot read propert(?:y|ies) of undefined/.test(String(r.error))
      : r.value === undefined;
    if (!dead) return r;
    await sleep(250);
  }
  return ev(expr);
};

const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));
const ev = (expr) => c.evalJson(expr);
const BOOT = readStampedBoot(new URL('../payload/boot.js', import.meta.url));
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
const UNMOUNT =
  '(function(){ try { if (typeof window.__zpCleanup === "function") window.__zpCleanup(); } catch (e) {}' +
  'try { delete window.__zpCleanup; } catch (e) { window.__zpCleanup = undefined; }' +
  'try { delete window.__zprism; } catch (e) { window.__zprism = undefined; }' +
  "['zprism-theme-style','zprism-hud-style','zprism-hud','zprism-vial-style','zprism-vial','zprism-vial-pop','zprism-vial-dock'].forEach(function(id){var el=document.getElementById(id);if(el)el.remove();});" +
  'document.documentElement.removeAttribute("data-zprism-theme"); })()';
const CTX10 = 'window.__zprism.setContext({ sessionId: "s7", model: "GLM-5.3-Flash", input: 80000, output: 20000, cacheRead: 0, cacheWrite: 0, tokens: 100000, capacity: 1000000, at: ' + Date.now() + ' })';
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// 1. version
{
  const r = await evAlive('window.__zprism && window.__zprism.version');
  check(`payload mounted with version ${BOOT_VERSION}`, r.value === BOOT_VERSION, String(r.value ?? r.error));
}

// 2. optical engine mounts inside popover with live ctx data (no external mini vial)
{
  await evAlive(CTX10);
  await evAlive('window.__zprism.vial.setCardMode("vial"); window.__zprism.vial.open();');
  await sleep(700);
  const r = await evAlive('(function(){ var st = document.getElementById("zp-vc-stage"); if (!st) return null;' +
    'var cv = st.querySelector("canvas"); var cs = cv ? cv.getBoundingClientRect() : null;' +
    'return { noExtVial: document.getElementById("zprism-vial") === null, cls: st.className, hasCanvas: !!cv, mode: window.__zprism.vial.mode(),' +
    'w: cs ? +cs.width.toFixed(2) : 0, h: cs ? +cs.height.toFixed(2) : 0, popDisplay: document.getElementById("zprism-vial-pop").style.display }; })()');
  const ok = r.value && r.value.noExtVial && r.value.cls.indexOf('zp-vial-gl') >= 0 && r.value.hasCanvas &&
    r.value.mode === 'webgl2' && r.value.w === 46 && r.value.h === 176 && r.value.popDisplay === 'block';
  check('optical big vial mounts inside popover: webgl2 mode + 46x176 canvas stage', ok, JSON.stringify(r.value ?? r.error));
  await sleep(600);
  await shot('vial-optical-10');
}

// 3. contract layer stays authoritative under GL paint
{
  const r = await evAlive('(function(){ var api = window.__zprism; var st = document.getElementById("zp-vc-stage");' +
    'if (!st || !api.getContext()) return null; var ctx = api.getContext();' +
    // mirrors 08b-vial-pop.js:986 — an empty draft paints the fallback at 0%,
    // the max(2,…) floor only applies to a non-empty context
    'var empty = !!ctx.empty; var expect = empty ? 0 : Math.max(2, Math.min(100, ctx.tokens / ctx.capacity * 100));' +
    'var f = st.querySelector(".zp-vc-fbfill"); var vis = getComputedStyle(st.querySelector(".zp-vc-fb")).visibility;' +
    'return { fill: parseFloat(f.style.height), expect: expect, empty: empty, vis: vis }; })()');
  const ok = r.value && near(r.value.fill, r.value.expect, 0.01) && r.value.vis === 'hidden';
  check('GL mode: .zp-vc-fbfill keeps exact fill, fallback visually hidden', ok, JSON.stringify(r.value ?? r.error));
}

// 3b. in-toolbar telemetry dock (no external mini vial)
{
  const comp = await evAlive('(function(){ var comp = document.querySelector(\'[data-testid="v4-composer"]\'); if (!comp) return "no-composer"; var cr = comp.getBoundingClientRect(); var dock = document.getElementById("zprism-vial-dock"); var dr = dock.getBoundingClientRect(); return { inBar: dock.classList.contains("zp-vd-inbar"), insideComp: dr.left >= cr.left && dr.right <= cr.right, w: Math.round(dr.width) }; })()');
  if (comp.value === 'no-composer') {
    console.log('SKIP  composer dock (no composer in this view)');
  } else {
    const docked = comp.value && (comp.value.inBar ? comp.value.insideComp : comp.value.w > 0);
    check('telemetry dock anchors inside composer toolbar (no external mini vial)', docked === true, JSON.stringify(comp.value));
  }
}

// 4. poke → excited → settles back to sleep
{
  const p1 = await evAlive('window.__zprism.vial.poke(0.5)');
  const s1 = await evAlive('window.__zprism.vial.state()');
  const pokeOk = p1.value === true && s1.value && s1.value.settled === false && s1.value.bubbles >= 1 && s1.value.running === true;
  check('poke excites water + spawns bubbles + wakes loop', pokeOk, JSON.stringify({ p1: p1.value, s1: s1.value ?? s1.error }));
  await sleep(250);
  await shot('vial-optical-poke');
  let settled = null;
  for (let i = 0; i < 30 && !settled; i++) {
    await sleep(300);
    const s = await evAlive('window.__zprism.vial.state()');
    if (s.value && s.value.settled && !s.value.running) settled = s.value;
  }
  check('surface settles and the loop parks (settle-sleep)', !!settled, JSON.stringify(settled ?? 'never settled'));
}

// 5. amber / red tint states follow the thresholds
{
  const a = await evAlive('(function(){ window.__zprism.setContext({ sessionId:"s7", model:"m", input:0, output:0, cacheRead:0, cacheWrite:0, tokens:600000, capacity:1000000, at:' + Date.now() + ' });' +
    'var s = window.__zprism.vial.state(); return { tint: s.tint, crit: s.crit }; })()');
  const amberOk = a.value && near(a.value.tint[0], 0.961, 0.01) && near(a.value.tint[1], 0.62, 0.01) && near(a.value.tint[2], 0.043, 0.01) && a.value.crit === 0;
  check('60% → amber liquid, not critical', amberOk, JSON.stringify(a.value ?? a.error));
  await sleep(500);
  await shot('vial-optical-amber');
  const rd = await evAlive('(function(){ window.__zprism.setContext({ sessionId:"s7", model:"m", input:0, output:0, cacheRead:0, cacheWrite:0, tokens:850000, capacity:1000000, at:' + Date.now() + ' });' +
    'var s = window.__zprism.vial.state(); var f = document.querySelector("#zp-vc-stage .zp-vc-fbfill");' +
    'return { tint: s.tint, crit: s.crit, token: (f.getAttribute("style")||"").indexOf("var(--color-destructive") >= 0 }; })()');
  // token-driven (v03 §12 lesson): the live host theme resolves
  // --color-destructive to its own value (zai: #ff5c5c), so pin the SEMANTICS
  // (fill carries the destructive token) not a Tailwind fallback hex
  const redOk = rd.value && near(rd.value.tint[0], 0.937, 0.01) && near(rd.value.tint[1], 0.267, 0.01) && near(rd.value.tint[2], 0.267, 0.01) &&
    rd.value.crit === 1 && rd.value.token === true;
  check('85% → red liquid + crit flag + CSS contract exact', redOk, JSON.stringify(rd.value ?? rd.error));
  await sleep(500);
  await shot('vial-optical-red');
}

// 6. dark-scope flip re-tints without a data push
{
  await evAlive(CTX10);
  await sleep(300);
  await evAlive('document.documentElement.classList.remove("dark")');
  await sleep(400);
  const s1 = await evAlive('window.__zprism.vial.state()');
  await evAlive('document.documentElement.classList.add("dark")');
  await sleep(400);
  const s2 = await evAlive('window.__zprism.vial.state()');
  const ok = s1.value && s2.value && s1.value.dark === false && s2.value.dark === true;
  check('html.dark flip reaches the engine (dark flag)', ok, JSON.stringify({ light: s1.value?.dark, dark: s2.value?.dark }));
}

// 7. WEBGL_lose_context → CSS fallback → recovery
{
  const lost = await evAlive('(function(){ var cv = document.querySelector("#zp-vc-stage canvas");' +
    'var gl = cv.getContext("webgl2"); var lc = gl.getExtension("WEBGL_lose_context");' +
    'if (!lc) return "no-ext"; lc.loseContext(); return true; })()');
  if (lost.value === 'no-ext') {
    console.log('SKIP  context-loss fallback (WEBGL_lose_context unavailable)');
  } else {
    let fell = null;
    for (let i = 0; i < 20 && !fell; i++) {
      await sleep(150);
      const s = await evAlive('(function(){ var st = document.getElementById("zp-vc-stage");' +
        'return { mode: window.__zprism.vial.mode(), cls: st.className, vis: getComputedStyle(st.querySelector(".zp-vc-fb")).visibility }; })()');
      if (s.value && s.value.mode === 'css' && s.value.cls.indexOf('zp-vial-gl') < 0 && s.value.vis === 'visible') fell = s.value;
    }
    check('context lost → CSS fallback takes over (fill visible)', !!fell, JSON.stringify(fell ?? 'never fell back'));
    await shot('vial-css-fallback');
    await evAlive('(function(){ var cv = document.querySelector("#zp-vc-stage canvas");' +
      'cv.getContext("webgl2").getExtension("WEBGL_lose_context").restoreContext(); return true; })()');
    await sleep(2000);
    const stable = await evAlive('(function(){ var st = document.getElementById("zp-vc-stage");' +
      'return { mode: window.__zprism.vial.mode(), vis: getComputedStyle(st.querySelector(".zp-vc-fb")).visibility,' +
      'running: window.__zprism.vial.state().running }; })()');
    const safe = stable.value && stable.value.mode === 'css' && stable.value.vis === 'visible' &&
      stable.value.running === false;
    check('synthetic restore unrecoverable → stays safe in CSS fallback', safe, JSON.stringify(stable.value ?? stable.error));
  }
}

// 8. prefers-reduced-motion → static optical frame, poke disabled
{
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await evAlive(UNMOUNT);
  await evAlive(BOOT);
  await evAlive(CTX10);
  await evAlive('window.__zprism.vial.open()');
  await sleep(700);
  const s = await evAlive('window.__zprism.vial.state()');
  const p = await evAlive('window.__zprism.vial.poke(0.5)');
  const ok = s.value && s.value.reduceMotion === true && p.value === false;
  check('reduced motion: engine static, poke is a no-op', ok, JSON.stringify({ state: s.value ?? s.error, poke: p.value }));
  await evAlive(UNMOUNT);
  await evAlive(BOOT);
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: '' }] });
  await evAlive(CTX10);
  await evAlive('window.__zprism.vial.open()');
  await sleep(500);
  const s2 = await evAlive('window.__zprism.vial.state()');
  check('emulation cleared → engine animates again', s2.value && s2.value.reduceMotion === false, JSON.stringify(s2.value ?? s2.error));
}

// 9. fresh boot after unmount keeps the engine deterministic
{
  await evAlive(UNMOUNT);
  await evAlive(BOOT);
  await evAlive(CTX10);
  await evAlive('window.__zprism.vial.open()');
  await sleep(700);
  const r = await evAlive('(function(){ var st = document.getElementById("zp-vc-stage");' +
    'return { ver: window.__zprism.version, mode: window.__zprism.vial.mode(), cls: st ? st.className : null }; })()');
  const ok = r.value && r.value.ver === BOOT_VERSION && r.value.mode === 'webgl2' && (r.value.cls || '').indexOf('zp-vial-gl') >= 0;
  check('unmount → fresh boot remounts optical engine', ok, JSON.stringify(r.value ?? r.error));
}

// 10. restore production state: null ctx (daemon re-pushes real data), dark scope
{
  await evAlive('document.documentElement.classList.add("dark")');
  await evAlive('window.__zprism.setSpeed(null); window.__zprism.setContext(null)');
  const hidden = await evAlive('document.getElementById("zprism-vial-dock").style.display');
  check('restore: null context hides dock', hidden.value === 'none', String(hidden.value ?? hidden.error));
}

await shot('vial-v07-final');
c.close();

const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 2 : 0);
