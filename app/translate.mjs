// translate.mjs — thought-subtitle translation engines (v0.14.0).
// The renderer payload streams the host's live reasoning ticker to the local
// gateway (POST /api/translate); this module translates it engine-side so API
// keys never enter the page. Production engines:
//   mt  — free machine translation with 4-pass technical markdown masking,
//         placeholder integrity audit, and dual-channel sticky fallback:
//         Google GTX (POST) → Microsoft Edge free endpoint (no key, no quota);
//         never silently falls back to paid GLM.
//   glm — OpenAI-compatible chat completion against the coding-plan endpoint
//         using the same key the quota HUD already reads (thinking disabled,
//         optional contextPrev tail for terminology consistency).
//   mock — deterministic test engine, only served when allowMock is true.
// All network functions take an injectable fetch so the offline test suite
// never touches the network. No external deps.
import crypto from 'node:crypto';

export const TRANSLATE_VERSION = '0.14.0';
export const ENGINES = ['mt', 'glm', 'mock'];
export const MAX_TEXT_CHARS = 8000; // per-request guard (subtitles chunk at ~600)
export const MAX_INFLIGHT = 2; // gateway-wide translation concurrency
export const TRANSPORT_STICKY_MS = 10 * 60_000;

const GTX_URL = 'https://translate.googleapis.com/translate_a/single';
const EDGE_URL = 'https://edge.microsoft.com/translate/translatetext';
const GLM_URL = 'https://api.z.ai/api/coding/paas/v4/chat/completions';
const GLM_MODEL_DEFAULT = 'glm-5.3-flash';
const GTX_TIMEOUT_MS = 12_000;
const EDGE_TIMEOUT_MS = 12_000;
const GLM_TIMEOUT_MS = 30_000;

const cache = new Map(); // cacheKey -> translated (insertion-ordered LRU)
const CACHE_MAX = 2000;

let stickyTransport = null; // 'gtx' | 'edge' | null
let stickyUntil = 0;

export function resetTranslateSticky() {
  stickyTransport = null;
  stickyUntil = 0;
}

export function getTranslateSticky() {
  if (stickyTransport && Date.now() < stickyUntil) return stickyTransport;
  return null;
}

export function cacheKey(engine, target, text, contextPrev = '') {
  const prev = engine === 'glm' && typeof contextPrev === 'string' && contextPrev.trim()
    ? '|' + contextPrev.trim().slice(-400)
    : '';
  return engine + '|' + target + '|' + crypto.createHash('sha256').update(String(text || '') + prev, 'utf8').digest('hex').slice(0, 24);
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

/* ---- technical markdown masking & placeholder audit --------------------- */

function asciiDigits(s) {
  return String(s).replace(/[\uFF10-\uFF19]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

function mapOutsidePlaceholders(str, fn) {
  const re = /\{\{\d+\}\}/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(str)) !== null) {
    if (m.index > last) out += fn(str.slice(last, m.index));
    out += m[0];
    last = m.index + m[0].length;
  }
  if (last < str.length) out += fn(str.slice(last));
  return out;
}

function maskFencesAndRules(src, alloc) {
  const lines = [];
  let pos = 0;
  while (pos < src.length) {
    const nl = src.indexOf('\n', pos);
    if (nl < 0) {
      lines.push({ line: src.slice(pos), eol: '' });
      break;
    }
    const hasCr = nl > pos && src[nl - 1] === '\r';
    lines.push({
      line: src.slice(pos, hasCr ? nl - 1 : nl),
      eol: hasCr ? '\r\n' : '\n',
    });
    pos = nl + 1;
  }

  let out = '';
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceBuf = '';

  for (let i = 0; i < lines.length; i++) {
    const { line, eol } = lines[i];
    if (!inFence) {
      const open = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      // CommonMark: backtick fence info strings cannot contain backticks
      // (avoids mistaking single-line ```inline``` code for a fenced block).
      if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
        inFence = true;
        fenceChar = open[1][0];
        fenceLen = open[1].length;
        fenceBuf = line + eol;
        continue;
      }
      if (/^[ \t]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) {
        out += alloc(line) + eol;
        continue;
      }
      out += line + eol;
    } else {
      const close = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1][0] === fenceChar && close[1].length >= fenceLen) {
        fenceBuf += line;
        out += alloc(fenceBuf) + eol;
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
        fenceBuf = '';
      } else {
        fenceBuf += line + eol;
      }
    }
  }
  if (inFence && fenceBuf) {
    out += alloc(fenceBuf);
  }
  return out;
}

