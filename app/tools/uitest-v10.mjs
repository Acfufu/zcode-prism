#!/usr/bin/env node
// uitest-v10.mjs — drive the injected prism payload (v0.10.0) over CDP and
// verify Phase 1 telemetry UI & API against the LIVE renderer:
//   - payload version & window.__zprism.getSpeed() / setSpeed() API
//   - HUD compact speed row hidden (zero height / zero DOM) when no valid samples
//   - HUD compact speed row renders `68.4 t/s · TTFT 1.2s` with valid speed data
//   - Context vial popover renders avg speed / last turn / TTFT rows
//   - Subagent breakdown row hidden when subagentTokens == 0, shown with active
//     indicator dot when subagentActive == true and dot cleared when false
//   - Live setData() updates an already-open popover in place
//   - Unmount + re-boot cleanliness (no duplicate HUD/popover/styles)
// Acquires __zprismTestLease and snapshots/restores original data/ctx/speed.
// Env: ZPRISM_TEST_PORT, ZPRISM_TEST_ROOT.
import { join } from 'node:path';
import { readFileSync, mkdirSync } from 'node:fs';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it10';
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
const ev = (expr) => c.evalJson(expr);
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));

const BOOT = readFileSync(new URL('../payload/boot.js', import.meta.url), 'utf8');
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
const daemonSrc = readFileSync(new URL('../daemon.mjs', import.meta.url), 'utf8');
const umMatch = /const UNMOUNT_SNIPPET =([\s\S]*?);\s*const PORT_FILE/.exec(daemonSrc);
if (!umMatch) { console.error('cannot extract UNMOUNT_SNIPPET from daemon.mjs'); process.exit(1); }
const UNMOUNT = new Function('return (' + umMatch[1].trim() + ')')();

const leaseJs = (ttlMs = 90_000) => `window.__zprismTestLease = { owner: 'uitest-v10', until: Date.now() + ${ttlMs} }; 'leased'`;
const releaseLeaseJs = `try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; } 'released'`;

// Snapshot live state BEFORE taking over so we restore cleanly
const snap = (await ev('(function(){ var a = window.__zprism; if (!a) return null; return { data: a.data || null, ctx: a.getContext ? a.getContext() : null, speed: a.getSpeed ? a.getSpeed() : null, hidden: (document.getElementById("zprism-hud") && document.getElementById("zprism-hud").style.display === "none") || false, collapsed: !!(document.getElementById("zprism-hud") && document.getElementById("zprism-hud").classList.contains("zp-collapsed")) }; })()')).value;

