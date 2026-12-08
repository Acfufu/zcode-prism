#!/usr/bin/env node
// uitest-v06.mjs — drive the injected prism payload (v0.6) over CDP and
// verify the thought-subtitle layer against the LIVE renderer: synthetic
// reasoning ticker fixture in the conversation, in-test gateway with mock +
// stubbed-glm engines (zero external traffic), capture diff-append over a
// growing-stream window sequence, bilingual/immersive/off rendering, CJK
// skip (zero requests), dead-gateway give-up + recovery, API surface, and
// unmount→fresh-boot cleanliness (style uniqueness).
// Synthetic MOUSE events only, no synthetic Escape (fact 15). Acquires a
// short-lived in-memory page lease (`window.__zprismTestLease`) so the active
// production daemon skips 3s attach / 60s pushData ticks during the run
// without needing a manual pause or kickstart, and snapshots/restores all
// touched localStorage keys (omni meta, thought cache, mode/engine) so test
// stub traffic can neither be hijacked by the production gateway nor pollute
// the live profile. Page-side stats are cumulative for the session —
// assertions use deltas; gateway counters are per-run absolutes.
// Env: ZPRISM_TEST_PORT, ZPRISM_TEST_ROOT.
import { join } from 'node:path';
import { readFileSync, mkdirSync } from 'node:fs';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';
import { readStampedBoot } from './boot-stamp.mjs';
import { OmniGateway } from '../omni.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it06';
mkdirSync(join(rootDir, 'logs'), { recursive: true });
if (!port) { console.error('need ZPRISM_TEST_PORT'); process.exit(1); }

const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) { console.error('no renderer target'); process.exit(1); }
const page = pages[0];

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
const ev = (expr) => c.evalJson(expr);
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));
const BOOT = readStampedBoot(new URL('../payload/boot.js', import.meta.url));
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];

// UNMOUNT extracted from daemon.mjs so the copy can never drift
const daemonSrc = readFileSync(new URL('../daemon.mjs', import.meta.url), 'utf8');
const umMatch = /const UNMOUNT_SNIPPET =([\s\S]*?);\s*const PORT_FILE/.exec(daemonSrc);
if (!umMatch) { console.error('cannot extract UNMOUNT_SNIPPET from daemon.mjs'); process.exit(1); }
// parenthesize: the capture starts with a newline — bare `return \n '…'`
// would ASI-terminate into `return;` (undefined) and silently no-op
const UNMOUNT = new Function('return (' + umMatch[1].trim() + ')')();

/* ---- in-test gateway (mock + stubbed gtx/glm, zero external traffic) ------- */
const gtxCalls = [];
const glmCalls = [];
const stubFetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('translate_a/single')) {
    gtxCalls.push(u);
    let q = '';
    try {
      if (opts && opts.body) q = new URLSearchParams(String(opts.body)).get('q') || '';
      else q = decodeURIComponent(u.split('q=')[1] || '');
    } catch { q = 'decode-err'; }
    return { ok: true, status: 200, text: async () => JSON.stringify([[['MT译:' + q.slice(0, 48), 'src', null, null]]]) };
  }
  const sent = JSON.parse((opts && opts.body) || '{}');
  glmCalls.push(sent);
  return {
    ok: true, status: 200,
    json: async () => ({ choices: [{ message: { content: 'GLM译:' + (sent.messages ? sent.messages[1].content : '?') } }] }),
  };
};
const gw = new OmniGateway({ translate: { allowMock: true, glmApiKey: 'test-key', glmModel: 'glm-test', fetchImpl: stubFetch } });
const gwInfo = await gw.start();
const served = () => gw.thoughtStats.served;

