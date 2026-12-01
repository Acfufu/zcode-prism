#!/usr/bin/env node
// probe-wb43-cleanup.mjs — remove uitest-v043/v04 workbench fixtures from the
// live page after a crashed suite run (section 10 cleanup never executes when
// an eval throws mid-suite). Also prunes the synthetic block's content
// signature from the fold-memo LS key and restores host navigators whose
// data-testid the suite parked (data-zp-saved-nav). Idempotent: safe to run
// repeatedly, zero-op when no residue. Read-only otherwise. Usage:
//   node tools/probe-wb43-cleanup.mjs
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT) || Number(
  readFileSync(join(homedir(), 'Library/Application Support/ZCode/session/DevToolsActivePort'), 'utf8').split('\n')[0],
);
const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) { console.error('no renderer target'); process.exit(1); }
const c = new CdpClient(pages[0].webSocketDebuggerUrl);
await c.connect();

const res = (await c.evalJson(`(function () {
  var r = { removedBlock: false, removedNav: false, restoredNavs: 0, memoPruned: null, sig: null };
  /* same djb2 head+tail+length shape as boot.js wbSig */
  function djb2(t) {
    var s = t.slice(0, 8192) + (t.length > 8192 ? t.slice(-1024) : '');
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return h + ':' + t.length;
  }
  var host = document.getElementById('zp-wb-testblock');
  var pre = host && host.shadowRoot ? host.shadowRoot.querySelector('pre[data-file=""]') : null;
  var t;
  if (pre) t = String(pre.textContent || '');
  else {
    var lines = [];
    for (var i = 0; i < 80; i++) lines.push('const x' + i + ' = ' + (i * 42) + '; // uitest-v043 pad');
    t = lines.join('\\n');
  }
  var sig = djb2(t);
  r.sig = sig;
  try {
    var arr = JSON.parse(localStorage.getItem('__zprism-wb-foldmemo') || '[]');
    var before = arr.length;
    arr = arr.filter(function (s) { return s !== sig; });
    localStorage.setItem('__zprism-wb-foldmemo', JSON.stringify(arr));
    r.memoPruned = before - arr.length;
  } catch (e) { r.memoErr = String(e); }
  var saved = window.__zpSavedNav || [];
  for (var k = 0; k < saved.length; k++) {
    if (saved[k].el && saved[k].el.isConnected) {
      saved[k].el.setAttribute('data-testid', 'v4-turn-navigator');
      saved[k].el.removeAttribute('data-zp-saved-nav');
      r.restoredNavs++;
    }
  }
  window.__zpSavedNav = [];
  document.querySelectorAll('[data-zp-saved-nav]').forEach(function (el) {
    el.setAttribute('data-testid', 'v4-turn-navigator');
    el.removeAttribute('data-zp-saved-nav');
    r.restoredNavs++;
  });
  var nav = document.getElementById('zp-wb-testnav');
  if (nav) { nav.remove(); r.removedNav = true; }
  if (host) { host.remove(); r.removedBlock = true; }
  r.residue = {
    block: !!document.getElementById('zp-wb-testblock'),
    nav: !!document.getElementById('zp-wb-testnav'),
    parked: document.querySelectorAll('[data-zp-saved-nav]').length,
    canary: !!document.getElementById('zp-canary'),
    ariaCopy: (window.__zprism && window.__zprism.wb && window.__zprism.wb.turns
      ? window.__zprism.wb.turns().filter(function (x) { return x.nav && /aria-fallback-copy-for-turn-/.test(x.nav); }).length
      : 0)
  };
  return r;
})()`)).value;

console.log(JSON.stringify(res, null, 1));
const clean = res && res.residue && !res.residue.block && !res.residue.nav && res.residue.parked === 0 && res.residue.ariaCopy === 0;
console.log(clean ? 'CLEAN' : 'RESIDUE LEFT');
process.exit(clean ? 0 : 1);
