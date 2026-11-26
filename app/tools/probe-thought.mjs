#!/usr/bin/env node
// probe-thought.mjs — attach to a LIVE ZCode instance (read-only, ZERO synthetic
// events — see HANDOFF fact 15) and dump everything knowable about the host's
// thinking/reasoning surface, passively:
//   1. testid census filtered by think/reason keywords
//   2. aria-label census (思考 / thought / thinking / reasoning)
//   3. elements whose own text leads with 思考/Thought (collapsed headers)
//   4. details/summary census
//   5. for every thinking-candidate container: class tree, children, collapse
//      state, text sample, and whether content survives while collapsed
// Usage:
//   node tools/probe-thought.mjs [--port N] [--session-dir <dir>] [--out path]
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

async function findPort() {
  if (portArg) return Number(portArg);
  const raw = readFileSync(join(sessionDir, 'DevToolsActivePort'), 'utf8');
  const port = Number(raw.split('\n')[0]?.trim());
  if (!port) throw new Error(`no port in ${sessionDir}/DevToolsActivePort`);
  return port;
}

// Fully synchronous, strictly passive: no clicks, no dispatch, no style writes.
const SNIPPET = `(() => {
  const out = {};
  const qa = (s) => [...document.querySelectorAll(s)];
  const brief = (el, n = 160) => String(el?.className || '').slice(0, n);
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  const ownText = (el) => {
    let t = '';
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.textContent;
    return t.trim();
  };
  const sample = (el, n = 300) => String(el?.textContent || '').replace(/\\s+/g, ' ').slice(0, n);

  // 1. testid census: think/reason keywords
  out.testidCensus = {};
  for (const el of qa('[data-testid]')) {
    const t = el.getAttribute('data-testid');
    if (/think|reason|thought|thoughts|reflect/i.test(t)) {
      out.testidCensus[t] = (out.testidCensus[t] || 0) + 1;
    }
  }

  // 2. aria census
  out.ariaCensus = {};
  for (const el of qa('[aria-label], [aria-expanded]')) {
    const a = el.getAttribute('aria-label') || '';
    const ex = el.getAttribute('aria-expanded');
    if (/think|reason|thought|思考|推理/i.test(a + ' ' + brief(el, 80))) {
      const key = a ? a.slice(0, 60) : '(no-label)' + (ex !== null ? ' expanded=' + ex : '');
      out.ariaCensus[key] = (out.ariaCensus[key] || 0) + 1;
    }
  }

  // 3. collapsed-style headers: short elements whose own text is thinking-ish
  const headerKw = /^(思考|思考中|Thought|Thinking|Reasoning|已思考|深度思考)/i;
  const headers = [];
  for (const el of qa('div,span,button,p,h1,h2,h3,h4,summary')) {
    const t = ownText(el);
    if (t && t.length <= 40 && headerKw.test(t)) {
      const r = rectOf(el);
      if (r.w > 0 && r.h > 0) {
        headers.push({
          tag: el.tagName, cls: brief(el, 200), testid: el.getAttribute('data-testid'),
          text: t, rect: r,
          ariaExpanded: el.getAttribute('aria-expanded'),
          parentCls: brief(el.parentElement, 160),
          parentTestid: el.parentElement?.getAttribute('data-testid') || null,
          parentAria: el.parentElement?.getAttribute('aria-label') || null,
          parentAriaExpanded: el.parentElement?.getAttribute('aria-expanded'),
          html: el.outerHTML.slice(0, 500),
        });
      }
    }
    if (headers.length >= 12) break;
  }
  out.headers = headers;

  // 4. details/summary census
  out.details = qa('details').slice(0, 6).map((d) => ({
    cls: brief(d, 160), open: d.open,
    summaryText: sample(d.querySelector('summary'), 120),
    text: sample(d, 200),
  }));

  // 5. thinking-candidate containers: nearest block ancestor of each header,
  //    dump structure + whether prose text is present while collapsed
  const seen = new Set();
  out.containers = [];
  for (const h of headers) {
    let el = qa('div,span,button,p,h1,h2,h3,h4').find((x) => x.outerHTML === h.html);
    if (!el) continue;
    // walk up to a container that looks like the whole thinking section
    let cur = el;
    for (let i = 0; i < 6 && cur.parentElement; i++) {
      const p = cur.parentElement;
      const pt = sample(p, 400);
      if (pt.length > (sample(cur, 400) || '').length + 20 && !/^(思考|Thought)/.test(ownText(p))) {
        const key = brief(p, 80) + '|' + (p.getAttribute('data-testid') || '');
        if (seen.has(key)) break;
        seen.add(key);
        const kids = [...p.children].map((c) => ({
          tag: c.tagName, cls: brief(c, 140), testid: c.getAttribute('data-testid'),
          aria: c.getAttribute('aria-label') || null, ariaExpanded: c.getAttribute('aria-expanded'),
          textLen: String(c.textContent || '').length,
          text: sample(c, 160), rect: rectOf(c),
        }));
        out.containers.push({
          depth: i + 1, cls: brief(p, 200), testid: p.getAttribute('data-testid'),
          aria: p.getAttribute('aria-label') || null, ariaExpanded: p.getAttribute('aria-expanded'),
          textLen: String(p.textContent || '').length, text: pt.slice(0, 240),
          childCount: kids.length, kids,
          htmlHead: p.outerHTML.slice(0, 1200),
        });
        break;
      }
      cur = p;
    }
    if (out.containers.length >= 4) break;
  }

  // 6. shadow-DOM sweep: thinking content may hide in open shadow roots
  //    (fact 8: fenced code lives in per-row diffs-container shadow)
  out.shadowHits = [];
  const walk = (root, depth) => {
    if (depth > 8) return;
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) {
        const t = sample(el.shadowRoot, 200);
        if (/思考|Thought|Reasoning/i.test(t) || /think|reason/i.test(brief(el, 120))) {
          out.shadowHits.push({ hostCls: brief(el, 140), hostTestid: el.getAttribute('data-testid'), shadowText: t });
        }
        walk(el.shadowRoot, depth + 1);
      }
      if (out.shadowHits.length >= 6) return;
    }
  };
  walk(document, 0);

  // 7. how many assistant rows exist at all (context for "0 headers" reads)
  const conv = document.querySelector('[data-testid="conversation"]');
  out.context = {
    rowsInConv: conv ? qa('[data-testid^="v4-row-"]').filter((r) => conv.contains(r)).length : null,
    presInConv: conv ? qa('pre', conv).length : null,
    title: String(document.title || '').slice(0, 120),
  };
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
