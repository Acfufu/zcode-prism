/* ZCode Prism payload — injected via CDP into the app renderer.
 * Idempotent: safe to evaluate repeatedly and on every new document.
 * Mounts: theme engine (CSS custom-property presets, chosen per light/dark
 * scope so a system appearance switch flips between presets), quota/usage
 * HUD (draggable, rows link to the official usage console, settings panel),
 * an optical context "vial" (WebGL2 glass/water renderer over a small
 * shallow-water physics idle, settle-sleep discipline, CSS fallback) docked
 * next to the composer, an effort row that
 * bridges the host's native thought-effort slider (read from the model
 * trigger's aria, set via the React-controlled range input), the omni
 * activation layer (bare URL/path highlighting via the CSS Custom Highlight
 * API + right-click actions + floating workbench panel fed by the daemon's
 * local streaming gateway), thought subtitles (live translated captions for
 * the host's streaming-only reasoning ticker, engines run daemon-side via
 * the gateway's POST /api/translate), and the window.__zprism control API.
 * No external deps.
 */
;/* deferred-boot wrapper: persist-scripts evaluate at document start, where
 * documentElement (let alone body) doesn't exist yet — the top-level theme
 * observer used to die on first observe and the whole payload silently never
 * mounted from its own persist-script registration (the daemon's 3s poll
 * live-eval masked it for years; tech-debt #6 replay). Defer the entire
 * payload to DOMContentLoaded on loading documents; live evals (daemon
 * upgrades, tests) land on a ready document and run immediately. */
;(function () {
var zpBootMain = function () {
  var zpWinKind = '';
  try {
    zpWinKind = (new URLSearchParams((window.location && window.location.search) || '').get('windowKind') || '').trim().toLowerCase();
  } catch (e) {}
  if ((zpWinKind && zpWinKind !== 'main' && zpWinKind !== 'workspace') ||
      /^#\/?update-status\b/i.test((window.location && window.location.hash) || '')) {
    return;
  }
  var PRISM_VERSION = '0.18.0';
  var PRISM_HASH = '';
  /* generation counter: every full boot increments it; listeners capture
   * their generation and go inert when a newer boot exists. Version sentinels
   * only separate releases — two same-version closures (daemon tick racing a
   * manual/test boot) would otherwise BOTH stay live and double-act. ZP_GEN
   * is assigned in zpStart (mount time), not at eval time: same-document
   * persist-scripts of two generations both finish their top level before
   * either mounts, and a top-level bump would mute the first one's mount. */
  var ZP_GEN = null;
