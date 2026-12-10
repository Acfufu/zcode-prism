#!/usr/bin/env node
// daemon.mjs — ZCode Prism daemon.
// Watches for the ZCode desktop app; when it runs without a debugging port,
// (after one explicit opt-in) quits it gently, relaunches with
// --remote-debugging-port=0 (loopback, random port), discovers the port via
// the DevToolsActivePort file, and injects the prism payload into renderer
// pages. Pushes quota/usage data to the mounted HUD.
//
// Env overrides for testing (production defaults touch the real app):
//   ZPRISM_APP_PATH     default /Applications/ZCode.app (macOS) | /opt/ZCode/zcode (Linux)
//   ZPRISM_SESSION_DIR  default ~/Library/Application Support/ZCode/session (macOS)
//                       | ${XDG_CONFIG_HOME:-~/.config}/ZCode/session (Linux)
//   ZPRISM_STATE_DIR    default ~/Library/Application Support/zcode-prism (macOS)
//                       | ${XDG_STATE_HOME:-~/.local/state}/zcode-prism (Linux)
//   ZPRISM_NO_RELAUNCH  =1 → never quit/relaunch, only attach to live CDP
//   ZPRISM_AUTO_APPROVE =1 → skip confirm dialog (tests only)
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { readFileSync, writeFileSync, openSync, writeSync, closeSync, renameSync, unlinkSync, fchmodSync, mkdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
const pexec = promisify(execFile);
import { CdpClient, listTargets, isCdpAlive, getBrowserWsUrl, mainRendererPages, auxiliaryRendererPages, sandboxIframeTargets } from './cdp.mjs';
import { defaultAppPath, defaultSessionDir, defaultStateDir, pathWithinDirLoose, isMainAppProcess, procFdHoldsDir, linuxLaunchSpec, windowsLaunchSpec, windowsTaskkillSpec, windowsQuitScript, parseWindowsQuitResult, windowsProcessListCommand, parseWindowsProcessList, windowsProcessIsMain, parseUserDataDir, notificationCommand, readProcEnv, withSessionEnv, hasGraphicalSession, parseEnvText } from './platform.mjs';
import { fetchQuota, fetchResetStatus, fetchUsage, fetchContext, fetchContextBreakdown, fetchContextLedgerSummary, fetchContextLedgerStep, fetchContextLedgerItem, fetchContextEvents, fetchSpeed, fetchCompactions, fetchWorkspaceRoot, fetchSessionCatalog, getLastDbError, dbStamp, rolloutStamp, readUsageWatermark, closeUsageDb, setCapacityOverride, setCatalogGenFreshMs, normalizePeakRules, credentials, usageConsoleUrl, withQuotaForecast, foldQuotaRound, classifyQuotaRound, providerCatalogSnapshot, quotaRoundKeepsResetCard, fetchTranscript } from './data.mjs';
import { CustomCssWatcher } from './custom-css.mjs';
import { OmniGateway } from './omni.mjs';
import { CFG_OUTBOX_KEY, CFG_ACK_KEY, pickBridgeSnapshot, parseOutboxBatch, normalizeBridgePatch } from './config-bridge.mjs';

const APP_DIR = dirname(fileURLToPath(import.meta.url));
const CFG = {
  // platform.mjs owns the defaults: macOS .app/Library paths, Linux
  // /opt/ZCode/zcode + XDG paths (both honor the ZPRISM_* overrides above).
  appPath: defaultAppPath(),
  sessionDir: defaultSessionDir(),
  stateDir: defaultStateDir(),
  noRelaunch: process.env.ZPRISM_NO_RELAUNCH === '1',
  autoApprove: process.env.ZPRISM_AUTO_APPROVE === '1',
  pollMs: 3_000,
  dataPushMs: 60_000,
  localPushMinMs: 2_500,
  quotaMs: 5 * 60_000,
  relaunchTimeoutMs: 25_000,
  declineCooldownMs: 30 * 60_000,
  // graceful degradation: after a relaunch, allow this long for a live CDP
  // port to show up before counting the attempt as failed.
  relaunchWatchMs: 100_000,
  maxRelaunchFails: 3,
  // backoff before retrying relaunch after fail #1 and #2; after #3 → suspend
  failBackoffMs: [2 * 60_000, 5 * 60_000],
  // CDP probe patience: a busy app can stall its DevTools endpoint for
  // seconds; a slow (or single missed) answer must never read as "unflagged" —
  // that misjudgment TERMed live, task-running instances on 11-29/12-01.
  probeFastMs: 3_000,
  probeSlowMs: 6_000,
  // consecutive missed probes before an UNCONFIRMED app may be condemned
  cdpMissThreshold: 3,
  // fallback TTL for full ps+lsof scan when not healthily attached to live CDP;
  // in steady state (pid alive + active attached port + zero misses), signal-0
  // keeps the cached pid warm without spawning lsof (~1.2s CPU/run on macOS).
  appCacheMs: 10 * 60_000,
  maxConfirmedPids: 64,
};

// paused defaults to true (fail-safe, mirrors config.default.json): a missing
// or corrupt config.json must not bring the daemon up live touching the app;
// normal installs seed config.json and resume via prismctl
const CONFIG_FILE = process.env.ZPRISM_CONFIG || join(APP_DIR, 'config.json');
const CONFIG_DEFAULTS = { paused: true, theme: null, omniModule: 'on', mcpIframe: 'on', linkTarget: 'panel', peakBadge: 'on', customCss: 'off', unreadBadge: 'on', quotaRefresh: 'on', genFreshSeconds: 90, hudWidth: 280, draftCapacity: 'on' };
function loadConfigFile() {
  try {
    return { ...CONFIG_DEFAULTS, ...JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) };
  } catch {
    return { ...CONFIG_DEFAULTS };
  }
}
let config = loadConfigFile();

const BOOT_RAW = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
// versioned + content-hashed injection: re-inject (after unmounting) when the
// live payload is missing, an older version, OR a different content hash
// (same-version hot edits land cleanly without an app restart).
const BOOT_HASH = createHash('sha256').update(BOOT_RAW, 'utf8').digest('hex').slice(0, 16);
const BOOT_SOURCE = `${BOOT_RAW.replace("var PRISM_HASH = '';", `var PRISM_HASH = '${BOOT_HASH}';`)}\n//# sourceURL=zcode-prism-boot.js\n`;
const BOOT_VERSION = (BOOT_SOURCE.match(/PRISM_VERSION = '([^']+)'/) || [])[1] || null;
const SANDBOX_RAW = readFileSync(join(APP_DIR, 'payload', 'sandbox.js'), 'utf8');
const SANDBOX_HASH = createHash('sha256').update(SANDBOX_RAW, 'utf8').digest('hex').slice(0, 16);
const SANDBOX_SOURCE = `${SANDBOX_RAW.replace("var SANDBOX_HASH = '';", `var SANDBOX_HASH = '${SANDBOX_HASH}';`)}\n//# sourceURL=zcode-prism-sandbox.js\n`;
const SANDBOX_VERSION = (SANDBOX_SOURCE.match(/SANDBOX_VERSION = '([^']+)'/) || [])[1] || null;
const UNMOUNT_SNIPPET =
  '(function(){ try { if (typeof window.__zpCleanup === "function") window.__zpCleanup(); } catch (e) {}' +
  'try { delete window.__zpCleanup; } catch (e) { window.__zpCleanup = undefined; }' +
  'try { delete window.__zprism; } catch (e) { window.__zprism = undefined; }' +
  "['zprism-theme-style','zprism-hud-style','zprism-hud','zp-panel','zprism-vial-style','zprism-vial','zprism-vial-pop','zprism-vial-dock','zprism-subagent-style','zprism-subagent-card','zprism-bgquota-style','zprism-bgquota-card','zprism-compact-style','zprism-compact-card','zprism-compact-submit-style','zprism-compact-submit','zprism-ctx-audit-style','zprism-ctx-audit-card','zprism-tpd-style','zprism-tps-dash','zprism-wb-style','zprism-wb-trigger','zprism-wb-outline','zprism-peak-style','zprism-custom-css','zprism-beam-style','zprism-beam','zprism-rim-style','zprism-rim','zprism-aura-style','zprism-aura','zprism-settings-style','zprism-settings-card','zprism-motion-style','zprism-view-style','zprism-font-style'].forEach(function(id){var el=document.getElementById(id);if(el)el.remove();});" +
  "document.querySelectorAll('#zprism-omni-style,#zprism-thought-style').forEach(function(el){el.remove();});" +
  'try{if(window.CSS&&CSS.highlights){CSS.highlights.delete("zp-omni-url");CSS.highlights.delete("zp-omni-path");}}catch(e){}' +
  'document.querySelectorAll("[data-zprism-owned],[data-zprism-peak]").forEach(function(el){el.remove();});' +
  'document.querySelectorAll("diffs-container").forEach(function(h){var sr=h.shadowRoot;if(!sr)return;' +
  'sr.querySelectorAll("[data-zprism-owned]").forEach(function(el){el.remove();});' +
  'sr.querySelectorAll("pre.zp-wfold").forEach(function(p){p.classList.remove("zp-wfold");});' +
  'try{sr.adoptedStyleSheets=sr.adoptedStyleSheets.filter(function(s){return !s.__zprism;});}catch(e){}});' +
  '["data-zprism-folded","data-zprism-sticky","data-zprism-pulse","data-zp-omni-hover","data-zp-vial-mode","data-zp-motion","data-zp-ambient","data-zp-aura","data-zp-cmp-badge","data-zp-cmp-submit"].forEach(function(a){document.querySelectorAll("["+a+"]").forEach(function(el){el.removeAttribute(a);});});' +
  'try{if(/^\\(\\d+\\)\\s+/.test(document.title))document.title=document.title.replace(/^\\(\\d+\\)\\s+/,"");}catch(e){}' +
  'document.documentElement.style.removeProperty("--zprism-sync");' +
  'document.documentElement.style.removeProperty("--zp-ambient");' +
  'document.documentElement.removeAttribute("data-zprism-theme");' +
  'document.documentElement.removeAttribute("data-zp-layer");' +
  'document.documentElement.removeAttribute("data-zp-view");' +
  'document.documentElement.removeAttribute("data-zprism"); })()';
const PORT_FILE = join(CFG.sessionDir, 'DevToolsActivePort');
const STATE_FILE = join(CFG.stateDir, 'state.json');
const COOLDOWN_FILE = join(CFG.stateDir, 'cooldown');
// Linux control scripts (prismctl-linux) read this; harmless on macOS.
const DAEMON_PID_FILE = join(CFG.stateDir, 'daemon.pid');
// Windows watchdog stop token (run-daemon-watchdog.ps1): an existing,
// fresh-at-boot token means "a supervisor deliberately stopped us" — a second
// daemon must not resurrect over it. Written by uninstall/prismctl before
// stopping the daemon; cleared on every watchdog-mediated start.
const DAEMON_STOP_FILE = join(CFG.stateDir, 'daemon.stop');
const CUSTOM_CSS_FILE = join(CFG.stateDir, 'custom.css');
const SANDBOX_UNMOUNT_SNIPPET =
  '(function(){ try { if (window.__zprismSandbox && window.__zprismSandbox.unmount) window.__zprismSandbox.unmount(); } catch (e) {}' +
  "document.querySelectorAll('#zprism-sandbox-style,#zprism-custom-css').forEach(function(el){el.remove();});" +
  'document.documentElement.removeAttribute("data-zprism-theme");' +
  'try { delete window.__zprismSandbox; } catch (e) { window.__zprismSandbox = undefined; } })()';
