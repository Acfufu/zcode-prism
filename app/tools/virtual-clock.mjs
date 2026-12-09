/**
 * Shared browser-side virtual clock for headless suites.
 *
 * Quota freshness, refresh cooldowns and subtitle backoff windows are all
 * derived from `Date.now()`, so asserting them with real time means either
 * multi-minute waits or `sleep`s that only prove the assertion has not fired
 * yet. This seam offsets `Date.now()` inside the page instead: payload code
 * stays untouched, rare states (two cycles stale, cooldown still running)
 * become reachable in one evaluation, and `virtualClockAdvance` crosses a
 * boundary without racing a timer.
 *
 * Only `Date.now()` is offset — `performance.now()` and rAF stay real, so
 * frame-cost and animation assertions must not rely on this seam.
 *
 * Every installer restores in `finally` and asserts it with
 * `virtualClockClean()`, so a leaked clock cannot colour the next assertion.
 */
const num = (v) => (Number.isFinite(v) ? v : 0);

/** Source that injects a `Date.now` offset. Installing twice without
 *  restoring would stack wrappers and double the offset, so this throws. */
export function virtualClock(offsetMs = 0) {
  return `(function (off) {
  if (window.__zpRealNow) throw new Error('virtual clock already installed — restore it first');
  var d = Date, f = d.now;
  if (typeof f !== 'function') throw new Error('page has no Date.now to offset');
  window.__zpRealNow = f;
  window.__zpOff = off;
  d.now = function () { return f.call(d) + (window.__zpOff || 0); };
})(${num(offsetMs)});`;
}

/** Moves the injected clock by a delta rather than re-pinning a literal, so a
 *  test reads as "time passed". */
export function virtualClockAdvance(deltaMs) {
  return `(function () { window.__zpOff = (window.__zpOff || 0) + (${num(deltaMs)}); })();`;
}

export function virtualClockRestore() {
  return `(function () {
  if (window.__zpRealNow) { Date.now = window.__zpRealNow; delete window.__zpRealNow; }
  delete window.__zpOff;
})();`;
}

/** `{ injected, offset, delta, max }` — `injected: false` means the page tells
 *  the truth again. The real shift is measured by **bracketing** it between two
 *  native reads (`delta` = low edge, `max` = high edge) instead of comparing one
 *  read to the requested offset: `delta` alone is taken *after* the shifted read,
 *  so whenever the two straddle a millisecond boundary it lands one short. The
 *  wrapper was correct and the exact-equality assertion still went red on the
 *  `windows-fast` runner (`third-party-provider`, run `48315274695`, 2026-12-09) —
 *  assert through `virtualClockHolds()`, never `probe.delta === N`. */
export function virtualClockClean() {
  return `(function () {
  var off = Number(window.__zpOff || 0);
  if (typeof window.__zpRealNow !== 'function') return { injected: false, offset: off, delta: 0, max: 0 };
  var before = window.__zpRealNow();
  var shifted = Date.now();
  var after = window.__zpRealNow();
  return { injected: true, offset: off, delta: shifted - after, max: shifted - before };
})();`;
}

/** How far apart the two native reads may drift and still prove a tight bracket.
 *  All three calls sit in one synchronous IIFE, so real work between them is
 *  sub-millisecond; the bound only has to stay far below the smallest offset the
 *  suites use (6s), while catching a probe whose bracket is too loose to mean
 *  anything. */
export const VIRTUAL_CLOCK_SPREAD_MS = 1_000;

/** True only when the page's `Date.now` is really running `offsetMs` ahead: the
 *  knob says so, the measured bracket contains it (a leftover `__zpOff` that never
 *  reached `Date.now` has `max ≈ 0`, a doubled wrapper has `delta ≈ 2 × offsetMs`),
 *  and the bracket is tight. */
export function virtualClockHolds(probe, offsetMs = 0) {
  const want = num(offsetMs);
  if (!probe || probe.injected !== true) return false;
  if (probe.offset !== want) return false;
  if (probe.delta > want || probe.max < want) return false;
  return probe.max - probe.delta <= VIRTUAL_CLOCK_SPREAD_MS;
}

/** True only when no clock is left behind: wrapper gone **and** the offset knob
 *  gone, so a section that restores `Date.now` but leaks `window.__zpOff` cannot
 *  read as clean to the next `virtualClock()` (which would refuse to install). */
export function virtualClockRestored(probe) {
  return Boolean(probe) && probe.injected === false && probe.offset === 0 && probe.delta === 0;
}
