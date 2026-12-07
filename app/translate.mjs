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

/* ---- shared request guards: deadlines cover the body, cancels reach out -- */

const MAX_RETRY_AFTER_MS = 5 * 60_000; // a hostile header must not park a round forever

function abortError() {
  return Object.assign(new Error('Translation cancelled'), { name: 'AbortError', errorClass: 'cancelled' });
}

function timeoutError(ms) {
  return Object.assign(new Error('Translation timed out after ' + ms + 'ms'), {
    name: 'TimeoutError', errorClass: 'timeout', retryAfterMs: null,
  });
}

/* Controlled error taxonomy for the page: a class the renderer can act on,
 * never the upstream's own prose, which can carry key fragments and local paths. */
function httpError(what, status, res) {
  const e = new Error(what + ' HTTP ' + status);
  e.statusCode = status;
  e.errorClass = status === 429 ? 'rate-limit'
    : status === 401 || status === 403 ? 'auth'
    : status >= 500 ? 'server'
    : 'incompatible';
  /* Retry-After is read for every class that carries it: a 503 answering
   * "come back in 30s" loses its service-mandated wait if only the 429 branch
   * parses the header (吸收计划 §4.2 — wait the later of the local backoff and
   * the service requirement). */
  e.retryAfterMs = retryAfterMs(res && res.headers);
  return e;
}

/* Retry-After as either delta-seconds or an HTTP-date, clamped into a local
 * wait. Only ever pushes the next attempt later — never an early retry. */
function retryAfterMs(headers) {
  let raw = null;
  try { raw = headers && typeof headers.get === 'function' ? headers.get('Retry-After') : null; } catch { /* stubbed headers */ }
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Math.min(MAX_RETRY_AFTER_MS, Number(s) * 1000);
  const at = Date.parse(s);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, Math.min(MAX_RETRY_AFTER_MS, at - Date.now()));
}

/* The window runs to `ms` from the moment the attempt starts and stays armed
 * across the body read: the historical version cleared its timer as soon as
 * the headers arrived, so a stalled or truncated response could hold a round
 * open indefinitely, and a cancelled task kept burning upstream quota. The
 * caller's signal is composed in, so one abort tears down whatever candidate
 * is in flight instead of only the one this wrapper started. */
async function withTimeout(fetchImpl, url, opts, ms, label) {
  const caller = opts && opts.signal;
  if (caller && caller.aborted) throw abortError();
  const ctrl = new AbortController();
  const deadline = Date.now() + ms;
  let timer = 0;
  let onCallerAbort = null;
  const clearTimer = () => { if (timer) { clearTimeout(timer); timer = 0; } };
  /* Only the terminal points drop the caller's listener: the body read re-arms
   * the same deadline, and a cancel arriving mid-body is the case that must
   * still tear the request down. */
  const release = () => {
    clearTimer();
    if (onCallerAbort && caller) { caller.removeEventListener('abort', onCallerAbort); onCallerAbort = null; }
  };
  const arm = () => {
    const left = deadline - Date.now();
    if (left <= 0) { ctrl.abort(); return 0; }
    clearTimer();
    timer = setTimeout(() => ctrl.abort(), left);
    return left;
  };
  if (caller) {
    onCallerAbort = () => ctrl.abort();
    caller.addEventListener('abort', onCallerAbort, { once: true });
  }
  if (arm() === 0) { release(); throw timeoutError(ms); }
  let res;
  try {
    res = await fetchImpl(url, { ...opts, signal: ctrl.signal });
  } catch (e) {
    release();
    // a raw AbortError from our own composed controller would otherwise be
    // tallied as a channel failure; a cancel is never a fault
    if (caller && caller.aborted) throw abortError();
    if (ctrl.signal.aborted) throw timeoutError(ms);
    throw e;
  }
  if (res && res.ok !== true) {
    release();
    const status = Number(res.status) || 0;
    // a rejected body must never be handed toward the page, even unread
    try { if (res.body && typeof res.body.cancel === 'function') res.body.cancel(); } catch { /* already torn down */ }
    throw httpError(label || 'transport', status, res);
  }
  /* Body readers inherit the remaining window, so the whole attempt — headers,
   * payload, and parse — is bounded by the one deadline. */
  const read = (fn) => () => {
    if (caller && caller.aborted) { ctrl.abort(); release(); return Promise.reject(abortError()); }
    if (arm() === 0) { release(); return Promise.reject(timeoutError(ms)); }
    let p;
    try {
      p = Promise.resolve(typeof res[fn] === 'function' ? res[fn]() : res[fn]);
    } catch (e) {
      release();
      return Promise.reject(e);
    }
    return p.then(
      (v) => {
        release();
        if (caller && caller.aborted) throw abortError();
        if (ctrl.signal.aborted) throw timeoutError(ms);
        return v;
      },
      (e) => {
        release();
        if (caller && caller.aborted) throw abortError();
        if (ctrl.signal.aborted) throw timeoutError(ms);
        throw e;
      },
    );
  };
  const guarded = {};
  for (const k of ['ok', 'status', 'statusText', 'url', 'headers']) {
    if (res && res[k] !== undefined) guarded[k] = res[k];
  }
  guarded.text = read('text');
  guarded.json = read('json');
  return guarded;
}

