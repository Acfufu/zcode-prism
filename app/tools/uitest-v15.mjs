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

const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
const ev = (expr) => c.evalJson(expr);
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));

const BOOT = readFileSync(new URL('../payload/boot.js', import.meta.url), 'utf8');
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
const daemonSrc = readFileSync(new URL('../daemon.mjs', import.meta.url), 'utf8');
const umMatch = /const UNMOUNT_SNIPPET =([\s\S]*?);\s*const PORT_FILE/.exec(daemonSrc);
if (!umMatch) { console.error('cannot extract UNMOUNT_SNIPPET from daemon.mjs'); process.exit(1); }
const UNMOUNT = new Function('return (' + umMatch[1].trim() + ')')();

const leaseJs = (ttlMs = 90_000) => `window.__zprismTestLease = { owner: 'uitest-v15', until: Date.now() + ${ttlMs} }; 'leased'`;
const releaseLeaseJs = `try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; } 'released'`;

const snap = (await ev(`(function(){
  var a = window.__zprism;
  if (!a) return null;
  var hud = document.getElementById('zprism-hud');
  var panel = document.getElementById('zp-panel');
  return {
    data: a.data || null,
    beam: a.beam ? a.beam.get() : 'off',
    unread: a.unread ? a.unread.state() : { enabled: true },
    title: document.title,
    hidden: !!(hud && hud.classList.contains('zp-hidden')),
    collapsed: !!(hud && hud.classList.contains('zp-collapsed')),
    panelOpen: !!(panel && panel.style.display !== 'none'),
  };
})()`)).value;

try {
  await ev(leaseJs());

  // 1. Version, hash & Phase C API presence
  {
    const r = (await ev(`(function(){
      var a = window.__zprism;
      return a ? {
        ver: a.version,
        hash: a.hash,
        hasCss: typeof a.setCustomCss === 'function' && typeof a.getCustomCss === 'function',
        hasBeam: !!(a.beam && typeof a.beam.set === 'function' && typeof a.beam.state === 'function'),
        hasUnread: !!(a.unread && typeof a.unread.configure === 'function' && typeof a.unread.clear === 'function'),
        hasDraft: !!(a.draft && typeof a.draft.flush === 'function' && typeof a.draft.restore === 'function'),
        hasWorking: typeof a.isWorking === 'function',
      } : null;
    })()`)).value;
    check(
      `live payload v${BOOT_VERSION} exposes Phase C APIs & hash`,
      Boolean(r && r.ver === BOOT_VERSION && r.hash && r.hasCss && r.hasBeam && r.hasUnread && r.hasDraft && r.hasWorking),
      JSON.stringify(r),
    );
  }

  // Ensure HUD expanded for gear panel check
  await ev(`(function(){
    var h = document.getElementById('zprism-hud');
    if (h) { h.style.display = ''; h.classList.remove('zp-hidden', 'zp-collapsed'); }
  })()`);

  // 2. HUD gear BEAM row
  {
    await ev(`(function(){
      var p = document.getElementById('zp-panel');
      if (!p || p.style.display === 'none') document.getElementById('zp-gear').click();
    })()`);
    const r = (await ev(`({
      off: !!document.getElementById('zp-beam-off'),
      theme: !!document.getElementById('zp-beam-theme'),
      quota: !!document.getElementById('zp-beam-quota'),
      curOff: document.getElementById('zp-beam-off')?.classList.contains('cur')
    })`)).value;
    check('HUD gear panel renders BEAM row (off/theme/quota)', Boolean(r && r.off && r.theme && r.quota), JSON.stringify(r));
    await ev(`document.getElementById('zp-panel').style.display = 'none'`);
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
    const compRect = (await ev(`(function(){
      var c = document.querySelector('[data-testid="v4-composer"] .chat-composer-input-surface') || document.querySelector('[data-testid="v4-composer"]');
      if (!c) return null;
      var r = c.getBoundingClientRect();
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
    const parked = (await ev(`window.__zprism.beam.state()`)).value;
    check('ComposerWorkingBeam fades out and parks after stop disappears', Boolean(parked && !parked.active && !parked.running && parked.fade === 0), JSON.stringify(parked));
  }

  // 5. Unread Title (N) on live ZCode page
  {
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

  // 6. UNMOUNT + fresh reboot symmetry on live page
  {
    await ev(`(function(){
      window.__zprism.setCustomCss({ enabled: true, revision: 9003, css: 'html{--zp-v15-live-css:2}' });
      window.__zprism.beam.set('theme');
    })()`);
    await ev(UNMOUNT);
    await sleep(120);
    const afterUm = (await ev(`({
      api: !!window.__zprism,
      beam: !!document.getElementById('zprism-beam'),
      beamStyle: !!document.getElementById('zprism-beam-style'),
      customCss: !!document.getElementById('zprism-custom-css'),
      hud: !!document.getElementById('zprism-hud')
    })`)).value;
    check('UNMOUNT cleans all Phase C nodes on live ZCode', Boolean(afterUm && !afterUm.api && !afterUm.beam && !afterUm.beamStyle && !afterUm.customCss && !afterUm.hud), JSON.stringify(afterUm));

    await ev(BOOT);
    await sleep(250);
    const rebooted = (await ev(`({ ver: window.__zprism && window.__zprism.version, hud: document.querySelectorAll('#zprism-hud').length })`)).value;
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
      if (snap.collapsed) await ev(`var h = document.getElementById('zprism-hud'); if (h) h.classList.add('zp-collapsed')`);
    }
    await ev(releaseLeaseJs);
  } catch {}
  c.close();
}

const passed = results.filter((r) => r.ok).length;
console.log(`\nSUMMARY: ${passed}/${results.length} PASS`);
process.exit(passed === results.length ? 0 : 1);
