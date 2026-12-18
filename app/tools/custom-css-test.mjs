#!/usr/bin/env node
// custom-css-test.mjs — offline verification for Phase C.2 user custom.css
// hot-reload:
//   1. TOCTOU-safe reader: missing, valid, fingerprint skip, symlink rejection,
//      >256KB rejection vs exact 256KB pass, watcher revision increments & off toggle
//   2. boot.js + sandbox.js: cascade placement at <head> end, revision
//      out-of-order rejection, disable cleanup, UNMOUNT_SNIPPET / SANDBOX_UNMOUNT_SNIPPET
//      symmetry (tested in Headless Chrome when available + VM fallback).
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { CUSTOM_CSS_MAX_BYTES, CustomCssWatcher, readCustomCssSafe } from '../custom-css.mjs';
import { CdpClient, listTargets } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, rmRf, waitForPageTarget } from './find-chrome.mjs';

const APP_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const SANDBOX_SRC = readFileSync(join(APP_DIR, 'payload', 'sandbox.js'), 'utf8');
const DAEMON_SRC = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
const UNMOUNT_SNIPPET = vm.runInNewContext(/const UNMOUNT_SNIPPET =([\s\S]*?);\s*const PORT_FILE/.exec(DAEMON_SRC)[1]);
const SANDBOX_UNMOUNT_SNIPPET = vm.runInNewContext(/const SANDBOX_UNMOUNT_SNIPPET =([\s\S]*?);\s*\n/.exec(DAEMON_SRC)[1]);

let pass = 0;
let fail = 0;
function ok(cond, label, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { ms = 10_000, every = 80, label = '', diag = null } = {}) {
  const t0 = Date.now();
  let lastErr;
  while (Date.now() - t0 < ms) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { lastErr = e; }
    await sleep(every);
  }
  /* A timeout on a runner nobody can attach to must name the page state it
   * timed out on (LESSONS #27). The dump is best-effort and can never mask the
   * original error. */
  let extra = '';
  if (diag) {
    try { extra = ' :: ' + JSON.stringify(await diag()); } catch (e) { extra = ' :: diag unavailable: ' + e.message; }
  }
  throw new Error(`timeout waiting for ${label}${lastErr ? ': ' + lastErr.message : ''}${extra}`);
}

