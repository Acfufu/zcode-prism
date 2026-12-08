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
function ok(cond, label, extra) {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''}`); }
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
const writer = new DatabaseSync(dbPath);
writer.exec(`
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
`);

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

// Model-bucketed speed stats (byModel): one session that switched models —
// blended avg/peak describe nothing, so the lane must carry per-model buckets.
// Completions stay older than sess_recent's so lane order and the sessions[0]
// assertions are untouched.
insertSession('sess_mixed', null, 'mixed lane', BASE_NOW - 20_000, { directory: '/tmp/mixed' });
insertUsage({ session_id: 'sess_mixed', model_id: 'model-slow', started_at: BASE_NOW - 51_000, first_token_at: BASE_NOW - 50_000, completed_at: BASE_NOW - 40_000, time_to_first_token_ms: 1000, input_tokens: 10_000, output_tokens: 300 });
insertUsage({ session_id: 'sess_mixed', model_id: 'model-slow', started_at: BASE_NOW - 40_000, first_token_at: BASE_NOW - 39_000, completed_at: BASE_NOW - 19_000, time_to_first_token_ms: 1000, input_tokens: 10_000, output_tokens: 600 });
insertUsage({ session_id: 'sess_mixed', model_id: 'model-fast', started_at: BASE_NOW - 19_000, first_token_at: BASE_NOW - 18_800, completed_at: BASE_NOW - 16_800, time_to_first_token_ms: 200, input_tokens: 10_000, output_tokens: 500 });
insertUsage({ session_id: 'sess_mixed', model_id: 'model-fast', started_at: BASE_NOW - 16_000, first_token_at: BASE_NOW - 15_800, completed_at: BASE_NOW - 14_800, time_to_first_token_ms: 200, input_tokens: 10_000, output_tokens: 300 });
insertUsage({ session_id: 'sess_mixed', model_id: 'model-fast', started_at: BASE_NOW - 14_000, first_token_at: BASE_NOW - 13_800, completed_at: BASE_NOW - 11_800, time_to_first_token_ms: 200, input_tokens: 10_000, output_tokens: 400 });

try {
  /* ---- 1. window / main-only / deleted-excluded ------------------------- */
  console.log('1. catalog window & lane selection:');
  resetDataPlaneForTest();
  const cat = fetchSessionCatalog();
  ok(cat.sessions.length === 9, '24h window keeps fresh + usage-recent + 2 generating sessions + fillers + mixed-model lane', cat.sessions.map((s) => s.sessionId));
  const lane = cat.sessions[0];
  ok(lane.sessionId === 'sess_recent', 'newest lane is the fresh main session');
  ok(lane.title === 'recent lane', 'lane carries the session title');
  ok(lane.directory === '/tmp/recent', 'lane carries the directory');
  ok(!cat.sessions.some((s) => s.sessionId === 'sess_gone'), 'deleted session never appears despite fresh rows');

  /* ---- 1b. generating truth (presence ∧ working) ------------------------- */
  console.log('1b. generating flag:');
  const genLane = cat.sessions.find((s) => s.sessionId === 'sess_gen');
  ok(Boolean(genLane), 'streaming session appears in the catalog');
  ok(genLane && genLane.generating === true, 'presence ∧ running row → generating=true');
  const freshLane = cat.sessions.find((s) => s.sessionId === 'sess_fresh');
  ok(freshLane && freshLane.generating === true, 'tool-execution phase (last main turn 80s old, no running row) → generating=true');
  ok(lane.generating === false, 'completed-only session 1s-old-row but no presence → not generating');
  ok(cat.sessions.every((s) => s.sessionId !== 'sess_old' || s.generating === false), 'swarm child running does not mark the parent generating');

  /* ---- 2. per-lane speed figures ---------------------------------------- */
  console.log('2. per-lane speed figures:');
  ok(lane.speed && lane.speed.lastTps === 200, 'last-segment tps wins (200)', lane.speed);
  ok(lane.speed && lane.speed.sampleCount === 1, 'segment count from main_turn rows only');
  ok(lane.speed && Array.isArray(lane.speed.recent) && lane.speed.recent.length === 1, 'recent series present');
  // 8 lanes > the old 6-session window: a shorter speed window than the pool
  // left the older lanes with a bare "— tok/s" (review 2026-12-06)
  ok(cat.sessions.every((s) => s.speed), 'every listed lane gets a speed pass, not just the newest few',
    cat.sessions.filter((s) => !s.speed).map((s) => s.sessionId));

  /* ---- 2b. byModel lane buckets (model-switch session) -------------------- */
  console.log('2b. byModel lane buckets:');
  // Null-safe reads: on pre-bucket code every line here must FAIL, not throw.
  const mixedLane = cat.sessions.find((s) => s.sessionId === 'sess_mixed');
  const mixedBuckets = mixedLane && mixedLane.speed && Array.isArray(mixedLane.speed.byModel) ? mixedLane.speed.byModel : [];
  ok(mixedLane && mixedLane.speed && mixedBuckets.length === 2 &&
     mixedBuckets[0].model === 'model-fast' && mixedBuckets[1].model === 'model-slow' &&
     mixedLane.speed.lastModel === 'model-fast',
    'lane whitelist carries byModel buckets newest-first + lastModel', mixedLane && mixedLane.speed);
  ok(mixedBuckets[0].count === 3 && mixedBuckets[0].avgTps === 240 && mixedBuckets[0].peakTps === 300 &&
     mixedBuckets[0].lastTps === 200 && mixedBuckets[1].avgTps === 30,
    'mixed lane buckets: model-fast 240 avg / 300 peak / 200 last, model-slow 30 avg', mixedBuckets);

  /* ---- 3. swarm counters (running/total semantics) ----------------------- */
  console.log('3. swarm counters:');
  // sess_old is already in-window via usage recency; just read its lane
  const oldLane = cat.sessions.find((s) => s.sessionId === 'sess_old');
  ok(Boolean(oldLane), 'parent with child swarm appears once inside the window');
  ok(oldLane && oldLane.subagentCount === 1, 'swarm total counts child sessions (1)', oldLane && oldLane.subagentCount);
  ok(oldLane && oldLane.subagentRunning === 1, 'swarm running counts non-terminal child rows (1)', oldLane && oldLane.subagentRunning);
  ok(oldLane && oldLane.subagentTokens === 4650, 'swarm tokens fold completed child in+out (4650)', oldLane && oldLane.subagentTokens);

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
  const beforeFlip = fetchSessionCatalog();
  ok(beforeFlip.sessions.find((s) => s.sessionId === 'sess_fresh').generating === true, 'pre-flip: tool-phase session still lit inside the window');
  setNowFn(() => BASE_NOW + 91_000); // advance the clock with ZERO db writes
  const afterFlip = fetchSessionCatalog();
  ok(afterFlip.sessions.find((s) => s.sessionId === 'sess_fresh').generating === false, 'cache hit + clock past the window → generating flips off without any db write');
  ok(afterFlip.sessions.find((s) => s.sessionId === 'sess_gen').generating === true, 'in-flight running row keeps its lane lit regardless of the clock');
  setNowFn(() => BASE_NOW);
  // configurable window: 30s steps snap via the bridge, data plane clamps
  const { setCatalogGenFreshMs } = data;
  setCatalogGenFreshMs(30_000);
  const tight = fetchSessionCatalog();
  ok(tight.sessions.find((s) => s.sessionId === 'sess_fresh').generating === false, '30s window: 80s-old completion is already stale');
  setCatalogGenFreshMs(180_000);
  const wide = fetchSessionCatalog();
  ok(wide.sessions.find((s) => s.sessionId === 'sess_fresh').generating === true, '180s window: 80s-old completion is still fresh');
  setCatalogGenFreshMs(-5); // illegal → ignored, window stays 180s
  const clamped = fetchSessionCatalog();
  ok(clamped.sessions.find((s) => s.sessionId === 'sess_fresh').generating === true, 'illegal setCatalogGenFreshMs is ignored (window unchanged)');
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
      const t = await waitForPageTarget(listTargets, cdpPort);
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
      const pageNow = (await c.evalJson('Date.now()')).value;
      const catalogPayload = {
        sessions: [
          { sessionId: SID, title: 'recent lane', directory: '/tmp/recent', updated: pageNow - 1000, requests: 2, generating: true, subagentCount: 0, subagentRunning: 0, subagentTokens: 0, subagentActive: false, speed: laneSpeed },
          { sessionId: 'sess_swarm', title: 'swarm lane', directory: '/tmp/swarm', updated: pageNow - 2000, requests: 1, generating: true, subagentCount: 5, subagentRunning: 3, subagentTokens: 18400, subagentActive: false, speed: null },
          { sessionId: 'sess_idle', title: 'idle lane', directory: '/tmp/idle', updated: pageNow - 3000, requests: 1, generating: false, subagentCount: 0, subagentRunning: 0, subagentTokens: 0, subagentActive: false, speed: null },
        ],
        truncated: false,
        windowMs: 24 * 3600 * 1000,
      };
      await c.evalJson(`window.__zprism.setData(${JSON.stringify({
        quota: null, reset: null, usage: null, speed: laneSpeed, catalog: catalogPayload, ts: Date.now(),
      })})`);

      ok((await c.evalJson('Boolean(document.getElementById("zp-lanes"))')).value === true, 'lanes block mounts in HUD body');
      ok((await c.evalJson('document.querySelectorAll("#zp-lanes .zp-lane").length')).value === 2, 'HUD lanes show only generating sessions (2 of 3)');
      ok((await c.evalJson('document.querySelector("#zp-lanes .zp-lane").getAttribute("data-zp-lane")')).value === SID, 'first lane is the focused session');
      ok((await c.evalJson('Boolean(document.querySelector("#zp-lanes .zp-lane-swarm"))')).value === true, 'swarm pill renders on the swarm lane');
      ok(String((await c.evalJson('document.querySelector("#zp-lanes .zp-lane-swarm").textContent')).value).includes('3/5'), 'pill uses running/total (3/5) semantics');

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
      const wide = (await c.evalJson(SPILL_EXPR)).value;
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
      const landed = (await c.evalJson(`(function(){
        var n = document.querySelector('#zp-lanes .zp-lane-name');
        var row = document.querySelector('#zprism-hud .zp-mrow');
        var lane = document.querySelector('#zp-lanes .zp-lane');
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
      })()`)).value;
      ok(
        landed.nameClipped === true && landed.nameInPanel === true &&
          landed.nameText === WIDE_CATALOG.sessions[0].title,
        'manufactured state landed: long lane title overflows and is ellipsized by CSS, not by JS truncation (full text reaches the DOM intact)',
        landed,
      );
      ok(landed.twoLine === true && landed.laneH > 26, 'lane rows render two lines (name+pill / spark+tps+meta)', landed);
      ok(landed.l2VsPill !== null && Math.abs(landed.l2VsPill) <= 1,
        'lane line 2 is flush right with line 1\u2019s swarm pill (margin-left:auto on .zp-lane-right)', landed);
      ok(landed.chips === 3 && landed.chipNowrap === 'nowrap' && parseFloat(landed.chipGap) > 0,
        'model row renders atomic chips (3 nowrap spans separated by column-gap)', landed);

      // 域响应：面板宽度可调 240–360，两端都不许溢出
      await c.evalJson(`window.__zprism.settings.hudWidth(240)`);
      const wMin = (await c.evalJson(SPILL_EXPR)).value;
      await c.evalJson(`window.__zprism.settings.hudWidth(360)`);
      const wMax = (await c.evalJson(SPILL_EXPR)).value;
      ok(wMin.cssW === '240px' && wMin.spill <= 0.5, 'setHudWidth(240) narrows the panel with zero spill', wMin);
      ok(wMax.cssW === '360px' && wMax.spill <= 0.5, 'setHudWidth(360) widens the panel with zero spill', wMax);
      ok(wMin.ink.length === 0 && wMax.ink.length === 0,
        'hudWidth endpoints keep every layout overflow clipped (240px and 360px)', { wMinInk: wMin.ink, wMaxInk: wMax.ink });
      await c.evalJson(`window.__zprism.settings.hudWidth(280)`);

      // the pebble ignores the width: hidden state shrinks to the gem, not 280px
      const peb = (await c.evalJson(`(function(){
        var hud = document.getElementById('zprism-hud');
        hud.classList.add('zp-hidden');
        var w = Math.round(hud.getBoundingClientRect().width);
        hud.classList.remove('zp-hidden');
        return { pebbleW: w, backW: Math.round(hud.getBoundingClientRect().width) };
      })()`)).value;
      ok(peb.pebbleW < 100 && peb.backW === 280, 'hidden pebble shrinks to the gem and restores 280px', peb);

      // hand the original catalog back: §dashboard below reads api.data.catalog
      await c.evalJson(`window.__zprism.setData(${JSON.stringify({
        quota: null, reset: null, usage: null, speed: laneSpeed, catalog: catalogPayload, ts: Date.now(),
      })})`);

      // idle fallback: with no generating session the header stays as the
      // dashboard entry (user-picked "泳道头常驻") + empty hint, zero lane rows
      await c.evalJson(`(function(){
        var api = window.__zprism;
        var d = JSON.parse(JSON.stringify(api.data));
        d.catalog.sessions.forEach(function (s) { s.generating = false; });
        api.setData(d);
        return 'ok';
      })()`);
      ok((await c.evalJson('Boolean(document.getElementById("zp-lanes"))')).value === true, 'idle host keeps the lanes header (permanent dashboard entry)');
      ok((await c.evalJson('document.querySelectorAll("#zp-lanes .zp-lane").length')).value === 0, 'idle host renders zero lane rows');
      ok((await c.evalJson('Boolean(document.getElementById("zp-lanes-open"))')).value === true, 'dashboard entry survives the idle state');
      ok(String((await c.evalJson('document.getElementById("zp-lanes").textContent')).value).length > 0, 'idle host shows the empty hint');
      // and the entry still opens the dashboard from the idle state
      await c.evalJson(`(function(){
        document.getElementById('zp-lanes-open').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return 'ok';
      })()`);
      ok((await c.evalJson('Boolean(document.getElementById("zprism-tps-dash").classList.contains("open"))')).value === true, 'dashboard opens from the idle header entry');
      // restore the generating fixture for the following assertions
      await c.evalJson(`(function(){
        var api = window.__zprism;
        var d = JSON.parse(JSON.stringify(api.data));
        d.catalog.sessions[0].generating = true;
        d.catalog.sessions[1].generating = true;
        api.setData(d);
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
        return 'ok';
      })()`);

      // drawer toggle (bubbling click on the pill)
      await c.evalJson(`(function(){
        document.querySelector('#zp-lanes .zp-lane-swarm').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return 'ok';
      })()`);
      ok((await c.evalJson('Boolean(document.querySelector("#zp-lanes .zp-lane-drawer.on"))')).value === true, 'pill click expands the drawer');

      // dashboard opens from the lanes header
      await c.evalJson(`(function(){
        document.getElementById('zp-lanes-open').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return 'ok';
      })()`);
      ok((await c.evalJson('Boolean(document.getElementById("zprism-tps-dash") && document.getElementById("zprism-tps-dash").classList.contains("open"))')).value === true, 'dashboard opens from the lanes header');
      ok((await c.evalJson('document.querySelectorAll("#zprism-tps-dash [data-zp-tpd-pool]").length')).value === 3, 'dashboard 24h pool lists all lanes');
      ok((await c.evalJson('Boolean(document.querySelector("#zprism-tps-dash .zp-tpd-big-n"))')).value === true, 'detail big tps renders');
      ok((await c.evalJson('Boolean(document.querySelector("#zprism-tps-dash svg"))')).value === true, 'recent-segments curve svg renders');

      // the two session chips must read whole-session accounting; before the fix
      // 会话累计输出 was bound to lane.subagentTokens (swarm tokens) and read 0
      // for every subagent-free lane, while 会话请求数 echoed the narrower
      // sampleCount instead of the session's completed main turns
      const statChipsRaw = (await c.evalJson(`(function(){
        var chips = document.querySelectorAll('#zprism-tps-dash .zp-tpd-stat4 .zp-tpd-chip-n');
        return JSON.stringify([String(chips[2].textContent).trim(), String(chips[3].textContent).trim()]);
      })()`)).value;
      const statChips = JSON.parse(statChipsRaw);
      ok(statChips[0].indexOf('92.1K') === 0, 'session-output chip sums main-turn output tokens', statChips);
      ok(statChips[1].indexOf('132') === 0, 'session-requests chip counts every completed main turn', statChips);

      /* Q3 metric scope: the dashboard clarifies what each rate number means. The
       * wording itself is language-driven, so the load-bearing checks are identity
       * (peak + curve share one sentence, TTFT keeps its own) and that no scope
       * text leaked into a value. Exact EN/ZH strings are pinned in hud-i18n-quota. */
      const dashTips = JSON.parse((await c.evalJson(`(function(){
        var spans = document.querySelectorAll('#zprism-tps-dash .zp-tpd-meta span');
        var info = document.getElementById('zp-tpd-curve-info');
        var t = function (el) { return el ? String(el.getAttribute('title') || '') : ''; };
        return JSON.stringify({
          count: spans.length,
          ttft: t(spans[0]), ttftText: spans[0] ? String(spans[0].textContent) : '',
          peak: t(spans[1]), peakText: spans[1] ? String(spans[1].textContent) : '',
          info: t(info), infoText: info ? String(info.textContent) : ''
        });
      })()`)).value);
      ok(dashTips.count >= 2 && dashTips.ttft && dashTips.peak && dashTips.info &&
         dashTips.peak === dashTips.info && dashTips.ttft !== dashTips.peak,
        'dashboard peak chip and curve label carry one shared scope sentence while TTFT keeps its own', dashTips);
      ok(!/^\s*[\d.,%\s–—-]+$/.test(dashTips.peak) && !/^\s*[\d.,%\s–—-]+$/.test(dashTips.ttft),
        'the scope tooltips are prose, not a second number rendered as data', dashTips);
      ok(/\d/.test(dashTips.peakText) && /\d/.test(dashTips.ttftText) && /\d/.test(dashTips.infoText) &&
         !/轮次|turns/.test(dashTips.peakText + dashTips.ttftText + dashTips.infoText),
        'the visible chip values stay numeric: the clarification lives only in the tooltip', dashTips);

      // hovering the rate curve surfaces that segment's numbers (vial-spark
      // idiom): idx, tps and the segment's own token count
      await c.evalJson(`(function(){
        var svg = document.querySelector('#zprism-tps-dash .zp-tpd-curve');
        var r = svg.getBoundingClientRect();
        svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true,
          clientX: r.left + r.width * 0.9, clientY: r.top + r.height * 0.5 }));
        return 'ok';
      })()`);
      const hoverTxt = String((await c.evalJson('String(document.getElementById("zp-tpd-curve-info").textContent)')).value);
      ok(hoverTxt.indexOf('#2') === 0 && hoverTxt.indexOf('200.0 t/s') > 0 && hoverTxt.indexOf('400 tok') > 0,
        'curve hover prints idx + tps + segment tokens', hoverTxt);
      ok((await c.evalJson('document.getElementById("zp-tpd-cxhair").style.display === "" && ' +
        'document.getElementById("zp-tpd-cxdot").style.display === ""')).value === true,
        'crosshair and point marker appear on hover');
      await c.evalJson(`(function(){
        var svg = document.querySelector('#zprism-tps-dash .zp-tpd-curve');
        var r = svg.getBoundingClientRect();
        svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true,
          clientX: r.left + r.width * 0.1, clientY: r.top + r.height * 0.5 }));
        return 'ok';
      })()`);
      const hoverFirst = String((await c.evalJson('String(document.getElementById("zp-tpd-curve-info").textContent)')).value);
      ok(hoverFirst.indexOf('#1') === 0 && hoverFirst.indexOf('181.0 t/s') > 0,
        'hover snaps to the nearest segment, not the last one', hoverFirst);
      await c.evalJson(`(function(){
        var el = document.getElementById('zprism-tps-dash');
        el.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, cancelable: true }));
        return 'ok';
      })()`);
      const restored = String((await c.evalJson('String(document.getElementById("zp-tpd-curve-info").textContent)')).value);
      ok(restored.indexOf('近') === 0 || /last \d+ segments/.test(restored),
        'leaving the curve restores the segment-count label', restored);
      ok((await c.evalJson('document.getElementById("zp-tpd-cxhair").style.display === "none"')).value === true,
        'crosshair hides again after pointerleave');

      // filter chips: 生成中 tab keeps the two generating lanes
      await c.evalJson(`(function(){
        document.querySelector('#zprism-tps-dash [data-zp-tpd-filter="gen"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return 'ok';
      })()`);
      ok((await c.evalJson('document.querySelectorAll("#zprism-tps-dash [data-zp-tpd-pool]").length')).value === 2, '生成中 filter keeps generating lanes only');
      ok((await c.evalJson('document.querySelector("#zprism-tps-dash [data-zp-tpd-filter=\\"gen\\"]").classList.contains("on")')).value === true, 'active filter chip highlighted');

      // 活跃 tab: idle lane updated 3s ago is active (10min window)
      await c.evalJson(`(function(){
        document.querySelector('#zprism-tps-dash [data-zp-tpd-filter="active"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return 'ok';
      })()`);
      ok((await c.evalJson('document.querySelectorAll("#zprism-tps-dash [data-zp-tpd-pool]").length')).value === 3, '活跃 filter keeps recently-updated lanes');

      // back to 24h, pool switch to the swarm lane
      await c.evalJson(`(function(){
        document.querySelector('#zprism-tps-dash [data-zp-tpd-filter="all"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        var items = document.querySelectorAll('#zprism-tps-dash [data-zp-tpd-pool]');
        items[1].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return 'ok';
      })()`);
      const dname = String((await c.evalJson('document.querySelector("#zprism-tps-dash .zp-tpd-dname").textContent')).value);
      ok(dname.includes('swarm'), 'pool click switches detail pane', dname);
      const detailTxt = String((await c.evalJson('document.querySelector("#zprism-tps-dash .zp-tpd-detail").textContent')).value);
      ok(detailTxt.includes('18.4K tok') && detailTxt.includes('3/5'), 'swarm lane shows folded tokens + running/total (no cross-session agent rows)', detailTxt.slice(0, 120));

      // outside pointerdown closes
      await c.evalJson(`(function(){
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
        return 'ok';
      })()`);
      ok((await c.evalJson('!document.getElementById("zprism-tps-dash").classList.contains("open")')).value === true, 'outside pointerdown closes the dashboard');

      // lane click reopens with that lane selected
      await c.evalJson(`(function(){
        document.querySelector('#zp-lanes .zp-lane').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return 'ok';
      })()`);
      ok((await c.evalJson('document.getElementById("zprism-tps-dash").classList.contains("open")')).value === true, 'lane click reopens the dashboard');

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
      await c.evalJson(`(function(){
        var api = window.__zprism;
        var d = JSON.parse(JSON.stringify(api.data));
        d.catalog.sessions = ${JSON.stringify(manyLanes)};
        d.catalog.truncated = false;
        api.setData(d);
        return 'ok';
      })()`);
      const poolRaw = (await c.evalJson(`(function(){
        var el = document.getElementById('zprism-tps-dash');
        var pool = el.querySelector('.zp-tpd-pool');
        var list = el.querySelector('.zp-tpd-pool-list');
        var det = el.querySelector('.zp-tpd-detail');
        var chip = el.querySelector('[data-zp-tpd-filter="all"] .zp-tpd-chip-n');
        return JSON.stringify({
          rows: el.querySelectorAll('[data-zp-tpd-pool]').length,
          chip: chip && chip.firstChild ? String(chip.firstChild.textContent).trim() : '',
          poolH: Math.round(pool.getBoundingClientRect().height),
          detH: Math.round(det.getBoundingClientRect().height),
          scrolls: list.scrollHeight - list.clientHeight > 1,
          noRate: Array.prototype.filter.call(el.querySelectorAll('.zp-tpd-pool-tps'), function (t) {
            return t.textContent.indexOf('—') >= 0;
          }).length,
        });
      })()`)).value;
      const poolGeom = JSON.parse(poolRaw);
      ok(poolGeom.rows === 11, 'pool lists every catalog lane (no silent truncation)', poolGeom.rows);
      ok(poolGeom.chip === '11', '24h chip counts the same lanes the pool lists', poolGeom.chip);
      ok(poolGeom.noRate === 0, 'no listed lane falls back to a bare dash', poolGeom.noRate);
      ok(poolGeom.scrolls, 'overflowing pool scrolls inside its own card', poolGeom);
      ok(poolGeom.poolH <= poolGeom.detH + 1, 'pool never exceeds the detail card height', poolGeom);
      // the pool chip must aggregate every lane's whole-session output (11 lanes
      // of 1000 + n*100 = 16500), not the last-14-segments window it used to read
      const poolCumChip = String((await c.evalJson(`(function(){
        var chips = document.querySelectorAll('#zprism-tps-dash .zp-tpd-chips .zp-tpd-chip-n');
        return String(chips[chips.length - 1].textContent).trim();
      })()`)).value);
      ok(poolCumChip.indexOf('16.5K') === 0, 'pool chip sums whole-session output across all lanes', poolCumChip);
      // a snapshot that hit the data-layer cap must not read as an exact count
      await c.evalJson(`(function(){
        var api = window.__zprism;
        var d = JSON.parse(JSON.stringify(api.data));
        d.catalog.truncated = true;
        api.setData(d);
        return 'ok';
      })()`);
      ok((await c.evalJson(`(function(){
        var chip = document.querySelector('#zprism-tps-dash [data-zp-tpd-filter="all"] .zp-tpd-chip-n');
        return String(chip.firstChild.textContent).trim();
      })()`)).value === '11+', 'capped snapshot marks the 24h chip with a trailing +');
      await c.send('Emulation.clearDeviceMetricsOverride');

      // unmount symmetry (static): new ids listed in both cleanup manifests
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
    } finally {
      chrome.kill('SIGKILL');
      await rmRf(profile);
      srv.close();
    }
  }
} finally {
  try { writer.close(); } catch (e) {}
  try { closeUsageDb(); } catch (e) {}
  await rmRf(workDir);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
