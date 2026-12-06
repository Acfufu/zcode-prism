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
    listText: sub ? (sub.querySelector('.zp-th-zh') || {}).textContent || '' : ''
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
  await waitFor(async () => (await ev(`Boolean(window.__zprism && window.__zprism.thought && window.__zprism.thought.flushExpand)`)).value === true, 5_000, 50);

  // clean LS + install the translate mock (per-call delay controllable)
  await ev(`(function(base, tok){
    ['__zprism-lang','__zprism-thought-mode','__zprism-thought-engine','__zprism-thought-trigger',
     '__zprism-thought-cache','__zprism-omni-meta','__zprism-settings-tab'].forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) {}
    });
    window.__zprism.setLang('en');
    window.__zprism.omni.setMeta({ baseUrl: base, token: tok });
    window.__trigMock = { translateCalls: 0, bodies: [], delayMs: 0, urlsWithToken: 0, missingHeader: 0 };
    window.__origFetch = window.fetch;
    window.fetch = function (url, opts) {
      var u = String(url || '');
      if (u.indexOf('/api/translate') >= 0) {
        var m = window.__trigMock;
        m.translateCalls++;
        if (u.indexOf('token=') >= 0) m.urlsWithToken++;
        var h = (opts && opts.headers) || {};
        if ((h['X-ZPrism-Token'] || h['x-zprism-token'] || '') !== tok) m.missingHeader++;
        try { m.bodies.push(JSON.parse((opts && opts.body) || '{}').text || ''); } catch (e) { m.bodies.push('PARSE-ERR'); }
        var body = {};
        try { body = JSON.parse((opts && opts.body) || '{}'); } catch (e) {}
        return new Promise(function (resolve) {
          setTimeout(function () {
            resolve({
              ok: true, status: 200,
              json: function () { return Promise.resolve({ ok: true, skipped: false, translated: 'ZH:' + String(body.text || '').slice(0, 48) }); }
            });
          }, m.delayMs);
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

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  try { rmRf(profile); } catch {}
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
