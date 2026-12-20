// data.mjs — prism data plane.
// quota: two live endpoints (monitor pool with plain apikey; MCP day pool with
//        JWT + apikey headers), credentials read from ZCode's own v2 config
//        with mtime hot-reload and per-source 401/403 fingerprint freeze.
// usage / context / speed: read-only sqlite queries over db.sqlite with idle
//        handle release (60s), WAL mtime stamp detection, and a composite
//        (rowid, count, completed_at) watermark caching. Speed carries a
//        per-subagent rollup (heaviest N by tokens: turns, speed, TTFT, fill).
// quota forecast: straight-line depletion per pool, recomputed by the daemon
//        on every push from the cached counters (pure, no extra requests).
// All functions return plain snapshots; failures are returned, never thrown.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  createInjectionAccumulator,
  estimateTextTokens,
  mergeToolAudit,
  readLatestMainTurnRollout,
  resetContextAuditCacheForTest,
  rolloutStamp,
} from './context-audit.mjs';
import {
  getContextSummary,
  getContextStepDetail,
  getContextItemDetail,
  resetContextLedgerCacheForTest,
} from './context-ledger.mjs';
import {
  getContextEvents,
  resetContextEventsCacheForTest,
} from './context-events.mjs';
import {
  fetchTranscriptIndex,
  resetTranscriptCacheForTest,
} from './transcript.mjs';

export { rolloutStamp };

const DEFAULT_V2_CONFIG = join(homedir(), '.zcode', 'v2', 'config.json');
const DEFAULT_CODING_PLAN_CACHE = join(homedir(), '.zcode', 'v2', 'coding-plan-cache.json');
const DEFAULT_USAGE_DB = join(homedir(), '.zcode', 'cli', 'db', 'db.sqlite');
const DB_IDLE_DEFAULT_MS = 60_000;
const SPEED_MIN_GEN_MS = 200;
const SPEED_MAX_GEN_MS = 3_600_000;
const TAIL_FLUSH_MAX_GEN_MS = 1500;
const TAIL_FLUSH_MAX_RATIO = 0.06;
const TAIL_FLUSH_MIN_TOKENS = 500;
const PEAK_SUSTAINED_MIN_GEN_MS = 3000;
const PEAK_SUSTAINED_MIN_TOKENS = 100;
const RECENT_SPEED_LIMIT = 14;
const CACHE_ANOMALY_MAX_GAP_MS = 180_000;
const CACHE_ANOMALY_MIN_PREV_READ = 4000;
const CACHE_ANOMALY_MIN_PREV_RATIO = 0.5;
const CACHE_ANOMALY_DROP_PP = 0.4;
const CACHE_ANOMALY_MAX_CUR_RATIO = 0.2;
const CACHE_EVENTS_LIMIT = 4;
const REASONING_OLS_MIN_SAMPLES = 5;
const REASONING_OLS_SLOPE_THRESHOLD = 2.0; // ms / reasoning_token
const SUBAGENT_ACTIVE_WINDOW_MS = 30_000;
const SUBAGENT_RUNNING_MAX_MS = 300_000;
const WATERMARK_LOOKBACK_ROWS = 2000;
const WATERMARK_FULL_RECONCILE_MS = 60_000;
const PROVIDER_SLOPE_TTL_MS = 10 * 60_000;
const SUBAGENT_IN_CHUNK = 500;
const SUBAGENT_DETAIL_MAX = 16; // per-agent rows kept in the snapshot: heaviest by tokens
const SUBAGENT_ROW_WINDOW = 200; // latest completed turns speed-sampled per listed agent
const SUBAGENT_TITLE_MAX = 120; // chars; a subagent title is the task prompt it was handed
const SUBAGENT_TYPES_MAX = 5;
const POOL_FORECAST_ALARM_MIN_USED = 0.05; // less usage than this is noise, not a trend
const POOL_FORECAST_TIGHT_USED = 0.8; // same line as the vial's 80% mark

function v2ConfigPath() {
  return process.env.ZPRISM_V2_CONFIG || DEFAULT_V2_CONFIG;
}
function codingPlanCachePath() {
  return process.env.ZPRISM_CODING_PLAN_CACHE || DEFAULT_CODING_PLAN_CACHE;
}
function usageDbPath() {
  return process.env.ZPRISM_USAGE_DB || DEFAULT_USAGE_DB;
}

/* ---- test hooks (no-op defaults in production) ----------------------- */

let _fetchImpl = null;
let _nowFn = () => Date.now();
let _dbIdleMs = DB_IDLE_DEFAULT_MS;

function nowMs() { return _nowFn(); }
function doFetch(url, init) { return (_fetchImpl || globalThis.fetch)(url, init); }

export function setFetchImpl(fn) {
  _fetchImpl = typeof fn === 'function' ? fn : null;
}
export function setNowFn(fn) {
  _nowFn = typeof fn === 'function' ? fn : () => Date.now();
}
export function setDbIdleMs(ms) {
  _dbIdleMs = Number.isFinite(ms) && ms > 0 ? ms : DB_IDLE_DEFAULT_MS;
}

const _stats = {
  usageCacheHits: 0,
  speedCacheHits: 0,
  catalogCacheHits: 0,
  credReloads: 0,
  resetCacheHits: 0,
  watermarkFastReads: 0,
  watermarkFullScans: 0,
  subagentDetailErrors: 0, // a host SQLite that rejects the detail window loses only the list
};
let _lastDbError = null; // { op, code, message, at } when the latest SQLite open/query failed
/* Owner fingerprint of the previous quota round, kept ONLY inside this module:
 * the fold and the reset-card rule need "did the account change between two
 * rounds", and a boolean answer travels outward — never the fingerprint itself. */
let _lastRoundOwnerFp = null;

