#!/usr/bin/env node
// thought-gateway-test.mjs — offline suite for the v0.6/v0.14.0 thought-subtitle
// translation surface (no app, no network): pure helpers (4-pass markdown
// masking & audit, prose-only CJK/JA/KO skip, gtx/edge parsers, safe chunker,
// cache keys) + dual free MT sticky fallback (GTX POST → Edge) + GLM
// contextPrev + POST /api/translate HTTP contract + static wiring smoke.
// Usage: node tools/thought-gateway-test.mjs
import { OmniGateway } from '../omni.mjs';
import {
  cjkRatio, isMostlyCjk, shouldSkipTranslation,
  maskTechnicalMarkdown, unmaskTechnicalMarkdown,
  parseGtxResponse, parseEdgeResponse, sentenceCut, splitSafeChunks,
  cacheKey, translateText, cacheClear, cacheStats,
  resetTranslateSticky, getTranslateSticky,
  MAX_TEXT_CHARS, MAX_INFLIGHT,
  MT_ROUND_MS, MT_CYCLE_MS, MT_MAX_ROUNDS, MT_BACKOFF_MS,
  setTranslateClock, resetMtRecovery, mtAdmit, mtRunRound, mtRetry, mtRelease, mtRecoveryState,
} from '../translate.mjs';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

