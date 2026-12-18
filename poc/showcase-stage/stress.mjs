#!/usr/bin/env node
// stress.mjs — 边界视觉压测夹具（ROADMAP 第 11 条「边界视觉压测夹具」）。
//
// 离线、零依赖：起本机 node:http（127.0.0.1 随机端口）托管 showcase 的 host.html
// 与真实载荷 app/payload/boot.js；用无头 Chrome（app/tools/find-chrome.mjs 同款
// 发现/启动路径）注入载荷后，经载荷自己的 API（__zpApi.setData / 真实 .click()）
// 制造高频视觉边界态，再对**真实 DOM** 读几何与计算样式做不变量断言，PASS/FAIL
// 逐条打印、汇总，任一失败退出码 1。改完 UI 跑一遍即扫齐四类边界。
//
// 四态（--only 可单选；默认 all，按序跑在同一个页面里）：
//
//   long-model   长模型名截断
//     制造：usage.models 第 1 项塞 70+ 字符模型 id，第 2 项带 provider/ 前缀，
//           第 3 项短名 'GLM-5.4' 作「无需夹紧」对照；quota/reset 同屏。
//     断言：芯片行 3 枚；长名完整抵达 DOM（`<name> ×112`，未被 JS 预截断）；
//           provider 前缀按目录去前缀；长芯片计算样式 nowrap/hidden/ellipsis，
//           scrollWidth 真的大于 clientWidth；短芯片不溢出（对照）；
//           HUD 宽钉在 280px（默认 --zp-hud-w）、钉在左下 14px、整块在视口内、
//           无后代越出面板/视口、HUD 自身无横向溢出；配额行同屏。
//
//   day-light    浅色作用域 DAY 配色
//     说明：载荷主题表（03-themes.js THEMES）没有名为 DAY 的 preset；仓内「DAY
//           配色」= 浅色作用域的 light map（CHANGELOG L27 / HANDOFF 技术债 #4
//           「光学试管浅色作用域眼验：浅色作用域 DAY 配色逻辑已有断言覆盖，但尚未
//           在真实浅色宿主环境下眼验」）。这里验的是 prism 的 light map。
//     制造：__stage.setScheme(false) 摘掉 html.dark（载荷 ThemeObserver 监听
//           documentElement class，异步重放 light map）+ Emulation 模拟
//           prefers-color-scheme: light；随后再切回深色验双向跟随。
//     断言：html.dark 消失、html color-scheme 翻 light；must-differ：--color-brand
//           实解析值 深 rgb(45,212,191) ≠ 浅 rgb(13,148,136)；--color-usage-chart-2
//           深 rgb(94,234,212) ≠ 浅 rgb(45,212,191) 且 ≠ 宿主浅色库存 #14b8a6 →
//           证明载荷自己的 light map 落地（不是宿主默认浅色）；--color-background
//           /--color-foreground 翻转；HUD 实渲染文字色 = 作用域 foreground、.zp-gem
//           = 作用域 brand、HUD 底色两态不同；切回深色后恢复原值。
//           data-zprism-theme 两态都是 'prism'（已知假阴性，只记录不作判别位）。
//
//   swarm-200    200+ 并发子代理 swarm
//     制造：会话 1（宿主页 data-session-id 指的 sess_lumen-demo-0001）=「主停群跑」
//           极端态：generating:false / subagentActive:true / 240 子代理 / 217 在跑 /
//           9.9M tok，speed.subagents 7 条（> LANE_DRAWER_MAX=5 → 抽屉 +2 · 08d）；
//           会话 2 普通生成中（12/11）；会话 3 空闲（应被泳道过滤掉）。
//     断言：泳道只有 2 条且空闲会话不出现；当前会话泳道 .cur；蜂群胶囊文本
//           `217/240 蜂群›`、title `子代理蜂群：217/240 · 9.9M tok`、带 run 态；
//           点胶囊 → 内联抽屉 .on：恰 5 行（首行 Explore / 680.0K / ctx 49% /
//           96.2 t/s）+ `+2 · 08d`；非当前会话抽屉只给 `1.2M tok` 一行（不给别家
//           子代理明细）；抽屉展开后 HUD 仍在视口内、宽度 280、无越界无横溢；
//           再点收起；点 #zp-lanes-open → 仪表盘 #zprism-tps-dash.open 居中 640px
//           在视口内：池 3 行、选中当前会话、`⚡217/240`（run 态）、`12 段`；
//           详情蜂群卡「子代理蜂群 · 240（217 运行中）」+ 5 行 + `+2 · 08d`；
//           仪表盘无横向溢出；点 ✕ 关闭。
//
//   coldstart    冷启动异常卡
//     说明：仓内没有命名某个「冷启动异常卡」的文档；这里钉的是冷启动首推可能遇到
//           的两张「异常/异常感」卡，两张都测：
//     (a) HUD 异常卡 #zp-hud-warn：冷启动首推即失败——quota 监控
//         attemptResult:'failed'（无 fiveHour/weekly，providerKind 非 third/apikey）
//         + diag.dbError；断言单行琥珀卡 #zp-hud-warn：文本
//         `数据库读取失败 · 配额拉取失败`、title `select: database is locked ·
//         quota: timeout`、nowrap/hidden/ellipsis、卡在 HUD 内、无 .zp-row、
//         无 .zp-wait 占位、HUD 在视口内无越界。对照：同一断言在健康推送下必须无卡
//         且 5h/week 配额行回来。
//     (b) 缓存冷启动卡：vial-pop 缓存页 data-zp-cache-evt="cold" 琥珀卡（CHANGELOG
//         「冷启动事件族」/ poc/cache-coldstart-preview.html）。断言弹层打开、cache
//         页签激活、冷启卡 1 张 1 张 cliff 卡同屏；冷启卡 .t = `缓存冷启动 96.2→0%`、
//         .d = `HH:MM · 空闲 21m · 全量重算 48.2K tok · 次轮回暖 98.6%`、.t 计算色
//         琥珀 rgb(245,158,11)；cliff 卡 .t = `缓存归零 99.3→0.4%`、.t 计算色红
//         rgb(239,68,68) → must-differ 琥珀 ≠ 红；卡在弹层内、弹层在视口内。
//
// 用法：
//   node poc/showcase-stage/stress.mjs                    # 全量扫，PASS/FAIL + 汇总
//   node poc/showcase-stage/stress.mjs --only swarm-200   # 单选一态
//   node poc/showcase-stage/stress.mjs --boot /tmp/patched-boot.js   # Break check：
//        路径覆盖载荷源（只读注入，不写仓内 app/payload/）
//
// 夹具全部虚构（fictional 目录/会话/模型）；零外网请求（omni meta 从不设置，vial
// 配额刷新自动短路）；临时 profile 在 finally 里 rmRf，无任何入库产物（出仓即 0
// 运行时字节）。找不到 Chrome 直接 FAIL 退出 1，不静默跳过。
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../../app/cdp.mjs';
import { findChrome, chromeHeadlessArgs, devToolsPortMatch, waitForPageTarget, rmRf } from '../../app/tools/find-chrome.mjs';

const STAGE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(STAGE_DIR, '..', '..');
const DEFAULT_BOOT = join(REPO_ROOT, 'app', 'payload', 'boot.js');
const HOST_HTML = readFileSync(join(STAGE_DIR, 'host.html'), 'utf8');

