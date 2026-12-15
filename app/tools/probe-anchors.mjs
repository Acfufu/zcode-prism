#!/usr/bin/env node
/* probe-anchors.mjs — read-only audit of `file.mjs:LINE` citations in docs.
 *
 * WHY: docs cite runtime sources by line number, and every daemon/omni/data edit
 * shifts those numbers. This probe derives the shift from `git diff -U0 HEAD`
 * instead of trusting arithmetic, then separates the two failure modes:
 *   SHIFT   the anchor was right before this batch and is now off by a provable
 *           insertion — the target line is byte-identical, so retargeting is safe.
 *   STALE   the anchor was already wrong at HEAD (drift from earlier commits);
 *           only a human reading the claim can re-point it.
 * Zero writes unless --fix, which rewrites SHIFT anchors only (`--claims` never
 * writes: an auto-fix there can move an anchor onto a line that merely happens to
 * mention a token from a *different* clause of the same doc line).
 *
 * Usage:
 *   node app/tools/probe-anchors.mjs            # report
 *   node app/tools/probe-anchors.mjs --strict   # exit 1 if any STALE anchor exists
 *   node app/tools/probe-anchors.mjs --fix      # retarget SHIFT anchors in place
 *   node app/tools/probe-anchors.mjs --claims   # batch-independent claim audit
 *   node app/tools/probe-anchors.mjs --claims --json   # same verdicts as one JSON doc
 *
 * `ZPRISM_ANCHOR_ROOT=<repo>` redirects the whole audit at another checkout;
 * only anchor-claims-test.mjs uses it, against a synthetic fixture repo.
 *
 * The SHIFT/STALE split above is *relative to a batch*: with a clean tree there is
 * no diff, so it reports zero and means nothing. `--claims` is the batch-independent
 * audit — it grades every anchor against the working tree with no diff at all, by
 * looking for the doc line's own identifier claims at the cited source line:
 * A doc may pin its era (`本仓基线 <sha>` / `核对基线 v0.23.2` in its first lines):
 * anchors then grade against that blob as well and keep the best verdict, so a
 * dated snapshot is not charged for drift that happened after it was written.
 *   VERIFIED / NEAR     a claim token sits on the anchored line / within +-4 lines
 *   BLOCK               the anchor falls inside the braces of a named block, in
 *                       either direction (a doc points at a function's first line
 *                       while naming a symbol from its body)
 *   DRIFT               gated: a *strong* token adjacent to this anchor only is
 *                       absent nearby yet defined elsewhere (candidate reported)
 *   DRIFT_WEAK          same shape but the verdict rests on a soft word or on a
 *                       token elsewhere in the line — reading the claim stays yours
 *   NOCLAIM             the doc line cites a bare number, so nothing is checkable
 *   OUT_OF_RANGE        anchored line past end of file
 *   OFFSITE             cited path resolves to nothing tracked in this repo
 *   BASE_GONE           the doc pins a baseline of THIS repo that no longer
 *                       resolves, so its anchors are ungradeable here (never gate
 *                       on them)
 *   BASE_UPSTREAM       ...unlike a pin naming a version this repo never released:
 *                       that is the studied project's own tag, so the doc's anchors
 *                       stay live pointers and are graded against the tree
 *   MISMATCH            the `file:N` prose and its `#LN` link target disagree
 * Never reports a claim it could not check as verified.
 */
