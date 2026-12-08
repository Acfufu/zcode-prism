#!/usr/bin/env node
// uitest-v09.mjs — live ZCode regression for v0.9.0 MCP iframe injection.
// Precondition (declared skip, not a red): a REAL `zcode-sandbox://plugin-*`
// iframe target must be open — the host only mounts one for an active MCP App /
// Gen UI / Extension View panel (插件市场 → 「打开」, e.g. PDF / 演示文档).
// Synthetic `zcode-sandbox://` iframes never create a CDP target, so the suite
// cannot manufacture this state itself.
//
// The daemon STAYS ACTIVE so §1 proves the production injection path
// (`syncSandboxesNow` → `attachToSandboxes`). `window.__zprismTestLease` — the
// switch `pollSandboxTheme` checks (`daemon.mjs` TEST_LEASE_EXPR) — is claimed,
// but it only gates the daemon's theme READ: its cached-snapshot WRITE still
// lands, measured to revert a manual `apply()` within 300ms. So each capture
// below re-applies its snapshot and reads the guest's own state back to
// attribute the write (docs/HOST_FACTS.md 事实 38, app/tools/AGENTS.md §2.7⑧).
// Env: ZPRISM_TEST_PORT (or auto-discovers DevToolsActivePort), ZPRISM_TEST_ROOT.
import { join } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { CdpClient, listTargets, mainRendererPages, sandboxIframeTargets } from '../cdp.mjs';
import { readStampedSandbox, bootHash } from './boot-stamp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT) || Number(
  readFileSync(join(homedir(), 'Library/Application Support/ZCode/session/DevToolsActivePort'), 'utf8').split('\n')[0],
);
const rootDir = process.env.ZPRISM_TEST_ROOT || '/tmp/zprism-it09';
mkdirSync(join(rootDir, 'logs'), { recursive: true });

const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) { console.error('no renderer target'); process.exit(1); }
const sandboxes = sandboxIframeTargets(targets);
if (!sandboxes.length) {
  console.log('SKIP  uitest-v09 (declared): no live zcode-sandbox://plugin-* iframe target — open a Gen-UI / MCP App panel (插件市场 → 打开, e.g. PDF) and re-run');
  console.log('\nSUMMARY: 0/0 passed, 1 declared skip');
  process.exit(0);
}

const page = pages[0];
const c = new CdpClient(page.webSocketDebuggerUrl);
await c.connect();
// Closing a plugin TAB retains its <webview> at 0x0 with the OOPIF target still
// listed, so `sandboxes[0]` can be a dead-but-mounted panel whose pixels can never
// move. Prefer the instance the host actually paints.
const sbId = (url) => {
  const i = String(url || '').indexOf('/instance/');
  return i < 0 ? '' : String(url).slice(i + '/instance/'.length).split('/')[0];
};
const painted = new Set(((await c.evalJson(`(function(){
  return Array.from(document.querySelectorAll('webview[data-testid="plugin-ui-webview"]')).filter(function(w){
    var r = w.getBoundingClientRect(); return r.width >= 8 && r.height >= 8;
  }).map(function(w){ var s = String(w.getAttribute('src') || ''); var i = s.indexOf('/instance/');
    return i < 0 ? '' : s.slice(i + 10).split('/')[0]; });
})()`)).value || []).filter(Boolean));
const sb = sandboxes.find((s) => painted.has(sbId(s.url))) || sandboxes[0];
if (sandboxes.length > 1) {
  console.log(`NOTE  ${sandboxes.length} live sandbox OOPIF targets — using ${sbId(sb.url)} (${painted.has(sbId(sb.url)) ? 'painted' : 'retained-hidden, pixel sections declared-skip'})`);
}
const sbc = new CdpClient(sb.webSocketDebuggerUrl);
await sbc.connect();

const BOOT = readFileSync(new URL('../payload/boot.js', import.meta.url), 'utf8');
const SANDBOX = readStampedSandbox(new URL('../payload/sandbox.js', import.meta.url));
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
const SANDBOX_VERSION = (SANDBOX.match(/SANDBOX_VERSION = '([^']+)'/) || [])[1];
const EXPECT_BOOT_HASH = bootHash(BOOT);
const EXPECT_SANDBOX_HASH = bootHash(readFileSync(new URL('../payload/sandbox.js', import.meta.url), 'utf8'));