let pass = 0;
let fail = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''}`); }
}

/* ---- pure helpers --------------------------------------------------------- */
{
  console.log('pure helpers:');
  ok(Math.abs(cjkRatio('hello world') - 0) < 1e-9, 'cjkRatio english ≈ 0');
  ok(cjkRatio('你好世界') === 1, 'cjkRatio chinese = 1');
  ok(cjkRatio('') === 0, 'cjkRatio empty = 0');
  const mixed = cjkRatio('The parser walks the token stream 解析器');
  ok(mixed > 0.05 && mixed < 0.3, 'cjkRatio mixed lands between', mixed);
  ok(isMostlyCjk('完全中文的思考过程,不需要翻译。') === true, 'isMostlyCjk zh → true');
  ok(isMostlyCjk('Analyzing the repository structure and imports.') === false, 'isMostlyCjk en → false');
  ok(isMostlyCjk('') === false, 'isMostlyCjk empty → false');
  ok(isMostlyCjk('mixed 思考 with mostly english text about build pipelines') === false, 'isMostlyCjk mostly-en → false');

  // Prose-only skip gate (v0.14.0): code-dense Chinese skips, JA/KO do not
  ok(shouldSkipTranslation('检查 `app/translate.mjs` 和 `boot.js` 的 HTTP API 接口', 'zh-CN') === true,
    'shouldSkipTranslation skips code-dense Chinese');
  ok(shouldSkipTranslation('関数を実装してテストを確認する', 'zh-CN') === false,
    'shouldSkipTranslation does NOT skip Japanese (kana + kanji)');
  ok(shouldSkipTranslation('これはテストです。日本語の思考プロセス。', 'zh-CN') === false,
    'shouldSkipTranslation does NOT skip Japanese kana prose');
  ok(shouldSkipTranslation('이 함수를 구현하고 테스트를 확인합니다', 'zh-CN') === false,
    'shouldSkipTranslation does NOT skip Korean hangul');
  ok(shouldSkipTranslation('韓國語 테스트 확인', 'zh-CN') === false,
    'shouldSkipTranslation does NOT skip Korean mixed Hanja/Hangul');
  ok(shouldSkipTranslation('完全中文的思考过程', 'en') === false,
    'shouldSkipTranslation does NOT skip Chinese when target is non-zh');

  // 4-pass technical markdown masking & collision-free placeholder audit
  const techSample = [
    'Keep literal {{0}} intact.',
    '```js\r\nconst p = "https://keep.me";\r\n```\r\n---',
    'Inspect `inline_fn(x)` and ``a ` b`` at (https://en.wikipedia.org/wiki/C_(programming_language)).',
    'Check /Users/demo/Projects/zcode-prism/app/translate.mjs, ./app/data.mjs, and boot.js for read/write.',
  ].join('\n');
  const m1 = maskTechnicalMarkdown(techSample);
  ok(!m1.tokens.some((t) => t.id === 0), 'pre-scans existing {{0}} and avoids placeholder collision', m1.tokens.map((t) => t.id));
  ok(m1.text.includes('Keep literal {{0}} intact.'), 'preserves original literal {{0}} untouched');
  ok(!m1.text.includes('https://en.wikipedia.org'), 'masks URL in pass 3');
  ok(m1.text.includes('(https://en.wikipedia.org') === false && m1.text.includes(').'), 'strips trailing punct and outer unmatched paren on URL', m1.text);
  ok(m1.text.includes('read/write'), 'does not mask normal English slash-pair read/write', m1.text);
  ok(!m1.text.includes('/Users/demo/Projects') && !m1.text.includes('./app/data.mjs') && !m1.text.includes('boot.js'),
    'masks POSIX absolute, relative, and project filenames', m1.text);
  ok(m1.tokens.some((t) => t.raw.includes('\r\nconst p = "https://keep.me";\r\n')),
    'fenced code block preserves internal CRLF verbatim', m1.tokens);
  const restoredExact = unmaskTechnicalMarkdown(m1.text, m1.tokens);
  ok(restoredExact.ok && restoredExact.missing.length === 0 && restoredExact.text === techSample,
    'unmaskTechnicalMarkdown exact roundtrip restores byte-for-byte', { ok: restoredExact.ok, missing: restoredExact.missing });

  // Tolerant unmasking: spaces + fullwidth braces + fullwidth digits
  const mDrift = maskTechnicalMarkdown('Read `foo.js` then `bar.js`.');
  const drifted = mDrift.text.replace('{{0}}', '{ { 0 } }').replace('{{1}}', '｛｛１｝｝');
  const unDrift = unmaskTechnicalMarkdown(drifted, mDrift.tokens);
  ok(unDrift.ok && unDrift.text === 'Read `foo.js` then `bar.js`.',
    'unmaskTechnicalMarkdown restores { { 0 } } and fullwidth ｛｛１｝｝', unDrift);
  const dropped = unmaskTechnicalMarkdown('Read { { 0 } } only.', mDrift.tokens);
  ok(!dropped.ok && dropped.missing.length === 1 && dropped.missing[0] === 1,
    'unmaskTechnicalMarkdown reports missing placeholder IDs', dropped);

  const gtxBody = JSON.stringify([[
    ['解析器', 'The parser', null, null, 10],
    ['遍历', 'walks', null, null, 5],
    ['令牌流。', 'the token stream.', null, null, 17],
  ], null, 'en']);
  ok(parseGtxResponse(gtxBody) === '解析器遍历令牌流。', 'parseGtxResponse joins first column');
  ok(parseGtxResponse('not json') === null, 'parseGtxResponse garbage → null');
  ok(parseGtxResponse('[]') === null, 'parseGtxResponse empty → null');
  ok(parseGtxResponse('[[]]') === null, 'parseGtxResponse no segments → null');

  const edgeBody = JSON.stringify([
    { detectedLanguage: { language: 'en', score: 1 }, translations: [{ text: 'Edge 译文', to: 'zh-Hans' }] },
  ]);
  ok(parseEdgeResponse(edgeBody) === 'Edge 译文', 'parseEdgeResponse extracts translations[0].text');
  ok(parseEdgeResponse('bad') === null && parseEdgeResponse('[]') === null, 'parseEdgeResponse invalid → null');

  const s = 'First thought. Second one! Third asks? A very long tail without terminators keeps buffering';
  ok(sentenceCut(s) === 38, 'sentenceCut lands after last terminator', sentenceCut(s));
  ok(sentenceCut(s, 600, true) === s.length, 'sentenceCut force consumes all');
  ok(sentenceCut('no terminator here') === 0, 'sentenceCut none → 0');
  ok(sentenceCut('x'.repeat(50) + '.' + 'y'.repeat(600) + '.', 100) === 51, 'sentenceCut respects maxChars', sentenceCut('x'.repeat(50) + '.' + 'y'.repeat(600) + '.', 100));

  // Fence-safe and placeholder-safe chunking
  const fencedChunkInput = 'Intro.\n```js\nconst a = 1.\nconst b = 2.\n```\nTail.';
  ok(sentenceCut(fencedChunkInput, 30) === 7, 'sentenceCut never splits inside a fenced code block', sentenceCut(fencedChunkInput, 30));
  const phInput = 'Start {{12345}} end.';
  ok(sentenceCut(phInput, 10) === 0, 'sentenceCut never splits inside {{n}} placeholder', sentenceCut(phInput, 10));
  const longDoc = 'Sentence one. '.repeat(5) + '\n```ts\n' + 'const line = 1;\n'.repeat(12) + '```\nFinal sentence.';
  const safeChunks = splitSafeChunks(longDoc, 60);
  ok(safeChunks.length >= 3 && safeChunks.some((c) => c.includes('```ts') && c.includes('```')),
    'splitSafeChunks keeps oversized fenced code block intact in one chunk', safeChunks.map((c) => c.length));

  const k1 = cacheKey('mt', 'zh-CN', 'abc');
  ok(k1 === cacheKey('mt', 'zh-CN', 'abc'), 'cacheKey deterministic');
  ok(k1 !== cacheKey('glm', 'zh-CN', 'abc') && k1 !== cacheKey('mt', 'en', 'abc'), 'cacheKey splits engine/target');
  ok(cacheKey('glm', 'zh-CN', 'abc', 'ctx A') !== cacheKey('glm', 'zh-CN', 'abc', 'ctx B'),
    'cacheKey differentiates GLM contextPrev');

  // direct module-level dispatcher checks (stubbed fetch)
  cacheClear();
  resetTranslateSticky();
  const stub = async (_url, opts) => {
    const q = new URLSearchParams(String(opts?.body || '')).get('q') || '';
    return {
      ok: true, status: 200, text: async () => JSON.stringify([[['bonjour le monde ' + q, 'hello world', null, null]]]),
    };
  };
  const r1 = await translateText({ text: 'hello world', engine: 'mt', fetchImpl: stub });
  ok(r1.translated.startsWith('bonjour le monde') && r1.cached === false, 'translateText mt translates');
  const r2 = await translateText({ text: 'hello world', engine: 'mt', fetchImpl: stub });
  ok(r2.cached === true, 'translateText mt caches', r2);
  let called = 0;
  const counting = async (...a) => { called++; return stub(...a); };
  await translateText({ text: 'fresh text here', engine: 'mt', fetchImpl: counting });
  ok(called === 1, 'translateText fetch called once for fresh text');
  ok(cacheStats().entries >= 2, 'cacheStats entries grow');
  const rSkip = await translateText({ text: '这是中文思考,直接跳过。', engine: 'mt', fetchImpl: async () => { throw new Error('must not fetch'); } });
  ok(rSkip.skipped === true, 'translateText CJK skip (fetch untouched)', rSkip);
  const rSkipCode = await translateText({
    text: '检查 `app/translate.mjs` 和 `boot.js` 的 HTTP API 接口',
    engine: 'mt',
    fetchImpl: async () => { throw new Error('must not fetch code-dense zh'); },
  });
  ok(rSkipCode.skipped === true, 'translateText code-dense Chinese skip (fetch untouched)', rSkipCode);
  const jaCalls = [];
  const rJa = await translateText({
    text: 'これはテストです。日本語の思考プロセス。',
    engine: 'mt',
    fetchImpl: async (u) => {
      jaCalls.push(u);
      return { ok: true, status: 200, text: async () => JSON.stringify([[['这是测试。日语的思考过程。', 'src', null, null]]]) };
    },
  });
  ok(jaCalls.length === 1 && !rJa.skipped, 'translateText does NOT skip Japanese prose', rJa);

  // Placeholder integrity + Edge fallback + sticky transport + no-cache-on-failure + never-GLM
  cacheClear();
  resetTranslateSticky();
  const orderLog = [];
  let glmCalledOnMtFail = false;
  const fallbackFetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('api.z.ai')) {
      glmCalledOnMtFail = true;
      throw new Error('GLM must never be called for mt!');
    }
    if (u.includes('translate_a/single')) {
      orderLog.push('gtx:' + opts.method + ':' + (opts.headers?.['Content-Type'] || ''));
      // GTX drops placeholder {{0}}
      return { ok: true, status: 200, text: async () => JSON.stringify([[['检查文件和路径', 'Check file', null, null]]]) };
    }
    if (u.includes('edge.microsoft.com')) {
      orderLog.push('edge:' + opts.method + ':' + (opts.headers?.['Content-Type'] || ''));
      const arr = JSON.parse(opts.body);
      const translated = arr[0].replace('Check', '检查');
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify([{ translations: [{ text: translated, to: 'zh-Hans' }] }]),
      };
    }
    throw new Error('unexpected url ' + u);
  };
  const fbRes = await translateText({
    text: 'Check `boot.js` now.',
    engine: 'mt',
    glmApiKey: 'secret-should-not-use',
    fetchImpl: fallbackFetch,
  });
  ok(fbRes.translated === '检查 `boot.js` now.' && !glmCalledOnMtFail,
    'dropped placeholder on GTX falls back to Edge and restores code', fbRes);
  ok(orderLog[0].startsWith('gtx:POST:application/x-www-form-urlencoded') &&
     orderLog[1].startsWith('edge:POST:application/json'),
  'GTX uses POST form-urlencoded and Edge uses POST JSON', orderLog);
  ok(getTranslateSticky() === 'edge', 'sticky transport prefers Edge after fallback');
  orderLog.length = 0;
  await translateText({ text: 'Check `daemon.mjs` next.', engine: 'mt', fetchImpl: fallbackFetch });
  ok(orderLog.length === 1 && orderLog[0].startsWith('edge:'),
    'subsequent mt call routes directly to sticky Edge transport', orderLog);

  // Both free channels drop placeholders -> throw (not cached!) & never call GLM
  resetTranslateSticky();
  let badCalls = 0;
  const bothDropFetch = async (url) => {
    const u = String(url);
    if (u.includes('api.z.ai')) { glmCalledOnMtFail = true; throw new Error('must not call GLM'); }
    badCalls++;
    if (u.includes('translate_a/single')) {
      return { ok: true, status: 200, text: async () => JSON.stringify([[['坏译文', 'bad', null, null]]]) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify([{ translations: [{ text: '也是坏译文', to: 'zh-Hans' }] }]) };
  };
  let dropErr = null;
  try {
    await translateText({ text: 'Inspect `secret.json` carefully.', engine: 'mt', glmApiKey: 'k', fetchImpl: bothDropFetch });
  } catch (e) { dropErr = e; }
  ok(dropErr && /integrity failed/i.test(dropErr.message) && !glmCalledOnMtFail,
    'when both GTX and Edge drop placeholders, throws without calling GLM', dropErr?.message);
  const callsBeforeRetry = badCalls;
  try {
    await translateText({ text: 'Inspect `secret.json` carefully.', engine: 'mt', glmApiKey: 'k', fetchImpl: bothDropFetch });
  } catch {}
  ok(badCalls > callsBeforeRetry, 'broken placeholder translation is never written to cache', { callsBeforeRetry, badCalls });

  resetTranslateSticky();
  const mockOn = await translateText({ text: 'mock me', engine: 'mock', allowMock: true });
  ok(mockOn.translated === '译:mock me', 'mock engine deterministic', mockOn);
  let mockOffErr = null;
  try { await translateText({ text: 'x', engine: 'mock', allowMock: false }); } catch (e) { mockOffErr = e; }
  ok(mockOffErr && mockOffErr.statusCode === 403, 'mock engine gated by allowMock');
  let emptyErr = null;
  try { await translateText({ text: '   ', engine: 'mt', fetchImpl: stub }); } catch (e) { emptyErr = e; }
  ok(emptyErr && emptyErr.statusCode === 400, 'empty text → 400');
  let longErr = null;
  try { await translateText({ text: 'x'.repeat(MAX_TEXT_CHARS + 1), engine: 'mt', fetchImpl: stub }); } catch (e) { longErr = e; }
  ok(longErr && longErr.statusCode === 400, 'oversize text → 400');

  const longPrev = 'A'.repeat(500) + 'TAIL_400_MARKER';
  const glmShape = async (url, opts) => ({
    ok: true, status: 200,
    json: async () => {
      const sent = JSON.parse(opts.body);
      ok(sent.thinking && sent.thinking.type === 'disabled', 'glm request disables thinking');
      ok(Array.isArray(sent.messages) && sent.messages[0].role === 'system', 'glm request carries system prompt');
      ok(sent.messages[0].content.includes('TAIL_400_MARKER') && !sent.messages[0].content.includes('A'.repeat(401)),
        'glm system prompt injects <= 400 chars of contextPrev tail');
      return { choices: [{ message: { content: '你好世界\n' } }] };
    },
  });
  const rGlm = await translateText({
    text: 'hello world again', engine: 'glm', glmApiKey: 'k', contextPrev: longPrev, fetchImpl: glmShape,
  });
  ok(rGlm.translated === '你好世界', 'glm engine translates (trimmed)', rGlm);
  const glmFail = async () => ({ ok: false, status: 500, text: async () => 'boom' });
  let glmErr = null;
  try { await translateText({ text: 'unique glm fail text', engine: 'glm', glmApiKey: 'k', fetchImpl: glmFail }); } catch (e) { glmErr = e; }
  ok(glmErr && /glm HTTP 500/.test(glmErr.message), 'glm upstream error propagates', glmErr && glmErr.message);
  let noKey = null;
  try { await translateText({ text: 'no key text', engine: 'glm', fetchImpl: glmShape }); } catch (e) { noKey = e; }
  ok(noKey && noKey.statusCode === 400, 'glm without key → 400');
}

