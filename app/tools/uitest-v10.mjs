#!/usr/bin/env node
// uitest-v10.mjs — drive the injected prism payload (v0.10.x) over CDP and
// verify Phase 1 (telemetry UI) & Phase 2 (reset-card pill + peak multiplier
// badges) against the LIVE renderer:
//   - payload version & getSpeed/setSpeed/getReset/setReset/peak APIs
//   - HUD compact speed row hidden (zero height / zero DOM) when no valid samples
//   - HUD compact speed row renders `68.4 t/s · TTFT 1.2s` with valid speed data
//   - Context vial popover renders avg speed / last turn / TTFT rows
//   - Subagent breakdown row hidden when subagentTokens == 0, shown with active
//     indicator dot when subagentActive == true and dot cleared when false
//   - Live setData() updates an already-open popover in place
//   - HUD reset-card pill (#zp-reset-pill) hidden when empty/null, renders `↺ 3`
//     with expiry tooltip when available > 0
//   - Model selector peak/off-peak badges ([data-zprism-peak]) render reference
//     multipliers, flip between off-peak & peak windows, follow theme tokens,
//     obey enabled=false, and leave zero residue on UNMOUNT
//   - Unmount + re-boot cleanliness (no duplicate HUD/popover/styles/badges)
// Acquires __zprismTestLease and snapshots/restores original data/ctx/speed/reset/theme.
// Env: ZPRISM_TEST_PORT, ZPRISM_TEST_ROOT.
import { join } from 'node:path';
import { readFileSync, mkdirSync } from 'node:fs';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';
import { readStampedBoot } from './boot-stamp.mjs';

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

const BOOT = readStampedBoot(new URL('../payload/boot.js', import.meta.url));
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
const daemonSrc = readFileSync(new URL('../daemon.mjs', import.meta.url), 'utf8');
const umMatch = /const UNMOUNT_SNIPPET =([\s\S]*?);\s*const PORT_FILE/.exec(daemonSrc);
if (!umMatch) { console.error('cannot extract UNMOUNT_SNIPPET from daemon.mjs'); process.exit(1); }
const UNMOUNT = new Function('return (' + umMatch[1].trim() + ')')();

const leaseJs = (ttlMs = 90_000) => `window.__zprismTestLease = { owner: 'uitest-v10', until: Date.now() + ${ttlMs} }; 'leased'`;
const releaseLeaseJs = `try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; } 'released'`;

// Snapshot live state BEFORE taking over so we restore cleanly
const snap = (await ev('(function(){ var a = window.__zprism; if (!a) return null; var h = document.getElementById("zprism-hud"); return { data: a.data || null, ctx: a.getContext ? a.getContext() : null, speed: a.getSpeed ? a.getSpeed() : null, reset: a.getReset ? a.getReset() : null, scopes: a.getScopes ? a.getScopes() : null, lang: a.getLang ? a.getLang() : null, quotaMode: a.getQuotaMode ? a.getQuotaMode() : null, peak: a.peak && a.peak.state ? a.peak.state() : null, hidden: !!(h && h.classList.contains("zp-hidden")), collapsed: !!(h && h.classList.contains("zp-collapsed")), gone: !!(h && h.classList.contains("zp-gone")) }; })()')).value;

