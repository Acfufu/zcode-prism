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