function maskInlineBackticks(src, alloc) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    if (src[i] === '{' && src[i + 1] === '{') {
      const pm = /^\{\{\d+\}\}/.exec(src.slice(i));
      if (pm) {
        out += pm[0];
        i += pm[0].length;
        continue;
      }
    }
    if (src[i] === '`') {
      let k = 0;
      while (i + k < src.length && src[i + k] === '`') k++;
      let j = i + k;
      let foundEnd = -1;
      while (j < src.length) {
        if (src[j] === '\n') {
          const nextBlank = src[j + 1] === '\n' || (src[j + 1] === '\r' && src[j + 2] === '\n');
          if (nextBlank) break;
        }
        if (src[j] === '`') {
          let m = 0;
          while (j + m < src.length && src[j + m] === '`') m++;
          if (m === k) {
            foundEnd = j + m;
            break;
          }
          j += m;
          continue;
        }
        j++;
      }
      if (foundEnd > 0) {
        out += alloc(src.slice(i, foundEnd));
        i = foundEnd;
        continue;
      }
      out += src.slice(i, i + k);
      i += k;
      continue;
    }
    out += src[i++];
  }
  return out;
}

function trimBalancedTrailing(raw) {
  let u = raw;
  const tokIdx = u.search(/\{\{\d+\}\}/);
  if (tokIdx > 0) u = u.slice(0, tokIdx);
  while (u.length > 0) {
    const last = u[u.length - 1];
    if (/[.,;:!?'"`。，；：！？、》」』】]/.test(last)) {
      u = u.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (u.match(/\(/g) || []).length;
      const closes = (u.match(/\)/g) || []).length;
      if (closes > opens) { u = u.slice(0, -1); continue; }
    }
    if (last === ']') {
      const opens = (u.match(/\[/g) || []).length;
      const closes = (u.match(/\]/g) || []).length;
      if (closes > opens) { u = u.slice(0, -1); continue; }
    }
    if (last === '}') {
      const opens = (u.match(/\{/g) || []).length;
      const closes = (u.match(/\}/g) || []).length;
      if (closes > opens) { u = u.slice(0, -1); continue; }
    }
    break;
  }
  return u;
}

function maskUrls(src, alloc) {
  return mapOutsidePlaceholders(src, (seg) =>
    seg.replace(/(?<![\w/])https?:\/\/[^\s<>"'`]+/gi, (match) => {
      const clean = trimBalancedTrailing(match);
      if (!clean || !/^https?:\/\/[^/\s?#]+/i.test(clean)) return match;
      return alloc(clean) + match.slice(clean.length);
    }),
  );
}

const KNOWN_ABS_ROOTS = new Set([
  'tmp', 'etc', 'var', 'usr', 'opt', 'dev', 'bin', 'sbin', 'home',
  'Users', 'Applications', 'Library', 'System', 'Volumes', 'root', 'proc', 'sys',
]);
const KNOWN_REL_ROOTS = new Set([
  'app', 'src', 'lib', 'docs', 'test', 'tests', 'tools', 'scripts',
  'config', 'dist', 'build', 'packages', 'node_modules', '.github', '.agents', '.gemini',
]);
const CODE_EXT_RE = /\.(?:mjs|cjs|js|jsx|ts|tsx|json|jsonl|md|mdx|yml|yaml|toml|sh|zsh|py|rb|go|rs|java|c|cpp|h|hpp|css|scss|html|sql|sqlite|db|plist|xml|txt|log|csv|tsv|env|lock)$/i;

function isPlausibleSlashPath(clean) {
  if (!clean) return false;
  if (clean.startsWith('~/') || clean.startsWith('./') || clean.startsWith('../')) return clean.length > 2;
  if (clean.startsWith('/')) {
    const parts = clean.slice(1).split('/').filter(Boolean);
    if (parts.length === 0) return false;
    if (parts.length >= 2) return true;
    return KNOWN_ABS_ROOTS.has(parts[0]) || CODE_EXT_RE.test(parts[0]);
  }
  const parts = clean.split('/').filter(Boolean);
  if (parts.length < 2) return false;
  if (parts.length >= 3) return true;
  return KNOWN_REL_ROOTS.has(parts[0]) || CODE_EXT_RE.test(parts[parts.length - 1]);
}

function maskPaths(src, alloc) {
  // 4a: rooted / relative / multi-segment slash paths
  let out = mapOutsidePlaceholders(src, (seg) =>
    seg.replace(/(?<![\w<./~-])(?:~\/|\.\.?\/|\/|\.?[A-Za-z0-9_-]+\/)[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*(?:[)\]}.,;:!?'"]*)?/g, (match) => {
      const clean = trimBalancedTrailing(match);
      if (!isPlausibleSlashPath(clean)) return match;
      return alloc(clean) + match.slice(clean.length);
    }),
  );
  // 4b: standalone common project filenames (e.g. boot.js, package.json)
  out = mapOutsidePlaceholders(out, (seg) =>
    seg.replace(/(?<![\w./~-])[A-Za-z0-9_.-]+\.(?:mjs|cjs|js|jsx|ts|tsx|json|jsonl|md|mdx|yml|yaml|toml|sh|zsh|py|rb|go|rs|java|c|cpp|h|hpp|css|scss|html|sql|sqlite|db|plist|xml|txt|log|csv|tsv|env|lock)\b/gi, (match) => {
      return alloc(match);
    }),
  );
  return out;
}

/**
 * 4-pass conflict-free technical markdown masking:
 *   1. Fenced code blocks (``` / ~~~, CRLF-safe) + horizontal rules
 *   2. Inline backtick code spans
 *   3. HTTP/HTTPS URLs (balanced parentheses/brackets)
 *   4. POSIX absolute/relative paths & project filenames
 * Pre-scans existing {{n}} placeholders so newly issued IDs never collide.
 */
export function maskTechnicalMarkdown(text) {
  const s = String(text || '');
  const usedIds = new Set();
  for (const m of s.matchAll(/[{｛]\s*[{｛]\s*([0-9\uFF10-\uFF19]+)\s*[}｝]\s*[}｝]/g)) {
    usedIds.add(Number(asciiDigits(m[1])));
  }
  let nextId = 0;
  const tokens = [];
  const alloc = (raw) => {
    while (usedIds.has(nextId)) nextId++;
    const id = nextId++;
    usedIds.add(id);
    const placeholder = `{{${id}}}`;
    tokens.push({ id, placeholder, raw });
    return placeholder;
  };

  let out = maskFencesAndRules(s, alloc);
  out = maskInlineBackticks(out, alloc);
  out = maskUrls(out, alloc);
  out = maskPaths(out, alloc);
  return { text: out, tokens };
}

/**
 * Restore placeholders emitted by maskTechnicalMarkdown, tolerating MT spacing
 * and fullwidth brace drift ({ { 0 } }, ｛｛0｝｝), and audit completeness.
 */
export function unmaskTechnicalMarkdown(text, tokens = []) {
  const s = String(text || '');
  const byId = new Map();
  const list = [];
  if (Array.isArray(tokens)) {
    for (const item of tokens) {
      if (item && typeof item.id === 'number' && typeof item.raw === 'string') {
        byId.set(item.id, item.raw);
        list.push(item.id);
      }
    }
  } else if (tokens && typeof tokens === 'object') {
    for (const [k, v] of Object.entries(tokens)) {
      const id = Number(k);
      if (Number.isFinite(id) && typeof v === 'string') {
        byId.set(id, v);
        list.push(id);
      }
    }
  }
  if (!byId.size) return { text: s, ok: true, missing: [] };

  const found = new Set();
  const restored = s.replace(/[{｛]\s*[{｛]\s*([0-9\uFF10-\uFF19]+)\s*[}｝]\s*[}｝]/g, (full, rawId) => {
    const id = Number(asciiDigits(rawId));
    if (!byId.has(id)) return full;
    found.add(id);
    return byId.get(id);
  });
  const missing = list.filter((id) => !found.has(id));
  return { text: restored, ok: missing.length === 0, missing };
}

/* ---- pure helpers (unit-tested offline) --------------------------------- */

/* Raw CJK share of visible chars (kept for diagnostics and unit compat). */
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

/* Prose-only target-language skip gate: masks code/URLs/paths and strips
 * {{n}} placeholders + 2-6 char uppercase acronyms before counting
 * \p{Script=Han}. For Chinese targets, rejects Japanese kana / Korean hangul
 * text so JA/KO reasoning is never skipped as "already Chinese". */
export function shouldSkipTranslation(text, target = 'zh-CN', threshold = 0.3) {
  const s = String(text || '');
  if (!s.trim()) return false;
  if (!/^zh\b/i.test(String(target || 'zh-CN').trim())) return false;

  const masked = maskTechnicalMarkdown(s).text;
  const prose = masked
    .replace(/\{\{\d+\}\}/g, ' ')
    .replace(/\b[A-Z][A-Z0-9]{1,5}\b/g, ' ');

  let han = 0;
  let kana = 0;
  let hangul = 0;
  let total = 0;
  for (const ch of prose) {
    if (/\s/.test(ch)) continue;
    total++;
    if (/\p{Script=Han}/u.test(ch)) han++;
    else if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)) kana++;
    else if (/\p{Script=Hangul}/u.test(ch)) hangul++;
  }
  if (!total || !han) return false;
  const nonZh = kana + hangul;
  if (nonZh > 0 && (nonZh / total >= 0.1 || (nonZh >= 2 && nonZh / Math.max(1, han + nonZh) >= 0.15))) {
    return false;
  }
  return (han / total) >= threshold;
}