function setDbError(op, err) {
  const dbPath = usageDbPath();
  // Missing db.sqlite simply means ZCode CLI has not initialized telemetry yet;
  // only existing files that fail to open or query signal an actionable error.
  if (!existsSync(dbPath)) return;
  const code = (err && typeof err.code === 'string' && err.code) ||
    (err && typeof err.errstr === 'string' && err.errstr) || 'SQLITE_ERROR';
  let msg = String((err && err.message) || err || 'SQLite error').split(/\r?\n/)[0].trim();
  if (dbPath) msg = msg.split(dbPath).join('db.sqlite');
  msg = msg.replace(/\/(?:[^\s:'"]+\/)+/g, '').slice(0, 120);
  _lastDbError = {
    op: String(op || 'db').slice(0, 24),
    code: String(code).slice(0, 40),
    message: msg || 'SQLite error',
    at: nowMs(),
  };
}

function clearDbError(op = null) {
  if (!_lastDbError) return;
  if (!op || _lastDbError.op === op || op === 'usage' || op === 'context' || op === 'speed' || op === 'catalog') {
    _lastDbError = null;
  }
}

export function getLastDbError() {
  return _lastDbError ? { ..._lastDbError } : null;
}

export function getDataPlaneStats() {
  return { ..._stats, dbOpen: Boolean(_db), frozenSources: [..._authFrozen.keys()], dbError: getLastDbError() };
}
export function resetDataPlaneForTest() {
  closeUsageDb();
  _credsCache = { path: null, mtimeMs: -1, size: -1, region: null, value: null };
  _lastRoundOwnerFp = null;
  _providerCatalogCache = { path: null, mtimeMs: -1, size: -1, map: null };
  _authFrozen.clear();
  _resetCache = { fp: null, items5h: null, itemsWeek: null, at: 0, failCount: 0, retryAt: 0 };
  _wmState = { dbPath: null, lastMaxRowid: 0, fullCompletedAt: 0, lastFullAt: 0 };
  _usageCache = null;
  _catalogCache = null;
  _providerSlopeCache = { dbPath: null, map: new Map() };
  _wsCache = { at: 0, sid: null, root: null };
  _cbCache = { at: 0, sid: null, rStamp: 0, value: null };
  _cmpCache = { at: 0, sid: null, value: null };
  resetContextAuditCacheForTest();
  resetContextLedgerCacheForTest();
  resetContextEventsCacheForTest();
  resetTranscriptCacheForTest();
  _regionCache = { path: null, mtimeMs: -1, size: -1, region: 'bigmodel' };
  capacityOverride = null;
  _lastDbError = null;
  _stats.usageCacheHits = 0;
  _stats.speedCacheHits = 0;
  _stats.catalogCacheHits = 0;
  _stats.credReloads = 0;
  _stats.resetCacheHits = 0;
  _stats.watermarkFastReads = 0;
  _stats.watermarkFullScans = 0;
}

/* ---- credentials (mtime hot-reload + 401/403 fingerprint freeze) ----- */

let _credsCache = { path: null, mtimeMs: -1, size: -1, region: null, value: null };
const _authFrozen = new Map(); // source -> { fingerprint, status, at }

function fingerprintOf(str) {
  return createHash('sha256').update(String(str)).digest('hex').slice(0, 16);
}

export function credentials() {
  const cfgPath = v2ConfigPath();
  const st = statSync(cfgPath);
  const region = resolveRegion();
  // region rides in the validity key: a flip with an unchanged config file
  // (mtime untouched) must still swap the key family, not serve the stale one
  if (
    _credsCache.value &&
    _credsCache.path === cfgPath &&
    _credsCache.region === region &&
    _credsCache.mtimeMs === st.mtimeMs &&
    _credsCache.size === st.size
  ) {
    return _credsCache.value;
  }
  const fam = familyFor(region);
  const raw = JSON.parse(readFileSync(cfgPath, 'utf8'));
  const prov = raw?.provider || {};
  const apiKey = prov[fam.codingPlan]?.options?.apiKey;
  const jwt = prov[fam.startPlan]?.options?.apiKey;
  if (!apiKey) {
    _credsCache = { path: null, mtimeMs: -1, size: -1, region, value: null };
    throw Object.assign(new Error(`coding-plan apiKey not found in v2 config (${fam.codingPlan})`), { quotaClass: 'config' });
  }
  const value = {
    apiKey,
    jwt,
    region,
    fingerprint: fingerprintOf(`${apiKey}\0${jwt || ''}`),
  };
  _credsCache = { path: cfgPath, mtimeMs: st.mtimeMs, size: st.size, region, value };
  _stats.credReloads++;
  return value;
}

function checkAuthFreeze(source, fp) {
  const entry = _authFrozen.get(source);
  if (!entry) return;
  if (entry.fingerprint === fp) {
    throw Object.assign(new Error(`${source} paused after HTTP ${entry.status} (awaiting credential change)`), { quotaClass: 'frozen' });
  }
  // credential fingerprint changed -> auto-unfreeze
  _authFrozen.delete(source);
}

function recordAuthStatus(source, fp, status) {
  if (status === 401 || status === 403) {
    _authFrozen.set(source, { fingerprint: fp, status, at: nowMs() });
  }
}

/* ---- quota: observation credibility ---------------------------------- */

/* A pool number only exists when the upstream actually sent one. `|| 0` used
 * to turn a missing field into a real zero, and the depletion forecast then
 * read that fabrication as an untouched allowance. Unknown stays null. */
function finiteOrNull(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function quotaHttpError(source, status) {
  const e = new Error(`${source} HTTP ${status}`);
  e.quotaClass = status === 401 || status === 403 ? 'auth' : status >= 500 ? 'network' : 'http';
  return e;
}

/* One record per source per round: what was attempted, whether anything
 * usable came back, and which pools inside that source actually landed. A
 * monitor round can answer for fiveHour without answering for weekly. */
function newObsRecord(source, poolNames) {
  const pools = {};
  for (const p of poolNames) pools[p] = false;
  return { source, attemptResult: 'failed', errorClass: null, acquiredAt: null, pools };
}

function stampObsSuccess(rec) {
  if (!rec) return;
  rec.attemptResult = 'ok';
  rec.errorClass = null;
  rec.acquiredAt = nowMs();
}

function classifyObsThrow(rec, err) {
  if (!rec) return;
  const name = err && err.name;
  const cls = (err && err.quotaClass) ||
    (name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : err instanceof SyntaxError ? 'parse' : 'network');
  // a source with no credential to use never applied: not a channel fault
  rec.attemptResult = cls === 'frozen' || cls === 'config' ? 'skipped' : 'failed';
  rec.errorClass = cls;
  rec.acquiredAt = null;
}

/* ---- quota: monitor pool (5h + weekly) ------------------------------- */

// Same path both families (host: resolveAccountProviderQuotaUrl dispatches
// per-family origins onto this one path); origin comes from REGION_FAMILIES.
const MONITOR_PATH = '/api/monitor/usage/quota/limit';

/* `creds` is pinned by fetchQuota for the whole round; `rec` (optional) fills
 * in the observation record. Called bare, it keeps its historical shape. */
export async function fetchMonitorPool(creds = null, rec = null) {
  const { apiKey, region } = creds || credentials();
  const fp = fingerprintOf(apiKey);
  checkAuthFreeze('monitor', fp);
  const res = await doFetch(familyFor(region).monitorOrigin + MONITOR_PATH, {
    headers: { Authorization: apiKey }, // plain key, no Bearer
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    recordAuthStatus('monitor', fp, res.status);
    throw quotaHttpError('monitor', res.status);
  }
  _authFrozen.delete('monitor');
  const body = await res.json();
  const limits = Array.isArray(body?.data?.limits) ? body.data.limits : [];
  const out = {};
  let limitType = null;
  let usable = 0;
  for (const l of limits) {
    if (!l || typeof l !== 'object') continue;
    // unit 3 + number 5 = rolling 5h pool; unit 6 = weekly
    const kind = l.unit === 3 && l.number === 5 ? 'fiveHour' : l.unit === 6 ? 'weekly' : null;
    if (!kind) continue;
    const used = finiteOrNull(l.currentValue);
    const limit = finiteOrNull(l.usage);
    if (used === null || limit === null) continue;
    out[kind] = { used, limit, resetAt: l.nextResetTime };
    if (rec) rec.pools[kind] = true;
    usable++;
    if (!limitType && typeof l.type === 'string' && l.type.trim()) limitType = l.type.trim();
  }
  if (limitType) out.limitType = limitType;
  if (typeof body?.data?.level === 'string' && body.data.level.trim()) {
    out.level = body.data.level.trim();
  }
  if (rec) {
    if (usable) stampObsSuccess(rec);
    else { rec.attemptResult = 'failed'; rec.errorClass = 'empty'; }
  }
  return out;
}

/* ---- quota: MCP day pool --------------------------------------------- */

const MCP_USAGE_URL = 'https://zcode.z.ai/api/v1/mcp/usage';

export async function fetchMcpPool(creds = null, rec = null) {
  const { apiKey, jwt, region } = creds || credentials();
  if (!jwt) {
    throw Object.assign(new Error(`start-plan JWT not found in v2 config (${familyFor(region).startPlan})`), { quotaClass: 'config' });
  }
  const fp = fingerprintOf(`${apiKey}\0${jwt}`);
  checkAuthFreeze('mcp', fp);
  const res = await doFetch(MCP_USAGE_URL, {
    headers: {
      Authorization: `Bearer ${jwt}`,
      'X-Bigmodel-Authorization': `Bearer ${apiKey}`,
      'Bigmodel-Target-Type': 'PERSONAL',
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    recordAuthStatus('mcp', fp, res.status);
    throw quotaHttpError('mcp pool', res.status);
  }
  _authFrozen.delete('mcp');
  const body = await res.json();
  const t = body?.data?.total_usage;
  if (!t) throw Object.assign(new Error('mcp pool: unexpected payload'), { quotaClass: 'parse' });
  const used = finiteOrNull(t.used);
  const limit = finiteOrNull(t.limit);
  if (used === null || limit === null) {
    throw Object.assign(new Error('mcp pool: unusable numbers'), { quotaClass: 'parse' });
  }
  if (rec) {
    rec.pools.mcp = true;
    stampObsSuccess(rec);
  }
  return { used, limit, refreshAt: body?.data?.next_refresh_at ? body.data.next_refresh_at * 1000 : null };
}

export async function fetchQuota() {
  const out = {};
  const errors = {};
  /* One round reads one credential context. Re-resolving per source let an
   * account rotation splice the previous account's pool onto the next one's. */
  let creds = null;
  let ownerBefore = null;
  try {
    creds = credentials();
    ownerBefore = creds.fingerprint;
  } catch {
    creds = null;
  }
  const recMonitor = newObsRecord('monitor', ['fiveHour', 'weekly']);
  const recMcp = newObsRecord('mcp', ['mcp']);
  const settled = await Promise.allSettled([fetchMonitorPool(creds, recMonitor), fetchMcpPool(creds, recMcp)]);
  if (settled[0].status === 'fulfilled') Object.assign(out, settled[0].value);
  else {
    errors.monitor = String(settled[0].reason?.message || settled[0].reason);
    classifyObsThrow(recMonitor, settled[0].reason);
  }
  if (settled[1].status === 'fulfilled') out.mcp = settled[1].value;
  else {
    errors.mcp = String(settled[1].reason?.message || settled[1].reason);
    classifyObsThrow(recMcp, settled[1].reason);
  }
  let ownerAfter = ownerBefore;
  try {
    ownerAfter = credentials().fingerprint;
  } catch {
    ownerAfter = null;
  }
  const ownerKnown = Boolean(ownerBefore && ownerAfter);
  out.obs = {
    roundAt: nowMs(),
    ownerKnown,
    ownerStable: ownerKnown && ownerBefore === ownerAfter,
    ownerChangedDuringRound: ownerKnown && ownerBefore !== ownerAfter,
    /* continuity across ROUNDS, not just inside one: an account swap between
     * two healthy rounds must fail the fold's retain check exactly like a
     * swap mid-round (吸收计划 §3.1 — the previous account's balance must
     * never survive under the new account's name). */
    ownerChangedSinceLastRound: ownerKnown && _lastRoundOwnerFp != null && ownerBefore !== _lastRoundOwnerFp,
    sources: { monitor: recMonitor, mcp: recMcp },
  };
  _lastRoundOwnerFp = ownerAfter;
  if (Object.keys(errors).length) out.errors = errors;
  return out;
}

/* ---- quota: straight-line depletion forecast -------------------------- */

/* Window length per pool plus the elapsed floor that keeps a fresh window's
 * first request from reading as an infinite burn rate. `source` names the
 * observation that has to vouch for the pool before any forecast ships. */
const POOL_FORECAST = {
  fiveHour: { spanMs: 5 * 3600_000, minElapsedMs: 15 * 60_000, source: 'monitor' },
  weekly: { spanMs: 7 * 24 * 3600_000, minElapsedMs: 2 * 3600_000, source: 'monitor' },
  mcp: { spanMs: 24 * 3600_000, minElapsedMs: 60 * 60_000, source: 'mcp' },
};

/* Straight-line read on one quota pool: assume the window keeps burning at its
 * average rate so far and report where that lands at reset. Fail-quiet by
 * design — thin data can only cost an alarm, never raise one: null when the
 * pool has no usable limit or reset time, and no `exhaust` below
 * POOL_FORECAST_ALARM_MIN_USED (already-empty pools stay a fact, not a guess). */
export function forecastPool(pool, kind, tsMs = nowMs()) {
  const span = POOL_FORECAST[kind];
  const limit = Number(pool?.limit);
  const used = Math.max(0, Number(pool?.used));
  const resetAt = Number(pool?.resetAt ?? pool?.refreshAt);
  if (!span || !(limit > 0) || !Number.isFinite(used) || !(resetAt > 0)) return null;
  const leftMs = resetAt - tsMs;
  const usedFrac = used / limit; // may exceed 1 on overage
  const roundPct = (frac) => round1(frac * 100);
  if (leftMs <= 0) {
    return { status: 'reset', willExhaust: false, exhaustInMs: null, projectedUsedPct: roundPct(Math.min(1, usedFrac)), leftMs: 0 };
  }
  if (used <= 0) {
    return { status: 'idle', willExhaust: false, exhaustInMs: null, projectedUsedPct: 0, leftMs };
  }
  const elapsedMs = Math.min(span.spanMs, Math.max(0, tsMs - (resetAt - span.spanMs)));
  const burnPerMs = used / Math.max(elapsedMs, span.minElapsedMs);
  const projectedFrac = usedFrac + (burnPerMs * leftMs) / limit;
  const msToEmpty = (limit - used) / burnPerMs;
  let status = 'ok';
  let exhaustInMs = null;
  if (used >= limit) {
    status = 'exhaust';
    exhaustInMs = 0;
  } else if (msToEmpty < leftMs && usedFrac >= POOL_FORECAST_ALARM_MIN_USED) {
    status = 'exhaust';
    exhaustInMs = Math.round(msToEmpty);
  } else if (projectedFrac >= POOL_FORECAST_TIGHT_USED) {
    status = 'tight';
  }
  return { status, willExhaust: exhaustInMs !== null, exhaustInMs, projectedUsedPct: roundPct(projectedFrac), leftMs };
}

/* Push-time view of a cached quota snapshot with a fresh forecast on every
 * pool. The 5-min poll result is never mutated, so it stays comparable across
 * pushes; the forecast itself ages in seconds, not in poll intervals.
 * Credibility gate only — the math below stays untouched: a pool the round
 * never vouches for stops the conclusion, not the number. */
/* ---- quota: round folding, credibility & forecast qualification ------- */

const POOL_KINDS = ['fiveHour', 'weekly', 'mcp'];

/* Two consecutive normal collection cycles without a successful observation is
 * stale by the plan's own definition (quotaMs=5min → 10min). The period stays
 * with the caller that knows the real schedule. */
export const QUOTA_STALE_AFTER_MS = 600_000;

/* What a finished round can honestly claim. A source that never applied (no
 * JWT) or stayed frozen is not a channel fault, and one good source can never
 * vouch for its sibling pool. */
export function classifyQuotaRound(quota) {
  const sources = quota && quota.obs && quota.obs.sources;
  if (!sources) return { disposition: quota ? 'partial' : 'failed', sources: null };
  let good = 0;
  let bad = 0;
  let aside = 0;
  const per = {};
  for (const name of Object.keys(sources)) {
    const rec = sources[name];
    per[name] = { attemptResult: rec.attemptResult, errorClass: rec.errorClass, acquiredAt: rec.acquiredAt, pools: rec.pools };
    if (rec.attemptResult === 'ok') good++;
    else if (rec.attemptResult === 'failed') bad++;
    else aside++; // frozen or genuinely not applicable: not a win, not a channel fault
  }
  const disposition = good === 0 ? 'failed' : bad === 0 && aside === 0 ? 'completed' : 'partial';
  return { disposition, sources: per };
}

/* A manual refresh and a background cycle must not be indistinguishable: the
 * fold stamps the round's correlation id so a page can tie a button flash to
 * the round it caused instead of to whichever push arrived last. */
export function foldQuotaRound(prev, fresh, meta = null) {
  if (!fresh || typeof fresh !== 'object') return prev ?? null;
  const out = { ...fresh };
  const obs = { ...(fresh.obs || {}) };
  const sources = { ...(obs.sources || {}) };
  const roundAt = typeof obs.roundAt === 'number' ? obs.roundAt : nowMs();
  /* A round that cannot prove it stayed inside one credential context must not
   * carry the previous context's numbers forward: keeping them would show the
   * old account's balance under the new account's name. The proof covers the
   * round itself (before/after) AND the seam to the previous round. */
  const retain = obs.ownerChangedDuringRound !== true && obs.ownerChangedSinceLastRound !== true;
  for (const kind of POOL_KINDS) {
    const rec = sources[POOL_FORECAST[kind].source];
    const observed = Boolean(rec && rec.pools && rec.pools[kind] === true);
    const cur = out[kind] && typeof out[kind] === 'object' ? out[kind] : null;
    const before = retain && prev && typeof prev[kind] === 'object' ? prev[kind] : null;
    if (observed) {
      out[kind] = { ...cur, acquiredAt: roundAt };
    } else if (before) {
      // last good numbers, last good time: "not updated" stays visible
      out[kind] = { ...before, acquiredAt: typeof before.acquiredAt === 'number' ? before.acquiredAt : null };
    } else if (cur) {
      out[kind] = { ...cur, acquiredAt: null };
    } else {
      delete out[kind];
    }
  }
  if (meta && meta.refreshId) obs.refreshId = String(meta.refreshId);
  /* Plan family and level ride the monitor answer too. A monitor miss must not
   * silently switch the account label back to "unknown" while the pools it is
   * showing are the retained ones. */
  const monOk = Boolean(sources.monitor && sources.monitor.attemptResult === 'ok');
  if (!monOk && retain && prev && typeof prev === 'object') {
    if (out.limitType === undefined && prev.limitType !== undefined) out.limitType = prev.limitType;
    if (out.level === undefined && prev.level !== undefined) out.level = prev.level;
  }
  // upstream prose never travels to the page; only the controlled class does
  delete out.errors;
  out.obs = { ...obs, roundAt, sources };
  return out;
}

/* Freshness is derived from the last successful acquisition, never from the
 * moment of serialization; validity answers a different question — whether the
 * value still describes the current window at all. Past a known reset boundary
 * a number is invalid immediately, without waiting for the next network win. */
export function withQuotaCredibility(quota, tsMs = nowMs(), staleAfterMs = QUOTA_STALE_AFTER_MS) {
  const obs = quota && quota.obs;
  const sources = obs && obs.sources;
  const ownerUnknown = Boolean(obs) && obs.ownerKnown === false;
  const ownerChanged = Boolean(obs) && obs.ownerChangedDuringRound === true;
  const out = {};
  for (const kind of POOL_KINDS) {
    const pool = quota && quota[kind];
    if (!pool || typeof pool !== 'object') continue;
    const rec = sources && sources[POOL_FORECAST[kind].source];
    const acquiredAt = typeof pool.acquiredAt === 'number' ? pool.acquiredAt : null;
    const observedNow = Boolean(rec && rec.pools && rec.pools[kind] === true);
    // age is measured from the acquisition itself; a value stamped in the
    // future means the clock moved, and a moved clock never revives a snapshot
    const freshness = acquiredAt === null || acquiredAt > tsMs ? 'unknown'
      : (tsMs - acquiredAt <= staleAfterMs ? 'fresh' : 'stale');
    const boundary = Number(pool.resetAt ?? pool.refreshAt);
    let validity = 'valid';
    let invalidReason = null;
    if (Number.isFinite(boundary) && boundary > 0 && boundary <= tsMs) {
      validity = 'invalid';
      invalidReason = 'window-reset';
    } else if (ownerChanged) {
      validity = 'invalid';
      invalidReason = 'owner-changed';
    } else if (ownerUnknown || !observedNow) {
      // unproven for this round: still a usable historical number, never a
      // claim about the current window
      validity = 'unproven';
      invalidReason = ownerUnknown ? 'owner-unknown' : 'not-observed';
    }
    out[kind] = { ...pool, freshness, validity, invalidReason };
  }
  return { ...quota, ...out };
}

/* The reset card (fetchResetStatus) is account-scoped: an owner this round
 * could not pin down, or one that differs from the previous round's, must
 * never keep the previous account's card on screen (吸收计划 §3.1 — 账号未知
 * 或变更时不复用旧卡). The daemon calls this with the round's obs record. */
export function quotaRoundKeepsResetCard(obs) {
  if (!obs || typeof obs !== 'object') return false;
  if (obs.ownerKnown === false) return false;
  if (obs.ownerChangedDuringRound === true) return false;
  if (obs.ownerChangedSinceLastRound === true) return false;
  return true;
}

export function withQuotaForecast(quota, tsMs = nowMs(), staleAfterMs = QUOTA_STALE_AFTER_MS) {
  if (!quota || typeof quota !== 'object') return quota ?? null;
  const cred = withQuotaCredibility(quota, tsMs, staleAfterMs);
  const out = { ...cred };
  const sources = quota.obs && quota.obs.sources;
  const instrumented = Boolean(sources);
  for (const kind of Object.keys(POOL_FORECAST)) {
    const pool = cred[kind];
    if (!pool || typeof pool !== 'object') continue;
    const src = sources && sources[POOL_FORECAST[kind].source];
    // an uninstrumented payload (no observation records at all) keeps the
    // historical behaviour; anything from fetchQuota is gated below
    const credent = !instrumented ||
      (Boolean(src) && src.pools[kind] === true && pool.freshness !== 'stale' && pool.validity === 'valid');
    out[kind] = { ...pool, forecast: credent ? forecastPool(pool, kind, tsMs) : null };
  }
  return out;
}

/* ---- quota: coding-plan reset cards (read-only, fail-closed) --------- */

// Hard boundary: ONLY the read-only status endpoint is ever called. Never call
// redeem/claim/write endpoints. Independent 2-min TTL + exponential backoff on
// transient errors + credential-fingerprint freeze on 401/403.
const RESET_STATUS_URL = 'https://zcode.z.ai/api/v1/coding-plan/reset/status';
const RESET_TTL_MS = 120_000;
const RESET_BACKOFF_BASE_MS = 60_000;
const RESET_BACKOFF_MAX_MS = 10 * 60_000;

let _resetCache = { fp: null, items5h: null, itemsWeek: null, at: 0, failCount: 0, retryAt: 0 };

function parseResetCards(arr) {
  if (arr === undefined) return { ok: true, items: [] };
  if (!Array.isArray(arr)) return { ok: false, items: [] };
  const items = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, items: [] };
    }
    if (item.expire_at === undefined || item.expire_at === null) {
      items.push({ expireAt: null });
      continue;
    }
    const raw = Number(item.expire_at);
    if (!Number.isFinite(raw) || raw <= 0) {
      return { ok: false, items: [] };
    }
    const expireAt = raw < 1e12 ? raw * 1000 : raw;
    items.push({ expireAt });
  }
  return { ok: true, items };
}

/* `obs` labels where the answer came from: a cached re-serve must never be
 * mistaken for a fresh collection success. */
function summarizeResetCards(items5h, itemsWeek, now, obs = null) {
  const fh = items5h.filter((c) => c.expireAt == null || c.expireAt > now);
  const wk = itemsWeek.filter((c) => c.expireAt == null || c.expireAt > now);
  const fiveHourExpireAts = fh
    .map((c) => c.expireAt)
    .filter((ts) => ts != null)
    .sort((a, b) => a - b);
  const weeklyExpireAts = wk
    .map((c) => c.expireAt)
    .filter((ts) => ts != null)
    .sort((a, b) => a - b);
  const fiveHourNearestExpireAt = fiveHourExpireAts.length ? fiveHourExpireAts[0] : null;
  const weeklyNearestExpireAt = weeklyExpireAts.length ? weeklyExpireAts[0] : null;
  let nearestExpireAt = null;
  if (fiveHourNearestExpireAt != null && weeklyNearestExpireAt != null) {
    nearestExpireAt = Math.min(fiveHourNearestExpireAt, weeklyNearestExpireAt);
  } else {
    nearestExpireAt = fiveHourNearestExpireAt ?? weeklyNearestExpireAt;
  }
  return {
    fromCache: Boolean(obs && obs.fromCache),
    acquiredAt: obs ? obs.acquiredAt : now,
    fiveHour: fh.length,
    weekly: wk.length,
    total: fh.length + wk.length,
    nearestExpireAt,
    fiveHourNearestExpireAt,
    weeklyNearestExpireAt,
    fiveHourExpireAts,
    weeklyExpireAts,
  };
}

function noteResetFailure(fp, now) {
  const nextCount = _resetCache.fp === fp ? _resetCache.failCount + 1 : 1;
  const backoff = Math.min(RESET_BACKOFF_MAX_MS, RESET_BACKOFF_BASE_MS * (2 ** (nextCount - 1)));
  _resetCache = { fp, items5h: null, itemsWeek: null, at: 0, failCount: nextCount, retryAt: now + backoff };
}

/* `force` = a user-initiated refresh (popover ↻ / open-time access pull): it
 * bypasses BOTH the 2-min TTL and the failure backoff so a just-redeemed card
 * shows up immediately. The 401/403 credential freeze is NOT bypassable —
 * hammering a rejecting endpoint cannot succeed, so fail-closed wins. */
export async function fetchResetStatus(force = false) {
  let creds;
  try {
    creds = credentials();
  } catch {
    return null;
  }
  const { apiKey, jwt } = creds;
  if (!apiKey || !jwt) return null;

  const now = nowMs();
  const fp = fingerprintOf(`${apiKey}\0${jwt}`);
  if (_resetCache.fp !== fp) {
    _resetCache = { fp, items5h: null, itemsWeek: null, at: 0, failCount: 0, retryAt: 0 };
  }

  try {
    checkAuthFreeze('reset', fp);
  } catch {
    return null;
  }

  if (!force && _resetCache.at > 0 && _resetCache.failCount === 0 && now - _resetCache.at < RESET_TTL_MS) {
    _stats.resetCacheHits++;
    return summarizeResetCards(_resetCache.items5h, _resetCache.itemsWeek, now, { fromCache: true, acquiredAt: _resetCache.at });
  }
  if (!force && _resetCache.retryAt > now) {
    return null;
  }

  try {
    const res = await doFetch(RESET_STATUS_URL, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${jwt}`,
        'X-Bigmodel-Authorization': `Bearer ${apiKey}`,
        'Bigmodel-Target-Type': 'PERSONAL',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      recordAuthStatus('reset', fp, res.status);
      noteResetFailure(fp, now);
      return null;
    }
    _authFrozen.delete('reset');
    const body = await res.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      noteResetFailure(fp, now);
      return null;
    }
    if (body.code !== undefined && body.code !== 0) {
      noteResetFailure(fp, now);
      return null;
    }
    const d = body.data;
    if (!d || typeof d !== 'object' || Array.isArray(d)) {
      noteResetFailure(fp, now);
      return null;
    }
    if (typeof d.target_type === 'string' && d.target_type.toUpperCase() !== 'PERSONAL') {
      noteResetFailure(fp, now);
      return null;
    }
    if (d.available_five_hour_resets === undefined && d.available_week_resets === undefined) {
      noteResetFailure(fp, now);
      return null;
    }
    const p5 = parseResetCards(d.available_five_hour_resets);
    const pw = parseResetCards(d.available_week_resets);
    if (!p5.ok || !pw.ok) {
      noteResetFailure(fp, now);
      return null;
    }
    _resetCache = { fp, items5h: p5.items, itemsWeek: pw.items, at: now, failCount: 0, retryAt: 0 };
    return summarizeResetCards(p5.items, pw.items, now, { fromCache: false, acquiredAt: now });
  } catch {
    noteResetFailure(fp, now);
    return null;
  }
}

/* ---- region / account-family resolution ------------------------------ */

/* Everything region-scoped hangs off one anchor: the account FAMILY the
 * coding-plan entitlement belongs to. Region reads the host's entitlement
 * cache (~/.zcode/v2/coding-plan-cache.json entryStatus, mtime hot-reload):
 * bigmodel wins unless ONLY the zai coding plan is entitled, so link, keys
 * and monitor origin always pair with where the HUD's quota comes from.
 * Unresolvable (missing/garbled cache) → bigmodel, never throws.
 * ZPRISM_REGION=zai|bigmodel force-overrides (single-leg live testing when a
 * zai account becomes available). Mirrors the host's own dispatch
 * (app.asar resolveAccountProviderQuotaUrl: Di(e) ? buildZaiQuotaUrl :
 * buildBigModelQuotaUrl, same /api/monitor path, per-family origins). */
export const REGION_FAMILIES = {
  bigmodel: {
    codingPlan: 'builtin:bigmodel-coding-plan',
    startPlan: 'builtin:bigmodel-start-plan',
    monitorOrigin: 'https://open.bigmodel.cn',
  },
  zai: {
    codingPlan: 'builtin:zai-coding-plan',
    startPlan: 'builtin:zai-start-plan',
    // host resolves the zai quota origin from ZAI_* business-URL constants;
    // unverified live until an entitled zai account exists (fail-closed via
    // the 401/403 freeze if wrong)
    monitorOrigin: 'https://z.ai',
  },
};

function familyFor(region) {
  return REGION_FAMILIES[region] || REGION_FAMILIES.bigmodel;
}

/* The HUD's "official usage console" link must open the console of the
 * account family the quota data actually belongs to. URLs are the host's own
 * manage links (reverse-engineered from app.asar 2026-12-02): bigmodel via
 * buildBigModelCodingPlanTeamManageUrl → https://bigmodel.cn/coding-plan/
 * team/plans; zai registry literal teamCodingPlanManageUrl. */
export const USAGE_CONSOLE_URLS = {
  bigmodel: 'https://bigmodel.cn/coding-plan/team/plans',
  zai: 'https://z.ai/manage-apikey/subscription',
};

let _regionCache = { path: null, mtimeMs: -1, size: -1, region: 'bigmodel' };

export function resolveRegion() {
  const forced = String(process.env.ZPRISM_REGION || '').trim().toLowerCase();
  if (forced === 'zai' || forced === 'bigmodel') return forced;
  const p = codingPlanCachePath();
  let st;
  try {
    st = statSync(p);
  } catch {
    return 'bigmodel';
  }
  if (_regionCache.path === p && _regionCache.mtimeMs === st.mtimeMs && _regionCache.size === st.size) {
    return _regionCache.region;
  }
  let region = 'bigmodel';
  try {
    const items = JSON.parse(readFileSync(p, 'utf8'))?.entryStatus?.items;
    const status = (id) => (items && items[id] && items[id].status) || null;
    if (status('builtin:zai-coding-plan') === 'available' && status('builtin:bigmodel-coding-plan') !== 'available') {
      region = 'zai';
    }
  } catch { /* garbled cache → default */ }
  _regionCache = { path: p, mtimeMs: st.mtimeMs, size: st.size, region };
  return region;
}

export function usageConsoleUrl() {
  return USAGE_CONSOLE_URLS[resolveRegion()] || USAGE_CONSOLE_URLS.bigmodel;
}

/* ---- peak / off-peak model rates (pure local calculation) ------------ */

// Built-in reference tables for GLM Coding Plan (weekdays 14:00-18:00 Asia/Shanghai,
// weekends off-peak all day). Supports both:
//   - credits (2026-07-30+ CREDIT_LIMIT plans): points per 10K tokens, peak 1× / off-peak 0.5×
//   - legacy  (pre-2026-07-30 V1/V2 plans): quota multipliers, peak:off-peak = 3:1
// Overridable via config.json `peakBadgeRules` so policy revisions never require code edits.
const FLASH_PROMO_2026 = { start: '2026-11-24', end: '2026-12-24', factor: 0.5 };

export const DEFAULT_PEAK_RULES = {
  mode: 'auto', // 'auto' (CREDIT_LIMIT -> credits, other known limitType -> legacy, unknown -> credits) | 'credits' | 'legacy'
  schedule: {
    timeZone: 'Asia/Shanghai',
    weekdays: [1, 2, 3, 4, 5],
    startHour: 14,
    endHour: 18,
  },
  creditsOffPeakFactor: 0.5,
  credits: {
    'GLM-5.4': { input: 4.6, cached: 1.1, output: 16 },
    'GLM-5.3': { input: 6.9, cached: 1.7, output: 24 },
    'GLM-5.3-Flash': { input: 2.3, cached: 0.56, output: 8, promo: { ...FLASH_PROMO_2026 } },
  },
  legacy: {
    'GLM-5.4': { peak: 2.0, offPeak: 0.67 },
    'GLM-5.3': { peak: 3.0, offPeak: 1.0 },
    'GLM-5.3-Flash': { peak: 1.2, offPeak: 0.4, promo: { ...FLASH_PROMO_2026 } },
  },
};

const WEEKDAY_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function clonePromo(p) {
  if (!p || typeof p !== 'object') return null;
  const start = typeof p.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.start) ? p.start : null;
  const end = typeof p.end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.end) ? p.end : null;
  const factor = Number(p.factor);
  if (!start || !end || !Number.isFinite(factor) || factor <= 0) return null;
  return { start, end, factor };
}

function cloneCreditEntry(v) {
  const out = { input: v.input, output: v.output };
  if (v.cached != null) out.cached = v.cached;
  if (v.offPeakFactor != null) out.offPeakFactor = v.offPeakFactor;
  if (v.promo) out.promo = { ...v.promo };
  return out;
}

function cloneLegacyEntry(v) {
  const out = { peak: v.peak, offPeak: v.offPeak };
  if (v.promo) out.promo = { ...v.promo };
  return out;
}

function parseRuleEntry(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
  const promo = clonePromo(val.promo);
  const inp = Number(val.input);
  const out = Number(val.output);
  if (Number.isFinite(inp) && inp > 0 && Number.isFinite(out) && out > 0) {
    const entry = { kind: 'credits', input: inp, output: out };
    const cached = Number(val.cached);
    if (val.cached != null && Number.isFinite(cached) && cached >= 0) entry.cached = cached;
    const opf = Number(val.offPeakFactor);
    if (val.offPeakFactor != null && Number.isFinite(opf) && opf > 0) entry.offPeakFactor = opf;
    if (promo) entry.promo = promo;
    return entry;
  }
  const pk = Number(val.peak);
  const op = Number(val.offPeak);
  if (Number.isFinite(pk) && pk > 0 && Number.isFinite(op) && op > 0) {
    const entry = { kind: 'legacy', peak: pk, offPeak: op };
    if (promo) entry.promo = promo;
    return entry;
  }
  return null;
}

function roundClean(n, dec = 4) {
  return Number(Number(n).toFixed(dec));
}

function fmtPeakPt(n, maxDec = 2) {
  const pow = 10 ** maxDec;
  return String(Math.round((Number(n) + 1e-12) * pow) / pow);
}

function modelPrefixMatches(lowerModel, lowerPrefix) {
  if (!lowerModel.startsWith(lowerPrefix)) return false;
  const rest = lowerModel.slice(lowerPrefix.length);
  return rest === '' || /^(\s|\[|\(|:|@|-\d{4,})/.test(rest);
}

export function normalizePeakRules(override) {
  const isPreNorm = Boolean(override && typeof override === 'object' && override.__normalized === true);
  let mode = DEFAULT_PEAK_RULES.mode;
  let creditsOffPeakFactor = DEFAULT_PEAK_RULES.creditsOffPeakFactor;
  const schedule = {
    timeZone: DEFAULT_PEAK_RULES.schedule.timeZone,
    weekdays: [...DEFAULT_PEAK_RULES.schedule.weekdays],
    startHour: DEFAULT_PEAK_RULES.schedule.startHour,
    endHour: DEFAULT_PEAK_RULES.schedule.endHour,
  };
  const credits = {};
  const legacy = {};
  if (!isPreNorm) {
    for (const [k, v] of Object.entries(DEFAULT_PEAK_RULES.credits)) credits[k] = cloneCreditEntry(v);
    for (const [k, v] of Object.entries(DEFAULT_PEAK_RULES.legacy)) legacy[k] = cloneLegacyEntry(v);
  }
  const overrides = {};

  if (override && typeof override === 'object' && !Array.isArray(override)) {
    const hasStructured = Boolean(
      isPreNorm || override.schedule || override.models || override.credits || override.legacy
      || override.overrides || override.mode != null || override.creditsOffPeakFactor != null
    );
    if (override.mode === 'auto' || override.mode === 'credits' || override.mode === 'legacy') {
      mode = override.mode;
    }
    const opf = Number(override.creditsOffPeakFactor);
    if (override.creditsOffPeakFactor != null && Number.isFinite(opf) && opf > 0) {
      creditsOffPeakFactor = opf;
    }
    if (override.schedule && typeof override.schedule === 'object') {
      const s = override.schedule;
      if (typeof s.timeZone === 'string' && s.timeZone.trim()) schedule.timeZone = s.timeZone.trim();
      if (Array.isArray(s.weekdays)) {
        const wds = s.weekdays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
        if (wds.length) schedule.weekdays = wds;
      }
      if (Number.isInteger(s.startHour) && s.startHour >= 0 && s.startHour <= 24) schedule.startHour = s.startHour;
      if (Number.isInteger(s.endHour) && s.endHour >= 0 && s.endHour <= 24) schedule.endHour = s.endHour;
    }
    if (override.credits && typeof override.credits === 'object' && !Array.isArray(override.credits)) {
      for (const [prefix, val] of Object.entries(override.credits)) {
        if (val === null) { delete credits[prefix]; continue; }
        const parsed = parseRuleEntry(val);
        if (parsed && parsed.kind === 'credits') {
          const { kind: _k, ...entry } = parsed;
          credits[prefix] = entry;
        }
      }
    }
    if (override.legacy && typeof override.legacy === 'object' && !Array.isArray(override.legacy)) {
      for (const [prefix, val] of Object.entries(override.legacy)) {
        if (val === null) { delete legacy[prefix]; continue; }
        const parsed = parseRuleEntry(val);
        if (parsed && parsed.kind === 'legacy') {
          const { kind: _k, ...entry } = parsed;
          legacy[prefix] = entry;
        }
      }
    }
    if (override.overrides && typeof override.overrides === 'object' && !Array.isArray(override.overrides)) {
      for (const [prefix, val] of Object.entries(override.overrides)) {
        if (val === null) { delete overrides[prefix]; continue; }
        const parsed = parseRuleEntry(val);
        if (parsed) overrides[prefix] = parsed;
      }
    }
    const modelSource = hasStructured ? override.models : override;
    if (modelSource && typeof modelSource === 'object' && !Array.isArray(modelSource)) {
      for (const [prefix, val] of Object.entries(modelSource)) {
        if (val === null) {
          delete credits[prefix];
          delete legacy[prefix];
          delete overrides[prefix];
          continue;
        }
        const parsed = parseRuleEntry(val);
        if (!parsed) continue;
        const { kind, ...entry } = parsed;
        if (kind === 'credits') {
          credits[prefix] = entry;
          overrides[prefix] = { kind, ...cloneCreditEntry(entry) };
        } else {
          legacy[prefix] = entry;
          overrides[prefix] = { kind, ...cloneLegacyEntry(entry) };
        }
      }
    }
  }
  return { __normalized: true, mode, schedule, creditsOffPeakFactor, credits, legacy, overrides };
}

export function resolveBillingMode(rulesMode = 'auto', limitType = null) {
  if (rulesMode === 'credits' || rulesMode === 'legacy') return rulesMode;
  const lt = typeof limitType === 'string' ? limitType.trim().toUpperCase() : '';
  if (!lt || lt === 'CREDIT_LIMIT') return 'credits';
  return 'legacy';
}

export function isPeakTime(tsMs = nowMs(), scheduleOverride = null) {
  const { schedule } = normalizePeakRules(scheduleOverride ? { schedule: scheduleOverride } : null);
  let tz = schedule.timeZone;
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    tz = DEFAULT_PEAK_RULES.schedule.timeZone;
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }
  const parts = {};
  for (const p of fmt.formatToParts(new Date(tsMs))) parts[p.type] = p.value;
  const weekday = WEEKDAY_MAP[parts.weekday] ?? 0;
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute) || 0;
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
  const inDay = schedule.weekdays.includes(weekday);
  const inWindow = schedule.startHour < schedule.endHour
    ? (hour >= schedule.startHour && hour < schedule.endHour)
    : (hour >= schedule.startHour || hour < schedule.endHour);
  return { isPeak: inDay && inWindow, weekday, hour, minute, dateKey, timeZone: tz };
}

export function resolvePeakMultiplier(modelId, tsMs = nowMs(), rulesOverride = null, opts = null) {
  const raw = String(modelId || '').trim();
  if (!raw) return null;
  const rules = normalizePeakRules(rulesOverride);
  const billingMode = resolveBillingMode(opts?.mode || rules.mode, opts?.limitType ?? null);
  const baseTable = billingMode === 'legacy' ? rules.legacy : rules.credits;
  const table = {};
  for (const [k, v] of Object.entries(baseTable)) {
    table[k] = { kind: billingMode, ...v };
  }
  for (const [k, v] of Object.entries(rules.overrides || {})) {
    table[k] = v;
  }
  const lower = raw.toLowerCase();
  const entries = Object.entries(table).sort((a, b) => b[0].length - a[0].length);
  for (const [prefix, rates] of entries) {
    if (!modelPrefixMatches(lower, prefix.toLowerCase())) continue;
    const time = isPeakTime(tsMs, rules.schedule);
    const promo = rates.promo && time.dateKey >= rates.promo.start && time.dateKey <= rates.promo.end
      ? rates.promo
      : null;
    const promoFactor = promo ? promo.factor : 1;
    if (rates.kind === 'credits') {
      const offFactor = rates.offPeakFactor != null ? rates.offPeakFactor : rules.creditsOffPeakFactor;
      const periodFactor = time.isPeak ? 1 : offFactor;
      const scale = periodFactor * promoFactor;
      const peakCredits = {
        input: roundClean(rates.input * promoFactor),
        cached: rates.cached != null ? roundClean(rates.cached * promoFactor) : null,
        output: roundClean(rates.output * promoFactor),
      };
      const offPeakCredits = {
        input: roundClean(rates.input * offFactor * promoFactor),
        cached: rates.cached != null ? roundClean(rates.cached * offFactor * promoFactor) : null,
        output: roundClean(rates.output * offFactor * promoFactor),
      };
      const effCredits = {
        input: roundClean(rates.input * scale),
        cached: rates.cached != null ? roundClean(rates.cached * scale) : null,
        output: roundClean(rates.output * scale),
      };
      return {
        modelPrefix: prefix,
        billingMode: 'credits',
        multiplier: periodFactor,
        periodFactor,
        offPeakFactor: offFactor,
        credits: effCredits,
        peakCredits,
        offPeakCredits,
        promoActive: Boolean(promo),
        promo,
        label: `${fmtPeakPt(effCredits.input, 2)}/${fmtPeakPt(effCredits.output, 2)}`,
        isPeak: time.isPeak,
        periodLabel: time.isPeak ? '高峰' : '非高峰',
        timeZone: time.timeZone,
        startHour: rules.schedule.startHour,
        endHour: rules.schedule.endHour,
      };
    }
    const multiplier = roundClean((time.isPeak ? rates.peak : rates.offPeak) * promoFactor);
    return {
      modelPrefix: prefix,
      billingMode: 'legacy',
      multiplier,
      promoActive: Boolean(promo),
      promo,
      label: `${multiplier.toFixed(2)}×`,
      isPeak: time.isPeak,
      periodLabel: time.isPeak ? '高峰' : '非高峰',
      timeZone: time.timeZone,
      startHour: rules.schedule.startHour,
      endHour: rules.schedule.endHour,
    };
  }
  return null;
}

/* ---- sqlite read-only handle (idle-release + WAL stamp) -------------- */

let _db = null;
let _dbPath = null;
let _dbLastUsed = 0;
let _dbIdleTimer = null;

function scheduleDbIdleClose() {
  if (_dbIdleTimer) clearTimeout(_dbIdleTimer);
  _dbIdleTimer = setTimeout(() => {
    _dbIdleTimer = null;
    if (_db && nowMs() - _dbLastUsed >= _dbIdleMs) closeUsageDb();
  }, _dbIdleMs);
  if (typeof _dbIdleTimer.unref === 'function') _dbIdleTimer.unref();
}

export function closeUsageDb() {
  if (_dbIdleTimer) {
    clearTimeout(_dbIdleTimer);
    _dbIdleTimer = null;
  }
  if (_db) {
    try { _db.close(); } catch {}
    _db = null;
  }
  _dbPath = null;
  _dbLastUsed = 0;
  _speedCache.clear();
}

export function isUsageDbOpen() {
  return Boolean(_db);
}

function usageDb() {
  const dbPath = usageDbPath();
  if (_db && (_dbPath !== dbPath || nowMs() - _dbLastUsed >= _dbIdleMs)) {
    closeUsageDb();
  }
  if (!_db) {
    _db = new DatabaseSync(dbPath, { readOnly: true });
    _dbPath = dbPath;
  }
  _dbLastUsed = nowMs();
  scheduleDbIdleClose();
  return _db;
}

// Max mtimeMs across the main DB file and its -wal sidecar (missing-file safe).
// Lets daemon 3s ticks spot completed writes without querying SQLite.
export function dbStamp() {
  const dbPath = usageDbPath();
  let maxMtime = 0;
  for (const p of [dbPath, `${dbPath}-wal`]) {
    try {
      const m = statSync(p).mtimeMs;
      if (m > maxMtime) maxMtime = m;
    } catch {}
  }
  return maxMtime;
}

let _wmState = { dbPath: null, lastMaxRowid: 0, fullCompletedAt: 0, lastFullAt: 0 };

function readWatermark(db, dbPath = _dbPath) {
  // composite, not bare MAX(rowid): rows are INSERTed as status='running'
  // with zeroed tokens and completed via in-place UPDATE — rowid survives an
  // UPDATE, so a bare-rowid watermark would freeze the speed/fill caches for
  // a session's LAST turn until some future row INSERTs.
  // MAX(rowid) hits the B-tree rightmost leaf (~0.004ms) and COUNT(*) walks
  // the narrowest index (~0.01ms). Avoid full-scanning model_usage for
  // MAX(completed_at) on every 3s tick (~18ms on 88K rows): scan only the
  // recent rowid tail (~0.07ms) and run one full-table reconciliation every
  // 60s to catch rare completions of very old running rows outside the window.
  const now = nowMs();
  const w = Number(db.prepare('SELECT COALESCE(MAX(rowid), 0) AS w FROM model_usage').get()?.w || 0);
  const c = Number(db.prepare('SELECT COUNT(*) AS c FROM model_usage').get()?.c || 0);
  const needFull =
    _wmState.dbPath !== dbPath ||
    _wmState.lastFullAt <= 0 ||
    now - _wmState.lastFullAt >= WATERMARK_FULL_RECONCILE_MS ||
    w < _wmState.lastMaxRowid ||
    w - _wmState.lastMaxRowid > WATERMARK_LOOKBACK_ROWS;
  let m;
  if (needFull) {
    const full = db.prepare('SELECT COALESCE(MAX(completed_at), 0) AS m FROM model_usage').get();
    m = Number(full?.m || 0);
    _wmState = { dbPath, lastMaxRowid: w, fullCompletedAt: m, lastFullAt: now };
    _stats.watermarkFullScans++;
  } else {
    const floor = Math.max(0, Math.min(_wmState.lastMaxRowid, w) - WATERMARK_LOOKBACK_ROWS);
    const tail = db.prepare(
      'SELECT COALESCE(MAX(completed_at), 0) AS m FROM model_usage WHERE rowid > ?',
    ).get(floor);
    const tailM = Number(tail?.m || 0);
    m = Math.max(_wmState.fullCompletedAt, tailM);
    _wmState.lastMaxRowid = w;
    if (m > _wmState.fullCompletedAt) _wmState.fullCompletedAt = m;
    _stats.watermarkFastReads++;
  }
  return `${w}:${c}:${m}`;
}

// Allow callers (e.g. daemon refresh cycles) to compute one watermark and reuse
// it across fetchUsage() + fetchSpeed() in the same tick.
export function readUsageWatermark() {
  try {
    const db = usageDb();
    return readWatermark(db, _dbPath);
  } catch {
    return null;
  }
}

function readLiveSessionIds(db) {
  try {
    return db.prepare('SELECT session_id FROM session_runtime_presence').all().map((r) => r.session_id);
  } catch {
    return null;
  }
}

/* ---- provider catalog & classification (read-only v2/config.json) ----- */

// Pure metadata projection of ~/.zcode/v2/config.json: provider display name,
// protocol kind, and per-model context window limit. Credentials/baseURL are
// never stored or returned. Keyed by (path, mtimeMs, size) so config edits
// hot-reload on the next tick without extra I/O in steady state.
let _providerCatalogCache = { path: null, mtimeMs: -1, size: -1, map: null };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readProviderCatalog() {
  const cfgPath = v2ConfigPath();
  let st;
  try {
    st = statSync(cfgPath);
  } catch {
    return null;
  }
  if (
    _providerCatalogCache.map &&
    _providerCatalogCache.path === cfgPath &&
    _providerCatalogCache.mtimeMs === st.mtimeMs &&
    _providerCatalogCache.size === st.size
  ) {
    return _providerCatalogCache.map;
  }
  const map = new Map();
  try {
    const raw = JSON.parse(readFileSync(cfgPath, 'utf8'));
    const prov = raw && typeof raw.provider === 'object' ? raw.provider : null;
    if (prov) {
      for (const [id, entry] of Object.entries(prov)) {
        if (!entry || typeof entry !== 'object') continue;
        const modelsExact = new Map();
        const modelsLower = new Map();
        if (entry.models && typeof entry.models === 'object') {
          for (const [mid, m] of Object.entries(entry.models)) {
            const ctx = Number(m?.limit?.context);
            if (Number.isFinite(ctx) && ctx > 0) {
              modelsExact.set(mid, ctx);
              modelsLower.set(mid.toLowerCase(), ctx);
            }
          }
        }
        map.set(id, {
          id,
          name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : null,
          protocol: typeof entry.kind === 'string' && entry.kind.trim() ? entry.kind.trim() : null,
          modelsExact,
          modelsLower,
        });
      }
    }
  } catch { /* garbled v2 config → empty catalog, fail open to defaults */ }
  _providerCatalogCache = { path: cfgPath, mtimeMs: st.mtimeMs, size: st.size, map };
  return map;
}

/* Host plan kinds (app.asar provider schema `{family, planKind}`): the tier
 * axis orthogonal to the account family. db rows name the paid personal plan
 * `account:bigmodel-individual-coding-plan`; `offpeak-idle-plan` is the host's
 * canonical id after its own legacy→canonical rewrite. */
const PLAN_KIND_RE = /^(?:account|builtin):(?:bigmodel|zai)-(start-plan|individual-coding-plan|team-coding-plan|offpeak-idle-plan)\b/i;
const PLAN_LABELS = {
  'start-plan': 'Start Plan',
  'individual-coding-plan': 'Coding Plan',
  'team-coding-plan': 'Team Coding Plan',
  'offpeak-idle-plan': 'Coding Plan',
};

/* Tier of an official plan provider id, or null for everything else. The host
 * labels the start-plan entry "BigModel- Coding Plan" in v2 config too, so the
 * tier can only be read off the id — never off entry.name. */
export function planKindOf(providerId) {
  const raw = typeof providerId === 'string' ? providerId.trim() : '';
  if (!raw) return null;
  if (/^offpeak-idle-plan$/i.test(raw)) return 'offpeak-idle-plan';
  const m = PLAN_KIND_RE.exec(raw);
  return m ? m[1].toLowerCase() : null;
}

export function classifyProvider(providerId) {
  const raw = typeof providerId === 'string' ? providerId.trim() : '';
  if (!raw) return null;
  // `offpeak-idle-plan` is the host's canonical id for the off-peak idle plan
  // (its own legacy→canonical map rewrites account:zai-offpeak-idle-plan to
  // this bare form); it is a plan, not a third-party provider.
  if (/^(?:account|builtin):(?:bigmodel|zai)-.*plan\b/i.test(raw) || /^offpeak-idle-plan$/i.test(raw)) return 'plan';
  if (/^(?:account|builtin):(?:bigmodel|zai)$/i.test(raw)) return 'apikey';
  return 'third';
}

function catalogEntryFor(catalog, providerId) {
  if (!catalog || !providerId) return null;
  if (catalog.has(providerId)) return catalog.get(providerId);
  // account:bigmodel-* / account:zai-* mirror the family's builtin plan
  // entries in config.json, picked by tier: a start-plan route reads the
  // start-plan entry, every other tier the coding-plan one.
  if (!/^account:(?:bigmodel|zai)-.*plan\b/i.test(providerId)) return null;
  const fam = familyFor(/^account:zai-/i.test(providerId) ? 'zai' : 'bigmodel');
  const startPlan = planKindOf(providerId) === 'start-plan';
  const primary = startPlan ? fam.startPlan : fam.codingPlan;
  const fallback = startPlan ? fam.codingPlan : fam.startPlan;
  return catalog.get(primary) || catalog.get(fallback) || null;
}

function modelContextFromEntry(entry, modelId) {
  if (!entry || !modelId) return 0;
  const raw = String(modelId).trim();
  if (!raw) return 0;
  return entry.modelsExact.get(raw) || entry.modelsLower.get(raw.toLowerCase()) || 0;
}

export function resolveProviderInfo(providerId, modelId = null) {
  const id = typeof providerId === 'string' && providerId.trim() ? providerId.trim() : null;
  const kind = classifyProvider(id);
  const catalog = readProviderCatalog();
  const entry = id ? catalogEntryFor(catalog, id) : null;
  const planKind = kind === 'plan' ? planKindOf(id) : null;
  let name = entry?.name || null;
  if (kind === 'plan') {
    name = PLAN_LABELS[planKind] || 'Coding Plan';
  } else if (kind === 'apikey') {
    name = /^[^:]+:zai$/i.test(id || '') ? 'Z.ai API' : 'BigModel API';
  } else if (!name && id) {
    const stripped = id.replace(/^(?:account|builtin):/i, '');
    name = UUID_RE.test(stripped) ? 'custom' : stripped;
  }
  return {
    providerId: id,
    providerKind: kind,
    planKind,
    providerName: name,
    protocol: entry?.protocol || null,
    modelContext: modelContextFromEntry(entry, modelId),
  };
}

/* ---- context: live conversation fill (context "vial") ---------------- */

/* Context-window capacity. 5.x family runs a 1M-token config limit
 * (zcode docs: GLM-5.4 "1M 上下文"; GLM-5.3-Flash config limit 1,048,576).
 * The upstream project's "512K" label belongs to Antigravity/Claude — not
 * adopted. Precedence: explicit config.json `contextCapacity` override >
 * ~/.zcode/v2/config.json provider model `limit.context` > 1M default. */
const CAPACITY_DEFAULT = 1_048_576;
let capacityOverride = null;
export function setCapacityOverride(map) {
  capacityOverride = map && typeof map === 'object' ? map : null;
}
function resolveCapacity(model, providerInfo = null) {
  const m = String(model || '');
  for (const [prefix, cap] of Object.entries(capacityOverride || {})) {
    if (m.startsWith(prefix) && cap > 0) return { capacity: cap, source: 'override' };
  }
  if (providerInfo && providerInfo.modelContext > 0) {
    return { capacity: providerInfo.modelContext, source: 'config' };
  }
  return { capacity: CAPACITY_DEFAULT, source: 'default' };
}
function capacityFor(model, providerInfo = null) {
  return resolveCapacity(model, providerInfo).capacity;
}

/* Compact, credential-free projection of the v2 provider catalog for the
 * renderer (v0.21.x draft card). An unsent draft has no model_usage row, so
 * the daemon cannot resolve provider metadata for it — the page knows the
 * selected provider/model from the host DOM but not the display name,
 * protocol, or model context limit. This snapshot rides every setData push:
 *   { [providerId]: { name, protocol, models: { [modelId]: { capacity, source } } } }
 * Capacity is pre-resolved with the same precedence as fetchContext
 * (contextCapacity override > config limit), so the draft card matches the
 * post-turn card exactly. options/apiKey/baseURL never enter the catalog
 * cache (readProviderCatalog drops them), and this projection only copies
 * the three display fields. */
export function providerCatalogSnapshot() {
  const cat = readProviderCatalog();
  if (!cat || cat.size === 0) return null;
  const out = {};
  for (const [id, entry] of cat) {
    const models = {};
    for (const [mid, ctx] of entry.modelsExact) {
      const cap = resolveCapacity(mid, { modelContext: ctx });
      models[mid] = { capacity: cap.capacity, source: cap.source };
    }
    out[id] = { name: entry.name, protocol: entry.protocol, models };
  }
  return out;
}

function querySessionTotals(db, sessionId) {
  if (!sessionId) return null;
  try {
    const r = db.prepare(
      `SELECT COUNT(*) AS turns,
              COALESCE(SUM(input_tokens), 0) AS tokensIn,
              COALESCE(SUM(output_tokens), 0) AS tokensOut,
              COALESCE(SUM(cache_read_input_tokens), 0) AS cacheRead
         FROM model_usage
        WHERE status = 'completed' AND session_id = ?
          AND (query_source = 'main_turn' OR query_source IS NULL OR query_source = '')`,
    ).get(sessionId);
    if (!r || !(Number(r.turns) > 0)) return null;
    return {
      turns: Number(r.turns || 0),
      tokensIn: Number(r.tokensIn || 0),
      tokensOut: Number(r.tokensOut || 0),
      cacheRead: Number(r.cacheRead || 0),
    };
  } catch {
    return null;
  }
}

/* Best available approximation of a conversation's context fill:
 * the latest completed request's input + output. Here input_tokens is the
 * TOTAL prompt (cache_read_input_tokens & cache_creation_input_tokens are
 * breakdown subsets, not additive) and output_tokens already includes
 * reasoning_tokens (verified live 2026-12-01 against 2,141 reasoning rows:
 * computed_total_tokens === input_tokens + output_tokens on 100% of rows).
 *
 * v0.11.0 session following: pass the UI-focused session id (probe-verified
 * `data-session-id` on the host pane) for a strict per-session pick. Without
 * one, scopes to `session_runtime_presence` rows when present, else the
 * global latest row (app closed / stale presence). The fill-source filter
 * below applies to BOTH paths — v0.10.2's unfiltered global pick could read
 * a ~235-token session_title row as near-zero fill; skipping those rows is a
 * deliberate fix, so the no-sid path is NOT byte-identical to v0.10.2.
 *
 * Fill-source filter mirrors fetchSpeed: auxiliary calls are never
 * conversation fill. Verified live 2026-12-02 the only query_sources are
 * main_turn / session_title / compact / target_completion_verification —
 * a fresh session's ~235-token title-generation row must not read as fill.
 * A completed `compact` row NEWER than the latest main_turn row means the
 * transcript was just compacted: the pre-compaction fill is stale and the
 * real new fill only re-appears with the next turn → compacted snapshot. */
export function fetchContext(sessionId = null) {
  try {
    const out = fetchContextQuery(sessionId);
    clearDbError('context');
    return out;
  } catch (e) {
    setDbError('context', e);
    return null; // module contract: failures are returned, never thrown
  }
}

function fetchContextQuery(sessionId) {
  const db = usageDb();
  const hasProviderCol = tableColumns(db, 'model_usage').has('provider_id');
  const provSel = hasProviderCol ? 'provider_id AS providerId,' : 'NULL AS providerId,';
  const SRC = `AND (query_source = 'main_turn' OR query_source IS NULL OR query_source = '')`;
  if (sessionId) {
    // single scan: latest completed fill-source row, compact included as a
    // candidate so "compacted with no turn since" is one query, not two
    const row = db.prepare(
      `SELECT session_id AS sessionId, ${provSel} model_id AS model,
              query_source AS src,
              input_tokens AS input, output_tokens AS output,
              cache_creation_input_tokens AS cacheWrite,
              cache_read_input_tokens AS cacheRead,
              completed_at AS at
         FROM model_usage
        WHERE status = 'completed' AND session_id = ?
          AND (query_source IN ('main_turn', 'compact') OR query_source IS NULL OR query_source = '')
        ORDER BY started_at DESC, rowid DESC LIMIT 1`,
    ).get(sessionId);
    if (!row) {
      return {
        sessionId, providerId: null, providerKind: null, planKind: null, providerName: null, protocol: null,
        model: null, input: 0, output: 0,
        cacheRead: 0, cacheWrite: 0, tokens: 0, capacity: 0, capacitySource: null, at: null,
        sessionUsage: null, compacted: false, empty: true,
      };
    }
    const pinfo = resolveProviderInfo(row.providerId, row.model);
    const cap = resolveCapacity(row.model || '', pinfo);
    if (row.src === 'compact') {
      return {
        sessionId,
        providerId: pinfo.providerId,
        providerKind: pinfo.providerKind,
        planKind: pinfo.planKind,
        providerName: pinfo.providerName,
        protocol: pinfo.protocol,
        model: row.model, input: 0, output: 0,
        cacheRead: 0, cacheWrite: 0, tokens: 0,
        capacity: cap.capacity, capacitySource: cap.source,
        at: row.at, sessionUsage: querySessionTotals(db, sessionId),
        compacted: true, empty: true,
      };
    }
    const input = Number(row.input || 0);
    const output = Number(row.output || 0);
    return {
      sessionId: row.sessionId,
      providerId: pinfo.providerId,
      providerKind: pinfo.providerKind,
      planKind: pinfo.planKind,
      providerName: pinfo.providerName,
      protocol: pinfo.protocol,
      model: row.model,
      input,
      output,
      cacheRead: Number(row.cacheRead || 0),
      cacheWrite: Number(row.cacheWrite || 0),
      tokens: input + output,
      capacity: cap.capacity,
      capacitySource: cap.source,
      at: row.at,
      sessionUsage: querySessionTotals(db, row.sessionId),
      compacted: false,
    };
  }
  const pick = (live) => db.prepare(
    `SELECT session_id AS sessionId, ${provSel} model_id AS model,
            input_tokens AS input, output_tokens AS output,
            cache_creation_input_tokens AS cacheWrite,
            cache_read_input_tokens AS cacheRead,
            completed_at AS at
       FROM model_usage
      WHERE status = 'completed'${SRC}${live ? ` AND session_id IN (${live.map(() => '?').join(',')})` : ''}
      ORDER BY started_at DESC, rowid DESC LIMIT 1`,
  ).get(...(live || []));
  const live = readLiveSessionIds(db);
  const row = pick(live?.length ? live : null) || pick(null);
  if (!row) return null;
  const pinfo = resolveProviderInfo(row.providerId, row.model);
  const cap = resolveCapacity(row.model || '', pinfo);
  const input = Number(row.input || 0);
  const output = Number(row.output || 0);
  const tokens = input + output;
  return {
    sessionId: row.sessionId,
    providerId: pinfo.providerId,
    providerKind: pinfo.providerKind,
    planKind: pinfo.planKind,
    providerName: pinfo.providerName,
    protocol: pinfo.protocol,
    model: row.model,
    input,
    output,
    cacheRead: Number(row.cacheRead || 0),
    cacheWrite: Number(row.cacheWrite || 0),
    tokens,
    capacity: cap.capacity,
    capacitySource: cap.source,
    at: row.at,
    sessionUsage: querySessionTotals(db, row.sessionId),
    compacted: false,
  };
}

/* ---- workspace root (omni relative-path resolution) -------------------- */

/* The chat surface's relative path links (`src/foo.ts`, `../x/y`) need a base.
 * The truth already sits in the usage DB the daemon reads anyway:
 * `session.directory` is the workspace absolute path (v0.18 schema, probed
 * live 2026-11-27). v0.11.0 session following: pass the UI-focused session id
 * for its own directory (works for brand-new sessions — the row exists at
 * creation, before any usage). Without one, same live-session preference as
 * fetchContext: rows in `session_runtime_presence` win, else the globally
 * latest session. Returns an absolute directory string or null — never
 * throws. Cache is keyed per session id so a switch re-resolves instantly. */
let _wsCache = { at: 0, sid: null, root: null };
export function fetchWorkspaceRoot(sessionId = null) {
  const sidKey = sessionId || '__global__';
  if (nowMs() - _wsCache.at < 30_000 && _wsCache.sid === sidKey) return _wsCache.root;
  let root = null;
  try {
    const db = usageDb();
    if (sessionId) {
      const r = db.prepare(
        'SELECT directory FROM session WHERE id = ? AND directory IS NOT NULL',
      ).get(sessionId);
      if (r?.directory && typeof r.directory === 'string' && r.directory.startsWith('/')) {
        root = r.directory;
      }
    } else {
      const live = readLiveSessionIds(db);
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
    }
  } catch { /* db unavailable / schema drift — resolution just stays off */ }
  _wsCache = { at: nowMs(), sid: sidKey, root };
  return root;
}

/* ---- context breakdown: transcript composition (v0.17.1) -------------- */

/* Approximate the official "上下文容量" breakdown (messages / tools / other)
 * from the transcript the usage DB actually persists. The agent runtime's own
 * breakdown (chat.contextUsage.breakdown.*, app.asar) also counts request-time
 * blocks (system_prompt / skills / tool schemas) that are NOT stored in the
 * message/part tables, so a chars ratio here is the honest subset: user+
 * assistant text and reasoning → 消息, tool parts split by tool-name prefix
 * (mcp__* → MCP 工具, else 系统工具). Sum < ctx.tokens is request-time blocks;
 * the UI surfaces that gap rather than inventing per-category numbers.
 * Same session-scoping contract as fetchContext(): explicit id wins, else
 * live presence rows, else global latest. Returns null on any failure. */
let _cbCache = { at: 0, sid: null, rStamp: 0, value: null };
export function fetchContextBreakdown(sessionId = null) {
  const sidKey = sessionId || '__global__';
  if (_cbCache.value && _cbCache.sid === sidKey && nowMs() - _cbCache.at < 5_000) {
    const curRStamp = rolloutStamp(_cbCache.value.sessionId || sessionId);
    if (curRStamp === _cbCache.rStamp) return _cbCache.value;
  }
  let value = null;
  try {
    value = fetchContextBreakdownQuery(sessionId);
  } catch {
    value = null; // module contract: failures are returned, never thrown
  }
  _cbCache = {
    at: nowMs(),
    sid: sidKey,
    rStamp: value?.sessionId ? rolloutStamp(value.sessionId) : 0,
    value,
  };
  return value;
}

const MCP_TOOL_PREFIX = 'mcp__';
const BREAKDOWN_SCAN_MAX_PARTS = 4000; // newest-first cap; old sessions stay O(ms)

function fetchContextBreakdownQuery(sessionId) {
  const db = usageDb();
  // mirror fetchContext()'s session pick so the breakdown always describes
  // the same conversation as the fill number next to it
  let sid = sessionId || null;
  if (!sid) {
    const live = readLiveSessionIds(db);
    const row = (live?.length)
      ? db.prepare(
          `SELECT session_id AS sid FROM model_usage
            WHERE status = 'completed' AND session_id IN (${live.map(() => '?').join(',')})
            ORDER BY started_at DESC LIMIT 1`,
        ).get(...live)
      : null;
    sid = row?.sid || db.prepare(
      `SELECT session_id AS sid FROM model_usage
        WHERE status = 'completed' ORDER BY started_at DESC LIMIT 1`,
    ).get()?.sid || null;
    if (!sid) return null;
  }
  const rows = db.prepare(
    `SELECT p.data AS data FROM part p
      WHERE p.session_id = ?
      ORDER BY p.time_created DESC, p.rowid DESC
      LIMIT ?`,
  ).all(sid, BREAKDOWN_SCAN_MAX_PARTS);
  if (!rows.length) return null;
  let msgChars = 0; // non-synthetic user/assistant text + reasoning → 消息
  let msgTokens = 0;
  let sysTool = 0; // builtin tool calls+outputs (name not mcp__)
  let mcpTool = 0; // mcp__* tool calls+outputs
  let toolIoTokens = 0;
  const injAcc = createInjectionAccumulator();
  let scanned = 0;
  for (const { data } of rows) {
    if (typeof data !== 'string' || !data) continue;
    scanned++;
    try {
      const j = JSON.parse(data);
      const t = j?.type;
      if (t === 'tool') {
        const name = String(j?.tool || '');
        const st = j?.state || {};
        const inStr = typeof st.input === 'string'
          ? st.input
          : (st.input && typeof st.input === 'object' ? JSON.stringify(st.input) : '');
        const outStr = typeof st.output === 'string'
          ? st.output
          : (st.output && typeof st.output === 'object' ? JSON.stringify(st.output) : '');
        const n = inStr.length + outStr.length;
        toolIoTokens += estimateTextTokens(inStr) + estimateTextTokens(outStr);
        if (name.startsWith(MCP_TOOL_PREFIX)) mcpTool += n;
        else sysTool += n;
      } else if (t === 'text' || t === 'reasoning') {
        const txt = typeof j?.text === 'string' ? j.text : '';
        if (t === 'text' && j?.synthetic === true) {
          injAcc.add(txt);
        } else {
          msgChars += txt.length;
          msgTokens += estimateTextTokens(txt);
        }
      }
      // step-start/step-finish/timeline/file/compaction: bookkeeping or
      // request-time artifacts — counted in neither bucket (≈官方"其他")
    } catch { /* malformed row: skip */ }
  }
  if (!scanned) return null;
  const injChars = injAcc.chars();
  const rolloutInfo = readLatestMainTurnRollout(sid);
  let usageRows = [];
  try {
    usageRows = db.prepare(
      'SELECT tool_name AS name, COUNT(*) AS calls FROM tool_usage WHERE session_id = ? GROUP BY tool_name',
    ).all(sid);
  } catch { /* schema without tool_usage table */ }
  const toolAudit = mergeToolAudit(rolloutInfo, usageRows);
  const sysPromptChars = rolloutInfo?.available ? rolloutInfo.systemChars : 0;
  const toolSchemaChars = rolloutInfo?.available ? rolloutInfo.toolSchemaChars : 0;
  const sysSchemasTokens = rolloutInfo?.available
    ? (rolloutInfo.systemTokens + rolloutInfo.toolSchemaTokens)
    : 0;
  const total = msgChars + injChars + sysTool + mcpTool + sysPromptChars + toolSchemaChars;
  if (total <= 0) return null;
  const injSnap = injAcc.snapshot();
  return {
    sessionId: sid,
    scanned,
    truncated: scanned >= BREAKDOWN_SCAN_MAX_PARTS,
    messages: msgChars,
    injections: injChars,
    systemTools: sysTool,
    mcpTools: mcpTool,
    sysPromptChars,
    toolSchemaChars,
    total,
    estTokens: {
      messages: msgTokens,
      injections: injSnap.estTokens,
      sysSchemas: sysSchemasTokens,
      toolIo: toolIoTokens,
      total: msgTokens + injSnap.estTokens + sysSchemasTokens + toolIoTokens,
    },
    retention: rolloutInfo?.available ? rolloutInfo.messagesKind : 'none',
    recordedMessages: rolloutInfo?.available ? rolloutInfo.recordedMessages : null,
    messageCount: rolloutInfo?.available ? rolloutInfo.messageCount : null,
    injectionSummary: injSnap,
    toolAudit,
  };
}

/* ---- compaction events (v0.21.0): context compression lifecycle -------
 * The host persists one `part` row per compaction attempt (probe-verified
 * 2026-12-04: json_extract(data,'$.type')='compaction'; 104 rows live).
 * The row carries the full boundary payload we need for the vial-pop
 * compaction panel, all host-reported truth — nothing inferred:
 *   trigger            'auto' | 'manual' | 'reactive' (| 'partial' | 'session_memory' upstream)
 *   phase              'standalone_turn' | 'pre_request' | 'mid_turn' | 'reactive'
 *   timelineStatus     'running' → live compaction in progress (badge 态2);
 *                      'completed' / 'failed' / 'interrupted'
 *   compactBoundary    { preCompactTokenCount, truePostCompactTokenCount,
 *                        autoCompactThreshold, summarizedMessageCount,
 *                        summarySource, compactReason, … } — present on most
 *                        (but not all) rows; missing fields stay null.
 * Duration rides model_usage's same-turn `compact` row (query_source=
 * 'compact', probe-verified), joined on session + nearest completed_at.
 * Same session-scoping contract as fetchContext(): explicit id wins, else
 * live presence rows, else global latest. Failures return null. */
const COMPACTION_EVENTS_LIMIT = 8;   // panel history depth (newest first)

let _cmpCache = { at: 0, sid: null, value: null };

export function fetchCompactions(sessionId = null) {
  const sidKey = sessionId || '__global__';
  if (_cmpCache.value && _cmpCache.sid === sidKey && nowMs() - _cmpCache.at < 5_000) {
    return _cmpCache.value;
  }
  let value = null;
  try {
    value = fetchCompactionsQuery(sessionId);
  } catch {
    value = null; // module contract: failures are returned, never thrown
  }
  _cmpCache = { at: nowMs(), sid: sidKey, value };
  return value;
}

function fetchCompactionsQuery(sessionId) {
  const db = usageDb();
  // mirror fetchContext()'s session pick so the panel always describes the
  // same conversation as the fill number next to it
  let sid = sessionId || null;
  if (!sid) {
    const live = readLiveSessionIds(db);
    const row = (live?.length)
      ? db.prepare(
          `SELECT session_id AS sid FROM model_usage
            WHERE status = 'completed' AND session_id IN (${live.map(() => '?').join(',')})
            ORDER BY started_at DESC LIMIT 1`,
        ).get(...live)
      : null;
    sid = row?.sid || db.prepare(
      `SELECT session_id AS sid FROM model_usage
        WHERE status = 'completed' ORDER BY started_at DESC LIMIT 1`,
    ).get()?.sid || null;
    if (!sid) return { sessionId: null, events: [], threshold: null };
  }
  const rows = db.prepare(
    `SELECT p.data AS data FROM part p
      WHERE p.session_id = ?
        AND json_extract(p.data, '$.type') = 'compaction'
      ORDER BY p.time_updated DESC, p.rowid DESC
      LIMIT ?`,
  ).all(sid, COMPACTION_EVENTS_LIMIT * 4); // headroom: two rows per attempt
  // duration source: this session's completed compact usage rows (model_usage)
  // — start-time matches the attempt's time.start, duration_ms is the wall time
  let durations = [];
  try {
    durations = db.prepare(
      `SELECT started_at AS at, duration_ms AS durationMs
         FROM model_usage
        WHERE session_id = ? AND query_source = 'compact' AND status = 'completed'
          AND duration_ms IS NOT NULL
        ORDER BY started_at DESC LIMIT 32`,
    ).all(sid);
  } catch { /* pre-usage-schema host: durations stay null */ }

  /* Each compaction attempt writes TWO part rows sharing one boundaryId
   * (probe-verified 2026-12-04): an attempt-start row ({time:{start,end},
   * top-level preCompactTokenCount/truePostCompactTokenCount, no
   * compactBoundary}) and an attempt-end row ({compactBoundary:{…,
   * autoCompactThreshold, summarizedMessageCount}, no time}). Pair them by
   * boundaryId so one merged event carries everything; a lone end row
   * (attempt-start purged) still renders with null time/duration. */
  const byBoundary = new Map();
  const order = []; // newest attempt first (rows are newest-first)
  let latestThreshold = null;
  for (const { data } of rows) {
    if (typeof data !== 'string' || !data) continue;
    let j;
    try { j = JSON.parse(data); } catch { continue; }
    if (j?.type !== 'compaction') continue;
    const b = (j.compactBoundary && typeof j.compactBoundary === 'object') ? j.compactBoundary : null;
    const bid = typeof j.boundaryId === 'string' ? j.boundaryId
      : (typeof b?.boundaryId === 'string' ? b.boundaryId : null);
    const thr = nonNeg(b?.autoCompactThreshold);
    if (thr !== null && latestThreshold === null) latestThreshold = thr;
    let slot = bid ? byBoundary.get(bid) : null;
    const fresh = slot === undefined; // first sighting of this attempt
    if (fresh) {
      slot = { at: null, durationMs: null, trigger: null, phase: null, status: null,
        reason: null, preTokens: null, postTokens: null, summarizedMessages: null,
        summarySource: null, running: false, boundaryId: bid };
      if (bid) byBoundary.set(bid, slot);
      order.push(slot);
    }
    // attempt-start row fields
    if (j.time && typeof j.time === 'object') {
      const t = nonNeg(j.time.start);
      if (t !== null) slot.at = t;
    }
    slot.preTokens = slot.preTokens ?? nonNeg(j.preCompactTokenCount);
    slot.postTokens = slot.postTokens ?? nonNeg(j.truePostCompactTokenCount) ?? nonNeg(j.postCompactTokenCount);
    if (slot.trigger === null && typeof j.trigger === 'string') slot.trigger = j.trigger;
    if (slot.phase === null && typeof j.phase === 'string') slot.phase = j.phase;
    if (slot.reason === null && typeof j.compactReason === 'string') slot.reason = j.compactReason;
    if (j.timelineStatus === 'running') slot.running = true;
    if (slot.status === null && typeof j.timelineStatus === 'string') slot.status = j.timelineStatus;
    // attempt-end row fields (compactBoundary.*)
    if (b) {
      slot.preTokens = slot.preTokens ?? nonNeg(b.preCompactTokenCount);
      slot.postTokens = slot.postTokens ?? nonNeg(b.truePostCompactTokenCount) ?? nonNeg(b.postCompactTokenCount);
      if (slot.summarizedMessages === null) slot.summarizedMessages = nonNeg(b.summarizedMessageCount);
      if (slot.summarySource === null && typeof b.summarySource === 'string') slot.summarySource = b.summarySource;
      if (slot.reason === null && typeof b.compactReason === 'string') slot.reason = b.compactReason;
    }
    if (order.length >= COMPACTION_EVENTS_LIMIT && !fresh) continue;
  }
  // duration join: model_usage compact rows by start-time proximity (±10s)
  for (const ev of order) {
    if (ev.at == null) continue;
    let best = null;
    for (const d of durations) {
      const gap = Math.abs(Number(d.at) - ev.at);
      if (gap <= 10_000 && (best === null || gap < best.gap)) best = { gap, durationMs: Number(d.durationMs) || null };
    }
    ev.durationMs = best?.durationMs ?? null;
  }
  const events = order.slice(0, COMPACTION_EVENTS_LIMIT).map((ev) => ({
    at: ev.at,
    trigger: ev.trigger,
    phase: ev.phase,
    status: ev.status,
    reason: ev.reason,
    preTokens: ev.preTokens,
    postTokens: ev.postTokens,
    summarizedMessages: ev.summarizedMessages,
    summarySource: ev.summarySource,
    durationMs: ev.durationMs,
    running: ev.running,
  }));
  return { sessionId: sid, events, threshold: latestThreshold };
}

function nonNeg(v) {
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/* ---- usage: today's token burn from db.sqlite ------------------------ */

let _usageCache = null; // { dbPath, since, watermark, value }

export function fetchUsage(opts = null) {
  try {
    return fetchUsageQuery(opts);
  } catch (e) {
    setDbError('usage', e);
    return null; // module contract: failures are returned, never thrown
  }
}

function fetchUsageQuery(opts = null) {
  const dayStart = new Date(nowMs());
  dayStart.setHours(0, 0, 0, 0);
  const since = dayStart.getTime(); // started_at is epoch millis
  const db = usageDb();
  const dbPath = _dbPath;
  const watermark =
    typeof opts === 'string'
      ? opts
      : (opts && typeof opts.watermark === 'string' ? opts.watermark : readWatermark(db, dbPath));
  if (
    _usageCache &&
    _usageCache.dbPath === dbPath &&
    _usageCache.since === since &&
    _usageCache.watermark === watermark
  ) {
    _stats.usageCacheHits++;
    return { ..._usageCache.value, models: _usageCache.value.models.map((m) => ({ ...m })) };
  }
  // Subagent requests live in child sessions tagged query_source = 'subagent'
  // (verified live 2026-12-03: 35,720 rows, zero exceptions), so the split is
  // a conditional sum over the same scan — no second pass.
  const totals = db.prepare(
    `SELECT COUNT(*) AS requests,
            COALESCE(SUM(input_tokens),0) AS tokensIn,
            COALESCE(SUM(output_tokens),0) AS tokensOut,
            COALESCE(SUM(cache_read_input_tokens),0) AS cacheRead,
            COALESCE(SUM(cache_creation_input_tokens),0) AS cacheWrite,
            COUNT(CASE WHEN query_source = 'subagent' THEN 1 END) AS subagentRequests,
            COALESCE(SUM(CASE WHEN query_source = 'subagent' THEN input_tokens END),0) AS subagentTokensIn,
            COALESCE(SUM(CASE WHEN query_source = 'subagent' THEN output_tokens END),0) AS subagentTokensOut
       FROM model_usage
      WHERE started_at >= ? AND status = 'completed'`,
  ).get(since);
  const models = db.prepare(
    `SELECT model_id AS model, COUNT(*) AS count,
            COALESCE(SUM(output_tokens),0) AS output,
            COALESCE(SUM(CASE WHEN query_source = 'subagent' THEN output_tokens END),0) AS subagentOutput
       FROM model_usage
      WHERE started_at >= ? AND status = 'completed'
      GROUP BY model_id ORDER BY output DESC LIMIT 5`,
  ).all(since);
  const value = { ...totals, models };
  clearDbError('usage');
  _usageCache = { dbPath, since, watermark, value };
  return { ...value, models: models.map((m) => ({ ...m })) };
}

/* ---- speed / TTFT / subagent telemetry ------------------------------- */

const SPEED_CACHE_MAX_SESSIONS = 32;
const _speedCache = new Map();
let _providerSlopeCache = { dbPath: null, map: new Map() }; // providerId -> { immediate, settled, watermark, at }
/* PRAGMA table_info per open connection: offline fixtures and older hosts may
 * lack session.title / model_usage.agent, so those columns are read only when
 * present. Keyed by the connection — a reopen after a host schema upgrade
 * sees the new columns. */
const _columnCache = new WeakMap();

function tableColumns(db, table) {
  let tables = _columnCache.get(db);
  if (!tables) _columnCache.set(db, (tables = new Map()));
  let cols = tables.get(table);
  if (!cols) {
    try {
      cols = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    } catch {
      cols = new Set();
    }
    tables.set(table, cols);
  }
  return cols;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/* Detect providers that emit the first chunk BEFORE reasoning finishes ("first
 * chunk immediate"): regress time_to_first_token_ms on reasoning_tokens across
 * historical completed main-turn reasoning samples for the provider. If n >= 5
 * and the OLS slope < 2.0 ms/token, first_token_at marks the start of
 * generation rather than post-reasoning output, so generation window uses
 * (completed_at - first_token_at) instead of (completed_at - started_at).
 * Once settled (>= 5 samples), this is a stable provider-side protocol trait —
 * cache for PROVIDER_SLOPE_TTL_MS instead of re-scanning 500 rows on every 3s
 * watermark bump. Unsettled (< 5 samples) stays watermark-keyed so new
 * providers promote immediately upon reaching 5 samples. */
function providerFirstChunkImmediate(db, providerId, dbPath, watermark) {
  if (!providerId) return false;
  if (_providerSlopeCache.dbPath !== dbPath) {
    _providerSlopeCache = { dbPath, map: new Map() };
  }
  const now = nowMs();
  const hit = _providerSlopeCache.map.get(providerId);
  if (hit) {
    if (hit.settled && now - hit.at < PROVIDER_SLOPE_TTL_MS) return hit.immediate;
    if (!hit.settled && hit.watermark === watermark) return hit.immediate;
  }
  const rows = db.prepare(
    `SELECT reasoning_tokens AS x, time_to_first_token_ms AS y
       FROM model_usage
      WHERE status = 'completed'
        AND (query_source = 'main_turn' OR query_source IS NULL OR query_source = '')
        AND provider_id = ?
        AND reasoning_tokens > 0
        AND time_to_first_token_ms IS NOT NULL
        AND time_to_first_token_ms >= 0
      ORDER BY started_at DESC, rowid DESC
      LIMIT 500`,
  ).all(providerId);
  let immediate = false;
  const n = rows.length;
  const settled = n >= REASONING_OLS_MIN_SAMPLES;
  if (settled) {
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const r of rows) {
      const x = Number(r.x);
      const y = Number(r.y);
      sx += x;
      sy += y;
      sxx += x * x;
      sxy += x * y;
    }
    const denom = n * sxx - sx * sx;
    if (denom > 0) {
      const slope = (n * sxy - sx * sy) / denom;
      immediate = slope < REASONING_OLS_SLOPE_THRESHOLD;
    }
  }
  _providerSlopeCache.map.set(providerId, { immediate, settled, watermark, at: now });
  return immediate;
}

function resolveActiveSessionId(db) {
  const pick = (live) => db.prepare(
    `SELECT session_id AS sessionId
       FROM model_usage
      WHERE status = 'completed'${live ? ` AND session_id IN (${live.map(() => '?').join(',')})` : ''}
      ORDER BY started_at DESC, rowid DESC LIMIT 1`,
  ).get(...(live || []));
  const live = readLiveSessionIds(db);
  const row = pick(live?.length ? live : null) || pick(null);
  return row?.sessionId || null;
}

function computeSubagentActive(lastSubagentAt, runningCount, now) {
  if (lastSubagentAt == null) return false;
  const age = now - lastSubagentAt;
  if (age >= -5_000 && age <= SUBAGENT_ACTIVE_WINDOW_MS) return true;
  if (runningCount > 0 && age >= -5_000 && age <= SUBAGENT_RUNNING_MAX_MS) return true;
  return false;
}

function emptySpeedSnapshot(sessionId = null) {
  return {
    sessionId,
    sessionAvgTps: null,
    lastTps: null,
    lastTtftMs: null,
    peakTps: null,
    recent: [],
    cacheAnomaly: null,
    cacheEvents: { events: [], latest: null },
    sampleCount: 0,
    mainOutTokens: 0,
    mainReqCount: 0,
    subagentTokens: 0,
    subagentActive: false,
    ownTokens: 0,
    subagentCount: 0,
    subagentAvgTps: null,
    subagentsTruncated: false,
    subagentTypes: [],
    subagents: [],
    subPeakTps: null,
    subCtxMaxPct: null,
  };
}

function cloneSpeedValue(v, subagentActive) {
  return {
    ...v,
    recent: v.recent.map((pt) => ({ ...pt })),
    cacheAnomaly: v.cacheAnomaly ? { ...v.cacheAnomaly } : null,
    cacheEvents: v.cacheEvents
      ? {
          events: v.cacheEvents.events.map((e) => ({ ...e })),
          latest: v.cacheEvents.latest ? { ...v.cacheEvents.latest } : null,
        }
      : { events: [], latest: null },
    subagentTypes: v.subagentTypes.map((t) => ({ ...t })),
    subagents: v.subagents.map((a) => ({ ...a, ctx: a.ctx ? { ...a.ctx } : null })),
    subagentActive,
  };
}

/* Detect buffered tail-flush bursts where the provider buffers output and emits
 * all tokens at the very end (<1.5s generation window, <6% of total request
 * duration, >=500 output tokens), preventing fake multi-thousand TPS spikes. */
export function isBufferedTailFlush(genMs, fullMs, outputTokens) {
  return (
    Number.isFinite(genMs) &&
    Number.isFinite(fullMs) &&
    Number.isFinite(outputTokens) &&
    genMs >= 0 &&
    genMs < TAIL_FLUSH_MAX_GEN_MS &&
    fullMs > 0 &&
    genMs / fullMs < TAIL_FLUSH_MAX_RATIO &&
    outputTokens >= TAIL_FLUSH_MIN_TOKENS
  );
}

function quantileSorted(sorted, q) {
  const n = sorted.length;
  if (n === 0) return null;
  if (n === 1) return sorted[0];
  const pos = (n - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function computeRobustPeakTps(samples) {
  if (!samples.length) return null;
  const sustained = samples.filter(
    (s) => s.genMs >= PEAK_SUSTAINED_MIN_GEN_MS && s.out >= PEAK_SUSTAINED_MIN_TOKENS,
  );
  const pool = (sustained.length > 0 ? sustained : samples).map((s) => s.out / (s.genMs / 1000));
  if (!pool.length) return null;
  const sorted = pool.slice().sort((a, b) => a - b);
  if (sorted.length < 4) return round1(sorted[sorted.length - 1]);
  const q1 = quantileSorted(sorted, 0.25);
  const q3 = quantileSorted(sorted, 0.75);
  const iqr = Math.max(0, q3 - q1);
  const fence = Math.max(q3 + 1.5 * iqr, q3 * 1.25);
  const inliers = sorted.filter((v) => v <= fence);
  const best = inliers.length ? inliers[inliers.length - 1] : sorted[sorted.length - 1];
  return round1(best);
}

function detectCacheAnomaly(samples) {
  if (samples.length < 2) return null;
  const cur = samples[samples.length - 1];
  const prev = samples[samples.length - 2];
  if (!cur.modelId || prev.modelId !== cur.modelId) return null;
  if (cur.compactEpoch !== prev.compactEpoch) return null;
  if (prev.completedAt == null || cur.startedAt == null) return null;
  const gapMs = cur.startedAt - prev.completedAt;
  if (!Number.isFinite(gapMs) || gapMs < 0 || gapMs > CACHE_ANOMALY_MAX_GAP_MS) return null;
  if (prev.cacheRead < CACHE_ANOMALY_MIN_PREV_READ || prev.inputTokens <= 0 || cur.inputTokens <= 0) {
    return null;
  }
  const prevRatio = Math.min(1, Math.max(0, prev.cacheRead / prev.inputTokens));
  if (prevRatio < CACHE_ANOMALY_MIN_PREV_RATIO) return null;
  const curRatio = Math.min(1, Math.max(0, cur.cacheRead / cur.inputTokens));
  const prevHit = Math.round(prevRatio * 100);
  const curHit = Math.round(curRatio * 100);
  const gapSec = Math.round(gapMs / 1000);
  if (cur.cacheRead === 0) {
    return { kind: 'cleared', prevHit, curHit: 0, gapSec };
  }
  if (prevRatio - curRatio >= CACHE_ANOMALY_DROP_PP && curRatio < CACHE_ANOMALY_MAX_CUR_RATIO) {
    return { kind: 'dropped', prevHit, curHit, gapSec };
  }
  return null;
}

/* Cache-tab event scan (v0.20.0): the latest cliff (existing detectCacheAnomaly
 * semantics) plus model switches, over the SAME timed sample list fetchSpeed
 * already builds — no extra queries. Returns { events, latest }:
 *   events — full recent history, oldest first, capped to the last
 *            CACHE_EVENTS_LIMIT entries for the vial-pop cache tab cards;
 *   latest — the most recent event regardless of kind (tab badge dot).
 * Cliff events reuse the anomaly thresholds but are detected across the whole
 * sample window (detectCacheAnomaly only judges the final pair). Model switch
 * events are informational (green card): the turn whose modelId differs from
 * the previous sample's, with the next turn's hit as the "re-warm" evidence. */
function detectCacheEvents(samples) {
  const events = [];
  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const cur = samples[i];
    if (prev.modelId !== cur.modelId) {
      const warm = samples[i + 1] && samples[i + 1].modelId === cur.modelId
        ? samples[i + 1]
        : null;
      events.push({
        kind: 'model_switch',
        at: cur.completedAt,
        model: cur.modelId,
        prevModel: prev.modelId,
        fromHit: prev.inputTokens > 0
          ? Math.round(Math.min(1, Math.max(0, prev.cacheRead / prev.inputTokens)) * 100)
          : null,
        warmHit: warm && warm.inputTokens > 0
          ? Math.round(Math.min(1, Math.max(0, warm.cacheRead / warm.inputTokens)) * 100)
          : null,
      });
      continue; // a switch turn is never also a cliff turn (same guard as anomaly)
    }
    if (!cur.modelId || cur.compactEpoch !== prev.compactEpoch) continue;
    if (prev.completedAt == null || cur.startedAt == null) continue;
    const gapMs = cur.startedAt - prev.completedAt;
    if (!Number.isFinite(gapMs) || gapMs < 0) continue;
    if (prev.cacheRead < CACHE_ANOMALY_MIN_PREV_READ || prev.inputTokens <= 0 || cur.inputTokens <= 0) continue;
    const prevRatio = Math.min(1, Math.max(0, prev.cacheRead / prev.inputTokens));
    if (prevRatio < CACHE_ANOMALY_MIN_PREV_RATIO) continue;
    const curRatio = Math.min(1, Math.max(0, cur.cacheRead / cur.inputTokens));
    const prevHit = Math.round(prevRatio * 100);
    const curHit = Math.round(curRatio * 100);
    const gapSec = Math.round(gapMs / 1000);
    if (gapMs > CACHE_ANOMALY_MAX_GAP_MS) {
      /* informational cold start: the same cliff shape as 'cleared' but the
       * gap exceeded the anomaly window — an expected TTL expiry (idle >3min),
       * not a fault. Kept separate so the red family stays 3-min-strict. */
      if (cur.cacheRead === 0) {
        events.push({
          kind: 'cold', at: cur.completedAt, prevHit, curHit: 0,
          idleSec: gapSec,
          recomputeTokens: cur.inputTokens,
          warmHit: samples[i + 1] && samples[i + 1].modelId === cur.modelId && samples[i + 1].inputTokens > 0
            ? Math.round(Math.min(1, Math.max(0, samples[i + 1].cacheRead / samples[i + 1].inputTokens)) * 100)
            : null,
        });
      }
      continue; // over-window gaps never enter the red anomaly family
    }
    if (cur.cacheRead === 0) {
      events.push({ kind: 'cleared', at: cur.completedAt, prevHit, curHit: 0, gapSec });
    } else if (prevRatio - curRatio >= CACHE_ANOMALY_DROP_PP && curRatio < CACHE_ANOMALY_MAX_CUR_RATIO) {
      events.push({ kind: 'dropped', at: cur.completedAt, prevHit, curHit, gapSec });
    }
  }
  return {
    events: events.slice(-CACHE_EVENTS_LIMIT),
    latest: events.length > 0 ? events[events.length - 1] : null,
  };
}

/* One completed request → speed sample, or null when it cannot be timed.
 * Generation window: post-first-token when there is no reasoning; with
 * reasoning, post-first-token only for providers whose first chunk lands
 * before reasoning ends (OLS-detected), else the full started→completed span.
 * Buffered tail-flush bursts widen to the full request so a provider dumping
 * 500 tokens in 100ms cannot fake a multi-thousand TPS spike. Shared by the
 * main-session pass and the per-subagent pass: both report the same number. */
function speedSampleFromRow(r, db, dbPath, watermark) {
  const out = Number(r.outputTokens || 0);
  if (out <= 0 || r.completedAt == null) return null;
  const completedAt = Number(r.completedAt);
  const startedAt = r.startedAt != null ? Number(r.startedAt) : null;
  const firstTokenAt = r.firstTokenAt != null ? Number(r.firstTokenAt) : null;
  const reasoning = Number(r.reasoningTokens || 0);
  let genMs = null;
  if (reasoning <= 0) {
    if (firstTokenAt != null) genMs = completedAt - firstTokenAt;
  } else if (providerFirstChunkImmediate(db, r.providerId, dbPath, watermark)) {
    if (firstTokenAt != null) genMs = completedAt - firstTokenAt;
  } else if (startedAt != null) {
    genMs = completedAt - startedAt;
  }
  if (genMs == null || !Number.isFinite(genMs) || genMs < 0) return null;
  const fullMs = startedAt != null ? completedAt - startedAt : null;
  if (fullMs != null && isBufferedTailFlush(genMs, fullMs, out)) genMs = fullMs;
  if (genMs < SPEED_MIN_GEN_MS || genMs >= SPEED_MAX_GEN_MS) return null;
  let ttftMs = null;
  if (r.ttftMs != null && Number.isFinite(Number(r.ttftMs)) && Number(r.ttftMs) >= 0) {
    ttftMs = Math.round(Number(r.ttftMs));
  } else if (firstTokenAt != null && startedAt != null && firstTokenAt >= startedAt) {
    ttftMs = Math.round(firstTokenAt - startedAt);
  }
  return {
    out,
    genMs,
    ttftMs,
    tps: round1(out / (genMs / 1000)),
    startedAt,
    completedAt,
    modelId: typeof r.modelId === 'string' ? r.modelId : '',
    inputTokens: Number(r.inputTokens || 0),
    cacheRead: Number(r.cacheRead || 0),
  };
}

function emptySubagentRollup() {
  return { tokens: 0, lastAt: null, runningCount: 0, count: 0, avgTps: null, peakTps: null, ctxMaxPct: null, truncated: false, types: [], agents: [] };
}

/* Host values are namespaced (`zcode-Explore`, `zcode-documents:visual-judge`):
 * the product namespace is noise in a chip, a plugin namespace is not. */
function agentLabel(value) {
  return String(value || '').replace(/^zcode-/, '');
}

/* Per-subagent rollup over every descendant session, same token accounting as
 * the historical single total (completed input + output; input already
 * includes cache read/creation and output already includes reasoning, so
 * neither is added twice — verified live 2026-12-01).
 *
 * Two-step lookup, so a swarm of any size costs a bounded amount:
 *   1. index — one GROUP BY row per (session, agent type), any status:
 *      turns / tokens / last activity / in-flight requests. Always computed.
 *   2. detail — only for the SUBAGENT_DETAIL_MAX heaviest sessions: the
 *      latest SUBAGENT_ROW_WINDOW completed rows feed the same speed sampler
 *      as the main session, plus one latest fill row for context. On failure
 *      (e.g. a host SQLite without window functions) the index still stands
 *      and the list is simply empty. */
function subagentRollup(db, dbPath, watermark, kids) {
  const out = emptySubagentRollup();
  if (!kids.length) return out;
  const hasAgent = tableColumns(db, 'model_usage').has('agent');
  const agentExpr = hasAgent ? `COALESCE(agent, '')` : `''`;
  const index = new Map();
  for (let i = 0; i < kids.length; i += SUBAGENT_IN_CHUNK) {
    const chunk = kids.slice(i, i + SUBAGENT_IN_CHUNK);
    const marks = chunk.map(() => '?').join(',');
    const groups = db.prepare(
      `SELECT session_id AS sessionId, ${agentExpr} AS agent,
              COUNT(*) AS rows,
              COUNT(CASE WHEN status = 'completed' THEN 1 END) AS turns,
              COALESCE(SUM(CASE WHEN status = 'completed'
                                THEN COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0)
                                ELSE 0 END), 0) AS tokens,
              COALESCE(SUM(CASE WHEN status = 'completed' THEN COALESCE(input_tokens, 0) ELSE 0 END), 0) AS inputTokens,
              COALESCE(SUM(CASE WHEN status = 'completed' THEN COALESCE(output_tokens, 0) ELSE 0 END), 0) AS outputTokens,
              MAX(COALESCE(completed_at, started_at)) AS lastAt,
              SUM(CASE WHEN status NOT IN ('completed', 'error', 'cancelled') THEN 1 ELSE 0 END) AS runningCount
         FROM model_usage
        WHERE session_id IN (${marks})
        GROUP BY session_id${hasAgent ? `, ${agentExpr}` : ''}`,
    ).all(...chunk);
    for (const g of groups) {
      let e = index.get(g.sessionId);
      if (!e) {
        e = { sessionId: g.sessionId, agent: '', agentTokens: -1, agentRows: -1, turns: 0, tokens: 0, inputTokens: 0, outputTokens: 0, lastAt: null, running: 0 };
        index.set(g.sessionId, e);
      }
      e.turns += Number(g.turns || 0);
      e.tokens += Number(g.tokens || 0);
      e.inputTokens += Number(g.inputTokens || 0);
      e.outputTokens += Number(g.outputTokens || 0);
      e.running += Number(g.runningCount || 0);
      if (g.lastAt != null) {
        const at = Number(g.lastAt);
        if (e.lastAt == null || at > e.lastAt) e.lastAt = at;
      }
      // one session is one agent in practice; if it ever spans types the one
      // that consumed the most labels it (an untagged in-flight row is 0)
      const gTokens = Number(g.tokens || 0);
      const gRows = Number(g.rows || 0);
      if (gTokens > e.agentTokens || (gTokens === e.agentTokens && gRows > e.agentRows)) {
        e.agentTokens = gTokens;
        e.agentRows = gRows;
        e.agent = agentLabel(g.agent);
      }
    }
  }
  // heaviest first; ties break on recency then id so the list never
  // reshuffles between recomputes
  const ranked = [...index.values()].sort(
    (a, b) => b.tokens - a.tokens || (b.lastAt || 0) - (a.lastAt || 0) || (a.sessionId < b.sessionId ? -1 : 1),
  );
  out.count = ranked.length;
  for (const e of ranked) {
    out.tokens += e.tokens;
    out.runningCount += e.running;
    if (e.lastAt != null && (out.lastAt == null || e.lastAt > out.lastAt)) out.lastAt = e.lastAt;
  }
  const types = new Map();
  for (const e of ranked) {
    let t = types.get(e.agent);
    if (!t) types.set(e.agent, (t = { agent: e.agent, count: 0, tokens: 0 }));
    t.count++;
    t.tokens += e.tokens;
  }
  out.types = [...types.values()]
    .sort((a, b) => b.tokens - a.tokens || (a.agent < b.agent ? -1 : 1))
    .slice(0, SUBAGENT_TYPES_MAX);

  const detail = ranked.slice(0, SUBAGENT_DETAIL_MAX);
  out.truncated = ranked.length > detail.length;
  if (!detail.length) return out;
  const ids = detail.map((e) => e.sessionId);
  try {
    const d = subagentDetail(db, dbPath, watermark, ids, detail);
    out.agents = d.agents;
    if (d.totalGenMs > 0) out.avgTps = round1(d.totalOut / (d.totalGenMs / 1000));
    // swarm extremes cover the listed agents only: both track tokens consumed
    // (a full context is paid for again on every turn), so the heaviest hold them
    for (const a of d.agents) {
      if (a.peakTps != null && (out.peakTps == null || a.peakTps > out.peakTps)) out.peakTps = a.peakTps;
      if (a.ctx && a.ctx.usedPct > (out.ctxMaxPct ?? 0)) out.ctxMaxPct = a.ctx.usedPct;
    }
  } catch {
    // the index above still stands; only the per-agent list is lost — counted,
    // never silent
    _stats.subagentDetailErrors++;
  }
  return out;
}

function subagentDetail(db, dbPath, watermark, ids, detail) {
  const marks = ids.map(() => '?').join(',');
  const fillSrc = `status = 'completed' AND (query_source IN ('subagent', 'main_turn', 'compact') OR query_source IS NULL OR query_source = '')`;
  const latest = `ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY started_at DESC, rowid DESC)`;
  const rows = db.prepare(
    `SELECT sessionId, querySource, providerId, modelId, startedAt, firstTokenAt, completedAt, ttftMs,
            inputTokens, outputTokens, reasoningTokens, cacheRead, rowIdx
       FROM (
         SELECT session_id AS sessionId, query_source AS querySource, provider_id AS providerId,
                model_id AS modelId, started_at AS startedAt, first_token_at AS firstTokenAt,
                completed_at AS completedAt, time_to_first_token_ms AS ttftMs,
                input_tokens AS inputTokens, output_tokens AS outputTokens,
                reasoning_tokens AS reasoningTokens, cache_read_input_tokens AS cacheRead,
                rowid AS rowIdx, ${latest} AS rn
           FROM model_usage
          WHERE session_id IN (${marks}) AND ${fillSrc}
       )
      WHERE rn <= ?
      ORDER BY sessionId ASC, rowIdx ASC`,
  ).all(...ids, SUBAGENT_ROW_WINDOW);
  const fills = new Map();
  for (const f of db.prepare(
    `SELECT sessionId, modelId, querySource, inputTokens, outputTokens
       FROM (
         SELECT session_id AS sessionId, model_id AS modelId, query_source AS querySource,
                input_tokens AS inputTokens, output_tokens AS outputTokens, ${latest} AS rn
           FROM model_usage
          WHERE session_id IN (${marks}) AND ${fillSrc}
       )
      WHERE rn = 1`,
  ).all(...ids)) {
    fills.set(f.sessionId, f);
  }
  const titles = new Map();
  if (tableColumns(db, 'session').has('title')) {
    for (const t of db.prepare(`SELECT id, title FROM session WHERE id IN (${marks})`).all(...ids)) {
      titles.set(t.id, t.title);
    }
  }
  const bySession = new Map(detail.map((e) => [e.sessionId, []]));
  for (const r of rows) bySession.get(r.sessionId)?.push(r);

  const agents = [];
  let totalOut = 0;
  let totalGenMs = 0;
  for (const e of detail) {
    const samples = [];
    for (const r of bySession.get(e.sessionId)) {
      if (r.querySource === 'compact') continue;
      const s = speedSampleFromRow(r, db, dbPath, watermark);
      if (s) samples.push(s);
    }
    let tOut = 0;
    let tGen = 0;
    for (const s of samples) {
      tOut += s.out;
      tGen += s.genMs;
    }
    totalOut += tOut;
    totalGenMs += tGen;
    const last = samples.length ? samples[samples.length - 1] : null;
    // context fill mirrors fetchContext: the latest completed own request's
    // input + output. A compact row newer than every turn means the fill is
    // unknowable until the next turn.
    const f = fills.get(e.sessionId);
    const compacted = f?.querySource === 'compact';
    const capacity = capacityFor(f?.modelId || '');
    const ctxTokens = f && !compacted ? Number(f.inputTokens || 0) + Number(f.outputTokens || 0) : 0;
    agents.push({
      sessionId: e.sessionId,
      title: titles.has(e.sessionId) ? String(titles.get(e.sessionId) || '').slice(0, SUBAGENT_TITLE_MAX) : '',
      agent: e.agent,
      turns: e.turns,
      tokens: e.tokens,
      inputTokens: e.inputTokens,
      outputTokens: e.outputTokens,
      avgTps: tGen > 0 ? round1(tOut / (tGen / 1000)) : null,
      lastTps: last ? last.tps : null,
      peakTps: computeRobustPeakTps(samples),
      lastTtftMs: last ? last.ttftMs : null,
      lastAt: e.lastAt,
      running: e.running > 0,
      ctx: f
        ? { tokens: ctxTokens, capacity, usedPct: capacity > 0 ? round1((ctxTokens / capacity) * 100) : 0, compacted }
        : null,
    });
  }
  return { agents, totalOut, totalGenMs };
}

export function fetchSpeed(sessionId = null, opts = null) {
  try {
    return fetchSpeedQuery(sessionId, opts);
  } catch (e) {
    setDbError('speed', e);
    // module contract: failures are returned, never thrown — same shape the
    // no-session path below returns
    return emptySpeedSnapshot(sessionId || null);
  }
}

function fetchSpeedQuery(sessionId, opts = null) {
  const db = usageDb();
  const dbPath = _dbPath;
  const now = nowMs();
  const watermark =
    typeof opts === 'string'
      ? opts
      : (opts && typeof opts.watermark === 'string' ? opts.watermark : readWatermark(db, dbPath));
  // explicit session id (UI-focused pane) wins; else legacy presence/global pick
  const sid = sessionId || resolveActiveSessionId(db);
  if (!sid) return emptySpeedSnapshot(null);
  const cached = _speedCache.get(sid);
  if (cached && cached.dbPath === dbPath && cached.watermark === watermark) {
    _stats.speedCacheHits++;
    _speedCache.delete(sid);
    _speedCache.set(sid, cached);
    const subagentActive = computeSubagentActive(cached.lastSubagentAt, cached.runningCount, now);
    return cloneSpeedValue(cached.value, subagentActive);
  }

  const rows = db.prepare(
    `SELECT query_source AS querySource,
            provider_id AS providerId,
            model_id AS modelId,
            started_at AS startedAt,
            first_token_at AS firstTokenAt,
            completed_at AS completedAt,
            time_to_first_token_ms AS ttftMs,
            input_tokens AS inputTokens,
            output_tokens AS outputTokens,
            reasoning_tokens AS reasoningTokens,
            cache_read_input_tokens AS cacheRead
       FROM model_usage
      WHERE session_id = ?
        AND status = 'completed'
        AND (query_source IN ('main_turn', 'compact') OR query_source IS NULL OR query_source = '')
      ORDER BY started_at ASC, rowid ASC`,
  ).all(sid);
  clearDbError('speed');

  let totalOut = 0;
  let totalGenMs = 0;
  let ownTokens = 0;
  let compactEpoch = 0;
  // Whole-session accounting, taken before the speed-sample validity filter:
  // a turn that is too short/undated to yield a TPS sample still really
  // produced its tokens, so the dashboard's 会话累计输出 / 会话请求数 chips
  // must not inherit sampleCount's narrower denominator.
  let mainOutTokens = 0;
  let mainReqCount = 0;
  const samples = [];

  for (const r of rows) {
    // own consumption counts every completed own request, timed or not
    ownTokens += Number(r.inputTokens || 0) + Number(r.outputTokens || 0);
    if (r.querySource === 'compact') {
      compactEpoch++;
      continue;
    }
    mainReqCount++;
    mainOutTokens += Number(r.outputTokens || 0);
    const s = speedSampleFromRow(r, db, dbPath, watermark);
    if (!s) continue;
    s.idx = samples.length + 1;
    s.compactEpoch = compactEpoch;
    totalOut += s.out;
    totalGenMs += s.genMs;
    samples.push(s);
  }

  const sampleCount = samples.length;
  const lastSample = sampleCount > 0 ? samples[sampleCount - 1] : null;
  const peakTps = computeRobustPeakTps(samples);
  const recent = samples.slice(-RECENT_SPEED_LIMIT).map((s) => ({
    idx: s.idx,
    tps: s.tps,
    out: s.out,
    ttftMs: s.ttftMs,
    ts: s.completedAt,
    // per-turn cache hit ratio (0..1) for the vial-pop cache tab sparkline;
    // null when the row carries no usable input denominator
    hit: (s.inputTokens > 0 && s.cacheRead >= 0)
      ? Math.min(1, Math.max(0, s.cacheRead / s.inputTokens))
      : null,
  }));
  const cacheAnomaly = detectCacheAnomaly(samples);
  const cacheEvents = detectCacheEvents(samples);

  // Two-step lookup: resolve descendant session IDs first (~0.007ms when
  // none), then query model_usage by session_id IN (...) so SQLite picks
  // model_usage_session_turn_idx without scanning all 88K rows or requiring
  // an INDEXED BY hint (portable across unindexed fixtures).
  let kids = [];
  try {
    kids = db.prepare(
      `WITH RECURSIVE kids(id) AS (
         SELECT id FROM session WHERE parent_id = ?
         UNION
         SELECT s.id FROM session s JOIN kids k ON s.parent_id = k.id
       )
       SELECT id FROM kids`,
    ).all(sid).map((r) => r.id).filter(Boolean);
  } catch { /* session table absent / schema drift */ }
  let sub = emptySubagentRollup();
  try {
    sub = subagentRollup(db, dbPath, watermark, kids);
  } catch { /* model_usage drift: totals stay at zero */ }

  const subagentActive = computeSubagentActive(sub.lastAt, sub.runningCount, now);
  const value = {
    sessionId: sid,
    sessionAvgTps: sampleCount > 0 ? round1(totalOut / (totalGenMs / 1000)) : null,
    lastTps: lastSample ? lastSample.tps : null,
    lastTtftMs: lastSample ? lastSample.ttftMs : null,
    peakTps,
    recent,
    cacheAnomaly,
    cacheEvents,
    sampleCount,
    mainOutTokens,
    mainReqCount,
    subagentTokens: sub.tokens,
    subagentActive,
    ownTokens,
    subagentCount: sub.count,
    subagentAvgTps: sub.avgTps,
    subagentsTruncated: sub.truncated,
    subagentTypes: sub.types,
    subagents: sub.agents,
    subPeakTps: sub.peakTps,
    subCtxMaxPct: sub.ctxMaxPct,
  };
  _speedCache.delete(sid);
  if (_speedCache.size >= SPEED_CACHE_MAX_SESSIONS) {
    _speedCache.delete(_speedCache.keys().next().value);
  }
  _speedCache.set(sid, { dbPath, watermark, value, lastSubagentAt: sub.lastAt, runningCount: sub.runningCount });
  return cloneSpeedValue(value, subagentActive);
}

/* ---- session catalog: per-session lane list for the TPS dashboard ------
 * One read-only GROUP BY over the same WAL db, no credentials, no writes.
 * Main conversations only (parent_id IS NULL) — subagent child sessions are
 * summed as swarm counters per lane instead of exploding the list. Speed
 * figures reuse the robust per-sample math via a second indexed pass per lane
 * (speedSampleFromRow is shared, so lanes and the focused-session pane report
 * the same number). */

const CATALOG_WINDOW_MS = 24 * 3600 * 1000;
const CATALOG_MAX_SESSIONS = 12; // lanes kept in the snapshot (newest first)
// Every listed lane gets per-segment speed: the dashboard pool lists the whole
// snapshot, so a shorter window left older lanes with a bare "— tok/s"
// (review 2026-12-06). Measured on the live db at ~1ms per lane, so the full
// window adds only a few ms to a catalog rebuild that already costs tens of
// ms — and that rebuild is watermark-cached, so silent databases pay nothing.
const CATALOG_SPEED_SESSIONS = CATALOG_MAX_SESSIONS;
// "still working" freshness window after the last completed main turn: agent
// turns alternate streaming (a running row exists) with tool execution
// (no row at all), so the flag must ride the last completion, not the row.
// 90s covers long tool calls (Bash 120s cap minus streaming overlap) without
// lighting the lane for someone reading results. Bridged to config.json
// `genFreshSeconds` via the settings card (30 = snappy, 180 = long tools).
const CATALOG_GEN_FRESH_MS = 90_000;
let _genFreshMs = CATALOG_GEN_FRESH_MS;

export function setCatalogGenFreshMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return;
  _genFreshMs = Math.min(n, 10 * 60_000); // hard ceiling: never show a stale lane for >10min
}

let _catalogCache = null; // { dbPath, watermark, value }

export function fetchSessionCatalog(opts = null) {
  try {
    return fetchSessionCatalogQuery(opts);
  } catch (e) {
    setDbError('catalog', e);
    return emptySessionCatalog(); // module contract: failures are returned, never thrown
  }
}

function emptySessionCatalog() {
  return { sessions: [], truncated: false, windowMs: CATALOG_WINDOW_MS };
}

function fetchSessionCatalogQuery(opts = null) {
  const db = usageDb();
  const dbPath = _dbPath;
  const watermark =
    typeof opts === 'string'
      ? opts
      : (opts && typeof opts.watermark === 'string' ? opts.watermark : readWatermark(db, dbPath));
  if (_catalogCache && _catalogCache.dbPath === dbPath && _catalogCache.watermark === watermark) {
    _stats.catalogCacheHits++;
    // The `generating` flag is time-dependent (freshness window since the last
    // completed main turn), but the watermark only moves on DB writes — on a
    // fully silent DB the cached snapshot would keep a stale lane lit
    // indefinitely (observed live 2026-12-06: flag stuck 138s past the
    // window). Recompute just the flag against the current clock on every
    // read; the expensive catalog structure stays watermark-cached.
    return cloneSessionCatalog(recomputeGenerating(_catalogCache.value, db));
  }
  const since = nowMs() - CATALOG_WINDOW_MS;
  const now = nowMs();
  // Main conversations only: child (subagent) sessions hang off parent_id and
  // would flood the list; their burn is folded into the parent's swarm fields.
  // time_deleted IS NULL keeps wiped sessions out; draft rows (no session row)
  // never appear here since the JOIN is on the session table.
  const rows = db.prepare(
    `SELECT s.id AS sessionId,
            COALESCE(NULLIF(s.title, ''), '—') AS title,
            s.directory AS directory,
            MAX(s.time_updated, COALESCE(MAX(m.completed_at), 0)) AS updated,
            COUNT(CASE WHEN m.status NOT IN ('completed', 'error', 'cancelled')
                        AND (m.query_source IS NULL OR m.query_source = '' OR m.query_source = 'main_turn')
                        THEN 1 END) AS mainRunning,
            COUNT(CASE WHEN m.query_source = 'subagent' THEN 1 END) AS subReqs,
            COUNT(CASE WHEN m.query_source = 'subagent'
                        AND m.status NOT IN ('completed', 'error', 'cancelled') THEN 1 END) AS subRunning,
            COUNT(CASE WHEN m.query_source = 'subagent' THEN m.output_tokens END) AS subOutTmp
       FROM session s
       JOIN model_usage m ON m.session_id = s.id
      WHERE m.started_at >= ? AND m.status IN ('completed', 'running', 'pending')
        AND s.parent_id IS NULL AND s.time_deleted IS NULL
      GROUP BY s.id
      ORDER BY updated DESC
      LIMIT ?`,
  ).all(since, CATALOG_MAX_SESSIONS);
  clearDbError('catalog');
  const seen = new Map();
  for (const r of rows) seen.set(r.sessionId, r);
  const sids = rows.map((r) => r.sessionId);
  // Swarm rollup for the lanes: exact same accounting as subagentRollup but
  // keyed off parent_id directly, so adopted/renamed parents still line up.
  const swarm = new Map(); // parentSid -> { count, running, tokens, lastAt }
  for (let i = 0; i < sids.length; i += SUBAGENT_IN_CHUNK) {
    const chunk = sids.slice(i, i + SUBAGENT_IN_CHUNK);
    const marks = chunk.map(() => '?').join(',');
    const groups = db.prepare(
      `SELECT parent.id AS parentSid,
              COUNT(DISTINCT child.id) AS kids,
              COUNT(CASE WHEN m.status NOT IN ('completed', 'error', 'cancelled') THEN 1 END) AS running,
              COALESCE(SUM(CASE WHEN m.status = 'completed'
                                THEN COALESCE(m.input_tokens, 0) + COALESCE(m.output_tokens, 0)
                                ELSE 0 END), 0) AS tokens,
              MAX(COALESCE(m.completed_at, m.started_at)) AS lastAt
         FROM session child
         JOIN session parent ON parent.id = child.parent_id
         JOIN model_usage m ON m.session_id = child.id
        WHERE child.parent_id IN (${marks}) AND child.time_deleted IS NULL
        GROUP BY parent.id`,
    ).all(...chunk);
    for (const g of groups) {
      const prev = swarm.get(g.parentSid);
      if (!prev || (g.lastAt || 0) > (prev.lastAt || 0)) swarm.set(g.parentSid, g);
      else {
        prev.kids += g.kids;
        prev.running += g.running;
        prev.tokens += g.tokens;
      }
    }
  }
  const value = { sessions: [], truncated: rows.length >= CATALOG_MAX_SESSIONS, windowMs: CATALOG_WINDOW_MS };
  const speedSids = sids.slice(0, CATALOG_SPEED_SESSIONS);
  for (const r of rows) {
    const sw = swarm.get(r.sessionId) || null;
    const fast = speedSids.includes(r.sessionId)
      ? fetchSpeed(r.sessionId, watermark)
      : null;
    value.sessions.push({
      sessionId: r.sessionId,
      title: String(r.title || '—'),
      directory: typeof r.directory === 'string' ? r.directory : null,
      updated: Number(r.updated || 0),
      requests: null, // filled below for speed-covered lanes
      generating: Number(r.mainRunning || 0) > 0,
      subagentCount: sw ? Number(sw.kids || 0) : 0,
      subagentRunning: sw ? Number(sw.running || 0) : 0,
      subagentTokens: sw ? Number(sw.tokens || 0) : 0,
      // the wall-clock anchor rides the lane so the read paths can re-answer
      // the flag without re-querying (LESSONS #1); 0 means "no child rows"
      subagentLastAt: sw ? Number(sw.lastAt || 0) : 0,
      subagentActive: computeSubagentActive(sw ? sw.lastAt : null, sw ? Number(sw.running || 0) : 0, now),
      speed: fast
        ? {
            sessionAvgTps: fast.sessionAvgTps,
            lastTps: fast.lastTps,
            lastTtftMs: fast.lastTtftMs,
            peakTps: fast.peakTps,
            sampleCount: fast.sampleCount,
            mainOutTokens: fast.mainOutTokens,
            mainReqCount: fast.mainReqCount,
            recent: fast.recent,
          }
        : null,
    });
  }
  // generating: host-verified liveness — the session is present in
  // session_runtime_presence AND is actively working. "Working" cannot be a
  // bare in-flight model_usage row: the host keeps a running row only while
  // tokens stream, and a working agent spends most of its time in tool
  // execution with every row already UPDATEd to 'completed' (verified live
  // 2026-12-06: 0 running rows mid-tool-call, HUD lane vanished). So the
  // window is: in-flight row OR newest main-turn completion inside the
  // freshness window. A bare presence row alone is not enough either —
  // an idle focused session stays "present" between turns.
  // That predicate reads the main session's own rows, so it says nothing about
  // the swarm, and a paused main session keeps burning through its children
  // (verified live 2026-12-14: main last turn 689s stale, last child row 4.6s
  // old, HUD lanes read "no sessions generating"). subagentActive is the
  // second leg, from the rollup's lastAt on the same 30s/5min windows the
  // focused-session speed snapshot uses; the payload ORs the two (laneGenLit).
  const genSet = computeGeneratingSet(db, since);
  for (const lane of value.sessions) {
    if (lane.speed) lane.requests = lane.speed.mainReqCount;
    lane.generating = Boolean(genSet.has(lane.sessionId));
  }
  void seen; // reserved: narrowing swimlane highlight (phase 2)
  _catalogCache = { dbPath, watermark, value };
  return cloneSessionCatalog(value);
}

/* presence ∧ (in-flight row ∨ last main-turn completion inside the freshness
 * window). Shared by the cache-miss path and the per-read recompute so both
 * answer with the same query. */
function computeGeneratingSet(db, since) {
  const liveIds = readLiveSessionIds(db);
  const liveSet = new Set(Array.isArray(liveIds) ? liveIds : []);
  const genSet = new Set();
  if (liveSet.size) {
    const now = nowMs();
    for (const sid of liveSet) {
      const r = db.prepare(
        `SELECT COUNT(CASE WHEN status NOT IN ('completed', 'error', 'cancelled') THEN 1 END) AS running,
                MAX(CASE WHEN status = 'completed'
                          AND (query_source IS NULL OR query_source = '' OR query_source = 'main_turn')
                          AND started_at >= ? THEN completed_at END) AS lastDone
           FROM model_usage
          WHERE session_id = ? AND started_at >= ?`,
      ).get(now - _genFreshMs, sid, since);
      if (!r) continue;
      const fresh = Number(r.lastDone || 0) >= now - _genFreshMs;
      if (Number(r.running || 0) > 0 || fresh) genSet.add(sid);
    }
  }
  return genSet;
}

/* Cache-hit path: re-answer the whole generating predicate (presence scan +
 * one narrow indexed query per live session) against the current clock. Both
 * queries are microsecond-scale narrow-index reads, so this keeps the flag
 * honest on a silent DB while the expensive catalog structure (session JOIN,
 * swarm rollup, speed samples) stays watermark-cached.
 * subagentActive needs no query at all: the rollup's lastAt is already on the
 * lane, so it decays on the cached snapshot alone. Child rows DO write the DB
 * (the watermark moves), but a swarm that finished mid-window would otherwise
 * stay lit until the next unrelated write, same as the main-side staleness. */
function recomputeGenerating(value, db) {
  const since = nowMs() - CATALOG_WINDOW_MS;
  const now = nowMs();
  const genSet = computeGeneratingSet(db, since);
  for (const lane of value.sessions) {
    lane.generating = Boolean(genSet.has(lane.sessionId));
    lane.subagentActive = computeSubagentActive(lane.subagentLastAt, lane.subagentRunning, now);
  }
  return value;
}

function cloneSessionCatalog(v) {
  return {
    sessions: v.sessions.map((s) => ({ ...s, speed: s.speed ? { ...s.speed, recent: s.speed.recent.map((p) => ({ ...p })) } : null })),
    truncated: v.truncated,
    windowMs: v.windowMs,
  };
}

/* ---- Omni context ledger queries (clean-room phase 2) ----------------
 * Delegates rollout JSONL ledger parsing to context-ledger.mjs while
 * sharing usageDb()'s read-only sqlite handle (for tool_usage counts +
 * session.revert flag) and adhering to the data-plane non-throwing contract. */

function optionalUsageDb() {
  try {
    return usageDb();
  } catch {
    return null;
  }
}

export function fetchContextLedgerSummary(sessionId, opts = {}) {
  try {
    return getContextSummary(sessionId, optionalUsageDb(), opts);
  } catch {
    return { ok: true, sessionId, available: false, reason: 'error', steps: [], auxSteps: [] };
  }
}

export function fetchContextLedgerStep(sessionId, opts = {}) {
  try {
    return getContextStepDetail(sessionId, optionalUsageDb(), opts);
  } catch {
    return { ok: true, sessionId, available: false, reason: 'error' };
  }
}

export function fetchContextLedgerItem(sessionId, opts = {}) {
  try {
    return getContextItemDetail(sessionId, optionalUsageDb(), opts);
  } catch {
    return { ok: true, sessionId, available: false, reason: 'error' };
  }
}

export function fetchContextEvents(sessionId, opts = {}) {
  try {
    return getContextEvents(sessionId, optionalUsageDb(), opts);
  } catch {
    return { ok: true, sessionId, available: false, reason: 'error', events: [] };
  }
}

/* ---- transcript index: outline headings + word counts (v0.24.0) ---------
 * Read-only over `message`/`part`, keyed by the turn prompt message ids the
 * page already holds (host timeline rows carry them). Cached per
 * (session, dbStamp, id-set) — a write to the DB changes `dbStamp()` and the
 * next call rebuilds, so no wall-clock freshness window is needed here
 * (LESSONS #1). Failures return an unusable snapshot; they never throw. */
export function fetchTranscript(sessionId, ids = []) {
  try {
    const value = fetchTranscriptIndex(sessionId, optionalUsageDb(), ids, { stamp: dbStamp() });
    if (value.ok) clearDbError('transcript');
    else if (value.reason === 'query-failed') setDbError('transcript', { code: value.error, message: value.error });
    return value;
  } catch (e) {
    setDbError('transcript', e);
    return { ok: false, sessionId: String(sessionId || '').slice(0, 96), turns: [], reason: 'error' };
  }
}