const VW = 1248;
const VH = 734;
const SID = 'sess_lumen-demo-0001'; // 与 host.html 里 data-session-id 对齐（laneActive 判据）
const LONG_MODEL = 'glm-5.3-flash-codingplan-ultra-long-model-identifier-boundary-ellipsis-probe-v2';
const PREFIXED_MODEL = 'zai-org/provider-nested/glm-5.4-preview-codingplan'; // 去前缀后 = glm-5.4-preview-codingplan

const HELP = `用法: node poc/showcase-stage/stress.mjs [--only long-model|day-light|swarm-200|coldstart|all] [--boot <boot.js 路径>]

  --only <id>   只跑一态（默认 all，四态按序）
  --boot <path> 覆盖载荷源（Break check 用，默认 app/payload/boot.js；不写仓内）`;

const ARGV = process.argv.slice(2);
function argVal(flag) {
  const i = ARGV.indexOf(flag);
  return i >= 0 && ARGV[i + 1] && !ARGV[i + 1].startsWith('--') ? ARGV[i + 1] : null;
}
if (ARGV.includes('--help') || ARGV.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}
const ONLY = argVal('--only') || 'all';
const BOOT_OVERRIDE = argVal('--boot');
const BOOT_PATH = BOOT_OVERRIDE ? resolve(BOOT_OVERRIDE) : DEFAULT_BOOT;
const BOOT_LABEL = BOOT_PATH === DEFAULT_BOOT ? 'app/payload/boot.js' : BOOT_PATH;

/* ------------------------------------------------------------------ */
/* assertion ledger                                                    */
/* ------------------------------------------------------------------ */
let pass = 0;
let fail = 0;
const failures = [];

function ok(cond, label, detail) {
  if (cond) {
    pass++;
    console.log(`  ok   ${label}`);
  } else {
    fail++;
    let d = '';
    if (detail !== undefined) {
      d = typeof detail === 'string' ? detail : JSON.stringify(detail);
      if (d.length > 420) d = d.slice(0, 417) + '...';
      d = ' — ' + d;
    }
    console.log(`  FAIL ${label}${d}`);
    failures.push(label + d);
  }
  return !!cond;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/* CDP plumbing (same idioms as poc/showcase-stage/render.mjs)         */
/* ------------------------------------------------------------------ */
async function evalPage(client, expression) {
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

async function waitFor(fn, timeoutMs = 10_000, stepMs = 50) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) { /* transient while the page settles */ }
    await sleep(stepMs);
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* fictional fixtures (zero real-user data)                            */
/* ------------------------------------------------------------------ */
function quotaBlock(nowMs) {
  return {
    fiveHour: { used: 380, limit: 2000, resetAt: nowMs + 4 * 3600_000 },
    weekly: { used: 2450, limit: 10000, resetAt: nowMs + 3 * 86400_000 },
    mcp: { used: 42, limit: 1000, refreshAt: nowMs + 6 * 3600_000 },
    limitType: 'CREDITS',
  };
}

/* one speed block, self-consistent (headline figures derived from the same
 * segment list the sparkline draws — same discipline as render.mjs) */
function laneSpeed(nowMs, sessionId, tpsBase, segs) {
  const recent = [];
  for (let i = 1; i <= segs; i++) {
    const tps = Math.round((tpsBase + ((i * 37) % 11) - 5) * 10) / 10;
    const genSec = 6 + ((i * 7) % 5);
    recent.push({
      idx: i,
      tps,
      out: Math.round(tps * genSec),
      ttftMs: 900 + ((i * 53) % 240),
      hit: 0.986,
      ts: nowMs - (segs - i + 1) * 60_000,
    });
  }
  const last = recent[recent.length - 1];
  const outSum = recent.reduce((a, s) => a + s.out, 0);
  const genMs = recent.reduce((a, s) => a + (s.out / s.tps) * 1000, 0);
  return {
    sessionId,
    sampleCount: recent.length,
    recent,
    sessionAvgTps: Math.round((outSum / (genMs / 1000)) * 10) / 10,
    lastTps: last.tps,
    lastTtftMs: last.ttftMs,
    peakTps: Math.round(Math.max(...recent.map((s) => s.tps)) * 10) / 10,
    mainOutTokens: outSum,
    mainReqCount: segs,
  };
}

function longModelPayload(nowMs) {
  return {
    quota: quotaBlock(nowMs),
    reset: { fiveHour: 2, weekly: 4 },
    usage: {
      tokensIn: 14_820_000,
      tokensOut: 268_400,
      cacheRead: 13_910_000,
      requests: 184,
      subagentRequests: 36,
      subagentTokensIn: 3_120_000,
      subagentTokensOut: 142_000,
      models: [
        { model: LONG_MODEL, count: 112 },
        { model: PREFIXED_MODEL, count: 72 },
        { model: 'GLM-5.4', count: 40 },
      ],
    },
    speed: null,
    catalog: { truncated: false, sessions: [] },
    ts: nowMs,
  };
}

function dayLightPayload(nowMs) {
  return {
    quota: quotaBlock(nowMs),
    reset: { fiveHour: 2, weekly: 4 },
    usage: {
      tokensIn: 4_120_000,
      tokensOut: 96_400,
      cacheRead: 3_640_000,
      requests: 52,
      subagentRequests: 8,
      subagentTokensIn: 640_000,
      subagentTokensOut: 31_000,
      models: [
        { model: 'GLM-5.4', count: 40 },
        { model: 'GLM-5.3-Flash', count: 12 },
      ],
    },
    speed: null,
    catalog: { truncated: false, sessions: [] },
    ts: nowMs,
  };
}

function swarmAgents() {
  return [
    { sessionId: 'sub-1', agent: 'Explore', title: 'Inspect GLSL Fresnel rim & glass refraction passes', turns: 4, tokens: 680_000, avgTps: 96.2, lastTps: 91.4, peakTps: 112.8, lastTtftMs: 820, running: true, ctx: { tokens: 512_000, capacity: 1_048_576, usedPct: 48.8 } },
    { sessionId: 'sub-2', agent: 'general-purpose', title: 'Sweep i18n table for orphan keys', turns: 3, tokens: 510_000, avgTps: 90.4, lastTps: 86.2, peakTps: 101.4, lastTtftMs: 910, running: true, ctx: { tokens: 402_000, capacity: 1_048_576, usedPct: 38.4 } },
    { sessionId: 'sub-3', agent: 'Explore', title: 'Map payload CSS token fan-out', turns: 3, tokens: 420_000, avgTps: 88.1, lastTps: 84.0, peakTps: 97.6, lastTtftMs: 880, running: true, ctx: { tokens: 327_000, capacity: 1_048_576, usedPct: 31.2 } },
    { sessionId: 'sub-4', agent: 'general-purpose', title: 'Audit cold-start event thresholds', turns: 2, tokens: 360_000, avgTps: 84.6, lastTps: 79.8, peakTps: 92.2, lastTtftMs: 940, running: true, ctx: { tokens: 288_000, capacity: 1_048_576, usedPct: 27.5 } },
    { sessionId: 'sub-5', agent: 'Explore', title: 'Cross-check quota reset pills', turns: 2, tokens: 300_000, avgTps: 81.3, lastTps: 76.4, peakTps: 88.8, lastTtftMs: 990, running: true, ctx: { tokens: 240_000, capacity: 1_048_576, usedPct: 22.9 } },
    { sessionId: 'sub-6', agent: 'general-purpose', title: 'Trace lane drawer overflow', turns: 2, tokens: 260_000, avgTps: 78.8, lastTps: 74.2, peakTps: 84.6, lastTtftMs: 1020, running: true, ctx: { tokens: 203_000, capacity: 1_048_576, usedPct: 19.4 } },
    { sessionId: 'sub-7', agent: 'Explore', title: 'Collect dashboard chip labels', turns: 1, tokens: 210_000, avgTps: 74.2, lastTps: 70.6, peakTps: 79.4, lastTtftMs: 1080, running: false, ctx: { tokens: 176_000, capacity: 1_048_576, usedPct: 16.8 } },
  ];
}

function swarmPayload(nowMs) {
  const agents = swarmAgents();
  const swarm = {
    subagentCount: 240,
    subagentRunning: 217,
    subagentTokens: 9_900_000,
    subagentAvgTps: 92.4,
    subPeakTps: 118.6,
    subCtxMaxPct: 48.8,
    subagentActive: true,
    subagentTypes: [
      { agent: 'Explore', count: 84 },
      { agent: 'general-purpose', count: 156 },
    ],
    subagents: agents,
  };
  const sp2 = laneSpeed(nowMs, 'sess_lumen-demo-0002', 58.4, 9);
  return {
    quota: quotaBlock(nowMs),
    reset: { fiveHour: 2, weekly: 4 },
    usage: {
      tokensIn: 22_000_000,
      tokensOut: 512_000,
      cacheRead: 20_100_000,
      requests: 311,
      subagentRequests: 510,
      subagentTokensIn: 18_400_000,
      subagentTokensOut: 386_000,
      models: [
        { model: 'GLM-5.4', count: 190 },
        { model: 'GLM-5.3-Flash', count: 121 },
      ],
    },
    speed: Object.assign(laneSpeed(nowMs, SID, 71.4, 12), swarm),
    catalog: {
      truncated: false,
      sessions: [
        {
          sessionId: SID,
          title: '蜂群边界压测：240 个子代理并发收尾',
          directory: '/Users/stage/Projects/lumen-atelier',
          updated: nowMs - 12_000,
          requests: 311,
          generating: false,
          subagentCount: 240,
          subagentRunning: 217,
          subagentTokens: 9_900_000,
          subagentActive: true,
          speed: Object.assign(laneSpeed(nowMs, SID, 71.4, 12), swarm),
        },
        {
          sessionId: 'sess_lumen-demo-0002',
          title: '导出预设时的宽色域抖动',
          directory: '/Users/stage/Projects/lumen-atelier',
          updated: nowMs - 25_000,
          requests: 88,
          generating: true,
          subagentCount: 12,
          subagentRunning: 11,
          subagentTokens: 1_234_567,
          subagentActive: false,
          speed: sp2,
        },
        {
          sessionId: 'sess_lumen-demo-0003',
          title: 'README 光学参数对照表',
          directory: '/Users/stage/Projects/lumen-docs',
          updated: nowMs - 6 * 60_000,
          requests: 41,
          generating: false,
          subagentCount: 0,
          subagentRunning: 0,
          subagentTokens: 0,
          subagentActive: false,
          speed: laneSpeed(nowMs, 'sess_lumen-demo-0003', 44.0, 6),
        },
      ],
    },
    ts: nowMs,
  };
}

/* cold-start first push that fails on both legs: quota monitor failed (and no
 * fiveHour/weekly, providerKind not third/apikey) + a DB read error */
function coldStartBadPayload(nowMs) {
  return {
    quota: {
      obs: {
        sources: {
          monitor: { attemptResult: 'failed', errorClass: 'timeout' },
        },
      },
    },
    reset: null,
    usage: null,
    speed: null,
    catalog: { truncated: false, sessions: [] },
    diag: { dbError: { op: 'select', message: 'database is locked' } },
    ts: nowMs,
  };
}

function coldStartGoodPayload(nowMs) {
  return {
    quota: quotaBlock(nowMs),
    reset: { fiveHour: 2, weekly: 4 },
    usage: {
      tokensIn: 1_200_000,
      tokensOut: 48_000,
      cacheRead: 1_000_000,
      requests: 12,
      models: [{ model: 'GLM-5.4', count: 12 }],
    },
    speed: null,
    catalog: { truncated: false, sessions: [] },
    ts: nowMs,
  };
}

function coldCardPayload(nowMs) {
  const sp = laneSpeed(nowMs, SID, 74.2, 10);
  sp.cacheAnomaly = { kind: 'cold', prevHit: 96.2, curHit: 0, gapSec: 1260 };
  sp.cacheEvents = {
    events: [
      { kind: 'cleared', at: nowMs - 46 * 60_000, prevHit: 99.3, curHit: 0.4, nextHit: 98.7, gapSec: 7, model: 'GLM-5.4' },
      { kind: 'cold', at: nowMs - 8 * 60_000, prevHit: 96.2, curHit: 0, idleSec: 1260, recomputeTokens: 48200, warmHit: 98.6, model: 'GLM-5.4' },
    ],
  };
  return {
    quota: quotaBlock(nowMs),
    reset: { fiveHour: 2, weekly: 4 },
    usage: {
      tokensIn: 3_800_000,
      tokensOut: 188_400,
      cacheRead: 3_020_000,
      requests: 64,
      models: [{ model: 'GLM-5.4', count: 64 }],
    },
    speed: sp,
    catalog: { truncated: false, sessions: [] },
    ts: nowMs,
  };
}

function hhmm(at) {
  const d = new Date(at);
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes());
}

