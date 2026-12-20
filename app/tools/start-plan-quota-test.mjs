#!/usr/bin/env node
// start-plan-quota-test.mjs — offline Headless Chrome verification for the
// plan-kind axis. The host provider schema is {family, planKind}; this suite
// pins the start-plan tier (the free "体验套餐" grant):
//   • Vial popover bottom header names the tier after the host's own
//     connection-mode label (体验套餐 / Start Plan); the paid personal tier
//     keeps its historical "Coding Plan" wording.
//   • HUD stays quiet about the monitor source on a start-plan session: that
//     source answers 200 with no 5h/weekly pool for this tier, so an "empty"
//     observation is not a quota fault. The same observation on a paid plan
//     session still raises the warning.
//   • Draft sessions read the catalog entry of their own tier.
//   • Peak/off-peak rate badges stay on Coding Plan rows; the start-plan row
//     gets none (the rate tables describe the paid plan only).
//   • Balance surface (08n, fed through setStartPlan()): the HUD renders one
//     summary row above TODAY (variant C: plan + free tag + per-bucket toggle,
//     bar, sub line, alert only when something is wrong) and the vial popover
//     renders grouped per-bucket rows (variant B: one-time grants first, daily
//     buckets listed separately, never summed). The counter follows the global
//     used/remaining switch; values use the M/K units; an absent, unparseable or
//     expired reading never renders as a zero balance.
//   • Settings-page reader (08n, the writer in the shipped flow): while the
//     host's Settings is open, the settings tick reads the model provider's
//     Start Plan card — h4 今日余额, one block per limit: label / [percent +
//     reset label] / bar / "remaining / total" — straight out of the DOM. The
//     fixture is rebuilt from the host's own components and formats its dates
//     with the page's Intl, so the reader is pinned to the markup and the date
//     shapes (en-US, en-GB day-first, Indonesian dot time, Cyrillic month
//     names) it will meet. Figures are cross-checked against the bar; the
//     reading is period-unknown (neutral group, no expiry alarm, a lapse reads
//     待刷新, never "expired"); only inside Settings; a live tick must not
//     overwrite a setStartPlan() reading, so the card leaves the page first.
//   • Persistence (localStorage key __zprism-start-plan, disclosed in
//     SECURITY.md and both READMEs): a readable reading is written on every
//     commit, an unreadable or cleared one removes the key, and a reload of
//     the payload — the daemon's hot-upgrade path, a different content hash
//     boots a new generation in the same page — restores it before the first
//     paint. The store is untrusted input (normalized again, non-v1 dropped
//     with the key) and is not part of the settings export.
// Usage: node app/tools/start-plan-quota-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../cdp.mjs';
import { findChrome, chromeHeadlessArgs, isCiEnvironment, rmRf, devToolsPortMatch, waitForFixtureDocument, waitForPageTarget } from './find-chrome.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

console.log('Start-plan tier: popover label, HUD quiet on empty monitor, draft catalog, peak badge, balance surface, settings-card reader (headless Chrome):');

const SID = 'sess_startplan01-1111-2222-3333-444444444444';
const PANE_SEL = '[data-testid="v4-session-pane-workspace-main"]';
const TRIG_SEL = '[data-testid="chat-model-select-trigger"]';
const selValue = (pid, mid) => 'custom:' + encodeURIComponent(pid) + ':' + encodeURIComponent(mid);
const now = Date.now();

/* Daemon projection of ~/.zcode/v2/config.json (providerCatalogSnapshot).
 * The two plan entries of one family, with different per-model limits so a
 * suite can tell which entry a route read. */
const PROVIDER_CATALOG = {
  'builtin:bigmodel-coding-plan': {
    name: 'BigModel - Coding Plan', protocol: 'anthropic',
    models: { 'GLM-5.3-Flash': { capacity: 1_000_000, source: 'config' } },
  },
  // the host labels this entry "BigModel- Coding Plan" too
  'builtin:bigmodel-start-plan': {
    name: 'BigModel- Coding Plan', protocol: 'anthropic',
    models: { 'GLM-5.3-Flash': { capacity: 200_000, source: 'config' } },
  },
};

/* Live shape of a quota round on a start-plan account (2026-12-20): the
 * monitor source answered 200 with no 5h/weekly pool, so the round records an
 * "empty" failed observation and carries no pool numbers at all. */
const START_DATA = {
  quota: {
    obs: {
      roundAt: now, ownerKnown: true, ownerStable: true,
      ownerChangedDuringRound: false, ownerChangedSinceLastRound: false,
      sources: {
        monitor: { source: 'monitor', attemptResult: 'failed', errorClass: 'empty', acquiredAt: null, pools: { fiveHour: false, weekly: false } },
        mcp: { source: 'mcp', attemptResult: 'failed', errorClass: 'auth', acquiredAt: null, pools: { mcp: false } },
      },
    },
  },
  reset: {},
  usage: { requests: 3, tokensIn: 1_200_000, tokensOut: 40_000, cacheRead: 900_000, models: [] },
  providerCatalog: PROVIDER_CATALOG,
};

const CTX_START = {
  sessionId: SID, providerId: 'account:bigmodel-start-plan', providerKind: 'plan',
  planKind: 'start-plan', providerName: 'Start Plan', protocol: 'anthropic',
  model: 'GLM-5.4', input: 124000, output: 2000, cacheRead: 76000, cacheWrite: 0,
  tokens: 126000, capacity: 0, at: now,
  sessionUsage: { turns: 12, tokensIn: 412000, tokensOut: 18400, cacheRead: 396000 },
  compacted: false,
};
const CTX_PAID = Object.assign({}, CTX_START, {
  providerId: 'account:bigmodel-individual-coding-plan', planKind: 'individual-coding-plan', providerName: 'Coding Plan',
});
const DRAFT_CTX = {
  sessionId: 'draft', model: null, input: 0, output: 0,
  cacheRead: 0, cacheWrite: 0, tokens: 0, capacity: 0, at: null,
  compacted: false, empty: true,
};

const profile = mkdtempSync(join(tmpdir(), 'zprism-startplan-chrome-'));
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