export function isMostlyCjk(text, threshold = 0.3) {
  return shouldSkipTranslation(text, 'zh-CN', threshold);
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

/* Edge reply shape: [{ detectedLanguage, translations: [{ text, to }] }, ...] */
export function parseEdgeResponse(body) {
  let data;
  try { data = JSON.parse(body); } catch { return null; }
  if (!Array.isArray(data) || !data.length) return null;
  let out = '';
  for (const item of data) {
    const tr = item && Array.isArray(item.translations) && item.translations[0];
    if (tr && typeof tr.text === 'string') out += tr.text;
  }
  return out || null;
}

/* Compute index ranges [start, end) that must never be split internally:
 * fenced code blocks and {{n}} placeholders. */
function protectedRanges(s) {
  const ranges = [];
  let pos = 0;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceStart = 0;
  while (pos < s.length) {
    const nl = s.indexOf('\n', pos);
    const lineEnd = nl < 0 ? s.length : (nl > pos && s[nl - 1] === '\r' ? nl - 1 : nl);
    const stepEnd = nl < 0 ? s.length : nl + 1;
    const line = s.slice(pos, lineEnd);
    if (!inFence) {
      const open = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
        inFence = true;
        fenceChar = open[1][0];
        fenceLen = open[1].length;
        fenceStart = pos;
      }
    } else {
      const close = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1][0] === fenceChar && close[1].length >= fenceLen) {
        ranges.push([fenceStart, stepEnd]);
        inFence = false;
      }
    }
    pos = stepEnd;
  }
  if (inFence) ranges.push([fenceStart, s.length]);

  for (const m of s.matchAll(/\{\{\d+\}\}/g)) {
    ranges.push([m.index, m.index + m[0].length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  return ranges;
}

function insideProtected(pos, ranges) {
  for (let i = 0; i < ranges.length; i++) {
    const [a, b] = ranges[i];
    if (pos < a) return false;
    if (pos >= a && pos < b) return true;
  }
  return false;
}

function strictlyInsideProtected(cutPos, ranges) {
  for (let i = 0; i < ranges.length; i++) {
    const [a, b] = ranges[i];
    if (cutPos <= a) return false;
    if (cutPos > a && cutPos < b) return true;
  }
  return false;
}

/* Split accumulated ticker text into sentence-boundary chunks ≤ maxChars,
 * never cutting inside a fenced code block or {{n}} placeholder. */
export function sentenceCut(text, maxChars = 600, force = false) {
  const s = String(text || '');
  const ranges = protectedRanges(s);
  const enders = /[.!?。!?;;\n]/;
  let cut = 0;
  for (let i = 0; i < s.length; i++) {
    if (i - cut >= maxChars) break;
    if (insideProtected(i, ranges)) continue;
    if (enders.test(s[i]) && !strictlyInsideProtected(i + 1, ranges)) cut = i + 1;
  }
  if (force && cut < s.length) cut = s.length;
  return cut;
}

/* Full-text safe chunker (reserved primitive for full thought translation):
 * splits into chunks ≤ maxChars while keeping fenced code blocks and {{n}}
 * placeholders intact (an oversized fenced block stays atomic as one chunk). */
export function splitSafeChunks(text, maxChars = 600) {
  const s = String(text || '');
  if (!s) return [];
  const ranges = protectedRanges(s);
  const chunks = [];
  let start = 0;
  while (start < s.length) {
    if (s.length - start <= maxChars) {
      chunks.push(s.slice(start));
      break;
    }
    const limit = start + maxChars;
    let best = -1;
    // If limit lands inside a protected span, either cut before it or include the whole span.
    let spanAtLimit = null;
    for (const [a, b] of ranges) {
      if (limit > a && limit < b) { spanAtLimit = [a, b]; break; }
    }
    if (spanAtLimit) {
      if (spanAtLimit[0] > start) {
        best = spanAtLimit[0];
      } else {
        // Atomic oversized block starting at `start`: emit whole block intact.
        chunks.push(s.slice(start, spanAtLimit[1]));
        start = spanAtLimit[1];
        continue;
      }
    } else {
      const sliceEnd = limit;
      // Prefer paragraph break, then sentence/newline break, then space, all outside protected spans.
      for (let i = sliceEnd; i > start; i--) {
        if (strictlyInsideProtected(i, ranges)) continue;
        if (s[i - 1] === '\n' && s[i - 2] === '\n') { best = i; break; }
      }
      if (best < 0) {
        for (let i = sliceEnd; i > start; i--) {
          if (strictlyInsideProtected(i, ranges)) continue;
          if (/[.!?。！？;\n]/.test(s[i - 1])) { best = i; break; }
        }
      }
      if (best < 0) {
        for (let i = sliceEnd; i > start; i--) {
          if (strictlyInsideProtected(i, ranges)) continue;
          if (/\s/.test(s[i - 1])) { best = i; break; }
        }
      }
      if (best < 0) best = sliceEnd;
    }
    chunks.push(s.slice(start, best));
    start = best;
  }
  return chunks;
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
  const url = GTX_URL + '?client=gtx&sl=auto&tl=' + encodeURIComponent(target) + '&dt=t';
  const res = await withTimeout(fetchImpl, url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) zcode-prism-gateway',
    },
    body: 'q=' + encodeURIComponent(String(text || '')),
  }, GTX_TIMEOUT_MS);
  if (!res.ok) throw new Error('gtx HTTP ' + res.status);
  const parsed = parseGtxResponse(await res.text());
  if (!parsed) throw new Error('gtx parse failed');
  return parsed;
}

