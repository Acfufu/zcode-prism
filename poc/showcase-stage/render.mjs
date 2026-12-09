#!/usr/bin/env node
// render.mjs — clean-room offline rendering stage for zcode-prism README visual assets.
// Runs app/payload/boot.js & app/omni-workbench.mjs directly inside Headless Chrome
// against synthetic, fictional workspace/conversation fixtures, capturing frames
// deterministically and encoding animated & static WebP assets into assets/screenshots/.
//
// Zero npm dependencies. Requires Headless Chrome + img2webp / cwebp.
// Usage:
//   node poc/showcase-stage/render.mjs [--only hero-dark|hero-light|static|speed|all]
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../../app/cdp.mjs';
import { findChrome, chromeHeadlessArgs, rmRf } from '../../app/tools/find-chrome.mjs';
import { renderWorkbenchHtml } from '../../app/omni-workbench.mjs';

const STAGE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(STAGE_DIR, '..', '..');
const APP_DIR = join(REPO_ROOT, 'app');
const OUT_DIR = join(REPO_ROOT, 'assets', 'screenshots');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const HOST_HTML = readFileSync(join(STAGE_DIR, 'host.html'), 'utf8');
const COMP_HTML = readFileSync(join(STAGE_DIR, 'compositor.html'), 'utf8');

const ONLY = (() => {
  const i = process.argv.indexOf('--only');
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : 'all';
})();

const DEMO_CSV = [
  'run_id,preset,ttft_ms,tps,cache_hit,fill_pct,notes',
  'run-01,prism-dark,920,76.4,96.2%,44.2%,baseline WebGL2 SDF beam',
  'run-02,forest-dark,880,79.1,97.4%,44.2%,emerald scope + aura C-case',
  'run-03,ember-dark,940,74.8,95.8%,44.2%,warm charcoal night theme',
  'run-04,prism-light,850,81.3,97.9%,44.2%,daylight scope auto-switch',
  'run-05,ember-light,910,77.6,96.5%,44.2%,warm paper high-legibility',
  'run-06,compact-guard,990,72.4,94.6%,46.8%,post-compaction warm re-hit',
].join('\n');

function findBin(name) {
  for (const dir of [`/opt/homebrew/bin`, `/usr/local/bin`, ...String(process.env.PATH || '').split(':')]) {
    const p = join(dir, name);
    if (existsSync(p)) return p;
  }
  return null;
}

const IMG2WEBP = findBin('img2webp');
const CWEBP = findBin('cwebp');
const chromePath = findChrome();
if (!chromePath) throw new Error('Headless Chrome not found');
if (!IMG2WEBP || !CWEBP) throw new Error(`Missing WebP tools: img2webp=${IMG2WEBP} cwebp=${CWEBP}`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeoutMs = 10_000, stepMs = 40) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch {}
    await sleep(stepMs);
  }
  return false;
}

async function evalAsync(client, expression) {
  const msg = await client.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (msg?.error) throw new Error(msg.error.message);
  const r = msg?.result;
  if (r?.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error(String(d.exception?.description || d.text || 'page exception'));
  }
  return r?.result?.value;
}

async function capturePng(client, outPath, clip = null) {
  const params = { format: 'png' };
  if (clip) params.clip = { ...clip, scale: 1 };
  const msg = await client.send('Page.captureScreenshot', params);
  const b64 = msg?.result?.data;
  if (!b64) throw new Error(`captureScreenshot returned empty for ${outPath}`);
  const buf = Buffer.from(b64, 'base64');
  if (outPath) writeFileSync(outPath, buf);
  return buf;
}

/* The lane fixtures must be self-consistent: the dashboard paints the peak
 * chip, the stat chips and the curve from the SAME segment list, so every
 * derived figure below is recomputed from it rather than hand-typed (a peak
 * the curve cannot reach is exactly what a customer screenshots back). */
const round1 = (v) => Math.round(v * 10) / 10;

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function laneSpeedFixture(rand, cfg) {
  const recent = [];
  for (let i = 0; i < cfg.segs; i++) {
    const tps = round1(cfg.tpsBase * (1 + (rand() - 0.5) * cfg.wobble));
    const genSec = 6 + rand() * 8;
    recent.push({
      idx: cfg.idxStart + i,
      tps,
      out: Math.round(tps * genSec),
      ttftMs: Math.round(cfg.ttftBase * (0.8 + rand() * 0.5)),
      hit: Math.min(0.999, Math.max(0.001, cfg.hitBase + (rand() - 0.5) * 0.02)),
      ts: cfg.nowMs - (cfg.segs - i) * cfg.stepMs,
    });
  }
  const last = recent[recent.length - 1];
  const outSum = recent.reduce((a, s) => a + s.out, 0);
  const genMs = recent.reduce((a, s) => a + (s.out / s.tps) * 1000, 0);
  return {
    sessionId: cfg.sessionId,
    sampleCount: recent.length,
    recent,
    sessionAvgTps: round1(outSum / (genMs / 1000)),
    lastTps: last.tps,
    lastTtftMs: last.ttftMs,
    peakTps: round1(Math.max(...recent.map((s) => s.tps))),
    mainOutTokens: cfg.mainOutTokens,
    mainReqCount: cfg.mainReqCount,
  };
}

/* Headline speed stats are never hand-typed. They come from the same segments
 * the curve draws (formulas mirrored from laneSpeedFixture / app/data.mjs), so
 * a published asset cannot show a peak the axis is unable to reach — the old
 * `peakTps: 98.2` above a 84.3 segment max was exactly that (HANDOFF debt #13). */
function deriveSpeedHeadline(sp) {
  const last = sp.recent[sp.recent.length - 1];
  const outSum = sp.recent.reduce((a, s) => a + s.out, 0);
  const genMs = sp.recent.reduce((a, s) => a + (s.out / s.tps) * 1000, 0);
  sp.sampleCount = sp.recent.length;
  sp.sessionAvgTps = round1(outSum / (genMs / 1000));
  sp.lastTps = last.tps;
  sp.lastTtftMs = last.ttftMs;
  sp.peakTps = round1(Math.max(...sp.recent.map((s) => s.tps)));
  return sp;
}

/* Gate on the fixture before any pixels are written. The dashboard paints the
 * peak chip, the curve axis and the hover readout from one segment list, so a
 * hand-typed number the list cannot produce is a defect that ships straight to
 * whoever reads the screenshot. Axis uses tpdCurveHtml's own rounding. */
function checkSpeedBlock(sp, name, problems) {
  const tpsList = sp.recent.map((s) => s.tps);
  const max = Math.max(...tpsList);
  const min = Math.min(...tpsList);
  const axis = Math.max(1, Math.ceil(max / 50) * 50);
  const last = sp.recent[sp.recent.length - 1];
  const wantAvg = round1(sp.recent.reduce((a, s) => a + s.out, 0)
    / (sp.recent.reduce((a, s) => a + (s.out / s.tps) * 1000, 0) / 1000));
  if (sp.sampleCount !== sp.recent.length) problems.push(`${name}: sampleCount ${sp.sampleCount} != ${sp.recent.length} segments`);
  if (sp.lastTps !== last.tps) problems.push(`${name}: lastTps ${sp.lastTps} disagrees with its last segment ${last.tps}`);
  if (sp.lastTtftMs !== last.ttftMs) problems.push(`${name}: lastTtftMs ${sp.lastTtftMs} disagrees with its last segment ${last.ttftMs}`);
  if (sp.peakTps !== round1(max)) problems.push(`${name}: peak ${sp.peakTps} != segment max ${round1(max)} (the capsule must sit on a point the curve can reach)`);
  if (Math.abs(sp.sessionAvgTps - wantAvg) > 0.05) problems.push(`${name}: avg ${sp.sessionAvgTps} != weighted segment mean ${wantAvg}`);
  if (sp.sessionAvgTps < min - 0.5 || sp.sessionAvgTps > max + 0.5) problems.push(`${name}: avg ${sp.sessionAvgTps} outside segment band ${min}–${max}`);
  if (axis <= max) problems.push(`${name}: curve axis ${axis} clips segment max ${max}`);
  for (const s of sp.recent) {
    const genSec = s.out / s.tps;
    if (!(genSec >= 3 && genSec <= 25)) problems.push(`${name}#${s.idx}: ${s.out} tok at ${s.tps} t/s implies ${genSec.toFixed(1)}s of generation`);
    if (!(s.ttftMs > 0)) problems.push(`${name}#${s.idx}: ttft missing`);
  }
}

