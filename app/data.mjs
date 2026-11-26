// data.mjs — prism data plane.
// quota: two live endpoints (monitor pool with plain apikey; MCP day pool with
//        JWT + apikey headers), credentials read from ZCode's own v2 config.
// usage: read-only sqlite aggregation of today's model_usage rows.
// All functions return plain snapshots; failures are returned, never thrown.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const V2_CONFIG = process.env.ZPRISM_V2_CONFIG || join(homedir(), '.zcode', 'v2', 'config.json');
const USAGE_DB = process.env.ZPRISM_USAGE_DB || join(homedir(), '.zcode', 'cli', 'db', 'db.sqlite');

/* ---- credentials ----------------------------------------------------- */

let _creds = null;
export function credentials() {
  if (_creds) return _creds;
  const raw = JSON.parse(readFileSync(V2_CONFIG, 'utf8'));
  const prov = raw?.provider || {};
  const apiKey = prov['builtin:bigmodel-coding-plan']?.options?.apiKey;
  const jwt = prov['builtin:bigmodel-start-plan']?.options?.apiKey;
  if (!apiKey) throw new Error('coding-plan apiKey not found in v2 config');
  _creds = { apiKey, jwt };
  return _creds;
}

/* ---- quota: monitor pool (5h + weekly) ------------------------------- */

const MONITOR_URL = 'https://open.bigmodel.cn/api/monitor/usage/quota/limit';