const setMetaJs = (meta) => `window.__zprism.omni.setMeta(${meta ? JSON.stringify(meta) : 'null'})`;
const thGetJs = 'JSON.stringify(window.__zprism.thought.get())';
const thStatsJs = 'JSON.stringify(window.__zprism.thought.stats())';
const LS_KEYS = ['__zprism-omni-meta', '__zprism-thought-mode', '__zprism-thought-engine', '__zprism-thought-cache'];
const leaseJs = (ttlMs = 90_000) => `window.__zprismTestLease = { owner: 'uitest-v06', until: Date.now() + ${ttlMs} }; 'leased'`;
const releaseLeaseJs = `try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; } 'released'`;
const currentMetaBase = async () => {
  const r = await ev('window.__zprism && window.__zprism.omni && window.__zprism.omni.meta ? (window.__zprism.omni.meta() || {}).baseUrl || null : null');
  return r.value ?? null;
};
const statsDelta = (after, before, keys) => {
  const d = {};
  for (const k of keys) d[k] = (after[k] ?? 0) - (before[k] ?? 0);
  return d;
};

const FIXTURE_JS = `(function(){
  ['zp-th-fixture','zp-th-smoke','zp-th-dbg','zp-th-dbg2'].forEach(function(id){
    var old = document.getElementById(id); if (old) old.remove();
  });
  var conv = document.querySelector('[data-testid="conversation"]') || document.body;
  var fx = document.createElement('div');
  fx.id = 'zp-th-fixture';
  fx.setAttribute('data-slot', 'collapsible');
  fx.setAttribute('data-state', 'closed');
  fx.style.cssText = 'position:fixed;left:12px;bottom:180px;z-index:2147482000;max-width:none;' +
    'background:var(--color-panel,#18231d);color:var(--color-foreground,#d7e2dc);border:1px solid var(--color-border,#2b3b32);' +
    'border-radius:8px;padding:8px 12px;font-size:12px;font-family:ui-monospace,monospace';
  var trig = document.createElement('div');
  trig.setAttribute('data-slot', 'collapsible-trigger');
  var lab = document.createElement('span');
  lab.setAttribute('data-reasoning-label', '');
  lab.textContent = '正在思考';
  var tick = document.createElement('span');
  tick.setAttribute('data-reasoning-streaming-text', '');
  tick.id = 'zp-th-fx-ticker';
  trig.appendChild(lab); trig.appendChild(tick);
  fx.appendChild(trig);
  conv.appendChild(fx);
  return 'ok';
})()`;
const FEED_JS = `(function(t){
  var el = document.getElementById('zp-th-fx-ticker');
  if (!el) return 'gone';
  el.textContent = t;
  return 'fed';
})(%TEXT%)`;
const REMOVE_FX_JS = `(function(){
  var fx = document.getElementById('zp-th-fixture');
  if (fx) fx.remove();
  return 'removed';
})()`;
/* segment boundary the module can SEE: the tick loop must observe at least
 * one row-less pass, else thActive never flips and the next fixture continues
 * the old segment (give-up state would survive into it) */
async function endSegment() {
  await ev(REMOVE_FX_JS);
  await sleep(600);
}

/* A mid-run hazard: the host can remount the current turn's (frozen) real
 * reasoning ticker, and the module reads the FIRST ticker in DOM order —
 * the real row precedes our appended fixture. Wait out any foreign ticker
 * before feeding; fail loudly with its text if one persists. */
async function ensureQuiet(label) {
  for (let i = 0; i < 40; i++) {
    const r = await ev(`(function(){
      var all = document.querySelectorAll('[data-reasoning-streaming-text]');
      for (var i = 0; i < all.length; i++) if (!all[i].closest('#zp-th-fixture')) {
        return JSON.stringify({ foreign: true, head: String(all[i].textContent || '').slice(0, 50) });
      }
      return JSON.stringify({ foreign: false });
    })()`);
    const j = JSON.parse(r.value);
    if (!j.foreign) return true;
    await sleep(500);
  }
  check(`foreign ticker cleared (${label})`, false, 'a real reasoning ticker stays mounted and shadows the fixture');
  return false;
}

/* growing-stream window emulation: window END advances with the stream,
 * width oscillates — same-endpoint suffix windows would never overlap under
 * the diff-append rule. Nonce defeats the LS translation cache across runs. */
