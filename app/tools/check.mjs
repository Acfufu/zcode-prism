#!/usr/bin/env node
// check.mjs — unified zero-dependency offline verification runner for zcode-prism.
// Single source of truth for offline test suites shared by local development,
// pre-commit hooks, AI agents, and GitHub Actions CI (.github/workflows/ci.yml).
//
// Modes:
//   node app/tools/check.mjs                  # full local offline check for current OS
//   node app/tools/check.mjs --fast           # sub-second gate: syntax + orphan check + build + ratchet
//   node app/tools/check.mjs --ci             # auto CI mode (--ci-linux on Linux, --ci-macos on macOS)
//   node app/tools/check.mjs --ci-linux       # Linux Fast Path CI (JS syntax + 31 cross-platform suites)
//   node app/tools/check.mjs --ci-macos       # macOS Guard CI (zsh -n + 2 macOS native suites)
//   node app/tools/check.mjs --suite a,b      # run specific suite(s) by id or filename
//   node app/tools/check.mjs --list           # print registered suite manifest and exit
//   node app/tools/check.mjs --bail           # stop on first failure
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const APP_DIR = dirname(TOOLS_DIR);
const REPO_ROOT = dirname(APP_DIR);

/**
 * Explicit ordered manifest of ALL offline `*-test.mjs` suites in `app/tools/`.
 * Adding a new `*-test.mjs` without registering it here fails the orphan guard.
 *
 * platform:
 *   - 'all'         : runs in `linux-fast` CI and locally on all OSes
 *   - 'macos'       : runs in `macos-guard` CI and locally on macOS
 *   - 'local-macos' : runs locally on macOS only (MediaRecorder proprietary codecs absent from Linux CI Chromium)
 */
