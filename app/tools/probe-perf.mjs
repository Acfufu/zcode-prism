#!/usr/bin/env node
// probe-perf.mjs — strictly read-only, on-demand CDP performance & 4.1.2 contract probe.
// Clean-room telemetry inspired by ck-ys/zcode-lagfix observability definitions:
//   1. CDP Performance.getMetrics deltas (LayoutCount, LayoutDuration, RecalcStyleCount,
//      RecalcStyleDuration, ScriptDuration, TaskDuration).
//   2. Temporary in-page window (--sec N, default 5s): rAF frame distribution (p50/p95/max,
//      >33/>50/>100ms), longtask count/max, long-animation-frame (LoAF) breakdown with
//      style/layout ms and script sourceURL attribution (distinguishing zcode-prism-boot.js).
//   3. Passive timeline scroll-jump classification (>=120px without input in 200ms).
//   4. Read-only ZCode 4.1.2 host DOM contract & __zprism diagnostics snapshot.
// Zero host method wrapping; zero DOM mutations; all observers/rAF/listeners cleaned up on exit.
//
// Usage:
//   node app/tools/probe-perf.mjs [--sec 5] [--port <cdpPort>] [--out <file.json>]
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const portArg = arg('--port', null);
const sessionDir = arg('--session-dir', join(homedir(), 'Library', 'Application Support', 'ZCode', 'session'));
const outPath = arg('--out', null);
const secRaw = Number(arg('--sec', '5'));
const sampleSec = Number.isFinite(secRaw) ? Math.max(1, Math.min(60, secRaw)) : 5;

function findPort() {
  if (portArg) return Number(portArg);
  const raw = readFileSync(join(sessionDir, 'DevToolsActivePort'), 'utf8');
  const port = Number(raw.split(/\r?\n/)[0]?.trim());
  if (!port) throw new Error(`no port in ${sessionDir}/DevToolsActivePort`);
  return port;
}

function metricMap(res) {
  const map = {};
  for (const m of res?.result?.metrics || []) map[m.name] = m.value;
  return map;
}

function diffMetrics(a, b) {
  const keys = ['LayoutCount', 'LayoutDuration', 'RecalcStyleCount', 'RecalcStyleDuration', 'ScriptDuration', 'TaskDuration'];
  const out = {};
  for (const k of keys) {
    if (typeof a[k] === 'number' && typeof b[k] === 'number') {
      const d = b[k] - a[k];
      out[k] = k.endsWith('Duration') ? Math.round(d * 10000) / 10 : Math.round(d); // ms for Duration, count otherwise
    }
  }
  if (typeof b.JSHeapUsedSize === 'number') out.JSHeapUsedMB = Math.round((b.JSHeapUsedSize / (1024 * 1024)) * 10) / 10;
  return out;
}

