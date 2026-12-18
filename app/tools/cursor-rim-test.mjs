#!/usr/bin/env node
// cursor-rim-test.mjs — Headless Chrome offline verification for ComposerPrismRim:
//   1. Defaults to 'prism', zero draws before pointer activity, HUD gear row
//      (off/prism/theme) + EN/ZH labels + localStorage persistence across reload
//   2. ZCode form-card geometry targeting (32px border-radius on form > div:last-child)
//      + real Canvas 2D pixel assertions (chromatic border strokes, transparent interior)
//   3. Zero-idle / far-pointer / pointerleave / blur / document.hidden power guard
//   4. 'theme' mode tracks active --color-brand (prism teal -> ember amber) + dark/light
//   5. 'off' mode parks completely + UNMOUNT_SNIPPET full symmetry.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { CdpClient, listTargets } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, rmRf, waitForFixtureDocument, waitForPageTarget } from './find-chrome.mjs';

const APP_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const DAEMON_SRC = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
const UNMOUNT_SNIPPET = vm.runInNewContext(/const UNMOUNT_SNIPPET =([\s\S]*?);\s*const PORT_FILE/.exec(DAEMON_SRC)[1]);

let pass = 0;
let fail = 0;
function ok(cond, label, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { ms = 10_000, every = 60, label = '', diag = null } = {}) {
  const t0 = Date.now();
  let lastErr;
  while (Date.now() - t0 < ms) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { lastErr = e; }
    await sleep(every);
  }
  /* A timeout on a runner nobody can attach to must name the state it timed out
   * on (LESSONS #27, #24 同族). The dump is best-effort and can never mask the
   * original error. */
  let extra = '';
  if (diag) {
    try { extra = ' :: ' + JSON.stringify(await diag()); } catch (e) { extra = ' :: diag unavailable: ' + e.message; }
  }
  throw new Error(`timeout waiting for ${label}${lastErr ? ': ' + lastErr.message : ''}${extra}`);
}

/* One-shot self-report of the rim fixture page, read on the failure path only:
 * which document is attached, payload identity, the rim state machine, and the
 * fixture/composer/settings markers this suite asserts on. Selectors are the
 * suite's own (#form-card, #zprism-rim, #zprism-rim-style, #zp-sc-rim,
 * #fixture-settings-page) — no invented tokens (LESSONS #23). */
const pageDiag = (ev) => async () => {
  const res = await ev(`(function () {
    var z = window.__zprism;
    var el = document.getElementById('zprism-rim');
    var cv = document.querySelector('#zprism-rim canvas');
    var row = document.getElementById('zp-sc-rim');
    var st = null, mode = null;
    if (z && z.rim) {
      try { if (typeof z.rim.state === 'function') st = z.rim.state(); } catch (e) { st = 'err: ' + e.message; }
      try { if (typeof z.rim.get === 'function') mode = z.rim.get(); } catch (e) { mode = 'err: ' + e.message; }
    }
    return {
      ready: document.readyState, href: location.href.slice(-46), vis: document.visibilityState || '?',
      payload: z ? { version: z.version || null, rim: typeof z.rim, hash: z.hash || null, mode: mode, state: st } : null,
      dom: {
        formCard: Boolean(document.getElementById('form-card')),
        composer: Boolean(document.querySelector('[data-testid="v4-composer"]')),
        rim: Boolean(el),
        rimStyle: Boolean(document.getElementById('zprism-rim-style')),
        canvas: cv ? { w: cv.width, h: cv.height } : null,
        display: el ? getComputedStyle(el).display : null,
        settingsPage: Boolean(document.getElementById('fixture-settings-page')),
        settingsCard: Boolean(document.getElementById('zprism-settings-card')),
        rimRow: row ? row.getAttribute('data-value') : null
      },
      dark: document.documentElement.classList.contains('dark')
    };
  })()`);
  if (res.error) throw new Error(res.error);
  return res.value;
};

const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP headless Chrome cursor-rim checks (Chrome not found)');
  process.exit(0);
}