/* ------------------------------------------------------------------ */
/* page-side helpers (installed once after boot; prefixed to avoid any */
/* collision with payload globals)                                     */
/* ------------------------------------------------------------------ */
const PAGE_HELPERS = `(function () {
  if (window.__stress) return true;
  function probe(name) {
    var el = document.createElement('div');
    el.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;color:var(' + name + ')';
    document.body.appendChild(el);
    var v = getComputedStyle(el).color;
    el.remove();
    return v;
  }
  function rect(el) {
    var r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height, vw: window.innerWidth, vh: window.innerHeight };
  }
  function inView(r, tol) {
    var t = tol == null ? 0.5 : tol;
    return !!r && r.left >= -t && r.top >= -t && r.right <= r.vw + t && r.bottom <= r.vh + t;
  }
  function spill(root, maxRight, maxBottom) {
    var out = [];
    var all = root.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      var r = el.getBoundingClientRect();
      if (r.width < 0.5 || r.height < 0.5) continue;
      var overR = r.right - maxRight;
      var overB = r.bottom - maxBottom;
      if (overR > 0.5 || overB > 0.5) {
        var tag = el.id ? '#' + el.id : (typeof el.className === 'string' && el.className ? '.' + el.className.split(/\\s+/)[0] : el.tagName.toLowerCase());
        out.push(tag + ' +' + Math.round(overR) + 'x+' + Math.round(overB));
      }
    }
    return out;
  }
  function settle() {
    return new Promise(function (res) {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { setTimeout(function () { res(true); }, 0); });
      });
    });
  }
  function click(sel) {
    var el = document.querySelector(sel);
    if (!el) return false;
    el.click();
    return true;
  }
  function closeOverlays() {
    try { if (window.__zprism && window.__zprism.vial) window.__zprism.vial.close(); } catch (e) {}
    var dc = document.getElementById('zp-tpd-close');
    if (dc && dc.closest && dc.closest('#zprism-tps-dash.open')) dc.click();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse' }));
    return true;
  }
  function snapTheme() {
    var hud = document.getElementById('zprism-hud');
    var gem = hud ? hud.querySelector('.zp-gem') : null;
    var csH = hud ? getComputedStyle(hud) : null;
    return {
      htmlDark: document.documentElement.classList.contains('dark'),
      colorScheme: getComputedStyle(document.documentElement).colorScheme,
      themeAttr: document.documentElement.getAttribute('data-zprism-theme'),
      brand: probe('--color-brand'),
      chart2: probe('--color-usage-chart-2'),
      bg: probe('--color-background'),
      card: probe('--color-card'),
      fg: probe('--color-foreground'),
      hudColor: csH ? csH.color : null,
      hudBg: csH ? csH.backgroundColor : null,
      gemColor: gem ? getComputedStyle(gem).color : null,
      apiTheme: (window.__zprism && window.__zprism.getTheme) ? window.__zprism.getTheme() : null
    };
  }
  window.__stress = { probe: probe, rect: rect, inView: inView, spill: spill, settle: settle, click: click, closeOverlays: closeOverlays, snapTheme: snapTheme };
  return true;
})()`;

