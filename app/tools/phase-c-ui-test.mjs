#!/usr/bin/env node
// phase-c-ui-test.mjs — Headless Chrome offline verification for Phase C:
//   1. config.default.json defaults (customCss='off', unreadBadge='on', beam='off')
//   2. Composer draft guard: debounce save, reload restore + clear, normal clear
//      prevents false refill, 15m TTL expiration pruning
//   3. Composer Working Beam: HUD gear BEAM row (off/theme/quota), idle 0 GPU,
//      working start/stop fade & park, unfocused ~20fps throttling, hidden 0 draw
//      pause, quota threshold colors (--color-brand/--color-warning/--color-danger),
//      webglcontextlost -> SVG fallback
//   4. Unread title (N): unfocused turn completion increments (1)/(2), MutationObserver
//      defends against host title overwrite, focus clears, disabled suppresses
//   5. UNMOUNT_SNIPPET full symmetry (zero residual DOM/styles/title prefix).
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
const DEF_CFG = JSON.parse(readFileSync(join(APP_DIR, 'config.default.json'), 'utf8'));
const UNMOUNT_SNIPPET = vm.runInNewContext(/const UNMOUNT_SNIPPET =([\s\S]*?);\s*const PORT_FILE/.exec(DAEMON_SRC)[1]);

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

console.log('1. Phase C config defaults:');
ok(DEF_CFG.customCss === 'off', 'config.default.json defaults customCss="off"');
ok(DEF_CFG.unreadBadge === 'on', 'config.default.json defaults unreadBadge="on"');

const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP headless Chrome Phase C UI checks (Chrome not found)');
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

