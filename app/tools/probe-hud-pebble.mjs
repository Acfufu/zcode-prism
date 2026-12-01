#!/usr/bin/env node
// probe-hud-pebble.mjs — attach to a LIVE ZCode instance (read-only, zero
// synthetic events) and dump the HUD's hide-state facts: mount, version,
// zp-hidden class, inline display, geometry, computed opacity, gem/dot rects,
// LS hidden flag, title. Answers "user hid the HUD — where is the pebble?"
// Usage: node app/tools/probe-hud-pebble.mjs [--port N]
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const portArg = arg('--port', null);
const sessionDir = arg('--session-dir', join(homedir(), 'Library', 'Application Support', 'ZCode', 'session'));

async function findPort() {
  if (portArg) return Number(portArg);
  const raw = readFileSync(join(sessionDir, 'DevToolsActivePort'), 'utf8');
  const port = Number(raw.split('\n')[0]?.trim());
  if (!port) throw new Error(`no port in ${sessionDir}/DevToolsActivePort`);
  return port;
}

const port = await findPort();
const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) throw new Error('no main renderer page target');

for (const page of pages) {
  const c = new CdpClient(page.webSocketDebuggerUrl);
  await c.connect();
  const res = await c.evalJson(`(function(){
    var hud = document.getElementById('zprism-hud');
    if (!hud) return { mounted: false, version: (window.__zprism || {}).version || null };
    var r = hud.getBoundingClientRect();
    var gem = hud.querySelector('.zp-gem');
    var dot = hud.querySelector('.zp-dot');
    var cs = getComputedStyle(hud);
    return {
      mounted: true,
      version: (window.__zprism || {}).version || null,
      cls: hud.className,
      inlineDisplay: hud.style.display || '(none)',
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      inViewport: r.width > 0 && r.right > 0 && r.bottom > 0 && r.x < innerWidth && r.y < innerHeight,
      opacity: cs.opacity,
      visibility: cs.visibility,
      gem: gem ? (function(){ var g = gem.getBoundingClientRect(); return { w: Math.round(g.width), h: Math.round(g.height) }; })() : null,
      dot: dot ? (function(){ var g = dot.getBoundingClientRect(); return { w: Math.round(g.width), h: Math.round(g.height) }; })() : null,
      title: hud.title || '(empty)',
      lsHidden: localStorage.getItem('__zprism-hud-hidden'),
      viewport: { w: innerWidth, h: innerHeight }
    };
  })()`);
  console.log(`target ${page.id}:`);
  console.log(JSON.stringify(res.value ?? res.error, null, 2));
  c.close();
}
