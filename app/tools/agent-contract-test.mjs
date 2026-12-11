#!/usr/bin/env node
// agent-contract-test.mjs — machine-enforces agent-facing invariants that used
// to exist only as prose in AGENTS.md. When a rule can be checked here, delete
// the prose and keep the assertion; add a detector self-test for every guard so
// a silently broken regex cannot report green.
//
// Usage: node app/tools/agent-contract-test.mjs
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO = join(TOOLS_DIR, '..', '..');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else {
    fail++;
    console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  }
}
const read = (rel) => readFileSync(join(REPO, rel), 'utf8');
const bytes = (rel) => Buffer.byteLength(readFileSync(join(REPO, rel)));

/* ---- detectors (pure; self-tested below) -------------------------------- */
function stripComments(src) {
  // Quote-aware: a URL's `//` inside a string is not a comment, while code
  // inside template literals is still scanned (fixtures live in templates).
  let out = '';
  let quote = null;
  let escaped = false;
  let block = false;
  let line = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    if (block) {
      if (c === '*' && n === '/') { block = false; i++; }
      continue;
    }
    if (line) {
      if (c === '\n') { line = false; out += c; }
      continue;
    }
    if (quote) {
      out += c;
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; out += c; continue; }
    if (c === '/' && n === '/') { line = true; i++; continue; }
    if (c === '/' && n === '*') { block = true; i++; continue; }
    out += c;
  }
  return out;
}