/* ---- 1. Pure Node TOCTOU-safe reader & watcher --------------------------- */
console.log('1. custom.css TOCTOU reader & watcher:');
const dir = mkdtempSync(join(tmpdir(), 'zprism-custom-css-'));
try {
  const cssFile = join(dir, 'custom.css');
  const warnings = [];
  const w = new CustomCssWatcher(cssFile, {
    enabled: true,
    onWarn: (msg) => warnings.push(msg),
  });

  // Missing file initially
  const miss = readCustomCssSafe(cssFile);
  ok(miss.ok && !miss.exists && miss.css === '', 'missing custom.css returns ok/missing');
  ok(w.poll() === true && w.revision === 1 && w.snapshot().css === '', 'watcher seeds rev=1 empty on missing file');
  ok(w.poll() === false && w.revision === 1, 'second poll while still missing is a no-op');

  // Create valid file
  writeFileSync(cssFile, 'body { letter-spacing: 0.01em; }\n');
  const r1 = readCustomCssSafe(cssFile);
  ok(r1.ok && r1.exists && r1.css.includes('letter-spacing') && r1.fingerprint.split(':').length === 5, 'reads valid regular file with dev:ino:mtime:ctime:size fingerprint');
  ok(w.poll() === true && w.revision === 2 && w.snapshot().css.includes('letter-spacing'), 'watcher detects new file and bumps rev=2');
  ok(w.poll() === false && w.revision === 2, 'unchanged fingerprint skips re-read & keeps rev=2');

  // Update file (bump mtime/content)
  writeFileSync(cssFile, 'body { letter-spacing: 0.02em; }\n/* edited */');
  utimesSync(cssFile, new Date(Date.now() + 2000), new Date(Date.now() + 2000));
  ok(w.poll() === true && w.revision === 3 && w.snapshot().css.includes('0.02em'), 'watcher detects update and bumps rev=3');

  // Exact 256KB boundary passes; 256KB + 1 fails
  writeFileSync(cssFile, 'a'.repeat(CUSTOM_CSS_MAX_BYTES));
  utimesSync(cssFile, new Date(Date.now() + 4000), new Date(Date.now() + 4000));
  const atCap = readCustomCssSafe(cssFile);
  ok(atCap.ok && atCap.css.length === CUSTOM_CSS_MAX_BYTES, 'accepts exact 256KB (262144B) custom.css');

  writeFileSync(cssFile, 'a'.repeat(CUSTOM_CSS_MAX_BYTES + 1));
  utimesSync(cssFile, new Date(Date.now() + 6000), new Date(Date.now() + 6000));
  const overCap = readCustomCssSafe(cssFile);
  ok(!overCap.ok && overCap.reason === 'too-large', 'rejects >256KB custom.css', overCap);
  ok(w.poll() === true && w.snapshot().css === '' && warnings.some((m) => m.includes('exceeds')), 'watcher clears CSS & warns on >256KB');

  // Symlink rejection
  const realTarget = join(dir, 'secret.css');
  writeFileSync(realTarget, 'body { color: red; }');
  rmSync(cssFile, { force: true });
  symlinkSync(realTarget, cssFile);
  const symRes = readCustomCssSafe(cssFile);
  ok(!symRes.ok && symRes.reason === 'symlink', 'rejects symlink custom.css', symRes);
  warnings.length = 0;
  w.poll();
  ok(warnings.some((m) => m.includes('symlink')), 'watcher logs symlink rejection');

  // Regular file again + disable toggle preserves file on disk
  rmSync(cssFile, { force: true });
  writeFileSync(cssFile, ':root { --z-test: 1; }');
  w.poll();
  ok(w.snapshot().enabled === true && w.snapshot().css.includes('--z-test'), 'recovers cleanly when symlink replaced with regular file');
  ok(w.setEnabled(false) === true && w.snapshot().enabled === false && w.snapshot().css === '', 'disabling watcher emits empty snapshot');
  ok(readFileSync(cssFile, 'utf8').includes('--z-test'), 'disabling customCss never deletes file on disk');
} finally {
  await rmRf(dir);
}

