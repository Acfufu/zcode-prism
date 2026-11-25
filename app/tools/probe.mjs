#!/usr/bin/env node
// probe.mjs — attach to a LIVE ZCode instance (never relaunches) and dump
// calibration data for the prism payload:
//   1. root element classes / current color scheme (dark vs light scope names)
//   2. every --color-* custom property declared on the html/:root rules,
//      plus its computed value right now → theme preset calibration tables
//   3. a census of interesting UI selectors (composer, sidebar, model menu,
//      quota UI, data-testids) → future vial/interaction features
// Usage:
//   node tools/probe.mjs [--port 41234] [--session-dir <dir>] \
//        [--out probe.json] [--screenshot shot.png] [--emulate-light]
// Default session dir is the production one; pass the isolated test dir to
// probe a test instance. --emulate-light briefly forces the renderer's
// prefers-color-scheme to light via CDP Emulation (the app follows it),
// captures, then ALWAYS restores the original scheme in a finally block
// (Emulation.clearEmulatedMedia doesn't exist in this Chromium — restore is
// done by re-setting the original value).
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

const APP_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const portArg = arg('--port', null);
const sessionDir = arg('--session-dir', join(homedir(), 'Library', 'Application Support', 'ZCode', 'session'));
const outPath = arg('--out', null);
const shotPath = arg('--screenshot', null);

async function findPort() {
  if (portArg) return Number(portArg);
  const raw = readFileSync(join(sessionDir, 'DevToolsActivePort'), 'utf8');
  const port = Number(raw.split('\n')[0]?.trim());
  if (!port) throw new Error(`no port in ${sessionDir}/DevToolsActivePort`);
  return port;
}

const PROBE_SNIPPET = `(() => {
  const root = document.documentElement;
  const out = { root: {}, vars: {}, computed: {}, selectors: {}, testids: [] };

  out.root.classes = root.className;
  out.root.scheme = getComputedStyle(root).colorScheme;
  out.root.dataAttrs = {};
  for (const a of root.attributes) if (a.name.startsWith('data-')) out.root.dataAttrs[a.name] = a.value;

  // collect --color-* declarations from stylesheet rules scoped to html/:root
  const names = new Set();
  const decls = {};
  for (const sheet of document.styleSheets) {
    let rules; try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of rules || []) {
      if (!rule.selectorText || !rule.style) continue;
      if (!/(^|[\\s,])(html|:root|\\.dark\\b|html\\.dark)/.test(rule.selectorText)) continue;
      for (let i = 0; i < rule.style.length; i++) {
        const p = rule.style.item(i);
        if (!p.startsWith('--color-')) continue;
        names.add(p);
        if (!decls[p]) decls[p] = [];
        decls[p].push({ sel: rule.selectorText, val: rule.style.getPropertyValue(p) });
      }
    }
  }
  out.varCount = names.size;
  const cs = getComputedStyle(root);
  for (const n of names) {
    out.vars[n] = decls[n];
    out.computed[n] = cs.getPropertyValue(n).trim();
  }

  // selector census (existence + small sample)
  const CANDIDATES = {
    composer: ['textarea[placeholder]', '[contenteditable="true"]', '[class*="composer" i]', '[class*="prompt" i]'],
    sidebar: ['aside', '[class*="sidebar" i]', '[class*="rail" i]'],
    modelMenu: ['[class*="model" i]', '[class*="provider" i]'],
    quotaUi: ['[class*="usage" i]', '[class*="quota" i]', '[class*="limit" i]', '[class*="context" i]'],
    tabs: ['[role="tablist"]', '[role="tab"]'],
    buttons: ['button[aria-label]']
  };
  for (const [group, sels] of Object.entries(CANDIDATES)) {
    out.selectors[group] = {};
    for (const s of sels) {
      const hits = document.querySelectorAll(s);
      out.selectors[group][s] = {
        count: hits.length,
        sample: hits.length ? hits[0].outerHTML.slice(0, 300) : null
      };
    }
  }
  const tids = [...document.querySelectorAll('[data-testid]')].map(e => e.getAttribute('data-testid'));
  out.testids = [...new Set(tids)].slice(0, 80);
  return out;
})()`;

const port = await findPort();
const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) {
  console.error('no main renderer page targets found on port', port);
  process.exit(1);
}

const results = [];
const emulateLight = process.argv.includes('--emulate-light');
for (const page of pages) {
  const c = new CdpClient(page.webSocketDebuggerUrl);
  await c.connect();
  const entry = { targetId: page.id, url: page.url };
  let restoreScheme = null;
  if (emulateLight) {
    const orig = await c.evalJson('matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"');
    restoreScheme = orig.value === 'light' ? 'light' : 'dark';
    await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await new Promise((r) => setTimeout(r, 800)); // let the app flip its root classes
    entry.emulatedLight = true;
  }
  try {
    const res = await c.evalJson(PROBE_SNIPPET);
    if (res.error) entry.error = res.error;
    else entry.probe = res.value;
    if (shotPath) {
      const safe = pages.length > 1 ? `${shotPath.replace(/\.png$/, '')}-${page.id.slice(0, 6)}.png` : shotPath;
      await c.screenshot(safe); // while still in the emulated scheme
      entry.screenshot = safe;
    }
  } finally {
    if (restoreScheme) {
      await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: restoreScheme }] });
    }
  }
  c.close();
  results.push(entry);
}

const json = JSON.stringify(results, null, 2);
if (outPath) {
  writeFileSync(outPath, json);
  console.log(`wrote ${outPath}`);
} else {
  console.log(json);
}