function assertSpeedCoherent(demo) {
  const problems = [];
  /* the six published hero/static assets are rendered from demo.speed, NOT
   * from a catalog lane — gating only the lanes is how the hand-typed 98.2
   * survived a suite that claimed to check peak-vs-curve coherence */
  if (demo.speed) checkSpeedBlock(demo.speed, 'headline', problems);
  const lanes = demo.catalog && demo.catalog.sessions;
  if (lanes) {
    if (new Set(lanes.map((s) => s.sessionId)).size !== lanes.length) {
      problems.push('duplicate catalog sessionIds');
    }
    const generating = lanes.filter((s) => s.generating).length;
    if (generating === 0 || generating > 2) problems.push(`HUD lanes are min(generating,2), got ${generating}`);
    for (const lane of lanes) {
      if (!lane.speed) continue;
      checkSpeedBlock(lane.speed, lane.sessionId.slice(-4), problems);
    }
  }
  if (problems.length) throw new Error(`speed fixture is not self-consistent:\n  - ${problems.join('\n  - ')}`);
}

function makeDemoData(nowMs = Date.now(), opts = {}) {
  const sid = 'sess_lumen-demo-0001';
  const fillTokens = opts.fillTokens ?? 464000;
  const capacity = opts.capacity ?? 1048576;
  const d = {
    quota: {
      fiveHour: {
        used: 380, limit: 2000, resetAt: nowMs + 162 * 60_000,
        forecast: { status: 'safe', willExhaust: false, exhaustInMs: null, projectedUsedPct: 48, leftMs: 162 * 60_000 },
      },
      weekly: {
        used: 2450, limit: 10000, resetAt: nowMs + (2 * 86400 + 7 * 3600) * 1000,
        forecast: { status: 'safe', willExhaust: false, exhaustInMs: null, projectedUsedPct: 62, leftMs: (2 * 86400 + 7 * 3600) * 1000 },
      },
      mcp: {
        used: 42, limit: 1000, refreshAt: nowMs + 9 * 3600_000,
        forecast: { status: 'idle', willExhaust: false, exhaustInMs: null, projectedUsedPct: 8, leftMs: 9 * 3600_000 },
      },
      limitType: 'CREDITS',
    },
    reset: {
      fiveHour: 2,
      weekly: 4,
      fiveHourNearestExpireAt: nowMs + 5 * 86400_000,
      weeklyNearestExpireAt: nowMs + 11 * 86400_000,
    },
    usage: {
      tokensIn: 14_820_000,
      tokensOut: 268_400,
      cacheRead: 13_910_000,
      requests: 184,
      subagentRequests: 36,
      subagentTokensIn: 3_120_000,
      subagentTokensOut: 142_000,
      models: [
        { model: 'GLM-5.4', count: 112 },
        { model: 'GLM-5.3-Flash', count: 72 },
      ],
    },
    ctx: {
      sessionId: sid,
      tokens: fillTokens,
      input: fillTokens - 18_400,
      output: 18_400,
      cacheRead: Math.round((fillTokens - 18_400) * 0.942),
      capacity,
      model: 'GLM-5.4',
      empty: false,
      at: nowMs - 4000,
      sessionUsage: {
        turns: 14,
        tokensIn: 8_200_000,
        tokensOut: 268_400,
        cacheRead: 7_847_400,
      },
    },
    ctxBreak: {
      sessionId: sid,
      total: 100000,
      messages: 68000,
      systemTools: 21000,
      mcpTools: 11000,
    },
    compact: {
      sessionId: sid,
      threshold: 880000,
      events: opts.compactEvents || [
        {
          boundaryId: 'cmp-1',
          at: nowMs - 24 * 60_000,
          trigger: 'auto',
          reason: 'context_limit',
          preTokens: 862000,
          postTokens: 198000,
          summarizedMessages: 44,
          durationMs: 3800,
          status: 'completed',
          running: false,
        },
        {
          boundaryId: 'cmp-0',
          at: nowMs - 2 * 3600_000,
          trigger: 'manual',
          reason: 'manual',
          preTokens: 540000,
          postTokens: 142000,
          summarizedMessages: 26,
          durationMs: 2400,
          status: 'completed',
          running: false,
        },
      ],
    },
    speed: {
      sessionId: sid,
      /* sampleCount / sessionAvgTps / lastTps / lastTtftMs / peakTps are
       * filled by deriveSpeedHeadline() — never typed here */
      recent: [
        { idx: 1, tps: 66.2, out: 622, ttftMs: 1120, hit: 0.986, ts: nowMs - 14 * 60_000 },
        { idx: 2, tps: 71.4, out: 628, ttftMs: 980, hit: 0.991, ts: nowMs - 13 * 60_000 },
        { idx: 3, tps: 74.0, out: 829, ttftMs: 940, hit: 0.988, ts: nowMs - 12 * 60_000 },
        { idx: 4, tps: 81.2, out: 617, ttftMs: 880, hit: 0.992, ts: nowMs - 11 * 60_000 },
        { idx: 5, tps: 69.5, out: 723, ttftMs: 1050, hit: 0.989, ts: nowMs - 10 * 60_000 },
        { idx: 6, tps: 75.8, out: 917, ttftMs: 920, hit: 0.993, ts: nowMs - 9 * 60_000 },
        { idx: 7, tps: 72.1, out: 498, ttftMs: 960, hit: 0.004, ts: nowMs - 8 * 60_000 },
        { idx: 8, tps: 78.6, out: 762, ttftMs: 900, hit: 0.987, ts: nowMs - 7 * 60_000 },
        { idx: 9, tps: 84.3, out: 691, ttftMs: 840, hit: 0.991, ts: nowMs - 6 * 60_000 },
        { idx: 10, tps: 77.2, out: 896, ttftMs: 910, hit: 0.989, ts: nowMs - 5 * 60_000 },
        { idx: 11, tps: 73.9, out: 672, ttftMs: 950, hit: 0.990, ts: nowMs - 4 * 60_000 },
        { idx: 12, tps: 80.5, out: 628, ttftMs: 890, hit: 0.992, ts: nowMs - 3 * 60_000 },
        { idx: 13, tps: 76.4, out: 833, ttftMs: 930, hit: 0.979, ts: nowMs - 2 * 60_000 },
        { idx: 14, tps: 79.4, out: 683, ttftMs: 920, hit: 0.942, ts: nowMs - 60_000 },
      ],
      cacheAnomaly: { kind: 'cleared', prevHit: 99, curHit: 0, gapSec: 7 },
      cacheEvents: {
        events: [
          {
            kind: 'cleared',
            at: nowMs - 8 * 60_000,
            prevHit: 99.3,
            curHit: 0.4,
            nextHit: 98.7,
            gapSec: 7,
            model: 'GLM-5.4',
          },
          {
            kind: 'model_switch',
            at: nowMs - 14 * 60_000,
            model: 'GLM-5.4',
            fromHit: 42.0,
            warmTurns: 2,
            warmHit: 99.1,
          },
        ],
      },
      subagentCount: 4,
      subagentTokens: 1_840_000,
      subagentAvgTps: 92.4,
      subPeakTps: 118.6,
      subCtxMaxPct: 38.4,
      subagentActive: true,
      subagentTypes: [
        { agent: 'Explore', count: 2 },
        { agent: 'general-purpose', count: 2 },
      ],
      subagents: [
        { sessionId: 'sub-1', agent: 'Explore', title: 'Inspect GLSL Fresnel rim & glass refraction passes', turns: 4, tokens: 680000, avgTps: 96.2, lastTps: 102.4, peakTps: 118.6, lastTtftMs: 780, running: false, ctx: { tokens: 402000, capacity: 1048576, usedPct: 38.4 } },
        { sessionId: 'sub-2', agent: 'general-purpose', title: 'Generate synthetic CSV throughput benchmark fixture', turns: 3, tokens: 520000, avgTps: 88.5, lastTps: 91.2, peakTps: 109.0, lastTtftMs: 840, running: false, ctx: { tokens: 295000, capacity: 1048576, usedPct: 28.1 } },
        { sessionId: 'sub-3', agent: 'Explore', title: 'Audit light/dark semantic CSS variable cascade', turns: 2, tokens: 410000, avgTps: 94.0, lastTps: 94.0, peakTps: 104.2, lastTtftMs: 810, running: true, ctx: { tokens: 215000, capacity: 1048576, usedPct: 20.5 } },
        { sessionId: 'sub-4', agent: 'general-purpose', title: 'Verify /compact boundary telemetry schema', turns: 2, tokens: 230000, avgTps: 84.1, lastTps: 85.0, peakTps: 96.4, lastTtftMs: 920, running: false, ctx: { tokens: 164000, capacity: 1048576, usedPct: 15.6 } },
      ],
    },
    usageUrl: 'https://bigmodel.cn/coding-plan/team/plans',
    omni: {
      baseUrl: '__GATEWAY_BASE__',
      token: 'stage-demo-token',
      enabled: true,
      wsRoot: '/Users/demo/Projects/lumen-atelier',
    },
  };
  deriveSpeedHeadline(d.speed);
  assertSpeedCoherent(d);
  return d;
}

