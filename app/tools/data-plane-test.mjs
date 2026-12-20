#!/usr/bin/env node
// data-plane-test.mjs — offline unit tests for app/data.mjs (Phase 1 / v0.10.0).
// Covers: SQLite read-only handle idle release & lazy reopen, WAL mtime stamp
// detection, max(rowid) watermark caching & invalidation, three-class speed
// windowing + OLS first-chunk-immediate provider detection, weighted session
// avg TPS (vs arithmetic mean), subagent parent_id aggregation (no double-count
// of reasoning/cache), 30s subagentActive window, per-subagent rollup (speed /
// fill / types / truncation), straight-line quota forecast + today's usage
// main/subagent split, credentials mtime hot-reload, and per-source 401/403
// credential-fingerprint freeze/unfreeze.
// Pure Node (temp dir only; zero touch on live ~/.zcode).
// Usage: node app/tools/data-plane-test.mjs
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workDir = mkdtempSync(join(tmpdir(), 'zprism-dp-'));
const dbPath = join(workDir, 'db.sqlite');
const cfgPath = join(workDir, 'config.json');

process.env.ZPRISM_USAGE_DB = dbPath;
process.env.ZPRISM_V2_CONFIG = cfgPath;

const data = await import('../data.mjs');
const {
  credentials,
  fetchMonitorPool,
  fetchMcpPool,
  fetchQuota,
  fetchResetStatus,
  isPeakTime,
  normalizePeakRules,
  resolveBillingMode,
  resolvePeakMultiplier,
  fetchUsage,
  fetchContext,
  fetchContextBreakdown,
  fetchCompactions,
  fetchSpeed,
  forecastPool,
  withQuotaForecast,
  withQuotaCredibility,
  foldQuotaRound,
  classifyQuotaRound,
  isBufferedTailFlush,
  fetchWorkspaceRoot,
  dbStamp,
  readUsageWatermark,
  closeUsageDb,
  isUsageDbOpen,
  setDbIdleMs,
  setFetchImpl,
  setNowFn,
  getDataPlaneStats,
  getLastDbError,
  resetDataPlaneForTest,
  resolveRegion,
  usageConsoleUrl,
  classifyProvider,
  resolveProviderInfo,
  providerCatalogSnapshot,
  setCapacityOverride,
} = data;

let pass = 0;
let fail = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Build a WAL-mode SQLite fixture matching ZCode's real schema
const writer = new DatabaseSync(dbPath);
writer.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE session (
    id TEXT PRIMARY KEY,
    parent_id TEXT,
    directory TEXT,
    time_updated INTEGER
  );
  CREATE TABLE session_runtime_presence (
    session_id TEXT PRIMARY KEY
  );
  CREATE TABLE part (
    id TEXT PRIMARY KEY,
    message_id TEXT,
    session_id TEXT NOT NULL,
    time_created INTEGER NOT NULL,
    time_updated INTEGER NOT NULL,
    data TEXT NOT NULL,
    sequence INTEGER
  );
  CREATE TABLE model_usage (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    turn_id TEXT,
    query_source TEXT,
    provider_id TEXT,
    model_id TEXT,
    status TEXT,
    started_at INTEGER,
    first_token_at INTEGER,
    completed_at INTEGER,
    duration_ms INTEGER,
    time_to_first_token_ms INTEGER,
    input_tokens INTEGER,
    output_tokens INTEGER,
    reasoning_tokens INTEGER,
    cache_creation_input_tokens INTEGER,
    cache_read_input_tokens INTEGER
  );
`);

let rowSeq = 0;
function insertUsage(r) {
  rowSeq++;
  const id = r.id || `u_${rowSeq}`;
  writer.prepare(`
    INSERT INTO model_usage (
      id, session_id, turn_id, query_source, provider_id, model_id, status,
      started_at, first_token_at, completed_at, duration_ms, time_to_first_token_ms,
      input_tokens, output_tokens, reasoning_tokens,
      cache_creation_input_tokens, cache_read_input_tokens
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    r.session_id,
    r.turn_id || `t_${rowSeq}`,
    r.query_source !== undefined ? r.query_source : 'main_turn',
    r.provider_id || 'prov-plain',
    r.model_id || 'GLM-5.3-Flash',
    r.status || 'completed',
    r.started_at,
    r.first_token_at !== undefined ? r.first_token_at : null,
    r.completed_at !== undefined ? r.completed_at : null,
    r.duration_ms ?? (r.completed_at != null && r.started_at != null ? r.completed_at - r.started_at : null),
    r.time_to_first_token_ms !== undefined ? r.time_to_first_token_ms : null,
    r.input_tokens ?? 1000,
    r.output_tokens ?? 100,
    r.reasoning_tokens ?? 0,
    r.cache_creation_input_tokens ?? 0,
    r.cache_read_input_tokens ?? 0,
  );
}

function writeCreds(apiKey, jwt, bumpSec = 0) {
  const obj = {
    provider: {
      ...(apiKey ? { 'builtin:bigmodel-coding-plan': { options: { apiKey } } } : {}),
      ...(jwt ? { 'builtin:bigmodel-start-plan': { options: { apiKey: jwt } } } : {}),
    },
  };
  writeFileSync(cfgPath, JSON.stringify(obj));
  if (bumpSec) {
    const t = Date.now() / 1000 + bumpSec;
    utimesSync(cfgPath, t, t);
  }
}

