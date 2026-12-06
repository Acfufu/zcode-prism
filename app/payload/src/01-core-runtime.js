  function zpStale() {
    return window.__zpGen !== ZP_GEN;
  }
  /* Generation-scoped resource registry (v0.13.1): every interval, observer,
   * document/window listener and pending frame registered by this generation
   * registers a disposer here. zpSweepStale() and daemon UNMOUNT_SNIPPET call
   * window.__zpCleanup() on hot upgrade or unmount so old generations release
   * 100% of their timers/observers/listeners instead of accumulating inert
   * callbacks across upgrades. Callbacks still keep zpStale() as defense in
   * depth. */
  var zpDisposers = [];
  function zpAddDisposer(fn) {
    if (typeof fn === 'function') zpDisposers.push(fn);
  }
  function zpCleanupSelf() {
    var list = zpDisposers.splice(0, zpDisposers.length);
    for (var i = 0; i < list.length; i++) {
      try { list[i](); } catch (e) {}
    }
  }
  function zpAddInterval(fn, ms, opts) {
    var pauseHidden = Boolean(opts && opts.pauseWhenHidden);
    var id = setInterval(function () {
      if (zpStale()) { clearInterval(id); return; }
      if (pauseHidden && document.hidden) return;
      fn();
    }, ms);
    zpDisposers.push(function () { clearInterval(id); });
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
    var wrapped = function (e) {
      if (zpStale()) return;
      fn(e);
    };
    target.addEventListener(type, wrapped, opts);
    zpDisposers.push(function () {
      try { target.removeEventListener(type, wrapped, opts); } catch (e) {}
    });
    return wrapped;
  }
  function zpAddObserver(obs) {
    if (obs && typeof obs.disconnect === 'function') {
      zpDisposers.push(function () {
        try { obs.disconnect(); } catch (e) {}
      });
    }
    return obs;
  }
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
     'zprism-tpd-style', 'zprism-tps-dash',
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
