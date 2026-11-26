// translate.mjs — thought-subtitle translation engines (v0.6).
// The renderer payload streams the host's live reasoning ticker to the local
// gateway (POST /api/translate); this module translates it engine-side so API
// keys never enter the page. Two production engines:
//   mt  — free machine translation via translate.googleapis.com gtx endpoint
//         (no key, no quota); glm — OpenAI-compatible chat completion against
//         the coding-plan endpoint using the same key the quota HUD already
//         reads (thinking disabled so translation doesn't burn reasoning
//         tokens). "mock" is a deterministic test engine, only served when
//         the gateway was constructed with allowMock.
// All network functions take an injectable fetch so the offline test suite
// never touches the network. No external deps.
import crypto from 'node:crypto';

export const TRANSLATE_VERSION = '0.6.0';
export const ENGINES = ['mt', 'glm', 'mock'];
export const MAX_TEXT_CHARS = 8000; // per-request guard (subtitles chunk at ~600)
export const MAX_INFLIGHT = 2; // gateway-wide translation concurrency

const GTX_URL = 'https://translate.googleapis.com/translate_a/single';
const GLM_URL = 'https://api.z.ai/api/coding/paas/v4/chat/completions';
const GLM_MODEL_DEFAULT = 'glm-5.3-flash';
const GTX_TIMEOUT_MS = 12_000;
const GLM_TIMEOUT_MS = 30_000;

const cache = new Map(); // cacheKey -> translated (insertion-ordered LRU)
const CACHE_MAX = 2000;

export function cacheKey(engine, target, text) {
  return engine + '|' + target + '|' + crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex').slice(0, 24);
}

function cacheGet(k) {
  const v = cache.get(k);
  if (v === undefined) return undefined;
  cache.delete(k);
  cache.set(k, v); // refresh recency
  return v;
}
function cacheSet(k, v) {
  cache.set(k, v);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}
export function cacheClear() { cache.clear(); }
export function cacheStats() { return { entries: cache.size, max: CACHE_MAX }; }

/* ---- pure helpers (unit-tested offline) --------------------------------- */

/* CJK share of visible chars; subtitles skip translation when the thinking
 * is already in the target language (zero requests, zero noise). */
export function cjkRatio(text) {
  const s = String(text || '');
  let cjk = 0, total = 0;
  for (const ch of s) {
    if (/\s/.test(ch)) continue;
    total++;
    const c = ch.codePointAt(0);
    if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) ||
        (c >= 0x3040 && c <= 0x30ff) || (c >= 0xac00 && c <= 0xd7af)) cjk++;
  }
  return total ? cjk / total : 0;
}
export function isMostlyCjk(text, threshold = 0.3) {
  return cjkRatio(text) >= threshold;
}

/* gtx reply shape: [[["译文","源",null,...],["…","…",null,...]], null, "en", ...]
 * sentences arrive pre-split; join the first column. */
export function parseGtxResponse(body) {
  let data;
  try { data = JSON.parse(body); } catch { return null; }
  if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
  let out = '';
  for (const seg of data[0]) {
    if (Array.isArray(seg) && typeof seg[0] === 'string') out += seg[0];
  }
  return out || null;
}

/* Split accumulated ticker text into sentence-boundary chunks ≤ maxChars
 * (subtitles translate in order; a chunk boundary always lands after a
 * terminator so each request carries complete thoughts). Returns the index
 * one past the last char that forms clean chunks (the caller keeps the
 * remainder buffered); with force=true everything is consumable. */
export function sentenceCut(text, maxChars = 600, force = false) {
  const s = String(text || '');
  const enders = /[.!?。!?;;\n]/;
  let cut = 0;
  for (let i = 0; i < s.length; i++) {
    if (i - cut >= maxChars) break;
    if (enders.test(s[i])) cut = i + 1;
  }
  if (force && cut < s.length) cut = s.length;
  return cut;
}

/* ---- engines ------------------------------------------------------------ */

async function withTimeout(fetchImpl, url, opts, ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetchImpl(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function translateWithGtx(text, target, fetchImpl = globalThis.fetch) {
  const url = GTX_URL + '?client=gtx&sl=auto&tl=' + encodeURIComponent(target) +
    '&dt=t&q=' + encodeURIComponent(String(text || ''));
  const res = await withTimeout(fetchImpl, url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) zcode-prism-gateway' },
  }, GTX_TIMEOUT_MS);
  if (!res.ok) throw new Error('gtx HTTP ' + res.status);
  const parsed = parseGtxResponse(await res.text());
  if (!parsed) throw new Error('gtx parse failed');
  return parsed;
}

const GLM_SYSTEM = '你是翻译引擎。把用户发来的文本忠实翻译成目标语言,只输出译文本身,不要任何解释、前缀或引号。' +
  '文本是 AI 的思考过程:保留代码、文件路径、URL、命令与专有名词原样;语气保持第一人称、口语化。';

export async function translateWithGlm(text, target, { apiKey, model, fetchImpl = globalThis.fetch } = {}) {
  if (!apiKey) { const e = new Error('glm engine: no apiKey'); e.statusCode = 400; throw e; }
  const langName = target === 'zh-CN' || target === 'zh' ? '中文(简体)' : target;
  const res = await withTimeout(fetchImpl, GLM_URL, {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model || GLM_MODEL_DEFAULT,
      messages: [
        { role: 'system', content: GLM_SYSTEM + '目标语言:' + langName },
        { role: 'user', content: String(text || '') },
      ],
      // translation must not think: reasoning here would burn plan quota for nothing
      thinking: { type: 'disabled' },
      temperature: 0.1,
      max_tokens: 4096,
      stream: false,
    }),
  }, GLM_TIMEOUT_MS);
  if (!res.ok) {
    let detail = '';
    try { detail = String((await res.text()) || '').slice(0, 200); } catch {}
    throw new Error('glm HTTP ' + res.status + (detail ? ' ' + detail : ''));
  }
  const data = await res.json();
  const out = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  const clean = typeof out === 'string' ? out.trim() : '';
  if (!clean) throw new Error('glm empty completion');
  return clean;
}

/* Engine dispatch + cache. Returns { translated, engine, cached, skipped }.
 * throws {statusCode} on bad input; network errors propagate (gateway maps
 * them to 502 so the page can back off without a retry storm). */
export async function translateText(opts = {}) {
  const text = String(opts.text || '');
  const target = String(opts.target || 'zh-CN');
  const engine = ENGINES.includes(opts.engine) ? opts.engine : 'mt';
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (!text.trim()) { const e = new Error('Empty text'); e.statusCode = 400; throw e; }
  if (text.length > MAX_TEXT_CHARS) { const e = new Error('Text too long'); e.statusCode = 400; throw e; }

  if (engine === 'mock') {
    if (!opts.allowMock) { const e = new Error('mock engine disabled'); e.statusCode = 403; throw e; }
    return { translated: '译:' + text, engine, cached: false, skipped: false };
  }
  if (isMostlyCjk(text)) {
    return { translated: text, engine, cached: false, skipped: true };
  }
  const k = cacheKey(engine, target, text);
  const hit = cacheGet(k);
  if (hit !== undefined) return { translated: hit, engine, cached: true, skipped: false };

  let out;
  if (engine === 'glm') {
    out = await translateWithGlm(text, target, {
      apiKey: opts.glmApiKey, model: opts.glmModel || GLM_MODEL_DEFAULT, fetchImpl,
    });
  } else {
    out = await translateWithGtx(text, target, fetchImpl);
  }
  cacheSet(k, out);
  return { translated: out, engine, cached: false, skipped: false };
}