// Short-lived in-memory lease set by live CDP test suites (e.g. uitest-v06) so
// they can point the page at an in-test stub gateway without racing the active
// daemon's 3s attach / 60s pushData ticks or having to kickstart/pause it.
// Auto-expires via `until` even if the test runner is SIGKILL'd.
const TEST_LEASE_EXPR = '(window.__zprismTestLease&&Number(window.__zprismTestLease.until)>Date.now())';

/* ---- settings ↔ config.json bridge (P1) --------------------------------- */
/* The settings card enqueues { id, patch } entries into localStorage
 * `__zprism-cfg-outbox`; each tick with a live outbox we swap it out
 * atomically page-side (single-threaded JS makes read+clear one atomic
 * step), validate via config-bridge.mjs, merge-write config.json (never a
 * whole overwrite: unknown keys, `_comment` and hand edits survive; 0600),
 * apply the change in place, then acknowledge via `__zprism-cfg-ack`. Not
 * consumed while paused/suspended (tick gate) or under a test lease. */
const CFG_OUTBOX_CONSUME_EXPR =
  `(!(${TEST_LEASE_EXPR}) ? (function(){
    var raw = null;
    try { raw = localStorage.getItem('${CFG_OUTBOX_KEY}'); } catch (e) {}
    var batch = [];
    if (raw) { try { var a = JSON.parse(raw); if (Array.isArray(a)) batch = a; } catch (e) {} }
    if (batch.length) { try { localStorage.setItem('${CFG_OUTBOX_KEY}', '[]'); } catch (e) {} }
    return batch;
  })() : null)`;

function configBridgeAckExpr(ack) {
  return `(function(){ try { localStorage.setItem('${CFG_ACK_KEY}', ${JSON.stringify(JSON.stringify(ack))}); } catch (e) {} return 'acked'; })()`;
}

/* in-place effects after a merged config write; every gate below reads the
 * refreshed `config` so the switch lands without a daemon restart */
async function applyConfigEffects() {
  await syncOmniModule();
  customCssWatcher.setEnabled(config.customCss === 'on');
  syncSandboxThemeTimer(); // mcpIframe gate is re-read inside
  applyGenFresh();
}

/* lane/dashboard "generating" freshness window (settings bridge key
 * genFreshSeconds; data-plane clamps/validates) */
function applyGenFresh() {
  if (config.genFreshSeconds != null) setCatalogGenFreshMs(Number(config.genFreshSeconds) * 1000);
}

/* full bridge cycle: consume → validate → merge-write → apply → ack + push */
async function consumeConfigBridge(pages) {
  const page = pages.find((p) => injected.has(p.id)) || pages[0];
  if (!page || !page.webSocketDebuggerUrl) return;
  const res = await withPage(page.webSocketDebuggerUrl, (c) => c.evalJson(CFG_OUTBOX_CONSUME_EXPR));
  const batch = res?.value;
  if (!Array.isArray(batch) || !batch.length) return;
  const { entries } = parseOutboxBatch(JSON.stringify(batch));
  const results = [];
  const merged = {};
  for (const e of entries) {
    if (!e.patch) { results.push({ id: e.id, ok: false, error: 'shape' }); continue; }
    const norm = normalizeBridgePatch(e.patch);
    if (!norm.ok) { results.push({ id: e.id, ok: false, error: norm.reason || 'no-legal-key', dropped: norm.dropped }); continue; }
    Object.assign(merged, norm.values);
    results.push({ id: e.id, ok: true, values: norm.values, dropped: norm.dropped });
  }
  if (Object.keys(merged).length) {
    let fileCfg = {};
    try { fileCfg = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); } catch {}
    const next = { ...fileCfg, ...merged };
    atomicWriteFile(CONFIG_FILE, `${JSON.stringify(next, null, 2)}\n`);
    config = loadConfigFile(); // full re-sync: hand edits to other keys stay effective too
    log(`config bridge: applied ${Object.keys(merged).join(', ')}`);
  }
  await applyConfigEffects();
  await pushConfigEffects(pages, { at: Date.now(), results });
}

/* push snapshot + module state (and an optional bridge ack) to every
 * injected main page; called after consumption so card toggles land within
 * the same tick they were consumed */
async function pushConfigEffects(pages, ack = null) {
  for (const page of pages) {
    if (!injected.has(page.id) || !page.webSocketDebuggerUrl) continue;
    const rec = injected.get(page.id);
    const sid = rec?.sessionId || null;
    const parts = [
      configPushExpr(),
      `window.__zprism.omni&&(${omniPushExpr(sid, !(rec?.linkTargetSet))})`,
      `window.__zprism&&(${peakPushExpr()})`,
      `window.__zprism&&(${unreadPushExpr()})`,
      `window.__zprism&&(${customCssPushExpr()})`,
    ];
    if (ack) parts.push(configBridgeAckExpr(ack));
    const res = await withPage(page.webSocketDebuggerUrl, (c) =>
      c.evalJson(`!(${TEST_LEASE_EXPR})&&window.__zprism&&(${parts.join(',')})`),
    );
    if (res?.error) log(`config push ${page.id}:`, res.error);
  }
}

const log = (...a) => console.log(new Date().toISOString(), ...a);

/* ---- state ----------------------------------------------------------- */

const injected = new Map(); // targetId -> { attachedAt }
/* targetId -> { gen, keys:Set<module:status:reason> } — the payload keeps
 * reporting the same degraded list on every probe, so each (module, reason) is
 * logged once per generation instead of every 3 s (DECISIONS.md: 功能受阻轻提示
 * 一次). A module returning to ready is silent: that is the normal recovery and
 * the diagnostics surface reads the live list anyway. */
const moduleNotices = new Map();
const sandboxInjected = new Map(); // targetId -> { attachedAt, identifier, lastSig }
let attachedPort = null;
let lastMainPageWsUrl = null;
let lastThemeSnapshot = null;
let watcherClient = null;
let watcherPort = null;
let watcherConnecting = false;
let sandboxSyncTimer = null;
let sandboxSyncRunning = false;
let sandboxSyncPending = false;
let sandboxThemeTimer = null;
let sandboxThemeChecking = false;
let relaunching = false;
let graceUntil = 0;
// graceful degradation bookkeeping. `watchPortUntil` = deadline for the port
// to come alive after a relaunch attempt; crossing it with no port counts a
// failure. `suspended` hard-stops all app interaction until `prismctl resume`
// (which clears the flag in state.json and restarts the daemon).
let watchPortUntil = 0;
let suspended = loadState().suspended === true;
let lastQuota = null;
let lastQuotaFetchAt = 0;
let quotaFetching = false;
/* The one record every refresh path shares: which round is running, what it
 * actually acquired, and the id a manual click can be tied back to. Memory only
 * — a daemon restart starts from "unknown" again. */
let quotaRound = { refreshId: null, startedAt: 0, finishedAt: 0, disposition: 'idle', sources: null };
let quotaRoundPromise = null;
let quotaSeq = 0;
let lastQuotaCredSig = '';
let lastReset = null;
let lastUsage = null;
let lastDbStamp = 0;
let lastLocalPush = 0;
let lastLocalSig = '';
// relaunch guard bookkeeping (v0.9.1): a same-process CDP flag can only be set
// at spawn; once an instance proves flagged, probe misses must degrade to
// waiting — never to a TERM. `confirmedCdp` maps pid → ps lstart at
// confirmation time so a recycled pid number can't inherit the guard.
const confirmedCdp = new Map();
let cdpMissStreak = 0;
let lastSeenAppPid = null;
let ticking = false; // serial-tick lock
let appCache = { pid: null, at: 0 };
let auxSweptForPort = null; // port already swept once for stale auxiliary-window mounts

/* ---- per-session data plane (v0.11 session following) ---------------- */

/* per-session snapshot memo keyed by (sessionId, dbStamp): a switch storm or
 * a multi-window mix reuses one computation per (session, db generation).
 * sid '' = legacy global fallback pick (no UI-focused session known). */
const sessionSnapCache = new Map(); // sid ('' = global) -> { stamp, value }
function sessionSnapshot(sid, watermark = null) {
  const key = sid || '';
  const stamp = `${dbStamp()}:${rolloutStamp(sid || null)}`;
  const hit = sessionSnapCache.get(key);
  if (hit && hit.stamp === stamp) return hit.value;
  const safe = (label, fn) => { try { return fn(); } catch (e) { log('snapshot', label, 'failed:', e?.message || e); return null; } };
  const value = {
    ctx: safe('ctx', () => fetchContext(sid || null)),
    ctxBreak: safe('ctxBreak', () => fetchContextBreakdown(sid || null)),
    speed: safe('speed', () => fetchSpeed(sid || null, watermark)),
    compact: safe('compact', () => fetchCompactions(sid || null)),
    wsRoot: safe('wsRoot', () => fetchWorkspaceRoot(sid || null)),
  };
  if (hit) sessionSnapCache.delete(key); // re-set refreshes insertion order → true LRU
  if (sessionSnapCache.size >= 32) {
    // evict least-recently-used instead of clearing wholesale: a long-lived
    // daemon cycling through many sessions keeps its hot keys warm
    sessionSnapCache.delete(sessionSnapCache.keys().next().value);
  }
  sessionSnapCache.set(key, { stamp, value });
  return value;
}
/* distinct focused sessions across attached main pages ('' when a target has
 * no readable session id — home screen, pre-mount) */
function collectTargetSids() {
  const sids = new Set();
  for (const v of injected.values()) sids.add(v.sessionId || '');
  return [...sids];
}
/* OmniGateway fast-path provider (GET /session): same data plane, no extra
 * surface — the page pulls its own session's aggregates on switch. */
function sessionSnapshotProvider(sessionId) {
  return sessionSnapshot(sessionId);
}
/* OmniGateway transcript-index provider (POST /transcript, v0.24): the outline
 * sends the turn prompt message ids it already lists and gets headings +
 * word counts back. Same read-only data plane as /session, no new surface. */
function transcriptProvider(sessionId, ids) {
  return fetchTranscript(sessionId, ids);
}
function contextInspectorProvider(action, sessionId, opts) {
  if (action === 'summary') return fetchContextLedgerSummary(sessionId, opts);
  if (action === 'step') return fetchContextLedgerStep(sessionId, opts);
  if (action === 'item') return fetchContextLedgerItem(sessionId, opts);
  if (action === 'events') return fetchContextEvents(sessionId, opts);
  return null;
}

/* OmniGateway quota-refresh provider (POST /quota-refresh, v0.17.x): the
 * popover's ↻ button forces a remote quota + reset-card fetch; the
 * popover-open `access` pull only fetches when the daemon snapshot is older
 * than the official client's 60s freshness window. Both reuse
 * refreshRemoteQuota's existing quotaFetching mutex (no new concurrency
 * surface) and re-push setData so an open popover repaints through the
 * normal render path. A paused/suspended daemon never touches the network:
 * the renderer's paused check can't fire there (a paused daemon pushes
 * nothing), so this gate is the authoritative backstop. */
const QUOTA_ACCESS_FRESH_MS = 60_000;
/* Round bound: the two quota sources run in parallel at 10s each and the reset
 * card pull follows, so 25s covers an honest round end to end. The page-side
 * deadline has to exceed this plus transport (see docs/DECISIONS.md Q-series). */
