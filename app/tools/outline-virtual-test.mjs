#!/usr/bin/env node
// outline-virtual-test.mjs — offline Headless Chrome test suite for Outline
// breaking through ZCode timeline virtualization & older-page pagination:
//   1. Fiber bridge reads all virtualized user turns beyond mounted DOM window
//   2. Unmounted jump dispatches host scrollToQueryActionRef({ rowId, unitIndex })
//      and settles + pulses once the target mounts
//   3. Opening Outline when canLoadOlder=true auto-hydrates via onLoadAllOlder(),
//      refreshes the open list, and jumps to newly hydrated older turns with
//      updated unitIndex
//   4. Alt+ArrowUp at the top of the loaded window hydrates older pages and
//      jumps to the newly discovered turn above
//   5. Fallback to virtualizer.scrollToIndex when scrollToQueryActionRef is absent
//   6. Pure DOM virtualized list (no React fiber): upward jump auto-corrects
//      direction via mounted row-id range, locates & pulses unmounted row
//   7. Current turn inference when viewport sits inside a long assistant reply
//      (no user bubble mounted)
//   8. Fallback to props.rows when renderUnits hook is absent
//   9. Session switch cancels pending jump/load and clears stale turns
//
// Zero touch on live ZCode. Usage: node app/tools/outline-virtual-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, rmRf, waitForFixtureDocument, waitForPageTarget } from './find-chrome.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 8_000, stepMs = 60) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const val = await fn();
    if (val) return val;
    await sleep(stepMs);
  }
  return false;
}

const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP: headless Chrome binary not found');
  process.exit(0);
}

console.log('Outline virtual-scroll breakthrough (headless Chrome):');

const SID_A = 'sess_virt1111-1111-2222-3333-444444444444';
const SID_B = 'sess_virt2222-1111-2222-3333-444444444444';
const profile = mkdtempSync(join(tmpdir(), 'zprism-outline-virt-'));
let portHttp = 0;

