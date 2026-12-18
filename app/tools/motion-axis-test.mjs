#!/usr/bin/env node
// motion-axis-test.mjs — P2 motion level & optical intensity axes (v0.18.0).
//   1. Defaults: motion=full / ambient=100, no root attrs, no motion style
//   2. motion=off parks every rAF: beam / rim / vial running=false (zero GPU),
//      root data-zp-motion="off" + transition-killing style, vial static paint
//   3. ambient=0 with motion=full behaves the same (data-zp-ambient="0")
//   4. motion=subtle + ambient=35 scale the engines (alphaScale/speedScale),
//      vial drops bubbles and ignores poke
//   5. full/100 restores animated behavior (beam running, vial poke spawns bubbles)
//   6. Settings card wiring: motion/ambient seg rows, presets, language auto
//   7. UNMOUNT_SNIPPET symmetry: root attrs, --zp-ambient and style removed
// Usage: node app/tools/motion-axis-test.mjs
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
 * root axis attrs / motion style say, and which payload APIs mounted. Probes
 * are the suite's own selectors and fields (no invented tokens, LESSONS #23). */
const pageDiag = (c) => async () => (await c.evalJson(`(function () {
  var z = window.__zprism, root = document.documentElement;
  return {
    ready: document.readyState, href: location.href.slice(-46), vis: document.visibilityState || '?',
    composer: Boolean(document.querySelector('[data-testid="v4-composer-input"]')),
    fixture: Boolean(document.getElementById('fixture-settings-page')),
    attr: { motion: root.getAttribute('data-zp-motion'), ambient: root.getAttribute('data-zp-ambient') },
    style: Boolean(document.getElementById('zprism-motion-style')),
    payload: z ? { ver: z.version, vial: Boolean(z.vial), beam: Boolean(z.beam), rim: Boolean(z.rim),
      motion: typeof z.getMotion === 'function' ? z.getMotion() : null,
      ambient: typeof z.getAmbient === 'function' ? z.getAmbient() : null } : null
  };
})()`)).value;

const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP headless Chrome motion-axis checks (Chrome not found)');
  process.exit(0);
}

