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
function credentials() {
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