const START_EXPR = `(() => {
  try {
    if (window.__zpPerfProbe && typeof window.__zpPerfProbe.stop === 'function') {
      window.__zpPerfProbe.stop();
    }
  } catch (e) {}
  var st = {
    startedAt: performance.now(),
    frames: [],
    rafId: 0,
    lastRaf: 0,
    longtasks: { count: 0, totalMs: 0, maxMs: 0 },
    ltObs: null,
    laf: { supported: false, count: 0, totalMs: 0, maxMs: 0, styleAndLayoutMs: 0, buckets: Object.create(null), top: [] },
    lafObs: null,
    jumps: { count: 0, maxPx: 0, follow: 0, bottom: 0, other: 0 },
    lastInputAt: 0,
    scrollLast: new WeakMap(),
    onInput: null,
    onKey: null,
    onScroll: null,
    stopped: false
  };
  var tick = function (t) {
    if (st.stopped) return;
    if (st.lastRaf > 0) {
      var dt = t - st.lastRaf;
      if (dt >= 0 && dt < 60000) st.frames.push(dt);
    }
    st.lastRaf = t;
    st.rafId = requestAnimationFrame(tick);
  };
  st.rafId = requestAnimationFrame(tick);

  if (typeof PerformanceObserver === 'function') {
    try {
      st.ltObs = new PerformanceObserver(function (list) {
        var entries = list.getEntries();
        for (var i = 0; i < entries.length; i++) {
          var d = Number(entries[i].duration) || 0;
          st.longtasks.count++;
          st.longtasks.totalMs += d;
          if (d > st.longtasks.maxMs) st.longtasks.maxMs = d;
        }
      });
      st.ltObs.observe({ entryTypes: ['longtask'] });
    } catch (e) { st.ltObs = null; }

    var supported = PerformanceObserver.supportedEntryTypes || [];
    if (supported.indexOf('long-animation-frame') >= 0) {
      st.laf.supported = true;
      try {
        st.lafObs = new PerformanceObserver(function (list) {
          var entries = list.getEntries();
          for (var i = 0; i < entries.length; i++) {
            var e = entries[i];
            var dur = Number(e.duration) || 0;
            if (dur < 50) continue;
            st.laf.count++;
            st.laf.totalMs += dur;
            if (dur > st.laf.maxMs) st.laf.maxMs = dur;
            var styleStart = Number(e.styleAndLayoutStart) || 0;
            var renderEnd = (Number(e.startTime) || 0) + dur;
            if (styleStart > 0 && renderEnd > styleStart) {
              st.laf.styleAndLayoutMs += (renderEnd - styleStart);
            }
            var scripts = Array.isArray(e.scripts) ? e.scripts : [];
            for (var j = 0; j < scripts.length; j++) {
              var sc = scripts[j] || {};
              var sDur = Number(sc.duration) || 0;
              var rawUrl = String(sc.sourceURL || '');
              var key = rawUrl ? rawUrl.split('/').pop().split('?')[0] : '<anonymous>';
              if (!st.laf.buckets[key]) st.laf.buckets[key] = { count: 0, ms: 0 };
              st.laf.buckets[key].count++;
              st.laf.buckets[key].ms += sDur;
              if (sDur >= 16) {
                st.laf.top.push({
                  src: key,
                  fn: String(sc.sourceFunctionName || '').slice(0, 64),
                  invoker: String(sc.invokerType || ''),
                  ms: Math.round(sDur * 10) / 10
                });
                if (st.laf.top.length > 20) {
                  st.laf.top.sort(function (a, b) { return b.ms - a.ms; });
                  st.laf.top.length = 20;
                }
              }
            }
          }
        });
        st.lafObs.observe({ entryTypes: ['long-animation-frame'] });
      } catch (e) { st.lafObs = null; }
    }
  }

  st.onInput = function () { st.lastInputAt = performance.now(); };
  st.onKey = function (ev) {
    var k = ev && ev.key ? String(ev.key) : '';
    if (k === 'PageUp' || k === 'PageDown' || k === 'Home' || k === 'End' || k === 'ArrowUp' || k === 'ArrowDown' || (ev && ev.code === 'Space')) {
      st.lastInputAt = performance.now();
    }
  };
  st.onScroll = function (ev) {
    var el = ev && ev.target;
    if (!el || typeof el.getAttribute !== 'function') return;
    if (el.getAttribute('data-v4-timeline-scroll') !== 'true') return;
    var top = el.scrollTop;
    if (typeof top !== 'number' || !isFinite(top)) return;
    var prev = st.scrollLast.get(el);
    var now = performance.now();
    if (prev !== undefined) {
      var delta = top - prev;
      var px = Math.abs(delta);
      if (px >= 120 && !(st.lastInputAt > 0 && now - st.lastInputAt <= 200)) {
        st.jumps.count++;
        if (px > st.jumps.maxPx) st.jumps.maxPx = Math.round(px);
        if (el.getAttribute('data-following') === 'true') st.jumps.follow++;
        else if (delta > 0 && typeof el.scrollHeight === 'number' && typeof el.clientHeight === 'number' && el.scrollHeight - top - el.clientHeight < 80) {
          st.jumps.bottom++;
        } else {
          st.jumps.other++;
        }
      }
    }
    st.scrollLast.set(el, top);
  };
  document.addEventListener('wheel', st.onInput, { passive: true, capture: true });
  document.addEventListener('touchstart', st.onInput, { passive: true, capture: true });
  document.addEventListener('pointerdown', st.onInput, { passive: true, capture: true });
  document.addEventListener('keydown', st.onKey, { passive: true, capture: true });
  document.addEventListener('scroll', st.onScroll, { passive: true, capture: true });

  st.stop = function () {
    st.stopped = true;
    if (st.rafId) { cancelAnimationFrame(st.rafId); st.rafId = 0; }
    try { if (st.ltObs) st.ltObs.disconnect(); } catch (e) {}
    try { if (st.lafObs) st.lafObs.disconnect(); } catch (e) {}
    try { document.removeEventListener('wheel', st.onInput, true); } catch (e) {}
    try { document.removeEventListener('touchstart', st.onInput, true); } catch (e) {}
    try { document.removeEventListener('pointerdown', st.onInput, true); } catch (e) {}
    try { document.removeEventListener('keydown', st.onKey, true); } catch (e) {}
    try { document.removeEventListener('scroll', st.onScroll, true); } catch (e) {}
  };
  window.__zpPerfProbe = st;
  return true;
})()`;

