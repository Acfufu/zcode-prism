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
  var PRISM_VERSION = '0.26.0';
  var PRISM_HASH = '';
  /* generation counter: every full boot increments it; listeners capture
   * their generation and go inert when a newer boot exists. Version sentinels
   * only separate releases — two same-version closures (daemon tick racing a
   * manual/test boot) would otherwise BOTH stay live and double-act. ZP_GEN
   * is assigned in zpStart (mount time), not at eval time: same-document
   * persist-scripts of two generations both finish their top level before
   * either mounts, and a top-level bump would mute the first one's mount. */
  var ZP_GEN = null;
  function zpStale() {
    return window.__zpGen !== ZP_GEN;
  }
  /* Names the module whose resources are being registered right now ('' = the
   * generation itself); see the capability seam below. */
  var zpModScope = '';
  /* Generation-scoped resource registry (v0.13.1): every interval, observer,
   * document/window listener and pending frame registered by this generation
   * registers a disposer here. zpSweepStale() and daemon UNMOUNT_SNIPPET call
   * window.__zpCleanup() on hot upgrade or unmount so old generations release
   * 100% of their timers/observers/listeners instead of accumulating inert
   * callbacks across upgrades. Callbacks still keep zpStale() as defense in
   * depth. */
  var zpDisposers = [];
  /* Resources registered while zpModScope names a module land in that module's
   * bucket too, so zpReleaseModule() can undo a half-finished mount. Entries are
   * shared object references, never copies: a resource released early is marked
   * done and the generation sweep skips it instead of disposing twice. */
  var zpModDisp = {};
  function zpAddDisposer(fn) {
    if (typeof fn !== 'function') return;
    var entry = { fn: fn, mod: zpModScope, done: false };
    zpDisposers.push(entry);
    /* The same object reference goes into the module bucket too (not a copy): the
     * first runner marks it done and the other path skips it, so a resource
     * released by a partial cleanup can never be disposed twice on the sweep. */
    if (zpModScope) {
      if (!zpModDisp[zpModScope]) zpModDisp[zpModScope] = [];
      zpModDisp[zpModScope].push(entry);
    }
  }
  function zpCleanupSelf() {
    var list = zpDisposers.splice(0, zpDisposers.length);
    for (var i = 0; i < list.length; i++) {
      if (list[i].done) continue; // already released by a partial cleanup
      list[i].done = true;
      try { list[i].fn(); } catch (e) {}
    }
    zpModDisp = {};
  }
  function zpReleaseModule(mod) {
    var list = zpModDisp[mod];
    var n = 0;
    if (list) {
      for (var i = 0; i < list.length; i++) {
        var e = list[i];
        if (e.done) continue;
        e.done = true; n++;
        try { e.fn(); } catch (err) {}
      }
      zpModDisp[mod] = [];
    }
    var cap = zpCapDef(mod);
    if (cap) {
      for (var r = 0; r < cap.roots.length; r++) {
        var el = document.getElementById(cap.roots[r]);
        if (el) el.remove();
      }
    }
    return n;
  }
  /* Ownership is inherited by callbacks, not just by the synchronous build: a
   * listener or interval wired inside a module's scope runs its own body in that
   * scope, so a surface mounted later (the settings card on a route change, the
   * vial on the first data push) still belongs to the module that wired it. */
  function zpInScope(mod, fn, args) {
    var prev = zpModScope;
    zpModScope = mod;
    try { return fn.apply(null, args || []); } finally { zpModScope = prev; }
  }
  function zpAddInterval(fn, ms, opts) {
    var own = zpModScope;
    var pauseHidden = Boolean(opts && opts.pauseWhenHidden);
    var id = setInterval(function () {
      if (zpStale()) { clearInterval(id); return; }
      if (pauseHidden && document.hidden) return;
      zpInScope(own, fn);
    }, ms);
    zpAddDisposer(function () { clearInterval(id); });
    if (pauseHidden) {
      var wasHidden = Boolean(document.hidden);
      zpAddListener(document, 'visibilitychange', function () {
        var nowHidden = Boolean(document.hidden);
        var woke = wasHidden && !nowHidden;
        wasHidden = nowHidden;
        if (woke && !zpStale()) fn();
      });
    }
    return id;
  }
  function zpAddListener(target, type, fn, opts) {
    if (!target || typeof target.addEventListener !== 'function') return null;
    var own = zpModScope;
    var wrapped = function (e) {
      if (zpStale()) return;
      zpInScope(own, fn, [e]);
    };
    target.addEventListener(type, wrapped, opts);
    zpAddDisposer(function () {
      try { target.removeEventListener(type, wrapped, opts); } catch (e) {}
    });
    return wrapped;
  }
  function zpAddObserver(obs) {
    if (obs && typeof obs.disconnect === 'function') {
      zpAddDisposer(function () {
        try { obs.disconnect(); } catch (e) {}
      });
    }
    return obs;
  }
  /* ---- module capability states (C1) ------------------------------------
   * Before this seam zpStart() ran every builder in one unguarded sequence, so a
   * single throwing module aborted the boot: the modules after it never mounted,
   * the root marker stayed off, and yet the daemon read a version string back and
   * counted that document as mounted. Each mount seam now owns a resource bucket
   * and reports one of five states, and a runtime consumer can fail without
   * taking its siblings down.
   *
   * The states are deliberately distinct (docs/DECISIONS.md 兼容性局部降级):
   *   not-applicable  the context the module serves isn't here (no composer, a
   *                   host route covers the chat) — an observation, never an alarm
   *   waiting         applicable, but the host seam hasn't landed yet; advances on
   *                   the mount/route/probe opportunities the module already has
   *   ready           mounted and its own evidence is present
   *   degraded        up, but an optional capability is missing (still usable)
   *   failed          the build or consumer threw; its resources were released
   *
   * Nothing here polls: `ready`/`waiting`/`not-applicable` are re-derived from the
   * module's own evidence when the state is READ (the daemon's per-target probe,
   * the settings card), so a capability heals without a new interval. Only
   * `failed`/`degraded` are sticky, and they clear on the next mount seam — a
   * partial failure must never look like a version change to the daemon or it
   * would drive a re-injection storm.
   *
   * `reason` stays a controlled category, never error text: an exception message
   * can carry an absolute path, and the diagnostics surface must not (§6). */
  var zpCaps = {};
  /* roots = the persistent DOM this module owns (each is also in the sweep list,
   * enforced by static-ratchet); needs = the seams whose failure stops this
   * chain; ev = cheap proof the capability is live; na = applicability absent;
   * required = a failure here is the class the C2 surface may still announce,
   * everything else degrades in silence. */
  var ZP_CAPS = [
    { id: 'runtime', required: true, roots: [], needs: [] },
    { id: 'theme', roots: ['zprism-theme-style'], needs: ['runtime'], ev: function () {
      /* stock theme picked on both scopes is a legitimate end state (clearTheme
       * owns no style node), not a mount that never landed */
      return Boolean(document.getElementById('zprism-theme-style')) ||
        (scopes.dark === 'none' && scopes.light === 'none');
    } },
    { id: 'session', required: true, roots: [], needs: ['runtime'], ev: function () { return zpSessionObsOk; } },
    { id: 'view', roots: ['zprism-view-style'], needs: ['runtime'], ev: function () { return Boolean(document.getElementById('zprism-view-style')); } },
    { id: 'hud', roots: ['zprism-hud-style', 'zprism-hud'], needs: ['runtime'], ev: function () { return Boolean(document.getElementById('zprism-hud')); } },
    { id: 'workbench', roots: ['zprism-wb-style', 'zprism-wb-trigger'], needs: ['runtime'], ev: function () { return Boolean(document.getElementById('zprism-wb-style')); } },
    { id: 'omni', roots: ['zprism-omni-style'], needs: ['runtime'], ev: function () { return Boolean(document.getElementById('zprism-omni-style')); } },
    { id: 'thought', roots: ['zprism-thought-style'], needs: ['runtime', 'session'], ev: function () { return Boolean(document.getElementById('zprism-thought-style')); } },
    { id: 'peak', roots: ['zprism-peak-style'], needs: ['runtime'] },
    { id: 'unread', roots: [], needs: ['runtime'] },
    { id: 'draft', roots: [], needs: ['runtime'] },
    { id: 'work', roots: [], needs: ['runtime'] },
    { id: 'beam', roots: ['zprism-beam-style', 'zprism-beam'], needs: ['runtime', 'theme'] },
    { id: 'rim', roots: ['zprism-rim-style', 'zprism-rim'], needs: ['runtime', 'theme'] },
    { id: 'aura', roots: ['zprism-aura-style', 'zprism-aura'], needs: ['runtime', 'theme'] },
    { id: 'settings', roots: ['zprism-settings-style', 'zprism-settings-card'], needs: ['runtime'],
      /* anywhere but Settings → Appearance the card has no host to live in: that
       * is not-applicable, never a fault (the mount tick keeps looking). */
      na: function () { return !spOnAppearancePage(); },
      ev: function () { return Boolean(document.getElementById('zprism-settings-card')); } },
    { id: 'fonts', roots: ['zprism-font-style'], needs: ['runtime', 'theme'] },
    { id: 'perf', roots: [], needs: ['runtime'] },
    { id: 'layer', roots: [], needs: ['runtime'] },
    { id: 'motion', roots: ['zprism-motion-style'], needs: ['runtime'] },
    /* data-plane consumers: not mount seams (they build on first push), but they
     * fan out inside setData(), so one throwing writer used to block every later
     * consumer on every push. */
    { id: 'vial', roots: ['zprism-vial-style', 'zprism-vial', 'zprism-vial-pop', 'zprism-vial-dock',
      'zprism-subagent-style', 'zprism-subagent-card', 'zprism-bgquota-style', 'zprism-bgquota-card',
      'zprism-ctx-audit-style', 'zprism-ctx-audit-card'], needs: ['runtime', 'session'] },
    { id: 'lanes', roots: ['zprism-tpd-style', 'zprism-tps-dash'], needs: ['runtime'] },
    { id: 'compact', roots: ['zprism-compact-style', 'zprism-compact-card', 'zprism-compact-submit-style', 'zprism-compact-submit'], needs: ['runtime', 'session'] },
  ];
  var zpCapById = {};
  for (var zpi = 0; zpi < ZP_CAPS.length; zpi++) zpCapById[ZP_CAPS[zpi].id] = ZP_CAPS[zpi];
  function zpCapDef(mod) { return zpCapById[mod] || null; }
  /* Stored status is only the seam outcome (ready / failed + why); applicability
   * and liveness are re-derived here, at READ time, from the module's own
   * evidence — so a capability that lands later (the settings card once the user
   * opens Appearance) reports itself current without a single new timer. */
  function zpCapStatus(mod) {
    var c = zpCaps[mod];
    if (c && (c.status === 'failed' || c.status === 'degraded')) return c.status;
    var def = zpCapDef(mod);
    if (!def) return c ? c.status : 'waiting';
    /* A chain that depends on a seam which threw is out as well, and reads
     * `failed` (reason `blocked:<seam>`) even when its own seam never ran: a
     * `waiting` row would claim a mount still in flight, and the next push
     * would look like a healed module instead of a stopped chain. The fault
     * outranks the shrug, so this is checked before applicability. */
    var needs = def.needs || [];
    for (var ni = 0; ni < needs.length; ni++) {
      if (zpCapStatus(needs[ni]) === 'failed') return 'failed';
    }
    if (!c) return 'waiting'; // this generation never reached the seam
    if (def.na) {
      try { if (def.na()) return 'not-applicable'; } catch (e) {}
    }
    if (def.ev) {
      try { return def.ev() ? 'ready' : 'waiting'; } catch (e) { return 'waiting'; }
    }
    return 'ready';
  }
  function zpCapSet(mod, status, reason) {
    var prev = zpCaps[mod];
    zpCaps[mod] = {
      status: status, reason: reason || null, at: Date.now(), gen: ZP_GEN,
      park: Boolean(prev && prev.park), fails: (prev && prev.fails) || 0,
    };
    return zpCaps[mod];
  }
  /* Why a chain is out: its own seam threw, or a seam it declares in `needs`
   * did. Kept in one place so the report and the daemon digest cannot disagree. */
  function zpCapWhy(mod) {
    var c = zpCaps[mod];
    var def = zpCapDef(mod);
    /* own outcome first: a seam that threw says so, even when its dependency is
     * out too — the blocked row would hide which failure came first. */
    if (c && (c.status === 'failed' || c.status === 'degraded')) return c.reason || null;
    if (def && zpCapStatus(mod) === 'failed') {
      var needs = def.needs || [];
      for (var i = 0; i < needs.length; i++) {
        if (zpCapStatus(needs[i]) === 'failed') return 'blocked:' + needs[i];
      }
    }
    return (c && c.reason) || null;
  }
  /* Read by the daemon probe and the settings diagnostics surface: id, state,
   * controlled reason, and whether this chain stopped on its own or on a seam it
   * needs — which is what keeps a failure legible as local. */
  function zpCapReport() {
    var out = [];
    for (var i = 0; i < ZP_CAPS.length; i++) {
      var def = ZP_CAPS[i], c = zpCaps[def.id];
      out.push({
        id: def.id,
        status: zpCapStatus(def.id),
        reason: zpCapWhy(def.id),
        required: Boolean(def.required),
        park: Boolean(c && c.park),
      });
    }
    return { gen: ZP_GEN, version: PRISM_VERSION, hash: PRISM_HASH || null, at: Date.now(), mods: out };
  }
  /* The per-tick probe only needs what is wrong, not the whole table: 23 rows
   * crossing CDP every 3 s is steady-state work this project does not budget. */
  function zpCapDigest() {
    var bad = [], ready = 0;
    for (var i = 0; i < ZP_CAPS.length; i++) {
      var st = zpCapStatus(ZP_CAPS[i].id);
      if (st === 'ready') ready++;
      else if (st === 'failed' || st === 'degraded') bad.push(ZP_CAPS[i].id + ':' + st + ':' + (zpCapWhy(ZP_CAPS[i].id) || '-'));
    }
    return { gen: ZP_GEN, total: ZP_CAPS.length, ready: ready, bad: bad };
  }
  /* The only recovery seams this uses are ones the page already has: a route
   * edge back to the chat re-opens parked consumers, a new generation re-opens
   * everything (zpCaps resets in zpStart). Nothing polls for a second chance. */
  function zpCapUnpark() {
    var n = 0;
    for (var id in zpCaps) {
      var c = zpCaps[id];
      if (c && c.park) {
        c.park = false;
        c.fails = 0;
        if (c.status === 'failed') { c.status = 'ready'; c.reason = null; }
        n++;
      }
    }
    return n;
  }
  /* Runtime consumer isolation: a throwing writer is recorded, its siblings on
   * the same push still run, and after two consecutive throws it is parked for
   * the generation instead of throwing on every daemon push. */
  function zpStep(mod, fn) {
    var c = zpCaps[mod];
    if (c && (c.park || c.status === 'failed')) return false;
    var def = zpCapDef(mod);
    if (def) {
      for (var i = 0; i < (def.needs || []).length; i++) {
        if (zpCapStatus(def.needs[i]) === 'failed') return false;
      }
    }
    try {
      zpInScope(mod, fn, Array.prototype.slice.call(arguments, 2));
      if (c) c.fails = 0;
      return true;
    } catch (e) {
      var rec = c || zpCapSet(mod, 'degraded', 'threw');
      rec.fails = (rec.fails || 0) + 1;
      rec.at = Date.now();
      if (rec.fails >= 2) { rec.park = true; rec.status = 'failed'; rec.reason = 'threw'; }
      return false;
    }
  }
  /* `session` ownership seam, set once by the mount: the attribute observer is
   * what makes an incoming push attributable, so its absence is the failure the
   * vial/subtitle chains must respect. An unreadable sid stays fail-open by
   * design (daemon.mjs sticky-sid note, v0.11) — that is not this seam. */
  var zpSessionObsOk = false;
  /* Summon-floater paint order (v0.21.3): every interactive floater mounts
   * as a direct <html> child at the SAME max z-index, so DOM sibling order
   * alone decides which one paints on top ("last opened wins"). appendChild
   * on a live node MOVES it to the end of <html> — call this from every
   * open path so an already-built floater re-opened later is raised above
   * its stacked siblings instead of staying buried under ones created
   * after it (fixes "查看压缩面板" opening UNDER the confirm card). */
  function zpFloatRaise(el) {
    if (!el || !el.parentNode) return el;
    try { document.documentElement.appendChild(el); } catch (e) {}
    return el;
  }
  /* Remove the DOM/state left by a stale mount on this document. Keep in sync
   * with UNMOUNT_SNIPPET in daemon.mjs (that copy additionally serves live
   * documents where no API exists to call — both invoke window.__zpCleanup()
   * first so the previous generation disconnects its timers/observers/listeners). */
  function zpSweepStale() {
    try { if (typeof window.__zpCleanup === 'function') window.__zpCleanup(); } catch (e) {}
    try { delete window.__zpCleanup; } catch (e) { window.__zpCleanup = undefined; }
    ['zprism-theme-style', 'zprism-hud-style', 'zprism-hud', 'zp-panel', 'zprism-vial-style',
     'zprism-vial', 'zprism-vial-pop', 'zprism-vial-dock', 'zprism-subagent-style', 'zprism-subagent-card',
     'zprism-bgquota-style', 'zprism-bgquota-card', 'zprism-compact-style', 'zprism-compact-card',
     'zprism-compact-submit-style', 'zprism-compact-submit',
     'zprism-ctx-audit-style', 'zprism-ctx-audit-card',
     'zprism-tpd-style', 'zprism-tps-dash', 'zprism-startplan-style',
     'zprism-wb-style', 'zprism-wb-trigger',
     'zprism-wb-outline', 'zprism-peak-style', 'zprism-custom-css',
     'zprism-beam-style', 'zprism-beam', 'zprism-rim-style', 'zprism-rim',
     'zprism-aura-style', 'zprism-aura',
     'zprism-settings-style', 'zprism-settings-card', 'zprism-motion-style', 'zprism-view-style', 'zprism-font-style'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.remove();
    });
    document.querySelectorAll('#zprism-omni-style,#zprism-thought-style').forEach(function (el) { el.remove(); });
    try {
      if (window.CSS && CSS.highlights) { CSS.highlights.delete('zp-omni-url'); CSS.highlights.delete('zp-omni-path'); }
    } catch (e) {}
    document.querySelectorAll('[data-zprism-owned],[data-zprism-peak]').forEach(function (el) { el.remove(); });
    document.querySelectorAll('diffs-container').forEach(function (h) {
      var sr = h.shadowRoot;
      if (!sr) return;
      sr.querySelectorAll('[data-zprism-owned]').forEach(function (el) { el.remove(); });
      sr.querySelectorAll('pre.zp-wfold').forEach(function (p) { p.classList.remove('zp-wfold'); });
      try { sr.adoptedStyleSheets = sr.adoptedStyleSheets.filter(function (s) { return !s.__zprism; }); } catch (e) {}
    });
    ['data-zprism-folded', 'data-zprism-sticky', 'data-zprism-pulse', 'data-zp-omni-hover', 'data-zp-vial-mode', 'data-zp-motion', 'data-zp-ambient', 'data-zp-aura', 'data-zp-cmp-badge', 'data-zp-cmp-submit'].forEach(function (a) {
      document.querySelectorAll('[' + a + ']').forEach(function (el) { el.removeAttribute(a); });
    });
    try {
      if (/^\(\d+\)\s+/.test(document.title || '')) {
        document.title = String(document.title).replace(/^\(\d+\)\s+/, '');
      }
    } catch (e) {}
    document.documentElement.style.removeProperty('--zprism-sync');
    document.documentElement.style.removeProperty('--zp-ambient');
    document.documentElement.removeAttribute('data-zprism-theme');
    document.documentElement.removeAttribute('data-zp-layer');
    document.documentElement.removeAttribute('data-zp-view');
    document.documentElement.removeAttribute('data-zprism');
  }
  var LS_THEME_KEY = '__zprism-theme'; // legacy v0.2 single-preset key (migrated)
  var LS_SCOPES_KEY = '__zprism-theme-scopes'; // { dark: name|'none', light: name|'none' }
  var LS_HUD_POS_KEY = '__zprism-hud-pos';
  var LS_HUD_HIDDEN_KEY = '__zprism-hud-hidden';
  var LS_HUD_GONE_KEY = '__zprism-hud-gone'; // fully hidden (display:none) via the settings switch
  var LS_WB_FOLDMEMO_KEY = '__zprism-wb-foldmemo'; // content-signature fold memory (v0.4.2)
  var LS_WB_FOLDMIN_KEY = '__zprism-wb-foldmin'; // adjustable fold threshold, px (v0.4.2)
  var LS_LANG_KEY = '__zprism-lang'; // UI language pref: 'auto' | 'en' | 'zh' (v0.12.0, auto in v0.18.0)
  var LS_QUOTA_MODE_KEY = '__zprism-quota-mode'; // quota counter: 'used' | 'remaining' (v0.12.0)
  var LS_LAYER_KEY = '__zprism-layer'; // ambient floating layer: 'top' | 'normal' (v0.12.5)
  var LS_BEAM_KEY = '__zprism-beam'; // composer working beam: 'off' | 'theme' | 'quota' (v0.15.0)
  var LS_RIM_KEY = '__zprism-rim'; // composer cursor prism rim: 'prism' | 'theme' | 'off'
  var LS_MOTION_KEY = '__zprism-motion'; // motion level: 'full' | 'subtle' | 'off' (v0.18.0)
  var LS_AMBIENT_KEY = '__zprism-ambient'; // fx intensity: 0 | 35 | 70 | 100 (v0.18.0)
  var LS_AURA_KEY = '__zprism-aura'; // composer persistent under-glow: 'on' | 'off' (default off)
  var LS_DRAFT_KEY = '__zprism-pending-drafts'; // composer draft guard across gentle restarts (v0.15.0)
  var LS_VIAL_MODE_KEY = '__zprism-vial-mode'; // popover vial display mode: 'vial' (default) | 'bar'
  var LS_START_PLAN_KEY = '__zprism-start-plan'; // last Start Plan balance reading {v:1, at, d} (08n): account figures, not a pref — disclosed in SECURITY.md, never exported
  var DRAFT_TTL_MS = 15 * 60 * 1000;
  var DOC_BOOT_ID = window.__zpDocId || (window.__zpDocId = 'doc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8));
  /* demoted z-index for ambient floats in 'normal' layer mode: must sit above
   * host page content yet below host overlays (menus/modals/command palette —
   * measured live against the real host). Relative order of the ambient trio
   * mirrors the top tier: HUD > vial > wb trigger. Summoned surfaces (vial
   * pop, wb outline, omni panel/menu/toast, thought subs) always stay top. */
  var ZP_LAYER_NORMAL_Z = 40;
  /* v0.12.6: region-aware console link. Fallback below is the zai registry
   * link; the daemon pushes the real one per dataPayloadFor (usageConsoleUrl,
   * region resolved from the host's coding-plan entitlement cache — bigmodel
   * accounts get https://bigmodel.cn/coding-plan/team/plans). */
  var USAGE_URL = 'https://z.ai/manage-apikey/subscription';
  var usageUrl = USAGE_URL;

  /* ---- theme presets ------------------------------------------------ */
  /* Values override the app's own semantic token layer (--color-* custom
   * properties on the html root). Each preset carries a `dark` map (applied
   * under html.dark) and a `light` map (applied on the light root), both
   * calibrated against the live app via probe (--emulate-light). */
  var THEMES = {
    prism: {
      label: 'Prism',
      zhLabel: '棱镜',
      dark: {
        '--color-brand': '#2dd4bf',
        '--color-resize-handle': '#2dd4bf',
        '--color-workspace-admission-unread': '#2dd4bf',
        '--color-accent': '#0f3d3880',
        '--color-selected': '#2dd4bf1f',
        '--color-input-border-focused': '#2dd4bf',
        '--color-interaction-ask-surface': '#0f3d3880',
        '--color-interaction-ask-foreground': '#5eead4',
        '--color-interaction-ask-fill': '#2dd4bf3d',
        '--color-usage-chart-1': '#2dd4bf',
        '--color-usage-chart-2': '#5eead4',
        '--color-user-message-bubble': '#2dd4bf14'
      },
      light: {
        '--color-brand': '#0d9488',
        '--color-resize-handle': '#0d9488',
        '--color-selected': '#14b8a61f',
        '--color-input-border-focused': '#0d9488',
        '--color-usage-chart-1': '#0d9488',
        '--color-usage-chart-2': '#2dd4bf',
        '--color-user-message-bubble': '#14b8a61a'
      }
    },
    forest: {
      label: 'Forest',
      zhLabel: '森林',
      light: {
        '--color-background': '#eef4f0',
        '--color-background-alt': '#e2ebe6cc',
        '--color-sidebar': '#e3ece7',
        '--color-panel': '#eef4f0',
        '--color-header': '#eef4f0',
        '--color-card': '#f7faf8',
        '--color-card-selected': '#dcebe3',
        '--color-popover': '#f7faf8',
        '--color-popover-header': '#dcebe3',
        '--color-input': '#f7faf8',
        '--color-input-focused': '#ffffff',
        '--color-tab': '#f7faf8',
        '--color-tab-active': '#ffffff',
        '--color-menu': '#ffffff',
        '--color-menu-hover': '#eef4f0',
        '--color-toast': '#eef4f0',
        '--color-tooltip': '#ffffff',
        '--color-tooltip-tag': '#dcebe3',
        '--color-terminal-bg': '#e3ece7',
        '--color-brand': '#0d9488',
        '--color-resize-handle': '#0d9488',
        '--color-accent': '#0d948814',
        '--color-selected': '#0d94881f',
        '--color-surface-hover': '#0d94880d',
        '--color-input-border-focused': '#0d9488',
        '--color-user-message-bubble': '#0d94881a',
        '--color-foreground': '#1f2b25',
        '--color-foreground-subtle': '#47594f99',
        '--color-primary': '#132019',
        '--color-primary-foreground': '#f7faf8',
        '--color-interaction-ask-surface': '#d1f4e8',
        '--color-interaction-ask-foreground': '#0f766e',
        '--color-interaction-ask-fill': '#0d94883d',
        '--color-usage-chart-1': '#0d9488',
        '--color-usage-chart-2': '#14b8a6',
        '--color-usage-chart-3': '#0f766e',
        '--color-voice-input-surface': '#d1f4e8',
        '--color-voice-input-wave': '#0d9488'
      },
      dark: {
        '--color-background': '#101713',
        '--color-background-alt': '#16211b99',
        '--color-sidebar': '#0a100d',
        '--color-panel': '#101713',
        '--color-header': '#101713',
        '--color-card': '#18231d',
        '--color-card-selected': '#22312a',
        '--color-popover': '#18231d',
        '--color-popover-header': '#22312a',
        '--color-input': '#18231d',
        '--color-input-focused': '#0a100d',
        '--color-tab': '#18231d',
        '--color-tab-active': '#0a100d',
        '--color-menu': '#0a100d',
        '--color-menu-hover': '#101713',
        '--color-toast': '#101713',
        '--color-tooltip': '#101713',
        '--color-tooltip-tag': '#22312a',
        '--color-terminal-bg': '#0a100d',
        '--color-brand': '#34d399',
        '--color-resize-handle': '#34d399',
        '--color-accent': '#0f3d2980',
        '--color-selected': '#34d3991f',
        '--color-surface-hover': '#34d39914',
        '--color-input-border-focused': '#34d399',
        '--color-user-message-bubble': '#34d39914',
        '--color-foreground': '#d3e4da',
        '--color-foreground-subtle': '#a8c0b399',
        '--color-primary': '#e8f5ee',
        '--color-primary-foreground': '#0a100d',
        '--color-interaction-ask-surface': '#0f3d2980',
        '--color-interaction-ask-foreground': '#6ee7b7',
        '--color-interaction-ask-fill': '#34d3993d',
        '--color-usage-chart-1': '#34d399',
        '--color-usage-chart-2': '#a7f3d0',
        '--color-usage-chart-3': '#6ee7b7',
        '--color-voice-input-surface': '#0d2b1e',
        '--color-voice-input-wave': '#6ee7b7'
      }
    },
    ember: {
      label: 'Ember',
      zhLabel: '余烬',
      light: {
        '--color-background': '#f6f1ea',
        '--color-background-alt': '#ede5d9cc',
        '--color-sidebar': '#eee4d7',
        '--color-panel': '#f6f1ea',
        '--color-header': '#f6f1ea',
        '--color-card': '#fbf7f1',
        '--color-card-selected': '#f0e4d4',
        '--color-popover': '#fbf7f1',
        '--color-popover-header': '#f0e4d4',
        '--color-input': '#fbf7f1',
        '--color-input-focused': '#ffffff',
        '--color-tab': '#fbf7f1',
        '--color-tab-active': '#ffffff',
        '--color-menu': '#ffffff',
        '--color-menu-hover': '#f6f1ea',
        '--color-toast': '#f6f1ea',
        '--color-tooltip': '#ffffff',
        '--color-tooltip-tag': '#f0e4d4',
        '--color-terminal-bg': '#eee4d7',
        '--color-brand': '#d97706',
        '--color-resize-handle': '#d97706',
        '--color-accent': '#d9770614',
        '--color-selected': '#d977061f',
        '--color-surface-hover': '#d977060d',
        '--color-input-border-focused': '#d97706',
        '--color-user-message-bubble': '#d977061a',
        '--color-foreground': '#2e2620',
        '--color-foreground-subtle': '#5c4d3f99',
        '--color-primary': '#241c14',
        '--color-primary-foreground': '#fbf7f1',
        '--color-interaction-ask-surface': '#fdeec9',
        '--color-interaction-ask-foreground': '#b45309',
        '--color-interaction-ask-fill': '#d977063d',
        '--color-usage-chart-1': '#d97706',
        '--color-usage-chart-2': '#f59e0b',
        '--color-usage-chart-3': '#b45309',
        '--color-voice-input-surface': '#fdeec9',
        '--color-voice-input-wave': '#d97706'
      },
      dark: {
        '--color-background': '#191411',
        '--color-background-alt': '#241b1699',
        '--color-sidebar': '#120d0a',
        '--color-panel': '#191411',
        '--color-header': '#191411',
        '--color-card': '#221a15',
        '--color-card-selected': '#2e231b',
        '--color-popover': '#221a15',
        '--color-popover-header': '#2e231b',
        '--color-input': '#221a15',
        '--color-input-focused': '#120d0a',
        '--color-tab': '#221a15',
        '--color-tab-active': '#120d0a',
        '--color-menu': '#120d0a',
        '--color-menu-hover': '#191411',
        '--color-toast': '#191411',
        '--color-tooltip': '#191411',
        '--color-tooltip-tag': '#2e231b',
        '--color-terminal-bg': '#120d0a',
        '--color-brand': '#f59e0b',
        '--color-resize-handle': '#f59e0b',
        '--color-accent': '#4a2a0880',
        '--color-selected': '#f59e0b1f',
        '--color-surface-hover': '#f59e0b14',
        '--color-input-border-focused': '#f59e0b',
        '--color-user-message-bubble': '#f59e0b14',
        '--color-foreground': '#e8ddd2',
        '--color-foreground-subtle': '#d6c5b399',
        '--color-primary': '#fdf0dd',
        '--color-primary-foreground': '#120d0a',
        '--color-interaction-ask-surface': '#4a2a0880',
        '--color-interaction-ask-foreground': '#fbbf24',
        '--color-interaction-ask-fill': '#f59e0b3d',
        '--color-usage-chart-1': '#f59e0b',
        '--color-usage-chart-2': '#fbbf24',
        '--color-usage-chart-3': '#fcd34d',
        '--color-voice-input-surface': '#3a2407',
        '--color-voice-input-wave': '#fcd34d'
      }
    }
  };

  /* ---- theme state: per-scope presets --------------------------------
   * scopes.dark / scopes.light hold a preset name or 'none' (stock).
   * The host's dark/light root flip (which tracks the OS appearance)
   * re-resolves the active preset — this is the "follow system" behavior:
   * e.g. dark → prism, light → ember switch automatically. */
  var scopes = { dark: 'prism', light: 'prism' };

  function loadScopes() {
    var raw = null;
    try { raw = localStorage.getItem(LS_SCOPES_KEY); } catch (e) {}
    if (raw) {
      try {
        var m = JSON.parse(raw);
        scopes.dark = THEMES[m.dark] ? m.dark : (m.dark === 'none' ? 'none' : 'prism');
        scopes.light = THEMES[m.light] ? m.light : (m.light === 'none' ? 'none' : 'prism');
        return;
      } catch (e) {}
    }
    // migrate v0.2 single-preset choice into both scopes
    var legacy = null;
    try { legacy = localStorage.getItem(LS_THEME_KEY); } catch (e) {}
    if (legacy === 'none') { scopes.dark = 'none'; scopes.light = 'none'; }
    else if (legacy && THEMES[legacy]) { scopes.dark = legacy; scopes.light = legacy; }
  }
  function saveScopes() {
    try { localStorage.setItem(LS_SCOPES_KEY, JSON.stringify(scopes)); } catch (e) {}
    // keep the legacy key roughly in sync so a v0.2-era payload (downgrade)
    // still restores something sensible
    try {
      localStorage.setItem(LS_THEME_KEY, scopes.dark === scopes.light ? scopes.dark : 'prism');
    } catch (e) {}
  }

  function hostIsDark() {
    return document.documentElement.classList.contains('dark');
  }

  function activeScopeName() {
    return (hostIsDark() ? scopes.dark : scopes.light) || 'none';
  }

  var syncTick = 0;
  function nudgeHostThemeObservers(clearOnly) {
    try {
      if (clearOnly) {
        if (document.documentElement.style.getPropertyValue('--zprism-sync')) {
          document.documentElement.style.removeProperty('--zprism-sync');
        }
      } else {
        document.documentElement.style.setProperty('--zprism-sync', String(++syncTick));
      }
    } catch (e) {}
  }

  // Mapping from ZCode's root semantic tokens to MCP Apps standard style
  // variables (matches the host's hostContext variable contract) and Gen-UI tokens.
  var MCP_VAR_MAP = [
    ['--color-background-primary', '--color-background'],
    ['--color-background-secondary', '--color-panel'],
    ['--color-background-tertiary', '--color-surface'],
    ['--color-background-inverse', '--color-primary'],
    ['--color-background-ghost', '--color-surface-hover', '--color-hover'],
    ['--color-background-info', '--color-accent'],
    ['--color-background-danger', '--color-destructive'],
    ['--color-background-success', '--color-success'],
    ['--color-background-warning', '--color-warning'],
    ['--color-background-disabled', '--color-secondary'],
    ['--color-text-primary', '--color-foreground'],
    ['--color-text-secondary', '--color-foreground-subtle'],
    ['--color-text-tertiary', '--color-foreground-subtlest'],
    ['--color-text-inverse', '--color-primary-foreground'],
    ['--color-text-ghost', '--color-foreground-subtlest'],
    ['--color-text-info', '--color-brand'],
    ['--color-text-danger', '--color-destructive'],
    ['--color-text-success', '--color-success'],
    ['--color-text-warning', '--color-warning'],
    ['--color-text-disabled', '--color-foreground-subtlest'],
    ['--color-border-primary', '--color-border'],
    ['--color-border-secondary', '--color-border-hover'],
    ['--color-border-tertiary', '--color-card-border'],
    ['--color-border-inverse', '--color-primary'],
    ['--color-border-ghost', '--color-surface'],
    ['--color-border-info', '--color-brand'],
    ['--color-border-danger', '--color-destructive'],
    ['--color-border-success', '--color-success'],
    ['--color-border-warning', '--color-warning'],
    ['--color-border-disabled', '--color-secondary'],
    ['--color-ring-primary', '--color-brand'],
    ['--color-ring-secondary', '--color-border-hover'],
    ['--color-ring-inverse', '--color-primary'],
    ['--color-ring-info', '--color-brand'],
    ['--color-ring-danger', '--color-destructive'],
    ['--color-ring-success', '--color-success'],
    ['--color-ring-warning', '--color-warning']
  ];
  var GENUI_VAR_MAP = [
    ['--gen-ui-primary', '--color-primary'],
    ['--gen-ui-primary-foreground', '--color-primary-foreground'],
    ['--gen-ui-secondary', '--color-secondary'],
    ['--gen-ui-foreground-subtlest', '--color-foreground-subtlest'],
    ['--gen-ui-card', '--color-card'],
    ['--gen-ui-card-border', '--color-card-border'],
    ['--gen-ui-input', '--color-input'],
    ['--gen-ui-input-focused', '--color-input-focused'],
    ['--gen-ui-input-border', '--color-input-border'],
    ['--gen-ui-input-border-hover', '--color-input-border-hover'],
    ['--gen-ui-input-border-focused', '--color-input-border-focused'],
    ['--gen-ui-hover', '--color-surface-hover', '--color-hover'],
    ['--gen-ui-selected', '--color-selected'],
    ['--gen-ui-border', '--color-border'],
    ['--gen-ui-border-hover', '--color-border-hover']
  ];

  function hashThemeSig(str) {
    var h = 5381;
    for (var i = 0; i < str.length; i++) {
      h = ((h << 5) + h) ^ str.charCodeAt(i);
    }
    return (h >>> 0).toString(36);
  }

  function sandboxThemeSnapshot() {
    var dark = hostIsDark();
    var cur = activeScopeName();
    var preset = cur !== 'none' ? THEMES[cur] : null;
    var presetVars = preset ? (dark ? preset.dark : preset.light) : null;
    if (!presetVars) {
      return {
        theme: 'none',
        dark: dark,
        scopes: { dark: scopes.dark, light: scopes.light },
        sig: 'none|' + (dark ? 'd' : 'l'),
        vars: {}
      };
    }
    var cs = getComputedStyle(document.documentElement);
    var pick = function (keys) {
      for (var i = 1; i < keys.length; i++) {
        var k = keys[i];
        var v = presetVars[k] || cs.getPropertyValue(k).trim();
        if (v) return v;
      }
      return '';
    };
    var vars = {};
    for (var pk in presetVars) {
      if (Object.prototype.hasOwnProperty.call(presetVars, pk)) vars[pk] = presetVars[pk];
    }
    var tables = [MCP_VAR_MAP, GENUI_VAR_MAP];
    for (var ti = 0; ti < tables.length; ti++) {
      var tbl = tables[ti];
      for (var i = 0; i < tbl.length; i++) {
        var val = pick(tbl[i]);
        if (val) vars[tbl[i][0]] = val;
      }
    }
    // Official ZCode MCP panels (typst-workbench, presentations/documents) extra tokens
    var brand = vars['--color-brand'] || cs.getPropertyValue('--color-brand').trim();
    var sel = vars['--color-selected'] || cs.getPropertyValue('--color-selected').trim();
    if (brand) { vars['--z-accent'] = brand; vars['--z-agent'] = brand; }
    if (sel) { vars['--z-selected'] = sel; vars['--selected'] = sel; }
    if (presetVars['--color-popover']) vars['--popover'] = presetVars['--color-popover'];
    if (presetVars['--color-menu-hover']) vars['--menu-hover'] = presetVars['--color-menu-hover'];
    if (presetVars['--color-input']) vars['--input'] = presetVars['--color-input'];

    var sigSrc = cur + '|' + (dark ? 'd' : 'l') + '|' +
      Object.keys(vars).sort().map(function (k) { return k + '=' + vars[k]; }).join(';');
    return {
      theme: cur,
      dark: dark,
      scopes: { dark: scopes.dark, light: scopes.light },
      sig: cur + '|' + (dark ? 'd' : 'l') + '|' + hashThemeSig(sigSrc),
      vars: vars
    };
  }

  /* Event-driven sandbox theme sync: the daemon used to poll sandboxTheme()
   * every 800ms. Every theme change (applyTheme / clearTheme / host scheme
   * flip) now best-effort POSTs the fresh snapshot to the local gateway's
   * POST /api/sandbox-theme, which pushes it to sandbox iframes. Dedupe by
   * (meta, sig) so an unchanged theme never spams; silent when omni meta is
   * absent (omni module off), under a live-test lease, or when fetch fails —
   * this must never be user-visible. */
  var sandboxThemeNotifyKey = '';
  function notifySandboxTheme() {
    if (typeof omniMeta === 'undefined' || !omniMeta || !omniMeta.baseUrl || !omniMeta.token) {
      sandboxThemeNotifyKey = '';
      return;
    }
    try {
      if (window.__zprismTestLease && Number(window.__zprismTestLease.until) > Date.now()) return;
    } catch (e) {}
    if (typeof fetch !== 'function') return;
    var snap = sandboxThemeSnapshot();
    if (!snap || typeof snap.sig !== 'string' || !snap.sig) return;
    var key = omniMeta.baseUrl + '|' + omniMeta.token + '|' + snap.sig;
    if (key === sandboxThemeNotifyKey) return;
    sandboxThemeNotifyKey = key;
    try {
      fetch(omniMeta.baseUrl + '/api/sandbox-theme', {
        method: 'POST',
        headers: { 'X-ZPrism-Token': omniMeta.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(snap),
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(8000) : undefined,
      }).catch(function () {
        // failed delivery: let the next trigger retry instead of staying silent
        if (sandboxThemeNotifyKey === key) sandboxThemeNotifyKey = '';
      });
    } catch (e) {
      if (sandboxThemeNotifyKey === key) sandboxThemeNotifyKey = '';
    }
  }

  function notifyThemeSubscribers() {
    if (typeof zpVialWake === 'function') zpVialWake(); // vial tint follows the scope
    if (typeof zpBeamRefresh === 'function') zpBeamRefresh();
    if (typeof zpRimRefresh === 'function') zpRimRefresh();
    notifySandboxTheme();
  }

  /* Re-render the theme <style> from the active scope. name === 'none' or a
   * preset without a map for this scope → app stock (style emptied). */
  function applyTheme(name, opts) {
    if (name && name !== 'none') {
      // explicit set: apply to BOTH scopes (v0.2 "one preset" behavior)
      if (!THEMES[name]) name = 'prism';
      scopes.dark = name;
      scopes.light = name;
      if (!opts || !opts.noSave) saveScopes();
    }
    var style = document.getElementById('zprism-theme-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'zprism-theme-style';
      document.documentElement.appendChild(style);
    }
    var cur = activeScopeName();
    if (cur === 'none') {
      style.textContent = '';
      document.documentElement.removeAttribute('data-zprism-theme');
      nudgeHostThemeObservers(true);
      notifyThemeSubscribers();
      return 'none';
    }
    var preset = THEMES[cur];
    var vars = hostIsDark() ? preset.dark : preset.light;
    document.documentElement.setAttribute('data-zprism-theme', cur);
    if (!vars) {
      // this scope has no calibrated map for the preset: leave app stock
      style.textContent = '';
      nudgeHostThemeObservers(true);
      notifyThemeSubscribers();
      return cur;
    }
    // scope: dark root keeps high specificity (html.dark[...]); light root
    // ties host's html.theme-zai-light at (0,1,1) and wins by document order
    // (this <style> is appended last).
    var scope = hostIsDark() ? 'html.dark' : 'html';
    var lines = [scope + '[data-zprism-theme="' + cur + '"]{'];
    for (var k in vars) lines.push(k + ':' + vars[k] + ';');
    lines.push('}');
    style.textContent = lines.join('');
    nudgeHostThemeObservers(false);
    notifyThemeSubscribers();
    return cur;
  }

  function clearTheme() {
    scopes.dark = 'none';
    scopes.light = 'none';
    saveScopes();
    var style = document.getElementById('zprism-theme-style');
    if (style) style.textContent = '';
    document.documentElement.removeAttribute('data-zprism-theme');
    nudgeHostThemeObservers(true);
    notifyThemeSubscribers();
  }

  function setScopeTheme(scopeName, name) {
    if (scopeName !== 'dark' && scopeName !== 'light') return activeScopeName();
    if (name === 'none' || !THEMES[name]) {
      if (name !== 'none') name = 'prism';
    }
    scopes[scopeName] = name;
    saveScopes();
    return applyTheme(null, { noSave: true });
  }

  // follow the host's dark/light flip (system appearance change): wired in
  // zpStart() (never on same-version touch() re-evals) and disconnected on
  // cleanup; also wakes the optical vial immediately instead of polling.
  function startThemeObserver() {
    var obs = new MutationObserver(function () {
      if (zpStale()) { obs.disconnect(); return; }
      applyTheme(null, { noSave: true });
      if (typeof zpVialWake === 'function') zpVialWake();
      if (typeof zpBeamRefresh === 'function') zpBeamRefresh();
      if (typeof zpRimRefresh === 'function') zpRimRefresh();
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    zpAddObserver(obs);
  }

  /* ---- HUD ---------------------------------------------------------- */
  var fmt = function (n) {
    if (n == null || isNaN(n)) return '–';
    if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(Math.round(n));
  };
  var fmtTps = function (n) {
    if (n == null || !isFinite(n) || n <= 0) return null;
    return Number(n).toFixed(1) + ' t/s';
  };
  var fmtMs = function (ms) {
    if (ms == null || !isFinite(ms) || ms < 0) return null;
    return ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : Math.round(ms) + 'ms';
  };
  var fmtDurHuman = function (ms) {
    if (ms == null || !isFinite(ms) || ms <= 0) return uiLang === 'zh' ? '不足 1 分钟' : '<1m';
    var s = Math.round(ms / 1000);
    var d = Math.floor(s / 86400);
    var h = Math.floor((s % 86400) / 3600);
    var m = Math.floor((s % 3600) / 60);
    if (uiLang === 'zh') {
      if (d > 0) return d + ' 天 ' + h + ' 小时';
      if (h > 0) return h + ' 小时 ' + m + ' 分';
      if (m > 0) return m + ' 分钟';
      return '不足 1 分钟';
    }
    if (d > 0) return d + 'd ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm';
    return '<1m';
  };
  var fmtAgoHuman = function (ms) {
    if (ms == null || !isFinite(ms) || ms < 0) return '–';
    var s = Math.floor(ms / 1000);
    if (uiLang === 'zh') {
      if (s < 60) return s + ' 秒前';
      var m = Math.floor(s / 60);
      if (m < 60) return m + ' 分钟前';
      var h = Math.floor(m / 60);
      if (h < 24) return h + ' 小时前';
      return Math.floor(h / 24) + ' 天前';
    }
    if (s < 60) return s + 's ago';
    var me = Math.floor(s / 60);
    if (me < 60) return me + 'm ago';
    var he = Math.floor(me / 60);
    if (he < 24) return he + 'h ago';
    return Math.floor(he / 24) + 'd ago';
  };
  /* ---- UI i18n & quota counter mode (v0.12.0) ------------------------- */
  var UI_I18N = {
    en: {
      settingsTitle: 'settings',
      collapseTitle: 'collapse',
      expandTitle: 'expand',
      waitData: 'waiting for data…',
      noData: 'no data',
      errDb: 'SQLite read error',
      errQuota: 'Quota fetch failed',
      quotaRowUsedTitle: 'used quota',
      quotaRowRemTitle: 'remaining quota',
      row5h: '5H',
      rowWeek: 'WEEK',
      rowMcp: 'MCP DAY',
      rowReset: 'RESET',
      rowToday: 'TODAY',
      rowSpeed: 'SPEED',
      rowEffort: 'EFFORT',
      inTok: 'in ',
      outTok: 'out ',
      cacheTok: 'cache ',
      reqUnit: ' req',
      ttft: 'TTFT ',
      speedAvgTip: 'session avg ',
      speedLastTip: 'last ',
      speedTurnsTip: ' turns',
      speedSubTip: 'subagents ',
      metricScopeTip: 'speed covers completed turns only; history stays valid',
      metricTtftTip: 'time to first token of the latest valid speed sample',
      syncNow: 'sync now',
      syncAgoPrefix: 'sync ',
      syncAgoSuffix: 's ago',
      effortTipPrefix: 'thinking effort · ',
      effortTipSuffix: ' (host-native slider bridge; click to cycle)',
      scopeDark: 'dark',
      scopeLight: 'light',
      themeStock: 'stock',
      foldLabel: 'fold',
      foldTitle: 'code fold threshold (rendered height)',
      foldDecTitle: 'lower fold threshold',
      foldIncTitle: 'raise fold threshold',
      hudWidthLab: 'panel width',
      hudWidthTitle: 'HUD panel width: the float stopped growing with today\'s model names',
      stepDecTitle: 'decrease',
      stepIncTitle: 'increase',
      quotaLabel: 'quota',
      quotaTitle: 'quota counter: used (count-up) / left (count-down)',
      quotaUsed: 'used',
      quotaRem: 'left',
      quotaUsedTitle: 'count-up: show used / limit',
      quotaRemTitle: 'count-down: show remaining % and left / limit',
      layerLabel: 'layer',
      layerTitle: 'floating layer: top (default, above host overlays) / normal (host overlays can cover)',
      layerTop: 'top',
      layerNormal: 'normal',
      layerTopTitle: 'always on top: HUD & context vial float above host dialogs/menus',
      layerNormalTitle: 'normal: host dialogs/menus can cover HUD & vial (summoned panels stay on top)',
      langLabel: 'lang',
      langTitle: 'UI language (HUD, vial capsule & this settings card): follow system / 中文 / EN',
      langAuto: 'auto',
      subLabel: 'subs',
      subTitle: 'thinking subtitles: bilingual / immersive / off',
      subModeTitle: 'thinking subtitles: click to cycle bilingual → immersive → off',
      subOff: 'off',
      subBi: 'bilingual',
      subImm: 'immersive',
      engLabel: 'engine',
      engTitle: 'subtitle engine: MT (free) / GLM (plan quota)',
      engBtnTitle: 'translation engine: MT = free machine translation, GLM = coding-plan model',
      engMt: 'MT',
      engGlm: 'GLM',
      triggerLab: 'trigger',
      triggerTitle: 'when to translate: stream = live subtitles while thinking streams; expand = buffer silently during the stream, translate only when the thought block is expanded',
      trigStream: 'stream',
      trigExpand: 'expand',
      beamLabel: 'beam',
      beamTitle: 'composer working beam (opt-in): off / theme color / quota color',
      beamOff: 'off',
      beamTheme: 'theme',
      beamQuota: 'quota',
      beamOffTitle: 'disable composer working beam (0 GPU)',
      beamThemeTitle: 'use active theme brand color (--color-brand)',
      beamQuotaTitle: 'follow 5H/weekly quota threshold color',
      rimLabel: 'rim',
      rimTitle: 'cursor-following composer border glow: prism / theme / off',
      rimOff: 'off',
      rimPrism: 'prism',
      rimTheme: 'theme',
      rimOffTitle: 'disable cursor border glow (0 GPU)',
      rimPrismTitle: 'iridescent prism spectrum following cursor',
      rimThemeTitle: 'follow active theme brand color (--color-brand)',
      auraLabel: 'aura',
      auraTitle: 'Persistent static under-glow beneath the composer, sharing the beam color source. Alpha budget: beam ×0.66 · aura ×0.42 × fx intensity (0% kills both).',
      hideHud: 'hide HUD',
      showHudTitle: 'show HUD',
      /* native settings page card (upstream-aligned) */
      setTitle: 'PRISM optics suite',
      setDesc: 'Theme, HUD, composer beam & rim, thought subtitles — changes apply live.',
      setThemeDarkDesc: 'PRISM theme preset for the host dark appearance ("stock" keeps the host palette).',
      setThemeLightDesc: 'PRISM theme preset for the host light appearance ("stock" keeps the host palette).',
      motionLabel: 'motion',
      motionTitle: 'interaction motion: full / subtle (beam slows, rim fades) / off (beam & rim park, vial renders static)',
      motionFull: 'full',
      motionSubtle: 'subtle',
      motionOff: 'off',
      ambientLabel: 'fx intensity',
      ambientTitle: 'global optical intensity multiplied into the beam, rim and vial glow; 0 = zero GPU',
      setHideDesc: 'Fully hide the HUD (invisible). Bring it back: turn this switch off in Settings → PRISM.',
      hideHudTitle: 'Hide the HUD (gem pebble); click the pebble to restore.',
      /* settings center: tabs, presets, summary, config footnote, about */
      tabAppearance: 'appearance',
      tabFx: 'effects',
      tabModules: 'modules',
      tabThought: 'subtitles',
      tabConfig: 'config & about',
      tabAll: 'all',
      grpAppearance: 'appearance & layout',
      grpFx: 'optical effects',
      grpModules: 'function modules',
      grpThought: 'thought subtitles',
      grpConfig: 'config & about',
      presetLab: 'presets',
      presetFull: 'full effects',
      presetFocus: 'focus coding',
      presetSilent: 'silent & save',
      sumBeam: 'beam',
      sumRim: 'rim',
      sumBeamRim: 'beam+rim',
      sumAura: 'aura',
      sumAuraSuffix: '+aura',
      sumSilent: 'silent',
      lightScopeWarn: 'dark mode is active — applies once you switch to the light theme',
      cfgLab: 'config backup & reset',
      cfgDesc: 'Export covers the whitelisted keys only — the preference keys plus the seven config.json bridge keys — never the gateway token, composer drafts or thought caches. Import accepts the same schema (≤64KB); unknown keys are dropped and illegal values fall back to defaults.',
      cfgExport: 'export JSON',
      cfgImport: 'import restore',
      cfgReset: 'restore defaults',
      cfgCopy: 'copy',
      cfgApply: 'apply',
      cfgCopied: 'copied to clipboard',
      cfgCopyFail: 'copy failed — select the text and copy manually',
      cfgImportHint: 'paste an exported PRISM settings JSON, then press apply',
      cfgImportOk: 'applied {n} legal keys',
      cfgBad: 'invalid PRISM settings JSON',
      cfgOversize: 'rejected: larger than 64KB',
      cfgNone: 'no legal keys found in the payload',
      cfgResetDone: 'preferences restored to defaults',
      /* P1 config bridge: receipts + the seven config.json rows */
      cfgSaving: 'saving… (writing config.json)',
      cfgSaved: 'saved to config.json',
      cfgSaveFail: 'save failed',
      customCssLab: 'custom.css',
      customCssTitle: 'Hot-reload ~/Library/Application Support/zcode-prism/custom.css into host & sandbox iframes (≤256KB, non-symlink).',
      fontBodyLab: 'body font',
      fontBodyTitle: 'Override the host UI font (--font-sans) with a custom stack. KaTeX formula fonts are kept; PRISM floating chrome (HUD etc.) intentionally does not follow.',
      fontCodeLab: 'code font',
      fontCodeTitle: 'Override the host code font (--font-mono) with a custom stack. KaTeX formula fonts are kept.',
      fontHost: 'host',
      fontCustom: 'custom',
      fontInputPh: 'font stack, e.g. "SF Pro", system-ui, sans-serif',
      fontErrInvalid: 'invalid font stack — letters, digits, spaces, , - _ . quotes, parens only; ≤160 chars',
      peakBadgeLab: 'peak badges',
      peakBadgeTitle: 'Peak/off-peak reference credit & multiplier pills on Coding Plan GLM rows in the model selector.',
      unreadLab: 'unread title badge',
      unreadTitle: 'Prefix the window title with (N) when an agent turn completes while ZCode is unfocused; clears on focus.',
      quotaRefreshLab: 'manual quota refresh',
      quotaRefreshTitle: 'Adds a ↻ button to the context/quota popover that force-refreshes the 5h/weekly quota and reset cards; opening the popover also re-checks when the snapshot is older than 60s.',
      genFreshLab: 'generating window',
      genFreshTitle: 'How long HUD lanes and the TPS dashboard keep a session lit as "generating" after its last completed turn (tool phases stream no rows, so the flag rides the last completion). 30s flips off fast; 180s keeps long tool runs lit.',
      sandboxLab: 'sandbox theme sync',
      sandboxTitle: 'Sync active theme tokens into zcode-sandbox:// MCP App / Gen UI iframes.',
      omniModLab: 'Omni links',
      omniModTitle: 'Local streaming gateway + bare URL/path link activation (workbench viewer, context menu, open-with). Turning it off stops the gateway; the card can turn it back on.',
      tmLab: 'GLM subtitle model',
      tmTitle: 'Model for the GLM subtitle translation engine (coding plan quota). Default = glm-5.3-flash with thinking disabled.',
      tmDefault: 'default (glm-5.3-flash)',
      thDiagTitle: 'channel diagnostics',
      thDiagIdle: 'expand to check',
      thDiagProbing: 'probing gateway…',
      thDiagBadgeOk: 'OK',
      thDiagBadgeAuth: '401 auth',
      thDiagBadgeUnreach: 'unreachable',
      thDiagBadgeOff: 'disabled',
      thDiagOk: 'gateway reachable',
      thDiagAuth: 'authentication failed (HTTP 401)',
      thDiagUnreach: 'gateway unreachable',
      thDiagDisabled: 'gateway disabled (Omni module is off)',
      thDiagReprobe: 're-probe',
      thDiagStatSeg: 'segments',
      thDiagStatReq: 'requests',
      thDiagStatCache: 'cache hits',
      thDiagStatFails: 'failures',
      thDiagStatChars: 'chars',
      thDiagStatSkip: 'skipped',
      thDiagLastErr: 'last error',
      thDiagNone: 'none',
      thDiagLines: 'recent lines',
      thDiagNoLines: 'no translated lines yet',
      aboutBuilt: 'build',
      aboutRepoLab: 'repo',
      aboutDocLab: 'docs',
      aboutLicense: 'GPL-3.0 · clean-room implementation: upstream studied for mechanism only, zero code copied',
      aboutCredits: 'credits: the upstream Obsidian Prism settings center for the interaction reference',
      vialModeLabel: 'vial card',
      omniTargetLab: 'link opening',
      omniTargetTitle: 'Where Omni link hits open: in-workbench viewer panel or the system browser.',
      omniTargetPanel: 'workbench panel',
      omniTargetExternal: 'external browser',
      vialTitleInit: 'context usage',
      vialCompacted: 'context compacted · next turn refreshes',
      vialEmpty: 'no completed turn yet in this session',
      vialCtxPrefix: 'context ',
      vialHead: 'CONTEXT',
      vialSession: 'session',
      vialDraft: 'draft',
      vialCompactedSub: 'compacted · next turn refreshes the fill',
      vialFollowSub: 'following current session · capacity configurable',
      vialUsageLink: 'official usage console ↗',
      vialFill: 'fill',
      vialInput: 'input',
      vialOutput: 'output',
      vialCacheRw: 'cache r/w',
      vialAvgSpeed: 'avg speed',
      vialLastTurn: 'last turn',
      vialPeakSpeed: 'peak speed',
      vialTtft: 'TTFT',
      vialSubagents: 'subagents',
      vialSubActive: 'subagent active',
      vialSparkTurnsPrefix: 'recent ',
      vialSparkTurnsSuffix: ' turns',
      vialCacheClearedTip: 'cache cleared ',
      vialCacheDroppedTip: 'cache dropped ',
      vialCacheGapTip: ' · gap ',
      vialCacheClearedBadge: 'cache 0%',
      vialCacheDroppedBadge: 'cache drop',
      vialLastTurnAt: ' · last turn ',
      vialEstSub: 'current session · last request estimate',
      vialCtxTitle: 'Context window',
      vialUsedWord: 'used',
      vialLeftWord: 'left',
      vialTabQuota: 'quota',
      vialTabTrend: 'trend',
      vialTabCache: 'cache',
      vialTabProvider: 'provider',
      vialSessLab: 'this session',
      vialSessEmpty: 'no completed turns yet',
      vialSessIn: 'in {n} (cached {c})',
      vialSessOut: 'out',
      vialSessTurns: 'turns',
      vialSessSubag: ' (subagents)',
      vialSessCompacted: 'kept across compaction',
      vialSessKIn: 'INPUT',
      vialSessKCache: 'CACHED',
      vialSessKOut: 'OUTPUT',
      vialSessKTurns: 'TURNS',
      vialHitTurnsSuffix: ' turns (hit)',
      vialHitCum: 'avg hit rate',
      vialHitLast: 'last hit',
      vialHitMinRow: 'floor',
      vialHitMin: 'min',
      vialHitLegendInst: 'last 14 turns',
      vialHitLegendCum: 'session avg',
      vialEvtCleared: 'cache cleared',
      vialEvtDropped: 'cache dropped',
      vialEvtCold: 'cache cold start',
      vialEvtColdIdle: 'idle {t}',
      vialEvtColdRecompute: 'full recompute {n} tok',
      vialEvtColdWarm: 're-warmed {h}%',
      vialEvtColdSwitchCache: 'cache is per-model',
      vialEvtMore: 'events',
      vialEvtPopFoot: 'latest {n} events only · older ones live on the sparkline',
      vialEvtSwitch: 'model re-warm',
      vialEvtWarming: 're-warming',
      vialEvtRecoverNext: 'recovered next turn',
      vialEvtClean: 'no cache events',
      vialEvtCleanSub: 'hit rate steady across recent turns',
      vialEvtOpenTip: ' · click for cache tab',
      provBadgeThird: '3rd-party',
      provBadgeApiKey: 'API Key',
      planNameStart: 'Start Plan',
      provRowProvider: 'provider',
      provRowProtocol: 'protocol',
      provRowCap: 'context limit',
      provRowSession: 'session total',
      provCapConfig: 'config',
      provCapOverride: 'override',
      provCapDefault: 'default',
      provNoPlanNotePrefix: 'Served by ',
      provNoPlanNoteSuffix: ' — does not consume BigModel Coding Plan quota.',
      bgqTriggerPrefix: 'BigModel plan',
      bgqTriggerHint: 'bg quota',
      bgqTriggerOpen: 'open',
      bgqCardTitle: 'CODING PLAN · BG QUOTA',
      bgqCardNotePrefix: 'Excluded from current ',
      bgqCardNoteSuffix: ' model · account balance only',
      bgqCloseTip: 'Close floating quota card',
      vialModeVial: 'Vial',
      vialModeBar: 'Bar',
      vialModeTip: 'Toggle optical vial / slim bar view',
      vialGearTip: 'PRISM settings (works while HUD is minimized)',
      vialQuotaRefreshTip: 'Refresh quota & reset cards now',
      vialQuotaRefreshBusy: 'Refreshing quota…',
      vialQuotaRefreshDone: 'Quota refreshed',
      vialQuotaRefreshFail: 'Refresh failed — try again in a moment',
      vialQuotaRefreshPartialWait: 'Some sources did not update — retry in a moment',
      vialQuotaRefreshCached: 'Already up to date',
      qCredTipFresh: 'Last updated {t}',
      qCredTipStale: 'Stale · not refreshed for over two cycles (last good {t}) · forecasts paused',
      qCredTipInvalid: 'Invalid · the account or reset point changed · forecasts paused',
      qCredTipUnproven: 'Unproven this round · shown as history, not as the current window',
      qCredTipUnknown: 'No successful collection yet · blank is not zero',
      brkTitle: 'context sources',
      brkMessages: 'messages',
      brkInjections: 'runtime injections',
      brkSysSchemas: 'system & tool schemas',
      brkToolIo: 'tool calls & results',
      brkUnrecorded: 'earlier (not recorded)',
      brkSystemTools: 'system tools',
      brkMcpTools: 'MCP tools',
      caWastePill: 'tools {unused}/{total} unused · ~{tok}/turn',
      caWasteCleanPill: '{total} tools all used',
      caWastePurgedPill: 'tool audit · rollout purged',
      caInjPill: 'injections {n} ({g} types) · ~{tok}',
      caCardTitle: 'CONTEXT AUDIT',
      caTabWaste: 'Tool Schemas',
      caTabInject: 'Injections',
      caCloseTip: 'close (no Escape key)',
      caWasteSum: '{unused}/{total} never called · ~{tok}/turn wasted',
      caWasteTot: 'all schemas ~{tok}',
      caSortWaste: 'waste first',
      caSortSize: 'size',
      caSortCalls: 'calls',
      caOnlyUnused: 'unused (×0)',
      caUnusedTag: '×0 unused',
      caBadgeMcp: 'MCP',
      caBadgeBuiltin: 'built-in',
      caPurgedTitle: 'Model I/O rollout not found for this session',
      caPurgedHint: 'ZCode keeps rollout files for only the latest ~3 sessions by default. Only recorded tool call counts are shown:',
      caWasteEmpty: 'No unused tool schemas in this view.',
      caInjSum: '{n} runtime injections · ~{tok} total',
      caInjSource: 'source: synthetic parts',
      caInjGrouped: 'grouped',
      caInjTimeline: 'recent',
      caInjRepeated: '×{n} repeat',
      caInjExpandTip: 'click any row to inspect the injected snippet',
      caInjEmpty: 'No runtime injections recorded in scanned parts.',
      caCatSkills: 'Skill catalog',
      caCatInstructions: 'Project instructions',
      caCatDeferred: 'Deferred tool index',
      caCatSubagents: 'Subagent catalog',
      caCatTodo: 'TodoWrite nudge',
      caCatProgress: 'Progress nudge',
      caCatEnv: 'Environment info',
      caCatGit: 'Git status',
      caCatModel: 'Model identity',
      caCatDate: 'Current date',
      caCatOther: 'Runtime reminder',
      caOpenInspector: 'Context Inspector ›',
      caOpenInspectorTip: 'Open Omni Context Inspector for turn-by-turn growth, buckets & diff',
      caInspectorPill: 'Inspector ◫',
      caNoSessionToast: 'No active session ID for Context Inspector',
      vialMark80: '80% warning mark',
      vialBadgeOk: 'healthy',
      vialBadgeMid: 'moderate',
      vialBadgeBad: 'tight',
      /* compaction badge + panel (v0.21) */
      cmpBadgeIdle: '/compact',
      cmpBadgeWarn: '/compact {pct}%',
      cmpBadgeBusy: '/compact compacting…',
      cmpBadgeDonePrefix: '✓ compacted ',
      cmpBadgeDoneArrow: '→',
      cmpPanelTitle: 'compaction panel',
      cmpThresholdLab: 'auto-compact threshold (host value · read-only)',
      cmpThresholdHint: '{tok} tok = {win} window × {pct}% · from the latest compaction row autoCompactThreshold',
      cmpThresholdNone: 'no compaction recorded yet in this session — host threshold unknown',
      cmpWarnLineLab: 'compaction warn line',
      cmpWarnLineHint: 'visual-only vial mark + badge tint; does not affect the host',
      cmpHistoryLab: 'compaction history',
      cmpHistorySession: 'this session · {n} in the last 4h',
      cmpHistoryAll: 'all sessions · newest first',
      cmpHistoryEmpty: 'no compaction in this session yet',
      cmpEvtAuto: 'auto compact',
      cmpEvtManual: 'manual /compact',
      cmpEvtReactive: 'reactive compact (context overflow)',
      cmpEvtPartial: 'partial compact',
      cmpEvtMemory: 'session-memory compact',
      cmpEvtRunning: 'compacting…',
      cmpEvtReasonCtx: 'trigger: context limit',
      cmpEvtReasonOther: 'trigger: {reason}',
      cmpEvtMsgsSuffix: ' turns summarized',
      cmpMoreLink: 'all compactions · {n} ›',
      cmpPanelClose: 'close (no Escape key)',
      /* C-case submit flow (v0.21.1): badge → confirm card, panel CTA → inline bar */
      cmpSubmitTitle: 'compact context',
      cmpSubmitBody: 'Used {used} of {total}. The conversation history will be summarized to free context window space; usage drops afterwards.',
      cmpSubmitBodyPlain: 'The conversation history will be summarized to free context window space; usage drops afterwards.',
      cmpSubmitHint: 'Compaction usually takes 2–4 minutes with no progress indicator. Don\'t send new messages or stop during it — that cancels it.',
      cmpSubmitConfirm: 'Compact',
      cmpSubmitCancel: 'Cancel',
      cmpSubmitErrBusy: 'A reply is being generated; wait for it to finish before compacting',
      cmpSubmitErrSend: 'Send button is unavailable right now (a reply may be running)',
      cmpSubmitErrDraft: 'The composer has an unsent draft; send or clear it before compacting',
      cmpSubmitErrChannel: 'No available submit channel (ZCode desktop required)',
      cmpSubmitErrRetry: 'Submit failed; please try again',
      cmpSubmitPanelLink: 'open compaction panel ›',
      cmpSubmitCta: 'compact context',
      cmpSubmitInlineAsk: 'Compact the current conversation history? Compaction takes 2–4 minutes with no progress feedback; do not send new messages or stop during it.',
      cmpSubmitInlineOk: 'confirm compact',
      cmpSubmitBusy: 'submitted, compacting…',
      vialModelLab: 'model',
      vialCacheHit: 'cache',
      vialDockRingTip: 'open context & quota panel',
      resetCard5h: '5H RESET CARD',
      resetCardWeek: 'WEEKLY RESET CARD',
      resetExpiresAt: 'expires at',
      resetNearestAt: 'next expiry',
      resetCountdown: 'expires in',
      resetNearestIn: 'next in',
      resetExpired: 'expired',
      resetNoExpiry: 'no expiry',
      resetAllCards: 'all cards',
      resetMoreSuffix: ' more',
      resetNoExpiryCountSuffix: ' no expiry',
      quotaFcExhaustPrefix: 'exhausts in ~',
      quotaFcExhaustSuffix: '',
      quotaFcPacePrefix: 'at current pace, ~',
      quotaFcPaceSuffix: '% by reset',
      quotaFcIdle: 'no usage in this window',
      hudSubToday: 'subagents ',
      hudLanesLab: 'session speed',
      hudLanesOpen: 'dashboard',
      hudLanesEmpty: 'no sessions in 24h',
      hudLanesNone: 'no sessions generating',
      dashPoolEmpty: 'no sessions in this view',
      laneSegsSuffix: ' segs',
      laneCumSuffix: ' · ',
      laneSwarmTip: 'subagent swarm: ',
      swarmOf: '/',
      swarmUnit: ' swarm',
      dashTitle: 'token speed · per session',
      dashLive: 'live',
      dashChip24h: 'sessions (24h)',
      dashChipGen: 'generating',
      dashChipGenTip: 'the main session or its subagent swarm is working: covers tool phases and the settle window after the last turn — it does not mean a request is still in flight',
      genSubTip: 'the main session is idle — its subagent swarm is still working',
      dashChipActive: 'active (<10min)',
      dashChipCum: 'cumulative output',
      dashPoolLab: 'session lanes',
      dashBigSuffix: 'tok/s · last segment',
      dashMetaPeak: 'peak ',
      dashMetaSwarm: ' · swarm ',
      dashCardAvg: 'recent avg',
      dashCardPeak: 'recent peak',
      dashCardCum: 'session output',
      dashCardReqs: 'session requests',
      dashCurveLab: 'generation speed',
      dashCurveSpan: 'last ',
      dashCurveSegs: ' segments',
      dashSwarmLab: 'subagent swarm',
      dashSwarmRunSuffix: ' running',
      dashClose: 'collapse',
      subCardTitle: 'SUBAGENTS',
      subSortTokens: 'tokens',
      subSortSpeed: 'speed',
      subSortCtx: 'ctx',
      subColType: 'type',
      subColTask: 'task',
      subColTurns: 'turns',
      subColSpeed: 'speed',
      subColTokens: 'tokens',
      subColCtx: 'ctx',
      subAvgLab: 'avg ',
      subPeakLab: 'peak ',
      subMaxCtxLab: 'max ctx ',
      subTruncTip: ' · top 16 by tokens',
      subTruncFootPrefix: 'top 16 by tokens / ',
      subTruncFootSuffix: ' total',
      subUnitCount: '',
      subTipLast: 'last ',
      subTipPeak: 'peak ',
      subTipTtft: 'TTFT ',
      subTipAgo: 'active ',
      subAgentGeneral: 'general'
    },
    zh: {
      settingsTitle: '设置',
      collapseTitle: '收起',
      expandTitle: '展开',
      waitData: '等待数据…',
      noData: '暂无数据',
      errDb: '数据库读取失败',
      errQuota: '配额拉取失败',
      quotaRowUsedTitle: '正计（已用额度）',
      quotaRowRemTitle: '倒计（剩余额度）',
      row5h: '5小时',
      rowWeek: '每周',
      rowMcp: 'MCP 今日',
      rowReset: '重置卡',
      rowToday: '今日',
      rowSpeed: '速度',
      rowEffort: '思考强度',
      inTok: '输入 ',
      outTok: '输出 ',
      cacheTok: '缓存 ',
      reqUnit: ' 次',
      ttft: '首字 ',
      speedAvgTip: '会话均速 ',
      speedLastTip: '上轮 ',
      speedTurnsTip: ' 轮',
      speedSubTip: '子代理 ',
      metricScopeTip: '速度仅统计已完成的轮次；历史数据不随时间失效',
      metricTtftTip: '最近一个有效测速样本的首字延迟',
      syncNow: '刚刚同步',
      syncAgoPrefix: '',
      syncAgoSuffix: '秒前同步',
      effortTipPrefix: '思考强度 · ',
      effortTipSuffix: '（桥接原生滑块，点击切换）',
      scopeDark: '深色',
      scopeLight: '浅色',
      themeStock: '原生',
      foldLabel: '折叠',
      foldTitle: '代码块折叠高度阈值',
      foldDecTitle: '降低折叠阈值',
      foldIncTitle: '提高折叠阈值',
      hudWidthLab: '面板宽度',
      hudWidthTitle: 'HUD 面板宽度：面板不再随今日模型名变长而变宽',
      stepDecTitle: '调小',
      stepIncTitle: '调大',
      quotaLabel: '额度',
      quotaTitle: '额度统计方式：正计（已用）/ 倒计（剩余）',
      quotaUsed: '正计',
      quotaRem: '倒计',
      quotaUsedTitle: '正计：显示已用 / 总额',
      quotaRemTitle: '倒计：显示剩余百分比与余量 / 总额',
      layerLabel: '层级',
      layerTitle: '浮层层级：置顶（默认，盖住宿主弹层）/ 普通（宿主弹层可盖住）',
      layerTop: '置顶',
      layerNormal: '普通',
      layerTopTitle: '置顶：统计面板与水位计浮在宿主弹窗、菜单之上',
      layerNormalTitle: '普通：宿主弹窗/菜单可盖住统计面板与水位计（召唤面板不受影响）',
      langLabel: '语言',
      langTitle: '界面语言（统计面板、水位胶囊与设置卡）：跟随系统 / 中文 / EN',
      langAuto: '跟随系统',
      subLabel: '字幕',
      subTitle: '思考字幕：双语 / 沉浸 / 关',
      subModeTitle: '思考字幕：点击切换 双语 → 沉浸 → 关',
      subOff: '关',
      subBi: '双语',
      subImm: '沉浸',
      engLabel: '引擎',
      engTitle: '翻译引擎：机翻（免费）/ GLM（消耗额度）',
      engBtnTitle: '翻译引擎：机翻 = 免费机翻，GLM = Coding Plan 模型',
      engMt: '机翻',
      engGlm: 'GLM',
      triggerLab: '触发时机',
      triggerTitle: '字幕触发时机：流式实时 = 思考流式期间实时翻译；按需档：展开思考块才开始翻译，流式期只缓存。',
      trigStream: '流式实时',
      trigExpand: '展开按需',
      beamLabel: '流光',
      beamTitle: '输入框工作流光（可选）：关 / 主题色 / 配额色',
      beamOff: '关',
      beamTheme: '主题色',
      beamQuota: '配额色',
      beamOffTitle: '关闭工作流光（零 GPU 占用）',
      beamThemeTitle: '跟随当前主题品牌色（--color-brand）',
      beamQuotaTitle: '按 5H / 周配额阈值自动切换状态色',
      rimLabel: '边框',
      rimTitle: '跟随鼠标的对话框棱镜边框高光：棱镜 / 主题色 / 关',
      rimOff: '关',
      rimPrism: '棱镜',
      rimTheme: '主题色',
      rimOffTitle: '关闭鼠标跟随边框高光（零 GPU 占用）',
      rimPrismTitle: '跟随鼠标的彩虹棱镜光谱边框',
      rimThemeTitle: '跟随当前主题品牌色（--color-brand）',
      auraLabel: '底光',
      auraTitle: '输入框常驻静态底光，与流光共用同一色源。alpha 预算：流光 ×0.66 · 底光 ×0.42 × 光效强度（0 档全灭）。',
      hideHud: '隐藏面板',
      showHudTitle: '唤回面板',
      /* 原生设置页卡（与上游一致） */
      setTitle: 'PRISM 光学套件',
      setDesc: '主题、HUD、工作光束与描边、思考字幕等 PRISM 注入层设置，改动即时生效。',
      setThemeDarkDesc: '宿主深色外观下的 PRISM 主题预设（「原生」保持宿主配色）。',
      setThemeLightDesc: '宿主浅色外观下的 PRISM 主题预设（「原生」保持宿主配色）。',
      motionLabel: '动效',
      motionTitle: '交互动效：完整 / 克制（流光降速、边框减淡）/ 关闭（流光与边框停画、试管静态渲染）',
      motionFull: '完整',
      motionSubtle: '克制',
      motionOff: '关闭',
      ambientLabel: '光效强度',
      ambientTitle: '统一乘在流光、边框与试管辉光上的强度；0 档等同零 GPU',
      setHideDesc: '完全隐藏 HUD（不可见）。恢复方式：回设置页关掉本开关。',
      hideHudTitle: '隐藏 HUD（收成 ◆ 珠子），点珠子恢复。',
      /* 设置中心：页签、场景预设、折叠摘要、配置页脚、关于区 */
      tabAppearance: '外观',
      tabFx: '光效',
      tabModules: '功能模块',
      tabThought: '思考字幕',
      tabConfig: '配置与关于',
      tabAll: '全部',
      grpAppearance: '外观与版面',
      grpFx: '光效',
      grpModules: '功能模块',
      grpThought: '思考字幕',
      grpConfig: '配置与关于',
      presetLab: '场景预设',
      presetFull: '完整光效',
      presetFocus: '专注编码',
      presetSilent: '静默省电',
      sumBeam: '流光',
      sumRim: '边框',
      sumBeamRim: '流光+边框',
      sumAura: '底光',
      sumAuraSuffix: '+底光',
      sumSilent: '静默',
      lightScopeWarn: '当前处于深色模式，切换至浅色主题后生效',
      cfgLab: '配置备份与重置',
      cfgDesc: '导出仅含白名单键——偏好键加七个 config.json 桥接键，绝不含网关 token、草稿正文与思考译文缓存；导入接受同一 schema（≤64KB），未知键丢弃，非法值回落默认。',
      cfgExport: '导出配置 JSON',
      cfgImport: '导入恢复',
      cfgReset: '恢复默认',
      cfgCopy: '复制',
      cfgApply: '应用',
      cfgCopied: '已复制到剪贴板',
      cfgCopyFail: '复制失败，请手动全选复制',
      cfgImportHint: '粘贴导出的 PRISM 设置 JSON 后点「应用」',
      cfgImportOk: '已应用 {n} 个合法键',
      cfgBad: 'PRISM 设置 JSON 无效',
      cfgOversize: '已拒绝：超过 64KB',
      cfgNone: '没有可导入的合法键',
      cfgResetDone: '已恢复默认偏好',
      /* P1 配置桥：回执 + 七个 config.json 行 */
      cfgSaving: '保存中…（写入 config.json）',
      cfgSaved: '已写入 config.json',
      cfgSaveFail: '保存失败',
      customCssLab: 'custom.css',
      customCssTitle: '热重载 ~/Library/Application Support/zcode-prism/custom.css 进宿主与沙盒 iframe（≤256KB，拒绝符号链接）。',
      fontBodyLab: '正文字体',
      fontBodyTitle: '用自定义字体栈覆写宿主正文字体（--font-sans）；KaTeX 公式字体保留，PRISM 浮层（HUD 等）字体不随动。',
      fontCodeLab: '代码字体',
      fontCodeTitle: '用自定义字体栈覆写宿主代码字体（--font-mono）；KaTeX 公式字体保留。',
      fontHost: '跟随宿主',
      fontCustom: '自定义',
      fontInputPh: '字体栈，如 "PingFang SC", system-ui, sans-serif',
      fontErrInvalid: '非法字体栈——仅允许字母/数字/空格/，- _ . 引号与括号，≤160 字符',
      peakBadgeLab: '峰谷徽标',
      peakBadgeTitle: '模型选择器中 Coding Plan GLM 行的峰谷参考额度与倍率胶囊。',
      unreadLab: '后台未读标题',
      unreadTitle: 'ZCode 失焦期间代理轮次完成时在窗口标题前缀 (N)，聚焦后清除。',
      quotaRefreshLab: '配额手动刷新',
      quotaRefreshTitle: '在上下文/配额弹卡标题行加 ↻ 按钮，强制从服务端刷新 5 小时/每周额度与重置卡；弹卡打开时若快照超过 60 秒也会自动拉取。',
      genFreshLab: '生成中判定窗口',
      genFreshTitle: 'HUD 泳道与 TPS 仪表盘在会话最后一轮完成后继续亮「生成中」的时长（工具执行阶段不产生流式行，标志只能骑在最后一轮完成上）。30s 熄灯快；180s 长工具运行全程常亮。',
      sandboxLab: '沙盒主题同步',
      sandboxTitle: '把当前主题 token 同步进 zcode-sandbox:// 的 MCP App / Gen UI iframe。',
      omniModLab: 'Omni 链接',
      omniModTitle: '本地流式网关与裸 URL/路径链接激活（检视台、右键菜单、打开方式）。关闭即停网关，之后仍可在卡上重新打开。',
      tmLab: 'GLM 字幕模型',
      tmTitle: 'GLM 字幕翻译引擎使用的模型（消耗编码套餐额度）。默认 = glm-5.3-flash（关闭思考）。',
      tmDefault: '默认（glm-5.3-flash）',
      thDiagTitle: '通道诊断',
      thDiagIdle: '展开检测',
      thDiagProbing: '探测中…',
      thDiagBadgeOk: '可达',
      thDiagBadgeAuth: '鉴权失败',
      thDiagBadgeUnreach: '不可达',
      thDiagBadgeOff: '未启用',
      thDiagOk: '网关可达',
      thDiagAuth: '鉴权失败（HTTP 401）',
      thDiagUnreach: '网关不可达',
      thDiagDisabled: '网关未启用（Omni 模块已关闭）',
      thDiagReprobe: '重新探测',
      thDiagStatSeg: '分段',
      thDiagStatReq: '请求',
      thDiagStatCache: '缓存命中',
      thDiagStatFails: '失败',
      thDiagStatChars: '字符',
      thDiagStatSkip: '跳过',
      thDiagLastErr: '最近错误',
      thDiagNone: '无',
      thDiagLines: '最近译文',
      thDiagNoLines: '暂无译文记录',
      aboutBuilt: '构建',
      aboutRepoLab: '仓库',
      aboutDocLab: '文档',
      aboutLicense: 'GPL-3.0 · 净室实现：仅研读上游公开机制，不含其任何代码',
      aboutCredits: '致谢：上游 Obsidian Prism 设置中心提供交互参考',
      vialModeLabel: '试管样式',
      omniTargetLab: '链接打开',
      omniTargetTitle: 'Omni 链接命中后的打开方式：检视台内嵌面板或系统浏览器。',
      omniTargetPanel: '检视台面板',
      omniTargetExternal: '外部浏览器',
      vialTitleInit: '上下文水位',
      vialCompacted: '上下文已压缩 · 下轮对话刷新',
      vialEmpty: '当前会话暂无已完成轮次',
      vialCtxPrefix: '上下文 ',
      vialHead: '上下文',
      vialSession: '会话',
      vialDraft: '草稿',
      vialCompactedSub: '已压缩 · 下一轮对话后刷新水位',
      vialFollowSub: '跟随当前会话 · 容量可配置',
      vialUsageLink: '官方用量控制台 ↗',
      vialFill: '已用',
      vialInput: '输入',
      vialOutput: '输出',
      vialCacheRw: '缓存 读/写',
      vialAvgSpeed: '平均速度',
      vialLastTurn: '上轮速度',
      vialPeakSpeed: '稳健峰值',
      vialTtft: '首字延迟',
      vialSubagents: '子代理',
      vialSubActive: '子代理运行中',
      vialSparkTurnsPrefix: '近 ',
      vialSparkTurnsSuffix: ' 轮吞吐',
      vialCacheClearedTip: '缓存清空 ',
      vialCacheDroppedTip: '缓存骤降 ',
      vialCacheGapTip: ' · 间隔 ',
      vialCacheClearedBadge: '缓存归零',
      vialCacheDroppedBadge: '缓存骤降',
      vialLastTurnAt: ' · 上轮 ',
      vialEstSub: '当前会话 · 最近一次请求估算',
      vialCtxTitle: '上下文窗口',
      vialUsedWord: '已用',
      vialLeftWord: '剩余',
      vialTabQuota: '额度',
      vialTabTrend: '趋势',
      vialTabCache: '缓存',
      vialTabProvider: '提供商',
      vialSessLab: '本次会话',
      vialSessEmpty: '尚无完成轮次',
      vialSessIn: '入 {n}（缓存 {c}）',
      vialSessOut: '出',
      vialSessTurns: '轮',
      vialSessSubag: '（子代理）',
      vialSessCompacted: '累计跨压缩保留',
      vialSessKIn: '输入',
      vialSessKCache: '其中缓存',
      vialSessKOut: '输出',
      vialSessKTurns: '轮次',
      vialHitTurnsSuffix: ' 轮命中',
      vialHitCum: '平均命中率',
      vialHitLast: '上轮命中',
      vialHitMinRow: '谷值',
      vialHitMin: 'min',
      vialHitLegendInst: '近 14 轮瞬时',
      vialHitLegendCum: '会话累计',
      vialEvtCleared: '缓存归零',
      vialEvtDropped: '缓存骤降',
      vialEvtCold: '缓存冷启动',
      vialEvtColdIdle: '空闲 {t}',
      vialEvtColdRecompute: '全量重算 {n} tok',
      vialEvtColdWarm: '次轮回暖 {h}%',
      vialEvtColdSwitchCache: '缓存按模型隔离',
      vialEvtMore: '条事件',
      vialEvtPopFoot: '仅保留最近 {n} 条 · 更早事件见曲线标记',
      vialEvtSwitch: '切模型重预热',
      vialEvtWarming: '预热中',
      vialEvtRecoverNext: '下一轮已恢复',
      vialEvtClean: '近期无缓存事件',
      vialEvtCleanSub: '近几轮命中率平稳',
      vialEvtOpenTip: ' · 点击查看缓存页',
      provBadgeThird: '第三方',
      provBadgeApiKey: '按量直连',
      planNameStart: '体验套餐',
      provRowProvider: '提供商',
      provRowProtocol: '协议类型',
      provRowCap: '容量上限',
      provRowSession: '本会话累计',
      provCapConfig: '配置校准',
      provCapOverride: '自定义覆写',
      provCapDefault: '默认',
      provNoPlanNotePrefix: '当前模型由 ',
      provNoPlanNoteSuffix: ' 提供，不消耗 BigModel Coding Plan 额度。',
      bgqTriggerPrefix: 'BigModel 套餐',
      bgqTriggerHint: '后台余量',
      bgqTriggerOpen: '浮卡已开',
      bgqCardTitle: 'CODING PLAN · 后台余量',
      bgqCardNotePrefix: '不计入当前 ',
      bgqCardNoteSuffix: ' 模型 · 仅显示已登录账号余量',
      bgqCloseTip: '收起浮卡',
      vialModeVial: '实体试管',
      vialModeBar: '极简长条',
      vialModeTip: '切换卡片内实体试管 / 极简长条视图',
      vialGearTip: 'PRISM 设置（HUD 珠子化时可直接从这里进）',
      vialQuotaRefreshTip: '立即刷新额度与重置卡',
      vialQuotaRefreshBusy: '正在刷新额度…',
      vialQuotaRefreshDone: '额度已刷新',
      vialQuotaRefreshFail: '刷新失败，稍后再试',
      vialQuotaRefreshPartialWait: '部分来源未更新，稍后再试',
      vialQuotaRefreshCached: '已是最新',
      qCredTipFresh: '上次成功 {t}',
      qCredTipStale: '陈旧 · 超过两个采集周期未更新（上次成功 {t}）· 预测已停用',
      qCredTipInvalid: '已失效 · 账号或重置点已变更 · 预测已停用',
      qCredTipUnproven: '本轮未被证明 · 按历史值展示，不代表当前窗口',
      qCredTipUnknown: '该来源尚未成功采集 · 空白不等于零',
      brkTitle: '上下文来源',
      brkMessages: '对话消息',
      brkInjections: '隐式注入',
      brkSysSchemas: '系统与定义',
      brkToolIo: '工具调用与返回',
      brkUnrecorded: '更早消息(未记录)',
      brkSystemTools: '系统工具',
      brkMcpTools: 'MCP 工具',
      caWastePill: '工具定义 {unused}/{total} 未用 · ≈{tok}/轮',
      caWasteCleanPill: '{total} 个工具全命中',
      caWastePurgedPill: '工具定义 · 记录已清理',
      caInjPill: '↳ 注入 {n} 条 ({g} 类) · ≈{tok}',
      caCardTitle: '上下文体检',
      caTabWaste: '工具定义',
      caTabInject: '隐式注入',
      caCloseTip: '关闭(不派发 Escape)',
      caWasteSum: '未调用 {unused}/{total} · 每轮白占 ≈{tok}',
      caWasteTot: '全部定义 ≈{tok}',
      caSortWaste: '浪费优先',
      caSortSize: '按大小',
      caSortCalls: '按调用',
      caOnlyUnused: '仅看未用 (×0)',
      caUnusedTag: '×0 未用',
      caBadgeMcp: 'MCP',
      caBadgeBuiltin: '内置',
      caPurgedTitle: '未找到本会话的模型 I/O 记录文件',
      caPurgedHint: 'ZCode 默认仅保留最近约 3 个会话的 rollout 记录，无法读取发往模型的 tools 定义体积，仅展示已记录的调用次数:',
      caWasteEmpty: '当前筛选下无未调用工具定义。',
      caInjSum: '共 {n} 次运行时注入 · 累计 ≈{tok}',
      caInjSource: '来源: synthetic 标记',
      caInjGrouped: '同类合并',
      caInjTimeline: '最近逐条',
      caInjRepeated: '×{n} 重复',
      caInjExpandTip: '点击任意行可展开注入原文片段',
      caInjEmpty: '当前扫描范围内无运行时隐式注入。',
      caCatSkills: 'Skill 清单',
      caCatInstructions: '项目指令 (AGENTS/CLAUDE)',
      caCatDeferred: '延迟工具目录',
      caCatSubagents: '子代理列表',
      caCatTodo: 'TodoWrite 提醒',
      caCatProgress: '进度更新提醒',
      caCatEnv: '运行环境信息',
      caCatGit: 'Git 工作区状态',
      caCatModel: '模型身份声明',
      caCatDate: '当前日期',
      caCatOther: '其他运行时注入',
      caOpenInspector: '全景检视 ›',
      caOpenInspectorTip: '在 Omni 独立检视台查看逐轮增长、增量 Diff 与上下文浏览器',
      caInspectorPill: '全景检视 ◫',
      caNoSessionToast: '当前暂无活跃会话 ID，无法打开全景检视',
      vialMark80: '80% 警戒线',
      vialBadgeOk: '充裕',
      vialBadgeMid: '适中',
      vialBadgeBad: '偏紧',
      /* 压缩徽章与面板(v0.21) */
      cmpBadgeIdle: '/compact',
      cmpBadgeWarn: '/compact {pct}%',
      cmpBadgeBusy: '/compact 压缩中…',
      cmpBadgeDonePrefix: '✓ 已压缩 ',
      cmpBadgeDoneArrow: '→',
      cmpPanelTitle: '压缩面板',
      cmpThresholdLab: '自动压缩阈值(宿主真值 · 只读)',
      cmpThresholdHint: '{tok} tok = {win} 窗口 × {pct}% · 来自最近一次 compaction 行 autoCompactThreshold',
      cmpThresholdNone: '本会话暂无压缩记录 · 宿主阈值未知',
      cmpWarnLineLab: '压缩预警线',
      cmpWarnLineHint: '试管刻度 + 徽章变色的视觉阈值,纯本地,不影响宿主',
      cmpHistoryLab: '压缩历史',
      cmpHistorySession: '本会话 · 近 4h {n} 次',
      cmpHistoryAll: '全部会话 · 最近在前',
      cmpHistoryEmpty: '本会话暂无压缩',
      cmpEvtAuto: '自动压缩',
      cmpEvtManual: '手动 /compact',
      cmpEvtReactive: '被动压缩(上下文超限)',
      cmpEvtPartial: '部分压缩',
      cmpEvtMemory: '会话记忆压缩',
      cmpEvtRunning: '压缩中…',
      cmpEvtReasonCtx: '触发:上下文达限',
      cmpEvtReasonOther: '触发:{reason}',
      cmpEvtMsgsSuffix: ' 轮摘要',
      cmpMoreLink: '全部压缩记录 · {n} 次 ›',
      cmpPanelClose: '关闭(不派发 Escape)',
      /* C 档提交链(v0.21.1):徽章→确认卡;面板 CTA→原地确认条 */
      cmpSubmitTitle: '压缩上下文',
      cmpSubmitBody: '当前已用 {used} / 总量 {total}。将把会话历史总结压缩以释放上下文窗口,压缩后上下文占比会回落。',
      cmpSubmitBodyPlain: '将把会话历史总结压缩以释放上下文窗口,压缩后上下文占比会回落。',
      cmpSubmitHint: '压缩通常需要 2-4 分钟且没有进度反馈,期间请勿发送新消息或点停止——那会取消压缩。',
      cmpSubmitConfirm: '压缩',
      cmpSubmitCancel: '取消',
      cmpSubmitErrBusy: '正在生成回复,请等待完成后再压缩',
      cmpSubmitErrSend: '发送键当前不可用(可能正在生成回复)',
      cmpSubmitErrDraft: '输入框有未发送草稿,请先发送或清空后再压缩',
      cmpSubmitErrChannel: '未找到可用的提交通道(需 ZCode 桌面端)',
      cmpSubmitErrRetry: '发送失败,请重试',
      cmpSubmitPanelLink: '查看压缩面板 ›',
      cmpSubmitCta: '压缩上下文',
      cmpSubmitInlineAsk: '确认压缩当前会话历史?压缩需 2-4 分钟且无进度反馈,期间请勿发送新消息或点停止。',
      cmpSubmitInlineOk: '确认压缩',
      cmpSubmitBusy: '已提交,压缩进行中…',
      vialModelLab: '当前模型',
      vialCacheHit: '缓存',
      vialDockRingTip: '打开上下文与配额面板',
      resetCard5h: '5小时重置卡',
      resetCardWeek: '周重置卡',
      resetExpiresAt: '过期时间',
      resetNearestAt: '最近过期',
      resetCountdown: '剩余时间',
      resetNearestIn: '最近剩余',
      resetExpired: '已过期',
      resetNoExpiry: '无过期时间',
      resetAllCards: '全部重置卡',
      resetMoreSuffix: ' 张更多',
      resetNoExpiryCountSuffix: ' 张无期限',
      quotaFcExhaustPrefix: '约 ',
      quotaFcExhaustSuffix: '后耗尽',
      quotaFcPacePrefix: '按当前节奏，重置时约用到 ',
      quotaFcPaceSuffix: '%',
      quotaFcIdle: '本窗口暂无用量',
      hudSubToday: '子代理 ',
      hudLanesLab: '会话速率',
      hudLanesOpen: '仪表盘',
      hudLanesEmpty: '24h 内无会话',
      hudLanesNone: '暂无生成中的会话',
      dashPoolEmpty: '当前视图无会话',
      laneSegsSuffix: ' 段',
      laneCumSuffix: ' · 累计 ',
      laneSwarmTip: '子代理蜂群：',
      swarmOf: '/',
      swarmUnit: ' 蜂群',
      dashTitle: 'token 速率 · 每会话',
      dashLive: '实时',
      dashChip24h: '24h 内会话',
      dashChipGen: '生成中',
      dashChipGenTip: '主会话或其子代理蜂群任一在跑：含工具执行阶段及完成后的判定窗口，不代表请求一定仍在途',
      genSubTip: '主会话已停，子代理蜂群仍在跑',
      dashChipActive: '活跃 (10 分钟内)',
      dashChipCum: '各会话累计输出',
      dashPoolLab: '会话泳道',
      dashBigSuffix: 'tok/s · 最近一段速率',
      dashMetaPeak: '峰 ',
      dashMetaSwarm: ' · 子代理 ',
      dashCardAvg: '近段均值',
      dashCardPeak: '近段峰值',
      dashCardCum: '会话累计输出',
      dashCardReqs: '会话请求数',
      dashCurveLab: '生成速率曲线',
      dashCurveSpan: '近 ',
      dashCurveSegs: ' 段',
      dashSwarmLab: '子代理蜂群',
      dashSwarmRunSuffix: ' 运行中',
      dashClose: '收起',
      subCardTitle: '子代理明细',
      subSortTokens: 'token',
      subSortSpeed: '速度',
      subSortCtx: '水位',
      subColType: '类型',
      subColTask: '任务',
      subColTurns: '轮数',
      subColSpeed: '速度',
      subColTokens: 'token',
      subColCtx: '水位',
      subAvgLab: '均速 ',
      subPeakLab: '峰值 ',
      subMaxCtxLab: '水位最高 ',
      subTruncTip: ' · 列表按 token 取前 16',
      subTruncFootPrefix: '按 token 显示前 16 / 共 ',
      subTruncFootSuffix: '',
      subUnitCount: ' 个',
      subTipLast: '上轮 ',
      subTipPeak: '稳健峰值 ',
      subTipTtft: '首字 ',
      subTipAgo: '最近活跃 ',
      subAgentGeneral: '通用'
    }
  };
  /* uiLangPref keeps the stored choice ('auto' follows the OS/browser
   * language); uiLang is always the resolved 'en'|'zh' the renderers read. */
  var uiLangPref = 'en';
  var uiLang = 'en';
  try {
    var savedLang = localStorage.getItem(LS_LANG_KEY);
    if (savedLang === 'auto' || savedLang === 'en' || savedLang === 'zh') uiLangPref = savedLang;
  } catch (e) {}
  var zpResolveLang = function (pref) {
    if (pref === 'zh' || pref === 'en') return pref;
    var nav = '';
    try { nav = String(navigator.language || (navigator.languages && navigator.languages[0]) || ''); } catch (e) {}
    return /^zh($|[-_])/i.test(nav) ? 'zh' : 'en';
  };
  uiLang = zpResolveLang(uiLangPref);
  var quotaMode = 'used';
  try {
    var savedQM = localStorage.getItem(LS_QUOTA_MODE_KEY);
    if (savedQM === 'used' || savedQM === 'remaining') quotaMode = savedQM;
  } catch (e) {}
  var layerMode = 'top';
  try {
    if (localStorage.getItem(LS_LAYER_KEY) === 'normal') layerMode = 'normal';
  } catch (e) {}
  var beamMode = 'off';
  try {
    var savedBeam = localStorage.getItem(LS_BEAM_KEY);
    if (savedBeam === 'off' || savedBeam === 'theme' || savedBeam === 'quota') beamMode = savedBeam;
  } catch (e) {}
  var rimMode = 'prism';
  try {
    var savedRim = localStorage.getItem(LS_RIM_KEY);
    if (savedRim === 'off' || savedRim === 'prism' || savedRim === 'theme') rimMode = savedRim;
  } catch (e) {}
  /* P2 axes: motionLevel gates animation (off parks every rAF), and
   * ambientIntensity (0/35/70/100) scales the optical alpha of the beam,
   * rim and vial glow. Defaults preserve pre-P2 behavior (full / 100). */
  var motionLevel = 'full';
  try {
    var savedMotion = localStorage.getItem(LS_MOTION_KEY);
    if (savedMotion === 'off' || savedMotion === 'subtle' || savedMotion === 'full') motionLevel = savedMotion;
  } catch (e) {}
  var ambientIntensity = 100;
  try {
    var savedAmb = parseInt(localStorage.getItem(LS_AMBIENT_KEY), 10);
    if (savedAmb === 0 || savedAmb === 35 || savedAmb === 70 || savedAmb === 100) ambientIntensity = savedAmb;
  } catch (e) {}
  /* composer persistent under-glow (C 同源分层): a static layer sharing the
   * beam color pipeline; 'on' splits the alpha budget (beam ×0.66 / aura
   * ×0.42 × ambient). Default off. */
  var auraMode = 'off';
  try {
    if (localStorage.getItem(LS_AURA_KEY) === 'on') auraMode = 'on';
  } catch (e) {}
  var uiT = function (k) {
    var pack = UI_I18N[uiLang] || UI_I18N.en;
    return pack[k] != null ? pack[k] : (UI_I18N.en[k] || k);
  };
  /* uiT with {placeholder} interpolation (v0.21): uiTF('cmpBadgeWarn', {pct: 90}) */
  var uiTF = function (k, args) {
    var s = uiT(k);
    if (args && typeof s === 'string') {
      for (var a in args) {
        if (Object.prototype.hasOwnProperty.call(args, a)) {
          s = s.split('{' + a + '}').join(String(args[a]));
        }
      }
    }
    return s;
  };
  var normUiLang = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'auto' || s === 'system' || s === '跟随系统') return 'auto';
    if (s === 'zh' || s === 'zh-cn' || s === 'zh-hans' || s === 'cn' || s === '中文') return 'zh';
    if (s === 'en' || s === 'en-us' || s === 'en-gb') return 'en';
    return null;
  };
  var normQuotaMode = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'used' || s === 'up' || s === 'countup' || s === '正计') return 'used';
    if (s === 'remaining' || s === 'left' || s === 'down' || s === 'countdown' || s === '倒计') return 'remaining';
    return null;
  };
  var normLayerMode = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'top' || s === 'always' || s === 'ontop' || s === '置顶') return 'top';
    if (s === 'normal' || s === '普通') return 'normal';
    return null;
  };
  var normBeamMode = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'off' || s === 'none' || s === '关') return 'off';
    if (s === 'theme' || s === 'brand' || s === '主题' || s === '主题色') return 'theme';
    if (s === 'quota' || s === '配额' || s === '配额色') return 'quota';
    return null;
  };
  var normRimMode = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'off' || s === 'none' || s === '关') return 'off';
    if (s === 'prism' || s === 'rainbow' || s === '棱镜' || s === '彩虹') return 'prism';
    if (s === 'theme' || s === 'brand' || s === '主题' || s === '主题色') return 'theme';
    return null;
  };
  var normMotionLevel = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'off' || s === 'none' || s === '关闭') return 'off';
    if (s === 'subtle' || s === 'calm' || s === '克制' || s === '低') return 'subtle';
    if (s === 'full' || s === 'ultra' || s === 'standard' || s === '完整') return 'full';
    return null;
  };
  var normAmbientIntensity = function (v) {
    var n = typeof v === 'number' ? v : parseInt(String(v), 10);
    if (n === 0 || n === 35 || n === 70 || n === 100) return n;
    return null;
  };
  var normAuraMode = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'on' || s === '开') return 'on';
    if (s === 'off' || s === 'none' || s === '关') return 'off';
    return null;
  };
  /* ---- expiry / reset-card formatters + quota credibility marks -----------
   * split out of 04-i18n-format.js for the 1200-line module ratchet. Pure
   * presentation helpers: the page never re-derives freshness or validity, it
   * only turns the data plane stamps into a dot, a tooltip and a detail line. */

  var fmtReset = function (ts) {
    if (!ts) return '';
    var s = Math.max(0, Math.round((ts - Date.now()) / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    if (uiLang === 'zh') {
      if (s <= 0) return '即将重置';
      if (h >= 24) {
        var d = Math.floor(h / 24), rh = h % 24;
        return d + '天' + (rh ? rh + '小时' : '') + '后重置';
      }
      if (h > 0) return h + '小时' + (m ? m + '分' : '') + '后重置';
      return (m > 0 ? m + '分' : s + '秒') + '后重置';
    }
    if (s <= 0) return 'reset now';
    return 'reset ' + (h > 0 ? (h + 'h' + (m ? m + 'm' : '')) : (m > 0 ? m + 'm' : s + 's'));
  };
  var pad2 = function (x) { return x < 10 ? '0' + x : String(x); };
  var fmtExpire = function (ts) {
    if (!ts || !isFinite(ts)) return '';
    var dt = new Date(ts);
    if (isNaN(dt.getTime())) return '';
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()) +
      ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
  };
  var fmtExpireFull = function (ts) {
    if (!ts || !isFinite(ts)) return '';
    var dt = new Date(ts);
    if (isNaN(dt.getTime())) return '';
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()) +
      ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes()) + ':' + pad2(dt.getSeconds());
  };
  var fmtExpireShort = function (ts, now) {
    if (!ts || !isFinite(ts)) return '';
    var dt = new Date(ts);
    if (isNaN(dt.getTime())) return '';
    var refY = new Date(now || Date.now()).getFullYear();
    var md = pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
    var prefix = dt.getFullYear() === refY ? md : (dt.getFullYear() + '-' + md);
    return prefix + ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
  };
  var fmtCountdown = function (ts, now) {
    if (!ts || !isFinite(ts)) return '';
    var diff = ts - (now != null ? now : Date.now());
    if (diff <= 0) return uiT('resetExpired');
    var s = Math.ceil(diff / 1000);
    var d = Math.floor(s / 86400);
    var h = Math.floor((s % 86400) / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    if (uiLang === 'zh') {
      if (d > 0) return d + '天 ' + pad2(h) + '时' + pad2(m) + '分' + pad2(sec) + '秒';
      if (h > 0) return h + '时' + pad2(m) + '分' + pad2(sec) + '秒';
      if (m > 0) return m + '分' + pad2(sec) + '秒';
      return sec + '秒';
    }
    if (d > 0) return d + 'd ' + pad2(h) + 'h ' + pad2(m) + 'm ' + pad2(sec) + 's';
    if (h > 0) return h + 'h ' + pad2(m) + 'm ' + pad2(sec) + 's';
    if (m > 0) return m + 'm ' + pad2(sec) + 's';
    return sec + 's';
  };
  var resetUrgencyColor = function (ts, now) {
    if (!ts || !isFinite(ts)) return 'var(--color-brand,#2dd4bf)';
    var diff = ts - (now != null ? now : Date.now());
    if (diff <= 3600 * 1000) return 'var(--color-destructive,#ef4444)';
    if (diff <= 24 * 3600 * 1000) return 'var(--color-warning,#f59e0b)';
    return 'var(--color-brand,#2dd4bf)';
  };
  var resetPillHtml = function (count, expireAt, id, kind) {
    if (!(count > 0)) return '';
    var expStr = fmtExpire(expireAt);
    var tip;
    if (uiLang === 'zh') {
      tip = (kind === '5h' ? '5小时重置卡' : '周重置卡') + ' ' + count + ' 张';
      if (expStr) tip += ' · 最近到期 ' + expStr;
    } else {
      tip = (kind === '5h' ? '5H reset card' : 'Weekly reset card') + ' ×' + count;
      if (expStr) tip += ' · expires ' + expStr;
    }
    return '<span class="zp-reset-pill" id="' + id + '" data-zp-reset="' + kind + '" title="' + tip + '">↺ ' + count + '</span>';
  };

  /* Quota credibility (Q3). The page never re-derives freshness or validity: the
   * data plane stamps both per pool, and a pool that is not fresh and valid
   * arrives with `forecast: null`, so prediction rows simply stop rendering.
   * What is left for the UI is the one mark the persistent layer is allowed to
   * carry — a dot — plus the explanation in the tooltip (HUD) and the detail
   * line (vial popover). `invalid`, `unproven`, `unknown` and `stale` stay four
   * different sentences: a number that never landed is not a number that died. */
  var zpQuotaCred = function (pool) {
    if (!pool || typeof pool !== 'object') return { level: '', tip: '' };
    if (pool.validity === 'invalid') return { level: 'invalid', tip: uiT('qCredTipInvalid') };
    if (pool.validity === 'unproven') return { level: 'unproven', tip: uiT('qCredTipUnproven') };
    if (pool.freshness === 'unknown') return { level: 'unknown', tip: uiT('qCredTipUnknown') };
    if (pool.freshness === 'stale') {
      return { level: 'stale', tip: uiTF('qCredTipStale', { t: fmtExpire(pool.acquiredAt) }) };
    }
    return { level: '', tip: '' };
  };
  var zpQuotaCredHtml = function (pool) {
    var c = zpQuotaCred(pool);
    if (!c.level) return '';
    return '<span class="zp-qcred" data-zp-qcred="' + c.level + '" role="img" aria-label="' +
      wbEsc(c.tip) + '" title="' + wbEsc(c.tip) + '"></span>';
  };
  /* Derived visuals (ambient beam, trigger chip summary) encode a *current*
   * state, so a pool the data plane disowns — owner change or a value never
   * proven this round — must not drive them. `stale` stays usable: it is the
   * last true observation, only old. */
  var zpQuotaUsable = function (pool) {
    return Boolean(pool && typeof pool === 'object') &&
      pool.validity !== 'invalid' && pool.validity !== 'unproven';
  };
  /* ---- thought recovery wording (T4) ------------------------------------
   * merged into UI_I18N instead of living inside 04-i18n-format.js, which sits
   * at the 1200-line module ratchet. uiT reads UI_I18N at call time, so a later
   * fragment may extend either pack; nothing renders before boot() runs. */
  var ZP_RECOVERY_I18N = {
    en: {
      thDiagLocal: 'local gateway',
      thDiagUpstream: 'upstream service',
      thDiagUpIdle: 'no issue seen',
      thDiagRetry: 'retry now',
      thDiagRetryTip: 're-asks the stopped cycle with queued reasoning text only — never a test string',
      thHintWait: 'waiting on the upstream · resumes on its own',
      thHintStop: 'channel stopped · click to retry',
      thHintLost: 'subtitle channel unavailable',
      thHintRetrying: 'retrying…',
      thRetryNone: 'nothing left to translate',
      thRetryStale: 'that recovery cycle already closed',
      thRetryWait: 'the upstream is still inside its wait window',
      thRetryStop: 'still out of recovery rounds',
      thRetryFail: 'the retry request failed'
    },
    zh: {
      thDiagLocal: '本地网关',
      thDiagUpstream: '上游服务',
      thDiagUpIdle: '未见异常',
      thDiagRetry: '立即重试',
      thDiagRetryTip: '只重发本轮已排队的原文，不会发送测试文本',
      thHintWait: '等待上游 · 稍后自动继续',
      thHintStop: '通道已停 · 点此重试',
      thHintLost: '字幕通道不可用',
      thHintRetrying: '重试中…',
      thRetryNone: '没有待译内容',
      thRetryStale: '该恢复周期已结束',
      thRetryWait: '上游仍在等待窗口内',
      thRetryStop: '恢复轮次仍未放开',
      thRetryFail: '重试请求失败'
    }
  };
  var zpMergeI18n = function (pack) {
    for (var lg in pack) {
      if (!Object.prototype.hasOwnProperty.call(pack, lg) || !UI_I18N[lg]) continue;
      for (var k in pack[lg]) {
        if (Object.prototype.hasOwnProperty.call(pack[lg], k)) UI_I18N[lg][k] = pack[lg][k];
      }
    }
  };
  zpMergeI18n(ZP_RECOVERY_I18N);
  /* ---- reset-card hover popover (expiry timestamp + live 1s countdown) -- */
  var resetTipEl = null;
  var resetTipKind = null;
  var resetTipPill = null;
  var resetTipSavedTitle = null;
  var resetTipTimer = null;

  function resetKindInfo(kind) {
    var d = __zpApi && __zpApi.data;
    var rst = (d && 'reset' in d) ? d.reset : resetData;
    if (!rst) return null;
    var is5h = kind === '5h';
    var count = is5h ? Number(rst.fiveHour || 0) : Number(rst.weekly || 0);
    if (!(count > 0)) return null;
    var rawList = is5h ? rst.fiveHourExpireAts : rst.weeklyExpireAts;
    var expireAts = [];
    if (Array.isArray(rawList) && rawList.length) {
      for (var i = 0; i < rawList.length; i++) {
        var n = Number(rawList[i]);
        if (isFinite(n) && n > 0) expireAts.push(n);
      }
      expireAts.sort(function (a, b) { return a - b; });
    }
    var nearest = is5h
      ? (rst.fiveHourNearestExpireAt != null ? rst.fiveHourNearestExpireAt : rst.nearestExpireAt)
      : (rst.weeklyNearestExpireAt != null ? rst.weeklyNearestExpireAt : rst.nearestExpireAt);
    if (nearest != null) {
      nearest = Number(nearest);
      if (!isFinite(nearest) || nearest <= 0) nearest = null;
    }
    if (!expireAts.length && nearest != null) expireAts = [nearest];
    if (nearest == null && expireAts.length) nearest = expireAts[0];
    return { kind: kind, count: count, nearest: nearest, expireAts: expireAts };
  }

  function ensureResetTip() {
    if (resetTipEl && resetTipEl.isConnected) return resetTipEl;
    var el = document.getElementById('zprism-reset-tip');
    if (!el) {
      el = document.createElement('div');
      el.id = 'zprism-reset-tip';
      el.setAttribute('data-zprism-owned', '1');
      el.setAttribute('role', 'tooltip');
      document.documentElement.appendChild(el);
    }
    resetTipEl = el;
    return el;
  }

  function restoreResetPillTitle() {
    if (resetTipPill && resetTipSavedTitle !== null) {
      try {
        if (resetTipPill.isConnected) resetTipPill.setAttribute('title', resetTipSavedTitle);
      } catch (e) {}
    }
    resetTipSavedTitle = null;
  }

  function suppressResetPillTitle(pill) {
    if (!pill) return;
    var cur = pill.getAttribute('title');
    if (cur) {
      resetTipSavedTitle = cur;
      pill.setAttribute('title', '');
    }
  }

  function hideResetTip() {
    if (resetTipTimer) {
      clearInterval(resetTipTimer);
      resetTipTimer = null;
    }
    restoreResetPillTitle();
    resetTipKind = null;
    resetTipPill = null;
    if (resetTipEl) {
      resetTipEl.style.display = 'none';
      resetTipEl.style.visibility = '';
    }
  }

  function renderResetTipContent() {
    if (!resetTipKind) return false;
    if (!resetTipPill || !resetTipPill.isConnected) {
      hideResetTip();
      return false;
    }
    var hud = document.getElementById('zprism-hud');
    if (hud && hud.contains(resetTipPill) &&
        (hud.classList.contains('zp-hidden') || hud.classList.contains('zp-collapsed'))) {
      hideResetTip();
      return false;
    }
    var info = resetKindInfo(resetTipKind);
    if (!info) {
      hideResetTip();
      return false;
    }
    var tip = ensureResetTip();
    var now = Date.now();
    var titleText = info.kind === '5h' ? uiT('resetCard5h') : uiT('resetCardWeek');
    var countText = uiLang === 'zh' ? (info.count + ' 张') : ('×' + info.count);
    var multi = info.count > 1;
    var html = '<div class="zp-rt-head">' +
      '<span class="zp-rt-title"><span class="zp-rt-ic">↺</span>' + titleText + '</span>' +
      '<span class="zp-rt-cnt">' + countText + '</span></div>';

    if (info.nearest != null) {
      var cdLabel = multi ? uiT('resetNearestIn') : uiT('resetCountdown');
      var expLabel = multi ? uiT('resetNearestAt') : uiT('resetExpiresAt');
      var cdCol = resetUrgencyColor(info.nearest, now);
      html += '<div class="zp-rt-row"><span class="zp-rt-lab">' + cdLabel + '</span></div>' +
        '<div class="zp-rt-cd" data-zp-rt="countdown" style="color:' + cdCol + '">' + fmtCountdown(info.nearest, now) + '</div>' +
        '<div class="zp-rt-row"><span class="zp-rt-lab">' + expLabel + '</span>' +
        '<span class="zp-rt-val" data-zp-rt="expire">' + fmtExpireFull(info.nearest) + '</span></div>';
    } else {
      html += '<div class="zp-rt-row"><span class="zp-rt-lab">' + uiT('resetExpiresAt') + '</span>' +
        '<span class="zp-rt-val" data-zp-rt="expire">' + uiT('resetNoExpiry') + '</span></div>';
    }

    if (info.expireAts.length > 1) {
      var MAX_ITEMS = 4;
      var listHtml = ['<div class="zp-rt-list"><div class="zp-rt-sub">' + uiT('resetAllCards') + '</div>'];
      var shown = Math.min(info.expireAts.length, MAX_ITEMS);
      for (var i = 0; i < shown; i++) {
        var ts = info.expireAts[i];
        listHtml.push('<div class="zp-rt-row">' +
          '<span class="zp-rt-lab">' + fmtExpireShort(ts, now) + '</span>' +
          '<span class="zp-rt-val" style="color:' + resetUrgencyColor(ts, now) + '">' + fmtCountdown(ts, now) + '</span></div>');
      }
      if (info.expireAts.length > MAX_ITEMS) {
        listHtml.push('<div class="zp-rt-sub">+' + (info.expireAts.length - MAX_ITEMS) + uiT('resetMoreSuffix') + '</div>');
      }
      var noExpCount = info.count - info.expireAts.length;
      if (noExpCount > 0) {
        listHtml.push('<div class="zp-rt-sub">+' + noExpCount + uiT('resetNoExpiryCountSuffix') + '</div>');
      }
      listHtml.push('</div>');
      html += listHtml.join('');
    }

    tip.innerHTML = html;
    return true;
  }

  function placeResetTip(pill) {
    if (!resetTipEl || !pill || !pill.isConnected) return;
    var r = pill.getBoundingClientRect();
    if (!r.width && !r.height) return;
    resetTipEl.style.visibility = 'hidden';
    resetTipEl.style.display = 'block';
    var tw = resetTipEl.offsetWidth || 210;
    var th = resetTipEl.offsetHeight || 72;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var left = r.left + r.width / 2 - tw / 2;
    left = Math.max(8, Math.min(left, vw - tw - 8));
    var top = r.top - th - 8;
    if (top < 8) {
      top = r.bottom + 8;
    }
    top = Math.max(8, Math.min(top, vh - th - 8));
    resetTipEl.style.left = Math.round(left) + 'px';
    resetTipEl.style.top = Math.round(top) + 'px';
    if (resetTipEl.parentNode !== document.documentElement || document.documentElement.lastElementChild !== resetTipEl) {
      document.documentElement.appendChild(resetTipEl);
    }
    resetTipEl.style.visibility = 'visible';
  }

  function showResetTip(pill) {
    if (!pill) return;
    var kind = pill.getAttribute('data-zp-reset');
    if (kind !== '5h' && kind !== 'week') return;
    if (resetTipPill && resetTipPill !== pill) {
      restoreResetPillTitle();
    }
    resetTipKind = kind;
    resetTipPill = pill;
    suppressResetPillTitle(pill);
    if (!renderResetTipContent()) return;
    placeResetTip(pill);
    if (!resetTipTimer) {
      resetTipTimer = setInterval(function () {
        if (zpStale()) {
          clearInterval(resetTipTimer);
          resetTipTimer = null;
          return;
        }
        if (document.hidden) return;
        renderResetTipContent();
      }, 1000);
    }
  }

  function syncResetTipAfterRender() {
    if (!resetTipKind) return;
    var hud = document.getElementById('zprism-hud');
    if (resetTipPill && resetTipPill.isConnected && hud && !hud.contains(resetTipPill)) return;
    var id = resetTipKind === '5h' ? 'zp-reset-5h' : 'zp-reset-week';
    var nextPill = document.getElementById(id);
    if (!nextPill) {
      hideResetTip();
      return;
    }
    resetTipPill = nextPill;
    resetTipSavedTitle = null;
    suppressResetPillTitle(nextPill);
    if (renderResetTipContent()) {
      placeResetTip(nextPill);
    }
  }
  var quotaStats = function (used, limit) {
    var u = Math.max(0, Number(used) || 0);
    var l = Math.max(0, Number(limit) || 0);
    var usedPct = l > 0 ? Math.min(100, Math.round((u / l) * 100)) : 0;
    var rem = Math.max(0, l - u);
    var remPct = l > 0 ? Math.max(0, Math.min(100, Math.round((rem / l) * 100))) : 0;
    return { used: u, limit: l, rem: rem, usedPct: usedPct, remPct: remPct };
  };
  var quotaRowHtml = function (labelHtml, used, limit, resetAt, kind, pool) {
    var st = quotaStats(used, limit);
    var isRem = quotaMode === 'remaining';
    var pct = isRem ? st.remPct : st.usedPct;
    var valText = isRem
      ? (st.limit > 0 ? (st.remPct + '% · ' + fmt(st.rem) + '/' + fmt(st.limit)) : (fmt(st.rem) + '/' + fmt(st.limit)))
      : (fmt(st.used) + '/' + fmt(st.limit));
    var title = isRem ? uiT('quotaRowRemTitle') : uiT('quotaRowUsedTitle');
    /* the persistent layer carries no explanation text — credibility rides on a
     * dot and its tooltip, so an unstamped payload looks exactly as before */
    var cred = zpQuotaCred(pool);
    if (cred.level) title += ' · ' + cred.tip;
    var sub = resetAt ? '<div class="zp-sub">' + fmtReset(resetAt) + '</div>' : '';
    return '<div class="zp-row" data-zp-quota-kind="' + kind + '" data-zp-quota-mode="' + quotaMode + '" title="' + title + '">' +
      '<div class="zp-lab"><span>' + labelHtml + zpQuotaCredHtml(pool) + '</span><span class="zp-val">' + valText + '</span></div>' +
      '<div class="zp-bar"><div class="zp-fill" style="width:' + pct + '%"></div></div>' +
      sub + '</div>';
  };

  /* settings UI moved into the host's native settings page (19b-settings-page):
   * renderPanel/zpDockPanel/zpPlaceFloatPanel/zpFloatPanelNear and the
   * #zp-panel float machinery are retired; #zp-gear and the vial-popover gear
   * now jump to Settings → Appearance → the PRISM card via spOpenNative(). */

  function renderHudChrome() {
    var hud = document.getElementById('zprism-hud');
    if (!hud) return;
    hud.title = hud.classList.contains('zp-hidden') ? uiT('showHudTitle') : '';
    var gear = hud.querySelector('#zp-gear');
    if (gear) gear.title = uiT('settingsTitle');
    var tog = hud.querySelector('#zp-toggle');
    if (tog) tog.title = uiT('hideHudTitle');
  }

  function setUiLang(lang) {
    var next = normUiLang(lang);
    if (!next) return uiLang;
    uiLangPref = next;
    uiLang = zpResolveLang(next);
    try { localStorage.setItem(LS_LANG_KEY, uiLangPref); } catch (e) {}
    renderHudChrome();
    if (__zpApi && __zpApi.data) {
      renderBody(__zpApi.data);
    } else {
      var wait = document.querySelector('#zp-body .zp-wait');
      if (wait) wait.textContent = uiT('waitData');
      effortRowSync();
    }
    renderAge();
    if (ctxData) {
      renderVial();
      vialRefreshOpenPop();
    } else {
      vialDockSync();
    }
    if (typeof spSync === 'function') spSync(); // card follows the pref (auto included)
    if (typeof thLangRepaint === 'function') thLangRepaint(); // live caption is localized too
    if (typeof tpsDashRefreshIfOpen === 'function') tpsDashRefreshIfOpen(); // open dashboard too
    return uiLang;
  }

  function setQuotaMode(mode) {
    var next = normQuotaMode(mode);
    if (!next) return quotaMode;
    quotaMode = next;
    try { localStorage.setItem(LS_QUOTA_MODE_KEY, quotaMode); } catch (e) {}
    if (typeof spSync === 'function') spSync(); // settings-page card follows
    if (__zpApi && __zpApi.data) renderBody(__zpApi.data);
    vialRefreshOpenPop();
    return quotaMode;
  }

  /* ambient floats (HUD/pebble, vial, wb trigger) follow the layer switch via
   * a root attribute: the demote rules appended in each style block carry
   * higher specificity than the base z-index rules, so one attr flips all
   * three atomically. Summoned surfaces (vial pop, wb outline, omni panel/
   * menu/toast, thought subs) are deliberate or transient and stay top-tier. */
  function applyLayerMode() {
    var root = document.documentElement;
    if (layerMode === 'normal') root.setAttribute('data-zp-layer', 'normal');
    else root.removeAttribute('data-zp-layer');
  }
  function setLayerMode(mode) {
    var next = normLayerMode(mode);
    if (!next) return layerMode;
    layerMode = next;
    try { localStorage.setItem(LS_LAYER_KEY, layerMode); } catch (e) {}
    applyLayerMode();
    if (typeof spSync === 'function') spSync(); // settings-page card follows
    return layerMode;
  }

  /* ---- P2 axes: motion level & optical intensity -----------------------
   * One shared fan-out for every optical surface. The JS renderers read the
   * state vars through zpFxScale(): motion 'off' or intensity 0 parks all
   * rAF loops (zero GPU), 'subtle' slows the beam clock and fades the rim,
   * and the vial drops bubbles/wake. The root attrs serve CSS only:
   *   html[data-zp-motion="off"] → our own floats drop transitions/animations
   *   html[data-zp-ambient]      → --zp-ambient scales glow-only CSS */
  function zpFxScale() {
    var amb = ambientIntensity / 100;
    return {
      motion: motionLevel,
      ambient: ambientIntensity,
      enabled: motionLevel !== 'off' && amb > 0,
      alpha: amb * (motionLevel === 'subtle' ? 0.55 : 1),
      speed: motionLevel === 'subtle' ? 0.4 : 1,
    };
  }

  function zpMotionStyleSync() {
    var id = 'zprism-motion-style';
    var el = document.getElementById(id);
    if (motionLevel !== 'off') {
      if (el) el.remove();
      return;
    }
    if (el) return;
    el = document.createElement('style');
    el.id = id;
    el.textContent =
      'html[data-zp-motion="off"] [id^="zprism-"],html[data-zp-motion="off"] [id^="zprism-"] *' +
      '{transition:none!important;animation:none!important}';
    document.documentElement.appendChild(el);
  }

  function applyMotionAxes() {
    var root = document.documentElement;
    if (motionLevel === 'off') root.setAttribute('data-zp-motion', 'off');
    else root.removeAttribute('data-zp-motion');
    if (ambientIntensity >= 100) root.removeAttribute('data-zp-ambient');
    else root.setAttribute('data-zp-ambient', String(ambientIntensity));
    try { root.style.setProperty('--zp-ambient', String(ambientIntensity / 100)); } catch (e) {}
    zpMotionStyleSync();
  }

  /* wake every optical surface after an axis change: beam/rim re-evaluate
   * their gates, the vial re-targets (static frame when parked) */
  function zpFxRefreshAll() {
    if (typeof beamSync === 'function') beamSync(true);
    if (typeof rimSync === 'function') rimSync(true);
    if (typeof auraSync === 'function') auraSync(true); // static layer: re-evaluate intensity gate + alpha
    if (typeof vialBigSyncTarget === 'function') vialBigSyncTarget();
  }

  function setMotionLevel(level) {
    var next = normMotionLevel(level);
    if (!next) return motionLevel;
    motionLevel = next;
    try { localStorage.setItem(LS_MOTION_KEY, motionLevel); } catch (e) {}
    applyMotionAxes();
    zpFxRefreshAll();
    if (typeof spSync === 'function') spSync();
    return motionLevel;
  }

  function setAmbientIntensity(v) {
    var next = normAmbientIntensity(v);
    if (next === null) return ambientIntensity;
    ambientIntensity = next;
    try { localStorage.setItem(LS_AMBIENT_KEY, String(ambientIntensity)); } catch (e) {}
    applyMotionAxes();
    zpFxRefreshAll();
    if (typeof spSync === 'function') spSync();
    return ambientIntensity;
  }

  function buildHud() {
    var hud = document.getElementById('zprism-hud');
    if (hud) return hud;
    hud = document.createElement('div');
    hud.id = 'zprism-hud';
    hud.innerHTML =
      '<div class="zp-head" id="zp-head">' +
      '<span class="zp-gem">◆</span><span class="zp-brand">PRISM</span><span class="zp-dot" id="zp-dot"></span>' +
      '<span class="zp-actions"><span class="zp-btn" id="zp-gear" title="' + uiT('settingsTitle') + '">⚙</span>' +
      '<span class="zp-btn zp-toggle" id="zp-toggle" title="' + uiT('hideHudTitle') + '">–</span></span></div>' +
      '<div class="zp-body" id="zp-body"><div class="zp-wait">' + uiT('waitData') + '</div></div>';
    var style = document.createElement('style');
    style.id = 'zprism-hud-style';
    style.textContent =
      '#zprism-hud{position:fixed;left:14px;bottom:14px;z-index:2147483647;' +
      'font:11px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;' +
      'color:var(--color-foreground,#e5e5e5);background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 86%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 28%,transparent);' +
      /* width is pinned (hudWidth, 240–360, default 280): with position:fixed and
       * no explicit width the panel shrink-wraps its content, so a long model name
       * or a busy lane row silently changed the panel's shape. border-box is
       * spelled out because the host's global reset is not ours to rely on. */
      'border-radius:10px;padding:7px 10px;box-sizing:border-box;' +
      'width:var(--zp-hud-w,280px);min-width:0;max-width:calc(100vw - 28px);' +
      'pointer-events:auto;user-select:none;-webkit-user-select:none;cursor:default;' +
      'box-shadow:0 6px 22px rgba(0,0,0,.45);backdrop-filter:blur(8px)}' +
      /* layer switch (v0.12.5): normal mode sinks the ambient trio below host
       * overlays; attr form outranks the base id rule on specificity */
      '[data-zp-layer="normal"] #zprism-hud{z-index:' + (ZP_LAYER_NORMAL_Z + 2) + '}' +
      '#zprism-hud .zp-head{display:flex;align-items:center;gap:6px;letter-spacing:.09em;' +
      'font-weight:700;cursor:grab;color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-hud .zp-head:active{cursor:grabbing}' +
      '#zprism-hud .zp-gem{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-dot{width:7px;height:7px;border-radius:50%;background:#777;' +
      'box-shadow:0 0 6px currentColor;flex:none}' +
      '#zprism-hud .zp-dot.on{background:var(--color-brand,#2dd4bf);color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-actions{margin-left:auto;display:flex;gap:4px;align-items:center}' +
      '#zprism-hud .zp-btn{opacity:.5;padding:0 3px;cursor:pointer}' +
      '#zprism-hud .zp-btn:hover{opacity:.9}' +
      /* minmax(0,1fr) + min-width:0 on the children: an implicit `auto` grid
       * track never shrinks below its largest min-content contribution, which
       * is how one wide lane row pushed every row past the panel border. */
      '#zprism-hud .zp-body{margin-top:6px;display:grid;gap:5px;grid-template-columns:minmax(0,1fr)}' +
      '#zprism-hud .zp-body>*{min-width:0}' +
      '#zprism-hud.zp-collapsed .zp-body{display:none}' +
      '#zprism-hud .zp-wait{opacity:.55}' +
      '#zprism-hud .zp-row{display:grid;gap:1px}' +
      /* 定宽面板下标签行的收放方向：标签永不压缩（宿主文案短），数值侧省略号
       * 兜底 — 溢出好过把内容顶出边框。数值侧只作用于 HUD 自己的 .zp-lab。 */
      '#zprism-hud .zp-lab{display:flex;justify-content:space-between;gap:10px;opacity:.75;min-width:0}' +
      '#zprism-hud .zp-lab>*:first-child{flex:none}' +
      '#zprism-hud .zp-val{font-variant-numeric:tabular-nums}' +
      '#zprism-hud .zp-lab>.zp-val{min-width:0;flex:0 1 auto;text-align:right;' +
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '#zprism-hud .zp-bar{height:3px;border-radius:2px;overflow:hidden;' +
      'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
      '#zprism-hud .zp-fill{height:100%;background:var(--color-brand,#2dd4bf);border-radius:2px}' +
      '#zprism-hud .zp-sub{opacity:.6;font-size:10px}' +
      /* 今日模型: one span per model so wrapping is atomic — a name that does
       * not fit moves whole to the next line. max-width:100% + ellipsis only
       * bites at the narrowest panel (240px) where a single long id cannot fit
       * any line: clipping beats spilling past the border or hyphen-splitting. */
      '#zprism-hud .zp-sub.zp-mrow{display:flex;flex-wrap:wrap;gap:1px 9px}' +
      '#zprism-hud .zp-sub.zp-mrow>span{white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}' +
      /* quota credibility: one dot, no permanent text — the words live in title
       * and, for the vial popover, in a detail line (docs/DECISIONS.md Q-series) */
      '#zprism-hud .zp-qcred{display:inline-block;flex:none;width:5px;height:5px;border-radius:50%;' +
      'margin-left:4px;vertical-align:middle;' +
      'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
      '#zprism-hud .zp-qcred[data-zp-qcred="stale"]{background:var(--color-warning,#f59e0b)}' +
      '#zprism-hud .zp-qcred[data-zp-qcred="invalid"]{background:var(--color-destructive,#ef4444)}' +
      '#zprism-hud .zp-reset-pill{display:inline-flex;align-items:center;gap:2px;margin-left:5px;padding:0 5px;' +
      'border-radius:999px;font-size:10px;line-height:1.45;font-weight:600;color:var(--color-brand);' +
      'background:color-mix(in srgb,var(--color-brand) 16%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand) 34%,transparent);vertical-align:baseline;' +
      'cursor:default;transition:background .12s ease,border-color .12s ease}' +
      '#zprism-hud .zp-reset-pill:hover{background:color-mix(in srgb,var(--color-brand) 26%,transparent);' +
      'border-color:color-mix(in srgb,var(--color-brand) 62%,transparent)}' +
      '#zprism-reset-tip{position:fixed;z-index:2147483647;pointer-events:none;display:none;' +
      'min-width:196px;max-width:264px;padding:8px 10px;border-radius:9px;' +
      'font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;' +
      'color:var(--color-foreground,#e5e5e5);' +
      'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 28%,transparent);' +
      'box-shadow:var(--zp-tip-shadow,0 8px 24px rgba(0,0,0,.45));backdrop-filter:blur(8px);' +
      'user-select:none;-webkit-user-select:none}' +
      '#zprism-reset-tip .zp-rt-head{display:flex;align-items:center;justify-content:space-between;gap:10px;' +
      'font-size:10px;font-weight:700;letter-spacing:.07em;margin-bottom:5px}' +
      '#zprism-reset-tip .zp-rt-title{display:inline-flex;align-items:center;gap:4px}' +
      '#zprism-reset-tip .zp-rt-ic{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-reset-tip .zp-rt-cnt{opacity:.7;font-variant-numeric:tabular-nums;letter-spacing:0}' +
      '#zprism-reset-tip .zp-rt-cd{font-size:13px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.35;margin:1px 0 4px}' +
      '#zprism-reset-tip .zp-rt-row{display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:10px}' +
      '#zprism-reset-tip .zp-rt-lab{opacity:.58;flex:none}' +
      '#zprism-reset-tip .zp-rt-val{font-variant-numeric:tabular-nums;white-space:nowrap}' +
      '#zprism-reset-tip .zp-rt-list{margin-top:6px;padding-top:5px;display:grid;gap:2px;' +
      'border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
      '#zprism-reset-tip .zp-rt-sub{opacity:.52;font-size:9.5px;margin-top:2px}' +
      '#zprism-hud .zp-speed{border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);padding-top:3px}' +
      '#zprism-hud .zp-age{margin-top:2px;opacity:.45;font-size:10px;text-align:right}' +
      '#zprism-hud .zp-eff{display:flex;justify-content:space-between;align-items:center;gap:8px;' +
      'cursor:pointer;padding-top:4px;' +
      'border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent)}' +
      '#zprism-hud .zp-eff:hover .zp-eff-val{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-eff-lab{opacity:.6;font-size:10px;letter-spacing:.08em}' +
      '#zprism-hud .zp-eff-val{font-weight:700}' +
      /* hidden state: the hud itself shrinks to a gem pebble (◆ + sync dot) —
       * a visible way back that drags like the hud and restores on click. The
       * hint animation plays on every class attach (hide + boot restore) so the
       * pebble announces where the hud went; resting opacity stays findable */
      '#zprism-hud.zp-hidden{width:auto;min-width:0;max-width:none;padding:2px 7px;opacity:.55;' +
      'background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 55%,transparent);' +
      'border-color:transparent;box-shadow:none;cursor:pointer;' +
      'animation:zp-pebble-hint 1.4s ease-out}' +
      '#zprism-hud.zp-hidden:hover{opacity:.95;' +
      'background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 86%,transparent);' +
      'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 28%,transparent)}' +
      '#zprism-hud.zp-hidden .zp-brand,#zprism-hud.zp-hidden .zp-toggle,' +
      '#zprism-hud.zp-hidden .zp-body{display:none}' +
      '#zprism-hud.zp-hidden .zp-head{cursor:pointer;gap:5px}' +
      '@keyframes zp-pebble-hint{from{opacity:1}to{opacity:.55}}' +
      /* fully hidden (settings switch): display:none — invisible by design.
       * The visible way back is the settings switch, surfaced via the HUD
       * gear → spOpenNative() jump and the settings-center row. */
      '#zprism-hud.zp-gone{display:none}' +
      /* session swimlanes (v0.22, 08l): two recent conversations under TODAY;
       * swarm pill (running/total) expands an inline per-agent drawer.
       * v0.22.x 定宽面板下的两行泳道（POC B 案）：第一行 状态点 + 会话名 + 蜂群
       * 胶囊，第二行 迷你曲线 + t/s + 段数/累计 tok — 单行塞不下 280px，信息一律
       * 保留，不砍 spark 也不砍段数。 */
      '#zprism-hud #zp-lanes{min-width:0}' +
      '#zprism-hud .zp-lanes-head{display:flex;justify-content:space-between;align-items:baseline;' +
      'margin-top:3px;font-size:9px;letter-spacing:.14em;opacity:.62;' +
      'border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);padding-top:5px}' +
      '#zprism-hud .zp-lanes-empty{font-size:9.5px;opacity:.4;padding:3px 0 1px}' +
      '#zprism-hud .zp-lanes-open{opacity:.7;cursor:pointer;letter-spacing:.04em;color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-lanes-open:hover{opacity:1}' +
      '#zprism-hud .zp-lane{display:flex;flex-wrap:wrap;align-items:center;gap:2px 6px;' +
      'padding:3px 4px;margin:0 -4px;border-radius:7px;cursor:pointer;min-width:0;overflow:hidden}' +
      '#zprism-hud .zp-lane:hover{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 8%,transparent)}' +
      '#zprism-hud .zp-lane-dot{width:6px;height:6px;border-radius:50%;' +
      'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 40%,transparent);flex:none}' +
      '#zprism-hud .zp-lane-dot.gen{background:var(--color-success,#22c55e)}' +
      '#zprism-hud .zp-lane-name{font-weight:700;font-size:10.5px;min-width:60px;overflow:hidden;' +
      'text-overflow:ellipsis;white-space:nowrap;flex:1 1 60px}' +
      '#zprism-hud .zp-lane-l2{flex:1 1 100%;display:flex;align-items:center;gap:6px;' +
      'margin-left:11px;min-width:0}' +
      '#zprism-hud .zp-lane-l2 .zp-lane-meta{opacity:.42}' +
      '#zprism-hud .zp-lane-spark{flex:0 1 54px;min-width:22px}' +
      '#zprism-hud .zp-lane-right{margin-left:auto;text-align:right;flex:0 1 auto;min-width:0;font-variant-numeric:tabular-nums}' +
      '#zprism-hud .zp-lane-tps b{font-weight:800;font-size:11px;font-variant-numeric:tabular-nums}' +
      '#zprism-hud .zp-lane-tps small{font-size:8.5px;opacity:.55}' +
      '#zprism-hud .zp-lane-meta{font-size:8.5px;opacity:.45;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '#zprism-hud .zp-lane-swarm{display:inline-flex;align-items:center;gap:3px;flex:none;' +
      'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);border-radius:999px;' +
      'padding:0 6px;font-size:9px;opacity:.75;cursor:pointer;line-height:1.7;white-space:nowrap}' +
      '#zprism-hud .zp-lane-swarm:hover{opacity:1;border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 40%,transparent)}' +
      '#zprism-hud .zp-lane-swarm i{width:5px;height:5px;border-radius:50%;' +
      'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent);flex:none}' +
      '#zprism-hud .zp-lane-swarm.run i{background:var(--color-success,#22c55e)}' +
      '#zprism-hud .zp-lane-swarm.open{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 55%,transparent);opacity:1}' +
      '#zprism-hud .zp-lane-drawer{margin:1px 0 3px 16px;border-left:2px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 35%,transparent);' +
      'padding:1px 0 1px 8px;display:none}' +
      '#zprism-hud .zp-lane-drawer.on{display:block}' +
      '#zprism-hud .zp-lane-swrow{display:flex;align-items:center;gap:6px;padding:1.5px 0;font-size:9.5px}' +
      '#zprism-hud .zp-lane-swdot{width:5px;height:5px;border-radius:50%;' +
      'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 40%,transparent);flex:none}' +
      '#zprism-hud .zp-lane-swrow.run .zp-lane-swdot{background:var(--color-success,#22c55e)}' +
      '#zprism-hud .zp-lane-swname{font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}' +
      '#zprism-hud .zp-lane-swtok{opacity:.55}' +
      '#zprism-hud .zp-lane-swctx{opacity:.4;font-size:8.5px}' +
      '#zprism-hud .zp-lane-swtps{margin-left:auto;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}' +
      '#zprism-hud .zp-lane-swtps small{font-size:8px;opacity:.55;font-weight:400}' +
      '#zprism-hud .zp-lane-draw-more{opacity:.4;font-size:8.5px;padding:1px 0}' +
      '#zprism-hud .zp-warn{margin-top:4px;padding:3px 6px;border-radius:4px;font-size:10px;line-height:1.35;color:var(--color-warning,#f59e0b);background:color-mix(in srgb,var(--color-warning,#f59e0b) 10%,transparent);border:1px solid color-mix(in srgb,var(--color-warning,#f59e0b) 28%,transparent);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}';
    document.documentElement.appendChild(style);
    document.documentElement.appendChild(hud);

    /* drag by the head; a clean click pebbles the HUD (hide) — and when
     * pebbled, the same click is the way back (show) */
    var head = hud.querySelector('#zp-head');
    var drag = null;
    head.addEventListener('pointerdown', function (e) {
      if (e.target.id === 'zp-toggle' || e.target.id === 'zp-gear') return;
      var r = hud.getBoundingClientRect();
      drag = { sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false };
      try { head.setPointerCapture(e.pointerId); } catch (err) {}
    });
    head.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      drag.moved = true;
      positionHud(drag.ox + dx, drag.oy + dy);
    });
    head.addEventListener('pointerup', function () {
      if (!drag) return;
      var moved = drag.moved;
      drag = null;
      if (moved) {
        var r = hud.getBoundingClientRect();
        try { localStorage.setItem(LS_HUD_POS_KEY, JSON.stringify({ l: r.left, t: r.top })); } catch (e) {}
      } else if (hud.classList.contains('zp-hidden')) {
        window.__zprism.show(); // pebble click is the way back from hide
      } else {
        window.__zprism.hide(); // clean head click = pebble (same as –)
      }
    });

    /* the – button pebbles the HUD directly; pointerdown on it is excluded
     * from the drag state above, so wire its own click here */
    hud.querySelector('#zp-toggle').addEventListener('click', function (e) {
      e.stopPropagation();
      window.__zprism.hide();
    });

    /* v0.12.4: quota/reset rows are display-only — the browser jump is cut to
     * avoid a second reset entry beside the host's native quota panel; the
     * vial popover link + openUsage API remain the explicit console entries */
    var bodyEl = hud.querySelector('#zp-body');
    bodyEl.addEventListener('click', function (e) {
      if (e.target.closest('#zp-eff')) {
        var api = window.__zprism;
        if (api && api.effort) api.effort.cycle();
      }
    });
    bodyEl.addEventListener('mouseover', function (e) {
      if (zpStale()) return;
      var pill = e.target && e.target.closest ? e.target.closest('.zp-reset-pill') : null;
      if (pill) {
        if (pill !== resetTipPill) showResetTip(pill);
      } else if (resetTipPill) {
        hideResetTip();
      }
    });
    bodyEl.addEventListener('mouseout', function (e) {
      if (zpStale() || !resetTipPill) return;
      var fromPill = e.target && e.target.closest ? e.target.closest('.zp-reset-pill') : null;
      if (!fromPill) return;
      var toPill = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.zp-reset-pill') : null;
      if (toPill !== fromPill) {
        if (toPill) showResetTip(toPill);
        else hideResetTip();
      }
    });
    bodyEl.addEventListener('mouseleave', function () {
      if (!zpStale() && resetTipPill) hideResetTip();
    });
    zpAddListener(window, 'blur', hideResetTip);
    zpAddListener(window, 'resize', hideResetTip);
    zpAddListener(document, 'visibilitychange', function () {
      if (document.hidden) hideResetTip();
    });

    /* settings: the gear jumps to the host's native settings page (Appearance
     * section, PRISM card) — the float panel is retired. The gear must stay
     * clickable while pebbled/vanished-adjacent states hide the other chrome,
     * so it is excluded from the zp-hidden CSS sweep below (kept via re-show
     * rule) and from the drag/click guards. */
    hud.querySelector('#zp-gear').addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof spOpenNative === 'function') spOpenNative();
    });

    /* restore position / hidden state */
    try {
      var pos = JSON.parse(localStorage.getItem(LS_HUD_POS_KEY) || 'null');
      if (pos && isFinite(pos.l) && isFinite(pos.t)) positionHud(pos.l, pos.t);
    } catch (e) {}
    try {
      if (localStorage.getItem(LS_HUD_GONE_KEY) === '1') { hud.classList.add('zp-gone'); }
      else if (localStorage.getItem(LS_HUD_HIDDEN_KEY) === '1') { hud.classList.add('zp-hidden'); hud.title = uiT('showHudTitle'); }
    } catch (e) {}
    hudWidthSync();
    zpAddDisposer(function () {
      if (zpAgeObs) { try { zpAgeObs.disconnect(); } catch (e) {} zpAgeObs = null; }
      hideResetTip();
    });
    /* "sync Ns ago" & effort-row tickers: started at mount time and cleared on cleanup */
    zpAddInterval(renderAge, 5000);
    zpAddInterval(effortRowSync, 2000, { pauseWhenHidden: true });
    return hud;
  }

  /* hudWidth lives in config.json (settings-card bridge), not localStorage:
   * the renderer only mirrors it into --zp-hud-w. Same clamp as
   * app/config-bridge.mjs normalizeHudWidth — the 240–360 domain is written
   * twice on purpose (the CSS fallback and here) because the payload cannot
   * import the daemon module; settings-center-test pins the two against each
   * other. No bridge value yet (older daemon / first tick) keeps 280px. */
  function hudWidthSync() {
    var el = document.getElementById('zprism-hud');
    if (!el) return;
    var want = '';
    if (typeof spCfgGet === 'function') {
      var raw = Number(spCfgGet('hudWidth'));
      if (isFinite(raw) && raw >= 240 && raw <= 360) want = Math.round(raw) + 'px';
    }
    if (el.style.getPropertyValue('--zp-hud-w') !== want) {
      if (want) el.style.setProperty('--zp-hud-w', want);
      else el.style.removeProperty('--zp-hud-w');
    }
  }

  /* setter for the settings-card stepper and the API: the bridge normalizer
   * owns the domain (clamp 240–360, non-numeric → 280), so this only forwards
   * and then paints whatever the effective value ended up being. */
  function zpHudSetWidth(px) {
    if (typeof spCfgApply === 'function') spCfgApply('hudWidth', px);
    hudWidthSync();
    if (typeof spSync === 'function') spSync();
  }

  function positionHud(x, y) {
    var hud = document.getElementById('zprism-hud');
    if (!hud) return;
    var w = hud.offsetWidth || 220, h = hud.offsetHeight || 80;
    x = Math.max(4, Math.min(x, window.innerWidth - w - 4));
    y = Math.max(4, Math.min(y, window.innerHeight - h - 4));
    hud.style.left = x + 'px';
    hud.style.top = y + 'px';
    hud.style.bottom = 'auto';
    hideResetTip();
    if (ctxData) vialSchedulePlace();
  }

  var zpAgeObs = null;
  function renderAge() {
    var el = document.getElementById('zp-age');
    if (!el) return;
    var api = window.__zprism;
    if (!api || !api.dataAt) { el.textContent = ''; return; }
    var s = Math.round((Date.now() - api.dataAt) / 1000);
    var txt = s < 10 ? uiT('syncNow') : (uiT('syncAgoPrefix') + s + uiT('syncAgoSuffix'));
    if (el.textContent !== txt) el.textContent = txt;
  }
  function watchAgeGuard() {
    if (zpAgeObs) { try { zpAgeObs.disconnect(); } catch (e) {} zpAgeObs = null; }
    var el = document.getElementById('zp-age');
    if (!el || typeof MutationObserver !== 'function') return;
    // Neutralize pre-v0.12.1 unguarded setInterval closures still alive on a
    // hot-upgraded document that overwrite #zp-age with English "sync ...".
    zpAgeObs = new MutationObserver(function () {
      if (zpStale()) { zpAgeObs.disconnect(); return; }
      if (uiLang === 'zh' && /^sync /.test(el.textContent || '')) renderAge();
    });
    zpAgeObs.observe(el, { childList: true, characterData: true, subtree: true });
  }

  function renderBody(d) {
    hudWidthSync();
    var body = document.getElementById('zp-body');
    if (!body) return;
    var html = [];
    var rowOpen = '<div class="zp-row">';
    var q = d.quota || {};
    var rst = (d && 'reset' in d) ? d.reset : resetData;
    var pill5h = (rst && rst.fiveHour > 0)
      ? resetPillHtml(rst.fiveHour, rst.fiveHourNearestExpireAt != null ? rst.fiveHourNearestExpireAt : rst.nearestExpireAt, 'zp-reset-5h', '5h')
      : '';
    var pillWeek = (rst && rst.weekly > 0)
      ? resetPillHtml(rst.weekly, rst.weeklyNearestExpireAt != null ? rst.weeklyNearestExpireAt : rst.nearestExpireAt, 'zp-reset-week', 'week')
      : '';
    if (q.fiveHour) {
      html.push(quotaRowHtml(uiT('row5h') + pill5h, q.fiveHour.used, q.fiveHour.limit, q.fiveHour.resetAt, '5h', q.fiveHour));
      pill5h = '';
    }
    if (q.weekly) {
      html.push(quotaRowHtml(uiT('rowWeek') + pillWeek, q.weekly.used, q.weekly.limit, q.weekly.resetAt, 'week', q.weekly));
      pillWeek = '';
    }
    if (q.mcp) {
      html.push(quotaRowHtml(uiT('rowMcp'), q.mcp.used, q.mcp.limit, q.mcp.refreshAt || q.mcp.resetAt || null, 'mcp', q.mcp));
    }
    if (pill5h || pillWeek) {
      html.push(rowOpen + '<div class="zp-lab"><span>' + uiT('rowReset') + '</span><span>' + pill5h + pillWeek + '</span></div></div>');
    }
    /* start-plan tier (08n): granted buckets stand in for the absent 5h/weekly
     * pools, directly above TODAY */
    if (((d && d.ctx && d.ctx.planKind) || (ctxData && ctxData.planKind)) === 'start-plan') {
      var splanRow = splanHudRowHtml(Date.now());
      if (splanRow) html.push(splanRow);
    }
    var u = d.usage;
    if (u) {
      var subTodayTok = (Number(u.subagentTokensIn) || 0) + (Number(u.subagentTokensOut) || 0);
      var subTodayHtml = subTodayTok > 0
        ? '<div class="zp-sub" data-zp-subtoday="1">' + uiT('hudSubToday') + fmt(subTodayTok) + '</div>'
        : '';
      html.push(rowOpen + '<div class="zp-lab"><span>' + uiT('rowToday') + '</span><span class="zp-val">' +
        uiT('inTok') + fmt(u.tokensIn) + ' · ' + uiT('outTok') + fmt(u.tokensOut) + '</span></div>' +
        '<div class="zp-sub">' + uiT('cacheTok') + fmt(u.cacheRead) + ' · ' + (u.requests || 0) + uiT('reqUnit') + '</div>' +
        subTodayHtml + '</div>');
      if (u.models && u.models.length) {
        // atomic chips: the gap is the separator, so a model name that does not
        // fit moves whole to the next line instead of breaking mid-identifier
        var tops = u.models.slice(0, 3).map(function (m) {
          return '<span>' + wbEsc(String(m.model || '').replace(/^.*\//, '')) + ' ×' + Number(m.count || 0) + '</span>';
        }).join('');
        html.push('<div class="zp-sub zp-mrow">' + tops + '</div>');
      }
    }
    var sp = (d && 'speed' in d) ? d.speed : speedData;
    if (sp && sp.sampleCount > 0 && sp.sessionAvgTps != null) {
      var tpsTxt = fmtTps(sp.sessionAvgTps);
      if (tpsTxt) {
        var spParts = [tpsTxt];
        var ttftTxt = fmtMs(sp.lastTtftMs);
        if (ttftTxt) spParts.push(uiT('ttft') + ttftTxt);
        var tipParts = [uiT('speedAvgTip') + tpsTxt];
        if (sp.lastTps != null && fmtTps(sp.lastTps)) tipParts.push(uiT('speedLastTip') + fmtTps(sp.lastTps));
        if (ttftTxt) tipParts.push(uiT('ttft') + ttftTxt);
        tipParts.push(sp.sampleCount + uiT('speedTurnsTip'));
        if (sp.subagentTokens > 0) tipParts.push(uiT('speedSubTip') + fmt(sp.subagentTokens));
        tipParts.push(uiT('metricScopeTip'));
        html.push('<div class="zp-row zp-speed" id="zp-speed" title="' + tipParts.join(' · ') + '">' +
          '<div class="zp-lab"><span>' + uiT('rowSpeed') + '</span><span class="zp-val">' + spParts.join(' · ') + '</span></div></div>');
      }
    }
    var warns = [];
    var warnTips = [];
    var dbErr = d && d.diag && d.diag.dbError;
    if (dbErr && dbErr.message) {
      warns.push(uiT('errDb'));
      warnTips.push((dbErr.op ? dbErr.op + ': ' : '') + String(dbErr.message));
    }
    var provKind = (d && d.ctx && d.ctx.providerKind) || (ctxData && ctxData.providerKind) || null;
    var planKind = (d && d.ctx && d.ctx.planKind) || (ctxData && ctxData.planKind) || null;
    /* The page never sees upstream prose, so the warning keys off the round's
     * controlled class instead of a message string. A source with no credential
     * to use never applied and stays quiet, as before. The monitor source has
     * no 5h/weekly pool for the start plan at all, so on that tier an empty
     * observation is the tier's shape, not a quota fault. */
    var monRec = q && q.obs && q.obs.sources && q.obs.sources.monitor;
    if (monRec && monRec.attemptResult === 'failed' && !q.fiveHour && !q.weekly &&
        provKind !== 'third' && provKind !== 'apikey' && planKind !== 'start-plan') {
      warns.push(uiT('errQuota'));
      warnTips.push('quota: ' + (monRec.errorClass || 'unknown'));
    }
    if (warns.length) {
      html.push('<div class="zp-warn" id="zp-hud-warn" title="' + wbEsc(warnTips.join(' · ').slice(0, 160)) + '">' + wbEsc(warns.join(' · ')) + '</div>');
    }
    var hasLanes = !!(d && d.catalog && Array.isArray(d.catalog.sessions) && d.catalog.sessions.length);
    if (!html.length && !hasLanes) html.push('<div class="zp-wait">' + uiT('noData') + '</div>');
    html.push('<div class="zp-age" id="zp-age"></div>');
    body.innerHTML = html.join('');
    // lanes (v0.22) live between the rows and the age line; renderBody runs on
    // every push, so the catalog must repaint here or the next wipe drops it
    renderLanes(d);
    lanesWire();
    splanHudWire();
    if (typeof tpsDashEnsure === 'function') tpsDashEnsure();
    renderAge();
    watchAgeGuard();
    effortRowSync(); // renderBody wipes the body; re-add the effort row now
    syncResetTipAfterRender();
  }

  /* age ticker is registered via zpAddInterval inside buildHud() */

  /* ---- effort strip ---------------------------------------------------- */
  /* The host ships a NATIVE thought-effort slider inside the model panel
   * (composer-model-panel → input[data-testid="composer-thought-slider"],
   * a React-controlled range 0..2 = 低/高/最高, aria-valuetext localized).
   * Bridge it without duplicating UI:
   *   read  — any time, from the model trigger's aria ("<model> 低|高|最高"),
   *           even while the panel is closed;
   *   set   — open the panel (synthetic mouse only), drive the range input
   *           via the HTMLInputElement.prototype value setter (React ignores
   *           bare .value=), verify the trigger aria followed, close the
   *           panel with an outside pointerdown. NO synthetic keyboard
   *           events anywhere: a synthetic Escape would trip the desktop
   *           CLI's interrupt shortcut in this very renderer.
   * The HUD row is display + click-to-cycle; the host persists the level. */
  var EFF_TRIGGER = '[data-testid="chat-model-select-trigger"]';
  var EFF_PANEL = '[data-testid="composer-model-panel"]';
  var EFF_SLIDER = 'input[data-testid="composer-thought-slider"]';
  var EFF_RE = /\s(低|中|高|最高)$/;
  var EFF_LEVELS = ['低', '高', '最高']; // host range 0..2, verified 0.4.4
  var effortLast = { seq: 0, pending: false, ok: false, level: null, label: null, error: null };

  function effortRead() {
    var trig = document.querySelector(EFF_TRIGGER);
    if (!trig) return null;
    var aria = trig.getAttribute('aria-label') || '';
    var m = aria.match(EFF_RE);
    if (!m) return null; // model without a thought suffix (or no composer)
    return { model: aria.replace(EFF_RE, ''), level: EFF_LEVELS.indexOf(m[1]), label: m[1] };
  }

  function effMouse(el) {
    var r = el.getBoundingClientRect();
    var o = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('click', o));
  }

  function effClosePanel() {
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  }

  function effNormLevel(v) {
    if (typeof v === 'number' && v >= 0 && v < EFF_LEVELS.length) return v;
    if (typeof v === 'string') {
      var i = EFF_LEVELS.indexOf(v);
      if (i >= 0) return i;
      var alias = { low: 0, high: 1, max: 2 }[v.toLowerCase()];
      if (alias != null) return alias;
    }
    return null;
  }

  function effortSet(v) {
    var level = effNormLevel(v);
    effortLast.seq++;
    effortLast.pending = true;
    effortLast.ok = false;
    effortLast.error = null;
    effortLast.level = null;
    effortLast.label = null;
    if (level == null) {
      effortLast.pending = false;
      effortLast.error = 'bad-level';
      return effortLast.seq;
    }
    var cur = effortRead();
    if (cur && cur.level === level) { // no-op already there
      effortLast.pending = false;
      effortLast.ok = true;
      effortLast.level = level;
      effortLast.label = cur.label;
      return effortLast.seq;
    }
    var trig = document.querySelector(EFF_TRIGGER);
    if (!trig) { effortLast.pending = false; effortLast.error = 'no-trigger'; return effortLast.seq; }
    var panelOpen = !!document.querySelector(EFF_PANEL);
    if (!panelOpen) effMouse(trig); // if the user had it open, leave it open
    var tries = 0;
    (function pollPanel() {
      var inp = document.querySelector(EFF_SLIDER);
      if (!inp) {
        if (++tries > 16) { if (!panelOpen) effClosePanel(); effortLast.pending = false; effortLast.error = 'panel-timeout'; return; }
        setTimeout(pollPanel, 150);
        return;
      }
      var max = Number(inp.max || EFF_LEVELS.length - 1);
      if (level > max) level = 0; // cycle wrap against the host's own scale
      var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, String(level));
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      var vtries = 0;
      (function pollVerify() {
        var now = effortRead();
        if (now && now.level === level) {
          if (!panelOpen) effClosePanel();
          effortLast.pending = false;
          effortLast.ok = true;
          effortLast.level = level;
          effortLast.label = now.label;
          return;
        }
        if (++vtries > 10) { if (!panelOpen) effClosePanel(); effortLast.pending = false; effortLast.error = 'verify-timeout'; return; }
        setTimeout(pollVerify, 120);
      })();
    })();
    return effortLast.seq;
  }

  function effortCycle() {
    var cur = effortRead();
    if (!cur || cur.level < 0) {
      effortLast.seq++;
      effortLast.pending = false;
      effortLast.ok = false;
      effortLast.error = cur ? 'unknown-level' : 'no-effort';
      return effortLast.seq;
    }
    return effortSet((cur.level + 1) % EFF_LEVELS.length);
  }

  /* sync the HUD row from the trigger aria — host truth re-read every tick,
   * so same-version payload copies converge (no closure state displayed) */
  function effortRowSync() {
    var body = document.getElementById('zp-body');
    if (!body) return;
    var api = window.__zprism;
    if (!api || api.version !== PRISM_VERSION) return; // stale-payload sentinel
    var row = document.getElementById('zp-eff');
    var e = effortRead();
    if (!e) { if (row) row.remove(); return; }
    if (!row) {
      row = document.createElement('div');
      row.id = 'zp-eff';
      row.className = 'zp-eff';
      body.appendChild(row);
      row.innerHTML = '<span class="zp-eff-lab"></span><span class="zp-eff-val"></span>';
    }
    var lab = row.querySelector('.zp-eff-lab');
    var labTxt = uiT('rowEffort');
    if (lab && lab.textContent !== labTxt) lab.textContent = labTxt;
    row.title = uiT('effortTipPrefix') + e.model + uiT('effortTipSuffix');
    var val = row.querySelector('.zp-eff-val');
    var txt = effortLast.pending ? '…' : e.label;
    if (val.textContent !== txt) val.textContent = txt;
  }
  /* effort-row ticker is registered via zpAddInterval inside buildHud() */

  /* ---- context vial engine (optical shader + shared helpers) -----------
   * Shared clean-room WebGL2 glass/water shader template, color thresholds,
   * resize coordination, and popover/dock host lifecycle.
   * v0.17 upstream-aligned: no external composer-side mini vial; the optical
   * water vial lives inside the popover's left stage (08b-vial-pop.js) and
   * is summoned from the in-toolbar telemetry pill (08c-vial-dock.js). */
  var ctxData = null;
  var ctxBreakData = null; // transcript chars-ratio breakdown (data plane)
  var speedData = null;
  var compactData = null; // compaction history + host threshold (data plane, v0.21)
  var resetData = null;
  var zpVialWake = null; // set by buildVial; theme hooks call it guarded
  var zpBeamRefresh = null; // set by beamBuild; theme & data hooks call it guarded
  var zpSetBeamMode = null; // set by beamBuild; HUD settings panel calls it
  var zpRimRefresh = null; // set by rimBuild; theme & customCss hooks call it guarded
  var zpSetRimMode = null; // set by rimBuild; HUD settings panel calls it
  var zpDraftCheckRestore = null; // set by draftBuild; session observer calls it
  var zpWorkSync = null; // set by workBuild; session observer calls it
  var vialWired = false;
  var vialPlaceRaf = 0;
  var vialRo = null;
  var vialObsComp = null;
  var vialObsParent = null;
  var vialObsHud = null;
  var vialObsPop = null;

  function vialSyncResizeTargets() {
    if (!vialRo) return;
    var comp = document.querySelector('[data-testid="v4-composer"]');
    var parent = comp ? comp.parentElement : null;
    var hud = document.getElementById('zprism-hud');
    var pop = document.getElementById('zprism-vial-pop');
    if (vialObsComp !== comp) {
      if (vialObsComp) { try { vialRo.unobserve(vialObsComp); } catch (e) {} }
      if (comp) { try { vialRo.observe(comp); } catch (e) {} }
      vialObsComp = comp;
    }
    if (vialObsParent !== parent) {
      if (vialObsParent) { try { vialRo.unobserve(vialObsParent); } catch (e) {} }
      if (parent) { try { vialRo.observe(parent); } catch (e) {} }
      vialObsParent = parent;
    }
    if (vialObsHud !== hud) {
      if (vialObsHud) { try { vialRo.unobserve(vialObsHud); } catch (e) {} }
      if (hud) { try { vialRo.observe(hud); } catch (e) {} }
      vialObsHud = hud;
    }
    if (vialObsPop !== pop) {
      if (vialObsPop) { try { vialRo.unobserve(vialObsPop); } catch (e) {} }
      if (pop) { try { vialRo.observe(pop); } catch (e) {} }
      vialObsPop = pop;
    }
  }

  function vialSchedulePlace() {
    if (zpStale() || vialPlaceRaf) return;
    if (!ctxData && !speedData) {
      var pop = document.getElementById('zprism-vial-pop');
      if (!pop || pop.style.display !== 'block') return;
    }
    vialPlaceRaf = requestAnimationFrame(function () {
      vialPlaceRaf = 0;
      if (zpStale()) return;
      placeVial();
    });
  }

  function ctxPct(d) {
    return d && d.capacity > 0 ? Math.min(100, (d.tokens / d.capacity) * 100) : 0;
  }
  function ctxColor(p) {
    return p > 80 ? '#ef4444' : p > 50 ? '#f59e0b' : '';
  }
  function vialHexRgb(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    var n = parseInt(m[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  var vialTintMemo = { at: 0, val: null };
  function vialTintNow(pct) {
    var thr = ctxColor(pct);
    if (thr) return vialHexRgb(thr);
    var now = Date.now();
    if (!vialTintMemo.val || now - vialTintMemo.at > 2000) {
      var cs = getComputedStyle(document.documentElement).getPropertyValue('--color-brand');
      vialTintMemo.val = vialHexRgb(cs) || (hostIsDark() ? [0.176, 0.831, 0.749] : [0.051, 0.58, 0.533]);
      vialTintMemo.at = now;
    }
    return vialTintMemo.val;
  }

  /* shallow-water wave sampler (shared with 08b-vial-pop.js) -------------- */
  function vialWaveAt(p, u) {
    var t = Math.max(0, Math.min(1, (u + 1) * 0.5)) * (p.N - 1);
    var i = Math.max(0, Math.min(p.N - 2, Math.floor(t)));
    var f = t - i;
    return p.h[i] * (1 - f) + p.h[i + 1] * f;
  }

  /* optical renderer: WebGL2 glass/water, clean-room shader -------------- */
  var VIAL_VERT = [
    '#version 300 es',
    'in vec2 a_pos;',
    'out vec2 v_uv;',
    'void main() {',
    '  v_uv = a_pos * 0.5 + 0.5;',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}'
  ].join('\n');
  /* v0.17 tier-C: the shader source is now a template (VIAL_FRAG_SRC) that
   * vialFragSrc(geoTable) instantiates, so the popover's big stage (08b)
   * reuses the same clean-room GLSL with its own geometry constants. The mini
   * table renders byte-identical to the previous inline string. */
  var VIAL_FRAG_SRC = [
    '#version 300 es',
    'precision highp float;',
    'in vec2 v_uv;',
    'out vec4 outColor;',
    'uniform vec2 u_res;',
    'uniform float u_time;',
    'uniform float u_dark;',
    'uniform float u_fill;',
    'uniform float u_crit;',
    'uniform vec3 u_tint;',
    'uniform float u_wave[16];',
    'uniform vec4 u_bub[6];',
    'const float CX = 11.0;',
    'const float R_OUT = 10.0;',
    'const float R_IN = 8.85;',
    'const float YMID = 27.0;',
    'const float H_OUT = 26.0;',
    'const float RC_OUT = 5.6;',
    'const float H_IN = 24.8;',
    'const float RC_IN = 4.7;',
    'const float CH_TOP = 6.0;',
    'const float CH_BOT = 48.0;',
    'void layerOver(inout vec3 c, inout float a, vec3 sc, float sa) {',
    '  float s = clamp(sa, 0.0, 1.0);',
    '  if (s <= 1e-4) return;',
    '  float oa = s + a * (1.0 - s);',
    '  c = (sc * s + c * a * (1.0 - s)) / max(oa, 1e-4);',
    '  a = oa;',
    '}',
    'float rBox(vec2 p, vec2 he, float r) {',
    '  vec2 d = abs(p) - (he - vec2(r));',
    '  return length(max(d, vec2(0.0))) + min(max(d.x, d.y), 0.0) - r;',
    '}',
    'float capsuleHalf(float y, float rSide, float rc) {',
    '  float top = YMID - rSide;',
    '  float bot = YMID + rSide;',
    '  if (y < top || y > bot) return 0.0;',
    '  float cyT = top + rc;',
    '  if (y < cyT) { float ddt = cyT - y; return rSide - rc + sqrt(max(0.0, rc * rc - ddt * ddt)); }',
    '  float cyB = bot - rc;',
    '  if (y > cyB) { float db = y - cyB; return rSide - rc + sqrt(max(0.0, rc * rc - db * db)); }',
    '  return rSide;',
    '}',
    'float waveAt(float u) {',
    '  float t = clamp((u + 1.0) * 0.5, 0.0, 1.0) * 15.0;',
    '  float acc = u_wave[0];',
    '  for (int i = 0; i < 15; i++) acc = mix(acc, u_wave[i + 1], clamp(t - float(i), 0.0, 1.0));',
    '  return acc;',
    '}',
    'float hash12(vec2 p) {',
    '  vec3 p3 = fract(vec3(p.xyx) * 0.1031);',
    '  p3 += dot(p3, p3.zyx + 31.32);',
    '  return fract((p3.x + p3.y) * p3.z);',
    '}',
    'float vnoise(vec2 p) {',
    '  vec2 i = floor(p);',
    '  vec2 f = fract(p);',
    '  vec2 u = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),',
    '             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);',
    '}',
    'void main() {',
    '  vec2 px = vec2(v_uv.x * 22.0, (1.0 - v_uv.y) * 54.0);',
    '  float dx = px.x - CX;',
    '  float dOut = -rBox(vec2(dx, px.y - YMID), vec2(R_OUT, H_OUT), RC_OUT);',
    '  if (dOut <= -0.7) { outColor = vec4(0.0); return; }',
    '  float dIn = -rBox(vec2(dx, px.y - YMID), vec2(R_IN, H_IN), RC_IN);',
    '  float bodyAA = smoothstep(-0.55, 0.45, dOut);',
    '  float uOut = clamp(dx / R_OUT, -1.0, 1.0);',
    '  float rIn = capsuleHalf(px.y, R_IN, RC_IN);',
    '  float uIn = rIn > 0.5 ? clamp(dx / rIn, -1.0, 1.0) : clamp(dx / R_IN, -1.0, 1.0);',
    '  float nz = sqrt(max(0.0, 1.0 - uIn * uIn));',
    '  bool inBore = dIn > -0.5;',
    '  float boreMask = smoothstep(-0.45, 0.55, dIn);',
    '  float baseSurf = CH_BOT - clamp(u_fill, 0.0, 1.0) * (CH_BOT - CH_TOP);',
    '  float surfC = baseSurf + waveAt(uIn) + waveAt(uIn * 0.8) * 0.3;',
    '  float persp = 1.05 * nz;',
    '  float surfB = surfC - persp;',
    '  float surfF = surfC + persp;',
    '  vec3 col = vec3(0.0);',
    '  float alpha = 0.0;',
    // glass air backing, edge-biased lens
    '  float lens = pow(abs(uOut), 2.6);',
    '  vec3 airCol = u_dark > 0.5 ? vec3(0.60, 0.72, 0.78) : vec3(0.85, 0.90, 0.93);',
    '  layerOver(col, alpha, airCol, (u_dark > 0.5 ? 0.10 : 0.22) * (0.30 + 0.70 * lens) * bodyAA);',
    // liquid body: brand gradient + flow noise + surface crown + critical shift
    '  if (inBore && px.y >= surfB - 0.5) {',
    '    float depth = max(0.0, px.y - surfC);',
    '    vec3 body = mix(u_tint * 0.52, u_tint, 0.30 + 0.70 * nz) * (0.62 + 0.38 * nz);',
    '    float flow = vnoise(vec2(dx * 0.55, px.y * 0.55 + u_time * 3.0));',
    '    body *= 0.90 + 0.20 * flow * nz;',
    '    body += mix(u_tint, vec3(1.0), 0.42) * exp(-depth / 6.0) * (0.35 + 0.65 * nz) * 0.14;',
    '    if (u_crit > 0.5) body *= 1.10;',
    '    body = mix(body, u_tint * 0.42, smoothstep(2.2, 0.35, dIn) * 0.30);',
    '    float botScatter = exp(-dx * dx / 49.0 - (px.y - 45.0) * (px.y - 45.0) / 12.0);',
    '    body += mix(u_tint, vec3(1.0), 0.35) * botScatter * 0.14;',
    '    layerOver(col, alpha, clamp(body, vec3(0.0), vec3(1.0)), boreMask * 0.94);',
    '  }',
    // speckles (twinkle freezes when the physics sleeps — intended)
    '  if (inBore && px.y > surfC + 1.5) {',
    '    float rnd = hash12(floor(vec2(dx * 2.1, px.y * 2.1 - u_time * 4.0)));',
    '    float tw = 0.5 + 0.5 * sin(u_time * 1.7 + rnd * 40.0);',
    '    layerOver(col, alpha, mix(vec3(1.0), u_tint, 0.25), step(0.965, rnd) * tw * nz * boreMask * 0.5);',
    '  }',
    // bubbles
    '  for (int i = 0; i < 6; i++) {',
    '    vec4 b = u_bub[i];',
    '    if (b.w <= 0.0 || px.y < surfC + 0.8) continue;',
    '    float bd = length(px - vec2(CX + b.x, b.y)) / max(0.55, b.z);',
    '    float halo = exp(-bd * bd * 1.6) * b.w * boreMask;',
    '    float ring = (1.0 - smoothstep(0.62, 1.05, bd)) * smoothstep(0.30, 0.72, bd) * b.w * boreMask;',
    '    float core = (1.0 - smoothstep(0.16, 0.60, bd)) * b.w * boreMask;',
    '    layerOver(col, alpha, mix(u_tint, vec3(1.0), 0.5), halo * 0.35);',
    '    layerOver(col, alpha, mix(u_tint, vec3(0.85, 0.95, 1.0), 0.6), ring * 0.7);',
    '    layerOver(col, alpha, vec3(0.96, 0.99, 1.0), core * 0.85);',
    '  }',
    // surface disc + meniscus blade + under-shadow
    '  if (inBore) {',
    '    if (px.y >= surfB - 0.5 && px.y <= surfF + 0.5) {',
    '      float dv = clamp((px.y - surfB) / max(0.7, surfF - surfB), 0.0, 1.0);',
    '      vec3 disc = mix(u_tint * 0.85, mix(u_tint, vec3(1.0), 0.5), 0.3 + 0.7 * dv);',
    '      float dm = smoothstep(-0.45, 0.45, px.y - surfB) * smoothstep(-0.45, 0.45, surfF - px.y) * boreMask;',
    '      layerOver(col, alpha, disc, dm * (u_dark > 0.5 ? 0.62 : 0.55));',
    '    }',
    '    float dF = abs(px.y - surfF);',
    '    vec3 mCol = mix(u_tint, vec3(1.0), 0.55);',
    '    if (u_crit > 0.5) mCol = mix(mCol, vec3(1.0, 0.93, 0.82), 0.45);',
    '    layerOver(col, alpha, mCol, exp(-dF * dF / 3.6) * boreMask * 0.35);',
    '    layerOver(col, alpha, mix(mCol, vec3(1.0), 0.35), (1.0 - smoothstep(0.30, 0.90, dF)) * boreMask * 0.9);',
    '    float dU = abs(px.y - (surfF + 1.1));',
    '    layerOver(col, alpha, u_tint * 0.45, (1.0 - smoothstep(0.20, 0.90, dU)) * boreMask * 0.4);',
    '  }',
    // vertical glass specular thread
    '  if (px.y > 4.0 && px.y < 50.0) {',
    '    bool sub = px.y >= surfC;',
    '    float th = (1.0 - smoothstep(0.20, 0.85, abs(dx + 6.2)))',
    '      * smoothstep(4.0, 9.0, px.y) * (1.0 - smoothstep(45.0, 50.0, px.y))',
    '      * smoothstep(0.60, 1.60, dOut);',
    '    vec3 thCol = sub ? vec3(0.97, 0.99, 1.0) : (u_dark > 0.5 ? vec3(0.72, 0.84, 0.90) : vec3(0.45, 0.62, 0.68));',
    '    layerOver(col, alpha, thCol, th * (sub ? 0.42 : 0.26));',
    '  }',
    // outer capsule rim
    '  float rim = smoothstep(1.50, 0.85, dOut) * smoothstep(-0.35, 0.35, dOut);',
    '  vec3 rimL = u_dark > 0.5 ? vec3(0.58, 0.72, 0.80) : vec3(0.20, 0.30, 0.34);',
    '  vec3 rimR = u_dark > 0.5 ? vec3(0.16, 0.24, 0.30) : vec3(0.28, 0.38, 0.42);',
    '  layerOver(col, alpha, mix(rimL, rimR, smoothstep(-0.60, 0.70, uOut)), rim * 0.85);',
    // dither against 8-bit banding
    '  float dith = (hash12(gl_FragCoord.xy + fract(u_time * 7.0) * 31.0) - 0.5) / 255.0;',
    '  outColor = vec4(clamp(col + vec3(dith), 0.0, 1.0), clamp(alpha + dith * step(0.01, alpha), 0.0, 1.0));',
    '}'
  ].join('\n');
  function vialFragSrc(g) {
    return VIAL_FRAG_SRC
      .replace('uniform vec4 u_bub[6];', 'uniform vec4 u_bub[' + g.nb + '];')
      .replace('const float CX = 11.0;', 'const float CX = ' + g.cx + ';')
      .replace('const float R_OUT = 10.0;', 'const float R_OUT = ' + g.rOut + ';')
      .replace('const float R_IN = 8.85;', 'const float R_IN = ' + g.rIn + ';')
      .replace('const float YMID = 27.0;', 'const float YMID = ' + g.yMid + ';')
      .replace('const float H_OUT = 26.0;', 'const float H_OUT = ' + g.hOut + ';')
      .replace('const float RC_OUT = 5.6;', 'const float RC_OUT = ' + g.rcOut + ';')
      .replace('const float H_IN = 24.8;', 'const float H_IN = ' + g.hIn + ';')
      .replace('const float RC_IN = 4.7;', 'const float RC_IN = ' + g.rcIn + ';')
      .replace('const float CH_TOP = 6.0;', 'const float CH_TOP = ' + g.chTop + ';')
      .replace('const float CH_BOT = 48.0;', 'const float CH_BOT = ' + g.chBot + ';')
      .replace('vec2 px = vec2(v_uv.x * 22.0, (1.0 - v_uv.y) * 54.0);',
        'vec2 px = vec2(v_uv.x * ' + g.uw + ', (1.0 - v_uv.y) * ' + g.uh + ');')
      .replace('float persp = 1.05 * nz;', 'float persp = ' + g.persp + ' * nz;')
      .replace('vnoise(vec2(dx * 0.55, px.y * 0.55 + u_time * 3.0))',
        'vnoise(vec2(dx * ' + g.nsc + ', px.y * ' + g.nsc + ' + u_time * 3.0))')
      .replace('hash12(floor(vec2(dx * 2.1, px.y * 2.1 - u_time * 4.0)))',
        'hash12(floor(vec2(dx * ' + g.ssc + ', px.y * ' + g.ssc + ' - u_time * 4.0)))')
      .replace('for (int i = 0; i < 6; i++) {', 'for (int i = 0; i < ' + g.nb + '; i++) {')
      .replace('if (px.y > 4.0 && px.y < 50.0) {',
        'if (px.y > ' + (g.thA || '4.0') + ' && px.y < ' + (g.thB || '50.0') + ') {')
      .replace('smoothstep(4.0, 9.0, px.y) * (1.0 - smoothstep(45.0, 50.0, px.y))',
        g.thWin || 'smoothstep(4.0, 9.0, px.y) * (1.0 - smoothstep(45.0, 50.0, px.y))')
      .replace('abs(dx + 6.2)', 'abs(dx + ' + g.thx + ')');
  }
  function vialCompile(gl, frag) {
    function make(type, src) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        var log = gl.getShaderInfoLog(sh) || 'shader error';
        gl.deleteShader(sh);
        throw new Error(log);
      }
      return sh;
    }
    var vs = make(gl.VERTEX_SHADER, VIAL_VERT);
    var fs = make(gl.FRAGMENT_SHADER, frag);
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link error');
    return prog;
  }
  /* program + buffer + attribs for one GL context (fresh or restored) */
  function vialGlSetup(gl, frag) {
    var prog = vialCompile(gl, frag);
    var u = {
      res: gl.getUniformLocation(prog, 'u_res'),
      time: gl.getUniformLocation(prog, 'u_time'),
      dark: gl.getUniformLocation(prog, 'u_dark'),
      fill: gl.getUniformLocation(prog, 'u_fill'),
      crit: gl.getUniformLocation(prog, 'u_crit'),
      tint: gl.getUniformLocation(prog, 'u_tint'),
      wave: gl.getUniformLocation(prog, 'u_wave[0]'),
      bub: gl.getUniformLocation(prog, 'u_bub[0]')
    };
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    return { prog: prog, buf: buf, u: u };
  }
  function vialDisposeGl(st) {
    if (!st || st.disposed) return;
    st.disposed = true;
    var gl = st.gl;
    if (!gl) return;
    try {
      if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
        st.lost = true;
        st.gl = null;
        return;
      }
      try { gl.useProgram(null); } catch (e) {}
      try { gl.bindBuffer(gl.ARRAY_BUFFER, null); } catch (e) {}
      if (st.buf) { try { gl.deleteBuffer(st.buf); } catch (e) {} st.buf = null; }
      if (st.prog) { try { gl.deleteProgram(st.prog); } catch (e) {} st.prog = null; }
      try {
        var lc = gl.getExtension && gl.getExtension('WEBGL_lose_context');
        if (lc && typeof lc.loseContext === 'function') lc.loseContext();
      } catch (e) {}
    } catch (e) {}
    st.lost = true;
    st.gl = null;
  }
  function buildVial() {
    var pop = document.getElementById('zprism-vial-pop');
    var style = document.getElementById('zprism-vial-style');
    if (pop && style) return pop;
    ['zprism-vial', 'zprism-vial-pop', 'zprism-vial-dock', 'zprism-vial-style'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.remove();
    });
    vialDockLastPos = null;
    style = document.createElement('style');
    style.id = 'zprism-vial-style';
    style.textContent = VIAL_POP_CSS;
    document.documentElement.appendChild(style);
    pop = document.createElement('div');
    pop.id = 'zprism-vial-pop';
    document.documentElement.appendChild(pop);
    buildVialPopSkeleton(pop);
    vialDockBuild();
    zpVialWake = function () { vialBigWake(); };
    if (!vialWired) {
      vialWired = true;
      zpAddListener(document, 'pointerdown', function (e) {
        var pop2 = document.getElementById('zprism-vial-pop');
        if (!pop2 || pop2.style.display !== 'block') return;
        var t = e.target;
        if (pop2.contains(t)) return;
        var dockEl = document.getElementById('zprism-vial-dock');
        if (dockEl && dockEl.contains(t)) return;
        var subCardEl = document.getElementById('zprism-subagent-card');
        if (subCardEl && subCardEl.contains(t)) return;
        /* stacked compact floaters (v0.21.2): confirm card + panel ride ON
         * the open pop — tapping them must not kill the pop beneath */
        var csub = document.getElementById('zprism-compact-submit');
        if (csub && csub.contains(t)) return;
        var cpan = document.getElementById('zprism-compact-card');
        if (cpan && cpan.contains(t)) return;
        var caEl = document.getElementById('zprism-ctx-audit-card');
        if (caEl && caEl.contains(t)) return;
        vialPopClose();
      }, true);
      zpAddListener(document, 'visibilitychange', function () {
        if (!document.hidden) vialBigWake();
      });
      zpAddListener(window, 'resize', vialSchedulePlace);
      if (typeof ResizeObserver === 'function') {
        vialRo = zpAddObserver(new ResizeObserver(vialSchedulePlace));
      }
      zpAddDisposer(function () {
        if (vialPlaceRaf) { cancelAnimationFrame(vialPlaceRaf); vialPlaceRaf = 0; }
        vialObsComp = null;
        vialObsParent = null;
        vialObsHud = null;
        vialObsPop = null;
        vialRo = null;
      });
    }
    vialSyncResizeTargets();
    return pop;
  }

  function vialSyncStackedCards() {
    var cc = document.getElementById('zprism-compact-card');
    if (cc && cc.classList.contains('open') && typeof cmpPanelPlace === 'function') cmpPanelPlace();
    var cs = document.getElementById('zprism-compact-submit');
    if (cs && cs.classList.contains('open') && typeof cmpStackPlace === 'function') cmpStackPlace(cs);
    var ca = document.getElementById('zprism-ctx-audit-card');
    if (ca && ca.classList.contains('open') && typeof ctxAuditCardPlace === 'function') ctxAuditCardPlace(ca);
    var sc = document.getElementById('zprism-subagent-card');
    if (sc && sc.classList.contains('open') && typeof subCardPlace === 'function') {
      var st = document.getElementById('zp-v-subtrigger');
      if (st) subCardPlace(st);
    }
    var bq = document.getElementById('zprism-bgquota-card');
    if (bq && bq.classList.contains('open') && typeof bgqCardPlace === 'function') {
      var bt = document.getElementById('zp-bgq-trigger');
      if (bt) bgqCardPlace(bt);
    }
    if (typeof zpPlaceFloatPanel === 'function') zpPlaceFloatPanel();
  }

  /* Anchor popover above its trigger (falling back below only when below fits
   * or holds more space) and cap max-height to the chosen side's clearance so
   * expanding sections grow upward instead of sliding over the pill or off-screen. */
  function vialLayoutPop(pop, anchor) {
    if (!pop || pop.style.display !== 'block') return;
    var prevScroll = pop.scrollTop || 0;
    pop.style.maxHeight = '';
    var pw = pop.offsetWidth || (vialCardMode() === 'bar' ? 344 : 476);
    var ph = pop.offsetHeight || 310;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var gap = 14, pad = 8;
    var left, top, capped = false;
    if (anchor) {
      var r = anchor.getBoundingClientRect();
      var center = anchor.id === 'zp-vd-ring' || anchor.id === 'zprism-vial-dock';
      left = center ? (r.left + r.width / 2 - pw * 0.5) : (r.right - pw);
      var availAbove = Math.floor(r.top - gap - pad);
      var availBelow = Math.floor(vh - r.bottom - gap - pad);
      if (ph <= availAbove) {
        top = r.top - ph - gap;
      } else if (ph <= availBelow) {
        top = r.bottom + gap;
      } else if (availAbove >= availBelow && availAbove >= 160) {
        pop.style.maxHeight = availAbove + 'px';
        capped = true;
        ph = pop.offsetHeight || availAbove;
        top = r.top - ph - gap;
      } else if (availBelow > availAbove && availBelow >= 160) {
        pop.style.maxHeight = availBelow + 'px';
        capped = true;
        ph = pop.offsetHeight || availBelow;
        top = r.bottom + gap;
      } else {
        var capH = Math.max(120, vh - pad * 2);
        if (ph > capH) {
          pop.style.maxHeight = capH + 'px';
          capped = true;
          ph = pop.offsetHeight || capH;
        }
        top = Math.max(pad, Math.min(r.top - ph - gap, vh - ph - pad));
      }
    } else {
      var capNoAnchor = Math.max(160, vh - pad * 2);
      if (ph > capNoAnchor) {
        pop.style.maxHeight = capNoAnchor + 'px';
        capped = true;
        ph = pop.offsetHeight || capNoAnchor;
      }
      left = vw - pw - 16;
      top = vh - ph - 80;
    }
    pop.scrollTop = capped ? prevScroll : 0;
    left = Math.round(Math.max(pad, Math.min(left, vw - pw - pad)));
    top = Math.round(Math.max(pad, Math.min(top, vh - ph - pad)));
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    vialSyncStackedCards();
  }

  function renderVial() {
    if (!ctxData) return;
    var pop = buildVial();
    vialBigSyncTarget();
    if (pop && pop.style.display === 'block') {
      renderVialPop();
      placeVialPop();
    }
    vialDockSync();
  }

  function placeVial() {
    if (zpStale()) return;
    vialSyncResizeTargets();
    var comp = document.querySelector('[data-testid="v4-composer"]');
    var compR = null;
    if (comp) {
      var cr = comp.getBoundingClientRect();
      if (cr.width > 0 && cr.height > 0) compR = cr;
    }
    vialDockPlace(comp, compR);
    var pop = document.getElementById('zprism-vial-pop');
    if (pop && pop.style.display === 'block') placeVialPop();
  }
  /* ---- context vial popover & composer telemetry dock (upstream-aligned) --
   * Two-column ↔ slim-bar context breakdown popover (left: 46×176 WebGL2
   * optical vial + tick ruler + live tok/s; right: segmented context bar,
   * telemetry, model row, Quota/Trend/Cache tabs — cache tab body & hit
   * sparkline live in 08h-cache-tab.js) paired with the composer
   * telemetry pill (dot % + tok/s · cache%).
   *
   * Key invariants:
   *   • Pure declarations at top level (document-start safety).
   *   • #zprism-vial-pop stays display:block when open (inner .zp-vc-grid
   *     owns the layout; [data-zp-vial-mode="bar"] hides .zp-vc-l & narrows
   *     the card from 476px to 344px) so display==='block' checks stay valid.
   *   • Popover skeleton & big-vial canvas are built ONCE; refreshes mutate
   *     only text/bars/list slots so the WebGL2 context is never torn down.
   *   • Big-vial GL initializes lazily on first popover open in vial mode and
   *     parks rAF whenever the popover closes, switches to bar mode, settles,
   *     or document.hidden.
   *   • Zero bare color literals outside var(--*, fallback) (color ratchet). */
  var VIAL_BIG_W = 46, VIAL_BIG_H = 176;
  var VIAL_BIG_R_IN = 18.6, VIAL_BIG_CH_TOP = 18, VIAL_BIG_CH_BOT = 158;
  var VIAL_BIG_BUB = 14;
  var VIAL_TICK_LEVELS = [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875];

  var VIAL_GEO_BIG = {
    uw: '46.0', uh: '176.0', cx: '23.0', rOut: '21.0', rIn: '18.6',
    yMid: '88.0', hOut: '86.0', rcOut: '14.0', hIn: '83.4', rcIn: '12.4',
    chTop: '18.0', chBot: '158.0', persp: '5.6', nsc: '0.42', ssc: '1.55',
    thx: '12.0', nb: VIAL_BIG_BUB,
    thA: '14.0', thB: '162.0',
    thWin: 'smoothstep(14.0, 30.0, px.y) * (1.0 - smoothstep(146.0, 162.0, px.y))'
  };

  var VBP = null; // big-vial physics state (lazy)
  var vialBigGl = null; // big-vial WebGL2 context state (lazy)
  var vialPopAnchor = null; // element the popover is currently anchored to
  var vialPopTab = 'quota'; // 'quota' | 'trend' | 'cache'
  var vialLastNonPlan = false; // tracks plan ↔ non-plan flip to auto-default tab
  var vialDockLastPos = null; // { x, y, w } — skip redundant dock writes

  var VIAL_POP_CSS =
    /* ---- two-column popover shell (vial | bar modes) ---- */
    '#zprism-vial-pop{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;width:476px;max-width:calc(100vw - 16px);' +
    'border-radius:16px;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;' +
    'font:12px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-popover,#161616) 94%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);' +
    'box-shadow:var(--zp-pop-shadow,0 18px 48px rgba(0,0,0,.48));' +
    'backdrop-filter:blur(20px) saturate(1.25);-webkit-backdrop-filter:blur(20px) saturate(1.25);' +
    'user-select:none;-webkit-user-select:none}' +
    '#zprism-vial-pop[data-zp-vial-mode="bar"]{width:344px}' +
    '#zprism-vial-pop::-webkit-scrollbar{width:4px}' +
    '#zprism-vial-pop::-webkit-scrollbar-thumb{border-radius:99px;background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 18%,transparent)}' +
    '#zprism-vial-pop .zp-v-glow{fill-opacity:calc(.24 * var(--zp-ambient,1))}' +
    '#zprism-vial-pop .zp-vc-grid{display:grid;grid-template-columns:132px minmax(0,1fr)}' +
    '#zprism-vial-pop[data-zp-vial-mode="bar"] .zp-vc-grid{grid-template-columns:minmax(0,1fr)}' +
    '#zprism-vial-pop[data-zp-vial-mode="bar"] .zp-vc-l{display:none}' +
    /* left column: CTX header + 46x176 optical stage + capacity ticks + tok/s */
    '#zprism-vial-pop .zp-vc-l{display:grid;grid-template-rows:auto 1fr auto;padding:14px 12px 12px;' +
    'border-right:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-vial-pop .zp-vc-ctxrow{display:flex;justify-content:space-between;align-items:baseline;padding:0 2px}' +
    '#zprism-vial-pop .zp-vc-ctxlab{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 48%,transparent);' +
    'font-weight:700;letter-spacing:.12em;font-size:11px}' +
    '#zprism-vial-pop .zp-vc-ctxpct{font-weight:800;font-size:15px;font-variant-numeric:tabular-nums}' +
    '#zprism-vial-pop .zp-vc-stagewrap{display:flex;justify-content:center;align-items:center;gap:7px;padding:12px 0 10px}' +
    '#zprism-vial-pop .zp-vc-stage{position:relative;width:' + VIAL_BIG_W + 'px;height:' + VIAL_BIG_H + 'px;cursor:pointer;flex:none}' +
    '#zprism-vial-pop .zp-vc-stage.zp-vial-empty{opacity:.5}' +
    '#zprism-vial-pop .zp-vc-fb{position:absolute;left:2px;right:2px;top:4px;bottom:4px;border-radius:14px;overflow:hidden;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 36%,transparent)}' +
    '#zprism-vial-pop .zp-vc-fbfill{position:absolute;left:0;right:0;bottom:0;height:0%;' +
    'background:var(--color-brand,#2dd4bf);border-radius:0 0 12px 12px;transition:height .3s ease}' +
    '#zprism-vial-pop .zp-vc-stage canvas{display:none}' +
    '#zprism-vial-pop .zp-vc-stage.zp-vial-gl .zp-vc-fb{visibility:hidden}' +
    '#zprism-vial-pop .zp-vc-stage.zp-vial-gl canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block}' +
    '#zprism-vial-pop .zp-vc-ticks{position:relative;width:42px;height:' + VIAL_BIG_H + 'px;flex:none}' +
    '#zprism-vial-pop .zp-vc-tick{position:absolute;left:0;height:0;display:flex;align-items:center;gap:5px;' +
    'transform:translateY(-50%);font-size:10px;font-variant-numeric:tabular-nums;white-space:nowrap;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
    '#zprism-vial-pop .zp-vc-tick i{display:block;width:5px;height:1.5px;border-radius:1px;background:currentColor;opacity:.75}' +
    '#zprism-vial-pop .zp-vc-tick.minor i{width:3px;opacity:.42}' +
    '#zprism-vial-pop .zp-vc-tick.minor span{display:none}' +
    '#zprism-vial-pop .zp-vc-tick.hot{color:var(--color-brand,#2dd4bf);font-weight:700}' +
    '#zprism-vial-pop .zp-vc-tps{text-align:center;font-size:12px;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);min-height:17px}' +
    /* right column: header + summary + segmented bar + telemetry + model + quota/trend */
    '#zprism-vial-pop .zp-vc-r{padding:14px 16px;display:grid;grid-template-columns:minmax(0,1fr);gap:0;min-width:0;align-content:start}' + // minmax(0,1fr) caps the implicit track: the nowrap model row used to blow the column 19px past its content box, clipping right-aligned values at the popover border
    '#zprism-vial-pop .zp-vc-hrow{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
    '#zprism-vial-pop .zp-vc-title{font-weight:800;font-size:14px;letter-spacing:.01em}' +
    '#zprism-vial-pop .zp-vc-tools{display:inline-flex;align-items:center;gap:6px;flex:none}' +
    '#zprism-vial-pop .zp-vc-pillbtn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:6px;' +
    'height:25px;padding:0 10px;border-radius:999px;cursor:pointer;font-size:11.5px;font-weight:600;' +
    'color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-vial-pop .zp-vc-pillbtn:hover{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 50%,transparent)}' +
    '#zprism-vial-pop .zp-vc-pillbtn i{width:6px;height:6px;border-radius:50%;background:var(--color-brand,#2dd4bf);' +
    'box-shadow:0 0 6px color-mix(in srgb,var(--color-brand,#2dd4bf) 80%,transparent)}' +
    '#zprism-vial-pop .zp-vc-pillbtn.bar{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 72%,transparent)}' +
    '#zprism-vial-pop .zp-vc-pillbtn.bar i{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 48%,transparent);box-shadow:none}' +
    '#zprism-vial-pop .zp-vc-gearbtn{all:unset;box-sizing:border-box;width:25px;height:25px;border-radius:999px;' +
    'display:inline-flex;align-items:center;justify-content:center;cursor:pointer;font-size:12px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-vial-pop .zp-vc-gearbtn:hover{color:var(--color-foreground,#e5e5e5);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 50%,transparent)}' +
    /* manual quota refresh (08f): idle ↻ → spinner → ✓ flash / warn tint */
    '#zprism-vial-pop .zp-vc-rebtn{font-size:13px;line-height:1}' +
    '#zprism-vial-pop .zp-vc-rebtn[hidden]{display:none}' +
    '#zprism-vial-pop .zp-vc-rebtn.loading{animation:zp-vc-spin .9s linear infinite;pointer-events:none;opacity:.7}' +
    '#zprism-vial-pop .zp-vc-rebtn.ok{color:var(--color-success,#22c55e);' +
    'border-color:color-mix(in srgb,var(--color-success,#22c55e) 45%,transparent)}' +
    '#zprism-vial-pop .zp-vc-rebtn.fail{color:var(--color-warning,#f59e0b);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 45%,transparent)}' +
    '@keyframes zp-vc-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}' +
    '#zprism-vial-pop .zp-vc-big{margin-top:9px;font-weight:800;font-size:15.5px;letter-spacing:.01em;font-variant-numeric:tabular-nums}' +
    '#zprism-vial-pop .zp-vc-sub{margin-top:2px;font-size:12px;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 65%,transparent)}' +
    /* segmented context bar + 80% warning marker */
    '#zprism-vial-pop .zp-vc-cbar{position:relative;margin-top:11px;height:7px;border-radius:4px;display:flex;overflow:visible;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 11%,transparent)}' +
    '#zprism-vial-pop .zp-vc-seg{height:100%;min-width:0;transition:width .35s ease,filter .15s ease;cursor:default}' +
    '#zprism-vial-pop .zp-vc-seg:hover{filter:brightness(1.35) saturate(1.1)}' +
    '#zprism-vial-pop .zp-vc-seg:first-child{border-radius:4px 0 0 4px}' +
    '#zprism-vial-pop .zp-vc-seg+.zp-vc-seg{margin-left:1.5px;border-radius:2px}' +
    '#zprism-vial-pop .zp-vc-seg.cache{background:linear-gradient(90deg,color-mix(in srgb,var(--color-brand,#2dd4bf) 74%,var(--color-background,#0a0a0a)),var(--color-brand,#2dd4bf))}' +
    '#zprism-vial-pop .zp-vc-seg.fresh{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 78%,var(--color-foreground,#e5e5e5))}' +
    '#zprism-vial-pop .zp-vc-seg.out{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 50%,var(--color-foreground,#e5e5e5))}' +
    '#zprism-vial-pop .zp-vc-mark80{position:absolute;top:-2px;bottom:-2px;left:80%;width:1.5px;border-radius:1px;background:var(--color-warning,#f59e0b);opacity:.85;pointer-events:none}' +
    /* transcript composition card (official-style dot list, collapsed by default) */
    '#zprism-vial-pop .zp-vc-brk{margin-top:7px;font-size:11.5px}' +
    '#zprism-vial-pop .zp-vc-brk-sum{display:flex;align-items:center;gap:6px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);cursor:default;min-height:16px}' +
    '#zprism-vial-pop .zp-vc-brk-sum .zp-vc-brk-caret{display:inline-block;transition:transform .2s ease;font-size:9px;opacity:.8}' +
    '#zprism-vial-pop .zp-vc-brk.open .zp-vc-brk-caret{transform:rotate(90deg)}' +
    '#zprism-vial-pop .zp-vc-brk-rows{display:none;margin-top:5px;grid-gap:5px}' +
    '#zprism-vial-pop .zp-vc-brk.open .zp-vc-brk-rows{display:grid}' +
    '#zprism-vial-pop .zp-vc-brk-row{display:flex;align-items:center;gap:7px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 72%,transparent)}' +
    '#zprism-vial-pop .zp-vc-brk-dot{width:7px;height:7px;border-radius:999px;flex:none}' +
    '#zprism-vial-pop .zp-vc-brk-lab{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-brk-val{margin-left:auto;font-weight:600;font-variant-numeric:tabular-nums;' +
    'color:var(--color-foreground,#e5e5e5);white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-tel{margin-top:9px;display:flex;justify-content:space-between;align-items:center;gap:8px;' +
    'font-size:12px;font-variant-numeric:tabular-nums;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);min-height:17px}' +
    '#zprism-vial-pop .zp-vc-tel-l{display:inline-flex;align-items:center;gap:6px;min-width:0}' +
    '#zprism-vial-pop .zp-vc-warn{padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;white-space:nowrap;' +
    'color:var(--color-warning,#f59e0b);background:color-mix(in srgb,var(--color-warning,#f59e0b) 14%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent)}' +
    '#zprism-vial-pop .zp-vc-div{margin:11px 0;height:1px;background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-vial-pop .zp-vc-mrow{display:flex;justify-content:space-between;align-items:baseline;gap:10px}' +
    '#zprism-vial-pop .zp-vc-mlab{font-size:12px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);flex:none}' +
    '#zprism-vial-pop .zp-vc-mval{font-weight:700;font-size:12.5px;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-mval small{font-weight:500;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent)}' +
    /* session cumulative row (Option A of poc/session-spend-preview): mirrors mrow */
    '#zprism-vial-pop .zp-vc-srow{display:flex;justify-content:space-between;align-items:baseline;gap:10px;cursor:default}' +
    '#zprism-vial-pop .zp-vc-slab{font-size:12px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);flex:none}' +
    '#zprism-vial-pop .zp-vc-sval{font-weight:700;font-size:12.5px;text-align:right;font-variant-numeric:tabular-nums;' +
    'display:inline-flex;align-items:baseline;gap:6px;overflow:hidden;white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-sval .zp-vc-ssep{font-weight:400;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 30%,transparent)}' +
    '#zprism-vial-pop .zp-vc-sval.mute{font-weight:500;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 42%,transparent)}' +
    '#zprism-vial-pop .zp-vc-ssub{margin-top:2px;font-size:10.5px;line-height:1.4;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 48%,transparent);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '#zprism-vial-pop .zp-vc-sopen{display:none;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;margin-top:8px;' +
    'padding:8px 9px;border-radius:10px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 9%,transparent)}' +
    '#zprism-vial-pop .zp-vc-sopen.on{display:grid}' +
    '#zprism-vial-pop .zp-vc-sopen .zp-vc-scell{display:grid;gap:1px;min-width:0}' +
    '#zprism-vial-pop .zp-vc-sopen .zp-vc-scellk{font-size:9.5px;font-weight:700;letter-spacing:.05em;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 42%,transparent)}' +
    '#zprism-vial-pop .zp-vc-sopen .zp-vc-scellv{font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;' +
    'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-sopen .zp-vc-scellv.dim{font-weight:600;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 72%,transparent)}' +
    /* quota / trend header & tabs */
    '#zprism-vial-pop .zp-vc-qhead{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
    '#zprism-vial-pop .zp-vc-plan{display:inline-flex;align-items:center;gap:7px;font-weight:800;font-size:13.5px}' +
    '#zprism-vial-pop .zp-vc-badge{padding:1px 8px;border-radius:999px;font-size:10.5px;font-weight:700;' +
    'color:var(--color-success,#22c55e);border:1px solid color-mix(in srgb,var(--color-success,#22c55e) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-success,#22c55e) 13%,transparent)}' +
    '#zprism-vial-pop .zp-vc-badge.mid{color:var(--color-warning,#f59e0b);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 13%,transparent)}' +
    '#zprism-vial-pop .zp-vc-badge.bad{color:var(--color-destructive,#ef4444);' +
    'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 13%,transparent)}' +
    '#zprism-vial-pop .zp-vc-tabs{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:999px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}' +
    '#zprism-vial-pop .zp-vc-tab{all:unset;cursor:pointer;padding:2px 11px;border-radius:999px;font-size:11px;font-weight:600;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 52%,transparent)}' +
    '#zprism-vial-pop .zp-vc-tab.on{color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 16%,transparent)}' +
    /* quota rows */
    '#zprism-vial-pop .zp-vc-quota{margin-top:11px;display:grid;gap:10px}' +
    '#zprism-vial-pop .zp-vc-qrow{display:grid;grid-template-columns:80px minmax(0,1fr) auto;align-items:center;gap:9px}' +
    '#zprism-vial-pop .zp-vc-qlab{font-size:11.5px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);' +
    'white-space:nowrap;display:inline-flex;align-items:center;gap:4px}' +
    '#zprism-vial-pop .zp-reset-pill{display:inline-flex;align-items:center;gap:2px;padding:0 5px;border-radius:999px;' +
    'font-size:9.5px;line-height:1.45;font-weight:700;color:var(--color-brand,#2dd4bf);cursor:default;' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 14%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 34%,transparent)}' +
    '#zprism-vial-pop .zp-reset-pill:hover{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 24%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 60%,transparent)}' +
    '#zprism-vial-pop .zp-vc-qbar{height:6px;border-radius:3px;overflow:hidden;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 11%,transparent)}' +
    '#zprism-vial-pop .zp-vc-qfill{height:100%;border-radius:3px;transition:width .4s ease;' +
    'background:linear-gradient(90deg,color-mix(in srgb,var(--color-brand,#2dd4bf) 74%,var(--color-background,#0a0a0a)) 0%,' +
    'var(--color-brand,#2dd4bf) 60%,color-mix(in srgb,var(--color-brand,#2dd4bf) 76%,var(--color-foreground,#e5e5e5)) 100%)}' +
    '#zprism-vial-pop .zp-vc-qval{font-size:11.5px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-qval .treset{font-weight:500;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
    '#zprism-vial-pop .zp-vc-nodata{font-size:11.5px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 48%,transparent);padding:4px 0}' +
    /* trend panel */
    '#zprism-vial-pop .zp-vc-trend{margin-top:10px;display:none;gap:6px}' +
    '#zprism-vial-pop .zp-vc-trow{display:flex;justify-content:space-between;align-items:baseline;font-size:11.5px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent)}' +
    '#zprism-vial-pop .zp-vc-trow .zp-val{color:var(--color-foreground,#e5e5e5);font-weight:600;font-variant-numeric:tabular-nums}' +
    '#zprism-vial-pop .zp-v-dot{display:inline-block;margin-right:4px;font-size:9px;color:var(--color-brand,#2dd4bf)}' +
    '#zprism-vial-pop .zp-v-chart{margin-top:4px;display:grid;gap:3px}' +
    '#zprism-vial-pop .zp-v-chart-head{display:flex;justify-content:space-between;font-size:10.5px;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 50%,transparent)}' +
    '#zprism-vial-pop .zp-v-spark{display:block;width:100%;height:' + VIAL_SPARK_H + 'px;cursor:crosshair;overflow:visible}' +
    '#zprism-vial-pop .zp-vc-link{all:unset;cursor:pointer;margin-top:4px;font-size:11px;font-weight:600;width:fit-content;' +
    'color:var(--color-brand,#2dd4bf)}' +
    '#zprism-vial-pop .zp-vc-link:hover{text-decoration:underline}' +
    /* ---- quota forecast line + trend subagent 2-line summary ---- */
    '#zprism-vial-pop .zp-vc-qfc{grid-column:2 / -1;margin-top:-3px;font-size:10.5px;line-height:1.35;' +
    'font-variant-numeric:tabular-nums;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent)}' +
    '#zprism-vial-pop .zp-vc-qfc.warn{color:var(--color-warning,#f59e0b)}' +
    '#zprism-vial-pop .zp-vc-qfc.bad{color:var(--color-destructive,#ef4444);font-weight:600}' +
    '#zprism-vial-pop .zp-qcred{flex:none;width:5px;height:5px;border-radius:50%;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
    '#zprism-vial-pop .zp-qcred[data-zp-qcred="stale"]{background:var(--color-warning,#f59e0b)}' +
    '#zprism-vial-pop .zp-qcred[data-zp-qcred="invalid"]{background:var(--color-destructive,#ef4444)}' +
    '#zprism-vial-pop .zp-vc-qcred{grid-column:2 / -1;margin-top:-3px;font-size:10.5px;line-height:1.35;' +
    'min-width:0;overflow-wrap:anywhere;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent)}' +
    '#zprism-vial-pop .zp-vc-qcred[data-zp-qcred="stale"]{color:var(--color-warning,#f59e0b)}' +
    '#zprism-vial-pop .zp-vc-qcred[data-zp-qcred="invalid"]{color:var(--color-destructive,#ef4444);font-weight:600}' +
    '#zprism-vial-pop .zp-vc-subsum{display:grid;gap:2px}' +
    '#zprism-vial-pop .zp-vc-subline1{cursor:pointer}' +
    '#zprism-vial-pop .zp-vc-subline1:hover .zp-val{color:var(--color-brand,#2dd4bf)}' +
    '#zprism-vial-pop .zp-vc-subsum2{font-size:10.5px;line-height:1.4;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent);' +
    'white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    /* ---- composer telemetry dock (in-toolbar left of native ring, fallback outside/above HUD) ---- */
    '#zprism-vial-dock{position:fixed;z-index:2147483646;display:none;align-items:center;gap:8px;height:26px;' +
    'font:12px/1.3 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);' +
    'user-select:none;-webkit-user-select:none;pointer-events:auto}' +
    '#zprism-vial-dock.zp-vd-inbar{z-index:30}' +
    '[data-zp-layer="normal"] #zprism-vial-dock:not(.zp-vd-inbar){z-index:' + (ZP_LAYER_NORMAL_Z + 1) + '}' +
    '#zprism-vial-dock .zp-vd-ring{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:5px;' +
    'height:24px;padding:0 8px 0 7px;border-radius:8px;cursor:pointer;flex:none;' +
    'color:var(--color-foreground,#e5e5e5);font-weight:700;font-size:12px;font-variant-numeric:tabular-nums;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 6%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent);' +
    'transition:border-color .15s ease,background .15s ease}' +
    '#zprism-vial-dock:not(.zp-vd-inbar) .zp-vd-ring{background:color-mix(in srgb,var(--color-popover,#161616) 86%,transparent);' +
    'backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}' +
    '#zprism-vial-dock .zp-vd-ring:hover{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 58%,transparent);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 10%,transparent)}' +
    '#zprism-vial-dock .zp-vd-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--color-brand,#2dd4bf);' +
    'box-shadow:0 0 calc(6px * var(--zp-ambient,1)) color-mix(in srgb,var(--color-brand,#2dd4bf) 70%,transparent)}' +
    '#zprism-vial-dock .zp-vd-dot.empty{opacity:.45;box-shadow:none}' +
    '#zprism-vial-dock .zp-vd-meta{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;cursor:pointer;' +
    'font-size:11.5px;font-variant-numeric:tabular-nums}' +
    '#zprism-vial-dock .zp-vd-meta:hover{color:var(--color-foreground,#e5e5e5)}' +
    '#zprism-vial-dock .zp-vd-meta b{font-weight:600;color:var(--color-foreground,#e5e5e5)}' +
    '#zprism-vial-dock .zp-vd-meta .dim{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 38%,transparent)}';

  /* ---- helpers --------------------------------------------------------- */

  function vialCardMode() {
    try { return localStorage.getItem(LS_VIAL_MODE_KEY) === 'bar' ? 'bar' : 'vial'; } catch (e) { return 'vial'; }
  }

  function vialSetCardMode(mode) {
    var next = (mode === 'bar' || mode === false) ? 'bar' : 'vial';
    try {
      if (next === 'bar') localStorage.setItem(LS_VIAL_MODE_KEY, 'bar');
      else localStorage.removeItem(LS_VIAL_MODE_KEY);
    } catch (e) {}
    var pop = document.getElementById('zprism-vial-pop');
    if (pop) {
      pop.setAttribute('data-zp-vial-mode', next);
      if (pop._zpvc) vialSyncModeToggle(pop._zpvc);
      var isOpen = pop.style.display === 'block';
      if (next === 'bar') {
        if (VBP) {
          VBP.visible = false;
          if (VBP.raf) { cancelAnimationFrame(VBP.raf); VBP.raf = 0; }
        }
      } else if (isOpen && pop._zpvc) {
        var p = vialBigPhys();
        vialBigEnsureGl(pop._zpvc.stage);
        p.visible = true;
        vialBigSyncTarget();
        if (ctxData && !ctxData.empty && !p.reduceMotion && zpFxScale().motion === 'full') vialBigPoke(0.16);
        else vialBigWake();
      }
      if (isOpen) placeVialPop();
    }
    return next;
  }

  function vialColCss(pct) {
    return pct > 80
      ? 'var(--color-destructive,#ef4444)'
      : pct > 50
        ? 'var(--color-warning,#f59e0b)'
        : 'var(--color-brand,#2dd4bf)';
  }

  function vialFmtK1(n) {
    if (n == null || !isFinite(n)) return '–';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'm';
    if (n >= 1e5) return Math.round(n / 1e3) + 'k';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
    return String(Math.round(n));
  }

  function vialFmtTick(n) {
    if (!n || !isFinite(n)) return '';
    if (n >= 1e6) return (Math.round(n / 1e5) / 10) + 'm';
    return Math.round(n / 1e3) + 'k';
  }

  function vialFmtTpsFull(n) {
    if (n == null || !isFinite(n) || n <= 0) return null;
    return Number(n).toFixed(1) + ' tok/s';
  }

  function vialFmtShortReset(ts) {
    if (!ts) return '';
    var s = Math.max(0, Math.round((ts - Date.now()) / 1000));
    if (s <= 0) return uiLang === 'zh' ? '<1m' : 'now';
    var d = Math.floor(s / 86400);
    var h = Math.floor((s % 86400) / 3600);
    var m = Math.floor((s % 3600) / 60);
    if (d > 0) return d + 'd' + h + 'h';
    if (h > 0) return h + 'h' + pad2(m) + 'm';
    if (m > 0) return m + 'm';
    return s + 's';
  }

  /* ---- big optical vial engine (46×176, lazy WebGL2) ------------------- */

  function vialBigPhys() {
    if (VBP) return VBP;
    VBP = {
      N: 16,
      h: new Float32Array(16),
      v: new Float32Array(16),
      fill: 0.08,
      target: 0.08,
      crit: 0,
      tint: [0.176, 0.831, 0.749],
      dark: hostIsDark(),
      bub: [],
      still: 0,
      settled: true,
      dirty: true,
      visible: false,
      clock: 0,
      raf: 0,
      last: 0,
      bubArr: new Float32Array(VIAL_BIG_BUB * 4),
      reduceMotion: false
    };
    try {
      var mm = window.matchMedia('(prefers-reduced-motion: reduce)');
      VBP.reduceMotion = mm.matches;
      zpAddListener(mm, 'change', function (ev) {
        if (VBP) {
          VBP.reduceMotion = Boolean(ev.matches);
          vialBigWake();
        }
      });
    } catch (e) { VBP.reduceMotion = false; }
    zpAddDisposer(function () {
      if (VBP && VBP.raf) { cancelAnimationFrame(VBP.raf); VBP.raf = 0; }
      if (vialBigGl) { vialDisposeGl(vialBigGl); vialBigGl = null; }
      VBP = null;
      vialPopAnchor = null;
      vialDockLastPos = null;
    });
    return VBP;
  }

  function vialBigSurfaceY(p, dxOff) {
    return VIAL_BIG_CH_BOT - p.fill * (VIAL_BIG_CH_BOT - VIAL_BIG_CH_TOP) + vialWaveAt(p, dxOff / VIAL_BIG_R_IN);
  }

  function vialBigSpawnBub(p, xOff) {
    if (p.bub.length >= VIAL_BIG_BUB) return;
    var r = 0.9 + Math.random() * 1.5;
    var bore = Math.max(1.0, VIAL_BIG_R_IN - r - 2.0);
    p.bub.push({
      x: xOff == null ? (Math.random() * 2 - 1) * bore : Math.max(-bore, Math.min(bore, xOff)),
      y: VIAL_BIG_CH_BOT - 3.0,
      r: r,
      a: 0.9,
      vy: 13 + Math.random() * 13,
      ph: Math.random() * 6.283
    });
  }

  function vialBigStep(p, dt) {
    p.clock += dt;
    var i, h = p.h, v = p.v, N = p.N;
    for (var pass = 0; pass < 2; pass++) {
      for (i = 0; i < N; i++) {
        v[i] += ((h[(i + N - 1) % N] + h[(i + 1) % N]) * 0.5 - h[i]) * 42.0 * dt;
      }
    }
    var energy = 0;
    for (i = 0; i < N; i++) {
      v[i] -= h[i] * 3.0 * dt;
      v[i] *= Math.max(0, 1 - 3.4 * dt);
      h[i] += v[i] * dt;
      if (h[i] > 3.4) h[i] = 3.4; else if (h[i] < -3.4) h[i] = -3.4;
      energy += Math.abs(h[i]) + Math.abs(v[i]) * 0.35;
    }
    var df = p.target - p.fill;
    p.fill += df * Math.min(1, 5.5 * dt);
    if (df > 0.0004 && Math.random() < dt * 16) vialBigSpawnBub(p);
    for (i = p.bub.length - 1; i >= 0; i--) {
      var b = p.bub[i];
      b.ph += dt * 4.5;
      b.y -= b.vy * dt;
      b.x += Math.sin(b.ph) * 2.2 * dt;
      if (b.y < vialBigSurfaceY(p, b.x) + 2.0) p.bub.splice(i, 1);
    }
    if (Math.abs(p.target - p.fill) < 0.0015 && energy < 0.18 && p.bub.length === 0) {
      p.still += dt;
      if (p.still > 0.45) { p.fill = p.target; p.settled = true; }
    } else {
      p.still = 0;
    }
  }

  function vialBigPoke(u) {
    var p = vialBigPhys();
    if (!p || p.reduceMotion || zpFxScale().motion !== 'full') return false;
    u = Math.max(-0.9, Math.min(0.9, Number(u) || 0));
    for (var i = 0; i < p.N; i++) {
      var un = -1 + (2 * i) / (p.N - 1);
      var g = Math.exp(-((un - u) * (un - u)) / 0.12);
      p.v[i] += 15.0 * g * (0.75 + Math.random() * 0.5);
    }
    vialBigSpawnBub(p, u * 10);
    vialBigSpawnBub(p, u * 10 + (Math.random() - 0.5) * 9);
    if (Math.random() < 0.6) vialBigSpawnBub(p, (Math.random() - 0.5) * 16);
    p.settled = false;
    p.still = 0;
    vialBigWake();
    return true;
  }

  function vialBigEnsureGl(stageEl) {
    if (!stageEl) return null;
    if (vialBigGl && !vialBigGl.disposed) return vialBigGl;
    var cv = document.createElement('canvas');
    var gl = null;
    try { gl = cv.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false }); } catch (e) { gl = null; }
    if (!gl) return null;
    var frag = vialFragSrc(VIAL_GEO_BIG);
    var st;
    try {
      st = vialGlSetup(gl, frag);
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('[zprism] big vial optical init failed:', e && e.message);
      return null;
    }
    var state = { gl: gl, prog: st.prog, buf: st.buf, u: st.u, canvas: cv, frag: frag, lost: false, disposed: false };
    zpAddListener(cv, 'webglcontextlost', function (e) {
      e.preventDefault();
      state.lost = true;
      if (state.disposed || zpStale()) return;
      stageEl.classList.remove('zp-vial-gl');
      vialBigWake();
    }, false);
    zpAddListener(cv, 'webglcontextrestored', function () {
      if (state.disposed || zpStale()) return;
      try {
        var gl2 = cv.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false });
        var s2 = vialGlSetup(gl2, state.frag);
        state.gl = gl2;
        state.prog = s2.prog;
        state.buf = s2.buf;
        state.u = s2.u;
        state.lost = false;
        stageEl.classList.add('zp-vial-gl');
      } catch (e) {
        state.lost = true;
      }
      vialBigWake();
    }, false);
    stageEl.appendChild(cv);
    stageEl.classList.add('zp-vial-gl');
    vialBigGl = state;
    return state;
  }

  function vialBigRenderGl(p) {
    if (!vialBigGl || vialBigGl.lost) { p.dirty = false; return; }
    var gl = vialBigGl.gl, u = vialBigGl.u, cv = vialBigGl.canvas;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.round(VIAL_BIG_W * dpr), hh = Math.round(VIAL_BIG_H * dpr);
    if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; }
    gl.viewport(0, 0, w, hh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(vialBigGl.prog);
    var bub = p.bubArr;
    for (var i = 0; i < VIAL_BIG_BUB; i++) {
      var b = p.bub[i];
      bub[i * 4] = b ? b.x : 0;
      bub[i * 4 + 1] = b ? b.y : 0;
      bub[i * 4 + 2] = b ? b.r : 0;
      bub[i * 4 + 3] = b ? b.a : 0;
    }
    gl.uniform2f(u.res, w, hh);
    gl.uniform1f(u.time, p.clock);
    gl.uniform1f(u.dark, p.dark ? 1 : 0);
    gl.uniform1f(u.fill, p.fill);
    gl.uniform1f(u.crit, p.crit);
    gl.uniform3fv(u.tint, p.tint);
    gl.uniform1fv(u.wave, p.h);
    gl.uniform4fv(u.bub, bub);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    p.dirty = false;
  }

  function vialBigLoop(ts) {
    var p = VBP;
    if (!p || zpStale() || !p.visible || document.hidden) { if (p) p.raf = 0; return; }
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop || !pop.isConnected || pop.style.display !== 'block') { p.raf = 0; p.visible = false; return; }
    var fx = zpFxScale();
    if (!fx.enabled) {
      p.fill = p.target;
      p.settled = true;
      p.dirty = true;
      vialBigRenderGl(p);
      p.raf = 0;
      return;
    }
    if (!p.last) p.last = ts;
    var dt = Math.max(0.001, Math.min(0.05, (ts - p.last) / 1000));
    p.last = ts;
    if (p.reduceMotion || fx.motion !== 'full') {
      p.clock += dt * fx.speed;
      p.fill += (p.target - p.fill) * Math.min(1, dt * 30);
      p.settled = Math.abs(p.target - p.fill) < 0.002;
      if (p.settled) p.fill = p.target;
    } else {
      vialBigStep(p, dt);
    }
    vialBigRenderGl(p);
    if (p.settled && !p.dirty) { p.raf = 0; return; }
    p.raf = requestAnimationFrame(vialBigLoop);
  }

  function vialBigWake() {
    var p = VBP;
    if (!p || zpStale()) return;
    p.dark = hostIsDark();
    if (ctxData) {
      var pct = ctxPct(ctxData);
      p.tint = vialTintNow(pct);
      p.crit = pct > 80 ? 1 : 0;
    }
    p.dirty = true; if (zpFxScale().motion !== 'full') p.bub.length = 0;
    if (!zpFxScale().enabled) {
      p.fill = p.target;
      p.settled = true;
      if (p.raf) { cancelAnimationFrame(p.raf); p.raf = 0; }
      if (!p.visible || document.hidden) return;
      var popS = document.getElementById('zprism-vial-pop');
      if (!popS || popS.style.display !== 'block') return;
      vialBigRenderGl(p);
      return;
    }
    if (p.raf || !p.visible || document.hidden) return;
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop || pop.style.display !== 'block') return;
    p.last = 0;
    p.raf = requestAnimationFrame(vialBigLoop);
  }

  function vialBigSyncTarget() {
    var isNew = !VBP;
    var p = vialBigPhys();
    if (!p || !ctxData) return;
    var pct = ctxPct(ctxData);
    p.dark = hostIsDark();
    p.tint = vialTintNow(pct);
    p.crit = pct > 80 ? 1 : 0;
    var target = ctxData.empty ? 0 : Math.max(0.001, Math.min(1, pct / 100));
    if (isNew && ctxData.empty) p.fill = 0;
    if (target !== p.target) {
      p.target = target;
      p.settled = false;
      p.still = 0;
      if (p.reduceMotion) p.fill = target;
    }
    vialBigWake();
  }

  /* ---- popover skeleton & open/close/place ----------------------------- */

  function vialSyncModeToggle(refs) {
    if (!refs || !refs.vialToggle) return;
    var mode = vialCardMode();
    var isBar = mode === 'bar';
    refs.vialToggle.classList.toggle('bar', isBar);
    refs.vialToggle.setAttribute('data-mode', mode);
    refs.vialToggle.setAttribute('aria-pressed', isBar ? 'false' : 'true');
    refs.vialToggle.title = uiT('vialModeTip');
    var sp = refs.vialToggle.querySelector('span');
    if (sp) sp.textContent = isBar ? uiT('vialModeBar') : uiT('vialModeVial');
  }

  function vialSetTab(refs, tab) {
    vialPopTab = tab === 'trend' ? 'trend' : (tab === 'cache' ? 'cache' : 'quota');
    if (!refs) return;
    refs.tabQuota.classList.toggle('on', vialPopTab === 'quota');
    refs.tabTrend.classList.toggle('on', vialPopTab === 'trend');
    refs.tabCache.classList.toggle('on', vialPopTab === 'cache');
    refs.quotaBox.style.display = vialPopTab === 'quota' ? 'grid' : 'none';
    refs.trendBox.style.display = vialPopTab === 'trend' ? 'grid' : 'none';
    refs.cacheBox.style.display = vialPopTab === 'cache' ? 'block' : 'none';
    if (vialPopTab !== 'quota') hideResetTip();
    if (vialPopTab !== 'trend' && typeof subCardClose === 'function') subCardClose();
    if (vialPopTab === 'cache') renderVialCacheTab(refs);
  }

  /* Session cumulative row (Option A of poc/session-spend-preview):
   * left label 本次会话, right total tok, sub-line with in/out/cache/turns.
   * Data = ctxData.sessionUsage (querySessionTotals, db completed main_turn
   * rows; input_tokens already includes cache_read — HOST_FACTS #25).
   * Boundary states per poc: no data → row hidden; compacted → 累计跨压缩保留;
   * subagent → +Nk suffix on the sub line. Cost intentionally not rendered —
   * no price table exists yet (poc landing-cost table, phase 2). */
  function vialRenderSessRow(r, c) {
    var su = (c && c.sessionUsage && c.sessionUsage.turns > 0) ? c.sessionUsage : null;
    r.sessRow.style.display = '';
    r.sessSub.style.display = '';
    r.sessLab.textContent = uiT('vialSessLab');
    if (!su) {
      /* draft / blank session (poc boundary table): muted dash + hint line —
       * never hide the row, the flanking dividers would leave a dead gap */
      r.sessVal.textContent = '–';
      r.sessVal.classList.add('mute');
      r.sessSub.textContent = uiT('vialSessEmpty');
      r.sessOpen.classList.remove('on');
      r.sessOpen.innerHTML = '';
      return;
    }
    r.sessVal.classList.remove('mute');
    var tot = Math.max(0, (su.tokensIn || 0)) + Math.max(0, (su.tokensOut || 0));
    r.sessVal.textContent = vialFmtK1(tot) + ' tok';

    /* sub line: 入 x（缓存 y）· 出 z · N 轮 [+ subagent] [· compacted] */
    var subBits = [su.cacheRead > 0
      ? uiTF('vialSessIn', { n: vialFmtK1(su.tokensIn), c: vialFmtK1(su.cacheRead) })
      : uiT('vialSessIn') + ' ' + vialFmtK1(su.tokensIn),
      uiT('vialSessOut') + ' ' + vialFmtK1(su.tokensOut),
      su.turns + ' ' + uiT('vialSessTurns')];
    if (typeof speedData !== 'undefined' && speedData && speedData.subagentTokens > 0) {
      subBits.push('+' + vialFmtK1(speedData.subagentTokens) + uiT('vialSessSubag'));
    }
    if (c && c.compacted) subBits.push(uiT('vialSessCompacted'));
    r.sessSub.textContent = subBits.join(' · ');

    /* expanded 4-cell grid (展开态 A2) — rebuilt each render, open class persists */
    r.sessOpen.innerHTML =
      '<div class="zp-vc-scell"><span class="zp-vc-scellk">' + uiT('vialSessKIn') + '</span>' +
      '<span class="zp-vc-scellv">' + vialFmtK1(su.tokensIn) + '</span></div>' +
      '<div class="zp-vc-scell"><span class="zp-vc-scellk">' + uiT('vialSessKCache') + '</span>' +
      '<span class="zp-vc-scellv dim">' + vialFmtK1(su.cacheRead) + '</span></div>' +
      '<div class="zp-vc-scell"><span class="zp-vc-scellk">' + uiT('vialSessKOut') + '</span>' +
      '<span class="zp-vc-scellv">' + vialFmtK1(su.tokensOut) + '</span></div>' +
      '<div class="zp-vc-scell"><span class="zp-vc-scellk">' + uiT('vialSessKTurns') + '</span>' +
      '<span class="zp-vc-scellv">' + su.turns + '</span></div>';
  }

  function buildVialPopSkeleton(pop) {
    if (!pop || pop._zpvc) return;
    var ticksHtml = '';
    for (var i = 0; i < VIAL_TICK_LEVELS.length; i++) {
      var lv = VIAL_TICK_LEVELS[i];
      var isMajor = (i % 2 === 1); // 0.25, 0.5, 0.75
      var y = VIAL_BIG_CH_BOT - lv * (VIAL_BIG_CH_BOT - VIAL_BIG_CH_TOP);
      ticksHtml += '<div class="zp-vc-tick' + (isMajor ? '' : ' minor') +
        '" data-lv="' + lv + '" style="top:' + y.toFixed(1) + 'px"><i></i><span></span></div>';
    }
    pop.setAttribute('data-zp-vial-mode', vialCardMode());
    pop.innerHTML =
      '<div class="zp-vc-grid">' +
        '<div class="zp-vc-l">' +
          '<div class="zp-vc-ctxrow"><span class="zp-vc-ctxlab">CTX</span><span class="zp-vc-ctxpct">–</span></div>' +
          '<div class="zp-vc-stagewrap">' +
            '<div class="zp-vc-stage" id="zp-vc-stage"><div class="zp-vc-fb"><div class="zp-vc-fbfill"></div></div></div>' +
            '<div class="zp-vc-ticks">' + ticksHtml + '</div>' +
          '</div>' +
          '<div class="zp-vc-tps">–</div>' +
        '</div>' +
        '<div class="zp-vc-r">' +
          '<div class="zp-vc-hrow">' +
            '<span class="zp-vc-title"></span>' +
            '<span class="zp-vc-tools">' +
              '<button type="button" class="zp-vc-pillbtn" id="zp-vc-vialtoggle"><i></i><span></span></button>' +
              '<button type="button" class="zp-vc-gearbtn zp-vc-rebtn" id="zp-vc-refresh">↻</button>' +
              '<button type="button" class="zp-vc-gearbtn" id="zp-vc-gear">⚙</button>' +
            '</span>' +
          '</div>' +
          '<div class="zp-vc-big"></div>' +
          '<div class="zp-vc-sub"></div>' +
          '<div class="zp-vc-cbar">' +
            '<div class="zp-vc-seg cache"></div>' +
            '<div class="zp-vc-seg fresh"></div>' +
            '<div class="zp-vc-seg out"></div>' +
            '<div class="zp-vc-mark80"></div>' +
          '</div>' +
          '<div class="zp-vc-brk" id="zp-vc-brk"></div>' +
          '<div class="zp-vc-tel"><span class="zp-vc-tel-l"></span><span class="zp-vc-tel-r"></span></div>' +
          '<div class="zp-vc-div"></div>' +
          '<div class="zp-vc-mrow"><span class="zp-vc-mlab"></span><span class="zp-vc-mval"></span></div>' +
          '<div class="zp-vc-div"></div>' +
          /* session cumulative row (Option A, poc/session-spend-preview) */
          '<div class="zp-vc-srow" id="zp-v-sessrow" role="button" tabindex="0"><span class="zp-vc-slab"></span><span class="zp-vc-sval"></span></div>' +
          '<div class="zp-vc-ssub" id="zp-v-sesssub"></div>' +
          '<div class="zp-vc-sopen" id="zp-v-sessopen"></div>' +
          '<div class="zp-vc-div"></div>' +
          '<div class="zp-vc-qhead">' +
            '<span class="zp-vc-plan"><span class="zp-vc-planname">Coding Plan</span><span class="zp-vc-badge"></span></span>' +
            '<span class="zp-vc-tabs">' +
              '<button type="button" class="zp-vc-tab on" data-vtab="quota"></button>' +
              '<button type="button" class="zp-vc-tab" data-vtab="trend"></button>' +
              '<button type="button" class="zp-vc-tab" data-vtab="cache"><span></span><i id="zp-v-tab-dot" style="display:none"></i></button>' +
            '</span>' +
          '</div>' +
          '<div class="zp-vc-quota"></div>' +
          '<div class="zp-vc-trend"></div>' +
          '<div class="zp-vc-cachetab" id="zp-v-cache" style="display:none"></div>' +
          '<div class="zp-vc-bgslot"></div>' +
        '</div>' +
      '</div>';

    var refs = {
      ctxPct: pop.querySelector('.zp-vc-ctxpct'),
      stage: pop.querySelector('#zp-vc-stage'),
      fbFill: pop.querySelector('.zp-vc-fbfill'),
      ticks: pop.querySelectorAll('.zp-vc-tick'),
      tps: pop.querySelector('.zp-vc-tps'),
      title: pop.querySelector('.zp-vc-title'),
      vialToggle: pop.querySelector('#zp-vc-vialtoggle'),
      rebtn: pop.querySelector('#zp-vc-refresh'),
      gear: pop.querySelector('#zp-vc-gear'),
      big: pop.querySelector('.zp-vc-big'),
      sub: pop.querySelector('.zp-vc-sub'),
      cbar: pop.querySelector('.zp-vc-cbar'),
      brk: pop.querySelector('.zp-vc-brk'),
      segCache: pop.querySelector('.zp-vc-seg.cache'),
      segFresh: pop.querySelector('.zp-vc-seg.fresh'),
      segOut: pop.querySelector('.zp-vc-seg.out'),
      mark80: pop.querySelector('.zp-vc-mark80'),
      telL: pop.querySelector('.zp-vc-tel-l'),
      telR: pop.querySelector('.zp-vc-tel-r'),
      mlab: pop.querySelector('.zp-vc-mlab'),
      mval: pop.querySelector('.zp-vc-mval'),
      sessRow: pop.querySelector('#zp-v-sessrow'),
      sessLab: pop.querySelector('.zp-vc-slab'),
      sessVal: pop.querySelector('.zp-vc-sval'),
      sessSub: pop.querySelector('#zp-v-sesssub'),
      sessOpen: pop.querySelector('#zp-v-sessopen'),
      planName: pop.querySelector('.zp-vc-planname'),
      badge: pop.querySelector('.zp-vc-badge'),
      tabQuota: pop.querySelector('.zp-vc-tab[data-vtab="quota"]'),
      tabTrend: pop.querySelector('.zp-vc-tab[data-vtab="trend"]'),
      tabCache: pop.querySelector('.zp-vc-tab[data-vtab="cache"]'),
      tabCacheDot: pop.querySelector('#zp-v-tab-dot'),
      quotaBox: pop.querySelector('.zp-vc-quota'),
      trendBox: pop.querySelector('.zp-vc-trend'),
      cacheBox: pop.querySelector('.zp-vc-cachetab'),
      bgSlot: pop.querySelector('.zp-vc-bgslot')
    };
    pop._zpvc = refs;

    refs.stage.addEventListener('click', function (e) {
      e.stopPropagation();
      var r = refs.stage.getBoundingClientRect();
      vialBigPoke(((e.clientX - r.left) / Math.max(1, r.width) * 2 - 1) * 0.9);
    });
    /* cbar segment hover → left telemetry line shows the segment's label +
     * approx tokens (pct of capacity), water surface wakes like upstream
     * (hover line + composition card live in 08e-ctx-break.js) */
    refs.cbarSegs = [refs.segCache, refs.segFresh, refs.segOut];
    var segHoverIdx = -1;
    refs.cbar.addEventListener('pointerover', function (e) {
      if (zpStale()) return;
      var t = e.target && e.target.closest ? e.target.closest('.zp-vc-seg') : null;
      var i = t ? refs.cbarSegs.indexOf(t) : -1;
      if (i !== segHoverIdx) { segHoverIdx = i; vialSegHoverLine(); }
    });
    refs.cbar.addEventListener('pointerleave', function () {
      if (zpStale()) return;
      segHoverIdx = -1;
      vialSegHoverLine();
    });
    refs._segHoverIdx = function () { return segHoverIdx; };
    refs._segKinds = ['brkMessages', 'brkSystemTools', 'brkMcpTools'];
    refs.vialToggle.addEventListener('click', function (e) {
      e.stopPropagation();
      vialSetCardMode(vialCardMode() === 'bar' ? 'vial' : 'bar');
    });
    refs.gear.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof spOpenNative === 'function') spOpenNative(); // native settings → PRISM card
    });
    refs.rebtn.addEventListener('click', function (e) {
      e.stopPropagation();
      vialQuotaRefresh('force', true); // manual force refresh (08f)
    });
    /* session row click → expand 4-cell breakdown (stays open until re-click) */
    refs.sessRow.addEventListener('click', function (e) {
      e.stopPropagation();
      if (!refs.sessOpen.children.length) return; // draft state: nothing to expand
      refs.sessOpen.classList.toggle('on');
    });
    refs.sessRow.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (!refs.sessOpen.children.length) return;
      e.preventDefault();
      e.stopPropagation();
      refs.sessOpen.classList.toggle('on');
    });
    refs.tabQuota.addEventListener('click', function (e) {
      e.stopPropagation();
      vialSetTab(refs, 'quota');
      placeVialPop();
    });
    refs.tabTrend.addEventListener('click', function (e) {
      e.stopPropagation();
      vialSetTab(refs, 'trend');
      placeVialPop();
    });
    refs.tabCache.addEventListener('click', function (e) {
      e.stopPropagation();
      vialSetTab(refs, 'cache');
      placeVialPop();
    });

    /* delegate reset-pill hover inside the popover's quota panel */
    refs.quotaBox.addEventListener('mouseover', function (e) {
      if (zpStale()) return;
      var pill = e.target && e.target.closest ? e.target.closest('.zp-reset-pill') : null;
      if (pill) {
        if (pill !== resetTipPill) showResetTip(pill);
      } else if (resetTipPill && refs.quotaBox.contains(resetTipPill)) {
        hideResetTip();
      }
    });
    refs.quotaBox.addEventListener('mouseout', function (e) {
      if (zpStale() || !resetTipPill) return;
      var fromPill = e.target && e.target.closest ? e.target.closest('.zp-reset-pill') : null;
      if (!fromPill) return;
      var toPill = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.zp-reset-pill') : null;
      if (toPill !== fromPill) {
        if (toPill) showResetTip(toPill);
        else hideResetTip();
      }
    });
    refs.quotaBox.addEventListener('mouseleave', function () {
      if (!zpStale() && resetTipPill && refs.quotaBox.contains(resetTipPill)) hideResetTip();
    });
  }

  function vialPopOpen(anchorEl) {
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop) return;
    if (!pop._zpvc) buildVialPopSkeleton(pop);
    var mode = vialCardMode();
    pop.setAttribute('data-zp-vial-mode', mode);
    vialPopAnchor = anchorEl || document.getElementById('zp-vd-ring') || document.getElementById('zprism-vial-dock');
    pop.style.display = 'block';
    renderVialPop();
    placeVialPop();
    if (!(typeof vialIsNonPlan === 'function' && vialIsNonPlan(ctxData))) {
      vialQuotaRefresh('access', false); // daemon pulls when its snapshot is >60s old (08f)
    }
    if (mode === 'vial') {
      var p = vialBigPhys();
      vialBigEnsureGl(pop._zpvc.stage);
      p.visible = true;
      vialBigSyncTarget();
      if (ctxData && !ctxData.empty && !p.reduceMotion && zpFxScale().motion === 'full') vialBigPoke(0.16);
      else vialBigWake();
    } else if (VBP) {
      VBP.visible = false;
      if (VBP.raf) { cancelAnimationFrame(VBP.raf); VBP.raf = 0; }
    }
  }

  function vialPopClose() {
    var pop = document.getElementById('zprism-vial-pop');
    if (pop) pop.style.display = 'none';
    if (VBP) {
      VBP.visible = false;
      if (VBP.raf) { cancelAnimationFrame(VBP.raf); VBP.raf = 0; }
    }
    if (resetTipPill && pop && pop.contains(resetTipPill)) hideResetTip();
    if (typeof subCardClose === 'function') subCardClose();
    if (typeof bgqCardClose === 'function') bgqCardClose(); if (typeof ctxAuditCardClose === 'function') ctxAuditCardClose();
  }

  function vialHostCapFallback() {
    var trig = document.querySelector('[data-testid="chat-context-usage-trigger"]');
    if (!trig) return 0;
    var m = (trig.getAttribute('aria-label') || '').match(/\/\s*(?:总量\s*|total\s*)?([\d,]+)/i);
    if (!m) return 0;
    var n = parseInt(m[1].replace(/,/g, ''), 10);
    return (isFinite(n) && n > 0) ? n : 0;
  }

  function placeVialPop() {
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop || pop.style.display !== 'block') return;
    var anchor = vialPopAnchor;
    if (!anchor || !anchor.isConnected || anchor.offsetWidth === 0) {
      var ring = document.getElementById('zp-vd-ring');
      var dock = document.getElementById('zprism-vial-dock');
      var comp = document.querySelector('[data-testid="v4-composer"]');
      anchor = (ring && ring.offsetWidth > 0) ? ring
        : (dock && dock.offsetWidth > 0) ? dock
          : comp;
    }
    vialLayoutPop(pop, anchor);
  }

  /* ---- popover data renderer ------------------------------------------- */

  function renderVialPop() {
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop) return;
    if (!pop._zpvc) buildVialPopSkeleton(pop);
    var r = pop._zpvc;
    var c = ctxData;
    var sp = speedData;
    var pct = c ? ctxPct(c) : 0;
    var isEmpty = !c || !!c.empty;
    var colCss = vialColCss(pct);

    var nonPlan = (typeof vialIsNonPlan === 'function') && vialIsNonPlan(c);
    if (nonPlan !== vialLastNonPlan) {
      vialLastNonPlan = nonPlan;
      vialPopTab = nonPlan ? (isEmpty ? 'quota' : 'trend') : 'quota'; // draft: provider tab
    }

    /* chrome labels */
    r.title.textContent = uiT('vialCtxTitle');
    r.gear.title = uiT('vialGearTip');
    /* compaction badge (08i): title-row pill + warn-line mark + panel sync
     * (also owns the mark80 title now that the warn line is configurable) */
    if (typeof cmpSyncChrome === 'function') cmpSyncChrome(r); else r.mark80.title = uiT('vialMark80');
    r.mlab.textContent = uiT('vialModelLab');
    r.tabQuota.textContent = nonPlan ? uiT('vialTabProvider') : uiT('vialTabQuota');
    r.tabTrend.textContent = uiT('vialTabTrend');
    r.tabTrend.style.order = nonPlan ? '-1' : '';
    r.tabQuota.style.order = nonPlan ? '1' : '';
    /* cache tab chrome (label + unread dot) lives in 08h */
    if (typeof vialSyncCacheTabChrome === 'function') vialSyncCacheTabChrome(r, sp);
    pop.setAttribute('data-zp-vial-mode', vialCardMode());
    vialSyncModeToggle(r);
    vialSetTab(r, vialPopTab);
    vialRefreshSyncBtn(); // ↻ visibility/labels follow config + provider + flash state (08f)

    /* left column: pct, fallback fill, capacity ticks, live tok/s */
    r.ctxPct.textContent = isEmpty ? '–' : (Math.round(pct) + '%');
    r.ctxPct.style.color = (!isEmpty && pct > 50) ? colCss : '';
    r.stage.classList.toggle('zp-vial-empty', isEmpty);
    r.fbFill.style.height = isEmpty ? '0%' : (Math.max(2, pct) + '%');
    r.fbFill.style.background = colCss;

    var cap = (c && c.capacity > 0) ? c.capacity : vialHostCapFallback();
    var bestIdx = -1, bestDist = 1;
    if (!isEmpty && cap > 0) {
      var frac = pct / 100;
      for (var ti = 0; ti < VIAL_TICK_LEVELS.length; ti++) {
        var dist = Math.abs(VIAL_TICK_LEVELS[ti] - frac);
        if (dist < bestDist) { bestDist = dist; bestIdx = ti; }
      }
      if (bestDist > 0.14) bestIdx = -1;
    }
    for (var tk = 0; tk < r.ticks.length; tk++) {
      var elT = r.ticks[tk];
      var lv = VIAL_TICK_LEVELS[tk];
      var spn = elT.querySelector('span');
      if (spn && tk % 2 === 1) spn.textContent = cap > 0 ? vialFmtTick(cap * lv) : (Math.round(lv * 100) + '%');
      elT.classList.toggle('hot', tk === bestIdx);
    }

    var liveTps = (sp && sp.sampleCount > 0) ? (sp.lastTps != null ? sp.lastTps : sp.sessionAvgTps) : null;
    r.tps.textContent = vialFmtTpsFull(liveTps) || '— tok/s';
    /* right column: summary + segmented bar */
    if (!c) {
      r.big.textContent = uiT('noData');
      r.sub.textContent = uiT('vialFollowSub');
    } else if (c.empty) {
      var sessTag = c.sessionId === 'draft' ? (uiT('vialSession') + ' ' + uiT('vialDraft') + ' · ') : '';
      r.big.textContent = c.compacted ? uiT('vialCompacted') : uiT('vialEmpty');
      r.sub.textContent = sessTag + (c.compacted ? uiT('vialCompactedSub') : uiT('vialFollowSub'));
    } else {
      var remPct = Math.max(0, 100 - pct);
      var remTok = Math.max(0, (c.capacity || 0) - (c.tokens || 0));
      r.big.textContent = uiT('vialUsedWord') + ' ' + pct.toFixed(1) + '% · ' + uiT('vialLeftWord') + ' ' + remPct.toFixed(1) + '%';
      r.sub.textContent = vialFmtK1(c.tokens) + ' / ' + vialFmtK1(c.capacity) + ' tokens · ' + uiT('vialLeftWord') + ' ' + vialFmtK1(remTok);
    }

    var cacheRead = (!isEmpty && c.cacheRead > 0) ? c.cacheRead : 0;
    var inputTot = (!isEmpty && c.input > 0) ? c.input : 0;
    var fresh = Math.max(0, inputTot - cacheRead); // input_tokens already includes cache_read (HOST_FACTS #25)
    var outputTot = (!isEmpty && c.output > 0) ? c.output : 0;
    /* cbar segments: transcript composition (upstream semantics — the bar
     * mirrors what the water level is made of). Widths = chars-ratio from
     * the data plane × the fill pct, so the three segments always sum to
     * the water level and the 80% mark stays coordinate-true. Cache/fresh/
     * output token truths stay on the resting telemetry line below. */
    var cbSegs = vialSegWidths(pct, isEmpty, cap);
    vialSegLast = cbSegs; // { widths:[m,s,mcp] pct-of-cap, toks:[...] approx, ok }
    var segEls = [r.segCache, r.segFresh, r.segOut];
    for (var si = 0; si < 3; si++) segEls[si].style.width = cbSegs.widths[si].toFixed(2) + '%';
    vialSyncSegTint(r, pct, isEmpty);
    r.cbar.title = cbSegs.ok
      ? uiT('brkMessages') + ' ' + fmt(cbSegs.chars[0]) + ' · ' +
        uiT('brkSystemTools') + ' ' + fmt(cbSegs.chars[1]) + ' · ' +
        uiT('brkMcpTools') + ' ' + fmt(cbSegs.chars[2])
      : '';

    /* transcript composition card (see 08e-ctx-break.js) */
    vialRenderBreak(r);

    /* telemetry line: cache hit + anomaly badge + TTFT */
    var telLeft = '';
    if (!isEmpty && inputTot > 0) {
      var hitPct = Math.max(0, Math.min(100, (cacheRead / inputTot) * 100));
      telLeft = uiT('vialCacheHit') + ' ' + hitPct.toFixed(1) + '%';
    }
    var anomHtml = '';
    if (sp && sp.cacheAnomaly) {
      var ca = sp.cacheAnomaly;
      var aTip = (ca.kind === 'cleared' ? uiT('vialCacheClearedTip') : uiT('vialCacheDroppedTip')) +
        Number(ca.prevHit || 0) + '% → ' + Number(ca.curHit || 0) + '%' +
        uiT('vialCacheGapTip') + Number(ca.gapSec || 0) + 's' +
        uiT('vialEvtOpenTip');
      var aLabel = (ca.kind === 'cleared' ? uiT('vialCacheClearedBadge') : uiT('vialCacheDroppedBadge')) +
        ' ' + Number(ca.prevHit || 0) + '→' + Number(ca.curHit || 0) + '%' +
        (ca.gapSec != null ? ' ' + uiT('vialCacheGapTip') + Number(ca.gapSec || 0) + 's' : '');
      anomHtml = '<span class="zp-vc-warn" id="zp-v-cache-warn" data-zp-anomaly="' + wbEsc(ca.kind || 'dropped') +
        '" data-zp-role="cache-evt-open" title="' + wbEsc(aTip) + '" role="button" tabindex="0">' + wbEsc(aLabel) + '</span>';
    }
    r._telRest = (telLeft ? '<span>' + wbEsc(telLeft) + '</span>' : (isEmpty ? '<span>TTFT — · TPS —</span>' : '')) + anomHtml;
    r.telL.innerHTML = r._telRest;
    var warnEl = r.telL.querySelector('#zp-v-cache-warn');
    if (warnEl && !warnEl._zpCacheWired) {
      warnEl._zpCacheWired = true;
      warnEl.addEventListener('click', function (e) {
        e.stopPropagation();
        vialOpenCacheTab();
      });
    }
    var ttftStr = (sp && sp.lastTtftMs != null) ? fmtMs(sp.lastTtftMs) : null;
    r.telR.textContent = ttftStr
      ? (uiT('ttft') + ttftStr)
      : (isEmpty && cap > 0 ? ('0 / ' + vialFmtK1(cap) + ' tok') : '');

    /* model + effort row */
    var eff = typeof effortRead === 'function' ? effortRead() : null;
    if (typeof vialModelRowHtml === 'function') {
      r.mval.innerHTML = vialModelRowHtml(c, eff);
    } else {
      var modelName = (c && c.model) ? String(c.model).replace(/^.*\//, '') : (eff && eff.model ? eff.model : '–');
      var effSuffix = (eff && eff.label) ? (' <small>· ' + wbEsc(eff.label) + '</small>') : '';
      r.mval.innerHTML = wbEsc(modelName) + effSuffix;
    }

    /* session cumulative row (Option A): token truth from querySessionTotals
     * (rides ctx payload as ctxData.sessionUsage). */
    vialRenderSessRow(r, c);

    /* bottom panel: Coding Plan quota (plan) OR provider header + details (non-plan) */
    var d = (__zpApi && __zpApi.data) ? __zpApi.data : null;
    var q = (d && d.quota) ? d.quota : null;
    var rst = (d && 'reset' in d) ? d.reset : resetData;
    r.badge.classList.remove('mid', 'bad', 'muted');
    if (nonPlan) {
      if (r.planName) r.planName.textContent = vialProviderLabel(c);
      r.badge.style.display = '';
      r.badge.classList.add('muted');
      r.badge.textContent = c.providerKind === 'apikey' ? uiT('provBadgeApiKey') : uiT('provBadgeThird');
      r.quotaBox.innerHTML = vialProviderTabHtml(c);
    } else {
      if (r.planName) r.planName.textContent = vialPlanLabel(c);
      /* start plan (08n): per-bucket groups lead; monitor rows follow only if
       * that tier unexpectedly answers with 5h/weekly pools */
      var splan = splanVialRender(c);
      var built = vialBuildQuotaRows(q, rst, 'zp-vc-reset', true);
      r.quotaBox.innerHTML = (splan ? splan.html : '') + (built.count
        ? built.html
        : (!splan ? '<div class="zp-vc-nodata">' + uiT('noData') + '</div>' : ''));
      if (splan) {
        r.badge.style.display = '';
        r.badge.textContent = splan.badge;
        if (splan.badgeCls) r.badge.classList.add(splan.badgeCls);
      } else if (q && built.count) {
        r.badge.style.display = '';
        if (built.anyExhaust || built.worstUsed >= 85) { r.badge.textContent = uiT('vialBadgeBad'); r.badge.classList.add('bad'); }
        else if (built.worstUsed >= 60) { r.badge.textContent = uiT('vialBadgeMid'); r.badge.classList.add('mid'); }
        else { r.badge.textContent = uiT('vialBadgeOk'); }
      } else {
        r.badge.style.display = 'none';
      }
    }

    /* trend tab: speed rows + Bezier sparkline (+ console link on Coding Plan) */
    var tHtml = [];
    var sparkSpec = null;
    if (sp && ((sp.sampleCount > 0 && sp.sessionAvgTps != null) || sp.subagentCount > 0 || sp.subagentTokens > 0 || (Array.isArray(sp.recent) && sp.recent.length >= 3))) {
      if (sp.sampleCount > 0 && sp.sessionAvgTps != null) {
        var mScope = ' title="' + wbEsc(uiT('metricScopeTip')) + '"';
        var avgT = fmtTps(sp.sessionAvgTps);
        if (avgT) tHtml.push('<div class="zp-vc-trow" data-zp-metric="avg-tps"' + mScope + '><span>' + uiT('vialAvgSpeed') + '</span><span class="zp-val">' + wbEsc(avgT) + '</span></div>');
        var lastT = fmtTps(sp.lastTps);
        if (lastT) tHtml.push('<div class="zp-vc-trow" data-zp-metric="last-tps"' + mScope + '><span>' + uiT('vialLastTurn') + '</span><span class="zp-val">' + wbEsc(lastT) + '</span></div>');
        var peakT = fmtTps(sp.peakTps);
        if (peakT) tHtml.push('<div class="zp-vc-trow" data-zp-metric="peak-tps"' + mScope + '><span>' + uiT('vialPeakSpeed') + '</span><span class="zp-val">' + wbEsc(peakT) + '</span></div>');
        if (ttftStr) tHtml.push('<div class="zp-vc-trow" data-zp-metric="ttft" title="' + wbEsc(uiT('metricTtftTip')) + '"><span>' + uiT('vialTtft') + '</span><span class="zp-val">' + wbEsc(ttftStr) + '</span></div>');
      }
      if (typeof subSummaryHtml === 'function') {
        var subHtml = subSummaryHtml(sp);
        if (subHtml) tHtml.push(subHtml);
      }
      sparkSpec = vialSparkSpec(sp);
      if (sparkSpec) tHtml.push(sparkSpec.html);
    } else {
      tHtml.push('<div class="zp-vc-nodata">' + uiT('noData') + '</div>');
    }
    if (!nonPlan) tHtml.push('<button type="button" class="zp-vc-link" id="zp-v-usage">' + uiT('vialUsageLink') + '</button>');
    r.trendBox.innerHTML = tHtml.join('');

    if (sparkSpec) vialWireSpark(r.trendBox, sparkSpec);
    if (typeof subWireTrigger === 'function') subWireTrigger(r.trendBox);
    if (typeof subCardRefreshIfOpen === 'function') subCardRefreshIfOpen();
    if (typeof bgqRenderTriggerSlot === 'function') bgqRenderTriggerSlot(r.bgSlot, c, q);
    if (typeof bgqCardRefreshIfOpen === 'function') bgqCardRefreshIfOpen();
    var usageBtn = r.trendBox.querySelector('#zp-v-usage');
    if (usageBtn) {
      usageBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (window.__zprism && window.__zprism.openUsage) window.__zprism.openUsage();
      });
    }
  }

  function vialRefreshOpenPop() {
    var pop = document.getElementById('zprism-vial-pop');
    if (pop && pop.style.display === 'block') {
      renderVialPop();
      placeVialPop();
    }
    vialDockSync();
  }
  /* ---- 08b2 · vial-pop sparkline helpers --------------------------------
   * Split from 08b-vial-pop.js (1200-line ratchet). Pure helpers only:
   * vialClampY / vialBezierPath / vialSparkSpec / vialWireSpark, plus the
   * VIAL_SPARK_* geometry constants shared with 08h-cache-tab.js.
   * Single-IIFE scope: MODULES join order keeps these before their users. */
  var VIAL_SPARK_W = 240, VIAL_SPARK_H = 48;
  /* ---- sparkline helpers (moved from 08-vial.js) ----------------------- */

  function vialClampY(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function vialBezierPath(coords) {
    /* 2 points: emit a true straight segment. The generic Catmull-Rom path
     * below clamps p0/p3 to the endpoints themselves, which bends the control
     * points off the chord — a fresh session's two-sample trend rendered as an
     * unwarranted S-curve. */
    if (coords.length === 2) {
      return 'M' + coords[0].x.toFixed(2) + ',' + coords[0].y.toFixed(2) +
        ' L' + coords[1].x.toFixed(2) + ',' + coords[1].y.toFixed(2);
    }
    var d = 'M' + coords[0].x.toFixed(2) + ',' + coords[0].y.toFixed(2);
    for (var i = 0; i < coords.length - 1; i++) {
      var p0 = coords[Math.max(0, i - 1)];
      var p1 = coords[i];
      var p2 = coords[i + 1];
      var p3 = coords[Math.min(coords.length - 1, i + 2)];
      var minY = Math.min(p1.y, p2.y), maxY = Math.max(p1.y, p2.y);
      var cp1x = p1.x + (p2.x - p0.x) / 6;
      var cp1y = vialClampY(p1.y + (p2.y - p0.y) / 6, minY, maxY);
      var cp2x = p2.x - (p3.x - p1.x) / 6;
      var cp2y = vialClampY(p2.y - (p3.y - p1.y) / 6, minY, maxY);
      d += ' C' + cp1x.toFixed(2) + ',' + cp1y.toFixed(2) + ' ' +
        cp2x.toFixed(2) + ',' + cp2y.toFixed(2) + ' ' +
        p2.x.toFixed(2) + ',' + p2.y.toFixed(2);
    }
    return d;
  }

  function vialSparkSpec(sp) {
    var raw = sp && Array.isArray(sp.recent) ? sp.recent : [];
    var pts = [];
    for (var i = 0; i < raw.length; i++) {
      var r = raw[i];
      if (r && typeof r.tps === 'number' && isFinite(r.tps) && r.tps >= 0) pts.push(r);
    }
    /* 2 points draw a degenerate straight segment (new sessions/VMs accrue
     * valid samples slowly — the first rejected sub-200ms turn leaves the
     * trend tab permanently blank at >=3); a single point still has no
     * direction to draw, so the empty state stays for length < 2. */
    if (pts.length < 2) return null;
    var padX = 6, padTop = 6, padBot = 6;
    var minV = pts[0].tps, maxV = pts[0].tps;
    for (var j = 1; j < pts.length; j++) {
      if (pts[j].tps < minV) minV = pts[j].tps;
      if (pts[j].tps > maxV) maxV = pts[j].tps;
    }
    var padV = Math.max(2, (maxV - minV) * 0.18);
    var lo = Math.max(0, minV - padV);
    var hi = maxV + padV;
    var coords = [];
    for (var k = 0; k < pts.length; k++) {
      var cx = padX + (k / (pts.length - 1)) * (VIAL_SPARK_W - 2 * padX);
      var cy = padTop + (1 - (pts[k].tps - lo) / (hi - lo)) * (VIAL_SPARK_H - padTop - padBot);
      coords.push({ x: cx, y: cy, pt: pts[k] });
    }
    var lineD = vialBezierPath(coords);
    var botY = (VIAL_SPARK_H - padBot).toFixed(2);
    var areaD = lineD + ' L' + coords[coords.length - 1].x.toFixed(2) + ',' + botY +
      ' L' + coords[0].x.toFixed(2) + ',' + botY + ' Z';
    var avgLine = '';
    if (typeof sp.sessionAvgTps === 'number' && isFinite(sp.sessionAvgTps) && sp.sessionAvgTps > 0) {
      var ay = vialClampY(padTop + (1 - (sp.sessionAvgTps - lo) / (hi - lo)) * (VIAL_SPARK_H - padTop - padBot), padTop, VIAL_SPARK_H - padBot);
      avgLine = '<line id="zp-v-avg-line" x1="' + padX + '" y1="' + ay.toFixed(2) + '" x2="' + (VIAL_SPARK_W - padX) + '" y2="' + ay.toFixed(2) + '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity="0.55" stroke-dasharray="3 3" stroke-width="1"/>';
    }
    var lastC = coords[coords.length - 1];
    var defLabel = uiT('vialSparkTurnsPrefix') + pts.length + uiT('vialSparkTurnsSuffix');
    var rightLabel = (sp.peakTps != null && fmtTps(sp.peakTps))
      ? ('peak ' + fmtTps(sp.peakTps))
      : (minV.toFixed(0) + '–' + maxV.toFixed(0) + ' t/s');
    var html = '<div class="zp-v-chart" id="zp-v-chart">' +
      '<div class="zp-v-chart-head"><span id="zp-v-spark-info" title="' + wbEsc(uiT('metricScopeTip')) + '">' + wbEsc(defLabel) + '</span><span>' + wbEsc(rightLabel) + '</span></div>' +
      '<svg class="zp-v-spark" id="zp-v-spark-svg" viewBox="0 0 ' + VIAL_SPARK_W + ' ' + VIAL_SPARK_H + '" preserveAspectRatio="xMidYMid meet">' +
      '<defs><linearGradient id="zp-v-grad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity="0.28"/>' +
      '<stop offset="100%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity="0.02"/>' +
      '</linearGradient></defs>' +
      avgLine +
      '<path class="zp-v-area" d="' + areaD + '" fill="url(#zp-v-grad)"/>' +
      '<path class="zp-v-line" d="' + lineD + '" fill="none" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle class="zp-v-glow" cx="' + lastC.x.toFixed(2) + '" cy="' + lastC.y.toFixed(2) + '" r="5" fill="var(--color-brand,#2dd4bf)" fill-opacity="0.24"/>' +
      '<circle class="zp-v-lastdot" cx="' + lastC.x.toFixed(2) + '" cy="' + lastC.y.toFixed(2) + '" r="2.4" fill="var(--color-brand,#2dd4bf)"/>' +
      '<line id="zp-v-xhair" x1="0" y1="2" x2="0" y2="' + (VIAL_SPARK_H - 2) + '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity="0.7" stroke-dasharray="2 2" stroke-width="1" style="display:none"/>' +
      '<circle id="zp-v-xdot" cx="0" cy="0" r="3" fill="var(--color-brand,#2dd4bf)" stroke="var(--color-popover,#161616)" stroke-width="1.2" style="display:none"/>' +
      '</svg></div>';
    return { html: html, coords: coords, defLabel: defLabel };
  }

  function vialWireSpark(container, spec) {
    if (!spec) return;
    var svg = container.querySelector('#zp-v-spark-svg');
    var info = container.querySelector('#zp-v-spark-info');
    var xh = container.querySelector('#zp-v-xhair');
    var xd = container.querySelector('#zp-v-xdot');
    if (!svg || !info || !xh || !xd) return;
    var coords = spec.coords;
    svg.addEventListener('mousemove', function (e) {
      var rect = svg.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      // xMidYMid meet coordinate correction
      var scale = Math.min(rect.width / VIAL_SPARK_W, rect.height / VIAL_SPARK_H);
      if (!(scale > 0)) return;
      var offX = (rect.width - VIAL_SPARK_W * scale) * 0.5;
      var svgX = (e.clientX - rect.left - offX) / scale;
      var best = coords[0], bestDist = Math.abs(coords[0].x - svgX);
      for (var i = 1; i < coords.length; i++) {
        var d = Math.abs(coords[i].x - svgX);
        if (d < bestDist) { bestDist = d; best = coords[i]; }
      }
      var bx = best.x.toFixed(2), by = best.y.toFixed(2);
      xh.setAttribute('x1', bx);
      xh.setAttribute('x2', bx);
      xh.style.display = '';
      xd.setAttribute('cx', bx);
      xd.setAttribute('cy', by);
      xd.style.display = '';
      var pt = best.pt;
      var idxStr = pt.idx != null ? ('#' + pt.idx + ' · ') : '';
      var ttftStr = pt.ttftMs != null && fmtMs(pt.ttftMs) ? (' · ' + uiT('ttft') + fmtMs(pt.ttftMs)) : '';
      info.textContent = idxStr + Number(pt.tps).toFixed(1) + ' t/s' + ttftStr;
    });
    svg.addEventListener('mouseleave', function () {
      xh.style.display = 'none';
      xd.style.display = 'none';
      info.textContent = spec.defLabel;
    });
  }
  /* ---- composer telemetry dock (in-toolbar pill + meta) ----------------
   * Anchors a compact status pill ([dot %] + tok/s · cache%) inside the
   * composer's bottom .group/toolbar immediately left of the host's native
   * chat-context-usage-trigger ring, so there is never a duplicate ring and
   * no external floating mini vial. Falls back outside the composer (or above
   * #zprism-hud when no composer is present) so the breakdown popover always
   * remains reachable. */

  function vialDockBuild() {
    var dock = document.getElementById('zprism-vial-dock');
    if (dock) return dock;
    dock = document.createElement('div');
    dock.id = 'zprism-vial-dock';
    dock.innerHTML =
      '<button type="button" class="zp-vd-ring" id="zp-vd-ring">' +
        '<i class="zp-vd-dot empty"></i>' +
        '<span class="zp-vd-pct">–</span>' +
      '</button>' +
      '<span class="zp-vd-meta"></span>';
    document.documentElement.appendChild(dock);
    var ring = dock.querySelector('#zp-vd-ring');
    var togglePop = function (e) {
      e.stopPropagation();
      var pop = document.getElementById('zprism-vial-pop');
      if (pop && pop.style.display === 'block') vialPopClose();
      else vialPopOpen(ring);
    };
    ring.addEventListener('click', togglePop);
    dock.querySelector('.zp-vd-meta').addEventListener('click', togglePop);
    return dock;
  }

  function vialDockSync() {
    var hasAny = !!(ctxData || (speedData && speedData.sampleCount > 0));
    var dock = document.getElementById('zprism-vial-dock');
    if (!hasAny) {
      if (dock) dock.style.display = 'none';
      return;
    }
    if (!dock) {
      if (!document.getElementById('zprism-vial-style')) buildVial();
      dock = vialDockBuild();
    }
    var metaEl = dock.querySelector('.zp-vd-meta');
    var dotEl = dock.querySelector('.zp-vd-dot');
    var pctEl = dock.querySelector('.zp-vd-pct');
    var ringEl = dock.querySelector('#zp-vd-ring');

    var parts = [];
    var liveTps = (speedData && speedData.sampleCount > 0)
      ? (speedData.lastTps != null ? speedData.lastTps : speedData.sessionAvgTps)
      : null;
    if (liveTps != null && isFinite(liveTps) && liveTps > 0) {
      parts.push('<span><b>' + Number(liveTps).toFixed(1) + '</b> tok/s</span>');
    }
    if (ctxData && !ctxData.empty && ctxData.input > 0 && ctxData.cacheRead != null) {
      var hitPct = Math.max(0, Math.min(100, (ctxData.cacheRead / ctxData.input) * 100));
      parts.push('<span>' + uiT('vialCacheHit') + ' <b>' + hitPct.toFixed(1) + '%</b></span>');
    }
    metaEl.innerHTML = parts.join(' <span class="dim">·</span> ');

    var hasCtx = !!(ctxData && !ctxData.empty);
    var pct = hasCtx ? ctxPct(ctxData) : 0;
    var col = hasCtx ? vialColCss(pct) : 'var(--color-brand,#2dd4bf)';
    if (dotEl) {
      dotEl.classList.toggle('empty', !hasCtx);
      dotEl.style.background = col;
    }
    if (pctEl) {
      pctEl.textContent = hasCtx ? (Math.round(pct) + '%') : '–';
      pctEl.style.color = (hasCtx && pct > 50) ? col : '';
    }
    if (ringEl) {
      if (ctxData) {
        ringEl.title = ctxData.empty
          ? (ctxData.compacted ? uiT('vialCompacted') : uiT('vialEmpty'))
          : (uiT('vialCtxPrefix') + fmt(ctxData.tokens) + ' / ' + fmt(ctxData.capacity) + ' · ' + pct.toFixed(1) + '%');
      } else {
        ringEl.title = uiT('vialDockRingTip');
      }
    }
    placeVial();
  }

  function vialDockToolbarSlot(comp) {
    if (!comp) return null;
    var tb = comp.querySelector('.group\\/toolbar');
    if (!tb) return null;
    var tbr = tb.getBoundingClientRect();
    if (tbr.width < 120 || tbr.height < 16) return null;
    var rightAnchor = comp.querySelector('[data-testid="chat-context-usage-trigger"]') ||
      comp.querySelector('[data-testid="chat-model-select-trigger"]') ||
      tb.lastElementChild;
    var rightEdge = tbr.right;
    if (rightAnchor) {
      var rr = rightAnchor.getBoundingClientRect();
      if (rr.width > 0) rightEdge = Math.min(rightEdge, rr.left);
    }
    if (tb.lastElementChild) {
      var lr = tb.lastElementChild.getBoundingClientRect();
      if (lr.width > 0) rightEdge = Math.min(rightEdge, lr.left);
    }
    rightEdge -= 8;
    var leftEdge = tbr.left;
    var leftWrap = tb.firstElementChild;
    if (leftWrap) {
      var inner = leftWrap.firstElementChild || leftWrap;
      var ir = inner.getBoundingClientRect();
      if (ir.width > 0) leftEdge = Math.max(leftEdge, ir.right);
    }
    leftEdge += 10;
    var avail = rightEdge - leftEdge;
    if (avail < 44) return null;
    return { left: leftEdge, right: rightEdge, top: tbr.top, height: tbr.height, avail: avail };
  }

  function vialDockPlace(comp, compRect) {
    var dock = document.getElementById('zprism-vial-dock');
    var hasAny = !!(ctxData || (speedData && speedData.sampleCount > 0));
    if (!hasAny) {
      if (dock) dock.style.display = 'none';
      vialDockLastPos = null;
      return 0;
    }
    if (!dock) dock = vialDockBuild();
    if (dock.style.display !== 'flex') dock.style.display = 'flex';
    var metaEl = dock.querySelector('.zp-vd-meta');
    var hasMeta = !!(metaEl && metaEl.childNodes.length > 0);
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var x = null, y = null, w = 0, h = 26;

    if (compRect) {
      var slot = vialDockToolbarSlot(comp);
      if (slot) {
        dock.classList.add('zp-vd-inbar');
        if (metaEl) metaEl.style.display = hasMeta ? '' : 'none';
        w = dock.offsetWidth || 0;
        if (hasMeta && w > slot.avail) {
          metaEl.style.display = 'none';
          w = dock.offsetWidth || 0;
        }
        h = dock.offsetHeight || 26;
        x = Math.round(Math.max(slot.left, slot.right - w));
        y = Math.round(slot.top + (slot.height - h) / 2);
      } else {
        dock.classList.remove('zp-vd-inbar');
        var availOut = vw - compRect.right - 16;
        if (metaEl) metaEl.style.display = hasMeta ? '' : 'none';
        w = dock.offsetWidth || 0;
        if (hasMeta && w > availOut) {
          metaEl.style.display = 'none';
          w = dock.offsetWidth || 0;
        }
        h = dock.offsetHeight || 26;
        x = Math.round(Math.max(4, Math.min(compRect.right + 10, vw - w - 4)));
        y = Math.round(Math.max(4, Math.min(compRect.bottom - h - 4, vh - h - 4)));
      }
    } else {
      var hud = document.getElementById('zprism-hud');
      if (hud) {
        var hr = hud.getBoundingClientRect();
        if (hr.width > 0 && hr.height > 0) {
          dock.classList.remove('zp-vd-inbar');
          if (metaEl) metaEl.style.display = hasMeta ? '' : 'none';
          w = dock.offsetWidth || 0;
          if (hasMeta && w > vw - hr.left - 16) {
            metaEl.style.display = 'none';
            w = dock.offsetWidth || 0;
          }
          h = dock.offsetHeight || 26;
          x = Math.round(Math.max(4, Math.min(hr.left, vw - w - 4)));
          y = Math.round(Math.max(4, Math.min(hr.top - h - 8, vh - h - 4)));
        }
      }
    }
    if (x == null || y == null) {
      dock.style.display = 'none';
      vialDockLastPos = null;
      return 0;
    }
    if (!vialDockLastPos || vialDockLastPos.x !== x || vialDockLastPos.y !== y || vialDockLastPos.w !== w) {
      vialDockLastPos = { x: x, y: y, w: w };
      dock.style.left = x + 'px';
      dock.style.top = y + 'px';
    }
    return 0;
  }
  /* ---- subagent floating detail card (Option C) -----------------------
   * Trend tab renders a 2-line subagent summary (omitted completely when a
   * session has no subagents). Hovering (160ms) or clicking the first line
   * opens #zprism-subagent-card: sortable by tokens / speed / ctx (desc,
   * nulls last), fixed-positioned aligned to the trigger's right edge and
   * flipping above when viewport bottom space is insufficient.
   *
   * Key invariants:
   *   • Pure declarations at top level (document-start safe).
   *   • Listeners & hover timer registered via zpAddListener / zpAddDisposer.
   *   • Zero bare color literals outside var(--color-*, fallback).
   *   • Narrow-viewport @media clamp placed AFTER base #zprism-subagent-card. */

  var SUBC_STATE = { sort: 'tokens', dir: 'desc', hoverTimer: 0, wired: false };

  var SUBC_CSS =
    '#zprism-subagent-card{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;' +
    'width:min(404px,calc(100vw - 20px));padding:10px 12px 11px;border-radius:12px;' +
    'font:11.5px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'font-variant-numeric:tabular-nums;color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);' +
    'box-shadow:var(--zp-pop-shadow,0 18px 48px rgba(0,0,0,.48));' +
    'backdrop-filter:blur(18px) saturate(1.2);-webkit-backdrop-filter:blur(18px) saturate(1.2);' +
    'user-select:none;-webkit-user-select:none}' +
    '#zprism-subagent-card.open{display:grid;gap:7px}' +
    '#zprism-subagent-card .zp-sc-head{display:flex;align-items:center;justify-content:space-between;gap:10px}' +
    '#zprism-subagent-card .zp-sc-title{font-size:10px;font-weight:800;letter-spacing:.1em;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent)}' +
    '#zprism-subagent-card .zp-sc-sort{display:inline-flex;gap:3px}' +
    '#zprism-subagent-card .zp-sc-sort button,#zprism-subagent-card .zp-sc-headrow button{' +
    'all:unset;box-sizing:border-box;cursor:pointer;font-size:10px;padding:1px 7px;border-radius:999px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 6%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}' +
    '#zprism-subagent-card .zp-sc-headrow button{border:none;background:none;padding:1px 2px;text-align:right;border-radius:4px}' +
    '#zprism-subagent-card .zp-sc-sort button.on{color:var(--color-brand,#2dd4bf);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 42%,transparent);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent)}' +
    '#zprism-subagent-card .zp-sc-headrow button:hover{color:var(--color-foreground,#e5e5e5)}' +
    '#zprism-subagent-card .zp-sc-headrow button.on{color:var(--color-brand,#2dd4bf);font-weight:700}' +
    '#zprism-subagent-card .zp-sc-sum{font-size:11.5px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 78%,transparent)}' +
    '#zprism-subagent-card .zp-sc-sum b{color:var(--color-foreground,#e5e5e5);font-weight:700}' +
    '#zprism-subagent-card .zp-sc-types{font-size:11px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent);' +
    'white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '#zprism-subagent-card .zp-sc-grid{display:grid;grid-template-columns:58px minmax(0,1fr) 30px 52px 44px 40px;gap:0 6px;align-items:center}' +
    '#zprism-subagent-card .zp-sc-headrow{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent);' +
    'font-size:10px;padding:3px 0 4px;border-bottom:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-subagent-card .zp-sc-list{display:grid;gap:3px;align-content:start;max-height:236px;overflow-y:auto;padding-right:2px}' +
    '#zprism-subagent-card .zp-sc-row{display:grid;grid-template-columns:58px minmax(0,1fr) 30px 52px 44px 40px;gap:0 6px;align-items:center;' +
    'font-size:11px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 82%,transparent);padding:2px 2px;border-radius:6px}' +
    '#zprism-subagent-card .zp-sc-row.running{background:color-mix(in srgb,var(--color-success,#22c55e) 10%,transparent)}' +
    '#zprism-subagent-card .zp-sc-badge{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
    'padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;text-align:center;' +
    'color:var(--color-brand,#2dd4bf);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 34%,transparent);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent)}' +
    '#zprism-subagent-card .zp-sc-row.running .zp-sc-badge{color:var(--color-success,#22c55e);' +
    'border-color:color-mix(in srgb,var(--color-success,#22c55e) 50%,transparent);' +
    'background:color-mix(in srgb,var(--color-success,#22c55e) 14%,transparent)}' +
    '#zprism-subagent-card .zp-sc-stitle{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-subagent-card .zp-sc-num{text-align:right;font-variant-numeric:tabular-nums}' +
    '#zprism-subagent-card .zp-sc-num.best{color:var(--color-brand,#2dd4bf);font-weight:700}' +
    '#zprism-subagent-card .zp-sc-num.hot{color:var(--color-destructive,#ef4444);font-weight:700}' +
    '#zprism-subagent-card .zp-sc-foot{font-size:10.5px;text-align:center;padding-top:4px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent);' +
    'border-top:1px dashed color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}' +
    '#zprism-subagent-card .zp-sc-dot{display:inline-block;width:7px;height:7px;border-radius:50%;' +
    'vertical-align:1px;margin-right:3px;background:var(--color-success,#22c55e);' +
    'box-shadow:0 0 6px color-mix(in srgb,var(--color-success,#22c55e) 75%,transparent)}' +
    '@media (max-width:440px){#zprism-subagent-card{width:calc(100vw - 20px);padding:9px 10px}}';

  function subAgentShort(agent) {
    var a = String(agent || '');
    if (a === 'general-purpose') return uiT('subAgentGeneral');
    var head = a.split(':')[0];
    return head || '—';
  }

  function subTypeLine(sp) {
    var types = sp && Array.isArray(sp.subagentTypes) ? sp.subagentTypes : [];
    if (!types.length) return '';
    return types.slice(0, 5).map(function (t) {
      return String(t.agent || '') + ' ×' + Number(t.count || 0);
    }).join(' · ');
  }

  function subFmtTpsShort(v) {
    return (v != null && isFinite(v) && v > 0) ? (Number(v).toFixed(1) + ' t/s') : '—';
  }

  function subSummaryHtml(sp) {
    if (!sp) return '';
    var dot = sp.subagentActive
      ? '<span class="zp-v-dot" title="' + wbEsc(uiT('vialSubActive')) + '">●</span>'
      : '';
    if (!(sp.subagentCount > 0)) {
      if (sp.subagentTokens > 0) {
        return '<div class="zp-vc-trow" data-zp-metric="subagent"><span>' + wbEsc(uiT('vialSubagents')) + '</span><span class="zp-val">' + dot + wbEsc(fmt(sp.subagentTokens)) + '</span></div>';
      }
      return '';
    }
    var valTxt = sp.subagentsTruncated
      ? String(sp.subagentCount)
      : (sp.subagentCount + ' · ' + fmt(sp.subagentTokens) + ' tok');
    var tipTxt = sp.subagentCount + uiT('subUnitCount') + ' · ' + fmt(sp.subagentTokens) + ' tok' +
      (sp.subagentsTruncated ? uiT('subTruncTip') : '');
    var typeStr = subTypeLine(sp) || '—';
    var smallParts = [
      uiT('subAvgLab') + subFmtTpsShort(sp.subagentAvgTps),
      uiT('subPeakLab') + (sp.subPeakTps != null && isFinite(sp.subPeakTps) ? Number(sp.subPeakTps).toFixed(1) : '—'),
      uiT('subMaxCtxLab') + (sp.subCtxMaxPct != null && isFinite(sp.subCtxMaxPct) ? Math.round(sp.subCtxMaxPct * 10) / 10 + '%' : '—'),
      typeStr
    ];
    var smallTxt = smallParts.join(' · ');
    return '<div class="zp-vc-subsum" data-zp-subsum="1">' +
      '<div class="zp-vc-trow zp-vc-subline1" id="zp-v-subtrigger" data-zp-metric="subagent" title="' + wbEsc(tipTxt) + '">' +
        '<span>' + wbEsc(uiT('vialSubagents')) + '</span>' +
        '<span class="zp-val">' + dot + wbEsc(valTxt) + '</span>' +
      '</div>' +
      '<div class="zp-vc-subsum2" title="' + wbEsc(smallTxt) + '">' + wbEsc(smallTxt) + '</div>' +
    '</div>';
  }

  function subCardEnsure() {
    var st = document.getElementById('zprism-subagent-style');
    if (!st) {
      st = document.createElement('style');
      st.id = 'zprism-subagent-style';
      st.textContent = SUBC_CSS;
      document.documentElement.appendChild(st);
    }
    var card = document.getElementById('zprism-subagent-card');
    if (!card) {
      card = document.createElement('div');
      card.id = 'zprism-subagent-card';
      document.documentElement.appendChild(card);
    }
    if (!SUBC_STATE.wired) {
      SUBC_STATE.wired = true;
      zpAddListener(document, 'pointerdown', function (e) {
        var el = document.getElementById('zprism-subagent-card');
        if (!el || !el.classList.contains('open')) return;
        if (el.contains(e.target)) return;
        var trig = document.getElementById('zp-v-subtrigger');
        if (trig && trig.contains(e.target)) return;
        subCardClose();
      }, true);
      zpAddListener(window, 'resize', function () {
        var el = document.getElementById('zprism-subagent-card');
        if (!el || !el.classList.contains('open')) return;
        var trig = document.getElementById('zp-v-subtrigger');
        if (trig) subCardPlace(trig);
      });
      zpAddDisposer(function () {
        if (SUBC_STATE.hoverTimer) { clearTimeout(SUBC_STATE.hoverTimer); SUBC_STATE.hoverTimer = 0; }
        SUBC_STATE.wired = false;
      });
    }
    return card;
  }

  function subSortVal(s, k) {
    if (k === 'tps') return (s.avgTps != null && isFinite(s.avgTps)) ? s.avgTps : null;
    if (k === 'ctx') return (s.ctx && s.ctx.usedPct != null && isFinite(s.ctx.usedPct)) ? s.ctx.usedPct : null;
    return (s.tokens != null && isFinite(s.tokens)) ? s.tokens : null;
  }

  function subCardRowHtml(s, maxTps) {
    var tpsTxt = (s.avgTps != null && isFinite(s.avgTps)) ? Number(s.avgTps).toFixed(1) : '—';
    var ctxPctVal = (s.ctx && s.ctx.usedPct != null && isFinite(s.ctx.usedPct))
      ? (Math.round(s.ctx.usedPct * 10) / 10)
      : null;
    var tip = [String(s.title || '')];
    if (s.lastTps != null && isFinite(s.lastTps)) tip.push(uiT('subTipLast') + Number(s.lastTps).toFixed(1) + ' t/s');
    if (s.peakTps != null && isFinite(s.peakTps)) tip.push(uiT('subTipPeak') + Number(s.peakTps).toFixed(1) + ' t/s');
    if (s.lastTtftMs != null && fmtMs(s.lastTtftMs)) tip.push(uiT('subTipTtft') + fmtMs(s.lastTtftMs));
    if (s.lastAt != null && isFinite(s.lastAt)) tip.push(uiT('subTipAgo') + fmtAgoHuman(Date.now() - s.lastAt));
    var isBest = s.avgTps != null && maxTps > 0 && s.avgTps >= maxTps * 0.999;
    var isHot = ctxPctVal != null && ctxPctVal >= 80;
    return '<div class="zp-sc-row' + (s.running ? ' running' : '') + '" data-zp-sub-id="' + wbEsc(s.sessionId || '') + '" title="' + wbEsc(tip.join(' · ')) + '">' +
      '<span class="zp-sc-badge" title="' + wbEsc(s.agent || '') + '">' + wbEsc(subAgentShort(s.agent)) + '</span>' +
      '<span class="zp-sc-stitle">' + wbEsc(s.title || '—') + '</span>' +
      '<span class="zp-sc-num">' + Number(s.turns || 0) + '</span>' +
      '<span class="zp-sc-num' + (isBest ? ' best' : '') + '">' + wbEsc(tpsTxt) + '</span>' +
      '<span class="zp-sc-num">' + wbEsc(fmt(s.tokens)) + '</span>' +
      '<span class="zp-sc-num' + (isHot ? ' hot' : '') + '">' + wbEsc(ctxPctVal != null ? (ctxPctVal + '%') : '—') + '</span>' +
    '</div>';
  }

  function subCardRender() {
    var card = subCardEnsure();
    var sp = speedData;
    var items = (sp && Array.isArray(sp.subagents)) ? sp.subagents : [];
    if (!sp || !(sp.subagentCount > 0) || !items.length) {
      subCardClose();
      return false;
    }
    var sortKey = SUBC_STATE.sort;
    var sortDir = SUBC_STATE.dir === 'asc' ? 'asc' : 'desc';
    var list = items.slice().sort(function (a, b) {
      var va = subSortVal(a, sortKey), vb = subSortVal(b, sortKey);
      if (va == null && vb == null) return (b.tokens || 0) - (a.tokens || 0);
      if (va == null) return 1;
      if (vb == null) return -1;
      return sortDir === 'asc' ? (va - vb) : (vb - va);
    });
    var maxTps = 0;
    for (var i = 0; i < items.length; i++) {
      if (items[i].avgTps != null && items[i].avgTps > maxTps) maxTps = items[i].avgTps;
    }
    var sortDefs = [
      { k: 'tokens', label: uiT('subSortTokens') },
      { k: 'tps', label: uiT('subSortSpeed') },
      { k: 'ctx', label: uiT('subSortCtx') }
    ];
    var arrow = sortDir === 'asc' ? ' ↑' : ' ↓';
    var sortHtml = sortDefs.map(function (sd) {
      var on = sd.k === sortKey;
      var tip = sd.k === 'tps' ? ' title="' + wbEsc(uiT('metricScopeTip')) + '"' : '';
      return '<button type="button" class="' + (on ? 'on' : '') + '" data-zp-sort="' + sd.k + '"' + tip + '>' +
        wbEsc(sd.label) + (on ? arrow : '') + '</button>';
    }).join('');
    var dotHtml = sp.subagentActive
      ? '<span class="zp-sc-dot" title="' + wbEsc(uiT('vialSubActive')) + '"></span>'
      : '';
    var rowsHtml = list.map(function (s) { return subCardRowHtml(s, maxTps); }).join('');
    var footHtml = sp.subagentsTruncated
      ? '<div class="zp-sc-foot">' + wbEsc(uiT('subTruncFootPrefix') + sp.subagentCount + uiT('subTruncFootSuffix')) + '</div>'
      : '';
    card.innerHTML =
      '<div class="zp-sc-head"><span class="zp-sc-title">' + wbEsc(uiT('subCardTitle')) + '</span>' +
        '<span class="zp-sc-sort">' + sortHtml + '</span></div>' +
      '<div class="zp-sc-sum"><b>' + Number(sp.subagentCount) + '</b>' + wbEsc(uiT('subUnitCount')) + ' · ' +
        wbEsc(fmt(sp.subagentTokens)) + ' tok ' + dotHtml +
        ' · ' + wbEsc(uiT('subAvgLab') + subFmtTpsShort(sp.subagentAvgTps)) +
        ' · ' + wbEsc(uiT('subPeakLab') + (sp.subPeakTps != null && isFinite(sp.subPeakTps) ? Number(sp.subPeakTps).toFixed(1) : '—')) +
        ' · ' + wbEsc(uiT('subMaxCtxLab') + (sp.subCtxMaxPct != null && isFinite(sp.subCtxMaxPct) ? Math.round(sp.subCtxMaxPct * 10) / 10 + '%' : '—')) +
      '</div>' +
      '<div class="zp-sc-types">' + wbEsc(subTypeLine(sp) || '—') + '</div>' +
      '<div class="zp-sc-grid zp-sc-headrow">' +
        '<span>' + wbEsc(uiT('subColType')) + '</span>' +
        '<span>' + wbEsc(uiT('subColTask')) + '</span>' +
        '<span class="zp-sc-num">' + wbEsc(uiT('subColTurns')) + '</span>' +
        '<button type="button" class="zp-sc-num' + (sortKey === 'tps' ? ' on' : '') + '" data-zp-sort="tps" title="' + wbEsc(uiT('metricScopeTip')) + '">' + wbEsc(uiT('subColSpeed')) + '</button>' +
        '<button type="button" class="zp-sc-num' + (sortKey === 'tokens' ? ' on' : '') + '" data-zp-sort="tokens">' + wbEsc(uiT('subColTokens')) + '</button>' +
        '<button type="button" class="zp-sc-num' + (sortKey === 'ctx' ? ' on' : '') + '" data-zp-sort="ctx">' + wbEsc(uiT('subColCtx')) + '</button>' +
      '</div>' +
      '<div class="zp-sc-list">' + rowsHtml + '</div>' +
      footHtml;

    var btns = card.querySelectorAll('[data-zp-sort]');
    for (var b = 0; b < btns.length; b++) {
      btns[b].addEventListener('click', function (e) {
        if (zpStale()) return;
        e.stopPropagation();
        var next = this.getAttribute('data-zp-sort');
        if (next === 'tokens' || next === 'tps' || next === 'ctx') {
          if (SUBC_STATE.sort === next) {
            SUBC_STATE.dir = SUBC_STATE.dir === 'asc' ? 'desc' : 'asc';
          } else {
            SUBC_STATE.sort = next;
            SUBC_STATE.dir = 'desc';
          }
          subCardRender();
          var trig = document.getElementById('zp-v-subtrigger');
          if (trig) subCardPlace(trig);
        }
      });
    }
    var listEl = card.querySelector('.zp-sc-list');
    if (listEl && list.some(function (s) { return s.running; })) {
      listEl.scrollTop = listEl.scrollHeight;
    }
    return true;
  }

  function subCardPlace(anchorEl) {
    var card = document.getElementById('zprism-subagent-card');
    if (!card || !anchorEl) return;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var sw = card.offsetWidth || Math.min(404, vw - 20);
    var sh = card.offsetHeight || 300;
    var ar = anchorEl.getBoundingClientRect();
    var x = Math.max(10, Math.min(ar.right - sw, vw - sw - 10));
    var y = ar.bottom + 10;
    if (y + sh > vh - 10) y = Math.max(10, ar.top - sh - 10);
    card.style.left = Math.round(x) + 'px';
    card.style.top = Math.round(y) + 'px';
  }

  function subCardOpen(anchorEl) {
    if (typeof bgqCardClose === 'function') bgqCardClose();
    var ok = subCardRender();
    if (!ok) return;
    var card = document.getElementById('zprism-subagent-card');
    if (!card) return;
    zpFloatRaise(card);   // v0.21.3: raise above any same-tier floater created after the last open
    card.classList.add('open');
    if (anchorEl) subCardPlace(anchorEl);
  }

  function subCardClose() {
    if (SUBC_STATE.hoverTimer) { clearTimeout(SUBC_STATE.hoverTimer); SUBC_STATE.hoverTimer = 0; }
    var card = document.getElementById('zprism-subagent-card');
    if (card) card.classList.remove('open');
  }

  function subCardToggle(anchorEl) {
    var card = document.getElementById('zprism-subagent-card');
    if (card && card.classList.contains('open')) subCardClose();
    else subCardOpen(anchorEl);
  }

  function subCardRefreshIfOpen() {
    var card = document.getElementById('zprism-subagent-card');
    if (!card || !card.classList.contains('open')) return;
    if (subCardRender()) {
      var trig = document.getElementById('zp-v-subtrigger');
      if (trig) subCardPlace(trig);
    }
  }

  function subWireTrigger(trendBox) {
    if (!trendBox) return;
    var trig = trendBox.querySelector('#zp-v-subtrigger');
    if (!trig) {
      subCardClose();
      return;
    }
    trig.addEventListener('mouseenter', function () {
      if (zpStale()) return;
      if (SUBC_STATE.hoverTimer) clearTimeout(SUBC_STATE.hoverTimer);
      SUBC_STATE.hoverTimer = setTimeout(function () {
        SUBC_STATE.hoverTimer = 0;
        if (!zpStale()) subCardOpen(trig);
      }, 160);
    });
    trig.addEventListener('mouseleave', function () {
      if (SUBC_STATE.hoverTimer) { clearTimeout(SUBC_STATE.hoverTimer); SUBC_STATE.hoverTimer = 0; }
    });
    trig.addEventListener('click', function (e) {
      if (zpStale()) return;
      e.stopPropagation();
      subCardToggle(trig);
    });
  }
  /* ---- 08e-ctx-break: cbar segments, hover line + composition card ------
   * P1 upgrade: supports classic 3-bucket fallback (messages / systemTools /
   * mcpTools) when neither synthetic injections nor rollout schemas are
   * present, and upgrades seamlessly to 4-bucket + optional hatched `tail`
   * unrecorded segment when P1 context audit data is available. Hovering a
   * segment swaps the telemetry line to `label · ~tokens (pct)` and stirs
   * the water; clicking diagnostic pills opens #zprism-ctx-audit-card (08k). */

  var vialSegLast = null;
  var vialBreakDotColors = null;
  var vialRenderBreakLastOk = false;
  var vialBrkCssDone = false;

  var BRK_P1_CSS =
    '#zprism-vial-pop .zp-vc-seg.unrec{background:repeating-linear-gradient(-45deg,' +
    'color-mix(in srgb,var(--color-foreground,#e5e5e5) 26%,transparent) 0 3px,' +
    'color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent) 3px 6px)!important}' +
    '#zprism-vial-pop .zp-vc-brk-dot.unrec{background:repeating-linear-gradient(-45deg,' +
    'color-mix(in srgb,var(--color-foreground,#e5e5e5) 36%,transparent) 0 2px,' +
    'color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent) 2px 4px)}' +
    '#zprism-vial-pop .zp-vc-brk-pills{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}' +
    '#zprism-vial-pop .zp-vc-apill{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;' +
    'gap:4px;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:600;cursor:pointer;' +
    'font-variant-numeric:tabular-nums;color:var(--color-brand,#2dd4bf);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 11%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 30%,transparent)}' +
    '#zprism-vial-pop .zp-vc-apill:hover{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 65%,transparent)}' +
    '#zprism-vial-pop .zp-vc-apill.warn{color:var(--color-warning,#f59e0b);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 12%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 36%,transparent)}' +
    '#zprism-vial-pop .zp-vc-apill.warn:hover{border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 70%,transparent)}' +
    '#zprism-vial-pop .zp-vc-apill.muted{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 65%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 6%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 16%,transparent)}';

  function vialEnsureBrkCss() {
    if (vialBrkCssDone) return;
    var st = document.getElementById('zprism-vial-style');
    if (st && st.textContent.indexOf('.zp-vc-apill') < 0) {
      st.appendChild(document.createTextNode(BRK_P1_CSS));
    }
    vialBrkCssDone = true;
  }

  function vialBuildBuckets(cb, pct, isEmpty, cap) {
    var fill = isEmpty ? 0 : Math.max(0, Math.min(100, pct));
    if (!(cb && zpSessionFresh(cb) && cb.total > 0 && !isEmpty && cap > 0)) {
      return { ok: false, fill: fill, buckets: [] };
    }
    var hasP1 = Boolean(
      (cb.injections > 0 || cb.sysPromptChars > 0 || cb.toolSchemaChars > 0) &&
      cb.estTokens && cb.estTokens.total > 0
    );
    if (!hasP1) {
      var list3 = [
        { kind: 'brkMessages', chars: cb.messages || 0, estTok: cap * fill / 100 * ((cb.messages || 0) / cb.total), share: ((cb.messages || 0) / cb.total) * 100 },
        { kind: 'brkSystemTools', chars: cb.systemTools || 0, estTok: cap * fill / 100 * ((cb.systemTools || 0) / cb.total), share: ((cb.systemTools || 0) / cb.total) * 100 },
        { kind: 'brkMcpTools', chars: cb.mcpTools || 0, estTok: cap * fill / 100 * ((cb.mcpTools || 0) / cb.total), share: ((cb.mcpTools || 0) / cb.total) * 100 },
      ];
      for (var i3 = 0; i3 < list3.length; i3++) {
        list3[i3].width = fill * (list3[i3].chars / cb.total);
        list3[i3].hatched = false;
      }
      return { ok: true, fill: fill, isP1: false, buckets: list3 };
    }

    var et = cb.estTokens;
    var recTok = et.total;
    var actTok = (ctxData && ctxData.tokens > 0) ? ctxData.tokens : recTok;
    var isTailGap = cb.retention === 'tail' &&
      cb.messageCount != null && cb.recordedMessages != null &&
      cb.messageCount > cb.recordedMessages && actTok > recTok * 1.15;
    var unrecTok = isTailGap ? Math.max(0, actTok - recTok) : 0;
    var denom = recTok + unrecTok;
    var raw = [];
    if (unrecTok > 0) {
      raw.push({ kind: 'brkUnrecorded', chars: 0, estTok: unrecTok, hatched: true });
    }
    if (et.sysSchemas > 0) {
      raw.push({ kind: 'brkSysSchemas', chars: (cb.sysPromptChars || 0) + (cb.toolSchemaChars || 0), estTok: et.sysSchemas, hatched: false });
    }
    if (et.injections > 0) {
      raw.push({ kind: 'brkInjections', chars: cb.injections || 0, estTok: et.injections, hatched: false });
    }
    if (et.messages > 0) {
      raw.push({ kind: 'brkMessages', chars: cb.messages || 0, estTok: et.messages, hatched: false });
    }
    if (et.toolIo > 0) {
      raw.push({ kind: 'brkToolIo', chars: (cb.systemTools || 0) + (cb.mcpTools || 0), estTok: et.toolIo, hatched: false });
    }
    if (!raw.length) return { ok: false, fill: fill, buckets: [] };
    for (var j = 0; j < raw.length; j++) {
      var frac = denom > 0 ? (raw[j].estTok / denom) : 0;
      raw[j].width = fill * frac;
      raw[j].share = frac * 100;
      raw[j].tok = (cap * fill / 100) * frac;
    }
    return { ok: true, fill: fill, isP1: true, buckets: raw };
  }

  function vialSegWidths(pct, isEmpty, cap) {
    var cb = (typeof ctxBreakData !== 'undefined') ? ctxBreakData : null;
    var built = vialBuildBuckets(cb, pct, isEmpty, cap);
    if (!built.ok) {
      var w = isEmpty ? 0 : Math.max(0, Math.min(100, pct));
      return { ok: false, widths: [w, 0, 0], toks: [0, 0, 0], chars: [0, 0, 0], kinds: ['brkMessages', 'brkSystemTools', 'brkMcpTools'], buckets: [] };
    }
    var widths = [], toks = [], chars = [], kinds = [];
    for (var i = 0; i < built.buckets.length; i++) {
      var b = built.buckets[i];
      widths.push(b.width);
      toks.push(b.tok != null ? b.tok : b.estTok);
      chars.push(b.chars);
      kinds.push(b.kind);
    }
    while (widths.length < 3) { widths.push(0); toks.push(0); chars.push(0); kinds.push('brkMessages'); }
    return { ok: true, isP1: built.isP1, widths: widths, toks: toks, chars: chars, kinds: kinds, buckets: built.buckets };
  }

  function vialSegTintColors(pct) {
    var base = ctxColor(pct);
    if (!base) {
      try {
        var cs = getComputedStyle(document.documentElement).getPropertyValue('--color-brand');
        base = cs && cs.trim() ? cs.trim() : 'var(--color-brand,#2dd4bf)';
      } catch (e) { base = 'var(--color-brand,#2dd4bf)'; }
    }
    return [
      'color-mix(in srgb,' + base + ' 88%,var(--color-background,#0a0a0a))',
      'color-mix(in srgb,' + base + ' 55%,var(--color-foreground,#e5e5e5))',
      'color-mix(in srgb,' + base + ' 34%,var(--color-background,#0a0a0a))',
      'color-mix(in srgb,var(--color-chart-4,' + base + ') 72%,var(--color-foreground,#e5e5e5))',
      'color-mix(in srgb,var(--color-chart-2,' + base + ') 76%,var(--color-background,#0a0a0a))',
    ];
  }

  function vialEnsureExtraSegs(r, count) {
    if (!r || !r.cbar) return [r.segCache, r.segFresh, r.segOut];
    var list = [r.segCache, r.segFresh, r.segOut];
    if (!r._extraSegs) r._extraSegs = [];
    while (r._extraSegs.length < Math.max(0, count - 3)) {
      var el = document.createElement('div');
      el.className = 'zp-vc-seg';
      r.cbar.insertBefore(el, r.mark80 || null);
      r._extraSegs.push(el);
    }
    for (var i = 0; i < r._extraSegs.length; i++) list.push(r._extraSegs[i]);
    return list;
  }

  function vialSyncSegTint(r, pct) {
    if (!r || !r.segCache) return;
    var cols = vialSegTintColors(pct);
    var segs = r.cbarSegs || [r.segCache, r.segFresh, r.segOut];
    var bks = (vialSegLast && vialSegLast.buckets) ? vialSegLast.buckets : [];
    var colIdx = 0;
    var bucketCols = [];
    for (var i = 0; i < segs.length; i++) {
      var el = segs[i];
      var isHatch = Boolean(bks[i] && bks[i].hatched);
      if (el) el.classList.toggle('unrec', isHatch);
      if (isHatch) {
        if (el) el.style.background = '';
        bucketCols.push(null);
      } else {
        var c = cols[colIdx % cols.length];
        colIdx++;
        if (el) el.style.background = c;
        bucketCols.push(c);
      }
    }
    vialBreakDotColors = bucketCols;
    var dots = r.brk ? r.brk.querySelectorAll('.zp-vc-brk-dot') : null;
    if (dots && vialRenderBreakLastOk) {
      for (var d = 0; d < dots.length; d++) {
        if (bucketCols[d]) dots[d].style.background = bucketCols[d];
      }
    }
  }

  function vialSegHoverLine() {
    var pop = document.getElementById('zprism-vial-pop');
    var r = pop && pop._zpvc;
    if (!r) return;
    var i = r._segHoverIdx ? r._segHoverIdx() : -1;
    if (i < 0 || !vialSegLast || !vialSegLast.ok || !(vialSegLast.toks[i] > 0)) {
      r.telL.innerHTML = r._telRest || '<span>TTFT — · TPS —</span>';
      if (!zpStale() && typeof vialBigWake === 'function') vialBigWake();
      return;
    }
    var kinds = r._segKinds || ['brkMessages', 'brkSystemTools', 'brkMcpTools'];
    var label = uiT(kinds[i] || 'brkMessages');
    var toks = vialSegLast.toks[i];
    var pct = vialSegLast.widths[i];
    r.telL.innerHTML = '<span>' + wbEsc(label + ' · ~' + vialFmtK1(toks) + ' (' + pct.toFixed(1) + '%)') + '</span>';
    if (!zpStale() && typeof vialBigPoke === 'function') vialBigPoke(0.12);
    else if (typeof vialBigWake === 'function') vialBigWake();
  }

  function brkRowHtml(dotCss, isHatch, label, pct, chars, estTok) {
    var tip = isHatch
      ? (label + ' · ~' + vialFmtK1(estTok) + ' tok')
      : (label + ' · ' + vialFmtK1(chars) + ' chars');
    var dotHtml = isHatch
      ? '<span class="zp-vc-brk-dot unrec"></span>'
      : '<span class="zp-vc-brk-dot" style="background:' + dotCss + '"></span>';
    return '<div class="zp-vc-brk-row" data-zp-brk-row="1" title="' + wbEsc(tip) + '">' +
      dotHtml +
      '<span class="zp-vc-brk-lab">' + wbEsc(label) + '</span>' +
      '<span class="zp-vc-brk-val">' + pct.toFixed(1) + '%</span>' +
    '</div>';
  }

  function vialAuditPillsHtml(cb) {
    var pills = [];
    var ta = cb && cb.toolAudit;
    if (ta && ta.available && ta.totalTools > 0) {
      var cls = ta.unusedCount > 0 ? 'zp-vc-apill warn' : 'zp-vc-apill muted';
      var lab = ta.unusedCount > 0
        ? uiTF('caWastePill', { unused: ta.unusedCount, total: ta.totalTools, tok: vialFmtK1(ta.unusedEstTokens) })
        : uiTF('caWasteCleanPill', { total: ta.totalTools });
      pills.push('<button type="button" class="' + cls + '" id="zp-v-audit-waste" data-zp-audit-tab="waste">' + wbEsc(lab) + '</button>');
    } else if (ta && ta.usedOnly && ta.usedOnly.length > 0) {
      pills.push('<button type="button" class="zp-vc-apill muted" id="zp-v-audit-waste" data-zp-audit-tab="waste">' + wbEsc(uiT('caWastePurgedPill')) + '</button>');
    }
    var inj = cb && cb.injectionSummary;
    if (inj && inj.totalCount > 0) {
      pills.push('<button type="button" class="zp-vc-apill" id="zp-v-audit-inj" data-zp-audit-tab="inject">' +
        wbEsc(uiTF('caInjPill', { n: inj.totalCount, g: inj.groupCount, tok: vialFmtK1(inj.estTokens) })) + '</button>');
    }
    var hasAudit = Boolean(
      (ta && ((ta.available && ta.totalTools > 0) || (ta.usedOnly && ta.usedOnly.length > 0))) ||
      (inj && inj.totalCount > 0) ||
      (cb && (cb.sysPromptChars > 0 || cb.toolSchemaChars > 0))
    );
    var hasOmni = Boolean(typeof omniMeta !== 'undefined' && omniMeta && omniMeta.baseUrl);
    if (cb && cb.sessionId && (hasAudit || hasOmni)) {
      pills.push('<button type="button" class="zp-vc-apill" id="zp-v-audit-omni" data-zp-audit-omni="1" title="' +
        wbEsc(uiT('caOpenInspectorTip')) + '">' + wbEsc(uiT('caInspectorPill')) + '</button>');
    }
    return pills.length ? ('<div class="zp-vc-brk-pills">' + pills.join('') + '</div>') : '';
  }

  function vialRenderBreak(r) {
    if (!r || !r.brk) return;
    vialEnsureBrkCss();
    var cb = (typeof ctxBreakData !== 'undefined') ? ctxBreakData : null;
    var segs = vialSegLast;
    var cbFreshOk = Boolean(cb && zpSessionFresh(cb) && cb.total > 0 && segs && segs.ok && segs.buckets && segs.buckets.length);
    vialRenderBreakLastOk = cbFreshOk;

    if (cbFreshOk) {
      var buckets = segs.buckets;
      var segEls = vialEnsureExtraSegs(r, buckets.length);
      var activeEls = [];
      var kinds = [];
      var tipParts = [];
      for (var i = 0; i < segEls.length; i++) {
        var el = segEls[i];
        if (!el) continue;
        if (i < buckets.length) {
          el.style.display = '';
          el.style.width = buckets[i].width.toFixed(2) + '%';
          activeEls.push(el);
          kinds.push(buckets[i].kind);
          tipParts.push(uiT(buckets[i].kind) + ' ' + buckets[i].share.toFixed(1) + '%');
        } else {
          el.style.width = '0%';
          el.style.display = 'none';
          el.classList.remove('unrec');
        }
      }
      r.cbarSegs = activeEls;
      r._segKinds = kinds;
      r.cbar.title = tipParts.join(' · ');
      var pct = ctxData ? ctxPct(ctxData) : 0;
      vialSyncSegTint(r, pct);

      var cols = vialBreakDotColors || vialSegTintColors(pct);
      var rowsHtml = '';
      var leadBucket = buckets[0];
      for (var bi = 0; bi < buckets.length; bi++) {
        var b = buckets[bi];
        if (!b.hatched && (leadBucket.hatched || b.share > leadBucket.share)) leadBucket = b;
        rowsHtml += brkRowHtml(cols[bi] || cols[0], b.hatched, uiT(b.kind), b.share, b.chars, b.estTok);
      }
      var caret = '<span class="zp-vc-brk-caret">▶</span>';
      var sumLab = uiT('brkTitle') + ' · ' + uiT(leadBucket.kind) + ' ' + leadBucket.share.toFixed(1) + '%';
      var pillsHtml = vialAuditPillsHtml(cb);
      var sumHtml = '<div class="zp-vc-brk-sum" role="button" tabindex="0" data-zp-brk-toggle="1">' +
        caret + '<span>' + wbEsc(sumLab) + '</span></div>' +
        '<div class="zp-vc-brk-rows">' + rowsHtml + pillsHtml + '</div>';

      var brkSig = String(cb.sessionId || '') + ':' + String(cb.total) + ':' + buckets.length;
      if (r._brkSig !== brkSig) {
        r._brkSig = brkSig;
        r.brk.classList.remove('open');
      }
      var wasOpen = r.brk.classList.contains('open');
      r.brk.innerHTML = sumHtml;
      r.brk.classList.toggle('open', wasOpen);
      var toggle = r.brk.querySelector('[data-zp-brk-toggle]');
      if (toggle && !toggle._zpBrkWired) {
        toggle._zpBrkWired = true;
        var flipBrk = function (e) {
          e.stopPropagation();
          if (zpStale()) return;
          r.brk.classList.toggle('open');
          if (typeof placeVialPop === 'function') placeVialPop();
        };
        toggle.addEventListener('click', flipBrk);
        toggle.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            flipBrk(e);
          }
        });
      }
      var auditBtns = r.brk.querySelectorAll('[data-zp-audit-tab]');
      for (var ai = 0; ai < auditBtns.length; ai++) {
        (function (btn) {
          btn.addEventListener('click', function (e) {
            e.stopPropagation();
            if (zpStale()) return;
            var tab = btn.getAttribute('data-zp-audit-tab') || 'waste';
            if (typeof ctxAuditCardToggle === 'function') ctxAuditCardToggle(tab);
          });
        })(auditBtns[ai]);
      }
      var omniBtn = r.brk.querySelector('[data-zp-audit-omni]');
      if (omniBtn) {
        omniBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          if (zpStale()) return;
          if (typeof omniOpenContext === 'function') omniOpenContext(cb && cb.sessionId);
        });
      }
    } else {
      r.brk.innerHTML = '';
      r.brk.classList.remove('open');
      r._brkSig = null;
      var segElsOff = vialEnsureExtraSegs(r, 3);
      for (var k = 3; k < segElsOff.length; k++) {
        if (segElsOff[k]) { segElsOff[k].style.width = '0%'; segElsOff[k].style.display = 'none'; }
      }
      r.cbarSegs = [r.segCache, r.segFresh, r.segOut];
      r._segKinds = ['brkMessages', 'brkSystemTools', 'brkMcpTools'];
    }
    if (typeof ctxAuditRefreshIfOpen === 'function') ctxAuditRefreshIfOpen();
  }
  /* ---- vial popover quota refresh (manual ↻ + open-time access pull) -----
   * docs/design-quota-manual-refresh.md: the daemon's 5-min poll is the only
   * background refresh, so a just-redeemed reset card can read stale in the
   * popover. Two thin POSTs to the local gateway fix that without a new data
   * channel:
   *   • `force`  — the header ↻ click. 5 s throttle, 15 s failure cooldown,
   *     spinner while in flight, then the daemon's `disposition` decides the
   *     feedback: ✓ only for a round that landed, amber ↻ for a partial one.
   *   • `access` — fired once when the popover opens. The daemon answers
   *     `fresh` inside its 60 s window, so reopening the popover cannot
   *     hammer the upstream endpoints.
   * The daemon refreshes the remote quota + reset cards, then pushes a fresh
   * setData; the existing render path (vialRefreshOpenPop) repaints the open
   * card — zero new data plumbing. Local SQLite metrics are NOT refetched.
   *
   * State lives in classes (no data-zp-* attributes → no ratchet symmetry
   * work); colors reuse existing --color-* vars so the color ratchet holds.
   * Silent no-op when the gateway meta has not arrived yet or the feature is
   * switched off in config.json / the daemon is paused. */

  var VIAL_REF_THROTTLE_MS = 5000;       // manual: min gap between accepted clicks
  var VIAL_REF_FAIL_COOLDOWN_MS = 15000; // any failure: no retry before this
  var VIAL_REF_OK_FLASH_MS = 1000;       // ✓ visible for one second
  var vialRefBusy = false;               // manual request in flight (spinner)
  var vialRefFlash = null;               // { until, kind: done | cached } — ✓ only follows a click
  var vialRefCool = null;                // { until, kind: failed | partial } — retry is refused
  var vialRefLastManualAt = 0;
  var vialRefTimer = 0;
  zpAddDisposer(function () { if (vialRefTimer) { clearTimeout(vialRefTimer); vialRefTimer = 0; } });

  /* config switch (`quotaRefresh`) and paused flag come from the daemon's
   * config snapshot via spCfgGet (19c); optimistic local values make the
   * settings toggle land instantly. Absent snapshot → default on. */
  function vialRefEnabled() {
    try {
      if (typeof spCfgGet === 'function') {
        if (spCfgGet('quotaRefresh') === 'off') return false;
        if (spCfgGet('paused') === true) return false;
      }
    } catch (e) {}
    return true;
  }

  function vialRefreshApplyBtn(btn, hideBtn) {
    if (!btn) return;
    btn.hidden = Boolean(hideBtn);
    var now = Date.now();
    var kind = (vialRefFlash && now < vialRefFlash.until) ? vialRefFlash.kind : '';
    var cool = (vialRefCool && now < vialRefCool.until) ? vialRefCool.kind : '';
    var ok = !vialRefBusy && (kind === 'done' || kind === 'cached');
    var fail = !vialRefBusy && !ok && cool !== '';
    btn.classList.toggle('loading', vialRefBusy);
    btn.classList.toggle('ok', ok);
    btn.classList.toggle('fail', fail);
    btn.textContent = ok ? '✓' : '↻';
    btn.title = vialRefBusy ? uiT('vialQuotaRefreshBusy')
      : kind === 'cached' ? uiT('vialQuotaRefreshCached')
        : ok ? uiT('vialQuotaRefreshDone')
          : cool === 'partial' ? uiT('vialQuotaRefreshPartialWait')
            : cool === 'failed' ? uiT('vialQuotaRefreshFail')
              : uiT('vialQuotaRefreshTip');
  }

  function vialRefreshSyncBtn() {
    var enabled = vialRefEnabled();
    var nonPlan = (typeof vialIsNonPlan === 'function') && vialIsNonPlan(ctxData);
    var pop = document.getElementById('zprism-vial-pop');
    var btn = pop && pop._zpvc && pop._zpvc.rebtn;
    vialRefreshApplyBtn(btn, !enabled || nonPlan);
    var bgBtn = document.getElementById('zp-bgq-refresh');
    vialRefreshApplyBtn(bgBtn, !enabled);
  }

  /* re-sync the button when a flash/cooldown expires (no polling ticker) */
  function vialRefSchedule(ms) {
    if (vialRefTimer) { clearTimeout(vialRefTimer); vialRefTimer = 0; }
    if (!(ms > 0)) return;
    vialRefTimer = setTimeout(function () {
      vialRefTimer = 0;
      if (zpStale()) return;
      vialRefreshSyncBtn();
    }, ms);
  }

  function vialQuotaRefresh(mode, manual) {
    if (!vialRefEnabled()) return;
    var m = omniMeta; // { baseUrl, token } pushed by the daemon (11-omni)
    if (!m || !m.baseUrl || !m.token) return; // gateway not ready: silent skip
    var now = Date.now();
    if (vialRefBusy) return;
    if (vialRefCool && now < vialRefCool.until) return;
    if (manual) {
      if (now - vialRefLastManualAt < VIAL_REF_THROTTLE_MS) return;
      vialRefLastManualAt = now;
      vialRefBusy = true;
      vialRefFlash = null;
      vialRefreshSyncBtn();
    }
    /* `ok` means the protocol ran; only `disposition` says what landed. ✓ is
     * reserved for a round that actually refreshed (or a snapshot the daemon
     * proves is already current, worded differently) and only follows a click;
     * a partial round gets the amber ↻ plus the same cooldown whoever asked
     * for it, so a blocked button never looks idle; `inflight` / `paused` /
     * `off` / a missing disposition prove nothing — stay neutral. */
    var settle = function (serverOk, j) {
      if (zpStale()) return;
      if (manual) vialRefBusy = false;
      var disp = null;
      if (serverOk && j) {
        disp = typeof j.disposition === 'string' ? j.disposition
          : (j.refreshed === true ? 'completed' : null);
      }
      if (disp === 'completed' || disp === 'cached') {
        /* a healthy round retires the amber even on a background pull, so ↻
         * never keeps blaming a source that just answered */
        vialRefCool = null;
        if (manual) {
          vialRefFlash = {
            until: Date.now() + VIAL_REF_OK_FLASH_MS,
            kind: disp === 'cached' ? 'cached' : 'done',
          };
        }
        vialRefreshSyncBtn();
        if (manual) vialRefSchedule(VIAL_REF_OK_FLASH_MS + 30);
        return;
      }
      if (disp === 'partial') {
        vialRefCool = { until: Date.now() + VIAL_REF_FAIL_COOLDOWN_MS, kind: 'partial' };
        if (manual) vialRefFlash = null;
        vialRefreshSyncBtn();
        vialRefSchedule(VIAL_REF_FAIL_COOLDOWN_MS + 30);
        return;
      }
      if (serverOk && disp !== 'failed') {
        /* `ok:true` with `inflight`/`paused`/`off`/no disposition proves
         * nothing about acquisition — stay neutral. `failed` is the opposite:
         * the protocol ran and every source missed, so it takes the same
         * failure feedback and cooldown a dead socket gets. */
        if (manual) {
          vialRefFlash = null;
          vialRefreshSyncBtn();
        }
        return;
      }
      vialRefCool = { until: Date.now() + VIAL_REF_FAIL_COOLDOWN_MS, kind: 'failed' };
      if (manual) vialRefFlash = null;
      vialRefreshSyncBtn();
      vialRefSchedule(VIAL_REF_FAIL_COOLDOWN_MS + 30);
    };
    try {
      fetch(m.baseUrl + '/quota-refresh', {
        method: 'POST',
        headers: { 'X-ZPrism-Token': m.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: mode }),
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(20000) : undefined,
      }).then(function (r) {
        return r.json().catch(function () { return null; });
      }).then(function (j) {
        settle(Boolean(j && j.ok === true), j);
      }).catch(function () { settle(false, null); });
    } catch (e) {
      settle(false);
    }
  }
  /* ---- third-party provider adaptation & floating background quota card ---
   * B+ fusion (Placement 1): when the active session runs on a non-plan
   * provider (third-party gateway / custom provider / direct API key), the
   * vial popover switches its bottom section to [provider · badge] +
   * [trend | provider] tabs so BigModel Coding Plan meters never mislead the
   * user. If the host still has BigModel/Z.ai Coding Plan quota snapshots in
   * the background, a compact low-weight footer trigger sits at the bottom of
   * the popover and opens #zprism-bgquota-card on hover (160ms) or click —
   * matching #zprism-subagent-card (08d) visually and closing mutually with it.
   *
   * Key invariants:
   *   • Pure declarations at top level (document-start safe).
   *   • Listeners & timers registered via zpAddListener / zpAddDisposer.
   *   • Zero bare color literals outside var(--*, fallback) (color ratchet).
   *   • Symmetric cleanup in 01-core-runtime.js & daemon.mjs UNMOUNT_SNIPPET. */

  var BGQ_STATE = { hoverTimer: 0, closeTimer: 0, pinned: false, wired: false };

  var BGQ_CSS =
    /* provider badges + note + footer trigger inside #zprism-vial-pop */
    '#zprism-vial-pop .zp-vc-mval{display:inline-flex;align-items:center;justify-content:flex-end;gap:5px;min-width:0}' +
    '#zprism-vial-pop .zp-vc-mname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-vial-pop .zp-prov-tag{flex:none;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;line-height:1.4;' +
    'color:var(--color-info,#60a5fa);' +
    'background:color-mix(in srgb,var(--color-info,#60a5fa) 14%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-info,#60a5fa) 36%,transparent)}' +
    '#zprism-vial-pop .zp-prov-tag.apikey{color:var(--color-warning,#f59e0b);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 14%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent)}' +
    '#zprism-vial-pop .zp-vc-badge.muted{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 74%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 18%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent)}' +
    '#zprism-vial-pop .zp-vc-pnote{margin-top:4px;padding:7px 9px;border-radius:8px;font-size:11px;line-height:1.45;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 66%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 9%,transparent)}' +
    '#zprism-vial-pop .zp-vc-bgslot{display:none;margin-top:10px;padding-top:9px;' +
    'border-top:1px dashed color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}' +
    '#zprism-vial-pop .zp-vc-bgslot.on{display:block}' +
    '#zprism-vial-pop .zp-bg-trig{all:unset;box-sizing:border-box;width:100%;display:flex;align-items:center;gap:6px;' +
    'padding:5px 9px;border-radius:8px;cursor:pointer;font-size:11px;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 64%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 9%,transparent);' +
    'transition:background .15s ease,border-color .15s ease,color .15s ease}' +
    '#zprism-vial-pop .zp-bg-trig:hover,#zprism-vial-pop .zp-bg-trig.open{color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 9%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 42%,transparent)}' +
    '#zprism-vial-pop .zp-bg-trig .caret{font-size:9px;opacity:.75;transition:transform .15s ease,color .15s ease}' +
    '#zprism-vial-pop .zp-bg-trig:hover .caret,#zprism-vial-pop .zp-bg-trig.open .caret{color:var(--color-brand,#2dd4bf);transform:translateX(2px)}' +
    '#zprism-vial-pop .zp-bg-trig .sum{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-vial-pop .zp-bg-trig .hint{margin-left:auto;flex:none;font-size:10px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 44%,transparent)}' +
    '#zprism-vial-pop .zp-bg-trig.open .hint{color:var(--color-brand,#2dd4bf)}' +
    /* floating background quota card (mirrors #zprism-subagent-card glass shell) */
    '#zprism-bgquota-card{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;' +
    'width:min(352px,calc(100vw - 20px));padding:11px 13px 12px;border-radius:12px;' +
    'font:11.5px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'font-variant-numeric:tabular-nums;color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);' +
    'box-shadow:var(--zp-pop-shadow,0 18px 48px rgba(0,0,0,.48));' +
    'backdrop-filter:blur(18px) saturate(1.2);-webkit-backdrop-filter:blur(18px) saturate(1.2);' +
    'user-select:none;-webkit-user-select:none}' +
    '#zprism-bgquota-card.open{display:grid;gap:8px}' +
    '#zprism-bgquota-card .zp-bq-head{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
    '#zprism-bgquota-card .zp-bq-tgrp{display:inline-flex;align-items:center;gap:7px;min-width:0}' +
    '#zprism-bgquota-card .zp-bq-title{font-size:10px;font-weight:800;letter-spacing:.1em;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 58%,transparent)}' +
    '#zprism-bgquota-card .zp-bq-acts{display:inline-flex;align-items:center;gap:5px;flex:none}' +
    '#zprism-bgquota-card .zp-bq-btn{all:unset;box-sizing:border-box;width:23px;height:23px;border-radius:999px;' +
    'display:inline-flex;align-items:center;justify-content:center;cursor:pointer;font-size:12px;line-height:1;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-bgquota-card .zp-bq-btn:hover{color:var(--color-foreground,#e5e5e5);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 50%,transparent)}' +
    '#zprism-bgquota-card .zp-bq-btn[hidden]{display:none}' +
    '#zprism-bgquota-card .zp-bq-btn.loading{animation:zp-vc-spin .9s linear infinite;pointer-events:none;opacity:.7}' +
    '#zprism-bgquota-card .zp-bq-btn.ok{color:var(--color-success,#22c55e);' +
    'border-color:color-mix(in srgb,var(--color-success,#22c55e) 45%,transparent)}' +
    '#zprism-bgquota-card .zp-bq-btn.fail{color:var(--color-warning,#f59e0b);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 45%,transparent)}' +
    '#zprism-bgquota-card .zp-bq-sub{font-size:11px;padding-bottom:6px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 58%,transparent);' +
    'border-bottom:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 9%,transparent)}' +
    '#zprism-bgquota-card .zp-bq-sub b{color:var(--color-foreground,#e5e5e5);font-weight:600}' +
    '#zprism-bgquota-card .zp-vc-badge{padding:1px 7px;border-radius:999px;font-size:10px;font-weight:700;' +
    'color:var(--color-success,#22c55e);border:1px solid color-mix(in srgb,var(--color-success,#22c55e) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-success,#22c55e) 13%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-badge.mid{color:var(--color-warning,#f59e0b);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 13%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-badge.bad{color:var(--color-destructive,#ef4444);' +
    'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 13%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-quota{display:grid;gap:9px}' +
    '#zprism-bgquota-card .zp-vc-qrow{display:grid;grid-template-columns:78px minmax(0,1fr) auto;align-items:center;gap:9px}' +
    '#zprism-bgquota-card .zp-vc-qlab{font-size:11.5px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);' +
    'white-space:nowrap;display:inline-flex;align-items:center;gap:4px}' +
    '#zprism-bgquota-card .zp-reset-pill{display:inline-flex;align-items:center;gap:2px;padding:0 5px;border-radius:999px;' +
    'font-size:9.5px;line-height:1.45;font-weight:700;color:var(--color-brand,#2dd4bf);cursor:default;' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 14%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 34%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-qbar{height:6px;border-radius:3px;overflow:hidden;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 11%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-qfill{height:100%;border-radius:3px;transition:width .4s ease;' +
    'background:linear-gradient(90deg,color-mix(in srgb,var(--color-brand,#2dd4bf) 74%,var(--color-background,#0a0a0a)) 0%,' +
    'var(--color-brand,#2dd4bf) 60%,color-mix(in srgb,var(--color-brand,#2dd4bf) 76%,var(--color-foreground,#e5e5e5)) 100%)}' +
    '#zprism-bgquota-card .zp-vc-qval{font-size:11.5px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}' +
    '#zprism-bgquota-card .zp-vc-qval .treset{font-weight:500;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-qfc{grid-column:2 / -1;margin-top:-3px;font-size:10.5px;line-height:1.35;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-qfc.warn{color:var(--color-warning,#f59e0b)}' +
    '#zprism-bgquota-card .zp-vc-qfc.bad{color:var(--color-destructive,#ef4444);font-weight:600}' +
    '#zprism-bgquota-card .zp-qcred{flex:none;width:5px;height:5px;border-radius:50%;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
    '#zprism-bgquota-card .zp-qcred[data-zp-qcred="stale"]{background:var(--color-warning,#f59e0b)}' +
    '#zprism-bgquota-card .zp-qcred[data-zp-qcred="invalid"]{background:var(--color-destructive,#ef4444)}' +
    '#zprism-bgquota-card .zp-vc-qcred{grid-column:2 / -1;margin-top:-3px;font-size:10.5px;line-height:1.35;' +
    'min-width:0;overflow-wrap:anywhere;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-qcred[data-zp-qcred="stale"]{color:var(--color-warning,#f59e0b)}' +
    '#zprism-bgquota-card .zp-vc-qcred[data-zp-qcred="invalid"]{color:var(--color-destructive,#ef4444);font-weight:600}' +
    '#zprism-bgquota-card .zp-bq-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:7px;' +
    'border-top:1px dashed color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent);font-size:10.5px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 52%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-link{all:unset;cursor:pointer;font-size:11px;font-weight:600;color:var(--color-brand,#2dd4bf)}' +
    '#zprism-bgquota-card .zp-vc-link:hover{text-decoration:underline}' +
    '@media (max-width:440px){#zprism-bgquota-card{width:calc(100vw - 20px);padding:10px 11px}}';

  function vialIsNonPlan(c) {
    return Boolean(c && (c.providerKind === 'third' || c.providerKind === 'apikey'));
  }

  /* Plan-tier label for the popover's bottom header. Paid and off-peak tiers
   * keep the historical wording; the start plan is named after the host's own
   * connection-mode label. */
  function vialPlanLabel(c) {
    return c && c.planKind === 'start-plan' ? uiT('planNameStart') : 'Coding Plan';
  }

  function vialProviderLabel(c) {
    if (!c) return '';
    if (c.providerName) return String(c.providerName);
    if (c.providerId) return String(c.providerId).replace(/^(?:account|builtin):/i, '');
    return uiT('provBadgeThird');
  }

  function vialModelRowHtml(c, eff) {
    var effSuffix = (eff && eff.label) ? (' <small>· ' + wbEsc(eff.label) + '</small>') : '';
    if (vialIsNonPlan(c)) {
      var pName = vialProviderLabel(c);
      var tagCls = c.providerKind === 'apikey' ? 'zp-prov-tag apikey' : 'zp-prov-tag';
      var fullModel = (c && c.model) ? String(c.model) : (eff && eff.model ? eff.model : '–');
      return '<span class="' + tagCls + '" data-zp-prov-tag="' + wbEsc(c.providerKind) + '">' + wbEsc(pName) + '</span>' +
        '<span class="zp-vc-mname" title="' + wbEsc(fullModel) + '">' + wbEsc(fullModel) + '</span>' + effSuffix;
    }
    var modelName = (c && c.model) ? String(c.model).replace(/^.*\//, '') : (eff && eff.model ? eff.model : '–');
    return '<span class="zp-vc-mname" title="' + wbEsc(modelName) + '">' + wbEsc(modelName) + '</span>' + effSuffix;
  }

  /* shared quota-row builder reused by both #zprism-vial-pop (plan mode) and
   * #zprism-bgquota-card (floating card on third-party/apikey sessions) */
  function vialQuotaForecastHtml(fc) {
    if (!fc || !fc.status || fc.status === 'reset') return '';
    var cls = 'zp-vc-qfc';
    var txt = '';
    if (fc.status === 'exhaust') {
      cls += ' bad';
      txt = uiT('quotaFcExhaustPrefix') + fmtDurHuman(fc.exhaustInMs) + uiT('quotaFcExhaustSuffix');
    } else if (fc.status === 'tight' || fc.status === 'ok') {
      if (fc.status === 'tight') cls += ' warn';
      txt = uiT('quotaFcPacePrefix') + Math.round(Number(fc.projectedUsedPct) || 0) + uiT('quotaFcPaceSuffix');
    } else if (fc.status === 'idle') {
      txt = uiT('quotaFcIdle');
    } else {
      return '';
    }
    return '<div class="' + cls + '" data-zp-forecast="' + wbEsc(fc.status) + '">' + wbEsc(txt) + '</div>';
  }

  /* Detail-surface credibility line: the persistent layers only carry the dot,
   * the vial popover explains the same state in words (and states the last good
   * collection even when nothing is wrong). */
  function vialQuotaCredLineHtml(item) {
    if (!item) return '';
    var c = zpQuotaCred(item);
    var level = c.level;
    var text = c.tip;
    if (!level) {
      if (item.freshness !== 'fresh') return '';
      level = 'fresh';
      text = uiTF('qCredTipFresh', { t: fmtExpire(item.acquiredAt) });
    }
    return '<div class="zp-vc-qcred" data-zp-qcred="' + level + '">' + wbEsc(text) + '</div>';
  }

  function vialBuildQuotaRows(q, rst, idPrefix, credDetail) {
    var worstUsed = 0;
    var anyExhaust = false;
    var rows = [];
    var isRem = quotaMode === 'remaining';
    var pref = idPrefix || 'zp-vc-reset';
    function pushRow(labelHtml, item, kind) {
      if (!item) return;
      var st = quotaStats(item.used, item.limit);
      if (kind !== 'mcp' && st.usedPct > worstUsed) worstUsed = st.usedPct;
      if (item.forecast && item.forecast.status === 'exhaust') anyExhaust = true;
      var barPct = isRem ? st.remPct : st.usedPct;
      var resetStr = vialFmtShortReset(item.refreshAt || item.resetAt || null);
      var cred = zpQuotaCred(item);
      var title = (isRem ? uiT('quotaRowRemTitle') : uiT('quotaRowUsedTitle')) +
        ' · ' + fmt(isRem ? st.rem : st.used) + '/' + fmt(st.limit);
      if (cred.level) title += ' · ' + cred.tip;
      rows.push(
        '<div class="zp-vc-qrow" title="' + wbEsc(title) + '">' +
          '<span class="zp-vc-qlab">' + labelHtml + zpQuotaCredHtml(item) + '</span>' +
          '<div class="zp-vc-qbar"><div class="zp-vc-qfill" style="width:' + barPct + '%"></div></div>' +
          '<span class="zp-vc-qval">' + barPct + '%' + (resetStr ? ' <span class="treset">· ' + wbEsc(resetStr) + '</span>' : '') + '</span>' +
          vialQuotaForecastHtml(item.forecast) +
          (credDetail ? vialQuotaCredLineHtml(item) : '') +
        '</div>'
      );
    }
    if (q) {
      var pill5h = (rst && rst.fiveHour > 0)
        ? resetPillHtml(rst.fiveHour, rst.fiveHourNearestExpireAt != null ? rst.fiveHourNearestExpireAt : rst.nearestExpireAt, pref + '-5h', '5h')
        : '';
      var pillWeek = (rst && rst.weekly > 0)
        ? resetPillHtml(rst.weekly, rst.weeklyNearestExpireAt != null ? rst.weeklyNearestExpireAt : rst.nearestExpireAt, pref + '-week', 'week')
        : '';
      pushRow(uiT('row5h') + pill5h, q.fiveHour, '5h');
      pushRow(uiT('rowWeek') + pillWeek, q.weekly, 'week');
      pushRow(uiT('rowMcp'), q.mcp, 'mcp');
    }
    return { html: rows.join(''), count: rows.length, worstUsed: worstUsed, anyExhaust: anyExhaust };
  }

  function vialProviderTabHtml(c) {
    if (!c) return '<div class="zp-vc-nodata">' + uiT('noData') + '</div>';
    var pName = vialProviderLabel(c);
    var rows = [];
    rows.push('<div class="zp-vc-trow"><span>' + wbEsc(uiT('provRowProvider')) + '</span><span class="zp-val">' + wbEsc(pName) + '</span></div>');
    if (c.protocol) {
      rows.push('<div class="zp-vc-trow"><span>' + wbEsc(uiT('provRowProtocol')) + '</span><span class="zp-val">' + wbEsc(c.protocol) + '</span></div>');
    }
    if (c.capacity > 0) {
      var srcKey = c.capacitySource === 'config' ? 'provCapConfig'
        : c.capacitySource === 'override' ? 'provCapOverride'
          : 'provCapDefault';
      rows.push('<div class="zp-vc-trow"><span>' + wbEsc(uiT('provRowCap')) + '</span><span class="zp-val">' +
        wbEsc(vialFmtK1(c.capacity) + ' · ' + uiT(srcKey)) + '</span></div>');
    }
    if (c.sessionUsage && c.sessionUsage.turns > 0) {
      var su = c.sessionUsage;
      var sVal = uiT('inTok') + fmt(su.tokensIn) + ' · ' + uiT('outTok') + fmt(su.tokensOut);
      rows.push('<div class="zp-vc-trow"><span>' + wbEsc(uiT('provRowSession')) + '</span><span class="zp-val">' + wbEsc(sVal) + '</span></div>');
    }
    rows.push('<div class="zp-vc-pnote">' + wbEsc(uiT('provNoPlanNotePrefix')) + '<b>' + wbEsc(pName) + '</b>' + wbEsc(uiT('provNoPlanNoteSuffix')) + '</div>');
    return rows.join('');
  }

  function bgqStyleEnsure() {
    if (!document.getElementById('zprism-bgquota-style')) {
      var st = document.createElement('style');
      st.id = 'zprism-bgquota-style';
      st.textContent = BGQ_CSS;
      document.documentElement.appendChild(st);
    }
  }

  function bgqCardEnsure() {
    bgqStyleEnsure();
    var card = document.getElementById('zprism-bgquota-card');
    if (!card) {
      card = document.createElement('div');
      card.id = 'zprism-bgquota-card';
      document.documentElement.appendChild(card);
    }
    if (!BGQ_STATE.wired) {
      BGQ_STATE.wired = true;
      zpAddListener(document, 'pointerdown', function (e) {
        var el = document.getElementById('zprism-bgquota-card');
        if (!el || !el.classList.contains('open')) return;
        if (el.contains(e.target)) return;
        var trig = document.getElementById('zp-bgq-trigger');
        if (trig && trig.contains(e.target)) return;
        bgqCardClose();
      }, true);
      zpAddListener(window, 'resize', function () {
        var el = document.getElementById('zprism-bgquota-card');
        if (!el || !el.classList.contains('open')) return;
        var trig = document.getElementById('zp-bgq-trigger');
        if (trig) bgqCardPlace(trig);
      });
      zpAddDisposer(function () {
        if (BGQ_STATE.hoverTimer) { clearTimeout(BGQ_STATE.hoverTimer); BGQ_STATE.hoverTimer = 0; }
        if (BGQ_STATE.closeTimer) { clearTimeout(BGQ_STATE.closeTimer); BGQ_STATE.closeTimer = 0; }
        BGQ_STATE.pinned = false;
        BGQ_STATE.wired = false;
      });
    }
    return card;
  }

  function bgqCancelTimers() {
    if (BGQ_STATE.hoverTimer) { clearTimeout(BGQ_STATE.hoverTimer); BGQ_STATE.hoverTimer = 0; }
    if (BGQ_STATE.closeTimer) { clearTimeout(BGQ_STATE.closeTimer); BGQ_STATE.closeTimer = 0; }
  }

  function bgqScheduleClose() {
    if (BGQ_STATE.pinned) return;
    if (BGQ_STATE.closeTimer) clearTimeout(BGQ_STATE.closeTimer);
    BGQ_STATE.closeTimer = setTimeout(function () {
      BGQ_STATE.closeTimer = 0;
      if (!zpStale() && !BGQ_STATE.pinned) bgqCardClose();
    }, 220);
  }

  function bgqHasQuota(q) {
    return Boolean(q && (q.fiveHour || q.weekly || q.mcp));
  }

  function bgqTriggerSummary(q) {
    if (!q) return '';
    var isRem = quotaMode === 'remaining';
    var parts = [uiT('bgqTriggerPrefix')];
    /* a disowned pool has no current percentage: the chip shows a dash rather
     * than a number the data plane no longer stands behind */
    if (q.fiveHour) {
      var s5 = quotaStats(q.fiveHour.used, q.fiveHour.limit);
      parts.push('5h ' + (zpQuotaUsable(q.fiveHour) ? (isRem ? s5.remPct : s5.usedPct) + '%' : '–'));
    }
    if (q.weekly) {
      var sw = quotaStats(q.weekly.used, q.weekly.limit);
      parts.push((uiLang === 'zh' ? '周 ' : 'wk ') + (zpQuotaUsable(q.weekly) ? (isRem ? sw.remPct : sw.usedPct) + '%' : '–'));
    }
    return parts.join(' · ');
  }

  function bgqSyncTriggerState() {
    var trig = document.getElementById('zp-bgq-trigger');
    if (!trig) return;
    var card = document.getElementById('zprism-bgquota-card');
    var isOpen = Boolean(card && card.classList.contains('open'));
    trig.classList.toggle('open', isOpen);
    var hint = trig.querySelector('.hint');
    if (hint) hint.textContent = isOpen ? uiT('bgqTriggerOpen') : uiT('bgqTriggerHint');
  }

  function bgqRenderTriggerSlot(slotEl, c, q) {
    if (!slotEl) return;
    bgqStyleEnsure();
    if (!vialIsNonPlan(c) || !bgqHasQuota(q)) {
      slotEl.classList.remove('on');
      slotEl.innerHTML = '';
      bgqCardClose();
      return;
    }
    var card = document.getElementById('zprism-bgquota-card');
    var isOpen = Boolean(card && card.classList.contains('open'));
    slotEl.classList.add('on');
    slotEl.innerHTML =
      '<button type="button" class="zp-bg-trig' + (isOpen ? ' open' : '') + '" id="zp-bgq-trigger">' +
        '<span class="caret">▶</span>' +
        '<span class="sum">' + wbEsc(bgqTriggerSummary(q)) + '</span>' +
        '<span class="hint">' + wbEsc(isOpen ? uiT('bgqTriggerOpen') : uiT('bgqTriggerHint')) + '</span>' +
      '</button>';
    var trig = slotEl.querySelector('#zp-bgq-trigger');
    if (!trig) return;
    trig.addEventListener('mouseenter', function () {
      if (zpStale()) return;
      bgqCancelTimers();
      var el = document.getElementById('zprism-bgquota-card');
      if (el && el.classList.contains('open')) return;
      BGQ_STATE.hoverTimer = setTimeout(function () {
        BGQ_STATE.hoverTimer = 0;
        if (!zpStale()) bgqCardOpen(trig, false);
      }, 160);
    });
    trig.addEventListener('mouseleave', function () {
      if (zpStale()) return;
      if (BGQ_STATE.hoverTimer) { clearTimeout(BGQ_STATE.hoverTimer); BGQ_STATE.hoverTimer = 0; }
      bgqScheduleClose();
    });
    trig.addEventListener('click', function (e) {
      if (zpStale()) return;
      e.stopPropagation();
      bgqCancelTimers();
      var el = document.getElementById('zprism-bgquota-card');
      if (el && el.classList.contains('open') && BGQ_STATE.pinned) {
        bgqCardClose();
      } else {
        bgqCardOpen(trig, true);
      }
    });
  }

  function bgqCardRender() {
    var card = bgqCardEnsure();
    var d = (__zpApi && __zpApi.data) ? __zpApi.data : null;
    var q = (d && d.quota) ? d.quota : null;
    var rst = (d && 'reset' in d) ? d.reset : resetData;
    if (!vialIsNonPlan(ctxData) || !bgqHasQuota(q)) {
      bgqCardClose();
      return false;
    }
    var built = vialBuildQuotaRows(q, rst, 'zp-bq-reset');
    if (!built.count) {
      bgqCardClose();
      return false;
    }
    var badgeCls = 'zp-vc-badge';
    var badgeTxt = uiT('vialBadgeOk');
    if (built.anyExhaust || built.worstUsed >= 85) { badgeCls += ' bad'; badgeTxt = uiT('vialBadgeBad'); }
    else if (built.worstUsed >= 60) { badgeCls += ' mid'; badgeTxt = uiT('vialBadgeMid'); }
    var pName = vialProviderLabel(ctxData);
    var syncTxt = '';
    if (__zpApi && __zpApi.dataAt) {
      var s = Math.max(0, Math.round((Date.now() - __zpApi.dataAt) / 1000));
      syncTxt = s < 10 ? uiT('syncNow') : (uiT('syncAgoPrefix') + s + uiT('syncAgoSuffix'));
    }
    card.innerHTML =
      '<div class="zp-bq-head">' +
        '<span class="zp-bq-tgrp">' +
          '<span class="zp-bq-title">' + wbEsc(uiT('bgqCardTitle')) + '</span>' +
          '<span class="' + badgeCls + '">' + wbEsc(badgeTxt) + '</span>' +
        '</span>' +
        '<span class="zp-bq-acts">' +
          '<button type="button" class="zp-bq-btn" id="zp-bgq-refresh">↻</button>' +
          '<button type="button" class="zp-bq-btn" id="zp-bgq-close" title="' + wbEsc(uiT('bgqCloseTip')) + '">×</button>' +
        '</span>' +
      '</div>' +
      '<div class="zp-bq-sub">' + wbEsc(uiT('bgqCardNotePrefix')) + '<b>' + wbEsc(pName) + '</b>' + wbEsc(uiT('bgqCardNoteSuffix')) + '</div>' +
      '<div class="zp-vc-quota">' + built.html + '</div>' +
      '<div class="zp-bq-foot">' +
        '<span>' + wbEsc(syncTxt) + '</span>' +
        '<button type="button" class="zp-vc-link" id="zp-bgq-usage">' + wbEsc(uiT('vialUsageLink')) + '</button>' +
      '</div>';

    if (typeof vialRefreshSyncBtn === 'function') vialRefreshSyncBtn();
    var refBtn = card.querySelector('#zp-bgq-refresh');
    if (refBtn) {
      refBtn.addEventListener('click', function (e) {
        if (zpStale()) return;
        e.stopPropagation();
        if (typeof vialQuotaRefresh === 'function') vialQuotaRefresh('force', true);
      });
    }
    var clsBtn = card.querySelector('#zp-bgq-close');
    if (clsBtn) {
      clsBtn.addEventListener('click', function (e) {
        if (zpStale()) return;
        e.stopPropagation();
        bgqCardClose();
      });
    }
    var useBtn = card.querySelector('#zp-bgq-usage');
    if (useBtn) {
      useBtn.addEventListener('click', function (e) {
        if (zpStale()) return;
        e.stopPropagation();
        if (window.__zprism && window.__zprism.openUsage) window.__zprism.openUsage();
      });
    }
    /* keep open when pointer crosses from trigger onto the floating card */
    card.onmouseenter = function () { if (!zpStale()) bgqCancelTimers(); };
    card.onmouseleave = function () { if (!zpStale()) bgqScheduleClose(); };
    /* reset-card pill hover inside the floating quota card */
    var qBox = card.querySelector('.zp-vc-quota');
    if (qBox) {
      qBox.addEventListener('mouseover', function (e) {
        if (zpStale()) return;
        var pill = e.target && e.target.closest ? e.target.closest('.zp-reset-pill') : null;
        if (pill) { if (pill !== resetTipPill) showResetTip(pill); }
        else if (resetTipPill && qBox.contains(resetTipPill)) hideResetTip();
      });
      qBox.addEventListener('mouseleave', function () {
        if (!zpStale() && resetTipPill && qBox.contains(resetTipPill)) hideResetTip();
      });
    }
    return true;
  }

  function bgqCardPlace(anchorEl) {
    var card = document.getElementById('zprism-bgquota-card');
    if (!card || !anchorEl) return;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var cw = card.offsetWidth || Math.min(352, vw - 20);
    var ch = card.offsetHeight || 220;
    var pop = document.getElementById('zprism-vial-pop');
    var pr = (pop && pop.style.display === 'block') ? pop.getBoundingClientRect() : null;
    var ar = anchorEl.getBoundingClientRect();
    var x, y;
    /* prefer beside the main popover (right, then left) so neither card covers
     * the other; fall back to aligned-right below/above the trigger on narrow viewports */
    if (pr && pr.right + 12 + cw <= vw - 10) {
      x = pr.right + 12;
      y = Math.max(10, Math.min(pr.bottom - ch, vh - ch - 10));
    } else if (pr && pr.left - 12 - cw >= 10) {
      x = pr.left - 12 - cw;
      y = Math.max(10, Math.min(pr.bottom - ch, vh - ch - 10));
    } else {
      x = Math.max(10, Math.min(ar.right - cw, vw - cw - 10));
      y = ar.bottom + 10;
      if (y + ch > vh - 10) y = Math.max(10, ar.top - ch - 10);
    }
    card.style.left = Math.round(x) + 'px';
    card.style.top = Math.round(y) + 'px';
  }

  function bgqCardOpen(anchorEl, pinned) {
    if (typeof subCardClose === 'function') subCardClose(); // mutually exclusive with 08d
    BGQ_STATE.pinned = Boolean(pinned);
    if (!bgqCardRender()) return;
    var card = document.getElementById('zprism-bgquota-card');
    if (!card) return;
    zpFloatRaise(card);   // v0.21.3: raise above any same-tier floater created after the last open
    card.classList.add('open');
    bgqSyncTriggerState();
    if (anchorEl) bgqCardPlace(anchorEl);
    if (typeof vialQuotaRefresh === 'function') vialQuotaRefresh('access', false);
  }

  function bgqCardClose() {
    bgqCancelTimers();
    BGQ_STATE.pinned = false;
    var card = document.getElementById('zprism-bgquota-card');
    if (card) {
      if (resetTipPill && card.contains(resetTipPill)) hideResetTip();
      card.classList.remove('open');
    }
    bgqSyncTriggerState();
  }

  function bgqCardRefreshIfOpen() {
    var card = document.getElementById('zprism-bgquota-card');
    if (!card || !card.classList.contains('open')) return;
    if (bgqCardRender()) {
      var trig = document.getElementById('zp-bgq-trigger');
      if (trig) bgqCardPlace(trig);
    }
  }
  /* ---- 08h-cache-tab: vial-pop cache page (v0.20.0) ----------------------
   * Third popover tab (quota/trend/cache): anomaly cliff cards (red) +
   * model re-warm cards (green), cumulative/last/floor hit rows, and a
   * fixed-axis (0-100%) hit sparkline. Data: speedData.recent[].hit +
   * speedData.cacheEvents (data.mjs detectCacheEvents), cumulative hit
   * reads ctxData.sessionUsage (querySessionTotals). The telemetry-row
   * anomaly badge routes here via vialOpenCacheTab(). Split from 08b to
   * hold the 1200-line module ratchet.
   *
   * Styles: appended once into #zprism-vial-style (the skeleton style tag
   * 08b owns) on first cache-tab render. They must NOT be bare string
   * expressions here — a trailing `+` would glue the next function
   * declaration into a named function expression (no outer hoisting, the
   * exact bug this module's first cut shipped with). */
  var CACHE_TAB_CSS =
    '#zprism-vial-pop .zp-vc-cachetab{margin-top:10px}' +
    '#zprism-vial-pop .zp-vc-cevt{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:baseline;' +
    'font-size:11px;padding:6px 9px;border-radius:9px;margin-bottom:6px;' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 8%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-destructive,#ef4444) 22%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cevt.ok{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 7%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 20%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cevt .t{font-weight:600;font-variant-numeric:tabular-nums;' +
    'color:var(--color-destructive,#ef4444);white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-cevt.ok .t{color:var(--color-brand,#2dd4bf)}' +
    '#zprism-vial-pop .zp-vc-cevt .d{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);' +
    'font-size:10.5px;line-height:1.35;min-width:0}' +
    '#zprism-vial-pop .zp-vc-cevt .g{font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent);font-size:10px;white-space:nowrap}' +
    '#zprism-vial-pop #zp-v-tab-dot{display:inline-block;width:5px;height:5px;border-radius:50%;' +
    'background:var(--color-destructive,#ef4444);margin-left:5px;vertical-align:middle}' +
    '#zprism-vial-pop .zp-vc-hitrow .zp-val.bad{color:var(--color-destructive,#ef4444)}' +
    /* amber family (v0.21 cold start): expected TTL-expiry cold starts, not faults */
    '#zprism-vial-pop .zp-vc-cevt.warn{background:color-mix(in srgb,var(--color-warning,#f59e0b) 9%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 24%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cevt.warn .t{color:var(--color-warning,#f59e0b)}' +
    '#zprism-vial-pop .zp-vc-cbadge{display:inline-flex;align-items:center;margin-left:5px;' +
    'font-size:9.5px;line-height:1;padding:2.5px 6px;border-radius:999px;font-variant-numeric:tabular-nums;' +
    'color:var(--color-warning,#f59e0b);cursor:default;' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 12%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-warning,#f59e0b) 30%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cbadge.red{color:var(--color-destructive,#ef4444);' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 12%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 30%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cbadge.ok{color:var(--color-brand,#2dd4bf);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 30%,transparent)}' +
    '#zprism-vial-pop #zp-v-tab-cnt{display:inline-flex;align-items:center;justify-content:center;' +
    'min-width:14px;height:14px;padding:0 4px;margin-left:5px;border-radius:999px;vertical-align:middle;' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 18%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-warning,#f59e0b) 42%,transparent);' +
    'color:var(--color-warning,#f59e0b);font-size:9.5px;font-weight:700;cursor:pointer}' +
    '#zprism-vial-pop #zp-v-evt-pop{position:absolute;left:10px;right:10px;top:34px;z-index:20;' +
    'background:var(--color-popover,#161616);border:1px solid var(--color-border,rgba(255,255,255,.08));' +
    'border-radius:10px;padding:7px;box-shadow:var(--zp-tip-shadow,0 8px 24px rgba(0,0,0,.45))}' +
    '#zprism-vial-pop .zp-vc-ovrow{display:flex;gap:9px;align-items:flex-start;padding:4px 6px;border-radius:7px;font-size:10.5px}' +
    '#zprism-vial-pop .zp-vc-ovrow:hover{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent)}' +
    '#zprism-vial-pop .zp-vc-ovrow .t{font-weight:600;font-size:10.5px;white-space:nowrap;flex:none}' +
    '#zprism-vial-pop .zp-vc-ovrow .d{display:block;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent);' +
    'font-size:10px;margin-top:1px;line-height:1.35;min-width:0}' +
    '#zprism-vial-pop .zp-vc-ovdot{flex:none;width:9px;height:9px;border-radius:50%;margin-top:3px}' +
    '#zprism-vial-pop .zp-vc-ovdot.cliff{background:var(--color-destructive,#ef4444)}' +
    '#zprism-vial-pop .zp-vc-ovdot.cold{background:var(--color-popover,#161616);border:2px solid var(--color-warning,#f59e0b);width:8px;height:8px}' +
    '#zprism-vial-pop .zp-vc-ovdot.switch{background:var(--color-popover,#161616);border:2px solid var(--color-brand,#2dd4bf);width:8px;height:8px}' +
    '#zprism-vial-pop .zp-vc-ovfoot{font-size:9.5px;color:var(--color-foreground-subtle,#9ca3af);text-align:center;' +
    'padding:4px 0 1px;border-top:1px solid var(--color-border,rgba(255,255,255,.08));margin-top:4px}';
  var cacheTabCssDone = false;
  function vialEnsureCacheTabCss() {
    if (cacheTabCssDone) return;
    var st = document.getElementById('zprism-vial-style');
    if (st && st.textContent.indexOf('.zp-vc-cachetab') < 0) {
      st.appendChild(document.createTextNode(CACHE_TAB_CSS));
    }
    cacheTabCssDone = true;
  }

  /* ---- cache tab (v0.20.0) ---------------------------------------------- */

  /* Fixed-axis (0–100%) hit-ratio sparkline spec. Reuses vialBezierPath and
   * the same geometry constants as vialSparkSpec, but the Y scale is pinned:
   * a hit ratio is a proportion, and auto-scaling would paint a 0.1% cliff
   * as a full-amplitude dip (honest-magnitudes rule from 08e). */
  function vialHitSparkSpec(sp) {
    var raw = sp && Array.isArray(sp.recent) ? sp.recent : [];
    var pts = [];
    for (var i = 0; i < raw.length; i++) {
      var r = raw[i];
      if (r && typeof r.hit === 'number' && isFinite(r.hit) && r.hit >= 0) pts.push(r);
    }
    /* 2 points draw a degenerate straight segment — same rationale as 08b2:
     * fresh sessions hold 1–2 valid samples for their first turns and the
     * hit sparkline would stay blank far past the point of feeling broken. */
    if (pts.length < 2) return null;
    var padX = 6, padTop = 6, padBot = 6;
    var coords = [];
    for (var k = 0; k < pts.length; k++) {
      var cx = padX + (k / (pts.length - 1)) * (VIAL_SPARK_W - 2 * padX);
      var cy = padTop + (1 - pts[k].hit) * (VIAL_SPARK_H - padTop - padBot);
      coords.push({ x: cx, y: cy, pt: pts[k] });
    }
    var lineD = vialBezierPath(coords);
    var botY = (VIAL_SPARK_H - padBot).toFixed(2);
    var areaD = lineD + ' L' + coords[coords.length - 1].x.toFixed(2) + ',' + botY +
      ' L' + coords[0].x.toFixed(2) + ',' + botY + ' Z';
    /* session-cumulative average as the dashed reference line */
    var cum = vialSessionCumHit();
    var avgLine = '';
    if (cum != null) {
      var ay = vialClampY(padTop + (1 - cum / 100) * (VIAL_SPARK_H - padTop - padBot), padTop, VIAL_SPARK_H - padBot);
      avgLine = '<line x1="' + padX + '" y1="' + ay.toFixed(2) + '" x2="' + (VIAL_SPARK_W - padX) + '" y2="' + ay.toFixed(2) +
        '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity="0.55" stroke-dasharray="3 3" stroke-width="1"/>';
    }
    /* cliff markers: red solid dots for anomaly drops, amber hollow dots for
     * expected cold starts / model switches (informational family).
     * Matching rounds both sides (Math.round): recent[].hit is a 0..1 float
     * while events carry integer percents, and strict float equality would
     * silently drop markers for non-integer ratios (0.973*100 !== 97). */
    var cliffDots = '';
    var hitPct = [];
    for (var h = 0; h < pts.length; h++) hitPct.push(Math.round(pts[h].hit * 100));
    var evs = (sp.cacheEvents && Array.isArray(sp.cacheEvents.events)) ? sp.cacheEvents.events : [];
    for (var e = 0; e < evs.length; e++) {
      var ev = evs[e];
      if (!ev) continue;
      if (ev.kind === 'cold') {
        for (var n = 0; n < pts.length; n++) {
          if (hitPct[n] === ev.curHit && (n === 0 || hitPct[n - 1] === ev.prevHit)) {
            cliffDots += '<circle cx="' + coords[n].x.toFixed(2) + '" cy="' + coords[n].y.toFixed(2) +
              '" r="5.5" fill="var(--color-warning,#f59e0b)" fill-opacity="0.16"/>' +
              '<circle cx="' + coords[n].x.toFixed(2) + '" cy="' + coords[n].y.toFixed(2) +
              '" r="3" fill="var(--color-popover,#161616)" stroke="var(--color-warning,#f59e0b)" stroke-width="1.6"/>';
            break;
          }
        }
        continue;
      }
      if (ev.kind === 'model_switch') {
        /* hollow brand dot at the switch turn itself (curHit is the
         * post-switch miss, prevHit the pre-switch hit — both rounded) */
        for (var sw = 0; sw < pts.length; sw++) {
          if (hitPct[sw] === ev.curHit && (sw === 0 || hitPct[sw - 1] === ev.fromHit)) {
            cliffDots += '<circle cx="' + coords[sw].x.toFixed(2) + '" cy="' + coords[sw].y.toFixed(2) +
              '" r="5.5" fill="var(--color-brand,#2dd4bf)" fill-opacity="0.16"/>' +
              '<circle cx="' + coords[sw].x.toFixed(2) + '" cy="' + coords[sw].y.toFixed(2) +
              '" r="3" fill="var(--color-popover,#161616)" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.6"/>';
            break;
          }
        }
        continue;
      }
      for (var n2 = 0; n2 < pts.length; n2++) {
        if (hitPct[n2] === ev.curHit && (n2 === 0 || hitPct[n2 - 1] === ev.prevHit)) {
          cliffDots += '<circle cx="' + coords[n2].x.toFixed(2) + '" cy="' + coords[n2].y.toFixed(2) +
            '" r="3" fill="var(--color-destructive,#ef4444)"/>' +
            '<circle cx="' + coords[n2].x.toFixed(2) + '" cy="' + coords[n2].y.toFixed(2) +
            '" r="5.5" fill="var(--color-destructive,#ef4444)" fill-opacity="0.22"/>';
          break;
        }
      }
    }
    var lastC = coords[coords.length - 1];
    var defLabel = uiT('vialSparkTurnsPrefix') + pts.length + uiT('vialHitTurnsSuffix');
    var minV = pts[0].hit, maxV = pts[0].hit;
    for (var j = 1; j < pts.length; j++) {
      if (pts[j].hit < minV) minV = pts[j].hit;
      if (pts[j].hit > maxV) maxV = pts[j].hit;
    }
    var rightLabel = uiT('vialHitMin') + ' ' + (minV * 100).toFixed(1) + '%';
    var html = '<div class="zp-v-chart" id="zp-v-hit-chart">' +
      '<div class="zp-v-chart-head"><span id="zp-v-hit-info">' + wbEsc(defLabel) + '</span><span>' + wbEsc(rightLabel) + '</span></div>' +
      '<svg class="zp-v-spark" id="zp-v-hit-svg" viewBox="0 0 ' + VIAL_SPARK_W + ' ' + VIAL_SPARK_H + '" preserveAspectRatio="xMidYMid meet">' +
      '<defs><linearGradient id="zp-v-hit-grad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity="0.28"/>' +
      '<stop offset="100%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity="0.02"/>' +
      '</linearGradient></defs>' +
      avgLine +
      '<path class="zp-v-area" d="' + areaD + '" fill="url(#zp-v-hit-grad)"/>' +
      '<path class="zp-v-line" d="' + lineD + '" fill="none" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      cliffDots +
      '<circle class="zp-v-glow" cx="' + lastC.x.toFixed(2) + '" cy="' + lastC.y.toFixed(2) + '" r="5" fill="var(--color-brand,#2dd4bf)" fill-opacity="0.24"/>' +
      '<circle class="zp-v-lastdot" cx="' + lastC.x.toFixed(2) + '" cy="' + lastC.y.toFixed(2) + '" r="2.4" fill="var(--color-brand,#2dd4bf)"/>' +
      '<line id="zp-v-hit-xhair" x1="0" y1="2" x2="0" y2="' + (VIAL_SPARK_H - 2) + '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity="0.7" stroke-dasharray="2 2" stroke-width="1" style="display:none"/>' +
      '<circle id="zp-v-hit-xdot" cx="0" cy="0" r="3" fill="var(--color-brand,#2dd4bf)" stroke="var(--color-popover,#161616)" stroke-width="1.2" style="display:none"/>' +
      '</svg>' +
      '<div class="zp-v-chart-head"><span>' + wbEsc(uiT('vialHitLegendInst')) + '</span><span>' +
      (cum != null ? wbEsc(uiT('vialHitLegendCum') + ' ' + cum.toFixed(1) + '%') : '') + '</span></div>' +
      '</div>';
    return { html: html, coords: coords, defLabel: defLabel };
  }

  /* Session-cumulative hit (ΣcacheRead / Σinput over completed main_turn
   * rows) — the official capacity-card口径 so the two surfaces read as one
   * truth. querySessionTotals already rides the ctx payload (sessionUsage);
   * the speed snapshot needs no extra field. */
  function vialSessionCumHit() {
    var c = ctxData;
    var t = c && c.sessionUsage;
    return (t && t.tokensIn > 0 && t.cacheRead != null)
      ? Math.min(100, Math.max(0, (t.cacheRead / t.tokensIn) * 100))
      : null;
  }

  function vialWireHitSpark(container, spec) {
    if (!spec) return;
    var svg = container.querySelector('#zp-v-hit-svg');
    var info = container.querySelector('#zp-v-hit-info');
    var xh = container.querySelector('#zp-v-hit-xhair');
    var xd = container.querySelector('#zp-v-hit-xdot');
    if (!svg || !info || !xh || !xd) return;
    var coords = spec.coords;
    svg.addEventListener('mousemove', function (e) {
      var rect = svg.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      var scale = Math.min(rect.width / VIAL_SPARK_W, rect.height / VIAL_SPARK_H);
      if (!(scale > 0)) return;
      var offX = (rect.width - VIAL_SPARK_W * scale) * 0.5;
      var svgX = (e.clientX - rect.left - offX) / scale;
      var best = coords[0], bestDist = Math.abs(coords[0].x - svgX);
      for (var i = 1; i < coords.length; i++) {
        var d = Math.abs(coords[i].x - svgX);
        if (d < bestDist) { bestDist = d; best = coords[i]; }
      }
      var bx = best.x.toFixed(2), by = best.y.toFixed(2);
      xh.setAttribute('x1', bx);
      xh.setAttribute('x2', bx);
      xh.style.display = '';
      xd.setAttribute('cx', bx);
      xd.setAttribute('cy', by);
      xd.style.display = '';
      var pt = best.pt;
      var idxStr = pt.idx != null ? ('#' + pt.idx + ' · ') : '';
      info.textContent = idxStr + (pt.hit * 100).toFixed(1) + '%';
    });
    svg.addEventListener('mouseleave', function () {
      xh.style.display = 'none';
      xd.style.display = 'none';
      info.textContent = spec.defLabel;
    });
  }

  /* idle minutes for cold cards: sub-minute shows seconds, else whole minutes */
  function vialFmtIdleMin(idleSec) {
    var s = Number(idleSec);
    if (!isFinite(s) || s <= 0) return '';
    if (s < 60) return s + 's';
    return Math.round(s / 60) + 'm';
  }

  /* token count for cold cards: vialFmtTick has no fractional k, keep 48.2K style */
  function vialFmtRecompute(n) {
    var v = Number(n);
    if (!isFinite(v) || v <= 0) return '';
    if (v >= 1e6) return (Math.round(v / 1e5) / 10) + 'M';
    if (v >= 1000) return (Math.round(v / 100) / 10) + 'K';
    return String(v);
  }

  function vialCacheEvtCardHtml(ev) {
    if (!ev) return '';
    var isSwitch = ev.kind === 'model_switch';
    var isCold = ev.kind === 'cold';
    var cls = isSwitch ? 'zp-vc-cevt ok' : (isCold ? 'zp-vc-cevt warn' : 'zp-vc-cevt');
    var title = isSwitch
      ? uiT('vialEvtSwitch')
      : (isCold ? uiT('vialEvtCold')
        : (ev.kind === 'cleared' ? uiT('vialEvtCleared') : uiT('vialEvtDropped')));
    var fromV = isSwitch ? ev.fromHit : ev.prevHit;
    var toV = isSwitch ? ev.warmHit : ev.curHit;
    var head = title + ' ' + (fromV != null ? fromV : '–') + '→' + (toV != null ? toV : '–') + '%';
    var parts = [];
    if (ev.at != null) {
      try { parts.push(vialEvtTime(ev.at)); } catch (e) { /* clock drift guard */ }
    }
    if (isSwitch) {
      if (ev.model) parts.push(wbEsc(String(ev.model).replace(/^.*\//, '')));
      if (ev.warmHit == null) parts.push(uiT('vialEvtWarming'));
    } else if (isCold) {
      var idle = vialFmtIdleMin(ev.idleSec);
      if (idle) parts.push(uiTF('vialEvtColdIdle', { t: idle }));
      var rec = vialFmtRecompute(ev.recomputeTokens);
      if (rec) parts.push(uiTF('vialEvtColdRecompute', { n: rec }));
      if (ev.warmHit != null) parts.push(uiTF('vialEvtColdWarm', { h: ev.warmHit }));
    } else {
      parts.push(uiT('vialEvtRecoverNext'));
    }
    var right = !isSwitch && !isCold && ev.gapSec != null ? (uiT('vialCacheGapTip') + ev.gapSec + 's') : '';
    var kindAttr = isSwitch ? 'switch' : (isCold ? 'cold' : 'cliff');
    return '<div class="' + cls + '" data-zp-cache-evt="' + kindAttr + '">' +
      '<span class="t">' + wbEsc(head) + '</span>' +
      '<span class="d">' + parts.join(' · ') + '</span>' +
      '<span class="g">' + wbEsc(right) + '</span>' +
    '</div>';
  }

  function vialEvtTime(at) {
    var d = new Date(Number(at));
    if (!isFinite(d.getTime())) return '';
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    return hh + ':' + mm;
  }

  /* Per-cause mini badges after the floor value: ⚠ cliff (red), ⏸ cold with
   * idle time, ⇄ switch (brand). Only events whose curHit matches the floor
   * get one, so the badges explain THIS trough rather than generic history. */
  function vialFloorBadgesHtml(evs) {
    if (!evs || !evs.length) return '';
    var out = '';
    for (var i = evs.length - 1; i >= 0; i--) {
      var ev = evs[i];
      if (!ev) continue;
      var tip = '';
      if (ev.kind === 'cold') {
        tip = uiT('vialEvtCold') + ' · ' + uiTF('vialEvtColdIdle', { t: vialFmtIdleMin(ev.idleSec) });
        out += '<span class="zp-vc-cbadge" title="' + wbEsc(tip) + '">⏸' + wbEsc(vialFmtIdleMin(ev.idleSec)) + '</span>';
      } else if (ev.kind === 'model_switch') {
        tip = uiT('vialEvtSwitch') + ' · ' + uiT('vialEvtColdSwitchCache');
        out += '<span class="zp-vc-cbadge ok" title="' + wbEsc(tip) + '">⇄</span>';
      } else {
        tip = (ev.kind === 'cleared' ? uiT('vialEvtCleared') : uiT('vialEvtDropped')) +
          ' · ' + (ev.prevHit != null ? ev.prevHit : '–') + '→' + (ev.curHit != null ? ev.curHit : '–') + '%';
        out += '<span class="zp-vc-cbadge red" title="' + wbEsc(tip) + '">⚠</span>';
      }
    }
    return out;
  }

  /* Compact one-line rows for the overflow popup (F): colored dot + cause. */
  function vialEvtPopRowHtml(ev) {
    var kind = ev.kind === 'model_switch' ? 'switch' : (ev.kind === 'cold' ? 'cold' : 'cliff');
    var title = ev.kind === 'model_switch'
      ? uiT('vialEvtSwitch')
      : (ev.kind === 'cold' ? uiT('vialEvtCold')
        : (ev.kind === 'cleared' ? uiT('vialEvtCleared') : uiT('vialEvtDropped')));
    var detail;
    if (ev.kind === 'model_switch') {
      detail = (ev.model ? '→ ' + wbEsc(String(ev.model).replace(/^.*\//, '')) + ' · ' : '') +
        (ev.warmHit != null ? uiTF('vialEvtColdWarm', { h: ev.warmHit }) : uiT('vialEvtWarming'));
    } else if (ev.kind === 'cold') {
      detail = uiTF('vialEvtColdIdle', { t: vialFmtIdleMin(ev.idleSec) }) +
        ' · ' + uiTF('vialEvtColdRecompute', { n: vialFmtRecompute(ev.recomputeTokens) }) +
        (ev.warmHit != null ? ' · ' + uiTF('vialEvtColdWarm', { h: ev.warmHit }) : '');
    } else {
      detail = (ev.prevHit != null ? ev.prevHit : '–') + '%→' + (ev.curHit != null ? ev.curHit : '–') + '%' +
        (ev.gapSec != null ? ' · ' + uiT('vialCacheGapTip') + ev.gapSec + 's' : '');
    }
    return '<div class="zp-vc-ovrow"><span class="zp-vc-ovdot ' + kind + '"></span>' +
      '<div style="min-width:0"><b class="t" style="font-weight:600">' + wbEsc(title) + '</b>' +
      '<span class="d">' + detail + '</span></div></div>';
  }

  /* Overflow popup wiring (F): toggle on the count chip, outside-click close.
   * The popup lists the full (already server-capped to 4) event history. */
  function vialWireEvtOverflow(cacheBox) {
    var cnt = cacheBox.querySelector('#zp-v-tab-cnt');
    var pop = cacheBox.querySelector('#zp-v-evt-pop');
    if (!cnt || !pop) return;
    cnt.addEventListener('click', function (e) {
      e.stopPropagation();
      pop.hidden = !pop.hidden;
    });
    cnt.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pop.hidden = !pop.hidden;
      }
    });
    if (!vialEvtOverflowDocWired) {
      document.addEventListener('click', function (e) {
        var open = document.querySelector('#zprism-vial-pop #zp-v-evt-pop:not([hidden])');
        if (open && !open.contains(e.target)) open.hidden = true;
      });
      vialEvtOverflowDocWired = true;
    }
  }

  var vialEvtOverflowDocWired = false;

  /* Cache tab body: event cards first (anomaly cliffs red, model switches
   * green), then the three value rows (cumulative / last / min) and the
   * fixed-axis hit sparkline. Idempotent: refreshes mutate slots only. */
  function renderVialCacheTab(refs) {
    if (!refs || !refs.cacheBox) return;
    vialEnsureCacheTabCss();
    var sp = speedData;
    var hasSpark = !!(sp && Array.isArray(sp.recent));
    var hitPts = hasSpark ? sp.recent.filter(function (p) { return p && typeof p.hit === 'number'; }) : [];
    var cum = vialSessionCumHit();
    var lastHit = hitPts.length > 0 ? hitPts[hitPts.length - 1].hit : null;
    var minHit = null;
    for (var i = 0; i < hitPts.length; i++) {
      if (minHit == null || hitPts[i].hit < minHit) minHit = hitPts[i].hit;
    }
    var evs = (sp && sp.cacheEvents && Array.isArray(sp.cacheEvents.events)) ? sp.cacheEvents.events : [];

    var html = [];
    if (evs.length > 0) {
      for (var e = evs.length - 1; e >= 0 && e >= evs.length - 2; e--) {
        html.push(vialCacheEvtCardHtml(evs[e]));
      }
      /* F-style overflow: a count chip next to the newest card opens the full
       * event list popup (cards stay capped at 2 — history lives in the popup
       * and the sparkline markers). */
      if (evs.length > 2) {
        html.push('<div class="zp-vc-cbadge" id="zp-v-tab-cnt" data-zp-cache-cnt="' + evs.length + '" role="button" tabindex="0">' +
          wbEsc(String(evs.length)) + ' ' + wbEsc(uiT('vialEvtMore')) + '</div>');
      }
    } else if (!sp || hitPts.length === 0) {
      html.push('<div class="zp-vc-nodata">' + uiT('noData') + '</div>');
    } else {
      html.push('<div class="zp-vc-cevt ok" data-zp-cache-evt="clean"><span class="t">' + wbEsc(uiT('vialEvtClean')) + '</span>' +
        '<span class="d">' + wbEsc(uiT('vialEvtCleanSub')) + '</span><span class="g"></span></div>');
    }

    if (hitPts.length > 0) {
      html.push('<div class="zp-vc-trow zp-vc-hitrow"><span>' + uiT('vialHitCum') + '</span><span class="zp-val">' +
        (cum != null ? cum.toFixed(1) + '%' : '—') + '</span></div>');
      html.push('<div class="zp-vc-trow zp-vc-hitrow"><span>' + uiT('vialHitLast') + '</span><span class="zp-val">' +
        (lastHit != null ? (lastHit * 100).toFixed(1) + '%' : '—') + '</span></div>');
      /* floor row with per-cause mini badges (amber cold/switch, red cliff) */
      var floorBadges = vialFloorBadgesHtml(evs);
      html.push('<div class="zp-vc-trow zp-vc-hitrow"><span>' + uiT('vialHitMinRow') + '</span><span class="zp-val' +
        (minHit != null && minHit < 0.5 ? ' bad' : '') + '">' +
        (minHit != null ? (minHit * 100).toFixed(1) + '%' : '—') + floorBadges + '</span></div>');
      var spec = vialHitSparkSpec(sp);
      if (spec) {
        html.push(spec.html);
        vialHitSparkPending = spec;
      }
    }
    /* compaction card (v0.21, review-v3 placement): AFTER the hit sparkline,
     * shown only when this session has a recent (4h) compaction — the calm
     * state renders nothing new vs the pre-v0.21 cache tab. The card reuses
     * 08i's shared event-card renderer; clicking opens the compaction panel.
     * The tab unread dot stays cache-events-only (no sharing). */
    if (typeof cmpRecentCount === 'function' && typeof compactData !== 'undefined' && compactData) {
      var cmpEvs = (Array.isArray(compactData.events) && compactData.events.length)
        ? compactData.events.filter(function (ce) {
            return ce && (ce.running || (ce.at != null && Date.now() - ce.at <= 14400000));
          })
        : [];
      if (cmpEvs.length > 0) {
        html.push('<div data-zp-cmp-card>' + cmpEvtCardHtml(cmpEvs[0]) + '</div>');
        var tot = (typeof cmpRecentCount === 'function') ? cmpRecentCount(compactData) : cmpEvs.length;
        if (tot > 1) {
          html.push('<div class="zp-vc-cevt more" data-zp-cmp-more style="cursor:pointer;justify-content:center;' +
            'text-align:center;display:flex;font-size:10.5px;padding:4px 9px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 50%,transparent);' +
            'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
            'border:1px dashed color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)">' +
            wbEsc(uiTF('cmpMoreLink', { n: tot })) + '</div>');
        }
      }
    }
    refs.cacheBox.innerHTML = html.join('');
    /* overflow popup: only when the count chip rendered (evs.length > 2) */
    var cntEl = refs.cacheBox.querySelector('#zp-v-tab-cnt');
    if (cntEl) {
      var popHtml = '<div id="zp-v-evt-pop" hidden>';
      for (var p = evs.length - 1; p >= 0; p--) popHtml += vialEvtPopRowHtml(evs[p]);
      popHtml += '<div class="zp-vc-ovfoot">' + wbEsc(uiTF('vialEvtPopFoot', { n: evs.length })) + '</div></div>';
      cntEl.insertAdjacentHTML('afterend', popHtml);
      vialWireEvtOverflow(refs.cacheBox);
    }
    if (vialHitSparkPending) {
      vialWireHitSpark(refs.cacheBox, vialHitSparkPending);
      vialHitSparkPending = null;
    }
    var cmpCard = refs.cacheBox.querySelector('[data-zp-cmp-card]');
    if (cmpCard) cmpCard.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof cmpPanelOpen === 'function') cmpPanelOpen();
    });
    var moreEl = refs.cacheBox.querySelector('[data-zp-cmp-more]');
    if (moreEl) moreEl.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof cmpPanelOpen === 'function') cmpPanelOpen();
    });
  }

  var vialHitSparkPending = null; // single-build spec handed to vialWireHitSpark

  /* Cache tab chrome (called from 08b renderVialPop): localized tab label +
   * unread dot whenever any cache event exists (cliff or model switch). */
  function vialSyncCacheTabChrome(r, sp) {
    if (!r) return;
    if (r.tabCache) {
      var lab = uiT('vialTabCache');
      var labSpan = r.tabCache.querySelector('span');
      if (labSpan) labSpan.textContent = lab; else r.tabCache.textContent = lab;
    }
    if (r.tabCacheDot) {
      var hasEvt = !!(sp && sp.cacheEvents && sp.cacheEvents.latest);
      r.tabCacheDot.style.display = hasEvt ? '' : 'none';
    }
  }

  /* Cross-tab entry points. The telemetry-row anomaly badge (r._telRest) and
   * the cache tab red dot both route here; vialOpenCacheTab is the public
   * hook other modules (or tests) may call. */
  function vialOpenCacheTab() {
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop) return;
    if (pop.style.display !== 'block') {
      vialPopOpen();
    }
    var r = pop._zpvc;
    if (!r) return;
    vialSetTab(r, 'cache');
    placeVialPop();
  }
  /* ---- compaction badge + panel (v0.21) --------------------------------
   * Host-reported context compaction lifecycle, clean-room over the data
   * plane's fetchCompactions() (daemon push `compact` + GET /session).
   * Surfaces:
   *   • A badge — 4-state pill after the popover title (08b skeleton hook):
   *     idle gray (always-on panel entry), warn amber (fill ≥ warn line),
   *     busy dashed (an event row timelineStatus=running), done teal flash
   *     (≤4s after a completed event) then back to idle/warn.
   *   • Warn-line mark — the cbar's .zp-vc-mark80 moves to the configured
   *     warn fraction (80/90/95/off) instead of the hard-coded 80%.
   *   • Panel — #zprism-compact-card floating card (mirrors 08d glass shell):
   *     read-only host threshold row, warn-line seg (localStorage, visual
   *     only), history list. Opened from the badge / cache-tab cards.
   *   • Stacking (v0.21.2) — confirm card (08j) + panel anchor to the vial
   *     popover itself via cmpStackPlace: right-hugging INSIDE the pop's
   *     horizontal span, hanging just below its header block and extending
   *     past its bottom edge; they coexist (opening one never closes the
   *     other, last-opened paints on top) and the pop stays open beneath.
   *   • Cache-tab event card + "all compactions" link live in 08h and call
   *     cmpOpen() / cmpPanelHistoryHtml() exported below.
   * Red lines honored: never synthesizes Escape (panel closes via outside
   * pointerdown), never writes /compact into the composer, threshold is
   * read-only display truth. */
  var CMP_DONE_FLASH_MS = 4000;   // done-flash window after the latest event
  var CMP_RECENT_Hms = 4 * 3600 * 1000; // "recent" window for badge/cards
  var CMP_LS_WARN = 'zprism.cmpWarn.v1';

  var CMP_CSS =
    '#zprism-vial-pop .zp-vc-cmpbadge{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;' +
    'gap:4px;padding:1px 8px;border-radius:999px;font-size:10.5px;font-weight:700;cursor:pointer;' +
    'white-space:nowrap;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 16%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 6%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cmpbadge.warn{color:var(--color-warning,#f59e0b);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 13%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cmpbadge.busy{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent);' +
    'border-style:dashed;animation:zpCmpPulse 1.2s ease-in-out infinite}' +
    '#zprism-vial-pop .zp-vc-cmpbadge.live{color:var(--color-brand,#2dd4bf);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 13%,transparent)}' +
    '@keyframes zpCmpPulse{50%{opacity:.45}}' +
    '#zprism-compact-card{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;' +
    'width:min(476px,calc(100vw - 20px));padding:12px 14px 13px;border-radius:14px;' +
    'font:11.5px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'font-variant-numeric:tabular-nums;color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);' +
    'box-shadow:var(--zp-pop-shadow,0 18px 48px rgba(0,0,0,.48));' +
    'backdrop-filter:blur(18px) saturate(1.2);-webkit-backdrop-filter:blur(18px) saturate(1.2);' +
    'user-select:none;-webkit-user-select:none}' +
    '#zprism-compact-card.open{display:grid;gap:6px}' +
    '#zprism-compact-card .zp-cp-head{display:flex;align-items:center;justify-content:space-between}' +
    '#zprism-compact-card .zp-cp-title{font-size:12px;font-weight:700}' +
    '#zprism-compact-card .zp-cp-x{all:unset;box-sizing:border-box;width:22px;height:22px;border-radius:999px;' +
    'cursor:pointer;font-size:11px;text-align:center;line-height:22px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 60%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-compact-card .zp-cp-x:hover{color:var(--color-foreground,#e5e5e5);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 50%,transparent)}' +
    '#zprism-compact-card .zp-cp-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:5px 0}' +
    '#zprism-compact-card .zp-cp-row + .zp-cp-row{border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent)}' +
    '#zprism-compact-card .zp-cp-lab{font-size:12px;font-weight:600}' +
    '#zprism-compact-card .zp-cp-hint{font-size:10.5px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent);margin-top:1px}' +
    '#zprism-compact-card .zp-cp-segs{display:inline-flex;gap:2px;padding:2px;border-radius:9px;flex-shrink:0;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 6%,transparent)}' +
    '#zprism-compact-card .zp-cp-segs button{all:unset;box-sizing:border-box;padding:3px 10px;border-radius:7px;' +
    'font-size:11px;cursor:pointer;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 60%,transparent)}' +
    '#zprism-compact-card .zp-cp-segs button:hover{color:var(--color-foreground,#e5e5e5)}' +
    '#zprism-compact-card .zp-cp-segs button.on{color:var(--color-foreground,#e5e5e5);font-weight:600;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-compact-card .zp-cp-val{font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;padding:2px 9px;' +
    'border-radius:999px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 78%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-compact-card .zp-cp-list{display:grid;gap:5px;align-content:start;max-height:196px;overflow-y:auto;padding-right:2px}' +
    '#zprism-compact-card .zp-cp-list::-webkit-scrollbar{width:4px}' +
    '#zprism-compact-card .zp-cp-list::-webkit-scrollbar-thumb{border-radius:99px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 18%,transparent)}' +
    '#zprism-compact-card .zp-cp-empty{font-size:11px;padding:8px 9px;border-radius:9px;text-align:center;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
    'border:1px dashed color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '@media (max-width:440px){#zprism-compact-card{width:calc(100vw - 20px);padding:10px 11px}#zprism-compact-card .zp-cp-row{flex-wrap:wrap}}';

  var CMP_STATE = { lastDoneAt: 0, wired: false };

  function cmpWarnPct() {
    try {
      var v = localStorage.getItem(CMP_LS_WARN);
      if (v === '80' || v === '90' || v === '95') return parseInt(v, 10);
    } catch (e) {}
    return 90;
  }

  function cmpWarnOff() {
    try { return localStorage.getItem(CMP_LS_WARN) === 'off'; } catch (e) { return false; }
  }

  function cmpSetWarn(v) {
    try { localStorage.setItem(CMP_LS_WARN, String(v)); } catch (e) {}
  }

  /* latest event helper: events are newest-first from the data plane */
  function cmpLatest(cp) {
    return (cp && Array.isArray(cp.events) && cp.events.length) ? cp.events[0] : null;
  }

  function cmpBadgeState(cp, fillPct) {
    var ev = cmpLatest(cp);
    if (ev && ev.running) return 'busy';
    /* local submit pulse (08j C-case): confirmed submit → busy until the
     * next real data push arrives with the actual running/completed row */
    if (typeof cmpBadgePulseActive === 'function' && cmpBadgePulseActive()) return 'busy';
    if (ev && ev.at && ev.status === 'completed' && Date.now() - ev.at <= CMP_DONE_FLASH_MS) return 'live';
    var warn = cmpWarnPct();
    if (!cmpWarnOff() && fillPct >= warn) return 'warn';
    return 'idle';
  }

  function cmpFmtTokShort(n) {
    if (n == null || !isFinite(n) || n <= 0) return '—';
    if (n >= 1000000) return (n / 1e6).toFixed(n % 1e6 ? 2 : 0) + 'M';
    if (n >= 1000) return Math.round(n / 1000) + 'K';
    return String(n);
  }

  function cmpEvtKind(ev) {
    var t = String(ev && ev.trigger || '');
    if (t === 'auto') return 'cmpEvtAuto';
    if (t === 'manual') return 'cmpEvtManual';
    if (t === 'reactive') return 'cmpEvtReactive';
    if (t === 'partial') return 'cmpEvtPartial';
    if (t === 'session_memory') return 'cmpEvtMemory';
    return 'cmpEvtAuto';
  }

  function cmpEvtTone(ev) {
    var t = String(ev && ev.trigger || '');
    if (t === 'reactive') return 'red';
    if (t === 'manual') return 'ok';
    return 'warn';
  }

  function cmpRelTime(at) {
    if (at == null || !isFinite(at)) return '';
    var diff = Date.now() - at;
    if (diff < 0 || diff > 604800000) {
      var d = new Date(at);
      return (d.getMonth() + 1) + '-' + d.getDate();
    }
    if (diff < 60000) return 'now';
    if (diff < 3600000) return Math.floor(diff / 60000) + 'm';
    if (diff < 86400000) return Math.floor(diff / 3600000) + 'h';
    return Math.floor(diff / 86400000) + 'd';
  }

  function cmpFmtDur(ms) {
    if (ms == null || !isFinite(ms) || ms <= 0) return '';
    if (ms < 60_000) return (ms / 1000).toFixed(1) + 's';
    return Math.floor(ms / 60_000) + 'm' + Math.round((ms % 60_000) / 1000) + 's';
  }

  /* shared event-card html — used by the panel list AND the cache-tab card */
  function cmpEvtCardHtml(ev) {
    var tone = cmpEvtTone(ev);
    var cls = tone === 'ok' ? 'ok' : '';
    var style = tone === 'red'
      ? ' style="background:color-mix(in srgb,var(--color-destructive,#ef4444) 8%,transparent);' +
        'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 22%,transparent)"'
      : '';
    var tCol = tone === 'red' ? ' style="color:var(--color-destructive,#ef4444)"' : '';
    var arrow = ev.preTokens != null && ev.postTokens != null
      ? cmpFmtTokShort(ev.preTokens) + ' ' + uiT('cmpBadgeDoneArrow') + ' ' + cmpFmtTokShort(ev.postTokens)
      : null;
    var icon = ev.running ? '◌' : (cmpEvtTone(ev) === 'ok' ? '✋' : (tone === 'red' ? '⚠' : '↓'));
    var tHtml = ev.running
      ? wbEsc(uiT('cmpEvtRunning'))
      : wbEsc(icon + ' ' + (arrow || uiT('cmpEvtRunning')));
    var dParts = [];
    dParts.push(wbEsc(uiT(cmpEvtKind(ev))));
    if (ev.summarizedMessages != null) dParts.push(wbEsc(cmpFmtTokShort(ev.summarizedMessages)) + uiT('cmpEvtMsgsSuffix'));
    var dur = cmpFmtDur(ev.durationMs);
    if (dur) dParts.push('<b>' + wbEsc(dur) + '</b>');
    if (ev.reason && ev.reason !== 'context_limit') dParts.push(wbEsc(uiTF('cmpEvtReasonOther', { reason: ev.reason })));
    else if (ev.reason === 'context_limit') dParts.push(wbEsc(uiT('cmpEvtReasonCtx')));
    var rel = cmpRelTime(ev.at);
    var drop = (ev.preTokens > 0 && ev.postTokens != null)
      ? '−' + Math.max(0, Math.min(100, Math.round((1 - ev.postTokens / ev.preTokens) * 100))) + '%'
      : '';
    return '<div class="zp-vc-cevt ' + cls + '"' + style + (ev.running ? ' data-zp-cmp-running="1"' : '') + '>' +
      '<span class="t"' + tCol + '>' + tHtml + '</span>' +
      '<span class="d">' + dParts.join(' · ') + '</span>' +
      '<span class="g">' + wbEsc((rel ? rel + (drop ? ' · ' : '') : '') + drop) + '</span></div>';
  }

  function cmpPanelHistoryHtml(cp) {
    var evs = (cp && Array.isArray(cp.events)) ? cp.events : [];
    if (!evs.length) return '<div class="zp-cp-empty">' + wbEsc(uiT('cmpHistoryEmpty')) + '</div>';
    return '<div class="zp-cp-list">' + evs.map(cmpEvtCardHtml).join('') + '</div>';
  }

  /* count of events inside the recent window (badge + cache-tab cards use it) */
  function cmpRecentCount(cp) {
    var evs = (cp && Array.isArray(cp.events)) ? cp.events : [];
    var n = 0;
    for (var i = 0; i < evs.length; i++) {
      if (evs[i].at != null && Date.now() - evs[i].at <= CMP_RECENT_Hms) n++;
      else if (evs[i].running) n++;
    }
    return n;
  }

  /* ---- badge (08b title row) ------------------------------------------- */

  function cmpBadgeEnsure(refs) {
    // re-attach whenever the stored node is gone: renderVialPop writes
    // r.title.textContent on every cycle, which wipes children — a stale
    // ref must not shadow the (re)mount, or the badge shows only one frame
    if (!refs || !refs.title) return null;
    if (refs.cmpBadge && refs.cmpBadge.isConnected &&
        refs.cmpBadge.parentElement === refs.title) return refs.cmpBadge;
    if (!document.getElementById('zprism-compact-style')) {
      var st = document.createElement('style');
      st.id = 'zprism-compact-style';
      st.textContent = CMP_CSS;
      document.documentElement.appendChild(st);
    }
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'zp-vc-cmpbadge';
    b.setAttribute('data-zp-cmp-badge', '1');
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      /* v0.21.1 C-case: 08j reroutes idle/warn clicks to the confirm card;
       * busy/live fall back to the info panel. Direct call — the function
       * is defined in 08j which always loads with this module set. */
      if (typeof cmpSubmitBadgeClick === 'function') { cmpSubmitBadgeClick(e, refs); return; }
      cmpPanelToggle();
    });
    refs.title.appendChild(b);
    refs.cmpBadge = b;
    return b;
  }

  function cmpBadgeSync(refs) {
    var b = cmpBadgeEnsure(refs);
    if (!b) return;
    var c = ctxData;
    var pct = c ? ctxPct(c) : 0;
    var st = cmpBadgeState(compactData, pct);
    b.classList.remove('warn', 'busy', 'live');
    if (st !== 'idle') b.classList.add(st);
    var ev = cmpLatest(compactData);
    var txt;
    if (st === 'busy') txt = uiT('cmpBadgeBusy');
    else if (st === 'live') {
      txt = uiT('cmpBadgeDonePrefix') +
        (ev && ev.preTokens != null && ev.postTokens != null
          ? cmpFmtTokShort(ev.preTokens) + uiT('cmpBadgeDoneArrow') + cmpFmtTokShort(ev.postTokens)
          : '');
    } else if (st === 'warn') txt = uiTF('cmpBadgeWarn', { pct: pct });
    else txt = uiT('cmpBadgeIdle');
    if (b.textContent !== txt) b.textContent = txt;
    var n = cmpRecentCount(compactData);
    b.title = (n > 0 ? uiTF('cmpHistorySession', { n: n }) : uiT('cmpBadgeIdle')) +
      ' · ' + uiT('cmpPanelTitle');
  }

  /* ---- warn-line mark (cbar .zp-vc-mark80 follows the seg) -------------- */

  function cmpWarnMarkSync(refs) {
    if (!refs || !refs.mark80) return;
    if (cmpWarnOff()) {
      refs.mark80.style.display = 'none';
      return;
    }
    refs.mark80.style.display = '';
    var left = cmpWarnPct() + '%';
    if (refs.mark80.style.left !== left) refs.mark80.style.left = left;
    refs.mark80.title = uiTF('cmpBadgeWarn', { pct: cmpWarnPct() });
  }

  /* ---- panel ------------------------------------------------------------ */

  function cmpPanelBuild() {
    cmpWireOutsideClose();
    var card = document.getElementById('zprism-compact-card');
    if (card) return card;
    if (!document.getElementById('zprism-compact-style')) {
      var st = document.createElement('style');
      st.id = 'zprism-compact-style';
      st.textContent = CMP_CSS;
      document.documentElement.appendChild(st);
    }
    card = document.createElement('div');
    card.id = 'zprism-compact-card';
    document.documentElement.appendChild(card);
    card.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    return card;
  }

  function cmpPanelRender(card) {
    var cp = compactData;
    var thr = cp && cp.threshold != null ? cp.threshold : null;
    var ev = cmpLatest(cp);
    var html = '<div class="zp-cp-head"><span class="zp-cp-title">' + wbEsc(uiT('cmpPanelTitle')) + '</span>' +
      '<button type="button" class="zp-cp-x" data-zp-cmp-x title="' + wbEsc(uiT('cmpPanelClose')) + '">✕</button></div>';
    var win = (ctxData && ctxData.capacity > 0) ? cmpFmtTokShort(ctxData.capacity) + ' tok' : '—';
    html += '<div class="zp-cp-row"><div><div class="zp-cp-lab">' + wbEsc(uiT('cmpThresholdLab')) + '</div>' +
      '<div class="zp-cp-hint">' + (thr != null && ctxData && ctxData.capacity > 0
        ? wbEsc(uiTF('cmpThresholdHint', {
            tok: thr.toLocaleString('en-US'),
            win: win,
            pct: Math.round((thr / ctxData.capacity) * 1000) / 10,
          }))
        : wbEsc(uiT('cmpThresholdNone'))) + '</div></div>' +
      (thr != null ? '<span class="zp-cp-val">' + wbEsc(cmpFmtTokShort(thr) + (ctxData && ctxData.capacity > 0
        ? ' / ' + (Math.round((thr / ctxData.capacity) * 1000) / 10) + '%' : '')) + '</span>' : '') + '</div>';
    var warn = cmpWarnPct();
    var seg = function (v, lab) {
      return '<button type="button" data-zp-warn="' + v + '" class="' +
        ((cmpWarnOff() ? 'off' : String(warn)) === v ? 'on' : '') + '">' + wbEsc(lab) + '</button>';
    };
    html += '<div class="zp-cp-row"><div><div class="zp-cp-lab">' + wbEsc(uiT('cmpWarnLineLab')) + '</div>' +
      '<div class="zp-cp-hint">' + wbEsc(uiT('cmpWarnLineHint')) + '</div></div>' +
      '<span class="zp-cp-segs" data-zp-warnsegs>' + seg('80', '80%') + seg('90', '90%') + seg('95', '95%') + seg('off', 'off') + '</span></div>';
    var n = cmpRecentCount(cp);
    html += '<div class="zp-cp-row" style="display:block"><div class="zp-cp-lab" style="margin-bottom:4px">' +
      wbEsc(uiT('cmpHistoryLab')) + ' <span style="font-weight:400;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)">' +
      wbEsc(n > 0 ? uiTF('cmpHistorySession', { n: n }) : '') + '</span></div>' +
      cmpPanelHistoryHtml(cp) + '</div>';
    card.innerHTML = html;
    var x = card.querySelector('[data-zp-cmp-x]');
    if (x) x.addEventListener('click', function (e) { e.stopPropagation(); cmpPanelClose(); });
    var segs = card.querySelector('[data-zp-warnsegs]');
    if (segs) segs.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-zp-warn]') : null;
      if (!b) return;
      e.stopPropagation();
      cmpSetWarn(b.getAttribute('data-zp-warn'));
      var pop = document.getElementById('zprism-vial-pop');
      if (pop && pop._zpvc) {
        cmpWarnMarkSync(pop._zpvc);
        cmpBadgeSync(pop._zpvc);
      }
      cmpPanelRender(card);
    });
    /* fourth section (v0.21.1 C-case): CTA + inline confirm bar, injected by
     * 08j so the panel stays informational-only when 08j is absent */
    if (typeof cmpSubmitPanelSection === 'function') cmpSubmitPanelSection(card);
  }

  /* ---- stacking placement (v0.21.2, shared with 08j) ---------------------
   * Both compact floaters stack ON the vial popover (user-picked scheme,
   * 2026-12-05): horizontally right-aligned INSIDE the pop's span — the
   * card's right edge may not stick out past the pop's right edge (the old
   * viewport-center placement clipped card text against sibling windows) —
   * vertically hanging from just below the pop's header block and allowed
   * to extend past the pop's bottom edge (mirrors the 08d sub-card hang).
   * Falls back to the old bottom-right corner when the pop is closed. */
  function cmpStackPlace(card) {
    var pop = document.getElementById('zprism-vial-pop');
    var pr = (pop && pop.style.display === 'block') ? pop.getBoundingClientRect() : null;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var cw = card.offsetWidth || Math.min(476, vw - 20);
    var ch = card.offsetHeight || 320;
    var x, y;
    if (pr && pr.width > 0) {
      /* right edges aligned, clamped so the card never pokes out of the
       * pop's left edge either (floor = pr.left: a pop-width card aligns
       * exactly, narrower cards hug right) */
      x = Math.max(pr.left, Math.min(pr.right - cw, vw - cw - 10));
      /* hang below the header row (~56px into the pop), then keep the whole
       * card on-screen; only clamp back INSIDE the pop bottom when the
       * viewport has no room below it at all */
      y = pr.top + 56;
      if (y + ch > vh - 10) {
        y = Math.max(pr.top + 44, Math.min(vh - ch - 10, pr.bottom - ch));
      }
    } else {
      x = vw - cw - 16;
      y = vh - ch - 80;
    }
    card.style.left = Math.round(Math.max(8, x)) + 'px';
    card.style.top = Math.round(Math.max(8, y)) + 'px';
  }

  function cmpPanelPlace() {
    var card = document.getElementById('zprism-compact-card');
    if (card) cmpStackPlace(card);
  }

  function cmpPanelOpen() {
    /* v0.21.2 stacking: the panel coexists with the confirm card (08j) and
     * the 08d/08g sibling cards — opening it never closes the others */
    if (typeof ctxAuditCardClose === 'function') ctxAuditCardClose();
    var card = cmpPanelBuild();
    cmpPanelRender(card);
    zpFloatRaise(card);   // v0.21.3: re-opening an already-built panel must paint above the confirm card
    card.classList.add('open');
    cmpPanelPlace();
  }

  function cmpPanelClose() {
    var card = document.getElementById('zprism-compact-card');
    if (card) card.classList.remove('open');
  }

  function cmpPanelToggle() {
    var card = document.getElementById('zprism-compact-card');
    if (card && card.classList.contains('open')) cmpPanelClose();
    else cmpPanelOpen();
  }

  function cmpPanelRefreshIfOpen() {
    var card = document.getElementById('zprism-compact-card');
    if (!card || !card.classList.contains('open')) return;
    cmpPanelRender(card);
    cmpPanelPlace();
  }

  /* outside pointerdown closes the panel (never Escape — host shortcut red line).
   * Wired lazily on first panel build, NOT at module eval: a same-version
   * touch() re-eval must not allocate an extra document listener (the
   * persist-orphan F2 zero-allocation gate counts per-generation listeners). */
  function cmpWireOutsideClose() {
    if (CMP_STATE.wired) return;
    CMP_STATE.wired = true;
    zpAddListener(document, 'pointerdown', function (e) {
      var card = document.getElementById('zprism-compact-card');
      if (!card || !card.classList.contains('open')) return;
      if (card.contains(e.target)) return;
      var pop = document.getElementById('zprism-vial-pop');
      var badge = document.querySelector('#zprism-vial-pop [data-zp-cmp-badge]');
      if (badge && badge.contains(e.target)) return;
      if (pop && pop.contains(e.target)) return;
      /* stacked siblings: the confirm card (08j) rides on the same pop —
       * a pointerdown on it must not close this panel (and 08j mirrors) */
      var sub = document.getElementById('zprism-compact-submit');
      if (sub && sub.contains(e.target)) return;
      cmpPanelClose();
    }, true);
    zpAddDisposer(function () {
      CMP_STATE.wired = false;
      CMP_STATE.lastDoneAt = 0;
    });
  }

  /* ---- data hooks -------------------------------------------------------- */

  /* called from 08b renderVialPop's chrome section (title row + warn mark) */
  function cmpSyncChrome(refs) {
    cmpBadgeSync(refs);
    cmpWarnMarkSync(refs);
    cmpPanelRefreshIfOpen();
  }

  /* called from 19-api setData after compactData assignment: a fresh push
   * with a newly completed event re-arms the done-flash window */
  function cmpOnDataPush() {
    /* a real data push ends the local submit pulse (08j C-case) */
    if (typeof cmpBadgePulseActive === 'function') CMP_SUBMIT_STATE.pulseUntil = 0;
    var ev = cmpLatest(compactData);
    if (ev && ev.status === 'completed' && ev.at && Date.now() - ev.at <= CMP_DONE_FLASH_MS) {
      CMP_STATE.lastDoneAt = ev.at;
    }
    vialRefreshOpenPop();
  }
  /* ---- compaction submit flow (v0.21.1, C-case) -------------------------
   * "Confirm-to-submit" on top of 08i's badge/panel (poc/compact-submit-
   * preview/c-hybrid.html, user-picked C): the badge becomes an action
   * entry (idle/warn click → centered confirm card), the compaction panel
   * gains a fourth section (full-width CTA → inline confirm bar), and both
   * entries funnel into ONE submit channel.
   *
   * Submit channel (clean-room re-implementation of the upstream plugin's
   * approach, from public DOM/fiber observation only):
   *   1. Primary: the fiber `memoizedProps` on the host context-usage
   *      trigger button carries the SessionPane's programmatic compaction
   *      entry `onSendCompressionCommand("/compact")` — same chain as
   *      typing /compact by hand, leaves the composer untouched, queues
   *      behind a streaming turn. Resolved ONCE at card-open time (the
   *      trigger may be unmounted by Radix by confirm time; re-resolving
   *      then would degrade to "nearest to viewport top-left" and could
   *      hit the wrong pane in split view).
   *   2. Fallback (fiber channel missing): the official E2E bridge
   *      `__zcodeLexicalInputE2E.setText("/compact")` + composer send
   *      button. Lexical contenteditable direct DOM writes do NOT reach
   *      EditorState, so the fallback always goes through the bridge, and
   *      it is gated: stop button visible / send disabled / draft non-empty
   *      → refuse with a red error, leaving no residue.
   * Red lines honored: never synthesizes Escape (card closes via outside
   * pointerdown + cancel button), never touches composer drafts outside
   * the gated fallback, errors never silent (card stays open, red text).
   * New mountables swept symmetrically: #zprism-compact-submit +
   * [data-zp-cmp-submit] (01-core zpSweepStale + daemon UNMOUNT_SNIPPET).
   * v0.21.2 stacking: the card anchors to the vial popover via 08i's
   * cmpStackPlace (right-aligned inside the pop span, hanging below the
   * header) and COEXISTS with the panel — cmpPanelOpen no longer closes
   * this card, so the 「查看压缩面板」 link keeps it underneath. */
  var CMP_SUBMIT_FIBER_DEPTH = 60;
  var CMP_SUBMIT_STATE = { wired: false, card: null, anchor: null, fn: null, pulseUntil: 0 };

  var CMP_SUBMIT_CSS =
    '#zprism-compact-submit{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;' +
    'width:min(420px,calc(100vw - 20px));padding:14px 16px 14px;border-radius:14px;' +
    'font:11.5px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'font-variant-numeric:tabular-nums;color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);' +
    'box-shadow:var(--zp-pop-shadow,0 18px 48px rgba(0,0,0,.48));' +
    'backdrop-filter:blur(18px) saturate(1.2);-webkit-backdrop-filter:blur(18px) saturate(1.2);' +
    'user-select:none;-webkit-user-select:none}' +
    '#zprism-compact-submit.open{display:grid;gap:8px}' +
    '#zprism-compact-submit .zp-cs-title{font-size:12.5px;font-weight:700}' +
    '#zprism-compact-submit .zp-cs-body{font-size:11.5px;line-height:1.55}' +
    '#zprism-compact-submit .zp-cs-body b{font-weight:700;font-variant-numeric:tabular-nums}' +
    '#zprism-compact-submit .zp-cs-hint{font-size:10.5px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
    '#zprism-compact-submit .zp-cs-err{display:none;font-size:11px;color:var(--color-destructive,#ef4444)}' +
    '#zprism-compact-submit .zp-cs-err.on{display:block}' +
    '#zprism-compact-submit .zp-cs-link{all:unset;box-sizing:border-box;font-size:11px;font-weight:600;cursor:pointer;' +
    'width:fit-content;color:var(--color-brand,#2dd4bf)}' +
    '#zprism-compact-submit .zp-cs-link:hover{text-decoration:underline}' +
    '#zprism-compact-submit .zp-cs-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:2px}' +
    '#zprism-compact-submit button.zp-cs-btn{all:unset;box-sizing:border-box;cursor:pointer;padding:5px 14px;' +
    'border-radius:8px;font-size:11.5px;font-weight:600;' +
    'color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 16%,transparent)}' +
    '#zprism-compact-submit button.zp-cs-btn:hover{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 13%,transparent)}' +
    '#zprism-compact-submit button.zp-cs-btn.primary{color:var(--color-background,#0a0a0a);' +
    'background:var(--color-brand,#2dd4bf);border-color:transparent}' +
    '#zprism-compact-submit button.zp-cs-btn.primary:disabled{opacity:.55;cursor:default}' +
    '#zprism-compact-submit button.zp-cs-btn.danger{color:var(--color-background,#0a0a0a);' +
    'background:var(--color-destructive,#ef4444);border-color:transparent}' +
    /* panel fourth section: full-width CTA + inline confirm bar */
    '#zprism-compact-card .zp-cs-secwrap{display:grid;gap:8px;margin-top:2px;padding-top:8px;' +
    'border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent)}' +
    '#zprism-compact-card .zp-cs-cta{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:8px;' +
    'width:100%;cursor:pointer;padding:8px 12px;border-radius:10px;font-size:12px;font-weight:700;' +
    'color:var(--color-background,#0a0a0a);background:var(--color-brand,#2dd4bf);' +
    'justify-content:center}' +
    '#zprism-compact-card .zp-cs-cta:hover{filter:brightness(1.08)}' +
    '#zprism-compact-card .zp-cs-inline{display:none;gap:6px;padding:8px 9px;border-radius:10px;' +
    'font-size:11px;line-height:1.5;' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-destructive,#ef4444) 24%,transparent)}' +
    '#zprism-compact-card .zp-cs-inline.on{display:grid}' +
    '#zprism-compact-card .zp-cs-inline .zp-cs-ierr{display:none;font-size:10.5px;color:var(--color-destructive,#ef4444)}' +
    '#zprism-compact-card .zp-cs-inline .zp-cs-ierr.on{display:block}' +
    '#zprism-compact-card .zp-cs-inline .zp-cs-ifoot{display:flex;justify-content:flex-end;gap:8px}' +
    '#zprism-compact-card button.zp-cs-btn{all:unset;box-sizing:border-box;cursor:pointer;padding:4px 12px;' +
    'border-radius:8px;font-size:11px;font-weight:600;color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 16%,transparent)}' +
    '#zprism-compact-card button.zp-cs-btn.danger{color:var(--color-background,#0a0a0a);background:var(--color-destructive,#ef4444);border-color:transparent}' +
    '#zprism-compact-card button.zp-cs-btn.danger:disabled{opacity:.55;cursor:default}' +
    '@media (max-width:440px){#zprism-compact-submit{width:calc(100vw - 20px);padding:12px 13px}}';

  /* ---- submit channel ---------------------------------------------------- */

  /* fiber walker: nearest visible trigger button by rect-center distance
   * (hidden panes excluded — split view picks each pane's own fiber) */
  function cmpSubmitNearest(anchorEl, sel) {
    var list = [], r0 = null;
    try {
      list = document.querySelectorAll(sel);
      r0 = anchorEl && anchorEl.getBoundingClientRect ? anchorEl.getBoundingClientRect() : null;
    } catch (e) { return null; }
    var best = null, bd = Infinity;
    var cx = r0 ? r0.left + r0.width / 2 : 0;
    var cy = r0 ? r0.top + r0.height / 2 : 0;
    for (var i = 0; i < list.length; i++) {
      var r = null;
      try { r = list[i].getBoundingClientRect(); } catch (e2) {}
      if (!r || r.width <= 0 || r.height <= 0) continue;
      var dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy;
      var d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = list[i]; }
    }
    return best;
  }

  /* walk __reactFiber$ .return up to CMP_SUBMIT_FIBER_DEPTH looking for a
   * memoizedProps[prop] function (SessionPane programmatic entry residue) */
  function cmpSubmitFiberProp(el, prop) {
    try {
      var ks = Object.keys(el), fk = '';
      for (var i = 0; i < ks.length; i++) {
        if (ks[i].indexOf('__reactFiber$') === 0) { fk = ks[i]; break; }
      }
      if (!fk) return null;
      var f = el[fk], n = 0;
      while (f && n++ < CMP_SUBMIT_FIBER_DEPTH) {
        if (f.memoizedProps && typeof f.memoizedProps[prop] === 'function') return f.memoizedProps[prop];
        f = f.return;
      }
    } catch (e) {}
    return null;
  }

  /* resolve the primary submit fn — called ONLY at card-open time */
  function cmpSubmitResolve(anchorEl) {
    CMP_SUBMIT_STATE.fn = null;
    try {
      var trig = cmpSubmitNearest(anchorEl, '[data-testid="chat-context-usage-trigger"]');
      CMP_SUBMIT_STATE.fn = trig ? cmpSubmitFiberProp(trig, 'onSendCompressionCommand') : null;
    } catch (e) { CMP_SUBMIT_STATE.fn = null; }
  }

  /* composer truth helpers for the fallback gate (and busy error) */
  function cmpSubmitComposer() {
    try { return document.querySelector('[data-testid="v4-composer-input"]'); } catch (e) { return null; }
  }
  function cmpSubmitBusyHost() {
    try { return !!document.querySelector('[data-testid="v4-stop"]'); } catch (e) { return false; }
  }

  /* submit: returns '' on success, else an i18n error string.
   * Primary = cached fiber fn("/compact"); fallback = E2E bridge + send. */
  function cmpSubmitSend() {
    if (cmpSubmitBusyHost()) return uiT('cmpSubmitErrBusy');
    if (CMP_SUBMIT_STATE.fn) {
      try { CMP_SUBMIT_STATE.fn('/compact'); return ''; } catch (e) { CMP_SUBMIT_STATE.fn = null; }
    }
    var input = cmpSubmitComposer();
    var api = null;
    try { api = input ? input.__zcodeLexicalInputE2E : null; } catch (e) {}
    if (input && api && input.getAttribute('data-e2e-lexical-bridge') === 'ready') {
      try {
        var send = document.querySelector('[data-testid="v4-composer-send"]');
        if (!send || send.disabled) return uiT('cmpSubmitErrSend');
        var draft = '';
        try { draft = String(api.getText() || ''); } catch (e2) {}
        if (draft.replace(/\s+/g, '')) return uiT('cmpSubmitErrDraft');
        api.setText('/compact');
        send.click();
        return '';
      } catch (e3) { return uiT('cmpSubmitErrRetry'); }
    }
    return uiT('cmpSubmitErrChannel');
  }

  /* ---- confirm card (body-mounted, outside-pointerdown close) ------------ */

  function cmpSubmitCardEnsure() {
    cmpSubmitWireOutsideClose();   // outside-pointerdown close guard (lazy, once)
    var card = document.getElementById('zprism-compact-submit');
    if (card) return card;
    if (!document.getElementById('zprism-compact-submit-style')) {
      var st = document.createElement('style');
      st.id = 'zprism-compact-submit-style';
      st.textContent = CMP_SUBMIT_CSS;
      document.documentElement.appendChild(st);
    }
    card = document.createElement('div');
    card.id = 'zprism-compact-submit';
    card.setAttribute('data-zp-cmp-submit', '1');
    document.documentElement.appendChild(card);
    card.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    return card;
  }

  function cmpSubmitUsage() {
    /* used/total truth from the nearest trigger's aria-label (same source
     * 08b uses for the vial header); falls back to the vial ctx values */
    var trig = null;
    try { trig = cmpSubmitNearest(document.getElementById('zprism-vial-pop'), '[data-testid="chat-context-usage-trigger"]'); } catch (e) {}
    var label = trig ? String(trig.getAttribute('aria-label') || '') : '';
    var m = label.match(/([\d,，]+)\s*\/\s*(?:总量\s*)?([\d,，]+)/) ||
            label.match(/([\d,]+)\s+of\s+([\d,]+)/i);
    if (m) {
      return {
        used: m[1].replace(/[，,]/g, ''),
        total: m[2].replace(/[，,]/g, ''),
        real: true,
      };
    }
    var c = ctxData;
    if (c && c.capacity > 0) {
      return { used: c.tokens.toLocaleString('en-US'), total: c.capacity.toLocaleString('en-US'), real: false };
    }
    return null;
  }

  function cmpSubmitCardRender(card) {
    var u = cmpSubmitUsage();
    var body = u
      ? uiTF('cmpSubmitBody', { used: u.used, total: u.total })
      : uiT('cmpSubmitBodyPlain');
    var html = '<div class="zp-cs-title">' + wbEsc(uiT('cmpSubmitTitle')) + '</div>' +
      '<div class="zp-cs-body"><b>' + wbEsc(uiT('cmpSubmitBody').split('.')[0].replace('{used}', u ? u.used : '—').replace('{total}', u ? u.total : '—')) + '</b>' +
      '<span>' + wbEsc(uiT('cmpSubmitBodyPlain')) + '</span></div>' +
      '<div class="zp-cs-hint">' + wbEsc(uiT('cmpSubmitHint')) + '</div>' +
      '<div class="zp-cs-err" data-zp-cs-err></div>' +
      '<a class="zp-cs-link" href="javascript:void(0)" data-zp-cs-link>' + wbEsc(uiT('cmpSubmitPanelLink')) + '</a>' +
      '<div class="zp-cs-foot"><button type="button" class="zp-cs-btn" data-zp-cs-cancel>' + wbEsc(uiT('cmpSubmitCancel')) + '</button>' +
      '<button type="button" class="zp-cs-btn primary" data-zp-cs-ok>' + wbEsc(uiT('cmpSubmitConfirm')) + '</button></div>';
    card.innerHTML = html;
    var ok = card.querySelector('[data-zp-cs-ok]');
    var cancel = card.querySelector('[data-zp-cs-cancel]');
    var link = card.querySelector('[data-zp-cs-link]');
    var err = card.querySelector('[data-zp-cs-err]');
    if (ok) ok.addEventListener('click', function () {
      if (ok.disabled) return;
      ok.disabled = true;
      var fail = cmpSubmitSend();
      if (fail) {
        ok.disabled = false;
        err.textContent = fail;
        err.classList.add('on');
        return;
      }
      cmpSubmitCardClose();
      cmpBadgePulseBusy();
    });
    if (cancel) cancel.addEventListener('click', function (e) { e.stopPropagation(); cmpSubmitCardClose(); });
    if (link) link.addEventListener('click', function (e) {
      e.stopPropagation();
      /* v0.21.2 stacking: keep this card open underneath the panel — the
       * panel renders on top (later DOM order) and both close independently */
      cmpPanelOpen();
    });
  }

  function cmpSubmitCardOpen() {
    if (typeof ctxAuditCardClose === 'function') ctxAuditCardClose();
    var card = cmpSubmitCardEnsure();
    CMP_SUBMIT_STATE.card = card;
    CMP_SUBMIT_STATE.anchor = null;
    cmpSubmitResolve(document.getElementById('zprism-vial-pop'));   // fiber fn resolved ONCE at open time
    cmpSubmitCardRender(card);
    zpFloatRaise(card);   // v0.21.3: symmetric raise — re-opening the card paints it above the panel again
    card.classList.add('open');
    /* stack on the vial popover (08i cmpStackPlace): right-aligned inside
     * the pop span, hanging below its header — not viewport-center */
    if (typeof cmpStackPlace === 'function') cmpStackPlace(card);
  }

  function cmpSubmitCardClose() {
    var card = document.getElementById('zprism-compact-submit');
    if (card) card.classList.remove('open');
    CMP_SUBMIT_STATE.card = null;
    CMP_SUBMIT_STATE.anchor = null;
    CMP_SUBMIT_STATE.fn = null;
  }

  function cmpSubmitCardToggle() {
    var card = document.getElementById('zprism-compact-submit');
    if (card && card.classList.contains('open')) cmpSubmitCardClose();
    else cmpSubmitCardOpen();
  }

  /* outside pointerdown closes the confirm card — same lazy-wire pattern as
   * 08i (no extra document listener on a same-generation touch()) */
  function cmpSubmitWireOutsideClose() {
    if (CMP_SUBMIT_STATE.wired) return;
    CMP_SUBMIT_STATE.wired = true;
    zpAddListener(document, 'pointerdown', function (e) {
      var card = document.getElementById('zprism-compact-submit');
      if (!card || !card.classList.contains('open')) return;
      if (card.contains(e.target)) return;
      var pop = document.getElementById('zprism-vial-pop');
      var badge = document.querySelector('#zprism-vial-pop [data-zp-cmp-badge]');
      if (badge && badge.contains(e.target)) return;
      if (pop && pop.contains(e.target)) return;
      /* stacked sibling: the compaction panel rides on the same pop —
       * a pointerdown on it must not close this card (08i mirrors) */
      var panel = document.getElementById('zprism-compact-card');
      if (panel && panel.contains(e.target)) return;
      cmpSubmitCardClose();
    }, true);
    zpAddDisposer(function () { CMP_SUBMIT_STATE.wired = false; });
  }

  /* ---- panel fourth section ---------------------------------------------- */

  /* inject the CTA row into the compaction panel history section's tail;
   * called from 08i cmpPanelRender via cmpSubmitPanelSection(card) */
  function cmpSubmitPanelSection(card) {
    if (!card) return;
    var old = card.querySelector('[data-zp-cs-sec]');
    if (old) old.remove();
    var sec = document.createElement('div');
    sec.className = 'zp-cp-row';
    sec.style.display = 'block';
    /* all data-zp-cs-* hooks ride on innerHTML inside #zprism-compact-card
     * (removed wholesale with the card) — no setAttribute, keeping the
     * sweep-ratchet attr inventory untouched */
    sec.innerHTML = '<div data-zp-cs-sec="1" class="zp-cs-secwrap">' +
      '<button type="button" class="zp-cs-cta" data-zp-cs-cta>' + wbEsc(uiT('cmpSubmitCta')) + '</button>' +
      '<div class="zp-cs-inline" data-zp-cs-inline>' +
      '<div>' + wbEsc(uiT('cmpSubmitInlineAsk')) + '</div>' +
      '<div class="zp-cs-ierr" data-zp-cs-ierr></div>' +
      '<div class="zp-cs-ifoot"><button type="button" class="zp-cs-btn" data-zp-cs-icancel>' + wbEsc(uiT('cmpSubmitCancel')) + '</button>' +
      '<button type="button" class="zp-cs-btn danger" data-zp-cs-iok>' + wbEsc(uiT('cmpSubmitInlineOk')) + '</button></div></div></div>';
    card.appendChild(sec);
    sec = sec.querySelector('[data-zp-cs-sec]');
    var cta = sec.querySelector('[data-zp-cs-cta]');
    var bar = sec.querySelector('[data-zp-cs-inline]');
    var ierr = sec.querySelector('[data-zp-cs-ierr]');
    var iok = sec.querySelector('[data-zp-cs-iok]');
    var icancel = sec.querySelector('[data-zp-cs-icancel]');
    if (cta) cta.addEventListener('click', function (e) {
      e.stopPropagation();
      cmpSubmitResolve(document.getElementById('zprism-compact-card'));
      bar.classList.add('on');
      ierr.classList.remove('on');
      if (iok) iok.disabled = false;
    });
    if (icancel) icancel.addEventListener('click', function (e) {
      e.stopPropagation();
      bar.classList.remove('on');
      ierr.classList.remove('on');
    });
    if (iok) iok.addEventListener('click', function () {
      if (iok.disabled) return;
      iok.disabled = true;
      var fail = cmpSubmitSend();
      if (fail) {
        iok.disabled = false;
        ierr.textContent = fail;
        ierr.classList.add('on');
        return;
      }
      bar.classList.remove('on');
      ierr.classList.remove('on');
      cmpBadgePulseBusy();
    });
  }

  /* ---- badge click rewiring ----------------------------------------------- */

  /* the 08i badge click opens the panel; C-case: idle/warn click opens the
   * confirm card instead. 08i keeps calling cmpPanelToggle for busy/live
   * states and the panel's own ⚙-adjacent entries. */
  function cmpSubmitBadgeClick(e, refs) {
    e.stopPropagation();
    var pct = ctxData ? ctxPct(ctxData) : 0;
    var st = cmpBadgeState(compactData, pct);
    if (st === 'busy' || st === 'live') { cmpPanelToggle(); return; }
    cmpSubmitCardToggle();
  }

  /* busy pulse for the simulated submit: the real host compaction pushes a
   * running event via setCompaction; the local pulse covers the gap between
   * submit and the next data push so the badge never lies idle after a
   * confirmed submit. Cleared by the next real data push (cmpOnDataPush). */
  var CMP_SUBMIT_PULSE_MS = 240000;   // 4 min: longest expected compaction
  function cmpBadgePulseBusy() {
    CMP_SUBMIT_STATE.pulseUntil = Date.now() + CMP_SUBMIT_PULSE_MS;
    var pop = document.getElementById('zprism-vial-pop');
    if (pop && pop._zpvc) cmpBadgeSync(pop._zpvc);
    vialRefreshOpenPop();
  }
  function cmpBadgePulseActive() {
    return CMP_SUBMIT_STATE.pulseUntil && Date.now() <= CMP_SUBMIT_STATE.pulseUntil;
  }
  /* ---- 08k-ctx-audit-card: stacked tool-waste & synthetic injection card -
   * Mirrors 08i (#zprism-compact-card) + 08d (#zprism-subagent-card):
   *   • Anchored onto #zprism-vial-pop via cmpStackPlace (right-aligned inside
   *     pop span, top = pop.top + 56px, extending past bottom).
   *   • Two segmented tabs: Tool Schemas (unused count + per-turn token waste)
   *     and Injections (synthetic:true parts grouped or timeline with snippet
   *     preview).
   *   • Pure declarations at top level (document-start safe); zero bare colors;
   *     outside pointerdown closes (never synthetic Escape). */

  var CTX_AUDIT_STATE = {
    tab: 'waste',       // 'waste' | 'inject'
    sort: 'waste',      // 'waste' | 'size' | 'calls'
    onlyUnused: false,
    injMode: 'grouped', // 'grouped' | 'timeline'
    expandedIdx: -1,
    wired: false
  };

  var CTX_AUDIT_CSS =
    '#zprism-ctx-audit-card{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;' +
    'width:min(476px,calc(100vw - 20px));padding:12px 14px 13px;border-radius:14px;' +
    'font:11.5px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'font-variant-numeric:tabular-nums;color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);' +
    'box-shadow:var(--zp-pop-shadow,0 18px 48px rgba(0,0,0,.48));' +
    'backdrop-filter:blur(18px) saturate(1.2);-webkit-backdrop-filter:blur(18px) saturate(1.2);' +
    'user-select:none;-webkit-user-select:none}' +
    '#zprism-ctx-audit-card.open{display:grid;gap:8px}' +
    '#zprism-ctx-audit-card .zp-ca-head{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
    '#zprism-ctx-audit-card .zp-ca-hleft{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}' +
    '#zprism-ctx-audit-card .zp-ca-title{font-size:12px;font-weight:700;white-space:nowrap}' +
    '#zprism-ctx-audit-card .zp-ca-segs{display:inline-flex;gap:2px;padding:2px;border-radius:9px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 6%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-segs button{all:unset;box-sizing:border-box;padding:2px 9px;border-radius:7px;' +
    'font-size:11px;cursor:pointer;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 60%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-segs button.on{color:var(--color-foreground,#e5e5e5);font-weight:600;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-hright{display:inline-flex;align-items:center;gap:6px;flex:none}' +
    '#zprism-ctx-audit-card .zp-ca-insp{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:3px;' +
    'padding:0 8px;height:22px;border-radius:999px;font-size:10.5px;font-weight:600;cursor:pointer;' +
    'color:var(--color-brand,#2dd4bf);background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 34%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-insp:hover{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 70%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-x{all:unset;box-sizing:border-box;width:22px;height:22px;border-radius:999px;flex:none;' +
    'cursor:pointer;font-size:11px;text-align:center;line-height:22px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 60%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-sum{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;' +
    'padding:6px 9px;border-radius:9px;font-size:11px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-sum b.warn{color:var(--color-warning,#f59e0b)}' +
    '#zprism-ctx-audit-card .zp-ca-sum b.brand{color:var(--color-brand,#2dd4bf)}' +
    '#zprism-ctx-audit-card .zp-ca-ctrl{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:10.5px}' +
    '#zprism-ctx-audit-card .zp-ca-pills{display:inline-flex;gap:4px;flex-wrap:wrap}' +
    '#zprism-ctx-audit-card .zp-ca-pill{all:unset;box-sizing:border-box;cursor:pointer;padding:2px 8px;border-radius:999px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 60%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-pill.on{color:var(--color-brand,#2dd4bf);font-weight:600;' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 40%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-chk{display:inline-flex;align-items:center;gap:4px;cursor:pointer;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-chk input{accent-color:var(--color-brand,#2dd4bf);margin:0}' +
    '#zprism-ctx-audit-card .zp-ca-list{display:grid;gap:5px;align-content:start;max-height:232px;overflow-y:auto;padding-right:2px}' +
    '#zprism-ctx-audit-card .zp-ca-list::-webkit-scrollbar{width:4px}' +
    '#zprism-ctx-audit-card .zp-ca-list::-webkit-scrollbar-thumb{border-radius:99px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 18%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-row{padding:6px 8px;border-radius:9px;display:grid;gap:4px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-row.warn{background:color-mix(in srgb,var(--color-warning,#f59e0b) 6%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 24%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-rtop{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
    '#zprism-ctx-audit-card .zp-ca-rleft{display:flex;align-items:center;gap:6px;min-width:0;flex:1}' +
    '#zprism-ctx-audit-card .zp-ca-tag{padding:0 5px;border-radius:5px;font-size:10px;font-weight:700;flex:none;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-tag.mcp{color:var(--color-brand,#2dd4bf);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 13%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-tag.warn{color:var(--color-warning,#f59e0b);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 14%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-name{font-size:11px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-ctx-audit-card .zp-ca-rright{display:flex;align-items:center;gap:6px;flex:none;font-size:11px}' +
    '#zprism-ctx-audit-card .zp-ca-bar{height:3px;border-radius:99px;overflow:hidden;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 9%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-bfill{height:100%;border-radius:99px;background:var(--color-brand,#2dd4bf)}' +
    '#zprism-ctx-audit-card .zp-ca-row.warn .zp-ca-bfill{background:var(--color-warning,#f59e0b)}' +
    '#zprism-ctx-audit-card .zp-ca-injbtn{all:unset;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;' +
    'gap:8px;width:100%;cursor:pointer;text-align:left}' +
    '#zprism-ctx-audit-card .zp-ca-snip{margin:4px 0 0;padding:6px 8px;border-radius:7px;font-size:10.5px;line-height:1.4;' +
    'font-family:ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word;' +
    'max-height:92px;overflow-y:auto;user-select:text;-webkit-user-select:text;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 72%,transparent);' +
    'background:color-mix(in srgb,var(--color-background,#0a0a0a) 55%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-empty{font-size:11px;padding:10px;border-radius:9px;display:grid;gap:6px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 58%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
    'border:1px dashed color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '@media (max-width:440px){#zprism-ctx-audit-card{width:calc(100vw - 20px);padding:10px 11px}}';

  function ctxAuditCatLabel(key) {
    var map = {
      skills: 'caCatSkills',
      instructions: 'caCatInstructions',
      deferred_tools: 'caCatDeferred',
      subagents: 'caCatSubagents',
      todowrite_nudge: 'caCatTodo',
      progress_nudge: 'caCatProgress',
      environment: 'caCatEnv',
      git_status: 'caCatGit',
      model_identity: 'caCatModel',
      date: 'caCatDate',
      other: 'caCatOther'
    };
    return uiT(map[key] || 'caCatOther');
  }

  function ctxAuditWireEvents() {
    if (CTX_AUDIT_STATE.wired) return;
    CTX_AUDIT_STATE.wired = true;
    zpAddListener(document, 'pointerdown', function (e) {
      var card = document.getElementById('zprism-ctx-audit-card');
      if (!card || !card.classList.contains('open')) return;
      if (card.contains(e.target)) return;
      var wBtn = document.getElementById('zp-v-audit-waste');
      var iBtn = document.getElementById('zp-v-audit-inj');
      if ((wBtn && wBtn.contains(e.target)) || (iBtn && iBtn.contains(e.target))) return;
      ctxAuditCardClose();
    }, true);
    zpAddListener(window, 'resize', function () {
      var card = document.getElementById('zprism-ctx-audit-card');
      if (card && card.classList.contains('open')) ctxAuditCardPlace(card);
    });
    zpAddDisposer(function () {
      CTX_AUDIT_STATE.wired = false;
      CTX_AUDIT_STATE.expandedIdx = -1;
    });
  }

  function ctxAuditCardBuild() {
    ctxAuditWireEvents();
    var card = document.getElementById('zprism-ctx-audit-card');
    if (card) return card;
    if (!document.getElementById('zprism-ctx-audit-style')) {
      var st = document.createElement('style');
      st.id = 'zprism-ctx-audit-style';
      st.textContent = CTX_AUDIT_CSS;
      document.documentElement.appendChild(st);
    }
    card = document.createElement('div');
    card.id = 'zprism-ctx-audit-card';
    document.documentElement.appendChild(card);
    card.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    return card;
  }

  function ctxAuditCardPlace(card) {
    if (!card) return;
    if (typeof cmpStackPlace === 'function') {
      cmpStackPlace(card);
      return;
    }
    var pop = document.getElementById('zprism-vial-pop');
    var pr = (pop && pop.style.display === 'block') ? pop.getBoundingClientRect() : null;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var cw = card.offsetWidth || Math.min(476, vw - 20);
    var ch = card.offsetHeight || 320;
    var x = pr ? Math.max(pr.left, Math.min(pr.right - cw, vw - cw - 10)) : (vw - cw - 16);
    var y = pr ? (pr.top + 56) : (vh - ch - 80);
    if (y + ch > vh - 10) y = Math.max(8, vh - ch - 10);
    card.style.left = Math.round(Math.max(8, x)) + 'px';
    card.style.top = Math.round(Math.max(8, y)) + 'px';
  }

  function ctxAuditWasteBodyHtml(cb) {
    var ta = cb && cb.toolAudit;
    if (!ta || !ta.available) {
      var used = (ta && Array.isArray(ta.usedOnly)) ? ta.usedOnly : [];
      var pills = used.map(function (u) {
        return '<span class="zp-ca-tag' + (u.mcp ? ' mcp' : '') + '">' + wbEsc(u.name) + ' ×' + Number(u.calls || 0) + '</span>';
      }).join(' ');
      return '<div class="zp-ca-empty"><strong>' + wbEsc(uiT('caPurgedTitle')) + '</strong>' +
        '<span>' + wbEsc(uiT('caPurgedHint')) + '</span>' +
        (pills ? '<div style="display:flex;flex-wrap:wrap;gap:4px">' + pills + '</div>' : '') + '</div>';
    }
    var raw = Array.isArray(ta.items) ? ta.items.slice() : [];
    var items = CTX_AUDIT_STATE.onlyUnused
      ? raw.filter(function (it) { return Number(it.calls || 0) === 0; })
      : raw;
    items.sort(function (a, b) {
      if (CTX_AUDIT_STATE.sort === 'waste') {
        var au = a.calls === 0 ? 0 : 1, bu = b.calls === 0 ? 0 : 1;
        if (au !== bu) return au - bu;
      } else if (CTX_AUDIT_STATE.sort === 'calls') {
        if ((b.calls || 0) !== (a.calls || 0)) return (b.calls || 0) - (a.calls || 0);
      }
      return (b.estTokens || 0) - (a.estTokens || 0);
    });
    var maxTok = 1;
    for (var m = 0; m < raw.length; m++) {
      if ((raw[m].estTokens || 0) > maxTok) maxTok = raw[m].estTokens;
    }
    var sumHtml = '<div class="zp-ca-sum"><span><b class="' + (ta.unusedCount > 0 ? 'warn' : 'brand') + '">' +
      wbEsc(uiTF('caWasteSum', { unused: ta.unusedCount, total: ta.totalTools, tok: vialFmtK1(ta.unusedEstTokens) })) +
      '</b></span><span style="opacity:.68">' + wbEsc(uiTF('caWasteTot', { tok: vialFmtK1(ta.totalEstTokens) })) + '</span></div>';

    var sortBtn = function (k, lab) {
      return '<button type="button" class="zp-ca-pill' + (CTX_AUDIT_STATE.sort === k ? ' on' : '') + '" data-ca-sort="' + k + '">' + wbEsc(uiT(lab)) + '</button>';
    };
    var ctrlHtml = '<div class="zp-ca-ctrl"><span class="zp-ca-pills">' +
      sortBtn('waste', 'caSortWaste') + sortBtn('size', 'caSortSize') + sortBtn('calls', 'caSortCalls') +
      '</span><label class="zp-ca-chk"><input type="checkbox" data-ca-unused' + (CTX_AUDIT_STATE.onlyUnused ? ' checked' : '') + '>' +
      '<span>' + wbEsc(uiT('caOnlyUnused')) + '</span></label></div>';

    if (!items.length) {
      return sumHtml + ctrlHtml + '<div class="zp-ca-empty">' + wbEsc(uiT('caWasteEmpty')) + '</div>';
    }
    var rows = items.map(function (it) {
      var isUn = Number(it.calls || 0) === 0;
      var wPct = Math.max(3, Math.round(((it.estTokens || 0) / maxTok) * 100));
      var cTxt = isUn ? uiT('caUnusedTag') : ('×' + Number(it.calls));
      return '<div class="zp-ca-row' + (isUn ? ' warn' : '') + '" data-ca-tool="' + wbEsc(it.name) + '">' +
        '<div class="zp-ca-rtop"><span class="zp-ca-rleft">' +
          '<span class="zp-ca-tag' + (it.mcp ? ' mcp' : '') + '">' + wbEsc(uiT(it.mcp ? 'caBadgeMcp' : 'caBadgeBuiltin')) + '</span>' +
          '<span class="zp-ca-name" title="' + wbEsc(it.name) + '">' + wbEsc(it.name) + '</span>' +
        '</span><span class="zp-ca-rright">' +
          '<span class="zp-ca-tag' + (isUn ? ' warn' : '') + '">' + wbEsc(cTxt) + '</span>' +
          '<b>≈' + wbEsc(vialFmtK1(it.estTokens)) + '</b>' +
        '</span></div>' +
        '<div class="zp-ca-bar"><div class="zp-ca-bfill" style="width:' + wPct + '%"></div></div></div>';
    }).join('');
    return sumHtml + ctrlHtml + '<div class="zp-ca-list">' + rows + '</div>';
  }

  function ctxAuditInjectBodyHtml(cb) {
    var inj = cb && cb.injectionSummary;
    if (!inj || !(inj.totalCount > 0)) {
      return '<div class="zp-ca-empty">' + wbEsc(uiT('caInjEmpty')) + '</div>';
    }
    var sumHtml = '<div class="zp-ca-sum"><span><b class="brand">' +
      wbEsc(uiTF('caInjSum', { n: inj.totalCount, tok: vialFmtK1(inj.estTokens) })) +
      '</b></span><span style="opacity:.68">' + wbEsc(uiT('caInjSource')) + '</span></div>';

    var modeBtn = function (k, lab) {
      return '<button type="button" class="' + (CTX_AUDIT_STATE.injMode === k ? 'on' : '') + '" data-ca-injmode="' + k + '">' + wbEsc(uiT(lab)) + '</button>';
    };
    var ctrlHtml = '<div class="zp-ca-ctrl"><span style="opacity:.62">' + wbEsc(uiT('caInjExpandTip')) + '</span>' +
      '<span class="zp-ca-segs">' + modeBtn('grouped', 'caInjGrouped') + modeBtn('timeline', 'caInjTimeline') + '</span></div>';

    var src = CTX_AUDIT_STATE.injMode === 'timeline'
      ? (Array.isArray(inj.recent) ? inj.recent : [])
      : (Array.isArray(inj.groups) ? inj.groups : []);

    var rows = src.map(function (item, idx) {
      var open = CTX_AUDIT_STATE.expandedIdx === idx;
      var cnt = Number(item.count || 1);
      var repHtml = cnt > 1
        ? '<span class="zp-ca-tag warn">' + wbEsc(uiTF('caInjRepeated', { n: cnt })) + '</span>'
        : '';
      var snipHtml = (open && item.preview)
        ? '<pre class="zp-ca-snip">' + wbEsc(item.preview) + '</pre>'
        : '';
      return '<div class="zp-ca-row" data-ca-inj-row="' + idx + '">' +
        '<button type="button" class="zp-ca-injbtn" data-ca-inj-idx="' + idx + '">' +
          '<span class="zp-ca-rleft"><span>' + (open ? '▾' : '▸') + '</span>' +
            '<span class="zp-ca-name">' + wbEsc(ctxAuditCatLabel(item.key)) + '</span>' + repHtml +
          '</span><span class="zp-ca-rright"><b>≈' + wbEsc(vialFmtK1(item.estTokens)) + '</b></span>' +
        '</button>' + snipHtml + '</div>';
    }).join('');
    return sumHtml + ctrlHtml + '<div class="zp-ca-list">' + rows + '</div>';
  }

  function ctxAuditCardRender(card) {
    var cb = (typeof ctxBreakData !== 'undefined') ? ctxBreakData : null;
    var tabBtn = function (k, lab) {
      return '<button type="button" class="' + (CTX_AUDIT_STATE.tab === k ? 'on' : '') + '" data-ca-tab="' + k + '">' + wbEsc(uiT(lab)) + '</button>';
    };
    var headHtml = '<div class="zp-ca-head"><div class="zp-ca-hleft">' +
      '<span class="zp-ca-title">' + wbEsc(uiT('caCardTitle')) + '</span>' +
      '<span class="zp-ca-segs">' + tabBtn('waste', 'caTabWaste') + tabBtn('inject', 'caTabInject') + '</span>' +
      '</div><div class="zp-ca-hright">' +
      '<button type="button" class="zp-ca-insp" data-ca-omni title="' + wbEsc(uiT('caOpenInspectorTip')) + '">' + wbEsc(uiT('caOpenInspector')) + '</button>' +
      '<button type="button" class="zp-ca-x" data-ca-close title="' + wbEsc(uiT('caCloseTip')) + '">✕</button>' +
      '</div></div>';

    var bodyHtml = CTX_AUDIT_STATE.tab === 'inject'
      ? ctxAuditInjectBodyHtml(cb)
      : ctxAuditWasteBodyHtml(cb);
    card.innerHTML = headHtml + bodyHtml;

    var closeBtn = card.querySelector('[data-ca-close]');
    if (closeBtn) closeBtn.addEventListener('click', function (e) { e.stopPropagation(); ctxAuditCardClose(); });
    var omniBtn = card.querySelector('[data-ca-omni]');
    if (omniBtn) omniBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof omniOpenContext === 'function') omniOpenContext(cb && cb.sessionId);
    });

    var tabs = card.querySelectorAll('[data-ca-tab]');
    for (var ti = 0; ti < tabs.length; ti++) {
      tabs[ti].addEventListener('click', function (e) {
        e.stopPropagation();
        CTX_AUDIT_STATE.tab = this.getAttribute('data-ca-tab') || 'waste';
        CTX_AUDIT_STATE.expandedIdx = -1;
        ctxAuditCardRender(card);
        ctxAuditCardPlace(card);
      });
    }
    var sorts = card.querySelectorAll('[data-ca-sort]');
    for (var si = 0; si < sorts.length; si++) {
      sorts[si].addEventListener('click', function (e) {
        e.stopPropagation();
        CTX_AUDIT_STATE.sort = this.getAttribute('data-ca-sort') || 'waste';
        ctxAuditCardRender(card);
        ctxAuditCardPlace(card);
      });
    }
    var chk = card.querySelector('[data-ca-unused]');
    if (chk) {
      chk.addEventListener('change', function (e) {
        e.stopPropagation();
        CTX_AUDIT_STATE.onlyUnused = Boolean(this.checked);
        ctxAuditCardRender(card);
        ctxAuditCardPlace(card);
      });
    }
    var injModes = card.querySelectorAll('[data-ca-injmode]');
    for (var mi = 0; mi < injModes.length; mi++) {
      injModes[mi].addEventListener('click', function (e) {
        e.stopPropagation();
        CTX_AUDIT_STATE.injMode = this.getAttribute('data-ca-injmode') || 'grouped';
        CTX_AUDIT_STATE.expandedIdx = -1;
        ctxAuditCardRender(card);
        ctxAuditCardPlace(card);
      });
    }
    var injBtns = card.querySelectorAll('[data-ca-inj-idx]');
    for (var ii = 0; ii < injBtns.length; ii++) {
      injBtns[ii].addEventListener('click', function (e) {
        e.stopPropagation();
        var idx = parseInt(this.getAttribute('data-ca-inj-idx'), 10);
        CTX_AUDIT_STATE.expandedIdx = (CTX_AUDIT_STATE.expandedIdx === idx) ? -1 : idx;
        ctxAuditCardRender(card);
        ctxAuditCardPlace(card);
      });
    }
  }

  function ctxAuditCardOpen(tab) {
    if (tab === 'waste' || tab === 'inject') CTX_AUDIT_STATE.tab = tab;
    if (typeof subCardClose === 'function') subCardClose();
    if (typeof bgqCardClose === 'function') bgqCardClose();
    if (typeof cmpPanelClose === 'function') cmpPanelClose();
    if (typeof cmpSubmitCardClose === 'function') cmpSubmitCardClose();
    var card = ctxAuditCardBuild();
    ctxAuditCardRender(card);
    zpFloatRaise(card);   // v0.21.3: raise above any same-tier floater created after the last open
    card.classList.add('open');
    ctxAuditCardPlace(card);
  }

  function ctxAuditCardClose() {
    var card = document.getElementById('zprism-ctx-audit-card');
    if (card) card.classList.remove('open');
  }

  function ctxAuditCardToggle(tab) {
    var card = document.getElementById('zprism-ctx-audit-card');
    if (card && card.classList.contains('open') && (!tab || CTX_AUDIT_STATE.tab === tab)) {
      ctxAuditCardClose();
    } else {
      ctxAuditCardOpen(tab || CTX_AUDIT_STATE.tab);
    }
  }

  function ctxAuditRefreshIfOpen() {
    var card = document.getElementById('zprism-ctx-audit-card');
    if (!card || !card.classList.contains('open')) return;
    ctxAuditCardRender(card);
    ctxAuditCardPlace(card);
  }

  /* ---- HUD session lanes (v0.22, C-case from poc/hud-tps-upgrade-preview)
   * Two swimlanes under the TODAY block: one per recent main conversation
   * (title / model-free path / last-segment tps / seg count / sparkline), the
   * focused one first. Subagent swarms never get their own lane (one task can
   * spawn a dozen child sessions) — they ride the parent lane as a compact
   * `run/total swarm` pill (3/5 semantics: running/total) that expands an
   * inline drawer with the per-agent rows. Deep details stay in the TPS
   * dashboard (08m) and the 08d subagent card; both consume the same
   * speed.subagents snapshot. Data source: d.catalog from the daemon push
   * (fetchSessionCatalog: watermark-cached read-only GROUP BY). Everything
   * degrades to "no lanes" on absence — the module never throws. */

  var LANES_SHOW = 2;       // visible lanes in the HUD body
  var LANE_SPARK_W = 54;    // sparkline svg width, px
  var LANE_SPARK_H = 16;
  var LANE_TITLE_MAX = 40;  // DOM-size guard only; CSS ellipsis does the trimming
  var LANE_DRAWER_MAX = 5;  // per-agent rows before "see the subagent card"

  function laneSparkSvg(pts) {
    if (!Array.isArray(pts) || pts.length < 2) return '';
    var vals = pts.map(function (p) { return Number(p.tps) || 0; });
    var max = Math.max.apply(null, vals);
    var min = Math.min.apply(null, vals);
    var span = max - min || 1;
    var w = LANE_SPARK_W, h = LANE_SPARK_H;
    var coords = vals.map(function (v, i) {
      return ((w * i) / (vals.length - 1)).toFixed(1) + ',' +
        (h - 2 - (h - 4) * (v - min) / span).toFixed(1);
    }).join(' ');
    return '<svg class="zp-lane-spark" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
      '<polyline points="' + coords + '" fill="none" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.2" opacity=".78"/>' +
      '</svg>';
  }

  function laneShortTitle(title, sid) {
    var t = String(title || '').trim();
    if (!t || t === '—') return sid ? sid.slice(5, 13) : '—';
    // only a DOM-size guard now: the fixed-width panel lets CSS ellipsis do the
    // visual truncation, so a real conversation name reaches the row intact
    return t.length > LANE_TITLE_MAX ? t.slice(0, LANE_TITLE_MAX - 1) + '…' : t;
  }

  function laneTpsText(lane) {
    var sp = lane && lane.speed;
    if (!sp) return null;
    // last completed segment wins (the "≈" semantics from the poc); fall back
    // to the session average only when no last-segment figure exists
    var v = (sp.lastTps != null && isFinite(sp.lastTps)) ? sp.lastTps : sp.sessionAvgTps;
    return (v != null && isFinite(v) && v > 0) ? Number(v).toFixed(1) : null;
  }

  function laneActive(lane) {
    var sid = zpReadSessionId();
    return Boolean(sid && lane && lane.sessionId === sid);
  }

  /* A lane is "working" when either leg burns: the main session itself, or its
   * subagent swarm — a paused main session keeps spending through its children.
   * Every generating surface (HUD dot, lane filter, dashboard chip, pool
   * filter, detail badge) reads this one predicate so they cannot diverge. */
  function laneGenLit(lane) {
    return Boolean(lane && (lane.generating || lane.subagentActive));
  }

  /* the swarm-only case deserves its own words: the tip would otherwise claim
   * a main-turn settle window that is exactly what has expired */
  function laneGenTip(lane) {
    return (lane && !lane.generating && lane.subagentActive)
      ? uiT('genSubTip') : uiT('dashChipGenTip');
  }

  function laneSwarmPillHtml(lane) {
    if (!(lane.subagentCount > 0)) return '';
    var running = Math.max(0, Number(lane.subagentRunning) || 0);
    var total = Number(lane.subagentCount);
    var tip = uiT('laneSwarmTip') + running + uiT('swarmOf') + total;
    if (lane.subagentTokens > 0) tip += ' · ' + fmt(lane.subagentTokens) + ' tok';
    // the count is in-flight child requests, which a child mid-tool-call has
    // none of; the run state follows the freshness flag instead of the count
    return '<span class="zp-lane-swarm' + (running > 0 || lane.subagentActive ? ' run' : '') + '" data-zp-swarm="1" title="' + wbEsc(tip) + '">' +
      '<i></i>' + running + uiT('swarmOf') + total + uiT('swarmUnit') + '›</span>';
  }

  function laneDrawerHtml(lane) {
    if (!(lane.subagentCount > 0)) return '';
    var agents = (speedData && Array.isArray(speedData.subagents)) ? speedData.subagents : [];
    if (!agents.length || !laneActive(lane)) {
      // swarm exists but per-agent rows only cover the focused session: keep
      // the drawer honest instead of showing another session's agents
      return '<div class="zp-lane-drawer" data-zp-lane-drawer="1">' +
        '<div class="zp-lane-draw-more">' + fmt(lane.subagentTokens) + ' tok</div></div>';
    }
    var rows = agents.slice(0, LANE_DRAWER_MAX).map(function (a) {
      var tps = (a.avgTps != null && isFinite(a.avgTps)) ? Number(a.avgTps).toFixed(1) : '—';
      var ctx = (a.ctx && a.ctx.usedPct != null && isFinite(a.ctx.usedPct))
        ? Math.round(a.ctx.usedPct) + '%' : '—';
      return '<div class="zp-lane-swrow' + (a.running ? ' run' : '') + '">' +
        '<span class="zp-lane-swdot"></span>' +
        '<span class="zp-lane-swname">' + wbEsc(subAgentShort(a.agent)) + '</span>' +
        '<span class="zp-lane-swtok">' + wbEsc(fmt(a.tokens)) + '</span>' +
        '<span class="zp-lane-swctx">ctx ' + wbEsc(ctx) + '</span>' +
        '<span class="zp-lane-swtps">' + wbEsc(tps) + '<small> t/s</small></span>' +
        '</div>';
    });
    var more = agents.length > LANE_DRAWER_MAX
      ? '<div class="zp-lane-draw-more">+' + (agents.length - LANE_DRAWER_MAX) + ' · 08d</div>'
      : '';
    return '<div class="zp-lane-drawer" data-zp-lane-drawer="1">' + rows.join('') + more + '</div>';
  }

  /* v0.22.x 两行泳道（POC B 案，随定宽面板一起改）：第一行 状态点 + 会话名 +
   * 蜂群胶囊，第二行 迷你曲线 + 末段 t/s + 段数/累计 tok。单行在 280px 里塞不
   * 下全部信息（溢出 53–100px 的成因就是这一行的 min-content 撑宽 grid 轨道），
   * 所以把第二行整条换行、左侧缩进 11px 对齐会话名，而不是砍 spark 或段数。 */
  function laneHtml(lane, idx) {
    var cls = 'zp-lane' + (idx === 0 ? ' first' : '');
    if (laneActive(lane)) cls += ' cur';
    var tps = laneTpsText(lane);
    var segs = (lane.speed && lane.speed.sampleCount > 0) ? lane.speed.sampleCount : null;
    var meta = '<div class="zp-lane-meta">' + (segs ? segs + uiT('laneSegsSuffix') : '') +
      (lane.subagentCount > 0 ? uiT('laneCumSuffix') + fmt(lane.subagentTokens) : '') + '</div>';
    var tpsHtml = tps
      ? '<div class="zp-lane-tps" title="' + wbEsc(uiT('metricScopeTip')) + '"><b>' + tps + '</b><small> t/s</small></div>'
      : '';
    var right = '<div class="zp-lane-right">' + tpsHtml + (tps ? meta : '<div class="zp-lane-meta">—</div>') + '</div>';
    var genLit = laneGenLit(lane);
    var genDot = '<span class="zp-lane-dot' + (genLit ? ' gen' : '') + '"' + (genLit ? ' title="' + wbEsc(laneGenTip(lane)) + '"' : '') + '></span>';
    var title = wbEsc(laneShortTitle(lane.title, lane.sessionId));
    var dir = lane.directory ? titleAttrPath(lane.directory) : '';
    return '<div class="' + cls + '" data-zp-lane="' + wbEsc(String(lane.sessionId || '')) + '" ' +
      (dir ? 'title="' + wbEsc(dir) + '" ' : '') + 'data-zp-clickable="1">' +
      genDot +
      '<div class="zp-lane-name">' + title + '</div>' +
      laneSwarmPillHtml(lane) +
      '<div class="zp-lane-l2">' + laneSparkSvg(lane.speed && lane.speed.recent) + right + '</div>' +
      '</div>' +
      laneDrawerHtml(lane);
  }

  function titleAttrPath(dir) {
    // bare basename is enough in a tooltip; the full path lives in the dashboard
    var parts = String(dir || '').split('/');
    return parts[parts.length - 1] || String(dir);
  }

  /* called from renderBody after the TODAY block. The lanes HEADER is
   * permanent since the review round: it is the dashboard's only entry while
   * no session is generating (the user picked "泳道头常驻"). Lane rows show
   * ONLY working sessions — main-side or swarm-side (laneGenLit); an idle host
   * renders header + empty hint. */
  function renderLanes(d) {
    var body = document.getElementById('zp-body');
    if (!body) return;
    var old = document.getElementById('zp-lanes');
    if (old) { try { old.remove(); } catch (e) {} }
    var catalog = d && d.catalog;
    var sessions = (catalog && Array.isArray(catalog.sessions)) ? catalog.sessions : [];
    var lanes = sessions.filter(laneGenLit).slice(0, LANES_SHOW);
    if (!sessions.length) return; // no catalog data at all (fresh install)
    var html = '<div id="zp-lanes" data-zp-lanes="1">' +
      '<div class="zp-lanes-head"><span>' + uiT('hudLanesLab') + '</span>' +
      '<span class="zp-lanes-open" id="zp-lanes-open" data-zp-clickable="1">' + uiT('hudLanesOpen') + '⤢</span></div>' +
      (lanes.length ? lanes.map(laneHtml).join('') : '<div class="zp-lanes-empty">' + uiT('hudLanesNone') + '</div>') +
      '</div>';
    var age = document.getElementById('zp-age');
    if (age) age.insertAdjacentHTML('beforebegin', html);
    else body.insertAdjacentHTML('beforeend', html);
  }

  /* swarm pill click: expand/collapse the inline drawer (outside pointerdown
   * close follows the 08d pattern; Escape is forbidden on live hosts) */
  function lanesWire(root) {
    var body = document.getElementById('zp-body');
    if (!body || body.dataset.lanesWired === '1') return;
    body.dataset.lanesWired = '1';
    zpAddListener(body, 'click', function (e) {
      if (zpStale()) return;
      var pill = e.target && e.target.closest ? e.target.closest('.zp-lane-swarm') : null;
      if (pill) {
        var laneEl = pill.closest('.zp-lane');
        if (!laneEl) return;
        var drawer = laneEl.nextElementSibling;
        if (drawer && drawer.hasAttribute('data-zp-lane-drawer')) {
          var open = drawer.classList.toggle('on');
          pill.classList.toggle('open', open);
        }
        e.stopPropagation();
        return;
      }
      var openBtn = e.target && e.target.closest ? e.target.closest('#zp-lanes-open') : null;
      if (openBtn) {
        if (typeof tpsDashOpen === 'function') tpsDashOpen(null);
        e.stopPropagation();
        return;
      }
      var lane = e.target && e.target.closest ? e.target.closest('.zp-lane') : null;
      if (lane && lane.getAttribute('data-zp-lane')) {
        if (typeof tpsDashOpen === 'function') tpsDashOpen(lane.getAttribute('data-zp-lane'));
      }
    });
  }

  /* ---- TPS dashboard overlay (v0.22, poc C-case) ------------------------
   * Summoned from the HUD lanes header (⤢), a lane click (preselected sid) or
   * the speed row. Full poc layout: 4 stat chips, session lane pool + detail
   * pane (big last-segment tps, meta line, 4 stat cards, recent-segments
   * curve, swarm card). Overlay id #zprism-tps-dash (summoned surface: stays
   * top-tier regardless of the layer switch, like the vial pop). Outside
   * pointerdown closes (never synthetic Escape). All numbers come from
   * d.catalog + speedData; the pane degrades gracefully lane-by-lane. The
   * pool lists the whole snapshot and scrolls inside the detail card's height,
   * so the chips and the list never disagree about how many lanes exist
   * (review 2026-12-06). */

  var TPD_CURVE_W = 380;
  var TPD_CURVE_H = 120;

  /* Hoverable generation-rate curve (same readout idiom as the vial spark in
   * 08b): nearest-segment crosshair + a live value in the card head. Kept on a
   * zero-anchored, labelled axis (unlike the vial's tight min/max) because the
   * pane shows the y scale as text, so the point must stay readable. */
  function tpdCurveHtml(pts) {
    var raw = (Array.isArray(pts) ? pts : []).filter(function (p) {
      return p && typeof p.tps === 'number' && isFinite(p.tps) && p.tps >= 0;
    });
    TPD_STATE.curve = null;
    if (raw.length < 2) return '<div class="zp-tpd-nocurve">—</div>';
    var w = TPD_CURVE_W, h = TPD_CURVE_H;
    var padR = 30, padT = 10, padB = 8;
    var iw = w - padR, ih = h - padT - padB;
    var max = Math.max.apply(null, raw.map(function (p) { return p.tps; }));
    var nice = Math.max(1, Math.ceil(max / 50) * 50);
    var yOf = function (v) { return padT + ih * (1 - v / nice); };
    var coords = raw.map(function (p, i) {
      return { x: (iw * i) / (raw.length - 1), y: yOf(p.tps), pt: p };
    });
    var line = vialBezierPath(coords);
    var botY = padT + ih;
    var area = line + ' L' + coords[coords.length - 1].x.toFixed(2) + ',' + botY.toFixed(2) +
      ' L' + coords[0].x.toFixed(2) + ',' + botY.toFixed(2) + ' Z';
    var avg = raw.reduce(function (a, b) { return a + b.tps; }, 0) / raw.length;
    var last = coords[coords.length - 1];
    var grid = [nice, nice / 2, 0].map(function (v) {
      return '<line x1="0" y1="' + yOf(v).toFixed(1) + '" x2="' + iw + '" y2="' + yOf(v).toFixed(1) + '" stroke="currentColor" stroke-opacity=".08"/>' +
        '<text x="' + (w - 2) + '" y="' + (yOf(v) + 3).toFixed(1) + '" text-anchor="end" font-size="8" fill="currentColor" fill-opacity=".4">' + Math.round(v) + '</text>';
    }).join('');
    TPD_STATE.curve = {
      coords: coords,
      defLabel: uiT('dashCurveSpan') + raw.length + uiT('dashCurveSegs'),
    };
    return '<svg class="zp-tpd-curve" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
      '<rect x="0" y="0" width="' + w + '" height="' + h + '" fill="none" pointer-events="all"/>' +
      '<defs><linearGradient id="zp-tpd-grad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity=".26"/>' +
      '<stop offset="100%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity=".02"/>' +
      '</linearGradient></defs>' + grid +
      '<path d="' + area + '" fill="url(#zp-tpd-grad)"/>' +
      '<line x1="0" y1="' + yOf(avg).toFixed(1) + '" x2="' + iw + '" y2="' + yOf(avg).toFixed(1) + '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity=".5" stroke-dasharray="3 3" stroke-width="1"/>' +
      '<path d="' + line + '" fill="none" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="' + last.x.toFixed(2) + '" cy="' + last.y.toFixed(2) + '" r="5" fill="var(--color-brand,#2dd4bf)" fill-opacity=".24"/>' +
      '<circle cx="' + last.x.toFixed(2) + '" cy="' + last.y.toFixed(2) + '" r="2.4" fill="var(--color-brand,#2dd4bf)"/>' +
      '<line id="zp-tpd-cxhair" x1="0" y1="' + padT + '" x2="0" y2="' + botY + '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity=".7" stroke-dasharray="2 2" stroke-width="1" style="display:none"/>' +
      '<circle id="zp-tpd-cxdot" cx="0" cy="0" r="3" fill="var(--color-brand,#2dd4bf)" stroke="var(--color-popover,#161616)" stroke-width="1.2" style="display:none"/>' +
      '</svg>';
  }

  /* '#35 · 62.4 t/s · 773 tok · 首字 3.8s' — the segment's own numbers. */
  function tpdCurveReadout(pt) {
    var s = (pt.idx != null ? '#' + pt.idx + ' · ' : '') + Number(pt.tps).toFixed(1) + ' t/s';
    if (pt.out != null) s += ' · ' + fmt(pt.out) + ' tok';
    if (pt.ttftMs != null && fmtMs(pt.ttftMs)) s += ' · ' + uiT('ttft') + fmtMs(pt.ttftMs);
    return s;
  }

  function tpdCurveReset() {
    var st = TPD_STATE.curve;
    if (!st || !st.shown) return;
    st.shown.style.display = 'none';
    st.dot.style.display = 'none';
    if (st.info) st.info.textContent = st.defLabel;
  }

  function tpdCurveMove(e) {
    var st = TPD_STATE.curve;
    if (!st) return;
    var svg = e.target && e.target.closest ? e.target.closest('.zp-tpd-curve') : null;
    if (!svg) { tpdCurveReset(); return; }
    if (!st.refs) {
      st.shown = svg.querySelector('#zp-tpd-cxhair');
      st.dot = svg.querySelector('#zp-tpd-cxdot');
      st.info = document.getElementById('zp-tpd-curve-info');
      st.refs = true;
    }
    if (!st.shown || !st.dot) return;
    var rect = svg.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    // the svg keeps its aspect ratio inside the card, so undo the letterboxing
    var scale = Math.min(rect.width / TPD_CURVE_W, rect.height / TPD_CURVE_H);
    if (!(scale > 0)) return;
    var offX = (rect.width - TPD_CURVE_W * scale) * 0.5;
    var svgX = (e.clientX - rect.left - offX) / scale;
    var best = st.coords[0], bestDist = Math.abs(st.coords[0].x - svgX);
    for (var i = 1; i < st.coords.length; i++) {
      var d = Math.abs(st.coords[i].x - svgX);
      if (d < bestDist) { bestDist = d; best = st.coords[i]; }
    }
    var bx = best.x.toFixed(2);
    st.shown.setAttribute('x1', bx);
    st.shown.setAttribute('x2', bx);
    st.shown.style.display = '';
    st.dot.setAttribute('cx', bx);
    st.dot.setAttribute('cy', best.y.toFixed(2));
    st.dot.style.display = '';
    if (st.info) st.info.textContent = tpdCurveReadout(best.pt);
  }

  function tpdChip(label, value, unit, cls, filter, tip) {
    var fl = filter ? ' data-zp-tpd-filter="' + filter + '" data-zp-clickable="1"' : '';
    if (tip) fl += ' title="' + wbEsc(tip) + '"';
    return '<div class="zp-tpd-chip' + (filter ? ' zp-tpd-chip-fl' : '') + (TPD_STATE.filter && TPD_STATE.filter === filter ? ' on' : '') + '"' + fl + '><div class="zp-tpd-chip-k">' + label + '</div>' +
      '<div class="zp-tpd-chip-n' + (cls ? ' ' + cls : '') + '">' + value +
      (unit ? '<small>' + unit + '</small>' : '') + '</div></div>';
  }

  function tpdLaneTps(lane) {
    var sp = lane.speed;
    if (!sp) return null;
    var v = (sp.lastTps != null && isFinite(sp.lastTps)) ? sp.lastTps : sp.sessionAvgTps;
    return (v != null && isFinite(v) && v > 0) ? Number(v).toFixed(1) : null;
  }

  function tpdPoolItemHtml(lane, sel) {
    var tps = tpdLaneTps(lane);
    var spark = '';
    var pts = (lane.speed && Array.isArray(lane.speed.recent)) ? lane.speed.recent.slice(-8) : [];
    if (pts.length >= 2) {
      var vals = pts.map(function (p) { return Number(p.tps) || 0; });
      var max = Math.max.apply(null, vals), min = Math.min.apply(null, vals);
      var span = max - min || 1;
      var w = 56, h = 18;
      var coords = vals.map(function (v, i) {
        return ((w * i) / (vals.length - 1)).toFixed(1) + ',' + (h - 2 - (h - 4) * (v - min) / span).toFixed(1);
      }).join(' ');
      spark = '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
        '<polyline points="' + coords + '" fill="none" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.2" opacity=".7"/>' +
        '</svg>';
    }
    var swarm = lane.subagentCount > 0
      ? ' · <span class="zp-tpd-pool-swarm' + (lane.subagentRunning > 0 || lane.subagentActive ? ' run' : '') + '">⚡' +
        (Math.max(0, Number(lane.subagentRunning) || 0)) + uiT('swarmOf') + lane.subagentCount + '</span>'
      : '';
    var meta = (lane.speed && lane.speed.sampleCount > 0 ? lane.speed.sampleCount + uiT('laneSegsSuffix') : '') + swarm;
    return '<div class="zp-tpd-pool-item' + (sel ? ' sel' : '') + '" data-zp-tpd-pool="' + wbEsc(String(lane.sessionId || '')) + '">' +
      '<div class="zp-tpd-pool-r1"><span class="zp-tpd-pool-dot' + (laneGenLit(lane) ? ' gen' : '') + '"' + (laneGenLit(lane) ? ' title="' + wbEsc(laneGenTip(lane)) + '"' : '') + '></span>' +
      '<span class="zp-tpd-pool-name">' + wbEsc(laneShortTitle(lane.title, lane.sessionId)) + '</span></div>' +
      '<div class="zp-tpd-pool-r2"><span class="zp-tpd-pool-path">' + wbEsc(lane.directory ? titleAttrPath(lane.directory) : '') + '</span>' +
      spark + '<span class="zp-tpd-pool-tps">' + (tps || '—') + '<small> tok/s</small></span></div>' +
      '<div class="zp-tpd-pool-r3"><span>' + meta + '</span><span>' + (lane.updated ? fmtMDHM(lane.updated) : '') + '</span></div>' +
      '</div>';
  }

  function fmtMDHM(ts) {
    try {
      var dt = new Date(Number(ts));
      if (isNaN(dt.getTime())) return '';
      return pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()) + ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
    } catch (e) { return ''; }
  }

  function tpdSwarmCard(lane) {
    if (!(lane.subagentCount > 0)) return '';
    var agents = (laneActive(lane) && speedData && Array.isArray(speedData.subagents)) ? speedData.subagents : [];
    var head = uiT('dashSwarmLab') + ' · ' + lane.subagentCount +
      (lane.subagentRunning > 0 ? '（' + (Math.max(0, Number(lane.subagentRunning) || 0)) + uiT('dashSwarmRunSuffix') + '）' : '');
    var rows;
    if (agents.length) {
      rows = agents.slice(0, LANE_DRAWER_MAX).map(function (a) {
        var tps = (a.avgTps != null && isFinite(a.avgTps)) ? Number(a.avgTps).toFixed(1) : '—';
        var ctx = (a.ctx && a.ctx.usedPct != null && isFinite(a.ctx.usedPct)) ? Math.round(a.ctx.usedPct) + '%' : '—';
        return '<div class="zp-lane-swrow' + (a.running ? ' run' : '') + '">' +
          '<span class="zp-lane-swdot"></span>' +
          '<span class="zp-lane-swname">' + wbEsc(subAgentShort(a.agent)) + '</span>' +
          '<span class="zp-lane-swtok">' + wbEsc(fmt(a.tokens)) + '</span>' +
          '<span class="zp-lane-swctx">ctx ' + wbEsc(ctx) + '</span>' +
          '<span class="zp-lane-swtps">' + wbEsc(tps) + '<small> t/s</small></span></div>';
      }).join('');
      if (agents.length > LANE_DRAWER_MAX) {
        rows += '<div class="zp-lane-draw-more">+' + (agents.length - LANE_DRAWER_MAX) + ' · 08d</div>';
      }
    } else {
      rows = '<div class="zp-lane-draw-more">' + fmt(lane.subagentTokens) + ' tok</div>';
    }
    return '<div class="zp-tpd-card zp-tpd-swarm"><div class="zp-tpd-card-k"><span>' + head + '</span></div>' + rows + '</div>';
  }

  function tpdDetailHtml(lane) {
    var sp = lane.speed;
    var tps = tpdLaneTps(lane);
    var big = '<div class="zp-tpd-big"><span class="zp-tpd-big-n">≈' + (tps || '—') + '</span>' +
      '<span class="zp-tpd-big-u">' + uiT('dashBigSuffix') + '</span></div>';
    if (!sp) {
      // lane beyond the per-segment speed window: folded swarm tokens still
      // tell the story (per-agent rows need the focused-session snapshot)
      var hasSwarm = lane.subagentCount > 0;
      var meta0 = (hasSwarm || lane.subagentTokens > 0)
        ? fmt(lane.subagentTokens) + ' tok'
        : '—';
      if (hasSwarm) {
        meta0 += ' · ' + uiT('dashSwarmLab').replace(/ ·.*$/, '') + ' ' +
          (Math.max(0, Number(lane.subagentRunning) || 0)) + uiT('swarmOf') + lane.subagentCount;
      }
      return big + '<div class="zp-tpd-meta">' + meta0 + '</div>' + tpdSwarmCard(lane);
    }
    var meta = [];
    if (sp.lastTtftMs != null && fmtMs(sp.lastTtftMs)) meta.push('<span title="' + wbEsc(uiT('metricTtftTip')) + '">' + uiT('ttft') + '<b>' + fmtMs(sp.lastTtftMs) + '</b></span>');
    if (sp.peakTps != null && isFinite(sp.peakTps)) meta.push('<span title="' + wbEsc(uiT('metricScopeTip')) + '">' + uiT('dashMetaPeak') + '<b>' + Number(sp.peakTps).toFixed(1) + '</b></span>');
    meta.push('<b>' + sp.sampleCount + '</b>' + uiT('laneSegsSuffix'));
    var cum = lane.subagentCount > 0
      ? uiT('dashMetaSwarm') + fmt(lane.subagentTokens)
      : '';
    // the two session chips read whole-session accounting (mainOutTokens /
    // mainReqCount), not the speed-sample subset the 段 counter uses: a turn
    // too short to sample still really produced its tokens (review 2026-12-06)
    var stat4 =
      tpdChip(uiT('dashCardAvg'), sp.sessionAvgTps != null ? Number(sp.sessionAvgTps).toFixed(1) : '—', '') +
      tpdChip(uiT('dashCardPeak'), sp.peakTps != null ? Number(sp.peakTps).toFixed(1) : '—', '') +
      tpdChip(uiT('dashCardCum'), fmt(sp.mainOutTokens || 0), ' tok') +
      tpdChip(uiT('dashCardReqs'), String(sp.mainReqCount || 0), uiT('reqUnit'));
    return big +
      '<div class="zp-tpd-meta">' + meta.join(' · ') + cum + '</div>' +
      '<div class="zp-tpd-stat4">' + stat4 + '</div>' +
      '<div class="zp-tpd-card"><div class="zp-tpd-card-k"><span>' + uiT('dashCurveLab') + '</span>' +
      '<span id="zp-tpd-curve-info" title="' + wbEsc(uiT('metricScopeTip')) + '">' + uiT('dashCurveSpan') + (sp.recent ? sp.recent.length : 0) + uiT('dashCurveSegs') + '</span></div>' +
      tpdCurveHtml(sp.recent) + '</div>' +
      tpdSwarmCard(lane);
  }

  function tpdChipsHtml(catalog) {
    var sessions = catalog && Array.isArray(catalog.sessions) ? catalog.sessions : [];
    var gen = 0, active = 0, totalOut = 0;
    var now = Date.now();
    for (var i = 0; i < sessions.length; i++) {
      var s = sessions[i];
      if (laneGenLit(s)) gen++;
      if (s.updated && now - Number(s.updated) < 10 * 60 * 1000) active++;
      var spj = s.speed;
      // whole-session output, not the last-14-segments window the curve shows
      if (spj) totalOut += Number(spj.mainOutTokens) || 0;
    }
    // the three count chips are the pool filter itself (review 2026-12-06);
    // a trailing '+' marks that the snapshot hit the data-layer cap, so the
    // chip never reads as an exact count the list cannot show
    var n24 = String(sessions.length) + (catalog && catalog.truncated ? '+' : '');
    return tpdChip(uiT('dashChip24h'), n24, uiT('subUnitCount'), 'fl', 'all') +
      tpdChip(uiT('dashChipGen'), String(gen), uiT('subUnitCount'), 'g fl', 'gen', uiT('dashChipGenTip')) +
      tpdChip(uiT('dashChipActive'), String(active), uiT('subUnitCount'), 'fl', 'active') +
      tpdChip(uiT('dashChipCum'), fmt(totalOut), ' tok', 'a');
  }

  function tpdFilterLanes(sessions) {
    var now = Date.now();
    if (TPD_STATE.filter === 'gen') {
      return sessions.filter(laneGenLit);
    }
    if (TPD_STATE.filter === 'active') {
      return sessions.filter(function (s) { return s.updated && now - Number(s.updated) < 10 * 60 * 1000; });
    }
    return sessions;
  }

  var TPD_STATE = { sel: null, filter: 'all' };

  function tpdRender() {
    var root = document.getElementById('zprism-tps-dash');
    if (!root) return;
    var d = __zpApi && __zpApi.data;
    var catalog = d && d.catalog;
    var sessions = (catalog && Array.isArray(catalog.sessions)) ? catalog.sessions : [];
    if (!sessions.length) {
      root.innerHTML = '<div class="zp-tpd-head"><span class="zp-tpd-title">' + uiT('dashTitle') + '</span>' +
        '<span class="zp-tpd-close" id="zp-tpd-close" data-zp-clickable="1">✕</span></div>' +
        '<div class="zp-tpd-empty">' + uiT('hudLanesEmpty') + '</div>';
      return;
    }
    var pool = tpdFilterLanes(sessions);
    if (!pool.some(function (s) { return s.sessionId === TPD_STATE.sel; })) {
      var cur = pool.filter(function (s) { return laneActive(s); });
      TPD_STATE.sel = (cur[0] || pool[0] || sessions[0]).sessionId;
    }
    // detail always renders a real lane even when the current filter empties
    // the pool (e.g. 生成中 tab with everything idle): keep the last selection
    var sel = sessions.filter(function (s) { return s.sessionId === TPD_STATE.sel; })[0] || sessions[0];
    var poolLab = TPD_STATE.filter === 'gen' ? uiT('dashChipGen')
      : TPD_STATE.filter === 'active' ? uiT('dashChipActive') : uiT('dashChip24h');
    root.innerHTML =
      '<div class="zp-tpd-head"><span class="zp-tpd-title">' + uiT('dashTitle') + '</span>' +
      '<span class="zp-tpd-live"><i></i>' + uiT('dashLive') + '</span>' +
      '<span class="zp-tpd-close" id="zp-tpd-close" data-zp-clickable="1">✕</span></div>' +
      '<div class="zp-tpd-chips">' + tpdChipsHtml(catalog) + '</div>' +
      '<div class="zp-tpd-grid">' +
      // the poolcell carries no height of its own, so the grid row is the
      // detail card's height and the pool list scrolls inside it
      '<div class="zp-tpd-poolcell"><div class="zp-tpd-pool">' +
      '<div class="zp-tpd-pool-lab">' + poolLab + ' · ' + pool.length + '</div>' +
      '<div class="zp-tpd-pool-list">' +
      (pool.length
        ? pool.map(function (s) { return tpdPoolItemHtml(s, s.sessionId === TPD_STATE.sel); }).join('')
        : '<div class="zp-tpd-pool-empty">' + uiT('dashPoolEmpty') + '</div>') +
      '</div></div></div>' +
      '<div class="zp-tpd-detail">' +
      '<div class="zp-tpd-dhead"><span class="zp-tpd-dname">' + wbEsc(laneShortTitle(sel.title, sel.sessionId)) + '</span>' +
      '<span class="zp-tpd-badge' + (laneGenLit(sel) ? ' gen' : '') + '"' + (laneGenLit(sel) ? ' title="' + wbEsc(laneGenTip(sel)) + '"' : '') + '>' + (laneGenLit(sel) ? uiT('dashChipGen') : '—') + '</span>' +
      '<span class="zp-tpd-dpath">' + wbEsc(sel.directory ? titleAttrPath(sel.directory) : '') + '</span></div>' +
      tpdDetailHtml(sel) +
      '</div>' +
      '</div>';
  }

  function tpsDashOpen(sid) {
    var root = document.getElementById('zprism-tps-dash');
    if (!root) return;
    if (sid) TPD_STATE.sel = sid;
    tpdRender();
    zpFloatRaise(root);   // v0.21.3: raise above any same-tier floater created after the last open
    root.classList.add('open');
    if (typeof vialSchedulePlace === 'function') vialSchedulePlace();
  }

  function tpsDashClose() {
    var root = document.getElementById('zprism-tps-dash');
    if (root) root.classList.remove('open');
  }

  /* The dash is a one-shot render at open, so a language switch only reached it
   * through the next daemon push (19-api.js) — setUiLang() calls this instead. */
  function tpsDashRefreshIfOpen() {
    var root = document.getElementById('zprism-tps-dash');
    if (root && root.classList.contains('open')) tpdRender();
  }

  function tpsDashEnsure() {
    var st = document.getElementById('zprism-tpd-style');
    if (!st) {
      st = document.createElement('style');
      st.id = 'zprism-tpd-style';
      st.textContent =
        '#zprism-tps-dash{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;' +
        'width:640px;max-width:calc(100vw - 24px);max-height:calc(100vh - 60px);overflow-y:auto;' +
        'left:50%;top:50%;transform:translate(-50%,-50%);padding:14px 16px;border-radius:14px;' +
        'color:var(--color-foreground,#e5e5e5);' +
        'background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 96%,transparent);' +
        'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 28%,transparent);' +
        'box-shadow:var(--zp-tip-shadow,0 18px 60px rgba(0,0,0,.55));backdrop-filter:blur(10px);' +
        'font:11px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;' +
        'user-select:none;-webkit-user-select:none}' +
        '#zprism-tps-dash.open{display:block}' +
        '#zprism-tps-dash .zp-tpd-head{display:flex;align-items:center;gap:10px;margin-bottom:10px}' +
        '#zprism-tps-dash .zp-tpd-title{font-size:13px;font-weight:800;letter-spacing:.02em}' +
        '#zprism-tps-dash .zp-tpd-live{display:inline-flex;align-items:center;gap:5px;font-size:10px;' +
        'color:var(--color-success,#22c55e)}' +
        '#zprism-tps-dash .zp-tpd-live i{width:6px;height:6px;border-radius:50%;background:var(--color-success,#22c55e)}' +
        '#zprism-tps-dash .zp-tpd-close{margin-left:auto;opacity:.55;cursor:pointer;padding:0 4px;font-size:13px}' +
        '#zprism-tps-dash .zp-tpd-close:hover{opacity:.95}' +
        '#zprism-tps-dash .zp-tpd-empty{opacity:.6;padding:24px 0;text-align:center}' +
        '#zprism-tps-dash .zp-tpd-chips{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-bottom:12px}' +
        '#zprism-tps-dash .zp-tpd-chip{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
        'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);border-radius:10px;padding:7px 11px;' +
        /* a long unbroken label wraps inside its chip instead of widening the track (#19) */
        'overflow-wrap:anywhere}' +
        '#zprism-tps-dash .zp-tpd-chip-fl{cursor:pointer}' +
        '#zprism-tps-dash .zp-tpd-chip-fl:hover{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent)}' +
        '#zprism-tps-dash .zp-tpd-chip-fl.on{border-color:var(--color-brand,#2dd4bf);' +
        'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent)}' +
        '#zprism-tps-dash .zp-tpd-pool-empty{opacity:.5;text-align:center;padding:18px 0;font-size:10px}' +
        '#zprism-tps-dash .zp-tpd-chip-k{font-size:9.5px;opacity:.6}' +
        '#zprism-tps-dash .zp-tpd-chip-n{font-size:16px;font-weight:800;margin-top:1px;font-variant-numeric:tabular-nums}' +
        '#zprism-tps-dash .zp-tpd-chip-n small{font-size:9px;opacity:.55;font-weight:400;margin-left:2px}' +
        '#zprism-tps-dash .zp-tpd-chip-n.g{color:var(--color-success,#22c55e)}' +
        '#zprism-tps-dash .zp-tpd-chip-n.a{color:var(--color-warning,#f59e0b)}' +
        '#zprism-tps-dash .zp-tpd-grid{display:grid;grid-template-columns:216px minmax(0,1fr);gap:10px;align-items:stretch}' +
        '#zprism-tps-dash .zp-tpd-poolcell{min-width:0}' +
        /* two columns: the poolcell keeps no height of its own, so the row is
         * the detail card's height and the pool fills it (an in-flow pool would
         * push the row taller with its own max-content). One column: the pool
         * returns to normal flow under a fixed ceiling. */
        '@media (min-width:661px){#zprism-tps-dash .zp-tpd-poolcell{position:relative}' +
        '#zprism-tps-dash .zp-tpd-pool{position:absolute;inset:0}}' +
        '@media (max-width:660px){#zprism-tps-dash .zp-tpd-grid{grid-template-columns:minmax(0,1fr);align-items:start}' +
        '#zprism-tps-dash .zp-tpd-pool{max-height:300px}}' +
        '#zprism-tps-dash .zp-tpd-pool{display:flex;flex-direction:column;overflow:hidden;min-height:0;' +
        'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 3%,transparent);' +
        'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);border-radius:12px;padding:9px}' +
        '#zprism-tps-dash .zp-tpd-pool-lab{font-size:9.5px;opacity:.55;letter-spacing:.08em;margin-bottom:7px;flex:none}' +
        '#zprism-tps-dash .zp-tpd-pool-list{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding-right:2px}' +
        '#zprism-tps-dash .zp-tpd-pool-list::-webkit-scrollbar{width:4px}' +
        '#zprism-tps-dash .zp-tpd-pool-list::-webkit-scrollbar-thumb{border-radius:99px;' +
        'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 18%,transparent)}' +
        '#zprism-tps-dash .zp-tpd-pool-item{border-radius:9px;padding:7px 8px;cursor:pointer;' +
        'border-left:2px solid transparent}' +
        '#zprism-tps-dash .zp-tpd-pool-item:hover{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 7%,transparent)}' +
        '#zprism-tps-dash .zp-tpd-pool-item.sel{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 11%,transparent);' +
        'border-left-color:var(--color-brand,#2dd4bf)}' +
        '#zprism-tps-dash .zp-tpd-pool-r1{display:flex;align-items:center;gap:6px}' +
        '#zprism-tps-dash .zp-tpd-pool-name{font-weight:700;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}' +
        '#zprism-tps-dash .zp-tpd-pool-dot{width:6px;height:6px;border-radius:50%;' +
        'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent);flex:none}' +
        '#zprism-tps-dash .zp-tpd-pool-dot.gen{background:var(--color-success,#22c55e)}' +
        '#zprism-tps-dash .zp-tpd-pool-r2{display:flex;align-items:center;gap:7px;margin-top:3px}' +
        '#zprism-tps-dash .zp-tpd-pool-path{opacity:.45;font-size:9px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}' +
        '#zprism-tps-dash .zp-tpd-pool-tps{font-weight:800;font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}' +
        '#zprism-tps-dash .zp-tpd-pool-tps small{font-size:8.5px;opacity:.55;font-weight:400}' +
        '#zprism-tps-dash .zp-tpd-pool-r3{display:flex;justify-content:space-between;opacity:.4;font-size:9px;margin-top:3px;gap:8px}' +
        '#zprism-tps-dash .zp-tpd-pool-swarm.run{color:var(--color-success,#22c55e)}' +
        '#zprism-tps-dash .zp-tpd-detail{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 3%,transparent);' +
        'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);border-radius:12px;padding:12px 14px;min-width:0}' +
        '#zprism-tps-dash .zp-tpd-dhead{display:flex;align-items:center;gap:8px;flex-wrap:wrap}' +
        '#zprism-tps-dash .zp-tpd-dname{font-size:14px;font-weight:800}' +
        '#zprism-tps-dash .zp-tpd-badge{font-size:9px;border-radius:999px;padding:1px 8px;opacity:.6;' +
        'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent)}' +
        '#zprism-tps-dash .zp-tpd-badge.gen{color:var(--color-sidebar,#0a0a0a);background:var(--color-success,#22c55e);opacity:1;font-weight:700}' +
        '#zprism-tps-dash .zp-tpd-dpath{margin-left:auto;opacity:.45;font-size:10px}' +
        '#zprism-tps-dash .zp-tpd-big{display:flex;align-items:baseline;gap:8px;margin:9px 0 2px}' +
        '#zprism-tps-dash .zp-tpd-big-n{font-size:30px;font-weight:800;letter-spacing:-.02em;' +
        'color:var(--color-brand,#2dd4bf);font-variant-numeric:tabular-nums}' +
        '#zprism-tps-dash .zp-tpd-big-u{opacity:.55;font-size:10px}' +
        '#zprism-tps-dash .zp-tpd-meta{opacity:.65;font-size:10px;margin-bottom:9px}' +
        '#zprism-tps-dash .zp-tpd-meta b{font-weight:600;color:var(--color-foreground,#e5e5e5)}' +
        '#zprism-tps-dash .zp-tpd-stat4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;margin-bottom:10px}' +
        '#zprism-tps-dash .zp-tpd-card{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
        'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);border-radius:10px;padding:9px 11px}' +
        '#zprism-tps-dash .zp-tpd-card-k{display:flex;justify-content:space-between;gap:10px;font-size:9.5px;opacity:.6;margin-bottom:6px}' +
        /* hover readout lives in the curve card head: keep it from reflowing
         * the label as the numbers change under the pointer */
        '#zprism-tps-dash .zp-tpd-card-k>span:last-child{font-variant-numeric:tabular-nums;white-space:nowrap;' +
        'overflow:hidden;text-overflow:ellipsis;opacity:1}' +
        '#zprism-tps-dash .zp-tpd-curve{cursor:crosshair}' +
        '#zprism-tps-dash .zp-tpd-nocurve{opacity:.4;text-align:center;padding:14px 0}' +
        '#zprism-tps-dash .zp-tpd-swarm{margin-top:8px}' +
        '#zprism-tps-dash svg{display:block;max-width:100%}' +
        /* drawer rows shared with the HUD lanes (08l) */
        '#zprism-tps-dash .zp-lane-swrow{display:flex;align-items:center;gap:7px;padding:2.5px 0;font-size:10px}' +
        '#zprism-tps-dash .zp-lane-swdot{width:5px;height:5px;border-radius:50%;' +
        'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent);flex:none}' +
        '#zprism-tps-dash .zp-lane-swrow.run .zp-lane-swdot{background:var(--color-success,#22c55e)}' +
        '#zprism-tps-dash .zp-lane-swname{font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}' +
        '#zprism-tps-dash .zp-lane-swtok{opacity:.55}' +
        '#zprism-tps-dash .zp-lane-swctx{opacity:.4;font-size:9px}' +
        '#zprism-tps-dash .zp-lane-swtps{margin-left:auto;font-weight:700;font-variant-numeric:tabular-nums}' +
        '#zprism-tps-dash .zp-lane-swtps small{font-size:8.5px;opacity:.55;font-weight:400}' +
        '#zprism-tps-dash .zp-lane-draw-more{opacity:.4;font-size:9px;padding:2px 0}' +
        '@media (max-width:440px){#zprism-tps-dash{width:calc(100vw - 20px);padding:11px 12px}' +
        /* the wide rows are minmax(0,1fr) since #19, so nothing spills here;
         * this branch only halves the count to two columns — drop the count
         * instead of clipping a value, axis 1 = option B, LESSONS #2. */
        '#zprism-tps-dash .zp-tpd-chips,#zprism-tps-dash .zp-tpd-stat4{grid-template-columns:repeat(2,minmax(0,1fr))}}';
      document.documentElement.appendChild(st);
    }
    var root = document.getElementById('zprism-tps-dash');
    if (!root) {
      root = document.createElement('div');
      root.id = 'zprism-tps-dash';
      document.documentElement.appendChild(root);
    }
    if (!TPD_STATE.wired) {
      TPD_STATE.wired = true;
      zpAddListener(document, 'pointerdown', function (e) {
        var el = document.getElementById('zprism-tps-dash');
        if (!el || !el.classList.contains('open')) return;
        if (el.contains(e.target)) return;
        // HUD lane clicks open the dash — do not let the same click close it
        if (e.target && e.target.closest && e.target.closest('#zp-lanes')) return;
        tpsDashClose();
      }, true);
      zpAddListener(document, 'click', function (e) {
        if (zpStale()) return;
        var el = document.getElementById('zprism-tps-dash');
        if (!el || !el.classList.contains('open')) return;
        var fl = e.target && e.target.closest ? e.target.closest('[data-zp-tpd-filter]') : null;
        if (fl) {
          var next = fl.getAttribute('data-zp-tpd-filter');
          TPD_STATE.filter = (next === 'gen' || next === 'active') ? next : 'all';
          tpdRender();
          return;
        }
        var pool = e.target && e.target.closest ? e.target.closest('[data-zp-tpd-pool]') : null;
        if (pool) {
          TPD_STATE.sel = pool.getAttribute('data-zp-tpd-pool');
          tpdRender();
          return;
        }
        if (e.target && e.target.closest && e.target.closest('#zp-tpd-close')) {
          tpsDashClose();
        }
      });
      zpAddListener(root, 'pointermove', function (e) {
        if (zpStale()) return;
        tpdCurveMove(e);
      });
      zpAddListener(root, 'pointerleave', function () {
        if (zpStale()) return;
        tpdCurveReset();
      });
      zpAddDisposer(function () { TPD_STATE.wired = false; });
    }
    return root;
  }

  /* ---- Start Plan (体验套餐) balance surface --------------------------------
   * The free tier has no 5h/weekly pool: its quota is a set of granted buckets
   * (one-time grants with an expiry, plus per-day buckets that restore), so the
   * monitor rows describe nothing on that tier — the HUD used to sit at "no
   * data" while the account ran dry. This module renders the buckets on the two
   * persistent surfaces (poc/start-plan-quota-preview, maintainer-picked
   * variants):
   *   • HUD: one summary row above TODAY (variant C) — plan + free tag + a
   *     per-bucket toggle, the primary bar, a sub line, and an alert line only
   *     when something is wrong.
   *   • vial popover: grouped per-bucket rows (variant B) — one-time grants
   *     first, daily buckets listed separately, never summed into the grants.
   * The reading arrives through setStartPlan() as {at, source, planCount,
   * periodKnown, planTitle, buckets[{name, models, period, total, used,
   * remaining, expiresAt}]}; in the shipped flow its writer is the
   * settings-page reader at the bottom of this module. The page only normalizes
   * and projects it:
   *   • an absent or unparseable reading renders as 未读取 / 不可读, never as a
   *     zero balance (a blank is not a zero);
   *   • an expired grant is history, not a balance: it leaves the bars — but
   *     only a period-known reading may call a lapse "expired"; one that cannot
   *     tell grants from daily buckets reads 待刷新 instead;
   *   • a daily bucket read on an earlier local day describes a day that is
   *     over: it leaves the summary;
   *   • the used/remaining counter follows the global quotaMode switch, values
   *     use the M/K units shared with the other quota rows;
   *   • tone follows the remaining share in both counter modes;
   *   • nothing here forecasts: no burn rate is derived from a reading whose
   *     sampling interval the page does not control.
   *
   * Key invariants:
   *   • Top level stays DOM-free (document-start safe); its one call restores
   *     the stored reading (a localStorage read inside try, as the prefs do).
   *   • Listener registered via zpAddListener; the style node is swept by both
   *     unmount closures (zprism-startplan-style).
   *   • Zero bare color literals outside var(--*, fallback) (color ratchet). */

  var SPLAN_MAX_BUCKETS = 12;                  // DOM-size guard on a reading
  var SPLAN_EXPIRE_SOON_MS = 6 * 3600 * 1000;  // a grant inside this window reads "expiring"
  var SPLAN_LOW_PCT = 15;                      // remaining share at which a grant reads "low"
  var SPLAN_MID_PCT = 60;                      // ... and "moderate"
  var SPLAN_READ_AGE_MS = 60 * 1000;           // readings older than this print their age
  var SPLAN_SAVE_EVERY_MS = 60 * 1000;         // an unchanged reading saves its read time at most this often
  var SPLAN_STORE_MAX = 16384;                 // a stored reading larger than this is not a reading
  var splanSavedAt = 0;                        // read time last written to the store
  var startPlanData = splanRestore();          // last reading, normalized (null = never read)
  var splanDrawerOpen = false;                 // HUD per-bucket drawer; page state, not persisted

  var ZP_STARTPLAN_I18N = {
    en: {
      spFree: 'Free',
      spToggle: '▸ {n} bkt',
      spCollapse: '▾ collapse',
      spToggleTip: 'show / hide the per-bucket breakdown',
      spUsedPrefix: 'Used ',
      spExpiredShort: 'expired',
      spOtShort: 'activity ',
      spDayShort: 'today ',
      spReadAgo: 'read {ago}',
      spGrpOt: 'One-time grants',
      spGrpDay: 'Daily quota',
      spGrpQuota: 'Quota',
      spQuotaShort: 'quota ',
      spExpiresPrefix: 'expires ',
      spDuePrefix: 'due ',
      spRestoresPrefix: 'restores ',
      spRestoresDaily: 'restores daily',
      spExpiresIn: 'expires in {dur}',
      spTotals: 'total {total} · used {used} · left {left}',
      spAlertExhaust: 'Start Plan quota used up — switch to a Coding Plan or wait for the next grant.',
      spAlertExpired: 'Start Plan grant expired ({n} tokens left on it are void).',
      spAlertModel: '{model} has no Start Plan quota left; {alt} still has {n}.',
      spAlertExpiring: 'expires in {dur} — {n} tokens will be void',
      spAlertLow: 'primary quota {pct}% left ({n})',
      spAlertDaily: "today's quota is used up; one-time grants are covering",
      spBadgeExpiring: 'expiring',
      spBadgeLow: 'low',
      spBadgeExhaust: 'exhausted',
      spBadgeExpired: 'expired',
      spBadgeModel: 'model exhausted',
      spBadgeDaily: 'today used up',
      spBadgeUnread: 'not read',
      spBadgeUnreadable: 'unreadable',
      spBadgeStale: 'stale',
      /* the host mounts the balance card only behind the Start Plan sub-nav item of
       * 模型设置 (live 2026-12-21) — "open Settings" alone reads nothing, so both
       * notes name the whole path */
      spNoteAbsent: 'Free tier. Balance not read yet — open ZCode Settings › Model settings and select “Start Plan” to read it.',
      spNoteStale: 'Free tier. This reading predates the current quota period — open ZCode Settings › Model settings › “Start Plan” to read it again.',
      spNoteUnreadable: 'Free tier. Balance unreadable right now — a blank is not a zero; the Settings page is authoritative.'
    },
    zh: {
      spFree: '免费',
      spToggle: '▸ {n}桶',
      spCollapse: '▾ 收起',
      spToggleTip: '展开 / 收起分桶明细',
      spUsedPrefix: '已用 ',
      spExpiredShort: '已过期',
      spOtShort: '活动 ',
      spDayShort: '今日 ',
      spReadAgo: '{ago}读取',
      spGrpOt: '活动额度 · 一次性发放',
      spGrpDay: '今日额度 · 每日恢复',
      spGrpQuota: '额度',
      spQuotaShort: '额度 ',
      spExpiresPrefix: '过期时间 ',
      spDuePrefix: '到期 ',
      spRestoresPrefix: '恢复时间 ',
      spRestoresDaily: '每日恢复',
      spExpiresIn: '{dur}后到期',
      spTotals: '总量 {total} · 已用 {used} · 剩余 {left}',
      spAlertExhaust: '体验套餐可用额度已用完，请切换 Coding Plan 或等待下一次发放。',
      spAlertExpired: '体验套餐已过期（原剩 {n} 已作废）。',
      spAlertModel: '{model} 可用额度已用完，{alt} 仍有 {n}。',
      spAlertExpiring: '{dur}后到期 · 剩 {n} 将作废',
      spAlertLow: '活动额度剩余 {pct}%（{n}）',
      spAlertDaily: '今日额度已用完，当前消耗活动额度',
      spBadgeExpiring: '将到期',
      spBadgeLow: '偏低',
      spBadgeExhaust: '已用完',
      spBadgeExpired: '已过期',
      spBadgeModel: '单模型耗尽',
      spBadgeDaily: '今日耗尽',
      spBadgeUnread: '未读取',
      spBadgeUnreadable: '不可读',
      spBadgeStale: '待刷新',
      spNoteAbsent: '体验套餐 · 免费 · 余额尚未读取：打开 ZCode 设置的「模型设置」，选中「Start Plan」即可读入。',
      spNoteStale: '体验套餐 · 免费 · 上次读取已早于当前额度周期：打开 ZCode 设置的「模型设置」，选中「Start Plan」即可刷新。',
      spNoteUnreadable: '体验套餐 · 免费 · 余额暂不可读（空白不等于零），以 ZCode 设置页为准。'
    }
  };
  zpMergeI18n(ZP_STARTPLAN_I18N);

  var SPLAN_CSS =
    /* HUD summary row (variant C) */
    '#zprism-hud .zp-sp{border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);padding-top:3px}' +
    '#zprism-hud .zp-sp-tag{display:inline-flex;align-items:center;margin-left:5px;padding:0 5px;border-radius:999px;' +
    'font-size:9.5px;line-height:1.5;font-weight:700;font-style:normal;vertical-align:baseline;' +
    'color:var(--color-brand,#2dd4bf);background:color-mix(in srgb,var(--color-brand,#2dd4bf) 14%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 36%,transparent)}' +
    '#zprism-hud .zp-sp-tag.warn{color:var(--color-warning,#f59e0b);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 14%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent)}' +
    '#zprism-hud .zp-sp-tag.bad{color:var(--color-destructive,#ef4444);' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 14%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 38%,transparent)}' +
    '#zprism-hud .zp-sp-tag.mute{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 64%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 18%,transparent)}' +
    '#zprism-hud .zp-sp-tog{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;' +
    'margin-left:5px;padding:0 5px;border-radius:4px;font-size:9.5px;line-height:1.5;font-weight:600;' +
    'font-variant-numeric:tabular-nums;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 72%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}' +
    '#zprism-hud .zp-sp-tog:hover{color:var(--color-brand,#2dd4bf);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 42%,transparent)}' +
    '#zprism-hud .zp-fill.ok{background:var(--color-brand,#2dd4bf)}' +
    '#zprism-hud .zp-fill.warn{background:var(--color-warning,#f59e0b)}' +
    '#zprism-hud .zp-fill.bad{background:var(--color-destructive,#ef4444)}' +
    '#zprism-hud .zp-fill.mute{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 34%,transparent)}' +
    '#zprism-hud .zp-sp-val.warn{color:var(--color-warning,#f59e0b)}' +
    '#zprism-hud .zp-sp-val.bad{color:var(--color-destructive,#ef4444)}' +
    '#zprism-hud .zp-sp-val.mute{opacity:.5}' +
    '#zprism-hud .zp-sp-alert{margin-top:2px;padding:3px 6px;border-radius:5px;font-size:10px;line-height:1.4;overflow-wrap:anywhere;' +
    'color:var(--color-warning,#f59e0b);background:color-mix(in srgb,var(--color-warning,#f59e0b) 11%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-warning,#f59e0b) 30%,transparent)}' +
    '#zprism-hud .zp-sp-alert.bad{color:var(--color-destructive,#ef4444);' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 11%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 32%,transparent)}' +
    '#zprism-hud .zp-sp-alert.mute{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 64%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}' +
    '#zprism-hud .zp-sp-drawer{margin-top:3px;padding:5px 6px;border-radius:6px;display:grid;gap:4px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4.5%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 9%,transparent)}' +
    '#zprism-hud .zp-sp-grp{display:grid;gap:3px;min-width:0}' +
    '#zprism-hud .zp-sp-grp + .zp-sp-grp{padding-top:3px;' +
    'border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent)}' +
    '#zprism-hud .zp-sp-ghd{display:flex;justify-content:space-between;align-items:baseline;gap:6px;' +
    'font-size:9px;letter-spacing:.05em;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 50%,transparent)}' +
    '#zprism-hud .zp-sp-ghd span:last-child{flex:none;font-variant-numeric:tabular-nums;letter-spacing:0}' +
    '#zprism-hud .zp-sp-bkt{display:grid;gap:1.5px;min-width:0}' +
    '#zprism-hud .zp-sp-bl1{display:flex;justify-content:space-between;align-items:baseline;gap:6px;min-width:0;font-size:10.5px}' +
    '#zprism-hud .zp-sp-bname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 86%,transparent)}' +
    '#zprism-hud .zp-sp-bval{flex:none;font-size:10px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}' +
    /* vial popover: grouped per-bucket rows (variant B) */
    '#zprism-vial-pop .zp-sp-vial,#zprism-vial-pop .zp-sp-vwrap{display:grid;gap:8px;min-width:0}' +
    '#zprism-vial-pop .zp-sp-vgrp{display:grid;gap:6px;min-width:0}' +
    '#zprism-vial-pop .zp-sp-vhd{display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding-bottom:2px;' +
    'font-size:10px;font-weight:700;letter-spacing:.06em;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 50%,transparent);' +
    'border-bottom:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent)}' +
    '#zprism-vial-pop .zp-sp-vhd span:last-child{font-weight:500;letter-spacing:0;flex:none}' +
    '#zprism-vial-pop .zp-sp-vrow{grid-template-columns:minmax(84px,132px) minmax(0,1fr) auto}' +
    '#zprism-vial-pop .zp-sp-vrow .zp-vc-qlab{min-width:0;overflow:hidden;text-overflow:ellipsis}' +
    '#zprism-vial-pop .zp-vc-qfill.warn{background:linear-gradient(90deg,' +
    'color-mix(in srgb,var(--color-warning,#f59e0b) 76%,var(--color-background,#0a0a0a)) 0%,var(--color-warning,#f59e0b) 100%)}' +
    '#zprism-vial-pop .zp-vc-qfill.bad{background:var(--color-destructive,#ef4444)}' +
    '#zprism-vial-pop .zp-vc-qfill.mute{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 32%,transparent)}' +
    '#zprism-vial-pop .zp-sp-note{padding:7px 9px;border-radius:8px;font-size:11px;line-height:1.45;overflow-wrap:anywhere;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 74%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-vial-pop .zp-sp-note.bad{color:var(--color-destructive,#ef4444);' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 10%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 32%,transparent)}' +
    '#zprism-vial-pop .zp-sp-note.mute{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 64%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}';

  function splanEnsureStyle() {
    var st = document.getElementById('zprism-startplan-style');
    if (!st) {
      st = document.createElement('style');
      st.id = 'zprism-startplan-style';
      st.textContent = SPLAN_CSS;
      document.documentElement.appendChild(st);
    }
    return st;
  }

  /* ---- normalization: a hostile or partial reading never throws ------------ */
  function splanNum(v) {
    var n = Number(v);
    return isFinite(n) && n > 0 ? n : 0;
  }
  function splanModelKey(m) {
    return String(m == null ? '' : m).replace(/^.*\//, '').trim().toLowerCase();
  }
  /* display form keeps the host's casing; matching goes through the key */
  function splanModelName(m) {
    return String(m == null ? '' : m).replace(/^.*\//, '').trim().slice(0, 40);
  }
  /* whitespace as one engine sees it: NBSP, narrow NBSP, ideographic space */
  function splanNorm(str) {
    return String(str == null ? '' : str).replace(/\s+/g, ' ').trim();
  }
  function splanNormalize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var out = {
      at: splanNum(raw.at) || Date.now(),
      source: String(raw.source || 'unknown').slice(0, 40),
      planCount: Math.max(1, Math.round(splanNum(raw.planCount)) || 1),
      /* a source that cannot tell grants from daily buckets says so; the
       * projection then drops every period-dependent claim (split, alarms) */
      periodKnown: raw.periodKnown !== false,
      planTitle: splanNorm(raw.planTitle).slice(0, 60),
      unreadable: raw.unreadable === true,
      buckets: []
    };
    if (out.unreadable) return out;
    var src = Array.isArray(raw.buckets) ? raw.buckets : [];
    for (var i = 0; i < src.length && out.buckets.length < SPLAN_MAX_BUCKETS; i++) {
      var b = src[i];
      if (!b || typeof b !== 'object') continue;
      var total = splanNum(b.total);
      if (!(total > 0)) continue; // a grant with no size carries no balance
      var used = Math.min(splanNum(b.used), total);
      var rem = splanNum(b.remaining);
      if (!(rem > 0) && used < total) rem = total - used; // tolerate a missing remaining figure
      out.buckets.push({
        name: splanNorm(b.name).slice(0, 60) || '—',
        models: Array.isArray(b.models) ? b.models.slice(0, 8).map(splanModelName).filter(Boolean) : [],
        period: out.periodKnown && b.period === 'daily' ? 'daily' : 'one_time',
        total: total, used: used, remaining: Math.min(rem, total),
        expiresAt: splanNum(b.expiresAt) || null
      });
    }
    /* nothing parseable is not a zero balance */
    if (!out.buckets.length) out.unreadable = true;
    return out;
  }

  /* ---- projection: one summary both surfaces read -------------------------- */
  function splanPct(part, whole) {
    return whole > 0 ? Math.max(0, Math.min(100, Math.round((part / whole) * 100))) : 0;
  }
  function splanPeriodKnown() {
    return Boolean(startPlanData) && startPlanData.periodKnown !== false;
  }
  function splanSameLocalDay(a, b) {
    var x = new Date(a), y = new Date(b);
    return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
  }
  function splanTone(b, now) {
    var remPct = splanPct(b.remaining, b.total);
    if (b.expiresAt && b.expiresAt <= now) return 'mute';
    if (b.remaining <= 0) return 'bad';
    // the daily reset is a restore, not a loss: no "expiring" warning on it —
    // nor on a bucket whose period the source could not tell
    if (b.period !== 'daily' && splanPeriodKnown() && b.expiresAt && b.expiresAt - now <= SPLAN_EXPIRE_SOON_MS) return 'warn';
    return remPct <= SPLAN_LOW_PCT ? 'warn' : 'ok';
  }
  function splanMd(ts) {
    if (!ts || !isFinite(ts)) return '';
    var dt = new Date(ts);
    if (isNaN(dt.getTime())) return '';
    var md = pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
    return dt.getFullYear() === new Date().getFullYear() ? md : dt.getFullYear() + '-' + md;
  }
  /* the moment a bucket's figures stop describing it: an expiry for a grant,
   * a restore for a daily bucket — and merely "due" when the source could not
   * tell which */
  function splanExpiryPrefix(b) {
    if (!splanPeriodKnown()) return 'spDuePrefix';
    return b.period === 'daily' ? 'spRestoresPrefix' : 'spExpiresPrefix';
  }
  function splanBucketTitle(b, now) {
    var parts = [];
    if (b.models.length) parts.push(b.models.join(', '));
    parts.push(uiTF('spTotals', { total: fmt(b.total), used: fmt(b.used), left: fmt(b.remaining) }));
    if (b.expiresAt) parts.push(uiT(splanExpiryPrefix(b)) + fmtExpire(b.expiresAt));
    return parts.join(' · ');
  }

  function splanSummarize(now) {
    now = now || Date.now();
    var d = startPlanData;
    var sum = {
      present: Boolean(d),
      unreadable: !d || d.unreadable,
      /* blank = nothing to draw: never read, unreadable, or read too long ago
       * to describe the current period (note names the reason) */
      blank: !d || d.unreadable,
      state: d ? 'unreadable' : 'unread', tone: 'mute',
      badgeKey: d && d.unreadable ? 'spBadgeUnreadable' : 'spBadgeUnread', badgeCls: 'muted',
      note: d ? 'spNoteUnreadable' : 'spNoteAbsent',
      alert: null,
      all: [], ot: [], day: [], expiredLost: 0, staleDaily: 0,
      remTotal: 0, usedTotal: 0, grantTotal: 0,
      pRem: 0, pUsed: 0, pExpiry: null, remPct: 0, usedPct: 0,
      otRem: 0, dayRem: 0, otExpiry: null, dayExpiry: null,
      models: [],
      periodKnown: d ? d.periodKnown !== false : true,
      planTitle: d ? d.planTitle : '',
      planCount: d ? d.planCount : 1, at: d ? d.at : 0
    };
    if (sum.blank) return sum;
    var i, b, k;
    var modelKeys = [];
    for (i = 0; i < d.buckets.length; i++) {
      b = d.buckets[i];
      /* a daily bucket read on an earlier local day describes a day that is
       * over; it leaves the summary (the reading itself is kept) */
      if (b.period === 'daily' && !splanSameLocalDay(d.at, now)) { sum.staleDaily++; continue; }
      if (b.expiresAt && b.expiresAt <= now) { sum.expiredLost += b.remaining; continue; }
      sum.all.push(b);
      if (b.period === 'daily') sum.day.push(b); else sum.ot.push(b);
      sum.remTotal += b.remaining; sum.usedTotal += b.used; sum.grantTotal += b.total;
      for (k = 0; k < b.models.length; k++) {
        var mk = splanModelKey(b.models[k]);
        if (modelKeys.indexOf(mk) < 0) { modelKeys.push(mk); sum.models.push(b.models[k]); }
      }
    }
    /* the primary metric is the one-time grants; the daily group stands in
     * only when the account holds no grant at all */
    var prim = sum.ot.length ? sum.ot : sum.day;
    var pTot = 0;
    for (i = 0; i < prim.length; i++) {
      sum.pRem += prim[i].remaining; sum.pUsed += prim[i].used; pTot += prim[i].total;
      if (prim[i].expiresAt && (!sum.pExpiry || prim[i].expiresAt < sum.pExpiry)) sum.pExpiry = prim[i].expiresAt;
    }
    for (i = 0; i < sum.ot.length; i++) {
      sum.otRem += sum.ot[i].remaining;
      if (sum.ot[i].expiresAt && (!sum.otExpiry || sum.ot[i].expiresAt < sum.otExpiry)) sum.otExpiry = sum.ot[i].expiresAt;
    }
    for (i = 0; i < sum.day.length; i++) {
      sum.dayRem += sum.day[i].remaining;
      if (sum.day[i].expiresAt && (!sum.dayExpiry || sum.day[i].expiresAt < sum.dayExpiry)) sum.dayExpiry = sum.day[i].expiresAt;
    }
    sum.remPct = splanPct(sum.pRem, pTot);
    sum.usedPct = splanPct(sum.pUsed, pTot);

    /* does the current model still have a bucket to draw from? unknown scope
     * (no model list on any bucket) never raises this */
    var model = (ctxData && ctxData.model) ? splanModelKey(ctxData.model) : '';
    var scoped = sum.all.some(function (x) { return x.models.length > 0; });
    var serves = function (x) {
      return x.remaining > 0 && (x.models.length === 0 || x.models.some(function (m) { return splanModelKey(m) === model; }));
    };
    var alt = null;
    for (i = 0; i < sum.all.length; i++) {
      if (sum.all[i].remaining > 0 && sum.all[i].models.length && !serves(sum.all[i])) { alt = sum.all[i]; break; }
    }
    var modelState = Boolean(model && scoped && alt && !sum.all.some(serves));

    var st = 'ok', tone = 'ok', key = 'vialBadgeOk', cls = '';
    /* "expired · void" is a claim only a period-known reading can make: the
     * settings card prints one reset time for grants and daily buckets alike,
     * so a lapse there may be a restore — that reading is merely out of date */
    if (!sum.all.length && sum.periodKnown && sum.expiredLost) { st = 'expired'; tone = 'mute'; key = 'spBadgeExpired'; cls = 'muted'; }
    else if (!sum.all.length) { st = 'stale'; tone = 'mute'; key = 'spBadgeStale'; cls = 'muted'; }
    else if (sum.pRem <= 0) { st = 'exhaust'; tone = 'bad'; key = 'spBadgeExhaust'; cls = 'bad'; }
    else if (modelState) { st = 'model'; tone = 'bad'; key = 'spBadgeModel'; cls = 'bad'; }
    else if (sum.periodKnown && sum.otExpiry && sum.otExpiry - now <= SPLAN_EXPIRE_SOON_MS) { st = 'expiring'; tone = 'warn'; key = 'spBadgeExpiring'; cls = 'mid'; }
    else if (sum.remPct <= SPLAN_LOW_PCT) { st = 'low'; tone = 'warn'; key = 'spBadgeLow'; cls = 'mid'; }
    else if (sum.ot.length && sum.day.length && sum.dayRem <= 0) { st = 'daily'; key = 'spBadgeDaily'; cls = 'mid'; }
    else if (sum.remPct < SPLAN_MID_PCT) { st = 'mid'; key = 'vialBadgeMid'; cls = 'mid'; }
    sum.state = st; sum.tone = tone; sum.badgeKey = key; sum.badgeCls = cls;
    if (st === 'stale') { sum.blank = true; sum.note = 'spNoteStale'; }

    if (st === 'expired') sum.alert = { kind: 'expired', cls: 'mute', text: uiTF('spAlertExpired', { n: fmt(sum.expiredLost) }) };
    else if (st === 'exhaust') sum.alert = { kind: 'exhaust', cls: 'bad', text: uiT('spAlertExhaust') };
    else if (st === 'model') sum.alert = { kind: 'model', cls: 'bad', text: uiTF('spAlertModel', { model: splanModelName(ctxData.model), alt: alt.models.join(', '), n: fmt(alt.remaining) }) };
    else if (st === 'expiring') sum.alert = { kind: 'expiring', cls: 'warn', text: uiTF('spAlertExpiring', { dur: fmtDurHuman(sum.otExpiry - now), n: fmt(sum.otRem) }) };
    else if (st === 'low') sum.alert = { kind: 'low', cls: 'warn', text: uiTF('spAlertLow', { pct: sum.remPct, n: fmt(sum.pRem) }) };
    else if (st === 'daily') sum.alert = { kind: 'daily', cls: 'warn', text: uiT('spAlertDaily') };
    return sum;
  }

  /* ---- shared pieces ------------------------------------------------------- */
  function splanGroupsHtml(sum, rowFn, grpCls, hdCls, now) {
    var html = '';
    var rows = function (list) { return list.map(function (b) { return rowFn(b, now); }).join(''); };
    if (sum.ot.length) {
      /* a period-unknown reading is one neutral group: the card's reset time
       * reads the same for a grant and a daily bucket, so neither is claimed */
      var unknown = !sum.periodKnown;
      html += '<div class="' + grpCls + '"><div class="' + hdCls + '"><span>' + wbEsc(uiT(unknown ? 'spGrpQuota' : 'spGrpOt')) + '</span><span>' +
        wbEsc(uiT(unknown ? 'spDuePrefix' : 'spExpiresPrefix') + fmtExpireShort(sum.otExpiry, now)) + '</span></div>' +
        rows(sum.ot) + '</div>';
    }
    if (sum.day.length) {
      html += '<div class="' + grpCls + '"><div class="' + hdCls + '"><span>' + wbEsc(uiT('spGrpDay')) + '</span><span>' +
        wbEsc(sum.dayExpiry ? uiT('spRestoresPrefix') + fmtExpireShort(sum.dayExpiry, now) : uiT('spRestoresDaily')) + '</span></div>' +
        rows(sum.day) + '</div>';
    }
    return html;
  }

  /* ---- HUD (variant C) ----------------------------------------------------- */
  function splanHudBucketRow(b, now) {
    var isRem = quotaMode === 'remaining';
    var dispPct = isRem ? splanPct(b.remaining, b.total) : splanPct(b.used, b.total);
    return '<div class="zp-sp-bkt" data-zp-sp-bkt="1" title="' + wbEsc(splanBucketTitle(b, now)) + '">' +
      '<div class="zp-sp-bl1"><span class="zp-sp-bname">' + wbEsc(b.name) + '</span>' +
      '<span class="zp-sp-bval">' + dispPct + '% · ' + wbEsc(fmt(isRem ? b.remaining : b.used) + '/' + fmt(b.total)) + '</span></div>' +
      '<div class="zp-bar"><div class="zp-fill ' + splanTone(b, now) + '" style="width:' + dispPct + '%"></div></div>' +
      '</div>';
  }

  function splanHudRowHtmlInner(now) {
    var sum = splanSummarize(now);
    splanEnsureStyle();
    var isRem = quotaMode === 'remaining';
    var title = uiT('planNameStart') + (sum.planTitle ? ' · ' + sum.planTitle : '') + ' · ' + uiT('spFree') + ' · ' + (isRem ? uiT('quotaRowRemTitle') : uiT('quotaRowUsedTitle'));
    if (sum.at) title += ' · ' + uiTF('spReadAgo', { ago: fmtAgoHuman(now - sum.at) });
    var open = '<div class="zp-row zp-sp" data-zp-sp="1" data-zp-quota-mode="' + quotaMode + '" data-zp-sp-state="' + sum.state + '" title="' + wbEsc(title) + '">';
    var head = '<span>' + wbEsc(uiT('planNameStart')) + ' <i class="zp-sp-tag ' + sum.tone + '">' + wbEsc(uiT('spFree')) + '</i>';
    var val = function (cls, text) { return '<span class="zp-val zp-sp-val ' + cls + '">' + wbEsc(text) + '</span>'; };
    if (sum.blank) {
      return open + '<div class="zp-lab">' + head + '</span>' + val('mute', '—') + '</div>' +
        '<div class="zp-sub">' + wbEsc(uiT(sum.note)) + '</div></div>';
    }
    var tog = sum.all.length
      ? '<button type="button" class="zp-sp-tog" data-zp-sp-tog="1" title="' + wbEsc(uiT('spToggleTip')) + '">' +
        wbEsc(splanDrawerOpen ? uiT('spCollapse') : uiTF('spToggle', { n: sum.all.length })) + '</button>'
      : '';
    var valText;
    if (sum.state === 'expired') valText = uiT('spExpiredShort');
    else if (isRem) valText = fmt(sum.pRem) + (sum.pExpiry ? ' · ' + splanMd(sum.pExpiry) : '');
    else valText = uiT('spUsedPrefix') + fmt(sum.pUsed);
    /* group totals: whenever both groups exist (the split matters), or in used
     * mode where the head line carries no remaining figure */
    var subParts = [];
    if ((sum.ot.length && sum.day.length) || !isRem) {
      if (!sum.periodKnown) subParts.push(uiT('spQuotaShort') + fmt(sum.remTotal));
      else {
        if (sum.ot.length) subParts.push(uiT('spOtShort') + fmt(sum.otRem));
        if (sum.day.length) subParts.push(uiT('spDayShort') + fmt(sum.dayRem));
      }
    }
    if (sum.models.length) {
      subParts.push(sum.models.slice(0, 3).join(', ') + (sum.models.length > 3 ? ' +' + (sum.models.length - 3) : ''));
    }
    if (sum.at && now - sum.at > SPLAN_READ_AGE_MS) subParts.push(uiTF('spReadAgo', { ago: fmtAgoHuman(now - sum.at) }));
    var sub = subParts.length ? '<div class="zp-sub">' + wbEsc(subParts.join(' · ')) + '</div>' : '';
    var bar = sum.state === 'expired' ? ''
      : '<div class="zp-bar"><div class="zp-fill ' + sum.tone + '" style="width:' + (isRem ? sum.remPct : sum.usedPct) + '%"></div></div>';
    var alert = sum.alert
      ? '<div class="zp-sp-alert ' + sum.alert.cls + '" data-zp-sp-alert="' + sum.alert.kind + '">' + wbEsc(sum.alert.text) + '</div>'
      : '';
    var drawer = (splanDrawerOpen && sum.all.length)
      ? '<div class="zp-sp-drawer" data-zp-sp-drawer="1">' +
        splanGroupsHtml(sum, splanHudBucketRow, 'zp-sp-grp', 'zp-sp-ghd', now) + '</div>'
      : '';
    return open + '<div class="zp-lab">' + head + tog + '</span>' + val(sum.tone, valText) + '</div>' +
      bar + sub + alert + drawer + '</div>';
  }
  /* never throws: renderBody also runs outside zpStep (setQuotaMode, API) */
  function splanHudRowHtml(now) {
    try { return splanHudRowHtmlInner(now || Date.now()); } catch (e) { return ''; }
  }
  function splanHudWire() {
    var body = document.getElementById('zp-body');
    if (!body || body.dataset.splanWired === '1') return;
    body.dataset.splanWired = '1';
    zpAddListener(body, 'click', function (e) {
      if (zpStale()) return;
      var tog = e.target && e.target.closest ? e.target.closest('[data-zp-sp-tog]') : null;
      if (!tog) return;
      splanDrawerOpen = !splanDrawerOpen;
      e.stopPropagation();
      if (__zpApi && __zpApi.data) renderBody(__zpApi.data);
    });
  }

  /* ---- vial popover (variant B) -------------------------------------------- */
  function splanVialBucketRow(b, now) {
    var isRem = quotaMode === 'remaining';
    var dispPct = isRem ? splanPct(b.remaining, b.total) : splanPct(b.used, b.total);
    var fcParts = [];
    if (b.models.length) fcParts.push(b.models.join(', '));
    fcParts.push(uiTF('spTotals', { total: fmt(b.total), used: fmt(b.used), left: fmt(b.remaining) }));
    if (b.expiresAt) {
      /* the card's reset time is "due" for a grant and a daily bucket alike */
      fcParts.push(!splanPeriodKnown()
        ? uiT('spDuePrefix') + fmtExpireShort(b.expiresAt, now)
        : b.period === 'daily'
          ? uiT('spRestoresPrefix') + fmtExpireShort(b.expiresAt, now)
          : uiTF('spExpiresIn', { dur: fmtDurHuman(b.expiresAt - now) }));
    }
    return '<div class="zp-vc-qrow zp-sp-vrow" data-zp-sp-bkt="1" title="' + wbEsc(splanBucketTitle(b, now)) + '">' +
      '<span class="zp-vc-qlab">' + wbEsc(b.name) + '</span>' +
      '<div class="zp-vc-qbar"><div class="zp-vc-qfill ' + splanTone(b, now) + '" style="width:' + dispPct + '%"></div></div>' +
      '<span class="zp-vc-qval">' + dispPct + '% <span class="treset">· ' +
      wbEsc(fmt(isRem ? b.remaining : b.used) + '/' + fmt(b.total)) + '</span></span>' +
      '<div class="zp-vc-qfc">' + wbEsc(fcParts.join(' · ')) + '</div>' +
      '</div>';
  }

  function splanVialRenderInner(c, now) {
    var sum = splanSummarize(now);
    splanEnsureStyle();
    var body = '';
    if (sum.blank) {
      body = '<div class="zp-sp-note" data-zp-sp-note="' + (sum.state === 'unread' ? 'absent' : sum.state) + '">' +
        wbEsc(uiT(sum.note)) + '</div>';
    } else {
      // a loss (exhausted / expired / model) gets the note; the softer alerts
      // stay on the HUD and in the badge wording
      var loss = sum.alert && sum.alert.cls !== 'warn';
      body = (loss ? '<div class="zp-sp-note ' + sum.alert.cls + '" data-zp-sp-note="' + sum.alert.kind + '">' +
        wbEsc(sum.alert.text) + '</div>' : '') +
        '<div class="zp-sp-vwrap">' + splanGroupsHtml(sum, splanVialBucketRow, 'zp-sp-vgrp', 'zp-sp-vhd', now) + '</div>';
    }
    return {
      html: '<div class="zp-sp-vial" data-zp-sp-vial="1">' + body + '</div>',
      count: sum.blank ? 0 : sum.all.length,
      badge: uiT(sum.badgeKey), badgeCls: sum.badgeCls
    };
  }
  /* null off the start-plan tier (the caller keeps the monitor rows); never throws */
  function splanVialRender(c) {
    if (!c || c.planKind !== 'start-plan') return null;
    try { return splanVialRenderInner(c, Date.now()); } catch (e) { return null; }
  }

  /* ---- settings-page reader -------------------------------------------------
   * The maintainer-picked source: while ZCode's Settings is open, read the
   * model provider's Start Plan card straight out of the host DOM — no request
   * of PRISM's own, nothing kept beyond the page's memory. The settings tick
   * (19b) calls splanReadTick() once a second.
   *
   * Card shape, from the host's own components (drr / Dnr / Jnr / Ynr): per
   * plan one card — h3 = plan name, a status row carrying "过期时间 {date}",
   * a divider, then the balance block: h4 "今日余额" (+ "到期 {date}") and one
   * block per limit whose children are, in order: label · [percent + reset
   * label] · bar · "remaining / total". Positioned children, not class names:
   * a restyle leaves the reader working; a restructure turns the reading
   * unreadable instead of wrong.
   *
   * What the card does not carry stays unknown rather than guessed:
   *   • period — the reset label is the bucket's own expires_at for one-time
   *     and daily buckets alike, so the reading is period-unknown;
   *   • model scope — the label is the bucket's show_name, which says nothing
   *     about models, so no bucket ever claims a scope.
   * Every figure is checked against a second rendering of the same ratio (the
   * bar width) before it is believed. */
  var SPLAN_BALANCE_TITLES = ['今日余额', "today's balance", '本日の残高', 'баланс на сегодня', '오늘 잔액',
    'saldo de hoy', 'saldo de hoje', 'saldo hari ini', 'आज का बैलेंस', 'bugünkü bakiye'];
  /* locales whose month names the reader can look for: the host's languages
   * (plus the page's own), tried after what the document reports */
  var SPLAN_LOCALES = ['zh-CN', 'zh-TW', 'en-US', 'en-GB', 'ja-JP', 'ko-KR', 'ru-RU', 'es-ES', 'pt-BR', 'pt-PT',
    'id-ID', 'hi-IN', 'tr-TR', 'de-DE', 'fr-FR'];

  /* digits as Intl prints them for these locales (Latin plus the Arabic-Indic
   * sets), so a grouped integer reduces to its digits */
  function splanDigits(str) {
    return String(str == null ? '' : str)
      .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x660); })
      .replace(/[\u06f0-\u06f9]/g, function (c) { return String(c.charCodeAt(0) - 0x6f0); });
  }
  function splanParseInt(str) {
    var s = splanDigits(str).replace(/\D/g, '');
    return s.length > 0 && s.length <= 15 ? Number(s) : null;
  }

  /* The card prints dates through Intl in the host locale, and that differs
   * per language in month name, in day order and even in the time separator
   * ("Dec 24, 09:05" · "24 Dec, 09:05" · "24 дек., 09:05" · "24 Des, 09.05").
   * Rather than a pattern per language, the reader asks the same engine what
   * each month is called and looks for that in the text: day and time are
   * digits everywhere. Built once, on the first card ever read. */
  var splanLexicon = null;
  function splanMonthLexicon() {
    if (splanLexicon) return splanLexicon;
    var tags = [];
    var push = function (t) { t = splanNorm(t).toLowerCase(); if (t && tags.indexOf(t) < 0) tags.push(t); };
    try {
      if (document.documentElement && document.documentElement.lang) push(document.documentElement.lang);
      if (navigator.languages && navigator.languages.length) {
        for (var n = 0; n < navigator.languages.length; n++) push(navigator.languages[n]);
      }
      if (navigator.language) push(navigator.language);
    } catch (e) {}
    for (var i = 0; i < SPLAN_LOCALES.length; i++) push(SPLAN_LOCALES[i]);
    var lex = [];
    for (i = 0; i < tags.length; i++) {
      var names = [];
      try {
        var one = new Intl.DateTimeFormat(tags[i], { month: 'short' });
        for (var m = 0; m < 12; m++) names.push(splanDigits(splanNorm(one.format(new Date(2026, m, 10)))));
      } catch (e2) { continue; } // not a tag this engine takes
      lex.push(names);
    }
    splanLexicon = lex;
    return lex;
  }

  /* "{date}[ HH:mm]" as the card prints it → {ts, hasTime}; null for text
   * that is not a date this engine can name — no date beats a wrong one */
  function splanParseDateText(str) {
    var s = splanDigits(splanNorm(str));
    var tm = /(\d{1,2})[:.](\d{2})/.exec(s);
    var hasTime = Boolean(tm);
    var hh = hasTime ? Number(tm[1]) : 0, mi = hasTime ? Number(tm[2]) : 0;
    if (hh === 24) hh = 0; // hour12:false prints midnight as 24:00 on some ICU builds
    var rest = hasTime ? s.replace(tm[0], ' ') : s;
    var ym = /(^|\D)(\d{4})(?!\d)/.exec(rest);
    // the host prints a year only when it differs from the current one
    var year = ym ? Number(ym[2]) : new Date().getFullYear();
    if (ym) rest = rest.replace(ym[2], ' ');
    var lex = splanMonthLexicon(), month = 0, hit = -1, hitLen = 0, i, m, nm, at;
    for (i = 0; i < lex.length && !month; i++) {
      for (m = 0; m < 12 && !month; m++) {
        nm = lex[i][m];
        if (!nm || /^\d+$/.test(nm)) continue; // a bare number is no name
        at = rest.indexOf(nm);
        while (at > 0 && /\d/.test(rest.charAt(at - 1))) at = rest.indexOf(nm, at + 1); // "1月" inside "11月"
        if (at >= 0) { month = m + 1; hit = at; hitLen = nm.length; }
      }
    }
    var dm = month ? /(^|\D)(\d{1,2})(?!\d)/.exec(rest.slice(0, hit) + ' ' + rest.slice(hit + hitLen)) : null;
    if (!dm) return null;
    var day = Number(dm[2]);
    var dt = new Date(year, month - 1, day, hh, mi, 0, 0);
    if (isNaN(dt.getTime()) || dt.getMonth() !== month - 1 || dt.getDate() !== day || hh > 23 || mi > 59) return null;
    return { ts: dt.getTime(), hasTime: hasTime };
  }
  /* a bare "HH:mm" reset label is a time today (the host prints it so only
   * for a reset that falls on the current day) */
  function splanTodayAt(hh, mi) {
    var d = new Date();
    d.setHours(hh, mi, 0, 0);
    return d.getTime();
  }

  /* one limit block (Ynr). The figures and the bar are two renderings of one
   * ratio; a block whose two disagree is not read at all. */
  function splanReadBlock(el) {
    var c = el.children;
    if (c.length < 4) return null;
    var figs = splanDigits(splanNorm(c[3].textContent)).split('/');
    if (figs.length !== 2) return null;
    var rem = splanParseInt(figs[0]), tot = splanParseInt(figs[1]);
    if (rem == null || tot == null || !(tot > 0) || rem > tot) return null;
    var fill = c[2].firstElementChild;
    var width = fill && fill.style ? parseFloat(fill.style.width) : NaN;
    // Intl rounds both figures to integers, so a tiny grant may drift
    if (!isFinite(width) || Math.abs(width - rem / tot * 100) > Math.max(1, 200 / tot)) return null;
    var row = c[1].children;
    var reset = { kind: 'none', ts: null, hasTime: false };
    if (row.length > 1) {
      var t = splanDigits(splanNorm(row[1].textContent));
      var tm = /^(\d{1,2})[:.](\d{2})$/.exec(t);
      var pd = tm ? null : splanParseDateText(t);
      if (tm) reset = { kind: 'time', ts: splanTodayAt(Number(tm[1]), Number(tm[2])), hasTime: true };
      else if (pd) reset = { kind: 'date', ts: pd.ts, hasTime: pd.hasTime };
      else reset = { kind: 'unreadable', ts: null, hasTime: false };
    }
    return { name: splanNorm(c[0].textContent).slice(0, 60) || '—', total: tot, used: tot - rem, remaining: rem, reset: reset };
  }

  /* the balance block under an h4 "今日余额" (Jnr): a header row — title cell
   * (h4, plus a spinner while fetching) and the right-hand "到期 {date}" —
   * then one row of limit blocks. null when the node is not that block. */
  function splanReadCard(h4) {
    var cell = h4.parentElement, headRow = cell ? cell.parentElement : null, root = headRow ? headRow.parentElement : null;
    if (!root || !headRow || headRow === root) return null;
    var blocks = [], i, k, b;
    for (i = 0; i < root.children.length && blocks.length < SPLAN_MAX_BUCKETS; i++) {
      var rowEl = root.children[i];
      if (rowEl === headRow) continue;
      b = splanReadBlock(rowEl);
      if (b) { blocks.push(b); continue; }
      for (k = 0; k < rowEl.children.length && blocks.length < SPLAN_MAX_BUCKETS; k++) {
        b = splanReadBlock(rowEl.children[k]);
        if (b) blocks.push(b);
      }
    }
    /* the plan card around the block: h3 plan name · status row · divider ·
     * block — the nearest ancestor holding exactly one balance heading */
    var card = root.parentElement;
    for (i = 0; i < 3 && card && !(card.querySelector('h3') && card.querySelectorAll('h4').length <= 1); i++) card = card.parentElement;
    var due = null;
    if (headRow.children.length > 1) due = splanParseDateText(headRow.children[headRow.children.length - 1].textContent);
    if (!due && card) {
      // no "到期" label: the status row's last bare date is the expiry (a
      // "待生效 {date}" span, when present, comes before it)
      var spans = card.querySelectorAll('span');
      for (k = spans.length - 1; k >= 0 && !due; k--) {
        if (spans[k].children.length || root.contains(spans[k])) continue;
        due = splanParseDateText(spans[k].textContent);
      }
    }
    for (i = 0; i < blocks.length; i++) {
      var r = blocks[i].reset, exp = null;
      if (r.kind === 'none') exp = due ? due.ts : null;                       // no time of its own: the plan's
      else if (r.kind === 'time' || r.hasTime) exp = r.ts;                      // its own instant
      else if (r.kind === 'date') exp = due && splanSameLocalDay(r.ts, due.ts) ? due.ts : r.ts; // a bare date on the plan's last day takes the plan's time
      // 'unreadable' stays null: a time the reader cannot name is not guessed
      blocks[i] = { name: blocks[i].name, total: blocks[i].total, used: blocks[i].used, remaining: blocks[i].remaining, expiresAt: exp };
    }
    var h3 = card ? card.querySelector('h3') : null;
    return {
      title: h3 ? splanNorm(h3.textContent).slice(0, 60) : '',
      loading: !blocks.length && Boolean(headRow.querySelector('svg')),
      blocks: blocks
    };
  }

  /* ---- the store ------------------------------------------------------------
   * The last reading outlives the page in localStorage (key disclosed in
   * SECURITY.md and both READMEs): a restart must not drop the HUD back to
   * 未读取 before Settings is opened again. Only a readable reading is kept —
   * an unreadable or cleared one removes the key, because after a restart
   * "unreadable" would be a claim about a read that is not happening. What
   * comes back is untrusted input: it is normalized again on the way in, and
   * anything that is not a v1 reading is discarded together with the key.
   * Account figures only (bucket names, remaining/total, expiry, read time) —
   * never a credential, and never part of the settings export, which walks the
   * SP_PREFS table and not the key prefix. */
  function splanStoreDrop() {
    try { localStorage.removeItem(LS_START_PLAN_KEY); } catch (e) {}
    splanSavedAt = 0;
  }
  function splanRestore() {
    try {
      var raw = localStorage.getItem(LS_START_PLAN_KEY);
      if (!raw) return null;
      var env = null;
      if (raw.length <= SPLAN_STORE_MAX) {
        try { env = JSON.parse(raw); } catch (e2) { env = null; } // not JSON: dropped with the key, like a wrong envelope
      }
      var d = env && env.v === 1 && env.d && typeof env.d === 'object' ? splanNormalize(env.d) : null;
      if (!d || d.unreadable) { splanStoreDrop(); return null; }
      splanSavedAt = splanNum(env.at) || d.at;
      return d;
    } catch (e) { return null; } // storage blocked: start as never read
  }
  function splanPersist(d, now) {
    try {
      if (!d || d.unreadable || !d.buckets.length) { splanStoreDrop(); return; }
      localStorage.setItem(LS_START_PLAN_KEY, JSON.stringify({ v: 1, at: now, d: d }));
      splanSavedAt = now;
    } catch (e) {} // storage blocked or over quota: the in-memory reading still renders
  }

  /* the reader's write side. An unchanged reading only moves its read time:
   * the tick runs every second, and a repaint per tick would be churn */
  function splanSig(d) {
    return JSON.stringify([d.unreadable, d.periodKnown, d.planCount, d.planTitle, d.buckets]);
  }
  function splanApply(d) {
    startPlanData = d;
    splanPersist(d, d ? d.at : Date.now());
    if (__zpApi && __zpApi.data) renderBody(__zpApi.data);
    vialRefreshOpenPop();
  }
  function splanCommit(reading) {
    var d = splanNormalize(reading);
    if (!d) return false;
    var prev = startPlanData;
    if (prev && splanSig(prev) === splanSig(d)) {
      prev.at = d.at;
      if (d.at - splanSavedAt >= SPLAN_SAVE_EVERY_MS) splanPersist(prev, d.at);
      return false;
    }
    splanApply(d);
    return true;
  }
  /* one pass over the Settings page → {card: absent|loading|found, committed,
   * blocks}. Never throws: it runs on the settings tick, outside zpStep.
   *   • absent — Settings closed, or open on a section without the card: the
   *     last reading stands;
   *   • loading — the card is fetching: a blank must not overwrite a reading;
   *   • found with no readable block — committed as unreadable (a blank is not
   *     a zero), so the HUD says so instead of showing a figure. */
  function splanReadTick() {
    var out = { card: 'absent', committed: false, blocks: 0 };
    try {
      var pg = document.querySelector('[data-testid="settings-page"]');
      if (!pg) return out;
      var h4s = pg.querySelectorAll('h4'), cards = [], loading = false, i;
      for (i = 0; i < h4s.length; i++) {
        var title = splanNorm(h4s[i].textContent).toLowerCase().replace(/[\u2018\u2019]/g, "'");
        if (SPLAN_BALANCE_TITLES.indexOf(title) < 0) continue;
        var card = splanReadCard(h4s[i]);
        if (!card) continue;
        if (card.loading) loading = true; else cards.push(card);
      }
      if (!cards.length) { out.card = loading ? 'loading' : 'absent'; return out; }
      out.card = 'found';
      var reading = { at: Date.now(), source: 'settings-page', periodKnown: false, planCount: cards.length + (loading ? 1 : 0), planTitle: '', buckets: [] };
      for (i = 0; i < cards.length; i++) {
        if (!reading.planTitle) reading.planTitle = cards[i].title;
        for (var k = 0; k < cards[i].blocks.length && reading.buckets.length < SPLAN_MAX_BUCKETS; k++) reading.buckets.push(cards[i].blocks[k]);
      }
      out.blocks = reading.buckets.length;
      out.committed = splanCommit(reading);
      return out;
    } catch (e) { out.error = String((e && e.message) || e).slice(0, 120); return out; }
  }
  /* ---- session following (v0.11) ---------------------------------------
   * The host's main pane carries data-session-id (probe-verified 2026-12-02:
   * exactly one live node, wraps composer+timeline, flips on switch; the URL
   * never carries the id). Read it, expose getSessionId() for the daemon's
   * 3s probe (fallback channel), and watch switches to pull the fresh
   * snapshot straight from the omni gateway's GET /session (fast path; the
   * daemon's per-target push covers omni-off). Incoming ctx/speed whose
   * sessionId mismatches the focused one are dropped — a push computed for
   * the previous session mid-switch must never repaint the vial. */
  var zpSessionId = null;
  var zpSessionTimer = 0;
  var zpSessionModelDirty = false; // draft model/provider attr changed → re-enrich
  var SESS_ID_RE = /^sess_[A-Za-z0-9-]{6,80}$/;
  function zpReadSessionId() {
    var el = document.querySelector('[data-session-id]');
    var sid = el ? el.getAttribute('data-session-id') : null;
    if (sid === 'draft') return 'draft';
    return sid && SESS_ID_RE.test(sid) ? sid : null;
  }
  /* stale-ctx guard: apply remote ctx/speed only when it belongs to the
   * focused session (or either side is unknown — fixtures, home screen) */
  function zpSessionFresh(obj) {
    var sid = zpReadSessionId();
    if (!sid || !obj || typeof obj.sessionId !== 'string') return true;
    return obj.sessionId === sid;
  }

  /* ---- draft provider following (v0.21.x) --------------------------------
   * An unsent draft has no model_usage rows, so the daemon ctx carries no
   * provider metadata and the popover used to fall back to the Coding Plan
   * panel ("暂无数据") even when the composer had a third-party model
   * selected. The host exposes the live selection twice:
   *   • chat-model-select-trigger[data-model-current-value] =
   *       custom:<encodeURIComponent(providerId)>[:<encodeURIComponent(modelId)>]
   *     (host 4.1.2 builds every supplier value through this format; the
   *      legacy unencoded `builtin:<id>:<model>` shape is handled too)
   *   • [data-session-id="draft"] data-initial-draft-provider / -model
   *     (written by the pane only while its sessionId is null, i.e. draft)
   * Projecting that selection onto the draft ctx makes every consumer
   * (vialIsNonPlan / provider tab / model row / bg quota trigger) behave
   * exactly as it will after the first completed turn. Classification mirrors
   * data.mjs classifyProvider; name/protocol/capacity come from the daemon's
   * providerCatalog payload when present (otherwise the stripped id is the
   * label, matching resolveProviderInfo's fail-open behavior). */
  var ZP_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function zpDecodeUri(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }
  function zpModelSelection() {
    var trig = document.querySelector('[data-testid="v4-composer"] [data-testid="chat-model-select-trigger"]') ||
      document.querySelector('[data-testid="chat-model-select-trigger"]');
    var raw = trig ? trig.getAttribute('data-model-current-value') : null;
    var pid = null, mid = null;
    if (raw && raw.indexOf('custom:') === 0) {
      var rest = raw.slice(7);
      var parts = rest.split(':');
      if (parts.length >= 3 && parts[0] === 'builtin') {
        // legacy unencoded builtin id — host's own parser keeps the same case
        pid = parts[0] + ':' + parts[1];
        mid = parts.slice(2).join(':');
      } else {
        pid = parts[0];
        mid = parts.slice(1).join(':');
      }
      pid = pid ? zpDecodeUri(pid) : null;
      mid = mid ? zpDecodeUri(mid) : null;
    }
    if (!pid) {
      var pane = document.querySelector('[data-session-id="draft"]');
      if (pane) {
        var p = pane.getAttribute('data-initial-draft-provider');
        var m = pane.getAttribute('data-initial-draft-model');
        if (p) pid = p;
        if (!mid && m) mid = m;
      }
    }
    return (pid || mid) ? { providerId: pid || null, modelId: mid || null } : null;
  }
  function zpProviderKind(pid) {
    if (!pid) return null;
    if (/^(?:account|builtin):(?:bigmodel|zai)-.*plan\b/i.test(pid) || /^offpeak-idle-plan$/i.test(pid)) return 'plan';
    if (/^(?:account|builtin):(?:bigmodel|zai)$/i.test(pid)) return 'apikey';
    return 'third';
  }
  // mirror data.mjs planKindOf: the tier is read off the provider id (the host
  // labels the start-plan entry "BigModel- Coding Plan" in v2 config as well)
  function zpPlanKindOf(pid) {
    if (!pid) return null;
    var raw = String(pid).trim();
    if (/^offpeak-idle-plan$/i.test(raw)) return 'offpeak-idle-plan';
    var m = /^(?:account|builtin):(?:bigmodel|zai)-(start-plan|individual-coding-plan|team-coding-plan|offpeak-idle-plan)\b/i.exec(raw);
    return m ? m[1].toLowerCase() : null;
  }
  function zpProviderCatalogEntry(pid) {
    var d = (__zpApi && __zpApi.data) ? __zpApi.data : null;
    var cat = d && d.providerCatalog;
    if (!cat || !pid) return null;
    if (cat[pid]) return cat[pid];
    // mirror data.mjs catalogEntryFor: account:*plan ids alias the family's
    // builtin entries, picked by tier (start-plan reads its own entry)
    if (!/^account:(?:bigmodel|zai)-.*plan\b/i.test(pid)) return null;
    var isZai = /^account:zai-/i.test(pid);
    var cp = isZai ? 'builtin:zai-coding-plan' : 'builtin:bigmodel-coding-plan';
    var sp = isZai ? 'builtin:zai-start-plan' : 'builtin:bigmodel-start-plan';
    return zpPlanKindOf(pid) === 'start-plan' ? (cat[sp] || cat[cp] || null) : (cat[cp] || cat[sp] || null);
  }
  function zpProviderInfo(pid, mid) {
    var kind = zpProviderKind(pid);
    var planKind = kind === 'plan' ? zpPlanKindOf(pid) : null;
    var entry = zpProviderCatalogEntry(pid);
    var name = entry && entry.name ? String(entry.name) : null;
    if (kind === 'plan') name = planKind === 'start-plan' ? 'Start Plan' : planKind === 'team-coding-plan' ? 'Team Coding Plan' : 'Coding Plan';
    else if (kind === 'apikey') name = /^[^:]+:zai$/i.test(pid || '') ? 'Z.ai API' : 'BigModel API';
    else if (!name && pid) {
      var stripped = String(pid).replace(/^(?:account|builtin):/i, '');
      name = ZP_UUID_RE.test(stripped) ? 'custom' : stripped;
    }
    var cap = null;
    if (entry && entry.models && mid) {
      cap = entry.models[mid] || null;
      // mirror data.mjs modelsLower: config keys and host ids may differ in case
      if (!cap) {
        var want = String(mid).toLowerCase();
        for (var mk in entry.models) {
          if (mk.toLowerCase() === want) { cap = entry.models[mk]; break; }
        }
      }
    }
    var hasCap = Boolean(cap && cap.capacity > 0);
    return {
      kind: kind,
      planKind: planKind,
      name: name,
      protocol: entry && entry.protocol ? entry.protocol : null,
      capacity: hasCap ? cap.capacity : 0,
      capacitySource: hasCap ? (cap.source || 'config') : null,
    };
  }
  function zpDraftCapacityOn() {
    // independent switch (config.json draftCapacity, default on): gates only
    // the capacity write-back, so the empty vial's ticks can stay percent-based
    try {
      if (typeof spCfgGet === 'function') return spCfgGet('draftCapacity') !== 'off';
    } catch (e) {}
    return true;
  }
  function zpDraftCtxEnrich(ctx) {
    if (!ctx || ctx.sessionId !== 'draft') return ctx;
    var sel = zpModelSelection();
    var pid = sel ? sel.providerId : null;
    var mid = sel ? (sel.modelId || ctx.model) : null;
    var info = pid ? zpProviderInfo(pid, mid) : null;
    var capOn = zpDraftCapacityOn();
    var next = ctx;
    function put(k, v) {
      if (next[k] === v) return;
      if (next === ctx) next = Object.assign({}, ctx);
      next[k] = v;
    }
    put('providerId', pid);
    put('providerKind', info ? info.kind : null);
    put('planKind', info ? info.planKind : null);
    put('providerName', info ? info.name : null);
    put('protocol', info ? info.protocol : null);
    put('model', mid || null);
    put('capacity', info && capOn && info.capacity > 0 ? info.capacity : 0);
    put('capacitySource', info && capOn && info.capacity > 0 ? info.capacitySource : null);
    return next;
  }
  function zpDraftProviderSync() {
    if (zpStale() || !ctxData || ctxData.sessionId !== 'draft') return;
    var next = zpDraftCtxEnrich(ctxData);
    if (next === ctxData) return;
    ctxData = next;
    renderVial();
    vialRefreshOpenPop();
  }

  function zpSessionPull() {
    if (!zpSessionId) return;
    var seq = (zpSessionPull._seq = (zpSessionPull._seq || 0) + 1);
    if (zpSessionId === 'draft') {
      // unsent brand-new session (data-session-id="draft", verified live
      // 2026-12-02): no db.sqlite row exists yet — render the dormant empty
      // vial immediately without hitting the gateway (which stays sess_-only)
      ctxData = zpDraftCtxEnrich({
        sessionId: 'draft', model: null, input: 0, output: 0,
        cacheRead: 0, cacheWrite: 0, tokens: 0, capacity: 0, at: null,
        compacted: false, empty: true,
      });
      speedData = null;
      compactData = null; // draft session: no db rows yet, badge back to idle
      renderVial();
      var apiD = window.__zprism;
      if (apiD && apiD.data) {
        apiD.data = Object.assign({}, apiD.data, { speed: null });
        renderBody(apiD.data);
      } else renderBody({ speed: null });
      vialRefreshOpenPop();
      return;
    }
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) return; // omni off → daemon fallback only
    var mySeq = seq;
    var askSid = zpSessionId;
    try {
      fetch(m.baseUrl + '/session?sessionId=' + encodeURIComponent(askSid), {
        headers: { 'X-ZPrism-Token': m.token },
        // don't let a wedged gateway hold the switch forever; the seq guard
        // below already makes a late arrival inert, this just frees it
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(3000) : undefined,
      }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j || !j.ok || zpStale() || mySeq !== zpSessionPull._seq) return;
        // the focused pane may have flipped again mid-flight (second switch,
        // home screen, remounted pane) — seq can't see that, so re-check the
        // live DOM: a snapshot for a session that is no longer focused must
        // never repaint
        if (zpReadSessionId() !== askSid) return;
        if (j.ctx) { ctxData = j.ctx; renderVial(); }
        speedData = j.speed || null;
        compactData = j.compact || null;
        if (omniMeta) {
          // mirror omniSetMeta's validation; a null/invalid root clears the
          // previous session's root instead of letting relative links
          // resolve against the wrong workspace until the next meta push
          if (typeof j.wsRoot === 'string' && omniIsAbsPath(j.wsRoot)) omniMeta.wsRoot = j.wsRoot;
          else delete omniMeta.wsRoot;
        }
        var api = window.__zprism;
        if (api && api.data) {
          // write back so __zprism.data agrees with the guarded module vars
          api.data = Object.assign({}, api.data, { speed: speedData, compact: compactData });
          renderBody(api.data);
        } else renderBody({ speed: speedData, compact: compactData });
        vialRefreshOpenPop();
      }).catch(function () {});
    } catch (e) {}
  }
  function zpOnSessionCheck() {
    if (zpStale()) return;
    var sid = zpReadSessionId();
    var modelDirty = zpSessionModelDirty;
    zpSessionModelDirty = false;
    if (sid === zpSessionId) {
      // same session: only a draft re-enriches on a live model switch
      if (modelDirty && sid === 'draft') zpDraftProviderSync();
      return;
    }
    zpSessionId = sid;
    // The subtitle task belongs to the stream that produced it: retire it on
    // the switch so no old-session chunk is ever posted or backfilled under the
    // new session's ids (and the gateway can attribute the cancel).
    if (typeof thRetireSession === 'function') thRetireSession();
    zpSessionPull(); // fast path; daemon per-target push is the fallback
    // the workbench outline re-scopes on the same signal: its own observer
    // watches childList only, so an attribute-only switch (rows swapped in
    // the same React commit as the flip, or an empty session with no rows to
    // mount) would otherwise leave the previous session's turns registered
    wbScheduleHarvest();
    if (typeof zpDraftCheckRestore === 'function') zpDraftCheckRestore();
    if (typeof zpWorkSync === 'function') zpWorkSync();
  }
  function zpOnSessionAttr(records) {
    if (zpStale()) return; // stale generation: its observer never disconnects, so just go inert
    if (records) {
      for (var i = 0; i < records.length; i++) {
        var an = records[i].attributeName;
        if (an === 'data-model-current-value' || an === 'data-initial-draft-provider' || an === 'data-initial-draft-model') {
          zpSessionModelDirty = true;
        }
      }
    }
    if (zpSessionTimer) return;
    zpSessionTimer = setTimeout(function () {
      zpSessionTimer = 0;
      zpOnSessionCheck();
    }, 120);
  }

  /* ---- workbench: turn registry + code fold/sticky + outline + jumps ---
   * Live-calibrated anchors (2026-11-26):
   *   scroll port  [data-testid="v4-timeline"] (the overflow-y-auto list)
   *   user turn    row [data-testid^="v4-row-"] containing a
   *                [data-v4-user-input-bubble]; numeric data-row-id is stable
   *   code block   fenced code in assistant messages renders inside a
   *                per-row `diffs-container` SHADOW root (open) as a bare
   *                pre[data-file=""] directly under the shadowRoot — no
   *                Streamdown code-block wrapper in the chat surface, no
   *                header bar, and NO .line elements (the component renders
   *                a windowed gutter, so line counts are unknowable → the
   *                fold threshold is rendered HEIGHT). File-diff cards
   *                (data-file="path") have their own collapse UI: skipped.
   *                Styling crosses via adoptedStyleSheets on each shadow
   *                root (shared CSSStyleSheet, marked __zprism for unmount).
   * The timeline is VIRTUALIZED (windowed DOM + older-page pagination) and
   * the host's own turn navigator renders its dots lazily. To break through
   * virtualization, wbTimelineBridge() reads the host timeline's React fiber
   * by semantic props/hooks (virtualizedUnits/liveUnit visibleUserInputs +
   * rows fallback) to discover every loaded user turn with its exact
   * unitIndex, triggers onLoadAllOlder()/onLoadOlder() on demand when
   * canLoadOlder is true, and jumps unmounted turns via the host's native
   * scrollToQueryActionRef / virtualizer.scrollToIndex (falling back to an
   * adaptive bidirectional row-id-guided scroll search when no fiber bridge
   * is present). DOM harvesting remains active as fallback & text merger. */
  /* v0.4.2 hardening: the fold threshold is user-adjustable (HUD settings),
   * and fold state is remembered by CONTENT signature — the host rebuilds
   * diffs-container shadow roots while a turn streams (per-node state dies
   * with them), so a fold is re-applied whenever a block with the same code
   * text re-appears. Memory persists in localStorage (survives restarts),
   * FIFO-capped. Blocks with identical content fold as one. */
  var wbFoldMin = 360; // fold threshold, rendered code height in px
  var wbFoldMemo = new Set();
  /* LS is the shared source of truth: same-version payload copies can be
   * co-resident (a test's unmount/boot racing a daemon tick) and each holds
   * its own closure state — reloading both settings on every harvest makes
   * copies converge instead of fighting (one creates the bar, the next
   * removes it). */
  function wbReloadPersisted() {
    try {
      var v = parseInt(localStorage.getItem(LS_WB_FOLDMIN_KEY), 10);
      if (v >= 120 && v <= 2000) wbFoldMin = v;
    } catch (e) {}
    try {
      var arr = JSON.parse(localStorage.getItem(LS_WB_FOLDMEMO_KEY) || '[]');
      wbFoldMemo = new Set(Array.isArray(arr) ? arr.filter(function (s) { return typeof s === 'string'; }) : []);
    } catch (e) {}
  }
  wbReloadPersisted();
  function wbSetFoldMin(px) {
    px = Math.round(Number(px));
    if (!isFinite(px)) return wbFoldMin;
    wbFoldMin = Math.max(120, Math.min(2000, px));
    try { localStorage.setItem(LS_WB_FOLDMIN_KEY, String(wbFoldMin)); } catch (e) {}
    wbScheduleHarvest();
    return wbFoldMin;
  }
  function wbSig(pre) {
    // djb2 over head+tail sample plus full length (cheap, stable across
    // shadow-root rebuilds; streaming partial renders hash differently until
    // the text settles — by design)
    var t = String(pre.textContent || '');
    var s = t.slice(0, 8192) + (t.length > 8192 ? t.slice(-1024) : '');
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return h + ':' + t.length;
  }
  function wbMemoFold(sig, folded) {
    if (folded) { wbFoldMemo.delete(sig); wbFoldMemo.add(sig); } // refresh recency
    else wbFoldMemo.delete(sig);
    var keep = Array.from(wbFoldMemo);
    if (keep.length > 400) keep = keep.slice(keep.length - 400);
    wbFoldMemo = new Set(keep);
    try { localStorage.setItem(LS_WB_FOLDMEMO_KEY, JSON.stringify(keep)); } catch (e) {}
  }

  var wbTurns = new Map(); // data-row-id -> { id, text, nav?, unitIndex? }
  var wbConvKey = null;
  var wbLastJumpId = null;
  var wbHarvestTimer = 0;
  var wbBoundTimeline = null;
  var wbShadowSheet = null;
  var wbStats = { folds: 0, jumps: 0, restores: 0 };
  var wbJumpSeq = 0;
  var wbJumpTimer = 0;
  var wbJumpRaf = 0;
  var wbLoadSeq = 0;
  var wbLoadTimer = 0;
  var wbHistoryState = { key: null, loading: false, canLoadOlder: false, totalCount: 0, loadedRows: 0 };

  var wbEsc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var wbCleanText = function (s) {
    return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 90);
  };

  function wbConv() { return document.querySelector('[data-testid="conversation"]'); }
  function wbTimeline() { return document.querySelector('[data-testid="v4-timeline"]'); }

  /* Read the host timeline's React fiber by semantic prop/state shape (never
   * minified component names or fixed hook indices): exposes all loaded user
   * turns beyond the virtualized DOM window, exact virtualizer unitIndex,
   * native scrollToQueryActionRef jump, and onLoadAllOlder pagination. Fails
   * closed to null on fixtures or future host refactors so DOM-only mode works. */
  function wbTimelineBridge() {
    var tl = wbTimeline();
    if (!tl) return null;
    try {
      var keys = Object.keys(tl);
      var fk = null;
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].indexOf('__reactFiber$') === 0 || keys[i].indexOf('__reactInternalInstance$') === 0) {
          fk = keys[i];
          break;
        }
      }
      if (!fk) return null;
      var f = tl[fk];
      var found = null;
      for (var depth = 0; f && depth < 25; depth++, f = f.return) {
        var p = f.memoizedProps;
        if (p && typeof p === 'object' && Array.isArray(p.rows) &&
            ('scrollToQueryActionRef' in p || 'canLoadOlder' in p || 'onLoadAllOlder' in p || 'totalCount' in p)) {
          found = f;
          break;
        }
      }
      if (!found) return null;
      var props = found.memoizedProps;
      var unitState = null;
      var virtualizer = null;
      var h = found.memoizedState;
      for (var hi = 0; h && hi < 120; hi++, h = h.next) {
        var raw = h.memoizedState;
        var cand = Array.isArray(raw) ? raw[0] : raw;
        if (!cand || typeof cand !== 'object') continue;
        if (!unitState && Array.isArray(cand.virtualizedUnits) && ('liveUnitIndex' in cand)) {
          unitState = cand;
        }
        if (!virtualizer) {
          if (typeof cand.scrollToIndex === 'function' && typeof cand.getVirtualItems === 'function') {
            virtualizer = cand;
          } else if (cand.current && typeof cand.current === 'object' &&
              typeof cand.current.scrollToIndex === 'function' && typeof cand.current.getVirtualItems === 'function') {
            virtualizer = cand.current;
          }
        }
        if (unitState && virtualizer) break;
      }
      var stqRef = props.scrollToQueryActionRef;
      return {
        props: props,
        rows: props.rows,
        totalCount: typeof props.totalCount === 'number' ? props.totalCount : props.rows.length,
        canLoadOlder: !!props.canLoadOlder,
        loadingOlder: !!props.loadingOlder,
        onLoadOlder: typeof props.onLoadOlder === 'function' ? props.onLoadOlder : null,
        onLoadAllOlder: typeof props.onLoadAllOlder === 'function' ? props.onLoadAllOlder : null,
        scrollToQuery: stqRef && typeof stqRef.current === 'function' ? stqRef.current : null,
        unitState: unitState,
        virtualizer: virtualizer
      };
    } catch (e) {
      return null;
    }
  }

  function wbExtractBridgeTurns(bridge) {
    var out = [];
    if (!bridge) return out;
    var seen = new Set();
    try {
      var us = bridge.unitState;
      if (us && Array.isArray(us.virtualizedUnits)) {
        var pushUnit = function (u, uIdx) {
          if (!u || !Array.isArray(u.visibleUserInputs)) return;
          /* A unit can batch several prompts, so its own turnId names a prompt
           * only when the unit holds exactly one visible input — otherwise the
           * heading tree would be duplicated onto the wrong turns. */
          var visible = 0;
          for (var q = 0; q < u.visibleUserInputs.length; q++) {
            var it = u.visibleUserInputs[q];
            if (it && it.visibility !== 'hidden') visible++;
          }
          var soloTurn = visible === 1 ? wbTurnId(u.turnId) : '';
          for (var j = 0; j < u.visibleUserInputs.length; j++) {
            var item = u.visibleUserInputs[j];
            if (!item || item.visibility === 'hidden') continue;
            var id = Number(item.rowId);
            if (!isFinite(id) || seen.has(id)) continue;
            seen.add(id);
            out.push({ id: id, text: wbCleanText(item.text), unitIndex: uIdx, turnId: wbTurnId(item.turnId) || soloTurn });
          }
        };
        for (var i = 0; i < us.virtualizedUnits.length; i++) pushUnit(us.virtualizedUnits[i], i);
        if (us.liveUnit && typeof us.liveUnitIndex === 'number') pushUnit(us.liveUnit, us.liveUnitIndex);
      }
      if (!out.length && Array.isArray(bridge.rows)) {
        for (var k = 0; k < bridge.rows.length; k++) {
          var r = bridge.rows[k];
          if (!r || r.visibility === 'hidden') continue;
          if (r.kind !== 'userInput' && r.role !== 'user') continue;
          var rid = Number(r.rowId != null ? r.rowId : r.id);
          if (!isFinite(rid) || seen.has(rid)) continue;
          seen.add(rid);
          out.push({ id: rid, text: wbCleanText(r.text), unitIndex: null, turnId: wbTurnId(r.turnId) });
        }
      }
    } catch (e) {}
    return out;
  }

  function wbCancelJump() {
    wbJumpSeq++;
    if (wbJumpTimer) { clearTimeout(wbJumpTimer); wbJumpTimer = 0; }
    if (wbJumpRaf) { cancelAnimationFrame(wbJumpRaf); wbJumpRaf = 0; }
  }

  function wbEnsureFullHistory(force, onDone) {
    var bridge = wbTimelineBridge();
    if (!bridge || !bridge.canLoadOlder) {
      wbHistoryState.loading = false;
      wbHistoryState.canLoadOlder = false;
      if (typeof onDone === 'function') onDone(false);
      return false;
    }
    if (wbHistoryState.loading && !force) return true;
    wbHistoryState.loading = true;
    wbHistoryState.key = wbConvKey;
    var seq = ++wbLoadSeq;
    var key = wbConvKey;
    var pop = document.getElementById('zprism-wb-outline');
    if (pop && pop.style.display === 'block') wbRenderList(false);

    var finish = function (changed) {
      if (zpStale() || seq !== wbLoadSeq || key !== wbConvKey) return;
      wbHistoryState.loading = false;
      wbHarvest();
      var p = document.getElementById('zprism-wb-outline');
      if (p && p.style.display === 'block') wbRenderList(false);
      if (typeof onDone === 'function') onDone(changed);
    };

    var pumpOlder = function (hopsLeft, prevLoaded) {
      if (zpStale() || seq !== wbLoadSeq || key !== wbConvKey) return;
      var b = wbTimelineBridge();
      if (!b || !b.canLoadOlder || hopsLeft <= 0 || !b.onLoadOlder) {
        finish(true);
        return;
      }
      try {
        Promise.resolve(b.onLoadOlder()).then(function () {
          if (zpStale() || seq !== wbLoadSeq || key !== wbConvKey) return;
          wbLoadTimer = setTimeout(function () {
            wbLoadTimer = 0;
            if (zpStale() || seq !== wbLoadSeq || key !== wbConvKey) return;
            var b2 = wbTimelineBridge();
            var curLoaded = b2 ? b2.rows.length : prevLoaded;
            wbHarvest();
            var p = document.getElementById('zprism-wb-outline');
            if (p && p.style.display === 'block') wbRenderList(false);
            if (b2 && b2.canLoadOlder && curLoaded > prevLoaded) {
              pumpOlder(hopsLeft - 1, curLoaded);
            } else {
              finish(true);
            }
          }, 80);
        }).catch(function () { finish(false); });
      } catch (e) { finish(false); }
    };

    if (bridge.onLoadAllOlder) {
      try {
        Promise.resolve(bridge.onLoadAllOlder()).then(function () {
          if (zpStale() || seq !== wbLoadSeq || key !== wbConvKey) return;
          wbLoadTimer = setTimeout(function () {
            wbLoadTimer = 0;
            if (zpStale() || seq !== wbLoadSeq || key !== wbConvKey) return;
            var b2 = wbTimelineBridge();
            if (b2 && b2.canLoadOlder && b2.onLoadOlder) {
              pumpOlder(20, b2.rows.length);
            } else {
              finish(true);
            }
          }, 80);
        }).catch(function () {
          pumpOlder(20, bridge.rows.length);
        });
      } catch (e) {
        pumpOlder(20, bridge.rows.length);
      }
    } else if (bridge.onLoadOlder) {
      pumpOlder(20, bridge.rows.length);
    } else {
      finish(false);
      return false;
    }
    return true;
  }
  function wbSessionKey() {
    /* Session identity = the pane's data-session-id (v0.11.1: same anchor the
     * vial follows; probe-verified 2026-12-02 — exactly one live node, flips
     * on switch). The title testid is NOT an identity: the current host build
     * renders it empty, so every session keyed '' and wbTurns never cleared
     * across switches — the outline mixed sessions and jumps landed on
     * foreign turns whose data-row-id collided (row ids are per-conversation,
     * so the stale entry even shadowed the new session's turn). Title text
     * stays a fallback for hosts without the pane attribute. */
    var el = document.querySelector('[data-session-id]');
    var sid = el ? el.getAttribute('data-session-id') : null;
    if (sid) return 'sid:' + sid;
    var t = document.querySelector('[data-testid="v4-session-title"]');
    return t ? 'title:' + String(t.textContent || '') : '';
  }

  /* One shared CSSStyleSheet adopted into every diffs-container shadow
   * root. The bar is sticky so it stays reachable while a huge block
   * scrolls past (it doubles as the header the fence never had). */
  function wbEnsureSheet() {
    if (wbShadowSheet) return wbShadowSheet;
    try {
      wbShadowSheet = new CSSStyleSheet();
      wbShadowSheet.replaceSync(
        '.zp-wbar{position:sticky;top:0;z-index:6;display:block;width:max-content;max-width:100%;' +
        'padding:3px 9px;border-radius:6px;border:1px solid rgba(127,127,127,.25);cursor:pointer;' +
        'font:10px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.05em;color:#9ca3af;}' +
        '.zp-wbar:hover{color:#2dd4bf;border-color:#2dd4bf66}' +
        'pre.zp-wfold{max-height:176px !important;overflow:hidden !important;' +
        '-webkit-mask-image:linear-gradient(#000 55%,transparent);mask-image:linear-gradient(#000 55%,transparent)}'
      );
      wbShadowSheet.__zprism = 1; // unmount identification
    } catch (e) { wbShadowSheet = null; }
    return wbShadowSheet;
  }

  function wbSyncCodeBlocks(conv) {
    var hosts = conv.querySelectorAll('diffs-container');
    for (var i = 0; i < hosts.length; i++) {
      var sr = hosts[i].shadowRoot;
      if (!sr) continue;
      var pre = sr.querySelector('pre[data-file=""]');
      if (!pre) continue;
      var sheet = wbEnsureSheet();
      if (sheet && sr.adoptedStyleSheets.indexOf(sheet) < 0) {
        try { sr.adoptedStyleSheets = sr.adoptedStyleSheets.concat(sheet); } catch (e) { continue; }
      }
      var bar = sr.querySelector('[data-zprism-owned].zp-wbar');
      /* Tallness must be FOLD-AGNOSTIC: a folded block clamps at 176px, so
       * rect height alone reads "short" and the next harvest would strip the
       * bar AND the user's fold — then the pass after that re-folds it
       * (oscillation; this is also what silently ate user folds in v0.4.1).
       * scrollHeight sees through the overflow:hidden clamp. */
      var h = Math.max(pre.scrollHeight, Math.round(pre.getBoundingClientRect().height));
      if (h < wbFoldMin) {
        if (bar) bar.remove();
        pre.classList.remove('zp-wfold');
        continue;
      }
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'zp-wbar';
        bar.setAttribute('data-zprism-owned', '1');
        bar.title = 'zprism: fold/expand this block';
        bar.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          var b = ev.currentTarget, p = b.nextSibling;
          if (!p || !p.isConnected || p.tagName !== 'PRE') return;
          var folded = p.classList.toggle('zp-wfold');
          b.textContent = folded ? '▴ expand' : '▾ fold';
          wbMemoFold(wbSig(p), folded); // remember by content, not by node
          if (folded) wbStats.folds++;
        });
        pre.insertAdjacentElement('beforebegin', bar); // pre sits directly under the shadowRoot
      }
      // rebuilt shadow root (streaming re-render / fresh mount): re-apply the
      // user's remembered fold before the label below syncs to it
      var sig = wbSig(pre);
      if (wbFoldMemo.has(sig) && !pre.classList.contains('zp-wfold')) {
        pre.classList.add('zp-wfold');
        wbStats.restores++;
      }
      var want = pre.classList.contains('zp-wfold') ? '▴ expand' : '▾ fold';
      if (bar.textContent !== want) bar.textContent = want;
      // blend the bar into the code surface; resampled on theme flips via
      // the root-class observer → harvest → here
      var bg = getComputedStyle(pre).backgroundColor;
      if (bg && bar.style.backgroundColor !== bg) bar.style.backgroundColor = bg;
    }
  }

  /* Host's turn navigator renders its dots lazily — often zero labeled nodes
   * (and sometimes no navigator at all in this view), so this is strictly
   * opportunistic: when ANY navigator on the page carries labeled items AND
   * the count matches the registry, labels map by index (dots are in
   * conversation order, registry sorts by row id) and become fallback copy
   * for outline entries. Otherwise stale nav text is dropped. */
  function wbNavLabels() {
    var navs = document.querySelectorAll('[data-testid="v4-turn-navigator"]');
    for (var i = 0; i < navs.length; i++) {
      var labeled = navs[i].querySelectorAll('[aria-label]');
      if (!labeled.length) continue;
      var arr = [];
      for (var j = 0; j < labeled.length; j++) {
        arr.push(String(labeled[j].getAttribute('aria-label') || '')
          .replace(/^(jump to|go to|跳转到|前往)\s*[:：]?\s*/i, ''));
      }
      return arr;
    }
    return null;
  }

  function wbHarvest() {
    wbHarvestTimer = 0;
    // stale-payload sentinel: after a hot upgrade the old copy's document
    // observers/intervals keep firing — stay inert unless we own the API
    var api = window.__zprism;
    if (!api || api.version !== PRISM_VERSION) return;
    wbReloadPersisted(); // converge with sibling copies + other tabs of state
    var conv = wbConv();
    if (!conv) return;
    var key = wbSessionKey();
    var switched = false;
    if (key !== wbConvKey) {
      switched = wbConvKey !== null; // the very first harvest only primes the key
      wbConvKey = key;
      wbTurns.clear();
      wbTxReset(); // the transcript index is session-scoped, never inherited
      wbLastJumpId = null;
      wbCancelJump();
      wbLoadSeq++;
      if (wbLoadTimer) { clearTimeout(wbLoadTimer); wbLoadTimer = 0; }
      wbHistoryState = { key: key, loading: false, canLoadOlder: false, totalCount: 0, loadedRows: 0 };
    }
    var prevSize = wbTurns.size;
    var prevCanLoad = wbHistoryState.canLoadOlder;
    /* Bridge harvest: the host timeline keeps loaded row data in its React
     * fiber state beyond the virtualized DOM window — merge those turns in so
     * the outline lists the whole loaded session, not just mounted rows. */
    var bridge = wbTimelineBridge();
    var bridgeTurns = wbExtractBridgeTurns(bridge);
    for (var bi = 0; bi < bridgeTurns.length; bi++) {
      var bt = bridgeTurns[bi];
      var existing = wbTurns.get(bt.id);
      if (!existing) {
        wbTurns.set(bt.id, { id: bt.id, text: bt.text, unitIndex: bt.unitIndex, turnId: bt.turnId || '' });
      } else {
        if (bt.text && !existing.text) existing.text = bt.text;
        existing.unitIndex = bt.unitIndex;
        if (bt.turnId) existing.turnId = bt.turnId;
      }
    }
    wbHistoryState.key = wbConvKey;
    wbHistoryState.canLoadOlder = !!(bridge && bridge.canLoadOlder);
    wbHistoryState.totalCount = bridge ? bridge.totalCount : 0;
    wbHistoryState.loadedRows = bridge && Array.isArray(bridge.rows) ? bridge.rows.length : 0;

    var rows = conv.querySelectorAll('[data-testid^="v4-row-"][data-row-id]');
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r.querySelector('[data-v4-user-input-bubble]')) continue;
      var id = parseInt(r.getAttribute('data-row-id'), 10);
      if (isNaN(id)) continue;
      // snippet from the bubble only — the row carries toolbar buttons whose
      // labels (copy/edit…) would pollute the outline text
      var bubble = r.querySelector('[data-v4-user-input-bubble]');
      var domText = wbCleanText((bubble || r).textContent);
      var curRec = wbTurns.get(id);
      if (!curRec) {
        wbTurns.set(id, { id: id, text: domText, unitIndex: null, turnId: '' });
      } else if (domText && !curRec.text) {
        curRec.text = domText;
      }
    }
    var nav = wbNavLabels();
    if (nav && nav.length === wbTurns.size) {
      var list = wbTurnList();
      for (var k = 0; k < list.length; k++) list[k].nav = nav[k] || null;
    } else {
      wbTurns.forEach(function (t) { delete t.nav; });
    }
    var prevTl = wbRoTarget;
    wbBindTimeline();
    wbSyncCodeBlocks(conv);
    var trig = document.getElementById('zprism-wb-trigger');
    if (trig) {
      var wasHidden = trig.style.display === 'none';
      var showTrig = wbTurns.size > 0;
      trig.style.display = showTrig ? '' : 'none';
      if (showTrig && (wasHidden || !wbLastTrigPos || wbRoTarget !== prevTl)) {
        wbPlaceTrigger();
      }
    }
    if (ctxData) {
      var curComp = document.querySelector('[data-testid="v4-composer"]');
      if (curComp !== vialObsComp || !vialDockLastPos) vialSchedulePlace();
    }
    if (switched || wbTurns.size !== prevSize || wbHistoryState.canLoadOlder !== prevCanLoad) {
      // a switch or history hydration mid-viewing must refresh the open outline
      var popOpen = document.getElementById('zprism-wb-outline');
      if (popOpen && popOpen.style.display === 'block') { wbRenderList(false); wbTxEnsure(false); }
    }
    wbTxFollowCur();
  }
  function wbScheduleHarvest() {
    if (zpStale()) return; // a same-version older closure must never harvest
    if (wbHarvestTimer) return;
    wbHarvestTimer = setTimeout(wbHarvest, 200);
  }
  var wbRo = null;
  var wbRoTarget = null;
  var wbPlaceRaf = 0;
  var wbLastTrigPos = null;
  function wbSchedulePlace() {
    if (zpStale() || wbPlaceRaf) return;
    wbPlaceRaf = requestAnimationFrame(function () {
      wbPlaceRaf = 0;
      wbPlaceTrigger();
    });
  }
  function wbBindTimeline() {
    var tl = wbTimeline();
    if (wbRo && tl !== wbRoTarget) {
      if (wbRoTarget) { try { wbRo.unobserve(wbRoTarget); } catch (e) {} }
      if (tl) { try { wbRo.observe(tl); } catch (e) {} }
      wbRoTarget = tl;
    }
    if (!tl || tl === wbBoundTimeline) return;
    if (wbBoundTimeline) wbBoundTimeline.removeEventListener('scroll', wbScheduleHarvest);
    tl.addEventListener('scroll', wbScheduleHarvest, { passive: true });
    wbBoundTimeline = tl;
  }

  function wbTurnList() {
    var arr = [];
    wbTurns.forEach(function (t) { arr.push(t); });
    arr.sort(function (a, b) { return a.id - b.id; });
    return arr;
  }
  function wbMountedEl(t) { return document.querySelector('[data-row-id="' + t.id + '"]'); }

  function wbVisibleRowRange(tl) {
    if (!tl) return null;
    var nodes = tl.querySelectorAll('[data-row-id]');
    var min = Infinity, max = -Infinity;
    for (var i = 0; i < nodes.length; i++) {
      var id = parseInt(nodes[i].getAttribute('data-row-id'), 10);
      if (isNaN(id)) continue;
      if (id < min) min = id;
      if (id > max) max = id;
    }
    return min <= max ? { min: min, max: max } : null;
  }

  function wbCurrentIdx(turns) {
    var tl = wbTimeline();
    if (!tl) return -1;
    var vr = tl.getBoundingClientRect();
    var mid = vr.top + Math.min(vr.height * 0.35, 260);
    var idx = -1, nearest = -1, nd = Infinity;
    for (var i = 0; i < turns.length; i++) {
      var el = wbMountedEl(turns[i]);
      if (!el) continue;
      var top = el.getBoundingClientRect().top;
      if (top <= mid + 8) idx = i;
      var d = Math.abs(top - vr.top);
      if (d < nd) { nd = d; nearest = i; }
    }
    if (idx < 0) idx = nearest;
    // Viewport sits inside a long assistant reply (no user bubble mounted):
    // infer the owning turn from any mounted [data-row-id] near the viewport.
    if (idx < 0 && turns.length) {
      var allRows = tl.querySelectorAll('[data-row-id]');
      var visId = -1, nearId = -1, nearDist = Infinity;
      for (var r = 0; r < allRows.length; r++) {
        var rid = parseInt(allRows[r].getAttribute('data-row-id'), 10);
        if (isNaN(rid)) continue;
        var rTop = allRows[r].getBoundingClientRect().top;
        if (rTop <= mid + 8) visId = rid;
        var rd = Math.abs(rTop - vr.top);
        if (rd < nearDist) { nearDist = rd; nearId = rid; }
      }
      var anchorId = visId >= 0 ? visId : nearId;
      if (anchorId >= 0) {
        for (var k = 0; k < turns.length; k++) {
          if (turns[k].id <= anchorId) idx = k;
          else break;
        }
        if (idx < 0) idx = 0;
      }
    }
    if (idx < 0 && wbLastJumpId != null) {
      for (var j = 0; j < turns.length; j++) if (turns[j].id === wbLastJumpId) idx = j;
    }
    return idx;
  }

  function wbScrollToEl(el, instant) {
    var tl = wbTimeline();
    if (!tl) { el.scrollIntoView({ block: 'start', behavior: instant ? 'auto' : 'smooth' }); return; }
    var tr = el.getBoundingClientRect(), vr = tl.getBoundingClientRect();
    var target = Math.max(0, tl.scrollTop + tr.top - vr.top - 14);
    if (instant) tl.scrollTop = target;
    else tl.scrollTo({ top: target, behavior: 'smooth' });
  }

  function wbPulse(el) {
    var bubble = el.querySelector('[data-v4-user-input-bubble]') || el;
    bubble.setAttribute('data-zprism-pulse', '1');
    setTimeout(function () { bubble.removeAttribute('data-zprism-pulse'); }, 950);
  }

  function wbFinishVirtualJump(t, el, settleAlign, seq) {
    var tl = wbTimeline();
    var beforeTop = tl ? tl.scrollTop : 0;
    if (settleAlign && tl) {
      var tr = el.getBoundingClientRect(), vr = tl.getBoundingClientRect();
      var delta = tr.top - vr.top;
      if (delta < -8 || delta > 64) {
        tl.scrollTop = Math.max(0, tl.scrollTop + delta - 14);
      }
    } else {
      wbScrollToEl(el, true);
    }
    var moved = tl && Math.abs(tl.scrollTop - beforeTop) >= 1;
    if (moved) {
      // If final alignment changed scrollTop, wait one frame for any scroll-driven
      // virtualizer re-render to settle, then pulse the live mounted node.
      wbJumpRaf = requestAnimationFrame(function () {
        wbJumpRaf = 0;
        if (zpStale() || seq !== wbJumpSeq) return;
        var liveEl = wbMountedEl(t) || (el.isConnected ? el : null);
        if (liveEl) wbPulse(liveEl);
      });
    } else {
      var liveEl = wbMountedEl(t) || (el.isConnected ? el : null);
      if (liveEl) wbPulse(liveEl);
    }
  }

  /* Async adaptive bidirectional scroll-search fallback when the host's
   * virtualizer jump isn't available or didn't mount the row in time. Uses
   * mounted [data-row-id] bounds to self-correct direction and halves step
   * size on overshoot so tall/short virtualized rows are never skipped. */
  function wbScrollSearch(t, initDir, seq, onFound) {
    var tl = wbTimeline();
    if (!tl) return false;
    var hops = 0;
    var curDir = initDir < 0 ? -1 : 1;
    var prevDir = 0;
    var stepScale = 0.85;
    var stalled = 0;
    var step = function () {
      wbJumpTimer = 0;
      if (zpStale() || seq !== wbJumpSeq || !tl.isConnected) return;
      if (wbHarvestTimer) { clearTimeout(wbHarvestTimer); wbHarvestTimer = 0; wbHarvest(); }
      var el = wbMountedEl(t);
      if (el) {
        onFound(t, el, false, seq);
        return;
      }
      if (++hops > 80) return;
      var range = wbVisibleRowRange(tl);
      if (range) {
        var nextDir = curDir;
        if (t.id < range.min) nextDir = -1;
        else if (t.id > range.max) nextDir = 1;
        if (prevDir && nextDir !== prevDir) {
          stepScale = Math.max(0.25, stepScale * 0.5);
        }
        prevDir = nextDir;
        curDir = nextDir;
      }
      var beforeTop = tl.scrollTop;
      var delta = Math.max(120, Math.round((tl.clientHeight || 400) * stepScale));
      var maxTop = Math.max(0, tl.scrollHeight - tl.clientHeight);
      var nextTop = Math.max(0, Math.min(maxTop, beforeTop + curDir * delta));
      tl.scrollTop = nextTop;
      if (Math.abs(tl.scrollTop - beforeTop) < 1) {
        stalled++;
        if (curDir < 0 && stalled === 1) {
          var b = wbTimelineBridge();
          if (b && b.canLoadOlder && b.onLoadOlder) {
            try { b.onLoadOlder(); } catch (e) {}
            wbJumpTimer = setTimeout(step, 180);
            return;
          }
        }
        if (stalled >= 2) return;
      } else {
        stalled = 0;
      }
      wbJumpTimer = setTimeout(step, 50);
    };
    step();
    return true;
  }

  function wbWaitVirtualMount(t, dir, seq, maxFrames, onFound) {
    var frames = 0;
    var tick = function () {
      wbJumpRaf = 0;
      if (zpStale() || seq !== wbJumpSeq) return;
      var el = wbMountedEl(t);
      if (el) {
        // Give the host's own rAF alignment 2 frames to settle, then verify
        // offset and pulse without fighting the host scrollTop assignment.
        var settle = 2;
        var post = function () {
          wbJumpRaf = 0;
          if (zpStale() || seq !== wbJumpSeq) return;
          var liveEl = wbMountedEl(t) || el;
          if (--settle > 0) { wbJumpRaf = requestAnimationFrame(post); return; }
          if (liveEl && liveEl.isConnected) onFound(t, liveEl, true, seq);
        };
        wbJumpRaf = requestAnimationFrame(post);
        return;
      }
      if (++frames < maxFrames) {
        wbJumpRaf = requestAnimationFrame(tick);
      } else {
        // Virtualizer jump didn't mount target in time — fall back cleanly.
        wbScrollSearch(t, dir, seq, onFound);
      }
    };
    wbJumpRaf = requestAnimationFrame(tick);
  }

  function wbJumpCore(t, dir) {
    wbCancelJump();
    var seq = wbJumpSeq;
    var el = wbMountedEl(t);
    if (el) {
      wbLastJumpId = t.id;
      wbScrollToEl(el, false);
      wbPulse(el);
      wbStats.jumps++;
      return true;
    }
    var tl = wbTimeline();
    if (!tl) return false;
    // Refresh unitIndex from live fiber right before jumping (older pagination
    // shifts unit indices as earlier turns prepend).
    var bridge = wbTimelineBridge();
    if (bridge) {
      var fresh = wbExtractBridgeTurns(bridge);
      for (var i = 0; i < fresh.length; i++) {
        if (fresh[i].id === t.id) {
          t.unitIndex = fresh[i].unitIndex;
          break;
        }
      }
    }
    wbLastJumpId = t.id;
    wbStats.jumps++;
    if (bridge && t.unitIndex != null) {
      var dispatched = false;
      if (bridge.scrollToQuery) {
        try { bridge.scrollToQuery({ rowId: t.id, unitIndex: t.unitIndex }); dispatched = true; } catch (e) {}
      } else if (bridge.virtualizer && typeof bridge.virtualizer.scrollToIndex === 'function') {
        try { bridge.virtualizer.scrollToIndex(t.unitIndex, { align: 'start', behavior: 'auto' }); dispatched = true; } catch (e) {}
      }
      if (dispatched) {
        wbWaitVirtualMount(t, dir, seq, 28, wbFinishVirtualJump);
        return true;
      }
    }
    return wbScrollSearch(t, dir, seq, wbFinishVirtualJump);
  }

  function wbJump(delta) {
    var turns = wbTurnList();
    if (!turns.length) return false;
    var idx = wbCurrentIdx(turns);
    if (idx < 0) idx = delta > 0 ? -1 : 0;
    // Alt+ArrowUp at the top of the currently loaded window while older pages
    // exist: hydrate full history, then step to the newly discovered turn above.
    if (delta < 0 && idx <= 0 && wbHistoryState.canLoadOlder) {
      var anchorId = turns[0].id;
      wbEnsureFullHistory(false, function () {
        var nextTurns = wbTurnList();
        var pos = -1;
        for (var i = 0; i < nextTurns.length; i++) if (nextTurns[i].id === anchorId) { pos = i; break; }
        if (pos > 0) wbJumpCore(nextTurns[pos - 1], -1);
      });
      return true;
    }
    var ti = Math.min(turns.length - 1, Math.max(0, idx + delta));
    return wbJumpCore(turns[ti], delta);
  }
  function wbJumpTo(id) {
    var turns = wbTurnList();
    var targetIdx = -1;
    for (var i = 0; i < turns.length; i++) if (turns[i].id === id) { targetIdx = i; break; }
    if (targetIdx < 0) return false;
    var t = turns[targetIdx];
    var dir = 1;
    var range = wbVisibleRowRange(wbTimeline());
    if (range) {
      dir = t.id < range.min ? -1 : 1;
    } else {
      var cur = wbCurrentIdx(turns);
      if (cur >= 0 && targetIdx < cur) dir = -1;
    }
    return wbJumpCore(t, dir);
  }

  function wbCloseOutline() {
    var pop = document.getElementById('zprism-wb-outline');
    if (pop) pop.style.display = 'none';
  }

  function wbOpenOutline() {
    var pop = document.getElementById('zprism-wb-outline');
    if (!pop) return false;
    wbHarvest();
    if (wbHistoryState.canLoadOlder) wbEnsureFullHistory(false);
    wbRenderList(true);
    wbTxEnsure(false); // non-blocking: the prompt list paints first, headings follow
    pop.style.display = 'block';
    wbPlaceOutline();
    var curItem = pop.querySelector('.zp-w-item.cur');
    if (curItem && typeof curItem.scrollIntoView === 'function') {
      try { curItem.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    }
    return true;
  }

  function wbRenderList(resetScroll) {
    var pop = document.getElementById('zprism-wb-outline');
    if (!pop) return;
    var list = pop.querySelector('#zp-w-list');
    var prevScroll = (list && !resetScroll) ? list.scrollTop : 0;
    var input = pop.querySelector('#zp-w-filter');
    var filter = input ? String(input.value || '').trim().toLowerCase() : '';
    var turns = wbTurnList();
    var cur = wbCurrentIdx(turns);
    var count = pop.querySelector('#zp-w-count');
    if (count) {
      var suffix = wbHistoryState.loading ? ' · loading…' : (wbHistoryState.canLoadOlder ? '+' : '');
      count.textContent = '· ' + turns.length + suffix + ' turns';
    }
    var html = [];
    for (var i = 0; i < turns.length; i++) {
      var t = turns[i];
      var txt = t.text || t.nav || '(prompt)';
      if (filter && txt.toLowerCase().indexOf(filter) < 0 && !wbTxMatch(t, filter)) continue;
      // tooltip prefers whichever copy is richer (navigator label vs bubble)
      var tip = (t.text || '').length >= (t.nav || '').length ? (t.text || t.nav) : t.nav;
      html.push(wbTxItemHtml(t, i, cur, filter, txt, tip));
    }
    if (list) {
      list.innerHTML = html.length ? html.join('') : '<div class="zp-w-empty">no matching turns</div>';
      if (!resetScroll && prevScroll > 0) list.scrollTop = prevScroll;
    }
    wbTxFoot(pop);
  }

  function wbPlaceOutline() {
    var pop = document.getElementById('zprism-wb-outline');
    var trig = document.getElementById('zprism-wb-trigger');
    if (!pop || !trig) return;
    var tr = trig.getBoundingClientRect();
    var pw = pop.offsetWidth || 300, ph = pop.offsetHeight || 320;
    var x = tr.right + 10;
    if (x + pw > window.innerWidth - 8) x = Math.max(8, tr.left - pw - 10);
    var y = Math.min(Math.max(8, tr.top - 20), window.innerHeight - ph - 8);
    pop.style.left = x + 'px';
    pop.style.top = y + 'px';
  }

  function wbPlaceTrigger() {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return; // stale-payload sentinel
    var trig = document.getElementById('zprism-wb-trigger');
    var tl = wbTimeline();
    if (!trig) return;
    if (!tl || trig.style.display === 'none') return;
    if (wbRo && wbRoTarget !== tl) wbBindTimeline();
    var vr = tl.getBoundingClientRect();
    var left = Math.max(4, Math.round(vr.left + 6));
    var top = Math.max(4, Math.round(vr.top + vr.height / 2 - 15));
    if (!wbLastTrigPos || wbLastTrigPos.left !== left || wbLastTrigPos.top !== top) {
      wbLastTrigPos = { left: left, top: top };
      trig.style.left = left + 'px';
      trig.style.top = top + 'px';
    }
    var pop = document.getElementById('zprism-wb-outline');
    if (pop && pop.style.display === 'block') wbPlaceOutline();
  }

  function buildWorkbench() {
    if (document.getElementById('zprism-wb-outline')) return;
    var style = document.createElement('style');
    style.id = 'zprism-wb-style';
    style.textContent =
      '[data-zprism] #zprism-wb-trigger{position:fixed;z-index:2147483645;width:22px;height:30px;' +
      'display:flex;align-items:center;justify-content:center;border-radius:8px;cursor:pointer;' +
      'font:12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--color-foreground-subtle,#888);' +
      'background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 82%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 22%,transparent);' +
      'backdrop-filter:blur(6px);user-select:none;-webkit-user-select:none}' +
      '[data-zprism][data-zp-layer="normal"] #zprism-wb-trigger{z-index:' + ZP_LAYER_NORMAL_Z + '}' +
      '[data-zprism] #zprism-wb-trigger:hover{color:var(--color-brand,#2dd4bf);' +
      'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent)}' +
      '#zprism-wb-outline{position:fixed;z-index:2147483646;display:none;width:300px;max-width:70vw;' +
      'font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--color-foreground,#e5e5e5);' +
      'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 24%,transparent);' +
      'border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.5);backdrop-filter:blur(8px);overflow:hidden}' +
      '#zprism-wb-outline .zp-w-head{padding:7px 10px 5px;letter-spacing:.09em;font-weight:700;display:flex;gap:6px;align-items:center}' +
      '#zprism-wb-outline .zp-w-head .zp-gem{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-wb-outline .zp-w-count{opacity:.5;font-weight:400;letter-spacing:normal;margin-left:auto}' +
      '#zprism-wb-outline .zp-w-searchrow{padding:0 8px 6px}' +
      '#zprism-wb-outline input{all:unset;display:block;width:100%;box-sizing:border-box;padding:4px 8px;' +
      'border-radius:6px;border:1px solid rgba(127,127,127,.25);font:inherit;color:inherit;background:rgba(127,127,127,.08)}' +
      '#zprism-wb-outline input:focus{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent)}' +
      /* minmax(0,1fr), not the default auto track: an auto track takes the grid
       * item's min-content floor, and with nowrap titles that floor is the whole
       * line — the track grew to ~984px inside a 300px rail, so titles hard-clipped
       * (no ellipsis) and the word/heading badges were pushed past the clip. */
      '#zprism-wb-outline .zp-w-list{max-height:46vh;overflow-y:auto;padding:2px 6px 6px;display:grid;' +
      'grid-template-columns:minmax(0,1fr);gap:2px}' +
      '#zprism-wb-outline .zp-w-item{display:flex;gap:8px;padding:5px 7px;border-radius:6px;cursor:pointer;align-items:baseline}' +
      '#zprism-wb-outline .zp-w-item:hover{background:rgba(127,127,127,.12)}' +
      '#zprism-wb-outline .zp-w-item.cur{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 14%,transparent)}' +
      '#zprism-wb-outline .zp-w-n{opacity:.5;font-size:10px;min-width:20px;text-align:right;font-variant-numeric:tabular-nums}' +
      '#zprism-wb-outline .zp-w-t{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1 1 auto;min-width:0}' +
      '#zprism-wb-outline .zp-w-caret{opacity:.5;font-size:9px;min-width:9px;text-align:center;cursor:pointer}' +
      '#zprism-wb-outline .zp-w-caret:hover{opacity:1;color:var(--color-brand,#2dd4bf)}' +
      '#zprism-wb-outline .zp-w-caret-x{opacity:0;cursor:default}' +
      '#zprism-wb-outline .zp-w-x{opacity:.45;font-size:9px;font-variant-numeric:tabular-nums}' +
      '#zprism-wb-outline .zp-w-h{display:flex;gap:6px;padding:2px 7px 2px 22px;border-radius:5px;cursor:pointer;' +
      'align-items:baseline;color:var(--color-foreground-subtle,#888)}' +
      '#zprism-wb-outline .zp-w-h:hover{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent);' +
      'color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-wb-outline .zp-w-h.l1{padding-left:16px}' +
      '#zprism-wb-outline .zp-w-h.l3{padding-left:30px}' +
      '#zprism-wb-outline .zp-w-h.l4{padding-left:38px}' +
      '#zprism-wb-outline .zp-w-lv{opacity:.5;font-size:9px;min-width:14px}' +
      '#zprism-wb-outline .zp-w-ht{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}' +
      '#zprism-wb-outline mark{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 30%,transparent);color:inherit;border-radius:2px}' +
      '#zprism-wb-outline .zp-w-empty{opacity:.5;padding:8px 10px}' +
      '#zprism-wb-outline .zp-w-foot{padding:5px 10px;border-top:1px solid rgba(127,127,127,.15);opacity:.45;font-size:10px;display:flex;gap:10px}' +
      '#zprism-wb-outline .zp-w-txnote{margin-left:auto;opacity:.85}' +
      '[data-zprism] [data-zprism-pulse]{animation:zprism-pulse .9s ease-out 1}' +
      '@keyframes zprism-pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--color-brand,#2dd4bf) 55%,transparent)}' +
      '70%{box-shadow:0 0 0 12px transparent}100%{box-shadow:0 0 0 0 transparent}}';
    document.documentElement.appendChild(style);

    var trig = document.createElement('div');
    trig.id = 'zprism-wb-trigger';
    trig.textContent = '☰';
    trig.title = 'conversation outline';
    trig.style.display = 'none';
    document.documentElement.appendChild(trig);

    var pop = document.createElement('div');
    pop.id = 'zprism-wb-outline';
    pop.innerHTML =
      '<div class="zp-w-head"><span class="zp-gem">◆</span> OUTLINE <span class="zp-w-count" id="zp-w-count"></span></div>' +
      '<div class="zp-w-searchrow"><input id="zp-w-filter" type="text" placeholder="filter prompts & headings…" spellcheck="false"></div>' +
      '<div class="zp-w-list" id="zp-w-list"></div>' +
      '<div class="zp-w-foot">click jump · alt+↑↓ prev/next turn</div>';
    document.documentElement.appendChild(pop);
    wbTxBind(pop);

    trig.addEventListener('click', function (e) {
      e.stopPropagation();
      var show = pop.style.display !== 'block';
      if (show) wbOpenOutline();
      else pop.style.display = 'none';
    });
    zpAddListener(document, 'pointerdown', function (e) {
      var api = window.__zprism;
      if (!api || api.version !== PRISM_VERSION) return; // stale-payload sentinel
      if (pop.style.display === 'block' && !pop.contains(e.target) && e.target !== trig) pop.style.display = 'none';
    }, true);
    pop.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'zp-w-filter') wbRenderList(true);
    });
    pop.querySelector('#zp-w-list').addEventListener('click', function (e) {
      var item = e.target.closest('.zp-w-item');
      if (!item) return;
      if (wbJumpTo(parseInt(item.getAttribute('data-id'), 10))) pop.style.display = 'none';
    });

    /* Alt+↑/↓ jumps between user turns; capture beats the host's own
     * keymap. Editable targets (composer, filter input) are left alone.
     * Both document-level handlers carry the stale-payload sentinel so a
     * hot upgrade never double-binds behavior. */
    zpAddListener(document, 'keydown', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      if (e.key === 'Escape') { if (pop.style.display === 'block') { e.stopPropagation(); wbCloseOutline(); } return; }
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      var t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(String(t.tagName)))) return;
      if (wbJump(e.key === 'ArrowUp' ? -1 : 1)) { e.preventDefault(); e.stopPropagation(); }
    }, true);

    var wbBodyObs = new MutationObserver(wbScheduleHarvest);
    wbBodyObs.observe(document.body, { childList: true, subtree: true });
    zpAddObserver(wbBodyObs);
    // root class flips (dark/light) change sticky/fold surfaces → resample
    var wbRootObs = new MutationObserver(wbScheduleHarvest);
    wbRootObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    zpAddObserver(wbRootObs);
    if (typeof ResizeObserver === 'function') {
      wbRo = zpAddObserver(new ResizeObserver(wbSchedulePlace));
    }
    zpAddListener(window, 'resize', function () {
      wbScheduleHarvest();
      wbSchedulePlace();
    });
    var wbInitTimer = setTimeout(function () {
      if (!zpStale()) wbHarvest();
    }, 400);
    zpAddDisposer(function () {
      clearTimeout(wbInitTimer);
      clearTimeout(wbHarvestTimer);
      wbHarvestTimer = 0;
      wbCancelJump();
      wbLoadSeq++;
      if (wbLoadTimer) { clearTimeout(wbLoadTimer); wbLoadTimer = 0; }
      if (wbPlaceRaf) { cancelAnimationFrame(wbPlaceRaf); wbPlaceRaf = 0; }
      if (wbBoundTimeline) {
        try { wbBoundTimeline.removeEventListener('scroll', wbScheduleHarvest); } catch (e) {}
        wbBoundTimeline = null;
      }
      wbRoTarget = null;
      wbRo = null;
      wbLastTrigPos = null;
    });
  }

/* ---- 10a: OUTLINE transcript layer (DB headings + word counts) ---------
 * Split out of 10-workbench.js for the 1200-line module ratchet. Fuses the
 * read-only transcript index (app/transcript.mjs → POST /transcript) into the
 * existing OUTLINE rail: every turn row doubles as a directory entry whose
 * children are the H1–H4 the model actually wrote. Mode A — the tree stays
 * collapsed except for the turn under the viewport, ▸/▾ stays manual, and the
 * session-only fold set costs 0 localStorage keys and 0 new top-level DOM ids
 * (everything lives inside #zprism-wb-outline, which the sweep already owns).
 *
 * Alignment is exact rather than guessed: the host timeline exposes
 * `rows[].turnId`, which IS the DB message id of that turn's prompt, so the
 * page sends the ids it is listing and never asks the daemon to reconstruct
 * turn boundaries. When that contract breaks (gateway off, foreign session,
 * ids absent from the DB) the rail degrades back to the prompt-only list. */
  var wbTxMap = new Map();   // turnId → { h: [[level, title]], w: words }
  var wbTxSig = '';          // signature of the id list wbTxMap answers to
  var wbTxAt = 0;            // when that list was accepted (TTL for streamed turns)
  var wbTxState = 'idle';    // idle | loading | ready | none
  var wbTxSeq = 0;           // drops responses from a superseded request/session
  var wbTxWarn = '';         // one-line degradation note in the rail footer
  var wbTxHinted = false;    // the 300ms "…" was shown → must be cleared on settle
  var wbTxHintTimer = 0;
  var wbTxOpen = new Set();  // turns the user expanded (session-only)
  var wbTxShut = new Set();  // current turn the user collapsed (session-only)
  var wbTxSeekRaf = 0;
  var wbTxPending = null;    // { rowId, nextId, title, tries } heading landing poll
  var WB_TX_TTL = 20000;     // re-pull on open: the streaming turn gains headings
  var WB_TX_MAX_IDS = 600;   // mirrors transcript.mjs MAX_IDS (gateway 400s above)

  /* Turn ids are DB message ids (`msg_…` today). Shape-checked, not prefix-
   * pinned: a host id change must drop the heading layer, never send junk. */
  function wbTurnId(v) {
    var s = typeof v === 'string' ? v : '';
    return /^[A-Za-z0-9_-]{8,90}$/.test(s) ? s : '';
  }

  function wbTxReset() {
    wbTxMap.clear();
    wbTxOpen.clear();
    wbTxShut.clear();
    wbTxSig = '';
    wbTxAt = 0;
    wbTxWarn = '';
    wbTxState = 'idle';
    wbTxSeq++;
    wbTxPending = null;
    if (wbTxHintTimer) { clearTimeout(wbTxHintTimer); wbTxHintTimer = 0; }
    wbTxHinted = false;
  }

  /* Turn ids in outline order, oldest first, capped to the newest window: the
   * rail is read top-down but a >600-turn session is worked at its tail. */
  function wbTxIds() {
    var out = [];
    var list = wbTurnList();
    for (var i = 0; i < list.length; i++) if (list[i].turnId) out.push(list[i].turnId);
    return out.length > WB_TX_MAX_IDS ? out.slice(out.length - WB_TX_MAX_IDS) : out;
  }

  /* djb2 over the id list — cheap, and any change of the listed window (older
   * pages hydrating in, a new turn) must re-pull. */
  function wbTxHash(ids) {
    var h = 5381;
    for (var i = 0; i < ids.length; i++) {
      var s = ids[i];
      for (var j = 0; j < s.length; j++) h = ((h << 5) + h + s.charCodeAt(j)) | 0;
    }
    return (h >>> 0).toString(36) + ':' + ids.length;
  }

  function wbTxIsLive() {
    var api = window.__zprism;
    return !zpStale() && !!api && api.version === PRISM_VERSION;
  }

  function wbTxRerender() {
    var pop = document.getElementById('zprism-wb-outline');
    if (pop && pop.style.display === 'block') wbRenderList(false);
  }

  function wbTxEnsure(force) {
    var m = (typeof omniMeta !== 'undefined') ? omniMeta : null;
    if (!m || !m.baseUrl || !m.token || typeof fetch !== 'function') {
      wbTxState = 'none';
      wbTxWarn = '';
      return false;
    }
    /* Live DOM read, not the cached zpSessionId: the harvest clears this index
     * the instant the pane flips, while the cached id only follows after the
     * session observer's debounce — asking the old session for the new pane's
     * ids would answer "turns not in db" and stall the rail for a whole TTL. */
    var live = (typeof zpReadSessionId === 'function') ? zpReadSessionId() : zpSessionId;
    var sid = (typeof live === 'string' && /^sess_[A-Za-z0-9-]{6,80}$/.test(live)) ? live : '';
    if (!sid) { wbTxState = 'none'; wbTxWarn = ''; return false; }
    var ids = wbTxIds();
    if (!ids.length) { wbTxState = 'none'; wbTxWarn = ''; return false; }
    var sig = sid + '#' + wbTxHash(ids);
    if (!force && sig === wbTxSig && Date.now() - wbTxAt < WB_TX_TTL) return wbTxState === 'ready';
    wbTxSig = sig;
    wbTxAt = Date.now();
    wbTxState = 'loading';
    wbTxWarn = '';
    var seq = ++wbTxSeq;
    if (!wbTxHintTimer) {
      wbTxHintTimer = setTimeout(function () {
        wbTxHintTimer = 0;
        if (!wbTxIsLive() || seq !== wbTxSeq || wbTxState !== 'loading') return;
        wbTxHinted = true;
        wbTxRerender(); // only after 300ms does the pull become visible at all
      }, 300);
    }
    try {
      fetch(m.baseUrl + '/transcript', {
        method: 'POST',
        headers: { 'X-ZPrism-Token': m.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sid, ids: ids }),
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(8000) : undefined,
      }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        wbTxSettle(seq, sid, ids, j);
      }).catch(function () { wbTxSettle(seq, sid, ids, null); });
    } catch (e) {
      wbTxSettle(seq, sid, ids, null);
    }
    return true;
  }

  function wbTxSettle(seq, sid, ids, j) {
    if (!wbTxIsLive() || seq !== wbTxSeq) return; // superseded by a switch/retry
    if (wbTxHintTimer) { clearTimeout(wbTxHintTimer); wbTxHintTimer = 0; }
    wbTxHinted = false;
    if (!j || j.ok !== true || !Array.isArray(j.turns) || j.available !== true) {
      wbTxState = 'none';
      wbTxWarn = (j && j.reason === 'no-db') ? 'no local db' : '';
      wbTxRerender();
      return;
    }
    if (j.session && sid && j.session !== sid) {
      wbTxState = 'none';
      wbTxWarn = 'session drift';
      wbTxRerender();
      return;
    }
    var map = new Map();
    for (var i = 0; i < j.turns.length; i++) {
      var t = j.turns[i];
      if (t && typeof t.id === 'string') map.set(t.id, { h: Array.isArray(t.h) ? t.h : [], w: Number(t.w) || 0 });
    }
    // Per-turn degradation is structural: an id the DB doesn't know yields no
    // entry (never a wrong tree). Only a broadly unaligned id list — the host
    // changing what turnId means, or a session the DB doesn't hold — drops the
    // whole index rather than mixing half a directory into the rail.
    var matched = 0;
    for (var k = 0; k < ids.length; k++) if (map.has(ids[k])) matched++;
    if (matched * 10 < ids.length * 9) {
      wbTxState = 'none';
      wbTxMap.clear();
      wbTxWarn = matched ? 'turn ids unaligned ' + matched + '/' + ids.length : 'turns not in db';
      wbTxRerender();
      return;
    }
    wbTxMap = map;
    wbTxState = 'ready';
    wbTxWarn = j.truncated === 'headings' ? '40+ headings per turn' : (j.truncated ? 'index truncated: ' + j.truncated : '');
    wbTxRerender();
  }

  /* ---- rail rendering -------------------------------------------------- */

  function wbTxK(n) { return n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n); }

  function wbTxNorm(s) {
    return String(s || '').toLowerCase().replace(/[*_`~[\]()#]/g, '').replace(/\s+/g, ' ').trim();
  }

  function wbTxMark(s, filter) {
    var hay = String(s || '');
    var at = filter ? hay.toLowerCase().indexOf(filter) : -1;
    if (at < 0) return wbEsc(hay);
    return wbEsc(hay.slice(0, at)) + '<mark>' + wbEsc(hay.slice(at, at + filter.length)) +
      '</mark>' + wbEsc(hay.slice(at + filter.length));
  }

  function wbTxHeadings(t) {
    if (wbTxState !== 'ready' || !t || !t.turnId) return null;
    var rec = wbTxMap.get(t.turnId);
    return rec && rec.h && rec.h.length ? rec.h : null;
  }

  /* A turn matches a filter through its prompt or through any heading, so the
   * search reads as "where is this talked about", not "who asked about it". */
  function wbTxMatch(t, filter) {
    var hs = wbTxHeadings(t);
    if (!hs) return false;
    for (var i = 0; i < hs.length; i++) if (wbTxNorm(hs[i][1]).indexOf(filter) >= 0) return true;
    return false;
  }

  function wbTxIsOpen(key, i, cur, filter) {
    if (!key) return false;
    if (filter) return true; // search reveals the whole directory it matched in
    if (wbTxOpen.has(key)) return true;
    return i === cur && !wbTxShut.has(key);
  }

  function wbTxItemHtml(t, i, cur, filter, txt, tip) {
    var key = t.turnId || '';
    var rec = key ? wbTxMap.get(key) : null;
    var hs = wbTxHeadings(t);
    var open = hs ? wbTxIsOpen(key, i, cur, filter) : false;
    var badge = hs
      ? (hs.length >= 40 ? '40+' : String(hs.length))
      : (rec && rec.w ? wbTxK(rec.w) + 'w' : '');
    var out = '<div class="zp-w-item' + (i === cur ? ' cur' : '') + (hs ? ' hasx' : '') +
      '" data-id="' + t.id + '"' + (tip ? ' title="' + wbEsc(tip) + '"' : '') + '>' +
      '<span class="zp-w-n">' + (i + 1) + '</span>' +
      (hs ? '<span class="zp-w-caret" data-caret="' + wbEsc(key) + '">' + (open ? '▾' : '▸') + '</span>'
          : '<span class="zp-w-caret zp-w-caret-x"></span>') +
      '<span class="zp-w-t">' + (filter ? wbTxMark(txt, filter) : wbEsc(txt)) + '</span>' +
      (badge ? '<span class="zp-w-x">' + badge + '</span>' : '') +
      '</div>';
    if (!open) return out;
    for (var j = 0; j < hs.length; j++) {
      var lvl = hs[j][0] || 2;
      var title = String(hs[j][1] || '');
      out += '<div class="zp-w-h l' + lvl + '" data-hk="' + wbEsc(key) + '" data-hi="' + j + '"' +
        (title ? ' title="H' + lvl + ' · ' + wbEsc(title) + '"' : '') + '>' +
        '<span class="zp-w-lv">H' + lvl + '</span><span class="zp-w-ht">' +
        (filter ? wbTxMark(title, filter) : wbEsc(title)) + '</span></div>';
    }
    return out;
  }

  function wbTxFoot(pop) {
    var foot = pop.querySelector('.zp-w-foot');
    if (!foot) return;
    var note = wbTxState === 'loading' && wbTxHinted ? 'reading headings…'
      : (wbTxWarn || (wbTxState === 'ready' ? '' : 'prompts only'));
    foot.innerHTML = '<span>click jump · alt+↑↓ prev/next turn</span>' +
      (note ? '<span class="zp-w-txnote">' + wbEsc(note) + '</span>' : '');
  }

  function wbTxToggle(key) {
    if (!key) return;
    if (wbTxOpen.has(key)) { wbTxOpen.delete(key); wbTxShut.add(key); }
    else if (wbTxShut.has(key)) { wbTxShut.delete(key); }
    else {
      /* the turn under the viewport renders expanded without being in wbTxOpen;
       * its first click has to close it, not re-"open" an already open row */
      var list = wbTurnList();
      var cur = wbCurrentIdx(list);
      if (cur >= 0 && list[cur] && list[cur].turnId === key) wbTxShut.add(key);
      else wbTxOpen.add(key);
    }
    wbRenderList(false);
  }

  /* ---- precise heading landing ------------------------------------------
   * The rail's own turn jump is the mount machine (virtualizer + settle
   * polling), so reuse it and then chase the rendered heading for a bounded
   * number of frames. Host markdown headings are real h1–h4 inside
   * [data-row-id] rows, so the answer lives between this turn's row and the
   * next turn's row — never in the chrome H1 (workspace title). */
  function wbTxFindHeading(rowId, nextId, title) {
    var conv = wbConv();
    if (!conv) return null;
    var want = wbTxNorm(title);
    if (!want) return null;
    var rows = conv.querySelectorAll('[data-row-id]');
    var best = null, bestScore = 9;
    var seen = 0;
    for (var i = 0; i < rows.length; i++) {
      var rid = parseInt(rows[i].getAttribute('data-row-id'), 10);
      if (isNaN(rid) || rid < rowId) continue;
      if (nextId != null && rid >= nextId) continue;
      var hs = rows[i].querySelectorAll('h1,h2,h3,h4');
      for (var j = 0; j < hs.length; j++) {
        var got = wbTxNorm(hs[j].textContent);
        if (!got) continue;
        // exact beats prefix beats containment; the counter keeps the DB's own
        // numbering ("一、", "2.1") from being demanded verbatim of the DOM
        var score = got === want ? 0
          : (got.indexOf(want) === 0 || want.indexOf(got) === 0) ? 1
            : (got.indexOf(want) >= 0 || want.indexOf(got) >= 0) ? 2 : 9;
        if (score < bestScore) { bestScore = score; best = hs[j]; seen++; }
      }
    }
    return bestScore <= 2 ? best : null;
  }

  function wbTxSeek() {
    wbTxSeekRaf = 0;
    if (!wbTxPending || !wbTxIsLive()) { wbTxPending = null; return; }
    var p = wbTxPending;
    // let the turn jump finish mounting + aligning the row first: chasing the
    // heading on the same frame would race the host's own settle scroll
    if (document.querySelector('[data-row-id="' + p.rowId + '"]')) p.settled++;
    else p.settled = 0;
    if (p.settled >= 3) {
      var el = wbTxFindHeading(p.rowId, p.nextId, p.title);
      if (el) {
        wbTxPending = null;
        // the turn jump keeps a late settle-align step in flight; left running it
        // re-scrolls to the prompt row and undoes this landing (live 2026-12-10:
        // the heading ended up 1996px above the pane top with no pulse)
        wbCancelJump();
        wbScrollToEl(el, true); // one landing, on the heading itself
        wbPulse(el);
        return;
      }
    }
    if (++p.tries > 90) { wbTxPending = null; return; } // turn jump already landed
    wbTxSeekRaf = requestAnimationFrame(wbTxSeek);
  }

  function wbTxJump(key, idx) {
    var rowId = null, nextId = null;
    var list = wbTurnList();
    for (var i = 0; i < list.length; i++) {
      if (list[i].turnId !== key) continue;
      rowId = list[i].id;
      nextId = i + 1 < list.length ? list[i + 1].id : null;
      break;
    }
    if (rowId == null) return false;
    var rec = wbTxMap.get(key);
    var h = rec && rec.h && rec.h[idx] ? rec.h[idx] : null;
    if (wbTxSeekRaf) { cancelAnimationFrame(wbTxSeekRaf); wbTxSeekRaf = 0; }
    wbTxPending = h ? { rowId: rowId, nextId: nextId, title: String(h[1] || ''), settled: 0, tries: 0 } : null;
    var jumped = wbJumpTo(rowId);
    if (!jumped) { wbTxPending = null; return false; }
    if (wbTxPending) wbTxSeekRaf = requestAnimationFrame(wbTxSeek);
    wbCloseOutline(); // a jump is a commit: the rail must not stay over the text
    return true;
  }

  /* Caret + heading clicks are consumed here; returning false lets 10's own
   * listener perform the plain turn jump. */
  function wbTxClick(e) {
    var el = e.target && e.target.closest ? e.target : null;
    if (!el) return false;
    var caret = el.closest('.zp-w-caret[data-caret]');
    if (caret) { wbTxToggle(caret.getAttribute('data-caret')); return true; }
    var hrow = el.closest('.zp-w-h');
    if (hrow) return wbTxJump(hrow.getAttribute('data-hk'), parseInt(hrow.getAttribute('data-hi'), 10));
    if (wbTxPending) { wbTxPending = null; return false; } // a prompt jump cancels the chase
    return false;
  }

  /* Scroll follow without re-render: only the highlight moves, the fold state
   * is the user's and a 600-row innerHTML swap on every frame is not free. */
  function wbTxFollowCur() {
    var pop = document.getElementById('zprism-wb-outline');
    if (!pop || pop.style.display !== 'block') return;
    var list = pop.querySelector('#zp-w-list');
    if (!list) return;
    var turns = wbTurnList();
    var cur = wbCurrentIdx(turns);
    if (cur < 0) return;
    var want = String(turns[cur].id);
    var items = list.querySelectorAll('.zp-w-item');
    var hit = null;
    for (var i = 0; i < items.length; i++) {
      var on = items[i].getAttribute('data-id') === want;
      if (items[i].classList.contains('cur') !== on) items[i].classList.toggle('cur', on);
      if (on) hit = items[i];
    }
    if (!hit) return;
    var lr = list.getBoundingClientRect(), hr = hit.getBoundingClientRect();
    if (hr.top < lr.top || hr.bottom > lr.bottom) {
      try { hit.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    }
  }

  function wbTxBind(pop) {
    if (!pop) return;
    // capture on the popover beats the target-phase turn-jump listener in 10
    pop.addEventListener('click', function (e) {
      if (!wbTxIsLive()) return;
      if (wbTxClick(e)) { e.stopPropagation(); e.preventDefault(); }
    }, true);
    zpAddDisposer(function () {
      wbTxSeq++;
      wbTxPending = null;
      if (wbTxSeekRaf) { cancelAnimationFrame(wbTxSeekRaf); wbTxSeekRaf = 0; }
      if (wbTxHintTimer) { clearTimeout(wbTxHintTimer); wbTxHintTimer = 0; }
      wbTxMap.clear();
      wbTxOpen.clear();
      wbTxShut.clear();
    });
  }
  /* ---- omni (v0.5) ----------------------------------------------------- *
   * Local-file/URL activation + right-click actions + workbench panel.
   * Zero DOM mutation in chat text: bare URLs and file paths are lit up with
   * the CSS Custom Highlight API (Range → Highlight registry), so React's
   * text nodes are never split. Left-click opens the gateway's workbench in
   * an in-app floating panel (iframe → 127.0.0.1 streaming gateway run by
   * the daemon); the daemon's meta (baseUrl+token) arrives via setData.
   * Everything else lives in the context menu — no hover bars. */
  var LS_OMNI_TARGET_KEY = '__zprism-omni-linktarget'; // 'panel' | 'external'
  var LS_OMNI_PANEL_KEY = '__zprism-omni-panel';       // { l, t, w, h }
  var LS_OMNI_META_KEY = '__zprism-omni-meta';         // cached gateway meta
  var OMNI_CONV_SEL = '[data-testid="conversation"]';
  var OMNI_EXCLUDE_SEL =
    'pre, code, a[href], button, svg, script, style, noscript, textarea, input, select, ' +
    '[contenteditable="true"], #zprism-hud, #zprism-vial-dock, #zprism-vial-pop, ' +
    '#zprism-omni-panel, #zprism-omni-menu, [data-zprism-owned]';
  var OMNI_URL_RE = /https?:\/\/[^\s<>"'`\]]+/g;
  var OMNI_LOCALHOST_RE = /localhost:[0-9]{2,5}(?:\/[^\s<>"'`\]]*)?/g;
  /* Path shape regexes accept BOTH separators and a Windows drive prefix.
   * Windows chat text spells paths `C:\Users\me\a.ts`; a POSIX-only `\/` body
   * left every such path dark, so the whole omni layer (highlight → hit test →
   * context menu → open-with) never engaged there. A bare leading `\` is
   * deliberately NOT an absolute lead-in: `\\server\share\x.ts` is a UNC
   * remote share and the gateway rejects those (isRemoteSharePath), so it must
   * stay dark instead of offering a menu that always 403s. */
  var OMNI_ABS_PATH_RE = /(?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|\/)(?:[\w.@+\-]+[\\/])*[\w.@+\-]+\.[A-Za-z0-9]{1,8}/g;
  var OMNI_REL_PATH_RE = /(?<![\\\w@:/.+-])(?:[\w@+\-]+[\\/])+[\w@+\-]*\.[A-Za-z0-9]{1,8}/g;
  var OMNI_LINE_SUFFIX_RE = /^(#L(\d+)(?:-L?(\d+))?|:(\d+)(?:(?::(\d+))|-(\d+))?)/;
  var OMNI_TRAILING_PUNCT_RE = /[.,;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u3001\uff09\u3011\u300b"')\]]+$/;
  var OMNI_QUICK_RE = /https?:\/\/|localhost:[0-9]|~[\\/]|\.{1,2}[\\/]|[A-Za-z]:[\\/]/;
  var OMNI_REL_HINT_RE = /[\w@+\-]\.[A-Za-z0-9]{1,8}[\\/]/;
  var OMNI_PATH_HINT_RE = /[\\/][\w.@+\-]+\.[A-Za-z0-9]{1,8}/;
  /* path candidates must end in a KNOWN extension (upstream-parity semantic
   * gate): shape regexes alone light up model ids like magpie/workbuddy/glm-5.3
   * (.3 parses as an ext). Union of the upstream hand list and the gateway's
   * own MIME table + common archives — mirrored by omni-linkify-test.mjs. */
  var OMNI_PATH_EXTS = ',js,mjs,cjs,jsx,ts,mts,cts,tsx,json,jsonc,yaml,yml,toml,ini,env,conf,' +
    'md,mdx,txt,log,rst,css,scss,less,vue,svelte,html,htm,' +
    'py,rb,go,rs,java,kt,swift,c,h,cpp,hpp,cs,php,lua,sh,bash,zsh,ps1,bat,cmd,' +
    'sql,graphql,proto,xml,lock,dockerfile,' +
    'csv,tsv,jsonl,ndjson,mmd,srt,vtt,' +
    'svg,png,jpg,jpeg,webp,gif,ico,avif,bmp,pdf,' +
    'mp4,m4v,mov,webm,mkv,avi,ogv,mp3,wav,ogg,opus,m4a,aac,flac,' +
    'ttf,otf,woff,woff2,tar,gz,bz2,xz,zip,7z,3gp,wasm,';
  function omniPathExt(token) {
    var base = String(token || '').split('?')[0].split('#')[0];
    var slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
    if (slash >= 0) base = base.slice(slash + 1);
    var dot = base.lastIndexOf('.');
    if (dot <= 0 || dot === base.length - 1) return ''; // no ext / dotfile
    return base.slice(dot + 1).toLowerCase();
  }
  function omniIsKnownPath(token) {
    var ext = omniPathExt(token);
    return !!ext && OMNI_PATH_EXTS.indexOf(',' + ext + ',') !== -1;
  }

  var omniCfg = { enabled: true, linkTarget: 'panel' };
  var omni = { _hlUrl: null, _hlPath: null }; // Highlight registry refs
  var omniMeta = null;          // { baseUrl, token } from daemon push
  var omniOpenApps = [];        // [{ id, label, kind }] discovered via GET /open-with/apps
  var omniOpenAppsKey = '';     // baseUrl|token for current cached apps list
  var omniOpenAppsAt = 0;
  var panelBroken = false;      // iframe route failed once → degrade to external
  var panelAlive = false;
  var panelWatch = 0;
  var omniTracked = [];         // { node, start, end, type, raw, path, url, lineStart, lineEnd }
  var omniCounts = { urls: 0, paths: 0 };
  var omniScanTimer = 0;
  var omniHoverAt = 0;

  try { omniCfg.linkTarget = localStorage.getItem(LS_OMNI_TARGET_KEY) === 'external' ? 'external' : 'panel'; } catch (e) {}
  try {
    var omniMetaCache = JSON.parse(localStorage.getItem(LS_OMNI_META_KEY) || 'null');
    if (omniMetaCache && omniMetaCache.baseUrl && omniMetaCache.token) omniMeta = omniMetaCache;
  } catch (e) {}

  function omniStyleText() {
    var brand = 'var(--color-brand, #2dd4bf)';
    return '::highlight(zp-omni-url){color:' + brand + ';text-decoration:underline}' +
      '::highlight(zp-omni-path){color:' + brand + ';background-color:color-mix(in srgb,' + brand + ' 12%,transparent);text-decoration:underline dotted}' +
      'html[data-zp-omni-hover]{cursor:pointer}' +
      '#zprism-omni-toast{position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:2147483000;' +
      'background:var(--color-toast,var(--color-panel,#18231d));color:var(--color-foreground,#d7e2dc);' +
      'border:1px solid var(--color-border,#2b3b32);border-radius:8px;padding:7px 14px;font-size:12px;' +
      'opacity:0;pointer-events:none;transition:opacity .18s;box-shadow:0 4px 18px #0007}' +
      '#zprism-omni-toast.show{opacity:1}' +
      '#zprism-omni-menu{position:fixed;z-index:2147483001;min-width:196px;background:var(--color-menu,#18231d);' +
      'color:var(--color-foreground,#d7e2dc);border:1px solid var(--color-border,#2b3b32);border-radius:9px;' +
      'padding:4px;font-size:12px;box-shadow:0 8px 28px #000a}' +
      '#zprism-omni-menu .zp-omni-item{display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:6px;cursor:pointer;white-space:nowrap}' +
      '#zprism-omni-menu .zp-omni-item:hover{background:var(--color-menu-hover,var(--color-selected,#2dd4bf1f))}' +
      '#zprism-omni-menu .zp-omni-item .zp-omni-ico{width:16px;text-align:center;opacity:.75}' +
      '#zprism-omni-menu .zp-omni-sep{height:1px;margin:4px 6px;background:var(--color-border,#2b3b32);opacity:.6}' +
      '#zprism-omni-menu .zp-omni-hdr{padding:4px 10px 2px;font-size:10px;opacity:.55;letter-spacing:.04em;pointer-events:none}' +
      '#zprism-omni-panel{position:fixed;z-index:2147482999;display:none;flex-direction:column;' +
      'background:var(--color-panel,#101713);border:1px solid var(--color-border,#2b3b32);border-radius:12px;' +
      'overflow:hidden;box-shadow:0 12px 44px #000c}' +
      '#zp-omni-phead{display:flex;align-items:center;gap:8px;padding:6px 8px 6px 12px;cursor:move;flex:none;' +
      'background:var(--color-header,var(--color-panel,#0a100d));border-bottom:1px solid var(--color-border,#2b3b32)}' +
      '#zp-omni-ptitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;' +
      'font-family:ui-monospace,Menlo,monospace;color:var(--color-foreground-subtle,#7f948a)}' +
      '#zp-omni-phead button{background:none;border:0;color:inherit;font-size:13px;cursor:pointer;padding:2px 6px;border-radius:5px}' +
      '#zp-omni-phead button:hover{background:var(--color-selected,#2dd4bf1f)}' +
      '#zp-omni-frame{flex:1;min-height:0;border:0;background:var(--color-background,#101713);width:100%}' +
      '#zp-omni-presize{position:absolute;right:0;bottom:0;width:14px;height:14px;cursor:nwse-resize}';
  }

  function omniToast(msg) {
    var t = document.getElementById('zprism-omni-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'zprism-omni-toast';
      t.setAttribute('data-zprism-owned', '1');
      document.documentElement.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(omniToast._h);
    omniToast._h = setTimeout(function () { t.classList.remove('show'); }, 1800);
  }

  /* system-browser open with a short per-URL LS-stamped dedupe window:
   * same-version sibling closures (fact 13) each run their own watchdog/
   * click path and must not double-open the SAME url, while rapid distinct
   * opens stay independent. Stored in one bounded key (max 16 recent entries,
   * 60s TTL, gateway token stripped) instead of unbounded per-URL keys. */
  var LS_OMNI_OPEN_KEY = '__zprism-omni-open';
  var OMNI_OPEN_MAX = 16;
  var OMNI_OPEN_TTL_MS = 60000;
  function omniPurgeLegacyOpenKeys() {
    try {
      var rm = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('__zprism-omni-open:') === 0) rm.push(k);
      }
      for (var j = 0; j < rm.length; j++) localStorage.removeItem(rm[j]);
    } catch (e) {}
  }
  function omniExternalOpen(url) {
    var norm = String(url || '').replace(/([?&])(token|t)=[^&]*/gi, '$1$2=_');
    try {
      var now = Date.now();
      var map = JSON.parse(localStorage.getItem(LS_OMNI_OPEN_KEY) || '{}');
      if (!map || typeof map !== 'object' || Array.isArray(map)) map = {};
      var last = Number(map[norm] || 0);
      if (now - last < 400) return false;
      var kept = [];
      for (var k in map) {
        if (!Object.prototype.hasOwnProperty.call(map, k) || k === norm) continue;
        var ts = Number(map[k] || 0);
        if (ts > 0 && now - ts < OMNI_OPEN_TTL_MS) kept.push([k, ts]);
      }
      kept.sort(function (a, b) { return b[1] - a[1]; });
      var next = {};
      next[norm] = now;
      for (var i = 0; i < kept.length && i < OMNI_OPEN_MAX - 1; i++) {
        next[kept[i][0]] = kept[i][1];
      }
      localStorage.setItem(LS_OMNI_OPEN_KEY, JSON.stringify(next));
    } catch (e) {}
    window.open(url, '_blank');
    return true;
  }

  function omniCopy(text, okMsg) {
    var done = function () { omniToast(okMsg || '已复制'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { omniCopyFallback(text, done); });
    } else omniCopyFallback(text, done);
  }
  function omniCopyFallback(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.documentElement.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { omniToast('复制失败'); }
    ta.remove();
  }

  /* peel trailing punctuation (only when followed by whitespace/end, so a
   * path that genuinely ends in a dot keeps it) and split line suffixes */
  function omniPeelToken(raw, text, matchEnd) {
    var end = raw.length;
    while (end > 0 && OMNI_TRAILING_PUNCT_RE.test(raw.charAt(end - 1))) {
      var after = text.charAt(matchEnd - (raw.length - end) + end); // char right after the cut
      if (after && !/\s/.test(after)) break;
      end--;
    }
    var token = raw.slice(0, end);
    var consumed = end;
    var lineStart = null, lineEnd = null, col = null;
    var rest = text.slice(matchEnd - (raw.length - end));
    var m = OMNI_LINE_SUFFIX_RE.exec(rest);
    if (m && token && /\.[A-Za-z0-9]{1,8}$/.test(token)) {
      lineStart = parseInt(m[2] || m[4], 10) || null;
      col = m[5] ? (parseInt(m[5], 10) || null) : null;
      lineEnd = parseInt(m[3] || m[5] || m[6], 10) || null;
      consumed = end + m[1].length;
    }
    return { token: token, consumed: consumed, lineStart: lineStart, lineEnd: lineEnd, col: col };
  }

  function omniEnsureHighlights() {
    if (!window.CSS || typeof window.Highlight !== 'function' || !window.CSS.highlights) return false;
    if (!omni._hlUrl) {
      omni._hlUrl = new Highlight();
      omni._hlPath = new Highlight();
      try {
        CSS.highlights.set('zp-omni-url', omni._hlUrl);
        CSS.highlights.set('zp-omni-path', omni._hlPath);
      } catch (e) { return false; }
    }
    return true;
  }

  function omniResetHighlights() {
    omniTracked = [];
    omniCounts = { urls: 0, paths: 0 };
    try { if (omni._hlUrl) omni._hlUrl.clear(); if (omni._hlPath) omni._hlPath.clear(); } catch (e) {}
  }

  function omniScan() {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    if (!omniCfg.enabled || !omniEnsureHighlights()) { omniResetHighlights(); return; }
    var conv = document.querySelector(OMNI_CONV_SEL);
    if (!conv) return;
    /* atomic scan: build into locals, swap in only on success — a mid-walk
     * exception (streaming re-renders detach nodes under the walker) keeps
     * the previous token set alive instead of flapping to empty */
    var fresh = [];
    var freshCounts = { urls: 0, paths: 0 };
    var ranges = [];
    try {
      var walker = document.createTreeWalker(conv, NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          var el = n.parentElement;
          if (!el || !n.nodeValue || n.nodeValue.length < 4) return NodeFilter.FILTER_REJECT;
          var v = n.nodeValue;
          if (!OMNI_QUICK_RE.test(v) && !OMNI_REL_HINT_RE.test(v) && !OMNI_PATH_HINT_RE.test(v)) {
            return NodeFilter.FILTER_REJECT;
          }
          if (el.closest(OMNI_EXCLUDE_SEL)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      var node;
      while ((node = walker.nextNode())) {
        var v = node.nodeValue;
        var marks = []; // [start, end, type, raw]
        var collect = function (re, type) {
          re.lastIndex = 0;
          var m;
          while ((m = re.exec(v))) {
            if (!m[0]) { re.lastIndex++; continue; }
            marks.push([m.index, m.index + m[0].length, type, m[0]]);
            if (type === 'url') break; // one URL match consumes the run; regex is global but single-alternative
          }
        };
        collect(OMNI_URL_RE, 'url');
        collect(OMNI_LOCALHOST_RE, 'url');
        collect(OMNI_ABS_PATH_RE, 'path');
        collect(OMNI_REL_PATH_RE, 'path');
        // semantic gate BEFORE overlap resolution: a rejected path candidate
        // exits entirely so an overlapping later candidate can still win
        marks = marks.filter(function (m) { return m[2] !== 'path' || omniIsKnownPath(m[3]); });
        // drop overlaps (earlier start wins; nested duplicates trimmed)
        marks.sort(function (a, b) { return a[0] - b[0] || (b[1] - b[0]) - (a[1] - a[0]); });
        var clean = [];
        var lastEnd = -1;
        for (var i = 0; i < marks.length; i++) {
          if (marks[i][0] >= lastEnd) { clean.push(marks[i]); lastEnd = marks[i][1]; }
        }
        for (var j = 0; j < clean.length; j++) {
          var mk = clean[j];
          var peeled = omniPeelToken(mk[3], v, mk[1]);
          if (!peeled.token) continue;
          var rec = {
            node: node, start: mk[0], end: mk[0] + peeled.consumed, type: mk[2],
            raw: peeled.token, path: mk[2] === 'path' ? peeled.token : '',
            url: mk[2] === 'url' ? peeled.token : '',
            lineStart: peeled.lineStart, lineEnd: peeled.lineEnd, col: peeled.col
          };
          var r = document.createRange();
          try { r.setStart(node, rec.start); r.setEnd(node, Math.min(rec.end, v.length)); } catch (e) { continue; }
          ranges.push(r);
          fresh.push(rec);
          freshCounts[mk[2] === 'url' ? 'urls' : 'paths']++;
        }
      }
    } catch (e) {
      omni._lastErr = String(e && e.message || e);
      return; // keep previous state
    }
    omniResetHighlights();
    omniTracked = fresh;
    omniCounts = freshCounts;
    for (var k = 0; k < ranges.length; k++) {
      if (fresh[k] && fresh[k].type === 'url') omni._hlUrl.add(ranges[k]);
      else omni._hlPath.add(ranges[k]);
    }
  }

  function omniScheduleScan() {
    clearTimeout(omniScanTimer);
    omniScanTimer = setTimeout(omniScan, 200);
  }

  function omniHitTest(x, y) {
    var api = window.__zprism;
    if (!api || api.version !== PRISM_VERSION || !omniTracked.length) return null;
    var pr = null;
    try {
      if (document.caretRangeFromPoint) pr = document.caretRangeFromPoint(x, y);
      else if (document.caretPositionFromPoint) {
        var cp = document.caretPositionFromPoint(x, y);
        pr = cp ? { startContainer: cp.offsetNode, startOffset: cp.offset } : null;
      }
    } catch (e) { return null; }
    if (!pr || !pr.startContainer || pr.startContainer.nodeType !== 3) return null;
    var off = pr.startOffset;
    for (var i = 0; i < omniTracked.length; i++) {
      var t = omniTracked[i];
      if (t.node === pr.startContainer && off >= t.start && off <= t.end) return t;
    }
    return null;
  }

  /* absolute-path test shared by the resolver and the meta validators.
   * Windows drive (`C:\x`, `C:/x`), UNC (`\\srv\share`) and both POSIX forms
   * count; `~` alone counts because the gateway expands it. */
  var OMNI_ABS_RE = /^(?:[A-Za-z]:[\\/]|[\\/]|~(?:[\\/]|$))/;
  function omniIsAbsPath(p) {
    return OMNI_ABS_RE.test(String(p || ''));
  }

  /* relative chat-path link → absolute, against the daemon-pushed wsRoot.
   * Absolute (/, ~/, C:\\) paths pass through; without wsRoot (old daemon, or
   * resolution unavailable) the raw path flows on unchanged — the gateway
   * then falls back to its own cwd behavior. */
  function omniResolvePath(raw) {
    var p = String(raw || '');
    if (!p || omniIsAbsPath(p)) return p;
    var m = omniMeta;
    var root = m && typeof m.wsRoot === 'string' ? m.wsRoot : '';
    if (!root) return p;
    /* a Windows root joins with its own separator (`C:\ws/rel` is a mixed
     * spelling Windows tools choke on), and the UNC / POSIX lead-in has to
     * survive the segment walk: splitting and re-joining drops an empty first
     * segment, so `\\srv\share` and `/Users/me` both lose their root marker */
    var sep = root.indexOf('\\') >= 0 ? '\\' : '/';
    var lead = /^\\\\/.test(root) ? '\\\\' : (root.charAt(0) === '/' ? '/' : '');
    var parts = root.split(/[\\/]/).filter(function (s) { return !!s; });
    var segs = p.split(/[\\/]/);
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (!s || s === '.') continue;
      if (s === '..') { if (parts.length > 1) parts.pop(); continue; }
      parts.push(s);
    }
    return lead + parts.join(sep);
  }

  function omniViewerUrl(rec) {
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) return '';
    var theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    var qs = 'token=' + encodeURIComponent(m.token) +
      '&path=' + encodeURIComponent(omniResolvePath(rec.path || rec.raw)) +
      '&kind=auto&theme=' + theme;
    if (rec.lineStart) qs += '&lineStart=' + encodeURIComponent(rec.lineStart);
    if (rec.lineEnd) qs += '&lineEnd=' + encodeURIComponent(rec.lineEnd);
    return m.baseUrl + '/viewer?' + qs;
  }

  function omniResolveSessionId(explicitSid) {
    var s = explicitSid != null ? String(explicitSid).trim() : '';
    if (s) return s;
    if (typeof ctxBreakData !== 'undefined' && ctxBreakData && ctxBreakData.sessionId) return String(ctxBreakData.sessionId);
    if (typeof ctxData !== 'undefined' && ctxData && ctxData.sessionId) return String(ctxData.sessionId);
    return '';
  }

  function omniContextUrl(explicitSid) {
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) return '';
    var sid = omniResolveSessionId(explicitSid);
    if (!sid) return '';
    var theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    return m.baseUrl + '/context?token=' + encodeURIComponent(m.token) +
      '&sessionId=' + encodeURIComponent(sid) + '&theme=' + theme;
  }

  function omniOpenContext(explicitSid) {
    if (!omniMeta || !omniMeta.baseUrl || !omniMeta.token) {
      omniToast('网关未就绪(daemon 未推送 omni 元数据)');
      return 'no-meta';
    }
    var sid = omniResolveSessionId(explicitSid);
    if (!sid) {
      if (typeof uiT === 'function') omniToast(uiT('caNoSessionToast'));
      return 'no-session';
    }
    var url = omniContextUrl(sid);
    if (!url) return 'no-url';
    if (omniCfg.linkTarget === 'external' || panelBroken) {
      omniExternalOpen(url);
      return 'external';
    }
    if (typeof ctxAuditCardClose === 'function') ctxAuditCardClose();
    if (typeof vialPopClose === 'function') vialPopClose();
    omniOpenPanel(url, 'Context · ' + sid.slice(0, 14), { w: 940, h: 660 });
    return 'panel';
  }

  /* ---- floating workbench panel ---------------------------------------- */
  function omniBuildPanel() {
    var p = document.createElement('div');
    p.id = 'zprism-omni-panel';
    p.setAttribute('data-zprism-owned', '1');
    p.innerHTML =
      '<div id="zp-omni-phead">' +
      '<span id="zp-omni-ptitle"></span>' +
      '<button id="zp-omni-pext" title="在系统浏览器打开">↗</button>' +
      '<button id="zp-omni-pclose" title="关闭">✕</button></div>' +
      '<iframe id="zp-omni-frame" allow="clipboard-write"></iframe>' +
      '<div id="zp-omni-presize"></div>';
    document.documentElement.appendChild(p);
    var head = p.querySelector('#zp-omni-phead');
    var frame = p.querySelector('#zp-omni-frame');
    var drag = null, size = null;
    head.addEventListener('pointerdown', function (e) {
      if (e.target.tagName === 'BUTTON') return;
      var r = p.getBoundingClientRect();
      drag = { sx: e.clientX, sy: e.clientY, ol: r.left, ot: r.top };
      try { head.setPointerCapture(e.pointerId); } catch (err) {}
    });
    head.addEventListener('pointermove', function (e) {
      if (!drag) return;
      p.style.left = Math.max(0, drag.ol + e.clientX - drag.sx) + 'px';
      p.style.top = Math.max(0, drag.ot + e.clientY - drag.sy) + 'px';
    });
    head.addEventListener('pointerup', function () {
      if (!drag) return;
      drag = null;
      var r = p.getBoundingClientRect();
      try { localStorage.setItem(LS_OMNI_PANEL_KEY, JSON.stringify({ l: r.left, t: r.top, w: r.width, h: r.height })); } catch (e) {}
    });
    p.querySelector('#zp-omni-presize').addEventListener('pointerdown', function (e) {
      var r = p.getBoundingClientRect();
      size = { sx: e.clientX, sy: e.clientY, ow: r.width, oh: r.height };
      try { e.target.setPointerCapture(e.pointerId); } catch (err) {}
    });
    p.querySelector('#zp-omni-presize').addEventListener('pointermove', function (e) {
      if (!size) return;
      var w = Math.max(360, Math.min(window.innerWidth - 24, size.ow + e.clientX - size.sx));
      var h = Math.max(260, Math.min(window.innerHeight - 24, size.oh + e.clientY - size.sy));
      p.style.width = w + 'px';
      p.style.height = h + 'px';
    });
    p.querySelector('#zp-omni-presize').addEventListener('pointerup', function () {
      if (!size) return;
      size = null;
      var r = p.getBoundingClientRect();
      try { localStorage.setItem(LS_OMNI_PANEL_KEY, JSON.stringify({ l: r.left, t: r.top, w: r.width, h: r.height })); } catch (e) {}
    });
    p.querySelector('#zp-omni-pclose').addEventListener('click', omniClosePanel);
    p.querySelector('#zp-omni-pext').addEventListener('click', function () {
      var url = frame.src;
      if (url) omniExternalOpen(url);
    });
    return p;
  }

  function omniPlacePanel(p, opts) {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS_OMNI_PANEL_KEY) || 'null'); } catch (e) {}
    var defW = opts && opts.w ? opts.w : 720;
    var defH = opts && opts.h ? opts.h : 520;
    var w = saved && saved.w ? Math.min(saved.w, window.innerWidth - 24) : Math.min(defW, window.innerWidth - 48);
    var h = saved && saved.h ? Math.min(saved.h, window.innerHeight - 24) : Math.min(defH, window.innerHeight - 48);
    var l = saved && saved.l != null ? Math.min(saved.l, window.innerWidth - w) : window.innerWidth - w - 24;
    var t = saved && saved.t != null ? Math.min(saved.t, window.innerHeight - h) : 80;
    p.style.left = Math.max(0, l) + 'px';
    p.style.top = Math.max(0, t) + 'px';
    p.style.width = w + 'px';
    p.style.height = h + 'px';
  }

  function omniOpenPanel(url, title, opts) {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    var p = document.getElementById('zprism-omni-panel') || omniBuildPanel();
    omniPlacePanel(p, opts);
    p.querySelector('#zp-omni-ptitle').textContent = title || url;
    p.querySelector('#zp-omni-frame').src = url;
    p.style.display = 'flex';
    panelAlive = false;
    clearTimeout(panelWatch);
    // the workbench page says hello via postMessage once its JS runs; if the
    // iframe route is blocked by the host we never hear back → degrade once
    // to the system browser for the rest of the session
    panelWatch = setTimeout(function () {
      if (!panelAlive) {
        panelBroken = true;
        omniClosePanel();
        omniToast('面板不可用,已改用系统浏览器打开');
        omniExternalOpen(url);
      }
    }, 4500);
    omniSyncPanelTheme();
  }

  function omniClosePanel() {
    clearTimeout(panelWatch);
    var p = document.getElementById('zprism-omni-panel');
    if (!p) return;
    var frame = p.querySelector('#zp-omni-frame');
    if (frame) frame.removeAttribute('src');
    p.style.display = 'none';
  }

  function omniSyncPanelTheme() {
    var p = document.getElementById('zprism-omni-panel');
    var frame = p && p.querySelector('#zp-omni-frame');
    if (!frame || !frame.contentWindow || !omniMeta) return;
    try {
      frame.contentWindow.postMessage(
        { type: 'zp-omni-sync', theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light' },
        omniMeta.baseUrl);
    } catch (e) {}
  }

  /* ---- context menu & external open-with ------------------------------- */
  function omniFetchOpenApps(force) {
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) {
      omniOpenApps = [];
      omniOpenAppsKey = '';
      omniOpenAppsAt = 0;
      return Promise.resolve([]);
    }
    var key = m.baseUrl + '|' + m.token;
    if (!force && omniOpenAppsKey === key && (Date.now() - omniOpenAppsAt) < 60000) {
      return Promise.resolve(omniOpenApps);
    }
    try {
      return fetch(m.baseUrl + '/open-with/apps', {
        headers: { 'X-ZPrism-Token': m.token },
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(2500) : undefined,
      }).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (j) {
        if (zpStale() || !omniMeta || (omniMeta.baseUrl + '|' + omniMeta.token) !== key) return [];
        if (j && j.ok && Array.isArray(j.apps)) {
          omniOpenApps = j.apps.filter(function (a) {
            return a && typeof a.id === 'string' && typeof a.label === 'string' && (a.kind === 'editor' || a.kind === 'terminal');
          });
          omniOpenAppsKey = key;
          omniOpenAppsAt = Date.now();
          return omniOpenApps;
        }
        omniOpenApps = [];
        return [];
      }).catch(function () {
        if (omniOpenAppsKey !== key) omniOpenApps = [];
        return [];
      });
    } catch (e) {
      return Promise.resolve([]);
    }
  }

  function omniOpenWith(rec, appId, explicitLine, explicitCol) {
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) { omniToast('网关未就绪(daemon 未推送 omni 元数据)'); return Promise.resolve(false); }
    var abs = omniResolvePath((rec && (rec.path || rec.raw)) || '');
    if (!abs || !appId) return Promise.resolve(false);
    var payload = { path: abs, appId: String(appId) };
    var ln = explicitLine != null ? explicitLine : (rec && rec.lineStart != null ? rec.lineStart : null);
    var cl = explicitCol != null ? explicitCol : (rec && rec.col != null ? rec.col : null);
    if (ln != null) payload.line = ln;
    if (cl != null && ln != null) payload.column = cl;
    try {
      return fetch(m.baseUrl + '/open-with', {
        method: 'POST',
        headers: { 'X-ZPrism-Token': m.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(4000) : undefined,
      }).then(function (r) {
        return r.json().catch(function () { return null; }).then(function (j) {
          if (r && r.ok && j && j.ok) return true;
          omniToast('外部打开失败: ' + ((j && j.error) || ('HTTP ' + (r ? r.status : '?'))));
          return false;
        });
      }).catch(function () {
        omniToast('外部打开失败');
        return false;
      });
    } catch (e) {
      omniToast('外部打开失败');
      return Promise.resolve(false);
    }
  }

  function omniCloseMenu() {
    var m = document.getElementById('zprism-omni-menu');
    if (m) m.remove();
  }

  /* Filesystem-ui wording follows the host OS: there is no Finder on Windows. */
  function omniRevealLabel() {
    try { return /Windows/i.test(navigator.userAgent || '') ? '在资源管理器中显示' : '在访达中显示'; } catch (e) { return '在访达中显示'; }
  }

  /* path → file:// URL for the system handler. POSIX keeps the historical raw
   * form (`file:///Users/..`, or `file://~/..` when the daemon never pushed a
   * wsRoot); a Windows path needs `/` separators and the empty authority —
   * `file://C:\..` parses the drive letter as a HOST and Electron refuses it. */
  function omniFileUrl(abs, forDir) {
    var p = String(abs || '');
    var cut = forDir ? (p.replace(/[\\/][^\\/]*$/, '') || p) : p;
    if (/^[A-Za-z]:[\\/]/.test(p)) {
      var u = cut.replace(/\\/g, '/');
      if (/:$/.test(u)) u += '/';
      return 'file:///' + u;
    }
    return 'file://' + (cut.charAt(0) === '/' ? cut : '~/' + cut);
  }

  function omniOpenMenu(rec, x, y) {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    omniCloseMenu();
    var items = [];
    if (rec.type === 'url') {
      items.push({ ico: '↗', label: '在系统浏览器打开', fn: function () { omniExternalOpen(rec.raw); } });
      items.push({ ico: '⧉', label: '复制链接地址', fn: function () { omniCopy(rec.raw); } });
    } else {
      var abs = omniResolvePath(rec.raw);
      if (omniMeta) items.push({ ico: '▣', label: '在检视台打开', fn: function () { omniRoutePath(rec); } });
      items.push({ ico: '⧉', label: '复制绝对路径', fn: function () { omniCopy(abs, '已复制路径'); } });
      items.push({ ico: '@', label: '作为 @引用 填入输入框', fn: function () { omniMention(rec.raw); } });
      items.push({ sep: true });
      items.push({ ico: '⌖', label: omniRevealLabel(), fn: function () {
        omniExternalOpen(omniFileUrl(abs, true));
      } });
      items.push({ ico: '↗', label: '用系统默认程序打开', fn: function () {
        omniExternalOpen(omniFileUrl(abs, false));
      } });
      if (omniMeta && omniOpenApps.length) {
        var extEditors = [];
        var extTerm = null;
        for (var ai = 0; ai < omniOpenApps.length; ai++) {
          var app = omniOpenApps[ai];
          if (app.kind === 'editor' && extEditors.length < 4) extEditors.push(app);
          else if (app.kind === 'terminal' && !extTerm) extTerm = app;
        }
        if (extEditors.length || extTerm) {
          items.push({ sep: true });
          items.push({ hdr: '用外部工具打开' });
          var lineTag = rec.lineStart ? (' :' + rec.lineStart + (rec.col ? ':' + rec.col : '')) : '';
          for (var ei = 0; ei < extEditors.length; ei++) {
            (function (ed) {
              items.push({
                ico: '✎',
                label: ed.label + lineTag,
                fn: function () { omniOpenWith(rec, ed.id); },
              });
            })(extEditors[ei]);
          }
          if (extTerm) {
            (function (tm) {
              items.push({
                ico: '⌘',
                label: tm.label + ' 终端',
                fn: function () { omniOpenWith(rec, tm.id); },
              });
            })(extTerm);
          }
        }
      }
    }
    var m = document.createElement('div');
    m.id = 'zprism-omni-menu';
    m.setAttribute('data-zprism-owned', '1');
    for (var i = 0; i < items.length; i++) {
      (function (it) {
        if (it.sep) {
          var sep = document.createElement('div');
          sep.className = 'zp-omni-sep';
          m.appendChild(sep);
          return;
        }
        if (it.hdr) {
          var hdr = document.createElement('div');
          hdr.className = 'zp-omni-hdr';
          hdr.textContent = it.hdr;
          m.appendChild(hdr);
          return;
        }
        var row = document.createElement('div');
        row.className = 'zp-omni-item';
        var ico = document.createElement('span');
        ico.className = 'zp-omni-ico';
        ico.textContent = it.ico;
        var lb = document.createElement('span');
        lb.textContent = it.label;
        row.appendChild(ico);
        row.appendChild(lb);
        row.addEventListener('click', function () { omniCloseMenu(); it.fn(); });
        m.appendChild(row);
      })(items[i]);
    }
    document.documentElement.appendChild(m);
    var r = m.getBoundingClientRect();
    var l = Math.min(x, window.innerWidth - r.width - 8);
    var t = Math.min(y, window.innerHeight - r.height - 8);
    m.style.zIndex = '2147483647';
    m.style.left = Math.max(4, l) + 'px';
    m.style.top = Math.max(4, t) + 'px';
  }

  function omniMention(path) {
    var comp = document.querySelector('[data-testid="v4-composer-input"]');
    var mention = '@' + path + ' ';
    if (!comp) { omniCopy(mention, '已复制 @引用(无输入框)'); return; }
    try { comp.focus(); } catch (e) {}
    var okInsert = false;
    try { okInsert = document.execCommand('insertText', false, mention); } catch (e) {}
    if (okInsert) omniToast('已填入 @引用');
    else omniCopy(mention, '已复制 @引用(自动填入不可用)');
  }

  function omniRoutePath(rec) {
    if (!omniMeta) { omniToast('网关未就绪(daemon 未推送 omni 元数据)'); return; }
    var url = omniViewerUrl(rec);
    if (!url) return;
    if (omniCfg.linkTarget === 'external' || panelBroken) { omniExternalOpen(url); return; }
    else omniOpenPanel(url, rec.raw);
  }

  /* ---- wiring ------------------------------------------------------------- */
  function omniBuild() {
    // stacked same-id styles from earlier boots: remove ALL stale copies
    // (getElementById only sees the first — one surviving copy re-triangles
    // the UNMOUNT gap forever)
    omniPurgeLegacyOpenKeys();
    var olds = document.querySelectorAll('#zprism-omni-style');
    for (var i = 0; i < olds.length; i++) olds[i].remove();
    var st = document.createElement('style');
    st.id = 'zprism-omni-style';
    st.textContent = omniStyleText();
    document.documentElement.appendChild(st);

    zpAddListener(document, 'click', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      if (!omniCfg.enabled || !omniTracked.length) return;
      var sel = window.getSelection();
      if (sel && sel.type === 'Range' && String(sel)) return; // user is selecting
      var hit = omniHitTest(e.clientX, e.clientY);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation(); // same-version sibling closures must not double-act (fact-13 guard)
      if (hit.type === 'url') omniExternalOpen(hit.url || hit.raw);
      else omniRoutePath(hit);
    }, true);

    zpAddListener(document, 'contextmenu', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      omniCloseMenu();
      if (!omniCfg.enabled) return;
      var hit = omniHitTest(e.clientX, e.clientY);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation(); // one menu, one closure
      omniOpenMenu(hit, e.clientX, e.clientY);
    }, true);

    zpAddListener(document, 'pointerdown', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      var m = document.getElementById('zprism-omni-menu');
      if (m && !m.contains(e.target)) omniCloseMenu();
    }, true);

    zpAddListener(document, 'scroll', function () {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      omniCloseMenu();
    }, true);

    zpAddListener(document, 'keydown', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      if (e.key === 'Escape' && document.getElementById('zprism-omni-menu')) {
        e.stopPropagation();
        omniCloseMenu();
      }
    }, true);

    zpAddListener(document, 'mousemove', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      var now = Date.now();
      if (now - omniHoverAt < 120) return;
      omniHoverAt = now;
      var on = omniCfg.enabled && omniTracked.length && omniHitTest(e.clientX, e.clientY);
      if (on) document.documentElement.setAttribute('data-zp-omni-hover', '1');
      else document.documentElement.removeAttribute('data-zp-omni-hover');
    });

    zpAddListener(window, 'message', function (ev) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      if (!omniMeta || ev.origin !== omniMeta.baseUrl) return;
      var d = ev.data;
      if (d && d.type === 'zp-omni-hello') {
        panelAlive = true;
        clearTimeout(panelWatch);
        omniSyncPanelTheme();
      }
    });

    // theme flips (host dark/light or prism preset) re-sync the panel page
    var omniRootObs = new MutationObserver(function () {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      omniSyncPanelTheme();
    });
    omniRootObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    zpAddObserver(omniRootObs);

    var omniBodyObs = new MutationObserver(omniScheduleScan);
    omniBodyObs.observe(document.body, { childList: true, subtree: true, characterData: true });
    zpAddObserver(omniBodyObs);
    zpAddInterval(omniScan, 2500, { pauseWhenHidden: true }); // virtualization moves rows without mutations we always see
    var omniInitTimer = setTimeout(function () {
      if (!zpStale() && !document.hidden) omniScan();
    }, 300);
    zpAddDisposer(function () {
      clearTimeout(omniInitTimer);
      clearTimeout(omniScanTimer);
      clearTimeout(panelWatch);
      clearTimeout(omniToast._h);
    });
    omni._wired = true;
    if (omniMeta) omniFetchOpenApps(false);
  }

  function omniConfigure(patch) {
    if (patch) {
      if (patch.enabled != null) omniCfg.enabled = !!patch.enabled;
      if (patch.linkTarget != null) {
        omniCfg.linkTarget = patch.linkTarget === 'external' ? 'external' : 'panel';
        // an explicit target change is the user asking to retry that route
        if (omniCfg.linkTarget === 'panel') panelBroken = false;
      }
      try { localStorage.setItem(LS_OMNI_TARGET_KEY, omniCfg.linkTarget); } catch (e) {}
      if (!omniCfg.enabled) {
        omniCloseMenu();
        omniClosePanel();
        omniResetHighlights();
        document.documentElement.removeAttribute('data-zp-omni-hover');
      } else omniScheduleScan();
    }
    return { enabled: omniCfg.enabled, linkTarget: omniCfg.linkTarget, panelBroken: panelBroken };
  }

  function omniSetMeta(m) {
    if (m && m.baseUrl && m.token) {
      omniMeta = { baseUrl: String(m.baseUrl), token: String(m.token) };
      /* wsRoot = workspace root pushed by the daemon (live session's
       * `session.directory`); optional — meta without it keeps old behavior */
      if (m.wsRoot && typeof m.wsRoot === 'string' && omniIsAbsPath(m.wsRoot)) {
        omniMeta.wsRoot = m.wsRoot;
      }
      try { localStorage.setItem(LS_OMNI_META_KEY, JSON.stringify(omniMeta)); } catch (e) {}
      omniFetchOpenApps(false);
    } else {
      omniMeta = null;
      omniOpenApps = [];
      omniOpenAppsKey = '';
      omniOpenAppsAt = 0;
      try { localStorage.removeItem(LS_OMNI_META_KEY); } catch (e) {}
    }
    // meta arrival/clear is the other half of the sandbox theme event path:
    // resend the current snapshot whenever the gateway identity (re)appears
    // (covers boot-before-meta ordering and daemon restarts); clear resets the
    // dedupe key in notifySandboxTheme so a later meta re-sends.
    if (typeof notifySandboxTheme === 'function') notifySandboxTheme();
    omniScheduleScan();
    return omniMeta ? 'ready' : 'cleared';
  }

  /* ---- thought subtitles (v0.6) ----------------------------------------- *
   * The host's reasoning surface is STREAMING-ONLY: while a turn thinks,
   * a collapsible renders 「正在思考」 + a single-line rolling ticker
   * ([data-reasoning-streaming-text], whitespace-nowrap overflow-hidden);
   * when the segment ends the whole block unmounts (zero residue). The
   * ticker holds the latest slice of the raw reasoning text — never the
   * full transcript (the full-text container only mounts when the user
   * expands it). So translation here means LIVE SUBTITLES:
   *   capture — every 350ms read the ticker; it is a suffix-window of the
   *             stream, so each tick diff-appends the not-yet-seen tail
   *             (largest suffix/prefix overlap between buffer and ticker);
   *   chunk   — buffer flushes at sentence terminators (~600 chars) plus an
   *             idle flush and a segment-end flush;
   *   render  — a prism-owned fixed overlay anchored under the ticker row
   *             (never inside React-managed children): 沉浸 = translated
   *             lines only, 双语 = original ticker line + translation.
   * Transport reuses the omni gateway meta (baseUrl+token): chunks POST to
   * /api/translate; engines (mt = free gtx, glm = coding-plan completion)
   * run daemon-side, the page never sees a key. CJK thinking skips
   * translation entirely (zero requests). LS cache keyed by engine+sha256.
   *
   * Trigger axis (P3, dual): 'stream' = everything above, live during the
   * stream. 'expand' = the ticker is still sampled every tick but the raw
   * text only lands in a rolling tail buffer (zero /api/translate, zero
   * subtitle); translation waits for the host's full-text container
   * ([data-testid="chat-reasoning-content"]) to mount — it only mounts in
   * the Radix collapsible's OPEN state (HOST_FACTS #19), so "container in
   * DOM" IS the expanded signal, polled once per tick instead of a
   * MutationObserver (≤350ms latency is by design). On expand the whole
   * unconsumed buffer drains through the same sentence chunker once per
   * segment, and the owned overlay switches to a scrollable full-text list.
   * The buffer survives the segment end by a few seconds (late expand),
   * thSegmentStart clears it for the next segment.
   */
  var LS_THOUGHT_MODE_KEY = '__zprism-thought-mode';   // 'off' | 'bilingual' | 'immersive'
  var LS_THOUGHT_ENGINE_KEY = '__zprism-thought-engine'; // 'mt' | 'glm'
  var LS_THOUGHT_TRIGGER_KEY = '__zprism-thought-trigger'; // 'stream' | 'expand'
  var LS_THOUGHT_CACHE_KEY = '__zprism-thought-cache';   // { [engine|sha24]: {s, d} } FIFO
  var TH_TICK_MS = 350;
  var TH_CHUNK_CHARS = 600;      // max chars per translation request
  var TH_IDLE_FLUSH_MS = 900;    // no ticker growth → flush the remainder
  var TH_MIN_CHUNK = 24;         // don't translate fragments
  /* The recovery budget is the service's, never this module's: these two beats
   * only pace the page for answers the gateway gave without a schedule
   * (local admission) or for a socket that produced no answer at all. */
  var TH_BUSY_RETRY_MS = 700;
  var TH_LOST_RETRY_MS = 2000;
  var TH_WAIT_MAX_MS = 150000;   // a service wait is clamped, not trusted blindly
  /* GLM is a paid channel with no service-side budget of its own: without this
   * cap a structured GLM service error (or a dead socket) retries on the fixed
   * 2s beat forever. After TH_FAIL_GIVEUP consecutive transport failures the
   * engine idles until the next segment / engine switch (DECISIONS:46 — the
   * paid engine's automatic retry scope never grows). Free MT stays under the
   * gateway's shared recovery budget and is not capped here. */
  var TH_FAIL_GIVEUP = 4;
  /* expand-mode raw buffer is a rolling tail window, not the live source:
   * 64KB covers any single reasoning segment's visible tail while keeping
   * the expansion request bounded; the HEAD is dropped when over. */
  var TH_EXPAND_BUF_MAX = 65536;
  /* On expansion the host's full-text container is the preferred source
   * (吸收计划 §4.6): the sampled tail buffer is only a fallback. Adoption is
   * containment-checked — the container must actually contain the tail we
   * already saw, or it is a different render and adopting it would fabricate
   * transcript text — and capped, with the cap disclosed through the
   * head-drop counter. */
  var TH_EXPAND_ADOPT_MAX = 2 * TH_EXPAND_BUF_MAX;

  var thMode = 'off';
  var thEngine = 'mt';
  var thTrigger = 'stream';  // 'stream' = live subtitles | 'expand' = buffer until expanded
  var thExpanded = false;    // expand mode: the auto-translate for THIS segment already fired
  var thCache = {};
  var thCacheOrder = [];
  var thActive = false;
  var thSkip = false;        // this segment is already target-language
  var thBuf = '';            // recovered reasoning text so far
  var thQueuedFrom = 0;      // buffer offset the chunker has consumed
  var thLines = [];          // [{src, dst}] translated, in order
  /* Full ordered pair list for the on-demand expansion. thLines is the live
   * ticker window (last 8) and its cap must not leak into the expanded
   * full-text form; thTask owns the whole task and grows only while the
   * expand trigger is active, so it stays bounded by TH_EXPAND_BUF_MAX. */
  var thTask = [];           // [{src, dst}] complete expand task, in order
  var thCurTicker = '';
  var thLastGrowAt = 0;
  var thQueue = [];          // [{src}] awaiting POST
  var thBusy = false;
  var thRetryTimer = 0;
  var thEpoch = 0;
  var thFails = 0;
  var thGaveUp = false;      // GLM transport cap reached: idle until the next segment
  /* ---- task ownership (the gateway cannot cancel or retry what it cannot
   * attribute, and "cancel A must not kill B" is untestable without it) ----
   * one owner per injected generation, one task per reasoning segment, one
   * stable chunkId per queued chunk so a retry never looks like new text.
   * All parts stay inside the gateway id alphabet [A-Za-z0-9._:-]{1,64}. */
  var TH_OWNER_ID_CACHE = '';
  /* Lazy: this module's top level runs before 20-boot assigns the generation,
   * so the id is built on first use, not at parse time. */
  function thOwner() {
    if (!TH_OWNER_ID_CACHE) {
      var g = String(window.__zpGen || (typeof ZP_GEN === 'number' ? ZP_GEN : 0) || 0);
      TH_OWNER_ID_CACHE = 'w' + g + '-' + String(PRISM_HASH || 'x').slice(0, 8) +
        '-' + Math.random().toString(36).slice(2, 10);
    }
    return TH_OWNER_ID_CACHE;
  }
  function thSession() {
    var s = typeof zpSessionId === 'string' ? zpSessionId : '';
    return (s || 'none').slice(0, 64);
  }
  function thGeneration() {
    return 'g' + String(window.__zpGen || (typeof ZP_GEN === 'number' ? ZP_GEN : 0) || 0);
  }
  var thTaskSeq = 0;
  var thChunkSeq = 0;
  var thReqSeq = 0;
  var thActionSeq = 0;
  var thTaskId = 't1';
  var thInflight = null;         // { ctrl, item, reqId, taskId } | null
  var thRetryCtrl = null;        // the manual retry's own abortable round
  var thWaitArmed = false;       // one wake-up per service window, never a poll loop
  /* Mirror of the last status the service gave this window. It carries no
   * counters of its own: the page obeys `nextAllowedAt`, stops on `exhausted`
   * and resumes when the service (or a user retry) says otherwise. */
  var thSvc = { state: 'ready', cycleId: null, nextAllowedAt: 0, waitMs: 0, roundsLeft: null, errorClass: null, at: 0 };
  /* Honesty about what the transcript does NOT contain: raw characters pushed
   * out of the rolling expand window, and chunks dropped by a switch. */
  var thHeadDropped = 0;
  var thGaps = 0;
  var thFadeTimer = 0;
  var thStats = { requests: 0, cacheHits: 0, fails: 0, charsIn: 0, segments: 0, skipped: 0, waited: 0, stopped: 0, cancelled: 0, retries: 0 };
  var thLastError = '';
  var thProbeSeq = 0;
  var thProbePending = false;
  var thProbeLast = null; // { ok, state, version, rtt, status, error, at } | null
  function thSanitizeErr(err, tok) {
    var s = String(err && err.message || err || '').slice(0, 240);
    if (tok && s.indexOf(tok) >= 0) s = s.split(tok).join('[redacted]');
    return s.slice(0, 120);
  }
  try {
    var thModeSaved = localStorage.getItem(LS_THOUGHT_MODE_KEY);
    if (thModeSaved === 'off' || thModeSaved === 'immersive' || thModeSaved === 'bilingual') thMode = thModeSaved;
    var thEngSaved = localStorage.getItem(LS_THOUGHT_ENGINE_KEY);
    if (thEngSaved === 'glm' || thEngSaved === 'mt') thEngine = thEngSaved;
    var thTrigSaved = localStorage.getItem(LS_THOUGHT_TRIGGER_KEY);
    if (thTrigSaved === 'stream' || thTrigSaved === 'expand') thTrigger = thTrigSaved;
    var thCacheSaved = JSON.parse(localStorage.getItem(LS_THOUGHT_CACHE_KEY) || '{}');
    if (thCacheSaved && typeof thCacheSaved === 'object') { thCache = thCacheSaved; thCacheOrder = Object.keys(thCacheSaved); }
  } catch (e) {}

  function thSavePrefs() {
    try { localStorage.setItem(LS_THOUGHT_MODE_KEY, thMode); } catch (e) {}
    try { localStorage.setItem(LS_THOUGHT_ENGINE_KEY, thEngine); } catch (e) {}
    try { localStorage.setItem(LS_THOUGHT_TRIGGER_KEY, thTrigger); } catch (e) {}
  }

  function thSha(s) {
    // sha-256 would need crypto.subtle (async); subtitles don't need crypto —
    // a 2×32-bit djb2 pair over head+tail+length is collision-tight enough
    // for a translation cache and stays synchronous like the wb fold signature
    var a = 5381, b = 52711;
    var probe = s.length > 4096 ? s.slice(0, 3072) + s.slice(-1024) : s;
    for (var i = 0; i < probe.length; i++) {
      var c = probe.charCodeAt(i);
      a = ((a << 5) + a + c) | 0;
      b = ((b << 7) + b + c) | 0;
    }
    return (a >>> 0).toString(16) + (b >>> 0).toString(16) + ':' + s.length;
  }

  function thCachePut(key, src, dst) {
    thCache[key] = { s: src, d: dst };
    thCacheOrder.push(key);
    while (thCacheOrder.length > 300) {
      var old = thCacheOrder.shift();
      delete thCache[old];
    }
    try { localStorage.setItem(LS_THOUGHT_CACHE_KEY, JSON.stringify(thCache)); } catch (e) {}
  }

  function thMostlyCjk(s) {
    var total = 0, cjk = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c === 32 || (c >= 9 && c <= 13)) continue;
      total++;
      if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) ||
          (c >= 0x3040 && c <= 0x30ff) || (c >= 0xac00 && c <= 0xd7af)) cjk++;
    }
    return total > 0 && cjk / total >= 0.3;
  }

  /* The ticker is a suffix window of the reasoning stream. Find the largest
   * overlap between the buffer's tail and the ticker's head; append the rest.
   * Overlap trust threshold (8 chars) avoids false merges on re-renders;
   * a tick with no trusted overlap simply waits for the next one. */
  function thAppendTicker(t) {
    var T = String(t || '');
    if (!T) return;
    if (!thBuf) {
      thBuf = T;
      thLastGrowAt = Date.now();
    } else {
      var maxK = Math.min(thBuf.length, T.length);
      var best = 0;
      for (var k = maxK; k >= 8; k--) {
        if (thBuf.slice(thBuf.length - k) === T.slice(0, k)) { best = k; break; }
      }
      if (best > 0 && best < T.length) {
        thBuf += T.slice(best);
        thLastGrowAt = Date.now();
      } else if (!best && thBuf.length < 8) {
        thBuf = T;
        thLastGrowAt = Date.now();
      }
    }
    /* expand-mode rolling tail window (TH_EXPAND_BUF_MAX): the buffer feeds
     * the on-demand expansion, so cap it and drop the HEAD when over. The
     * consume pointer shifts with the drop so a post-expand continued stream
     * never double-counts. stream mode keeps the unbounded buffer (existing
     * behaviour untouched). */
    if (thTrigger === 'expand' && thBuf.length > TH_EXPAND_BUF_MAX) {
      var drop = thBuf.length - TH_EXPAND_BUF_MAX;
      thBuf = thBuf.slice(drop);
      thQueuedFrom = thQueuedFrom > drop ? thQueuedFrom - drop : 0;
      /* dropped raw head is disclosed in the transcript, never silently lost */
      thHeadDropped += drop;
    }
  }

  /* Sentence-boundary cut of the unconsumed buffer tail; returns the offset
   * one past the last clean chunk (remainder stays buffered). */
  function thCut(force) {
    var s = thBuf.slice(thQueuedFrom);
    if (!s) return thQueuedFrom;
    var cut = 0;
    for (var i = 0; i < s.length; i++) {
      if (i - cut >= TH_CHUNK_CHARS) break;
      var c = s[i];
      if (c === '.' || c === '!' || c === '?' || c === ';' || c === '\n' ||
          c === '。' || c === '!' || c === '?' || c === ';') cut = i + 1;
    }
    if (force) cut = s.length;
    return thQueuedFrom + cut;
  }

  function thStopQueue() {
    thEpoch++;
    thQueue = [];
    thBusy = false;
    thWaitArmed = false;
    clearTimeout(thRetryTimer);
    thRetryTimer = 0;
    /* An un-posted queue is not a cancelled task. The socket has to actually
     * close, or the page keeps spending upstream quota (and DOM writes) for
     * text that was retired several ticks ago. */
    thAbortInflight();
  }

  function thAbortInflight() {
    var inf = thInflight;
    var hit = false;
    if (inf) {
      thInflight = null;
      if (inf.ctrl) { try { inf.ctrl.abort(); } catch (e) {} }
      hit = true;
    }
    /* the manual retry is a round of the same task: a cancel/retire/switch must
     * tear its socket down exactly like a queued submit's */
    if (thRetryCtrl) {
      try { thRetryCtrl.abort(); } catch (e) {}
      thRetryCtrl = null;
      hit = true;
    }
    return hit;
  }

  function thSvcReset() {
    var was = thSvc.state;
    thSvc = { state: 'ready', cycleId: null, nextAllowedAt: 0, waitMs: 0, roundsLeft: null, errorClass: null, at: 0 };
    thRetryNote = '';
    if (was !== 'ready') thNotifyDiag();
  }

  /* Records the service's answer so the page and the diagnostics card speak
   * from one source. A wait never counts as a payload-side failure. */
  function thSvcFrom(j) {
    var st = j.status || (j.ok ? 'result' : 'error');
    var abs = Number(j.nextAllowedAt) || 0;
    /* at most one channel sentence is visible: whatever the service says next
     * supersedes the outcome line a manual retry left behind */
    var changed = thSvc.state !== st;
    if (changed) thRetryNote = '';
    thSvc.state = st;
    thSvc.cycleId = j.cycleId || null;
    thSvc.roundsLeft = typeof j.roundsLeft === 'number' ? j.roundsLeft : null;
    thSvc.errorClass = j.errorClass || null;
    thSvc.nextAllowedAt = abs;
    /* the absolute deadline wins when it is later than the relative hint, so a
     * slow render of the previous answer cannot make the page wake early */
    thSvc.waitMs = Math.max(0, Math.min(TH_WAIT_MAX_MS,
      Math.max(Number(j.waitMs) || 0, abs ? abs - Date.now() : 0)));
    thSvc.at = Date.now();
    /* The card mirrors this same object, so a stop reached through the ordinary
     * pump has to reach the card too — otherwise the subtitle offers the entry
     * while the diagnostics row still reports its previous verdict. */
    if (changed) thNotifyDiag();
    return st;
  }

  /* One resolved pair: the ticker keeps its rolling last-8 window, the expand
   * task keeps every pair in order. */
  function thPushLine(src, dst) {
    thLines.push({ src: src, dst: dst });
    if (thLines.length > 8) thLines = thLines.slice(-8);
    /* fixed ordinal: the expanded transcript is numbered by arrival, so a late
     * or missing pair is visible as a hole instead of silently renumbering */
    if (thTrigger === 'expand') thTask.push({ src: src, dst: dst, n: thTask.length + 1 });
  }

  function thEnqueue(from, to) {
    if (thMode === 'off') return;
    var src = thBuf.slice(from, to);
    thQueuedFrom = to;
    src = src.replace(/^\s+|\s+$/g, '');
    if (src.length < TH_MIN_CHUNK) return;
    if (thMostlyCjk(src)) { thStats.skipped++; return; }
    var key = thEngine + '|' + thSha(src);
    if (thCache[key]) {
      thStats.cacheHits++;
      thPushLine(src, thCache[key].d);
      if (thVisibleOk()) thRender();
      return;
    }
    thQueue.push({ src: src, key: key, taskId: thTaskId, chunkId: 'c' + (++thChunkSeq) });
    thPump();
  }

  /* Attribution for one outbound request. chunkId is pinned to the queue item,
   * so a retried chunk is recognisably the same text and requestId marks the
   * attempt; only the gateway's `retry` op adds an actionId. */
  function thTaskIds(item) {
    return {
      ownerId: thOwner(), generation: thGeneration(), sessionId: thSession(),
      taskId: (item && item.taskId) || thTaskId,
      chunkId: (item && item.chunkId) || 'c0',
      requestId: 'r' + (++thReqSeq)
    };
  }

  function thArmWait() {
    if (thWaitArmed) return;
    thWaitArmed = true;
    clearTimeout(thRetryTimer);
    var until = thSvc.nextAllowedAt ? thSvc.nextAllowedAt - Date.now() : thSvc.waitMs;
    thRetryTimer = setTimeout(function () {
      thRetryTimer = 0;
      thWaitArmed = false;
      /* The service's window has closed, so this page may ask once more on the
       * service's own budget. Dropping the mirrored wait is what turns "stay
       * quiet until T" back into "one admitted round after T"; leaving it set
       * would re-arm forever and the transcript would never finish. */
      if (thSvc.state === 'waiting' || thSvc.state === 'blocked') thSvcReset();
      thPump();
    }, Math.max(250, until));
  }

  /* One admitted round per service window, owned from post to settlement. The
   * payload no longer keeps a retry budget of its own: `waiting`/`blocked` are
   * obeyed against the service deadline, `busy` is local admission, `exhausted`
   * stops this page until the user acts, and only an answerless socket stays a
   * page-side transport failure. */
  function thPump() {
    if (zpStale() || thMode === 'off') { thStopQueue(); return; }
    if (thBusy || thGaveUp || !thQueue.length) return;
    if (thSvc.state === 'exhausted') return;
    if (thSvc.state === 'waiting' || thSvc.state === 'blocked') { thArmWait(); return; }
    if (!omniMeta || !omniMeta.baseUrl || !omniMeta.token) return; // gateway not known yet
    var item = thQueue.shift();
    var epoch = thEpoch;
    var ids = thTaskIds(item);
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    thBusy = true;
    thStats.requests++;
    thStats.charsIn += item.src.length;
    thInflight = { ctrl: ctrl, item: item, reqId: ids.requestId, taskId: ids.taskId };
    var url = omniMeta.baseUrl + '/api/translate';
    var body = { text: item.src, engine: thEngine, target: 'zh-CN', op: 'submit' };
    for (var k in ids) body[k] = ids[k];
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZPrism-Token': omniMeta.token },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      /* the recovery schedule rides in 202/429/503 bodies as well, so the
       * status line alone can never be the signal the page acts on */
      return r.json().then(function (j) { return j; }, function () { return null; });
    }).then(function (j) {
      if (zpStale() || epoch !== thEpoch || thMode === 'off') return;
      thBusy = false;
      thInflight = null;
      var st = j ? thSvcFrom(j) : 'error';
      if (st === 'result') {
        thFails = 0;
        thSvcReset();
        if (j.skipped) { thStats.skipped++; }
        else {
          thCachePut(item.key, item.src, j.translated);
          thPushLine(item.src, j.translated);
        }
        if (thVisibleOk()) thRender();
        thPump();
        return;
      }
      if (st === 'cancelled') { thStats.cancelled++; thPump(); return; }
      if (st === 'waiting' || st === 'blocked') {
        thStats.waited++;
        thQueue.unshift(item);
        thArmWait();
        if (thVisibleOk()) thRender();
        return;
      }
      if (st === 'busy') {
        thQueue.unshift(item);
        clearTimeout(thRetryTimer);
        thRetryTimer = setTimeout(thPump, TH_BUSY_RETRY_MS);
        return;
      }
      if (st === 'exhausted') {
        // the channel stopped spending; only an explicit user retry continues
        thStats.stopped++;
        thQueue.unshift(item);
        if (thVisibleOk()) thRender();
        return;
      }
      if (st === 'error' && j && j.errorClass === 'input') {
        /* the text's own problem (shape/masking): re-posting it cannot help,
         * and silently dropping it would leave an unmarked hole */
        thStats.fails++;
        thGaps++;
        thSvcReset();
        thLastError = thSanitizeErr(new Error(String(j.error || 'input')), omniMeta && omniMeta.token);
        if (thVisibleOk()) thRender();
        thPump();
        return;
      }
      thTransportFail(item, null, 'HTTP translate');
    }).catch(function (e) {
      if (zpStale() || epoch !== thEpoch || thMode === 'off') return;
      thBusy = false;
      thInflight = null;
      if (e && e.name === 'AbortError') { thStats.cancelled++; thPump(); return; }
      thTransportFail(item, e, null);
    });
  }

  /* No usable service answer: the page keeps its own single retry beat (the
   * budget is the channel's, but a socket that never spoke carries no
   * schedule), and the chunk stays queued so the transcript keeps its order.
   * GLM is the exception: a paid engine with no service-side budget must not
   * loop on a fixed beat forever, so after the cap the queue idles (gaps
   * disclosed) until the next segment or an engine switch resets it. */
  function thTransportFail(item, e, fallbackMsg) {
    thFails++;
    thStats.fails++;
    thSvc.state = 'unreachable';
    thSvc.at = Date.now();
    thSvc.waitMs = TH_LOST_RETRY_MS;
    thSvc.cycleId = null;
    thSvc.roundsLeft = null;
    thSvc.nextAllowedAt = 0;
    thLastError = thSanitizeErr(e || new Error(fallbackMsg || 'translate failed'), omniMeta && omniMeta.token);
    if (item) thQueue.unshift(item);
    if (thEngine === 'glm' && thFails >= TH_FAIL_GIVEUP) {
      thGaps += thQueue.length;
      thQueue = [];
      thWaitArmed = false;
      clearTimeout(thRetryTimer);
      thRetryTimer = 0;
      thGaveUp = true;
      if (thVisibleOk()) thRender();
      return;
    }
    thWaitArmed = false;
    clearTimeout(thRetryTimer);
    thRetryTimer = setTimeout(thPump, TH_LOST_RETRY_MS);
    if (thVisibleOk()) thRender();
  }

  function thBuildSub() {
    var olds = document.querySelectorAll('#zprism-thought-style,#zprism-thought-sub');
    for (var i = 0; i < olds.length; i++) olds[i].remove();
    var st = document.createElement('style');
    st.id = 'zprism-thought-style';
    st.textContent =
      '#zprism-thought-sub{position:fixed;z-index:2147482998;display:none;max-width:72vw;' +
      'padding:6px 10px;font:11px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;' +
      'color:var(--color-foreground,#e5e5e5);background:color-mix(in srgb,var(--color-popover,#161616) 92%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 22%,transparent);' +
      'border-radius:9px;box-shadow:0 6px 20px rgba(0,0,0,.4);backdrop-filter:blur(6px);' +
      'pointer-events:none;user-select:none;-webkit-user-select:none;opacity:0;transition:opacity .25s}' +
      '#zprism-thought-sub.show{opacity:1}' +
      '#zprism-thought-sub .zp-th-orig{color:var(--color-foreground-subtle,#8a9a91);' +
      'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:64vw;margin-bottom:2px}' +
      '#zprism-thought-sub .zp-th-zh{white-space:normal;max-height:5.2em;overflow:hidden;' +
      '-webkit-mask-image:linear-gradient(#000 78%,transparent);mask-image:linear-gradient(#000 78%,transparent)}' +
      '#zprism-thought-sub .zp-th-badge{opacity:.4;font-size:9px;letter-spacing:.08em;margin-right:5px}' +
      /* full-text scrollable state (expand trigger): the same owned overlay
       * grows into a scrollable transcript list — no new top-level node */
      '#zprism-thought-sub.zp-th-expanded{max-width:66vw;max-height:46vh;overflow-y:auto;' +
      'pointer-events:auto;user-select:text;-webkit-user-select:text}' +
      '#zprism-thought-sub.zp-th-expanded .zp-th-zh{max-height:none;overflow:visible;' +
      '-webkit-mask-image:none;mask-image:none}' +
      '#zprism-thought-sub .zp-th-pair + .zp-th-pair{margin-top:6px;padding-top:6px;' +
      'border-top:1px solid var(--color-border,#27272a)}' +
      /* disclosure row for what the transcript knowingly omits — deliberately
       * not a .zp-th-pair, so pair counts stay "one row per chunk" */
      '#zprism-thought-sub .zp-th-gap{margin-bottom:6px;padding-bottom:4px;font-size:10px;' +
      'color:var(--color-foreground-subtle,#8a9a91);opacity:.8;' +
      'border-bottom:1px dashed var(--color-border,#27272a)}' +
      '#zprism-thought-sub .zp-th-psrc{color:var(--color-foreground-subtle,#8a9a91);' +
      'white-space:normal;word-break:break-word}' +
      '#zprism-thought-sub .zp-th-pdst{white-space:normal;word-break:break-word}' +
      /* the recovery entry (T4): the stopped hint IS the control, so it takes
       * pointer events back inside an otherwise click-through overlay. Existing
       * tokens only — no new colour literal. */
      '#zprism-thought-sub .zp-th-retry{appearance:none;-webkit-appearance:none;border:none;padding:0;' +
      'margin-left:5px;font:inherit;color:var(--color-brand,#2dd4bf);background:transparent;' +
      'cursor:pointer;pointer-events:auto;text-decoration:underline dotted;text-underline-offset:2px}' +
      '#zprism-thought-sub .zp-th-retry:hover{opacity:.78}' +
      '#zprism-thought-sub .zp-th-retry:focus-visible{outline:2px solid var(--color-brand,#2dd4bf);' +
      'outline-offset:2px;border-radius:3px}' +
      '#zprism-thought-sub .zp-th-retry.zp-th-busy{cursor:default;opacity:.65}' +
      '#zprism-thought-sub .zp-th-note{margin-left:6px;opacity:.75;font-style:italic}' +
      '#zprism-thought-sub .zp-th-pending{opacity:.55;font-style:italic}';
    document.documentElement.appendChild(st);
    var sub = document.createElement('div');
    sub.id = 'zprism-thought-sub';
    sub.setAttribute('data-zprism-owned', '1');
    sub.innerHTML = '<div class="zp-th-orig"></div><div class="zp-th-zh"></div>';
    /* One delegated listener serves every repaint of both subtitle forms. The
     * entry is a real <button>, so Enter/Space arrive as a click and keyboard
     * users need no separate key handler; the host never sees the event. */
    sub.addEventListener('click', function (e) {
      var hit = e.target && e.target.closest ? e.target.closest('.zp-th-retry') : null;
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      thRetryTask();
    });
    document.documentElement.appendChild(sub);
    return sub;
  }

  function thTickerRow() {
    var st = document.querySelector('[data-reasoning-streaming-text]');
    if (!st || !st.isConnected) return null;
    var row = st.closest('[data-slot="collapsible-trigger"]') || st.closest('[data-slot="collapsible"]') || st;
    var r = row.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return { el: row, rect: r, ticker: String(st.textContent || '') };
  }

  function thPlace(sub, row) {
    var x = Math.max(8, Math.min(row.rect.left, window.innerWidth - (sub.offsetWidth || 260) - 8));
    var y = row.rect.bottom + 6;
    var h = sub.offsetHeight || 40;
    if (y + h > window.innerHeight - 8) y = Math.max(8, row.rect.top - h - 6);
    sub.style.left = Math.round(x) + 'px';
    sub.style.top = Math.round(y) + 'px';
  }

  /* Late pump responses and cache hits must not resurrect a hidden subtitle:
   * renders from the async paths are gated on the live-visibility state
   * (active segment, mode on, not language-skipped). expand mode shows
   * nothing during the sample-only stream phase — visibility starts only
   * once the segment's expansion has fired (full-text list), and it stays
   * renderable after the segment ends (late-expand window) until the next
   * segment or a mode/trigger switch retires it. */
  function thVisibleOk() {
    if (thMode === 'off' || thSkip) return false;
    if (thTrigger === 'expand') return thExpanded;
    return thActive;
  }

  /* Trigger-axis hot switch. stream→expand stops the streaming translation
   * tail: queued-but-unposted chunks are dropped AND the consume pointer is
   * rewound by exactly their length, so the expand drain re-includes that
   * raw text (no lost span; completed in-flight requests stay done and
   * cached). expand→stream retires the full-text list and falls back to the
   * live subtitle path on the next tick. */
  function thSetTrigger(t) {
    if (t !== 'stream' && t !== 'expand') return thTrigger;
    if (t === thTrigger) return thTrigger;
    if (t === 'expand') {
      var back = 0;
      for (var i = 0; i < thQueue.length; i++) back += thQueue[i].src.length;
      if (back > 0 && back <= thQueuedFrom) thQueuedFrom -= back;
      thQueue = [];
      // Carry the ticker window into the task list on the first expansion of a
      // segment; later flips already have their own accumulated task.
      if (!thTask.length) thTask = thLines.slice();
    } else {
      var sub = document.getElementById('zprism-thought-sub');
      thExpanded = false;
      if (sub) sub.classList.remove('zp-th-expanded');
      thHide();
    }
    thTrigger = t;
    thSavePrefs();
    return thTrigger;
  }

  /* The engine IS the channel: its budget, its in-flight round and its armed
   * wait all belong to the engine that opened them. A switch therefore tears the
   * round down and drops the mirrored service state, otherwise an MT answer (or
   * an MT "exhausted") lands on the GLM channel. The text itself stays queued —
   * it still needs translating, just by somebody else. */
  function thSetEngine(e) {
    if (e !== 'mt' && e !== 'glm') return thEngine;
    if (e === thEngine) return thEngine;
    thEngine = e;
    /* Reclaim the round the old channel owns — socket, wait timer and mirrored
     * budget — but keep every chunk that still needs translating. Clearing the
     * queue here would silently delete reasoning text. */
    var lost = thInflight && thInflight.item;
    thEpoch++;
    thAbortInflight();
    if (lost) thQueue.unshift(lost);
    thBusy = false;
    thWaitArmed = false;
    clearTimeout(thRetryTimer);
    thRetryTimer = 0;
    thSvcReset();
    thFails = 0;
    thGaveUp = false;
    thSavePrefs();
    thPump();
    return thEngine;
  }

  /* One wording source for both forms, driven only by the service mirror.
   * "未取得全文" is a capture gap a retry cannot fix; "尚未译完" is the
   * channel's. The stopped budget is NOT a sentence here: it renders as the
   * recovery entry itself, so the hint and the action are one control. */
  function thStatusText() {
    if (thSvc.state === 'exhausted') return '';
    var hint = thChannelHint(thSvc.state);
    return hint ? '(' + hint + ')' : '';
  }

  /* What the transcript knowingly does not contain. */
  function thGapNote() {
    var n = [];
    if (thHeadDropped > 0) n.push('前 ' + thHeadDropped + ' 字超出窗口');
    if (thGaps > 0) n.push('中段 ' + thGaps + ' 处未译');
    if (!n.length) return '';
    return '<div class="zp-th-gap">' + n.join(' · ') + '</div>';
  }

  function thRender() {
    if (thTrigger === 'expand' && thExpanded) { thRenderFull(); return; }
    var sub = document.getElementById('zprism-thought-sub');
    if (!sub) return;
    sub.classList.remove('zp-th-expanded'); // mutual exclusion with the full-text form
    var zh = thLines.map(function (l) { return l.dst; }).join(' ');
    var stopped = thSvc.state === 'exhausted';
    var note = thStatusText();
    if (note) zh += (zh ? ' ' : '') + note;
    /* a stopped channel never reads as "still working": no ellipsis, no
     * transport fallback under the recovery entry */
    else if (!stopped && (thBusy || thQueue.length)) zh += ' …';
    else if (!stopped && thFails > 0 && !zh) zh = '(' + uiT('thHintLost') + ')';
    var orig = sub.querySelector('.zp-th-orig');
    var zhEl = sub.querySelector('.zp-th-zh');
    var badge = thEngine === 'glm' ? 'GLM' : 'MT';
    var origText = thMode === 'bilingual' ? thCurTicker.slice(-160) : '';
    /* Identical paint means identical nodes. Rebuilding the caption every tick
     * threw away keyboard focus (the recovery entry could never be activated)
     * and churned DOM for text that had not changed. The language is an input
     * here, so a pack switch repaints instead of stranding the old wording. */
    var tsig = thMode + '|' + badge + '|' + zh + '|' + origText + '|' + uiLang +
      '|' + (stopped ? 's' : '') + '|' + (thRetryBusy ? 'b' : '') + '|' + thRetryNote;
    if (thMode === 'bilingual') orig.style.display = '';
    else orig.style.display = 'none';
    sub.style.display = 'block';
    sub.classList.add('show');
    if (zhEl._zpPaintSig === 't|' + tsig) return;
    zhEl._zpPaintSig = 't|' + tsig;
    if (thMode === 'bilingual') {
      orig.textContent = origText;
      zhEl.innerHTML = '<span class="zp-th-badge">' + badge + '</span>';
      zhEl.appendChild(document.createTextNode(zh));
    } else {
      zhEl.innerHTML = '<span class="zp-th-badge">' + badge + '</span>';
      zhEl.appendChild(document.createTextNode(zh));
    }
    if (stopped) thMountRetryEntry(zhEl);
  }

  function thHide() {
    var sub = document.getElementById('zprism-thought-sub');
    if (!sub) return;
    sub.classList.remove('show');
    clearTimeout(thFadeTimer);
    thFadeTimer = setTimeout(function () {
      var s2 = document.getElementById('zprism-thought-sub');
      if (s2 && !s2.classList.contains('show')) s2.style.display = 'none';
    }, 300);
  }

  function thSegmentStart() {
    thBuf = '';
    thQueuedFrom = 0;
    thLines = [];
    thTask = [];
    thStopQueue();
    thFails = 0;
    thGaveUp = false;
    /* a new segment is a new task: it may ask the channel once more (the
     * service answers it without spending anything while a budget is closed) */
    thTaskId = 't' + (++thTaskSeq);
    thChunkSeq = 0;
    thHeadDropped = 0;
    thGaps = 0;
    thSvcReset();
    thWaitArmed = false;
    thSkip = false;
    thCurTicker = '';
    thLastGrowAt = 0;
    thStats.segments++;
    clearTimeout(thFadeTimer);
    /* expand trigger state is per-segment: fold/unfold of the same block
     * never re-translates, but a fresh segment starts the cycle over (the
     * full-text list retires — form class included — until the new block
     * is expanded) */
    thExpanded = false;
    if (thTrigger === 'expand') {
      var thSub = document.getElementById('zprism-thought-sub');
      if (thSub) thSub.classList.remove('zp-th-expanded');
      thHide();
    }
  }

  function thoughtTick() {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    var row = thTickerRow();
    if (!row) {
      if (thActive) {
        // segment ended. stream: flush the remainder + fade the subtitle.
        // expand: no tail flush — the raw buffer stays un-translated until
        // the block is actually expanded, and an open full-text list keeps
        // showing while the late-expand window lasts.
        thActive = false;
        if (thMode !== 'off' && thTrigger !== 'expand') {
          var end = thCut(true);
          if (end > thQueuedFrom) thEnqueue(thQueuedFrom, end);
        }
        if (!(thTrigger === 'expand' && thExpanded)) thHide();
      }
      /* late-expand window: the raw buffer survives until the next segment
       * starts, so an expansion seconds after the segment ended (block
       * remount / fold open) still drains the buffer. One presence check
       * per tick — tick polling over a MutationObserver is by design
       * (≤350ms detection latency accepted). */
      if (thTrigger === 'expand' && thMode !== 'off' && !thSkip && !thExpanded && thBuf.length &&
          document.querySelector('[data-testid="chat-reasoning-content"]')) {
        thExpandTrigger();
      }
      return;
    }
    if (!thActive) {
      thActive = true;
      thSegmentStart();
    }
    if (thMode === 'off') return;
    var grew = row.ticker && row.ticker !== thCurTicker;
    thCurTicker = row.ticker;
    if (grew) {
      thAppendTicker(row.ticker);
      // long CJK stretch → whole segment needs no translation
      if (!thSkip && thBuf.length > 200 && thMostlyCjk(thBuf.slice(-400))) {
        thSkip = true;
        thQueue = [];
        thStats.skipped++;
        thHide();
      }
    }
    if (thTrigger === 'expand') {
      /* sample-only phase: zero translate scheduling, zero ticker subtitle.
       * The same presence check gates the once-per-segment auto trigger. */
      if (!thSkip && !thExpanded && thBuf.length &&
          document.querySelector('[data-testid="chat-reasoning-content"]')) {
        thExpandTrigger();
      }
      if (thExpanded && (thLines.length || thQueue.length || thBusy)) thRender();
      return;
    }
    /* flush scheduling runs EVERY tick (not only on growth): once the ticker
     * freezes the `grew` branch goes quiet and the remainder would sit
     * unflushed until segment end — the idle flush must stay reachable */
    if (!thSkip && thBuf.length > thQueuedFrom) {
      var idle = Date.now() - thLastGrowAt > TH_IDLE_FLUSH_MS;
      var to = thCut(false);
      if (to > thQueuedFrom && (idle || to - thQueuedFrom >= Math.min(TH_CHUNK_CHARS, 160))) {
        thEnqueue(thQueuedFrom, to);
      }
    }
    if (thSkip) return;
    var sub = document.getElementById('zprism-thought-sub') || thBuildSub();
    thPlace(sub, row);
    if (thLines.length || thQueue.length || thBusy) thRender();
  }

  function thoughtBuild() {
    thBuildSub();
    zpAddInterval(thoughtTick, TH_TICK_MS, { pauseWhenHidden: true });
    var thInitTimer = setTimeout(function () {
      if (!zpStale() && !document.hidden) thoughtTick();
    }, 500);
    zpAddDisposer(function () {
      clearTimeout(thInitTimer);
      clearTimeout(thFadeTimer);
      thStopQueue();
    });
  }

  /* ---- task operations (T3): what this window owns right now ------------- */

  function thTaskState() {
    var chars = 0;
    for (var i = 0; i < thQueue.length; i++) chars += thQueue[i].src.length;
    return {
      owner: thOwner(), generation: thGeneration(), sessionId: thSession(), taskId: thTaskId,
      chunks: thChunkSeq, queued: thQueue.length, queuedChars: chars,
      inflight: thInflight ? {
        taskId: thInflight.taskId, reqId: thInflight.reqId,
        chunkId: thInflight.item ? thInflight.item.chunkId : null
      } : null,
      service: {
        state: thSvc.state, cycleId: thSvc.cycleId, roundsLeft: thSvc.roundsLeft,
        waitMs: thSvc.waitMs, nextAllowedAt: thSvc.nextAllowedAt,
        errorClass: thSvc.errorClass, at: thSvc.at
      },
      headDropped: thHeadDropped, gaps: thGaps,
      pairs: thTask.length || thLines.length,
      canRetry: thSvc.state === 'exhausted' && !!thSvc.cycleId && thQueue.length > 0,
      /* the very view object the subtitle renders, so the diagnostics card can
       * never invent a second vocabulary for one channel state (T4) */
      retry: thRetryView(),
      lastError: thLastError
    };
  }

  /* Retires THIS window's task and nothing else: the gateway scopes the abort by
   * owner/session/task, so another window's round keeps running to its end. */
  function thCancelTask() {
    /* cancelling retires the task identity: any late answer — a submit round or
     * a manual retry — must never write back into the rebuilt queue */
    thEpoch++;
    var aborted = thAbortInflight();
    var live = aborted || thBusy || thQueue.length > 0;
    thGaps += thQueue.length;
    thQueue = [];
    thBusy = false;
    thWaitArmed = false;
    clearTimeout(thRetryTimer);
    thRetryTimer = 0;
    thSvcReset();
    var m = omniMeta;
    /* A page that never started a round has nothing to retire: staying silent
     * keeps "opt-in means zero outbound" true instead of pinging the gateway on
     * every session switch. */
    if (!live || !m || !m.baseUrl || !m.token) return { sent: false, aborted: aborted };
    var body = { op: 'cancel', engine: thEngine };
    var ids = thTaskIds(null);
    for (var k in ids) body[k] = ids[k];
    fetch(m.baseUrl + '/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZPrism-Token': m.token },
      body: JSON.stringify(body)
    }).then(function () {}, function () {});
    return { sent: true, aborted: aborted };
  }

  /* The only page action that may open a new cycle: it answers the exact cycle
   * this window was shown, carries a fresh action id, and translates the queued
   * chunk rather than any test text. Like a submit it registers an abortable
   * round and gates its writeback on generation/mode — a retry answered after a
   * session switch, an engine switch or a stop belongs to a dead task and must
   * neither touch the DOM nor consume the new queue head. */
  function thRetryNow() {
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) {
      return Promise.resolve({ ok: false, status: 'error', errorClass: 'network', error: 'gateway-unreachable' });
    }
    if (thSvc.state !== 'exhausted' || !thSvc.cycleId) {
      return Promise.resolve({ ok: false, status: 'error', errorClass: 'stale', cycleId: thSvc.cycleId });
    }
    var item = thQueue[0];
    if (!item) return Promise.resolve({ ok: false, status: 'error', errorClass: 'input', error: 'nothing queued' });
    thStats.retries++;
    var epoch = thEpoch;
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    thRetryCtrl = ctrl;
    var ids = thTaskIds(item);
    var body = {
      text: item.src, engine: thEngine, target: 'zh-CN', op: 'retry',
      expectedCycleId: thSvc.cycleId, actionId: 'a' + (++thActionSeq)
    };
    for (var k in ids) body[k] = ids[k];
    return fetch(m.baseUrl + '/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZPrism-Token': m.token },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      return r.json().then(function (j) { return j; }, function () { return null; });
    }).then(function (j) {
      thRetryCtrl = null;
      if (zpStale() || epoch !== thEpoch || thMode === 'off') return { ok: false, status: 'cancelled' };
      var st = j ? thSvcFrom(j) : 'error';
      if (st === 'result') {
        /* the head must still be the chunk this retry was sent for: a stop or
         * switch that rebuilt the queue must not lose its first item to a
         * late answer's shift */
        if (thQueue[0] === item) thQueue.shift();
        thFails = 0;
        thGaveUp = false;
        thSvcReset();
        if (!j.skipped) {
          thCachePut(item.key, item.src, j.translated);
          thPushLine(item.src, j.translated);
        }
        if (thVisibleOk()) thRender();
        thPump();
      } else if (st === 'waiting' || st === 'blocked') {
        thStats.waited++;
        thArmWait();
      } else if (st === 'exhausted') {
        thStats.stopped++;
      }
      thNotifyDiag();
      return j || { ok: false, status: 'error', errorClass: 'network' };
    }, function (e) {
      thRetryCtrl = null;
      if (zpStale() || epoch !== thEpoch || thMode === 'off') return { ok: false, status: 'cancelled' };
      thLastError = thSanitizeErr(e, m.token);
      return { ok: false, status: 'error', errorClass: 'network' };
    });
  }

  /* A session switch retires the task outright: the stream that produced this
   * queue is gone, so its socket, its pending rounds and its service mirror all
   * go with it, and no late answer may write DOM for the previous session. */
  function thRetireSession() {
    thCancelTask();
    thStopQueue();
    thBuf = '';
    thQueuedFrom = 0;
    thLines = [];
    thTask = [];
    thCurTicker = '';
    thLastGrowAt = 0;
    thExpanded = false;
    thActive = false;
    thFails = 0;
    thGaveUp = false;
    thSvcReset();
    thWaitArmed = false;
    thTaskId = 't' + (++thTaskSeq);
    thChunkSeq = 0;
    thHeadDropped = 0;
    thGaps = 0;
    var sub = document.getElementById('zprism-thought-sub');
    if (sub) sub.classList.remove('zp-th-expanded');
    thHide();
  }

  function thCycleMode() {
    var order = ['bilingual', 'immersive', 'off'];
    thMode = order[(order.indexOf(thMode) + 1) % order.length];
    thSavePrefs();
    if (thMode === 'off') { thStopQueue(); thHide(); }
    return thMode;
  }
  function thCycleEngine() {
    return thSetEngine(thEngine === 'mt' ? 'glm' : 'mt');
  }
  function thSettingsApiGet() {
    return { mode: thMode, engine: thEngine, trigger: thTrigger };
  }

  /* On-demand channel health probe (GET {omniMeta.baseUrl}/health with
   * X-ZPrism-Token header, mirroring 09-session.js). Never runs on a timer;
   * called when the settings diagnostics sub-card expands or on manual re-probe.
   * Result shape: { ok, state: 'ok'|'auth'|'unreachable'|'disabled', version,
   * rtt, status, error, at }. Token is never returned or embedded in errors. */
  function thNotifyDiag() {
    if (zpStale()) return;
    if (typeof spSyncThoughtDiag === 'function') {
      var card = document.getElementById('zprism-settings-card');
      if (card && card.isConnected) spSyncThoughtDiag(card);
      /* one /health round serves every surface that reads it: the capability
       * check (19g) repaints from the same answer instead of probing again */
      if (typeof mdSyncDom === 'function') mdSyncDom();
    }
  }

  function thProbe() {
    var seq = ++thProbeSeq;
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) {
      var offRes = {
        ok: false, state: 'disabled', version: null,
        rtt: null, status: null, error: 'gateway-disabled', at: Date.now()
      };
      thProbePending = false;
      thProbeLast = offRes;
      thNotifyDiag();
      return Promise.resolve(Object.assign({}, offRes));
    }
    var tok = m.token;
    var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    thProbePending = true;
    thNotifyDiag();
    var finish = function (res) {
      if (!zpStale() && seq === thProbeSeq) {
        thProbePending = false;
        thProbeLast = res;
        thNotifyDiag();
      }
      return Object.assign({}, res);
    };
    var elapsed = function () {
      var now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      return Math.max(0, Math.round(now - t0));
    };
    try {
      return fetch(m.baseUrl + '/health', {
        headers: { 'X-ZPrism-Token': tok },
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(3000) : undefined,
      }).then(function (r) {
        var rtt = elapsed();
        if (r.status === 401 || r.status === 403) {
          return finish({
            ok: false, state: 'auth', version: null,
            rtt: rtt, status: r.status, error: 'HTTP ' + r.status, at: Date.now()
          });
        }
        if (!r.ok) {
          return finish({
            ok: false, state: 'unreachable', version: null,
            rtt: rtt, status: r.status, error: 'HTTP ' + r.status, at: Date.now()
          });
        }
        return r.json().then(function (j) {
          if (j && j.ok) {
            /* the daemon's next-to-inject build, carried on the SAME /health round:
             * it is a claim about a different build, never the running version */
            var b = (j.build && typeof j.build === 'object') ? j.build : null;
            return finish({
              ok: true, state: 'ok',
              version: j.version != null ? String(j.version) : '',
              build: b ? {
                prism: b.prism != null ? String(b.prism) : '',
                boot: b.boot != null ? String(b.boot) : '',
                sandbox: b.sandbox != null ? String(b.sandbox) : '',
                sandboxBoot: b.sandboxBoot != null ? String(b.sandboxBoot) : '',
              } : null,
              rtt: rtt, status: r.status, error: '', at: Date.now()
            });
          }
          return finish({
            ok: false, state: 'unreachable', version: null,
            rtt: rtt, status: r.status,
            error: thSanitizeErr(j && j.error || 'bad-health', tok), at: Date.now()
          });
        }, function (je) {
          return finish({
            ok: false, state: 'unreachable', version: null,
            rtt: rtt, status: r.status, error: thSanitizeErr(je, tok), at: Date.now()
          });
        });
      }).catch(function (e) {
        return finish({
          ok: false, state: 'unreachable', version: null,
          rtt: elapsed(), status: null, error: thSanitizeErr(e, tok), at: Date.now()
        });
      });
    } catch (e) {
      return Promise.resolve(finish({
        ok: false, state: 'unreachable', version: null,
        rtt: elapsed(), status: null, error: thSanitizeErr(e, tok), at: Date.now()
      }));
    }
  }

  function thProbeState() {
    return {
      pending: thProbePending,
      result: thProbeLast ? Object.assign({}, thProbeLast) : null
    };
  }


  /* ---- expand-mode renderer: drain/adopt/full-list ----------------------
   * Split out of 12-thought.js for the 1200-line module ratchet. Owns the
   * expand trigger axis: the one-shot drain through the sentence chunker,
   * the containment-checked full-text adoption (吸收计划 §4.6), the
   * scrollable full-text overlay render and its anchor placement. All
   * state (thBuf, thQueuedFrom, thHeadDropped, thExpanded, thTask) and the
   * constants stay in 12-thought.js — this file is functions only. */
  /* ---- expand trigger: sample-only buffer → on-demand full translation -- */

  /* Drain the whole unconsumed buffer through cap-bounded sentence slicing.
   * thCut() alone can't be reused for a bulk drain: its scan window only
   * bounds a terminator-LESS stretch, so sentence-dense text cuts straight
   * through to the buffer end — fine for the live stream where the 350ms
   * cadence bounds each chunk naturally, but a one-shot drain would post
   * the whole 64KB tail as a single giant request. Here every chunk is
   * TH_CHUNK_CHARS..2×TH_CHUNK_CHARS: cut at the first terminator past the
   * cap, hard-cap when a terminator-less stretch runs long. Terminator set
   * mirrors thCut exactly. */
  function thExpandDrain() {
    var guard = 0;
    while (thQueuedFrom < thBuf.length && guard++ < 8192) {
      var to = thQueuedFrom + TH_CHUNK_CHARS;
      if (to >= thBuf.length) {
        to = thBuf.length;
      } else {
        var found = 0;
        var hardEnd = Math.min(thBuf.length, to + TH_CHUNK_CHARS);
        for (var i = to; i < hardEnd; i++) {
          var ch = thBuf[i];
          if (ch === '.' || ch === '!' || ch === '?' || ch === ';' || ch === '\n' ||
              ch === '。' || ch === '!' || ch === '?' || ch === ';') { found = i + 1; break; }
        }
        if (found > 0) to = found;
      }
      thEnqueue(thQueuedFrom, to);
    }
  }

  /* Fires ONCE per segment: on the full-text container mounting (or via
   * thought.flushExpand() in tests). Fold + re-expand never re-translates;
   * thSegmentStart resets the flag for the next segment. */
  function thExpandTrigger() {
    if (thMode === 'off' || thExpanded) return;
    thExpanded = true;
    thExpandAdopt();
    thExpandDrain();
    if (thVisibleOk()) thRender(); // routes to the full-text list
  }

  /* 吸收计划 §4.6: on expansion the host's own full-text container is the
   * preferred source; the sampled tail buffer is only the fallback. Adoption
   * is containment-checked (the container must actually contain the tail we
   * saw — a different render would fabricate text), works while the stream
   * kept growing past the sample, and is capped with the cap disclosed
   * through the head-drop counter. */
  function thExpandAdopt() {
    var el = document.querySelector('[data-testid="chat-reasoning-content"]');
    var full = el && el.isConnected ? String(el.textContent || '') : '';
    if (!full || full.length <= thBuf.length) return;
    var at = thBuf ? full.indexOf(thBuf) : 0;
    if (thBuf && at < 0) return;
    if (full.length > TH_EXPAND_ADOPT_MAX) {
      thHeadDropped += full.length - TH_EXPAND_ADOPT_MAX;
      full = full.slice(full.length - TH_EXPAND_ADOPT_MAX);
      at = thBuf ? full.indexOf(thBuf) : 0; // the sampled tail survives the cap by construction
    }
    /* the consumed offset rides the buffer: the tail we adopt from carries the
     * same text at a shifted position, so the drain continues after it */
    thQueuedFrom = thBuf ? at + thQueuedFrom : 0;
    thBuf = full;
  }

  /* Full-text scrollable render (expand mode): the owned overlay lists every
   * translated pair — bilingual = src + dst per pair, immersive = dst only
   * (same semantics as the ticker form). Content rebuilds only when the
   * signature drifts; the pending tail mirrors thBusy/thQueue like the '…'
   * in the ticker form. */
  function thRenderFull() {
    var sub = document.getElementById('zprism-thought-sub') || thBuildSub();
    var orig = sub.querySelector('.zp-th-orig');
    var zhEl = sub.querySelector('.zp-th-zh');
    var badge = thEngine === 'glm' ? 'GLM' : 'MT';
    orig.style.display = 'none';
    sub.classList.add('zp-th-expanded');
    var pend = thBusy || thQueue.length > 0;
    var sig = thMode + '|' + badge + '|' + thTask.length + '|' + (pend ? 'p' : 'i') +
      '|' + thSvc.state + '|' + thHeadDropped + '|' + thGaps + '|' + uiLang +
      /* the entry changes shape without any pair changing: in-flight label and
       * the outcome sentence are part of the signature */
      '|' + (thRetryBusy ? 'b' : '') + '|' + thRetryNote;
    for (var i = 0; i < thTask.length; i++) {
      sig += '|' + thTask[i].dst;
    }
    /* one paint slot, form-prefixed: the ticker and the full-text list share the
     * same .zp-th-zh node, so a form switch must repaint exactly once */
    sig = 'f|' + sig;
    if (zhEl._zpPaintSig !== sig) {
      zhEl._zpPaintSig = sig;
      var h = '<span class="zp-th-badge">' + badge + '</span>';
      var parts = [thGapNote()];
      for (var q = 0; q < thTask.length; q++) {
        var l = thTask[q];
        parts.push('<div class="zp-th-pair">' +
          (thMode === 'bilingual' ? '<div class="zp-th-psrc">' + wbEsc(String(l.src || '')) + '</div>' : '') +
          '<div class="zp-th-pdst">' + wbEsc(String(l.dst || '')) + '</div></div>');
      }
      var note = thStatusText();
      var stopHtml = thRetryHtml();
      if (!note && !stopHtml && pend) note = '…';
      if (!note && !stopHtml && !thTask.length) {
        note = (thBuf.length || thHeadDropped) ? '(尚未译完)' : '(未取得全文)';
      }
      if (note) parts.push('<div class="zp-th-pending">' + note + '</div>');
      /* a stopped round gets its own row where the hint text IS the action, so
       * the transcript never reads "…" over a channel that already gave up */
      if (stopHtml) parts.push('<div class="zp-th-pending">' + stopHtml + '</div>');
      h += parts.join('');
      zhEl.innerHTML = h;
    }
    thExpandPlace(sub);
    sub.style.display = 'block';
    sub.classList.add('show');
  }

  /* Anchor: the ticker row while it lives, else the expanded full-text
   * container, else keep the last fixed position (late expand after the
   * block unmounted). */
  function thExpandPlace(sub) {
    var r = null;
    var row = thTickerRow();
    if (row) r = row.rect;
    else {
      var el = document.querySelector('[data-testid="chat-reasoning-content"]');
      if (el && el.isConnected) r = el.getBoundingClientRect();
    }
    if (!r || (!r.width && !r.height)) return;
    var x = Math.max(8, Math.min(r.left, window.innerWidth - (sub.offsetWidth || 320) - 8));
    var y = r.bottom + 6;
    var h = Math.min(sub.offsetHeight || 120, Math.round(window.innerHeight * 0.46));
    if (y + h > window.innerHeight - 8) y = Math.max(8, r.top - h - 6);
    sub.style.left = Math.round(x) + 'px';
    sub.style.top = Math.round(y) + 'px';
  }

  /* ---- one recovery action, two entries (T4) ----------------------------
   * The exhausted subtitle hint and the diagnostics-card pill are the same
   * control seen from two surfaces, so both call thRetryTask(): one shared
   * in-flight promise (two clicks post a single op:'retry'), the cycleId this
   * window was shown (thRetryNow refuses anything else), and only queued
   * reasoning text — never a probe string. thRetryNote is the sentence the last
   * attempt left behind; any new service state supersedes it, so at most one
   * channel sentence is ever visible. Split out of 12-thought.js for the
   * 1200-line module ratchet. */
  var thRetryBusy = false;
  var thRetryInflight = null;
  var thRetryNote = '';

  /* the one wording source for a channel state, quoted verbatim by the subtitle
   * and by the diagnostics card so the two can never drift apart */
  function thChannelHint(st) {
    if (st === 'exhausted') return uiT('thHintStop');
    if (st === 'waiting' || st === 'blocked') return uiT('thHintWait');
    if (st === 'unreachable') return uiT('thHintLost');
    return '';
  }

  /* what the gateway's answer means in the user's language */
  function thRetryNoteKey(r) {
    if (!r) return 'thRetryFail';
    if (r.status === 'result') return '';
    if (r.status === 'waiting' || r.status === 'blocked') return 'thRetryWait';
    if (r.status === 'exhausted') return 'thRetryStop';
    if (r.errorClass === 'cooldown') return 'thRetryWait';
    if (r.errorClass === 'input') return 'thRetryNone';
    if (r.errorClass === 'stale' || r.errorClass === 'cancelled') return 'thRetryStale';
    return 'thRetryFail';
  }

  function thRetryView() {
    var stopped = thSvc.state === 'exhausted';
    return {
      stopped: stopped,
      /* whether a click can actually put text on the wire */
      canRetry: stopped && !!thSvc.cycleId && thQueue.length > 0,
      busy: thRetryBusy,
      label: thRetryBusy ? uiT('thHintRetrying') : uiT('thHintStop'),
      note: thRetryNote ? uiT(thRetryNote) : '',
      tip: uiT('thDiagRetryTip')
    };
  }

  /* innerHTML form for the expanded transcript: every string is a localised
   * constant, escaped exactly like the pairs around it. */
  function thRetryHtml() {
    var v = thRetryView();
    if (!v.stopped) return '';
    var h = '<button type="button" class="zp-th-retry' + (v.busy ? ' zp-th-busy' : '') + '"' +
      ' title="' + wbEsc(v.tip) + '"' + (v.busy ? ' aria-disabled="true"' : '') + '>' +
      wbEsc(v.label) + '</button>';
    if (v.note) h += '<span class="zp-th-note">' + wbEsc(v.note) + '</span>';
    return h;
  }

  /* DOM form for the ticker row, which inserts its text as text nodes. */
  function thMountRetryEntry(host) {
    var v = thRetryView();
    if (!v.stopped || !host) return;
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'zp-th-retry' + (v.busy ? ' zp-th-busy' : '');
    b.title = v.tip;
    if (v.busy) b.setAttribute('aria-disabled', 'true');
    b.textContent = v.label;
    host.appendChild(b);
    if (v.note) {
      var n = document.createElement('span');
      n.className = 'zp-th-note';
      n.textContent = v.note;
      host.appendChild(n);
    }
  }

  /* Both surfaces repaint from one call, and neither polls: the subtitle only if
   * it is on screen, the card only if it is mounted (thNotifyDiag guards). */
  function thPaintRecovery() {
    if (zpStale()) return;
    if (thVisibleOk()) thRender();
    thNotifyDiag();
  }

  /* setUiLang() re-syncs every surface that holds localised text; the caption is
   * one of them now that the stopped hint IS a control. Without this the entry
   * keeps the previous pack's wording until the next chunk arrives. */
  function thLangRepaint() {
    if (zpStale()) return;
    if (thVisibleOk()) thRender();
    thNotifyDiag();
  }

  function thRetryTask() {
    /* the shared promise, not a second request: a double click, or the card pill
     * and the subtitle hint racing each other, is still one round for one cycle */
    if (thRetryInflight) return thRetryInflight;
    /* Nothing stopped this channel, so there is no cycle to answer. Refuse here,
     * not through the gateway path: a recovery sentence written over a healthy
     * transcript would be its own false state, and the entries are not even
     * rendered in this case. */
    if (thSvc.state !== 'exhausted') {
      return Promise.resolve({ ok: false, status: 'error', errorClass: 'stale', cycleId: thSvc.cycleId });
    }
    /* a stop with no cycle to answer, or a queue a trigger switch just dropped,
     * is refused inside thRetryNow before anything leaves the page */
    thRetryBusy = true;
    thRetryNote = '';
    thPaintRecovery();
    var settle = function (r) {
      thRetryInflight = null;
      thRetryBusy = false;
      thRetryNote = thRetryNoteKey(r);
      thPaintRecovery();
      return r;
    };
    var p = thRetryNow().then(settle, function () {
      return settle({ ok: false, status: 'error', errorClass: 'network' });
    });
    thRetryInflight = p;
    return p;
  }
  /* ---- model selector peak/off-peak rate badges (v0.10.1 / v0.16+) ----- */
  /* Pure local time calculation (zero network requests). Injects compact
   * reference pills onto Coding Plan GLM rows inside
   * [data-testid="composer-model-panel"] using --color-* semantic tokens.
   * Supports both 2026-07-30+ credit plans (CREDIT_LIMIT: compact in/out
   * points per 10K tokens, peak 1× / off-peak 0.5×) and legacy V1/V2 plans
   * (quota multipliers, peak:off-peak = 3:1). */
  var PEAK_FLASH_PROMO = { start: '2026-11-24', end: '2026-12-24', factor: 0.5 };
  var PEAK_DEFAULT_SCHEDULE = {
    timeZone: 'Asia/Shanghai',
    weekdays: [1, 2, 3, 4, 5],
    startHour: 14,
    endHour: 18
  };
  var PEAK_DEFAULT_CREDITS_OFFPEAK = 0.5;
  var PEAK_DEFAULT_CREDITS = {
    'GLM-5.4': { input: 4.6, cached: 1.1, output: 16 },
    'GLM-5.3': { input: 6.9, cached: 1.7, output: 24 },
    'GLM-5.3-Flash': { input: 2.3, cached: 0.56, output: 8, promo: PEAK_FLASH_PROMO }
  };
  var PEAK_DEFAULT_LEGACY = {
    'GLM-5.4': { peak: 2.0, offPeak: 0.67 },
    'GLM-5.3': { peak: 3.0, offPeak: 1.0 },
    'GLM-5.3-Flash': { peak: 1.2, offPeak: 0.4, promo: PEAK_FLASH_PROMO }
  };
  var PEAK_WD_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

  function peakClonePromo(p) {
    if (!p || typeof p !== 'object') return null;
    var start = typeof p.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.start) ? p.start : null;
    var end = typeof p.end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.end) ? p.end : null;
    var factor = Number(p.factor);
    if (!start || !end || !isFinite(factor) || factor <= 0) return null;
    return { start: start, end: end, factor: factor };
  }

  function peakCloneCredit(v) {
    var out = { input: v.input, output: v.output };
    if (v.cached != null) out.cached = v.cached;
    if (v.offPeakFactor != null) out.offPeakFactor = v.offPeakFactor;
    if (v.promo) out.promo = peakClonePromo(v.promo);
    return out;
  }

  function peakCloneLegacy(v) {
    var out = { peak: v.peak, offPeak: v.offPeak };
    if (v.promo) out.promo = peakClonePromo(v.promo);
    return out;
  }

  function peakParseEntry(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    var promo = peakClonePromo(v.promo);
    var inp = Number(v.input), out = Number(v.output);
    if (isFinite(inp) && inp > 0 && isFinite(out) && out > 0) {
      var c = { kind: 'credits', input: inp, output: out };
      var cached = Number(v.cached);
      if (v.cached != null && isFinite(cached) && cached >= 0) c.cached = cached;
      var opf = Number(v.offPeakFactor);
      if (v.offPeakFactor != null && isFinite(opf) && opf > 0) c.offPeakFactor = opf;
      if (promo) c.promo = promo;
      return c;
    }
    var pk = Number(v.peak), op = Number(v.offPeak);
    if (isFinite(pk) && pk > 0 && isFinite(op) && op > 0) {
      var l = { kind: 'legacy', peak: pk, offPeak: op };
      if (promo) l.promo = promo;
      return l;
    }
    return null;
  }

  function peakRound(n, dec) {
    return Number(Number(n).toFixed(dec == null ? 4 : dec));
  }

  function peakFmtPt(n, maxDec) {
    var d = maxDec == null ? 2 : maxDec;
    var pow = Math.pow(10, d);
    return String(Math.round((Number(n) + 1e-12) * pow) / pow);
  }

  function peakFmtDateShort(ymd) {
    if (!ymd || typeof ymd !== 'string') return '';
    var p = ymd.split('-');
    return p.length === 3 ? (Number(p[1]) + '.' + Number(p[2])) : ymd;
  }

  function peakMatchModel(lowerModel, lowerPrefix) {
    if (lowerModel.indexOf(lowerPrefix) !== 0) return false;
    var rest = lowerModel.slice(lowerPrefix.length);
    return rest === '' || /^(\s|\[|\(|:|@|-\d{4,})/.test(rest);
  }

  function peakProviderEligible(provider) {
    if (!provider) return true;
    // the rate tables describe the paid Coding Plan (and its off-peak idle
    // tier); the start plan is a free grant with no peak/off-peak rate
    return /(?:coding|offpeak[-_]?idle)[-_]?plan/i.test(provider);
  }

  function peakNormalizeRules(override) {
    var isPreNorm = Boolean(override && typeof override === 'object' && override.__normalized === true);
    var mode = 'auto';
    var creditsOffPeakFactor = PEAK_DEFAULT_CREDITS_OFFPEAK;
    var schedule = {
      timeZone: PEAK_DEFAULT_SCHEDULE.timeZone,
      weekdays: PEAK_DEFAULT_SCHEDULE.weekdays.slice(),
      startHour: PEAK_DEFAULT_SCHEDULE.startHour,
      endHour: PEAK_DEFAULT_SCHEDULE.endHour
    };
    var credits = {};
    var legacy = {};
    var overrides = {};
    if (!isPreNorm) {
      for (var ck in PEAK_DEFAULT_CREDITS) {
        if (Object.prototype.hasOwnProperty.call(PEAK_DEFAULT_CREDITS, ck)) {
          credits[ck] = peakCloneCredit(PEAK_DEFAULT_CREDITS[ck]);
        }
      }
      for (var lk in PEAK_DEFAULT_LEGACY) {
        if (Object.prototype.hasOwnProperty.call(PEAK_DEFAULT_LEGACY, lk)) {
          legacy[lk] = peakCloneLegacy(PEAK_DEFAULT_LEGACY[lk]);
        }
      }
    }
    if (override && typeof override === 'object' && !Array.isArray(override)) {
      var hasStruct = Boolean(
        isPreNorm || override.schedule || override.models || override.credits || override.legacy ||
        override.overrides || override.mode != null || override.creditsOffPeakFactor != null
      );
      if (override.mode === 'auto' || override.mode === 'credits' || override.mode === 'legacy') {
        mode = override.mode;
      }
      var opf = Number(override.creditsOffPeakFactor);
      if (override.creditsOffPeakFactor != null && isFinite(opf) && opf > 0) {
        creditsOffPeakFactor = opf;
      }
      if (override.schedule && typeof override.schedule === 'object') {
        var s = override.schedule;
        if (typeof s.timeZone === 'string' && s.timeZone.trim()) schedule.timeZone = s.timeZone.trim();
        if (Array.isArray(s.weekdays)) {
          var wds = [];
          for (var wi = 0; wi < s.weekdays.length; wi++) {
            var wd = Number(s.weekdays[wi]);
            if (isFinite(wd) && Math.floor(wd) === wd && wd >= 0 && wd <= 6) wds.push(wd);
          }
          if (wds.length) schedule.weekdays = wds;
        }
        if (isFinite(s.startHour) && Math.floor(s.startHour) === s.startHour && s.startHour >= 0 && s.startHour <= 24) {
          schedule.startHour = s.startHour;
        }
        if (isFinite(s.endHour) && Math.floor(s.endHour) === s.endHour && s.endHour >= 0 && s.endHour <= 24) {
          schedule.endHour = s.endHour;
        }
      }
      if (override.credits && typeof override.credits === 'object' && !Array.isArray(override.credits)) {
        for (var k1 in override.credits) {
          if (!Object.prototype.hasOwnProperty.call(override.credits, k1)) continue;
          if (override.credits[k1] === null) { delete credits[k1]; continue; }
          var p1 = peakParseEntry(override.credits[k1]);
          if (p1 && p1.kind === 'credits') credits[k1] = peakCloneCredit(p1);
        }
      }
      if (override.legacy && typeof override.legacy === 'object' && !Array.isArray(override.legacy)) {
        for (var k2 in override.legacy) {
          if (!Object.prototype.hasOwnProperty.call(override.legacy, k2)) continue;
          if (override.legacy[k2] === null) { delete legacy[k2]; continue; }
          var p2 = peakParseEntry(override.legacy[k2]);
          if (p2 && p2.kind === 'legacy') legacy[k2] = peakCloneLegacy(p2);
        }
      }
      if (override.overrides && typeof override.overrides === 'object' && !Array.isArray(override.overrides)) {
        for (var k3 in override.overrides) {
          if (!Object.prototype.hasOwnProperty.call(override.overrides, k3)) continue;
          if (override.overrides[k3] === null) { delete overrides[k3]; continue; }
          var p3 = peakParseEntry(override.overrides[k3]);
          if (p3) overrides[k3] = p3;
        }
      }
      var src = hasStruct ? override.models : override;
      if (src && typeof src === 'object' && !Array.isArray(src)) {
        for (var k in src) {
          if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
          var v = src[k];
          if (v === null) {
            delete credits[k];
            delete legacy[k];
            delete overrides[k];
            continue;
          }
          var parsed = peakParseEntry(v);
          if (!parsed) continue;
          if (parsed.kind === 'credits') {
            credits[k] = peakCloneCredit(parsed);
            overrides[k] = parsed;
          } else {
            legacy[k] = peakCloneLegacy(parsed);
            overrides[k] = parsed;
          }
        }
      }
    }
    return {
      __normalized: true,
      mode: mode,
      schedule: schedule,
      creditsOffPeakFactor: creditsOffPeakFactor,
      credits: credits,
      legacy: legacy,
      overrides: overrides
    };
  }

  var peakCfg = {
    enabled: true,
    rules: peakNormalizeRules(null),
    limitType: null,
    nowOverride: null
  };
  var peakRaf = 0;

  function peakEffectiveMode() {
    var m = peakCfg.rules.mode || 'auto';
    if (m === 'credits' || m === 'legacy') return m;
    var lt = typeof peakCfg.limitType === 'string' ? peakCfg.limitType.trim().toUpperCase() : '';
    if (!lt || lt === 'CREDIT_LIMIT') return 'credits';
    return 'legacy';
  }

  function peakIsPeakTime(tsMs, sched) {
    var s = sched || peakCfg.rules.schedule;
    var tz = s.timeZone || PEAK_DEFAULT_SCHEDULE.timeZone;
    var dtf;
    try {
      dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
        weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
    } catch (e) {
      tz = PEAK_DEFAULT_SCHEDULE.timeZone;
      dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
        weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
    }
    var parts = {};
    var list = dtf.formatToParts(new Date(tsMs));
    for (var i = 0; i < list.length; i++) parts[list[i].type] = list[i].value;
    var wd = PEAK_WD_MAP[parts.weekday];
    if (wd == null) wd = 0;
    var hour = Number(parts.hour) % 24;
    var minute = Number(parts.minute) || 0;
    var dateKey = parts.year + '-' + parts.month + '-' + parts.day;
    var inDay = s.weekdays.indexOf(wd) >= 0;
    var inWin = s.startHour < s.endHour
      ? (hour >= s.startHour && hour < s.endHour)
      : (hour >= s.startHour || hour < s.endHour);
    return { isPeak: inDay && inWin, weekday: wd, hour: hour, minute: minute, dateKey: dateKey, timeZone: tz };
  }

  function peakResolve(modelId, tsMs) {
    var raw = String(modelId || '').trim();
    if (!raw) return null;
    var lower = raw.toLowerCase();
    var billingMode = peakEffectiveMode();
    var base = billingMode === 'legacy' ? peakCfg.rules.legacy : peakCfg.rules.credits;
    var table = {};
    for (var bk in base) {
      if (Object.prototype.hasOwnProperty.call(base, bk)) {
        var copy = billingMode === 'legacy' ? peakCloneLegacy(base[bk]) : peakCloneCredit(base[bk]);
        copy.kind = billingMode;
        table[bk] = copy;
      }
    }
    var ov = peakCfg.rules.overrides || {};
    for (var ok in ov) {
      if (Object.prototype.hasOwnProperty.call(ov, ok)) table[ok] = ov[ok];
    }
    var keys = Object.keys(table).sort(function (a, b) { return b.length - a.length; });
    for (var i = 0; i < keys.length; i++) {
      var prefix = keys[i];
      if (!peakMatchModel(lower, prefix.toLowerCase())) continue;
      var now = tsMs != null ? tsMs : (peakCfg.nowOverride != null ? peakCfg.nowOverride : Date.now());
      var tm = peakIsPeakTime(now, peakCfg.rules.schedule);
      var rates = table[prefix];
      var promo = rates.promo && tm.dateKey >= rates.promo.start && tm.dateKey <= rates.promo.end
        ? rates.promo
        : null;
      var promoFactor = promo ? promo.factor : 1;
      if (rates.kind === 'credits') {
        var offFactor = rates.offPeakFactor != null ? rates.offPeakFactor : peakCfg.rules.creditsOffPeakFactor;
        var periodFactor = tm.isPeak ? 1 : offFactor;
        var scale = periodFactor * promoFactor;
        var peakCredits = {
          input: peakRound(rates.input * promoFactor),
          cached: rates.cached != null ? peakRound(rates.cached * promoFactor) : null,
          output: peakRound(rates.output * promoFactor)
        };
        var offPeakCredits = {
          input: peakRound(rates.input * offFactor * promoFactor),
          cached: rates.cached != null ? peakRound(rates.cached * offFactor * promoFactor) : null,
          output: peakRound(rates.output * offFactor * promoFactor)
        };
        var effCredits = {
          input: peakRound(rates.input * scale),
          cached: rates.cached != null ? peakRound(rates.cached * scale) : null,
          output: peakRound(rates.output * scale)
        };
        return {
          modelPrefix: prefix,
          billingMode: 'credits',
          multiplier: periodFactor,
          periodFactor: periodFactor,
          offPeakFactor: offFactor,
          credits: effCredits,
          peakCredits: peakCredits,
          offPeakCredits: offPeakCredits,
          promoActive: Boolean(promo),
          promo: promo,
          label: peakFmtPt(effCredits.input, 2) + '/' + peakFmtPt(effCredits.output, 2),
          isPeak: tm.isPeak,
          periodLabel: tm.isPeak ? '高峰' : '非高峰',
          timeZone: tm.timeZone,
          startHour: peakCfg.rules.schedule.startHour,
          endHour: peakCfg.rules.schedule.endHour
        };
      }
      var mult = peakRound((tm.isPeak ? rates.peak : rates.offPeak) * promoFactor);
      return {
        modelPrefix: prefix,
        billingMode: 'legacy',
        multiplier: mult,
        promoActive: Boolean(promo),
        promo: promo,
        label: mult.toFixed(2) + '×',
        isPeak: tm.isPeak,
        periodLabel: tm.isPeak ? '高峰' : '非高峰',
        timeZone: tm.timeZone,
        startHour: peakCfg.rules.schedule.startHour,
        endHour: peakCfg.rules.schedule.endHour
      };
    }
    return null;
  }

  function peakFormatTooltip(info) {
    var win = '工作日 ' + peakPad2(info.startHour) + ':00-' + peakPad2(info.endHour) + ':00 ' + info.timeZone;
    var promoTxt = '';
    if (info.promoActive && info.promo) {
      var pct = Math.round(info.promo.factor * 10);
      promoTxt = ' · 含 ' + peakFmtDateShort(info.promo.start) + '-' + peakFmtDateShort(info.promo.end) +
        ' 限时' + (pct === 5 ? '5折' : (peakFmtPt(info.promo.factor, 2) + '×'));
    }
    if (info.billingMode === 'credits' && info.credits) {
      var cur = info.credits;
      var alt = info.isPeak ? info.offPeakCredits : info.peakCredits;
      var curFac = peakFmtPt(info.periodFactor, 2) + '×';
      var altLab = info.isPeak ? ('非高峰 ' + peakFmtPt(info.offPeakFactor != null ? info.offPeakFactor : peakCfg.rules.creditsOffPeakFactor, 2) + '×') : '高峰 1×';
      var curDetail = '输入 ' + peakFmtPt(cur.input, 3) +
        (cur.cached != null ? ' · 缓存 ' + peakFmtPt(cur.cached, 3) : '') +
        ' · 输出 ' + peakFmtPt(cur.output, 3);
      var altDetail = peakFmtPt(alt.input, 3) +
        (alt.cached != null ? ' / ' + peakFmtPt(alt.cached, 3) : '') +
        ' / ' + peakFmtPt(alt.output, 3);
      return '参考消耗（' + info.periodLabel + ' ' + curFac + ' · 积分/万tok' + promoTxt + '）：' +
        curDetail + '｜' + altLab + '：' + altDetail + '（' + win + '）';
    }
    return '参考倍率（历史套餐 · ' + (info.isPeak ? '高峰时段' : '非高峰时段') + promoTxt + ' · ' + win + '）';
  }

  function peakExtractOption(el) {
    var tid = el.getAttribute('data-testid') || '';
    var pfx = 'chat-model-select-item-';
    if (tid.indexOf(pfx) === 0) {
      var rest = tid.slice(pfx.length);
      var segs = rest.split(':');
      var tail = segs[segs.length - 1] || '';
      try { tail = decodeURIComponent(tail); } catch (e) {}
      var provider = '';
      if (segs.length >= 2) {
        provider = segs.slice(0, -1).join(':');
        try { provider = decodeURIComponent(provider); } catch (e) {}
      }
      if (tail) return { modelId: tail.trim(), provider: provider.trim() };
    }
    var firstSpan = el.querySelector('span');
    var txt = firstSpan ? firstSpan.textContent : el.textContent;
    return { modelId: String(txt || '').replace(/\s+/g, ' ').trim(), provider: '' };
  }

  function peakClear() {
    document.querySelectorAll('[data-zprism-peak]').forEach(function (el) { el.remove(); });
  }

  function peakPad2(n) { return n < 10 ? '0' + n : String(n); }

  function peakStale() {
    var api = window.__zprism;
    return zpStale() || !api || api.version !== PRISM_VERSION;
  }

  function peakScan() {
    if (peakStale()) return 0;
    if (!peakCfg.enabled) {
      peakClear();
      return 0;
    }
    var panel = document.querySelector(EFF_PANEL);
    if (!panel) return 0;
    var rows = panel.querySelectorAll('[role="option"][data-testid^="chat-model-select-item-"]');
    var count = 0;
    var now = peakCfg.nowOverride != null ? peakCfg.nowOverride : Date.now();
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var opt = peakExtractOption(row);
      var existing = row.querySelector('[data-zprism-peak]');
      var info = peakProviderEligible(opt.provider) ? peakResolve(opt.modelId, now) : null;
      if (!info) {
        if (existing) existing.remove();
        continue;
      }
      var period = info.isPeak ? 'peak' : 'offpeak';
      var tip = peakFormatTooltip(info);
      if (existing) {
        if (existing.textContent !== info.label) existing.textContent = info.label;
        if (existing.getAttribute('data-zp-period') !== period) existing.setAttribute('data-zp-period', period);
        if (existing.title !== tip) existing.title = tip;
      } else {
        var badge = document.createElement('span');
        badge.className = 'zp-peak-badge';
        badge.setAttribute('data-zprism-peak', '1');
        badge.setAttribute('data-zprism-owned', '1');
        badge.setAttribute('data-zp-period', period);
        badge.title = tip;
        badge.textContent = info.label;
        var last = row.lastElementChild;
        if (last && last.tagName && last.tagName.toLowerCase() === 'svg') {
          row.insertBefore(badge, last);
        } else {
          row.appendChild(badge);
        }
      }
      count++;
    }
    return count;
  }

  function peakScheduleScan() {
    if (peakStale() || peakRaf) return;
    peakRaf = requestAnimationFrame(function () {
      peakRaf = 0;
      peakScan();
    });
  }

  function peakSetLimitType(lt) {
    var next = (typeof lt === 'string' && lt.trim()) ? lt.trim() : null;
    if (peakCfg.limitType === next) return;
    peakCfg.limitType = next;
    if (peakCfg.enabled && document.querySelector(EFF_PANEL)) peakScan();
  }

  function peakConfigure(patch) {
    if (patch && typeof patch === 'object') {
      if ('enabled' in patch) peakCfg.enabled = Boolean(patch.enabled);
      if ('rules' in patch) peakCfg.rules = peakNormalizeRules(patch.rules);
      if ('mode' in patch && (patch.mode === 'auto' || patch.mode === 'credits' || patch.mode === 'legacy')) {
        peakCfg.rules.mode = patch.mode;
      }
      if ('limitType' in patch) {
        peakCfg.limitType = (typeof patch.limitType === 'string' && patch.limitType.trim()) ? patch.limitType.trim() : null;
      }
      if ('nowMs' in patch) peakCfg.nowOverride = (patch.nowMs == null ? null : Number(patch.nowMs));
    }
    if (!peakCfg.enabled) peakClear();
    else peakScan();
    return peakState();
  }

  function peakState() {
    var now = peakCfg.nowOverride != null ? peakCfg.nowOverride : Date.now();
    var tm = peakIsPeakTime(now, peakCfg.rules.schedule);
    return {
      enabled: peakCfg.enabled,
      isPeak: tm.isPeak,
      periodLabel: tm.isPeak ? '高峰' : '非高峰',
      effectiveMode: peakEffectiveMode(),
      limitType: peakCfg.limitType,
      activeBadges: document.querySelectorAll('[data-zprism-peak]').length,
      rules: peakCfg.rules
    };
  }

  function peakBuild() {
    var style = document.getElementById('zprism-peak-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'zprism-peak-style';
      style.textContent =
        '.zp-peak-badge{display:inline-flex;align-items:center;flex:none;margin-left:auto;' +
        'padding:1px 6px;border-radius:999px;font:600 10px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;' +
        'font-variant-numeric:tabular-nums;letter-spacing:.02em;white-space:nowrap;pointer-events:auto}' +
        '.zp-peak-badge[data-zp-period="offpeak"]{color:var(--color-brand);' +
        'background:color-mix(in srgb,var(--color-brand) 14%,transparent);' +
        'border:1px solid color-mix(in srgb,var(--color-brand) 30%,transparent)}' +
        '.zp-peak-badge[data-zp-period="peak"]{color:var(--color-warning-surface-foreground,var(--color-warning));' +
        'background:var(--color-warning-surface,color-mix(in srgb,var(--color-warning) 16%,transparent));' +
        'border:1px solid color-mix(in srgb,var(--color-warning) 34%,transparent)}';
      document.documentElement.appendChild(style);
    }
    if (document.body) {
      var peakObs = new MutationObserver(function () {
        if (peakStale()) return;
        if (document.querySelector(EFF_PANEL)) peakScheduleScan();
      });
      peakObs.observe(document.body, { childList: true, subtree: true });
      zpAddObserver(peakObs);
    }
    zpAddInterval(function () {
      if (peakStale()) return;
      if (peakCfg.enabled && document.querySelector(EFF_PANEL)) peakScan();
    }, 30000, { pauseWhenHidden: true });
    zpAddDisposer(function () {
      if (peakRaf) { cancelAnimationFrame(peakRaf); peakRaf = 0; }
    });
    peakScan();
  }


  /* ---- Phase C: custom.css hot-reload (v0.15.0) ---------------------- */
  var customCssRev = -1;
  var customCssEnabled = false;
  var customCssContent = '';
  function getCustomCssState() {
    var el = document.getElementById('zprism-custom-css');
    return {
      revision: customCssRev,
      enabled: customCssEnabled,
      mounted: Boolean(el && el.isConnected),
      length: customCssContent.length
    };
  }
  function setCustomCss(payload) {
    if (!payload || typeof payload !== 'object') return getCustomCssState();
    var rev = typeof payload.revision === 'number' && isFinite(payload.revision) ? payload.revision : null;
    if (rev !== null && rev < customCssRev) {
      return getCustomCssState();
    }
    var enabled = Boolean(payload.enabled);
    var css = typeof payload.css === 'string' ? payload.css : '';
    if (rev !== null && rev === customCssRev && enabled === customCssEnabled && css === customCssContent) {
      var curEl = document.getElementById('zprism-custom-css');
      var curParent = document.head || document.documentElement;
      if (!enabled || !css) {
        if (!curEl) return getCustomCssState();
      } else if (curEl && curEl.textContent === css && (!curParent || curParent.lastElementChild === curEl)) {
        return getCustomCssState();
      }
    }
    if (rev !== null) customCssRev = rev;
    customCssEnabled = enabled;
    customCssContent = css;
    var existing = document.getElementById('zprism-custom-css');
    if (!enabled || !css) {
      if (existing) existing.remove();
      if (typeof zpBeamRefresh === 'function') zpBeamRefresh();
      if (typeof zpRimRefresh === 'function') zpRimRefresh();
      return getCustomCssState();
    }
    var style = existing || document.createElement('style');
    style.id = 'zprism-custom-css';
    if (style.textContent !== css) style.textContent = css;
    var parent = document.head || document.documentElement;
    if (parent && (style.parentNode !== parent || parent.lastElementChild !== style)) {
      parent.appendChild(style);
    }
    if (typeof zpBeamRefresh === 'function') zpBeamRefresh();
    if (typeof zpRimRefresh === 'function') zpRimRefresh();
    return getCustomCssState();
  }

  /* ---- Phase C: composer draft guard (v0.15.0) ----------------------- */
  var draftTimer = 0;
  var draftInputEl = null;
  var draftInputObs = null;
  var draftHandledSids = Object.create(null);

  function draftReadMap() {
    var out = {};
    try {
      var raw = localStorage.getItem(LS_DRAFT_KEY);
      if (!raw) return out;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return out;
      var now = Date.now();
      var pruned = false;
      for (var k in parsed) {
        if (!Object.prototype.hasOwnProperty.call(parsed, k)) continue;
        var rec = parsed[k];
        if (!rec || typeof rec.text !== 'string' || !rec.text || (now - Number(rec.at || 0)) > DRAFT_TTL_MS) {
          pruned = true;
          continue;
        }
        out[k] = rec;
      }
      if (pruned) draftWriteMap(out);
    } catch (e) {}
    return out;
  }
  function draftWriteMap(map) {
    try {
      var keys = Object.keys(map || {});
      if (!keys.length) localStorage.removeItem(LS_DRAFT_KEY);
      else localStorage.setItem(LS_DRAFT_KEY, JSON.stringify(map));
    } catch (e) {}
  }
  function draftReadInputText(el) {
    if (!el) return '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      return String(el.value || '');
    }
    var tc = String(el.textContent || '').replace(/\u200b/g, '');
    if (!tc.trim()) return '';
    var it = typeof el.innerText === 'string' ? el.innerText.replace(/\u200b/g, '') : tc;
    var val = it.replace(/\n+$/, '');
    return val || tc;
  }
  function draftWriteInputText(el, text) {
    if (!el || !text) return false;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      try {
        var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        var desc = Object.getOwnPropertyDescriptor(proto, 'value');
        if (desc && typeof desc.set === 'function') desc.set.call(el, text);
        else el.value = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (e) {
        el.value = text;
      }
      return Boolean(draftReadInputText(el));
    }
    try {
      if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
        var dt = new DataTransfer();
        dt.setData('text/plain', text);
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      }
    } catch (e) {}
    if (!draftReadInputText(el)) {
      try {
        if (typeof el.focus === 'function') el.focus({ preventScroll: true });
        var sel = window.getSelection && window.getSelection();
        if (sel && document.createRange) {
          var range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        if (typeof document.execCommand === 'function') {
          document.execCommand('insertText', false, text);
        }
      } catch (e) {}
    }
    if (!draftReadInputText(el)) {
      el.textContent = text;
      try {
        el.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: text, bubbles: true }));
      } catch (e) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    return Boolean(draftReadInputText(el));
  }
  function draftClearSid(sid) {
    var key = sid || 'draft';
    var map = draftReadMap();
    if (Object.prototype.hasOwnProperty.call(map, key)) {
      delete map[key];
      draftWriteMap(map);
    }
  }
  function draftFlushNow() {
    if (draftTimer) { clearTimeout(draftTimer); draftTimer = 0; }
    var el = document.querySelector('[data-testid="v4-composer-input"]');
    if (!el) return false;
    var sid = zpReadSessionId() || 'draft';
    var txt = draftReadInputText(el);
    if (!txt || !txt.trim()) {
      draftClearSid(sid);
      return false;
    }
    draftHandledSids[sid] = true;
    var map = draftReadMap();
    map[sid] = { text: txt, at: Date.now(), doc: DOC_BOOT_ID };
    draftWriteMap(map);
    return true;
  }
  function draftOnInputChange() {
    if (zpStale()) return;
    var el = document.querySelector('[data-testid="v4-composer-input"]');
    if (!el) return;
    var sid = zpReadSessionId() || 'draft';
    var txt = draftReadInputText(el);
    draftHandledSids[sid] = true;
    if (!txt || !txt.trim()) {
      if (draftTimer) { clearTimeout(draftTimer); draftTimer = 0; }
      draftClearSid(sid);
      return;
    }
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      draftTimer = 0;
      if (!zpStale()) draftFlushNow();
    }, 300);
  }
  function draftCheckRestore() {
    if (zpStale()) return false;
    var el = document.querySelector('[data-testid="v4-composer-input"]');
    if (!el) return false;
    var sid = zpReadSessionId() || 'draft';
    var cur = draftReadInputText(el);
    if (cur && cur.trim()) {
      draftHandledSids[sid] = true;
      var liveMap = draftReadMap();
      if (liveMap[sid] && liveMap[sid].doc !== DOC_BOOT_ID) {
        delete liveMap[sid];
        draftWriteMap(liveMap);
      }
      return false;
    }
    if (draftHandledSids[sid]) return false;
    var map = draftReadMap();
    var rec = map[sid];
    if (!rec || !rec.text || rec.doc === DOC_BOOT_ID) {
      return false;
    }
    draftHandledSids[sid] = true;
    var restored = draftWriteInputText(el, rec.text);
    delete map[sid];
    draftWriteMap(map);
    return restored;
  }
  function draftBindInputObserver() {
    var el = document.querySelector('[data-testid="v4-composer-input"]');
    if (el === draftInputEl) return;
    if (draftInputObs) { try { draftInputObs.disconnect(); } catch (e) {} draftInputObs = null; }
    draftInputEl = el;
    if (el && typeof MutationObserver === 'function') {
      draftInputObs = new MutationObserver(function () {
        if (zpStale()) return;
        draftOnInputChange();
      });
      try {
        draftInputObs.observe(el, { childList: true, characterData: true, subtree: true });
      } catch (e) {}
    }
    if (el) draftCheckRestore();
  }
  function draftBuild() {
    zpDraftCheckRestore = draftCheckRestore;
    zpAddListener(document, 'input', function (e) {
      var t = e.target;
      if (t && t.closest && t.closest('[data-testid="v4-composer-input"]')) draftOnInputChange();
    }, true);
    zpAddListener(document, 'keyup', function (e) {
      var t = e.target;
      if (t && t.closest && t.closest('[data-testid="v4-composer-input"]')) draftOnInputChange();
    }, true);
    zpAddListener(document, 'compositionend', function (e) {
      var t = e.target;
      if (t && t.closest && t.closest('[data-testid="v4-composer-input"]')) draftOnInputChange();
    }, true);
    zpAddListener(window, 'pagehide', function () {
      if (draftTimer) draftFlushNow();
    });
    zpAddListener(window, 'beforeunload', function () {
      if (draftTimer) draftFlushNow();
    });
    zpAddDisposer(function () {
      if (draftTimer) { clearTimeout(draftTimer); draftTimer = 0; }
      if (draftInputObs) { try { draftInputObs.disconnect(); } catch (e) {} draftInputObs = null; }
      draftInputEl = null;
    });
    draftBindInputObserver();
    draftCheckRestore();
  }

  /* ---- Phase C: working-state + unread title (N) + composer beam ----- */
  var TITLE_PREFIX_RE = /^\(\d+\)\s+/;
  var unreadEnabled = true;
  var unreadCount = 0;
  var titleLock = false;
  var titleLastWritten = null;
  var titleObs = null;
  var workActive = false;
  var workLastSid = null;
  var workTimer = 0;
  var workObs = null;

  function zpIsAgentWorking() {
    if (document.querySelector('[data-testid="v4-stop"]')) return true;
    if (document.querySelector('[data-reasoning-streaming-text]')) return true;
    if (document.querySelector('[data-testid^="v4-turn-navigator-item"][data-running="true"]')) return true;
    return false;
  }

  function unreadStripTitle(t) {
    return String(t || '').replace(TITLE_PREFIX_RE, '');
  }
  function unreadApplyTitle() {
    if (titleLock) return;
    titleLock = true;
    try {
      var cur = String(document.title || '');
      var base = unreadStripTitle(cur);
      var want = (unreadEnabled && unreadCount > 0) ? ('(' + unreadCount + ') ' + base) : base;
      titleLastWritten = want;
      if (cur !== want) document.title = want;
    } finally {
      titleLock = false;
    }
  }
  function unreadClear() {
    if (unreadCount === 0 && !TITLE_PREFIX_RE.test(document.title || '')) return 0;
    unreadCount = 0;
    unreadApplyTitle();
    return 0;
  }
  function unreadConfigure(patch) {
    if (patch && typeof patch.enabled === 'boolean') {
      unreadEnabled = patch.enabled;
      if (!unreadEnabled) unreadClear();
      else unreadApplyTitle();
    }
    return { enabled: unreadEnabled, count: unreadCount, title: document.title };
  }
  function unreadBuild() {
    if (typeof MutationObserver === 'function' && document.head) {
      titleObs = new MutationObserver(function () {
        if (zpStale() || titleLock) return;
        var cur = String(document.title || '');
        if (cur === titleLastWritten) { titleLastWritten = null; return; }
        titleLastWritten = null;
        if (!unreadEnabled || unreadCount <= 0) return;
        if (document.hasFocus && document.hasFocus()) { unreadClear(); return; }
        var prefix = '(' + unreadCount + ') ';
        if (cur.indexOf(prefix) !== 0) unreadApplyTitle();
      });
      try {
        titleObs.observe(document.head, { childList: true, subtree: true, characterData: true });
        zpAddObserver(titleObs);
      } catch (e) {}
    }
    zpAddDisposer(function () {
      unreadCount = 0;
      titleLock = false;
      try {
        if (TITLE_PREFIX_RE.test(document.title || '')) {
          document.title = unreadStripTitle(document.title);
        }
      } catch (e) {}
    });
  }

  /* ---- ComposerWorkingBeam (WebGL2 rounded-rect SDF + SVG fallback) --- */
  var BEAM_PAD = 4;
  var beamEl = null;
  var beamSvgRect = null;
  var beamGl = null;
  var beamRo = null;
  var beamObsTarget = null;
  var beamRaf = 0;
  var beamThrottleTimer = 0;
  var beamLastTs = 0;
  var beamClock = 0;
  var beamFade = 0;
  var beamActive = false;
  var beamDraws = 0;
  var beamRect = null; // { left, top, width, height, radius, exp }
  var beamAppliedRect = null; // last rect written to DOM/SVG
  var beamPlaceDirty = true;
  var beamLastPlacedAt = 0;
  var beamLastOpacity = '';
  var beamLastCssExpr = '';
  var beamColorCanvas = null;
  var beamRgb = [0.176, 0.831, 0.749];
  var beamCssExpr = 'var(--color-brand)';

  var BEAM_VERT = [
    '#version 300 es',
    'in vec2 a_pos;',
    'out vec2 v_uv;',
    'void main() {',
    '  v_uv = a_pos * 0.5 + 0.5;',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}'
  ].join('\n');
  var BEAM_FRAG = [
    '#version 300 es',
    'precision highp float;',
    'in vec2 v_uv;',
    'out vec4 outColor;',
    'uniform vec2 u_size;',
    'uniform float u_pad;',
    'uniform float u_rad;',
    'uniform float u_exp;',
    'uniform float u_time;',
    'uniform float u_alpha;',
    'uniform vec3 u_color;',
    'float sdRoundBox(vec2 p, vec2 b, float r, float e) {',
    '  vec2 q = abs(p) - b + vec2(r);',
    '  vec2 a = max(q, vec2(0.0));',
    '  float dOut = 0.0;',
    '  if (a.x > 0.0 && a.y > 0.0 && abs(e - 2.0) > 0.05) {',
    '    float m = max(a.x, a.y);',
    '    vec2 n = a / m;',
    '    dOut = m * pow(pow(n.x, e) + pow(n.y, e), 1.0 / e);',
    '  } else {',
    '    dOut = length(a);',
    '  }',
    '  return dOut + min(max(q.x, q.y), 0.0) - r;',
    '}',
    'void main() {',
    '  vec2 px = vec2(v_uv.x, 1.0 - v_uv.y) * u_size;',
    '  vec2 center = u_size * 0.5;',
    '  vec2 halfBox = max(vec2(1.0), center - vec2(u_pad));',
    '  float rad = clamp(u_rad, 0.0, min(halfBox.x, halfBox.y));',
    '  float d = sdRoundBox(px - center, halfBox, rad, u_exp);',
    '  float rim = exp(-abs(d) * 1.45) * smoothstep(-1.4, 0.05, d);',
    '  float halo = exp(-max(d, 0.0) * 0.48) * smoothstep(-0.6, 0.5, d) * 0.42;',
    '  float ang = atan(px.y - center.y, px.x - center.x);',
    '  float w1 = 0.5 + 0.5 * cos(ang - u_time * 2.4);',
    '  float w2 = 0.5 + 0.5 * cos(ang * 2.0 + u_time * 1.4);',
    '  float beam = 0.30 + 0.50 * pow(w1, 3.0) + 0.22 * pow(w2, 2.0);',
    '  vec3 col = mix(u_color, vec3(1.0), 0.34 * pow(w1, 5.0));',
    '  float a = clamp((rim * 0.88 + halo) * beam * u_alpha, 0.0, 1.0);',
    '  if (a <= 0.002) { outColor = vec4(0.0); return; }',
    '  outColor = vec4(col, a);',
    '}'
  ].join('\n');

  function beamParseCssColor(raw) {
    var s = String(raw || '').trim();
    if (!s) return null;
    var m6 = /^#([0-9a-f]{6})$/i.exec(s);
    if (m6) {
      var n6 = parseInt(m6[1], 16);
      return [((n6 >> 16) & 255) / 255, ((n6 >> 8) & 255) / 255, (n6 & 255) / 255];
    }
    var m8 = /^#([0-9a-f]{8})$/i.exec(s);
    if (m8) {
      var n8 = parseInt(m8[1], 16);
      return [((n8 >> 24) & 255) / 255, ((n8 >> 16) & 255) / 255, ((n8 >> 8) & 255) / 255];
    }
    var m3 = /^#([0-9a-f]{3})$/i.exec(s);
    if (m3) {
      var c = m3[1];
      return [parseInt(c[0] + c[0], 16) / 255, parseInt(c[1] + c[1], 16) / 255, parseInt(c[2] + c[2], 16) / 255];
    }
    var mr = /^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)/i.exec(s);
    if (mr) {
      return [Math.min(1, Number(mr[1]) / 255), Math.min(1, Number(mr[2]) / 255), Math.min(1, Number(mr[3]) / 255)];
    }
    try {
      var cv = beamColorCanvas || (beamColorCanvas = document.createElement('canvas'));
      cv.width = 1; cv.height = 1;
      var ctx = cv.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = 'black';
        ctx.fillStyle = s;
        var norm = String(ctx.fillStyle || '');
        var m2 = /^#([0-9a-f]{6})$/i.exec(norm);
        if (m2) {
          var v2 = parseInt(m2[1], 16);
          return [((v2 >> 16) & 255) / 255, ((v2 >> 8) & 255) / 255, (v2 & 255) / 255];
        }
        ctx.fillRect(0, 0, 1, 1);
        var px = ctx.getImageData(0, 0, 1, 1).data;
        if (px && px[3] > 0) return [px[0] / 255, px[1] / 255, px[2] / 255];
      }
    } catch (e) {}
    return null;
  }
  function beamQuotaPct() {
    var q = __zpApi && __zpApi.data && __zpApi.data.quota;
    if (!q) return 0;
    var p5 = (zpQuotaUsable(q.fiveHour) && q.fiveHour.limit > 0) ? (q.fiveHour.used / q.fiveHour.limit) * 100 : 0;
    var pw = (zpQuotaUsable(q.weekly) && q.weekly.limit > 0) ? (q.weekly.used / q.weekly.limit) * 100 : 0;
    return Math.max(p5, pw);
  }
  function beamSampleColor() {
    var vars = ['--color-brand'];
    var cssExpr = 'var(--color-brand)';
    var fb = hostIsDark() ? [0.176, 0.831, 0.749] : [0.051, 0.580, 0.533];
    if (beamMode === 'quota') {
      var pct = beamQuotaPct();
      if (pct > 80) {
        vars = ['--color-danger', '--color-destructive'];
        cssExpr = 'var(--color-danger, var(--color-destructive))';
        fb = [0.937, 0.267, 0.267];
      } else if (pct > 50) {
        vars = ['--color-warning'];
        cssExpr = 'var(--color-warning)';
        fb = [0.961, 0.620, 0.043];
      }
    }
    var rgb = null;
    try {
      var cs = getComputedStyle(document.documentElement);
      for (var i = 0; i < vars.length; i++) {
        var raw = cs.getPropertyValue(vars[i]).trim();
        if (raw) {
          rgb = beamParseCssColor(raw);
          if (rgb) break;
        }
      }
    } catch (e) {}
    beamRgb = rgb || fb;
    beamCssExpr = cssExpr;
    if (beamEl && beamLastCssExpr !== cssExpr) {
      beamLastCssExpr = cssExpr;
      beamEl.style.setProperty('--zp-beam-css', cssExpr);
    }
  }
  function beamCompile(gl) {
    function make(type, src) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        var log = gl.getShaderInfoLog(sh) || 'beam shader error';
        gl.deleteShader(sh);
        throw new Error(log);
      }
      return sh;
    }
    var vs = make(gl.VERTEX_SHADER, BEAM_VERT);
    var fs = make(gl.FRAGMENT_SHADER, BEAM_FRAG);
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'beam link error');
    return prog;
  }
  function beamGlSetup(gl) {
    var prog = beamCompile(gl);
    var u = {
      size: gl.getUniformLocation(prog, 'u_size'),
      pad: gl.getUniformLocation(prog, 'u_pad'),
      rad: gl.getUniformLocation(prog, 'u_rad'),
      exp: gl.getUniformLocation(prog, 'u_exp'),
      time: gl.getUniformLocation(prog, 'u_time'),
      alpha: gl.getUniformLocation(prog, 'u_alpha'),
      color: gl.getUniformLocation(prog, 'u_color')
    };
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    return { prog: prog, buf: buf, u: u };
  }
  function beamDisposeGl(st) {
    if (!st || st.disposed) return;
    st.disposed = true;
    var gl = st.gl;
    if (!gl) return;
    try {
      if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
        st.lost = true;
        st.gl = null;
        return;
      }
      try { gl.useProgram(null); } catch (e) {}
      try { gl.bindBuffer(gl.ARRAY_BUFFER, null); } catch (e) {}
      if (st.buf) { try { gl.deleteBuffer(st.buf); } catch (e) {} st.buf = null; }
      if (st.prog) { try { gl.deleteProgram(st.prog); } catch (e) {} st.prog = null; }
      try {
        var lc = gl.getExtension && gl.getExtension('WEBGL_lose_context');
        if (lc && typeof lc.loseContext === 'function') lc.loseContext();
      } catch (e) {}
    } catch (e) {}
    st.lost = true;
    st.gl = null;
  }
  function beamEnsureDom() {
    if (!document.getElementById('zprism-beam-style')) {
      var stEl = document.createElement('style');
      stEl.id = 'zprism-beam-style';
      stEl.textContent =
        '#zprism-beam{position:fixed;z-index:2147483644;pointer-events:none;display:none;overflow:visible}' +
        '[data-zp-layer="normal"] #zprism-beam{z-index:' + ZP_LAYER_NORMAL_Z + '}' +
        '#zprism-beam canvas{display:none;width:100%;height:100%}' +
        '#zprism-beam.zp-beam-gl canvas{display:block}' +
        '#zprism-beam .zp-beam-svg{display:block;width:100%;height:100%;overflow:visible}' +
        '#zprism-beam.zp-beam-gl .zp-beam-svg{display:none}' +
        '#zprism-beam .zp-beam-rect{fill:none;stroke:var(--zp-beam-css,var(--color-brand));stroke-width:1.75;stroke-linecap:round;opacity:.88;stroke-dasharray:80 28;animation:zp-beam-dash 2.2s linear infinite}' +
        '@keyframes zp-beam-dash{to{stroke-dashoffset:-108}}';
      document.documentElement.appendChild(stEl);
    }
    var el = document.getElementById('zprism-beam');
    if (el && beamEl === el) return el;
    if (el) el.remove();
    el = document.createElement('div');
    el.id = 'zprism-beam';
    el.innerHTML = '<svg class="zp-beam-svg" aria-hidden="true"><rect class="zp-beam-rect" x="4" y="4" width="100" height="40" rx="16" ry="16"/></svg>';
    beamSvgRect = el.querySelector('.zp-beam-rect');
    var cv = document.createElement('canvas');
    el.appendChild(cv);
    document.documentElement.appendChild(el);
    beamEl = el;
    beamAppliedRect = null;
    beamPlaceDirty = true;
    beamLastOpacity = '';
    beamLastCssExpr = '';

    if (beamGl) { beamDisposeGl(beamGl); beamGl = null; }
    var gl = null;
    try { gl = cv.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false }); } catch (e) { gl = null; }
    if (gl) {
      try {
        var gs = beamGlSetup(gl);
        beamGl = { gl: gl, prog: gs.prog, buf: gs.buf, u: gs.u, canvas: cv, lost: false, disposed: false };
        el.classList.add('zp-beam-gl');
        zpAddListener(cv, 'webglcontextlost', function (e) {
          e.preventDefault();
          if (beamGl) beamGl.lost = true;
          if (zpStale() || !beamEl) return;
          beamEl.classList.remove('zp-beam-gl');
          beamSync(true);
        }, false);
        zpAddListener(cv, 'webglcontextrestored', function () {
          if (!beamGl || beamGl.disposed || zpStale()) return;
          try {
            var gl2 = cv.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false });
            var gs2 = beamGlSetup(gl2);
            beamGl.gl = gl2;
            beamGl.prog = gs2.prog;
            beamGl.buf = gs2.buf;
            beamGl.u = gs2.u;
            beamGl.lost = false;
            if (beamEl) beamEl.classList.add('zp-beam-gl');
          } catch (e) {
            beamGl.lost = true;
          }
          beamSync(true);
        }, false);
      } catch (e) {
        beamGl = null;
      }
    }
    if (!beamGl) el.classList.remove('zp-beam-gl');
    beamSampleColor();
    return el;
  }
  function zpComposerCardTarget() {
    var comps = document.querySelectorAll('[data-testid="v4-composer"]');
    var comp = null;
    for (var i = 0; i < comps.length; i++) {
      var cr0 = comps[i].getBoundingClientRect();
      if (cr0 && cr0.width > 10 && cr0.height > 10) { comp = comps[i]; break; }
    }
    if (!comp) comp = comps[0] || null;
    if (!comp) return null;
    var surf = comp.querySelector('.chat-composer-input-surface');
    var formCard = (surf || comp).querySelector('form > div:last-child');
    if (formCard) {
      var fr = formCard.getBoundingClientRect();
      if (fr && fr.width > 10 && fr.height > 10) {
        try {
          var fbr = parseFloat(getComputedStyle(formCard).borderTopLeftRadius);
          if (isFinite(fbr) && fbr > 0) return formCard;
        } catch (e) {}
      }
    }
    return surf || comp;
  }
  function zpComposerCardRadius(target) {
    var rad = 16;
    if (!target) return rad;
    try {
      var cs = getComputedStyle(target);
      var br = parseFloat(cs.borderTopLeftRadius || cs.borderRadius);
      if (isFinite(br) && br > 0) rad = br;
    } catch (e) {}
    return rad;
  }
  function zpComposerCardCornerExp(target) {
    if (!target) return 2;
    try {
      var cs = getComputedStyle(target);
      var raw = String(cs.cornerTopLeftShape || cs.cornerShape || '').trim().toLowerCase();
      if (!raw || raw === 'round' || raw === 'normal') return 2;
      if (raw === 'squircle') return 4;
      if (raw === 'bevel') return 1;
      var m = /^superellipse\(\s*([+-]?\d*\.?\d+)\s*\)/.exec(raw);
      if (m) {
        var k = Number(m[1]);
        if (isFinite(k)) return Math.max(0.5, Math.min(16, Math.pow(2, k)));
      }
    } catch (e) {}
    return 2;
  }
  function beamTargetNode() {
    return zpComposerCardTarget();
  }
  function beamSyncObserver(target) {
    if (!beamRo) return;
    if (beamObsTarget !== target) {
      if (beamObsTarget) { try { beamRo.unobserve(beamObsTarget); } catch (e) {} }
      if (target) { try { beamRo.observe(target); } catch (e) {} }
      beamObsTarget = target;
      beamPlaceDirty = true;
    }
  }
  function beamRectChanged(a, b) {
    return !a || a.left !== b.left || a.top !== b.top || a.width !== b.width ||
      a.height !== b.height || a.radius !== b.radius || a.exp !== b.exp;
  }
  function beamPlace() {
    var target = beamTargetNode();
    beamSyncObserver(target);
    beamPlaceDirty = false;
    beamLastPlacedAt = performance.now();
    if (!target || !target.isConnected) {
      beamRect = null;
      beamAppliedRect = null;
      return null;
    }
    var r = target.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) {
      beamRect = null;
      beamAppliedRect = null;
      return null;
    }
    var rad = zpComposerCardRadius(target);
    var exp = zpComposerCardCornerExp(target);
    var w = Math.round(r.width + BEAM_PAD * 2);
    var h = Math.round(r.height + BEAM_PAD * 2);
    var left = Math.round(r.left - BEAM_PAD);
    var top = Math.round(r.top - BEAM_PAD);
    beamRect = { left: left, top: top, width: w, height: h, radius: rad, exp: exp };
    if (beamEl && beamRectChanged(beamAppliedRect, beamRect)) {
      beamAppliedRect = { left: left, top: top, width: w, height: h, radius: rad, exp: exp };
      beamEl.style.left = left + 'px';
      beamEl.style.top = top + 'px';
      beamEl.style.width = w + 'px';
      beamEl.style.height = h + 'px';
      var svg = beamEl.querySelector('.zp-beam-svg');
      if (svg) svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      if (beamSvgRect) {
        beamSvgRect.setAttribute('x', String(BEAM_PAD));
        beamSvgRect.setAttribute('y', String(BEAM_PAD));
        beamSvgRect.setAttribute('width', String(Math.max(2, w - BEAM_PAD * 2)));
        beamSvgRect.setAttribute('height', String(Math.max(2, h - BEAM_PAD * 2)));
        beamSvgRect.setAttribute('rx', String(rad));
        beamSvgRect.setAttribute('ry', String(rad));
      }
    }
    return beamRect;
  }
  function beamParkTimers() {
    if (beamRaf) { cancelAnimationFrame(beamRaf); beamRaf = 0; }
    if (beamThrottleTimer) { clearTimeout(beamThrottleTimer); beamThrottleTimer = 0; }
    beamLastTs = 0;
  }
  function beamRenderFrame() {
    if (!beamEl || !beamRect) return;
    var fx = zpFxScale();
    if (beamGl && !beamGl.lost && beamGl.gl) {
      var gl = beamGl.gl;
      var u = beamGl.u;
      var cv = beamGl.canvas;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var pw = Math.max(2, Math.round(beamRect.width * dpr));
      var ph = Math.max(2, Math.round(beamRect.height * dpr));
      if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(beamGl.prog);
      gl.uniform2f(u.size, beamRect.width, beamRect.height);
      gl.uniform1f(u.pad, BEAM_PAD);
      gl.uniform1f(u.rad, beamRect.radius);
      if (u.exp) gl.uniform1f(u.exp, beamRect.exp || 2);
      gl.uniform1f(u.time, beamClock);
      gl.uniform1f(u.alpha, beamFade * fx.alpha * zpAuraBeamScale());
      gl.uniform3fv(u.color, beamRgb);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (beamLastOpacity !== '1') {
        beamLastOpacity = '1';
        beamEl.style.opacity = '1';
      }
    } else {
      var nextOp = (beamFade * fx.alpha * zpAuraBeamScale()).toFixed(3);
      if (beamLastOpacity !== nextOp) {
        beamLastOpacity = nextOp;
        beamEl.style.opacity = nextOp;
      }
    }
    beamDraws++;
  }
  function beamScheduleNext() {
    if (zpStale() || document.hidden || zpViewCovered()) { beamParkTimers(); return; }
    if (!beamActive && beamFade <= 0.001) {
      beamFade = 0;
      beamParkTimers();
      if (beamEl) beamEl.style.display = 'none';
      return;
    }
    if (beamRaf || beamThrottleTimer) return;
    var unfocused = typeof document.hasFocus === 'function' && !document.hasFocus();
    if (unfocused) {
      beamThrottleTimer = setTimeout(function () {
        beamThrottleTimer = 0;
        if (zpStale() || document.hidden || zpViewCovered()) return;
        beamRaf = requestAnimationFrame(beamFrame);
      }, 50);
    } else {
      beamRaf = requestAnimationFrame(beamFrame);
    }
  }
  function beamFrame(ts) {
    beamRaf = 0;
    if (zpStale() || document.hidden || zpViewCovered()) { beamParkTimers(); return; }
    var dt = beamLastTs ? Math.max(0.001, Math.min(0.12, (ts - beamLastTs) / 1000)) : 0.016;
    beamLastTs = ts;
    beamClock += dt * zpFxScale().speed;
    if (beamActive) beamFade = Math.min(1, beamFade + dt * 4.5);
    else beamFade = Math.max(0, beamFade - dt * 3.0);

    var needPlace = beamPlaceDirty || !beamRect || !beamObsTarget || !beamObsTarget.isConnected ||
      (ts - beamLastPlacedAt >= 350);
    var r = needPlace ? beamPlace() : beamRect;
    if (!r || (!beamActive && beamFade <= 0.001)) {
      beamFade = 0;
      beamParkTimers();
      if (beamEl) beamEl.style.display = 'none';
      return;
    }
    if (beamEl && beamEl.style.display !== 'block') beamEl.style.display = 'block';
    beamRenderFrame();
    beamScheduleNext();
  }
  function beamSync(immediate) {
    if (zpStale()) return;
    var fx = zpFxScale();
    var hasTarget = false;
    if (beamMode !== 'off' && fx.enabled && workActive) {
      hasTarget = (!immediate && !beamPlaceDirty && beamRect && beamObsTarget && beamObsTarget.isConnected)
        ? true
        : Boolean(beamTargetNode());
    }
    beamActive = beamMode !== 'off' && fx.enabled && workActive && hasTarget;
    if (beamMode === 'off' || !fx.enabled) {
      beamActive = false;
      beamFade = 0;
      beamParkTimers();
      if (beamEl) beamEl.style.display = 'none';
      return;
    }
    if (!beamEl && (beamActive || beamFade > 0)) beamEnsureDom();
    if (beamEl) beamSampleColor();
    if (document.hidden || zpViewCovered()) {
      beamParkTimers();
      return;
    }
    if (!beamActive && beamFade <= 0.001) {
      beamFade = 0;
      beamParkTimers();
      if (beamEl) beamEl.style.display = 'none';
      return;
    }
    var needPlace = immediate || beamPlaceDirty || !beamRect || !beamObsTarget || !beamObsTarget.isConnected ||
      (performance.now() - beamLastPlacedAt >= 350);
    var r = needPlace ? beamPlace() : beamRect;
    if (!r) {
      beamFade = 0;
      beamParkTimers();
      if (beamEl) beamEl.style.display = 'none';
      return;
    }
    if (beamEl) beamEl.style.display = 'block';
    if (immediate) {
      beamParkTimers();
      if (beamActive && beamFade < 0.15) beamFade = 0.2;
    }
    beamScheduleNext();
  }
  function setBeamMode(mode) {
    var next = normBeamMode(mode);
    if (!next) return beamMode;
    beamMode = next;
    try { localStorage.setItem(LS_BEAM_KEY, beamMode); } catch (e) {}
    if (typeof spSync === 'function') spSync(); // settings-page card follows
    beamSync(true);
    return beamMode;
  }
  function beamDiagnostics() {
    var fx = zpFxScale();
    return {
      mode: beamMode,
      motion: fx.motion,
      ambient: fx.ambient,
      alphaScale: +fx.alpha.toFixed(3),
      speedScale: fx.speed,
      active: beamActive,
      working: workActive,
      fade: +beamFade.toFixed(3),
      running: Boolean(beamRaf || beamThrottleTimer),
      pausedHidden: Boolean(document.hidden),
      throttledUnfocused: Boolean(typeof document.hasFocus === 'function' && !document.hasFocus() && !document.hidden),
      backend: (beamGl && !beamGl.lost) ? 'webgl2' : 'svg',
      draws: beamDraws,
      beamAlphaScale: zpAuraBeamScale(), // C-case aura budget: ×0.66 while the under-glow is on
      color: beamRgb.slice(),
      colorVar: beamCssExpr,
      rect: beamRect
    };
  }
  function beamBuild() {
    zpSetBeamMode = setBeamMode;
    zpBeamRefresh = function () {
      if (beamMode !== 'off') beamSampleColor();
      if (beamActive || beamFade > 0) beamSync(false);
      if (typeof auraSync === 'function') auraSync(false); // aura shares this color source
    };
    if (typeof ResizeObserver === 'function') {
      beamRo = zpAddObserver(new ResizeObserver(function () {
        if (zpStale()) return;
        beamPlaceDirty = true;
        if (beamActive || beamFade > 0) beamPlace();
      }));
    }
    zpAddListener(window, 'resize', function () {
      beamPlaceDirty = true;
      if (beamActive || beamFade > 0) beamPlace();
    });
    zpAddListener(document, 'visibilitychange', function () {
      if (document.hidden) beamParkTimers();
      else beamSync(true);
    });
    zpAddListener(window, 'focus', function () {
      unreadClear();
      if (beamThrottleTimer) {
        clearTimeout(beamThrottleTimer);
        beamThrottleTimer = 0;
      }
      if (beamActive || beamFade > 0) beamSync(false);
    });
    zpAddListener(window, 'blur', function () {
      if (beamActive || beamFade > 0) beamSync(false);
    });
    zpAddDisposer(function () {
      beamParkTimers();
      if (beamGl) { beamDisposeGl(beamGl); beamGl = null; }
      beamObsTarget = null;
      beamRo = null;
      beamRect = null;
      beamAppliedRect = null;
      beamPlaceDirty = true;
      beamLastOpacity = '';
      beamLastCssExpr = '';
      if (beamEl) { beamEl.remove(); beamEl = null; }
      beamSvgRect = null;
      var stEl = document.getElementById('zprism-beam-style');
      if (stEl) stEl.remove();
    });
    if (beamMode !== 'off') beamEnsureDom();
    beamSync(false);
  }
  /* ---- ComposerPrismRim (cursor-following prismatic border spotlight) ---- */
  var RIM_PAD = 4;
  var RIM_PROXIMITY = 260;
  var RIM_GRAD_R = 240;
  var RIM_EPS = 0.75;
  var rimEl = null;
  var rimCanvas = null;
  var rimCtx = null;
  var rimCssEl = null;
  var rimFallback = false;
  var rimRo = null;
  var rimObsTarget = null;
  var rimObsComp = null;
  var rimTargetCache = null;
  var rimTargetAt = 0;
  var rimRaf = 0;
  var rimHideTimer = 0;
  var rimShrinkTimer = 0;
  var rimVisible = false;
  var rimDraws = 0;
  var rimRect = null;
  var rimLastCardRect = null;
  var rimLastRectAt = 0;
  var rimPtr = { x: -9999, y: -9999, active: false };
  var rimStops = null;
  var rimStopsSig = '';
  var rimGrad = null;
  var rimGradSig = '';
  var rimLastSig = '';
  var rimLastLx = -9999;
  var rimLastLy = -9999;

  function rimHexAlpha(rgb, a) {
    var h2 = function (v) {
      var n = Math.max(0, Math.min(255, Math.round(v * 255)));
      return (n < 16 ? '0' : '') + n.toString(16);
    };
    return '#' + h2(rgb[0]) + h2(rgb[1]) + h2(rgb[2]) + h2(a);
  }

  function rimReadCssRgb(names, fb) {
    try {
      var cs = getComputedStyle(document.documentElement);
      for (var i = 0; i < names.length; i++) {
        var raw = cs.getPropertyValue(names[i]).trim();
        if (raw) {
          var parsed = beamParseCssColor(raw);
          if (parsed) return parsed;
        }
      }
    } catch (e) {}
    return fb;
  }

  function rimSampleStops(force) {
    var dark = hostIsDark();
    if (!force && rimStops && rimStopsSig.indexOf(rimMode + '|' + (dark ? 1 : 0) + '|') === 0) {
      return rimStops;
    }
    var stops = [];
    if (rimMode === 'theme') {
      var brand = rimReadCssRgb(['--color-brand'], dark ? [0.176, 0.831, 0.749] : [0.051, 0.580, 0.533]);
      var fg = rimReadCssRgb(['--color-foreground'], dark ? [0.95, 0.96, 0.98] : [0.08, 0.10, 0.14]);
      if (dark) {
        var core = [
          brand[0] * 0.42 + fg[0] * 0.58,
          brand[1] * 0.42 + fg[1] * 0.58,
          brand[2] * 0.42 + fg[2] * 0.58
        ];
        stops = [
          [0, rimHexAlpha(core, 0.96)],
          [0.26, rimHexAlpha(brand, 0.94)],
          [0.64, rimHexAlpha(brand, 0.40)],
          [1, rimHexAlpha(brand, 0)]
        ];
      } else {
        stops = [
          [0, rimHexAlpha(brand, 0.94)],
          [0.40, rimHexAlpha(brand, 0.58)],
          [0.78, rimHexAlpha(brand, 0.20)],
          [1, rimHexAlpha(brand, 0)]
        ];
      }
    } else {
      var cs = null;
      try { cs = getComputedStyle(document.documentElement); } catch (e) {}
      var getTok = function (k) {
        return cs ? cs.getPropertyValue(k).trim() : '';
      };
      if (dark) {
        var d0 = getTok('--zp-rim-d0');
        var d1 = getTok('--zp-rim-d1');
        var d2 = getTok('--zp-rim-d2');
        var d3 = getTok('--zp-rim-d3');
        var d4 = getTok('--zp-rim-d4');
        var d5 = getTok('--zp-rim-d5');
        if (d0 && d1 && d2 && d3 && d4 && d5) {
          stops = [[0, d0], [0.24, d1], [0.50, d2], [0.74, d3], [0.92, d4], [1, d5]];
        } else {
          var fbD = rimReadCssRgb(['--color-brand'], [0.259, 0.522, 0.957]);
          stops = [[0, rimHexAlpha([1, 1, 1], 0.95)], [0.35, rimHexAlpha(fbD, 0.9)], [1, rimHexAlpha(fbD, 0)]];
        }
      } else {
        var l0 = getTok('--zp-rim-l0');
        var l1 = getTok('--zp-rim-l1');
        var l2 = getTok('--zp-rim-l2');
        var l3 = getTok('--zp-rim-l3');
        var l4 = getTok('--zp-rim-l4');
        if (l0 && l1 && l2 && l3 && l4) {
          stops = [[0, l0], [0.32, l1], [0.64, l2], [0.88, l3], [1, l4]];
        } else {
          var fbL = rimReadCssRgb(['--color-brand'], [0.145, 0.388, 0.922]);
          stops = [[0, rimHexAlpha(fbL, 0.9)], [0.55, rimHexAlpha(fbL, 0.45)], [1, rimHexAlpha(fbL, 0)]];
        }
      }
    }
    var sig = rimMode + '|' + (dark ? 1 : 0) + '|' + stops.map(function (s) { return s[1]; }).join(',');
    if (sig !== rimStopsSig) {
      rimStopsSig = sig;
      rimGrad = null;
      rimGradSig = '';
      rimLastSig = '';
    }
    rimStops = stops;
    return stops;
  }

  function rimEnsureDom() {
    if (!document.getElementById('zprism-rim-style')) {
      var stEl = document.createElement('style');
      stEl.id = 'zprism-rim-style';
      stEl.textContent =
        ':root{--zp-rim-d0:rgba(255,255,255,.96);--zp-rim-d1:#4285f4;--zp-rim-d2:#9b72cb;--zp-rim-d3:#ea4335;--zp-rim-d4:#fbbc04;--zp-rim-d5:rgba(251,188,4,0);--zp-rim-l0:#2563eb;--zp-rim-l1:#7c3aed;--zp-rim-l2:#ea4335;--zp-rim-l3:#d97706;--zp-rim-l4:rgba(217,119,6,0)}' +
        '#zprism-rim{position:fixed;z-index:25;pointer-events:none;display:none;overflow:visible;opacity:0;transition:opacity 180ms ease}' +
        '#zprism-rim.zp-rim-vis{opacity:1}' +
        '#zprism-rim canvas{display:block;width:100%;height:100%}' +
        '#zprism-rim .zp-rim-css{position:absolute;inset:' + RIM_PAD + 'px;border-radius:16px;padding:1.5px;display:none;pointer-events:none;-webkit-mask:linear-gradient(black 0 0) content-box,linear-gradient(black 0 0);-webkit-mask-composite:xor;mask-composite:exclude}' +
        '#zprism-rim.zp-rim-fallback canvas{display:none}' +
        '#zprism-rim.zp-rim-fallback .zp-rim-css{display:block}' +
        '@media (prefers-reduced-motion:reduce){#zprism-rim{transition:none}}';
      document.documentElement.appendChild(stEl);
    }
    var el = document.getElementById('zprism-rim');
    if (el && rimEl === el) return el;
    if (el) el.remove();
    el = document.createElement('div');
    el.id = 'zprism-rim';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="zp-rim-css"></div><canvas></canvas>';
    document.documentElement.appendChild(el);
    rimEl = el;
    rimCssEl = el.querySelector('.zp-rim-css');
    rimCanvas = el.querySelector('canvas');
    rimCtx = null;
    rimFallback = false;
    try {
      var ctx = rimCanvas && typeof rimCanvas.getContext === 'function' ? rimCanvas.getContext('2d') : null;
      if (ctx && typeof ctx.createRadialGradient === 'function') {
        rimCtx = ctx;
      } else {
        rimFallback = true;
      }
    } catch (e) {
      rimFallback = true;
    }
    if (rimFallback) el.classList.add('zp-rim-fallback');
    else el.classList.remove('zp-rim-fallback');
    rimSampleStops(true);
    return el;
  }

  function rimSyncObserver(target) {
    if (!rimRo) return;
    var comp = target && target.closest ? target.closest('[data-testid="v4-composer"]') : null;
    if (rimObsTarget !== target) {
      if (rimObsTarget) { try { rimRo.unobserve(rimObsTarget); } catch (e) {} }
      if (target) { try { rimRo.observe(target); } catch (e) {} }
      rimObsTarget = target;
    }
    if (rimObsComp !== comp) {
      if (rimObsComp) { try { rimRo.unobserve(rimObsComp); } catch (e) {} }
      if (comp && comp !== target) { try { rimRo.observe(comp); } catch (e) {} }
      rimObsComp = comp;
    }
  }

  function rimResolveTarget(force) {
    var now = Date.now();
    if (!force && rimTargetCache && rimTargetCache.isConnected && (now - rimTargetAt < 2000)) {
      rimSyncObserver(rimTargetCache);
      return rimTargetCache;
    }
    var t = zpComposerCardTarget();
    rimTargetCache = t;
    rimTargetAt = now;
    rimSyncObserver(t);
    return t;
  }

  function rimRoundedRectPath(ctx, x, y, w, h, r, exp) {
    var cr = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
    var p = isFinite(exp) && exp > 0 ? exp : 2;
    ctx.beginPath();
    if (cr > 0.5 && Math.abs(p - 2) > 0.05) {
      var steps = 16;
      var k = 2 / p;
      var i, t, c, s;
      ctx.moveTo(x + cr, y);
      ctx.lineTo(x + w - cr, y);
      for (i = 1; i <= steps; i++) {
        t = (i / steps) * (Math.PI * 0.5);
        s = Math.pow(Math.sin(t), k);
        c = Math.pow(Math.cos(t), k);
        ctx.lineTo(x + w - cr + cr * s, y + cr - cr * c);
      }
      ctx.lineTo(x + w, y + h - cr);
      for (i = 1; i <= steps; i++) {
        t = (i / steps) * (Math.PI * 0.5);
        c = Math.pow(Math.cos(t), k);
        s = Math.pow(Math.sin(t), k);
        ctx.lineTo(x + w - cr + cr * c, y + h - cr + cr * s);
      }
      ctx.lineTo(x + cr, y + h);
      for (i = 1; i <= steps; i++) {
        t = (i / steps) * (Math.PI * 0.5);
        s = Math.pow(Math.sin(t), k);
        c = Math.pow(Math.cos(t), k);
        ctx.lineTo(x + cr - cr * s, y + h - cr + cr * c);
      }
      ctx.lineTo(x, y + cr);
      for (i = 1; i <= steps; i++) {
        t = (i / steps) * (Math.PI * 0.5);
        c = Math.pow(Math.cos(t), k);
        s = Math.pow(Math.sin(t), k);
        ctx.lineTo(x + cr - cr * c, y + cr - cr * s);
      }
      ctx.closePath();
      return;
    }
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, w, h, cr);
      return;
    }
    ctx.moveTo(x + cr, y);
    ctx.arcTo(x + w, y, x + w, y + h, cr);
    ctx.arcTo(x + w, y + h, x, y + h, cr);
    ctx.arcTo(x, y + h, x, y, cr);
    ctx.arcTo(x, y, x + w, y, cr);
    ctx.closePath();
  }

  function rimCancelTimers() {
    if (rimRaf) { cancelAnimationFrame(rimRaf); rimRaf = 0; }
    if (rimHideTimer) { clearTimeout(rimHideTimer); rimHideTimer = 0; }
    if (rimShrinkTimer) { clearTimeout(rimShrinkTimer); rimShrinkTimer = 0; }
  }

  function rimClearCanvas(shrink) {
    rimLastSig = '';
    rimLastLx = -9999;
    rimLastLy = -9999;
    if (rimCtx && rimCanvas && (rimCanvas.width > 0 || rimCanvas.height > 0)) {
      try { rimCtx.clearRect(0, 0, rimCanvas.width, rimCanvas.height); } catch (e) {}
    }
    if (shrink && rimCanvas && (rimCanvas.width || rimCanvas.height)) {
      rimCanvas.width = 0;
      rimCanvas.height = 0;
    }
  }

  function rimPark(immediate) {
    if (rimRaf) { cancelAnimationFrame(rimRaf); rimRaf = 0; }
    if (rimHideTimer) { clearTimeout(rimHideTimer); rimHideTimer = 0; }
    if (rimShrinkTimer) { clearTimeout(rimShrinkTimer); rimShrinkTimer = 0; }
    rimVisible = false;
    if (rimEl) {
      rimEl.classList.remove('zp-rim-vis');
      if (immediate) rimEl.style.display = 'none';
    }
    if (immediate) rimClearCanvas(true);
  }

  function rimHideSmooth() {
    if (rimRaf) { cancelAnimationFrame(rimRaf); rimRaf = 0; }
    rimVisible = false;
    if (!rimEl) return;
    rimEl.classList.remove('zp-rim-vis');
    if (rimHideTimer) clearTimeout(rimHideTimer);
    rimHideTimer = setTimeout(function () {
      rimHideTimer = 0;
      if (zpStale() || rimVisible) return;
      rimClearCanvas(false);
      if (rimEl) rimEl.style.display = 'none';
    }, 210);
    if (rimShrinkTimer) clearTimeout(rimShrinkTimer);
    rimShrinkTimer = setTimeout(function () {
      rimShrinkTimer = 0;
      if (zpStale() || rimVisible) return;
      rimClearCanvas(true);
      if (rimEl) rimEl.style.display = 'none';
    }, 2000);
  }

  function rimRenderFrame() {
    var fx = zpFxScale();
    if (zpStale() || rimMode === 'off' || !fx.enabled || document.hidden || zpViewCovered()) {
      rimPark(true);
      return;
    }
    var target = rimResolveTarget(false);
    if (!target || !target.isConnected) {
      rimRect = null;
      rimLastCardRect = null;
      rimHideSmooth();
      return;
    }
    var r = target.getBoundingClientRect();
    if (!r || r.width <= 4 || r.height <= 4) {
      rimRect = null;
      rimLastCardRect = null;
      rimHideSmooth();
      return;
    }
    rimLastCardRect = r;
    rimLastRectAt = performance.now();

    if (!rimPtr.active) {
      rimHideSmooth();
      return;
    }
    var px = rimPtr.x;
    var py = rimPtr.y;
    if (
      px < r.left - RIM_PROXIMITY || px > r.right + RIM_PROXIMITY ||
      py < r.top - RIM_PROXIMITY || py > r.bottom + RIM_PROXIMITY
    ) {
      rimHideSmooth();
      return;
    }
    var dx = px < r.left ? r.left - px : (px > r.right ? px - r.right : 0);
    var dy = py < r.top ? r.top - py : (py > r.bottom ? py - r.bottom : 0);
    var distOut = Math.hypot(dx, dy);
    var prox = distOut <= 24 ? 1 : Math.max(0, 1 - (distOut - 24) / (RIM_PROXIMITY - 24));
    if (prox <= 0.01) {
      rimHideSmooth();
      return;
    }

    if (rimHideTimer) { clearTimeout(rimHideTimer); rimHideTimer = 0; }
    if (rimShrinkTimer) { clearTimeout(rimShrinkTimer); rimShrinkTimer = 0; }

    var el = rimEnsureDom();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var rad = zpComposerCardRadius(target);
    var exp = zpComposerCardCornerExp(target);
    var left = Math.round((r.left - RIM_PAD) * dpr) / dpr;
    var top = Math.round((r.top - RIM_PAD) * dpr) / dpr;
    var w = r.width + RIM_PAD * 2;
    var h = r.height + RIM_PAD * 2;
    rimRect = {
      left: Math.round(left),
      top: Math.round(top),
      width: Math.round(w),
      height: Math.round(h),
      radius: rad,
      exp: exp
    };

    el.style.left = left + 'px';
    el.style.top = top + 'px';
    el.style.width = w + 'px';
    el.style.height = h + 'px';
    if (el.style.display !== 'block') el.style.display = 'block';

    var lx = px - r.left;
    var ly = py - r.top;
    var stops = rimSampleStops(false);
    var dark = hostIsDark();

    if (!rimFallback && rimCtx && rimCanvas) {
      var pw = Math.max(4, Math.round(w * dpr));
      var ph = Math.max(4, Math.round(h * dpr));
      var sig = pw + '|' + ph + '|' + rad.toFixed(1) + '|' + exp.toFixed(2) + '|' + rimStopsSig + '|' + Math.round(prox * 40);
      if (
        rimVisible &&
        rimCanvas.width === pw &&
        rimCanvas.height === ph &&
        rimLastSig === sig &&
        Math.abs(lx - rimLastLx) < RIM_EPS &&
        Math.abs(ly - rimLastLy) < RIM_EPS
      ) {
        return;
      }
      if (rimCanvas.width !== pw || rimCanvas.height !== ph) {
        rimCanvas.width = pw;
        rimCanvas.height = ph;
      }
      rimLastSig = sig;
      rimLastLx = lx;
      rimLastLy = ly;

      var ctx = rimCtx;
      ctx.clearRect(0, 0, pw, ph);
      var gx = (lx + RIM_PAD) * dpr;
      var gy = (ly + RIM_PAD) * dpr;
      var gr = RIM_GRAD_R * dpr;
      var gKey = gr + '|' + rimStopsSig;
      var canXform = typeof ctx.save === 'function' && typeof ctx.translate === 'function' && typeof ctx.restore === 'function';
      var inset = RIM_PAD * dpr + 0.35 * dpr;
      var rw = Math.max(2, pw - inset * 2);
      var rh = Math.max(2, ph - inset * 2);
      var rr = Math.min(rw * 0.5, rh * 0.5, Math.max(0, rad - 0.35) * dpr);
      var prevAlpha = ctx.globalAlpha;

      if (canXform) {
        if (!rimGrad || rimGradSig !== gKey) {
          var g = ctx.createRadialGradient(0, 0, 0, 0, 0, gr);
          for (var i = 0; i < stops.length; i++) g.addColorStop(stops[i][0], stops[i][1]);
          rimGrad = g;
          rimGradSig = gKey;
        }
        ctx.save();
        ctx.translate(gx, gy);
        rimRoundedRectPath(ctx, inset - gx, inset - gy, rw, rh, rr, exp);
        ctx.strokeStyle = rimGrad;
        ctx.globalAlpha = prox * (dark ? 0.22 : 0.14) * fx.alpha;
        ctx.lineWidth = 3.8 * dpr;
        ctx.stroke();
        ctx.globalAlpha = prox * (dark ? 0.96 : 0.88) * fx.alpha;
        ctx.lineWidth = 1.45 * dpr;
        ctx.stroke();
        ctx.restore();
      } else {
        var gd = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
        for (var j = 0; j < stops.length; j++) gd.addColorStop(stops[j][0], stops[j][1]);
        rimRoundedRectPath(ctx, inset, inset, rw, rh, rr, exp);
        ctx.strokeStyle = gd;
        ctx.globalAlpha = prox * (dark ? 0.96 : 0.88) * fx.alpha;
        ctx.lineWidth = 1.45 * dpr;
        ctx.stroke();
      }
      ctx.globalAlpha = prevAlpha !== undefined ? prevAlpha : 1;
    } else if (rimCssEl) {
      var stopStr = stops.map(function (s) {
        return s[1] + ' ' + Math.round(s[0] * 100) + '%';
      }).join(',');
      rimCssEl.style.borderRadius = rad + 'px';
      rimCssEl.style.opacity = (prox * (dark ? 0.95 : 0.85) * fx.alpha).toFixed(3);
      rimCssEl.style.background = 'radial-gradient(' + RIM_GRAD_R + 'px circle at ' + lx.toFixed(1) + 'px ' + ly.toFixed(1) + 'px,' + stopStr + ')';
    }

    rimVisible = true;
    el.classList.add('zp-rim-vis');
    rimDraws++;
  }

  function rimScheduleFrame() {
    if (zpStale() || rimMode === 'off' || !zpFxScale().enabled || document.hidden || zpViewCovered() || rimRaf) return;
    rimRaf = requestAnimationFrame(function () {
      rimRaf = 0;
      rimRenderFrame();
    });
  }

  function rimSync(force) {
    if (zpStale()) return;
    if (rimMode === 'off' || !zpFxScale().enabled || document.hidden || zpViewCovered()) {
      rimPark(true);
      return;
    }
    if (force) {
      rimResolveTarget(true);
      rimSampleStops(true);
    }
    if (rimPtr.active) rimScheduleFrame();
    else if (rimVisible) rimHideSmooth();
  }

  function rimOnPointerMove(e) {
    if (zpStale() || rimMode === 'off' || !zpFxScale().enabled || document.hidden || zpViewCovered()) return;
    var x = Number(e.clientX);
    var y = Number(e.clientY);
    if (!isFinite(x) || !isFinite(y)) return;
    rimPtr.x = x;
    rimPtr.y = y;
    rimPtr.active = true;
    if (!rimVisible && rimLastCardRect && (performance.now() - rimLastRectAt < 1500)) {
      if (
        x < rimLastCardRect.left - 320 || x > rimLastCardRect.right + 320 ||
        y < rimLastCardRect.top - 320 || y > rimLastCardRect.bottom + 320
      ) {
        return;
      }
    }
    rimScheduleFrame();
  }

  function setRimMode(mode) {
    var next = normRimMode(mode);
    if (!next) return rimMode;
    rimMode = next;
    try { localStorage.setItem(LS_RIM_KEY, rimMode); } catch (e) {}
    if (typeof spSync === 'function') spSync(); // settings-page card follows
    if (rimMode === 'off' || !zpFxScale().enabled) {
      rimPark(true);
    } else {
      rimEnsureDom();
      rimSync(true);
    }
    return rimMode;
  }

  function rimDiagnostics() {
    var fx = zpFxScale();
    return {
      mode: rimMode,
      motion: fx.motion,
      ambient: fx.ambient,
      alphaScale: +fx.alpha.toFixed(3),
      visible: rimVisible,
      running: Boolean(rimRaf),
      backend: rimFallback ? 'css' : 'canvas2d',
      draws: rimDraws,
      pointer: { x: rimPtr.x, y: rimPtr.y, active: rimPtr.active },
      rect: rimRect
    };
  }

  function rimBuild() {
    zpSetRimMode = setRimMode;
    zpRimRefresh = function () {
      if (rimMode === 'off') return;
      rimSampleStops(true);
      if (rimVisible || rimPtr.active) rimScheduleFrame();
    };
    if (typeof ResizeObserver === 'function') {
      rimRo = zpAddObserver(new ResizeObserver(function () {
        if (zpStale() || rimMode === 'off' || !zpFxScale().enabled) return;
        rimTargetAt = 0;
        if (rimVisible || rimPtr.active) rimScheduleFrame();
      }));
    }
    zpAddListener(document, 'pointermove', rimOnPointerMove, { passive: true });
    zpAddListener(document.documentElement, 'pointerleave', function () {
      rimPtr.active = false;
      rimHideSmooth();
    });
    zpAddListener(window, 'blur', function () {
      rimPtr.active = false;
      rimHideSmooth();
    });
    zpAddListener(window, 'resize', function () {
      rimTargetAt = 0;
      if (rimMode !== 'off' && zpFxScale().enabled && (rimVisible || rimPtr.active)) rimScheduleFrame();
    });
    zpAddListener(document, 'visibilitychange', function () {
      if (document.hidden) rimPark(true);
      else if (rimMode !== 'off' && zpFxScale().enabled && rimPtr.active) rimSync(true);
    });
    zpAddDisposer(function () {
      rimCancelTimers();
      rimObsTarget = null;
      rimObsComp = null;
      rimTargetCache = null;
      rimRo = null;
      rimGrad = null;
      rimCtx = null;
      rimCanvas = null;
      rimCssEl = null;
      if (rimEl) { rimEl.remove(); rimEl = null; }
      var stEl = document.getElementById('zprism-rim-style');
      if (stEl) stEl.remove();
    });
    if (rimMode !== 'off' && zpFxScale().enabled) {
      rimEnsureDom();
      rimResolveTarget(true);
    }
  }
  /* ---- ComposerAura (persistent static composer under-glow, C 同源分层) --
   * A pure-CSS static glow layer anchored to the composer card, always lit
   * while the switch is on (no rAF, no WebGL — motion level intentionally
   * does not gate it; only fx intensity 0 kills it). It shares the 17-beam
   * color pipeline (beamSampleColor → beamRgb / beamCssExpr) and splits the
   * alpha budget with the animated beam exactly as decided in the C case of
   * poc/aura-preview: aura ON → beam alpha ×0.66, aura ×0.42 × ambient;
   * aura OFF → beam ×1.0, aura 0. The gradient body peak (AURA_BODY_PEAK
   * ≈0.30, mirroring the beam halo order of magnitude) is painted at runtime
   * from beamRgb as 8-digit hex strings (zero source-level color literals),
   * so a theme or quota-threshold flip re-tints the layer via the beam
   * refresh hook. DOM contract: #zprism-aura-style + #zprism-aura (both in
   * zpSweepStale/UNMOUNT_SNIPPET) and html[data-zp-aura] (symmetric attr
   * sweep), hidden on covered host routes by the 19d view-gate rule. */
  var AURA_PAD_X = 40;      // horizontal bleed beyond the composer card, px
  var AURA_PAD_BOTTOM = 30; // glow extends this far below the card, px
  var AURA_ALPHA = 0.42;    // aura layer multiplier from the C-case budget
  var AURA_BEAM_DIM = 0.66; // beam alpha multiplier while the aura is on
  var AURA_BODY_PEAK = 0.30; // gradient body peak alpha (pre-multiplier)
  var auraEl = null;
  var auraBand = null;
  var auraRo = null;
  var auraObsTarget = null;
  var auraRect = null;

  function zpAuraBeamScale() {
    return auraMode === 'on' ? AURA_BEAM_DIM : 1;
  }
  function zpAuraAlphaScale() {
    return auraMode === 'on' ? AURA_ALPHA * (ambientIntensity / 100) : 0;
  }
  function auraCss(rgb, a) {
    var h2 = function (v) {
      var n = Math.max(0, Math.min(255, Math.round(v * 255)));
      return (n < 16 ? '0' : '') + n.toString(16);
    };
    return '#' + h2(rgb[0]) + h2(rgb[1]) + h2(rgb[2]) + h2(a);
  }
  function auraEnsureDom() {
    if (!document.getElementById('zprism-aura-style')) {
      var stEl = document.createElement('style');
      stEl.id = 'zprism-aura-style';
      stEl.textContent =
        '#zprism-aura{position:fixed;z-index:2147483643;pointer-events:none;display:none;overflow:visible}' +
        '[data-zp-layer="normal"] #zprism-aura{z-index:' + (ZP_LAYER_NORMAL_Z - 2) + '}' +
        '#zprism-aura .zp-aura-band{position:absolute;inset:0;filter:blur(22px) saturate(1.15)}';
      document.documentElement.appendChild(stEl);
    }
    var el = document.getElementById('zprism-aura');
    if (el && auraEl === el) return el;
    if (el) el.remove();
    el = document.createElement('div');
    el.id = 'zprism-aura';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="zp-aura-band"></div>';
    document.documentElement.appendChild(el);
    auraEl = el;
    auraBand = el.querySelector('.zp-aura-band');
    return el;
  }
  function auraPaint() {
    if (!auraBand) return;
    var c = beamRgb;
    var hi = [0.34 + 0.66 * c[0], 0.34 + 0.66 * c[1], 0.34 + 0.66 * c[2]];
    auraBand.style.background =
      'radial-gradient(52% 96% at 50% 110%,' + auraCss(c, AURA_BODY_PEAK) + ' 0%,' + auraCss(c, 0) + ' 68%),' +
      'radial-gradient(34% 72% at 24% 116%,' + auraCss(hi, 0.18) + ' 0%,' + auraCss(hi, 0) + ' 70%),' +
      'radial-gradient(34% 72% at 78% 116%,' + auraCss(c, 0.15) + ' 0%,' + auraCss(c, 0) + ' 72%)';
  }
  function auraSyncObserver(target) {
    if (!auraRo) return;
    if (auraObsTarget !== target) {
      if (auraObsTarget) { try { auraRo.unobserve(auraObsTarget); } catch (e) {} }
      if (target) { try { auraRo.observe(target); } catch (e) {} }
      auraObsTarget = target;
    }
  }
  function auraPlace() {
    var target = zpComposerCardTarget();
    auraSyncObserver(target);
    if (!target || !target.isConnected) { auraRect = null; return null; }
    var r = target.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) { auraRect = null; return null; }
    var w = Math.round(r.width + AURA_PAD_X * 2);
    var h = Math.round(Math.max(190, Math.min(window.innerHeight * 0.30, 280)));
    var left = Math.round(r.left - AURA_PAD_X);
    var top = Math.round(r.bottom + AURA_PAD_BOTTOM - h);
    auraRect = { left: left, top: top, width: w, height: h };
    if (auraEl) {
      auraEl.style.left = left + 'px';
      auraEl.style.top = top + 'px';
      auraEl.style.width = w + 'px';
      auraEl.style.height = h + 'px';
    }
    return auraRect;
  }
  function auraPark() {
    auraRect = null;
    if (auraEl) auraEl.style.display = 'none';
    try {
      if (document.documentElement.getAttribute('data-zp-aura') === 'on') {
        document.documentElement.removeAttribute('data-zp-aura');
      }
    } catch (e) {}
  }
  /* one sync = re-read the shared color pipeline, repaint, re-place, light
   * the root attr. Called from the setter, the P2 refresh fan-out, the beam
   * refresh hook (theme/quota/custom.css re-tints), layout listeners and
   * boot — never from a timer (the layer is static between those events). */
  function auraSync(force) {
    if (zpStale()) return;
    if (auraMode !== 'on' || ambientIntensity <= 0) { auraPark(); return; }
    if (!zpComposerCardTarget()) { auraPark(); return; }
    beamSampleColor(); // shared color source: refresh beamRgb / beamCssExpr
    auraEnsureDom();
    auraPaint();
    auraPlace();
    if (!auraRect) { auraPark(); return; }
    if (auraEl) {
      if (auraEl.style.display !== 'block') auraEl.style.display = 'block';
      auraEl.style.opacity = zpAuraAlphaScale().toFixed(3);
    }
    try { document.documentElement.setAttribute('data-zp-aura', 'on'); } catch (e) {}
  }
  function setAuraMode(mode) {
    var next = normAuraMode(mode);
    if (!next) return auraMode;
    auraMode = next;
    try { localStorage.setItem(LS_AURA_KEY, auraMode); } catch (e) {}
    if (typeof spSync === 'function') spSync(); // settings-page card follows
    auraSync(true);
    return auraMode;
  }
  function auraDiagnostics() {
    var fx = zpFxScale();
    return {
      mode: auraMode,
      running: Boolean(auraEl && auraEl.isConnected && auraEl.style.display === 'block'),
      covered: zpViewCovered(),
      motion: fx.motion,
      ambient: fx.ambient,
      alphaScale: +zpAuraAlphaScale().toFixed(3),
      auraPeakAlpha: +(zpAuraAlphaScale() * AURA_BODY_PEAK).toFixed(3),
      beamAlphaScale: zpAuraBeamScale(),
      colorVar: beamCssExpr,
      color: beamRgb.slice(),
      rect: auraRect
    };
  }
  function auraBuild() {
    if (typeof ResizeObserver === 'function') {
      auraRo = zpAddObserver(new ResizeObserver(function () {
        if (!zpStale() && auraMode === 'on' && ambientIntensity > 0) auraSync(false);
      }));
    }
    zpAddListener(window, 'resize', function () {
      if (auraMode === 'on' && ambientIntensity > 0) auraSync(false);
    });
    zpAddListener(document, 'visibilitychange', function () {
      if (!document.hidden) auraSync(false);
    });
    zpAddDisposer(function () {
      auraObsTarget = null;
      auraRo = null;
      auraBand = null;
      if (auraEl) { auraEl.remove(); auraEl = null; }
      var stEl = document.getElementById('zprism-aura-style');
      if (stEl) stEl.remove();
      try { document.documentElement.removeAttribute('data-zp-aura'); } catch (e) {}
    });
    auraSync(false);
  }
  function workSync() {
    if (zpStale()) return false;
    draftBindInputObserver();
    draftCheckRestore();
    var curSid = zpReadSessionId();
    var nowWorking = zpIsAgentWorking();
    if (workActive && !nowWorking) {
      if (unreadEnabled && (typeof document.hasFocus !== 'function' || !document.hasFocus()) && workLastSid === curSid) {
        unreadCount++;
        unreadApplyTitle();
      }
    }
    workActive = nowWorking;
    workLastSid = curSid;
    beamSync(false);
    rimSync(false);
    return nowWorking;
  }
  function workSchedule() {
    if (zpStale() || workTimer) return;
    workTimer = setTimeout(function () {
      workTimer = 0;
      workSync();
    }, 50);
  }
  function workBuild() {
    zpWorkSync = workSync;
    if (typeof MutationObserver === 'function' && document.body) {
      workObs = new MutationObserver(workSchedule);
      try {
        workObs.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['data-testid', 'data-running', 'data-reasoning-streaming-text']
        });
        zpAddObserver(workObs);
      } catch (e) {}
    }
    zpAddDisposer(function () {
      if (workTimer) { clearTimeout(workTimer); workTimer = 0; }
      workActive = false;
    });
    workSync();
  }

  /* ---- public API ---------------------------------------------------- */
  var __zpApi = {
    version: PRISM_VERSION,
    hash: PRISM_HASH || null,
    data: null,
    dataAt: 0,
    themes: Object.keys(THEMES),
    touch: function () { /* re-eval on same doc: theme + HUD survive */ },
    setData: function (d) {
      this.data = d;
      this.dataAt = Date.now();
      if (d && typeof d.usageUrl === 'string' && d.usageUrl.indexOf('https://') === 0) usageUrl = d.usageUrl;
      // session-following guard (v0.11): drop ctx/speed computed for a
      // session other than the focused one (mid-switch push race)
      var spFresh = !d || !('speed' in d) || zpSessionFresh(d.speed);
      if (d && 'speed' in d && spFresh) speedData = d.speed || null;
      // compaction history rides the same session guard: a push computed for
      // the previous session must not light this session's badge/panel
      if (d && 'compact' in d) compactData = (d.compact && zpSessionFresh(d.compact)) ? d.compact : null;
      if (d && 'reset' in d) resetData = d.reset || null;
      if (d && d.quota && 'limitType' in d.quota && typeof peakSetLimitType === 'function') {
        peakSetLimitType(d.quota.limitType);
      }
      /* Each writer below is a step, not a statement: one throwing consumer used
       * to abort the whole push, so a single bad card could blank the HUD and
       * every later card on every cycle, invisibly (the daemon only sees that
       * setData returned). Ownership decisions stay unguarded above — dropping a
       * misattributed push is a correctness call, not a failure to route around. */
      var view = d && 'speed' in d && !spFresh ? Object.assign({}, d, { speed: speedData }) : d;
      // the guard must hold on the render path too: renderBody paints
      // d.speed directly, so a stale push would still repaint the previous
      // session's SPEED row even with the module var protected
      zpStep('hud', function () { renderBody(view); });
      // catalog lanes (v0.22): global (not session-scoped) — repaint after
      // renderBody wiped #zp-body; open dash follows when visible
      if (d && 'catalog' in d) {
        zpStep('lanes', function () {
          renderLanes(view);
          lanesWire();
          if (typeof tpsDashEnsure === 'function') tpsDashEnsure();
          var tpd = document.getElementById('zprism-tps-dash');
          if (tpd && tpd.classList.contains('open')) tpdRender();
        });
      }
      zpStep('compact', function () {
        if (typeof cmpOnDataPush === 'function') cmpOnDataPush();
      });
      zpStep('vial', function () {
        if (d && d.ctx && zpSessionFresh(d.ctx)) __zpApi.setContext(d.ctx);
        if (d && 'ctxBreak' in d) __zpApi.setContextBreakdown(d.ctxBreak || null);
        vialRefreshOpenPop();
      });
      zpStep('beam', function () { if (typeof zpBeamRefresh === 'function') zpBeamRefresh(); });
      var dot = document.getElementById('zp-dot');
      if (dot) dot.classList.add('on');
    },
    setTheme: function (name) { return applyTheme(name); },
    /* capability report (C1): the daemon probe and the settings diagnostics
     * surface read this instead of inferring "mounted" from the API object's
     * existence — identity says which payload is running, not what landed */
    modules: function () { return zpCapReport(); },
    /* compact form for the daemon's per-tick probe (only what is wrong) */
    modulesDigest: function () { return zpCapDigest(); },
    getTheme: function () { return activeScopeName(); },
    getScopes: function () { return { dark: scopes.dark, light: scopes.light }; },
    setScopeTheme: function (scope, name) { return setScopeTheme(scope, name); },
    getLang: function () { return uiLang; },
    setLang: function (lang) { return setUiLang(lang); },
    getLangPref: function () { return uiLangPref; },
    getMotion: function () { return motionLevel; },
    setMotion: function (v) { return setMotionLevel(v); },
    getAmbient: function () { return ambientIntensity; },
    setAmbient: function (v) { return setAmbientIntensity(v); },
    getQuotaMode: function () { return quotaMode; },
    setQuotaMode: function (mode) { return setQuotaMode(mode); },
    getLayerMode: function () { return layerMode; },
    setLayerMode: function (mode) { return setLayerMode(mode); },
    sandboxTheme: function () { return sandboxThemeSnapshot(); },
    cycleTheme: function () {
      var cur = scopes.dark === 'none' ? null : scopes.dark;
      var i = cur ? this.themes.indexOf(cur) : -1;
      var next = this.themes[(i + 1) % this.themes.length];
      return this.setTheme(next);
    },
    setContext: function (ctx) {
      // draft ctx has no model_usage row behind it — enrich it from the
      // composer's live model selection (provider tab / model row / capacity)
      ctxData = zpDraftCtxEnrich(ctx);
      if (ctxData) renderVial();
      else {
        if (VBP) { VBP.target = 0; VBP.settled = true; if (VBP.raf) { cancelAnimationFrame(VBP.raf); VBP.raf = 0; } }
        vialPopClose();
        vialDockSync();
      }
    },
    getContext: function () { return ctxData; },
    /* transcript composition (v0.17.1): chars-ratio breakdown from the data
     * plane; session-guarded like ctx, consumed by the vial pop detail card */
    setContextBreakdown: function (cb) {
      ctxBreakData = (cb && zpSessionFresh(cb)) ? cb : null;
      vialRefreshOpenPop();
    },
    getContextBreakdown: function () { return ctxBreakData; },
    /* live DOM read (not the cached zpSessionId): the daemon's 3s probe uses
     * this as its fallback session-following channel, so it must reflect the
     * pane even if the attribute observer missed a flip */
    getSessionId: function () { return zpReadSessionId(); },
    setSpeed: function (sp) {
      speedData = sp || null;
      if (this.data) {
        var next = Object.assign({}, this.data, { speed: speedData });
        this.data = next;
        renderBody(next);
      } else {
        renderBody({ speed: speedData });
      }
      vialRefreshOpenPop();
    },
    getSpeed: function () { return speedData; },
    /* compaction history (v0.21): { sessionId, events[], threshold } from the
     * data plane; session-guarded like speed. Feeds the vial badge + panel. */
    setCompaction: function (cp) {
      compactData = (cp && zpSessionFresh(cp)) ? cp : null;
      if (typeof cmpOnDataPush === 'function') cmpOnDataPush(); else vialRefreshOpenPop();
    },
    getCompaction: function () { return compactData; },
    setReset: function (rst) {
      resetData = rst || null;
      if (this.data) {
        var next = Object.assign({}, this.data, { reset: resetData });
        this.data = next;
        renderBody(next);
      } else {
        renderBody({ reset: resetData });
      }
      vialRefreshOpenPop();
    },
    getReset: function () { return resetData; },
    /* start-plan balance reading (08n): the settings-page reader is the writer;
     * the page normalizes and projects it — an unparseable reading is flagged
     * unreadable, never coerced to a zero balance */
    setStartPlan: function (sp) {
      var d = splanNormalize(sp); // null clears the reading (back to 未读取)
      splanApply(d);
      return d;
    },
    getStartPlan: function () { return startPlanData; },
    startPlanSummary: function () { return splanSummarize(Date.now()); },
    /* the reader itself: one synchronous pass over the Settings page — the
     * same body the settings tick runs — for diagnostics and the offline suite */
    startPlan: {
      readNow: function () { return splanReadTick(); }
    },
    peak: {
      configure: function (patch) { return peakConfigure(patch); },
      state: function () { return peakState(); },
      scan: function () { return peakScan(); },
      resolve: function (modelId, tsMs) { return peakResolve(modelId, tsMs); }
    },
    vial: {
      /* optical engine introspection + card mode toggle (v0.17 upstream-aligned);
       * state(): {mode, cardMode, fill, target, settled, crit, tint, bubbles, dark, reduceMotion, running} */
      mode: function () { return vialBigGl && !vialBigGl.lost ? 'webgl2' : 'css'; },
      bigMode: function () { return vialBigGl && !vialBigGl.lost ? 'webgl2' : 'css'; },
      cardMode: function () { return vialCardMode(); },
      setCardMode: function (m) { return vialSetCardMode(m); },
      open: function () { vialPopOpen(); return Boolean(document.getElementById('zprism-vial-pop')?.style.display === 'block'); },
      close: function () { vialPopClose(); return true; },
      poke: function (u) { return vialBigPoke(typeof u === 'number' ? u : Math.random() * 1.4 - 0.7); },
      place: function () { vialDockLastPos = null; placeVial(); },
      state: function () {
        var p = VBP;
        if (!p) return null;
        return {
          mode: vialBigGl && !vialBigGl.lost ? 'webgl2' : 'css',
          cardMode: vialCardMode(),
          fill: +p.fill.toFixed(4),
          target: +p.target.toFixed(4),
          settled: p.settled,
          crit: p.crit,
          tint: p.tint,
          bubbles: p.bub.length,
          dark: p.dark,
          reduceMotion: p.reduceMotion,
          motion: zpFxScale().motion,
          ambient: zpFxScale().ambient,
          running: !!p.raf
        };
      }
    },
    effort: {
      levels: EFF_LEVELS.slice(),
      get: function () { return effortRead(); }, // {model, level, label} | null (sync)
      /* set/cycle run async page-side (panel open → setter → verify → close);
       * CDP can't await promises — poll `last` until seq advances and
       * pending flips false, then read the trigger aria as the truth */
      set: function (v) { return effortSet(v); },
      cycle: function () { return effortCycle(); },
      last: effortLast // {seq, pending, ok, level, label, error}
    },
    wb: {
      stats: wbStats,
      turns: function () {
        return wbTurnList().map(function (t) {
          return {
            id: t.id,
            text: t.text,
            nav: t.nav || null,
            turnId: t.turnId || null,
            unitIndex: t.unitIndex != null ? t.unitIndex : null,
            mounted: !!wbMountedEl(t)
          };
        });
      },
      jump: function (delta) { return wbJump(delta); },
      jumpTo: function (id) { return wbJumpTo(id); },
      loadAll: function () {
        var started = wbEnsureFullHistory(true);
        return {
          started: started,
          loading: !!wbHistoryState.loading,
          canLoadOlder: !!wbHistoryState.canLoadOlder,
          turns: wbTurns.size
        };
      },
      bridge: function () {
        var b = wbTimelineBridge();
        return {
          connected: !!b,
          totalCount: b ? b.totalCount : 0,
          loadedRows: b && Array.isArray(b.rows) ? b.rows.length : 0,
          canLoadOlder: !!(b && b.canLoadOlder),
          loadingOlder: !!(b && b.loadingOlder),
          hasScrollToQuery: !!(b && b.scrollToQuery),
          hasVirtualizer: !!(b && b.virtualizer),
          turns: wbTurns.size
        };
      },
      foldMin: function () { return wbFoldMin; },
      setFoldMin: function (px) { return wbSetFoldMin(px); },
      /* outline transcript layer seams (live acceptance reads the rendered DOM,
       * never the internal cache, as the truth) */
      tx: function () {
        var curEl = document.querySelector('#zp-w-list .zp-w-item.cur');
        return {
          state: wbTxState,
          turns: wbTxMap.size,
          ids: wbTxIds().length,
          warn: wbTxWarn,
          hinted: wbTxHinted,
          opened: wbTxOpen.size,
          shut: wbTxShut.size,
          pending: !!wbTxPending,
          rows: document.querySelectorAll('#zp-w-list .zp-w-h').length,
          carets: document.querySelectorAll('#zp-w-list .zp-w-caret[data-caret]').length,
          marks: document.querySelectorAll('#zp-w-list mark').length,
          cur: curEl ? curEl.getAttribute('data-id') : null,
        };
      },
      /* the seam mirrors the render rule (wbTxHeadings), not the raw map: a test
       * that reads the map directly would see [] for prose-only turns and an
       * un-ready index, i.e. carets the rail deliberately does not paint */
      txHeadings: function (key) { return wbTxHeadings({ turnId: String(key || '') }); },
      txToggle: function (key) { wbTxToggle(String(key || '')); return wbTxOpen.has(String(key || '')); },
      txJump: function (key, idx) { return wbTxJump(String(key || ''), Number(idx) || 0); },
      txPull: function (force) { return wbTxEnsure(force !== false); },
      /* drops the client-side index only (the server cache is stamp-keyed) */
      txBust: function () { wbTxReset(); return wbTxState; },
      sync: function () { wbHarvest(); return wbTurns.size; },
      outline: function (open) {
        var pop = document.getElementById('zprism-wb-outline');
        if (!pop) return 'missing';
        var show = open == null ? pop.style.display !== 'block' : !!open;
        if (show) wbOpenOutline();
        else pop.style.display = 'none';
        return show ? 'open' : 'closed';
      }
    },
    omni: {
      configure: function (patch) { return omniConfigure(patch); },
      setMeta: function (m) { return omniSetMeta(m); },
      /* baseUrl only; the token stays internal (it gates file streaming).
       * wsRoot is not secret (a workspace dir path, feeds link resolution) */
      meta: function () {
        return omniMeta ? { baseUrl: omniMeta.baseUrl, wsRoot: omniMeta.wsRoot || null } : null;
      },
      linkTarget: function () { return omniCfg.linkTarget; },
      stats: function () { return { urls: omniCounts.urls, paths: omniCounts.paths, tracked: omniTracked.length, enabled: omniCfg.enabled }; },
      scan: function () { omniScan(); return omniCounts; },
      open: function (raw) {
        var s = String(raw || '').trim();
        if (/^https?:\/\//i.test(s)) { omniExternalOpen(s); return 'url'; }
        return omniRoutePath({ type: 'path', raw: s, path: s });
      },
      apps: function () { return omniOpenApps.slice(); },
      refreshApps: function () { return omniFetchOpenApps(true); },
      openWith: function (raw, appId, line, col) {
        var s = String(raw || '').trim();
        return omniOpenWith({ type: 'path', raw: s, path: s }, appId, line, col);
      },
      panel: {
        open: function (raw) {
          var s = String(raw || '').trim();
          if (!omniMeta) return 'no-meta';
          var url = omniViewerUrl({ type: 'path', raw: s, path: s });
          omniOpenPanel(url, s);
          return 'open';
        },
        close: function () { omniClosePanel(); return 'closed'; },
        toggle: function (raw) {
          var p = document.getElementById('zprism-omni-panel');
          if (p && p.style.display === 'flex') return omniClosePanel();
          return this.open(raw);
        }
      },
      contextUrl: function (sid) { return omniContextUrl(sid); },
      openContext: function (sid) { return omniOpenContext(sid); },
      /* diagnostics: hit-test probe + closure wiring state */
      _debug: function (x, y) {
        var hit = omniHitTest(x, y);
        return {
          wired: omni._wired || false,
          hit: hit ? { type: hit.type, raw: hit.raw } : null,
          tracked: omniTracked.slice(0, 6).map(function (t) {
            return { type: t.type, raw: (t.raw || '').slice(0, 40), live: t.node && t.node.isConnected };
          }),
          caret: (function () {
            try {
              var pr = document.caretRangeFromPoint(x, y);
              return pr ? { off: pr.startOffset, isText: pr.startContainer.nodeType === 3 } : null;
            } catch (e) { return 'err:' + e.message; }
          })(),
          styleCount: document.querySelectorAll('#zprism-omni-style').length
        };
      }
    },
    thought: {
      get: function () {
        return {
          mode: thMode, engine: thEngine, trigger: thTrigger, expanded: thExpanded,
          active: thActive, skipped: thSkip,
          buffered: thBuf.length, lines: thLines.length, queued: thQueue.length,
          busy: thBusy, ticker: thCurTicker.length, gateway: !!(omniMeta && omniMeta.baseUrl),
          svc: thSvc.state, cycleId: thSvc.cycleId, headDropped: thHeadDropped, gaps: thGaps
        };
      },
      /* current task ownership + the recovery action this window may take */
      task: function () { return thTaskState(); },
      cancelTask: function () { return thCancelTask(); },
      /* the shared entry: the subtitle hint and the card pill both land here, so
       * one in-flight promise dedupes a double click and no caller posts its own
       * text (thRetryNow only ever re-sends the queued chunk of its own cycle) */
      retryTask: function () { return thRetryTask(); },
      /* set({mode, engine, trigger}) with validation; cycle() walks the display modes */
      set: function (patch) {
        if (patch && patch.mode != null) {
          if (patch.mode === 'off' || patch.mode === 'bilingual' || patch.mode === 'immersive') thMode = patch.mode;
        }
        if (patch && patch.engine != null) thSetEngine(patch.engine);
        if (patch && patch.trigger != null) thSetTrigger(patch.trigger);
        thSavePrefs();
        if (thMode === 'off') { thStopQueue(); thHide(); }
        return thSettingsApiGet();
      },
      cycle: function () { thCycleMode(); return thSettingsApiGet(); },
      setEngine: function (e) { return this.set({ engine: e }); },
      stats: function () {
        return { seg: thStats.segments, req: thStats.requests, cacheHit: thStats.cacheHits, fails: thStats.fails, chars: thStats.charsIn, skipped: thStats.skipped, trigger: thTrigger, buffered: thBuf.length, expanded: thExpanded, lastError: thLastError, lines: thLines, waited: thStats.waited, stopped: thStats.stopped, cancelled: thStats.cancelled, retries: thStats.retries };
      },
      /* test-only force trigger of the expand-mode on-demand translation
       * (production UI relies on the tick's container presence check) */
      flushExpand: function () {
        if (thTrigger !== 'expand') return 'not-expand';
        thExpandTrigger();
        return 'ok';
      },
      probe: function () { return thProbe(); },
      probeState: function () { return thProbeState(); },
      scan: function () { thoughtTick(); return this.get(); }
    },
    setCustomCss: function (p) { return setCustomCss(p); },
    getCustomCss: function () { return getCustomCssState(); },
    /* daemon-pushed config.json snapshot (P1 bridge): the settings card's
     * daemon-key rows read it through spCfgGet; the daemon re-pushes after
     * every outbox consumption and each data cycle */
    config: {
      setSnapshot: function (s) {
        if (!s || typeof s !== 'object' || Array.isArray(s)) return spCfgSnap;
        spCfgSnap = s;
        /* settle the receipt state machine even with the settings card
         * unmounted: pending overrides and a waiting ack must resolve against
         * this snapshot now, or an override pinned by a closed card would
         * answer every later getter with a stale value */
        if (typeof spCfgSettle === 'function') spCfgSettle();
        // a fresh snapshot is newer truth than any acked override (it also
        // carries hand-edits to config.json); keep overrides only for keys
        // with an in-flight patch — those may still land after this snapshot
        var inflight = {};
        for (var id in spCfgPending) {
          var ks = spCfgPending[id].keys;
          for (var i = 0; i < ks.length; i++) inflight[ks[i]] = true;
        }
        for (var k in spCfgLocal) if ((k in s) && !inflight[k]) delete spCfgLocal[k];
        if (typeof spSync === 'function') spSync();
        // a hand-edit to config.json lands here before the next HUD render
        if (typeof hudWidthSync === 'function') hudWidthSync();
        return spCfgSnap;
      },
      snapshot: function () { return spCfgSnap; }
    },
    beam: {
      get: function () { return beamMode; },
      set: function (m) { return setBeamMode(m); },
      state: function () { return beamDiagnostics(); },
      refresh: function () { beamSync(true); return beamDiagnostics(); }
    },
    rim: {
      get: function () { return rimMode; },
      set: function (m) { return setRimMode(m); },
      state: function () { return rimDiagnostics(); },
      refresh: function () { rimSync(true); return rimDiagnostics(); }
    },
    aura: {
      /* persistent static composer under-glow (C 同源分层): get/set the
       * on/off pref, state() = auraDiagnostics() (running/alpha budget
       * coefficients), refresh() re-syncs the static layer in place */
      get: function () { return auraMode; },
      set: function (m) { return setAuraMode(m); },
      state: function () { return auraDiagnostics(); },
      refresh: function () { auraSync(true); return auraDiagnostics(); }
    },
    view: {
      /* host view gate (19d): covered() = full-page settings/automations route
       * active; sync() forces the poll body so tests skip the 1 s interval */
      covered: function () { return viewCovered; },
      sync: function () { viewGateSync(); return viewCovered; }
    },
    unread: {
      configure: function (p) { return unreadConfigure(p); },
      state: function () { return { enabled: unreadEnabled, count: unreadCount, title: document.title }; },
      clear: function () { return unreadClear(); },
      sync: function () { return workSync(); }
    },
    draft: {
      flush: function () { return draftFlushNow(); },
      restore: function () { return draftCheckRestore(); },
      list: function () { return draftReadMap(); }
    },
    isWorking: function () { return zpIsAgentWorking(); },
    openUsage: function () {
      try { window.open(usageUrl, '_blank'); } catch (e) {}
      return usageUrl;
    },
    /* hide = collapse to the gem pebble (zp-hidden class), never display:none:
     * an invisible state needs a visible way back — the pebble IS the affordance.
     * vanish = fully hidden (zp-gone → display:none) via the settings switch;
     * that same switch is the documented way back. */
    hide: function () {
      hideResetTip();
      var hud = document.getElementById('zprism-hud');
      if (hud) {
        hud.classList.remove('zp-gone');
        hud.classList.add('zp-hidden');
      }
      try { localStorage.setItem(LS_HUD_HIDDEN_KEY, '1'); } catch (e) {}
      try { localStorage.removeItem(LS_HUD_GONE_KEY); } catch (e) {}
      if (typeof spSync === 'function') spSync(); // settings-page card switch follows
      renderHudChrome();
    },
    show: function () {
      hideResetTip();
      var hud = document.getElementById('zprism-hud');
      if (hud) {
        hud.classList.remove('zp-hidden');
        hud.classList.remove('zp-gone');
      }
      try { localStorage.removeItem(LS_HUD_HIDDEN_KEY); } catch (e) {}
      try { localStorage.removeItem(LS_HUD_GONE_KEY); } catch (e) {}
      if (typeof spSync === 'function') spSync(); // settings-page card switch follows
      renderHudChrome();
    },
    vanish: function () {
      hideResetTip();
      var hud = document.getElementById('zprism-hud');
      if (hud) {
        hud.classList.remove('zp-hidden');
        hud.classList.add('zp-gone');
      }
      try { localStorage.setItem(LS_HUD_GONE_KEY, '1'); } catch (e) {}
      try { localStorage.removeItem(LS_HUD_HIDDEN_KEY); } catch (e) {}
      if (typeof spSync === 'function') spSync(); // settings-page card switch follows
      renderHudChrome();
    },
    /* native settings page card (19b/19c): open the host settings page
     * steered to the PRISM card, mount/sync it for tests, and drive the
     * settings-center primitives (tab / preset / export / import / reset) */
    settings: {
      open: function () { return typeof spOpenNative === 'function' ? spOpenNative() : 'missing'; },
      mount: function () {
        if (typeof spMountAttempt === 'function') spMountAttempt();
        return Boolean(document.getElementById('zprism-settings-card'));
      },
      present: function () { return Boolean(document.getElementById('zprism-settings-card')); },
      refresh: function () {
        if (typeof spSync === 'function') spSync();
        return Boolean(document.getElementById('zprism-settings-card'));
      },
      /* tab getter/setter — no arg reads, otherwise sets (invalid → current) */
      tab: function (t) {
        if (typeof spGetTab !== 'function') return null;
        if (t == null) return spGetTab();
        return spSetTab(t);
      },
      preset: function (n) { return typeof spApplyPreset === 'function' ? spApplyPreset(n) : 'missing'; },
      /* HUD panel width (hudWidth bridge key): no arg reads the effective px,
       * otherwise sets it — paints the panel now and enqueues through the
       * same bridge path the settings-card stepper uses. */
      hudWidth: function (px) {
        if (px != null && typeof zpHudSetWidth === 'function') zpHudSetWidth(px);
        return typeof spCfgGet === 'function' ? spCfgGet('hudWidth') : null;
      },
      exportPrefs: function () { return typeof spExportSettings === 'function' ? spExportSettings() : null; },
      importPrefs: function (s) {
        return typeof spImportSettings === 'function' ? spImportSettings(s) : { ok: false, error: 'missing' };
      },
      resetPrefs: function () {
        return typeof spResetSettings === 'function' ? spResetSettings() : { ok: false, error: 'missing' };
      },
      /* P3 font override axes (19e): fonts() = live state read;
       * fontDiagnostics() = per-axis mode/len + injected-style presence;
       * setFont(axis, mode[, stack]) flips a mode or commits a new stack
       * (illegal stack → 'invalid', axis falls back to host) */
      fonts: function () {
        return typeof zpFontApiState === 'function' ? zpFontApiState() : null;
      },
      fontDiagnostics: function () {
        return typeof zpFontDiagnostics === 'function' ? zpFontDiagnostics() : null;
      },
      setFont: function (axis, m, v) {
        return typeof zpFontApiSet === 'function' ? zpFontApiSet(axis, m, v) : 'missing';
      },
      /* perf: on-demand render checkup (19f). state() = fold/arm/run/verdict
       * summary; arm() flips the arm flag for the next cover→chat edge;
       * run(force) starts the 10s burst now (force skips the flip, which is
       * what app/tools/perf-diag-test.mjs uses); stop() closes a burst early;
       * reset() drops the arm flag and the result (the fold state stays where the
       * user left it; nothing is ever persisted) */
      perf: {
        state: function () {
          return typeof pdDiagnostics === 'function' ? pdDiagnostics() : { unavailable: true };
        },
        arm: function () {
          return typeof pdArm === 'function' ? pdArm() : 'missing';
        },
        open: function (v) {
          if (typeof pdApiSetOpen !== 'function') return 'missing';
          return v == null ? pdToggleOpen() : pdApiSetOpen(v);
        },
        run: function (force) {
          return typeof pdApiRun === 'function' ? pdApiRun(force) : { unavailable: true };
        },
        /* pure accessors so the verdict thresholds and the sourceURL
         * attribution class stay single-sourced (suite + probes reuse them) */
        verdict: function (p95, gt100) {
          return typeof pdApiVerdict === 'function' ? pdApiVerdict(p95, gt100) : 'missing';
        },
        classify: function (sourceURL) {
          return typeof pdClassSrc === 'function' ? pdClassSrc(sourceURL) : 'missing';
        },
        stop: function () {
          return typeof pdApiStop === 'function' ? pdApiStop() : { unavailable: true };
        },
        reset: function () {
          return typeof pdApiReset === 'function' ? pdApiReset() : { unavailable: true };
        },
        summary: function () {
          return typeof pdSummaryText === 'function' ? pdSummaryText() : '';
        },
      },
      /* modDiag: the capability check sub-card (19g, C2). state() = fold flag,
       * counts and the version evidence as the badge reads it; open(v) mirrors
       * the click route for scripted expansion (assertions still have to read
       * the real DOM); probe() reuses the one /health path the subtitle card
       * already owns; summary() is the desensitized copy payload; reason(r)
       * publishes the category→sentence map so nothing re-implements it. */
      modDiag: {
        state: function () {
          return typeof mdDiagnostics === 'function' ? mdDiagnostics() : { unavailable: true };
        },
        open: function (v) {
          if (typeof mdApiSetOpen !== 'function') return 'missing';
          return v == null ? mdToggleOpen() : mdApiSetOpen(v);
        },
        probe: function () { return typeof mdRunProbe === 'function' ? mdRunProbe() : 'missing'; },
        reset: function () {
          if (typeof mdReset === 'function') mdReset();
          if (typeof mdSyncDom === 'function') mdSyncDom();
          return typeof mdDiagnostics === 'function' ? mdDiagnostics() : { unavailable: true };
        },
        summary: function () { return typeof mdSummaryText === 'function' ? mdSummaryText() : ''; },
        reason: function (r) { return typeof mdReasonTxt === 'function' ? mdReasonTxt(r) : ''; },
      }
    }
  };
  /* ---- native settings page card (upstream-aligned) -------------------- */
  /* ZCode's own settings page ([data-testid="settings-page"], a full-page
   * route in this same renderer) hosts a nav + content layout that React
   * re-renders per section. Like the upstream suite, we parasite-mount one
   * branded card at the tail of the host "Appearance" section (nav testid
   * settings-section-nav-appearance, stable across locales) and re-mount
   * idempotently whenever React wipes it. The old HUD float settings panel
   * is retired: both HUD ⚙ and the vial popover gear jump here instead.
   *
   * Row definitions, presets and the export/import whitelist live in
   * 19c-settings-schema.js; this module keeps mounting, rendering, sync and
   * the tab/preset/config-footnote interactions. Controls follow the C
   * mixed layout (upstream §6): native <select> for long enums, segmented
   * pills for 3–4 short options, two-segment toggles for 2 options, a
   * slide switch for booleans and a stepper for the numeric row. Each
   * control container keeps its legacy #zp-sc-* id and carries the current
   * value in data-value, so readers never depend on the control type.
 * Tab choice, card fold state, scene presets, dependency dimming, the
 * dark-host light-theme hint, config export/import/reset and the about
 * section are all covered here. The P1 config bridge rides the same card:
 * the seven config.json rows write optimistic patches into
 * __zprism-cfg-outbox and this tick repaints their descriptions from
 * __zprism-cfg-ack receipts (saving → saved/failed). */

  var LS_SET_OPEN_KEY = '__zprism-settings-open'; // card fold state '0'|'1' (default open)
  var SET_TICK_MS = 1000; // placement poll; 700/900ms periods are forbidden by persist-orphan F1
  var setCardNavSel = '[data-testid="settings-section-nav-appearance"]';
  var setCardPageSel = '[data-testid="settings-page"]';
  var spDiagOpen = false;   // thought diagnostics sub-card fold state (default folded)
  var spDiagProbed = false; // auto-probe once on first expand per card mount

  function spMouseClick(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    var o = {
      bubbles: true, cancelable: true, button: 0,
      clientX: r.x + r.width / 2, clientY: r.y + r.height / 2,
      pointerId: 1, pointerType: 'mouse', isPrimary: true,
    };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.dispatchEvent(new MouseEvent('click', o));
    return true;
  }

  function spEnsureStyle() {
    var old = document.getElementById('zprism-settings-style');
    if (old) old.remove();
    var st = document.createElement('style');
    st.id = 'zprism-settings-style';
    st.textContent =
      '#zprism-settings-card{border:1px solid var(--color-border,#27272a);border-radius:12px;' +
      'background:var(--color-card,#18181b);color:var(--color-foreground,#e5e5e5);overflow:hidden;font-size:13px;line-height:1.5}' +
      '#zprism-settings-card .zp-sc-head{display:flex;align-items:center;gap:7px;padding:12px 16px;cursor:pointer;' +
      'user-select:none;-webkit-user-select:none;border-bottom:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-head:hover{background:var(--color-surface-hover,rgba(255,255,255,.06))}' +
      '#zprism-settings-card.zp-sc-folded .zp-sc-head{border-bottom-color:transparent}' +
      '#zprism-settings-card .zp-sc-gem{color:var(--color-brand,#2dd4bf);font-weight:700}' +
      '#zprism-settings-card .zp-sc-title{font-weight:600;letter-spacing:.02em}' +
      '#zprism-settings-card .zp-sc-ver{font:10px/1.4 ui-monospace,Menlo,monospace;color:var(--color-foreground-subtle,#a1a1aa);' +
      'padding:1px 7px;border:1px solid var(--color-border,#27272a);border-radius:999px}' +
      '#zprism-settings-card .zp-sc-sum{margin-left:auto;min-width:0;font-size:12px;color:var(--color-foreground-subtle,#a1a1aa);' +
      'white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '#zprism-settings-card .zp-sc-chev{margin-left:2px;width:14px;height:14px;position:relative;flex:none;transition:transform .18s ease}' +
      '#zprism-settings-card .zp-sc-chev::after{content:"";position:absolute;left:3px;top:4px;width:7px;height:7px;' +
      'border-right:1.7px solid var(--color-foreground-subtle,#a1a1aa);border-bottom:1.7px solid var(--color-foreground-subtle,#a1a1aa);' +
      'transform:rotate(45deg)}' +
      '#zprism-settings-card.zp-sc-folded .zp-sc-chev{transform:rotate(-90deg)}' +
      '#zprism-settings-card .zp-sc-body{display:block;padding-bottom:6px}' +
      '#zprism-settings-card.zp-sc-folded .zp-sc-body{display:none}' +
      '#zprism-settings-card .zp-sc-desc{padding:10px 16px 4px;color:var(--color-foreground-subtle,#a1a1aa);font-size:12px}' +
      '#zprism-settings-card .zp-sc-presets{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:8px 16px 4px}' +
      '#zprism-settings-card .zp-sc-plab{margin-right:2px;font-size:11px;font-weight:700;letter-spacing:.08em;' +
      'color:var(--color-foreground-subtle,#a1a1aa)}' +
      '#zprism-settings-card .zp-sc-pill{appearance:none;-webkit-appearance:none;font:inherit;font-size:12px;padding:4px 12px;' +
      'border-radius:999px;cursor:pointer;color:var(--color-foreground-subtle,#a1a1aa);background:transparent;' +
      'border:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-pill:hover{color:var(--color-foreground,#e5e5e5);border-color:var(--color-input-border-hover,#52525b)}' +
      '#zprism-settings-card .zp-sc-pill.zp-sc-on{color:var(--color-foreground,#e5e5e5);' +
      'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 52%,transparent);' +
      'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 15%,transparent)}' +
      '#zprism-settings-card .zp-sc-tabs{display:flex;flex-wrap:wrap;gap:4px;padding:8px 16px 14px}' +
      '#zprism-settings-card .zp-sc-tab{appearance:none;-webkit-appearance:none;border:none;background:transparent;cursor:pointer;' +
      'font:inherit;font-size:12px;font-weight:600;padding:4px 12px;border-radius:999px;' +
      'color:var(--color-foreground-subtle,#a1a1aa)}' +
      '#zprism-settings-card .zp-sc-tab:hover{color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-settings-card .zp-sc-tab[aria-selected="true"]{background:var(--color-surface-hover,rgba(255,255,255,.06));' +
      'color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-settings-card .zp-sc-group{margin:0 16px 12px;border:1px solid var(--color-border,#27272a);border-radius:10px;' +
      'overflow:hidden;background:color-mix(in srgb,var(--color-input,#1f1f23) 28%,transparent)}' +
      '#zprism-settings-card .zp-sc-group-t{padding:8px 12px;font-size:11px;font-weight:700;letter-spacing:.08em;' +
      'color:var(--color-foreground-subtle,#a1a1aa);border-bottom:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px;align-items:center;' +
      'padding:11px 14px}' +
      '#zprism-settings-card .zp-sc-row + .zp-sc-row{border-top:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-lab{font-weight:500}' +
      '#zprism-settings-card .zp-sc-dsc{margin-top:2px;color:var(--color-foreground-subtle,#a1a1aa);font-size:12px}' +
      '#zprism-settings-card .zp-sc-dsc.zp-sc-warn{color:var(--color-brand,#2dd4bf);font-weight:500}' +
      '#zprism-settings-card .zp-sc-dsc.zp-sc-err{color:var(--color-destructive,#ef4444);font-weight:500}' +
      '#zprism-settings-card .zp-sc-row.zp-sc-dim{opacity:.55}' +
      '#zprism-settings-card .zp-sc-selwrap{position:relative;width:192px;max-width:100%}' +
      '#zprism-settings-card .zp-sc-sel{appearance:none;-webkit-appearance:none;box-sizing:border-box;width:100%;height:32px;' +
      'padding:0 26px 0 10px;border-radius:8px;border:1px solid var(--color-input-border,#3f3f46);' +
      'background:var(--color-input,#1f1f23);color:var(--color-foreground,#e5e5e5);font:inherit;font-size:12px;cursor:pointer;outline:none}' +
      '#zprism-settings-card .zp-sc-sel:hover{border-color:var(--color-input-border-hover,#52525b)}' +
      '#zprism-settings-card .zp-sc-sel:focus-visible{border-color:var(--color-input-border-focused,var(--color-brand,#2dd4bf))}' +
      '#zprism-settings-card .zp-sc-selwrap::after{content:"";position:absolute;right:9px;top:50%;width:7px;height:7px;' +
      'pointer-events:none;border-right:1.6px solid var(--color-foreground-subtle,#a1a1aa);' +
      'border-bottom:1.6px solid var(--color-foreground-subtle,#a1a1aa);transform:translateY(-70%) rotate(45deg)}' +
      '#zprism-settings-card .zp-sc-seg{display:inline-flex;flex-wrap:wrap;gap:2px;max-width:100%;padding:2px;border-radius:999px;' +
      'border:1px solid var(--color-border,#27272a);background:color-mix(in srgb,var(--color-input,#1f1f23) 72%,transparent)}' +
      '#zprism-settings-card .zp-sc-seg button{appearance:none;-webkit-appearance:none;border:none;background:transparent;cursor:pointer;' +
      'font:inherit;font-size:12px;font-weight:500;padding:4px 11px;border-radius:999px;' +
      'color:var(--color-foreground-subtle,#a1a1aa);white-space:nowrap}' +
      '#zprism-settings-card .zp-sc-seg button:hover{color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-settings-card .zp-sc-seg button[aria-pressed="true"]{color:var(--color-foreground,#e5e5e5);' +
      'background:linear-gradient(180deg,color-mix(in srgb,var(--color-brand,#2dd4bf) 24%,transparent),' +
      'color-mix(in srgb,var(--color-brand,#2dd4bf) 13%,transparent));' +
      'box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent)}' +
      '#zprism-settings-card .zp-sc-dual{position:relative;display:inline-grid;grid-auto-flow:column;grid-auto-columns:1fr;' +
      'padding:2px;border-radius:999px;border:1px solid var(--color-border,#27272a);background:var(--color-input,#1f1f23)}' +
      '#zprism-settings-card .zp-sc-dual::before{content:"";position:absolute;top:2px;bottom:2px;left:2px;width:calc(50% - 2px);' +
      'border-radius:999px;background:var(--color-surface-hover,rgba(255,255,255,.06));transition:transform .16s ease}' +
      '#zprism-settings-card .zp-sc-dual[data-active="1"]::before{transform:translateX(100%)}' +
      '#zprism-settings-card .zp-sc-dual button{position:relative;appearance:none;-webkit-appearance:none;border:none;' +
      'background:transparent;cursor:pointer;font:inherit;font-size:12px;padding:4px 12px;border-radius:999px;' +
      'color:var(--color-foreground-subtle,#a1a1aa);white-space:nowrap}' +
      '#zprism-settings-card .zp-sc-dual button:hover{color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-settings-card .zp-sc-dual button[aria-pressed="true"]{color:var(--color-foreground,#e5e5e5);font-weight:600}' +
      '#zprism-settings-card .zp-sc-steps{display:flex;align-items:center;gap:6px}' +
      '#zprism-settings-card .zp-sc-step{appearance:none;-webkit-appearance:none;box-sizing:border-box;width:26px;height:26px;' +
      'border-radius:8px;border:1px solid var(--color-input-border,#3f3f46);background:var(--color-input,#1f1f23);' +
      'color:var(--color-foreground,#e5e5e5);cursor:pointer;text-align:center;font:13px/22px ui-monospace,Menlo,monospace;padding:0}' +
      '#zprism-settings-card .zp-sc-step:hover{border-color:var(--color-input-border-hover,#52525b)}' +
      '#zprism-settings-card .zp-sc-step:disabled{opacity:.4;cursor:default}' +
      '#zprism-settings-card .zp-sc-fmin{min-width:52px;text-align:center;font:12px/22px ui-monospace,Menlo,monospace;' +
      'font-variant-numeric:tabular-nums}' +
      '#zprism-settings-card .zp-sc-sw{appearance:none;-webkit-appearance:none;box-sizing:border-box;width:38px;height:22px;' +
      'border-radius:999px;background:var(--color-input,#1f1f23);border:1px solid var(--color-border,#27272a);' +
      'position:relative;cursor:pointer;margin:0;justify-self:end;transition:background .15s ease,border-color .15s ease}' +
      '#zprism-settings-card .zp-sc-sw::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;' +
      'border-radius:50%;background:var(--color-foreground-subtle,#a1a1aa);transition:transform .15s ease,background .15s ease}' +
      '#zprism-settings-card .zp-sc-sw:checked{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 75%,transparent);' +
      'border-color:var(--color-brand,#2dd4bf)}' +
      '#zprism-settings-card .zp-sc-sw:checked::after{transform:translateX(16px);background:var(--color-background,#0a0a0a)}' +
      '#zprism-settings-card .zp-sc-cfg{padding:12px 14px;display:grid;gap:6px}' +
      '#zprism-settings-card .zp-sc-cfgbar{display:flex;flex-wrap:wrap;gap:8px;margin-top:2px}' +
      '#zprism-settings-card .zp-sc-pillbtn{appearance:none;-webkit-appearance:none;font:inherit;font-size:12px;padding:4px 12px;' +
      'border-radius:999px;cursor:pointer;color:var(--color-foreground,#e5e5e5);background:var(--color-input,#1f1f23);' +
      'border:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-pillbtn:hover{border-color:var(--color-input-border-hover,#52525b)}' +
      '#zprism-settings-card .zp-sc-diag-k{font-size:11px;color:var(--color-foreground-subtle,#a1a1aa);' +
      'margin-right:6px;white-space:nowrap}' +
      '#zprism-settings-card .zp-sc-cfgstatus{min-height:1em;font-size:12px;color:var(--color-brand,#2dd4bf)}' +
      '#zprism-settings-card .zp-sc-cfgstatus.zp-sc-cfg-bad{color:var(--color-destructive,#ef4444)}' +
      '#zprism-settings-card .zp-sc-io{box-sizing:border-box;width:100%;resize:vertical;font:11px/1.6 ui-monospace,Menlo,monospace;' +
      'color:var(--color-foreground,#e5e5e5);background:color-mix(in srgb,var(--color-input,#1f1f23) 70%,transparent);' +
      'border:1px solid var(--color-border,#27272a);border-radius:8px;padding:8px;min-width:0}' +
      '#zprism-settings-card .zp-sc-about{padding:12px 14px;display:grid;gap:6px;font-size:12px;' +
      'color:var(--color-foreground-subtle,#a1a1aa);border-top:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-about b{color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-settings-card .zp-sc-about code{font-size:11px;color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-settings-card .zp-sc-link{color:var(--color-brand,#2dd4bf);cursor:pointer;' +
      'border-bottom:1px dashed color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent)}' +
      '#zprism-settings-card .zp-sc-diag{border-top:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-diag-head{appearance:none;-webkit-appearance:none;width:100%;box-sizing:border-box;' +
      'display:flex;align-items:center;gap:8px;padding:10px 14px;border:none;background:transparent;color:inherit;' +
      'font:inherit;text-align:left;cursor:pointer}' +
      '#zprism-settings-card .zp-sc-diag-head:hover{background:var(--color-surface-hover,rgba(255,255,255,.06))}' +
      '#zprism-settings-card .zp-sc-diag-title{font-weight:500}' +
      '#zprism-settings-card .zp-sc-diag-badge{margin-left:auto;font:11px/1.4 ui-monospace,Menlo,monospace;' +
      'padding:1px 8px;border-radius:999px;border:1px solid var(--color-border,#27272a);' +
      'color:var(--color-foreground-subtle,#a1a1aa);white-space:nowrap}' +
      '#zprism-settings-card .zp-sc-diag-badge.zp-sc-diag-ok{color:var(--color-brand,#2dd4bf);' +
      'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent);' +
      'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent)}' +
      '#zprism-settings-card .zp-sc-diag-badge.zp-sc-diag-err{color:var(--color-destructive,#ef4444);' +
      'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 45%,transparent);' +
      'background:color-mix(in srgb,var(--color-destructive,#ef4444) 12%,transparent)}' +
      '#zprism-settings-card .zp-sc-diag-chev{width:12px;height:12px;position:relative;flex:none;transition:transform .16s ease;' +
      'transform:rotate(-90deg)}' +
      '#zprism-settings-card .zp-sc-diag-chev::after{content:"";position:absolute;left:2px;top:3px;width:6px;height:6px;' +
      'border-right:1.6px solid var(--color-foreground-subtle,#a1a1aa);border-bottom:1.6px solid var(--color-foreground-subtle,#a1a1aa);' +
      'transform:rotate(45deg)}' +
      '#zprism-settings-card .zp-sc-diag.zp-sc-diag-open .zp-sc-diag-chev{transform:rotate(0deg)}' +
      '#zprism-settings-card .zp-sc-diag-body{padding:2px 14px 12px;display:grid;gap:10px}' +
      '#zprism-settings-card .zp-sc-diag-body[hidden]{display:none}' +
      '#zprism-settings-card .zp-sc-diag-health{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;' +
      'padding:8px 10px;border-radius:8px;border:1px solid var(--color-border,#27272a);' +
      'background:color-mix(in srgb,var(--color-input,#1f1f23) 55%,transparent)}' +
      '#zprism-settings-card .zp-sc-diag-status{font-size:12px;color:var(--color-foreground-subtle,#a1a1aa);min-width:0;word-break:break-word}' +
      '#zprism-settings-card .zp-sc-diag-status.zp-sc-diag-ok{color:var(--color-brand,#2dd4bf);font-weight:500}' +
      '#zprism-settings-card .zp-sc-diag-status.zp-sc-diag-err{color:var(--color-destructive,#ef4444);font-weight:500}' +
      '#zprism-settings-card .zp-sc-diag-btn:disabled{opacity:.5;cursor:default}' +
      '#zprism-settings-card .zp-sc-diag-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}' +
      '#zprism-settings-card .zp-sc-diag-stat{padding:6px 9px;border-radius:8px;border:1px solid var(--color-border,#27272a);' +
      'background:color-mix(in srgb,var(--color-input,#1f1f23) 40%,transparent);display:flex;align-items:baseline;justify-content:space-between;gap:6px}' +
      '#zprism-settings-card .zp-sc-diag-sl{font-size:11px;color:var(--color-foreground-subtle,#a1a1aa);white-space:nowrap}' +
      '#zprism-settings-card .zp-sc-diag-sv{font:12px/1.3 ui-monospace,Menlo,monospace;font-variant-numeric:tabular-nums;' +
      'color:var(--color-foreground,#e5e5e5);font-weight:600}' +
      '#zprism-settings-card .zp-sc-diag-errbox{padding:7px 10px;border-radius:8px;border:1px solid var(--color-border,#27272a);' +
      'background:color-mix(in srgb,var(--color-input,#1f1f23) 35%,transparent);font-size:11px;display:grid;gap:2px}' +
      '#zprism-settings-card .zp-sc-diag-subt{font-size:11px;font-weight:600;color:var(--color-foreground-subtle,#a1a1aa)}' +
      '#zprism-settings-card .zp-sc-diag-errtxt{font:11px/1.45 ui-monospace,Menlo,monospace;color:var(--color-foreground-subtle,#a1a1aa);word-break:break-word}' +
      '#zprism-settings-card .zp-sc-diag-errtxt.zp-sc-diag-haserr{color:var(--color-destructive,#ef4444)}' +
      '#zprism-settings-card .zp-sc-diag-lines{display:grid;gap:5px}' +
      '#zprism-settings-card .zp-sc-diag-lhead{display:flex;align-items:center;justify-content:space-between;gap:6px}' +
      '#zprism-settings-card .zp-sc-diag-lcnt{font:11px/1.3 ui-monospace,Menlo,monospace;color:var(--color-foreground-subtle,#a1a1aa)}' +
      '#zprism-settings-card .zp-sc-diag-llist{display:grid;gap:4px;max-height:160px;overflow-y:auto}' +
      /* the capability list is 23 rows long, so it gets a taller scroll box than
       * the 8-line log list; geometry only — no new colour (guard 4) */
      '#zprism-settings-card .zp-mdiag-list{max-height:320px}' +
      '#zprism-settings-card .zp-sc-diag-empty{font-size:11px;color:var(--color-foreground-subtle,#a1a1aa);padding:4px 0}' +
      '#zprism-settings-card .zp-sc-diag-line{padding:6px 8px;border-radius:7px;border:1px solid var(--color-border,#27272a);' +
      'background:color-mix(in srgb,var(--color-input,#1f1f23) 35%,transparent);display:grid;gap:2px;font-size:11px;line-height:1.45}' +
      '#zprism-settings-card .zp-sc-diag-src{color:var(--color-foreground-subtle,#a1a1aa);word-break:break-word}' +
      '#zprism-settings-card .zp-sc-diag-dst{color:var(--color-foreground,#e5e5e5);word-break:break-word}' +
      '#zprism-settings-card.zp-sc-flash{animation:zp-sc-flash .9s ease-out 2}' +
      '@keyframes zp-sc-flash{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--color-brand,#2dd4bf) 55%,transparent)}' +
      '70%{box-shadow:0 0 0 6px transparent}100%{box-shadow:0 0 0 0 transparent}}' +
      '#zprism-settings-card .zp-sc-fontctl{display:flex;flex-direction:column;align-items:flex-end;gap:6px;min-width:0}' +
      '#zprism-settings-card .zp-sc-fontctl .zp-sc-dual::before{transform:none}' +
      '#zprism-settings-card .zp-sc-fontctl[data-active="1"] .zp-sc-dual::before{transform:translateX(100%)}' +
      '#zprism-settings-card .zp-sc-fontin{box-sizing:border-box;width:260px;max-width:100%;height:30px;padding:0 9px;' +
      'border-radius:8px;border:1px solid var(--color-input-border,#3f3f46);background:var(--color-input,#1f1f23);' +
      'color:var(--color-foreground,#e5e5e5);font:12px/1.3 ui-monospace,Menlo,monospace;outline:none}' +
      '#zprism-settings-card .zp-sc-fontin:focus{border-color:var(--color-input-border-focused,var(--color-brand,#2dd4bf))}' +
      '#zprism-settings-card .zp-sc-fontin.zp-sc-font-bad{border-color:var(--color-destructive,#ef4444)}' +
      '#zprism-settings-card .zp-sc-fontin[hidden]{display:none}' +
      '@media (max-width:860px){#zprism-settings-card .zp-sc-row{grid-template-columns:1fr}' +
      '#zprism-settings-card .zp-sc-diag-grid{grid-template-columns:repeat(2,minmax(0,1fr))}' +
      '#zprism-settings-card .zp-sc-fontctl{align-items:stretch}' +
      '#zprism-settings-card .zp-sc-selwrap,#zprism-settings-card .zp-sc-sw,#zprism-settings-card .zp-sc-seg,' +
      '#zprism-settings-card .zp-sc-dual,#zprism-settings-card .zp-sc-steps{justify-self:start}}';
    document.documentElement.appendChild(st);
  }

  /* ---- HTML assembly (schema-driven) ----------------------------------- */

  function spControlHtml(r) {
    if (r.kind === 'steps') {
      // row-parameterized stepper: bounds/step/unit and the aria labels all come
      // from the row, so 折叠 and 面板宽度 share one control with different
      // domains. The value span id derives from the row id (never global).
      var curV = Number(r.get());
      return '<span class="zp-sc-steps" id="' + r.id + '" data-value="' + curV + '">' +
        '<button type="button" class="zp-sc-step" data-step="-1" aria-label="' + wbEsc(uiT(r.decLab)) + '">&minus;</button>' +
        '<span class="zp-sc-fmin" id="' + r.id + '-val">' + curV + wbEsc(r.unit) + '</span>' +
        '<button type="button" class="zp-sc-step" data-step="1" aria-label="' + wbEsc(uiT(r.incLab)) + '">+</button></span>';
    }
    var labEsc = wbEsc(uiT(r.lab));
    if (r.kind === 'switch') {
      return '<input type="checkbox" class="zp-sc-sw" id="' + r.id + '" aria-label="' + labEsc + '"' +
        (r.get() ? ' checked' : '') + ' />';
    }
    if (r.kind === 'select') {
      var opts = r.opts(), cur = String(r.get());
      var h = '<span class="zp-sc-selwrap" id="' + r.id + '" data-value="' + cur + '">' +
        '<select class="zp-sc-sel" aria-label="' + labEsc + '">';
      for (var i = 0; i < opts.length; i++) {
        h += '<option value="' + opts[i].v + '"' + (String(opts[i].v) === cur ? ' selected' : '') + '>' +
          wbEsc(opts[i].t) + '</option>';
      }
      return h + '</select></span>';
    }
    var cls = r.kind === 'dual' ? 'zp-sc-dual' : 'zp-sc-seg';
    if (r.kind === 'dual' && r.font && typeof zpFontControlHtml === 'function') {
      return zpFontControlHtml(r); // dual+font composite: toggle + inline stack input (19e)
    }
    var opts2 = r.opts(), cur2 = String(r.get()), idx = 0;
    var h2 = '<span class="' + cls + '" id="' + r.id + '" role="group" aria-label="' + labEsc +
      '" data-value="' + cur2 + '"';
    if (r.kind === 'dual') {
      for (var q = 0; q < opts2.length; q++) if (String(opts2[q].v) === cur2) idx = q;
      h2 += ' data-active="' + idx + '"';
    }
    h2 += '>';
    for (var j = 0; j < opts2.length; j++) {
      h2 += '<button type="button" data-v="' + opts2[j].v + '" aria-pressed="' +
        (String(opts2[j].v) === cur2 ? 'true' : 'false') + '">' + wbEsc(opts2[j].t) + '</button>';
    }
    return h2 + '</span>';
  }

  function spRowHtml(r) {
    return '<div class="zp-sc-row" data-row="' + r.id + '">' +
      '<div><div class="zp-sc-lab">' + wbEsc(uiT(r.lab)) + '</div>' +
      '<div class="zp-sc-dsc" data-dsc="' + r.id + '">' + wbEsc(uiT(r.dsc)) + '</div></div>' +
      spControlHtml(r) + '</div>';
  }

  function spCfgHtml() {
    return '<div class="zp-sc-cfg">' +
      '<div class="zp-sc-lab">' + wbEsc(uiT('cfgLab')) + '</div>' +
      '<div class="zp-sc-dsc">' + wbEsc(uiT('cfgDesc')) + '</div>' +
      '<div class="zp-sc-cfgbar">' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="export">' + wbEsc(uiT('cfgExport')) + '</button>' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="import">' + wbEsc(uiT('cfgImport')) + '</button>' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="reset">' + wbEsc(uiT('cfgReset')) + '</button>' +
      '</div>' +
      '<div class="zp-sc-cfgstatus" id="zp-sc-cfg-status" role="status"></div>' +
      '<textarea class="zp-sc-io" id="zp-sc-export-text" rows="10" readonly spellcheck="false" hidden aria-label="' +
      wbEsc(uiT('cfgExport')) + '"></textarea>' +
      '<div class="zp-sc-cfgbar" id="zp-sc-export-bar" hidden>' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="copy">' + wbEsc(uiT('cfgCopy')) + '</button></div>' +
      '<textarea class="zp-sc-io" id="zp-sc-import-text" rows="6" spellcheck="false" hidden aria-label="' +
      wbEsc(uiT('cfgImport')) + '" placeholder="' + wbEsc(uiT('cfgImportHint')) + '"></textarea>' +
      '<div class="zp-sc-cfgbar" id="zp-sc-import-bar" hidden>' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="apply">' + wbEsc(uiT('cfgApply')) + '</button></div>' +
      '</div>';
  }

  function spAboutHtml() {
    var hash = PRISM_HASH ? '<code>' + wbEsc(PRISM_HASH) + '</code>' : '';
    return '<div class="zp-sc-about">' +
      '<div><b>PRISM v' + PRISM_VERSION + '</b>' + (hash ? ' · ' + wbEsc(uiT('aboutBuilt')) + ' ' + hash : '') +
      ' · launchd + CDP</div>' +
      '<div>' + wbEsc(uiT('aboutRepoLab')) + ' <span class="zp-sc-link" role="link" tabindex="0" data-link="repo">github.com/Acfufu/zcode-prism</span>' +
      ' · ' + wbEsc(uiT('aboutDocLab')) + ' <span class="zp-sc-link" role="link" tabindex="0" data-link="doc">README.md</span></div>' +
      '<div>' + wbEsc(uiT('aboutLicense')) + '</div>' +
      '<div>' + wbEsc(uiT('aboutCredits')) + '</div>' +
      '</div>';
  }

  function spThoughtDiagHtml() {
    var stats = [
      ['seg', 'thDiagStatSeg'],
      ['req', 'thDiagStatReq'],
      ['cacheHit', 'thDiagStatCache'],
      ['fails', 'thDiagStatFails'],
      ['chars', 'thDiagStatChars'],
      ['skipped', 'thDiagStatSkip'],
    ];
    var cells = '';
    for (var i = 0; i < stats.length; i++) {
      cells += '<div class="zp-sc-diag-stat">' +
        '<span class="zp-sc-diag-sl">' + wbEsc(uiT(stats[i][1])) + '</span>' +
        '<span class="zp-sc-diag-sv" data-diag-stat="' + stats[i][0] + '">0</span></div>';
    }
    return '<div class="zp-sc-diag' + (spDiagOpen ? ' zp-sc-diag-open' : '') + '" data-diag="root">' +
      '<button type="button" class="zp-sc-diag-head" data-diag="toggle" aria-expanded="' + (spDiagOpen ? 'true' : 'false') + '">' +
      '<span class="zp-sc-diag-title">' + wbEsc(uiT('thDiagTitle')) + '</span>' +
      '<span class="zp-sc-diag-badge" data-diag="badge">' + wbEsc(uiT('thDiagIdle')) + '</span>' +
      '<span class="zp-sc-diag-chev" aria-hidden="true"></span></button>' +
      '<div class="zp-sc-diag-body" data-diag="body"' + (spDiagOpen ? '' : ' hidden') + '>' +
      '<div class="zp-sc-diag-health">' +
      '<span class="zp-sc-diag-k">' + wbEsc(uiT('thDiagLocal')) + '</span>' +
      '<span class="zp-sc-diag-status" data-diag="status" data-state="idle" role="status">' + wbEsc(uiT('thDiagIdle')) + '</span>' +
      '<button type="button" class="zp-sc-pillbtn zp-sc-diag-btn" data-diag="reprobe">' + wbEsc(uiT('thDiagReprobe')) + '</button>' +
      '</div>' +
      /* a second row, because /health answers a different question than the
       * channel does: a reachable local gateway never proves the free upstream
       * recovered, and the recovery action belongs to this row (T4) */
      '<div class="zp-sc-diag-health">' +
      '<span class="zp-sc-diag-k">' + wbEsc(uiT('thDiagUpstream')) + '</span>' +
      '<span class="zp-sc-diag-status" data-diag="upstream" data-state="idle" role="status">' + wbEsc(uiT('thDiagUpIdle')) + '</span>' +
      '<button type="button" class="zp-sc-pillbtn zp-sc-diag-btn" data-diag="retry" disabled>' + wbEsc(uiT('thDiagRetry')) + '</button>' +
      '</div>' +
      '<div class="zp-sc-diag-grid" data-diag="stats">' + cells + '</div>' +
      '<div class="zp-sc-diag-errbox">' +
      '<div class="zp-sc-diag-subt">' + wbEsc(uiT('thDiagLastErr')) + '</div>' +
      '<div class="zp-sc-diag-errtxt" data-diag="lastError">' + wbEsc(uiT('thDiagNone')) + '</div></div>' +
      '<div class="zp-sc-diag-lines" data-diag="lines">' +
      '<div class="zp-sc-diag-lhead"><span class="zp-sc-diag-subt">' + wbEsc(uiT('thDiagLines')) + '</span>' +
      '<span class="zp-sc-diag-lcnt" data-diag="linesCount">0/8</span></div>' +
      '<div class="zp-sc-diag-llist" data-diag="linesList"><div class="zp-sc-diag-empty">' + wbEsc(uiT('thDiagNoLines')) + '</div></div>' +
      '</div></div></div>';
  }

  function spGroupsHtml() {
    var out = '';
    for (var g in SP_GROUPS) {
      out += '<section class="zp-sc-group" data-group="' + g + '">' +
        '<div class="zp-sc-group-t">' + wbEsc(uiT(SP_GROUPS[g])) + '</div>';
      if (g === 'config') {
        out += spCfgHtml();
        if (typeof pdHtml === 'function') out += pdHtml(); // on-demand render checkup (19f)
        if (typeof mdHtml === 'function') out += mdHtml(); // capability check (C2)
        out += spAboutHtml();
      } else {
        for (var i = 0; i < SP_ROWS.length; i++) {
          if (SP_ROWS[i].tab === g) out += spRowHtml(SP_ROWS[i]);
        }
        if (g === 'thought') out += spThoughtDiagHtml();
      }
      out += '</section>';
    }
    return out;
  }

  function spBodyHtml() {
    var pills = '';
    for (var i = 0; i < SP_PRESETS.length; i++) {
      pills += '<button type="button" class="zp-sc-pill" data-preset="' + SP_PRESETS[i].id + '">' +
        wbEsc(uiT(SP_PRESETS[i].lab)) + '</button>';
    }
    var tabs = '';
    for (var j = 0; j < SP_TABS.length; j++) {
      tabs += '<button type="button" class="zp-sc-tab" role="tab" data-tab="' + SP_TABS[j][0] +
        '" aria-selected="false" tabindex="-1">' + wbEsc(uiT(SP_TABS[j][1])) + '</button>';
    }
    return '<div class="zp-sc-desc">' + wbEsc(uiT('setDesc')) + '</div>' +
      '<div class="zp-sc-presets"><span class="zp-sc-plab">' + wbEsc(uiT('presetLab')) + '</span>' + pills + '</div>' +
      '<div class="zp-sc-tabs" role="tablist" aria-label="' + wbEsc(uiT('setTitle')) + '">' + tabs + '</div>' +
      spGroupsHtml();
  }

  /* ---- tabs ------------------------------------------------------------- */

  function spGetTab() {
    var t = null;
    try { t = localStorage.getItem(SP_TAB_KEY); } catch (e) {}
    for (var i = 0; i < SP_TABS.length; i++) if (SP_TABS[i][0] === t) return t;
    return 'appearance';
  }

  function spSyncTabs() {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    var cur = spGetTab();
    var tabs = card.querySelectorAll('.zp-sc-tab');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-tab') === cur;
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
      tabs[i].tabIndex = on ? 0 : -1;
    }
    var groups = card.querySelectorAll('.zp-sc-group');
    for (var j = 0; j < groups.length; j++) {
      var g = groups[j].getAttribute('data-group');
      groups[j].hidden = !(cur === 'all' || g === cur);
    }
  }

  function spSetTab(t) {
    for (var i = 0; i < SP_TABS.length; i++) {
      if (SP_TABS[i][0] !== t) continue;
      try { localStorage.setItem(SP_TAB_KEY, t); } catch (e) {}
      spSyncTabs();
      return t;
    }
    return spGetTab();
  }

  /* ---- per-row / card sync ---------------------------------------------- */

  function spSyncRow(r) {
    if (r.kind === 'switch') {
      var sw = document.getElementById(r.id);
      if (sw) {
        var on = !!r.get();
        if (sw.checked !== on) sw.checked = on;
      }
      return;
    }
    var c = document.getElementById(r.id);
    if (!c) return;
    if (r.kind === 'steps') {
      var curV = Number(r.get());
      if (c.getAttribute('data-value') !== String(curV)) c.setAttribute('data-value', curV);
      var val = document.getElementById(r.id + '-val');
      if (val && val.textContent !== curV + r.unit) val.textContent = curV + r.unit;
      var dec = c.querySelector('[data-step="-1"]');
      var inc = c.querySelector('[data-step="1"]');
      if (dec) dec.disabled = curV <= r.min;
      if (inc) inc.disabled = curV >= r.max;
      return;
    }
    var cur = String(r.get());
    if (c.getAttribute('data-value') === cur) return;
    c.setAttribute('data-value', cur);
    if (r.kind === 'select') {
      var sel = c.querySelector('select');
      if (sel && sel.value !== cur) sel.value = cur;
      return;
    }
    var btns = c.querySelectorAll('button[data-v]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-pressed', btns[i].getAttribute('data-v') === cur ? 'true' : 'false');
    }
    if (r.kind === 'dual') {
      var opts = r.opts(), idx = 0;
      for (var q = 0; q < opts.length; q++) if (String(opts[q].v) === cur) idx = q;
      c.setAttribute('data-active', String(idx));
    }
    if (r.font && typeof zpFontSyncRow === 'function') zpFontSyncRow(r, c); // input visibility + error hint (19e)
  }

  function spSyncLightWarn(card) {
    var el = card.querySelector('[data-dsc="zp-sc-th-light"]');
    if (!el) return;
    var dark = typeof hostIsDark === 'function' && hostIsDark();
    var txt = dark ? uiT('lightScopeWarn') : uiT('setThemeLightDesc');
    if (el.textContent !== txt) el.textContent = txt;
    el.classList.toggle('zp-sc-warn', dark);
  }

  function spSyncPresets(card) {
    for (var p = 0; p < SP_PRESETS.length; p++) {
      var pre = SP_PRESETS[p];
      var on = true;
      for (var k in pre.patch) {
        var r = spRowById(k);
        if (!r || String(r.get()) !== String(pre.patch[k])) { on = false; break; }
      }
      var pill = card.querySelector('.zp-sc-pill[data-preset="' + pre.id + '"]');
      if (pill) pill.classList.toggle('zp-sc-on', on);
    }
  }

  /* ---- thought channel diagnostics sub-card ----------------------------- */

  function spDiagProbeText(ps) {
    if (ps.pending) {
      return { state: 'probing', cls: '', badge: uiT('thDiagProbing'), text: uiT('thDiagProbing') };
    }
    var r = ps.result;
    if (!r) {
      return { state: 'idle', cls: '', badge: uiT('thDiagIdle'), text: uiT('thDiagIdle') };
    }
    if (r.state === 'ok') {
      var rtt = r.rtt != null ? r.rtt + 'ms' : '';
      var ver = r.version ? 'v' + r.version : '';
      var parts = [uiT('thDiagOk')];
      if (ver) parts.push(ver);
      if (rtt) parts.push(rtt);
      return {
        state: 'ok',
        cls: 'zp-sc-diag-ok',
        badge: uiT('thDiagBadgeOk') + (rtt ? ' · ' + rtt : ''),
        text: parts.join(' · ')
      };
    }
    if (r.state === 'auth') {
      return {
        state: 'auth',
        cls: 'zp-sc-diag-err',
        badge: uiT('thDiagBadgeAuth'),
        text: uiT('thDiagAuth')
      };
    }
    if (r.state === 'disabled') {
      return {
        state: 'disabled',
        cls: '',
        badge: uiT('thDiagBadgeOff'),
        text: uiT('thDiagDisabled')
      };
    }
    var errDetail = r.error ? (uiLang === 'zh' ? '（' + r.error + '）' : ' (' + r.error + ')') : '';
    return {
      state: 'unreachable',
      cls: 'zp-sc-diag-err',
      badge: uiT('thDiagBadgeUnreach'),
      text: uiT('thDiagUnreach') + errDetail
    };
  }

  function spSyncThoughtDiag(card) {
    if (!card || !card.isConnected) return;
    var root = card.querySelector('[data-diag="root"]');
    if (!root) return;
    root.classList.toggle('zp-sc-diag-open', spDiagOpen);
    var toggle = root.querySelector('[data-diag="toggle"]');
    if (toggle) toggle.setAttribute('aria-expanded', spDiagOpen ? 'true' : 'false');
    var body = root.querySelector('[data-diag="body"]');
    if (body) body.hidden = !spDiagOpen;

    var ps = (typeof __zpApi !== 'undefined' && __zpApi.thought && typeof __zpApi.thought.probeState === 'function')
      ? __zpApi.thought.probeState()
      : { pending: false, result: null };
    var pView = spDiagProbeText(ps);
    var badge = root.querySelector('[data-diag="badge"]');
    if (badge) {
      if (badge.textContent !== pView.badge) badge.textContent = pView.badge;
      badge.classList.toggle('zp-sc-diag-ok', pView.cls === 'zp-sc-diag-ok');
      badge.classList.toggle('zp-sc-diag-err', pView.cls === 'zp-sc-diag-err');
    }
    if (!spDiagOpen) return; // zero stats DOM churn while folded

    var status = root.querySelector('[data-diag="status"]');
    if (status) {
      if (status.textContent !== pView.text) status.textContent = pView.text;
      if (status.getAttribute('data-state') !== pView.state) status.setAttribute('data-state', pView.state);
      status.classList.toggle('zp-sc-diag-ok', pView.cls === 'zp-sc-diag-ok');
      status.classList.toggle('zp-sc-diag-err', pView.cls === 'zp-sc-diag-err');
    }
    var btn = root.querySelector('[data-diag="reprobe"]');
    if (btn) btn.disabled = !!ps.pending;

    /* Upstream row. The words are not re-derived here: the card quotes the very
     * view object the subtitle hint renders, so the two entries can never
     * describe one channel state differently. A green local probe says nothing
     * about the free upstream, which is why this line exists at all. */
    var up = root.querySelector('[data-diag="upstream"]');
    var retry = root.querySelector('[data-diag="retry"]');
    var tv = null;
    var svcState = 'ready';
    if ((up || retry) && typeof __zpApi !== 'undefined' && __zpApi.thought &&
      typeof __zpApi.thought.task === 'function') {
      var tsk = __zpApi.thought.task();
      tv = tsk && tsk.retry ? tsk.retry : null;
      svcState = (tsk && tsk.service && tsk.service.state) || 'ready';
    }
    if (tv) {
      var upState = tv.busy ? 'retrying' :
        (tv.stopped ? 'stopped' :
          (svcState === 'waiting' || svcState === 'blocked' ? 'waiting' :
            (svcState === 'unreachable' ? 'lost' : 'idle')));
      var upHint = thChannelHint(upState === 'retrying' ? 'exhausted' : svcState);
      var upTxt = upHint || uiT('thDiagUpIdle');
      /* the outcome sentence rides on the state sentence, and a retry in flight
       * replaces both: one channel line at a time, never three stacked */
      if (tv.busy) upTxt = uiT('thHintRetrying');
      else if (tv.note) upTxt += ' · ' + tv.note;
      if (up) {
        if (up.textContent !== upTxt) up.textContent = upTxt;
        if (up.getAttribute('data-state') !== upState) up.setAttribute('data-state', upState);
        up.classList.toggle('zp-sc-diag-err', upState === 'stopped' || upState === 'lost');
      }
      if (retry) {
        var canAct = tv.stopped && !tv.busy;
        if (retry.disabled === canAct) retry.disabled = !canAct;
        var rTxt = tv.busy ? uiT('thHintRetrying') : uiT('thDiagRetry');
        if (retry.textContent !== rTxt) retry.textContent = rTxt;
        retry.title = uiT('thDiagRetryTip');
      }
    }

    var st = (typeof __zpApi !== 'undefined' && __zpApi.thought && typeof __zpApi.thought.stats === 'function')
      ? __zpApi.thought.stats()
      : null;
    if (!st) return;
    var numKeys = ['seg', 'req', 'cacheHit', 'fails', 'chars', 'skipped'];
    for (var i = 0; i < numKeys.length; i++) {
      var k = numKeys[i];
      var sv = root.querySelector('[data-diag-stat="' + k + '"]');
      if (!sv) continue;
      var valTxt = String(st[k] != null ? st[k] : 0);
      if (sv.textContent !== valTxt) sv.textContent = valTxt;
    }
    var errEl = root.querySelector('[data-diag="lastError"]');
    if (errEl) {
      var hasErr = !!(st.lastError && String(st.lastError).length);
      var errTxt = hasErr ? String(st.lastError).slice(0, 120) : uiT('thDiagNone');
      if (errEl.textContent !== errTxt) errEl.textContent = errTxt;
      errEl.classList.toggle('zp-sc-diag-haserr', hasErr);
    }
    var lines = Array.isArray(st.lines) ? st.lines.slice(-8) : [];
    var cntEl = root.querySelector('[data-diag="linesCount"]');
    var cntTxt = lines.length + '/8';
    if (cntEl && cntEl.textContent !== cntTxt) cntEl.textContent = cntTxt;
    var listEl = root.querySelector('[data-diag="linesList"]');
    if (listEl) {
      var sig = uiLang + '|' + lines.length;
      for (var j = 0; j < lines.length; j++) {
        sig += '|' + (lines[j] && lines[j].src || '') + '\u0001' + (lines[j] && lines[j].dst || '');
      }
      if (listEl._zpSig !== sig) {
        listEl._zpSig = sig;
        if (!lines.length) {
          listEl.innerHTML = '<div class="zp-sc-diag-empty">' + wbEsc(uiT('thDiagNoLines')) + '</div>';
        } else {
          var lh = '';
          for (var q = lines.length - 1; q >= 0; q--) {
            var item = lines[q] || {};
            lh += '<div class="zp-sc-diag-line">' +
              '<div class="zp-sc-diag-src">' + wbEsc(String(item.src || '')) + '</div>' +
              '<div class="zp-sc-diag-dst">' + wbEsc(String(item.dst || '')) + '</div></div>';
          }
          listEl.innerHTML = lh;
        }
      }
    }
  }

  function spRunThoughtProbe() {
    var card = document.getElementById('zprism-settings-card');
    if (typeof __zpApi === 'undefined' || !__zpApi.thought || typeof __zpApi.thought.probe !== 'function') return;
    __zpApi.thought.probe().then(function () {
      if (zpStale()) return;
      var c = document.getElementById('zprism-settings-card');
      if (c && c.isConnected) spSyncThoughtDiag(c);
    });
    if (card && card.isConnected) spSyncThoughtDiag(card);
  }

  /* The card half of the recovery entry (T4). It posts nothing itself: it calls
   * the same action the subtitle hint calls, and repaints from the same answer,
   * so a click here and a click there are one round, not two. */
  function spRunThoughtRetry() {
    if (typeof __zpApi === 'undefined' || !__zpApi.thought || typeof __zpApi.thought.retryTask !== 'function') return;
    __zpApi.thought.retryTask().then(function () {
      if (zpStale()) return;
      var c = document.getElementById('zprism-settings-card');
      if (c && c.isConnected) spSyncThoughtDiag(c);
    });
  }

  function spToggleThoughtDiag() {
    spDiagOpen = !spDiagOpen;
    var card = document.getElementById('zprism-settings-card');
    if (card && card.isConnected) spSyncThoughtDiag(card);
    if (spDiagOpen && !spDiagProbed) {
      spDiagProbed = true;
      spRunThoughtProbe();
    }
  }

  /* cheap sync: push current module state into the controls without a
   * repaint; skips writes when nothing drifted (settings page may coexist
   * with CDP API changes) */
  function spSync() {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    if (card._zpLang !== uiLang) { spRebuild(); return; }
    for (var i = 0; i < SP_ROWS.length; i++) spSyncRow(SP_ROWS[i]);
    spSyncPresets(card);
    for (var d = 0; d < SP_ROWS.length; d++) {
      var rd = SP_ROWS[d];
      if (!rd.dim) continue;
      var rowEl = card.querySelector('.zp-sc-row[data-row="' + rd.id + '"]');
      if (rowEl) rowEl.classList.toggle('zp-sc-dim', !!rd.dim());
    }
    spSyncLightWarn(card);
    if (typeof spSyncCfg === 'function') spSyncCfg(card); // bridge receipts (saving/saved/failed)
    spSyncThoughtDiag(card);
    if (typeof pdSync === 'function') pdSync(card); // perf checkup badge (19f)
    if (typeof mdSync === 'function') mdSync(card); // capability check (C2)
    var sum = document.getElementById('zp-sc-sum');
    if (sum) {
      var txt = spSummaryText();
      if (sum.textContent !== txt) sum.textContent = txt;
    }
    var open = true;
    try { open = localStorage.getItem(LS_SET_OPEN_KEY) !== '0'; } catch (e) {}
    card.classList.toggle('zp-sc-folded', !open);
    var head = card.querySelector('.zp-sc-head');
    if (head) head.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  /* full rebuild: keeps the DOM node (React may have re-parented it) but
   * repaints labels/values — used on language switch and fresh mounts */
  function spRebuild() {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    card.innerHTML =
      '<div class="zp-sc-head" role="button" tabindex="0" aria-expanded="true">' +
      '<span class="zp-sc-gem">◆</span><span class="zp-sc-title">PRISM</span>' +
      '<span class="zp-sc-ver">v' + PRISM_VERSION + '</span>' +
      '<span class="zp-sc-sum" id="zp-sc-sum"></span>' +
      '<span class="zp-sc-chev" aria-hidden="true"></span></div>' +
      '<div class="zp-sc-body">' + spBodyHtml() + '</div>';
    var open = true;
    try { open = localStorage.getItem(LS_SET_OPEN_KEY) !== '0'; } catch (e) {}
    card.classList.toggle('zp-sc-folded', !open);
    card._zpLang = uiLang;
    spSyncTabs();
    spSync();
  }

  /* ---- delegated events (wired once per card element) -------------------- */

  function spToggleFold() {
    var card = document.getElementById('zprism-settings-card');
    if (!card) return;
    var folded = card.classList.toggle('zp-sc-folded');
    try { localStorage.setItem(LS_SET_OPEN_KEY, folded ? '0' : '1'); } catch (e) {}
    var head = card.querySelector('.zp-sc-head');
    if (head) head.setAttribute('aria-expanded', folded ? 'false' : 'true');
  }

  function spOpenLink(which) {
    var url = SP_LINKS[which];
    if (!url) return;
    try { window.open(url, '_blank'); } catch (e) {}
  }

  function spApplyRowValue(r, v) {
    if (!r) return;
    r.apply(v);
    if (r.rebuild) spRebuild();
    else spSync();
  }

  function spOnCardClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('.zp-sc-head')) { spToggleFold(); return; }
    var opt = t.closest('.zp-sc-seg button, .zp-sc-dual button');
    if (opt) {
      var wrap = opt.closest('[data-value]');
      if (wrap) spApplyRowValue(spRowById(wrap.id), opt.getAttribute('data-v'));
      return;
    }
    var pill = t.closest('.zp-sc-pill[data-preset]');
    if (pill) { spApplyPreset(pill.getAttribute('data-preset')); return; }
    var tab = t.closest('.zp-sc-tab[data-tab]');
    if (tab) { spSetTab(tab.getAttribute('data-tab')); return; }
    var step = t.closest('.zp-sc-step');
    if (step && !step.disabled) {
      var stepper = step.closest('.zp-sc-steps');
      var srow = stepper ? spRowById(stepper.id) : null;
      if (srow) {
        srow.apply(Number(srow.get()) + (step.getAttribute('data-step') === '1' ? srow.step : -srow.step));
        spSync();
      }
      return;
    }
    var cfg = t.closest('[data-cfg]');
    if (cfg) { spCfgAction(cfg.getAttribute('data-cfg')); return; }
    var diag = t.closest('[data-diag="toggle"], [data-diag="reprobe"], [data-diag="retry"]');
    if (diag) {
      var da = diag.getAttribute('data-diag');
      if (da === 'toggle') spToggleThoughtDiag();
      else if (da === 'reprobe' && !diag.disabled) { spDiagProbed = true; spRunThoughtProbe(); }
      /* the pill is not a second request path: it calls the same action the
       * subtitle hint calls, so the in-flight round stays shared */
      else if (da === 'retry' && !diag.disabled) spRunThoughtRetry();
      return;
    }
    if (typeof pdOnClick === 'function' && pdOnClick(t)) return; // perf checkup (19f)
    if (typeof mdOnClick === 'function' && mdOnClick(t)) return; // capability check (C2)
    var link = t.closest('.zp-sc-link');
    if (link) spOpenLink(link.getAttribute('data-link'));
  }

  function spOnCardChange(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var wrap = t.closest('.zp-sc-selwrap');
    if (wrap && t.tagName === 'SELECT') {
      spApplyRowValue(spRowById(wrap.id), t.value);
      return;
    }
    if (t.classList && t.classList.contains('zp-sc-sw')) {
      spApplyRowValue(spRowById(t.id), !!t.checked);
      return;
    }
    /* font stack input (19e): change fires on blur-with-edit; focusout below
     * covers blur-without-edit so both paths commit idempotently */
    if (t.classList && t.classList.contains('zp-sc-fontin') && typeof zpFontInputCommit === 'function') {
      zpFontInputCommit(t);
    }
  }

  function spOnCardFontBlur(e) {
    var t = e.target;
    if (t && t.classList && t.classList.contains('zp-sc-fontin') && typeof zpFontInputCommit === 'function') {
      zpFontInputCommit(t);
    }
  }

  /* keyboard reachability (§5.2 fix): the fold head answers Enter/Space,
   * tabs rove with ArrowLeft/ArrowRight, about links open on Enter/Space */
  function spOnCardKeydown(e) {
    var key = e.key;
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('.zp-sc-head') && (key === 'Enter' || key === ' ')) {
      e.preventDefault();
      spToggleFold();
      return;
    }
    if (t.classList.contains('zp-sc-tab') && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      e.preventDefault();
      var cur = spGetTab();
      var i = 0;
      for (var q = 0; q < SP_TABS.length; q++) if (SP_TABS[q][0] === cur) i = q;
      var next = SP_TABS[(i + (key === 'ArrowRight' ? 1 : -1) + SP_TABS.length) % SP_TABS.length];
      spSetTab(next[0]);
      var btn = document.querySelector('#zprism-settings-card .zp-sc-tab[data-tab="' + next[0] + '"]');
      if (btn) btn.focus();
      return;
    }
    if (t.classList.contains('zp-sc-link') && (key === 'Enter' || key === ' ')) {
      e.preventDefault();
      spOpenLink(t.getAttribute('data-link'));
    }
  }

  function spWireCard(card) {
    card.addEventListener('click', spOnCardClick);
    card.addEventListener('change', spOnCardChange);
    card.addEventListener('keydown', spOnCardKeydown);
    card.addEventListener('focusout', spOnCardFontBlur);
  }

  /* ---- config footnote: export / import / reset -------------------------- */

  function spCfgStatus(msg, bad) {
    var el = document.getElementById('zp-sc-cfg-status');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('zp-sc-cfg-bad', !!bad);
  }

  function spCfgShowBox(kind) {
    var exp = document.getElementById('zp-sc-export-text');
    var imp = document.getElementById('zp-sc-import-text');
    var expBar = document.getElementById('zp-sc-export-bar');
    var impBar = document.getElementById('zp-sc-import-bar');
    if (!exp || !imp) return;
    var showExp = kind === 'export' && exp.hidden;
    var showImp = kind === 'import' && imp.hidden;
    exp.hidden = !showExp;
    if (expBar) expBar.hidden = !showExp;
    imp.hidden = !showImp;
    if (impBar) impBar.hidden = !showImp;
    if (showExp) exp.value = spExportSettings();
    spCfgStatus('');
  }

  function spCfgAction(action) {
    var exp = document.getElementById('zp-sc-export-text');
    var imp = document.getElementById('zp-sc-import-text');
    if (!exp || !imp) return;
    if (action === 'export' || action === 'import') { spCfgShowBox(action); return; }
    if (action === 'copy') {
      exp.value = spExportSettings(); // refresh to the live state at copy time
      var done = false;
      try {
        exp.select();
        done = !!(document.execCommand && document.execCommand('copy'));
      } catch (e) {}
      if (!done && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(exp.value).then(
          function () { spCfgStatus(uiT('cfgCopied')); },
          function () { spCfgStatus(uiT('cfgCopyFail'), true); });
        return;
      }
      spCfgStatus(done ? uiT('cfgCopied') : uiT('cfgCopyFail'), !done);
      return;
    }
    if (action === 'apply') {
      var res = spImportSettings(imp.value);
      if (res.ok) {
        spCfgStatus(uiT('cfgImportOk').replace('{n}', String(res.applied)));
        imp.value = '';
        spCfgShowBox('none');
      } else {
        spCfgStatus(uiT(res.error === 'oversize' ? 'cfgOversize' : (res.error === 'no-legal-key' ? 'cfgNone' : 'cfgBad')), true);
      }
      return;
    }
    if (action === 'reset') {
      spResetSettings();
      spCfgStatus(uiT('cfgResetDone'));
    }
  }

  /* ---- mount / tick ------------------------------------------------------ */

  function spUnmountCard() {
    var card = document.getElementById('zprism-settings-card');
    if (card) card.remove();
    spDiagOpen = false;
    spDiagProbed = false;
    /* 19g's fold has nothing worth carrying across a page visit, and no sampler
     * depends on it: leaving Settings closes it and drops its probe allowance. */
    if (typeof mdReset === 'function') mdReset();
    /* 19f's fold/arm/run state is deliberately NOT reset here: the arm has to
     * survive this unmount, because leaving Settings (which unmounts the card)
     * is exactly the edge that starts the burst. */
  }

  /* Capability applicability seam (C1): the parasitic card only has a host to
   * live in while the user is on Settings → Appearance. Anywhere else the module
   * reports not-applicable — the absence of the card is the page's shape, never
   * a fault, and the existing mount tick keeps looking without a new poll. */
  function spOnAppearancePage() {
    var pg = document.querySelector(setCardPageSel);
    if (!pg) return false;
    return Boolean(pg.querySelector(setCardNavSel + '[aria-current="page"]'));
  }

  /* tick body: mount when the host shows Settings → Appearance, sync when
   * already mounted, and actively unmount whenever the user switches to any
   * other settings section or leaves Settings. React may reuse main > div.mx-auto
   * across section switches and leave our unmanaged trailing card behind if we
   * do not remove it explicitly. */
  function spMountAttempt() {
    if (zpStale()) return;
    splanReadTick(); // start-plan balance card (08n): read on every section, before the placement checks
    var pg = document.querySelector(setCardPageSel);
    if (!pg) { spUnmountCard(); return; }
    var nav = pg.querySelector(setCardNavSel + '[aria-current="page"]');
    if (!nav) { spUnmountCard(); return; }
    var main = pg.querySelector('main');
    if (!main) { spUnmountCard(); return; }
    var wrap = main.querySelector('div.mx-auto') || main.firstElementChild || main;
    var card = document.getElementById('zprism-settings-card');
    if (card && wrap.contains(card)) {
      if (card.parentNode === wrap && wrap.lastElementChild !== card) wrap.appendChild(card);
      spSync();
      return;
    }
    if (card && !wrap.contains(card)) card.remove(); // stale placement
    spEnsureStyle();
    card = document.createElement('div');
    card.id = 'zprism-settings-card';
    wrap.appendChild(card);
    spWireCard(card);
    spRebuild();
  }

  /* HUD ⚙ / vial-popover gear entry: open the host settings page, steer to
   * Appearance, then reveal + flash our card. Pure synthetic mouse events
   * (never Escape). Returns 'ok' | 'no-entry'. */
  function spOpenNative() {
    var pg = document.querySelector(setCardPageSel);
    if (!pg) {
      var entry = document.querySelector('[data-testid="task-settings-button"]');
      if (!entry) return 'no-entry';
      spMouseClick(entry);
    }
    var tries = 0;
    (function poll() {
      if (zpStale()) return;
      var page = document.querySelector(setCardPageSel);
      if (!page) {
        if (++tries > 40) return; // ~4 s: host refused to open settings
        setTimeout(poll, 100);
        return;
      }
      var cur = page.querySelector(setCardNavSel + '[aria-current="page"]');
      var card = document.getElementById('zprism-settings-card');
      if (cur && card && card.isConnected) { spRevealCard(); return; }
      if (!cur) {
        var nav = page.querySelector(setCardNavSel);
        if (nav) spMouseClick(nav);
      }
      spMountAttempt(); // don't wait for the next tick
      if (++tries > 40) return;
      setTimeout(poll, 100);
    })();
    return 'ok';
  }

  function spRevealCard() {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    if (card.classList.contains('zp-sc-folded')) {
      card.classList.remove('zp-sc-folded');
      try { localStorage.setItem(LS_SET_OPEN_KEY, '1'); } catch (e) {}
      var head = card.querySelector('.zp-sc-head');
      if (head) head.setAttribute('aria-expanded', 'true');
    }
    try { card.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    card.classList.remove('zp-sc-flash');
    void card.offsetWidth; // reflow to retrigger the flash animation
    card.classList.add('zp-sc-flash');
  }

  var spNavTimer = 0;

  function spOnNavInteract(e) {
    var t = e && e.target;
    if (!t || !t.closest) return;
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    if (!t.closest('[data-testid^="settings-section-nav-"],[data-testid="settings-back-button"]')) return;
    spMountAttempt();
    if (spNavTimer) clearTimeout(spNavTimer);
    spNavTimer = setTimeout(function () {
      spNavTimer = 0;
      spMountAttempt();
    }, 60);
  }

  function settingsCardBuild() {
    zpAddInterval(spMountAttempt, SET_TICK_MS, { pauseWhenHidden: true });
    zpAddListener(document, 'click', spOnNavInteract);
    zpAddListener(document, 'keydown', spOnNavInteract);
    zpAddDisposer(function () {
      if (spNavTimer) { clearTimeout(spNavTimer); spNavTimer = 0; }
    });
    spMountAttempt();
  }

  /* ---- settings center schema (upstream-aligned) --------------------- */
  /* Single source of truth for the native settings-page card: the tab
   * list, per-row definitions (control kind, i18n keys, getter/setter),
   * scene presets, and the whitelisted preference export/import/reset
   * policy. 19b keeps only mounting, rendering and sync.
   *
   * The export whitelist below is a HARD boundary: the same __zprism-*
   * localStorage prefix also carries the omni gateway token
   * (__zprism-omni-meta), composer drafts (__zprism-pending-drafts) and
   * thought translation caches (__zprism-thought-cache) — export must
   * never dump-by-prefix. Only keys listed in SP_PREFS are read or
   * written by export/import/reset. */

  var SP_TAB_KEY = '__zprism-settings-tab'; // selected tab: appearance|fx|modules|thought|config|all
  var SP_EXPORT_SCHEMA = 'zcode-prism-settings-v1';
  var SP_IMPORT_MAX = 64 * 1024; // accepted import JSON size, chars
  var SP_FOLD_MIN = 120; // workbench fold threshold bounds (mirror 10-workbench)
  var SP_FOLD_MAX = 2000;
  var SP_FOLD_STEP = 60;
  /* HUD panel width bounds (mirror normalizeHudWidth in app/config-bridge.mjs;
   * config-bridge-test pins the two domains against each other) */
  var SP_HUD_W_MIN = 240;
  var SP_HUD_W_MAX = 360;
  var SP_HUD_W_STEP = 10;

  var SP_LINKS = {
    repo: 'https://github.com/Acfufu/zcode-prism',
    doc: 'https://github.com/Acfufu/zcode-prism/blob/main/README.md',
  };

  var SP_TABS = [
    ['appearance', 'tabAppearance'], ['fx', 'tabFx'], ['modules', 'tabModules'],
    ['thought', 'tabThought'], ['config', 'tabConfig'], ['all', 'tabAll'],
  ];
  /* one group card per tab (plus config); visible iff tab === 'all' || tab === group */
  var SP_GROUPS = {
    appearance: 'grpAppearance', fx: 'grpFx', modules: 'grpModules',
    thought: 'grpThought', config: 'grpConfig',
  };

  function spThemeOptsList() {
    var out = [{ v: 'none', t: uiT('themeStock') }];
    var names = Object.keys(THEMES);
    for (var i = 0; i < names.length; i++) {
      var t = names[i];
      out.push({
        v: t,
        t: uiLang === 'zh' && THEMES[t].zhLabel ? THEMES[t].zhLabel : THEMES[t].label.toLowerCase(),
      });
    }
    return out;
  }

  /* Row definitions. kind selects the C-mixed control: 'select' for ≥5
   * options (or long enums), 'seg' for 3–4 short options, 'dual' for 2
   * options, 'switch' for plain booleans, 'steps' for the numeric stepper.
   * get()/apply() delegate to the owning module setters so this card, the
   * CDP API and legacy closures stay one source of truth. `dim` marks rows
   * greyed out by a cross-row dependency (opacity only — still clickable,
   * mirroring upstream). `hintLightWarn` swaps the description for the
   * dark-host hint on the light-theme row. */
  var SP_ROWS = [
    /* appearance */
    { id: 'zp-sc-th-dark', tab: 'appearance', kind: 'select', lab: 'scopeDark', dsc: 'setThemeDarkDesc',
      opts: spThemeOptsList, get: function () { return scopes.dark; },
      apply: function (v) { setScopeTheme('dark', v); } },
    { id: 'zp-sc-th-light', tab: 'appearance', kind: 'select', lab: 'scopeLight', dsc: 'setThemeLightDesc',
      opts: spThemeOptsList, get: function () { return scopes.light; },
      apply: function (v) { setScopeTheme('light', v); }, hintLightWarn: true },
    { id: 'zp-sc-lang', tab: 'appearance', kind: 'seg', lab: 'langLabel', dsc: 'langTitle', rebuild: true,
      opts: function () { return [{ v: 'auto', t: uiT('langAuto') }, { v: 'zh', t: '中文' }, { v: 'en', t: 'EN' }]; },
      get: function () { return uiLangPref; }, apply: function (v) { setUiLang(v); } },
    { id: 'zp-sc-customcss', tab: 'appearance', kind: 'switch', lab: 'customCssLab', dsc: 'customCssTitle',
      get: function () { return spCfgGet('customCss') === 'on'; },
      apply: function (v) { spCfgApply('customCss', v ? 'on' : 'off'); } },
    /* font override axes (P3, minimal two-axis; module 19e-fonts.js owns the
     * state/style; kind 'dual' + font marks the dual+input composite control */
    { id: 'zp-sc-font-body', tab: 'appearance', kind: 'dual', font: 'body', lab: 'fontBodyLab', dsc: 'fontBodyTitle',
      opts: function () { return [{ v: 'host', t: uiT('fontHost') }, { v: 'custom', t: uiT('fontCustom') }]; },
      get: function () { return zpFontReadState('body').m; },
      apply: function (v) { zpFontSetMode('body', v); } },
    { id: 'zp-sc-font-code', tab: 'appearance', kind: 'dual', font: 'code', lab: 'fontCodeLab', dsc: 'fontCodeTitle',
      opts: function () { return [{ v: 'host', t: uiT('fontHost') }, { v: 'custom', t: uiT('fontCustom') }]; },
      get: function () { return zpFontReadState('code').m; },
      apply: function (v) { zpFontSetMode('code', v); } },
    /* fx */
    { id: 'zp-sc-motion', tab: 'fx', kind: 'seg', lab: 'motionLabel', dsc: 'motionTitle',
      opts: function () { return [{ v: 'off', t: uiT('motionOff') }, { v: 'subtle', t: uiT('motionSubtle') }, { v: 'full', t: uiT('motionFull') }]; },
      get: function () { return motionLevel; },
      apply: function (v) { if (typeof setMotionLevel === 'function') setMotionLevel(v); } },
    { id: 'zp-sc-ambient', tab: 'fx', kind: 'seg', lab: 'ambientLabel', dsc: 'ambientTitle',
      opts: function () { return [{ v: '0', t: '0%' }, { v: '35', t: '35%' }, { v: '70', t: '70%' }, { v: '100', t: '100%' }]; },
      get: function () { return ambientIntensity; },
      apply: function (v) { if (typeof setAmbientIntensity === 'function') setAmbientIntensity(v); } },
    { id: 'zp-sc-beam', tab: 'fx', kind: 'seg', lab: 'beamLabel', dsc: 'beamTitle',
      opts: function () { return [{ v: 'off', t: uiT('beamOff') }, { v: 'theme', t: uiT('beamTheme') }, { v: 'quota', t: uiT('beamQuota') }]; },
      get: function () { return beamMode; },
      apply: function (v) { if (typeof setBeamMode === 'function') setBeamMode(v); } },
    { id: 'zp-sc-rim', tab: 'fx', kind: 'seg', lab: 'rimLabel', dsc: 'rimTitle',
      opts: function () { return [{ v: 'off', t: uiT('rimOff') }, { v: 'prism', t: uiT('rimPrism') }, { v: 'theme', t: uiT('rimTheme') }]; },
      get: function () { return rimMode; },
      apply: function (v) { if (typeof setRimMode === 'function') setRimMode(v); } },
    { id: 'zp-sc-aura', tab: 'fx', kind: 'switch', lab: 'auraLabel', dsc: 'auraTitle',
      get: function () { return auraMode === 'on'; },
      apply: function (v) { if (typeof setAuraMode === 'function') setAuraMode(v ? 'on' : 'off'); } },
    { id: 'zp-sc-vial', tab: 'fx', kind: 'dual', lab: 'vialModeLabel', dsc: 'vialModeTip',
      opts: function () { return [{ v: 'vial', t: uiT('vialModeVial') }, { v: 'bar', t: uiT('vialModeBar') }]; },
      get: function () { return vialCardMode(); }, apply: function (v) { vialSetCardMode(v); } },
    { id: 'zp-sc-layer', tab: 'fx', kind: 'dual', lab: 'layerLabel', dsc: 'layerTitle',
      opts: function () { return [{ v: 'top', t: uiT('layerTop') }, { v: 'normal', t: uiT('layerNormal') }]; },
      get: function () { return layerMode; }, apply: function (v) { setLayerMode(v); } },
    /* modules */
    /* on = fully hidden (display:none, vanish); off = HUD visible. The pebble
     * (zp-hidden) is NOT this switch's state — it is the HUD's own – button
     * and does not grey this row. Re-toggling on re-enters vanish. */
    { id: 'zp-sc-hide', tab: 'modules', kind: 'switch', lab: 'hideHud', dsc: 'setHideDesc',
      get: function () {
        var hud = document.getElementById('zprism-hud');
        return !!(hud && hud.classList.contains('zp-gone'));
      },
      apply: function (v) {
        var api = window.__zprism;
        if (v && typeof api.vanish === 'function') api.vanish();
        else if (!v && typeof api.show === 'function') api.show();
      } },
    { id: 'zp-sc-quota', tab: 'modules', kind: 'dual', lab: 'quotaLabel', dsc: 'quotaTitle',
      opts: function () { return [{ v: 'used', t: uiT('quotaUsed') }, { v: 'remaining', t: uiT('quotaRem') }]; },
      get: function () { return quotaMode; }, apply: function (v) { setQuotaMode(v); } },
    { id: 'zp-sc-peak', tab: 'modules', kind: 'switch', lab: 'peakBadgeLab', dsc: 'peakBadgeTitle',
      get: function () { return spCfgGet('peakBadge') === 'on'; },
      apply: function (v) { spCfgApply('peakBadge', v ? 'on' : 'off'); } },
    { id: 'zp-sc-unread', tab: 'modules', kind: 'switch', lab: 'unreadLab', dsc: 'unreadTitle',
      get: function () { return spCfgGet('unreadBadge') === 'on'; },
      apply: function (v) { spCfgApply('unreadBadge', v ? 'on' : 'off'); } },
    { id: 'zp-sc-quotaref', tab: 'modules', kind: 'switch', lab: 'quotaRefreshLab', dsc: 'quotaRefreshTitle',
      get: function () { return spCfgGet('quotaRefresh') === 'on'; },
      apply: function (v) { spCfgApply('quotaRefresh', v ? 'on' : 'off'); } },
    { id: 'zp-sc-genfresh', tab: 'modules', kind: 'seg', lab: 'genFreshLab', dsc: 'genFreshTitle',
      opts: function () { return [{ v: '30', t: '30s' }, { v: '90', t: '90s' }, { v: '180', t: '180s' }]; },
      get: function () { return String(spCfgGet('genFreshSeconds')); },
      apply: function (v) { spCfgApply('genFreshSeconds', Number(v)); } },
    { id: 'zp-sc-sandbox', tab: 'modules', kind: 'switch', lab: 'sandboxLab', dsc: 'sandboxTitle',
      get: function () { return spCfgGet('mcpIframe') === 'on'; },
      apply: function (v) { spCfgApply('mcpIframe', v ? 'on' : 'off'); } },
    { id: 'zp-sc-omnimod', tab: 'modules', kind: 'switch', lab: 'omniModLab', dsc: 'omniModTitle',
      get: function () { return spCfgGet('omniModule') === 'on'; },
      apply: function (v) { spCfgApply('omniModule', v ? 'on' : 'off'); } },
    { id: 'zp-sc-omni', tab: 'modules', kind: 'dual', lab: 'omniTargetLab', dsc: 'omniTargetTitle',
      opts: function () { return [{ v: 'panel', t: uiT('omniTargetPanel') }, { v: 'external', t: uiT('omniTargetExternal') }]; },
      get: function () { return omniCfg.linkTarget; },
      apply: function (v) { omniConfigure({ linkTarget: v }); },
      dim: function () { return spCfgGet('omniModule') === 'off' || !omniCfg.enabled; } },
    { id: 'zp-sc-foldmin', tab: 'modules', kind: 'steps', lab: 'foldLabel', dsc: 'foldTitle',
      min: SP_FOLD_MIN, max: SP_FOLD_MAX, step: SP_FOLD_STEP, unit: 'px',
      decLab: 'foldDecTitle', incLab: 'foldIncTitle',
      get: function () { return wbFoldMin; },
      apply: function (v) { if (typeof wbSetFoldMin === 'function') wbSetFoldMin(Number(v)); } },
    /* HUD panel width (v0.22.x): a config-bridge key, not localStorage — the
     * daemon owns it so a hand-edit to config.json survives a profile move.
     * Stepper, no debouncing: 12 clicks are 12 outbox entries, and the daemon
     * folds the batch with Object.assign in order → last value wins. */
    { id: 'zp-sc-hudw', tab: 'modules', kind: 'steps', lab: 'hudWidthLab', dsc: 'hudWidthTitle',
      min: SP_HUD_W_MIN, max: SP_HUD_W_MAX, step: SP_HUD_W_STEP, unit: 'px',
      decLab: 'stepDecTitle', incLab: 'stepIncTitle',
      get: function () { return spCfgGet('hudWidth'); },
      apply: function (v) {
        spCfgApply('hudWidth', Number(v));
        if (typeof hudWidthSync === 'function') hudWidthSync();
      } },
    /* thought */
    { id: 'zp-sc-mode', tab: 'thought', kind: 'seg', lab: 'subLabel', dsc: 'subTitle',
      opts: function () { return [{ v: 'off', t: uiT('subOff') }, { v: 'bilingual', t: uiT('subBi') }, { v: 'immersive', t: uiT('subImm') }]; },
      get: function () { return thMode; },
      apply: function (v) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ mode: v }); } },
    /* subtitle trigger timing (P3, dual): stream = live while thinking
     * streams (legacy behaviour); expand = buffer the raw text only, then
     * translate once the host's thought block is expanded. Greyed out with
     * the engine row while subtitles are off (same dependency). */
    { id: 'zp-sc-trigger', tab: 'thought', kind: 'dual', lab: 'triggerLab', dsc: 'triggerTitle',
      opts: function () { return [{ v: 'stream', t: uiT('trigStream') }, { v: 'expand', t: uiT('trigExpand') }]; },
      get: function () { return thTrigger; },
      apply: function (v) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ trigger: v }); },
      dim: function () { return thMode === 'off'; } },
    { id: 'zp-sc-eng', tab: 'thought', kind: 'dual', lab: 'engLabel', dsc: 'engTitle',
      opts: function () { return [{ v: 'mt', t: uiT('engMt') }, { v: 'glm', t: uiT('engGlm') }]; },
      get: function () { return thEngine; },
      apply: function (v) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ engine: v }); },
      dim: function () { return thMode === 'off'; } },
    { id: 'zp-sc-tmodel', tab: 'thought', kind: 'select', lab: 'tmLab', dsc: 'tmTitle',
      opts: function () {
        return [
          { v: '', t: uiT('tmDefault') },
          { v: 'glm-5.3-flash', t: 'glm-5.3-flash' },
          { v: 'glm-5.3', t: 'glm-5.3' },
          { v: 'glm-5.4', t: 'glm-5.4' },
        ];
      },
      get: function () { var m = spCfgGet('thoughtModel'); return m ? String(m) : ''; },
      apply: function (v) { spCfgApply('thoughtModel', v === '' ? null : String(v)); } },
  ];

  function spRowById(id) {
    for (var i = 0; i < SP_ROWS.length; i++) if (SP_ROWS[i].id === id) return SP_ROWS[i];
    return null;
  }

  /* Scene presets. Highlight rule mirrors upstream: every patched key must
   * equal its current value (`every`), otherwise no pill lights up. Presets
   * never touch theme or HUD rows. P2 extends the patch with the motion and
   * ambient axes (full=100 / subtle=35 / off=0, mirroring upstream). */
  var SP_PRESETS = [
    { id: 'full', lab: 'presetFull',
      patch: { 'zp-sc-motion': 'full', 'zp-sc-ambient': '100', 'zp-sc-beam': 'theme', 'zp-sc-rim': 'prism', 'zp-sc-aura': true, 'zp-sc-vial': 'vial' } },
    { id: 'focus', lab: 'presetFocus',
      patch: { 'zp-sc-motion': 'subtle', 'zp-sc-ambient': '35', 'zp-sc-beam': 'off', 'zp-sc-rim': 'theme', 'zp-sc-aura': false, 'zp-sc-vial': 'vial' } },
    { id: 'silent', lab: 'presetSilent',
      patch: { 'zp-sc-motion': 'off', 'zp-sc-ambient': '0', 'zp-sc-beam': 'off', 'zp-sc-rim': 'off', 'zp-sc-aura': false, 'zp-sc-vial': 'bar' } },
  ];

  function spApplyPreset(pid) {
    var p = null;
    for (var i = 0; i < SP_PRESETS.length; i++) if (SP_PRESETS[i].id === pid) p = SP_PRESETS[i];
    if (!p) return 'no-preset';
    for (var k in p.patch) {
      var r = spRowById(k);
      if (r) r.apply(p.patch[k]);
    }
    if (typeof spSync === 'function') spSync();
    return 'ok';
  }

  /* folded-head summary: 「theme · motion · fx」 (upstream shows the same
   * three-segment digest; P2 added the motion axis). The fx segment folds in
   * the under-glow state: 「beam+rim+aura」 while the aura is on, nothing
   * appended while off; aura alone (beam/rim off) replaces 「silent」. */
  function spSummaryText() {
    var scope = activeScopeName();
    var themeT = scope === 'none' || !THEMES[scope] ? uiT('themeStock')
      : (uiLang === 'zh' && THEMES[scope].zhLabel ? THEMES[scope].zhLabel : THEMES[scope].label.toLowerCase());
    var motionT = motionLevel === 'off' ? uiT('motionOff')
      : (motionLevel === 'subtle' ? uiT('motionSubtle') : uiT('motionFull'));
    var fx = null;
    if (beamMode !== 'off' && rimMode !== 'off') fx = uiT('sumBeamRim');
    else if (beamMode !== 'off') fx = uiT('sumBeam');
    else if (rimMode !== 'off') fx = uiT('sumRim');
    if (auraMode === 'on') fx = fx ? fx + uiT('sumAuraSuffix') : uiT('sumAura');
    if (!fx) fx = uiT('sumSilent');
    return themeT + ' · ' + motionT + ' · ' + fx;
  }

  /* ---- whitelisted preference export / import / reset ------------------
   * normalize() maps any incoming value onto the legal domain (invalid →
   * default, mirroring upstream "illegal values fall back to defaults");
   * read() returns the effective live value for export; apply() routes
   * through the owning module setter so effects land immediately and the
   * storage key stays owned by its module. */
  function spOneOf(v, allowed, dflt) {
    if (typeof v !== 'string') return dflt;
    return allowed.indexOf(v) >= 0 ? v : dflt;
  }
  function spThemeName(v) { return v === 'none' || !!THEMES[v] ? v : 'prism'; }

  /* ---- config bridge (P1): the nine daemon-side keys -------------------
   * get() reads the daemon-pushed snapshot (window.__zprism.config
   * .setSnapshot), an optimistic override while a patch is in flight, or
   * the factory default; apply() enqueues a patch into __zprism-cfg-outbox
   * and the daemon (app/config-bridge.mjs — the hard gate) validates,
   * merge-writes config.json (0600, unknown keys/_comment preserved) and
   * acknowledges via __zprism-cfg-ack. Page-side normalization mirrors the
   * documented domain so hand-crafted outbox entries can't wedge the card;
   * the daemon re-validates everything it consumes. */
  var SP_CFG_OUTBOX_KEY = '__zprism-cfg-outbox';
  var SP_CFG_ACK_KEY = '__zprism-cfg-ack';
  var SP_CFG_PENDING_MS = 15000; // no ack within this window → row reports a timeout
  var SP_CFG_OK_SHOW_MS = 4000;  // "saved" hint lifetime in the row description
  var SP_CFG_ERR_SHOW_MS = 6000;
  var spCfgSnap = null;  // daemon-pushed snapshot { key: value } | null
  var spCfgLocal = {};   // optimistic overrides awaiting the ack
  var spCfgPending = {}; // id -> { keys: [...], at }
  var spCfgNotes = {};   // key -> { state: 'ok'|'err', msg, at }

  var SP_CFG_DEFS = [
    { key: 'omniModule', def: 'on', row: 'zp-sc-omnimod', dsc: 'omniModTitle',
      norm: function (v) { return spOneOf(v, ['on', 'off'], 'on'); } },
    { key: 'mcpIframe', def: 'on', row: 'zp-sc-sandbox', dsc: 'sandboxTitle',
      norm: function (v) { return spOneOf(v, ['on', 'off'], 'on'); } },
    { key: 'peakBadge', def: 'on', row: 'zp-sc-peak', dsc: 'peakBadgeTitle',
      norm: function (v) { return spOneOf(v, ['on', 'off'], 'on'); } },
    { key: 'customCss', def: 'off', row: 'zp-sc-customcss', dsc: 'customCssTitle',
      norm: function (v) { return spOneOf(v, ['on', 'off'], 'off'); } },
    { key: 'unreadBadge', def: 'on', row: 'zp-sc-unread', dsc: 'unreadTitle',
      norm: function (v) { return spOneOf(v, ['on', 'off'], 'on'); } },
    { key: 'quotaRefresh', def: 'on', row: 'zp-sc-quotaref', dsc: 'quotaRefreshTitle',
      norm: function (v) { return spOneOf(v, ['on', 'off'], 'on'); } },
    { key: 'genFreshSeconds', def: 90, row: 'zp-sc-genfresh', dsc: 'genFreshTitle',
      norm: function (v) {
        var isNum = typeof v === 'number' ? isFinite(v)
          : (typeof v === 'string' && v.replace(/^\s+|\s+$/g, '') !== '' && isFinite(Number(v)));
        if (!isNum) return 90;
        var n = Number(v), steps = [30, 90, 180], best = 30;
        for (var i = 0; i < steps.length; i++) {
          if (Math.abs(n - steps[i]) <= Math.abs(n - best)) best = steps[i]; // ties snap up
        }
        return best;
      } },
    { key: 'thoughtModel', def: null, row: 'zp-sc-tmodel', dsc: 'tmTitle',
      norm: function (v) {
        if (v == null || v === '') return null; // null = engine default (glm-5.3-flash)
        var s = typeof v === 'string' ? v.replace(/^\s+|\s+$/g, '') : '';
        return /^[A-Za-z0-9._-]{1,64}$/.test(s) ? s : null;
      } },
    { key: 'hudWidth', def: 280, row: 'zp-sc-hudw', dsc: 'hudWidthTitle',
      norm: function (v) {
        var isNum = typeof v === 'number' ? isFinite(v)
          : (typeof v === 'string' && v.replace(/^\s+|\s+$/g, '') !== '' && isFinite(Number(v)));
        if (!isNum) return 280;
        // clamp, do not snap to a 10px stop: inside 240–360 any width is legal
        return Math.min(SP_HUD_W_MAX, Math.max(SP_HUD_W_MIN, Math.round(Number(v))));
      } },
  ];

  function spCfgGet(key) {
    if (key in spCfgLocal) return spCfgLocal[key];
    if (spCfgSnap && key in spCfgSnap) return spCfgSnap[key];
    for (var i = 0; i < SP_CFG_DEFS.length; i++) if (SP_CFG_DEFS[i].key === key) return SP_CFG_DEFS[i].def;
    return null;
  }

  function spCfgNorm(key, v) {
    for (var i = 0; i < SP_CFG_DEFS.length; i++) if (SP_CFG_DEFS[i].key === key) return SP_CFG_DEFS[i].norm(v);
    return undefined; // not a bridge key
  }

  function spCfgEnqueue(patch) {
    var keys = [], k;
    for (k in patch) keys.push(k);
    if (!keys.length) return null;
    var id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    var arr = null;
    try { arr = JSON.parse(localStorage.getItem(SP_CFG_OUTBOX_KEY) || 'null'); } catch (e) {}
    if (!Array.isArray(arr)) arr = [];
    arr.push({ id: id, patch: patch, at: Date.now() });
    if (arr.length > 32) arr = arr.slice(-32);
    try { localStorage.setItem(SP_CFG_OUTBOX_KEY, JSON.stringify(arr)); } catch (e) {}
    for (var j = 0; j < keys.length; j++) {
      k = keys[j];
      spCfgLocal[k] = patch[k];
      delete spCfgNotes[k];
    }
    spCfgPending[id] = { keys: keys, at: Date.now() };
    return id;
  }

  function spCfgApply(key, v) {
    var n = spCfgNorm(key, v);
    if (n === undefined) return 'no-key';
    var p = {};
    p[key] = n;
    spCfgEnqueue(p);
    return 'ok';
  }

  /* bridge receipts: consume __zprism-cfg-ack once per ack timestamp, expire
   * stale pending patches, and prune overrides that now equal the snapshot.
   * This state machine owns the DATA, so it must run whether or not the
   * settings card is mounted: a card closed mid-save would otherwise pin the
   * optimistic override forever and answer a later snapshot with a stale
   * value (or mark a genuinely-saved patch as a timeout on reopen). The
   * card-bound repainting lives in spSyncCfg below. */
  var spCfgAckAt = 0;
  function spCfgSettle() {
    var now = Date.now();
    var changed = false;
    var ack = null;
    try { ack = JSON.parse(localStorage.getItem(SP_CFG_ACK_KEY) || 'null'); } catch (e) {}
    if (ack && ack.results && ack.at && spCfgAckAt !== ack.at) {
      spCfgAckAt = ack.at;
      for (var i = 0; i < ack.results.length; i++) {
        var r = ack.results[i];
        var pend = spCfgPending[r.id];
        if (!pend) continue;
        delete spCfgPending[r.id];
        changed = true;
        for (var j = 0; j < pend.keys.length; j++) {
          var key = pend.keys[j];
          if (r.ok && r.values && key in r.values) {
            spCfgLocal[key] = r.values[key];
            spCfgNotes[key] = { state: 'ok', msg: '', at: now };
          } else {
            delete spCfgLocal[key]; // revert the optimistic override
            spCfgNotes[key] = { state: 'err', msg: r.error || 'error', at: now };
          }
        }
      }
    }
    for (var id in spCfgPending) {
      if (now - spCfgPending[id].at <= SP_CFG_PENDING_MS) continue;
      var keys = spCfgPending[id].keys;
      delete spCfgPending[id];
      changed = true;
      for (var q = 0; q < keys.length; q++) {
        delete spCfgLocal[keys[q]];
        spCfgNotes[keys[q]] = { state: 'err', msg: 'timeout', at: now };
      }
    }
    for (var lk in spCfgLocal) {
      if (spCfgSnap && lk in spCfgSnap && spCfgLocal[lk] === spCfgSnap[lk]) delete spCfgLocal[lk];
    }
    return changed;
  }

  /* Receipts resolved THIS tick repaint the affected controls immediately
   * (spSyncCfg runs after spSyncRow in the spSync pass — without this the
   * revert/saved state would only show one tick later). */
  function spSyncCfg(card) {
    var now = Date.now();
    var changed = spCfgSettle();
    if (changed && typeof spSyncRow === 'function') {
      for (var d2 = 0; d2 < SP_CFG_DEFS.length; d2++) {
        var rr = typeof spRowById === 'function' ? spRowById(SP_CFG_DEFS[d2].row) : null;
        if (rr) spSyncRow(rr);
      }
    }
    for (var d = 0; d < SP_CFG_DEFS.length; d++) {
      var def = SP_CFG_DEFS[d];
      var el = card.querySelector('[data-dsc="' + def.row + '"]');
      if (!el) continue;
      var note = spCfgNotes[def.key];
      var txt = null, err = false, warn = false;
      if (note && note.state === 'err' && now - note.at <= SP_CFG_ERR_SHOW_MS) {
        txt = uiT('cfgSaveFail') + (note.msg ? ' (' + note.msg + ')' : '');
        err = true;
      } else if (note && note.state === 'ok' && now - note.at <= SP_CFG_OK_SHOW_MS) {
        txt = uiT('cfgSaved');
        warn = true;
      } else {
        for (var pid in spCfgPending) {
          if (spCfgPending[pid].keys.indexOf(def.key) >= 0) { txt = uiT('cfgSaving'); warn = true; break; }
        }
      }
      if (txt === null) txt = uiT(def.dsc);
      if (el.textContent !== txt) el.textContent = txt;
      el.classList.toggle('zp-sc-warn', warn);
      el.classList.toggle('zp-sc-err', err);
    }
  }

  var SP_PREFS = [
    { key: '__zprism-theme-scopes', def: { dark: 'prism', light: 'prism' },
      read: function () { return { dark: scopes.dark, light: scopes.light }; },
      normalize: function (v) {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return { dark: 'prism', light: 'prism' };
        return { dark: spThemeName(v.dark), light: spThemeName(v.light) };
      },
      apply: function (n) { setScopeTheme('dark', n.dark); setScopeTheme('light', n.light); } },
    { key: '__zprism-lang', def: 'en',
      read: function () { return uiLangPref; },
      normalize: function (v) { return spOneOf(v, ['auto', 'en', 'zh'], 'en'); },
      apply: function (n) { setUiLang(n); } },
    { key: '__zprism-quota-mode', def: 'used',
      read: function () { return quotaMode; },
      normalize: function (v) { return spOneOf(v, ['used', 'remaining'], 'used'); },
      apply: function (n) { setQuotaMode(n); } },
    { key: '__zprism-layer', def: 'top',
      read: function () { return layerMode; },
      normalize: function (v) { return spOneOf(v, ['top', 'normal'], 'top'); },
      apply: function (n) { setLayerMode(n); } },
    { key: '__zprism-beam', def: 'off',
      read: function () { return beamMode; },
      normalize: function (v) { return spOneOf(v, ['off', 'theme', 'quota'], 'off'); },
      apply: function (n) { if (typeof setBeamMode === 'function') setBeamMode(n); } },
    { key: '__zprism-rim', def: 'prism',
      read: function () { return rimMode; },
      normalize: function (v) { return spOneOf(v, ['prism', 'theme', 'off'], 'prism'); },
      apply: function (n) { if (typeof setRimMode === 'function') setRimMode(n); } },
    { key: '__zprism-aura', def: 'off',
      read: function () { return auraMode; },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'off'); },
      apply: function (n) { if (typeof setAuraMode === 'function') setAuraMode(n); } },
    { key: '__zprism-motion', def: 'full',
      read: function () { return motionLevel; },
      normalize: function (v) { return normMotionLevel(v) || 'full'; },
      apply: function (n) { if (typeof setMotionLevel === 'function') setMotionLevel(n); } },
    { key: '__zprism-ambient', def: 100,
      read: function () { return ambientIntensity; },
      normalize: function (v) { var n = normAmbientIntensity(v); return n === null ? 100 : n; },
      apply: function (n) { if (typeof setAmbientIntensity === 'function') setAmbientIntensity(n); } },
    { key: '__zprism-vial-mode', def: 'vial',
      read: function () { return vialCardMode(); },
      normalize: function (v) { return spOneOf(v, ['vial', 'bar'], 'vial'); },
      apply: function (n) { vialSetCardMode(n); } },
    { key: '__zprism-wb-foldmin', def: 360,
      read: function () { return wbFoldMin; },
      normalize: function (v) {
        var num = Number(v);
        return isFinite(num) ? Math.max(SP_FOLD_MIN, Math.min(SP_FOLD_MAX, Math.round(num))) : 360;
      },
      apply: function (n) { if (typeof wbSetFoldMin === 'function') wbSetFoldMin(n); } },
    { key: '__zprism-hud-hidden', def: false,
      read: function () {
        var hud = document.getElementById('zprism-hud');
        return !!(hud && (hud.classList.contains('zp-hidden') || hud.classList.contains('zp-gone')));
      },
      normalize: function (v) { return v === true || v === 1 || v === '1'; },
      apply: function (n) {
        if (n && typeof window.__zprism.hide === 'function') window.__zprism.hide();
        else if (!n && typeof window.__zprism.show === 'function') window.__zprism.show();
      } },
    { key: '__zprism-thought-mode', def: 'off',
      read: function () { return thMode; },
      normalize: function (v) { return spOneOf(v, ['off', 'bilingual', 'immersive'], 'off'); },
      apply: function (n) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ mode: n }); } },
    { key: '__zprism-thought-engine', def: 'mt',
      read: function () { return thEngine; },
      normalize: function (v) { return spOneOf(v, ['mt', 'glm'], 'mt'); },
      apply: function (n) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ engine: n }); } },
    { key: '__zprism-thought-trigger', def: 'stream',
      read: function () { return thTrigger; },
      normalize: function (v) { return spOneOf(v, ['stream', 'expand'], 'stream'); },
      apply: function (n) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ trigger: n }); } },
    { key: '__zprism-omni-linktarget', def: 'panel',
      read: function () { return omniCfg.linkTarget; },
      normalize: function (v) { return spOneOf(v, ['panel', 'external'], 'panel'); },
      apply: function (n) { omniConfigure({ linkTarget: n }); } },
    /* P3 font override axes: values are {"m":"host"|"custom","v":"<stack>"}
     * objects; zpFontNormState (19e) folds any illegal shape back to the
     * host default and zpFontApplyState lands it live + persists */
    { key: '__zprism-font-body', def: { m: 'host', v: '' },
      read: function () { return zpFontReadState('body'); },
      normalize: function (v) { return zpFontNormState(v); },
      apply: function (n) { zpFontApplyState('body', n); } },
    { key: '__zprism-font-code', def: { m: 'host', v: '' },
      read: function () { return zpFontReadState('code'); },
      normalize: function (v) { return zpFontNormState(v); },
      apply: function (n) { zpFontApplyState('code', n); } },
    /* P1 bridge keys: config.json through the outbox (daemon re-validates).
     * Import/reset batch them into ONE outbox patch so a single daemon
     * consumption applies the whole snapshot atomically. */
    { key: 'omniModule', bridge: true, def: 'on',
      read: function () { return spCfgGet('omniModule'); },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'on'); },
      apply: function (n) { var p = {}; p.omniModule = n; spCfgEnqueue(p); } },
    { key: 'mcpIframe', bridge: true, def: 'on',
      read: function () { return spCfgGet('mcpIframe'); },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'on'); },
      apply: function (n) { var p = {}; p.mcpIframe = n; spCfgEnqueue(p); } },
    { key: 'peakBadge', bridge: true, def: 'on',
      read: function () { return spCfgGet('peakBadge'); },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'on'); },
      apply: function (n) { var p = {}; p.peakBadge = n; spCfgEnqueue(p); } },
    { key: 'customCss', bridge: true, def: 'off',
      read: function () { return spCfgGet('customCss'); },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'off'); },
      apply: function (n) { var p = {}; p.customCss = n; spCfgEnqueue(p); } },
    { key: 'unreadBadge', bridge: true, def: 'on',
      read: function () { return spCfgGet('unreadBadge'); },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'on'); },
      apply: function (n) { var p = {}; p.unreadBadge = n; spCfgEnqueue(p); } },
    { key: 'quotaRefresh', bridge: true, def: 'on',
      read: function () { return spCfgGet('quotaRefresh'); },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'on'); },
      apply: function (n) { var p = {}; p.quotaRefresh = n; spCfgEnqueue(p); } },
    { key: 'genFreshSeconds', bridge: true, def: 90,
      read: function () { return spCfgGet('genFreshSeconds'); },
      normalize: function (v) { return spCfgNorm('genFreshSeconds', v); },
      apply: function (n) { var p = {}; p.genFreshSeconds = n; spCfgEnqueue(p); } },
    { key: 'thoughtModel', bridge: true, def: null,
      read: function () { return spCfgGet('thoughtModel'); },
      normalize: function (v) { return spCfgNorm('thoughtModel', v); },
      apply: function (n) { var p = {}; p.thoughtModel = n; spCfgEnqueue(p); } },
    { key: 'hudWidth', bridge: true, def: 280,
      read: function () { return spCfgGet('hudWidth'); },
      normalize: function (v) { return spCfgNorm('hudWidth', v); },
      apply: function (n) {
        var p = {}; p.hudWidth = n; spCfgEnqueue(p);
        if (typeof hudWidthSync === 'function') hudWidthSync();
      } },
  ];

  /* export: { schema, version, exportedAt, settings } — whitelist only */
  function spExportSettings() {
    var settings = {};
    for (var i = 0; i < SP_PREFS.length; i++) settings[SP_PREFS[i].key] = SP_PREFS[i].read();
    return JSON.stringify({
      schema: SP_EXPORT_SCHEMA,
      version: PRISM_VERSION,
      exportedAt: new Date().toISOString(),
      settings: settings,
    }, null, 2);
  }

  /* deep-copy a plain object dropping __proto__/constructor/prototype keys
   * (JSON.parse defines them as own properties, so Object.keys sees them) */
  var SP_FORBIDDEN_KEY_RE = /__proto__|constructor|prototype/;
  function spSanitizePlain(o, depth) {
    if (!o || typeof o !== 'object' || depth > 2) return null;
    var out = Array.isArray(o) ? [] : {};
    var keys = Object.keys(o);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (SP_FORBIDDEN_KEY_RE.test(k)) continue;
      var val = o[k];
      out[k] = val && typeof val === 'object' ? spSanitizePlain(val, depth + 1) : val;
    }
    return out;
  }

  function spImportSettings(text) {
    if (typeof text !== 'string' || !text.length) return { ok: false, error: 'empty' };
    if (text.length > SP_IMPORT_MAX) return { ok: false, error: 'oversize' };
    var root;
    try { root = JSON.parse(text); } catch (e) { return { ok: false, error: 'parse' }; }
    if (!root || typeof root !== 'object' || Array.isArray(root)) return { ok: false, error: 'shape' };
    var src = root.settings && typeof root.settings === 'object' && !Array.isArray(root.settings)
      ? root.settings : root;
    src = spSanitizePlain(src, 0);
    if (!src) return { ok: false, error: 'shape' };
    var applied = 0, skipped = 0, bridgePatch = null;
    for (var i = 0; i < SP_PREFS.length; i++) {
      var p = SP_PREFS[i];
      if (!(p.key in src)) continue;
      if (SP_FORBIDDEN_KEY_RE.test(p.key)) { skipped++; continue; }
      var n = p.normalize(src[p.key]);
      if (p.bridge) {
        if (!bridgePatch) bridgePatch = {};
        bridgePatch[p.key] = n;
      } else {
        p.apply(n);
      }
      applied++;
    }
    if (bridgePatch) spCfgEnqueue(bridgePatch); // one daemon consumption for the whole import
    if (!applied) return { ok: false, error: 'no-legal-key', skipped: skipped };
    if (typeof spSync === 'function') spSync();
    return { ok: true, applied: applied, skipped: skipped };
  }

  function spResetSettings() {
    var bridgePatch = {};
    for (var i = 0; i < SP_PREFS.length; i++) {
      var p = SP_PREFS[i];
      var n = p.normalize(p.def);
      if (p.bridge) bridgePatch[p.key] = n;
      else p.apply(n);
    }
    if (Object.keys(bridgePatch).length) spCfgEnqueue(bridgePatch);
    if (typeof spSync === 'function') spSync();
    return { ok: true, reset: SP_PREFS.length };
  }

  /* ---- HostViewGate (full-page host routes hide every overlay) ----------
   * Settings and Automations are same-document full-page routes with no hash
   * change (HOST_FACTS #27); the conversation stays mounted UNDER them, so
   * the fixed-position floats on documentElement keep hovering above those
   * pages, beam/rim keep re-drawing around the buried composer, and the
   * telemetry dock falls back next to the HUD (12-04 user report: PRISM
   * residue on settings/workflow pages). Two cover shapes:
   *   - settings route: [data-testid="settings-page"] + settings-back-button
   *     (the back button is what the real route ships and the five offline
   *     card fixtures don't, keeping the chat-view state for those suites);
   *   - automations route: its own tab strip / status filter / list /
   *     drag-region markers — live probe 12-04: BOTH automations tabs mount
   *     a lighter page WITHOUT the settings shell (the settings-shell variant
   *     seen once is not stable), and "automations-open" also exists on chat
   *     so the sidebar entry must not be a marker.
   * Cover state = html[data-zp-view="cover"]: one !important rule hides
   * every persistent/summoned overlay; transitions also park rim/beam rAF
   * and close composer-anchored popovers so nothing animates unseen. The
   * PRISM settings card (19b) lives inside the host page flow and is
   * intentionally not gated. */

  var VIEW_COVER_PAGE_SEL = '[data-testid="settings-page"]';
  var VIEW_COVER_BACK_SEL = '[data-testid="settings-back-button"]';
  var VIEW_COVER_AUTO_SEL = '[data-testid="automations-page-tab-automation"],[data-testid="automations-page-tab-workflow"],[data-testid="automations-status-filter"],[data-testid="automations-list"],[data-testid="automations-main-drag-region"]';
  var viewCovered = false;

  function zpViewCovered() {
    return viewCovered;
  }

  function viewGateEnsureStyle() {
    var st = document.getElementById('zprism-view-style');
    if (st) return;
    st = document.createElement('style');
    st.id = 'zprism-view-style';
    st.textContent =
      'html[data-zp-view="cover"] #zprism-hud,' +
      'html[data-zp-view="cover"] #zprism-vial-dock,' +
      'html[data-zp-view="cover"] #zprism-wb-trigger,' +
      'html[data-zp-view="cover"] #zprism-wb-outline,' +
      'html[data-zp-view="cover"] #zprism-vial-pop,' +
      'html[data-zp-view="cover"] #zprism-beam,' +
      'html[data-zp-view="cover"] #zprism-rim,' +
      'html[data-zp-view="cover"] #zprism-aura,' +
      'html[data-zp-view="cover"] #zprism-thought-sub,' +
      'html[data-zp-view="cover"] #zprism-subagent-card,' +
      'html[data-zp-view="cover"] #zprism-bgquota-card,' +
      'html[data-zp-view="cover"] #zprism-compact-card,' +
      'html[data-zp-view="cover"] #zprism-ctx-audit-card,' +
      'html[data-zp-view="cover"] #zprism-reset-tip,' +
      'html[data-zp-view="cover"] #zprism-omni-panel,' +
      'html[data-zp-view="cover"] #zprism-omni-menu,' +
      'html[data-zp-view="cover"] #zprism-omni-toast' +
      '{display:none!important}';
    document.documentElement.appendChild(st);
  }

  function viewGateSync() {
    var pg = null, auto = null;
    try { pg = document.querySelector(VIEW_COVER_PAGE_SEL); } catch (e) {}
    try { auto = document.querySelector(VIEW_COVER_AUTO_SEL); } catch (e) {}
    var covered = Boolean(auto) || Boolean(pg && document.querySelector(VIEW_COVER_BACK_SEL));
    var want = covered ? 'cover' : 'chat';
    var attr = null;
    try { attr = document.documentElement.getAttribute('data-zp-view'); } catch (e) {}
    /* write the attr even when the state is unchanged (sweep/UNMOUNT strips
     * it; a re-boot on a covered document must restore it) — but only run the
     * transition actions on a real flip */
    if (covered === viewCovered && attr === want) return;
    var was = viewCovered;
    viewCovered = covered;
    try {
      document.documentElement.setAttribute('data-zp-view', want);
    } catch (e) {}
    if (covered && !was) {
      /* park the composer-followers and close anchored popovers so no hidden
       * rAF/GL keeps burning frames while the host page covers the chat */
      rimPark(true);
      beamParkTimers();
      beamFade = 0;
      if (beamEl) beamEl.style.display = 'none';
      vialPopClose();
      if (typeof ctxAuditCardClose === 'function') ctxAuditCardClose();
      wbCloseOutline();
      hideResetTip();
      if (typeof pdOnCoverView === 'function') pdOnCoverView(); // discard an interrupted burst (19f)
    } else if (!covered && was) {
      /* C1: returning to the chat is a real page-shape change, so it is the seam
       * a parked consumer gets its next attempt at — no timer of its own, and a
       * module that is still broken just parks again. */
      zpCapUnpark();
      beamSync(true);
      rimSync(true);
      vialDockSync(); // re-anchor the pill into the composer toolbar
      /* 19f: this cover→chat edge is the only valid start for an armed render
       * checkup (the cover view parks the rAF feeds, so measuring it is moot);
       * a no-op boolean test when nothing is armed */
      if (typeof pdOnChatView === 'function') pdOnChatView();
    }
  }

  function viewGateBuild() {
    viewGateEnsureStyle();
    viewGateSync();
    zpAddInterval(viewGateSync, 1000, { pauseWhenHidden: true });
  }

  /* ---- font override axes (settings center P3, minimal two-axis) ------- */
  /* The host is a Tailwind v4 font-token system: @layer theme defines
   * --font-sans / --font-mono, --default-font-family / --default-mono-
   * font-family are var() references to them, and the base html/:host rule,
   * the code/kbd/samp/pre rule and the .font-sans/.font-mono utilities all
   * read those two variables. Overriding the two root variables therefore
   * re-fonts the whole host UI. #zprism-font-style carries unlayered
   * `html:root{--font-sans:...}` / `--font-mono:...` lines (written only for
   * axes in custom mode with a legal stack) — unlayered rules beat the
   * host's layered @layer theme definitions and their :root:lang(ja)/ko
   * siblings regardless of specificity. Two hard boundaries by design:
   * KaTeX (.katex*) keeps its hardcoded formula fonts, and PRISM's own
   * floating chrome (HUD etc.) keeps its monospace (not synced).
   *
   * Per-axis storage: __zprism-font-body / __zprism-font-code hold
   * {"m":"host"|"custom","v":"<stack>"}; host keeps v so flipping back to
   * custom restores the last stack. Registered in SP_PREFS (19c) so export/
   * import/reset cover both keys; illegal values fall back to the host
   * state. zpFontSanitizeStack/zpFontNormState are pure functions, pinned
   * by app/tools/fonts-test.mjs (style mirrors the config-bridge validator). */

  var LS_FONT_BODY_KEY = '__zprism-font-body';
  var LS_FONT_CODE_KEY = '__zprism-font-code';
  var FONT_STACK_MAX = 160; // stack chars; longer is rejected, not truncated
  var FONT_STACK_CHAR_RE = /^[A-Za-z0-9 \t,._\-' "()]+$/;
  var FONT_STACK_BAD_RE = /[{};@\\]|url\s*\(/i;
  var fontStates = { body: { m: 'host', v: '' }, code: { m: 'host', v: '' } };
  var fontErrs = { body: false, code: false }; // inline invalid-input hint state

  /* pure: legal stack → trimmed string; anything hostile/empty/oversize →
   * null (caller folds it back to the host state). Allows letters/digits/
   * spaces/tabs/, - _ . quotes/parens; rejects {}, ;, @, backslash and url(. */
  function zpFontSanitizeStack(v) {
    if (typeof v !== 'string') return null;
    var s = v.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');
    if (!s.length || s.length > FONT_STACK_MAX) return null;
    if (FONT_STACK_BAD_RE.test(s)) return null;
    if (!FONT_STACK_CHAR_RE.test(s)) return null;
    return s;
  }
  /* pure: raw parsed LS/import payload → legal {m, v}; custom without a
   * legal stack folds to host ("empty stack == host") */
  function zpFontNormState(raw) {
    var src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    var m = src && src.m === 'custom' ? 'custom' : 'host';
    var v = zpFontSanitizeStack(src ? src.v : null);
    if (m === 'custom' && !v) m = 'host';
    return { m: m, v: v || '' };
  }
  function zpFontLoadState(key) {
    var out = { m: 'host', v: '' };
    try {
      var raw = localStorage.getItem(key);
      if (raw) out = zpFontNormState(JSON.parse(raw));
    } catch (e) {}
    return out;
  }
  fontStates.body = zpFontLoadState(LS_FONT_BODY_KEY);
  fontStates.code = zpFontLoadState(LS_FONT_CODE_KEY);

  function zpFontReadState(axis) {
    var s = fontStates[axis];
    return s ? { m: s.m, v: s.v } : { m: 'host', v: '' };
  }
  function zpFontSaveState(axis) {
    try {
      localStorage.setItem(axis === 'body' ? LS_FONT_BODY_KEY : LS_FONT_CODE_KEY,
        JSON.stringify(zpFontReadState(axis)));
    } catch (e) {}
  }
  function zpFontApplyStyle() {
    var el = document.getElementById('zprism-font-style');
    var css = '';
    var body = zpFontSanitizeStack(fontStates.body.v);
    var code = zpFontSanitizeStack(fontStates.code.v);
    if (fontStates.body.m === 'custom' && body) css += 'html:root{--font-sans:' + body + '}';
    if (fontStates.code.m === 'custom' && code) css += 'html:root{--font-mono:' + code + '}';
    if (!css) {
      if (el) el.remove(); // host state on every axis → zero injected style
      return false;
    }
    if (!el) {
      el = document.createElement('style');
      el.id = 'zprism-font-style';
      (document.head || document.documentElement).appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
    return true;
  }
  function zpFontSetMode(axis, m) {
    var s = fontStates[axis];
    if (!s) return 'no-axis';
    s.m = m === 'custom' ? 'custom' : 'host';
    fontErrs[axis] = false;
    zpFontSaveState(axis);
    zpFontApplyStyle(); // custom with an empty/stale v writes nothing yet
    if (typeof spSync === 'function') spSync();
    return zpFontReadState(axis);
  }
  /* commit from the row input (change / blur). Legal → custom + live style;
   * illegal → the axis falls back to the host state and the row shows the
   * error hint (input stays visible until fixed or re-flipped). */
  function zpFontCommitInput(axis, raw) {
    var s = fontStates[axis];
    if (!s) return 'no-axis';
    var clean = zpFontSanitizeStack(typeof raw === 'string' ? raw : '');
    if (!clean) {
      fontErrs[axis] = true;
      s.m = 'host';
      zpFontSaveState(axis);
      zpFontApplyStyle();
      if (typeof spSync === 'function') spSync();
      return 'invalid';
    }
    fontErrs[axis] = false;
    s.v = clean;
    s.m = 'custom';
    zpFontSaveState(axis);
    var applied = zpFontApplyStyle();
    if (typeof spSync === 'function') spSync();
    return applied ? 'applied' : 'custom';
  }
  /* SP_PREFS apply hook (import / reset): normalized payload lands directly */
  function zpFontApplyState(axis, n) {
    var s = fontStates[axis];
    if (!s) return;
    fontStates[axis] = zpFontNormState(n);
    fontErrs[axis] = false;
    zpFontSaveState(axis);
    zpFontApplyStyle();
  }
  function zpFontInputCommit(el) { // delegated change/focusout target from 19b
    var axis = el && el.getAttribute ? el.getAttribute('data-axis') : null;
    if (axis !== 'body' && axis !== 'code') return 'no-axis';
    return zpFontCommitInput(axis, el.value);
  }
  /* 19b spSyncRow hook for the dual+font rows: input visibility/value and
   * the row description error hint (text mirrors spSyncCfg's err pattern) */
  function zpFontSyncRow(r, c) {
    var axis = r.font;
    var s = fontStates[axis];
    if (!s || !c) return;
    var inp = c.querySelector('.zp-sc-fontin');
    var show = s.m === 'custom' || fontErrs[axis];
    if (inp) {
      if (inp.hidden !== !show) inp.hidden = !show;
      if (show && document.activeElement !== inp && inp.value !== s.v) inp.value = s.v;
      inp.classList.toggle('zp-sc-font-bad', !!fontErrs[axis]);
    }
    var dsc = document.querySelector('[data-dsc="' + r.id + '"]');
    if (dsc) {
      var txt = fontErrs[axis] ? uiT('fontErrInvalid') : uiT(r.dsc);
      if (dsc.textContent !== txt) dsc.textContent = txt;
      dsc.classList.toggle('zp-sc-err', !!fontErrs[axis]);
    }
  }
  /* 19b spControlHtml hook for kind 'dual' + font axis: two-segment toggle
   * plus the inline stack input (shown in custom mode or on an error) */
  function zpFontControlHtml(r) {
    var axis = r.font;
    var s = fontStates[axis];
    var labEsc = wbEsc(uiT(r.lab));
    var showInp = s.m === 'custom' || fontErrs[axis];
    return '<span class="zp-sc-fontctl" id="' + r.id + '" data-value="' + s.m +
      '" data-active="' + (s.m === 'custom' ? '1' : '0') + '">' +
      '<span class="zp-sc-dual" role="group" aria-label="' + labEsc + '">' +
      '<button type="button" data-v="host" aria-pressed="' + (s.m === 'host' ? 'true' : 'false') + '">' +
      wbEsc(uiT('fontHost')) + '</button>' +
      '<button type="button" data-v="custom" aria-pressed="' + (s.m === 'custom' ? 'true' : 'false') + '">' +
      wbEsc(uiT('fontCustom')) + '</button>' +
      '</span>' +
      '<input type="text" class="zp-sc-fontin" data-axis="' + axis + '" spellcheck="false"' +
      (showInp ? '' : ' hidden') +
      ' aria-label="' + labEsc + '" placeholder="' + wbEsc(uiT('fontInputPh')) +
      '" value="' + wbEsc(s.v) + '" /></span>';
  }
  function zpFontApiState() {
    var el = document.getElementById('zprism-font-style');
    return {
      body: { mode: fontStates.body.m, value: fontStates.body.v },
      code: { mode: fontStates.code.m, value: fontStates.code.v },
      applied: Boolean(el && el.isConnected)
    };
  }
  function zpFontDiagnostics() {
    var el = document.getElementById('zprism-font-style');
    var len = function (axis) {
      return zpFontSanitizeStack(fontStates[axis].v) ? fontStates[axis].v.length : 0;
    };
    return {
      body: { mode: fontStates.body.m, len: len('body') },
      code: { mode: fontStates.code.m, len: len('code') },
      applied: Boolean(el && el.isConnected),
      styleLen: el ? el.textContent.length : 0
    };
  }
  /* API setter (settings.setFont): optional stack first (validated), then mode */
  function zpFontApiSet(axis, m, v) {
    if (axis !== 'body' && axis !== 'code') return 'no-axis';
    if (typeof v === 'string') {
      var clean = zpFontSanitizeStack(v);
      if (!clean) return 'invalid';
      fontStates[axis].v = clean;
      zpFontSaveState(axis);
    }
    return zpFontSetMode(axis, m === 'custom' ? 'custom' : 'host');
  }
  function fontsBuild() {
    zpFontApplyStyle(); // idempotent: re-boot / re-mount / sweep recovery
  }

  /* ---- render-perf on-demand checkup sub-card (settings P3, plan A) ------ */
  /* Strictly bursty by decision (docs/DECISIONS.md: steady budget ~0.55% core,
   * idle 0 rAF / 0 GPU): folded = a header + badge and nothing else — no rAF,
   * no PerformanceObserver, no timer. The settings page is a cover view whose
   * rAF feeds 19d parks, so a burst can never be measured from inside the
   * card: interaction is "arm here → 19d fires pdOnChatView() on its
   * cover→chat edge → one self-closing PD_MS burst → read the numbers back".
   * Phase 1 appends `//# sourceURL=zcode-prism-boot.js` to the injected
   * payload, which is what lets LoAF script entries bill milliseconds to
   * PRISM instead of the host bundle.
   * Results live in module variables only: no localStorage key and no
   * SP_PREFS entry (plan §4 Q3), so a hot upgrade or unmount drops them.
   * Every node here is built by innerHTML with `data-pdiag*` /
   * `data-pdiag-stat` names — never a `.id =` assignment and never a
   * data-zp-* attribute — so zpSweepStale() and the daemon UNMOUNT_SNIPPET
   * stay symmetric without new entries; the whole sub-card leaves with the
   * settings card it is injected into. */

  var PD_MS = 10000; // window length pinned by docs/DECISIONS.md (10s burst)
  var PD_JUMP_PX = 120; // ≥ this many px with no recent input == a jump
  var PD_JUMP_MS = 200; // input considered "recent" for this long
  var PD_LOAF_MS = 50; // LoAF entries below this are not long frames
  var PD_SCRIPT_MS = 16; // LoAF script entries below this are not worth a row
  var PD_TOPN = 5; // attribution rows listed under the metric grid

  var pdOpen = false; // survives settings-card remounts (deliberate: pdArmed
  var pdArmed = false; // must too, or flipping pages would cancel the arm)
  var pdRun = null; // live sampler, non-null only during the burst
  var pdRes = null; // last completed result (memory only, never persisted)

  /* pure: percentile over an ascending ms list (same ranking as probe-perf) */
  function pdPercent(sorted, p) {
    if (!sorted.length) return 0;
    var i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
    return Math.round(sorted[i] * 10) / 10;
  }
  /* pure: verdict from frame p95 + >=100ms frame count — the one place the
   * red/yellow/green call is made, pinned by app/tools/perf-diag-test.mjs */
  function pdVerdict(p95, gt100) {
    if (p95 <= 34 && gt100 === 0) return 'ok'; // 2 frames of slack at 60Hz
    if (p95 <= 90) return 'warn';
    return 'bad';
  }
  /* pure: LoAF sourceURL → attribution class, driven by the Phase 1
   * sourceURL markers (the un-marked host bundle must land in `host`) */
  function pdClassSrc(u) {
    var s = String(u || '');
    if (/zcode-prism/i.test(s)) return 'prism';
    if (/^about:client/i.test(s)) return 'other';
    if (!s) return 'other';
    return 'host';
  }
  /* pure: raw LoAF script entry → aggregated ms attribution object */
  function pdAddScript(attr, src, dur) {
    var k = pdClassSrc(src);
    attr[k] = Math.round((attr[k] + dur) * 10) / 10;
  }

  /* i18n lives here (04-i18n-format.js is at its line budget) and merges into
   * UI_I18N at boot — uiT() already falls back to the en table. */
  var PD_I18N = {
    en: {
      pdiTitle: 'Render-perf checkup (on demand)',
      pdiIdle: 'standby · 0 rAF',
      pdiArmed: 'armed · back to chat',
      pdiRun: 'sampling · {n}s left',
      pdiDoneOk: 'smooth · P95 {p}ms',
      pdiDoneWarn: 'janky · P95 {p}ms',
      pdiDoneBad: 'stalled · P95 {p}ms',
      pdiSlowTail: '{n} over 100ms',
      pdiHintIdle: 'Arms nothing. After you arm it, the 10s burst starts the moment you leave Settings and stops itself — this card is a cover view, so no sampling happens here.',
      pdiHintArmed: 'Armed: switch back to the conversation (normal scrolling or streaming) and sampling starts by itself.',
      pdiHintRun: 'Burst in progress: {n}s of rAF + long-animation-frame + jump sampling left.',
      pdiArm: 'Arm 10s checkup',
      pdiCancel: 'Cancel arm',
      pdiCopy: 'Copy summary',
      pdiClear: 'Clear',
      pdiCopied: 'Desensitised summary copied ({n} B, no message content).',
      pdiCopyFail: 'Clipboard blocked — the summary is in the console.',
      pdiStats: 'Frame health (10s burst)',
      pdiAttrib: 'Long-frame split (by //# sourceURL=)',
      pdiTop: 'Heaviest LoAF scripts',
      pdiNone: 'No measurement yet — arm it, then browse the conversation.',
      pdiNoLong: 'no long frame in this window',
      pdiNoAttrib: 'long frames carry no script ≥{n}ms (render / compositor / GC)',
      pdiUnsupported: 'long-animation-frame unavailable in this Chromium',
      pdStatP95: 'frame P95',
      pdStatMax: 'slowest frame',
      pdStatLaf: '≥50ms frames',
      pdStatStyle: 'style/layout',
      pdStatPrism: 'PRISM share',
      pdStatJump: 'jumps (no input)',
      pdLegend: 'style/layout {a}ms · PRISM {b}ms · host {c}ms · other {d}ms',
    },
    zh: {
      pdiTitle: '渲染性能按需体检',
      pdiIdle: '待命 · 0 rAF',
      pdiArmed: '已武装 · 切回对话起表',
      pdiRun: '采样中 · 剩 {n}s',
      pdiDoneOk: '流畅 · P95 {p}ms',
      pdiDoneWarn: '轻微卡顿 · P95 {p}ms',
      pdiDoneBad: '明显卡顿 · P95 {p}ms',
      pdiSlowTail: '超100ms {n} 帧',
      pdiHintIdle: '武装本身不接任何表。切回对话时才起表采 10 秒并自动停表——设置页是覆盖视图，在这里采样测不到东西。',
      pdiHintArmed: '已武装：切回对话正常滚动或流式输出即自动起表。',
      pdiHintRun: '采样中：本次突发还剩 {n}s（rAF + 长动画帧 + 无输入跳变）。',
      pdiArm: '武装 10 秒体检',
      pdiCancel: '取消武装',
      pdiCopy: '复制摘要',
      pdiClear: '清空结果',
      pdiCopied: '已生成脱敏诊断摘要（{n} B，不含任何会话正文）。',
      pdiCopyFail: '剪贴板被拦截——摘要已打到控制台。',
      pdiStats: '帧健康度（10 秒突发）',
      pdiAttrib: '长帧时间构成（按 //# sourceURL= 归因）',
      pdiTop: '最重的长帧脚本',
      pdiNone: '尚无数据：先武装，再回对话里滚一段。',
      pdiNoLong: '本次窗口内无长帧',
      pdiNoAttrib: '长帧未记录到 ≥{n}ms 脚本（渲染 / 合成 / GC 所致）',
      pdiUnsupported: '当前 Chromium 不支持 long-animation-frame',
      pdStatP95: '帧 P95',
      pdStatMax: '最长单帧',
      pdStatLaf: '≥50ms 长帧',
      pdStatStyle: '样式/布局',
      pdStatPrism: 'PRISM 归因',
      pdStatJump: '无输入跳动',
      pdLegend: '样式/布局 {a}ms · PRISM {b}ms · 宿主 {c}ms · 其它 {d}ms',
    },
  };
  (function pdMergeI18n() {
    var langs = ['en', 'zh'];
    for (var i = 0; i < langs.length; i++) {
      var tab = UI_I18N[langs[i]];
      var src = PD_I18N[langs[i]];
      if (!tab || !src) continue;
      for (var k in src) tab[k] = src[k];
    }
  })();

  /* ---- sampler: one burst, self-closing, fully torn down ----------------- */

  function pdStopRun() {
    var st = pdRun;
    pdRun = null;
    if (!st) return;
    st.stopped = true;
    if (st.rafId) {
      try { cancelAnimationFrame(st.rafId); } catch (e) {}
      st.rafId = 0;
    }
    if (st.ltObs) { try { st.ltObs.disconnect(); } catch (e) {} st.ltObs = null; }
    if (st.lafObs) { try { st.lafObs.disconnect(); } catch (e) {} st.lafObs = null; }
    for (var i = 0; i < st.binds.length; i++) {
      var b = st.binds[i];
      try { b[0].removeEventListener(b[1], b[2], true); } catch (e) {}
    }
    st.binds.length = 0;
    st.frames.length = 0;
    st.top.length = 0;
    st.seen = null;
    if (st.timer) { clearTimeout(st.timer); st.timer = 0; }
  }

  /* pure over a closed sampler: rank frames, bill LoAF time, count jumps */
  function pdCollect(st) {
    var sorted = st.frames.slice().sort(function (a, b) { return a - b; });
    var gt33 = 0, gt50 = 0, gt100 = 0;
    for (var i = 0; i < sorted.length; i++) {
      if (sorted[i] > 33.4) gt33++;
      if (sorted[i] > 50) gt50++;
      if (sorted[i] > 100) gt100++;
    }
    var elapsed = Math.max(1, st.deadline - st.t0) / 1000;
    var attr = st.attr;
    var scriptMs = attr.prism + attr.host + attr.other;
    var ms = function (v) { return Math.round(v * 10) / 10; };
    var top = st.top.slice().sort(function (a, b) { return b.ms - a.ms; }).slice(0, PD_TOPN);
    return {
      at: Date.now(),
      ms: Math.round(st.lastT - st.t0),
      raf: {
        count: st.frames.length,
        fps: Math.round((st.frames.length / elapsed) * 10) / 10,
        p50: pdPercent(sorted, 0.5),
        p95: pdPercent(sorted, 0.95),
        max: ms(sorted.length ? sorted[sorted.length - 1] : 0),
        gt33: gt33, gt50: gt50, gt100: gt100,
      },
      longtasks: { count: st.lt.count, totalMs: ms(st.lt.totalMs), maxMs: ms(st.lt.maxMs) },
      laf: {
        supported: st.lafSupported,
        count: st.laf.count,
        totalMs: ms(st.laf.totalMs),
        maxMs: ms(st.laf.maxMs),
        styleMs: ms(attr.style),
        scriptMs: ms(scriptMs),
      },
      prismMs: ms(attr.prism),
      hostMs: ms(attr.host),
      otherMs: ms(attr.other),
      prismPct: scriptMs > 0 ? Math.round((attr.prism / scriptMs) * 1000) / 10 : 0,
      top: top,
      jumps: { count: st.jumps.count, maxPx: st.jumps.maxPx, follow: st.jumps.follow, bottom: st.jumps.bottom, other: st.jumps.other },
      verdict: pdVerdict(pdPercent(sorted, 0.95), gt100),
    };
  }

  function pdStartRun(fromArm) {
    pdStopRun(); // defensive: never two bursts at once
    pdArmed = false; // the window is open, so the arm is spent
    var st = {
      stopped: false, fromArm: !!fromArm,
      t0: performance.now(), lastT: 0, deadline: 0, rafId: 0, timer: 0,
      frames: [], last: 0, lt: { count: 0, totalMs: 0, maxMs: 0 }, ltObs: null,
      laf: { count: 0, totalMs: 0, maxMs: 0 }, lafObs: null, lafSupported: false,
      attr: { style: 0, prism: 0, host: 0, other: 0 }, top: [],
      jumps: { count: 0, maxPx: 0, follow: 0, bottom: 0, other: 0 },
      lastInputAt: 0, seen: typeof WeakMap === 'function' ? new WeakMap() : null,
      binds: [],
    };
    st.deadline = st.t0 + PD_MS;
    st.lastT = st.t0;
    var tick = function (t) {
      if (st.stopped || zpStale()) { pdStopRun(); return; }
      st.lastT = t;
      if (document.hidden) st.last = 0; // background stall is not jank
      else if (st.last) {
        var dt = t - st.last;
        if (dt > 0 && dt < 5000 && st.frames.length < 5000) st.frames.push(dt);
      }
      st.last = t;
      if (t >= st.deadline) { pdFinish(st); return; }
      st.rafId = requestAnimationFrame(tick);
    };
    st.rafId = requestAnimationFrame(tick);

    if (typeof PerformanceObserver === 'function') {
      try {
        st.ltObs = new PerformanceObserver(function (list) {
          var es = list.getEntries();
          for (var i = 0; i < es.length; i++) {
            var d = Number(es[i].duration) || 0;
            st.lt.count++;
            st.lt.totalMs += d;
            if (d > st.lt.maxMs) st.lt.maxMs = d;
          }
        });
        st.ltObs.observe({ entryTypes: ['longtask'] });
      } catch (e) { st.ltObs = null; }
      var sup = PerformanceObserver.supportedEntryTypes || [];
      if (sup.indexOf('long-animation-frame') >= 0) {
        st.lafSupported = true;
        try {
          st.lafObs = new PerformanceObserver(function (list) {
            var es = list.getEntries();
            for (var i = 0; i < es.length; i++) {
              var e = es[i];
              var dur = Number(e.duration) || 0;
              if (dur < PD_LOAF_MS) continue;
              st.laf.count++;
              st.laf.totalMs += dur;
              if (dur > st.laf.maxMs) st.laf.maxMs = dur;
              var ss = Number(e.styleAndLayoutStart) || 0;
              var end = (Number(e.startTime) || 0) + dur;
              if (ss > 0 && end > ss) st.attr.style += end - ss;
              var sc = Array.isArray(e.scripts) ? e.scripts : [];
              for (var j = 0; j < sc.length; j++) {
                var s = sc[j] || {};
                var sd = Number(s.duration) || 0;
                pdAddScript(st.attr, s.sourceURL, sd);
                if (sd >= PD_SCRIPT_MS) {
                  st.top.push({
                    src: String(s.sourceURL || '').split('/').pop().split('?')[0] || '<anonymous>',
                    fn: String(s.sourceFunctionName || '').slice(0, 48),
                    inv: String(s.invokerType || '').slice(0, 16),
                    ms: Math.round(sd * 10) / 10,
                  });
                }
              }
            }
          });
          st.lafObs.observe({ entryTypes: ['long-animation-frame'] });
        } catch (e) { st.lafObs = null; }
      }
    }

    var onInput = function () { st.lastInputAt = performance.now(); };
    var onKey = function (ev) {
      var k = ev && ev.key ? String(ev.key) : '';
      if (k === 'PageUp' || k === 'PageDown' || k === 'Home' || k === 'End' ||
        k === 'ArrowUp' || k === 'ArrowDown' || k === ' ') st.lastInputAt = performance.now();
    };
    var onScroll = function (ev) {
      var el = ev && ev.target;
      if (!el || el.nodeType !== 1 || !st.seen) return;
      var cls = el.className;
      if (typeof cls !== 'string' || cls.indexOf('overflow-y-auto') < 0) return;
      var top = el.scrollTop;
      if (typeof top !== 'number' || !isFinite(top)) return;
      var prev = st.seen.get(el);
      var now = performance.now();
      if (prev !== undefined) {
        var delta = top - prev;
        var px = Math.abs(delta);
        if (px >= PD_JUMP_PX && !(st.lastInputAt > 0 && now - st.lastInputAt <= PD_JUMP_MS)) {
          st.jumps.count++;
          if (px > st.jumps.maxPx) st.jumps.maxPx = Math.round(px);
          if (el.hasAttribute('data-following')) st.jumps.follow++;
          else if (delta > 0 && el.scrollHeight - top - el.clientHeight < 80) st.jumps.bottom++;
          else st.jumps.other++;
        }
      }
      st.seen.set(el, top);
    };
    var bind = function (type, fn) {
      document.addEventListener(type, fn, { passive: true, capture: true });
      st.binds.push([document, type, fn]);
    };
    bind('wheel', onInput);
    bind('touchstart', onInput);
    bind('pointerdown', onInput);
    bind('keydown', onKey);
    bind('scroll', onScroll);
    /* Deadline watchdog: rAF stops being delivered when the window is
     * occluded or the renderer idles (headless does both), and a burst that
     * never closes would keep its 5 listeners and 2 observers alive
     * indefinitely. One-shot, cleared by pdStopRun — the folded/armed
     * standby contract stays timer-free because this only exists mid-window. */
    st.timer = setTimeout(function () { if (!st.stopped) pdFinish(st); }, PD_MS + 250);
    pdRun = st;
    return st;
  }

  function pdFinish(st) {
    var res = pdCollect(st);
    pdStopRun();
    pdRes = res;
    pdSyncDom();
    if (typeof spSync === 'function') spSync(); // refresh the fold summary line
  }

  /* 19d viewGateSync hook: the cover→chat edge is the only place a burst can
   * be started from. Zero cost when unarmed (one boolean test per flip). */
  function pdOnChatView() {
    if (!pdArmed || pdRun) return;
    if (zpStale()) { pdArmed = false; return; }
    pdStartRun(true);
    pdSyncDom();
  }

  /* 19d hook for the opposite edge: going back to Settings mid-burst would
   * measure a parked cover view, so the partial window is discarded and an
   * armed window keeps its arm — the next cover→chat flip retries it whole. */
  function pdOnCoverView() {
    if (!pdRun) return;
    pdArmed = !!pdRun.fromArm;
    pdStopRun();
    pdSyncDom();
  }

  /* ---- state transitions ------------------------------------------------- */

  function pdArm() {
    if (pdRun) return 'running';
    pdArmed = !pdArmed;
    pdSyncDom();
    return pdArmed ? 'armed' : 'idle';
  }
  function pdToggleOpen() {
    pdOpen = !pdOpen;
    pdSyncDom();
    return pdOpen;
  }
  /* API path for probes / live verification: the click route is the product,
   * this only mirrors it for scripted expansion (assertions must still read
   * the real DOM, never this flag) */
  function pdApiSetOpen(v) {
    pdOpen = !!v;
    pdSyncDom();
    return pdOpen;
  }
  function pdClear() {
    pdRes = null;
    pdArmed = false;
    pdStopRun();
    pdSyncDom();
  }

  /* copy path mirrors 19b cfgCopy: execCommand → clipboard → console */
  function pdCopySummary() {
    var txt = pdSummaryText();
    try {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.setAttribute('aria-hidden', 'true');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.select();
      var ok = !!(document.execCommand && document.execCommand('copy'));
      ta.remove();
      if (ok) return { ok: true, n: txt.length };
    } catch (e) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        navigator.clipboard.writeText(txt).catch(function () { console.log('[zcode-prism] perf summary', txt); });
        return { ok: true, n: txt.length };
      } catch (e) {}
    }
    console.log('[zcode-prism] perf summary', txt);
    return { ok: false };
  }
  function pdSummaryText() {
    var r = pdRes;
    if (!r) return JSON.stringify({ armed: pdArmed, result: null }, null, 2);
    return JSON.stringify({
      prism: PRISM_VERSION,
      verdict: r.verdict,
      raf: r.raf,
      longtasks: r.longtasks,
      loaf: r.laf,
      attributionMs: { styleLayout: r.laf.styleMs, prism: r.prismMs, host: r.hostMs, other: r.otherMs },
      prismSharePct: r.prismPct,
      jumps: r.jumps,
    }, null, 2);
  }

  /* ---- DOM (injected into the 19b settings card by innerHTML) ------------ */

  var PD_STAT_KEYS = ['p95', 'max', 'laf', 'style', 'prism', 'jump'];
  var PD_STAT_LAB = {
    p95: 'pdStatP95', max: 'pdStatMax', laf: 'pdStatLaf',
    style: 'pdStatStyle', prism: 'pdStatPrism', jump: 'pdStatJump',
  };

  function pdView() {
    if (pdRun) {
      var left = Math.max(0, Math.ceil((pdRun.deadline - performance.now()) / 1000));
      return { state: 'run', cls: 'zp-sc-diag-err', badge: uiT('pdiRun').replace('{n}', String(left)),
        hint: uiT('pdiHintRun').replace('{n}', String(left)) };
    }
    if (pdArmed) return { state: 'armed', cls: '', badge: uiT('pdiArmed'), hint: uiT('pdiHintArmed') };
    var r = pdRes;
    if (r) {
      var key = r.verdict === 'ok' ? 'pdiDoneOk' : (r.verdict === 'warn' ? 'pdiDoneWarn' : 'pdiDoneBad');
      var cls = r.verdict === 'ok' ? 'zp-sc-diag-ok' : (r.verdict === 'bad' ? 'zp-sc-diag-err' : '');
      /* the ok→warn edge is counted in slow frames, not in P95: a healthy
       * 17.5ms P95 next to one 183ms frame reads as a contradiction until the
       * badge says what the verdict actually counted (user report 12-06) */
      var bt = uiT(key).replace('{p}', String(r.raf.p95));
      if (r.raf.gt100 > 0) bt += ' · ' + uiT('pdiSlowTail').replace('{n}', String(r.raf.gt100));
      return { state: 'done', cls: cls, badge: bt, hint: uiT('pdiStats') };
    }
    return { state: 'idle', cls: '', badge: uiT('pdiIdle'), hint: uiT('pdiHintIdle') };
  }

  function pdCellsHtml() {
    var out = '';
    for (var i = 0; i < PD_STAT_KEYS.length; i++) {
      var k = PD_STAT_KEYS[i];
      out += '<div class="zp-sc-diag-stat">' +
        '<span class="zp-sc-diag-sl">' + wbEsc(uiT(PD_STAT_LAB[k])) + '</span>' +
        '<span class="zp-sc-diag-sv" data-pdiag-stat="' + k + '">—</span></div>';
    }
    return out;
  }

  function pdBodyHtml() {
    var segs = [['style', 'var(--color-warning,#f59e0b)'], ['prism', 'var(--color-brand,#2dd4bf)'],
      ['host', 'color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)'], ['other', 'var(--color-destructive,#ef4444)']];
    var bar = '';
    for (var i = 0; i < segs.length; i++) {
      bar += '<span data-pdiag-seg="' + segs[i][0] + '" style="display:block;height:6px;width:0%;background:' + segs[i][1] + '"></span>';
    }
    return '<div class="zp-sc-diag-grid" data-pdiag="stats">' + pdCellsHtml() + '</div>' +
      '<div class="zp-sc-diag-errbox">' +
      '<div class="zp-sc-diag-lhead"><span class="zp-sc-diag-subt">' + wbEsc(uiT('pdiAttrib')) + '</span></div>' +
      '<div style="display:grid;grid-auto-flow:column;grid-auto-columns:0fr;gap:2px;border-radius:3px;overflow:hidden">' + bar + '</div>' +
      '<div class="zp-sc-diag-errtxt" data-pdiag="leg">' + wbEsc(uiT('pdiNone')) + '</div></div>' +
      '<div class="zp-sc-diag-lines" data-pdiag="topwrap">' +
      '<div class="zp-sc-diag-lhead"><span class="zp-sc-diag-subt">' + wbEsc(uiT('pdiTop')) + '</span>' +
      '<span class="zp-sc-diag-lcnt" data-pdiag="topCount">0</span></div>' +
      '<div class="zp-sc-diag-llist" data-pdiag="topList"><div class="zp-sc-diag-empty">' + wbEsc(uiT('pdiNone')) + '</div></div></div>' +
      '<div class="zp-sc-cfgbar">' +
      '<button type="button" class="zp-sc-pillbtn" data-pdiag="copy">' + wbEsc(uiT('pdiCopy')) + '</button>' +
      '<button type="button" class="zp-sc-pillbtn" data-pdiag="clear">' + wbEsc(uiT('pdiClear')) + '</button></div>';
  }

  function pdHtml() {
    var v = pdView();
    return '<div class="zp-sc-diag' + (pdOpen ? ' zp-sc-diag-open' : '') + '" data-pdiag="root">' +
      '<button type="button" class="zp-sc-diag-head" data-pdiag="toggle" aria-expanded="' + (pdOpen ? 'true' : 'false') + '">' +
      '<span class="zp-sc-diag-title">' + wbEsc(uiT('pdiTitle')) + '</span>' +
      '<span class="zp-sc-diag-badge' + (v.cls ? ' ' + v.cls : '') + '" data-pdiag="badge" data-state="' + v.state + '">' +
      wbEsc(v.badge) + '</span>' +
      '<span class="zp-sc-diag-chev" aria-hidden="true"></span></button>' +
      '<div class="zp-sc-diag-body" data-pdiag="body"' + (pdOpen ? '' : ' hidden') + '>' +
      '<div class="zp-sc-diag-health">' +
      '<span class="zp-sc-diag-status" data-pdiag="status" data-state="' + v.state + '" role="status">' + wbEsc(v.hint) + '</span>' +
      '<button type="button" class="zp-sc-pillbtn zp-sc-diag-btn" data-pdiag="arm">' +
      wbEsc(pdArmed ? uiT('pdiCancel') : uiT('pdiArm')) + '</button></div>' +
      pdBodyHtml() + '</div></div>';
  }

  function pdPaint(r) {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    var set = function (sel, txt) {
      var el = card.querySelector('[data-pdiag-stat="' + sel + '"]');
      if (el && el.textContent !== txt) el.textContent = txt;
    };
    if (!r) {
      /* no result (fresh boot or after 清除): every cell, segment and list must
       * fall back to the placeholder, or a stale number keeps advertising a
       * measurement that no longer exists. */
      var i0, j0;
      for (i0 = 0; i0 < PD_STAT_KEYS.length; i0++) set(PD_STAT_KEYS[i0], '—');
      var segs0 = card.querySelectorAll('[data-pdiag-seg]');
      for (j0 = 0; j0 < segs0.length; j0++) segs0[j0].style.width = '0%';
      var leg0 = card.querySelector('[data-pdiag="leg"]');
      if (leg0) { leg0.textContent = uiT('pdiNone'); leg0.classList.remove('zp-sc-diag-haserr'); }
      var cnt0 = card.querySelector('[data-pdiag="topCount"]');
      if (cnt0) cnt0.textContent = '0';
      var list0 = card.querySelector('[data-pdiag="topList"]');
      if (list0) list0.innerHTML = '<div class="zp-sc-diag-empty">' + wbEsc(uiT('pdiNone')) + '</div>';
      return;
    }
    set('p95', r.raf.p95 + 'ms');
    /* the slow-frame count rides on the max cell instead of a 7th grid slot:
     * the 3-column rhythm is shared with the subtitle diagnostics sub-card */
    set('max', r.raf.max + 'ms' + (r.raf.gt100 > 0 ? ' · ' + r.raf.gt100 + '×>100' : ''));
    set('laf', r.laf.count + (r.laf.supported ? '' : ' · n/a'));
    set('style', r.laf.styleMs + 'ms');
    set('prism', r.prismMs + 'ms · ' + r.prismPct + '%');
    set('jump', String(r.jumps.count));
    var tot = r.laf.styleMs + r.prismMs + r.hostMs + r.otherMs;
    var segs = { style: r.laf.styleMs, prism: r.prismMs, host: r.hostMs, other: r.otherMs };
    for (var k in segs) {
      var sg = card.querySelector('[data-pdiag-seg="' + k + '"]');
      if (sg) sg.style.width = (tot > 0 ? Math.round((segs[k] / tot) * 1000) / 10 : 0) + '%';
    }
    var leg = card.querySelector('[data-pdiag="leg"]');
    if (leg) {
      var lt = uiT('pdLegend')
        .replace('{a}', String(r.laf.styleMs)).replace('{b}', String(r.prismMs))
        .replace('{c}', String(r.hostMs)).replace('{d}', String(r.otherMs));
      if (leg.textContent !== lt) leg.textContent = lt;
      leg.classList.toggle('zp-sc-diag-haserr', r.verdict === 'bad');
    }
    var cnt = card.querySelector('[data-pdiag="topCount"]');
    if (cnt && cnt.textContent !== String(r.top.length)) cnt.textContent = String(r.top.length);
    var list = card.querySelector('[data-pdiag="topList"]');
    if (list) {
      /* three distinct "no rows" states — claiming "PRISM has no long frame"
       * while LoAF recorded frames it could not attribute would mislead (the
       * live 4.1.2 settings route does exactly that: frames, zero scripts) */
      var empty = '';
      if (!r.top.length) {
        if (!r.laf.supported) empty = uiT('pdiUnsupported');
        else if (r.laf.count > 0) empty = uiT('pdiNoAttrib').replace('{n}', String(PD_SCRIPT_MS));
        else empty = uiT('pdiNoLong');
      }
      if (empty) {
        list.innerHTML = '<div class="zp-sc-diag-empty">' + wbEsc(empty) + '</div>';
      } else {
        var h = '';
        for (var i = 0; i < r.top.length; i++) {
          var t = r.top[i];
          h += '<div class="zp-sc-diag-line"><div class="zp-sc-diag-src">' +
            wbEsc(t.ms + 'ms · ' + t.src + (t.fn ? ' · ' + t.fn : '')) + '</div>' +
            '<div class="zp-sc-diag-dst">' + wbEsc(t.inv || '—') + '</div></div>';
        }
        list.innerHTML = h;
      }
    }
  }

  /* cheap sync: 19b calls this from spSync every 1s tick while the card is
   * mounted; the badge (and the remaining-seconds hint while running) is the
   * only thing touched when folded — the body stays hidden and untouched. */
  function pdSync(card) {
    if (!card || !card.isConnected) return;
    var root = card.querySelector('[data-pdiag="root"]');
    if (!root) return;
    var v = pdView();
    root.classList.toggle('zp-sc-diag-open', pdOpen);
    var toggle = root.querySelector('[data-pdiag="toggle"]');
    if (toggle) toggle.setAttribute('aria-expanded', pdOpen ? 'true' : 'false');
    var body = root.querySelector('[data-pdiag="body"]');
    if (body) body.hidden = !pdOpen;
    var badge = root.querySelector('[data-pdiag="badge"]');
    if (badge) {
      if (badge.textContent !== v.badge) badge.textContent = v.badge;
      if (badge.getAttribute('data-state') !== v.state) badge.setAttribute('data-state', v.state);
      badge.classList.toggle('zp-sc-diag-ok', v.cls === 'zp-sc-diag-ok');
      badge.classList.toggle('zp-sc-diag-err', v.cls === 'zp-sc-diag-err');
    }
    var btn = root.querySelector('[data-pdiag="arm"]');
    if (btn) {
      var want = pdArmed ? uiT('pdiCancel') : uiT('pdiArm');
      if (btn.textContent !== want) btn.textContent = want;
      btn.disabled = !!pdRun;
    }
    var status = root.querySelector('[data-pdiag="status"]');
    if (status) {
      if (status.textContent !== v.hint) status.textContent = v.hint;
      if (status.getAttribute('data-state') !== v.state) status.setAttribute('data-state', v.state);
      status.classList.toggle('zp-sc-diag-ok', v.cls === 'zp-sc-diag-ok');
      status.classList.toggle('zp-sc-diag-err', v.cls === 'zp-sc-diag-err');
    }
    if (!pdOpen) return; // zero metric DOM churn while folded
    pdPaint(pdRes);
  }
  function pdSyncDom() {
    pdSync(document.getElementById('zprism-settings-card'));
  }

  /* 19b click-delegation hook: returns true when the target was ours */
  function pdOnClick(t) {
    var el = t && t.closest ? t.closest('[data-pdiag="toggle"], [data-pdiag="arm"], [data-pdiag="copy"], [data-pdiag="clear"]') : null;
    if (!el) return false;
    var a = el.getAttribute('data-pdiag');
    if (a === 'toggle') pdToggleOpen();
    else if (a === 'arm') pdArm();
    else if (a === 'clear') pdClear();
    else if (a === 'copy') {
      var c = pdCopySummary();
      var st = document.querySelector('#zprism-settings-card [data-pdiag="status"]');
      if (st) {
        st.textContent = c.ok ? uiT('pdiCopied').replace('{n}', String(c.n)) : uiT('pdiCopyFail');
        st.classList.toggle('zp-sc-diag-err', !c.ok);
      }
    }
    return true;
  }

  function pdDiagnostics() {
    /* while a burst is open, report the live tally instead of the previous
     * result, so probes and the offline suite can assert mid-window behaviour
     * (an input-driven scroll must not bill as a jump while sampling). */
    var r = pdRes;
    if (pdRun) { try { r = pdCollect(pdRun); } catch (e) { r = pdRes; } }
    return {
      open: pdOpen, armed: pdArmed, running: !!pdRun,
      windowMs: PD_MS, verdict: r ? r.verdict : 'none',
      p95Ms: r ? r.raf.p95 : 0, maxMs: r ? r.raf.max : 0,
      frames: r ? r.raf.count : 0, gt100: r ? r.raf.gt100 : 0,
      loafCount: r ? r.laf.count : 0, loafSupported: r ? r.laf.supported : null,
      styleMs: r ? r.laf.styleMs : 0, prismMs: r ? r.prismMs : 0,
      topLen: r ? r.top.length : 0, jumps: r ? r.jumps.count : 0,
      jumpFollow: r ? r.jumps.follow : 0, jumpBottom: r ? r.jumps.bottom : 0,
      jumpOther: r ? r.jumps.other : 0,
    };
  }

  /* API surface (19-api.js settings.perf): arm is idempotent, run(true) forces
   * a burst without the view flip so the 10s window can be asserted offline. */
  function pdApiRun(force) {
    if (pdRun) return pdDiagnostics();
    if (force) pdStartRun(false);
    else if (pdArmed) pdStartRun(true);
    pdSyncDom();
    return pdDiagnostics();
  }
  /* pure accessors, published for the offline suite and future probes so the
   * red/yellow/green call and the sourceURL attribution stay single-sourced */
  function pdApiVerdict(p95, gt100) {
    return pdVerdict(Number(p95) || 0, Number(gt100) || 0);
  }
  function pdApiStop() {
    if (pdRun) pdFinish(pdRun);
    pdArmed = false;
    pdSyncDom();
    return pdDiagnostics();
  }
  function pdApiReset() {
    pdClear();
    return pdDiagnostics();
  }

  /* boot / re-boot: folded by default, every sampler and the arm flag dropped.
   * No timers, observers or rAF are created here — that is the whole point. */
  function perfDiagBuild() {
    pdOpen = false;
    pdArmed = false;
    pdStopRun();
    pdRes = null;
    zpAddDisposer(pdStopRun);
  }
  /* ---- module capability diagnostics sub-card (C2) ----------------------- */
  /* Shows the C1 capability table where its evidence actually lives: inside the
   * document that runs it. Folded = a header + badge and nothing else — no
   * timer, observer, listener, interval or request of its own, because a
   * diagnostic surface that inspects on a schedule becomes the load it reports
   * (docs/DECISIONS.md 兼容性局部降级, plan C2 完成门). It paints on the ticks the
   * settings card already has (spSync while mounted, the existing /health probe
   * callback) and rebuilds its rows only when the table actually changed.
   * Every value names the source that produced it: "version" means a different
   * thing on the running payload, the daemon build waiting to be injected, and
   * the local gateway — and a stale live payload next to a newer daemon is
   * exactly the state this card exists to reveal. Unknown stays unknown: no
   * Chromium/UA string and no on-disk constant is ever substituted for a running
   * version, and a module `reason` is only ever shown as a controlled category
   * (never exception text, which can carry an absolute path). Quiet rows therefore
   * leave the reason column empty instead of filling it with a sentence, and the
   * hint is repeated under the table only while a fault exists.
   * Like 19f, every node here is innerHTML-built under `data-mdiag*` names —
   * never a `.id =`, never a `data-zp-*` attribute, no new colour and no
   * localStorage key — so zpSweepStale() and the daemon UNMOUNT_SNIPPET stay
   * symmetric without new entries; the sub-card leaves with the settings card it
   * is injected into, and leaving Settings closes the fold. */

  /* i18n lives here (04-i18n-format.js is at its line budget) and merges into
   * UI_I18N at boot — uiT() already falls back to the en table. */
  var MD_I18N = {
    en: {
      mdiTitle: 'Module capability check',
      mdiBadgeOk: '{n}/{t} ready',
      mdiBadgeWait: '{n} waiting',
      mdiBadgeFault: '{n} stopped',
      mdiHintOk: 'This is the live table of the payload running in this document. Not-applicable and waiting are states, not alarms.',
      mdiHintFault: 'A fault stops only its own chain: the modules that do not need it keep running. Details below name the seam that broke.',
      mdiEvTitle: 'Version evidence (each row carries its own source)',
      mdiRowsTitle: 'Modules (faults first)',
      mdiCountTotal: 'declared',
      mdiStReady: 'ready',
      mdiStWaiting: 'waiting',
      mdiStNa: 'not applicable',
      mdiStDegraded: 'degraded',
      mdiStFailed: 'failed',
      mdiStUnknown: 'unknown',
      mdiRequired: 'core',
      mdiParked: 'parked after repeated throws',
      mdiReasonBlocked: 'stopped: the {s} seam it depends on failed',
      mdiReasonThrew: 'this module threw; the resources it registered were released',
      mdiReasonRaw: 'reason: {r}',
      mdiUnknown: 'unknown',
      mdiSrcPayload: 'payload running in this document',
      mdiSrcGen: 'mount generation of this document',
      mdiSrcDaemon: 'build the daemon would inject next',
      mdiSrcSandbox: 'sandbox payload (daemon claim)',
      mdiSrcGateway: 'local gateway protocol',
      mdiNotePayload: 'read from the constants of this running generation — not from disk',
      mdiNoteNoHash: 'no content hash stamped: mounted by direct eval, not by the daemon',
      mdiNoteGen: 'increments on every hot upgrade',
      mdiNoteNotProbed: 'gateway not probed yet — open this fold or use the probe in the subtitle card',
      mdiNoteOff: 'local gateway is off, so the daemon build cannot be read',
      mdiNoteUnreachable: 'gateway probe failed ({s}) — the version stays unknown',
      mdiNoteNoBuild: 'gateway answered but reports no build (older daemon) — unknown instead of a guess',
      mdiNoteSame: 'matches what is running',
      mdiNoteSandbox: 'declared by the daemon only: the sandbox frame is another origin, so this document cannot verify what it runs',
      mdiNoteSkew: 'differs from the running payload — the hot upgrade has not landed (resume the daemon)',
      mdiNoteGateway: 'measured by GET /health — a protocol version, not the payload version',
      mdiNoteNoGatewayVersion: 'gateway answered without a version field — unknown instead of a guess',
      mdiReprobe: 'Probe gateway',
      mdiCopy: 'Copy summary',
      mdiCopied: 'Desensitised summary copied ({n} B, no message content, no paths).',
      mdiCopyFail: 'Clipboard blocked — the summary is in the console.',
    },
    zh: {
      mdiTitle: '模块能力体检',
      mdiBadgeOk: '{n}/{t} 就绪',
      mdiBadgeWait: '{n} 项等待',
      mdiBadgeFault: '{n} 项异常',
      mdiHintOk: '这张表就来自本文档正在运行的载荷本身。「不适用」与「等待」是状态，不是告警。',
      mdiHintFault: '异常只会停掉自己那条链，不依赖它的模块照常运行。下面的每一行都写明是哪条接缝断了。',
      mdiEvTitle: '版本证据（每行标注自己的来源）',
      mdiRowsTitle: '模块状态（异常优先）',
      mdiCountTotal: '已声明',
      mdiStReady: '就绪',
      mdiStWaiting: '等待',
      mdiStNa: '不适用',
      mdiStDegraded: '降级',
      mdiStFailed: '失败',
      mdiStUnknown: '未知',
      mdiRequired: '关键',
      mdiParked: '连续抛错后已停用',
      mdiReasonBlocked: '已停摆：它依赖的 {s} 接缝失败',
      mdiReasonThrew: '该模块自身抛错，它登记的资源已释放',
      mdiReasonRaw: '原因：{r}',
      mdiUnknown: '未知',
      mdiSrcPayload: '本文档正在运行的载荷',
      mdiSrcGen: '本文档的挂载代际',
      mdiSrcDaemon: '守护下次将注入的构建',
      mdiSrcSandbox: '沙盒载荷（仅守护声明）',
      mdiSrcGateway: '本地网关协议',
      mdiNotePayload: '取自本代运行时常量，不是磁盘上的数字',
      mdiNoteNoHash: '未被打上内容哈希：直接求值挂载，非 daemon 注入',
      mdiNoteGen: '每次热升级都会递增',
      mdiNoteNotProbed: '尚未探测网关——展开本折叠区，或用字幕诊断里的探测',
      mdiNoteOff: '本地网关未启用，取不到守护构建',
      mdiNoteUnreachable: '网关探测失败（{s}）——版本保持未知',
      mdiNoteNoBuild: '网关应答但未上报构建（旧 daemon）——宁可未知，不做猜测',
      mdiNoteSame: '与正在运行的一致',
      mdiNoteSandbox: '仅由守护声明：沙盒帧属另一来源，本文档无法证实其运行版本',
      mdiNoteSkew: '与运行载荷不一致：热升级尚未生效（需 resume 守护进程）',
      mdiNoteGateway: 'GET /health 实测——是网关协议版本，不是载荷版本',
      mdiNoteNoGatewayVersion: '网关应答但未带版本字段——宁可未知，不做猜测',
      mdiReprobe: '探测网关',
      mdiCopy: '复制摘要',
      mdiCopied: '已复制脱敏摘要（{n} B，不含会话正文与路径）。',
      mdiCopyFail: '剪贴板被拦截——摘要已打到控制台。',
    },
  };
  (function mdMergeI18n() {
    var langs = ['en', 'zh'];
    for (var i = 0; i < langs.length; i++) {
      var tab = UI_I18N[langs[i]];
      var src = MD_I18N[langs[i]];
      if (!tab || !src) continue;
      for (var k in src) tab[k] = src[k];
    }
  })();

  var mdOpen = false;    // folded by default; never persisted (memory only)
  var mdProbed = false;  // at most one gateway probe per settings mount, on open
  var mdSig = '';        // signature of the last painted table + evidence

  /* A `reason` is a category by C1's contract, and a version/build token is
   * semver-or-hex. Both are only ever shown when they look like that: the charset
   * excludes `/`, `\`, whitespace and quotes, so a path or a message body can
   * never travel through here into the panel or a copyable bug report. Dots stay
   * legal because PRISM_VERSION is semver. */
  function mdSafeReason(r) {
    var s = String(r == null ? '' : r);
    return /^[A-Za-z0-9:_+.-]{1,40}$/.test(s) ? s : '';
  }
  function mdReasonTxt(r) {
    var s = mdSafeReason(r);
    /* A quiet row prints nothing here on purpose (DECISIONS.md 模块能力体检卡): the
     * 20-odd waiting/ready rows all share this state, so a sentence would be 20
     * copies of the same words and would hide the rows that do carry information. */
    if (!s) return '';
    var m = /^blocked:([a-z0-9-]{1,24})$/.exec(s);
    if (m) return uiT('mdiReasonBlocked').replace('{s}', m[1]);
    if (s === 'threw') return uiT('mdiReasonThrew');
    return uiT('mdiReasonRaw').replace('{r}', s);
  }
  var MD_ST_KEY = {
    ready: 'mdiStReady', waiting: 'mdiStWaiting', 'not-applicable': 'mdiStNa',
    degraded: 'mdiStDegraded', failed: 'mdiStFailed',
  };
  function mdStatusTxt(st) { return uiT(MD_ST_KEY[st] || 'mdiStUnknown'); }

  /* Faults first, then the states that are not faults: `not-applicable` (no host
   * for this chain right now) and `waiting` (the seam has not landed yet) must
   * never read as an alarm, so they get their own group and no colour. */
  function mdOrder(st) {
    if (st === 'failed') return 0;
    if (st === 'degraded') return 1;
    if (st === 'waiting') return 2;
    if (st === 'not-applicable') return 3;
    return 4;
  }
  function mdCounts(mods) {
    var c = { total: mods.length, ready: 0, waiting: 0, na: 0, degraded: 0, failed: 0 };
    for (var i = 0; i < mods.length; i++) {
      var st = mods[i].status;
      if (st === 'ready') c.ready++;
      else if (st === 'waiting') c.waiting++;
      else if (st === 'not-applicable') c.na++;
      else if (st === 'degraded') c.degraded++;
      else if (st === 'failed') c.failed++;
    }
    return c;
  }

  function mdProbeState() {
    try {
      if (typeof __zpApi !== 'undefined' && __zpApi.thought && typeof __zpApi.thought.probeState === 'function') {
        var s = __zpApi.thought.probeState();
        if (s && typeof s === 'object') return s;
      }
    } catch (e) {}
    return { pending: false, result: null };
  }

  /* Each row: value, source sentence, state, note. `state` drives colour only
   * through the two classes the settings card already owns. */
  function mdEvidence() {
    var ps = mdProbeState();
    var r = ps.result;
    var build = (r && r.ok && r.build) ? r.build : null;
    var gen = (typeof ZP_GEN !== 'undefined' ? ZP_GEN : null);
    var out = [{
      v: 'PRISM v' + PRISM_VERSION + (PRISM_HASH ? ' · #' + PRISM_HASH : ' · ' + uiT('mdiUnknown')),
      s: uiT('mdiSrcPayload'),
      st: PRISM_HASH ? 'ok' : 'warn',
      n: PRISM_HASH ? uiT('mdiNotePayload') : uiT('mdiNoteNoHash'),
    }, {
      v: gen == null ? uiT('mdiUnknown') : String(gen),
      s: uiT('mdiSrcGen'),
      st: 'ok',
      n: uiT('mdiNoteGen'),
    }, {
      v: build ? 'v' + (mdSafeReason(String(build.prism || '')) || uiT('mdiUnknown')) +
        (mdSafeReason(String(build.boot || '')) ? ' · #' + mdSafeReason(String(build.boot)) : '') +
        ' · sandbox ' + (mdSafeReason(String(build.sandbox || '')) || uiT('mdiUnknown'))
        : uiT('mdiUnknown'),
      s: uiT('mdiSrcDaemon'),
      st: !r ? 'pending' : (r.ok ? (mdSameBuild(build) ? 'ok' : 'warn') : 'err'),
      n: !r ? uiT('mdiNoteNotProbed')
        : (!r.ok ? (r.state === 'disabled' ? uiT('mdiNoteOff')
          : uiT('mdiNoteUnreachable').replace('{s}', mdSafeReason(r.state) || 'error'))
          : (!build ? uiT('mdiNoteNoBuild') : (mdSameBuild(build) ? uiT('mdiNoteSame') : uiT('mdiNoteSkew')))),
    }, {
      /* the sandbox payload lives in another origin (zcode-sandbox://plugin-*),
       * so this document can only repeat what the daemon claims about it — the
       * row is labelled as a claim and never styled as a verified fact */
      v: build ? ('v' + (mdSafeReason(String(build.sandbox || '')) || uiT('mdiUnknown'))
        + (mdSafeReason(String(build.sandboxBoot || '')) ? ' · #' + mdSafeReason(String(build.sandboxBoot)) : ''))
        : uiT('mdiUnknown'),
      s: uiT('mdiSrcSandbox'),
      st: build ? 'claim' : (!r ? 'pending' : 'err'),
      n: build ? uiT('mdiNoteSandbox') : (!r ? uiT('mdiNoteNotProbed') : uiT('mdiNoteNoBuild')),
    }, {
      v: (r && r.ok) ? ((mdSafeReason(String(r.version || '')) ? 'GW v' + mdSafeReason(String(r.version)) : uiT('mdiUnknown'))
        + (typeof r.rtt === 'number' ? ' · ' + r.rtt + 'ms' : '')) : uiT('mdiUnknown'),
      s: uiT('mdiSrcGateway'),
      st: !r ? 'pending' : (r.ok ? (r.version ? 'ok' : 'warn') : 'err'),
      n: !r ? uiT('mdiNoteNotProbed')
        : (!r.ok ? uiT('mdiNoteUnreachable').replace('{s}', mdSafeReason(r.state) || 'error')
          : (r.version ? uiT('mdiNoteGateway') : uiT('mdiNoteNoGatewayVersion'))),
    }];
    return out;
  }
  /* The daemon reports the build it would inject next; the page reports what is
   * running now. Equal means a hot upgrade landed, unequal means it is pending.
   * With no stamped hash (offline fixture, direct eval) the version is all there
   * is to compare, so the hash half of the check is skipped rather than guessed. */
  function mdSameBuild(build) {
    if (!build) return false;
    if (build.prism != null && String(build.prism) !== PRISM_VERSION) return false;
    if (PRISM_HASH && build.boot && String(build.boot) !== PRISM_HASH) return false;
    return Boolean(build.prism != null || build.boot);
  }

  function mdView(rep) {
    var c = mdCounts(rep.mods);
    var faults = c.failed + c.degraded;
    var v = {
      counts: c, faults: faults,
      state: faults ? 'fault' : (c.waiting ? 'wait' : 'ok'),
      cls: faults ? 'zp-sc-diag-err' : 'zp-sc-diag-ok',
      badge: '', hint: '',
    };
    if (faults) v.badge = uiT('mdiBadgeFault').replace('{n}', String(faults));
    else if (c.waiting) v.badge = uiT('mdiBadgeWait').replace('{n}', String(c.waiting));
    else v.badge = uiT('mdiBadgeOk').replace('{n}', String(c.ready)).replace('{t}', String(c.total));
    v.hint = faults ? uiT('mdiHintFault') : uiT('mdiHintOk');
    return v;
  }

  function mdSigOf(rep, ev, v) {
    var s = rep.gen + '|' + rep.version + '|' + (rep.hash || '') + '|' + v.badge;
    for (var i = 0; i < rep.mods.length; i++) {
      s += '|' + rep.mods[i].id + rep.mods[i].status + mdSafeReason(rep.mods[i].reason) + (rep.mods[i].park ? 'p' : '');
    }
    for (var j = 0; j < ev.length; j++) s += '||' + ev[j].st + ev[j].v + ev[j].n;
    return s;
  }

  /* ---- copy path (mirrors 19f: execCommand → clipboard → console) -------- */

  function mdSummaryText() {
    var rep = zpCapReport();
    var ps = mdProbeState();
    var r = ps.result;
    var rows = [];
    for (var i = 0; i < rep.mods.length; i++) {
      var m = rep.mods[i];
      rows.push({ id: m.id, status: m.status, reason: mdSafeReason(m.reason) || null, required: m.required, park: m.park });
    }
    return JSON.stringify({
      prism: PRISM_VERSION,
      hash: PRISM_HASH || null,
      gen: rep.gen,
      daemonBuild: (r && r.ok && r.build) ? {
        prism: mdSafeReason(String(r.build.prism || '')) || null,
        boot: mdSafeReason(String(r.build.boot || '')) || null,
        sandbox: mdSafeReason(String(r.build.sandbox || '')) || null,
        sandboxBoot: mdSafeReason(String(r.build.sandboxBoot || '')) || null,
      } : null,
      gateway: (r && r.ok) ? { version: mdSafeReason(String(r.version || '')) || null, rttMs: r.rtt } : null,
      gatewayProbe: r ? { ok: Boolean(r.ok), state: mdSafeReason(String(r.state || '')) || null } : null,
      counts: mdCounts(rep.mods),
      modules: rows,
    }, null, 2);
  }

  function mdCopySummary() {
    var txt = mdSummaryText();
    try {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.setAttribute('aria-hidden', 'true');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.select();
      var done = !!(document.execCommand && document.execCommand('copy'));
      ta.remove();
      if (done) return { ok: true, n: txt.length };
    } catch (e) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        navigator.clipboard.writeText(txt).catch(function () { console.log('[zcode-prism] module diagnostics', txt); });
        return { ok: true, n: txt.length };
      } catch (e) {}
    }
    console.log('[zcode-prism] module diagnostics', txt);
    return { ok: false };
  }

  /* ---- DOM -------------------------------------------------------------- */

  var MD_STAT_KEYS = ['total', 'ready', 'waiting', 'na', 'degraded', 'failed'];
  var MD_STAT_LAB = {
    total: 'mdiCountTotal', ready: 'mdiStReady', waiting: 'mdiStWaiting',
    na: 'mdiStNa', degraded: 'mdiStDegraded', failed: 'mdiStFailed',
  };

  function mdCellsHtml(c) {
    var h = '';
    for (var i = 0; i < MD_STAT_KEYS.length; i++) {
      h += '<div class="zp-sc-diag-stat"><span class="zp-sc-diag-sl">' +
        wbEsc(uiT(MD_STAT_LAB[MD_STAT_KEYS[i]])) + '</span>' +
        '<span class="zp-sc-diag-sv" data-mdiag-stat="' + MD_STAT_KEYS[i] + '">' +
        c[MD_STAT_KEYS[i]] + '</span></div>';
    }
    return h;
  }

  function mdEvHtml(ev) {
    var h = '';
    for (var i = 0; i < ev.length; i++) {
      h += '<div class="zp-sc-diag-line" data-mdiag-ev="' + i + '" data-state="' + ev[i].st + '">' +
        '<div class="zp-sc-diag-src">' + wbEsc(ev[i].v) + ' — ' + wbEsc(ev[i].s) + '</div>' +
        '<div class="zp-sc-diag-dst">' + wbEsc(ev[i].n) + '</div></div>';
    }
    return h;
  }

  function mdRowsHtml(rep) {
    var mods = rep.mods.slice().sort(function (a, b) {
      var d = mdOrder(a.status) - mdOrder(b.status);
      return d;
    });
    var h = '';
    for (var i = 0; i < mods.length; i++) {
      var m = mods[i];
      var note = mdReasonTxt(m.reason);
      if (m.park) note = note ? note + ' · ' + uiT('mdiParked') : uiT('mdiParked');
      h += '<div class="zp-sc-diag-line" data-mdiag-row="' + wbEsc(m.id) + '" data-state="' + wbEsc(m.status) + '">' +
        '<div class="zp-sc-diag-src">' + wbEsc(m.id) + ' · ' + wbEsc(mdStatusTxt(m.status)) +
        (m.required ? ' · ' + wbEsc(uiT('mdiRequired')) : '') + '</div>' +
        '<div class="zp-sc-diag-dst">' + wbEsc(note) + '</div></div>';
    }
    return h;
  }

  function mdBodyHtml(rep, ev, v) {
    return '<div class="zp-sc-diag-health">' +
      '<span class="zp-sc-diag-status" data-mdiag="status" data-state="' + v.state + '" role="status">' + wbEsc(v.hint) + '</span>' +
      '<button type="button" class="zp-sc-pillbtn zp-sc-diag-btn" data-mdiag="reprobe">' + wbEsc(uiT('mdiReprobe')) + '</button>' +
      '<button type="button" class="zp-sc-pillbtn zp-sc-diag-btn" data-mdiag="copy">' + wbEsc(uiT('mdiCopy')) + '</button>' +
      '</div>' +
      '<div class="zp-sc-diag-subt">' + wbEsc(uiT('mdiEvTitle')) + '</div>' +
      '<div class="zp-sc-diag-lines" data-mdiag="ev">' + mdEvHtml(ev) + '</div>' +
      '<div class="zp-sc-diag-grid" data-mdiag="stats">' + mdCellsHtml(v.counts) + '</div>' +
      '<div class="zp-sc-diag-lhead"><span class="zp-sc-diag-subt">' + wbEsc(uiT('mdiRowsTitle')) + '</span>' +
      '<span class="zp-sc-diag-lcnt" data-mdiag="rowCount">' + rep.mods.length + '</span></div>' +
      /* only ever called with the fold open: the table is built on first open,
       * never while folded (mdSync returns before reaching here) */
      '<div class="zp-sc-diag-llist zp-mdiag-list" data-mdiag="list">' + mdRowsHtml(rep) + '</div>' +
      /* The hint is already the line above the buttons. It is repeated down here
       * only when a fault exists, because that is the one case where a long table
       * scrolls the explanation out of view (DECISIONS.md 模块能力体检卡). The node
       * stays in the DOM and is hidden instead: mdSync then flips one property
       * rather than inserting and removing a child every time faults appear. */
      '<div class="zp-sc-diag-errtxt" data-mdiag="hint"' + (v.faults ? '' : ' hidden') + '>' +
      wbEsc(v.hint) + '</div>';
  }

  function mdHtml() {
    var rep = zpCapReport();
    var ev = mdEvidence();
    var v = mdView(rep);
    mdSig = mdSigOf(rep, ev, v);
    return '<div class="zp-sc-diag' + (mdOpen ? ' zp-sc-diag-open' : '') + '" data-mdiag="root">' +
      '<button type="button" class="zp-sc-diag-head" data-mdiag="toggle" aria-expanded="' + (mdOpen ? 'true' : 'false') + '">' +
      '<span class="zp-sc-diag-title">' + wbEsc(uiT('mdiTitle')) + '</span>' +
      '<span class="zp-sc-diag-badge' + (v.cls ? ' ' + v.cls : '') + '" data-mdiag="badge" data-state="' + v.state + '">' +
      wbEsc(v.badge) + '</span>' +
      '<span class="zp-sc-diag-chev" aria-hidden="true"></span></button>' +
      '<div class="zp-sc-diag-body" data-mdiag="body"' + (mdOpen ? '' : ' hidden') + '>' +
      (mdOpen ? mdBodyHtml(rep, ev, v) : '') + '</div></div>';
  }

  function mdPaint(cell, rep, ev, v) {
    var set = function (sel, txt) {
      var el = cell.querySelector('[data-mdiag-stat="' + sel + '"]');
      if (el && el.textContent !== txt) el.textContent = txt;
    };
    var vals = { total: v.counts.total, ready: v.counts.ready, waiting: v.counts.waiting,
      na: v.counts.na, degraded: v.counts.degraded, failed: v.counts.failed };
    for (var k in vals) set(k, String(vals[k]));
    var evRoot = cell.querySelector('[data-mdiag="ev"]');
    if (evRoot) {
      var lines = evRoot.querySelectorAll('[data-mdiag-ev]');
      for (var i = 0; i < lines.length && i < ev.length; i++) {
        lines[i].setAttribute('data-state', ev[i].st);
        var src = ev[i].v + ' — ' + ev[i].s;
        var srcEl = lines[i].querySelector('.zp-sc-diag-src');
        if (srcEl && srcEl.textContent !== src) srcEl.textContent = src;
        var dstEl = lines[i].querySelector('.zp-sc-diag-dst');
        if (dstEl && dstEl.textContent !== ev[i].n) dstEl.textContent = ev[i].n;
      }
    }
    var list = cell.querySelector('[data-mdiag="list"]');
    if (list) list.innerHTML = mdRowsHtml(rep);
    var cnt = cell.querySelector('[data-mdiag="rowCount"]');
    if (cnt && cnt.textContent !== String(rep.mods.length)) cnt.textContent = String(rep.mods.length);
  }

  /* Cheap sync from 19b's existing 1 s tick and from the probe callback. While
   * folded only the badge is touched — the table is not built, not queried and
   * not repainted, so an open-forever settings card still costs nothing. */
  function mdSync(card) {
    if (!card || !card.isConnected) return;
    var root = card.querySelector('[data-mdiag="root"]');
    if (!root) return;
    var rep = zpCapReport();
    var v = mdView(rep);
    root.classList.toggle('zp-sc-diag-open', mdOpen);
    var toggle = root.querySelector('[data-mdiag="toggle"]');
    if (toggle) toggle.setAttribute('aria-expanded', mdOpen ? 'true' : 'false');
    var body = root.querySelector('[data-mdiag="body"]');
    if (body) body.hidden = !mdOpen;
    var badge = root.querySelector('[data-mdiag="badge"]');
    if (badge) {
      if (badge.textContent !== v.badge) badge.textContent = v.badge;
      if (badge.getAttribute('data-state') !== v.state) badge.setAttribute('data-state', v.state);
      badge.classList.toggle('zp-sc-diag-ok', v.cls === 'zp-sc-diag-ok');
      badge.classList.toggle('zp-sc-diag-err', v.cls === 'zp-sc-diag-err');
    }
    var ev = mdEvidence();
    var sig = mdSigOf(rep, ev, v);
    if (!mdOpen) { mdSig = ''; return; } // zero table churn while folded
    /* First open builds the body (the count grid, the five evidence lines, the
     * 23 rows); until then the fold is a header and a badge and nothing else. */
    if (!root.querySelector('[data-mdiag="list"]')) {
      if (body) body.innerHTML = mdBodyHtml(rep, ev, v);
      mdSig = sig;
      return;
    }
    var status = root.querySelector('[data-mdiag="status"]');
    if (status) {
      if (status.textContent !== v.hint) status.textContent = v.hint;
      if (status.getAttribute('data-state') !== v.state) status.setAttribute('data-state', v.state);
      status.classList.toggle('zp-sc-diag-ok', v.cls === 'zp-sc-diag-ok');
      status.classList.toggle('zp-sc-diag-err', v.cls === 'zp-sc-diag-err');
    }
    /* The bottom repeat follows faults on its own: it must not stay behind as a
     * frozen alarm line once the table recovers, and it must not need a table
     * rebuild (which the signature skip below can legitimately suppress). */
    var hint = root.querySelector('[data-mdiag="hint"]');
    if (hint) {
      if (hint.textContent !== v.hint) hint.textContent = v.hint;
      var wantHidden = !v.faults;
      if (hint.hidden !== wantHidden) hint.hidden = wantHidden;
    }
    var rp = root.querySelector('[data-mdiag="reprobe"]');
    if (rp) rp.disabled = mdProbeState().pending;
    if (sig === mdSig) return; // the table did not move — leave the DOM alone
    mdSig = sig;
    mdPaint(card, rep, ev, v);
  }

  function mdSyncDom() { mdSync(document.getElementById('zprism-settings-card')); }

  /* Leaving Settings closes the sub-card: nothing here is worth carrying across
   * a page visit, and no state survives a hot upgrade or an unmount. */
  function mdReset() {
    mdOpen = false;
    mdProbed = false;
    mdSig = '';
  }

  /* One probe per settings mount, and the SAME request the subtitle diagnostics
   * already makes — this card opens no second health path of its own. */
  function mdRunProbe() {
    if (typeof __zpApi === 'undefined' || !__zpApi.thought || typeof __zpApi.thought.probe !== 'function') return 'missing';
    if (mdProbeState().pending) return 'pending';
    __zpApi.thought.probe();
    mdSyncDom();
    return 'started';
  }

  function mdToggleOpen() {
    mdOpen = !mdOpen;
    mdSig = '';
    if (mdOpen && !mdProbed) { mdProbed = true; mdRunProbe(); }
    mdSyncDom();
    return mdOpen;
  }
  /* API path for probes / offline assertions: the click route is the product. */
  function mdApiSetOpen(x) {
    mdOpen = Boolean(x);
    mdSig = '';
    if (mdOpen && !mdProbed) { mdProbed = true; mdRunProbe(); }
    mdSyncDom();
    return mdOpen;
  }

  /* 19b click-delegation hook: returns true when the target was ours */
  function mdOnClick(t) {
    var el = t && t.closest ? t.closest('[data-mdiag="toggle"], [data-mdiag="reprobe"], [data-mdiag="copy"]') : null;
    if (!el) return false;
    var a = el.getAttribute('data-mdiag');
    if (a === 'toggle') mdToggleOpen();
    else if (a === 'reprobe') { if (!el.disabled) mdRunProbe(); }
    else if (a === 'copy') {
      var c = mdCopySummary();
      var st = document.querySelector('#zprism-settings-card [data-mdiag="status"]');
      if (st) {
        st.textContent = c.ok ? uiT('mdiCopied').replace('{n}', String(c.n)) : uiT('mdiCopyFail');
        st.classList.toggle('zp-sc-diag-err', !c.ok);
      }
    }
    return true;
  }

  function mdDiagnostics() {
    var rep = zpCapReport();
    var ps = mdProbeState();
    var r = ps.result;
    var v = mdView(rep);
    return {
      open: mdOpen, probed: mdProbed, pending: ps.pending,
      gen: rep.gen, version: PRISM_VERSION, hash: PRISM_HASH || null,
      counts: v.counts, faults: v.faults, badge: v.badge,
      daemonBuild: (r && r.ok && r.build) ? r.build : null,
      daemonSame: mdSameBuild((r && r.ok) ? r.build : null),
      gatewayVersion: (r && r.ok) ? (r.version || null) : null,
      probeState: r ? r.state : null,
      rows: rep.mods.map(function (m) {
        return m.id + ':' + m.status + ':' + (mdSafeReason(m.reason) || '-');
      }),
    };
  }
  /* ---- mount --------------------------------------------------------- */
  /* One boot = guard → gen bump → API → DOM mount. Persist-scripts evaluate
   * at document start, before <body> exists — the wb/omni init observe
   * (document.body) and a mount there died silently (no payload until the
   * daemon's next poll live-evaled the source; orphan persist-scripts of
   * older generations could never mount either, which kept tech-debt #6's
   * stale-version window alive). Defer the mount to DOMContentLoaded on
   * loading documents; live evals (daemon upgrades, tests) land on a ready
   * document and mount immediately. Same-document scripts keep registration
   * order inside DOMContentLoaded, so a newer generation's zpStart still
   * sweeps an older generation's fresh mount before booting over it. */
  /* Mount one module through the isolation seam: its resources land in its own
   * bucket, a throw releases exactly that bucket and stops only the chains that
   * declare this module in `needs`, and the identity the daemon reads back
   * (version + hash + window.__zprism) is untouched — a partial failure must not
   * look like a stale payload or every tick would re-inject the whole page. */
  function zpBootModule(mod, build) {
    var def = zpCapDef(mod);
    var needs = (def && def.needs) || [];
    for (var i = 0; i < needs.length; i++) {
      if (zpCapStatus(needs[i]) === 'failed') {
        zpCapSet(mod, 'failed', 'blocked:' + needs[i]);
        return; // local: this module is out, the rest of the boot continues
      }
    }
    try {
      zpInScope(mod, build);
      zpCapSet(mod, 'ready', null);
    } catch (e) {
      /* Error text is deliberately dropped: it can carry an absolute path, and
       * the capability report is a surface that leaves the page. */
      zpReleaseModule(mod);
      zpCapSet(mod, 'failed', 'threw');
    }
  }
  function zpStart() {
    if (window.__zprism) {
      var curHash = window.__zprism.hash || '';
      var hashOk = !PRISM_HASH || curHash === PRISM_HASH;
      if (window.__zprism.version === PRISM_VERSION && hashOk) { window.__zprism.touch(); return; }
      /* stale mount (orphan persist-script of a previous daemon generation or
       * different content hash under the same version): sweep and re-boot. */
      try { delete window.__zprism; } catch (e) { window.__zprism = undefined; }
    }
    zpSweepStale();
    /* The generation seam is the one failure that stops everything: with an
     * unreadable __zpGen every zpStale() guard in every long-lived callback is a
     * lie, so the old callbacks would keep drawing over the new mount instead of
     * going inert. Mount nothing and leave no identity in that case. */
    var genOk = false;
    try {
      ZP_GEN = (parseInt(window.__zpGen || '0', 10) || 0) + 1;
      window.__zpGen = ZP_GEN;
      window.__zpCleanup = zpCleanupSelf;
      /* Read the globals back: a frozen window, a throwing accessor, or a hostile
       * host that swaps the facility makes every later guard lie, so the mount
       * must find out here rather than discover it as a stuck overlay. */
      genOk = window.__zpGen === ZP_GEN && window.__zpCleanup === zpCleanupSelf;
    } catch (e) {}
    zpCaps = {};
    if (!genOk) {
      zpCapSet('runtime', 'failed', 'threw');
      zpCleanupSelf();
      try { delete window.__zprism; } catch (e) { window.__zprism = undefined; }
      return;
    }
    zpCapSet('runtime', 'ready', null);
    window.__zprism = __zpApi;
    /* Mount order must follow the declared `needs` graph: zpBootModule() reads the
     * seam status of a dependency to decide whether to build at all, so a
     * prerequisite that mounts later would let its dependents build and then read
     * `failed` in the report — a table that contradicts the DOM is worse than no
     * table (static-ratchet-test asserts this ordering mechanically).
     * session following (v0.11): seed the focused session, then watch the pane's
     * data-session-id. Attribute-filtered subtree observer — only writes to that
     * attribute wake it; the debounce folds render bursts. The seam itself is the
     * capability: vial/subtitle/compact chains stop when it cannot attach, because
     * nothing they render is then attributable. */
    zpBootModule('session', function () {
      zpSessionId = zpReadSessionId();
      if (zpSessionId) zpSessionPull();
      var sessObs = new MutationObserver(zpOnSessionAttr);
      sessObs.observe(document.body, {
        attributes: true,
        // data-model-current-value / data-initial-draft-*: the draft card
        // follows the composer's live model selection (see 09-session.js)
        attributeFilter: ['data-session-id', 'data-model-current-value', 'data-initial-draft-provider', 'data-initial-draft-model'],
        subtree: true,
      });
      zpAddObserver(sessObs);
      zpAddDisposer(function () { clearTimeout(zpSessionTimer); zpSessionTimer = 0; });
      zpSessionObsOk = true;
    });
    zpBootModule('theme', startThemeObserver);
    zpBootModule('hud', buildHud);
    zpBootModule('workbench', buildWorkbench);
    zpBootModule('omni', omniBuild);
    zpBootModule('thought', thoughtBuild);
    zpBootModule('peak', peakBuild);
    zpBootModule('unread', unreadBuild);
    zpBootModule('draft', draftBuild);
    zpBootModule('work', workBuild);
    zpBootModule('beam', beamBuild);
    zpBootModule('rim', rimBuild);
    zpBootModule('aura', auraBuild); // persistent static composer under-glow (C-case alpha budget)
    zpBootModule('settings', settingsCardBuild); // native settings page card (upstream-aligned)
    zpBootModule('fonts', fontsBuild); // font override axes: restore #zprism-font-style (19e)
    zpBootModule('perf', perfDiagBuild); // on-demand render checkup: folded, 0 rAF / 0 observer (19f)
    zpBootModule('layer', applyLayerMode); // ambient layer switch (v0.12.5): root attr drives the demote rules
    zpBootModule('motion', applyMotionAxes); // P2 motion/intensity axes: root attrs + --zp-ambient scale
    zpBootModule('view', viewGateBuild); // hide every overlay while a full-page host route covers the chat
    // the theme surface is a second seam on the same capability (it needs the
    // scopes loaded, which every module above may read), so it is isolated
    // without reordering the mount
    zpStep('theme', function () {
      loadScopes();
      if (scopes.dark === 'none' && scopes.light === 'none') clearTheme(); // stock picked; keep across boots
      else applyTheme(null, { noSave: true });
    });
    document.documentElement.setAttribute('data-zprism', 'on');
  }
  zpStart();
};
/* defer the whole payload on loading documents (see header note). Same-document
 * scripts keep registration order inside DOMContentLoaded, so a newer
 * generation's zpStart still sweeps an older generation's fresh mount. */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', zpBootMain);
} else {
  zpBootMain();
}
})();
