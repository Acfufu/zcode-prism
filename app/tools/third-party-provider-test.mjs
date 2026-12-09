#!/usr/bin/env node
// third-party-provider-test.mjs — offline Headless Chrome verification for
// B+ fusion third-party provider adaptation (Placement 1):
//   • Non-plan sessions (third-party / API key): hide header ↻, badge provider +
//     keep full routed model name, swap bottom panel to [provider · badge] +
//     [trend | provider] tabs (trend active by default), calibrate 200K capacity.
//   • Floating background quota card (#zprism-bgquota-card): low-weight footer
//     trigger visible across both tabs when account quota exists, hidden when
//     no Coding Plan quota exists; mutually exclusive with #zprism-subagent-card.
//   • Plan sessions: zero regression back to Coding Plan [quota | trend] + header ↻.
//   • Symmetric UNMOUNT cleanup removes #zprism-bgquota-card & style cleanly.
// Usage: node app/tools/third-party-provider-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../cdp.mjs';
import { findChrome, chromeHeadlessArgs, isCiEnvironment, rmRf, devToolsPortMatch, waitForFixtureDocument, waitForPageTarget } from './find-chrome.mjs';
import { virtualClock, virtualClockAdvance, virtualClockClean, virtualClockHolds, virtualClockRestore, virtualClockRestored } from './virtual-clock.mjs';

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

console.log('Third-party provider B+ fusion & floating bg-quota card (headless Chrome):');