try {
  await ev(leaseJs());

  // 1. version & API presence
  {
    const r = await ev('(function(){ var a = window.__zprism; return a ? { ver: a.version, hasGet: typeof a.getSpeed === "function", hasSet: typeof a.setSpeed === "function" } : null; })()');
    const ok = r.value && r.value.ver === BOOT_VERSION && r.value.hasGet && r.value.hasSet;
    check(`payload v${BOOT_VERSION} exposes getSpeed/setSpeed API`, !!ok, JSON.stringify(r.value ?? r.error));
  }

  // Ensure HUD is visible & expanded for layout assertions
  await ev('(function(){ var h = document.getElementById("zprism-hud"); if (h) { h.style.display = ""; h.classList.remove("zp-collapsed"); } })()');

  const BASE_CTX = {
    sessionId: 'sess-v10',
    model: 'GLM-5.3-Flash',
    input: 120000,
    output: 12000,
    cacheRead: 110000,
    cacheWrite: 1500,
    tokens: 132000,
    capacity: 1048576,
    at: Date.now(),
  };
  const BASE_DATA = {
    quota: {
      fiveHour: { used: 18, limit: 100, resetAt: Date.now() + 7200_000 },
      weekly: { used: 42, limit: 500, resetAt: Date.now() + 86400_000 },
    },
    usage: {
      requests: 12,
      tokensIn: 240000,
      tokensOut: 18500,
      cacheRead: 210000,
      cacheWrite: 3000,
      models: [{ model: 'GLM-5.3-Flash', count: 12, output: 18500 }],
    },
    ctx: BASE_CTX,
    speed: {
      sessionId: 'sess-v10',
      sessionAvgTps: null,
      lastTps: null,
      lastTtftMs: null,
      sampleCount: 0,
      subagentTokens: 0,
      subagentActive: false,
    },
  };

  // 2. Empty speed (sampleCount=0) -> HUD speed row absent, zero height
  let heightWithoutSpeed = 0;
  {
    await ev(`window.__zprism.setData(${JSON.stringify(BASE_DATA)})`);
    await sleep(150);
    const r = await ev('(function(){ var row = document.getElementById("zp-speed"); var hud = document.getElementById("zprism-hud"); return { hasRow: !!row, h: hud ? Math.round(hud.getBoundingClientRect().height) : 0, sp: window.__zprism.getSpeed() }; })()');
    heightWithoutSpeed = r.value?.h || 0;
    const ok = r.value && r.value.hasRow === false && r.value.sp && r.value.sp.sampleCount === 0;
    check('no valid samples → HUD #zp-speed hidden (not mounted)', !!ok, JSON.stringify(r.value ?? r.error));
  }

  // 3. Valid speed telemetry -> HUD compact line renders `68.4 t/s · TTFT 1.2s`
  const SAMPLE_SPEED = {
    sessionId: 'sess-v10',
    sessionAvgTps: 68.4,
    lastTps: 72.1,
    lastTtftMs: 1200,
    sampleCount: 4,
    subagentTokens: 0,
    subagentActive: false,
  };
  {
    await ev(`window.__zprism.setData(${JSON.stringify({ ...BASE_DATA, speed: SAMPLE_SPEED })})`);
    await sleep(150);
    const r = await ev('(function(){ var row = document.getElementById("zp-speed"); var hud = document.getElementById("zprism-hud"); return { text: row ? row.querySelector(".zp-val").textContent : null, title: row ? row.title : null, rowH: row ? Math.round(row.getBoundingClientRect().height) : 0, h: hud ? Math.round(hud.getBoundingClientRect().height) : 0, api: window.__zprism.getSpeed() }; })()');
    const ok = r.value && r.value.text === '68.4 t/s · TTFT 1.2s' &&
      r.value.api && r.value.api.sessionAvgTps === 68.4 &&
      r.value.rowH > 0 && r.value.rowH <= 28 && r.value.h > heightWithoutSpeed;
    check('valid speed → HUD renders compact single-line "68.4 t/s · TTFT 1.2s"', !!ok, JSON.stringify({ ...r.value, baseH: heightWithoutSpeed }));
    await shot('v10-hud-speed');
  }

  // 4. Context vial popover shows avg speed / last turn / TTFT; omits subagents when 0
  {
    await ev('(function(){ var pop = document.getElementById("zprism-vial-pop"); if (pop && pop.style.display === "block") return; document.getElementById("zprism-vial").click(); })()');
    await sleep(200);
    const r = await ev('(function(){ var pop = document.getElementById("zprism-vial-pop"); if (!pop) return null;' +
      'var g = function(m){ var el = pop.querySelector("[data-zp-metric=\\"" + m + "\\"] .zp-val"); return el ? el.textContent : null; };' +
      'return { display: pop.style.display, avg: g("avg-tps"), last: g("last-tps"), ttft: g("ttft"), sub: g("subagent") }; })()');
    const ok = r.value && r.value.display === 'block' &&
      r.value.avg === '68.4 t/s' && r.value.last === '72.1 t/s' &&
      r.value.ttft === '1.2s' && r.value.sub === null;
    check('vial popover shows avg/last/TTFT and hides subagents when 0', !!ok, JSON.stringify(r.value ?? r.error));
    await shot('v10-vial-pop-speed');
  }

  // 5. Live update on ALREADY-OPEN popover: subagents appear with active dot, then settle
  {
    const WITH_SUB_ACTIVE = { ...SAMPLE_SPEED, lastTtftMs: 450, subagentTokens: 42800, subagentActive: true };
    await ev(`window.__zprism.setData(${JSON.stringify({ ...BASE_DATA, speed: WITH_SUB_ACTIVE })})`);
    await sleep(150);
    const r1 = await ev('(function(){ var pop = document.getElementById("zprism-vial-pop");' +
      'var sub = pop.querySelector("[data-zp-metric=\\"subagent\\"]");' +
      'var ttft = pop.querySelector("[data-zp-metric=\\"ttft\\"] .zp-val");' +
      'return { ttft: ttft ? ttft.textContent : null, subVal: sub ? sub.querySelector(".zp-val").textContent : null, hasDot: !!(sub && sub.querySelector(".zp-v-dot")) }; })()');
    const ok1 = r1.value && r1.value.ttft === '450ms' && r1.value.hasDot === true && /42\.8K/.test(r1.value.subVal || '');
    check('open popover refreshes live: subagent row + active dot + ms TTFT', !!ok1, JSON.stringify(r1.value ?? r1.error));
    await shot('v10-vial-pop-subagent');

    // Flip subagentActive -> false via setSpeed()
    await ev(`window.__zprism.setSpeed(${JSON.stringify({ ...WITH_SUB_ACTIVE, subagentActive: false })})`);
    await sleep(120);
    const r2 = await ev('(function(){ var pop = document.getElementById("zprism-vial-pop");' +
      'var sub = pop.querySelector("[data-zp-metric=\\"subagent\\"]");' +
      'return { subVal: sub ? sub.querySelector(".zp-val").textContent : null, hasDot: !!(sub && sub.querySelector(".zp-v-dot")) }; })()');
    const ok2 = r2.value && r2.value.hasDot === false && r2.value.subVal === '42.8K';
    check('setSpeed() clears active dot while preserving subagent total', !!ok2, JSON.stringify(r2.value ?? r2.error));

    // Close popover
    await ev('document.getElementById("zprism-vial").click()');
    await sleep(120);
  }

  // 6. Unmount + re-boot leaves zero residue and mounts cleanly
  {
    await ev(UNMOUNT);
    await sleep(120);
    const cleared = await ev('({ api: !!window.__zprism, hud: document.querySelectorAll("#zprism-hud").length, pop: document.querySelectorAll("#zprism-vial-pop").length, sp: document.querySelectorAll("#zp-speed").length })');
    const okCleared = cleared.value && !cleared.value.api && cleared.value.hud === 0 && cleared.value.pop === 0 && cleared.value.sp === 0;
    check('UNMOUNT clears HUD, popover, and speed row completely', !!okCleared, JSON.stringify(cleared.value ?? cleared.error));

    await ev(BOOT);
    await sleep(250);
    const rebooted = await ev('({ ver: window.__zprism && window.__zprism.version, hud: document.querySelectorAll("#zprism-hud").length, style: document.querySelectorAll("#zprism-hud-style").length, hasGet: typeof (window.__zprism && window.__zprism.getSpeed) === "function" })');
    const okReboot = rebooted.value && rebooted.value.ver === BOOT_VERSION && rebooted.value.hud === 1 && rebooted.value.style === 1 && rebooted.value.hasGet;
    check('fresh re-boot mounts cleanly with single HUD & getSpeed API', !!okReboot, JSON.stringify(rebooted.value ?? rebooted.error));
  }
} finally {
  // Restore original live state and release lease
  try {
    if (snap) {
      if (snap.data) await ev(`window.__zprism && window.__zprism.setData(${JSON.stringify({ ...snap.data, speed: snap.speed })})`);
      else if (snap.ctx) await ev(`window.__zprism && window.__zprism.setContext(${JSON.stringify(snap.ctx)})`);
      if (snap.hidden) await ev('var h = document.getElementById("zprism-hud"); if (h) h.style.display = "none";');
      if (snap.collapsed) await ev('var h = document.getElementById("zprism-hud"); if (h) h.classList.add("zp-collapsed");');
    }
    await ev('var p = document.getElementById("zprism-vial-pop"); if (p) p.style.display = "none";');
    await ev(releaseLeaseJs);
  } catch {}
  c.close();
}

const passed = results.filter((r) => r.ok).length;
console.log(`\nSUMMARY: ${passed}/${results.length} PASS`);
process.exit(passed === results.length ? 0 : 1);