import { readFileSync, writeFileSync, statSync, writeSync } from 'node:fs';
import { execSync, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.ZPRISM_ANCHOR_ROOT
  ? path.resolve(process.env.ZPRISM_ANCHOR_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = process.argv.includes('--fix');
const STRICT = process.argv.includes('--strict');
const CLAIMS = process.argv.includes('--claims') || process.argv.includes('--json');
const JSONOUT = process.argv.includes('--json');
const cd = (cmd, quiet) => execSync(cmd, {
  cwd: ROOT, encoding: 'utf8', maxBuffer: 16e6, stdio: quiet ? ['ignore', 'pipe', 'ignore'] : 'pipe',
});
/* argv form, on purpose: `git rev-parse <ref>^{commit}` handed to a shell string is
 * mangled by cmd.exe, where `^` is the escape character — git then receives
 * `<ref>{commit}`, the peel fails, and every doc that pinned a *reachable* baseline
 * grades as BASE_GONE on Windows while macOS/Linux grade it correctly. */
const gitArgv = (args, quiet) => execFileSync('git', args, {
  cwd: ROOT, encoding: 'utf8', maxBuffer: 16e6, stdio: quiet ? ['ignore', 'pipe', 'ignore'] : 'pipe',
});

/* ---- 1. derive old -> new offsets from this batch's own hunks ----------- */
const shifts = {}; // 'app/x.mjs' -> [[oldThreshold, cumulativeOffset], ...]
const diff = cd('git diff -U0 HEAD -- app');
let cur = null;
for (const line of diff.split('\n')) {
  const f = /^diff --git a\/(\S+) b\/\1$/.exec(line);
  if (f) { cur = f[1]; if (!shifts[cur]) shifts[cur] = []; continue; }
  if (!cur) continue;
  const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
  if (!h) continue;
  const oldStart = Number(h[1]), oldLen = h[2] === undefined ? 1 : Number(h[2]);
  const newLen = h[4] === undefined ? 1 : Number(h[4]);
  const delta = newLen - oldLen;
  if (!delta) continue;
  const at = oldStart + oldLen; // lines at/after this old line move by delta
  const list = shifts[cur];
  const last = list[list.length - 1];
  if (last && last[0] === at) last[1] += delta;
  else list.push([at, (last ? last[1] : 0) + delta]);
}
for (const k of Object.keys(shifts)) if (!shifts[k].length) delete shifts[k];
const offsetOf = (file, old) => {
  let acc = 0;
  for (const [at, delta] of (shifts[file] || []).slice().sort((a, b) => a[0] - b[0])) {
    if (old >= at) acc += delta;
  }
  return acc;
};

/* ---- 2. collect anchors from the committed docs ------------------------- */
const exists = (p) => {
  try { return statSync(path.join(ROOT, p)).isFile(); } catch (e) { return false; }
};
// Docs cite the same file as `app/daemon.mjs`, `daemon.mjs`, `check.mjs`,
// `../app/payload/src/12-thought.js` or a bare `08m-tps-dash.js`.
const resolvePath = (t) => {
  if (t.startsWith('reference/')) return null;
  const rel = t.replace(/^(\.\.\/)+/, '');
  const bare = rel.split('/').pop();
  const tries = rel.includes('/')
    ? [rel, 'app/' + bare, 'app/payload/src/' + bare]
    : ['app/' + t, 'app/tools/' + t, 'app/payload/src/' + t, 'app/payload/' + t];
  return tries.find(exists) || null;
};

/* A dated audit whose header pins a baseline commit describes *that* tree, so its
 * anchors are graded against that blob — chasing them onto today's line numbers
 * would falsify the record. Still gated if wrong at its own baseline. A baseline
 * may be pinned as a sha or as a release tag (`基准：v0.23.0`). */
const resolveBase = (ref) => {
  try {
    const out = gitArgv(['rev-parse', ref + '^{commit}'], true).trim();
    return /^[0-9a-f]{40}$/.test(out) ? out : null;
  } catch (e) { return null; }
};
const BASE_RE = /(?:基线|基准)[^\n]{0,30}?`?([0-9a-f]{7,40}|v\d+\.\d+\.\d+)`?/;
/* Which tree does a declared baseline name? A version-shaped pin this repo never
 * released is the *upstream* project's version (absorption plans cite the repo they
 * study), not an era of ours — its anchors are live pointers and must be graded.
 * A pin we did release (CHANGELOG heading, or a tag) but can no longer resolve is a
 * genuinely dead era. */
const released = (() => {
  const s = new Set();
  try {
    for (const m of readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8')
      .matchAll(/^#+\s*\[(\d+\.\d+\.\d+)\]/gm)) s.add(m[1]);
  } catch (e) { /* a fixture repo may ship no changelog */ }
  try {
    for (const t of cd('git tag -l').trim().split('\n')) {
      const m = /^v(\d+\.\d+\.\d+)$/.exec(t);
      if (m) s.add(m[1]);
    }
  } catch (e) { /* a repo without tags still grades by the changelog */ }
  return s;
})();
const baseKind = (declared, sha) => {
  if (sha) return 'era';
  const v = /^v?(\d+\.\d+\.\d+)$/.exec(declared || '');
  return v && !released.has(v[1]) ? 'upstream' : 'dead';
};

const SRC = Object.keys(shifts);
const docs = cd('git ls-files "*.md"').trim().split('\n').filter((f) => !f.startsWith('reference/'));
const RE = /\b((?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js|cjs))([:#])(L?)(\d+)([-–—]\d+)?/g;
const work = {}, head = {};
for (const f of SRC) {
  work[f] = readFileSync(path.join(ROOT, f), 'utf8').split('\n');
  try { head[f] = cd('git show HEAD:' + f).split('\n'); } catch (e) { head[f] = []; }
}
const shiftRows = [], staleRows = [];
let pinnedDocs = 0;
for (const d of docs) {
  let txt;
  try { txt = cd('git show HEAD:' + d); } catch (e) { continue; } // untracked draft: its own numbering
  /* Only a baseline of THIS repo exempts a doc from renumbering. A doc citing the
   * upstream project's version tag still points at our files, so its anchors must
   * follow the batch like any other doc's (otherwise the exemption is免检 by spelling). */
  const mb0 = BASE_RE.exec(txt.split('\n').slice(0, 24).join('\n'));
  if (mb0 && baseKind(mb0[1], resolveBase(mb0[1])) !== 'upstream') { pinnedDocs++; continue; } // era doc: its numbers must stay put
  txt.split('\n').forEach((line, i) => {
    let m;
    RE.lastIndex = 0;
    while ((m = RE.exec(line))) {
      const file = resolvePath(m[1]);
      if (!file || !shifts[file]) continue; // target untouched by this batch
      const old = Number(m[4]);
      const off = offsetOf(file, old);
      const nw = old + off;
      const a = (head[file][old - 1] || '').trim();
      const b = (work[file][nw - 1] || '').trim();
      if (!off) continue;
      if (a && a === b) shiftRows.push({ d, line: i + 1, file, old, nw, text: b, col: m.index });
      else staleRows.push({ d, line: i + 1, file, old, nw, atOld: a.slice(0, 52), atNew: b.slice(0, 52) });
    }
  });
}

/* ---- 3. report / repair ------------------------------------------------ */
if (!CLAIMS) {
  console.log(`batch-shifted files: ${SRC.length ? SRC.join(', ') : '(none)'}`
    + ` · docs pinned to a baseline of THIS repo (left untouched): ${pinnedDocs}`);
  console.log(`anchors provably shifted by this batch: ${shiftRows.length} · already stale at HEAD: ${staleRows.length}\n`);
  if (shiftRows.length) {
    console.log('=== SHIFT (safe to retarget' + (FIX ? ', rewriting' : '') + ') ===');
    for (const r of shiftRows) console.log(`${r.d}:${r.line}  ${r.file}:${r.old} -> :${r.nw}  · ${r.text.slice(0, 64)}`);
  }
  if (staleRows.length) {
    console.log('\n=== STALE (wrong before this batch; needs a human claim check) ===');
    for (const r of staleRows) console.log(`${r.d}:${r.line}  ${r.file}:${r.old} -> :${r.nw} | HEAD "${r.atOld}" ≠ now "${r.atNew}"`);
  }
  if (FIX && shiftRows.length) {
    const byDoc = new Map();
    let wrote = 0;
    for (const r of shiftRows) {
      if (!byDoc.has(r.d)) byDoc.set(r.d, readFileSync(path.join(ROOT, r.d), 'utf8').split('\n'));
      const lines = byDoc.get(r.d);
      const before = lines[r.line - 1];
      const base = r.file.split('/').pop().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const after = before.replace(
        new RegExp('(' + base + '[:#]L?)' + r.old + '(?:([-–—])(\\d+))?', 'g'),
        // A range anchor keeps both ends: the delta applies to the closing number too.
        (all, pre, dch, dnum) => pre + r.nw + (dch ? dch + (Number(dnum) + r.nw - r.old) : ''),
      );
      if (after === before) continue; // already retargeted by a previous run
      lines[r.line - 1] = after;
      wrote++;
    }
    for (const [d, lines] of byDoc) writeFileSync(path.join(ROOT, d), lines.join('\n'));
    console.log(`\nrewrote ${wrote} of ${shiftRows.length} shift anchors in ${byDoc.size} docs (the rest were already current)`);
  }
  process.exit(STRICT && staleRows.length ? 1 : 0);
}

/* ---- 4. --claims: batch-independent audit against the working tree ------ */
const STOP = new Set(['this', 'that', 'with', 'from', 'when', 'then', 'line', 'lines', 'file', 'docs',
  'code', 'name', 'value', 'test', 'true', 'false', 'null', 'const', 'let', 'var', 'function', 'return',
  'async', 'await', 'export', 'import', 'node', 'mjs', 'app', 'new', 'string', 'number', 'object',
  'boolean', 'array', 'error', 'section', 'same', 'also', 'only', 'have', 'will', 'must', 'shall',
  'used', 'uses', 'using', 'into', 'over', 'more', 'most', 'some', 'such', 'than', 'else', 'case',
  'both', 'each', 'very', 'here', 'there', 'which', 'while', 'without', 'within', 'because', 'before',
  'after', 'above', 'below', 'about', 'current', 'origin', 'head', 'main', 'commit', 'push', 'pull']);
const NEAR = 4, MAX_FREQ = 8;
// Candidate ranking: a definition line beats a mention; comments rank last.
const defScore = (raw, tok) => {
  const l = (raw || '').trim();
  if (/^(\/\/|\/\*|\*)/.test(l)) return 2;
  const e = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pats = [
    '^(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?(?:function|class)\\s+' + e + '\\b',
    '^(?:export\\s+)?(?:const|let|var)\\s+' + e + '\\s*=',
    '^' + e + '\\s*[:(]\\s*(?:async\\s+)?(?:function|\\(|async)',
    '^' + e + '\\s*\\([^)]*\\)\\s*\\{',
  ];
  return pats.some((p) => new RegExp(p).test(l)) ? 0 : 1;
};
const idx = new Map(); // 'sha|file' -> Map(token -> [lines])
const src = new Map(); // 'sha|file' -> lines[]
const fileLines = (f, sha) => {
  const k = (sha || '') + '|' + f;
  if (!src.has(k)) {
    let txt = null;
    if (sha) { try { txt = cd('git show ' + sha + ':' + f, true); } catch (e) { txt = null; } }
    src.set(k, txt === null ? readFileSync(path.join(ROOT, f), 'utf8').split('\n') : txt.split('\n'));
  }
  return src.get(k);
};
const tokenIndex = (file, sha) => {
  const k = (sha || '') + '|' + file;
  if (idx.has(k)) return idx.get(k);
  const map = new Map();
  fileLines(file, sha).forEach((l, i) => {
    for (const t of l.match(/[A-Za-z_$][\w$]+/g) || []) {
      if (t.length < 4) continue;
      if (!map.has(t)) map.set(t, []);
      map.get(t).push(i + 1);
    }
  });
  idx.set(k, map);
  return map;
};
// Docs often anchor a function's first line while naming a symbol inside its body.
const BLOCK = 40;
const insideBlock = (lines, old, n) => {
  if (n <= old || n > old + BLOCK) return false;
  let depth = 0;
  for (let k = old - 1; k < n - 1; k++) {
    const l = (lines[k] || '').replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""').replace(/\/\/.*$/, '');
    for (const ch of l) { if (ch === '{') depth++; else if (ch === '}') depth--; }
    if (k > old - 1 && depth <= 0) return false;
  }
  return depth > 0;
};
const claimTokens = (line, col) => {
  const from = (spans) => {
    const strong = [], soft = [];
    for (const s of spans) {
      const body = s[1];
      if (/^(?:[\w.-]+\/)*[\w.-]+\.(mjs|js|cjs|ts|md|json|css|txt)$/.test(body)) continue;
      if (/^L?\d+(?:[-,:]\d+)*$/.test(body) || /^[v\d]/.test(body)) continue;
      const kebab = /-/.test(body);
      // A multi-word span (e.g. `SECRET_KEY_RE = /apikey|…/i`) may only yield symbols.
      const parts = body.split(/\s+/);
      for (const t of body.replace(/\s+\S[\w$]*\s*=/g, ' ').split(/[^A-Za-z0-9_$]+/)) {
        if (t.length < 4 || STOP.has(t.toLowerCase()) || (t === t.toUpperCase() && !t.includes('_'))) continue;
        if (parts.length > 1 && (/[a-z][A-Z]|_/.test(t) === false || kebab)) continue;
        (kebab || !/[a-z][A-Z]|_/.test(t) ? soft : strong).push(t);
      }
    }
    return { strong: [...new Set(strong)], soft: [...new Set(soft)] };
  };
  const all = [...line.matchAll(/`([^`]+)`/g)];
  // A claim sits on ONE side of the anchor: keep the nearer side so two citations
  // in one table row cannot borrow each other's symbol.
  const end = (s) => s.index + s[0].length;
  // A code span only claims this anchor if no clause separator sits between them.
  // Full-width parens are citation delimiters here (`sym`（`file:line`）), so they
  // are not separators; without this, a Chinese doc line let one clause's symbol
  // (e.g. `fetchSpeed`) grade the neighbouring clause's anchor.
  const CLAUSE = /[，,、;。；—]/;
  const gap = (s) => {
    if (end(s) <= col) return CLAUSE.test(line.slice(end(s), col)) ? 1e9 : col - end(s);
    if (s.index >= col) return CLAUSE.test(line.slice(col, s.index)) ? 1e9 : s.index - col;
    return 0;
  };
  const around = all.filter((s) => gap(s) <= 45);
  const lg = Math.min(...around.filter((s) => end(s) <= col).map(gap), 1e9);
  const rg = Math.min(...around.filter((s) => s.index >= col).map(gap), 1e9);
  const side = around.filter((s) => (end(s) <= col ? gap(s) : s.index >= col ? gap(s) : 0) <= (lg <= rg ? lg : rg));
  const near = from(side.length ? side : around.filter((s) => gap(s) <= 12));
  const whole = from(all);
  return [near.strong, near.soft, whole.strong, whole.soft];
};

const rows = { VERIFIED: [], NEAR: [], BLOCK: [], DRIFT: [], DRIFT_WEAK: [], NOCLAIM: [], OUT_OF_RANGE: [], OFFSITE: [], MISMATCH: [], BASE_GONE: [] };
const graded = []; // --json: one record per anchor, so a test can assert the bucket
const eraRows = []; // rescued by a declared baseline only, yet gated against today
// Third-party docs (e.g. an Obsidian plugin's `settings-panel.js`) are not our files:
// resolve a tracked basename when unambiguous, otherwise report the citation as offsite.
const baseIdx = new Map();
for (const f of cd('git ls-files').split('\n')) {
  const b = f.split('/').pop();
  if (!baseIdx.has(b)) baseIdx.set(b, []);
  baseIdx.get(b).push(f);
}
const viaBasename = (spell) => {
  const list = baseIdx.get(spell.split('/').pop());
  if (!list || !list.length) return null;
  return list.find((p) => p.startsWith('app/')) || (list.length === 1 ? list[0] : null);
};
/* Grade one anchor against one tree. Returns the bucket plus its row so the
 * caller can keep the best verdict across the doc's candidate trees. */
const RANK = { OUT_OF_RANGE: 0, DRIFT: 0, DRIFT_WEAK: 1, NOCLAIM: 2, NEAR: 3, BLOCK: 3, VERIFIED: 4 };
const GATED = new Set(['DRIFT', 'OUT_OF_RANGE', 'MISMATCH']);
const verdict = (d, ln, file, old, end, col, docLine, treeSha) => {
  const lines = fileLines(file, treeSha);
  if (old > lines.length) return { kind: 'OUT_OF_RANGE', rec: { d, line: ln, file, old, len: lines.length } };
  const map = tokenIndex(file, treeSha);
  const spec = (t) => map.has(t) && map.get(t).length <= MAX_FREQ;
  const tiers = claimTokens(docLine, col);
  const tier = tiers.findIndex((ts) => ts.some(spec));
  if (tier < 0) return { kind: 'NOCLAIM', rec: { d, line: ln, file, old } };
  const basis = tiers[tier].filter(spec);
  const at = (t) => map.get(t) || [];
  const rec = { d, line: ln, file, old, tok: basis[0], base: treeSha ? treeSha.slice(0, 7) : null };
  if (basis.some((t) => at(t).some((n) => n >= Math.min(old, end) && n <= Math.max(old, end)))) return { kind: 'VERIFIED', rec };
  if (basis.some((t) => at(t).some((n) => Math.abs(n - old) <= NEAR))) return { kind: 'NEAR', rec };
  if (basis.some((t) => at(t).some((n) => insideBlock(lines, old, n) || insideBlock(lines, n, old)))) return { kind: 'BLOCK', rec };
  const best = basis.map((t) => {
    const hits = at(t).filter((n) => Math.abs(n - old) > NEAR && !insideBlock(lines, old, n));
    if (!hits.length) return null;
    const r = hits.reduce((a, n) => {
      const sc = defScore(lines[n - 1], t);
      return sc < a.sc || (sc === a.sc && Math.abs(n - old) < Math.abs(a.n - old)) ? { n, sc } : a;
    }, { n: hits[0], sc: 9 });
    return { t, n: r.n, sc: r.sc };
  }).filter(Boolean)
    .sort((a, b) => a.sc - b.sc || Math.abs(a.n - old) - Math.abs(b.n - old))[0];
  if (!best) return { kind: 'NEAR', rec }; // every occurrence already near / in-block
  return {
    kind: tier ? 'DRIFT_WEAK' : 'DRIFT',
    rec: { ...rec, cand: best.n, sc: best.sc, tok: best.t, text: (lines[best.n - 1] || '').trim().slice(0, 58) },
  };
};
let total = 0, snapDocs = 0;
const deadBase = new Map(); // doc -> declared baseline commit no longer present in this repo
const upstreamBase = new Map(); // doc -> declared version tag this repo never released (the upstream's own)
for (const d of docs) {
  let txt;
  try { txt = readFileSync(path.join(ROOT, d), 'utf8'); } catch (e) { continue; }
  const dlines = txt.split('\n');
  const mb = BASE_RE.exec(dlines.slice(0, 24).join('\n'));
  const declared = mb ? mb[1] : null;
  const sha = declared ? resolveBase(declared) : null; // graded tree for this doc
  const bkind = declared ? baseKind(declared, sha) : null;
  if (sha) snapDocs++;
  else if (bkind === 'dead') deadBase.set(d, declared);
  else if (bkind === 'upstream') upstreamBase.set(d, declared);
  dlines.forEach((line, i) => {
    const prose = new Map();
    let m;
    RE.lastIndex = 0;
    while ((m = RE.exec(line))) {
      const spell = m[1], old = Number(m[4]);
      const file = resolvePath(spell) || viaBasename(spell);
      if (file) prose.set(file + ':' + old, { file, old, end: m[5] ? Number(m[5].slice(1)) : old, col: m.index });
      else { rows.OFFSITE.push({ d, line: i + 1, spell, old }); graded.push({ d, line: i + 1, file: spell, old, kind: 'OFFSITE' }); }
    }
    // A markdown link's own text number and its #L fragment must agree.
    for (const lk of line.matchAll(/\[([^\]]*)\]\((?:\.\.\/)?((?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js|cjs))#L(\d+)\)/g)) {
      const t = lk[1].match(/[:#](\d+)/);
      if (t && Number(t[1]) !== Number(lk[3])) {
        rows.MISMATCH.push({ d, line: i + 1, spell: lk[2].split('/').pop(), nums: '`:' + t[1] + '` vs `#L' + lk[3] + '`' });
        graded.push({ d, line: i + 1, file: lk[2], old: Number(lk[3]), kind: 'MISMATCH' });
      }
    }
    for (const { file, old, end, col } of prose.values()) {
      total++;
      if (deadBase.has(d)) {
        rows.BASE_GONE.push({ d, line: i + 1, file, old });
        graded.push({ d, line: i + 1, file, old, kind: 'BASE_GONE' });
        continue;
      }
      /* A doc that pins a baseline may mix trees (research pass at one commit,
       * supplement at a later one), so an anchor only counts as drifted when its
       * claim holds in neither the declared baseline nor the working tree. */
      const trees = sha ? [sha, null] : [null];
      const vs = trees.map((t) => verdict(d, i + 1, file, old, end, col, line, t));
      const out = vs.reduce((a, v) => (RANK[v.kind] > RANK[a.kind] ? v : a));
      const today = vs[vs.length - 1]; // the working-tree verdict, rescued or not
      rows[out.kind].push(out.rec);
      // Leniency must stay visible: an anchor that only passes because of its era is
      // listed separately so a live-pointer doc cannot hide behind a pinned sha. A doc
      // pinned to an *upstream* version has no era tree, so `out` is already today's.
      const eraOnly = Boolean(sha) && out.kind !== today.kind && GATED.has(today.kind) && !GATED.has(out.kind);
      if (eraOnly) eraRows.push({ d, line: i + 1, file, old, kind: today.kind, base: declared });
      graded.push({
        d, line: i + 1, file, old, end, kind: out.kind,
        base: out.rec.base || null, cand: out.rec.cand || null,
        off: eraOnly ? today.kind : null,
      });
    }
  });
}

if (JSONOUT) {
  const counts = {};
  for (const k of Object.keys(rows)) counts[k] = rows[k].length;
  // Sync fd write: console.log + process.exit() drops the tail of piped stdout past the 64 KiB flush window (status 0, empty stderr).
  const payload = Buffer.from(JSON.stringify({
    summary: {
      total, snapDocs, gated: rows.DRIFT.length + rows.OUT_OF_RANGE.length + rows.MISMATCH.length,
      deadBase: [...deadBase.keys()], upstreamBase: [...upstreamBase.keys()], eraOnly: eraRows.length, counts,
    },
    anchors: graded,
  }) + '\n', 'utf8');
  let off = 0;
  while (off < payload.length) off += writeSync(1, payload, off, payload.length - off);
  process.exit(STRICT && rows.DRIFT.length + rows.OUT_OF_RANGE.length + rows.MISMATCH.length ? 1 : 0);
}

if (FIX && CLAIMS) console.log('note: --claims never writes; --fix retargets batch SHIFT anchors only\n');

const hard = [...rows.DRIFT, ...rows.OUT_OF_RANGE, ...rows.MISMATCH];
const tally = (list) => Object.entries(list.reduce((a, x) => ((a[x.d] = (a[x.d] || 0) + 1), a), {}))
  .sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · ');
console.log(`prose anchors in tracked docs: ${total} · docs graded at their own declared baseline commit: ${snapDocs}`
  + ` · docs pinned to an upstream version tag: ${upstreamBase.size} (graded against the working tree)`);
console.log(`VERIFIED ${rows.VERIFIED.length} · NEAR ${rows.NEAR.length} · BLOCK ${rows.BLOCK.length} · DRIFT ${rows.DRIFT.length} · DRIFT_WEAK ${rows.DRIFT_WEAK.length} · NOCLAIM ${rows.NOCLAIM.length} · OFFSITE ${rows.OFFSITE.length} · BASE_GONE ${rows.BASE_GONE.length} · OUT_OF_RANGE ${rows.OUT_OF_RANGE.length} · MISMATCH ${rows.MISMATCH.length}`);
console.log(`gated (DRIFT + OUT_OF_RANGE + MISMATCH): ${hard.length} · judgement-only (DRIFT_WEAK / NOCLAIM / OFFSITE): ${rows.DRIFT_WEAK.length + rows.NOCLAIM.length + rows.OFFSITE.length}`
  + ` · era-only passes (green at the pinned baseline, gated today): ${eraRows.length}\n`);
if (eraRows.length) {
  console.log('=== ERA_ONLY (an anchor this repo only passes because the doc pinned an era) ===');
  console.log('  by doc: ' + [...eraRows.reduce((a, r) => ((a.set(r.d, (a.get(r.d) || 0) + 1)), a), new Map())]
    .sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · '));
  for (const r of eraRows) console.log(`${r.d}:${r.line}  ${r.file}:${r.old} · gated today as ${r.kind} (era \`${r.base}\`)`);
}
if (rows.DRIFT.length) {
  console.log('=== DRIFT (adjacent claim token absent at the cited line; nearest occurrence reported) ===');
  console.log('  by doc: ' + tally(rows.DRIFT));
  for (const r of rows.DRIFT) console.log(`${r.d}:${r.line}  ${r.file}:${r.old}${r.base ? "@" + r.base : ""} -> :${r.cand}  · ${r.tok} @ ${r.text}`);
}
if (rows.DRIFT_WEAK.length) {
  console.log('\n=== DRIFT_WEAK (no adjacent token; verdict rests on the whole line) ===');
  console.log('  by doc: ' + tally(rows.DRIFT_WEAK));
  for (const r of rows.DRIFT_WEAK) console.log(`${r.d}:${r.line}  ${r.file}:${r.old} -> :${r.cand}  · ${r.tok} @ ${r.text}`);
}
for (const [label, list] of [['OFFSITE (cited file is not in this repo)', rows.OFFSITE],
  ['OUT_OF_RANGE (line past EOF)', rows.OUT_OF_RANGE],
  ['MISMATCH (`:N` prose vs `#LN` link)', rows.MISMATCH]]) {
  if (!list.length) continue;
  console.log('\n=== ' + label + ' ===');
  for (const r of list) console.log(`${r.d}:${r.line}  ` + (r.file || r.spell) + ':' + (r.nums ? ' ' + r.nums : r.old) + (r.len ? ' (file has ' + r.len + ' lines)' : ''));
}
if (rows.BASE_GONE.length) {
  console.log('\n=== BASE_GONE (doc declares a baseline of THIS repo that no longer resolves; anchors ungradeable) ===');
  for (const [d, sha] of deadBase) console.log(`${d}  declares \`${sha}\` · ${rows.BASE_GONE.filter((r) => r.d === d).length} anchors`);
}
if (upstreamBase.size) {
  console.log('\n=== BASE_UPSTREAM (doc pins the version tag of the project it studies, not a commit of this repo;'
    + ' its anchors are graded against the working tree) ===');
  for (const [d, ver] of upstreamBase) {
    const mine = graded.filter((r) => r.d === d);
    const kinds = {};
    for (const r of mine) kinds[r.kind] = (kinds[r.kind] || 0) + 1;
    console.log(`${d}  declares \`${ver}\` · ${mine.length} anchors graded: `
      + Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · '));
  }
}
if (rows.NOCLAIM.length) console.log(`\nNOCLAIM (bare number, nothing checkable) by doc: ${tally(rows.NOCLAIM)}`);
// exitCode, not process.exit(): piped stdout is async, and process.exit() silently drops the tail past the 64 KiB flush window — status 0, empty stderr.
process.exitCode = STRICT && hard.length ? 1 : 0;