/* ------------------------------------------------------------------ */
/* state 1 — 长模型名截断                                              */
/* ------------------------------------------------------------------ */
async function stateLongModel(host, now) {
  const payload = longModelPayload(now);
  const m = await evalPage(host, `(async () => {
    window.__stress.closeOverlays();
    window.__zprism.setData(${JSON.stringify(payload)});
    await window.__stress.settle();
    var hud = document.getElementById('zprism-hud');
    var hr = window.__stress.rect(hud);
    var row = document.querySelector('#zp-body .zp-sub.zp-mrow');
    var spans = row ? Array.prototype.slice.call(row.children) : [];
    return {
      hud: hr,
      hudInView: window.__stress.inView(hr),
      hudSpill: window.__stress.spill(hud, hr.right, hr.vh),
      hudScrollW: hud.scrollWidth,
      hudClientW: hud.clientWidth,
      inlineW: hud.style.getPropertyValue('--zp-hud-w'),
      rowFound: !!row,
      chips: spans.map(function (s) {
        var cs = getComputedStyle(s);
        return { text: s.textContent, ws: cs.whiteSpace, ov: cs.overflowX, to: cs.textOverflow, sw: s.scrollWidth, cw: s.clientWidth };
      }),
      quota5h: document.querySelectorAll('#zp-body .zp-row[data-zp-quota-kind="5h"]').length
    };
  })()`);

  ok(m.hudInView, 'HUD 整块落在视口内', m.hud);
  ok(Math.abs(m.hud.w - 280) <= 0.5, 'HUD 宽钉在 280px（默认 --zp-hud-w）', { w: m.hud.w, inlineW: m.inlineW });
  ok(m.inlineW === '280px', 'HUD 宽来自设置项默认档（--zp-hud-w: 280px），不被内容改写', m.inlineW);
  ok(Math.abs(m.hud.left - 14) <= 0.5 && Math.abs(m.hud.bottom - (VH - 14)) <= 0.5, 'HUD 钉在左下 14px', { left: m.hud.left, bottom: m.hud.bottom });
  ok(m.rowFound && m.chips.length === 3, '模型芯片行存在且渲染 3 枚', { row: m.rowFound, n: m.chips.length });

  const c0 = m.chips[0] || {};
  const c1 = m.chips[1] || {};
  const c2 = m.chips[2] || {};
  ok(c0.text === LONG_MODEL + ' ×112', '70+ 字符长模型名完整抵达 DOM（未被 JS 预截断）', c0.text);
  ok(c1.text === 'glm-5.4-preview-codingplan ×72', '带 provider 前缀的模型名按目录去前缀', c1.text);
  ok(c2.text === 'GLM-5.4 ×40', '短模型芯片作对照存在', c2.text);
  ok(c0.ws === 'nowrap' && c0.ov === 'hidden' && c0.to === 'ellipsis', '长模型芯片计算样式为单行 ellipsis 夹紧', { ws: c0.ws, ov: c0.ov, to: c0.to });
  ok(c0.sw > c0.cw + 1, '长模型芯片真的被夹窄（scrollWidth > clientWidth）', { sw: c0.sw, cw: c0.cw });
  ok(c2.sw <= c2.cw + 0.5, '对照：短模型芯片未溢出（无需夹紧）', { sw: c2.sw, cw: c2.cw });
  ok(m.hudSpill.length === 0, 'HUD 无后代越出面板/视口边界', m.hudSpill);
  ok(m.hudScrollW <= m.hudClientW + 0.5, 'HUD 自身无横向溢出', { sw: m.hudScrollW, cw: m.hudClientW });
  ok(m.quota5h === 1, '面板同屏带出 5 小时配额行（上下文完整）', m.quota5h);
}

/* ------------------------------------------------------------------ */
/* state 2 — 浅色作用域 DAY 配色                                       */
/* ------------------------------------------------------------------ */
async function stateDayLight(host, now) {
  const payload = dayLightPayload(now);
  await evalPage(host, `(async () => {
    window.__stress.closeOverlays();
    window.__zprism.setData(${JSON.stringify(payload)});
    window.__stage.setScheme(true);
    await window.__stress.settle();
    return true;
  })()`);
  const dark = await evalPage(host, 'window.__stress.snapTheme()');

  await host.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await evalPage(host, `(async () => {
    window.__stage.setScheme(false);
    await window.__stress.settle();
    return true;
  })()`);
  let light = null;
  const tl = Date.now();
  while (Date.now() - tl < 2500) {
    light = await evalPage(host, 'window.__stress.snapTheme()');
    if (light && light.chart2 !== dark.chart2) break;
    await sleep(60);
  }
  if (!light) light = await evalPage(host, 'window.__stress.snapTheme()');

  await host.send('Emulation.setEmulatedMedia', { media: '', features: [] });
  await evalPage(host, `(async () => {
    window.__stage.setScheme(true);
    await window.__stress.settle();
    return true;
  })()`);
  let back = null;
  const tb = Date.now();
  while (Date.now() - tb < 2500) {
    back = await evalPage(host, 'window.__stress.snapTheme()');
    if (back && back.chart2 === dark.chart2 && back.brand === dark.brand) break;
    await sleep(60);
  }
  if (!back) back = await evalPage(host, 'window.__stress.snapTheme()');

  ok(dark.htmlDark === true && dark.colorScheme === 'dark', '深色基线：html.dark 在位且 color-scheme: dark', { htmlDark: dark.htmlDark, cs: dark.colorScheme });
  ok(light.htmlDark === false && light.colorScheme === 'light', '浅色落地：html.dark 已摘、color-scheme 翻 light', { htmlDark: light.htmlDark, cs: light.colorScheme });
  ok(dark.apiTheme === 'prism' && light.apiTheme === 'prism', 'getTheme() 两态均为 prism（预设名，不是判别位）', { dark: dark.apiTheme, light: light.apiTheme });
  ok(dark.themeAttr === 'prism' && light.themeAttr === 'prism', 'data-zprism-theme 两态同为 prism（已知假阴性，只记录）', { dark: dark.themeAttr, light: light.themeAttr });

  // must-differ: the whole point of the light scope is that tokens really flip
  ok(dark.brand === 'rgb(45, 212, 191)' && light.brand === 'rgb(13, 148, 136)' && dark.brand !== light.brand,
    'must-differ：--color-brand 深 #2dd4bf → 浅 #0d9488（载荷 light map 生效）', { dark: dark.brand, light: light.brand });
  ok(dark.chart2 === 'rgb(94, 234, 212)' && light.chart2 === 'rgb(45, 212, 191)',
    '载荷 light map 覆盖宿主浅色库存：--color-usage-chart-2 深 #5eead4 / 浅 #2dd4bf', { dark: dark.chart2, light: light.chart2 });
  ok(light.chart2 !== 'rgb(20, 184, 166)' && dark.chart2 !== 'rgb(96, 165, 250)',
    '两态均非宿主库存值（浅 #14b8a6 / 深 #60a5fa 都被载荷盖掉）', { dark: dark.chart2, light: light.chart2 });
  ok(dark.bg === 'rgb(13, 15, 18)' && light.bg === 'rgb(248, 250, 252)', '宿主底色翻转：--color-background #0d0f12 → #f8fafc', { dark: dark.bg, light: light.bg });
  ok(dark.fg === 'rgb(230, 235, 242)' && light.fg === 'rgb(24, 32, 44)', '宿主前景翻转：--color-foreground #e6ebf2 → #18202c', { dark: dark.fg, light: light.fg });
  ok(dark.hudColor === dark.fg && light.hudColor === light.fg && dark.hudColor !== light.hudColor,
    'HUD 实渲染文字色跟随作用域 foreground', { dark: dark.hudColor, light: light.hudColor });
  ok(dark.gemColor === dark.brand && light.gemColor === light.brand && dark.gemColor !== light.gemColor,
    'HUD .zp-gem 实渲染色跟随作用域 brand', { dark: dark.gemColor, light: light.gemColor });
  ok(dark.hudBg !== light.hudBg && !!light.hudBg, 'HUD 实渲染底色两态不同', { dark: dark.hudBg, light: light.hudBg });
  ok(back.htmlDark === true && back.brand === dark.brand && back.chart2 === dark.chart2,
    '切回深色后双向跟随（brand / chart-2 复原）', { brand: back.brand, chart2: back.chart2 });
}