export const SUITES = [
  { id: 'payload-build',   file: 'payload-build-test.mjs',   platform: 'all',         fast: true,  label: 'Payload build freshness & modularity ratchet' },
  { id: 'static-ratchet',  file: 'static-ratchet-test.mjs',  platform: 'all',         fast: true,  label: 'Static architecture, color & version ratchet' },
  { id: 'data-plane',      file: 'data-plane-test.mjs',      platform: 'all',         fast: false, label: 'Data plane (SQLite / WAL / speed / region)' },
  { id: 'session-catalog', file: 'session-catalog-test.mjs', platform: 'all',         fast: false, label: 'Session catalog lanes + swarm (3/5) + TPS dashboard' },
  { id: 'config-bridge',   file: 'config-bridge-test.mjs',   platform: 'all',         fast: true,  label: 'Settings ↔ config.json bridge validator (pure Node)' },
  { id: 'linux-runtime',   file: 'linux-runtime-test.mjs',   platform: 'all',         fast: true,  label: 'Linux runtime (platform paths / /proc ownership / install scripts)' },
  { id: 'omni-gateway',    file: 'omni-gateway-test.mjs',    platform: 'all',         fast: false, label: 'Omni streaming gateway & security vetting' },
  { id: 'omni-linkify',    file: 'omni-linkify-test.mjs',    platform: 'all',         fast: false, label: 'Omni chat linkifier token recognition (ext whitelist gate)' },
  { id: 'thought-gateway', file: 'thought-gateway-test.mjs', platform: 'all',         fast: false, label: 'Thought subtitle translation gateway' },
  { id: 'sandbox',         file: 'sandbox-test.mjs',         platform: 'all',         fast: false, label: 'MCP iframe sandbox injection (OOPIF)' },
  { id: 'window-filter',   file: 'window-filter-test.mjs',   platform: 'all',         fast: false, label: 'Auxiliary window filtering & cleanup' },
  { id: 'persist-orphan',  file: 'persist-orphan-test.mjs',  platform: 'all',         fast: false, label: 'Persist-script orphan neutralization & GC' },
  { id: 'session-follow',  file: 'session-follow-test.mjs',  platform: 'all',         fast: false, label: 'Session-following vial & outline identity' },
  { id: 'hud-i18n-quota',  file: 'hud-i18n-quota-test.mjs',  platform: 'all',         fast: false, label: 'HUD bilingual i18n, quota mode & reset tip' },
  { id: 'hud-layer',       file: 'hud-layer-test.mjs',       platform: 'all',         fast: false, label: 'HUD floating-layer z-index switch' },
  { id: 'custom-css',      file: 'custom-css-test.mjs',      platform: 'all',         fast: false, label: 'User custom.css TOCTOU & hot-reload' },
  { id: 'phase-c-ui',      file: 'phase-c-ui-test.mjs',      platform: 'all',         fast: false, label: 'Phase C UI (draft guard / beam / unread)' },
  { id: 'cursor-rim',      file: 'cursor-rim-test.mjs',      platform: 'all',         fast: false, label: 'Composer cursor-following prism rim' },
  { id: 'view-gate',       file: 'view-gate-test.mjs',       platform: 'all',         fast: false, label: 'Host view gate (settings/automations overlay residue)' },
  { id: 'settings-center',    file: 'settings-center-test.mjs',    platform: 'all',         fast: false, label: 'Settings center (tabs/presets/dim/export-import/reset)' },
  { id: 'perf-diag',          file: 'perf-diag-test.mjs',          platform: 'all',         fast: false, label: 'Render-perf checkup sub-card (0-cost standby → armed 10s burst → attribution → zero residue)' },
  { id: 'fonts',              file: 'fonts-test.mjs',              platform: 'all',         fast: false, label: 'Font override axes (sanitize / html:root style / computed fonts)' },
  { id: 'thought-diagnostics', file: 'thought-diagnostics-test.mjs', platform: 'all',       fast: false, label: 'Thought subtitle channel diagnostics sub-card (probe/stats/zero-leak)' },
  { id: 'thought-trigger',     file: 'thought-trigger-test.mjs',     platform: 'all',       fast: false, label: 'Thought subtitle trigger dual axis (stream/expand buffer, 64KB tail, hot switch)' },
  { id: 'motion-axis',        file: 'motion-axis-test.mjs',        platform: 'all',         fast: false, label: 'P2 motion level & optical intensity axes (beam/rim/vial parking)' },
  { id: 'aura',               file: 'aura-test.mjs',               platform: 'all',         fast: false, label: 'Composer persistent under-glow (C-case alpha budget & lifecycle)' },
  { id: 'subagent-telemetry', file: 'subagent-telemetry-test.mjs', platform: 'all',         fast: false, label: 'Subagent telemetry card (Option C), quota forecast & HUD today' },
  { id: 'ctx-audit',          file: 'ctx-audit-test.mjs',          platform: 'all',         fast: false, label: 'P1 context audit breakdown & stacked tool-waste/injection card' },
  { id: 'ctx-ledger',         file: 'ctx-ledger-test.mjs',         platform: 'all',         fast: false, label: 'P2 Omni /context inspector, ledger engine & diff explorer' },
  { id: 'third-party-provider', file: 'third-party-provider-test.mjs', platform: 'all',     fast: false, label: 'Third-party provider B+ fusion & floating bg-quota card' },
  { id: 'outline-virtual',    file: 'outline-virtual-test.mjs',    platform: 'all',         fast: false, label: 'Outline virtual-scroll breakthrough' },
  { id: 'launcher',        file: 'launcher-test.mjs',        platform: 'macos',       fast: false, label: 'macOS launcher wrapper & safe uninstall' },
  { id: 'relaunch-guard',  file: 'relaunch-guard-test.mjs',  platform: 'macos',       fast: false, label: 'macOS relaunch guard (lsof/ps/osascript)' },
  { id: 'omni-viewer',     file: 'omni-viewer-test.mjs',     platform: 'local-macos', fast: false, label: 'Omni viewer media/font/sandbox (local macOS)' },
];

