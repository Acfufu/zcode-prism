#!/usr/bin/env node
// static-ratchet-test.mjs — Phase 3 (v0.10.2) static architecture & consistency ratchet.
// Pure Node standard library; zero browser / ZCode process dependency.
//
// Guards:
//   1. UNMOUNT closure: mounted DOM/style IDs, host data-zprism* attrs, CSS
//      highlights, root custom props & shadow DOM artifacts in boot.js/sandbox.js
//      must all be covered symmetrically by daemon.mjs UNMOUNT_SNIPPET +
//      boot.js zpSweepStale() (and sandbox.js unmount + SANDBOX_UNMOUNT_SNIPPET).
//   2. document-start pure-declaration: boot.js and sandbox.js must not touch
//      document.documentElement/body/head or run DOM queries at top level
//      outside DOMContentLoaded / exported methods (locks v0.9.3 deadlock fix).
//   3. Script boundaries & versions: locks daemon.mjs UNMOUNT_SNIPPET..PORT_FILE
//      extraction boundary and validates SemVer PRISM_VERSION / SANDBOX_VERSION.
//   4. Style/color ratchet: counts hardcoded color literals outside --color-*
//      semantic variables in boot.js / sandbox.js / omni-workbench.mjs,
//      exempting THEMES / :root token blocks and var(--*, fallback).
//      actual > baseline => FAIL; actual < baseline => PASS + tighten hint.
//   5. Version & doc consistency: keeps PRISM_VERSION (src/00-header.js)
//      aligned with CITATION.cff, README.md, README.en.md, CHANGELOG.md top
//      released heading, and SECURITY.md supported minor row.
//   6. Public-repo, clean-room, license & workflow security guard: enforces
//      forbidden/zero-dep tracked paths in CI (mirroring .githooks/pre-commit),
//      GPL-3.0-only consistency across NOTICE/CITATION/README/CONTRIBUTING,
//      community health files, share-card asset sync, the HANDOFF host-fact
//      count, and pull_request_target safety invariants.
//   7. Engineering governance ratchet: enforces LESSONS.md <= 150 lines hard
//      cap (with non-blocking early HINT at >= 135 lines), parses the dual-axis
//      "Seen N× / Dd (dates)" metadata (every active entry must carry one;
//      N>=D and D must match the date list), and emits non-blocking promotion
//      HINTs on two independent lines — chronic (D>=3) and acute (N>=3 but D<3).
//      Also verifies CLAUDE.md/AGENTS.md/DECISIONS.md wiring, PR Not-run
//      disclosure & ci.yml <-> release.yml CI gate alignment.
//   8. Module capability table (C1): ZP_CAPS ids unique, needs[] edges declared +
//      acyclic, every roots[] node swept by both unmount closures and owned by one
//      module, every seam mounted through zpBootModule() in needs order, no bare
//      builder left inside zpStart(), and the daemon probe wired to a capability
//      surface the page actually exports (a renamed method is a dead signal).
//   10. Disclosure / localStorage ratchet (L3 from LESSONS #20): extracts all
//      localStorage keys from boot.js + sandbox.js and locks them against the
//      disclosed content/token keys (verified in SECURITY.md, README.md, README.en.md)
//      plus reviewed IPC and preference allowlists.
//
// Usage:
//   node app/tools/static-ratchet-test.mjs [--verbose] [--update-baseline]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const APP_DIR = dirname(TOOLS_DIR);
const REPO_ROOT = dirname(APP_DIR);
const blIdx = process.argv.indexOf('--baseline');
const BASELINE_PATH = blIdx >= 0 && process.argv[blIdx + 1]
  ? resolve(process.argv[blIdx + 1])
  : join(TOOLS_DIR, 'ratchet-baseline.json');

const UPDATE_BASELINE = process.argv.includes('--update-baseline');
const VERBOSE = process.argv.includes('--verbose');

const DAEMON_SRC = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const SANDBOX_SRC = readFileSync(join(APP_DIR, 'payload', 'sandbox.js'), 'utf8');

let pass = 0;
let fail = 0;
function ok(cond, label, extra) {
  if (cond) {
    pass++;
    console.log(`  PASS ${label}`);
  } else {
    fail++;
    console.log(`  FAIL ${label}${extra !== undefined ? ' :: ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''}`);
  }
}

/* ---- helpers ------------------------------------------------------------- */

function stripBlockComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '');
}

function stripLineComments(line) {
  // Keep URL schemes like http:// or https:// intact.
  return line.replace(/(^|[^:\\])\/\/.*$/, '$1');
}

function extractBraceBlock(src, openBraceIdx) {
  if (openBraceIdx < 0 || src[openBraceIdx] !== '{') return null;
  let depth = 0;
  let inStr = null;
  let inLineComment = false;
  let inBlockComment = false;
  let inRegex = false;
  let inRegexClass = false;
  let lastSig = '{';
  const REGEX_PREV = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '~', '^', '<', '>']);
  for (let i = openBraceIdx; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inStr) {
        inStr = null;
        lastSig = '"';
      }
      continue;
    }
    if (inRegex) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '[') {
        inRegexClass = true;
        continue;
      }
      if (ch === ']') {
        inRegexClass = false;
        continue;
      }
      if (ch === '/' && !inRegexClass) {
        inRegex = false;
        lastSig = ')';
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '/' && (REGEX_PREV.has(lastSig) || /\b(?:return|typeof|void|throw|case|in|of|new|delete)$/.test(src.slice(Math.max(0, i - 12), i).trimEnd()))) {
      inRegex = true;
      inRegexClass = false;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') {
      depth++;
      lastSig = '{';
    } else if (ch === '}') {
      depth--;
      lastSig = '}';
      if (depth === 0) return { start: openBraceIdx, end: i, body: src.slice(openBraceIdx, i + 1) };
    } else if (!/\s/.test(ch)) {
      lastSig = ch;
    }
  }
  return null;
}

function extractFunctionBody(src, fnName) {
  const re = new RegExp(`function\\s+${fnName}\\s*\\([^)]*\\)\\s*\\{`);
  const m = re.exec(src);
  if (!m) return null;
  const openIdx = m.index + m[0].length - 1;
  return extractBraceBlock(src, openIdx);
}