const SID = 'sess_thirdp01-1111-2222-3333-444444444444';
const profile = mkdtempSync(join(tmpdir(), 'zprism-thirdp-chrome-'));
let portHttp = 0;
const srv = createServer((req, res) => {
  const html = `<!doctype html><html class="dark">
<head><meta charset="utf-8"><style>
:root{--color-foreground:#e5e5e5;--color-popover:#161616;--color-sidebar:#0a0a0a;--color-brand:#2dd4bf;--color-info:#60a5fa;--color-warning:#f59e0b;--color-destructive:#ef4444;--color-error:#ef4444;--color-success:#22c55e}
body{margin:0;height:100vh;background:#0f0f10}
</style></head>
<body>
<div id="root"></div>
<div data-workspace-shell="true">
  <section data-workspace-conversation-frame="true">
    <div data-testid="v4-session-pane-workspace-main" data-session-id="${SID}" data-session-lifecycle="ready">
      <div data-testid="v4-timeline"></div>
      <div data-testid="v4-composer" style="position:fixed;left:40px;right:40px;bottom:20px;height:60px">
        <button data-testid="chat-model-select-trigger" style="display:none"></button>
      </div>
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
const QUOTA_DATA = {
  quota: {
    fiveHour: { used: 100, limit: 100, resetAt: now + 90 * 60_000, forecast: { status: 'exhaust', exhaustInMs: 0, projectedUsedPct: 100, willExhaust: true } },
    weekly: { used: 8500, limit: 10000, resetAt: now + 5 * 86_400_000, forecast: { status: 'exhaust', exhaustInMs: 26_760_000, projectedUsedPct: 180, willExhaust: true } },
    mcp: { used: 0, limit: 4000, refreshAt: now + 19 * 3_600_000, forecast: { status: 'idle', exhaustInMs: null, projectedUsedPct: 0, willExhaust: false } },
  },
  reset: {
    fiveHour: 0,
    weekly: 4,
    nearestExpireAt: now + 8 * 86_400_000,
    weeklyNearestExpireAt: now + 8 * 86_400_000,
    weeklyExpireAts: [now + 8 * 86_400_000],
  },
  usage: { requests: 12, tokensIn: 400000, tokensOut: 20000, cacheRead: 360000, models: [] },
};

/* Daemon projection of ~/.zcode/v2/config.json (providerCatalogSnapshot):
 * credential-free name/protocol + per-model capacity pre-resolved with the
 * same override > config precedence as fetchContext. */
const UUID_PROV = 'aaaa0000-0000-4000-8000-000000000001';
const PROVIDER_CATALOG = {
  magpie: { name: 'magpie', protocol: 'anthropic', models: { 'workbuddy/glm-5.3-flash': { capacity: 1_000_000, source: 'config' } } },
  [UUID_PROV]: { name: 'minimax', protocol: 'openai-compatible', models: { 'MiniMax-M2.7': { capacity: 200_000, source: 'config' } } },
  'builtin:bigmodel-coding-plan': { name: 'BigModel - Coding Plan', protocol: 'anthropic', models: { 'GLM-5.3-Flash': { capacity: 1_000_000, source: 'config' } } },
};

const SPEED_DATA = {
  sessionId: SID,
  sampleCount: 6,
  sessionAvgTps: 76.4,
  lastTps: 81.7,
  peakTps: 112.5,
  lastTtftMs: 14700,
  recent: [
    { idx: 1, tps: 62, ttftMs: 12000 },
    { idx: 2, tps: 74, ttftMs: 11000 },
    { idx: 3, tps: 88, ttftMs: 13000 },
    { idx: 4, tps: 82, ttftMs: 14700 },
  ],
  subagentCount: 2,
  subagentTokens: 420000,
  subagentActive: false,
  subagentAvgTps: 72.1,
  subPeakTps: 96.4,
  subCtxMaxPct: 38.2,
  subagentTypes: [{ agent: 'Explore', count: 2 }],
  subagents: [
    { sessionId: 'sub-1', agent: 'Explore', title: 'Inspect data.mjs', turns: 4, tokens: 240000, avgTps: 96.4, lastTps: 90, peakTps: 110, lastTtftMs: 1200, lastAt: now - 60000, running: false, ctx: { usedPct: 38.2 } },
    { sessionId: 'sub-2', agent: 'Explore', title: 'Check 08b popover', turns: 3, tokens: 180000, avgTps: 61.5, lastTps: 60, peakTps: 70, lastTtftMs: 1400, lastAt: now - 90000, running: false, ctx: { usedPct: 22.0 } },
  ],
};

let cdpPort = 0;
let cdp = null;
try {
  const ready = await waitFor(() => {
    const m = devToolsPortMatch(profile, stderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, 25_000, 100);
  if (!ready) throw new Error(`Chrome CDP failed to start: ${stderr.slice(0, 300)}`);

  const page = await waitForPageTarget(listTargets, cdpPort, { ms: 10_000, urlIncludes: `127.0.0.1:${portHttp}` });
  if (!page) throw new Error(`page target not found on cdp ${cdpPort}`);

  cdp = new CdpClient(page.webSocketDebuggerUrl);
  await cdp.connect();
  const ev = async (expr) => {
    const r = await cdp.evalJson(expr);
    if (r?.error) throw new Error(`eval error: ${r.error}`);
    return r?.value;
  };

  ok(Boolean(await waitForFixtureDocument(cdp, `127.0.0.1:${portHttp}`, '[data-session-id]')), 'fixture document committed before boot injection');
  await ev(BOOT_SRC);
  const booted = await waitFor(() => ev(`Boolean(window.__zprism && window.__zprism.setContext)`), 10_000, 80);
  ok(booted, 'boot.js mounted cleanly');

  await ev(`(function(){
    window.__zprism.setLang('zh');
    window.__zprism.setData(${JSON.stringify(QUOTA_DATA)});
    window.__zprism.setSpeed(${JSON.stringify(SPEED_DATA)});
    window.__zprism.setContext({
      sessionId: ${JSON.stringify(SID)},
      providerId: 'magpie',
      providerKind: 'third',
      providerName: 'magpie',
      protocol: 'anthropic',
      model: 'workbuddy/glm-5.3-flash',
      input: 37800, output: 500, cacheRead: 37300, cacheWrite: 0,
      tokens: 38300, capacity: 1000000, capacitySource: 'config',
      at: ${now},
      sessionUsage: { turns: 14, tokensIn: 412000, tokensOut: 18400, cacheRead: 396000 },
      compacted: false
    });
    var ring = document.getElementById('zp-vd-ring');
    if (ring) ring.click();
  })()`);
  await sleep(120);

  /* ---- 1. Third-party magpie session (B+ default trend tab + footer trigger) ---- */
  const s1 = JSON.parse(await ev(`JSON.stringify((function(){
    var pop = document.getElementById('zprism-vial-pop');
    var rebtn = document.getElementById('zp-vc-refresh');
    var provTag = pop.querySelector('[data-zp-prov-tag]');
    var mname = pop.querySelector('.zp-vc-mname');
    var planName = pop.querySelector('.zp-vc-planname');
    var badge = pop.querySelector('.zp-vc-badge');
    var tq = pop.querySelector('.zp-vc-tab[data-vtab="quota"]');
    var tt = pop.querySelector('.zp-vc-tab[data-vtab="trend"]');
    var trig = document.getElementById('zp-bgq-trigger');
    return {
      open: pop.style.display === 'block',
      rebtnHidden: Boolean(rebtn && rebtn.hidden),
      provTagKind: provTag ? provTag.getAttribute('data-zp-prov-tag') : null,
      provTagText: provTag ? provTag.textContent : null,
      modelText: mname ? mname.textContent : null,
      planName: planName ? planName.textContent : null,
      badgeText: badge ? badge.textContent : null,
      badgeMuted: Boolean(badge && badge.classList.contains('muted')),
      tabTrendOn: Boolean(tt && tt.classList.contains('on')),
      tabTrendText: tt ? tt.textContent : null,
      tabQuotaText: tq ? tq.textContent : null,
      tabTrendOrder: tt ? tt.style.order : null,
      trendVisible: pop.querySelector('.zp-vc-trend').style.display === 'grid',
      usageLinkInTrend: Boolean(pop.querySelector('.zp-vc-trend #zp-v-usage')),
      qRowsInMain: pop.querySelectorAll('.zp-vc-quota .zp-vc-qrow').length,
      trigText: trig ? trig.textContent : null
    };
  })())`));
  ok(s1.open && s1.rebtnHidden, 'third-party popover opens and hides top-bar ↻ refresh button', s1);
  ok(s1.provTagKind === 'third' && s1.provTagText === 'magpie' && s1.modelText === 'workbuddy/glm-5.3-flash',
    'model row shows provider badge and keeps full routed model name', s1);
  ok(s1.planName === 'magpie' && s1.badgeMuted && s1.tabTrendOn && s1.tabTrendText === '趋势' && s1.tabQuotaText === '提供商' && s1.tabTrendOrder === '-1',
    'bottom header switches to provider + muted badge with [趋势 | 提供商] and defaults to trend', s1);
  ok(s1.trendVisible && !s1.usageLinkInTrend && s1.qRowsInMain === 0,
    'trend panel omits BigModel usage link and main quota panel has zero BigModel meter rows', s1);
  ok(s1.trigText && s1.trigText.includes('BigModel 套餐') && s1.trigText.includes('5h 100%') && s1.trigText.includes('周 85%'),
    'Placement 1 footer trigger renders compact 5h/weekly summary', s1);

  /* ---- 1b. long routed model names must not blow out the right column ----
   * Regression guard for the nowrap .zp-vc-mval chain: its min-content used
   * to size the implicit .zp-vc-r grid track past the content box, pushing
   * every right-aligned value under the popover border (last glyph clipped). */
  await ev(`(function(){
    var cur = window.__zprism.getContext();
    cur.model = 'workbuddy-ai/deepseek-v4.1-flash-extended-variant-2026-12-05';
    window.__zprism.setContext(cur);
    document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="cache"]').click();
  })()`);
  await sleep(120);
  const s1b = JSON.parse(await ev(`JSON.stringify((function(){
    var pop = document.getElementById('zprism-vial-pop');
    var r = pop.querySelector('.zp-vc-r');
    var popRect = pop.getBoundingClientRect();
    var contentRight = popRect.right - 1 - 16; // border + right padding
    var kids = Array.prototype.slice.call(r.children);
    var maxRight = -Infinity;
    for (var i = 0; i < kids.length; i++) {
      if (getComputedStyle(kids[i]).display === 'none') continue;
      var kr = kids[i].getBoundingClientRect();
      if (kr.right > maxRight) maxRight = kr.right;
    }
    var mname = pop.querySelector('.zp-vc-mname');
    return {
      track: getComputedStyle(r).gridTemplateColumns,
      overContent: +(maxRight - contentRight).toFixed(2),
      popScrolls: pop.scrollWidth > pop.clientWidth,
      mnameEllipsized: Boolean(mname && mname.scrollWidth > mname.clientWidth),
      mnameTitle: mname ? mname.getAttribute('title') : null
    };
  })())`));
  ok(s1b.overContent <= 0.5 && !s1b.popScrolls && s1b.mnameEllipsized &&
    s1b.mnameTitle === 'workbuddy-ai/deepseek-v4.1-flash-extended-variant-2026-12-05',
    'long routed model name ellipsizes inside the column instead of blowing it out', s1b);
  await ev(`(function(){
    var cur = window.__zprism.getContext();
    cur.model = 'workbuddy/glm-5.3-flash';
    window.__zprism.setContext(cur);
    document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="trend"]').click();
  })()`);
  await sleep(80);

  /* ---- 2. Provider details tab + footer trigger stays visible across tabs ---- */
  const s2 = JSON.parse(await ev(`JSON.stringify((function(){
    var pop = document.getElementById('zprism-vial-pop');
    pop.querySelector('.zp-vc-tab[data-vtab="quota"]').click();
    var qBox = pop.querySelector('.zp-vc-quota');
    var trig = document.getElementById('zp-bgq-trigger');
    return {
      providerVisible: qBox.style.display === 'grid',
      text: qBox.textContent,
      hasNote: Boolean(qBox.querySelector('.zp-vc-pnote')),
      trigStillVisible: Boolean(trig && trig.offsetParent !== null)
    };
  })())`));
  ok(s2.providerVisible && s2.hasNote && s2.text.includes('anthropic') && s2.text.includes('1.0m') && s2.text.includes('412.0K') && s2.trigStillVisible,
    'provider tab shows protocol, calibrated capacity, session totals, no-plan note & keeps footer trigger', s2);

  /* ---- 3. Floating bg-quota card open, content, mutual exclusion with 08d ---- */
  const s3 = JSON.parse(await ev(`JSON.stringify((function(){
    var pop = document.getElementById('zprism-vial-pop');
    pop.querySelector('.zp-vc-tab[data-vtab="trend"]').click();
    document.getElementById('zp-bgq-trigger').click();
    var bgCard = document.getElementById('zprism-bgquota-card');
    var opened = Boolean(bgCard && bgCard.classList.contains('open'));
    var qRows = bgCard ? bgCard.querySelectorAll('.zp-vc-qrow').length : 0;
    var hasRefresh = Boolean(bgCard && bgCard.querySelector('#zp-bgq-refresh'));
    var hasUsage = Boolean(bgCard && bgCard.querySelector('#zp-bgq-usage'));
    var hasForecast = Boolean(bgCard && bgCard.querySelector('[data-zp-forecast="exhaust"]'));
    var hasResetPill = Boolean(bgCard && bgCard.querySelector('.zp-reset-pill'));
    var noteHasProv = Boolean(bgCard && bgCard.querySelector('.zp-bq-sub') && bgCard.querySelector('.zp-bq-sub').textContent.includes('magpie'));
    // click subagent trigger → must mutually close bgquota card
    document.getElementById('zp-v-subtrigger').click();
    var subCard = document.getElementById('zprism-subagent-card');
    var subOpenedBgClosed = Boolean(subCard && subCard.classList.contains('open') && !bgCard.classList.contains('open'));
    // click bgquota trigger again → must mutually close subagent card
    document.getElementById('zp-bgq-trigger').click();
    var bgReopenedSubClosed = Boolean(bgCard.classList.contains('open') && !subCard.classList.contains('open'));
    // close via close button
    bgCard.querySelector('#zp-bgq-close').click();
    var closedByBtn = !bgCard.classList.contains('open');
    return { opened, qRows, hasRefresh, hasUsage, hasForecast, hasResetPill, noteHasProv, subOpenedBgClosed, bgReopenedSubClosed, closedByBtn };
  })())`));
  ok(s3.opened && s3.qRows === 3 && s3.hasRefresh && s3.hasUsage && s3.hasForecast && s3.hasResetPill && s3.noteHasProv,
    'floating #zprism-bgquota-card renders 3 quota rows, reset pill, forecast, refresh & usage link', s3);
  ok(s3.subOpenedBgClosed && s3.bgReopenedSubClosed && s3.closedByBtn,
    '#zprism-bgquota-card and #zprism-subagent-card close mutually and close button dismisses card', s3);

  /* ---- 4. Pure third-party user (no Coding Plan quota) hides footer trigger ---- */
  const s4 = JSON.parse(await ev(`JSON.stringify((function(){
    window.__zprism.setData({ quota: null, reset: null, usage: { requests: 2, tokensIn: 1000, tokensOut: 200, cacheRead: 0, models: [] } });
    var slot = document.querySelector('#zprism-vial-pop .zp-vc-bgslot');
    return {
      slotOn: Boolean(slot && slot.classList.contains('on')),
      trigExists: Boolean(document.getElementById('zp-bgq-trigger')),
      cardOpen: Boolean(document.getElementById('zprism-bgquota-card')?.classList.contains('open'))
    };
  })())`));
  ok(!s4.slotOn && !s4.trigExists && !s4.cardOpen,
    'pure third-party user without Coding Plan quota sees zero footer trigger or floating card', s4);

  /* ---- 5. 200K minimax calibration + official API key badge ---- */
  const s5 = JSON.parse(await ev(`JSON.stringify((function(){
    window.__zprism.setData(${JSON.stringify(QUOTA_DATA)});
    window.__zprism.setContext({
      sessionId: ${JSON.stringify(SID)},
      providerId: 'aaaa0000-0000-4000-8000-000000000001',
      providerKind: 'third',
      providerName: 'minimax',
      protocol: 'openai-compatible',
      model: 'minimax-m2.7',
      input: 62000, output: 2100, cacheRead: 45000, cacheWrite: 0,
      tokens: 64100, capacity: 200000, capacitySource: 'config',
      at: ${now}, sessionUsage: { turns: 5, tokensIn: 200000, tokensOut: 10000, cacheRead: 120000 },
      compacted: false
    });
    var pop = document.getElementById('zprism-vial-pop');
    var mmBig = pop.querySelector('.zp-vc-big').textContent;
    var mmSub = pop.querySelector('.zp-vc-sub').textContent;
    window.__zprism.setContext({
      sessionId: ${JSON.stringify(SID)},
      providerId: 'builtin:bigmodel',
      providerKind: 'apikey',
      providerName: 'BigModel API',
      protocol: 'anthropic',
      model: 'GLM-5.3',
      input: 100000, output: 2000, cacheRead: 90000, cacheWrite: 0,
      tokens: 102000, capacity: 1000000, capacitySource: 'config',
      at: ${now}, sessionUsage: { turns: 3, tokensIn: 250000, tokensOut: 8000, cacheRead: 200000 },
      compacted: false
    });
    var akTag = pop.querySelector('[data-zp-prov-tag="apikey"]');
    var akBadge = pop.querySelector('.zp-vc-badge').textContent;
    return { mmBig, mmSub, akTagText: akTag ? akTag.textContent : null, akBadge };
  })())`));
  ok((s5.mmBig.includes('32.0%') || s5.mmBig.includes('32.1%')) && s5.mmSub.includes('200k'),
    'minimax 200K capacity renders accurate ~32% fill instead of 1M distortion', s5);
  ok(s5.akTagText === 'BigModel API' && s5.akBadge === '按量直连',
    'official direct API Key session renders apikey badge and avoids Coding Plan panel', s5);

  /* ---- 6. Switching back to official Coding Plan restores full native layout ---- */
  const s6 = JSON.parse(await ev(`JSON.stringify((function(){
    window.__zprism.setContext({
      sessionId: ${JSON.stringify(SID)},
      providerId: 'account:bigmodel-individual-coding-plan',
      providerKind: 'plan',
      providerName: 'Coding Plan',
      protocol: 'anthropic',
      model: 'GLM-5.3-Flash',
      input: 37800, output: 500, cacheRead: 37300, cacheWrite: 0,
      tokens: 38300, capacity: 1000000, capacitySource: 'config',
      at: ${now}, compacted: false
    });
    var pop = document.getElementById('zprism-vial-pop');
    var rebtn = document.getElementById('zp-vc-refresh');
    var tq = pop.querySelector('.zp-vc-tab[data-vtab="quota"]');
    return {
      planName: pop.querySelector('.zp-vc-planname').textContent,
      rebtnVisible: Boolean(rebtn && !rebtn.hidden),
      tabQuotaOn: Boolean(tq && tq.classList.contains('on')),
      tabQuotaText: tq ? tq.textContent : null,
      mainQuotaRows: pop.querySelectorAll('.zp-vc-quota .zp-vc-qrow').length,
      bgTrigExists: Boolean(document.getElementById('zp-bgq-trigger')),
      provTagExists: Boolean(pop.querySelector('[data-zp-prov-tag]'))
    };
  })())`));
  ok(s6.planName === 'Coding Plan' && s6.rebtnVisible && s6.tabQuotaOn && s6.tabQuotaText === '额度' &&
     s6.mainQuotaRows === 3 && !s6.bgTrigExists && !s6.provTagExists,
    'switching back to official Coding Plan restores 3 main quota rows, header ↻ & hides bg trigger', s6);

  /* ---- 7. Draft session follows the composer's live model selection -----
   * An unsent draft (data-session-id="draft") has no model_usage rows, so the
   * daemon ctx carries no provider metadata and the card used to fall back
   * to Coding Plan / "暂无数据" even when a third-party model was selected.
   * The payload projects the host's live selection onto the draft ctx:
   *   1) chat-model-select-trigger[data-model-current-value] (host 4.1.2
   *      encodes as custom:<enc(provider)>[:<enc(model)>]; legacy unencoded
   *      builtin:<id>:<model> is handled too)
   *   2) [data-session-id="draft"][data-initial-draft-provider|-model]
   * providerCatalog (riding setData) supplies name/protocol/capacity with the
   * same precedence as fetchContext; draftCapacity is the independent switch
   * gating ONLY the capacity write-back (provider following stays on). */
  const PANE_SEL = '[data-testid="v4-session-pane-workspace-main"]';
  const TRIG_SEL = '[data-testid="chat-model-select-trigger"]';
  const DRAFT_CTX = {
    sessionId: 'draft', model: null, input: 0, output: 0,
    cacheRead: 0, cacheWrite: 0, tokens: 0, capacity: 0, at: null,
    compacted: false, empty: true,
  };
  const draftData = Object.assign({}, QUOTA_DATA, { providerCatalog: PROVIDER_CATALOG });
  const selValue = (pid, mid) => 'custom:' + encodeURIComponent(pid) + ':' + encodeURIComponent(mid);
  ok(DAEMON_SRC.includes('providerCatalogSnapshot') && /draftCapacity:\s*'on'/.test(DAEMON_SRC),
    'daemon pushes providerCatalog every cycle and defaults draftCapacity to on');

  await ev(`(function(){
    window.__zprism.setData(${JSON.stringify(draftData)});
    window.__zprism.setContext(${JSON.stringify(DRAFT_CTX)});
    document.querySelector(${JSON.stringify(TRIG_SEL)}).setAttribute('data-model-current-value', ${JSON.stringify(selValue('magpie', 'workbuddy/glm-5.3-flash'))});
    document.querySelector(${JSON.stringify(PANE_SEL)}).setAttribute('data-session-id', 'draft');
  })()`);
  const draftReady = await waitFor(() => ev(`(function(){
    var c = window.__zprism.getContext();
    return Boolean(c && c.sessionId === 'draft' && c.providerId === 'magpie' && c.capacity === 1000000);
  })()`), 5000, 60);
  ok(draftReady, 'flipping data-session-id to draft enriches the ctx from the composer selection');

  const s7a = JSON.parse(await ev(`JSON.stringify((function(){
    var pop = document.getElementById('zprism-vial-pop');
    var qtab = pop.querySelector('.zp-vc-tab[data-vtab="quota"]');
    var provTag = pop.querySelector('[data-zp-prov-tag]');
    var c = window.__zprism.getContext();
    return {
      ctx: { providerId: c.providerId, providerKind: c.providerKind, providerName: c.providerName,
             protocol: c.protocol, model: c.model, capacity: c.capacity, capacitySource: c.capacitySource, empty: c.empty },
      open: pop.style.display === 'block',
      rebtnHidden: Boolean(document.getElementById('zp-vc-refresh').hidden),
      tabOn: Boolean(qtab && qtab.classList.contains('on')),
      tabText: qtab ? qtab.textContent : null,
      planName: pop.querySelector('.zp-vc-planname').textContent,
      provTagKind: provTag ? provTag.getAttribute('data-zp-prov-tag') : null,
      provTagText: provTag ? provTag.textContent : null,
      modelText: pop.querySelector('.zp-vc-mname').textContent,
      qRows: pop.querySelectorAll('.zp-vc-quota .zp-vc-qrow').length,
      qBoxText: pop.querySelector('.zp-vc-quota').textContent
    };
  })())`));
  ok(s7a.ctx.providerId === 'magpie' && s7a.ctx.providerKind === 'third' && s7a.ctx.providerName === 'magpie' &&
     s7a.ctx.protocol === 'anthropic' && s7a.ctx.model === 'workbuddy/glm-5.3-flash' &&
     s7a.ctx.capacity === 1000000 && s7a.ctx.capacitySource === 'config' && s7a.ctx.empty === true,
    'draft ctx carries the selected provider/model and catalog capacity (1M)', s7a.ctx);
  ok(s7a.open && s7a.rebtnHidden && s7a.tabOn && s7a.tabText === '提供商' &&
     s7a.planName === 'magpie' && s7a.provTagKind === 'third' && s7a.provTagText === 'magpie' &&
     s7a.modelText === 'workbuddy/glm-5.3-flash' && s7a.qRows === 0,
    'draft popover opens on the provider tab with model row, no Coding Plan rows & no ↻', s7a);
  ok(s7a.qBoxText.includes('anthropic') && s7a.qBoxText.includes('1.0m · 配置校准'),
    'draft provider tab shows protocol and calibrated capacity', s7a.qBoxText);

  /* 7b. Live model switch while the draft is open (no session flip) */
  await ev(`document.querySelector(${JSON.stringify(TRIG_SEL)}).setAttribute('data-model-current-value', ${JSON.stringify(selValue(UUID_PROV, 'minimax-m2.7'))})`);
  const draftSwitched = await waitFor(() => ev(`(function(){
    var c = window.__zprism.getContext();
    return Boolean(c && c.providerId === ${JSON.stringify(UUID_PROV)} && c.capacity === 200000);
  })()`), 5000, 60);
  ok(draftSwitched, 'live data-model-current-value switch re-enriches the same draft ctx');
  const s7b = JSON.parse(await ev(`JSON.stringify((function(){
    var pop = document.getElementById('zprism-vial-pop');
    var provTag = pop.querySelector('[data-zp-prov-tag]');
    var c = window.__zprism.getContext();
    return {
      ctx: { providerId: c.providerId, providerName: c.providerName, protocol: c.protocol, model: c.model,
             capacity: c.capacity, capacitySource: c.capacitySource },
      provTagText: provTag ? provTag.textContent : null,
      modelText: pop.querySelector('.zp-vc-mname').textContent,
      qBoxText: pop.querySelector('.zp-vc-quota').textContent
    };
  })())`));
  ok(s7b.ctx.providerName === 'minimax' && s7b.ctx.protocol === 'openai-compatible' &&
     s7b.ctx.model === 'minimax-m2.7' && s7b.ctx.capacity === 200000 && s7b.ctx.capacitySource === 'config' &&
     s7b.provTagText === 'minimax' && s7b.modelText === 'minimax-m2.7' &&
     s7b.qBoxText.includes('200k · 配置校准'),
    'draft card follows the UUID minimax selection with its 200K calibration', s7b);

  /* 7c. Selecting an official plan model restores the Coding Plan panel */
  await ev(`document.querySelector(${JSON.stringify(TRIG_SEL)}).setAttribute('data-model-current-value', ${JSON.stringify(selValue('account:bigmodel-individual-coding-plan', 'GLM-5.3-Flash'))})`);
  const draftPlan = await waitFor(() => ev(`(function(){
    var c = window.__zprism.getContext();
    return Boolean(c && c.providerKind === 'plan');
  })()`), 5000, 60);
  ok(draftPlan, 'selecting a plan model flips the draft ctx back to plan kind');
  const s7c = JSON.parse(await ev(`JSON.stringify((function(){
    var pop = document.getElementById('zprism-vial-pop');
    var qtab = pop.querySelector('.zp-vc-tab[data-vtab="quota"]');
    return {
      planName: pop.querySelector('.zp-vc-planname').textContent,
      rebtnVisible: Boolean(document.getElementById('zp-vc-refresh') && !document.getElementById('zp-vc-refresh').hidden),
      tabOn: Boolean(qtab && qtab.classList.contains('on')),
      tabText: qtab ? qtab.textContent : null,
      mainQuotaRows: pop.querySelectorAll('.zp-vc-quota .zp-vc-qrow').length,
      provTagExists: Boolean(pop.querySelector('[data-zp-prov-tag]'))
    };
  })())`));
  ok(s7c.planName === 'Coding Plan' && s7c.rebtnVisible && s7c.tabOn && s7c.tabText === '额度' &&
     s7c.mainQuotaRows === 3 && !s7c.provTagExists,
    'draft card restores the native Coding Plan panel when a plan model is selected', s7c);

  /* 7d. Independent switch: draftCapacity=off keeps provider following but
   * drops the capacity write-back (ticks stay percent-based, no cap row) */
  await ev(`(function(){
    window.__zprism.config.setSnapshot({ draftCapacity: 'off' });
    document.querySelector(${JSON.stringify(TRIG_SEL)}).setAttribute('data-model-current-value', ${JSON.stringify(selValue('magpie', 'workbuddy/glm-5.3-flash'))});
  })()`);
  const draftOff = await waitFor(() => ev(`(function(){
    var c = window.__zprism.getContext();
    return Boolean(c && c.providerId === 'magpie');
  })()`), 5000, 60);
  ok(draftOff, 'draft provider following still works with draftCapacity off');
  const s7d = JSON.parse(await ev(`JSON.stringify((function(){
    var pop = document.getElementById('zprism-vial-pop');
    var provTag = pop.querySelector('[data-zp-prov-tag]');
    var c = window.__zprism.getContext();
    return {
      capacity: c.capacity, capacitySource: c.capacitySource, providerKind: c.providerKind,
      provTagText: provTag ? provTag.textContent : null,
      qBoxText: pop.querySelector('.zp-vc-quota').textContent,
      qRows: pop.querySelectorAll('.zp-vc-quota .zp-vc-qrow').length
    };
  })())`));
  ok(s7d.capacity === 0 && s7d.capacitySource === null && s7d.providerKind === 'third' &&
     s7d.provTagText === 'magpie' && s7d.qRows === 0 &&
     !s7d.qBoxText.includes('配置校准') && !s7d.qBoxText.includes('1.0m'),
    'draftCapacity=off keeps the provider tab but writes back zero capacity', s7d);

  /* 7e. No selection at all (fresh draft, trigger unset) → Coding Plan */
  await ev(`(function(){
    window.__zprism.config.setSnapshot({ draftCapacity: 'on' });
    document.querySelector(${JSON.stringify(TRIG_SEL)}).removeAttribute('data-model-current-value');
  })()`);
  const draftNone = await waitFor(() => ev(`(function(){
    var c = window.__zprism.getContext();
    return Boolean(c && c.sessionId === 'draft' && c.providerId === null);
  })()`), 5000, 60);
  ok(draftNone, 'clearing the selection clears the draft provider fields');
  const s7e = JSON.parse(await ev(`JSON.stringify((function(){
    var pop = document.getElementById('zprism-vial-pop');
    var qtab = pop.querySelector('.zp-vc-tab[data-vtab="quota"]');
    var c = window.__zprism.getContext();
    return {
      providerKind: c.providerKind, providerName: c.providerName, capacity: c.capacity,
      sid: window.__zprism.getSessionId(),
      planName: pop.querySelector('.zp-vc-planname').textContent,
      tabText: qtab ? qtab.textContent : null,
      mainQuotaRows: pop.querySelectorAll('.zp-vc-quota .zp-vc-qrow').length,
      provTagExists: Boolean(pop.querySelector('[data-zp-prov-tag]'))
    };
  })())`));
  ok(s7e.providerKind === null && s7e.providerName === null && s7e.capacity === 0 && s7e.sid === 'draft' &&
     s7e.planName === 'Coding Plan' && s7e.tabText === '额度' && s7e.mainQuotaRows === 3 && !s7e.provTagExists,
    'selection-free draft falls back to the Coding Plan panel', s7e);

  /* ---- 7b. Q3 credibility on the third-party surfaces: the floating card gets
   * the dot only (it is a summary, not the detail page), and a pool the data
   * plane disowns loses its trigger percentage instead of lying in shorthand ---- */
  {
    const t0 = Date.now();
    const CRED_QUOTA = {
      quota: {
        fiveHour: { used: 100, limit: 100, resetAt: t0 + 90 * 60_000, freshness: 'stale', validity: 'valid', acquiredAt: t0 - 22 * 60_000, forecast: null },
        weekly: { used: 8500, limit: 10000, resetAt: t0 + 5 * 86_400_000, freshness: 'fresh', validity: 'invalid', invalidReason: 'owner-changed', acquiredAt: t0, forecast: null },
        mcp: { used: 0, limit: 4000, refreshAt: t0 + 19 * 3_600_000, freshness: 'fresh', validity: 'valid', acquiredAt: t0, forecast: null },
      },
      reset: { fiveHour: 0, weekly: 4, total: 4 },
    };
    const s7b = JSON.parse(await ev(`JSON.stringify((function(){
      window.__zprism.setContext({
        sessionId: ${JSON.stringify(SID)}, providerId: 'magpie', providerKind: 'third', providerName: 'magpie',
        protocol: 'anthropic', model: 'workbuddy/glm-5.3-flash',
        input: 37800, output: 500, cacheRead: 37300, cacheWrite: 0, tokens: 38300, capacity: 1000000,
        capacitySource: 'config', at: ${t0},
        sessionUsage: { turns: 14, tokensIn: 412000, tokensOut: 18400, cacheRead: 396000 }, compacted: false
      });
      window.__zprism.setData(${JSON.stringify(CRED_QUOTA)});
      var trig = document.getElementById('zp-bgq-trigger');
      if (trig) trig.click();
      var card = document.getElementById('zprism-bgquota-card');
      var rows = card ? [...card.querySelectorAll('.zp-vc-qrow')] : [];
      return {
        open: Boolean(card && card.classList.contains('open')),
        dots: rows.map(function (el) { return el.querySelector('.zp-qcred') ? el.querySelector('.zp-qcred').getAttribute('data-zp-qcred') : null; }),
        sentences: card ? card.querySelectorAll('.zp-vc-qcred').length : -1,
        titles: rows.map(function (el) { return el.getAttribute('title') || ''; }),
        forecasts: card ? card.querySelectorAll('[data-zp-forecast]').length : -1,
        trigText: trig ? trig.textContent.replace(/\\s+/g, ' ').trim() : null
      };
    })())`));
    ok(s7b.open && JSON.stringify(s7b.dots) === '["stale","invalid",null]',
      'floating bg-quota card marks stale and invalid pools, leaves the credible one clean', s7b.dots);
    ok(s7b.sentences === 0,
      'the floating card keeps the mark only: credibility sentences stay in the vial popover', s7b.sentences);
    ok(/陈旧/.test(s7b.titles[0]) && /已失效/.test(s7b.titles[1]) && !/陈旧|已失效/.test(s7b.titles[2]),
      'each marked row carries its own sentence in the tooltip; an unmarked row carries none', s7b.titles);
    ok(s7b.forecasts === 0, 'a stale or invalidated pool never keeps a forecast row', s7b.forecasts);
    ok(/5h 100%/.test(s7b.trigText) && /–/.test(s7b.trigText) && !/周 85%/.test(s7b.trigText),
      'trigger summary keeps the last true stale reading but dashes a disowned pool instead of quoting it', s7b.trigText);
    await ev(`(function(){ var c = document.getElementById('zprism-bgquota-card'); if (c && c.classList.contains('open')) c.querySelector('#zp-bgq-close').click(); })()`);
    await sleep(60);
  }

  /* ---- 7c. Both refresh entries share one state machine: a disposition seen by
   * either the background pull or a click paints the same story on the floating
   * card ↻ and the popover ↻ (mocked gateway, shifted clock so nothing sleeps) ---- */
  {
    const PARTIAL = '部分来源未更新，稍后再试';
    const DONE = '额度已刷新';
    const read = async () => JSON.parse(await ev(`JSON.stringify((function(){
      var pick = function (id) {
        var b = document.getElementById(id);
        return b ? { t: b.textContent, title: b.title,
                     fail: b.classList.contains('fail'), ok: b.classList.contains('ok'),
                     loading: b.classList.contains('loading') } : null;
      };
      return { bg: pick('zp-bgq-refresh'), vc: pick('zp-vc-refresh'),
               calls: (window.__zpQCalls || []).slice() };
    })())`));
    try {
      await ev(`(function(){
        ${virtualClock(40000)}
        window.__zpQResp = { ok: true, disposition: 'partial', refreshId: 'r1' };
        window.__zpQCalls = [];
        window.__zpRealFetch = window.fetch;
        window.fetch = function (url, init) {
          if (String(url).indexOf('/quota-refresh') >= 0) {
            window.__zpQCalls.push(String((init && init.body) || ''));
            return Promise.resolve({ ok: true, json: function () { return Promise.resolve(window.__zpQResp); } });
          }
          return window.__zpRealFetch.apply(this, arguments);
        };
        window.__zprism.setLang('zh');
        window.__zprism.omni.setMeta({ baseUrl: 'http://127.0.0.1:1', token: 'tk7c' });
        window.__zprism.vial.open();
        var trig = document.getElementById('zp-bgq-trigger');
        if (trig) trig.click();
      })()`);
      const pin = await ev(virtualClockClean());
      ok(virtualClockHolds(pin, 40000),
        'the pinned clock really runs 40s ahead — a leftover variable is not a wrapped Date.now', pin);
      await sleep(150);

      /* Opening a surface pulls `access`; a partial round has to become visible on
       * BOTH buttons without a single click — a button that looks idle while it
       * refuses clicks is the dishonest case this guards. */
      const seen = await waitFor(async () => {
        const st = await read();
        return Boolean(st.bg && st.bg.fail && st.bg.title === PARTIAL);
      }, 3000, 40);
      const s7c = await read();
      ok(seen && Boolean(s7c.bg) && s7c.bg.fail && s7c.bg.t === '↻' && s7c.bg.title === PARTIAL,
        'a partial round from the background pull turns the floating card ↻ amber with its own tooltip, no click needed', s7c);
      ok(Boolean(s7c.vc) && s7c.vc.fail === true && s7c.vc.fail === s7c.bg.fail &&
         s7c.vc.ok === s7c.bg.ok && s7c.vc.t === s7c.bg.t && s7c.vc.title === s7c.bg.title,
        'the popover ↻ reads the identical amber state (one disposition, never two stories)', s7c);

      /* the retry cooldown belongs to the pair, not to whichever entry hit it */
      const cooled = s7c.calls.length;
      await ev(`document.getElementById('zp-bgq-refresh').click()`);
      await sleep(250);
      const during = await read();
      ok(during.calls.length === cooled && during.bg.fail && during.bg.title === PARTIAL,
        'clicking the other entry inside the shared cooldown sends nothing and keeps explaining why', { cooled, after: during.calls });

      /* a completed round clears the tint on both, and the card really forces */
      await ev(`window.__zpQResp = { ok: true, disposition: 'completed', refreshed: true, refreshId: 'r2' };
        ${virtualClockAdvance(30000)}
        document.getElementById('zp-bgq-refresh').click();`);
      const done = await waitFor(async () => {
        const st = await read();
        return Boolean(st.vc && st.vc.t === '✓' && st.bg && st.bg.t === '✓');
      }, 3000, 40);
      const dState = await read();
      ok(done && dState.bg.ok && !dState.bg.fail && dState.bg.title === DONE &&
         dState.vc.ok && dState.vc.title === dState.bg.title,
        'a completed card click turns both ↻ into ✓ with the same wording', dState);
      ok(dState.calls.some((c) => /"force"/.test(c)),
        'the floating card really asks the daemon for a force round', dState.calls);

      /* and the reverse door: a click on the popover ↻ repaints the card */
      await ev(`window.__zpQResp = { ok: true, disposition: 'partial', refreshId: 'r3' };
        ${virtualClockAdvance(30000)}
        document.getElementById('zp-vc-refresh').click();`);
      const rev = await waitFor(async () => {
        const st = await read();
        return Boolean(st.bg && st.bg.fail && st.bg.title === PARTIAL);
      }, 3000, 40);
      const rState = await read();
      ok(rev && rState.vc.fail && rState.vc.title === rState.bg.title,
        'a partial round started from the popover repaints the floating card too — one state machine, two doors', rState);
      ok(rState.calls.some((c) => /"access"/.test(c)) && rState.calls.some((c) => /"force"/.test(c)),
        'the automatic access pull and the manual click both flow through the disposition path', rState.calls);
    } finally {
      await ev(`(function(){
        ${virtualClockRestore()}
        if (window.__zpRealFetch) { window.fetch = window.__zpRealFetch; delete window.__zpRealFetch; }
        delete window.__zpQResp; delete window.__zpQCalls;
        window.__zprism.omni.setMeta(null);
        var c = document.getElementById('zprism-bgquota-card');
        if (c && c.classList.contains('open')) c.querySelector('#zp-bgq-close').click();
        window.__zprism.vial.close();
      })()`);
      await sleep(60);
    }
    const after = await ev(virtualClockClean());
    ok(virtualClockRestored(after),
      'the disposition section leaves no injected clock behind', after);
  }

  /* ---- 7d. `failed` is the opposite of neutral: the protocol ran and every
   * source missed, so it takes the failure branch — amber ↻ + 刷新失败 wording
   * + the shared 15s cooldown, for the clicked round AND a background pull.
   * Pre-fix it fell through the neutral stay-put branch: no tint, no cooldown,
   * a second click after the 5s throttle re-sent immediately. ---- */
  {
    const FAILED = '刷新失败，稍后再试';
    const read = async () => JSON.parse(await ev(`JSON.stringify((function(){
      var pick = function (id) {
        var b = document.getElementById(id);
        return b ? { t: b.textContent, title: b.title,
                     fail: b.classList.contains('fail'), ok: b.classList.contains('ok'),
                     loading: b.classList.contains('loading') } : null;
      };
      return { bg: pick('zp-bgq-refresh'), vc: pick('zp-vc-refresh'),
               calls: (window.__zpQCalls || []).slice() };
    })())`));
    try {
      await ev(`(function(){
        /* §7c leaves a live partial cooldown anchored in ITS virtual timeline
         * (~115s ahead of its real pin) on this shared state machine — this
         * section pins far enough ahead that that anchor is already expired,
         * then the beats below anchor fresh cooldowns on their own clock. */
        ${virtualClock(300000)}
        window.__zpQResp = { ok: true, refreshId: 'rA' };  // no disposition: open pull stays neutral
        window.__zpQCalls = [];
        window.__zpRealFetch = window.fetch;
        window.fetch = function (url, init) {
          if (String(url).indexOf('/quota-refresh') >= 0) {
            window.__zpQCalls.push(String((init && init.body) || ''));
            return Promise.resolve({ ok: true, json: function () { return Promise.resolve(window.__zpQResp); } });
          }
          return window.__zpRealFetch.apply(this, arguments);
        };
        window.__zprism.setLang('zh');
        window.__zprism.omni.setMeta({ baseUrl: 'http://127.0.0.1:1', token: 'tk7d' });
        window.__zprism.vial.open();
        var trig = document.getElementById('zp-bgq-trigger');
        if (trig) trig.click();
      })()`);
      /* Same section, same seam as §7c: the 300s pin used to be trusted blind, so
       * a section whose clock silently failed to install would read real time and
       * still see the cooldown hold for its own reasons. Prove it landed. */
      const pinD = await ev(virtualClockClean());
      ok(virtualClockHolds(pinD, 300000),
        'the failed-disposition section pins its own clock 5min ahead before the beats start', pinD);
      await sleep(150);
      const idle = await read();
      ok(Boolean(idle.bg) && !idle.bg.fail && !idle.bg.ok,
        'the open pull with no disposition stays neutral — the baseline really is untinted', idle);

      /* manual click on a failed round: failure branch, not silence */
      await ev(`window.__zpQResp = { ok: true, disposition: 'failed', refreshId: 'rF' };
        document.getElementById('zp-bgq-refresh').click();`);
      const f = await waitFor(async () => {
        const st = await read();
        return Boolean(st.bg && st.bg.fail && st.bg.title === FAILED);
      }, 3000, 40);
      const fState = await read();
      ok(f && fState.bg.fail && fState.bg.t === '↻' && fState.bg.title === FAILED,
        'a clicked round that reports every source failed paints 刷新失败 amber — not neutral silence', fState);
      ok(Boolean(fState.vc) && fState.vc.fail && fState.vc.title === FAILED,
        'the popover ↻ mirrors the failed state (one state machine, two doors)', fState);

      /* past the 5s throttle, inside the 15s cooldown: refused, still explaining */
      const cooled = fState.calls.length;
      await ev(`${virtualClockAdvance(8000)}
        document.getElementById('zp-bgq-refresh').click();`);
      await sleep(250);
      const during = await read();
      ok(during.calls.length === cooled && during.bg.fail && during.bg.title === FAILED,
        'a retry 8s after the failed round is refused by the cooldown and keeps explaining why', { cooled, after: during.calls });

      /* past the cooldown a click sends again and can still succeed */
      await ev(`window.__zpQResp = { ok: true, disposition: 'completed', refreshed: true, refreshId: 'rD' };
        ${virtualClockAdvance(20000)}
        document.getElementById('zp-bgq-refresh').click();`);
      const done = await waitFor(async () => {
        const st = await read();
        return Boolean(st.bg && st.bg.ok && st.bg.t === '✓');
      }, 3000, 40);
      const dState = await read();
      ok(done && dState.calls.length === cooled + 1,
        'past the failed cooldown the next click really sends again (exactly one force POST)', dState.calls);
      ok(done && dState.bg.ok && !dState.bg.fail,
        'the recovered round clears the failed tint', dState.bg);

      /* siblings sweep in the same family: a BACKGROUND access pull that
       * reports failure paints the same state with no click at all */
      await ev(`window.__zpQResp = { ok: true, disposition: 'failed', refreshId: 'rB' };
        ${virtualClockAdvance(10000)}
        document.getElementById('zp-bgq-close').click();`);
      await sleep(80);
      await ev(`var trig = document.getElementById('zp-bgq-trigger'); if (trig) trig.click();`);
      const bgF = await waitFor(async () => {
        const st = await read();
        return Boolean(st.bg && st.bg.fail && st.bg.title === FAILED);
      }, 3000, 40);
      const bgState = await read();
      ok(bgF && bgState.bg.fail && bgState.bg.title === FAILED &&
         bgState.calls.some((c) => /"access"/.test(c)),
        'a background access pull reporting failure paints 刷新失败 too — same settle, no click needed', bgState);
    } finally {
      await ev(`(function(){
        ${virtualClockRestore()}
        if (window.__zpRealFetch) { window.fetch = window.__zpRealFetch; delete window.__zpRealFetch; }
        delete window.__zpQResp; delete window.__zpQCalls;
        window.__zprism.omni.setMeta(null);
        var c = document.getElementById('zprism-bgquota-card');
        if (c && c.classList.contains('open')) c.querySelector('#zp-bgq-close').click();
        window.__zprism.vial.close();
      })()`);
      await sleep(60);
    }
    const afterD = await ev(virtualClockClean());
    ok(virtualClockRestored(afterD),
      'the failed-disposition section leaves no injected clock behind', afterD);
  }

  /* ---- 8. UNMOUNT_SNIPPET removes #zprism-bgquota-card & style cleanly ---- */
  await ev(UNMOUNT_SNIPPET);
  const s7 = JSON.parse(await ev(`JSON.stringify({
    card: Boolean(document.getElementById('zprism-bgquota-card')),
    style: Boolean(document.getElementById('zprism-bgquota-style'))
  })`));
  ok(!s7.card && !s7.style, 'UNMOUNT_SNIPPET removes #zprism-bgquota-card and #zprism-bgquota-style cleanly', s7);
} catch (err) {
  ok(false, `unexpected test error: ${err && err.stack ? err.stack : err}`);
} finally {
  try { cdp?.close(); } catch {}
  try { chrome.kill('SIGKILL'); } catch {}
  try { srv.close(); } catch {}
  await sleep(150);
  rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
