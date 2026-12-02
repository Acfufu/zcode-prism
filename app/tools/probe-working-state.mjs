#!/usr/bin/env node
// probe-working-state.mjs — strictly read-only CDP probe on live ZCode 4.x.
// Collects DOM evidence for:
//   1. "Agent working" signals (composer [data-testid="v4-stop"] vs
//      [data-testid="v4-composer-send"], [data-reasoning-streaming-text],
//      [data-testid^="v4-turn-navigator-item"][data-running="true"],
//      pane data-running-subagent-ids / data-running-subagent-work-ids).
//   2. Composer card geometry & input ([data-testid="v4-composer"],
//      .chat-composer-input-surface, form card, [data-testid="v4-composer-input"]).
//   3. Document <title> structure for unread badge (N).
//   4. Optional --watch <ms> passive sampling loop.
// Zero synthetic events; zero DOM mutations.
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const portArg = arg('--port', null);
const sessionDir = arg('--session-dir', join(homedir(), 'Library', 'Application Support', 'ZCode', 'session'));
const outPath = arg('--out', null);
const watchMs = Number(arg('--watch', '0')) || 0;

async function findPort() {
  if (portArg) return Number(portArg);
  const raw = readFileSync(join(sessionDir, 'DevToolsActivePort'), 'utf8');
  const port = Number(raw.split('\n')[0]?.trim());
  if (!port) throw new Error(`no port in ${sessionDir}/DevToolsActivePort`);
  return port;
}

const SNIPPET = `(() => {
  const qa = (s, r) => [...(r || document).querySelectorAll(s)];
  const attrsOf = (el) => {
    if (!el || !el.attributes) return null;
    const m = {};
    for (const a of el.attributes) {
      if (a.name === 'style' || a.name === 'class') continue;
      m[a.name] = String(a.value || '').slice(0, 140);
    }
    return m;
  };
  const rectOf = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  };

  const pane = document.querySelector('[data-testid="v4-session-pane-workspace-main"]') || document.querySelector('[data-session-id]');
  const composer = document.querySelector('[data-testid="v4-composer"]');
  const surface = composer ? (composer.querySelector('.chat-composer-input-surface') || composer.querySelector('form > div:last-child')) : null;
  const formCard = composer ? composer.querySelector('form > div:last-child') : null;
  const input = document.querySelector('[data-testid="v4-composer-input"]');
  const stopBtn = document.querySelector('[data-testid="v4-stop"]');
  const sendBtn = document.querySelector('[data-testid="v4-composer-send"]');
  const reasonTickers = qa('[data-reasoning-streaming-text]');
  const runningTurnNav = qa('[data-testid^="v4-turn-navigator-item"][data-running="true"]');
  const runningSubIds = pane ? String(pane.getAttribute('data-running-subagent-ids') || '').trim() : '';
  const runningSubWorkIds = pane ? String(pane.getAttribute('data-running-subagent-work-ids') || '').trim() : '';

  const workingSignals = {
    v4Stop: Boolean(stopBtn && stopBtn.isConnected),
    v4Send: Boolean(sendBtn && sendBtn.isConnected),
    reasoningTickerCount: reasonTickers.length,
    runningTurnNavCount: runningTurnNav.length,
    runningSubagentIds: runningSubIds ? runningSubIds.split(',').filter(Boolean) : [],
    runningSubagentWorkIds: runningSubWorkIds ? runningSubWorkIds.split(',').filter(Boolean) : [],
    sessionId: pane ? pane.getAttribute('data-session-id') : null,
    sessionLifecycle: pane ? pane.getAttribute('data-session-lifecycle') : null,
    derivedWorking: Boolean(
      (stopBtn && stopBtn.isConnected) ||
      reasonTickers.length > 0 ||
      runningTurnNav.length > 0
    ),
  };

  const composerControls = composer ? qa('button, [role="button"], [data-testid]', composer)
    .filter((el) => el.tagName === 'BUTTON' || el.getAttribute('role') === 'button' || el.getAttribute('data-testid'))
    .map((el) => ({
      tag: el.tagName,
      testid: el.getAttribute('data-testid'),
      type: el.getAttribute('type'),
      aria: el.getAttribute('aria-label'),
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      rect: rectOf(el),
    })) : [];

  const rootStyle = getComputedStyle(document.documentElement);
  return {
    ts: Date.now(),
    title: document.title,
    titleEls: qa('head > title').length,
    visibility: { hidden: document.hidden, hasFocus: document.hasFocus() },
    workingSignals,
    composer: composer ? {
      rect: rectOf(composer),
      surface: surface ? { cls: String(surface.className || '').slice(0, 140), rect: rectOf(surface), borderRadius: getComputedStyle(surface).borderRadius } : null,
      formCard: formCard ? { cls: String(formCard.className || '').slice(0, 140), rect: rectOf(formCard), borderRadius: getComputedStyle(formCard).borderRadius } : null,
      input: input ? { attrs: attrsOf(input), contentEditable: input.isContentEditable, textLen: String(input.isContentEditable ? (input.textContent || '') : (input.value || '')).length, rect: rectOf(input) } : null,
      controls: composerControls,
    } : null,
    tokens: {
      brand: rootStyle.getPropertyValue('--color-brand').trim(),
      warning: rootStyle.getPropertyValue('--color-warning').trim(),
      destructive: rootStyle.getPropertyValue('--color-destructive').trim(),
      danger: rootStyle.getPropertyValue('--color-danger').trim(),
    },
  };
})()`;

const port = await findPort();
const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) {
  console.error('no main renderer page targets found on port', port);
  process.exit(1);
}

const sampleOnce = async () => {
  const results = [];
  for (const page of pages) {
    const c = new CdpClient(page.webSocketDebuggerUrl);
    await c.connect();
    const entry = { targetId: page.id, url: page.url };
    const res = await c.evalJson(SNIPPET);
    if (res.error) entry.error = res.error;
    else entry.probe = res.value;
    c.close();
    results.push(entry);
  }
  return results;
};

let output;
if (watchMs > 0) {
  const frames = [];
  const deadline = Date.now() + watchMs;
  while (Date.now() < deadline) {
    frames.push(await sampleOnce());
    await new Promise((r) => setTimeout(r, 400));
  }
  output = frames;
} else {
  output = await sampleOnce();
}

const json = JSON.stringify(output, null, 2);
if (outPath) {
  writeFileSync(outPath, json);
  console.log(`wrote ${outPath}`);
} else {
  console.log(json);
}
