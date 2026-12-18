#!/usr/bin/env node
// aura-test.mjs — ComposerAura persistent static under-glow (C 同源分层).
//   1. Defaults: aura off → no layer DOM, no root attr, budget ×1.0
//   2. Settings row (zp-sc-aura switch) renders unchecked and flips on/off:
//      LS key, root data-zp-aura, layer display + computed opacity ×0.42
//   3. Budget arithmetic: aura on → beamAlphaScale 0.66 / aura 0.42×ambient;
//      ambient 35 → 0.147; ambient 0 → aura AND beam both dead; aura off →
//      beam ×1.0 restored (beam keeps drawing while working)
//   4. Shared color source: aura/beam colorVar follow quota thresholds together
//   5. Scene presets: full=on / focus=off / silent=off + exact-match highlight
//   6. Folded-head summary folds in the aura word (beam+rim+aura / aura)
//   7. Whitelist export/import round-trips __zprism-aura
//   8. Remount restoration: DOM wipe → refresh(), re-boot (new generation),
//      settings card wipe → tick remount keeps the switch state
//   9. View gate hides the static layer on covered host routes
//  10. UNMOUNT_SNIPPET symmetry: layer/style/attr cleared, API gone
// Usage: node app/tools/aura-test.mjs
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
const approx = (a, b, eps = 0.004) => Math.abs(Number(a) - Number(b)) < eps;
/* the browser serializes the inline gradient back into rgba() triples —
 * match the serialized form against the diagnostics color array */
const bandHasColor = (bg, rgb) => {
  if (typeof bg !== 'string' || !Array.isArray(rgb) || rgb.length < 3) return false;
  const trip = rgb.slice(0, 3).map((c) => Math.round(c * 255)).join(', ');
  return bg.indexOf(`rgba(${trip}`) >= 0;
};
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
   * on (LESSONS #27, #24 同族). The dump is best-effort and never masks the
   * original error. */
  let extra = '';
  if (diag) {
    try { extra = ' :: ' + JSON.stringify(await diag()); } catch (e) { extra = ' :: diag unavailable: ' + e.message; }
  }
  throw new Error(`timeout waiting for ${label}${lastErr ? ': ' + lastErr.message : ''}${extra}`);
}
/* One-shot self-report of the fixture page, read only after a wait gives up:
 * which document is attached, whether the editor fixture committed, what the
 * root attr / aura layer + style / LS say, and which payload APIs mounted.
 * Probes are the suite's own selectors and fields (no invented tokens, LESSONS #23). */
const pageDiag = (c) => async () => (await c.evalJson(`(function () {
  var z = window.__zprism, root = document.documentElement;
  return {
    ready: document.readyState, href: location.href.slice(-46), vis: document.visibilityState || '?',
    composer: Boolean(document.querySelector('[data-testid="v4-composer-input"]')),
    fixture: Boolean(document.getElementById('fixture-settings-page')),
    attr: root.getAttribute('data-zp-aura'),
    layer: Boolean(document.getElementById('zprism-aura')),
    style: Boolean(document.getElementById('zprism-aura-style')),
    ls: localStorage.getItem('__zprism-aura'),
    payload: z ? { ver: z.version, aura: Boolean(z.aura), beam: Boolean(z.beam) } : null
  };
})()`)).value;

const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP headless Chrome aura checks (Chrome not found)');
  process.exit(0);
}