/* ---- 2. sandbox.js unit checks (revision order & head-end cascade) ------- */
console.log('2. sandbox.js custom.css unit checks:');
{
  const headKids = [];
  const makeEl = (tag) => ({
    tagName: tag.toUpperCase(),
    id: '',
    textContent: '',
    parentNode: null,
    isConnected: false,
    setAttribute(k, v) { if (k === 'id') this.id = v; },
    remove() {
      this.isConnected = false;
      this.parentNode = null;
      const i = headKids.indexOf(this);
      if (i >= 0) headKids.splice(i, 1);
    },
  });
  const doc = {
    head: {
      get lastElementChild() { return headKids[headKids.length - 1] || null; },
      appendChild(el) {
        const i = headKids.indexOf(el);
        if (i >= 0) headKids.splice(i, 1);
        el.isConnected = true;
        el.parentNode = this;
        headKids.push(el);
      },
    },
    documentElement: {
      setAttribute() {},
      removeAttribute() {},
      getAttribute() { return null; },
      appendChild(el) { doc.head.appendChild(el); },
    },
    createElement(t) { return makeEl(t); },
    getElementById(id) { return headKids.find((e) => e.id === id) || null; },
    querySelectorAll(sel) {
      const ids = sel.split(',').map((s) => s.trim().replace(/^#/, ''));
      return headKids.filter((e) => ids.includes(e.id));
    },
  };
  const hostStyle = makeEl('style');
  doc.head.appendChild(hostStyle);
  const win = { document: doc };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(SANDBOX_SRC, win);

  const s1 = win.__zprismSandbox.applyCustomCss({ enabled: true, revision: 3, css: '#x{padding:2px}' });
  ok(s1.customCssMounted && s1.customCssRev === 3 && doc.head.lastElementChild.id === 'zprism-custom-css', 'sandbox mounts custom.css at end of <head>');

  const sStale = win.__zprismSandbox.applyCustomCss({ enabled: true, revision: 2, css: '#x{padding:99px}' });
  ok(sStale.customCssRev === 3 && doc.getElementById('zprism-custom-css').textContent === '#x{padding:2px}', 'sandbox ignores out-of-order revision (2 < 3)');

  const sOff = win.__zprismSandbox.applyCustomCss({ enabled: false, revision: 4, css: '' });
  ok(!sOff.customCssMounted && !doc.getElementById('zprism-custom-css'), 'sandbox removes #zprism-custom-css when disabled');

  win.__zprismSandbox.applyCustomCss({ enabled: true, revision: 5, css: '#x{padding:3px}' });
  vm.runInNewContext(SANDBOX_UNMOUNT_SNIPPET, win);
  ok(!doc.getElementById('zprism-custom-css') && !win.__zprismSandbox, 'SANDBOX_UNMOUNT_SNIPPET cleans #zprism-custom-css');
}

/* ---- 3. Headless Chrome cascade, out-of-order rev & UNMOUNT -------------- */
const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP headless Chrome checks (Chrome not found)');
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

console.log('3. headless Chrome boot.js custom.css cascade & unmount:');
const profile = mkdtempSync(join(tmpdir(), 'zprism-ccss-chrome-'));
let httpPort = 0;
const srv = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html class="dark"><head><style id="host-style">#box{margin:10px;padding:12px}</style></head><body><div id="box">hi</div></body></html>');
});
await new Promise((r) => srv.listen(0, '127.0.0.1', () => { httpPort = srv.address().port; r(); }));

const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [`http://127.0.0.1:${httpPort}/`]), {
  stdio: ['ignore', 'ignore', 'pipe'],
});
let stderr = '';
chrome.stderr.on('data', (c) => { stderr += c; });

