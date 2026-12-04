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
  function zpSessionPull() {
    if (!zpSessionId) return;
    var seq = (zpSessionPull._seq = (zpSessionPull._seq || 0) + 1);
    if (zpSessionId === 'draft') {
      // unsent brand-new session (data-session-id="draft", verified live
      // 2026-12-02): no db.sqlite row exists yet — render the dormant empty
      // vial immediately without hitting the gateway (which stays sess_-only)
      ctxData = {
        sessionId: 'draft', model: null, input: 0, output: 0,
        cacheRead: 0, cacheWrite: 0, tokens: 0, capacity: 0, at: null,
        compacted: false, empty: true,
      };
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
          if (typeof j.wsRoot === 'string' && j.wsRoot.charAt(0) === '/') omniMeta.wsRoot = j.wsRoot;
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
    if (sid === zpSessionId) return;
    zpSessionId = sid;
    zpSessionPull(); // fast path; daemon per-target push is the fallback
    // the workbench outline re-scopes on the same signal: its own observer
    // watches childList only, so an attribute-only switch (rows swapped in
    // the same React commit as the flip, or an empty session with no rows to
    // mount) would otherwise leave the previous session's turns registered
    wbScheduleHarvest();
    if (typeof zpDraftCheckRestore === 'function') zpDraftCheckRestore();
    if (typeof zpWorkSync === 'function') zpWorkSync();
  }
  function zpOnSessionAttr() {
    if (zpStale()) return; // stale generation: its observer never disconnects, so just go inert
    if (zpSessionTimer) return;
    zpSessionTimer = setTimeout(function () {
      zpSessionTimer = 0;
      zpOnSessionCheck();
    }, 120);
  }

