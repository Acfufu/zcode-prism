#!/usr/bin/env node
// uitest-v15.mjs — live ZCode renderer verification for Phase C (v0.15.0):
//   1. payload version 0.15.0 + hash + Phase C APIs (setCustomCss/getCustomCss/beam/unread/draft/isWorking)
//   2. HUD gear BEAM row (off / theme / quota), default OFF
//   3. custom.css <head>-end cascade + revision out-of-order ignore + disable removal
//   4. ComposerWorkingBeam tracks live ZCode .chat-composer-input-surface geometry,
//      runs WebGL2 (or SVG fallback), switches theme/quota colors, parks cleanly
//   5. Unread title (N) prefix + host title guard + focus clear
//   6. UNMOUNT_SNIPPET full cleanup + clean re-boot.
// Acquires __zprismTestLease and restores live state in finally.
// Env: ZPRISM_TEST_PORT, ZPRISM_TEST_ROOT.
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';
import { readStampedBoot } from './boot-stamp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it15';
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
// poll-until helper (LESSONS #4): fixed waits lose races against spOpenNative's
// ~4s React remount poll and the daemon's 3s reinject window
const waitFor = async (fn, timeoutMs = 6000, stepMs = 150) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return null;
    await sleep(stepMs);
  }
};
/* "host busy" must be evidence-based. isWorking() is presence-only, so a
 * leftover (display:none) v4-stop fixture from a crashed suite would fake busy
 * and silently skip the park/unread assertions — require a laid-out stop or a
 * live streaming/running signal instead (seen live 2026-12-08: leaked
 * uitest-v21 fixture kept the skip firing on an idle host). */
const busyProbeJs = `(function(){
  var a = window.__zprism;
  var stop = document.querySelector('[data-testid="v4-stop"]');
  var sr = stop ? stop.getBoundingClientRect() : null;
  var stopVisible = !!sr && sr.width > 0 && sr.height > 0;
  var streaming = !!document.querySelector('[data-reasoning-streaming-text]');
  var running = !!document.querySelector('[data-testid^="v4-turn-navigator-item"][data-running="true"]');
  return { api: a.isWorking(), stopVisible: stopVisible, streaming: streaming, running: running, busy: stopVisible || streaming || running };
})()`;

const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
const ev = (expr) => c.evalJson(expr);
// tools AGENTS.md rule 2: the native settings page persists tab/card-fold in
// LS — snapshot before the settings section and restore in finally.
const settingsRaw = (await ev('(function(){try{return JSON.stringify({tab:localStorage.getItem("__zprism-settings-tab"),open:localStorage.getItem("__zprism-settings-open")});}catch(e){return null;}})()')).value;
const settingsSnap = settingsRaw ? JSON.parse(settingsRaw) : null;
/* evalJson with a dead-API retry (same rationale as v043): the daemon's 3s
 * attach tick re-injects when §6's UNMOUNT leaves the page bare, and its
 * chain runs UNMOUNT_SNIPPET → addScriptOnNewDocument → eval(BOOT) — an eval
 * landing inside that chain reads __zprism as undefined (or a partial mount
 * with hash still null). Retry through the window. */
const evAlive = async (expr, tries = 20) => {
  for (let i = 0; i < tries; i++) {
    const r = await ev(expr);
    if (r.error !== undefined || r.value !== undefined) return r;
    await sleep(250);
  }
  return ev(expr);
};
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));

const BOOT = readStampedBoot(new URL('../payload/boot.js', import.meta.url));
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
const daemonSrc = readFileSync(new URL('../daemon.mjs', import.meta.url), 'utf8');
const umMatch = /const UNMOUNT_SNIPPET =([\s\S]*?);\s*const PORT_FILE/.exec(daemonSrc);
if (!umMatch) { console.error('cannot extract UNMOUNT_SNIPPET from daemon.mjs'); process.exit(1); }
const UNMOUNT = new Function('return (' + umMatch[1].trim() + ')')();