const ZSH_SCRIPTS = ['app/prismctl', 'app/install.sh', 'app/uninstall.sh'];
const LINUX_SHELL_SCRIPTS = ['app/install-linux.sh', 'app/prismctl-linux', 'app/uninstall-linux.sh'];
const LINUX_SH_SCRIPTS = ['app/daemon-linux.sh'];
const IS_GHA = process.env.GITHUB_ACTIONS === 'true';

function groupStart(title) {
  if (IS_GHA) console.log(`::group::${title}`);
  else console.log(`\n=== ${title} ===`);
}

function groupEnd() {
  if (IS_GHA) console.log('::endgroup::');
}

function walkMjs(dir, out = []) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'evidence' || ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
    const full = join(dir, ent.name);
    if (ent.isDirectory()) walkMjs(full, out);
    else if (ent.isFile() && ent.name.endsWith('.mjs')) out.push(full);
  }
  return out;
}

function checkManifestOrphans() {
  const t0 = Date.now();
  const onDisk = readdirSync(TOOLS_DIR)
    .filter((f) => f.endsWith('-test.mjs'))
    .sort();
  const listed = SUITES.map((s) => s.file);
  const listedSet = new Set(listed);
  const idSet = new Set(SUITES.map((s) => s.id));

  const orphans = onDisk.filter((f) => !listedSet.has(f));
  const missing = listed.filter((f) => !existsSync(join(TOOLS_DIR, f)));
  const dupIds = idSet.size !== SUITES.length;
  const dupFiles = listedSet.size !== SUITES.length;

  const ok = orphans.length === 0 && missing.length === 0 && !dupIds && !dupFiles;
  groupStart('Offline suite manifest integrity');
  if (ok) {
    console.log(`  PASS all ${onDisk.length} *-test.mjs files are registered in check.mjs SUITES (no orphans/missing/duplicates)`);
  } else {
    if (orphans.length) console.error(`  FAIL unregistered *-test.mjs orphan(s): ${orphans.join(', ')} — add them to app/tools/check.mjs SUITES`);
    if (missing.length) console.error(`  FAIL missing suite file(s): ${missing.join(', ')}`);
    if (dupIds) console.error('  FAIL duplicate suite id in check.mjs SUITES');
    if (dupFiles) console.error('  FAIL duplicate suite file in check.mjs SUITES');
  }
  groupEnd();
  return { id: 'manifest-integrity', ok, ms: Date.now() - t0 };
}

function checkJsSyntax() {
  const t0 = Date.now();
  const files = [
    ...walkMjs(join(REPO_ROOT, 'app')),
    ...(existsSync(join(REPO_ROOT, 'poc')) ? walkMjs(join(REPO_ROOT, 'poc')) : []),
    join(APP_DIR, 'payload', 'boot.js'),
    join(APP_DIR, 'payload', 'sandbox.js'),
  ].sort();

  groupStart(`JS syntax check (${files.length} files)`);
  let bad = 0;
  for (const f of files) {
    const res = spawnSync(process.execPath, ['--check', f], { cwd: REPO_ROOT, encoding: 'utf8' });
    if (res.status !== 0) {
      bad++;
      console.error(`  FAIL ${relative(REPO_ROOT, f)}`);
      if (res.stderr) console.error(res.stderr.trim());
    }
  }
  if (bad === 0) console.log(`  PASS node --check ok for all ${files.length} JS/MJS sources`);
  groupEnd();
  return { id: 'js-syntax', ok: bad === 0, ms: Date.now() - t0 };
}

