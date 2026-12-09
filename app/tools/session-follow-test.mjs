#!/usr/bin/env node
// session-follow-test.mjs — v0.11.0 session-following + v0.11.1 outline
// re-scoping verification (offline).
// Zero touch on production ZCode / live db. Two layers:
//   1. Payload behavior in Headless Chrome: boot.js reads the synthetic
//      pane's data-session-id, the stale-ctx guard drops cross-session
//      pushes, a DOM switch triggers the omni-gateway fast-path pull
//      (ctx/speed/wsRoot re-target), and an empty session renders the
//      dormant vial instead of another session's fill. v0.11.1: the
//      workbench outline follows the same session identity — the turn
//      registry clears on switch (a new session reusing the same row ids
//      must not shadow entries with the previous session's texts), an open
//      outline re-renders instead of keeping the stale list on screen, and
//      click-jump lands on the focused session's row.
//   2. Daemon fallback channel over a mock-CDP server: the 3s probe picks up
//      getSessionId(), a UI session switch logs "session switch detected"
//      and per-session setData payloads land within one tick — including
//      the empty-session snapshot (fixture sqlite, ZPRISM_USAGE_DB).
// WebSocket plumbing is a local minimal RFC-6455 copy of window-filter-test's
// (kept self-contained so suites stay isolated).
// Usage: node app/tools/session-follow-test.mjs
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { chmodSync, closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { CdpClient, listTargets } from '../cdp.mjs';
import { OmniGateway } from '../omni.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, makeMockZCodeApp, rmRf, waitForFixtureDocument, waitForPageTarget } from './find-chrome.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const DAEMON = join(APP_DIR, 'daemon.mjs');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const BOOT_VERSION = (BOOT_SRC.match(/PRISM_VERSION = '([^']+)'/) || [])[1] || '0';

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 15_000, stepMs = 100) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

const SID_A = 'sess_aaaaaaaa-1111-2222-3333-444444444444';
const SID_B = 'sess_bbbbbbbb-1111-2222-3333-444444444444';
const SID_C = 'sess_cccccccc-1111-2222-3333-444444444444';
const SID_E = 'sess_emptyaaa-1111-2222-3333-444444444444';

const ctxFor = (sid, tokens) => ({
  sessionId: sid, model: 'GLM-5.3-Flash', input: tokens - 500, output: 500,
  cacheRead: 0, cacheWrite: 0, tokens, capacity: 1_048_576, at: Date.now(), compacted: false,
});
const speedFor = (sid, tps) => ({
  sessionId: sid, sessionAvgTps: tps, lastTps: tps, lastTtftMs: 300,
  sampleCount: 3, subagentTokens: 0, subagentActive: false,
});
const PROVIDER_SNAPS = {
  [SID_A]: { ctx: ctxFor(SID_A, 500_000), speed: speedFor(SID_A, 80.1), wsRoot: '/tmp/ws-a' },
  [SID_B]: { ctx: ctxFor(SID_B, 900_000), speed: speedFor(SID_B, 40.2), wsRoot: '/tmp/ws-b' },
  [SID_E]: {
    ctx: { sessionId: SID_E, model: null, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, capacity: 0, at: null, compacted: false, empty: true },
    speed: { sessionId: SID_E, sessionAvgTps: null, lastTps: null, lastTtftMs: null, sampleCount: 0, subagentTokens: 0, subagentActive: false },
    wsRoot: '/tmp/ws-empty',
  },
};

