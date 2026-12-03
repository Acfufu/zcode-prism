#!/usr/bin/env node
// probe-layer-z.mjs — live measurement for v0.12.5 floating-layer switch:
// wait for the kicked daemon to push the new payload, snapshot the host's
// z-index landscape, flip the ambient trio to normal mode, measure what can
// cover what (elementFromPoint + z buckets), then restore top mode.
// Read-only except the layer flip, which is restored before exit.
// Usage: node app/tools/probe-layer-z.mjs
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

const BOOT = readFileSync(new URL('../payload/boot.js', import.meta.url), 'utf8');
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. wait for the daemon's push to land (3s attach tick re-evals on mismatch)
let version = null;
for (let i = 0; i < 45; i++) {
  version = (await c.evalJson(`window.__zprism && window.__zprism.version`)).value ?? null;
  if (version === BOOT_VERSION) break;
  await sleep(2000);
}
if (version !== BOOT_VERSION) {
  console.error(`payload never reached ${BOOT_VERSION} (live: ${version})`);
  process.exit(1);
}
console.log(`live payload: ${version}`);

// 2. z landscape snapshot helper (host elements only, prism-owned excluded)
const SNAP = `(function () {
  var desc = function (el) {
    var d = el.tagName.toLowerCase();
    if (el.id) d += '#' + el.id;
    var tid = el.getAttribute && el.getAttribute('data-testid');
    if (tid) d += '[' + tid + ']';
    var cl = el.classList && el.classList.length ? '.' + String(el.classList[0]) : '';
    return (d + cl).slice(0, 80);
  };
  var own = function (el) {
    if (el.closest && el.closest('[data-zprism-owned],#zprism-hud,#zprism-vial-dock,#zprism-vial-pop,#zprism-wb-trigger,#zprism-wb-outline,#zprism-omni-panel,#zprism-omni-menu,#zprism-omni-toast,#zprism-thought-sub')) return true;
    return /zprism|zp-/.test(el.id || '');
  };
  var buckets = {};
  var els = document.querySelectorAll('*');
  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    if (own(el)) continue;
    var cs = getComputedStyle(el);
    var z = parseFloat(cs.zIndex);
    if (!isFinite(z) || z < 1) continue;
    var pos = cs.position;
    if (pos !== 'fixed' && pos !== 'absolute' && pos !== 'sticky') continue;
    var b = buckets[z] || (buckets[z] = { n: 0, samples: [] });
    b.n++;
    if (b.samples.length < 3) b.samples.push(desc(el));
  }
  var zs = Object.keys(buckets).map(Number).sort(function (a, b) { return a - b; });
  var out = {};
  zs.forEach(function (z) { out[z] = buckets[z]; });
  return {
    mode: window.__zprism.getLayerMode(),
    ambient: {
      hud: Number(getComputedStyle(document.getElementById('zprism-hud')).zIndex),
      vial: document.getElementById('zprism-vial-dock') ? Number(getComputedStyle(document.getElementById('zprism-vial-dock')).zIndex) : null,
      trig: document.getElementById('zprism-wb-trigger') ? Number(getComputedStyle(document.getElementById('zprism-wb-trigger')).zIndex) : null
    },
    overlays: {
      dialog: document.querySelector('[role="dialog"]') ? Number(getComputedStyle(document.querySelector('[role="dialog"]')).zIndex) : null,
      menu: document.querySelector('[role="menu"]') ? Number(getComputedStyle(document.querySelector('[role="menu"]')).zIndex) : null,
      radixPopper: document.querySelector('[data-radix-popper-content-wrapper]') ? Number(getComputedStyle(document.querySelector('[data-radix-popper-content-wrapper]')).zIndex) : null
    },
    hostZ: out
  };
})()`;

try {
  // 3. before: top mode + host landscape
  const before = (await c.evalJson(SNAP)).value;
  console.log('\n== TOP mode (before) ==');
  console.log('ambient:', JSON.stringify(before.ambient));
  console.log('host overlay anchors:', JSON.stringify(before.overlays));
  const zsBefore = Object.keys(before.hostZ).map(Number).sort((a, b) => a - b);
  console.log('host z buckets (pos≥fixed/abs/sticky, z≥1):');
  zsBefore.forEach((z) => console.log(`  z=${z} ×${before.hostZ[z].n}  ${before.hostZ[z].samples.join(' | ')}`));

  // 4. flip to normal, measure (single expression: snapshot + hud hit merged)
  await c.evalJson(`window.__zprism.setLayerMode('normal')`);
  const after = (await c.evalJson(`(function () {
    var S = ${SNAP};
    var hud = document.getElementById('zprism-hud');
    var r = hud.getBoundingClientRect();
    var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    S.hudHit = hit ? (hit.closest('#zprism-hud') ? 'hud' : (hit.id || hit.tagName)) : 'none';
    return S;
  })()`)).value;
  console.log('\n== NORMAL mode (after) ==');
  console.log('mode:', after.mode, 'ambient:', JSON.stringify(after.ambient), 'hud center hit:', after.hudHit);
  const zsAfter = Object.keys(after.hostZ).map(Number).sort((a, b) => a - b);
  const coverers = zsAfter.filter((z) => z >= 1 && z <= 42);
  const above = zsAfter.filter((z) => z > 42 && z < 2147482998);
  console.log('host z in [1,42] (can cover normal-mode ambient):', coverers.length ? '' : 'none');
  coverers.forEach((z) => console.log(`  z=${z} ×${after.hostZ[z].n}  ${after.hostZ[z].samples.join(' | ')}`));
  console.log('host z in (42, top-tier) (overlay tier, covers normal ambient):', above.length ? '' : 'none live right now');
  above.forEach((z) => console.log(`  z=${z} ×${after.hostZ[z].n}  ${after.hostZ[z].samples.join(' | ')}`));

  // 5. restore factory default
  await c.evalJson(`window.__zprism.setLayerMode('top')`);
  const restored = (await c.evalJson(`({
    mode: window.__zprism.getLayerMode(),
    ls: localStorage.getItem('__zprism-layer'),
    attr: document.documentElement.getAttribute('data-zp-layer'),
    hud: Number(getComputedStyle(document.getElementById('zprism-hud')).zIndex)
  })`)).value;
  console.log('\nrestored:', JSON.stringify(restored));
  if (!restored || restored.mode !== 'top' || restored.attr !== null || restored.hud !== 2147483647) {
    console.error('restore FAILED');
    process.exit(1);
  }
} finally {
  try { await c.evalJson(`window.__zprism && window.__zprism.setLayerMode('top')`); } catch {}
  c.close();
}
console.log('\nprobe-layer-z: done');
