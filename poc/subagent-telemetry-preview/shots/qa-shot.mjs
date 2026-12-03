// qa-shot.mjs — subagent-telemetry-preview 无头截图 QA(原型专用,不属于 app/ 交付物)。
// 用 app/tools/find-chrome.mjs 起无头 Chrome(不传 --disable-gpu,保住 WebGL2),
// 走 CDP 原生 WebSocket(Node 24 内置):逐页导航 → 收集 console/异常 →
// 量 scrollWidth/innerWidth → 截图存本目录。文件名:页面_主题_宽度_变体.png。
// 用法:node shots/qa-shot.mjs [--only index|a|b|c|none]
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { findChrome, chromeHeadlessArgs, rmRf } from '../../../app/tools/find-chrome.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE); // poc/subagent-telemetry-preview
const ONLY = (process.argv[2] || '').replace('--only=', '').replace('--only', '').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGES = [
  { name: 'index', file: 'index.html', hash: '#shot' },
  { name: 'option-a', file: 'option-a.html', query: 'sample=a&pop=trend', hash: '#shot' },
  { name: 'option-b', file: 'option-b.html', query: 'sample=a&pop=sub', hash: '#shot' },
  { name: 'option-c', file: 'option-c.html', query: 'sample=a&pop=trend&subcard=1', hash: '#shot' },
];

