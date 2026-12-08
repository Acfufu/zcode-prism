#!/usr/bin/env node
// uitest-v22.mjs — LIVE regression for the fixed-width HUD panel (v0.22 HUD
// work): hudWidth config-bridge key, the minmax(0,1fr) + min-width:0 overflow
// base, two-line swimlanes, atomic model chips, and the light-scheme variant.
// Overflow is asserted on TWO axes: box geometry (worst.over) and paint (a
// leaf whose content overflows its own box must be clipped — with
// overflow:visible the glyphs paint out as ink and worst.over cannot see it).
//
// Honours the live iron rules in app/tools/AGENTS.md §2:
//   0. pins the running payload generation against boot.js before asserting
//      anything (a stale generation is a hard stop, not a green);
//   1. never dispatches synthetic keys and never clicks the user's controls;
//   2. takes the daemon's __zprismTestLease and snapshots/restores the HUD
//      class list, the color scheme and the live hudWidth value (restores the
//      value AS FOUND, never a hardcoded 280);
//   3. idempotent: every probe null-checks before reading and the finally
//      block releases the lease + restores state even on a thrown assertion;
//   7. manufactured states prove they landed (来源真: the lane fixture is a
//      clone of the page's own live data object; 落地真: before/after
//      getComputedStyle and bitmaps must differ) or the suite says
//      "not evaluated — state never manufactured" instead of reusing the
//      pre-manufacture baseline as a pass.
//
// The hudWidth domain section deliberately leaves its outbox entries pending
// under the lease, then releases it so the daemon folds the batch in order
// with ONE atomic write — which is how "last value wins" gets verified live
// against the real app/config.json.
//
// Usage: node app/tools/uitest-v22.mjs
// Env: ZPRISM_TEST_PORT (cdp port; defaults to the live DevToolsActivePort),
//      ZPRISM_TEST_ROOT (artifact dir).
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it22';
mkdirSync(join(rootDir, 'logs'), { recursive: true });

const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const BOOT_VERSION = (BOOT_SRC.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
const BOOT_HASH = createHash('sha256').update(BOOT_SRC).digest('hex').slice(0, 16);
const CONFIG_FILE = join(APP_DIR, 'config.json');

const port = Number(process.env.ZPRISM_TEST_PORT) || Number(
  readFileSync(join(homedir(), 'Library/Application Support/ZCode/session/DevToolsActivePort'), 'utf8').split('\n')[0],
);
if (!port) { console.error('no cdp port (ZCode not running with --remote-debugging-port=0?)'); process.exit(1); }

const pages = mainRendererPages(await listTargets(port));
if (!pages.length) { console.error('no renderer target'); process.exit(1); }

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, timeoutMs, stepMs = 1000) => {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() >= end) return false;
    await sleep(stepMs);
  }
};

const c = new CdpClient(pages[0].webSocketDebuggerUrl);
await c.connect();
const ev = (expr) => c.evalJson(expr);

/* one probe, reused for every state: geometry + the widest leaf offset past
 * the panel's inner right edge + the paint invariant (a leaf with layout
 * overflow must be clipped: overflow:visible ink spill is invisible to box
 * geometry, and range rects don't respect clipping so the pair
 * scrollWidth>clientWidth + overflowX==='visible' is the honest predicate) +
 * the lane layout shape */
