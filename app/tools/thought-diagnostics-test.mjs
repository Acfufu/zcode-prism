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
import { findChrome, chromeHeadlessArgs, isCiEnvironment, rmRf } from './find-chrome.mjs';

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
    const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, 10_000, 100);
  ok(ready, 'headless Chrome booted with synthetic page', ready ? '' : stderr.slice(-200));

  const target = (await listTargets(cdpPort)).find((t) => t.type === 'page');
  if (!target) throw new Error(`no page target on cdp ${cdpPort}`);
  const c = new CdpClient(target.webSocketDebuggerUrl);
  await c.connect();
  const ev = (expr) => c.evalJson(expr);
  await waitFor(async () => (await ev(`!!document.querySelector('[data-session-id]')`)).value === true, 10_000, 50);

  await ev(BOOT_SRC);
  await waitFor(async () => (await ev(`Boolean(window.__zprism && window.__zprism.settings && window.__zprism.thought)`)).value === true, 5_000, 50);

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
      sTh.rowsInDom === 27 && !sTh.open && sTh.ariaExpanded === 'false' && sTh.bodyHidden === true,
      'renders folded below the 4 thought rows in thought tab without changing .zp-sc-row count (27, P3 font & trigger rows + gen-fresh row included)',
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
      d.hasErrClass === true && d.lastError === st.lastError && d.lastError.includes('upstream timeout') && d.lastError.includes('[redacted]'),
      'lastError renders with error highlight and token redaction',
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

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  try { rmRf(profile); } catch {}
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
