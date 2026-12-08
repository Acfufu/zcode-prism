#!/usr/bin/env node
// user-artifact-test.mjs — locks the user release artifact contract:
// app/release-manifest.txt is the truth source, must equal the real ESM
// import closure of daemon.mjs, must never leak per-machine / dev / GPL
// upstream paths, and the packager must stage exactly one flat tree per
// platform whose archives verify against SHA256SUMS.
// Usage: node app/tools/user-artifact-test.mjs
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const TOOLS = dirname(fileURLToPath(import.meta.url));
const REPO = join(TOOLS, '..', '..');
const APP = join(REPO, 'app');
const MANIFEST = join(APP, 'release-manifest.txt');
const PACKAGER = join(TOOLS, 'package-user.mjs');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}

function readManifest() {
  const rows = [];
  for (const raw of readFileSync(MANIFEST, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(\S+)\s+(\S+)$/.exec(line);
    if (!m) throw new Error(`malformed line: ${raw}`);
    rows.push({ group: m[1], rel: m[2] });
  }
  return rows;
}

console.log('user artifact contract:');

/* ---- 1. manifest shape & hygiene -------------------------------------- */
console.log('1. manifest shape & hygiene:');
const rows = readManifest();
{
  const groups = new Set(rows.map((r) => r.group));
  ok(groups.size > 0 && [...groups].every((g) => ['common', 'docs', 'macos', 'linux', 'windows'].includes(g)),
    'every group is one of common/docs/macos/linux/windows', [...groups]);
  ok(new Set(rows.map((r) => r.rel)).size === rows.length, 'no duplicate paths');
  const missing = rows.map((r) => r.rel).filter((rel) => !existsSync(join(REPO, rel)));
  ok(missing.length === 0, 'every listed path exists on disk', missing);
  const forbidden = rows.filter(({ rel }) =>
    /(^|\/)(config\.json|package\.json|node_modules|evidence)(\/|$)/.test(rel) ||
    /^reference\//.test(rel) || /^poc\//.test(rel) || /^app\/tools\//.test(rel) ||
    /^app\/payload\/(src|build\.mjs)/.test(rel) || rel.startsWith('.'));
  ok(forbidden.length === 0, 'no per-machine / dev-only / GPL-upstream paths in the closure', forbidden.map((f) => f.rel));
}

/* ---- 2. closure equals the real daemon import graph -------------------- */
console.log('2. runtime closure (daemon.mjs import graph):');
{
  const closure = new Set();
  const queue = ['daemon.mjs', 'doctor.mjs'];
  while (queue.length) {
    const name = queue.pop();
    if (closure.has(name)) continue;
    closure.add(name);
    const src = readFileSync(join(APP, name), 'utf8');
    for (const m of src.matchAll(/from\s+'(\.\/[^']+)'/g)) queue.push(m[1].slice(2));
    for (const m of src.matchAll(/import\((?:pathToFileURL\()?\s*path\.join\(APP_DIR,\s*'([^']+)'\)/g)) queue.push(m[1]);
  }
  const declared = new Set(rows.filter((r) => r.group === 'common' && r.rel.endsWith('.mjs'))
    .map((r) => r.rel.replace(/^app\//, '')));
  const eq = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
  ok(eq(closure, declared), 'manifest common .mjs set == static+dynamic import closure of the entry points (daemon+doctor)',
    { onlyClosure: [...closure].filter((x) => !declared.has(x)), onlyManifest: [...declared].filter((x) => !closure.has(x)) });
  const onDisk = new Set(readdirSync(APP).filter((f) => f.endsWith('.mjs')));
  ok(eq(onDisk, closure), 'every app/*.mjs module is reachable from an entry point (no unlisted runtime file)',
    { unlisted: [...onDisk].filter((x) => !closure.has(x)), phantom: [...closure].filter((x) => !onDisk.has(x)) });
  const payload = new Set(rows.filter((r) => r.group === 'common').map((r) => r.rel));
  ok(payload.has('app/payload/boot.js') && payload.has('app/payload/sandbox.js') && payload.has('app/config.default.json'),
    'built payload (boot.js/sandbox.js) and config.default.json ship with every platform');
}

/* ---- 3. platform script partition & shipped docs ----------------------- */
console.log('3. platform script partition & shipped docs:');
{
  const scriptRows = rows.filter((r) => /\.(sh|ps1)$/.test(r.rel) || /(^|\/)prismctl(-linux)?$/.test(r.rel));
  const byGroup = {};
  for (const r of scriptRows) byGroup[r.group] = (byGroup[r.group] || 0) + 1;
  ok(!byGroup.common && !byGroup.docs, 'every control script belongs to exactly one platform group', byGroup);
  const topScripts = readdirSync(APP).filter((f) => /\.(sh|ps1)$/.test(f) || /^prismctl(-linux)?$/.test(f));
  const declaredScripts = scriptRows.map((r) => r.rel.replace(/^app\//, '')).sort();
  ok(topScripts.sort().join() === declaredScripts.join(), 'app/ top-level control scripts == manifest platform scripts',
    { onDisk: topScripts, declared: declaredScripts });
  const docs = new Set(rows.filter((r) => r.group === 'docs').map((r) => r.rel));
  ok(['INSTALL.md', 'AGENT-INSTALL.md', 'LICENSE', 'NOTICE'].every((d) => docs.has(d)),
    'INSTALL.md + AGENT-INSTALL.md + LICENSE + NOTICE ride in every artifact', [...docs]);
}

/* ---- 4. packager dry-run plan ------------------------------------------ */
console.log('4. packager dry-run plan:');
{
  const repoVersion = (/PRISM_VERSION\s*=\s*'([0-9]+\.[0-9]+\.[0-9]+)'/
    .exec(readFileSync(join(APP, 'payload', 'src', '00-header.js'), 'utf8')) || [])[1];
  const r = spawnSync(process.execPath, [PACKAGER, '--platform', 'all', '--dry-run'], { encoding: 'utf8' });
  let plan = null;
  try { plan = JSON.parse(r.stdout); } catch { /* asserted below */ }
  ok(r.status === 0 && plan && plan.version === repoVersion, 'dry-run exits 0 with the PRISM_VERSION read from 00-header.js', r.stderr || r.stdout?.slice(0, 200));
  if (plan) {
    const mac = plan.plans.macos, linux = plan.plans.linux, win = plan.plans.windows;
    const foreign = (list, bad) => bad.every((f) => !list.includes(f));
    ok(mac.includes('daemon.mjs') && mac.includes('payload/boot.js') && mac.includes('prismctl') && mac.includes('INSTALL.md'),
      'macOS plan is flat (app/ stripped) and carries script + payload + docs', mac.slice(0, 6));
    ok(foreign(mac, ['install-linux.sh', 'install-win.ps1']) && foreign(linux, ['install.sh', 'prismctl', 'install-win.ps1']) &&
      foreign(win, ['install.sh', 'install-linux.sh', 'prismctl']),
      'each plan excludes the other platforms\' control scripts');
    const same = (a, b) => a.filter((f) => f.includes('payload/') || f.endsWith('.md') || f === 'LICENSE' || f === 'NOTICE').sort().join() ===
      b.filter((f) => f.includes('payload/') || f.endsWith('.md') || f === 'LICENSE' || f === 'NOTICE').sort().join();
    ok(same(mac, linux) && same(linux, win), 'common + docs surfaces are identical across the three plans');
    ok(!mac.includes('config.json') && !mac.includes('package.json') && !mac.some((f) => f.startsWith('tools/') || f.startsWith('payload/src/')),
      'no config.json / package.json / dev-only directories staged');
  }
}

/* ---- 5. real build: archives + checksums -------------------------------- */
console.log('5. real build (all platforms → tmpdir):');
{
  const out = mkdtempSync(join(tmpdir(), 'zprism-artifact-'));
  try {
    const r = spawnSync(process.execPath, [PACKAGER, '--platform', 'all', '--out', out], { encoding: 'utf8' });
    ok(r.status === 0, 'packager builds all three archives without a stage dir left behind', r.stderr);
    const files = readdirSync(out);
    const archives = ['zcode-prism-macos.tar.gz', 'zcode-prism-linux.tar.gz', 'zcode-prism-windows.zip'];
    ok(archives.every((f) => files.includes(f)) && files.includes('SHA256SUMS'),
      'stable asset names + SHA256SUMS are emitted', files);
    ok(!files.some((f) => f.startsWith('zcode-prism-macos/') || f.startsWith('zcode-prism-windows/')),
      'staging trees are cleaned (only archives + sums remain)', files);
    const sums = readFileSync(join(out, 'SHA256SUMS'), 'utf8').trim().split('\n');
    const parsed = sums.map((l) => /^([0-9a-f]{64}) {2}(\S+)$/.exec(l));
    ok(parsed.every(Boolean) && parsed.length === 3, 'SHA256SUMS has one shasum-format line per archive', sums);
    const tampered = parsed.filter(Boolean).filter(([, hash, name]) =>
      createHash('sha256').update(readFileSync(join(out, name))).digest('hex') !== hash).map((m) => m[2]);
    ok(tampered.length === 0, 'every recorded hash matches its archive byte-for-byte', tampered);
    const tgz = join(out, 'zcode-prism-macos.tar.gz');
    if (existsSync(tgz)) {
      const list = spawnSync('tar', ['-tzf', tgz], { encoding: 'utf8' });
      // Windows ships bsdtar, whose listing terminates member names with CRLF.
      const names = (list.stdout || '').split(/\r?\n/).filter(Boolean);
      ok(list.status === 0 && names.includes('zcode-prism-macos/daemon.mjs') &&
        names.includes('zcode-prism-macos/payload/boot.js') && names.includes('zcode-prism-macos/INSTALL.md'),
        'macOS tar carries the flat closure (daemon.mjs + payload/boot.js + INSTALL.md)', names.slice(0, 5));
      ok(!names.some((n) => /(^|\/)config\.json$/.test(n) || n.includes('..') || n.startsWith('/')),
        'macOS tar has no config.json and no escaping member names');
    } else {
      ok(false, 'macOS tar exists for listing');
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/* ---- 6. managed-copy install behaviour (real artifact, sandboxed env) --- */
console.log('6. managed-copy install behaviour:');
{
  const run = (cmd, args, env, cwd) => spawnSync(cmd, args, { env, cwd, encoding: 'utf8' });
  const readCfg = (p) => JSON.parse(readFileSync(p, 'utf8'));

  function exercise(shell, script, platform) {
    const root = mkdtempSync(join(tmpdir(), `zprism-install-${platform}-`));
    const cleanupFn = () => rmSync(root, { recursive: true, force: true });
    try {
      const pkg = join(root, 'pkg');
      const built = run(process.execPath, [PACKAGER, '--platform', platform, '--out', pkg], process.env);
      if (built.status !== 0) return ok(false, `${platform}: packager builds the artifact`, built.stderr);
      const artifact = join(root, 'artifact');
      require_dir(artifact);
      const extracted = run('tar', ['-xzf', join(pkg, `zcode-prism-${platform}.tar.gz`), '-C', artifact, '--strip-components=1'], process.env);
      if (extracted.status !== 0) return ok(false, `${platform}: artifact extracts`, extracted.stderr);

      const runtime = join(root, 'runtime');
      const env = {
        ...process.env,
        ZPRISM_RUNTIME_DIR: runtime,
        ZPRISM_STATE_DIR: join(root, 'state'),
        ZPRISM_SESSION_DIR: join(root, 'session'),
        ZPRISM_NODE_BIN: process.execPath,
        ZPRISM_APP_PATH: join(root, 'no-such-app'),
        ZPRISM_LAUNCH_PLIST: join(root, 'plist', 'x.plist'),
        ZPRISM_LAUNCHER_DIR: join(root, 'launcher'),
        ZPRISM_SKIP_LAUNCHCTL: '1',
        ZPRISM_SKIP_SYSTEMD: '1',
        XDG_CONFIG_HOME: join(root, 'xdg-config'),
        XDG_DATA_HOME: join(root, 'xdg-data'),
        XDG_STATE_HOME: join(root, 'xdg-state'),
      };
      delete env.DISPLAY;
      delete env.WAYLAND_DISPLAY;

      // a config.json sitting in the extracted artifact must never be copied
      writeFileSync(join(artifact, 'config.json'), '{"marker":"artifact-cfg"}');
      const first = run(shell, [join(artifact, script)], env);
      ok(first.status === 0, `${platform}: installer runs from the extracted artifact`, first.stderr);
      ok(existsSync(join(runtime, '.zprism-managed')) && existsSync(join(runtime, 'daemon.mjs')) &&
        existsSync(join(runtime, 'payload', 'boot.js')),
        `${platform}: managed runtime holds the closure + marker`);
      const seeded = existsSync(join(runtime, 'config.json')) ? readCfg(join(runtime, 'config.json')) : {};
      ok(seeded.marker !== 'artifact-cfg' && seeded.paused === true,
        `${platform}: extract-side config.json is dropped, daemon starts paused`, seeded);

      // Control scripts in the extract tree must drive the managed runtime —
      // doctor on the extract tree used to WARN over a config.json that only
      // exists in the runtime, and the documented `resume` died on ENOENT.
      const ctl = platform === 'macos' ? 'prismctl' : 'prismctl-linux';
      const cfgOut = run(shell, [join(artifact, ctl), 'config'], env);
      ok(cfgOut.status === 0 && cfgOut.stdout.includes('"paused": true'),
        `${platform}: extracted control CLI drives the managed runtime config`, cfgOut.stderr || cfgOut.stdout);
      const docOut = run(shell, [join(artifact, ctl), 'doctor', '--json'], env);
      let docJson = null;
      try { docJson = JSON.parse(docOut.stdout); } catch {}
      ok(docJson && docJson.runner && /(^|[\\/])runtime$/.test(docJson.runner.appDir),
        `${platform}: doctor inspects the managed runtime tree`, docOut.stderr || (docOut.stdout || '').slice(0, 300));

      // second install: fresh code wins, the runtime's own config survives
      writeFileSync(join(artifact, 'NEW.txt'), 'v2');
      writeFileSync(join(runtime, 'config.json'), '{"marker":"keep-r2"}');
      const second = run(shell, [join(artifact, script)], env);
      ok(second.status === 0 && existsSync(join(runtime, 'NEW.txt')) &&
        readCfg(join(runtime, 'config.json')).marker === 'keep-r2' &&
        !existsSync(`${runtime}.new`) && !existsSync(`${runtime}.old`),
        `${platform}: re-install swaps code atomically and preserves config.json`, second.stderr);

      // uninstall keeps user config, drops the code
      const stateDir = join(root, 'state');
      require_dir(stateDir);
      writeFileSync(join(stateDir, 'custom.css'), '/* mine */');
      const un1 = run(shell, [join(artifact, platform === 'macos' ? 'uninstall.sh' : 'uninstall-linux.sh')], env);
      ok(un1.status === 0 && existsSync(join(runtime, 'config.json')) &&
        readCfg(join(runtime, 'config.json')).marker === 'keep-r2' && !existsSync(join(runtime, 'daemon.mjs')) &&
        readFileSync(join(stateDir, 'custom.css'), 'utf8').includes('mine'),
        `${platform}: uninstall removes managed code, preserves config.json + custom.css`, un1.stderr);

      const reinstall = run(shell, [join(artifact, script)], env);
      const un2 = run(shell, [join(artifact, platform === 'macos' ? 'uninstall.sh' : 'uninstall-linux.sh'), '--purge'], env);
      ok(reinstall.status === 0 && un2.status === 0 && !existsSync(runtime),
        `${platform}: --purge removes the managed runtime entirely`, un2.stderr);
    } finally {
      cleanupFn();
    }
  }
  const require_dir = (d) => { if (!existsSync(d)) { mkdirSync(d, { recursive: true }); } };

  function exerciseWin() {
    // GitHub's %TEMP% is the 8.3 short path C:\Users\RUNNER~1\...; PowerShell
    // 5.1's Expand-Archive fails on it with a NON-terminating error (exit 0,
    // nothing extracted), so resolve the real long path first.
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'zprism-install-win-')));
    const cleanupFn = () => rmSync(root, { recursive: true, force: true });
    const ps = (mode, target, extra, env) =>
      run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', mode, target, ...extra], env);
    try {
      const pkg = join(root, 'pkg');
      const built = run(process.execPath, [PACKAGER, '--platform', 'windows', '--out', pkg], process.env);
      if (built.status !== 0) return ok(false, 'windows: packager builds the artifact', built.stderr);
      const extract = join(root, 'artifact');
      // The windows-2025 runner's Expand-Archive cmdlet itself throws
      // "Cannot find an overload for ExtractToDirectory and the argument
      // count: 3" (with or without -Force), so drive the stable 2-arg
      // ZipFile.ExtractToDirectory API directly.
      const z = run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
        `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; ` +
        `[IO.Compression.ZipFile]::ExtractToDirectory('${join(pkg, 'zcode-prism-windows.zip')}', '${extract}')`], process.env);
      if (z.status !== 0) return ok(false, 'windows: artifact extracts', z.stderr);
      const artifact = join(extract, 'zcode-prism-windows');
      const topOk = existsSync(join(artifact, 'install-win.ps1'));
      let topDetail = artifact;
      if (!topOk) {
        let tree = '';
        try { tree = readdirSync(extract, { recursive: true }).slice(0, 20).join(', '); } catch {}
        topDetail = `${artifact} — extracted: [${tree}]`;
      }
      ok(topOk, 'windows: zip carries the flat installer at the top folder', topDetail);
      if (!topOk) return;

      const runtime = join(root, 'runtime');
      const env = {
        ...process.env,
        ZPRISM_RUNTIME_DIR: runtime,
        ZPRISM_STATE_DIR: join(root, 'state'),
        ZPRISM_SESSION_DIR: join(root, 'session'),
        ZPRISM_NODE_BIN: process.execPath,
        ZPRISM_APP_PATH: join(root, 'no-such-app.exe'),
        ZPRISM_SKIP_TASK: '1',
      };

      writeFileSync(join(artifact, 'config.json'), '{"marker":"artifact-cfg"}');
      const first = ps('-File', join(artifact, 'install-win.ps1'), [], env);
      ok(first.status === 0, 'windows: installer runs from the extracted artifact', first.stderr || first.stdout);
      ok(existsSync(join(runtime, '.zprism-managed')) && existsSync(join(runtime, 'daemon.mjs')) &&
        existsSync(join(runtime, 'payload', 'boot.js')),
        'windows: managed runtime holds the closure + marker');
      const seeded = existsSync(join(runtime, 'config.json')) ? readCfg(join(runtime, 'config.json')) : {};
      ok(seeded.marker !== 'artifact-cfg' && seeded.paused === true,
        'windows: extract-side config.json is dropped, daemon starts paused', seeded);

      // Same managed-runtime delegation as macOS/Linux: the extract tree's CLI
      // must read the runtime config and doctor must inspect the runtime tree.
      const cfgOut = ps('-File', join(artifact, 'prismctl-win.ps1'), ['config'], env);
      ok(cfgOut.status === 0 && cfgOut.stdout.includes('"paused": true'),
        'windows: extracted control CLI drives the managed runtime config', cfgOut.stderr || cfgOut.stdout);
      const docOut = ps('-File', join(artifact, 'prismctl-win.ps1'), ['doctor', '--json'], env);
      let docJson = null;
      try { docJson = JSON.parse(docOut.stdout); } catch {}
      ok(docJson && docJson.runner && /(^|[\\/])runtime$/i.test(docJson.runner.appDir),
        'windows: doctor inspects the managed runtime tree', docOut.stderr || (docOut.stdout || '').slice(0, 300));

      writeFileSync(join(artifact, 'NEW.txt'), 'v2');
      writeFileSync(join(runtime, 'config.json'), '{"marker":"keep-r2"}');
      const second = ps('-File', join(artifact, 'install-win.ps1'), [], env);
      ok(second.status === 0 && existsSync(join(runtime, 'NEW.txt')) &&
        readCfg(join(runtime, 'config.json')).marker === 'keep-r2' &&
        !existsSync(`${runtime}.new`) && !existsSync(`${runtime}.old`),
        'windows: re-install swaps code atomically and preserves config.json', second.stderr || second.stdout);

      const stateDir = join(root, 'state');
      require_dir(stateDir);
      writeFileSync(join(stateDir, 'custom.css'), '/* mine */');
      const un1 = ps('-File', join(artifact, 'uninstall-win.ps1'), [], env);
      ok(un1.status === 0 && existsSync(join(runtime, 'config.json')) &&
        readCfg(join(runtime, 'config.json')).marker === 'keep-r2' && !existsSync(join(runtime, 'daemon.mjs')) &&
        existsSync(join(stateDir, 'custom.css')),
        'windows: uninstall removes managed code, preserves config.json + custom.css', un1.stderr || un1.stdout);

      const reinstall = ps('-File', join(artifact, 'install-win.ps1'), [], env);
      const un2 = ps('-File', join(artifact, 'uninstall-win.ps1'), ['--purge'], env);
      ok(reinstall.status === 0 && un2.status === 0 && !existsSync(runtime),
        'windows: --purge removes the managed runtime entirely', un2.stderr || un2.stdout);
    } finally {
      cleanupFn();
    }
  }

  if (process.platform === 'win32') {
    // Real PowerShell install/reinstall/uninstall behaviour, with ZPRISM_SKIP_TASK
    // so no scheduled task and no watchdog start (same isolation contract as
    // ZPRISM_SKIP_LAUNCHCTL / ZPRISM_SKIP_SYSTEMD).
    exerciseWin();
  } else {
    exercise('bash', 'install-linux.sh', 'linux');
    if (process.platform === 'darwin') exercise('zsh', 'install.sh', 'macos');
  }
}

console.log(`\nSUMMARY user-artifact: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
