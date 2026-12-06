  /* ---- reset-card hover popover (expiry timestamp + live 1s countdown) -- */
  var resetTipEl = null;
  var resetTipKind = null;
  var resetTipPill = null;
  var resetTipSavedTitle = null;
  var resetTipTimer = null;

  function resetKindInfo(kind) {
    var d = __zpApi && __zpApi.data;
    var rst = (d && 'reset' in d) ? d.reset : resetData;
    if (!rst) return null;
    var is5h = kind === '5h';
    var count = is5h ? Number(rst.fiveHour || 0) : Number(rst.weekly || 0);
    if (!(count > 0)) return null;
    var rawList = is5h ? rst.fiveHourExpireAts : rst.weeklyExpireAts;
    var expireAts = [];
    if (Array.isArray(rawList) && rawList.length) {
      for (var i = 0; i < rawList.length; i++) {
        var n = Number(rawList[i]);
        if (isFinite(n) && n > 0) expireAts.push(n);
      }
      expireAts.sort(function (a, b) { return a - b; });
    }
    var nearest = is5h
      ? (rst.fiveHourNearestExpireAt != null ? rst.fiveHourNearestExpireAt : rst.nearestExpireAt)
      : (rst.weeklyNearestExpireAt != null ? rst.weeklyNearestExpireAt : rst.nearestExpireAt);
    if (nearest != null) {
      nearest = Number(nearest);
      if (!isFinite(nearest) || nearest <= 0) nearest = null;
    }
    if (!expireAts.length && nearest != null) expireAts = [nearest];
    if (nearest == null && expireAts.length) nearest = expireAts[0];
    return { kind: kind, count: count, nearest: nearest, expireAts: expireAts };
  }

  function ensureResetTip() {
    if (resetTipEl && resetTipEl.isConnected) return resetTipEl;
    var el = document.getElementById('zprism-reset-tip');
    if (!el) {
      el = document.createElement('div');
      el.id = 'zprism-reset-tip';
      el.setAttribute('data-zprism-owned', '1');
      el.setAttribute('role', 'tooltip');
      document.documentElement.appendChild(el);
    }
    resetTipEl = el;
    return el;
  }

  function restoreResetPillTitle() {
    if (resetTipPill && resetTipSavedTitle !== null) {
      try {
        if (resetTipPill.isConnected) resetTipPill.setAttribute('title', resetTipSavedTitle);
      } catch (e) {}
    }
    resetTipSavedTitle = null;
  }

  function suppressResetPillTitle(pill) {
    if (!pill) return;
    var cur = pill.getAttribute('title');
    if (cur) {
      resetTipSavedTitle = cur;
      pill.setAttribute('title', '');
    }
  }

  function hideResetTip() {
    if (resetTipTimer) {
      clearInterval(resetTipTimer);
      resetTipTimer = null;
    }
    restoreResetPillTitle();
    resetTipKind = null;
    resetTipPill = null;
    if (resetTipEl) {
      resetTipEl.style.display = 'none';
      resetTipEl.style.visibility = '';
    }
  }

  function renderResetTipContent() {
    if (!resetTipKind) return false;
    if (!resetTipPill || !resetTipPill.isConnected) {
      hideResetTip();
      return false;
    }
    var hud = document.getElementById('zprism-hud');
    if (hud && hud.contains(resetTipPill) &&
        (hud.classList.contains('zp-hidden') || hud.classList.contains('zp-collapsed'))) {
      hideResetTip();
      return false;
    }
    var info = resetKindInfo(resetTipKind);
    if (!info) {
      hideResetTip();
      return false;
    }
    var tip = ensureResetTip();
    var now = Date.now();
    var titleText = info.kind === '5h' ? uiT('resetCard5h') : uiT('resetCardWeek');
    var countText = uiLang === 'zh' ? (info.count + ' 张') : ('×' + info.count);
    var multi = info.count > 1;
    var html = '<div class="zp-rt-head">' +
      '<span class="zp-rt-title"><span class="zp-rt-ic">↺</span>' + titleText + '</span>' +
      '<span class="zp-rt-cnt">' + countText + '</span></div>';

    if (info.nearest != null) {
      var cdLabel = multi ? uiT('resetNearestIn') : uiT('resetCountdown');
      var expLabel = multi ? uiT('resetNearestAt') : uiT('resetExpiresAt');
      var cdCol = resetUrgencyColor(info.nearest, now);
      html += '<div class="zp-rt-row"><span class="zp-rt-lab">' + cdLabel + '</span></div>' +
        '<div class="zp-rt-cd" data-zp-rt="countdown" style="color:' + cdCol + '">' + fmtCountdown(info.nearest, now) + '</div>' +
        '<div class="zp-rt-row"><span class="zp-rt-lab">' + expLabel + '</span>' +
        '<span class="zp-rt-val" data-zp-rt="expire">' + fmtExpireFull(info.nearest) + '</span></div>';
    } else {
      html += '<div class="zp-rt-row"><span class="zp-rt-lab">' + uiT('resetExpiresAt') + '</span>' +
        '<span class="zp-rt-val" data-zp-rt="expire">' + uiT('resetNoExpiry') + '</span></div>';
    }

    if (info.expireAts.length > 1) {
      var MAX_ITEMS = 4;
      var listHtml = ['<div class="zp-rt-list"><div class="zp-rt-sub">' + uiT('resetAllCards') + '</div>'];
      var shown = Math.min(info.expireAts.length, MAX_ITEMS);
      for (var i = 0; i < shown; i++) {
        var ts = info.expireAts[i];
        listHtml.push('<div class="zp-rt-row">' +
          '<span class="zp-rt-lab">' + fmtExpireShort(ts, now) + '</span>' +
          '<span class="zp-rt-val" style="color:' + resetUrgencyColor(ts, now) + '">' + fmtCountdown(ts, now) + '</span></div>');
      }
      if (info.expireAts.length > MAX_ITEMS) {
        listHtml.push('<div class="zp-rt-sub">+' + (info.expireAts.length - MAX_ITEMS) + uiT('resetMoreSuffix') + '</div>');
      }
      var noExpCount = info.count - info.expireAts.length;
      if (noExpCount > 0) {
        listHtml.push('<div class="zp-rt-sub">+' + noExpCount + uiT('resetNoExpiryCountSuffix') + '</div>');
      }
      listHtml.push('</div>');
      html += listHtml.join('');
    }

    tip.innerHTML = html;
    return true;
  }

  function placeResetTip(pill) {
    if (!resetTipEl || !pill || !pill.isConnected) return;
    var r = pill.getBoundingClientRect();
    if (!r.width && !r.height) return;
    resetTipEl.style.visibility = 'hidden';
    resetTipEl.style.display = 'block';
    var tw = resetTipEl.offsetWidth || 210;
    var th = resetTipEl.offsetHeight || 72;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var left = r.left + r.width / 2 - tw / 2;
    left = Math.max(8, Math.min(left, vw - tw - 8));
    var top = r.top - th - 8;
    if (top < 8) {
      top = r.bottom + 8;
    }
    top = Math.max(8, Math.min(top, vh - th - 8));
    resetTipEl.style.left = Math.round(left) + 'px';
    resetTipEl.style.top = Math.round(top) + 'px';
    if (resetTipEl.parentNode !== document.documentElement || document.documentElement.lastElementChild !== resetTipEl) {
      document.documentElement.appendChild(resetTipEl);
    }
    resetTipEl.style.visibility = 'visible';
  }

  function showResetTip(pill) {
    if (!pill) return;
    var kind = pill.getAttribute('data-zp-reset');
    if (kind !== '5h' && kind !== 'week') return;
    if (resetTipPill && resetTipPill !== pill) {
      restoreResetPillTitle();
    }
    resetTipKind = kind;
    resetTipPill = pill;
    suppressResetPillTitle(pill);
    if (!renderResetTipContent()) return;
    placeResetTip(pill);
    if (!resetTipTimer) {
      resetTipTimer = setInterval(function () {
        if (zpStale()) {
          clearInterval(resetTipTimer);
          resetTipTimer = null;
          return;
        }
        if (document.hidden) return;
        renderResetTipContent();
      }, 1000);
    }
  }

  function syncResetTipAfterRender() {
    if (!resetTipKind) return;
    var hud = document.getElementById('zprism-hud');
    if (resetTipPill && resetTipPill.isConnected && hud && !hud.contains(resetTipPill)) return;
    var id = resetTipKind === '5h' ? 'zp-reset-5h' : 'zp-reset-week';
    var nextPill = document.getElementById(id);
    if (!nextPill) {
      hideResetTip();
      return;
    }
    resetTipPill = nextPill;
    resetTipSavedTitle = null;
    suppressResetPillTitle(nextPill);
    if (renderResetTipContent()) {
      placeResetTip(nextPill);
    }
  }
  var quotaStats = function (used, limit) {
    var u = Math.max(0, Number(used) || 0);
    var l = Math.max(0, Number(limit) || 0);
    var usedPct = l > 0 ? Math.min(100, Math.round((u / l) * 100)) : 0;
    var rem = Math.max(0, l - u);
    var remPct = l > 0 ? Math.max(0, Math.min(100, Math.round((rem / l) * 100))) : 0;
    return { used: u, limit: l, rem: rem, usedPct: usedPct, remPct: remPct };
  };
  var quotaRowHtml = function (labelHtml, used, limit, resetAt, kind, pool) {
    var st = quotaStats(used, limit);
    var isRem = quotaMode === 'remaining';
    var pct = isRem ? st.remPct : st.usedPct;
    var valText = isRem
      ? (st.limit > 0 ? (st.remPct + '% · ' + fmt(st.rem) + '/' + fmt(st.limit)) : (fmt(st.rem) + '/' + fmt(st.limit)))
      : (fmt(st.used) + '/' + fmt(st.limit));
    var title = isRem ? uiT('quotaRowRemTitle') : uiT('quotaRowUsedTitle');
    /* the persistent layer carries no explanation text — credibility rides on a
     * dot and its tooltip, so an unstamped payload looks exactly as before */
    var cred = zpQuotaCred(pool);
    if (cred.level) title += ' · ' + cred.tip;
    var sub = resetAt ? '<div class="zp-sub">' + fmtReset(resetAt) + '</div>' : '';
    return '<div class="zp-row" data-zp-quota-kind="' + kind + '" data-zp-quota-mode="' + quotaMode + '" title="' + title + '">' +
      '<div class="zp-lab"><span>' + labelHtml + zpQuotaCredHtml(pool) + '</span><span class="zp-val">' + valText + '</span></div>' +
      '<div class="zp-bar"><div class="zp-fill" style="width:' + pct + '%"></div></div>' +
      sub + '</div>';
  };
