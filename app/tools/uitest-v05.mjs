#!/usr/bin/env node
// uitest-v05.mjs — drive the injected prism payload over CDP and verify the
// v0.5.0 omni layer: bare URL/path activation (CSS Custom Highlight API,
// zero DOM mutation), hit-testing click routing, the floating workbench
// panel fed by an in-test streaming gateway (the production probe: does the
// app renderer's iframe reach 127.0.0.1?), the right-click menu (copy /
// @mention stub-captured, no real clipboard or composer writes), panel vs
// external link targeting, meta-loss degradation, and unmount→fresh-boot.
// Synthetic MOUSE events only — a synthetic Escape trips the desktop CLI's
// interrupt shortcut in this very renderer (v0.4.4-session lesson). The test
// pushes its own gateway meta; run it while the daemon is paused so the 60s
// data cycle can't overwrite the meta mid-run (resume afterwards restores
// the production gateway meta). Restores everything it touches. Screenshots
// into $ZPRISM_TEST_ROOT/logs/. Env: ZPRISM_TEST_PORT, ZPRISM_TEST_ROOT.
import { join } from 'node:path';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, mkdirSync, chmodSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';
import { readStampedBoot } from './boot-stamp.mjs';
import { OmniGateway } from '../omni.mjs';
import { renderWorkbenchHtml } from '../omni-workbench.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it05';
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

/* ---- fixtures + in-test gateway ------------------------------------------- */
const fxDir = mkdtempSync(join(tmpdir(), 'zprism-omni-ui-'));
const fxTxt = join(fxDir, 'omni-note.txt');
const fxCsv = join(fxDir, 'omni-data.csv');
writeFileSync(fxTxt, 'omni uitest fixture\nline2 中文\nline3');
writeFileSync(fxCsv, 'id,name\n1,alpha\n2,beta\n');
const gw = new OmniGateway({ workbenchRenderer: renderWorkbenchHtml });
const gwInfo = await gw.start();

const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));
const ev = (expr) => c.evalJson(expr);
const BOOT = readStampedBoot(new URL('../payload/boot.js', import.meta.url));
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
// keep in sync with daemon.mjs UNMOUNT_SNIPPET (incl. the omni additions)
const UNMOUNT =
  '(function(){ try { if (typeof window.__zpCleanup === "function") window.__zpCleanup(); } catch (e) {}' +
  'try { delete window.__zpCleanup; } catch (e) { window.__zpCleanup = undefined; }' +
  'try { delete window.__zprism; } catch (e) { window.__zprism = undefined; }' +
  "['zprism-theme-style','zprism-hud-style','zprism-hud','zprism-vial-style','zprism-vial','zprism-vial-pop','zprism-vial-dock','zprism-wb-style','zprism-wb-trigger','zprism-wb-outline'].forEach(function(id){var el=document.getElementById(id);if(el)el.remove();});" +
  "document.querySelectorAll('#zprism-omni-style').forEach(function(el){el.remove();});" +
  'try{if(window.CSS&&CSS.highlights){CSS.highlights.delete("zp-omni-url");CSS.highlights.delete("zp-omni-path");}}catch(e){}' +
  'document.querySelectorAll("[data-zprism-owned]").forEach(function(el){el.remove();});' +
  'document.querySelectorAll("diffs-container").forEach(function(h){var sr=h.shadowRoot;if(!sr)return;' +
  'sr.querySelectorAll("[data-zprism-owned]").forEach(function(el){el.remove();});' +
  'sr.querySelectorAll("pre.zp-wfold").forEach(function(p){p.classList.remove("zp-wfold");});' +
  'try{sr.adoptedStyleSheets=sr.adoptedStyleSheets.filter(function(s){return !s.__zprism;});}catch(e){}});' +
  '["data-zprism-folded","data-zprism-sticky","data-zprism-pulse","data-zp-omni-hover"].forEach(function(a){document.querySelectorAll("["+a+"]").forEach(function(el){el.removeAttribute(a);});});' +
  'document.documentElement.removeAttribute("data-zprism-theme"); })()';