/* ------------------------------------------------------------------ */
/* state 3 — 200+ 并发子代理 swarm                                     */
/* ------------------------------------------------------------------ */
async function stateSwarm200(host, now) {
  const payload = swarmPayload(now);
  const base = await evalPage(host, `(async () => {
    window.__stress.closeOverlays();
    window.__zprism.setData(${JSON.stringify(payload)});
    await window.__stress.settle();
    var hud = document.getElementById('zprism-hud');
    var hr = window.__stress.rect(hud);
    var lanes = Array.prototype.slice.call(document.querySelectorAll('#zp-lanes .zp-lane'));
    var curLane = document.querySelector('#zp-lanes .zp-lane[data-zp-lane="${SID}"]');
    var pill = curLane ? curLane.querySelector('.zp-lane-swarm') : null;
    var second = document.querySelector('#zp-lanes .zp-lane[data-zp-lane="sess_lumen-demo-0002"]');
    var secondPill = second ? second.querySelector('.zp-lane-swarm') : null;
    var drawers = Array.prototype.slice.call(document.querySelectorAll('#zp-lanes > .zp-lane-drawer'));
    return {
      hud: hr,
      hudInView: window.__stress.inView(hr),
      hudSpill: window.__stress.spill(hud, hr.right, hr.vh),
      hudScrollW: hud.scrollWidth,
      hudClientW: hud.clientWidth,
      laneCount: lanes.length,
      laneIds: lanes.map(function (l) { return l.getAttribute('data-zp-lane'); }),
      curIsActive: !!(curLane && curLane.classList.contains('cur')),
      idleLaneShown: !!document.querySelector('#zp-lanes .zp-lane[data-zp-lane="sess_lumen-demo-0003"]'),
      pillText: pill ? pill.textContent : null,
      pillTitle: pill ? pill.getAttribute('title') : null,
      pillRun: !!(pill && pill.classList.contains('run')),
      pillSwarmAttr: pill ? pill.getAttribute('data-zp-swarm') : null,
      secondPillText: secondPill ? secondPill.textContent : null,
      drawerTotal: drawers.length,
      drawerOnBefore: document.querySelectorAll('#zp-lanes > .zp-lane-drawer.on').length,
      otherDrawerMore: drawers[1] && drawers[1].querySelector('.zp-lane-draw-more') ? drawers[1].querySelector('.zp-lane-draw-more').textContent : null,
      otherDrawerRows: drawers[1] ? drawers[1].querySelectorAll('.zp-lane-swrow').length : -1,
      clicked: window.__stress.click('#zp-lanes .zp-lane[data-zp-lane="${SID}"] .zp-lane-swarm')
    };
  })()`);

  ok(base.hudInView && base.hudSpill.length === 0, '200+ 态：HUD 整块在视口内且无后代越界', { inView: base.hudInView, spill: base.hudSpill });
  ok(Math.abs(base.hud.w - 280) <= 0.5 && base.hudScrollW <= base.hudClientW + 0.5, '200+ 态：HUD 宽仍 280px 且无横向溢出', { w: base.hud.w, sw: base.hudScrollW, cw: base.hudClientW });
  ok(base.laneCount === 2 && base.curIsActive, '泳道只显示 2 条「在跑」会话，当前会话带 .cur', { ids: base.laneIds, cur: base.curIsActive });
  ok(base.idleLaneShown === false, '空闲会话（0 子代理/未生成）不进泳道', base.idleLaneShown);
  ok(base.pillSwarmAttr === '1' && base.pillText === '217/240 蜂群›', '蜂群胶囊文本 217/240 蜂群›', base.pillText);
  ok(base.pillTitle === '子代理蜂群：217/240 · 9.9M tok', '蜂群胶囊 title 带运行数/总数/累计 tok', base.pillTitle);
  ok(base.pillRun === true, '蜂群胶囊带 run 态（主会话停下、群还在跑也算亮）', base.pillRun);
  ok(base.secondPillText === '11/12 蜂群›', '第二条泳道蜂群胶囊独立计数 11/12 蜂群›', base.secondPillText);
  ok(base.drawerTotal === 2 && base.drawerOnBefore === 0, '每条泳道各挂一只抽屉，点开前全部收起', { total: base.drawerTotal, on: base.drawerOnBefore });
  ok(base.otherDrawerRows === 0 && base.otherDrawerMore === '1.2M tok', '非当前会话抽屉只给累计 tok（不给别家子代理明细）', { rows: base.otherDrawerRows, more: base.otherDrawerMore });
  ok(base.clicked === true, '真实 .click() 命中蜂群胶囊', base.clicked);

  const dr = await evalPage(host, `(async () => {
    await window.__stress.settle();
    var hud = document.getElementById('zprism-hud');
    var hr = window.__stress.rect(hud);
    var d = document.querySelector('#zp-lanes > .zp-lane-drawer.on');
    function texts(sel) {
      return d ? Array.prototype.map.call(d.querySelectorAll(sel), function (n) { return n.textContent; }) : [];
    }
    return {
      drawerOn: document.querySelectorAll('#zp-lanes > .zp-lane-drawer.on').length,
      rows: d ? d.querySelectorAll('.zp-lane-swrow').length : 0,
      runRows: d ? d.querySelectorAll('.zp-lane-swrow.run').length : 0,
      names: texts('.zp-lane-swname'),
      toks: texts('.zp-lane-swtok'),
      ctxs: texts('.zp-lane-swctx'),
      tps: texts('.zp-lane-swtps'),
      more: d && d.querySelector('.zp-lane-draw-more') ? d.querySelector('.zp-lane-draw-more').textContent : null,
      pillOpen: (function () {
        var p = document.querySelector('#zp-lanes .zp-lane[data-zp-lane="${SID}"] .zp-lane-swarm');
        return !!(p && p.classList.contains('open'));
      })(),
      hud: hr,
      hudInView: window.__stress.inView(hr),
      hudSpill: window.__stress.spill(hud, hr.right, hr.vh),
      hudScrollW: hud.scrollWidth,
      hudClientW: hud.clientWidth
    };
  })()`);

  ok(dr.drawerOn === 1 && dr.pillOpen === true, '点胶囊 → 对应抽屉 .on 展开、胶囊带 open', { on: dr.drawerOn, open: dr.pillOpen });
  ok(dr.rows === 5 && dr.runRows === 5, '内联抽屉恰 5 行（LANE_DRAWER_MAX），前 5 条都在跑', { rows: dr.rows, run: dr.runRows });
  ok(dr.names[0] === 'Explore' && dr.toks[0] === '680.0K' && dr.ctxs[0] === 'ctx 49%' && dr.tps[0] === '96.2 t/s',
    '抽屉首行：Explore / 680.0K / ctx 49% / 96.2 t/s', { name: dr.names[0], tok: dr.toks[0], ctx: dr.ctxs[0], tps: dr.tps[0] });
  ok(dr.more === '+2 · 08d', '7 条子代理只渲染 5 行 + `+2 · 08d` 折叠行', dr.more);
  ok(dr.hudInView && dr.hudSpill.length === 0 && dr.hudScrollW <= dr.hudClientW + 0.5,
    '抽屉展开后 HUD 仍在视口内、无越界、无横向溢出', { inView: dr.hudInView, spill: dr.hudSpill, sw: dr.hudScrollW, cw: dr.hudClientW });

  const toggled = await evalPage(host, `(async () => {
    window.__stress.click('#zp-lanes .zp-lane[data-zp-lane="${SID}"] .zp-lane-swarm');
    await window.__stress.settle();
    return document.querySelectorAll('#zp-lanes > .zp-lane-drawer.on').length;
  })()`);
  ok(toggled === 0, '再点胶囊 → 抽屉收起（toggle）', toggled);

  const clickedOpen = await evalPage(host, `(async () => {
    var btn = document.getElementById('zp-lanes-open');
    if (!btn) return { found: false };
    btn.click();
    await window.__stress.settle();
    return { found: true };
  })()`);
  ok(clickedOpen.found === true, '泳道头 #zp-lanes-open 存在并被点中', clickedOpen);

  const dash = await waitFor(async () => {
    const d = await evalPage(host, `(function () {
      var root = document.querySelector('#zprism-tps-dash.open');
      if (!root) return null;
      var dr = window.__stress.rect(root);
      var pool = Array.prototype.slice.call(root.querySelectorAll('.zp-tpd-pool-item'));
      var sel = root.querySelector('.zp-tpd-pool-item.sel');
      var sw = sel ? sel.querySelector('.zp-tpd-pool-swarm') : null;
      var card = root.querySelector('.zp-tpd-card.zp-tpd-swarm');
      return {
        open: true,
        rect: dr,
        inView: window.__stress.inView(dr),
        centerOff: Math.abs((dr.left + dr.right) / 2 - dr.vw / 2),
        poolCount: pool.length,
        poolIds: pool.map(function (p) { return p.getAttribute('data-zp-tpd-pool'); }),
        selId: sel ? sel.getAttribute('data-zp-tpd-pool') : null,
        poolSwarm: sw ? sw.textContent : null,
        poolSwarmRun: !!(sw && sw.classList.contains('run')),
        selMeta: sel && sel.querySelector('.zp-tpd-pool-r3') ? sel.querySelector('.zp-tpd-pool-r3').textContent : null,
        cardHead: card && card.querySelector('.zp-tpd-card-k span') ? card.querySelector('.zp-tpd-card-k span').textContent : null,
        cardRows: card ? card.querySelectorAll('.zp-lane-swrow').length : -1,
        cardMore: card && card.querySelector('.zp-lane-draw-more') ? card.querySelector('.zp-lane-draw-more').textContent : null,
        scrollW: root.scrollWidth,
        clientW: root.clientWidth
      };
    })()`);
    return d;
  }, 3000, 60) || { open: false };

  ok(dash.open === true, '点仪表盘入口 → #zprism-tps-dash.open 打开', dash.open);
  if (dash.open) {
    ok(dash.inView && dash.centerOff <= 1 && Math.abs(dash.rect.w - 640) <= 0.5,
      '仪表盘居中 640px 且整块在视口内', { rect: dash.rect, centerOff: dash.centerOff });
    ok(dash.poolCount === 3 && dash.selId === SID, '池子 3 行，默认选中当前蜂群会话', { pool: dash.poolIds, sel: dash.selId });
    ok(dash.poolSwarm === '⚡217/240' && dash.poolSwarmRun === true, '池子选中行带 ⚡217/240（run 态）', { text: dash.poolSwarm, run: dash.poolSwarmRun });
    ok(typeof dash.selMeta === 'string' && dash.selMeta.indexOf('12 段') >= 0 && dash.selMeta.indexOf('⚡217/240') >= 0,
      '池子选中行 meta = 12 段 · ⚡217/240', dash.selMeta);
    ok(dash.cardHead === '子代理蜂群 · 240（217 运行中）', '详情蜂群卡头「子代理蜂群 · 240（217 运行中）」', dash.cardHead);
    ok(dash.cardRows === 5 && dash.cardMore === '+2 · 08d', '详情蜂群卡 5 行 + `+2 · 08d`', { rows: dash.cardRows, more: dash.cardMore });
    ok(dash.scrollW <= dash.clientW + 0.5, '仪表盘无横向溢出', { sw: dash.scrollW, cw: dash.clientW });
  }

  const closed = await evalPage(host, `(async () => {
    var c = document.getElementById('zp-tpd-close');
    if (!c) return 'no-close-btn';
    c.click();
    await window.__stress.settle();
    return document.querySelector('#zprism-tps-dash.open') ? 'still-open' : 'closed';
  })()`);
  ok(closed === 'closed', '点 ✕ 关闭仪表盘', closed);
}