// A synthetic Escape event is the one live-host red line that can be detected
// from source shape. Comments that merely say "never Escape" must not trip it.
function syntheticEscapeHits(src) {
  const code = stripComments(src);
  const res = [];
  const patterns = [
    /new\s+KeyboardEvent\s*\([^)]*['"]Escape['"]/g,
    /\bkey\s*:\s*['"]Escape['"]/g,
    /\bcode\s*:\s*['"]Escape['"]/g,
    /dispatchKeyEvent\s*\([^)]*Escape/g,
  ];
  for (const re of patterns) for (const m of code.matchAll(re)) res.push(m[0].slice(0, 80));
  return res;
}

/* AGENTS §2 rule 7 ⑤ (live half): host data that was simply never there is a
 * precondition, not a regression. A hard `ok(false, …)` that follows a data wait is
 * only legitimate when the suite already read the host's structure and emitted a
 * declared skip *before* waiting — judging after the timeout would classify my own
 * call failure as the environment, which is exactly how a real regression disappears.
 * Measured on the v0.24.0 release run: a draft session booked 4/2/4 with two reds. */
function dataFailWithoutDeclaredGate(src) {
  const code = stripComments(src);
  const waits = [...code.matchAll(/\bwaitFor\s*\(/g)].map((m) => m.index);
  if (!waits.length) return [];
  const gate = /\b(?:skipDeclared|checkSkip|skip)\s*\(/g;
  const gates = [...code.matchAll(gate)].map((m) => m.index);
  const firstWait = waits[0];
  if (gates.some((i) => i < firstWait)) return [];
  return [...code.matchAll(/\bok\(false\s*,\s*(?:'([^']*)'|"([^"]*)"|`([^`]*)`)/g)]
    .filter((m) => m.index > firstWait)
    .map((m) => (m[1] ?? m[2] ?? m[3] ?? '').slice(0, 60));
}

function hardcodedPortHits(src, port = 9222) {
  const code = stripComments(src);
  const re = new RegExp(`\\b${port}\\b`, 'g');
  return [...code.matchAll(re)].map((m) => m[0]);
}

// Zero-dependency red line: app code may import only node: builtins, relative
// paths, or absolute paths. Bare package specifiers (including dynamic import
// and require) are third-party dependencies even without a manifest.
function bareImportHits(src) {
  const code = stripComments(src);
  const specifiers = [];
  for (const m of code.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g)) {
    specifiers.push(m[1]);
  }
  for (const m of code.matchAll(/\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    specifiers.push(m[1]);
  }
  return specifiers.filter((s) => !(s.startsWith('.') || s.startsWith('/') || s.startsWith('node:')));
}

const AGENT_RULE_SURFACES = [
  /(^|\/)\.cursor(rules)?(\/|$)/i,
  /(^|\/)\.cursorrules$/i,
  /(^|\/)\.windsurfrules$/i,
  /(^|\/)\.clinerules(\/|$)/i,
  /(^|\/)\.github\/copilot-instructions\.md$/i,
  /(^|\/)\.claude\/(settings|skills|commands|agents)(\/|$)/i,
  /(^|\/)skills\//i,
  /(^|\/)SKILL\.md$/i,
];

/* ---- 1. detector self-tests (a broken scanner must not report green) ---- */
console.log('agent contract:');
console.log('1. detector self-tests:');
{
  const escBad = `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }));`;
  const escComment = `// never dispatch Escape; outside pointerdown only\nconst s = 'Escape is banned';`;
  ok(syntheticEscapeHits(escBad).length === 3, 'Escape detector finds all three synthetic shapes (event + key + code)', syntheticEscapeHits(escBad));
  ok(syntheticEscapeHits(escComment).length === 0, 'Escape detector ignores comments and unrelated strings', syntheticEscapeHits(escComment));
  ok(syntheticEscapeHits(`dispatchKeyEvent({ type: 'keyDown', key: 'Enter' })`).length === 0, 'Escape detector does not flag Enter');

  ok(hardcodedPortHits(`const ws = 'ws://127.0.0.1:9222';`).length === 1, 'port detector finds a hardcoded 9222', hardcodedPortHits(`const ws = 'ws://127.0.0.1:9222';`));
  ok(hardcodedPortHits(`// old 9222 default is forbidden\nconst port = 0;`).length === 0, 'port detector ignores comments', hardcodedPortHits(`// old 9222 default is forbidden\nconst port = 0;`));

  const gateBad = `const t = await waitFor(() => ev('tx()'), 15000, 400);\nif (!t) ok(false, 'heading index reaches ready', t);`;
  ok(JSON.stringify(dataFailWithoutDeclaredGate(gateBad)) === JSON.stringify(['heading index reaches ready']),
    'precondition detector flags a hard fail booked behind a data wait', dataFailWithoutDeclaredGate(gateBad));
  const gateGood = `if (!sessOk) skipDeclared('index', 'declared: draft card');\nconst t = await waitFor(() => ev('tx()'), 15000, 400);\nif (!t && sessOk) ok(false, 'heading index reaches ready', t);`;
  ok(dataFailWithoutDeclaredGate(gateGood).length === 0,
    'a structural skip emitted before the wait clears the fail', dataFailWithoutDeclaredGate(gateGood));
  const gateLate = `const t = await waitFor(() => ev('tx()'), 15000, 400);\nskipDeclared('late', 'no rows');\nif (!t) ok(false, 'index ready', t);`;
  ok(dataFailWithoutDeclaredGate(gateLate).length === 1,
    'a gate judged after the wait does not clear the fail (the debt\'s named anti-pattern)',
    dataFailWithoutDeclaredGate(gateLate));
  ok(dataFailWithoutDeclaredGate(`ok(false, 'a contract code came back wrong', ct)`).length === 0,
    'a hard fail with no data wait is not a precondition miss', dataFailWithoutDeclaredGate(`ok(false, 'a contract code came back wrong', ct)`));
  ok(dataFailWithoutDeclaredGate(`// await waitFor(x) then ok(false, 'y')\nconst a = 1;`).length === 0,
    'the precondition detector ignores commented-out shapes', dataFailWithoutDeclaredGate(`// await waitFor(x) then ok(false, 'y')\nconst a = 1;`));

  ok(JSON.stringify(bareImportHits(`import x from 'lodash'`)) === JSON.stringify(['lodash']), 'bare-import detector catches a third-party static import', bareImportHits(`import x from 'lodash'`));
  ok(bareImportHits(`import fs from 'node:fs';\nimport a from './a.mjs';`).length === 0, 'bare-import detector allows node: and relative specifiers');
  ok(JSON.stringify(bareImportHits(`const p = await import('chalk')`)) === JSON.stringify(['chalk']), 'bare-import detector catches a dynamic import', bareImportHits(`const p = await import('chalk')`));
  ok(JSON.stringify(bareImportHits(`const x = require('left-pad')`)) === JSON.stringify(['left-pad']), 'bare-import detector catches require()', bareImportHits(`const x = require('left-pad')`));

  const ruleFiles = ['.cursor/rules/a.mdc', 'docs/x/skills/SKILL.md', 'CLAUDE.md', 'app/tools/AGENTS.md'];
  const flagged = ruleFiles.filter((f) => AGENT_RULE_SURFACES.some((re) => re.test(f)));
  ok(JSON.stringify(flagged) === JSON.stringify(['.cursor/rules/a.mdc', 'docs/x/skills/SKILL.md']), 'new-rule-surface detector flags cursor rules and SKILL.md, not the allowlisted docs', flagged);
}

/* ---- 2. live suites: no synthetic Escape, no fixed port, no red-on-absent-data ---- */
console.log('2. live-host write discipline:');
{
  const files = readdirSync(TOOLS_DIR)
    .filter((f) => /^(uitest-.*|probe.*)\.mjs$/.test(f))
    .map((f) => `app/tools/${f}`);
  ok(files.length >= 20, `live suite/probe files enumerated (${files.length})`, files.length);
  const escHits = [];
  const portHits = [];
  const gateHits = [];
  for (const f of files) {
    const src = read(f);
    for (const hit of syntheticEscapeHits(src)) escHits.push(`${f}: ${hit}`);
    for (const hit of hardcodedPortHits(src)) portHits.push(`${f}: ${hit}`);
    for (const hit of dataFailWithoutDeclaredGate(src)) gateHits.push(`${f}: ${hit}`);
  }
  ok(escHits.length === 0, 'no live suite/probe dispatches a synthetic Escape', escHits);
  ok(portHits.length === 0, 'no live suite/probe hardcodes port 9222 (use port=0)', portHits);
  ok(gateHits.length === 0,
    'no live suite books a missing host precondition as a product red (§2 rule 7 ⑤)', gateHits);
}

/* ---- 3. zero-dependency import graph ------------------------------------ */
console.log('3. zero-dependency import graph:');
{
  const files = [
    ...readdirSync(join(REPO, 'app')).filter((f) => f.endsWith('.mjs')).map((f) => `app/${f}`),
    ...readdirSync(join(REPO, 'app', 'tools')).filter((f) => f.endsWith('.mjs') && f !== 'agent-contract-test.mjs').map((f) => `app/tools/${f}`),
    ...readdirSync(join(REPO, 'app', 'payload', 'src')).filter((f) => f.endsWith('.js')).map((f) => `app/payload/src/${f}`),
    'app/payload/sandbox.js',
  ];
  const hits = [];
  for (const f of files) {
    for (const spec of bareImportHits(read(f))) hits.push(`${f}: ${spec}`);
  }
  ok(files.length >= 100, `app source files scanned (${files.length})`, files.length);
  ok(hits.length === 0, 'every app import is node:, relative or absolute (no bare package specifiers)', hits);
  const selfHeader = read('app/tools/agent-contract-test.mjs').split('/* ---- 1.')[0];
  ok(bareImportHits(selfHeader).length === 0, 'the scanner module itself imports only node:/relative', bareImportHits(selfHeader));
}

/* ---- 4. no new unstructured agent-rule surfaces -------------------------- */
console.log('4. agent-rule surface allowlist:');
{
  const tracked = execFileSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' })
    .trim().split('\n').filter(Boolean);
  const flagged = tracked.filter((f) => AGENT_RULE_SURFACES.some((re) => re.test(f)));
  ok(flagged.length === 0, 'no cursor/windsurf/cline/copilot rules, skills dirs or SKILL.md tracked', flagged);

  const agents = tracked.filter((f) => /(^|\/)AGENTS\.md$/.test(f)).sort();
  const expected = ['AGENTS.md', 'app/payload/AGENTS.md', 'app/tools/AGENTS.md'];
  ok(JSON.stringify(agents) === JSON.stringify(expected), 'AGENTS.md exists at exactly root + payload + tools', agents);

  const claudes = tracked.filter((f) => /(^|\/)CLAUDE\.md$/.test(f));
  ok(JSON.stringify(claudes) === JSON.stringify(['CLAUDE.md']), 'exactly one CLAUDE.md pointer', claudes);
}

/* ---- 5. instruction context budget (ratchet: shrink, never regrow) ------ */
console.log('5. instruction context budget:');
{
  const budget = [
    ['AGENTS.md', 9 * 1024],
    ['CLAUDE.md', 512],
    ['app/payload/AGENTS.md', 7 * 1024],
    ['app/tools/AGENTS.md', 32 * 1024],
  ];
  for (const [rel, max] of budget) {
    const n = bytes(rel);
    ok(n <= max, `${rel} is ${n}B <= ${max}B`, n);
  }
  const lessons = read('LESSONS.md');
  const lines = lessons.split(/\r?\n/).length - (lessons.endsWith('\n') ? 1 : 0);
  ok(lines <= 150, `LESSONS.md is ${lines} lines <= 150`, lines);
}

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
