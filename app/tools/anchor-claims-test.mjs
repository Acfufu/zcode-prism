#!/usr/bin/env node
// anchor-claims-test.mjs — self-test for probe-anchors.mjs, run against a throwaway
// git repo through its ZPRISM_ANCHOR_ROOT seam. A detector that is never tested can
// report green while its regex is wrong, and this probe had three such defects:
//   1. `--fix` rewrote only the opening number of a range anchor (`:10-20` -> `:16-20`);
//   2. a claim token was borrowed across a Chinese clause boundary, so an anchor got
//      graded (and rewritten) onto a neighbouring clause's symbol;
//   3. a dated audit was charged for drift that happened *after* it was written,
//      which pushed the fix toward falsifying the record instead of pinning its era.
// Buckets are asserted per anchor, not just in aggregate, so a silently widened
// tolerance cannot pass.
//
// Usage: node app/tools/anchor-claims-test.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const PROBE = join(TOOLS_DIR, 'probe-anchors.mjs');
const ROOT = join(TOOLS_DIR, '..', '..');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else {
    fail++;
    console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  }
}

const repo = mkdtempSync(join(tmpdir(), 'zprism-anchors-'));
process.on('exit', () => rmSync(repo, { recursive: true, force: true }));
const git = (args) => spawnSync('git', args, {
  cwd: repo, encoding: 'utf8',
  env: { ...process.env, GIT_AUTHOR_DATE: '2026-12-01T00:00:00 +0800', GIT_COMMITTER_DATE: '2026-12-01T00:00:00 +0800' },
});
const commit = (msg) => {
  git(['add', '-A']);
  const r = git(['-c', 'user.name=probe', '-c', 'user.email=probe@local', 'commit', '-q', '-m', msg]);
  if (r.status !== 0) throw new Error('fixture commit failed: ' + (r.stderr || r.stdout));
};
const write = (rel, txt) => {
  mkdirSync(dirname(join(repo, rel)), { recursive: true });
  writeFileSync(join(repo, rel), txt);
};
const read = (rel) => readFileSync(join(repo, rel), 'utf8');
const runProbe = (args, atRepo) => spawnSync(process.execPath, [PROBE, ...args], {
  cwd: atRepo || repo, encoding: 'utf8',
  env: atRepo ? process.env : { ...process.env, ZPRISM_ANCHOR_ROOT: repo },
});
const kindOf = (anchors, d, line) => {
  const hit = anchors.filter((a) => a.d === d && a.line === line);
  return hit.length ? hit[0] : null;
};

/* ---- fixture trees ------------------------------------------------------ */
// v1 is the era the snapshot doc pins; v2 (HEAD) deletes nine pad lines above
// alphaSvc, so every v1 anchor is 9 lines low here. padTokX appears 9 times, past
// MAX_FREQ, so it must never carry a verdict.
const body = [
  'function alphaSvc() {',
  '  return 1;',
  '}',
  'function betaSvc() {',
  '  const keep = 1;',
  '  const keep2 = 2;',
  '  const keep3 = 3;',
  '  const keep4 = 4;',
  '  zepInnerCall(keep);',
  '  return keep;',
  '}',
  'const zepFarAway = 7;',
  'export { alphaSvc, betaSvc, zepFarAway };',
  'const padTokX = 0; // padTokX padTokX padTokX padTokX padTokX padTokX padTokX padTokX',
].join('\n');
const svcV1 = '// svc v1 — baseline tree\n'
  + Array.from({ length: 9 }, (_, i) => `const pad${i} = 0;`).join('\n')
  + '\n' + body + '\n';
// v2 = same file with the pad block removed: alphaSvc 11 -> 2, betaSvc 14 -> 5,
// zepInnerCall 19 -> 10, zepFarAway 22 -> 13.
const svcV2 = '// svc v2 — HEAD tree, nine pad lines gone\n' + body + '\n';

git(['-c', 'init.defaultBranch=main', 'init', '-q']);
write('app/svc.mjs', svcV1);
commit('svc v1');
const sha1 = git(['rev-parse', 'HEAD']).stdout.trim();