const QUOTA_REFRESH_WAIT_MS = 25_000;
async function quotaRefreshProvider(mode) {
  if (config.paused || suspended) return { ok: true, refreshed: false, reason: 'paused', disposition: 'paused', refreshId: quotaRound.refreshId };
  if (mode === 'access' && config.quotaRefresh === 'off') return { ok: true, refreshed: false, reason: 'off', disposition: 'off', refreshId: quotaRound.refreshId };
  if (mode === 'access' && lastQuotaFetchAt > 0 && Date.now() - lastQuotaFetchAt < QUOTA_ACCESS_FRESH_MS) {
    // reuse of a recent observation: it must not re-stamp success anywhere
    return { ok: true, refreshed: false, reason: 'fresh', disposition: 'cached', refreshId: quotaRound.refreshId };
  }
  const round = await refreshRemoteQuota(true, { waitMs: QUOTA_REFRESH_WAIT_MS });
  const d = round.disposition;
  if (d === 'inflight' || d === 'paused' || d === 'cached') {
    return { ok: true, refreshed: false, reason: d === 'cached' ? 'fresh' : d, disposition: d, refreshId: round.refreshId };
  }
  log(`quota refresh (${mode}): ${d}; re-pushing data`);
  await deliverDataToPages();
  return {
    ok: true,
    // "refreshed" keeps its old meaning strictly: every applied source landed
    refreshed: d === 'completed',
    reason: d === 'completed' ? null : d,
    disposition: d,
    pending: round.pending === true,
    refreshId: round.refreshId,
    sources: round.sources,
  };
}

function dataPayloadFor(sid, watermark = null) {
  const snap = sessionSnapshot(sid, watermark);
  // forecast is pure math over the cached counters, so every push carries a
  // fresh one instead of one that aged with the 5-min quota poll.
  // providerCatalog: display metadata for the draft card (no model_usage row
  // exists yet, so the page cannot resolve provider name/protocol/capacity).
  // catalog: 24h per-session lane list for the HUD swimlanes / TPS dashboard;
  // watermark-cached in the data plane, one extra read-only GROUP BY per tick.
  const catalog = fetchSessionCatalog(watermark);
  const dbErr = getLastDbError();
  return JSON.stringify({ quota: quotaPayload(), reset: lastReset, usage: lastUsage, ctx: snap.ctx, ctxBreak: snap.ctxBreak, speed: snap.speed, compact: snap.compact, catalog, usageUrl: usageConsoleUrl(), providerCatalog: providerCatalogSnapshot(), diag: dbErr ? { dbError: dbErr } : null, ts: Date.now() });
}

function peakPushExpr() {
  const cfg = {
    enabled: config.peakBadge !== 'off',
    rules: normalizePeakRules(config.peakBadgeRules),
    limitType: lastQuota?.limitType || null,
  };
  return `window.__zprism.peak&&window.__zprism.peak.configure(${JSON.stringify(cfg)})`;
}

const customCssWatcher = new CustomCssWatcher(CUSTOM_CSS_FILE, {
  enabled: config.customCss === 'on',
  onWarn: (msg) => log('custom.css:', msg),
});
customCssWatcher.poll();

function customCssPushExpr() {
  return `window.__zprism.setCustomCss&&window.__zprism.setCustomCss(${JSON.stringify(customCssWatcher.snapshot())})`;
}

function sandboxCustomCssPushExpr() {
  return `window.__zprismSandbox&&window.__zprismSandbox.applyCustomCss&&window.__zprismSandbox.applyCustomCss(${JSON.stringify(customCssWatcher.snapshot())})`;
}

function unreadPushExpr() {
  return `window.__zprism.unread&&window.__zprism.unread.configure(${JSON.stringify({ enabled: config.unreadBadge !== 'off' })})`;
}

/* omni: local streaming gateway (v0.5) + thought-subtitle translation
 * (v0.6). Lives for the daemon's lifetime; the renderer payload gets
 * baseUrl+token re-pushed every data cycle (a daemon restart mints a fresh
 * port/token, and a stale cached token must not survive in the page).
 * `omniModule: "off"` in config.json disables both. The gateway INSTANCE is
 * always constructed; syncOmniModule() decides start/stop so the settings
 * bridge can toggle the module without a daemon restart. The GLM translation
 * engine reuses the coding-plan key the quota monitor already reads — the
 * key stays daemon-side, the page only ever sees translations. */
function translateOpts() {
  try {
    const { apiKey } = credentials();
    return { glmApiKey: apiKey, glmModel: config.thoughtModel, allowMock: false };
  } catch (e) {
    log('translate: glm engine unavailable (', e.message, '); mt only');
    return { allowMock: false };
  }
}
const omniGateway = new OmniGateway({ translate: translateOpts(), sessionProvider: sessionSnapshotProvider, contextProvider: contextInspectorProvider, quotaRefresh: quotaRefreshProvider, transcriptProvider,
  // C2: what this process would inject next. The settings capability check
  // shows it beside the version the live document proves about itself, so a
  // hot upgrade that never landed is visible instead of guessed.
  build: { prism: BOOT_VERSION, boot: BOOT_HASH, sandbox: SANDBOX_VERSION, sandboxBoot: SANDBOX_HASH } });

/* start/stop the gateway to match config.omniModule; also re-wires the
 * translate opts (thoughtModel hot change — omni.mjs reads this.translate
 * per request, so no restart is needed for model swaps) */
async function syncOmniModule() {
  const want = config.omniModule !== 'off';
  try {
    if (want && !omniGateway.running) {
      const i = await omniGateway.start();
      log(`omni gateway on ${i.baseUrl}`);
    } else if (!want && omniGateway.running) {
      await omniGateway.stop();
      log('omni gateway stopped (omniModule=off)');
    }
  } catch (e) {
    log('omni gateway sync failed:', e.message);
  }
  omniGateway.translate = translateOpts();
}

function omniPayload(sid) {
  if (!omniGateway.running) return 'null';
  const i = omniGateway.info();
  const meta = { baseUrl: i.baseUrl, token: i.token };
  // wsRoot = focused session's workspace dir (db.sqlite `session.directory`,
  // v0.11 per-session; global fallback pick when no sid is known). The
  // payload resolves relative chat-path links against it. Not secret —
  // it only ever reaches the payload's own resolution logic.
  const wsRoot = sid ? sessionSnapshot(sid).wsRoot : fetchWorkspaceRoot();
  if (wsRoot) meta.wsRoot = wsRoot;
  return JSON.stringify(meta);
}

function omniPushExpr(sid, seedLinkTarget = false) {
  const cfg = {
    // config.json `linkTarget` is a FIRST-RUN SEED only (P1 §5.1): it rides
    // the push solely while the page has never written its own
    // __zprism-omni-linktarget; afterwards the page is the source of truth
    // and the field is omitted from the patch (omniConfigure keeps the rest).
    enabled: omniGateway.running,
  };
  if (seedLinkTarget) cfg.linkTarget = config.linkTarget === 'external' ? 'external' : 'panel';
  return `window.__zprism.omni.setMeta(${omniPayload(sid)}),window.__zprism.omni.configure(${JSON.stringify(cfg)})`;
}

/* normalized config.json snapshot for the settings card (P1 bridge): the
 * card reads daemon-key values from here instead of guessing defaults */
function configPushExpr() {
  return `window.__zprism.config&&window.__zprism.config.setSnapshot(${JSON.stringify(pickBridgeSnapshot(config))})`;
}

function atomicWriteFile(filePath, data, mode = 0o600) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.tmp-${basename(filePath)}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  let fd = null;
  try {
    fd = openSync(tmp, 'wx', mode);
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    let off = 0;
    while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off);
    try { fchmodSync(fd, mode); } catch {}
    closeSync(fd);
    fd = null;
    renameSync(tmp, filePath);
  } finally {
    if (fd !== null) { try { closeSync(fd); } catch {} }
    try { unlinkSync(tmp); } catch {}
  }
}

function loadState() {
  try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
}
function saveState(patch) {
  const next = { ...loadState(), ...patch };
  atomicWriteFile(STATE_FILE, JSON.stringify(next, null, 2));
  return next;
}
function inCooldown() {
  try {
    const at = Number(readFileSync(COOLDOWN_FILE, 'utf8').trim());
    return Date.now() - at < CFG.declineCooldownMs;
  } catch { return false; }
}
function markCooldown() {
  atomicWriteFile(COOLDOWN_FILE, String(Date.now()));
}

/* ---- graceful degradation ---------------------------------------------- */
/* If the app relaunches but no live CDP port ever appears (e.g. the official
 * build starts ignoring --remote-debugging-port=0), retrying forever would
 * TERM-loop the user's app every couple of minutes. Count attempts, back off,
 * and after maxRelaunchFails suspend all app interaction with a notification.
 * Only `prismctl resume` (or uninstall) lifts a suspension. */

function notifyUser(msg) {
  const { command, args } = notificationCommand(process.platform, msg);
  pexec(command, args, { timeout: 10_000 }).catch(() => {}); // best-effort; never fatal
}

function recordRelaunchFail() {
  const fails = (loadState().relaunchFails || 0) + 1;
  if (fails >= CFG.maxRelaunchFails) {
    suspended = true;
    saveState({
      relaunchFails: fails,
      suspended: true,
      suspendedAt: Date.now(),
      suspendedReason: 'no live CDP port after repeated relaunch attempts',
    });
    log(`relaunch failed ${fails}x; suspending all app interaction until 'prismctl resume'`);
    notifyUser('注入通道连续失败,已挂起(不再触碰 ZCode)。运行 prismctl resume 恢复。');
  } else {
    const backoff = CFG.failBackoffMs[fails - 1] ?? CFG.failBackoffMs[CFG.failBackoffMs.length - 1];
    saveState({ relaunchFails: fails, nextRetryAt: Date.now() + backoff });
    log(`relaunch attempt saw no CDP port (${fails}x); backing off ${Math.round(backoff / 1000)}s`);
    notifyUser(`注入第 ${fails} 次失败,${Math.round(backoff / 60000)} 分钟后自动重试。`);
  }
}

function clearRelaunchFails() {
  watchPortUntil = 0;
  const s = loadState();
  if (s.relaunchFails || s.nextRetryAt) saveState({ relaunchFails: 0, nextRetryAt: null });
}

/* ---- app detection ---------------------------------------------------- */
/* Electron rewrites the main process title to just "ZCode", so ps args are
 * useless; pgrep is unreliable for LaunchServices-launched mains here. Scan
 * ps for comm == "ZCode" (helpers keep longer names on macOS, lowercase
 * "zcode" on Linux 4.1.2), then discriminate instances by open descriptors:
 * the managed instance keeps files open under THIS daemon's configured
 * userData dir (Cookies/Preferences/SingletonSocket all live there). Same
 * bundle path is not an identity — sibling profiles (ZCode-dev,
 * ZCodePrismTest) once made a test daemon TERM the user's real app, so the
 * path compare is boundary-safe, never a substring match. Linux reads
 * /proc/<pid>/fd directly (no lsof dependency); macOS uses lsof -F n.
 * "Has CDP" is decided by port-file liveness plus a post-relaunch grace
 * window. */

async function lsofHoldsDir(pid, dir) {
  try {
    // -F n prints one "n<path>" line per open file: paths with spaces stay
    // intact (a plain table would need fragile column slicing).
    const out = (await pexec('lsof', ['-n', '-P', '-p', String(pid), '-F', 'n'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 8000 })).stdout;
    return out.split('\n').some((line) => line.startsWith('n') && pathWithinDirLoose(line.slice(1), dir));
  } catch { return false; }
}