/* ---- 1. payload behavior in headless Chrome ------------------------------ */
const chromePath = findChrome();
if (!chromePath && isCiEnvironment()) {
  ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(1);
}
if (chromePath) {
  console.log('1. payload session following (headless Chrome):');
  const profile = mkdtempSync(join(tmpdir(), 'zprism-sft-chrome-'));
  let portHttp = 0;
  const srv = createServer((req, res) => {
    const page = `<!doctype html><html class="dark"><body>
<div id="root"></div>
<div data-workspace-shell="true">
  <section data-workspace-conversation-frame="true">
    <div data-testid="v4-session-pane-workspace-main" data-session-id="${SID_A}" data-session-lifecycle="ready">
      <div data-testid="v4-timeline"></div>
      <div data-testid="v4-composer"></div>
      <!-- live host build renders the title testid EMPTY — the outline must
           not lean on it for session identity (v0.11.1 regression anchor) -->
      <div data-testid="v4-session-title"></div>
    </div>
  </section>
</div>
</body></html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(page);
  });
  // fast-path /session responses come from the real OmniGateway below, not
  // from this page server
  const gw = new OmniGateway({
    sessionProvider: async (sid) => {
      // delay SID_B so a stale in-flight pull response becomes observable
      if (sid === SID_B) await sleep(600);
      return PROVIDER_SNAPS[sid] || null;
    },
  });
  const gwInfo = await gw.start();
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => { portHttp = srv.address().port; r(); }));
  const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
    `http://127.0.0.1:${portHttp}/index.html?restoreSession=true&supportsSettings=true`,
  ]), { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  chrome.stderr.on('data', (c) => { stderr += c; });
  try {
    let cdpPort = 0;
    await waitFor(() => {
      const m = devToolsPortMatch(profile, stderr);
      if (m) { cdpPort = Number(m[1]); return true; }
      return false;
    }, 25_000, 100);
    const t = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${portHttp}` });
    if (!t) throw new Error(`no page target on cdp ${cdpPort} (stderr tail: ${stderr.slice(-200)})`);
    const c = new CdpClient(t.webSocketDebuggerUrl);
    await c.connect();
    // readyState hits 'complete' on the initial about:blank too — waiting on
    // it alone raced the real navigation and mounted boot.js into a document
    // the imminent page load then replaced (11/11 silent FAILs, 2026-12-02).
    // Gate on the served page's own marker instead.
    ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${portHttp}`, '[data-session-id]')), 'fixture document committed before boot injection');
    await c.evalJson(BOOT_SRC);

    const mounted = await c.evalJson(`({ ver: window.__zprism && window.__zprism.version, sid: window.__zprism && window.__zprism.getSessionId && window.__zprism.getSessionId() })`);
    ok(mounted.value?.ver === BOOT_VERSION && mounted.value?.sid === SID_A,
      'boot.js mounts and getSessionId() reads the pane session', mounted.value);

    await c.evalJson(`window.__zprism.omni.setMeta(${JSON.stringify({ baseUrl: gwInfo.baseUrl, token: gwInfo.token, wsRoot: '/tmp/stale' })})`);

    // stale-ctx guard: a push for another session must be dropped
    await c.evalJson(`window.__zprism.setData(${JSON.stringify({ quota: null, reset: null, usage: null, ctx: ctxFor(SID_B, 900_000), speed: speedFor(SID_B, 40.2), ts: Date.now() })})`);
    const afterStale = await c.evalJson(`({ ctx: window.__zprism.getContext(), speed: window.__zprism.getSpeed() })`);
    ok(afterStale.value?.ctx === null && afterStale.value?.speed === null,
      'setData with foreign-session ctx/speed is dropped by the guard', afterStale.value);
    // the guard must hold on the render path too: renderBody paints d.speed
    // directly, so a stale push would draw the foreign SPEED row even with
    // the module var protected
    const noSpeedRow = await c.evalJson(`({ row: !!document.getElementById('zp-speed') })`);
    ok(noSpeedRow.value && noSpeedRow.value.row === false,
      'stale push does not repaint the HUD SPEED row either', noSpeedRow.value);

    // focused-session push applies
    await c.evalJson(`window.__zprism.setData(${JSON.stringify({ quota: null, reset: null, usage: null, ctx: ctxFor(SID_A, 500_000), speed: speedFor(SID_A, 80.1), ts: Date.now() })})`);
    const afterOwn = await c.evalJson(`({
      sid: window.__zprism.getContext() && window.__zprism.getContext().sessionId,
      tokens: window.__zprism.getContext() && window.__zprism.getContext().tokens,
      speed: window.__zprism.getSpeed() && window.__zprism.getSpeed().sessionId,
      noExtVial: document.getElementById('zprism-vial') === null,
      ringPct: document.querySelector('#zp-vd-ring .zp-vd-pct') && document.querySelector('#zp-vd-ring .zp-vd-pct').textContent,
      vialTarget: window.__zprism.vial.state() && window.__zprism.vial.state().target,
    })`);
    ok(afterOwn.value?.sid === SID_A && afterOwn.value?.tokens === 500_000 && afterOwn.value?.speed === SID_A,
      'setData for the focused session applies (ctx + speed)', afterOwn.value);
    ok(afterOwn.value?.noExtVial && parseInt(afterOwn.value?.ringPct || '0', 10) > 40 && (afterOwn.value?.vialTarget || 0) > 0.4,
      'dock pill pct & vial target reflect the focused session fill (with no external mini vial)', afterOwn.value);

    // fast path: DOM switch → observer → /session pull
    const hitsBefore = gw.info().hits;
    await c.evalJson(`document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_B)})`);
    const pulled = await waitFor(async () => {
      const s = await c.evalJson(`({ sid: window.__zprism.getContext() && window.__zprism.getContext().sessionId, ws: window.__zprism.omni.meta() && window.__zprism.omni.meta().wsRoot })`);
      return s.value?.sid === SID_B && s.value?.ws === '/tmp/ws-b' ? s.value : false;
    }, 8_000);
    ok(Boolean(pulled), 'session switch pulls the new session snapshot via /session (fast path)', pulled);
    ok(gw.info().hits > hitsBefore, 'gateway served the switch pull', { before: hitsBefore, after: gw.info().hits });
    const spdAfter = await c.evalJson(`window.__zprism.getSpeed()`);
    ok(spdAfter.value?.sessionId === SID_B && spdAfter.value?.sessionAvgTps === 40.2,
      'speed re-targets with the switch', spdAfter.value);

    // empty session: dormant vial, not another session's fill
    await c.evalJson(`document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_E)})`);
    const emptied = await waitFor(async () => {
      const s = await c.evalJson(`({
        ctx: window.__zprism.getContext(),
        dotCls: (document.querySelector('#zp-vd-ring .zp-vd-dot') || {}).className || '',
        pct: (document.querySelector('#zp-vd-ring .zp-vd-pct') || {}).textContent || '',
        title: (document.getElementById('zp-vd-ring') || {}).title || '',
      })`);
      return s.value?.ctx?.empty === true && String(s.value?.dotCls || '').includes('empty') && s.value?.pct === '–' ? s.value : false;
    }, 8_000);
    ok(Boolean(emptied), 'switching to a brand-new session lands the empty snapshot with the dormant dock pill', emptied);
    const emptyState = await c.evalJson(`window.__zprism.vial.state()`);
    ok(emptyState.value?.target === 0, 'vial water target drains to 0 on empty session', emptyState.value);

    // guard still applies against the empty snapshot (foreign push dropped)
    await c.evalJson(`window.__zprism.setData(${JSON.stringify({ quota: null, reset: null, usage: null, ctx: ctxFor(SID_A, 500_000), speed: speedFor(SID_A, 80.1), ts: Date.now() })})`);
    const stillEmpty = await c.evalJson(`window.__zprism.getContext()`);
    ok(stillEmpty.value?.empty === true && stillEmpty.value?.sessionId === SID_E,
      'foreign-session push does not resurrect a fill over the empty snapshot', stillEmpty.value);

    // stale fast-path pull: a response for a session that is no longer
    // focused must never repaint — home-screen flip leaves no newer pull to
    // win the seq guard, so the live-DOM check is the only line of defense
    await c.evalJson(`document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_B)})`);
    await sleep(250); // debounced check fires pull#1 (provider delays 600ms)
    await c.evalJson(`document.querySelector('[data-session-id]').removeAttribute('data-session-id')`);
    await sleep(900); // pull#1 response lands here — must be discarded
    const homeCtx = await c.evalJson(`window.__zprism.getContext()`);
    ok(homeCtx.value && homeCtx.value.sessionId === SID_E && homeCtx.value.empty === true,
      'in-flight pull for a de-focused session does not repaint', homeCtx.value);

    // unsent brand-new draft session (data-session-id="draft", live ZCode
    // sentinel before first turn): renders dormant empty vial immediately
    // with ZERO gateway requests, drops foreign pushes, and recovers when
    // flipped to a real sess_* id
    await c.evalJson(`document.querySelector('[data-testid="v4-session-pane-workspace-main"]').setAttribute('data-session-id', ${JSON.stringify(SID_A)})`);
    await waitFor(async () => (await c.evalJson(`window.__zprism.getContext()?.sessionId`)).value === SID_A, 8_000);
    const hitsBeforeDraft = gw.info().hits;
    await c.evalJson(`document.querySelector('[data-testid="v4-session-pane-workspace-main"]').setAttribute('data-session-id', 'draft')`);
    const drafted = await waitFor(async () => {
      const s = await c.evalJson(`({
        sid: window.__zprism.getSessionId(),
        ctx: window.__zprism.getContext(),
        dotCls: (document.querySelector('#zp-vd-ring .zp-vd-dot') || {}).className || '',
        pct: (document.querySelector('#zp-vd-ring .zp-vd-pct') || {}).textContent || '',
        spRow: !!document.getElementById('zp-speed'),
      })`);
      return s.value?.sid === 'draft' && s.value?.ctx?.sessionId === 'draft' && s.value?.ctx?.empty === true && String(s.value?.dotCls || '').includes('empty') && s.value?.pct === '–' && s.value?.spRow === false;
    }, 8_000);
    ok(Boolean(drafted), 'switching to draft renders dormant empty vial and clears HUD speed', drafted);
    ok(gw.info().hits === hitsBeforeDraft, 'draft session makes zero /session gateway requests', { before: hitsBeforeDraft, after: gw.info().hits });
    await c.evalJson(`window.__zprism.setData(${JSON.stringify({ quota: null, reset: null, usage: null, ctx: ctxFor(SID_A, 500_000), speed: speedFor(SID_A, 80.1), ts: Date.now() })})`);
    const stillDraft = await c.evalJson(`window.__zprism.getContext()`);
    ok(stillDraft.value?.sessionId === 'draft' && stillDraft.value?.empty === true,
      'foreign-session push is dropped while focused on draft', stillDraft.value);

    // v0.11.1: the workbench outline follows the focused session. Live-app
    // regression (2026-12-02): identity keyed on the title testid's TEXT,
    // which the host renders empty → every session keyed '' → wbTurns never
    // cleared across switches; data-row-id is per-conversation, so the new
    // session reusing ids 1..n was silently shadowed by the previous
    // session's registered texts (mixed outline, jumps landing on foreign
    // rows). Rehearse exactly that: same row ids, different bubble texts.
    await c.evalJson(`document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_A)})`);
    await waitFor(async () => (await c.evalJson(`window.__zprism.getSessionId()`)).value === SID_A, 8_000);
    await c.evalJson(`(function(){
      var pane = document.querySelector('[data-session-id]');
      var conv = document.createElement('div');
      conv.setAttribute('data-testid', 'conversation');
      conv.id = 'zp-sft-conv';
      ['甲会话第一问', '甲会话第二问'].forEach(function (txt, i) {
        var row = document.createElement('div');
        row.setAttribute('data-testid', 'v4-row-' + (i + 1));
        row.setAttribute('data-row-id', String(i + 1));
        var bubble = document.createElement('div');
        bubble.setAttribute('data-v4-user-input-bubble', '');
        bubble.textContent = txt;
        row.appendChild(bubble);
        conv.appendChild(row);
      });
      pane.appendChild(conv);
      return true;
    })()`);
    const primedA = await waitFor(async () => {
      const s = await c.evalJson(`({ n: window.__zprism.wb.sync(), turns: window.__zprism.wb.turns() })`);
      return s.value?.n === 2 && s.value.turns[0]?.text === '甲会话第一问' ? s.value : false;
    }, 8_000);
    ok(Boolean(primedA), 'outline registry primes the focused session turns', primedA);
    await c.evalJson(`window.__zprism.wb.outline(true)`); // stays open across the switch
    const listedA = await c.evalJson(`(function(){
      var items = document.querySelectorAll('#zprism-wb-outline .zp-w-item');
      return { n: items.length, texts: Array.prototype.map.call(items, function (el) { return el.querySelector('.zp-w-t').textContent; }) };
    })()`);
    ok(listedA.value?.n === 2 && listedA.value.texts.join('|') === '甲会话第一问|甲会话第二问',
      'open outline lists the focused session turns', listedA.value);

    await c.evalJson(`(function(){
      document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_C)});
      var rows = document.querySelectorAll('#zp-sft-conv [data-row-id]');
      var texts = ['丙会话第一问', '丙会话第二问'];
      for (var i = 0; i < rows.length; i++) rows[i].querySelector('[data-v4-user-input-bubble]').textContent = texts[i];
      return true;
    })()`);
    const rescope = await waitFor(async () => {
      const s = await c.evalJson(`({ sid: window.__zprism.getSessionId(), turns: window.__zprism.wb.turns() })`);
      const t = s.value?.turns;
      return s.value?.sid === SID_C && t && t.length === 2 &&
        t[0].id === 1 && t[1].id === 2 &&
        t[0].text === '丙会话第一问' && t[1].text === '丙会话第二问' ? s.value : false;
    }, 8_000);
    ok(Boolean(rescope), 'switch clears the registry: reused row ids pick up the NEW session texts', rescope);
    const rerender = await waitFor(async () => {
      const s = await c.evalJson(`(function(){
        var pop = document.getElementById('zprism-wb-outline');
        if (!pop || pop.style.display !== 'block') return null;
        var items = pop.querySelectorAll('.zp-w-item');
        return { n: items.length, texts: Array.prototype.map.call(items, function (el) { return el.querySelector('.zp-w-t').textContent; }),
          count: document.getElementById('zp-w-count').textContent };
      })()`);
      return s.value && s.value.n === 2 && s.value.texts.join('|') === '丙会话第一问|丙会话第二问' ? s.value : false;
    }, 8_000);
    ok(Boolean(rerender), 'open outline re-renders on switch (stale list never stays on screen)', rerender);
    const jumped = await c.evalJson(`(function(){
      var hit = window.__zprism.wb.jumpTo(2);
      var bubble = document.querySelector('#zp-sft-conv [data-row-id="2"] [data-v4-user-input-bubble]');
      return { hit: hit, text: bubble ? bubble.textContent : null, pulsed: !!(bubble && bubble.hasAttribute('data-zprism-pulse')) };
    })()`);
    ok(jumped.value?.hit === true && jumped.value?.text === '丙会话第二问' && jumped.value?.pulsed === true,
      'click-jump lands on the focused session row matching the entry', jumped.value);
    await c.evalJson(`(function(){
      window.__zprism.wb.outline(false);
      var conv = document.getElementById('zp-sft-conv'); if (conv) conv.remove();
      document.querySelector('[data-session-id]').setAttribute('data-session-id', ${JSON.stringify(SID_B)});
      return true;
    })()`);

    // home screen: attribute gone → getSessionId null
    await c.evalJson(`document.querySelector('[data-testid="v4-session-pane-workspace-main"]').removeAttribute('data-session-id')`);
    await waitFor(async () => (await c.evalJson(`window.__zprism.getSessionId()`)).value === null, 5_000);
    const home = await c.evalJson(`window.__zprism.getSessionId()`);
    ok(home.value === null, 'attribute removed → getSessionId() null', home.value);
    c.close();
  } finally {
    try { process.kill(chrome.pid, 'SIGKILL'); } catch {}
    await gw.stop().catch(() => {});
    srv.close();
    await rmRf(profile);
  }
} else {
  console.log('SKIP payload headless Chrome section (Chrome not found; CI forbids this)');
}

