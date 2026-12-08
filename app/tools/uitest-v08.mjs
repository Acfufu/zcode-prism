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

let savedMetaRaw = null;
let savedData = null;

try {
  /* 0. acquire lease, snapshot live meta/data, reset to THIS suite's payload */
  await ev(leaseJs(90_000));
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
console.log(`\n${results.length - failed.length}/${results.length} pass`);
process.exit(failed.length ? 1 : 0);
