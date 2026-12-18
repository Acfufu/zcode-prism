#!/usr/bin/env node
// view-gate-test.mjs — Headless Chrome offline verification for HostViewGate
// (19d-view-gate.js): full-page host routes (settings + automations share the
// settings-page shell, composer stays mounted UNDER the grid) must hide every
// persistent/summoned overlay and park the composer-followers, then restore
// everything on return.
//   1. Chat default: data-zp-view="chat", HUD visible, gate style mounted
//   2. Rim baseline: pointer near composer draws (gate must not idle it)
//   3. Bare settings-page fixture (the 5 offline card suites' shape, no back
//      button) never covers — fixture-compat contract
//   4. Real-route shape (settings-page + settings-back-button): manual sync
//      covers -> html attr, HUD display:none, open vial-pop closed, rim
//      frozen, PRISM settings card still mounts visible inside the page
//   5. Disengage restores: attr back to chat, HUD visible, rim redraws
//   6. Poll-driven transition works without manual sync (1 s interval)
//   7. Capability states ride the same edges: settings is not-applicable off the
//      Appearance route, a consumer parked by two throwing pushes is unparked by
//      the cover -> chat edge (no timer of its own) and renders again
//   8. UNMOUNT_SNIPPET removes #zprism-view-style + data-zp-view live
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
  /* A timeout on a runner nobody can attach to must name the page state it
   * timed out on (LESSONS #27): the self-report runs on the failure path only
   * and can never mask the original error. */
  let extra = '';
  if (diag) {
    try { extra = ' :: ' + JSON.stringify(await diag()); } catch (e) { extra = ' :: diag unavailable: ' + e.message; }
  }
  throw new Error(`timeout waiting for ${label}${lastErr ? ': ' + lastErr.message : ''}${extra}`);
}

const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP headless Chrome view-gate checks (Chrome not found)');
  process.exit(0);
}

