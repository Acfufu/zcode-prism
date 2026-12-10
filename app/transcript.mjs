// transcript.mjs — read-only DB transcript index for the workbench outline.
// The host timeline already owns turn identity (`rows[].turnId` == the DB
// message id of that turn's prompt), so the join is driven by the ids the page
// sends: turn N's content is every message whose `sequence` falls between
// turn N's prompt and the next listed turn. No ordinals, no hashes.
// Pure Node 24 standard library; zero npm dependencies; failures are returned.
import { createHash } from 'node:crypto';

const SID_RE = /^sess_[A-Za-z0-9-]{6,80}$/;
/* Prompt message ids are host-generated (`msg_<base36>_<uuid>` today). The
 * shape is validated rather than pinned to the prefix: a host id change must
 * degrade to "no headings", never to "the endpoint rejects every turn". */
const MID_RE = /^[A-Za-z0-9_-]{8,90}$/;
const MAX_IDS = 600;
const MAX_HEADINGS_PER_TURN = 40;
const MAX_HEADING_CHARS = 120;
const MAX_PARTS = 8000;
const MAX_TEXT_BYTES = 12 * 1024 * 1024;
const MAX_CACHED_SESSIONS = 8;

const _txCache = new Map(); // cacheKey -> { at, value }

export function resetTranscriptCacheForTest() {
  _txCache.clear();
}

export function transcriptCacheSizeForTest() {
  return _txCache.size;
}

/* Fence-aware ATX headings (H1–H4 only: measured on live sessions, replies use
 * H2 almost exclusively and deeper levels are noise inside a 300px rail).
 * Stops appending once `out` reaches `limit`; returns nothing — the caller
 * reads `out.length` to know whether the per-turn cap was hit. */