/* --- speed shot payload -----------------------------------------------------
 * The catalog exists only for the speed storyboard: the hero/static sheets have
 * no lane pane, so they ride makeDemoData alone. Adding it to makeDemoData
 * would change what the HUD renders in those six assets for reasons unrelated
 * to the speed slice. */
function buildDemoCatalog(nowMs, focusedSpeed) {
  const rand = seededRand(0x5eed1a7e);
  const mk = (cfg) => Object.assign(
    {
      sessionId: cfg.sessionId,
      title: cfg.title,
      directory: cfg.directory,
      updated: cfg.updated,
      generating: cfg.generating,
      subagentCount: cfg.subagentCount || 0,
      subagentRunning: cfg.subagentRunning || 0,
      subagentTokens: cfg.subagentTokens || 0,
      subagentActive: Boolean(cfg.subagentActive),
    },
    cfg.segs ? { speed: laneSpeedFixture(rand, Object.assign({ nowMs, sessionId: cfg.sessionId }, cfg)) } : { speed: null },
  );
  return {
    truncated: false,
    sessions: [
      /* the focused lane shares the dashboard snapshot verbatim, so the HUD
       * row, the vial and the pane cannot disagree about one session's speed */
      { sessionId: focusedSpeed.sessionId, title: '封面黑胶光环折射调参', directory: '/Users/demo/Projects/lumen-atelier', updated: nowMs - 4000, generating: true, subagentCount: 4, subagentRunning: 1, subagentTokens: 1_840_000, subagentActive: true, speed: focusedSpeed },
      mk({ sessionId: 'sess_lumen-demo-0002', title: '导出预设时的宽色域抖动', directory: '/Users/demo/Projects/lumen-atelier', updated: nowMs - 25_000, generating: true, segs: 9, idxStart: 6, tpsBase: 58.4, wobble: 0.26, ttftBase: 1460, hitBase: 0.972, stepMs: 95_000, mainOutTokens: 74_800, mainReqCount: 9 }),
      mk({ sessionId: 'sess_lumen-demo-0003', title: 'README 光学参数对照表', directory: '/Users/demo/Projects/lumen-docs', updated: nowMs - 6 * 60_000, generating: false, segs: 11, idxStart: 3, tpsBase: 83.1, wobble: 0.18, ttftBase: 720, hitBase: 0.988, stepMs: 210_000, mainOutTokens: 96_400, mainReqCount: 12 }),
      mk({ sessionId: 'sess_lumen-demo-0004', title: '移动端预设同步丢失', directory: '/Users/demo/Projects/lumen-atelier-mobile', updated: nowMs - 3 * 3600_000, generating: false, segs: 7, idxStart: 1, tpsBase: 71.6, wobble: 0.3, ttftBase: 980, hitBase: 0.964, stepMs: 340_000, mainOutTokens: 41_200, mainReqCount: 7 }),
      mk({ sessionId: 'sess_lumen-demo-0005', title: 'Batch 渲染队列取消', directory: '/Users/demo/Projects/lumen-atelier', updated: nowMs - 20 * 3600_000, generating: false }),
    ],
  };
}

function makeSpeedPayload(nowMs = Date.now()) {
  const d = makeDemoData(nowMs);
  const sp = d.speed;
  /* headline stats already come from deriveSpeedHeadline() inside makeDemoData,
   * which is the same 14-segment reverse-derivation this slice used to do
   * locally — kept here only for the two bookkeeping fields the curve has no
   * opinion about. */
  sp.mainOutTokens = 268_400; // == ctx.sessionUsage.tokensOut == usage.tokensOut
  sp.mainReqCount = 14;       // == ctx.sessionUsage.turns
  d.catalog = buildDemoCatalog(nowMs, sp);
  assertSpeedCoherent(d);
  return d;
}

const workDir = mkdtempSync(join(tmpdir(), 'zprism-stage-'));
const hostFramesDir = join(workDir, 'host_frames');
const compFramesDir = join(workDir, 'comp_frames');
const staticSrcDir = join(workDir, 'static_src');
mkdirSync(hostFramesDir, { recursive: true });
mkdirSync(compFramesDir, { recursive: true });
mkdirSync(staticSrcDir, { recursive: true });
mkdirSync(OUT_DIR, { recursive: true });

let gatewayBase = '';
const srv = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = url.pathname;

  if (p === '/host.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(HOST_HTML);
    return;
  }
  if (p === '/compositor.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(COMP_HTML);
    return;
  }
  if (p === '/boot.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    res.end(BOOT_SRC);
    return;
  }
  if (p === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ ok: true, version: '0.19.0' }));
    return;
  }
  if (p === '/open-with/apps') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({
      ok: true,
      apps: [
        { id: 'vscode', label: 'VS Code', kind: 'editor' },
        { id: 'cursor', label: 'Cursor', kind: 'editor' },
        { id: 'zed', label: 'Zed', kind: 'editor' },
        { id: 'iterm', label: 'iTerm', kind: 'terminal' },
      ],
    }));
    return;
  }
  if (p === '/api/translate') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({
      ok: true,
      engine: 'mt',
      translated: '平衡菲涅尔边缘光强与封面主色亮度，让黑胶光环在 60fps 下顺滑呼吸且高光不溢白。',
    }));
    return;
  }
  if (p === '/meta') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({
      ok: true,
      name: 'benchmark-runs.csv',
      path: '/Users/demo/Projects/lumen-atelier/data/benchmark-runs.csv',
      size: Buffer.byteLength(DEMO_CSV),
      mtimeMs: Date.now(),
      kind: 'table',
      ext: '.csv',
      mime: 'text/csv; charset=utf-8',
      text: DEMO_CSV,
      truncated: false,
    }));
    return;
  }
  if (p === '/stream') {
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end(DEMO_CSV);
    return;
  }
  if (p === '/viewer') {
    const theme = url.searchParams.get('theme') === 'light' ? 'light' : 'dark';
    const html = renderWorkbenchHtml({
      gateway: gatewayBase,
      token: 'stage-demo-token',
      path: '/Users/demo/Projects/lumen-atelier/data/benchmark-runs.csv',
      name: 'benchmark-runs.csv',
      ext: '.csv',
      kind: 'table',
      streamUrl: `${gatewayBase}/stream?t=stage-demo-token`,
      metaUrl: `${gatewayBase}/meta?t=stage-demo-token`,
      theme,
    });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }
  if (p.startsWith('/host_frames/') || p.startsWith('/comp_frames/') || p.startsWith('/static_src/')) {
    const segs = p.split('/').filter(Boolean);
    const dirMap = { host_frames: hostFramesDir, comp_frames: compFramesDir, static_src: staticSrcDir };
    const f = join(dirMap[segs[0]], segs[1] || '');
    if (existsSync(f)) {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(readFileSync(f));
      return;
    }
  }
  res.writeHead(404);
  res.end('not found');
});