export async function translateWithGtx(text, target, fetchImpl = globalThis.fetch, signal = undefined, timeoutMs = GTX_TIMEOUT_MS) {
  const url = GTX_URL + '?client=gtx&sl=auto&tl=' + encodeURIComponent(target) + '&dt=t';
  const res = await withTimeout(fetchImpl, url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) zcode-prism-gateway',
    },
    body: 'q=' + encodeURIComponent(String(text || '')),
    signal,
  }, timeoutMs, 'gtx');
  const parsed = parseGtxResponse(await res.text());
  if (!parsed) throw Object.assign(new Error('gtx parse failed'), { errorClass: 'parse' });
  return parsed;
}

function toEdgeTarget(target) {
  const t = String(target || 'zh-CN').trim();
  if (/^zh(?:[-_]?(?:cn|hans|chs|sg))?$/i.test(t)) return 'zh-Hans';
  if (/^zh[-_]?(?:tw|hk|mo|hant|cht)$/i.test(t)) return 'zh-Hant';
  return t;
}

export async function translateWithEdge(text, target, fetchImpl = globalThis.fetch, signal = undefined, timeoutMs = EDGE_TIMEOUT_MS) {
  const to = toEdgeTarget(target);
  const url = `${EDGE_URL}?from=&to=${encodeURIComponent(to)}&isEnterpriseClient=false`;
  const res = await withTimeout(fetchImpl, url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) zcode-prism-gateway',
    },
    body: JSON.stringify([String(text || '')]),
    signal,
  }, timeoutMs, 'edge');
  const parsed = parseEdgeResponse(await res.text());
  if (!parsed) throw Object.assign(new Error('edge parse failed'), { errorClass: 'parse' });
  return parsed;
}

const GLM_SYSTEM = '你是翻译引擎。把用户发来的文本忠实翻译成目标语言,只输出译文本身,不要任何解释、前缀或引号。' +
  '文本是 AI 的思考过程:保留代码、文件路径、URL、命令与专有名词原样;语气保持第一人称、口语化。';

export async function translateWithGlm(text, target, { apiKey, model, contextPrev, fetchImpl = globalThis.fetch, signal } = {}) {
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
    signal,
  }, GLM_TIMEOUT_MS, 'glm');
  const data = await res.json();
  const out = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  const clean = typeof out === 'string' ? out.trim() : '';
  if (!clean) throw Object.assign(new Error('glm empty completion'), { errorClass: 'parse' });
  return clean;
}