/* ---- HTTP contract ---------------------------------------------------------- */
{
  console.log('http contract:');
  cacheClear();
  resetTranslateSticky();
  // gateway WITHOUT translate → POST answers 403 (feature off)
  const gwOff = new OmniGateway({});
  await gwOff.start();
  const offPost = await fetch(gwOff.baseUrl + '/api/translate?token=' + gwOff.token, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"hi"}',
  });
  ok(offPost.status === 403, 'translate disabled → 403', offPost.status);
  await gwOff.stop();

  const calls = [];
  const stubFetch = async (url, opts = {}) => {
    calls.push(String(url).split('?')[0] + ' ' + (opts.method || 'GET'));
    await new Promise((r) => setTimeout(r, 60)); // wide enough to interleave
    if (String(url).includes('translate_a/single')) {
      return { ok: true, status: 200, text: async () => JSON.stringify([[['mt 译文', 'src', null, null]]]) };
    }
    return {
      ok: true, status: 200,
      json: async () => ({ choices: [{ message: { content: 'glm 译文' } }] }),
    };
  };
  const gw = new OmniGateway({ translate: { glmApiKey: 'test-key', glmModel: 'glm-test', allowMock: true, fetchImpl: stubFetch } });
  await gw.start();
  const base = gw.baseUrl;
  const tok = gw.token;
  const post = (path, body, headers = {}) => fetch(base + path + (path.includes('?') ? '&' : '?') + 'token=' + tok, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body,
  });

  let r = await fetch(base + '/api/translate');
  ok(r.status === 401, 'POST without token → 401', r.status);
  r = await fetch(base + '/api/translate?token=' + '0'.repeat(64), { method: 'POST', body: '{}' });
  ok(r.status === 401, 'POST wrong token → 401', r.status);
  r = await post('/api/translate', '{"text":"hi"}', {});
  r = await fetch(base + '/api/translate?token=' + tok);
  ok(r.status === 405, 'GET translate route → 405', r.status);
  r = await post('/api/translate', 'not json');
  ok(r.status === 400, 'bad JSON → 400', r.status);
  r = await post('/api/translate', JSON.stringify({ text: '' }));
  ok(r.status === 400, 'empty text → 400', r.status);
  r = await post('/api/translate', JSON.stringify({ text: 'x'.repeat(64 * 1024) }));
  ok(r.status === 413, 'oversize body → 413', r.status);
  r = await post('/api/translate', JSON.stringify({ text: 'good morning stream', engine: 'mock' }));
  let j = await r.json();
  ok(r.status === 200 && j.ok && j.translated === '译:good morning stream' && j.engine === 'mock', 'mock engine end-to-end', j);
  r = await post('/api/translate', JSON.stringify({ text: 'mt path english text.', engine: 'mt' }));
  j = await r.json();
  ok(r.status === 200 && j.ok && j.translated === 'mt 译文' && j.engine === 'mt', 'mt engine end-to-end', j);
  r = await post('/api/translate', JSON.stringify({ text: 'mt path english text.', engine: 'mt' }));
  j = await r.json();
  ok(j.cached === true, 'mt cache hit over HTTP', j);
  r = await post('/api/translate', JSON.stringify({ text: '中文文本不需要翻译。', engine: 'mt' }));
  j = await r.json();
  ok(j.ok && j.skipped === true, 'CJK skip over HTTP', j);
  r = await post('/api/translate', JSON.stringify({ text: 'glm path english text.', engine: 'glm' }));
  j = await r.json();
  ok(r.status === 200 && j.ok && j.translated === 'glm 译文', 'glm engine end-to-end', j);
  ok(calls.some((c) => c.includes('/api/coding/paas/v4/chat/completions POST')), 'glm hits coding-plan endpoint', calls);
  ok(calls.some((c) => c.includes('translate.googleapis.com') && c.includes('POST')), 'gtx request uses POST', calls);

  // concurrency cap: 4 interleaved requests → 2 served, 2 busy
  cacheClear();
  const four = await Promise.all(Array.from({ length: 4 }, (_, i) =>
    post('/api/translate', JSON.stringify({ text: 'concurrent probe ' + i, engine: 'mt' }))));
  const codes = four.map((x) => x.status).sort();
  ok(codes.join(',') === '200,200,429,429', 'MAX_INFLIGHT=2 → 2×200 + 2×429', codes);

  // no-key gateway: glm → 400, mt still works
  const gwNoKey = new OmniGateway({ translate: { allowMock: false, fetchImpl: stubFetch } });
  await gwNoKey.start();
  r = await fetch(gwNoKey.baseUrl + '/api/translate?token=' + gwNoKey.token, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'no key probe', engine: 'glm' }),
  });
  ok(r.status === 400, 'glm without configured key → 400', r.status);
  r = await fetch(gwNoKey.baseUrl + '/api/translate?token=' + gwNoKey.token, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'mt still fine probe', engine: 'mt' }),
  });
  ok(r.status === 200, 'mt works without key', r.status);
  await gwNoKey.stop();

  ok(gw.thoughtStats.served >= 3, 'thoughtStats.served counted', gw.thoughtStats);
  ok(gw.thoughtStats.busy >= 2, 'thoughtStats.busy counted', gw.thoughtStats);
  await gw.stop();
}