const SID = 'sess_motionax-1111-2222-3333-444444444444';
const profile = mkdtempSync(join(tmpdir(), 'zprism-motion-chrome-'));
let httpPort = 0;
const srv = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html class="dark"><head><title>ZCode Motion Test</title><style>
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
/* seg-row driver: click the matching pill and return the container data-value */
const fireSetting = (id, v) => `(function(){
  var c = document.getElementById('${id}');
  if (!c) return 'no-control';
  var btn = c.querySelector('button[data-v="${v}"]');
  if (!btn) return 'no-option';
  btn.click();
  return c.getAttribute('data-value');
})()`;
const ROOT_STATE = `(function(){
  var root = document.documentElement;
  var style = document.getElementById('zprism-motion-style');
  return {
    motionAttr: root.getAttribute('data-zp-motion'),
    ambientAttr: root.getAttribute('data-zp-ambient'),
    ambientVar: root.style.getPropertyValue('--zp-ambient'),
    motionStyle: !!style,
    styleHasNoTransition: !!style && /transition:none/.test(style.textContent),
    lsMotion: localStorage.getItem('__zprism-motion'),
    lsAmbient: localStorage.getItem('__zprism-ambient'),
    apiMotion: window.__zprism.getMotion(),
    apiAmbient: window.__zprism.getAmbient()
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
  // GH Windows runners report prefers-reduced-motion: reduce (the server
  // image ships with "Show animations" disabled). The vial poke engine honours
  // that media query by design, so the suite pins no-preference explicitly
  // instead of inheriting whatever the host OS decided.
  await c.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  const ev = (expr) => c.evalJson(expr);

  ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${httpPort}`, '[data-testid="v4-composer-input"]')), 'fixture document committed before boot injection');
  await ev(BOOT_SRC);
  ok(await until(
    async () => (await ev('Boolean(window.__zprism && window.__zprism.vial && window.__zprism.beam)')).value === true,
    { label: 'boot.js mounts vial + beam APIs', diag: pageDiag(c) },
  ), 'boot.js mounts vial + beam APIs (documented contract)');
  await sleep(100);

  // deterministic slate: factory axes, beam off, rim prism, vial mode vial
  await ev(`(function(){
    ['__zprism-motion','__zprism-ambient','__zprism-beam','__zprism-rim','__zprism-vial-mode',
     '__zprism-settings-tab','__zprism-settings-open'].forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) {}
    });
    return 'slate-clean';
  })()`);
  // re-apply the defaults the boot already read (LS was cleared after boot)
  await ev(`(function(){
    window.__zprism.setMotion('full');
    window.__zprism.setAmbient(100);
    window.__zprism.beam.set('off');
    window.__zprism.rim.set('prism');
    return 'axes-reset';
  })()`);
  // focus stub so the beam's unfocused throttle doesn't confuse running checks
  await ev(`(function(){
    document.hasFocus = function () { return true; };
    window.dispatchEvent(new Event('focus'));
    return 'focused';
  })()`);

  /* ---- 1. defaults ------------------------------------------------------ */
  console.log('1. defaults (full / 100, no root attrs, no motion style):');
  {
    const r = (await ev(ROOT_STATE)).value;
    ok(
      r.motionAttr === null && r.ambientAttr === null && r.ambientVar === '1' &&
      !r.motionStyle && r.apiMotion === 'full' && r.apiAmbient === 100,
      'factory axes leave the root clean and expose full/100 through the API',
      r,
    );
  }

  /* ---- 2. motion off parks every optical engine -------------------------- */
  console.log('2. motion=off (beam/rim/vial rAF parked, transition style attached):');
  {
    await ev(`window.__zprism.setMotion('off')`);
    const r = (await ev(ROOT_STATE)).value;
    ok(
      r.motionAttr === 'off' && r.ambientAttr === null && r.motionStyle && r.styleHasNoTransition &&
      r.lsMotion === 'off' && r.apiMotion === 'off',
      'motion=off sets data-zp-motion, persists the LS key and attaches the no-transition style',
      r,
    );

    // beam: working state must stay parked (0 draws)
    await ev(`window.__zprism.beam.set('theme')`);
    await ev(`(function(){
      document.getElementById('btn-slot').innerHTML = '<button data-testid="v4-stop" type="button">Stop</button>';
      window.__zprism.unread.sync();
    })()`);
    await sleep(320);
    const beam = (await ev(`window.__zprism.beam.state()`)).value;
    ok(
      beam.mode === 'theme' && beam.motion === 'off' && beam.working === true &&
      beam.active === false && beam.running === false && beam.draws === 0,
      'beam stays parked at 0 draws while the agent is working under motion=off',
      beam,
    );

    // rim: pointer near the composer must not schedule a frame
    await ev(`document.dispatchEvent(new PointerEvent('pointermove', { clientX: 360, clientY: 170, bubbles: true }))`);
    await sleep(180);
    const rim = (await ev(`window.__zprism.rim.state()`)).value;
    ok(
      rim.mode === 'prism' && rim.motion === 'off' && rim.running === false && rim.draws === 0 && rim.visible === false,
      'rim ignores pointer movement under motion=off (no rAF, no draws)',
      rim,
    );

    // vial: static paint only
    await ev(`window.__zprism.setContext({ tokens: 40000, capacity: 100000 })`);
    const opened = (await ev(`window.__zprism.vial.open()`)).value;
    await sleep(220);
    const vial = (await ev(`window.__zprism.vial.state()`)).value;
    ok(
      opened === true && vial && vial.motion === 'off' && vial.running === false &&
      vial.fill === vial.target && vial.bubbles === 0,
      'vial paints the settled fill once and parks its loop under motion=off',
      { opened, vial },
    );
    await ev(`window.__zprism.vial.close()`);
  }

  /* ---- 3. ambient=0 with motion=full parks the same engines ------------- */
  console.log('3. ambient=0 (motion full, intensity axis alone disables GPU):');
  {
    // Apply ambient=0 before releasing motion=full inside one eval so Chrome
    // never fires a transient (full, 100) rAF frame across two CDP round-trips.
    await ev(`(function(){
      window.__zprism.setAmbient(0);
      window.__zprism.setMotion('full');
      return 'ambient-zero';
    })()`);
    const r = (await ev(ROOT_STATE)).value;
    ok(
      r.motionAttr === null && r.ambientAttr === '0' && r.ambientVar === '0' &&
      !r.motionStyle && r.lsAmbient === '0' && r.apiAmbient === 0,
      'ambient=0 sets data-zp-ambient + --zp-ambient and drops the motion style',
      r,
    );
    await sleep(220);
    const beam = (await ev(`window.__zprism.beam.state()`)).value;
    const rim = (await ev(`window.__zprism.rim.state()`)).value;
    ok(
      beam.active === false && beam.running === false && beam.draws === 0 &&
      rim.running === false && rim.draws === 0,
      'beam & rim stay parked at 0 draws under ambient=0',
      { beam: { active: beam.active, running: beam.running, draws: beam.draws }, rim: { running: rim.running, draws: rim.draws } },
    );
    await ev(`window.__zprism.vial.open()`);
    await sleep(220);
    const vial = (await ev(`window.__zprism.vial.state()`)).value;
    ok(vial && vial.ambient === 0 && vial.running === false && vial.fill === vial.target, 'vial parks under ambient=0', vial);
    await ev(`window.__zprism.vial.close()`);
  }

  /* ---- 4. subtle/35 scale the engines ----------------------------------- */
  console.log('4. motion=subtle + ambient=35 (beam slower, rim fainter, vial quiet):');
  {
    await ev(`window.__zprism.setAmbient(35)`);
    await ev(`window.__zprism.setMotion('subtle')`);
    const r = (await ev(ROOT_STATE)).value;
    ok(
      r.motionAttr === null && r.ambientAttr === '35' && r.ambientVar === '0.35' &&
      r.apiMotion === 'subtle' && r.apiAmbient === 35,
      'subtle/35 exposes the scale through the root attrs and API',
      r,
    );
    await sleep(320);
    const beam = (await ev(`window.__zprism.beam.state()`)).value;
    ok(
      Math.abs(beam.alphaScale - 0.1925) < 0.002 && beam.speedScale === 0.4 &&
      beam.active === true && beam.running === true && beam.draws > 0,
      'beam runs with alpha≈0.193 (35% × 0.55) and a 0.4× clock under subtle/35',
      beam,
    );
    const rim = (await ev(`window.__zprism.rim.state()`)).value;
    ok(Math.abs(rim.alphaScale - 0.1925) < 0.002, 'rim reports the same scaled alpha', rim);
    const vial = (await ev(`(function(){
      window.__zprism.setContext({ tokens: 55000, capacity: 100000 });
      window.__zprism.vial.open();
      var poke = window.__zprism.vial.poke(0.2);
      return { poke: poke, st: window.__zprism.vial.state() };
    })()`)).value;
    await sleep(260);
    const vial2 = (await ev(`window.__zprism.vial.state()`)).value;
    ok(
      vial.poke === false && vial.st.motion === 'subtle' && vial2.bubbles === 0,
      'vial ignores poke and spawns no bubbles under subtle',
      { poke: vial.poke, st: vial.st, after: vial2 },
    );
    await ev(`window.__zprism.vial.close()`);
  }

  /* ---- 5. full/100 restores animation ----------------------------------- */
  console.log('5. full/100 restores animation:');
  {
    await ev(`window.__zprism.setAmbient(100)`);
    await ev(`window.__zprism.setMotion('full')`);
    await sleep(320);
    const beam = (await ev(`window.__zprism.beam.state()`)).value;
    ok(
      beam.alphaScale === 1 && beam.speedScale === 1 && beam.running === true && beam.draws > 0,
      'beam back to full alpha/speed and running',
      beam,
    );
    const vial = (await ev(`(function(){
      window.__zprism.vial.open();
      var poke = window.__zprism.vial.poke(0.2);
      return { poke: poke, bubbles: window.__zprism.vial.state().bubbles, running: window.__zprism.vial.state().running };
    })()`)).value;
    ok(vial.poke === true && vial.bubbles > 0 && vial.running === true, 'vial poke spawns bubbles and wakes the loop at full/100', vial);
    await ev(`window.__zprism.vial.close()`);
  }

  /* ---- 6. settings card wiring ------------------------------------------ */
  console.log('6. settings card rows / presets / language auto:');
  {
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev(`window.__zprism.settings.tab('fx')`);
    const rows = (await ev(`(function(){
      var m = document.getElementById('zp-sc-motion');
      var a = document.getElementById('zp-sc-ambient');
      return {
        motionVal: m && m.getAttribute('data-value'),
        motionOpts: m ? m.querySelectorAll('button[data-v]').length : 0,
        ambientVal: a && a.getAttribute('data-value'),
        ambientOpts: a ? a.querySelectorAll('button[data-v]').length : 0
      };
    })()`)).value;
    ok(
      rows.motionVal === 'full' && rows.motionOpts === 3 &&
      rows.ambientVal === '100' && rows.ambientOpts === 4,
      'fx tab renders motion (3 pills) and ambient (4 pills) with live values',
      rows,
    );
    const offVal = (await ev(fireSetting('zp-sc-motion', 'off'))).value;
    const ambVal = (await ev(fireSetting('zp-sc-ambient', '35'))).value;
    const afterClicks = (await ev(ROOT_STATE)).value;
    ok(
      offVal === 'off' && ambVal === '35' &&
      afterClicks.motionAttr === 'off' && afterClicks.ambientAttr === '35' &&
      afterClicks.lsMotion === 'off' && afterClicks.lsAmbient === '35',
      'card pills drive the real setters and root attrs',
      { offVal, ambVal, afterClicks },
    );
    await ev(`window.__zprism.settings.preset('silent')`);
    const silent = (await ev(`(function(){
      return {
        motion: document.getElementById('zp-sc-motion').getAttribute('data-value'),
        ambient: document.getElementById('zp-sc-ambient').getAttribute('data-value'),
        pill: document.querySelector('.zp-sc-pill[data-preset="silent"]').classList.contains('zp-sc-on')
      };
    })()`)).value;
    ok(
      silent.motion === 'off' && silent.ambient === '0' && silent.pill === true,
      'silent preset writes motion off + 0% and lights its pill',
      silent,
    );
    await ev(`window.__zprism.settings.preset('full')`);
    const full = (await ev(`(function(){
      return {
        motion: document.getElementById('zp-sc-motion').getAttribute('data-value'),
        ambient: document.getElementById('zp-sc-ambient').getAttribute('data-value'),
        pill: document.querySelector('.zp-sc-pill[data-preset="full"]').classList.contains('zp-sc-on')
      };
    })()`)).value;
    ok(
      full.motion === 'full' && full.ambient === '100' && full.pill === true,
      'full preset restores motion full + 100% and lights its pill',
      full,
    );
    // language row is a three-way segmented control now
    await ev(`window.__zprism.settings.tab('appearance')`);
    const lang = (await ev(`(function(){
      var c = document.getElementById('zp-sc-lang');
      return { opts: c.querySelectorAll('button[data-v]').length,
        vals: Array.prototype.map.call(c.querySelectorAll('button[data-v]'), function (b) { return b.getAttribute('data-v'); }),
        val: c.getAttribute('data-value') };
    })()`)).value;
    ok(
      lang.opts === 3 && lang.vals.indexOf('auto') >= 0 && lang.vals.indexOf('zh') >= 0 && lang.vals.indexOf('en') >= 0 &&
      lang.val === 'en',
      'language row is a 3-way segmented control (auto / 中文 / EN)',
      lang,
    );
    const autoVal = (await ev(fireSetting('zp-sc-lang', 'auto'))).value;
    const auto = (await ev(`({ pref: window.__zprism.getLangPref(), ls: localStorage.getItem('__zprism-lang'), row: document.getElementById('zp-sc-lang').getAttribute('data-value') })`)).value;
    // the language row rebuilds the card, so autoVal (read from the detached
    // node) is stale by design — the fresh node's data-value is the truth
    ok(
      auto.pref === 'auto' && auto.ls === 'auto' && auto.row === 'auto',
      "selecting 'auto' persists the preference and the rebuilt row keeps showing it",
      { autoVal, auto },
    );
    await ev(`window.__zprism.setLang('en')`);
  }

  /* ---- 7. unmount symmetry ---------------------------------------------- */
  console.log('7. UNMOUNT_SNIPPET symmetry (root attrs / --zp-ambient / motion style):');
  {
    await ev(`window.__zprism.setMotion('off')`);
    await ev(`window.__zprism.setAmbient('35')`);
    const before = (await ev(ROOT_STATE)).value;
    await ev(UNMOUNT_SNIPPET);
    const after = (await ev(`(function(){
      var root = document.documentElement;
      return {
        motionAttr: root.getAttribute('data-zp-motion'),
        ambientAttr: root.getAttribute('data-zp-ambient'),
        ambientVar: root.style.getPropertyValue('--zp-ambient'),
        motionStyle: !!document.getElementById('zprism-motion-style'),
        api: typeof window.__zprism
      };
    })()`)).value;
    ok(
      before.motionAttr === 'off' && before.ambientAttr === '35' && before.motionStyle === true &&
      after.motionAttr === null && after.ambientAttr === null && after.ambientVar === '' &&
      after.motionStyle === false && after.api === 'undefined',
      'unmount clears both root attrs, --zp-ambient, the motion style and the API',
      { before, after },
    );
  }

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  try { rmRf(profile); } catch {}
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