write('app/svc.mjs', svcV2);
write('docs/live.md', [
  '# live fixture — one grading case per line',
  '',
  '`alphaSvc` 定义在 `app/svc.mjs:2`。',
  '`alphaSvc` 收口行 `app/svc.mjs:4`。',
  '`zepInnerCall` 挂在 `app/svc.mjs:5`。',
  '`zepFarAway` 见 `app/svc.mjs:2`。',
  '`zepFarAway` 在别处。这一行另指 `app/svc.mjs:2`。',
  '`alphaSvc` 越界 `app/svc.mjs:9999`。',
  '裸数字锚点：`app/svc.mjs:3` 无标识符可判。',
  '高频不判：`padTokX` 见 `app/svc.mjs:2`。',
  '[`app/svc.mjs:11`](app/svc.mjs#L13)',
].join('\n') + '\n');
write('docs/snap.md', [
  '# snapshot fixture — pinned to its own era',
  '',
  `> 本仓基线 \`${sha1.slice(0, 7)}\`（时代快照，锚点按该树判定）`,
  '',
  '`alphaSvc` 当时在 `app/svc.mjs:11`。',
  '`zepFarAway` 当时在 `app/svc.mjs:22`。',
  '`zepInnerCall` 当时挂在 `app/svc.mjs:14`。',
].join('\n') + '\n');
write('docs/dead.md', [
  '# dead baseline fixture',
  '',
  '> 核对基线 `0000000`（已不在本仓）',
  '',
  '`alphaSvc` 见 `app/svc.mjs:2`。',
].join('\n') + '\n');
/* Two pins that LOOK alike but must not be treated alike: a version tag this repo
 * never released names the upstream project being studied (its anchors are live
 * pointers), while a version this CHANGELOG does list is a genuinely dead era. */
write('CHANGELOG.md', '# Changelog\n\n## [0.9.9] - 2026-01-01\n\n- fixture release\n');
write('docs/up.md', [
  '# upstream pin fixture — cites the studied project, not this repo',
  '',
  '> 基线 `v1.0.8`（obsidian-prism-settings 上游版本）',
  '',
  '`alphaSvc` 见 `app/svc.mjs:2`。',
  '`zepFarAway` 见 `app/svc.mjs:2`。',
  '`zepFarAway` 当时在 `app/svc.mjs:13`。',
].join('\n') + '\n');
write('docs/ownera.md', [
  '# own dead era fixture — released by us, tag no longer reachable',
  '',
  '> 基准 `v0.9.9`（本仓发布记录在案，tag 随历史压缩消失）',
  '',
  '`alphaSvc` 见 `app/svc.mjs:9999`。',
].join('\n') + '\n');
write('docs/range.md', [
  '# shift fixture',
  '',
  '`betaSvc` 在 `app/svc.mjs:5-9`。',
].join('\n') + '\n');
commit('svc v2 + docs');

/* ---- 1. per-anchor verdict buckets ------------------------------------- */
const claims = runProbe(['--json']);
ok(claims.status === 0, 'probe --json exits 0 without --strict', claims.stderr);
const j = JSON.parse(claims.stdout);
const A = j.anchors;
const live = (line) => kindOf(A, 'docs/live.md', line);

ok(live(3) && live(3).kind === 'VERIFIED', 'token on the anchored line -> VERIFIED', live(3));
ok(live(4) && live(4).kind === 'NEAR', 'token two lines away -> NEAR (±4)', live(4));
ok(live(5) && live(5).kind === 'BLOCK', 'anchor on a function head naming a body symbol -> BLOCK', live(5));
ok(live(6) && live(6).kind === 'DRIFT', 'adjacent-only strong token defined elsewhere -> DRIFT (gated)', live(6));
ok(live(6) && live(6).cand === 13, 'DRIFT reports the candidate line', live(6));
ok(live(7) && live(7).kind === 'DRIFT_WEAK',
  'a token separated by 。 cannot gate this anchor (clause-boundary fix)', live(7));
ok(live(8) && live(8).kind === 'OUT_OF_RANGE', 'anchor past EOF -> OUT_OF_RANGE (gated)', live(8));
ok(live(9) && live(9).kind === 'NOCLAIM', 'bare number -> NOCLAIM', live(9));
ok(live(10) && live(10).kind === 'NOCLAIM',
  'a token beyond MAX_FREQ is not evidence -> NOCLAIM, never gated', live(10));
ok(live(11) && live(11).kind === 'MISMATCH', 'link text 11 vs #L13 -> MISMATCH (gated)', live(11));
const dead = kindOf(A, 'docs/dead.md', 5);
ok(dead && dead.kind === 'BASE_GONE', 'unreachable sha baseline -> BASE_GONE (not gated)', dead);
ok(j.summary.deadBase.includes('docs/dead.md'), 'dead baseline is named per doc', j.summary.deadBase);
ok(j.summary.snapDocs === 1, 'exactly one doc graded at a live baseline commit', j.summary.snapDocs);

