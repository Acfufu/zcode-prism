#!/usr/bin/env node
// payload-build-test.mjs — Q6 modular-split guard suite (v0.16.0).
// Pure Node standard library; zero browser / ZCode process dependency.
//
// Guards the src/ → boot.js assembly contract (app/payload/build.mjs):
//   1. Manifest integrity: src/ on-disk files == MODULES exactly (no
//      missing, no orphans, no duplicates); every module ends with '\n'
//      so seams never glue lines together.
//   2. Freshness: committed payload/boot.js is byte-identical to
//      concat(MODULES) — boot.js is a build artifact, hand edits are drift.
//   3. Injection contract invariants on the bundle:
//        • `var PRISM_HASH = '';` occurs exactly once (daemon string-replace)
//        • PRISM_VERSION is SemVer and declared before the first
//          `if (window.__zprism)` entry guard (mirrors static-ratchet)
//        • deferred-boot wrapper (`var zpBootMain`) + DOMContentLoaded
//          epilogue present (mirrors static-ratchet 3a)
//        • bundle compiles as a script (vm.Script)
//   4. Modularity ratchet: no single module exceeds 1200 lines (split at
//      the next section banner instead of growing a new monolith).
//   5. Builder CLI: `node app/payload/build.mjs --check` exits 0 on a
//      fresh tree and 1 on a polluted one (writes only to a temp clone).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { buildBundle, MODULES, readModules } from '../payload/build.mjs';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const APP_DIR = dirname(TOOLS_DIR);
const REPO_ROOT = dirname(APP_DIR);
const BOOT_PATH = join(APP_DIR, 'payload', 'boot.js');
const BUILD_PATH = join(APP_DIR, 'payload', 'build.mjs');

let pass = 0;
let fail = 0;
function ok(cond, label, extra) {
  if (cond) {
    pass++;
    console.log(`  PASS ${label}`);
  } else {
    fail++;
    console.log(`  FAIL ${label}${extra !== undefined ? ' :: ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''}`);
  }
}

/* ==== 1. manifest integrity =============================================== */
console.log('1. src/ manifest integrity:');
{
  const present = readdirSync(join(APP_DIR, 'payload', 'src')).filter((f) => f.endsWith('.js')).sort();
  const manifestSorted = [...MODULES].sort();
  ok(
    present.length === MODULES.length && JSON.stringify(present) === JSON.stringify(manifestSorted),
    `src/ files on disk (${present.length}) match MODULES manifest exactly (no missing/orphan)`,
    { onDisk: present.filter((f) => !MODULES.includes(f)), inManifest: MODULES.filter((f) => !present.includes(f)) },
  );
  ok(new Set(MODULES).size === MODULES.length, `MODULES lists ${MODULES.length} unique entries (no duplicates)`);
  ok(
    MODULES.every((f, i) => i === 0 || MODULES[i - 1] < f),
    'MODULES manifest is explicitly ordered (strictly ascending, zero-padded)',
  );

  let mods;
  let readErr = null;
  try { mods = readModules(); } catch (e) { readErr = e; }
  ok(readErr === null && mods.length === MODULES.length, 'readModules() resolves without manifest mismatch', readErr?.message);
  const unterminated = (mods || []).filter((m) => !m.text.endsWith('\n'));
  ok(unterminated.length === 0, 'every module file ends with \\n (seams never glue lines)', unterminated.map((m) => m.name));
}

/* ==== 2. freshness ======================================================== */
console.log('2. bundle freshness:');
{
  const { bundle } = buildBundle();
  let onDisk = null;
  try { onDisk = readFileSync(BOOT_PATH, 'utf8'); } catch {}
  ok(onDisk === bundle, 'payload/boot.js is byte-identical to concat(src/)', onDisk === null ? 'boot.js missing' : `drift ${onDisk.length} vs ${bundle.length} bytes`);
}