async function detectApp() {
  const userDataDir = dirname(CFG.sessionDir); // e.g. .../ZCode or the test profile
  if (process.platform === 'win32') return detectAppWindows(userDataDir);
  let rows;
  try {
    rows = (await pexec('ps', ['-eo', 'pid=,ppid=,comm='], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })).stdout;
  } catch (e) {
    log('ps failed:', e.message);
    return null;
  }
  for (const line of rows.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const pid = Number(parts[0]);
    const comm = parts.slice(2).join(' ');
    if (comm !== 'ZCode') continue; // mains only; helpers keep longer names
    if (process.platform === 'linux') {
      let cmdline = '';
      try { cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8'); } catch {}
      if (!isMainAppProcess({ comm, cmdline, platform: 'linux' })) continue;
      if (procFdHoldsDir(pid, userDataDir)) return { pid };
      continue;
    }
    if (await lsofHoldsDir(pid, userDataDir)) return { pid };
  }
  return null;
}

/* Windows has no ps/lsof//proc. Win32_Process gives image name, command line
 * and executable path in one CIM query; Chromium puts `--type=` on every
 * child and leaves the main process bare (verified on ZCode 4.1.2 win-arm64:
 * main = `"C:\Program Files\ZCode\ZCode.exe" --remote-debugging-port=0`).
 * Ownership is decided by the executable path against ZPRISM_APP_PATH — the
 * analogue of the lsof/proc "holds THIS userData dir" rule — because Windows
 * exposes no open-file list to a non-elevated process. A sibling profile
 * launched from the same ZCode.exe is therefore indistinguishable by path
 * alone, so an explicit `--user-data-dir=` on the command line wins when
 * present (test profiles pass it, real launches do not). */
async function detectAppWindows(userDataDir) {
  const spec = windowsProcessListCommand();
  let raw;
  try {
    raw = (await pexec(spec.command, spec.args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 15_000 })).stdout;
  } catch (e) {
    // The census failed — that is NOT "the app is gone". Live log: a 15s
    // PowerShell/CIM timeout mid-relaunch was read as "app vanished", which
    // reset the attach state, cleared the confirmed-pid guard, and then
    // aborted the relaunch with "pid N is no longer the managed instance"
    // (one wasted round). Returning null here would repeat that; undefined
    // means unknown and the caller skips the round instead.
    log('Win32_Process query failed (instance state unknown, skipping this tick):', String(e.message).slice(0, 200));
    return undefined;
  }
  const appPath = CFG.appPath;
  for (const row of parseWindowsProcessList(raw)) {
    if (!windowsProcessIsMain({ name: 'ZCode', cmdline: row.cmdline, exePath: row.exePath })) continue;
    const udd = parseUserDataDir(row.cmdline);
    if (udd) {
      if (pathWithinDirLoose(udd, userDataDir)) return { pid: row.pid };
      continue; // a different profile's instance — never touch it
    }
    // No explicit profile: the main instance is the one running our app path.
    if (row.exePath && appPath && !pathWithinDirLoose(row.exePath, appPath)) continue;
    if (row.exePath && appPath && !/\.[a-z]{2,5}$/i.test(appPath)) {
      // CFG.appPath may be a directory (bundle-style); accept when the exe
      // lives underneath it instead of demanding an exact match.
      if (!pathWithinDirLoose(row.exePath, appPath)) continue;
    }
    return { pid: row.pid };
  }
  return null; // census succeeded: no managed instance is running
}

function isPidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/* Full ps+lsof scans cost ~1.2s of user CPU per run on macOS. While the cached
 * pid is alive and our attached CDP port is answering cleanly, rescanning adds
 * no new information — keep trusting signal-0. Any pid exit, port failure
 * (cdpMissStreak > 0 / detached), or unattached TTL expiry triggers a full
 * rescan; relaunchWithCdp() still runs an uncached detectApp() right before
 * SIGTERM. */
async function detectAppCached() {
  if (appCache.pid && isPidAlive(appCache.pid)) {
    const healthyAttached = Boolean(attachedPort) && cdpMissStreak === 0 && appCache.pid === lastSeenAppPid;
    if (healthyAttached || Date.now() - appCache.at < CFG.appCacheMs) {
      return { pid: appCache.pid };
    }
  }
  const app = await detectApp();
  // undefined = the census could not run (transient). Do not poison the cache
  // with "no instance": the next tick must be free to look again.
  if (app === undefined) return undefined;
  appCache = { pid: app ? app.pid : null, at: Date.now() };
  return app;
}

/* ---- relaunch guard ------------------------------------------------------ */
/* Flagging is a spawn-time property: a process that ever answered CDP stays
 * flagged until it dies. Confirmations record the ps lstart so a recycled pid
 * number can't inherit the guard. */

async function pidLstart(pid) {
  if (process.platform === 'win32') {
    // Windows has no ps lstart; the process creation timestamp is the
    // equivalent pid-reuse guard (a recycled pid gets a new CreationDate).
    try {
      const { stdout } = await pexec(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CreationDate`],
        { encoding: 'utf8', timeout: 8000 },
      );
      const t = String(stdout).trim();
      return t || null;
    } catch { return null; }
  }
  try {
    const { stdout } = await pexec('ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8', timeout: 4000 });
    return stdout.trim() || null;
  } catch { return null; }
}

/* Start time as epoch ms, used to tell "this instance predates the port file"
 * from "the user just started it". Best-effort: null means unknown, and every
 * caller falls back to its tolerant branch. */
async function pidStartMs(pid) {
  if (process.platform === 'win32') {
    try {
      const { stdout } = await pexec(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command',
          `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}"; if ($p) { [int64]($p.CreationDate.ToUniversalTime() - [datetime]'1970-01-01').TotalMilliseconds }`],
        { encoding: 'utf8', timeout: 8000 },
      );
      const ms = Number(String(stdout).trim());
      return Number.isFinite(ms) && ms > 0 ? ms : null;
    } catch { return null; }
  }
  try {
    const { stdout } = await pexec('ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8', timeout: 4000 });
    const t = Date.parse(stdout.trim());
    return Number.isFinite(t) ? t : null;
  } catch { return null; }
}

async function confirmFlagged(pid) {
  if (confirmedCdp.has(pid)) return;
  const ls = await pidLstart(pid);
  if (!ls) return;
  confirmedCdp.set(pid, ls);
  while (confirmedCdp.size > CFG.maxConfirmedPids) confirmedCdp.delete(confirmedCdp.keys().next().value);
  log(`app ${pid} confirmed flagged (CDP answered); relaunch guard armed`);
}

async function isConfirmedFlagged(pid) {
  const atConfirm = confirmedCdp.get(pid);
  if (atConfirm === undefined) return false;
  const now = await pidLstart(pid);
  if (now && now === atConfirm) return true;
  confirmedCdp.delete(pid); // pid reused by a different process
  log(`confirmed pid ${pid} lstart changed; guard lifted (pid reuse)`);
  return false;
}

/* ---- port discovery ---------------------------------------------------- */

function readPortFilePort() {
  let raw;
  try { raw = readFileSync(PORT_FILE, 'utf8'); } catch { return null; }
  const port = Number(raw.split('\n')[0]?.trim());
  if (!port || port < 1024 || port > 65535) return null;
  return port;
}

async function discoverPort() {
  const port = readPortFilePort();
  if (!port) return null;
  // two-stage patience: one fast probe, then one slow re-probe. A busy app
  // (heavy render, agent turn) can stall its DevTools HTTP handler for
  // seconds; a slow answer must read as "alive", not as "unflagged".
  if (await isCdpAlive(port, CFG.probeFastMs)) return port;
  if (await isCdpAlive(port, CFG.probeSlowMs)) return port;
  return null;
}

/* ---- opt-in dialog ------------------------------------------------------ */

async function confirmDialog() {
  if (CFG.autoApprove) { log('auto-approve (test mode)'); return true; }
  if (process.platform === 'linux') return linuxConfirmDialog();
  if (process.platform === 'win32') return windowsConfirmDialog();
  const script =
    'display dialog "ZCode Prism 需要为 ZCode 开启本地调试通道(loopback 随机端口)以挂载主题与配额面板。\\n\\n' +
    'ZCode 将温和重启一次,会话已自动持久化。\\n\\n随时可用 uninstall.sh 完全还原。" ' +
    'with title "ZCode Prism" buttons {"取消", "启用"} default button "启用" giving up after 90';
  try {
    const out = (await pexec('osascript', ['-e', script], { encoding: 'utf8', timeout: 120_000 })).stdout;
    return /button returned:启用/.test(out);
  } catch (e) {
    // launchd context: osascript may fail outright (TCC, session context…);
    // surface the real error instead of silently treating it as "declined"
    const err = e.stderr ? String(e.stderr).trim() : e.message;
    log(`confirm dialog error (status ${e.status}):`, String(err).slice(0, 300));
    return false; // gave up / error / cancelled
  }
}

/* Linux has no osascript. Best-effort native dialog via zenity (GNOME) or
 * kdialog (KDE); when neither exists the daemon declines and the user opts in
 * explicitly through `prismctl-linux resume` (which records optIn after a
 * terminal prompt — the primary Linux consent path). */
async function linuxConfirmDialog() {
  const text = 'ZCode Prism 需要为 ZCode 开启本地调试通道(loopback 随机端口)以挂载主题与配额面板。\n\nZCode 将温和重启一次,会话已自动持久化。\n\n随时可用 uninstall-linux.sh 完全还原。';
  const attempts = [
    ['zenity', ['--question', '--title', 'ZCode Prism', '--text', text, '--ok-label=启用', '--cancel-label=取消', '--timeout=90']],
    ['kdialog', ['--title', 'ZCode Prism', '--yesno', text, '--yes-label', '启用', '--no-label', '取消', '--timeout', '90']],
  ];
  for (const [command, args] of attempts) {
    try {
      await pexec(command, args, { encoding: 'utf8', timeout: 120_000 });
      return true; // exit 0 = 启用
    } catch (e) {
      if (e.code === 'ENOENT') continue; // not installed; try the next toolkit
      log(`confirm dialog (${command}) error:`, String(e.stderr || e.message).slice(0, 200));
      return false; // explicit cancel / timeout
    }
  }
  log('no GUI confirm tool (zenity/kdialog); decline — run prismctl-linux resume to opt in');
  return false;
}

/* Windows has no osascript/zenity. MessageBox through WScript.Shell COM is
 * the one dialog every supported Windows image ships with (no extra module,
 * no spawned console window: Popup blocks the hidden powershell host, not the
 * user's desktop). Exit code 6 = 是/Yes. A COM failure declines — the
 * terminal path (`prismctl-win.ps1 resume`) is the primary Windows consent
 * route, exactly like Linux. */