/* ------------------------------------------------------------------ */
/* state 4 — 冷启动异常卡                                              */
/* ------------------------------------------------------------------ */
async function stateColdstart(host, now) {
  /* (a) cold-start first push fails: HUD warn card */
  const bad = coldStartBadPayload(now);
  const w = await evalPage(host, `(async () => {
    window.__stress.closeOverlays();
    window.__zprism.setData(${JSON.stringify(bad)});
    await window.__stress.settle();
    var hud = document.getElementById('zprism-hud');
    var hr = window.__stress.rect(hud);
    var el = document.getElementById('zp-hud-warn');
    var cs = el ? getComputedStyle(el) : null;
    return {
      warnCount: document.querySelectorAll('#zp-body .zp-warn').length,
      text: el ? el.textContent : null,
      title: el ? el.getAttribute('title') : null,
      ws: cs ? cs.whiteSpace : null,
      ov: cs ? cs.overflowX : null,
      to: cs ? cs.textOverflow : null,
      rect: el ? window.__stress.rect(el) : null,
      rows: document.querySelectorAll('#zp-body .zp-row').length,
      wait: document.querySelectorAll('#zp-body .zp-wait').length,
      age: !!document.getElementById('zp-age'),
      hud: hr,
      hudInView: window.__stress.inView(hr),
      hudSpill: window.__stress.spill(hud, hr.right, hr.vh),
      hudScrollW: hud.scrollWidth,
      hudClientW: hud.clientWidth
    };
  })()`);

  ok(w.warnCount === 1, '异常卡 #zp-hud-warn 恰 1 张', w.warnCount);
  ok(w.text === '数据库读取失败 · 配额拉取失败', '卡文本 = 数据库读取失败 · 配额拉取失败', w.text);
  ok(w.title === 'select: database is locked · quota: timeout', '卡 title 汇总两路错误', w.title);
  ok(w.ws === 'nowrap' && w.ov === 'hidden' && w.to === 'ellipsis', '异常卡单行 ellipsis 夹紧', { ws: w.ws, ov: w.ov, to: w.to });
  ok(!!w.rect && w.rect.left >= w.hud.left - 0.5 && w.rect.right <= w.hud.right + 0.5, '异常卡在 HUD 面板内', { card: w.rect, hud: w.hud });
  ok(w.rows === 0 && w.wait === 0 && w.age === true, '全失败首推：无配额行、无等待占位、仍挂同步时间脚注', { rows: w.rows, wait: w.wait, age: w.age });
  ok(w.hudInView && w.hudSpill.length === 0 && w.hudScrollW <= w.hudClientW + 0.5,
    '异常态 HUD 在视口内、无越界、无横向溢出', { inView: w.hudInView, spill: w.hudSpill, sw: w.hudScrollW, cw: w.hudClientW });

  /* control: a healthy push must NOT show the card, quota rows come back */
  const good = coldStartGoodPayload(now);
  const g = await evalPage(host, `(async () => {
    window.__zprism.setData(${JSON.stringify(good)});
    await window.__stress.settle();
    var hud = document.getElementById('zprism-hud');
    var hr = window.__stress.rect(hud);
    return {
      warn: document.querySelectorAll('#zp-hud-warn').length,
      row5h: document.querySelectorAll('#zp-body .zp-row[data-zp-quota-kind="5h"]').length,
      rowWeek: document.querySelectorAll('#zp-body .zp-row[data-zp-quota-kind="week"]').length,
      wait: document.querySelectorAll('#zp-body .zp-wait').length,
      hudInView: window.__stress.inView(hr),
      hudSpill: window.__stress.spill(hud, hr.right, hr.vh)
    };
  })()`);
  ok(g.warn === 0, '对照：健康推送下同一断言无异常卡', g.warn);
  ok(g.row5h === 1 && g.rowWeek === 1 && g.wait === 0, '对照：配额行回来（5h/week），无等待占位', { row5h: g.row5h, rowWeek: g.rowWeek, wait: g.wait });
  ok(g.hudInView && g.hudSpill.length === 0, '对照：健康态 HUD 在视口内无越界', { inView: g.hudInView, spill: g.hudSpill });

  /* (b) cache cold-start card in the vial-pop cache tab */
  const cacheP = coldCardPayload(now);
  const open = await evalPage(host, `(async () => {
    window.__zprism.setData(${JSON.stringify(cacheP)});
    await window.__stress.settle();
    var opened = window.__zprism.vial.open();
    await window.__stress.settle();
    var tab = window.__stress.click('#zprism-vial-pop .zp-vc-tab[data-vtab="cache"]');
    await window.__stress.settle();
    return { opened: opened, tab: tab };
  })()`);
  ok(open.opened === true, 'vial.open() 打开弹层', open.opened);
  ok(open.tab === true, '命中缓存页签 .zp-vc-tab[data-vtab="cache"]', open.tab);

  const factsExpr = `(function () {
    var pop = document.getElementById('zprism-vial-pop');
    var box = pop ? pop.querySelector('.zp-vc-cachetab') : null;
    var pr = pop ? window.__stress.rect(pop) : null;
    function card(el) {
      if (!el) return null;
      var t = el.querySelector('.t');
      var d = el.querySelector('.d');
      var gg = el.querySelector('.g');
      return {
        cls: String(el.className),
        t: t ? t.textContent : null,
        d: d ? d.textContent : null,
        g: gg ? gg.textContent : null,
        tColor: t ? getComputedStyle(t).color : null,
        rect: window.__stress.rect(el)
      };
    }
    var tabEl = pop ? pop.querySelector('.zp-vc-tab[data-vtab="cache"]') : null;
    return {
      popDisplay: pop ? getComputedStyle(pop).display : null,
      popRect: pr,
      popInView: pr ? window.__stress.inView(pr) : false,
      boxFound: !!box,
      boxDisplay: box ? getComputedStyle(box).display : null,
      tabOn: !!(tabEl && tabEl.classList.contains('on')),
      coldCount: box ? box.querySelectorAll('[data-zp-cache-evt="cold"]').length : 0,
      cliffCount: box ? box.querySelectorAll('[data-zp-cache-evt="cliff"]').length : 0,
      cold: card(box ? box.querySelector('[data-zp-cache-evt="cold"]') : null),
      cliff: card(box ? box.querySelector('[data-zp-cache-evt="cliff"]') : null)
    };
  })()`;
  let c = null;
  const tc = Date.now();
  while (Date.now() - tc < 2500) {
    c = await evalPage(host, factsExpr);
    if (c && c.coldCount > 0) break;
    await sleep(60);
  }
  if (!c) c = await evalPage(host, factsExpr);

  ok(c.popDisplay === 'block' && c.boxFound && c.boxDisplay === 'block' && c.tabOn === true,
    '缓存页签激活且 .zp-vc-cachetab 可见', { pop: c.popDisplay, box: c.boxDisplay, tabOn: c.tabOn });
  ok(c.popInView && !!c.popRect && Math.abs(c.popRect.w - 476) <= 0.5, '弹层 476px 且整块在视口内', c.popRect);
  ok(c.coldCount === 1 && c.cliffCount === 1, '冷启卡与 cliff 卡同屏各 1 张', { cold: c.coldCount, cliff: c.cliffCount });

  const cold = c.cold || {};
  const cliff = c.cliff || {};
  ok(cold.cls.split(/\s+/).includes('zp-vc-cevt') && cold.cls.split(/\s+/).includes('warn'), '冷启卡类名 = zp-vc-cevt warn（琥珀族）', cold.cls);
  ok(cold.t === '缓存冷启动 96.2→0%', '冷启卡标题 = 缓存冷启动 96.2→0%', cold.t);
  const wantD = hhmm(now - 8 * 60_000) + ' · 空闲 21m · 全量重算 48.2K tok · 次轮回暖 98.6%';
  ok(cold.d === wantD, '冷启卡详情 = HH:MM · 空闲 21m · 全量重算 48.2K tok · 次轮回暖 98.6%', { got: cold.d, want: wantD });
  ok(cold.g === '', '冷启卡右列（gap 提示）留空', cold.g);
  ok(cold.tColor === 'rgb(245, 158, 11)', '冷启卡 .t 计算色 = 琥珀 var(--color-warning) rgb(245,158,11)', cold.tColor);
  ok(!!cold.rect && !!c.popRect && cold.rect.left >= c.popRect.left - 0.5 && cold.rect.right <= c.popRect.right + 0.5,
    '冷启卡在弹层水平边界内', { card: cold.rect, pop: c.popRect });

  ok(cliff.cls.split(/\s+/).includes('zp-vc-cevt') && !cliff.cls.split(/\s+/).includes('warn'), 'cliff 卡类名无 warn（红族）', cliff.cls);
  ok(cliff.t === '缓存归零 99.3→0.4%', 'cliff 卡标题 = 缓存归零 99.3→0.4%', cliff.t);
  ok(cliff.tColor === 'rgb(239, 68, 68)', 'cliff 卡 .t 计算色 = 红 var(--color-destructive) rgb(239,68,68)', cliff.tColor);
  ok(!!cold.tColor && !!cliff.tColor && cold.tColor !== cliff.tColor, 'must-differ：冷启卡（琥珀）≠ cliff 卡（红）', { cold: cold.tColor, cliff: cliff.tColor });

  const closed = await evalPage(host, `(async () => {
    window.__zprism.vial.close();
    await window.__stress.settle();
    var pop = document.getElementById('zprism-vial-pop');
    return pop ? getComputedStyle(pop).display : null;
  })()`);
  ok(closed === 'none', 'vial.close() 收起弹层', closed);
}

