#!/usr/bin/env node
// ci-paths-test.mjs — S3「纯文档 → 只跑文档契约子集」的分类器与接线门禁（纯 Node，零浏览器）。
//
// 三件事各有一节，缺一节 S3 就可能静默失效而不红：
//   §1 判定本身（含两记 Red/Break check 的永久载体：摘掉非惰性前缀 / 摘掉惰性清单项）
//   §2 清单与仓内事实对账（改名或删文件后清单会空转，这里必须红）
//   §3 子集 id 与 check.mjs SUITES 对账（id 不存在时 `--suite` 会 exit 2，比全量更糟）
//   §4 ci.yml 接线（三条必需 job 名逐字不变、三处子集串逐字一致、classify 不带 name:）
//   §5 CLI 端到端（mkdtemp 临时 git 仓真跑 git diff；base 缺失必须 fail-open 到 false 且 exit 0）
//
// Usage: node app/tools/ci-paths-test.mjs
import { classifyChangedPaths, changedPaths, DOCS_ONLY_SUITES, INERT_FILES, INERT_PREFIXES, NON_INERT_PREFIXES, listDrift } from './ci-paths.mjs';
import { SUITES } from './check.mjs';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const APP_DIR = dirname(TOOLS_DIR);
const REPO_ROOT = dirname(APP_DIR);
const CLI = resolve(TOOLS_DIR, 'ci-paths.mjs');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ==== 1. 判定本身 ========================================================= */
console.log('1. classifyChangedPaths():');
{
  ok(classifyChangedPaths([]).docsOnly === false, '空改动列表 fail-open 到全量（不是"纯文档"）');

  const allInert = [
    ...INERT_FILES,
    'docs/DECISIONS.md',
    'docs/research/zcode-plugins-runtime/x.md',
    'website/src/content/docs/a.mdx',
    'README.md',
    'README.en.md',
  ];
  ok(classifyChangedPaths(['HANDOFF.md']).docsOnly === true, '单文件纯文档 → docs-only');
  ok(classifyChangedPaths(allInert).docsOnly === true, `全 ${allInert.length} 个惰性路径 → docs-only`);
  ok(classifyChangedPaths(['./HANDOFF.md']).docsOnly === true, '前导 ./ 归一化后仍判惰性');
  ok(classifyChangedPaths(['', '  ']).docsOnly === false, '空白路径不计入惰性（inert 为空即不判纯文档）');

  ok(classifyChangedPaths(['HANDOFF.md', 'app/daemon.mjs']).docsOnly === false, '惰性 + app/ 改动 → 全量');
  ok(classifyChangedPaths(['HANDOFF.md', 'app/daemon.mjs']).nonInert.join() === 'app/daemon.mjs', '非惰性项被点名（不是只回 false）');
  ok(classifyChangedPaths(['.github/workflows/ci.yml']).docsOnly === false, '.github/ → 全量');
  ok(classifyChangedPaths(['poc/showcase-stage/render.mjs']).docsOnly === false, 'poc/ → 全量');
  ok(classifyChangedPaths(['assets/screenshots/hero-dark.webp']).docsOnly === false, 'assets/ → 全量（social-preview 逐字节钉在这条面上）');
  ok(classifyChangedPaths(['LICENSE']).docsOnly === false, '未知根文件 LICENSE → fail-open 到全量');
  ok(classifyChangedPaths(['.gitignore']).docsOnly === false, '未知根文件 .gitignore → fail-open 到全量');
  ok(classifyChangedPaths(['appled.md']).docsOnly === false, '前缀按路径段匹配，appled.md 不被 app/ 误命中');
  ok(classifyChangedPaths(['.githubx/ci.yml']).docsOnly === false, '.githubx/ 不被 .github/ 误命中');

  // Break check（永久载体）：非惰性门禁**先手**于惰性清单才成立。把 app/ 误写进惰性清单，
  // 判定仍必须是全量——摘掉这道先手，清单里任何一次误加都会静默放过代码改动。
  const corrupted = classifyChangedPaths(['HANDOFF.md', 'app/daemon.mjs'], { inertPrefixes: ['app/'] });
  ok(corrupted.docsOnly === false && corrupted.nonInert.join() === 'app/daemon.mjs', 'Break：把 app/ 误写进惰性清单，非惰性门禁先手仍判全量（该门禁不可省）', corrupted);
  ok(classifyChangedPaths(['HANDOFF.md', '.github/workflows/ci.yml'], { inertPrefixes: ['.github/'] }).docsOnly === false, 'Break：.github/ 误入惰性清单同样被先手拦下');
  // Red check（永久载体）：清单漏写一项就必须翻全量。
  ok(classifyChangedPaths(['docs/x.md', 'HANDOFF.md'], { inertPrefixes: [] }).docsOnly === false, 'Red：清单漏写 docs/ → 全量');
  ok(classifyChangedPaths(['HANDOFF.md'], { inertFiles: [] }).docsOnly === false, 'Red：清单漏写 HANDOFF.md → 全量');
  ok(classifyChangedPaths(['README.md'], { inertReadme: /^(?!README)/ }).docsOnly === false, 'Red：README 通配被摘 → 全量');

  ok(eq(NON_INERT_PREFIXES, ['app/', '.github/', 'poc/', 'assets/']), '非惰性前缀恰为 app/ .github/ poc/ assets/ 四条', NON_INERT_PREFIXES);
  ok(eq(INERT_PREFIXES, ['docs/', 'website/']), '惰性前缀恰为 docs/ website/ 两条', INERT_PREFIXES);
}