const SID = 'sess_aura-1111-2222-3333-444444444444';
const profile = mkdtempSync(join(tmpdir(), 'zprism-aura-chrome-'));
let httpPort = 0;
const srv = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html class="dark"><head><title>ZCode Aura Test</title><style>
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
/* slide-switch driver: native checked setter + bubbling change event */
const fireSwitch = (id, on) => `(function(){
  var sw = document.getElementById('${id}');
  if (!sw) return 'no-control';
  var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked').set;
  setter.call(sw, ${on ? 'true' : 'false'});
  sw.dispatchEvent(new Event('change', { bubbles: true }));
  return sw.checked;
})()`;
/* root + layer + diagnostics snapshot in one read */
const AURA_STATE = `(function(){
  var el = document.getElementById('zprism-aura');
  var st = window.__zprism.aura.state();
  return {
    attr: document.documentElement.getAttribute('data-zp-aura'),
    ls: localStorage.getItem('__zprism-aura'),
    api: window.__zprism.aura.get(),
    layer: !!el,
    display: el ? el.style.display : null,
    computedDisplay: el ? getComputedStyle(el).display : 'absent',
    opacity: el ? parseFloat(getComputedStyle(el).opacity) : null,
    bandBg: el && el.querySelector('.zp-aura-band') ? el.querySelector('.zp-aura-band').style.background : null,
    diag: st
  };
})()`;

