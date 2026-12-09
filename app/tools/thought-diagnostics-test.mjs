#!/usr/bin/env node
// thought-diagnostics-test.mjs — P3 thought subtitle channel diagnostics sub-card
// offline verification (headless Chrome + mock fetch).
// Covers:
//   - placement under the 3 thought rows in `thought` and `all` tabs (without
//     altering SP_ROWS / .zp-sc-row count)
//   - zero /health fetch while folded across tab switches and sync ticks
//   - auto-probe once on first expand + manual re-probe button
//   - all 4 gateway health states: ok (version + RTT), 401 auth, network error,
//     and disabled (omniMeta === null)
//   - all 8 stats fields (seg/req/cacheHit/fails/chars/skipped/lastError/lines)
//     live-synced through settings.refresh() (1s spSync pipeline)
//   - strict zero-leak of gateway token in DOM text, attributes, HTML, probeState
//     and stats (even when upstream errors echo the token)
//   - ZH/EN i18n rebuild preserves open state without redundant probes
// Usage: node app/tools/thought-diagnostics-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, rmRf, waitForFixtureDocument, waitForPageTarget } from './find-chrome.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 10_000, stepMs = 50) {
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

console.log('Thought channel diagnostics sub-card (headless Chrome):');

const SID = 'sess_thdiag-1111-2222-3333-444444444444';
const MOCK_BASE = 'http://127.0.0.1:49991';
// Sentinel token — never printed to stdout or detail payloads.
const MOCK_TOKEN = 'zp-diag-sentinel-91c7a4f02b6d';
const profile = mkdtempSync(join(tmpdir(), 'zprism-thdiag-chrome-'));
let portHttp = 0;
const srv = createServer((req, res) => {
  const html = `<!doctype html><html class="dark"><body>
<div id="root"></div>
<div data-workspace-shell="true">
  <section data-workspace-conversation-frame="true">
    <div data-testid="v4-session-pane-workspace-main" data-session-id="${SID}" data-session-lifecycle="ready">
      <div data-testid="v4-timeline"></div>
      <div data-testid="v4-composer"></div>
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

const SETTINGS_FIXTURE = `(function(){
  var old = document.getElementById('fixture-settings-page');
  if (old) old.remove();
  var pg = document.createElement('div');
  pg.id = 'fixture-settings-page';
  pg.setAttribute('data-testid', 'settings-page');
  pg.innerHTML =
    '<aside><nav>' +
    '<button data-testid="settings-section-nav-general">General</button>' +
    '<button data-testid="settings-section-nav-appearance" aria-current="page">Appearance</button>' +
    '</nav></aside>' +
    '<section><main><div class="mx-auto"><div data-slot="card">host card</div></div></main></section>';
  document.body.appendChild(pg);
  return 'fixture-on';
})()`;

const DIAG_SNAP = `(function(){
  var card = document.getElementById('zprism-settings-card');
  if (!card) return { present: false };
  var group = card.querySelector('.zp-sc-group[data-group="thought"]');
  var root = card.querySelector('[data-diag="root"]');
  var toggle = root ? root.querySelector('[data-diag="toggle"]') : null;
  var body = root ? root.querySelector('[data-diag="body"]') : null;
  var badge = root ? root.querySelector('[data-diag="badge"]') : null;
  var status = root ? root.querySelector('[data-diag="status"]') : null;
  var btn = root ? root.querySelector('[data-diag="reprobe"]') : null;
  var err = root ? root.querySelector('[data-diag="lastError"]') : null;
  var lcnt = root ? root.querySelector('[data-diag="linesCount"]') : null;
  var llist = root ? root.querySelector('[data-diag="linesList"]') : null;
  var stats = {};
  if (root) {
    root.querySelectorAll('[data-diag-stat]').forEach(function (el) {
      stats[el.getAttribute('data-diag-stat')] = el.textContent;
    });
  }
  var children = group ? Array.prototype.slice.call(group.children) : [];
  var lastRowIdx = -1;
  var diagIdx = -1;
  children.forEach(function (el, idx) {
    if (el.classList.contains('zp-sc-row')) lastRowIdx = idx;
    if (el.getAttribute('data-diag') === 'root') diagIdx = idx;
  });
  return {
    present: true,
    groupVisible: !!(group && !group.hidden),
    hasRoot: !!root,
    afterThoughtRows: diagIdx > lastRowIdx && lastRowIdx >= 3,
    rowsInDom: card.querySelectorAll('.zp-sc-row').length,
    open: !!(root && root.classList.contains('zp-sc-diag-open')),
    ariaExpanded: toggle ? toggle.getAttribute('aria-expanded') : null,
    bodyHidden: body ? !!body.hidden : null,
    badge: badge ? badge.textContent : null,
    status: status ? status.textContent : null,
    state: status ? status.getAttribute('data-state') : null,
    btnDisabled: btn ? !!btn.disabled : null,
    stats: stats,
    lastError: err ? err.textContent : null,
    lastErrorHidden: err ? !!err.hidden : null,
    hasErrClass: err ? err.classList.contains('zp-sc-diag-haserr') : false,
    linesCount: lcnt ? lcnt.textContent : null,
    linesText: llist ? llist.textContent : null,
    lineItems: llist ? llist.querySelectorAll('.zp-sc-diag-line').length : 0
  };
})()`;

const CHECK_ZERO_TOKEN_LEAK = `(function(tok){
  var card = document.getElementById('zprism-settings-card');
  if (!card) return { ok: false, where: 'no-card' };
  if (card.outerHTML.indexOf(tok) >= 0) return { ok: false, where: 'outerHTML' };
  if (card.textContent.indexOf(tok) >= 0) return { ok: false, where: 'textContent' };
  var all = card.querySelectorAll('*');
  for (var i = 0; i < all.length; i++) {
    var attrs = all[i].attributes;
    for (var j = 0; j < attrs.length; j++) {
      if (String(attrs[j].value).indexOf(tok) >= 0) return { ok: false, where: 'attr:' + attrs[j].name };
    }
  }
  var ps = JSON.stringify(window.__zprism.thought.probeState());
  if (ps.indexOf(tok) >= 0) return { ok: false, where: 'probeState' };
  var st = JSON.stringify(window.__zprism.thought.stats());
  if (st.indexOf(tok) >= 0) return { ok: false, where: 'stats' };
  return { ok: true };
})(${JSON.stringify(MOCK_TOKEN)})`;

try {
  let cdpPort = 0;
  const ready = await waitFor(() => {
    const m = devToolsPortMatch(profile, stderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, 25_000, 100);
  ok(ready, 'headless Chrome booted with synthetic page', ready ? '' : stderr.slice(-200));

  const target = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${portHttp}` });
  if (!target) throw new Error(`no page target on cdp ${cdpPort}`);
  const c = new CdpClient(target.webSocketDebuggerUrl);
  await c.connect();
  const ev = (expr) => c.evalJson(expr);
  ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${portHttp}`, '[data-session-id]')), 'fixture document committed before boot injection');

  await ev(BOOT_SRC);
  ok(await waitFor(async () => (await ev(`Boolean(window.__zprism && window.__zprism.settings && window.__zprism.thought)`)).value === true, 5_000, 50), 'boot.js mounts the thought diagnostics APIs before the probe assertions');

  // clean LS + install deterministic fetch mock BEFORE any expand
  await ev(`(function(base, tok){
    ['__zprism-lang','__zprism-settings-open','__zprism-settings-tab','__zprism-thought-mode',
     '__zprism-thought-engine','__zprism-thought-trigger','__zprism-thought-cache','__zprism-omni-meta'].forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) {}
    });
    window.__zprism.setLang('en');
    window.__zprism.omni.setMeta({ baseUrl: base, token: tok });
    window.__diagMock = {
      healthMode: 'ok',
      translateMode: 'ok',
      healthCalls: 0,
      healthHasHeader: false,
      healthUrlHadToken: false,
      translateCalls: 0
    };
    window.__origFetch = window.fetch;
    window.fetch = function (url, opts) {
      var u = String(url || '');
      if (u.indexOf('/health') >= 0) {
        window.__diagMock.healthCalls++;
        var h = (opts && opts.headers) || {};
        var gotTok = h['X-ZPrism-Token'] || h['x-zprism-token'] || '';
        window.__diagMock.healthHasHeader = (gotTok === tok);
        window.__diagMock.healthUrlHadToken = (u.indexOf(tok) >= 0);
        var mode = window.__diagMock.healthMode;
        if (mode === 'ok') {
          return new Promise(function (resolve) {
            setTimeout(function () {
              resolve({
                ok: true, status: 200,
                json: function () { return Promise.resolve({ ok: true, version: '0.8.0' }); }
              });
            }, 15);
          });
        }
        if (mode === '401') {
          return Promise.resolve({
            ok: false, status: 401,
            json: function () { return Promise.resolve({ ok: false, error: 'Unauthorized' }); }
          });
        }
        if (mode === 'neterr') {
          return Promise.reject(new TypeError('Failed to fetch gateway with ' + tok));
        }
      }
      if (u.indexOf('/api/translate') >= 0) {
        window.__diagMock.translateCalls++;
        if (window.__diagMock.translateMode === 'fail') {
          return Promise.resolve({ ok: false, status: 502, json: function () { return Promise.resolve({ ok: false }); } });
        }
        if (window.__diagMock.translateMode === 'tokfail') {
          return Promise.reject(new Error('upstream timeout ' + tok));
        }
        var body = {};
        try { body = JSON.parse((opts && opts.body) || '{}'); } catch (e) {}
        return Promise.resolve({
          ok: true, status: 200,
          json: function () {
            return Promise.resolve({ ok: true, skipped: false, translated: 'ZH:' + String(body.text || '').slice(0, 48) });
          }
        });
      }
      return Promise.reject(new Error('unexpected fetch: ' + u));
    };
    return 'mock-ready';
  })(${JSON.stringify(MOCK_BASE)}, ${JSON.stringify(MOCK_TOKEN)})`);

  /* ---- 1. placement, visibility in thought/all, zero fetch while folded - */
  console.log('1. placement (thought & all tabs) & zero fetch while folded:');
  {
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev(`window.__zprism.settings.tab('thought')`);
    const sTh = (await ev(DIAG_SNAP)).value;
    ok(
      sTh.present && sTh.groupVisible && sTh.hasRoot && sTh.afterThoughtRows &&
      sTh.rowsInDom === 28 && !sTh.open && sTh.ariaExpanded === 'false' && sTh.bodyHidden === true,
      'renders folded below the 4 thought rows in thought tab without changing .zp-sc-row count (28, P3 font & trigger rows + gen-fresh & hud-width rows included)',
      { groupVisible: sTh.groupVisible, afterThoughtRows: sTh.afterThoughtRows, rowsInDom: sTh.rowsInDom, open: sTh.open, bodyHidden: sTh.bodyHidden },
    );

    await ev(`window.__zprism.settings.tab('all')`);
    await ev('window.__zprism.settings.refresh()');
    await ev('window.__zprism.settings.refresh()');
    const sAll = (await ev(DIAG_SNAP)).value;
    const callsFolded = (await ev('window.__diagMock.healthCalls')).value;
    ok(sAll.groupVisible && sAll.hasRoot && !sAll.open, 'sub-card is equally visible in the all tab (still folded)', { groupVisible: sAll.groupVisible, open: sAll.open });
    ok(callsFolded === 0, 'zero /health fetches occur while sub-card stays folded across tab switches & syncs', { callsFolded });

    await ev(`window.__zprism.settings.tab('thought')`);
  }

  /* ---- 2. auto-probe on first expand + 4 gateway states + re-probe ------ */
  console.log('2. first-expand auto-probe, re-probe button & 4 health states:');
  {
    // State A: reachable (200 ok + version + RTT)
    await ev(`document.querySelector('#zprism-settings-card [data-diag="toggle"]').click()`);
    const okDone = await waitFor(async () => (await ev(`document.querySelector('#zprism-settings-card [data-diag="status"]').getAttribute('data-state')`)).value === 'ok', 3000, 30);
    const sOk = (await ev(DIAG_SNAP)).value;
    const mOk = (await ev('({ calls: window.__diagMock.healthCalls, hasHeader: window.__diagMock.healthHasHeader, urlHadToken: window.__diagMock.healthUrlHadToken })')).value;
    const leakOk = (await ev(CHECK_ZERO_TOKEN_LEAK)).value;
    ok(
      okDone && sOk.open && sOk.ariaExpanded === 'true' && sOk.bodyHidden === false &&
      sOk.state === 'ok' && sOk.status.includes('v0.8.0') && /\d+ms/.test(sOk.status) &&
      mOk.calls === 1 && mOk.hasHeader === true && mOk.urlHadToken === false && sOk.btnDisabled === false,
      'first expand auto-probes /health with X-ZPrism-Token header (not query) and renders version + RTT',
      { state: sOk.state, status: sOk.status, badge: sOk.badge, calls: mOk.calls, hasHeader: mOk.hasHeader },
    );
    ok(leakOk.ok === true, 'gateway token never appears in DOM/attributes/probeState on 200 ok', leakOk);

    // Folding and expanding a second time must NOT auto-probe again
    await ev(`document.querySelector('#zprism-settings-card [data-diag="toggle"]').click()`);
    await ev(`document.querySelector('#zprism-settings-card [data-diag="toggle"]').click()`);
    await sleep(50);
    const callsAfterReopen = (await ev('window.__diagMock.healthCalls')).value;
    ok(callsAfterReopen === 1, 're-expanding does not trigger a duplicate auto-probe', { callsAfterReopen });

    // State B: 401 auth failure via manual re-probe button
    await ev(`window.__diagMock.healthMode = '401'`);
    await ev(`document.querySelector('#zprism-settings-card [data-diag="reprobe"]').click()`);
    const authDone = await waitFor(async () => (await ev(`document.querySelector('#zprism-settings-card [data-diag="status"]').getAttribute('data-state')`)).value === 'auth', 3000, 30);
    const sAuth = (await ev(DIAG_SNAP)).value;
    const callsAfterAuth = (await ev('window.__diagMock.healthCalls')).value;
    const leakAuth = (await ev(CHECK_ZERO_TOKEN_LEAK)).value;
    ok(
      authDone && callsAfterAuth === 2 && sAuth.state === 'auth' && sAuth.status.includes('401'),
      're-probe button handles HTTP 401 authentication failure',
      { callsAfterAuth, state: sAuth.state, status: sAuth.status },
    );
    ok(leakAuth.ok === true, 'gateway token never leaks on 401 auth error', leakAuth);

    // State C: network error (mock error intentionally echoes token — must be redacted)
    await ev(`window.__diagMock.healthMode = 'neterr'`);
    await ev(`document.querySelector('#zprism-settings-card [data-diag="reprobe"]').click()`);
    const netDone = await waitFor(async () => (await ev(`document.querySelector('#zprism-settings-card [data-diag="status"]').getAttribute('data-state')`)).value === 'unreachable', 3000, 30);
    const sNet = (await ev(DIAG_SNAP)).value;
    const callsAfterNet = (await ev('window.__diagMock.healthCalls')).value;
    const leakNet = (await ev(CHECK_ZERO_TOKEN_LEAK)).value;
    ok(
      netDone && callsAfterNet === 3 && sNet.state === 'unreachable' &&
      sNet.status.includes('unreachable') && sNet.status.includes('[redacted]'),
      're-probe button handles fetch exception and redacts token if echoed in error',
      { callsAfterNet, state: sNet.state, status: sNet.status },
    );
    ok(leakNet.ok === true, 'gateway token is completely scrubbed from DOM & probeState on network error', leakNet);

    // State D: gateway disabled (omniMeta === null, e.g. omniModule off)
    await ev(`window.__zprism.omni.setMeta(null)`);
    await ev(`document.querySelector('#zprism-settings-card [data-diag="reprobe"]').click()`);
    const disDone = await waitFor(async () => (await ev(`document.querySelector('#zprism-settings-card [data-diag="status"]').getAttribute('data-state')`)).value === 'disabled', 3000, 30);
    const sDis = (await ev(DIAG_SNAP)).value;
    const callsAfterDis = (await ev('window.__diagMock.healthCalls')).value;
    ok(
      disDone && callsAfterDis === 3 && sDis.state === 'disabled' && sDis.status.includes('disabled'),
      'omniMeta empty reports gateway disabled without firing fetch',
      { callsAfterDis, state: sDis.state, status: sDis.status },
    );
  }

  /* ---- 3. stats 8 fields + 1s spSync refresh + lastError + lines -------- */
  console.log('3. stats 8 fields rendering, lastError & recent lines via spSync:');
  {
    // restore omniMeta so the thought pipeline can drive real stats
    await ev(`window.__zprism.omni.setMeta({ baseUrl: ${JSON.stringify(MOCK_BASE)}, token: ${JSON.stringify(MOCK_TOKEN)} })`);
    await ev(`window.__zprism.thought.set({ mode: 'bilingual', engine: 'mt' })`);

    // Drive 4 real thought segments (order chosen because thSegmentStart resets
    // per-segment thLines while preserving cumulative thStats & thLastError):
    //  1) Failing English segment (error echoes token) → fails +1, lastError populated & redacted
    //  2) CJK segment → skipped +1
    //  3) English segment → req +1, chars > 0, lines +1 (cached)
    //  4) Same English segment → cacheHit +1, lines populated for the latest segment
    await ev(`(function(){
      var host = document.createElement('div');
      host.id = 'fixture-thought-row';
      host.style.cssText = 'position:fixed;left:12px;top:12px;width:300px;height:24px;';
      host.innerHTML = '<span data-reasoning-streaming-text></span>';
      document.body.appendChild(host);
      return 'ticker-on';
    })()`);

    const runSeg = async (text) => {
      await ev(`(function(t){
        var el = document.querySelector('#fixture-thought-row [data-reasoning-streaming-text]');
        el.textContent = t;
        window.__zprism.thought.scan();
        // End segment to force flush immediately
        el.removeAttribute('data-reasoning-streaming-text');
        window.__zprism.thought.scan();
        el.setAttribute('data-reasoning-streaming-text', '');
        return 'flushed';
      })(${JSON.stringify(text)})`);
    };

    // First segment with failing /api/translate (echoes token to test scrubbing) → fails + lastError
    await ev(`window.__diagMock.translateMode = 'tokfail'`);
    await runSeg('Another distinct English reasoning segment that triggers a gateway error.');
    await waitFor(async () => (await ev('window.__zprism.thought.stats().fails')).value >= 1, 3000, 30);

    // Second segment in Chinese → skipped (also clears retry queue on segment start)
    await ev(`window.__diagMock.translateMode = 'ok'`);
    await runSeg('这里全部都是中文思考内容，不需要经过翻译通道处理，直接跳过即可。');
    await waitFor(async () => (await ev('window.__zprism.thought.stats().skipped')).value >= 1, 3000, 30);

    // Third segment in English → translates & populates cache
    const en1 = 'Checking the local translation pipeline and verifying subtitle latency right now.';
    await runSeg(en1);
    await waitFor(async () => (await ev('window.__zprism.thought.stats().lines.length')).value >= 1, 3000, 30);

    // Fourth segment with identical text → cache hit + keeps lines populated
    await runSeg(en1);
    await waitFor(async () => (await ev('window.__zprism.thought.stats().cacheHit')).value >= 1, 3000, 30);

    // Remove ticker fixture and run settings.refresh() (same path as 1s spSync tick)
    await ev(`var r = document.getElementById('fixture-thought-row'); if (r) r.remove();`);
    await ev('window.__zprism.settings.refresh()');

    const st = (await ev('window.__zprism.thought.stats()')).value;
    const d = (await ev(DIAG_SNAP)).value;
    const leakAfterStats = (await ev(CHECK_ZERO_TOKEN_LEAK)).value;

    ok(
      st.seg >= 4 && st.req >= 2 && st.cacheHit >= 1 && st.fails >= 1 && st.chars > 0 && st.skipped >= 1 &&
      d.stats.seg === String(st.seg) && d.stats.req === String(st.req) &&
      d.stats.cacheHit === String(st.cacheHit) && d.stats.fails === String(st.fails) &&
      d.stats.chars === String(st.chars) && d.stats.skipped === String(st.skipped),
      'all 6 numeric stats fields mirror thought.stats() after settings.refresh()',
      { stats: d.stats, expected: { seg: st.seg, req: st.req, cacheHit: st.cacheHit, fails: st.fails, chars: st.chars, skipped: st.skipped } },
    );
    ok(
      d.hasErrClass === true && d.lastError === st.lastError && d.lastError.includes('upstream timeout') && d.lastError.includes('[redacted]') &&
      d.lastErrorHidden === false,
      'lastError renders with error highlight and token redaction, and stays visible (the shared .zp-sc-diag-errtxt class must never be hidden by another card)',
      { lastError: d.lastError, hasErrClass: d.hasErrClass },
    );
    ok(
      d.lineItems >= 1 && d.linesCount === `${st.lines.length}/8` &&
      d.linesText.includes('Checking the local translation pipeline') && d.linesText.includes('ZH:Checking'),
      'recent lines list renders both src and dst entries',
      { lineItems: d.lineItems, linesCount: d.linesCount },
    );
    ok(leakAfterStats.ok === true, 'token never leaks even after failing /api/translate echoes token', leakAfterStats);
  }

  /* ---- 4. ZH i18n rebuild preserves open state + unmount resets fold ---- */
  console.log('4. ZH i18n rebuild & unmount fold reset:');
  {
    const callsBeforeZh = (await ev('window.__diagMock.healthCalls')).value;
    await ev(`window.__zprism.setLang('zh')`);
    await ev('window.__zprism.settings.refresh()');
    const zh = (await ev(`(function(){
      var root = document.querySelector('#zprism-settings-card [data-diag="root"]');
      return {
        open: !!(root && root.classList.contains('zp-sc-diag-open')),
        title: root ? root.querySelector('.zp-sc-diag-title').textContent : '',
        status: root ? root.querySelector('[data-diag="status"]').textContent : '',
        btn: root ? root.querySelector('[data-diag="reprobe"]').textContent : '',
        calls: window.__diagMock.healthCalls
      };
    })()`)).value;
    ok(
      zh.open && zh.title === '通道诊断' && zh.btn === '重新探测' &&
      zh.status.includes('网关未启用') && zh.calls === callsBeforeZh,
      'switching to ZH rebuilds localized diagnostics labels, keeps expanded state, and fires zero extra fetches',
      zh,
    );

    // Leaving settings page unmounts card; re-entering starts folded again with zero auto-probe
    await ev(`(function(){
      var pg = document.getElementById('fixture-settings-page');
      if (pg) pg.remove();
      window.__zprism.settings.mount();
      return !document.getElementById('zprism-settings-card');
    })()`);
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev(`window.__zprism.settings.tab('thought')`);
    const afterRemount = (await ev(DIAG_SNAP)).value;
    const callsAfterRemount = (await ev('window.__diagMock.healthCalls')).value;
    ok(
      afterRemount.present && !afterRemount.open && afterRemount.bodyHidden === true &&
      callsAfterRemount === callsBeforeZh,
      'remounting settings card resets diagnostics sub-card to folded with zero auto-probe',
      { open: afterRemount.open, bodyHidden: afterRemount.bodyHidden, callsAfterRemount },
    );
  }

  /* ---- 5. T4 — one recovery action, two entries ------------------------ */
  console.log('5. T4: stopped hint is the entry, shared round, honest refusals:');
  const T4_TEXT = 'The reasoning stream stalls here so the recovery entry can be inspected.';
  const T4_CYCLE = 'cy-t4-1';
  const EN_STOP = 'channel stopped · click to retry';
  const EN_RETRY = 'retry now';
  const EN_RETRYING = 'retrying…';
  const EN_WAIT = 'waiting on the upstream · resumes on its own';
  const EN_RETRY_WAIT = 'the upstream is still inside its wait window';
  const EN_STALE = 'that recovery cycle already closed';
  const EN_NONE = 'nothing left to translate';
  const EN_AGAIN = 'still out of recovery rounds';
  const EN_FAIL = 'the retry request failed';
  const EN_STOP_TIP = 're-asks the stopped cycle with queued reasoning text only — never a test string';
  const ZH_STOP = '通道已停 · 点此重试';
  const ZH_RETRY = '立即重试';

  // One sentence per group: a chunk that already translated successfully lives in
  // thCache, and a cache hit never reaches the channel — a repeated sentence
  // would silently start later groups from a healthy, empty queue.
  const t4Text = (why) => 'The reasoning stream stalls for case ' + why + '.';

  // Gated /api/translate mock: `hold` keeps a round in flight so the busy state
  // is observable instead of racing a microtask settlement.
  const t4Mock = (mode, cycle) => `(function (mode, cycle) {
    window.__t4 = { mode: mode, cycle: cycle, bodies: [], health: 0, hold: false, waiters: [] };
    window.__t4Release = function () {
      var w = window.__t4.waiters.splice(0);
      for (var i = 0; i < w.length; i++) w[i]();
      return w.length;
    };
    window.fetch = function (url, opts) {
      var u = String(url || '');
      if (u.indexOf('/health') >= 0) {
        window.__t4.health++;
        return Promise.resolve({
          ok: true, status: 200,
          json: function () { return Promise.resolve({ ok: true, version: '0.9.0' }); }
        });
      }
      if (u.indexOf('/api/translate') >= 0) {
        var body = {};
        try { body = JSON.parse((opts && opts.body) || '{}'); } catch (e) {}
        window.__t4.bodies.push(body);
        var m = window.__t4.mode;
        var reply = function (payload, status) {
          return new Promise(function (resolve) {
            var fire = function () {
              resolve({
                ok: status < 400, status: status,
                json: function () { return Promise.resolve(payload); }
              });
            };
            if (window.__t4.hold) window.__t4.waiters.push(fire);
            else fire();
          });
        };
        var stop = function (withCycle) {
          var p = { ok: false, status: 'exhausted', roundsLeft: 0, waitMs: 0, errorClass: 'budget' };
          if (withCycle) p.cycleId = window.__t4.cycle;
          return reply(p, 503);
        };
        if (m === 'exhausted' || m === 'exhaustedNocycle') return stop(m === 'exhausted');
        if (m === 'retryok') {
          if (body.op === 'retry') {
            return reply({ ok: true, skipped: false, translated: 'ZH:' + String(body.text || '').slice(0, 40) }, 200);
          }
          return stop(true);
        }
        if (m === 'retryagain') return body.op === 'retry' ? stop(true) : stop(true);
        if (m === 'retrywait') {
          if (body.op === 'retry') return reply({ ok: false, status: 'waiting', cycleId: 'cy-t4-w', waitMs: 40000 }, 429);
          return stop(true);
        }
        if (m === 'retrynet') {
          if (body.op === 'retry') return Promise.reject(new TypeError('no route to upstream'));
          return stop(true);
        }
        return reply({ ok: true, skipped: false, translated: 'ZH:' + String(body.text || '').slice(0, 40) }, 200);
      }
      return Promise.reject(new Error('unexpected fetch: ' + u));
    };
    return 't4-mock';
  })(${JSON.stringify(mode)}, ${JSON.stringify(cycle)})`;

  // A fresh segment every time: the row is torn down and rebuilt around one
  // scan, so thSegmentStart clears the mirrored service state before the test
  // drives it again (a leftover `waiting` would swallow the next submit).
  const t4Segment = (text) => `(function (t) {
    var old = document.getElementById('fixture-thought-row');
    if (old) old.remove();
    window.__zprism.thought.scan();
    var host = document.createElement('div');
    host.id = 'fixture-thought-row';
    host.style.cssText = 'position:fixed;left:12px;top:12px;width:320px;height:24px;';
    host.innerHTML = '<span data-reasoning-streaming-text></span>';
    document.body.appendChild(host);
    host.querySelector('[data-reasoning-streaming-text]').textContent = t;
    window.__zprism.thought.set({ mode: 'bilingual', engine: 'mt', trigger: 'stream' });
    window.__zprism.thought.scan();
    return 'segment';
  })(${JSON.stringify(text)})`;

  const T4_SNAP = `(function () {
    var sub = document.getElementById('zprism-thought-sub');
    if (!sub) return { present: false };
    var zh = sub.querySelector('.zp-th-zh');
    var b = sub.querySelector('.zp-th-retry');
    var card = document.getElementById('zprism-settings-card');
    var up = card ? card.querySelector('[data-diag="upstream"]') : null;
    var pill = card ? card.querySelector('[data-diag="retry"]') : null;
    var loc = card ? card.querySelector('[data-diag="status"]') : null;
    var r = b ? b.getBoundingClientRect() : null;
    return {
      present: true,
      text: zh ? zh.textContent : '',
      btn: b ? {
        tag: b.tagName, type: b.getAttribute('type'), label: b.textContent,
        title: b.title, busy: b.getAttribute('aria-disabled')
      } : null,
      note: b && b.nextElementSibling ? b.nextElementSibling.textContent : '',
      btnRect: r ? { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) } : null,
      btnColor: b ? getComputedStyle(b).color : null,
      zhColor: zh ? getComputedStyle(zh).color : null,
      subOverflow: sub.scrollWidth - sub.clientWidth,
      up: up ? { text: up.textContent, state: up.getAttribute('data-state') } : null,
      pill: pill ? { text: pill.textContent, disabled: !!pill.disabled, title: pill.title } : null,
      local: loc ? { text: loc.textContent, state: loc.getAttribute('data-state') } : null,
      calls: window.__t4 ? window.__t4.bodies.length : -1,
      svc: window.__zprism.thought.task().service.state,
      canRetry: window.__zprism.thought.task().canRetry
    };
  })()`;

  const t4Stopped = async (text) => {
    await ev(`window.__t4.hold = false; window.__t4.mode = 'exhausted'; window.__t4.bodies = []`);
    await ev(t4Segment(text));
    return waitFor(async () => (await ev('window.__zprism.thought.task().canRetry')).value === true, 3000, 30);
  };

  // Mirrored-service tape: an assertion that finds an unexpected state can say
  // which transitions the page went through instead of just the endpoint.
  await ev(`(function(){
    window.__t4trace = [];
    var last = '';
    if (window.__t4tick) clearInterval(window.__t4tick);
    window.__t4tick = setInterval(function () {
      var s = window.__zprism.thought.task().service;
      var k = s.state + '/' + (s.cycleId || '-') + '/' + (s.errorClass || '-');
      if (k !== last) { window.__t4trace.push(k); last = k; }
    }, 20);
    return 'trace-on';
  })()`);
  const t4Trace = async () => (await ev('window.__t4trace')).value;

  // 5a. the stopped channel renders the entry itself — not a sentence pointing
  //     at another screen, and not a "still working" ellipsis.
  {
    await ev(`window.__zprism.setLang('en')`);
    await ev(t4Mock('exhausted', T4_CYCLE));
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev(`window.__zprism.settings.tab('thought')`);
    await ev(`document.querySelector('#zprism-settings-card [data-diag="toggle"]').click()`);
    const stopped = await t4Stopped(T4_TEXT);
    const s = (await ev(T4_SNAP)).value;
    ok(stopped && s.svc === 'exhausted' && s.canRetry === true,
      'a 503 exhausted answer parks the channel with this window’s cycle and queued text', { svc: s.svc, canRetry: s.canRetry });
    ok(!!s.btn && s.btn.tag === 'BUTTON' && s.btn.type === 'button',
      'the hint is a real focusable button in the live subtitle DOM (not a label pointing at settings)', s.btn);
    ok(s.btn && s.btn.label === EN_STOP && s.btn.title === EN_STOP_TIP,
      'the entry says what it will do, in the active language, with the no-test-text promise as its title', s.btn);
    ok(s.text.indexOf('…') < 0 && s.text.indexOf(EN_STOP) >= 0,
      'a stopped channel never reads as still working: no ellipsis competes with the entry', s.text);
    ok(s.text.split(EN_STOP).length - 1 === 1,
      'the stopped sentence appears exactly once (hint / progress / outcome never stack)', { text: s.text });

    // 5b. local reachability and upstream recovery stay two separate answers.
    ok(s.local && s.local.state === 'ok' && s.local.text.indexOf('gateway reachable') >= 0,
      'the local row reports the gateway as reachable', s.local);
    ok(s.up && s.up.state === 'stopped' && s.up.text.indexOf(EN_STOP) >= 0,
      'while the local row is green the upstream row still says the channel stopped', { local: s.local, up: s.up });
    ok(s.pill && s.pill.text === EN_RETRY && s.pill.disabled === false && s.pill.title === EN_STOP_TIP,
      'the diagnostics pill is the second entry to the same action', s.pill);
  }

  // 5c. one round per two clicks, and only queued text on the wire.
  {
    await ev(`window.__t4.mode = 'retryok'; window.__t4.hold = true; window.__t4.bodies = []`);
    await ev(`(function () {
      var q = function () { return document.querySelector('#zprism-thought-sub .zp-th-retry'); };
      q().click(); q().click();
      return 'dbl';
    })()`);
    const busy = (await ev(T4_SNAP)).value;
    const bodies = (await ev('window.__t4.bodies')).value;
    ok(busy.calls === 1, 'two synchronous clicks post exactly one op:retry (shared in-flight round)', { calls: busy.calls, bodies });
    ok(!!busy.btn && busy.btn.label === EN_RETRYING && busy.btn.busy === 'true',
      'the entry itself reports the round in flight', busy.btn);
    ok(!!busy.pill && busy.pill.disabled === true && busy.pill.text === EN_RETRYING,
      'and the card pill mirrors that state instead of offering a second round', busy.pill);
    const b0 = bodies[0] || {};
    ok(b0.op === 'retry' && b0.expectedCycleId === T4_CYCLE && typeof b0.actionId === 'string' && !!b0.actionId,
      'the retry answers the cycle this window was shown and carries a fresh actionId', b0);
    ok(b0.text === T4_TEXT, 'the retry sends the queued reasoning text itself', { sent: b0.text });
    ok(!!b0.ownerId && !!b0.sessionId && !!b0.taskId,
      'the retry stays attributable to this window / session / task',
      { ownerId: b0.ownerId, sessionId: b0.sessionId, taskId: b0.taskId });
    await ev('window.__t4Release()');
    const done = await waitFor(async () => (await ev('window.__zprism.thought.task().service.state')).value === 'ready', 3000, 30);
    const after = (await ev(T4_SNAP)).value;
    ok(done && !after.btn,
      'an answered retry retires the entry entirely: no standing control is left in the subtitle', { svc: after.svc, btn: after.btn });
    ok(after.text.indexOf('ZH:The reasoning stream') >= 0,
      'the translated pair lands in the same render that dropped the entry', after.text.slice(0, 80));
    ok(after.up && after.up.state === 'idle',
      'the upstream row returns to its no-issue line once the pair arrives', after.up);
  }

  // 5d. the card pill alone also drives the shared action (reverse direction).
  {
    const pillRound = await t4Stopped(t4Text('pill-round'));
    await ev(`window.__t4.mode = 'retryok'; window.__t4.hold = true; window.__t4.bodies = []`);
    await ev(`document.querySelector('#zprism-settings-card [data-diag="retry"]').click()`);
    await ev(`(function(){ var b = document.querySelector('#zprism-thought-sub .zp-th-retry'); if (b) b.click(); return 'also'; })()`);
    const shared = (await ev(T4_SNAP)).value;
    const bodies = (await ev('window.__t4.bodies')).value;
    ok(pillRound && shared.calls === 1,
      'a pill click plus a hint click is still one round — the entries are not two request paths', { calls: shared.calls, bodies });
    ok((bodies[0] || {}).op === 'retry', 'the pill path posts a retry, not a fresh submit', bodies[0]);
    await ev('window.__t4Release()');
    await waitFor(async () => (await ev('window.__zprism.thought.task().service.state')).value === 'ready', 3000, 30);
  }

  // 5e. the three outcomes of a retry read differently from the hint that
  //     invited them, and each one is a single sentence.
  {
    const outcomes = [];
    for (const mode of ['retryok', 'retryagain', 'retrywait', 'retrynet']) {
      const txt = t4Text('outcome-' + mode);
      await t4Stopped(txt);
      await ev(`window.__t4.mode = ${JSON.stringify(mode)}; window.__t4.hold = false; window.__t4.bodies = []`);
      await ev(`(function(){ var b = document.querySelector('#zprism-thought-sub .zp-th-retry'); b.click(); return 'x'; })()`);
      const settled = await waitFor(async () => (await ev('window.__t4.bodies')).value.length >= 1, 3000, 30);
      await sleep(120);
      const o = (await ev(T4_SNAP)).value;
      // The click can land before this group's own round finishes settling, so
      // the group's retry request is measured after the wait, not before it.
      const sentBody = (await ev('window.__t4.bodies')).value[0] || {};
      outcomes.push({
        mode,
        sent: sentBody.op || 'none',
        sentText: sentBody.text || null,
        wantText: txt,
        svc: o.svc, note: o.note, btn: !!o.btn, up: o.up ? o.up.text : '',
        stops: o.text.split(EN_STOP).length - 1
      });
      await ev(`window.__zprism.thought.set({ mode: 'off' })`);
    }
    const byMode = {};
    for (const o of outcomes) byMode[o.mode] = o;
    ok(outcomes.length === 4 && outcomes.every((o) => o.sent === 'retry'),
      'every outcome started from one real retry round carrying the queued text', outcomes.map((o) => [o.mode, o.sent]));
    ok(outcomes.every((o) => o.sentText === o.wantText),
      'each outcome round re-asked with the queued reasoning sentence itself, never a placeholder',
      outcomes.map((o) => [o.mode, o.sentText]));
    ok(byMode.retryok.note === '' && byMode.retryagain.note === EN_AGAIN &&
      byMode.retrywait.note === '' && byMode.retrynet.note === EN_FAIL,
      'success is silent, a wait retires the entry, and each failure names its own reason',
      outcomes.map((o) => [o.mode, o.note]));
    ok(new Set([byMode.retryagain.up, byMode.retrywait.up, byMode.retrynet.up]).size === 3,
      'the three refusal lines are pairwise distinct — no copy-paste status line', {
        again: byMode.retryagain.up, wait: byMode.retrywait.up, net: byMode.retrynet.up,
      });
    ok(byMode.retryagain.btn === true && byMode.retrynet.btn === true && byMode.retryok.btn === false,
      'a retry that did not clear the stop keeps its entry available', {
        again: byMode.retryagain.btn, net: byMode.retrynet.btn, ok: byMode.retryok.btn,
      });
    ok(byMode.retrywait.btn === false && byMode.retrywait.up.indexOf(EN_WAIT) >= 0 &&
      byMode.retrywait.up.indexOf(EN_RETRY_WAIT) >= 0,
      'a retry that opened a wait window hands the sentence back to the channel, not to the button', byMode.retrywait);
    ok(outcomes.every((o) => o.stops <= 1),
      'no outcome ever leaves two stopped sentences on screen at once', outcomes.map((o) => [o.mode, o.stops]));
  }

  // 5f. refusals put nothing on the wire.
  {
    // exhausted, but the answer carried no cycle → there is nothing to answer
    await ev(`window.__t4.hold = false; window.__t4.mode = 'exhaustedNocycle'; window.__t4.bodies = []`);
    await ev(t4Segment(T4_TEXT + ' A stop without a cycle identifier cannot be retried at all.'));
    const noCycle = await waitFor(async () => {
      const v = (await ev(T4_SNAP)).value;
      return v.svc === 'exhausted' && v.canRetry === false;
    }, 3000, 30);
    const beforeNocycle = (await ev('window.__t4.bodies')).value.length;
    await ev(`(function(){ document.querySelector('#zprism-thought-sub .zp-th-retry').click(); return 'x'; })()`);
    await sleep(120);
    const refused = (await ev(T4_SNAP)).value;
    ok(noCycle && refused.calls === beforeNocycle,
      'a stopped channel with no cycle never sees an outbound retry', { before: beforeNocycle, after: refused.calls });
    ok(refused.note === EN_STALE,
      'the entry explains the refusal instead of pretending the round happened', { note: refused.note });
    ok(refused.up && refused.up.text.indexOf(EN_STALE) >= 0,
      'the card quotes the same refusal sentence', refused.up);

    // stopped with the queue gone (a trigger switch drops unposted chunks): the
    // pill still answers honestly, and fabricates no text to send
    await ev(`window.__t4.mode = 'exhausted'; window.__t4.bodies = []`);
    await ev(t4Segment(t4Text('empty-queue')));
    await waitFor(async () => (await ev('window.__zprism.thought.task().canRetry')).value === true, 3000, 30);
    await ev(`window.__zprism.thought.set({ trigger: 'expand' })`);
    const emptyTask = (await ev('window.__zprism.thought.task()')).value;
    const emptyBefore = (await ev('window.__t4.bodies')).value.length;
    await ev(`window.__t4trace.length = 0`);
    await ev(`document.querySelector('#zprism-settings-card [data-diag="retry"]').click()`);
    await sleep(120);
    const emptyRefused = (await ev(T4_SNAP)).value;
    ok(emptyTask.service.state === 'exhausted' && emptyTask.queued === 0 && emptyTask.canRetry === false,
      'exhausted with an empty queue is not offered as retryable work', {
        queued: emptyTask.queued, svc: emptyTask.service.state,
      });
    ok(emptyRefused.calls === emptyBefore, 'and clicking it stays silent on the wire', {
      before: emptyBefore, after: emptyRefused.calls,
    });
    ok(emptyRefused.up && emptyRefused.up.text.indexOf(EN_NONE) >= 0,
      'the reason shown is “nothing left to translate”, never a generic error', {
        up: emptyRefused.up, trace: await t4Trace(),
      });

    // healthy channel: no entry, and a disabled pill cannot post
    await ev(`window.__zprism.thought.set({ trigger: 'stream' })`);
    await ev(`window.__t4.mode = 'ok'`);
    await ev(t4Segment(T4_TEXT + ' A healthy round that leaves nothing to recover from here on.'));
    const healthy = await waitFor(async () => {
      const v = (await ev(T4_SNAP)).value;
      return v.svc === 'ready' && !v.btn;
    }, 3000, 30);
    const hSnap = (await ev(T4_SNAP)).value;
    const hBefore = (await ev('window.__t4.bodies')).value.length;
    await ev(`window.__t4Refused = null`);
    await ev(`document.querySelector('#zprism-settings-card [data-diag="retry"]').click()`);
    await ev(`window.__zprism.thought.retryTask().then(function (r) { window.__t4Refused = r; })`);
    await sleep(150);
    const hAfter = (await ev('window.__t4.bodies')).value.length;
    const hResult = (await ev('window.__t4Refused || null')).value;
    // measured after the refused action: a refusal must not leave a sentence
    // standing over a transcript that is translating just fine
    const hPost = (await ev(T4_SNAP)).value;
    ok(healthy && !hSnap.btn, 'a translating channel shows no recovery entry (no standing control)', { svc: hSnap.svc, btn: hSnap.btn });
    ok(hSnap.pill && hSnap.pill.disabled === true, 'the pill returns to disabled with its own label', hSnap.pill);
    ok(hPost.up && hPost.up.state === 'idle' && hPost.up.text.indexOf('no issue') >= 0,
      'the upstream row reads a plain no-issue line, never a “recovered” claim', hPost.up);
    ok(hAfter === hBefore && hResult && hResult.errorClass === 'stale',
      'a healthy channel refuses the action outright: no request leaves the page', { hBefore, hAfter, hResult });
    ok(hPost.up && hPost.up.text.indexOf(EN_STALE) < 0 && hPost.note === '' && !hPost.btn,
      'and a refusal with nothing to recover never writes a sentence over a healthy transcript', {
        up: hPost.up, note: hPost.note, btn: hPost.btn,
      });
    const leakT4 = (await ev(CHECK_ZERO_TOKEN_LEAK)).value;
    ok(leakT4.ok === true, 'the recovery rows stay token-free across every retry state', leakT4);
    const badRetry = (await ev(`window.__t4.bodies.filter(function (b) { return b.op === 'retry' && (!b.text || /ping|probe|test|health/i.test(b.text)); }).length`)).value;
    ok(badRetry === 0, 'no retry ever carried an empty or synthetic probe string', { badRetry });
  }

  // 5g. keyboard reachability: focus lands on the entry, Enter activates it.
  {
    const kbText = T4_TEXT + ' A stopped round that a keyboard user has to be able to reopen.';
    const kbReady = await t4Stopped(kbText);
    const focus = (await ev(`(function(){
      var b = document.querySelector('#zprism-thought-sub .zp-th-retry');
      if (!b) return { found: false };
      window.__kbNode = b;
      window.__kblog = [];
      b.addEventListener('click', function () { window.__kblog.push('click'); });
      b.focus();
      return { found: true, active: document.activeElement === b, tag: document.activeElement.tagName };
    })()`)).value;
    ok(kbReady && focus.found && focus.active === true && focus.tag === 'BUTTON',
      'the entry takes DOM focus (a real button, so no tabindex patch is needed)', focus);
    await ev(`window.__t4.bodies = []`);
    // Focus has to survive the caption's own repaints: a ticker that rebuilds the
    // row every tick drops the node out from under a keyboard user.
    await sleep(800);
    const held = (await ev(`(function(){
      var b = document.querySelector('#zprism-thought-sub .zp-th-retry');
      return { sameNode: b === window.__kbNode, stillFocused: b ? document.activeElement === b : false };
    })()`)).value;
    ok(held.sameNode === true && held.stillFocused === true,
      'an unchanged repaint keeps the very node the user is focused on (≥2 ticks)', held);
    await c.send('Input.dispatchKeyEvent', {
      type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r',
    });
    await c.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13,
    });
    const enterFired = await waitFor(async () => (await ev('window.__t4.bodies')).value.length >= 1, 2000, 30);
    const kb = (await ev('window.__t4.bodies')).value;
    const kbAct = (await ev(`(function(){
      var b = document.querySelector('#zprism-thought-sub .zp-th-retry');
      return { log: window.__kblog, active: b ? document.activeElement === b : false };
    })()`)).value;
    ok(enterFired && kb.length === 1 && kb[0].op === 'retry' && kb[0].text === kbText,
      'Enter on the focused entry fires the same retry with the same queued text',
      { fired: enterFired, kb, events: kbAct.log, stillFocused: kbAct.active });
  }

  // 5h. the expanded transcript carries the same entry (innerHTML path).
  {
    await ev(`(function(){
      var old = document.getElementById('fixture-reasoning-content');
      if (old) old.remove();
      var c = document.createElement('div');
      c.id = 'fixture-reasoning-content';
      c.setAttribute('data-testid', 'chat-reasoning-content');
      c.style.cssText = 'position:fixed;left:12px;top:60px;width:320px;height:120px;';
      document.body.appendChild(c);
      return 'content-on';
    })()`);
    // One pair is translated first, then the channel stops mid-segment, so the
    // expanded list has to hold its content AND the entry at the same time.
    const hText = t4Text('expanded-form');
    const hTail = 'A second sentence arrives after the channel stopped.';
    await ev(`window.__t4.mode = 'ok'; window.__t4.bodies = []`);
    await ev(t4Segment(hText));
    const gotPair = await waitFor(async () => (await ev('window.__zprism.thought.task().pairs')).value >= 1, 3000, 30);
    await ev(`window.__t4.mode = 'exhausted'`);
    await ev(`(function(){
      var r = document.querySelector('#fixture-thought-row [data-reasoning-streaming-text]');
      r.textContent = ${JSON.stringify(hText + ' ' + hTail)};
      window.__zprism.thought.scan();
      return 'grew';
    })()`);
    const stoppedMid = await waitFor(async () => (await ev('window.__zprism.thought.task().canRetry')).value === true, 4000, 30);
    await ev(`window.__zprism.thought.set({ trigger: 'expand' })`);
    await ev(`window.__zprism.thought.flushExpand()`);
    const expanded = await waitFor(async () => (await ev(`!!document.querySelector('#zprism-thought-sub.zp-th-expanded .zp-th-retry')`)).value === true, 3000, 50);
    const eSnap = (await ev(`(function(){
      var sub = document.getElementById('zprism-thought-sub');
      var b = sub.querySelector('.zp-th-retry');
      return {
        present: !!b, label: b ? b.textContent : '', tag: b ? b.tagName : '',
        title: b ? b.title : '', pend: sub.querySelectorAll('.zp-th-pending').length,
        ellipsis: /…/.test(sub.querySelector('.zp-th-zh').textContent),
        overflow: sub.scrollWidth - sub.clientWidth,
        pairs: sub.querySelectorAll('.zp-th-pair').length
      };
    })()`)).value;
    ok(gotPair && stoppedMid,
      'the segment reaches the stopped state with one translated pair already in hand', { gotPair, stoppedMid });
    ok(expanded && eSnap.present && eSnap.tag === 'BUTTON' && eSnap.label === EN_STOP,
      'the full-text list renders the identical entry, not a second wording', eSnap);
    ok(eSnap.pairs >= 1 && eSnap.pend === 1 && eSnap.ellipsis === false,
      'the transcript shows its pairs plus exactly one channel row (pending / hint deduped)', eSnap);
    ok(eSnap.title === EN_STOP_TIP, 'the entry keeps its no-test-text title in the expanded form', eSnap);
  }

  // 5i. bilingual, theme and a 360px window.
  {
    await ev(`window.__zprism.setLang('zh')`);
    await ev('window.__zprism.settings.refresh()');
    await sleep(80);
    const zh = (await ev(`(function(){
      var sub = document.getElementById('zprism-thought-sub');
      var b = sub.querySelector('.zp-th-retry');
      var card = document.getElementById('zprism-settings-card');
      return {
        label: b ? b.textContent : '', title: b ? b.title : '',
        pill: card.querySelector('[data-diag="retry"]').textContent,
        pillTitle: card.querySelector('[data-diag="retry"]').title,
        up: card.querySelector('[data-diag="upstream"]').textContent,
        local: card.querySelector('[data-diag="status"]').textContent,
        svcState: window.__zprism.thought.task().service.state
      };
    })()`)).value;
    ok(zh.svcState === 'exhausted' && zh.label === ZH_STOP && zh.up.indexOf(ZH_STOP) >= 0,
      'ZH reuses one sentence for both entries (no Chinese under EN, no English left under ZH)', zh);
    ok(zh.pill === ZH_RETRY && zh.pillTitle.indexOf('不会发送测试文本') >= 0,
      'the pill label and its safety promise localize too', { pill: zh.pill, title: zh.pillTitle });
    ok(zh.label.indexOf('retry') < 0 && zh.up.indexOf('retry') < 0 && zh.local.indexOf('retry') < 0,
      'the switched pack leaves no English residue in the recovery rows', zh);
    await ev(`window.__zprism.setLang('en')`);
    await ev('window.__zprism.settings.refresh()');
    await sleep(80);

    const painted = async (dark) => (await ev(`(function(){
      var root = document.documentElement;
      if (${dark}) root.classList.add('dark'); else root.classList.remove('dark');
      var b = document.querySelector('#zprism-thought-sub .zp-th-retry');
      var pill = document.querySelector('#zprism-settings-card [data-diag="retry"]');
      var zhEl = document.querySelector('#zprism-thought-sub .zp-th-zh');
      var cs = b ? getComputedStyle(b) : null;
      return {
        color: cs ? cs.color : '', deco: cs ? cs.textDecorationLine : '',
        pe: cs ? cs.pointerEvents : '', disp: cs ? cs.display : '',
        zh: zhEl ? getComputedStyle(zhEl).color : '',
        pillColor: pill ? getComputedStyle(pill).color : '',
        w: b ? Math.round(b.getBoundingClientRect().width) : 0
      };
    })()`)).value;
    const darkPaint = await painted(true);
    const lightPaint = await painted(false);
    ok(darkPaint.pe === 'auto',
      'the entry takes pointer events back inside the click-through overlay', darkPaint);
    ok(darkPaint.color === lightPaint.color && lightPaint.color === 'rgb(45, 212, 191)',
      'the brand token resolves identically under both roots (no dark-only rule, no new literal)', { darkPaint, lightPaint });
    ok(darkPaint.color !== darkPaint.zh && lightPaint.color !== lightPaint.zh,
      'the entry stays distinct from caption text in both themes', {
        dark: darkPaint.color + '/' + darkPaint.zh, light: lightPaint.color + '/' + lightPaint.zh,
      });
    ok(/underline/.test(lightPaint.deco), 'the entry is marked actionable by underline, not by colour alone', lightPaint);
    ok(lightPaint.w > 0, 'the entry keeps a real hit box under the light root too', lightPaint);
    await ev(`document.documentElement.classList.add('dark')`);

    await c.send('Emulation.setDeviceMetricsOverride', {
      width: 360, height: 720, deviceScaleFactor: 1, mobile: true,
    });
    await sleep(100);
    const narrow = (await ev(`(function(){
      var sub = document.getElementById('zprism-thought-sub');
      var b = sub.querySelector('.zp-th-retry');
      var r = b ? b.getBoundingClientRect() : null;
      var card = document.getElementById('zprism-settings-card');
      var pill = card.querySelector('[data-diag="retry"]');
      var pr = pill ? pill.getBoundingClientRect() : null;
      return {
        subOverflow: sub.scrollWidth - sub.clientWidth,
        innerW: window.innerWidth,
        btn: r ? { w: Math.round(r.width), right: Math.round(r.right) } : null,
        pillRight: pr ? Math.round(pr.right) : 0,
        cardOverflow: card.scrollWidth - card.clientWidth,
        text: sub.querySelector('.zp-th-zh').textContent
      };
    })()`)).value;
    ok(narrow.btn && narrow.btn.w > 0 && narrow.btn.right <= narrow.innerW + 1,
      'at 360px the entry stays clickable inside the viewport', narrow);
    ok(narrow.subOverflow <= 1, 'the subtitle overlay does not scroll sideways to reach it', { subOverflow: narrow.subOverflow });
    ok(narrow.pillRight <= narrow.innerW + 1 && narrow.cardOverflow <= 1,
      'and the card row wraps instead of pushing the pill off-screen', { pillRight: narrow.pillRight, cardOverflow: narrow.cardOverflow });
    await c.send('Emulation.clearDeviceMetricsOverride');
    await sleep(60);
    await ev(`window.__zprism.thought.set({ mode: 'off' })`);
  }

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  try { rmRf(profile); } catch {}
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
