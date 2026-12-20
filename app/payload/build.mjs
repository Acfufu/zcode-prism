#!/usr/bin/env node
// build.mjs — assemble payload/boot.js from src/ modules.
//
// boot.js crossed the 6,000-line modularization threshold locked by Q6
// (docs/absorption-plan-agy-powertools.md). The payload stays a single-file
// CDP injection unit at runtime — daemon.mjs reads one file, hashes it
// (BOOT_HASH), and addScriptOnNewDocument()s one string — so src/ modules are
// plain text fragments of the ONE enclosing IIFE, assembled here by ordered
// concatenation. Zero deps, zero transform, zero eval: the bundle is exactly
// `cat src/00…src/20`, byte-identical to a hand-edited boot.js of old.
//
// Rules of the road:
//   • Edit src/*.js, never boot.js directly (the test suite fails on drift).
//   • Modules share one function scope: declare-order across seams matters
//     for `var` initialization — keep the manifest order stable.
//   • The `var PRISM_HASH = '';` placeholder must stay unique (daemon string-
//     replaces it with the content hash); `var PRISM_VERSION` must appear
//     before the first `if (window.__zprism)` (static-ratchet ordering guard).
//   • A module is at most 1200 lines (payload-build-test ratchet) — if one
//     grows past that, split it at the next section banner.
//
// Usage:
//   node app/payload/build.mjs            # rebuild boot.js if stale (atomic write)
//   node app/payload/build.mjs --check    # verify boot.js is fresh; exit 1 on drift
import { readFileSync, readdirSync, openSync, writeSync, closeSync, renameSync, unlinkSync, fchmodSync, statSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(APP_DIR, 'src');
const OUT_FILE = join(APP_DIR, 'boot.js');

/** Ordered module manifest — the single source of truth for assembly.
 * Names are zero-padded so `ls` shows assembly order. */
export const MODULES = [
  '00-header.js', // file header + deferred-boot wrapper + version/hash/gen
  '01-core-runtime.js', // zpStale, generation disposers, zpAdd* helpers, zpSweepStale
  '02-state.js', // localStorage keys, doc boot id, z-index tiers, usage console URL
  '03-themes.js', // THEMES palettes, per-scope theme engine, sandbox snapshot
  '04-i18n-format.js', // UI_I18N strings, formatters, reset pill html
  '04b-quota-cred.js', // expiry/reset formatters + quota credibility marks (1200-line ratchet split)
  '04c-recovery-i18n.js', // subtitle recovery wording merged into UI_I18N (1200-line ratchet split)
  '05-reset-tip.js', // reset-card hover popover (expiry + live countdown)
  '06-hud.js', // HUD chrome, buildHud, renderBody (float settings panel retired)
  '07-effort.js', // effort row bridging the host thought-slider
  '08-vial.js', // context vial: WebGL2 optical stage + physics
  '08b-vial-pop.js', // tier-C two-column vial popover + big optical stage
  '08b2-vial-spark.js', // vial-pop sparkline helpers (1200-line ratchet split)
  '08c-vial-dock.js', // composer toolbar telemetry dock (in-bar pill + meta)
  '08d-subagent-card.js', // subagent floating detail card (Option C) & trend summary
  '08e-ctx-break.js', // cbar hover telemetry line + transcript composition card
  '08f-vial-refresh.js', // popover quota refresh: manual ↻ + open-time access pull
  '08g-bgquota-card.js', // third-party provider adaptation & floating background quota card
  '08h-cache-tab.js', // vial-pop cache tab: event cards + fixed-axis hit sparkline
  '08i-compact.js', // compaction badge (4-state) + panel popover + warn-line mark
  '08j-compact-submit.js', // C-case submit: confirm card + panel CTA + fiber onSendCompressionCommand channel
  '08k-ctx-audit-card.js', // P1 stacked context audit card: unused tool schemas + synthetic injections
  '08l-hud-lanes.js', // HUD session swimlanes + swarm pill/drawer (3/5 semantics)
  '08m-tps-dash.js', // TPS dashboard overlay: chips + lane pool + big tps + curve + swarm card
  '08n-start-plan.js', // start-plan balance surface: HUD summary row (C) + vial per-bucket groups (B)
  '09-session.js', // session following (data-session-id read + gateway pull)
  '10-workbench.js', // turn registry, code fold, outline, jumps
  '10a-outline-tx.js', // outline transcript layer: DB headings, folds, precise jump
  '11-omni.js', // omni activation layer: highlights, panel, context menu
  '12-thought.js', // thought subtitles (live translated captions)
  '12a-thought-expand.js', // expand-mode drain/adopt/full-text renderer (1200-line ratchet split)
  '12b-thought-retry.js', // one shared manual recovery action for both entries (1200-line ratchet split)
  '13-peak.js', // peak/off-peak multiplier badges
  '14-custom-css.js', // user custom.css bridge (daemon-pushed revisions)
  '15-drafts.js', // composer draft guard across gentle restarts
  '16-unread.js', // unread (N) title badge
  '17-beam.js', // ComposerWorkingBeam (WebGL2 SDF + SVG fallback)
  '17b-rim.js', // ComposerPrismRim (cursor-following prismatic border spotlight)
  '17c-aura.js', // ComposerAura (persistent static under-glow, C-case alpha budget)
  '18-work-sync.js', // working-state sync wiring
  '19-api.js', // window.__zprism control API
  '19b-settings-page.js', // native settings page PRISM card + gear jump flow
  '19c-settings-schema.js', // settings center schema: tabs/rows/presets/export-import whitelist
  '19d-view-gate.js', // host view gate: hide overlays on full-page settings/automations routes
  '19e-fonts.js', // font override axes (--font-sans/--font-mono, sanitize + #zprism-font-style)
  '19f-perf-diag.js', // on-demand render-perf checkup sub-card (arm → cover→chat 10s burst → self-park)
  '19g-module-diag.js', // module capability check sub-card: live C1 table + version evidence, folded = nothing
  '20-boot.js', // zpStart mount + DOMContentLoaded deferral epilogue
];

export function readModules() {
  const present = readdirSync(SRC_DIR).filter((f) => f.endsWith('.js')).sort();
  const orphan = present.filter((f) => !MODULES.includes(f));
  const missing = MODULES.filter((f) => !present.includes(f));
  if (orphan.length || missing.length) {
    throw new Error(`src/ manifest mismatch — missing: [${missing}] orphaned: [${orphan}]`);
  }
  return MODULES.map((name) => {
    const text = readFileSync(join(SRC_DIR, name), 'utf8');
    return { name, text, lines: text.split('\n').length - 1 };
  });
}

export function buildBundle() {
  const mods = readModules();
  return { bundle: mods.map((m) => m.text).join(''), mods };
}

/** Atomic write mirroring daemon.mjs atomicWriteFile (tmp + fsync + rename). */
function atomicWriteFile(path, text) {
  const tmp = `${path}.${process.pid}.tmp`;
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, text, 'utf8');
    if (fchmodSync) { try { fchmodSync(fd, 0o644); } catch {} }
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

function fingerprint(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
}

function main() {
  const check = process.argv.includes('--check');
  const { bundle, mods } = buildBundle();

  if (check) {
    let onDisk = null;
    try { onDisk = readFileSync(OUT_FILE, 'utf8'); } catch {}
    if (onDisk === bundle) {
      console.log(`payload fresh: boot.js == concat(${mods.length} modules) [${bundle.split('\n').length - 1} lines, #${fingerprint(bundle)}]`);
      return;
    }
    console.error('payload STALE: boot.js differs from concat(src/) — run `node app/payload/build.mjs`');
    process.exit(1);
  }

  let onDisk = null;
  try { onDisk = readFileSync(OUT_FILE, 'utf8'); } catch {}
  const width = Math.max(...mods.map((m) => m.name.length));
  for (const m of mods) console.log(`  ${m.name.padEnd(width)}  ${String(m.lines).padStart(5)} lines`);
  if (onDisk === bundle) {
    console.log(`\nboot.js already fresh (${bundle.split('\n').length - 1} lines, #${fingerprint(bundle)}) — nothing to write`);
    return;
  }
  const before = onDisk === null ? '(absent)' : `${onDisk.split('\n').length - 1} lines #${fingerprint(onDisk)}`;
  atomicWriteFile(OUT_FILE, bundle);
  const st = statSync(OUT_FILE);
  console.log(`\nwrote boot.js: ${before} → ${st.size} bytes #${fingerprint(bundle)} (atomic)`);
}

// CLI entry guard: payload-build-test.mjs imports buildBundle()/readModules()
// and must NOT trigger a rebuild as an import side effect — otherwise a stale
// boot.js would be silently refreshed before the suite's freshness assertion
// runs, vacating it (and dirtying the real tree during tests). Both sides are
// realpathed so symlinked invocation paths (e.g. macOS tmpdir /var/… →
// /private/var/…) still match the ESM loader's realpathed import.meta.url.
function isCliEntry() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
if (isCliEntry()) main();