export function scanHeadings(text, out, limit) {
  let fence = null;
  for (const line of String(text || '').split('\n')) {
    if (out.length >= limit) return;
    const t = line.trim();
    const f = /^(?:`{3,}|~{3,})/.exec(t);
    if (f) {
      if (!fence) fence = f[0][0];
      else if (t.startsWith(fence)) fence = null;
      continue;
    }
    if (fence) continue;
    const m = /^(#{1,4})\s+(\S.*)$/.exec(t);
    if (!m) continue;
    const title = m[2].replace(/\s+$/, '').slice(0, MAX_HEADING_CHARS);
    if (title) out.push([m[1].length, title]);
  }
}

/* CJK-aware word count: one CJK char is one word, latin runs count as words. */
export function countWords(text) {
  const s = String(text || '');
  if (!s) return 0;
  const latin = (s.match(/[A-Za-z0-9_.'"-]+/g) || []).length;
  const cjk = (s.match(/[㐀-䶿一-鿿぀-ヿ가-힯]/g) || []).length;
  return latin + cjk;
}

function normalizeIds(ids) {
  const seen = new Set();
  const out = [];
  let truncated = false;
  if (!Array.isArray(ids)) return { ids: out, truncated: false, bad: true };
  for (const raw of ids) {
    if (typeof raw !== 'string' && typeof raw !== 'number') return { ids: out, truncated: false, bad: true };
    const id = String(raw);
    if (!MID_RE.test(id) || seen.has(id)) continue;
    if (out.length >= MAX_IDS) { truncated = true; break; }
    seen.add(id);
    out.push(id);
  }
  return { ids: out, truncated, bad: false };
}

/**
 * @param {string} sessionId  host `[data-session-id]` value
 * @param {object|null} db    an open read-only DatabaseSync handle (null → not available)
 * @param {string[]} ids      the turn prompt message ids the page is listing, in outline order
 * @param {{stamp?: number|string}} opts  DB freshness stamp, part of the cache key
 */
export function fetchTranscriptIndex(sessionId, db, ids, opts = {}) {
  const sid = String(sessionId || '');
  if (!SID_RE.test(sid)) return { ok: false, sessionId: sid.slice(0, 96), turns: [], reason: 'bad-session' };
  if (!db) return { ok: false, sessionId: sid, turns: [], reason: 'no-db' };
  const norm = normalizeIds(ids);
  if (norm.bad) return { ok: false, sessionId: sid, turns: [], reason: 'bad-ids' };
  if (!norm.ids.length) return { ok: true, sessionId: sid, turns: [], missing: 0, truncated: norm.truncated ? 'ids' : '' };

  const stamp = opts.stamp === undefined || opts.stamp === null ? 'x' : String(opts.stamp);
  const key = sid + '@' + stamp + '#' + createHash('sha256').update(norm.ids.join('\n')).digest('hex').slice(0, 16);
  const hit = _txCache.get(key);
  if (hit) {
    // Map insertion order is the LRU order: re-insert on hit so the oldest
    // untouched session is the one evicted.
    _txCache.delete(key);
    _txCache.set(key, hit);
    return { ...hit.value, cached: true };
  }

  const t0 = process.hrtime.bigint();
  try {
    /* Two indexed scans, both bounded by session_id:
     *   message(session_id, sequence, …) → turn windows
     *   part(session_id, …)              → assistant text parts only */
    const msgs = db.prepare(
      `SELECT id, sequence, json_extract(data, '$.role') AS role
         FROM message WHERE session_id = ? ORDER BY sequence`,
    ).all(sid);
    const parts = db.prepare(
      `SELECT message_id AS mid, json_extract(data, '$.text') AS text
         FROM part
        WHERE session_id = ? AND json_extract(data, '$.type') = 'text'
        ORDER BY sequence`,
    ).all(sid);

    const seqOf = new Map();
    for (const m of msgs) if (typeof m.sequence === 'number' && !seqOf.has(m.id)) seqOf.set(m.id, m.sequence);
    const byMsg = new Map();
    for (const p of parts) {
      if (!byMsg.has(p.mid)) byMsg.set(p.mid, []);
      byMsg.get(p.mid).push(p.text);
    }

    const req = [];
    let missing = 0;
    for (const id of norm.ids) {
      const s = seqOf.get(id);
      if (typeof s !== 'number') { missing++; continue; }
      req.push({ id, seq: s });
    }
    req.sort((a, b) => a.seq - b.seq);

    const win = req.map(() => []);
    let wp = -1;
    for (const m of msgs) {
      while (wp + 1 < req.length && m.sequence >= req[wp + 1].seq) wp++;
      // the prompt message itself opens the window and never contributes
      // headings to it; user-role messages in between are tool results/injections
      if (wp >= 0 && m.role !== 'user') win[wp].push(m.id);
    }

    let scanned = 0;
    let bytes = 0;
    let stopped = false; // a global budget ran out: later turns are absent, not empty
    let truncated = norm.truncated ? 'ids' : '';
    const turns = [];
    for (let i = 0; i < req.length && !stopped; i++) {
      const h = [];
      let w = 0;
      for (const mid of win[i]) {
        const list = byMsg.get(mid);
        if (!list) continue;
        for (const text of list) {
          if (++scanned > MAX_PARTS) { truncated = 'parts'; stopped = true; break; }
          const t = String(text || '');
          bytes += t.length;
          if (bytes > MAX_TEXT_BYTES) { truncated = 'bytes'; stopped = true; break; }
          // the per-turn cap stops heading collection only; words keep counting
          if (h.length < MAX_HEADINGS_PER_TURN) scanHeadings(t, h, MAX_HEADINGS_PER_TURN);
          w += countWords(t);
        }
        if (stopped) break;
        if (h.length >= MAX_HEADINGS_PER_TURN && !truncated) truncated = 'headings';
      }
      turns.push({ id: req[i].id, h, w });
    }

    const value = {
      ok: true,
      sessionId: sid,
      stamp,
      turns,
      missing,
      truncated,
      ms: Math.round(Number(process.hrtime.bigint() - t0) / 1e6),
    };
    _txCache.set(key, { value });
    while (_txCache.size > MAX_CACHED_SESSIONS) _txCache.delete(_txCache.keys().next().value);
    return value;
  } catch (err) {
    // module contract: a locked/purged/legacy DB degrades to prompt-only, it
    // never throws at the gateway and never leaks the message text into logs.
    return {
      ok: false,
      sessionId: sid,
      turns: [],
      reason: 'query-failed',
      error: String((err && err.code) || (err && err.errstr) || 'SQLITE_ERROR').slice(0, 40),
    };
  }
}