const FIXTURE_HTML = `<!doctype html><html class="dark"><head><style>
  html, body { margin: 0; padding: 0; height: 100%; background: #111; color: #eee; font-family: monospace; }
  [data-testid="v4-timeline"] {
    position: relative; width: 720px; height: 420px; overflow-y: auto; border: 1px solid #333;
  }
  #v4-canvas { position: relative; width: 100%; }
  .v4-row { position: absolute; left: 0; right: 0; height: 60px; box-sizing: border-box; padding: 8px; }
</style></head><body>
<div data-testid="v4-session-pane-workspace-main" data-session-id="${SID_A}" data-session-lifecycle="ready">
  <div data-testid="conversation">
    <div data-testid="v4-timeline">
      <div id="v4-canvas"></div>
    </div>
  </div>
  <div data-testid="v4-composer"></div>
</div>
<script>
  window.__testHarness = {
    scrollToQueryCalls: [],
    scrollToIndexCalls: [],
    loadAllCalls: 0,
    loadOlderCalls: 0,
    setupFiberVirtualTimeline: function (opts) {
      var tl = document.querySelector('[data-testid="v4-timeline"]');
      var canvas = document.getElementById('v4-canvas');
      canvas.innerHTML = '';
      var totalTurns = opts.totalTurns || 20;
      var initialStart = opts.initialStart || 0; // 0-based turn index loaded initially
      var mountedCount = opts.mountedCount || 2;
      var rowStep = 10;
      var unitHeight = 400;
      canvas.style.height = (totalTurns * unitHeight) + 'px';

      var makeTurnRow = function (ti) {
        var rowId = (ti + 1) * rowStep;
        return {
          rowId: rowId,
          // the host's own turn key: rows[].turnId IS the DB message id of that
          // turn's prompt, which is what the transcript index is asked about
          turnId: 'msg_row' + String(rowId).padStart(4, '0'),
          kind: 'userInput',
          visibility: 'visible',
          text: 'Turn #' + (ti + 1) + ' prompt content for virtual test'
        };
      };
      var makeUnit = function (ti) {
        var r = makeTurnRow(ti);
        var extra = null;
        if (opts.twoPromptsPerUnit) {
          extra = makeTurnRow(ti);
          extra.rowId = r.rowId + 3;
          extra.text = 'Extra prompt batched in unit #' + (ti + 1);
        }
        // unitState units can batch several prompts; their own turnId only names
        // one of them when the unit holds a single visible input
        if (opts.turnIdOnUnitOnly) { delete r.turnId; if (extra) delete extra.turnId; }
        return {
          turnId: 'msg_unit' + String(ti + 1).padStart(4, '0'),
          visibleUserInputs: extra ? [r, extra] : [r]
        };
      };

      var state = { loadedStart: initialStart };
      var renderMountedRange = function (startTurnIdx, endTurnIdx, includeUserBubbles) {
        canvas.innerHTML = '';
        for (var ti = startTurnIdx; ti <= endTurnIdx; ti++) {
          if (ti < state.loadedStart || ti >= totalTurns) continue;
          var rowId = (ti + 1) * rowStep;
          if (includeUserBubbles !== false) {
            var row = document.createElement('div');
            row.className = 'v4-row';
            row.setAttribute('data-testid', 'v4-row-' + rowId);
            row.setAttribute('data-row-id', String(rowId));
            row.style.top = (ti * unitHeight) + 'px';
            var b = document.createElement('div');
            b.setAttribute('data-v4-user-input-bubble', '');
            b.textContent = 'Turn #' + (ti + 1) + ' prompt content for virtual test';
            row.appendChild(b);
            canvas.appendChild(row);
          }
          // companion assistant row at rowId + 5
          var arow = document.createElement('div');
          arow.className = 'v4-row';
          arow.setAttribute('data-testid', 'v4-row-' + (rowId + 5));
          arow.setAttribute('data-row-id', String(rowId + 5));
          arow.style.top = (ti * unitHeight + 80) + 'px';
          arow.appendChild(document.createTextNode('Assistant reply for turn #' + (ti + 1)));
          // host markdown headings really are h1–h4 inside the answer row
          // (probe on live ZCode: [data-row-id] h2.mt-6.mb-4.text-ui-lg)
          var h2 = document.createElement('h2');
          h2.textContent = 'Alpha section ' + (ti + 1);
          var h3 = document.createElement('h3');
          h3.textContent = 'Beta detail ' + (ti + 1);
          arow.appendChild(h2);
          arow.appendChild(h3);
          canvas.appendChild(arow);
        }
      };

      var virtualizer = {
        getVirtualItems: function () { return []; },
        scrollToIndex: function (unitIndex, options) {
          window.__testHarness.scrollToIndexCalls.push({ unitIndex: unitIndex, options: options });
          var ti = state.loadedStart + unitIndex;
          tl.scrollTop = ti * unitHeight;
          setTimeout(function () {
            renderMountedRange(Math.max(state.loadedStart, ti - 1), Math.min(totalTurns - 1, ti + 1), true);
          }, 20);
        }
      };

      var scrollToQueryFn = function (arg) {
        window.__testHarness.scrollToQueryCalls.push({ rowId: arg.rowId, unitIndex: arg.unitIndex });
        var ti = state.loadedStart + arg.unitIndex;
        tl.scrollTop = ti * unitHeight;
        setTimeout(function () {
          renderMountedRange(Math.max(state.loadedStart, ti - 1), Math.min(totalTurns - 1, ti + 1), true);
        }, 20);
      };

      var timelineFiber = {
        memoizedProps: {},
        memoizedState: null,
        return: null
      };

      var syncFiber = function () {
        var loadedCount = totalTurns - state.loadedStart;
        var rows = [];
        var units = [];
        for (var ti = state.loadedStart; ti < totalTurns; ti++) {
          rows.push(makeTurnRow(ti));
          units.push(makeUnit(ti));
        }
        // include a hidden userInput row to verify filtering
        rows.push({ rowId: 9999, kind: 'userInput', visibility: 'hidden', text: 'HIDDEN SYSTEM TURN' });
        var virtUnits = units.slice(0, Math.max(0, units.length - 1));
        var liveUnit = units.length ? units[units.length - 1] : null;
        var liveUnitIndex = units.length ? units.length - 1 : null;

        timelineFiber.memoizedProps = {
          rows: rows,
          totalCount: totalTurns * 4,
          canLoadOlder: state.loadedStart > 0,
          loadingOlder: false,
          scrollToQueryActionRef: opts.disableScrollToQuery ? { current: null } : { current: scrollToQueryFn },
          onLoadAllOlder: function () {
            window.__testHarness.loadAllCalls++;
            return new Promise(function (resolve) {
              setTimeout(function () {
                state.loadedStart = 0;
                syncFiber();
                resolve({ status: 'hydrated' });
              }, 60);
            });
          },
          onLoadOlder: function () {
            window.__testHarness.loadOlderCalls++;
            return new Promise(function (resolve) {
              setTimeout(function () {
                state.loadedStart = Math.max(0, state.loadedStart - 5);
                syncFiber();
                resolve();
              }, 40);
            });
          }
        };

        if (opts.omitRenderUnits) {
          timelineFiber.memoizedState = {
            memoizedState: { dummy: 1 },
            next: opts.disableVirtualizer ? null : { memoizedState: virtualizer, next: null }
          };
        } else {
          timelineFiber.memoizedState = {
            memoizedState: { dummy: 1 },
            next: {
              memoizedState: [{ virtualizedUnits: virtUnits, liveUnit: liveUnit, liveUnitIndex: liveUnitIndex }, []],
              next: opts.disableVirtualizer ? null : { memoizedState: virtualizer, next: null }
            }
          };
        }
      };

      syncFiber();
      // Attach fiber on timeline element (wrapped under 1 intermediate div like real ZCode)
      tl['__reactFiber$test001'] = { return: { return: timelineFiber } };

      // Mount only the tail window initially & scroll to bottom
      renderMountedRange(totalTurns - mountedCount, totalTurns - 1, true);
      tl.scrollTop = (totalTurns - 1) * unitHeight;

      window.__testHarness._renderMountedRange = renderMountedRange;
      window.__testHarness._state = state;
      return { loadedStart: state.loadedStart, totalTurns: totalTurns };
    },

    setupDomOnlyVirtualTimeline: function (totalTurns) {
      var tl = document.querySelector('[data-testid="v4-timeline"]');
      var canvas = document.getElementById('v4-canvas');
      // Remove fiber so bridge returns null
      Object.keys(tl).forEach(function (k) { if (k.indexOf('__react') === 0) delete tl[k]; });
      var unitHeight = 320;
      var rowStep = 10;
      canvas.style.height = (totalTurns * unitHeight) + 'px';

      var lastRangeKey = '';
      var renderForScroll = function () {
        var topIdx = Math.max(0, Math.floor(tl.scrollTop / unitHeight));
        var start = Math.max(0, topIdx - 1);
        var end = Math.min(totalTurns - 1, topIdx + 2);
        var rangeKey = start + ':' + end;
        if (rangeKey === lastRangeKey) return;
        lastRangeKey = rangeKey;
        canvas.innerHTML = '';
        for (var ti = start; ti <= end; ti++) {
          var rowId = (ti + 1) * rowStep;
          var row = document.createElement('div');
          row.className = 'v4-row';
          row.setAttribute('data-testid', 'v4-row-' + rowId);
          row.setAttribute('data-row-id', String(rowId));
          row.style.top = (ti * unitHeight) + 'px';
          var b = document.createElement('div');
          b.setAttribute('data-v4-user-input-bubble', '');
          b.textContent = 'DOM-virtual turn #' + (ti + 1);
          row.appendChild(b);
          canvas.appendChild(row);
        }
      };
      if (window.__testHarness._domScrollHandler) {
        tl.removeEventListener('scroll', window.__testHarness._domScrollHandler);
      }
      window.__testHarness._domScrollHandler = renderForScroll;
      tl.addEventListener('scroll', renderForScroll);
      // Visit top once so DOM registry learns row 10, then jump to bottom so row 10 unmounts
      tl.scrollTop = 0;
      renderForScroll();
      return true;
    }
  };
</script>
</body></html>`;

