#!/usr/bin/env node
// omni-linkify-test.mjs — offline Headless Chrome suite for the omni chat
// linkifier's token recognition (the shape regexes + the known-extension
// semantic gate in app/payload/src/11-omni.js):
//   1. Plain relative/absolute file paths with known extensions light up
//   2. Bare URLs and localhost[:port] light up as urls
//   3. Model ids like magpie/workbuddy-ai/glm-5.3-flash stay PLAIN text
//      (the `.3` "extension" is not a known ext) — v0.17.x regression anchor
//   4. Rejection happens BEFORE overlap resolution: a bogus candidate does
//      not shadow an overlapping real path
//   5. Dotfiles (`.zshrc`), trailing-punct peel and #L line suffixes behave
//   6. Unknown-but-plausible extensions (e.g. .xyz) stay plain — whitelist,
//      not shape-only
//   7. Scanning stays zero-DOM-mutation (Highlight registry only)
//
// Zero touch on live ZCode. Usage: node app/tools/omni-linkify-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, rmRf } from './find-chrome.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const BOOT_VERSION = (BOOT_SRC.match(/PRISM_VERSION = '([^']+)'/) || [])[1] || '0';

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 8_000, stepMs = 60) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const val = await fn();
    if (val) return val;
    await sleep(stepMs);
  }
  return false;
}

const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP: headless Chrome binary not found');
  process.exit(0);
}

console.log('Omni chat linkifier token recognition (headless Chrome):');

const profile = mkdtempSync(join(tmpdir(), 'zprism-omni-link-'));
let portHttp = 0;

/* static page carrying a host-shaped conversation root; each line is a text
 * node inside its own <div> so scans are independently countable */
const CASES = [
  // [id, text, expectUrls, expectPaths]
  ['c-rel', '改动 src/app/omni.js 后跑 ../../escape.md', 0, 2],
  ['c-abs', '配置在 /Users/me/proj/app/config.json 里', 0, 1],
  // note: one URL per text node is pre-existing collect() semantics (the
  // 'url' regex breaks after its first match), so c-url expects exactly 1
  ['c-url', '文档见 https://example.com/run 与 https://x.dev 展示', 1, 0],
  ['c-local', '网关 localhost:46200/viewer 可看', 1, 0],
  ['c-model', '已切换 magpie/workbuddy-ai/glm-5.3-flash 完成', 0, 0],
  ['c-model2', '对比 gpt-4.1 与 claude-opus-4.5 的输出', 0, 0],
  ['c-readme', '改 src/README.md 与 docs/guide.pdf 再提交', 0, 2],
  ['c-unknown', '产物存 output/result.xyz 与 backup.old9 里', 0, 0],
  ['c-line', '重点看 src/app/data.mjs:120-180 与 src/app/omni.js#L32-L40', 0, 2],
  // Windows spellings: the shape regexes used to be POSIX-only (`\/` bodies),
  // so `C:\..\a.ts` never reached the hit test and the whole omni layer
  // (highlight → menu → open-with) stayed dark on that host
  ['c-win', '打开 C:\\Users\\me\\proj\\demo.ts:42:7 看看', 0, 1],
  ['c-win-fwd', '保存到 C:/Users/me/proj/demo.ts 里', 0, 1],
  ['c-win-rel', '改 src\\app\\omni.js 就行', 0, 1],
  // adjacency forms: the REL lookbehind class used to spell `.-\\`, which
  // regex reads as the range U+002E–U+005C — silently swallowing `= < > ; ,`
  // and killing paths glued to punctuation or tag brackets
  ['c-punct-eq', 'x=src/app/omni.js', 0, 1],
  ['c-punct-tag', '<src/app/omni.js>', 0, 1],
  ['c-punct-quote', '"src/app/omni.js"', 0, 1],
  // UNC is a remote share: the gateway hard-rejects those (isRemoteSharePath),
  // so it must stay plain instead of offering a menu that always 403s
  ['c-unc', '共享 \\\\srv\\share\\a.ts 不可用', 0, 0],
];
const FIXTURE_HTML = `<!doctype html><html class="dark"><head><style>
  html, body { margin: 0; padding: 0; background: #111; color: #eee; font-family: monospace; }
</style></head><body>
<div id="root"></div>
<div data-testid="conversation">
${CASES.map(([id, text]) => `  <div data-omni-case="${id}">${text}</div>`).join('\n')}
</div>
</body></html>`;