const profile = mkdtempSync(join(tmpdir(), 'zprism-viewgate-chrome-'));
let httpPort = 0;
const srv = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html class="dark"><head><title>ZCode View Gate Test</title><style>
    :root { --color-brand:#2dd4bf; --color-foreground:#f2f2f5; }
    [data-testid="v4-composer"] { position: fixed; left: 100px; top: 120px; width: 520px; }
    .chat-composer-input-surface { position: relative; width: 100%; border-radius: 0px; }
    #form-card { width: 100%; height: 105px; border-radius: 32px; border: 0.5px solid rgba(255,255,255,0.1); background: #2b2b2b; }
  </style></head><body>
    <div data-testid="v4-session-pane-workspace-main" data-session-id="sess_viewgate1-1111-2222-3333-444444444444">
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

/* settings-page fixture: withBack=true adds settings-back-button — the shape
 * that only the REAL host route ships (HOST_FACTS #27). The bare variant is
 * exactly what the five offline card suites mount, and must NOT cover.
 * (withBack interpolates here on the Node side — keep it that way.) */
const SETTINGS_FIXTURE = (withBack) => {
  const backBtn = withBack ? '<button data-testid="settings-back-button">Back</button>' : '';
  const kind = withBack ? 'route' : 'bare';
  return `(function(){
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
      '${backBtn}' +
      '<section><main><div class="mx-auto"><div data-slot="card">host card</div></div></main></section>';
    document.body.appendChild(pg);
    return 'fixture-${kind}';
  })()`;
};
const SETTINGS_FIXTURE_OFF = `(function(){
  var old = document.getElementById('fixture-settings-page');
  if (old) old.remove();
  ['zprism-settings-card', 'zprism-settings-style'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.remove();
  });
  return 'fixture-off';
})()`;
/* automations fixture: the workflow page ships its OWN markers, not the
 * settings shell (live probe 12-04, both tabs). tabIdx picks which tab
 * strip testid to mount so the selector alternation is exercised. */
const AUTOMATIONS_FIXTURE = (tabIdx) => {
  const tab = tabIdx ? 'automations-page-tab-workflow' : 'automations-page-tab-automation';
  return `(function(){
    var old = document.getElementById('fixture-automations-page');
    if (old) old.remove();
    var pg = document.createElement('div');
    pg.id = 'fixture-automations-page';
    pg.innerHTML =
      '<button data-testid="desktop-top-nav-back">Back</button>' +
      '<button data-testid="${tab}" aria-selected="true">Tab</button>' +
      '<div data-testid="automations-main-drag-region"></div>' +
      '<div data-testid="automations-list"></div>';
    document.body.appendChild(pg);
    return 'automations-${tabIdx ? 'workflow' : 'core'}';
  })()`;
};
const AUTOMATIONS_FIXTURE_OFF = `(function(){
  var old = document.getElementById('fixture-automations-page');
  if (old) old.remove();
  return 'automations-off';
})()`;
const poke = 'document.dispatchEvent(new PointerEvent("pointermove", { clientX: 300, clientY: 160, bubbles: true }))';

try {
  let cdpPort = 0;
  const booted = await until(() => {
    const m = devToolsPortMatch(profile, stderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, {
    ms: 25_000,
    label: 'headless Chrome DevTools port',
    diag: () => ({ exitCode: chrome.exitCode, signal: chrome.signalCode, stderrTail: stderr.slice(-200) }),
  });
  ok(booted, 'headless Chrome booted');

  const target = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${httpPort}` });

  if (!target) throw new Error(`no page target on cdp ${cdpPort} (waited 15s)`);
  const c = new CdpClient(target.webSocketDebuggerUrl);
  await c.connect();
  await c.send('Page.enable');
  const ev = (expr) => c.evalJson(expr);

  /* One-shot self-report of the fixture page, read only after a wait gives up:
   * which document is attached, payload identity, which gate marker / overlay /
   * fixture is really mounted, and the HUD module row. Selectors are the
   * suite's own (no invented tokens, LESSONS #23). */
  const pageDiag = () => async () => {
    const r = await ev(`(function () {
      var z = window.__zprism;
      var hud = document.getElementById('zprism-hud');
      var rim = document.getElementById('zprism-rim');
      var dock = document.getElementById('zprism-vial-dock');
      var pop = document.getElementById('zprism-vial-pop');
      var card = document.getElementById('zprism-settings-card');
      var covered = null, rimState = null, hudMod = null;
      try { covered = z && z.view && typeof z.view.covered === 'function' ? z.view.covered() : null; } catch (e) { covered = 'err: ' + e.message; }
      try { var rs = z && z.rim && typeof z.rim.state === 'function' ? z.rim.state() : null; rimState = rs ? { visible: rs.visible, draws: rs.draws } : null; } catch (e) { rimState = 'err: ' + e.message; }
      try {
        var hm = z && typeof z.modules === 'function' ? z.modules().mods.filter(function (x) { return x.id === 'hud'; })[0] : null;
        hudMod = hm ? { status: hm.status, reason: hm.reason, park: hm.park } : null;
      } catch (e) { hudMod = 'err: ' + e.message; }
      return {
        ready: document.readyState, href: location.href.slice(-46), vis: document.visibilityState || '?',
        payload: z ? { ver: z.version, hash: z.hash || null, view: typeof z.view, rim: typeof z.rim } : null,
        covered: covered, rimState: rimState, hudMod: hudMod,
        attr: document.documentElement.getAttribute('data-zp-view'),
        style: Boolean(document.getElementById('zprism-view-style')),
        hud: hud ? getComputedStyle(hud).display : 'absent',
        rim: rim ? getComputedStyle(rim).display : 'absent',
        dock: dock ? getComputedStyle(dock).display : 'absent',
        pop: pop ? pop.style.display : 'absent',
        card: card ? (card.offsetWidth > 0 && getComputedStyle(card).display !== 'none' ? 'visible' : 'hidden') : 'absent',
        fixtures: ['fixture-settings-page', 'fixture-automations-page'].filter(function (id) {
          return Boolean(document.getElementById(id));
        }).join('|') || null,
        back: Boolean(document.querySelector('[data-testid="settings-back-button"], [data-testid="desktop-top-nav-back"]'))
      };
    })()`);
    return r && r.error ? { diagError: r.error } : (r && r.value !== undefined ? r.value : { diagError: 'empty diag value' });
  };

  /* wait until navigation left about:blank AND the fixture DOM is real
   * (about:blank reports readyState complete before the real page commits) */
  ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${httpPort}`, '#form-card')), 'fixture document committed before boot injection');
  await ev(BOOT_SRC);
  ok(await until(async () => (await ev(`Boolean(window.__zprism && window.__zprism.view && window.__zprism.rim)`)).value === true,
    { label: 'boot.js mounts view + rim APIs', diag: pageDiag() }), 'boot.js mounts view + rim APIs before the gate assertions');

  /* ---- 1. chat default --------------------------------------------------- */
  console.log('1. chat default state:');
  {
    const s0 = (await ev(`({
      covered: window.__zprism.view.covered(),
      attr: document.documentElement.getAttribute('data-zp-view'),
      style: !!document.getElementById('zprism-view-style'),
      hud: getComputedStyle(document.getElementById('zprism-hud')).display
    })`)).value;
    ok(s0.covered === false && s0.attr === 'chat' && s0.style && s0.hud === 'block',
      'chat view: gate off, data-zp-view=chat, HUD visible', s0);
  }

  /* ---- 2. rim baseline on chat ------------------------------------------- */
  console.log('2. rim baseline on chat:');
  {
    await ev(poke);
    await sleep(120);
    const st = (await ev(`window.__zprism.rim.state()`)).value;
    ok(st.visible && st.draws > 0, 'pointer near composer wakes rim (gate idles nothing on chat)', st);
    /* seed quota data so the telemetry dock + vial pop actually exist */
    await ev(`window.__zprism.setContext({ tokens: 60000, capacity: 200000, input: 100000, cacheRead: 90000, empty: false, compacted: false })`);
    await ev(`window.__zprism.setSpeed({ lastTps: 42.5, sessionAvgTps: 40, sampleCount: 5 })`);
    await sleep(120);
    const dock = (await ev(`document.getElementById('zprism-vial-dock') ? getComputedStyle(document.getElementById('zprism-vial-dock')).display : 'absent'`)).value;
    ok(dock === 'flex', 'telemetry dock mounted and visible on chat with data', dock);
  }

  /* ---- 3. bare settings-page fixture never covers ------------------------ */
  console.log('3. bare fixture (card-suite shape, no back button) never covers:');
  {
    const fxb = (await ev(SETTINGS_FIXTURE(false))).value;
    ok(fxb === 'fixture-bare', 'bare fixture actually mounted (returns fixture-bare)', fxb);
    const cov = (await ev(`window.__zprism.view.sync()`)).value;
    const hud = (await ev(`getComputedStyle(document.getElementById('zprism-hud')).display`)).value;
    ok(cov === false && hud === 'block', 'bare settings-page keeps chat state and HUD visible', { cov, hud });
    await ev(SETTINGS_FIXTURE_OFF);
    await ev(`window.__zprism.view.sync()`);
  }

  /* ---- 4. real-route shape covers ---------------------------------------- */
  console.log('4. settings-page + back button covers (manual sync):');
  {
    await ev(`window.__zprism.vial.open()`);
    const popOpen = (await ev(`document.getElementById('zprism-vial-pop').style.display`)).value;
    ok(popOpen === 'block', 'vial pop opens on chat (pre-cover state)', popOpen);

    const fxr = (await ev(SETTINGS_FIXTURE(true))).value;
    ok(fxr === 'fixture-route', 'route fixture actually mounted (returns fixture-route)', fxr);
    const cov = (await ev(`window.__zprism.view.sync()`)).value;
    const s1 = (await ev(`({
      attr: document.documentElement.getAttribute('data-zp-view'),
      hud: getComputedStyle(document.getElementById('zprism-hud')).display,
      rimEl: document.getElementById('zprism-rim') ? getComputedStyle(document.getElementById('zprism-rim')).display : 'absent',
      dock: document.getElementById('zprism-vial-dock') ? getComputedStyle(document.getElementById('zprism-vial-dock')).display : 'absent',
      pop: document.getElementById('zprism-vial-pop') ? document.getElementById('zprism-vial-pop').style.display : 'absent'
    })`)).value;
    const d0 = (await ev(`window.__zprism.rim.state().draws`)).value;
    await ev(poke);
    await sleep(120);
    const st1 = (await ev(`window.__zprism.rim.state()`)).value;
    ok(cov === true && s1.attr === 'cover', 'sync() covers with html[data-zp-view=cover]', { cov, attr: s1.attr });
    ok(s1.hud === 'none', 'HUD hidden by gate while covered (!important wins)', s1.hud);
    ok(s1.rimEl === 'none' && !st1.visible && st1.draws === d0,
      'rim parked and pointer moves draw nothing while covered', { rimEl: s1.rimEl, d0, d1: st1.draws });
    ok(s1.pop === 'none', 'open vial pop closed by the cover transition', s1.pop);
    ok(s1.dock !== 'flex', 'telemetry dock not visible while covered', s1.dock);

    const card = await until(async () => (await ev(`(() => {
      var el = document.getElementById('zprism-settings-card');
      return el && el.offsetWidth > 0 && getComputedStyle(el).display !== 'none' ? 'visible' : 'no';
    })()`)).value === 'visible', { ms: 4000, every: 100, label: 'PRISM settings card visible in covered page', diag: pageDiag() });
    ok(card, 'PRISM settings card still mounts visible inside the covered page');
  }

  /* ---- 5. disengage restores ---------------------------------------------- */
  console.log('5. disengage restores:');
  {
    await ev(SETTINGS_FIXTURE_OFF);
    const cov = (await ev(`window.__zprism.view.sync()`)).value;
    const s2 = (await ev(`({
      attr: document.documentElement.getAttribute('data-zp-view'),
      hud: getComputedStyle(document.getElementById('zprism-hud')).display
    })`)).value;
    ok(cov === false && s2.attr === 'chat' && s2.hud === 'block', 'return to chat: attr + HUD restored', { cov, ...s2 });
    await ev(poke);
    await until(async () => (await ev(`window.__zprism.rim.state().visible`)).value,
      { ms: 3000, every: 30, label: 'rim wakes on pointer move after return', diag: pageDiag() });
    const st2 = (await ev(`window.__zprism.rim.state()`)).value;
    ok(st2.visible, 'rim wakes again on pointer move after return', st2);
  }

  /* ---- 6. poll-driven transitions (no manual sync) ------------------------ */
  console.log('6. poll-driven transitions:');
  {
    const fxp1 = (await ev(SETTINGS_FIXTURE(true))).value;
    ok(fxp1 === 'fixture-route', 'poll-cover fixture mounted', fxp1);
    const on = await until(async () => (await ev(`window.__zprism.view.covered()`)).value === true,
      { ms: 3000, every: 80, label: 'interval poll covers after settings fixture', diag: pageDiag() });
    ok(on, 'interval poll covers within ~1 s of navigation');
    await ev(SETTINGS_FIXTURE_OFF);
    const off = await until(async () => (await ev(`window.__zprism.view.covered()`)).value === false,
      { ms: 3000, every: 80, label: 'interval poll uncovers after fixture removal', diag: pageDiag() });
    ok(off, 'interval poll uncovers within ~1 s of return');
  }

  /* ---- 6b. automations route (own markers, both tab strips) ---------------- */
  console.log('6b. automations route via own markers:');
  {
    const fxa1 = (await ev(AUTOMATIONS_FIXTURE(0))).value;
    ok(fxa1 === 'automations-core', 'automations core fixture mounted', fxa1);
    const onA = await until(async () => (await ev(`window.__zprism.view.covered()`)).value === true,
      { ms: 3000, every: 80, label: 'automations core tab covers', diag: pageDiag() });
    const hudA = (await ev(`getComputedStyle(document.getElementById('zprism-hud')).display`)).value;
    ok(onA && hudA === 'none', 'automations core tab covers and hides HUD', { onA, hudA });

    await ev(AUTOMATIONS_FIXTURE_OFF);
    const offA = await until(async () => (await ev(`window.__zprism.view.covered()`)).value === false,
      { ms: 3000, every: 80, label: 'automations core removal uncovers', diag: pageDiag() });
    ok(offA, 'automations removal uncovers');

    const fxa2 = (await ev(AUTOMATIONS_FIXTURE(1))).value;
    ok(fxa2 === 'automations-workflow', 'automations workflow fixture mounted', fxa2);
    const onW = await until(async () => (await ev(`window.__zprism.view.covered()`)).value === true,
      { ms: 3000, every: 80, label: 'automations workflow tab covers', diag: pageDiag() });
    const hudW = (await ev(`getComputedStyle(document.getElementById('zprism-hud')).display`)).value;
    ok(onW && hudW === 'none', 'automations workflow tab covers and hides HUD', { onW, hudW });
    await ev(AUTOMATIONS_FIXTURE_OFF);
    await until(async () => (await ev(`window.__zprism.view.covered()`)).value === false,
      { ms: 3000, every: 80, label: 'automations workflow removal uncovers', diag: pageDiag() });
  }

  /* ---- 7. capability states across the route edges (C1) ------------------- */
  console.log('7. capability applicability + parked-chain recovery:');
  {
    const capRow = (id) => `(function(){
      var m = window.__zprism.modules().mods.filter(function (x) { return x.id === '${id}'; })[0];
      return m ? { status: m.status, reason: m.reason, park: m.park } : { status: 'absent' };
    })()`;
    const st = (await ev(capRow('settings'))).value;
    ok(st.status === 'not-applicable', 'settings chain reads not-applicable on the chat (applicability, never a fault)', st);

    /* Park a runtime consumer: the HUD writer throws on two consecutive pushes.
     * Patched, pushed twice and restored inside ONE eval so no interval of another
     * module can be caught in the injected window. */
    const park = (await ev(`(function(){
      var gi = Document.prototype.getElementById;
      Document.prototype.getElementById = function (id) { if (id === 'zp-body') throw new Error('injected'); return gi.apply(this, arguments); };
      window.__zprism.setData({ quota: { total: 100, used: 60, pct: 60 } });
      window.__zprism.setData({ quota: { total: 100, used: 61, pct: 61 } });
      var d = window.__zprism.modulesDigest();
      var h = window.__zprism.modules().mods.filter(function (x) { return x.id === 'hud'; })[0];
      Document.prototype.getElementById = gi;
      return { bad: d.bad, hud: { status: h.status, reason: h.reason, park: h.park },
               lanes: window.__zprism.modules().mods.filter(function (x) { return x.id === 'lanes'; })[0].status };
    })()`)).value;
    ok(park.hud.status === 'failed' && park.hud.park === true && park.bad.indexOf('hud:failed:threw') !== -1,
      'a consumer that throws twice is parked and reaches the daemon digest once', park);
    ok(park.lanes === 'waiting', 'parking one writer leaves its push siblings untouched (no whole-push abort)', park.lanes);

    /* Parked must mean inert: the daemon pushes every few seconds, so a parked
     * writer may not be re-run (and re-throw) on every one of those pushes. */
    const skip = (await ev(`(function(){
      var b = document.getElementById('zp-body');
      var before = b ? b.innerHTML : null;
      window.__zprism.setData({ quota: { total: 100, used: 88, pct: 88 } });
      return (b ? b.innerHTML : null) === before;
    })()`)).value;
    ok(skip === true, 'a parked chain is skipped on later pushes instead of throwing every tick', skip);

    /* The recovery seam is a route edge the page already has: covered -> chat. */
    await ev(SETTINGS_FIXTURE(true));
    await ev(`window.__zprism.view.sync()`);
    await ev(SETTINGS_FIXTURE_OFF);
    const cov = (await ev(`window.__zprism.view.sync()`)).value;
    const hud = (await ev(capRow('hud'))).value;
    ok(cov === false && hud.status === 'ready' && hud.park === false,
      'returning to the chat unparks the parked chain (no timer of its own)', hud);
    const painted = (await ev(`(function(){
      var b = document.getElementById('zp-body');
      var before = b ? b.innerHTML : '';
      window.__zprism.setData({ quota: { total: 100, used: 70, pct: 70 } });
      return { grew: (b ? b.innerHTML : '') !== before, len: b ? b.innerHTML.length : 0 };
    })()`)).value;
    ok(painted.grew === true && painted.len > 20, 'the unparked chain renders the new push for real', painted);
  }

  /* ---- 7b. the C2 fold across the same route edges ------------------------ */
  console.log('7b. capability fold across route edges:');
  {
    /* Park the writer on the chat route, then walk into Settings: the sub-card
     * must explain a fault it did not witness, reading the seam table at the
     * moment it paints — no probe, no poll, no cached snapshot of its own. */
    const repark = (await ev(`(function(){
      var gi = Document.prototype.getElementById;
      Document.prototype.getElementById = function (id) { if (id === 'zp-body') throw new Error('injected'); return gi.apply(this, arguments); };
      window.__zprism.setData({ quota: { total: 100, used: 40, pct: 40 } });
      window.__zprism.setData({ quota: { total: 100, used: 41, pct: 41 } });
      var d = window.__zprism.modulesDigest();
      Document.prototype.getElementById = gi;
      return d.bad;
    })()`)).value;
    ok(repark.indexOf('hud:failed:threw') !== -1, 'writer parked again on the chat route', repark);

    await ev(SETTINGS_FIXTURE(true));
    await ev(`window.__zprism.view.sync()`);
    const cardUp = await until(async () => (await ev(`Boolean(document.getElementById('zprism-settings-card'))`)).value,
      { ms: 3000, every: 80, label: 'settings card mounts on covered route', diag: pageDiag() });
    await ev(`window.__zprism.settings.tab('config')`);
    await ev(`window.__zprism.settings.modDiag.open(true)`);
    const shown = (await ev(`(function(){
      var row = document.querySelector('#zprism-settings-card [data-mdiag-row]');
      var badge = document.querySelector('#zprism-settings-card [data-mdiag="badge"]');
      return { card: Boolean(document.getElementById('zprism-settings-card')),
        row: row ? row.getAttribute('data-mdiag-row') + ':' + row.getAttribute('data-state') : null,
        badge: badge ? badge.getAttribute('data-state') : null,
        faultCells: document.querySelector('#zprism-settings-card [data-mdiag-stat="failed"]').textContent,
        rows: document.querySelectorAll('#zprism-settings-card [data-mdiag-row]').length };
    })()`)).value;
    ok(cardUp && shown.row === 'hud:failed' && shown.badge === 'fault' && shown.rows >= 20,
      'the fold lists a fault recorded on another route as its first row (read at paint time)', shown);
    ok(shown.faultCells === '1', 'the count grid agrees with the table it just built', shown);

    /* Leaving Settings is the recovery edge (covered -> chat): re-entering must
     * show a healed table, because nothing in the sub-card survives the visit. */
    await ev(SETTINGS_FIXTURE_OFF);
    await ev(`window.__zprism.view.sync()`);
    const unparked = await until(async () => (await ev(`(function(){
      var h = window.__zprism.modules().mods.filter(function (x) { return x.id === 'hud'; })[0];
      return h && h.status === 'ready' && h.park === false;
    })()`)).value, { ms: 3000, every: 80, label: 'hud chain unparks on chat edge', diag: pageDiag() });
    await ev(SETTINGS_FIXTURE(true));
    await ev(`window.__zprism.view.sync()`);
    const cardBack = await until(async () => (await ev(`Boolean(document.getElementById('zprism-settings-card'))`)).value,
      { ms: 3000, every: 80, label: 'settings card remounts on re-entry', diag: pageDiag() });
    await ev(`window.__zprism.settings.tab('config')`);
    await ev(`window.__zprism.settings.modDiag.open(true)`);
    const healed = (await ev(`(function(){
      var rows = document.querySelectorAll('#zprism-settings-card [data-mdiag-row]');
      var bad = 0;
      for (var i = 0; i < rows.length; i++) {
        var s = rows[i].getAttribute('data-state');
        if (s === 'failed' || s === 'degraded') bad++;
      }
      var badge = document.querySelector('#zprism-settings-card [data-mdiag="badge"]');
      return { bad: bad, n: rows.length, badge: badge ? badge.getAttribute('data-state') : null };
    })()`)).value;
    ok(unparked && cardBack && healed.bad === 0 && healed.n >= 20 && healed.badge !== 'fault',
      're-entering Settings after the recovery edge paints a healed table (no stale fault is cached)', { unparked, cardBack, ...healed });
  }

  /* ---- 8. UNMOUNT_SNIPPET live symmetry ----------------------------------- */
  console.log('8. unmount closure:');
  {
    const fxp2 = (await ev(SETTINGS_FIXTURE(true))).value;
    ok(fxp2 === 'fixture-route', 'unmount fixture mounted', fxp2);
    await ev(`window.__zprism.view.sync()`);
    await ev(UNMOUNT_SNIPPET);
    await sleep(60);
    const after = (await ev(`({
      api: !!window.__zprism,
      style: !!document.getElementById('zprism-view-style'),
      attr: document.documentElement.getAttribute('data-zp-view')
    })`)).value;
    ok(!after.api && !after.style && after.attr === null,
      'UNMOUNT_SNIPPET removes gate style + data-zp-view with the rest', after);
  }

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  try { srv.close(); } catch {}
  await rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