/* Two pins of the same spelling, two different duties. A version tag this repo never
 * released is the studied project's own version, so the doc still points at live files
 * and must be graded (免检 by spelling was the defect); a version the repo's own
 * CHANGELOG lists is a dead era and stays exempt. */
const upLine = (n) => kindOf(A, 'docs/up.md', n);
ok(upLine(5) && upLine(5).kind === 'VERIFIED', 'upstream-pinned doc is graded against the working tree', upLine(5));
ok(upLine(6) && upLine(6).kind === 'DRIFT',
  'an upstream-version pin no longer exempts a wrong anchor (it gates)', upLine(6));
ok(!upLine(6).base, 'the upstream pin contributes no era rescue', upLine(6));
ok(j.summary.upstreamBase.includes('docs/up.md'), 'the upstream pin is named per doc', j.summary.upstreamBase);
ok(!j.summary.deadBase.includes('docs/up.md'),
  'an upstream version tag is not reported as a dead baseline of this repo', j.summary.deadBase);
const ownEra = kindOf(A, 'docs/ownera.md', 5);
ok(ownEra && ownEra.kind === 'BASE_GONE',
  "a version this repo released but cannot resolve stays a dead era (exempt)", ownEra);
ok(j.summary.deadBase.includes('docs/ownera.md') && !j.summary.upstreamBase.includes('docs/ownera.md'),
  'the CHANGELOG heading, not the shape of the number, decides the exemption',
  { deadBase: j.summary.deadBase, upstreamBase: j.summary.upstreamBase });

/* The era group below is Windows-sensitive by construction: the baseline peel
 * `git rev-parse <ref>^{commit}` loses its caret to cmd.exe whenever it travels
 * inside a shell string, so a *reachable* baseline resolves to nothing and every era
 * assertion degrades to BASE_GONE — only on that runner. Real Windows behaviour is
 * not reproducible here, so the invocation form itself is pinned, red on any platform. */
