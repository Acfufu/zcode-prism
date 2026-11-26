#!/usr/bin/env node
// probe-thought-levels.mjs — fourth pass: the range INPUT's real contract
// (value/min/max/step properties, not aria-*) + the localized label per level
// (set value → read composer-thought-value → RESTORE original). No synthetic
// keyboard events anywhere (Escape self-interrupts the driving tool call).
// Persists JSON before restoring/closing; closes the panel via outside
// pointerdown only.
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

// 0. close any panel left open by probe3 (outside pointerdown, no keyboard)
const OUTSIDE = `(() => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true })); return 1; })()`;
await ev(OUTSIDE);
await sleep(350);
console.log('pre-close panel:', (await ev(`!!document.querySelector('[data-testid="composer-model-panel"]')`)).value);

// 1. open panel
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

// 2. input contract (properties!) — read-only
const CONTRACT = `(() => {
  const inp = document.querySelector('input[data-testid="composer-thought-slider"]');
  if (!inp) return { found: false };
  return {
    found: true, type: inp.type, value: inp.value, min: inp.min, max: inp.max, step: inp.step,
    disabled: inp.disabled, ariaLabel: inp.getAttribute('aria-label'),
    valuetext: inp.getAttribute('aria-valuetext') || inp.getAttribute('aria-valuetext'),
    valueTextProp: inp.value instanceof Object ? null : undefined,
    valueLabelNow: document.querySelector('[data-testid="composer-thought-value"]')?.textContent || null,
  };
})()`;
const ct = await ev(CONTRACT);
console.log('contract:', JSON.stringify(ct.value));
const min = Number(ct.value?.min ?? 0), max = Number(ct.value?.max ?? 2);
const original = ct.value?.value;
console.log('levels:', min, '..', max, 'original:', original);

// 3. sweep levels: set → input/change events → read localized label
const SET = (v) => `(() => {
  const inp = document.querySelector('input[data-testid="composer-thought-slider"]');
  if (!inp) return 'no-input';
  inp.value = String(${v});
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  return 'set:${v}';
})()`;
const READ = `(() => ({
  label: document.querySelector('[data-testid="composer-thought-value"]')?.textContent || null,
  trigger: document.querySelector('[data-testid="chat-model-select-trigger"]')?.getAttribute('aria-label') || null,
  vt: document.querySelector('input[data-testid="composer-thought-slider"]')?.getAttribute('aria-valuetext') || null,
}))()`;
const levels = [];
for (let v = min; v <= max; v++) {
  await ev(SET(v));
  await sleep(200);
  const r = await ev(READ);
  levels.push({ value: v, label: r.value?.label, valuetext: r.value?.vt, triggerAria: r.value?.trigger });
  console.log('level', v, JSON.stringify(r.value));
}

// 4. restore original + verify
const restored = await ev(SET(original));
await sleep(250);
const verify = await ev(READ);
console.log('restore:', restored.value, JSON.stringify(verify.value));
await c.screenshot(join(rootDir, 'logs', 'slider-after-restore.png'));
writeFileSync(join(rootDir, 'probe-thought-levels.json'), JSON.stringify({ contract: ct.value, levels, restored: verify.value }, null, 1));

// 5. close panel (outside pointerdown) + verify
await ev(OUTSIDE);
await sleep(350);
const after = await ev(`({ panel: !!document.querySelector('[data-testid="composer-model-panel"]'), trigger: document.querySelector('[data-testid="chat-model-select-trigger"]')?.getAttribute('aria-label') })`);
console.log('afterClose:', JSON.stringify(after.value));
writeFileSync(join(rootDir, 'probe-thought-levels.json'), JSON.stringify({ contract: ct.value, levels, restored: verify.value, afterClose: after.value }, null, 1));
c.close();
process.exit(0);
