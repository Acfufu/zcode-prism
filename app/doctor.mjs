#!/usr/bin/env node
// doctor.mjs — read-only, zero-egress install health check.
// Local probes only (fs, ps/tasklist, supervisor query, loopback CDP). It never
// writes config/state, never touches ZCode, never contacts a network host.
// Exit codes: 0 all OK/INFO · 1 any WARN · 2 any FAIL.
// Usage: node doctor.mjs [--json]
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultAppPath, defaultSessionDir, defaultStateDir } from './platform.mjs';

const APP_DIR = dirname(fileURLToPath(import.meta.url));
const JSON_OUT = process.argv.includes('--json');
const CONFIG_FILE = process.env.ZPRISM_CONFIG || join(APP_DIR, 'config.json');
const STATE_DIR = process.env.ZPRISM_STATE_DIR || defaultStateDir();
const STATE_FILE = join(STATE_DIR, 'state.json');
const PID_FILE = join(STATE_DIR, 'daemon.pid');
const PORT_FILE = join(defaultSessionDir(), 'DevToolsActivePort');
const RUNTIME_DIR = process.env.ZPRISM_RUNTIME_DIR || (process.platform === 'linux'
  ? join(process.env.XDG_DATA_HOME || join(process.env.HOME || '', '.local', 'share'), 'zcode-prism', 'runtime')
  : join(STATE_DIR, 'runtime'));
const LABEL = 'dev.acfufu.zcode-prism';

const checks = [];
const add = (id, level, message) => checks.push({ id, level, message });
const run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8' });

/* 1. Node.js runtime */
{
  const v = process.versions.node;
  if (Number(v.split('.')[0]) >= 24) add('node', 'ok', `node v${v}`);
  else add('node', 'fail', `node v${v} — Node.js 24+ is required (https://nodejs.org/en/download)`);
}

/* 2. runtime layout next to the daemon */
{
  const missing = ['daemon.mjs', 'payload/boot.js', 'payload/sandbox.js', 'config.default.json']
    .filter((f) => !existsSync(join(APP_DIR, f)));
  if (missing.length === 0) add('layout', 'ok', `runtime closure present in ${APP_DIR}`);
  else add('layout', 'fail', `missing next to daemon.mjs: ${missing.join(', ')} — re-extract the release artifact`);
}

/* 3. config.json parses; factory-paused is INFO, not a fault */
{
  let cfg = null;
  try { cfg = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); }
  catch (e) { add('config', existsSync(CONFIG_FILE) ? 'fail' : 'warn', `${CONFIG_FILE}: ${e.message}`); }
  if (cfg) {
    if (cfg.paused === true) add('config', 'info', `daemon paused (factory state) — activation is a human step: prismctl resume`);
    else add('config', 'ok', `daemon active (paused=false)`);
  }
}

/* 4. running from Downloads/tmp means the copy is not durable yet */
{
  const volatileLoc = [/(^|\/)Downloads(\/|$)/, /(^|\/)Desktop(\/|$)/, /(^|\/)tmp(\/|$)/, /[\\/]Temp[\\/]/]
    .some((re) => re.test(APP_DIR));
  if (volatileLoc) add('location', 'warn', `${APP_DIR} looks temporary — run install.sh so the runtime is copied to ${RUNTIME_DIR}`);
  else add('location', 'ok', `runtime location ${APP_DIR}`);
}

/* 5. host app present */
{
  const app = defaultAppPath();
  if (existsSync(app)) add('host-app', 'ok', `ZCode found at ${app}`);
  else add('host-app', 'warn', `ZCode not found at ${app} — install it or set ZPRISM_APP_PATH`);
}

