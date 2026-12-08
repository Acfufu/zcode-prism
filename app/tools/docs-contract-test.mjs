#!/usr/bin/env node
// docs-contract-test.mjs — install documentation contract. AGENT-INSTALL.md is
// the single contract for agent-driven installs; INSTALL.md ships inside the
// release artifact; both READMEs must link them. Locks the v0.23.0 distribution
// decisions: artifact-first (never pipe-to-shell), checksum verification,
// human-only `resume`, no force-kill, doctor acceptance, Ran/Not run reporting.
// Every script path named by the contract must exist on disk.
// Usage: node app/tools/docs-contract-test.mjs
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
function read(rel) { return readFileSync(join(REPO, rel), 'utf8'); }

console.log('docs install contract:');

const AGENT = 'AGENT-INSTALL.md';
const INSTALL = 'INSTALL.md';
const agentExists = existsSync(join(REPO, AGENT));
const installExists = existsSync(join(REPO, INSTALL));

/* ---- 1. files exist at the expected places ----------------------------- */
console.log('1. contract files:');
ok(agentExists, `${AGENT} exists at the repo root`);
ok(installExists, `${INSTALL} exists at the repo root (ships inside the release artifact)`);

const agent = agentExists ? read(AGENT) : '';
const install = installExists ? read(INSTALL) : '';
const readmeZh = read('README.md');
const readmeEn = read('README.en.md');

/* ---- 2. version window and hard prohibitions --------------------------- */
console.log('2. agent contract guardrails:');
ok(/v0\.23\.0/.test(agent), 'states the v0.23.0 applicability window for the artifact flow');
ok(/绝不运行任何[^\n]*resume/.test(agent), 'forbids running any resume command on the human behalf');
ok(/taskkill \/F/.test(agent), 'names taskkill /F as a forbidden force-kill');
ok(/绝不修改 ZCode 安装目录/.test(agent), 'forbids touching the host app bundle');
ok(/绝不强杀 ZCode/.test(agent), 'forbids force-killing ZCode');
ok(/Ran/.test(agent) && /Not run/.test(agent), 'requires the Ran / Not run report');

/* ---- 3. artifact channel mechanics ------------------------------------- */
console.log('3. artifact channel:');
ok(/SHA256SUMS/.test(agent), 'requires SHA256SUMS checksum verification');
ok(/shasum -a 256 -c SHA256SUMS/.test(agent), 'spells out the checksum command');
ok(/releases\/latest\/download\//.test(agent), 'uses the version-free releases/latest/download alias');
ok(/doctor --json/.test(agent), 'acceptance gate is prismctl doctor --json');
for (const name of ['install.sh', 'install-linux.sh', 'install-win.ps1']) {
  ok(agent.includes(name), `names the ${name} installer`);
}

/* ---- 4. every referenced control script exists ------------------------- */
console.log('4. referenced scripts exist:');
for (const rel of [
  'app/install.sh',
  'app/install-linux.sh',
  'app/install-win.ps1',
  'app/prismctl',
  'app/prismctl-linux',
  'app/prismctl-win.ps1',
]) {
  ok(existsSync(join(REPO, rel)), `${rel} exists on disk`);
}

/* ---- 5. READMEs link the contract and cover Windows -------------------- */
console.log('5. README wiring:');
ok(readmeZh.includes(AGENT), 'README.md links AGENT-INSTALL.md');
ok(readmeEn.includes(AGENT), 'README.en.md links AGENT-INSTALL.md');
ok(readmeZh.includes('install-win.ps1'), 'README.md quick start covers the Windows installer');
ok(readmeEn.includes('install-win.ps1'), 'README.en.md quick start covers the Windows installer');
ok(readmeZh.includes('INSTALL.md'), 'README.md references INSTALL.md');
ok(readmeEn.includes('INSTALL.md'), 'README.en.md references INSTALL.md');

/* ---- 6. no pipe-to-shell anywhere in install docs ---------------------- */
console.log('6. no pipe-to-shell:');
const combined = [agent, install, readmeZh, readmeEn].join('\n');
ok(!/curl[^\n|]*\|\s*(?:ba|z)?sh\b/.test(combined), 'no curl | sh pattern in any install document');

/* ---- 6b. artifact guides speak artifact-relative paths ------------------ */
// The shipped tree is flat (app/ prefix stripped), so `app/install.sh` in an
// artifact guide is a dead path. This is what the first v0.23.0 draft shipped;
// the packager was right and the docs were wrong.
console.log('6b. artifact-relative commands:');
{
  const deadPath = /app[\\/](?:install|uninstall|prismctl)/;
  ok(!deadPath.test(agent), 'AGENT-INSTALL.md never prefixes install/control commands with app/',
    (agent.match(deadPath) || [])[0]);
  ok(!deadPath.test(install), 'INSTALL.md never prefixes install/control commands with app/',
    (install.match(deadPath) || [])[0]);
  ok(/zcode-prism-<platform>/.test(agent) && /zcode-prism-<platform>/.test(install),
    'both guides name the flat top folder zcode-prism-<platform>/');

  const zhArtifact = (readmeZh.split('### 方式一')[1] || '').split('### 方式二')[0];
  const enArtifact = (readmeEn.split('### Option 1')[1] || '').split('### Option 2')[0];
  for (const [label, block, platform] of [['README.md', zhArtifact, 'macos'], ['README.en.md', enArtifact, 'macos']]) {
    ok(block.includes(`cd zcode-prism-${platform}`) && block.includes('cd zcode-prism-windows') &&
      block.includes('./install.sh') && block.includes('./prismctl doctor') &&
      !deadPath.test(block) && !/zcode-prism[\\/]app[\\/]/.test(block),
      `${label} artifact section uses the flat tree paths (cd zcode-prism-<platform>, ./install.sh, ./prismctl)`,
      block.slice(0, 160));
  }
}

/* ---- 7. artifact-local guide covers the lifecycle ---------------------- */
console.log('7. INSTALL.md lifecycle:');
ok(/托管目录/.test(install), 'explains the managed-copy install location');
ok(/zcode-prism\/runtime/.test(install), 'names the managed runtime path');
ok(/doctor/.test(install), 'documents the doctor self-check');
ok(/resume/.test(install), 'documents human-only activation');
ok(/update --check/.test(install), 'documents the update check');

console.log(`\nSUMMARY docs-contract: ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
