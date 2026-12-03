#!/usr/bin/env node
// subagent-telemetry-test.mjs — offline Headless Chrome verification for
// Option C subagent floating detail card, quota exhaustion forecast, and HUD
// today subagent breakdown (docs/design-subagent-telemetry.md §6).
// Usage: node app/tools/subagent-telemetry-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../cdp.mjs';
import { findChrome, chromeHeadlessArgs, isCiEnvironment, rmRf } from './find-chrome.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const DAEMON_SRC = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
const UNMOUNT_MATCH = DAEMON_SRC.match(/const UNMOUNT_SNIPPET =\s*([\s\S]*?);\nconst PORT_FILE/);
if (!UNMOUNT_MATCH) throw new Error('failed to extract UNMOUNT_SNIPPET from daemon.mjs');
const UNMOUNT_SNIPPET = Function(`return (${UNMOUNT_MATCH[1]});`)();

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 10_000, stepMs = 80) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP: headless Chrome binary not found');
  process.exit(0);
}

console.log('Subagent telemetry Option C + quota forecast + HUD today (headless Chrome):');

const SID = 'sess_subtele1-1111-2222-3333-444444444444';
const profile = mkdtempSync(join(tmpdir(), 'zprism-subtele-chrome-'));
let portHttp = 0;
const srv = createServer((req, res) => {
  const html = `<!doctype html><html class="dark">
<head><meta charset="utf-8"><style>
:root{--color-foreground:#e5e5e5;--color-popover:#161616;--color-sidebar:#0a0a0a;--color-brand:#2dd4bf;--color-warning:#f59e0b;--color-destructive:#ef4444;--color-error:#ef4444;--color-success:#22c55e}
body{margin:0;height:100vh;background:#0f0f10}
</style></head>
<body>
<div id="root"></div>
<div data-workspace-shell="true">
  <section data-workspace-conversation-frame="true">
    <div data-testid="v4-session-pane-workspace-main" data-session-id="${SID}" data-session-lifecycle="ready">
      <div data-testid="v4-timeline"></div>
      <div data-testid="v4-composer" style="position:fixed;left:40px;right:40px;bottom:20px;height:60px"></div>
    </div>
  </section>
</div>
</body></html>`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', () => { portHttp = srv.address().port; r(); }));

const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
  `http://127.0.0.1:${portHttp}/index.html`,
]), { stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
chrome.stderr.on('data', (chunk) => { stderr += chunk; });

const now = Date.now();
function makeSub(i, overrides = {}) {
  return {
    sessionId: `sub-${i}`,
    agent: i % 3 === 0 ? 'general-purpose' : (i % 3 === 1 ? 'Explore' : 'lazyzcode:explorer'),
    title: `Task #${i} — inspect module ${i} and report findings`,
    turns: (i % 5) + 1,
    tokens: (20 - i) * 10000,
    inputTokens: (20 - i) * 9000,
    outputTokens: (20 - i) * 1000,
    avgTps: 80 + i * 5,
    lastTps: 75 + i * 5,
    peakTps: 110 + i * 5,
    lastTtftMs: 1200 + i * 100,
    lastAt: now - (i + 1) * 60_000,
    running: false,
    ctx: { tokens: 200_000 + i * 20_000, capacity: 1_048_576, usedPct: 20 + i * 4, compacted: false },
    ...overrides,
  };
}

function makePayload({ count = 7, truncated = false, running = false, subToday = 5_000_000, quotas = null } = {}) {
  const listLen = Math.min(count, 16);
  const subs = [];
  for (let i = 0; i < listLen; i++) {
    const ov = {};
    if (i === listLen - 1 && count > 0) {
      ov.avgTps = null;
      ov.ctx = null;
    }
    if (running && i === listLen - 1) ov.running = true;
    subs.push(makeSub(i, ov));
  }
  const q = quotas || {
    fiveHour: {
      used: 900, limit: 1000, resetAt: now + 90 * 60_000,
      forecast: { status: 'exhaust', willExhaust: true, exhaustInMs: 47 * 60_000, projectedUsedPct: 140, leftMs: 90 * 60_000 },
    },
    weekly: {
      used: 6000, limit: 10000, resetAt: now + 3 * 86400_000,
      forecast: { status: 'tight', willExhaust: false, exhaustInMs: null, projectedUsedPct: 86, leftMs: 3 * 86400_000 },
    },
    mcp: {
      used: 0, limit: 1000, refreshAt: now + 10 * 3600_000,
      forecast: { status: 'idle', willExhaust: false, exhaustInMs: null, projectedUsedPct: 0, leftMs: 10 * 3600_000 },
    },
  };
  return {
    quota: q,
    usage: {
      tokensIn: 120_000_000,
      tokensOut: 3_000_000,
      cacheRead: 110_000_000,
      requests: 420,
      subagentRequests: subToday > 0 ? 40 : 0,
      subagentTokensIn: subToday > 0 ? Math.round(subToday * 0.9) : 0,
      subagentTokensOut: subToday > 0 ? Math.round(subToday * 0.1) : 0,
    },
    context: {
      sessionId: SID,
      tokens: 480_000,
      input: 460_000,
      output: 20_000,
      cacheRead: 420_000,
      capacity: 1_048_576,
      model: 'glm-5.3-flash',
      empty: false,
    },
    speed: {
      sampleCount: 10,
      sessionAvgTps: 145.2,
      lastTps: 152.0,
      lastTtftMs: 2400,
      peakTps: 180.5,
      recent: [
        { idx: 1, tps: 130, ttftMs: 2200 },
        { idx: 2, tps: 148, ttftMs: 2500 },
        { idx: 3, tps: 152, ttftMs: 2400 },
      ],
      ownTokens: 480_000,
      subagentCount: count,
      subagentTokens: count > 0 ? count * 120_000 : 0,
      subagentActive: running,
      subagentAvgTps: count > 0 ? 105.4 : null,
      subPeakTps: count > 0 ? 165.0 : null,
      subCtxMaxPct: count > 0 ? 84.2 : null,
      subagentsTruncated: truncated,
      subagentTypes: count > 0
        ? [{ agent: 'general-purpose', count: Math.max(1, count - 2), tokens: count * 90_000 }, { agent: 'Explore', count: 2, tokens: 200_000 }]
        : [],
      subagents: subs,
    },
  };
}

let cdp = null;
try {
  let portCdp = 0;
  const ready = await waitFor(() => {
    const m = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/);
    if (m) { portCdp = Number(m[1]); return true; }
    return false;
  }, 15_000, 100);
  ok(ready && portCdp > 0, 'headless Chrome DevTools port discovered');

  let page = null;
  await waitFor(async () => {
    try {
      const list = await listTargets(portCdp);
      page = list.find((t) => t.type === 'page' && t.url.includes(`127.0.0.1:${portHttp}`));
      return Boolean(page);
    } catch { return false; }
  }, 10_000, 100);
  ok(Boolean(page), 'page target attached');

  cdp = new CdpClient(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  const ev = async (expr) => {
    const r = await cdp.evalJson(expr);
    if (r?.error) throw new Error(`eval error: ${r.error}`);
    return r?.value;
  };
  const evObj = async (expr) => JSON.parse(await ev(`JSON.stringify(${expr})`));

  await waitFor(() => ev(`location.href.includes('127.0.0.1') && !!document.querySelector('[data-testid="v4-composer"]')`), 10_000, 80);
  await ev(BOOT_SRC);
  const booted = await waitFor(() => ev('Boolean(window.__zprism && window.__zprism.setData)'), 10_000, 80);
  ok(booted, 'boot.js mounted cleanly');

  // Switch to ZH for deterministic文案 checks
  await ev(`window.__zprism.setLang('zh')`);

  // 1. Quota forecast 5 states + HUD today subagent line
  await ev(`window.__zprism.setData(${JSON.stringify(makePayload({ count: 7, subToday: 5_000_000 }))})`);
  await ev(`document.getElementById('zp-vd-ring')?.click() || window.__zprism.vial?.open?.()`);
  const popReady = await waitFor(() => ev(`document.getElementById('zprism-vial-pop')?.style.display === 'block'`), 5_000, 50);
  ok(popReady, 'vial popover opens');

  const qCheck = await evObj(`(() => {
    const fcs = [...document.querySelectorAll('#zprism-vial-pop .zp-vc-qfc')].map(el => ({
      st: el.getAttribute('data-zp-forecast'),
      cls: el.className,
      txt: el.textContent
    }));
    const badge = document.querySelector('#zprism-vial-pop .zp-vc-badge')?.className || '';
    const subToday = document.querySelector('#zprism-hud [data-zp-subtoday]')?.textContent || '';
    return { fcs, badge, subToday };
  })()`);
  ok(qCheck.fcs.length === 3 && qCheck.fcs[0].st === 'exhaust' && qCheck.fcs[0].cls.includes('bad') && qCheck.fcs[0].txt.includes('耗尽'),
    'quota forecast: exhaust renders alert text', qCheck.fcs[0]);
  ok(qCheck.fcs[1].st === 'tight' && qCheck.fcs[1].cls.includes('warn') && qCheck.fcs[1].txt.includes('86%'),
    'quota forecast: tight renders warn text', qCheck.fcs[1]);
  ok(qCheck.fcs[2].st === 'idle' && qCheck.fcs[2].txt.includes('暂无用量'),
    'quota forecast: idle renders idle text', qCheck.fcs[2]);
  ok(qCheck.badge.includes('bad'), 'quota badge turns bad when any pool is exhaust', qCheck.badge);
  ok(qCheck.subToday.includes('子代理') && qCheck.subToday.includes('5.0M'), 'HUD today subagent line renders when > 0', qCheck.subToday);

  // Test ok + reset + subToday=0
  await ev(`window.__zprism.setData(${JSON.stringify(makePayload({
    count: 7,
    subToday: 0,
    quotas: {
      fiveHour: { used: 200, limit: 1000, resetAt: now + 90 * 60_000, forecast: { status: 'ok', projectedUsedPct: 42 } },
      weekly: { used: 1000, limit: 10000, resetAt: now - 1000, forecast: { status: 'reset' } },
      mcp: { used: 0, limit: 1000, refreshAt: now + 3600_000, forecast: null },
    },
  }))})`);
  const qCheck2 = await evObj(`(() => ({
    fcs: [...document.querySelectorAll('#zprism-vial-pop .zp-vc-qfc')].map(el => ({ st: el.getAttribute('data-zp-forecast'), txt: el.textContent })),
    subTodayCount: document.querySelectorAll('#zprism-hud [data-zp-subtoday]').length
  }))()`);
  ok(qCheck2.fcs.length === 1 && qCheck2.fcs[0].st === 'ok' && qCheck2.fcs[0].txt.includes('42%'),
    'quota forecast: ok renders and reset/null omitted', qCheck2.fcs);
  ok(qCheck2.subTodayCount === 0, 'HUD today subagent line omitted when 0');

  // 2. Switch to Trend tab — 7 subagents scenario + sorting + nulls last + title
  await ev(`document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="trend"]').click()`);
  const s7 = await evObj(`(() => {
    const trig = document.getElementById('zp-v-subtrigger');
    const sub2 = document.querySelector('#zprism-vial-pop .zp-vc-subsum2');
    return { hasTrig: Boolean(trig), text: trig?.textContent || '', hasSub2: Boolean(sub2), sub2Title: sub2?.title || '' };
  })()`);
  ok(s7.hasTrig && s7.text.includes('7') && s7.hasSub2 && s7.sub2Title.includes('均速'),
    'scenario 7: trend tab renders 2-line subagent summary', s7);

  // Open card by clicking trigger
  await ev(`document.getElementById('zp-v-subtrigger').click()`);
  const card7 = await evObj(`(() => {
    const c = document.getElementById('zprism-subagent-card');
    const rows = [...c.querySelectorAll('.zp-sc-row')];
    return {
      open: c.classList.contains('open'),
      rowCount: rows.length,
      firstTitle: rows[0]?.title || '',
      firstBadge: rows[0]?.querySelector('.zp-sc-badge')?.textContent || '',
      footCount: c.querySelectorAll('.zp-sc-foot').length
    };
  })()`);
  ok(card7.open && card7.rowCount === 7 && card7.footCount === 0, 'scenario 7: card opens with 7 rows and no truncation footer', card7);
  ok(card7.firstTitle.includes('Task #0') && card7.firstTitle.includes('上轮') && card7.firstTitle.includes('稳健峰值'),
    'row title carries full task & telemetry', card7.firstTitle);
  ok(card7.firstBadge === '通用', 'general-purpose short badge renders as 通用', card7.firstBadge);

  // Sort by speed (tps) & ctx via real pointerdown + click — must NOT close popover/card, and nulls must sink to bottom
  await ev(`(() => {
    const b = document.querySelector('#zprism-subagent-card .zp-sc-sort button[data-zp-sort="tps"]');
    b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    b.click();
  })()`);
  const sortTps = await evObj(`(() => {
    const c = document.getElementById('zprism-subagent-card');
    const pop = document.getElementById('zprism-vial-pop');
    const rows = [...c.querySelectorAll('.zp-sc-row')];
    return {
      popOpen: pop.style.display === 'block',
      cardOpen: c.classList.contains('open'),
      ids: rows.map(r => r.getAttribute('data-zp-sub-id'))
    };
  })()`);
  ok(sortTps.popOpen && sortTps.cardOpen && sortTps.ids[0] === 'sub-5' && sortTps.ids[sortTps.ids.length - 1] === 'sub-6',
    'sort by speed (pointerdown+click): stays open & sorts descending with null sunk to bottom', sortTps);

  await ev(`(() => {
    const b = document.querySelector('#zprism-subagent-card .zp-sc-sort button[data-zp-sort="ctx"]');
    b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    b.click();
  })()`);
  const sortCtx = await evObj(`(() => {
    const c = document.getElementById('zprism-subagent-card');
    const pop = document.getElementById('zprism-vial-pop');
    const rows = [...c.querySelectorAll('.zp-sc-row')];
    return {
      popOpen: pop.style.display === 'block',
      cardOpen: c.classList.contains('open'),
      ids: rows.map(r => r.getAttribute('data-zp-sub-id'))
    };
  })()`);
  ok(sortCtx.popOpen && sortCtx.cardOpen && sortCtx.ids[0] === 'sub-5' && sortCtx.ids[sortCtx.ids.length - 1] === 'sub-6',
    'sort by ctx (pointerdown+click): stays open & sorts descending with null sunk to bottom', sortCtx);

  // Clicking active sort button again toggles to ascending (↑) while keeping null sunk to bottom
  await ev(`(() => {
    const b = document.querySelector('#zprism-subagent-card .zp-sc-sort button[data-zp-sort="ctx"]');
    b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    b.click();
  })()`);
  const sortCtxAsc = await evObj(`(() => {
    const c = document.getElementById('zprism-subagent-card');
    const btn = c.querySelector('.zp-sc-sort button[data-zp-sort="ctx"]');
    const rows = [...c.querySelectorAll('.zp-sc-row')];
    return {
      btnText: btn?.textContent || '',
      ids: rows.map(r => r.getAttribute('data-zp-sub-id'))
    };
  })()`);
  ok(sortCtxAsc.btnText.includes('↑') && sortCtxAsc.ids[0] === 'sub-0' && sortCtxAsc.ids[sortCtxAsc.ids.length - 1] === 'sub-6',
    're-clicking active sort button toggles ascending (↑) with null still sunk to bottom', sortCtxAsc);

  // 3. Scenario 14
  await ev(`window.__zprism.setData(${JSON.stringify(makePayload({ count: 14 }))})`);
  const s14 = await ev(`document.querySelectorAll('#zprism-subagent-card .zp-sc-row').length`);
  ok(s14 === 14, 'scenario 14: card updates live to 14 rows', s14);

  // 4. Scenario truncated (201 → top 16)
  await ev(`window.__zprism.setData(${JSON.stringify(makePayload({ count: 201, truncated: true }))})`);
  const s201 = await evObj(`(() => ({
    rowCount: document.querySelectorAll('#zprism-subagent-card .zp-sc-row').length,
    foot: document.querySelector('#zprism-subagent-card .zp-sc-foot')?.textContent || '',
    trigVal: document.querySelector('#zp-v-subtrigger .zp-val')?.textContent || '',
    trigTip: document.getElementById('zp-v-subtrigger')?.title || ''
  }))()`);
  ok(s201.rowCount === 16 && s201.foot.includes('16') && s201.foot.includes('201'),
    'scenario truncated (201): 16 rows + truncation footer with total', s201);
  ok(s201.trigVal.trim() === '201' && s201.trigTip.includes('16'),
    'scenario truncated: trigger shows count only, top-16 in tooltip', s201);

  // 5. Scenario running
  await ev(`window.__zprism.setData(${JSON.stringify(makePayload({ count: 7, running: true }))})`);
  const sRun = await evObj(`(() => ({
    runRows: document.querySelectorAll('#zprism-subagent-card .zp-sc-row.running').length,
    dotInCard: document.querySelectorAll('#zprism-subagent-card .zp-sc-dot').length,
    dotInTrig: document.querySelectorAll('#zp-v-subtrigger .zp-v-dot').length
  }))()`);
  ok(sRun.runRows === 1 && sRun.dotInCard === 1 && sRun.dotInTrig === 1,
    'scenario running: running row & active dots rendered', sRun);

  // 6. Narrow viewport clamp (390x844)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: false });
  await ev(`window.dispatchEvent(new Event('resize'))`);
  await sleep(60);
  const narrowRect = await evObj(`(() => {
    const r = document.getElementById('zprism-subagent-card').getBoundingClientRect();
    return { left: r.left, right: r.right, width: r.width, innerWidth: window.innerWidth };
  })()`);
  ok(narrowRect.left >= 0 && narrowRect.right <= narrowRect.innerWidth + 0.5,
    'narrow viewport (390px): card clamped within viewport', narrowRect);
  await cdp.send('Emulation.clearDeviceMetricsOverride');

  // 7. Outside pointerdown closes card (never synthetic Escape)
  await ev(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))`);
  const closedByOutside = await ev(`!document.getElementById('zprism-subagent-card').classList.contains('open')`);
  ok(closedByOutside, 'outside pointerdown closes subagent card');

  // 8. Closing vial popover cascades to close subagent card
  await ev(`document.getElementById('zp-v-subtrigger').click()`);
  const reopened = await ev(`document.getElementById('zprism-subagent-card').classList.contains('open')`);
  await ev(`document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  await ev(`document.getElementById('zp-vd-ring')?.click()`); // close popover if still open
  const popOpen = await ev(`document.getElementById('zprism-vial-pop').style.display === 'block'`);
  if (popOpen) await ev(`document.getElementById('zp-vd-ring')?.click()`);
  const closedWithPop = await ev(`!document.getElementById('zprism-subagent-card').classList.contains('open')`);
  ok(reopened && closedWithPop, 'closing vial popover closes subagent card');

  // 9. Scenario none (0 subagents): summary omitted, card cannot open
  await ev(`window.__zprism.setData(${JSON.stringify(makePayload({ count: 0 }))})`);
  await ev(`document.getElementById('zp-vd-ring')?.click()`);
  await waitFor(() => ev(`document.getElementById('zprism-vial-pop')?.style.display === 'block'`), 5_000, 50);
  await ev(`document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="trend"]').click()`);
  const sNone = await evObj(`(() => ({
    subsumCount: document.querySelectorAll('#zprism-vial-pop .zp-vc-subsum').length,
    trigCount: document.querySelectorAll('#zp-v-subtrigger').length,
    cardOpen: Boolean(document.getElementById('zprism-subagent-card')?.classList.contains('open'))
  }))()`);
  ok(sNone.subsumCount === 0 && sNone.trigCount === 0 && !sNone.cardOpen,
    'scenario none: subagent block omitted completely & card stays closed', sNone);

  // 10. UNMOUNT_SNIPPET removes card & style cleanly
  await ev(UNMOUNT_SNIPPET);
  const remnants = await evObj(`({
    card: Boolean(document.getElementById('zprism-subagent-card')),
    style: Boolean(document.getElementById('zprism-subagent-style'))
  })`);
  ok(!remnants.card && !remnants.style, 'UNMOUNT_SNIPPET leaves zero subagent card/style remnants', remnants);
} finally {
  try { cdp?.close(); } catch {}
  try { chrome.kill('SIGKILL'); } catch {}
  await new Promise((r) => srv.close(() => r()));
  rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
