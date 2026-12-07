// config-bridge.mjs — pure validation/normalization for the settings-card ↔
// config.json bridge (P1 of docs/absorption-plan-obsidian-prism-settings.md).
//
// The renderer card enqueues patches into localStorage (`__zprism-cfg-outbox`);
// the daemon validates them here, merges them into config.json (never a whole
// overwrite — unknown keys, `_comment` and hand edits survive), applies the
// change in place, and acknowledges via `__zprism-cfg-ack`. This module holds
// the WHITELIST and the value domain so both sides can be tested offline:
// Node suites import it directly; the page mirrors the same documented domain
// in 19c-settings-schema.js (the daemon side stays the hard gate).
//
// NOT bridged (deliberately): `paused` (prismctl owns it — it rides the
// pushed snapshot read-only), `theme`, `peakBadgeRules`, `contextCapacity`,
// `linkTarget` (demoted to a first-run seed — the page owns it after that),
// `_comment`.

export const CFG_OUTBOX_KEY = '__zprism-cfg-outbox';
export const CFG_ACK_KEY = '__zprism-cfg-ack';
// one consumption cycle processes at most this many entries; anything beyond
// stays queued for the next tick so a runaway producer cannot stall the daemon
export const CFG_OUTBOX_MAX_BATCH = 16;
export const CFG_OUTBOX_MAX_ENTRIES = 32; // ring cap the page-side writer also applies
export const CFG_PATCH_MAX_KEYS = 16; // per-entry patch breadth cap

const FORBIDDEN_KEY_RE = /__proto__|constructor|prototype/;
const SECRET_KEY_RE = /apikey|secret|token|password/i;
const MODEL_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

function normalizeOnOff(dflt) {
  return (v) => {
    if (v === 'on' || v === true || v === 1 || v === '1' || v === 'true') return 'on';
    if (v === 'off' || v === false || v === 0 || v === '0' || v === 'false') return 'off';
    return dflt;
  };
}

/* null = engine default (glm-5.3-flash, translate.mjs); otherwise a coding
 * plan model id. '' and null mean "default"; anything outside the model-id
 * charset falls back to the default rather than being rejected — the card
 * only ever emits legal values, so illegal input here is hand-edited
 * localStorage and the safe landing is the documented default. */
function normalizeModelId(v) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || !MODEL_ID_RE.test(s)) return null;
  return s;
}

/* lane/dashboard "generating" freshness window in seconds. The card only
 * emits the three documented steps (30/90/180); other legal numbers land on
 * the nearest step (ties snap UP so a hand-edited value never extinguishes a
 * working lane early), and non-numeric shapes fall back to the default. */
const GEN_FRESH_STEPS = [30, 90, 180];
function normalizeGenFresh(v) {
  const isNum = typeof v === 'number'
    ? Number.isFinite(v)
    : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));
  if (!isNum) return 90;
  const n = Number(v);
  let best = GEN_FRESH_STEPS[0];
  for (const s of GEN_FRESH_STEPS) {
    if (Math.abs(n - s) <= Math.abs(n - best)) best = s; // <=: ties snap up
  }
  return best;
}

/* HUD panel width in px (renderer-only layout, never a payload-module toggle).
 * The card's stepper walks the documented 10px stops, but the domain is
 * continuous: a hand-edited 295 is a legitimate width, not a mis-typed step,
 * so out-of-range shapes clamp instead of snapping to a stop. */
export const HUD_WIDTH = { def: 280, min: 240, max: 360, step: 10 };
function normalizeHudWidth(v) {
  const isNum = typeof v === 'number'
    ? Number.isFinite(v)
    : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));
  if (!isNum) return HUD_WIDTH.def;
  return Math.min(HUD_WIDTH.max, Math.max(HUD_WIDTH.min, Math.round(Number(v))));
}

