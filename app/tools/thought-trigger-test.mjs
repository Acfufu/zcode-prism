#!/usr/bin/env node
// thought-trigger-test.mjs — P3 thought subtitle trigger-timing dual axis
// (stream / expand) offline verification (headless Chrome + mock fetch).
// Covers:
//   - stream mode = zero behaviour drift: live ticker sampling still posts
//     /api/translate chunks and still shows the ticker subtitle overlay
//   - expand mode stream phase: ticker sampled into the raw buffer only —
//     zero /api/translate fetches, zero subtitle, buffer grows monotonically
//   - expansion (full-text container mounts) drains the WHOLE unconsumed
//     buffer through the existing sentence chunker (multiple POST bodies
//     cover the buffered text) exactly ONCE per segment (fold/refold and
//     flushExpand() never re-translate; stream mode reports not-expand)
//   - late expand: buffer survives the segment end by a tick-window, an
//     expansion after the ticker unmounted still drains it
//   - segment restart clears the buffer + expanded flag and retires the list
//   - 64KB rolling tail window drops the head (HEADMARK never posted)
//   - mode=off: trigger row dimmed (zp-sc-dim) AND zero sampling
//   - hot switch both ways: stream→expand rewinds the consume pointer over
//     queued-but-unposted chunks (no lost span, no double post);
//     expand→stream removes the full-text form and resumes live flushing
//   - settings row drives the dual control + persists to LS; illegal import
//     falls back to stream; illegal set() values are ignored
//   - full-text scrollable form renders src/dst pairs in bilingual and
//     dst-only pairs in immersive on the SAME owned overlay (#zprism-thought-sub)
// Usage: node app/tools/thought-trigger-test.mjs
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
async function waitFor(fn, timeoutMs = 10_000, stepMs = 30) {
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

console.log('Thought trigger dual axis (headless Chrome):');

const SID = 'sess_trig-1111-2222-3333-444444444444';
const MOCK_BASE = 'http://127.0.0.1:49993';
const MOCK_TOKEN = 'zp-trig-sentinel-5b8e21c04d';
const profile = mkdtempSync(join(tmpdir(), 'zprism-trig-chrome-'));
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

/* ticker fixture: fixed-position row so thTickerRow() reports a non-zero rect */
const TICKER_ON = `(function(){
  var old = document.getElementById('fixture-thought-row');
  if (old) old.remove();
  var host = document.createElement('div');
  host.id = 'fixture-thought-row';
  host.style.cssText = 'position:fixed;left:12px;top:12px;width:300px;height:24px;';
  host.innerHTML = '<span data-reasoning-streaming-text></span>';
  document.body.appendChild(host);
  return 'ticker-on';
})()`;
const TICKER_OFF = `(function(){
  var old = document.getElementById('fixture-thought-row');
  if (old) old.remove();
  return 'ticker-off';
})()`;
const EXPAND_ON = `(function(){
  var old = document.getElementById('fixture-expand-body');
  if (old) old.remove();
  var el = document.createElement('div');
  el.id = 'fixture-expand-body';
  el.setAttribute('data-testid', 'chat-reasoning-content');
  el.style.cssText = 'position:fixed;left:12px;top:60px;width:400px;height:80px;';
  el.textContent = 'full text body';
  document.body.appendChild(el);
  return 'expand-on';
})()`;
const EXPAND_OFF = `(function(){
  var old = document.getElementById('fixture-expand-body');
  if (old) old.remove();
  return 'expand-off';
})()`;
const SET_TICKER = (t) => `(function(){
  var el = document.querySelector('#fixture-thought-row [data-reasoning-streaming-text]');
  if (!el) return 'no-ticker';
  el.textContent = ${JSON.stringify(t)};
  return el.textContent.length;
})()`;
/* single-roundtrip drive helper: the hot-switch test depends on back-to-back
 * ticks landing INSIDE the mock delay window, so keep ev roundtrips minimal */
const scanTicker = async (ev, t) => {
  await ev(SET_TICKER(t));
  await ev('window.__zprism.thought.scan()');
};

/* full-state snapshot: api get + stats + overlay form */
const SNAP = `(function(){
  var t = window.__zprism.thought;
  var sub = document.getElementById('zprism-thought-sub');
  return {
    get: t.get(),
    stats: t.stats(),
    subPresent: !!sub,
    subShown: !!(sub && sub.classList.contains('show')),
    subExpandedForm: !!(sub && sub.classList.contains('zp-th-expanded')),
    pairs: sub ? sub.querySelectorAll('.zp-th-pair').length : 0,
    psrcs: sub ? sub.querySelectorAll('.zp-th-psrc').length : 0,
    pdsts: sub ? sub.querySelectorAll('.zp-th-pdst').length : 0,
    pendings: sub ? sub.querySelectorAll('.zp-th-pending').length : 0,
    gaps: sub ? sub.querySelectorAll('.zp-th-gap').length : 0,
    gapText: (sub ? (sub.querySelector('.zp-th-gap') || {}).textContent : '') || '',
    listText: sub ? (sub.querySelector('.zp-th-zh') || {}).textContent || '' : '',
    /* T4: the stopped hint IS a control — assert the node, not just the words */
    retryEntry: (function () {
      if (!sub) return null;
      var b = sub.querySelector('.zp-th-retry');
      return b ? { tag: b.tagName, label: b.textContent } : null;
    })()
  };
})()`;

/* settings-card control driver (same contract as settings-center-test.mjs) */
const fireSetting = (id, v) => `(function(){
  var c = document.getElementById('${id}');
  if (!c) return 'no-control';
  var btn = c.querySelector('button[data-v="${v}"]');
  if (!btn) return 'no-option';
  btn.click();
  return c.getAttribute('data-value');
})()`;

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
  ok(await waitFor(async () => (await ev(`Boolean(window.__zprism && window.__zprism.thought && window.__zprism.thought.flushExpand)`)).value === true, 5_000, 50), 'boot.js mounts the thought trigger API before the stream assertions');

  // clean LS + install the translate mock (per-call delay controllable)
  await ev(`(function(base, tok){
    ['__zprism-lang','__zprism-thought-mode','__zprism-thought-engine','__zprism-thought-trigger',
     '__zprism-thought-cache','__zprism-omni-meta','__zprism-settings-tab'].forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) {}
    });
    window.__zprism.setLang('en');
    window.__zprism.omni.setMeta({ baseUrl: base, token: tok });
    window.__trigMock = {
      translateCalls: 0, bodies: [], delayMs: 0, urlsWithToken: 0, missingHeader: 0,
      ids: [], sigSeen: [], aborts: 0, script: [], hangs: []
    };
    window.__origFetch = window.fetch;
    window.fetch = function (url, opts) {
      var u = String(url || '');
      if (u.indexOf('/api/translate') >= 0) {
        var m = window.__trigMock;
        m.translateCalls++;
        if (u.indexOf('token=') >= 0) m.urlsWithToken++;
        var h = (opts && opts.headers) || {};
        if ((h['X-ZPrism-Token'] || h['x-zprism-token'] || '') !== tok) m.missingHeader++;
        var body = {};
        try { body = JSON.parse((opts && opts.body) || '{}'); } catch (e) {}
        try { m.bodies.push(body.text || ''); } catch (e) { m.bodies.push('PARSE-ERR'); }
        m.ids.push({
          op: body.op || 'submit', ownerId: body.ownerId, generation: body.generation,
          sessionId: body.sessionId, taskId: body.taskId, chunkId: body.chunkId,
          requestId: body.requestId, expectedCycleId: body.expectedCycleId, actionId: body.actionId,
          engine: body.engine || null, text: String(body.text || '').slice(0, 120)
        });
        m.sigSeen.push(!!(opts && opts.signal));
        var script = m.script && m.script.length ? m.script.shift() : null;
        return new Promise(function (resolve, reject) {
          var settled = false;
          var reply = function () {
            if (settled) return;
            settled = true;
            var code = (script && script.status) || 200;
            var payload = (script && script.body) ||
              { ok: true, skipped: false, translated: 'ZH:' + String(body.text || '').slice(0, 48) };
            resolve({
              ok: code >= 200 && code < 300, status: code,
              json: function () { return Promise.resolve(payload); }
            });
          };
          /* the abort listener lands BEFORE the hang branch returns, so a
           * parked request can be torn down exactly like a live one */
          if (opts && opts.signal) {
            opts.signal.addEventListener('abort', function () {
              if (settled) return;
              settled = true;
              m.aborts++;
              var e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            });
          }
          if (script && script.hang) { m.hangs.push(reply); return; }
          setTimeout(reply, m.delayMs);
        });
      }
      return Promise.reject(new Error('unexpected fetch: ' + u));
    };
    return 'mock-ready';
  })(${JSON.stringify(MOCK_BASE)}, ${JSON.stringify(MOCK_TOKEN)})`);

  // sentence factories: 5 sentences x ~100 chars = ~500 chars per unit
  const sent = (n, mark) => `Sentence ${n} of the reasoning stream discusses topic ${mark} with enough padding text to pass the chunk threshold. `;
  const para = (from, to, mark) => { let s = ''; for (let i = from; i <= to; i++) s += sent(i, mark); return s; };

  /* ---- 0. opt-in privacy default: mode starts off, zero outbound -------- */
  console.log('0. opt-in privacy default (mode=off, zero outbound fetch):');
  {
    const mode0 = (await ev('window.__zprism.thought.get().mode')).value;
    ok(mode0 === 'off', 'factory default thought mode is off (opt-in zero outbound)', mode0);
    const lsTrig0 = (await ev(`localStorage.getItem('__zprism-thought-trigger')`)).value;
    ok(lsTrig0 === null, 'factory default keeps the LS trigger key unset before first set (mirroring vial-mode precedent)', lsTrig0);
    await ev(TICKER_ON);
    await scanTicker(ev, para(1, 3, 'Z'));
    await ev(TICKER_OFF);
    await ev('window.__zprism.thought.scan()');
    await sleep(80);
    const callsAfterOffSeg = (await ev('window.__trigMock.translateCalls')).value;
    const s0 = (await ev(SNAP)).value;
    ok(callsAfterOffSeg === 0 && !s0.subShown, 'mode=off streams + segment end trigger 0 /api/translate calls', { calls: callsAfterOffSeg, shown: s0.subShown });
    await ev(`window.__zprism.thought.set({ mode: 'bilingual' })`);
  }

  /* ---- 1. stream mode: zero behaviour drift ---------------------------- */
  console.log('1. stream mode (default): live translate + subtitle, LS default:');
  {
    const trig0 = (await ev('window.__zprism.thought.get().trigger')).value;
    ok(trig0 === 'stream', 'factory default trigger is stream (clean LS)', trig0);

    await ev(TICKER_ON);
    await scanTicker(ev, para(1, 5, 'A')); // ~500 chars, sentence-terminated → immediate chunk
    const drained = await waitFor(async () => (await ev('window.__zprism.thought.stats().lines.length')).value >= 1, 3000, 30);
    const s1 = (await ev(SNAP)).value;
    ok(drained && s1.stats.req >= 1 && s1.get.trigger === 'stream', 'stream mode: long ticker translates live through the gateway (legacy behaviour)', { req: s1.stats.req, trigger: s1.get.trigger });
    ok(s1.subShown && !s1.subExpandedForm, 'stream mode: ticker subtitle overlay shows WITHOUT the full-text form', { shown: s1.subShown, expandedForm: s1.subExpandedForm });

    // clean slate for the expand phase
    await ev(TICKER_OFF);
    await ev('window.__zprism.thought.scan()');
    await ev(`window.__zprism.thought.set({ trigger: 'expand' })`);
  }

  /* ---- 2. expand stream phase: sample-only ----------------------------- */
  console.log('2. expand stream phase: buffer grows, zero fetch, zero subtitle:');
  {
    const calls0 = (await ev('window.__trigMock.translateCalls')).value;
    await ev(TICKER_ON);
    await scanTicker(ev, para(10, 14, 'B'));
    const buf1 = (await ev('window.__zprism.thought.get().buffered')).value;
    await scanTicker(ev, para(10, 19, 'B'));
    const g2 = (await ev('window.__zprism.thought.get()')).value;
    const calls2 = (await ev('window.__trigMock.translateCalls')).value;
    const s2 = (await ev(SNAP)).value;
    ok(buf1 > 0 && g2.buffered > buf1, 'expand mode: ticker diff-appends into the raw buffer (monotonic growth)', { buf1, buf2: g2.buffered });
    ok(calls2 === calls0 && g2.queued === 0 && !g2.busy, 'expand mode stream phase: zero /api/translate fetches, zero queue', { calls0, calls2, queued: g2.queued, busy: g2.busy });
    ok(!s2.subShown && !s2.subExpandedForm, 'expand mode stream phase: subtitle overlay stays hidden', { shown: s2.subShown, expandedForm: s2.subExpandedForm });
    ok(g2.expanded === false, 'expand mode: segment not yet expanded (flag false)', g2.expanded);
  }

  /* ---- 3. expansion: whole-buffer chunked drain, once per segment ------ */
  console.log('3. expansion: chunked drain, once per segment, full-text bilingual form:');
  {
    const calls0 = (await ev('window.__trigMock.translateCalls')).value;
    await ev(EXPAND_ON);
    await ev('window.__zprism.thought.scan()'); // presence check fires the auto trigger
    const drained = await waitFor(async () => (await ev('window.__zprism.thought.get().lines')).value >= 2, 4000, 30);
    const s3 = (await ev(SNAP)).value;
    const bodies = (await ev('window.__trigMock.bodies')).value;
    const joined = bodies.join('\\u0001');
    ok(drained && bodies.length >= 3, 'expansion drains the buffer through the chunker (multiple chunk posts)', { bodies: bodies.length });
    ok(joined.includes('topic B'), 'posted chunk bodies cover the buffered text (unique marker present)', joined.includes('topic B'));
    ok(s3.subExpandedForm && s3.pairs >= 2 && s3.psrcs === s3.pairs && s3.pdsts === s3.pairs, 'full-text scrollable form on the SAME overlay: bilingual renders src+dst per pair', { expandedForm: s3.subExpandedForm, pairs: s3.pairs, psrcs: s3.psrcs, pdsts: s3.pdsts });
    ok(s3.get.expanded === true, 'segment marked expanded (get().expanded)', s3.get.expanded);

    // fold + re-expand → never re-translates; flushExpand() is idempotent too
    const settled = await waitFor(async () => {
      const g = (await ev('window.__zprism.thought.get()')).value;
      return !g.busy && g.queued === 0;
    }, 4000, 30);
    const callsSettled = (await ev('window.__trigMock.translateCalls')).value;
    await ev(EXPAND_OFF);
    await ev('window.__zprism.thought.scan()');
    await ev(EXPAND_ON);
    await ev('window.__zprism.thought.scan()');
    await ev('window.__zprism.thought.scan()');
    const fe = (await ev('window.__zprism.thought.flushExpand()')).value;
    const callsAfter = (await ev('window.__trigMock.translateCalls')).value;
    ok(settled && callsAfter === callsSettled && fe === 'ok', 'fold+re-expand and flushExpand() do NOT re-translate (once per segment)', { before: callsSettled, after: callsAfter, fe });

    // stream mode refuses the expand flush
    ok((await ev(`window.__zprism.thought.set({ trigger: 'stream' }) && window.__zprism.thought.flushExpand()`)).value === 'not-expand', 'flushExpand() in stream mode reports not-expand', 'not-expand');
    await ev(`window.__zprism.thought.set({ trigger: 'expand' })`);
    // retire the stream-phase fixtures TOGETHER (container first) so §4 gets
    // a clean segment whose late expansion is the only trigger path
    await ev(EXPAND_OFF);
    await ev(TICKER_OFF);
    await ev('window.__zprism.thought.scan()');
  }

  /* ---- 4. late expand: buffer survives the segment end ------------------ */
  console.log('4. late expand after segment end (row unmounted, buffer alive):');
  {
    await ev(TICKER_ON);
    await scanTicker(ev, para(30, 34, 'L')); // new segment starts (buffer reset then grows)
    const bufAlive = (await ev('window.__zprism.thought.get().buffered')).value;
    await ev(TICKER_OFF);
    await ev('window.__zprism.thought.scan()'); // segment ends — expand keeps the buffer
    const g4 = (await ev('window.__zprism.thought.get()')).value;
    const calls0 = (await ev('window.__trigMock.translateCalls')).value;
    await ev(EXPAND_ON);
    await ev('window.__zprism.thought.scan()'); // late expansion with NO ticker row
    const drained = await waitFor(async () => (await ev('window.__trigMock.translateCalls')).value > calls0, 4000, 30);
    const bodies = (await ev('window.__trigMock.bodies')).value;
    ok(bufAlive > 0 && g4.active === false && g4.buffered === bufAlive, 'expand mode: raw buffer survives the segment end (late-expand window)', { bufAlive, afterEnd: g4.buffered, active: g4.active });
    ok(drained && bodies.some((b) => b.includes('topic L')), 'late expansion after the ticker unmounted still drains the buffered text', { calls: bodies.length });
    const s4 = (await ev(SNAP)).value;
    ok(s4.subExpandedForm, 'late expansion renders the full-text form anchored by the container (no ticker row)', { expandedForm: s4.subExpandedForm });
    await ev(EXPAND_OFF);
  }

  /* ---- 5. segment restart clears buffer + flag, retires the list -------- */
  console.log('5. segment restart resets the expand cycle:');
  {
    await ev(TICKER_ON);
    await ev(SET_TICKER(para(40, 41, 'N')));
    await ev('window.__zprism.thought.scan()'); // fresh segment
    const g5 = (await ev('window.__zprism.thought.get()')).value;
    const s5 = (await ev(SNAP)).value;
    ok(g5.expanded === false, 'fresh segment resets the expanded flag', g5.expanded);
    ok(g5.buffered === para(40, 41, 'N').length, 'fresh segment restarts the buffer from zero (grew into the new ticker only)', { buffered: g5.buffered, expected: para(40, 41, 'N').length });
    ok(!s5.subShown && !s5.subExpandedForm, 'fresh segment retires the full-text list until the next expansion', { shown: s5.subShown, expandedForm: s5.subExpandedForm });
    await ev(TICKER_OFF);
    await ev('window.__zprism.thought.scan()');
  }

  /* ---- 6. 64KB rolling tail window drops the head ----------------------- */
  console.log('6. 64KB tail window (head dropped):');
  {
    await ev(TICKER_ON);
    const big = 'HEADMARK-lost-tail-probe ' + para(50, 56, 'W').repeat(100) + 'TAILMARK-kept-tail-probe.';
    await scanTicker(ev, big);
    const g6 = (await ev('window.__zprism.thought.get()')).value;
    ok(g6.buffered === 65536, 'buffer clamps to the 64KB tail window (head dropped)', { buffered: g6.buffered });

    await ev(`window.__trigMock.bodies = [];`);
    await ev(EXPAND_ON);
    await ev('window.__zprism.thought.scan()');
    const drained = await waitFor(async () => {
      const n = (await ev('window.__trigMock.bodies.length')).value;
      const g = (await ev('window.__zprism.thought.get()')).value;
      return !g.busy && g.queued === 0 && n >= 40;
    }, 15_000, 50);
    const joined = (await ev(`window.__trigMock.bodies.join('\\u0001')`)).value;
    // thLines keeps only the last 8 pairs (live overlay contract) — the
    // chunk count is asserted on the mock's recorded request bodies instead
    ok(drained, '64KB buffer drains through many cap-bounded chunk posts (~660 chars each)', { posts: (await ev('window.__trigMock.bodies.length')).value });
    ok(!joined.includes('HEADMARK-lost-tail-probe'), 'dropped head (HEADMARK) is never posted to the gateway', 'head absent');
    ok(joined.includes('TAILMARK-kept-tail-probe'), 'kept tail (TAILMARK) is posted', 'tail present');

    /* P0 red baseline (§4.6 / matrix T-G): an expand task is one complete
     * request, so every chunk it posted must still own a translated row. The
     * live 8-line overlay cap is a STREAM concern; reusing it here silently
     * drops the head of the very text the user asked to read. */
    const s6 = (await ev(SNAP)).value;
    const posts6 = (await ev('window.__trigMock.bodies.length')).value;
    ok(s6.subExpandedForm && s6.pairs === posts6 && s6.pdsts === s6.pairs,
      'expand retains one translated row per posted chunk (no silent truncation)',
      { pairs: s6.pairs, pdsts: s6.pdsts, posts: posts6 });
    const headKept = (await ev(`(function () {
      var first = String(window.__trigMock.bodies[0] || '').slice(0, 48);
      if (!first) return 'no-posts';
      var rows = document.querySelectorAll('#zprism-thought-sub .zp-th-pdst');
      for (var i = 0; i < rows.length; i++) { if (rows[i].textContent.indexOf('ZH:' + first) >= 0) return true; }
      return false;
    })()`)).value;
    ok(headKept === true, 'the FIRST chunk of an expand task is still readable after the drain', headKept);
    /* the dropped raw head is disclosed in the transcript, never silently lost */
    const g6h = (await ev('window.__zprism.thought.get()')).value;
    ok(s6.gaps === 1 && g6h.headDropped > 0 && /超出窗口/.test(s6.gapText),
      'the head the tail window dropped is disclosed as a gap row (not silently lost)',
      { gapRows: s6.gaps, headDropped: g6h.headDropped, note: s6.gapText });
    await ev(EXPAND_OFF);
    await ev(TICKER_OFF);
    await ev('window.__zprism.thought.scan()');
  }

  /* ---- 7. mode=off: row dim + zero sampling ----------------------------- */
  console.log('7. mode=off: trigger row dimmed, zero sampling:');
  {
    await ev(`window.__zprism.thought.set({ mode: 'off' })`);
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev(`window.__zprism.settings.tab('thought')`);
    await ev('window.__zprism.settings.refresh()');
    const dim = (await ev(`document.querySelector('.zp-sc-row[data-row="zp-sc-trigger"]').classList.contains('zp-sc-dim')`)).value;
    ok(dim === true, 'subtitles off dims the zp-sc-trigger row (same dependency as zp-sc-eng)', dim);

    const bufBefore = (await ev('window.__zprism.thought.get().buffered')).value;
    await ev(TICKER_ON);
    await scanTicker(ev, para(60, 64, 'O')); // mode=off: the tick early-returns before sampling
    const g7 = (await ev('window.__zprism.thought.get()')).value;
    await scanTicker(ev, para(60, 69, 'O'));
    const g7b = (await ev('window.__zprism.thought.get()')).value;
    ok(bufBefore > 0 && g7.buffered === 0 && g7b.buffered === 0, 'mode=off: zero sampling (previous buffer retired by the segment restart, ticker text never lands)', { bufBefore, after: g7.buffered, afterMore: g7b.buffered });

    // settings row drives the dual control + persists to LS
    const fired = (await ev(fireSetting('zp-sc-trigger', 'expand'))).value;
    const lsTrig = (await ev(`localStorage.getItem('__zprism-thought-trigger')`)).value;
    const apiTrig = (await ev('window.__zprism.thought.get().trigger')).value;
    ok(fired === 'expand' && lsTrig === 'expand' && apiTrig === 'expand', 'settings dual control switches to expand and lands in LS + API', { fired, lsTrig, apiTrig });
    const firedBack = (await ev(fireSetting('zp-sc-trigger', 'stream'))).value;
    ok(firedBack === 'stream', 'settings dual control switches back to stream', firedBack);

    await ev('window.__zprism.settings.resetPrefs()');
    await ev(`(function(){
      var pg = document.getElementById('fixture-settings-page');
      if (pg) pg.remove();
      ['zprism-settings-card','zprism-settings-style'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.remove();
      });
      window.__zprism.thought.set({ mode: 'bilingual' });
      return 'off-cleanup';
    })()`);
    await ev(TICKER_OFF);
    await ev('window.__zprism.thought.scan()');
  }

  /* ---- 8. hot switch both ways ------------------------------------------ */
  console.log('8. hot switch stream→expand (rewind) and expand→stream (resume):');
  {
    // stream→expand with a queued-but-unposted chunk B: B is dropped from the
    // queue, the consume pointer rewinds, and the expansion re-includes B
    await ev(`window.__zprism.thought.set({ trigger: 'stream' })`);
    await ev(`window.__trigMock.bodies = []; window.__trigMock.translateCalls = 0; window.__trigMock.delayMs = 150;`);
    await ev(TICKER_ON);
    const textA = para(70, 74, 'A2');
    const textB = para(80, 84, 'B2');
    await scanTicker(ev, textA); // chunk A posts (in-flight, delayed)
    await scanTicker(ev, textA + textB); // chunk B queues behind the in-flight A
    const queuedBefore = (await ev('window.__zprism.thought.get().queued')).value;
    await ev(`window.__zprism.thought.set({ trigger: 'expand' })`);
    const g8a = (await ev('window.__zprism.thought.get()')).value;
    ok(queuedBefore >= 1 && g8a.queued === 0 && g8a.trigger === 'expand', 'hot switch stream→expand mid-stream: queued chunk dropped, no new scheduling', { queuedBefore, after: g8a.queued });
    await ev(EXPAND_ON);
    await ev('window.__zprism.thought.scan()');
    await waitFor(async () => {
      const g = (await ev('window.__zprism.thought.get()')).value;
      return !g.busy && g.queued === 0 && g.lines >= 1;
    }, 8000, 40);
    const bodies8 = (await ev('window.__trigMock.bodies')).value;
    const aReqs = bodies8.filter((b) => b.includes('topic A2')).length;
    const bReqs = bodies8.filter((b) => b.includes('topic B2')).length;
    ok(aReqs === 1, 'chunk A (already posted before the switch) is NOT re-posted', { aReqs });
    ok(bReqs === 1, 'rewound chunk B text is re-included by the expansion drain exactly once (no lost span, no double post)', { bReqs });
    await ev(EXPAND_OFF);
    await ev(TICKER_OFF);
    await ev('window.__zprism.thought.scan()');

    // expand→stream: full-text form retired, live flushing resumes
    await ev(TICKER_ON);
    await ev('window.__zprism.thought.scan()');
    await scanTicker(ev, para(90, 94, 'C3'));
    const calls0 = (await ev('window.__trigMock.translateCalls')).value;
    await ev(`window.__zprism.thought.set({ trigger: 'stream' })`);
    const s8 = (await ev(SNAP)).value;
    ok(!s8.subExpandedForm, 'expand→stream retires the full-text form (class removed)', { expandedForm: s8.subExpandedForm });
    await scanTicker(ev, para(90, 99, 'C3'));
    const resumed = await waitFor(async () => (await ev('window.__trigMock.translateCalls')).value > calls0, 4000, 30);
    ok(resumed, 'expand→stream resumes the live flush scheduling (new chunk posted)', { calls0, after: (await ev('window.__trigMock.translateCalls')).value });
    await ev(`window.__trigMock.delayMs = 0`);
    await ev(TICKER_OFF);
    await ev('window.__zprism.thought.scan()');
  }

  /* ---- 9. preference plumbing: import fallback & illegal set ignored ---- */
  console.log('9. whitelist plumbing: illegal import falls back to stream:');
  {
    await ev(`window.__zprism.thought.set({ trigger: 'expand' })`);
    const imp = (await ev(`window.__zprism.settings.importPrefs(JSON.stringify({ '__zprism-thought-trigger': 'bogus' }))`)).value;
    const trig = (await ev('window.__zprism.thought.get().trigger')).value;
    ok(imp.ok === true && trig === 'stream', 'import with an illegal trigger value falls back to stream', { imp, trig });
    const imp2 = (await ev(`window.__zprism.settings.importPrefs(JSON.stringify({ '__zprism-thought-trigger': 'expand' }))`)).value;
    const trig2 = (await ev('window.__zprism.thought.get().trigger')).value;
    ok(imp2.ok === true && trig2 === 'expand', 'import with a legal expand value applies live', { imp2, trig2 });
    const exported = (await ev(`Object.keys(JSON.parse(window.__zprism.settings.exportPrefs()).settings)`)).value;
    ok(exported.includes('__zprism-thought-trigger'), 'trigger key rides the whitelist export', exported.includes('__zprism-thought-trigger'));
    const ignored = (await ev(`window.__zprism.thought.set({ trigger: 'junk' }).trigger`)).value;
    ok(ignored === 'expand', 'illegal set({trigger}) is ignored (API-level normalization)', ignored);
  }

  /* ---- 10. immersive full-text form (dst-only pairs) --------------------- */
  console.log('10. immersive full-text form:');
  {
    await ev(`window.__zprism.thought.set({ mode: 'immersive', trigger: 'expand' })`);
    await ev(TICKER_ON);
    await scanTicker(ev, para(100, 104, 'I'));
    await ev(EXPAND_ON);
    await ev('window.__zprism.thought.scan()');
    const drained = await waitFor(async () => (await ev('window.__zprism.thought.get().lines')).value >= 1, 4000, 30);
    const s10 = (await ev(SNAP)).value;
    ok(drained && s10.subExpandedForm && s10.pairs >= 1 && s10.pdsts === s10.pairs && s10.psrcs === 0, 'immersive full-text form renders dst-only pairs on the same overlay (no src rows)', { pairs: s10.pairs, psrcs: s10.psrcs, pdsts: s10.pdsts, expandedForm: s10.subExpandedForm });
    ok(s10.listText.includes('ZH:'), 'immersive list text carries the translated content', s10.listText.slice(0, 60));

    /* ---- unmount idempotence: overlay removal rebuilds cleanly ---------- */
    await ev(`(function(){
      var sub = document.getElementById('zprism-thought-sub');
      if (sub) sub.remove();
      window.__zprism.thought.scan();
      return 'sub-wiped';
    })()`);
    const rebuilt = (await ev(SNAP)).value;
    ok(rebuilt.subPresent && rebuilt.subExpandedForm && rebuilt.pairs >= 1, 'overlay removal rebuilds the full-text form idempotently (owned overlay re-created)', { present: rebuilt.subPresent, pairs: rebuilt.pairs });

    await ev(`window.__zprism.thought.set({ mode: 'bilingual', trigger: 'stream' })`);
    await ev(EXPAND_OFF);
    await ev(TICKER_OFF);
    await ev('window.__zprism.thought.scan()');
  }

  /* ---- 11. turning mode=off mid-stream stops queue & tail flush -------- */
  console.log('11. turning mode=off mid-stream drops queue, cancels tail flush, header-only token:');
  {
    await ev(`window.__trigMock.delayMs = 350; window.__zprism.thought.set({ mode: 'bilingual', trigger: 'stream' });`);
    await ev(TICKER_ON);
    await scanTicker(ev, para(110, 112, 'Q')); // triggers first in-flight POST (busy=true)
    await scanTicker(ev, para(110, 118, 'Q')); // queues extra chunks while busy
    const preOff = (await ev('({ get: window.__zprism.thought.get(), calls: window.__trigMock.translateCalls })')).value;
    await ev(`window.__zprism.thought.set({ mode: 'off' })`);
    const postOff = (await ev('window.__zprism.thought.get()')).value;
    await ev(TICKER_OFF);
    await ev('window.__zprism.thought.scan()'); // segment-end must NOT enqueue when mode=off
    await sleep(520); // wait past in-flight completion
    const afterSettle = (await ev('({ get: window.__zprism.thought.get(), mock: window.__trigMock, snap: ' + SNAP + ' })')).value;
    ok(preOff.calls >= 1 && postOff.queued === 0, 'mode=off clears pending translation queue immediately', { preOff, postOff });
    ok(
      afterSettle.mock.translateCalls === preOff.calls && !afterSettle.snap.subShown && afterSettle.get.lines === 0,
      'mode=off suppresses queued drains, in-flight late renders, and segment-end tail flush',
      { beforeCalls: preOff.calls, afterCalls: afterSettle.mock.translateCalls, lines: afterSettle.get.lines, shown: afterSettle.snap.subShown },
    );
    ok(
      afterSettle.mock.urlsWithToken === 0 && afterSettle.mock.missingHeader === 0,
      'POST /api/translate sends token via X-ZPrism-Token header only (never ?token= query)',
      { urlsWithToken: afterSettle.mock.urlsWithToken, missingHeader: afterSettle.mock.missingHeader },
    );
    await ev('window.__trigMock.delayMs = 0');
  }

  /* ---- 12. task ownership, service-status obedience, end-to-end cancel ---
   * The service owns the recovery budget (T2); this section proves the page
   * obeys that answer instead of keeping a budget of its own, that every
   * request is attributable enough to be cancelled, and that a retired task
   * stops both outbound work and DOM backfill. */
  console.log('12. task ownership, service status obedience and end-to-end cancel:');
  {
    const RE_T3 = /^[A-Za-z0-9._:-]{1,64}$/;
    const st0 = async () => (await ev('window.__zprism.thought.stats()')).value;
    const get0 = async () => (await ev('window.__zprism.thought.get()')).value;
    const task0 = async () => (await ev('window.__zprism.thought.task()')).value;
    const calls0 = async () => (await ev('window.__trigMock.translateCalls')).value;
    const aborts0 = async () => (await ev('window.__trigMock.aborts')).value;
    const ids0 = async () => (await ev('window.__trigMock.ids')).value;
    const hangs0 = async () => (await ev('window.__trigMock.hangs.length')).value;
    const unhang = () => ev('window.__trigMock.hangs.forEach(function (r) { r(); }); window.__trigMock.hangs = [];');
    const setScript = (arr) => ev('window.__trigMock.script = ' + JSON.stringify(arr) +
      '; window.__trigMock.hangs = []; window.__trigMock.aborts = 0; window.__trigMock.delayMs = 0;');
    const settled = () => waitFor(async () => (await ev('window.__trigMock.script.length')).value === 0, 4000, 25);
    /* A clean segment: mode off tears the queue down, the scan over a mounted
     * but empty row ends it, so the next text starts a new task with a cleared
     * buffer, chunk counter and service mirror. */
    const newSegment = async () => {
      await ev(`window.__zprism.thought.set({ mode: 'off' })`);
      await ev(TICKER_OFF);
      await ev('window.__zprism.thought.scan()');
      await ev(TICKER_ON);
      await ev('window.__zprism.thought.scan()');
      await ev(`window.__zprism.thought.set({ mode: 'bilingual' })`);
      await setScript([]);
    };
    await ev(TICKER_ON);

    // 12a — attributable + signal-bearing, and a service wait obeyed as a wait
    await newSegment();
    const nextAt = Date.now() + 1200;
    await setScript([{ status: 202, body: { ok: false, status: 'waiting', cycleId: 'cyc-t3-1', attempt: 1, roundsLeft: 3, waitMs: 1200, nextAllowedAt: nextAt, errorClass: 'server' } }]);
    const sA0 = await st0();
    await scanTicker(ev, para(400, 404, 'W'));
    await settled();
    await sleep(200);
    const idsA = await ids0();
    const i1 = idsA[idsA.length - 1] || {};
    ok(i1.op === 'submit' && ['ownerId', 'generation', 'sessionId', 'taskId', 'chunkId', 'requestId']
      .every((k) => RE_T3.test(String(i1[k] || ''))),
      'a submit carries gateway-legal owner/generation/session/task/chunk/request ids', i1);
    ok((await ev('window.__trigMock.sigSeen[window.__trigMock.sigSeen.length - 1]')).value === true,
      'the translate request is posted with an AbortSignal, so cancel can reach upstream', 'signal missing');
    const sA1 = await st0();
    const gA = await get0();
    const snapA = (await ev(SNAP)).value;
    ok(sA1.fails === sA0.fails && sA1.waited >= sA0.waited + 1 && gA.svc === 'waiting' && gA.queued === 1,
      'a service wait is obeyed as a wait: no payload failure tally, the chunk stays queued',
      { fails: sA1.fails - sA0.fails, waited: sA1.waited - sA0.waited, svc: gA.svc, queued: gA.queued });
    ok(/waiting on the upstream/.test(snapA.listText) && !/stopped/.test(snapA.listText) && snapA.retryEntry === null,
      'the overlay words a wait as a wait (in the active pack), never as a dead channel or a retry offer',
      snapA.listText.slice(-46));
    const cA = await calls0();
    await sleep(400);
    ok((await calls0()) === cA, 'a parked wait holds no slot and never polls upstream on its own', { at: cA, mid: await calls0() });
    const woke = await waitFor(async () => (await calls0()) === cA + 1, 4000, 50);
    const idsA2 = await ids0();
    const i2 = idsA2[idsA2.length - 1] || {};
    ok(woke && i2.chunkId === i1.chunkId && i2.taskId === i1.taskId && i2.requestId !== i1.requestId,
      'the queue wakes once at the service deadline and re-posts the SAME chunk as a new attempt',
      { woke, chunk: [i1.chunkId, i2.chunkId], task: [i1.taskId, i2.taskId], req: [i1.requestId, i2.requestId] });
    const gB = await get0();
    ok(gB.svc === 'ready' && gB.queued === 0 && gB.lines >= 1, 'a success clears the mirrored service state and renders the pair', { svc: gB.svc, queued: gB.queued, lines: gB.lines });

    // 12b — an exhausted budget stops THIS page; only the user continues it
    await newSegment();
    await setScript([{ status: 503, body: { ok: false, status: 'exhausted', cycleId: 'cyc-t3-2', attempt: 4, roundsLeft: 0, errorClass: 'server' } }]);
    await scanTicker(ev, para(500, 504, 'X'));
    await settled();
    await sleep(150);
    const gX = await get0();
    const snapX = (await ev(SNAP)).value;
    const tX = await task0();
    const iX = (await ids0()).slice(-1)[0] || {};
    const cX = await calls0();
    ok(gX.svc === 'exhausted' && gX.cycleId === 'cyc-t3-2' && gX.queued === 1,
      'exhausted is mirrored from the service with its cycle id, and the chunk is kept',
      { svc: gX.svc, cycleId: gX.cycleId, queued: gX.queued });
    ok(/channel stopped/.test(snapX.listText) && !!snapX.retryEntry && snapX.retryEntry.tag === 'BUTTON',
      'a stopped budget points at the action the user actually has, as a real control', {
        text: snapX.listText.slice(-46), entry: snapX.retryEntry,
      });
    ok(tX.canRetry === true && tX.service.roundsLeft === 0, 'the task reports exactly one legal recovery action', { canRetry: tX.canRetry, roundsLeft: tX.service.roundsLeft });
    /* Fresh reasoning text is the real pressure on a closed budget: a chunk
     * must pile up in the queue instead of spending another round upstream. */
    await scanTicker(ev, para(504, 509, 'X'));
    await sleep(250);
    ok((await calls0()) === cX && (await get0()).queued === 2,
      'a stopped budget is not re-asked even by newly sampled text; the chunk waits for the user',
      { at: cX, now: await calls0(), queued: (await get0()).queued });

    // 12c — the retry answers THAT cycle and translates THAT chunk
    await setScript([{ status: 200, body: { ok: true, status: 'result', skipped: false, translated: 'ZH-retry-answered' } }]);
    const nBefore = (await ev('window.__trigMock.ids.length')).value;
    await ev('window.__t3retry = null; window.__zprism.thought.retryTask().then(function (j) { window.__t3retry = j; });');
    const retried = await waitFor(async () => (await ev('!!window.__t3retry')).value === true, 3000, 30);
    const rIds = ((await ids0()).slice(nBefore)[0]) || {};    const rBody = String(rIds.text || '');
    ok(retried && rIds.op === 'retry' && rIds.expectedCycleId === 'cyc-t3-2' && RE_T3.test(String(rIds.actionId || '')) &&
      rIds.taskId === tX.taskId && rIds.chunkId === iX.chunkId,
      'the retry names the cycle it answers, carries a legal action id, and stays on the same task', { ids: rIds, taskId: tX.taskId });
    ok(rBody.indexOf('Sentence 500 of the reasoning') === 0 && !/probe|SENTINEL|test string/i.test(rBody),
      'the retry sends the queued reasoning text upstream, never a test string', rBody.slice(0, 46));
    const resumedC = await waitFor(async () => {
      const g = await get0();
      return g.svc === 'ready' && g.queued === 0;
    }, 5000, 50);
    const gC = await get0();
    const snapC = (await ev(SNAP)).value;
    ok(resumedC && gC.svc === 'ready' && gC.queued === 0 && snapC.listText.indexOf('ZH-retry-answered') >= 0,
      'a granted retry resumes the queue and finally renders the text the user waited for', { svc: gC.svc, queued: gC.queued, text: snapC.listText.slice(0, 40) });

    // 12d — cancel owns its own socket: no late DOM write, no extra outbound
    await newSegment();
    await setScript([{ hang: true, status: 200, body: { ok: true, status: 'result', skipped: false, translated: 'ZH-late-after-cancel' } }]);
    await scanTicker(ev, para(600, 604, 'C'));
    const hung = await waitFor(async () => (await hangs0()) === 1, 3000, 25);
    await sleep(60);
    const pairsD = (await st0()).lines.length;
    const cD = await calls0();
    await ev(`window.__zprism.thought.set({ mode: 'off' })`);
    await sleep(120);
    ok(hung && (await aborts0()) === 1, 'turning subtitles off aborts the in-flight round instead of dropping the promise', { hung, aborts: await aborts0() });
    await unhang();
    await sleep(250);
    ok((await calls0()) === cD && (await st0()).lines.length === pairsD,
      'a cancelled round produces neither a second outbound nor a late subtitle write', { at: cD, now: await calls0() });

    // 12e — a session switch retires the task; the old stream cannot write into it
    await newSegment();
    await setScript([{ hang: true, status: 200, body: { ok: true, status: 'result', skipped: false, translated: 'ZH-old-session' } }]);
    await scanTicker(ev, para(700, 704, 'S'));
    await waitFor(async () => (await hangs0()) === 1, 3000, 25);
    await sleep(60);
    const tE0 = await task0();
    await ev(`(function(){
      var t = document.querySelector('#fixture-thought-row [data-reasoning-streaming-text]');
      if (t) t.textContent = '';   // a real session switch swaps the transcript out too
      var el = document.querySelector('[data-session-id]');
      el.setAttribute('data-session-id', 'sess_t3next01');
      return el.getAttribute('data-session-id');
    })()`);
    const switched = await waitFor(async () => (await ev('window.__zprism.thought.task().sessionId')).value === 'sess_t3next01', 4000, 40);
    const tE1 = await task0();
    ok(switched && tE1.taskId !== tE0.taskId && tE1.inflight === null && tE1.queued === 0 && tE1.service.state === 'ready',
      'the session flip retires the task: new ids, no in-flight owner, queue and service mirror cleared',
      { was: tE0.taskId, next: tE1.taskId, inflight: tE1.inflight, queued: tE1.queued, svc: tE1.service.state });
    ok((await aborts0()) >= 1, 'retiring a session tears its socket down instead of leaving it orphaned', await aborts0());
    await unhang();
    await sleep(250);
    const snapE = (await ev(SNAP)).value;
    const tE2 = await task0();
    ok(tE2.pairs === 0 && snapE.listText.indexOf('ZH-old-session') === -1,
      'the retired session’s late answer never backfills the new session’s transcript', { pairs: tE2.pairs, text: snapE.listText.slice(-60) });

    // 12f — more than the live window: the owned task keeps every pair, discloses no gap
    await newSegment();
    await ev(`window.__zprism.thought.set({ trigger: 'expand' })`);
    await ev(EXPAND_ON);
    const bodiesF0 = (await ev('window.__trigMock.bodies.length')).value;
    await scanTicker(ev, para(800, 862, 'M'));
    const fanned = await waitFor(async () => {
      const t = await task0();
      return t.queued === 0 && !(await get0()).busy && t.pairs > 8;
    }, 15_000, 60);
    const tF = await task0();
    const snapF = (await ev(SNAP)).value;
    const gF = await get0();
    const postsF = (await ev('window.__trigMock.bodies.length')).value - bodiesF0;
    ok(fanned && tF.pairs === postsF && snapF.pairs === tF.pairs,
      'an expand task keeps one row per posted chunk well past the 8-line live cap', { pairs: tF.pairs, rows: snapF.pairs, posts: postsF });
    ok(gF.lines <= 8 && tF.pairs > gF.lines, 'the rolling 8-line overlay cap never leaks into the owned task list', { lines: gF.lines, pairs: tF.pairs });
    ok(snapF.gaps === 0 && gF.headDropped === 0, 'a task that lost nothing discloses no gap row (the note is not decoration)', { gaps: snapF.gaps, headDropped: gF.headDropped });
    await ev(EXPAND_OFF);
    await ev(`window.__zprism.thought.set({ trigger: 'stream' })`);

    // 12h — the engine IS the channel: a switch reclaims its round, not the text
    await newSegment();
    await setScript([{ status: 503, body: { ok: false, status: 'exhausted', cycleId: 'cyc-mt-budget', attempt: 4, roundsLeft: 0, errorClass: 'server' } }]);
    await scanTicker(ev, para(1000, 1004, 'E'));
    await settled();
    await sleep(150);
    const tH0 = await task0();
    ok(tH0.service.state === 'exhausted' && tH0.service.cycleId === 'cyc-mt-budget' && tH0.queued === 1,
      'the closed budget belongs to the MT channel, and its chunk waits on it', { svc: tH0.service.state, cycleId: tH0.service.cycleId, queued: tH0.queued });
    await ev(`window.__zprism.thought.set({ engine: 'glm' })`);
    const glmOut = await waitFor(async () => {
      const ids = await ids0();
      const last = ids[ids.length - 1] || {};
      return last.engine === 'glm';
    }, 4000, 40);
    const gH = await get0();
    const idsH = ((await ids0()).slice(-1)[0]) || {};
    const snapH = (await ev(SNAP)).value;
    ok(glmOut && gH.svc === 'ready' && idsH.engine === 'glm' && idsH.taskId === tH0.taskId && idsH.chunkId,
      'switching engines does not let the previous channel’s closed budget silence the new one', { svc: gH.svc, ids: idsH });
    ok(snapH.listText.indexOf('ZH:Sentence 1000') >= 0,
      'the text queued under the old engine is still translated under the new one (a switch loses no content)', snapH.listText.slice(0, 44));

    await newSegment();
    await setScript([{ hang: true, status: 200, body: { ok: true, status: 'result', skipped: false, translated: 'ZH-old-engine' } }]);
    await scanTicker(ev, para(1100, 1104, 'H'));
    await waitFor(async () => (await hangs0()) === 1, 3000, 25);
    await sleep(60);
    await ev(`window.__zprism.thought.set({ engine: 'mt' })`);
    ok((await aborts0()) === 1, 'an engine switch tears down the in-flight round of the engine being left', await aborts0());
    await unhang();
    await sleep(250);
    const snapH2 = (await ev(SNAP)).value;
    ok(snapH2.listText.indexOf('ZH-old-engine') === -1 && snapH2.listText.indexOf('ZH:Sentence 1100') >= 0,
      'the abandoned engine answer never lands on the overlay and the chunk is re-asked', snapH2.listText.slice(0, 44));

    // 12i — an idle page stays silent; a round that was live announces its retirement
    await newSegment();
    await ev(`window.__zprism.thought.set({ mode: 'off' })`);
    await sleep(120);
    const cI0 = await calls0();
    await ev(`(function(){ document.querySelector('[data-session-id]').setAttribute('data-session-id', 'sess_t3idle02'); return 'ok'; })()`);
    await waitFor(async () => (await task0()).sessionId === 'sess_t3idle02', 4000, 40);
    ok((await calls0()) === cI0,
      'subtitles off with nothing in flight means a session switch sends ZERO requests (opt-in stays silent)', { at: cI0, now: await calls0() });
    await ev(`window.__zprism.thought.set({ mode: 'bilingual' })`);
    await newSegment();
    await setScript([{ hang: true, status: 200, body: { ok: true, status: 'result', skipped: false, translated: 'ZH-live-round' } }]);
    await scanTicker(ev, para(1200, 1204, 'I'));
    await waitFor(async () => (await hangs0()) === 1, 3000, 25);
    const cI1 = (await ids0()).length;
    await ev(`(function(){
      var t = document.querySelector('#fixture-thought-row [data-reasoning-streaming-text]');
      if (t) t.textContent = '';
      document.querySelector('[data-session-id]').setAttribute('data-session-id', 'sess_t3live03');
      return 'ok';
    })()`);
    await waitFor(async () => (await task0()).sessionId === 'sess_t3live03', 4000, 40);
    const opsI = (await ids0()).slice(cI1).map((x) => x && x.op);
    ok(opsI.indexOf('cancel') >= 0,
      'a retired round that was actually live asks the gateway to stop it, so the slot is freed not leaked', opsI);
    await unhang();
    await sleep(200);

    // 12j — a late MANUAL retry answer belongs to the retired session (S2):
    // the retry round carries its own abortable ctrl, the session switch tears
    // it down, and even an answer that slips through must not write the
    // rebuilt session's queue or transcript.
    await newSegment();
    await setScript([{ status: 503, body: { ok: false, status: 'exhausted', cycleId: 'cyc-t3-j', attempt: 4, roundsLeft: 0, errorClass: 'server' } }]);
    await scanTicker(ev, para(1300, 1304, 'J'));
    await settled();
    await sleep(150);
    const gJ0 = await get0();
    ok(gJ0.svc === 'exhausted' && gJ0.queued === 1 && (await task0()).canRetry === true,
      '12j setup: a closed budget with one queued chunk offers the retry action', gJ0);
    await setScript([{ hang: true, status: 200, body: { ok: true, status: 'result', skipped: false, translated: 'ZH-late-retry' } }]);
    await ev('window.__zprism.thought.retryTask();');
    const hungJ = await waitFor(async () => (await hangs0()) === 1, 3000, 25);
    const jIds = ((await ids0()).slice(-1)[0]) || {};
    ok(hungJ && jIds.op === 'retry' && jIds.expectedCycleId === 'cyc-t3-j',
      'the recovery round is on the wire and answers its own cycle', { hung: hungJ, ids: jIds });
    const tJ0 = await task0();
    await ev(`(function(){
      var t = document.querySelector('#fixture-thought-row [data-reasoning-streaming-text]');
      if (t) t.textContent = '';
      document.querySelector('[data-session-id]').setAttribute('data-session-id', 'sess_t3jnext');
      return 'ok';
    })()`);
    /* wait for the RETIRE itself (the attr observer bumps the task id), not
     * just the attribute: the teardown must have happened before anything
     * below resolves the parked round */
    const retiredJ = await waitFor(async () => (await task0()).taskId !== tJ0.taskId, 4000, 40);
    ok(retiredJ && (await aborts0()) === 1,
      'the session switch tears the hanging retry round down too, not just submits', { retired: retiredJ, aborts: await aborts0() });
    /* set the new chunk's script WITHOUT resetting hangs: the parked retry's
     * reply must stay reachable for the late-answer probe below */
    await ev('window.__trigMock.script = [' + JSON.stringify({ hang: true, status: 200, body: { ok: true, status: 'result', skipped: false, translated: 'ZH-j-new-chunk' } }) + '];');
    await scanTicker(ev, para(1310, 1314, 'J2'));
    await waitFor(async () => (await hangs0()) === 2, 3000, 25);
    await sleep(60);
    const gJq = await get0();
    ok(gJq.busy === true && gJq.queued === 0,
      'the new session’s chunk is in flight before the old answer lands', { busy: gJq.busy, queued: gJq.queued });
    await ev('window.__trigMock.hangs.shift()();');   // resolve ONLY the old retry
    await sleep(300);
    const gJ1 = await get0();
    const snapJ = (await ev(SNAP)).value;
    ok(gJ1.busy === true && gJ1.queued === 0 && snapJ.pairs === 0 && snapJ.listText.indexOf('ZH-late-retry') === -1,
      'the retired session’s late retry answer consumes no new queue head and writes no transcript row',
      { busy: gJ1.busy, queued: gJ1.queued, pairs: snapJ.pairs, text: snapJ.listText.slice(-60) });
    await unhang();   // the new session's own round settles normally
    await sleep(250);
    const snapJ2 = (await ev(SNAP)).value;
    ok(snapJ2.listText.indexOf('ZH-j-new-chunk') >= 0,
      'the new session’s transcript still renders normally after the aborted retry', snapJ2.listText.slice(0, 44));

    // 12k — GLM is a paid channel with no service budget (DECISIONS): the
    // transport-failure beat must stop at TH_FAIL_GIVEUP instead of looping
    // forever; a new segment or an engine switch clears the give-up (S4).
    await newSegment();
    await ev(`window.__zprism.thought.set({ engine: 'glm' })`);
    await setScript([
      { status: 503, body: { ok: false, status: 'error', error: 'upstream exploded', errorClass: 'server' } },
      { status: 503, body: { ok: false, status: 'error', error: 'upstream exploded', errorClass: 'server' } },
      { status: 503, body: { ok: false, status: 'error', error: 'upstream exploded', errorClass: 'server' } },
      { status: 503, body: { ok: false, status: 'error', error: 'upstream exploded', errorClass: 'server' } },
    ]);
    /* baseline BEFORE the scan: the growth tick's POST fires synchronously
     * inside the scan roundtrip, so a later baseline would swallow attempt 1 */
    const cK0 = await calls0();
    await scanTicker(ev, para(1400, 1404, 'K'));
    const k4 = await waitFor(async () => (await calls0()) === cK0 + 4, 12_000, 50);
    ok(k4, 'the transport-failure beat re-posts the same chunk on its fixed 2s cadence', { calls: (await calls0()) - cK0 });
    await sleep(2600);   // longer than one cadence step: a 5th attempt would land here
    const gK = await get0();
    const snapK = (await ev(SNAP)).value;
    ok((await calls0()) === cK0 + 4 && gK.queued === 0 && gK.gaps >= 1,
      'after the cap the GLM channel gives up: no 5th round, queue emptied, gap disclosed',
      { calls: (await calls0()) - cK0, queued: gK.queued, gaps: gK.gaps });
    ok(gK.svc === 'unreachable' && snapK.retryEntry === null && snapK.listText.indexOf('subtitle channel unavailable') >= 0,
      'the give-up is worded as a lost channel, never as a stopped-budget retry offer',
      { svc: gK.svc, entry: snapK.retryEntry, text: snapK.listText.slice(0, 60) });
    /* fresh text must ALSO refuse to spend a GLM round while given up — the
     * para shares sentence 1404 with the buffer so the suffix-diff appends it */
    await scanTicker(ev, para(1404, 1409, 'K'));
    await sleep(250);
    ok((await calls0()) === cK0 + 4 && (await get0()).queued === 1,
      'freshly sampled text piles up too: a given-up engine takes no new rounds', { calls: (await calls0()) - cK0, queued: (await get0()).queued });
    /* the free MT channel has a service budget instead — an engine switch
     * clears the give-up and the pile-up drains through it (MT is never capped) */
    await ev(`window.__zprism.thought.set({ engine: 'mt' })`);
    const kResumed = await waitFor(async () => (await calls0()) === cK0 + 5, 4000, 40);
    const gK2 = await get0();
    ok(kResumed && gK2.queued === 0,
      'an engine switch clears the give-up: the pile-up drains through the new channel', { resumed: kResumed, queued: gK2.queued });
    await newSegment();   // leave a clean MT state for the next section

    // 12l — on expansion the host's full-text container is the preferred
    // source (吸收计划 §4.6): containment-checked adoption, cap disclosed
    // through the head-drop counter, unrelated text rejected (R6).
    const EXPAND_TEXT = (t) => `(function(){
      var old = document.getElementById('fixture-expand-body');
      if (old) old.remove();
      var el = document.createElement('div');
      el.id = 'fixture-expand-body';
      el.setAttribute('data-testid', 'chat-reasoning-content');
      el.style.cssText = 'position:fixed;left:12px;top:60px;width:400px;height:80px;';
      el.textContent = ${JSON.stringify(t)};
      document.body.appendChild(el);
      return 'expand-on';
    })()`;
    await ev(`window.__zprism.thought.set({ trigger: 'expand' })`);

    // 12l-a — the container strictly contains the sampled buffer: adopt it all
    await newSegment();
    const bufL1 = para(1500, 1504, 'L1');
    await scanTicker(ev, bufL1);
    const extraL = para(1600, 1603, 'L2');
    await ev(EXPAND_TEXT(bufL1 + extraL));
    await ev('window.__zprism.thought.flushExpand()');
    await waitFor(async () => { const g = await get0(); return g.queued === 0 && !g.busy; }, 8000, 40);
    const gL1 = await get0();
    const bodiesL1 = (await ev('window.__trigMock.bodies.join("\\u0001")')).value;
    ok(gL1.buffered === (bufL1 + extraL).length && gL1.headDropped === 0,
      'adoption replaces the sampled tail with the container’s full text, nothing dropped', { buffered: gL1.buffered, want: (bufL1 + extraL).length, dropped: gL1.headDropped });
    ok(bodiesL1.indexOf('Sentence 1500') >= 0 && bodiesL1.indexOf('Sentence 1600') >= 0,
      'the drain covers the sampled part AND the adopted continuation (one pass, no re-post)', { posts: bodiesL1.length, sample: bodiesL1.indexOf('Sentence 1500') >= 0, adopt: bodiesL1.indexOf('Sentence 1600') >= 0 });

    // 12l-b — a container larger than the adopt cap: the head is dropped and
    // the drop is DISCLOSED through the gap note, the sampled tail survives
    /* the container must be OFF while sampling: a leftover container would let
     * the tick's auto-trigger race ahead of flushExpand with the stale text */
    await ev(EXPAND_OFF);
    await newSegment();
    const bufL2 = para(1700, 1701, 'L3');
    await scanTicker(ev, bufL2);
    const bigHead = 'x'.repeat(140000);
    await ev(EXPAND_TEXT(bigHead + bufL2));
    await ev('window.__zprism.thought.flushExpand()');
    await waitFor(async () => { const g = await get0(); return g.queued === 0 && !g.busy; }, 8000, 40);
    const gL2 = await get0();
    const snapL2 = (await ev(SNAP)).value;
    const bodiesL2 = (await ev('window.__trigMock.bodies.join("\\u0001")')).value;
    ok(gL2.headDropped === 140000 + bufL2.length - 131072 && gL2.buffered === 131072,
      'the adopted text is capped at 2×TH_EXPAND_BUF_MAX and the excess lands in the head-drop counter',
      { dropped: gL2.headDropped, want: 140000 + bufL2.length - 131072, buffered: gL2.buffered });
    ok(bodiesL2.indexOf('Sentence 1700') >= 0 && !/[x]{5}/.test(bodiesL2),
      'the sampled tail survives the cap and is translated; the dropped head never posts', { tail: bodiesL2.indexOf('Sentence 1700') >= 0, headLeaked: /[x]{5}/.test(bodiesL2) });
    ok(snapL2.gaps >= 1 && /超出窗口/.test(snapL2.gapText),
      'a capped adoption renders its disclosure row (the note is not decoration)', { gaps: snapL2.gaps, gapText: snapL2.gapText.slice(0, 40) });

    // 12l-c — a container that does NOT contain the buffer is rejected: the
    // sampled tail drains as the fallback and the unrelated text never posts
    await ev(EXPAND_OFF);
    await newSegment();
    const bufL3 = para(1800, 1801, 'L4');
    await scanTicker(ev, bufL3);
    const unrelatedL = para(1900, 1910, 'L5');   // strictly longer than the buffer
    await ev(EXPAND_TEXT(unrelatedL));
    await ev('window.__zprism.thought.flushExpand()');
    await waitFor(async () => { const g = await get0(); return g.queued === 0 && !g.busy; }, 8000, 40);
    const gL3 = await get0();
    const bodiesL3 = (await ev('window.__trigMock.bodies.join("\\u0001")')).value;
    ok(bodiesL3.indexOf('Sentence 1800') >= 0 && bodiesL3.indexOf('Sentence 1900') === -1,
      'an unrelated container is rejected: the sampled tail drains, the foreign text never posts', { tail: bodiesL3.indexOf('Sentence 1800') >= 0, foreignLeaked: bodiesL3.indexOf('Sentence 1900') >= 0 });
    ok(gL3.buffered === bufL3.length && gL3.headDropped === 0,
      'rejection leaves the buffer as sampled (no fabricated text, nothing dropped)', { buffered: gL3.buffered, want: bufL3.length, dropped: gL3.headDropped });
    await ev(EXPAND_OFF);
    await ev(`window.__zprism.thought.set({ trigger: 'stream' })`);

    // 12g — a new generation: zero further outbound, socket torn down, no DOM write
    await newSegment();
    await setScript([{ hang: true, status: 200, body: { ok: true, status: 'result', skipped: false, translated: 'ZH-old-generation' } }]);
    await scanTicker(ev, para(900, 904, 'G'));
    await waitFor(async () => (await hangs0()) === 1, 3000, 25);
    await sleep(60);
    const cG = await calls0();
    const lG = (await st0()).lines.length;
    await ev('window.__zpGen = (window.__zpGen || 0) + 1;');
    await ev('window.__zprism.thought.scan(); window.__zprism.thought.scan();');
    await sleep(200);
    ok((await calls0()) === cG, 'a superseded generation sends nothing further upstream', { at: cG, now: await calls0() });
    await ev('window.__zpCleanup();');
    await sleep(120);
    ok((await aborts0()) >= 1, 'the generation disposer aborts the in-flight round instead of orphaning it', await aborts0());
    await unhang();
    await sleep(250);
    ok((await st0()).lines.length === lG, 'a late answer from a retired generation cannot write the subtitle DOM', { was: lG, now: (await st0()).lines.length });
    await ev('window.__zpGen = (window.__zpGen || 1) - 1;');

  }

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  try { rmRf(profile); } catch {}
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
