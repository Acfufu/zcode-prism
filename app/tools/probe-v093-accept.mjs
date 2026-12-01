#!/usr/bin/env node
// probe-v093-accept.mjs — live acceptance for v0.9.3 (tech-debt #6 closure):
// read-only assertions on the production page after kickstart. Zero synthetic
// events, zero LS writes. Usage: node tools/probe-v093-accept.mjs
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';

const port = Number(process.env.ZPRISM_TEST_PORT) || Number(
  readFileSync(join(homedir(), 'Library/Application Support/ZCode/session/DevToolsActivePort'), 'utf8').split('\n')[0],
);
const targets = await listTargets(port);
const pages = mainRendererPages(targets);
if (!pages.length) { console.error('no renderer target'); process.exit(1); }
const c = new CdpClient(pages[0].webSocketDebuggerUrl);
await c.connect();

const BOOT = readFileSync(new URL('../payload/boot.js', import.meta.url), 'utf8');
const BOOT_VERSION = (BOOT.match(/PRISM_VERSION = '([^']+)'/) || [])[1];

let pass = 0;
let fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name} — ${JSON.stringify(detail)}`); }
};

const st = (await c.evalJson(`(function () {
  var z = window.__zprism;
  return {
    version: z && z.version,
    gen: window.__zpGen,
    attr: document.documentElement.getAttribute('data-zprism'),
    hud: Boolean(document.getElementById('zprism-hud')),
    themeStyle: Boolean(document.getElementById('zprism-theme-style')),
    vial: z && z.vial ? z.vial.mode() : null,
    wbTrigger: Boolean(document.getElementById('zprism-wb-trigger')),
    effRow: Boolean(document.getElementById('zp-eff')),
    omniStyle: Boolean(document.getElementById('zprism-omni-style')),
    thoughtStyle: Boolean(document.getElementById('zprism-thought-style')),
    theme: z && z.getTheme ? z.getTheme() : null,
    scopes: z && z.getScopes ? z.getScopes() : null,
    meta: z && z.omni && z.omni.meta ? (function () { var m = z.omni.meta(); return m ? { baseUrl: m.baseUrl, wsRoot: m.wsRoot, token: m.token } : null; })() : null
  };
})()`)).value;

ok(st.version === BOOT_VERSION, `payload version is ${BOOT_VERSION}`, st.version);
ok(st.attr === 'on' && st.hud && st.themeStyle, 'DOM mounted (data-zprism + HUD + theme style)', st);
ok(st.gen >= 1, `boot generation sane (gen=${st.gen})`, st.gen);
ok(st.vial === 'webgl2' || st.vial === 'css', 'vial engine live', st.vial);
ok(st.wbTrigger, 'workbench trigger docked');
ok(st.omniStyle && st.thoughtStyle, 'omni + thought styles present');
ok(st.theme != null && st.scopes && typeof st.scopes.dark === 'string', 'theme engine responsive', st.theme);
ok(st.meta && /^http:\/\/127\.0\.0\.1:\d+$/.test(st.meta.baseUrl), 'omni meta baseUrl live', st.meta && st.meta.baseUrl);
ok(st.meta && !('token' in (st.meta || {})), 'meta() exposes no token');
ok(st.meta && typeof st.meta.wsRoot === 'string' && st.meta.wsRoot.length > 0, 'meta wsRoot present', st.meta && st.meta.wsRoot);

console.log(`\nprobe-v093-accept: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
