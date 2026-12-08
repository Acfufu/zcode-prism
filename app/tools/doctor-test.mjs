#!/usr/bin/env node
// doctor-test.mjs — judged-state contract for app/doctor.mjs.
// Runs the real doctor against manufactured runtimes (copied closure) in temp
// dirs with env overrides, so exit-code semantics and INFO-vs-WARN-vs-FAIL
// rows are asserted behaviourally, not by string matching the source.
// Usage: node app/tools/doctor-test.mjs
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const TOOLS = dirname(fileURLToPath(import.meta.url));
const APP = join(TOOLS, '..');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}

const root = mkdtempSync(join(tmpdir(), 'zprism-doctor-'));
const runtime = join(root, 'runtime');
const stateDir = join(root, 'state');
const sessionDir = join(root, 'session');
mkdirSync(join(runtime, 'payload'), { recursive: true });
mkdirSync(stateDir, { recursive: true });
mkdirSync(sessionDir, { recursive: true });
for (const f of ['doctor.mjs', 'platform.mjs']) copyFileSync(join(APP, f), join(runtime, f));
for (const f of ['boot.js', 'sandbox.js']) copyFileSync(join(APP, 'payload', f), join(runtime, 'payload', f));
copyFileSync(join(APP, 'config.default.json'), join(runtime, 'config.default.json'));
writeFileSync(join(runtime, 'daemon.mjs'), '// layout stand-in\n');
writeFileSync(join(runtime, 'config.json'), JSON.stringify({ paused: true }));
const env = {
  ...process.env,
  ZPRISM_CONFIG: join(runtime, 'config.json'),
  ZPRISM_STATE_DIR: stateDir,
  ZPRISM_SESSION_DIR: sessionDir,
  ZPRISM_APP_PATH: join(root, 'no-such-app'),
};
const doctor = (args = []) => {
  const r = spawnSync(process.execPath, [join(runtime, 'doctor.mjs'), ...args], { env, encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { status: r.status, json, stderr: r.stderr };
};
const level = (json, id) => (json?.checks || []).find((c) => c.id === id)?.level;

console.log('doctor judgement contract:');

// A port that is guaranteed free right now: bind :0, read the assignment,
// close it. A hardcoded 9222 goes green only when nothing else listens there.
const closedPort = await new Promise((resolve, reject) => {
  const srv = createServer();
  srv.on('error', reject);
  srv.listen(0, '127.0.0.1', () => {
    const { port } = srv.address();
    srv.close(() => resolve(port));
  });
});

try {
  /* 1. healthy layout + factory-paused: INFO only where promised */
  {
    const r = doctor(['--json']);
    ok(r.status === 1 && r.json && r.json.exitCode === 1 && r.json.ok === false,
      'no pid/port/host-app → advisory WARNs exit 1, --json is valid JSON',
      r.stderr || r.json);
    ok(level(r.json, 'node') === 'ok' && level(r.json, 'layout') === 'ok',
      'node ≥24 and complete layout are OK');
    ok(level(r.json, 'config') === 'info', 'paused=true is INFO, never a failure');
    ok(level(r.json, 'daemon') === 'warn' && level(r.json, 'cdp') === 'info',
      'missing daemon.pid WARNs; "ZCode not running" is INFO');
    ok(!(r.json.checks || []).some((c) => c.id === 'payload' && c.level !== 'info'),
      'payload fingerprint row stays INFO (local file, labelled as next inject)');
  }

  /* 2. missing boot.js flips layout to FAIL → exit 2 */
  {
    rmSync(join(runtime, 'payload', 'boot.js'));
    const r = doctor(['--json']);
    ok(r.status === 2 && level(r.json, 'layout') === 'fail' && r.json.exitCode === 2,
      'missing payload/boot.js is FAIL and exit 2 dominates WARNs', r.json?.checks);
    copyFileSync(join(APP, 'payload', 'boot.js'), join(runtime, 'payload', 'boot.js'));
  }

  /* 3. stale pid file and a dead CDP port are WARN, not FAIL */
  {
    writeFileSync(join(stateDir, 'daemon.pid'), '999999');
    writeFileSync(join(sessionDir, 'DevToolsActivePort'), `${closedPort}\n`);
    const r = doctor(['--json']);
    const cdpMsg = (r.json?.checks || []).find((c) => c.id === 'cdp')?.message || '';
    ok(r.status === 1 && level(r.json, 'daemon') === 'warn' && level(r.json, 'cdp') === 'warn' &&
      cdpMsg.includes(`port ${closedPort} `),
      'stale pid and unanswered loopback port WARN (exit 1), never FAIL', r.json?.checks);
    rmSync(join(stateDir, 'daemon.pid'));
    rmSync(join(sessionDir, 'DevToolsActivePort'));
  }

  /* 4. human output carries the level rows */
  {
    const r = doctor();
    const out = r.json ? '' : spawnSync(process.execPath, [join(runtime, 'doctor.mjs')], { env, encoding: 'utf8' }).stdout;
    ok(/^(OK|INFO|WARN|FAIL)\s/m.test(out) && /doctor: \d+ fail, \d+ warn \(exit \d\)/.test(out),
      'human mode prints level-prefixed rows and a summary line', out.slice(0, 120));
  }

  /* 5. control CLIs dispatch doctor (static; the wrappers are thin) */
  {
    const sh = readFileSync(join(APP, 'prismctl'), 'utf8') + readFileSync(join(APP, 'prismctl-linux'), 'utf8');
    const ps = readFileSync(join(APP, 'prismctl-win.ps1'), 'utf8');
    // The Windows branch splats forwarded args, so the label→call gap is wider
    // than a fixed window; pin the exact forwarding shape instead of loosening.
    ok(/doctor\)[\s\S]{0,80}doctor\.mjs/.test(sh) &&
      /'doctor'\s*\{[\s\S]{0,300}& \$NodeBin \(Join-Path \$Dir 'doctor\.mjs'\) @docArgs/.test(ps),
      'macOS / Linux / Windows control CLIs all forward doctor');
    const url = 'api.github.com/repos/Acfufu/zcode-prism/releases/latest';
    ok(sh.split('update)').length === 3 && (sh.match(new RegExp(url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length === 2 &&
      /exit 3/.test(sh) && /'update'[\s\S]{0,1200}exit 3/.test(ps) && /Invoke-RestMethod[\s\S]{0,120}releases\/latest/.test(ps),
      'update --check hits only the disclosed GitHub URL in all three CLIs and exits 3 on update-available');
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log(`\nSUMMARY doctor: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
