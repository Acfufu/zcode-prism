#!/usr/bin/env node
// retro-digest.mjs — zero-dependency read-only retrospective signal collector.
// Scans git history and LESSONS.md to surface:
//   1. Rework clusters (fix commits closely following same-scope feat/fix/perf commits
//      and non-generated source files hit by multiple fix commits)
//   2. Commits modifying app/ code without explicit "Not run" / verification disclosure
//   3. LESSONS.md line-budget usage and dual-axis Seen promotion candidates
//      (chronic: D>=3 distinct days; acute: N>=3 hits but D<3)
//
// Strictly read-only: never modifies any file or git state.
//
// Usage:
//   node app/tools/retro-digest.mjs
//   node app/tools/retro-digest.mjs --since v0.20.0
//   node app/tools/retro-digest.mjs --since 2026-12-01
//   node app/tools/retro-digest.mjs --days 7
//   node app/tools/retro-digest.mjs --json
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = dirname(dirname(TOOLS_DIR));
const LESSONS_PATH = join(REPO_ROOT, 'LESSONS.md');
const LESSONS_MAX_LINES = 150;

const args = process.argv.slice(2);
if (args.includes('-h') || args.includes('--help')) {
  console.log(`Usage: node app/tools/retro-digest.mjs [options]

Options:
  --since <ref|date>  Inspect commits after git ref (<ref>..HEAD) or since date (e.g. 2026-12-01)
  --days <N>          Inspect commits from the last N days (default fallback: 14)
  --limit <N>         Maximum commits to inspect (default: 120)
  --json              Emit structured JSON instead of Markdown summary
  -h, --help          Show this help text`);
  process.exit(0);
}

function getArg(flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null;
}

const AS_JSON = args.includes('--json');
const SINCE_ARG = getArg('--since');
const DAYS_ARG = getArg('--days') ? Number.parseInt(getArg('--days'), 10) : null;
const LIMIT = Math.max(1, Number.parseInt(getArg('--limit') || '120', 10) || 120);

function git(gitArgs) {
  const res = spawnSync('git', gitArgs, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return res;
}

function isValidRev(ref) {
  const r = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  return r.status === 0;
}

function resolveWindow() {
  if (SINCE_ARG) {
    if (isValidRev(SINCE_ARG)) {
      return {
        label: `range ${SINCE_ARG}..HEAD`,
        gitRangeArgs: [`${SINCE_ARG}..HEAD`],
      };
    }
    return {
      label: `since ${SINCE_ARG}`,
      gitRangeArgs: [`--since=${SINCE_ARG}`],
    };
  }
  if (Number.isFinite(DAYS_ARG) && DAYS_ARG > 0) {
    return {
      label: `last ${DAYS_ARG} days`,
      gitRangeArgs: [`--since=${DAYS_ARG} days ago`],
    };
  }

  // Default: commits since last LESSONS.md update, falling back to last 14 days
  // if LESSONS.md has never been committed or HEAD is already the latest LESSONS.md commit.
  const lastLesson = git(['log', '-n', '1', '--format=%H', '--', 'LESSONS.md']);
  const lastSha = lastLesson.status === 0 ? lastLesson.stdout.trim() : '';
  if (lastSha) {
    const countRes = git(['rev-list', '--count', `${lastSha}..HEAD`]);
    const newerCount = countRes.status === 0 ? Number.parseInt(countRes.stdout.trim(), 10) : 0;
    if (newerCount > 0) {
      return {
        label: `since last LESSONS.md update (${lastSha.slice(0, 7)}..HEAD)`,
        gitRangeArgs: [`${lastSha}..HEAD`],
      };
    }
  }
  return {
    label: 'last 14 days (fallback: no newer commits since LESSONS.md)',
    gitRangeArgs: ['--since=14 days ago'],
  };
}

function parseConventional(subject) {
  if (/^zcode-prism v\d+\.\d+\.\d+/.test(subject)) {
    return { type: 'release', scope: 'release' };
  }
  const m = subject.match(/^([a-z]+)(?:\(([^)]+)\))?:\s*(.+)$/i);
  if (!m) return { type: 'other', scope: '' };
  return { type: m[1].toLowerCase(), scope: (m[2] || '').toLowerCase() };
}

