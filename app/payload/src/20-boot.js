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
    ZP_GEN = (parseInt(window.__zpGen || '0', 10) || 0) + 1;
    window.__zpGen = ZP_GEN;
    window.__zpCleanup = zpCleanupSelf;
    window.__zprism = __zpApi;
    startThemeObserver();
    buildHud();
    buildWorkbench();
    omniBuild();
    thoughtBuild();
    peakBuild();
    unreadBuild();
    draftBuild();
    workBuild();
    beamBuild();
    rimBuild();
    auraBuild(); // persistent static composer under-glow (C-case alpha budget)
    settingsCardBuild(); // native settings page card (upstream-aligned)
    fontsBuild(); // font override axes: restore #zprism-font-style (19e)
    perfDiagBuild(); // on-demand render checkup: folded, 0 rAF / 0 observer (19f)
    applyLayerMode(); // ambient layer switch (v0.12.5): root attr drives the demote rules
    applyMotionAxes(); // P2 motion/intensity axes: root attrs + --zp-ambient scale
    viewGateBuild(); // hide every overlay while a full-page host route covers the chat
    // session following (v0.11): seed the focused session, then watch the
    // pane's data-session-id. Attribute-filtered subtree observer — only
    // writes to that attribute wake it; the debounce folds render bursts.
    zpSessionId = zpReadSessionId();
    if (zpSessionId) zpSessionPull();
    try {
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
    } catch (e) {}
    loadScopes();
    if (scopes.dark === 'none' && scopes.light === 'none') clearTheme(); // stock picked; keep across boots
    else applyTheme(null, { noSave: true });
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