/* The daemon-side transcript index is faked here so the rail's fetch → render →
 * precise-jump path runs against a real HTTP round trip. txMode switches the
 * degradation branches without rebooting Chrome. */
let txMode = 'ok';
const txReqs = [];
function txTurnIndex(id) {
  const n = parseInt(String(id).replace(/\D/g, ''), 10) || 10;
  const tn = Math.round(n / 10) || 1;
  // every 4th turn is prose-only: the rail must show no caret for it
  if (tn % 4 === 0) return { id: String(id), h: [], w: 120 + tn };
  return { id: String(id), h: [[2, 'Alpha section ' + tn], [3, 'Beta detail ' + tn]], w: 400 + tn };
}
function txReply(body) {
  const ids = (body && Array.isArray(body.ids)) ? body.ids : [];
  const session = (body && body.session) || '';
  if (txMode === 'off') return { ok: true, session, turns: [], available: false, reason: 'no-db' };
  if (txMode === 'unaligned') {
    return { ok: true, session, turns: ids.slice(0, 1).map(txTurnIndex), available: true, missing: Math.max(0, ids.length - 1), truncated: '', stamp: 's1', ms: 4 };
  }
  if (txMode === 'drift') return { ok: true, session: 'sess_other0000-0000-0000-0000-000000000000', turns: ids.map(txTurnIndex), available: true };
  if (txMode === 'bare') {
    return { ok: true, session, turns: ids.map((id) => ({ id: String(id), h: txTurnIndex(id).h })), available: true };
  }
  if (txMode === 'boom') return null;
  return { ok: true, session, turns: ids.map(txTurnIndex), available: true, missing: 0, truncated: '', stamp: 's1', ms: 4, cached: false };
}
const srv = createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/transcript') {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; if (raw.length > 262144) req.destroy(); });
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(raw); } catch { body = null; }
      txReqs.push({
        session: body && body.session, n: body && Array.isArray(body.ids) ? body.ids.length : -1,
        first: body && body.ids && body.ids[0], token: req.headers['x-zprism-token'] || null,
      });
      const reply = txReply(body);
      if (reply === null) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{}'); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply));
    });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(FIXTURE_HTML);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', () => { portHttp = srv.address().port; r(); }));