await new Promise((r) => srv.listen(0, '127.0.0.1', () => {
  gatewayBase = `http://127.0.0.1:${srv.address().port}`;
  r();
}));

const chromeProfile = join(workDir, 'chrome-profile');
const chrome = spawn(chromePath, chromeHeadlessArgs(chromeProfile, [
  `${gatewayBase}/host.html?clock=virtual`,
]), { stdio: ['ignore', 'ignore', 'pipe'] });
let chromeStderr = '';
chrome.stderr.on('data', (c) => { chromeStderr += c; });

try {
  let cdpPort = 0;
  const okBoot = await until(() => {
    const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(chromeStderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, 15_000, 50);
  if (!okBoot) throw new Error(`Chrome failed to expose CDP port:\n${chromeStderr}`);

  // Connect browser target to open second page cleanly
  const hostTarget = (await listTargets(cdpPort)).find((t) => t.type === 'page' && t.url.includes('/host.html'));
  if (!hostTarget) throw new Error('host.html target missing');

  const host = new CdpClient(hostTarget.webSocketDebuggerUrl, { timeoutMs: 20_000 });
  await host.connect();
  await host.send('Page.enable');
  await host.send('Emulation.setDeviceMetricsOverride', {
    width: 1248, height: 734, deviceScaleFactor: 2, mobile: false,
  });

  // Wait for DOM ready and inject real app/payload/boot.js directly
  await until(async () => (await host.evalJson(`document.readyState === 'complete'`)).value === true);
  const bootEval = await host.evalJson(BOOT_SRC);
  if (bootEval.error) throw new Error(`boot.js injection error: ${bootEval.error}`);

  // Assert real DOM mount (red line: verify actual DOM existence, never trust eval ok alone)
  const mounted = await until(async () => {
    const res = await host.evalJson(`Boolean(window.__zprism && document.getElementById('zprism-hud') && document.getElementById('zprism-wb-trigger'))`);
    return res.value === true;
  }, 8_000, 50);
  if (!mounted) throw new Error('boot.js failed to mount #zprism-hud / #zprism-wb-trigger');

  const demoPayload = JSON.parse(JSON.stringify(makeDemoData()).replace(/__GATEWAY_BASE__/g, gatewayBase));

  // Create compositor page target via Target.createTarget on host's CDP or browser WS
  const { result: created } = await host.send('Target.createTarget', { url: `${gatewayBase}/compositor.html` });
  const compTarget = (await listTargets(cdpPort)).find((t) => t.id === created.targetId);
  if (!compTarget) throw new Error('compositor.html target missing');
  const comp = new CdpClient(compTarget.webSocketDebuggerUrl, { timeoutMs: 20_000 });
  await comp.connect();
  await comp.send('Page.enable');
  await until(async () => (await comp.evalJson(`document.readyState === 'complete' && Boolean(window.__comp)`)).value === true);

  async function initDemoHostState({ dark = true, theme = 'prism', lang = 'zh', payload = demoPayload } = {}) {
    await host.send('Page.bringToFront');
    await evalAsync(host, `(async () => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse' }));
      window.__zprism.wb.outline(false);
      window.__zprism.omni.panel.close();
      window.__zprism.vial.close();
      window.__stage.setSettingsPage(false);
      window.__stage.setModelPanel(false);
      window.__stage.setScheme(${dark ? 'true' : 'false'});
      window.__stage.setReasoning(false);
      window.__zprism.thought.scan();
      window.__stage.setReasoning(true);
      window.__stage.scrollTimeline(0);
      window.__zprism.setLang(${JSON.stringify(lang)});
      window.__zprism.setScopeTheme('dark', ${JSON.stringify(theme)});
      window.__zprism.setScopeTheme('light', ${JSON.stringify(theme)});
      window.__zprism.setMotion('full');
      window.__zprism.setAmbient(100);
      window.__zprism.beam.set('theme');
      window.__zprism.rim.set('prism');
      window.__zprism.aura.set('on');
      window.__zprism.config.setSnapshot({
        omniModule: 'on', mcpIframe: 'on', peakBadge: 'on',
        customCss: 'off', unreadBadge: 'on', quotaRefresh: 'on', thoughtModel: null
      });
      window.__zprism.omni.setMeta(${JSON.stringify(payload.omni)});
      window.__zprism.setData(${JSON.stringify(payload)});
      window.__stage.setWorking(true);
      window.__zprism.view.sync();
      window.__zprism.omni.scan();
      await window.__zprism.omni.refreshApps();
      window.__zprism.wb.sync();
      window.__zprism.thought.set({ mode: 'bilingual', engine: 'mt', trigger: 'stream' });
      window.__zprism.thought.scan();
      return document.documentElement.getAttribute('data-zp-view');
    })()`);
    await sleep(320);
    await evalAsync(host, `(() => {
      window.__zprism.thought.scan();
      for (var i = 0; i < 4; i++) window.__stageStep(41.6667);
      return true;
    })()`);
    await sleep(160);
    const gateCheck = await evalAsync(host, `({
      view: document.documentElement.getAttribute('data-zp-view'),
      hud: getComputedStyle(document.getElementById('zprism-hud')).display,
      dock: getComputedStyle(document.getElementById('zprism-vial-dock')).display,
      meta: Boolean(window.__zprism.omni.meta()),
      th: window.__zprism.thought.get(),
      thSubShown: Boolean(document.getElementById('zprism-thought-sub') && document.getElementById('zprism-thought-sub').classList.contains('show')),
    })`);
    if (gateCheck.view !== 'chat' || gateCheck.hud === 'none' || gateCheck.dock === 'none' || !gateCheck.meta || gateCheck.th.lines < 1 || !gateCheck.thSubShown) {
      throw new Error(`initDemoHostState overlay check failed: ${JSON.stringify(gateCheck)}`);
    }
  }

  function easeInOut(x) {
    const t = Math.max(0, Math.min(1, x));
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  async function renderHero(variant) {
    const isLightHero = variant === 'light';
    const TOTAL = 128; // 128 frames @ ~16fps (-d 62 = 7.94s loop, < 4.85MB GitHub Camo safe)
    console.log(`Rendering hero-${variant}.webp (${TOTAL} frames @ 16fps, 1440x810)...`);
    await comp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440, height: 810, deviceScaleFactor: 1, mobile: false,
    });
    await host.send('Emulation.setDeviceMetricsOverride', {
      width: 1248, height: 734, deviceScaleFactor: 1, mobile: false,
    });

    await initDemoHostState({ dark: !isLightHero, theme: 'prism', lang: 'zh' });
    await evalAsync(host, `(() => {
      window.__zprism.vial.open();
      window.__zprism.vial.poke(0.6);
      return true;
    })()`);

    const prefix = isLightHero ? 'hl' : 'hd';

    // Capture live frames from host.html running real boot.js at each storyboard step
    for (let f = 0; f < TOTAL; f++) {
      // Drive real UI milestones at exact frames (128 frames @ 16fps = ~7.94s loop)
      if (f === 26) {
        await evalAsync(host, `(() => {
          var t = document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="trend"]');
          if (t) t.click();
          window.__zprism.vial.poke(-0.55);
          return true;
        })()`);
      } else if (f === 35) {
        await evalAsync(host, `(() => {
          var t = document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="cache"]');
          if (t) t.click();
          return true;
        })()`);
      } else if (f === 43) {
        await evalAsync(host, `(() => {
          window.__zprism.setScopeTheme(${isLightHero ? "'light'" : "'dark'"}, 'forest');
          var t = document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="quota"]');
          if (t) t.click();
          window.__zprism.vial.poke(0.5);
          return true;
        })()`);
      } else if (f === 54) {
        await evalAsync(host, `(() => {
          window.__zprism.setScopeTheme(${isLightHero ? "'light'" : "'dark'"}, 'ember');
          return true;
        })()`);
      } else if (f === 64) {
        // Flip dark <-> light scope automatically via host class MutationObserver
        await evalAsync(host, `(() => {
          window.__stage.setScheme(${isLightHero ? 'true' : 'false'});
          window.__zprism.setScopeTheme(${isLightHero ? "'dark'" : "'light'"}, 'prism');
          window.__zprism.vial.poke(-0.45);
          return true;
        })()`);
      } else if (f === 77) {
        await evalAsync(host, `(() => {
          window.__zprism.setScopeTheme(${isLightHero ? "'dark'" : "'light'"}, 'ember');
          return true;
        })()`);
      } else if (f === 86) {
        await evalAsync(host, `(() => {
          window.__zprism.setScopeTheme(${isLightHero ? "'dark'" : "'light'"}, 'forest');
          return true;
        })()`);
      } else if (f === 96) {
        // Flip back to primary scheme + prism + show compaction panel / cache cliff.
        // The badge no longer opens this panel from an idle/warn state (08j
        // reroutes it to the confirm card), so the hero walks the cache-tab card
        // too — and asserts it landed instead of clicking behind an `if (b)`.
        await evalAsync(host, `(() => {
          window.__stage.setScheme(${isLightHero ? 'false' : 'true'});
          window.__zprism.setScopeTheme(${isLightHero ? "'light'" : "'dark'"}, 'prism');
          var t = document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="cache"]');
          if (t) t.click();
          var entry = document.querySelector('#zprism-vial-pop [data-zp-cmp-card]');
          if (!entry) throw new Error('hero f96: cache-tab compaction card missing');
          entry.click();
          var card = document.getElementById('zprism-compact-card');
          if (!card || !card.classList.contains('open')) throw new Error('hero f96: #zprism-compact-card failed to open');
          if (!card.querySelectorAll('.zp-cp-list .zp-vc-cevt').length) throw new Error('hero f96: compaction panel has no history rows');
          window.__zprism.vial.poke(0.72);
          return true;
        })()`);
      } else if (f === 110) {
        await evalAsync(host, `(() => {
          document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse' }));
          window.__zprism.vial.open();
          var t = document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="quota"]');
          if (t) t.click();
          return true;
        })()`);
      }

      // Sweep pointer across composer for 17b-rim.js cursor prism spotlight
      const ptrX = 340 + 480 * (0.5 + 0.5 * Math.sin((f / TOTAL) * Math.PI * 6));
      await evalAsync(host, `(() => {
        window.dispatchEvent(new PointerEvent('pointermove', { clientX: ${ptrX.toFixed(1)}, clientY: 668, pointerType: 'mouse', isPrimary: true }));
        return window.__stageStep(62);
      })()`);

      await capturePng(host, join(hostFramesDir, `${prefix}_${String(f).padStart(3, '0')}.png`));
    }

    await comp.send('Page.bringToFront');
    // Composite all 128 frames through compositor.html (3D perspective + optical horizon + prism sweep)
    for (let f = 0; f < TOTAL; f++) {
      const t = f / TOTAL;
      // Window reveal & seamless exit envelope
      let winOpacity = 1;
      let scale = 1;
      if (f < 11) {
        const e = easeInOut(f / 11);
        winOpacity = e;
        scale = 0.92 + 0.08 * e;
      } else if (f >= 117) {
        const e = easeInOut((TOTAL - 1 - f) / 10);
        winOpacity = e;
        scale = 0.94 + 0.06 * e;
      }

      // Subtle cinematic 3D camera drift (periodic over t)
      const ry = Math.sin(t * Math.PI * 2) * 3.2;
      const rx = 1.9 + Math.cos(t * Math.PI * 4) * 1.0;
      const tx = Math.sin(t * Math.PI * 2) * 7;
      const ty = Math.cos(t * Math.PI * 2) * 3.5;

      // Diagonal prism dispersion sweep on entrance (f04..f20), scope flip (f61..f72), return (f93..f104), exit (f117..f127)
      let beamPos = -1;
      let beamAlpha = 0;
      if (f >= 4 && f <= 20) {
        const p = (f - 4) / 16;
        beamPos = p;
        beamAlpha = Math.sin(p * Math.PI) * 0.92;
      } else if (f >= 61 && f <= 72) {
        const p = (f - 61) / 11;
        beamPos = p;
        beamAlpha = Math.sin(p * Math.PI) * 0.70;
      } else if (f >= 93 && f <= 104) {
        const p = (f - 93) / 11;
        beamPos = p;
        beamAlpha = Math.sin(p * Math.PI) * 0.70;
      } else if (f >= 117 && f <= 127) {
        const p = (f - 117) / 10;
        beamPos = p;
        beamAlpha = Math.sin(p * Math.PI) * 0.55;
      }

      const srcA = `${gatewayBase}/host_frames/${prefix}_${String(f).padStart(3, '0')}.png`;
      await evalAsync(comp, `window.__comp.renderHeroFrame(${JSON.stringify({
        t,
        light: isLightHero,
        srcA,
        srcB: '',
        mix: 0,
        winOpacity,
        scale,
        rx,
        ry,
        tx,
        ty,
        beamPos,
        beamAlpha,
      })})`);
      await capturePng(comp, join(compFramesDir, `${prefix}_c_${String(f).padStart(3, '0')}.png`));
    }

    // Encode animated WebP via img2webp with strict <= 4.85 MB GitHub Camo ceiling
    const outFile = join(OUT_DIR, `hero-${variant}.webp`);
    for (const q of [50, 42, 34]) {
      const args = ['-loop', '0', '-sharp_yuv', '-m', '4'];
      for (let f = 0; f < TOTAL; f++) {
        args.push('-d', '62', '-lossy', '-q', String(q),
          join(compFramesDir, `${prefix}_c_${String(f).padStart(3, '0')}.png`));
      }
      args.push('-o', outFile);
      const enc = spawnSync(IMG2WEBP, args, { stdio: 'inherit' });
      if (enc.status !== 0) throw new Error(`img2webp failed for hero-${variant}.webp`);
      const sz = statSync(outFile).size;
      console.log(`  ✓ wrote ${outFile} (q=${q}, ${(sz / (1024 * 1024)).toFixed(2)} MB)`);
      if (sz <= 4_850_000) break;
    }
  }

  async function renderStaticScreenshots() {
    console.log('Rendering static overview screenshots (4 composites from live boot.js)...');
    await host.send('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 740, deviceScaleFactor: 1, mobile: false,
    });
    await comp.send('Emulation.setDeviceMetricsOverride', {
      width: 1600, height: 920, deviceScaleFactor: 1, mobile: false,
    });

    const saveShot = async (name, clip = null) => {
      const p = join(staticSrcDir, `${name}.png`);
      await capturePng(host, p, clip);
      return `${gatewayBase}/static_src/${name}.png`;
    };
    const encodeWebp = (pngPath, webpName) => {
      const outPath = join(OUT_DIR, webpName);
      const r = spawnSync(CWEBP, ['-q', '90', '-sharp_yuv', pngPath, '-o', outPath], { stdio: 'inherit' });
      if (r.status !== 0) throw new Error(`cwebp failed for ${webpName}`);
      console.log(`  ✓ wrote ${outPath}`);
    };

    // 1. themes.webp — 3 themes x 2 scopes (6 genuine boot.js renders)
    const themeDefs = [
      { key: 'prism', dark: true, title: 'Prism · Dark', code: 'scopes.dark = "prism"' },
      { key: 'forest', dark: true, title: 'Forest · Dark', code: 'scopes.dark = "forest"' },
      { key: 'ember', dark: true, title: 'Ember · Dark', code: 'scopes.dark = "ember"' },
      { key: 'prism', dark: false, title: 'Prism · Light', code: 'scopes.light = "prism"' },
      { key: 'forest', dark: false, title: 'Forest · Light', code: 'scopes.light = "forest"' },
      { key: 'ember', dark: false, title: 'Ember · Light', code: 'scopes.light = "ember"' },
    ];
    const themeUrls = [];
    for (const td of themeDefs) {
      await initDemoHostState({ dark: td.dark, theme: td.key, lang: 'zh' });
      await evalAsync(host, `(() => {
        window.__zprism.vial.close();
        window.__stage.setWorking(true);
        window.__stageStep(41.6667);
        window.__stageStep(41.6667);
        return true;
      })()`);
      await sleep(80);
      themeUrls.push({ ...td, url: await saveShot(`theme_${td.key}_${td.dark ? 'd' : 'l'}`) });
    }
    const themesHtml = `<div class="sc-grid-6">${themeUrls.map((t) => `
      <div class="sc-tile">
        <div class="sc-frame"><img src="${t.url}" /></div>
        <div class="sc-cap"><b>${t.title}</b><span>${t.code}</span></div>
      </div>`).join('')}</div>`;
    await evalAsync(comp, `window.__comp.renderStaticLayout(${JSON.stringify(themesHtml)})`);
    const themesPng = join(workDir, 'themes.png');
    await capturePng(comp, themesPng);
    encodeWebp(themesPng, 'themes.webp');

    // 2. vial-telemetry.webp — Tier-C Vial Popover (Cache tab) + Subagent Card + Compaction Panel
    await initDemoHostState({ dark: true, theme: 'prism', lang: 'zh' });
    await evalAsync(host, `(() => {
      window.__zprism.vial.open();
      window.__zprism.vial.poke(0.55);
      for (var i = 0; i < 6; i++) window.__stageStep(41.6667);
      var brk = document.querySelector('#zprism-vial-pop [data-zp-brk-toggle]');
      if (brk) brk.click();
      var tab = document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="cache"]');
      if (tab) tab.click();
      return true;
    })()`);
    await sleep(80);
    const vialMainUrl = await saveShot('vial_main');

    // Clip Subagent Detail Card
    const subRect = await evalAsync(host, `(() => {
      var tab = document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="trend"]');
      if (tab) tab.click();
      var trig = document.getElementById('zp-v-subtrigger');
      if (!trig) throw new Error('#zp-v-subtrigger missing');
      trig.click();
      var card = document.getElementById('zprism-subagent-card');
      if (!card || !card.classList.contains('open')) throw new Error('#zprism-subagent-card failed to open');
      var r = card.getBoundingClientRect();
      return { x: Math.ceil(r.left + 1), y: Math.ceil(r.top + 1), width: Math.floor(r.width - 2), height: Math.floor(r.height - 2) };
    })()`);
    await sleep(60);
    const subUrl = await saveShot('vial_subcard', subRect);

    // Clip /compact Compaction Panel. Since the v0.21.1 C-case the badge is
    // rerouted by 08j: an idle/warn badge click opens the CONFIRM card, and it
    // only toggles this panel while busy/live (a 4 s done-flash). Typing the
    // fixture's compaction inside that flash would be a fake state, so the
    // sheet is shot through the cache-tab card instead (08h → cmpPanelOpen()),
    // which is what a real user clicks when the last compaction is minutes old.
    const cmpRect = await evalAsync(host, `(() => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse' }));
      window.__zprism.vial.open();
      var tab = document.querySelector('#zprism-vial-pop .zp-vc-tab[data-vtab="cache"]');
      if (!tab) throw new Error('cache tab missing');
      tab.click();
      var entry = document.querySelector('#zprism-vial-pop [data-zp-cmp-card]');
      if (!entry) throw new Error('cache-tab compaction card missing — fixture needs a compaction inside the 4h recent window');
      entry.click();
      var card = document.getElementById('zprism-compact-card');
      if (!card || !card.classList.contains('open')) throw new Error('#zprism-compact-card failed to open');
      var rows = card.querySelectorAll('.zp-cp-list .zp-vc-cevt');
      if (rows.length < 2 || card.querySelector('.zp-cp-empty')) {
        throw new Error('#zprism-compact-card opened with no history (rows=' + rows.length + ')');
      }
      var r = card.getBoundingClientRect();
      if (!r.width || !r.height) throw new Error('#zprism-compact-card is open but paints nothing (' + r.width + '×' + r.height + ')');
      return { x: Math.ceil(r.left + 1), y: Math.ceil(r.top + 1), width: Math.floor(r.width - 2), height: Math.floor(r.height - 2) };
    })()`);
    await sleep(60);
    const cmpUrl = await saveShot('vial_cmpcard', cmpRect);

    const vialHtml = `<div class="sc-duo">
      <div class="sc-card-box">
        <div class="sc-badge-top"><i></i><span>Tier-C 上下文试管 · 缓存命中率曲线 · 悬浮配额 HUD &amp; 工具条胶囊</span></div>
        <div class="sc-frame"><img src="${vialMainUrl}" /></div>
      </div>
      <div class="sc-col sc-col-2">
        <div class="sc-card-box">
          <div class="sc-badge-top"><i></i><span>子代理遥测明细卡 (#zprism-subagent-card)</span></div>
          <div class="sc-frame contain"><img src="${subUrl}" /></div>
        </div>
        <div class="sc-card-box">
          <div class="sc-badge-top"><i></i><span>/compact 自动压缩边界与历史面板 (#zprism-compact-card)</span></div>
          <div class="sc-frame contain"><img src="${cmpUrl}" /></div>
        </div>
      </div>
    </div>`;
    await evalAsync(comp, `window.__comp.renderStaticLayout(${JSON.stringify(vialHtml)})`);
    const vialPng = join(workDir, 'vial-telemetry.png');
    await capturePng(comp, vialPng);
    encodeWebp(vialPng, 'vial-telemetry.webp');

    // 3. workbench-omni-thought.webp — Thought Subtitles + Outline + Code Fold + Omni Panel + Context Menu
    await initDemoHostState({ dark: true, theme: 'prism', lang: 'zh' });
    await evalAsync(host, `(() => {
      window.__zprism.vial.close();
      window.__zprism.wb.outline(true);
      window.__zprism.omni.panel.open('/Users/demo/Projects/lumen-atelier/data/benchmark-runs.csv');
      for (var i = 0; i < 4; i++) window.__stageStep(41.6667);
      return true;
    })()`);
    await sleep(550); // allow iframe /viewer to load benchmark-runs.csv cleanly
    const wbReady = await evalAsync(host, `(() => {
      var p = document.getElementById('zprism-omni-panel');
      var o = document.getElementById('zprism-wb-outline');
      return {
        panel: p ? getComputedStyle(p).display : 'missing',
        outline: o ? getComputedStyle(o).display : 'missing',
      };
    })()`);
    if (wbReady.panel === 'none' || wbReady.panel === 'missing' || wbReady.outline === 'none' || wbReady.outline === 'missing') {
      throw new Error(`wb_main panel/outline not visible: ${JSON.stringify(wbReady)}`);
    }
    const wbMainUrl = await saveShot('wb_main');

    // Capture Omni right-click menu over highlighted path link
    const menuRect = await evalAsync(host, `(() => {
      window.__zprism.wb.outline(false);
      window.__zprism.omni.panel.close();
      var lis = document.querySelectorAll('.zc-prose li');
      var hitNode = null, idx = -1;
      for (var n = 0; n < lis.length; n++) {
        var walker = document.createTreeWalker(lis[n], NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          var i = walker.currentNode.nodeValue.indexOf('data/benchmark-runs.csv');
          if (i >= 0) { hitNode = walker.currentNode; idx = i + 5; break; }
        }
        if (hitNode) break;
      }
      if (!hitNode) throw new Error('omni path text node not found');
      var range = document.createRange();
      range.setStart(hitNode, idx);
      range.setEnd(hitNode, idx + 1);
      var cr = range.getBoundingClientRect();
      hitNode.parentElement.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, button: 2,
        clientX: cr.left + cr.width / 2, clientY: cr.top + cr.height / 2,
      }));
      var menu = document.getElementById('zprism-omni-menu');
      if (!menu) throw new Error('#zprism-omni-menu failed to open');
      var mr = menu.getBoundingClientRect();
      var minX = Math.max(0, Math.floor(Math.min(cr.left - 30, mr.left - 12)));
      var minY = Math.max(0, Math.floor(Math.min(cr.top - 18, mr.top - 12)));
      var maxX = Math.min(1280, Math.ceil(Math.max(cr.right + 40, mr.right + 12)));
      var maxY = Math.min(740, Math.ceil(Math.max(cr.bottom + 20, mr.bottom + 12)));
      return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    })()`);
    await sleep(60);
    const omniMenuUrl = await saveShot('wb_menu', menuRect);

    // Capture Thought Subtitle closeup
    const thRect = await evalAsync(host, `(() => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse' }));
      var box = document.getElementById('zc-reasoning-box');
      var sub = document.getElementById('zprism-thought-sub');
      if (!sub || !sub.classList.contains('show')) throw new Error('#zprism-thought-sub not visible');
      var r1 = box.getBoundingClientRect();
      var r2 = sub.getBoundingClientRect();
      var top = Math.max(0, Math.floor(Math.min(r1.top, r2.top) - 34));
      var bot = Math.min(740, Math.ceil(Math.max(r1.bottom, r2.bottom) + 22));
      var left = Math.max(0, Math.floor(Math.min(r1.left, r2.left) - 14));
      var width = Math.min(540, Math.ceil(1280 - left));
      return { x: left, y: top, width: width, height: bot - top };
    })()`);
    const thoughtUrl = await saveShot('wb_thought', thRect);

    const wbHtml = `<div class="sc-duo">
      <div class="sc-card-box">
        <div class="sc-badge-top"><i></i><span>会话大纲浮层 · 代码块吸顶折叠 · Omni 检视台冻结表头表格</span></div>
        <div class="sc-frame"><img src="${wbMainUrl}" /></div>
      </div>
      <div class="sc-col sc-col-2">
        <div class="sc-card-box">
          <div class="sc-badge-top"><i></i><span>思考过程双语字幕 (四遍 Markdown 掩码 + 流式 / 展开双档)</span></div>
          <div class="sc-frame contain"><img src="${thoughtUrl}" /></div>
        </div>
        <div class="sc-card-box">
          <div class="sc-badge-top"><i></i><span>Omni 路径零篡改高亮 &amp; 外部编辑器精确跳行右键菜单</span></div>
          <div class="sc-frame contain"><img src="${omniMenuUrl}" /></div>
        </div>
      </div>
    </div>`;
    await evalAsync(comp, `window.__comp.renderStaticLayout(${JSON.stringify(wbHtml)})`);
    const wbPng = join(workDir, 'workbench-omni-thought.png');
    await capturePng(comp, wbPng);
    encodeWebp(wbPng, 'workbench-omni-thought.webp');

    // 4. settings-optics.webp — Native Settings Page PRISM Control Center + Composer Optical FX + Peak Pills
    await initDemoHostState({ dark: true, theme: 'prism', lang: 'zh' });
    await evalAsync(host, `(() => {
      window.__zprism.vial.close();
      window.__stage.setSettingsPage(true);
      window.__zprism.settings.tab('appearance');
      return Boolean(document.getElementById('zprism-settings-card'));
    })()`);
    await sleep(100);
    const settingsUrl = await saveShot('opt_settings');

    // Capture Composer Optical Stack (Beam + Rim + Aura + Telemetry Dock)
    await host.send('Page.bringToFront');
    const compRect = await evalAsync(host, `(() => {
      window.__stage.setSettingsPage(false);
      window.__zprism.view.sync();
      window.__stage.setWorking(true);
      window.__zprism.beam.set('theme');
      window.__zprism.beam.refresh();
      window.__zprism.rim.set('prism');
      window.__zprism.rim.refresh();
      window.__zprism.aura.set('on');
      window.__zprism.aura.refresh();
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 620, clientY: 668, pointerType: 'mouse', isPrimary: true }));
      for (var i = 0; i < 8; i++) window.__stageStep(50);
      var beam = document.getElementById('zprism-beam');
      var aura = document.getElementById('zprism-aura');
      var bs = window.__zprism.beam.state();
      if (!beam || getComputedStyle(beam).display === 'none' || bs.draws < 1) {
        throw new Error('#zprism-beam not active: ' + JSON.stringify(bs));
      }
      if (!aura || getComputedStyle(aura).display === 'none') throw new Error('#zprism-aura not active');
      var c = document.querySelector('[data-testid="v4-composer"]');
      var r = c.getBoundingClientRect();
      return { x: Math.max(0, Math.floor(r.left - 24)), y: Math.max(0, Math.floor(r.top - 165)), width: Math.ceil(r.width + 48), height: Math.ceil(r.height + 200) };
    })()`);
    await sleep(60);
    await evalAsync(host, `window.__stageStep(50)`);
    const composerUrl = await saveShot('opt_composer', compRect);

    // Capture Model Panel with Peak/Off-Peak Pills + Thought Effort Slider
    const mpRect = await evalAsync(host, `(() => {
      window.__stage.setModelPanel(true);
      window.__zprism.peak.scan();
      var mp = document.getElementById('zc-model-panel');
      var r = mp.getBoundingClientRect();
      return { x: Math.max(0, r.left - 12), y: Math.max(0, r.top - 12), width: r.width + 24, height: r.height + 24 };
    })()`);
    const modelUrl = await saveShot('opt_model', mpRect);

    const optHtml = `<div class="sc-duo">
      <div class="sc-card-box">
        <div class="sc-badge-top"><i></i><span>宿主外观页原生设置中心 (6 页签 · 3 预设 · 字体两轴 · 通道诊断)</span></div>
        <div class="sc-frame"><img src="${settingsUrl}" /></div>
      </div>
      <div class="sc-col sc-col-2">
        <div class="sc-card-box">
          <div class="sc-badge-top"><i></i><span>输入框光学堆叠 (WebGL2 SDF 工作流光 + 棱镜边框 + 同源底光)</span></div>
          <div class="sc-frame contain"><img src="${composerUrl}" /></div>
        </div>
        <div class="sc-card-box">
          <div class="sc-badge-top"><i></i><span>模型选择器峰谷倍率徽标 &amp; 原生思考强度滑块桥接</span></div>
          <div class="sc-frame contain"><img src="${modelUrl}" /></div>
        </div>
      </div>
    </div>`;
    await evalAsync(comp, `window.__comp.renderStaticLayout(${JSON.stringify(optHtml)})`);
    const optPng = join(workDir, 'settings-optics.png');
    await capturePng(comp, optPng);
    encodeWebp(optPng, 'settings-optics.webp');
  }

  /* 5. speed-telemetry — the "我想看到模型速度" shot: HUD session lanes with the
   * per-agent swarm drawer, plus the TPS dashboard (pool / stat chips / hover
   * readout). Standalone PNGs land next to the composed sheet so the exact
   * pixels sent to a customer are the pixels this stage asserted on. */
  async function renderSpeedShot() {
    console.log('Rendering speed-telemetry (HUD 泳道 + TPS 仪表盘, 4 shots from live boot.js)...');
    const speedPayload = JSON.parse(JSON.stringify(makeSpeedPayload()).replace(/__GATEWAY_BASE__/g, gatewayBase));
    assertSpeedCoherent(speedPayload);
    await host.send('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 740, deviceScaleFactor: 1, mobile: false,
    });
    await comp.send('Emulation.setDeviceMetricsOverride', {
      width: 1600, height: 920, deviceScaleFactor: 1, mobile: false,
    });

    const saveShot = async (name, clip = null) => {
      const p = join(staticSrcDir, `${name}.png`);
      await capturePng(host, p, clip);
      return { url: `${gatewayBase}/static_src/${name}.png`, file: p };
    };

    await initDemoHostState({ dark: true, theme: 'prism', lang: 'zh', payload: speedPayload });

    // --- shot 1: HUD lanes, swarm drawer expanded -------------------------
    const hudRect = await evalAsync(host, `(() => {
      var lanes = document.getElementById('zp-lanes');
      if (!lanes) throw new Error('#zp-lanes never rendered (catalog push missing)');
      var rows = lanes.querySelectorAll('.zp-lane');
      if (rows.length !== 2) throw new Error('expected 2 generating lanes, got ' + rows.length);
      var pill = rows[0].querySelector('.zp-lane-swarm');
      if (!pill) throw new Error('lane 1 has no swarm pill');
      pill.click();
      var drawer = rows[0].nextElementSibling;
      if (!drawer || !drawer.classList.contains('on')) throw new Error('swarm drawer failed to open');
      var agents = drawer.querySelectorAll('.zp-lane-swrow');
      if (agents.length < 1) throw new Error('drawer has no per-agent rows (laneActive false?)');
      var r = document.getElementById('zprism-hud').getBoundingClientRect();
      return { x: Math.max(0, Math.floor(r.left - 12)), y: Math.max(0, Math.floor(r.top - 12)),
               width: Math.ceil(r.width + 24), height: Math.ceil(r.height + 24) };
    })()`);
    await sleep(90);
    const hudShot = await saveShot('speed_hud', hudRect);

    // --- shot 2: dashboard open, focused lane selected --------------------
    const dashGate = await evalAsync(host, `(() => {
      document.getElementById('zp-lanes-open').click();
      var el = document.getElementById('zprism-tps-dash');
      if (!el || !el.classList.contains('open')) throw new Error('#zprism-tps-dash did not open');
      if (getComputedStyle(el).display === 'none') throw new Error('dash is open but display:none');
      if (el.querySelectorAll('.zp-tpd-pool-item').length !== 5) throw new Error('pool lane count drifted');
      var nm = el.querySelector('.zp-tpd-dname');
      if (!nm || nm.textContent.indexOf('封面黑胶') < 0) throw new Error('detail pane is not the focused session: ' + (nm && nm.textContent));
      var big = el.querySelector('.zp-tpd-big');
      if (!big || !/\\d/.test(big.textContent)) throw new Error('big tps figure missing');
      if (!el.querySelector('.zp-tpd-curve')) throw new Error('curve svg missing');
      var info = document.getElementById('zp-tpd-curve-info');
      if (!info) throw new Error('#zp-tpd-curve-info missing');
      return { idleLabel: info.textContent, big: big.textContent.trim() };
    })()`);
    await sleep(120);

    // --- shot 3: the same pane with the crosshair readout lit -------------
    // 落地真: the label must actually change under the pointer, and the
    // crosshair line must flip from display:none. A green here means the
    // hover path really runs, not that a card was merely painted.
    const hover = await evalAsync(host, `(() => {
      var curve = document.querySelector('#zprism-tps-dash .zp-tpd-curve');
      var r = curve.getBoundingClientRect();
      curve.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, pointerType: 'mouse', isPrimary: true,
        clientX: r.left + r.width * 0.62, clientY: r.top + r.height * 0.5,
      }));
      var info = document.getElementById('zp-tpd-curve-info');
      var hair = document.getElementById('zp-tpd-cxhair');
      return { text: info.textContent, hair: getComputedStyle(hair).display };
    })()`);
    // the readout is '#idx · tps t/s · out tok · 首字 Xs' — the idle label is
    // '近 N 段', so a match here proves the pointer path ran and rewrote it
    if (hover.text === dashGate.idleLabel || !/#\d+\s*·\s*[\d.]+\s*t\/s/.test(hover.text) || hover.hair === 'none') {
      throw new Error(`curve hover never landed: ${JSON.stringify(hover)} (idle: ${dashGate.idleLabel})`);
    }
    await sleep(60);
    const dashRect = await evalAsync(host, `(() => {
      var r = document.getElementById('zprism-tps-dash').getBoundingClientRect();
      return { x: Math.max(0, Math.floor(r.left - 10)), y: Math.max(0, Math.floor(r.top - 10)),
               width: Math.ceil(r.width + 20), height: Math.ceil(r.height + 20) };
    })()`);
    const dashShot = await saveShot('speed_dash', dashRect);

    // --- shot 4: whole window, dashboard in context -----------------------
    await evalAsync(host, `(() => {
      var el = document.getElementById('zprism-tps-dash');
      el.scrollTop = 0;
      return true;
    })()`);
    await sleep(60);
    const fullShot = await saveShot('speed_full');

    // standalone shots: what gets pasted into a customer chat is the exact
    // file the gates above asserted on, not a re-encode of the composed sheet
    for (const s of [hudShot, dashShot, fullShot]) {
      writeFileSync(join(OUT_DIR, basename(s.file)), readFileSync(s.file));
    }

    // Same card shape the existing static sheets use: #static-root is a fixed
    // padded box, so a wrapper grid around .sc-duo overflows it and silently
    // pushes the third tile off-canvas. The disclosure rides as a .sc-cap row
    // inside the big card, which flexes without stealing the frame's height.
    const speedHtml = `<div class="sc-duo">
      <div class="sc-card-box">
        <div class="sc-badge-top"><i></i><span>整窗上下文 · TPS 仪表盘的会话池与 4 枚统计胶囊</span></div>
        <div class="sc-frame"><img src="${fullShot.url}" /></div>
        <div class="sc-cap" style="flex:none;padding-top:8px"><b>画面由 poc/showcase-stage 运行本仓库真实前端源码渲染</b><span>工作区 lumen-atelier 与全部数值为虚构演示夹具</span></div>
      </div>
      <div class="sc-col sc-col-2">
        <div class="sc-card-box">
          <div class="sc-badge-top"><i></i><span>生成中会话泳道 · 末段 t/s + 子代理逐代理抽屉</span></div>
          <div class="sc-frame contain"><img src="${hudShot.url}" /></div>
        </div>
        <div class="sc-card-box">
          <div class="sc-badge-top"><i></i><span>分段曲线悬停读数（光标十字线实测已落地）</span></div>
          <div class="sc-frame contain"><img src="${dashShot.url}" /></div>
        </div>
      </div>
    </div>`;
    await evalAsync(comp, `window.__comp.renderStaticLayout(${JSON.stringify(speedHtml)})`);
    const speedPng = join(workDir, 'speed-telemetry.png');
    await capturePng(comp, speedPng);
    const outPath = join(OUT_DIR, 'speed-telemetry.webp');
    const enc = spawnSync(CWEBP, ['-q', '90', '-sharp_yuv', speedPng, '-o', outPath], { stdio: 'inherit' });
    if (enc.status !== 0) throw new Error('cwebp failed for speed-telemetry.webp');
    console.log(`  ✓ wrote ${outPath} (hover readout: "${hover.text}")`);
  }

  if (ONLY === 'all' || ONLY === 'hero-dark') await renderHero('dark');
  if (ONLY === 'all' || ONLY === 'hero-light') await renderHero('light');
  if (ONLY === 'all' || ONLY === 'static') await renderStaticScreenshots();
  if (ONLY === 'all' || ONLY === 'speed') await renderSpeedShot();

  host.close();
  comp.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  await rmRf(workDir);
}