/* 6. supervisor registration (query only) */
{
  if (process.platform === 'darwin') {
    const r = run('launchctl', ['print', `gui/${process.getuid()}/${LABEL}`]);
    add('supervisor', r.status === 0 ? 'ok' : 'warn',
      r.status === 0 ? `launchd agent ${LABEL} loaded` : `launchd agent ${LABEL} not loaded — run install.sh`);
  } else if (process.platform === 'linux') {
    const enabled = run('systemctl', ['--user', 'is-enabled', 'zcode-prism.service']);
    const active = run('systemctl', ['--user', 'is-active', 'zcode-prism.service']);
    const reg = (enabled.stdout || '').trim() === 'enabled' || (active.stdout || '').trim() === 'active';
    add('supervisor', reg ? 'ok' : 'warn', reg
      ? `systemd user unit enabled (active: ${(active.stdout || '').trim() || 'unknown'})`
      : 'systemd user unit not registered — run install-linux.sh (or use the XDG autostart fallback)');
  } else if (process.platform === 'win32') {
    const r = run('schtasks.exe', ['/Query', '/TN', 'ZCodePrism']);
    add('supervisor', r.status === 0 ? 'ok' : 'warn',
      r.status === 0 ? 'scheduled logon task ZCodePrism registered' : 'scheduled task ZCodePrism missing — run install-win.ps1');
  }
}

/* 7. daemon process (pid file → read-only process query) */
{
  const pid = existsSync(PID_FILE) ? (readFileSync(PID_FILE, 'utf8').match(/^\d+/) || [])[0] : null;
  if (!pid) {
    add('daemon', 'warn', `no daemon.pid in ${STATE_DIR} — daemon not running (start it with the supervisor)`);
  } else if (process.platform === 'win32') {
    const r = run('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH']);
    const alive = r.status === 0 && /\d/.test(r.stdout || '');
    add('daemon', alive ? 'ok' : 'warn', alive ? `daemon pid ${pid} alive` : `daemon pid ${pid} not found — it will restart at next logon`);
  } else {
    const r = run('ps', ['-p', pid, '-o', 'command=']);
    const alive = r.status === 0 && (r.stdout || '').includes('daemon.mjs');
    add('daemon', alive ? 'ok' : 'warn', alive ? `daemon pid ${pid} alive` : `daemon pid ${pid} not running (stale pid file)`);
  }
}

/* 8. CDP endpoint (INFO when ZCode is simply not running) */
{
  const raw = existsSync(PORT_FILE) ? readFileSync(PORT_FILE, 'utf8').split('\n')[0].trim() : '';
  const port = /^\d{2,5}$/.test(raw) ? Number(raw) : 0;
  if (!port) {
    add('cdp', 'info', `ZCode not running (no ${PORT_FILE}) — injection is inert until it starts`);
  } else {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
      add('cdp', res.ok ? 'ok' : 'warn', res.ok
        ? `loopback CDP on 127.0.0.1:${port} answers`
        : `loopback CDP on 127.0.0.1:${port} returned HTTP ${res.status}`);
    } catch {
      add('cdp', 'warn', `port ${port} from DevToolsActivePort is not answering (ZCode may be shutting down)`);
    }
  }
}

/* 9. payload fingerprint (local file, honest label: daemon's next inject) */
{
  const bootPath = join(APP_DIR, 'payload', 'boot.js');
  if (existsSync(bootPath)) {
    const src = readFileSync(bootPath, 'utf8');
    const ver = (/PRISM_VERSION\s*=\s*'([^']+)'/.exec(src) || [])[1] || '?';
    const hash = createHash('sha256').update(src).digest('hex').slice(0, 16);
    add('payload', 'info', `next inject would be prism v${ver} boot #${hash}`);
  }
}

const fails = checks.filter((c) => c.level === 'fail');
const warns = checks.filter((c) => c.level === 'warn');
const exitCode = fails.length ? 2 : warns.length ? 1 : 0;

if (JSON_OUT) {
  console.log(JSON.stringify({
    ok: exitCode === 0,
    exitCode,
    runner: { platform: process.platform, node: process.versions.node, appDir: APP_DIR },
    checks,
  }, null, 2));
} else {
  for (const c of checks) console.log(`${c.level.toUpperCase().padEnd(4)} ${c.message}`);
  console.log(`\ndoctor: ${fails.length} fail, ${warns.length} warn (exit ${exitCode})`);
  if (exitCode === 2) console.log('fix the FAIL rows above before anything else; WARN rows are advisory.');
}
process.exitCode = exitCode;
