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
import { readFileSync } from 'node:fs';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it7';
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
  "['zprism-theme-style','zprism-hud-style','zprism-hud','zprism-vial-style','zprism-vial','zprism-vial-pop'].forEach(function(id){var el=document.getElementById(id);if(el)el.remove();});" +
  'document.documentElement.removeAttribute("data-zprism-theme"); })()';
const CTX10 = 'window.__zprism.setContext({ sessionId: "s7", model: "GLM-5.3-Flash", input: 80000, output: 20000, cacheRead: 0, cacheWrite: 0, tokens: 100000, capacity: 1000000, at: ' + Date.now() + ' })';
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// 1. version
{
  const r = await ev('window.__zprism && window.__zprism.version');
  check(`payload mounted with version ${BOOT_VERSION}`, r.value === BOOT_VERSION, String(r.value ?? r.error));
}

// 2. optical engine mounts with live ctx data
{
  await ev(CTX10);
  await sleep(700);
  const r = await ev('(function(){ var v = document.getElementById("zprism-vial"); if (!v) return null;' +
    'var cv = v.querySelector("canvas"); var cs = cv ? cv.getBoundingClientRect() : null;' +
    'return { cls: v.className, hasCanvas: !!cv, mode: window.__zprism.vial.mode(),' +
    'w: cs ? +cs.width.toFixed(2) : 0, h: cs ? +cs.height.toFixed(2) : 0, display: v.style.display }; })()');
  const ok = r.value && r.value.cls.indexOf('zp-vial-gl') >= 0 && r.value.hasCanvas &&
    r.value.mode === 'webgl2' && r.value.w === 22 && r.value.h === 54 && r.value.display !== 'none';
  check('optical vial mounts: webgl2 mode + 22x54 canvas stage', ok, JSON.stringify(r.value ?? r.error));
  await sleep(600);
  await shot('vial-optical-10');
}

// 3. contract layer stays authoritative under GL paint
{
  const r = await ev('(function(){ var api = window.__zprism; var v = document.getElementById("zprism-vial");' +
    'if (!v || !api.getContext()) return null; var ctx = api.getContext();' +
    'var expect = Math.max(1.5, Math.min(100, ctx.tokens / ctx.capacity * 100));' +
    'var f = v.querySelector(".zp-vfill"); var vis = getComputedStyle(f).visibility;' +
   'return { fill: parseFloat(f.style.height), expect: expect, vis: vis }; })()');
  const ok = r.value && near(r.value.fill, r.value.expect, 0.01) && r.value.vis === 'hidden';
  check('GL mode: .zp-vfill keeps exact fill, visually hidden', ok, JSON.stringify(r.value ?? r.error));
}

// 3b. composer dock invariant (width-aware, shared with updated v03 suite):
// LEFT edge at composer.right + 10, bottom aligned — holds for any tube width.
{
  const comp = await ev('(function(){ var comp = document.querySelector(\'[data-testid="v4-composer"]\'); if (!comp) return "no-composer"; var cr = comp.getBoundingClientRect(); var vr = document.getElementById("zprism-vial").getBoundingClientRect(); return { dx: Math.round(vr.right - cr.right), dy: Math.round(vr.bottom - cr.bottom), w: Math.round(vr.width) }; })()');
  if (comp.value === 'no-composer') {
    console.log('SKIP  composer dock (no composer in this view)');
  } else {
    const docked = comp.value && Math.abs(comp.value.dx - (10 + comp.value.w)) <= 2 && Math.abs(comp.value.dy) <= 8;
    check('vial left edge docks at composer.right+10 (width-aware)', docked === true, JSON.stringify(comp.value));
  }
}

// 4. poke → excited → settles back to sleep
{
  const p1 = await ev('window.__zprism.vial.poke(0.5)');
  const s1 = await ev('window.__zprism.vial.state()');
  const pokeOk = p1.value === true && s1.value && s1.value.settled === false && s1.value.bubbles >= 1 && s1.value.running === true;
  check('poke excites water + spawns bubbles + wakes loop', pokeOk, JSON.stringify({ p1: p1.value, s1: s1.value ?? s1.error }));
  await sleep(250);
  await shot('vial-optical-poke');
  let settled = null;
  for (let i = 0; i < 30 && !settled; i++) {
    await sleep(300);
    const s = await ev('window.__zprism.vial.state()');
    if (s.value && s.value.settled && !s.value.running) settled = s.value;
  }
  check('surface settles and the loop parks (settle-sleep)', !!settled, JSON.stringify(settled ?? 'never settled'));
}

// 5. amber / red tint states follow the thresholds
{
  const a = await ev('(function(){ window.__zprism.setContext({ sessionId:"s7", model:"m", input:0, output:0, cacheRead:0, cacheWrite:0, tokens:600000, capacity:1000000, at:' + Date.now() + ' });' +
    'var s = window.__zprism.vial.state(); return { tint: s.tint, crit: s.crit }; })()');
  const amberOk = a.value && near(a.value.tint[0], 0.961, 0.01) && near(a.value.tint[1], 0.62, 0.01) && near(a.value.tint[2], 0.043, 0.01) && a.value.crit === 0;
  check('60% → amber liquid, not critical', amberOk, JSON.stringify(a.value ?? a.error));
  await sleep(500);
  await shot('vial-optical-amber');
  const rd = await ev('(function(){ window.__zprism.setContext({ sessionId:"s7", model:"m", input:0, output:0, cacheRead:0, cacheWrite:0, tokens:850000, capacity:1000000, at:' + Date.now() + ' });' +
    'var s = window.__zprism.vial.state(); var f = getComputedStyle(document.querySelector("#zprism-vial .zp-vfill")).backgroundColor;' +
    'return { tint: s.tint, crit: s.crit, css: f }; })()');
  const redOk = rd.value && near(rd.value.tint[0], 0.937, 0.01) && near(rd.value.tint[1], 0.267, 0.01) && near(rd.value.tint[2], 0.267, 0.01) &&
    rd.value.crit === 1 && rd.value.css === 'rgb(239, 68, 68)';
  check('85% → red liquid + crit flag + CSS contract exact', redOk, JSON.stringify(rd.value ?? rd.error));
  await sleep(500);
  await shot('vial-optical-red');
}