const MEASURE = `(function(){
  var hud = document.getElementById('zprism-hud');
  if (!hud) return null;
  var cs = getComputedStyle(hud), hb = hud.getBoundingClientRect();
  var padR = parseFloat(cs.paddingRight), worst = { over: -9999, sel: null }, n = 0, spill = [];
  hud.querySelectorAll('*').forEach(function (el) {
    if (!el.offsetParent || el.children.length) return;
    var r = el.getBoundingClientRect();
    if (r.width === 0) return;
    n++;
    var over = r.right - (hb.right - padR);
    if (over > worst.over) worst = { over: Math.round(over * 10) / 10, sel: String(el.className || el.tagName), text: (el.textContent || '').trim().slice(0, 24) };
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'visible') {
      spill.push({ sel: String(el.className || el.tagName), text: (el.textContent || '').trim().slice(0, 24), d: el.scrollWidth - el.clientWidth });
    }
  });
  var lane = document.querySelector('#zp-lanes .zp-lane');
  var l2 = lane && lane.querySelector('.zp-lane-right');
  var pill = lane && lane.querySelector('.zp-lane-swarm');
  var name = lane && lane.querySelector('.zp-lane-name');
  var spark = lane && lane.querySelector('.zp-lane-spark');
  var mrow = document.querySelector('#zprism-hud .zp-mrow');
  return {
    cssW: cs.width, box: cs.boxSizing, rectW: Math.round(hb.width), rectH: Math.round(hb.height),
    varW: hud.style.getPropertyValue('--zp-hud-w') || '(unset)',
    cls: hud.className, leaves: n, worst: worst, spill: spill,
    lanes: document.querySelectorAll('#zp-lanes .zp-lane').length,
    twoLine: Boolean(l2), laneH: lane ? Math.round(lane.getBoundingClientRect().height) : 0,
    nameClipped: name ? name.scrollWidth > name.clientWidth + 1 : null,
    l2VsPill: (l2 && pill) ? Math.round((l2.getBoundingClientRect().right - pill.getBoundingClientRect().right) * 10) / 10 : null,
    sparkW: spark ? Math.round(spark.getBoundingClientRect().width) : null,
    chips: mrow ? mrow.children.length : 0,
    chipNowrap: (mrow && mrow.firstElementChild) ? getComputedStyle(mrow.firstElementChild).whiteSpace : null,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    hudBg: cs.backgroundColor,
    scheme: matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark',
  };
})()`;

const shot = async (file) => {
  const clip = (await ev(`(function(){
    var h = document.getElementById('zprism-hud'); if (!h) return null;
    var r = h.getBoundingClientRect();
    return { x: Math.max(0, r.left + scrollX - 6), y: Math.max(0, r.top + scrollY - 6),
             width: r.width + 12, height: r.height + 12, scale: 2 };
  })()`)).value;
  if (!clip) return 0;
  const res = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip });
  const buf = Buffer.from(res.result.data, 'base64');
  writeFileSync(join(rootDir, 'logs', file), buf);
  return buf.length;
};

/* ---- 0. generation must be pinned before anything else ----------------- */
const gen = (await ev(`(function(){ var z = window.__zprism; return z ? { v: z.version, hash: z.hash } : null; })()`)).value;
check(
  `live renderer runs the boot.js under test (v${BOOT_VERSION} #${BOOT_HASH})`,
  !!gen && gen.hash === BOOT_HASH && gen.v === BOOT_VERSION,
  gen ? `live is ${gen.v}#${gen.hash} — run ./app/prismctl resume and re-run` : 'window.__zprism missing — payload not mounted',
);
if (!results[results.length - 1].ok) {
  console.log('\nHARD STOP: assertions on a stale generation prove nothing (AGENTS.md 活体铁律 0).');
  await c.close();
  process.exit(1);
}

/* ---- 1. snapshot the user's state exactly as found --------------------- */
const snap = (await ev(`(function(){
  var hud = document.getElementById('zprism-hud'), z = window.__zprism;
  return {
    cls: hud ? hud.className : null,
    hudWidth: z && z.settings && z.settings.hudWidth ? z.settings.hudWidth() : null,
    scheme: matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark',
    hasLease: !!window.__zprismTestLease,
  };
})()`)).value;
check('HUD + hudWidth + scheme snapshotted for clean restore',
  !!snap && typeof snap.cls === 'string' && typeof snap.hudWidth === 'number', snap);

const leaseJs = (ttlMs = 180_000) => `window.__zprismTestLease = { owner: 'uitest-v22', until: Date.now() + ${ttlMs} }; 'leased'`;
const releaseLeaseJs = `try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; } 'released'`;