const profile = mkdtempSync(join(tmpdir(), 'zprism-rim-chrome-'));
let httpPort = 0;
const srv = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html class="dark"><head><title>ZCode Rim Test</title><style>
    :root { --color-brand:#2dd4bf; --color-foreground:#f2f2f5; }
    [data-testid="v4-composer"] { position: fixed; left: 100px; top: 120px; width: 520px; }
    .chat-composer-input-surface { position: relative; width: 100%; border-radius: 0px; }
    #form-card { width: 100%; height: 105px; border-radius: 32px; corner-shape: squircle; border: 0.5px solid rgba(255,255,255,0.1); background: #2b2b2b; }
  </style></head><body>
    <div data-testid="v4-session-pane-workspace-main" data-session-id="sess_rimtest1-1111-2222-3333-444444444444">
      <div data-testid="v4-timeline"></div>
      <div data-testid="v4-composer">
        <div class="chat-composer-input-surface">
          <form>
            <div style="position:absolute;inset-inline:0;bottom:100%"></div>
            <div id="form-card">
              <div data-testid="v4-composer-input" contenteditable="true" role="textbox"></div>
            </div>
          </form>
        </div>
      </div>
    </div>
  </body></html>`);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', () => { httpPort = srv.address().port; r(); }));

const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [`http://127.0.0.1:${httpPort}/index.html`]), {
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
  }, { ms: 25_000, label: 'chrome DevTools port', diag: () => ({ exitCode: chrome.exitCode, stderrTail: stderr.slice(-240) }) });
  ok(booted, 'headless Chrome booted');

  const target = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${httpPort}` });

  if (!target) throw new Error(`no page target on cdp ${cdpPort} (waited 15s)`);
  const c = new CdpClient(target.webSocketDebuggerUrl);
  await c.connect();
  await c.send('Page.enable');
  const ev = (expr) => c.evalJson(expr);

  ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${httpPort}`, '#form-card')), 'fixture document committed before boot injection');
  await ev(BOOT_SRC);
  ok(await until(async () => (await ev(`Boolean(window.__zprism && window.__zprism.rim)`)).value === true, { label: 'rim API mounted after boot', diag: pageDiag(ev) }), 'boot.js mounts the rim API before the rim assertions');

  // host settings-page fixture for the native settings card (rim row lives here)
  const SETTINGS_FIXTURE = `(function(){
    var old = document.getElementById('fixture-settings-page');
    if (old) old.remove();
    var pg = document.createElement('div');
    pg.id = 'fixture-settings-page';
    pg.setAttribute('data-testid', 'settings-page');
    pg.innerHTML =
      '<aside><nav>' +
      '<button data-testid="settings-section-nav-general">General</button>' +
      '<button data-testid="settings-section-nav-appearance" aria-current="page">Appearance</button>' +
      '</nav></aside>' +
      '<section><main><div class="mx-auto"><div data-slot="card">host card</div></div></main></section>';
    document.body.appendChild(pg);
    return 'fixture-on';
  })()`;
  const SETTINGS_FIXTURE_OFF = `(function(){
    var old = document.getElementById('fixture-settings-page');
    if (old) old.remove();
    ['zprism-settings-card', 'zprism-settings-style'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.remove();
    });
    return 'fixture-off';
  })()`;
  /* settings-card control driver (C mixed layout): seg rows are button
   * groups — click the matching button and return the container's data-value */
  const fireSetting = (id, v) => `(function(){
    var c = document.getElementById('${id}');
    if (!c) return 'no-control';
    var sel = c.tagName === 'SELECT' ? c : c.querySelector('select');
    if (sel) {
      var setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, '${v}');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return c.getAttribute('data-value');
    }
    var btn = c.querySelector('button[data-v="${v}"]');
    if (!btn) return 'no-option';
    btn.click();
    return c.getAttribute('data-value');
  })()`;

  /* ---- 1. Default state & HUD settings row ------------------------------- */
  console.log('1. default state, HUD row & bilingual labels:');
  {
    const st0 = (await ev(`({
      mode: window.__zprism.rim.get(),
      state: window.__zprism.rim.state(),
      dom: !!document.getElementById('zprism-rim'),
      style: !!document.getElementById('zprism-rim-style'),
      disp: getComputedStyle(document.getElementById('zprism-rim')).display
    })`)).value;
    ok(
      st0.mode === 'prism' && st0.dom && st0.style && !st0.state.visible && st0.state.draws === 0 && st0.disp === 'none',
      'defaults to prism with 0 draws and hidden overlay until pointer moves',
      st0,
    );

    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    const rowEn = (await ev(`(function(){
      var c = document.getElementById('zp-sc-rim');
      return {
        present: !!c,
        val: c && c.getAttribute('data-value'),
        n: c ? c.querySelectorAll('button[data-v]').length : 0,
        lab: document.getElementById('zprism-settings-card').textContent.includes('rim')
      };
    })()`)).value;
    ok(rowEn.present && rowEn.val === 'prism' && rowEn.n === 3 && rowEn.lab, 'settings card renders rim row (off/prism/theme pills) with prism active', rowEn);

    await ev(`window.__zprism.setLang('zh')`);
    await ev('window.__zprism.settings.refresh()');
    const rowZh = (await ev(`(function(){
      var c = document.getElementById('zp-sc-rim');
      return {
        lab: document.getElementById('zprism-settings-card').textContent.includes('边框'),
        prismText: c && c.querySelector('button[data-v="prism"]') && c.querySelector('button[data-v="prism"]').textContent
      };
    })()`)).value;
    ok(rowZh.lab && rowZh.prismText === '棱镜', 'ZH i18n renders 边框 / 棱镜', rowZh);
    await ev(`window.__zprism.setLang('en')`);
    await ev('window.__zprism.settings.refresh()');
    await ev(SETTINGS_FIXTURE_OFF);
  }

  /* ---- 2. Target geometry (32px radius) & Canvas 2D pixels --------------- */
  console.log('2. composer card geometry, 32px radius & Canvas 2D border pixels:');
  {
    await ev(`document.dispatchEvent(new PointerEvent('pointermove', { clientX: 460, clientY: 132, bubbles: true }))`);
    const active = await until(async () => {
      const s = (await ev(`window.__zprism.rim.state()`)).value;
      return s && s.visible && s.draws >= 1 ? s : false;
    }, { ms: 3000, every: 30, label: 'rim active after pointermove', diag: pageDiag(ev) });
    ok(
      Boolean(
        active &&
        active.backend === 'canvas2d' &&
        active.rect &&
        active.rect.radius === 32 &&
        active.rect.exp === 4 &&
        Math.abs(active.rect.left - 96) <= 1 &&
        Math.abs(active.rect.top - 116) <= 1 &&
        Math.abs(active.rect.width - 528) <= 2 &&
        Math.abs(active.rect.height - 113) <= 2
      ),
      'targets form-card with 32px borderRadius and aligns 4px-padded Canvas 2D overlay',
      active,
    );

    const pxSample = (await ev(`(function(){
      var cv = document.querySelector('#zprism-rim canvas');
      var ctx = cv.getContext('2d');
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      // Top border near cursor (local x=360, y=0 -> canvas x=364, y=4.35)
      var near = ctx.getImageData(Math.round(364 * dpr), Math.round(4.35 * dpr), 1, 1).data;
      // Chromatic band ~70px left along top border (local x=290, y=0)
      var mid = ctx.getImageData(Math.round(294 * dpr), Math.round(4.35 * dpr), 1, 1).data;
      // Interior center of input box must remain transparent (not filling box)
      var inside = ctx.getImageData(Math.round(364 * dpr), Math.round(56 * dpr), 1, 1).data;
      // Far left border (local x=40, >300px away from cursor at x=360) must be transparent
      var farEdge = ctx.getImageData(Math.round(44 * dpr), Math.round(4.35 * dpr), 1, 1).data;
      return {
        near: [near[0], near[1], near[2], near[3]],
        mid: [mid[0], mid[1], mid[2], mid[3]],
        insideAlpha: inside[3],
        farAlpha: farEdge[3]
      };
    })()`)).value;
    ok(
      pxSample.near[3] > 180 && pxSample.mid[3] > 80 && pxSample.insideAlpha === 0 && pxSample.farAlpha === 0 &&
      (pxSample.mid[0] !== pxSample.mid[2] || pxSample.near[2] > 180),
      'paints chromatic radial spotlight strictly along rounded border with transparent interior',
      pxSample,
    );

    // Move pointer to top-right squircle corner and verify stroke traces superellipse(2) (diagonal inset ~5.1px, NOT circle ~9.4px)
    await ev(`document.dispatchEvent(new PointerEvent('pointermove', { clientX: 605, clientY: 132, bubbles: true }))`);
    await sleep(80);
    const sqPx = (await ev(`(function(){
      var cv = document.querySelector('#zprism-rim canvas');
      var ctx = cv.getContext('2d');
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      // Card top-right corner in canvas coords is (4 + 520, 4). At 45deg squircle inset = 32*(1-2^(-1/4)) ~ 5.09px
      var maxBox = function (cx, cy) {
        var best = 0;
        for (var dx = -1; dx <= 1; dx++) {
          for (var dy = -1; dy <= 1; dy++) {
            var a = ctx.getImageData(Math.round(cx * dpr) + dx, Math.round(cy * dpr) + dy, 1, 1).data[3];
            if (a > best) best = a;
          }
        }
        return best;
      };
      return { onSqAlpha: maxBox(524 - 5.2, 4 + 5.2), onCircAlpha: maxBox(524 - 9.4, 4 + 9.4) };
    })()`)).value;
    ok(
      sqPx.onSqAlpha > 140 && sqPx.onCircAlpha === 0,
      'traces superellipse(2) squircle corner accurately (5.1px inset lit, 9.4px circle interior unlit)',
      sqPx,
    );
  }

  /* ---- 3. Idle / Stationary / Far / Leave / Blur / Hidden power guard ---- */
  console.log('3. zero-idle, far-skip, pointerleave, blur & document.hidden guards:');
  {
    const d0 = (await ev(`window.__zprism.rim.state().draws`)).value;
    await sleep(220);
    const d1 = (await ev(`window.__zprism.rim.state().draws`)).value;
    ok(d1 === d0, 'stationary cursor triggers 0 idle draws', { d0, d1 });

    // Move far outside (> 350px away from bottom edge 225)
    await ev(`document.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, clientY: 700, bubbles: true }))`);
    const hidFar = await until(async () => !(await ev(`window.__zprism.rim.state().visible`)).value, { ms: 3000, every: 40, label: 'rim hidden on far pointer', diag: pageDiag(ev) });
    const dFar0 = (await ev(`window.__zprism.rim.state().draws`)).value;
    await ev(`document.dispatchEvent(new PointerEvent('pointermove', { clientX: 350, clientY: 720, bubbles: true }))`);
    await sleep(100);
    const dFar1 = (await ev(`window.__zprism.rim.state().draws`)).value;
    ok(hidFar && dFar1 === dFar0, 'far pointer hides rim and skips rAF draws', { hidFar, dFar0, dFar1 });

    // Wake back up inside composer
    await ev(`document.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, clientY: 160, bubbles: true }))`);
    const woke = await until(async () => (await ev(`window.__zprism.rim.state().visible`)).value, { ms: 3000, every: 30, label: 'rim wakes on pointer re-entry', diag: pageDiag(ev) });
    ok(woke, 're-entering proximity wakes rim immediately');

    // pointerleave fades out
    await ev(`document.documentElement.dispatchEvent(new PointerEvent('pointerleave'))`);
    const left = await until(async () => !(await ev(`window.__zprism.rim.state().visible`)).value, { ms: 3000, every: 40, label: 'rim fades on pointerleave', diag: pageDiag(ev) });
    ok(left, 'pointerleave fades out rim');

    // Wake again, then window blur fades out
    await ev(`document.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, clientY: 160, bubbles: true }))`);
    await until(async () => (await ev(`window.__zprism.rim.state().visible`)).value, { ms: 3000, every: 30, label: 'rim wakes before window blur', diag: pageDiag(ev) });
    await ev(`window.dispatchEvent(new Event('blur'))`);
    const blurred = await until(async () => !(await ev(`window.__zprism.rim.state().visible`)).value, { ms: 3000, every: 40, label: 'rim fades on window blur', diag: pageDiag(ev) });
    ok(blurred, 'window blur fades out rim');

    // document.hidden parks immediately & zeroes canvas backing store
    await ev(`document.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, clientY: 160, bubbles: true }))`);
    await until(async () => (await ev(`window.__zprism.rim.state().visible`)).value, { ms: 3000, every: 30, label: 'rim wakes before document.hidden', diag: pageDiag(ev) });
    await ev(`(function(){
      Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return true; } });
      document.dispatchEvent(new Event('visibilitychange'));
    })()`);
    const hiddenSt = (await ev(`({
      st: window.__zprism.rim.state(),
      cw: document.querySelector('#zprism-rim canvas').width
    })`)).value;
    const dH0 = hiddenSt.st.draws;
    await ev(`document.dispatchEvent(new PointerEvent('pointermove', { clientX: 320, clientY: 160, bubbles: true }))`);
    await sleep(100);
    const dH1 = (await ev(`window.__zprism.rim.state().draws`)).value;
    ok(!hiddenSt.st.visible && hiddenSt.cw === 0 && dH1 === dH0, 'document.hidden parks immediately, shrinks canvas to 0, and ignores moves', { hiddenSt, dH1 });

    await ev(`(function(){
      Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return false; } });
      document.dispatchEvent(new Event('visibilitychange'));
    })()`);
    await until(async () => (await ev(`window.__zprism.rim.state().visible`)).value, { ms: 3000, every: 30, label: 'rim wakes after visibility restored', diag: pageDiag(ev) });
  }

  /* ---- 4. Theme mode tracks --color-brand + light/dark + reload persist -- */
  console.log('4. theme mode (--color-brand), dark/light switch & reload persistence:');
  {
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev(fireSetting('zp-sc-rim', 'theme'));
    await ev(`window.__zprism.setTheme('ember')`);
    await ev(`document.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, clientY: 120, bubbles: true }))`);
    await sleep(120);
    const emberPx = (await ev(`(function(){
      var cv = document.querySelector('#zprism-rim canvas');
      var ctx = cv.getContext('2d');
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      // Sample ~60px offset from cursor along top border where pure brand color dominates
      var d = ctx.getImageData(Math.round((204 - 60) * dpr), Math.round(4.35 * dpr), 1, 1).data;
      return { r: d[0], g: d[1], b: d[2], a: d[3], mode: window.__zprism.rim.get() };
    })()`)).value;
    ok(
      emberPx.mode === 'theme' && emberPx.a > 120 && emberPx.r > 200 && emberPx.r > emberPx.b * 2,
      'theme mode paints active ember --color-brand (#f59e0b amber)',
      emberPx,
    );

    // Light theme toggle
    await ev(`document.documentElement.classList.remove('dark')`);
    await sleep(120);
    const lightDrawn = (await ev(`window.__zprism.rim.state()`)).value;
    ok(lightDrawn.visible && lightDrawn.draws > 0, 'theme mode adapts cleanly when host flips dark -> light', lightDrawn);
    await ev(`document.documentElement.classList.add('dark')`);
    await sleep(60);

    // Reload persistence
    await c.send('Page.reload', { ignoreCache: true });
    ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${httpPort}`, '#form-card')), 'fixture document committed again after reload');
    await ev(BOOT_SRC);
    ok(await until(async () => (await ev(`Boolean(window.__zprism && window.__zprism.rim)`)).value === true, { label: 'rim API mounted after reload', diag: pageDiag(ev) }), 'boot.js mounts the rim API again after reload');
    const persisted = (await ev(`({
      mode: window.__zprism.rim.get(),
      ls: localStorage.getItem('__zprism-rim')
    })`)).value;
    ok(persisted.mode === 'theme' && persisted.ls === 'theme', 'rim mode persists across reload via localStorage', persisted);
  }

  /* ---- 5. Off mode & UNMOUNT symmetry ------------------------------------ */
  console.log('5. off mode & UNMOUNT_SNIPPET symmetry:');
  {
    await ev(`window.__zprism.rim.set('off')`);
    const dOff0 = (await ev(`window.__zprism.rim.state().draws`)).value;
    await ev(`document.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, clientY: 160, bubbles: true }))`);
    await sleep(100);
    const stOff = (await ev(`window.__zprism.rim.state()`)).value;
    ok(stOff.mode === 'off' && !stOff.visible && stOff.draws === dOff0, 'off mode suppresses all rim rendering', { dOff0, stOff });

    await ev(`window.__zprism.rim.set('prism')`);
    await ev(`document.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, clientY: 160, bubbles: true }))`);
    await until(async () => (await ev(`window.__zprism.rim.state().visible`)).value, { ms: 3000, every: 30, label: 'rim wakes before unmount', diag: pageDiag(ev) });

    await ev(UNMOUNT_SNIPPET);
    await sleep(60);
    const afterUm = (await ev(`({
      api: !!window.__zprism,
      rim: !!document.getElementById('zprism-rim'),
      rimStyle: !!document.getElementById('zprism-rim-style')
    })`)).value;
    ok(!afterUm.api && !afterUm.rim && !afterUm.rimStyle, 'UNMOUNT_SNIPPET removes #zprism-rim and #zprism-rim-style cleanly', afterUm);
  }

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  try { srv.close(); } catch {}
  await rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
