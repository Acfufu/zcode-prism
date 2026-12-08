// boot-stamp.mjs — the live-suite twin of daemon.mjs's PRISM_HASH / SANDBOX_HASH slots.
//
// The daemon injects `boot.js` with `var PRISM_HASH = ''` rewritten to the
// sha256 prefix of the bundle. A live suite that eval()s the raw bundle
// instead leaves `__zprism.hash === null`, so the running daemon sees a
// generation mismatch and re-mounts the payload on every tick (observed
// 2026-12-08: one re-injection every 3-12s, wiping suite fixtures mid-run and
// tripping the generation pin in uitest-v21/v22). Stamp before you eval.
// The sandbox channel has the identical contract (`SANDBOX_HASH`), so it gets
// the identical helper.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const HASH_ANCHOR = "var PRISM_HASH = '';";
export const SANDBOX_HASH_ANCHOR = "var SANDBOX_HASH = '';";

export function bootHash(src) {
  return createHash('sha256').update(src, 'utf8').digest('hex').slice(0, 16);
}

function stamp(src, anchor, name) {
  if (!src.includes(anchor)) throw new Error(`${name}: hash slot ${anchor} not found (bundle drifted?)`);
  return src.replace(anchor, anchor.replace("''", `'${bootHash(src)}'`));
}

export function stampBoot(src) {
  return stamp(src, HASH_ANCHOR, 'boot');
}

export function stampSandbox(src) {
  return stamp(src, SANDBOX_HASH_ANCHOR, 'sandbox');
}

export function readStampedBoot(path) {
  return stampBoot(readFileSync(path, 'utf8'));
}

export function readStampedSandbox(path) {
  return stampSandbox(readFileSync(path, 'utf8'));
}