async function translateFreeMt(text, target, fetchImpl, signal, plan = null) {
  const mask = maskTechnicalMarkdown(text);
  const pref = getTranslateSticky();
  const order = plan && plan.order && plan.order.length
    ? plan.order
    : (pref === 'edge' ? ['edge', 'gtx'] : ['gtx', 'edge']);
  let lastErr = null;
  for (const transport of order) {
    /* A cancelled task stops here: falling through to the next candidate would
     * keep spending upstream quota for text nobody is going to read. */
    if (signal && signal.aborted) throw abortError();
    if (plan) {
      /* A managed round never starts a candidate it cannot finish inside the
       * round: the deadline is the earlier of the 25s window and the 120s cycle.
       * Whatever already failed in this round stays the reported class, so a
       * round eaten by slow candidates still tallies as that channel fault. */
      if (clockFn() >= plan.hardAt) {
        if (lastErr) throw lastErr;
        throw Object.assign(timeoutError(MT_ROUND_MS), { errorScope: 'round' });
      }
      const parked = candBlocks.get(transport);
      if (parked && parked.untilMs > clockFn()) continue;
    }
    const cap = transport === 'gtx' ? GTX_TIMEOUT_MS : EDGE_TIMEOUT_MS;
    const ms = plan ? Math.min(cap, plan.hardAt - clockFn()) : cap;
    if (plan) { plan.calls.push(transport); mtCounters.outbound++; }
    try {
      const raw = transport === 'gtx'
        ? await translateWithGtx(mask.text, target, fetchImpl, signal, ms)
        : await translateWithEdge(mask.text, target, fetchImpl, signal, ms);
      const audit = unmaskTechnicalMarkdown(raw, mask.tokens);
      if (!audit.ok) {
        // one segment's masking problem is an input failure, not a dead channel
        lastErr = Object.assign(new Error(`${transport} placeholder integrity failed (missing: ${audit.missing.length})`), { errorClass: 'input' });
        continue;
      }
      stickyTransport = transport;
      stickyUntil = Date.now() + TRANSPORT_STICKY_MS;
      return { translated: audit.text, transport };
    } catch (e) {
      if (signal && signal.aborted) throw e; // a cancel is not a channel failure
      if (plan) parkCandidateFromError(transport, e);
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
  const signal = opts.signal && typeof opts.signal.addEventListener === 'function' ? opts.signal : undefined;
  if (signal && signal.aborted) { const e = new Error('Translation cancelled'); e.name = 'AbortError'; e.errorClass = 'cancelled'; throw e; }
  if (!text.trim()) { const e = new Error('Empty text'); e.statusCode = 400; e.errorClass = 'input'; throw e; }
  if (text.length > MAX_TEXT_CHARS) { const e = new Error('Text too long'); e.statusCode = 400; e.errorClass = 'input'; throw e; }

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

  if (signal && signal.aborted) throw abortError();
  let out;
  if (engine === 'glm') {
    out = await translateWithGlm(text, target, {
      apiKey: opts.glmApiKey,
      model: opts.glmModel || GLM_MODEL_DEFAULT,
      contextPrev,
      fetchImpl,
      signal,
    });
  } else {
    const res = await translateFreeMt(text, target, fetchImpl, signal);
    out = res.translated;
  }
  cacheSet(k, out);
  return { translated: out, engine, cached: false, skipped: false };
}

/* ── Shared free-MT recovery budget ────────────────────────────────────
 * One recovery budget per daemon process, owned by this module rather than by
 * the gateway config object or any page: a second window, a new session or a
 * replaced `this.translate` must not mint a second set of retries. Channel
 * state (the cycle plus the per-candidate park list) is kept separate from task
 * state, which the gateway owns; nothing here stores source text.
 */

export const MT_ROUND_MS = 25_000;      // one round: fallbacks + body + parse
export const MT_CYCLE_MS = 120_000;     // the cycle, counted from the first attempt
export const MT_MAX_ROUNDS = 4;         // initial attempt + at most 3 retries
export const MT_BACKOFF_MS = [2_000, 4_000, 8_000];
const MT_SHIELD_MS = MAX_RETRY_AFTER_MS; // a deterministic fault parks its candidate

/* Every deadline below is absolute in this unit, so a suite can step a clock
 * instead of sleeping through 2/4/8s waits and a 120s cycle. */
let clockFn = () => Date.now();
export function setTranslateClock(fn) { clockFn = typeof fn === 'function' ? fn : (() => Date.now()); }
export function translateNowMs() { return clockFn(); }

let cycle = null;               // active recovery cycle; null while the channel is ready
let cycleSeq = 0;
let ticketSeq = 0;
const liveTickets = new Set();  // dispatched attempts, healthy first attempts included
const candBlocks = new Map();   // transport -> { untilMs, reason }
const mtCounters = {
  cycles: 0, rounds: 0, outbound: 0, successes: 0, waveSuccesses: 0, failures: 0,
  cancels: 0, merges: 0, waits: 0, blocked: 0, exhausted: 0, stale: 0, taskErrors: 0,
};

/* Test seam only: production never clears a failure budget, or every reload
 * would buy a fresh set of retries. */
export function resetMtRecovery() {
  cycle = null;
  liveTickets.clear();
  candBlocks.clear();
  for (const k of Object.keys(mtCounters)) mtCounters[k] = 0;
}

function pruneParked(now) {
  for (const [t, b] of candBlocks) if (b.untilMs <= now) candBlocks.delete(t);
}

/* Sticky order first, parked candidates split out so a throttled candidate can
 * be skipped without serialising the healthy one. */
function mtOrder(now) {
  pruneParked(now);
  const all = getTranslateSticky() === 'edge' ? ['edge', 'gtx'] : ['gtx', 'edge'];
  const order = [];
  const parked = [];
  let soonest = 0;
  for (const t of all) {
    const b = candBlocks.get(t);
    if (b) {
      parked.push({ transport: t, reason: b.reason, waitMs: b.untilMs - now });
      soonest = soonest ? Math.min(soonest, b.untilMs) : b.untilMs;
    } else order.push(t);
  }
  return { order, parked, soonest };
}

function parkCandidate(transport, ms, reason) {
  const wait = Number.isFinite(ms) ? Math.max(0, Math.min(ms, MAX_RETRY_AFTER_MS)) : 0;
  if (!wait) return false;
  const prev = candBlocks.get(transport);
  const until = clockFn() + wait;
  // a longer service-mandated wait is never shortened by a later, shorter one
  if (prev && prev.untilMs >= until) return false;
  candBlocks.set(transport, { untilMs: until, reason });
  return true;
}

function parkCandidateFromError(transport, e) {
  const cls = (e && e.errorClass) || 'network';
  const asked = e && Number.isFinite(e.retryAfterMs) ? e.retryAfterMs : 0;
  if (cls === 'rate-limit') return parkCandidate(transport, asked, 'rate-limit');
  // a deterministic fault would be hit again by the next round: park the
  // candidate, not the channel, so the other one keeps serving
  if (cls === 'auth' || cls === 'incompatible') return parkCandidate(transport, asked || MT_SHIELD_MS, cls);
  /* a service-mandated wait rides Retry-After on any class: a 503 that says
   * "come back in 30s" parks its candidate for exactly that wait, so the next
   * admission is blocked until the later of the local backoff and the service
   * requirement (吸收计划 §4.2) instead of racing it with the 2s beat */
  if (asked > 0) return parkCandidate(transport, asked, cls);
  return false;
}

function cacheHitFor(opts) {
  return cacheGet(cacheKey(
    'mt',
    String(opts.target || 'zh-CN'),
    String(opts.text || ''),
    typeof opts.contextPrev === 'string' ? opts.contextPrev : '',
  )) !== undefined;
}

/* Cache, skip, mock and shape errors are not channel evidence: they reach
 * translateText untouched, neither spending a round nor clearing the budget.
 * `allowMock` is a gateway-wide capability flag (the user's own request may use
 * the mock engine), so it must never exempt an `mt` request from the budget. */
function mtBudgetApplies(opts) {
  const engine = ENGINES.includes(opts.engine) ? opts.engine : 'mt';
  if (engine !== 'mt') return false;
  const text = String(opts.text || '');
  if (!text.trim() || text.length > MAX_TEXT_CHARS) return false;
  if (shouldSkipTranslation(text, String(opts.target || 'zh-CN'))) return false;
  return !cacheHitFor(opts);
}

function cycleInfo(now) {
  const { parked, soonest } = mtOrder(now);
  return {
    cycleId: cycle.cycleId,
    state: cycle.state,
    attempt: cycle.attempts,
    roundsLeft: Math.max(0, MT_MAX_ROUNDS - cycle.attempts),
    startedAt: cycle.startedAt,
    deadlineAt: cycle.deadlineAt,
    nextAllowedAt: cycle.nextAllowedAt,
    errorClass: cycle.lastErrorClass || null,
    parked,
    parkWaitMs: soonest ? Math.max(0, soonest - now) : null,
    roundMs: MT_ROUND_MS,
    cycleMs: MT_CYCLE_MS,
    maxRounds: MT_MAX_ROUNDS,
    inflight: liveTickets.size,
  };
}

export function mtRecoveryState() {
  const now = clockFn();
  const { parked, soonest } = mtOrder(now);
  return {
    state: cycle ? cycle.state : 'ready',
    cycleId: cycle ? cycle.cycleId : null,
    attempt: cycle ? cycle.attempts : 0,
    startedAt: cycle ? cycle.startedAt : null,
    roundsLeft: cycle ? Math.max(0, MT_MAX_ROUNDS - cycle.attempts) : MT_MAX_ROUNDS,
    nextAllowedAt: cycle ? cycle.nextAllowedAt : null,
    deadlineAt: cycle ? cycle.deadlineAt : null,
    errorClass: cycle && cycle.lastErrorClass ? cycle.lastErrorClass : null,
    parked,
    parkWaitMs: soonest ? Math.max(0, soonest - now) : null,
    inflight: liveTickets.size,
    roundMs: MT_ROUND_MS,
    cycleMs: MT_CYCLE_MS,
    maxRounds: MT_MAX_ROUNDS,
    stats: { ...mtCounters },
  };
}

function newTicket(kind, now, cycleId, round, order, hardAt) {
  const t = {
    id: 't' + (++ticketSeq), kind, startedAt: now, cycleId, round, order, hardAt, calls: [],
  };
  liveTickets.add(t);
  return t;
}

/* Single decision point for every free-MT request, from every window. An
 * active cycle means no new "healthy first" attempt may slip past the budget. */
export function mtAdmit(opts = {}) {
  const now = clockFn();
  if (!mtBudgetApplies(opts)) return { budget: false };
  if (!cycle) {
    const t = newTicket('healthy', now, null, 1, mtOrder(now).order, now + MT_ROUND_MS);
    mtCounters.rounds++;
    return { budget: true, proceed: true, ticket: t };
  }
  if (cycle.state === 'exhausted') return { budget: true, proceed: false, status: 'exhausted', ...cycleInfo(now) };
  if (cycle.state === 'attempting') {
    // a round is already flying for the whole fleet: this is local admission,
    // never an upstream fault the page should tally as a channel failure
    return { budget: true, proceed: false, ...cycleInfo(now), status: 'busy', errorClass: 'busy' };
  }
  if (now < cycle.nextAllowedAt) {
    const status = cycle.state === 'blocked' ? 'blocked' : 'waiting';
    if (status === 'blocked') mtCounters.blocked++;
    return { budget: true, proceed: false, status, waitMs: cycle.nextAllowedAt - now, ...cycleInfo(now) };
  }
  if (now > cycle.deadlineAt) {
    // the window closed while nobody woke: stay stopped, do not restart quietly
    cycle.state = 'exhausted';
    cycle.lease = null;
    mtCounters.exhausted++;
    return { budget: true, proceed: false, status: 'exhausted', ...cycleInfo(now) };
  }
  const { order, soonest } = mtOrder(now);
  if (!order.length) {
    if (!soonest || soonest > cycle.deadlineAt) {
      cycle.state = 'exhausted';
      cycle.lease = null;
      mtCounters.exhausted++;
      return { budget: true, proceed: false, status: 'exhausted', ...cycleInfo(now) };
    }
    cycle.state = 'blocked';
    cycle.nextAllowedAt = Math.max(cycle.nextAllowedAt, soonest);
    mtCounters.blocked++;
    return { budget: true, proceed: false, status: 'blocked', waitMs: soonest - now, ...cycleInfo(now) };
  }
  /* One lease per round: whoever arrives first at nextAllowedAt gets it, the
   * rest are told to wait. Claiming is synchronous, so it cannot double-book. */
  cycle.attempts++;
  cycle.state = 'attempting';
  mtCounters.rounds++;
  const t = newTicket('recovery', now, cycle.cycleId, cycle.attempts, order, Math.min(now + MT_ROUND_MS, cycle.deadlineAt));
  cycle.lease = t.id;
  return { budget: true, proceed: true, ticket: t };
}

/* The one operation allowed to start a new cycle: an explicit user retry that
 * answers a specific cycle. Candidate parks survive it on purpose. */
export function mtRetry(opts = {}, expectedCycleId = null) {
  const now = clockFn();
  if (!mtBudgetApplies(opts)) return { budget: false };
  if (!expectedCycleId || !cycle || cycle.cycleId !== expectedCycleId) {
    // a stale or unsolicited retry must not buy a fresh budget; the refusal
    // class is `stale`, which the channel's own last error must never overwrite
    if (cycle) return { budget: true, proceed: false, ...cycleInfo(now), status: 'error', errorClass: 'stale' };
    return { budget: true, proceed: false, status: 'error', errorClass: 'stale', cycleId: null, roundsLeft: 0 };
  }
  cycle = {
    cycleId: 'c' + (++cycleSeq), state: 'waiting', attempts: 0,
    startedAt: now, deadlineAt: now + MT_CYCLE_MS, nextAllowedAt: now,
    openedAt: now, lease: null, wave: new Set(), lastErrorClass: cycle.lastErrorClass || null,
    manual: true,
  };
  mtCounters.cycles++;
  return mtAdmit(opts);
}

/* Rolls back an admission whose round never dispatched (no upstream call was
 * made and none will be), so a request turned away for local reasons cannot
 * strand the lease and freeze the cycle in `attempting`. */
export function mtRelease(ticket) {
  if (!ticket) return;
  liveTickets.delete(ticket);
  if (!cycle || ticket.kind !== 'recovery') return;
  if (ticket.calls.length) return; // already outbound: a spent round is never refunded
  if (cycle.cycleId !== ticket.cycleId || cycle.lease !== ticket.id) return;
  cycle.attempts = Math.max(0, cycle.attempts - 1);
  cycle.lease = null;
  cycle.state = 'waiting';
  mtCounters.rounds--;
}

/* Only an answer for the round that is actually owned counts: a late result
 * from a retired cycle, or from a task the page dropped, never resets a cycle. */
function settleSuccess(ticket) {
  mtCounters.successes++;
  if (!cycle) return;
  const mine = ticket.kind === 'recovery'
    ? (cycle.cycleId === ticket.cycleId && cycle.lease === ticket.id)
    : cycle.wave.has(ticket.id);
  if (!mine) { mtCounters.stale++; return; }
  if (ticket.kind !== 'recovery') mtCounters.waveSuccesses++;
  cycle = null; // a real upstream success is the only thing that ends a fault
}

function scheduleNext(now, cls) {
  if (cls) cycle.lastErrorClass = cls;
  cycle.lease = null;
  if (cycle.attempts >= MT_MAX_ROUNDS) {
    cycle.state = 'exhausted';
    mtCounters.exhausted++;
    return;
  }
  const wait = MT_BACKOFF_MS[Math.min(cycle.attempts - 1, MT_BACKOFF_MS.length - 1)];
  cycle.nextAllowedAt = Math.max(cycle.nextAllowedAt || 0, now + wait);
  if (cycle.nextAllowedAt > cycle.deadlineAt) {
    // cannot legally reach the next round inside the cycle: stop, never jump it
    cycle.state = 'exhausted';
    mtCounters.exhausted++;
    return;
  }
  cycle.state = 'waiting';
  mtCounters.waits++;
}

function settleFailure(ticket, err) {
  const now = clockFn();
  const cls = (err && err.errorClass) || 'network';
  mtCounters.failures++;
  if (!cycle) {
    /* The first recoverable whole-channel failure opens the cycle, backdated to
     * the attempt that failed. Requests already legally outbound belong to the
     * same wave: they get no extra rounds and cannot open a second cycle. */
    cycle = {
      cycleId: 'c' + (++cycleSeq), state: 'waiting', attempts: 1,
      startedAt: ticket.startedAt, deadlineAt: ticket.startedAt + MT_CYCLE_MS,
      nextAllowedAt: now, openedAt: now, lease: null,
      wave: new Set([...liveTickets].filter((t) => t !== ticket && t.kind === 'healthy').map((t) => t.id)),
      lastErrorClass: cls,
    };
    mtCounters.cycles++;
    scheduleNext(now, cls);
    return;
  }
  const mine = ticket.kind === 'recovery'
    ? cycle.cycleId === ticket.cycleId
    : cycle.wave.has(ticket.id);
  if (!mine) { mtCounters.stale++; return; }
  if (ticket.kind !== 'recovery') { mtCounters.merges++; cycle.lastErrorClass = cls; return; }
  scheduleNext(now, cls);
}

/* A cancel is a task result, not a channel fault. It never opens a cycle and
 * never extends a wait, but a round that already went outbound stays spent, so
 * cancelling A and resubmitting as B cannot buy extra attempts. */
function settleCancel(ticket) {
  mtCounters.cancels++;
  const spent = ticket.calls.length > 0;
  if (!spent) mtCounters.rounds--; // nothing ever reached the upstream
  if (!cycle) return;
  if (ticket.kind === 'healthy') { cycle.wave.delete(ticket.id); return; }
  if (cycle.cycleId !== ticket.cycleId || cycle.lease !== ticket.id) { mtCounters.stale++; return; }
  if (!spent) {
    // a cancel that never reached the upstream did not spend a round; the
    // schedule and the absolute deadline stay exactly where they were
    cycle.attempts = Math.max(0, cycle.attempts - 1);
    cycle.lease = null;
    cycle.state = 'waiting';
    return;
  }
  scheduleNext(clockFn());
}

/* Input/parse/round-spent answers belong to the task, not the channel: release
 * the lease, keep the schedule, do not open or deepen a fault cycle. */
function settleTaskError(ticket) {
  mtCounters.taskErrors++;
  if (!cycle) return;
  if (ticket.kind === 'healthy') { cycle.wave.delete(ticket.id); return; }
  if (cycle.cycleId !== ticket.cycleId || cycle.lease !== ticket.id) return;
  cycle.lease = null;
  if (cycle.state === 'attempting') cycle.state = 'waiting';
}

/* Runs exactly one admitted round and always answers with a status the page can
 * act on: `result`, `waiting`, `blocked`, `exhausted`, `cancelled` or `error`.
 * Throws only for shape/input faults owned by translateText. */
export async function mtRunRound(ticket, opts = {}) {
  if (!ticket) return { budget: false };
  const text = String(opts.text || '');
  const target = String(opts.target || 'zh-CN');
  const contextPrev = typeof opts.contextPrev === 'string' ? opts.contextPrev : '';
  const signal = opts.signal && typeof opts.signal.addEventListener === 'function' ? opts.signal : undefined;
  ticket.order = ticket.order.length ? ticket.order : mtOrder(clockFn()).order;
  try {
    const res = await translateFreeMt(text, target, opts.fetchImpl || globalThis.fetch, signal, {
      order: ticket.order,
      hardAt: ticket.hardAt,
      startedAt: ticket.startedAt,
      calls: ticket.calls,
    });
    cacheSet(cacheKey('mt', target, text, contextPrev), res.translated);
    settleSuccess(ticket);
    return {
      ok: true, budget: true, status: 'result', cycleId: ticket.cycleId, attempt: ticket.round,
      translated: res.translated, engine: 'mt', cached: false, skipped: false, transport: res.transport,
    };
  } catch (e) {
    const cls = (e && e.errorClass) || 'network';
    const calls = ticket.calls.slice();
    if (cls === 'cancelled') {
      settleCancel(ticket);
      return { ok: false, budget: true, status: 'cancelled', errorClass: 'cancelled', cycleId: ticket.cycleId, attempt: ticket.round, calls };
    }
    if (cls === 'input' || (e && e.errorScope === 'round')) {
      // the task failed, not the channel — keep its original text visible
      settleTaskError(ticket);
      return {
        ok: false, budget: true, status: 'error', errorClass: cls, cycleId: ticket.cycleId, attempt: ticket.round,
        statusCode: cls === 'input' ? 400 : 504, retryAfterMs: null, calls,
      };
    }
    settleFailure(ticket, e);
    const st = cycle ? cycle.state : 'ready';
    /* A spent round that ends in a wait has to tell the page the same schedule
     * a refusal does, otherwise the first subtitle hint has no countdown and the
     * following windows are shown a different deadline than the one they share. */
    const info = cycle ? cycleInfo(clockFn()) : null;
    return {
      ok: false, budget: true,
      status: st === 'exhausted' ? 'exhausted' : (st === 'blocked' ? 'blocked' : 'waiting'),
      errorClass: cls,
      statusCode: cls === 'timeout' ? 504 : (e && e.statusCode ? e.statusCode : 502),
      retryAfterMs: e && Number.isFinite(e.retryAfterMs) ? e.retryAfterMs : null,
      cycleId: cycle ? cycle.cycleId : ticket.cycleId,
      attempt: cycle ? cycle.attempts : ticket.round,
      roundsLeft: info ? info.roundsLeft : 0,
      waitMs: info ? Math.max(0, info.nextAllowedAt - clockFn()) : null,
      nextAllowedAt: info ? info.nextAllowedAt : null,
      deadlineAt: info ? info.deadlineAt : null,
      calls,
    };
  } finally {
    liveTickets.delete(ticket);
  }
}
