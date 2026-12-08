#!/usr/bin/env node
// launcher-test.mjs — offline sandbox verification for Phase C.1/C.2:
//   1. prismctl launcher install | status | remove (Info.plist, LSUIElement,
//      bundle ID, icon copy, executable launcher script, ownership marker)
//   2. symlink & unmanaged bundle refusal (never overwrites or deletes foreign .app)
//   3. install.sh never writes ~/Applications automatically
//   4. uninstall.sh preserves user custom.css by default while cleaning
//      runtime state & managed launcher; --purge removes everything.
// Runs in isolated temp directories with zero touch on ~/Applications or launchd.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const PRISMCTL = join(APP_DIR, 'prismctl');
const INSTALL_SH = join(APP_DIR, 'install.sh');
const UNINSTALL_SH = join(APP_DIR, 'uninstall.sh');

let pass = 0;
let fail = 0;
function ok(cond, label, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}

function runScript(script, args, env) {
  return spawnSync(script, args, {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

const root = mkdtempSync(join(tmpdir(), 'zprism-launcher-test-'));
const mockApp = join(root, 'ZCode.app');
const mockRes = join(mockApp, 'Contents', 'Resources');
const launcherDir = join(root, 'Applications');
const stateDir = join(root, 'state');
const plistPath = join(root, 'dev.acfufu.zcode-prism.plist');
const cfgPath = join(root, 'config.json');

mkdirSync(mockRes, { recursive: true });
mkdirSync(launcherDir, { recursive: true });
mkdirSync(stateDir, { recursive: true });
writeFileSync(join(mockRes, 'icon.icns'), Buffer.from('icns-mock-payload-v015'));
writeFileSync(cfgPath, JSON.stringify({ paused: true }));

const baseEnv = {
  ZPRISM_LAUNCHER_DIR: launcherDir,
  ZPRISM_APP_PATH: mockApp,
  ZPRISM_STATE_DIR: stateDir,
  ZPRISM_LAUNCH_PLIST: plistPath,
  ZPRISM_CONFIG: cfgPath,
  ZPRISM_SKIP_LSREGISTER: '1',
  ZPRISM_SKIP_LAUNCHCTL: '1',
};

try {
  console.log('1. install.sh non-intrusive & interactive QoS contract:');
  {
    const src = readFileSync(INSTALL_SH, 'utf8');
    ok(!src.includes('ZCode (Prism).app') && !src.includes('launcher install'), 'install.sh never creates launcher app automatically');
    ok(src.includes('<key>ProcessType</key><string>Interactive</string>'), 'install.sh sets ProcessType=Interactive on LaunchAgent plist to avoid PRI=20 QoS clamp');
  }

  console.log('2. prismctl launcher install | status | remove:');
  {
    const st0 = runScript(PRISMCTL, ['launcher', 'status'], baseEnv);
    ok(st0.status === 0 && st0.stdout.includes('not installed'), 'status before install reports not installed', st0.stdout + st0.stderr);

    const ins = runScript(PRISMCTL, ['launcher', 'install'], baseEnv);
    const bundle = join(launcherDir, 'ZCode (Prism).app');
    const plist = join(bundle, 'Contents', 'Info.plist');
    const bin = join(bundle, 'Contents', 'MacOS', 'launcher');
    const marker = join(bundle, 'Contents', '.zcode-prism-launcher');
    const iconCopy = join(bundle, 'Contents', 'Resources', 'icon.icns');

    ok(ins.status === 0 && existsSync(bundle), 'launcher install creates ZCode (Prism).app', ins.stderr);
    const plistText = readFileSync(plist, 'utf8');
    ok(
      plistText.includes('<key>CFBundleIdentifier</key><string>dev.acfufu.zcode-prism.launcher</string>') &&
      plistText.includes('<key>LSUIElement</key><true/>') &&
      plistText.includes('<key>CFBundleIconFile</key><string>icon.icns</string>'),
      'Info.plist encodes bundle ID, LSUIElement=true, and icon filename',
    );
    ok(readFileSync(iconCopy, 'utf8') === 'icns-mock-payload-v015', 'copies .icns icon from ZCode.app');
    const binText = readFileSync(bin, 'utf8');
    const binMode = lstatSync(bin).mode & 0o777;
    ok(
      (binMode & 0o111) !== 0 &&
      binText.includes('exec /usr/bin/open -a "$ZCODE_APP" --args --remote-debugging-port=0 "$@"'),
      'launcher script is executable and runs open -a with --remote-debugging-port=0',
      { mode: binMode.toString(8) },
    );
    ok(readFileSync(marker, 'utf8').includes('managed-by=zcode-prism'), 'writes managed ownership marker');

    const bootVer = (/PRISM_VERSION = '([^']+)'/.exec(readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8')) || [])[1];
    ok(plistText.includes(`<key>CFBundleShortVersionString</key><string>${bootVer}</string>`) &&
      readFileSync(marker, 'utf8').includes(`version=${bootVer}`),
      'launcher bundle version derives from boot.js PRISM_VERSION (no stale literal)', bootVer);

    const st1 = runScript(PRISMCTL, ['launcher', 'status'], baseEnv);
    ok(st1.status === 0 && st1.stdout.includes('installed (managed)'), 'status reports installed (managed)', st1.stdout);

    const rem = runScript(PRISMCTL, ['launcher', 'remove'], baseEnv);
    ok(rem.status === 0 && !existsSync(bundle), 'launcher remove deletes managed bundle', rem.stderr);
  }

  console.log('3. unmanaged bundle & symlink safety guards:');
  {
    const bundle = join(launcherDir, 'ZCode (Prism).app');
    mkdirSync(join(bundle, 'Contents'), { recursive: true });
    writeFileSync(join(bundle, 'Contents', 'keep.txt'), 'user-app');

    const insUnmanaged = runScript(PRISMCTL, ['launcher', 'install'], baseEnv);
    ok(insUnmanaged.status !== 0 && existsSync(join(bundle, 'Contents', 'keep.txt')), 'install refuses to overwrite unmanaged bundle');

    const remUnmanaged = runScript(PRISMCTL, ['launcher', 'remove'], baseEnv);
    ok(remUnmanaged.status !== 0 && existsSync(join(bundle, 'Contents', 'keep.txt')), 'remove refuses to delete unmanaged bundle');

    // uninstall.sh also refuses to remove unmanaged bundle
    const un1 = runScript(UNINSTALL_SH, [], baseEnv);
    ok(un1.status === 0 && existsSync(join(bundle, 'Contents', 'keep.txt')), 'uninstall.sh skips unmanaged bundle', un1.stdout + un1.stderr);
    rmSync(bundle, { recursive: true, force: true });

    // symlink bundle guard
    const foreignDir = join(root, 'foreign-dir');
    mkdirSync(foreignDir, { recursive: true });
    writeFileSync(join(foreignDir, 'important.txt'), 'keep');
    symlinkSync(foreignDir, bundle);
    const insSym = runScript(PRISMCTL, ['launcher', 'install'], baseEnv);
    const remSym = runScript(PRISMCTL, ['launcher', 'remove'], baseEnv);
    ok(insSym.status !== 0 && remSym.status !== 0 && existsSync(join(foreignDir, 'important.txt')), 'install & remove refuse symlink bundles');
    rmSync(bundle, { force: true });
  }

  console.log('4. uninstall.sh preserves custom.css by default & deletes on --purge:');
  {
    // Re-install managed launcher to ensure uninstall.sh cleans it up
    mkdirSync(stateDir, { recursive: true });
    runScript(PRISMCTL, ['launcher', 'install'], baseEnv);
    const bundle = join(launcherDir, 'ZCode (Prism).app');
    const customCss = join(stateDir, 'custom.css');
    const stateJson = join(stateDir, 'state.json');
    const cooldown = join(stateDir, 'cooldown');
    writeFileSync(customCss, '/* keep me */\n:root { --color-brand: #2dd4bf; }\n');
    writeFileSync(stateJson, '{"optIn":true}');
    writeFileSync(cooldown, '12345');
    writeFileSync(plistPath, '<plist/>');

    const unDefault = runScript(UNINSTALL_SH, [], baseEnv);
    ok(
      unDefault.status === 0 &&
      !existsSync(plistPath) &&
      !existsSync(stateJson) &&
      !existsSync(cooldown) &&
      !existsSync(bundle) &&
      readFileSync(customCss, 'utf8').includes('/* keep me */'),
      'uninstall.sh default removes plist, state.json, cooldown & managed launcher while preserving custom.css',
      unDefault.stdout + unDefault.stderr,
    );

    // Now test --purge
    writeFileSync(stateJson, '{"optIn":true}');
    writeFileSync(plistPath, '<plist/>');
    const unPurge = runScript(UNINSTALL_SH, ['--purge'], baseEnv);
    ok(
      unPurge.status === 0 &&
      !existsSync(plistPath) &&
      !existsSync(customCss) &&
      !existsSync(stateDir),
      'uninstall.sh --purge removes custom.css and state directory',
      unPurge.stdout + unPurge.stderr,
    );
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