try {
  let cdpPort = 0;
  const booted = await until(() => {
    const m = devToolsPortMatch(profile, stderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, {
    ms: 25_000,
    label: 'headless chrome DevTools port',
    diag: () => ({ exitCode: chrome.exitCode, stderr: stderr.slice(-200) }),
  });
  ok(booted, 'headless Chrome booted', booted ? '' : stderr.slice(-200));

  const target = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${httpPort}` });
  if (!target) throw new Error(`no page target on cdp ${cdpPort}`);
  const c = new CdpClient(target.webSocketDebuggerUrl);
  await c.connect();
  await c.send('Page.enable');
  const ev = (expr) => c.evalJson(expr);

  ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${httpPort}`, '[data-testid="v4-composer-input"]')), 'fixture document committed before boot injection');
  await ev(BOOT_SRC);
  ok(await until(
    async () => (await ev('Boolean(window.__zprism && window.__zprism.aura && window.__zprism.beam)')).value === true,
    { label: 'boot.js mounts aura + beam APIs', diag: pageDiag(c) },
  ), 'boot.js mounts aura + beam APIs (documented contract)');
  await sleep(100);

  // deterministic slate: aura + fx axes + beam/rim factory state
  await ev(`(function(){
    ['__zprism-aura','__zprism-motion','__zprism-ambient','__zprism-beam','__zprism-rim',
     '__zprism-settings-tab','__zprism-settings-open'].forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) {}
    });
    return 'slate-clean';
  })()`);
  await ev(`(function(){
    window.__zprism.setMotion('full');
    window.__zprism.setAmbient(100);
    window.__zprism.beam.set('off');
    window.__zprism.rim.set('prism');
    return 'axes-reset';
  })()`);
  await ev(`(function(){
    document.hasFocus = function () { return true; };
    window.dispatchEvent(new Event('focus'));
    return 'focused';
  })()`);

  /* ---- 1. defaults ------------------------------------------------------ */
  console.log('1. defaults (aura off, no layer DOM, beam budget ×1.0):');
  {
    const s = (await ev(AURA_STATE)).value;
    ok(
      s.attr === null && s.ls === null && s.api === 'off' && !s.layer &&
      s.diag.running === false && s.diag.alphaScale === 0 && s.diag.beamAlphaScale === 1 &&
      s.diag.auraPeakAlpha === 0 && s.diag.ambient === 100 && s.diag.mode === 'off',
      'factory aura leaves zero DOM/attr and reports the ×1.0 beam budget',
      s,
    );
  }

  /* ---- 2. settings row + switch flip ------------------------------------- */
  console.log('2. settings row (switch renders unchecked, flip drives LS/attr/layer):');
  {
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev(`window.__zprism.settings.tab('fx')`);
    const row = (await ev(`(function(){
      var sw = document.getElementById('zp-sc-aura');
      return {
        present: !!sw,
        checked: sw ? sw.checked : null,
        aria: sw ? sw.getAttribute('aria-label') : null,
        lab: (document.querySelector('.zp-sc-row[data-row="zp-sc-aura"] .zp-sc-lab') || {}).textContent || null
      };
    })()`)).value;
    ok(
      row.present && row.checked === false && !!row.aria && !!row.lab,
      'fx tab renders the zp-sc-aura slide switch unchecked with an aria-label',
      row,
    );

    const flipped = (await ev(fireSwitch('zp-sc-aura', true))).value;
    await sleep(120);
    const s = (await ev(AURA_STATE)).value;
    ok(
      flipped === true && s.ls === 'on' && s.api === 'on' && s.attr === 'on' &&
      s.layer && s.display === 'block' && s.computedDisplay === 'block',
      'switch on persists __zprism-aura=on, sets data-zp-aura and mounts the static layer',
      s,
    );
    ok(
      approx(s.opacity, 0.42) && s.diag.alphaScale === 0.42 && s.diag.running === true &&
      s.diag.beamAlphaScale === 0.66 && approx(s.diag.auraPeakAlpha, 0.126),
      'computed layer opacity equals the budget ×0.42 and the beam dims to ×0.66',
      { opacity: s.opacity, diag: s.diag },
    );
    ok(
      s.diag.rect && s.diag.rect.width === 600 && s.diag.rect.left === 60 &&
      s.diag.rect.top + s.diag.rect.height === 250,
      'layer geometry wraps the composer (±40px x-bleed, +30px below)',
      s.diag.rect,
    );
    ok(
      typeof s.bandBg === 'string' && s.bandBg.indexOf('radial-gradient') === 0 &&
      bandHasColor(s.bandBg, s.diag.color),
      'band background is the runtime gradient built from the beam color source',
      { bandBg: s.bandBg, color: s.diag.color },
    );

    const flippedOff = (await ev(fireSwitch('zp-sc-aura', false))).value;
    await sleep(80);
    const off = (await ev(AURA_STATE)).value;
    ok(
      flippedOff === false && off.ls === 'off' && off.attr === null && off.diag.mode === 'off' &&
      off.diag.running === false && off.diag.beamAlphaScale === 1 && off.display === 'none',
      'switch off clears the attr, parks the layer and restores the ×1.0 beam budget',
      off,
    );
    await ev(fireSwitch('zp-sc-aura', true)); // keep on for the budget sections
    await sleep(80);
  }

  /* ---- 3. budget arithmetic ---------------------------------------------- */
  console.log('3. budget (beam ×0.66 while working, ambient tiers, 0 kills both):');
  {
    // working beam keeps drawing under the ×0.66 budget
    await ev(`window.__zprism.beam.set('theme')`);
    await ev(`(function(){
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-stop" type="button">Stop</button>';
      window.__zprism.unread.sync();
    })()`);
    await sleep(320);
    const beamOn = (await ev(`window.__zprism.beam.state()`)).value;
    ok(
      beamOn.working && beamOn.running && beamOn.draws > 0 && beamOn.beamAlphaScale === 0.66,
      'beam keeps drawing with the ×0.66 budget while the aura is on',
      { working: beamOn.working, running: beamOn.running, draws: beamOn.draws, scale: beamOn.beamAlphaScale },
    );

    // beamAlphaScale flips back to 1 with the aura off (beam stays alive)
    await ev(`window.__zprism.aura.set('off')`);
    await sleep(120);
    const beamDim = (await ev(`window.__zprism.beam.state()`)).value;
    ok(beamDim.running && beamDim.beamAlphaScale === 1, 'aura off restores the beam ×1.0 budget without stopping it', { running: beamDim.running, scale: beamDim.beamAlphaScale });
    await ev(`window.__zprism.aura.set('on')`);

    // ambient 35 → aura ×0.147, beam keeps the P2 alpha axis under the budget
    await ev(`window.__zprism.setAmbient(35)`);
    await sleep(120);
    const s35 = (await ev(AURA_STATE)).value;
    const b35 = (await ev(`window.__zprism.beam.state()`)).value;
    ok(
      approx(s35.opacity, 0.147) && s35.diag.alphaScale === 0.147 && s35.attr === 'on' &&
      b35.alphaScale === 0.35 && b35.beamAlphaScale === 0.66,
      'ambient 35 scales the aura to ×0.147 and the beam budget stacks on the P2 axis',
      { opacity: s35.opacity, diag: s35.diag, beam: { alphaScale: b35.alphaScale, scale: b35.beamAlphaScale } },
    );

    // ambient 0 → both dead
    await ev(`window.__zprism.setAmbient(0)`);
    await sleep(220);
    const s0 = (await ev(AURA_STATE)).value;
    const b0 = (await ev(`window.__zprism.beam.state()`)).value;
    ok(
      s0.attr === null && s0.display === 'none' && s0.diag.running === false && s0.diag.alphaScale === 0 &&
      b0.active === false && b0.running === false,
      'intensity 0 kills the aura layer AND parks the beam (no compensation floor)',
      { aura: { attr: s0.attr, display: s0.display, running: s0.diag.running }, beam: { active: b0.active, running: b0.running } },
    );

    // restore 100: aura relights, beam resumes
    await ev(`window.__zprism.setAmbient(100)`);
    await sleep(160);
    const s100 = (await ev(AURA_STATE)).value;
    const b100 = (await ev(`window.__zprism.beam.state()`)).value;
    ok(
      s100.attr === 'on' && s100.diag.running === true && approx(s100.opacity, 0.42) &&
      b100.running === true,
      'intensity 100 relights the aura and resumes the beam',
      { aura: { attr: s100.attr, opacity: s100.opacity }, beamRunning: b100.running },
    );
    await ev(`window.__zprism.beam.set('off')`);
  }

  /* ---- 4. shared color source -------------------------------------------- */
  console.log('4. color source (aura follows the beam pipeline across quota tiers):');
  {
    await ev(`window.__zprism.beam.set('quota')`);
    await ev(`window.__zprism.setData({ quota: { fiveHour: { used: 600, limit: 1000 }, weekly: { used: 100, limit: 1000 } } })`);
    await sleep(120);
    const warn = (await ev(`(function(){
      var st = window.__zprism.aura.state();
      return {
        beamVar: window.__zprism.beam.state().colorVar,
        auraVar: st.colorVar,
        color: st.color,
        band: document.querySelector('#zprism-aura .zp-aura-band').style.background
      };
    })()`)).value;
    ok(
      warn.beamVar === 'var(--color-warning)' && warn.auraVar === 'var(--color-warning)' &&
      bandHasColor(warn.band, warn.color),
      'quota >50% re-tints the aura band through the same beam color pipeline',
      warn,
    );
    await ev(`window.__zprism.beam.set('off')`);
  }

  /* ---- 5. presets --------------------------------------------------------- */
  console.log('5. scene presets (full=on / focus=off / silent=off + highlight):');
  {
    await ev(`window.__zprism.settings.preset('full')`);
    const full = (await ev(`({
      sw: document.getElementById('zp-sc-aura').checked,
      attr: document.documentElement.getAttribute('data-zp-aura'),
      pill: document.querySelector('.zp-sc-pill[data-preset="full"]').classList.contains('zp-sc-on')
    })`)).value;
    ok(full.sw === true && full.attr === 'on' && full.pill === true, 'full preset turns the aura on and lights its pill', full);

    await ev(`window.__zprism.settings.preset('focus')`);
    const focus = (await ev(`({
      sw: document.getElementById('zp-sc-aura').checked,
      attr: document.documentElement.getAttribute('data-zp-aura'),
      pill: document.querySelector('.zp-sc-pill[data-preset="focus"]').classList.contains('zp-sc-on')
    })`)).value;
    ok(focus.sw === false && focus.attr === null && focus.pill === true, 'focus preset turns the aura off and lights its pill', focus);

    await ev(`window.__zprism.settings.preset('silent')`);
    const silent = (await ev(`({
      sw: document.getElementById('zp-sc-aura').checked,
      pill: document.querySelector('.zp-sc-pill[data-preset="silent"]').classList.contains('zp-sc-on')
    })`)).value;
    ok(silent.sw === false && silent.pill === true, 'silent preset keeps the aura off and lights its pill', silent);

    // drift the aura on → full's exact-match no longer lights until aura matches
    await ev(`window.__zprism.aura.set('on')`);
    const drift = (await ev(`document.querySelector('.zp-sc-pill[data-preset="full"]').classList.contains('zp-sc-on')`)).value;
    ok(drift === false, 'turning only the aura on breaks the full preset exact-match', { drift });
    await ev(`window.__zprism.settings.preset('full')`);
  }

  /* ---- 6. folded-head summary --------------------------------------------- */
  console.log('6. folded-head summary (aura folds into the fx segment):');
  {
    const sumOn = (await ev(`document.getElementById('zp-sc-sum').textContent`)).value;
    ok(/·[^·]*beam\+rim\+aura$/.test(sumOn), 'beam+rim+aura on → summary reads "beam+rim+aura"', sumOn);
    await ev(`window.__zprism.aura.set('off')`);
    const sumOff = (await ev(`document.getElementById('zp-sc-sum').textContent`)).value;
    ok(/beam\+rim$/.test(sumOff) && sumOff.indexOf('aura') < 0, 'aura off appends nothing to the fx segment', sumOff);
    await ev(`window.__zprism.beam.set('off')`);
    await ev(`window.__zprism.rim.set('off')`);
    await ev(`window.__zprism.aura.set('on')`);
    const sumAura = (await ev(`document.getElementById('zp-sc-sum').textContent`)).value;
    ok(/·[^·]*aura$/.test(sumAura) && sumAura.indexOf('silent') < 0, 'aura alone replaces the silent word', sumAura);
    await ev(`window.__zprism.aura.set('off')`);
    const sumSilent = (await ev(`document.getElementById('zp-sc-sum').textContent`)).value;
    ok(/silent$/.test(sumSilent), 'everything off → summary falls back to silent', sumSilent);
    await ev(`window.__zprism.rim.set('prism')`);
  }

  /* ---- 7. whitelist export / import --------------------------------------- */
  console.log('7. whitelist export / import (aura rides __zprism-aura):');
  {
    const exp = (await ev(`(function(){
      var o = JSON.parse(window.__zprism.settings.exportPrefs());
      return { has: '__zprism-aura' in o.settings, v: o.settings['__zprism-aura'] };
    })()`)).value;
    ok(exp.has === true && exp.v === 'off', 'export carries __zprism-aura with the live value', exp);
    const imp = (await ev(`window.__zprism.settings.importPrefs(JSON.stringify({ '__zprism-aura': 'on' }))`)).value;
    const after = (await ev(`window.__zprism.aura.get()`)).value;
    ok(imp.ok === true && after === 'on', 'import applies __zprism-aura=on through the owning setter', { imp, after });
    const illegal = (await ev(`window.__zprism.settings.importPrefs(JSON.stringify({ '__zprism-aura': 'bogus' }))`)).value;
    const fell = (await ev(`window.__zprism.aura.get()`)).value;
    ok(illegal.ok === true && fell === 'off', 'illegal aura value falls back to the off default', { illegal, fell });
    await ev(`window.__zprism.aura.set('on')`);
  }

  /* ---- 8. remount restoration --------------------------------------------- */
  console.log('8. remount restoration (DOM wipe / re-boot / card wipe):');
  {
    // React-style node wipe → refresh() re-creates the static layer + attr
    await ev(`(function(){
      var el = document.getElementById('zprism-aura');
      if (el) el.remove();
      var st = document.getElementById('zprism-aura-style');
      if (st) st.remove();
      document.documentElement.removeAttribute('data-zp-aura');
      return 'wiped';
    })()`);
    const ref = (await ev(`window.__zprism.aura.refresh()`)).value;
    const s = (await ev(AURA_STATE)).value;
    ok(
      ref.mode === 'on' && s.layer && s.attr === 'on' && s.display === 'block' && approx(s.opacity, 0.42),
      'refresh() after a DOM wipe re-mounts the layer with the budget opacity (setter-mode recovery)',
      { ref: { mode: ref.mode, running: ref.running }, state: { attr: s.attr, opacity: s.opacity } },
    );

    // full re-boot (new generation): LS restore re-lights the layer
    await ev(BOOT_SRC);
    await sleep(160);
    const s2 = (await ev(AURA_STATE)).value;
    ok(
      s2.api === 'on' && s2.layer && s2.attr === 'on' && approx(s2.opacity, 0.42) && s2.ls === 'on',
      're-boot (new generation) restores the aura from __zprism-aura and relights the layer',
      { api: s2.api, attr: s2.attr, opacity: s2.opacity },
    );

    // settings card wipe → tick remount keeps the switch state
    await ev(`(function(){ var el = document.getElementById('zprism-settings-card'); if (el) el.remove(); return 'card-wiped'; })()`);
    await ev('window.__zprism.settings.mount()');
    const sw = (await ev(`document.getElementById('zp-sc-aura') ? document.getElementById('zp-sc-aura').checked : null`)).value;
    ok(sw === true, 'settings card remount keeps the aura switch checked', { sw });
  }

  /* ---- 9. view gate -------------------------------------------------------- */
  console.log('9. view gate (covered host route hides the static layer):');
  {
    const res = (await ev(`(function(){
      var pg = document.getElementById('fixture-settings-page');
      if (!pg) return 'no-fixture';
      if (!pg.querySelector('[data-testid="settings-back-button"]')) {
        var b = document.createElement('button');
        b.setAttribute('data-testid', 'settings-back-button');
        pg.insertBefore(b, pg.firstChild);
      }
      window.__zprism.view.sync();
      var el = document.getElementById('zprism-aura');
      var covered = {
        cov: window.__zprism.view.covered(),
        disp: el ? getComputedStyle(el).display : 'absent'
      };
      b.remove();
      window.__zprism.view.sync();
      var chat = { cov: window.__zprism.view.covered(), disp: el ? getComputedStyle(el).display : 'absent' };
      return { covered: covered, chat: chat };
    })()`)).value;
    ok(
      res.covered.cov === true && res.covered.disp === 'none' &&
      res.chat.cov === false && res.chat.disp === 'block',
      'the 19d cover rule hides #zprism-aura on full-page routes and releases it back',
      res,
    );
  }

  /* ---- 10. UNMOUNT symmetry ------------------------------------------------- */
  console.log('10. UNMOUNT_SNIPPET symmetry (layer/style/attr cleared):');
  {
    const before = (await ev(AURA_STATE)).value;
    await ev(UNMOUNT_SNIPPET);
    const after = (await ev(`(function(){
      var root = document.documentElement;
      return {
        layer: !!document.getElementById('zprism-aura'),
        style: !!document.getElementById('zprism-aura-style'),
        attr: root.getAttribute('data-zp-aura'),
        api: typeof window.__zprism
      };
    })()`)).value;
    ok(
      before.layer && before.attr === 'on' &&
      after.layer === false && after.style === false && after.attr === null && after.api === 'undefined',
      'unmount removes the layer + style, clears data-zp-aura and the API',
      { before: { layer: before.layer, attr: before.attr }, after },
    );
  }

  await ev(SETTINGS_FIXTURE_OFF);
  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  try { rmRf(profile); } catch {}
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
