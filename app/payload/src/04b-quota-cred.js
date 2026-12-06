  /* ---- expiry / reset-card formatters + quota credibility marks -----------
   * split out of 04-i18n-format.js for the 1200-line module ratchet. Pure
   * presentation helpers: the page never re-derives freshness or validity, it
   * only turns the data plane stamps into a dot, a tooltip and a detail line. */

  var fmtReset = function (ts) {
    if (!ts) return '';
    var s = Math.max(0, Math.round((ts - Date.now()) / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    if (uiLang === 'zh') {
      if (s <= 0) return '即将重置';
      if (h >= 24) {
        var d = Math.floor(h / 24), rh = h % 24;
        return d + '天' + (rh ? rh + '小时' : '') + '后重置';
      }
      if (h > 0) return h + '小时' + (m ? m + '分' : '') + '后重置';
      return (m > 0 ? m + '分' : s + '秒') + '后重置';
    }
    if (s <= 0) return 'reset now';
    return 'reset ' + (h > 0 ? (h + 'h' + (m ? m + 'm' : '')) : (m > 0 ? m + 'm' : s + 's'));
  };
  var pad2 = function (x) { return x < 10 ? '0' + x : String(x); };
  var fmtExpire = function (ts) {
    if (!ts || !isFinite(ts)) return '';
    var dt = new Date(ts);
    if (isNaN(dt.getTime())) return '';
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()) +
      ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
  };
  var fmtExpireFull = function (ts) {
    if (!ts || !isFinite(ts)) return '';
    var dt = new Date(ts);
    if (isNaN(dt.getTime())) return '';
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()) +
      ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes()) + ':' + pad2(dt.getSeconds());
  };
  var fmtExpireShort = function (ts, now) {
    if (!ts || !isFinite(ts)) return '';
    var dt = new Date(ts);
    if (isNaN(dt.getTime())) return '';
    var refY = new Date(now || Date.now()).getFullYear();
    var md = pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
    var prefix = dt.getFullYear() === refY ? md : (dt.getFullYear() + '-' + md);
    return prefix + ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
  };
  var fmtCountdown = function (ts, now) {
    if (!ts || !isFinite(ts)) return '';
    var diff = ts - (now != null ? now : Date.now());
    if (diff <= 0) return uiT('resetExpired');
    var s = Math.ceil(diff / 1000);
    var d = Math.floor(s / 86400);
    var h = Math.floor((s % 86400) / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    if (uiLang === 'zh') {
      if (d > 0) return d + '天 ' + pad2(h) + '时' + pad2(m) + '分' + pad2(sec) + '秒';
      if (h > 0) return h + '时' + pad2(m) + '分' + pad2(sec) + '秒';
      if (m > 0) return m + '分' + pad2(sec) + '秒';
      return sec + '秒';
    }
    if (d > 0) return d + 'd ' + pad2(h) + 'h ' + pad2(m) + 'm ' + pad2(sec) + 's';
    if (h > 0) return h + 'h ' + pad2(m) + 'm ' + pad2(sec) + 's';
    if (m > 0) return m + 'm ' + pad2(sec) + 's';
    return sec + 's';
  };
  var resetUrgencyColor = function (ts, now) {
    if (!ts || !isFinite(ts)) return 'var(--color-brand,#2dd4bf)';
    var diff = ts - (now != null ? now : Date.now());
    if (diff <= 3600 * 1000) return 'var(--color-destructive,#ef4444)';
    if (diff <= 24 * 3600 * 1000) return 'var(--color-warning,#f59e0b)';
    return 'var(--color-brand,#2dd4bf)';
  };
  var resetPillHtml = function (count, expireAt, id, kind) {
    if (!(count > 0)) return '';
    var expStr = fmtExpire(expireAt);
    var tip;
    if (uiLang === 'zh') {
      tip = (kind === '5h' ? '5小时重置卡' : '周重置卡') + ' ' + count + ' 张';
      if (expStr) tip += ' · 最近到期 ' + expStr;
    } else {
      tip = (kind === '5h' ? '5H reset card' : 'Weekly reset card') + ' ×' + count;
      if (expStr) tip += ' · expires ' + expStr;
    }
    return '<span class="zp-reset-pill" id="' + id + '" data-zp-reset="' + kind + '" title="' + tip + '">↺ ' + count + '</span>';
  };

  /* Quota credibility (Q3). The page never re-derives freshness or validity: the
   * data plane stamps both per pool, and a pool that is not fresh and valid
   * arrives with `forecast: null`, so prediction rows simply stop rendering.
   * What is left for the UI is the one mark the persistent layer is allowed to
   * carry — a dot — plus the explanation in the tooltip (HUD) and the detail
   * line (vial popover). `invalid`, `unproven`, `unknown` and `stale` stay four
   * different sentences: a number that never landed is not a number that died. */
  var zpQuotaCred = function (pool) {
    if (!pool || typeof pool !== 'object') return { level: '', tip: '' };
    if (pool.validity === 'invalid') return { level: 'invalid', tip: uiT('qCredTipInvalid') };
    if (pool.validity === 'unproven') return { level: 'unproven', tip: uiT('qCredTipUnproven') };
    if (pool.freshness === 'unknown') return { level: 'unknown', tip: uiT('qCredTipUnknown') };
    if (pool.freshness === 'stale') {
      return { level: 'stale', tip: uiTF('qCredTipStale', { t: fmtExpire(pool.acquiredAt) }) };
    }
    return { level: '', tip: '' };
  };
  var zpQuotaCredHtml = function (pool) {
    var c = zpQuotaCred(pool);
    if (!c.level) return '';
    return '<span class="zp-qcred" data-zp-qcred="' + c.level + '" role="img" aria-label="' +
      wbEsc(c.tip) + '" title="' + wbEsc(c.tip) + '"></span>';
  };
  /* Derived visuals (ambient beam, trigger chip summary) encode a *current*
   * state, so a pool the data plane disowns — owner change or a value never
   * proven this round — must not drive them. `stale` stays usable: it is the
   * last true observation, only old. */
  var zpQuotaUsable = function (pool) {
    return Boolean(pool && typeof pool === 'object') &&
      pool.validity !== 'invalid' && pool.validity !== 'unproven';
  };