async function windowsConfirmDialog() {
  const text = 'ZCode Prism 需要为 ZCode 开启本地调试通道(loopback 随机端口)以挂载主题与配额面板。\n\nZCode 将温和重启一次,会话已自动持久化。\n\n随时可用 uninstall-win.ps1 完全还原。';
  const psText = text.replace(/'/g, "''");
  const script =
    `$s = New-Object -ComObject WScript.Shell; ` +
    `$r = $s.Popup('${psText}', 90, 'ZCode Prism', 4 + 32); ` +
    `exit $r`;
  try {
    const { stdout } = await pexec('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 120_000 });
    return /\b6\b/.test(String(stdout).trim()) || String(stdout).trim() === '6';
  } catch (e) {
    // powershell exits non-zero when the script's `exit $r` is 7 (No) or 2 (timeout)
    const out = String(e.stdout || '').trim();
    if (out === '6') return true;
    log('confirm dialog (WScript.Shell Popup) error:', String(e.stderr || e.message).slice(0, 200));
    return false;
  }
}

/* ---- relaunch sequence --------------------------------------------------- */

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* Ask a Windows app process to quit through WM_QUERYENDSESSION/WM_ENDSESSION.
 * The script goes through a temp .ps1 because Windows PowerShell 5.1 mangles
 * quoted arguments passed to native commands. Returns { ok, reason }; `ok`
 * means at least one of the process's windows accepted the session end, which
 * is what actually triggers Electron's quit path. */
async function windowsRequestQuit(pid) {
  const script = windowsQuitScript(pid);
  const tmp = join(CFG.stateDir, `quit-${pid}-${Date.now()}.ps1`);
  try {
    mkdirSync(CFG.stateDir, { recursive: true });
    writeFileSync(tmp, script, 'utf8');
    const { stdout } = await pexec(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmp],
      { encoding: 'utf8', timeout: 20_000 },
    );
    const r = parseWindowsQuitResult(stdout);
    if (r.accepted > 0) return { ok: true, reason: `accepted by ${r.accepted}/${r.windows}` };
    return { ok: false, reason: r.windows === 0 ? 'no windows for pid' : `0/${r.windows} accepted` };
  } catch (e) {
    return { ok: false, reason: String(e.stderr || e.message).slice(0, 160) };
  } finally {
    try { unlinkSync(tmp); } catch {}
  }
}

/* The systemd user manager is the authoritative holder of the desktop-imported
 * session env once gnome-session runs `import-environment`; query it lazily
 * instead of trusting the unit's start-time environment. Best-effort. */
async function readSessionEnvFromManager() {
  try {
    const { stdout } = await pexec('systemctl', ['--user', 'show-environment'], { encoding: 'utf8', timeout: 4000 });
    return parseEnvText(stdout);
  } catch (e) {
    log('session env: systemctl --user show-environment failed:', e.message);
    return {};
  }
}

async function relaunchWithCdp(app) {
  if (CFG.noRelaunch) { log('NO_RELAUNCH set; skipping relaunch'); return false; }
  if (relaunching) return false;
  // FINAL guard: if the port file's endpoint answers right now — even slowly —
  // this instance is flagged and no probe miss can justify a TERM. This check
  // alone would have prevented every misTERM incident to date.
  const pfPort = readPortFilePort();
  if (pfPort && (await isCdpAlive(pfPort, CFG.probeSlowMs))) {
    log(`relaunch abort: live CDP endpoint answered on ${pfPort}; app ${app.pid} is flagged`);
    await confirmFlagged(app.pid);
    return false;
  }
  // belt and braces (TOCTOU): never TERM a pid that is no longer the
  // instance holding this daemon's userData open.
  const current = await detectApp();
  if (current === undefined) {
    // Census failed — we cannot prove the pid is still ours, so we must not
    // TERM it. Not a relaunch failure either: nothing was attempted.
    log('relaunch abort: instance census failed; refusing to touch the app this round');
    relaunching = false;
    return false;
  }
  if (!current || current.pid !== app.pid) {
    log(`relaunch abort: pid ${app.pid} is no longer the managed instance`);
    return false;
  }
  // Linux: a systemd user unit can start before the desktop exports
  // DISPLAY/WAYLAND_DISPLAY into the manager environment (login race). The
  // already-running app still carries the real session env — recover it before
  // TERM. Without a graphical session the spawn would answer CDP once and die
  // window-less, so refuse to touch the app instead.
  let sessionEnv = {};
  if (process.platform === 'linux') {
    sessionEnv = readProcEnv(app.pid);
    if (!hasGraphicalSession(withSessionEnv(process.env, sessionEnv))) {
      // The unit can start before gnome-session imports the desktop env; the
      // user manager holds the authoritative DISPLAY/WAYLAND_DISPLAY by now.
      // App env wins over manager env when both carry a key.
      const mgrEnv = await readSessionEnvFromManager();
      sessionEnv = { ...mgrEnv, ...sessionEnv };
    }
    if (!hasGraphicalSession(withSessionEnv(process.env, sessionEnv))) {
      log(`relaunch abort: no DISPLAY/WAYLAND_DISPLAY for pid ${app.pid}; not touching the app (systemd unit env race)`);
      return false;
    }
    log(`relaunch: recovered session env (${Object.keys(sessionEnv).join(',') || 'none'})`);
  }
  relaunching = true;
  graceUntil = Date.now() + 90_000; // don't judge "unflagged" while relaunching/booting
  if (process.platform === 'win32') {
    // Windows needs a different quit verb than the POSIX TERM. Measured on
    // 4.1.2 win-arm64 inside the logged-on desktop session:
    //   • taskkill /PID (WM_CLOSE) — 3/3 runs left the process alive past 25s;
    //     the default "hide to tray when closing window" turns the close into a
    //     hide, so the instance never exits and the relaunch can never land.
    //     Worse, each attempt hides the window the user is looking at, and the
    //     port-miss path below never counted it as a failure, so the daemon
    //     retried forever (observed live: 'asking pid N to close' → 'did not
    //     exit in time' every ~100s, injection never restored).
    //   • WM_QUERYENDSESSION + WM_ENDSESSION — quit in 1s, cleanly, in the same
    //     test. This is Electron's shutdown path (app 'before-quit' →
    //     window-all-closed), so the session persists exactly like a tray Quit.
    // The daemon still never escalates to taskkill /F: an unclean terminate
    // would drop an in-flight turn. If WM_ENDSESSION is refused we report the
    // failure and back off instead of looping.
    log(`relaunch: asking pid ${app.pid} to quit (WM_QUERYENDSESSION + WM_ENDSESSION)`);
    const quit = await windowsRequestQuit(app.pid);
    if (!quit.ok) log(`relaunch: WM_ENDSESSION not accepted (${quit.reason}); falling back to WM_CLOSE`);
  } else {
    log(`relaunch: quitting pid ${app.pid} (TERM)`);
    try { process.kill(app.pid, 'SIGTERM'); } catch (e) { log('kill failed:', e.message); }
  }
  const deadline = Date.now() + CFG.relaunchTimeoutMs;
  let exited = false;
  while (Date.now() < deadline) {
    try { process.kill(app.pid, 0); } catch { exited = true; break; }
    await sleep(300);
  }
  if (!exited && process.platform === 'win32') {
    // One more chance with the documented-but-unreliable verb before giving up,
    // so an image without a window station still gets the old behaviour.
    log(`relaunch: still alive after WM_ENDSESSION; trying WM_CLOSE once`);
    const spec = windowsTaskkillSpec(app.pid);
    try { await pexec(spec.command, spec.args, { encoding: 'utf8', timeout: 10_000 }); } catch (e) {
      log('taskkill failed:', String(e.stderr || e.message).slice(0, 200));
    }
    while (Date.now() < deadline) {
      try { process.kill(app.pid, 0); } catch { exited = true; break; }
      await sleep(300);
    }
  }
  if (!exited) {
    // Count it: without this the tray trap produced an unbounded retry loop.
    log('relaunch abort: app did not exit in time; counting the attempt and backing off');
    relaunching = false;
    recordRelaunchFail();
    return false;
  }
  await sleep(700); // let the singleton lock settle
  log('relaunch: starting app with --remote-debugging-port=0');
  try {
    await launchManagedApp(sessionEnv);
  } catch (e) {
    // Same policy as a quit that never lands: count it. A spawn that fails
    // every tick (moved install, deleted exe, EPERM) would otherwise retry
    // forever with no backoff and never reach the 3-strike suspension.
    log('relaunch: launch failed:', e.message);
    recordRelaunchFail();
    return false;
  } finally {
    relaunching = false;
  }
  // LaunchServices gives us no child pid; drop the dead cache entry so the
  // next tick's scan discovers the fresh instance, and let the port watcher /
  // main loop confirm it once CDP answers.
  appCache = { pid: null, at: 0 };
  watchPortUntil = Date.now() + CFG.relaunchWatchMs;
  return true;
}

/* Launch the managed app.
 *
 * Real bundles go through LaunchServices (`open`): macOS TCC attributes an app
 * launched by launchd/LaunchServices to itself, so microphone/camera prompts
 * are evaluated against ZCode.app (which carries the usage descriptions). A
 * direct spawn() instead makes the app inherit this daemon (node) as its TCC
 * "responsible process"; node has no usage descriptions, so TCC silently denies
 * without a prompt (promptPolicy=4) and ZCode never appears in System Settings
 * — the voice-input failure of 2026-12-05.
 *
 * Bare test mocks (no Info.plist) keep the direct-spawn path: LaunchServices
 * cannot launch them and the suites rely on env inheritance. */
async function launchManagedApp(sessionEnv = {}) {
  if (process.platform === 'win32') {
    // No LaunchServices, no TCC: a plain CreateProcess is correct here. The
    // Windows package honours --remote-debugging-port=0 (verified on 4.1.2
    // win-arm64: DevToolsActivePort appeared under %APPDATA%\ZCode\session),
    // and the singleton lock means this spawn becomes THE instance.
    const spec = windowsLaunchSpec(CFG.appPath);
    const child = spawn(spec.command, spec.args, { detached: true, stdio: 'ignore', env: withSessionEnv(process.env, sessionEnv), cwd: spec.cwd, windowsHide: true });
    child.unref();
    if (child.pid) {
      appCache = { pid: child.pid, at: Date.now() };
      await confirmFlagged(child.pid);
    }
    return;
  }
  if (process.platform === 'linux') {
    // deb/rpm installs /opt/ZCode/zcode; spawn directly — there is no
    // LaunchServices/TCC on Linux. sessionEnv is recovered from the app we
    // just replaced (see relaunchWithCdp) so a unit started before the
    // desktop exported DISPLAY/WAYLAND_DISPLAY still relaunches correctly.
    const spec = linuxLaunchSpec(CFG.appPath);
    const child = spawn(spec.command, spec.args, { detached: true, stdio: 'ignore', env: withSessionEnv(process.env, sessionEnv), cwd: spec.cwd });
    child.unref();
    if (child.pid) {
      appCache = { pid: child.pid, at: Date.now() };
      await confirmFlagged(child.pid);
    }
    return;
  }
  if (existsSync(join(CFG.appPath, 'Contents', 'Info.plist'))) {
    const args = ['-a', CFG.appPath];
    // tests isolate via ZPRISM_* env vars; carry them across LaunchServices
    for (const [k, v] of Object.entries(process.env)) {
      if (k.startsWith('ZPRISM_') && v !== undefined) args.push('--env', `${k}=${v}`);
    }
    args.push('--args', '--remote-debugging-port=0');
    await pexec('/usr/bin/open', args, { encoding: 'utf8', timeout: 15_000 });
    return;
  }
  const child = spawn(join(CFG.appPath, 'Contents', 'MacOS', 'ZCode'), ['--remote-debugging-port=0'], {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  });
  child.unref();
  // the spawned instance is flagged by construction: arm its guard + cache now
  if (child.pid) {
    appCache = { pid: child.pid, at: Date.now() };
    await confirmFlagged(child.pid);
  }
}

async function handleUnflaggedApp(app) {
  if (inCooldown()) return;
  const state = loadState();
  if (state.optIn) {
    // retry gate: after failed attempts, wait out the backoff instead of
    // TERM-looping the user's app every poll cycle
    if (state.nextRetryAt && Date.now() < state.nextRetryAt) return;
    await relaunchWithCdp(app);
    return;
  }
  log('unflagged app detected; asking for opt-in');
  const approved = await confirmDialog();
  if (!approved) {
    log('opt-in declined; cooling down');
    saveState({ optIn: false });
    markCooldown();
    return;
  }
  saveState({ optIn: true, optedInAt: Date.now() });
  log('opt-in granted');
  await relaunchWithCdp(app);
}

/* ---- attach + inject ------------------------------------------------------- */

async function withPage(targetUrl, fn) {
  const c = new CdpClient(targetUrl);
  try {
    await c.connect();
    return await fn(c);
  } catch (e) {
    return { error: e.message };
  } finally {
    c.close();
  }
}

function resetAttachedState() {
  injected.clear();
  sandboxInjected.clear();
  moduleNotices.clear();
  attachedPort = null;
  lastMainPageWsUrl = null;
  lastThemeSnapshot = null;
  auxSweptForPort = null;
  closeTargetWatcher();
  syncSandboxThemeTimer();
}

function closeTargetWatcher() {
  clearTimeout(sandboxSyncTimer);
  sandboxSyncTimer = null;
  watcherPort = null;
  watcherConnecting = false;
  if (watcherClient) {
    try { watcherClient.close(); } catch {}
    watcherClient = null;
  }
}

function syncSandboxThemeTimer() {
  const want = config.mcpIframe !== 'off' && Boolean(attachedPort) && sandboxInjected.size > 0 && !config.paused && !suspended;
  if (want && !sandboxThemeTimer) {
    sandboxThemeTimer = setInterval(() => {
      pollSandboxTheme().catch((e) => log('sandbox theme poll error:', e.message));
    }, 800);
  } else if (!want && sandboxThemeTimer) {
    clearInterval(sandboxThemeTimer);
    sandboxThemeTimer = null;
  }
}

async function pollSandboxTheme() {
  if (sandboxThemeChecking || !attachedPort || !lastMainPageWsUrl || !sandboxInjected.size) return;
  sandboxThemeChecking = true;
  try {
    const res = await withPage(lastMainPageWsUrl, (c) =>
      c.evalJson(`${TEST_LEASE_EXPR} ? null : (window.__zprism && window.__zprism.sandboxTheme ? window.__zprism.sandboxTheme() : null)`),
    );
    const snap = res?.value;
    if (snap && (!lastThemeSnapshot || snap.sig !== lastThemeSnapshot.sig)) {
      lastThemeSnapshot = snap;
      await syncSandboxesNow();
    }
  } finally {
    sandboxThemeChecking = false;
  }
}

function scheduleSandboxSync(delayMs = 50) {
  if (config.mcpIframe === 'off' || !attachedPort || config.paused || suspended) return;
  clearTimeout(sandboxSyncTimer);
  sandboxSyncTimer = setTimeout(() => {
    sandboxSyncTimer = null;
    syncSandboxesNow().catch((e) => log('sandbox sync error:', e.message));
  }, delayMs);
}

async function syncSandboxesNow(prelistedTargets = null) {
  if (config.mcpIframe === 'off' || !attachedPort || config.paused || suspended) return 0;
  if (sandboxSyncRunning) {
    sandboxSyncPending = true;
    return 0;
  }
  sandboxSyncRunning = true;
  let totalTouched = 0;
  try {
    do {
      sandboxSyncPending = false;
      const targets = prelistedTargets || await listTargets(attachedPort);
      prelistedTargets = null;
      const sandboxes = sandboxIframeTargets(targets);
      totalTouched += await attachToSandboxes(sandboxes, lastThemeSnapshot);
    } while (sandboxSyncPending && attachedPort && !config.paused && !suspended);
  } finally {
    sandboxSyncRunning = false;
  }
  return totalTouched;
}

async function ensureTargetWatcher(port) {
  if (config.mcpIframe === 'off' || !port) return;
  if (watcherClient && watcherPort === port && !watcherClient._closed) return;
  if (watcherConnecting && watcherPort === port) return;
  closeTargetWatcher();
  watcherPort = port;
  watcherConnecting = true;
  try {
    const wsUrl = await getBrowserWsUrl(port);
    if (!wsUrl || attachedPort !== port || config.paused || suspended) return;
    const c = new CdpClient(wsUrl);
    await c.connect();
    if (attachedPort !== port || config.paused || suspended) { c.close(); return; }
    watcherClient = c;
    c.onClose(() => {
      if (watcherClient === c) {
        watcherClient = null;
        watcherPort = null;
      }
    });
    const onTarget = (params) => {
      const info = params?.targetInfo;
      if (!info) return;
      if (info.type === 'iframe' && /^zcode-sandbox:\/\/plugin-[a-f0-9]{64}\/instance\/[^/]+\//i.test(info.url || '')) {
        scheduleSandboxSync(60);
      }
    };
    c.on('Target.targetCreated', onTarget);
    c.on('Target.targetInfoChanged', onTarget);
    c.on('Target.targetDestroyed', (params) => {
      if (params?.targetId && sandboxInjected.delete(params.targetId)) syncSandboxThemeTimer();
    });
    const disc = await c.send('Target.setDiscoverTargets', { discover: true });
    if (disc?.error) log('target watcher error:', disc.error.message || JSON.stringify(disc.error));
  } catch (e) {
    if (watcherPort === port) watcherPort = null;
  } finally {
    watcherConnecting = false;
  }
}

async function attachToSandboxes(sandboxes, themeSnap) {
  if (!sandboxes.length) {
    sandboxInjected.clear();
    syncSandboxThemeTimer();
    return 0;
  }
  let touched = 0;
  for (const sb of sandboxes) {
    const tid = sb.id;
    const prev = sandboxInjected.get(tid);
    const res = await withPage(sb.webSocketDebuggerUrl, async (c) => {
      const probe = await c.evalJson('window.__zprismSandbox ? window.__zprismSandbox.state() : null');
      const liveVer = probe.value?.version || null;
      const liveHash = probe.value?.hash;
      const hashOk = !SANDBOX_HASH || liveHash === undefined || liveHash === SANDBOX_HASH;
      const mounted = SANDBOX_VERSION ? (liveVer === SANDBOX_VERSION && hashOk) : Boolean(liveVer);
      let identifier = null;
      if (!mounted) {
        if (prev && prev.identifier) {
          await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: prev.identifier }).catch(() => {});
        }
        if (liveVer) await c.evalJson(SANDBOX_UNMOUNT_SNIPPET);
        identifier = await c.addScriptOnNewDocument(SANDBOX_SOURCE).catch(() => null);
        const bootRes = await c.evalJson(SANDBOX_SOURCE);
        if (bootRes?.error) log(`sandbox eval FAILED on ${tid}:`, bootRes.error);
        touched++;
        const fromTag = liveVer ? ` (upgrade from ${liveVer}${liveHash ? '#' + liveHash.slice(0, 8) : ''})` : '';
        log(`injected sandbox v${SANDBOX_VERSION || '?'}#${SANDBOX_HASH.slice(0, 8)} into target ${tid}${fromTag}`);
      } else if (!prev) {
        // tech-debt #6 (sandbox side): fresh process over an already-current
        // sandbox mount — claim our own identifier so the next upgrade can remove
        // this generation's script (sandbox.js already self-neutralizes
        // stale-version orphans at document load, but identifiers must not lapse).
        identifier = await c.addScriptOnNewDocument(SANDBOX_SOURCE).catch(() => null);
        log(`claimed sandbox persist-script v${SANDBOX_VERSION || '?'} on target ${tid} (no prior identifier)`);
      }
      let sig = prev?.lastSig || '';
      if (themeSnap) {
        const needApply =
          !mounted ||
          !probe.value?.styleMounted ||
          probe.value?.sig !== themeSnap.sig ||
          prev?.lastSig !== themeSnap.sig ||
          (themeSnap.theme !== 'none' && !probe.value?.activeRules);
        if (needApply) {
          const applyRes = await c.evalJson(`window.__zprismSandbox&&window.__zprismSandbox.apply(${JSON.stringify(themeSnap)})`);
          if (applyRes?.error) log(`sandbox apply ${tid}:`, applyRes.error);
          else sig = themeSnap.sig;
        }
      }
      if (!mounted || probe.value?.customCssRev !== customCssWatcher.revision) {
        const cssRes = await c.evalJson(sandboxCustomCssPushExpr());
        if (cssRes?.error) log(`sandbox customCss ${tid}:`, cssRes.error);
      }
      return { mounted, identifier, sig };
    });
    if (res && !res.error) {
      sandboxInjected.set(tid, {
        attachedAt: prev?.attachedAt ?? Date.now(),
        identifier: res.identifier ?? prev?.identifier ?? null,
        lastSig: res.sig || prev?.lastSig || '',
      });
    } else if (res?.error) {
      log(`sandbox attach ${tid}:`, res.error);
    }
  }
  const live = new Set(sandboxes.map((s) => s.id));
  for (const tid of [...sandboxInjected.keys()]) if (!live.has(tid)) sandboxInjected.delete(tid);
  syncSandboxThemeTimer();
  return touched;
}

