// find-chrome.mjs — cross-platform Headless Chrome / Chromium binary discovery
// and launch-argument helper for offline CDP test suites (macOS + Linux CI).
// Pure Node standard library; zero subprocess spawning.
import { accessSync, constants, existsSync, rmSync } from 'node:fs';
import { delimiter, join } from 'node:path';

function isExecutable(p) {
  if (!p || !existsSync(p)) return false;
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function searchPath(names) {
  const dirs = String(process.env.PATH || '').split(delimiter).filter(Boolean);
  for (const name of names) {
    for (const dir of dirs) {
      const candidate = join(dir, name);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Locate a Chrome or Chromium executable across macOS, Linux, and CI runners.
 * Honors CHROME_BIN / PUPPETEER_EXECUTABLE_PATH / CHROMIUM_PATH overrides first.
 */
export function findChrome() {
  for (const envKey of ['CHROME_BIN', 'PUPPETEER_EXECUTABLE_PATH', 'CHROMIUM_PATH']) {
    const val = process.env[envKey];
    if (isExecutable(val)) return val;
  }

  const candidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
          '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
        ]
      : process.platform === 'linux'
        ? [
            '/usr/bin/google-chrome-stable',
            '/usr/bin/google-chrome',
            '/usr/bin/chromium-browser',
            '/usr/bin/chromium',
            '/snap/bin/chromium',
          ]
        : [];

  for (const p of candidates) {
    if (isExecutable(p)) return p;
  }

  return searchPath(['google-chrome-stable', 'google-chrome', 'chromium-browser', 'chromium']);
}

/**
 * Build standard headless CDP Chrome arguments, automatically adding
 * container-safe flags (--no-sandbox, --disable-dev-shm-usage, --disable-gpu)
 * on Linux (e.g. GitHub Actions ubuntu-latest).
 */
export function chromeHeadlessArgs(profileDir, extraArgs = []) {
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];
  if (process.platform === 'linux') {
    args.push('--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu');
  }
  return [...args, ...extraArgs];
}

/** True when running inside CI where silently skipping Headless Chrome is forbidden. */
export function isCiEnvironment() {
  return process.env.CI === 'true' || process.env.CI === '1' || process.env.GITHUB_ACTIONS === 'true';
}

/**
 * rmSync with patience: a SIGKILL'd Chrome keeps writing its profile for a
 * beat, so an immediate rmSync races into ENOTEMPTY and either aborts the
 * whole run (bare call, seen live 2026-12-02) or leaks the temp dir (try/
 * catch call). All suite cleanups of Chrome profiles go through this.
 */
export async function rmRf(p) {
  for (let i = 0; i < 6; i++) {
    try { rmSync(p, { recursive: true, force: true }); return; } catch { await new Promise((r) => setTimeout(r, 300)); }
  }
  console.warn(`rmRf: gave up removing ${p} after 6 retries (~1.8s) — temp dir left behind`);
}
