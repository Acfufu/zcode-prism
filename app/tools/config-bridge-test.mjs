#!/usr/bin/env node
// config-bridge-test.mjs — P1 settings ↔ config.json bridge validator (pure
// Node, zero I/O): whitelist membership, per-key legal/illegal/alias
// normalization, forbidden & secret-shaped key dropping, outbox entry
// sanitization (batch cap, malformed entries, id coercion) and the snapshot
// picker. The daemon side of the bridge imports app/config-bridge.mjs; the
// page-side mirror is pinned separately by settings-center-test.mjs.
// Usage: node app/tools/config-bridge-test.mjs
import {
  CFG_BRIDGE_SPECS,
  CFG_OUTBOX_MAX_BATCH,
  HUD_WIDTH,
  normalizeBridgeValue,
  normalizeBridgePatch,
  parseOutboxBatch,
  pickBridgeSnapshot,
} from '../config-bridge.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log('config-bridge validator (pure Node):');

/* ---- 1. whitelist shape ------------------------------------------------ */
console.log('1. whitelist shape:');
{
  ok(
    eq(CFG_BRIDGE_SPECS.map((s) => s.key),
      ['omniModule', 'mcpIframe', 'peakBadge', 'customCss', 'unreadBadge', 'quotaRefresh', 'genFreshSeconds', 'thoughtModel', 'hudWidth']),
    'exactly the nine bridged config keys, in schema order',
    CFG_BRIDGE_SPECS.map((s) => s.key),
  );
  const defs = Object.fromEntries(CFG_BRIDGE_SPECS.map((s) => [s.key, s.def]));
  ok(
    eq(defs, { omniModule: 'on', mcpIframe: 'on', peakBadge: 'on', customCss: 'off', unreadBadge: 'on', quotaRefresh: 'on', genFreshSeconds: 90, thoughtModel: null, hudWidth: 280 }),
    'defaults mirror config.default.json (customCss=off, quotaRefresh=on, genFreshSeconds=90, thoughtModel=null, hudWidth=280)',
    defs,
  );
  ok(
    normalizeBridgeValue('paused', false).known === false &&
    normalizeBridgeValue('theme', 'prism').known === false &&
    normalizeBridgeValue('linkTarget', 'panel').known === false &&
    normalizeBridgeValue('contextCapacity', 1).known === false &&
    normalizeBridgeValue('peakBadgeRules', {}).known === false &&
    normalizeBridgeValue('_comment', 'x').known === false,
    'non-bridged keys (paused/theme/linkTarget/contextCapacity/peakBadgeRules/_comment) stay outside the whitelist',
  );
}

/* ---- 2. on/off keys: legal / illegal / alias --------------------------- */
console.log('2. on/off keys (legal, illegal, aliases):');
{
  const legal = ['on', 'off'];
  const aliasesOn = [true, 1, '1', 'true'];
  const aliasesOff = [false, 0, '0', 'false'];
  const illegal = ['ON', 'enabled', 'maybe', '', null, undefined, [], {}, 2, -1];
  let allOk = true;
  const detail = {};
  for (const spec of CFG_BRIDGE_SPECS.filter((s) => typeof s.def === 'string')) {
    for (const v of legal) if (spec.normalize(v) !== v) { allOk = false; detail[spec.key] = v; }
    for (const v of aliasesOn) if (spec.normalize(v) !== 'on') { allOk = false; detail[spec.key] = v; }
    for (const v of aliasesOff) if (spec.normalize(v) !== 'off') { allOk = false; detail[spec.key] = v; }
    for (const v of illegal) if (spec.normalize(v) !== spec.def) { allOk = false; detail[spec.key] = JSON.stringify(v); }
  }
  ok(allOk, 'every on/off key: canonical pass-through, aliases fold, illegal → per-key default', detail);
}

