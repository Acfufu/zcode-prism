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
 * Zero writes unless --fix, which rewrites SHIFT anchors only.
 *
 * Usage:
 *   node app/tools/probe-anchors.mjs            # report
 *   node app/tools/probe-anchors.mjs --strict   # exit 1 if any STALE anchor exists
 *   node app/tools/probe-anchors.mjs --fix      # retarget SHIFT anchors in place
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = process.argv.includes('--fix');
const STRICT = process.argv.includes('--strict');
const cd = (cmd) => execSync(cmd, { cwd: ROOT, encoding: 'utf8', maxBuffer: 16e6 });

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
const SRC = Object.keys(shifts);
const docs = cd('git ls-files "*.md"').trim().split('\n').filter((f) => !f.startsWith('reference/'));
const RE = /\b((?:app\/)?[\w.-]+\.mjs)([:#])(\d+)(-\d+)?/g;
const work = {}, head = {};
for (const f of SRC) {
  work[f] = readFileSync(path.join(ROOT, f), 'utf8').split('\n');
  try { head[f] = cd('git show HEAD:' + f).split('\n'); } catch (e) { head[f] = []; }
}
const shiftRows = [], staleRows = [];
for (const d of docs) {
  let txt;
  try { txt = cd('git show HEAD:' + d); } catch (e) { continue; } // untracked draft: its own numbering
  txt.split('\n').forEach((line, i) => {
    let m;
    RE.lastIndex = 0;
    while ((m = RE.exec(line))) {
      const bare = m[1].replace(/^app\//, '');
      const file = 'app/' + bare;
      if (!shifts[file]) continue; // target untouched by this batch
      const old = Number(m[3]);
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
console.log(`batch-shifted files: ${SRC.length ? SRC.join(', ') : '(none)'}`);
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
    const after = before.replace(
      new RegExp('((?:app/)?' + r.file.replace('app/', '') + '[:#])' + r.old + '\\b'),
      '$1' + r.nw,
    );
    if (after === before) continue; // already retargeted by a previous run
    lines[r.line - 1] = after;
    wrote++;
  }
  for (const [d, lines] of byDoc) writeFileSync(path.join(ROOT, d), lines.join('\n'));
  console.log(`\nrewrote ${wrote} of ${shiftRows.length} shift anchors in ${byDoc.size} docs (the rest were already current)`);
}
process.exit(STRICT && staleRows.length ? 1 : 0);
