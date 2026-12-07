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
