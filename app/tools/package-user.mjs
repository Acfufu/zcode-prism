#!/usr/bin/env node
// package-user.mjs — build user-facing release artifacts from the explicit
// runtime closure in app/release-manifest.txt (the truth source).
// Zero npm: staging is plain fs, archives use system tar/zip, checksums use
// node:crypto. Staging is flattened (app/ prefix stripped) because every
// control script resolves APP_DIR from its own location.
// Usage:
//   node app/tools/package-user.mjs --platform macos|linux|windows|all [--out dist] [--dry-run]
// --dry-run prints a JSON build plan to stdout and touches nothing.
import { copyFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MANIFEST = join(REPO, 'app', 'release-manifest.txt');
const HEADER = join(REPO, 'app', 'payload', 'src', '00-header.js');
const GROUPS = new Set(['common', 'docs', 'macos', 'linux', 'windows']);
const PLATFORMS = ['macos', 'linux', 'windows'];

function die(msg) { console.error(`package-user: ${msg}`); process.exit(1); }

function readManifest() {
  const text = readFileSync(MANIFEST, 'utf8');
  const entries = [];
  const seen = new Set();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(\S+)\s+(\S+)$/.exec(line);
    if (!m) die(`malformed manifest line: ${raw}`);
    const [, group, rel] = m;
    if (!GROUPS.has(group)) die(`unknown group "${group}" in line: ${raw}`);
    if (posix.isAbsolute(rel) || rel.split('/').includes('..')) die(`unsafe path: ${rel}`);
    if (seen.has(rel)) die(`duplicate manifest path: ${rel}`);
    if (!existsSync(join(REPO, rel))) die(`manifest path missing on disk: ${rel}`);
    seen.add(rel);
    entries.push({ group, rel });
  }
  return entries;
}

function readVersion() {
  const src = readFileSync(HEADER, 'utf8');
  const m = /PRISM_VERSION\s*=\s*'([0-9]+\.[0-9]+\.[0-9]+)'/.exec(src);
  if (!m) die('PRISM_VERSION not found in 00-header.js');
  return m[1];
}

// app/daemon.mjs → daemon.mjs; INSTALL.md → INSTALL.md; app/payload/boot.js → payload/boot.js
const flat = (rel) => (rel.startsWith('app/') ? rel.slice(4) : rel);

function plan(entries, platform) {
  return entries
    .filter((e) => e.group === 'common' || e.group === 'docs' || e.group === platform)
    .map((e) => ({ src: e.rel, dest: flat(e.rel) }))
    .sort((a, b) => a.dest.localeCompare(b.dest));
}

function chmodScripts(dest) {
  // scripts must stay executable after a tar/zip round-trip
  if (/\.sh$/.test(dest) || /^prismctl(?:-linux)?$/.test(posix.basename(dest))) chmodSync(dest, 0o755);
}

function archive(kind, outDir, dirName) {
  rmSync(join(outDir, `${dirName}.tar.gz`), { force: true });
  rmSync(join(outDir, `${dirName}.zip`), { force: true });
  if (kind === 'zip') {
    const zip = join(outDir, `${dirName}.zip`);
    let r = spawnSync('zip', ['-qr', `${dirName}.zip`, dirName], { cwd: outDir, encoding: 'utf8' });
    if (r.error && r.error.code === 'ENOENT') {
      // Compress-Archive dropped the base folder on the GitHub Windows runner
      // (extraction lost zcode-prism-windows/), so pin .NET's explicit
      // includeBaseDirectory=true semantics instead.
      r = spawnSync('powershell', ['-NoProfile', '-Command',
        `Add-Type -AssemblyName System.IO.Compression.FileSystem; ` +
        `[IO.Compression.ZipFile]::CreateFromDirectory('${join(outDir, dirName)}', '${zip}', 'Optimal', $true)`], { encoding: 'utf8' });
    }
    if (r.status !== 0) die(`zip failed: ${r.stderr || r.error}`);
    return zip;
  }
  const tgz = join(outDir, `${dirName}.tar.gz`);
  const r = spawnSync('tar', ['-czf', tgz, '-C', outDir, dirName], { encoding: 'utf8' });
  if (r.status !== 0) die(`tar failed: ${r.stderr || r.error}`);
  return tgz;
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function main() {
  const argv = process.argv.slice(2);
  let platform = null;
  let out = join(REPO, 'dist');
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--platform' && argv[i + 1]) platform = argv[++i];
    else if (a === '--out' && argv[i + 1]) out = argv[++i];
    else if (a === '--dry-run') dryRun = true;
    else die(`unknown argument: ${a}`);
  }
  if (platform !== 'all' && !PLATFORMS.includes(platform)) {
    die('usage: package-user.mjs --platform macos|linux|windows|all [--out dist] [--dry-run]');
  }
  const entries = readManifest();
  const version = readVersion();
  const targets = platform === 'all' ? PLATFORMS : [platform];

  if (dryRun) {
    const plans = {};
    for (const p of targets) plans[p] = plan(entries, p).map((x) => x.dest);
    console.log(JSON.stringify({ version, targets, plans }, null, 2));
    return;
  }

  mkdirSync(out, { recursive: true });
  const built = [];
  for (const p of targets) {
    const dirName = `zcode-prism-${p}`;
    const stage = join(out, dirName);
    rmSync(stage, { recursive: true, force: true });
    for (const { src, dest } of plan(entries, p)) {
      const abs = join(stage, dest);
      mkdirSync(dirname(abs), { recursive: true });
      copyFileSync(join(REPO, src), abs);
      chmodScripts(abs);
    }
    built.push(archive(p === 'windows' ? 'zip' : 'tgz', out, dirName));
    rmSync(stage, { recursive: true, force: true });
  }

  const archives = readdirSync(out)
    .filter((f) => /^zcode-prism-(macos|linux|windows)\.(tar\.gz|zip)$/.test(f))
    .sort();
  if (archives.length) {
    const lines = archives.map((f) => `${sha256(join(out, f))}  ${f}`);
    writeFileSync(join(out, 'SHA256SUMS'), lines.join('\n') + '\n');
  }
  console.log(`zcode-prism v${version}: built ${built.map((f) => posix.basename(f)).join(', ')}`);
  console.log(`checksums → ${join(out, 'SHA256SUMS')} (verify: shasum -a 256 -c SHA256SUMS)`);
}

main();