const PROBE_SRC = readFileSync(PROBE, 'utf8');
ok(/execFileSync\(\s*'git'\s*,/.test(PROBE_SRC) && /gitArgv\(\['rev-parse'/.test(PROBE_SRC),
  'baseline peel is invoked as git argv, never through a shell',
  { hasExecFileSync: /execFileSync\(\s*'git'\s*,/.test(PROBE_SRC), hasArgvRevParse: /gitArgv\(\['rev-parse'/.test(PROBE_SRC) });
ok(!/cd\([^)]*\^/.test(PROBE_SRC),
  'no caret peel syntax reaches a shell-built git command', 'a cd(...) call contains ^');

// The era-pinned doc must land on its own tree, not today's.
const snap11 = kindOf(A, 'docs/snap.md', 5);
const snap22 = kindOf(A, 'docs/snap.md', 6);
const snap14 = kindOf(A, 'docs/snap.md', 7);
ok(snap11 && snap11.kind === 'VERIFIED' && snap11.base === sha1.slice(0, 7),
  'era-correct anchor stays VERIFIED after a 9-line shift upstream', snap11);
ok(snap22 && snap22.kind === 'VERIFIED' && snap22.base === sha1.slice(0, 7),
  'an anchor past EOF today is still VERIFIED at its own baseline', snap22);
ok(snap14 && snap14.kind === 'BLOCK', 'best verdict wins across baseline and worktree', snap14);
const era = kindOf(A, 'docs/snap.md', 6);
ok(era && era.kind === 'VERIFIED' && era.off === 'OUT_OF_RANGE' && j.summary.eraOnly === 1,
  'an era rescue is reported, never silently green', era);
ok(kindOf(A, 'docs/snap.md', 5).off === null,
  'a rescue that is merely near today needs no era cover', kindOf(A, 'docs/snap.md', 5));
ok(j.summary.counts.DRIFT === 2 && j.summary.counts.OUT_OF_RANGE === 1
  && j.summary.counts.MISMATCH === 1 && j.summary.gated === 4,
  'the fixture gates exactly the four shapes it plants (the upstream-pinned one included)',
  { gated: j.summary.gated, counts: j.summary.counts });

const strict = runProbe(['--json', '--strict']);
ok(strict.status === 1, '--strict exits 1 while any gated anchor remains', strict.status);

/* ---- 2. --claims must never write -------------------------------------- */
// Insert 3 lines above alphaSvc, uncommitted: the batch SHIFT path has work to do,
// and a claims run with --fix must still leave every doc byte-identical.
write('app/svc.mjs', svcV2.replace('\n', '\nconst ins1 = 1;\nconst ins2 = 2;\nconst ins3 = 3;\n'));
ok(/const ins3 = 3;\nfunction alphaSvc/.test(read('app/svc.mjs')), 'fixture insert applied');
const before = {
  live: read('docs/live.md'), range: read('docs/range.md'), snap: read('docs/snap.md'),
  up: read('docs/up.md'), ownera: read('docs/ownera.md'), dead: read('docs/dead.md'),
};
const claimsFix = runProbe(['--claims', '--fix']);
ok(claimsFix.stdout.includes('--claims never writes'), '--claims --fix announces it does not write', claimsFix.stdout.split('\n')[0]);
ok(read('docs/range.md') === before.range && read('docs/live.md') === before.live
  && read('docs/snap.md') === before.snap && read('docs/up.md') === before.up
  && read('docs/ownera.md') === before.ownera && read('docs/dead.md') === before.dead,
  '--claims --fix leaves every doc byte-identical');

/* ---- 3. batch SHIFT: range anchors keep both ends --------------------- */
const report = runProbe([]);
const shifted = /anchors provably shifted by this batch: (\d+) · already stale at HEAD: (\d+)/.exec(report.stdout);
ok(shifted && Number(shifted[1]) >= 2 && Number(shifted[2]) === 1,
  'SHIFT rows = the live-doc anchors, stale row = the past-EOF one', shifted);
ok(/docs\/range\.md:3  app\/svc\.mjs:5 -> :8/.test(report.stdout), 'SHIFT line reports 5 -> 8', report.stdout);
const fixed = runProbe(['--fix']);
const rewrote = /rewrote (\d+) of (\d+) shift anchors in (\d+) docs/.exec(fixed.stdout);
ok(rewrote && rewrote[1] === rewrote[2] && rewrote[3] === '3',
  '--fix rewrites every SHIFT anchor across the unpinned AND the upstream-pinned docs',
  fixed.stdout.trim().split('\n').pop());
ok(fixed.stdout.includes('docs pinned to a baseline of THIS repo (left untouched): 3'),
  '--fix exempts the sha pin, the era pin and our own dead release pin, never the upstream pin',
  fixed.stdout.split('\n')[0]);
const rangeLine = read('docs/range.md').split('\n')[2];
ok(rangeLine.includes('app/svc.mjs:8-12'),
  'range anchor moves both ends (the collapse bug produced 8-9)', rangeLine);
ok(read('docs/live.md').split('\n')[4].includes('app/svc.mjs:8'),
  'single-number anchor moves by the same delta', read('docs/live.md').split('\n')[4]);
ok(read('docs/snap.md') === before.snap,
  '--fix never renumbers a doc that pinned its own baseline');
runProbe(['--fix']);
ok(read('docs/range.md').split('\n')[2] === rangeLine, '--fix is idempotent');

/* ---- 4. ratchet: this repo's own docs have nothing gated -------------- */
const own = spawnSync(process.execPath, [PROBE, '--json'], { cwd: join(TOOLS_DIR, '..', '..'), encoding: 'utf8' });
// An early-stopping pipe used to surface as a bare SyntaxError here, naming neither the probe nor the size.
ok(own.status === 0 && own.stdout.trimEnd().endsWith('}'),
  `probe --json over a pipe exits 0 and arrives whole (${own.stdout.length} bytes, status ${own.status})`,
  own.stdout.slice(-40));
let ownJson = null;
try { ownJson = JSON.parse(own.stdout); } catch (e) {
  ok(false, `probe --json parses as one document (${e.message.slice(0, 60)})`, own.stdout.length);
}
if (ownJson) {
  ok(ownJson.summary.gated === 0,
    'no doc anchor in this repo gates (DRIFT + OUT_OF_RANGE + MISMATCH === 0)',
    { gated: ownJson.summary.gated, counts: ownJson.summary.counts });
  ok(ownJson.summary.counts.OFFSITE > 0 && ownJson.summary.counts.BASE_GONE > 0,
    'the judgement-only buckets still measure the real corpus', ownJson.summary.counts);
}

/* ---- 5. ratchet: a doc anchor must never target a build artifact -------- */
// `app/payload/boot.js` is `cat src/00..src/20` rewritten wholesale by build.mjs, so
// every payload edit shifts its entire line map. Tech debt #21: one audit doc carried
// 23 such anchors — already pointing at unrelated lines — and nothing went red,
// because a `file:N` cite into the product is *gradeable* (--claims happily scores it
// against the generated file, so a green proves only that the artifact still has that
// many lines) or exempt outright when the doc pinned a dead baseline. Grading cannot
// fix that shape, so the shape itself is now forbidden: docs cite `src/`.
const ARTIFACT = 'app/payload/boot.js';
const ARTIFACT_BASE = 'boot.js';
// The anchor shape probe-anchors.mjs matches (`:N`, `:N-M`, `#LN`, `:LN`). Recognition is
// by *spelling*, not substring: the product is `boot.js` written bare or as the last
// segment under `payload/` — a bare cite resolves onto the product through viaBasename
// too, so it must fire. Everything else named boot.js is somebody else's file:
// `src/20-boot.js` is our real module, and absorption plans legitimately cite an
// upstream project's `boot.js` (that would be a false red, and false reds teach people
// to delete the ratchet).
const ANCHOR_SHAPE = /((?:[\w.\-]+\/)*[\w.\-]+\.(?:js|mjs|cjs))[:#]L?(\d+)/g;
const isArtifact = (spell) => {
  const seg = spell.split('/');
  if (seg.pop() !== ARTIFACT_BASE) return false;
  return seg.length === 0 || seg[seg.length - 1] === 'payload';
};
const artifactAnchors = (text) => {
  const found = [];
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(ANCHOR_SHAPE)) {
      if (!isArtifact(m[1])) continue;
      found.push({ line: i + 1, spell: m[1], n: Number(m[2]) });
    }
  });
  return found;
};
const spells = (txt) => artifactAnchors(txt).map((h) => h.spell).join(',');
ok(spells('锚点 `app/payload/boot.js:1955`') === ARTIFACT, 'the full artifact spelling fires', spells('锚点 `app/payload/boot.js:1955`'));
ok(spells('`boot.js:51` 与 `:2459` 同段') === 'boot.js',
  'the bare spelling fires — the probe resolves it onto the product too', spells('`boot.js:51` 与 `:2459` 同段'));
ok(artifactAnchors('[see](../app/payload/boot.js#L2055)').length === 1, 'the #L markdown link form fires');
ok(spells('`payload/boot.js:2055`') === 'payload/boot.js', 'the half-path spelling fires — the probe resolves it onto the product too', spells('`payload/boot.js:2055`'));
ok(spells('`app/payload/src/20-boot.js:12` 与 `20-boot.js:12`') === '',
  'the real source module 20-boot.js is NOT the artifact (spelling shape, not substring)', spells('`app/payload/src/20-boot.js:12` 与 `20-boot.js:12`'));
ok(spells('`app/payload/boot.js:LINE` 是散文 · 产物 boot.js 共 930,630 B') === '',
  'a mention without a resolvable number is not an anchor', spells('`app/payload/boot.js:LINE` 是散文 · 产物 boot.js 共 930,630 B'));
ok(spells('`reference/vendor/boot.js:12` 与 `plugins-src/pkg/boot.js:9` 都是别人的文件') === '',
  'a boot.js under any other directory is not our product (absorption plans cite upstream files)',
  spells('`reference/vendor/boot.js:12` 与 `plugins-src/pkg/boot.js:9` 都是别人的文件'));
// The forbidden name must stay the name the builder actually writes, or this ratchet
// rots into guarding a file that no longer exists.
const BUILD_SRC = readFileSync(join(ROOT, 'app/payload/build.mjs'), 'utf8');
const BUILT = /OUT_FILE\s*=\s*join\([^,]+,\s*'([^']+)'/.exec(BUILD_SRC);
ok(BUILT && BUILT[1] === ARTIFACT_BASE && /atomicWriteFile\(OUT_FILE/.test(BUILD_SRC),
  'the guarded basename is exactly what build.mjs concatenates, so the list cannot rot silently',
  { builderWrites: BUILT && BUILT[1], guard: ARTIFACT_BASE });
const trackedDocs = execFileSync('git', ['ls-files', '*.md'], { cwd: ROOT, encoding: 'utf8' })
  .trim().split('\n').filter((f) => f && !f.startsWith('reference/'));
const corpusHits = [];
for (const d of trackedDocs) {
  for (const h of artifactAnchors(readFileSync(join(ROOT, d), 'utf8'))) corpusHits.push(`${d}:${h.line} ${h.spell}:${h.n}`);
}
ok(trackedDocs.length >= 40, 'the artifact scan really enumerates the tracked docs', trackedDocs.length);
ok(corpusHits.length === 0, 'no tracked doc anchors the payload build product (#21)', corpusHits);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