function toEdgeTarget(target) {
  const t = String(target || 'zh-CN').trim();
  if (/^zh(?:[-_]?(?:cn|hans|chs|sg))?$/i.test(t)) return 'zh-Hans';
  if (/^zh[-_]?(?:tw|hk|mo|hant|cht)$/i.test(t)) return 'zh-Hant';
  return t;
}

export async function translateWithEdge(text, target, fetchImpl = globalThis.fetch) {
  const to = toEdgeTarget(target);
  const url = `${EDGE_URL}?from=&to=${encodeURIComponent(to)}&isEnterpriseClient=false`;
  const res = await withTimeout(fetchImpl, url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) zcode-prism-gateway',
    },
    body: JSON.stringify([String(text || '')]),
  }, EDGE_TIMEOUT_MS);
  if (!res.ok) throw new Error('edge HTTP ' + res.status);
  const parsed = parseEdgeResponse(await res.text());
  if (!parsed) throw new Error('edge parse failed');
  return parsed;
}

const GLM_SYSTEM = '你是翻译引擎。把用户发来的文本忠实翻译成目标语言,只输出译文本身,不要任何解释、前缀或引号。' +
  '文本是 AI 的思考过程:保留代码、文件路径、URL、命令与专有名词原样;语气保持第一人称、口语化。';