async function cleanupAuxiliaryPages(targets, port) {
  const auxPages = auxiliaryRendererPages(targets);
  const needInitialSweep = auxSweptForPort !== port;
  let allOk = true;
  for (const aux of auxPages) {
    const prev = injected.get(aux.id);
    if (!needInitialSweep && !prev) continue;
    if (!aux.webSocketDebuggerUrl) { allOk = false; continue; }
    const res = await withPage(aux.webSocketDebuggerUrl, async (c) => {
      if (prev?.identifier) {
        await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: prev.identifier }).catch(() => {});
      }
      const has = await c.evalJson(
        `!${TEST_LEASE_EXPR} && Boolean(window.__zprism || document.documentElement.hasAttribute('data-zprism'))`,
      );
      if (has?.error) return { error: has.error };
      if (!has?.value) return { cleaned: false };
      const unRes = await c.evalJson(UNMOUNT_SNIPPET);
      if (unRes?.error) return { error: unRes.error };
      return { cleaned: true };
    });
    if (res?.error) {
      allOk = false;
      log(`auxiliary cleanup ${aux.id}:`, res.error);
      continue;
    }
    if (prev) injected.delete(aux.id);
    if (res?.cleaned) log(`unmounted stale payload from auxiliary target ${aux.id}`);
  }
  if (allOk) auxSweptForPort = port;
}