// fixture card pinned on-screen (hit-testing needs real viewport coordinates),
// text carrying one abs path, one URL, one relative path
const fixtureJs = `(function(){
  var old = document.getElementById('zp-omni-fixture'); if (old) old.remove();
  var fx = document.createElement('div');
  fx.id = 'zp-omni-fixture';
  // NOT data-zprism-owned: the omni scan excludes prism-owned UI, and this
  // card must be scannable. Cleanup removes it explicitly.
  fx.style.cssText = 'position:fixed;left:10px;bottom:120px;z-index:2147482000;max-width:none;' +
    'white-space:nowrap;width:max-content;' +
    'background:var(--color-panel,#18231d);color:var(--color-foreground,#d7e2dc);border:1px solid var(--color-border,#2b3b32);' +
    'border-radius:8px;padding:8px 12px;font-size:12px;font-family:ui-monospace,monospace';
  fx.textContent = 'omni fixture: 打开 ${fxTxt.replace(/'/g, "\\'")} 看看,再访问 https://example.com/omni-path 与相对路径 src/app/omni.js 试试';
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
  // long paths wrap inside the card: the union box's center can fall in a
  // line gap — hit the center of a real line fragment instead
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
const pollStats = async (want, timeoutMs = 4000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await ev('window.__zprism.omni.stats()');
    if (r.value && r.value.paths >= want.paths && r.value.urls >= want.urls) return r.value;
    await sleep(150);
  }
  return (await ev('window.__zprism.omni.stats()')).value;
};

const setMetaJs = (meta) =>
  `window.__zprism.omni.setMeta(${meta ? JSON.stringify(meta) : 'null'})`;
const leaseJs = (ttlMs = 90_000) => `window.__zprismTestLease = { owner: 'uitest-v05', until: Date.now() + ${ttlMs} }; 'leased'`;
const releaseLeaseJs = `try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; } 'released'`;
const LS_KEYS = ['__zprism-omni-meta', '__zprism-omni-linktarget', '__zprism-omni-panel'];

let lsSnap = null;
let savedData = null;

await ev(leaseJs(90_000));
{
  const snapRes = await ev(`(function(keys){
    var ls = {};
    for (var i = 0; i < keys.length; i++) ls[keys[i]] = localStorage.getItem(keys[i]);
    return JSON.stringify({ ls: ls, data: window.__zprism && window.__zprism.data ? window.__zprism.data : null });
  })(${JSON.stringify(LS_KEYS)})`);
  const parsed = JSON.parse(snapRes.value);
  lsSnap = parsed.ls;
  savedData = parsed.data;
}

let pass = true;

try {

// 1. version
{
  const r = await ev('window.__zprism && window.__zprism.version');
  check(`payload mounted with version ${BOOT_VERSION}`, r.value === BOOT_VERSION, String(r.value ?? r.error));
  if (r.value !== BOOT_VERSION) { console.error('payload version mismatch — aborting (daemon may re-inject mid-run)'); process.exit(1); }
}

// 2. omni API surface
{
  const r = await ev('(function(){ var o = window.__zprism.omni; return o && typeof o.configure === "function" && typeof o.setMeta === "function" && typeof o.meta === "function" && typeof o.stats === "function" && typeof o.scan === "function" && typeof o.open === "function" && o.panel && typeof o.panel.open === "function" && typeof o.panel.close === "function" ? "ok" : "missing"; })()');
  check('omni API surface (configure/setMeta/meta/stats/scan/open/panel)', r.value === 'ok', String(r.value ?? r.error));
}

// 2b. sweep leftovers from a crashed earlier run: an open panel (fixed,
// top z-index) would shadow the fixture card and poison hover/click steps,
// and a stale meta would route clicks at the dead gateway
{
  await ev('(function(){ var ids=["zprism-omni-panel","zprism-omni-menu","zprism-omni-toast"]; ids.forEach(function(id){ var el=document.getElementById(id); if(el) el.remove(); }); return "swept"; })()');
  await ev(setMetaJs(null));
  await sleep(100);
}

// 3. push test-gateway meta + highlight registration on the fixture
{
  await ev(setMetaJs({ baseUrl: gwInfo.baseUrl, token: gwInfo.token }));
  const n = await ev(fixtureJs);
  const st = await pollStats({ paths: 2, urls: 1 });
  check('fixture scanned: ≥2 paths + ≥1 URL tracked', st && st.paths >= 2 && st.urls >= 1, JSON.stringify(st));
  const hl = await ev('(function(){ if(!window.CSS||!CSS.highlights) return "no-api"; var u=CSS.highlights.get("zp-omni-url"), p=CSS.highlights.get("zp-omni-path"); return JSON.stringify({u:u?u.size:-1,p:p?p.size:-1}); })()');
  const hlVal = JSON.parse(hl.value || '{}');
  check('CSS.highlights registries populated (url+path)', hlVal.u > 0 && hlVal.p > 0, hl.value ?? hl.error);
  const dom = await ev('(function(){ var fx=document.getElementById("zp-omni-fixture"); var old=fx.innerHTML; return old.indexOf("<")===old.lastIndexOf("<") ? "no-mutation" : old.slice(0,80); })()');
  check('zero DOM mutation in fixture text', dom.value === 'no-mutation', String(dom.value ?? dom.error));
}

// 4. hover cursor attribute (synthetic mousemove over the path)
{
  const pt = (await ev(rangeCenterJs(fxTxt))).value;
  if (pt) {
    await ev(`(function(){ document.documentElement.removeAttribute('data-zp-omni-hover');
      var el = document.elementFromPoint(${pt.x}, ${pt.y}) || document.body;
      el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: ${pt.x}, clientY: ${pt.y} }));
      return document.documentElement.hasAttribute('data-zp-omni-hover') ? 'on' : 'off'; })()`);
    // second move needed only if throttled — wait past the 120ms throttle and retry
    await sleep(150);
    const r2 = await ev(`(function(){ var el = document.elementFromPoint(${pt.x}, ${pt.y}) || document.body;
      el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: ${pt.x}, clientY: ${pt.y} }));
      return document.documentElement.hasAttribute('data-zp-omni-hover') ? 'on' : 'off'; })()`);
    check('hover over token sets cursor attribute', r2.value === 'on', String(r2.value ?? r2.error));
  } else check('hover over token sets cursor attribute', false, 'no range rect');
}

// 5. stubs for open/copy/exec (no real external side effects); idempotent so
// a crashed earlier run can't stack stub-on-stub and lose the true originals
await ev(`(function(){
  if (!window.__zpOrigOpen) window.__zpOrigOpen = window.open;
  window.__zpOpened = [];
  window.open = function(u, t) { window.__zpOpened.push({ u: String(u), t: String(t) }); return null; };
  if (navigator.clipboard) { if (!window.__zpOrigClip) window.__zpOrigClip = navigator.clipboard.writeText.bind(navigator.clipboard);
    window.__zpClip = []; navigator.clipboard.writeText = function(t) { window.__zpClip.push(String(t)); return Promise.resolve(); }; }
  if (!window.__zpOrigExec) window.__zpOrigExec = document.execCommand.bind(document);
  window.__zpExec = [];
  document.execCommand = function(cmd, f, v) { window.__zpExec.push({ cmd: cmd, value: v == null ? null : String(v) }); return true; };
  return 'stubbed';
})()`);

// 6. panel mode: click path → panel opens, iframe reaches gateway (hello)
{
  const pt = (await ev(rangeCenterJs(fxTxt))).value;
  const opened0 = await ev('window.__zpOpened.length');
  if (!pt) { check('coordinate fetch', false, 'no range rect'); } else await ev(mouse(pt.x, pt.y, 'click'));
  await sleep(300);
  const p1 = await ev('(function(){ var p = document.getElementById("zprism-omni-panel"); return p ? { display: p.style.display, src: (p.querySelector("iframe")||{}).src || "" } : null; })()');
  console.log('  [step6] pt =', JSON.stringify(pt), ' p1 raw =', JSON.stringify(p1), ' meta =', JSON.stringify((await ev('window.__zprism.omni.meta()')).value), ' dbg =', JSON.stringify(pt ? (await ev(`window.__zprism.omni._debug(${pt.x}, ${pt.y})`)).value : null));
  check('click path → floating panel opens with viewer URL', p1.value && p1.value.display === 'flex' && p1.value.src.includes('/viewer?') && p1.value.src.includes('token='), JSON.stringify(p1.value ?? p1.error));
  await sleep(5200); // outlive the 4.5s watchdog: hello means the iframe route works
  const p2 = await ev('(function(){ var p = document.getElementById("zprism-omni-panel"); var t = document.getElementById("zprism-omni-toast"); return { open: !!p && p.style.display === "flex", toast: t ? t.textContent : "" }; })()');
  check('panel survived watchdog (iframe→127.0.0.1 works, hello received)', p2.value && p2.value.open && !String(p2.value.toast).includes('系统浏览器'), JSON.stringify(p2.value ?? p2.error));
  check('gateway served the panel (hits increased)', gwInfo.hits !== gw.hits, `hits=${gw.hits}`);
  await shot('v05-panel-open');
}

// 7. panel close via ✕ (mouse)
{
  const btn = await ev('(function(){ var b = document.getElementById("zp-omni-pclose"); if (!b) return null; var r = b.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()');
  if (btn.value) {
    await ev(mouse(btn.value.x, btn.value.y, 'click'));
    await sleep(200);
  }
  const p = await ev('(function(){ var p = document.getElementById("zprism-omni-panel"); return p ? p.style.display : "gone"; })()');
  check('panel ✕ closes', p.value === 'none' || p.value === 'gone', String(p.value ?? p.error));
}

// 8. external mode: click path → window.open with viewer URL, no panel
{
  await ev('window.__zprism.omni.configure({ linkTarget: "external" })');
  await ev('window.__zpOpened.length = 0');
  const pt = (await ev(rangeCenterJs(fxTxt))).value;
  if (!pt) { check('coordinate fetch', false, 'no range rect'); } else await ev(mouse(pt.x, pt.y, 'click'));
  await sleep(250);
  const opened = await ev('JSON.stringify(window.__zpOpened)');
  const arr = JSON.parse(opened.value || '[]');
  check('external mode click → system browser (window.open /viewer)', arr.length === 1 && arr[0].u.includes('/viewer?') && arr[0].u.includes(`path=${encodeURIComponent(fxTxt)}`), opened.value ?? opened.error);
  const p = await ev('document.getElementById("zprism-omni-panel") ? document.getElementById("zprism-omni-panel").style.display : "gone"');
  check('external mode click → no panel', p.value === 'none' || p.value === 'gone', String(p.value ?? p.error));
  await ev('window.__zprism.omni.configure({ linkTarget: "panel" })');
}

// 9. URL click → window.open raw URL
{
  await ev('window.__zpOpened.length = 0');
  const pt = (await ev(rangeCenterJs('https://example.com/omni-path'))).value;
  if (!pt) { check('coordinate fetch', false, 'no range rect'); } else await ev(mouse(pt.x, pt.y, 'click'));
  await sleep(250);
  const opened = await ev('JSON.stringify(window.__zpOpened)');
  const arr = JSON.parse(opened.value || '[]');
  check('URL click → window.open raw URL (no viewer wrap)', arr.length === 1 && arr[0].u === 'https://example.com/omni-path', opened.value ?? opened.error);
}

// 10. context menu: copy path (stub-captured) + close via outside pointerdown
{
  const pt = (await ev(rangeCenterJs(fxTxt))).value;
  if (!pt) { check('coordinate fetch', false, 'no range rect'); } else await ev(mouse(pt.x, pt.y, 'contextmenu'));
  await sleep(200);
  const m = await ev('(function(){ var m = document.getElementById("zprism-omni-menu"); return m ? { rows: m.querySelectorAll(".zp-omni-item").length, labels: Array.from(m.querySelectorAll(".zp-omni-item span:last-child")).map(function(s){return s.textContent;}) } : null; })()');
  check('context menu on path (items ≥4, 检视台+复制路径+引用 present)', m.value && m.value.rows >= 4 && m.value.labels.some((l) => l.includes('检视台')) && m.value.labels.some((l) => l.includes('复制绝对路径')) && m.value.labels.some((l) => l.includes('@引用')), JSON.stringify(m.value ?? m.error));
  await shot('v05-context-menu');
  // click 复制绝对路径
  const row = await ev('(function(){ var rows = document.querySelectorAll("#zprism-omni-menu .zp-omni-item"); for (var i=0;i<rows.length;i++){ if (rows[i].textContent.indexOf("复制绝对路径") >= 0) { var r = rows[i].getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; } } return null; })()');
  if (row.value) await ev(mouse(row.value.x, row.value.y, 'click'));
  await sleep(200);
  const clip = await ev('JSON.stringify(window.__zpClip || [])');
  const clipDbg = await ev(`(function(){ return JSON.stringify({ hasClip: !!navigator.clipboard, stubbed: navigator.clipboard ? String(navigator.clipboard.writeText).indexOf('__zpClip') >= 0 : false, execCalls: (window.__zpExec||[]).map(function(x){return x.cmd;}) }); })()`);
  console.log('  [copy] clip =', clip.value, ' dbg =', clipDbg.value);
  check('menu 复制路径 → clipboard captured', (JSON.parse(clip.value || '[]')).includes(fxTxt), clip.value ?? clip.error);
  const gone = await ev('document.getElementById("zprism-omni-menu") === null');
  check('menu closes after action', gone.value === true, String(gone.value ?? gone.error));
}

// 11. @mention insert (exec stub — no real composer write)
{
  const pt = (await ev(rangeCenterJs(fxTxt))).value;
  if (!pt) { check('coordinate fetch', false, 'no range rect'); } else await ev(mouse(pt.x, pt.y, 'contextmenu'));
  await sleep(200);
  const row = await ev('(function(){ var rows = document.querySelectorAll("#zprism-omni-menu .zp-omni-item"); for (var i=0;i<rows.length;i++){ if (rows[i].textContent.indexOf("@引用") >= 0) { var r = rows[i].getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; } } return null; })()');
  if (row.value) await ev(mouse(row.value.x, row.value.y, 'click'));
  await sleep(200);
  const execs = await ev('JSON.stringify(window.__zpExec)');
  const calls = JSON.parse(execs.value || '[]');
  check('@引用 menu → insertText call captured', calls.some((x) => x.cmd === 'insertText' && x.value === '@' + fxTxt + ' '), execs.value ?? execs.error);
}

// 11b. Phase B.1: external open-with menu & header-only POST /open-with (mock spawn)
{
  const fakeApps = join(fxDir, 'Apps');
  const cliPath = join(fakeApps, 'Cursor.app', 'Contents', 'Resources', 'app', 'bin', 'cursor');
  mkdirSync(join(cliPath, '..'), { recursive: true });
  writeFileSync(cliPath, '#!/bin/sh\nexit 0\n');
  chmodSync(cliPath, 0o755);
  mkdirSync(join(fakeApps, 'Ghostty.app', 'Contents'), { recursive: true });
  const spawns = [];
  const gwOpen = new OmniGateway({
    workbenchRenderer: renderWorkbenchHtml,
    openWith: {
      appsDirs: [fakeApps],
      platform: 'darwin',
      noCache: true,
      spawnImpl: (command, args, opts) => {
        spawns.push({ command, args, opts });
        return { on() {}, unref() {} };
      },
    },
  });
  const openInfo = await gwOpen.start();
  try {
    await ev(setMetaJs({ baseUrl: openInfo.baseUrl, token: openInfo.token }));
    await sleep(200);
    const appsCount = (await ev('window.__zprism.omni.apps().length')).value;
    check('Phase B: omni.setMeta loads /open-with/apps list', appsCount === 2, `apps=${appsCount}`);

    await ev(`(function(){
      var fx = document.getElementById('zp-omni-fixture');
      if (fx) fx.textContent = 'open-with check: ' + ${JSON.stringify(fxTxt)} + ':18:4 end';
      window.__zprism.omni.scan();
    })()`);
    await sleep(120);
    const pt = (await ev(rangeCenterJs(fxTxt))).value;
    if (!pt) { check('Phase B: coordinate fetch for line:col link', false, 'no range rect'); }
    else await ev(mouse(pt.x, pt.y, 'contextmenu'));
    await sleep(200);
    const openRow = await ev('(function(){ var rows = document.querySelectorAll("#zprism-omni-menu .zp-omni-item"); for (var i=0;i<rows.length;i++){ if (rows[i].textContent.indexOf("Cursor :18:4") >= 0) { var r = rows[i].getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; } } return null; })()');
    check('Phase B: context menu renders external editor item with :18:4', Boolean(openRow.value), JSON.stringify(openRow.value));
    if (openRow.value) {
      await ev(mouse(openRow.value.x, openRow.value.y, 'click'));
      await sleep(250);
    }
    const realFx = realpathSync(fxTxt);
    check(
      'Phase B: clicking external editor fires header-authed POST /open-with with -g file:18:4',
      spawns.length === 1 && spawns[0].command === cliPath && spawns[0].args[0] === '-g' && spawns[0].args[1] === `${realFx}:18:4`,
      JSON.stringify(spawns),
    );
  } finally {
    await gwOpen.stop();
    await ev(setMetaJs({ baseUrl: gwInfo.baseUrl, token: gwInfo.token }));
    await ev(fixtureJs);
    await ev('window.__zprism.omni.scan()');
    await sleep(150);
  }
}

// 12. meta loss → graceful toast, no crash
{
  await ev(setMetaJs(null));
  await sleep(100);
  await ev('document.getElementById("zprism-omni-toast") && document.getElementById("zprism-omni-toast").classList.remove("show")');
  const pt = (await ev(rangeCenterJs(fxTxt))).value;
  if (!pt) { check('coordinate fetch', false, 'no range rect'); } else await ev(mouse(pt.x, pt.y, 'click'));
  await sleep(250);
  const t = await ev('(function(){ var t = document.getElementById("zprism-omni-toast"); return t ? t.textContent : ""; })()');
  check('no meta click → 网关未就绪 toast', String(t.value ?? '').includes('网关未就绪'), String(t.value ?? t.error));
  await ev(setMetaJs({ baseUrl: gwInfo.baseUrl, token: gwInfo.token }));
}

// 13. open() API direct
{
  await ev('window.__zpOpened.length = 0');
  await ev(`window.__zprism.omni.open(${JSON.stringify(fxTxt)})`);
  await sleep(250);
  const opened = await ev('JSON.stringify(window.__zpOpened)');
  const arr = JSON.parse(opened.value || '[]');
  check('omni.open(path) routes like a click (panel target → panel opened)', arr.length === 0, `opened=${opened.value}`);
  const p = await ev('(function(){ var p = document.getElementById("zprism-omni-panel"); return p ? p.style.display + "|" + ((p.querySelector("iframe")||{}).src||"") : "gone"; })()');
  check('omni.open(path) opens panel with viewer URL', String(p.value ?? '').startsWith('flex|') && String(p.value).includes('/viewer?'), String(p.value ?? p.error));
  await ev('window.__zprism.omni.panel.close()');
}

// 14. unmount → fresh boot: API + meta cache + rescan
{
  await ev(UNMOUNT);
  await sleep(150);
  await ev(BOOT);
  await sleep(1200); // boot scan (300ms) + LS meta cache read
  const v = await ev('window.__zprism && window.__zprism.version');
  check('fresh boot re-mounts ' + BOOT_VERSION, v.value === BOOT_VERSION, String(v.value ?? v.error));
  const m = await ev('window.__zprism.omni.meta()');
  check('LS meta cache survived unmount→boot', m.value && m.value.baseUrl === gwInfo.baseUrl, JSON.stringify(m.value ?? m.error));
  const st = await pollStats({ paths: 2, urls: 1 });
  check('fresh boot rescans fixture', st && st.paths >= 2 && st.urls >= 1, JSON.stringify(st));
}

// 15. UNMOUNT leaves nothing behind
{
  await ev(UNMOUNT);
  await sleep(150);
  const left = await ev('(function(){ var ids = ["zprism-omni-style","zprism-omni-panel","zprism-omni-menu","zprism-omni-toast"]; var left = ids.filter(function(id){ return document.getElementById(id); }); var hl = (window.CSS && CSS.highlights) ? !!(CSS.highlights.get("zp-omni-url") || CSS.highlights.get("zp-omni-path")) : false; return JSON.stringify({ left: left, hl: hl, hover: document.documentElement.hasAttribute("data-zp-omni-hover") }); })()');
  const lv = JSON.parse(left.value || '{}');
  check('unmount cleanup (els/highlights/hover attr)', lv.left.length === 0 && lv.hl === false && lv.hover === false, left.value ?? left.error);
  // remount for the production daemon (it will re-inject on version check anyway)
  await ev(BOOT);
  await sleep(600);
}
} finally {
/* ---- cleanup ----------------------------------------------------------- */
await ev(`(function(snap, data, testBase){
  var fx = document.getElementById('zp-omni-fixture'); if (fx) fx.remove();
  if (window.__zpOrigOpen) { window.open = window.__zpOrigOpen; delete window.__zpOrigOpen; delete window.__zpOpened; }
  if (window.__zpOrigClip && navigator.clipboard) { navigator.clipboard.writeText = window.__zpOrigClip; delete window.__zpOrigClip; delete window.__zpClip; }
  if (window.__zpOrigExec) { document.execCommand = window.__zpOrigExec; delete window.__zpOrigExec; delete window.__zpExec; }
  try {
    var rm = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf('__zprism-omni-open:') === 0 && (k.indexOf(testBase) >= 0 || k.indexOf('https://example.com/omni-path') >= 0)) rm.push(k);
    }
    for (var j = 0; j < rm.length; j++) localStorage.removeItem(rm[j]);
    if (snap) {
      for (var sk in snap) {
        if (snap[sk] === null) localStorage.removeItem(sk);
        else localStorage.setItem(sk, snap[sk]);
      }
    }
  } catch (e) {}
  if (window.__zprism && window.__zprism.omni) {
    var origMeta = null;
    try { origMeta = snap && snap['__zprism-omni-meta'] ? JSON.parse(snap['__zprism-omni-meta']) : null; } catch (e) {}
    window.__zprism.omni.setMeta(origMeta);
    window.__zprism.omni.configure({ enabled: true, linkTarget: (snap && snap['__zprism-omni-linktarget'] === 'external') ? 'external' : 'panel' });
  }
  if (data && window.__zprism && window.__zprism.setData) window.__zprism.setData(data);
  try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; }
  return 'clean';
})(${JSON.stringify(lsSnap)}, ${JSON.stringify(savedData)}, ${JSON.stringify(gwInfo.baseUrl)})`).catch(() => {});
await ev(releaseLeaseJs).catch(() => {});
await gw.stop();
rmSync(fxDir, { recursive: true, force: true });
}

const fails = results.filter((r) => !r.ok);
console.log(`\nv05 omni: ${results.length - fails.length}/${results.length} pass` + (fails.length ? ` — FAILURES: ${fails.map((f) => f.name).join('; ')}` : ''));
await shot('v05-final');
c.close();
process.exit(fails.length ? 1 : 0);