function checkShellSyntax() {
  const t0 = Date.now();
  groupStart('Shell & hook syntax check');
  let bad = 0;
  const zshProbe = spawnSync('zsh', ['--version'], { encoding: 'utf8' });
  if (zshProbe.status === 0) {
    const res = spawnSync('zsh', ['-n', ...ZSH_SCRIPTS], { cwd: REPO_ROOT, encoding: 'utf8' });
    if (res.status !== 0) {
      bad++;
      console.error('  FAIL zsh -n failed');
      if (res.stderr) console.error(res.stderr.trim());
    } else {
      console.log(`  PASS zsh -n ok (${ZSH_SCRIPTS.join(', ')})`);
    }
  } else if (process.platform === 'darwin') {
    bad++;
    console.error('  FAIL zsh not found on macOS');
  } else {
    console.log('  SKIP zsh -n (zsh not installed on this runner)');
  }

  const hookPath = join(REPO_ROOT, '.githooks', 'pre-commit');
  if (existsSync(hookPath)) {
    const shRes = spawnSync('sh', ['-n', hookPath], { cwd: REPO_ROOT, encoding: 'utf8' });
    if (shRes.status !== 0) {
      bad++;
      console.error('  FAIL sh -n .githooks/pre-commit');
      if (shRes.stderr) console.error(shRes.stderr.trim());
    } else {
      console.log('  PASS sh -n ok (.githooks/pre-commit)');
    }
  }
  groupEnd();
  return { id: 'shell-syntax', ok: bad === 0, ms: Date.now() - t0 };
}

function checkLinuxShellSyntax() {
  const t0 = Date.now();
  groupStart('Linux control script syntax check');
  let bad = 0;
  const bashProbe = spawnSync('bash', ['--version'], { encoding: 'utf8' });
  if (bashProbe.status === 0) {
    const res = spawnSync('bash', ['-n', ...LINUX_SHELL_SCRIPTS], { cwd: REPO_ROOT, encoding: 'utf8' });
    if (res.status !== 0) {
      bad++;
      console.error('  FAIL bash -n failed');
      if (res.stderr) console.error(res.stderr.trim());
    } else {
      console.log(`  PASS bash -n ok (${LINUX_SHELL_SCRIPTS.join(', ')})`);
    }
    const shRes = spawnSync('sh', ['-n', ...LINUX_SH_SCRIPTS], { cwd: REPO_ROOT, encoding: 'utf8' });
    if (shRes.status !== 0) {
      bad++;
      console.error('  FAIL sh -n failed');
      if (shRes.stderr) console.error(shRes.stderr.trim());
    } else {
      console.log(`  PASS sh -n ok (${LINUX_SH_SCRIPTS.join(', ')})`);
    }
  } else {
    console.log('  SKIP bash -n (bash not installed on this runner)');
  }
  groupEnd();
  return { id: 'linux-shell-syntax', ok: bad === 0, ms: Date.now() - t0 };
}