const NONCE = Date.now().toString(36) + Math.random().toString(36).slice(2, 6); // per-run unique: LS cache must never serve a rerun
/* nonce inside EVERY sentence: chunks cut at sentence boundaries, so a
 * tail-only nonce would leave the head chunks byte-identical across runs —
 * LS cache hits, request counters frozen at zero */
const mkPara = (tag) => `The parser walks the token stream [${NONCE}${tag}] and resolves each import path against the workspace root. `;
const STREAM = mkPara('a') + mkPara('b').replace('parser', 'walker') + mkPara('c').replace('parser', 'builder');
const WINDOWS = [STREAM.slice(0, 60), STREAM.slice(0, 130), STREAM.slice(30, 200), STREAM.slice(110, 280)];

let lsSnap = null;
let savedData = null;
let savedPrefs = null;
const restoreProfile = async () => {
  try { await ev(REMOVE_FX_JS); } catch {}
  if (lsSnap) {
    try {
      await ev(`(function(snap, data){
        for (var k in snap) {
          if (snap[k] === null) localStorage.removeItem(k);
          else localStorage.setItem(k, snap[k]);
        }
        ${UNMOUNT};
        ${BOOT};
        if (data && window.__zprism && window.__zprism.setData) window.__zprism.setData(data);
        return 'restored';
      })(${JSON.stringify(lsSnap)}, ${JSON.stringify(savedData)})`);
    } catch {}
  }
  try { await ev(releaseLeaseJs); } catch {}
};