/* ==== 3. injection contract invariants ==================================== */
console.log('3. injection contract invariants (bundle):');
{
  const { bundle } = buildBundle();

  const hashSlots = bundle.split("var PRISM_HASH = '';").length - 1;
  ok(hashSlots === 1, "`var PRISM_HASH = '';` occurs exactly once (daemon replace slot)", hashSlots);

  /* A live suite that eval()s the un-stamped bundle leaves __zprism.hash null,
   * so the running daemon sees a generation mismatch on every tick and re-mounts
   * the payload around it (measured 2026-12-08: one re-injection every 3s while
   * uitest-v07 ran, which wiped fixtures mid-assertion and tripped the v21/v22
   * generation pin). The injection helper is named per suite (`ev`, `evAlive`,
   * `evalJson`), so match any call that takes BOOT. */
  {
    const unstamped = readdirSync(TOOLS_DIR)
      .filter((f) => /^uitest-.*\.mjs$/.test(f))
      .filter((f) => {
        const src = readFileSync(join(TOOLS_DIR, f), 'utf8');
        // the injection helper is named per suite (`ev`, `sev`, `evAlive`,
        // `evalJson`), so match any call that takes a bundle identifier
        const rawInject = /\b\w*[eE]v\w*\(\s*(BOOT|SANDBOX)\b/.test(src);
        return rawInject && !src.includes('boot-stamp.mjs');
      });
    ok(unstamped.length === 0, 'live suites inject a hash-stamped bundle (boot-stamp.mjs)', unstamped.join(', '));
  }

  const semverRe = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
  const ver = (bundle.match(/var PRISM_VERSION = '([^']+)'/) || [])[1] || null;
  ok(Boolean(ver && semverRe.test(ver)), `PRISM_VERSION is valid SemVer (${ver})`);
  const verIdx = bundle.indexOf(`var PRISM_VERSION = '${ver}'`);
  const guardIdx = bundle.indexOf('if (window.__zprism)');
  ok(verIdx >= 0 && guardIdx > verIdx, 'PRISM_VERSION declared before first window.__zprism entry guard');

  ok(Boolean(/var zpBootMain = function \(\) \{/.exec(bundle)), 'deferred-boot wrapper (var zpBootMain) present');
  ok(
    /if\s*\(\s*document\.readyState\s*===\s*'loading'\s*\)\s*\{\s*document\.addEventListener\(\s*'DOMContentLoaded'\s*,\s*zpBootMain\s*\)\s*;\s*\}\s*else\s*\{\s*zpBootMain\(\)\s*;\s*\}/.test(bundle),
    'DOMContentLoaded deferral epilogue present (document-start purity contract)',
  );

  let scriptErr = null;
  try { new vm.Script(bundle, { filename: 'boot.js' }); } catch (e) { scriptErr = e; }
  ok(scriptErr === null, 'bundle compiles as a script (vm.Script)', scriptErr?.message);
}

/* ==== 4. modularity ratchet ============================================== */
console.log('4. modularity ratchet:');
{
  const MAX_MODULE_LINES = 1200;
  const mods = readModules();
  const oversize = mods.filter((m) => m.lines > MAX_MODULE_LINES);
  const width = Math.max(...mods.map((m) => m.name.length));
  for (const m of mods) console.log(`    ${m.name.padEnd(width)}  ${String(m.lines).padStart(5)} lines`);
  ok(oversize.length === 0, `no module exceeds ${MAX_MODULE_LINES} lines`, oversize.map((m) => `${m.name}=${m.lines}`));
  const total = mods.reduce((n, m) => n + m.lines, 0);
  console.log(`    total: ${total} lines across ${mods.length} modules`);
}

/* ==== 5. builder CLI contract ============================================ */
console.log('5. builder CLI (--check fresh & stale):');
{
  const fresh = spawnSync(process.execPath, [BUILD_PATH, '--check'], { cwd: REPO_ROOT, encoding: 'utf8' });
  ok(fresh.status === 0, '`build.mjs --check` exits 0 on a fresh tree', (fresh.stderr || fresh.stdout || '').trim());

  // Stale detection in a throwaway clone: perturb a module copy, expect exit 1.
  const dir = mkdtempSync(join(tmpdir(), 'zprism-build-'));
  try {
    mkdirSync(join(dir, 'app', 'payload', 'src'), { recursive: true });
    const srcDir = join(APP_DIR, 'payload', 'src');
    for (const f of readdirSync(srcDir)) copyFileSync(join(srcDir, f), join(dir, 'app', 'payload', 'src', f));
    copyFileSync(BOOT_PATH, join(dir, 'app', 'payload', 'boot.js'));
    copyFileSync(BUILD_PATH, join(dir, 'app', 'payload', 'build.mjs'));
    const victim = join(dir, 'app', 'payload', 'src', '02-state.js');
    writeFileSync(victim, readFileSync(victim, 'utf8') + '\n// drift probe\n', 'utf8');
    const stale = spawnSync(process.execPath, [join(dir, 'app', 'payload', 'build.mjs'), '--check'], { cwd: dir, encoding: 'utf8' });
    ok(stale.status === 1, '`build.mjs --check` exits 1 when src/ drifts from boot.js', `status=${stale.status}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