async function attachToPages(pages, port) {
  if (attachedPort !== port) { resetAttachedState(); attachedPort = port; }
  lastMainPageWsUrl = pages[0]?.webSocketDebuggerUrl || lastMainPageWsUrl;
  let touched = 0;
  let sidChanged = false;
  let cfgOutbox = false;
  for (const page of pages) {
    const tid = page.id;
    const isNewTarget = !injected.has(tid);
    const res = await withPage(page.webSocketDebuggerUrl, async (c) => {
      // localStorage facts (linkTarget seed + bridge outbox) are readable
      // even before the payload mounts, so the probe shape carries them
      // regardless of the __zprism ternary below
      const probe = await c.evalJson(
        `${TEST_LEASE_EXPR} ? { lease: true } : (function(){
          var p = {};
          try { p.box = (localStorage.getItem('__zprism-cfg-outbox') || '').length; } catch (e) { p.box = 0; }
          try { p.ltSet = localStorage.getItem('__zprism-omni-linktarget') != null; } catch (e) { p.ltSet = false; }
          var w = window.__zprism;
          if (!w) return { bare: true, box: p.box, ltSet: p.ltSet };
          return { version: w.version, hash: w.hash || null, sid: (typeof w.getSessionId === 'function' ? w.getSessionId() : null), hasOmniMeta: !!(w.omni && w.omni.meta && w.omni.meta()), customCssRev: (typeof w.getCustomCss === 'function' ? w.getCustomCss().revision : null), theme: w.sandboxTheme ? w.sandboxTheme() : null, mods: (typeof w.modulesDigest === 'function' ? w.modulesDigest() : null), box: p.box, ltSet: p.ltSet };
        })()`,
      );
      if (probe.value?.lease) return { leased: true };
      const liveVer = probe.value?.version || null;
      const liveHash = probe.value?.hash;
      const hashOk = !BOOT_HASH || liveHash === undefined || liveHash === BOOT_HASH;
      const mounted = BOOT_VERSION ? (liveVer === BOOT_VERSION && hashOk) : liveVer === true;
      const needPush = !mounted || isNewTarget;
      let identifier = null;
      if (!mounted) {
        const prev = injected.get(tid);
        if (prev && prev.identifier) {
          await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: prev.identifier }).catch(() => {});
        }
        if (liveVer) await c.evalJson(UNMOUNT_SNIPPET); // stale version/hash: clear old mount
        identifier = await c.addScriptOnNewDocument(BOOT_SOURCE);
        const bootRes = await c.evalJson(BOOT_SOURCE);
        if (bootRes?.error) log(`boot eval FAILED on ${tid}:`, bootRes.error); // mount threw mid-way — never treat as injected
        touched++;
        const fromTag = liveVer ? ` (upgrade from ${liveVer}${liveHash ? '#' + liveHash.slice(0, 8) : ''})` : '';
        log(`injected payload v${BOOT_VERSION || '?'}#${BOOT_HASH.slice(0, 8)} into target ${tid}${fromTag}`);
      } else if (isNewTarget) {
        // tech-debt #6: fresh process over a same-version live mount — the prior
        // process's persist-script identifier is gone (CDP has no enumeration), so
        // claim our own or this generation could never remove its script at the
        // next upgrade. isNewTarget ⇒ prev is unset, nothing to remove/re-boot:
        // the live document already runs the current version. boot.js sweeps
        // stale-version orphans itself on future documents (zpSweepStale).
        identifier = await c.addScriptOnNewDocument(BOOT_SOURCE);
        log(`claimed persist-script v${BOOT_VERSION || '?'} on target ${tid} (no prior identifier; live mount already current)`);
      }
      if (config.theme && (needPush || probe.value?.theme?.theme !== config.theme)) {
        await c.evalJson(`window.__zprism&&window.__zprism.setTheme(${JSON.stringify(config.theme)})`);
      }
      if (needPush) {
        await c.evalJson(`window.__zprism&&(${peakPushExpr()})`);
        await c.evalJson(`window.__zprism&&(${unreadPushExpr()})`);
        await c.evalJson(`window.__zprism&&(${configPushExpr()})`);
      }
      if (needPush || probe.value?.customCssRev !== customCssWatcher.revision) {
        await c.evalJson(`window.__zprism&&(${customCssPushExpr()})`);
      }
      if ((lastQuota || lastReset || lastUsage) && needPush) {
        // pre-mount probe can't read the sid yet — push for the sticky sid
        // recorded on this target's last attach when we have one (a re-mount
        // would otherwise land the global fallback, which the payload guard
        // drops, leaving the vial blank until the next 60s cycle / WAL move
        // on the omni-off path); fresh targets get the global fallback and
        // the next tick re-targets per session (≤3s)
        await c.evalJson(`window.__zprism&&window.__zprism.setData(${dataPayloadFor(injected.get(tid)?.sessionId || null)})`);
      }
      // omni push is unconditional on mount/meta-loss now: module-off must
      // reach the page as configure({enabled:false}) with cleared meta, not
      // as silence (P1 bridge)
      if (needPush || probe.value?.hasOmniMeta === false) {
        const seed = probe.value?.ltSet !== true; // first-run seed only (§5.1)
        await c.evalJson(`window.__zprism&&window.__zprism.omni&&(${omniPushExpr(probe.value?.sid || null, seed)})`);
      }
      let theme = probe.value?.theme || null;
      if (!mounted || config.theme || !theme) {
        const th = await c.evalJson('window.__zprism&&window.__zprism.sandboxTheme?window.__zprism.sandboxTheme():null');
        if (th?.value) theme = th.value;
      }
      return { mounted, identifier, theme, sid: probe.value?.sid, mods: probe.value?.mods, box: probe.value?.box, ltSet: probe.value?.ltSet };
    });
    if (res && !res.error) {
      if (res.leased) continue;
      const prev = injected.get(tid);
      noteModuleStates(tid, res.mods);
      // sticky sid: probe null (home screen / pre-mount pane) keeps the last
      // known session instead of falling back to the global pick — the pane
      // keeps showing the session the user left, and the payload-side guard
      // accepts pushes while its own DOM sid is unreadable. Documented
      // v0.11 trade-off (design doc §5.4), not an accident.
      const nextSid = typeof res.sid === 'string' && res.sid ? res.sid : (prev?.sessionId ?? null);
      if ((prev?.sessionId ?? null) !== nextSid) sidChanged = true;
      if (res.box) cfgOutbox = true;
      injected.set(tid, { attachedAt: prev?.attachedAt ?? Date.now(), identifier: res.identifier ?? prev?.identifier ?? null, sessionId: nextSid, linkTargetSet: res.ltSet === true });
      if (res.theme) lastThemeSnapshot = res.theme;
    }
    if (res?.error) log(`attach ${tid}:`, res.error);
  }
  // forget dead targets
  const live = new Set(pages.map((p) => p.id));
  for (const tid of [...injected.keys()]) if (!live.has(tid)) injected.delete(tid);
  for (const tid of [...moduleNotices.keys()]) if (!live.has(tid)) moduleNotices.delete(tid);
  return { touched, sidChanged, cfgOutbox };
}

/* C1: a module seam that threw stops its own chain and reports itself, but the
 * page cannot tell the operator — so the daemon logs it. This rides the probe
 * that already runs every tick (no new poller) and dedupes on the (module,
 * status, reason) entry per generation, because the same report repeats every
 * 3 s. Recovery stays silent; the diagnostics surface reads the live table. */
function noteModuleStates(tid, mods) {
  if (!mods || !Array.isArray(mods.bad)) return;
  const prev = moduleNotices.get(tid);
  // a new generation is a new mount attempt — failures there deserve a line
  const seen = prev && prev.gen === mods.gen ? prev.keys : new Set();
  for (const entry of mods.bad) {
    if (seen.has(entry)) continue;
    seen.add(entry);
    log(`module blocked on ${tid} (gen ${mods.gen}): ${entry}`);
  }
  moduleNotices.set(tid, { gen: mods.gen, keys: seen });
}

/* The serialized quota view: forecasts and credibility are re-derived at push
 * time from the last successful acquisition, so a snapshot ages in the page
 * instead of aging with the poll that produced it. */
/* Serialization clock with a monotonic floor: a system sleep or an NTP step
 * backwards must not make an expired window look current again. */
let quotaSerTs = 0;
function quotaNow() {
  const t = Date.now();
  if (t > quotaSerTs) quotaSerTs = t;
  return quotaSerTs;
}

function quotaPayload(now = quotaNow()) {
  return withQuotaForecast(lastQuota, now, CFG.quotaMs * 2);
}

/* Only the discrete state buckets — never a time-derived number, which would
 * change every tick and turn the dedupe into a push loop. */
function quotaCredSig(now = quotaNow()) {
  if (!lastQuota) return 'none';
  const q = quotaPayload(now) || {};
  const parts = [];
  for (const kind of ['fiveHour', 'weekly', 'mcp']) {
    const p = q[kind];
    parts.push(p ? `${p.freshness || '-'}/${p.validity || '-'}` : '-');
  }
  const obs = lastQuota.obs;
  parts.push(obs && obs.refreshId ? obs.refreshId : String((obs && obs.roundAt) || 0));
  return parts.join('|');
}

function localDataSig(watermark = null) {
  const sessions = {};
  for (const sid of collectTargetSids()) {
    const s = sessionSnapshot(sid, watermark);
    sessions[sid || ''] = { ctx: s.ctx, ctxBreak: s.ctxBreak, speed: s.speed, wsRoot: s.wsRoot };
  }
  return JSON.stringify({ usage: lastUsage, sessions, quota: quotaCredSig(), dbErr: getLastDbError()?.message || null });
}

function refreshLocalMetrics(verbose = false) {
  const t0 = Date.now();
  const watermark = readUsageWatermark();
  try {
    lastUsage = fetchUsage(watermark);
    if (verbose) log(`usage fetched in ${Date.now() - t0}ms`);
  } catch (e) {
    log('usage query failed:', e.message);
  }
  // per-session ctx/speed flow through sessionSnapshot() at deliver time
  lastDbStamp = dbStamp();
  return watermark;
}

async function deliverDataToPages(prelistedPages = null, watermark = null) {
  lastQuotaCredSig = quotaCredSig();
  const pages = prelistedPages || mainRendererPages(await listTargets(attachedPort));
  for (const page of pages) {
    if (!injected.has(page.id)) continue;
    const sid = injected.get(page.id)?.sessionId || null;
    // omni + config snapshot ride every cycle: module-off deactivations and
    // daemon restarts must not leave the page on a stale enabled flag (P1)
    const seedLink = !(injected.get(page.id)?.linkTargetSet);
    const res = await withPage(page.webSocketDebuggerUrl, (c) => {
      const parts = [`window.__zprism.setData(${dataPayloadFor(sid, watermark)})`];
      parts.push(`window.__zprism.omni&&(${omniPushExpr(sid, seedLink)})`);
      parts.push(`window.__zprism&&(${configPushExpr()})`);
      return c.evalJson(`!${TEST_LEASE_EXPR}&&window.__zprism&&(${parts.join(',')})`);
    });
    if (res?.error) log(`data push ${page.id}:`, res.error);
  }
}

async function runQuotaRound(force, refreshId) {
  const startedAt = Date.now();
  quotaRound = { refreshId, startedAt, finishedAt: 0, disposition: 'inflight', sources: null };
  let quota = null;
  try {
    quota = await fetchQuota();
  } catch (e) {
    log('quota fetch failed:', e.message);
  }
  let reset = null;
  try {
    reset = await fetchResetStatus(force);
  } catch (e) {
    log('reset status fetch failed:', e.message);
  }
  // only a real observation refreshes a pool; a failed source keeps its last
  // good numbers with the time they were actually acquired
  if (quota) lastQuota = foldQuotaRound(lastQuota, quota, { refreshId });
  /* The reset card is account-scoped: a round that could not pin its owner
   * down, or whose owner differs from the previous round's, must not keep
   * showing the previous account's card — a failed reset fetch on its own
   * would otherwise preserve it across an account switch (吸收计划 §3.1). */
  if (quota && !quotaRoundKeepsResetCard(quota.obs)) lastReset = null;
  if (reset) lastReset = reset;
  lastQuotaFetchAt = Date.now();
  quotaRound = { ...classifyQuotaRound(lastQuota), refreshId, startedAt, finishedAt: Date.now() };
  log(`quota round ${refreshId}: ${quotaRound.disposition}`);
  return quotaRound;
}

function awaitQuotaRound(waitMs) {
  if (!quotaRoundPromise) return Promise.resolve({ ...quotaRound });
  return Promise.race([
    quotaRoundPromise,
    new Promise((resolve) => setTimeout(() => resolve({ ...quotaRound, pending: true }), waitMs)),
  ]);
}

/* Single remote quota/reset fetcher shared by startup warmup, the 60s
 * pushData cycle and the popover's manual/access refresh (force=true bypasses
 * the CFG.quotaMs gate and the reset TTL/backoff). Quotas are 5h/weekly
 * windows, so fetching every 5 min (CFG.quotaMs) instead of both a 60s
 * pushData pull and a parallel 5-min loop cuts outbound HTTPS from ~174/hr to
 * ~36/hr with zero visible staleness.
 *
 * Every caller shares one in-flight round: a manual click during a background
 * cycle joins that round and gets its id instead of opening a second burst.
 * `waitMs` bounds how long a caller may wait for it; a round that outlives the
 * wait reports "pending", never a fabricated failure. */