try {
  await ev(leaseJs());

  // 1. version & API presence
  {
    const r = await ev('(function(){ var a = window.__zprism; return a ? { ver: a.version, hasGet: typeof a.getSpeed === "function", hasSet: typeof a.setSpeed === "function", hasGetReset: typeof a.getReset === "function", hasSetReset: typeof a.setReset === "function", hasPeak: !!(a.peak && typeof a.peak.configure === "function" && typeof a.peak.state === "function") } : null; })()');
    const ok = r.value && r.value.ver === BOOT_VERSION && r.value.hasGet && r.value.hasSet && r.value.hasGetReset && r.value.hasSetReset && r.value.hasPeak;
    check(`payload v${BOOT_VERSION} exposes speed, reset & peak APIs`, !!ok, JSON.stringify(r.value ?? r.error));
  }

  // Ensure HUD is visible, expanded & in default EN/used mode for v10 assertions.
  // zp-gone is the third axis (settings-center vanish → CSS display:none);
  // clearing inline style cannot undo it, and a vanished HUD measures 0 height.
  await ev('(function(){ var h = document.getElementById("zprism-hud"); if (h) { h.style.display = ""; h.classList.remove("zp-collapsed", "zp-hidden", "zp-gone"); } var a = window.__zprism; if (a && a.setLang) a.setLang("en"); if (a && a.setQuotaMode) a.setQuotaMode("used"); })()');

  // v0.11 session-following guard drops setData({ ctx/speed }) whose sessionId
  // disagrees with the live pane's data-session-id — scope synthetic fixtures
  // to the focused pane's session id when present
  const TEST_SID = (await ev('window.__zprism && window.__zprism.getSessionId ? window.__zprism.getSessionId() : null')).value || 'sess-v10';

  const BASE_CTX = {
    sessionId: TEST_SID,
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
      sessionId: TEST_SID,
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
    sessionId: TEST_SID,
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
    await ev('(function(){ var pop = document.getElementById("zprism-vial-pop"); if (pop && pop.style.display === "block") return; document.getElementById("zp-vd-ring").click(); })()');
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

    // Phase B.2: 240x48 Bezier sparkline + hover crosshair + peakTps + cacheAnomaly warning pill
    const nowTs = Date.now();
    await ev(`window.__zprism.setSpeed(${JSON.stringify({
      ...WITH_SUB_ACTIVE,
      subagentActive: false,
      peakTps: 81.4,
      recent: [
        { idx: 1, tps: 54.2, out: 320, ttftMs: 920, ts: nowTs - 40_000 },
        { idx: 2, tps: 68.4, out: 410, ttftMs: 810, ts: nowTs - 30_000 },
        { idx: 3, tps: 81.4, out: 540, ttftMs: 650, ts: nowTs - 20_000 },
        { idx: 4, tps: 72.1, out: 480, ttftMs: 450, ts: nowTs },
      ],
      cacheAnomaly: { kind: 'cleared', prevHit: 82, curHit: 0, gapSec: 42 },
    })})`);
    await sleep(150);
    const rPb = await ev(`(function(){
      var pop = document.getElementById('zprism-vial-pop');
      var svg = pop.querySelector('#zp-v-spark-svg');
      var warn = pop.querySelector('#zp-v-cache-warn');
      var peak = pop.querySelector('[data-zp-metric="peak-tps"] .zp-val');
      var hoverOk = false, hoverInfo = '';
      if (svg) {
        var rect = svg.getBoundingClientRect();
        svg.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: rect.left + rect.width * 0.66, clientY: rect.top + rect.height * 0.5 }));
        var xh = pop.querySelector('#zp-v-xhair');
        var inf = pop.querySelector('#zp-v-spark-info');
        hoverInfo = inf ? inf.textContent : '';
        hoverOk = !!(xh && xh.style.display !== 'none' && /#3 · 81\\.4 t\\/s/.test(hoverInfo));
        svg.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
      }
      return {
        hasSvg: !!svg,
        vb: svg ? svg.getAttribute('viewBox') : null,
        par: svg ? svg.getAttribute('preserveAspectRatio') : null,
        peak: peak ? peak.textContent : null,
        hasWarn: !!warn,
        warnTitle: warn ? warn.title : null,
        hoverOk: hoverOk,
        hoverInfo: hoverInfo,
      };
    })()`);
    const okPb = rPb.value && rPb.value.hasSvg && rPb.value.vb === '0 0 240 48' &&
      rPb.value.par === 'xMidYMid meet' && rPb.value.peak === '81.4 t/s' &&
      rPb.value.hasWarn && /82% → 0%/.test(rPb.value.warnTitle || '') && rPb.value.hoverOk;
    check('Phase B: vial popover renders Bezier sparkline, hover crosshair, peak TPS & cacheAnomaly pill', !!okPb, JSON.stringify(rPb.value ?? rPb.error));
    await shot('v10-vial-pop-phaseb');

    // Close popover
    await ev('document.getElementById("zp-vd-ring").click()');
    await sleep(120);
  }

  // 6. Phase 2.1: HUD reset-card pills (zero render when empty/null; per-period placement on 5H / WEEK)
  {
    await ev(`window.__zprism.setReset(null)`);
    await sleep(100);
    const rNull = await ev('({ count: document.querySelectorAll("#zprism-hud .zp-reset-pill").length, api: window.__zprism.getReset() })');
    await ev(`window.__zprism.setReset(${JSON.stringify({ fiveHour: 0, weekly: 0, total: 0, nearestExpireAt: null, fiveHourNearestExpireAt: null, weeklyNearestExpireAt: null })})`);
    await sleep(100);
    const rZero = await ev('({ count: document.querySelectorAll("#zprism-hud .zp-reset-pill").length, api: window.__zprism.getReset() })');
    const okHidden = rNull.value?.count === 0 && rZero.value?.count === 0;
    check('reset pills zero-rendered when null or total == 0', !!okHidden, JSON.stringify({ rNull: rNull.value, rZero: rZero.value }));

    // Week-only resets must attach ONLY to WEEK row, NEVER to 5H row
    const expWeek = new Date('2026-12-21T23:59:00+08:00').getTime();
    await ev(`window.__zprism.setReset(${JSON.stringify({ fiveHour: 0, weekly: 3, total: 3, nearestExpireAt: expWeek, fiveHourNearestExpireAt: null, weeklyNearestExpireAt: expWeek })})`);
    await sleep(120);
    const rWeekOnly = await ev(`(function(){
      var p5 = document.getElementById("zp-reset-5h");
      var pw = document.getElementById("zp-reset-week");
      var rowOf = function(el){ var lab = el && el.closest(".zp-lab"); return lab ? lab.firstElementChild.firstChild.textContent.trim() : null; };
      return {
        has5h: !!p5,
        week: pw ? { text: pw.textContent, title: pw.title, row: rowOf(pw), color: getComputedStyle(pw).color } : null
      };
    })()`);
    const okWeekOnly = rWeekOnly.value && rWeekOnly.value.has5h === false &&
      rWeekOnly.value.week && rWeekOnly.value.week.row === 'WEEK' &&
      rWeekOnly.value.week.text === '↺ 3' &&
      /(Weekly reset card ×3|周重置卡 3 张)/.test(rWeekOnly.value.week.title) && /2026-12-21/.test(rWeekOnly.value.week.title);
    check('week-only resets render "↺ 3" strictly on WEEK row (5H row untouched)', !!okWeekOnly, JSON.stringify(rWeekOnly.value ?? rWeekOnly.error));
    await shot('v10-hud-reset-week-only');

    // Both 5H and WEEK resets render on their respective rows with independent expiry tooltips
    const exp5h = new Date('2026-12-10T18:00:00+08:00').getTime();
    await ev(`window.__zprism.setReset(${JSON.stringify({ fiveHour: 1, weekly: 2, total: 3, nearestExpireAt: exp5h, fiveHourNearestExpireAt: exp5h, weeklyNearestExpireAt: expWeek })})`);
    await sleep(120);
    const rBoth = await ev(`(function(){
      var p5 = document.getElementById("zp-reset-5h");
      var pw = document.getElementById("zp-reset-week");
      var rowOf = function(el){ var lab = el && el.closest(".zp-lab"); return lab ? lab.firstElementChild.firstChild.textContent.trim() : null; };
      return {
        p5: p5 ? { text: p5.textContent, title: p5.title, row: rowOf(p5) } : null,
        pw: pw ? { text: pw.textContent, title: pw.title, row: rowOf(pw) } : null
      };
    })()`);
    const okBoth = rBoth.value &&
      rBoth.value.p5 && rBoth.value.p5.row === '5H' && rBoth.value.p5.text === '↺ 1' && /2026-12-10/.test(rBoth.value.p5.title) &&
      rBoth.value.pw && rBoth.value.pw.row === 'WEEK' && rBoth.value.pw.text === '↺ 2' && /2026-12-21/.test(rBoth.value.pw.title);
    check('mixed 5H + WEEK resets attach to respective rows with independent expiry tips', !!okBoth, JSON.stringify(rBoth.value ?? rBoth.error));
    await shot('v10-hud-reset-pill');

    await ev(`window.__zprism.setReset(null)`);
    await sleep(80);
    const rGone = await ev('document.querySelectorAll("#zprism-hud .zp-reset-pill").length');
    check('clearing reset status removes all reset pills cleanly', rGone.value === 0, JSON.stringify(rGone.value));
  }

  // 7. Phase 2.2: Model selector peak/off-peak multiplier badges + theme tracking
  {
    const openModelPanel = async () => {
      await ev(`(function(){
        if (document.querySelector('[data-testid="composer-model-panel"]')) return 'already-open';
        var t = document.querySelector('[data-testid="chat-model-select-trigger"]');
        if (!t) return 'no-trigger';
        var r = t.getBoundingClientRect();
        var o = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
        t.dispatchEvent(new PointerEvent('pointerdown', o));
        t.dispatchEvent(new PointerEvent('pointerup', o));
        t.dispatchEvent(new MouseEvent('click', o));
        return 'opened';
      })()`);
      await sleep(300);
    };
    const closeModelPanel = async () => {
      await ev(`(function(){
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
        return !document.querySelector('[data-testid="composer-model-panel"]');
      })()`);
      await sleep(200);
    };
    const readBadges = () => ev(`(function(){
      var panel = document.querySelector('[data-testid="composer-model-panel"]');
      if (!panel) return { open: false, badges: [] };
      var badges = [].slice.call(panel.querySelectorAll('[data-zprism-peak]')).map(function(b){
        var row = b.closest('[role="option"]');
        return {
          testid: row ? row.getAttribute('data-testid') : null,
          text: b.textContent,
          period: b.getAttribute('data-zp-period'),
          title: b.title,
          color: getComputedStyle(b).color
        };
      });
      return { open: true, badges: badges };
    })()`);

    const tOffPeak = new Date('2026-12-01T13:59:00+08:00').getTime();
    const tPeak = new Date('2026-12-01T14:30:00+08:00').getTime();

    await ev(`window.__zprism.setTheme("prism")`);
    await ev(`window.__zprism.peak.configure({ enabled: true, limitType: "CREDIT_LIMIT", nowMs: ${tOffPeak} })`);
    await openModelPanel();
    /* Declared precondition (same pattern as uitest-v22's model-chips skip):
     * the pill fixture anchors on the native GLM-5.4 / GLM-5.3-Flash rows. When
     * ZCode is routed through a custom gateway (e.g. magpie/**) the panel holds
     * no such rows, so the pills are correctly absent — declare that instead of
     * reporting a product red (measured 2026-12-08: 74 custom rows, zero native). */
    const rowIds = (await ev(`(function(){ var p = document.querySelector('[data-testid="composer-model-panel"]'); if (!p) return []; return [].slice.call(p.querySelectorAll('[role="option"][data-testid^="chat-model-select-item-"]')).map(function (r) { return r.getAttribute('data-testid'); }); })()`)).value || [];
    const hasAnchor = /GLM-5\.4/i.test(rowIds.join('|')) && /GLM-5\.3-Flash/i.test(rowIds.join('|'));
    const pcheck = (name, okCond, detail) => {
      if (hasAnchor) return check(name, okCond, detail);
      console.log(`SKIP  ${name} (declared): live model list has no GLM-5.4/GLM-5.3-Flash row to anchor a pill`);
    };
    const offRes = await readBadges();
    const has54Off = (offRes.value?.badges || []).some((b) => /GLM-5\.4/i.test(b.testid || '') && b.text === '2.3/8' && b.period === 'offpeak' && /参考消耗.*非高峰.*缓存 0\.55/.test(b.title || ''));
    const hasFlashOff = (offRes.value?.badges || []).some((b) => /GLM-5\.3-Flash/i.test(b.testid || '') && b.text === '0.58/2' && b.period === 'offpeak' && /限时5折/.test(b.title || ''));
    pcheck('model panel renders credit off-peak pills (2.3/8 / 0.58/2)', !!(offRes.value?.open && has54Off && hasFlashOff), JSON.stringify(offRes.value));
    await shot('v10-model-panel-offpeak');

    // Theme following: prism -> ember shifts off-peak badge color (--color-brand)
    const prismColor = offRes.value?.badges?.[0]?.color || '';
    await ev(`window.__zprism.setTheme("ember")`);
    await sleep(150);
    const emberRes = await readBadges();
    const emberColor = emberRes.value?.badges?.[0]?.color || '';
    pcheck('off-peak badge color follows theme --color-brand (prism → ember)', Boolean(prismColor && emberColor && prismColor !== emberColor), JSON.stringify({ prismColor, emberColor }));

    // Flip to peak window while panel stays open
    await ev(`window.__zprism.peak.configure({ enabled: true, nowMs: ${tPeak} })`);
    await sleep(150);
    const peakRes = await readBadges();
    const has54Peak = (peakRes.value?.badges || []).some((b) => /GLM-5\.4/i.test(b.testid || '') && b.text === '4.6/16' && b.period === 'peak' && /参考消耗.*高峰.*缓存 1\.1/.test(b.title || ''));
    const hasFlashPeak = (peakRes.value?.badges || []).some((b) => /GLM-5\.3-Flash/i.test(b.testid || '') && b.text === '1.15/4' && b.period === 'peak');
    pcheck('model panel flips to credit peak pills live (4.6/16 / 1.15/4)', !!(has54Peak && hasFlashPeak), JSON.stringify(peakRes.value));
    await shot('v10-model-panel-peak');

    // Legacy limitType fallback switches open panel live to V2 multipliers
    await ev(`window.__zprism.peak.configure({ limitType: "TOKENS_LIMIT", nowMs: ${tOffPeak} })`);
    await sleep(100);
    const legRes = await readBadges();
    const has54Leg = (legRes.value?.badges || []).some((b) => /GLM-5\.4/i.test(b.testid || '') && b.text === '0.67×' && /历史套餐/.test(b.title || ''));
    const hasFlashLeg = (legRes.value?.badges || []).some((b) => /GLM-5\.3-Flash/i.test(b.testid || '') && b.text === '0.20×');
    pcheck('legacy limitType switches open panel to V2 multipliers (0.67× / 0.20×)', !!(has54Leg && hasFlashLeg), JSON.stringify(legRes.value));
    await ev(`window.__zprism.peak.configure({ limitType: "CREDIT_LIMIT" })`);

    // Disable peakBadge -> zero badges
    await ev(`window.__zprism.peak.configure({ enabled: false })`);
    await sleep(100);
    const offCfg = await readBadges();
    check('peak.configure({ enabled: false }) removes all [data-zprism-peak] badges', (offCfg.value?.badges || []).length === 0, JSON.stringify(offCfg.value));

    // Re-enable before UNMOUNT check so UNMOUNT proves cleanup while panel is open
    await ev(`window.__zprism.peak.configure({ enabled: true, nowMs: null })`);
    await sleep(120);
    const beforeUm = await readBadges();
    pcheck('re-enabling peakBadge re-injects badges in open model panel', (beforeUm.value?.badges || []).length > 0, JSON.stringify(beforeUm.value?.badges?.length));

    // 8. Unmount + re-boot leaves zero residue (including #zprism-peak-style & [data-zprism-peak])
    await ev(UNMOUNT);
    await sleep(120);
    const cleared = await ev('({ api: !!window.__zprism, hud: document.querySelectorAll("#zprism-hud").length, pop: document.querySelectorAll("#zprism-vial-pop").length, sp: document.querySelectorAll("#zp-speed").length, peakStyle: document.querySelectorAll("#zprism-peak-style").length, peakBadges: document.querySelectorAll("[data-zprism-peak]").length })');
    const okCleared = cleared.value && !cleared.value.api && cleared.value.hud === 0 && cleared.value.pop === 0 && cleared.value.sp === 0 && cleared.value.peakStyle === 0 && cleared.value.peakBadges === 0;
    check('UNMOUNT clears HUD, popover, speed row, peak style & peak badges completely', !!okCleared, JSON.stringify(cleared.value ?? cleared.error));

    await closeModelPanel();

    await ev(BOOT);
    await sleep(250);
    const rebooted = await ev('({ ver: window.__zprism && window.__zprism.version, hud: document.querySelectorAll("#zprism-hud").length, style: document.querySelectorAll("#zprism-hud-style").length, peakStyle: document.querySelectorAll("#zprism-peak-style").length, hasGet: typeof (window.__zprism && window.__zprism.getSpeed) === "function", hasPeak: !!(window.__zprism && window.__zprism.peak) })');
    const okReboot = rebooted.value && rebooted.value.ver === BOOT_VERSION && rebooted.value.hud === 1 && rebooted.value.style === 1 && rebooted.value.peakStyle === 1 && rebooted.value.hasGet && rebooted.value.hasPeak;
    check('fresh re-boot mounts cleanly with single HUD, peak style & APIs', !!okReboot, JSON.stringify(rebooted.value ?? rebooted.error));
  }
} finally {
  // Restore original live state and release lease
  try {
    await ev('document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, pointerType: "mouse", isPrimary: true }));');
    if (snap) {
      if (snap.scopes) {
        await ev(`window.__zprism && (window.__zprism.setScopeTheme("dark", ${JSON.stringify(snap.scopes.dark)}), window.__zprism.setScopeTheme("light", ${JSON.stringify(snap.scopes.light)}))`);
      }
      if (snap.peak) {
        await ev(`window.__zprism && window.__zprism.peak && window.__zprism.peak.configure({ enabled: ${JSON.stringify(snap.peak.enabled)}, rules: ${JSON.stringify(snap.peak.rules)}, limitType: ${JSON.stringify(snap.peak.limitType ?? null)}, nowMs: null })`);
      }
      if (snap.lang) await ev(`window.__zprism && window.__zprism.setLang && window.__zprism.setLang(${JSON.stringify(snap.lang)})`);
      if (snap.quotaMode) await ev(`window.__zprism && window.__zprism.setQuotaMode && window.__zprism.setQuotaMode(${JSON.stringify(snap.quotaMode)})`);
      if (snap.data) await ev(`window.__zprism && window.__zprism.setData(${JSON.stringify({ ...snap.data, speed: snap.speed, reset: snap.reset })})`);
      else if (snap.ctx) await ev(`window.__zprism && window.__zprism.setContext(${JSON.stringify(snap.ctx)})`);
      if (snap.gone) await ev('var h = document.getElementById("zprism-hud"); if (h) h.classList.add("zp-gone");');
      if (snap.hidden) await ev('window.__zprism && window.__zprism.hide && window.__zprism.hide();');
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