try {
  const BASE_NOW = new Date('2026-12-01T12:00:00Z').getTime();
  let fakeNow = BASE_NOW;
  setNowFn(() => fakeNow);

  /* ---- 1. SQLite idle handle release & lazy reopen ----------------------- */
  console.log('1. SQLite read-only handle idle release:');
  resetDataPlaneForTest();
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run('s_main', null, '/tmp/ws', BASE_NOW);
  writer.prepare('INSERT INTO session_runtime_presence (session_id) VALUES (?)').run('s_main');
  insertUsage({
    session_id: 's_main',
    started_at: BASE_NOW - 5000,
    first_token_at: BASE_NOW - 4000,
    completed_at: BASE_NOW - 3000,
    time_to_first_token_ms: 1000,
    input_tokens: 5000,
    output_tokens: 100,
  });

  setDbIdleMs(50);
  const u0 = fetchUsage();
  ok(u0.requests === 1 && isUsageDbOpen() === true, 'fetchUsage opens read-only handle');
  fakeNow += 80;
  await sleep(90);
  ok(isUsageDbOpen() === false, 'handle auto-closes after idle timeout');
  const u1 = fetchUsage();
  ok(u1.requests === 1 && isUsageDbOpen() === true, 'next query lazily reopens handle');
  closeUsageDb();
  ok(isUsageDbOpen() === false, 'closeUsageDb() releases handle immediately');
  setDbIdleMs(60_000);

  /* ---- 2. WAL mtime stamp detection -------------------------------------- */
  console.log('2. WAL mtime dbStamp():');
  const s1 = dbStamp();
  ok(s1 > 0, 'dbStamp returns positive mtimeMs for existing DB/WAL', s1);
  await sleep(15);
  // Write a row without checkpointing (goes straight into -wal)
  insertUsage({
    session_id: 's_main',
    started_at: BASE_NOW - 2000,
    first_token_at: BASE_NOW - 1500,
    completed_at: BASE_NOW - 500,
    time_to_first_token_ms: 500,
    input_tokens: 6000,
    output_tokens: 200,
  });
  const s2 = dbStamp();
  ok(s2 > s1, 'dbStamp advances on WAL write', { s1, s2 });
  const prevEnvDb = process.env.ZPRISM_USAGE_DB;
  process.env.ZPRISM_USAGE_DB = join(workDir, 'nonexistent.sqlite');
  ok(dbStamp() === 0, 'dbStamp returns 0 gracefully when files are missing');
  process.env.ZPRISM_USAGE_DB = prevEnvDb;

  /* ---- 3. max(rowid) watermark caching & invalidation -------------------- */
  console.log('3. max(rowid) watermark caching:');
  resetDataPlaneForTest();
  const ua = fetchUsage();
  const ub = fetchUsage();
  ok(ua.requests === 2 && ub.requests === 2 && getDataPlaneStats().usageCacheHits === 1,
    'fetchUsage hits watermark cache when max(rowid) unchanged', getDataPlaneStats());
  const sa = fetchSpeed();
  const sb = fetchSpeed();
  ok(sa.sampleCount === 2 && sb.sampleCount === 2 && getDataPlaneStats().speedCacheHits === 1,
    'fetchSpeed hits watermark cache when max(rowid) and session unchanged', getDataPlaneStats());
  // Insert a new row -> watermark advances -> both caches invalidate
  insertUsage({
    session_id: 's_main',
    started_at: BASE_NOW - 100,
    first_token_at: BASE_NOW - 50,
    completed_at: BASE_NOW + 950,
    time_to_first_token_ms: 50,
    input_tokens: 7000,
    output_tokens: 150,
  });
  const uc = fetchUsage();
  const sc = fetchSpeed();
  ok(uc.requests === 3 && getDataPlaneStats().usageCacheHits === 1,
    'fetchUsage invalidates cache on new row', { req: uc.requests, stats: getDataPlaneStats() });
  ok(sc.sampleCount === 3 && getDataPlaneStats().speedCacheHits === 1,
    'fetchSpeed invalidates cache on new row', { samples: sc.sampleCount, stats: getDataPlaneStats() });

  /* ---- 4. Sample filtering + weighted avg TPS ---------------------------- */
  console.log('4. Sample filtering & weighted avg TPS:');
  resetDataPlaneForTest();
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run('s_weight', null, '/tmp/ws', BASE_NOW);
  writer.prepare('DELETE FROM session_runtime_presence').run();
  writer.prepare('INSERT INTO session_runtime_presence (session_id) VALUES (?)').run('s_weight');
  // Valid #1: 100 out / 1000ms = 100.0 t/s
  insertUsage({
    session_id: 's_weight',
    started_at: BASE_NOW + 1000,
    first_token_at: BASE_NOW + 1800,
    completed_at: BASE_NOW + 2800,
    time_to_first_token_ms: 800,
    output_tokens: 100,
  });
  // Valid #2: 1000 out / 50000ms = 20.0 t/s (weighted avg = 1100 / 51 = 21.6, NOT arithmetic 60.0)
  insertUsage({
    session_id: 's_weight',
    started_at: BASE_NOW + 10_000,
    first_token_at: BASE_NOW + 11_200,
    completed_at: BASE_NOW + 61_200,
    time_to_first_token_ms: 1200,
    output_tokens: 1000,
  });
  // Filtered out: missing first_token_at
  insertUsage({
    session_id: 's_weight',
    started_at: BASE_NOW + 70_000,
    first_token_at: null,
    completed_at: BASE_NOW + 75_000,
    time_to_first_token_ms: null,
    output_tokens: 500,
  });
  // Filtered out: gen_ms < 200ms (150ms)
  insertUsage({
    session_id: 's_weight',
    started_at: BASE_NOW + 80_000,
    first_token_at: BASE_NOW + 80_100,
    completed_at: BASE_NOW + 80_250,
    time_to_first_token_ms: 100,
    output_tokens: 300,
  });
  // Filtered out: gen_ms >= 3_600_000ms
  insertUsage({
    session_id: 's_weight',
    started_at: BASE_NOW + 90_000,
    first_token_at: BASE_NOW + 91_000,
    completed_at: BASE_NOW + 91_000 + 3_600_000,
    time_to_first_token_ms: 1000,
    output_tokens: 500,
  });
  // Filtered out: subagent / session_title / compact / error / cancelled
  for (const [qs, st] of [['subagent', 'completed'], ['session_title', 'completed'], ['compact', 'completed'], ['main_turn', 'error'], ['main_turn', 'cancelled']]) {
    insertUsage({
      session_id: 's_weight',
      query_source: qs,
      status: st,
      started_at: BASE_NOW + 100_000,
      first_token_at: BASE_NOW + 100_500,
      completed_at: BASE_NOW + 102_500,
      time_to_first_token_ms: 500,
      output_tokens: 9999,
    });
  }
  const sw = fetchSpeed();
  ok(sw.sessionId === 's_weight', 'active session resolved via runtime presence', sw);
  ok(sw.sampleCount === 2, 'only 2 valid main_turn samples included', sw);
  ok(sw.sessionAvgTps === 21.6, 'weighted avg TPS = 1100/51 = 21.6 (not arithmetic 60.0)', sw);
  ok(sw.lastTps === 20 && sw.lastTtftMs === 1200, 'lastTps and lastTtftMs match latest valid turn', sw);

  /* ---- 5. Three-class reasoning window & OLS slope detection ------------- */
  console.log('5. Reasoning generation window & OLS first-chunk-immediate:');
  // 5a. Provider with high OLS slope (5.0 ms/token >= 2.0): TTFT includes thinking
  //     -> must use (completed_at - started_at)
  resetDataPlaneForTest();
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run('s_slow_ttft', null, '/tmp/ws', BASE_NOW);
  writer.prepare('DELETE FROM session_runtime_presence').run();
  writer.prepare('INSERT INTO session_runtime_presence (session_id) VALUES (?)').run('s_slow_ttft');
  const slowPoints = [
    [100, 1500], [200, 2000], [400, 3000], [600, 4000], [800, 5000], // exact slope = 5.0 ms/token
  ];
  for (let i = 0; i < slowPoints.length; i++) {
    const [rt, ttft] = slowPoints[i];
    const start = BASE_NOW + 200_000 + i * 20_000;
    const fta = start + ttft;
    const comp = fta + 1000; // post-fta is only 1s, total is ttft + 1s
    insertUsage({
      session_id: 's_slow_ttft',
      provider_id: 'prov-think-late',
      started_at: start,
      first_token_at: fta,
      completed_at: comp,
      time_to_first_token_ms: ttft,
      output_tokens: rt + 50,
      reasoning_tokens: rt,
    });
  }
  // Last sample: rt=800, out=850, total dur=6000ms -> 850 / 6 = 141.7 t/s (if fta used it would be 850 t/s!)
  const sLate = fetchSpeed();
  ok(sLate.lastTps === 141.7, 'high-slope reasoning provider uses (completed - started)', sLate);
  // Also verify fetchContext doesn't double-count reasoning_tokens
  const ctxLate = fetchContext();
  ok(ctxLate.tokens === ctxLate.input + ctxLate.output && ctxLate.output === 850,
    'fetchContext does not double-count reasoning_tokens', ctxLate);

  // 5b. Provider with low OLS slope (< 2.0 ms/token): first chunk arrives BEFORE thinking
  //     -> must use (completed_at - first_token_at)
  resetDataPlaneForTest();
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run('s_imm_ttft', null, '/tmp/ws', BASE_NOW);
  writer.prepare('DELETE FROM session_runtime_presence').run();
  writer.prepare('INSERT INTO session_runtime_presence (session_id) VALUES (?)').run('s_imm_ttft');
  const immPoints = [
    [100, 4000], [300, 4020], [500, 4040], [700, 4060], [1000, 4090], // slope = 0.1 ms/token < 2.0
  ];
  for (let i = 0; i < immPoints.length; i++) {
    const [rt, ttft] = immPoints[i];
    const start = BASE_NOW + 400_000 + i * 20_000;
    const fta = start + ttft;
    const comp = fta + 10_000; // 10s actual generation after 4s prefill
    insertUsage({
      session_id: 's_imm_ttft',
      provider_id: 'prov-first-chunk',
      started_at: start,
      first_token_at: fta,
      completed_at: comp,
      time_to_first_token_ms: ttft,
      output_tokens: rt + 200,
      reasoning_tokens: rt,
    });
  }
  // Last sample: out=1200, gen = comp - fta = 10s -> 120.0 t/s (if started used: 1200/14.09 = 85.2)
  const sImm = fetchSpeed();
  ok(sImm.lastTps === 120, 'low-slope first-chunk-immediate provider uses (completed - first_token)', sImm);

  // 5c. Fewer than 5 reasoning samples -> conservative default (completed - started)
  resetDataPlaneForTest();
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run('s_few', null, '/tmp/ws', BASE_NOW);
  writer.prepare('DELETE FROM session_runtime_presence').run();
  writer.prepare('INSERT INTO session_runtime_presence (session_id) VALUES (?)').run('s_few');
  for (let i = 0; i < 4; i++) {
    const start = BASE_NOW + 600_000 + i * 20_000;
    insertUsage({
      session_id: 's_few',
      provider_id: 'prov-few-samples',
      started_at: start,
      first_token_at: start + 5000,
      completed_at: start + 10_000,
      time_to_first_token_ms: 5000,
      output_tokens: 500,
      reasoning_tokens: (i + 1) * 100,
    });
  }
  const sFew = fetchSpeed();
  ok(sFew.lastTps === 50, '< 5 reasoning samples falls back to (completed - started)', sFew);

  /* ---- 6. Subagent parent_id aggregation & 30s active window ------------- */
  console.log('6. Subagent parent_id aggregation & 30s active window:');
  resetDataPlaneForTest();
  fakeNow = BASE_NOW + 900_000;
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run('s_parent', null, '/tmp/ws', fakeNow);
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run('s_kid1', 's_parent', '/tmp/ws', fakeNow);
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run('s_kid2', 's_kid1', '/tmp/ws', fakeNow);
  writer.prepare('DELETE FROM session_runtime_presence').run();
  writer.prepare('INSERT INTO session_runtime_presence (session_id) VALUES (?)').run('s_parent');
  insertUsage({
    session_id: 's_parent',
    started_at: fakeNow - 20_000,
    first_token_at: fakeNow - 19_000,
    completed_at: fakeNow - 15_000,
    time_to_first_token_ms: 1000,
    output_tokens: 400,
  });
  // Direct child: input=10000 (incl 9000 cacheRead), output=500 (incl 200 reasoning) -> 10500
  insertUsage({
    session_id: 's_kid1',
    query_source: 'subagent',
    started_at: fakeNow - 12_000,
    completed_at: fakeNow - 10_000,
    input_tokens: 10_000,
    output_tokens: 500,
    reasoning_tokens: 200,
    cache_read_input_tokens: 9000,
  });
  // Nested grandchild: input=4000, output=300 -> 4300 (total = 14800)
  insertUsage({
    session_id: 's_kid2',
    query_source: 'subagent',
    started_at: fakeNow - 8_000,
    completed_at: fakeNow - 5_000,
    input_tokens: 4000,
    output_tokens: 300,
  });
  // Errored subagent row should NOT add tokens
  insertUsage({
    session_id: 's_kid1',
    query_source: 'subagent',
    status: 'error',
    started_at: fakeNow - 6_000,
    completed_at: fakeNow - 5_500,
    input_tokens: 99_999,
    output_tokens: 99_999,
  });
  const sSub1 = fetchSpeed();
  ok(sSub1.subagentTokens === 14_800, 'subagentTokens sums input+output without double-counting reasoning/cache', sSub1);
  ok(sSub1.subagentActive === true, 'subagentActive=true within 30s of latest child completion', sSub1);
  // Advance clock by 31s WITHOUT modifying DB -> cache hit still flips subagentActive to false
  fakeNow += 31_000;
  const sSub2 = fetchSpeed();
  ok(sSub2.subagentTokens === 14_800 && sSub2.subagentActive === false && getDataPlaneStats().speedCacheHits === 1,
    'subagentActive flips false after 30s even on watermark cache hit', { sSub2, stats: getDataPlaneStats() });

  /* ---- 7. Credentials mtime hot-reload & 401/403 fingerprint freeze ------ */
  console.log('7. Credentials mtime hot-reload & 401/403 freeze/unfreeze:');
  resetDataPlaneForTest();
  writeCreds('key-v1', 'jwt-v1', 0);
  const c1 = credentials();
  const c1Again = credentials();
  ok(c1.apiKey === 'key-v1' && c1.jwt === 'jwt-v1' && c1Again === c1 && getDataPlaneStats().credReloads === 1,
    'credentials cached when mtime/size unchanged', getDataPlaneStats());
  writeCreds('key-v1', 'jwt-v2', 2);
  const c2 = credentials();
  ok(c2.jwt === 'jwt-v2' && c2.fingerprint !== c1.fingerprint && getDataPlaneStats().credReloads === 2,
    'credentials hot-reloads when v2 config mtime changes', getDataPlaneStats());

  // 401/403 freeze per source
  let monitorCalls = 0;
  let mcpCalls = 0;
  let monitorStatus = 401;
  let mcpStatus = 403;
  setFetchImpl(async (url) => {
    const u = String(url);
    if (u.includes('open.bigmodel.cn')) {
      monitorCalls++;
      if (monitorStatus !== 200) return { ok: false, status: monitorStatus };
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { limits: [{ unit: 3, number: 5, currentValue: 10, usage: 100, nextResetTime: BASE_NOW + 3600_000 }] } }),
      };
    }
    mcpCalls++;
    if (mcpStatus !== 200) return { ok: false, status: mcpStatus };
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: { total_usage: { used: 3, limit: 50 }, next_refresh_at: Math.floor(BASE_NOW / 1000) + 3600 } }),
    };
  });

  const qFail1 = await fetchQuota();
  ok(monitorCalls === 1 && mcpCalls === 1 && /401/.test(qFail1.errors?.monitor || '') && /403/.test(qFail1.errors?.mcp || ''),
    'initial 401/403 failures recorded and surfaced', { monitorCalls, mcpCalls, errors: qFail1.errors });

  // Second call with SAME credentials must make ZERO network requests
  const qFrozen = await fetchQuota();
  ok(monitorCalls === 1 && mcpCalls === 1 &&
     /paused after HTTP 401/.test(qFrozen.errors?.monitor || '') &&
     /paused after HTTP 403/.test(qFrozen.errors?.mcp || ''),
    'frozen sources make zero network calls until credentials change', { monitorCalls, mcpCalls, errors: qFrozen.errors });

  // Refresh ONLY JWT -> MCP unfreezes, Monitor stays frozen (zero network call)
  mcpStatus = 200;
  writeCreds('key-v1', 'jwt-v3', 4);
  const qMcpUnfrozen = await fetchQuota();
  ok(monitorCalls === 1 && mcpCalls === 2 && qMcpUnfrozen.mcp?.used === 3 && /paused after HTTP 401/.test(qMcpUnfrozen.errors?.monitor || ''),
    'JWT-only rotation unfreezes MCP while keeping Monitor frozen', { monitorCalls, mcpCalls, qMcpUnfrozen });

  // Refresh API key -> Monitor unfreezes and succeeds
  monitorStatus = 200;
  writeCreds('key-v2', 'jwt-v3', 6);
  const qAllOk = await fetchQuota();
  ok(monitorCalls === 2 && mcpCalls === 3 && qAllOk.fiveHour?.used === 10 && qAllOk.mcp?.used === 3 && !qAllOk.errors,
    'API key rotation unfreezes Monitor and restores healthy quota', { monitorCalls, mcpCalls, qAllOk });

  /* ---- 8. Reset status (read-only, TTL, expired filter, fail-closed) ----- */
  console.log('8. Coding-plan reset status (read-only + fail-closed):');
  resetDataPlaneForTest();
  fakeNow = BASE_NOW;
  writeCreds('key-r1', 'jwt-r1', 10);
  let resetCalls = 0;
  let lastResetReq = null;
  let resetHandler = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      code: 0,
      msg: 'success',
      data: {
        available_five_hour_resets: [
          { expire_at: fakeNow + 3600_000 }, // valid (ms)
          { expire_at: fakeNow - 1000 },     // expired -> filtered
        ],
        available_week_resets: [
          { expire_at: Math.floor((fakeNow + 1800_000) / 1000) }, // valid (sec -> ms), nearest!
          { expire_at: fakeNow + 7200_000 },                      // valid (ms)
        ],
      },
    }),
  });
  setFetchImpl(async (url, init) => {
    resetCalls++;
    lastResetReq = { url: String(url), method: init?.method, headers: init?.headers };
    return resetHandler();
  });

  const rs1 = await fetchResetStatus();
  ok(
    resetCalls === 1 &&
    lastResetReq?.url === 'https://zcode.z.ai/api/v1/coding-plan/reset/status' &&
    lastResetReq?.method === 'GET' &&
    lastResetReq?.headers?.Authorization === 'Bearer jwt-r1' &&
    lastResetReq?.headers?.['X-Bigmodel-Authorization'] === 'Bearer key-r1' &&
    lastResetReq?.headers?.['Bigmodel-Target-Type'] === 'PERSONAL',
    'fetchResetStatus uses read-only GET with PERSONAL MCP headers',
    lastResetReq,
  );
  ok(
    rs1 && rs1.fiveHour === 1 && rs1.weekly === 2 && rs1.total === 3 &&
    rs1.nearestExpireAt === fakeNow + 1800_000 &&
    rs1.fiveHourNearestExpireAt === fakeNow + 3600_000 &&
    rs1.weeklyNearestExpireAt === fakeNow + 1800_000 &&
    Array.isArray(rs1.fiveHourExpireAts) && rs1.fiveHourExpireAts.length === 1 &&
    rs1.fiveHourExpireAts[0] === fakeNow + 3600_000 &&
    Array.isArray(rs1.weeklyExpireAts) && rs1.weeklyExpireAts.length === 2 &&
    rs1.weeklyExpireAts[0] === fakeNow + 1800_000 &&
    rs1.weeklyExpireAts[1] === fakeNow + 7200_000,
    'filters expired cards, handles sec/ms timestamps, computes nearestExpireAt & sorted per-period expireAts',
    rs1,
  );

  // Within 2min TTL -> zero network calls, cache hit increments
  fakeNow += 60_000;
  const rsCached = await fetchResetStatus();
  ok(resetCalls === 1 && rsCached?.total === 3 && getDataPlaneStats().resetCacheHits === 1,
    'serves cached reset status within 2-min TTL', { resetCalls, rsCached, stats: getDataPlaneStats() });

  // After 2min TTL -> refetches; empty arrays -> total=0
  fakeNow += 61_000;
  resetHandler = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ code: 0, data: { available_five_hour_resets: [], available_week_resets: [] } }),
  });
  const rsEmpty = await fetchResetStatus();
  ok(
    resetCalls === 2 && rsEmpty && rsEmpty.total === 0 && rsEmpty.nearestExpireAt === null &&
    Array.isArray(rsEmpty.fiveHourExpireAts) && rsEmpty.fiveHourExpireAts.length === 0 &&
    Array.isArray(rsEmpty.weeklyExpireAts) && rsEmpty.weeklyExpireAts.length === 0,
    'refetches after 2-min TTL and returns total=0 and empty expireAts for empty card lists',
    { resetCalls, rsEmpty },
  );

  // Missing JWT -> fail-closed null with zero network calls
  writeCreds('key-r1', null, 12);
  const rsNoJwt = await fetchResetStatus();
  ok(rsNoJwt === null && resetCalls === 2, 'missing JWT fails closed (null) with zero requests', { resetCalls, rsNoJwt });

  // 401 -> fail-closed null + fingerprint freeze until creds change
  writeCreds('key-r1', 'jwt-r2', 14);
  resetHandler = async () => ({ ok: false, status: 401 });
  const rs401a = await fetchResetStatus();
  fakeNow += 600_000; // even past backoff, 401 freeze holds
  const rs401b = await fetchResetStatus();
  ok(rs401a === null && rs401b === null && resetCalls === 3 && getDataPlaneStats().frozenSources.includes('reset'),
    'HTTP 401 fails closed and freezes reset source until credentials rotate', { resetCalls, stats: getDataPlaneStats() });

  // Rotate JWT -> unfreezes; malformed payloads & team plan all fail closed
  const badPayloads = [
    { label: 'non-zero code', body: { code: 40001, data: { available_five_hour_resets: [], available_week_resets: [] } } },
    { label: 'team target_type', body: { code: 0, data: { target_type: 'TEAM', available_five_hour_resets: [], available_week_resets: [] } } },
    { label: 'missing arrays', body: { code: 0, data: {} } },
    { label: 'non-array field', body: { code: 0, data: { available_week_resets: 'bad' } } },
    { label: 'non-object card item', body: { code: 0, data: { available_week_resets: ['oops'] } } },
    { label: 'invalid expire_at', body: { code: 0, data: { available_week_resets: [{ expire_at: -5 }] } } },
  ];
  let credBump = 16;
  for (const bp of badPayloads) {
    credBump += 2;
    writeCreds('key-r1', `jwt-bad-${credBump}`, credBump);
    resetHandler = async () => ({ ok: true, status: 200, json: async () => bp.body });
    const resBad = await fetchResetStatus();
    ok(resBad === null, `malformed/non-personal payload fails closed: ${bp.label}`, resBad);
  }
  // Failure backoff prevents immediate retry storm on same credentials
  const callsBeforeBackoff = resetCalls;
  const rsDuringBackoff = await fetchResetStatus();
  ok(rsDuringBackoff === null && resetCalls === callsBeforeBackoff,
    'transient/malformed failure activates backoff without hammering endpoint',
    { callsBeforeBackoff, resetCalls });

  /* ---- 8b. force=true (popover manual refresh) -------------------------- */
  console.log('8b. force=true manual refresh (TTL/backoff bypass, freeze stays):');
  // A just-redeemed card must not wait out an unrelated failure backoff
  resetHandler = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      code: 0,
      data: { available_five_hour_resets: [{ expire_at: fakeNow + 600_000 }], available_week_resets: [] },
    }),
  });
  const callsBeforeForce = resetCalls;
  const rsForceBackoff = await fetchResetStatus(true);
  ok(rsForceBackoff && rsForceBackoff.fiveHour === 1 && resetCalls === callsBeforeForce + 1,
    'force=true bypasses the failure backoff', { callsBeforeForce, resetCalls, rsForceBackoff });

  // ...and the 2-min TTL (the snapshot that just landed is still "fresh")
  fakeNow += 1_000;
  const callsBeforeForceTtl = resetCalls;
  const rsForceTtl = await fetchResetStatus(true);
  ok(rsForceTtl && rsForceTtl.total === 1 && resetCalls === callsBeforeForceTtl + 1,
    'force=true bypasses the 2-min TTL', { callsBeforeForceTtl, resetCalls, rsForceTtl });

  // ...but never the 401/403 credential freeze: fail-closed stays fail-closed
  writeCreds('key-r1', 'jwt-force-frozen', 40);
  resetHandler = async () => ({ ok: false, status: 401 });
  const callsBeforeForceFreeze = resetCalls;
  const rsForce401a = await fetchResetStatus(true);
  const rsForce401b = await fetchResetStatus(true);
  ok(rsForce401a === null && rsForce401b === null && resetCalls === callsBeforeForceFreeze + 1 &&
     getDataPlaneStats().frozenSources.includes('reset'),
    'force=true cannot bypass the 401 credential freeze (zero network after the first probe)',
    { callsBeforeForceFreeze, resetCalls, stats: getDataPlaneStats() });

  /* ---- 9. Pure local peak/off-peak model rates (credits + legacy) -------- */
  console.log('9. Peak / off-peak model rates (credits, legacy, promo & overrides):');
  // 2026-12-01 is Tuesday (weekday, inside 11.24-12.24 Flash 50% promo); Asia/Shanghai is UTC+8
  const shTs = (isoWithOffset) => new Date(isoWithOffset).getTime();
  const tTue1359 = shTs('2026-12-01T13:59:00+08:00');
  const tTue1400 = shTs('2026-12-01T14:00:00+08:00');
  const tTue1759 = shTs('2026-12-01T17:59:00+08:00');
  const tTue1800 = shTs('2026-12-01T18:00:00+08:00');
  const tSat1500 = shTs('2026-12-05T15:00:00+08:00');
  const tSun1630 = shTs('2026-12-06T16:30:00+08:00');
  const tPostPromoOff = shTs('2026-12-25T13:59:00+08:00');
  const tPostPromoPeak = shTs('2026-12-25T14:30:00+08:00'); // Friday
  const tPrePromoOff = shTs('2026-11-23T13:59:00+08:00');

  ok(isPeakTime(tTue1359).isPeak === false, 'weekday 13:59 Asia/Shanghai is off-peak');
  ok(isPeakTime(tTue1400).isPeak === true, 'weekday 14:00 Asia/Shanghai is peak');
  ok(isPeakTime(tTue1759).isPeak === true, 'weekday 17:59 Asia/Shanghai is peak');
  ok(isPeakTime(tTue1800).isPeak === false, 'weekday 18:00 Asia/Shanghai is off-peak');
  ok(isPeakTime(tSat1500).isPeak === false && isPeakTime(tSun1630).isPeak === false, 'weekend afternoons are off-peak');

  ok(
    resolveBillingMode('auto', 'CREDIT_LIMIT') === 'credits' &&
    resolveBillingMode('auto', null) === 'credits' &&
    resolveBillingMode('auto', 'TOKENS_LIMIT') === 'legacy' &&
    resolveBillingMode('legacy', 'CREDIT_LIMIT') === 'legacy' &&
    resolveBillingMode('credits', 'TOKENS_LIMIT') === 'credits',
    'resolveBillingMode maps CREDIT_LIMIT/unknown -> credits and non-credit limitType -> legacy',
  );

  // 9a. Credits plan (2026-07-30+ CREDIT_LIMIT, default): compact in/out points per 10K tokens
  const m54Off = resolvePeakMultiplier('GLM-5.4', tTue1359);
  const m54Peak = resolvePeakMultiplier('GLM-5.4', tTue1400);
  const m54Bracket = resolvePeakMultiplier('glm-5.4[1m]', tTue1359);
  const m53Off = resolvePeakMultiplier('GLM-5.3', tTue1359);
  const m53Peak = resolvePeakMultiplier('GLM-5.3', tTue1400);
  const mFlashOff = resolvePeakMultiplier('glm-5.3-flash', tTue1800);
  const mFlashPeak = resolvePeakMultiplier('GLM-5.3-Flash', tTue1759);
  const mFlashPostOff = resolvePeakMultiplier('GLM-5.3-Flash', tPostPromoOff);
  const mFlashPostPeak = resolvePeakMultiplier('GLM-5.3-Flash', tPostPromoPeak);
  const mFlashPreOff = resolvePeakMultiplier('GLM-5.3-Flash', tPrePromoOff);

  ok(
    m54Off?.billingMode === 'credits' && m54Off?.label === '2.3/8' &&
    m54Off?.credits?.input === 2.3 && m54Off?.credits?.cached === 0.55 && m54Off?.credits?.output === 8 &&
    m54Off?.isPeak === false && m54Off?.periodFactor === 0.5,
    'GLM-5.4 credits off-peak = 2.3/8 (cached 0.55)', m54Off,
  );
  ok(
    m54Peak?.label === '4.6/16' && m54Peak?.credits?.cached === 1.1 &&
    m54Peak?.isPeak === true && m54Peak?.periodFactor === 1 && m54Bracket?.label === '2.3/8',
    'GLM-5.4 credits peak = 4.6/16 & glm-5.4[1m] matches cleanly', { m54Peak, m54Bracket },
  );
  ok(
    m53Off?.label === '3.45/12' && m53Off?.credits?.cached === 0.85 &&
    m53Peak?.label === '6.9/24' && m53Peak?.credits?.cached === 1.7,
    'GLM-5.3 credits off-peak = 3.45/12, peak = 6.9/24', { m53Off, m53Peak },
  );
  ok(
    mFlashOff?.modelPrefix === 'GLM-5.3-Flash' && mFlashOff?.promoActive === true &&
    mFlashOff?.label === '0.58/2' && mFlashOff?.credits?.input === 0.575 && mFlashOff?.credits?.cached === 0.14 &&
    mFlashPeak?.label === '1.15/4' && mFlashPeak?.credits?.cached === 0.28,
    'GLM-5.3-Flash during 11.24-12.24 promo: off-peak 0.58/2 (exact 0.575), peak 1.15/4',
    { mFlashOff, mFlashPeak },
  );
  ok(
    mFlashPostOff?.promoActive === false && mFlashPostOff?.label === '1.15/4' &&
    mFlashPostPeak?.promoActive === false && mFlashPostPeak?.label === '2.3/8' &&
    mFlashPreOff?.promoActive === false && mFlashPreOff?.label === '1.15/4',
    'GLM-5.3-Flash outside 11.24-12.24 promo reverts to regular 1.15/4 (off-peak) & 2.3/8 (peak)',
    { mFlashPostOff, mFlashPostPeak, mFlashPreOff },
  );

  // 9b. Legacy V2 plan auto-selected via non-credit limitType or explicit mode='legacy'
  const legOpts = { limitType: 'TOKENS_LIMIT' };
  const l54Off = resolvePeakMultiplier('GLM-5.4', tTue1359, null, legOpts);
  const l54Peak = resolvePeakMultiplier('GLM-5.4', tTue1400, null, legOpts);
  const l53Peak = resolvePeakMultiplier('GLM-5.3', tTue1400, null, legOpts);
  const lFlashPromoOff = resolvePeakMultiplier('GLM-5.3-Flash', tTue1359, null, legOpts);
  const lFlashPromoPeak = resolvePeakMultiplier('GLM-5.3-Flash', tTue1400, null, legOpts);
  const lFlashPostOff = resolvePeakMultiplier('GLM-5.3-Flash', tPostPromoOff, null, legOpts);
  const lFlashPostPeak = resolvePeakMultiplier('GLM-5.3-Flash', tPostPromoPeak, null, legOpts);
  ok(
    l54Off?.billingMode === 'legacy' && l54Off?.label === '0.67×' && l54Peak?.label === '2.00×' && l53Peak?.label === '3.00×',
    'legacy V2 mode via limitType=TOKENS_LIMIT renders 0.67×/2.00× (5.4) & 3.00× (5.3 peak)',
    { l54Off, l54Peak, l53Peak },
  );
  ok(
    lFlashPromoOff?.label === '0.20×' && lFlashPromoPeak?.label === '0.60×' &&
    lFlashPostOff?.label === '0.40×' && lFlashPostPeak?.label === '1.20×',
    'legacy V2 Flash flips cleanly from 0.20×/0.60× (promo) to 0.40×/1.20× (post-12.24)',
    { lFlashPromoOff, lFlashPromoPeak, lFlashPostOff, lFlashPostPeak },
  );

  // 9c. Strict word-boundary matching prevents false positives on adjacent models
  const nonMatches = ['GLM-5.3-FlashX', 'GLM-5.3-FlashX-Legal', 'GLM-5.2', 'GLM-5-Turbo', 'GLM-5', 'claude-sonnet-4']
    .map((id) => [id, resolvePeakMultiplier(id, tTue1400)]);
  ok(
    nonMatches.every(([, r]) => r === null),
    'unlisted & adjacent GLM variants (FlashX, 5.2, 5-Turbo, GLM-5, non-GLM) return null',
    nonMatches,
  );

  // 9d. Custom overrides (backward-compat multiplier + credit override + schedule + null delete + round-trip idempotency)
  const mCustomFlat = resolvePeakMultiplier('GLM-5.4', tTue1400, { 'GLM-5.4': { peak: 1.5, offPeak: 0.5 } });
  ok(mCustomFlat?.billingMode === 'legacy' && mCustomFlat?.label === '1.50×',
    'flat {peak, offPeak} config override stays backward-compatible', mCustomFlat);
  const mCustomCredit = resolvePeakMultiplier('GLM-5.4', tTue1359, { 'GLM-5.4': { input: 5, cached: 1.2, output: 18 } });
  ok(mCustomCredit?.billingMode === 'credits' && mCustomCredit?.label === '2.5/9' && mCustomCredit?.credits?.cached === 0.6,
    'flat {input, cached, output} credit override applies off-peak factor', mCustomCredit);
  const customRules = normalizePeakRules({
    schedule: { timeZone: 'Asia/Shanghai', weekdays: [6], startHour: 14, endHour: 16 },
    models: { 'GLM-5.4': { peak: 2.5, offPeak: 0.8 }, 'GLM-5.3-Flash': null },
  });
  const roundTripped = normalizePeakRules(customRules);
  const mCustomSched = resolvePeakMultiplier('GLM-5.4', tSat1500, roundTripped);
  const mRemoved = resolvePeakMultiplier('GLM-5.3-Flash', tSat1500, roundTripped);
  ok(
    mCustomSched?.isPeak === true && mCustomSched?.label === '2.50×' && mRemoved === null,
    'structured schedule/models override & null-removal survive normalizePeakRules round-trip without fallback bleed',
    { mCustomSched, mRemoved },
  );

  /* ---- 10. Session following (v0.11): explicit-session picks ------------- */
  console.log('10. session following (explicit sessionId):');
  resetDataPlaneForTest();
  writer.prepare('DELETE FROM session_runtime_presence').run();
  writer.prepare('DELETE FROM model_usage').run();
  writer.prepare('DELETE FROM session').run();
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_aaaa-1111', null, '/tmp/ws-a', BASE_NOW);
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_bbbb-2222', null, '/tmp/ws-b', BASE_NOW - 1000);
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_empty-3333', null, '/tmp/ws-empty', BASE_NOW - 2000);
  const insertRow = (r) => insertUsage({
    session_id: r.sid,
    query_source: r.src || 'main_turn',
    started_at: BASE_NOW + r.t,
    first_token_at: BASE_NOW + r.t + 100,
    completed_at: BASE_NOW + r.t + 600,
    time_to_first_token_ms: 100,
    input_tokens: r.in,
    output_tokens: r.out || 50,
    model_id: r.model || 'GLM-5.3-Flash',
  });
  // sess_aaaa: an old big turn, then a NEWER ~235-token session_title row —
  // the title call must never read as fill (v0.10.2 regression guard)
  insertRow({ sid: 'sess_aaaa-1111', t: -10_000, in: 400_000, out: 4_000 });
  insertRow({ sid: 'sess_aaaa-1111', t: -5_000, in: 235, out: 16, src: 'session_title' });
  // sess_bbbb: a turn, then a NEWER completed compact row — compacted state
  insertRow({ sid: 'sess_bbbb-2222', t: -20_000, in: 100_000, out: 1_000 });
  insertRow({ sid: 'sess_bbbb-2222', t: -2_000, in: 237_000, out: 5_000, src: 'compact' });

  const ctxA = fetchContext('sess_aaaa-1111');
  ok(ctxA && !ctxA.empty && ctxA.tokens === 404_000 && ctxA.sessionId === 'sess_aaaa-1111',
    'fetchContext(sid) picks that session latest main_turn (title row excluded)', ctxA);
  ok(ctxA.compacted === false, 'fetchContext(sid) not compacted when main_turn is newest', ctxA);

  const ctxB = fetchContext('sess_bbbb-2222');
  ok(ctxB && ctxB.empty === true && ctxB.compacted === true && ctxB.tokens === 0
     && ctxB.capacity > 0 && ctxB.model === 'GLM-5.3-Flash',
    'fetchContext(sid) returns compacted empty snapshot when compact row is newest', ctxB);

  const ctxEmpty = fetchContext('sess_empty-3333');
  ok(ctxEmpty && ctxEmpty.empty === true && ctxEmpty.compacted === false && ctxEmpty.tokens === 0
     && ctxEmpty.capacity === 0 && ctxEmpty.sessionId === 'sess_empty-3333',
    'fetchContext(sid) returns empty snapshot for a brand-new session', ctxEmpty);

  // a compact-only session (no main_turn at all) reads as compacted
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_cccc-4444', null, '/tmp/ws-c', BASE_NOW - 3000);
  insertRow({ sid: 'sess_cccc-4444', t: -1_000, in: 50_000, out: 800, src: 'compact' });
  const ctxC = fetchContext('sess_cccc-4444');
  ok(ctxC && ctxC.empty === true && ctxC.compacted === true,
    'fetchContext(sid) compact-only session reads as compacted', ctxC);

  // explicit sid beats presence: no live rows at all, per-session still resolves
  const spdA = fetchSpeed('sess_aaaa-1111');
  ok(spdA.sessionId === 'sess_aaaa-1111' && spdA.sampleCount === 1,
    'fetchSpeed(sid) scopes samples to the explicit session', spdA);
  const spdEmpty = fetchSpeed('sess_empty-3333');
  ok(spdEmpty.sessionId === 'sess_empty-3333' && spdEmpty.sampleCount === 0 && spdEmpty.sessionAvgTps === null,
    'fetchSpeed(sid) returns zero-sample snapshot for empty session', spdEmpty);

  // wsRoot per session; the single-slot cache is sid-guarded (A → B → A
  // inside TTL must never serve B's root for A — cross-session pollution is
  // the failure mode this pins, not TTL hit-rate)
  const wsA1 = fetchWorkspaceRoot('sess_aaaa-1111');
  const wsB1 = fetchWorkspaceRoot('sess_bbbb-2222');
  const wsA2 = fetchWorkspaceRoot('sess_aaaa-1111');
  ok(wsA1 === '/tmp/ws-a', 'fetchWorkspaceRoot(sid) resolves the session own directory', wsA1);
  ok(wsB1 === '/tmp/ws-b', 'fetchWorkspaceRoot(sid) resolves a different session directory', wsB1);
  ok(wsA2 === '/tmp/ws-a', 'fetchWorkspaceRoot(sid) cache does not cross sessions', wsA2);

  // legacy global fallback still works (presence empty → global latest row)
  const ctxGlobal = fetchContext();
  ok(ctxGlobal && ctxGlobal.sessionId === 'sess_aaaa-1111' && ctxGlobal.tokens === 404_000,
    'fetchContext() without sid keeps the global fallback pick', ctxGlobal);

  // watermark must see an in-place completion UPDATE: rows INSERT as
  // status='running' (zeroed tokens) and complete via UPDATE — rowid and
  // COUNT never move then, so a bare-rowid watermark would freeze the
  // caches on a session's last turn (live pattern, design doc §4.2)
  insertRow({ sid: 'sess_aaaa-1111', t: -500, in: 10_000, out: 0 });
  writer.prepare(`UPDATE model_usage SET status = 'running', completed_at = NULL,
                     input_tokens = 0, output_tokens = 0 WHERE session_id = 'sess_aaaa-1111'
                     AND id = (SELECT id FROM model_usage WHERE session_id = 'sess_aaaa-1111'
                                ORDER BY started_at DESC LIMIT 1)`).run();
  const spdPre = fetchSpeed('sess_aaaa-1111');
  ok(spdPre.sampleCount === 1, 'running rows are not speed samples', spdPre);
  writer.prepare(`UPDATE model_usage SET status = 'completed', completed_at = ?,
                     input_tokens = 60_000, output_tokens = 1_000
                   WHERE session_id = 'sess_aaaa-1111'
                     AND id = (SELECT id FROM model_usage WHERE session_id = 'sess_aaaa-1111'
                                ORDER BY started_at DESC LIMIT 1)`).run(BASE_NOW + 100); // 600ms gen, above the 200ms sample floor
  const spdPost = fetchSpeed('sess_aaaa-1111');
  ok(spdPost.sampleCount === 2,
    'in-place completion UPDATE invalidates the speed cache (composite watermark)', spdPost);

  /* ---- 11. Usage console link region resolution (v0.12.6) ---------------- */
  console.log('11. Usage console link region resolution:');
  const cachePath = join(workDir, 'coding-plan-cache.json');
  process.env.ZPRISM_CODING_PLAN_CACHE = cachePath;
  // monotonic mtime bumps: two writes can land in the same wallclock
  // millisecond (and symmetric payloads share size), which would defeat the
  // path+mtime+size hot-reload key with a false "unchanged"
  let cacheSeq = 0;
  const writeCache = (obj) => {
    writeFileSync(cachePath, JSON.stringify(obj));
    cacheSeq += 1000;
    const t = Date.now() / 1000 + cacheSeq;
    utimesSync(cachePath, t, t);
  };
  rmSync(cachePath, { force: true });
  resetDataPlaneForTest();
  ok(resolveRegion() === 'bigmodel' && usageConsoleUrl() === 'https://bigmodel.cn/coding-plan/team/plans',
    'missing entitlement cache defaults to bigmodel console', usageConsoleUrl());
  writeCache({ version: 1, entryStatus: { items: {
    'builtin:bigmodel-coding-plan': { status: 'available' },
    'builtin:zai-coding-plan': { status: 'unavailable', reason: 'coding_plan_not_entitled' },
  } } });
  ok(resolveRegion() === 'bigmodel', 'bigmodel entitlement resolves bigmodel region');
  writeCache({ version: 1, entryStatus: { items: {
    'builtin:bigmodel-coding-plan': { status: 'available' },
    'builtin:zai-coding-plan': { status: 'available' },
  } } });
  ok(resolveRegion() === 'bigmodel' && usageConsoleUrl() === 'https://bigmodel.cn/coding-plan/team/plans',
    'both entitled stays bigmodel (quota-plane anchor)');
  writeCache({ version: 1, entryStatus: { items: {
    'builtin:bigmodel-coding-plan': { status: 'unavailable', reason: 'coding_plan_not_entitled' },
    'builtin:zai-coding-plan': { status: 'available' },
  } } });
  ok(resolveRegion() === 'zai' && usageConsoleUrl() === 'https://z.ai/manage-apikey/subscription',
    'zai-only entitlement flips to zai console', usageConsoleUrl());
  writeCache({ version: 1, entryStatus: { items: {
    'builtin:bigmodel-coding-plan': { status: 'available' },
  } } });
  ok(usageConsoleUrl() === 'https://bigmodel.cn/coding-plan/team/plans',
    'mtime hot-reload flips region back without remount');
  writeFileSync(cachePath, 'not json');
  const tGarbled = Date.now() / 1000 + 200;
  utimesSync(cachePath, tGarbled, tGarbled);
  ok(resolveRegion() === 'bigmodel' && usageConsoleUrl() === 'https://bigmodel.cn/coding-plan/team/plans',
    'garbled cache fails closed to bigmodel');
  delete process.env.ZPRISM_CODING_PLAN_CACHE;
  resetDataPlaneForTest();

  /* ---- 12. Region-family credentials & monitor origin (v0.13.0) ---------- */
  console.log('12. Region-family credentials & monitor origin:');
  const cachePath12 = join(workDir, 'coding-plan-cache-12.json');
  process.env.ZPRISM_CODING_PLAN_CACHE = cachePath12;
  let cacheSeq12 = 60_000; // offset from §11's bumps; monotonic per write
  const writeCache12 = (obj) => {
    writeFileSync(cachePath12, JSON.stringify(obj));
    cacheSeq12 += 1000;
    const t = Date.now() / 1000 + cacheSeq12;
    utimesSync(cachePath12, t, t);
  };
  const bmCache = () => ({ version: 1, entryStatus: { items: {
    'builtin:bigmodel-coding-plan': { status: 'available' },
    'builtin:zai-coding-plan': { status: 'unavailable', reason: 'coding_plan_not_entitled' },
  } } });
  const zaiCache = () => ({ version: 1, entryStatus: { items: {
    'builtin:bigmodel-coding-plan': { status: 'unavailable', reason: 'coding_plan_not_entitled' },
    'builtin:zai-coding-plan': { status: 'available' },
  } } });
  const writeCredsBoth = (bmKey, bmJwt, zaiKey, zaiJwt) => {
    writeFileSync(cfgPath, JSON.stringify({ provider: {
      'builtin:bigmodel-coding-plan': { options: { apiKey: bmKey } },
      'builtin:bigmodel-start-plan': { options: { apiKey: bmJwt } },
      'builtin:zai-coding-plan': { options: { apiKey: zaiKey } },
      'builtin:zai-start-plan': { options: { apiKey: zaiJwt } },
    } }));
    const t = Date.now() / 1000 + 400;
    utimesSync(cfgPath, t, t);
  };
  const monitorBody = () => ({ ok: true, status: 200, json: async () => ({
    data: {
      level: 'lite',
      limits: [{ type: 'CREDIT_LIMIT', unit: 3, number: 5, currentValue: 10, usage: 100, nextResetTime: BASE_NOW + 3600_000 }],
    },
  }) });
  const mcpBody = () => ({ ok: true, status: 200, json: async () => ({
    data: { total_usage: { used: 3, limit: 50 }, next_refresh_at: Math.floor(BASE_NOW / 1000) + 3600 },
  }) });
  let monReq = null;
  let monStatus = 200;
  setFetchImpl(async (url, init) => {
    const u = String(url);
    if (u.includes('/api/v1/mcp/usage')) return mcpBody(); // separate lane; monReq tracks monitor only
    monReq = { url: u, auth: init?.headers?.Authorization || null };
    return monStatus === 200 ? monitorBody() : { ok: false, status: monStatus };
  });

  // (a) bigmodel entitlement -> bigmodel keys & origin
  writeCredsBoth('key-bm-1', 'jwt-bm-1', 'key-zai-1', 'jwt-zai-1');
  writeCache12(bmCache());
  resetDataPlaneForTest();
  const mp1 = await fetchMonitorPool();
  ok(resolveRegion() === 'bigmodel' && mp1.fiveHour?.used === 10 &&
     mp1.limitType === 'CREDIT_LIMIT' && mp1.level === 'lite' &&
     monReq.url === 'https://open.bigmodel.cn/api/monitor/usage/quota/limit' && monReq.auth === 'key-bm-1',
    'bigmodel family: bigmodel keys hit open.bigmodel.cn monitor and forward limitType/level', { monReq, mp1 });

  // (b) region flip with UNCHANGED config file (stale-cache regression):
  // entitlement cache bump alone must swap key family immediately
  writeCache12(zaiCache());
  const mp2 = await fetchMonitorPool();
  const creds2 = credentials();
  ok(creds2.region === 'zai' && creds2.apiKey === 'key-zai-1' &&
     monReq.url === 'https://z.ai/api/monitor/usage/quota/limit' && monReq.auth === 'key-zai-1',
    'region flip with untouched config swaps family immediately (no stale creds)', { monReq, region: creds2.region, apiKey: creds2.apiKey });

  // (c) 401 freeze on bigmodel auto-unfreezes after region flip (fingerprint change)
  resetDataPlaneForTest();
  writeCache12(bmCache());
  monStatus = 401;
  const qF12 = await fetchQuota();
  ok(/monitor HTTP 401/.test(qF12.errors?.monitor || ''), 'bigmodel monitor 401 surfaces raw error on first call', qF12.errors);
  const qF12b = await fetchQuota();
  ok(/paused after HTTP 401/.test(qF12b.errors?.monitor || ''), 'second call reports the frozen-source pause', qF12b.errors);
  monStatus = 200;
  writeCache12(zaiCache());
  const qU12 = await fetchQuota();
  ok(qU12.fiveHour?.used === 10 && !qU12.errors?.monitor &&
     monReq.url === 'https://z.ai/api/monitor/usage/quota/limit',
    'region flip auto-unfreezes monitor (new fingerprint) and hits zai origin', { errors: qU12.errors, monReq });

  // (d) ZPRISM_REGION force-override beats entitlement cache
  process.env.ZPRISM_REGION = 'bigmodel';
  resetDataPlaneForTest();
  const mpBig = await fetchMonitorPool();
  ok(monReq.url === 'https://open.bigmodel.cn/api/monitor/usage/quota/limit' && monReq.auth === 'key-bm-1',
    'ZPRISM_REGION=bigmodel forces bigmodel family despite zai-only cache', monReq);
  process.env.ZPRISM_REGION = 'zai';
  resetDataPlaneForTest();
  const mpZai = await fetchMonitorPool();
  ok(monReq.url === 'https://z.ai/api/monitor/usage/quota/limit' && monReq.auth === 'key-zai-1',
    'ZPRISM_REGION=zai forces zai family despite bigmodel cache', monReq);

  // (e) missing family keys -> family-aware fail-closed error
  writeCreds('key-bm-only', 'jwt-bm-only', 500);
  resetDataPlaneForTest();
  const qMiss = await fetchQuota();
  ok(/builtin:zai-coding-plan/.test(qMiss.errors?.monitor || '') && /builtin:zai-coding-plan/.test(qMiss.errors?.mcp || ''),
    'zai family without zai keys fails closed with family-aware error', qMiss.errors);
  delete process.env.ZPRISM_REGION;
  delete process.env.ZPRISM_CODING_PLAN_CACHE;
  resetDataPlaneForTest();
  setFetchImpl(null);

  /* ---- 13. Incremental watermark, 60s full reconcile & shared reuse ------ */
  console.log('13. Incremental watermark, 60s full reconcile & shared reuse:');
  resetDataPlaneForTest();
  fakeNow = BASE_NOW + 2_000_000;
  writer.prepare('INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_wm_13', null, '/tmp/ws-wm13', fakeNow);
  insertUsage({
    id: 'u_wm13_running',
    session_id: 'sess_wm_13',
    started_at: fakeNow - 2000,
    first_token_at: fakeNow - 1500,
    completed_at: null,
    status: 'running',
    input_tokens: 0,
    output_tokens: 0,
  });
  // First read triggers 1 full scan to anchor the baseline
  const uWm0 = fetchUsage();
  const st0 = getDataPlaneStats();
  ok(uWm0 && st0.watermarkFullScans === 1 && st0.watermarkFastReads === 0,
    'first watermark read runs one full baseline scan', st0);
  // Subsequent reads within 60s use the incremental tail window (no full scan)
  const sWm0 = fetchSpeed('sess_wm_13');
  const st1 = getDataPlaneStats();
  ok(sWm0.sampleCount === 0 && st1.watermarkFullScans === 1 && st1.watermarkFastReads === 1,
    'subsequent watermark read within 60s uses incremental tail window', st1);
  // In-place completion UPDATE is caught immediately by the fast tail read
  writer.prepare(`UPDATE model_usage SET status = 'completed', completed_at = ?,
                     input_tokens = 2000, output_tokens = 300 WHERE id = 'u_wm13_running'`).run(fakeNow - 500);
  const sWm1 = fetchSpeed('sess_wm_13');
  const st2 = getDataPlaneStats();
  ok(sWm1.sampleCount === 1 && st2.watermarkFullScans === 1 && st2.watermarkFastReads === 2,
    'in-place completion UPDATE invalidates cache via fast tail read (zero full scan)', { sWm1, st2 });
  // Shared watermark: one readUsageWatermark() reused across fetchUsage + fetchSpeed
  const wmShared = readUsageWatermark();
  const stPreReuse = getDataPlaneStats();
  const uReuse = fetchUsage(wmShared);
  const sReuse = fetchSpeed('sess_wm_13', wmShared);
  const stPostReuse = getDataPlaneStats();
  ok(
    Boolean(wmShared) && uReuse && sReuse.sampleCount === 1 &&
    stPostReuse.watermarkFastReads === stPreReuse.watermarkFastReads &&
    stPostReuse.watermarkFullScans === stPreReuse.watermarkFullScans,
    'reusing readUsageWatermark() across fetchUsage + fetchSpeed performs zero extra watermark queries',
    { before: stPreReuse, after: stPostReuse },
  );
  // After 60s, full reconciliation runs automatically as a safety net
  fakeNow += 61_000;
  const wmReconcile = readUsageWatermark();
  const stRec = getDataPlaneStats();
  ok(Boolean(wmReconcile) && stRec.watermarkFullScans === 2,
    'after 60s watermark runs one full reconciliation pass', stRec);
  // Two-step subagent lookup: empty children fast path + multi-level descendants
  writer.prepare('INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_wm13_child', 'sess_wm_13', '/tmp/ws-wm13', fakeNow);
  writer.prepare('INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_wm13_grand', 'sess_wm13_child', '/tmp/ws-wm13', fakeNow);
  insertUsage({
    session_id: 'sess_wm13_grand',
    query_source: 'subagent',
    started_at: fakeNow - 2000,
    completed_at: fakeNow - 1000,
    input_tokens: 3000,
    output_tokens: 400,
  });
  const sWmSub = fetchSpeed('sess_wm_13');
  ok(sWmSub.subagentTokens === 3400 && sWmSub.subagentActive === true,
    'two-step subagent query aggregates multi-level descendants accurately', sWmSub);

  /* ---- 14. Phase B (v0.14.1): tail flush, IQR peak, recent 14, cacheAnomaly ---- */
  console.log('14. Speed hardening (tail flush, IQR peakTps, recent 14, cacheAnomaly):');
  resetDataPlaneForTest();
  fakeNow = BASE_NOW + 4_000_000;

  // 14a. isBufferedTailFlush boundary checks
  ok(isBufferedTailFlush(400, 20_000, 500) === true, 'tail flush true on exact boundary (400/20000=0.02, out=500)');
  ok(isBufferedTailFlush(400, 20_000, 499) === false, 'tail flush false below 500 tokens');
  ok(isBufferedTailFlush(1500, 50_000, 1000) === false, 'tail flush false when genMs >= 1500');
  ok(isBufferedTailFlush(1200, 20_000, 1000) === false, 'tail flush false when gen/full === 0.06');
  ok(isBufferedTailFlush(1199, 20_000, 1000) === true, 'tail flush true when gen/full < 0.06 and gen < 1500');
  ok(isBufferedTailFlush(100, 0, 1000) === false, 'tail flush false when fullMs <= 0');

  writer.prepare('INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_tail_14', null, '/tmp/ws-14', fakeNow);
  // Buffered tail flush: raw gen = 400ms (2500 t/s!), full = 20_000ms (50.0 t/s)
  insertUsage({
    session_id: 'sess_tail_14',
    started_at: fakeNow - 25_000,
    first_token_at: fakeNow - 5_400,
    completed_at: fakeNow - 5_000,
    time_to_first_token_ms: 19_600,
    output_tokens: 1000,
  });
  // Ultra-short <200ms tail flush: raw gen = 50ms, full = 10_000ms, out = 500 -> recovered as 50.0 t/s
  insertUsage({
    session_id: 'sess_tail_14',
    started_at: fakeNow - 12_000,
    first_token_at: fakeNow - 2_050,
    completed_at: fakeNow - 2_000,
    time_to_first_token_ms: 9_950,
    output_tokens: 500,
  });
  const sTail = fetchSpeed('sess_tail_14');
  ok(sTail.sampleCount === 2 && sTail.lastTps === 50 && sTail.sessionAvgTps === 50,
    'buffered tail flush falls back to fullMs in fetchSpeed (eliminates fake 2500 t/s spike)', sTail);

  // 14b. IQR peakTps outlier removal & fallback
  writer.prepare('INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_iqr_14', null, '/tmp/ws-14', fakeNow);
  const sustainedTps = [50, 55, 60, 62, 65, 500]; // 500 t/s is extreme sustained outlier
  for (let i = 0; i < sustainedTps.length; i++) {
    const st = fakeNow - 300_000 + i * 20_000;
    const gen = 4000; // >= 3000ms
    const out = Math.round(sustainedTps[i] * (gen / 1000)); // >= 200 tokens
    insertUsage({
      session_id: 'sess_iqr_14',
      started_at: st,
      first_token_at: st + 500,
      completed_at: st + 500 + gen,
      time_to_first_token_ms: 500,
      output_tokens: out,
    });
  }
  // Mix in fast short bursts (<3s, <100 tok): must NOT pollute sustained peakTps
  for (let i = 0; i < 3; i++) {
    const st = fakeNow - 100_000 + i * 5000;
    insertUsage({
      session_id: 'sess_iqr_14',
      started_at: st,
      first_token_at: st + 100,
      completed_at: st + 600, // 500ms < 3000ms
      time_to_first_token_ms: 100,
      output_tokens: 90, // 180 t/s short burst
    });
  }
  const sIqr = fetchSpeed('sess_iqr_14');
  ok(sIqr.peakTps === 65, 'IQR fence removes 500 t/s outlier and short bursts from peakTps (65.0)', sIqr);

  // Fallback to all valid samples when zero sustained samples exist
  writer.prepare('INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_iqr_fb', null, '/tmp/ws-14', fakeNow);
  for (const [i, out] of [50, 55, 58, 60, 450].entries()) {
    const st = fakeNow - 60_000 + i * 5000;
    insertUsage({
      session_id: 'sess_iqr_fb',
      started_at: st,
      first_token_at: st + 100,
      completed_at: st + 1100, // 1000ms < 3000ms -> zero sustained samples
      time_to_first_token_ms: 100,
      output_tokens: out,
    });
  }
  const sIqrFb = fetchSpeed('sess_iqr_fb');
  ok(sIqrFb.peakTps === 60, 'when zero sustained samples exist, peakTps falls back to all valid samples with IQR', sIqrFb);

  // 14c. recent 14-point truncation (mixed with compact & session_title)
  writer.prepare('INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_rec_14', null, '/tmp/ws-14', fakeNow);
  for (let i = 0; i < 18; i++) {
    const st = fakeNow - 400_000 + i * 10_000;
    insertUsage({
      session_id: 'sess_rec_14',
      started_at: st,
      first_token_at: st + 200,
      completed_at: st + 2200,
      time_to_first_token_ms: 200,
      output_tokens: 100 + i * 10,
    });
    if (i === 5) {
      insertUsage({ session_id: 'sess_rec_14', query_source: 'compact', started_at: st + 3000, completed_at: st + 4000, input_tokens: 50000, output_tokens: 500 });
      insertUsage({ session_id: 'sess_rec_14', query_source: 'session_title', started_at: st + 4500, completed_at: st + 5000, input_tokens: 200, output_tokens: 12 });
    }
  }
  const sRec = fetchSpeed('sess_rec_14');
  ok(
    sRec.sampleCount === 18 &&
    Array.isArray(sRec.recent) &&
    sRec.recent.length === 14 &&
    sRec.recent[0].idx === 5 &&
    sRec.recent[13].idx === 18 &&
    typeof sRec.recent[13].tps === 'number' &&
    sRec.recent[13].out === 270 &&
    sRec.recent[13].ttftMs === 200 &&
    typeof sRec.recent[13].ts === 'number',
    'recent truncates to latest 14 valid main_turn samples with idx 5..18',
    { count: sRec.sampleCount, len: sRec.recent.length, first: sRec.recent[0], last: sRec.recent[13] },
  );
  // Clone protection on cache hit
  sRec.recent[0].tps = 9999;
  const sRecHit = fetchSpeed('sess_rec_14');
  ok(sRecHit.recent[0].tps !== 9999, 'speed cache hit returns cloned recent array', sRecHit.recent[0]);

  // 14d. cacheAnomaly positive & negative cases
  const runCachePair = (sid, opts) => {
    writer.prepare('INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
      sid, null, '/tmp/ws-14', fakeNow);
    const t0 = fakeNow - 200_000;
    const prevComp = t0 + 2000;
    insertUsage({
      session_id: sid,
      model_id: opts.prevModel || 'GLM-5.4',
      started_at: t0,
      first_token_at: t0 + 300,
      completed_at: prevComp,
      time_to_first_token_ms: 300,
      input_tokens: opts.prevIn ?? 100_000,
      output_tokens: 150,
      cache_read_input_tokens: opts.prevCache ?? 82_000,
    });
    if (opts.compactBetween) {
      insertUsage({
        session_id: sid,
        query_source: 'compact',
        model_id: opts.prevModel || 'GLM-5.4',
        started_at: prevComp + 5_000,
        completed_at: prevComp + 8_000,
        input_tokens: 90_000,
        output_tokens: 1000,
      });
    }
    const curStart = prevComp + (opts.gapMs ?? 42_000);
    insertUsage({
      session_id: sid,
      model_id: opts.curModel || 'GLM-5.4',
      started_at: curStart,
      first_token_at: curStart + 300,
      completed_at: curStart + 2300,
      time_to_first_token_ms: 300,
      input_tokens: opts.curIn ?? 102_000,
      output_tokens: 150,
      cache_read_input_tokens: opts.curCache ?? 0,
    });
    return fetchSpeed(sid).cacheAnomaly;
  };

  const caCleared = runCachePair('sess_ca_clr', { prevCache: 82_000, curCache: 0, gapMs: 42_000 });
  ok(
    caCleared && caCleared.kind === 'cleared' && caCleared.prevHit === 82 && caCleared.curHit === 0 && caCleared.gapSec === 42,
    'cacheAnomaly detects cleared cache (82% -> 0% in 42s)',
    caCleared,
  );
  const caDropped = runCachePair('sess_ca_drop', { prevCache: 82_000, curIn: 100_000, curCache: 15_000, gapMs: 30_000 });
  ok(
    caDropped && caDropped.kind === 'dropped' && caDropped.prevHit === 82 && caDropped.curHit === 15 && caDropped.gapSec === 30,
    'cacheAnomaly detects sharp drop >=40pp and <20%',
    caDropped,
  );
  const caAbove20 = runCachePair('sess_ca_25', { prevCache: 82_000, curIn: 100_000, curCache: 25_000, gapMs: 30_000 });
  ok(caAbove20 === null, 'cacheAnomaly stays null when curHit >= 20% even if drop >= 40pp', caAbove20);

  const caSmallPrev = runCachePair('sess_ca_small', { prevIn: 5000, prevCache: 3500, curCache: 0, gapMs: 30_000 });
  ok(caSmallPrev === null, 'cacheAnomaly stays null when prev cacheRead < 4000', caSmallPrev);

  const caLowPrevRatio = runCachePair('sess_ca_lowp', { prevIn: 20_000, prevCache: 9000, curCache: 0, gapMs: 30_000 });
  ok(caLowPrevRatio === null, 'cacheAnomaly stays null when prev hit rate < 50%', caLowPrevRatio);

  const caCompact = runCachePair('sess_ca_cmp', { prevCache: 82_000, curCache: 0, gapMs: 42_000, compactBetween: true });
  ok(caCompact === null, 'cacheAnomaly exempt across compact', caCompact);

  const caOver180 = runCachePair('sess_ca_180', { prevCache: 82_000, curCache: 0, gapMs: 181_000 });
  ok(caOver180 === null, 'cacheAnomaly exempt when gapMs > 180_000', caOver180);

  const caModelSwitch = runCachePair('sess_ca_mod', { prevModel: 'GLM-5.4', curModel: 'GLM-5.3-Flash', prevCache: 82_000, curCache: 0, gapMs: 20_000 });
  ok(caModelSwitch === null, 'cacheAnomaly exempt when model changed', caModelSwitch);

  // 14e. recent[].hit ratio + cacheEvents scan (v0.20.0 cache tab data plane)
  const sHit = fetchSpeed('sess_ca_clr'); // cleared pair: 82% -> 0%
  ok(
    sHit.recent.length === 2 &&
    sHit.recent[0].hit === 0.82 &&
    sHit.recent[1].hit === 0 &&
    sHit.cacheEvents &&
    sHit.cacheEvents.latest &&
    sHit.cacheEvents.latest.kind === 'cleared' &&
    sHit.cacheEvents.latest.prevHit === 82 &&
    sHit.cacheEvents.latest.curHit === 0 &&
    sHit.cacheEvents.latest.gapSec === 42 &&
    sHit.cacheEvents.events.length === 1,
    'recent[].hit carries per-turn ratio and cacheEvents scans the cleared cliff',
    { recent: sHit.recent, events: sHit.cacheEvents },
  );

  const sSw = fetchSpeed('sess_ca_mod'); // model switch pair: anomaly exempt but event recorded
  ok(
    sSw.cacheEvents &&
    sSw.cacheEvents.latest &&
    sSw.cacheEvents.latest.kind === 'model_switch' &&
    sSw.cacheEvents.latest.prevModel === 'GLM-5.4' &&
    sSw.cacheEvents.latest.model === 'GLM-5.3-Flash' &&
    sSw.cacheEvents.latest.fromHit === 82 &&
    sSw.cacheEvents.latest.warmHit === null && // no third turn yet -> no warm evidence
    sSw.cacheEvents.events.length === 1,
    'model_switch event recorded with fromHit, no warmHit without a follow-up turn',
    { events: sSw.cacheEvents.events },
  );

  // warm evidence: three-turn session switch A -> B -> B picks up turn-3 hit
  writer.prepare('INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_ca_warm', null, '/tmp/ws-14', fakeNow);
  const tWarm = fakeNow - 150_000;
  insertUsage({ session_id: 'sess_ca_warm', model_id: 'GLM-5.4', started_at: tWarm, first_token_at: tWarm + 300, completed_at: tWarm + 2300, time_to_first_token_ms: 300, input_tokens: 100_000, output_tokens: 150, cache_read_input_tokens: 90_000 });
  const tSw = tWarm + 60_000;
  insertUsage({ session_id: 'sess_ca_warm', model_id: 'GLM-5.3-Flash', started_at: tSw, first_token_at: tSw + 300, completed_at: tSw + 2300, time_to_first_token_ms: 300, input_tokens: 102_000, output_tokens: 150, cache_read_input_tokens: 5_000 });
  const tWarm2 = tSw + 40_000;
  insertUsage({ session_id: 'sess_ca_warm', model_id: 'GLM-5.3-Flash', started_at: tWarm2, first_token_at: tWarm2 + 300, completed_at: tWarm2 + 2300, time_to_first_token_ms: 300, input_tokens: 103_000, output_tokens: 150, cache_read_input_tokens: 98_000 });
  const sWarm = fetchSpeed('sess_ca_warm');
  const swEvt = sWarm.cacheEvents.latest;
  ok(
    swEvt && swEvt.kind === 'model_switch' && swEvt.fromHit === 90 && swEvt.warmHit === 95,
    'model_switch warmHit reads the next same-model turn (90% -> warm 95%)',
    swEvt,
  );

  // events cap: 6 alternating models produce 5 switch events, capped to last 4
  writer.prepare('INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_ca_cap', null, '/tmp/ws-14', fakeNow);
  for (let i = 0; i < 6; i++) {
    const st = fakeNow - 300_000 + i * 20_000;
    insertUsage({ session_id: 'sess_ca_cap', model_id: 'M-' + (i % 2), started_at: st, first_token_at: st + 300, completed_at: st + 2300, time_to_first_token_ms: 300, input_tokens: 50_000, output_tokens: 150, cache_read_input_tokens: 45_000 });
  }
  const sCap = fetchSpeed('sess_ca_cap');
  ok(
    sCap.cacheEvents.events.length === 4 &&
    sCap.cacheEvents.events.every((e) => e.kind === 'model_switch'),
    'cacheEvents caps history to the last 4 entries',
    { n: sCap.cacheEvents.events.length, kinds: sCap.cacheEvents.events.map((e) => e.kind) },
  );

  const caOverlap = runCachePair('sess_ca_ovl', { prevCache: 82_000, curCache: 0, gapMs: -500 });
  ok(caOverlap === null, 'cacheAnomaly exempt when gapMs < 0 (overlapping turns)', caOverlap);

  // 14f. informational cold start (v0.21 cache tab): same cliff shape as
  // 'cleared' but gap > 180s — expected TTL expiry, amber card, not red.
  writer.prepare('INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_ca_cold', null, '/tmp/ws-14', fakeNow);
  const tCold0 = fakeNow - 300_000;
  insertUsage({ session_id: 'sess_ca_cold', model_id: 'GLM-5.3-Flash', started_at: tCold0, first_token_at: tCold0 + 300, completed_at: tCold0 + 2300, time_to_first_token_ms: 300, input_tokens: 46_110, output_tokens: 150, cache_read_input_tokens: 44_928 }); // 97%
  const tCold1 = tCold0 + 41 * 60_000; // idle 41 min -> TTL expiry, cache_read 0
  insertUsage({ session_id: 'sess_ca_cold', model_id: 'GLM-5.3-Flash', started_at: tCold1, first_token_at: tCold1 + 300, completed_at: tCold1 + 2300, time_to_first_token_ms: 300, input_tokens: 48_182, output_tokens: 150, cache_read_input_tokens: 0 });
  const tCold2 = tCold1 + 30_000; // next same-model turn re-warms
  insertUsage({ session_id: 'sess_ca_cold', model_id: 'GLM-5.3-Flash', started_at: tCold2, first_token_at: tCold2 + 300, completed_at: tCold2 + 2300, time_to_first_token_ms: 300, input_tokens: 49_456, output_tokens: 150, cache_read_input_tokens: 48_128 });
  const sCold = fetchSpeed('sess_ca_cold');
  const coldEvt = sCold.cacheEvents.events.find((e) => e.kind === 'cold');
  ok(
    coldEvt && coldEvt.prevHit === 97 && coldEvt.curHit === 0 &&
    coldEvt.idleSec === 41 * 60 - 2 && coldEvt.recomputeTokens === 48_182 && coldEvt.warmHit === 97,
    'cold event recorded after 41-min idle with idleSec, recomputeTokens and next-turn warmHit',
    { events: sCold.cacheEvents.events },
  );
  ok(
    sCold.cacheAnomaly === null,
    'cacheAnomaly stays null for the same pair (cold start is not an anomaly)',
    sCold.cacheAnomaly,
  );
  // short-gap zero-read stays in the red family: no cold event under 180s
  const sClr2 = fetchSpeed('sess_ca_clr');
  ok(
    sClr2.cacheEvents.events.every((e) => e.kind !== 'cold'),
    'cold event not emitted when the gap is within the anomaly window',
    sClr2.cacheEvents.events,
  );
  // a cold turn whose model differs from the next turn yields no warmHit
  writer.prepare('INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(
    'sess_ca_cold2', null, '/tmp/ws-14', fakeNow);
  const tC20 = fakeNow - 400_000;
  insertUsage({ session_id: 'sess_ca_cold2', model_id: 'GLM-5.3-Flash', started_at: tC20, first_token_at: tC20 + 300, completed_at: tC20 + 2300, time_to_first_token_ms: 300, input_tokens: 40_000, output_tokens: 150, cache_read_input_tokens: 38_000 });
  const tC21 = tC20 + 25 * 60_000;
  insertUsage({ session_id: 'sess_ca_cold2', model_id: 'GLM-5.3-Flash', started_at: tC21, first_token_at: tC21 + 300, completed_at: tC21 + 2300, time_to_first_token_ms: 300, input_tokens: 42_000, output_tokens: 150, cache_read_input_tokens: 0 });
  insertUsage({ session_id: 'sess_ca_cold2', model_id: 'GLM-5.4', started_at: tC21 + 30_000, first_token_at: tC21 + 30300, completed_at: tC21 + 32300, time_to_first_token_ms: 300, input_tokens: 43_000, output_tokens: 150, cache_read_input_tokens: 42_000 });
  const sCold2 = fetchSpeed('sess_ca_cold2');
  const coldEvt2 = sCold2.cacheEvents.events.find((e) => e.kind === 'cold');
  ok(
    coldEvt2 && coldEvt2.warmHit === null,
    'cold event warmHit stays null when the follow-up turn switched models',
    { events: sCold2.cacheEvents.events },
  );

  /* ---- 15. Per-subagent rollup: speed / fill / types / truncation -------- */
  console.log('15. Per-subagent rollup (speed / fill / types / truncation):');
  resetDataPlaneForTest();
  const T15 = new Date('2026-12-01T13:00:00Z').getTime();
  fakeNow = T15;
  const insSession15 = (id, parent) => writer.prepare(
    'INSERT OR REPLACE INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run(id, parent, '/tmp/ws-15', T15);
  insSession15('s_p15', null);
  insSession15('s_k15_slow', 's_p15');
  insSession15('s_k15_fast', 's_p15');
  insSession15('s_k15_err', 's_p15');
  insSession15('s_k15_fork', 's_p15'); // child with no usage: not a subagent
  insSession15('s_g15', 's_k15_fast'); // grandchild, still a descendant
  // own: one timed turn + one compact row count; the session_title row does not
  insertUsage({ id: 'u15_own', session_id: 's_p15', started_at: T15 - 60_000, first_token_at: T15 - 59_000, completed_at: T15 - 57_000, time_to_first_token_ms: 1000, input_tokens: 5000, output_tokens: 300 });
  insertUsage({ id: 'u15_cmp', session_id: 's_p15', query_source: 'compact', started_at: T15 - 120_000, completed_at: T15 - 118_000, input_tokens: 90_000, output_tokens: 800 });
  insertUsage({ id: 'u15_ttl', session_id: 's_p15', query_source: 'session_title', started_at: T15 - 130_000, completed_at: T15 - 129_500, input_tokens: 235, output_tokens: 12 });
  // slow: 50 tok / 1000ms = 50 t/s, 4050 tok (heaviest completed turn set)
  insertUsage({ id: 'u15_slow', session_id: 's_k15_slow', query_source: 'subagent', started_at: T15 - 80_000, first_token_at: T15 - 79_000, completed_at: T15 - 78_000, time_to_first_token_ms: 1000, input_tokens: 4000, output_tokens: 50 });
  // fast: 100/1000ms + 300/3000ms = 100 t/s weighted, 2200 tok
  insertUsage({ id: 'u15_fast1', session_id: 's_k15_fast', query_source: 'subagent', started_at: T15 - 100_000, first_token_at: T15 - 99_000, completed_at: T15 - 98_000, time_to_first_token_ms: 1000, input_tokens: 1000, output_tokens: 100 });
  insertUsage({ id: 'u15_fast2', session_id: 's_k15_fast', query_source: 'subagent', started_at: T15 - 90_000, first_token_at: T15 - 89_000, completed_at: T15 - 86_000, time_to_first_token_ms: 1000, input_tokens: 1000, output_tokens: 300 });
  // error-only child: counted as an agent, contributes nothing
  insertUsage({ id: 'u15_err', session_id: 's_k15_err', query_source: 'subagent', status: 'error', started_at: T15 - 70_000, completed_at: T15 - 69_500, input_tokens: 999, output_tokens: 999 });
  // grandchild: 100/500ms = 200 t/s
  insertUsage({ id: 'u15_g', session_id: 's_g15', query_source: 'subagent', started_at: T15 - 50_000, first_token_at: T15 - 49_500, completed_at: T15 - 49_000, input_tokens: 500, output_tokens: 100 });

  // (a) fixture has neither session.title nor model_usage.agent yet: the
  // rollup must degrade to untyped / untitled instead of throwing
  const sa15 = fetchSpeed('s_p15');
  ok(sa15.ownTokens === 96_100 && sa15.sampleCount === 1,
    'ownTokens = completed own input+output incl. compact, excl. auxiliary rows', sa15);
  ok(sa15.subagentTokens === 7050 && sa15.subagentCount === 4 && sa15.subagentActive === false,
    'subagentCount counts descendants with usage (error-only yes, empty fork no)', sa15);
  ok(sa15.subagents.map((a) => a.sessionId).join() === 's_k15_slow,s_k15_fast,s_g15,s_k15_err' &&
     sa15.subagentsTruncated === false && getDataPlaneStats().subagentDetailErrors === 0,
    'subagents sorted by tokens desc with the error-only child last', sa15.subagents);
  const slow15 = sa15.subagents[0], fast15 = sa15.subagents[1];
  ok(slow15.avgTps === 50 && slow15.lastTps === 50 && slow15.peakTps === 50 && slow15.lastTtftMs === 1000 &&
     slow15.turns === 1 && slow15.tokens === 4050 && slow15.running === false &&
     slow15.ctx && slow15.ctx.tokens === 4050 && slow15.ctx.capacity === 1_048_576 && slow15.ctx.usedPct === 0.4,
    'per-agent speed / turns / tokens / context fill', slow15);
  ok(fast15.avgTps === 100 && fast15.turns === 2 && fast15.tokens === 2400 && fast15.peakTps === 100 &&
     fast15.ctx.tokens === 1300 && fast15.ctx.usedPct === 0.1,
    'weighted avg over several turns; fill = latest completed turn', fast15);
  ok(sa15.subagents[3].tokens === 0 && sa15.subagents[3].turns === 0 && sa15.subagents[3].avgTps === null &&
     sa15.subagents[3].ctx === null,
    'error-only child lists with null speed and fill', sa15.subagents[3]);
  ok(sa15.subagentAvgTps === 100, 'subagentAvgTps is token-weighted over listed agents (550 tok / 5.5s)', sa15.subagentAvgTps);
  ok(sa15.subPeakTps === 200 && sa15.subCtxMaxPct === 0.4,
    'swarm extremes: the fastest listed agent peak and the fullest context', { peak: sa15.subPeakTps, ctx: sa15.subCtxMaxPct });
  ok(slow15.agent === '' && fast15.title === '' &&
     JSON.stringify(sa15.subagentTypes) === JSON.stringify([{ agent: '', count: 4, tokens: 7050 }]),
    'missing agent/title columns degrade to untyped / untitled', sa15.subagentTypes);
  // snapshot clones are independent: mutating one never leaks into the cache
  const sa15b = fetchSpeed('s_p15');
  sa15b.subagents[0].tokens = 1;
  sa15b.subagents[1].ctx.usedPct = 99;
  sa15b.subagentTypes[0].count = 0;
  ok(getDataPlaneStats().speedCacheHits === 1 && fetchSpeed('s_p15').subagents[0].tokens === 4050 &&
     fetchSpeed('s_p15').subagents[1].ctx.usedPct === 0.1 && fetchSpeed('s_p15').subagentTypes[0].count === 4 &&
     fetchSpeed('s_p15').subCtxMaxPct === 0.4,
    'cached snapshot hands out deep copies of agents / types / ctx');

  // (b) host schema with the two optional columns
  writer.exec('ALTER TABLE session ADD COLUMN title TEXT; ALTER TABLE model_usage ADD COLUMN agent TEXT;');
  writer.prepare(`UPDATE model_usage SET agent = 'zcode-general-purpose' WHERE id = 'u15_slow'`).run();
  writer.prepare(`UPDATE model_usage SET agent = 'zcode-Explore' WHERE id IN ('u15_fast1', 'u15_fast2')`).run();
  writer.prepare(`UPDATE model_usage SET agent = 'zcode-documents:visual-judge' WHERE id = 'u15_g'`).run();
  writer.prepare(`UPDATE session SET title = ? WHERE id = 's_k15_fast'`).run('梳理 08b 弹卡定位逻辑');
  closeUsageDb(); // column cache is per connection: force a fresh PRAGMA pass
  resetDataPlaneForTest(); // and drop the speed cache, whose watermark an ALTER does not move
  const sb15 = fetchSpeed('s_p15');
  ok(sb15.subagents[0].agent === 'general-purpose' && sb15.subagents[1].agent === 'Explore' &&
     sb15.subagents[1].title === '梳理 08b 弹卡定位逻辑' && sb15.subagents[3].agent === '',
    'agent type comes from model_usage.agent with the product namespace stripped', sb15.subagents);
  ok(JSON.stringify(sb15.subagentTypes) === JSON.stringify([
    { agent: 'general-purpose', count: 1, tokens: 4050 },
    { agent: 'Explore', count: 1, tokens: 2400 },
    { agent: 'documents:visual-judge', count: 1, tokens: 600 },
    { agent: '', count: 1, tokens: 0 },
  ]), 'subagentTypes groups every descendant by type, heaviest first (untagged last)', sb15.subagentTypes);

  // (c) in-flight request -> running flag + active dot
  insertUsage({ id: 'u15_run', session_id: 's_k15_slow', query_source: 'subagent', status: 'running', started_at: T15 - 1000, completed_at: null, input_tokens: 0, output_tokens: 0 });
  const sc15 = fetchSpeed('s_p15');
  ok(sc15.subagents[0].running === true && sc15.subagentActive === true && sc15.subagentTokens === 7050 &&
     sc15.subagents[0].agent === 'general-purpose',
    'a non-terminal row marks the agent running and the swarm active without adding tokens or erasing its type', sc15.subagents[0]);

  // (d) a compact row newer than every turn: fill unknowable until next turn
  insSession15('s_k15_cmp', 's_p15');
  insertUsage({ id: 'u15_cmp1', session_id: 's_k15_cmp', query_source: 'subagent', started_at: T15 - 70_000, first_token_at: T15 - 69_000, completed_at: T15 - 68_000, input_tokens: 2000, output_tokens: 100 });
  insertUsage({ id: 'u15_cmp2', session_id: 's_k15_cmp', query_source: 'compact', started_at: T15 - 40_000, completed_at: T15 - 39_000, input_tokens: 50_000, output_tokens: 600 });
  const sd15 = fetchSpeed('s_p15');
  ok(sd15.subagents[0].sessionId === 's_k15_cmp' && sd15.subagents[0].tokens === 52_700 &&
     sd15.subagents[0].avgTps === 100 && sd15.subagents[0].ctx.compacted === true && sd15.subagents[0].ctx.tokens === 0 &&
     sd15.subagentCount === 5 && sd15.subagentTokens === 59_750,
    'compacted child: fill reported as compacted, compact row still counts as consumption', sd15.subagents[0]);

  // (e) truncation: 20 more agents -> heaviest 16 listed, rest only in totals
  for (let n = 1; n <= 20; n++) {
    const id = `s_t15_${String(n).padStart(2, '0')}`;
    insSession15(id, 's_p15');
    insertUsage({ id: `u15_t${n}`, session_id: id, query_source: 'subagent', started_at: T15 - 30_000, first_token_at: T15 - 29_500, completed_at: T15 - 29_000, input_tokens: 1000 * n, output_tokens: 10 });
  }
  // equal tokens + equal lastAt: id breaks the tie so the list never reshuffles
  for (const id of ['s_tie_b', 's_tie_a']) {
    insSession15(id, 's_p15');
    insertUsage({ id: `u15_${id}`, session_id: id, query_source: 'subagent', started_at: T15 - 30_000, first_token_at: T15 - 29_500, completed_at: T15 - 29_000, input_tokens: 15_000, output_tokens: 15 });
  }
  const se15 = fetchSpeed('s_p15');
  const ids15 = se15.subagents.map((a) => a.sessionId);
  ok(se15.subagents.length === 16 && se15.subagentsTruncated === true && se15.subagentCount === 27 &&
     ids15[0] === 's_k15_cmp' && ids15[1] === 's_t15_20' && ids15.includes('s_tie_a') && ids15.includes('s_tie_b') &&
     ids15.indexOf('s_tie_a') < ids15.indexOf('s_tie_b') && !ids15.includes('s_k15_fast'),
    'heaviest 16 listed in stable order; the rest stay in count / tokens', ids15);
  ok(se15.subagents.every((a, i, arr) => i === 0 || arr[i - 1].tokens >= a.tokens),
    'subagents never break tokens-desc order across a 27-agent swarm', se15.subagents.map((a) => a.tokens));
  ok(se15.subagentTokens === 59_750 + 210_200 + 2 * 15_015 && se15.subagentTypes[0].count === 24 &&
     getDataPlaneStats().subagentDetailErrors === 0,
    'totals and type counts cover all 27 agents, not just the listed 16', { tokens: se15.subagentTokens, types: se15.subagentTypes });
  ok(se15.subPeakTps === 100 && se15.subCtxMaxPct === 1.9,
    'extremes are taken over the listed agents only (the 200 t/s grandchild fell past the cut)', { peak: se15.subPeakTps, ctx: se15.subCtxMaxPct });

  /* ---- 16. Straight-line quota depletion forecast ------------------------ */
  console.log('16. Straight-line quota depletion forecast:');
  resetDataPlaneForTest();
  const F_NOW = new Date('2026-12-03T12:00:00Z').getTime();
  fakeNow = F_NOW;
  const HR = 3600_000;
  ok(forecastPool(null, 'fiveHour', F_NOW) === null &&
     forecastPool({ used: 1, limit: 0, resetAt: F_NOW + HR }, 'fiveHour', F_NOW) === null &&
     forecastPool({ used: NaN, limit: 100, resetAt: F_NOW + HR }, 'fiveHour', F_NOW) === null &&
     forecastPool({ used: 1, limit: 100 }, 'fiveHour', F_NOW) === null &&
     forecastPool({ used: 1, limit: 100, resetAt: F_NOW + HR }, 'yearly', F_NOW) === null,
    'forecastPool returns null for missing limit / resetAt / unknown kind');
  const fReset = forecastPool({ used: 40, limit: 100, resetAt: F_NOW - 1 }, 'fiveHour', F_NOW);
  ok(fReset && fReset.status === 'reset' && fReset.willExhaust === false && fReset.leftMs === 0 && fReset.projectedUsedPct === 40,
    'a reset time already past reads as reset, never as an alarm', fReset);
  const fIdle = forecastPool({ used: 0, limit: 100, resetAt: F_NOW + HR }, 'fiveHour', F_NOW);
  ok(fIdle && fIdle.status === 'idle' && fIdle.projectedUsedPct === 0 && fIdle.leftMs === HR && fIdle.exhaustInMs === null,
    'an untouched window is idle', fIdle);
  // 20% burned over the first 2h of a 5h window -> 10%/h -> 50% at reset
  const fOk = forecastPool({ used: 20, limit: 100, resetAt: F_NOW + 3 * HR }, 'fiveHour', F_NOW);
  ok(fOk && fOk.status === 'ok' && fOk.projectedUsedPct === 50 && fOk.willExhaust === false && fOk.exhaustInMs === null,
    'steady pace that fits the window is ok with the projected reset-time usage', fOk);
  // 70% over 4h -> 17.5%/h -> 87.5% at reset: tight, not exhaust
  const fTight = forecastPool({ used: 70, limit: 100, resetAt: F_NOW + HR }, 'fiveHour', F_NOW);
  ok(fTight && fTight.status === 'tight' && fTight.projectedUsedPct === 87.5 && fTight.willExhaust === false,
    'pace crossing the 80% line before reset is tight', fTight);
  // 50% over 2h -> 25%/h -> empty in 2h with 3h left
  const fExh = forecastPool({ used: 50, limit: 100, resetAt: F_NOW + 3 * HR }, 'fiveHour', F_NOW);
  ok(fExh && fExh.status === 'exhaust' && fExh.willExhaust === true && fExh.exhaustInMs === 2 * HR && fExh.projectedUsedPct === 125,
    'a pace that empties the pool before reset reports when', fExh);
  // 5 minutes into the window: elapsed is floored at 15min (120%/h, not 360%/h)
  const fEarly = forecastPool({ used: 30, limit: 100, resetAt: F_NOW + (4 * HR + 55 * 60_000) }, 'fiveHour', F_NOW);
  ok(fEarly && fEarly.status === 'exhaust' && fEarly.exhaustInMs === 2_100_000 && fEarly.projectedUsedPct === 620,
    'early-window burn rate is floored so one request cannot read as infinite', fEarly);
  // weekly, exactly at its 2h floor: 4% used cannot alarm, 5% can
  const fGuard = forecastPool({ used: 4, limit: 100, resetAt: F_NOW + 166 * HR }, 'weekly', F_NOW);
  const fAlarm = forecastPool({ used: 5, limit: 100, resetAt: F_NOW + 166 * HR }, 'weekly', F_NOW);
  ok(fGuard && fGuard.status === 'tight' && fGuard.willExhaust === false && fGuard.projectedUsedPct === 336 &&
     fAlarm && fAlarm.status === 'exhaust' && fAlarm.willExhaust === true,
    'below 5% used a straight line is capped at tight; from 5% it may alarm', { fGuard, fAlarm });
  const fEmpty = forecastPool({ used: 120, limit: 100, resetAt: F_NOW + HR }, 'weekly', F_NOW);
  ok(fEmpty && fEmpty.status === 'exhaust' && fEmpty.exhaustInMs === 0 && fEmpty.willExhaust === true && fEmpty.projectedUsedPct > 120,
    'an already-empty (or over) pool is a fact, independent of the guard', fEmpty);
  // mcp pool carries its reset as refreshAt; 30% over 12h of a 24h window -> 60% at refresh
  const fMcp = forecastPool({ used: 30, limit: 100, refreshAt: F_NOW + 12 * HR }, 'mcp', F_NOW);
  ok(fMcp && fMcp.status === 'ok' && fMcp.projectedUsedPct === 60 && fMcp.exhaustInMs === null,
    'mcp pool reads refreshAt and a 24h window', fMcp);
  const quotaIn = {
    fiveHour: { used: 20, limit: 100, resetAt: F_NOW + 3 * HR },
    weekly: { used: 10, limit: 100, resetAt: F_NOW + 24 * HR },
    mcp: { used: 1, limit: 10, refreshAt: F_NOW + HR },
    limitType: 'CREDIT_LIMIT',
    errors: { mcp: 'x' },
  };
  const quotaOut = withQuotaForecast(quotaIn, F_NOW);
  ok(quotaOut !== quotaIn && !('forecast' in quotaIn.fiveHour) && !('forecast' in quotaIn.mcp) &&
     quotaOut.fiveHour.forecast.status === 'ok' && quotaOut.fiveHour.forecast.projectedUsedPct === 50 &&
     quotaOut.weekly.forecast.status === 'ok' && quotaOut.mcp.forecast &&
     quotaOut.limitType === 'CREDIT_LIMIT' && quotaOut.errors.mcp === 'x' && quotaOut.fiveHour.used === 20,
    'withQuotaForecast decorates every pool without touching the cached poll result', quotaOut);
  ok(withQuotaForecast(null, F_NOW) === null && withQuotaForecast(undefined, F_NOW) === null &&
     withQuotaForecast({ errors: { monitor: 'HTTP 401' } }, F_NOW).errors.monitor === 'HTTP 401',
    'withQuotaForecast passes through null / error-only snapshots');
  const fDefaultNow = forecastPool({ used: 20, limit: 100, resetAt: F_NOW + 3 * HR }, 'fiveHour');
  ok(fDefaultNow && fDefaultNow.status === 'ok' && fDefaultNow.projectedUsedPct === 50,
    'forecastPool without an explicit clock uses the data-plane now()', fDefaultNow);

  /* ---- 17. Today's usage: main / subagent split -------------------------- */
  console.log("17. Today's usage main / subagent split:");
  resetDataPlaneForTest();
  fakeNow = new Date(2026, 11, 3, 12, 0, 0).getTime(); // local noon: rows below are all "today"
  const T17 = fakeNow;
  insertUsage({ id: 'u17_main', session_id: 's_u17', started_at: T17 - 60_000, completed_at: T17 - 59_000, input_tokens: 1000, output_tokens: 100 });
  insertUsage({ id: 'u17_sub', session_id: 's_u17_kid', query_source: 'subagent', started_at: T17 - 50_000, completed_at: T17 - 49_000, input_tokens: 5000, output_tokens: 500 });
  insertUsage({ id: 'u17_suberr', session_id: 's_u17_kid', query_source: 'subagent', status: 'error', started_at: T17 - 40_000, completed_at: T17 - 39_500, input_tokens: 7000, output_tokens: 700 });
  insertUsage({ id: 'u17_title', session_id: 's_u17', query_source: 'session_title', started_at: T17 - 30_000, completed_at: T17 - 29_500, input_tokens: 235, output_tokens: 12 });
  const u17 = fetchUsage();
  ok(u17.requests === 3 && u17.tokensIn === 6235 && u17.tokensOut === 612 &&
     u17.subagentRequests === 1 && u17.subagentTokensIn === 5000 && u17.subagentTokensOut === 500,
    "today's totals gain a subagent split over the same scan (error rows excluded)", u17);
  ok(u17.models.length === 1 && u17.models[0].subagentOutput === 500 && u17.models[0].count === 3,
    'per-model breakdown carries subagentOutput', u17.models);

  /* ---- 18. Provider classification, v2 config context limit & totals ---- */
  console.log('18. Provider classification, v2 config context limit & session totals:');
  resetDataPlaneForTest();
  ok(classifyProvider('account:bigmodel-individual-coding-plan') === 'plan' &&
     classifyProvider('account:bigmodel-offpeak-idle-plan') === 'plan' &&
     classifyProvider('offpeak-idle-plan') === 'plan' &&
     classifyProvider('builtin:zai-start-plan') === 'plan',
    'official coding/start/offpeak plans classify as plan (bare offpeak canonical id too)');
  ok(classifyProvider('builtin:bigmodel') === 'apikey' && classifyProvider('builtin:zai') === 'apikey',
    'direct official API key providers classify as apikey');
  ok(classifyProvider('magpie') === 'third' &&
     classifyProvider('aaaa0000-0000-4000-8000-000000000001') === 'third' &&
     classifyProvider('opencode-go-chat') === 'third',
    'custom / third-party providers classify as third');
  ok(classifyProvider(null) === null && classifyProvider('') === null,
    'missing provider_id stays null for backward compatibility');

  const uuidProv = 'aaaa0000-0000-4000-8000-000000000001';
  writeFileSync(cfgPath, JSON.stringify({
    provider: {
      'builtin:bigmodel-coding-plan': {
        name: 'BigModel - Coding Plan',
        kind: 'anthropic',
        options: { apiKey: 'SECRET-PLAN-KEY', baseURL: 'https://open.bigmodel.cn/api/anthropic' },
        models: { 'GLM-5.3-Flash': { limit: { context: 1_000_000 } } },
      },
      magpie: {
        name: 'magpie',
        kind: 'anthropic',
        options: { apiKey: 'SECRET-MAGPIE-KEY', baseURL: 'https://magpie.invalid' },
        models: { 'workbuddy/glm-5.3-flash': { limit: { context: 1_000_000 } } },
      },
      [uuidProv]: {
        name: 'minimax',
        kind: 'openai-compatible',
        options: { apiKey: 'SECRET-MINIMAX-KEY', baseURL: 'https://minimax.invalid' },
        models: { 'minimax-m2.7': { limit: { context: 200_000 } } },
      },
    },
  }));
  // bump mtime so catalog cache reloads cleanly
  const bump = new Date(Date.now() + 5000);
  utimesSync(cfgPath, bump, bump);
  const mmInfo = resolveProviderInfo(uuidProv, 'minimax-m2.7');
  ok(mmInfo.providerKind === 'third' && mmInfo.providerName === 'minimax' &&
     mmInfo.protocol === 'openai-compatible' && mmInfo.modelContext === 200_000 &&
     !JSON.stringify(mmInfo).includes('SECRET') && !JSON.stringify(mmInfo).includes('minimax.invalid'),
    'resolveProviderInfo maps UUID->name, protocol, 200K context without leaking secrets/URLs', mmInfo);
  const unmappedUuid = resolveProviderInfo('11111111-2222-3333-4444-555555555555', 'foo');
  ok(unmappedUuid.providerKind === 'third' && unmappedUuid.providerName === 'custom',
    'unknown UUID provider falls back cleanly to custom label', unmappedUuid);

  const T18 = fakeNow + 50_000;
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)').run('s_mm200', null, '/tmp/ws', T18);
  insertUsage({ id: 'u18_1', session_id: 's_mm200', provider_id: uuidProv, model_id: 'minimax-m2.7', started_at: T18 - 20_000, completed_at: T18 - 18_000, input_tokens: 40_000, output_tokens: 2000, cache_read_input_tokens: 30_000 });
  insertUsage({ id: 'u18_2', session_id: 's_mm200', provider_id: uuidProv, model_id: 'minimax-m2.7', started_at: T18 - 10_000, completed_at: T18 - 8000, input_tokens: 60_000, output_tokens: 4000, cache_read_input_tokens: 45_000 });
  const ctx18 = fetchContext('s_mm200');
  ok(ctx18.providerId === uuidProv && ctx18.providerKind === 'third' && ctx18.providerName === 'minimax' &&
     ctx18.protocol === 'openai-compatible' && ctx18.capacity === 200_000 && ctx18.capacitySource === 'config' &&
     ctx18.tokens === 64_000,
    'fetchContext(sid) attaches provider metadata and calibrates 200K capacity from v2 config', ctx18);
  ok(ctx18.sessionUsage && ctx18.sessionUsage.turns === 2 &&
     ctx18.sessionUsage.tokensIn === 100_000 && ctx18.sessionUsage.tokensOut === 6000 &&
     ctx18.sessionUsage.cacheRead === 75_000,
    'fetchContext(sid) aggregates per-session main_turn totals for provider details tab', ctx18.sessionUsage);
  setCapacityOverride({ 'minimax-m2.7': 128_000 });
  const ctx18Ov = fetchContext('s_mm200');
  ok(ctx18Ov.capacity === 128_000 && ctx18Ov.capacitySource === 'override',
    'explicit contextCapacity override takes precedence over v2 config limit', ctx18Ov);

  /* providerCatalogSnapshot (v0.21 draft card): credential-free projection
   * riding every setData push — name/protocol + pre-resolved per-model
   * capacity with the same override > config precedence as fetchContext. */
  const catSnap = providerCatalogSnapshot();
  ok(catSnap && catSnap[uuidProv] && catSnap[uuidProv].name === 'minimax' &&
     catSnap[uuidProv].protocol === 'openai-compatible' &&
     catSnap[uuidProv].models['minimax-m2.7'].capacity === 128_000 &&
     catSnap[uuidProv].models['minimax-m2.7'].source === 'override' &&
     catSnap['builtin:bigmodel-coding-plan'].models['GLM-5.3-Flash'].capacity === 1_000_000 &&
     catSnap['builtin:bigmodel-coding-plan'].models['GLM-5.3-Flash'].source === 'config',
    'providerCatalogSnapshot projects name/protocol/model capacity with override precedence', catSnap);
  ok(!JSON.stringify(catSnap).includes('SECRET') && !JSON.stringify(catSnap).includes('.invalid') &&
     !JSON.stringify(catSnap).includes('apiKey') && !JSON.stringify(catSnap).includes('baseURL'),
    'providerCatalogSnapshot never carries credentials or baseURL');
  setCapacityOverride(null);
  const catSnapNoOv = providerCatalogSnapshot();
  ok(catSnapNoOv[uuidProv].models['minimax-m2.7'].capacity === 200_000 &&
     catSnapNoOv[uuidProv].models['minimax-m2.7'].source === 'config',
    'catalog snapshot falls back to config limit once the override is cleared', catSnapNoOv[uuidProv]);
  const savedCfgEnv = process.env.ZPRISM_V2_CONFIG;
  process.env.ZPRISM_V2_CONFIG = join(workDir, 'missing-config.json');
  ok(providerCatalogSnapshot() === null,
    'missing v2 config → null catalog (daemon omits providerCatalog from the payload)');
  process.env.ZPRISM_V2_CONFIG = savedCfgEnv;

  /* ---- 18b. Plan-kind axis: the tier is read off the provider id ---------
   * Host provider schema is {family, planKind} with planKind ∈ start-plan |
   * individual-coding-plan | team-coding-plan (+ the canonical bare
   * offpeak-idle-plan). A start-plan route must read its own catalog entry
   * and carry its own label — never the paid Coding Plan's. */
  console.log('18b. Plan-kind axis: tier, catalog entry and label follow the provider id:');
  const pk = typeof data.planKindOf === 'function' ? data.planKindOf : null;
  ok(Boolean(pk), 'planKindOf is exported');
  ok(Boolean(pk) && pk('account:bigmodel-start-plan') === 'start-plan' &&
     Boolean(pk) && pk('builtin:zai-start-plan') === 'start-plan' &&
     Boolean(pk) && pk('account:bigmodel-individual-coding-plan') === 'individual-coding-plan' &&
     Boolean(pk) && pk('account:bigmodel-team-coding-plan') === 'team-coding-plan' &&
     Boolean(pk) && pk('account:zai-offpeak-idle-plan') === 'offpeak-idle-plan' &&
     Boolean(pk) && pk('offpeak-idle-plan') === 'offpeak-idle-plan',
    'planKindOf reads the tier off every official plan provider id');
  ok(Boolean(pk) && pk('builtin:bigmodel') === null && Boolean(pk) && pk('magpie') === null &&
     Boolean(pk) && pk('account:bigmodel-individual-coding-planx') === null &&
     Boolean(pk) && pk(null) === null && Boolean(pk) && pk('') === null,
    'planKindOf stays null for API-key, third-party, look-alike and empty ids');
  writeFileSync(cfgPath, JSON.stringify({
    provider: {
      'builtin:bigmodel-coding-plan': {
        name: 'BigModel - Coding Plan', kind: 'anthropic', options: { apiKey: 'K-CP' },
        models: { 'GLM-5.3-Flash': { limit: { context: 1_000_000 } } },
      },
      // the host labels this entry "BigModel- Coding Plan" too: the tier can
      // only come from the provider id, never from entry.name
      'builtin:bigmodel-start-plan': {
        name: 'BigModel- Coding Plan', kind: 'anthropic', options: { apiKey: 'K-SP' },
        models: { 'GLM-5.3-Flash': { limit: { context: 200_000 } } },
      },
    },
  }));
  const bump18b = new Date(Date.now() + 6000);
  utimesSync(cfgPath, bump18b, bump18b);
  const spInfo = resolveProviderInfo('account:bigmodel-start-plan', 'GLM-5.3-Flash');
  ok(spInfo.providerKind === 'plan' && spInfo.planKind === 'start-plan' &&
     spInfo.providerName === 'Start Plan' && spInfo.modelContext === 200_000,
    'start-plan route keeps providerKind plan, reports its own tier/label and reads its own catalog entry', spInfo);
  const cpInfo = resolveProviderInfo('account:bigmodel-individual-coding-plan', 'GLM-5.3-Flash');
  ok(cpInfo.providerKind === 'plan' && cpInfo.planKind === 'individual-coding-plan' &&
     cpInfo.providerName === 'Coding Plan' && cpInfo.modelContext === 1_000_000,
    'paid personal plan route is unchanged: Coding Plan label and coding-plan catalog entry', cpInfo);
  const opInfo = resolveProviderInfo('offpeak-idle-plan', 'GLM-5.3-Flash');
  ok(opInfo.providerKind === 'plan' && opInfo.planKind === 'offpeak-idle-plan' && opInfo.modelContext === 0,
    'bare canonical offpeak id still resolves no catalog entry (family unknown) — unchanged', opInfo);
  ok(!JSON.stringify(spInfo).includes('K-CP') && !JSON.stringify(spInfo).includes('K-SP'),
    'plan-kind resolution never leaks provider keys');

  /* ---- fetchCompactions (v0.21): part-row pairing + threshold + duration --
   * Fixture mirrors the probe-verified live shape: each attempt writes TWO
   * part rows sharing boundaryId — an attempt-start row ({time:{start,end},
   * top-level preCompactTokenCount/truePostCompactTokenCount}) and an
   * attempt-end row ({compactBoundary:{…autoCompactThreshold…}}). Duration
   * joins model_usage's query_source='compact' row by start-time ±10s. */
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)')
    .run('s_cmp1', null, '/tmp/ws', 1000);
  const T19 = 1_800_000_000_000;
  const cmpStartRow = (bid, at, pre, post) => JSON.stringify({
    type: 'compaction', trigger: 'auto', phase: 'mid_turn', compactReason: 'context_limit',
    boundaryId: bid, timelineStatus: 'completed',
    time: { start: at, end: at + 12_000 },
    preCompactTokenCount: pre, truePostCompactTokenCount: post,
  });
  const cmpEndRow = (bid, pre, post, thr, msgs) => JSON.stringify({
    type: 'compaction', trigger: 'auto', phase: 'mid_turn',
    compactBoundary: { boundaryId: bid, trigger: 'auto', compactReason: 'context_limit',
      preCompactTokenCount: pre, truePostCompactTokenCount: post,
      autoCompactThreshold: thr, summarizedMessageCount: msgs, summarySource: 'model' },
  });
  const insPart = writer.prepare('INSERT INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?)');
  // attempt 1: full pair + duration-bearing compact usage row
  insPart.run('p19_a1s', null, 's_cmp1', T19 - 100_000, T19 - 88_000, cmpStartRow('cb19_1', T19 - 100_000, 200_000, 30_000));
  insPart.run('p19_a1e', null, 's_cmp1', T19 - 88_100, T19 - 88_000, cmpEndRow('cb19_1', 200_000, 30_000, 462_480, 120));
  insertUsage({ id: 'u19_c1', session_id: 's_cmp1', query_source: 'compact', started_at: T19 - 100_000, completed_at: T19 - 88_000, duration_ms: 12_345, input_tokens: 200_000, output_tokens: 6000 });
  // attempt 2: only the end row survives (start purged) — event stays, time null
  insPart.run('p19_a2e', null, 's_cmp1', T19 - 40_000, T19 - 40_000, cmpEndRow('cb19_2', 220_000, 28_000, 462_480, 95));
  // unrelated part row must not leak in
  insPart.run('p19_x', null, 's_cmp1', T19 - 30_000, T19 - 30_000, JSON.stringify({ type: 'text', text: 'hi' }));
  const cmp1 = fetchCompactions('s_cmp1');
  ok(cmp1 && cmp1.sessionId === 's_cmp1' && cmp1.events.length === 2 && cmp1.threshold === 462_480,
    'fetchCompactions pairs boundary rows, exposes threshold, ignores non-compaction parts', cmp1);
  ok(cmp1.events[1].at === T19 - 100_000 && cmp1.events[1].durationMs === 12_345 &&
     cmp1.events[1].preTokens === 200_000 && cmp1.events[1].postTokens === 30_000 &&
     cmp1.events[1].summarizedMessages === 120 && cmp1.events[1].summarySource === 'model' &&
     cmp1.events[1].trigger === 'auto' && cmp1.events[1].reason === 'context_limit' && !cmp1.events[1].running,
    'paired attempt event carries time from the start row + duration from the compact usage row', cmp1.events[1]);
  ok(cmp1.events[0].at == null && cmp1.events[0].durationMs == null &&
     cmp1.events[0].preTokens === 220_000 && cmp1.events[0].postTokens === 28_000 &&
     cmp1.events[0].summarizedMessages === 95,
    'orphan end row (start purged) still renders with null time/duration', cmp1.events[0]);
  // running event: timelineStatus=running on a start row only
  insPart.run('p19_a3s', null, 's_cmp1', T19 - 5_000, T19 - 5_000,
    JSON.stringify({ type: 'compaction', trigger: 'manual', phase: 'standalone_turn', boundaryId: 'cb19_3', timelineStatus: 'running', time: { start: T19 - 5_000, end: null } }));
  closeUsageDb(); // the 5s TTL cache keys on the fake clock: force a fresh read
  resetDataPlaneForTest();
  const cmp2 = fetchCompactions('s_cmp1');
  ok(cmp2.events.length === 3 && cmp2.events[0].running === true && cmp2.events[0].trigger === 'manual' && cmp2.events[0].at === T19 - 5_000,
    'running compaction (timelineStatus=running) surfaces as the newest event', cmp2.events[0]);
  // cache behavior: repeat call within TTL returns the same object
  ok(fetchCompactions('s_cmp1') === cmp2, 'fetchCompactions memoizes within the 5s TTL window');
  // empty session → empty result, not null
  const cmpEmpty = fetchCompactions('s_none19');
  ok(cmpEmpty && cmpEmpty.events.length === 0 && cmpEmpty.threshold == null,
    'session without compaction rows yields an empty event list, not null', cmpEmpty);

  /* ---- fetchContextBreakdown + context-audit (P1): injections & tool waste -- */
  const rolloutDir = join(workDir, 'rollout');
  mkdirSync(rolloutDir, { recursive: true });
  process.env.ZPRISM_ROLLOUT_DIR = rolloutDir;
  writer.exec(`
    CREATE TABLE IF NOT EXISTS tool_usage (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      tool_name TEXT NOT NULL
    );
  `);
  const SID_LEG = 'sess_legacy-0000-0000-0000-000000000001';
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)')
    .run(SID_LEG, null, '/tmp/ws', T19);
  insPart.run('p_leg1', null, SID_LEG, T19 - 5000, T19 - 5000, JSON.stringify({ type: 'text', text: 'hello world' }));
  insPart.run('p_leg2', null, SID_LEG, T19 - 4000, T19 - 4000, JSON.stringify({ type: 'tool', tool: 'Bash', state: { input: 'ls', output: 'ok' } }));
  insPart.run('p_leg3', null, SID_LEG, T19 - 3000, T19 - 3000, JSON.stringify({ type: 'tool', tool: 'mcp__cg__exp', state: { input: 'q', output: 'res' } }));
  const brkLeg = fetchContextBreakdown(SID_LEG);
  ok(brkLeg && brkLeg.messages === 11 && brkLeg.injections === 0 && brkLeg.systemTools === 4 && brkLeg.mcpTools === 4 &&
     brkLeg.toolAudit && !brkLeg.toolAudit.available && brkLeg.injectionSummary.totalCount === 0,
    'fetchContextBreakdown preserves classic 3-bucket totals when no synthetic parts or rollout exist', brkLeg);

  const SID_P1 = 'sess_p1audit-1111-2222-3333-444444444444';
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)')
    .run(SID_P1, null, '/tmp/ws', T19);
  insPart.run('p_p1_m1', null, SID_P1, T19 - 9000, T19 - 9000, JSON.stringify({ type: 'text', text: 'Check why popover resizes' }));
  insPart.run('p_p1_s1', null, SID_P1, T19 - 8000, T19 - 8000, JSON.stringify({ type: 'text', synthetic: true, text: 'The following skills are available:\n- animate\n- tdd' }));
  insPart.run('p_p1_s2', null, SID_P1, T19 - 7000, T19 - 7000, JSON.stringify({ type: 'text', synthetic: true, text: "The TodoWrite tool hasn't been used recently. Track tasks." }));
  insPart.run('p_p1_s3', null, SID_P1, T19 - 6000, T19 - 6000, JSON.stringify({ type: 'text', synthetic: true, text: "The TodoWrite tool hasn't been used recently. Track tasks again." }));
  insPart.run('p_p1_t1', null, SID_P1, T19 - 5000, T19 - 5000, JSON.stringify({ type: 'tool', tool: 'Read', state: { input: { file_path: 'a.js' }, output: 'code...' } }));
  writer.prepare('INSERT INTO tool_usage (id, session_id, tool_name) VALUES (?, ?, ?)').run('tu_1', SID_P1, 'Read');
  writer.prepare('INSERT INTO tool_usage (id, session_id, tool_name) VALUES (?, ?, ?)').run('tu_2', SID_P1, 'Read');
  writer.prepare('INSERT INTO tool_usage (id, session_id, tool_name) VALUES (?, ?, ?)').run('tu_3', SID_P1, 'Bash');

  // First test rollout_purged fallback (no file yet)
  resetDataPlaneForTest();
  const brkPurged = fetchContextBreakdown(SID_P1);
  ok(brkPurged && brkPurged.injections > 0 && brkPurged.messages === 25 &&
     brkPurged.injectionSummary.totalCount === 3 && brkPurged.injectionSummary.groupCount === 2,
    'synthetic:true parts separate from messages and group repeated reminders', brkPurged?.injectionSummary);
  ok(brkPurged.toolAudit.available === false && brkPurged.toolAudit.reason === 'rollout_purged' &&
     brkPurged.toolAudit.usedOnly.length === 2 && brkPurged.toolAudit.usedOnly[0].name === 'Read' && brkPurged.toolAudit.usedOnly[0].calls === 2,
    'missing rollout yields honest rollout_purged fallback with db tool_usage counts', brkPurged?.toolAudit);

  // Write a real-shaped rollout file (including a title row after main_turn to verify main_turn selection)
  const rolloutFile = join(rolloutDir, `model-io-${SID_P1}.jsonl`);
  const lineMain = JSON.stringify({
    querySource: 'main_turn',
    request: {
      messagesKind: 'tail',
      messageCount: 40,
      messages: new Array(10).fill({ role: 'user', content: 'hi' }),
      body: {
        system: ['System core instructions for coding agent.'],
        tools: [
          { name: 'Read', description: 'Read file', input_schema: { type: 'object' } },
          { name: 'Bash', description: 'Run shell', input_schema: { type: 'object' } },
          { name: 'mcp__ctx__query', description: 'Heavy unused MCP tool description '.repeat(20), input_schema: { type: 'object' } },
        ],
      },
    },
  });
  const lineTitle = JSON.stringify({
    querySource: 'session_title',
    request: { messagesKind: 'full', messages: [{ role: 'user', content: 'title' }], body: {} },
  });
  writeFileSync(rolloutFile, `${lineMain}\n${lineTitle}\n`, 'utf8');
  resetDataPlaneForTest();
  const brkFull = fetchContextBreakdown(SID_P1);
  ok(brkFull && brkFull.retention === 'tail' && brkFull.recordedMessages === 10 && brkFull.messageCount === 40,
    'rollout tail line parses messagesKind/recordedMessages/messageCount ignoring trailing session_title', brkFull);
  ok(brkFull.sysPromptChars > 0 && brkFull.toolSchemaChars > 0 && brkFull.estTokens.sysSchemas > 0,
    'rollout system + tool schema chars & estTokens populate', brkFull.estTokens);
  ok(brkFull.toolAudit.available === true && brkFull.toolAudit.totalTools === 3 && brkFull.toolAudit.unusedCount === 1 &&
     brkFull.toolAudit.items[0].name === 'mcp__ctx__query' && brkFull.toolAudit.items[0].calls === 0 && brkFull.toolAudit.items[0].mcp === true &&
     brkFull.toolAudit.unusedEstTokens > 0,
    'toolAudit joins rollout tools[] with tool_usage and sorts unused first', brkFull.toolAudit);

  // Verify rollout mtime/size update invalidates cached breakdown even within 5s TTL
  const futureTime = new Date(Date.now() + 2000);
  const lineMain2 = JSON.stringify({
    querySource: 'main_turn',
    request: {
      messagesKind: 'full',
      messageCount: 12,
      messages: new Array(12).fill({ role: 'user', content: 'hi' }),
      body: {
        system: ['System core'],
        tools: [{ name: 'Read', description: 'Read', input_schema: {} }],
      },
    },
  });
  writeFileSync(rolloutFile, `${lineMain2}\n`, 'utf8');
  utimesSync(rolloutFile, futureTime, futureTime);
  const brkUpdated = fetchContextBreakdown(SID_P1);
  ok(brkUpdated && brkUpdated.retention === 'full' && brkUpdated.toolAudit.unusedCount === 0 && brkUpdated.toolAudit.totalTools === 1,
    'rollout file mtime+size change busts _cbCache immediately within 5s TTL', brkUpdated?.toolAudit);
  delete process.env.ZPRISM_ROLLOUT_DIR;

  /* ---- DB error tracking (Step 3: stop silent drops, self-heal on recovery) */
  const badDbPath = join(workDir, 'bad-schema.sqlite');
  new DatabaseSync(badDbPath).close();
  process.env.ZPRISM_USAGE_DB = badDbPath;
  resetDataPlaneForTest();
  const uBad = fetchUsage();
  const errUsage = typeof getLastDbError === 'function' ? getLastDbError() : null;
  ok(
    uBad === null && errUsage && errUsage.op === 'usage' &&
    typeof errUsage.message === 'string' && errUsage.message.length > 0 &&
    !errUsage.message.includes(badDbPath),
    'fetchUsage failure records sanitized dbError without throwing or leaking full DB path',
    { uBad, errUsage },
  );
  ok(
    getDataPlaneStats().dbError && getDataPlaneStats().dbError.op === 'usage',
    'getDataPlaneStats exposes current dbError while unhealthy',
    getDataPlaneStats().dbError,
  );
  process.env.ZPRISM_USAGE_DB = dbPath;
  closeUsageDb();
  const uHealed = fetchUsage();
  const errAfterHeal = typeof getLastDbError === 'function' ? getLastDbError() : 'missing-fn';
  ok(uHealed && uHealed.requests >= 0 && errAfterHeal === null,
    'successful DB query clears last dbError automatically', { errAfterHeal });

  /* ---- 19. Quota observation credibility (P0 falsifiable baseline) --------
   * Contract per docs/absorption-plan-github-zcode-landscape.md §3.1–§3.2 and
   * matrix rows Q-A / Q-B / Q-C / Q-E: fetchQuota() reports one record per
   * source (`obs.sources`) with attemptResult / errorClass / acquiredAt and a
   * per-pool validity flag, never fabricates a number it did not receive,
   * pins ONE credential context per round, and labels a cached re-serve.
   * Red-checked against the pre-Q1 tree: the `obs` block is absent, an empty
   * monitor body fulfils, and `currentValue || 0` turns "unknown" into zero. */
  console.log('19. quota observation credibility (attempt vs success, unknown vs zero):');
  resetDataPlaneForTest();
  fakeNow = BASE_NOW;
  writeCreds('key-cred', 'jwt-cred', 40);
  let monitor19Auth = null;
  let mcp19Auth = null;
  let mcp19Bigmodel = null;
  let rot19Done = false;
  const mcp19Body = () => ({
    ok: true,
    status: 200,
    json: async () => ({ data: { total_usage: { used: 3, limit: 50 }, next_refresh_at: Math.floor(BASE_NOW / 1000) + 3600 } }),
  });
  setFetchImpl(async (url, init) => {
    const u = String(url);
    const h = (init && init.headers) || {};
    if (u.includes('/coding-plan/reset/status')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ code: 0, msg: 'success', data: { available_five_hour_resets: [{ expire_at: fakeNow + 3600_000 }], available_week_resets: [] } }),
      };
    }
    if (u.includes('open.bigmodel.cn')) {
      monitor19Auth = String(h.Authorization || '');
      // Account rotation lands BETWEEN the two sources: a round that re-reads
      // credentials per source would splice two accounts into one snapshot.
      if (!rot19Done) { rot19Done = true; writeCreds('key-rot', 'jwt-rot', 70); }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            limits: [
              { unit: 3, number: 5, usage: 500, nextResetTime: BASE_NOW + 3600_000 }, // currentValue missing
              { unit: 6, currentValue: 0, usage: 400, nextResetTime: BASE_NOW + 7 * 3600_000 }, // genuine zero
            ],
          },
        }),
      };
    }
    mcp19Auth = String(h.Authorization || '');
    mcp19Bigmodel = String(h['X-Bigmodel-Authorization'] || '');
    return mcp19Body();
  });

  const q19Cred = await fetchQuota();
  ok(monitor19Auth === 'key-cred' && mcp19Bigmodel === 'Bearer key-cred',
    'one quota round pins a single credential context (no spliced accounts)',
    { monitor19Auth, mcp19Bigmodel });
  ok(q19Cred.obs?.ownerStable === false && q19Cred.obs?.ownerChangedDuringRound === true,
    'a mid-round rotation is recorded instead of silently merged', q19Cred.obs);
  ok(q19Cred.fiveHour === undefined && q19Cred.obs?.sources?.monitor?.pools?.fiveHour === false,
    'a pool missing currentValue is NOT published as a number', { fiveHour: q19Cred.fiveHour, obs: q19Cred.obs });
  ok(q19Cred.weekly && q19Cred.weekly.used === 0 && q19Cred.obs?.sources?.monitor?.pools?.weekly === true,
    'a genuine currentValue 0 stays a valid zero observation', { weekly: q19Cred.weekly });
  ok(q19Cred.mcp && q19Cred.obs?.sources?.mcp?.pools?.mcp === true && q19Cred.obs.sources.mcp.acquiredAt === BASE_NOW,
    'a valid observation stamps acquiredAt from the clock, not the push', { mcp: q19Cred.mcp, obs: q19Cred.obs });
  ok(withQuotaForecast(q19Cred, BASE_NOW).fiveHour === undefined,
    'an unknown pool gets no forecast at all', withQuotaForecast(q19Cred, BASE_NOW));

  // Q-A: HTTP 200 with nothing usable must read as a FAILED attempt, not empty success
  resetDataPlaneForTest();
  fakeNow = BASE_NOW + 1000;
  writeCreds('key-cred2', 'jwt-cred2', 42);
  setFetchImpl(async (url) => (String(url).includes('open.bigmodel.cn')
    ? { ok: true, status: 200, json: async () => ({ data: { limits: [] } }) }
    : mcp19Body()));
  const q19Empty = await fetchQuota();
  ok(q19Empty.obs?.sources?.monitor?.attemptResult === 'failed' && q19Empty.obs.sources.monitor.errorClass === 'empty',
    'monitor 200 + no usable limit is a failed observation (never a silent success)', q19Empty.obs);
  ok(q19Empty.obs?.sources?.mcp?.attemptResult === 'ok',
    'the sibling source still records its own success', q19Empty.obs);
  ok(!('fiveHour' in q19Empty) && !('weekly' in q19Empty),
    'an empty monitor round publishes no pool objects', Object.keys(q19Empty));

  // Q-B: hard failure gets a controlled class, not only a message string
  resetDataPlaneForTest();
  fakeNow = BASE_NOW + 2000;
  writeCreds('key-cred3', 'jwt-cred3', 44);
  setFetchImpl(async (url) => (String(url).includes('open.bigmodel.cn')
    ? { ok: true, status: 200, json: async () => ({ data: { limits: [{ unit: 3, number: 5, currentValue: 1, usage: 9, nextResetTime: BASE_NOW + 3600_000 }] } }) }
    : { ok: false, status: 503 }));
  const q19Part = await fetchQuota();
  ok(q19Part.obs?.sources?.mcp?.attemptResult === 'failed' && q19Part.obs.sources.mcp.errorClass === 'network',
    'a 5xx source failure is reported as a controlled errorClass', q19Part.obs);
  ok(q19Part.obs?.sources?.monitor?.attemptResult === 'ok' && q19Part.obs.sources.monitor.acquiredAt === BASE_NOW + 2000,
    'partial failure never demotes the source that did answer', q19Part.obs);

  // Q-C: a cached reset re-serve is labelled so it cannot count as a new success
  resetDataPlaneForTest();
  fakeNow = BASE_NOW + 3000;
  writeCreds('key-cred4', 'jwt-cred4', 46);
  let reset19Calls = 0;
  setFetchImpl(async (url) => {
    const u = String(url);
    if (u.includes('/coding-plan/reset/status')) {
      reset19Calls++;
      return { ok: true, status: 200, json: async () => ({ code: 0, msg: 'success', data: { available_five_hour_resets: [{ expire_at: fakeNow + 3600_000 }], available_week_resets: [] } }) };
    }
    if (u.includes('open.bigmodel.cn')) {
      return { ok: true, status: 200, json: async () => ({ data: { limits: [{ unit: 3, number: 5, currentValue: 2, usage: 8, nextResetTime: BASE_NOW + 3600_000 }] } }) };
    }
    return mcp19Body();
  });
  const rs19Fresh = await fetchResetStatus();
  const rs19Cached = await fetchResetStatus();
  ok(reset19Calls === 1 && rs19Fresh?.fromCache === false && rs19Cached?.fromCache === true,
    'fetchResetStatus distinguishes a fresh read from a cached re-serve', { reset19Calls, rs19Fresh, rs19Cached });
  ok(rs19Cached?.acquiredAt === rs19Fresh?.acquiredAt,
    'a cached reset re-serve never advances the success timestamp', { fresh: rs19Fresh?.acquiredAt, cached: rs19Cached?.acquiredAt });

  /* 20. Q2 — round folding, credibility derivation, refresh disposition
   * (absorption-plan §3.2/§3.3/§3.4): a failed source keeps its last good
   * numbers with the time they were really acquired; stale and invalid are
   * different dimensions; and no credential material rides the folded payload. */
  console.log('\n--- 20. quota round folding, credibility and disposition ---');
  resetDataPlaneForTest();
  fakeNow = BASE_NOW;
  writeCreds('key-fold', 'jwt-fold', 60);
  const foldMon = (used5, usedW) => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: {
        limits: [
          { unit: 3, number: 5, currentValue: used5, usage: 100, nextResetTime: BASE_NOW + 3600_000 },
          { unit: 6, currentValue: usedW, usage: 500, nextResetTime: BASE_NOW + 5 * 3600_000 },
        ],
      },
    }),
  });
  const foldMcp = {
    ok: true,
    status: 200,
    json: async () => ({ data: { total_usage: { used: 10, limit: 100 }, next_refresh_at: Math.floor((BASE_NOW + 7200_000) / 1000) } }),
  };
  setFetchImpl(async (url) => (String(url).includes('open.bigmodel.cn') ? foldMon(10, 20) : foldMcp));
  const foldA = foldQuotaRound(null, await fetchQuota(), { refreshId: 'qA' });
  ok(foldA.fiveHour?.acquiredAt === BASE_NOW && foldA.weekly?.acquiredAt === BASE_NOW && foldA.mcp?.acquiredAt === BASE_NOW,
    'a fully good round stamps every observed pool', { fiveHour: foldA.fiveHour, mcp: foldA.mcp });
  ok(classifyQuotaRound(foldA).disposition === 'completed' && foldA.obs.refreshId === 'qA',
    'the round carries its own correlation id', classifyQuotaRound(foldA));

  // one source down, the other fine: retain the loser, refresh the winner
  resetDataPlaneForTest();
  fakeNow = BASE_NOW + 60_000;
  writeCreds('key-fold', 'jwt-fold', 60);
  setFetchImpl(async (url) => (String(url).includes('open.bigmodel.cn') ? { ok: false, status: 500 } : foldMcp));
  const foldB = foldQuotaRound(foldA, await fetchQuota(), { refreshId: 'qB' });
  ok(foldB.fiveHour?.used === 10 && foldB.fiveHour?.acquiredAt === BASE_NOW,
    'a failed source keeps last good numbers with the OLD acquisition time', foldB.fiveHour);
  ok(foldB.mcp?.acquiredAt === BASE_NOW + 60_000,
    'the source that answered still refreshes its own pool', foldB.mcp);
  const clsB = classifyQuotaRound(foldB);
  ok(clsB.disposition === 'partial' && clsB.sources.monitor.errorClass === 'network' && clsB.sources.mcp.attemptResult === 'ok',
    'a partial round is reported as partial, never as success', clsB);
  ok(foldB.obs?.refreshId === 'qB' && foldB.fiveHour?.freshness === undefined,
    'the fold stamps identity only; freshness stays a push-time derivation', { refreshId: foldB.obs.refreshId });

  // re-serve without a new observation advances nothing, even across 11 minutes
  const viewEdge = withQuotaForecast(foldB, BASE_NOW + 11 * 60_000, 600_000);
  ok(viewEdge.fiveHour?.freshness === 'stale' && viewEdge.fiveHour?.forecast === null,
    'a pool retained across a failed round ages from the round that really got it', {
      acquiredAt: foldB.fiveHour?.acquiredAt, freshness: viewEdge.fiveHour?.freshness,
    });
  ok(viewEdge.mcp?.freshness === 'fresh',
    'the stale boundary is inclusive: exactly 2x the period is still fresh', {
      acquiredAt: foldB.mcp?.acquiredAt, at: BASE_NOW + 11 * 60_000,
    });
  const viewB = withQuotaForecast(foldB, BASE_NOW + 11 * 60_000 + 1, 600_000);
  ok(viewB.mcp?.freshness === 'stale' && viewB.mcp?.forecast === null,
    'one millisecond past the boundary the sibling pool ages on its own acquisition time', {
      acquiredAt: foldB.mcp?.acquiredAt, freshness: viewB.mcp?.freshness,
    });

  // a totally failed round renews nothing at all
  resetDataPlaneForTest();
  fakeNow = BASE_NOW + 120_000;
  writeCreds('key-fold', 'jwt-fold', 60);
  setFetchImpl(async (url) => (String(url).includes('open.bigmodel.cn')
    ? { ok: true, status: 200, json: async () => ({ data: { limits: [] } }) }
    : { ok: false, status: 502 }));
  const foldC = foldQuotaRound(foldB, await fetchQuota(), { refreshId: 'qC' });
  ok(foldC.fiveHour?.acquiredAt === BASE_NOW && foldC.mcp?.acquiredAt === BASE_NOW + 60_000,
    'a round where nothing landed advances no success timestamp', { fiveHour: foldC.fiveHour, mcp: foldC.mcp });
  ok(classifyQuotaRound(foldC).disposition === 'failed',
    'empty monitor + dead mcp never reads as completed', classifyQuotaRound(foldC));
  ok(foldC.limitType === foldA.limitType || (foldA.limitType === undefined && foldC.limitType === undefined),
    'a monitor miss keeps the plan label of the last good observation', { prev: foldA.limitType, now: foldC.limitType });
  ok(!('errors' in foldC) && !JSON.stringify(foldC).includes('HTTP'),
    'upstream error prose is stripped from the page payload', Object.keys(foldC));

  // a round that cannot prove one credential context carries nothing forward
  const foldD = foldQuotaRound(foldC, {
    obs: {
      roundAt: BASE_NOW + 180_000,
      ownerKnown: true,
      ownerStable: false,
      ownerChangedDuringRound: true,
      sources: {
        monitor: { source: 'monitor', attemptResult: 'failed', errorClass: 'network', acquiredAt: null, pools: { fiveHour: false, weekly: false } },
        mcp: { source: 'mcp', attemptResult: 'failed', errorClass: 'network', acquiredAt: null, pools: { mcp: false } },
      },
    },
  }, { refreshId: 'qD' });
  ok(!foldD.fiveHour && !foldD.weekly && !foldD.mcp,
    'a mid-round account switch drops retained pools instead of mislabelling them', Object.keys(foldD));

  // staleness vs validity are orthogonal: a crossed boundary invalidates a value
  // that is still perfectly fresh by time
  const viewD = withQuotaForecast(foldC, BASE_NOW + 2 * 3600_000, 600_000);
  ok(viewD.fiveHour?.validity === 'invalid' && viewD.fiveHour?.invalidReason === 'window-reset' && viewD.fiveHour?.forecast === null,
    'past the known reset boundary a value is invalid immediately, without waiting for a network win',
    { validity: viewD.fiveHour?.validity, reason: viewD.fiveHour?.invalidReason });
  ok(viewD.mcp?.validity === 'invalid' && viewD.mcp?.invalidReason === 'window-reset',
    'the day pool follows the same boundary rule on its own refresh time', viewD.mcp?.invalidReason);

  // a clock that stepped backwards cannot make an expired snapshot current
  const viewBack = withQuotaForecast(foldC, foldC.fiveHour.acquiredAt - 5 * 60_000, 600_000);
  ok(viewBack.fiveHour?.freshness === 'unknown' && viewBack.fiveHour?.forecast === null,
    'an acquisition ahead of the clock reads unknown, never fresh', {
      acquiredAt: foldC.fiveHour?.acquiredAt, at: foldC.fiveHour.acquiredAt - 5 * 60_000,
    });

  // unobserved-but-retained numbers are honest history, never a current claim
  const viewUnproven = withQuotaCredibility(foldB, BASE_NOW + 1000, 600_000);
  ok(viewUnproven.fiveHour?.validity === 'unproven' && viewUnproven.fiveHour?.invalidReason === 'not-observed',
    'a retained pool is marked unproven for the round rather than valid', viewUnproven.fiveHour);

  // no observation records at all (legacy/test payloads) keeps old behaviour
  const legacy = withQuotaForecast({ fiveHour: { used: 1, limit: 10, resetAt: BASE_NOW + 3600_000 } }, BASE_NOW, 600_000);
  ok(legacy.fiveHour?.forecast && legacy.fiveHour.forecast.status !== undefined,
    'an uninstrumented payload is not retroactively disqualified', legacy.fiveHour);

  // a source that never applies is not a channel fault, and not a full success
  const clsAside = classifyQuotaRound({
    obs: {
      sources: {
        monitor: { source: 'monitor', attemptResult: 'ok', errorClass: null, acquiredAt: BASE_NOW, pools: { fiveHour: true, weekly: true } },
        mcp: { source: 'mcp', attemptResult: 'skipped', errorClass: 'config', acquiredAt: null, pools: { mcp: false } },
      },
    },
  });
  ok(clsAside.disposition === 'partial' && clsAside.sources.mcp.errorClass === 'config',
    'a not-applicable source is neither success nor failure', clsAside);

  /* ---- 14. Cross-round account rotation (S5, 吸收计划 §3.1) ---------------
   * The continuity proof must span ROUNDS, not just one round's before/after:
   * an account swap between two healthy rounds fails the fold's retain check
   * and drops the reset card, and the obs record never carries the
   * fingerprint itself — only booleans travel. */
  console.log('14. Cross-round account rotation (owner continuity across rounds):');
  resetDataPlaneForTest();
  fakeNow = BASE_NOW;
  writeCreds('key-s1', 'jwt-s1', 80);
  let monS = 0;
  let statusS = 200;
  setFetchImpl(async (url) => {
    if (String(url).includes('open.bigmodel.cn')) {
      monS++;
      if (statusS !== 200) return { ok: false, status: statusS };
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { limits: [{ unit: 3, number: 5, currentValue: 10, usage: 100, nextResetTime: BASE_NOW + 3600_000 }] } }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: { total_usage: { used: 3, limit: 50 }, next_refresh_at: Math.floor(BASE_NOW / 1000) + 3600 } }),
    };
  });

  const qA = await fetchQuota();
  ok(qA.obs.ownerKnown === true && qA.obs.ownerStable === true && qA.obs.ownerChangedSinceLastRound === false,
    'round A: the first observation has no previous owner to differ from', qA.obs);
  const obsJsonA = JSON.stringify(qA.obs);
  ok(!obsJsonA.includes('key-s1') && !obsJsonA.includes('jwt-s1') && !/fingerprint/i.test(obsJsonA),
    'the obs record carries booleans only — no credential material or fingerprint travels', obsJsonA.slice(0, 140));
  const qB = await fetchQuota();
  ok(qB.obs.ownerChangedSinceLastRound === false,
    'round B: same owner, continuity holds', qB.obs);

  // control: same owner + monitor miss RETAINS the last good pool
  statusS = 401;
  const qC = await fetchQuota();
  ok(qC.obs.ownerChangedSinceLastRound === false && qC.errors && !qC.fiveHour,
    'round C: monitor miss under the SAME owner still reads as a continuity round', { obs: qC.obs, errors: qC.errors });
  const foldOwn = foldQuotaRound(foldQuotaRound(null, qB), qC);
  ok(foldOwn.fiveHour?.used === 10 && foldOwn.fiveHour?.acquiredAt === qB.obs.roundAt,
    'same owner + monitor miss retains the last good pool with its old acquisition time', foldOwn.fiveHour);

  // the S5 case: account swap between healthy rounds
  writeCreds('key-s2', 'jwt-s2', 82);
  statusS = 200;
  const qD = await fetchQuota();
  ok(qD.obs.ownerKnown === true && qD.obs.ownerStable === true && qD.obs.ownerChangedSinceLastRound === true,
    'round D: healthy round after an account swap flags the CROSS-ROUND change', qD.obs);
  ok(data.quotaRoundKeepsResetCard(qD.obs) === false,
    'a cross-round swap round drops the reset card (the card is account-scoped)', qD.obs);
  ok(data.quotaRoundKeepsResetCard(qB.obs) === true && data.quotaRoundKeepsResetCard(qC.obs) === true,
    'same-owner rounds keep the reset card', { b: qB.obs.ownerChangedSinceLastRound, c: qC.obs.ownerChangedSinceLastRound });

  // the poison fold: swap + monitor miss must NOT retain the old account's pool
  writeCreds('key-s3', 'jwt-s3', 84);
  statusS = 401;
  const qE = await fetchQuota();
  ok(qE.obs.ownerChangedSinceLastRound === true && !qE.fiveHour && qE.mcp?.used === 3,
    'round E: swap + monitor miss flags the change while mcp observes the new owner', { obs: qE.obs, mcp: qE.mcp });
  const foldSwap = foldQuotaRound(foldOwn, qE);
  ok(!foldSwap.fiveHour && !foldSwap.weekly,
    'cross-round owner change + monitor miss drops the previous account\'s pools instead of retaining them', Object.keys(foldSwap));
  ok(foldSwap.mcp?.used === 3,
    'the pool the new owner actually observed stays', foldSwap.mcp);
  ok(data.quotaRoundKeepsResetCard(qE.obs) === false,
    'swap + miss drops the reset card too', qE.obs);

  // fail-closed edges of the predicate
  ok(data.quotaRoundKeepsResetCard(null) === false && data.quotaRoundKeepsResetCard({ ownerKnown: false }) === false &&
     data.quotaRoundKeepsResetCard({ ownerKnown: true, ownerChangedDuringRound: true }) === false,
    'the reset-card predicate fails closed on null obs, unknown owner, and mid-round swap', null);
  ok(data.quotaRoundKeepsResetCard({}) === true,
    'an obs with no owner fields at all (legacy payload) keeps the old behaviour', null);

  console.log('Bounded multi-session speed cache:');
  resetDataPlaneForTest();
  fakeNow = BASE_NOW;
  writer.exec('DELETE FROM model_usage; DELETE FROM session; DELETE FROM session_runtime_presence;');
  const speedIds = Array.from({ length: 33 }, (_, i) => `sess_speed_cache_${i}`);
  for (const [i, sid] of speedIds.entries()) {
    writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)')
      .run(sid, null, '/tmp/speed-cache', fakeNow);
    insertUsage({ id: `speed_cache_${i}`, session_id: sid, started_at: fakeNow - 4000,
      first_token_at: fakeNow - 3000, completed_at: fakeNow - 1000, output_tokens: 100 + i });
  }
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, ?, ?, ?)')
    .run('sess_speed_child', speedIds[0], '/tmp/speed-cache', fakeNow);
  insertUsage({ session_id: 'sess_speed_child', query_source: 'subagent', started_at: fakeNow - 4000,
    first_token_at: fakeNow - 3000, completed_at: fakeNow - 1000, output_tokens: 300 });
  const speedWm = readUsageWatermark();
  const speedCold = speedIds.slice(0, 12).map((sid) => fetchSpeed(sid, speedWm));
  const speedColdJson = JSON.stringify(speedCold);
  const speedHitsBefore = getDataPlaneStats().speedCacheHits;
  const speedWarm = speedIds.slice(0, 12).map((sid) => fetchSpeed(sid, speedWm));
  ok(getDataPlaneStats().speedCacheHits - speedHitsBefore === 12,
    'all 12 interleaved sessions reuse speed snapshots at the same watermark', getDataPlaneStats());
  ok(JSON.stringify(speedWarm) === speedColdJson && speedWarm.every((v, i) =>
    v.sessionId === speedIds[i] && v.mainOutTokens === 100 + i),
    'multi-session cache preserves each session exact snapshot');
  speedCold[0].recent[0].out = -1;
  speedCold[0].subagents[0].ctx.tokens = -1;
  const speedClone = fetchSpeed(speedIds[0], speedWm);
  ok(JSON.stringify(speedClone) === JSON.stringify(speedWarm[0]),
    'interleaved cache returns independent recent points and nested subagent context');
  fakeNow += 31_000;
  const speedAgeHits = getDataPlaneStats().speedCacheHits;
  const speedAged = fetchSpeed(speedIds[0], speedWm);
  ok(speedWarm[0].subagentActive === true && speedAged.subagentActive === false &&
    speedAged.subagentTokens === speedWarm[0].subagentTokens &&
    getDataPlaneStats().speedCacheHits === speedAgeHits + 1,
    'cached subagent activity decays with the clock without changing token totals');
  writer.prepare('UPDATE model_usage SET completed_at = ?, output_tokens = ? WHERE id = ?')
    .run(fakeNow, 777, 'speed_cache_0');
  const speedNextWm = readUsageWatermark();
  const speedWriteHits = getDataPlaneStats().speedCacheHits;
  const speedUpdated = fetchSpeed(speedIds[0], speedNextWm);
  const speedSibling = fetchSpeed(speedIds[1], speedNextWm);
  ok(speedNextWm !== speedWm && speedUpdated.mainOutTokens === 777 &&
    speedSibling.mainOutTokens === 101 && getDataPlaneStats().speedCacheHits === speedWriteHits,
    'in-place completion invalidates every cached session at the new watermark');

  resetDataPlaneForTest();
  for (const sid of speedIds.slice(0, 32)) fetchSpeed(sid, speedNextWm);
  const speedLruHits = getDataPlaneStats().speedCacheHits;
  fetchSpeed(speedIds[0], speedNextWm);
  ok(getDataPlaneStats().speedCacheHits === speedLruHits + 1, 'speed cache retains 32 sessions');
  fetchSpeed(speedIds[32], speedNextWm);
  const speedHotHits = getDataPlaneStats().speedCacheHits;
  fetchSpeed(speedIds[0], speedNextWm);
  ok(getDataPlaneStats().speedCacheHits === speedHotHits + 1,
    'cache hits refresh recency so the hot session survives eviction');
  const speedEvictedHits = getDataPlaneStats().speedCacheHits;
  fetchSpeed(speedIds[1], speedNextWm);
  ok(getDataPlaneStats().speedCacheHits === speedEvictedHits,
    'the 33rd session evicts the least recently used snapshot');

  const otherSpeedDb = join(workDir, 'speed-other.sqlite');
  await backup(writer, otherSpeedDb);
  const otherSpeedWriter = new DatabaseSync(otherSpeedDb);
  try {
    otherSpeedWriter.prepare('UPDATE model_usage SET output_tokens = 888 WHERE id = ?').run('speed_cache_0');
    process.env.ZPRISM_USAGE_DB = otherSpeedDb;
    const speedPathHits = getDataPlaneStats().speedCacheHits;
    ok(readUsageWatermark() === speedNextWm, 'different databases deliberately share the same watermark');
    const speedOther = fetchSpeed(speedIds[0], speedNextWm);
    ok(speedOther.mainOutTokens === 888 && getDataPlaneStats().speedCacheHits === speedPathHits,
      'database switch cannot serve another database snapshot with the same sid and watermark');
  } finally {
    closeUsageDb();
    otherSpeedWriter.close();
    process.env.ZPRISM_USAGE_DB = dbPath;
  }
  const speedBack = fetchSpeed(speedIds[0], speedNextWm);
  ok(speedBack.mainOutTokens === 777, 'switching back restores the original database values');
  closeUsageDb();
  const speedCloseHits = getDataPlaneStats().speedCacheHits;
  const speedReopened = fetchSpeed(speedIds[0], speedNextWm);
  ok(speedReopened.mainOutTokens === 777 && getDataPlaneStats().speedCacheHits === speedCloseHits,
    'closing the database releases speed snapshots before lazy reopen');

  /* ---- transcript index (OUTLINE heading layer) ------------------------ */
  console.log('\n=== transcript index (app/transcript.mjs + fetchTranscript) ===');
  {
    const tx = await import('../transcript.mjs');
    const TX_SID = 'sess_tx1111-1111-2222-3333-444444444444';
    writer.exec(`CREATE TABLE IF NOT EXISTS message (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, sequence INTEGER, data TEXT NOT NULL
    );`);
    const insMsg = writer.prepare('INSERT INTO message (id, session_id, sequence, data) VALUES (?, ?, ?, ?)');
    const insPart = writer.prepare(`INSERT INTO part (id, message_id, session_id, time_created, time_updated, data, sequence)
      VALUES (?, ?, ?, 1, 1, ?, ?)`);
    let txSeq = 5000;
    let txPart = 20000;
    // host-shaped ids: msg_<base36>_<rest>
    const txId = (tag) => `msg_tx${tag}_${'0'.repeat(4)}${tag}`;
    function txTurn(tag, role, parts) {
      txSeq++;
      const id = txId(tag);
      insMsg.run(id, TX_SID, txSeq, JSON.stringify({ role }));
      for (const text of parts) {
        txPart++;
        insPart.run(`prt_${txPart}`, id, TX_SID, JSON.stringify({ type: 'text', text }), txPart);
      }
      return id;
    }
    const turnA = txTurn('a', 'user', ['先看一下 # 这行不算标题']);
    txTurn('a1', 'assistant', ['\n```js\nconst x = 1; // # fenced noise\n```\n# T1 alpha\n## T2 beta\n##### too deep\n']);
    txTurn('a2', 'assistant', ['### T3 gamma\n这是一段中文回复 with some english words。\n', '## T4 delta']);
    const turnB = txTurn('b', 'user', ['second prompt']);
    txTurn('b1', 'assistant', ['## T5 only-in-turn-2']);
    // a *user*-role message inside the window is a tool result / injection, never
    // an outline entry (measured live: hidden user messages carried 12 of 27 lines)
    txTurn('b2', 'user', ['## must not surface from a user-role message']);
    const turnC = txTurn('c', 'user', ['third prompt with no reply yet']);

    const heads = tx.fetchTranscriptIndex(TX_SID, writer, [turnA, turnB, turnC], { stamp: 'tx1' });
    ok(heads.ok === true && heads.turns.length === 3 && heads.missing === 0 && heads.truncated === '',
      'every known turn id resolves into exactly one index entry', heads);
    const byId = new Map(heads.turns.map((t) => [t.id, t]));
    ok(JSON.stringify(byId.get(turnA).h) === JSON.stringify([[1, 'T1 alpha'], [2, 'T2 beta'], [3, 'T3 gamma'], [2, 'T4 delta']]),
      'headings are fence-aware, capped at H1–H4 and ordered by sequence', byId.get(turnA).h);
    ok(JSON.stringify(byId.get(turnB).h) === JSON.stringify([[2, 'T5 only-in-turn-2']]),
      'a turn window stops at the next listed turn and skips user-role messages', byId.get(turnB).h);
    ok(byId.get(turnC).h.length === 0 && byId.get(turnC).w === 0,
      'a turn without a reply is an empty directory, not a missing entry', byId.get(turnC));
    ok(byId.get(turnA).w === 28 && byId.get(turnB).w > 0,
      'word count covers the whole reply (fenced code included) with CJK counted per char', byId.get(turnA).w);
    ok(heads.turns[0].id === turnA && heads.turns[2].id === turnC &&
      new Set(heads.turns.map((t) => t.id)).size === 3,
      'requested ids resolve into ascending message order without duplicates');

    const shuffled = tx.fetchTranscriptIndex(TX_SID, writer, [turnC, turnB, turnA], { stamp: 'tx1' });
    ok(shuffled.turns[0].id === turnA && shuffled.cached !== true,
      'a reordered id list is a different cache key but the same ascending answer',
      { first: shuffled.turns[0].id, cached: shuffled.cached });

    // ---- pure helpers -----------------------------------------------------
    const fenceCases = [];
    tx.scanHeadings('~~~\n# inside tilde fence\n~~~\n## after tilde\n```\n# inside backtick\n', fenceCases, 40);
    ok(JSON.stringify(fenceCases) === JSON.stringify([[2, 'after tilde']]),
      'tilde fences close and reopen independently of backtick fences', fenceCases);
    const unclosed = [];
    tx.scanHeadings('```markdown\n# swallowed\n## swallowed too', unclosed, 40);
    ok(unclosed.length === 0, 'an unclosed fence swallows the rest of the part (never invents headings)', unclosed);
    const capped = [];
    tx.scanHeadings(Array.from({ length: 60 }, (_, i) => `## h${i}`).join('\n'), capped, 40);
    ok(capped.length === 40 && capped[39][1] === 'h39', 'the per-turn cap stops collection without throwing', capped.length);
    const long = [];
    tx.scanHeadings('# ' + 'x'.repeat(300) + '\n##    spaced   head  \n#nospace\n# ', long, 40);
    ok(long.length === 2 && long[0][1].length === 120 && long[1][1] === 'spaced   head',
      'titles clip to 120 chars, inner spacing survives, "#nospace"/empty are not headings',
      { len: long[0][1].length, second: long[1][1], n: long.length });
    ok(tx.countWords('') === 0 && tx.countWords('— — !') === 0 &&
      tx.countWords('一二三 four five') === 5 && tx.countWords('日本語テスト') === 6,
      'countWords ignores punctuation-only text and counts kana/ideographs per char');

    // ---- guards & degradation --------------------------------------------
    ok(tx.fetchTranscriptIndex('nope', writer, [turnA]).reason === 'bad-session' &&
      tx.fetchTranscriptIndex('sess_ab', writer, [turnA]).reason === 'bad-session',
      'a session id outside the host shape never reaches SQL');
    ok(tx.fetchTranscriptIndex(TX_SID, null, [turnA]).reason === 'no-db' &&
      tx.fetchTranscriptIndex(TX_SID, writer, 'nope').reason === 'bad-ids' &&
      tx.fetchTranscriptIndex(TX_SID, writer, [{ id: turnA }]).reason === 'bad-ids',
      'a missing handle and non-string ids return a reason instead of throwing');
    const junk = tx.fetchTranscriptIndex(TX_SID, writer, [240, 'x', 'a'.repeat(200), turnA], { stamp: 'tx1' });
    ok(junk.ok === true && junk.turns.length === 1 && junk.missing === 0,
      'host ids too short or too long for the shape are dropped, not counted as missing turns',
      { turns: junk.turns.length, missing: junk.missing });
    const ghost = tx.fetchTranscriptIndex(TX_SID, writer, [turnA, 'msg_ghost_000000ghost', turnB], { stamp: 'tx1' });
    ok(ghost.missing === 1 && ghost.turns.length === 2,
      'an id the database does not know degrades that turn only', { missing: ghost.missing, n: ghost.turns.length });
    const many = tx.fetchTranscriptIndex(TX_SID, writer,
      [turnA, turnB, turnC, ...Array.from({ length: 640 }, (_, i) => `msg_pad${String(i).padStart(6, '0')}`)], { stamp: 'tx1' });
    ok(many.truncated === 'ids' && many.turns.length === 3 && many.missing === 597,
      'beyond MAX_IDS the window keeps the leading ids and says so', {
        truncated: many.truncated, turns: many.turns.length, missing: many.missing });

    // ---- cache invalidation ----------------------------------------------
    const again = tx.fetchTranscriptIndex(TX_SID, writer, [turnA, turnB, turnC], { stamp: 'tx1' });
    ok(again.cached === true && again.turns.length === 3, 'an identical (session, stamp, ids) triple is served from cache');
    const sizeBefore = tx.transcriptCacheSizeForTest();
    const staleStamp = tx.fetchTranscriptIndex(TX_SID, writer, [turnA, turnB, turnC], { stamp: 'tx2' });
    ok(staleStamp.cached !== true && tx.transcriptCacheSizeForTest() === sizeBefore + 1,
      'a new database stamp forces a fresh scan and a new cache slot',
      { cached: staleStamp.cached, size: tx.transcriptCacheSizeForTest() });
    const b1Row = writer.prepare('SELECT id FROM part WHERE message_id = ?').get(txId('b1'));
    writer.prepare('UPDATE part SET data = ? WHERE id = ?')
      .run(JSON.stringify({ type: 'text', text: '## T5 only-in-turn-2\n## T6 appended later' }), b1Row.id);
    const afterWrite = tx.fetchTranscriptIndex(TX_SID, writer, [turnA, turnB, turnC], { stamp: 'tx3' });
    ok(afterWrite.turns[1].h.some((h) => h[1] === 'T6 appended later'),
      'content written after the first scan appears under a new stamp (no torn snapshot)', afterWrite.turns[1].h);
    writer.prepare('UPDATE part SET data = ? WHERE id = ?').run(JSON.stringify({
      type: 'text', text: '## T5 only-in-turn-2\n## T6 appended later\n## T7 after the stamp',
    }), b1Row.id);
    const sameStamp = tx.fetchTranscriptIndex(TX_SID, writer, [turnA, turnB, turnC], { stamp: 'tx3' });
    ok(sameStamp.cached === true && !sameStamp.turns[1].h.some((h) => h[1] === 'T7 after the stamp'),
      'an unchanged stamp never re-reads: the stamp is the whole invalidation contract', sameStamp.turns[1].h);
    const nextStamp = tx.fetchTranscriptIndex(TX_SID, writer, [turnA, turnB, turnC], { stamp: 'tx4' });
    ok(nextStamp.cached !== true && nextStamp.turns[1].h.some((h) => h[1] === 'T7 after the stamp'),
      'a bumped stamp is what turns a streaming reply into visible headings', nextStamp.turns[1].h);
    for (let i = 0; i < 9; i++) {
      tx.fetchTranscriptIndex(TX_SID, writer, [turnA, turnB, turnC], { stamp: 'lru' + i });
    }
    ok(tx.transcriptCacheSizeForTest() === 8, 'the index cache holds at most MAX_CACHED_SESSIONS slots',
      tx.transcriptCacheSizeForTest());
    data.resetDataPlaneForTest();
    ok(tx.transcriptCacheSizeForTest() === 0,
      'resetDataPlaneForTest drops every transcript slot (a hot upgrade inherits no index)');

    // ---- data-plane wrapper ----------------------------------------------
    const wrapped = data.fetchTranscript(TX_SID, [turnA, turnB, turnC]);
    ok(wrapped.ok === true && wrapped.turns.length === 3 && wrapped.cached !== true,
      'fetchTranscript reads through the lazy read-only handle', wrapped);
    const wrappedAgain = data.fetchTranscript(TX_SID, [turnA, turnB, turnC]);
    ok(wrappedAgain.cached === true && wrappedAgain.stamp === String(dbStamp()),
      'fetchTranscript pins the response stamp to the live database stamp',
      { cached: wrappedAgain.cached, stamp: wrappedAgain.stamp, dbStamp: String(dbStamp()) });
    ok(getLastDbError() === null || getLastDbError().op !== 'transcript',
      'a healthy transcript read leaves no transcript db error', getLastDbError());
    ok(data.fetchTranscript('bad', [turnA]).reason === 'bad-session',
      'fetchTranscript forwards the pure guard reason unchanged');
    process.env.ZPRISM_USAGE_DB = join(workDir, 'absent-telemetry.sqlite');
    const noDb = data.fetchTranscript(TX_SID, [turnA]);
    ok(noDb.ok === false && noDb.reason === 'no-db' && (getLastDbError() === null || getLastDbError().op !== 'transcript'),
      'a machine without db.sqlite degrades to prompt-only without an actionable error',
      { reason: noDb.reason, err: getLastDbError() });
    const brokenDb = join(workDir, 'tx-broken.sqlite');
    const broken = new DatabaseSync(brokenDb);
    broken.exec('CREATE TABLE nothing_like_zcode (id TEXT);');
    broken.close();
    process.env.ZPRISM_USAGE_DB = brokenDb;
    const failed = data.fetchTranscript(TX_SID, [turnA]);
    ok(failed.ok === false && failed.reason === 'query-failed' && typeof failed.error === 'string',
      'a legacy/foreign database returns a bounded reason, never a thrown error at the gateway', failed);
    ok(getLastDbError() && getLastDbError().op === 'transcript',
      'the failed transcript read records its own db error for diagnostics', getLastDbError());
    closeUsageDb();
    process.env.ZPRISM_USAGE_DB = dbPath;
    const healed = data.fetchTranscript(TX_SID, [turnA, turnB, turnC]);
    ok(healed.ok === true && getLastDbError() === null, 'the next good read clears the transcript db error',
      getLastDbError());
  }

  resetDataPlaneForTest();
  setFetchImpl(null);
  setNowFn(null);
  closeUsageDb();
} finally {
  try { writer.close(); } catch {}
  try { rmSync(workDir, { recursive: true, force: true }); } catch {}
}

console.log(`\nSUMMARY: ${pass} PASS, ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
