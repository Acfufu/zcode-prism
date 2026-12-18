#!/usr/bin/env node
// session-catalog-test.mjs — offline tests for the v0.22 session catalog
// (app/data.mjs fetchSessionCatalog) + the HUD swimlane / TPS dashboard
// payload modules (08l / 08m) injected into Headless Chrome.
// Data-plane side: 24h window, main-session-only lanes, per-lane swarm
// counters (running/total 3/5 semantics), per-lane speed (last segment wins),
// watermark cache hit, non-throwing contract on a missing db.
// Payload side: lanes render + swarm pill (3/5) + drawer toggle, dashboard
// open/pool-switch/outside-pointerdown close, unmount symmetry for new ids.
// Pure Node + Headless Chrome (temp dirs only; zero touch on live ~/.zcode).
// Usage: node app/tools/session-catalog-test.mjs
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { rmRf } from './find-chrome.mjs';

const rootDir = dirname(fileURLToPath(import.meta.url)) + '/..';
const workDir = mkdtempSync(join(tmpdir(), 'zprism-cat-'));
const dbPath = join(workDir, 'db.sqlite');
const cfgPath = join(workDir, 'config.json');

process.env.ZPRISM_USAGE_DB = dbPath;
process.env.ZPRISM_V2_CONFIG = cfgPath;

let pass = 0;
let fail = 0;
let notEval = 0;
let exceptions = 0;
const depGaps = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''}`); }
}
// Dependency gate: prove the target exists before comparing its value. A missing
// target is a FAIL of its own and its dependents are counted as not-evaluated —
// never coerced into a comparison that could pass by accident (`undefined === false`).
function need(cond, label, extra) {
  if (cond) { pass++; console.log(`  PASS ${label}`); return true; }
  fail++;
  depGaps.push(label);
  console.log(`  FAIL ${label}${extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''} — dependents not evaluated`);
  return false;
}
function skip(n, why) {
  notEval += n;
  console.log(`  SKIP ${n} dependent assertion(s) not evaluated — ${why}`);
}
// An exception is neither a pass nor a behavioural fail: it aborts the case, so
// it gets its own bucket and its own non-zero exit.
function noteException(where, err) {
  exceptions++;
  console.log(`  EXCEPTION ${where}: ${String((err && err.message) || err).split('\n')[0].slice(0, 220)}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 10_000, stepMs = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

const data = await import('../data.mjs');
const { fetchSessionCatalog, setNowFn, resetDataPlaneForTest, closeUsageDb, getDataPlaneStats } = data;

// WAL fixture matching ZCode's real schema (columns the catalog touches)
const SCHEMA_SQL = `
  PRAGMA journal_mode = WAL;
  CREATE TABLE session (
    id TEXT PRIMARY KEY,
    parent_id TEXT,
    title TEXT,
    directory TEXT,
    time_updated INTEGER,
    time_deleted INTEGER
  );
  CREATE TABLE session_runtime_presence (
    session_id TEXT PRIMARY KEY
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
    time_to_first_token_ms INTEGER,
    input_tokens INTEGER,
    output_tokens INTEGER,
    reasoning_tokens INTEGER,
    cache_creation_input_tokens INTEGER,
    cache_read_input_tokens INTEGER
  );
`;
const writer = new DatabaseSync(dbPath);
writer.exec(SCHEMA_SQL);

