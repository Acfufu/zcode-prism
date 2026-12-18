#!/usr/bin/env node
// fonts-test.mjs — P3 font override axes (settings center, minimal two-axis).
//   0. Pure-Node (vm): zpFontSanitizeStack / zpFontNormState case table
//      (legal stacks, oversize, {}, ;, @, \, url(, empty, non-string,
//      custom-without-stack folding back to host)
//   1. Host-state default: two rows render (dual + hidden input), ZERO
//      injected style, API fonts()/fontDiagnostics() shapes
//   2. Segment switch: host→custom reveals the inline input (empty stack
//      writes no style yet), custom→host hides it
//   3. Legal stack commit (change event): #zprism-font-style carries the
//      html:root {--font-sans/--font-mono} lines and the fixture page's
//      message body / inline code / pre>code computed font-family follow;
//      :root computed --font-sans/--font-mono flip
//   4. KaTeX boundary: .katex computed font stays untouched, style never
//      mentions katex
//   5. Illegal inputs (semicolon / braces / @ / url( / oversize / backslash)
//      fall back to the host state with the inline error hint, style line
//      for that axis removed (the other axis survives)
//   6. Flip back to host removes the line; both host → style element gone
//   7. Export carries both keys; import of an illegal value falls back to
//      the host default, import of a legal value applies live
//   8. React remount (card wipe → tick remount) restores rows + style
//   9. Re-boot (new generation after delete window.__zprism) restores style
//  10. UNMOUNT_SNIPPET removes #zprism-font-style symmetrically
// Usage: node app/tools/fonts-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { readModules } from '../payload/build.mjs';
import { CdpClient, listTargets } from '../cdp.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, rmRf, waitForFixtureDocument, waitForPageTarget } from './find-chrome.mjs';

const APP_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const DAEMON_SRC = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
const UNMOUNT_SNIPPET = vm.runInNewContext(/const UNMOUNT_SNIPPET =([\s\S]*?);\s*const PORT_FILE/.exec(DAEMON_SRC)[1]);

let pass = 0;
let fail = 0;
function ok(cond, label, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { ms = 10_000, every = 60, label = '', diag = null } = {}) {
  const t0 = Date.now();
  let lastErr;
  while (Date.now() - t0 < ms) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { lastErr = e; }
    await sleep(every);
  }
  /* A timeout on a runner nobody can attach to must name the state it timed out
   * on (LESSONS #27, #24 同族). The dump is best-effort and can never mask the
   * original error — same rule sandbox-test.mjs follows for its mount waits. */
  let extra = '';
  if (diag) {
    try { extra = ' :: ' + JSON.stringify(await diag()); } catch (e) { extra = ' :: diag unavailable: ' + e.message; }
  }
  throw new Error(`timeout waiting for ${label}${lastErr ? ': ' + lastErr.message : ''}${extra}`);
}

