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

/* table deep-view fixtures: 1300 rows (numeric score spread, unicode city,
 * one 418-char cell, one unique needle token to filter on) + a JSONL file +
 * a ~688 KB fixed-byte CSV whose 256 KiB meta slice boundaries cut a row in
 * half (20-byte header + 141-byte rows: byte 262144 lands 5 bytes into
 * row-01860's id "row-0"; byte 524288 lands 30 bytes into row-03719, i.e. 14
 * bytes into its 111-byte payload) so "加载更多" really merges partial rows. */
function pad5(n) { return String(n).padStart(5, '0'); }
const TABLE_N = 1300;
const fixtureScores = [];
const fixtureCities = [];
const tableLines = [];
for (let i = 1; i <= TABLE_N; i++) {
  const id = 'r' + String(i).padStart(4, '0');
  const score = 1000 + ((i * 37) % 900);
  const city = ['北京', '上海', '广州', '深圳'][i % 4];
  const note = i === 777 ? 'LONG-0777-' + 'x'.repeat(400) + '-END'
    : (i === 50 ? 'needle-Token-0050' : '');
  fixtureScores.push(score);
  fixtureCities.push(city);
  tableLines.push(`${id},${score},item-${id},${city}-${id},${note}`);
}
writeFileSync(join(root, 'table.csv'), bytes('id,score,name,city,note\n' + tableLines.join('\n') + '\n'));
writeFileSync(join(root, 'table.jsonl'), bytes([
  JSON.stringify({ id: 1, name: 'alpha', score: 30, meta: { nested: true, tags: ['x', 'y'] } }),
  JSON.stringify({ id: 2, name: 'beta', score: 5, note: '中文备注' }),
  JSON.stringify({ id: 3, name: 'gamma', score: 20 }),
].join('\n') + '\n'));
const BIG_N = 5000;
const bigPayload = (i) => 'p'.repeat(80) + '-row-' + pad5(i) + '-' + 'q'.repeat(20);
const bigLines = [];
for (let i = 1; i <= BIG_N; i++) {
  bigLines.push(`row-${pad5(i)},${pad5(i)},${bigPayload(i)},城市-${pad5(i)}`);
}
writeFileSync(join(root, 'big-table.csv'), bytes('id,seq,payload,city\n' + bigLines.join('\n') + '\n'));

/* image-stage fixtures: sample.png is a real 64×48 RGB PNG (151 bytes; raw
 * scanlines + zlib deflate, base64 inlined — nothing fetched, no npm deps) so
 * .wb-img really decodes (complete && naturalWidth > 0) before geometry is
 * asserted. sample.svg is a 120×80 SVG that must render through the same
 * <img class="wb-img"> branch. */