const leaseJs = (ttlMs = 90_000) => `window.__zprismTestLease = { owner: 'uitest-v15', until: Date.now() + ${ttlMs} }; 'leased'`;
const releaseLeaseJs = `try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; } 'released'`;

const snap = (await waitFor(async () => {
  const r = (await ev(`(function(){
    var a = window.__zprism;
    if (!a || !a.hash) return null; // daemon reinject dead window: api or hash missing
    var hud = document.getElementById('zprism-hud');
    // #zp-panel float is retired; the settings surface is the native-page card
    return {
      data: a.data || null,
      beam: a.beam ? a.beam.get() : 'off',
      unread: a.unread ? a.unread.state() : { enabled: true },
      title: document.title,
      hidden: !!(hud && hud.classList.contains('zp-hidden')),
      collapsed: false, // zp-collapsed retired (HUD pebble hide v0.16)
      settingsCard: Boolean(document.getElementById('zprism-settings-card')),
    };
  })()`));
  return r.value || null;
}, 6000, 200)).value;

try {
  await ev(leaseJs());

  // 1. Version, hash & Phase C API presence
  {
    const r = (await (async () => {
      // api present but hash null = mid-boot partial mount; wait for full gen
      for (let i = 0; i < 20; i++) {
        const rr = (await ev(`(function(){
          var a = window.__zprism;
          if (!a || !a.hash) return null;
          return {
            ver: a.version,
            hash: a.hash,
            hasCss: typeof a.setCustomCss === 'function' && typeof a.getCustomCss === 'function',
            hasBeam: !!(a.beam && typeof a.beam.set === 'function' && typeof a.beam.state === 'function'),
            hasUnread: !!(a.unread && typeof a.unread.configure === 'function' && typeof a.unread.clear === 'function'),
            hasDraft: !!(a.draft && typeof a.draft.flush === 'function' && typeof a.draft.restore === 'function'),
            hasWorking: typeof a.isWorking === 'function',
          };
        })()`));
        if (rr.value) return rr;
        await sleep(250);
      }
      return ev(`(function(){ var a = window.__zprism; return a ? { ver: a.version, hash: a.hash, partial: true } : null; })()`);
    })()).value;
    check(
      `live payload v${BOOT_VERSION} exposes Phase C APIs & hash`,
      Boolean(r && r.ver === BOOT_VERSION && r.hash && r.hasCss && r.hasBeam && r.hasUnread && r.hasDraft && r.hasWorking),
      JSON.stringify(r),
    );
  }

  // Ensure HUD expanded for the beam API check (pebble/vanish states hide
  // chrome; the beam mode itself lives in the fx tab of the settings card now)
  await ev(`(function(){
    var h = document.getElementById('zprism-hud');
    if (h) { h.style.display = ''; h.classList.remove('zp-hidden', 'zp-gone'); }
  })()`);

  // 2. BEAM row: the #zp-panel float is retired. Assert the live contract:
  //    beam API reads/writes the mode (localStorage-backed), and the settings
  //    card's fx tab renders the seg control with off/theme/quota values.
  {
    const before = (await evAlive(`window.__zprism.beam.get()`)).value;
    const apiCheck = (await evAlive(`(function(){
      var a = window.__zprism;
      var okSet = a.beam.set(a.beam.get()); // roundtrip no-op write
      return { mode: a.beam.get(), state: typeof a.beam.state() === 'object', roundtrip: okSet };
    })()`)).value;
    check('beam API reads/roundtrips mode (off/theme/quota family)',
      apiCheck && ['off', 'theme', 'quota'].includes(apiCheck.mode) && apiCheck.state && apiCheck.roundtrip === apiCheck.mode,
      JSON.stringify(apiCheck));
    // settings-card seg control: open the host settings route (mount alone
    // needs the page), read the fx tab seg, then leave — the view gate hides
    // beam/dock chrome under html[data-zp-view="cover"] while the route is up.
    // spOpenNative's poll needs up to ~4s to land the card, so wait for it.
    await waitFor(() => ev(`(function(){
      var a = window.__zprism;
      if (!document.querySelector('[data-testid="settings-page"]')) {
        if (a.settings.open() !== 'ok') return null;
      }
      a.settings.mount();
      return document.getElementById('zprism-settings-card') ? true : null;
    })()`).then((r) => r.value === true || null), 6000, 200);
    const seg = (await ev(`(function(){
      var a = window.__zprism;
      if (!document.getElementById('zprism-settings-card')) return { noCard: true };
      if (a.settings.tab() !== 'fx') a.settings.tab('fx');
      var seg = document.getElementById('zp-sc-beam');
      if (!seg) return { noSeg: true };
      var vals = [];
      seg.querySelectorAll('button[data-v]').forEach(function(b){ vals.push(b.getAttribute('data-v')); });
      return { vals: vals, cur: seg.getAttribute('data-value') };
    })()`)).value;
    check('settings card fx tab renders BEAM seg (off/theme/quota)',
      seg && JSON.stringify(seg.vals) === JSON.stringify(['off', 'theme', 'quota']) && seg.cur === before,
      JSON.stringify(seg));
    // leave the host settings page before the beam-activation sections below
    await ev(`(function(){
      var back = document.querySelector('[data-testid="settings-back-button"]');
      if (back) {
        var rect = back.getBoundingClientRect();
        var opts = {bubbles:true, cancelable:true, view:window, clientX:rect.left+rect.width/2, clientY:rect.top+rect.height/2};
        back.dispatchEvent(new PointerEvent('pointerdown', opts));
        back.dispatchEvent(new PointerEvent('pointerup', opts));
        back.dispatchEvent(new MouseEvent('click', opts));
      }
      return 1;
    })()`);
    for (let i = 0; i < 12; i++) {
      await ev('window.__zprism.view.sync()');
      await sleep(150);
      const v = (await ev('document.documentElement.getAttribute("data-zp-view")')).value;
      if (v !== 'cover') break;
    }
  }

  // 3. custom.css live injection, <head> end placement & disable removal
  {
    const r1 = (await ev(`window.__zprism.setCustomCss({ enabled: true, revision: 9001, css: 'html[data-zprism]{--zp-v15-live-css:1}' })`)).value;
    const pos = (await ev(`(function(){
      var st = document.getElementById('zprism-custom-css');
      return {
        inHead: st && st.parentElement === document.head,
        isLast: document.head.lastElementChild === st,
        val: getComputedStyle(document.documentElement).getPropertyValue('--zp-v15-live-css').trim()
      };
    })()`)).value;
    const rStale = (await ev(`window.__zprism.setCustomCss({ enabled: true, revision: 9000, css: 'html{--zp-v15-live-css:99}' })`)).value;
    const rOff = (await ev(`window.__zprism.setCustomCss({ enabled: false, revision: 9002, css: '' })`)).value;
    check(
      'live custom.css attaches at <head> tail, ignores out-of-order rev, and cleans on disable',
      Boolean(r1.mounted && pos.inHead && pos.isLast && pos.val === '1' && rStale.revision === 9001 && !rOff.mounted),
      JSON.stringify({ r1, pos, rStale, rOff }),
    );
  }

  // 4. ComposerWorkingBeam over real ZCode composer surface
  {
    await ev(`(function(){
      window.__v15OrigHasFocus = document.hasFocus;
      document.hasFocus = function () { return true; };
      window.dispatchEvent(new Event('focus'));
      window.__zprism.beam.set('theme');
      var f = document.createElement('span');
      f.id = 'zp-v15-stop-fixture';
      f.setAttribute('data-testid', 'v4-stop');
      f.style.display = 'none';
      document.body.appendChild(f);
      window.__zprism.unread.sync();
    })()`);
    await sleep(320);
    const st = (await ev(`window.__zprism.beam.state()`)).value;
    /* measure the SAME target the payload beams around: the inner
     * form card (17-beam.js zpComposerCardTarget), not the outer composer
     * region — the region carries a taller tools strip above the input card
     * (seen live 2026-12-08: 145px region vs 105px card, fake-red alignment) */
    const compRect = (await ev(`(function(){
      var comps = document.querySelectorAll('[data-testid="v4-composer"]');
      var comp = null;
      for (var i = 0; i < comps.length; i++) {
        var cr0 = comps[i].getBoundingClientRect();
        if (cr0 && cr0.width > 10 && cr0.height > 10) { comp = comps[i]; break; }
      }
      if (!comp) comp = comps[0] || null;
      if (!comp) return null;
      var surf = comp.querySelector('.chat-composer-input-surface');
      var card = (surf || comp).querySelector('form > div:last-child');
      var target = surf || comp;
      if (card) {
        var fr = card.getBoundingClientRect();
        var rad = parseFloat(getComputedStyle(card).borderTopLeftRadius);
        if (fr && fr.width > 10 && fr.height > 10 && isFinite(rad) && rad > 0) target = card;
      }
      var r = target.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    })()`)).value;
    const aligned = Boolean(
      st && st.rect && compRect &&
      Math.abs(st.rect.left - (compRect.x - 4)) <= 2 &&
      Math.abs(st.rect.top - (compRect.y - 4)) <= 2 &&
      Math.abs(st.rect.width - (compRect.w + 8)) <= 2,
    );
    check('ComposerWorkingBeam activates, draws & aligns to live ZCode composer surface', Boolean(st && st.active && st.working && st.draws >= 3 && aligned), JSON.stringify({ st, compRect }));
    await shot('v15-beam-active');

    await ev(`(function(){
      var f = document.getElementById('zp-v15-stop-fixture');
      if (f) f.remove();
      window.__zprism.unread.sync();
    })()`);
    await sleep(480);
    // "beam parks" requires the host to go idle after the fixture disappears.
    // Only a laid-out stop / streaming / running signal counts as genuinely
    // busy (isWorking() is presence-only and fits fixture residue too).
    // Skipping is disclosed, not silent (制造态三件套: 未落地即声明).
    const busyNow = (await ev(busyProbeJs)).value;
    const hostBusy = !!(busyNow && busyNow.busy);
    const parked = (await ev(`window.__zprism.beam.state()`)).value;
    if (hostBusy) {
      results.push({ name: 'ComposerWorkingBeam fades out and parks after stop disappears', ok: true, detail: 'not evaluated — host mid-generation (visible stop/stream); beam correctly stays active' });
      console.log(`SKIP  ComposerWorkingBeam fades out and parks after stop disappears  — not evaluated — state never manufactured (busy=${JSON.stringify(busyNow)})`);
    } else {
      check('ComposerWorkingBeam fades out and parks after stop disappears', Boolean(parked && !parked.active && !parked.running && parked.fade === 0), JSON.stringify(parked));
    }
  }

  // 5. Unread Title (N) on live ZCode page — same environment guard: the
  // title guard only fires on completion events, which a genuinely busy host
  // suppresses (visibly busy only; hidden stop residue must not skip)
  {
    const busy5 = (await ev(busyProbeJs)).value;
    const hostBusy5 = !!(busy5 && busy5.busy);
    if (hostBusy5) {
      results.push({ name: 'live page adds (1) on unfocused completion and clears on focus', ok: true, detail: 'not evaluated — host mid-generation (visible stop/stream); completion events suppressed by design' });
      console.log(`SKIP  live page adds (1) on unfocused completion and clears on focus  — not evaluated — state never manufactured (busy=${JSON.stringify(busy5)})`);
    } else {
    await ev(`(function(){
      window.__zprism.unread.configure({ enabled: true });
      window.__zprism.unread.clear();
      document.hasFocus = function () { return false; };
      var f = document.createElement('span');
      f.id = 'zp-v15-stop-fixture';
      f.setAttribute('data-testid', 'v4-stop');
      f.style.display = 'none';
      document.body.appendChild(f);
      window.__zprism.unread.sync();
      f.remove();
      window.__zprism.unread.sync();
    })()`);
    const t1 = (await ev(`document.title`)).value;
    await ev(`(function(){ document.hasFocus = function () { return true; }; window.dispatchEvent(new Event('focus')); })()`);
    const t2 = (await ev(`document.title`)).value;
    check('live page adds (1) on unfocused completion and clears on focus', /^\(1\)\s+/.test(t1 || '') && !/^\(\d+\)\s+/.test(t2 || ''), JSON.stringify({ t1, t2 }));
    }
  }

  // 6. UNMOUNT + fresh reboot symmetry on live page
  {
    await ev(`(function(){
      window.__zprism.setCustomCss({ enabled: true, revision: 9003, css: 'html{--zp-v15-live-css:2}' });
      window.__zprism.beam.set('theme');
    })()`);
    await ev(UNMOUNT);
    await sleep(120);
    const afterUm = (await evAlive(`({
      api: !!window.__zprism,
      beam: !!document.getElementById('zprism-beam'),
      beamStyle: !!document.getElementById('zprism-beam-style'),
      customCss: !!document.getElementById('zprism-custom-css'),
      hud: !!document.getElementById('zprism-hud')
    })`)).value;
    check('UNMOUNT cleans all Phase C nodes on live ZCode', Boolean(afterUm && !afterUm.api && !afterUm.beam && !afterUm.beamStyle && !afterUm.customCss && !afterUm.hud), JSON.stringify(afterUm));

    await ev(BOOT);
    await sleep(250);
    const rebooted = (await evAlive(`({ ver: window.__zprism && window.__zprism.version, hud: document.querySelectorAll('#zprism-hud').length })`)).value;
    check(`fresh re-boot restores v${BOOT_VERSION} cleanly`, Boolean(rebooted && rebooted.ver === BOOT_VERSION && rebooted.hud === 1), JSON.stringify(rebooted));
  }
} finally {
  try {
    await ev(`(function(){
      var f = document.getElementById('zp-v15-stop-fixture');
      if (f) f.remove();
      if (window.__v15OrigHasFocus) { document.hasFocus = window.__v15OrigHasFocus; delete window.__v15OrigHasFocus; }
    })()`);
    if (snap) {
      if (snap.data) await ev(`window.__zprism && window.__zprism.setData && window.__zprism.setData(${JSON.stringify(snap.data)})`);
      await ev(`window.__zprism && window.__zprism.beam && window.__zprism.beam.set(${JSON.stringify(snap.beam)})`);
      await ev(`window.__zprism && window.__zprism.unread && window.__zprism.unread.configure({ enabled: ${JSON.stringify(snap.unread?.enabled ?? true)} })`);
      await ev(`window.__zprism && window.__zprism.unread && window.__zprism.unread.clear()`);
      if (snap.title) await ev(`document.title = ${JSON.stringify(snap.title.replace(/^\(\d+\)\s+/, ''))}`);
      if (snap.hidden) await ev(`window.__zprism && window.__zprism.hide && window.__zprism.hide()`);
      // snap.collapsed is always false now (zp-collapsed retired) — kept as a
      // no-op branch so a stale snapshot from an older suite never re-adds it
    }
    if (settingsSnap) {
      await ev(`(function(){try{var k=${JSON.stringify(settingsSnap)};if(k.tab===null)localStorage.removeItem("__zprism-settings-tab");else localStorage.setItem("__zprism-settings-tab",k.tab);if(k.open===null)localStorage.removeItem("__zprism-settings-open");else localStorage.setItem("__zprism-settings-open",k.open);return "restored";}catch(e){return "restore-failed";}})()`);
    }
    await ev(releaseLeaseJs);
  } catch {}
  c.close();
}

const passed = results.filter((r) => r.ok).length;
console.log(`\nSUMMARY: ${passed}/${results.length} PASS`);
process.exit(passed === results.length ? 0 : 1);
