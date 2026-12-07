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