const COLLECT_EXPR = `(() => {
  var st = window.__zpPerfProbe;
  if (!st) return null;
  var elapsedMs = Math.max(1, performance.now() - st.startedAt);
  try { st.stop(); } catch (e) {}
  try { delete window.__zpPerfProbe; } catch (e) { window.__zpPerfProbe = undefined; }

  var sorted = st.frames.slice().sort(function (a, b) { return a - b; });
  var pct = function (p) {
    if (!sorted.length) return null;
    var idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
    return Math.round(sorted[idx] * 10) / 10;
  };
  var gt33 = 0, gt50 = 0, gt100 = 0;
  for (var i = 0; i < sorted.length; i++) {
    if (sorted[i] > 33.4) gt33++;
    if (sorted[i] > 50) gt50++;
    if (sorted[i] > 100) gt100++;
  }

  var buckets = {};
  var bKeys = Object.keys(st.laf.buckets);
  for (var j = 0; j < bKeys.length; j++) {
    var k = bKeys[j];
    buckets[k] = {
      count: st.laf.buckets[k].count,
      ms: Math.round(st.laf.buckets[k].ms * 10) / 10
    };
  }

  var tlScroll = document.querySelector('[data-v4-timeline-scroll="true"]');
  var msgLayer = document.querySelector('[data-v4-timeline-message-layer="true"]');
  var pane = document.querySelector('[data-session-id]');
  var nav = document.querySelector('[data-project-sidebar-panel="navigation"]');
  var msgMask = null;
  if (msgLayer) {
    try {
      var cs = getComputedStyle(msgLayer);
      msgMask = cs.maskImage || cs.webkitMaskImage || null;
    } catch (e) {}
  }

  var zp = window.__zprism;
  return {
    elapsedMs: Math.round(elapsedMs),
    domNodes: document.getElementsByTagName('*').length,
    raf: {
      count: sorted.length,
      fps: Math.round((sorted.length / (elapsedMs / 1000)) * 10) / 10,
      p50Ms: pct(0.50),
      p95Ms: pct(0.95),
      maxMs: sorted.length ? Math.round(sorted[sorted.length - 1] * 10) / 10 : null,
      gt33: gt33,
      gt50: gt50,
      gt100: gt100
    },
    longtasks: {
      count: st.longtasks.count,
      totalMs: Math.round(st.longtasks.totalMs * 10) / 10,
      maxMs: Math.round(st.longtasks.maxMs * 10) / 10
    },
    laf: {
      supported: st.laf.supported,
      count: st.laf.count,
      totalMs: Math.round(st.laf.totalMs * 10) / 10,
      maxMs: Math.round(st.laf.maxMs * 10) / 10,
      styleAndLayoutMs: Math.round(st.laf.styleAndLayoutMs * 10) / 10,
      buckets: buckets,
      topScripts: st.laf.top
    },
    jumps: st.jumps,
    hostContract: {
      sessionId: pane ? pane.getAttribute('data-session-id') : null,
      projectionSeq: pane ? pane.getAttribute('data-projection-seq') : null,
      timelineScroll: tlScroll ? {
        following: tlScroll.getAttribute('data-following'),
        windowRows: tlScroll.getAttribute('data-window-row-count'),
        totalRows: tlScroll.getAttribute('data-total-row-count'),
        loadingOlder: tlScroll.getAttribute('data-loading-older'),
        scrollLocked: tlScroll.getAttribute('data-v4-timeline-scroll-locked')
      } : null,
      messageLayerMask: msgMask,
      runningLiveTail: document.querySelectorAll('[data-v4-running-live-tail]').length,
      sidebarItems: nav ? nav.querySelectorAll('[data-task-item-key]').length : null
    },
    prism: zp ? {
      version: zp.version || null,
      hash: zp.hash || null,
      beam: zp.beam && zp.beam.state ? zp.beam.state() : null,
      rim: zp.rim && zp.rim.state ? zp.rim.state() : null,
      vial: zp.vial && zp.vial.state ? zp.vial.state() : null
    } : null
  };
})()`;

const CLEANUP_EXPR = `(() => {
  try {
    if (window.__zpPerfProbe && typeof window.__zpPerfProbe.stop === 'function') {
      window.__zpPerfProbe.stop();
    }
    delete window.__zpPerfProbe;
  } catch (e) {}
  return true;
})()`;

const port = findPort();
const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) {
  console.error('no main renderer page targets found on port', port);
  process.exit(1);
}

const clients = [];
const cleanupAll = async () => {
  for (const { client } of clients) {
    try { await client.evalJson(CLEANUP_EXPR); } catch {}
    try { client.close(); } catch {}
  }
};

process.on('SIGINT', async () => {
  await cleanupAll();
  process.exit(130);
});

try {
  for (const page of pages) {
    const client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    await client.send('Performance.enable').catch(() => {});
    const m0 = metricMap(await client.send('Performance.getMetrics').catch(() => ({})));
    const startRes = await client.evalJson(START_EXPR);
    clients.push({ page, client, m0, startErr: startRes.error || null });
  }

  await new Promise((r) => setTimeout(r, sampleSec * 1000));

  const results = [];
  for (const entry of clients) {
    const m1 = metricMap(await entry.client.send('Performance.getMetrics').catch(() => ({})));
    const col = await entry.client.evalJson(COLLECT_EXPR);
    results.push({
      targetId: entry.page.id,
      url: entry.page.url,
      sampleSec,
      startError: entry.startErr,
      collectError: col.error || null,
      cdpMetricsDelta: diffMetrics(entry.m0, m1),
      probe: col.value || null,
    });
  }

  const json = JSON.stringify(results, null, 2);
  if (outPath) {
    writeFileSync(outPath, json, 'utf8');
    console.log(`wrote ${outPath}`);
  } else {
    console.log(json);
  }
} finally {
  await cleanupAll();
}
