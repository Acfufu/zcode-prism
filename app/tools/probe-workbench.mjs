#!/usr/bin/env node
// probe-workbench.mjs — attach to a LIVE ZCode instance (read-only, never
// relaunches) and dump the conversation-surface structure the workbench
// payload needs:
//   1. native turn navigator (`v4-turn-navigator`): geometry, items, active state
//   2. message rows (`v4-row-*`): count vs navigator items (virtualization check),
//      user vs assistant disambiguation
//   3. scroll viewport candidates (scrollHeight >> clientHeight)
//   4. code blocks: pre structure (card/header/body shape), line counting hints
// Usage:
//   node tools/probe-workbench.mjs [--port N] [--session-dir <dir>] \
//        [--out probe-workbench.json] [--screenshot shot.png]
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
const shotPath = arg('--screenshot', null);

async function findPort() {
  if (portArg) return Number(portArg);
  const raw = readFileSync(join(sessionDir, 'DevToolsActivePort'), 'utf8');
  const port = Number(raw.split('\n')[0]?.trim());
  if (!port) throw new Error(`no port in ${sessionDir}/DevToolsActivePort`);
  return port;
}

// NOTE: this snippet must stay fully synchronous — the CDP client's evalJson
// does not await promises (no awaitPromise), a returned promise reads as {}.
const SNIPPET = `(() => {
  const out = {};
  const qa = (s) => [...document.querySelectorAll(s)];
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
  const brief = (el, n = 160) => String(el?.className || '').slice(0, n);

  // 1. native turn navigator
  const nav = document.querySelector('[data-testid="v4-turn-navigator"]');
  out.navigator = null;
  if (nav) {
    const items = qa('[data-testid^="v4-turn-navigator-item"]');
    out.navigator = {
      cls: brief(nav), rect: rect(nav), visible: !!(nav.offsetWidth || nav.offsetHeight),
      parentCls: brief(nav.parentElement),
      itemCount: items.length,
      itemSamples: items.slice(0, 3).map((i) => ({
        testid: (i.getAttribute('data-testid') || '').slice(0, 80),
        cls: brief(i, 200),
        aria: i.getAttribute('aria-label'),
        ariaCurrent: i.getAttribute('aria-current'),
        html: i.outerHTML.slice(0, 400),
      })),
      itemArias: items.slice(0, 12).map((i) => i.getAttribute('aria-label')),
      navHtmlHead: nav.outerHTML.slice(0, 600),
    };
  }

  // 2. message rows + virtualization check
  const conv = document.querySelector('[data-testid="conversation"]');
  const rows = qa('[data-testid^="v4-row-"]').filter((r) => conv && conv.contains(r));
  out.rows = {
    countInConv: rows.length,
    countGlobal: qa('[data-testid^="v4-row-"]').length,
    rowTestids: rows.map((r) => r.getAttribute('data-testid')).slice(0, 40),
    firstRowHtmlHead: rows[0] ? rows[0].outerHTML.slice(0, 700) : null,
    rowClasses: [...new Set(rows.map((r) => brief(r, 220)))].slice(0, 6),
  };
  // virtualization hint: navigator items should ≈ real turns; if rows.length
  // is far smaller, the timeline window is virtualized
  out.virtualizationHint = {
    navItems: out.navigator ? out.navigator.itemCount : null,
    rows: rows.length,
    timelineCls: brief(document.querySelector('[data-testid="v4-timeline"]'), 200),
    timelineChildCount: document.querySelector('[data-testid="v4-timeline"]')?.children?.length ?? null,
  };

  // 3. scroll viewport candidates inside the conversation column
  const scrollers = [];
  const root = document.querySelector('[data-testid="conversation-column"]') || conv;
  if (root) {
    for (const el of [root, ...qa('*', root)].slice(0, 4000)) {
      if (el.scrollHeight > el.clientHeight + 80 && el.clientHeight > 200) {
        scrollers.push({ testid: el.getAttribute('data-testid'), cls: brief(el, 140), sh: el.scrollHeight, ch: el.clientHeight, scrollTop: el.scrollTop });
      }
      if (scrollers.length >= 10) break;
    }
  }
  out.scrollers = scrollers;

  // 4. code blocks in conversation
  const pres = conv ? qa('pre', conv) : qa('pre');
  out.codeBlocks = {
    count: pres.length,
    samples: pres.slice(0, 4).map((pre) => {
      const card = pre.firstElementChild;
      const kids = card && card.children ? [...card.children] : [];
      return {
        cls: brief(pre, 120),
        cardCls: brief(card, 200),
        childCount: kids.length,
        childTags: kids.map((k) => k.tagName).join(','),
        childCls: kids.map((k) => brief(k, 120)),
        headerBtnTestids: kids[0] ? [...kids[0].querySelectorAll('[data-testid]')].map((b) => b.getAttribute('data-testid')).slice(0, 8) : [],
        lineElCount: pre.querySelectorAll('.line, [class*="code-line" i]').length,
        textLines: String(pre.textContent || '').split('\\n').length,
        height: Math.round(pre.getBoundingClientRect().height),
      };
    }),
  };

  // 5. user vs assistant marker census (keyword filter on testids)
  const kw = /(user|assistant|bubble|turn|message|query|answer|row)/i;
  out.testidCensus = {};
  for (const el of qa('[data-testid]')) {
    const t = el.getAttribute('data-testid');
    if (!kw.test(t)) continue;
    const key = t.replace(/msg_[a-z0-9_]+/gi, 'msg_*').replace(/\\d+/, 'N');
    out.testidCensus[key] = (out.testidCensus[key] || 0) + 1;
  }

  // 6. user message probe: which structure marks a user turn?
  out.userTurnProbes = {};
  for (const sel of ['[class*="user" i]', '[data-role]', '[data-message-role]', '[class*="query" i]']) {
    const hits = qa(sel).filter((el) => conv && conv.contains(el));
    out.userTurnProbes[sel] = { count: hits.length, sample: hits[0] ? { cls: brief(hits[0], 200), html: hits[0].outerHTML.slice(0, 300) } : null };
  }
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
for (const page of pages) {
  const c = new CdpClient(page.webSocketDebuggerUrl);
  await c.connect();
  const entry = { targetId: page.id, url: page.url };
  const res = await c.evalJson(SNIPPET);
  if (res.error) entry.error = res.error;
  else entry.probe = res.value;
  if (shotPath && entry.probe) {
    await c.screenshot(shotPath);
    entry.screenshot = shotPath;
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
