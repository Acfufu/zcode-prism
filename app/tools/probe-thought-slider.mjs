#!/usr/bin/env node
// probe-thought-slider.mjs — third pass: enumerate the NATIVE thought/effort
// slider contract inside composer-model-panel (levels, aria, DOM shape).
// No synthetic keyboard events at all (synthetic Escape self-interrupts the
// driving tool call — v0.4.3-session lesson); close = click the trigger again.
// Persist-first: JSON lands before any close event.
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

const mouse = (el, type) => {
  const r = el.getBoundingClientRect();
  const opts = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
  if (type.startsWith('pointer')) el.dispatchEvent(new PointerEvent(type, opts));
  else el.dispatchEvent(new MouseEvent(type, opts));
};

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
await sleep(700);
await c.screenshot(join(rootDir, 'logs', 'slider-open.png'));

const SLIDER = `(() => {
  const qa = (s) => [...document.querySelectorAll(s)];
  const panel = document.querySelector('[data-testid="composer-model-panel"]');
  if (!panel) return { panelOpen: false };
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  const dump = (el) => ({
    tag: el.tagName, testid: el.getAttribute('data-testid'), role: el.getAttribute('role'),
    aria: el.getAttribute('aria-label'),
    now: el.getAttribute('aria-valuenow'), min: el.getAttribute('aria-valuemin'),
    max: el.getAttribute('aria-valuemax'), valuetext: el.getAttribute('aria-valuetext'),
    tabindex: el.getAttribute('tabindex'), state: el.getAttribute('data-state'),
    text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
    rect: rect(el), cls: String(el.className || '').slice(0, 140),
    childCount: el.children.length,
  });
  const out = { panelOpen: true };
  out.thoughtBits = qa('[data-testid^="composer-thought"], [data-testid="composer-effort-shortcut"]').map(dump);
  // full subtree of the slider region, 3 levels deep, with roles/arias
  const root = document.querySelector('[data-testid="composer-thought-slider"]')?.parentElement || panel;
  const walk = (el, depth) => {
    if (!el || depth > 3) return null;
    const kids = [...el.children].map((k) => walk(k, depth + 1));
    const d = dump(el);
    return { ...d, kids: kids.length ? kids : undefined };
  };
  out.tree = walk(root, 0);
  // any slider-role elements anywhere in the panel
  out.sliderRoles = qa('[role="slider"], input[type="range"]').map(dump);
  return out;
})()`;
const s = await ev(SLIDER);
console.log('panelOpen:', s.value?.panelOpen, 'thoughtBits:', (s.value?.thoughtBits || []).length, 'sliderRoles:', (s.value?.sliderRoles || []).length);
writeFileSync(join(rootDir, 'probe-thought-slider.json'), JSON.stringify(s.value, null, 1));

// close: click the trigger again (toggle) — NO keyboard events
const CLOSE = `(() => {
  const t = document.querySelector('[data-testid="chat-model-select-trigger"]');
  if (!t) return 'no-trigger';
  const r = t.getBoundingClientRect();
  const opts = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
  t.dispatchEvent(new PointerEvent('pointerdown', opts));
  t.dispatchEvent(new PointerEvent('pointerup', opts));
  t.dispatchEvent(new MouseEvent('click', opts));
  return 'toggle-clicked';
})()`;
console.log('close:', (await ev(CLOSE)).value);
await sleep(400);
const after = await ev(`(() => ({ panel: !!document.querySelector('[data-testid="composer-model-panel"]'), trigger: document.querySelector('[data-testid="chat-model-select-trigger"]')?.getAttribute('aria-label') }))()`);
writeFileSync(join(rootDir, 'probe-thought-slider.json'), JSON.stringify({ open: s.value, afterClose: after.value }, null, 1));
console.log('afterClose:', JSON.stringify(after.value));
c.close();
process.exit(0);