function runSuite(suite, extraEnv = {}) {
  const t0 = Date.now();
  const fullPath = join(TOOLS_DIR, suite.file);
  groupStart(`${suite.id} — ${suite.label}`);
  const res = spawnSync(process.execPath, [fullPath], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
  const ok = res.status === 0;
  const ms = Date.now() - t0;
  if (!ok) {
    console.error(`  FAIL ${suite.id} exited with code ${res.status ?? res.signal} (${ms}ms)`);
  }
  groupEnd();
  return { id: suite.id, ok, ms };
}

function parseArgs(argv) {
  const opts = {
    fast: false,
    ci: false,
    ciLinux: false,
    ciMacos: false,
    list: false,
    bail: false,
    suites: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fast') opts.fast = true;
    else if (a === '--ci') opts.ci = true;
    else if (a === '--ci-linux') opts.ciLinux = true;
    else if (a === '--ci-macos') opts.ciMacos = true;
    else if (a === '--list') opts.list = true;
    else if (a === '--bail') opts.bail = true;
    else if (a === '--suite' && argv[i + 1]) {
      opts.suites = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (a.startsWith('--suite=')) {
      opts.suites = a.slice('--suite='.length).split(',').map((s) => s.trim()).filter(Boolean);
    } else if (a === '-h' || a === '--help') {
      const allCount = SUITES.filter((s) => s.platform === 'all').length;
      const macosCount = SUITES.filter((s) => s.platform === 'macos').length;
      console.log([
        'Usage: node app/tools/check.mjs [options]',
        '  (default)        Run full local offline suites for current OS + syntax + orphan check',
        '  --fast           Run sub-second gate (syntax + orphan check + payload-build + static-ratchet)',
        '  --ci             Auto-select --ci-linux (Linux) or --ci-macos (macOS) with CI=true',
        `  --ci-linux       Run Linux CI job (JS syntax + orphan check + ${allCount} cross-platform suites)`,
        `  --ci-macos       Run macOS CI job (shell syntax + orphan check + ${macosCount} macOS native suites)`,
        '  --suite a,b      Run specific suite(s) by id or filename',
        '  --list           Print all registered suites',
        '  --bail           Stop on first failure',
      ].join('\n'));
      process.exit(0);
    } else {
      console.error(`Unknown option: ${a} (use --help)`);
      process.exit(2);
    }
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.list) {
    const idW = Math.max(...SUITES.map((s) => s.id.length));
    const platW = Math.max(...SUITES.map((s) => s.platform.length));
    for (const s of SUITES) {
      const tag = s.fast ? '[fast]' : '      ';
      console.log(`  ${s.id.padEnd(idW)}  ${s.platform.padEnd(platW)}  ${tag}  ${s.file} — ${s.label}`);
    }
    return;
  }

  let ciLinux = opts.ciLinux;
  let ciMacos = opts.ciMacos;
  if (opts.ci && !ciLinux && !ciMacos) {
    if (process.platform === 'darwin') ciMacos = true;
    else ciLinux = true;
  }

  const results = [];
  const record = (r) => {
    results.push(r);
    if (!r.ok && opts.bail) finish(results);
  };

  if (opts.suites) {
    const selected = [];
    for (const key of opts.suites) {
      const hit = SUITES.find((s) => s.id === key || s.file === key);
      if (!hit) {
        console.error(`Unknown suite "${key}". Run \`node app/tools/check.mjs --list\` to see valid ids.`);
        process.exit(2);
      }
      selected.push(hit);
    }
    for (const s of selected) record(runSuite(s));
    finish(results);
    return;
  }

  record(checkManifestOrphans());

  if (ciMacos) {
    record(checkShellSyntax());
    record(checkLinuxShellSyntax());
    for (const s of SUITES.filter((x) => x.platform === 'macos')) {
      record(runSuite(s, { CI: 'true' }));
    }
    finish(results);
    return;
  }

  if (ciLinux) {
    record(checkJsSyntax());
    record(checkLinuxShellSyntax());
    for (const s of SUITES.filter((x) => x.platform === 'all')) {
      record(runSuite(s, { CI: 'true' }));
    }
    finish(results);
    return;
  }

  // Local modes: --fast or default (full local)
  record(checkJsSyntax());
  if (process.platform === 'darwin') record(checkShellSyntax());
  record(checkLinuxShellSyntax());

  const selected = opts.fast
    ? SUITES.filter((s) => s.fast)
    : SUITES.filter((s) => s.platform === 'all' || (process.platform === 'darwin' && (s.platform === 'macos' || s.platform === 'local-macos')));

  for (const s of selected) record(runSuite(s));
  finish(results);
}

function finish(results) {
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const totalMs = results.reduce((sum, r) => sum + r.ms, 0);
  const w = Math.max(...results.map((r) => r.id.length));

  console.log('\n--- Summary ---');
  for (const r of results) {
    const status = r.ok ? 'PASS' : 'FAIL';
    console.log(`  ${status}  ${r.id.padEnd(w)}  ${(r.ms / 1000).toFixed(2)}s`);
  }
  console.log(`\n${passed}/${results.length} passed, ${failed} failed (${(totalMs / 1000).toFixed(2)}s)`);
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