function loadCommits(rangeArgs) {
  const REC = '\x1e';
  const SEP = '\x1f';
  const res = git([
    'log',
    '-n',
    String(LIMIT),
    ...rangeArgs,
    `--format=${REC}%H${SEP}%h${SEP}%ad${SEP}%at${SEP}%s${SEP}%b${SEP}`,
    '--date=short',
    '--name-only',
  ]);
  if (res.status !== 0) {
    throw new Error(`git log failed: ${res.stderr.trim()}`);
  }
  const records = res.stdout.split(REC).filter((r) => r.trim().length > 0);
  const commits = [];
  for (const rec of records) {
    const parts = rec.split(SEP);
    if (parts.length < 7) continue;
    const [fullSha, sha, date, tsStr, subject, body, filesBlock] = parts;
    const files = filesBlock
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const { type, scope } = parseConventional(subject.trim());
    commits.push({
      fullSha: fullSha.trim(),
      sha: sha.trim(),
      date: date.trim(),
      ts: Number.parseInt(tsStr.trim(), 10) || 0,
      subject: subject.trim(),
      body: body.trim(),
      type,
      scope,
      files,
    });
  }
  return commits;
}

function analyzeLessons() {
  if (!existsSync(LESSONS_PATH)) {
    return { exists: false, lines: 0, maxLines: LESSONS_MAX_LINES, entries: [], titleCount: 0, missingSeen: 0, chronic: [], acute: [], watchlist: [] };
  }
  const raw = readFileSync(LESSONS_PATH, 'utf8');
  const lines = raw.split(/\r?\n/).length - (raw.endsWith('\n') ? 1 : 0);
  const activeIdx = raw.search(/^##\s+Active Lessons\b/m);
  const activeSec = activeIdx >= 0 ? raw.slice(activeIdx) : '';

  // Dual axis: `Seen N× / Dd (YYYY-MM-DD, ...)` — N = cumulative hits,
  // D = distinct days. L2 promotes on two independent lines (chronic D>=3,
  // acute N>=3 & D<3), mirroring static-ratchet-test.mjs section 7.
  const entries = [];
  let titleCount = 0;
  let currentTitle = '';
  for (const line of activeSec.split(/\r?\n/)) {
    const titleMatch = line.match(/^\s*\d+\.\s+\*\*(.+?)\*\*/);
    if (titleMatch) {
      titleCount++;
      currentTitle = titleMatch[1].trim();
      continue;
    }
    const seenMatch = line.match(/^\s*-\s*Seen\s+(\d+)×\s*\/\s*(\d+)d\s*\(([^)]+)\)/i);
    if (seenMatch) {
      const distinctDates = [...new Set(seenMatch[3].match(/\d{4}-\d{2}-\d{2}/g) || [])];
      entries.push({
        title: currentTitle || '(untitled lesson)',
        count: Number.parseInt(seenMatch[1], 10),
        days: Number.parseInt(seenMatch[2], 10),
        dates: distinctDates,
      });
    }
  }

  return {
    exists: true,
    lines,
    maxLines: LESSONS_MAX_LINES,
    entries,
    titleCount,
    missingSeen: titleCount - entries.length,
    chronic: entries.filter((e) => e.days >= 3),
    acute: entries.filter((e) => e.count >= 3 && e.days < 3),
    watchlist: entries.filter((e) => e.days === 2 && e.count < 3),
  };
}

