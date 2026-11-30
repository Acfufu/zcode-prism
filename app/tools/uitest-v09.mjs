#!/usr/bin/env node
// uitest-v09.mjs — live ZCode regression for v0.9.0 MCP iframe injection.
// Run while the daemon is PAUSED so 60s push / 800ms theme poll don't race
// manual theme transitions; resume afterwards.
// Env: ZPRISM_TEST_PORT (or auto-discovers DevToolsActivePort), ZPRISM_TEST_ROOT.
import { join } from 'node:path';
import { readFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { CdpClient, listTargets, mainRendererPages, sandboxIframeTargets } from '../cdp.mjs';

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
  console.error('no live zcode-sandbox://plugin-* iframe target open; open a Gen-UI or MCP App panel (e.g. Typst) first');
  process.exit(1);
}

const page = pages[0];
const sb = sandboxes[0];
const c = new CdpClient(page.webSocketDebuggerUrl);
const sbc = new CdpClient(sb.webSocketDebuggerUrl);
await c.connect();
await sbc.connect();

const BOOT = readFileSync(new URL('../payload/boot.js', import.meta.url), 'utf8');
const SANDBOX = readFileSync(new URL('../payload/sandbox.js', import.meta.url), 'utf8');
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];
const SANDBOX_VERSION = (SANDBOX.match(/SANDBOX_VERSION = '([^']+)'/) || [])[1];

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + JSON.stringify(detail) : ''}`);
};
const ev = (expr) => c.evalJson(expr);
const sev = (expr) => sbc.evalJson(expr);
const shot = (name) => c.screenshot(join(rootDir, 'logs', `${name}.png`));

const origScopes = (await ev('window.__zprism && window.__zprism.getScopes ? window.__zprism.getScopes() : null')).value;

try {
  /* 1. live host + sandbox version & contract */
  const hostVer = (await ev('window.__zprism && window.__zprism.version')).value;
  check('host payload version matches disk', hostVer === BOOT_VERSION, { hostVer, BOOT_VERSION });

  const sbState = (await sev('window.__zprismSandbox ? window.__zprismSandbox.state() : null')).value;
  check('live sandbox iframe payload mounted', sbState && sbState.version === SANDBOX_VERSION, sbState);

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
  await shot('v09-live-forest');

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
  await shot('v09-live-ember');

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
  check('sandbox re-inject + original theme restored',
    restored && restored.version === SANDBOX_VERSION && restored.theme === restSnap.theme && restored.styleMounted,
    restored);
  await shot('v09-live-restored');
} finally {
  if (origScopes) {
    await ev(`window.__zprism && window.__zprism.setScopeTheme('dark', ${JSON.stringify(origScopes.dark)})`).catch(() => {});
    await ev(`window.__zprism && window.__zprism.setScopeTheme('light', ${JSON.stringify(origScopes.light)})`).catch(() => {});
    const restSnap = await ev('window.__zprism && window.__zprism.sandboxTheme()').catch(() => null);
    if (restSnap?.value) await sev(`window.__zprismSandbox && window.__zprismSandbox.apply(${JSON.stringify(restSnap.value)})`).catch(() => {});
  }
  c.close();
  sbc.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nSUMMARY: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