const SID = 'sess_phasec11-1111-2222-3333-444444444444';
const profile = mkdtempSync(join(tmpdir(), 'zprism-phasec-chrome-'));
let httpPort = 0;
const srv = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html class="dark"><head><title>ZCode Test</title><style>
    :root { --color-brand:#2dd4bf; --color-warning:#f59e0b; --color-destructive:#ef4444; }
    [data-testid="v4-composer"] { width: 520px; height: 100px; position: fixed; left: 100px; top: 120px; }
    .chat-composer-input-surface { width: 100%; height: 100%; border-radius: 16px; }
  </style></head><body>
    <div data-testid="v4-session-pane-workspace-main" data-session-id="${SID}">
      <div data-testid="v4-timeline"></div>
      <div data-testid="v4-composer">
        <div class="chat-composer-input-surface">
          <div data-testid="v4-composer-input" contenteditable="true" role="textbox"></div>
          <div id="btn-slot"><button data-testid="v4-composer-send" type="submit">Send</button></div>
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
  await c.send('Page.enable');
  const ev = (expr) => c.evalJson(expr);

  /* One-shot self-report of the Phase C fixture page, read only when a wait
   * times out: document, payload identity, and the beam/settings/unread state
   * the waits below actually depend on. Selectors are the suite's own (no
   * invented tokens, LESSONS #23). */
  const pageDiag = () => async () => {
    const res = await ev(`(function () {
      var z = window.__zprism, sc = document.getElementById('zp-sc-beam');
      var beamEl = document.getElementById('zprism-beam');
      var btn = document.getElementById('btn-slot') && document.getElementById('btn-slot').firstElementChild;
      return {
        ready: document.readyState, href: location.href.slice(-46), vis: document.visibilityState || '?',
        title: document.title,
        payload: z ? { ver: z.version, hash: z.hash || null, beam: !!(z.beam && typeof z.beam.state === 'function') } : null,
        beam: z && z.beam && typeof z.beam.state === 'function' ? z.beam.state() : null,
        beamEl: beamEl ? { cls: String(beamEl.className), kids: beamEl.childElementCount } : null,
        beamRow: sc ? sc.getAttribute('data-value') : null,
        settingsCard: Boolean(document.getElementById('zprism-settings-card')),
        settingsFixture: Boolean(document.getElementById('fixture-settings-page')),
        input: (document.querySelector('[data-testid="v4-composer-input"]') || {}).textContent || null,
        btn: btn ? btn.getAttribute('data-testid') : null,
      };
    })()`);
    if (res.error) throw new Error(res.error);
    return res.value;
  };

  ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${httpPort}`, '[data-testid="v4-composer-input"]')), 'fixture document committed before boot injection');
  await ev(BOOT_SRC);
  ok(await until(async () => (await ev('Boolean(window.__zprism && window.__zprism.beam)')).value === true, {
    label: 'boot.js beam API mounted',
    diag: pageDiag(),
  }), 'boot.js mounts the beam API before the draft assertions');

  // host settings-page fixture for the native settings card (BEAM row lives here)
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

  /* ---- 2. Draft Guard ---------------------------------------------------- */
  console.log('2. composer draft guard (save / restore / normal clear / TTL):');
  {
    // Seed an expired entry and verify pruning
    await ev(`localStorage.setItem('__zprism-pending-drafts', JSON.stringify({
      'sess_expired': { text: 'old', at: Date.now() - 20 * 60 * 1000, doc: 'old_doc' }
    }))`);
    const pruned = (await ev(`window.__zprism.draft.list()`)).value;
    ok(!pruned.sess_expired, 'expired (>15m) draft entries are pruned');

    // Type draft -> debounce saves -> reload -> restore & delete
    await ev(`(function(){
      var inp = document.querySelector('[data-testid="v4-composer-input"]');
      inp.textContent = 'unsent prompt across restart';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(420);
    const saved = (await ev(`JSON.parse(localStorage.getItem('__zprism-pending-drafts') || '{}')`)).value;
    ok(saved[SID] && saved[SID].text === 'unsent prompt across restart', 'debounced mirror persists draft by sessionId', saved);

    // Reload page (simulates gentle app restart: new window / empty input)
    await c.send('Page.reload', { ignoreCache: true });
    ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${httpPort}`, '[data-testid="v4-composer-input"]')), 'fixture document committed again after reload');
    await ev(BOOT_SRC);
    const afterRestore = (await ev(`({
      text: document.querySelector('[data-testid="v4-composer-input"]').textContent,
      ls: localStorage.getItem('__zprism-pending-drafts')
    })`)).value;
    ok(afterRestore.text === 'unsent prompt across restart' && afterRestore.ls === null, 're-attach restores draft into empty input and clears entry', afterRestore);

    // Normal send/clear in current generation prevents false restore after reload
    await ev(`(function(){
      var inp = document.querySelector('[data-testid="v4-composer-input"]');
      inp.textContent = '';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(100);
    await c.send('Page.reload', { ignoreCache: true });
    ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${httpPort}`, '[data-testid="v4-composer-input"]')), 'fixture document committed again after reload');
    await ev(BOOT_SRC);
    const afterClear = (await ev(`document.querySelector('[data-testid="v4-composer-input"]').textContent`)).value;
    ok(afterClear === '', 'normal input clear deletes draft and prevents false restore');
  }

  /* ---- 3. HUD BEAM row + Working Beam lifecycle / power tiers / SVG ------ */
  console.log('3. ComposerWorkingBeam (opt-in, power tiers, quota colors, SVG fallback):');
  {
    const defBeam = (await ev(`({ st: window.__zprism.beam.state(), dom: !!document.getElementById('zprism-beam') })`)).value;
    ok(defBeam.st.mode === 'off' && !defBeam.st.active && !defBeam.st.running && !defBeam.dom, 'Beam defaults to OFF with zero DOM/GPU');

    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    const row = (await ev(`(function(){
      var c = document.getElementById('zp-sc-beam');
      return { val: c && c.getAttribute('data-value'), hasAll: !!c && c.querySelectorAll('button[data-v]').length === 3 };
    })()`)).value;
    ok(row.hasAll && row.val === 'off', 'settings card renders 1 BEAM row (off/theme/quota pills) with off active', row);

    // Enable theme beam via the card pills while idle → must stay parked (0 GPU)
    await ev(fireSetting('zp-sc-beam', 'theme'));
    await sleep(100);
    const idleSt = (await ev(`window.__zprism.beam.state()`)).value;
    ok(idleSt.mode === 'theme' && !idleSt.active && !idleSt.running && idleSt.draws === 0, 'idle BEAM stays parked at 0 GPU draws', idleSt);

    // Ensure focused state for 60fps check
    await ev(`(function(){
      window.__origHasFocus = document.hasFocus;
      document.hasFocus = function () { return true; };
      window.dispatchEvent(new Event('focus'));
    })()`);

    // Mount v4-stop → working=true → active & drawing
    await ev(`(function(){
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-stop" type="button">Stop</button>';
      window.__zprism.unread.sync();
    })()`);
    await sleep(320);
    const runFocused = (await ev(`window.__zprism.beam.state()`)).value;
    ok(runFocused.working && runFocused.active && runFocused.running && runFocused.draws >= 5 && runFocused.fade > 0.5, 'active BEAM fades in and draws while focused', runFocused);

    // Unfocused ~20fps throttling check
    await ev(`(function(){
      document.hasFocus = function () { return false; };
      window.dispatchEvent(new Event('blur'));
    })()`);
    const d0 = (await ev(`window.__zprism.beam.state().draws`)).value;
    await sleep(450);
    const stUnfocused = (await ev(`window.__zprism.beam.state()`)).value;
    const deltaUnfocused = stUnfocused.draws - d0;
    ok(stUnfocused.throttledUnfocused && deltaUnfocused >= 3 && deltaUnfocused <= 13, 'unfocused BEAM throttles to ~20fps', { deltaUnfocused, stUnfocused });

    // Hidden state 100% pause check
    await ev(`(function(){
      Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return true; } });
      document.dispatchEvent(new Event('visibilitychange'));
    })()`);
    await sleep(60);
    const dHidden0 = (await ev(`window.__zprism.beam.state().draws`)).value;
    const runningHidden = (await ev(`window.__zprism.beam.state().running`)).value;
    await sleep(250);
    const dHidden1 = (await ev(`window.__zprism.beam.state().draws`)).value;
    ok(!runningHidden && dHidden1 === dHidden0, 'document.hidden pauses BEAM 100% (0 draws)', { runningHidden, dHidden0, dHidden1 });

    // Restore visible + focused
    await ev(`(function(){
      Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return false; } });
      document.hasFocus = function () { return true; };
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    })()`);
    await sleep(120);

    // Quota color mode sampling (--color-warning and --color-danger/--color-destructive)
    await ev(`window.__zprism.beam.set('quota')`);
    await ev(`window.__zprism.setData({ quota: { fiveHour: { used: 600, limit: 1000 }, weekly: { used: 100, limit: 1000 } } })`);
    const qWarn = (await ev(`window.__zprism.beam.state()`)).value;
    await ev(`window.__zprism.setData({ quota: { fiveHour: { used: 900, limit: 1000 }, weekly: { used: 100, limit: 1000 } } })`);
    const qCrit = (await ev(`window.__zprism.beam.state()`)).value;
    ok(
      qWarn.colorVar === 'var(--color-warning)' && qWarn.color[0] > 0.8 && qWarn.color[1] > 0.4 &&
      qCrit.colorVar.includes('--color-danger') && qCrit.color[0] > 0.8 && qCrit.color[1] < 0.4,
      'quota BEAM tracks --color-warning and --color-danger/--color-destructive dynamically',
      { qWarn, qCrit },
    );

    // WebGL context loss → SVG fallback
    const hadGl = (await ev(`window.__zprism.beam.state().backend === 'webgl2'`)).value;
    if (hadGl) {
      await ev(`(function(){
        var cv = document.querySelector('#zprism-beam canvas');
        cv.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
      })()`);
      await sleep(60);
    }
    const svgSt = (await ev(`({
      backend: window.__zprism.beam.state().backend,
      svgRect: !!document.querySelector('#zprism-beam .zp-beam-rect'),
      hasGlClass: document.getElementById('zprism-beam')?.classList.contains('zp-beam-gl')
    })`)).value;
    ok(svgSt.backend === 'svg' && svgSt.svgRect && !svgSt.hasGlClass, 'falls back to SVG rounded-rect stroke on WebGL unavailable/contextlost', svgSt);

    // Stop working → fades out & parks rAF cleanly (0 GPU)
    await ev(`(function(){
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-composer-send" type="submit">Send</button>';
      window.__zprism.unread.sync();
    })()`);
    const parked = await until(async () => {
      const s = (await ev(`window.__zprism.beam.state()`)).value;
      return !s.active && !s.running && s.fade === 0;
    }, { ms: 5000, every: 60, label: 'BEAM parked (inactive, rAF stopped, fade 0)', diag: pageDiag() });
    ok(parked, 'BEAM fades out and parks rAF at 0 GPU after work stops');

    // Dirty-checked geometry updates: steady active frames perform 0 redundant
    // style/SVG writes once fade-in settles; real resize updates rect immediately.
    await ev(`(function(){
      window.__zprism.beam.set('theme');
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-stop" type="button">Stop</button>';
      window.__zprism.unread.sync();
    })()`);
    await until(async () => {
      const s = (await ev(`window.__zprism.beam.state()`)).value;
      return s && s.active && s.running && s.fade === 1;
    }, { ms: 3000, every: 40, label: 'BEAM active and fully faded in', diag: pageDiag() });
    await ev(`(function(){
      var b = document.getElementById('zprism-beam');
      window.__zpAttrWrites = 0;
      var mo = new MutationObserver(function(muts){
        for (var i = 0; i < muts.length; i++) {
          if (muts[i].attributeName !== 'style' || muts[i].target === b) window.__zpAttrWrites++;
        }
      });
      if (b) mo.observe(b, { attributes: true, subtree: true, attributeFilter: ['style', 'viewBox', 'x', 'y', 'width', 'height', 'rx', 'ry'] });
      window.__zpBeamObs = mo;
    })()`);
    await sleep(450);
    const steadyWrites = (await ev(`window.__zpAttrWrites`)).value;
    await ev(`(function(){
      var comp = document.querySelector('[data-testid="v4-composer"]');
      comp.style.height = '136px';
      window.dispatchEvent(new Event('resize'));
    })()`);
    await sleep(100);
    const afterResize = (await ev(`({
      writes: window.__zpAttrWrites,
      h: window.__zprism.beam.state().rect && window.__zprism.beam.state().rect.height
    })`)).value;
    await ev(`(function(){
      if (window.__zpBeamObs) window.__zpBeamObs.disconnect();
      var comp = document.querySelector('[data-testid="v4-composer"]');
      comp.style.height = '100px';
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-composer-send" type="submit">Send</button>';
      window.__zprism.unread.sync();
    })()`);
    ok(
      steadyWrites === 0 && afterResize.writes > 0 && afterResize.h === 144,
      'steady active BEAM skips redundant DOM/SVG writes and updates immediately on resize',
      { steadyWrites, afterResize },
    );
  }

  /* ---- 4. Unread Title (N) ---------------------------------------------- */
  console.log('4. Unread title badge (N):');
  {
    await ev(`(function(){
      document.hasFocus = function () { return false; };
      document.title = 'ZCode Test';
      window.__zprism.unread.clear();
    })()`);

    // Turn 1 while unfocused → (1) ZCode Test
    await ev(`(function(){
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-stop" type="button">Stop</button>';
      window.__zprism.unread.sync();
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-composer-send" type="submit">Send</button>';
      window.__zprism.unread.sync();
    })()`);
    ok((await ev(`document.title`)).value === '(1) ZCode Test', 'adds (1) prefix on unfocused completion');

    // Host tries overwriting title → MutationObserver re-applies (1)
    await ev(`document.title = 'Host Overwrote'`);
    await sleep(40);
    ok((await ev(`document.title`)).value === '(1) Host Overwrote', 'MutationObserver defends (1) prefix against host title overwrite');

    // Turn 2 while unfocused → (2)
    await ev(`(function(){
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-stop" type="button">Stop</button>';
      window.__zprism.unread.sync();
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-composer-send" type="submit">Send</button>';
      window.__zprism.unread.sync();
    })()`);
    ok((await ev(`document.title`)).value === '(2) Host Overwrote', 'increments to (2) on second unfocused completion');

    // Focus clears badge
    await ev(`(function(){
      document.hasFocus = function () { return true; };
      window.dispatchEvent(new Event('focus'));
    })()`);
    ok((await ev(`document.title`)).value === 'Host Overwrote', 'window focus clears (N) title prefix');

    // Disabled unreadBadge suppresses prefix
    await ev(`(function(){
      window.__zprism.unread.configure({ enabled: false });
      document.hasFocus = function () { return false; };
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-stop" type="button">Stop</button>';
      window.__zprism.unread.sync();
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-composer-send" type="submit">Send</button>';
      window.__zprism.unread.sync();
    })()`);
    ok((await ev(`document.title`)).value === 'Host Overwrote', 'unreadBadge=off suppresses (N) prefix');
  }

  /* ---- 5. UNMOUNT closure ----------------------------------------------- */
  console.log('5. UNMOUNT_SNIPPET full closure:');
  {
    await ev(`(function(){
      window.__zprism.unread.configure({ enabled: true });
      document.hasFocus = function () { return false; };
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-stop" type="button">Stop</button>';
      window.__zprism.unread.sync();
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-composer-send" type="submit">Send</button>';
      window.__zprism.unread.sync();
      window.__zprism.setCustomCss({ enabled: true, revision: 10, css: 'body{opacity:0.99}' });
      window.__zprism.beam.set('theme');
    })()`);
    await ev(UNMOUNT_SNIPPET);
    const rem = (await ev(`({
      beam: !!document.getElementById('zprism-beam'),
      beamStyle: !!document.getElementById('zprism-beam-style'),
      customCss: !!document.getElementById('zprism-custom-css'),
      hud: !!document.getElementById('zprism-hud'),
      title: document.title,
      api: !!window.__zprism
    })`)).value;
    ok(
      !rem.beam && !rem.beamStyle && !rem.customCss && !rem.hud && !rem.api && !/^\(\d+\)/.test(rem.title),
      'UNMOUNT_SNIPPET removes Beam, custom.css, HUD, and (N) title prefix completely',
      rem,
    );
  }

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  await rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