const SAMPLE_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAIAAAAuKetIAAAAXklEQVR42u3XQQ3AIBREQZz0ighEVAAesIkIRCABDRxI8+kkz8CcNpueVkOXAAAAAACOAMZbtgIAAAAAAAAAAAAAuAfgkQEAAAAAAAD8ATB7Dh0AAEB0gB0AAAD4tAXtjue1lQbfqgAAAABJRU5ErkJggg==';
writeFileSync(join(root, 'sample.png'), Buffer.from(SAMPLE_PNG_B64, 'base64'));
writeFileSync(join(root, 'sample.svg'), bytes(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80">' +
  '<rect width="120" height="80" fill="#2dd4bf"/><circle cx="60" cy="40" r="20" fill="#0f766e"/></svg>'));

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

  /* ---- 表格深排：排序 / 过滤 / 分页 / 加载更多 ---------------------------------- */
  /* 1300-row CSV first (sort cycle + numeric-aware/stable compare, filter over
   * all loaded cells, fixed 100-row pages), then JSONL, then a ~688 KB
   * truncated CSV whose 256 KiB slice boundaries cut rows 01860 and 03719 in
   * half — 加载更多 must merge them intact and keep sort/filter state. */
  console.log('table deep view:');
  const tableState = () => ev(`(function(){
    var wrap = document.querySelector('.wb-tablewrap');
    if (!wrap) return null;
    var note = wrap.querySelector('.wb-toolbar .wb-note');
    var pager = wrap.querySelector('.wb-pager');
    var rows = [].map.call(wrap.querySelectorAll('.wb-table tbody tr'), function (tr) {
      return [].map.call(tr.children, function (td) { return td.textContent; });
    });
    var ths = [].map.call(wrap.querySelectorAll('.wb-table thead th'), function (t) { return t.textContent; });
    var more = [].filter.call(wrap.querySelectorAll('.wb-toolbar .wb-btn'), function (b) {
      return b.textContent === '加载更多' || b.textContent === '加载中…';
    })[0];
    var pbtns = wrap.querySelectorAll('.wb-pager .wb-btn');
    return {
      badge: (document.getElementById('wb-badge') || {}).textContent || '',
      hasTable: !!wrap.querySelector('.wb-table'),
      note: note ? note.textContent : '',
      pagerHidden: pager ? (pager.hidden || getComputedStyle(pager).display === 'none') : true,
      pageRead: (wrap.querySelector('.wb-page-read') || {}).textContent || '',
      prevDisabled: pbtns.length ? pbtns[0].disabled : null,
      nextDisabled: pbtns.length ? pbtns[pbtns.length - 1].disabled : null,
      rows: rows,
      ths: ths,
      more: more ? more.textContent : null
    };
  })()`, 'table state');
  const clickTableBtn = (label) => ev(`(function(){
    var b = [].filter.call(document.querySelectorAll('.wb-tablewrap .wb-btn'), function (x) {
      return x.textContent === ${JSON.stringify(label)};
    })[0];
    if (!b) return { err: 'missing ' + ${JSON.stringify(label)} };
    if (b.disabled) return { err: 'disabled ' + ${JSON.stringify(label)} };
    b.click();
    return { ok: true };
  })()`, 'table click ' + label);
  const setTableFilter = (val) => ev(`(function(){
    var inp = document.querySelector('.wb-table-filter');
    if (!inp) return { err: 'no filter input' };
    inp.value = ${JSON.stringify(val)};
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return { ok: true, value: inp.value };
  })()`, 'table filter');
  const clickTableCol = (label) => ev(`(function(){
    var th = [].filter.call(document.querySelectorAll('.wb-table thead th'), function (t) {
      return t.textContent.indexOf(${JSON.stringify(label)}) === 0;
    })[0];
    if (!th) return { err: 'no th ' + ${JSON.stringify(label)} };
    th.click();
    return { ok: true };
  })()`, 'table column ' + label);
  const scoreOrder = (dir) => {
    const idx = fixtureScores.map((_, k) => k);
    idx.sort((a, b) => {
      const d = fixtureScores[a] - fixtureScores[b];
      return d === 0 ? a - b : (dir > 0 ? d : -d);
    });
    return idx.map((k) => String(k + 1));
  };
  const minScore = Math.min(...fixtureScores);
  const maxScore = Math.max(...fixtureScores);
  const minIdx = fixtureScores.indexOf(minScore) + 1;
  const maxIdx = fixtureScores.indexOf(maxScore) + 1;
  const bjCount = fixtureCities.filter((c) => c === '北京').length;

  await navigate(await viewerUrl(join(root, 'table.csv')));
  const t0 = await until(async () => {
    const s = await tableState();
    return s && s.hasTable && s.rows.length ? s : null;
  }, { label: 'table stage mounted', diag: pageDiag() });
  ok(t0.badge === 'TABLE' && t0.hasTable && t0.rows.length === 100 && t0.pageRead === '第 1 / 13 页',
    'TABLE badge, .wb-table mounted, page 1/13 shows 100 rows', { badge: t0.badge, rows: t0.rows.length, page: t0.pageRead });
  ok(/^1300 行 × 5 列/.test(t0.note) && /显示第 1–100 行/.test(t0.note),
    '.wb-note keeps "N 行 × M 列" shape + visible range', t0.note);
  ok(t0.ths.join('|') === '#|id|score|name|city|note',
    'header shows # + 5 columns, no sort indicator initially', t0.ths);
  ok(t0.more === null, 'no 加载更多 button on an untruncated table', t0.more);
  ok(t0.prevDisabled === true && t0.nextDisabled === false && t0.pagerHidden === false,
    'pager visible: prev disabled on page 1, next enabled', { prev: t0.prevDisabled, next: t0.nextDisabled });
  ok(t0.rows[0].join('|') === '1|r0001|' + (1000 + 37) + '|item-r0001|' + fixtureCities[0] + '-r0001|'
    && t0.rows[99].join('|') === '100|r0100|' + (1000 + ((100 * 37) % 900)) + '|item-r0100|北京-r0100|',
    'page 1 cells match fixture rows 1..100 (unicode + empty note)', { first: t0.rows[0], last: t0.rows[99] });

  await clickTableBtn('下一页');
  const t1 = await tableState();
  ok(t1.pageRead === '第 2 / 13 页' && t1.rows[0][0] === '101' && t1.rows.length === 100
    && /显示第 101–200 行/.test(t1.note) && t1.prevDisabled === false,
    'next page moves the window to rows 101–200', { page: t1.pageRead, first: t1.rows[0][0], note: t1.note });
  await clickTableBtn('上一页');
  const t2 = await tableState();
  ok(t2.pageRead === '第 1 / 13 页' && t2.rows[0][0] === '1', 'prev page returns to rows 1–100', t2.pageRead);
  await ev(`(function(){
    var btns = document.querySelectorAll('.wb-tablewrap .wb-pager .wb-btn');
    var next = btns[btns.length - 1]; var guard = 0;
    while (!next.disabled && guard++ < 100) next.click();
    return guard;
  })()`, 'table last page');
  const tLast = await tableState();
  ok(tLast.pageRead === '第 13 / 13 页' && tLast.rows.length === 100 && tLast.rows[0][0] === '1201'
    && tLast.rows[99][0] === '1300' && tLast.nextDisabled === true && /显示第 1201–1300 行/.test(tLast.note),
    'last page holds rows 1201–1300, next disabled', { page: tLast.pageRead, first: tLast.rows[0][0], last: tLast.rows[99][0] });
  await ev(`(function(){
    var prev = document.querySelector('.wb-tablewrap .wb-pager .wb-btn');
    var guard = 0;
    while (!prev.disabled && guard++ < 100) prev.click();
    return guard;
  })()`, 'table back to page 1');

  // sort cycle on the numeric `score` column: asc → desc → none
  await clickTableCol('score');
  const s1 = await tableState();
  const ascScores = s1.rows.map((r) => Number(r[2]));
  ok(s1.ths[2] === 'score ▲' && ascScores.every((v, k) => k === 0 || ascScores[k - 1] <= v)
    && ascScores[0] === minScore && s1.rows[0][0] === String(minIdx),
    'sort asc: ▲ indicator, numeric non-decreasing, global min first', { th: s1.ths[2], first: ascScores[0], idx: s1.rows[0][0] });
  ok(s1.rows.map((r) => r[0]).join(',') === scoreOrder(1).slice(0, 100).join(','),
    'sort asc is numeric-aware + stable (whole first page matches expected order)', { first: s1.rows[0], want: minIdx });
  await clickTableCol('score');
  const s2 = await tableState();
  const descScores = s2.rows.map((r) => Number(r[2]));
  ok(s2.ths[2] === 'score ▼' && descScores.every((v, k) => k === 0 || descScores[k - 1] >= v)
    && descScores[0] === maxScore && s2.rows[0][0] === String(maxIdx)
    && s2.rows.map((r) => r[0]).join(',') === scoreOrder(-1).slice(0, 100).join(','),
    'sort desc: ▼ indicator, global max first, stable expected order', { th: s2.ths[2], first: descScores[0], idx: s2.rows[0][0] });
  await clickTableCol('score');
  const s3 = await tableState();
  ok(s3.ths[2] === 'score' && !/▲|▼/.test(s3.ths.join('')) && s3.rows[0][0] === '1' && s3.rows[0][1] === 'r0001',
    'third click clears sort, original order restored', s3.ths);
  await clickTableCol('#');
  const s4 = await tableState();
  ok(s4.ths[0] === '#' && !/▲|▼/.test(s4.ths.join('')) && s4.rows[0][0] === '1',
    '# column header is not sortable', s4.ths);

  // filter: case-insensitive substring over all loaded cells, before pagination
  await setTableFilter('NEEDLE-token');
  const f1 = await tableState();
  ok(f1.rows.length === 1 && f1.rows[0][0] === '50' && f1.rows[0][5] === 'needle-Token-0050'
    && /^1300 行 × 5 列 · 匹配 1 行/.test(f1.note) && f1.pagerHidden === true,
    'case-insensitive filter narrows to 1 row; pager hidden for one page', { rows: f1.rows.length, note: f1.note });
  await setTableFilter('北京');
  const bjPages = Math.ceil(bjCount / 100);
  const f2 = await tableState();
  ok(f2.rows.length === 100 && f2.note.includes('匹配 ' + bjCount + ' 行') && /显示第 1–100 行/.test(f2.note)
    && f2.pageRead === '第 1 / ' + bjPages + ' 页' && f2.pagerHidden === false && f2.nextDisabled === false
    && f2.rows[0][0] === '4',
    'filter spans all loaded rows before paging, total pages recomputed', { note: f2.note, page: f2.pageRead, first: f2.rows[0][0] });
  await clickTableBtn('下一页');
  const f3 = await tableState();
  ok(f3.pageRead === '第 2 / ' + bjPages + ' 页' && f3.rows[0][0] === '404' && f3.rows.length === 100,
    'filter + page: next page walks the filtered set', { page: f3.pageRead, first: f3.rows[0][0] });
  await ev(`(function(){
    var btns = document.querySelectorAll('.wb-tablewrap .wb-pager .wb-btn');
    var next = btns[btns.length - 1]; var guard = 0;
    while (!next.disabled && guard++ < 50) next.click();
    return guard;
  })()`, 'filtered last page');
  const f4 = await tableState();
  const bjLast = bjCount - (bjPages - 1) * 100;
  const bjRange = (bjPages - 1) * 100 + 1;
  ok(f4.pageRead === '第 ' + bjPages + ' / ' + bjPages + ' 页' && f4.rows.length === bjLast && f4.nextDisabled === true
    && f4.note.includes('显示第 ' + bjRange + '–' + bjCount + ' 行'),
    'last filtered page shows the remaining rows', { page: f4.pageRead, rows: f4.rows.length, note: f4.note });
  await setTableFilter('');
  const f5 = await tableState();
  ok(f5.rows.length === 100 && /^1300 行 × 5 列/.test(f5.note) && !/匹配/.test(f5.note)
    && f5.pageRead === '第 1 / 13 页' && f5.rows[0][0] === '1' && f5.pagerHidden === false,
    'clearing the filter restores all 1300 rows at page 1', { note: f5.note, page: f5.pageRead });

  // JSONL path still renders (key union + nested object stringified)
  await navigate(await viewerUrl(join(root, 'table.jsonl')));
  const j1 = await until(async () => {
    const s = await tableState();
    return s && s.hasTable && s.rows.length === 3 ? s : null;
  }, { label: 'jsonl table mounted', diag: pageDiag() });
  const metaCell = j1.rows[0][j1.ths.indexOf('meta')];
  ok(j1.badge === 'TABLE' && j1.ths.join('|') === '#|id|name|score|meta|note' && j1.rows.length === 3
    && metaCell === '{"nested":true,"tags":["x","y"]}'
    && j1.rows[1][j1.ths.indexOf('note')] === '中文备注'
    && /^3 行 × 5 列/.test(j1.note) && j1.pagerHidden === true,
    'JSONL renders via key-union columns with nested objects stringified', { ths: j1.ths, meta: metaCell, note: j1.note });

  // truncated slice: 256 KiB default cap splits rows 01860 and 03719
  await navigate(await viewerUrl(join(root, 'big-table.csv')));
  const b1 = await until(async () => {
    const s = await tableState();
    return s && s.hasTable && s.rows.length ? s : null;
  }, { label: 'truncated table mounted', diag: pageDiag() });
  ok(b1.badge === 'TABLE' && /^1859 行 × 4 列/.test(b1.note) && /已截断\(前 .+ \/ 共 .+\)/.test(b1.note)
    && b1.more === '加载更多' && b1.pageRead === '第 1 / 19 页' && b1.rows.length === 100,
    'truncated slice mounts with 已截断 note + 加载更多 (cut row dropped)', { note: b1.note, more: b1.more, page: b1.pageRead });
  await setTableFilter('row-01860');
  const b2 = await tableState();
  ok(b2.rows.length === 0 && /^1859 行 × 4 列 · 匹配 0 行/.test(b2.note),
    'row cut at the slice boundary is held back, not rendered as garbage', b2.note);
  const moreHit = await clickTableBtn('加载更多');
  ok(moreHit && moreHit.ok === true, '加载更多 button clickable', moreHit);
  const b3 = await until(async () => {
    const s = await tableState();
    return /^3718 行 × 4 列/.test(s.note) ? s : null;
  }, { label: 'second slice merged', diag: pageDiag() });
  const splitRow = b3.rows[0];
  ok(b3.rows.length === 1 && /匹配 1 行/.test(b3.note) && splitRow.length === 5
    && splitRow[0] === '1860' && splitRow[1] === 'row-01860' && splitRow[2] === '01860'
    && splitRow[3] === bigPayload(1860) && splitRow[4] === '城市-01860',
    '加载更多 merges split row 01860 intact (filter state survives)', splitRow);
  await setTableFilter('row-03719');
  const b4 = await tableState();
  ok(b4.rows.length === 0 && /^3718 行 × 4 列 · 匹配 0 行/.test(b4.note) && b4.more === '加载更多',
    'second boundary row 03719 is held back while its slice is partial', b4.note);
  await setTableFilter('');
  await clickTableCol('seq');
  await clickTableCol('seq');
  const b5 = await tableState();
  ok(b5.ths[2] === 'seq ▼' && b5.rows[0][0] === '3718' && /^3718 行 × 4 列/.test(b5.note),
    'sort desc on seq before merging: first row is original row 3718', { th: b5.ths[2], first: b5.rows[0][0] });
  await clickTableBtn('加载更多');
  const b6 = await until(async () => {
    const s = await tableState();
    return /^5000 行 × 4 列/.test(s.note) && s.more === null ? s : null;
  }, { label: 'final slice merged', diag: pageDiag() });
  ok(b6.ths[2] === 'seq ▼' && b6.rows[0][0] === '5000' && b6.rows[0][1] === 'row-05000'
    && b6.rows[0][3] === bigPayload(5000) && /已全部加载/.test(b6.note) && !/已截断/.test(b6.note)
    && b6.pageRead === '第 1 / 50 页',
    'final slice merges, sort state survives, 加载更多 disappears, note says 已全部加载',
    { note: b6.note, first: b6.rows[0], page: b6.pageRead });
  await clickTableCol('seq');
  await setTableFilter('row-03719');
  const b7 = await tableState();
  const r3719 = b7.rows[0];
  ok(b7.rows.length === 1 && r3719.length === 5 && r3719[0] === '3719' && r3719[1] === 'row-03719'
    && r3719[3] === bigPayload(3719) && r3719[4] === '城市-03719',
    'second boundary row 03719 merges intact', r3719);
  await setTableFilter('row-05000');
  const b8 = await tableState();
  ok(b8.rows.length === 1 && b8.rows[0][0] === '5000' && b8.rows[0][3] === bigPayload(5000),
    'last row 05000 intact at file tail', b8.rows[0]);
  await setTableFilter('');
  await ev(`(function(){
    var btns = document.querySelectorAll('.wb-tablewrap .wb-pager .wb-btn');
    var next = btns[btns.length - 1]; var guard = 0;
    while (!next.disabled && guard++ < 100) next.click();
    return guard;
  })()`, 'big table last page');
  const b9 = await tableState();
  const tailOk = b9.rows.length === 100 && b9.rows[0][0] === '4901' && b9.rows[99][0] === '5000'
    && b9.rows.every((r) => r.length === 5 && r[1] === 'row-' + r[2] && r[4] === '城市-' + r[2]);
  ok(tailOk && b9.pageRead === '第 50 / 50 页' && b9.rows[99][3] === bigPayload(5000),
    'tail page 50/50: 100 intact rows, indices 4901–5000 continuous, no garbage', { page: b9.pageRead, first: b9.rows[0], last: b9.rows[99] });

  /* ---- 图片检视：pan-zoom 与背景切换 ------------------------------------------- */
  /* sample.png is a real 64×48 PNG, so .wb-img must decode (complete &&
   * naturalWidth > 0) before any geometry assertion. Wheel zoom is
   * cursor-anchored and clamped 0.25×–8×; drag pans; the toolbar carries
   * － / ＋ / 重置 / readout / backdrop toggle. The default backdrop stays the
   * existing theme checkerboard (now CSS vars); the toggle swaps a solid token.
   * Every listener lives inside the stage subtree, never on window. */
  console.log('image pan-zoom:');
  const imgState = () => ev(`(function(){
    var stage = document.querySelector('.wb-img-stage');
    var img = document.querySelector('.wb-img');
    if (!stage || !img) return null;
    var cs = getComputedStyle(img);
    var tf = cs.transform;
    var m = (tf && tf !== 'none') ? new DOMMatrixReadOnly(tf) : { a: 1, e: 0, f: 0 };
    var ss = getComputedStyle(stage);
    var read = document.querySelector('.wb-zoom-read');
    var btns = [].map.call(document.querySelectorAll('.wb-img-bar .wb-btn'), function (b) { return b.textContent; });
    var sr = stage.getBoundingClientRect();
    var ir = img.getBoundingClientRect();
    return {
      badge: (document.getElementById('wb-badge') || {}).textContent || null,
      complete: img.complete,
      natural: [img.naturalWidth, img.naturalHeight],
      scale: m.a, tx: m.e, ty: m.f,
      read: read ? read.textContent : null,
      btns: btns,
      solid: stage.classList.contains('wb-img-bg-solid'),
      dragging: stage.classList.contains('is-dragging'),
      bgImage: ss.backgroundImage, bgColor: ss.backgroundColor,
      stageRect: { l: sr.left, t: sr.top, w: sr.width, h: sr.height },
      imgRect: { l: ir.left, t: ir.top, w: ir.width, h: ir.height }
    };
  })()`, 'img state');
  const clickImgBtn = (label) => ev(`(function(){
    var b = [].filter.call(document.querySelectorAll('.wb-img-bar .wb-btn'), function (x) { return x.textContent === ${JSON.stringify(label)}; })[0];
    if (!b) return null;
    b.click();
    return { ok: true, label: b.textContent };
  })()`, 'click img btn ' + label);

  await navigate(await viewerUrl(join(root, 'sample.png')));
  const img0 = await until(async () => {
    const s = await imgState();
    return s && s.complete && s.natural[0] > 0 && s.badge === 'IMAGE' ? s : null;
  }, { label: 'image decoded', diag: pageDiag() });
  ok(img0.natural[0] === 64 && img0.natural[1] === 48 && Math.abs(img0.scale - 1) < 1e-6
    && img0.tx === 0 && img0.ty === 0 && img0.stageRect.w >= 64 && img0.stageRect.h >= 48,
    'image stage mounts: .wb-img decodes 64×48 inside .wb-img-stage at identity transform',
    { natural: img0.natural, scale: img0.scale, stage: img0.stageRect });
  ok(img0.btns.join('|') === '－|＋|重置|背景: 棋盘' && img0.read === '100%' && img0.solid === false
    && img0.bgImage.indexOf('conic-gradient') === 0 && img0.bgColor === 'rgba(0, 0, 0, 0)',
    'zoom bar has － ＋ 重置 + 100% readout + bg toggle; default backdrop is the checkerboard',
    { btns: img0.btns, read: img0.read, bg: img0.bgImage.slice(0, 60), bgColor: img0.bgColor });

  await clickImgBtn('＋');
  const z1 = await imgState();
  const cx1 = (z1.imgRect.l + z1.imgRect.w / 2) - (z1.stageRect.l + z1.stageRect.w / 2);
  const cy1 = (z1.imgRect.t + z1.imgRect.h / 2) - (z1.stageRect.t + z1.stageRect.h / 2);
  ok(Math.abs(z1.scale - 1.25) < 1e-6 && z1.read === '125%' && Math.abs(cx1) < 1.01 && Math.abs(cy1) < 1.01,
    '＋ zooms to 125% (matrix + readout), anchored on the stage center',
    { scale: z1.scale, read: z1.read, tx: z1.tx, ty: z1.ty, cx: cx1, cy: cy1 });
  await clickImgBtn('－');
  const z2 = await imgState();
  ok(Math.abs(z2.scale - 1) < 1e-6 && z2.read === '100%' && Math.abs(z2.tx) < 1e-6 && Math.abs(z2.ty) < 1e-6,
    '－ zooms back out to 100% with zero translate', { scale: z2.scale, read: z2.read, tx: z2.tx, ty: z2.ty });

  await ev(`(function(){
    var b = [].filter.call(document.querySelectorAll('.wb-img-bar .wb-btn'), function (x) { return x.textContent === '－'; })[0];
    for (var i = 0; i < 30; i++) b.click();
  })()`, 'zoom lower clamp');
  const zMin = await imgState();
  ok(Math.abs(zMin.scale - 0.25) < 1e-6 && zMin.read === '25%',
    'zoom clamps at 0.25× (readout 25%) after 30 － clicks', { scale: zMin.scale, read: zMin.read });
  await ev(`(function(){
    var b = [].filter.call(document.querySelectorAll('.wb-img-bar .wb-btn'), function (x) { return x.textContent === '＋'; })[0];
    for (var i = 0; i < 40; i++) b.click();
  })()`, 'zoom upper clamp');
  const zMax = await imgState();
  ok(Math.abs(zMax.scale - 8) < 1e-6 && zMax.read === '800%',
    'zoom clamps at 8× (readout 800%)', { scale: zMax.scale, read: zMax.read });
  await clickImgBtn('重置');
  const zReset1 = await imgState();
  ok(Math.abs(zReset1.scale - 1) < 1e-6 && zReset1.tx === 0 && zReset1.ty === 0 && zReset1.read === '100%',
    '重置 restores scale 1, zero translate and 100%', { scale: zReset1.scale, tx: zReset1.tx, ty: zReset1.ty, read: zReset1.read });

  const wheelIn = await ev(`(function(){
    var box = document.querySelector('.wb-img-stage');
    var img = document.querySelector('.wb-img');
    var r = box.getBoundingClientRect();
    var px = img.offsetLeft + 16, py = img.offsetTop + 12;
    var e = new WheelEvent('wheel', { deltaY: -120, clientX: r.left + px, clientY: r.top + py, bubbles: true, cancelable: true });
    var dispatched = box.dispatchEvent(e);
    return { defaultPrevented: e.defaultPrevented, dispatched: dispatched, px: px, py: py };
  })()`, 'wheel zoom in');
  const zw = await imgState();
  const ax = (zw.stageRect.l + wheelIn.px) - zw.imgRect.l;
  const ay = (zw.stageRect.t + wheelIn.py) - zw.imgRect.t;
  ok(wheelIn.defaultPrevented === true && wheelIn.dispatched === false
    && Math.abs(zw.scale - 1.25) < 1e-6 && zw.read === '125%'
    && Math.abs(ax - 16 * 1.25) < 1.5 && Math.abs(ay - 12 * 1.25) < 1.5,
    'wheel up on stage: preventDefault + 125%; the image px (16,12) under the cursor stays under it',
    { probe: wheelIn, scale: zw.scale, read: zw.read, ax: ax, ay: ay });
  const wheelOut = await ev(`(function(){
    var box = document.querySelector('.wb-img-stage');
    var r = box.getBoundingClientRect();
    var e = new WheelEvent('wheel', { deltaY: 120, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true });
    var dispatched = box.dispatchEvent(e);
    return { defaultPrevented: e.defaultPrevented, dispatched: dispatched };
  })()`, 'wheel zoom out');
  const zw2 = await imgState();
  ok(wheelOut.defaultPrevented === true && Math.abs(zw2.scale - 1) < 1e-6 && zw2.read === '100%',
    'wheel down zooms one step out to 100% (also preventDefault)', { scale: zw2.scale, read: zw2.read });

  await clickImgBtn('重置');
  const dragProbe = await ev(`(function(){
    var box = document.querySelector('.wb-img-stage');
    var img = document.querySelector('.wb-img');
    var r = box.getBoundingClientRect();
    var x0 = r.left + 40, y0 = r.top + 40;
    function pe(type, x, y) {
      return new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, button: 0, buttons: 1, bubbles: true, cancelable: true });
    }
    box.dispatchEvent(pe('pointerdown', x0, y0));
    var during = { dragging: box.classList.contains('is-dragging'), cursor: getComputedStyle(box).cursor };
    box.dispatchEvent(pe('pointermove', x0 + 35, y0 + 25));
    var mid = getComputedStyle(img).transform;
    box.dispatchEvent(pe('pointermove', x0 + 50, y0 + 10));
    box.dispatchEvent(pe('pointerup', x0 + 50, y0 + 10));
    var after = { dragging: box.classList.contains('is-dragging'), cursor: getComputedStyle(box).cursor };
    box.dispatchEvent(pe('pointermove', x0 + 200, y0 + 200));
    return { during: during, mid: mid, after: after };
  })()`, 'drag pan');
  const zd = await imgState();
  ok(dragProbe.during.dragging === true && dragProbe.during.cursor === 'grabbing'
    && dragProbe.mid === 'matrix(1, 0, 0, 1, 35, 25)'
    && dragProbe.after.dragging === false && dragProbe.after.cursor === 'grab'
    && Math.abs(zd.tx - 50) < 1e-6 && Math.abs(zd.ty - 10) < 1e-6 && Math.abs(zd.scale - 1) < 1e-6,
    'pointer drag pans: grabbing while down, translate follows deltas (35,25 → 50,10), pointerup ends it, later moves ignored',
    { probe: dragProbe, tx: zd.tx, ty: zd.ty });
  await clickImgBtn('重置');
  const zReset2 = await imgState();
  ok(Math.abs(zReset2.scale - 1) < 1e-6 && zReset2.tx === 0 && zReset2.ty === 0 && zReset2.read === '100%' && zReset2.dragging === false,
    '重置 zeroes the pan after a drag', { scale: zReset2.scale, tx: zReset2.tx, ty: zReset2.ty });

  const bgToggle = await ev(`(function(){
    var stage = document.querySelector('.wb-img-stage');
    function btn() {
      return [].filter.call(document.querySelectorAll('.wb-img-bar .wb-btn'), function (x) { return x.textContent.indexOf('背景') === 0; })[0];
    }
    function snap() {
      var s = getComputedStyle(stage);
      var b = btn();
      return { solid: stage.classList.contains('wb-img-bg-solid'), bgImage: s.backgroundImage,
        bgColor: s.backgroundColor, label: b.textContent, active: b.getAttribute('data-active') };
    }
    var before = snap();
    btn().click();
    var solid = snap();
    btn().click();
    var back = snap();
    return { before: before, solid: solid, back: back };
  })()`, 'background toggle');
  ok(bgToggle.before.solid === false && bgToggle.before.bgImage.indexOf('conic-gradient') === 0
    && bgToggle.before.label === '背景: 棋盘' && bgToggle.before.active === '0'
    && bgToggle.solid.solid === true && bgToggle.solid.label === '背景: 纯色' && bgToggle.solid.active === '1'
    && bgToggle.solid.bgImage === 'none' && bgToggle.solid.bgColor === 'rgb(10, 15, 12)'
    && bgToggle.solid.bgColor !== bgToggle.before.bgColor
    && bgToggle.back.solid === false && bgToggle.back.label === '背景: 棋盘' && bgToggle.back.active === '0'
    && bgToggle.back.bgImage === bgToggle.before.bgImage,
    'background toggle swaps checkerboard ↔ solid (class, label, active, computed background) and toggles back', bgToggle);

  const bgLight = await ev(`(function(){
    var stage = document.querySelector('.wb-img-stage');
    var bIn = [].filter.call(document.querySelectorAll('.wb-img-bar .wb-btn'), function (x) { return x.textContent === '＋'; })[0];
    bIn.click();
    var darkChecker = getComputedStyle(stage).backgroundImage;
    setTheme('light');
    var lightChecker = getComputedStyle(stage).backgroundImage;
    var bgBtn = [].filter.call(document.querySelectorAll('.wb-img-bar .wb-btn'), function (x) { return x.textContent.indexOf('背景') === 0; })[0];
    bgBtn.click();
    var ss = getComputedStyle(stage);
    return {
      theme: document.documentElement.getAttribute('data-wb-theme'),
      darkChecker: darkChecker, lightChecker: lightChecker,
      solidCls: stage.classList.contains('wb-img-bg-solid'),
      lightSolid: ss.backgroundColor, lightSolidImg: ss.backgroundImage
    };
  })()`, 'theme-aware backdrop');
  const zwLight = await imgState();
  ok(bgLight.theme === 'light' && bgLight.darkChecker.indexOf('conic-gradient') === 0
    && bgLight.darkChecker.indexOf('rgb(26, 38, 32)') >= 0
    && bgLight.lightChecker.indexOf('conic-gradient') === 0 && bgLight.lightChecker !== bgLight.darkChecker
    && bgLight.lightChecker.indexOf('rgb(230, 239, 233)') >= 0
    && bgLight.solidCls === true && bgLight.lightSolid === 'rgb(234, 242, 238)' && bgLight.lightSolidImg === 'none'
    && Math.abs(zwLight.scale - 1.25) < 1e-6 && zwLight.read === '125%',
    'backdrop follows data-wb-theme (checker + solid tokens swap dark ↔ light) without remounting the image',
    { theme: bgLight.theme, dark: bgLight.darkChecker.slice(0, 72), light: bgLight.lightChecker.slice(0, 72),
      lightSolid: bgLight.lightSolid, scale: zwLight.scale });

  const staleProbe = await ev(`(function(){
    var oldBox = document.querySelector('.wb-img-stage');
    var oldRead = document.querySelector('.wb-zoom-read');
    var before = oldRead.textContent;
    clearStage();
    var errs = [];
    var stageEl = document.getElementById('wb-stage');
    var r = stageEl.getBoundingClientRect();
    try {
      document.body.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: r.left + 50, clientY: r.top + 50, bubbles: true, cancelable: true }));
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: r.left + 50, clientY: r.top + 50, bubbles: true, cancelable: true }));
      stageEl.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + 50, clientY: r.top + 50, pointerId: 9, button: 0, buttons: 1, bubbles: true, cancelable: true }));
      document.body.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + 99, clientY: r.top + 77, pointerId: 9, buttons: 1, bubbles: true }));
      document.body.dispatchEvent(new PointerEvent('pointerup', { clientX: r.left + 99, clientY: r.top + 77, pointerId: 9, button: 0, buttons: 1, bubbles: true, cancelable: true }));
      stageEl.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, clientX: r.left + 60, clientY: r.top + 60, bubbles: true, cancelable: true }));
    } catch (e) { errs.push(String((e && e.message) || e)); }
    return {
      errs: errs, before: before, oldRead: oldRead.textContent,
      stageChildren: stageEl.childElementCount,
      hasImgStage: !!document.querySelector('.wb-img-stage'),
      oldConnected: oldBox ? oldBox.isConnected : null
    };
  })()`, 'clearStage stale listener probe');
  ok(staleProbe.errs.length === 0 && staleProbe.before === '125%' && staleProbe.oldRead === '125%'
    && staleProbe.stageChildren === 0 && staleProbe.hasImgStage === false && staleProbe.oldConnected === false,
    'clearStage() detaches the stage subtree; window/document wheel+pointer events leave the old readout frozen and throw nothing',
    staleProbe);

  await navigate(await viewerUrl(join(root, 'sample.svg')));
  const svg0 = await until(async () => {
    const s = await imgState();
    return s && s.complete && s.natural[0] > 0 && s.badge === 'SVG' ? s : null;
  }, { label: 'svg image decoded', diag: pageDiag() });
  ok(svg0.natural[0] === 120 && svg0.natural[1] === 80
    && svg0.btns.join('|') === '－|＋|重置|背景: 棋盘' && svg0.read === '100%' && svg0.solid === false
    && Math.abs(svg0.scale - 1) < 1e-6 && svg0.tx === 0 && svg0.ty === 0,
    'SVG renders through the same image stage branch (.wb-img 120×80, fresh controls)',
    { badge: svg0.badge, natural: svg0.natural, btns: svg0.btns });
  await clickImgBtn('＋');
  const svgZoom = await imgState();
  ok(Math.abs(svgZoom.scale - 1.25) < 1e-6 && svgZoom.read === '125%',
    'SVG stage zooms like a raster image', { scale: svgZoom.scale, read: svgZoom.read });

  await navigate(await viewerUrl(join(root, 'sample.csv')));
  const awayState = await until(async () => {
    const s = await ev(`(function(){
      return {
        badge: (document.getElementById('wb-badge') || {}).textContent || null,
        hasImg: !!document.querySelector('.wb-img'),
        hasImgStage: !!document.querySelector('.wb-img-stage'),
        hasTable: !!document.querySelector('.wb-table')
      };
    })()`, 'navigated away');
    return s && s.hasTable ? s : null;
  }, { label: 'navigated to csv', diag: pageDiag() });
  const awayEvents = await ev(`(function(){
    var errs = [];
    window.addEventListener('error', function (e) { errs.push(e.message); });
    try {
      document.body.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: 100, clientY: 100, bubbles: true, cancelable: true }));
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: 100, clientY: 100, bubbles: true, cancelable: true }));
      document.body.dispatchEvent(new PointerEvent('pointerdown', { clientX: 100, clientY: 100, pointerId: 11, button: 0, buttons: 1, bubbles: true, cancelable: true }));
      document.body.dispatchEvent(new PointerEvent('pointermove', { clientX: 140, clientY: 120, pointerId: 11, buttons: 1, bubbles: true }));
      document.body.dispatchEvent(new PointerEvent('pointerup', { clientX: 140, clientY: 120, pointerId: 11, button: 0, buttons: 1, bubbles: true, cancelable: true }));
    } catch (e) { errs.push(String((e && e.message) || e)); }
    return { errs: errs, hasImgStage: !!document.querySelector('.wb-img-stage'), hasTable: !!document.querySelector('.wb-table') };
  })()`, 'events after leaving image');
  ok(awayState.badge === 'TABLE' && awayState.hasImg === false && awayState.hasImgStage === false
    && awayEvents.errs.length === 0 && awayEvents.hasImgStage === false && awayEvents.hasTable === true,
    'navigate() to another file drops the image stage; wheel/pointer on the new page throw nothing',
    { away: awayState, errs: awayEvents.errs });

  await navigate(await viewerUrl(join(root, 'sample.png')));
  const imgBack = await until(async () => {
    const s = await imgState();
    return s && s.complete && s.natural[0] === 64 ? s : null;
  }, { label: 'png remount', diag: pageDiag() });
  await clickImgBtn('＋');
  const backZoom = await imgState();
  ok(imgBack.solid === false && imgBack.bgImage.indexOf('conic-gradient') === 0
    && Math.abs(imgBack.scale - 1) < 1e-6 && imgBack.tx === 0 && imgBack.ty === 0 && imgBack.read === '100%'
    && Math.abs(backZoom.scale - 1.25) < 1e-6 && backZoom.read === '125%',
    're-opening the image mounts a fresh stage (100%, checker backdrop, controls live again)',
    { scale: imgBack.scale, read: imgBack.read, zoom: backZoom.scale });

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
