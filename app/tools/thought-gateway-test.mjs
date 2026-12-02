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
} from '../translate.mjs';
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
  // pinned to the release that last touched the gateway surface (0.10.0 added
  // GET /open-with/apps and POST /open-with); bump both sides together on the next gateway change
  ok(/OMNI_GATEWAY_VERSION = '0\.10\.0'/.test(omni), 'gateway version bumped');
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
