// find-chrome.mjs — cross-platform Headless Chrome / Chromium binary discovery
// and launch-argument helper for offline CDP test suites (macOS + Linux +
// Windows CI). Pure Node standard library; zero subprocess spawning.
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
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
 * Windows install locations for Chrome and Edge. Edge is a legitimate CDP host
 * (same Chromium, same DevTools endpoint) and is the one browser every Windows
 * image ships with — it is the practical CI fallback when Chrome is absent.
 * %ProgramFiles% is x64/arm64; %ProgramFiles(x86)% covers a 32-bit install.
 * The env var name genuinely contains parentheses, so it needs bracket access.
 */
function windowsCandidates() {
  const roots = [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.LOCALAPPDATA,
  ].filter(Boolean);
  const rels = [
    ['Google', 'Chrome', 'Application', 'chrome.exe'],
    ['Google', 'Chrome Beta', 'Application', 'chrome.exe'],
    ['Chromium', 'Application', 'chrome.exe'],
    ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
    ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'],
  ];
  const out = [];
  for (const root of roots) {
    for (const rel of rels) out.push(join(root, ...rel));
  }
  return out;
}

/**
 * Locate a Chrome or Chromium executable across macOS, Linux, Windows, and CI
 * runners. Honors CHROME_BIN / PUPPETEER_EXECUTABLE_PATH / CHROMIUM_PATH
 * overrides first.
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
        : process.platform === 'win32'
          ? windowsCandidates()
          : [];

  for (const p of candidates) {
    if (isExecutable(p)) return p;
  }

  return searchPath(['google-chrome-stable', 'google-chrome', 'chromium-browser', 'chromium', 'chrome', 'msedge']);
}

/**
 * Build standard headless CDP Chrome arguments, automatically adding
 * container-safe flags on Linux (e.g. GitHub Actions ubuntu-latest) and the
 * Windows equivalents that keep a headless browser from opening a console or
 * fighting the job object.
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
  if (process.platform === 'win32') {
    // --disable-gpu: ARM64 Windows runners have no usable GL context for the
    // headless compositor in some images; the flag is harmless elsewhere.
    args.push('--disable-gpu');
  }
  return [...args, ...extraArgs];
}

/** True when running inside CI where silently skipping Headless Chrome is forbidden. */
export function isCiEnvironment() {
  return process.env.CI === 'true' || process.env.CI === '1' || process.env.GITHUB_ACTIONS === 'true';
}

/**
 * Build a fake "ZCode" process for daemon-detection suites.
 *
 * The daemon identifies the app by process identity: POSIX matches `comm` /
 * cmdline, Windows matches the Win32_Process image name and ExecutablePath.
 * A shebang script named `ZCode` satisfies POSIX but not Windows, where a
 * process is only "ZCode" if its image file is literally ZCode.exe. Copying
 * the node binary to that name is the one way to fake it without shipping a
 * signed binary — the copy runs the same script via an explicit argument.
 *
 * Returns { command, argsPrefix, appPath } where appPath is what the daemon
 * should be told via ZPRISM_APP_PATH so its ownership rule matches.
 */
export function makeMockZCodeApp(binDir, scriptSource, { fs } = {}) {
  const fsm = fs || { writeFileSync, chmodSync, mkdirSync, copyFileSync, existsSync };
  if (process.platform !== 'win32') {
    const binPath = join(binDir, 'ZCode');
    fsm.writeFileSync(binPath, `#!/usr/bin/env node\n${scriptSource}`);
    try { fsm.chmodSync(binPath, 0o755); } catch {}
    return { command: binPath, argsPrefix: [], appPath: binDir };
  }
  const scriptPath = join(binDir, 'zcode-mock.js');
  fsm.writeFileSync(scriptPath, scriptSource);
  const exePath = join(binDir, 'ZCode.exe');
  fsm.copyFileSync(process.execPath, exePath);
  return { command: exePath, argsPrefix: [scriptPath], appPath: exePath };
}

