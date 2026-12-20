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