const results = [];
const skips = [];
const skip = (name, why) => { skips.push(name); console.log(`SKIP  ${name} (declared): ${why}`); };
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + JSON.stringify(detail) : ''}`);
};
const ev = (expr) => c.evalJson(expr);
const sev = (expr) => sbc.evalJson(expr);
const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
// Pixels of the sandbox guest are NOT reachable through CDP here, and the suite
// says so instead of dressing up a proxy as evidence:
//   ① `Page.captureScreenshot` on an OOPIF target is rejected by Electron 44
//      ("Command can only be executed on top-level targets");
//   ② clipping the HOST page over the live <webview> rect returns a FLAT fill —
//      measured 2026-12-08: 2576x3784 clip, 1 distinct colour over 199k sampled
//      pixels, value tracking the theme token — so it reports the background
//      behind the guest, never the guest's rendering; and that fill is
//      intermittently STALE (the ember clip still carried the previous `prism`
//      colour while the guest DOM already reported `data-zprism-theme="ember"`).
// So the direct proof for the guest is its own computed-style movement (§3–§5
// token equality + the three-states-apart check below), and the panel bitmaps
// saved here are informational only. See docs/HOST_FACTS.md.
// The <webview> hosting the CHOSEN OOPIF instance, not the first one in <body>.
const SB_INSTANCE = sbId(sb.url);
const SAFE_INSTANCE = /^[A-Za-z0-9_-]*$/.test(SB_INSTANCE) ? SB_INSTANCE : '';
const FIND = `var all = Array.from(document.querySelectorAll('webview[data-testid="plugin-ui-webview"]'));
    var w = ${SAFE_INSTANCE ? `all.find(function(x){ return String(x.getAttribute('src') || '').indexOf("/instance/${SAFE_INSTANCE}/") >= 0; })` : 'null'} || all[0];`;
const panelFill = async (name) => {
  const clip = (await ev(`(function(){
    ${FIND}
    if (!w) return null;
    var r = w.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return null;
    return { x: Math.max(0, r.left), y: Math.max(0, r.top), width: r.width, height: r.height, scale: 2 };
  })()`)).value;
  if (!clip) return null;
  const res = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip });
  const buf = res?.result?.data ? Buffer.from(res.result.data, 'base64') : null;
  if (!buf || buf.length < 512) return null;
  writeFileSync(join(rootDir, 'logs', `v09-panel-${name}.png`), buf);
  return createHash('sha256').update(buf).digest('hex').slice(0, 16);
};
const shotHost = async (name) => {
  const file = join(rootDir, 'logs', `${name}.png`);
  await c.screenshot(file);
  return existsSync(file) ? digest(file) : null;
};

const scopesRead = await ev('window.__zprism && window.__zprism.getScopes ? window.__zprism.getScopes() : null');
const origScopes = scopesRead.value;
if (!origScopes || typeof origScopes.dark !== 'string' || typeof origScopes.light !== 'string') {
  console.log(`SKIP  uitest-v09 (declared): host getScopes() unreadable (${scopesRead.error || JSON.stringify(origScopes)}) — the suite would mutate the user's presets with nothing to restore them from`);
  console.log('\nSUMMARY: 0/0 passed, 1 declared skip');
  c.close();
  sbc.close();
  process.exit(0);
}