/* ---- 1b. clone the page's own live data object BEFORE the lease.
 * The lease is precisely what the daemon honours to stop pushing
 * (daemon.mjs TEST_LEASE_EXPR), so a suite that leases first can never wait
 * its way to `__zprism.data`: after a sibling's UNMOUNT + re-boot
 * (uitest-v21) the fresh mount is data-null until the next `pushData` tick
 * (≤ `dataPushMs`, 60s) — and the lease blocks exactly that tick. Poll
 * unlocked, then lease. */
let liveDataJson = null;
let dataMiss = 'never-probed';
const dataWait0 = Date.now();
await waitFor(async () => {
  const v = (await ev(`(function(){
    var z = window.__zprism;
    if (!z) return { ok: false, miss: 'no-api' };
    if (!z.data) return { ok: false, miss: 'data-null' };
    if (typeof z.setData !== 'function') return { ok: false, miss: 'no-setData' };
    return { ok: true, json: JSON.stringify(z.data), keys: Object.keys(z.data).length };
  })()`)).value;
  if (!v || !v.ok) { dataMiss = (v && v.miss) || 'unreadable'; return false; }
  liveDataJson = v.json;
  return true;
}, 75000);
console.log(`precondition: live __zprism.data cloned in ${Date.now() - dataWait0}ms${liveDataJson ? ` (${liveDataJson.length}B)` : ` — last miss: ${dataMiss}`}`);

