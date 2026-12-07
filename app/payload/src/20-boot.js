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