/* ---- 2b. genFreshSeconds (numeric step domain) -------------------------- */
console.log('2b. genFreshSeconds (numeric step domain):');
{
  const s = CFG_BRIDGE_SPECS.find((x) => x.key === 'genFreshSeconds');
  ok(
    s.normalize(30) === 30 && s.normalize(90) === 90 && s.normalize(180) === 180 &&
    s.normalize('90') === 90 && s.normalize('180.0') === 180,
    'canonical steps (and numeric strings) pass through as integers',
    [30, 90, 180, '90', '180.0'].map((v) => s.normalize(v)),
  );
  ok(
    s.normalize(45) === 30 && s.normalize(60) === 90 && s.normalize(120) === 90 && s.normalize(200) === 180,
    'off-step values snap to the nearest documented step (45→30, 60→90, 120→90, 200→180)',
    [45, 60, 120, 200].map((v) => s.normalize(v)),
  );
  ok(
    s.normalize('abc') === 90 && s.normalize(null) === 90 && s.normalize(undefined) === 90 &&
    s.normalize([]) === 90 && s.normalize({}) === 90,
    'illegal shapes fall back to the 90s default',
    ['abc', null, undefined, [], {}].map((v) => s.normalize(v)),
  );
}

/* ---- 2c. hudWidth (numeric clamp domain + 12 条目末值胜出) -------------- */
console.log('2c. hudWidth (numeric clamp domain):');
{
  const s = CFG_BRIDGE_SPECS.find((x) => x.key === 'hudWidth');
  ok(
    s.normalize(240) === 240 && s.normalize(280) === 280 && s.normalize(360) === 360 &&
    s.normalize('300') === 300 && s.normalize('250.0') === 250,
    'canonical widths (and numeric strings) pass through as integers',
    [240, 280, 360, '300', '250.0'].map((v) => s.normalize(v)),
  );
  ok(
    s.normalize(239) === 240 && s.normalize(361) === 360 && s.normalize(4000) === 360 && s.normalize(0) === 240,
    'out-of-range numbers clamp into 240–360 instead of escaping the domain',
    [239, 361, 4000, 0].map((v) => s.normalize(v)),
  );
  ok(
    s.normalize(295) === 295 && s.normalize(286) === 286,
    'an in-range hand edit stays put (clamp, never snap to a 10px stop)',
    [295, 286].map((v) => s.normalize(v)),
  );
  ok(
    s.normalize('abc') === 280 && s.normalize('') === 280 && s.normalize('  ') === 280 &&
    s.normalize(null) === 280 && s.normalize(undefined) === 280 && s.normalize([]) === 280 &&
    s.normalize({}) === 280 && s.normalize(NaN) === 280 && s.normalize(Infinity) === 280,
    'illegal shapes fall back to the 280px default',
    ['abc', '', '  ', null, undefined, [], {}, NaN, Infinity].map((v) => s.normalize(v)),
  );
  ok(
    HUD_WIDTH.min === 240 && HUD_WIDTH.max === 360 && HUD_WIDTH.step === 10 && HUD_WIDTH.def === 280,
    'the exported domain is 240–360 / step 10 / default 280 (the card row mirrors it)',
    HUD_WIDTH,
  );

  /* the stepper has no debouncing: 12 clicks are 12 outbox entries, and the
   * daemon (app/daemon.mjs consumeConfigBridge) folds the batch with
   * Object.assign in array order before ONE atomic write → last value wins.
   * The fold is exercised with the real normalizers here; the ordered-fold /
   * single-write shape of the daemon loop is pinned statically so that a
   * rewrite to "first wins" (or a write per entry) turns this red. */
  const stops = Array.from({ length: 12 }, (_, i) => HUD_WIDTH.min + i * HUD_WIDTH.step);
  const parsed = parseOutboxBatch(JSON.stringify(stops.map((v, i) => ({ id: `c${i}`, patch: { hudWidth: v }, at: i }))));
  const merged = {};
  for (const e of parsed.entries) Object.assign(merged, normalizeBridgePatch(e.patch).values);
  const daemonSrc = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
  const fold = (daemonSrc.match(/async function consumeConfigBridge\([\s\S]*?\n\}/) || [''])[0];
  ok(
    parsed.entries.length === 12 && parsed.entries.length <= CFG_OUTBOX_MAX_BATCH &&
    stops.every((v, i) => parsed.entries[i].id === `c${i}`) &&
    merged.hudWidth === stops[stops.length - 1],
    '12 batched hudWidth patches fold to the LAST value (350), none dropped under the batch cap',
    { count: parsed.entries.length, merged },
  );
  ok(
    fold.includes('for (const e of entries)') &&
    fold.includes('Object.assign(merged, norm.values)') &&
    (fold.match(/atomicWriteFile\(/g) || []).length === 1,
    'daemon folds in entry order and writes config.json exactly once per tick (no per-click write)',
    fold ? fold.split('\n').filter((l) => /Object\.assign|atomicWriteFile|for \(const e/.test(l)) : 'consumeConfigBridge not found',
  );
}

/* ---- 3. thoughtModel ---------------------------------------------------- */
console.log('3. thoughtModel (null default, model-id domain):');
{
  const s = CFG_BRIDGE_SPECS.find((x) => x.key === 'thoughtModel');
  ok(
    s.normalize(null) === null && s.normalize('') === null && s.normalize(undefined) === null,
    'null / empty / undefined → null (engine default glm-5.3-flash)',
  );
  ok(
    s.normalize('glm-5.3-flash') === 'glm-5.3-flash' &&
    s.normalize(' glm-5.4 ') === 'glm-5.4' &&
    s.normalize('GLM-5.3-FlashX') === 'GLM-5.3-FlashX',
    'legal model ids pass through (trim; case preserved for host-registry ids)',
  );
  ok(
    s.normalize('has space') === null && s.normalize('a/b') === null && s.normalize('x'.repeat(65)) === null &&
    s.normalize(123) === null && s.normalize({ m: 1 }) === null,
    'illegal shapes (spaces, slashes, >64, non-string) fall back to null',
  );
}

/* ---- 4. patch normalization -------------------------------------------- */
console.log('4. patch normalization (unknown / forbidden / secret keys):');
{
  const good = normalizeBridgePatch({ omniModule: 'off', peakBadge: true, thoughtModel: 'glm-5.3' });
  ok(
    good.ok === true && eq(good.values, { omniModule: 'off', peakBadge: 'on', thoughtModel: 'glm-5.3' }) &&
    eq(good.dropped, []),
    'legal mixed patch normalizes (boolean alias folded) with nothing dropped',
    good,
  );
  // JSON.parse (not an object literal — `__proto__:` there sets the prototype)
  // is how hostile outbox entries arrive: it defines __proto__ as an OWN key
  const mixed = normalizeBridgePatch(JSON.parse(
    '{"omniModule":"off","paused":false,"theme":"x","__proto__":{"x":1},"constructor":{},"apiKey":"k","apiKey2":"k"}',
  ));
  ok(
    mixed.ok === true && eq(mixed.values, { omniModule: 'off' }) &&
    eq(mixed.dropped.sort(), ['__proto__', 'apiKey', 'apiKey2', 'constructor', 'paused', 'theme'].sort()),
    'unknown / prototype-polluting / secret-shaped keys are dropped, legal ones still applied',
    mixed,
  );
  const empty = normalizeBridgePatch({ junk: 1, paused: true });
  ok(
    empty.ok === false && empty.reason === 'no-legal-key' && eq(empty.values, {}),
    'patch with zero legal keys reports no-legal-key',
    empty,
  );
  const shape = normalizeBridgePatch('not-an-object');
  const arr = normalizeBridgePatch(['omniModule']);
  const nul = normalizeBridgePatch(null);
  ok(
    shape.ok === false && shape.reason === 'shape' && arr.ok === false && nul.ok === false,
    'string / array / null patches rejected as shape errors',
    { shape: shape.reason, arr: arr.ok, nul: nul.ok },
  );
}

/* ---- 5. outbox batch parsing ------------------------------------------- */
console.log('5. outbox batch parsing (cap, malformed entries, id coercion):');
{
  const good = parseOutboxBatch(JSON.stringify([
    { id: 'c1', patch: { omniModule: 'off' }, at: 1 },
    { id: 'c2', patch: { peakBadge: 'off' }, at: 2 },
  ]));
  ok(
    good.ok === true && good.entries.length === 2 &&
    good.entries[0].id === 'c1' && eq(good.entries[0].patch, { omniModule: 'off' }),
    'well-formed batch passes through with ids and patches intact',
    good,
  );
  const mixed = parseOutboxBatch(JSON.stringify([
    { id: 'ok1', patch: { unreadBadge: 'off' } },
    { id: 'bad1', patch: 'nope' },
    'totally-not-an-object',
    { patch: null },
    { id: 'ok2', patch: {} },
  ]));
  ok(
    mixed.ok === true && mixed.entries.length === 5 &&
    mixed.entries[0].patch && mixed.entries[1].patch === null &&
    mixed.entries[2].patch === null && mixed.entries[3].patch === null &&
    mixed.entries[4].patch !== null && mixed.entries[4].patch.deep === undefined,
    'malformed entries surface as patch=null (daemon acks a failure) without poisoning legal ones',
    mixed.entries.map((e) => e.patch === null ? null : 'patched'),
  );
  const idless = parseOutboxBatch(JSON.stringify([{ patch: { omniModule: 'on' } }, {}, 'x']));
  ok(
    idless.entries[0].id === 'entry-0' && idless.entries[1].id === 'entry-1' && idless.entries[2].id === 'entry-2',
    'entries without an id get deterministic positional ids (ack still routable)',
    idless.entries.map((e) => e.id),
  );
  const longId = parseOutboxBatch(JSON.stringify([{ id: 'x'.repeat(80), patch: { omniModule: 'on' } }]));
  ok(longId.entries[0].id.length === 64, 'over-long ids are truncated to 64 chars', longId.entries[0].id.length);
  const many = parseOutboxBatch(JSON.stringify(Array.from({ length: 40 }, (_, i) => ({ id: `e${i}`, patch: { omniModule: 'on' } }))));
  ok(
    many.ok === true && many.entries.length === CFG_OUTBOX_MAX_BATCH && many.entries[CFG_OUTBOX_MAX_BATCH - 1].id === `e${CFG_OUTBOX_MAX_BATCH - 1}`,
    'batch cap: only the first N entries per consumption tick (rest wait for the next)',
    many.entries.length,
  );
  const bad = parseOutboxBatch('not json');
  const arrRoot = parseOutboxBatch('{"a":1}');
  ok(bad.ok === false && arrRoot.ok === false, 'non-JSON / non-array outbox payloads rejected wholesale', { bad: bad.ok, arrRoot: arrRoot.ok });
}

/* ---- 6. snapshot picker ------------------------------------------------- */
console.log('6. snapshot picker (live config → normalized page snapshot):');
{
  const snap = pickBridgeSnapshot({
    omniModule: 'on', mcpIframe: true, peakBadge: 0, customCss: 'off',
    unreadBadge: 'false', thoughtModel: 'glm-5.3', paused: true, theme: 'prism',
    linkTarget: 'panel', _comment: { x: 1 }, contextCapacity: { g: 1 }, draftCapacity: 'off',
  });
  ok(
    eq(snap, { omniModule: 'on', mcpIframe: 'on', peakBadge: 'off', customCss: 'off', unreadBadge: 'off', quotaRefresh: 'on', genFreshSeconds: 90, thoughtModel: 'glm-5.3', hudWidth: 280, paused: true, draftCapacity: 'off' }),
    'snapshot carries the nine bridge keys + read-only paused/draftCapacity flags, aliases normalized, other non-bridge keys excluded',
    snap,
  );
  const empty = pickBridgeSnapshot({});
  const nul = pickBridgeSnapshot(null);
  ok(
    eq(empty, { omniModule: 'on', mcpIframe: 'on', peakBadge: 'on', customCss: 'off', unreadBadge: 'on', quotaRefresh: 'on', genFreshSeconds: 90, thoughtModel: null, hudWidth: 280, paused: false, draftCapacity: 'on' }) && eq(nul, empty),
    'missing keys / null config fall back to the factory snapshot',
    empty,
  );
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