const srv = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(FIXTURE_HTML);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', () => { portHttp = srv.address().port; r(); }));
const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
  `http://127.0.0.1:${portHttp}/index.html`,
]), { stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
chrome.stderr.on('data', (c) => { stderr += c; });

try {
  let cdpPort = 0;
  await waitFor(() => {
    const m = devToolsPortMatch(profile, stderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, 25_000, 100);
  let t = null;
  await waitFor(async () => {
    if (!cdpPort) return false;
    t = (await listTargets(cdpPort)).find((x) => x.type === 'page') || null;
    return Boolean(t && t.webSocketDebuggerUrl);
  }, 25_000, 100);
  if (!t) throw new Error(`no page target on cdp ${cdpPort} (stderr tail: ${stderr.slice(-200)})`);
  const c = new CdpClient(t.webSocketDebuggerUrl);
  await c.connect();
  // wait for the served page's own marker + non-loading readyState (about:blank
  // also reports readyState complete, while 'loading' defers boot.js to DOMContentLoaded)
  await waitFor(async () => (await c.evalJson(`document.readyState !== 'loading' && !!document.querySelector('[data-omni-case]')`)).value === true, 15_000, 50);
  await c.evalJson(BOOT_SRC);
  await waitFor(async () => Boolean((await c.evalJson(`window.__zprism && window.__zprism.version`)).value), 10_000, 50);
  const mounted = await c.evalJson(`({ ver: window.__zprism && window.__zprism.version })`);
  ok(mounted.value?.ver === BOOT_VERSION, 'boot.js mounts', mounted.value);

  // counts are cumulative omniCounts; assert per-case deltas via dedicated
  // scans: enable scan, then read stats + per-node registry membership
  const scanRes = await c.evalJson(`(function(){
    var o = window.__zprism && window.__zprism.omni;
    if (!o) return JSON.stringify({ err: 'no omni api' });
    var st = o.scan();
    return JSON.stringify({ urls: st.urls, paths: st.paths, tracked: o.stats().tracked });
  })()`);
  const first = JSON.parse(scanRes.value || '{}');
  ok(!first.err && first.tracked > 0, 'omniScan runs and tracks tokens', scanRes.value);

  /* per-case assertion: scan() atomically swaps omniCounts to the CURRENT
   * DOM's fresh counts (reset+swap inside omniScan), so rebuilding the
   * conversation to a single line and rescanning yields exact per-line
   * numbers. scan() is synchronous; the MutationObserver path is debounced
   * 200ms so it cannot interleave. */
  const caseStats = [];
  for (const [id, text] of CASES) {
    const r = await c.evalJson(`(function(){
      var o = window.__zprism.omni;
      var conv = document.querySelector('[data-testid="conversation"]');
      conv.innerHTML = '';
      var line = document.createElement('div');
      line.setAttribute('data-omni-case', '${id}');
      line.textContent = ${JSON.stringify(text)};
      conv.appendChild(line);
      var st = o.scan();
      return JSON.stringify({ id: '${id}', urls: st.urls, paths: st.paths });
    })()`);
    caseStats.push(JSON.parse(r.value || '{}'));
  }

  const byId = Object.fromEntries(caseStats.map((s) => [s.id, s]));
  for (const [id, , expectUrls, expectPaths] of CASES) {
    const s = byId[id] || {};
    ok((s.urls || 0) === expectUrls && (s.paths || 0) === expectPaths,
      `case ${id}: ${expectUrls} url + ${expectPaths} path`, JSON.stringify(s));
  }
  // and the specific regression anchors
  ok((byId['c-model'] || {}).urls === 0 && (byId['c-model'] || {}).paths === 0,
    'model id line stays completely dark', JSON.stringify(byId['c-model']));
  ok((byId['c-rel'] || {}).paths === 2, 'two known-ext relative paths still light up', JSON.stringify(byId['c-rel']));
  ok((byId['c-url'] || {}).urls === 1 && (byId['c-url'] || {}).paths === 0,
    'urls still light up (gate never touches url candidates)', JSON.stringify(byId['c-url']));

  /* a count alone cannot tell "C:\..\a.ts" from the drive-less remainder the
   * old POSIX regex matched (`/Users/me/a.ts` inside it) — pin the exact
   * tracked token so a partial match can never pass as a whole path */
  const winToken = await c.evalJson(`(function(){
    var conv = document.querySelector('[data-testid="conversation"]');
    conv.innerHTML = '';
    var line = document.createElement('div');
    line.textContent = '看 C:\\\\Users\\\\me\\\\proj\\\\demo.ts:42:7 这行';
    conv.appendChild(line);
    window.__zprism.omni.scan();
    return window.__zprism.omni._debug(0, 0).tracked;
  })()`);
  ok(winToken.value?.some((t) => t.raw === 'C:\\Users\\me\\proj\\demo.ts'),
    'the tracked Windows token keeps its drive letter (not just the tail)', winToken.value);

  /* adjacency: a count cannot see this one — the ABS alternative still matches
   * the `/app/omni.js` tail, so the broken lookbehind yields the SAME count
   * with a truncated token. Pin the exact tracked token instead. */
  const adjacency = await c.evalJson(`(function(){
    var conv = document.querySelector('[data-testid="conversation"]');
    var out = {};
    ['x=src/app/omni.js', '<src/app/omni.js>', '"src/app/omni.js"'].forEach(function (txt, i) {
      conv.innerHTML = '';
      var line = document.createElement('div');
      line.textContent = txt;
      conv.appendChild(line);
      window.__zprism.omni.scan();
      var tr = window.__zprism.omni._debug(0, 0).tracked;
      out['case' + i] = tr.length ? tr[0].raw : null;
    });
    return out;
  })()`);
  ok(adjacency.value?.case0 === 'src/app/omni.js' &&
     adjacency.value?.case1 === 'src/app/omni.js' &&
     adjacency.value?.case2 === 'src/app/omni.js',
    'a relative path glued to = < > or quotes keeps its first segment', adjacency.value);

  // zero DOM mutation: after the per-case rebuild loop the conversation holds
  // only the LAST case's line — assert on it (still one unsplit text node,
  // no element children; the linkifier itself never mutates text)
  const dom = await c.evalJson(`(function(){
    var el = document.querySelector('[data-testid="conversation"] > div');
    return el && el.firstChild && el.firstChild.nodeType === 3 && el.children.length === 0 ? 'clean' : 'mutated';
  })()`);
  ok(dom.value === 'clean', 'zero DOM mutation (text node intact)', dom.value);

  // excluded ancestors (<code>, <pre>, [data-zprism-owned]) stay excluded even
  // after regex pre-filtering runs ahead of el.closest(OMNI_EXCLUDE_SEL)
  const excl = await c.evalJson(`(function(){
    var conv = document.querySelector('[data-testid="conversation"]');
    conv.innerHTML = '<div><code>src/app/omni.js</code> <pre>https://example.com/run</pre> <span data-zprism-owned="1">/Users/me/proj/app/config.json</span></div>';
    var st = window.__zprism.omni.scan();
    return { urls: st.urls, paths: st.paths };
  })()`);
  ok(excl.value?.urls === 0 && excl.value?.paths === 0, 'excluded ancestors (code/pre/owned) remain ignored', excl.value);

  /* Windows drive path end-to-end through the resolve layer: `omni.meta()`
   * round-trips wsRoot, and a relative link must join with the host's own
   * separator (a POSIX-only split emitted the mixed `C:\ws/proj/rel`). */
  const winMeta = await c.evalJson(`(function(){
    var o = window.__zprism.omni;
    o.setMeta({ baseUrl: 'http://127.0.0.1:1', token: 'x'.repeat(32), wsRoot: 'C:\\\\ws\\\\proj' });
    var kept = o.meta();
    o.panel.open('src\\\\app\\\\omni.js');
    var frame = document.getElementById('zp-omni-frame');
    var src = frame ? frame.getAttribute('src') : '';
    o.panel.close();
    o.setMeta(null);
    var q = src.split('path=')[1] || '';
    return { wsRoot: kept && kept.wsRoot, resolved: decodeURIComponent(q.split('&')[0] || '') };
  })()`);
  ok(winMeta.value?.wsRoot === 'C:\\ws\\proj',
    'omni.setMeta keeps a Windows drive wsRoot (was POSIX-only validated)', winMeta.value);
  ok(winMeta.value?.resolved === 'C:\\ws\\proj\\src\\app\\omni.js',
    'relative link joins a Windows wsRoot with backslashes and keeps the drive prefix', winMeta.value);

  /* the POSIX root marker has to survive the same segment walk — dropping the
   * empty first segment used to be invisible because it was kept as a part */
  const posixMeta = await c.evalJson(`(function(){
    var o = window.__zprism.omni;
    o.setMeta({ baseUrl: 'http://127.0.0.1:1', token: 'x'.repeat(32), wsRoot: '/Users/me/proj' });
    o.panel.open('src/app/omni.js');
    var frame = document.getElementById('zp-omni-frame');
    var src = frame ? frame.getAttribute('src') : '';
    o.panel.close();
    o.setMeta(null);
    var q = src.split('path=')[1] || '';
    return decodeURIComponent(q.split('&')[0] || '');
  })()`);
  ok(posixMeta.value === '/Users/me/proj/src/app/omni.js',
    'relative link still joins a POSIX wsRoot with a single leading slash', posixMeta.value);
} finally {
  try { process.kill(chrome.pid, 'SIGKILL'); } catch {}
  srv.close();
  await rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