/* ==== 2. 清单与仓内事实对账 ============================================== */
console.log('2. 清单对账（防改名后空转）:');
{
  ok(eq(listDrift(REPO_ROOT), []), `INERT_FILES ${INERT_FILES.length} 项与 INERT_PREFIXES ${INERT_PREFIXES.length} 项在仓内逐项存在`, listDrift(REPO_ROOT));
  ok(new Set(INERT_FILES).size === INERT_FILES.length, 'INERT_FILES 无重复项');
  ok(INERT_FILES.every((f) => !f.includes('/')), 'INERT_FILES 全是根级路径（目录面由 INERT_PREFIXES 管）');
  const tracked = (f) => execFileSync('git', ['ls-files', '--', f], { cwd: REPO_ROOT, encoding: 'utf8' }).trim() === f;
  ok(INERT_FILES.every(tracked), '每个惰性文件都是 tracked（否则 git diff 永远不会报它，清单条目是死的）', INERT_FILES.filter((f) => !tracked(f)));
  ok(changedPaths({ base: 'HEAD', head: 'HEAD', cwd: REPO_ROOT }).length === 0, 'changedPaths() 对 HEAD..HEAD 回空列表（干净树契约）');
}

/* ==== 3. 子集 id 与 SUITES 对账 =========================================== */
console.log('3. DOCS_ONLY_SUITES 与 check.mjs SUITES:');
{
  ok(new Set(DOCS_ONLY_SUITES).size === DOCS_ONLY_SUITES.length, 'DOCS_ONLY_SUITES 无重复', DOCS_ONLY_SUITES);
  for (const id of DOCS_ONLY_SUITES) {
    const s = SUITES.find((x) => x.id === id);
    ok(Boolean(s), `id "${id}" 在 SUITES 里可解析（否则 --suite 会 exit 2，三个 job 直接红）`);
    ok(s && s.platform === 'all', `id "${id}" 是 platform:'all'（三平台都跑得到）`);
    ok(s && s.fast === true, `id "${id}" 是 fast:true（子集不该把省下的时间又烧回去）`);
  }
  ok(
    ['static-ratchet', 'anchor-claims', 'docs-contract', 'agent-contract'].every((id) => DOCS_ONLY_SUITES.includes(id)),
    '四条文档钉（§6f 跨文件计数 / 锚点棘轮 / 安装文档契约 / agent 契约）全在子集内',
  );
}