function buildShotList() {
  const shots = [];
  for (const p of PAGES) {
    const base = p.query ? p.file + '?' + p.query : p.file;
    if (!ONLY || ONLY === p.name || ONLY === 'index') {
      shots.push({ page: p.name, url: base + p.hash, theme: 'dark', width: 1440, height: 1000, full: p.name === 'index', out: `${p.name}_dark_1440.png` });
      shots.push({ page: p.name, url: p.file + '?theme=light' + (p.query ? '&' + p.query : '') + p.hash, theme: 'light', width: 1440, height: 1000, full: p.name === 'index', out: `${p.name}_light_1440.png` });
      shots.push({ page: p.name, url: base + p.hash, theme: 'dark', width: 390, height: 844, full: p.name === 'index', out: `${p.name}_dark_390.png` });
    }
    if (!ONLY || ONLY === 'none' || ONLY === p.name) {
      shots.push({ page: p.name, url: p.file + '?sample=none&pop=trend' + p.hash, theme: 'dark', width: 1440, height: 1000, full: false, out: `${p.name}_none_dark_1440.png`, tag: 'none' });
    }
  }
  // 边界场景补充验证:截断(前16/共201)与运行中(圆点)
  if (!ONLY || ONLY === 'variants') {
    shots.push({ page: 'option-a', url: 'option-a.html?sample=truncated&pop=trend#shot', theme: 'dark', width: 1440, height: 1000, full: false, out: 'option-a_trunc_dark_1440.png' });
    shots.push({ page: 'option-b', url: 'option-b.html?sample=truncated&pop=sub#shot', theme: 'dark', width: 1440, height: 1000, full: false, out: 'option-b_trunc_dark_1440.png' });
    shots.push({ page: 'option-b', url: 'option-b.html?sample=active&pop=sub#shot', theme: 'dark', width: 1440, height: 1000, full: false, out: 'option-b_active_dark_1440.png' });
    shots.push({ page: 'option-c', url: 'option-c.html?sample=active&pop=trend&subcard=1#shot', theme: 'dark', width: 1440, height: 1000, full: false, out: 'option-c_active_dark_1440.png' });
    shots.push({ page: 'index', url: 'index.html?sample=truncated#shot', theme: 'dark', width: 1440, height: 1200, full: true, out: 'index_trunc_dark_1440.png' });
    // 配额耗尽预测四态(高压预设)与 B 的「列表:加高」档(7 行可视)
    shots.push({ page: 'option-a', url: 'option-a.html?sample=a&pop=quota&quota=hot#shot', theme: 'dark', width: 1440, height: 1000, full: false, out: 'option-a_quota_hot_dark_1440.png' });
    shots.push({ page: 'option-b', url: 'option-b.html?sample=b&pop=sub&subh=tall#shot', theme: 'dark', width: 1440, height: 1000, full: false, out: 'option-b_tall_dark_1440.png' });
    shots.push({ page: 'option-b', url: 'option-b.html?sample=b&pop=sub&subh=tall&theme=light#shot', theme: 'light', width: 1440, height: 1000, full: false, out: 'option-b_tall_light_1440.png' });
  }
  return shots;
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    ws.addEventListener('message', (ev) => {
      if (typeof ev.data !== 'string') return;
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      } else if (msg.method) {
        this.listeners.forEach((fn) => fn(msg));
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  on(fn) { this.listeners.push(fn); }
}

async function main() {
  const chrome = findChrome();
  if (!chrome) { console.error('findChrome(): 未找到 Chrome/Chromium'); process.exit(1); }
  const profile = mkdtempSync(join(tmpdir(), 'zprism-subtele-qa-'));
  const args = chromeHeadlessArgs(profile, ['--window-size=1440,1000', '--hidden', '--crash-dumps-dir=' + profile]);
  const proc = spawn(chrome, args, { stdio: 'ignore' });
  const portFile = join(profile, 'DevToolsActivePort');
  let port = null, browserPath = null;
  for (let i = 0; i < 50; i++) {
    await sleep(200);
    if (existsSync(portFile)) {
      const lines = readFileSync(portFile, 'utf8').split('\n');
      if (lines[0] && lines[1]) { port = lines[0].trim(); browserPath = lines[1].trim(); break; }
    }
  }
  if (!port) { console.error('DevToolsActivePort 未就绪'); proc.kill('SIGKILL'); process.exit(1); }

  const ws = new WebSocket('ws://127.0.0.1:' + port + browserPath);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('browser ws 连接失败')); });
  const cdp = new CDP(ws);
  await sleep(300);

  const consoleLog = [];   // {shot, kind, text}
  const metrics = [];      // {shot, sw, iw, extra}
  mkdirSync(HERE, { recursive: true });

  for (const shot of buildShotList()) {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const entries = [];
    const onEvent = (msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Runtime.consoleAPICalled') {
        const t = msg.params.type;
        if (t === 'error' || t === 'warning') {
          entries.push({ kind: 'console.' + t, text: (msg.params.args || []).map((a) => a.value != null ? String(a.value) : (a.description || a.type)).join(' ') });
        }
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        entries.push({ kind: 'exception', text: (d.exception && (d.exception.description || d.exception.value)) || d.text || 'unknown' });
      } else if (msg.method === 'Log.entryAdded') {
        const e = msg.params.entry;
        if (e.level === 'error') entries.push({ kind: 'log.error', text: e.text });
      }
    };
    cdp.on(onEvent);
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Log.enable', {}, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: shot.width, height: shot.height, deviceScaleFactor: 1, mobile: shot.width <= 500,
    }, sessionId);
    const url = 'file://' + join(ROOT, shot.url);
    const loaded = new Promise((res) => {
      const fn = (msg) => {
        if (msg.sessionId === sessionId && msg.method === 'Page.loadEventFired') {
          cdp.listeners.splice(cdp.listeners.indexOf(fn), 1);
          res();
        }
      };
      cdp.on(fn);
    });
    await cdp.send('Page.navigate', { url }, sessionId);
    await loaded;
    await sleep(1400); // NOANIM 页面一帧即稳;再留一拍给字体/回退
    const evalRes = await cdp.send('Runtime.evaluate', {
      expression: `JSON.stringify({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
        glCanvas: !!document.querySelector('#pv-popstage canvas'),
        popOpen: (function(){var p=document.getElementById('pv-pop');return p?p.classList.contains('open'):false})(),
        popH: (function(){var p=document.getElementById('pv-pop');return p&&p.classList.contains('open')?p.offsetHeight:-1})(),
        subTabShown: (function(){var b=document.querySelector('.pv-tabs button[data-tab=\\"sub\\"]');return b?b.style.display!=='none':false})(),
        subcardOpen: (function(){var c=document.getElementById('pv-subcard');return c?c.classList.contains('open'):false})(),
        hudSubLine: (function(){var n=document.querySelector('#pv-hud [data-h=\\"subtoday\\"]');return n?getComputedStyle(n).display!=='none':false})()
      })`,
      returnByValue: true,
    }, sessionId);
    let extra = {};
    try { extra = JSON.parse(evalRes.result.value); } catch { extra = { parseError: true }; }
    metrics.push({ shot: shot.out, sw: extra.sw, iw: extra.iw, glCanvas: extra.glCanvas, popOpen: extra.popOpen, popH: extra.popH, subTabShown: extra.subTabShown, subcardOpen: extra.subcardOpen, hudSubLine: extra.hudSubLine });
    entries.forEach((e) => consoleLog.push({ shot: shot.out, ...e }));
    const img = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: Boolean(shot.full),
    }, sessionId);
    writeFileSync(join(HERE, shot.out), Buffer.from(img.data, 'base64'));
    console.log('shot:', shot.out, 'sw=' + extra.sw, 'iw=' + extra.iw, 'popOpen=' + extra.popOpen, 'popH=' + extra.popH);
    await cdp.send('Target.closeTarget', { targetId });
  }

  // 弹卡页签高度对比(B:trend vs sub)
  for (const [tab, q] of [['trend', 'pop=trend'], ['sub', 'pop=sub']]) {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
    const url = 'file://' + join(ROOT, 'option-b.html?sample=a&' + q + '#shot');
    const loaded = new Promise((res) => {
      const fn = (msg) => {
        if (msg.sessionId === sessionId && msg.method === 'Page.loadEventFired') {
          cdp.listeners.splice(cdp.listeners.indexOf(fn), 1);
          res();
        }
      };
      cdp.on(fn);
    });
    await cdp.send('Page.navigate', { url }, sessionId);
    await loaded;
    await sleep(900);
    const r = await cdp.send('Runtime.evaluate', {
      expression: `(document.getElementById('pv-pop')||{offsetHeight:-1}).offsetHeight`,
      returnByValue: true,
    }, sessionId);
    metrics.push({ shot: 'metric: option-b ' + tab + ' tab pop height', sw: '-', iw: '-', popH: r.result.value });
    await cdp.send('Target.closeTarget', { targetId });
  }

  console.log('\n=== metrics ===');
  metrics.forEach((m) => console.log(JSON.stringify(m)));
  console.log('\n=== console entries (error/warning only) ===');
  if (!consoleLog.length) console.log('0 条');
  consoleLog.forEach((e) => console.log('[' + e.shot + '] ' + e.kind + ': ' + String(e.text).slice(0, 300)));

  ws.close();
  proc.kill('SIGKILL');
  await rmRf(profile);
}

main().then(
  () => process.exit(0),
  (e) => { console.error('QA 失败:', e && e.message); process.exit(1); }
);