const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
  `http://127.0.0.1:${portHttp}/index.html`,
]), { stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
chrome.stderr.on('data', (chunk) => { stderr += chunk; });

let c = null;
try {
  const m = await waitFor(() => {
    const hit = devToolsPortMatch(profile, stderr);
    return hit ? Number(hit[1]) : false;
  }, 25_000, 100);
  if (!m) throw new Error('Chrome DevTools port did not appear: ' + stderr.slice(0, 400));

  // the port file lands BEFORE the first page target on Windows, so a single
  // listTargets() snapshot races the navigation and comes back empty
  const page = await waitForPageTarget(listTargets, m, { urlIncludes: `127.0.0.1:${portHttp}` });
  if (!page) throw new Error('fixture page target not found');

  c = new CdpClient(page.webSocketDebuggerUrl);
  await c.connect();
  ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${portHttp}`, '[data-session-id]')), 'fixture document committed before boot injection');
  ok(await waitFor(async () => (await c.evalJson('!!window.__testHarness')).value, 10_000, 50), 'test harness present on the committed fixture document');
  await c.evalJson(BOOT_SRC);
  const booted = await waitFor(async () => (await c.evalJson('!!(window.__zprism && window.__zprism.wb)')).value);
  ok(Boolean(booted), 'boot.js mounted workbench API');

  // --- Scenario 1: Fiber bridge discovers all 20 virtualized turns even though only 2 are mounted ---
  console.log('1. Fiber bridge full turn discovery beyond DOM window:');
  await c.evalJson('window.__testHarness.setupFiberVirtualTimeline({ totalTurns: 20, initialStart: 0, mountedCount: 2 })');
  const s1 = await c.evalJson(`(function(){
    var n = window.__zprism.wb.sync();
    var turns = window.__zprism.wb.turns();
    var bridge = window.__zprism.wb.bridge();
    return {
      n: n,
      len: turns.length,
      first: turns[0],
      last: turns[turns.length - 1],
      mountedCount: turns.filter(function(t){ return t.mounted; }).length,
      unmountedCount: turns.filter(function(t){ return !t.mounted; }).length,
      hasHidden: turns.some(function(t){ return t.id === 9999; }),
      bridge: bridge
    };
  })()`);
  ok(s1.value?.len === 20 && s1.value?.first?.id === 10 && s1.value?.first?.unitIndex === 0 &&
     s1.value?.last?.id === 200 && s1.value?.last?.unitIndex === 19,
     'discovers all 20 turns with exact unitIndex across virtualized window', s1.value);
  ok(s1.value?.mountedCount === 2 && s1.value?.unmountedCount === 18 && s1.value?.hasHidden === false,
     'distinguishes mounted (2) vs unmounted (18) and excludes hidden turns', s1.value);
  ok(s1.value?.bridge?.connected === true && s1.value?.bridge?.hasScrollToQuery === true,
     'bridge reports connected with native scrollToQuery capability', s1.value?.bridge);

  // --- Scenario 2: Jump to unmounted turn #1 (rowId 10) via host scrollToQueryActionRef ---
  console.log('2. Unmounted jump via host scrollToQueryActionRef:');
  const j2 = await c.evalJson(`(function(){
    window.__testHarness.scrollToQueryCalls = [];
    var before = window.__zprism.wb.stats.jumps;
    var okJump = window.__zprism.wb.jumpTo(10);
    return { okJump: okJump, jumps: window.__zprism.wb.stats.jumps - before, calls: window.__testHarness.scrollToQueryCalls };
  })()`);
  ok(j2.value?.okJump === true && j2.value?.jumps === 1 &&
     j2.value?.calls?.length === 1 && j2.value.calls[0].rowId === 10 && j2.value.calls[0].unitIndex === 0,
     'dispatches scrollToQuery({ rowId: 10, unitIndex: 0 }) immediately', j2.value);
  const pulsed2 = await waitFor(async () => {
    const r = await c.evalJson(`(function(){
      var el = document.querySelector('[data-row-id="10"]');
      var b = el && el.querySelector('[data-v4-user-input-bubble]');
      return { mounted: !!el, pulsed: !!(b && b.hasAttribute('data-zprism-pulse')), scrollTop: document.querySelector('[data-testid="v4-timeline"]').scrollTop };
    })()`);
    return r.value?.mounted && r.value?.pulsed ? r.value : false;
  }, 4_000, 40);
  ok(Boolean(pulsed2), 'unmounted row 10 mounts and receives highlight pulse', pulsed2);

  // --- Scenario 3: canLoadOlder=true auto-hydrates via onLoadAllOlder when opening Outline ---
  console.log('3. Older-page pagination auto-hydration on Outline open:');
  await c.evalJson(`(function(){
    document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_B)});
    window.__testHarness.loadAllCalls = 0;
    window.__testHarness.scrollToQueryCalls = [];
    window.__testHarness.setupFiberVirtualTimeline({ totalTurns: 20, initialStart: 12, mountedCount: 2 });
    return window.__zprism.wb.sync();
  })()`);
  const pre3 = await c.evalJson('({ n: window.__zprism.wb.turns().length, canLoad: window.__zprism.wb.bridge().canLoadOlder })');
  ok(pre3.value?.n === 8 && pre3.value?.canLoad === true,
     'initially sees 8 loaded tail turns and canLoadOlder=true', pre3.value);
  await c.evalJson('window.__zprism.wb.outline(true)');
  const hydrated3 = await waitFor(async () => {
    const r = await c.evalJson(`(function(){
      var pop = document.getElementById('zprism-wb-outline');
      var items = pop ? pop.querySelectorAll('.zp-w-item').length : 0;
      var count = pop ? pop.querySelector('#zp-w-count').textContent : '';
      return items === 20 ? { items: items, count: count, loadAllCalls: window.__testHarness.loadAllCalls, turns: window.__zprism.wb.turns() } : false;
    })()`);
    return r.value || false;
  }, 4_000, 50);
  ok(Boolean(hydrated3) && hydrated3.loadAllCalls >= 1 && hydrated3.turns[0]?.id === 10 && hydrated3.turns[0]?.unitIndex === 0,
     'opening Outline triggers onLoadAllOlder() and re-renders all 20 turns with shifted unitIndex', {
       items: hydrated3?.items, count: hydrated3?.count, loadAllCalls: hydrated3?.loadAllCalls, first: hydrated3?.turns?.[0],
     });
  // Clicking newly hydrated earliest turn (#1, rowId 10) closes outline & jumps
  await c.evalJson(`document.querySelector('#zprism-wb-outline .zp-w-item[data-id="10"]').click()`);
  const afterClick3 = await waitFor(async () => {
    const r = await c.evalJson(`(function(){
      var el = document.querySelector('[data-row-id="10"]');
      var b = el && el.querySelector('[data-v4-user-input-bubble]');
      var pop = document.getElementById('zprism-wb-outline');
      return (el && b && b.hasAttribute('data-zprism-pulse')) ? { closed: pop.style.display === 'none', calls: window.__testHarness.scrollToQueryCalls } : false;
    })()`);
    return r.value || false;
  }, 4_000, 40);
  ok(Boolean(afterClick3) && afterClick3.closed === true,
     'clicking newly hydrated earliest turn closes outline, jumps, and pulses row 10', afterClick3);

  // --- Scenario 4: Alt+ArrowUp at top of loaded window hydrates older pages and steps up ---
  console.log('4. Alt+ArrowUp at loaded top auto-hydrates older pages:');
  await c.evalJson(`(function(){
    document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_A)});
    window.__testHarness.loadAllCalls = 0;
    window.__testHarness.scrollToQueryCalls = [];
    window.__testHarness.setupFiberVirtualTimeline({ totalTurns: 20, initialStart: 10, mountedCount: 2 });
    // Mount turn index 10 (rowId 110, first loaded turn) at top of viewport
    window.__testHarness._renderMountedRange(10, 11, true);
    document.querySelector('[data-testid="v4-timeline"]').scrollTop = 10 * 400;
    return window.__zprism.wb.sync();
  })()`);
  await c.evalJson('document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }))');
  const stepUp4 = await waitFor(async () => {
    const r = await c.evalJson(`(function(){
      var el = document.querySelector('[data-row-id="100"]');
      var b = el && el.querySelector('[data-v4-user-input-bubble]');
      return (el && b && b.hasAttribute('data-zprism-pulse')) ? { loadAllCalls: window.__testHarness.loadAllCalls, turns: window.__zprism.wb.turns().length } : false;
    })()`);
    return r.value || false;
  }, 4_000, 50);
  ok(Boolean(stepUp4) && stepUp4.loadAllCalls >= 1 && stepUp4.turns === 20,
     'Alt+ArrowUp hydrates older pages and lands on row 100 (turn above previous top)', stepUp4);

  // --- Scenario 5: Fallback to virtualizer.scrollToIndex when scrollToQueryActionRef is null ---
  console.log('5. Fallback to virtualizer.scrollToIndex:');
  await c.evalJson(`(function(){
    document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_B)});
    window.__testHarness.scrollToIndexCalls = [];
    window.__testHarness.setupFiberVirtualTimeline({ totalTurns: 15, initialStart: 0, mountedCount: 2, disableScrollToQuery: true });
    return window.__zprism.wb.sync();
  })()`);
  await c.evalJson('window.__zprism.wb.jumpTo(20)'); // turn #2 -> unitIndex 1
  const v5 = await waitFor(async () => {
    const r = await c.evalJson(`(function(){
      var el = document.querySelector('[data-row-id="20"]');
      var b = el && el.querySelector('[data-v4-user-input-bubble]');
      return (el && b && b.hasAttribute('data-zprism-pulse')) ? { calls: window.__testHarness.scrollToIndexCalls } : false;
    })()`);
    return r.value || false;
  }, 4_000, 40);
  ok(Boolean(v5) && v5.calls.length === 1 && v5.calls[0].unitIndex === 1,
     'falls back to virtualizer.scrollToIndex(1) and pulses row 20', v5);

  // --- Scenario 6: Current turn inference inside a long assistant reply gap ---
  console.log('6. Current turn inference when no user bubble is mounted:');
  await c.evalJson(`(function(){
    // Mount only assistant row 55 (turn #5 = rowId 50, turn #6 = rowId 60) with NO user bubbles
    window.__testHarness._renderMountedRange(4, 4, false);
    document.querySelector('[data-testid="v4-timeline"]').scrollTop = 4 * 400 + 60;
    window.__zprism.wb.outline(true);
    return true;
  })()`);
  const cur6 = await c.evalJson(`(function(){
    var cur = document.querySelector('#zprism-wb-outline .zp-w-item.cur');
    var id = cur ? cur.getAttribute('data-id') : null;
    window.__zprism.wb.outline(false);
    return id;
  })()`);
  ok(cur6.value === '50', 'infers owning turn rowId=50 from mounted assistant row 55', cur6.value);

  // --- Scenario 7: Fallback to props.rows when renderUnits hook is absent ---
  console.log('7. Fallback to props.rows when renderUnits hook is absent:');
  await c.evalJson(`(function(){
    document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_A)});
    window.__testHarness.setupFiberVirtualTimeline({ totalTurns: 12, initialStart: 0, mountedCount: 1, omitRenderUnits: true, disableScrollToQuery: true, disableVirtualizer: true });
    return window.__zprism.wb.sync();
  })()`);
  const s7 = await c.evalJson('({ n: window.__zprism.wb.turns().length, hasHidden: window.__zprism.wb.turns().some(function(t){ return t.id === 9999; }) })');
  ok(s7.value?.n === 12 && s7.value?.hasHidden === false,
     'extracts all 12 visible userInput turns from props.rows fallback', s7.value);

  // --- Scenario 8: Pure DOM virtualized list (no React fiber) upward adaptive search ---
  console.log('8. Pure DOM virtualized list (no Fiber) bidirectional scroll-search:');
  await c.evalJson(`(function(){
    document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_B)});
    window.__testHarness.setupDomOnlyVirtualTimeline(18);
    window.__zprism.wb.sync(); // learns row 10 at top
    var tl = document.querySelector('[data-testid="v4-timeline"]');
    tl.scrollTop = 16 * 320; // jump to bottom -> row 10 unmounts, rows 160..180 mount
    tl.dispatchEvent(new Event('scroll'));
    window.__zprism.wb.sync();
    return {
      bridgeConnected: window.__zprism.wb.bridge().connected,
      row10MountedBefore: !!document.querySelector('[data-row-id="10"]')
    };
  })()`);
  const pre8 = await c.evalJson('({ connected: window.__zprism.wb.bridge().connected, row10: !!document.querySelector(\'[data-row-id="10"]\') })');
  ok(pre8.value?.connected === false && pre8.value?.row10 === false,
     'DOM-only fixture has no fiber bridge and row 10 is unmounted at bottom', pre8.value);
  await c.evalJson('window.__zprism.wb.jumpTo(10)');
  const found8 = await waitFor(async () => {
    const r = await c.evalJson(`(function(){
      var el = document.querySelector('[data-row-id="10"]');
      var b = el && el.querySelector('[data-v4-user-input-bubble]');
      return (el && b && b.hasAttribute('data-zprism-pulse')) ? { scrollTop: document.querySelector('[data-testid="v4-timeline"]').scrollTop } : false;
    })()`);
    return r.value || false;
  }, 5_000, 50);
  const diag8 = found8 ? found8 : (await c.evalJson(`(function(){
    var tl = document.querySelector('[data-testid="v4-timeline"]');
    var rows = Array.prototype.map.call(tl.querySelectorAll('[data-row-id]'), function(x){ return x.getAttribute('data-row-id'); });
    return {
      scrollTop: tl.scrollTop, scrollHeight: tl.scrollHeight, clientHeight: tl.clientHeight,
      rows: rows,
      turns: window.__zprism.wb.turns().map(function(t){ return t.id; }),
      jumps: window.__zprism.wb.stats.jumps,
      pulseAny: !!document.querySelector('[data-zprism-pulse]')
    };
  })()`)).value;
  ok(Boolean(found8), 'upward adaptive scroll-search locates unmounted row 10 and pulses it', diag8);

  // --- Scenario 9: Session switch clears registry cleanly ---
  console.log('9. Session switch resets registry and history state:');
  await c.evalJson(`(function(){
    var tl = document.querySelector('[data-testid="v4-timeline"]');
    if (window.__testHarness._domScrollHandler) {
      tl.removeEventListener('scroll', window.__testHarness._domScrollHandler);
      window.__testHarness._domScrollHandler = null;
    }
    document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_A)});
    document.getElementById('v4-canvas').innerHTML = '';
    return true;
  })()`);
  const cleared9 = await waitFor(async () => {
    const r = await c.evalJson('window.__zprism.wb.turns().length');
    return r.value === 0;
  }, 3_000, 60);
  ok(Boolean(cleared9), 'switching to an empty session clears previous turns', cleared9);

  // --- Scenario 10: Outline transcript layer (DB headings fused into the rail) ---
  console.log('10. Outline transcript layer: directory, folds, search, precise heading jump:');
  txMode = 'ok';
  txReqs.length = 0;
  await c.evalJson(`(function(){
    document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_A)});
    window.__testHarness.setupFiberVirtualTimeline({ totalTurns: 8, initialStart: 0, mountedCount: 2 });
    /* mode A expands the turn under the viewport, so put the viewport on turn 6:
     * the fixture ends mounted on the newest turn, which is prose-only by design */
    window.__testHarness._renderMountedRange(5, 6, true);
    document.querySelector('[data-testid="v4-timeline"]').scrollTop = 5 * 400;
    window.__zprism.omni.setMeta({ baseUrl: 'http://127.0.0.1:${portHttp}', token: 'testtok32bytes' });
    return window.__zprism.wb.sync();
  })()`);
  await c.evalJson('window.__zprism.wb.outline(true)');
  ok(Boolean(await waitFor(async () => (await c.evalJson('(function(){ return document.querySelectorAll("#zp-w-list .zp-w-h").length > 0; })()')).value, 4_000, 40)),
     'opening the rail pulls the transcript index and renders heading rows');
  const s10a = await c.evalJson(`(function(){
    var pop = document.getElementById('zprism-wb-outline');
    var items = pop.querySelectorAll('.zp-w-item');
    var carets = 0, badges = [];
    items.forEach(function (it) {
      if (it.querySelector('.zp-w-caret[data-caret]')) carets++;
      var x = it.querySelector('.zp-w-x');
      if (x) badges.push(x.textContent);
    });
    return {
      tx: window.__zprism.wb.tx(),
      items: items.length,
      carets: carets,
      headRows: pop.querySelectorAll('.zp-w-h').length,
      openItems: pop.querySelectorAll('.zp-w-item:has(+ .zp-w-h)').length,
      curExpanded: Boolean(pop.querySelector('.zp-w-item.cur .zp-w-caret')) &&
        pop.querySelector('.zp-w-item.cur .zp-w-caret').textContent === '▾',
      collapsedElsewhere: Array.prototype.filter.call(items, function (it) {
        return !it.classList.contains('cur') && it.querySelector('.zp-w-caret[data-caret]');
      }).length,
      badges: badges,
      foot: pop.querySelector('.zp-w-foot').textContent
    };
  })()`);
  ok(s10a.value?.tx?.state === 'ready' && s10a.value?.tx?.turns === 8,
     'the index is keyed per listed turn (8 turns answered)', s10a.value?.tx);
  ok(s10a.value?.items === 8 && s10a.value?.carets === 6,
     'every heading turn carries a caret and prose-only turns (every 4th) do not', s10a.value);
  ok(s10a.value?.openItems === 1 && s10a.value?.curExpanded === true && s10a.value?.collapsedElsewhere === 5,
     'mode A: only the turn under the viewport is expanded, the rest stay a collapsed directory', s10a.value);
  ok(s10a.value?.headRows === 2, 'the expanded turn lists exactly its H2 + H3 children', s10a.value?.headRows);
  ok(s10a.value?.badges.join(' ') === '2 2 2 124w 2 2 2 128w',
     'badges show the heading count per directory turn and the word count for prose-only turns', s10a.value?.badges);
  ok(s10a.value?.foot.indexOf('prompts only') < 0, 'a ready index leaves the degradation note out of the footer', s10a.value?.foot);
  /* geometry is part of the contract: an `auto` grid track takes the item's
   * min-content floor, so a nowrap title would widen the whole rail past its own
   * 300px box — silently pushing the badge out of the clipped region. */
  const s10g = await c.evalJson(`(function(){
    var pop = document.getElementById('zprism-wb-outline');
    var list = document.getElementById('zp-w-list');
    var pr = pop.getBoundingClientRect();
    var wide = 0, badgesOut = 0, badgeN = 0;
    list.querySelectorAll('.zp-w-item, .zp-w-h').forEach(function (el) {
      if (el.getBoundingClientRect().right - pr.right > 1.5) wide++;
    });
    list.querySelectorAll('.zp-w-x').forEach(function (x) {
      badgeN++;
      var r = x.getBoundingClientRect();
      if (r.right > pr.right + 0.5 || r.left < pr.left - 0.5) badgesOut++;
    });
    var t = list.querySelector('.zp-w-t');
    return { overflowX: list.scrollWidth - list.clientWidth, cols: getComputedStyle(list).gridTemplateColumns,
             wide: wide, badgeN: badgeN, badgesOut: badgesOut, panelW: Math.round(pr.width),
             titleW: t ? Math.round(t.getBoundingClientRect().width) : null,
             titleScroll: t ? t.scrollWidth : null, ellipsis: t ? getComputedStyle(t).textOverflow : null };
  })()`);
  ok(s10g.value?.overflowX === 0 && s10g.value?.wide === 0,
     'rail content never exceeds the panel box (no horizontal overflow, no h-scrollbar)', s10g.value);
  ok(s10g.value?.badgeN > 0 && s10g.value?.badgesOut === 0,
     'word/heading badges land inside the visible panel, not past the clip', s10g.value);
  ok(s10g.value?.ellipsis === 'ellipsis' && s10g.value?.titleW < s10g.value?.titleScroll,
     'an over-long title is elided rather than hard-clipped', s10g.value);
  const req10 = await waitFor(async () => txReqs.filter((r) => r.session === SID_A).pop() || false, 3_000, 50);
  ok(req10 && req10.n === 8 && req10.session === SID_A && req10.token === 'testtok32bytes' &&
     /^msg_row\d{4}$/.test(String(req10.first)),
     'the page POSTs its own listed turn ids to /transcript with the gateway token', req10);

  const fold10 = await c.evalJson(`(function(){
    var pop = document.getElementById('zprism-wb-outline');
    var openRows = function () { return pop.querySelectorAll('.zp-w-item[data-id="30"] + .zp-w-h').length; };
    pop.querySelector('.zp-w-item[data-id="30"] .zp-w-caret').click();
    var afterClick = openRows();
    window.__zprism.wb.sync();
    window.__zprism.wb.outline(true);
    var stillOpen = openRows();
    /* the innerHTML swap detached the old caret: re-query, or ▾ would click air */
    pop.querySelector('.zp-w-item[data-id="30"] .zp-w-caret').click();
    return { afterClick: afterClick, stillOpen: stillOpen, collapsed: openRows(), tx: window.__zprism.wb.tx() };
  })()`);
  ok(fold10.value?.afterClick === 1 && fold10.value?.stillOpen === 1 && fold10.value?.collapsed === 0,
     'a manual ▸ survives a harvest re-render and ▾ collapses it again (session-only fold)', fold10.value);

  /* mode A renders the current turn expanded without putting it in wbTxOpen:
   * its caret must still close it on the first click, and the second click must
   * restore the auto-open state (the fold set is the user's, both directions) */
  const curFold = await c.evalJson(`(function(){
    var pop = document.getElementById('zprism-wb-outline');
    var cur = pop.querySelector('.zp-w-item.cur');
    if (!cur) return { none: true };
    var rows = function () { return pop.querySelectorAll('.zp-w-h').length; };
    var before = rows();
    cur.querySelector('.zp-w-caret[data-caret]').click();
    var after1 = rows();
    pop.querySelector('.zp-w-item.cur .zp-w-caret[data-caret]').click();
    var after2 = rows();
    return { before: before, after1: after1, after2: after2 };
  })()`);
  ok(curFold.value?.before === 2 && curFold.value?.after1 === 0 && curFold.value?.after2 === 2,
     'the auto-expanded current turn collapses on the FIRST caret click and reopens on the second', curFold.value);

  const search10 = await c.evalJson(`(function(){
    var pop = document.getElementById('zprism-wb-outline');
    var input = document.getElementById('zp-w-filter');
    input.value = 'beta detail 6';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    var items = pop.querySelectorAll('.zp-w-item');
    var marks = pop.querySelectorAll('mark');
    var head = pop.querySelector('.zp-w-h');
    var out = {
      items: items.length,
      ids: Array.prototype.map.call(items, function (i) { return i.getAttribute('data-id'); }),
      marks: marks.length,
      markText: marks.length ? marks[0].textContent : null,
      headIn: head ? head.textContent : null,
      revealed: pop.querySelectorAll('.zp-w-h').length
    };
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return out;
  })()`);
  ok(search10.value?.items === 1 && search10.value?.ids?.[0] === '60' && search10.value?.revealed >= 1,
     'a filter that matches only a heading reveals that turn and shows its whole directory', search10.value);
  ok(search10.value?.marks >= 1 && /beta detail 6/i.test(String(search10.value?.markText)),
     'the matched heading text is highlighted with <mark>', search10.value);

  /* the target is an UNMOUNTED turn on purpose: the fixture then defers the
   * host-side settle-align exactly like the live virtualizer does, and that
   * ordering used to re-scroll back to the prompt after the heading had landed */
  const jump10 = await c.evalJson(`(function(){
    var pop = document.getElementById('zprism-wb-outline');
    var h = pop.querySelector('.zp-w-h[data-hk="msg_row0020"][data-hi="0"]');
    if (!h) pop.querySelector('.zp-w-item[data-id="20"] .zp-w-caret').click();
    h = pop.querySelector('.zp-w-h[data-hk="msg_row0020"][data-hi="0"]');
    h.click();
    return { closed: pop.style.display === 'none', pending: window.__zprism.wb.tx().pending,
             title: h ? h.textContent : null };
  })()`);
  ok(jump10.value?.closed === true && jump10.value?.pending === true,
     'a heading click closes the rail like a turn jump and arms the heading chase', jump10.value);
  const pulsed10 = await waitFor(async () => {
    const r = await c.evalJson(`(function(){
      var hs = document.querySelectorAll('[data-row-id] h2, [data-row-id] h3');
      for (var j = 0; j < hs.length; j++) if (hs[j].hasAttribute('data-zprism-pulse')) return hs[j].textContent;
      return false;
    })()`);
    return r.value || false;
  }, 6_000, 50);
  ok(pulsed10 === 'Alpha section 2', 'the chase pulses the real h2 of the jumped turn', pulsed10);
  await sleep(900); // the jump's own settle-align, if still in flight, lands here
  const final10 = await c.evalJson(`(function(){
    var tl = document.querySelector('[data-testid="v4-timeline"]');
    var rows = tl.querySelectorAll('[data-row-id]');
    var h = null, prompt = null;
    for (var i = 0; i < rows.length; i++) {
      var rid = parseInt(rows[i].getAttribute('data-row-id'), 10);
      var off = rows[i].getBoundingClientRect().top - tl.getBoundingClientRect().top;
      if (rid === 20) prompt = Math.round(off);
      if (rid !== 20 && rid !== 25) continue;
      var hs = rows[i].querySelectorAll('h2,h3');
      for (var j = 0; j < hs.length; j++) {
        if (hs[j].textContent === 'Alpha section 2') h = Math.round(hs[j].getBoundingClientRect().top - tl.getBoundingClientRect().top);
      }
    }
    return { htop: h, promptTop: prompt, pending: window.__zprism.wb.tx().pending, scrollTop: Math.round(tl.scrollTop) };
  })()`);
  ok(Number.isInteger(final10.value?.htop) && Math.abs(final10.value.htop - 14) <= 30 && final10.value?.pending === false,
     'the heading stays the landing anchor: the turn jump cannot re-scroll off it afterwards', final10.value);
  ok(Number.isInteger(final10.value?.promptTop) && final10.value.promptTop < final10.value.htop,
     'the prompt bubble of that turn sits above the heading anchor after landing', final10.value);

  const residue10 = await c.evalJson(`(function(){
    var pop = document.getElementById('zprism-wb-outline');
    var hs = document.querySelectorAll('.zp-w-h, .zp-w-caret, .zp-w-x, mark');
    var inside = 0;
    for (var i = 0; i < hs.length; i++) if (pop.contains(hs[i])) inside++;
    return { total: hs.length, inside: inside, topLevels: hs.length - inside };
  })()`);
  ok(residue10.value?.total > 0 && residue10.value?.topLevels === 0,
     'every transcript-layer node lives inside the rail (0 new top-level DOM)', residue10.value);

  /* ---- degradation branches: the rail must never lose the prompt list ---- */
  const degrade10 = async (mode) => {
    txMode = mode;
    txReqs.length = 0;
    await c.evalJson(`(function(){
      window.__zprism.wb.outline(true);
      var input = document.getElementById('zp-w-filter');
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return window.__zprism.wb.txBust();
    })()`);
    await c.evalJson('window.__zprism.wb.txPull(true)');
    const st = await waitFor(async () => {
      const r = await c.evalJson(`(function(){
        var t = window.__zprism.wb.tx();
        return t.state !== 'loading' && t.state !== 'idle' ? { t: t, foot: document.querySelector('#zprism-wb-outline .zp-w-foot').textContent } : false;
      })()`);
      return r.value || false;
    }, 4_000, 40);
    return { mode, st, reqs: txReqs.length };
  };
  const dOff = await degrade10('off');
  ok(dOff.st?.t?.state === 'none' && dOff.st?.t?.rows === 0 && /no local db/.test(dOff.st?.foot || ''),
     'available:false → prompt-only rail whose footer names the real reason', dOff.st);
  const dBad = await degrade10('unaligned');
  ok(dBad.st?.t?.state === 'none' && dBad.st?.t?.rows === 0 && /unaligned/.test(dBad.st?.foot || ''),
     'ids that do not resolve broadly fall back to the whole session, never a partial tree', dBad.st);
  const dDrift = await degrade10('drift');
  ok(dDrift.st?.t?.state === 'none' && dDrift.st?.t?.rows === 0 && /drift/.test(dDrift.st?.foot || ''),
     'a response echoing another session is dropped outright', dDrift.st);
  const dBoom = await degrade10('boom');
  ok(dBoom.st?.t?.state === 'none' && dBoom.reqs >= 1 && dBoom.st?.t?.rows === 0,
     'a gateway 500 degrades to the prompt list without throwing in the page', dBoom.st);
  const dBare = await degrade10('bare');
  ok(dBare.st?.t?.state === 'ready' && dBare.st?.t?.turns === 8 && dBare.st?.t?.carets === 6,
     'a reply that omits word counts still builds the directory (absent fields normalize)', dBare.st);
  const jumpAfterFail = await c.evalJson(`(function(){
    window.__zprism.wb.outline(true);
    var before = window.__zprism.wb.stats.jumps;
    var okJump = window.__zprism.wb.jumpTo(30);
    return { okJump: okJump, delta: window.__zprism.wb.stats.jumps - before };
  })()`);
  ok(jumpAfterFail.value?.okJump === true && jumpAfterFail.value?.delta === 1,
     'turn jumping keeps working through every degradation branch', jumpAfterFail.value);

  /* ---- unit-level turnId attribution (never duplicated across a batch) ---
   * Both cases switch session first: the rail merges turns it has already
   * listed, so reusing a session would reuse the previous fixture's turnIds. */
  txMode = 'ok';
  txReqs.length = 0;
  const SID_U1 = 'sess_unit1-1111-2222-3333-444444444444';
  const SID_U2 = 'sess_unit2-1111-2222-3333-444444444444';
  await c.evalJson(`(function(){
    document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_U1)});
    window.__testHarness.setupFiberVirtualTimeline({ totalTurns: 6, initialStart: 0, mountedCount: 2, turnIdOnUnitOnly: true, twoPromptsPerUnit: true });
  })()`);
  const unitOnly = await waitFor(async () => {
    const r = await c.evalJson(`(function(){
      window.__zprism.wb.sync();
      if (window.__zprism.wb.turns().length !== 12) return false;
      var t = window.__zprism.wb.tx();
      return { turns: 12, ids: t.ids, state: t.state };
    })()`);
    return r.value || false;
  }, 3_000, 60);
  await sleep(500);
  ok(unitOnly?.turns === 12 && unitOnly?.ids === 0 && txReqs.length === 0,
     'a unit holding two prompts adopts no unit-level turnId (headings cannot be mis-attributed)',
     { unitOnly, reqs: txReqs.length });
  await c.evalJson(`(function(){
    document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_U2)});
    window.__testHarness.setupFiberVirtualTimeline({ totalTurns: 6, initialStart: 0, mountedCount: 2, turnIdOnUnitOnly: true });
    window.__zprism.wb.sync();
  })()`);
  const unitReq = await waitFor(async () => txReqs.filter((r) => r.session === SID_U2).pop() || false, 3_000, 50);
  const unitTurns = await c.evalJson('(function(){ return window.__zprism.wb.turns().length; })()');
  ok(unitTurns.value === 6 && unitReq?.n === 6 && /^msg_unit\d{4}$/.test(String(unitReq?.first)),
     'a single-prompt unit falls back to its own turnId so the directory still fills in',
     { turns: unitTurns.value, req: unitReq });
  await c.evalJson('window.__zprism.omni.setMeta(null)');
  txMode = 'ok';

  c.close();
} finally {
  if (c) try { c.close(); } catch {}
  try { process.kill(chrome.pid, 'SIGKILL'); } catch {}
  srv.close();
  await rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
