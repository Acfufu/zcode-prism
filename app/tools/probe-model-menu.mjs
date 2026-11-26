#!/usr/bin/env node
// probe-model-menu.mjs — attach to a LIVE ZCode instance (read-only, never
// relaunches, never selects a model) and map the model-menu surface the
// effort slider would need:
//   1. trigger candidates: [class*="model" i], aria-haspopup buttons, model testids
//   2. open the menu (synthetic pointerdown+click on the best trigger), then
//      inventory the popup: menuitems, effort/thinking markers, grouping
//   3. screenshot the open menu, then Escape to restore the pre-probe state
// Usage:
//   node tools/probe-model-menu.mjs [--port N] [--root <dir>]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const portArg = arg('--port', null);
const rootDir = arg('--root', '/tmp/zprism-probe-menu');
mkdirSync(join(rootDir, 'logs'), { recursive: true });

async function findPort() {
  if (portArg) return Number(portArg);
  const raw = readFileSync(join(homedir(), 'Library', 'Application Support', 'ZCode', 'session', 'DevToolsActivePort'), 'utf8');
  const port = Number(raw.split('\n')[0]?.trim());
  if (!port) throw new Error('no live port');
  return port;
}

const port = await findPort();
const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) { console.error('no renderer target on port', port); process.exit(1); }
const page = pages[0];
console.log('target:', page.url.slice(0, 80));

const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
const ev = (expr) => c.evalJson(expr);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// step 1: trigger candidates (fully synchronous snippet)
const TRIGGERS = `(() => {
  const qa = (s) => [...document.querySelectorAll(s)];
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  const brief = (el, n = 120) => String(el?.className || '').slice(0, n);
  const seen = new Set(); const out = [];
  const push = (el, why) => {
    if (!el || seen.has(el)) return; seen.add(el);
    const r = rect(el);
    if (r.w < 4 || r.h < 4) return;
    out.push({
      why, tag: el.tagName, testid: el.getAttribute('data-testid'),
      aria: el.getAttribute('aria-label') || el.getAttribute('aria-haspopup'),
      text: (el.textContent || '').trim().slice(0, 60), cls: brief(el), rect: r,
      hasPopup: el.getAttribute('aria-haspopup'),
    });
  };
  qa('[class*="model" i]').forEach((el) => push(el.closest('button,[role="button"],[aria-haspopup]') || el, 'class~model'));
  qa('button[aria-haspopup]').forEach((el) => push(el, 'aria-haspopup'));
  qa('[data-testid*="model" i]').forEach((el) => push(el, 'testid~model'));
  return out.slice(0, 40);
})()`;

const t = await ev(TRIGGERS);
console.log('\n== trigger candidates ==');
for (const c2 of t.value || []) console.log(JSON.stringify(c2));

// step 2: click the trigger whose text/testid smells most like a model picker;
// prefer an explicit testid, else the aria-haspopup button nearest the composer
const PICK = `(() => {
  const qa = (s) => [...document.querySelectorAll(s)];
  const cands = qa('[data-testid*="model" i]').filter((el) => el.getBoundingClientRect().width > 4);
  const btn = cands.find((el) => el.getAttribute('aria-haspopup')) ||
              cands.find((el) => el.closest('button,[role="button"]')) || cands[0];
  if (!btn) return 'no-candidate';
  const target = btn.closest('button,[role="button"]') || btn;
  const r = target.getBoundingClientRect();
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  const opts = { bubbles: true, cancelable: true, clientX: cx, clientY: cy, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
  target.dispatchEvent(new PointerEvent('pointerdown', opts));
  target.dispatchEvent(new PointerEvent('pointerup', opts));
  target.dispatchEvent(new PointerEvent('click', opts));
  target.dispatchEvent(new MouseEvent('mousedown', opts));
  target.dispatchEvent(new MouseEvent('mouseup', opts));
  target.dispatchEvent(new MouseEvent('click', opts));
  return 'clicked:' + (target.getAttribute('data-testid') || target.tagName) + '@' + Math.round(cx) + ',' + Math.round(cy);
})()`;

const clicked = await ev(PICK);
console.log('\n== open attempt ==', clicked.value);

await sleep(700);
await c.screenshot(join(rootDir, 'logs', 'mm-open.png'));

const MENU = `(() => {
  const qa = (s) => [...document.querySelectorAll(s)];
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  // popup layers = fixed/absolute elements with menu semantics that did not exist on body before;
  // scan broadly: role menu/listbox/dialog, high z-index floats
  const floats = qa('div,ul,[role]').filter((el) => {
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' && cs.position !== 'absolute') return false;
    if (Number(cs.zIndex) < 40) return false;
    const r = el.getBoundingClientRect();
    return r.w > 120 && r.h > 60 && (el.offsetWidth || el.offsetHeight);
  });
  const brief = (el, n = 140) => String(el?.className || '').slice(0, n);
  const layers = floats.map((el) => ({
    tag: el.tagName, role: el.getAttribute('role'), testid: el.getAttribute('data-testid'),
    cls: brief(el, 200), rect: rect(el), z: getComputedStyle(el).zIndex,
    text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 300),
  }));
  // menu items across the whole doc (they only exist while open)
  const items = qa('[role="menuitem"],[role="option"],[role="menu"] [role="button"],[role="listbox"] > *').map((el) => ({
    role: el.getAttribute('role'), testid: el.getAttribute('data-testid'),
    aria: el.getAttribute('aria-label'),
    text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
    cls: brief(el, 100), rect: rect(el),
    checked: el.getAttribute('aria-checked') || el.getAttribute('data-state') || el.getAttribute('aria-selected'),
  }));
  const effortish = qa('[data-testid*="effort" i],[data-testid*="think" i],[data-testid*="reason" i],[class*="effort" i],[class*="think" i]').map((el) => ({
    tag: el.tagName, testid: el.getAttribute('data-testid'), cls: brief(el), text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 100),
  }));
  return { layers: layers.slice(0, 12), itemCount: items.length, items: items.slice(0, 60), effortish: effortish.slice(0, 20) };
})()`;

const m = await ev(MENU);
console.log('\n== open menu state ==');
console.log(JSON.stringify(m.value, null, 1));

// step 3: restore — Escape + outside pointerdown, then confirm popups gone
const CLOSE = `(() => {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  return 'closed';
})()`;
await ev(CLOSE);
await sleep(400);
const after = await ev(MENU);
console.log('\n== after close: itemCount =', after.value?.itemCount, 'layers =', after.value?.layers?.length);

writeFileSync(join(rootDir, 'probe-model-menu.json'), JSON.stringify({ triggers: t.value, clicked: clicked.value, open: m.value, afterClose: { itemCount: after.value?.itemCount } }, null, 2));
console.log('\njson ->', join(rootDir, 'probe-model-menu.json'));
c.close();
process.exit(0);