/* ---- cancel & body-deadline seams (P0 red baseline) -------------------------
 * Plan §4.2 / §4.5 and gates G2 / T-C: the per-candidate window must bound the
 * whole response (headers AND body), the caller's AbortSignal must reach the
 * upstream fetch, and a failure must come back as a controlled class instead
 * of a flattened message. These fixtures are the falsifiable half of that
 * contract — red-checked against the pre-T1 tree, where withTimeout() clears
 * its timer the moment headers arrive and translateText() ignores `signal`. */
{
  console.log('cancel & body deadline:');
  cacheClear();
  resetTranslateSticky();

  const abortErr = () => Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
  /* A fetch stub with real-fetch abort semantics: it keeps the caller's
   * signal, rejects AbortError when it fires (before or DURING the body), and
   * can stall in the body after the headers already resolved. */
  function mkMtStub(bodyMs = 0) {
    const log = [];
    const fetchImpl = async (url, opts = {}) => {
      const rec = { url: String(url).split('?')[0], sawSignal: Boolean(opts.signal), aborted: false };
      log.push(rec);
      const sig = opts.signal;
      if (sig) {
        if (sig.aborted) { rec.aborted = true; throw abortErr(); }
        sig.addEventListener('abort', () => { rec.aborted = true; }, { once: true });
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: () => new Promise((resolve, reject) => {
          const t = setTimeout(() => resolve('[[["mt 译文", "src", null, null]]]'), bodyMs);
          if (!sig) return;
          sig.addEventListener('abort', () => { clearTimeout(t); reject(abortErr()); }, { once: true });
        }),
      };
    };
    return { fetchImpl, log };
  }

  // B1 — a caller abort during a stalled body must settle the round, not hang
  const stalled = mkMtStub(60_000);
  const ctrl = new AbortController();
  const round = translateText({ text: 'deadline probe one.', engine: 'mt', fetchImpl: stalled.fetchImpl, signal: ctrl.signal });
  const settled = round.then(() => 'resolved', (e) => 'rejected:' + (e && e.name) + ':' + (e && e.errorClass));
  await new Promise((r) => setTimeout(r, 30)); // headers resolved long ago; the body is stuck
  ctrl.abort();
  const b1 = await Promise.race([settled, new Promise((r) => setTimeout(() => r('hung'), 400))]);
  ok(b1 === 'rejected:AbortError:cancelled',
    'aborting a stalled response body settles as a cancel, never a hang or a fault', b1);
  ok(stalled.log.length === 1 && stalled.log.every((r) => r.sawSignal && r.aborted),
    'the caller cancel reaches the in-flight upstream request and opens no next candidate', stalled.log);

  // B2 — an already-cancelled task must never go outbound at all
  const pre = mkMtStub();
  const preCtrl = new AbortController();
  preCtrl.abort();
  const b2 = await translateText({ text: 'pre-aborted probe.', engine: 'mt', fetchImpl: pre.fetchImpl, signal: preCtrl.signal })
    .then(() => 'resolved', (e) => 'rejected:' + (e && e.name));
  ok(b2 === 'rejected:AbortError' && pre.log.length === 0,
    'a pre-cancelled task makes zero upstream calls (no candidate fallback either)', { b2, calls: pre.log.length });

  // B3 — a 429 must come back classified, with Retry-After parsed, no upstream prose
  const rateFetch = async (url, opts = {}) => ({
    ok: false,
    status: 429,
    headers: { get: (k) => (String(k).toLowerCase() === 'retry-after' ? '7' : null) },
    text: async () => 'upstream prose that must never leak: too many requests from this key',
  });
  const b3 = await translateText({ text: 'retry-after probe.', engine: 'mt', fetchImpl: rateFetch })
    .then(() => null, (e) => e);
  ok(b3 && b3.errorClass === 'rate-limit', '429 surfaces a controlled errorClass instead of a bare message', b3 && b3.message);
  ok(b3 && b3.retryAfterMs === 7000, 'Retry-After seconds become a machine-readable wait deadline', b3 && b3.retryAfterMs);
  ok(b3 && !String(b3.message || '').includes('too many requests'),
    'the upstream error body never travels back toward the page', b3 && b3.message);

  // B4 — G2: prove the cancel chain over a REAL socket, not just a stub promise
  const upstreamHits = { n: 0 };
  const upstreamGoneEarly = { n: 0 };
  const UP_STALL_MS = 1500;
  let upstreamOpenedAt = 0;
  let upstreamTornAt = -1;
  const upstream = createServer((req, res) => {
    upstreamHits.n++;
    upstreamOpenedAt = Date.now();
    // a close after res.end() is an ordinary completion and proves nothing, so
    // keep the elapsed mark and require it to beat the stall
    res.on('close', () => { if (!res.writableEnded) { upstreamGoneEarly.n++; upstreamTornAt = Date.now() - upstreamOpenedAt; } });
    // headers land immediately, the body stalls: exactly the shape a rate-limited
    // or truncated upstream produces, and the case a headers-only timeout misses
    res.writeHead(200, { 'content-type': 'application/json' });
    // writeHead alone never reaches the client, so a plain stall would keep the
    // round in the header phase — the easy half. Flush headers and a partial
    // body first: the abort then lands mid-body, which is the window a
    // header-only timeout (and a dropped body-phase listener) silently misses.
    res.flushHeaders();
    res.write('[[["mt ');
    setTimeout(() => { if (!res.writableEnded) { res.end('译文", "src", null, null]]]'); } }, UP_STALL_MS);
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upBase = `http://127.0.0.1:${upstream.address().port}`;
  const gwCancel = new OmniGateway({
    translate: { allowMock: false, fetchImpl: (u, o) => fetch(upBase + '/x?' + String(u).slice(0, 8), o) },
  });
  await gwCancel.start();
  const clientCtrl = new AbortController();
  const pageReq = fetch(gwCancel.baseUrl + '/api/translate?token=' + gwCancel.token, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'socket abort probe.', engine: 'mt' }),
    signal: clientCtrl.signal,
  }).then(() => 'resolved', (e) => 'rejected:' + (e && e.name));
  await new Promise((r) => setTimeout(r, 200)); // the gateway has the upstream headers by now
  clientCtrl.abort();
  const b4 = await Promise.race([pageReq, new Promise((r) => setTimeout(() => r('hung'), 300))]);
  await new Promise((r) => setTimeout(r, 1800)); // let the stalled upstream finish or get torn down
  ok(b4 === 'rejected:AbortError', 'the page-side request rejects on abort', b4);
  ok(upstreamHits.n >= 1 && upstreamGoneEarly.n === upstreamHits.n && upstreamTornAt >= 0 && upstreamTornAt < UP_STALL_MS,
    'a page disconnect tears down the upstream socket before the stalled body can finish',
    { hits: upstreamHits.n, torn: upstreamGoneEarly.n, tornAtMs: upstreamTornAt, stallMs: UP_STALL_MS });
  ok(gwCancel.thoughtStats.cancelled === upstreamHits.n && gwCancel.thoughtStats.errors === 0 && gwCancel.thoughtInflight === 0,
    'a page cancel is tallied as a cancel, not a channel fault, and frees its slot', gwCancel.thoughtStats);
  await gwCancel.stop();
  await new Promise((r) => upstream.close(r));

  // B5 — a cancel while the upstream is still thinking (no headers yet) is
  // still a cancel: the raw AbortError must be classified, not tallied as a
  // dead channel by the page
  const headerHang = { calls: 0 };
  const b5Fetch = (url, opts = {}) => {
    headerHang.calls++;
    return new Promise((resolve, reject) => {
      const sig = opts && opts.signal;
      if (sig) sig.addEventListener('abort', () => reject(abortErr()), { once: true });
    });
  };
  const b5Ctrl = new AbortController();
  const b5p = translateText({ text: 'header-phase cancel probe.', engine: 'mt', fetchImpl: b5Fetch, signal: b5Ctrl.signal })
    .then(() => 'resolved', (e) => e);
  setTimeout(() => b5Ctrl.abort(), 20);
  const b5 = await b5p;
  ok(b5 && b5 !== 'resolved' && b5.errorClass === 'cancelled' && b5.name === 'AbortError',
    'a header-phase cancel surfaces as a cancel, never a channel fault', b5 && (b5.errorClass || b5));
  ok(headerHang.calls === 1, 'a cancel during the only candidate opens no fallback request', headerHang.calls);
}