export async function translateWithGlm(text, target, { apiKey, model, contextPrev, fetchImpl = globalThis.fetch } = {}) {
  if (!apiKey) { const e = new Error('glm engine: no apiKey'); e.statusCode = 400; throw e; }
  const langName = target === 'zh-CN' || target === 'zh' ? '中文(简体)' : target;
  let sys = GLM_SYSTEM + '目标语言:' + langName;
  if (typeof contextPrev === 'string' && contextPrev.trim()) {
    sys += '\n参考前文（仅供术语与语境连贯，勿翻译或复述）：\n' + contextPrev.trim().slice(-400);
  }
  const res = await withTimeout(fetchImpl, GLM_URL, {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model || GLM_MODEL_DEFAULT,
      messages: [
        { role: 'system', content: sys },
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

async function translateFreeMt(text, target, fetchImpl) {
  const mask = maskTechnicalMarkdown(text);
  const pref = getTranslateSticky();
  const order = pref === 'edge' ? ['edge', 'gtx'] : ['gtx', 'edge'];
  let lastErr = null;
  for (const transport of order) {
    try {
      const raw = transport === 'gtx'
        ? await translateWithGtx(mask.text, target, fetchImpl)
        : await translateWithEdge(mask.text, target, fetchImpl);
      const audit = unmaskTechnicalMarkdown(raw, mask.tokens);
      if (!audit.ok) {
        lastErr = new Error(`${transport} placeholder integrity failed (missing: ${audit.missing.join(',')})`);
        continue;
      }
      stickyTransport = transport;
      stickyUntil = Date.now() + TRANSPORT_STICKY_MS;
      return { translated: audit.text, transport };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('all free MT transports failed');
}

/* Engine dispatch + cache. Returns { translated, engine, cached, skipped }.
 * throws {statusCode} on bad input; network errors propagate (gateway maps
 * them to 502 so the page can back off without a retry storm). */
export async function translateText(opts = {}) {
  const text = String(opts.text || '');
  const target = String(opts.target || 'zh-CN');
  const engine = ENGINES.includes(opts.engine) ? opts.engine : 'mt';
  const contextPrev = typeof opts.contextPrev === 'string' ? opts.contextPrev : '';
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (!text.trim()) { const e = new Error('Empty text'); e.statusCode = 400; throw e; }
  if (text.length > MAX_TEXT_CHARS) { const e = new Error('Text too long'); e.statusCode = 400; throw e; }

  if (engine === 'mock') {
    if (!opts.allowMock) { const e = new Error('mock engine disabled'); e.statusCode = 403; throw e; }
    return { translated: '译:' + text, engine, cached: false, skipped: false };
  }
  if (shouldSkipTranslation(text, target)) {
    return { translated: text, engine, cached: false, skipped: true };
  }
  const k = cacheKey(engine, target, text, contextPrev);
  const hit = cacheGet(k);
  if (hit !== undefined) return { translated: hit, engine, cached: true, skipped: false };

  let out;
  if (engine === 'glm') {
    out = await translateWithGlm(text, target, {
      apiKey: opts.glmApiKey,
      model: opts.glmModel || GLM_MODEL_DEFAULT,
      contextPrev,
      fetchImpl,
    });
  } else {
    const res = await translateFreeMt(text, target, fetchImpl);
    out = res.translated;
  }
  cacheSet(k, out);
  return { translated: out, engine, cached: false, skipped: false };
}