try {
  let cdpPort = 0;
  const booted = await until(() => {
    const m = devToolsPortMatch(profile, stderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, {
    ms: 25_000,
    label: 'chrome DevTools port',
    diag: async () => ({ exitCode: chrome.exitCode, stderrTail: stderr.slice(-240) }),
  });
  ok(booted, 'headless Chrome booted');

  const target = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${httpPort}` });

  if (!target) throw new Error(`no page target on cdp ${cdpPort} (waited 15s)`);
  const c = new CdpClient(target.webSocketDebuggerUrl);
  await c.connect();
  const ev = (expr) => c.evalJson(expr);

  /* One-shot self-report of the fixture page, read only when a wait times out:
   * which document is attached, whether the payload mounted, and the custom.css
   * style element / snapshot this suite's waits depend on. Selectors are the
   * suite's own (no invented tokens, LESSONS #23). */
  const pageDiag = () => async () => {
    const res = await ev(`(function () {
      var z = window.__zprism, box = document.getElementById('box');
      var st = document.getElementById('zprism-custom-css');
      return {
        ready: document.readyState, href: location.href.slice(-46), vis: document.visibilityState || '?',
        port: location.port,
        box: box ? { pad: getComputedStyle(box).paddingTop, text: box.textContent } : null,
        payload: z ? { ver: z.version, hash: z.hash || null, setCustomCss: typeof z.setCustomCss } : null,
        cssState: z && typeof z.getCustomCss === 'function' ? z.getCustomCss() : null,
        cssEl: st ? { inHead: st.parentElement === document.head, last: document.head.lastElementChild === st, len: st.textContent.length } : null,
      };
    })()`);
    if (res.error) throw new Error(res.error);
    return res.value;
  };

  // Wait for the initial navigation off about:blank to commit our fixture page
  // before injecting BOOT_SRC (otherwise eval lands in about:blank and is wiped
  // milliseconds later when http://127.0.0.1:<httpPort>/ commits).
  const pageReady = await until(async () => (await ev(`location.port === '${httpPort}' && document.readyState !== 'loading' && !!document.getElementById('box')`)).value === true, {
    label: 'fixture page navigated and ready before boot',
    diag: pageDiag(),
  });
  ok(pageReady, 'fixture page navigated and ready before boot');

  await ev(BOOT_SRC);
  // boot.js defers its mount to DOMContentLoaded when the document is still
  // loading — wait for the API instead of racing it (Chrome timing dependent).
  const mounted = await until(async () => (await ev('!!window.__zprism')).value === true, {
    label: 'boot.js API mounted after deferred boot',
    diag: pageDiag(),
  });
  ok(mounted, 'boot.js API mounts after deferred boot');

  const rRev2 = (await ev(`window.__zprism.setCustomCss({ enabled: true, revision: 2, css: '#box{padding:4px}' })`)).value;
  const stylePos = (await ev(`(function(){
    var st = document.getElementById('zprism-custom-css');
    return {
      inHead: st && st.parentElement === document.head,
      isLast: document.head.lastElementChild === st,
      pad: getComputedStyle(document.getElementById('box')).paddingTop
    };
  })()`)).value;
  ok(rRev2.mounted && stylePos.inHead && stylePos.isLast && stylePos.pad === '4px', 'custom.css appends at <head> tail and beats host CSS cascade', stylePos);

  // Even if another <style> is appended before rev=3, rev=3 re-anchors to <head> tail
  await ev(`(function(){ var s = document.createElement('style'); s.id='late-host'; s.textContent='#box{padding:20px}'; document.head.appendChild(s); })()`);
  const rOutOfOrder = (await ev(`window.__zprism.setCustomCss({ enabled: true, revision: 1, css: '#box{padding:99px}' })`)).value;
  ok(rOutOfOrder.revision === 2, 'ignores out-of-order revision (1 < 2)', rOutOfOrder);

  const rRev3 = (await ev(`window.__zprism.setCustomCss({ enabled: true, revision: 3, css: '#box{padding:6px}' })`)).value;
  const pad3 = (await ev(`({ last: document.head.lastElementChild && document.head.lastElementChild.id, pad: getComputedStyle(document.getElementById('box')).paddingTop })`)).value;
  ok(rRev3.revision === 3 && pad3.last === 'zprism-custom-css' && pad3.pad === '6px', 'hot update re-anchors to <head> end and wins cascade', pad3);

  // Disable removes node cleanly
  const rOff = (await ev(`window.__zprism.setCustomCss({ enabled: false, revision: 4, css: '' })`)).value;
  const padOff = (await ev(`({ mounted: !!document.getElementById('zprism-custom-css'), pad: getComputedStyle(document.getElementById('box')).paddingTop })`)).value;
  ok(!rOff.mounted && !padOff.mounted && padOff.pad === '20px', 'disable removes #zprism-custom-css and restores host style', padOff);

  // Re-enable then UNMOUNT_SNIPPET sweeps it cleanly
  await ev(`window.__zprism.setCustomCss({ enabled: true, revision: 5, css: '#box{padding:2px}' })`);
  await ev(UNMOUNT_SNIPPET);
  const afterUm = (await ev(`({ cssEl: !!document.getElementById('zprism-custom-css'), api: !!window.__zprism })`)).value;
  ok(!afterUm.cssEl && !afterUm.api, 'UNMOUNT_SNIPPET removes #zprism-custom-css symmetrically', afterUm);

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  await rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
