// context-audit.mjs — read-only context composition & waste audit helpers (P1).
// Pure Node 24 standard library; zero npm dependencies.
// Sources:
//   1. SQLite `part` table `synthetic:true` text parts (runtime injections).
//   2. Latest `main_turn` line from `~/.zcode/cli/rollout/model-io-<sid>.jsonl`
//      (`request.body.tools`, `request.body.system`, `messagesKind`) joined
//      against `db.sqlite` `tool_usage` call counts.
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const DEFAULT_ROLLOUT_DIR = join(homedir(), '.zcode', 'cli', 'rollout');
const SID_RE = /^sess_[A-Za-z0-9-]{6,80}$/;
const ROLLOUT_INITIAL_TAIL_BYTES = 1024 * 1024;
const ROLLOUT_MAX_TAIL_BYTES = 8 * 1024 * 1024;
const TOKEN_SAMPLE_CAP_CHARS = 65536;
const INJECTION_PREVIEW_MAX = 140;
const INJECTION_GROUPS_MAX = 16;
const INJECTION_RECENT_MAX = 24;
const TOOL_AUDIT_ITEMS_MAX = 36;
const TOOL_USED_ONLY_MAX = 16;

let _rolloutCache = new Map(); // sid -> { path, mtimeMs, size, value }

export function rolloutDirPath() {
  return process.env.ZPRISM_ROLLOUT_DIR || DEFAULT_ROLLOUT_DIR;
}

export function resetContextAuditCacheForTest() {
  _rolloutCache.clear();
}

/* ---- script-weighted token estimator ----------------------------------- */

/**
 * Estimate token count with script weighting (ASCII ~4 chars/tok, CJK ~1.5
 * chars/tok, other ~2 chars/tok). Samples up to 64KB and scales linearly
 * for very large payloads so scanning stays O(ms).
 */
export function estimateTextTokens(text) {
  if (typeof text !== 'string' || !text.length) return 0;
  const len = text.length;
  const n = Math.min(len, TOKEN_SAMPLE_CAP_CHARS);
  let ascii = 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < n; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      ascii++;
    } else if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjk++;
    } else {
      other++;
    }
  }
  const sampleTok = ascii / 4 + cjk / 1.5 + other / 2;
  const scaled = len > n ? sampleTok * (len / n) : sampleTok;
  return Math.max(1, Math.round(scaled));
}

/* ---- synthetic runtime injection classifier & accumulator -------------- */

