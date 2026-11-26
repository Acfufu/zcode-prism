#!/usr/bin/env node
// probe-workspace.mjs — attach to a LIVE ZCode instance (read-only, zero
// synthetic events) and hunt for a stable "workspace root" channel the omni
// payload could resolve relative chat-path links against. Candidate channels,
// all synchronous snapshots:
//   1. window globals whose names smell like zcode/workspace/project state,
//      stringified (bounded) and grepped for absolute POSIX paths
//   2. localStorage / sessionStorage: keys + values containing `/Users/…`
//   3. DOM census: testids/attrs/classes matching workspace|project|repo,
//      plus any attribute value on those elements that looks like a path
//   4. document.title / location.href (app shell hints)
// A hit only counts if the observed path matches a REAL directory on disk
// (checked daemon-side after the snapshot — the page cannot be trusted).
// Usage:
//   node tools/probe-workspace.mjs [--port N] [--out probe-workspace.json]
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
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

// NOTE: fully synchronous — evalJson does not await promises.
const SNIPPET = `(() => {
  const PATH_RE = /(\\/(?:Users|home|Volumes)\\/[\\w.@+\\- .]+(?:\\/[\\w.@+\\- .]+)*\\/[\\w.@+\\-]+)/g;
  const capHits = (s, n) => {
    const out = [];
    if (typeof s !== 'string' || !s) return out;
    let m;
    const re = new RegExp(PATH_RE.source, 'g');
    while ((m = re.exec(s)) && out.length < n) out.push(m[1]);
    return out;
  };
  const out = { windowGlobals: [], localStorage: [], sessionStorage: [], dom: [], shell: {} };

  // 1. window globals (name-smell first, then everything short enough)
  const seen = new Set();
  const smell = /(zcode|zai|workspace|project|repo|cwd|root|folder|chat|session)/i;
  let names = Object.getOwnPropertyNames(window).filter((k) => smell.test(k));
  for (const k of Object.getOwnPropertyNames(window)) {
    if (names.length >= 40) break;
    if (!smell.test(k) && !names.includes(k)) names.push(k);
  }
  for (const k of names) {
    if (seen.has(k)) continue;
    seen.add(k);
    let v;
    try { v = window[k]; } catch (e) { continue; }
    if (!v || typeof v === 'function') continue;
    let s = '';
    try { s = typeof v === 'string' ? v : JSON.stringify(v); } catch (e) { continue; }
    if (!s || s.length > 200000) continue;
    const hits = capHits(s, 6);
    if (hits.length) out.windowGlobals.push({ key: k, type: typeof v, len: s.length, hits, head: s.slice(0, 300) });
  }

  // 2. web storage
  const scanStore = (store, bucket) => {
    let n = 0;
    for (let i = 0; i < store.length && n < 200; i++) {
      const k = store.key(i);
      if (!k) continue;
      n++;
      let v = '';
      try { v = String(store.getItem(k) || ''); } catch (e) { continue; }
      const hits = capHits(v, 4).concat(capHits(k, 2));
      if (hits.length) bucket.push({ key: k.slice(0, 120), len: v.length, hits, head: v.slice(0, 240) });
    }
  };
  try { scanStore(window.localStorage, out.localStorage); } catch (e) { out.lsErr = String(e); }
  try { scanStore(window.sessionStorage, out.sessionStorage); } catch (e) { out.ssErr = String(e); }

  // 3. DOM census — elements whose testid/class/aria smells like workspace
  const smellEl = /(workspace|project|repo|folder|cwd)/i;
  const census = {};
  const els = document.querySelectorAll('*');
  for (let i = 0; i < els.length && i < 20000; i++) {
    const el = els[i];
    const tid = el.getAttribute && el.getAttribute('data-testid');
    const key = tid ? tid.replace(/\\d+/g, 'N')
      : (typeof el.className === 'string' && smellEl.test(el.className) ? 'cls:' + el.className.split(/\\s+/).filter((c) => smellEl.test(c)).slice(0, 2).join('.') : null);
    if (!key) continue;
    if (smellEl.test(key)) census[key] = (census[key] || 0) + 1;
    if (tid && tid.length < 80) {
      for (const attr of ['title', 'aria-label', 'data-path', 'data-workspace', 'data-root', 'data-project']) {
        const v = el.getAttribute(attr);
        if (v) {
          const hits = capHits(v, 3);
          if (hits.length) out.dom.push({ testid: tid, attr, hits, cls: String(el.className || '').slice(0, 100) });
        }
      }
    }
  }
  out.census = census;
  out.dom = out.dom.slice(0, 20);

  // 4. shell hints
  out.shell = { title: document.title, href: String(location.href || '').slice(0, 200) };
  return out;
})()`;

/* daemon-side truthing: a claimed path only matters if it exists on disk and
 * is a directory — page strings are untrusted input */
function truthHits(entries) {
  const verified = [];
  const seen = new Set();
  const consider = (channel, key, p) => {
    if (!p || p.length > 400 || seen.has(p)) return;
    try {
      const st = statSync(p);
      if (!st.isDirectory()) return;
      if (!existsSync(p)) return;
      seen.add(p);
      verified.push({ channel, key, path: p });
    } catch { /* not on disk — page-side noise */ }
  };
  for (const g of entries.windowGlobals || []) for (const h of g.hits || []) consider(`window:${g.key}`, g.key, h);
  for (const bS of [['localStorage', entries.localStorage], ['sessionStorage', entries.sessionStorage]]) {
    for (const e of bS[1] || []) for (const h of e.hits || []) consider(bS[0], e.key, h);
  }
  for (const d of entries.dom || []) for (const h of d.hits || []) consider(`dom:${d.testid}.${d.attr}`, d.testid, h);
  return verified;
}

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
  const entry = { targetId: page.id, url: page.url.slice(0, 120) };
  const res = await c.evalJson(SNIPPET);
  if (res.error) entry.error = res.error;
  else {
    entry.probe = res.value;
    entry.verifiedDirs = truthHits(res.value);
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
