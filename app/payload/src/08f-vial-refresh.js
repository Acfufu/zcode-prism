  /* ---- vial popover quota refresh (manual ↻ + open-time access pull) -----
   * docs/design-quota-manual-refresh.md: the daemon's 5-min poll is the only
   * background refresh, so a just-redeemed reset card can read stale in the
   * popover. Two thin POSTs to the local gateway fix that without a new data
   * channel:
   *   • `force`  — the header ↻ click. 5 s throttle, 15 s failure cooldown,
   *     spinner while in flight, ✓ flash for 1 s, then back to ↻.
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
  var vialRefOkUntil = 0;
  var vialRefFailUntil = 0;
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
    var ok = !vialRefBusy && now < vialRefOkUntil;
    var fail = !vialRefBusy && !ok && now < vialRefFailUntil;
    btn.classList.toggle('loading', vialRefBusy);
    btn.classList.toggle('ok', ok);
    btn.classList.toggle('fail', fail);
    btn.textContent = ok ? '✓' : '↻';
    btn.title = vialRefBusy ? uiT('vialQuotaRefreshBusy')
      : ok ? uiT('vialQuotaRefreshDone')
        : fail ? uiT('vialQuotaRefreshFail')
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
    if (now < vialRefFailUntil) return;
    if (manual) {
      if (now - vialRefLastManualAt < VIAL_REF_THROTTLE_MS) return;
      vialRefLastManualAt = now;
      vialRefBusy = true;
      vialRefOkUntil = 0;
      vialRefreshSyncBtn();
    }
    /* serverOk = the gateway answered { ok: true }: the daemon either
     * refreshed or explained why not (fresh / inflight / paused / off) —
     * both are successes from the user's point of view. Transport errors,
     * non-2xx and { ok: false } count as failures. */
    var settle = function (serverOk) {
      if (zpStale()) return;
      if (manual) vialRefBusy = false;
      if (serverOk) {
        if (!manual) return;
        vialRefOkUntil = Date.now() + VIAL_REF_OK_FLASH_MS;
        vialRefFailUntil = 0;
        vialRefreshSyncBtn();
        vialRefSchedule(VIAL_REF_OK_FLASH_MS + 30);
        return;
      }
      vialRefFailUntil = Date.now() + VIAL_REF_FAIL_COOLDOWN_MS;
      if (manual) {
        vialRefreshSyncBtn();
        vialRefSchedule(VIAL_REF_FAIL_COOLDOWN_MS + 30);
      }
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
        settle(Boolean(j && j.ok === true));
      }).catch(function () { settle(false); });
    } catch (e) {
      settle(false);
    }
  }