try {
  /* 1. generation must be pinned on BOTH sides before anything is asserted */
  const hostGen = (await ev('(function(){ var z = window.__zprism; return z ? { v: z.version, hash: z.hash || null } : null; })()')).value;
  check(`live host payload is the boot.js under test (v${BOOT_VERSION} #${EXPECT_BOOT_HASH})`,
    !!hostGen && hostGen.v === BOOT_VERSION && hostGen.hash === EXPECT_BOOT_HASH, hostGen);
  if (!hostGen || hostGen.hash !== EXPECT_BOOT_HASH) {
    console.log('\nHARD STOP: assertions on a stale generation prove nothing (app/tools/AGENTS.md §0).');
    console.log('\nSUMMARY: 0/1 passed');
    process.exit(1);
  }

  /* 1b. the mount we are about to exercise must be the DAEMON's, not ours:
   * this read happens before any eval in this process and before the lease. */
  const sbState = (await sev('window.__zprismSandbox ? window.__zprismSandbox.state() : null')).value;
  check('daemon-injected sandbox payload is live in the OOPIF',
    Boolean(sbState) && sbState.version === SANDBOX_VERSION && sbState.hash === EXPECT_SANDBOX_HASH && sbState.styleMounted && sbState.activeRules,
    sbState);
  const sbMeta = (await sev('({ title: document.title, url: location.href.slice(0, 96) })')).value;
  /* Closing the plugin TAB does not destroy the sandbox: the host RETAINS the
   * <webview data-zcode-retained-sandbox> at 0x0 for reuse, so an OOPIF target
   * can exist while nothing is painted. Pixels then cannot be manufactured, and
   * the bitmap section is declared-skipped instead of faked or failed. */
  const panelGeom = (await ev(`(function(){
    ${FIND}
    if (!w) return null;
    var r = w.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), offset: Boolean(w.offsetParent) };
  })()`)).value;
  const canPaint = Boolean(panelGeom) && panelGeom.w >= 8 && panelGeom.h >= 8;
  if (!canPaint) console.log(`NOTE  plugin webview paints nothing (${JSON.stringify(panelGeom)}) — retained-but-hidden OOPIF; token sections below still run`);
  // as-found pixels: the baseline the manufactured states must visibly move from
  const asFound = (await sev(`(function(){
    var z = window.__zprismSandbox, cs = getComputedStyle(document.documentElement);
    return { state: z ? z.state() : null, bgPrimary: cs.getPropertyValue('--color-background-primary').trim(),
             zAccent: cs.getPropertyValue('--z-accent').trim(), attr: document.documentElement.getAttribute('data-zprism-theme') };
  })()`)).value;
  const fillAsFound = canPaint ? await panelFill('as-found') : null;
  console.log(`evidence: sandbox target ${sb.id} = ${JSON.stringify(sbMeta)} (as-found theme ${asFound.state?.theme}/${asFound.state?.dark} sig ${asFound.state?.sig} bg ${asFound.bgPrimary})`);

  /* claim the lease so the daemon's 800ms theme poll cannot race these applies */
  await ev(`window.__zprismTestLease = { owner: 'uitest-v09', until: Date.now() + 180000 }; 'leased'`);

  /* 2. host sandboxTheme() contract */
  const snap = (await ev('window.__zprism && window.__zprism.sandboxTheme ? window.__zprism.sandboxTheme() : null')).value;
  check('host sandboxTheme() exposes MCP + Gen-UI + panel vars',
    Boolean(snap && snap.vars && snap.vars['--color-background-primary'] && snap.vars['--color-text-info'] && snap.vars['--gen-ui-primary'] && snap.vars['--z-agent']),
    snap && { theme: snap.theme, dark: snap.dark, count: Object.keys(snap.vars || {}).length });

  /* 3. live forest theme propagation into zcode-sandbox iframe */
  await ev(`window.__zprism.setScopeTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light', 'forest')`);
  const forestSnap = (await ev('window.__zprism.sandboxTheme()')).value;
  await sev(`window.__zprismSandbox.apply(${JSON.stringify(forestSnap)})`);
  const forestRead = (await sev(`(function(){
    var cs = getComputedStyle(document.documentElement);
    return {
      attr: document.documentElement.getAttribute('data-zprism-theme'),
      bgPrimary: cs.getPropertyValue('--color-background-primary').trim(),
      bgSecondary: cs.getPropertyValue('--color-background-secondary').trim(),
      textInfo: cs.getPropertyValue('--color-text-info').trim(),
      zAgent: cs.getPropertyValue('--z-agent').trim(),
      zAccent: cs.getPropertyValue('--z-accent').trim()
    };
  })()`)).value;
  check('forest applied inside live sandbox iframe',
    forestRead.attr === 'forest' &&
    forestRead.bgPrimary === forestSnap.vars['--color-background-primary'] &&
    forestRead.textInfo === forestSnap.vars['--color-text-info'] &&
    forestRead.zAgent === forestSnap.vars['--color-brand'],
    forestRead);
  const fillForest = canPaint ? await panelFill('forest') : null;
  const hostForest = await shotHost('v09-live-forest');

  /* 4. live ember theme propagation */
  await ev(`window.__zprism.setScopeTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light', 'ember')`);
  const emberSnap = (await ev('window.__zprism.sandboxTheme()')).value;
  await sev(`window.__zprismSandbox.apply(${JSON.stringify(emberSnap)})`);
  const emberRead = (await sev(`(function(){
    var cs = getComputedStyle(document.documentElement);
    return {
      attr: document.documentElement.getAttribute('data-zprism-theme'),
      bgPrimary: cs.getPropertyValue('--color-background-primary').trim(),
      textInfo: cs.getPropertyValue('--color-text-info').trim(),
      zAgent: cs.getPropertyValue('--z-agent').trim()
    };
  })()`)).value;
  check('ember applied inside live sandbox iframe',
    emberRead.attr === 'ember' &&
    emberRead.bgPrimary === emberSnap.vars['--color-background-primary'] &&
    emberRead.textInfo === emberSnap.vars['--color-text-info'] &&
    emberRead.zAgent === emberSnap.vars['--color-brand'],
    emberRead);
  const fillEmber = canPaint ? await panelFill('ember') : null;
  await shotHost('v09-live-ember');

  /* 5. stock (none) cleanly restores ZCode's native values */
  await ev(`window.__zprism.setScopeTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light', 'none')`);
  const noneSnap = (await ev('window.__zprism.sandboxTheme()')).value;
  await sev(`window.__zprismSandbox.apply(${JSON.stringify(noneSnap)})`);
  const noneRead = (await sev(`(function(){
    var cs = getComputedStyle(document.documentElement);
    return {
      attr: document.documentElement.getAttribute('data-zprism-theme'),
      bgPrimary: cs.getPropertyValue('--color-background-primary').trim(),
      styleText: (document.getElementById('zprism-sandbox-style') || {}).textContent || ''
    };
  })()`)).value;
  check('stock (none) clears override inside live sandbox iframe',
    noneRead.attr === null && noneRead.styleText === '' && noneRead.bgPrimary !== emberSnap.vars['--color-background-primary'],
    noneRead);

  const fillNone = canPaint ? await panelFill('none') : null;

  /* 5b. 落地真 for the GUEST is computed-style movement, because its pixels are
   * unreachable through CDP here (header note). The three manufactured states must
   * therefore move the guest's own token to three different values — a stale or
   * never-applied override shows up immediately as a collapsed set. */
  const guestTokens = [forestRead.bgPrimary, emberRead.bgPrimary, noneRead.bgPrimary];
  check('the three manufactured states move the guest token apart (forest / ember / stock)',
    new Set(guestTokens).size === 3 && !guestTokens.includes(''), guestTokens);
  skip('sandbox guest pixel repaint (forest / ember / stock bitmaps)',
    'not reachable through CDP — OOPIF targets reject captureScreenshot and the host clip over the <webview> rect is a flat, intermittently stale background fill (header note, docs/HOST_FACTS.md); the computed-token assertions above are the guest evidence, logs/v09-panel-*.png are informational');

  /* 6. unmount + clean re-inject round-trip */
  await sev('window.__zprismSandbox.unmount()');
  const unmounted = (await sev(`({
    api: typeof window.__zprismSandbox,
    styles: document.querySelectorAll('#zprism-sandbox-style').length,
    attr: document.documentElement.getAttribute('data-zprism-theme')
  })`)).value;
  check('sandbox unmount leaves zero residue',
    unmounted.api === 'undefined' && unmounted.styles === 0 && unmounted.attr === null,
    unmounted);

  await sev(SANDBOX);
  if (origScopes) {
    await ev(`window.__zprism.setScopeTheme('dark', ${JSON.stringify(origScopes.dark)})`);
    await ev(`window.__zprism.setScopeTheme('light', ${JSON.stringify(origScopes.light)})`);
  }
  const restSnap = (await ev('window.__zprism.sandboxTheme()')).value;
  await sev(`window.__zprismSandbox.apply(${JSON.stringify(restSnap)})`);
  const restored = (await sev('window.__zprismSandbox.state()')).value;
  check('sandbox re-inject lands the same generation the daemon injected',
    restored && restored.version === SANDBOX_VERSION && restored.hash === EXPECT_SANDBOX_HASH
    && restored.styleMounted && restored.sig === restSnap.sig, restored);
  // the restore target is the AS-FOUND state, never the snapshot taken after the
  // restore call (comparing `restored` to `restSnap` is self-consistent by construction
  // and stays green when the host scopes were never put back)
  const backScopes = (await ev('window.__zprism.getScopes()')).value;
  check('host presets are back exactly as found',
    JSON.stringify(backScopes) === JSON.stringify(origScopes), { backScopes, asFound: origScopes });
  check('live sandbox is back on the as-found theme sig',
    !!restored && !!asFound.state && restored.sig === asFound.state.sig,
    { now: restored && restored.sig, asFound: asFound.state && asFound.state.sig });
  const backToBaseline = (await sev(`(function(){
    var cs = getComputedStyle(document.documentElement);
    return { bgPrimary: cs.getPropertyValue('--color-background-primary').trim(), attr: document.documentElement.getAttribute('data-zprism-theme') };
  })()`)).value;
  check('live panel is back on the as-found theme and tokens',
    !!asFound.state && backToBaseline.attr === asFound.attr && backToBaseline.bgPrimary === asFound.bgPrimary,
    { now: backToBaseline, asFound: { attr: asFound.attr, bgPrimary: asFound.bgPrimary } });
  const fillRestored = canPaint ? await panelFill('restored') : null;
  await shotHost('v09-live-restored');
  console.log(`informational panel-fill digests (host clip, NOT guest pixels): asFound=${fillAsFound} forest=${fillForest} ember=${fillEmber} none=${fillNone} restored=${fillRestored} · host window ${hostForest} → logs/`);
} finally {
  if (origScopes) {
    await ev(`window.__zprism && window.__zprism.setScopeTheme('dark', ${JSON.stringify(origScopes.dark)})`).catch(() => {});
    await ev(`window.__zprism && window.__zprism.setScopeTheme('light', ${JSON.stringify(origScopes.light)})`).catch(() => {});
    const restSnap = await ev('window.__zprism && window.__zprism.sandboxTheme()').catch(() => null);
    if (restSnap?.value) await sev(`window.__zprismSandbox && window.__zprismSandbox.apply(${JSON.stringify(restSnap.value)})`).catch(() => {});
  }
  // the lease is what pauses the daemon's theme poll — hand the page back
  await ev(`try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; } 'released'`).catch(() => {});
  /* RESIDUE CHECK: read the user's state back after teardown instead of trusting
   * that the restore evals landed (an evalJson error resolves, it does not throw,
   * so a swallowed failure here is exactly what left a live panel on `none` once). */
  const finalScopes = (await ev('window.__zprism && window.__zprism.getScopes ? window.__zprism.getScopes() : null').catch(() => null)).value;
  const clean = !!finalScopes && finalScopes.dark === origScopes.dark && finalScopes.light === origScopes.light;
  console.log(`${clean ? 'CLEAN' : 'RESIDUE'}  host presets after teardown: ${JSON.stringify(finalScopes)} (as found ${JSON.stringify(origScopes)})`);
  if (!clean && finalScopes) {
    await ev(`window.__zprism.setScopeTheme('dark', ${JSON.stringify(origScopes.dark)}); window.__zprism.setScopeTheme('light', ${JSON.stringify(origScopes.light)})`).catch(() => {});
    console.log('       → forced one more restore pass; re-check by reading getScopes()');
  }
  results.push({ name: 'teardown leaves the user presets as found', ok: clean });
  c.close();
  sbc.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nSUMMARY: ${results.length - failed}/${results.length} passed` + (skips.length ? `, ${skips.length} declared skip(s)` : ''));
process.exit(failed ? 1 : 0);