function analyzeHistory(commits) {
  const byType = {};
  const dates = new Set();
  for (const c of commits) {
    byType[c.type] = (byType[c.type] || 0) + 1;
    dates.add(c.date);
  }

  // Chronological order (oldest -> newest) for rework detection
  const chrono = [...commits].reverse();

  // 1. Same-scope rework clusters: fix(scope) following feat/fix/perf(scope) within 72h
  const reworkPairs = [];
  const lastByScope = new Map();
  for (const c of chrono) {
    if (!c.scope) continue;
    const prev = lastByScope.get(c.scope);
    if (
      c.type === 'fix' &&
      prev &&
      ['feat', 'fix', 'perf'].includes(prev.type) &&
      c.ts - prev.ts <= 72 * 3600
    ) {
      reworkPairs.push({
        scope: c.scope,
        prior: { sha: prev.sha, date: prev.date, subject: prev.subject },
        fix: { sha: c.sha, date: c.date, subject: c.subject },
        hoursApart: Math.max(0, Math.round(((c.ts - prev.ts) / 3600) * 10) / 10),
      });
    }
    if (['feat', 'fix', 'perf'].includes(c.type)) {
      lastByScope.set(c.scope, c);
    }
  }

  // 2. Files hit by 2+ fix commits (excluding mechanical boot.js & changelog/docs)
  const fixFileMap = new Map();
  for (const c of commits) {
    if (c.type !== 'fix') continue;
    for (const f of c.files) {
      if (f === 'app/payload/boot.js' || f.endsWith('.md')) continue;
      if (!fixFileMap.has(f)) fixFileMap.set(f, []);
      fixFileMap.get(f).push(c.sha);
    }
  }
  const fixHotspots = [...fixFileMap.entries()]
    .filter(([, shas]) => shas.length >= 2)
    .sort((a, b) => b[1].length - a[1].length)
    .map(([file, shas]) => ({ file, count: shas.length, shas }));

  // 3. Commits touching executable app/ code without explicit Not run / verification notes
  const missingVerification = [];
  const missingNotRun = [];
  for (const c of commits) {
    const appCodeFiles = c.files.filter(
      (f) => f.startsWith('app/') && !f.endsWith('.md') && f !== 'app/payload/boot.js',
    );
    if (appCodeFiles.length === 0) continue;
    const text = `${c.subject}\n${c.body}`;
    const hasNotRun = /\bnot\s*run\b|未验证|未运行/i.test(text);
    const hasAnyVerify =
      hasNotRun || /\b(?:check\.mjs|uitest-|suites?|asserts?|red\s*check|break\s*check|ran:|verified|passed|离线|活体)\b/i.test(text);
    if (!hasAnyVerify) {
      missingVerification.push({ sha: c.sha, date: c.date, subject: c.subject, files: appCodeFiles.length });
    } else if (!hasNotRun) {
      missingNotRun.push({ sha: c.sha, date: c.date, subject: c.subject, files: appCodeFiles.length });
    }
  }

  return {
    totalCommits: commits.length,
    activeDays: dates.size,
    byType,
    reworkPairs,
    fixHotspots,
    missingVerification,
    missingNotRun,
  };
}

const win = resolveWindow();
const commits = loadCommits(win.gitRangeArgs);
const history = analyzeHistory(commits);
const lessons = analyzeLessons();

if (AS_JSON) {
  console.log(JSON.stringify({ window: win.label, history, lessons }, null, 2));
  process.exit(0);
}

console.log(`# zcode-prism Retro Digest (${win.label})\n`);
console.log(
  `- Commits: **${history.totalCommits}** across **${history.activeDays}** day(s) (` +
    Object.entries(history.byType)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k}:${v}`)
      .join(', ') +
    ')',
);
console.log(
  `- LESSONS.md: **${lessons.lines} / ${lessons.maxLines} lines**, **${lessons.entries.length}** active lesson(s) ` +
    `(chronic promote-ready: ${lessons.chronic.length}, acute candidates: ${lessons.acute.length}, 2-day watchlist: ${lessons.watchlist.length})\n`,
);

console.log('## 1. Same-Scope Rework Candidates (<=72h)\n');
if (history.reworkPairs.length === 0) {
  console.log('- None detected in this window.\n');
} else {
  for (const p of history.reworkPairs) {
    console.log(`- **[${p.scope}]** (+${p.hoursApart}h) \`${p.prior.sha}\` ${p.prior.subject}`);
    console.log(`  ↳ \`${p.fix.sha}\` (${p.fix.date}) ${p.fix.subject}`);
  }
  console.log('');
}