/* ---- shared recovery budget (recovery contract §4.1–§4.4) ---------------- */
{
  console.log('shared recovery budget:');
  /* The suite clock tracks real time plus an offset, so stepping the budget
   * forward is instant while withTimeout's real timers still agree with the
   * round math. Without that, a 25s window could not be observed at all. */
  let rbJump = 0;
  const rbClock = () => Date.now() + rbJump;
  const rbStep = (ms) => { rbJump += ms; };
  setTranslateClock(rbClock);
  const rbNear = (a, b, tol = 120) => Math.abs(a - b) <= tol;
  let rbProbe = 0;
  const rbOpts = (st) => ({ text: 'budget probe ' + (++rbProbe) + ' about the build pipeline', engine: 'mt', fetchImpl: st.fetchImpl });
  const rbReset = () => { rbJump = 0; resetMtRecovery(); cacheClear(); resetTranslateSticky(); };
  const rbGtxOk = () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '[[["gtx 译文", "src", null, null]]]' });
  const rbEdgeOk = () => ({
    ok: true, status: 200, headers: { get: () => null },
    text: async () => JSON.stringify([{ translations: [{ text: 'edge 译文' }] }]),
  });
  /* One scripted upstream. `log` is the physical outbound ledger the counting
   * assertions are made against; a round of candidate fallbacks is many log
   * entries but one logical round, and the tests below never conflate them. */
  function rbStub(mode) {
    const log = [];
    const state = { mode };
    const fetchImpl = async (url, opts = {}) => {
      const transport = String(url).includes('translate_a/single') ? 'gtx' : 'edge';
      const n = log.filter((r) => r.transport === transport).length + 1;
      const rec = { transport, n, sawSignal: Boolean(opts.signal), aborted: false };
      log.push(rec);
      if (opts.signal) {
        if (opts.signal.aborted) { rec.aborted = true; const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
        opts.signal.addEventListener('abort', () => { rec.aborted = true; }, { once: true });
      }
      const h = typeof state.mode === 'function' ? state.mode(transport, n, rec) : state.mode;
      if (!h || h === 'ok') return transport === 'gtx' ? rbGtxOk() : rbEdgeOk();
      if (h.hang) {
        /* The hang must answer an abort the way a real socket does: the promise
         * settles, otherwise a cancel test could never observe its own teardown.
         * Releasing it means the upstream finally answered, never a failure. */
        await new Promise((res, rej) => {
          rec.unstick = res;
          if (opts.signal) opts.signal.addEventListener('abort', () => {
            const e = new Error('aborted'); e.name = 'AbortError'; rej(e);
          }, { once: true });
        });
        if (rec.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
        return transport === 'gtx' ? rbGtxOk() : rbEdgeOk();
      }
      if (h.bodyMs) {
        return {
          ok: true, status: 200, headers: { get: () => null },
          text: () => new Promise((res) => setTimeout(() => res(transport === 'gtx'
            ? '[[["gtx 译文", "src", null, null]]]'
            : JSON.stringify([{ translations: [{ text: 'edge 译文' }] }])), h.bodyMs)),
        };
      }
      return {
        ok: false, status: h.status || 500,
        headers: { get: (k) => (String(k).toLowerCase() === 'retry-after' && h.retryAfter != null ? String(h.retryAfter) : null) },
        text: async () => 'upstream prose that must never leak',
      };
    };
    return { fetchImpl, log, setMode: (m) => { state.mode = m; } };
  }
  /* admit + run one round with the same opts object, so the cache decision made
   * at admission is the text the round actually translates. */
  const rbRound = async (st, extra = {}) => {
    const opts = { ...rbOpts(st), ...extra };
    const dec = mtAdmit(opts);
    if (!dec.proceed) return { dispatched: false, ...dec };
    const out = await mtRunRound(dec.ticket, opts);
    return { dispatched: true, ticket: dec.ticket, ...out };
  };

  // 1 — a healthy channel keeps its multi-window concurrency
  rbReset();
  {
    const st = rbStub('ok');
    const oa = rbOpts(st);
    const ob = rbOpts(st);
    const a = mtAdmit(oa);
    const b = mtAdmit(ob);
    ok(a.proceed && b.proceed && a.ticket.kind === 'healthy' && b.ticket.kind === 'healthy',
      'two windows on a healthy channel are admitted at once (no silent serialisation)', { a: a.ticket && a.ticket.kind, b: b.ticket && b.ticket.kind });
    const both = await Promise.all([mtRunRound(a.ticket, oa), mtRunRound(b.ticket, ob)]);
    ok(both[0].status === 'result' && both[1].status === 'result' && st.log.length === 2 && mtRecoveryState().state === 'ready',
      'both succeed with two outbound calls and no fault cycle', { state: mtRecoveryState().state, calls: st.log.length });
  }

  // 2 — one failure opens ONE backdated cycle; 2/4/8s waits; 4 rounds then stop
  rbReset();
  {
    const st = rbStub({ status: 500 });
    const oa = rbOpts(st);
    const ob = rbOpts(st);
    const a = mtAdmit(oa);
    const b = mtAdmit(ob);
    const startedAt = rbClock();
    const r1 = await mtRunRound(a.ticket, oa);
    const c1 = mtRecoveryState();
    ok(r1.status === 'waiting' && r1.cycleId && r1.attempt === 1,
      'the first whole-channel failure answers with a shared wait, not a bare error', { status: r1.status, attempt: r1.attempt });
    ok(c1.state === 'waiting' && rbNear(c1.nextAllowedAt - rbClock(), MT_BACKOFF_MS[0]),
      'a failed round parks the whole fleet for exactly 2s', { left: c1.nextAllowedAt - rbClock() });
    ok(c1.startedAt <= startedAt && c1.deadlineAt === c1.startedAt + MT_CYCLE_MS,
      'the cycle deadline is backdated to the attempt that failed', { span: c1.deadlineAt - startedAt });
    const t3 = mtAdmit(rbOpts(st));
    ok(!t3.proceed && t3.status === 'waiting' && t3.cycleId === c1.cycleId,
      'a new window/session shares nextAllowedAt instead of minting its own budget', { status: t3.status, sameCycle: t3.cycleId === c1.cycleId });
    const r2 = await mtRunRound(b.ticket, ob);
    ok(r2.status === 'waiting' && r2.attempt === 1 && mtRecoveryState().attempt === 1,
      'a pre-failure in-flight request merges into the same wave and buys no extra rounds', { attempt: mtRecoveryState().attempt });
    ok(mtRecoveryState().stats.merges === 1, 'the wave merge is tallied once', mtRecoveryState().stats);

    rbStep(MT_BACKOFF_MS[0] - 40);
    const early = mtAdmit(rbOpts(st));
    ok(!early.proceed && early.status === 'waiting' && rbNear(early.waitMs, 40, 160),
      'still short of the wait, so it stays a wait', { waitMs: early.waitMs });
    rbStep(80);
    const co = rbOpts(st);
    const claim = mtAdmit(co);
    const follower = mtAdmit(rbOpts(st));
    ok(claim.proceed && claim.ticket.kind === 'recovery' && !follower.proceed && follower.status === 'busy',
      'exactly one request takes the next-round lease; the rest are told busy', { claim: claim.proceed, follower: follower.status });
    const r3 = await mtRunRound(claim.ticket, co);
    ok(r3.status === 'waiting' && r3.attempt === 2 && rbNear(mtRecoveryState().nextAllowedAt - rbClock(), MT_BACKOFF_MS[1]),
      'round 2 failure parks for 4s', { attempt: r3.attempt, left: mtRecoveryState().nextAllowedAt - rbClock() });
    rbStep(MT_BACKOFF_MS[1]);
    const r4 = await rbRound(st);
    ok(r4.attempt === 3 && rbNear(mtRecoveryState().nextAllowedAt - rbClock(), MT_BACKOFF_MS[2]),
      'round 3 failure parks for 8s', { attempt: r4.attempt, left: mtRecoveryState().nextAllowedAt - rbClock() });
    rbStep(MT_BACKOFF_MS[2]);
    const r5 = await rbRound(st);
    ok(r5.status === 'exhausted' && r5.attempt === MT_MAX_ROUNDS,
      'the fourth round is the last one and answers exhausted', { status: r5.status, attempt: r5.attempt });
    const after = mtAdmit(rbOpts(st));
    ok(!after.proceed && after.status === 'exhausted' && after.roundsLeft === 0,
      'an exhausted budget refuses further attempts until a user retry', { status: after.status, roundsLeft: after.roundsLeft });
    // honest counting: the cycle spent 4 rounds, but the concurrent pre-fault
    // attempt made its own physical calls — the window is never claimed as "4 HTTP
    // calls in total", which is the trap this plan calls out by name.
    ok(mtRecoveryState().attempt === MT_MAX_ROUNDS && mtRecoveryState().stats.rounds === MT_MAX_ROUNDS + 1
      && mtRecoveryState().stats.outbound === (MT_MAX_ROUNDS + 1) * 2 && st.log.length === (MT_MAX_ROUNDS + 1) * 2,
      'logical rounds, candidate-level outbound and the physical ledger stay three separate numbers',
      { attempt: mtRecoveryState().attempt, rounds: mtRecoveryState().stats.rounds, outbound: mtRecoveryState().stats.outbound, log: st.log.length });
    const frozenCalls = st.log.length;
    rbStep(60_000);
    const passive = mtAdmit(rbOpts(st));
    ok(passive.status === 'exhausted' && st.log.length === frozenCalls,
      'time passing alone does not restart a stopped cycle', { status: passive.status, calls: st.log.length });
  }

  // 3 — the candidate window is the minimum of its own cap, the round and the cycle
  rbReset();
  {
    const st = rbStub({ status: 500 });
    await rbRound(st);
    const deadline = mtRecoveryState().deadlineAt;
    rbStep(deadline - rbClock() - 40); // last 40ms of the 120s cycle
    const slow = rbStub({ bodyMs: 400 });
    const r = await rbRound(slow);
    ok(r.dispatched && r.ticket.hardAt === deadline,
      'a late round is capped by the cycle deadline, not by its own 25s window', { left: r.ticket.hardAt - rbClock() });
    ok(r.errorClass === 'timeout' && r.ticket.calls.length === 1 && slow.log.length === 1,
      'the candidate budget shrinks to the remainder instead of spending its full 12s', { calls: r.ticket.calls, outbound: slow.log.length });
    ok(r.status === 'exhausted' && mtRecoveryState().attempt === 2 && r.ticket.calls.length === 1,
      'the slow round is tallied as a spent round, and its deadline stop is not reported as a fresh upstream fault',
      { status: r.status, attempt: mtRecoveryState().attempt, calls: r.ticket.calls });
  }

  // 4 — Retry-After parks the candidate, never the healthy one, and survives success
  rbReset();
  {
    const st = rbStub((transport) => (transport === 'gtx' ? { status: 429, retryAfter: 30 } : 'ok'));
    const r = await rbRound(st);
    ok(r.status === 'result' && r.transport === 'edge',
      'a throttled GTX falls back to Edge inside the same round', { transport: r.transport, calls: st.log.map((l) => l.transport) });
    let snap = mtRecoveryState();
    ok(snap.state === 'ready' && snap.attempt === 0,
      'a successful fallback does not open a fault cycle', { state: snap.state, attempt: snap.attempt });
    ok(snap.parked.length === 1 && snap.parked[0].transport === 'gtx'
      && snap.parked[0].reason === 'rate-limit' && rbNear(snap.parked[0].waitMs, 30_000),
      'the service-mandated 30s park outlives the success', snap.parked);
    const allOk = rbStub('ok');
    await rbRound(allOk);
    ok(allOk.log.length === 1 && allOk.log[0].transport === 'edge',
      'the next request skips the parked candidate instead of re-hitting it', allOk.log.map((l) => l.transport));
    // an unsolicited retry cannot clear it either
    const beforeWait = mtRecoveryState().parked[0].waitMs;
    rbStep(1_000);
    const refused = mtRetry(rbOpts(allOk), null);
    ok(!refused.proceed && refused.errorClass === 'stale',
      'a retry that answers no open cycle buys no budget and sends nothing', { status: refused.status, errorClass: refused.errorClass });
    ok(allOk.log.length === 1 && rbNear(mtRecoveryState().parked[0].waitMs, beforeWait - 1_000),
      'the refused retry leaves the park exactly where time had already left it', { parked: mtRecoveryState().parked, calls: allOk.log.length });

    // both candidates throttled: admission takes the later of backoff and demand
    rbReset();
    const both = rbStub((transport) => ({ status: 429, retryAfter: transport === 'gtx' ? 6 : 20 }));
    const b1 = await rbRound(both);
    ok(b1.status === 'waiting' && both.log.length === 2 && mtRecoveryState().parked.length === 2,
      'two throttled candidates leave the channel waiting with both parked', { calls: both.log.length, parked: mtRecoveryState().parked.length });
    rbStep(MT_BACKOFF_MS[0]);
    const b2 = await rbRound(both);
    ok(b2.dispatched === false && b2.status === 'blocked' && rbNear(b2.waitMs, 4_000),
      'when every candidate must wait, the round is blocked, not squeezed in early', { status: b2.status, waitMs: b2.waitMs });
    ok(both.log.length === 2, 'a blocked admission makes zero outbound calls', both.log.length);
    rbStep(6_100);
    const after = rbStub((transport, n) => (transport === 'gtx' && n === 1 ? 'ok' : { status: 500 }));
    const b3 = await rbRound(after);
    ok(b3.status === 'result' && b3.transport === 'gtx',
      'once its own wait is over the parked candidate serves again, the other stays parked', { transport: b3.transport, calls: after.log.map((l) => l.transport) });

    // a demand longer than the cycle remainder stops the cycle outright
    rbReset();
    const long = rbStub({ status: 429, retryAfter: 300 });
    await rbRound(long);
    rbStep(MT_CYCLE_MS - 30_000); // 30s of cycle left, both candidates parked for 300s
    const stuck = mtAdmit(rbOpts(long));
    ok(!stuck.proceed && stuck.status === 'exhausted' && stuck.parkWaitMs > 0,
      'a legal wait beyond the cycle remainder stops the cycle instead of jumping the gun', { status: stuck.status, parkWaitMs: stuck.parkWaitMs });
    ok(long.log.length === 2, 'the stopped cycle never dispatches the impossible round', long.log.length);

    // R7 — a 503 that answers Retry-After parks its candidate too: the server's
    // "come back in 30s" must not be raced by the 2s backoff beat
    rbReset();
    {
      const st = rbStub({ status: 503, retryAfter: 30 });
      const r = await rbRound(st);
      ok(r.status === 'waiting' && st.log.length === 2,
        'a 503 round that fails on both candidates opens the cycle with two outbound calls', { status: r.status, calls: st.log.length });
      const snap = mtRecoveryState();
      ok(snap.parked.length === 2 && snap.parked.every((p) => p.reason === 'server') &&
         rbNear(snap.parked[0].waitMs, 30_000) && rbNear(snap.parked[1].waitMs, 30_000),
        'the 503s Retry-After parks BOTH candidates for the mandated 30s, classified as server', snap.parked);
      rbStep(MT_BACKOFF_MS[0]);
      const blocked = await rbRound(st);
      ok(blocked.dispatched === false && blocked.status === 'blocked' && rbNear(blocked.waitMs, 28_000),
        'at the 2s backoff beat the admission is blocked by the service wait, not squeezed in', { status: blocked.status, waitMs: blocked.waitMs });
      ok(st.log.length === 2, 'the blocked beat makes zero outbound calls', st.log.length);
      rbStep(29_000);
      const served = await rbRound(st);
      ok(served.dispatched === true && st.log.length === 4,
        'past the 30s mandate the round dispatches again — the park really expired', { calls: st.log.length });
    }
  }

  // 5 — cancels: before the outbound spends nothing, after it stays spent
  rbReset();
  {
    const st = rbStub({ status: 500 });
    const ctrl = new AbortController();
    ctrl.abort();
    const r = await rbRound(st, { signal: ctrl.signal });
    ok(r.status === 'cancelled' && st.log.length === 0 && mtRecoveryState().state === 'ready',
      'a cancel before the outbound spends no attempt and opens no cycle', { status: r.status, calls: st.log.length });
    ok(mtRecoveryState().stats.rounds === 0 && mtRecoveryState().stats.failures === 0,
      'a pre-outbound cancel is not tallied as a dispatched round or a fault', mtRecoveryState().stats);
  }
  {
    rbReset();
    const st = rbStub({ status: 500 });
    const o1 = await rbRound(st);
    ok(o1.status === 'waiting', 'round 1 fails normally and opens the cycle', o1.status);
    st.setMode({ hang: true });
    const seen = [];
    for (let i = 0; i < 5; i++) {
      rbStep(MT_BACKOFF_MS[Math.min(i, MT_BACKOFF_MS.length - 1)]);
      const o = rbOpts(st);
      const dec = mtAdmit(o);
      if (!dec.proceed) { seen.push(dec.status); break; }
      const ctrl = new AbortController();
      const p = mtRunRound(dec.ticket, { ...o, signal: ctrl.signal });
      setTimeout(() => ctrl.abort(), 25);
      const out = await p;
      seen.push(out.status + ':' + out.attempt);
    }
    ok(seen.filter((s) => s.startsWith('cancelled')).length === 3 && seen[seen.length - 1] === 'exhausted',
      'cancel A, resubmit as B: the rounds stay spent and no extra attempt appears', seen);
    ok(mtRecoveryState().attempt === MT_MAX_ROUNDS, 'the budget reached its ceiling through cancels alone', mtRecoveryState().attempt);
    ok(st.log.filter((l) => l.aborted).length === 3 && st.log.filter((l) => !l.aborted).length === 2,
      'each cancelled round really reached the upstream and each abort tore it down', { aborted: st.log.filter((l) => l.aborted).length });
    ok(mtRecoveryState().stats.cancels === 3 && mtRecoveryState().stats.failures === 1,
      'cancels never inflate the channel fault tally', mtRecoveryState().stats);
  }

  // 6 — ownership of late results: a wave success ends the fault, a retired one does not
  rbReset();
  {
    const stuck = rbStub({ hang: true });
    const failing = rbStub({ status: 500 });
    const oa = rbOpts(stuck);
    const a = mtAdmit(oa);
    const pa = mtRunRound(a.ticket, oa);
    const r1 = await rbRound(failing);
    ok(r1.status === 'waiting' && mtRecoveryState().cycleId,
      'the failure opened a cycle while another request was already legally outbound', r1.status);
    stuck.log[0].unstick();
    const ra = await pa;
    ok(ra.status === 'result' && mtRecoveryState().state === 'ready' && mtRecoveryState().stats.waveSuccesses === 1,
      'a valid success from the same wave ends that fault', { status: ra.status, state: mtRecoveryState().state });
  }
  {
    rbReset();
    const stuck = rbStub({ hang: true });
    const failing = rbStub({ status: 500 });
    const oa = rbOpts(stuck);
    const a = mtAdmit(oa);
    const pa = mtRunRound(a.ticket, oa);
    await rbRound(failing);
    const oldCycle = mtRecoveryState().cycleId;
    const opts = rbOpts(failing);
    const fresh = mtRetry(opts, oldCycle);
    ok(fresh.proceed && fresh.ticket.kind === 'recovery' && fresh.ticket.round === 1
      && mtRecoveryState().cycleId !== oldCycle,
      'a retry that answers the open cycle starts a new one from round 1', { round: fresh.ticket && fresh.ticket.round });
    const newCycle = mtRecoveryState().cycleId;
    stuck.log[0].unstick();
    const ra = await pa;
    ok(ra.status === 'result' && mtRecoveryState().cycleId === newCycle && mtRecoveryState().stats.stale >= 1,
      'a late success from the retired cycle never resets the user’s new one', { cycle: mtRecoveryState().cycleId, stale: mtRecoveryState().stats.stale });
    mtRelease(fresh.ticket);
  }

  // 7 — releasing an admission whose round never dispatches
  rbReset();
  {
    const st = rbStub({ status: 500 });
    await rbRound(st);
    rbStep(MT_BACKOFF_MS[0]);
    const claim = mtAdmit(rbOpts(st));
    ok(claim.proceed && mtRecoveryState().state === 'attempting',
      'the fleet is mid-round while the lease is held', mtRecoveryState().state);
    const second = mtAdmit(rbOpts(st));
    ok(!second.proceed && second.status === 'busy', 'a second request cannot join the owned round', second.status);
    mtRelease(claim.ticket);
    const ao = rbOpts(st);
    const again = mtAdmit(ao);
    ok(again.proceed && again.ticket.round === claim.ticket.round,
      'a rolled-back admission returns the round untouched, same number', { round: again.ticket && again.ticket.round, status: again.status });
    await mtRunRound(again.ticket, ao);
    ok(st.log.length === 4, 'the rolled-back attempt made no request (2 candidates in round 1, 2 in round 2)', st.log.length);
  }

  // 8 — a deterministic fault shields its candidate, the other one keeps serving
  rbReset();
  {
    const st = rbStub((transport) => (transport === 'gtx' ? { status: 401 } : 'ok'));
    const r = await rbRound(st);
    ok(r.status === 'result' && r.transport === 'edge',
      'an auth failure on one candidate falls through to the other in the same round', { transport: r.transport });
    const snap = mtRecoveryState();
    ok(snap.state === 'ready' && snap.parked.length === 1 && snap.parked[0].reason === 'auth',
      'the deterministic fault shields its own candidate instead of the channel', snap.parked);
    const next = rbStub('ok');
    await rbRound(next);
    ok(next.log.every((l) => l.transport === 'edge'),
      'shielded candidates are not re-hit every request (no repeated certain failure)', next.log.map((l) => l.transport));
  }

  setTranslateClock(null);
  resetMtRecovery();
  cacheClear();
  resetTranslateSticky();
}

/* ---- gateway admission & task protocol (recovery contract §4.1, §4.5) ---- */
{
  console.log('gateway admission & task protocol:');
  let gJump = 0;
  const gClock = () => Date.now() + gJump;
  const gStep = (ms) => { gJump += ms; };
  setTranslateClock(gClock);
  resetMtRecovery();
  cacheClear();
  resetTranslateSticky();
  let gProbe = 0;
  const gText = () => 'gateway probe ' + (++gProbe) + ' about the build pipeline';
  let gMode = { status: 500 };
  const gHits = [];
  const gHangs = [];
  /* Releases every still-open hang, i.e. the upstream finally answering. A
   * request whose socket was cancelled has already settled through its abort
   * listener, so releasing the fleet never resurrects a cancelled round. */
  const gUnstick = () => { for (const h of gHangs.splice(0, gHangs.length)) h.release(); };
  const gStub = async (url, opts = {}) => {
    const transport = String(url).includes('translate_a/single') ? 'gtx' : 'edge';
    const rec = { transport, at: gHits.length, aborted: false };
    gHits.push(rec);
    if (opts.signal) opts.signal.addEventListener('abort', () => { rec.aborted = true; }, { once: true });
    if (gMode.hang) {
      return {
        ok: true, status: 200, headers: { get: () => null },
        text: () => new Promise((res, rej) => {
          const h = {
            release: () => {
              const i = gHangs.indexOf(h);
              if (i >= 0) gHangs.splice(i, 1);
              res('[[["gtx 译文", "src", null, null]]]');
            },
          };
          gHangs.push(h);
          if (opts.signal) opts.signal.addEventListener('abort', () => {
            const i = gHangs.indexOf(h);
            if (i >= 0) gHangs.splice(i, 1);
            const e = new Error('aborted');
            e.name = 'AbortError';
            rej(e);
          }, { once: true });
        }),
      };
    }
    if (gMode.status) {
      return {
        ok: false, status: gMode.status,
        headers: { get: (k) => (String(k).toLowerCase() === 'retry-after' && gMode.retryAfter != null ? String(gMode.retryAfter) : null) },
        text: async () => 'upstream prose that must never leak',
      };
    }
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => '[[["gtx 译文", "src", null, null]]]' };
  };
  const gwG = new OmniGateway({ translate: { fetchImpl: gStub, allowMock: true } });
  await gwG.start();
  const gBase = gwG.baseUrl;
  const gTok = gwG.token;
  const gPost = (payload) => fetch(gBase + '/api/translate?token=' + gTok, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  }).then(async (r) => ({ code: r.status, body: await r.json().catch(() => null) }));
  const gSend = (tag, extra = {}) => gPost({ text: gText(), engine: 'mt', ownerId: 'w-' + tag, sessionId: 's-' + tag, taskId: 'task-' + tag, ...extra });

  // a failure opens one cycle, and every other window is told to share it
  const gA = await gSend('wait');
  ok(gA.code === 202 && gA.body.status === 'waiting' && gA.body.cycleId && gA.body.attempt === 1,
    'a spent round answers 202 waiting with the cycle it belongs to', { code: gA.code, body: gA.body });
  const gCallsAfterA = gHits.length;
  const gB = await gSend('other-window');
  ok(gB.code === 202 && gB.body.status === 'waiting' && gB.body.cycleId === gA.body.cycleId
    && gHits.length === gCallsAfterA,
    'a different window/session shares the wait and makes no new outbound call', { status: gB.body.status, sameCycle: gB.body.cycleId === gA.body.cycleId, calls: gHits.length });
  const gC = await gSend('third-window');
  ok(gC.body.cycleId === gA.body.cycleId && gC.body.nextAllowedAt === gA.body.nextAllowedAt
    && gHits.length === gCallsAfterA,
    'the third window sees the same absolute deadline, not its own budget', { next: gC.body.nextAllowedAt === gA.body.nextAllowedAt });
  ok(gB.body.errorClass !== 'rate-limit' && gB.body.errorClass !== 'busy' && gB.body.roundsLeft === 3,
    'the wait carries the channel class and the remaining rounds, never a fake upstream status',
    { errorClass: gB.body.errorClass, roundsLeft: gB.body.roundsLeft });

  // waiting must not occupy an upstream slot, and cheap answers keep flowing
  const gIdleBefore = gwG.thoughtInflight;
  const gSkip = await gPost({ text: '这是中文思考,直接跳过。', engine: 'mt', ownerId: 'w-skip', sessionId: 's-skip', taskId: 'task-skip' });
  ok(gSkip.code === 200 && gSkip.body.status === 'result' && gSkip.body.skipped === true,
    'a skip answer is served while the shared wait is active (no slot held by waiting)', { code: gSkip.code, body: gSkip.body });
  ok(gSkip.body.cycleId === undefined && gwG.thoughtInflight === gIdleBefore,
    'a fast-path reply neither joins the cycle nor parks an execution slot', { cycleId: gSkip.body.cycleId, inflight: gwG.thoughtInflight });
  const gMock = await gPost({ text: 'mock still works here', engine: 'mock', ownerId: 'w-mock', sessionId: 's-mock', taskId: 'task-mock' });
  ok(gMock.code === 200 && gMock.body.status === 'result', 'the mock engine stays outside the recovery budget', { code: gMock.code });

  // health is a local liveness answer: it must not clear the budget or its counters
  const gStatBefore = JSON.stringify(mtRecoveryState().stats);
  const gAttemptBefore = mtRecoveryState().attempt;
  const gHealth = await fetch(gBase + '/health?token=' + gTok).then((r) => r.json());
  ok(gHealth && typeof gHealth === 'object' && mtRecoveryState().attempt === gAttemptBefore
    && JSON.stringify(mtRecoveryState().stats) === gStatBefore && gHits.length === gCallsAfterA,
    'a health probe leaves the failure budget and every counter exactly where they were',
    { attempt: mtRecoveryState().attempt, calls: gHits.length });

  // an explicit retry is the only thing that opens a new cycle, and it is idempotent
  const gWrongCycle = await gPost({ op: 'retry', text: gText(), engine: 'mt', ownerId: 'w-wait', sessionId: 's-wait', taskId: 'task-wait', expectedCycleId: 'c-does-not-exist', actionId: 'act-x' });
  ok(gWrongCycle.code >= 400 && gWrongCycle.body.errorClass === 'stale' && gHits.length === gCallsAfterA,
    'a retry answering the wrong cycle is refused before any outbound', { code: gWrongCycle.code, errorClass: gWrongCycle.body.errorClass });
  const gNoTask = await gPost({ op: 'retry', text: gText(), engine: 'mt', ownerId: 'w-nobody', sessionId: 's-nobody', taskId: 'task-nobody', expectedCycleId: gA.body.cycleId, actionId: 'act-y' });
  ok(gNoTask.code === 409 && gHits.length === gCallsAfterA,
    'no live task means no retry and no test text upstream (completion gate: nothing outbound without a task)', { code: gNoTask.code, calls: gHits.length });
  gMode = 'ok';
  gStep(MT_BACKOFF_MS[0]);
  const gRetry = await gPost({ op: 'retry', text: gText(), engine: 'mt', ownerId: 'w-wait', sessionId: 's-wait', taskId: 'task-wait', expectedCycleId: gA.body.cycleId, actionId: 'act-1' });
  ok(gRetry.code === 200 && gRetry.body.status === 'result' && gRetry.body.cycleId !== gA.body.cycleId
    && gRetry.body.attempt === 1,
    'retrying the answered cycle starts a fresh one at round 1', { status: gRetry.body.status, cycle: gRetry.body.cycleId !== gA.body.cycleId, attempt: gRetry.body.attempt });
  const gCallsAfterRetry = gHits.length;
  const gReplay = await gPost({ op: 'retry', text: gText(), engine: 'mt', ownerId: 'w-wait', sessionId: 's-wait', taskId: 'task-wait', expectedCycleId: gA.body.cycleId, actionId: 'act-1' });
  ok(gReplay.code === gRetry.code && gReplay.body.status === gRetry.body.status && gHits.length === gCallsAfterRetry,
    'the same action id replays instead of opening a second cycle (no double charge per click)', { code: gReplay.code, calls: gHits.length });
  ok(mtRecoveryState().state === 'ready', 'a successful retry clears the fault cycle', mtRecoveryState().state);

  // healthy multi-window concurrency survives the budget (two slots, third is local busy)
  resetMtRecovery();
  cacheClear();
  gMode = { hang: true };
  const gFly = [1, 2].map((i) => gSend('fly' + i));
  await new Promise((r) => setTimeout(r, 40));
  const gThird = await gSend('fly3');
  ok(gThird.code === 429 && gThird.body.status === 'busy' && gThird.body.errorClass === 'busy',
    'a saturated gateway says local busy, never an upstream fault class', { code: gThird.code, body: gThird.body });
  gUnstick();
  const gFlying = await Promise.all(gFly);
  ok(gFlying.every((r) => r.code === 200 && r.body.status === 'result'),
    'the two healthy requests that were admitted still complete', gFlying.map((r) => r.code));
  ok(mtRecoveryState().state === 'ready' && mtRecoveryState().stats.cycles === 0,
    'healthy concurrency with a busy third never fabricates a fault cycle', mtRecoveryState());

  // cancel owns exactly one task, and retirement is sticky
  resetMtRecovery();
  cacheClear();
  const gKeep = gSend('keep');           // another window, in flight
  await new Promise((r) => setTimeout(r, 20));
  const gGone = gSend('gone');           // the one we retire
  await new Promise((r) => setTimeout(r, 20));
  const gCancel = await gPost({ op: 'cancel', ownerId: 'w-gone', sessionId: 's-gone', taskId: 'task-gone' });
  ok(gCancel.code === 200 && gCancel.body.status === 'cancelled', 'cancel answers the task it was given', { code: gCancel.code });
  gUnstick();                           // only the surviving window’s socket is still open
  const gGoneOut = await gGone.catch(() => ({ code: 0, body: null, torn: true }));
  const gKeepOut = await gKeep;
  ok(gKeepOut.code === 200 && gKeepOut.body.status === 'result',
    'cancelling window A never tears down window B’s in-flight round', { keep: gKeepOut.code, gone: gGoneOut.code });
  ok(gGoneOut.torn === true || gGoneOut.body?.status === 'cancelled',
    'the cancelled round ends as a cancel on its own socket', gGoneOut);
  const gResurrect = await gPost({ text: gText(), engine: 'mt', ownerId: 'w-gone', sessionId: 's-gone', taskId: 'task-gone' });
  ok(gResurrect.code === 409 && gResurrect.body.errorClass === 'retired',
    'a retired task cannot be resurrected by a late submit', { code: gResurrect.code, errorClass: gResurrect.body.errorClass });
  gMode = 'ok';
  const gSameNew = await gPost({ text: gText(), engine: 'mt', ownerId: 'w-gone', sessionId: 's-gone', taskId: 'task-gone-2' });
  ok(gSameNew.code === 200, 'the same window may still start a genuinely new task', { code: gSameNew.code });

  // malformed attribution never reaches the upstream
  const gBad = await gPost({ text: gText(), engine: 'mt', ownerId: 'evil owner', sessionId: 's', taskId: 't' });
  ok(gBad.code === 400 && gBad.body.errorClass === 'input', 'a malformed owner id is rejected at the gate', { code: gBad.code });
  const gBadOp = await gPost({ text: gText(), engine: 'mt', ownerId: 'w', sessionId: 's', taskId: 't', op: 'frobnicate' });
  ok(gBadOp.code === 200 || gBadOp.code === 429, 'an unknown op falls back to submit, never to cancel', { code: gBadOp.code });

  // the budget survives a replaced gateway config object
  const gBeforeCfg = mtRecoveryState().cycleId;
  gMode = { status: 503 };
  const gCycleAgain = await gSend('cfg');
  const gCycleId = gCycleAgain.body.cycleId;
  gwG.translate = { fetchImpl: gStub, allowMock: false };  // daemon pushed a new config
  const gAfterCfg = await gSend('cfg2');
  ok(gAfterCfg.body.cycleId === gCycleId && gAfterCfg.body.status === 'waiting'
    && mtRecoveryState().cycleId === gCycleId,
    'replacing the gateway config object cannot rebuild the recovery budget', { cycle: gAfterCfg.body.cycleId, before: gBeforeCfg });
  const gNoMock = await gPost({ text: 'mock off now', engine: 'mock', ownerId: 'w', sessionId: 's', taskId: 't' });
  ok(gNoMock.code === 403, 'the replaced config takes effect for its own policy', { code: gNoMock.code });

  await gwG.stop();
  setTranslateClock(null);
  resetMtRecovery();
  cacheClear();
  resetTranslateSticky();
}
/* ---- static wiring smoke ------------------------------------------------------ */
{
  console.log('static wiring:');
  const daemon = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
  ok(daemon.includes('zprism-thought-style'), 'daemon UNMOUNT sweeps thought style');
  ok(daemon.includes('credentials'), 'daemon wires GLM credentials');
  ok(daemon.includes('__zprismTestLease'), 'daemon honors short-lived page test lease');
  ok(daemon.includes('needPush') && daemon.includes('hasOmniMeta'), 'daemon skips redundant 3s omni/data push on steady-state pages');
  const v06 = readFileSync(join(APP_DIR, 'tools', 'uitest-v06.mjs'), 'utf8');
  ok(v06.includes('__zprismTestLease') && v06.includes('__zprism-thought-cache'), 'uitest-v06 isolates test lease and snapshots/restores thought cache');
  const boot = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
  ok(/PRISM_VERSION = '0\.(?:[89]|\d{2,})\.\d+'/.test(boot), 'payload version is >= 0.8.0');
  ok(boot.includes('thLastError'), 'payload exposes transport lastError diagnostic');
  ok(boot.includes('thoughtBuild()'), 'mount calls thoughtBuild');
  ok(boot.includes('#zprism-thought-style'), 'payload styles thought subtitle');
  ok(boot.includes('data-reasoning-streaming-text'), 'payload reads the real ticker anchor');
  ok(boot.includes('/api/translate'), 'payload posts to translate route');
  ok(boot.includes('__zp-th-cache') === false, 'no stray placeholder keys');
  const omni = readFileSync(join(APP_DIR, 'omni.mjs'), 'utf8');
  ok(omni.includes('/api/translate'), 'gateway exposes translate route');
  // pinned to the release that last touched the gateway surface (0.11.0 added
  // POST /api/sandbox-theme for event-driven sandbox theme sync); bump both
  // sides together on the next gateway change
  ok(/OMNI_GATEWAY_VERSION = '0\.11\.0'/.test(omni), 'gateway version bumped');
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