const INJECTION_RULES = [
  { key: 'skills', re: /^The following skills are available\b/i },
  { key: 'instructions', re: /^Codebase and user instructions\b/i },
  { key: 'deferred_tools', re: /^The following deferred tools are available\b/i },
  { key: 'subagents', re: /^Available agent types for the Agent tool\b/i },
  { key: 'todowrite_nudge', re: /^The TodoWrite tool hasn't been used recently\b/i },
  { key: 'progress_nudge', re: /^The user hasn't heard from you in a while\b/i },
  { key: 'environment', re: /^#\s*Environment\b/i },
  { key: 'git_status', re: /^As you answer the user's questions[\s\S]{0,120}#\s*gitStatus\b/i },
  { key: 'model_identity', re: /^You are powered by the model\b/i },
  { key: 'date', re: /^Today's date is\b/i },
];

export function classifySyntheticInjection(text) {
  const s = String(text || '').trimStart();
  for (const r of INJECTION_RULES) {
    if (r.re.test(s)) return r.key;
  }
  return 'other';
}

function cleanPreview(text) {
  return String(text || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, INJECTION_PREVIEW_MAX);
}

export function createInjectionAccumulator() {
  const groups = new Map(); // key -> { key, count, chars, estTokens, preview }
  const recent = []; // rows arrive newest-first from SQLite ORDER BY DESC
  let totalCount = 0;
  let totalChars = 0;
  let totalTokens = 0;

  return {
    add(text) {
      if (typeof text !== 'string' || !text.length) return;
      const key = classifySyntheticInjection(text);
      const chars = text.length;
      const tok = estimateTextTokens(text);
      totalCount++;
      totalChars += chars;
      totalTokens += tok;
      let g = groups.get(key);
      if (!g) {
        g = { key, count: 0, chars: 0, estTokens: 0, preview: cleanPreview(text) };
        groups.set(key, g);
      }
      g.count++;
      g.chars += chars;
      g.estTokens += tok;
      if (recent.length < INJECTION_RECENT_MAX) {
        recent.push({ key, chars, estTokens: tok, preview: cleanPreview(text) });
      }
    },
    chars() {
      return totalChars;
    },
    tokens() {
      return totalTokens;
    },
    snapshot() {
      const list = [...groups.values()]
        .sort((a, b) => b.estTokens - a.estTokens || b.chars - a.chars)
        .slice(0, INJECTION_GROUPS_MAX)
        .map((g) => ({
          key: g.key,
          count: g.count,
          chars: g.chars,
          estTokens: g.estTokens,
          repeated: g.count > 1,
          preview: g.preview,
        }));
      return {
        totalCount,
        groupCount: groups.size,
        chars: totalChars,
        estTokens: totalTokens,
        groups: list,
        recent,
      };
    },
  };
}

/* ---- rollout tail reader ----------------------------------------------- */

function safeRolloutPath(sid, baseDir = rolloutDirPath()) {
  if (typeof sid !== 'string' || !SID_RE.test(sid)) return null;
  return join(baseDir, `model-io-${sid}.jsonl`);
}

export function rolloutStamp(sid, baseDir = rolloutDirPath()) {
  const p = safeRolloutPath(sid, baseDir);
  if (!p) return 0;
  try {
    const st = statSync(p);
    return Math.round(st.mtimeMs || 0);
  } catch {
    return 0;
  }
}

function readTailBuffer(filePath, size, tailBytes) {
  const want = Math.min(size, tailBytes);
  const offset = Math.max(0, size - want);
  const buf = Buffer.allocUnsafe(want);
  const fd = openSync(filePath, 'r');
  let readTotal = 0;
  try {
    while (readTotal < want) {
      const n = readSync(fd, buf, readTotal, want - readTotal, offset + readTotal);
      if (n <= 0) break;
      readTotal += n;
    }
  } finally {
    closeSync(fd);
  }
  return { text: buf.subarray(0, readTotal).toString('utf8'), partialStart: offset > 0 };
}

function extractSystemChars(sys) {
  if (typeof sys === 'string') return sys.length;
  if (!Array.isArray(sys)) return 0;
  let total = 0;
  for (const blk of sys) {
    if (typeof blk === 'string') total += blk.length;
    else if (blk && typeof blk === 'object') {
      if (typeof blk.text === 'string') total += blk.text.length;
      else total += JSON.stringify(blk).length;
    }
  }
  return total;
}

function parseLatestMainTurnFromText(text, partialStart) {
  const lines = text.split('\n');
  const startIdx = partialStart ? 1 : 0;
  for (let i = lines.length - 1; i >= startIdx; i--) {
    const raw = lines[i].trim();
    if (!raw) continue;
    let obj;
    try { obj = JSON.parse(raw); } catch { continue; }
    const src = obj?.querySource || obj?.request?.headers?.['x-zcode-query-source'] || '';
    if (src !== 'main_turn' || !obj?.request) continue;

    const req = obj.request;
    const body = req.body || {};
    const messagesKind = typeof req.messagesKind === 'string' ? req.messagesKind : 'unknown';
    const recordedMessages = Array.isArray(req.messages) ? req.messages.length : null;
    const messageCount = Number.isFinite(Number(req.messageCount))
      ? Number(req.messageCount)
      : recordedMessages;
    const systemChars = extractSystemChars(body.system);
    const sysText = Array.isArray(body.system)
      ? body.system.map((b) => (typeof b === 'string' ? b : (typeof b?.text === 'string' ? b.text : JSON.stringify(b)))).join('\n')
      : (typeof body.system === 'string' ? body.system : '');
    const systemTokens = sysText ? estimateTextTokens(sysText) : 0;

    const rawTools = Array.isArray(body.tools) ? body.tools : [];
    const tools = [];
    let toolSchemaChars = 0;
    let toolSchemaTokens = 0;
    for (const t of rawTools) {
      if (!t || typeof t !== 'object') continue;
      const name = String(t.name || t.function?.name || '').trim();
      if (!name) continue;
      const ser = JSON.stringify(t);
      const bytes = ser.length;
      const estTokens = estimateTextTokens(ser);
      toolSchemaChars += bytes;
      toolSchemaTokens += estTokens;
      tools.push({ name, mcp: name.startsWith('mcp__'), bytes, estTokens });
    }

    return {
      available: true,
      hasTools: tools.length > 0,
      messagesKind,
      recordedMessages,
      messageCount,
      systemChars,
      systemTokens,
      toolSchemaChars,
      toolSchemaTokens,
      tools,
    };
  }
  return null;
}

export function readLatestMainTurnRollout(sid, baseDir = rolloutDirPath()) {
  const filePath = safeRolloutPath(sid, baseDir);
  if (!filePath) return { available: false, reason: 'bad_sid' };
  let st;
  try {
    st = statSync(filePath);
  } catch {
    return { available: false, reason: 'missing' };
  }
  if (!st.isFile() || st.size <= 0) return { available: false, reason: 'empty' };

  const cached = _rolloutCache.get(sid);
  if (cached && cached.path === filePath && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    return cached.value;
  }

  let value = null;
  for (let windowBytes = ROLLOUT_INITIAL_TAIL_BYTES; windowBytes <= ROLLOUT_MAX_TAIL_BYTES; windowBytes *= 4) {
    const { text, partialStart } = readTailBuffer(filePath, st.size, windowBytes);
    const parsed = parseLatestMainTurnFromText(text, partialStart);
    if (parsed) {
      value = parsed;
      break;
    }
    if (!partialStart || windowBytes >= st.size) break;
  }
  if (!value) value = { available: false, reason: 'no_main_turn' };

  if (_rolloutCache.size >= 32) {
    _rolloutCache.delete(_rolloutCache.keys().next().value);
  }
  _rolloutCache.set(sid, { path: filePath, mtimeMs: st.mtimeMs, size: st.size, value });
  return value;
}

/* ---- tool usage merge -------------------------------------------------- */

export function mergeToolAudit(rolloutInfo, usageRows = []) {
  const callCounts = new Map();
  const usedOnly = [];
  for (const r of usageRows || []) {
    const name = String(r?.name || '').trim();
    const calls = Math.max(0, Number(r?.calls) || 0);
    if (!name) continue;
    callCounts.set(name, calls);
    usedOnly.push({ name, mcp: name.startsWith('mcp__'), calls });
  }
  usedOnly.sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name));

  if (!rolloutInfo?.available || !rolloutInfo.hasTools) {
    return {
      available: false,
      reason: rolloutInfo?.available ? 'no_tools' : 'rollout_purged',
      totalTools: 0,
      unusedCount: 0,
      totalEstTokens: 0,
      unusedEstTokens: 0,
      items: [],
      usedOnly: usedOnly.slice(0, TOOL_USED_ONLY_MAX),
    };
  }

  let unusedCount = 0;
  let unusedEstTokens = 0;
  const merged = rolloutInfo.tools.map((t) => {
    const calls = callCounts.get(t.name) || 0;
    if (calls === 0) {
      unusedCount++;
      unusedEstTokens += t.estTokens;
    }
    return {
      name: t.name,
      mcp: t.mcp,
      calls,
      bytes: t.bytes,
      estTokens: t.estTokens,
    };
  });

  // Prioritize unused schemas (heaviest first) so truncation keeps the most wasteful tools
  const sorted = merged.slice().sort((a, b) => {
    const au = a.calls === 0 ? 0 : 1;
    const bu = b.calls === 0 ? 0 : 1;
    if (au !== bu) return au - bu;
    return b.estTokens - a.estTokens || b.bytes - a.bytes;
  });

  return {
    available: true,
    reason: 'ok',
    totalTools: merged.length,
    unusedCount,
    totalEstTokens: rolloutInfo.toolSchemaTokens,
    unusedEstTokens,
    items: sorted.slice(0, TOOL_AUDIT_ITEMS_MAX),
    usedOnly: [],
  };
}