/* ------------------------------------------------------------------ */
/* states table + main                                                 */
/* ------------------------------------------------------------------ */
const STATES = [
  { id: 'long-model', label: '长模型名截断', run: stateLongModel },
  { id: 'day-light', label: '浅色作用域 DAY 配色', run: stateDayLight },
  { id: 'swarm-200', label: '200+ 并发子代理 swarm', run: stateSwarm200 },
  { id: 'coldstart', label: '冷启动异常卡', run: stateColdstart },
];
const wanted = ONLY === 'all' ? STATES : STATES.filter((s) => s.id === ONLY);
if (!wanted.length) {
  console.error(`未知 --only 值: ${ONLY}\n${HELP}`);
  process.exit(1);
}

const t0 = Date.now();
console.log(`边界视觉压测（${wanted.length} state${wanted.length > 1 ? 's' : ''} · 视口 ${VW}×${VH} · 载荷 ${BOOT_LABEL}）`);

const chromePath = findChrome();
if (!chromePath) {
  console.error('FAIL setup: 未找到 Chrome/Chromium（CHROME_BIN / PUPPETEER_EXECUTABLE_PATH / 标准安装路径）。本夹具不静默跳过。');
  process.exit(1);
}
let bootSrc;
try {
  bootSrc = readFileSync(BOOT_PATH, 'utf8');
} catch (e) {
  console.error(`FAIL setup: 读不到载荷源 ${BOOT_PATH}: ${e.message}`);
  process.exit(1);
}

