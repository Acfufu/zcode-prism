#!/usr/bin/env node
// omni-viewer-test.mjs — headless-Chrome suite for the v0.8 workbench stages:
// audio waveform deck, video frame-step/A-B deck, font specimen, html sandbox
// preview. Spins its own Chrome (no ZCode app) against a real OmniGateway,
// real fixtures (synthesized wav, MediaRecorder webm, system ttf, html site).
// Usage: node tools/omni-viewer-test.mjs [--keep] [--evidence <dir>]
import { OmniGateway } from '../omni.mjs';
import { renderWorkbenchHtml } from '../omni-workbench.mjs';
import { CdpClient, listTargets, getBrowserWsUrl } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, rmRf, waitForPageTarget } from './find-chrome.mjs';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const keep = process.argv.includes('--keep');
const evIdx = process.argv.indexOf('--evidence');
const evidenceDir = evIdx >= 0 ? process.argv[evIdx + 1] : null;
const root = mkdtempSync(join(tmpdir(), 'zprism-viewer-test-'));

let pass = 0;
let fail = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''}`); }
}

async function until(fn, { ms = 10_000, every = 150, label = '', diag = null } = {}) {
  const t0 = Date.now();
  let last;
  let err = null;
  while (Date.now() - t0 < ms) {
    try { last = await fn(); err = null; } catch (e) { err = e; }
    if (last) return last;
    await new Promise((r) => setTimeout(r, every));
  }
  /* A timeout here can no longer be a bare sentence (LESSONS #27, app/tools
   * AGENTS §1.2): the mount waits below carry a page self-report. It runs on the
   * failure path only and cannot mask the original error. */
  let extra = err ? ' :: ' + err.message : '';
  if (diag) {
    try { extra += ' :: ' + JSON.stringify(await diag()); } catch (e) { extra += ' :: diag unavailable: ' + e.message; }
  }
  throw new Error(`timeout waiting for ${label}${extra}`);
}

/* ---- fixtures ------------------------------------------------------------ */

function makeWav() {
  const sr = 22_050;
  const secs = 2;
  const n = sr * secs;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    // sweeping sine under a slow AM envelope → peak buckets visibly vary
    const f = 220 + 440 * (t / secs);
    const env = 0.25 + 0.75 * Math.abs(Math.sin(t * Math.PI * 1.4));
    const v = Math.sin(2 * Math.PI * f * t) * env * 0.8;
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), 44 + i * 2);
  }
  return buf;
}
writeFileSync(join(root, 'sample.wav'), makeWav());
writeFileSync(join(root, 'sample.csv'), bytes('id,val\n1,a\n2,b\n'));

const site = join(root, 'site');
mkdirSync(site);
writeFileSync(join(site, 'index.html'), Buffer.from(
  '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="./style.css">' +
  '</head><body><h1 id="t">sandbox live</h1><img src="./a.png" alt=""><script src="./app.js"></script></body></html>'));
writeFileSync(join(site, 'style.css'), Buffer.from('h1{color:#0f766e}'));
writeFileSync(join(site, 'app.js'), Buffer.from(
  "document.documentElement.setAttribute('data-appjs','1');fetch('./beacon.txt').catch(function(){});"));
writeFileSync(join(site, 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]));
writeFileSync(join(site, 'beacon.txt'), Buffer.from('b'));

const FONT_CANDIDATES = [
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/System/Library/Fonts/SFNS.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
];
const fontSrc = FONT_CANDIDATES.find((p) => existsSync(p));
if (!fontSrc) { console.error('no system ttf found for font fixture'); process.exit(1); }
copyFileSync(fontSrc, join(root, 'sample.ttf'));

function bytes(s) { return Buffer.from(s, 'utf8'); }

/* ---- chrome & gateway boot ------------------------------------------------ */

const chromePath = findChrome();
if (!chromePath) { console.error('no Chrome/Chromium binary found'); process.exit(1); }
const profile = mkdtempSync(join(tmpdir(), 'zprism-viewer-chrome-'));
const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
  '--autoplay-policy=no-user-gesture-required',
  'about:blank',
]), { stdio: ['ignore', 'ignore', 'pipe'] });
let chromeExited = new Promise((r) => chrome.once('exit', r));
let stderrAll = '';
chrome.stderr.on('data', (chunk) => { stderrAll += chunk; });

const wsPort = await until(() => {
  const m = devToolsPortMatch(profile, stderrAll);
  return m ? Number(m[1]) : null;
}, { ms: 25_000, label: 'chrome DevTools port' });
const cdpPort = wsPort;

const gw = new OmniGateway({ workbenchRenderer: (ctx) => {
  const html = renderWorkbenchHtml(ctx);
  // Observe closure references without replacing native WebAudio or media behavior.
  const anchor = '  var timeBuf = null;';
  if (html.split(anchor).length !== 2) throw new Error('audio graph probe anchor is not unique');
  return html.replace(anchor, anchor + `
  window.__audioGraph = function () {
    return { context: audioCtx !== null, analyser: analyser !== null,
      buffer: timeBuf !== null, wired: liveWired, raf: rafId !== 0 };
  };`);
} });
const info = await gw.start();
const base = info.baseUrl;
const tok = info.token;
console.log(`gateway ${base} · chrome cdp ${cdpPort} · fixtures ${root}`);

const page = await waitForPageTarget(listTargets, cdpPort);
if (!page) { console.error('no page target'); chrome.kill('SIGKILL'); process.exit(1); }
const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();

// The 存帧PNG button synthesizes an <a download> click; without a download
// policy headless Chrome falls back to the user's ~/Downloads (seen live
// 2026-12-04 as frame-00-00-3xx.png litter). Pin downloads to the fixture
// temp dir via a browser-level session (page-level needs a browser ws).
const downloadsDir = join(root, 'downloads');
mkdirSync(downloadsDir, { recursive: true });
const browser = new CdpClient(await getBrowserWsUrl(cdpPort));
await browser.connect();
await browser.send('Browser.setDownloadBehavior', {
  behavior: 'allow',
  downloadPath: downloadsDir,
  eventsEnabled: false,
});

async function ev(expr, label) {
  const res = await c.evalJson(`JSON.stringify((${expr})||null)`);
  if (res.error) throw new Error(`eval ${label || ''}: ${res.error}`);
  return res.value == null ? null : JSON.parse(res.value);
}
/* One-shot self-report of the viewer page, read only after a wait gives up: which
 * document is attached, which media surface really mounted, what the fallback
 * chrome says, how far the WebAudio probe got, and how many gateway requests the
 * page made — the four shapes a bare `timeout waiting for …` cannot tell apart.
 * Selectors are the workbench's own (no invented tokens, LESSONS #23). */
const pageDiag = () => async () => ({
  hits: gw.hits,
  page: await ev(`({
    u: location.href.slice(-72),
    ready: document.readyState,
    vis: document.visibilityState || '?',
    title: (document.getElementById('wb-title') || {}).textContent || null,
    badge: (document.getElementById('wb-badge') || {}).textContent || null,
    stage: (document.getElementById('wb-stage') || {}).childElementCount ?? null,
    surface: ['audio.wb-audio-ctl', '.wb-wave-canvas', 'video', '.wb-img', '.wb-frame',
      '.wb-font-scroll', '.wb-html-frame', '.wb-binary-meta'].filter(function (s) {
        return Boolean(document.querySelector(s));
      }).join('|'),
    toast: (document.getElementById('wb-toast') || {}).textContent || null,
    note: (document.querySelector('.wb-hint') || document.querySelector('.wb-note') || {}).textContent || null,
    graph: window.__audioGraph ? window.__audioGraph() : null,
    res: window.__audioResources ? { mode: window.__audioResources.mode,
      frames: window.__audioResources.frames, plays: window.__audioResources.plays,
      errors: window.__audioResources.errors.length } : null
  })`, 'page diag'),
});
async function navigate(url) {
  await c.evalJson(`location.href=${JSON.stringify(url)};'navigating'`);
  await until(async () => {
    const st = await ev('({u:location.href,r:document.readyState})');
    return st && st.r === 'complete' && st.u === url;
  }, { label: 'navigation', diag: pageDiag() });
}
async function viewerUrl(path, extra = '') {
  return `${base}/viewer?token=${tok}&path=${encodeURIComponent(path)}&kind=auto&theme=dark${extra}`;
}
async function shot(name) {
  if (!evidenceDir) return;
  mkdirSync(evidenceDir, { recursive: true });
  await c.screenshot(join(evidenceDir, name));
}
function btnByLabel(label) {
  return `[...document.querySelectorAll('.wb-media-row .wb-btn,.wb-toolbar .wb-btn')].find(function(b){return b.textContent.indexOf(${JSON.stringify(label)})===0})`;
}

// Wrap native APIs before navigation to count temporary contexts as well as playback.
function installAudioResourceProbe() {
  const NativeAC = window.AudioContext || window.webkitAudioContext;
  const mode = new URL(location.href).searchParams.get('audioFault') || 'none';
  const contexts = [];
  const state = { mode, frames: 0, plays: 0, playError: '', errors: [] };
  const request = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (fn) => request((t) => { state.frames++; fn(t); });
  document.addEventListener('play', () => state.plays++, true);
  window.addEventListener('error', (e) => state.errors.push(e.message));
  window.addEventListener('unhandledrejection', (e) => state.errors.push(String(e.reason)));
  function TrackedAC() {
    const ac = new NativeAC();
    const record = { kind: '', native: ac instanceof NativeAC, decodeCalls: 0, decoded: 0,
      closeCalls: 0, closed: 0, sourceCalls: 0, analyserReads: 0, injected: '', sourceError: '' };
    contexts.push({ ac, record });
    const fault = (step) => {
      if (mode !== step) return;
      record.injected = step;
      throw new Error('audio fixture: ' + step);
    };
    const close = ac.close.bind(ac);
    ac.close = () => { record.closeCalls++; return close().then(() => { record.closed++; }); };
    const decode = ac.decodeAudioData.bind(ac);
    ac.decodeAudioData = (buf) => {
      record.kind = 'decode'; record.decodeCalls++;
      fault('decode-throw');
      if (mode !== 'none') {
        record.injected = 'decode-reject';
        return Promise.reject(new Error('audio fixture: decode-reject'));
      }
      return decode(buf).then((audio) => { record.decoded++; return audio; });
    };
    const source = ac.createMediaElementSource.bind(ac);
    ac.createMediaElementSource = (media) => {
      record.kind = 'play'; record.sourceCalls++;
      fault('source');
      let node;
      try { node = source(media); }
      catch (e) { record.sourceError = e.name; throw e; }
      const connect = node.connect.bind(node);
      node.connect = (...args) => { fault('source-connect'); return connect(...args); };
      return node;
    };
    const analyser = ac.createAnalyser.bind(ac);
    ac.createAnalyser = () => {
      fault('analyser');
      const node = analyser();
      const connect = node.connect.bind(node);
      node.connect = (...args) => { fault('analyser-connect'); return connect(...args); };
      const read = node.getByteTimeDomainData.bind(node);
      node.getByteTimeDomainData = (buf) => { record.analyserReads++; return read(buf); };
      return node;
    };
    return ac;
  }
  window.AudioContext = window.webkitAudioContext = TrackedAC;
  state.snapshot = () => {
    const audio = document.querySelector('audio.wb-audio-ctl');
    return { mode, frames: state.frames, plays: state.plays, playError: state.playError, errors: state.errors,
      records: contexts.map(({ ac, record }) => ({ ...record, state: ac.state })),
      graph: window.__audioGraph && window.__audioGraph(),
      mounted: Boolean(audio && document.querySelector('.wb-wave-canvas')),
      paused: audio ? audio.paused : null, time: audio ? audio.currentTime : null,
      toast: (document.getElementById('wb-toast') || {}).textContent };
  };
  window.__audioResources = state;
}
async function audioResources() {
  return ev('window.__audioResources && window.__audioResources.snapshot()', 'audio resources');
}
async function settledAudioResources() {
  // Missing closes must fail the pairing assertion rather than time out.
  return until(async () => {
    const p = await audioResources();
    return p && p.records.every((r) => r.closeCalls === r.closed) ? p : null;
  }, { label: 'requested AudioContext closes settled', diag: pageDiag() });
}
async function playAudio(label) {
  const before = await audioResources();
  await ev(`(function () {
    var a = document.querySelector('audio.wb-audio-ctl');
    a.loop = true; a.currentTime = 0;
    a.play().catch(function (e) { window.__audioResources.playError = String(e); });
    return true;
  })()`, label);
  const p = await until(async () => {
    const s = await audioResources();
    return s && (s.playError || (!s.paused && s.plays > before.plays && s.frames >= before.frames + 2)) ? s : null;
  }, { label: label + ' native play + two rAF ticks', diag: pageDiag() });
  ok(!p.playError && !p.paused && p.graph.raf, label + ': native play starts rAF', p);
  return settledAudioResources();
}
async function pauseAudio(label) {
  await ev('(function () { document.querySelector("audio.wb-audio-ctl").pause(); return true; })()');
  const p = await until(async () => {
    const s = await audioResources();
    return s && s.paused && !s.graph.raf ? s : null;
  }, { label: label + ' pause stops rAF', diag: pageDiag() });
  ok(p.paused && !p.graph.raf && p.errors.length === 0, label + ': pause stops rAF, no uncaught errors', p);
  return p;
}
const closedOnce = (r) => r.native && r.closeCalls === 1 && r.closed === 1 && r.state === 'closed';
const graphCleared = (p) => !p.graph.context && !p.graph.analyser && !p.graph.buffer && !p.graph.wired;
let audioProbeScript = null;

try {
  /* ---- video webm fixture: record one inside this chrome ---------------- */
  console.log('fixture: MediaRecorder webm');
  const recExpr = `(function(){
    window.__rec = { done:false, b64:'', err:'' };
    try {
      var cv = document.createElement('canvas'); cv.width=160; cv.height=90;
      (document.body||document.documentElement).appendChild(cv);
      var cx = cv.getContext('2d');
      var t0 = Date.now();
      (function draw(){
        var t = (Date.now()-t0)/1000;
        cx.fillStyle='#101713'; cx.fillRect(0,0,160,90);
        cx.fillStyle='#2dd4bf';
        var x = 10 + 130*(0.5+0.5*Math.sin(t*3));
        cx.fillRect(x, 20, 20, 50);
        if (t < 1.7 && !window.__rec.done) requestAnimationFrame(draw);
      })();
      var mime = ['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm']
        .filter(function(m){ return window.MediaRecorder && MediaRecorder.isTypeSupported(m); })[0];
      if (!mime) { window.__rec.err='no supported mime'; return 'err'; }
      var rec = new MediaRecorder(cv.captureStream(30), { mimeType: mime });
      var chunks = [];
      rec.ondataavailable = function(e){ if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = function(){
        var b = new Blob(chunks, {type:mime});
        var fr = new FileReader();
        fr.onload = function(){ window.__rec.b64 = String(fr.result).split(',')[1]; window.__rec.done = true; };
        fr.readAsDataURL(b);
      };
      rec.start(100);
      setTimeout(function(){ rec.stop(); }, 2000);
      return 'recording';
    } catch (e) { window.__rec.err = String(e); return 'err'; }
  })()`;
  const recState = await ev(recExpr, 'recorder start');
  const rec = await until(async () => {
    const r = await ev('window.__rec', 'rec poll');
    return r && (r.done || r.err) ? r : null;
  }, { ms: 15_000, label: 'webm recording', diag: pageDiag() });
  ok(recState === 'recording' && rec.done && rec.b64.length > 1000, 'webm fixture recorded', { recState, err: rec.err, b64: rec.b64.length });
  writeFileSync(join(root, 'clip.webm'), Buffer.from(rec.b64, 'base64'));

  /* ---- audio stage ------------------------------------------------------- */
  console.log('audio stage:');
  audioProbeScript = await c.addScriptOnNewDocument(`(${installAudioResourceProbe.toString()})()`);
  ok(Boolean(audioProbeScript), 'native AudioContext resource probe installed before navigation');
  const hitsBeforeAudio = gw.hits;
  await navigate(await viewerUrl(join(root, 'sample.wav')));
  const audioProbe = await until(async () => {
    const p = await ev(`({
      badge: document.getElementById('wb-badge') && document.getElementById('wb-badge').textContent,
      canvas: Boolean(document.querySelector('.wb-wave-canvas')),
      ctl: Boolean(document.querySelector('audio.wb-audio-ctl')),
      colored: (function(){
        var cv = document.querySelector('.wb-wave-canvas'); if (!cv) return 0;
        var cx = cv.getContext('2d'); if (!cx) return 0;
        var d = cx.getImageData(0,0,cv.width,cv.height).data, n = 0;
        for (var i = 0; i < d.length; i += 16) {
          if (Math.abs(d[i]-10)+Math.abs(d[i+1]-16)+Math.abs(d[i+2]-13) > 40) n++;
        }
        return n;
      })()
    })`, 'audio probe');
    return p && p.canvas && p.colored > 120 ? p : null;
  }, { label: 'audio canvas painted', diag: pageDiag() });
  ok(audioProbe.badge === 'AUDIO' && audioProbe.ctl, 'audio stage mounted (badge + element)');
  ok(audioProbe.colored > 120, 'waveform canvas painted', audioProbe.colored);
  await until(async () => gw.hits > hitsBeforeAudio + 1, { label: 'whole-file wav fetch', diag: pageDiag() });
  ok(true, 'offline peaks pipeline ran (whole-file fetch observed)');
  await until(async () => {
    const p = await audioResources();
    return p && p.records.some((r) => r.decoded === 1) ? p : null;
  }, { label: 'native WAV decode completed', diag: pageDiag() });
  const decoded = await settledAudioResources();
  ok(decoded.records.length === 1 && closedOnce(decoded.records[0]) && graphCleared(decoded),
    'successful WAV decode creates/closes exactly one temporary context', decoded);

  // A/B buttons on the audio deck
  const abSet = await ev(`(function(){
    var a = ${btnByLabel('设 A')}; var b = ${btnByLabel('设 B')};
    if (!a || !b) return { err: 'buttons missing' };
    var au = document.querySelector('audio.wb-audio-ctl');
    au.currentTime = 0.3; a.click();
    var aOn = { t: a.textContent, active: a.getAttribute('data-active') };
    au.currentTime = 1.2; b.click();
    var bOn = { t: b.textContent, active: b.getAttribute('data-active') };
    return { a: aOn, b: bOn };
  })()`, 'audio A/B set');
  ok(abSet && !abSet.err && abSet.a.active === '1' && /^A 00:00\.3/.test(abSet.a.t)
    && abSet.b.active === '1' && /^B 00:01\.2/.test(abSet.b.t), 'A/B set with ms timecodes', abSet);
  const abClear = await ev(`(function(){
    var clr = ${btnByLabel('清 A-B')}; if (!clr) return { err:'missing' };
    clr.click();
    var a = ${btnByLabel('设 A')};
    return { t: a.textContent, active: a.getAttribute('data-active') };
  })()`, 'audio A/B clear');
  ok(abClear && !abClear.err && abClear.t === '设 A' && abClear.active === '0', 'A-B clear resets', abClear);

  // markers + chips + chip seek
  const markProbe = await ev(`(function(){
    var au = document.querySelector('audio.wb-audio-ctl');
    au.currentTime = 0.5;
    var bm = ${btnByLabel('打点')}; if (!bm) return { err: 'mark btn missing' };
    bm.click();
    var chip = document.querySelector('.wb-marker-chip');
    var chipLabel = chip ? chip.textContent : '';
    if (chip) { au.currentTime = 0; chip.click(); }
    return { chips: document.querySelectorAll('.wb-marker-chip').length, label: chipLabel, t: au.currentTime };
  })()`, 'audio markers');
  ok(markProbe && !markProbe.err && markProbe.chips === 1 && /^#1 00:00\.5/.test(markProbe.label)
    && Math.abs(markProbe.t - 0.5) < 0.05, 'marker chip added + seeks', markProbe);

  // scrub: pointerdown at 50% of the canvas. The <audio> element's duration
  // stays null until its metadata parses — the offline peaks decode paints
  // the canvas earlier, so under machine load the old immediate probe raced
  // metadata (intermittent dur:null FAIL); gate on metadata first, exactly
  // like the video stage below.
  await until(async () => {
    const p = await ev(`(function(){
      var au = document.querySelector('audio.wb-audio-ctl');
      return au ? { dur: au.duration, rs: au.readyState } : null;
    })()`, 'audio meta');
    return p && isFinite(p.dur) && p.dur > 1 ? p : null;
  }, { label: 'audio metadata loaded', diag: pageDiag() });
  const scrubProbe = await ev(`(function(){
    var cv = document.querySelector('.wb-wave-canvas');
    var au = document.querySelector('audio.wb-audio-ctl');
    var r = cv.getBoundingClientRect();
    var ev = new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + r.width*0.5, clientY: r.top + r.height/2, pointerId: 7 });
    cv.dispatchEvent(ev);
    cv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 }));
    return { dur: au.duration, t: au.currentTime };
  })()`, 'audio scrub');
  ok(scrubProbe && scrubProbe.dur > 1 && Math.abs(scrubProbe.t - scrubProbe.dur / 2) < scrubProbe.dur * 0.06,
    'waveform scrub seeks to click point', scrubProbe);
  await shot('v08-audio-wave.png');
  for (let i = 1; i <= 2; i++) {
    const p = await playAudio(`WAV peaks play #${i}`);
    ok(p.time > 0 && p.records.length === 1 && closedOnce(p.records[0]) && graphCleared(p),
      `WAV peaks play #${i}: clock advances without rerouting/allocating a playback graph`, p);
    await pauseAudio(`WAV peaks play #${i}`);
  }

  /* ---- audio failure exits: real DOM + native contexts, no fake clocks ---- */
  console.log('audio resource failure exits:');
  async function failedDecode(mode) {
    await navigate(await viewerUrl(join(root, 'sample.wav'), '&audioFault=' + mode));
    const p = await until(async () => {
      const s = await audioResources();
      return s && s.mode === mode && s.mounted && s.records.length === 1 && s.records[0].injected
        && s.toast === '波形解码失败——播放时显示实时波形' ? s : null;
    }, { label: mode + ' injected decode failure reached existing fallback UI', diag: pageDiag() });
    ok(p.records[0].decodeCalls === 1 && p.records[0].decoded === 0 && graphCleared(p),
      mode + ': failure manufactured, audio/canvas mounted and fallback text unchanged', p);
    return settledAudioResources();
  }
  for (const mode of ['decode-reject', 'decode-throw']) {
    const p = await failedDecode(mode);
    ok(p.records[0].injected === mode && closedOnce(p.records[0]),
      mode + ': temporary context created=1, closed=1', p.records);
    for (let i = 1; i <= 2; i++) {
      const live = await playAudio(`${mode} fallback play #${i}`);
      const playback = live.records.filter((r) => r.kind === 'play');
      ok(live.time > 0 && live.records.length === 2 && playback.length === 1
        && playback[0].sourceCalls === 1 && playback[0].closeCalls === 0 && playback[0].state === 'running'
        && playback[0].analyserReads > 0 && live.graph.context && live.graph.analyser && live.graph.buffer && live.graph.wired,
      `${mode} fallback play #${i}: native analyser works and successful graph is reused`, live);
      await pauseAudio(`${mode} fallback play #${i}`);
    }
  }
  // Chrome rejects re-binding a MediaElementSource; failed retries must still close contexts.
  for (const mode of ['source', 'analyser', 'source-connect', 'analyser-connect']) {
    await failedDecode(mode);
    for (let i = 1; i <= 3; i++) {
      const p = await playAudio(`${mode} failure play #${i}`);
      const playback = p.records.filter((r) => r.kind === 'play');
      const last = playback[playback.length - 1];
      ok(playback.length === i && (i === 1 || mode === 'source'
        ? last.injected === mode : last.sourceError === 'InvalidStateError'),
      `${mode} play #${i}: graph failure landed at the expected native boundary`, playback);
      ok(playback.length === i && playback.every(closedOnce),
        `${mode} play #${i}: playback contexts created=${i}, closed=${i}`, playback);
      ok(graphCleared(p) && playback.every((r) => r.analyserReads === 0),
        `${mode} play #${i}: failed context/analyser/buffer references cleared`, p);
      await pauseAudio(`${mode} failure play #${i}`);
    }
  }
  await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: audioProbeScript });
  audioProbeScript = null;

  /* ---- video stage -------------------------------------------------------- */
  console.log('video stage:');
  await navigate(await viewerUrl(join(root, 'clip.webm')));
  const vMeta = await until(async () => {
    const p = await ev(`(function(){
      var v = document.querySelector('video.wb-video'); if (!v) return null;
      return { ready: v.readyState, w: v.videoWidth, h: v.videoHeight, dur: v.duration };
    })()`, 'video meta');
    return p && p.ready >= 2 && p.w > 0 && p.dur > 0.5 ? p : null;
  }, { label: 'video metadata', diag: pageDiag() });
  ok(true, `video decodes (webm ${vMeta.w}×${vMeta.h}, ${vMeta.dur.toFixed(2)}s)`);
  const frameBtns = await ev(`({
    prev: Boolean(${btnByLabel('-1帧'.replace('-','−'))}),
    next: Boolean(${btnByLabel('+1帧')}),
    save: Boolean(${btnByLabel('存帧PNG')}),
    copy: Boolean(${btnByLabel('复制帧')}),
    rate: Boolean(document.querySelector('.wb-media-row select'))
  })`, 'video buttons');
  ok(frameBtns && frameBtns.prev && frameBtns.next && frameBtns.save && frameBtns.copy && frameBtns.rate,
    'frame-step/save/copy/rate controls present', frameBtns);
  const stepProbe = await ev(`(function(){
    var v = document.querySelector('video.wb-video');
    v.pause(); v.currentTime = 0.5;
    var next = ${btnByLabel('+1帧')}; next.click();
    return { t: v.currentTime, paused: v.paused };
  })()`, 'frame step');
  ok(stepProbe && Math.abs(stepProbe.t - (0.5 + 1 / 30)) < 0.004 && stepProbe.paused,
    '+1帧 steps 1/30s while paused', stepProbe);

  // A-B wrap while playing
  const abWrap = await ev(`(function(){
    var v = document.querySelector('video.wb-video');
    var a = ${btnByLabel('设 A')}, b = ${btnByLabel('设 B')};
    v.pause(); v.currentTime = 0.2; a.click();
    v.currentTime = 0.6; b.click();
    v.play();
    return { a: a.textContent, b: b.textContent };
  })()`, 'video A/B arm');
  const wrapped = await until(async () => {
    const p = await ev('(function(){var v=document.querySelector("video.wb-video");return {t:v.currentTime,ended:v.ended,paused:v.paused};)()'.replace(';)()','})()'), 'wrap poll');
    return p && !p.paused && p.t > 0.15 && p.t < 0.45 ? p : null;
  }, { ms: 6000, label: 'A-B wrap' }).catch(() => null);
  ok(Boolean(wrapped), 'playback wraps B→A', wrapped || abWrap);

  const saveFrame = await ev(`(function(){
    var v = document.querySelector('video.wb-video');
    v.pause();
    var btn = ${btnByLabel('存帧PNG')}; btn.click();
    return 'clicked';
  })()`, 'save frame click');
  const toastTxt = await until(async () => {
    const t = await ev('document.getElementById("wb-toast").textContent');
    return t && t.indexOf('已保存帧') === 0 ? t : null;
  }, { ms: 4000, label: 'save-frame toast' }).catch(() => null);
  // Real-surface check: the PNG must land in the pinned temp download dir
  // (redirected away from the user's ~/Downloads), not just toast.
  const landed = await until(async () => {
    const names = readdirSync(downloadsDir).filter((n) => /^frame-.*\.png$/.test(n));
    if (!names.length) return null;
    const p = join(downloadsDir, names[0]);
    const buf = readFileSync(p);
    return { name: names[0], bytes: buf.length, png: buf[0] === 0x89 && buf[1] === 0x50 };
  }, { ms: 4000, label: 'frame PNG on disk' }).catch(() => null);
  ok(saveFrame === 'clicked' && Boolean(toastTxt) && Boolean(landed?.png),
    'frame capture → PNG saved to pinned dir', { toast: toastTxt, file: landed });
  await shot('v08-video-deck.png');

  /* ---- font stage ---------------------------------------------------------- */
  console.log('font stage:');
  await navigate(await viewerUrl(join(root, 'sample.ttf')));
  const fontProbe = await until(async () => {
    const p = await ev(`({
      badge: document.getElementById('wb-badge') && document.getElementById('wb-badge').textContent,
      rows: document.querySelectorAll('.wb-font-row').length,
      samples: document.querySelectorAll('.wb-font-sample').length,
      glyphs: document.querySelectorAll('.wb-glyph-cell').length,
      loaded: document.fonts.check('16px zpSpecimen'),
      liga: (function(){ var b=[].slice.call(document.querySelectorAll('.wb-toolbar .wb-btn')).filter(function(x){return x.textContent.indexOf('连字')===0;})[0]; return b?b.textContent:''; })()
    })`, 'font probe');
    return p && p.rows >= 6 && p.loaded ? p : null;
  }, { label: 'font face loaded', diag: pageDiag() });
  ok(fontProbe.badge === 'FONT' && fontProbe.samples === 5 && fontProbe.glyphs > 90,
    'specimen waterfall + glyph grid mounted', { rows: fontProbe.rows, glyphs: fontProbe.glyphs });
  ok(fontProbe.loaded, 'FontFace loaded from stream URL');
  const ligaNow = await ev(`(function(){
    var b=[].slice.call(document.querySelectorAll('.wb-toolbar .wb-btn')).filter(function(x){return x.textContent.indexOf('连字')===0;})[0];
    if (!b) return null;
    var before = b.textContent;
    b.click();
    var b2=[].slice.call(document.querySelectorAll('.wb-toolbar .wb-btn')).filter(function(x){return x.textContent.indexOf('连字')===0;})[0];
    return { before: before, after: b2.textContent };
  })()`, 'liga toggle');
  ok(ligaNow && /开$/.test(ligaNow.before) && /关$/.test(ligaNow.after), 'ligature toggle flips', ligaNow);
  await shot('v08-font-specimen.png');

  /* ---- html sandbox stage --------------------------------------------------- */
  console.log('html sandbox stage:');
  const hitsBeforeHtml = gw.hits;
  await navigate(await viewerUrl(join(root, 'site', 'index.html')));
  const htmlProbe = await until(async () => {
    const p = await ev(`(function(){
      var f = document.querySelector('.wb-html-frame'); if (!f) return null;
      return {
        sandbox: f.getAttribute('sandbox'),
        src: (f.getAttribute('src')||'').replace(/^https?:\\/\\/127\\.0\\.0\\.1:\\d+/, ''),
        modes: [].map.call(document.querySelectorAll('.wb-seg-btn'), function(b){ return b.textContent; }),
        srcLen: (document.querySelector('.wb-html-src')||{textContent:''}).textContent.length
      };
    })()`, 'html probe');
    return p && p.sandbox ? p : null;
  }, { label: 'html stage mounted', diag: pageDiag() });
  ok(htmlProbe.sandbox === 'allow-scripts allow-forms allow-modals allow-popups'
    && !htmlProbe.sandbox.includes('allow-same-origin'),
    'preview iframe sandboxed without same-origin', htmlProbe.sandbox);
  ok(/^\/sandbox\/[0-9a-f]+\/[0-9a-f]+\/index\.html$/.test(htmlProbe.src),
    'preview src is path-shaped sandbox mount', htmlProbe.src);
  await until(async () => gw.hits >= hitsBeforeHtml + 5, { label: 'sibling assets through jail' })
    .catch(() => null);
  ok(gw.hits >= hitsBeforeHtml + 5, 'relative assets (css/js/img/fetch beacon) served via jail',
    { delta: gw.hits - hitsBeforeHtml });
  const modeProbe = await ev(`(function(){
    var btns = [].filter.call(document.querySelectorAll('.wb-seg-btn'), function(b){ return b.textContent==='源码'; });
    if (!btns.length) return null;
    btns[0].click();
    var src = document.querySelector('.wb-html-src');
    var prev = document.querySelector('.wb-html-preview');
    var afterSource = { srcHidden: src.hidden, prevHidden: prev.hidden };
    [].filter.call(document.querySelectorAll('.wb-seg-btn'), function(b){ return b.textContent==='分屏'; })[0].click();
    var afterSplit = { srcHidden: src.hidden, prevHidden: prev.hidden };
    return { afterSource: afterSource, afterSplit: afterSplit, hasText: src.textContent.indexOf('<!doctype html>') === 0 };
  })()`, 'mode toggle');
  ok(modeProbe && modeProbe.afterSource.srcHidden === false && modeProbe.afterSource.prevHidden === true
    && modeProbe.afterSplit.srcHidden === false && modeProbe.afterSplit.prevHidden === false && modeProbe.hasText,
    'preview/split/source modes switch', modeProbe);
  const vpProbe = await ev(`(function(){
    var m390 = [].filter.call(document.querySelectorAll('.wb-seg-btn'), function(b){ return b.textContent==='390'; })[0];
    m390.click();
    return document.querySelector('.wb-html-frame-wrap').style.width;
  })()`, 'viewport width');
  ok(vpProbe === '390px', 'viewport width switch', vpProbe);
  await shot('v08-html-sandbox.png');

  console.log(`\n${pass} pass, ${fail} fail (fixtures ${keep ? 'kept at ' + root : ''})`);
} finally {
  try { c.close(); } catch {}
  try { browser.close(); } catch {}
  chrome.kill('SIGTERM');
  const exited = await Promise.race([chromeExited, new Promise((r) => setTimeout(r, 2000))]);
  if (exited === undefined) chrome.kill('SIGKILL');
  await gw.stop();
  if (!keep) await rmRf(root);
  await rmRf(profile);
}
process.exit(fail ? 1 : 0);