try {
  await ev(leaseJs());
  // expand whatever the user left the HUD in for the duration of the probes
  await ev(`(function(){ var h = document.getElementById('zprism-hud'); if (h) { h.classList.remove('zp-hidden'); h.classList.remove('zp-gone'); } return 'expanded'; })()`);
  await sleep(500);

  /* ---- 2. panel is a fixed box with the as-found width ----------------- */
  const m0 = (await ev(MEASURE)).value;
  check(`panel is a fixed ${snap.hudWidth}px border-box box (no shrink-to-fit)`,
    !!m0 && m0.box === 'border-box' && m0.cssW === `${snap.hudWidth}px` && m0.rectW === snap.hudWidth, m0);
  check('nothing on the live panel crosses its inner right edge',
    !!m0 && m0.worst.over <= 0.5, m0 && m0.worst);
  check('no leaf paints past its own box: every layout overflow is clipped',
    !!m0 && Array.isArray(m0.spill) && m0.spill.length === 0, m0 && m0.spill);
  if (m0 && m0.chips > 0) {
    check('model row renders atomic nowrap chips on live data',
      m0.chipNowrap === 'nowrap' && m0.chips >= 1, m0 && { chips: m0.chips, chipNowrap: m0.chipNowrap });
  } else {
    console.log('SKIP  model chips (declared): live usage has no model rows today, nothing to wrap');
  }

  /* ---- 3. manufacture the generating-lane state (来源真: the page's own
   * data object, cloned pre-lease in §1b — re-cloning under the lease is
   * structurally impossible, since the lease is what pauses pushes). */
  let laneFixture = null;
  if (liveDataJson) {
    laneFixture = (await ev(`(function(){
    var z = window.__zprism;
    if (!z || typeof z.setData !== 'function') return { api: false, miss: 'api-lost-after-lease' };
    var d = JSON.parse(${JSON.stringify(liveDataJson)});
    var now = Date.now();
    var mk = function (id, title, dir, run, tot, toks) {
      return { sessionId: id, title: title, directory: dir, updated: now - 1000, requests: 9,
        generating: true, subagentCount: tot, subagentRunning: run, subagentTokens: toks, subagentActive: true,
        speed: { sessionId: id, sessionAvgTps: 190.5, lastTps: 200, lastTtftMs: 900, peakTps: 220, sampleCount: 2,
          mainOutTokens: 92078, mainReqCount: 132,
          recent: [{ idx: 1, tps: 181, out: 380, ttftMs: 900, ts: now - 60000 }, { idx: 2, tps: 200, out: 400, ttftMs: 900, ts: now - 1000 }] } };
    };
    d.catalog = { sessions: [
      mk('uitest_v22_lane_a', '活体回归：蜂群泳道两行布局与右边界溢出', '/tmp/uitest-v22', 11, 12, 1234567),
      mk('uitest_v22_lane_b', 'glm coding plan peak badge 峰谷倍率与重置卡', '/tmp', 3, 5, 987654),
    ], truncated: false, windowMs: 86400000 };
    d.ts = now;
    z.setData(d);
    return { api: true, sessions: d.catalog.sessions.length, carriedUsage: !!d.usage };
  })()`)).value;
  }
  check('lane fixture injected from the page\'s own live data object',
    !!(laneFixture && laneFixture.api === true), laneFixture || { miss: dataMiss });
  await sleep(400);

  const m1 = (await ev(MEASURE)).value;
  const landed = !!m1 && m1.lanes === 2 && m1.twoLine === true;
  if (!landed) {
    check('manufactured lane state landed', false, 'not evaluated — state never manufactured (see MEASURE below)');
    console.log('   measured:', JSON.stringify(m1));
  } else {
    check('manufactured lane state landed (2 generating lanes)', true);
    check('live lane renders two lines with the title ellipsized by CSS',
      m1.laneH > 26 && m1.nameClipped === true, m1 && { laneH: m1.laneH, nameClipped: m1.nameClipped });
    check('lane line 2 numbers sit on the same right edge as the line 1 swarm pill',
      m1.l2VsPill !== null && Math.abs(m1.l2VsPill) <= 1, m1 && { l2VsPill: m1.l2VsPill });
    check('lane line 2 keeps a real sparkline width', m1.sparkW >= 22, m1 && { sparkW: m1.sparkW });
    check('wide live lanes cross no right edge', m1.worst.over <= 0.5, m1 && m1.worst);
    check('wide live lanes: no leaf paints past its own box (every layout overflow clipped)',
      Array.isArray(m1.spill) && m1.spill.length === 0, m1 && m1.spill);
  }
  const darkBytes = landed ? await shot('hud-dark.png') : 0;
  if (landed) check('dark bitmap captured', darkBytes > 3000, { darkBytes });

  /* ---- 4. light scheme, manufactured the sanctioned way ---------------- */
  if (landed) {
    await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await sleep(1200);
    const mL = (await ev(MEASURE)).value;
    check('light scheme really landed (computed background differs from the dark baseline)',
      !!mL && mL.scheme === 'light' && (mL.bodyBg !== m0.bodyBg || mL.hudBg !== m0.hudBg),
      mL && { scheme: mL.scheme, hudBg: mL.hudBg.slice(0, 24), darkHudBg: m0.hudBg.slice(0, 24) });
    check('light mode: two-line lanes still inside the panel with zero spill',
      !!mL && mL.lanes === 2 && mL.twoLine === true && mL.worst.over <= 0.5, mL && mL.worst);
    check('light mode: no leaf paints past its own box either',
      !!mL && Array.isArray(mL.spill) && mL.spill.length === 0, mL && mL.spill);
    const lightBytes = await shot('hud-light.png');
    check('light bitmap differs from the dark bitmap (not a stale frame)',
      lightBytes > 3000 && lightBytes !== darkBytes, { darkBytes, lightBytes });
    await c.send('Emulation.setEmulatedMedia', { media: 'screen', features: [] });
    await sleep(600);
    const back = (await ev(`matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'`)).value;
    check('color scheme restored to the value as found', back === snap.scheme, { back, expected: snap.scheme });
  } else {
    console.log('SKIP  light-scheme section (declared): lanes never manufactured, no baseline reused');
  }

  /* ---- 5. hudWidth domain, live, restored to the as-found value -------- */
  const domain = (await ev(`(function(){
    var s = window.__zprism.settings;
    return { lo: s.hudWidth(240), hi: s.hudWidth(360), clamp: s.hudWidth(900), junk: s.hudWidth('abc') };
  })()`)).value;
  check('hudWidth domain live: 240 / 360 pass, 900 clamps to 360, "abc" falls back to 280',
    domain.lo === 240 && domain.hi === 360 && domain.clamp === 360 && domain.junk === 280, domain);
  const mLo = (await ev(`(function(){
    window.__zprism.settings.hudWidth(240);
    var h = document.getElementById('zprism-hud');
    return { cssW: getComputedStyle(h).width, w: Math.round(h.getBoundingClientRect().width) };
  })()`)).value;
  check('hudWidth(240) repaints the live panel to 240px', mLo.cssW === '240px' && mLo.w === 240, mLo);
  await ev(`window.__zprism.settings.hudWidth(${snap.hudWidth})`);
  await sleep(300);
  const mBack = (await ev(MEASURE)).value;
  check(`hudWidth restored to ${snap.hudWidth}px in the renderer`, mBack.rectW === snap.hudWidth, mBack && { rectW: mBack.rectW });
  const pending = (await ev(`(function(){ try { var b = JSON.parse(localStorage.getItem('__zprism-cfg-outbox') || '[]'); return Array.isArray(b) ? b.length : -1; } catch (e) { return -1; } })()`)).value;
  check('the clicks queued real outbox entries (fold happens after the lease)', pending >= 5, { pending });
} finally {
  await c.send('Emulation.setEmulatedMedia', { media: 'screen', features: [] }).catch(() => {});
  await ev(`(function(){ var h = document.getElementById('zprism-hud'); if (h) h.className = ${JSON.stringify(snap.cls || '')}; return 'restored'; })()`).catch(() => {});
  /* A throw anywhere in the width section must not leave the user's panel (and
   * the outbox's last entry) stuck at the probe value: queue the as-found width
   * again while still leased, so the daemon's single fold ends on the user's
   * own value (never a hardcoded 280 — the value is restored AS FOUND). */
  if (snap && typeof snap.hudWidth === 'number') {
    await ev(`(function(){ try { window.__zprism.settings.hudWidth(${snap.hudWidth}); return 'width-restored'; } catch (e) { return 'width-restore-failed'; } })()`).catch(() => {});
  }
  await ev(releaseLeaseJs).catch(() => {});
}