async function refreshRemoteQuota(force = false, opts = {}) {
  if (config.paused || suspended || quotaFetching) {
    if (!config.paused && !suspended && opts.waitMs) return awaitQuotaRound(opts.waitMs);
    return { ...quotaRound, disposition: config.paused || suspended ? 'paused' : 'inflight' };
  }
  const now = Date.now();
  if (!force && lastQuotaFetchAt > 0 && now - lastQuotaFetchAt < CFG.quotaMs) {
    return { ...quotaRound, disposition: 'cached' };
  }
  quotaFetching = true;
  quotaRoundPromise = runQuotaRound(force, `q${++quotaSeq}`)
    .finally(() => { quotaFetching = false; });
  return opts.waitMs ? await awaitQuotaRound(opts.waitMs) : await quotaRoundPromise;
}

async function pushData(pages) {
  if (!injected.size) return;
  await refreshRemoteQuota(false);
  const wm = refreshLocalMetrics(true);
  lastLocalSig = localDataSig(wm);
  lastLocalPush = Date.now();
  const rst = lastReset && lastReset.total > 0 ? String(lastReset.total) : '0';
  const ctxSummary = collectTargetSids().map((sid) => {
    const c = sessionSnapshot(sid, wm).ctx;
    const tag = !sid ? 'global' : sid === 'draft' ? 'draft' : sid.slice(5, 13);
    const val = c?.compacted ? 'cmp' : c && !c.empty ? Math.round(c.tokens / 1000) + 'K' : 'empty';
    return `${tag}=${val}`;
  }).join(',');
  log(`pushData: quota=${!!lastQuota} reset=${rst} usage=${!!lastUsage} ctx[${ctxSummary}] targets=${injected.size}`);
  await deliverDataToPages(pages, wm);
}

async function pushLocalData(pages) {
  if (!injected.size) return;
  const wm = refreshLocalMetrics(false);
  const sig = localDataSig(wm);
  if (sig === lastLocalSig) return; // WAL moved from streaming chat rows; model_usage unchanged
  lastLocalSig = sig;
  lastLocalPush = Date.now();
  log(`pushLocalData (db changed): usage=${!!lastUsage} targets=${injected.size}`);
  await deliverDataToPages(pages, wm);
}

/* ---- main loop ------------------------------------------------------------ */

let lastDataPush = 0;

/* A recently-written DevToolsActivePort normally means "the app just booted
 * with the flag; give it a moment". That reasoning only holds for the instance
 * that WROTE the file. Chromium does not delete DevToolsActivePort on exit
 * (measured on 4.1.2 win-arm64: the file survived a clean WM_ENDSESSION quit
 * with the old port still inside), so after the user quits and relaunches by
 * hand the stale file is still inside the window and the fresh unflagged
 * instance gets waved through in silence — live log: app gone 14:44:02, first
 * useful action 14:44:59, 57s of nothing while the user stares at an
 * uninstrumented window.
 *
 * Fix: a fresh file only shields an instance that is not NEWER than the file.
 * A newer process cannot be the one that wrote it (Chromium writes the file
 * during its own boot), so the flag cannot be in effect for it and the port
 * must be probed. Instance age comes from the platform start time (ps lstart /
 * CreationDate), best-effort: unknown age keeps the old tolerant behaviour.
 *
 * No tolerance window: `ps lstart` is second-truncated, which can only make a
 * live instance look OLDER (→ shielded → the old, safe behaviour), never
 * newer. Only a genuine re-launch lands on the unsafe side. */
async function portFileFresh(app) {
  let mtime;
  try { mtime = statSync(PORT_FILE).mtimeMs; } catch { return false; }
  if (Date.now() - mtime >= 60_000) return false;
  if (!app || !app.pid) return true;
  const startedAt = await pidStartMs(app.pid);
  if (!startedAt) return true;
  return startedAt <= mtime;
}

async function tick() {
  if (config.paused) { closeTargetWatcher(); syncSandboxThemeTimer(); return; }
  if (suspended) { closeTargetWatcher(); syncSandboxThemeTimer(); return; } // hard stop: no detection, no dialog, no relaunch
  const app = await detectAppCached();
  if (app === undefined) return; // census failed: state unknown, never "gone"
  if (!app) {
    if (injected.size || sandboxInjected.size) log('app gone; detaching');
    resetAttachedState();
    // LaunchServices launch: the app is briefly absent while `open` boots it.
    // Keep an in-flight relaunch's port deadline until it actually expires;
    // only a genuinely vanished app (no pending watch) clears it immediately.
    if (!watchPortUntil || Date.now() >= watchPortUntil) watchPortUntil = 0;
    cdpMissStreak = 0;
    lastSeenAppPid = null;
    confirmedCdp.clear(); // full scan says no managed instance is alive
    return;
  }
  if (app.pid !== lastSeenAppPid) { lastSeenAppPid = app.pid; cdpMissStreak = 0; }
  const port = await discoverPort();
  if (!port) {
    // no live CDP: relaunch boot-in-progress, fresh port file, or unflagged run
    if (Date.now() < graceUntil || await portFileFresh(app)) return;
    if (watchPortUntil) {
      // a relaunch we initiated: if the port never came alive, count the miss
      if (Date.now() < watchPortUntil) return;
      watchPortUntil = 0;
      recordRelaunchFail();
      return;
    }
    // a confirmed-flagged instance can only lose its endpoint by dying or a
    // genuine Chromium fault — neither is fixable by TERM+relaunch. Hold.
    if (await isConfirmedFlagged(app.pid)) {
      cdpMissStreak++;
      if (cdpMissStreak === 1 || cdpMissStreak % 20 === 0) {
        log(`flagged app ${app.pid}: CDP probe failing x${cdpMissStreak}; holding (relaunch cannot restore a same-process flag)`);
      }
      return;
    }
    // unconfirmed: still require several consecutive misses before condemning
    cdpMissStreak++;
    if (cdpMissStreak < CFG.cdpMissThreshold) return;
    await handleUnflaggedApp(app);
    return;
  }
  cdpMissStreak = 0;
  await confirmFlagged(app.pid); // endpoint answered → this instance is flagged, forever
  if (attachedPort !== port) { resetAttachedState(); attachedPort = port; }
  const targets = await listTargets(port);
  await cleanupAuxiliaryPages(targets, port);
  const pages = mainRendererPages(targets);
  if (!pages.length) return;
  if (customCssWatcher.poll()) {
    log(`custom.css: rev=${customCssWatcher.revision} (${customCssWatcher.enabled ? customCssWatcher.css.length + 'B' : 'off'})`);
  }
  const attach = await attachToPages(pages, port);
  if (config.mcpIframe !== 'off') {
    await syncSandboxesNow(targets);
    ensureTargetWatcher(port).catch(() => {});
  }
  if (injected.size) clearRelaunchFails();
  // settings ↔ config.json bridge: consume the card's outbox before the
  // data cycle so a fresh snapshot rides the same tick
  if (attach.cfgOutbox) await consumeConfigBridge(pages);
  const now = Date.now();
  if (now - lastDataPush >= CFG.dataPushMs) {
    lastDataPush = now;
    await pushData(pages);
  } else if (attach.sidChanged && injected.size) {
    // a UI session switch must re-target immediately, not wait for the WAL
    // gate or the 60s cycle (v0.11 session following, fallback channel)
    lastLocalPush = now;
    log('session switch detected; re-targeting data push');
    // usage rides the same payload but is only refreshed by pushData paths;
    // a switch landing inside the WAL min-interval would otherwise re-deliver
    // a stale lastUsage (fetchUsage is watermark-cached, so this is cheap)
    const wm = refreshLocalMetrics(false);
    await deliverDataToPages(pages, wm);
  } else if (injected.size && now - lastLocalPush >= CFG.localPushMinMs) {
    const stamp = dbStamp();
    /* A quota snapshot can expire while the database stays silent: freshness
     * and window validity are time-derived, so they get their own wake-up
     * instead of waiting for the next WAL write or the 60s cycle. No timer —
     * this rides the tick that already exists. */
    const credFlip = quotaCredSig() !== lastQuotaCredSig;
    if ((stamp > 0 && stamp !== lastDbStamp) || credFlip) {
      lastLocalPush = now;
      await pushLocalData(pages);
    }
  }
}

async function mainGate() {
  // Single-instance gate. The Windows watchdog restarts a crashed daemon
  // automatically now, and the logon task fires on top of a manual start after
  // a mid-session resume — two live daemons would double-inject (the 12-01
  // 02:52 incident shape). Exit 0 so the supervisor treats this as a clean,
  // deliberate exit and does not retry-spin.
  try {
    const pid = Number(readFileSync(DAEMON_PID_FILE, 'utf8').trim());
    if (pid && pid !== process.pid && isPidAlive(pid)) {
      // A recycled pid must never block a fresh daemon: only trust the guard
      // when the live process still looks like our daemon. Windows can check
      // the cmdline; elsewhere the pid file lives in our own state dir and a
      // signal-0 hit there is trusted (same rule the uninstall scripts use).
      let ours = true;
      if (process.platform === 'win32') {
        ours = false; // prove it: the census must name daemon.mjs
        try {
          const spec = windowsProcessListCommand();
          const raw = (await pexec(spec.command, spec.args, { encoding: 'utf8', timeout: 15_000 })).stdout;
          const row = parseWindowsProcessList(raw).find((r) => r.pid === pid);
          ours = Boolean(row && /daemon\.mjs/.test(row.cmdline));
        } catch { ours = true; } // census failed: keep the conservative gate
      }
      if (ours) {
        log(`another daemon is already running (pid ${pid}); exiting`);
        process.exit(0);
      }
      log(`pid ${pid} holds a stale daemon.pid (not a daemon); taking over`);
    }
  } catch { /* no pid file or unreadable: first boot, nothing to gate on */ }
  try { unlinkSync(DAEMON_STOP_FILE); } catch {}
}

function main() {
  mainGate()
    .catch((e) => log('startup gate failed (continuing):', e.message))
    .finally(() => mainAfterGate());
}

function mainAfterGate() {
  log(`zcode-prism daemon start (pid ${process.pid}, platform=${process.platform})`);
  log(`app=${CFG.appPath} sessionDir=${CFG.sessionDir} noRelaunch=${CFG.noRelaunch} paused=${config.paused}`);
  if (config.contextCapacity) setCapacityOverride(config.contextCapacity);
  applyGenFresh();
  if (config.omniModule === 'off') log('omni gateway disabled (omniModule=off)');
  syncOmniModule().catch((e) => log('omni gateway boot failed:', e.message));
  mkdirSync(CFG.stateDir, { recursive: true });
  atomicWriteFile(DAEMON_PID_FILE, String(process.pid));
  const removePidFile = () => { try { unlinkSync(DAEMON_PID_FILE); } catch {} };
  process.on('exit', removePidFile);
  // serial ticks: a slow probe or instance scan must never overlap the next
  // tick (two ticks deciding concurrently was the double-inject signature of
  // the 12-01 02:52 incident, and overlapping probes starved each other into
  // false timeouts).
  setInterval(() => {
    if (ticking) return;
    ticking = true;
    tick().catch((e) => log('tick error:', e.message)).finally(() => { ticking = false; });
  }, CFG.pollMs);
  refreshRemoteQuota(true); // warm quota/reset once at startup; pushData refreshes every CFG.quotaMs
  process.on('SIGTERM', () => { removePidFile(); closeTargetWatcher(); closeUsageDb(); log('SIGTERM; bye'); process.exit(0); });
  process.on('SIGINT', () => { removePidFile(); closeTargetWatcher(); closeUsageDb(); log('SIGINT; bye'); process.exit(0); });
}

main();
