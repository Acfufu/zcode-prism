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