export async function fetchMonitorPool() {
  const { apiKey } = credentials();
  const res = await fetch(MONITOR_URL, {
    headers: { Authorization: apiKey }, // plain key, no Bearer
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`monitor HTTP ${res.status}`);
  const body = await res.json();
  const limits = body?.data?.limits || [];
  const out = {};
  for (const l of limits) {
    // unit 3 + number 5 = rolling 5h pool; unit 6 = weekly
    if (l.unit === 3 && l.number === 5) {
      out.fiveHour = { used: l.currentValue || 0, limit: l.usage || 0, resetAt: l.nextResetTime };
    } else if (l.unit === 6) {
      out.weekly = { used: l.currentValue || 0, limit: l.usage || 0, resetAt: l.nextResetTime };
    }
  }
  return out;
}

/* ---- quota: MCP day pool --------------------------------------------- */

const MCP_USAGE_URL = 'https://zcode.z.ai/api/v1/mcp/usage';

export async function fetchMcpPool() {
  const { apiKey, jwt } = credentials();
  if (!jwt) throw new Error('start-plan JWT not found in v2 config');
  const res = await fetch(MCP_USAGE_URL, {
    headers: {
      Authorization: `Bearer ${jwt}`,
      'X-Bigmodel-Authorization': `Bearer ${apiKey}`,
      'Bigmodel-Target-Type': 'PERSONAL',
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`mcp pool HTTP ${res.status}`);
  const body = await res.json();
  const t = body?.data?.total_usage;
  if (!t) throw new Error('mcp pool: unexpected payload');
  return { used: t.used || 0, limit: t.limit || 0, refreshAt: body?.data?.next_refresh_at ? body.data.next_refresh_at * 1000 : null };
}

export async function fetchQuota() {
  const out = {};
  const errors = {};
  const settled = await Promise.allSettled([fetchMonitorPool(), fetchMcpPool()]);
  if (settled[0].status === 'fulfilled') Object.assign(out, settled[0].value);
  else errors.monitor = String(settled[0].reason?.message || settled[0].reason);
  if (settled[1].status === 'fulfilled') out.mcp = settled[1].value;
  else errors.mcp = String(settled[1].reason?.message || settled[1].reason);
  if (Object.keys(errors).length) out.errors = errors;
  return out;
}

/* ---- context: live conversation fill (context "vial") ---------------- */

/* Context-window capacity. 5.x family runs a 1M-token config limit
 * (zcode docs: GLM-5.4 "1M 上下文"; GLM-5.3-Flash config limit 1,048,576).
 * The upstream project's "512K" label belongs to Antigravity/Claude — not
 * adopted. Override per model prefix via config.json `contextCapacity`. */
const CAPACITY_DEFAULT = 1_048_576;
let capacityOverride = null;
export function setCapacityOverride(map) {
  capacityOverride = map && typeof map === 'object' ? map : null;
}
function capacityFor(model) {
  for (const [prefix, cap] of Object.entries(capacityOverride || {})) {
    if (model.startsWith(prefix) && cap > 0) return cap;
  }
  return CAPACITY_DEFAULT;
}

/* Best available approximation of the current conversation's context fill:
 * the latest completed request's input + output (+ reasoning). Here
 * input_tokens is the TOTAL prompt (cache_read_input_tokens is the cached
 * subset of it, not additive — verified live 2026-11-26: cacheRead ≈ input
 * every turn with the gap shrinking 4445→331 as the conversation warms up,
 * i.e. input−cacheRead = fresh non-cached tokens). cache_creation is also a
 * breakdown field, not added on top. Session scoped to
 * `session_runtime_presence` rows when present; falls back to the global
 * latest row (app closed / stale presence). */
export function fetchContext() {
  const db = usageDb();
  const pick = (live) => db.prepare(
    `SELECT session_id AS sessionId, model_id AS model,
            input_tokens AS input, output_tokens AS output,
            reasoning_tokens AS reasoning,
            cache_creation_input_tokens AS cacheWrite,
            cache_read_input_tokens AS cacheRead,
            completed_at AS at
       FROM model_usage
      WHERE status = 'completed'${live ? ` AND session_id IN (${live.map(() => '?').join(',')})` : ''}
      ORDER BY started_at DESC LIMIT 1`,
  ).get(...(live || []));
  let live = null;
  try {
    live = db.prepare('SELECT session_id FROM session_runtime_presence').all().map((r) => r.session_id);
  } catch {}
  const row = pick(live?.length ? live : null) || pick(null);
  if (!row) return null;
  const tokens = row.input + row.output + row.reasoning;
  return {
    sessionId: row.sessionId,
    model: row.model,
    input: row.input,
    output: row.output + row.reasoning,
    cacheRead: row.cacheRead,
    cacheWrite: row.cacheWrite,
    tokens,
    capacity: capacityFor(row.model),
    at: row.at,
  };
}

/* ---- workspace root (omni relative-path resolution) -------------------- */

/* The chat surface's relative path links (`src/foo.ts`, `../x/y`) need a base.
 * The truth already sits in the usage DB the daemon reads anyway:
 * `session.directory` is the workspace absolute path (v0.18 schema, probed
 * live 2026-11-27). Same live-session preference as fetchContext: rows in
 * `session_runtime_presence` win, else the globally latest session. Returns
 * an absolute directory string or null — never throws. */
let _wsCache = { at: 0, root: null };
export function fetchWorkspaceRoot() {
  if (Date.now() - _wsCache.at < 30_000) return _wsCache.root;
  let root = null;
  try {
    const db = usageDb();
    const live = db.prepare('SELECT session_id FROM session_runtime_presence').all()
      .map((r) => r.session_id);
    const row = (() => {
      if (live?.length) {
        const marks = live.map(() => '?').join(',');
        const r1 = db.prepare(
          `SELECT directory FROM session WHERE id IN (${marks}) AND directory IS NOT NULL
            ORDER BY time_updated DESC LIMIT 1`,
        ).get(...live);
        if (r1?.directory) return r1;
      }
      return db.prepare(
        'SELECT directory FROM session WHERE directory IS NOT NULL ORDER BY time_updated DESC LIMIT 1',
      ).get();
    })();
    if (row?.directory && typeof row.directory === 'string' && row.directory.startsWith('/')) {
      root = row.directory;
    }
  } catch { /* db unavailable / schema drift — resolution just stays off */ }
  _wsCache = { at: Date.now(), root };
  return root;
}

/* ---- usage: today's token burn from db.sqlite ------------------------ */

let _db = null;
function usageDb() {
  if (_db) return _db;
  _db = new DatabaseSync(USAGE_DB, { readOnly: true });
  return _db;
}

export function fetchUsage() {
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const since = dayStart.getTime(); // started_at is epoch millis
  const db = usageDb();
  const totals = db.prepare(
    `SELECT COUNT(*) AS requests,
            COALESCE(SUM(input_tokens),0) AS tokensIn,
            COALESCE(SUM(output_tokens),0) AS tokensOut,
            COALESCE(SUM(cache_read_input_tokens),0) AS cacheRead,
            COALESCE(SUM(cache_creation_input_tokens),0) AS cacheWrite
       FROM model_usage
      WHERE started_at >= ? AND status = 'completed'`,
  ).get(since);
  const models = db.prepare(
    `SELECT model_id AS model, COUNT(*) AS count,
            COALESCE(SUM(output_tokens),0) AS output
       FROM model_usage
      WHERE started_at >= ? AND status = 'completed'
      GROUP BY model_id ORDER BY output DESC LIMIT 5`,
  ).all(since);
  return { ...totals, models };
}