/* ==== 0. pure-Node sanitize / normalize case table ======================== */
console.log('fonts axes sanitize (pure Node, vm-extracted module):');
{
  const mod = readModules().find((m) => m.name === '19e-fonts.js');
  ok(Boolean(mod), '19e-fonts.js is present in the MODULES manifest', mod && mod.name);
  const api = vm.runInNewContext(
    mod.text + '\n;({ sanitize: zpFontSanitizeStack, norm: zpFontNormState, MAX: FONT_STACK_MAX });',
    { window: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } },
  );
  const legal = [
    ['"ZP Sans", system-ui, sans-serif', '"ZP Sans", system-ui, sans-serif'],
    ['  Menlo, monospace  ', 'Menlo, monospace'],
    ['PingFang SC', 'PingFang SC'],
    ['"Noto Sans SC", "PingFang SC"'],
    ['A-B_c.d(e)f'],
    ['x'.repeat(160)], // exactly at the cap
  ].map((e) => (e.length === 2 ? e : [e[0], e[0]]));
  let allOk = true;
  const detail = {};
  for (const [raw, want] of legal) {
    const got = api.sanitize(raw);
    if (got !== want) { allOk = false; detail[raw.slice(0, 24)] = got; }
  }
  ok(allOk, 'legal stacks pass through trimmed (quotes, parens, dots, dash/underscore, 160-char cap)', detail);
  const illegal = [
    'x'.repeat(161), '', '   ', null, undefined, 123, {},
    'a;b', 'a{b', 'a}b', '@font face', 'url(x.ttf)', "back\\slash",
    'tabs\tkept\tlegal', // control: raw tabs ARE legal, only the trim trims
  ];
  allOk = true;
  const badDetail = {};
  for (const raw of illegal.slice(0, -1)) {
    if (api.sanitize(raw) !== null) { allOk = false; badDetail[String(raw).slice(0, 24)] = true; }
  }
  ok(allOk, 'oversize / braces / semicolons / @ / backslash / url( / empty / non-string all → null', badDetail);
  ok(api.sanitize(illegal[illegal.length - 1]) !== null, 'inner tabs are legal characters (host stacks use them)', null);
  ok(
    eq2(api.norm({ m: 'custom', v: 'Ok Font, serif' }), { m: 'custom', v: 'Ok Font, serif' }) &&
    eq2(api.norm({ m: 'custom', v: '' }), { m: 'host', v: '' }) &&
    eq2(api.norm({ m: 'custom', v: 'a;b' }), { m: 'host', v: '' }) &&
    eq2(api.norm({ m: 'host', v: 'kept' }), { m: 'host', v: 'kept' }) &&
    eq2(api.norm('garbage'), { m: 'host', v: '' }) &&
    eq2(api.norm(null), { m: 'host', v: '' }) &&
    eq2(api.norm(['x']), { m: 'host', v: '' }),
    'normState: legal custom survives, custom-without-legal-stack folds to host, junk → host default',
    { customOk: api.norm({ m: 'custom', v: 'Ok Font, serif' }), junk: api.norm('garbage') },
  );
}
function eq2(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

/* ==== headless Chrome segments ============================================ */
const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP headless Chrome font checks (Chrome not found)');
  process.exit(0);
}

const SID = 'sess_fonts-1111-2222-3333-444444444444';
const profile = mkdtempSync(join(tmpdir(), 'zprism-fonts-chrome-'));
let httpPort = 0;
const srv = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="en" class="dark"><head><title>ZCode Fonts Test</title><style>
    /* host simulation: Tailwind v4 font tokens in @layer theme + a :root:lang sibling */
    @layer theme { :root {
      --font-sans: "Host Sans UI", system-ui, sans-serif;
      --font-mono: "Host Mono Code", ui-monospace, monospace;
      --default-font-family: var(--font-sans);
      --default-mono-font-family: var(--font-mono);
    } }
    :root:lang(ja) { --font-sans: "Host Sans JP", sans-serif; }
    .md-msg { font-family: var(--font-sans, sans-serif); }
    .md-msg code { font-family: var(--font-mono, monospace); }
    pre.zp-fix-pre code { font-family: var(--default-mono-font-family, var(--font-mono)); }
    .katex { font-family: KaTeX_Math, Times, serif; }
  </style></head><body>
    <div data-testid="v4-session-pane-workspace-main" data-session-id="${SID}" data-session-lifecycle="ready">
      <div data-testid="v4-timeline">
        <p class="md-msg">hello world <code>inline_code()</code></p>
        <pre class="zp-fix-pre"><code>const x = 1;</code></pre>
        <span class="katex">E=mc^2</span>
      </div>
      <div data-testid="v4-composer"></div>
    </div>
  </body></html>`);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', () => { httpPort = srv.address().port; r(); }));

const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [`http://127.0.0.1:${httpPort}/index.html`]), {
  stdio: ['ignore', 'ignore', 'pipe'],
});
let stderr = '';
chrome.stderr.on('data', (c) => { stderr += c; });
let chromeExited = false;
chrome.once('exit', () => { chromeExited = true; });