const BASE_NOW = new Date('2026-12-01T12:00:00Z').getTime();
setNowFn(() => BASE_NOW);
let rowSeq = 0;
function insertUsage(r) {
  rowSeq++;
  writer.prepare(`
    INSERT INTO model_usage (
      id, session_id, turn_id, query_source, provider_id, model_id, status,
      started_at, first_token_at, completed_at, time_to_first_token_ms,
      input_tokens, output_tokens, reasoning_tokens,
      cache_creation_input_tokens, cache_read_input_tokens
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    r.id || `u_${rowSeq}`,
    r.session_id,
    r.turn_id || `t_${rowSeq}`,
    r.query_source !== undefined ? r.query_source : 'main_turn',
    r.provider_id || 'prov-plain',
    r.model_id || 'GLM-5.3-Flash',
    r.status || 'completed',
    r.started_at,
    r.first_token_at !== undefined ? r.first_token_at : null,
    r.completed_at !== undefined ? r.completed_at : null,
    r.time_to_first_token_ms !== undefined ? r.time_to_first_token_ms : null,
    r.input_tokens ?? 1000,
    r.output_tokens ?? 100,
    r.reasoning_tokens ?? 0,
    r.cache_creation_input_tokens ?? 0,
    r.cache_read_input_tokens ?? 0,
  );
}
function insertSession(id, parentId, title, updated, opts = {}) {
  writer.prepare(
    'INSERT INTO session (id, parent_id, title, directory, time_updated, time_deleted) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, parentId, title, opts.directory || '/tmp/ws', updated, opts.deleted ? BASE_NOW : null);
}

// One fresh main session with a timed completed segment (400 tok / 2s = 200
// t/s); a "recency rides usage" main session: its title stamp is 25h old but a
// completed main_turn row at BASE_NOW-7000 keeps it in-window (freshness =
// max(time_updated, usage recency) — the lane list mirrors "where tokens
// burned", not "where titles changed"); it carries a child swarm (2 completed
// + 1 running child rows, each 2000 in + 300/350 out so the completed fold is
// (2000+300)+(2000+350)); a deleted main session; two generating candidates:
// sess_gen has an in-flight row (streaming), sess_fresh's newest main turn
// completed CATALOG_GEN_FRESH_MS - 10s ago with NO running row — the
// tool-execution phase real agents spend most of their time in.
insertSession('sess_recent', null, 'recent lane', BASE_NOW - 10 * 60 * 1000, { directory: '/tmp/recent' });
insertSession('sess_old', null, 'stale title', BASE_NOW - 25 * 3600 * 1000, { directory: '/tmp/old' });
insertSession('sess_gone', null, 'deleted lane', BASE_NOW - 5 * 60 * 1000, { deleted: true });
insertSession('sess_gen', null, 'generating lane', BASE_NOW - 60 * 1000, { directory: '/tmp/gen' });
insertSession('sess_fresh', null, 'tool-phase lane', BASE_NOW - 30 * 1000, { directory: '/tmp/fresh' });
insertSession('sess_sub_agent', 'sess_old', 'child task', BASE_NOW - 5 * 60 * 1000, { directory: '/tmp/old' });
writer.prepare('INSERT INTO session_runtime_presence (session_id) VALUES (?)').run('sess_gen');
writer.prepare('INSERT INTO session_runtime_presence (session_id) VALUES (?)').run('sess_fresh');
insertUsage({
  session_id: 'sess_recent',
  started_at: BASE_NOW - 4000,
  first_token_at: BASE_NOW - 3000,
  completed_at: BASE_NOW - 1000,
  time_to_first_token_ms: 1000,
  input_tokens: 5000,
  output_tokens: 400,
});
insertUsage({ session_id: 'sess_gen', status: 'running', started_at: BASE_NOW - 2000, completed_at: null, output_tokens: 0 });
// tool-phase session: only a completed main turn 80s old (inside the 90s window)
insertUsage({ session_id: 'sess_fresh', started_at: BASE_NOW - 84_000, completed_at: BASE_NOW - 80_000, output_tokens: 200 });
insertUsage({ session_id: 'sess_old', started_at: BASE_NOW - 8000, completed_at: BASE_NOW - 7000, output_tokens: 50 });
insertUsage({ session_id: 'sess_sub_agent', query_source: 'subagent', input_tokens: 2000, started_at: BASE_NOW - 6000, completed_at: BASE_NOW - 5000, output_tokens: 300 });
insertUsage({ session_id: 'sess_sub_agent', query_source: 'subagent', input_tokens: 2000, started_at: BASE_NOW - 4000, completed_at: BASE_NOW - 3000, output_tokens: 350 });
insertUsage({ session_id: 'sess_sub_agent', query_source: 'subagent', status: 'running', started_at: BASE_NOW - 2000, completed_at: null, output_tokens: 0 });

// The live 2026-12-14 shape, which the main-side predicate cannot see: the user
// paused the main session (present in the host, last main turn 10min old, no
// in-flight row) while its swarm keeps streaming — and mid-tool-call every
// child row is already 'completed', so even the swarm's running count reads 0.
// Only the freshness window on the child's last completion shows the work.
insertSession('sess_paused', null, 'swarm-only lane', BASE_NOW - 12 * 60 * 1000, { directory: '/tmp/paused' });
insertSession('sess_paused_child', 'sess_paused', 'paused child', BASE_NOW - 5 * 60 * 1000, { directory: '/tmp/paused' });
writer.prepare('INSERT INTO session_runtime_presence (session_id) VALUES (?)').run('sess_paused');
insertUsage({ session_id: 'sess_paused', started_at: BASE_NOW - 601_000, completed_at: BASE_NOW - 600_000, output_tokens: 120 });
insertUsage({ session_id: 'sess_paused_child', query_source: 'subagent', started_at: BASE_NOW - 6000, completed_at: BASE_NOW - 4600, input_tokens: 2000, output_tokens: 240 });

// Filler lanes: the dashboard pool lists the whole snapshot, so the fixture
// needs more lanes than the old six-session speed window — otherwise "every
// listed lane carries a rate" would pass with a window that is too short.
for (let i = 0; i < 4; i++) {
  const at = BASE_NOW - (20 + i) * 60 * 1000;
  insertSession(`sess_fill_${i}`, null, `filler lane ${i}`, at, { directory: '/tmp/fill' });
  insertUsage({ session_id: `sess_fill_${i}`, started_at: at, first_token_at: at + 1000, completed_at: at + 3000, time_to_first_token_ms: 1000, output_tokens: 300 });
}

// The deleted session's rows would keep its lane alive through usage recency
// alone — the time_deleted IS NULL filter is what excludes it.
insertUsage({ session_id: 'sess_gone', started_at: BASE_NOW - 3000, completed_at: BASE_NOW - 2000, output_tokens: 10 });

/* ---- P3 contract fixture: a SEPARATE db for the real-data → DOM chain -----
 * Kept out of the 8-lane fixture above on purpose: its lane count, first-lane
 * and 200-tok/s asserts read specific values, and appending samples here would
 * silently redefine them. Every row spells out all 16 columns (status,
 * query_source, reasoning_tokens, millisecond stamps) so no default in
 * insertUsage can decide sample validity for us. Sessions, models and rows all
 * carry the needle so no other assert can hit them by accident. Anchored to
 * BASE_NOW (the pinned data-plane clock), 4 lanes inside the 24h window. */
const NEEDLE = 'zprism-p3-contract';
const C_MAIN = `${NEEDLE}-main`; // the plan's 3-row sample table
const C_NOFT = `${NEEDLE}-no-first-token`; // reasoning 0, no first_token_at
const C_REASON = `${NEEDLE}-reasoning`; // reasoning > 0, non-immediate provider
const C_ALLBAD = `${NEEDLE}-all-invalid`; // every sample below the 200ms floor
const T0 = BASE_NOW - 120_000;
const cdbPath = join(workDir, 'contract.sqlite');
const cwriter = new DatabaseSync(cdbPath);
cwriter.exec(SCHEMA_SQL);
// needle-first titles: laneShortTitle caps at 40 chars, so the exact string has
// to reach the DOM for the name assert to be a binding rather than a coincidence
for (const [sid, tail] of [
  [C_MAIN, 'main'],
  [C_NOFT, 'noft'],
  [C_REASON, 'reason'],
  [C_ALLBAD, 'allbad'],
]) {
  cwriter.prepare(
    'INSERT INTO session (id, parent_id, title, directory, time_updated, time_deleted) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(sid, null, `${NEEDLE} ${tail}`, '/tmp/p3', BASE_NOW - 60_000, null);
}
function crow(r) {
  cwriter.prepare(`
    INSERT INTO model_usage (
      id, session_id, turn_id, query_source, provider_id, model_id, status,
      started_at, first_token_at, completed_at, time_to_first_token_ms,
      input_tokens, output_tokens, reasoning_tokens,
      cache_creation_input_tokens, cache_read_input_tokens
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    r.id, r.sid, r.turn, 'main_turn',
    r.provider === undefined ? 'prov-plain' : r.provider,
    r.model, 'completed',
    r.started, r.first === undefined ? null : r.first, r.completed,
    r.ttft === undefined ? null : r.ttft,
    r.input === undefined ? 1000 : r.input, r.out,
    r.reasoning === undefined ? 0 : r.reasoning,
    r.cacheRead === undefined ? 0 : r.cacheRead, 0,
  );
}
// 1: 200 tok / 1000ms = 200 t/s (peak) · 2: 100 tok / 2000ms = 50 t/s (last
// valid) · 3: 2 tok / 14ms = excluded by the 200ms floor but still real output
// → avg 300/3s = 100.0, peak 200.0, last 50.0, TTFT 1200ms, 2 segments,
// 302 tok and 3 requests (the two chips that must NOT share a denominator).
crow({ id: 'p3_r1', sid: C_MAIN, turn: 'p3_t1', model: `${NEEDLE}-model-a`, started: T0 + 1000, first: T0 + 1800, completed: T0 + 2800, out: 200 });
crow({ id: 'p3_r2', sid: C_MAIN, turn: 'p3_t2', model: `${NEEDLE}-model-b`, started: T0 + 4000, first: T0 + 5200, completed: T0 + 7200, out: 100 });
crow({ id: 'p3_r3', sid: C_MAIN, turn: 'p3_t3', model: `${NEEDLE}-model-a`, started: T0 + 8000, first: T0 + 8100, completed: T0 + 8114, out: 2 });
// unsampled turn: no TPS, but its 77 tok / 1 request stay in the ledger
crow({ id: 'p3_r4', sid: C_NOFT, turn: 'p3_t4', model: `${NEEDLE}-model-a`, started: T0 + 10000, completed: T0 + 11000, out: 77 });
// reasoning on a provider with no immediate-first-chunk evidence (provider_id
// NULL): genMs rides started→completed, so the segment scores 50 t/s with NO
// first-token time. The earlier 500ms sample must not be reused as its TTFT.
crow({ id: 'p3_r5', sid: C_REASON, turn: 'p3_t5', model: `${NEEDLE}-model-a`, started: T0 + 30000, first: T0 + 30500, completed: T0 + 31500, out: 50 });
crow({ id: 'p3_r6', sid: C_REASON, turn: 'p3_t6', model: `${NEEDLE}-model-b`, provider: null, started: T0 + 40000, completed: T0 + 42000, out: 100, reasoning: 120 });
crow({ id: 'p3_r7', sid: C_ALLBAD, turn: 'p3_t7', model: `${NEEDLE}-model-a`, started: T0 + 50000, first: T0 + 50100, completed: T0 + 50114, out: 8 });
cwriter.close();

try {
  /* ---- 1. window / main-only / deleted-excluded ------------------------- */
  console.log('1. catalog window & lane selection:');
  resetDataPlaneForTest();
  const cat = fetchSessionCatalog();
  ok(cat.sessions.length === 9, '24h window keeps fresh + usage-recent + 2 generating sessions + swarm-only parent + fillers', cat.sessions.map((s) => s.sessionId));
  const lane = cat.sessions[0];
  const laneOk = need(lane, 'catalog exposes a first lane');
  if (laneOk) {
    ok(lane.sessionId === 'sess_recent', 'newest lane is the fresh main session');
    ok(lane.title === 'recent lane', 'lane carries the session title');
    ok(lane.directory === '/tmp/recent', 'lane carries the directory');
  } else skip(3, 'no first lane to read');
  ok(!cat.sessions.some((s) => s.sessionId === 'sess_gone'), 'deleted session never appears despite fresh rows');

  /* ---- 1b. generating truth (presence ∧ working) ------------------------- */
  console.log('1b. generating flag:');
  const genLane = cat.sessions.find((s) => s.sessionId === 'sess_gen');
  const genOk = need(genLane, 'streaming session appears in the catalog');
  if (genOk) ok(genLane.generating === true, 'presence ∧ running row → generating=true');
  else skip(1, 'sess_gen lane absent');
  const freshLane = cat.sessions.find((s) => s.sessionId === 'sess_fresh');
  const freshOk = need(freshLane, 'tool-phase session appears in the catalog');
  if (freshOk) ok(freshLane.generating === true, 'tool-execution phase (last main turn 80s old, no running row) → generating=true');
  else skip(1, 'sess_fresh lane absent');
  if (laneOk) ok(lane.generating === false, 'completed-only session 1s-old-row but no presence → not generating');
  else skip(1, 'no first lane to read');
  ok(cat.sessions.every((s) => s.sessionId !== 'sess_old' || s.generating === false), 'swarm child running does not mark the MAIN flag generating (subagentActive is the second leg)');

  /* ---- 1c. the swarm leg (paused main, live swarm) -----------------------
   * What the reported bug pinned: with the main-side predicate alone, a session
   * whose only work happens in its children rendered zero HUD lanes ("no
   * sessions generating") while the dashboard's own swarm card reported 170
   * t/s off the same push — the two surfaces read the same snapshot and
   * disagreed, so the flag, not the telemetry, was the missing leg. */
  console.log('1c. subagentActive flag:');
  const pausedLane = cat.sessions.find((s) => s.sessionId === 'sess_paused');
  const pausedOk = need(pausedLane, 'paused parent with a live swarm appears in the catalog');
  if (pausedOk) {
    ok(pausedLane.generating === false, 'fixture: paused main (10min-old last turn, present in host) stays off the MAIN flag', pausedLane.generating);
    ok(pausedLane.subagentRunning === 0, 'fixture: child mid-tool-call leaves the in-flight count at 0 (the shape the bug needs)', pausedLane.subagentRunning);
    ok(pausedLane.subagentActive === true, 'child completion 4.6s old → subagentActive=true', pausedLane.subagentActive);
    ok(pausedLane.subagentLastAt === BASE_NOW - 4600, 'the wall-clock anchor rides the lane for the read-path recompute', pausedLane.subagentLastAt);
    ok(pausedLane.subagentCount === 1, 'fixture: the swarm total still counts the child session', pausedLane.subagentCount);
  } else skip(5, 'sess_paused lane absent');

  /* ---- 2. per-lane speed figures ---------------------------------------- */
  console.log('2. per-lane speed figures:');
  if (laneOk) {
    ok(lane.speed && lane.speed.lastTps === 200, 'last-segment tps wins (200)', lane.speed);
    ok(lane.speed && lane.speed.sampleCount === 1, 'segment count from main_turn rows only');
    ok(lane.speed && Array.isArray(lane.speed.recent) && lane.speed.recent.length === 1, 'recent series present');
  } else skip(3, 'no first lane to read');
  // 8 lanes > the old 6-session window: a shorter speed window than the pool
  // left the older lanes with a bare "— tok/s" (review 2026-12-06)
  ok(cat.sessions.every((s) => s.speed), 'every listed lane gets a speed pass, not just the newest few',
    cat.sessions.filter((s) => !s.speed).map((s) => s.sessionId));

  const catalogSpeedHits = getDataPlaneStats().speedCacheHits;
  const catalogSpeedReads = cat.sessions.map((s) => data.fetchSpeed(s.sessionId));
  ok(getDataPlaneStats().speedCacheHits === catalogSpeedHits + cat.sessions.length,
    'catalog-warmed speed snapshots are reusable for every focused session');
  ok(catalogSpeedReads.length > 0 && catalogSpeedReads.every((sp, i) =>
    sp.sessionId === cat.sessions[i].sessionId && cat.sessions[i].speed &&
    Object.entries(cat.sessions[i].speed).every(([key, value]) => JSON.stringify(sp[key]) === JSON.stringify(value))),
    'catalog and focused-session speed projections remain exactly equal');

  /* ---- 3. swarm counters (running/total semantics) ----------------------- */
  console.log('3. swarm counters:');
  // sess_old is already in-window via usage recency; just read its lane
  const oldLane = cat.sessions.find((s) => s.sessionId === 'sess_old');
  const oldOk = need(oldLane, 'parent with child swarm appears once inside the window');
  if (oldOk) {
    ok(oldLane.subagentCount === 1, 'swarm total counts child sessions (1)', oldLane.subagentCount);
    ok(oldLane.subagentRunning === 1, 'swarm running counts non-terminal child rows (1)', oldLane.subagentRunning);
    ok(oldLane.subagentTokens === 4650, 'swarm tokens fold completed child in+out (4650)', oldLane.subagentTokens);
    ok(oldLane.subagentActive === true, 'a swarm with an in-flight child row is active', oldLane.subagentActive);
  } else skip(4, 'sess_old lane absent');

  /* ---- 4. watermark cache & non-throwing contract ------------------------ */
  console.log('4. cache & failure contract:');
  fetchSessionCatalog(); // warm the cache once
  const stats1 = getDataPlaneStats().catalogCacheHits;
  const again = fetchSessionCatalog();
  ok(getDataPlaneStats().catalogCacheHits === stats1 + 1, 'watermark-unchanged repeat is a cache hit');
  ok(JSON.stringify(again.sessions) === JSON.stringify(cat.sessions), 'cached clone is value-equal');
  // silent-DB staleness fix (2026-12-06): the generating flag is time-dependent
  // but the watermark only moves on writes — a cache hit must still re-answer
  // the flag against the current clock, or a lane stays lit indefinitely on a
  // fully silent DB (observed live: stuck 138s past the 90s window).
  // The window/clock cases below read a flag off a lane that may not exist. The
  // existence check and the value check stay separate: a missing lane is a
  // dependency FAIL, and `generating === false` is never satisfied by `undefined`.
  function assertGen(snapshot, sid, expected, caseLabel, label) {
    const s = snapshot.sessions.find((x) => x.sessionId === sid);
    if (!need(s, `${caseLabel}: lane ${sid} present`)) { skip(1, `${label} (no ${sid} lane)`); return; }
    ok(s.generating === expected, label, s.generating);
  }
  // LESSONS #1 applies to the swarm flag too: a child that stopped mid-window
  // writes nothing further, so the cached snapshot must decay on the clock alone.
  function assertSubActive(snapshot, sid, expected, caseLabel, label) {
    const s = snapshot.sessions.find((x) => x.sessionId === sid);
    if (!need(s, `${caseLabel}: lane ${sid} present (swarm flag)`)) { skip(1, `${label} (no ${sid} lane)`); return; }
    ok(s.subagentActive === expected, label, s.subagentActive);
  }
  const beforeFlip = fetchSessionCatalog();
  assertGen(beforeFlip, 'sess_fresh', true, 'pre-flip', 'tool-phase session still lit inside the window');
  assertSubActive(beforeFlip, 'sess_paused', true, 'pre-flip', 'swarm lit by a child completion 4.6s old');
  setNowFn(() => BASE_NOW + 91_000); // advance the clock with ZERO db writes
  const afterFlip = fetchSessionCatalog();
  assertGen(afterFlip, 'sess_fresh', false, 'clock +91s', 'cache hit + clock past the window → generating flips off without any db write');
  assertGen(afterFlip, 'sess_gen', true, 'clock +91s', 'in-flight running row keeps its lane lit regardless of the clock');
  assertSubActive(afterFlip, 'sess_paused', false, 'clock +91s', 'cache hit + clock past the 30s swarm window → subagentActive decays with no db write');
  assertSubActive(afterFlip, 'sess_old', true, 'clock +91s', 'an in-flight child row keeps the swarm flag inside the 5min ceiling');
  setNowFn(() => BASE_NOW);
  // configurable window: 30s steps snap via the bridge, data plane clamps
  const { setCatalogGenFreshMs } = data;
  setCatalogGenFreshMs(30_000);
  assertGen(fetchSessionCatalog(), 'sess_fresh', false, '30s window', '30s window: 80s-old completion is already stale');
  setCatalogGenFreshMs(180_000);
  assertGen(fetchSessionCatalog(), 'sess_fresh', true, '180s window', '180s window: 80s-old completion is still fresh');
  setCatalogGenFreshMs(-5); // illegal → ignored, window stays 180s
  assertGen(fetchSessionCatalog(), 'sess_fresh', true, 'illegal window', 'illegal setCatalogGenFreshMs is ignored (window unchanged)');
  setCatalogGenFreshMs(90_000); // restore the factory window
  closeUsageDb();
  process.env.ZPRISM_USAGE_DB = join(workDir, 'missing.sqlite');
  resetDataPlaneForTest();
  const broken = fetchSessionCatalog();
  ok(Array.isArray(broken.sessions) && broken.sessions.length === 0, 'missing db returns empty lanes (never throws)');
  process.env.ZPRISM_USAGE_DB = dbPath;
  resetDataPlaneForTest();

  /* ---- 5. payload injection: lanes + drawer + dashboard ------------------- */
  console.log('5. payload lanes & dashboard (Headless Chrome):');
  const { findChrome, chromeHeadlessArgs, devToolsPortMatch, waitForPageTarget } = await import('./find-chrome.mjs');
  const { CdpClient, listTargets } = await import('../cdp.mjs');
  const chromePath = findChrome();
  if (!chromePath) {
    fail++;
    console.log('  FAIL no Chrome/Chromium found (CI forbids silent skip)');
  } else {
    const bootSrc = readFileSync(join(rootDir, 'payload', 'boot.js'), 'utf8');
    const srv = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><div id="app">fixture</div></body></html>');
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const portHttp = srv.address().port;
    const profile = mkdtempSync(join(tmpdir(), 'zprism-cat-prof-'));
    const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
      `http://127.0.0.1:${portHttp}/`,
    ]), { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    chrome.stderr.on('data', (c) => { stderr += c; });
    try {
      let cdpPort = 0;
      // 25s, not 15s: Windows CI Edge cold start (fresh profile + AV scan) once
      // exceeded 15s before exposing the endpoint — CI 2026-12-08. The repo's
      // boot waits already cluster on 25s; keep every browser-boot wait there.
      ok(await waitFor(() => {
        const m = devToolsPortMatch(profile, stderr);
        if (m) { cdpPort = Number(m[1]); return true; }
        return false;
      }, 25_000, 100), 'chrome devtools endpoint up');
      const t = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${portHttp}` });
      ok(Boolean(t), 'page target present');
      const c = new CdpClient(t.webSocketDebuggerUrl);
      await c.connect();
      // wait until navigation left about:blank AND the fixture DOM is real
      ok(await waitFor(async () => {
        try {
          const r = await c.evalJson('document.readyState === "complete" && document.getElementById("app") ? "ok" : "no"');
          return r.value === 'ok';
        } catch { return false; }
      }, 10_000, 150), 'fixture page committed (not about:blank)');
      await c.evalJson(bootSrc);
      ok(await waitFor(async () => {
        try {
          const r = await c.evalJson('Boolean(window.__zprism)');
          return r.value === true;
        } catch { return false; }
      }, 10_000, 150), 'boot mounted (DOMContentLoaded defer)');

      /* Page-side readers. Without them a missing node throws TypeError inside the
       * eval and aborts the suite before the summary, so "node absent" and "value
       * wrong" become indistinguishable. MISSING lets the outer assertion record a
       * dependency FAIL and leave the value comparison as not-evaluated. */
      const MISSING = String.fromCharCode(0) + 'zprism-missing';
      await c.evalJson(`(function(){ window.__ZT = {
        M: ${JSON.stringify(MISSING)},
        q: function (sel, id) { return id ? document.getElementById(sel) : document.querySelector(sel); },
        txt: function (sel, id) { var e = window.__ZT.q(sel, id); return e ? String(e.textContent == null ? '' : e.textContent) : window.__ZT.M; },
        attr: function (sel, name, id) { var e = window.__ZT.q(sel, id); return e ? String(e.getAttribute(name) == null ? '' : e.getAttribute(name)) : window.__ZT.M; },
        st: function (sel, cls, id) { var e = window.__ZT.q(sel, id); return e ? (e.classList.contains(cls) ? 1 : 0) : window.__ZT.M; },
        ex: function (sel, id) { return window.__ZT.q(sel, id) ? 1 : window.__ZT.M; },
        sty: function (sel, prop, id) { var e = window.__ZT.q(sel, id); return e && e.style ? String(e.style[prop]) : window.__ZT.M; },
        move: function (sel, fx, fy) { var e = document.querySelector(sel); if (!e) return window.__ZT.M;
          var r = e.getBoundingClientRect();
          e.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: r.left + r.width * fx, clientY: r.top + r.height * fy }));
          return 'ok'; },
        leave: function (sel) { var e = document.querySelector(sel); if (!e) return window.__ZT.M;
          e.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, cancelable: true })); return 'ok'; },
        nth: function (sel, i) { var n = document.querySelectorAll(sel); if (n.length <= i) return window.__ZT.M;
          n[i].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return 'ok'; },
        act: function (sel, type, id) { var e = window.__ZT.q(sel, id); if (!e) return window.__ZT.M;
          var E = /^pointer/.test(type) ? PointerEvent : MouseEvent;
          e.dispatchEvent(new E(type, { bubbles: true, cancelable: true })); return 'ok'; },
      }; return 'ok'; })()`);
      // kind: txt | txtId | attr:<name> | attrId:<name> | cls:<name> | clsId:<name> | act:<type> | actId:<type> | n | raw
      async function pg(kind, sel, label, arg) {
        const idMode = kind.includes('Id') ? ',1' : '';
        const expr = kind.startsWith('txt') ? `__ZT.txt(${JSON.stringify(sel)}${idMode})`
          : kind.startsWith('attr') ? `__ZT.attr(${JSON.stringify(sel)}, ${JSON.stringify(arg)}${idMode})`
          : kind.startsWith('cls') ? `__ZT.st(${JSON.stringify(sel)}, ${JSON.stringify(arg)}${idMode})`
          : kind.startsWith('act') ? `__ZT.act(${JSON.stringify(sel)}, ${JSON.stringify(arg)}${idMode})`
          : kind.startsWith('ex') ? `__ZT.ex(${JSON.stringify(sel)}${idMode})`
          : kind.startsWith('sty') ? `__ZT.sty(${JSON.stringify(sel)}, ${JSON.stringify(arg)}${idMode})`
          : kind === 'move' ? `__ZT.move(${JSON.stringify(sel)}, ${arg.fx}, ${arg.fy})`
          : kind === 'leave' ? `__ZT.leave(${JSON.stringify(sel)})`
          : kind === 'nth' ? `__ZT.nth(${JSON.stringify(sel)}, ${arg})`
          : kind === 'n' ? `document.querySelectorAll(${JSON.stringify(sel)}).length`
          : String(sel);
        const r = await c.evalJson(expr);
        if (r && r.error) { noteException(`${label} (page read)`, r.error); return { miss: true }; }
        const v = r ? r.value : undefined;
        if (v === MISSING) { need(false, `${label} — page node ${sel} present`); return { miss: true }; }
        if (kind === 'n' || kind === 'raw') { need(true, `${label} — page query ran`); return { v }; }
        if (/^(act|move|leave|nth)/.test(kind)) {
          const done = need(v === 'ok', `${label} — target ${sel} present`);
          if (!done) skip(1, `${label} dependents`);
          return { v, done };
        }
        need(true, `${label} — page node ${sel} present`);
        return { v };
      }
      // IIFE probes that report their own missing host (`{ err: 'no-hud' }`): gate
      // on the returned shape so a later property read cannot throw.
      async function pgObj(expr, label, key) {
        const r = await c.evalJson(expr);
        if (r && r.error) { noteException(`${label} (page probe)`, r.error); return { miss: true }; }
        const v = r ? r.value : undefined;
        if (!v || typeof v !== 'object' || v[key] === undefined) {
          need(false, `${label} — probe returned a ${key} field`, v);
          return { miss: true };
        }
        need(true, `${label} — probe returned a ${key} field`);
        return { v };
      }
      // Structured values handed back as JSON text: parse only what actually arrived.
      async function pgJson(expr, label) {
        const r = await c.evalJson(expr);
        if (r && r.error) { noteException(`${label} (page json)`, r.error); return { miss: true }; }
        if (typeof r.value !== 'string') { need(false, `${label} — page returned JSON text`, r.value); return { miss: true }; }
        try { return { v: JSON.parse(r.value) }; } catch (e) { noteException(`${label} (parse)`, e); return { miss: true }; }
      }

      const SID = 'sess_recent';
      const laneSpeed = {
        sessionId: SID,
        sessionAvgTps: 190.5,
        lastTps: 200,
        lastTtftMs: 900,
        peakTps: 220,
        sampleCount: 2,
        mainOutTokens: 92078,
        mainReqCount: 132,
        recent: [
          { idx: 1, tps: 181, out: 380, ttftMs: 900, ts: BASE_NOW - 60000, hit: 0.9 },
          { idx: 2, tps: 200, out: 400, ttftMs: 900, ts: BASE_NOW - 1000, hit: 0.9 },
        ],
        cacheAnomaly: null,
        cacheEvents: { events: [], latest: null },
        subagentTokens: 0,
        subagentActive: false,
        ownTokens: 5400,
        subagentCount: 0,
        subagentAvgTps: null,
        subagentsTruncated: false,
        subagentTypes: [],
        subagents: [],
        subPeakTps: null,
        subCtxMaxPct: null,
      };
      // the page's Date.now() is the real wall clock (≈4 days after the
      // BASE_NOW fixture stamps), so the payload stamps ride the page clock
      // or the 10-minute 活跃 window would be empty by construction
      const clock = await pg('raw', 'Date.now()', 'page wall clock readable');
      const pageNow = clock.v;
      const catalogPayload = {
        sessions: [
          { sessionId: SID, title: 'recent lane', directory: '/tmp/recent', updated: pageNow - 1000, requests: 2, generating: true, subagentCount: 0, subagentRunning: 0, subagentTokens: 0, subagentActive: false, speed: laneSpeed },
          { sessionId: 'sess_swarm', title: 'swarm lane', directory: '/tmp/swarm', updated: pageNow - 2000, requests: 1, generating: false, subagentCount: 5, subagentRunning: 3, subagentTokens: 18400, subagentActive: true, speed: null },
          { sessionId: 'sess_idle', title: 'idle lane', directory: '/tmp/idle', updated: pageNow - 3000, requests: 1, generating: false, subagentCount: 0, subagentRunning: 0, subagentTokens: 0, subagentActive: false, speed: null },
        ],
        truncated: false,
        windowMs: 24 * 3600 * 1000,
      };
      await c.evalJson(`window.__zprism.setData(${JSON.stringify({
        quota: null, reset: null, usage: null, speed: laneSpeed, catalog: catalogPayload, ts: Date.now(),
      })})`);

      await pg('exId', 'zp-lanes', 'lanes block mounts in HUD body');
      const laneCount = await pg('n', '#zp-lanes .zp-lane', 'HUD lane count');
      if (!laneCount.miss) ok(laneCount.v === 2, 'HUD lanes list the main-side lane AND the swarm-only lane (2 of 3)', laneCount.v);
      const laneAttr = await pg('attr', '#zp-lanes .zp-lane', 'first lane id attribute', 'data-zp-lane');
      if (!laneAttr.miss) ok(laneAttr.v === SID, 'first lane is the focused session', laneAttr.v);

      /* the reported defect, pinned on the DOM: a paused main session with a
       * live swarm produced no lane at all, so the swarm-only row must be
       * listed, carry the lit dot, and explain itself with its own tip. The tip
       * assert is a must-differ against the main-side lane's tip rather than a
       * string match, so it holds in both languages. */
      const swarmLane = await pgJson(`(function(){
        var el = document.querySelector('#zp-lanes .zp-lane[data-zp-lane="sess_swarm"]');
        if (!el) return JSON.stringify({ missing: 'swarm-only lane is not listed' });
        var dot = el.querySelector('.zp-lane-dot');
        var pl = el.querySelector('.zp-lane-swarm');
        return JSON.stringify({
          dotGen: dot ? (dot.classList.contains('gen') ? 1 : 0) : -1,
          dotTip: dot ? String(dot.getAttribute('title') || '') : '',
          pillRun: pl ? (pl.classList.contains('run') ? 1 : 0) : -1,
          pillTxt: pl ? String(pl.textContent).trim() : '',
        });
      })()`, 'swarm-only lane probe');
      if (!swarmLane.miss && need(swarmLane.v.missing === undefined, 'swarm-only lane is listed in the HUD', swarmLane.v)) {
        ok(swarmLane.v.dotGen === 1, 'swarm-only lane lights the generating dot', swarmLane.v);
        const mainTip = await pg('attr', '#zp-lanes .zp-lane .zp-lane-dot', 'main-side lane dot tip', 'title');
        if (!mainTip.miss) {
          ok(swarmLane.v.dotTip.length > 0 && swarmLane.v.dotTip !== mainTip.v,
            'the swarm-only dot explains the swarm, not the main-side settle window', { swarm: swarmLane.v.dotTip, main: mainTip.v });
        } else skip(1, 'the swarm-only dot explains the swarm, not the main-side settle window');
        ok(swarmLane.v.pillRun === 1, 'swarm pill shows the run state off the flag, not the in-flight count', swarmLane.v);
      } else skip(3, 'swarm-only lane unavailable');

      const pill = await pg('txt', '#zp-lanes .zp-lane-swarm', 'swarm pill renders on the swarm lane');
      if (!pill.miss) {
        ok(pill.v.includes('3/5'), 'pill uses running/total (3/5) semantics', pill.v);
      } else skip(1, 'swarm pill absent');

      /* ---- 布局：定宽面板 + 两行泳道 + 零溢出 ----------------------------
       * 制造态三件套：先塞进截图 1 形状的宽内容（长会话名 / 长模型名 / 12/11
       * 蜂群 / 大 tok 数），再断言 ① 面板计算宽度是 280px ② 任何后代都不越过
       * 面板右边界 ③ 名字确实被 CSS 省略号裁掉（scrollWidth > clientWidth，
       * 证明夹具真的宽，不是静默跳过了状态）④ 无墨迹溢出——盒几何对
       * overflow:visible 的画出越界结构性失明，叶元素布局溢出必须被裁切。 */
      const SPILL_EXPR = `(function(){
        var hud = document.getElementById('zprism-hud');
        if (!hud) return { err: 'no-hud' };
        var hr = hud.getBoundingClientRect();
        var worst = 0, tag = '', ink = [];
        var els = hud.querySelectorAll('*');
        for (var i = 0; i < els.length; i++) {
          var el = els[i];
          var b = el.getBoundingClientRect();
          if (!b.width || !b.height) continue;
          var over = b.right - hr.right;
          if (over > worst) { worst = over; tag = (el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className) || el.tagName; }
          if (!el.children.length && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'visible') {
            ink.push({ sel: (el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className) || el.tagName, text: (el.textContent || '').trim().slice(0, 24), d: el.scrollWidth - el.clientWidth });
          }
        }
        var cs = getComputedStyle(hud);
        return { spill: Math.round(worst * 10) / 10, tag: tag, ink: ink, w: Math.round(hr.width), cssW: cs.width, box: cs.boxSizing };
      })()`;
      const WIDE_CATALOG = {
        sessions: [
          // title = 23 CJK + 16 ASCII = 39 chars (< LANE_TITLE_MAX 40: the payload's
      // DOM-size guard stays off and CSS ellipsis does the trimming). The ASCII
      // run makes the overflow font-metric-independent — the HUD name row is
      // monospace (0.6em advance ≈ 6.3px at 10.5px) and on a CI runner without
      // CJK fonts the CJK glyphs fall back to tofu AT THAT SAME MONO ADVANCE,
      // so a pure CJK title FITS the ~153px name box and nameClipped reads
      // false (the Linux CI failure of 2026-12-08). Worst-case floor with the
      // suffix: 39 × 0.5em ≈ 205px > box under ANY font. Never make this title
      // purely CJK again.
      { sessionId: SID, title: '重构蜂群泳道成两行并修掉右边界溢出这个显示缺陷' + 'glm-5.3-flash-cp', directory: '/tmp/very/long/nested/workspace/directory', updated: pageNow - 1000, requests: 9, generating: true, subagentCount: 12, subagentRunning: 11, subagentTokens: 1234567, subagentActive: true, speed: Object.assign({}, laneSpeed, { subagentCount: 12, subagentRunning: 11, subagentTokens: 1234567 }) },
          { sessionId: 'sess_swarm', title: 'glm coding plan peak badge 峰谷倍率与重置卡联动', directory: '/tmp/b', updated: pageNow - 2000, requests: 8, generating: true, subagentCount: 11, subagentRunning: 11, subagentTokens: 987654, subagentActive: true, speed: Object.assign({}, laneSpeed, { sessionId: 'sess_swarm' }) },
        ],
        truncated: false,
        windowMs: 24 * 3600 * 1000,
      };
      await c.evalJson(`window.__zprism.setData(${JSON.stringify({
        quota: null, reset: null, ts: Date.now(),
        usage: {
          tokensIn: 12345678, tokensOut: 2345678, cacheRead: 34567890, requests: 132,
          models: [
            { model: 'provider/zcode-glm-5.3-flash-codingplan', count: 28 },
            { model: 'provider/glm-4.6-air-thinking-mode', count: 17 },
            { model: 'kimi-k2.5-enterprise-long-identifier', count: 3 },
          ],
        },
        speed: laneSpeed, catalog: WIDE_CATALOG,
      })})`);
      const wideP = await pgObj(SPILL_EXPR, 'wide fixture spill probe', 'spill');
      if (!wideP.miss) {
        const wide = wideP.v;
        ok(
          wide.box === 'border-box' && wide.cssW === '280px' && wide.w === 280 && wide.spill <= 0.5,
          'wide fixture: panel stays 280px (border-box) and nothing crosses its right edge',
          wide,
        );
        ok(
          Array.isArray(wide.ink) && wide.ink.length === 0,
          'wide fixture: every layout overflow is clipped — no leaf paints past its own box',
          wide.ink,
        );
      } else skip(2, 'spill probe had no HUD to measure');
      const landed = await pgObj(`(function(){
        var n = document.querySelector('#zp-lanes .zp-lane-name');
        var row = document.querySelector('#zprism-hud .zp-mrow');
        var lane = document.querySelector('#zp-lanes .zp-lane');
        var hud = document.getElementById('zprism-hud');
        if (!hud) return { err: 'no-hud', nameClipped: null };
        var chip = row && row.firstElementChild;
        return {
          nameClipped: n ? n.scrollWidth > n.clientWidth : null,
          nameText: n ? n.textContent : null,
          nameInPanel: n ? (n.getBoundingClientRect().right <= document.getElementById('zprism-hud').getBoundingClientRect().right + 0.5) : null,
          twoLine: Boolean(lane && lane.querySelector('.zp-lane-l2')),
          laneH: lane ? Math.round(lane.getBoundingClientRect().height) : 0,
          chips: row ? row.children.length : 0,
          chipGap: row ? getComputedStyle(row).columnGap : null,
          chipNowrap: chip ? getComputedStyle(chip).whiteSpace : null,
          // line 2 numbers must land on the same right edge as line 1's pill,
          // otherwise the panel reads as two ragged columns
          l2VsPill: (function () {
            var l2 = lane && lane.querySelector('.zp-lane-right');
            var pill = lane && lane.querySelector('.zp-lane-swarm');
            if (!l2 || !pill) return null;
            return Math.round((l2.getBoundingClientRect().right - pill.getBoundingClientRect().right) * 10) / 10;
          })(),
        };
      })()`, 'lane layout landed probe', 'nameClipped');
      if (!landed.miss) {
        const l = landed.v;
        ok(
          l.nameClipped === true && l.nameInPanel === true &&
            l.nameText === WIDE_CATALOG.sessions[0].title,
          'manufactured state landed: long lane title overflows and is ellipsized by CSS, not by JS truncation (full text reaches the DOM intact)',
          l,
        );
        ok(l.twoLine === true && l.laneH > 26, 'lane rows render two lines (name+pill / spark+tps+meta)', l);
        ok(l.l2VsPill !== null && Math.abs(l.l2VsPill) <= 1,
          'lane line 2 is flush right with line 1\u2019s swarm pill (margin-left:auto on .zp-lane-right)', l);
        ok(l.chips === 3 && l.chipNowrap === 'nowrap' && parseFloat(l.chipGap) > 0,
          'model row renders atomic chips (3 nowrap spans separated by column-gap)', l);
      } else skip(4, 'lane/model nodes unavailable for the landed probe');

      // 域响应：面板宽度可调 240–360，两端都不许溢出
      const hwOk = await pg('raw', `(function(){ var a = window.__zprism; return a && a.settings && typeof a.settings.hudWidth === 'function' ? 'ok' : __ZT.M; })()`, 'hudWidth bridge present');
      if (hwOk.miss) skip(6, 'hudWidth bridge unavailable — width domain not exercised');
      if (hwOk.v === 'ok') {
        await c.evalJson(`window.__zprism.settings.hudWidth(240)`);
        const wMin = await pgObj(SPILL_EXPR, 'spill probe at hudWidth 240', 'spill');
        await c.evalJson(`window.__zprism.settings.hudWidth(360)`);
        const wMax = await pgObj(SPILL_EXPR, 'spill probe at hudWidth 360', 'spill');
        if (!wMin.miss && !wMax.miss) {
          ok(wMin.v.cssW === '240px' && wMin.v.spill <= 0.5, 'setHudWidth(240) narrows the panel with zero spill', wMin.v);
          ok(wMax.v.cssW === '360px' && wMax.v.spill <= 0.5, 'setHudWidth(360) widens the panel with zero spill', wMax.v);
          ok(wMin.v.ink.length === 0 && wMax.v.ink.length === 0,
            'hudWidth endpoints keep every layout overflow clipped (240px and 360px)', { wMinInk: wMin.v.ink, wMaxInk: wMax.v.ink });
        } else skip(3, 'spill probe could not measure the HUD at the width endpoints');
        await c.evalJson(`window.__zprism.settings.hudWidth(280)`);
      }

      // the pebble ignores the width: hidden state shrinks to the gem, not 280px
      const peb = await pgObj(`(function(){
        var hud = document.getElementById('zprism-hud');
        if (!hud) return { err: 'no-hud' };
        hud.classList.add('zp-hidden');
        var w = Math.round(hud.getBoundingClientRect().width);
        hud.classList.remove('zp-hidden');
        return { pebbleW: w, backW: Math.round(hud.getBoundingClientRect().width) };
      })()`, 'pebble width probe', 'pebbleW');
      if (!peb.miss) ok(peb.v.pebbleW < 100 && peb.v.backW === 280, 'hidden pebble shrinks to the gem and restores 280px', peb.v);
      else skip(1, 'HUD node unavailable');

      // hand the original catalog back: §dashboard below reads api.data.catalog
      await c.evalJson(`window.__zprism.setData(${JSON.stringify({
        quota: null, reset: null, usage: null, speed: laneSpeed, catalog: catalogPayload, ts: Date.now(),
      })})`);

      // idle fallback: with no generating session the header stays as the
      // dashboard entry (user-picked "泳道头常驻") + empty hint, zero lane rows
      const seedIdle = await pg('raw', `(function(){
        var api = window.__zprism;
        if (!api || !api.data || !api.data.catalog || !api.data.catalog.sessions) return __ZT.M;
        var d = JSON.parse(JSON.stringify(api.data));
        d.catalog.sessions.forEach(function (s) { s.generating = false; s.subagentActive = false; });
        api.setData(d);
        return 'ok';
      })()`, 'idle catalog seeded');
      const idleHost = !seedIdle.miss;
      await pg('exId', 'zp-lanes', 'idle host keeps the lanes header (permanent dashboard entry)');
      const idleLanes = await pg('n', '#zp-lanes .zp-lane', 'idle lane rows');
      if (!idleLanes.miss) ok(idleLanes.v === 0, 'idle host renders zero lane rows', idleLanes.v);
      await pg('exId', 'zp-lanes-open', 'dashboard entry survives the idle state');
      const idleText = await pg('txtId', 'zp-lanes', 'idle lanes text');
      if (!idleText.miss) ok(String(idleText.v).length > 0, 'idle host shows the empty hint', idleText.v);
      // and the entry still opens the dashboard from the idle state
      const openIdle = await pg('actId', 'zp-lanes-open', 'click idle dashboard entry', 'click');
      if (openIdle.done) {
        const dashIdle = await pg('clsId', 'zprism-tps-dash', 'dashboard open from idle', 'open');
        if (!dashIdle.miss) ok(dashIdle.v === 1, 'dashboard opens from the idle header entry', dashIdle.v);
      } else skip(1, 'dashboard opens from the idle header entry');
      // restore the generating fixture for the following assertions
      // restore the authored fixture wholesale: forcing both flags on would erase
      // the swarm-only shape the dashboard asserts below depend on
      const seedGen = await pg('raw', `(function(){
        var api = window.__zprism;
        if (!api || !api.setData || !api.data || !api.data.catalog || api.data.catalog.sessions.length < 2) return __ZT.M;
        api.setData(${JSON.stringify({ quota: null, reset: null, usage: null, speed: laneSpeed, catalog: catalogPayload, ts: Date.now() })});
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
        return 'ok';
      })()`, 'generating fixture restored');

      // drawer toggle (bubbling click on the pill)
      const clickPill = await pg('act', '#zp-lanes .zp-lane-swarm', 'click swarm pill', 'click');
      if (clickPill.done) {
        const drawer = await pg('cls', '#zp-lanes .zp-lane-drawer', 'drawer state', 'on');
        if (!drawer.miss) ok(drawer.v === 1, 'pill click expands the drawer', drawer.v);
      } else skip(1, 'pill click expands the drawer');

      // dashboard opens from the lanes header
      const clickOpen = await pg('actId', 'zp-lanes-open', 'click lanes header entry', 'click');
      if (!clickOpen.done) skip(5, 'dashboard entry node missing');
      if (clickOpen.done) {
        const dash = await pg('clsId', 'zprism-tps-dash', 'dashboard open state', 'open');
        if (!dash.miss) ok(dash.v === 1, 'dashboard opens from the lanes header', dash.v);
        const pool = await pg('n', '#zprism-tps-dash [data-zp-tpd-pool]', 'dashboard 24h pool rows');
        if (!pool.miss) ok(pool.v === 3, 'dashboard 24h pool lists all lanes', pool.v);
        // the A 口径: one predicate everywhere, so the chip, the gen filter and
        // the pool dot all count the swarm-only lane the HUD lane already shows
        const genChip = await pgJson(`(function(){
          var el = document.querySelector('#zprism-tps-dash [data-zp-tpd-filter="gen"] .zp-tpd-chip-n');
          return JSON.stringify({ v: el && el.firstChild ? String(el.firstChild.textContent).trim() : null });
        })()`, 'generating chip');
        if (!genChip.miss && need(genChip.v.v !== null, 'generating chip node present', genChip.v)) {
          ok(genChip.v.v === '2', 'generating chip counts the swarm-only lane too', genChip.v.v);
        } else skip(1, 'generating chip count');
        const poolDotSwarm = await pg('cls', '#zprism-tps-dash [data-zp-tpd-pool="sess_swarm"] .zp-tpd-pool-dot', 'pool dot of the swarm-only lane', 'gen');
        if (!poolDotSwarm.miss) ok(poolDotSwarm.v === 1, 'dashboard pool dot lights for the swarm-only lane', poolDotSwarm.v);
        else skip(1, 'pool dot of the swarm-only lane');
        await pg('ex', '#zprism-tps-dash .zp-tpd-big-n', 'detail big tps renders');
        await pg('ex', '#zprism-tps-dash svg', 'recent-segments curve svg renders');

        // the two session chips must read whole-session accounting; before the fix
        // 会话累计输出 was bound to lane.subagentTokens (swarm tokens) and read 0
        // for every subagent-free lane, while 会话请求数 echoed the narrower
        // sampleCount instead of the session's completed main turns
        const statChips = await pgJson(`(function(){
          var chips = document.querySelectorAll('#zprism-tps-dash .zp-tpd-stat4 .zp-tpd-chip-n');
          function t(i) { return i < chips.length ? String(chips[i].textContent).trim() : null; }
          return JSON.stringify({ count: chips.length, out: t(2), req: t(3) });
        })()`, 'stat4 session chips');
        if (!statChips.miss) {
          const hasOut = need(statChips.v.out !== null, 'stat4 session-output chip node present', statChips.v);
          if (hasOut) ok(statChips.v.out.indexOf('92.1K') === 0, 'session-output chip sums main-turn output tokens', statChips.v.out);
          else skip(1, 'session-output chip missing');
          const hasReq = need(statChips.v.req !== null, 'stat4 session-requests chip node present', statChips.v);
          if (hasReq) ok(statChips.v.req.indexOf('132') === 0, 'session-requests chip counts every completed main turn', statChips.v.req);
          else skip(1, 'session-requests chip missing');
        }
      }

      /* Q3 metric scope: the dashboard clarifies what each rate number means. The
       * wording itself is language-driven, so the load-bearing checks are identity
       * (peak + curve share one sentence, TTFT keeps its own) and that no scope
       * text leaked into a value. Exact EN/ZH strings are pinned in hud-i18n-quota. */
      const dashTips = await pgJson(`(function(){
        var spans = document.querySelectorAll('#zprism-tps-dash .zp-tpd-meta span');
        var info = document.getElementById('zp-tpd-curve-info');
        var t = function (el) { return el ? String(el.getAttribute('title') || '') : ''; };
        return JSON.stringify({ count: spans.length, hasInfo: info ? 1 : 0,
          ttft: t(spans[0]), ttftText: spans[0] ? String(spans[0].textContent) : '',
          peak: t(spans[1]), peakText: spans[1] ? String(spans[1].textContent) : '',
          info: t(info), infoText: info ? String(info.textContent) : '' });
      })()`, 'dashboard scope tooltips');
      if (!dashTips.miss && need(dashTips.v.count >= 2 && dashTips.v.hasInfo === 1,
        'tooltip targets (2 meta spans + curve info) present', dashTips.v)) {
        const dt = dashTips.v;
        ok(dt.ttft && dt.peak && dt.info && dt.peak === dt.info && dt.ttft !== dt.peak,
          'dashboard peak chip and curve label carry one shared scope sentence while TTFT keeps its own', dt);
        ok(!/^\s*[\d.,%\s\u2013\u2014-]+$/.test(dt.peak) && !/^\s*[\d.,%\s\u2013\u2014-]+$/.test(dt.ttft),
          'the scope tooltips are prose, not a second number rendered as data', dt);
        ok(/\d/.test(dt.peakText) && /\d/.test(dt.ttftText) && /\d/.test(dt.infoText) &&
          !/\u8f6e\u6b21|turns/.test(dt.peakText + dt.ttftText + dt.infoText),
          'the visible chip values stay numeric: the clarification lives only in the tooltip', dt);
      } else skip(3, 'tooltip targets missing - scope wording not evaluated');

      // hovering the rate curve surfaces that segment's numbers (vial-spark
      // idiom): idx, tps and the segment's own token count
      const hoverMove = await pg('move', '#zprism-tps-dash .zp-tpd-curve', 'hover curve right end', { fx: 0.9, fy: 0.5 });
      const hoverTxt = hoverMove.done ? await pg('txtId', 'zp-tpd-curve-info', 'curve hover readout') : { miss: true };
      if (!hoverTxt.miss) ok(String(hoverTxt.v).indexOf('#2') === 0 && String(hoverTxt.v).indexOf('200.0 t/s') > 0 && String(hoverTxt.v).indexOf('400 tok') > 0,
        'curve hover prints idx + tps + segment tokens', hoverTxt.v);
      if (hoverMove.done) {
        const hair1 = await pg('styId', 'zp-tpd-cxhair', 'crosshair inline display', 'display');
        const dot1 = await pg('styId', 'zp-tpd-cxdot', 'marker inline display', 'display');
        if (!hair1.miss && !dot1.miss) ok(hair1.v === '' && dot1.v === '', 'crosshair and point marker appear on hover', { hair: hair1.v, dot: dot1.v });
      }
      const hoverMove2 = await pg('move', '#zprism-tps-dash .zp-tpd-curve', 'hover curve left end', { fx: 0.1, fy: 0.5 });
      const hoverFirst = hoverMove2.done ? await pg('txtId', 'zp-tpd-curve-info', 'curve hover readout (left)') : { miss: true };
      if (!hoverFirst.miss) ok(String(hoverFirst.v).indexOf('#1') === 0 && String(hoverFirst.v).indexOf('181.0 t/s') > 0,
        'hover snaps to the nearest segment, not the last one', hoverFirst.v);
      const leave = await pg('leave', '#zprism-tps-dash', 'pointerleave the dashboard', null);
      const restored = leave.done ? await pg('txtId', 'zp-tpd-curve-info', 'curve label after leave') : { miss: true };
      if (!restored.miss) ok(String(restored.v).indexOf('近') === 0 || /last \d+ segments/.test(String(restored.v)),
        'leaving the curve restores the segment-count label', restored.v);
      if (leave.done) {
        const hair2 = await pg('styId', 'zp-tpd-cxhair', 'crosshair display after leave', 'display');
        if (!hair2.miss) ok(hair2.v === 'none', 'crosshair hides again after pointerleave', hair2.v);
      }

      // filter chips: 生成中 tab keeps the two generating lanes
      const clickGen = await pg('act', '#zprism-tps-dash [data-zp-tpd-filter="gen"]', 'click 生成中 filter', 'click');
      if (clickGen.done) {
        const poolGen = await pg('n', '#zprism-tps-dash [data-zp-tpd-pool]', '生成中 pool rows');
        if (!poolGen.miss) ok(poolGen.v === 2, '生成中 filter keeps generating lanes only', poolGen.v);
        const genOn = await pg('cls', '#zprism-tps-dash [data-zp-tpd-filter="gen"]', '生成中 chip state', 'on');
        if (!genOn.miss) ok(genOn.v === 1, 'active filter chip highlighted', genOn.v);

        // since 口径 A the 生成中 sentence is PER LEG: a lane lit by its main leg
        // reads the aggregate window sentence (the same one the pool-level chip
        // carries, because the chip counts both legs), a swarm-only lane reads its
        // own. What must never drift is that ONE lane explains itself with ONE
        // sentence at every place it appears — keyed by session, because a
        // first-match sweep passes by fixture order instead of by contract.
        const genTips = await pgJson(`(function(){
          var t = function (el) { return el ? String(el.getAttribute('title') || '') : null; };
          var dash = document.getElementById('zprism-tps-dash');
          if (!dash) return JSON.stringify({ err: 'no-dash' });
          var lanes = {};
          [].forEach.call(document.querySelectorAll('#zp-lanes .zp-lane[data-zp-lane]'), function (row) {
            var d = row.querySelector('.zp-lane-dot.gen');
            if (d) lanes[row.getAttribute('data-zp-lane')] = t(d);
          });
          var pool = {};
          [].forEach.call(dash.querySelectorAll('[data-zp-tpd-pool]'), function (row) {
            var d = row.querySelector('.zp-tpd-pool-dot.gen');
            if (d) pool[row.getAttribute('data-zp-tpd-pool')] = t(d);
          });
          var selRow = dash.querySelector('.zp-tpd-pool-item.sel');
          return JSON.stringify({
            lanes: lanes, pool: pool, badge: t(dash.querySelector('.zp-tpd-badge.gen')),
            selId: selRow ? selRow.getAttribute('data-zp-tpd-pool') : null,
            chip: t(dash.querySelector('[data-zp-tpd-filter="gen"]'))
          });
        })()`, 'generating affordance tooltips keyed by session');
        if (!genTips.miss && need(!genTips.v.err, 'dashboard still mounted for the tooltip sweep', genTips.v)) {
          const gt = genTips.v;
          const litIds = Object.keys(gt.lanes);
          const keyed = need(litIds.length === 2 && litIds.every((id) => typeof gt.pool[id] === 'string' && gt.pool[id].length > 0),
            'both lit lanes expose a lane dot AND a pool dot tooltip', gt);
          if (keyed) {
            for (const id of litIds) {
              const own = [gt.lanes[id], gt.pool[id]];
              const withBadge = id === gt.selId && typeof gt.badge === 'string' && gt.badge.length > 0;
              if (withBadge) own.push(gt.badge);
              ok(new Set(own).size === 1,
                `lane ${id} reads one sentence across lane dot / pool dot${withBadge ? ' / detail badge' : ''}`, own);
            }
            ok(typeof gt.chip === 'string' && gt.chip.length > 0 && gt.chip === gt.lanes[SID],
              'the pool-level 生成中 chip carries the aggregate (main-leg) sentence', { chip: gt.chip, mainLane: gt.lanes[SID] });
            ok(gt.lanes[SID] !== gt.lanes.sess_swarm,
              'a swarm-only lane explains itself differently from a main-leg lane',
              [gt.lanes[SID], gt.lanes.sess_swarm]);
            ok([gt.chip].concat(Object.keys(gt.lanes).map((id) => gt.lanes[id]), Object.keys(gt.pool).map((id) => gt.pool[id]))
              .every((x) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(String(x))),
              'the generating affordances render a sentence, never a bare i18n key name', gt);
          } else skip(4, 'affordance titles incomplete - contract not evaluated');
        } else skip(4, 'generating affordances missing - tooltip wiring not evaluated');
      }

      // 活跃 tab: idle lane updated 3s ago is active (10min window)
      const clickActive = await pg('act', '#zprism-tps-dash [data-zp-tpd-filter="active"]', 'click 活跃 filter', 'click');
      if (clickActive.done) {
        const poolAct = await pg('n', '#zprism-tps-dash [data-zp-tpd-pool]', '活跃 pool rows');
        if (!poolAct.miss) ok(poolAct.v === 3, '活跃 filter keeps recently-updated lanes', poolAct.v);
      }

      // back to 24h, pool switch to the swarm lane
      const clickAll = await pg('act', '#zprism-tps-dash [data-zp-tpd-filter="all"]', 'click 24h filter', 'click');
      const clickPool2 = clickAll.done ? await pg('nth', '#zprism-tps-dash [data-zp-tpd-pool]', 'click second pool row', 1) : { done: false };
      if (clickPool2.done) {
        const dnameR = await pg('txt', '#zprism-tps-dash .zp-tpd-dname', 'detail name');
        if (!dnameR.miss) ok(String(dnameR.v).includes('swarm'), 'pool click switches detail pane', dnameR.v);
        const detailR = await pg('txt', '#zprism-tps-dash .zp-tpd-detail', 'detail body');
        if (!detailR.miss) ok(String(detailR.v).includes('18.4K tok') && String(detailR.v).includes('3/5'),
          'swarm lane shows folded tokens + running/total (no cross-session agent rows)', String(detailR.v).slice(0, 120));
      }

      // an idle lane must not inherit the generating window: no gen class, no tooltip
      const clickIdle = await pg('act', '#zprism-tps-dash [data-zp-tpd-pool="sess_idle"]', 'select the idle lane', 'click');
      if (clickIdle.done) {
        const idleTitle = await pg('attr', '#zprism-tps-dash .zp-tpd-badge', 'idle detail badge title', 'title');
        const idleText = await pg('txt', '#zprism-tps-dash .zp-tpd-badge', 'idle detail badge text');
        if (!idleTitle.miss && !idleText.miss) ok(idleTitle.v === '' && String(idleText.v).trim() === '—',
          'an idle lane shows no generating badge and carries no generating tooltip', { title: idleTitle.v, text: idleText.v });
      }

      // outside pointerdown closes
      await c.evalJson(`(function(){
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
        return 'ok';
      })()`);
      const dashClosed = await pg('clsId', 'zprism-tps-dash', 'dashboard closed after outside click', 'open');
      if (!dashClosed.miss) ok(dashClosed.v === 0, 'outside pointerdown closes the dashboard', dashClosed.v);

      // lane click reopens with that lane selected
      const clickLane = await pg('act', '#zp-lanes .zp-lane', 'click first HUD lane', 'click');
      if (clickLane.done) {
        const dashRe = await pg('clsId', 'zprism-tps-dash', 'dashboard reopened by lane click', 'open');
        if (!dashRe.miss) ok(dashRe.v === 1, 'lane click reopens the dashboard', dashRe.v);
      } else skip(1, 'lane click reopens the dashboard');

      /* ---- pool lists the whole snapshot and scrolls inside the detail card
       * (review 2026-12-06: the 24h chip counted 11 while the list cut off at
       * 8, and the overlay grew well past the detail card's height) ---- */
      await c.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 760, deviceScaleFactor: 1, mobile: false });
      const poolLaneSpeed = (n) => ({
        sessionAvgTps: 90 + n, lastTps: 110 + n, lastTtftMs: 800, peakTps: 180 + n, sampleCount: 3,
        mainOutTokens: 1000 + n * 100, mainReqCount: 3,
        recent: [
          { idx: 1, tps: 95 + n, out: 300, ttftMs: 800, ts: BASE_NOW - 3000, hit: 0.9 },
          { idx: 2, tps: 110 + n, out: 320, ttftMs: 800, ts: BASE_NOW - 2000, hit: 0.9 },
          { idx: 3, tps: 100 + n, out: 310, ttftMs: 800, ts: BASE_NOW - 1000, hit: 0.9 },
        ],
      });
      const manyLanes = Array.from({ length: 11 }, (_, i) => ({
        sessionId: `sess_pool_${i}`, title: `pool lane ${i}`, directory: '/tmp/pool',
        updated: pageNow - i * 60000, requests: 3, generating: i === 0,
        subagentCount: 0, subagentRunning: 0, subagentTokens: 0, subagentActive: false,
        speed: poolLaneSpeed(i),
      }));
      await pg('raw', `(function(){
        var api = window.__zprism;
        if (!api || !api.data || !api.data.catalog || !api.data.catalog.sessions) return __ZT.M;
        var d = JSON.parse(JSON.stringify(api.data));
        d.catalog.sessions = ${JSON.stringify(manyLanes)};
        d.catalog.truncated = false;
        api.setData(d);
        return 'ok';
      })()`, '11-lane catalog seeded');
      const poolGeomR = await pgJson(`(function(){
        var el = document.getElementById('zprism-tps-dash');
        if (!el) return JSON.stringify({ missing: 'zprism-tps-dash' });
        function box(sel) { var e = el.querySelector(sel); return e ? { h: Math.round(e.getBoundingClientRect().height) } : null; }
        var pool = box('.zp-tpd-pool'), det = box('.zp-tpd-detail');
        var list = el.querySelector('.zp-tpd-pool-list');
        var chip = el.querySelector('[data-zp-tpd-filter="all"] .zp-tpd-chip-n');
        return JSON.stringify({
          rows: el.querySelectorAll('[data-zp-tpd-pool]').length,
          chip: chip && chip.firstChild ? String(chip.firstChild.textContent).trim() : null,
          poolH: pool ? pool.h : null,
          detH: det ? det.h : null,
          scrolls: list ? (list.scrollHeight - list.clientHeight > 1) : null,
          noRate: Array.prototype.filter.call(el.querySelectorAll('.zp-tpd-pool-tps'), function (t) {
            return t.textContent.indexOf('—') >= 0;
          }).length,
        });
      })()`, 'pool geometry probe');
      if (!poolGeomR.miss && need(poolGeomR.v.missing === undefined, 'pool probe reached the dashboard root', poolGeomR.v)) {
        const poolGeom = poolGeomR.v;
        ok(poolGeom.rows === 11, 'pool lists every catalog lane (no silent truncation)', poolGeom.rows);
        ok(poolGeom.noRate === 0, 'no listed lane falls back to a bare dash', poolGeom.noRate);
        if (need(poolGeom.chip !== null, '24h pool chip node present', poolGeom)) {
          ok(poolGeom.chip === '11', '24h chip counts the same lanes the pool lists', poolGeom.chip);
        } else skip(1, '24h pool chip missing');
        if (need(poolGeom.poolH !== null && poolGeom.detH !== null && poolGeom.scrolls !== null,
          'pool list / detail / scroll nodes present', poolGeom)) {
          ok(poolGeom.scrolls, 'overflowing pool scrolls inside its own card', poolGeom);
          ok(poolGeom.poolH <= poolGeom.detH + 1, 'pool never exceeds the detail card height', poolGeom);
        } else skip(2, 'pool geometry nodes missing');
      }
      // the pool chip must aggregate every lane's whole-session output (11 lanes
      // of 1000 + n*100 = 16500), not the last-14-segments window it used to read
      const cumR = await pgJson(`(function(){
        var chips = document.querySelectorAll('#zprism-tps-dash .zp-tpd-chips .zp-tpd-chip-n');
        return JSON.stringify({ n: chips.length, last: chips.length ? String(chips[chips.length - 1].textContent).trim() : null });
      })()`, 'cumulative output chip');
      if (!cumR.miss && need(cumR.v.last !== null, 'cumulative output chip node present', cumR.v)) {
        ok(cumR.v.last.indexOf('16.5K') === 0, 'pool chip sums whole-session output across all lanes', cumR.v.last);
      } else skip(1, 'cumulative output chip missing');
      // a snapshot that hit the data-layer cap must not read as an exact count
      await pg('raw', `(function(){
        var api = window.__zprism;
        if (!api || !api.data || !api.data.catalog) return __ZT.M;
        var d = JSON.parse(JSON.stringify(api.data));
        d.catalog.truncated = true;
        api.setData(d);
        return 'ok';
      })()`, 'truncated snapshot seeded');
      const cappedR = await pgJson(`(function(){
        var chip = document.querySelector('#zprism-tps-dash [data-zp-tpd-filter="all"] .zp-tpd-chip-n');
        return JSON.stringify({ v: chip && chip.firstChild ? String(chip.firstChild.textContent).trim() : null });
      })()`, 'capped 24h chip');
      if (!cappedR.miss && need(cappedR.v.v !== null, 'capped chip text node present', cappedR.v)) {
        ok(cappedR.v.v === '11+', 'capped snapshot marks the 24h chip with a trailing +', cappedR.v.v);
      } else skip(1, 'capped chip text missing');
      /* the TTFT clarification is one i18n key behind two surfaces: the dashboard
       * meta line and the vial trend row must print the identical sentence. Exact
       * EN/ZH literals are pinned in subagent-telemetry, so this is the identity. */
      const ttftShared = await pgJson(`(function(){
        function t(sel){ var e = document.querySelector(sel); return e ? String(e.getAttribute('title') || '') : null; }
        var dash = t('#zprism-tps-dash .zp-tpd-meta span');
        var api = window.__zprism;
        if (!api || !api.vial || !api.vial.open) return JSON.stringify({ dash: dash, vial: null, err: 'no-vial-api' });
        api.vial.open();
        var tab = document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="trend"]');
        if (tab) tab.click();
        var vial = t('#zprism-vial-pop .zp-vc-trow[data-zp-metric="ttft"]');
        if (api.vial.close) api.vial.close();
        return JSON.stringify({ dash: dash, vial: vial });
      })()`, 'ttft tooltip on dashboard and vial');
      if (!ttftShared.miss) {
        const ts2 = ttftShared.v;
        if (need(typeof ts2.dash === 'string' && ts2.dash.length > 0 && typeof ts2.vial === 'string' && ts2.vial.length > 0,
          'both TTFT surfaces expose a tooltip', ts2)) {
          ok(ts2.dash === ts2.vial, 'the TPS dashboard and the vial trend row explain TTFT with one identical sentence', ts2);
        } else skip(1, 'TTFT surfaces incomplete - identity not evaluated');
      } else skip(2, 'ttft tooltip probe missing - identity not evaluated');

      /* ---- 4 列统计网格：制造「超长标签」态，列宽与面板都不得被撑破 ---------
       * .zp-tpd-chips / .zp-tpd-stat4 的 ≤440px 窄窗分支已是 repeat(2,minmax(0,1fr))，
       * 宽窗还是 repeat(4,1fr)——1fr 的下限是 auto（min-content），一枚无断行机会的
       * 超长标签会把该列下限抬到文字宽度、把整张网格撑出面板（#19 账：离线钉落地前
       * 不改视觉）。离线制造该态：把首枚 chip 标签换成 72 字不断行串，断言 ① 四条
       * 轨道仍等宽 ② 网格与面板零横向溢出 ③ 末枚 chip 不越过网格右边界 ④ 标签在
       * 自家 chip 内换行（scrollWidth 不越界），测完原样还原文字。 */
      const chipGrid = await pgJson(`(function(){
        var dash = document.getElementById('zprism-tps-dash');
        if (!dash) return JSON.stringify({ missing: 'zprism-tps-dash' });
        var LONG = 'SUPERLONGCHIPLABEL'.repeat(4);
        function probe(sel) {
          var box = dash.querySelector(sel);
          if (!box) return { missing: sel };
          var ks = box.querySelectorAll('.zp-tpd-chip-k');
          var chips = box.querySelectorAll('.zp-tpd-chip');
          if (!ks.length || !chips.length) return { missing: sel + ' chips' };
          var saved = [];
          for (var i = 0; i < ks.length; i++) saved.push(ks[i].textContent);
          ks[0].textContent = LONG;
          var br = box.getBoundingClientRect();
          var cols = ((getComputedStyle(box).gridTemplateColumns || '').match(/-?[0-9.]+/g) || []).map(Number);
          var chipMax = 0, inkMax = 0;
          for (var j = 0; j < chips.length; j++) {
            var over = chips[j].getBoundingClientRect().right - br.right;
            if (over > chipMax) chipMax = over;
          }
          for (var m = 0; m < ks.length; m++) {
            var ink = ks[m].scrollWidth - ks[m].clientWidth;
            if (ink > inkMax) inkMax = ink;
          }
          var res = {
            n: cols.length,
            cols: cols.map(function (v) { return Math.round(v * 10) / 10; }),
            spread: cols.length ? Math.round((Math.max.apply(null, cols) - Math.min.apply(null, cols)) * 10) / 10 : -1,
            boxOver: box.scrollWidth - box.clientWidth,
            dashOver: dash.scrollWidth - dash.clientWidth,
            chipOver: Math.round(chipMax * 10) / 10,
            inkOver: inkMax,
            restored: false
          };
          for (var t = 0; t < ks.length; t++) ks[t].textContent = saved[t];
          res.restored = ks[0].textContent !== LONG;
          return res;
        }
        return JSON.stringify({ chips: probe('.zp-tpd-chips'), stat4: probe('.zp-tpd-stat4') });
      })()`, 'four-column stat grids under a long chip label');
      if (!chipGrid.miss) {
        const cg = chipGrid.v;
        for (const key of ['chips', 'stat4']) {
          const g = cg[key];
          if (!g || g.missing !== undefined) {
            need(false, `${key}: 4-column grid probe reached its node`, g || cg);
            skip(4, `${key}: grid geometry not evaluated`);
            continue;
          }
          ok(g.restored, `${key}: long-label fixture restored the chip label`, g);
          ok(g.n === 4 && g.spread <= 1, `${key}: 4 equal tracks survive a long label`, g);
          ok(g.boxOver <= 1 && g.dashOver <= 1 && g.chipOver <= 1,
            `${key}: the long label never widens the grid or panel`, g);
          ok(g.inkOver <= 1, `${key}: the long label wraps inside its own chip`, g);
        }
      } else skip(4, 'chip grid probe missing');
      await c.send('Emulation.clearDeviceMetricsOverride');

      /* ---- 6. 真实数据函数 → DOM 契约链（P3）------------------------------
       * 手写 catalog 夹具只能证明「载荷会这样画」，证明不了「数据面哪个字段绑到页面
       * 哪个数字」。本阶段换上文件头那份独立 SQLite 夹具，调用真 fetchSessionCatalog()，
       * 返回值交给 setData，再按唯一 SID 点选 lane 逐值断言。
       * 时钟对齐：行戳锚在数据面固定时钟 BASE_NOW，页面 Date.now() 是真实墙上时钟，
       * 所以只把 lane.updated 平移（BASE_NOW→pageNow 的同一个偏移量），相对新旧不变；
       * 数值断言读的是 token/毫秒，与平移无关。期望值两两互异（100.0 / 200.0 / 50.0 /
       * 1.2s / 2 段 / 302 tok / 3 次），任何交叉误绑都必须打红。 */
      const P3_PROBE = `(function(){
        var d = document.getElementById('zprism-tps-dash');
        if (!d) return JSON.stringify({ err: 'no-dash' });
        function txt(sel) { var e = d.querySelector(sel); return e ? String(e.textContent || '').trim() : null; }
        function head(e) { if (!e) return null; var n = e.firstChild; return String(n && n.nodeType === 3 ? n.textContent : (e.textContent || '')).trim(); }
        var chips = [], cs = d.querySelectorAll('.zp-tpd-stat4 .zp-tpd-chip');
        for (var i = 0; i < cs.length; i++) chips.push(head(cs[i].querySelector('.zp-tpd-chip-n')));
        var spans = [], ss = d.querySelectorAll('.zp-tpd-meta > span');
        for (var j = 0; j < ss.length; j++) { var b = ss[j].querySelector('b'); spans.push({ v: b ? String(b.textContent).trim() : null, title: String(ss[j].getAttribute('title') || '') }); }
        var sel = d.querySelector('.zp-tpd-pool-item.sel');
        var bd = d.querySelector('.zp-tpd-badge');
        return JSON.stringify({
          name: txt('.zp-tpd-dname'), badge: txt('.zp-tpd-badge'),
          badgeTitle: bd ? String(bd.getAttribute('title') || '') : null,
          big: txt('.zp-tpd-big-n'), spans: spans, segs: head(d.querySelector('.zp-tpd-meta > b')),
          chips: chips, curveInfo: (function(){ var e = document.getElementById('zp-tpd-curve-info'); return e ? String(e.textContent || '').trim() : null; })(),
          curveSvg: d.querySelectorAll('svg.zp-tpd-curve').length, noCurve: d.querySelectorAll('.zp-tpd-nocurve').length,
          selRow: sel ? String(sel.getAttribute('data-zp-tpd-pool')) : null,
          poolRows: d.querySelectorAll('[data-zp-tpd-pool]').length,
          empty: d.querySelectorAll('.zp-tpd-empty').length,
        });
      })()`;
      // select a pool lane by its unique sid and read the detail pane back; the
      // .sel row is checked first so "auto-picked the first lane" can never pass
      async function p3Select(sid, label) {
        const clicked = await pg('act', `#zprism-tps-dash [data-zp-tpd-pool="${sid}"]`, `${label}: pool row ${sid} clickable`, 'click');
        if (!clicked.done) { skip(1, `${label} dependents`); return null; }
        const sel = await pg('attr', '#zprism-tps-dash .zp-tpd-pool-item.sel', `${label}: selected pool row`, 'data-zp-tpd-pool');
        if (sel.miss) return null;
        if (!need(sel.v === sid, `${label}: selection landed on ${sid}`, sel.v)) return null;
        const probe = await pgJson(P3_PROBE, `${label}: dashboard detail readout`);
        if (probe.miss) return null;
        if (!need(probe.v.err === undefined, `${label}: detail pane rendered a lane`, probe.v)) return null;
        return probe.v;
      }
      try {
        console.log('6. real fetchSessionCatalog() -> payload DOM chain:');
        const isOpen = await pg('clsId', 'zprism-tps-dash', 'dashboard open for the real-chain stage', 'open');
        if (!isOpen.miss && isOpen.v === 0) {
          const reopen = await pg('act', '#zp-lanes .zp-lane', 'reopen the dashboard by lane click', 'click');
          if (reopen.done) ok((await pg('clsId', 'zprism-tps-dash', 'dashboard reopened')).v === 1, 'dashboard is open for the real-chain stage');
        }
        // remember the handwritten db's lane set as it stands, so the restore leg
        // proves "nothing changed" without hard-coding a count another branch's
        // fixture may move
        const beforeIds = fetchSessionCatalog().sessions.map((s) => s.sessionId).join('|');
        closeUsageDb();
        process.env.ZPRISM_USAGE_DB = cdbPath;
        resetDataPlaneForTest();
        setNowFn(() => BASE_NOW); // the pin survives a reset; state it, do not assume it
        const cat3 = fetchSessionCatalog();
        const lane3 = (sid) => cat3.sessions.find((s) => s.sessionId === sid) || null;
        const P3_TITLES = { [C_MAIN]: 'main', [C_NOFT]: 'noft', [C_REASON]: 'reason', [C_ALLBAD]: 'allbad' };
        const m3 = need(lane3(C_MAIN), 'real catalog exposes the contract lane', cat3.sessions.map((s) => s.sessionId));
        if (m3) {
          const sp = lane3(C_MAIN).speed;
          if (need(sp, 'contract lane carries a speed pass', lane3(C_MAIN))) {
            ok(sp.sessionAvgTps === 100, 'data: weighted average over sampled segments (300 tok / 3s = 100.0)', sp.sessionAvgTps);
            ok(sp.peakTps === 200, 'data: peak comes from the fastest segment (200.0)', sp.peakTps);
            ok(sp.lastTps === 50, 'data: last valid segment wins, not the newest row (50.0)', sp.lastTps);
            ok(sp.lastTtftMs === 1200, 'data: TTFT is that last valid sample\'s own first token (1200ms)', sp.lastTtftMs);
            ok(sp.sampleCount === 2, 'data: the sub-200ms row is excluded from the segment count', sp.sampleCount);
            ok(sp.mainOutTokens === 302, 'data: ledger output includes the unsampled 2-tok row (302)', sp.mainOutTokens);
            ok(sp.mainReqCount === 3, 'data: ledger requests count every completed turn (3)', sp.mainReqCount);
            ok(Array.isArray(sp.recent) && sp.recent.length === 2, 'data: curve input holds the valid segments only', sp.recent);
            if (Array.isArray(sp.recent) && sp.recent.length === 2) {
              ok(sp.recent.map((p) => p.tps).join(',') === '200,50', 'data: curve points keep per-segment rates', sp.recent.map((p) => p.tps));
              ok(sp.recent.map((p) => p.ttftMs).join(',') === '800,1200', 'data: curve points keep per-segment TTFTs', sp.recent.map((p) => p.ttftMs));
              ok(sp.mainOutTokens - sp.recent.reduce((a, p) => a + p.out, 0) === 2, 'data: ledger minus curve tokens is exactly the excluded row', { ledger: sp.mainOutTokens, curve: sp.recent.map((p) => p.out) });
            } else skip(3, 'curve input incomplete - point-level bindings not evaluated');
          } else skip(9, 'contract lane has no speed object - per-value data asserts not evaluated');
          // boundary lanes: same chain, different sample validity
          const n3 = lane3(C_NOFT);
          if (need(n3, 'no-first-token lane appears in the real catalog')) {
            ok(n3.speed.sampleCount === 0 && n3.speed.lastTps === null, 'data: reasoning 0 without first_token_at yields no TPS sample', n3.speed);
            ok(n3.speed.mainOutTokens === 77 && n3.speed.mainReqCount === 1, 'data: an unsampled turn still counts in output and requests', { out: n3.speed.mainOutTokens, reqs: n3.speed.mainReqCount });
          } else skip(2, 'noft lane absent');
          const r3 = lane3(C_REASON);
          if (need(r3, 'reasoning lane appears in the real catalog')) {
            ok(r3.speed.sampleCount === 2 && r3.speed.lastTps === 50, 'data: reasoning with a started->completed window still samples (50.0)', r3.speed);
            ok(r3.speed.lastTtftMs === null, 'data: no first-token time means NO TTFT - the earlier 500ms sample is not reused', r3.speed.lastTtftMs);
          } else skip(2, 'reasoning lane absent');
          const a3 = lane3(C_ALLBAD);
          if (need(a3, 'sub-floor lane appears in the real catalog')) {
            ok(a3.speed.sampleCount === 0 && a3.speed.peakTps === null, 'data: a lane whose only row is under the floor has no rate at all', a3.speed);
            ok(a3.speed.mainOutTokens === 8 && a3.speed.mainReqCount === 1, 'data: even an all-invalid lane keeps its ledger (8 tok / 1 req)', { out: a3.speed.mainOutTokens, reqs: a3.speed.mainReqCount });
          } else skip(2, 'all-invalid lane absent');
          // return-value isolation: the cached snapshot must survive a caller mutation
          const iso = fetchSessionCatalog();
          const isoLane = lane3(C_MAIN) && iso.sessions.find((s) => s.sessionId === C_MAIN);
          if (need(isoLane && isoLane.speed.recent[0], 'isolated re-read exposes the contract lane')) {
            isoLane.speed.recent[0].tps = 99999;
            isoLane.speed.recent[0].out = -1;
            const hits0 = getDataPlaneStats().catalogCacheHits;
            const iso2 = fetchSessionCatalog();
            ok(getDataPlaneStats().catalogCacheHits === hits0 + 1, 're-read without any db write is a cache hit (so the next assert tests the copy, not a recompute)');
            const iso2Lane = iso2.sessions.find((s) => s.sessionId === C_MAIN);
            ok(!!iso2Lane && iso2Lane.speed.recent[0].tps === 200 && iso2Lane.speed.recent[0].out === 200,
              'mutating a returned catalog cannot rewrite the cached recent series',
              iso2Lane ? iso2Lane.speed.recent[0] : null);
          } else skip(2, 'isolation re-read unavailable');
        } else skip(20, 'contract lane missing - real-chain data asserts not evaluated');

        // push the REAL catalog into the page (only lane.updated rides the clock offset)
        const pageCat = JSON.parse(JSON.stringify(cat3));
        for (const s of pageCat.sessions) s.updated = pageNow - Math.max(1000, BASE_NOW - Number(s.updated || BASE_NOW));
        await c.evalJson(`window.__zprism.setData(${JSON.stringify({
          quota: null, reset: null, usage: null, speed: null, catalog: pageCat, ts: Date.now(),
        })})`);
        const poolN = await pg('n', '#zprism-tps-dash [data-zp-tpd-pool]', 'pool lists the real catalog');
        if (!poolN.miss) ok(poolN.v === cat3.sessions.length, 'pool rows equal the lanes the data function returned', { dom: poolN.v, data: cat3.sessions.length });

        const EXP = {
          [C_MAIN]: { name: `${NEEDLE} main`, big: '≈50.0', ttft: '1.2s', peak: '200.0', segs: '2', chips: ['100.0', '200.0', '302', '3'], svg: 1 },
          [C_NOFT]: { name: `${NEEDLE} noft`, big: '≈—', ttft: null, peak: null, segs: '0', chips: ['—', '—', '77', '1'], svg: 0 },
          [C_REASON]: { name: `${NEEDLE} reason`, big: '≈50.0', ttft: null, peak: '50.0', segs: '2', chips: ['50.0', '50.0', '150', '2'], svg: 1 },
          [C_ALLBAD]: { name: `${NEEDLE} allbad`, big: '≈—', ttft: null, peak: null, segs: '0', chips: ['—', '—', '8', '1'], svg: 0 },
        };
        for (const sid of Object.keys(EXP)) {
          const e = EXP[sid];
          const dom = await p3Select(sid, `lane ${sid}`);
          if (!dom) { skip(6, `lane ${sid} detail not readable`); continue; }
          ok(dom.name === e.name, `DOM: ${sid} draws the title of the lane it selected`, dom.name);
          ok(dom.big === e.big, `DOM: ${sid} big rate is the last valid segment`, dom.big);
          const vals = (dom.spans || []).map((s) => s.v);
          if (e.ttft === null) {
            // the TTFT span is conditional, so a fallback to an earlier sample
            // would show up as an extra span - counted, never text-matched
            const want = e.peak === null ? 0 : 1;
            if (need(dom.spans.length === want, `DOM: ${sid} prints ${want} meta span(s) without a TTFT`, dom.spans)) {
              if (want === 1) ok(dom.spans[0].v === e.peak, `DOM: the one span left on ${sid} is the peak ${e.peak}`, dom.spans);
            } else skip(1, `lane ${sid} span shape wrong`);
          } else {
            ok(vals.indexOf(e.ttft) === 0, `DOM: ${sid} TTFT reads ${e.ttft} from the last valid sample`, dom.spans);
            ok(vals.indexOf(e.peak) === 1, `DOM: ${sid} peak reads ${e.peak} as the second meta value`, dom.spans);
          }
          ok(dom.segs === e.segs, `DOM: ${sid} segment counter is the sample count`, dom.segs);
          ok((dom.chips || []).join('|') === e.chips.join('|'), `DOM: ${sid} stat4 = avg|peak|ledger tok|requests`, dom.chips);
          ok(dom.curveSvg === e.svg, `DOM: ${sid} curve draws only from valid segments`, { svg: dom.curveSvg, info: dom.curveInfo });
          ok(String(dom.curveInfo || '').indexOf(e.segs) >= 0, `DOM: ${sid} curve label counts the same segments`, dom.curveInfo);
        }
        // per-point curve readout: each segment prints its OWN rate/tokens/TTFT
        const curveMain = await p3Select(C_MAIN, 'curve binding');
        if (curveMain) {
          const mvL = await pg('move', '#zprism-tps-dash .zp-tpd-curve', 'hover curve left point', { fx: 0.05, fy: 0.5 });
          const rdL = mvL.done ? await pg('txtId', 'zp-tpd-curve-info', 'curve readout (left)') : { miss: true };
          if (!rdL.miss) {
            ok(/^#1 · 200\.0 t\/s · 200 tok/.test(rdL.v), 'curve point 1 prints its own segment (200.0 t/s, 200 tok)', rdL.v);
            ok(/800ms$/.test(rdL.v), 'curve point 1 prints its own 800ms TTFT, not the session one', rdL.v);
          } else skip(2, 'curve readout not reachable');
          const mvR = await pg('move', '#zprism-tps-dash .zp-tpd-curve', 'hover curve right point', { fx: 0.95, fy: 0.5 });
          const rdR = mvR.done ? await pg('txtId', 'zp-tpd-curve-info', 'curve readout (right)') : { miss: true };
          if (!rdR.miss) {
            ok(/^#2 · 50\.0 t\/s · 100 tok/.test(rdR.v), 'curve point 2 prints its own segment (50.0 t/s, 100 tok)', rdR.v);
            ok(/1\.2s$/.test(rdR.v), 'curve point 2 is the segment the meta TTFT comes from', rdR.v);
          } else skip(2, 'curve readout not reachable');
          const lv = await pg('leave', '#zprism-tps-dash .zp-tpd-curve', 'leave the curve');
          if (lv.done) {
            const back = await pg('txtId', 'zp-tpd-curve-info', 'curve label after leave');
            if (!back.miss) ok(/2/.test(back.v) && !/#\d/.test(back.v), 'leaving restores the segment-count label', back.v);
          } else skip(1, 'curve leave not reachable');
        } else skip(5, 'curve lane not selectable');
        // 生成中 badge off the real chain: no presence row means no lit badge
        const badge3 = await p3Select(C_MAIN, 'badge binding');
        if (badge3) {
          ok(badge3.badge === '—' && badge3.badgeTitle === '', 'real catalog lanes without a presence row show no generating badge or tip', badge3);
        } else skip(1, 'badge lane not readable');

        // empty catalog straight from the data function (missing db path)
        closeUsageDb();
        process.env.ZPRISM_USAGE_DB = join(workDir, 'contract-missing.sqlite');
        resetDataPlaneForTest();
        const emptyCat = fetchSessionCatalog();
        const emptyOk = need(Array.isArray(emptyCat.sessions) && emptyCat.sessions.length === 0,
          'data: empty contract db returns empty lanes (never throws)', emptyCat);
        if (emptyOk) {
          await c.evalJson(`window.__zprism.setData(${JSON.stringify({
            quota: null, reset: null, usage: null, speed: null,
            catalog: { sessions: [], truncated: false, windowMs: 24 * 3600 * 1000 }, ts: Date.now(),
          })})`);
          const emptyDom = await pgJson(P3_PROBE, 'dashboard with an empty real catalog');
          if (!emptyDom.miss) ok(emptyDom.v.empty === 1 && emptyDom.v.poolRows === 0,
            'DOM: an empty catalog shows the empty state, never a stale pool', emptyDom.v);
          else skip(1, 'empty-state probe missing');
        } else skip(1, 'empty catalog not produced');

        // restore the hand-written db + fixture, then re-run the baseline reads
        closeUsageDb();
        process.env.ZPRISM_USAGE_DB = dbPath;
        resetDataPlaneForTest();
        setNowFn(() => BASE_NOW);
        const back3 = fetchSessionCatalog();
        const restored = need(beforeIds.split('|').length >= 8
            && back3.sessions.map((s) => s.sessionId).join('|') === beforeIds
            && back3.sessions[0] && back3.sessions[0].sessionId === 'sess_recent',
          'data: hand-written db restored with the pinned clock and the identical lane set',
          { before: beforeIds, after: back3.sessions.map((s) => s.sessionId).join('|') });
        if (restored) {
          await c.evalJson(`window.__zprism.setData(${JSON.stringify({
            quota: null, reset: null, usage: null, speed: laneSpeed, catalog: catalogPayload, ts: Date.now(),
          })})`);
          const leak = await pg('n', '#zprism-tps-dash [data-zp-tpd-pool^="zprism-p3-contract"]', 'contract lanes removed from the pool');
          if (!leak.miss) ok(leak.v === 0, 'the real-chain fixture leaves no lane behind in the pool', leak.v);
          const lanesBack = await pg('n', '#zp-lanes .zp-lane', 'HUD lane count after the restore');
          if (!lanesBack.miss) ok(lanesBack.v === 2, 'restored handwritten catalog renders the same 2 generating lanes', lanesBack.v);
          const firstBack = await pg('attr', '#zp-lanes .zp-lane', 'first HUD lane after the restore', 'data-zp-lane');
          if (!firstBack.miss) ok(firstBack.v === SID, 'first HUD lane is sess_recent again', firstBack.v);
          const backDom = await p3Select(SID, 'handwritten baseline');
          if (backDom) {
            ok(backDom.big === '≈200.0' && backDom.segs === '2', 'the handwritten baseline numbers (200.0 / 2 segs) render again', backDom);
          } else skip(1, 'baseline lane not selectable after the restore');
        } else skip(4, 'data-plane restore unproven - baseline DOM not re-run');
      } catch (e) {
        noteException('real-chain stage (remaining cases not evaluated)', e);
        closeUsageDb();
        process.env.ZPRISM_USAGE_DB = dbPath;
        resetDataPlaneForTest();
      }

      /* ---- 7. P2 (plan §5 R1): TPS detail-card layout matrix -----------------
       * Axis 1 = option B (maintainer, 2026-12-09): at ≤440px the chips row and
       * the stat4 row drop to two columns; the wide window keeps its four.
       * 16 core states (2 lang × {1710,360} × 2 themes × 2 content) + 8 breakpoint
       * states ({440,441,660,661} × 2 lang, dark, adversarial) = 24 per version.
       * Overflow is asserted on both axes (LESSONS #2/#23): nothing may cross the
       * panel's content box or the visible viewport, and a leaf whose content is
       * wider than its box must be CLIPPED, never painted past the edge — while
       * the value itself stays intact in textContent.
       */
      const P2_TITLE = 'zprism-p2-adversarial-session-title-that-keeps-goingglm-5.3-flash-cp';
      const P2_PATH = '/tmp/zprism-p2/probe/very/long/nested/workspace/directory';
      const P2_PROBE = `(function(){
        var d = document.getElementById('zprism-tps-dash');
        if (!d) return { err: 'no-dash' };
        if (!d.classList.contains('open')) return { err: 'dash-closed' };
        var dr = d.getBoundingClientRect(), cs = getComputedStyle(d), de = document.documentElement;
        var bl = parseFloat(cs.borderLeftWidth) || 0, br = parseFloat(cs.borderRightWidth) || 0;
        var sbw = d.offsetWidth - d.clientWidth - bl - br;
        var cL = dr.left + (parseFloat(cs.paddingLeft) || 0) + bl;
        var cR = dr.right - (parseFloat(cs.paddingRight) || 0) - br - sbw;
        var worst = 0, tag = '', ink = [];
        var els = d.querySelectorAll('*');
        for (var i = 0; i < els.length; i++) {
          var el = els[i], b = el.getBoundingClientRect();
          if (!b.width || !b.height) continue;
          var over = Math.max(b.right - cR, cL - b.left);
          if (over > worst) {
            worst = over;
            tag = (el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className) || el.tagName;
          }
          if (!el.children.length && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'visible') {
            ink.push({ sel: ((el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className) || el.tagName) + '', text: (el.textContent || '').trim().slice(0, 20), d: el.scrollWidth - el.clientWidth });
          }
        }
        var tracks = function (sel) {
          var e = d.querySelector(sel);
          return e ? getComputedStyle(e).gridTemplateColumns.split(' ').filter(Boolean).length : -1;
        };
        var cards = d.querySelectorAll('.zp-tpd-stat4 .zp-tpd-chip'), nums = [];
        for (var j = 0; j < cards.length; j++) nums.push((cards[j].textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 44));
        var root = getComputedStyle(de);
        var bigEl = d.querySelector('.zp-tpd-big'), nameEl = d.querySelector('.zp-tpd-dname');
        var labels = [];
        d.querySelectorAll('.zp-tpd-chips .zp-tpd-chip-k').forEach(function (e) { labels.push((e.textContent || '').trim()); });
        return {
          err: undefined, vw: window.innerWidth, clientW: de.clientWidth,
          dashL: Math.round(dr.left * 10) / 10, dashR: Math.round(dr.right * 10) / 10,
          dashW: Math.round(dr.width), cssW: cs.width,
          worst: Math.round(worst * 10) / 10, tag: tag, ink: ink,
          offscreen: Math.round(Math.max(0, dr.right - de.clientWidth, -dr.left) * 10) / 10,
          chipsTracks: tracks('.zp-tpd-chips'), statTracks: tracks('.zp-tpd-stat4'),
          cards: cards.length, nums: nums, labels: labels,
          big: bigEl ? (bigEl.textContent || '').replace(/\\s+/g, ' ').trim() : null,
          name: nameEl ? (nameEl.textContent || '').trim() : null,
          lang: (window.__zprism && __zprism.getLang && __zprism.getLang()) || null,
          hostDark: de.classList.contains('dark'),
          sig: [root.getPropertyValue('--color-brand').trim(), root.getPropertyValue('--color-selected').trim(),
            getComputedStyle(d).borderTopColor, getComputedStyle(d.querySelector('.zp-tpd-big-n') || d).color].join('|'),
        };
      })()`;
      const p2Catalog = (wide) => {
        const cat = JSON.parse(JSON.stringify(catalogPayload));
        if (wide) {
          cat.sessions.forEach((s) => {
            s.title = P2_TITLE;
            s.directory = P2_PATH;
            s.requests = 1234567;
            if (s.speed) s.speed = Object.assign({}, s.speed, { lastTps: 99999.9, sessionAvgTps: 88888.8, peakTps: 77777.7 });
          });
        }
        return `{ quota: null, reset: null, usage: null, speed: ${JSON.stringify(laneSpeed)}, catalog: ${JSON.stringify(cat)}, ts: Date.now() }`;
      };
      const p2Seen = { ran: 0, notEval: 0, sig: {}, enLabels: new Set(), zhLabels: new Set(), wideName: 0, themePairs: [] };
      const p2State = async (name, { width, lang, dark, wide, stat }) => {
        await c.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        // the class toggle and the language call are ONE statement: a syntax slip
        // here used to silently leave every state at the page default (the probe
        // then read the same lang/scheme for all 24 rows and the axis was fake).
        const set = await c.evalJson(`(function(){
          var cl = document.documentElement.classList;
          if (${dark ? 'true' : 'false'}) { cl.add('dark'); } else { cl.remove('dark'); }
          window.__zprism.setLang(${JSON.stringify(lang)});
          return [cl.contains('dark') ? 1 : 0, window.__zprism.getLang()];
        })()`);
        if (set && set.error) { noteException(`layout state ${name} (state setter)`, set.error); p2Seen.notEval++; return null; }
        if (!set.value || set.value[0] !== (dark ? 1 : 0) || set.value[1] !== lang) {
          need(false, `${name}: theme/language actually switched before measuring`, set.value);
          p2Seen.notEval++;
          return null;
        }
        await c.evalJson(`window.__zprism.setData(${p2Catalog(wide)})`);
        await sleep(120);
        const r = await c.evalJson(P2_PROBE);
        if (r && r.error) { noteException(`layout state ${name} (page probe)`, r.error); p2Seen.notEval++; return null; }
        const v = r.value;
        if (!v || v.err) {
          need(false, `layout state ${name} — measurable open dashboard`, v);
          p2Seen.notEval++;
          return null;
        }
        p2Seen.ran++;
        (p2Seen.sig[`${width}|${lang}|${wide}`] = p2Seen.sig[`${width}|${lang}|${wide}`] || {})[dark ? 'dark' : 'light'] = v.sig;
        (lang === 'en' ? p2Seen.enLabels : p2Seen.zhLabels).add(v.labels.join(','));
        if (wide && v.name && v.name.indexOf(P2_TITLE.slice(0, 24)) === 0) p2Seen.wideName++;
        need(v.vw === width || v.clientW === width, `${name}: the ${width}px viewport landed`, { vw: v.vw, clientW: v.clientW });
        need(v.lang === lang && v.hostDark === dark, `${name}: lang/host-scheme switched`, { lang: v.lang, hostDark: v.hostDark });
        if (wide) need(v.name && v.name.indexOf(P2_TITLE.slice(0, 24)) === 0, `${name}: adversarial title reached the DOM (laneShortTitle may ellipsis the tail)`, v.name);
        ok(v.cards === 4, `${name}: all four stat cards rendered`, v.cards);
        ok(v.worst <= 0.5, `${name}: nothing crosses the panel's content box`, { worst: v.worst, tag: v.tag });
        ok(v.offscreen === 0, `${name}: the panel stays inside the visible area`, { offscreen: v.offscreen, dashR: v.dashR, clientW: v.clientW });
        ok(Array.isArray(v.ink) && v.ink.length === 0, `${name}: layout overflow is clipped, not painted`, v.ink);
        ok(v.statTracks === stat && v.chipsTracks === stat, `${name}: ${stat} grid tracks at ${width}px`, { stat: v.statTracks, chips: v.chipsTracks });
        ok(v.nums.every((t) => t && !t.includes('…')), `${name}: stat values stay whole in textContent`, v.nums);
        return v;
      };
      {
        console.log('7. P2 layout matrix (axis 1 = option B, 24 states):');
        const dashOpen = await pg('clsId', 'zprism-tps-dash', 'dashboard open for the layout matrix', 'open');
        if (!dashOpen.miss && dashOpen.v === 0) {
          const re = await pg('act', '#zp-lanes .zp-lane', 'reopen the dashboard for the layout matrix', 'click');
          if (re.done) ok((await pg('clsId', 'zprism-tps-dash', 'dashboard reopened for the matrix')).v === 1, 'dashboard is open for the layout matrix');
        }
        const p2Lang = await c.evalJson('window.__zprism.getLang()');
        const p2Dark = await c.evalJson('document.documentElement.classList.contains("dark") ? 1 : 0');
        const p2Plan = [];
        for (const wide of [false, true]) {
          for (const lang of ['zh', 'en']) {
            for (const dark of [true, false]) {
              for (const width of [1710, 360]) p2Plan.push({ width, lang, dark, wide, stat: width <= 440 ? 2 : 4 });
            }
          }
        }
        for (const width of [440, 441, 660, 661]) {
          for (const lang of ['zh', 'en']) p2Plan.push({ width, lang, dark: true, wide: true, stat: width <= 440 ? 2 : 4 });
        }
        const p2Rows = [];
        for (const s of p2Plan) p2Rows.push(await p2State(`${s.width}|${s.lang}|${s.dark ? 'dark' : 'light'}|${s.wide ? 'wide' : 'normal'}`, s));
        const p2Ok = p2Rows.filter(Boolean);
        for (const [k, v] of Object.entries(p2Seen.sig)) {
          if (v.dark && v.light) p2Seen.themePairs.push({ k, same: v.dark === v.light, dark: v.dark.slice(0, 34), light: v.light.slice(0, 34) });
        }
        ok(p2Plan.length === 24 && p2Seen.ran === 24, 'all 24 planned layout states measured (none silently skipped)', { planned: p2Plan.length, ran: p2Seen.ran, notEval: p2Seen.notEval });
        // The theme axis has to prove itself or step aside: this fixture page ships
        // no host token table, so `html.dark` alone leaves every token at its
        // payload fallback and the dark/light rows are the SAME rendering. Claiming
        // 16 distinct core states on identical geometry would be a fabricated axis
        // (LESSONS #19/#23), so the duplicate rows are counted and disclosed, and
        // the light scheme is measured for real in the live ledger instead.
        if (p2Seen.themePairs.some((p) => !p.same)) {
          ok(true, 'the theme axis is real — the same state computes a different token set under the two roots', p2Seen.themePairs.slice(0, 3));
        } else {
          console.log('  not evaluated — theme axis: the offline fixture carries no host token table, so html.dark is a '
            + `${p2Seen.themePairs.length}-of-${p2Seen.themePairs.length} no-op and the 8 light rows repeat their dark twins; `
            + 'distinct geometry states = 16, light scheme measured live (P6)');
          skip(p2Seen.themePairs.length, 'theme manufacturing unproven in this fixture — light rows are duplicates, not extra coverage');
        }
        ok(p2Seen.enLabels.size === 1 && p2Seen.zhLabels.size === 1
          && [...p2Seen.enLabels][0] !== [...p2Seen.zhLabels][0] && [...p2Seen.enLabels][0].length > 0,
          'the language axis is real — chip labels differ and neither set is empty', { en: [...p2Seen.enLabels][0], zh: [...p2Seen.zhLabels][0] });
        ok(p2Seen.wideName >= 8, 'the adversarial content axis landed in every wide state', p2Seen.wideName);
        const p2Narrow = p2Ok.filter((v) => v.dashW > v.clientW);
        ok(p2Narrow.length === 0, 'no state lets the panel outgrow the visible client width', p2Narrow.map((v) => ({ dashW: v.dashW, clientW: v.clientW })));
        /* Every state above pushes data AFTER setLang, and that push is itself a
         * repaint path (19-api.js), so the matrix cannot see a missing pref hook.
         * This is the state the live pass found broken: pref flips while the card
         * is already open, with no push in between. */
        const langOnly = await c.evalJson(`(function(){
          var d = document.getElementById('zprism-tps-dash');
          if (!d || !d.classList.contains('open')) return { err: 'dash-not-open' };
          var lab = function () { return [].map.call(d.querySelectorAll('.zp-tpd-chip-k'), function (e) { return (e.textContent || '').trim(); }).join('|'); };
          var l0 = window.__zprism.getLang(), before = lab();
          window.__zprism.setLang(l0 === 'zh' ? 'en' : 'zh');
          return { l0: l0, l1: window.__zprism.getLang(), before: before, after: lab() };
        })()`);
        if (need(!langOnly.error, 'language pref flip readable on the open dashboard', langOnly.error)) {
          const lo = langOnly.value;
          need(!lo.err, 'dashboard still open for the pref-only flip', lo);
          ok(lo.l1 !== lo.l0 && lo.before.length > 0 && lo.after.length > 0 && lo.before !== lo.after,
            'a language switch repaints the ALREADY-OPEN dashboard without a data push',
            { from: lo.l0, to: lo.l1, before: lo.before.slice(0, 40), after: lo.after.slice(0, 40) });
        }
        await c.evalJson(`(function(){ var cl = document.documentElement.classList; ${Number(p2Dark.value) ? "cl.add('dark')" : "cl.remove('dark')"}; window.__zprism.setLang(${JSON.stringify(String(p2Lang.value))}); return 1; })()`);
        await c.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 760, deviceScaleFactor: 1, mobile: false });
        await c.evalJson(`window.__zprism.setData({ quota: null, reset: null, usage: null, speed: ${JSON.stringify(laneSpeed)}, catalog: ${JSON.stringify(catalogPayload)}, ts: Date.now() })`);
        await sleep(80);
        const p2Back = await c.evalJson(P2_PROBE);
        need(!p2Back.error && p2Back.value && p2Back.value.err === undefined
          && p2Back.value.hostDark === Boolean(Number(p2Dark.value)) && p2Back.value.lang === p2Lang.value,
          'layout matrix restored the as-found theme, language and 900px viewport',
          p2Back.value && { hostDark: p2Back.value.hostDark, lang: p2Back.value.lang, vw: p2Back.value.vw });
      }

      /* LANES_SHOW is a cap, and the swarm leg widened who competes for its two
       * slots. Three generating sessions must still render exactly two lanes, in
       * the pushed updated-desc order, and the lane the HUD has no room for must
       * stay lit and counted in the dashboard: the cap hides a row, never a
       * fact. WHICH lane loses its slot is a maintainer axis (docs/DECISIONS.md),
       * so this pins the current shape rather than endorsing it. */
      await c.evalJson(`(function(){var x=document.getElementById('zprism-tps-dash');if(x)x.remove();return 1;})()`);
      await c.evalJson(`window.__zprism.setData(${JSON.stringify({
        quota: null, reset: null, usage: null, speed: laneSpeed, ts: Date.now(),
        catalog: {
          sessions: [
            Object.assign({}, catalogPayload.sessions[1], { sessionId: 'sess_cap_a', updated: pageNow - 500 }),
            Object.assign({}, catalogPayload.sessions[1], { sessionId: 'sess_cap_b', updated: pageNow - 1200 }),
            Object.assign({}, catalogPayload.sessions[0], { updated: pageNow - 2000 }),
          ],
          truncated: false, windowMs: 24 * 3600 * 1000,
        },
      })})`);
      await sleep(120);
      await c.evalJson(`(function(){var b=document.getElementById('zp-lanes-open');if(b)b.click();return 1;})()`);
      await sleep(220);
      const capProbe = await pgJson(`(function(){
        var d = document.getElementById('zprism-tps-dash');
        var c = d && d.querySelector('[data-zp-tpd-filter="gen"] .zp-tpd-chip-n');
        return JSON.stringify({
          lanes: [].map.call(document.querySelectorAll('#zp-lanes .zp-lane'), function (r) { return r.getAttribute('data-zp-lane'); }),
          pool: [].map.call(document.querySelectorAll('#zprism-tps-dash [data-zp-tpd-pool]'), function (r) { return r.getAttribute('data-zp-tpd-pool'); }),
          droppedLit: Boolean(d && d.querySelector('[data-zp-tpd-pool="${SID}"] .zp-tpd-pool-dot.gen')),
          chip: c && c.firstChild ? String(c.firstChild.textContent).trim() : null,
        });
      })()`, 'LANES_SHOW cap probe with three generating lanes');
      if (need(!capProbe.miss && capProbe.v && capProbe.v.lanes.length > 0,
        'three generating lanes reach the HUD and the dashboard', capProbe.v || capProbe)) {
        ok(capProbe.v.lanes.length === 2, 'HUD keeps exactly LANES_SHOW rows when a third lane turns generating', capProbe.v.lanes);
        ok(capProbe.v.lanes.join('|') === 'sess_cap_a|sess_cap_b',
          'the two slots go to the freshest lanes, in the updated-desc order the data layer returns', capProbe.v.lanes);
        ok(capProbe.v.pool.length === 3 && capProbe.v.droppedLit,
          'the lane the HUD has no room for stays listed AND lit in the dashboard pool', capProbe.v);
        ok(capProbe.v.chip === '3', 'the 生成中 chip counts all three lanes, not the two the HUD shows', capProbe.v.chip);
      } else skip(4, 'LANES_SHOW cap probe unavailable');
      await c.evalJson(`window.__zprism.setData(${JSON.stringify({
        quota: null, reset: null, usage: null, speed: laneSpeed, catalog: catalogPayload, ts: Date.now(),
      })})`);

      const sweepSrc = readFileSync(join(rootDir, 'payload', 'src', '01-core-runtime.js'), 'utf8');
      const unmountSrc = readFileSync(join(rootDir, 'daemon.mjs'), 'utf8');
      ok(sweepSrc.includes("'zprism-tpd-style'") && sweepSrc.includes("'zprism-tps-dash'"), 'zpSweepStale lists the new overlay ids');
      ok(unmountSrc.includes('zprism-tpd-style') && unmountSrc.includes('zprism-tps-dash'), 'UNMOUNT_SNIPPET lists the new overlay ids');

      // live sweep: ids actually removable from the fixture document
      await c.evalJson(`(function(){
        ['zprism-tpd-style','zprism-tps-dash'].forEach(function(id){
          var el = document.getElementById(id); if (el) el.remove();
        });
        return 'ok';
      })()`);
      ok((await c.evalJson('!document.getElementById("zprism-tps-dash") && !document.getElementById("zprism-tpd-style")')).value === true, 'overlay ids removable (sweep-compatible)');

      c.close();
    } catch (e) {
      noteException('browser section (remaining page cases not evaluated)', e);
    } finally {
      chrome.kill('SIGKILL');
      await rmRf(profile);
      srv.close();
    }
  }
} catch (e) {
  noteException('suite body (later sections not evaluated)', e);
} finally {
  try { writer.close(); } catch (e) {}
  try { closeUsageDb(); } catch (e) {}
  await rmRf(workDir);
}

// Three separate buckets: a wrong value, a dependency that never arrived, and an
// exception that aborted the run. Only the first bucket may be called "behaviour".
console.log(`\n${pass} passed, ${fail} failed, ${notEval} not evaluated, ${exceptions} exceptions`);
if (depGaps.length) console.log('dependency gaps:\n' + depGaps.map((g) => `  - ${g}`).join('\n'));
process.exit(fail || notEval || exceptions ? 1 : 0);