/* ---- 2. daemon fallback channel over mock CDP ---------------------------- */
console.log('2. daemon per-session push (mock CDP + fixture sqlite):');

function decodeFrames(buf) {
  const msgs = [];
  let off = 0;
  while (off + 2 <= buf.length) {
    const b1 = buf[off];
    const b2 = buf[off + 1];
    const opcode = b1 & 0x0f;
    const masked = (b2 & 0x80) !== 0;
    let len = b2 & 0x7f;
    let p = off + 2;
    if (len === 126) {
      if (p + 2 > buf.length) break;
      len = buf.readUInt16BE(p);
      p += 2;
    } else if (len === 127) {
      if (p + 8 > buf.length) break;
      len = Number(buf.readBigUInt64BE(p));
      p += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (p + maskLen + len > buf.length) break;
    const mask = masked ? buf.subarray(p, p + 4) : null;
    p += maskLen;
    const payload = Buffer.alloc(len);
    for (let i = 0; i < len; i++) payload[i] = masked ? (buf[p + i] ^ mask[i & 3]) : buf[p + i];
    off = p + len;
    if (opcode === 8) msgs.push({ close: true });
    else if (opcode === 1) msgs.push({ text: payload.toString('utf8') });
  }
  return { msgs, rest: buf.subarray(off) };
}
function encodeTextFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let hdr;
  if (len < 126) hdr = Buffer.from([0x81, len]);
  else if (len < 65536) { hdr = Buffer.alloc(4); hdr[0] = 0x81; hdr[1] = 126; hdr.writeUInt16BE(len, 2); }
  else { hdr = Buffer.alloc(10); hdr[0] = 0x81; hdr[1] = 127; hdr.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([hdr, payload]);
}

{
  const root = mkdtempSync(join(tmpdir(), 'zprism-sft-daemon-'));
  const bin = join(root, 'Mock.app', 'Contents', 'MacOS');
  const sessionDir = join(root, 'session');
  const stateDir = join(root, 'state');
  mkdirSync(bin, { recursive: true });
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });

  // POSIX: shebang script named ZCode. Windows: node.exe copied to ZCode.exe
  // (Win32_Process reports the image name, not the script name).
  const mock = makeMockZCodeApp(bin, `
const { openSync } = require('node:fs');
const { join } = require('node:path');
process.title = 'ZCode';
const fd = openSync(join(process.env.ZPRISM_SESSION_DIR, 'lock-marker'), 'a');
setInterval(() => {}, 60000);
`);
  writeFileSync(join(root, 'v2-config.json'), JSON.stringify({ provider: { 'builtin:bigmodel-coding-plan': { options: { apiKey: 'dummy' } } } }));
  writeFileSync(join(root, 'config.json'), JSON.stringify({ paused: false, omniModule: 'off', mcpIframe: 'off' }));

  // fixture usage db: two sessions with distinct fills + one empty session
  const dbPath = join(root, 'usage.sqlite');
  const writer = new DatabaseSync(dbPath);
  writer.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT, time_updated INTEGER);
    CREATE TABLE session_runtime_presence (session_id TEXT PRIMARY KEY);
    CREATE TABLE model_usage (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, turn_id TEXT, query_source TEXT,
      provider_id TEXT, model_id TEXT, status TEXT, started_at INTEGER,
      first_token_at INTEGER, completed_at INTEGER, duration_ms INTEGER,
      time_to_first_token_ms INTEGER, input_tokens INTEGER, output_tokens INTEGER,
      reasoning_tokens INTEGER, cache_creation_input_tokens INTEGER, cache_read_input_tokens INTEGER
    );
  `);
  const BASE = Date.now() - 60_000;
  const ins = writer.prepare(`INSERT INTO model_usage (
    id, session_id, turn_id, query_source, provider_id, model_id, status,
    started_at, first_token_at, completed_at, duration_ms, time_to_first_token_ms,
    input_tokens, output_tokens, reasoning_tokens, cache_creation_input_tokens, cache_read_input_tokens
  ) VALUES (?, ?, ?, 'main_turn', 'prov', 'GLM-5.3-Flash', 'completed', ?, ?, ?, 600, 100, ?, ?, 0, 0, 0)`);
  ins.run('u1', SID_A, 't1', BASE - 10_000, BASE - 9_900, BASE - 9_400, 400_000, 4_000);
  ins.run('u2', SID_B, 't2', BASE - 5_000, BASE - 4_900, BASE - 4_400, 800_000, 2_000);
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, NULL, ?, ?)').run(SID_A, '/tmp/ws-a', BASE);
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, NULL, ?, ?)').run(SID_B, '/tmp/ws-b', BASE - 1000);
  writer.prepare('INSERT INTO session (id, parent_id, directory, time_updated) VALUES (?, NULL, ?, ?)').run(SID_E, '/tmp/ws-empty', BASE - 2000);

  const state = { sid: SID_A };
  const setDataPayloads = [];
  let activeTargets = [];
  let cdpPort = 0;

  const server = createServer((req, res) => {
    if (req.url === '/json/version') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ Browser: 'mock/1.0', webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort}/devtools/browser/mock` }));
      return;
    }
    if (req.url === '/json/list') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(activeTargets));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    /* Teardown SIGKILLs the daemon under test; the peer's RST (ECONNRESET on
     * Windows) must not surface as an unhandled 'error' event and crash the
     * suite after every assertion passed (seen on the v0.22.0 tagged commit). */
    socket.on('error', () => {});
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const { msgs, rest } = decodeFrames(buf);
      buf = rest;
      for (const m of msgs) {
        if (m.close) { socket.end(); return; }
        let msg;
        try { msg = JSON.parse(m.text); } catch { continue; }
        // method dispatch first: CDP result shapes are per-method (a Runtime
        // evaluate wraps in {result:{type,value}}, Page.* don't)
        let result = {};
        if (msg.method === 'Page.enable' || msg.method === 'Page.removeScriptToEvaluateOnNewDocument') {
          result = {};
        } else if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
          result = { identifier: '1' };
        } else if (msg.method === 'Runtime.evaluate') {
          const expr = msg.params?.expression || '';
          let value = undefined;
          // probe-object pattern BEFORE the getSessionId substring (the probe
          // itself contains getSessionId). P1 restructured the probe: it now
          // reads localStorage facts (linkTarget seed + bridge outbox) around
          // the __zprism ternary, so match on the linktarget probe marker.
          if (expr.includes('__zprism-omni-linktarget')) {
            value = { version: BOOT_VERSION, sid: state.sid, hasOmniMeta: false, theme: { theme: 'prism' }, box: 0, ltSet: true };
          } else if (expr.includes('PRISM_VERSION')) {
            value = undefined; // boot eval: mock page reports mounted via probe above
          } else if (expr.includes('window.__zprism.setData')) {
            // balanced-brace extraction: since P1 the setData part is followed
            // by omni/config pushes, so a greedy .* to the last ')' would
            // swallow them and fail JSON.parse
            const marker = 'window.__zprism.setData(';
            const start = expr.indexOf(marker);
            if (start >= 0 && expr[start + marker.length] === '{') {
              let from = start + marker.length;
              let depth = 0, end = -1, inStr = false, esc = false;
              for (let i = from; i < expr.length; i++) {
                const ch = expr[i];
                if (esc) { esc = false; continue; }
                if (ch === '\\') { esc = true; continue; }
                if (ch === '"') { inStr = !inStr; continue; }
                if (inStr) continue;
                if (ch === '{') depth++;
                else if (ch === '}') { depth--; if (!depth) { end = i + 1; break; } }
              }
              if (end > 0) {
                try { setDataPayloads.push(JSON.parse(expr.slice(from, end))); } catch {}
              }
            }
            value = undefined;
          } else if (expr.includes('__zprism-cfg-outbox')) {
            value = []; // bridge consume expr: nothing queued in the mock page
          } else if (expr.includes('getSessionId')) {
            value = state.sid;
          } else if (expr.includes('sandboxTheme')) {
            value = { theme: 'prism' };
          }
          result = { result: { type: typeof value, value } };
        }
        socket.write(encodeTextFrame(JSON.stringify({ id: msg.id, result })));
      }
    });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', () => { cdpPort = server.address().port; r(); }));
  const base = 'file:///Applications/ZCode.app/Contents/Resources/app.asar/out/renderer/index.html';
  activeTargets = [
    { id: 'main-1', type: 'page', url: `${base}?restoreSession=true&supportsSettings=true`, webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort}/page/main-1` },
  ];
  writeFileSync(join(sessionDir, 'DevToolsActivePort'), `${cdpPort}\n/devtools/browser/mock\n`);

  const mockApp = spawn(mock.command, [...mock.argsPrefix, '--remote-debugging-port=0'], {
    cwd: root,
    stdio: 'ignore',
    env: { ...process.env, ZPRISM_SESSION_DIR: sessionDir },
  });
  const logFile = join(root, 'daemon.log');
  const out = openSync(logFile, 'a');
  const daemon = spawn(process.execPath, [DAEMON], {
    cwd: root,
    stdio: ['ignore', out, out],
    env: {
      ...process.env,
      ZPRISM_APP_PATH: mock.appPath,
      ZPRISM_SESSION_DIR: sessionDir,
      ZPRISM_STATE_DIR: stateDir,
      ZPRISM_CONFIG: join(root, 'config.json'),
      ZPRISM_V2_CONFIG: join(root, 'v2-config.json'),
      ZPRISM_USAGE_DB: dbPath,
      ZPRISM_NO_RELAUNCH: '1',
    },
  });
  closeSync(out);

  try {
    const gotA = await waitFor(() => setDataPayloads.some((p) => p.ctx && p.ctx.sessionId === SID_A && p.ctx.tokens === 404_000), 30_000);
    ok(gotA, 'daemon pushes ctx scoped to the probe-read session (fallback channel)',
      setDataPayloads.map((p) => p.ctx && p.ctx.sessionId).join(','));

    state.sid = SID_B;
    const gotB = await waitFor(() => setDataPayloads.some((p) => p.ctx && p.ctx.sessionId === SID_B && p.ctx.tokens === 802_000), 30_000);
    ok(gotB, 'UI session switch re-targets the push within one tick', setDataPayloads.length);
    const sawSwitchLog = await waitFor(() => readFileSync(logFile, 'utf8').includes('session switch detected'), 8_000, 200);
    ok(sawSwitchLog, 'daemon logs the session switch', readFileSync(logFile, 'utf8').slice(-600));

    state.sid = SID_E;
    const gotE = await waitFor(() => setDataPayloads.some((p) => p.ctx && p.ctx.sessionId === SID_E && p.ctx.empty === true), 30_000);
    ok(gotE, 'empty fixture session pushes the empty snapshot (no cross-session fill)', '');

    const logTxt = readFileSync(logFile, 'utf8');
    ok(logTxt.includes('pushData') || logTxt.includes('pushLocalData') || logTxt.includes('re-targeting'),
      'daemon data plane alive throughout', logTxt.slice(-400));
  } finally {
    try { process.kill(daemon.pid, 'SIGKILL'); } catch {}
    try { process.kill(mockApp.pid, 'SIGKILL'); } catch {}
    server.close();
    try { writer.close(); } catch {}
    await rmRf(root);
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
