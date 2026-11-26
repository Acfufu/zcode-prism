#!/usr/bin/env node
// probe-thought-setter.mjs — fifth pass: drive the React CONTROLLED range
// input via the native prototype value setter (plain .value= is ignored by
// React) and sweep the 3 levels' localized labels; RESTORE original after.
// No synthetic keyboard events. Persist-first.
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

const rootDir = '/tmp/zprism-probe-menu';
const raw = readFileSync(join(homedir(), 'Library', 'Application Support', 'ZCode', 'session', 'DevToolsActivePort'), 'utf8');
const port = Number(raw.split('\n')[0]?.trim());
const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) { console.error('no renderer target'); process.exit(1); }
const c = new CdpClient(pages[0].webSocketDebuggerUrl);
await c.connect();
const ev = (expr) => c.evalJson(expr);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const OUTSIDE = `(() => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true })); return 1; })()`;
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
await ev(OUTSIDE); await sleep(300);
console.log('open:', (await ev(OPEN)).value);
await sleep(600);

const contract = await ev(`(() => { const i = document.querySelector('input[data-testid="composer-thought-slider"]'); return i ? { v: i.value, min: i.min, max: i.max } : null; })()`);
console.log('contract:', JSON.stringify(contract.value));
const original = contract.value?.v ?? '2';

// React controlled input: must use the NATIVE prototype setter, then bubble
// an input event — React's internal tracker only sees values set this way.
const SET = (v) => `(() => {
  const inp = document.querySelector('input[data-testid="composer-thought-slider"]');
  if (!inp) return 'no-input';
  var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(inp, String(${v}));
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  return 'set:${v}';
})()`;
const READ = `(() => ({
  label: document.querySelector('[data-testid="composer-thought-value"]')?.textContent || null,
  trigger: document.querySelector('[data-testid="chat-model-select-trigger"]')?.getAttribute('aria-label') || null,
  vt: document.querySelector('input[data-testid="composer-thought-slider"]')?.getAttribute('aria-valuetext') || null,
  fillW: Math.round(document.querySelector('.composer-thought-slider-fill')?.getBoundingClientRect().width || 0),
}))()`;

const levels = [];
for (const v of [0, 1, 2]) {
  const r = await ev(SET(v));
  await sleep(220);
  const rd = await ev(READ);
  levels.push({ value: v, ...rd.value });
  console.log('level', v, r.value, JSON.stringify(rd.value));
}
await c.screenshot(join(rootDir, 'logs', 'slider-sweep.png'));

// restore + verify
await ev(SET(original));
await sleep(250);
const verify = await ev(READ);
console.log('restored to', original, JSON.stringify(verify.value));
writeFileSync(join(rootDir, 'probe-thought-setter.json'), JSON.stringify({ original, levels, restored: verify.value }, null, 1));

await ev(OUTSIDE);
await sleep(300);
const after = await ev(`({ panel: !!document.querySelector('[data-testid="composer-model-panel"]'), trigger: document.querySelector('[data-testid="chat-model-select-trigger"]')?.getAttribute('aria-label') })`);
console.log('afterClose:', JSON.stringify(after.value));
writeFileSync(join(rootDir, 'probe-thought-setter.json'), JSON.stringify({ original, levels, restored: verify.value, afterClose: after.value }, null, 1));
c.close();
process.exit(0);