const SETTINGS_FIXTURE = `(function(){
  var old = document.getElementById('fixture-settings-page');
  if (old) old.remove();
  var pg = document.createElement('div');
  pg.id = 'fixture-settings-page';
  pg.setAttribute('data-testid', 'settings-page');
  pg.innerHTML =
    '<aside><nav>' +
    '<button data-testid="settings-section-nav-general">General</button>' +
    '<button data-testid="settings-section-nav-appearance" aria-current="page">Appearance</button>' +
    '</nav></aside>' +
    '<section><main><div class="mx-auto"><div data-slot="card">host card</div></div></main></section>';
  document.body.appendChild(pg);
  return 'fixture-on';
})()`;
const SETTINGS_FIXTURE_OFF = `(function(){
  var old = document.getElementById('fixture-settings-page');
  if (old) old.remove();
  ['zprism-settings-card', 'zprism-settings-style', 'zprism-font-style'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.remove();
  });
  ['__zprism-font-body', '__zprism-font-code', '__zprism-settings-open', '__zprism-settings-tab'].forEach(function (k) {
    try { localStorage.removeItem(k); } catch (e) {}
  });
  return 'fixture-off';
})();`;

/* settings-card control driver (same contract as settings-center-test.mjs):
 * dual containers click the matching segment button */
const fireSetting = (id, v) => `(function(){
  var c = document.getElementById('${id}');
  if (!c) return 'no-control';
  var btn = c.querySelector('button[data-v="${v}"]');
  if (!btn) return 'no-option';
  btn.click();
  return c.getAttribute('data-value');
})()`;
/* font stack input driver (NEW control type — helper lives only in this
 * test file): native value setter + bubbling change event (blur semantics) */
const fireFontInput = (id, v) => `(function(){
  var inp = document.querySelector('#${id} .zp-sc-fontin');
  if (!inp) return 'no-input';
  var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(inp, ${JSON.stringify(v)});
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  return inp.value;
})()`;

const FONT_SNAP = `(function(){
  var st = document.getElementById('zprism-font-style');
  var cs = getComputedStyle(document.documentElement);
  var rowState = function (id) {
    var c = document.getElementById(id);
    if (!c) return null;
    var inp = c.querySelector('.zp-sc-fontin');
    return {
      val: c.getAttribute('data-value'),
      active: c.getAttribute('data-active'),
      inputHidden: inp ? inp.hidden : null,
      inputVal: inp ? inp.value : null,
      inputBad: inp ? inp.classList.contains('zp-sc-font-bad') : null,
      inputAria: inp ? inp.getAttribute('aria-label') : null,
      inputPh: inp ? inp.getAttribute('placeholder') : null,
      hostBtn: c.querySelector('button[data-v="host"]').getAttribute('aria-pressed'),
      customBtn: c.querySelector('button[data-v="custom"]').getAttribute('aria-pressed')
    };
  };
  var dsc = function (id) {
    var el = document.querySelector('[data-dsc="' + id + '"]');
    return el ? { text: el.textContent, err: el.classList.contains('zp-sc-err') } : null;
  };
  var api = window.__zprism && window.__zprism.settings;
  return {
    style: st ? st.textContent : null,
    styleMounted: Boolean(st && st.isConnected),
    katexInStyle: st ? /katex/i.test(st.textContent) : false,
    fonts: api && api.fonts ? api.fonts() : null,
    diag: api && api.fontDiagnostics ? api.fontDiagnostics() : null,
    body: rowState('zp-sc-font-body'),
    code: rowState('zp-sc-font-code'),
    dscBody: dsc('zp-sc-font-body'),
    dscCode: dsc('zp-sc-font-code'),
    sansVar: cs.getPropertyValue('--font-sans').trim(),
    monoVar: cs.getPropertyValue('--font-mono').trim(),
    msgFont: document.querySelector('.md-msg') ? getComputedStyle(document.querySelector('.md-msg')).fontFamily : null,
    inlineFont: document.querySelector('.md-msg code') ? getComputedStyle(document.querySelector('.md-msg code')).fontFamily : null,
    preCodeFont: document.querySelector('pre.zp-fix-pre code') ? getComputedStyle(document.querySelector('pre.zp-fix-pre code')).fontFamily : null,
    katexFont: document.querySelector('.katex') ? getComputedStyle(document.querySelector('.katex')).fontFamily : null,
    lsBody: localStorage.getItem('__zprism-font-body'),
    lsCode: localStorage.getItem('__zprism-font-code')
  };
})()`;
const hasSansLine = (s) => typeof s === 'string' && s.indexOf('html:root{--font-sans:') >= 0;
const hasMonoLine = (s) => typeof s === 'string' && s.indexOf('html:root{--font-mono:') >= 0;