try {
  /* 0. acquire lease, snapshot live profile LS/prefs, atomic UNMOUNT+LS-isolate+BOOT */
  await ev(leaseJs(90_000));
  const ver = await ev('window.__zprism && window.__zprism.version');
  check('payload is ' + BOOT_VERSION, ver.value === BOOT_VERSION, String(ver.value));
  const snapRes = await ev(`(function(keys){
    var ls = {};
    for (var i = 0; i < keys.length; i++) ls[keys[i]] = localStorage.getItem(keys[i]);
    var t = window.__zprism && window.__zprism.thought ? window.__zprism.thought.get() : null;
    var data = window.__zprism && window.__zprism.data ? window.__zprism.data : null;
    return JSON.stringify({
      ls: ls,
      prefs: t ? { mode: t.mode, engine: t.engine } : null,
      data: data
    });
  })(${JSON.stringify(LS_KEYS)})`);
  const snapParsed = JSON.parse(snapRes.value);
  lsSnap = snapParsed.ls;
  savedData = snapParsed.data;
  savedPrefs = snapParsed.prefs;

  // Atomic UNMOUNT + seed stub meta & isolated empty thought cache + BOOT in one
  // JS turn so the freshly booted closure never sees the production gateway meta
  // or pollutes the production thought translation cache.
  await ev(`(function(meta){
    ${UNMOUNT};
    localStorage.setItem('__zprism-omni-meta', JSON.stringify(meta));
    localStorage.setItem('__zprism-thought-cache', '{}');
    ${BOOT};
    return 'isolated-boot';
  })(${JSON.stringify({ baseUrl: gwInfo.baseUrl, token: gwInfo.token })})`);
  await ev('window.__zprism.thought.set({ mode: "bilingual", engine: "mt" })');
  const api = await ev(`(function(){ var t = window.__zprism.thought; return t && typeof t.get === 'function' && typeof t.set === 'function' && typeof t.cycle === 'function' && typeof t.setEngine === 'function' && typeof t.stats === 'function' && typeof t.scan === 'function' ? 'ok' : 'missing'; })()`);
  check('thought API surface (fresh boot)', api.value === 'ok', String(api.value));
  const pinned0 = await currentMetaBase();
  check('stub gateway meta pinned (isolated from prod daemon)', pinned0 === gwInfo.baseUrl, `want=${gwInfo.baseUrl} got=${pinned0}`);
  const base0 = JSON.parse((await ev(thStatsJs)).value);

  /* 1. bad values rejected */
  const badSet = JSON.parse((await ev('JSON.stringify(window.__zprism.thought.set({ mode: "nonsense", engine: "hack" }))')).value);
  check('bad set values rejected', badSet.mode === 'bilingual' && badSet.engine === 'mt', JSON.stringify(badSet));

  /* 2. capture: growing-window feeds → requests + bilingual subtitle */
  if (await ensureQuiet('pre-capture')) {
    await ev(leaseJs(90_000));
    await ev(FIXTURE_JS);
    await sleep(600); // one tick sees the empty ticker (segment start)
    const servedBefore = served();
    for (const w of WINDOWS) {
      await ev(FEED_JS.replace('%TEXT%', JSON.stringify(w)));
      await sleep(430); // ≥ one 350ms tick per window
    }
    await sleep(1300); // idle flush (900ms past last growth) + round trip
    const st1 = JSON.parse((await ev(thStatsJs)).value);
    const d1 = statsDelta(st1, base0, ['req', 'chars', 'fails']);
    const meta1 = await currentMetaBase();
    check('ticker growth produced translation requests', served() > servedBefore && d1.req > 0, `gw ${servedBefore}→${served()} page reqΔ${d1.req} charsΔ${d1.chars} failsΔ${d1.fails} meta=${meta1}`);
    check('no duplicate capture (chars ≈ captured window)', d1.chars >= 150 && d1.chars <= 340, 'charsΔ=' + d1.chars);
    const g1 = JSON.parse((await ev(thGetJs)).value);
    check('segment active + lines present', g1.active === true && g1.lines > 0, JSON.stringify(g1));
    const subVisible = await ev(`(function(){ var s = document.getElementById('zprism-thought-sub'); return s && s.style.display === 'block' && s.classList.contains('show') ? 'visible' : 'hidden'; })()`);
    check('subtitle overlay visible', subVisible.value === 'visible', String(subVisible.value));
    const zhText = await ev(`(function(){ var s = document.getElementById('zprism-thought-sub'); return s ? s.querySelector('.zp-th-zh').textContent.slice(0, 80) : ''; })()`);
    check('translated content carries mock prefix', /译:/.test(String(zhText.value)), String(zhText.value));
    const origText = await ev(`(function(){ var s = document.getElementById('zprism-thought-sub'); return s ? s.querySelector('.zp-th-orig').textContent.slice(0, 200) : ''; })()`);
    check('bilingual shows original ticker line', String(origText.value).includes('builder'), String(origText.value).slice(0, 60));
    await shot('v06-subtitle-bilingual');
  }

  /* 3. immersive hides the original line */
  await ev('window.__zprism.thought.set({ mode: "immersive" })');
  await sleep(450);
  const imm = await ev(`(function(){ var s = document.getElementById('zprism-thought-sub'); return s ? { d: s.querySelector('.zp-th-orig').style.display, show: s.classList.contains('show') } : null; })()`);
  check('immersive hides original line', imm.value && imm.value.d === 'none' && imm.value.show === true, JSON.stringify(imm.value));
  await shot('v06-subtitle-immersive');

  /* 4. segment end → flush any remainder + fade (queue drains) */
  await ev(REMOVE_FX_JS);
  await sleep(1900);
  const afterEnd = await ev(`(function(){ var s = document.getElementById('zprism-thought-sub'); return !s || s.style.display === 'none' || !s.classList.contains('show') ? 'faded' : 'stuck'; })()`);
  check('segment end fades subtitle', afterEnd.value === 'faded', String(afterEnd.value));
  const drained = JSON.parse((await ev(thGetJs)).value);
  check('segment end drains the queue', drained.queued === 0 && drained.busy === false, JSON.stringify(drained));

  /* 5. CJK skip: zero requests for Chinese thinking */
  if (await ensureQuiet('pre-cjk')) {
    const servedCjk0 = served();
    const stCjk0 = JSON.parse((await ev(thStatsJs)).value);
    await ev(FIXTURE_JS);
    await sleep(500);
    await ev(FEED_JS.replace('%TEXT%', JSON.stringify('解析器遍历令牌流,把每个导入路径解析到工作区根目录再重写依赖图。')));
    await sleep(1300);
    await endSegment();
    const stCjk1 = JSON.parse((await ev(thStatsJs)).value);
    check('CJK thinking triggers zero requests', served() === servedCjk0 && stCjk1.req === stCjk0.req, `gwΔ${served() - servedCjk0} reqΔ${stCjk1.req - stCjk0.req}`);
  }

  /* 6. GLM engine end-to-end (stubbed upstream) */
  if (await ensureQuiet('pre-glm')) {
    await ev('window.__zprism.thought.set({ engine: "glm", mode: "bilingual" })');
    await ev(FIXTURE_JS);
    await sleep(500);
    glmCalls.length = 0;
    const stGlm0 = JSON.parse((await ev(thStatsJs)).value);
    await ev(FEED_JS.replace('%TEXT%', JSON.stringify(STREAM.slice(0, 150))));
    await sleep(1500);
    await endSegment();
    const stGlm1 = JSON.parse((await ev(thStatsJs)).value);
    const glmZh = await ev(`(function(){ var s = document.getElementById('zprism-thought-sub'); return s ? s.querySelector('.zp-th-zh').textContent.slice(0, 60) : ''; })()`);
    check('glm engine translates via stub', stGlm1.req > stGlm0.req && /GLM译:/.test(String(glmZh.value)), `reqΔ${stGlm1.req - stGlm0.req} zh=${String(glmZh.value).slice(0, 40)}`);
    check('glm request carries thinking-disabled', glmCalls.length > 0 && glmCalls.every((b) => b.thinking && b.thinking.type === 'disabled'), 'glmCalls=' + glmCalls.length);
    await ev('window.__zprism.thought.set({ engine: "mt" })');
  }

  /* 7. dead gateway: failures accumulate then give up without a crash */
  if (await ensureQuiet('pre-dead')) {
    await ev(leaseJs(90_000));
    const gwDead = new OmniGateway({ translate: { allowMock: true } });
    const deadInfo = await gwDead.start();
    const deadUrl = deadInfo.baseUrl;
    await gwDead.stop();
    await ev(setMetaJs({ baseUrl: deadUrl, token: deadInfo.token }));
    await ev(FIXTURE_JS);
    await sleep(500);
    await ev(FEED_JS.replace('%TEXT%', JSON.stringify(STREAM.slice(0, 180))));
    await sleep(9500); // 4 attempts × ~2s backoff
    await endSegment();
    const stDead = JSON.parse((await ev(thStatsJs)).value);
    const deadMetaAfter = await currentMetaBase();
    check('dead gateway → give-up after retry streak', stDead.fails >= 3 && deadMetaAfter === deadUrl, JSON.stringify({ fails: stDead.fails, lastError: stDead.lastError, meta: deadMetaAfter, want: deadUrl }));
    const aliveAfterDead = await ev('window.__zprism.thought.get().busy');
    check('page survives dead gateway (not stuck busy)', aliveAfterDead.value === false, String(aliveAfterDead.value));
  }

  /* 8. restore meta: fresh segment recovers (give-up resets on segment start) */
  if (await ensureQuiet('pre-recover')) {
    await ev(setMetaJs({ baseUrl: gwInfo.baseUrl, token: gwInfo.token }));
    await ev(FIXTURE_JS);
    await sleep(500);
    await ev(FEED_JS.replace('%TEXT%', JSON.stringify(STREAM.slice(40, 190))));
    let recovered = '';
    let diag = {};
    for (let i = 0; i < 12; i++) { // poll ≤4s — mock is instant, this is pure lateness
      recovered = String((await ev(`(function(){ var s = document.getElementById('zprism-thought-sub'); return s ? s.querySelector('.zp-th-zh').textContent.slice(0, 40) : ''; })()`)).value);
      if (/译:/.test(recovered)) break;
      diag = JSON.parse((await ev(`(function(){ return JSON.stringify({ g: window.__zprism.thought.get(), e: window.__zprism.thought.stats().lastError }); })()`)).value);
      await sleep(350);
    }
    await ev(REMOVE_FX_JS);
    check('recovers after gateway returns', /译:/.test(recovered), recovered + ' · ' + JSON.stringify(diag));
  }

  /* 9. mode off hides immediately */
  await ev('window.__zprism.thought.set({ mode: "off" })');
  await sleep(400);
  const offState = await ev(`(function(){ var s = document.getElementById('zprism-thought-sub'); return !s || s.style.display === 'none' || !s.classList.contains('show') ? 'hidden' : 'visible'; })()`);
  check('mode off hides subtitle', offState.value === 'hidden', String(offState.value));

  /* 10. unmount sweeps; fresh boot rebuilds exactly one style + subtitle */
  await ev(FIXTURE_JS);
  await sleep(300);
  await ev(UNMOUNT);
  const swept = await ev(`(function(){ return JSON.stringify({
    styles: document.querySelectorAll('#zprism-thought-style').length,
    subs: document.querySelectorAll('#zprism-thought-sub').length,
    fixtures: document.querySelectorAll('#zp-th-fixture').length
  }); })()`);
  const sw = JSON.parse(swept.value);
  check('unmount sweeps style + subtitle (fixture kept)', sw.styles === 0 && sw.subs === 0 && sw.fixtures === 1, JSON.stringify(sw));
  await ev(BOOT);
  const reboots = await ev(`(function(){ return JSON.stringify({
    styles: document.querySelectorAll('#zprism-thought-style').length,
    sub: !!document.getElementById('zprism-thought-sub'),
    ver: window.__zprism.version
  }); })()`);
  const rb = JSON.parse(reboots.value);
  check('fresh boot rebuilds exactly one style + subtitle', rb.styles === 1 && rb.sub === true && rb.ver === BOOT_VERSION, JSON.stringify(rb));

  /* 11. post-boot tick loop alive */
  const staleTick = await ev(`(function(){ var r = window.__zprism.thought.scan(); return r && typeof r.mode === 'string' ? 'alive' : 'dead'; })()`);
  check('post-boot tick loop alive', staleTick.value === 'alive', String(staleTick.value));
  await shot('v06-final');

  /* cleanup: restore live profile LS keys (meta, cache, prefs), release lease */
  await restoreProfile();
  const postClean = JSON.parse((await ev(`(function(nonce){
    var s = document.getElementById('zprism-thought-sub');
    var subVis = s && s.style.display === 'block' && s.classList.contains('show') ? 'visible' : 'hidden';
    var cacheRaw = localStorage.getItem('__zprism-thought-cache') || '';
    var metaRaw = localStorage.getItem('__zprism-omni-meta');
    var t = window.__zprism && window.__zprism.thought ? window.__zprism.thought.get() : null;
    return JSON.stringify({
      subVis: subVis,
      fixtureGone: !document.getElementById('zp-th-fixture'),
      nonceResidue: cacheRaw.indexOf(nonce) >= 0,
      metaRaw: metaRaw,
      prefs: t ? { mode: t.mode, engine: t.engine } : null,
      leaseCleared: !window.__zprismTestLease
    });
  })(${JSON.stringify(NONCE)})`)).value);
  const prefsOk = !savedPrefs || (postClean.prefs && postClean.prefs.mode === savedPrefs.mode && postClean.prefs.engine === savedPrefs.engine);
  const metaOk = postClean.metaRaw === lsSnap['__zprism-omni-meta'];
  check('cleanup: fixture removed, prefs restored, subtitle hidden', postClean.fixtureGone && postClean.subVis === 'hidden' && prefsOk, JSON.stringify({ subVis: postClean.subVis, prefs: postClean.prefs, wantPrefs: savedPrefs }));
  check('cleanup: LS thought cache & omni meta restored (zero residue)', !postClean.nonceResidue && metaOk && postClean.leaseCleared, JSON.stringify({ nonceResidue: postClean.nonceResidue, metaOk, leaseCleared: postClean.leaseCleared }));
} catch (e) {
  check('suite crashed', false, String(e && e.stack || e));
  await restoreProfile();
} finally {
  await ev(releaseLeaseJs).catch(() => {});
  await gw.stop();
  c.close();
}

const fails = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - fails}/${results.length} pass`);
process.exit(fails ? 1 : 0);