const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://127.0.0.1').pathname;
  if (p === '/' || p === '/host.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(HOST_HTML);
    return;
  }
  if (p === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end('{"ok":true}');
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

let exitCode = 0;
try {
  await new Promise((res, rej) => {
    server.once('error', rej);
    server.listen(0, '127.0.0.1', res);
  });
  const port = server.address().port;
  const workDir = mkdtempSync(join(tmpdir(), 'zprism-stress-'));
  const profile = join(workDir, 'profile');
  const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [`http://127.0.0.1:${port}/host.html`]), {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  chrome.stderr.on('data', (c) => { stderr += c; });
  let host = null;
  try {
    let cdpPort = 0;
    const gotPort = await waitFor(() => {
      const m = devToolsPortMatch(profile, stderr);
      if (m) {
        cdpPort = Number(m[1]);
        return true;
      }
      return false;
    }, 25_000, 100);
    if (!gotPort) throw new Error('Chrome DevTools 端口 25s 未就绪: ' + stderr.slice(-300));
    const target = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${port}`, ms: 25_000 });
    if (!target) throw new Error('25s 内没等到 host.html 的 page target');
    host = new CdpClient(target.webSocketDebuggerUrl, { timeoutMs: 20_000 });
    await host.connect();
    await host.send('Page.enable');
    await host.send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: 1, mobile: false });
    const ready = await waitFor(async () => {
      const r = await host.evalJson('document.readyState');
      return r && r.value === 'complete';
    }, 15_000, 60);
    if (!ready) throw new Error('host.html readyState 15s 未到 complete');

    const bootRes = await host.evalJson(bootSrc);
    if (bootRes && bootRes.error) throw new Error('boot.js 注入报错: ' + bootRes.error);
    const mounted = await waitFor(async () => {
      const r = await host.evalJson(`Boolean(window.__zprism && document.getElementById('zprism-hud') && document.getElementById('zp-body'))`);
      return r && r.value === true;
    }, 10_000, 60);
    if (!mounted) throw new Error('boot.js 注入后 10s 内未挂载 #zprism-hud / #zp-body');

    await host.send('Page.bringToFront');
    await evalPage(host, `(async () => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse' }));
      window.__stage.setScheme(true);
      if (window.__stage.setSettingsPage) window.__stage.setSettingsPage(false);
      if (window.__stage.setModelPanel) window.__stage.setModelPanel(false);
      window.__zprism.setLang('zh');
      window.__zprism.setScopeTheme('dark', 'prism');
      window.__zprism.setScopeTheme('light', 'prism');
      window.__zprism.setData({ quota: {}, reset: null, usage: null, speed: null, catalog: { sessions: [] }, ts: Date.now() });
      await new Promise(function (res) { requestAnimationFrame(function () { setTimeout(res, 0); }); });
      return true;
    })()`);
    await evalPage(host, PAGE_HELPERS);

    const now = Date.now();
    for (let i = 0; i < wanted.length; i++) {
      const st = wanted[i];
      const p0 = pass;
      const f0 = fail;
      const st0 = Date.now();
      console.log(`\n[${i + 1}/${wanted.length}] ${st.id} — ${st.label}`);
      try {
        await st.run(host, now);
      } catch (e) {
        ok(false, `${st.id} 执行中断`, String((e && e.stack) || e));
      }
      console.log(`  → ${pass - p0} passed, ${fail - f0} failed (${((Date.now() - st0) / 1000).toFixed(1)}s)`);
    }
  } catch (e) {
    fail++;
    const msg = String((e && e.stack) || e);
    console.error('\nFAIL setup: ' + msg);
    failures.push('setup: ' + msg);
  } finally {
    try { if (host) host.close(); } catch (e) {}
    try { chrome.kill('SIGKILL'); } catch (e) {}
    try { server.close(); } catch (e) {}
    await rmRf(workDir);
  }
} catch (e) {
  fail++;
  const msg = String((e && e.stack) || e);
  console.error('\nFAIL setup: ' + msg);
  failures.push('setup: ' + msg);
  try { server.close(); } catch (e) {}
}

const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`\n${fail === 0 ? 'BOUNDARY STRESS PASS' : 'BOUNDARY STRESS FAIL'} — ${pass} passed, ${fail} failed · ${wanted.length} state${wanted.length > 1 ? 's' : ''} · ${elapsed}s`);
if (fail > 0) {
  exitCode = 1;
  console.log('failures:');
  for (const f of failures) console.log('  - ' + f);
}
process.exit(exitCode);