/**
 * Discover the DevTools port a freshly spawned headless browser is listening on.
 *
 * macOS/Linux Chrome prints `DevTools listening on ws://127.0.0.1:<port>/…` to
 * stderr, and every suite used to scrape exactly that. Measured on Windows 11
 * arm64 (Edge 152, the browser every Windows image ships) the line is NEVER
 * printed — not with `--enable-logging=stderr`, not with `--v=1`; stderr stays
 * empty or carries only the "Edge is running elevated" warning. The port is
 * still there, though: Chromium writes `<profile>/DevToolsActivePort` in the
 * same two-line format on all three platforms.
 *
 * So the order is file-first, stderr as fallback: the file covers Windows,
 * stderr keeps the suites working if a browser ever stops honouring
 * `--user-data-dir` for that file. Reading the file can transiently fail with
 * EBUSY while the browser is still writing it (observed on Windows), which is
 * why every attempt is wrapped and just retried by the caller's wait loop.
 *
 * Returns the port as a number, or null when neither source has it yet.
 */
export function readDevToolsPort(profileDir, stderrText) {
  const m = devToolsPortMatch(profileDir, stderrText);
  return m ? Number(m[1]) : null;
}

/**
 * Same discovery, shaped like a RegExp match array (`[full, port, index, …]`)
 * so a suite that used to write `const m = /DevTools listening…/.exec(stderr)`
 * can swap the expression for this call without touching `m[1]` or `if (m)`.
 */
export function devToolsPortMatch(profileDir, stderrText) {
  if (profileDir) {
    try {
      const raw = readFileSync(join(profileDir, 'DevToolsActivePort'), 'utf8');
      const line = raw.split('\n')[0]?.trim();
      const n = Number(line);
      if (Number.isFinite(n) && n >= 1024 && n <= 65535) {
        return [`DevToolsActivePort ${line}`, String(n), 0, 'DevToolsActivePort'];
      }
    } catch { /* not written yet, or EBUSY mid-write (Windows) */ }
  }
  return /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(String(stderrText || ''));
}

/**
 * Pick which `type: "page"` target a fixture suite should attach to.
 *
 * Pure so the contract is assertable with fabricated target lists instead of
 * depending on a browser that happens to open a second tab: with `urlIncludes`
 * the URL-carrying page wins even when it is not first; without it the first
 * page wins (the historical behaviour).
 */
export function pickPageTarget(list, urlIncludes = '') {
  const pages = Array.isArray(list) ? list.filter((t) => t && t.type === 'page') : [];
  if (urlIncludes) {
    const hit = pages.find((t) => String(t.url || '').includes(urlIncludes));
    if (hit) return hit;
  }
  return pages[0] || null;
}

/**
 * Wait for the first `type: "page"` target on a freshly discovered port.
 *
 * `DevToolsActivePort` is written the moment the browser process starts
 * listening, which on Windows is measurably EARLIER than the first renderer
 * target existing. Suites that did a single `listTargets()` right after port
 * discovery therefore raced: measured on Windows 11 arm64 + Edge 152 as
 * `no page target on cdp 61945`. Polling the target list closes that gap on
 * every platform (the first attempt almost always succeeds on macOS/Linux).
 *
 * `listTargets` is injected so callers keep using the cdp.mjs implementation
 * (no second CDP client to keep in sync).
 *
 * `urlIncludes` prefers the target that really serves the fixture URL. Without
 * it, a browser that opens a landing tab (or commits `about:blank` first) hands
 * back a page whose `location.search` is legitimately empty — which reads as a
 * product red to a negative mount assertion and as a green to a positive one
 * (windows-fast run 48178349156). Omitting the option keeps the old behaviour
 * byte-for-byte: first page target, no URL preference. On timeout the caller
 * still receives the plain first page so the document gate below can name the
 * attached URL instead of reporting a bare `null`.
 */