/* ==== 4. ci.yml 接线 ====================================================== */
console.log('4. ci.yml 接线（与 release.yml 闸门对齐）:');
{
  const ciYml = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const relYml = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'release.yml'), 'utf8');

  const rcBlock = /const REQUIRED_CHECKS = \[([\s\S]*?)\];/.exec(relYml);
  const required = rcBlock ? [...rcBlock[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : [];
  ok(required.length === 3, 'release.yml 仍钉三条必需 check 名', required);
  for (const n of required) ok(ciYml.includes(`name: ${n}`), `ci.yml 仍以逐字 job 名暴露「${n}」`);

  const jobsIdx = ciYml.search(/^jobs:\s*$/m);
  const jobsBody = jobsIdx >= 0 ? ciYml.slice(jobsIdx) : '';
  ok(jobsIdx >= 0, 'ci.yml 仍有顶层 jobs: 段');
  const jobIds = [...jobsBody.matchAll(/^ {2}([a-z][a-z0-9-]*):\s*$/gm)].map((m) => m[1]);
  ok(eq(jobIds.slice().sort(), ['classify', 'linux-fast', 'macos-guard', 'windows-fast']), 'jobs 恰为 classify + 三个平台 job（无多余 job）', jobIds);

  // static-ratchet §7e 收集 4 空格缩进的 `name:` 并要求 release.yml 逐字包含它；
  // classify 是判定基础设施、不是验证 job，所以它必须**不带** name:，否则 §7e 会红。
  const namedJobs = [...jobsBody.matchAll(/^ {4}name:\s*(.+)$/gm)].map((m) => m[1].trim());
  ok(namedJobs.length === 3, `带 name: 的 job 恰为 3 条（classify 不带 name:，否则 static-ratchet §7e 会要求 release.yml 也列它）`, namedJobs);
  ok(!/paths-ignore/.test(ciYml), 'ci.yml 不含 paths-ignore（S1 已否决，别被偷偷加回来）');

  const classifyBlock = jobsBody.slice(jobsBody.indexOf('\n  classify:'), jobsBody.indexOf('\n  linux-fast:'));
  ok(classifyBlock.includes('fetch-depth: 0'), 'classify job 用 fetch-depth: 0（浅克隆里没有 before sha，git diff 会失败并静默退回全量）');
  ok(/--base/.test(classifyBlock) && /--head/.test(classifyBlock), 'classify job 把 before/after 两个 sha 都交给分类器');
  ok(/GITHUB_OUTPUT/.test(classifyBlock), 'classify job 把判定值写进 job outputs');
  ok(/0000000000000000000000000000000000000000/.test(classifyBlock), '新分支/强推的全零 before 走 fail-open 分支');

  const suiteArg = `--suite ${DOCS_ONLY_SUITES.join(',')}`;
  const subsetSteps = [...ciYml.matchAll(/if: needs\.classify\.outputs\.docs_only == 'true'/g)].length;
  const fullSteps = [...ciYml.matchAll(/if: needs\.classify\.outputs\.docs_only != 'true'/g)].length;
  ok(subsetSteps === 3, `三个平台 job 各有一条 docs-only 分支（实测 ${subsetSteps}）`);
  ok(fullSteps === 3, `三个平台 job 各有一条全量分支（实测 ${fullSteps}）`);
  ok([...ciYml.matchAll(/--suite /g)].length === 3 && ciYml.split(suiteArg).length - 1 === 3, `三处 --suite 串逐字等于 DOCS_ONLY_SUITES（${DOCS_ONLY_SUITES.join(',')}）`);
  ok([...ciYml.matchAll(/needs: classify/g)].length === 3, '三个平台 job 都 needs: classify（分类器失败 → 它们 skipped → release 闸门拒发）');
  for (const flag of ['--ci-linux', '--ci-macos', '--ci-windows']) {
    ok(ciYml.split(flag).length - 1 === 1, `${flag} 全量入口仍各在且仅在一处`);
  }
}

/* ==== 5. CLI 端到端（临时 git 仓真跑） ==================================== */
console.log('5. CLI 端到端:');
{
  const repo = mkdtempSync(join(tmpdir(), 'zprism-cipaths-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, encoding: 'utf8' });
  try {
    git('init', '-q');
    mkdirSync(join(repo, 'docs'));
    writeFileSync(join(repo, 'HANDOFF.md'), 'v1\n');
    writeFileSync(join(repo, 'docs', 'DECISIONS.md'), 'v1\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    const base = git('rev-parse', 'HEAD').trim();

    writeFileSync(join(repo, 'HANDOFF.md'), 'v2\n');
    writeFileSync(join(repo, 'docs', 'DECISIONS.md'), 'v2\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'docs only');
    const docsHead = git('rev-parse', 'HEAD').trim();

    writeFileSync(join(repo, 'app-daemon.mjs'), '// not app/ — root file\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'root file');
    const rootHead = git('rev-parse', 'HEAD').trim();

    mkdirSync(join(repo, 'app'));
    writeFileSync(join(repo, 'app', 'daemon.mjs'), '// code\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'code');
    const codeHead = git('rev-parse', 'HEAD').trim();

    const docsOnlyRun = run('--base', base, '--head', docsHead);
    ok(docsOnlyRun.status === 0 && docsOnlyRun.stdout === 'true\n', '纯文档 push → stdout 恰为 "true\\n" 且 exit 0', { status: docsOnlyRun.status, stdout: docsOnlyRun.stdout });

    const rootRun = run('--base', base, '--head', rootHead);
    ok(rootRun.status === 0 && rootRun.stdout === 'false\n', '根级未知文件 → fail-open 到 "false\\n"', { status: rootRun.status, stdout: rootRun.stdout });

    const codeRun = run('--base', base, '--head', codeHead);
    ok(codeRun.status === 0 && codeRun.stdout === 'false\n', '含 app/ 改动 → "false\\n"', { status: codeRun.status, stdout: codeRun.stdout });
    // stderr 的计数必须与纯函数对同一批路径的判定逐字一致（不是只"看起来有输出"）
    const codeExpect = classifyChangedPaths(['HANDOFF.md', 'docs/DECISIONS.md', 'app-daemon.mjs', 'app/daemon.mjs']);
    ok(
      codeRun.stderr.includes(`惰性 ${codeExpect.inert.length}`) && codeRun.stderr.includes(`非惰性 ${codeExpect.nonInert.length}`) && codeRun.stderr.includes('app/daemon.mjs'),
      'stderr 自述计数与纯函数判定一致，且点名非惰性路径',
      codeRun.stderr.trim(),
    );

    const bogus = run('--base', 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef', '--head', codeHead);
    ok(bogus.status === 0 && bogus.stdout === 'false\n', 'base sha 不在仓内 → fail-open 到 false 且 exit 0（分类器崩溃不得跳过 CI）', { status: bogus.status, stdout: bogus.stdout, stderr: bogus.stderr.trim() });

    const noArgs = run();
    ok(noArgs.status === 0 && noArgs.stdout === 'false\n', '缺 --base/--head → 用法错也 fail-open', { status: noArgs.status, stdout: noArgs.stdout });

    const suites = run('--print-docs-suites');
    ok(suites.status === 0 && suites.stdout === `${DOCS_ONLY_SUITES.join(',')}\n`, '--print-docs-suites 与导出常量逐字一致', suites.stdout);

    ok(eq(changedPaths({ base, head: docsHead, cwd: repo }).sort(), ['HANDOFF.md', 'docs/DECISIONS.md']), 'changedPaths() 直接返回路径列表（供调用方复用）');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);