/* the nine config.json keys exposed on the settings card */
export const CFG_BRIDGE_SPECS = [
  { key: 'omniModule', def: 'on', normalize: normalizeOnOff('on') },
  { key: 'mcpIframe', def: 'on', normalize: normalizeOnOff('on') },
  { key: 'peakBadge', def: 'on', normalize: normalizeOnOff('on') },
  { key: 'customCss', def: 'off', normalize: normalizeOnOff('off') },
  { key: 'unreadBadge', def: 'on', normalize: normalizeOnOff('on') },
  { key: 'quotaRefresh', def: 'on', normalize: normalizeOnOff('on') },
  { key: 'genFreshSeconds', def: 90, normalize: normalizeGenFresh },
  { key: 'thoughtModel', def: null, normalize: normalizeModelId },
  { key: 'hudWidth', def: HUD_WIDTH.def, normalize: normalizeHudWidth },
];

const SPEC_BY_KEY = new Map(CFG_BRIDGE_SPECS.map((s) => [s.key, s]));

/* normalize a single patch value; unknown keys report { known: false } */
export function normalizeBridgeValue(key, v) {
  const spec = SPEC_BY_KEY.get(key);
  if (!spec) return { known: false };
  if (SECRET_KEY_RE.test(key)) return { known: false, secret: true };
  return { known: true, value: spec.normalize(v), def: spec.def };
}

/* validate one outbox patch: whitelisted keys normalized, everything else
 * (unknown / forbidden / secret-shaped) dropped and reported */
export function normalizeBridgePatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, reason: 'shape', values: {}, dropped: [] };
  }
  const values = {};
  const dropped = [];
  const keys = Object.keys(patch).slice(0, CFG_PATCH_MAX_KEYS);
  for (const k of keys) {
    if (FORBIDDEN_KEY_RE.test(k)) { dropped.push(k); continue; }
    const r = normalizeBridgeValue(k, patch[k]);
    if (!r.known) { dropped.push(k); continue; }
    values[k] = r.value;
  }
  return { ok: Object.keys(values).length > 0, reason: Object.keys(values).length ? null : 'no-legal-key', values, dropped };
}

/* parse a raw localStorage outbox payload into sanitized entries:
 * [{ id, patch }] — malformed entries come back with patch = null so the
 * daemon can acknowledge them as failures instead of silently dropping */
export function parseOutboxBatch(raw) {
  let arr = null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) arr = parsed;
  } catch {}
  if (!arr) return { ok: false, entries: [] };
  const entries = arr.slice(0, CFG_OUTBOX_MAX_BATCH).map((e, i) => {
    const patch = e && typeof e === 'object' && !Array.isArray(e)
      && e.patch && typeof e.patch === 'object' && !Array.isArray(e.patch)
      ? e.patch : null;
    const id = e && typeof e === 'object' && typeof e.id === 'string' && e.id
      ? e.id.slice(0, 64) : `entry-${i}`;
    return { id, patch };
  });
  return { ok: true, entries };
}

/* the snapshot the daemon pushes to the page (normalized from live config).
 * `paused` and `draftCapacity` ride along as READ-ONLY informational flags
 * (never accepted in a patch — the whitelist above stays the write gate):
 * the vial popover hides its manual-refresh button while paused, and the
 * draft-card enrichment keeps its capacity write-back off when
 * draftCapacity === 'off' (independent switch for the empty-vial ticks). */
export function pickBridgeSnapshot(configLike) {
  const snap = {};
  for (const s of CFG_BRIDGE_SPECS) {
    const v = configLike && typeof configLike === 'object' ? configLike[s.key] : undefined;
    snap[s.key] = s.normalize(v === undefined ? s.def : v);
  }
  snap.paused = configLike && typeof configLike === 'object' ? configLike.paused === true : false;
  snap.draftCapacity = configLike && typeof configLike === 'object' && configLike.draftCapacity === 'off' ? 'off' : 'on';
  return snap;
}
