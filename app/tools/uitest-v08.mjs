#!/usr/bin/env node
// uitest-v08.mjs — drive the injected prism payload over CDP and verify the
// v0.8.0 omni deepening at the PAYLOAD level (viewer internals live in the
// offline omni-viewer-test.mjs; this suite covers what runs inside ZCode):
//   - wsRoot relative-link resolution (daemon-pushed workspace root →
//     absolute path in the viewer URL; dot-dot clamps; no-wsRoot fallback
//     keeps the raw relative path),
//   - meta() exposes baseUrl + wsRoot but never the token,
//   - panel open/close round-trip on the new stages (html sandbox smoke via
//     gateway hit counting),
//   - audio deck failure exits release their AudioContext on REAL Electron
//     (offline omni-viewer-test.mjs proves the same seam headlessly; this suite
//     proves the live half of 技术债 #7: the natural-undecodable error hint and
//     the wiring-catch release, which no CI job runs),
//   - unmount leaves nothing behind.
// Synthetic MOUSE events only (synthetic Escape trips the host interrupt
// shortcut — v0.4.4 lesson). Run while the daemon is PAUSED so its 60s meta
// push can't race the test meta; resume afterwards. Env: ZPRISM_TEST_PORT,
// ZPRISM_TEST_ROOT.
import { join } from 'node:path';
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';
import { readStampedBoot } from './boot-stamp.mjs';
import { OmniGateway } from '../omni.mjs';
import { renderWorkbenchHtml } from '../omni-workbench.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it08';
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
// live preconditions that are genuinely absent on this host are declared skips,
// never silent greens and never product reds (§2.7 ⑤) — and they stay visible in
// the summary line so lost coverage cannot hide behind a passing count.
const checkSkip = (name, reason) => {
  results.push({ name, ok: true, skip: true, detail: reason });
  console.log(`SKIP  ${name} (declared) — ${reason}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- fixtures + in-test gateway ------------------------------------------- */
const fxDir = mkdtempSync(join(tmpdir(), 'zprism-omni-v08-'));
mkdirSync(join(fxDir, 'src', 'app'), { recursive: true });
const fxRelFile = join(fxDir, 'src', 'app', 'omni.js');
const fxHtml = join(fxDir, 'site.html');
const fxTxt = join(fxDir, 'plain.txt');
writeFileSync(fxRelFile, 'export const v08 = true;\n');
writeFileSync(fxTxt, 'plain fixture\n');
writeFileSync(fxHtml, '<!doctype html><html><head><link rel="stylesheet" href="./style.css"></head><body><h1>live</h1><script src="./app.js"></script></body></html>');
writeFileSync(join(fxDir, 'style.css'), 'h1{color:teal}');
writeFileSync(join(fxDir, 'app.js'), 'document.title="ran"');

/* audio fixtures -------------------------------------------------------------
   tone.wav: 0.2s 16-bit mono 44.1k sine — the healthy control that proves the
   deck really plays on this host (otherwise "context released" could be green
   just because nothing ever ran).
   unknown-extensible.wav: RIFF WAVE_FORMAT_EXTENSIBLE with an unknown SubFormat
   GUID, which the engine rejects on its own — no injection, the natural failure
   path (技术债 #7). Byte-built so the suite stays dependency-free. */
function wavSine() {
  const sr = 44100, n = Math.floor(sr * 0.2), data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin(i / 24) * 12000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
function wavUnknownExtensible() {
  const b = [];
  const u32 = (v) => b.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255);
  const u16 = (v) => b.push(v & 255, (v >> 8) & 255);
  const tag = (s) => b.push(...[...s].map((ch) => ch.charCodeAt(0)));
  const guid = [0x01, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71, 0xde, 0xda, 3, 0];
  tag('RIFF'); u32(0); tag('WAVE'); tag('fmt '); u32(40);
  u16(0xfffe); u16(2); u32(44100); u32(176400); u16(4); u16(16);
  u16(22); u16(0); u32(guid.length); b.push(...guid);
  tag('data'); u32(1024); for (let i = 0; i < 1024; i++) b.push(i & 255);
  const len = b.length - 8;
  b[4] = len & 255; b[5] = (len >> 8) & 255; b[6] = (len >> 16) & 255; b[7] = (len >> 24) & 255;
  return Buffer.from(b);
}
const fxTone = join(fxDir, 'tone.wav');
const fxBadWav = join(fxDir, 'unknown-extensible.wav');
// a real mkv header (EBML) so the container branch is reached by extension, and
// the media element itself fails afterwards — either hint must offer 下载
const fxMkv = join(fxDir, 'clip.mkv');
writeFileSync(fxTone, wavSine());
writeFileSync(fxBadWav, wavUnknownExtensible());
writeFileSync(fxMkv, Buffer.concat([
  Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from([0x9f, 0x42, 0x86, 0x81, 0x01]),
  Buffer.alloc(64, 0xec),
]));

const gw = new OmniGateway({ workbenchRenderer: renderWorkbenchHtml });
const gwInfo = await gw.start();
let hitsMark = gwInfo.hits;

const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));
const ev = (expr) => c.evalJson(expr);
const BOOT = readStampedBoot(new URL('../payload/boot.js', import.meta.url));
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
// keep in sync with daemon.mjs UNMOUNT_SNIPPET (incl. the omni additions)
const UNMOUNT =
  '(function(){ try { delete window.__zprism; } catch (e) { window.__zprism = undefined; }' +
  "['zprism-theme-style','zprism-hud-style','zprism-hud','zprism-vial-style','zprism-vial','zprism-vial-pop','zprism-vial-dock','zprism-wb-style','zprism-wb-trigger','zprism-wb-outline'].forEach(function(id){var el=document.getElementById(id);if(el)el.remove();});" +
  "document.querySelectorAll('#zprism-omni-style').forEach(function(el){el.remove();});" +
  'try{if(window.CSS&&CSS.highlights){CSS.highlights.delete("zp-omni-url");CSS.highlights.delete("zp-omni-path");}}catch(e){}' +
  'document.querySelectorAll("[data-zprism-owned]").forEach(function(el){el.remove();});' +
  'document.querySelectorAll("diffs-container").forEach(function(h){var sr=h.shadowRoot;if(!sr)return;' +
  'sr.querySelectorAll("[data-zprism-owned]").forEach(function(el){el.remove();});' +
  'sr.querySelectorAll("pre.zp-wfold").forEach(function(p){p.classList.remove("zp-wfold");});' +
  'try{sr.adoptedStyleSheets=sr.adoptedStyleSheets.filter(function(s){return !s.__zprism;});}catch(e){}});' +
  '["data-zprism-folded","data-zprism-sticky","data-zprism-pulse","data-zp-omni-hover"].forEach(function(a){document.querySelectorAll("["+a+"]").forEach(function(el){el.removeAttribute(a);});});' +
  "document.getElementById('zp-omni-fixture')&&document.getElementById('zp-omni-fixture').remove();" +
  'document.documentElement.removeAttribute("data-zprism-theme"); })()';

const setMetaJs = (meta) =>
  `window.__zprism.omni.setMeta(${meta ? JSON.stringify(meta) : 'null'})`;
const leaseJs = (ttlMs = 90_000) => `window.__zprismTestLease = { owner: 'uitest-v08', until: Date.now() + ${ttlMs} }; 'leased'`;
const releaseLeaseJs = `try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; } 'released'`;

// fixture card: one plain relative link, one dot-dot link, one absolute path
const fixtureJs = `(function(){
  var old = document.getElementById('zp-omni-fixture'); if (old) old.remove();
  var fx = document.createElement('div');
  fx.id = 'zp-omni-fixture';
  fx.style.cssText = 'position:fixed;left:10px;bottom:120px;z-index:2147482000;max-width:none;' +
    'white-space:nowrap;width:max-content;' +
    'background:var(--color-panel,#18231d);color:var(--color-foreground,#d7e2dc);border:1px solid var(--color-border,#2b3b32);' +
    'border-radius:8px;padding:8px 12px;font-size:12px;font-family:ui-monospace,monospace';
  fx.textContent = 'v08 fixture: 改动 src/app/omni.js 后跑 ../../escape.md 之外再看 ${fxTxt.replace(/'/g, "\\'")}';
  var conv = document.querySelector('[data-testid="conversation"]') || document.body;
  conv.appendChild(fx);
  return fx.textContent.length;
})()`;

function rangeCenterJs(substr) {
  return `(function(){
  var fx = document.getElementById('zp-omni-fixture');
  if (!fx || !fx.firstChild) return null;
  var v = fx.firstChild.nodeValue;
  var i = v.indexOf(${JSON.stringify(substr)});
  if (i < 0) return null;
  var r = document.createRange();
  r.setStart(fx.firstChild, i);
  r.setEnd(fx.firstChild, i + ${JSON.stringify(substr)}.length);
  var rects = r.getClientRects();
  if (!rects.length) return null;
  var pick = rects[Math.min(1, rects.length - 1)];
  if (!pick.width) pick = rects[0];
  return { x: Math.round(pick.left + Math.min(pick.width / 2, 120)), y: Math.round(pick.top + pick.height / 2), rects: rects.length };
})()`;
}
const mouse = (x, y, type) => `(function(){
  var el = document.elementFromPoint(${x}, ${y}) || document.body;
  el.dispatchEvent(new MouseEvent('${type}', { bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y}, button: 0 }));
  return 'ok';
})()`;
const panelSrc = () => ev(
  '(function(){ var f = document.getElementById("zp-omni-frame"); return f ? f.src : null; })()',
);
const pollPanelSrc = async (substr, timeoutMs = 4000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await panelSrc();
    if (r.value && String(r.value).includes(substr)) return String(r.value);
    await sleep(150);
  }
  return String((await panelSrc()).value ?? '');
};
const waitQuiet = async (ms = 1200) => { await sleep(ms); };

/* ---- live audio-deck resource probe ----------------------------------------
   The gateway workbench frame is its own CDP target, so a pre-document script
   can wrap AudioContext there before the page builds its deck. Fault seam is
   deliberately the same shape as omni-viewer-test.mjs installAudioResourceProbe
   (any non-none mode forces decodeAudioData to reject → peaks absent → the
   play() handler takes the analyser-fallback wiring route; the mode name is the
   wiring step that throws), so the offline and live evidence are comparable.
   Counts are per tracked document: the navigate below creates each one. */
const WB_SRC = readFileSync(new URL('../omni-workbench.mjs', import.meta.url), 'utf8');
const AUDIO_ERR_HINT = (WB_SRC.match(
  /media\.addEventListener\('error', function \(\) \{\s*clearStage\(\);\s*hint\('([^']+)'\);/,
) || [])[1] || '';
// the pre-emptive container hint (VIDEO_CONTAINER_HINTS branch) is asserted by no
// suite at all and was only claimed in the ledger — pinned here from source too
const CONTAINER_HINT = (WB_SRC.match(
  /VIDEO_CONTAINER_HINTS\[[^\]]*\]\) \{\s*hint\('([^']+)'\);/,
) || [])[1] || '';

function audioResourceTracker() {
  var Native = window.AudioContext || window.webkitAudioContext;
  var mode = new URL(location.href).searchParams.get('audioFault') || 'none';
  var list = [];
  window.__zpAudio = {
    mode: mode,
    created: function () { return list.length; },
    running: function () {
      return list.filter(function (r) { return r.ac.state !== 'closed'; }).length;
    },
    snapshot: function () {
      return list.map(function (r) {
        return { kind: r.kind, injected: r.injected, naturalFail: r.naturalFail,
          closeCalls: r.closeCalls, closed: r.closed, state: r.ac.state };
      });
    },
    dom: function () {
      var stage = document.getElementById('wb-stage') || document.body;
      var text = String((stage && stage.textContent) || '').replace(/\s+/g, ' ');
      return { badge: (document.getElementById('wb-badge') || {}).textContent || null,
        audio: Boolean(document.querySelector('audio.wb-audio-ctl')),
        canvas: Boolean(document.querySelector('.wb-wave-canvas')),
        deck: Boolean(document.querySelector('.wb-media-deck')),
        text: text.slice(0, 200) };
    },
    play: function () {
      var a = document.querySelector('audio.wb-audio-ctl');
      if (!a) return 'no-audio-el';
      window.__zpPlayLog = { err: '', started: false };
      a.addEventListener('play', function () { window.__zpPlayLog.started = true; });
      a.play().catch(function (e) { window.__zpPlayLog.err = String((e && e.name) || e); });
      return 'called';
    },
  };
  if (!Native) return;
  function fault(rec, step) {
    if (mode !== step) return;
    rec.injected = step;
    throw new Error('uitest-v08 live fixture: ' + step);
  }
  function Tracked() {
    var ac = new Native();
    var rec = { kind: '', injected: '', naturalFail: '', closeCalls: 0, closed: 0, ac: ac };
    list.push(rec);
    var close = ac.close.bind(ac);
    ac.close = function () {
      rec.closeCalls++;
      return close().then(function () { rec.closed++; }, function () { rec.closed = -1; });
    };
    var decode = ac.decodeAudioData.bind(ac);
    ac.decodeAudioData = function (buf) {
      rec.kind = 'decode';
      if (mode !== 'none') {
        rec.injected = 'decode-reject';
        return Promise.reject(new Error('uitest-v08 live fixture: decode-reject'));
      }
      return decode(buf).then(function (a) { rec.decoded = true; return a; },
        function (e) { rec.naturalFail = String((e && e.name) || e); throw e; });
    };
    var src = ac.createMediaElementSource.bind(ac);
    ac.createMediaElementSource = function (m) {
      if (!rec.kind) rec.kind = 'play';
      fault(rec, 'source');
      var node = src(m);
      var an = ac.createAnalyser.bind(ac);
      ac.createAnalyser = function () { var a2 = an(); fault(rec, 'analyser'); return a2; };
      var nc = node.connect.bind(node);
      node.connect = function (dst) { fault(rec, 'source-connect'); return nc(dst); };
      return node;
    };
    return ac;
  }
  Tracked.prototype = Native.prototype;
  window.AudioContext = Tracked;
  window.webkitAudioContext = Tracked;
}
const audioTrackerJs = `(${audioResourceTracker.toString()})()`;

// one tracked document round: navigate → read DOM → real play() → read releases
async function audioRound(frame, file, fault, settleMs = 2600) {
  const url = `${gwInfo.baseUrl}/viewer?token=${gwInfo.token}`
    + `&path=${encodeURIComponent(file)}&kind=auto&audioFault=${fault}`;
  await frame.send('Page.navigate', { url });
  await sleep(settleMs);
  const domRaw = (await frame.evalJson(
    'window.__zpAudio ? JSON.stringify(window.__zpAudio.dom()) : "null"')).value;
  const play = (await frame.evalJson(
    'window.__zpAudio ? window.__zpAudio.play() : "no-tracker"')).value;
  await sleep(1800);
  const logRaw = (await frame.evalJson('JSON.stringify(window.__zpPlayLog || {})')).value;
  const resRaw = (await frame.evalJson(
    'window.__zpAudio ? JSON.stringify({mode:window.__zpAudio.mode,created:window.__zpAudio.created(),'
    + 'running:window.__zpAudio.running(),snap:window.__zpAudio.snapshot()}) : "null"')).value;
  const j = (v, fb) => (typeof v === 'string' && v !== 'null' ? JSON.parse(v) : fb);
  return { dom: j(domRaw, null), play, log: j(logRaw, {}), res: j(resRaw, null) };
}
// every context the document ever built must be natively closed, not merely
// "we called close()" — close() is async, so closed===closeCalls and state flips
const allReleased = (r) => Boolean(r && r.snap && r.snap.length
  && r.snap.every((s) => s.closeCalls >= 1 && s.closed === s.closeCalls && s.state === 'closed'));

let savedMetaRaw = null;
let savedData = null;

try {
  /* 0. acquire lease, snapshot live meta/data, reset to THIS suite's payload */
  await ev(leaseJs(240_000));
  const snapRes = await ev(`(function(){
    return JSON.stringify({
      metaRaw: localStorage.getItem('__zprism-omni-meta'),
      data: window.__zprism && window.__zprism.data ? window.__zprism.data : null
    });
  })()`);
  const snap = JSON.parse(snapRes.value);
  savedMetaRaw = snap.metaRaw;
  savedData = snap.data;

  await ev(setMetaJs(null));
  await ev(UNMOUNT);
  await waitQuiet();
  const bootRes = await ev(BOOT);
  check('fresh boot of payload ' + BOOT_VERSION, bootRes && !bootRes.error,
    bootRes && bootRes.error ? String(bootRes.error) : '');
  const v = await ev('window.__zprism && window.__zprism.version');
  check(`payload version is ${BOOT_VERSION}`, v.value === BOOT_VERSION, String(v.value ?? v.error));

  const apiR = await ev('(function(){ var o = window.__zprism.omni; return o && typeof o.configure === "function" && typeof o.setMeta === "function" && typeof o.meta === "function" && typeof o.open === "function" && o.panel && typeof o.panel.open === "function" && typeof o.panel.close === "function" ? "ok" : "missing"; })()');
  check('omni API surface intact', apiR.value === 'ok', String(apiR.value ?? apiR.error));

  /* 1. meta(): wsRoot flows through, token never leaks */
  await ev(setMetaJs({ baseUrl: gwInfo.baseUrl, token: gwInfo.token, wsRoot: fxDir }));
  const meta = await ev('window.__zprism.omni.meta()');
  check('meta() returns baseUrl + wsRoot', meta.value && meta.value.baseUrl === gwInfo.baseUrl
    && meta.value.wsRoot === fxDir, JSON.stringify(meta.value));
  check('meta() never exposes token', meta.value && meta.value.token === undefined,
    JSON.stringify(meta.value && Object.keys(meta.value)));

  /* 2. relative link resolves against wsRoot (API funnel) */
  await ev(fixtureJs);
  await waitQuiet();
  const openRel = await ev(`window.__zprism.omni.open('src/app/omni.js');'opened'`);
  const src1 = await pollPanelSrc(encodeURIComponent(fxRelFile));
  check('open(rel) → viewer URL carries wsRoot-resolved absolute path',
    src1.includes('/viewer?') && src1.includes(`path=${encodeURIComponent(fxRelFile)}`),
    src1.slice(0, 140));
  await ev('window.__zprism.omni.panel.close();"closed"');

  /* 3. dot-dot link: each '..' pops one level (fxDir sits two levels deep,
   * so ../../ lands in the grandparent dir — may point outside the root) */
  const up2Target = join(fxDir, '..', '..', 'escape.md');
  await ev(`window.__zprism.omni.open('../../escape.md');'opened'`);
  const src2 = await pollPanelSrc(encodeURIComponent(up2Target));
  check('open(../…) resolves each dot-dot level',
    src2.includes(`path=${encodeURIComponent(up2Target)}`),
    src2.slice(0, 160));
  await ev('window.__zprism.omni.panel.close();"closed"');

  /* 4. click-through on the plain relative link (caret hit-test funnel) */
  const pt = await ev(rangeCenterJs('src/app/omni.js'));
  check('fixture relative link visible + hit-testable', pt.value && pt.value.rects > 0,
    JSON.stringify(pt.value));
  if (pt.value) {
    await ev(mouse(pt.value.x, pt.value.y, 'mousedown'));
    await ev(mouse(pt.value.x, pt.value.y, 'mouseup'));
    await ev(mouse(pt.value.x, pt.value.y, 'click'));
    const src3 = await pollPanelSrc(encodeURIComponent(fxRelFile));
    check('click on relative link → panel opens resolved URL',
      src3.includes(`path=${encodeURIComponent(fxRelFile)}`), src3.slice(0, 140));
    await shot('v08-panel-relative');
    await ev('window.__zprism.omni.panel.close();"closed"');
  }

  /* 5. no-wsRoot fallback: raw relative path flows unchanged */
  await ev(setMetaJs({ baseUrl: gwInfo.baseUrl, token: gwInfo.token }));
  await ev(`window.__zprism.omni.open('src/app/omni.js');'opened'`);
  const src4 = await pollPanelSrc(encodeURIComponent('src/app/omni.js'));
  check('without wsRoot the raw relative path is passed through',
    src4.includes('path=src%2Fapp%2Fomni.js'), src4.slice(0, 140));
  await ev('window.__zprism.omni.panel.close();"closed"');

  /* 6. absolute path regression + html sandbox smoke via gateway hits */
  await ev(setMetaJs({ baseUrl: gwInfo.baseUrl, token: gwInfo.token, wsRoot: fxDir }));
  await ev(`window.__zprism.omni.open(${JSON.stringify(fxTxt)});'opened'`);
  const src5 = await pollPanelSrc(encodeURIComponent(fxTxt));
  check('absolute path opens unchanged', src5.includes(`path=${encodeURIComponent(fxTxt)}`),
    src5.slice(0, 140));
  await ev('window.__zprism.omni.panel.close();"closed"');
  hitsMark = gw.hits;
  await ev(`window.__zprism.omni.open(${JSON.stringify(fxHtml)});'opened'`);
  await sleep(2500);
  const htmlDelta = gw.hits - hitsMark;
  check('html viewer loads via panel (viewer+meta+assets hit the gateway)',
    htmlDelta >= 3, 'delta=' + htmlDelta);
  await shot('v08-panel-html');
  await ev('window.__zprism.omni.panel.close();"closed"');

  /* 6b. audio deck failure exits release their AudioContext on REAL Electron */
  check('media error hint pinned from workbench source (来源真, no hand-written copy)',
    Boolean(AUDIO_ERR_HINT), AUDIO_ERR_HINT || 'extraction failed — handler shape changed');
  await ev(`window.__zprism.omni.open(${JSON.stringify(fxTone)});'opened'`);
  let audioFt = null;
  const ft0 = Date.now();
  while (!audioFt && Date.now() - ft0 < 8000) {
    const tt = await listTargets(port);
    audioFt = tt.find((x) => x.type === 'iframe'
      && String(x.url || '').startsWith(gwInfo.baseUrl)
      && /\/viewer\?/.test(x.url || '') && x.webSocketDebuggerUrl) || null;
    if (!audioFt) await sleep(400);
  }
  if (!audioFt) {
    checkSkip('audio-deck live rounds', 'no gateway workbench iframe CDP target within 8s');
  } else {
    check('live workbench frame is its own CDP target (audio probe channel)', true,
      String(audioFt.url).replace(/token=[^&]+/, 'token=…').slice(0, 96));
    const fc = new CdpClient(audioFt.webSocketDebuggerUrl);
    await fc.connect();
    try {
      await fc.send('Page.enable');
      await fc.send('Page.addScriptToEvaluateOnNewDocument', { source: audioTrackerJs });
      const r1 = await audioRound(fc, fxTone, 'none');
      if (r1.log && r1.log.err === 'NotAllowedError') {
        checkSkip('audio-deck live rounds', 'live Electron blocked audio.play() (autoplay policy)');
      } else {
        const d1 = r1.dom || {}; const s1 = (r1.res && r1.res.snap) || [];
        check('audio deck mounts and real play() runs on live Electron',
          d1.deck === true && d1.audio === true && d1.canvas === true
          && r1.play === 'called' && r1.log.started === true,
          `deck=${d1.deck} audio=${d1.audio} canvas=${d1.canvas} play=${r1.play} started=${r1.log.started} err=${r1.log.err || '-'}`);
        check('healthy decode path releases its context (no happy-path leak)',
          s1.length === 1 && s1[0].kind === 'decode' && allReleased(r1.res)
          && r1.res.running === 0, JSON.stringify(r1.res));
        const r2 = await audioRound(fc, fxBadWav, 'none');
        const d2 = r2.dom || {}; const s2 = (r2.res && r2.res.snap) || [];
        check('natural undecodable container clears stage and shows the live error hint',
          Boolean(AUDIO_ERR_HINT) && d2.audio === false && d2.canvas === false
          && d2.deck === false && String(d2.text || '').includes(AUDIO_ERR_HINT)
          && s2.length === 1 && Boolean(s2[0].naturalFail),
          `deck=${d2.deck} naturalFail=${s2[0] ? s2[0].naturalFail : '-'} text="${String(d2.text || '').slice(0, 60)}"`);
        check('natural decode failure releases its context (技术债 #7 活体)',
          allReleased(r2.res) && r2.res.running === 0, JSON.stringify(r2.res));
        const r3 = await audioRound(fc, fxTone, 'source');
        const s3 = (r3.res && r3.res.snap) || [];
        check('wiring failure at createMediaElementSource releases both contexts',
          s3.some((s) => s.kind === 'play' && s.injected === 'source')
          && allReleased(r3.res) && r3.res.running === 0, JSON.stringify(r3.res));
        const r4 = await audioRound(fc, fxTone, 'analyser');
        const s4 = (r4.res && r4.res.snap) || [];
        check('wiring failure at createAnalyser releases both contexts',
          s4.some((s) => s.kind === 'play' && s.injected === 'analyser')
          && allReleased(r4.res) && r4.res.running === 0, JSON.stringify(r4.res));
        const r5 = await audioRound(fc, fxTone, 'source');
        check('replayed fault round does not accumulate contexts',
          r5.res && r5.res.created <= 2 && r5.res.running === 0 && allReleased(r5.res),
          JSON.stringify(r5.res));
        const r6 = await audioRound(fc, fxMkv, 'none');
        const d6 = r6.dom || {};
        const hint6 = String(d6.text || '');
        check('undecodable video container surfaces a live 下载 hint (技术债 #7 容器分支)',
          Boolean(CONTAINER_HINT) && /下载/.test(hint6)
          && (hint6.includes(AUDIO_ERR_HINT) || hint6.includes(CONTAINER_HINT)),
          `containerHintPinned=${Boolean(CONTAINER_HINT)} deck=${d6.deck} text="${hint6.slice(0, 64)}"`);
        check('video stage builds no AudioContext (container branch stays resource-free)',
          r6.res && r6.res.created === 0 && r6.res.running === 0, JSON.stringify(r6.res));
      }
    } finally {
      try { fc.close?.(); } catch {}
    }
  }
  await ev('window.__zprism.omni.panel.close();"closed"');
  await waitQuiet(600);

  /* 7. unmount leaves nothing behind */
  await ev(setMetaJs(null));
  await ev(UNMOUNT);
  await waitQuiet();
  const residue = await ev(`({
    panel: Boolean(document.getElementById('zprism-omni-panel')),
    menu: Boolean(document.getElementById('zprism-omni-menu')),
    styles: document.querySelectorAll('#zprism-omni-style').length,
    api: Boolean(window.__zprism && window.__zprism.omni),
    fx: Boolean(document.getElementById('zp-omni-fixture'))
  })`);
  check('unmount: panel/menu/styles/api/fixture all gone',
    residue.value && !residue.value.panel && !residue.value.menu
    && residue.value.styles === 0 && !residue.value.api && !residue.value.fx,
    JSON.stringify(residue.value));
} finally {
  // restore original production meta + HUD data and release test lease
  try {
    await ev(`(function(metaRaw, data){
      if (metaRaw === null) localStorage.removeItem('__zprism-omni-meta');
      else localStorage.setItem('__zprism-omni-meta', metaRaw);
      ${UNMOUNT};
      ${BOOT};
      if (data && window.__zprism && window.__zprism.setData) window.__zprism.setData(data);
      try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; }
      return 'restored';
    })(${JSON.stringify(savedMetaRaw)}, ${JSON.stringify(savedData)})`);
  } catch {}
  await ev(releaseLeaseJs).catch(() => {});
  await gw.stop();
  c.close();
}

const failed = results.filter((r) => !r.ok);
const skipped = results.filter((r) => r.skip).length;
const counted = results.length - skipped;
console.log(`\n${counted - failed.length}/${counted} pass${skipped ? ` (${skipped} declared SKIP)` : ''}`);
process.exit(failed.length ? 1 : 0);