// 6. dark-scope flip re-tints without a data push
{
  await ev(CTX10);
  await sleep(300);
  await ev('document.documentElement.classList.remove("dark")');
  await sleep(1100); // ≥ the 700ms placement/re-tint tick
  const s1 = await ev('window.__zprism.vial.state()');
  await ev('document.documentElement.classList.add("dark")');
  await sleep(1100);
  const s2 = await ev('window.__zprism.vial.state()');
  const ok = s1.value && s2.value && s1.value.dark === false && s2.value.dark === true;
  check('html.dark flip reaches the engine (dark flag)', ok, JSON.stringify({ light: s1.value?.dark, dark: s2.value?.dark }));
}

// 7. WEBGL_lose_context → CSS fallback → recovery
{
  const lost = await ev('(function(){ var cv = document.querySelector("#zprism-vial canvas");' +
    'var gl = cv.getContext("webgl2"); var lc = gl.getExtension("WEBGL_lose_context");' +
    'if (!lc) return "no-ext"; lc.loseContext(); return true; })()');
  if (lost.value === 'no-ext') {
    console.log('SKIP  context-loss fallback (WEBGL_lose_context unavailable)');
  } else {
    let fell = null;
    for (let i = 0; i < 20 && !fell; i++) {
      await sleep(150);
      const s = await ev('(function(){ var v = document.getElementById("zprism-vial");' +
        'return { mode: window.__zprism.vial.mode(), cls: v.className, vis: getComputedStyle(v.querySelector(".zp-vfill")).visibility }; })()');
      if (s.value && s.value.mode === 'css' && s.value.cls.indexOf('zp-vial-gl') < 0 && s.value.vis === 'visible') fell = s.value;
    }
    check('context lost → CSS fallback takes over (fill visible)', !!fell, JSON.stringify(fell ?? 'never fell back'));
    await shot('vial-css-fallback');
    // synthetic WEBGL_lose_context restore does NOT recover on this Chromium
    // (152): isContextLost stays true and webglcontextrestored never fires —
    // probe evidence in logs/. The payload must simply stay SAFE in the CSS
    // fallback (no exceptions, fill visible, loop parked). Real GPU-process
    // loss recovers through the same webglcontextrestored handler; remount
    // is covered by the fresh-boot check below.
    await ev('(function(){ var cv = document.querySelector("#zprism-vial canvas");' +
      'cv.getContext("webgl2").getExtension("WEBGL_lose_context").restoreContext(); return true; })()');
    await sleep(2000);
    const stable = await ev('(function(){ var v = document.getElementById("zprism-vial");' +
      'return { mode: window.__zprism.vial.mode(), vis: getComputedStyle(v.querySelector(".zp-vfill")).visibility,' +
      'display: v.style.display, running: window.__zprism.vial.state().running }; })()');
    const safe = stable.value && stable.value.mode === 'css' && stable.value.vis === 'visible' &&
      stable.value.display !== 'none' && stable.value.running === false;
    check('synthetic restore unrecoverable → stays safe in CSS fallback', safe, JSON.stringify(stable.value ?? stable.error));
  }
}

// 8. prefers-reduced-motion → static optical frame, poke disabled
{
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await ev(UNMOUNT);
  await ev(BOOT);
  await ev(CTX10);
  await sleep(700);
  const s = await ev('window.__zprism.vial.state()');
  const p = await ev('window.__zprism.vial.poke(0.5)');
  const ok = s.value && s.value.reduceMotion === true && p.value === false;
  check('reduced motion: engine static, poke is a no-op', ok, JSON.stringify({ state: s.value ?? s.error, poke: p.value }));
  await ev(UNMOUNT);
  await ev(BOOT);
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: '' }] });
  await ev(CTX10);
  await sleep(500);
  const s2 = await ev('window.__zprism.vial.state()');
  check('emulation cleared → engine animates again', s2.value && s2.value.reduceMotion === false, JSON.stringify(s2.value ?? s2.error));
}

// 9. fresh boot after unmount keeps the engine deterministic
{
  await ev(UNMOUNT);
  await ev(BOOT);
  await ev(CTX10);
  await sleep(700);
  const r = await ev('(function(){ var v = document.getElementById("zprism-vial");' +
    'return { ver: window.__zprism.version, mode: window.__zprism.vial.mode(), cls: v ? v.className : null }; })()');
  const ok = r.value && r.value.ver === BOOT_VERSION && r.value.mode === 'webgl2' && (r.value.cls || '').indexOf('zp-vial-gl') >= 0;
  check('unmount → fresh boot remounts optical engine', ok, JSON.stringify(r.value ?? r.error));
}

// 10. restore production state: null ctx (daemon re-pushes real data), dark scope
{
  await ev('document.documentElement.classList.add("dark")');
  await ev('window.__zprism.setContext(null)');
  const hidden = await ev('document.getElementById("zprism-vial").style.display');
  check('restore: null context hides vial', hidden.value === 'none', String(hidden.value ?? hidden.error));
}

await shot('vial-v07-final');
c.close();

const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 2 : 0);