let cdpPort = 0;
let c;
let ev = null;
/* One-shot self-report of the fixture page, read on the failure path only: document
 * identity, payload version, which font rows tied to which control ids are mounted in
 * what state, the injected style text, LS font prefs, and the computed font families
 * of the fixture's own elements (LESSONS #23: selectors/fields this suite already
 * reads, no invented tokens). */
const pageDiag = () => async () => (await ev(`(function () {
  var z = window.__zprism, st = document.getElementById('zprism-font-style');
  var cs = getComputedStyle(document.documentElement);
  var row = function (id) {
    var c = document.getElementById(id);
    if (!c) return null;
    var inp = c.querySelector('.zp-sc-fontin');
    return { val: c.getAttribute('data-value'), active: c.getAttribute('data-active'),
      hid: inp ? inp.hidden : null };
  };
  var dsc = function (id) {
    var el = document.querySelector('[data-dsc="' + id + '"]');
    return el ? el.textContent : null;
  };
  var ff = function (sel) {
    var el = document.querySelector(sel);
    return el ? getComputedStyle(el).fontFamily.slice(0, 80) : null;
  };
  var ls = function (k) { try { return localStorage.getItem(k); } catch (e) { return '?' + e.message; } };
  return {
    ready: document.readyState, href: location.href.slice(-46), vis: document.visibilityState || '?',
    z: z ? { ver: z.version, settings: typeof z.settings } : null,
    card: Boolean(document.getElementById('zprism-settings-card')),
    fix: Boolean(document.getElementById('fixture-settings-page')),
    styleOn: Boolean(st && st.isConnected), style: st ? st.textContent.slice(0, 240) : null,
    body: row('zp-sc-font-body'), code: row('zp-sc-font-code'),
    dscBody: dsc('body'), dscCode: dsc('code'),
    ls: [ls('__zprism-font-body'), ls('__zprism-font-code')],
    vars: [cs.getPropertyValue('--font-sans').trim().slice(0, 80), cs.getPropertyValue('--font-mono').trim().slice(0, 80)],
    fz: { msg: ff('.md-msg'), msgCode: ff('.md-msg code'), preCode: ff('pre.zp-fix-pre code'), katex: ff('.katex') }
  };
})()`)).value;
try {
  let ready;
  try {
    ready = await until(() => {
      const m = devToolsPortMatch(profile, stderr);
      if (m) { cdpPort = Number(m[1]); return true; }
      return false;
    }, {
      ms: 25_000, every: 100, label: 'headless Chrome devTools port',
      diag: () => ({ exitCode: chrome.exitCode, chromeExited, stderr: stderr.slice(-200) }),
    });
  } catch (e) {
    ok(false, 'headless Chrome booted with synthetic fixture page', String(e.message).split(' :: ')[0]);
    throw e;
  }
  ok(ready, 'headless Chrome booted with synthetic fixture page');

  const target = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${httpPort}` });
  if (!target) throw new Error(`no page target on cdp ${cdpPort}`);
  c = new CdpClient(target.webSocketDebuggerUrl);
  await c.connect();
  ev = (expr) => c.evalJson(expr);
  ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${httpPort}`, '[data-session-id]')), 'fixture document committed before boot injection');

  /* clean preference slate for deterministic defaults */
  await ev(`['__zprism-font-body','__zprism-font-code','__zprism-settings-open','__zprism-settings-tab'].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} }); 'slate-clean'`);

  await ev(BOOT_SRC);
  ok(await until(async () => (await ev('Boolean(window.__zprism && window.__zprism.settings)')).value === true, {
    ms: 10_000, every: 60, label: 'boot.js settings API on window', diag: pageDiag(),
  }), 'boot.js mounts the settings API before the fixture rows');
  await sleep(80);
  await ev(SETTINGS_FIXTURE);
  await ev('window.__zprism.settings.mount()');

  /* ---- 1. host-state default: rows render, zero style ------------------- */
  console.log('1. host default: rows render (dual + hidden input), zero style:');
  {
    const s = (await ev(FONT_SNAP)).value;
    ok(
      s.style === null && s.styleMounted === false &&
      s.body && s.body.val === 'host' && s.body.inputHidden === true && s.body.hostBtn === 'true' &&
      s.code && s.code.val === 'host' && s.code.inputHidden === true &&
      s.body.inputAria !== null && s.body.inputPh !== null &&
      s.sansVar.includes('Host Sans UI') && s.monoVar.includes('Host Mono Code') &&
      s.msgFont.includes('Host Sans UI') && s.preCodeFont.includes('Host Mono Code'),
      'host state: both font rows render (segments on host, inputs hidden), zero injected style, host fonts intact',
      { style: s.style, body: s.body, sansVar: s.sansVar },
    );
    ok(
      s.fonts && s.fonts.body.mode === 'host' && s.fonts.body.value === '' &&
      s.fonts.code.mode === 'host' && s.fonts.applied === false &&
      s.diag && s.diag.body.mode === 'host' && s.diag.body.len === 0 &&
      s.diag.code.mode === 'host' && s.diag.applied === false && s.diag.styleLen === 0,
      'settings.fonts()/fontDiagnostics() expose the host-state shape',
      { fonts: s.fonts, diag: s.diag },
    );
  }

  /* ---- 2. segment switch reveals the input, empty custom writes nothing - */
  console.log('2. dual segment toggle: input reveal, empty custom = no style:');
  {
    const r = (await ev(fireSetting('zp-sc-font-body', 'custom'))).value;
    let s = (await ev(FONT_SNAP)).value;
    ok(
      r === 'custom' && s.body.val === 'custom' && s.body.active === '1' &&
      s.body.customBtn === 'true' && s.body.inputHidden === false &&
      s.style === null && s.fonts.applied === false &&
      JSON.parse(s.lsBody).m === 'custom',
      'flipping body to custom reveals the inline input; empty stack keeps #zprism-font-style absent; LS stores {m:custom}',
      { r, body: s.body, fonts: s.fonts, lsBody: s.lsBody },
    );
    const back = (await ev(fireSetting('zp-sc-font-body', 'host'))).value;
    s = (await ev(FONT_SNAP)).value;
    ok(
      back === 'host' && s.body.inputHidden === true && s.style === null,
      'flipping back to host hides the input again (host keeps v for restore)',
      { back, inputHidden: s.body.inputHidden },
    );
  }

  /* ---- 3. legal commit → style + computed fonts follow ------------------ */
  console.log('3. legal stack commit: html:root style + computed font-family follow:');
  {
    const STACK_BODY = '"ZP Sans Test", system-ui, sans-serif';
    await ev(fireSetting('zp-sc-font-body', 'custom'));
    const v1 = (await ev(fireFontInput('zp-sc-font-body', STACK_BODY))).value;
    let s = (await ev(FONT_SNAP)).value;
    ok(
      v1 === STACK_BODY &&
      hasSansLine(s.style) && !hasMonoLine(s.style) &&
      s.style.indexOf('html:root{--font-sans:"ZP Sans Test", system-ui, sans-serif}') >= 0 &&
      s.sansVar.includes('ZP Sans Test') && s.msgFont.includes('ZP Sans Test') &&
      s.inlineFont.includes('Host Mono Code') && s.preCodeFont.includes('Host Mono Code') &&
      s.diag.applied === true && s.diag.body.mode === 'custom' && s.diag.body.len === STACK_BODY.length,
      'body commit writes html:root{--font-sans:...} into #zprism-font-style; message body computed font follows; code axes untouched',
      { style: s.style, msgFont: s.msgFont, diag: s.diag },
    );
    await ev(fireSetting('zp-sc-font-code', 'custom'));
    const v2 = (await ev(fireFontInput('zp-sc-font-code', '"ZP Mono Test", ui-monospace, monospace'))).value;
    s = (await ev(FONT_SNAP)).value;
    ok(
      hasSansLine(s.style) && hasMonoLine(s.style) &&
      s.style.indexOf('html:root{--font-mono:"ZP Mono Test", ui-monospace, monospace}') >= 0 &&
      s.monoVar.includes('ZP Mono Test') &&
      s.inlineFont.includes('ZP Mono Test') && s.preCodeFont.includes('ZP Mono Test') &&
      s.msgFont.includes('ZP Sans Test'),
      'code commit adds the --font-mono line; inline + pre>code computed fonts follow; body line survives',
      { style: s.style, preCodeFont: s.preCodeFont },
    );
  }

  /* ---- 4. KaTeX boundary ------------------------------------------------- */
  console.log('4. KaTeX keeps its hardcoded formula fonts:');
  {
    const s = (await ev(FONT_SNAP)).value;
    ok(
      s.katexFont.includes('KaTeX_Math') && s.katexInStyle === false,
      '.katex computed font-family is untouched and the style never mentions katex',
      { katexFont: s.katexFont, katexInStyle: s.katexInStyle },
    );
  }

  /* ---- 5. illegal commits fall back to host with inline error ------------ */
  console.log('5. illegal stacks (;/{}//@/url(/oversize/backslash) fall back to host:');
  {
    const cases = [
      ['"Bad", then; drop tables', 'semicolon'],
      ['brace{stack}', 'braces'],
      ['@font face stack', 'at-sign'],
      ['url(evil.ttf), serif', 'url()'],
      ['x'.repeat(161), 'oversize-161'],
      ['back\\slash', 'backslash'],
    ];
    let allOk = true;
    const detail = {};
    for (const [stack, name] of cases) {
      await ev(fireFontInput('zp-sc-font-body', stack));
      const s = (await ev(FONT_SNAP)).value;
      const good =
        s.body.val === 'host' && s.body.hostBtn === 'true' &&
        s.dscBody && s.dscBody.err === true &&
        !hasSansLine(s.style) && hasMonoLine(s.style) && // other axis survives
        s.msgFont.includes('Host Sans UI'); // body font fell back to host
      const visible = s.body.inputHidden === false; // error keeps the input open
      const badClass = s.body.inputBad === true;
      if (!(good && visible && badClass)) { allOk = false; detail[name] = { val: s.body.val, err: s.dscBody && s.dscBody.err, visible, badClass, sansLine: hasSansLine(s.style) }; }
      // LS must be back to host while keeping the last legal stack value
      const ls = JSON.parse(s.lsBody);
      if (ls.m !== 'host' || !/ZP Sans Test/.test(ls.v)) { allOk = false; detail[name + '-ls'] = ls; }
    }
    ok(allOk, 'every illegal stack: axis → host, inline error hint + bad input style, sans line removed, mono line & host font restored, LS keeps last legal v', detail);
    // restore a legal body stack for the following segments
    await ev(fireFontInput('zp-sc-font-body', '"ZP Sans Test", system-ui, sans-serif'));
    const s = (await ev(FONT_SNAP)).value;
    ok(
      hasSansLine(s.style) && s.dscBody.err === false && s.dscBody.text.indexOf('invalid') < 0,
      'a follow-up legal commit clears the error hint and re-applies the sans line',
      { style: s.style, dscBody: s.dscBody },
    );
  }

  /* ---- 6. flip back to host removes lines; both host → style gone -------- */
  console.log('6. host flips remove lines; both-host removes the element:');
  {
    await ev(fireSetting('zp-sc-font-body', 'host'));
    let s = (await ev(FONT_SNAP)).value;
    ok(
      !hasSansLine(s.style) && hasMonoLine(s.style) && s.styleMounted === true &&
      s.msgFont.includes('Host Sans UI') && s.sansVar.includes('Host Sans UI'),
      'body back to host: sans line removed, host body font restored, mono line stays',
      { style: s.style, msgFont: s.msgFont },
    );
    await ev(fireSetting('zp-sc-font-code', 'host'));
    s = (await ev(FONT_SNAP)).value;
    ok(
      s.style === null && s.styleMounted === false && s.fonts.applied === false &&
      s.preCodeFont.includes('Host Mono Code'),
      'both axes host: #zprism-font-style is removed entirely (zero-injection state)',
      { style: s.style, styleMounted: s.styleMounted, fonts: s.fonts, preCodeFont: s.preCodeFont },
    );
  }

  /* ---- 7. export carries both keys; import validates --------------------- */
  console.log('7. whitelist export/import of the two font keys:');
  {
    const exp = (await ev(`(function(){
      var o = JSON.parse(window.__zprism.settings.exportPrefs());
      return { body: o.settings['__zprism-font-body'], code: o.settings['__zprism-font-code'], keys: Object.keys(o.settings).length };
    })()`)).value;
    ok(
      exp.keys === 27 && exp.body && exp.body.m === 'host' && exp.code && exp.code.m === 'host',
      'export carries both font keys (host defaults after section 6 reset-by-hand; 27 = 18 local prefs + 9 bridge keys incl. thought-trigger and hudWidth)',
      exp,
    );
    const bad = (await ev(`window.__zprism.settings.importPrefs(JSON.stringify({ '__zprism-font-body': { m: 'custom', v: 'bad;{stack}' } }))`)).value;
    let s = (await ev(FONT_SNAP)).value;
    ok(
      bad.ok === true && bad.applied === 1 && s.body.val === 'host' && s.style === null,
      'import of an illegal font value falls back to the host default (no style)',
      { bad, style: s.style },
    );
    const good = (await ev(`window.__zprism.settings.importPrefs(JSON.stringify({ settings: { '__zprism-font-code': { m: 'custom', v: 'Import Mono, monospace' } } }))`)).value;
    s = (await ev(FONT_SNAP)).value;
    ok(
      good.ok === true && good.applied === 1 && hasMonoLine(s.style) &&
      s.style.indexOf('html:root{--font-mono:Import Mono, monospace}') >= 0 &&
      s.preCodeFont.includes('Import Mono'),
      'import of a legal font value applies live (code axis via wrapped {settings} form)',
      { good, style: s.style, preCodeFont: s.preCodeFont },
    );
  }

  /* ---- 8. React remount restores rows + style ---------------------------- */
  console.log('8. React remount (card wipe → tick remount → state restored):');
  {
    await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      if (card) card.remove();
      return 'wiped';
    })()`);
    const came = await until(async () => {
      await ev('window.__zprism.settings.mount()');
      return (await ev(`!!document.getElementById('zp-sc-font-code')`)).value === true;
    }, { ms: 3000, every: 100, label: 'remounted settings card rows (zp-sc-font-code)', diag: pageDiag() });
    const s = (await ev(FONT_SNAP)).value;
    ok(
      came && s.code.val === 'custom' && s.code.inputHidden === false &&
      s.code.inputVal === 'Import Mono, monospace' && s.styleMounted === true && hasMonoLine(s.style),
      'remounted card restores the custom segment, input value and the injected style',
      { came, code: s.code, style: s.style },
    );
  }

  /* ---- 9. re-boot (new generation) restores style ------------------------ */
  console.log('9. re-boot after delete window.__zprism (new generation) restores style:');
  {
    await ev(`(function(){ try { delete window.__zprism; } catch (e) { window.__zprism = undefined; } return 'api-dropped'; })()`);
    await ev(BOOT_SRC); // zpStart: sweep → gen bump → fontsBuild re-applies
    await sleep(80);
    const s = (await ev(FONT_SNAP)).value;
    ok(
      s.styleMounted === true && hasMonoLine(s.style) &&
      s.code && s.code.val === 'custom' && s.code.inputVal === 'Import Mono, monospace' &&
      s.preCodeFont.includes('Import Mono') &&
      s.fonts && s.fonts.code.mode === 'custom',
      'fresh generation sweeps and re-applies #zprism-font-style from LS (idempotent restore)',
      { style: s.style, code: s.code, fonts: s.fonts },
    );
  }

  /* ---- 10. UNMOUNT_SNIPPET clears the style ------------------------------ */
  console.log('10. UNMOUNT_SNIPPET removes #zprism-font-style:');
  {
    await ev(UNMOUNT_SNIPPET);
    const s = (await ev(FONT_SNAP)).value;
    ok(
      s.style === null && s.styleMounted === false &&
      (await ev(`typeof window.__zprism`)).value === 'undefined',
      'daemon unmount snippet clears the injected font style along with the API',
      { style: s.style, apiGone: true },
    );
  }

  await ev(SETTINGS_FIXTURE_OFF);
  if (c) c.close();
} finally {
  try { if (c) c.close(); } catch {}
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  try { rmRf(profile); } catch {}
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
