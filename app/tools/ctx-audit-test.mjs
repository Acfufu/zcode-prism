#!/usr/bin/env node
// ctx-audit-test.mjs — offline Headless Chrome verification for P1 context
// breakdown upgrade (4/5-bucket + hatched tail unrecorded segment) and the
// stacked tool-waste / synthetic-injection micro-card (#zprism-ctx-audit-card).
// Usage: node app/tools/ctx-audit-test.mjs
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

console.log('P1 context audit breakdown & stacked micro-card (headless Chrome):');

const SID = 'sess_ctxaudit-1111-2222-3333-444444444444';
const profile = mkdtempSync(join(tmpdir(), 'zprism-ctxaudit-chrome-'));
let portHttp = 0;
const srv = createServer((req, res) => {
  const html = `<!doctype html><html class="dark">
<head><meta charset="utf-8"><style>
:root{--color-foreground:#e5e5e5;--color-popover:#161616;--color-sidebar:#0a0a0a;--color-background:#0a0a0a;--color-brand:#2dd4bf;--color-warning:#f59e0b;--color-destructive:#ef4444;--color-error:#ef4444;--color-success:#22c55e}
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
function makeAuditPayload({ mode = 'p1-full' } = {}) {
  const baseCtx = {
    sessionId: SID,
    providerId: 'prov-plain',
    providerKind: 'plan',
    providerName: 'Coding Plan',
    protocol: 'anthropic',
    model: 'GLM-5.3-Flash',
    input: mode === 'p1-tail' ? 120_000 : 50_200,
    output: 1200,
    cacheRead: 42_000,
    cacheWrite: 0,
    tokens: mode === 'p1-tail' ? 120_000 : 50_200,
    capacity: 256_000,
    capacitySource: 'config',
    at: now,
    compacted: false,
  };
  let ctxBreak;
  if (mode === 'classic3') {
    ctxBreak = {
      sessionId: SID, scanned: 10, truncated: false,
      messages: 20_000, injections: 0, systemTools: 6_000, mcpTools: 4_000,
      sysPromptChars: 0, toolSchemaChars: 0, total: 30_000,
    };
  } else if (mode === 'purged') {
    ctxBreak = {
      sessionId: SID, scanned: 40, truncated: false,
      messages: 18_000, injections: 14_000, systemTools: 8_000, mcpTools: 2_000,
      sysPromptChars: 0, toolSchemaChars: 0, total: 42_000,
      estTokens: { messages: 6_000, injections: 4_500, sysSchemas: 0, toolIo: 3_000, total: 13_500 },
      retention: 'none',
      injectionSummary: {
        totalCount: 3, groupCount: 2, estTokens: 4_500,
        groups: [
          { key: 'skills', count: 1, chars: 10_000, estTokens: 3_000, repeated: false, preview: 'The following skills are available' },
          { key: 'todowrite_nudge', count: 2, chars: 4_000, estTokens: 1_500, repeated: true, preview: 'The TodoWrite tool has not been used' },
        ],
        recent: [
          { key: 'todowrite_nudge', chars: 2_000, estTokens: 750, preview: 'TodoWrite #2' },
          { key: 'todowrite_nudge', chars: 2_000, estTokens: 750, preview: 'TodoWrite #1' },
          { key: 'skills', chars: 10_000, estTokens: 3_000, preview: 'Skills list' },
        ],
      },
      toolAudit: {
        available: false, reason: 'rollout_purged',
        totalTools: 0, unusedCount: 0, totalEstTokens: 0, unusedEstTokens: 0,
        items: [],
        usedOnly: [{ name: 'Bash', mcp: false, calls: 12 }, { name: 'Read', mcp: false, calls: 6 }],
      },
    };
  } else {
    const isTail = mode === 'p1-tail';
    ctxBreak = {
      sessionId: SID, scanned: 60, truncated: false,
      messages: 12_000, injections: 18_000, systemTools: 9_000, mcpTools: 5_000,
      sysPromptChars: 8_000, toolSchemaChars: 24_000, total: 76_000,
      estTokens: { messages: 4_000, injections: 6_000, sysSchemas: 9_500, toolIo: 4_500, total: 24_000 },
      retention: isTail ? 'tail' : 'full',
      recordedMessages: isTail ? 10 : 30,
      messageCount: isTail ? 48 : 30,
      injectionSummary: {
        totalCount: 5, groupCount: 2, estTokens: 6_000,
        groups: [
          { key: 'skills', count: 1, chars: 14_000, estTokens: 4_200, repeated: false, preview: 'The following skills are available: animate, tdd' },
          { key: 'todowrite_nudge', count: 4, chars: 4_000, estTokens: 1_800, repeated: true, preview: 'TodoWrite reminder repeated text' },
        ],
        recent: [
          { key: 'todowrite_nudge', chars: 1_000, estTokens: 450, preview: 'TodoWrite latest' },
          { key: 'skills', chars: 14_000, estTokens: 4_200, preview: 'Skills catalog text' },
        ],
      },
      toolAudit: {
        available: true, reason: 'ok',
        totalTools: 4, unusedCount: 2, totalEstTokens: 7_200, unusedEstTokens: 4_800,
        items: [
          { name: 'mcp__ctx__query', mcp: true, calls: 0, bytes: 9600, estTokens: 2800 },
          { name: 'WebFetch', mcp: false, calls: 0, bytes: 6800, estTokens: 2000 },
          { name: 'Bash', mcp: false, calls: 15, bytes: 4800, estTokens: 1400 },
          { name: 'Read', mcp: false, calls: 9, bytes: 3400, estTokens: 1000 },
        ],
        usedOnly: [],
      },
    };
  }
  return {
    ctx: baseCtx,
    ctxBreak,
    speed: { sessionId: SID, sampleCount: 3, sessionAvgTps: 42.5, lastTps: 45.0, lastTtftMs: 1100, recent: [] },
    compact: { sessionId: SID, events: [], threshold: null },
    quota: { fiveHour: { used: 100, limit: 1000, resetAt: now + 3600_000 }, weekly: { used: 200, limit: 1000, resetAt: now + 86400_000 } },
    ts: now,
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
  await ev(`window.__zprism.setLang('zh')`);

  // 1. Classic 3-bucket fallback renders 3 segments & zero audit pills
  await ev(`window.__zprism.setData(${JSON.stringify(makeAuditPayload({ mode: 'classic3' }))})`);
  await ev(`document.getElementById('zp-vd-ring')?.click()`);
  const popReady = await waitFor(() => ev(`document.getElementById('zprism-vial-pop')?.style.display === 'block'`), 5_000, 50);
  ok(popReady, 'vial popover opens');
  const c3 = await evObj(`(() => ({
    segs: [...document.querySelectorAll('#zprism-vial-pop .zp-vc-seg')].filter(el => el.style.display !== 'none' && parseFloat(el.style.width) > 0).length,
    rows: document.querySelectorAll('#zprism-vial-pop .zp-vc-brk-row').length,
    pills: document.querySelectorAll('#zprism-vial-pop .zp-vc-apill').length,
  }))()`);
  ok(c3.segs === 3 && c3.rows === 3 && c3.pills === 0, 'classic 3-bucket fallback stays unchanged without injections/rollout', c3);

  // 2. P1 full mode: 4 buckets + 2 diagnostic pills + upward anchor & memory check
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await ev(`window.__zprism.setData(${JSON.stringify(makeAuditPayload({ mode: 'p1-full' }))})`);
  const p1Full = await evObj(`(() => ({
    segs: [...document.querySelectorAll('#zprism-vial-pop .zp-vc-seg')].filter(el => el.style.display !== 'none' && parseFloat(el.style.width) > 0).length,
    rows: document.querySelectorAll('#zprism-vial-pop .zp-vc-brk-row').length,
    wasteTxt: document.getElementById('zp-v-audit-waste')?.textContent || '',
    injTxt: document.getElementById('zp-v-audit-inj')?.textContent || '',
    unrec: document.querySelectorAll('#zprism-vial-pop .zp-vc-seg.unrec').length,
  }))()`);
  ok(p1Full.segs === 4 && p1Full.rows === 4 && p1Full.unrec === 0, 'P1 full mode upgrades cbar to 4 buckets', p1Full);
  ok(p1Full.wasteTxt.includes('2/4') && p1Full.injTxt.includes('5'), 'diagnostic pills display unused count & injection total', p1Full);

  const boxSnap = `(() => {
    const pop = document.getElementById('zprism-vial-pop');
    const ring = document.getElementById('zp-vd-ring');
    const pr = pop.getBoundingClientRect();
    const rr = ring.getBoundingClientRect();
    const brk = pop.querySelector('.zp-vc-brk');
    return {
      open: pop.style.display === 'block',
      brkOpen: Boolean(brk && brk.classList.contains('open')),
      top: Math.round(pr.top),
      bottom: Math.round(pr.bottom),
      height: Math.round(pr.height),
      ringTop: Math.round(rr.top),
      gap: Math.round(rr.top - pr.bottom),
      maxHeight: pop.style.maxHeight || '',
      scrollH: pop.scrollHeight,
      clientH: pop.clientHeight,
    };
  })()`;

  const posCollapsed = await evObj(boxSnap);
  ok(posCollapsed.open && !posCollapsed.brkOpen && Math.abs(posCollapsed.gap - 14) <= 2,
    'collapsed vial-pop sits 14px above #zp-vd-ring', posCollapsed);

  // Expand breakdown: must grow UPWARD while keeping bottom anchored 14px above #zp-vd-ring
  await ev(`document.querySelector('#zprism-vial-pop [data-zp-brk-toggle]')?.click()`);
  const posExpanded = await evObj(boxSnap);
  ok(posExpanded.brkOpen && posExpanded.height > posCollapsed.height + 60 &&
    posExpanded.top < posCollapsed.top - 60 && Math.abs(posExpanded.gap - 14) <= 2,
    'expanding breakdown grows upward and keeps bottom pinned 14px above #zp-vd-ring',
    { posCollapsed, posExpanded });

  // Close & reopen while expanded (memory preserved) -> still anchored 14px above #zp-vd-ring;
  // then collapse -> must drop back to collapsed position with zero floating gap
  await ev(`document.getElementById('zp-vd-ring')?.click()`);
  await waitFor(() => ev(`document.getElementById('zprism-vial-pop')?.style.display === 'none'`), 3_000, 40);
  await ev(`document.getElementById('zp-vd-ring')?.click()`);
  await waitFor(() => ev(`document.getElementById('zprism-vial-pop')?.style.display === 'block'`), 3_000, 40);
  const posReopened = await evObj(boxSnap);
  ok(posReopened.brkOpen && Math.abs(posReopened.gap - 14) <= 2 && Math.abs(posReopened.top - posExpanded.top) <= 2,
    'reopening remembers expanded breakdown without shifting off #zp-vd-ring', posReopened);

  await ev(`document.querySelector('#zprism-vial-pop [data-zp-brk-toggle]')?.click()`);
  const posReCollapsed = await evObj(boxSnap);
  ok(!posReCollapsed.brkOpen && Math.abs(posReCollapsed.gap - 14) <= 2 && Math.abs(posReCollapsed.top - posCollapsed.top) <= 2,
    'collapsing after reopen returns cleanly above #zp-vd-ring with zero floating gap',
    { posCollapsed, posReCollapsed });

  // Tight viewport (height 520px): expanded card must cap maxHeight, stay >= 8px from top,
  // stay above #zp-vd-ring, and restore cleanly when collapsed back
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 520, deviceScaleFactor: 1, mobile: false });
  await ev(`window.dispatchEvent(new Event('resize'))`);
  await waitFor(() => ev(`window.innerHeight === 520 && document.getElementById('zp-vd-ring').getBoundingClientRect().top < 500`), 3_000, 40);
  await ev(`document.querySelector('#zprism-vial-pop [data-zp-brk-toggle]')?.click()`);
  const posTightExp = await evObj(boxSnap);
  ok(posTightExp.brkOpen && posTightExp.top >= 8 && posTightExp.gap >= 12 &&
    posTightExp.maxHeight !== '' && posTightExp.scrollH >= posTightExp.clientH,
    'tight viewport caps maxHeight, stays >=8px from top and above #zp-vd-ring when expanded', posTightExp);

  // Restore comfortable viewport for remaining stacked-card tests, with breakdown expanded
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await ev(`window.dispatchEvent(new Event('resize'))`);
  await waitFor(() => ev(`window.innerHeight === 900 && document.getElementById('zp-vd-ring').getBoundingClientRect().top > 700 && !document.getElementById('zprism-vial-pop').style.maxHeight`), 3_000, 40);
  await ev(`document.getElementById('zp-v-audit-waste').click()`);
  const cardOpen = await evObj(`(() => {
    const card = document.getElementById('zprism-ctx-audit-card');
    const pop = document.getElementById('zprism-vial-pop');
    const cr = card.getBoundingClientRect();
    const pr = pop.getBoundingClientRect();
    return {
      open: card.classList.contains('open'),
      rows: card.querySelectorAll('.zp-ca-row').length,
      warnRows: card.querySelectorAll('.zp-ca-row.warn').length,
      firstTool: card.querySelector('.zp-ca-name')?.textContent || '',
      rightAligned: Math.abs(cr.right - pr.right) <= 2,
      belowHeader: cr.top >= pr.top + 50,
    };
  })()`);
  ok(cardOpen.open && cardOpen.rows === 4 && cardOpen.warnRows === 2 && cardOpen.firstTool === 'mcp__ctx__query',
    'clicking waste pill opens #zprism-ctx-audit-card with unused tools sorted first', cardOpen);
  ok(cardOpen.rightAligned && cardOpen.belowHeader,
    'audit card stacks aligned to vial-pop right edge below header (cmpStackPlace)', cardOpen);

  // Filter only unused & sort by calls
  await ev(`document.querySelector('#zprism-ctx-audit-card [data-ca-unused]').click()`);
  const unusedOnly = await ev(`document.querySelectorAll('#zprism-ctx-audit-card .zp-ca-row').length`);
  ok(unusedOnly === 2, 'only-unused checkbox filters list down to 2 unused tools', unusedOnly);
  await ev(`document.querySelector('#zprism-ctx-audit-card [data-ca-unused]').click()`);
  await ev(`document.querySelector('#zprism-ctx-audit-card [data-ca-sort="calls"]').click()`);
  const firstByCalls = await ev(`document.querySelector('#zprism-ctx-audit-card .zp-ca-name')?.textContent`);
  ok(firstByCalls === 'Bash', 'sorting by calls puts most-called tool (Bash) first', firstByCalls);

  // Switch to Injections tab & expand snippet
  await ev(`document.querySelector('#zprism-ctx-audit-card [data-ca-tab="inject"]').click()`);
  await ev(`document.querySelector('#zprism-ctx-audit-card [data-ca-inj-idx="1"]').click()`);
  const injView = await evObj(`(() => ({
    rows: document.querySelectorAll('#zprism-ctx-audit-card .zp-ca-row').length,
    snip: document.querySelector('#zprism-ctx-audit-card .zp-ca-snip')?.textContent || '',
    repeatTag: document.querySelector('#zprism-ctx-audit-card .zp-ca-tag.warn')?.textContent || '',
  }))()`);
  ok(injView.rows === 2 && injView.repeatTag.includes('4') && injView.snip.includes('TodoWrite'),
    'injections tab groups repeats and expands snippet on click', injView);

  // Switch to timeline mode
  await ev(`document.querySelector('#zprism-ctx-audit-card [data-ca-injmode="timeline"]').click()`);
  const tlRows = await ev(`document.querySelectorAll('#zprism-ctx-audit-card .zp-ca-row').length`);
  ok(tlRows === 2, 'injections timeline mode renders recent list cleanly', tlRows);

  // 3. Clicking inside audit card must NOT close #zprism-vial-pop (08-vial exemption)
  await ev(`document.getElementById('zprism-ctx-audit-card').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))`);
  const popStillOpen = await ev(`document.getElementById('zprism-vial-pop').style.display === 'block'`);
  ok(popStillOpen, 'pointerdown inside audit card does not dismiss #zprism-vial-pop underneath');

  // 4. Tail mode adds hatched unrecorded segment
  await ev(`window.__zprism.setData(${JSON.stringify(makeAuditPayload({ mode: 'p1-tail' }))})`);
  const tailSegs = await evObj(`(() => ({
    segs: [...document.querySelectorAll('#zprism-vial-pop .zp-vc-seg')].filter(el => el.style.display !== 'none' && parseFloat(el.style.width) > 0).length,
    unrecSeg: document.querySelectorAll('#zprism-vial-pop .zp-vc-seg.unrec').length,
    unrecDot: document.querySelectorAll('#zprism-vial-pop .zp-vc-brk-dot.unrec').length,
  }))()`);
  ok(tailSegs.segs === 5 && tailSegs.unrecSeg === 1 && tailSegs.unrecDot === 1,
    'tail retention mode renders hatched unrecorded segment + breakdown dot', tailSegs);

  // 5. Rollout purged fallback renders honest empty state with db usedOnly pills
  await ev(`window.__zprism.setData(${JSON.stringify(makeAuditPayload({ mode: 'purged' }))})`);
  await ev(`document.querySelector('#zprism-ctx-audit-card [data-ca-tab="waste"]').click()`);
  const purgedTxt = await ev(`document.querySelector('#zprism-ctx-audit-card .zp-ca-empty')?.textContent || ''`);
  ok(purgedTxt.includes('Bash') && purgedTxt.includes('12'), 'rollout_purged shows fallback usedOnly tool pills', purgedTxt);

  // 6. Outside pointerdown closes audit card cleanly
  await ev(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))`);
  const closedByOutside = await ev(`!document.getElementById('zprism-ctx-audit-card').classList.contains('open')`);
  ok(closedByOutside, 'outside pointerdown closes #zprism-ctx-audit-card');

  // 7. UNMOUNT_SNIPPET removes audit card & style cleanly
  await ev(`document.getElementById('zp-vd-ring')?.click()`);
  await waitFor(() => ev(`document.getElementById('zprism-vial-pop')?.style.display === 'block'`), 3_000, 50);
  await ev(`document.getElementById('zp-v-audit-waste').click()`);
  await ev(UNMOUNT_SNIPPET);
  const remnants = await evObj(`({
    card: Boolean(document.getElementById('zprism-ctx-audit-card')),
    style: Boolean(document.getElementById('zprism-ctx-audit-style')),
  })`);
  ok(!remnants.card && !remnants.style, 'UNMOUNT_SNIPPET leaves zero ctx-audit remnants', remnants);
} finally {
  try { cdp?.close(); } catch {}
  try { chrome.kill('SIGKILL'); } catch {}
  await new Promise((r) => srv.close(() => r()));
  rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
