#!/usr/bin/env node
// ci-paths.mjs — docs-only 判定的唯一实现，供 .github/workflows/ci.yml 的 classify job 调用。
//
// 判据取反（比"惰性清单"更稳）：非惰性 = app/** ∪ .github/** ∪ poc/** ∪ assets/**；
// 既不在非惰性前缀、也不在惰性清单里的路径（LICENSE、.gitignore、新增根文件）一律按非惰性
// 处理，即 fail-open 到全量 CI。方向性保证：分类器出错、清单过期、git diff 失败，都只会
// **多跑**，不会少跑——所以 CLI 任何路径都 exit 0，判定值走 stdout 单行 true|false。
//
// 清单逐字取自 docs/research/release-doc-gating-survey-2026-12-11.md §6「S3」初稿。
// 注意 website/** 也算惰性：跨文件那条 social-preview.png 逐字节钉在 static-ratchet 内，
// 而 static-ratchet 在惰性子集里照跑，所以"非 app 代码"≠"无钉"这件事由子集本身覆盖。
//
// Usage:
//   node app/tools/ci-paths.mjs --base <sha> --head <sha>   # stdout: true|false（理由走 stderr）
//   node app/tools/ci-paths.mjs --print-docs-suites         # stdout: 惰性模式下要跑的套件 id 逗号表

import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const APP_DIR = dirname(TOOLS_DIR);
const REPO_ROOT = dirname(APP_DIR);

/** 惰性模式下跑的四套：全部 platform:'all' + fast:true（docs-contract 与 agent-contract 亦为 'all'）。 */
export const DOCS_ONLY_SUITES = ['static-ratchet', 'anchor-claims', 'docs-contract', 'agent-contract'];

export const INERT_FILES = [
  'HANDOFF.md',
  'CHANGELOG.md',
  'LESSONS.md',
  'AGENTS.md',
  'CLAUDE.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'INSTALL.md',
  'AGENT-INSTALL.md',
  'GLOSSARY.md',
  'ROADMAP.md',
  'CITATION.cff',
  'NOTICE',
];

export const INERT_PREFIXES = ['docs/', 'website/'];
export const INERT_README = /^README(?:\.[A-Za-z0-9-]+)?\.md$/;
export const NON_INERT_PREFIXES = ['app/', '.github/', 'poc/', 'assets/'];

/**
 * 把改动路径列表判成「纯文档」与否。opts 只为测试可注入（模拟清单漏写一项）而存在，
 * 生产调用一律走默认值。
 */
export function classifyChangedPaths(files, opts = {}) {
  const inertPrefixes = opts.inertPrefixes ?? INERT_PREFIXES;
  const inertFiles = opts.inertFiles ?? INERT_FILES;
  const inertReadme = opts.inertReadme ?? INERT_README;
  const nonInertPrefixes = opts.nonInertPrefixes ?? NON_INERT_PREFIXES;

  const inert = [];
  const nonInert = [];
  for (const raw of files) {
    const f = String(raw).trim().replace(/^\.\//, '');
    if (!f) continue;
    if (nonInertPrefixes.some((p) => f.startsWith(p))) nonInert.push(f);
    else if (inertPrefixes.some((p) => f.startsWith(p)) || inertFiles.includes(f) || inertReadme.test(f)) inert.push(f);
    else nonInert.push(f); // 未知路径 → fail-open
  }
  return { docsOnly: files.length > 0 && inert.length > 0 && nonInert.length === 0, inert, nonInert };
}

export function changedPaths({ base, head, cwd = process.cwd() } = {}) {
  const out = execFileSync('git', ['diff', '--name-only', base, head], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  });
  return out.split('\n').map((s) => s.trim()).filter(Boolean);
}

function flag(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function main(argv) {
  if (argv.includes('--print-docs-suites')) {
    process.stdout.write(`${DOCS_ONLY_SUITES.join(',')}\n`);
    return 0;
  }

  const base = flag(argv, '--base');
  const head = flag(argv, '--head');
  if (!base || !head) {
    process.stderr.write('usage: ci-paths.mjs --base <sha> --head <sha> | --print-docs-suites\n');
    process.stdout.write('false\n');
    return 0;
  }

  let files;
  try {
    files = changedPaths({ base, head });
  } catch (e) {
    process.stderr.write(`classify: git diff ${base}..${head} 失败 → fail-open 到全量：${e.message.split('\n')[0]}\n`);
    process.stdout.write('false\n');
    return 0;
  }

  const { docsOnly, inert, nonInert } = classifyChangedPaths(files);
  const shown = nonInert.slice(0, 6).join(', ');
  process.stderr.write(
    `classify: ${files.length} 个改动路径 · 惰性 ${inert.length} · 非惰性 ${nonInert.length}` +
      (nonInert.length ? ` (${shown}${nonInert.length > 6 ? ', …' : ''})` : '') +
      ` → ${docsOnly ? 'docs-only 子集' : '全量'}\n`,
  );
  process.stdout.write(docsOnly ? 'true\n' : 'false\n');
  return 0;
}

/** 只读对账：清单里的路径必须真的在仓内，否则清单会静默空转（改名 / 删除后没人发现）。 */
export function listDrift(cwd = REPO_ROOT) {
  const missing = [];
  for (const f of INERT_FILES) if (!existsSync(join(cwd, f))) missing.push(f);
  for (const p of INERT_PREFIXES) {
    const abs = join(cwd, p);
    if (!existsSync(abs) || !statSync(abs).isDirectory()) missing.push(`${p}(dir)`);
  }
  return missing;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}