export async function waitForPageTarget(listTargets, port, { ms = 25_000, every = 100, urlIncludes = '' } = {}) {
  const deadline = Date.now() + ms;
  let fallback = null;
  let seen = [];
  let lastErr = '';
  for (;;) {
    try {
      const list = await listTargets(port);
      seen = (Array.isArray(list) ? list : []).filter((t) => t && t.type === 'page').map((t) => t.url || '?');
      lastErr = '';
      const hit = pickPageTarget(list, urlIncludes);
      const matched = hit && (!urlIncludes || String(hit.url || '').includes(urlIncludes));
      if (matched) return hit;
      if (!fallback && hit) fallback = hit;
    } catch (e) { lastErr = (e && e.message) || String(e); }
    if (Date.now() >= deadline) {
      /* Two miss shapes, one line each: a `urlIncludes` that never matched, and a
       * budget in which no page target was ever listed (that caller gets `null`,
       * so it cannot describe the state either). Handing back the first page
       * without a URL expectation is the documented behaviour, so it stays quiet. */
      if (urlIncludes || !fallback) {
        console.warn(`  · waitForPageTarget timeout (${ms}ms)`
          + (urlIncludes ? ` for /${urlIncludes}/` : ' (no urlIncludes)')
          + ' — returning ' + (fallback ? 'first page as fallback' : 'null')
          + (lastErr ? `, last listTargets error: ${lastErr}` : `, page urls: ${JSON.stringify(seen.slice(0, 4))}`));
      }
      return fallback;
    }
    await new Promise((r) => setTimeout(r, every));
  }
}

/**
 * Gate a boot injection on the fixture document actually being live in the
 * attached target: the URL committed, the fixture marker exists, and the parser
 * is past `loading` (a `loading` document defers boot.js to `DOMContentLoaded`,
 * so an immediate mount probe races it).
 *
 * `c` is any client exposing `evalJson` (cdp.mjs shape). Returns the probe
 * result, or `null` on timeout — callers MUST assert the result rather than
 * `await`-ing it, so a recurrence of the race reports here instead of
 * cascading into every downstream assertion.
 *
 * A timeout prints ONE `console.warn` line carrying the last probe (or the last
 * eval error) before returning `null`. The return contract is untouched — a
 * caller cannot read the line as success — but a suite that goes red on a runner
 * nobody can attach a debugger to now says whether the URL never committed, the
 * document stayed `loading`, or the marker was simply absent (LESSONS #27).
 */
export async function waitForFixtureDocument(c, hrefPart, sel, { ms = 15_000, every = 60 } = {}) {
  const probe = `({ href: location.href, ready: document.readyState, hit: !!document.querySelector(${JSON.stringify(sel)}) })`;
  const deadline = Date.now() + ms;
  let last = null;
  let lastErr = '';
  for (;;) {
    try {
      last = (await c.evalJson(probe)).value;
      lastErr = '';
      if (last && String(last.href || '').includes(hrefPart) && last.ready !== 'loading' && last.hit) return last;
    } catch (e) { last = null; lastErr = (e && e.message) || String(e); }
    if (Date.now() >= deadline) {
      console.warn(`  · waitForFixtureDocument timeout (${ms}ms) for ${JSON.stringify(sel)} on /${hrefPart}/ — last `
        + (lastErr ? `eval error: ${lastErr}` : `probe: ${JSON.stringify(last)}`));
      return null;
    }
    await new Promise((r) => setTimeout(r, every));
  }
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

/**
 * Materialize a Node-script fixture as something spawnable on every platform.
 *
 * Suites used to write `#!/usr/bin/env node` + chmod 0755 and spawn the path
 * directly — a POSIX-only contract. Windows has no shebang execution for a
 * .js file and chmod is a no-op, and spawning a `.cmd` shim requires
 * `shell: true` (EINVAL otherwise), which we refuse to introduce. The honest
 * portable form is to run the current node binary against the script.
 *
 * Callers do: const mock = writeNodeFixture(p, src); spawn(mock.command,
 * [...mock.argsPrefix, ...userArgs], {...}).
 */
export function writeNodeFixture(filePath, source, { fs } = {}) {
  const fsm = fs || { writeFileSync, chmodSync };
  if (process.platform !== 'win32') {
    fsm.writeFileSync(filePath, `#!/usr/bin/env node\n${source}`);
    try { fsm.chmodSync(filePath, 0o755); } catch {}
    return { command: filePath, argsPrefix: [] };
  }
  // Windows: keep the .js next to the requested path and run node on it.
  const jsPath = `${filePath}.js`;
  fsm.writeFileSync(jsPath, source);
  return { command: process.execPath, argsPrefix: [jsPath] };
}
