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

/** `{ injected, offset, delta }` — `injected: false` means the page tells the
 *  truth again; `delta` is what the wrapper really shifts by, so a leftover
 *  `__zpOff` variable that never reached `Date.now` cannot read as installed. */
export function virtualClockClean() {
  return `(function () {
  var on = typeof window.__zpRealNow === 'function';
  return { injected: on,
           offset: Number(window.__zpOff || 0),
           delta: on ? (Date.now() - window.__zpRealNow()) : 0 };
})();`;
}