function extractCleanedIds(code) {
  const ids = new Set();
  for (const m of code.matchAll(/['"](zprism-[a-z0-9-]+)['"]/g)) ids.add(m[1]);
  for (const m of code.matchAll(/#(zprism-[a-z0-9-]+)/g)) ids.add(m[1]);
  return ids;
}

function extractRemovedAttrs(code) {
  const attrs = new Set();
  for (const m of code.matchAll(/removeAttribute\(\s*['"]([^'"]+)['"]\s*\)/g)) attrs.add(m[1]);
  // Array-driven loop: ['data-zprism-folded', ...].forEach(... removeAttribute(a) ...)
  for (const arr of code.matchAll(/\[([^\]]*data-(?:zprism|zp)-[a-z0-9-]+[^\]]*)\]\.forEach\([\s\S]*?removeAttribute/g)) {
    for (const m of arr[1].matchAll(/['"](data-(?:zprism|zp)-[a-z0-9-]+)['"]/g)) attrs.add(m[1]);
  }
  return attrs;
}

function extractRemovedElAttrSelectors(code) {
  const attrs = new Set();
  for (const m of code.matchAll(/\[(data-(?:zprism|zp)-[a-z0-9-]+)\]/g)) attrs.add(m[1]);
  return attrs;
}

function setEq(a, b) {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

/* ---- color ratchet scanner (exported for self-check) --------------------- */

const COLOR_LITERAL_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b|\brgba?\([^)]*\)|\bhsla?\([^)]*\)|\boklch\([^)]*\)/g;

/**
 * Strip balanced `var(--custom-prop, <fallback>)` calls (supporting nested
 * parentheses such as `rgba(...)`, `color-mix(...)`, or nested `var(...)`).
 */
function stripVarFallbacks(str) {
  let out = '';
  let i = 0;
  while (i < str.length) {
    if (str.startsWith('var(', i)) {
      const m = /^var\(\s*--[a-zA-Z0-9_-]+\s*,/.exec(str.slice(i));
      if (m) {
        let depth = 0;
        let j = i + 3; // at '('
        for (; j < str.length; j++) {
          if (str[j] === '(') depth++;
          else if (str[j] === ')') {
            depth--;
            if (depth === 0) break;
          }
        }
        if (depth === 0 && j < str.length) {
          out += 'var(--X)';
          i = j + 1;
          continue;
        }
      }
    }
    out += str[i++];
  }
  return out;
}

/**
 * Scan a source file for hardcoded color literals outside --color-* tokens.
 * Exemptions:
 *   1. `var THEMES = { ... }` palette definition block (boot.js).
 *   2. CSS `:root` / `:root[...]` custom property (`--foo: ...`) token definitions.
 *   3. `var(--token, fallback)` fallback arguments (including nested var()).
 *   4. Single-line and block comments.
 */
function scanHardcodedColors(src, relPath = '') {
  const lines = src.split('\n');

  // Locate `var THEMES = { ... }` line range when present.
  let themesStart = -1;
  let themesEnd = -1;
  const themesMatch = /^\s*var THEMES = \{/m.exec(src);
  if (themesMatch) {
    const openIdx = themesMatch.index + themesMatch[0].length - 1;
    const block = extractBraceBlock(src, openIdx);
    if (block) {
      themesStart = src.slice(0, block.start).split('\n').length - 1;
      themesEnd = src.slice(0, block.end).split('\n').length - 1;
    }
  }

  // Track CSS `:root { ... }` token definition blocks.
  let inRootBlock = false;
  let rootBraceDepth = 0;
  let inBlockComment = false;
  const hits = [];

  for (let i = 0; i < lines.length; i++) {
    if (themesStart >= 0 && i >= themesStart && i <= themesEnd) continue;

    let raw = lines[i];

    // Strip multi-line block comments while tracking state across lines.
    let line = '';
    for (let j = 0; j < raw.length; j++) {
      if (inBlockComment) {
        if (raw[j] === '*' && raw[j + 1] === '/') {
          inBlockComment = false;
          j++;
        }
        continue;
      }
      if (raw[j] === '/' && raw[j + 1] === '*') {
        inBlockComment = true;
        j++;
        continue;
      }
      line += raw[j];
    }

    line = stripLineComments(line);

    // Detect `:root` / `:root[...]` CSS token definition blocks.
    const rootHeader = /:root(?:\[[^\]]*\])?\s*\{/.test(line);
    if (rootHeader) {
      inRootBlock = true;
      rootBraceDepth = 0;
    }

    let checkLine = line;
    if (inRootBlock) {
      // Exempt CSS custom-property definitions (`--name: value;`) inside :root blocks.
      checkLine = checkLine.replace(/--[a-zA-Z0-9_-]+\s*:\s*[^;}]+/g, '--TOKEN:0');
      for (const ch of line) {
        if (ch === '{') rootBraceDepth++;
        else if (ch === '}') rootBraceDepth--;
      }
      if (rootBraceDepth <= 0) {
        inRootBlock = false;
        rootBraceDepth = 0;
      }
    }

    // Strip balanced `var(--custom-prop, fallback)` expressions (including nested parens).
    const stripped = stripVarFallbacks(checkLine);

    COLOR_LITERAL_RE.lastIndex = 0;
    let m;
    while ((m = COLOR_LITERAL_RE.exec(stripped)) !== null) {
      hits.push({ file: relPath, line: i + 1, match: m[0], text: raw.trim() });
    }
  }

  return hits;
}

/* ==== 1. Script boundaries & version guard ================================ */
console.log('1. script boundaries & version guard:');
let unmountSnippetStr = '';
let sandboxUnmountStr = '';
{
  const umMatch = /const UNMOUNT_SNIPPET =([\s\S]*?);\s*const PORT_FILE/.exec(DAEMON_SRC);
  ok(Boolean(umMatch), 'daemon.mjs UNMOUNT_SNIPPET..PORT_FILE boundary matches test extraction regex');
  if (umMatch) {
    try {
      unmountSnippetStr = vm.runInNewContext(umMatch[1]);
      ok(typeof unmountSnippetStr === 'string' && unmountSnippetStr.length > 50, 'UNMOUNT_SNIPPET evaluates to non-empty JS string');
      new Function(unmountSnippetStr);
      ok(true, 'UNMOUNT_SNIPPET parses as valid JavaScript');
    } catch (e) {
      ok(false, 'UNMOUNT_SNIPPET evaluates & parses cleanly', e.message);
    }
  }

  const sUmMatch = /const SANDBOX_UNMOUNT_SNIPPET =([\s\S]*?);\s*\n/.exec(DAEMON_SRC);
  ok(Boolean(sUmMatch), 'daemon.mjs SANDBOX_UNMOUNT_SNIPPET boundary extractable');
  if (sUmMatch) {
    try {
      sandboxUnmountStr = vm.runInNewContext(sUmMatch[1]);
      new Function(sandboxUnmountStr);
      ok(typeof sandboxUnmountStr === 'string' && sandboxUnmountStr.length > 30, 'SANDBOX_UNMOUNT_SNIPPET evaluates & parses cleanly');
    } catch (e) {
      ok(false, 'SANDBOX_UNMOUNT_SNIPPET evaluates & parses cleanly', e.message);
    }
  }

  const semverRe = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
  const bootVer = (BOOT_SRC.match(/var PRISM_VERSION = '([^']+)'/) || [])[1] || null;
  const daemonBootVer = (BOOT_SRC.match(/PRISM_VERSION = '([^']+)'/) || [])[1] || null;
  const sbVer = (SANDBOX_SRC.match(/var SANDBOX_VERSION = '([^']+)'/) || [])[1] || null;

  ok(Boolean(bootVer && semverRe.test(bootVer)), `boot.js PRISM_VERSION is valid SemVer (${bootVer})`);
  ok(Boolean(sbVer && semverRe.test(sbVer)), `sandbox.js SANDBOX_VERSION is valid SemVer (${sbVer})`);
  ok(
    DAEMON_SRC.includes("BOOT_SOURCE.match(/PRISM_VERSION = '([^']+)'/)") && daemonBootVer === bootVer,
    'daemon.mjs BOOT_VERSION regex extracts exact boot.js PRISM_VERSION',
  );
  ok(
    DAEMON_SRC.includes("SANDBOX_SOURCE.match(/SANDBOX_VERSION = '([^']+)'/)"),
    'daemon.mjs SANDBOX_VERSION regex matches sandbox.js declaration',
  );

  const verIdx = BOOT_SRC.indexOf(`var PRISM_VERSION = '${bootVer}'`);
  const guardIdx = BOOT_SRC.indexOf('if (window.__zprism)');
  ok(verIdx >= 0 && guardIdx > verIdx, 'boot.js declares PRISM_VERSION before window.__zprism entry guard');
}

/* ==== 2. UNMOUNT closure guard ============================================ */
console.log('2. UNMOUNT closure guard:');
{
  const sweepBlock = extractFunctionBody(BOOT_SRC, 'zpSweepStale');
  ok(Boolean(sweepBlock), 'boot.js defines zpSweepStale()');
  const sweepBody = sweepBlock ? sweepBlock.body : '';

  const bootLines = BOOT_SRC.split('\n');
  const topLevelIds = new Set();
  const ownedIds = new Set();
  const hudChildIds = new Set();

  for (let i = 0; i < bootLines.length; i++) {
    const line = stripLineComments(bootLines[i]);
    const idRe = /(?:\.id\s*=\s*|setAttribute\(\s*['"]id['"]\s*,\s*)['"]([^'"]+)['"]/g;
    let m;
    while ((m = idRe.exec(line)) !== null) {
      const id = m[1];
      const windowCtx = bootLines.slice(Math.max(0, i - 4), Math.min(bootLines.length, i + 8)).join('\n');
      if (windowCtx.includes("setAttribute('data-zprism-owned'") || windowCtx.includes('setAttribute("data-zprism-owned"')) {
        ownedIds.add(id);
      } else if (id === 'zp-eff' && windowCtx.includes('body.appendChild(row)')) {
        // Mounted inside #zprism-hud -> #zp-body, removed with #zprism-hud.
        hudChildIds.add(id);
      } else {
        topLevelIds.add(id);
      }
    }
  }

  const umIds = extractCleanedIds(unmountSnippetStr);
  const sweepIds = extractCleanedIds(sweepBody);

  const missingInUm = [...topLevelIds].filter((id) => !umIds.has(id));
  const missingInSweep = [...topLevelIds].filter((id) => !sweepIds.has(id));
  ok(missingInUm.length === 0, `daemon UNMOUNT_SNIPPET removes all ${topLevelIds.size} top-level DOM/style IDs`, missingInUm);
  ok(missingInSweep.length === 0, `boot.js zpSweepStale() removes all ${topLevelIds.size} top-level DOM/style IDs`, missingInSweep);
  ok(
    setEq(umIds, sweepIds),
    `UNMOUNT_SNIPPET and zpSweepStale() ID sets are strictly symmetric (${umIds.size} IDs)`,
    { onlyDaemon: [...umIds].filter((x) => !sweepIds.has(x)), onlyBoot: [...sweepIds].filter((x) => !umIds.has(x)) },
  );

  // Owned element selector coverage
  const umElAttrs = extractRemovedElAttrSelectors(unmountSnippetStr);
  const sweepElAttrs = extractRemovedElAttrSelectors(sweepBody);
  ok(
    ownedIds.size > 0 && umElAttrs.has('data-zprism-owned') && sweepElAttrs.has('data-zprism-owned'),
    `[data-zprism-owned] element sweep covers ${ownedIds.size} owned overlay IDs (${[...ownedIds].join(', ')})`,
  );
  ok(
    hudChildIds.size === 0 || (umIds.has('zprism-hud') && sweepIds.has('zprism-hud')),
    `HUD child IDs (${[...hudChildIds].join(', ') || 'none'}) removed via #zprism-hud parent`,
  );

  // Extract all data-zprism* / data-zp-* attributes set via setAttribute in boot.js
  const setAttrs = new Set();
  for (let i = 0; i < bootLines.length; i++) {
    const line = stripLineComments(bootLines[i]);
    for (const m of line.matchAll(/setAttribute\(\s*['"](data-(?:zprism|zp)(?:-[a-z0-9-]+)?)['"]/g)) {
      const attr = m[1];
      // data-zp-period is only placed on rows inside #zprism-hud
      if (attr === 'data-zp-period') continue;
      setAttrs.add(attr);
    }
  }

  const umRemovedAttrs = extractRemovedAttrs(unmountSnippetStr);
  const sweepRemovedAttrs = extractRemovedAttrs(sweepBody);
  const missingAttrUm = [...setAttrs].filter((a) => !umRemovedAttrs.has(a) && !umElAttrs.has(a));
  const missingAttrSweep = [...setAttrs].filter((a) => !sweepRemovedAttrs.has(a) && !sweepElAttrs.has(a));
  ok(missingAttrUm.length === 0, `daemon UNMOUNT_SNIPPET cleans all ${setAttrs.size} data-zprism*/data-zp-* attrs`, missingAttrUm);
  ok(missingAttrSweep.length === 0, `boot.js zpSweepStale() cleans all ${setAttrs.size} data-zprism*/data-zp-* attrs`, missingAttrSweep);
  ok(
    setEq(umRemovedAttrs, sweepRemovedAttrs) && setEq(umElAttrs, sweepElAttrs),
    'UNMOUNT_SNIPPET and zpSweepStale() attribute & element-marker cleanup sets are strictly symmetric',
    {
      umAttrs: [...umRemovedAttrs],
      sweepAttrs: [...sweepRemovedAttrs],
      umElAttrs: [...umElAttrs],
      sweepElAttrs: [...sweepElAttrs],
    },
  );

  // CSS Custom Highlights coverage
  const highlights = new Set([...BOOT_SRC.matchAll(/CSS\.highlights\.set\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]));
  const missHlUm = [...highlights].filter((h) => !unmountSnippetStr.includes(`CSS.highlights.delete("${h}")`) && !unmountSnippetStr.includes(`CSS.highlights.delete('${h}')`));
  const missHlSweep = [...highlights].filter((h) => !sweepBody.includes(`CSS.highlights.delete('${h}')`) && !sweepBody.includes(`CSS.highlights.delete("${h}")`));
  ok(highlights.size > 0 && missHlUm.length === 0 && missHlSweep.length === 0, `CSS.highlights cleanup covers all ${highlights.size} highlights (${[...highlights].join(', ')})`);

  // documentElement custom properties (--zprism-sync)
  const rootProps = new Set([...BOOT_SRC.matchAll(/documentElement\.style\.setProperty\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]));
  const missPropUm = [...rootProps].filter((p) => !unmountSnippetStr.includes(`removeProperty("${p}")`) && !unmountSnippetStr.includes(`removeProperty('${p}')`));
  const missPropSweep = [...rootProps].filter((p) => !sweepBody.includes(`removeProperty('${p}')`) && !sweepBody.includes(`removeProperty("${p}")`));
  ok(rootProps.size > 0 && missPropUm.length === 0 && missPropSweep.length === 0, `root style property cleanup covers ${[...rootProps].join(', ')}`);

  // Shadow DOM cleanup (diffs-container, zp-wfold, adoptedStyleSheets.__zprism)
  for (const token of ['diffs-container', 'zp-wfold', 'adoptedStyleSheets', '__zprism']) {
    ok(unmountSnippetStr.includes(token) && sweepBody.includes(token), `shadow DOM cleanup covers ${token} in both daemon & boot`);
  }
  ok(
    unmountSnippetStr.includes('__zpCleanup') && sweepBody.includes('__zpCleanup'),
    'generation disposer cleanup (__zpCleanup) is wired symmetrically in both daemon & boot',
  );

  // sandbox.js unmount closure
  const sbStyleId = (SANDBOX_SRC.match(/var STYLE_ID = '([^']+)'/) || [])[1];
  const sbCustomId = (SANDBOX_SRC.match(/var CUSTOM_CSS_ID = '([^']+)'/) || [])[1];
  const sbAttrs = new Set([...SANDBOX_SRC.matchAll(/documentElement\.setAttribute\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]));
  const sbUnmountBlock = extractFunctionBody(SANDBOX_SRC, 'unmount');
  const sbUnmountBody = sbUnmountBlock ? sbUnmountBlock.body : '';
  ok(Boolean(sbStyleId) && sandboxUnmountStr.includes(`#${sbStyleId}`) && sbUnmountBody.includes('STYLE_ID'), `sandbox unmount covers #${sbStyleId}`);
  ok(Boolean(sbCustomId) && sandboxUnmountStr.includes(`#${sbCustomId}`) && sbUnmountBody.includes('CUSTOM_CSS_ID'), `sandbox unmount covers #${sbCustomId}`);
  const missSbAttr = [...sbAttrs].filter((a) => !sandboxUnmountStr.includes(`removeAttribute("${a}")`) || !sbUnmountBody.includes(`removeAttribute('${a}')`));
  ok(sbAttrs.size > 0 && missSbAttr.length === 0, `sandbox unmount cleans all root attrs (${[...sbAttrs].join(', ')})`, missSbAttr);
  ok(sandboxUnmountStr.includes('delete window.__zprismSandbox') && sbUnmountBody.includes('delete window.__zprismSandbox'), 'sandbox unmount clears window.__zprismSandbox');
  ok(unmountSnippetStr.includes('document.title') && sweepBody.includes('document.title'), 'UNMOUNT_SNIPPET and zpSweepStale() both strip unread title prefix');
}

/* ==== 3. document-start pure-declaration guard ============================ */
console.log('3. document-start pure-declaration guard:');
{
  const forbiddenDomRe = /\b(document\.documentElement|document\.body|document\.head|document\.querySelector|document\.querySelectorAll|document\.getElementById|document\.createElement|appendChild|new\s+MutationObserver)\b/;

  // 3a. boot.js top-level wrapper static check
  const bootMainDecl = /var zpBootMain = function \(\) \{/.exec(BOOT_SRC);
  ok(Boolean(bootMainDecl), 'boot.js wraps payload in deferred zpBootMain');
  if (bootMainDecl) {
    const openIdx = bootMainDecl.index + bootMainDecl[0].length - 1;
    const block = extractBraceBlock(BOOT_SRC, openIdx);
    ok(Boolean(block), 'boot.js zpBootMain block balances cleanly');
    if (block) {
      const before = stripBlockComments(BOOT_SRC.slice(0, bootMainDecl.index));
      const after = stripBlockComments(BOOT_SRC.slice(block.end + 1));
      ok(!forbiddenDomRe.test(before), 'boot.js top-level prologue before zpBootMain touches zero DOM', before.trim());
      ok(!forbiddenDomRe.test(after), 'boot.js top-level epilogue after zpBootMain touches zero DOM', after.trim());
      ok(
        /if\s*\(\s*document\.readyState\s*===\s*'loading'\s*\)\s*\{\s*document\.addEventListener\(\s*'DOMContentLoaded'\s*,\s*zpBootMain\s*\)\s*;\s*\}\s*else\s*\{\s*zpBootMain\(\)\s*;\s*\}/.test(after),
        'boot.js defers execution to DOMContentLoaded when document.readyState === "loading"',
      );
    }
  }

  // 3b. boot.js VM runtime simulation at document-start (documentElement === null)
  {
    const listeners = [];
    const doc = {
      readyState: 'loading',
      documentElement: null,
      body: null,
      head: null,
      addEventListener(ev, fn) { listeners.push({ ev, fn }); },
    };
    const ctx = { document: doc };
    ctx.window = ctx;
    ctx.globalThis = ctx;
    let bootErr = null;
    try {
      vm.runInNewContext(BOOT_SRC, ctx);
    } catch (e) {
      bootErr = e;
    }
    ok(bootErr === null, 'boot.js executes cleanly at document-start (documentElement=null)', bootErr?.stack);
    ok(
      listeners.length === 1 && listeners[0].ev === 'DOMContentLoaded' && typeof listeners[0].fn === 'function' && !ctx.__zprism,
      'boot.js queues exactly one DOMContentLoaded handler and does not mount early',
      { listenerCount: listeners.length, mountedEarly: Boolean(ctx.__zprism) },
    );
  }

  // 3c. sandbox.js top-level static check (hollow out inner function bodies)
  {
    const iifeOpen = SANDBOX_SRC.indexOf('(function () {');
    const iifeBlock = iifeOpen >= 0 ? extractBraceBlock(SANDBOX_SRC, SANDBOX_SRC.indexOf('{', iifeOpen)) : null;
    ok(Boolean(iifeBlock), 'sandbox.js outer IIFE parses cleanly');
    if (iifeBlock) {
      let topLevel = iifeBlock.body.slice(1, -1);
      // Hollow out every named inner function declaration body so only top-level statements remain.
      const fnDeclRe = /function\s+[a-zA-Z0-9_$]+\s*\([^)]*\)\s*\{/g;
      let cursor = 0;
      let hollowed = '';
      let m;
      while ((m = fnDeclRe.exec(topLevel)) !== null) {
        if (m.index < cursor) continue;
        hollowed += topLevel.slice(cursor, m.index + m[0].length);
        const fnOpen = m.index + m[0].length - 1;
        const fnBlock = extractBraceBlock(topLevel, fnOpen);
        if (!fnBlock) break;
        hollowed += '}';
        cursor = fnBlock.end + 1;
        fnDeclRe.lastIndex = cursor;
      }
      hollowed += topLevel.slice(cursor);
      const cleanedTop = stripBlockComments(hollowed).split('\n').map(stripLineComments).join('\n');
      ok(!forbiddenDomRe.test(cleanedTop), 'sandbox.js top-level IIFE (outside helper methods) touches zero DOM', cleanedTop.match(forbiddenDomRe)?.[0]);
    }
  }

  // 3d. sandbox.js VM runtime simulation at document-start (documentElement === null)
  {
    const doc = { readyState: 'loading', documentElement: null, body: null, head: null };
    const ctx = { document: doc };
    ctx.window = ctx;
    ctx.globalThis = ctx;
    let sbErr = null;
    try {
      vm.runInNewContext(SANDBOX_SRC, ctx);
    } catch (e) {
      sbErr = e;
    }
    ok(sbErr === null && Boolean(ctx.__zprismSandbox), 'sandbox.js executes cleanly at document-start (documentElement=null) and registers API', sbErr?.stack);
  }
}

/* ==== 4. Style / color ratchet (precise scoring + soft tighten hint) ====== */
console.log('4. style/color ratchet (exempts THEMES / :root tokens & var(--*, fallback)):');
{
  // 4a. Self-test scanner precision to prevent silent regex regressions
  const synthetic = [
    'var THEMES = {',
    '  t: { dark: { "--color-brand": "#112233", "--color-bg": "rgba(1,2,3,.5)" } }',
    '};',
    ':root { --x-a: #abcdef; --x-b: oklch(97% 0 0); }',
    'var ok1 = "color:var(--color-brand, #2dd4bf);";',
    'var ok2 = "background:var(--color-menu-hover, var(--color-selected, rgba(45,212,191,.12)));";',
    '// comment #deadbeef rgba(9,9,9,.9)',
    '/* block comment #cafe00 */',
    'var bad1 = "color:#ff00aa; background:rgba(1,2,3,.4); border-color:oklch(50% 0.1 200);";',
  ].join('\n');
  const selfHits = scanHardcodedColors(synthetic, '<synthetic>');
  ok(
    selfHits.length === 3 &&
      selfHits[0].match === '#ff00aa' &&
      selfHits[1].match === 'rgba(1,2,3,.4)' &&
      selfHits[2].match === 'oklch(50% 0.1 200)',
    'color scanner exempts THEMES, :root tokens, comments & nested var() fallbacks while catching bare literals',
    selfHits.map((h) => h.match),
  );

  // 4b. Load baseline and evaluate tracked files
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
  const trackedFiles = Object.keys(baseline.files || {});
  ok(trackedFiles.length >= 3, `ratchet-baseline.json tracks ${trackedFiles.length} files`);

  const observed = {};
  const tightened = [];

  for (const relPath of trackedFiles) {
    const absPath = resolve(REPO_ROOT, relPath);
    const src = readFileSync(absPath, 'utf8');
    const hits = scanHardcodedColors(src, relPath);
    const maxAllowed = baseline.files[relPath];
    observed[relPath] = hits.length;

    if (VERBOSE && hits.length > 0) {
      console.log(`    [verbose] ${relPath} (${hits.length} hits):`);
      for (const h of hits) console.log(`      L${h.line}: ${h.match} | ${h.text.slice(0, 100)}`);
    }

    if (hits.length > maxAllowed) {
      const sample = hits.slice(0, 8).map((h) => `L${h.line}:${h.match}`).join(', ');
      ok(false, `${relPath}: ${hits.length} hardcoded colors exceeds baseline ${maxAllowed} (+${hits.length - maxAllowed})`, sample);
    } else if (hits.length < maxAllowed) {
      ok(true, `${relPath}: ${hits.length} <= baseline ${maxAllowed} (improved by -${maxAllowed - hits.length})`);
      tightened.push({ relPath, from: maxAllowed, to: hits.length });
      console.log(`  HINT can tighten baseline for ${relPath}: ${maxAllowed} -> ${hits.length} (run: node app/tools/static-ratchet-test.mjs --update-baseline)`);
    } else {
      ok(true, `${relPath}: ${hits.length} === baseline ${maxAllowed}`);
    }
  }

  // Enforce sandbox.js hard-zero invariant explicitly
  ok(observed['app/payload/sandbox.js'] === 0 && baseline.files['app/payload/sandbox.js'] === 0, 'sandbox.js color baseline locked at 0');

  if (UPDATE_BASELINE) {
    if (fail > 0) {
      console.error('\nRefusing --update-baseline because other guards or regressions failed.');
    } else {
      const next = { ...baseline, files: { ...baseline.files, ...observed } };
      writeFileSync(BASELINE_PATH, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
      console.log(`\nUpdated ${BASELINE_PATH}:`, JSON.stringify(observed));
      if (tightened.length === 0) console.log('Baseline already at tightest observed counts.');
    }
  }
}

/* ==== 5. Version & doc consistency ======================================== */
console.log('5. version & doc consistency:');
{
  const headerSrc = readFileSync(join(APP_DIR, 'payload', 'src', '00-header.js'), 'utf8');
  const verMatch = headerSrc.match(/var PRISM_VERSION = '([^']+)'/);
  const ver = verMatch ? verMatch[1] : null;
  const minorMatch = ver ? ver.match(/^(\d+\.\d+)\.\d+/) : null;
  const minorTag = minorMatch ? `${minorMatch[1]}.x` : null;
  ok(Boolean(ver && minorTag), `PRISM_VERSION resolved from src/00-header.js (${ver})`);

  if (ver && minorTag) {
    const citation = readFileSync(join(REPO_ROOT, 'CITATION.cff'), 'utf8');
    const cffVer = (citation.match(/^version:\s*([^\s#]+)/m) || [])[1] || null;
    ok(cffVer === ver, `CITATION.cff version (${cffVer}) matches PRISM_VERSION (${ver})`);

    for (const readmeName of ['README.md', 'README.en.md']) {
      const txt = readFileSync(join(REPO_ROOT, readmeName), 'utf8');
      const badgeVer = (txt.match(/img\.shields\.io\/badge\/Version-([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)-/) || [])[1] || null;
      const introVer = (txt.match(/\*\*zcode-prism \(`v([^`]+)`\)\*\*/) || [])[1] || null;
      const bibVer = (txt.match(/^\s*version\s*=\s*\{([^}]+)\}/m) || [])[1] || null;
      ok(badgeVer === ver, `${readmeName} badge version (${badgeVer}) matches ${ver}`);
      ok(introVer === ver, `${readmeName} intro version (${introVer}) matches ${ver}`);
      ok(bibVer === ver, `${readmeName} BibTeX version (${bibVer}) matches ${ver}`);
    }

    const changelog = readFileSync(join(REPO_ROOT, 'CHANGELOG.md'), 'utf8');
    const clVer = (changelog.match(/^## \[(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]/m) || [])[1] || null;
    ok(clVer === ver, `CHANGELOG.md top released heading (${clVer}) matches ${ver}`);

    const security = readFileSync(join(REPO_ROOT, 'SECURITY.md'), 'utf8');
    const supportedLines = security.split('\n').filter((l) => l.includes('✅'));
    const minorCovered = supportedLines.some((l) => l.includes(minorTag));
    ok(minorCovered, `SECURITY.md supported table covers ${minorTag}`, supportedLines.join(' | '));
  }
}

/* ==== 6. Public-repo, clean-room, license & workflow security guard ======= */
console.log('6. public-repo, clean-room, license & workflow security guard:');
{
  // 6a. Tracked forbidden paths & zero-npm-dependency boundary (enforced in CI, not just opt-in pre-commit)
  const gitRes = spawnSync('git', ['ls-files', '-z'], { cwd: REPO_ROOT, encoding: 'utf8' });
  /* This whole block asks "is anything forbidden TRACKED", which is only a
   * meaningful question inside a git work tree. A source tree copied into a VM
   * or a tarball extract has no index, and failing there reported a repo-hygiene
   * violation that does not exist. CI always has the work tree, so the real
   * guard still runs where it matters. */
  const gitAvailable = gitRes.status === 0 && gitRes.stdout.length > 0;
  if (gitAvailable) {
    ok(true, 'git ls-files lists tracked repository files');
  } else {
    const inWorkTree = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: REPO_ROOT, encoding: 'utf8' });
    const isTree = inWorkTree.status === 0 && String(inWorkTree.stdout).trim() === 'true';
    if (isTree) {
      ok(false, 'git ls-files lists tracked repository files', 'inside a work tree but the index is empty — real failure');
    } else {
      console.log('  SKIP tracked-file guard (not a git work tree; CI runs it with the index present)');
    }
  }
  if (gitAvailable) {
    const tracked = gitRes.stdout.split('\0').filter(Boolean);
    const forbiddenPathRules = [
      { re: /^reference(?:\/|$)/, tag: 'clean-room:reference' },
      { re: /^app\/config\.json$/, tag: 'local-config' },
      { re: /^app\/evidence\/(?!v05-demo\.csv$)/, tag: 'local-evidence' },
      { re: /^poc\/evidence\//, tag: 'poc-evidence' },
      { re: /^poc\/[^/]+\/shots\/.+\.png$/, tag: 'poc-shots' },
      { re: /^poc\/(?:cache-hit-trend-preview|compact-context-preview|third-party-provider-preview)\//, tag: 'poc-draft-preview' },
      { re: /(?:^|\/)(?:\.env(?:\..+)?|.*\.log|.*\.sqlite(?:-.*)?|.*\.key|.*\.pem)$/, tag: 'sensitive-artifact' },
    ];
    const forbiddenHits = [];
    for (const p of tracked) {
      for (const r of forbiddenPathRules) {
        if (r.re.test(p)) {
          forbiddenHits.push(`${p} [${r.tag}]`);
          break;
        }
      }
    }
    ok(forbiddenHits.length === 0, `no forbidden/clean-room/sensitive tracked files (${tracked.length} tracked)`, forbiddenHits);

    const isForbiddenDepPath = (p) => {
      if (/^website\/(?:package\.json|package-lock\.json)$/.test(p)) return false;
      return /(?:^|\/)(?:package\.json|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/.test(p) ||
        /(?:^|\/)node_modules(?:\/|$)/.test(p) ||
        /^website\/(?:\.astro|dist)(?:\/|$)/.test(p);
    };
    const depCases = [
      ['website/package.json', false],
      ['website/package-lock.json', false],
      ['package.json', true],
      ['app/package.json', true],
      ['poc/package.json', true],
      ['website-evil/package.json', true],
      ['website/sub/package.json', true],
      ['website/yarn.lock', true],
      ['website/pnpm-lock.yaml', true],
      ['website/node_modules/astro/package.json', true],
      ['website/.astro/types.d.ts', true],
      ['website/dist/index.html', true],
    ];
    const badDepCases = depCases.filter(([p, want]) => isForbiddenDepPath(p) !== want);
    ok(badDepCases.length === 0, 'zero-dep path guard allows only website/{package,package-lock}.json', badDepCases);

    const depHits = tracked.filter(isForbiddenDepPath);
    ok(depHits.length === 0, 'zero npm/package-manager manifests or node_modules tracked outside website/', depHits);
  }

  // 6b. License consistency (GPL-3.0-only across legal & contributor docs)
  const notice = readFileSync(join(REPO_ROOT, 'NOTICE'), 'utf8');
  ok(
    notice.includes('GPL-3.0-only') && !/or\s+(?:\(at your option\)\s+)?any\s+later\s+version/i.test(notice),
    'NOTICE specifies GPL-3.0-only without "or any later version" conflict',
  );
  const citation = readFileSync(join(REPO_ROOT, 'CITATION.cff'), 'utf8');
  ok(/^license:\s*GPL-3\.0-only\s*$/m.test(citation), 'CITATION.cff declares license: GPL-3.0-only');
  for (const docName of ['README.md', 'README.en.md', 'CONTRIBUTING.md']) {
    const txt = readFileSync(join(REPO_ROOT, docName), 'utf8');
    ok(txt.includes('GPL-3.0-only'), `${docName} references GPL-3.0-only`);
  }

  // 6c. Community & collaboration baseline files
  const requiredCommunityFiles = [
    'LICENSE',
    'NOTICE',
    'CODE_OF_CONDUCT.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    '.github/CODEOWNERS',
    '.github/SUPPORT.md',
    '.github/PULL_REQUEST_TEMPLATE.md',
    '.github/dependabot.yml',
    '.github/release.yml',
  ];
  const missingCommunity = requiredCommunityFiles.filter((rel) => !existsSync(join(REPO_ROOT, rel)));
  ok(missingCommunity.length === 0, `all ${requiredCommunityFiles.length} community/governance files present`, missingCommunity);

  // 6d. GitHub Actions workflow security invariants
  const ciYml = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  ok(
    /^permissions:\s*\n\s+contents:\s*read\b/m.test(ciYml) && !/:\s*write\b/.test(ciYml),
    'ci.yml pins least-privilege read-only permissions',
  );

  const triagePath = join(REPO_ROOT, '.github', 'workflows', 'pr-triage.yml');
  ok(existsSync(triagePath), 'pr-triage.yml exists');
  if (existsSync(triagePath)) {
    const triageYml = readFileSync(triagePath, 'utf8');
    const triageCode = triageYml
      .split('\n')
      .filter((l) => !/^\s*#/.test(l))
      .join('\n');
    ok(!/\bactions\/checkout\b/.test(triageCode), 'pr-triage.yml never uses actions/checkout (pull_request_target safety)');
    ok(
      !/\$\{\{\s*github\.(?:event\.pull_request\.(?:title|body|head\.)|head_ref)/.test(triageCode),
      'pr-triage.yml never interpolates untrusted PR strings via ${{ ... }}',
    );
    ok(
      /^permissions:/m.test(triageCode) && !/contents:\s*write\b/.test(triageCode),
      'pr-triage.yml declares minimal permissions without contents: write',
    );
  }

  const releasePath = join(REPO_ROOT, '.github', 'workflows', 'release.yml');
  ok(existsSync(releasePath), 'release.yml exists');
  if (existsSync(releasePath)) {
    const relYml = readFileSync(releasePath, 'utf8');
    const relCode = relYml
      .split('\n')
      .filter((l) => !/^\s*#/.test(l))
      .join('\n');
    ok(
      /\btags:\s*\n/.test(relCode) && !/\bpull_request(?:_target)?\b/.test(relCode),
      'release.yml triggers exclusively on version tags (never on PRs)',
    );
    ok(/\bdraft:\s*true\b/.test(relCode), 'release.yml creates Draft Releases only (requires maintainer publish)');
  }

  // 6e. Share-card provenance: the HTML is the source, and the repo-side and site-side PNG must not drift apart
  const cardHtml = join(REPO_ROOT, 'assets', 'social-preview.html');
  const cardRepoPng = join(REPO_ROOT, 'assets', 'social-preview.png');
  const cardSitePng = join(REPO_ROOT, 'website', 'public', 'social-preview.png');
  ok(existsSync(cardHtml), 'assets/social-preview.html is the declared share-card source');
  ok(
    existsSync(cardRepoPng)
      && existsSync(cardSitePng)
      && readFileSync(cardRepoPng).equals(readFileSync(cardSitePng)),
    'assets/social-preview.png and website/public/social-preview.png are byte-identical',
  );

  // 6f. HOST_FACTS count in the HANDOFF index must equal the enumerated facts (drifted twice: 33→34, then 36→38)
  const hostFacts = readFileSync(join(REPO_ROOT, 'docs', 'HOST_FACTS.md'), 'utf8');
  const factsEnd = hostFacts.search(/^## .*事故记录/m);
  const factNums = [...hostFacts
    .slice(0, factsEnd < 0 ? hostFacts.length : factsEnd)
    .matchAll(/^(\d+)\.\s/gm)]
    .map((m) => Number(m[1]));
  const factCount = factNums.length;
  ok(
    factCount > 0 && factNums.every((n, i) => n === i + 1),
    `HOST_FACTS.md enumerates ${factCount} contiguous numbered facts`,
  );
  const handoffSrc = readFileSync(join(REPO_ROOT, 'HANDOFF.md'), 'utf8');
  const factClaims = [...handoffSrc.matchAll(/(\d+)\s*条(?:\s*ZCode)?\s*宿主实测事实/g)].map((m) => Number(m[1]));
  ok(
    factClaims.length > 0 && factClaims.every((n) => n === factCount),
    `every HANDOFF host-fact count claim equals ${factCount} (found: ${factClaims.join(', ') || 'none'})`,
  );
}

/* ==== 7. Engineering governance ratchet (LESSONS / DECISIONS / CI gate) === */
console.log('7. engineering governance ratchet (LESSONS.md cap, dual-axis Seen lines, DECISIONS & CI gate):');
{
  const LESSONS_MAX_LINES = 150;
  const LESSONS_WARN_LINES = 135;

  function lessonsHeadroomHint(lineCount) {
    if (lineCount > LESSONS_MAX_LINES || lineCount < LESSONS_WARN_LINES) return null;
    return `HINT LESSONS.md line budget nearing cap (${lineCount}/${LESSONS_MAX_LINES}, ${LESSONS_MAX_LINES - lineCount} left) -> run \`node app/tools/retro-digest.mjs\` and promote/compact entries before hitting ${LESSONS_MAX_LINES}`;
  }

  // Dual-axis Seen metadata: `Seen N× / Dd (YYYY-MM-DD, ...)`.
  //   N = cumulative hits (same-day recurrences DO increment it)
  //   D = distinct days, which must equal the deduped date list in parentheses
  // The old single-axis shape (`Seen 3× (one date)`) is intentionally
  // unparseable: a leftover line silently drops out of `entries`, which the
  // titles-vs-entries equality gate below turns red instead of letting the
  // funnel quietly count zero candidates.
  const SEEN_RE = /^\s*-\s*Seen\s+(\d+)×\s*\/\s*(\d+)d\s*\(([^)]+)\)/i;
  const TITLE_RE = /^\s*\d+\.\s+\*\*(.+?)\*\*/;

  function parseActiveLessons(md) {
    const activeIdx = md.search(/^##\s+Active Lessons\b/m);
    if (activeIdx < 0) return { hasSection: false, entries: [], titles: 0 };
    const activeSec = md.slice(activeIdx);
    const entries = [];
    let titles = 0;
    let currentTitle = '';
    for (const line of activeSec.split(/\r?\n/)) {
      const tm = line.match(TITLE_RE);
      if (tm) {
        titles++;
        currentTitle = tm[1].trim();
        continue;
      }
      const sm = line.match(SEEN_RE);
      if (sm) {
        const dates = [...new Set(sm[3].match(/\d{4}-\d{2}-\d{2}/g) || [])];
        entries.push({
          title: currentTitle || '(untitled)',
          count: Number.parseInt(sm[1], 10),
          days: Number.parseInt(sm[2], 10),
          dates,
        });
      }
    }
    return { hasSection: true, entries, titles };
  }

  function validSeenEntry(e) {
    return (
      Number.isInteger(e.count) && e.count >= 1 &&
      Number.isInteger(e.days) && e.days >= 1 &&
      e.days <= e.count &&
      e.days === e.dates.length
    );
  }

  // L2 has two independent lines: chronic (>=3 distinct days) forces promotion,
  // acute (>=3 hits but <3 days) only hints and waits for the maintainer.
  function classifySeen(e) {
    if (e.days >= 3) return 'chronic';
    if (e.count >= 3) return 'acute';
    if (e.days === 2) return 'watch';
    return 'idle';
  }

  // 7a. Self-test the parser / validator / classifier, including a legacy line
  //     that must silently vanish (proving the titles-vs-entries gate has teeth)
  const syntheticLessons = [
    '# LESSONS',
    '> Rule: promote at Seen 3× (2026-01-01, 2026-01-02, 2026-01-03).',
    '## Active Lessons',
    '1. **Sample chronic**',
    '   - Seen 3× / 3d (2026-12-01, 2026-12-02, 2026-12-03).',
    '2. **Sample acute**',
    '   - Seen 4× / 2d (2026-12-04, 2026-12-05).',
    '3. **Sample watch**',
    '   - Seen 2× / 2d (2026-12-04, 2026-12-05).',
    '4. **Sample idle**',
    '    - Seen 1× / 1d (2026-12-06).',
    '5. **Sample legacy**',
    '    - Seen 3× (2026-12-06).',
  ].join('\n');
  const parsedSelf = parseActiveLessons(syntheticLessons);
  const selfBuckets = parsedSelf.entries.map((e) => `${e.title.split(' ')[1]}:${classifySeen(e)}`);
  ok(
    parsedSelf.hasSection &&
      parsedSelf.titles === 5 &&
      parsedSelf.entries.length === 4 &&
      parsedSelf.entries[0].count === 3 &&
      parsedSelf.entries[0].days === 3 &&
      parsedSelf.entries[1].count === 4 &&
      parsedSelf.entries[1].days === 2 &&
      parsedSelf.entries[1].dates.length === 2 &&
      JSON.stringify(selfBuckets) === JSON.stringify(['chronic:chronic', 'acute:acute', 'watch:watch', 'idle:idle']),
    'Active Lessons parser ignores header prose and extracts both Seen axes + buckets them',
    { titles: parsedSelf.titles, entries: parsedSelf.entries.length, selfBuckets },
  );
  ok(
    parsedSelf.entries.length === parsedSelf.titles - 1,
    'a legacy single-axis Seen line yields no entry (titles-vs-entries gate catches it)',
    { titles: parsedSelf.titles, entries: parsedSelf.entries.length },
  );
  const validatorCases = [
    [{ count: 3, days: 1, dates: ['2026-12-07'] }, true],
    [{ count: 3, days: 3, dates: ['a', 'b', 'c'] }, true],
    [{ count: 1, days: 2, dates: ['a', 'b'] }, false],
    [{ count: 3, days: 2, dates: ['a'] }, false],
    [{ count: 2, days: 0, dates: [] }, false],
  ];
  ok(
    validatorCases.every(([e, want]) => validSeenEntry(e) === want),
    'Seen validator accepts days<=count with a matching date list and rejects the three drift shapes',
    validatorCases.map(([e, want]) => `${e.count}×/${e.days}d→${validSeenEntry(e)}(want ${want})`),
  );
  ok(
    lessonsHeadroomHint(134) === null &&
      typeof lessonsHeadroomHint(135) === 'string' &&
      typeof lessonsHeadroomHint(150) === 'string' &&
      lessonsHeadroomHint(151) === null,
    'LESSONS.md headroom HINT fires at [135, 150] and stays silent below 135 or above 150',
  );

  // 7b. LESSONS.md existence, hard <= 150-line cap & non-blocking dual-line HINTs
  const lessonsPath = join(REPO_ROOT, 'LESSONS.md');
  ok(existsSync(lessonsPath), 'LESSONS.md exists at repository root');
  if (existsSync(lessonsPath)) {
    const lessonsMd = readFileSync(lessonsPath, 'utf8');
    const lineCount = lessonsMd.split(/\r?\n/).length - (lessonsMd.endsWith('\n') ? 1 : 0);
    ok(
      lineCount <= LESSONS_MAX_LINES,
      `LESSONS.md line budget: ${lineCount} <= ${LESSONS_MAX_LINES}`,
      lineCount > LESSONS_MAX_LINES ? `exceeded by +${lineCount - LESSONS_MAX_LINES} lines; promote or archive entries` : undefined,
    );
    const headroomHint = lessonsHeadroomHint(lineCount);
    if (headroomHint) console.log(`  ${headroomHint}`);
    const parsed = parseActiveLessons(lessonsMd);
    ok(parsed.hasSection, 'LESSONS.md contains "## Active Lessons" section');
    ok(
      parsed.entries.length === parsed.titles && parsed.titles > 0,
      `every one of the ${parsed.titles} active LESSONS entries carries a parseable "Seen N× / Dd (dates)" line`,
      { titles: parsed.titles, entries: parsed.entries.length },
    );
    const invalidEntries = parsed.entries.filter((e) => !validSeenEntry(e));
    ok(
      invalidEntries.length === 0,
      `all ${parsed.entries.length} active LESSONS entries have self-consistent Seen N× / Dd (YYYY-MM-DD) metadata`,
      invalidEntries,
    );
    for (const e of parsed.entries.filter((x) => x.days >= 3)) {
      console.log(
        `  HINT LESSONS.md CHRONIC promotion candidate (Seen ${e.count}× / ${e.days}d: ${e.dates.join(', ')}): "${e.title}" -> promote to AGENTS.md or static-ratchet-test.mjs and remove from LESSONS.md`,
      );
    }
    for (const e of parsed.entries.filter((x) => x.days < 3 && x.count >= 3)) {
      console.log(
        `  HINT LESSONS.md ACUTE candidate (Seen ${e.count}× / ${e.days}d — ${e.days} day(s) only): "${e.title}" -> chronic line not reached; maintainer decides whether to promote`,
      );
    }
  }

  // 7c. docs/DECISIONS.md existence & CLAUDE.md / AGENTS.md wiring
  const decisionsPath = join(REPO_ROOT, 'docs', 'DECISIONS.md');
  ok(existsSync(decisionsPath), 'docs/DECISIONS.md exists');
  const claudeMd = readFileSync(join(REPO_ROOT, 'CLAUDE.md'), 'utf8');
  ok(
    /^\s*@AGENTS\.md\s*$/m.test(claudeMd) && /^\s*@LESSONS\.md\s*$/m.test(claudeMd),
    'CLAUDE.md imports both @AGENTS.md and @LESSONS.md',
  );
  const agentsMd = readFileSync(join(REPO_ROOT, 'AGENTS.md'), 'utf8');
  ok(
    agentsMd.includes('LESSONS.md') && agentsMd.includes('docs/DECISIONS.md') && agentsMd.includes('retro-digest.mjs'),
    'AGENTS.md routes to LESSONS.md, docs/DECISIONS.md, and retro-digest.mjs',
  );

  // 7d. Explicit Not-run verification disclosure in PR template & pr-triage.yml
  const prTpl = readFileSync(join(REPO_ROOT, '.github', 'PULL_REQUEST_TEMPLATE.md'), 'utf8');
  ok(/Not\s*run/i.test(prTpl), 'PULL_REQUEST_TEMPLATE.md includes explicit "Not run" disclosure field');
  const triageYml = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'pr-triage.yml'), 'utf8');
  ok(
    triageYml.includes("f.startsWith('app/')") && /Not\\s\*run/i.test(triageYml),
    'pr-triage.yml enforces explicit "Not run" field for PRs touching app/',
  );

  // 7e. ci.yml <-> release.yml required CI check alignment (locks against cancelled/failed CI releases)
  const ciYml = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const jobsIdx = ciYml.search(/^jobs:\s*$/m);
  const jobsBody = jobsIdx >= 0 ? ciYml.slice(jobsIdx) : '';
  const ciJobNames = [...jobsBody.matchAll(/^ {4}name:\s*(.+)$/gm)].map((m) => m[1].trim());
  ok(ciJobNames.length >= 2, `ci.yml exposes ${ciJobNames.length} named CI jobs`, ciJobNames);
  const relYml = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  ok(
    /\bchecks:\s*read\b/.test(relYml) && relYml.includes('checks.listForRef'),
    'release.yml requests checks: read and queries checks.listForRef before creating Draft Release',
  );
  const missingInRelease = ciJobNames.filter((name) => !relYml.includes(name));
  ok(
    missingInRelease.length === 0,
    'release.yml CI gate checks every named job in ci.yml',
    missingInRelease,
  );
}

/* ==== 8. module capability table (C1) ===================================== */
console.log('8. module capability table & boot seams:');
{
  const tableRe = /var ZP_CAPS = (\[[\s\S]*?\n {2}\];)/;
  const tableTxt = (tableRe.exec(BOOT_SRC) || [])[1];
  ok(Boolean(tableTxt), 'boot.js declares the ZP_CAPS capability table');
  let caps = [];
  try {
    caps = vm.runInNewContext(tableTxt || '[]');
  } catch (e) {
    ok(false, 'ZP_CAPS parses as a data table', e.message);
  }
  const ids = caps.map((c) => c.id);
  ok(ids.length >= 20, `capability table declares ${ids.length} modules`, ids.length);
  ok(new Set(ids).size === ids.length, 'capability ids are unique', ids.filter((x, i) => ids.indexOf(x) !== i));
  ok(caps[0] && caps[0].id === 'runtime' && caps[0].required === true, 'runtime is the first capability and the only required mount class');

  // dependency edges must point at declared, non-self, acyclic ids
  const unknownNeed = [];
  const selfNeed = [];
  for (const c of caps) {
    for (const n of c.needs || []) {
      if (!ids.includes(n)) unknownNeed.push(`${c.id}->${n}`);
      if (n === c.id) selfNeed.push(c.id);
    }
  }
  ok(unknownNeed.length === 0, 'every needs[] edge names a declared capability', unknownNeed);
  ok(selfNeed.length === 0, 'no capability declares itself in needs[]', selfNeed);
  const needMap = {};
  for (const c of caps) needMap[c.id] = c.needs || [];
  const mark = {};
  let cycle = null;
  const visit = (id, path) => {
    if (cycle) return;
    if (mark[id] === 'done') return;
    if (mark[id] === 'visiting') { cycle = [...path, id].join(' -> '); return; }
    mark[id] = 'visiting';
    for (const n of needMap[id] || []) visit(n, [...path, id]);
    mark[id] = 'done';
  };
  ids.forEach((id) => visit(id, []));
  ok(cycle === null, 'capability needs graph is acyclic', cycle);

  // every declared root node is swept by BOTH closures, and owned once
  const sweepBlock = extractFunctionBody(BOOT_SRC, 'zpSweepStale');
  const sweepIds = extractCleanedIds(sweepBlock ? sweepBlock.body : '');
  const umIds = extractCleanedIds(unmountSnippetStr);
  const rootOwner = {};
  const unowned = [];
  const doubleOwned = [];
  for (const c of caps) {
    for (const r of c.roots || []) {
      if (!sweepIds.has(r) || !umIds.has(r)) unowned.push(`${c.id}:${r}`);
      if (rootOwner[r]) doubleOwned.push(`${r} (${rootOwner[r]} & ${c.id})`);
      rootOwner[r] = c.id;
    }
  }
  ok(unowned.length === 0, `every capability roots[] node is removed by zpSweepStale + UNMOUNT_SNIPPET (${Object.keys(rootOwner).length} nodes)`, unowned);
  ok(doubleOwned.length === 0, 'no DOM node is claimed by two capabilities', doubleOwned);

  // boot seams: booted ids are declared, declared ids are booted or runtime consumers
  const zpStartBlock = extractFunctionBody(BOOT_SRC, 'zpStart');
  ok(Boolean(zpStartBlock), 'boot.js defines zpStart()');
  const startBody = zpStartBlock ? zpStartBlock.body : '';
  const bootOrder = [...startBody.matchAll(/zpBootModule\(\s*'([a-z-]+)'/g)].map((m) => m[1]);
  ok(bootOrder.length >= 18, `zpStart() mounts ${bootOrder.length} seams through zpBootModule()`, bootOrder.length);
  ok(bootOrder.every((id) => ids.includes(id)), 'every mounted seam is declared in ZP_CAPS', bootOrder.filter((id) => !ids.includes(id)));
  const stepIds = [...BOOT_SRC.matchAll(/zpStep\(\s*'([a-z-]+)'/g)].map((m) => m[1]);
  ok(stepIds.every((id) => ids.includes(id)), 'every runtime zpStep() module is declared in ZP_CAPS', stepIds.filter((id) => !ids.includes(id)));
  // runtime has no builder: zpStart() settles it with zpCapSet() straight after the
  // generation seam, which is the same "declared ⇒ accounted" contract
  const directIds = [...startBody.matchAll(/zpCapSet\(\s*'([a-z-]+)'/g)].map((m) => m[1]);
  const unaccounted = ids.filter((id) => !bootOrder.includes(id) && !stepIds.includes(id) && !directIds.includes(id));
  ok(unaccounted.length === 0, 'every declared capability has a mount seam or a runtime step', unaccounted);

  // a prerequisite must be mounted before the seam that declares it needs it:
  // zpBootModule() reads the dependency status to decide whether to build, so a
  // later prerequisite lets the dependent mount and then report it failed — a
  // table that contradicts the DOM is worse than no table.
  const orderBreaks = [];
  bootOrder.forEach((id, i) => {
    for (const n of needMap[id] || []) {
      const j = bootOrder.indexOf(n);
      if (j >= i) orderBreaks.push(`${id}@${i} needs ${n}@${j}`);
    }
  });
  ok(orderBreaks.length === 0, 'zpStart() mount order follows the declared needs graph', orderBreaks);

  // no builder may be called bare inside zpStart(): an unguarded throw aborts the
  // whole boot and leaves the modules after it unmounted (the C1 bug class)
  const bare = [...startBody.matchAll(/^\s*((?:\w+Build|buildHud|apply\w+|startThemeObserver|omniBuild|thoughtBuild))\(\);\s*$/gm)].map((m) => m[1]);
  ok(bare.length === 0, 'no bare builder call survives inside zpStart()', bare);

  // daemon <-> page wiring: the probe must call a surface the payload actually
  // exports (a silently undefined digest means the whole C1 signal is dead)
  ok(
    /modules:\s*function \(\) \{ return zpCapReport\(\); \}/.test(BOOT_SRC) &&
      /modulesDigest:\s*function \(\) \{ return zpCapDigest\(\); \}/.test(BOOT_SRC),
    'page exposes modules() and modulesDigest() on __zprism',
  );
  ok(
    DAEMON_SRC.includes('w.modulesDigest') && /noteModuleStates\(/.test(DAEMON_SRC),
    'daemon probe reads modulesDigest() and dedupes the blocked-module notice',
  );
  ok(
    /const moduleNotices = new Map\(\);/.test(DAEMON_SRC) && DAEMON_SRC.includes('moduleNotices.delete(') && DAEMON_SRC.includes('moduleNotices.clear()'),
    'moduleNotice state is per-target and released with the attach state it mirrors',
  );
}

/* ==== 9. capability check sub-card (C2) =================================== */
console.log('9. capability check sub-card (19g): no self-owned work, honest evidence, doc drift:');
{
  const MD_FULL = readFileSync(join(APP_DIR, 'payload', 'src', '19g-module-diag.js'), 'utf8');
  const SP = readFileSync(join(APP_DIR, 'payload', 'src', '19b-settings-page.js'), 'utf8');
  const TH = readFileSync(join(APP_DIR, 'payload', 'src', '12-thought.js'), 'utf8');
  const AP = readFileSync(join(APP_DIR, 'payload', 'src', '19-api.js'), 'utf8');
  const OMNI = readFileSync(join(APP_DIR, 'omni.mjs'), 'utf8');
  const BUILD = readFileSync(join(APP_DIR, 'payload', 'build.mjs'), 'utf8');
  // comments describe what the module must never do; the guard reads the code
  const MD = MD_FULL.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  ok(BUILD.includes("'19g-module-diag.js'") && BOOT_SRC.includes('module capability diagnostics sub-card'),
    '19g is registered in build.mjs MODULES and shipped inside boot.js');

  // A diagnostic surface that inspects on a schedule becomes the load it reports
  // (plan C2 完成门), so the sub-card may own no timer, listener, observer,
  // storage or request of its own — it paints on ticks the host page already has.
  const SELF_WORK = ['setInterval(', 'setTimeout(', 'requestAnimationFrame(', 'new MutationObserver',
    'new ResizeObserver', 'new PerformanceObserver', 'addEventListener(', '.observe(', 'fetch(',
    'localStorage', 'sessionStorage', 'XMLHttpRequest', 'WebSocket'];
  const owned = SELF_WORK.filter((pat) => MD.includes(pat));
  ok(owned.length === 0, '19g owns no timer, listener, observer, storage or request', owned);
  ok(!/\bid\s*=(?!=)/.test(MD) && !/id=['"]/.test(MD) && !/setAttribute\(\s*['"]id['"]/.test(MD),
    '19g creates no element id (so no zpSweepStale / UNMOUNT_SNIPPET mirroring is owed)');
  ok(!MD.includes('data-zp-') && !MD.includes('--zprism-sync') && !MD.includes('data-zprism-owned'),
    '19g adds no host-visible attribute or sync token');
  const colors = MD.match(COLOR_LITERAL_RE) || [];
  ok(colors.length === 0, '19g ships no new colour literal (reuses .zp-sc-diag* only)', colors);

  // wiring: the settings page drives it through the same four seams 19f uses, the
  // probe callback repaints it, and the debug API can assert against it
  ok(['mdHtml()', 'mdSync(card)', 'mdOnClick(', 'mdReset()'].every((h) => SP.includes(h)),
    '19b wires mdHtml / mdSync / mdOnClick / mdReset',
    ['mdHtml()', 'mdSync(card)', 'mdOnClick(', 'mdReset()'].filter((h) => !SP.includes(h)));
  ok(TH.includes('mdSyncDom()'),
    'the existing /health callback also repaints the capability fold (no second poll path)');
  ok(AP.includes('modDiag:'), '__zprism.settings.modDiag is exposed for offline + live assertion');

  // honesty: unknown stays unknown. No browser string, no on-disk constant and no
  // filesystem path may stand in for a running version, and every token that can
  // reach the DOM goes through the bounded sanitizer charset.
  ok(!/userAgent|appVersion|navigator\.platform/.test(MD),
    '19g never substitutes a browser/UA string for a version');
  const sanitizer = /function mdSafeReason\(r\)\s*\{[\s\S]*?\n {2}\}/.exec(MD);
  ok(Boolean(sanitizer) && sanitizer[0].includes('/^[A-Za-z0-9:_+.-]{1,40}$/'),
    'mdSafeReason whitelists a bounded token charset (no "/" or "\\" → no path can render)',
    sanitizer ? sanitizer[0].trim() : 'missing');
  const safeReads = (MD.match(/mdSafeReason\(/g) || []).length;
  ok(safeReads >= 15, `version/reason tokens are read through the sanitizer (${safeReads} call sites)`, safeReads);
  ok(!/\/Users\/|\/home\/|process\.env|__dirname/.test(MD), '19g never touches a host path constant');

  // evidence chain: daemon → gateway /health body → page, all on requests that already exist
  ok(/build: \{[^}]*prism: BOOT_VERSION/.test(DAEMON_SRC) && DAEMON_SRC.includes('sandboxBoot: SANDBOX_HASH'),
    'daemon hands its next-to-inject build (boot + sandbox hashes) to the gateway');
  ok(/route === '\/health'[\s\S]{0,400}build: this\.build/.test(OMNI) && /this\.build = /.test(OMNI),
    'gateway /health serializes the daemon claim and defaults to null when standalone');
  ok(TH.includes('j.build') && /build: b \?/.test(TH),
    'the page reads the build off the same /health round instead of opening a new route');

  // the module owns its copy and merges it into UI_I18N at bundle eval: en/zh key
  // sets must be identical, or a language silently falls back to the raw key
  const langs = [...MD_FULL.matchAll(/^ {4}(en|zh): \{([\s\S]*?)^ {4}\},?$/gm)];
  const keySets = langs.map((m) => (m[2].match(/^ {6}(\w+):/gm) || []).map((k) => k.trim().replace(':', '')).sort());
  ok(langs.length === 2 && keySets[0].length > 25 && JSON.stringify(keySets[0]) === JSON.stringify(keySets[1]),
    `MD_I18N keeps en/zh key sets identical (${keySets[0] ? keySets[0].length : 0} keys each)`,
    keySets.length === 2 ? keySets[0].filter((k) => !keySets[1].includes(k)).concat(keySets[1].filter((k) => !keySets[0].includes(k))) : langs.length);
  ok(/function mdMergeI18n\(\)|mdMergeI18n\(\);/.test(MD_FULL),
    'MD_I18N is merged into the shared UI_I18N table (no second dictionary)');

  // public docs repeat the module count, so keep them from drifting away from
  // the bundle. AGENTS.md deliberately does not restate it: build.mjs is the
  // truth and agent text stops at what automation cannot derive.
  const nMods = (BUILD.match(/^\s{2}'[\w.-]+\.js',/gm) || []).length;
  ok(nMods >= 45, `build.mjs declares ${nMods} ordered payload modules`, nMods);
  for (const [name, re] of [['README.md', /# (\d+) 个有序模块/], ['README.en.md', /# (\d+) ordered modules/]]) {
    const txt = readFileSync(join(REPO_ROOT, name), 'utf8');
    const m = re.exec(txt);
    ok(m && Number(m[1]) === nMods, `${name} module count (${m ? m[1] : 'missing'}) matches build.mjs (${nMods})`);
  }
}

/* ==== 10. disclosure / localStorage key ratchet (L3 from LESSONS #20) ===== */
console.log('10. localStorage key disclosure ratchet (payload <-> SECURITY.md & READMEs):');
{
  function extractPayloadLocalStorageKeys(src) {
    const clean = stripBlockComments(src).split('\n').map(stripLineComments).join('\n');
    const varValues = new Map();
    for (const m of clean.matchAll(/\b(?:var|let|const)\s+([A-Za-z0-9_$]+)\s*=\s*['"]([^'"]+)['"]/g)) {
      varValues.set(m[1], m[2]);
    }
    const keys = new Set();
    // 1. Direct or identifier-backed localStorage.{get,set,remove}Item calls
    for (const m of clean.matchAll(/localStorage\.(?:getItem|setItem|removeItem)\(\s*([^,)]+)/g)) {
      const arg = m[1].trim();
      const lit = arg.match(/^['"]([^'"]+)['"]$/);
      if (lit) {
        keys.add(lit[1]);
        continue;
      }
      for (const id of arg.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\b/g)) {
        if (varValues.has(id[1])) keys.add(varValues.get(id[1]));
      }
    }
    // 2. Any __zprism-* key literal declared/referenced in code (catches unused/indirect keys too)
    for (const m of clean.matchAll(/['"](__zprism-[a-z0-9-]+)['"]/g)) {
      keys.add(m[1]);
    }
    return keys;
  }

  // 10a. Self-test extractor catches new direct literal, indirect var, and __zprism-* key while ignoring comments
  const synPayload = [
    '// __zprism-comment-only',
    '/* localStorage.setItem("comment-only", "1") */',
    'var LS_A = "__zprism-alpha";',
    'var INDIRECT = "plain-ls-ident";',
    'localStorage.getItem(INDIRECT);',
    'localStorage.setItem("direct-literal-key", "1");',
    'if (k && k.indexOf("__zprism-omni-open:") === 0) {}',
  ].join('\n');
  const synKeys = extractPayloadLocalStorageKeys(synPayload);
  ok(
    synKeys.has('__zprism-alpha') &&
      synKeys.has('plain-ls-ident') &&
      synKeys.has('direct-literal-key') &&
      !synKeys.has('__zprism-comment-only') &&
      !synKeys.has('comment-only') &&
      !synKeys.has('__zprism-omni-open:'),
    'localStorage key extractor catches literal, indirect-var, and __zprism-* keys while ignoring comments',
    [...synKeys],
  );

  const DISCLOSED_CONTENT_OR_TOKEN_KEYS = [
    '__zprism-pending-drafts',
    '__zprism-thought-cache',
    '__zprism-omni-meta',
    '__zprism-start-plan', // account figures (Start Plan balance reading), not content — kept here so the docs never drop it
  ];
  const REVIEWED_IPC_KEYS = [
    '__zprism-cfg-outbox',
    '__zprism-cfg-ack',
    '__zprism-omni-open',
  ];
  const REVIEWED_PREF_KEYS = [
    '__zprism-ambient',
    '__zprism-aura',
    '__zprism-beam',
    '__zprism-font-body',
    '__zprism-font-code',
    '__zprism-hud-gone',
    '__zprism-hud-hidden',
    '__zprism-hud-pos',
    '__zprism-lang',
    '__zprism-layer',
    '__zprism-motion',
    '__zprism-omni-linktarget',
    '__zprism-omni-panel',
    '__zprism-quota-mode',
    '__zprism-rim',
    '__zprism-settings-open',
    '__zprism-settings-tab',
    '__zprism-theme',
    '__zprism-theme-scopes',
    '__zprism-thought-engine',
    '__zprism-thought-mode',
    '__zprism-thought-trigger',
    '__zprism-vial-mode',
    '__zprism-wb-foldmemo',
    '__zprism-wb-foldmin',
    'zprism.cmpWarn.v1',
  ];

  const foundKeys = extractPayloadLocalStorageKeys(`${BOOT_SRC}\n${SANDBOX_SRC}`);
  const expectedKeys = new Set([
    ...DISCLOSED_CONTENT_OR_TOKEN_KEYS,
    ...REVIEWED_IPC_KEYS,
    ...REVIEWED_PREF_KEYS,
  ]);
  const undisclosed = [...foundKeys].filter((k) => !expectedKeys.has(k)).sort();
  const stale = [...expectedKeys].filter((k) => !foundKeys.has(k)).sort();
  ok(
    undisclosed.length === 0 && stale.length === 0,
    `all ${foundKeys.size} payload localStorage keys match disclosed + reviewed IPC/pref allowlists`,
    { undisclosed, stale },
  );

  for (const docName of ['SECURITY.md', 'README.md', 'README.en.md']) {
    const docTxt = readFileSync(join(REPO_ROOT, docName), 'utf8');
    const missingDisclosed = DISCLOSED_CONTENT_OR_TOKEN_KEYS.filter((k) => !docTxt.includes(k));
    ok(
      missingDisclosed.length === 0,
      `${docName} explicitly discloses all ${DISCLOSED_CONTENT_OR_TOKEN_KEYS.length} content/token localStorage keys`,
      missingDisclosed,
    );
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