let cdpPort = 0;
let cdp = null;
try {
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    const m = devToolsPortMatch(profile, stderr);
    if (m) { cdpPort = Number(m[1]); break; }
    await sleep(100);
  }
  if (!cdpPort) throw new Error(`Chrome CDP failed to start: ${stderr.slice(0, 300)}`);

  const page = await waitForPageTarget(listTargets, cdpPort, { ms: 10_000, urlIncludes: `127.0.0.1:${portHttp}` });
  if (!page) throw new Error(`page target not found on cdp ${cdpPort}`);
  cdp = new CdpClient(page.webSocketDebuggerUrl);
  await cdp.connect();
  const ev = async (expr) => {
    const r = await cdp.evalJson(expr);
    if (r && r.error) throw new Error(`PAGE-EVAL-ERR: ${r.error}`);
    return r ? r.value : undefined;
  };
  const diag = async () => {
    try {
      return await ev(`JSON.stringify({ href: String(location.href).slice(0, 60), ready: document.readyState,
        zpGen: (window.__zpGen || null), hasApi: Boolean(window.__zprism), hasBody: Boolean(document.getElementById('zp-body')) })`);
    } catch (e) { return `diag error: ${e && e.message}`; }
  };
  /* poll helper with a page-state line on timeout (a bare "timeout" is not a report) */
  const waitFor = async (fn, timeoutMs, stepMs) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      let v = null;
      try { v = await fn(); } catch (e) { v = null; }
      if (v) return v;
      await sleep(stepMs);
    }
    console.warn(`  waitFor timeout after ${timeoutMs}ms — page: ${await diag()}`);
    return null;
  };

  ok(Boolean(await waitForFixtureDocument(cdp, `127.0.0.1:${portHttp}`, '[data-session-id]')),
    'fixture document committed before boot injection');
  await ev(BOOT_SRC);
  const booted = await waitFor(() => ev(`Boolean(window.__zprism && window.__zprism.setContext)`), 10_000, 80);
  ok(booted, 'boot.js mounted cleanly');

  /* ---- 1. Start-plan session: tier label + quiet HUD -------------------
   * The HUD body repaints on data pushes (and language changes), not on
   * setContext, so every ctx switch here is followed by a setData — the next
   * daemon push — before the warning row is read. */
  await ev(`(function(){
    window.__zprism.setLang('zh');
    window.__zprism.setContext(${JSON.stringify(CTX_START)});
    window.__zprism.setData(${JSON.stringify(START_DATA)});
    window.__zprism.vial.open();
  })()`);
  await sleep(150);
  const popState = async () => JSON.parse(await ev(`JSON.stringify((function(){
    var pop = document.getElementById('zprism-vial-pop');
    var name = pop.querySelector('.zp-vc-planname');
    return {
      open: pop.style.display === 'block',
      lang: window.__zprism.getLang(),
      planName: name ? name.textContent : null,
      hudWarn: Boolean(document.getElementById('zp-hud-warn')),
      qRows: pop.querySelectorAll('.zp-vc-quota .zp-vc-qrow').length
    };
  })())`));
  const s1 = await popState();
  ok(s1.open && s1.lang === 'zh', 'start-plan popover opens in zh', s1);
  ok(s1.planName === '体验套餐', 'zh: popover bottom header names the start plan after the host label 体验套餐', s1);
  ok(s1.qRows === 0, 'start-plan popover renders no 5h/weekly meter rows (the monitor source has none for this tier)', s1);
  ok(!s1.hudWarn, 'HUD raises no quota warning for an empty monitor observation on a start-plan session', s1);

  /* ---- 2. English label ------------------------------------------------- */
  await ev(`(function(){ window.__zprism.setLang('en'); window.__zprism.vial.open(); })()`);
  await sleep(120);
  const s2 = await popState();
  ok(s2.lang === 'en' && s2.planName === 'Start Plan', 'en: popover bottom header reads Start Plan', s2);
  await ev(`window.__zprism.setLang('zh')`);

  /* ---- 3. Paid personal plan: historical wording + warning unchanged ---- */
  await ev(`(function(){
    window.__zprism.setContext(${JSON.stringify(CTX_PAID)});
    window.__zprism.setData(${JSON.stringify(START_DATA)});
    window.__zprism.vial.open();
  })()`);
  await sleep(150);
  const s3 = await popState();
  ok(s3.planName === 'Coding Plan', 'paid personal plan keeps the historical Coding Plan header', s3);
  ok(s3.hudWarn, 'the same empty monitor observation on a paid plan session still raises the HUD quota warning', s3);

  /* ---- 4. Draft session reads its own tier's catalog entry -------------- */
  await ev(`(function(){
    window.__zprism.setContext(${JSON.stringify(DRAFT_CTX)});
    document.querySelector(${JSON.stringify(TRIG_SEL)}).setAttribute('data-model-current-value', ${JSON.stringify(selValue('account:bigmodel-start-plan', 'GLM-5.3-Flash'))});
    document.querySelector(${JSON.stringify(PANE_SEL)}).setAttribute('data-session-id', 'draft');
  })()`);
  const draftStart = await waitFor(() => ev(`(function(){
    var c = window.__zprism.getContext();
    return Boolean(c && c.sessionId === 'draft' && c.providerId === 'account:bigmodel-start-plan' &&
      c.capacity === 200000 && c.planKind === 'start-plan');
  })()`), 5000, 60);
  ok(Boolean(draftStart), 'draft on a start-plan selection reads the start-plan catalog entry (200K) and carries planKind');
  await ev(`document.querySelector(${JSON.stringify(TRIG_SEL)}).setAttribute('data-model-current-value', ${JSON.stringify(selValue('account:bigmodel-individual-coding-plan', 'GLM-5.3-Flash'))})`);
  const draftPaid = await waitFor(() => ev(`(function(){
    var c = window.__zprism.getContext();
    return Boolean(c && c.providerId === 'account:bigmodel-individual-coding-plan' &&
      c.capacity === 1000000 && c.planKind === 'individual-coding-plan');
  })()`), 5000, 60);
  ok(Boolean(draftPaid), 'switching the draft to the paid plan reads the coding-plan catalog entry (1M)');
  await ev(`(function(){
    document.querySelector(${JSON.stringify(PANE_SEL)}).setAttribute('data-session-id', ${JSON.stringify(SID)});
    window.__zprism.setContext(${JSON.stringify(CTX_START)});
  })()`);

  /* ---- 5. Peak/off-peak rate badges: Coding Plan rows only ------------- */
  const peak = JSON.parse(await ev(`JSON.stringify((function(){
    var host = document.createElement('div');
    host.id = 'sp-peak-panel-fixture';
    host.setAttribute('data-testid', 'composer-model-panel');
    host.style.display = 'none';
    host.innerHTML =
      '<div role="option" data-testid="chat-model-select-item-builtin:bigmodel-coding-plan:GLM-5.4"><span>GLM-5.4</span></div>' +
      '<div role="option" data-testid="chat-model-select-item-builtin:bigmodel-start-plan:GLM-5.4"><span>GLM-5.4</span></div>';
    document.body.appendChild(host);
    try {
      var resolved = Boolean(window.__zprism.peak.resolve('GLM-5.4', Date.now()));
      var count = window.__zprism.peak.scan();
      var rows = host.querySelectorAll('[role="option"]');
      return {
        resolved: resolved, count: Number(count),
        paidBadge: Boolean(rows[0].querySelector('[data-zprism-peak]')),
        startBadge: Boolean(rows[1].querySelector('[data-zprism-peak]'))
      };
    } finally { host.remove(); }
  })())`));
  ok(peak.resolved, 'guard: the rate table answers for the fixture model, so the badge assertions are not vacuous', peak);
  ok(peak.count === 1 && peak.paidBadge, 'Coding Plan row still gets a peak/off-peak rate badge', peak);
  ok(!peak.startBadge, 'start-plan row gets no rate badge', peak);

  /* ---- 6..13. Balance surface: HUD variant C + vial popover variant B ------
   * A reading arrives through setStartPlan() — the settings-page reader is the
   * writer in the shipped flow; the renderer only consumes the model
   * {at, source, planCount, buckets[{name, models, period, total, used,
   * remaining, expiresAt}]}. The setter is feature-tested inside the page so a
   * build without the surface fails assertions instead of throwing. */
  const SP_DAY = 86400000;
  const spRead = (buckets, extra) => JSON.stringify(Object.assign(
    { at: now, source: 'settings-page', planCount: 1, buckets }, extra || {}));
  const BUCKET_MAIN = { name: 'ZCODE WEEKEND BUILD', models: ['GLM-5.4'], period: 'one_time',
    total: 100000000, used: 18883564, remaining: 81116436, expiresAt: now + 3 * SP_DAY };
  const BUCKET_DAY = { name: 'GLM-5.3-Flash 每日', models: ['GLM-5.3-Flash'], period: 'daily',
    total: 5000000, used: 5000000, remaining: 0, expiresAt: now + 9 * 3600000 };
  const spState = async () => JSON.parse(await ev(`JSON.stringify((function(){
    var body = document.getElementById('zp-body');
    var row = body.querySelector('[data-zp-sp="1"]');
    var pop = document.getElementById('zprism-vial-pop');
    var q = pop.querySelector('.zp-vc-quota');
    var badge = pop.querySelector('.zp-vc-badge');
    function txt(el) { return el ? el.textContent.replace(/\\s+/g, ' ').trim() : null; }
    function fill(el) { return el ? { width: el.style.width, cls: el.className } : null; }
    var rows = Array.prototype.slice.call(body.querySelectorAll('.zp-row'));
    var idx = rows.indexOf(row);
    var next = idx >= 0 ? rows[idx + 1] : null;
    var alertEl = row ? row.querySelector('[data-zp-sp-alert]') : null;
    var noteEl = q ? q.querySelector('[data-zp-sp-note]') : null;
    var tagEl = row ? row.querySelector('.zp-sp-tag') : null;
    return {
      api: typeof window.__zprism.setStartPlan === 'function',
      has: Boolean(row),
      rows: rows.length,
      mode: row ? row.getAttribute('data-zp-quota-mode') : null,
      state: row ? row.getAttribute('data-zp-sp-state') : null,
      head: row ? txt(row.querySelector('.zp-lab > span:first-child')) : null,
      tag: tagEl ? { text: txt(tagEl), cls: tagEl.className } : null,
      val: row ? txt(row.querySelector('.zp-val')) : null,
      fill: row ? fill(row.querySelector('.zp-fill')) : null,
      sub: row ? txt(row.querySelector('.zp-sub')) : null,
      alert: alertEl ? { kind: alertEl.getAttribute('data-zp-sp-alert'), text: txt(alertEl) } : null,
      tog: row ? txt(row.querySelector('[data-zp-sp-tog]')) : null,
      drawer: row ? row.querySelectorAll('[data-zp-sp-bkt]').length : 0,
      drawerText: row && row.querySelector('[data-zp-sp-drawer]') ? txt(row.querySelector('[data-zp-sp-drawer]')) : null,
      nextLabel: next ? txt(next.querySelector('.zp-lab > span:first-child')) : null,
      popGroups: q ? Array.prototype.map.call(q.querySelectorAll('.zp-sp-vgrp'), function (g) {
        return { head: txt(g.querySelector('.zp-sp-vhd')), rows: g.querySelectorAll('[data-zp-sp-bkt]').length };
      }) : [],
      popRows: q ? Array.prototype.map.call(q.querySelectorAll('.zp-vc-qrow'), function (r) {
        return { lab: txt(r.querySelector('.zp-vc-qlab')), val: txt(r.querySelector('.zp-vc-qval')),
          fill: fill(r.querySelector('.zp-vc-qfill')), fc: txt(r.querySelector('.zp-vc-qfc')) };
      }) : [],
      popNote: noteEl ? { kind: noteEl.getAttribute('data-zp-sp-note'), text: txt(noteEl) } : null,
      popNoData: Boolean(q && q.querySelector('.zp-vc-nodata')),
      badge: { text: txt(badge), cls: badge ? badge.className : '', shown: Boolean(badge) && badge.style.display !== 'none' },
      planName: txt(pop.querySelector('.zp-vc-planname')),
      imgs: document.querySelectorAll('#zprism-hud img, #zprism-vial-pop img').length,
      styleNode: Boolean(document.getElementById('zprism-startplan-style')),
      raw: window.__zprism.getStartPlan ? window.__zprism.getStartPlan() : undefined
    };
  })())`));
  const row0 = (s) => (s.popRows[0] || {});
  const grp0 = (s) => (s.popGroups[0] || {});
  /* class checks go token by token: a /bad/ regex also matches the stock `zp-vc-badge` */
  const hasTok = (cls, t) => String(cls || '').split(/\s+/).indexOf(t) >= 0;
  const badgeTone = (s) => ['mid', 'bad', 'muted'].filter((t) => hasTok(s.badge.cls, t)).join(',') || 'ok';
  const setSp = async (reading, ctx) => {
    await ev(`(function(){
      window.__zprism.setLang('zh');
      window.__zprism.setContext(${JSON.stringify(ctx || CTX_START)});
      window.__zprism.setData(${JSON.stringify(START_DATA)});
      if (window.__zprism.setStartPlan) window.__zprism.setStartPlan(${reading});
      window.__zprism.vial.open();
    })()`);
    await sleep(140);
    return spState();
  };

  /* 6 — a healthy reading, zh, counter in the default "used" position */
  const s6 = await setSp(spRead([BUCKET_MAIN]));
  ok(s6.api, 'guard: the bundle under test exports setStartPlan() (08n present)', { api: s6.api });
  ok(s6.has && s6.rows === 2 && s6.nextLabel === '今日', 'HUD renders one start-plan row directly above the TODAY row', s6);
  ok(s6.mode === 'used' && s6.state === 'ok', 'the row carries the global counter mode and the ok state', s6);
  ok(s6.head && s6.head.indexOf('体验套餐') === 0 && s6.head.indexOf('免费') > 0 && s6.head.indexOf('▸ 1桶') > 0,
    'zh head: plan name + free tag + per-bucket toggle', s6);
  ok(s6.val === '已用 18.9M', 'used mode: the value reads the used share in M/K units', s6);
  ok(s6.fill && s6.fill.width === '19%' && s6.fill.cls === 'zp-fill ok',
    'used mode: the bar fills by the used share and stays brand-colored at 81% left', s6);
  ok(s6.tag && s6.tag.text === '免费' && hasTok(s6.tag.cls, 'ok') && !hasTok(s6.tag.cls, 'bad'),
    'the free tag is toned by the remaining share', s6);
  ok(s6.sub && s6.sub.indexOf('活动 81.1M') === 0 && s6.sub.indexOf('GLM-5.4') > 0, 'sub line: group total in M/K + model scope', s6);
  ok(s6.styleNode, 'the start-plan style node is mounted', s6);

  /* 7 — the global used/remaining switch drives both surfaces live */
  await ev(`window.__zprism.setQuotaMode('remaining')`);
  await sleep(120);
  const s7 = await spState();
  ok(s7.mode === 'remaining' && /^81\.1M · \d{2}-\d{2}$/.test(s7.val), 'remaining mode: the value reads the remaining share + expiry date', s7);
  ok(s7.fill && s7.fill.width === '81%' && s7.fill.cls === 'zp-fill ok', 'remaining mode: the bar fills by the remaining share; tone unchanged', s7);
  ok(s7.popGroups.length === 1 && /活动额度/.test(grp0(s7).head) && /一次性/.test(grp0(s7).head) && grp0(s7).rows === 1,
    'vial popover: one "activity quota · one-time grant" group holding the bucket row', s7);
  ok(s7.popRows.length === 1 && row0(s7).lab === 'ZCODE WEEKEND BUILD' &&
    /^81% · 81\.1M\/100\.0M$/.test(row0(s7).val) && row0(s7).fill && row0(s7).fill.width === '81%' && hasTok(row0(s7).fill.cls, 'ok'),
    'vial popover: per-bucket row = grant name + bar + percent and M/K value', s7);
  ok(/GLM-5\.4/.test(row0(s7).fc) && /100\.0M/.test(row0(s7).fc) && /到期/.test(row0(s7).fc), 'vial popover: the detail line carries model scope, grant size and expiry', row0(s7));
  ok(s7.badge.shown && s7.badge.text === '充裕' && badgeTone(s7) === 'ok', 'vial popover: status badge reads 充裕 with no warning class', s7);
  ok(s7.popNote === null && s7.planName === '体验套餐', 'vial popover: no note on a healthy reading; tier label intact', s7);
  await ev(`window.__zprism.setQuotaMode('used')`);
  await sleep(120);
  const s7b = await spState();
  ok(s7b.val === '已用 18.9M' && /^19% · 18\.9M\/100\.0M$/.test(row0(s7b).val), 'switching back to used re-renders HUD and popover',
    { val: s7b.val, pop: row0(s7b).val });

  /* 8 — per-bucket drawer toggle (HUD); a plain click on our own button */
  await ev(`(function(){ var el = document.querySelector('#zp-body [data-zp-sp-tog]'); if (el) el.click(); })()`);
  await sleep(80);
  const s8 = await spState();
  ok(s8.drawer === 1 && /ZCODE WEEKEND BUILD/.test(s8.drawerText) && /18\.9M\/100\.0M/.test(s8.drawerText), 'the toggle opens the drawer with the per-bucket breakdown', s8);
  ok(/收起/.test(s8.tog), 'open drawer: the toggle reads 收起', s8);
  await ev(`(function(){ var el = document.querySelector('#zp-body [data-zp-sp-tog]'); if (el) el.click(); })()`);
  await sleep(80);
  const s8b = await spState();
  ok(s8b.drawer === 0 && /1桶/.test(s8b.tog), 'a second click folds the drawer', s8b);

  /* 9 — English pack */
  await ev(`(function(){ window.__zprism.setLang('en'); window.__zprism.vial.open(); })()`);
  await sleep(120);
  const s9 = await spState();
  ok(/Start Plan/.test(s9.head) && /Free/.test(s9.head) && /▸ 1 bkt/.test(s9.head), 'en head: Start Plan + Free + toggle', s9);
  ok(s9.val === 'Used 18.9M', 'en value', s9);
  ok(s9.popGroups.length === 1 && /One-time/.test(grp0(s9).head) && s9.badge.text === 'healthy' && s9.planName === 'Start Plan',
    'en popover: group header, badge and tier label', s9);
  await ev(`window.__zprism.setLang('zh')`);

  /* 10 — degraded and abnormal readings. The HUD tag always reads 免费 and only
   * changes tone; the state word lives on the popover badge. */
  const s10a = await setSp('null');
  ok(s10a.has && s10a.state === 'unread' && s10a.tag && s10a.tag.text === '免费' && hasTok(s10a.tag.cls, 'mute') &&
    s10a.val === '—' && !s10a.fill && !s10a.tog,
    'no reading yet: HUD says 免费 (muted) with a dash and no bar (a blank is not a zero)', s10a);
  /* the host mounts the balance card only behind one sub-nav item of 模型设置
   * (live 2026-12-21: `model-provider-nav-item-coding-plan:account:…`), so the
   * note has to name that path — "open Settings" alone reads nothing */
  ok(s10a.popNote && s10a.popNote.kind === 'absent' && /模型设置/.test(s10a.popNote.text) && /Start Plan/.test(s10a.popNote.text) && s10a.popRows.length === 0 &&
    s10a.badge.shown && s10a.badge.text === '未读取' && badgeTone(s10a) === 'muted',
    'no reading yet: the popover shows the not-read note and badge instead of bucket rows', s10a);
  await ev(`(function(){ window.__zprism.setLang('en'); window.__zprism.vial.open(); })()`);
  const s10aEn = await spState();
  ok(s10aEn.popNote && s10aEn.popNote.kind === 'absent' && /Model settings/.test(s10aEn.popNote.text) && /Start Plan/.test(s10aEn.popNote.text),
    'no reading yet: the English note names the same path (Settings › Model settings › Start Plan)', s10aEn.popNote);
  await ev(`window.__zprism.setLang('zh')`);
  const s10b = await setSp(spRead([], { unreadable: true }));
  ok(s10b.state === 'unreadable' && s10b.tag && s10b.tag.text === '免费' && hasTok(s10b.tag.cls, 'mute') && !s10b.fill &&
    s10b.popNote && s10b.popNote.kind === 'unreadable' && /不可读/.test(s10b.popNote.text) &&
    s10b.badge.text === '不可读' && s10b.popRows.length === 0,
    'unreadable reading: HUD mutes with no bar; popover note + badge say 不可读', s10b);
  const s10c = await setSp(spRead([{ name: 'garbled' }, 'junk', null]));
  ok(s10c.raw && s10c.raw.unreadable === true && s10c.state === 'unreadable' && s10c.badge.text === '不可读',
    'a reading with nothing parseable is normalized to unreadable, never to a zero balance', s10c);
  const s10d = await setSp(spRead([Object.assign({}, BUCKET_MAIN, { used: 100000000, remaining: 0 })]));
  ok(s10d.state === 'exhaust' && s10d.tag && hasTok(s10d.tag.cls, 'bad') && s10d.alert && s10d.alert.kind === 'exhaust' &&
    s10d.fill && s10d.fill.width === '100%' && s10d.badge.text === '已用完' && badgeTone(s10d) === 'bad' &&
    s10d.popNote && s10d.popNote.kind === 'exhaust',
    'exhausted: bad tone, HUD alert, badge 已用完, popover note', s10d);
  const s10e = await setSp(spRead([Object.assign({}, BUCKET_MAIN, { used: 92000000, remaining: 8000000 })]));
  ok(s10e.state === 'low' && s10e.tag && hasTok(s10e.tag.cls, 'warn') && s10e.alert && s10e.alert.kind === 'low' &&
    s10e.badge.text === '偏低' && badgeTone(s10e) === 'mid',
    'low (≤15% left): warn tone, HUD alert, badge 偏低', s10e);
  const s10f = await setSp(spRead([Object.assign({}, BUCKET_MAIN, { expiresAt: Date.now() + 2 * 3600000 })]));
  ok(s10f.state === 'expiring' && s10f.tag && hasTok(s10f.tag.cls, 'warn') && s10f.alert && s10f.alert.kind === 'expiring' &&
    s10f.badge.text === '将到期' && badgeTone(s10f) === 'mid',
    'expiring (≤6h): warn tone, HUD alert, badge 将到期', s10f);
  const s10g = await setSp(spRead([Object.assign({}, BUCKET_MAIN, { expiresAt: Date.now() - 3600000 })]));
  ok(s10g.state === 'expired' && s10g.tag && hasTok(s10g.tag.cls, 'mute') && !s10g.tog && s10g.alert && s10g.alert.kind === 'expired' &&
    s10g.popRows.length === 0 && s10g.badge.text === '已过期' && badgeTone(s10g) === 'muted',
    'expired grant: it leaves the bars (history, not a balance), HUD alert, badge 已过期', s10g);
  const s10h = await setSp(spRead([BUCKET_MAIN, BUCKET_DAY]));
  ok(s10h.state === 'daily' && s10h.alert && s10h.alert.kind === 'daily' && s10h.popGroups.length === 2 &&
    /今日额度/.test((s10h.popGroups[1] || {}).head) && s10h.badge.text === '今日耗尽' && badgeTone(s10h) === 'mid',
    'daily bucket used up while a grant still has funds: alert + a separate daily group (never summed into the grant)', s10h);
  const s10i = await setSp(spRead([
    { name: 'Flash grant', models: ['GLM-5.3-Flash'], period: 'one_time', total: 10000000, used: 1000000, remaining: 9000000, expiresAt: now + SP_DAY },
    { name: 'GLM-5.4 grant', models: ['glm-5.4'], period: 'one_time', total: 5000000, used: 5000000, remaining: 0, expiresAt: now + SP_DAY },
  ]));
  ok(s10i.state === 'model' && s10i.alert && s10i.alert.kind === 'model' && /^GLM-5\.4 可用额度已用完，GLM-5\.3-Flash 仍有 9\.0M。$/.test(s10i.alert.text) &&
    s10i.badge.text === '单模型耗尽' && badgeTone(s10i) === 'bad',
    'current model has no quota while another model bucket does: the HUD alert names the alternative (model match ignores case)', s10i);

  /* 11 — the paid tier never shows the surface, reading present or not */
  const s11 = await setSp(spRead([BUCKET_MAIN]), CTX_PAID);
  ok(!s11.has && s11.popGroups.length === 0 && s11.popRows.length === 0 && s11.popNoData && s11.planName === 'Coding Plan',
    'paid Coding Plan session with a reading present: no start-plan row, monitor path unchanged', s11);

  /* 12 — hostile / oversized readings */
  const many = Array.from({ length: 40 }, (_, i) => Object.assign({}, BUCKET_MAIN, { name: 'grant ' + i }));
  const s12 = await setSp(spRead(many));
  ok(s12.raw && s12.raw.buckets.length === 12 && s12.popRows.length === 12 && s12.drawer === 0, 'an oversized reading is capped at 12 buckets',
    { n: s12.raw && s12.raw.buckets.length, rows: s12.popRows.length });
  const s12b = await setSp(spRead([Object.assign({}, BUCKET_MAIN, { name: '<img src=x onerror=alert(1)>' })]));
  ok(s12b.imgs === 0 && s12b.popRows.length === 1 && /<img src=x/.test(row0(s12b).lab), 'a grant name is rendered as text, never as markup', s12b);

  /* 13 — lifecycle: the style node sits in both sweep closures, is removable,
   * and a later render re-creates it */
  const sweepSrc = readFileSync(join(APP_DIR, 'payload', 'src', '01-core-runtime.js'), 'utf8');
  const daemonSrc = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
  ok(sweepSrc.includes("'zprism-startplan-style'") && daemonSrc.includes('zprism-startplan-style'),
    'zpSweepStale + UNMOUNT_SNIPPET both list the start-plan style node');
  await ev(`(function(){ var el = document.getElementById('zprism-startplan-style'); if (el) el.remove(); return 'ok'; })()`);
  ok((await ev(`!document.getElementById('zprism-startplan-style')`)) === true, 'the style node is a plain removable node (sweep-compatible)');
  await ev(`window.__zprism.setData(${JSON.stringify(START_DATA)})`);
  ok((await ev(`Boolean(document.getElementById('zprism-startplan-style'))`)) === true, 'the next HUD render re-creates the swept style node');

  /* ---- 14..21. Settings-page reader ----------------------------------------
   * The maintainer-picked source: while Settings is open, read the model
   * provider's Start Plan card out of the host DOM. Per plan the host renders
   * a drr card: h3 plan name · Dnr status row ("过期时间 {date}") · divider ·
   * Jnr block (h4 "今日余额" + "到期 {date}" + one Ynr block per limit whose
   * children are, in order: label / [percent + reset label] / bar /
   * "remaining / total"). The fixture below is rebuilt from those components
   * and formats its dates with the page's own Intl — the engine the host's
   * formatters run on — so the reader is pinned to the markup it will meet. */
  await ev(`window.__spHostCard = function (spec) {
    var old = document.getElementById('sp-settings-fixture');
    if (old) old.remove();
    if (!spec) return 'removed';
    var loc = spec.locale || 'zh';
    var t = spec.text;
    function fnr(ts) {
      var d = new Date(ts), o = {};
      if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric';
      o.month = 'short'; o.day = 'numeric'; o.hour = '2-digit'; o.minute = '2-digit'; o.hour12 = false;
      return new Intl.DateTimeFormat(loc, o).format(d);
    }
    function tft(ts) {
      var d = new Date(ts), n = new Date();
      var today = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
      return today ? new Intl.DateTimeFormat(loc, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
        : new Intl.DateTimeFormat(loc, { month: 'short', day: 'numeric' }).format(d);
    }
    var cards = spec.cards.map(function (c) {
      var limits = c.limits.map(function (l) {
        var reset = l.resetTs != null ? tft(l.resetTs) : l.reset;
        return '<div class="min-w-0 flex-1 rounded-lg bg-surface p-3">' +
          '<div class="truncate text-ui-base font-medium text-foreground">' + l.label + '</div>' +
          '<div class="mt-2 flex min-w-0 items-baseline justify-between gap-3">' +
            '<span class="shrink-0 text-ui-lg font-semibold leading-none text-foreground">' + l.percent + '</span>' +
            (reset != null ? '<span class="min-w-0 truncate text-right text-ui-xs text-foreground-subtle">' + reset + '</span>' : '') +
          '</div>' +
          '<div class="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary"><div class="h-full rounded-full bg-success" style="width:' + l.width + '%"></div></div>' +
          '<div class="mt-2 truncate text-ui-xs text-foreground-subtle">' + l.nums + '</div>' +
        '</div>';
      }).join('');
      return '<div class="rounded-xl border border-border bg-surface p-4">' +
        '<div class="flex min-w-0 items-center justify-between gap-3"><div class="min-w-0 space-y-1">' +
          '<div class="flex min-w-0 flex-wrap items-center gap-1"><h3 class="min-w-0 truncate text-ui-lg font-semibold leading-5 text-foreground">' + c.title + '</h3></div>' +
          '<div class="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">' +
            '<span class="flex w-fit items-center gap-1.5 text-foreground-subtle"><span>' + t.purchased + '</span></span>' +
            '<span class="flex flex-wrap items-center gap-1.5 text-ui-base text-foreground-subtle">' +
              (c.pending != null ? '<span class="whitespace-nowrap text-success">' + t.pending + ' ' + fnr(c.pending) + '</span>' : '') +
              '<span>' + t.expires + ' ' + fnr(c.exp) + '</span>' +
              '<button type="button" class="rounded-full border-success/30 px-2.5 text-success">' + t.refresh + '</button>' +
            '</span>' +
          '</div>' +
        '</div></div>' +
        '<div class="my-4 border-t border-border"></div>' +
        '<div>' +
          '<div class="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">' +
            '<div class="flex min-w-0 items-center gap-2"><h4 class="min-w-0 truncate text-ui-base font-medium text-foreground">' + t.balance + '</h4>' +
              (c.loading ? '<svg class="size-3.5 shrink-0 animate-spin text-foreground-subtle"></svg>' : '') + '</div>' +
            '<span class="shrink-0 text-ui-xs text-foreground-subtle">' + t.due + ' ' + fnr(c.exp) + '</span>' +
          '</div>' +
          (limits ? '<div class="mt-3 flex gap-2 max-sm:flex-col">' + limits + '</div>' : '') +
        '</div>' +
      '</div>';
    }).join('');
    var host = document.createElement('div');
    host.id = 'sp-settings-fixture';
    var inner = spec.raw || '<div class="space-y-3">' + cards + '</div>';
    host.innerHTML = spec.bare ? inner : '<div data-testid="settings-page"><main><div class="mx-auto">' + inner + '</div></main></div>';
    document.body.appendChild(host);
    return 'ok';
  }; true`);
  const HOST_TEXT = {
    zh: { balance: '今日余额', due: '到期', expires: '过期时间', pending: '待生效', refresh: '刷新权益', purchased: '已购买' },
    en: { balance: "Today's balance", due: 'Expires', expires: 'Expires', pending: 'Pending', refresh: 'Refresh access', purchased: 'Purchased' },
    id: { balance: 'Saldo hari ini', due: 'Kedaluwarsa pada', expires: 'Kedaluwarsa pada', pending: 'Menunggu', refresh: 'Segarkan akses', purchased: 'Dibeli' },
    ru: { balance: 'Баланс на сегодня', due: 'Истекает', expires: 'Истекает:', pending: 'Ожидает', refresh: 'Обновить', purchased: 'Куплен' },
  };
  /* what the host's date formatter prints per locale — message text only;
   * the reader never sees this, it asks the page's own Intl for month names */
  const hostDate = (loc, ts) => {
    const d = new Date(ts), o = {};
    if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric';
    return new Intl.DateTimeFormat(loc, Object.assign({ month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }, o)).format(d);
  };
  const at = (dayOffset, h, mi) => { const d = new Date(); d.setDate(d.getDate() + dayOffset); d.setHours(h, mi, 0, 0); return d.getTime(); };
  const EXP = at(3, 9, 5); // three days out: the block label is date-only, the card text carries the time
  const hostCard = (spec) => ev(`window.__spHostCard(${JSON.stringify(spec)})`);
  const readNow = async () => JSON.parse(await ev(`JSON.stringify(window.__zprism.startPlan ? window.__zprism.startPlan.readNow() : null)`));
  const reading = async () => JSON.parse(await ev(`JSON.stringify(window.__zprism.getStartPlan ? (window.__zprism.getStartPlan() || null) : 'unsupported')`));
  const bk = (rd, i = 0) => ((rd && Array.isArray(rd.buckets) && rd.buckets[i]) || {});
  const bl = (rd) => ((rd && Array.isArray(rd.buckets)) ? rd.buckets : []);
  const LIM = { label: 'ZCODE WEEKEND BUILD', percent: '81%', width: '81.116436', nums: '81,116,436 / 100,000,000' };
  const zhCard = (cards, raw) => hostCard({ locale: 'zh', text: HOST_TEXT.zh, cards: cards || [], raw });

  /* 14 — nothing to read: no Settings page, then Settings on another section */
  await ev(`(function(){ window.__zprism.setStartPlan(null); window.__zprism.setLang('zh'); window.__zprism.setQuotaMode('used'); window.__zprism.setData(${JSON.stringify(START_DATA)}); window.__zprism.vial.open(); })()`);
  await hostCard(null);
  const r14 = await readNow();
  ok(r14 && r14.card === 'absent' && r14.committed === false, 'no Settings page in the document: the reader reports absent and commits nothing', r14);
  ok((await reading()) === null, '…and the reading stays absent (HUD 未读取), never "unreadable"', await reading());
  await zhCard([], '<div class="p-4"><h4>外观</h4><p>主题</p></div>');
  const r15 = await readNow();
  ok(r15 && r15.card === 'absent' && r15.committed === false && (await reading()) === null, 'Settings open on another section: no card, nothing committed', r15);

  /* 16 — the real card shape (zh) */
  await zhCard([{ title: 'ZCODE WEEKEND BUILD', exp: EXP, limits: [LIM] }]);
  const r16 = await readNow();
  const rd16 = await reading();
  const b16 = rd16 && rd16.buckets ? rd16.buckets[0] : null;
  ok(r16 && r16.card === 'found' && bl(rd16).length === 1, 'the provider card is found and committed', r16);
  ok(rd16 && rd16.source === 'settings-page' && rd16.periodKnown === false && rd16.planTitle === 'ZCODE WEEKEND BUILD' &&
    rd16.planCount === 1 && rd16.at > now,
    'reading meta: source, plan title, one plan — and period unknown, because the card does not separate one-time grants from daily buckets',
    rd16 && { source: rd16.source, periodKnown: rd16.periodKnown, planTitle: rd16.planTitle, planCount: rd16.planCount });
  ok(b16 && b16.name === 'ZCODE WEEKEND BUILD' && b16.total === 100000000 && b16.remaining === 81116436 && b16.used === 18883564 && b16.models.length === 0,
    'block → bucket: the label is the bucket name, remaining / total parsed, model scope unknown (the card shows none)', b16);
  ok(b16 && b16.expiresAt === EXP, 'expiry: the date-only block label is completed with the card expiry time (09:05)', b16 && b16.expiresAt);
  await sleep(120);
  const s16 = await spState();
  ok(s16.val === '已用 18.9M' && s16.popRows.length === 1 && row0(s16).lab === 'ZCODE WEEKEND BUILD' && badgeTone(s16) === 'ok',
    'a committed reading renders on HUD and popover at once', { val: s16.val, rows: s16.popRows.length });
  ok(s16.popGroups.length === 1 && /^额度/.test(grp0(s16).head) && !/一次性|每日/.test(grp0(s16).head),
    'period unknown: one neutral 额度 group — the popover claims neither "one-time grant" nor "daily"', s16.popGroups);

  /* 17 — the settings tick reads without an explicit call */
  await ev(`window.__zprism.setStartPlan(null)`);
  ok((await reading()) === null, 'guard: reading cleared before the tick test');
  const ticked = await waitFor(() => ev(`(function(){ var r = window.__zprism.getStartPlan(); return Boolean(r && r.buckets && r.buckets.length === 1); })()`), 4500, 200);
  ok(Boolean(ticked), 'the settings-page tick (1s) picks the card up on its own');

  /* 18 — a loading card never overwrites a good reading */
  await zhCard([{ title: 'ZCODE WEEKEND BUILD', exp: EXP, loading: true, limits: [] }]);
  const r18 = await readNow();
  const rd18 = await reading();
  ok(r18 && r18.card === 'loading' && r18.committed === false && rd18 && rd18.buckets.length === 1 && rd18.buckets[0].remaining === 81116436,
    'balance still loading (spinner, no blocks): the previous reading is kept', { r18, n: rd18 && rd18.buckets.length });

  /* 19 — a changed balance is committed and re-rendered */
  await zhCard([{ title: 'ZCODE WEEKEND BUILD', exp: EXP, limits: [Object.assign({}, LIM, { percent: '60%', width: '60', nums: '60,000,000 / 100,000,000' })] }]);
  const r19 = await readNow();
  const rd19 = await reading();
  ok(r19 && r19.card === 'found' && bk(rd19).remaining === 60000000 && (await spState()).val === '已用 40.0M',
    'a changed balance is committed and re-rendered', { remaining: bk(rd19).remaining });

  /* 20 — an unchanged balance is not re-committed (only the read time moves) */
  const atBefore = rd19 ? rd19.at : 0;
  const r20 = await readNow();
  const rd20 = await reading();
  ok(r20 && r20.committed === false && bk(rd20).remaining === 60000000 && rd20 && rd20.at >= atBefore,
    'an unchanged balance is not re-committed (only the read time moves)', { committed: r20 && r20.committed, at: [atBefore, rd20 ? rd20.at : null] });

  /* 21 — figures that disagree with their own bar are not believed */
  await zhCard([{ title: 'ZCODE WEEKEND BUILD', exp: EXP, limits: [Object.assign({}, LIM, { nums: '60,000,000 / 100,000,000' })] }]);
  const r21 = await readNow();
  const s21 = await spState();
  ok(r21 && r21.card === 'found' && s21.state === 'unreadable' && s21.badge.text === '不可读' && s21.popRows.length === 0,
    'a block whose "remaining / total" disagrees with its bar is rejected — the reading turns 不可读 instead of showing a number that cannot be trusted',
    { r21, state: s21.state });

  /* 22 — the English card reads the same */
  await hostCard({ locale: 'en', text: HOST_TEXT.en, cards: [{ title: 'ZCODE WEEKEND BUILD', exp: EXP, limits: [LIM] }] });
  await ev(`window.__zprism.setLang('en')`);
  const r22 = await readNow();
  const rd22 = await reading();
  ok(r22 && r22.card === 'found' && bk(rd22).remaining === 81116436 && bk(rd22).expiresAt === EXP && rd22.planTitle === 'ZCODE WEEKEND BUILD',
    "the English card (\"Today's balance\" / \"Expires <month> <day>, 09:05\") reads the same", bk(rd22));
  await ev(`window.__zprism.setLang('zh')`);

  /* 22b — the other date shapes Intl prints: day-first, Cyrillic month names,
   * a dot-separated time. Numbers differ per locale so each parse is observable
   * as its own commit. */
  for (const [loc, text, rem, pct] of [['en-GB', HOST_TEXT.en, 70000000, 70], ['id-ID', HOST_TEXT.id, 60000000, 60], ['ru-RU', HOST_TEXT.ru, 50000000, 50]]) {
    await ev(`window.__zprism.setStartPlan(null)`);
    await hostCard({ locale: loc, text, cards: [{ title: 'ZCODE WEEKEND BUILD', exp: EXP,
      limits: [Object.assign({}, LIM, { percent: pct + '%', width: String(pct), nums: rem.toLocaleString('en-US') + ' / 100,000,000' })] }] });
    const rx = await readNow();
    const rdx = await reading();
    ok(rx && rx.card === 'found' && bk(rdx).remaining === rem && bk(rdx).expiresAt === EXP,
      `the ${loc} card ("${hostDate(loc, EXP)}") reads the same`, { remaining: bk(rdx).remaining, expiresAt: bk(rdx).expiresAt });
  }

  /* 23 — per-block expiry: an own "HH:mm" label (today) wins; no label → card expiry */
  const TODAY_2341 = at(0, 23, 41);
  await zhCard([{ title: 'ZCODE WEEKEND BUILD', exp: EXP, limits: [LIM,
    { label: 'GLM-5.3-Flash', percent: '100%', width: '100', nums: '5,000,000 / 5,000,000', resetTs: TODAY_2341 }] }]);
  await readNow();
  const rd23 = await reading();
  ok(bl(rd23).length === 2 && bk(rd23).expiresAt === EXP && bk(rd23, 1).expiresAt === TODAY_2341 && bk(rd23, 1).name === 'GLM-5.3-Flash',
    'a block with its own "HH:mm" reset label (today) carries that instant; a block without one takes the card expiry', bl(rd23).map((b) => b.expiresAt));

  /* 24 — the chat toolbar's percent-only "今日余额" card is a different component */
  await hostCard(null);
  await ev(`(function(){ var d = document.createElement('div'); d.id = 'sp-toolbar-fixture'; d.innerHTML = '<div><div class="mb-2 flex min-w-0 items-center gap-3"><div class="flex min-w-0 flex-1 items-center gap-1.5"><span class="min-w-0 truncate text-ui-base font-medium text-foreground">今日余额</span></div></div><div class="grid gap-2"><div class="min-w-0 space-y-1.5"><div class="min-w-0 space-y-0.5 text-ui-sm"><div class="min-w-0 truncate text-foreground-subtle">GLM-5.4</div><div class="min-w-0 text-ui-sm tabular-nums"><span class="font-mono text-foreground">81%</span></div></div><div class="h-1.5 overflow-hidden rounded-full bg-surface-hover"><div class="h-full rounded-full bg-success" style="width:81.116436%"></div></div></div></div></div>'; document.body.appendChild(d); })()`);
  const r24 = await readNow();
  ok(r24 && r24.card === 'absent' && r24.committed === false, "the chat toolbar's percent-only 今日余额 card (outside Settings) is never read", r24);
  await ev(`(function(){ var d = document.getElementById('sp-toolbar-fixture'); if (d) d.remove(); })()`);
  await hostCard({ locale: 'zh', text: HOST_TEXT.zh, bare: true, cards: [{ title: 'ZCODE WEEKEND BUILD', exp: EXP, limits: [LIM] }] });
  const r24b = await readNow();
  ok(r24b && r24b.card === 'absent' && r24b.committed === false,
    'the same card placed outside the Settings page is not read: the reader is scoped to Settings, not to "any 今日余额 heading"', r24b);
  await hostCard(null);

  /* 25 — one card per plan */
  const EXP2 = at(6, 18, 30);
  await zhCard([{ title: 'ZCODE WEEKEND BUILD', exp: EXP, limits: [LIM] },
    { title: 'GLM 旗舰共享', exp: EXP2, limits: [{ label: 'GLM-5.3-Flash', percent: '100%', width: '100', nums: '3,000,000 / 3,000,000' }] }]);
  await readNow();
  const rd25 = await reading();
  ok(rd25 && rd25.planCount === 2 && bl(rd25).length === 2 && bk(rd25).expiresAt === EXP && bk(rd25, 1).expiresAt === EXP2 && bk(rd25, 1).remaining === 3000000,
    'two plan cards → two buckets, each with its own card expiry; planCount 2', bl(rd25).map((b) => b.expiresAt));

  /* 26 — hostile blocks are skipped, nothing reaches the DOM as markup */
  await zhCard([{ title: '<b>ZCODE</b> WEEKEND', exp: EXP, limits: [
    Object.assign({}, LIM, { nums: '99999999999999999999 / 1' }),
    Object.assign({}, LIM, { nums: 'n/a' }),
    LIM,
  ] }]);
  const r26 = await readNow();
  const rd26 = await reading();
  ok(r26 && r26.card === 'found' && bl(rd26).length === 1 && rd26.planTitle === 'ZCODE WEEKEND' && bk(rd26).remaining === 81116436,
    'hostile blocks (remaining > total, unparseable figures) are skipped; a plan title is read as plain text', { n: bl(rd26).length, title: rd26 && rd26.planTitle });
  const markup26 = await ev(`document.querySelectorAll('#zprism-hud b, #zprism-vial-pop b, #zprism-hud img, #zprism-vial-pop img').length`);
  ok(markup26 === 0, '…and nothing read off the card reaches HUD or popover as markup', { n: markup26 });
  const s26b = await setSp(spRead([BUCKET_MAIN], { planTitle: '"><b>bold</b> plan' }));
  ok(s26b.raw && s26b.raw.planTitle === '"><b>bold</b> plan' && (await ev(`document.querySelectorAll('#zprism-hud b, #zprism-vial-pop b').length`)) === 0,
    'a plan title carrying markup (and a quote that would break out of the tooltip attribute) is kept as text and rendered escaped',
    { title: s26b.raw && s26b.raw.planTitle });
  /* the host card leaves the page from here on: with it present, the live tick
   * re-commits its reading once a second and would overwrite the setStartPlan()
   * readings the rendering rules below are fed through */
  await hostCard(null);
  /* read-back: what the page holds is the injected reading, not something the
   * settings tick picked up (LESSONS #36). Without the line above this suite
   * failed 4 runs in 8, each time on a different assertion. */
  const rb = await setSp(spRead([BUCKET_MAIN], { at: now - 26 * 3600000 }));
  ok(rb.raw && rb.raw.at === now - 26 * 3600000 && rb.raw.source === 'settings-page',
    'guard: with the host card gone, an injected reading is what the page holds — the live tick no longer writes over it', { at: rb.raw && rb.raw.at });

  /* 27 — a daily bucket read on a previous calendar day says nothing about today */
  const DAY_B = { name: 'GLM-5.3-Flash 每日', models: ['GLM-5.3-Flash'], period: 'daily', total: 5000000, used: 1000000, remaining: 4000000, expiresAt: now + 9 * 3600000 };
  const s27a = await setSp(spRead([BUCKET_MAIN, DAY_B], { at: now - 26 * 3600000 }));
  ok(s27a.popGroups.length === 1 && s27a.state === 'ok' && s27a.popRows.length === 1,
    "a daily bucket read on a previous calendar day is dropped: yesterday's reading cannot describe today's daily quota", { groups: s27a.popGroups.length, state: s27a.state, at: s27a.raw && s27a.raw.at });
  const s27b = await setSp(spRead([BUCKET_MAIN, DAY_B], { at: now }));
  ok(s27b.popGroups.length === 2 && s27b.popRows.length === 2, 'control: the same reading taken today keeps both groups', { groups: s27b.popGroups.length, at: s27b.raw && s27b.raw.at });
  const s27c = await setSp(spRead([DAY_B], { at: now - 26 * 3600000 }));
  ok(s27c.state === 'stale' && !s27c.alert && s27c.badge.text === '待刷新' && s27c.val === '—' && s27c.popRows.length === 0,
    'a reading whose every bucket is a stale daily one reads 待刷新 with a blank value — a daily reset is not a loss, so never "已过期 · 已作废"',
    { state: s27c.state, badge: s27c.badge.text, val: s27c.val, at: s27c.raw && s27c.raw.at });
  ok(s27c.popNote && s27c.popNote.kind === 'stale' && /模型设置/.test(s27c.popNote.text) && /Start Plan/.test(s27c.popNote.text),
    'the 待刷新 note names the path that actually re-reads the card', s27c.popNote);
  await ev(`(function(){ window.__zprism.setLang('en'); window.__zprism.vial.open(); })()`);
  const s27d = await spState();
  ok(s27d.state === 'stale' && s27d.popNote && s27d.popNote.kind === 'stale' && /Model settings/.test(s27d.popNote.text) && /Start Plan/.test(s27d.popNote.text),
    'the English 待刷新 note names the same path', s27d.popNote);
  await ev(`window.__zprism.setLang('zh')`);

  /* 28 — period unknown: a same-day expiry is not announced as a loss */
  const SOON_B = Object.assign({}, BUCKET_MAIN, { models: [], expiresAt: Date.now() + 2 * 3600000 });
  const s28a = await setSp(spRead([SOON_B], { periodKnown: false }));
  ok(s28a.state !== 'expiring' && !s28a.alert && s28a.state === 'ok' && !hasTok(row0(s28a).fill.cls, 'warn') && !hasTok(s28a.tag.cls, 'warn'),
    'period unknown: a bucket expiring in 2h raises no "将到期" alarm — not in the badge, not in the bar tone (it may be a daily restore, not a loss)',
    { state: s28a.state, fill: row0(s28a).fill.cls, tag: s28a.tag.cls, at: s28a.raw && s28a.raw.at });
  const s28b = await setSp(spRead([SOON_B], { periodKnown: true }));
  ok(s28b.state === 'expiring' && hasTok(row0(s28b).fill.cls, 'warn'),
    'control: the same bucket in a period-known reading reads 将到期, bar included', { state: s28b.state, fill: row0(s28b).fill.cls, at: s28b.raw && s28b.raw.at });
  const s28c = await setSp(spRead([Object.assign({}, BUCKET_MAIN, { expiresAt: Date.now() - 60000 })], { periodKnown: false }));
  ok(s28c.state === 'stale' && !s28c.alert,
    'period unknown: buckets past their reset/expiry time leave 待刷新, not "已作废" — the card cannot tell a void grant from a daily restore', { state: s28c.state, badge: s28c.badge.text, at: s28c.raw && s28c.raw.at });
  await hostCard(null);

  /* ---- 29..36. The reading outlives the page -------------------------------
   * localStorage key __zprism-start-plan (disclosed in SECURITY.md and both
   * READMEs): a readable reading is written on every commit, an unreadable or
   * cleared one removes the key, and a reload of the payload restores it before
   * the first paint — a restart must not drop the HUD back to 未读取. The store
   * is untrusted input: what comes back is normalized again. A reload is the
   * payload evaluated once more into the same page — exactly the hot-upgrade
   * path: the daemon stamps the content hash into the source, a different
   * hash sweeps the old generation and boots a new one (fresh module state,
   * same localStorage). The same source twice would be an idempotent touch. */
  const LS_SP = '__zprism-start-plan';
  const lsRaw = () => ev(`localStorage.getItem('${LS_SP}')`);
  let reloads = 0;
  const reboot = async () => {
    reloads += 1;
    const src = BOOT_SRC.replace("var PRISM_HASH = '';", `var PRISM_HASH = 'reload-${reloads}';`);
    const g0 = await ev(`Number(window.__zpGen)`);
    await ev(src);
    const up = await waitFor(() => ev(`Number(window.__zpGen) >= ${g0 + 1}`), 10_000, 80);
    await ev(`(function(){ window.__zprism.setLang('zh'); window.__zprism.setQuotaMode('used'); window.__zprism.setContext(${JSON.stringify(CTX_START)}); window.__zprism.setData(${JSON.stringify(START_DATA)}); window.__zprism.vial.open(); })()`);
    await sleep(140);
    return Boolean(up);
  };

  /* 29 — written on commit */
  await zhCard([{ title: 'ZCODE WEEKEND BUILD', exp: EXP, limits: [LIM] }]);
  await readNow();
  const raw29 = await lsRaw();
  const env29 = raw29 ? JSON.parse(raw29) : null;
  const d29 = env29 && env29.d ? env29.d : {};
  ok(env29 && env29.v === 1 && d29.source === 'settings-page' && d29.periodKnown === false && bl(d29).length === 1 &&
    bk(d29).remaining === 81116436 && bk(d29).total === 100000000 && bk(d29).expiresAt === EXP,
    'a committed reading is written to localStorage at once (a v1 envelope carrying the reading itself)', env29 ? { v: env29.v, n: bl(d29).length } : { raw: raw29 });
  ok(raw29 !== null && raw29.length < 2000 && !/apiKey|token|bearer|jwt|password/i.test(raw29),
    'the stored copy is small and carries no credential-shaped field', { bytes: raw29 ? raw29.length : 0 });
  const export29 = await ev(`window.__zprism.settings.exportPrefs()`);
  ok(typeof export29 === 'string' && export29.includes('__zprism-quota-mode') && !export29.includes(LS_SP) && !export29.includes('ZCODE WEEKEND BUILD'),
    'the settings export walks the preference table only: the balance reading and its plan name never leave in a prefs file',
    { bytes: typeof export29 === 'string' ? export29.length : export29 });

  /* 30 — an unchanged reading does not rewrite the store. The clock is let
   * move first: a rewrite would show as a newer envelope time. */
  await sleep(8);
  const r30 = await readNow();
  const env30 = JSON.parse((await lsRaw()) || 'null');
  ok(r30 && r30.committed === false && env29 && env30 && env30.at === env29.at && (await lsRaw()) === raw29,
    'an unchanged reading does not rewrite the store (the tick runs once a second)', { committed: r30 && r30.committed, at: [env29 && env29.at, env30 && env30.at] });

  /* 31 — a changed balance is written at once */
  await zhCard([{ title: 'ZCODE WEEKEND BUILD', exp: EXP, limits: [Object.assign({}, LIM, { percent: '60%', width: '60', nums: '60,000,000 / 100,000,000' })] }]);
  await readNow();
  const raw31 = await lsRaw();
  const env31 = raw31 ? JSON.parse(raw31) : null;
  ok(env31 && bk(env31.d).remaining === 60000000 && raw31 !== raw29,
    'a changed balance is written at once', { remaining: env31 ? bk(env31.d).remaining : null });

  /* 32 — it survives a reload of the payload */
  const OLD_AT = Date.now() - 5 * 60000;
  if (env31) env31.d.at = OLD_AT; // as if the last read was five minutes ago
  if (env31) await ev(`localStorage.setItem('${LS_SP}', ${JSON.stringify(JSON.stringify(env31))})`);
  await hostCard(null); // Settings is closed when the restart happens
  ok(await reboot(), 'guard: the payload reloaded into a second generation');
  const s32 = await spState();
  ok(s32.has && s32.state === 'ok' && s32.val === '已用 40.0M' && s32.raw && s32.raw.source === 'settings-page' && s32.raw.at === OLD_AT &&
    bk(s32.raw).remaining === 60000000 && s32.popRows.length === 1 && /^额度/.test(grp0(s32).head),
    'after a reload of the payload with Settings closed, the last reading is back on HUD and popover — no 未读取 in between',
    { state: s32.state, val: s32.val, at: s32.raw && s32.raw.at, groups: s32.popGroups.length });
  ok(s32.sub && /读取/.test(s32.sub), '…and, five minutes old, it prints when it was read', { sub: s32.sub });

  /* 33 — a store that is not a v1 reading is discarded, key and all */
  /* every case but the first wraps something that would render if it were
   * trusted — a wrong version, an unreadable reading, an oversized store */
  const VALID = JSON.parse(spRead([BUCKET_MAIN]));
  for (const [label, junk] of [['not JSON', '{oops'],
    ['another envelope version', JSON.stringify({ v: 2, at: Date.now(), d: VALID })],
    ['a reading that is not an object', JSON.stringify({ v: 1, at: Date.now(), d: 42 })],
    ['an unreadable reading', JSON.stringify({ v: 1, at: Date.now(), d: JSON.parse(spRead([])) })],
    ['over the size cap', JSON.stringify({ v: 1, at: Date.now(), d: VALID, pad: 'x'.repeat(20000) })]]) {
    await ev(`localStorage.setItem('${LS_SP}', ${JSON.stringify(junk)})`);
    await reboot();
    const s33 = await spState();
    ok(s33.state === 'unread' && s33.val === '—' && (await lsRaw()) === null,
      `a store that is ${label} is discarded: 未读取, and the key removed`, { state: s33.state, raw: await lsRaw() });
  }

  /* 34 — a well-formed store is still untrusted input: normalized again on the way in */
  const tampered = [{ name: 'over', total: 1000, used: 0, remaining: 5000, expiresAt: Date.now() + 86400000 },
    { name: 'no size', total: -5, used: 0, remaining: 99, expiresAt: Date.now() + 86400000 }];
  for (let i = 0; i < 40; i++) tampered.push({ name: i === 0 ? '<b>bold</b>' : 'B' + i, total: 1000000, used: 100000 * (i % 9), remaining: 900000, expiresAt: Date.now() + 86400000 });
  await ev(`localStorage.setItem('${LS_SP}', ${JSON.stringify(JSON.stringify({ v: 1, at: Date.now(), d: { at: Date.now(), source: 'settings-page', planCount: 1, periodKnown: false, planTitle: '<b>title</b>', buckets: tampered } }))})`);
  await reboot();
  const s34 = await spState();
  ok(s34.has && s34.state !== 'unread' && s34.raw && bl(s34.raw).length === 12 && s34.raw.buckets.every((b) => b.total > 0 && b.remaining <= b.total) &&
    s34.raw.buckets.some((b) => b.name === '<b>bold</b>') && s34.raw.planTitle === '<b>title</b>' &&
    (await ev(`document.querySelectorAll('#zprism-hud b, #zprism-vial-pop b').length`)) === 0,
    'a tampered but well-formed store is read like any reading: capped at 12 buckets, an oversized remaining clamped, a sizeless grant dropped, markup kept as text',
    { n: s34.raw ? bl(s34.raw).length : 0, state: s34.state });

  /* 35 — unreadable or cleared: the stored copy goes */
  await ev(`localStorage.removeItem('${LS_SP}')`);
  await setSp(spRead([BUCKET_MAIN]));
  ok((await lsRaw()) !== null, 'guard: an injected reading is persisted too (setStartPlan is the same write path)');
  await setSp(spRead([]));
  ok((await lsRaw()) === null,
    'a reading that turned unreadable removes the stored copy — after a restart that is 未读取, not a stale balance and not a claim about a read that is not happening');
  await setSp(spRead([BUCKET_MAIN]));
  await ev(`window.__zprism.setStartPlan(null)`);
  ok((await lsRaw()) === null, 'clearing the reading removes the stored copy');

  /* 36 — storage that throws for this key breaks neither the surface nor the reader */
  await ev(`(function(){
    window.__lsOrig = { g: Storage.prototype.getItem, s: Storage.prototype.setItem, r: Storage.prototype.removeItem };
    function denied(k) { return String(k).indexOf('${LS_SP}') === 0; }
    Storage.prototype.getItem = function (k) { if (denied(k)) throw new DOMException('denied', 'SecurityError'); return window.__lsOrig.g.call(this, k); };
    Storage.prototype.setItem = function (k, v) { if (denied(k)) throw new DOMException('denied', 'SecurityError'); return window.__lsOrig.s.call(this, k, v); };
    Storage.prototype.removeItem = function (k) { if (denied(k)) throw new DOMException('denied', 'SecurityError'); return window.__lsOrig.r.call(this, k); };
  })()`);
  let threw36 = null;
  try {
    const s36 = await setSp(spRead([BUCKET_MAIN]));
    const r36 = await readNow();
    ok(s36.has && s36.state === 'ok' && s36.val === '已用 18.9M' && r36 && r36.card === 'absent' && !r36.error,
      'with storage throwing for this key (blocked, or over quota), the surface still renders and the reader still runs', { state: s36.state, val: s36.val, r36 });
  } catch (e) { threw36 = String((e && e.message) || e); }
  await ev(`(function(){ Storage.prototype.getItem = window.__lsOrig.g; Storage.prototype.setItem = window.__lsOrig.s; Storage.prototype.removeItem = window.__lsOrig.r; delete window.__lsOrig; })()`);
  ok(threw36 === null, '…and nothing on that path lets the exception out', { threw: threw36 });

  /* 37 — the restore runs while the payload evaluates: storage throwing for
   * this key at that moment must not take the payload down with it */
  await ev(`(function(){
    window.__lsOrig = { g: Storage.prototype.getItem, s: Storage.prototype.setItem, r: Storage.prototype.removeItem };
    function denied(k) { return String(k).indexOf('${LS_SP}') === 0; }
    Storage.prototype.getItem = function (k) { if (denied(k)) throw new DOMException('denied', 'SecurityError'); return window.__lsOrig.g.call(this, k); };
    Storage.prototype.setItem = function (k, v) { if (denied(k)) throw new DOMException('denied', 'SecurityError'); return window.__lsOrig.s.call(this, k, v); };
    Storage.prototype.removeItem = function (k) { if (denied(k)) throw new DOMException('denied', 'SecurityError'); return window.__lsOrig.r.call(this, k); };
  })()`);
  let threw37 = null, up37 = null, s37 = null;
  try {
    up37 = await reboot();
    s37 = await spState();
  } catch (e) { threw37 = String((e && e.message) || e); } finally {
    await ev(`(function(){ Storage.prototype.getItem = window.__lsOrig.g; Storage.prototype.setItem = window.__lsOrig.s; Storage.prototype.removeItem = window.__lsOrig.r; delete window.__lsOrig; })()`);
  }
  ok(threw37 === null && up37 === true && s37 && s37.api === true && s37.state === 'unread' && s37.val === '—',
    'with storage throwing for this key while the payload boots, the payload still boots — the reading reads as never read',
    { threw: threw37, up: up37, state: s37 && s37.state });
  await ev(`localStorage.removeItem('${LS_SP}')`);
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