console.log('## 2. Multi-Fix File Hotspots\n');
if (history.fixHotspots.length === 0) {
  console.log('- None detected in this window.\n');
} else {
  for (const h of history.fixHotspots.slice(0, 12)) {
    console.log(`- \`${h.file}\`: ${h.count} fix commits (${h.shas.join(', ')})`);
  }
  console.log('');
}

console.log('## 3. Verification / "Not run" Disclosure Audit (app/ changes)\n');
console.log(`- Missing **any** verification note in commit body: **${history.missingVerification.length}**`);
for (const m of history.missingVerification.slice(0, 10)) {
  console.log(`  - \`${m.sha}\` (${m.date}, ${m.files} files) ${m.subject}`);
}
if (history.missingVerification.length > 10) {
  console.log(`  - ... and ${history.missingVerification.length - 10} more`);
}
console.log(`- Has test mention but missing explicit **Not run** line: **${history.missingNotRun.length}**`);
for (const m of history.missingNotRun.slice(0, 10)) {
  console.log(`  - \`${m.sha}\` (${m.date}, ${m.files} files) ${m.subject}`);
}
if (history.missingNotRun.length > 10) {
  console.log(`  - ... and ${history.missingNotRun.length - 10} more`);
}
console.log('');

console.log('## 4. LESSONS.md Promotion Queue\n');
if (lessons.missingSeen > 0) {
  console.log(`- **${lessons.missingSeen} active lesson(s) have no parseable \`Seen N× / Dd (dates)\` line** (${lessons.entries.length} parsed / ${lessons.titleCount} titled) — the dual-axis format is required.`);
}
const malformed = lessons.entries.filter((e) => !(e.days >= 1 && e.days <= e.count && e.days === e.dates.length));
if (malformed.length > 0) {
  console.log(`- **MALFORMED \`Seen N× / Dd\` metadata** (D must equal the date list and stay <= N):`);
  for (const e of malformed) {
    console.log(`  - ${e.title} — Seen ${e.count}× / ${e.days}d (${e.dates.join(', ')})`);
  }
}
if (lessons.chronic.length === 0) {
  console.log('- Chronic promote-ready (`/ 3d` or more): none.');
} else {
  console.log('- **PROMOTE NOW (chronic: `D ≥ 3`)** — move to `AGENTS.md` or `static-ratchet-test.mjs` and remove from `LESSONS.md`:');
  for (const e of lessons.chronic) {
    console.log(`  - **${e.title}** — Seen ${e.count}× / ${e.days}d (${e.dates.join(', ')})`);
  }
}
if (lessons.acute.length > 0) {
  console.log('- Acute candidates (`N ≥ 3` but `D < 3` — same-day evidence, chronic line not reached; maintainer decides):');
  for (const e of lessons.acute) {
    console.log(`  - ${e.title} — Seen ${e.count}× / ${e.days}d (${e.dates.join(', ')})`);
  }
}
if (lessons.watchlist.length > 0) {
  console.log('- Watchlist (`/ 2d`, one more distinct day crosses the chronic line):');
  for (const e of lessons.watchlist) {
    console.log(`  - ${e.title} — Seen ${e.count}× / ${e.days}d (${e.dates.join(', ')})`);
  }
}
console.log('\n---');
console.log('Retro checklist: (1) review rework pairs & add/increment LESSONS.md entries (`Seen N× / Dd`, N counts hits, D counts distinct days); (2) promote every `/ 3d+` item and judge each acute candidate; (3) keep LESSONS.md <= 150 lines.');