/* ---- 6. after the lease: daemon folds the batch, last value wins ------- */
const cfgOk = await waitFor(async () => {
  try {
    const j = JSON.parse(readFileSync(CONFIG_FILE, 'utf8'));
    return j.hudWidth === snap.hudWidth;
  } catch (e) { return false; }
}, 30_000, 2000);
check(`app/config.json holds hudWidth=${snap.hudWidth} after the daemon folded the batch (last value wins)`, cfgOk,
  cfgOk ? '' : `stuck at ${JSON.stringify((await ev(`(function(){ try { return JSON.parse(localStorage.getItem('__zprism-cfg-outbox')||'[]').length; } catch (e) { return -1; } })()`)).value)} pending entries`);

const cleared = await waitFor(async () => {
  const r = (await ev(`(function(){
    var l = document.getElementById('zp-lanes'), h = document.getElementById('zprism-hud');
    if (!h) return false;
    return { synthetic: l ? /uitest_v22|活体回归/.test(l.textContent || '') : false,
             // the width mirror is checked via the custom property: the HUD is
             // back in the pebble state here, where the box is width:auto
             widthVar: h.style.getPropertyValue('--zp-hud-w') };
  })()`)).value;
  return r && r.synthetic === false && r.widthVar === `${snap.hudWidth}px`;
}, 90_000, 3000);
check('synthetic lanes overwritten by the next real daemon push (zero residue)', cleared);

const hudCls = (await ev(`(function(){ var h = document.getElementById('zprism-hud'); return h ? h.className : null; })()`)).value;
check('HUD left in the state as found', hudCls === snap.cls, { hudCls, expected: snap.cls });

await c.close();
const passed = results.filter((r) => r.ok).length;
console.log(`\nSUMMARY: ${passed}/${results.length} PASS`);
console.log(`artifacts: ${join(rootDir, 'logs')}/hud-dark.png hud-light.png`);
process.exit(passed === results.length ? 0 : 1);
