#!/usr/bin/env node
// probe-model-menu2.mjs — second pass: full menu item inventory + composer
// effort controls. Read-only; Escape restores state.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

const rootDir = '/tmp/zprism-probe-menu';
mkdirSync(join(rootDir, 'logs'), { recursive: true });

const raw = readFileSync(join(homedir(), 'Library', 'Application Support', 'ZCode', 'session', 'DevToolsActivePort'), 'utf8');
const port = Number(raw.split('\n')[0]?.trim());
const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) { console.error('no renderer target'); process.exit(1); }
const c = new CdpClient(pages[0].webSocketDebuggerUrl);
await c.connect();
const ev = (expr) => c.evalJson(expr);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// open menu via the trigger
const OPEN = `(() => {
  const t = document.querySelector('[data-testid="chat-model-select-trigger"]');
  if (!t) return 'no-trigger';
  const r = t.getBoundingClientRect();
  const opts = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
  t.dispatchEvent(new PointerEvent('pointerdown', opts));
  t.dispatchEvent(new PointerEvent('pointerup', opts));
  t.dispatchEvent(new MouseEvent('click', opts));
  return 'opened';
})()`;
console.log('open:', (await ev(OPEN)).value);
await sleep(600);
await c.screenshot(join(rootDir, 'logs', 'mm2-open.png'));

// full inventory: any element whose testid starts with chat-model-select or
// lives inside a portal layer; plus composer effort controls (menu closed later)
const SCAN = `(() => {
  const qa = (s) => [...document.querySelectorAll(s)];
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  const brief = (el, n = 110) => String(el?.className || '').slice(0, n);
  const items = qa('[data-testid^="chat-model-select"], [data-testid="composer-model-panel"] [role="option"]').map((el) => ({
    testid: el.getAttribute('data-testid'), tag: el.tagName, role: el.getAttribute('role'),
    aria: el.getAttribute('aria-label'), checked: el.getAttribute('aria-checked') || el.getAttribute('data-state'),
    text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 90), rect: rect(el), cls: brief(el),
  }));
  const portals = qa('[data-radix-popper-content-wrapper], [role="dialog"], [role="listbox"], [role="menu"]').map((el) => ({
    tag: el.tagName, role: el.getAttribute('role'), testid: el.getAttribute('data-testid'),
    cls: brief(el, 160), rect: rect(el), childTestids: [...el.querySelectorAll('[data-testid]')].slice(0, 30).map((x) => x.getAttribute('data-testid')),
  }));
  return { items, portals };
})()`;
const scan = await ev(SCAN);
console.log('\n== menu open: model-select elements ==', (scan.value.items || []).length);
for (const it of scan.value.items || []) console.log(JSON.stringify(it));
console.log('\n== portal layers ==');
for (const p of scan.value.portals || []) console.log(JSON.stringify(p));

// PERSIST FIRST — the synthetic Escape below can interrupt our own tool call
// (ESC is the CLI's interrupt shortcut in this very renderer); the JSON must
// already be on disk when that happens.
writeFileSync(join(rootDir, 'probe-model-menu2.json'), JSON.stringify({ scan: scan.value }, null, 2));

// close menu via outside pointerdown (NEVER synthetic Escape — ESC interrupts the CLI in this renderer)
await ev(`(() => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true })); return 1; })()`);
await sleep(300);

const COMPOSER = `(() => {
  const qa = (s) => [...document.querySelectorAll(s)];
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  const brief = (el, n = 130) => String(el?.className || '').slice(0, n);
  const comp = document.querySelector('[data-testid="v4-composer"]');
  const scope = comp || document;
  const hits = qa('[data-testid*="effort" i], [data-testid*="reason" i], [data-testid*="think" i], [aria-label*="推理" i], [aria-label*="思考" i], [aria-keyshortcuts]')
    .filter((el) => scope.contains(el) || el.contains(comp))
    .map((el) => ({
      tag: el.tagName, testid: el.getAttribute('data-testid'), aria: el.getAttribute('aria-label'),
      kbd: el.getAttribute('aria-keyshortcuts'), state: el.getAttribute('data-state'),
      text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 70), rect: rect(el), cls: brief(el),
      hasPopup: el.getAttribute('aria-haspopup'),
    }));
  return { composerFound: !!comp, hits };
})()`;
const comp = await ev(COMPOSER);
console.log('\n== composer effort surface ==', JSON.stringify({ composerFound: comp.value.composerFound, n: (comp.value.hits || []).length }));
for (const h of comp.value.hits || []) console.log(JSON.stringify(h));

writeFileSync(join(rootDir, 'probe-model-menu2.json'), JSON.stringify({ scan: scan.value, composer: comp.value }, null, 2));
console.log('\njson ->', join(rootDir, 'probe-model-menu2.json'));
c.close();
process.exit(0);
