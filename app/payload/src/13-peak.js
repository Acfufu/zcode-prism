  /* ---- model selector peak/off-peak rate badges (v0.10.1 / v0.16+) ----- */
  /* Pure local time calculation (zero network requests). Injects compact
   * reference pills onto Coding Plan GLM rows inside
   * [data-testid="composer-model-panel"] using --color-* semantic tokens.
   * Supports both 2026-07-30+ credit plans (CREDIT_LIMIT: compact in/out
   * points per 10K tokens, peak 1× / off-peak 0.5×) and legacy V1/V2 plans
   * (quota multipliers, peak:off-peak = 3:1). */
  var PEAK_FLASH_PROMO = { start: '2026-11-24', end: '2026-12-24', factor: 0.5 };
  var PEAK_DEFAULT_SCHEDULE = {
    timeZone: 'Asia/Shanghai',
    weekdays: [1, 2, 3, 4, 5],
    startHour: 14,
    endHour: 18
  };
  var PEAK_DEFAULT_CREDITS_OFFPEAK = 0.5;
  var PEAK_DEFAULT_CREDITS = {
    'GLM-5.4': { input: 4.6, cached: 1.1, output: 16 },
    'GLM-5.3': { input: 6.9, cached: 1.7, output: 24 },
    'GLM-5.3-Flash': { input: 2.3, cached: 0.56, output: 8, promo: PEAK_FLASH_PROMO }
  };
  var PEAK_DEFAULT_LEGACY = {
    'GLM-5.4': { peak: 2.0, offPeak: 0.67 },
    'GLM-5.3': { peak: 3.0, offPeak: 1.0 },
    'GLM-5.3-Flash': { peak: 1.2, offPeak: 0.4, promo: PEAK_FLASH_PROMO }
  };
  var PEAK_WD_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

  function peakClonePromo(p) {
    if (!p || typeof p !== 'object') return null;
    var start = typeof p.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.start) ? p.start : null;
    var end = typeof p.end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.end) ? p.end : null;
    var factor = Number(p.factor);
    if (!start || !end || !isFinite(factor) || factor <= 0) return null;
    return { start: start, end: end, factor: factor };
  }

  function peakCloneCredit(v) {
    var out = { input: v.input, output: v.output };
    if (v.cached != null) out.cached = v.cached;
    if (v.offPeakFactor != null) out.offPeakFactor = v.offPeakFactor;
    if (v.promo) out.promo = peakClonePromo(v.promo);
    return out;
  }

  function peakCloneLegacy(v) {
    var out = { peak: v.peak, offPeak: v.offPeak };
    if (v.promo) out.promo = peakClonePromo(v.promo);
    return out;
  }

  function peakParseEntry(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    var promo = peakClonePromo(v.promo);
    var inp = Number(v.input), out = Number(v.output);
    if (isFinite(inp) && inp > 0 && isFinite(out) && out > 0) {
      var c = { kind: 'credits', input: inp, output: out };
      var cached = Number(v.cached);
      if (v.cached != null && isFinite(cached) && cached >= 0) c.cached = cached;
      var opf = Number(v.offPeakFactor);
      if (v.offPeakFactor != null && isFinite(opf) && opf > 0) c.offPeakFactor = opf;
      if (promo) c.promo = promo;
      return c;
    }
    var pk = Number(v.peak), op = Number(v.offPeak);
    if (isFinite(pk) && pk > 0 && isFinite(op) && op > 0) {
      var l = { kind: 'legacy', peak: pk, offPeak: op };
      if (promo) l.promo = promo;
      return l;
    }
    return null;
  }

  function peakRound(n, dec) {
    return Number(Number(n).toFixed(dec == null ? 4 : dec));
  }

  function peakFmtPt(n, maxDec) {
    var d = maxDec == null ? 2 : maxDec;
    var pow = Math.pow(10, d);
    return String(Math.round((Number(n) + 1e-12) * pow) / pow);
  }

  function peakFmtDateShort(ymd) {
    if (!ymd || typeof ymd !== 'string') return '';
    var p = ymd.split('-');
    return p.length === 3 ? (Number(p[1]) + '.' + Number(p[2])) : ymd;
  }

  function peakMatchModel(lowerModel, lowerPrefix) {
    if (lowerModel.indexOf(lowerPrefix) !== 0) return false;
    var rest = lowerModel.slice(lowerPrefix.length);
    return rest === '' || /^(\s|\[|\(|:|@|-\d{4,})/.test(rest);
  }

  function peakProviderEligible(provider) {
    if (!provider) return true;
    // the rate tables describe the paid Coding Plan (and its off-peak idle
    // tier); the start plan is a free grant with no peak/off-peak rate
    return /(?:coding|offpeak[-_]?idle)[-_]?plan/i.test(provider);
  }

  function peakNormalizeRules(override) {
    var isPreNorm = Boolean(override && typeof override === 'object' && override.__normalized === true);
    var mode = 'auto';
    var creditsOffPeakFactor = PEAK_DEFAULT_CREDITS_OFFPEAK;
    var schedule = {
      timeZone: PEAK_DEFAULT_SCHEDULE.timeZone,
      weekdays: PEAK_DEFAULT_SCHEDULE.weekdays.slice(),
      startHour: PEAK_DEFAULT_SCHEDULE.startHour,
      endHour: PEAK_DEFAULT_SCHEDULE.endHour
    };
    var credits = {};
    var legacy = {};
    var overrides = {};
    if (!isPreNorm) {
      for (var ck in PEAK_DEFAULT_CREDITS) {
        if (Object.prototype.hasOwnProperty.call(PEAK_DEFAULT_CREDITS, ck)) {
          credits[ck] = peakCloneCredit(PEAK_DEFAULT_CREDITS[ck]);
        }
      }
      for (var lk in PEAK_DEFAULT_LEGACY) {
        if (Object.prototype.hasOwnProperty.call(PEAK_DEFAULT_LEGACY, lk)) {
          legacy[lk] = peakCloneLegacy(PEAK_DEFAULT_LEGACY[lk]);
        }
      }
    }
    if (override && typeof override === 'object' && !Array.isArray(override)) {
      var hasStruct = Boolean(
        isPreNorm || override.schedule || override.models || override.credits || override.legacy ||
        override.overrides || override.mode != null || override.creditsOffPeakFactor != null
      );
      if (override.mode === 'auto' || override.mode === 'credits' || override.mode === 'legacy') {
        mode = override.mode;
      }
      var opf = Number(override.creditsOffPeakFactor);
      if (override.creditsOffPeakFactor != null && isFinite(opf) && opf > 0) {
        creditsOffPeakFactor = opf;
      }
      if (override.schedule && typeof override.schedule === 'object') {
        var s = override.schedule;
        if (typeof s.timeZone === 'string' && s.timeZone.trim()) schedule.timeZone = s.timeZone.trim();
        if (Array.isArray(s.weekdays)) {
          var wds = [];
          for (var wi = 0; wi < s.weekdays.length; wi++) {
            var wd = Number(s.weekdays[wi]);
            if (isFinite(wd) && Math.floor(wd) === wd && wd >= 0 && wd <= 6) wds.push(wd);
          }
          if (wds.length) schedule.weekdays = wds;
        }
        if (isFinite(s.startHour) && Math.floor(s.startHour) === s.startHour && s.startHour >= 0 && s.startHour <= 24) {
          schedule.startHour = s.startHour;
        }
        if (isFinite(s.endHour) && Math.floor(s.endHour) === s.endHour && s.endHour >= 0 && s.endHour <= 24) {
          schedule.endHour = s.endHour;
        }
      }
      if (override.credits && typeof override.credits === 'object' && !Array.isArray(override.credits)) {
        for (var k1 in override.credits) {
          if (!Object.prototype.hasOwnProperty.call(override.credits, k1)) continue;
          if (override.credits[k1] === null) { delete credits[k1]; continue; }
          var p1 = peakParseEntry(override.credits[k1]);
          if (p1 && p1.kind === 'credits') credits[k1] = peakCloneCredit(p1);
        }
      }
      if (override.legacy && typeof override.legacy === 'object' && !Array.isArray(override.legacy)) {
        for (var k2 in override.legacy) {
          if (!Object.prototype.hasOwnProperty.call(override.legacy, k2)) continue;
          if (override.legacy[k2] === null) { delete legacy[k2]; continue; }
          var p2 = peakParseEntry(override.legacy[k2]);
          if (p2 && p2.kind === 'legacy') legacy[k2] = peakCloneLegacy(p2);
        }
      }
      if (override.overrides && typeof override.overrides === 'object' && !Array.isArray(override.overrides)) {
        for (var k3 in override.overrides) {
          if (!Object.prototype.hasOwnProperty.call(override.overrides, k3)) continue;
          if (override.overrides[k3] === null) { delete overrides[k3]; continue; }
          var p3 = peakParseEntry(override.overrides[k3]);
          if (p3) overrides[k3] = p3;
        }
      }
      var src = hasStruct ? override.models : override;
      if (src && typeof src === 'object' && !Array.isArray(src)) {
        for (var k in src) {
          if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
          var v = src[k];
          if (v === null) {
            delete credits[k];
            delete legacy[k];
            delete overrides[k];
            continue;
          }
          var parsed = peakParseEntry(v);
          if (!parsed) continue;
          if (parsed.kind === 'credits') {
            credits[k] = peakCloneCredit(parsed);
            overrides[k] = parsed;
          } else {
            legacy[k] = peakCloneLegacy(parsed);
            overrides[k] = parsed;
          }
        }
      }
    }
    return {
      __normalized: true,
      mode: mode,
      schedule: schedule,
      creditsOffPeakFactor: creditsOffPeakFactor,
      credits: credits,
      legacy: legacy,
      overrides: overrides
    };
  }

  var peakCfg = {
    enabled: true,
    rules: peakNormalizeRules(null),
    limitType: null,
    nowOverride: null
  };
  var peakRaf = 0;

  function peakEffectiveMode() {
    var m = peakCfg.rules.mode || 'auto';
    if (m === 'credits' || m === 'legacy') return m;
    var lt = typeof peakCfg.limitType === 'string' ? peakCfg.limitType.trim().toUpperCase() : '';
    if (!lt || lt === 'CREDIT_LIMIT') return 'credits';
    return 'legacy';
  }

  function peakIsPeakTime(tsMs, sched) {
    var s = sched || peakCfg.rules.schedule;
    var tz = s.timeZone || PEAK_DEFAULT_SCHEDULE.timeZone;
    var dtf;
    try {
      dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
        weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
    } catch (e) {
      tz = PEAK_DEFAULT_SCHEDULE.timeZone;
      dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
        weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
    }
    var parts = {};
    var list = dtf.formatToParts(new Date(tsMs));
    for (var i = 0; i < list.length; i++) parts[list[i].type] = list[i].value;
    var wd = PEAK_WD_MAP[parts.weekday];
    if (wd == null) wd = 0;
    var hour = Number(parts.hour) % 24;
    var minute = Number(parts.minute) || 0;
    var dateKey = parts.year + '-' + parts.month + '-' + parts.day;
    var inDay = s.weekdays.indexOf(wd) >= 0;
    var inWin = s.startHour < s.endHour
      ? (hour >= s.startHour && hour < s.endHour)
      : (hour >= s.startHour || hour < s.endHour);
    return { isPeak: inDay && inWin, weekday: wd, hour: hour, minute: minute, dateKey: dateKey, timeZone: tz };
  }

  function peakResolve(modelId, tsMs) {
    var raw = String(modelId || '').trim();
    if (!raw) return null;
    var lower = raw.toLowerCase();
    var billingMode = peakEffectiveMode();
    var base = billingMode === 'legacy' ? peakCfg.rules.legacy : peakCfg.rules.credits;
    var table = {};
    for (var bk in base) {
      if (Object.prototype.hasOwnProperty.call(base, bk)) {
        var copy = billingMode === 'legacy' ? peakCloneLegacy(base[bk]) : peakCloneCredit(base[bk]);
        copy.kind = billingMode;
        table[bk] = copy;
      }
    }
    var ov = peakCfg.rules.overrides || {};
    for (var ok in ov) {
      if (Object.prototype.hasOwnProperty.call(ov, ok)) table[ok] = ov[ok];
    }
    var keys = Object.keys(table).sort(function (a, b) { return b.length - a.length; });
    for (var i = 0; i < keys.length; i++) {
      var prefix = keys[i];
      if (!peakMatchModel(lower, prefix.toLowerCase())) continue;
      var now = tsMs != null ? tsMs : (peakCfg.nowOverride != null ? peakCfg.nowOverride : Date.now());
      var tm = peakIsPeakTime(now, peakCfg.rules.schedule);
      var rates = table[prefix];
      var promo = rates.promo && tm.dateKey >= rates.promo.start && tm.dateKey <= rates.promo.end
        ? rates.promo
        : null;
      var promoFactor = promo ? promo.factor : 1;
      if (rates.kind === 'credits') {
        var offFactor = rates.offPeakFactor != null ? rates.offPeakFactor : peakCfg.rules.creditsOffPeakFactor;
        var periodFactor = tm.isPeak ? 1 : offFactor;
        var scale = periodFactor * promoFactor;
        var peakCredits = {
          input: peakRound(rates.input * promoFactor),
          cached: rates.cached != null ? peakRound(rates.cached * promoFactor) : null,
          output: peakRound(rates.output * promoFactor)
        };
        var offPeakCredits = {
          input: peakRound(rates.input * offFactor * promoFactor),
          cached: rates.cached != null ? peakRound(rates.cached * offFactor * promoFactor) : null,
          output: peakRound(rates.output * offFactor * promoFactor)
        };
        var effCredits = {
          input: peakRound(rates.input * scale),
          cached: rates.cached != null ? peakRound(rates.cached * scale) : null,
          output: peakRound(rates.output * scale)
        };
        return {
          modelPrefix: prefix,
          billingMode: 'credits',
          multiplier: periodFactor,
          periodFactor: periodFactor,
          offPeakFactor: offFactor,
          credits: effCredits,
          peakCredits: peakCredits,
          offPeakCredits: offPeakCredits,
          promoActive: Boolean(promo),
          promo: promo,
          label: peakFmtPt(effCredits.input, 2) + '/' + peakFmtPt(effCredits.output, 2),
          isPeak: tm.isPeak,
          periodLabel: tm.isPeak ? '高峰' : '非高峰',
          timeZone: tm.timeZone,
          startHour: peakCfg.rules.schedule.startHour,
          endHour: peakCfg.rules.schedule.endHour
        };
      }
      var mult = peakRound((tm.isPeak ? rates.peak : rates.offPeak) * promoFactor);
      return {
        modelPrefix: prefix,
        billingMode: 'legacy',
        multiplier: mult,
        promoActive: Boolean(promo),
        promo: promo,
        label: mult.toFixed(2) + '×',
        isPeak: tm.isPeak,
        periodLabel: tm.isPeak ? '高峰' : '非高峰',
        timeZone: tm.timeZone,
        startHour: peakCfg.rules.schedule.startHour,
        endHour: peakCfg.rules.schedule.endHour
      };
    }
    return null;
  }

  function peakFormatTooltip(info) {
    var win = '工作日 ' + peakPad2(info.startHour) + ':00-' + peakPad2(info.endHour) + ':00 ' + info.timeZone;
    var promoTxt = '';
    if (info.promoActive && info.promo) {
      var pct = Math.round(info.promo.factor * 10);
      promoTxt = ' · 含 ' + peakFmtDateShort(info.promo.start) + '-' + peakFmtDateShort(info.promo.end) +
        ' 限时' + (pct === 5 ? '5折' : (peakFmtPt(info.promo.factor, 2) + '×'));
    }
    if (info.billingMode === 'credits' && info.credits) {
      var cur = info.credits;
      var alt = info.isPeak ? info.offPeakCredits : info.peakCredits;
      var curFac = peakFmtPt(info.periodFactor, 2) + '×';
      var altLab = info.isPeak ? ('非高峰 ' + peakFmtPt(info.offPeakFactor != null ? info.offPeakFactor : peakCfg.rules.creditsOffPeakFactor, 2) + '×') : '高峰 1×';
      var curDetail = '输入 ' + peakFmtPt(cur.input, 3) +
        (cur.cached != null ? ' · 缓存 ' + peakFmtPt(cur.cached, 3) : '') +
        ' · 输出 ' + peakFmtPt(cur.output, 3);
      var altDetail = peakFmtPt(alt.input, 3) +
        (alt.cached != null ? ' / ' + peakFmtPt(alt.cached, 3) : '') +
        ' / ' + peakFmtPt(alt.output, 3);
      return '参考消耗（' + info.periodLabel + ' ' + curFac + ' · 积分/万tok' + promoTxt + '）：' +
        curDetail + '｜' + altLab + '：' + altDetail + '（' + win + '）';
    }
    return '参考倍率（历史套餐 · ' + (info.isPeak ? '高峰时段' : '非高峰时段') + promoTxt + ' · ' + win + '）';
  }

  function peakExtractOption(el) {
    var tid = el.getAttribute('data-testid') || '';
    var pfx = 'chat-model-select-item-';
    if (tid.indexOf(pfx) === 0) {
      var rest = tid.slice(pfx.length);
      var segs = rest.split(':');
      var tail = segs[segs.length - 1] || '';
      try { tail = decodeURIComponent(tail); } catch (e) {}
      var provider = '';
      if (segs.length >= 2) {
        provider = segs.slice(0, -1).join(':');
        try { provider = decodeURIComponent(provider); } catch (e) {}
      }
      if (tail) return { modelId: tail.trim(), provider: provider.trim() };
    }
    var firstSpan = el.querySelector('span');
    var txt = firstSpan ? firstSpan.textContent : el.textContent;
    return { modelId: String(txt || '').replace(/\s+/g, ' ').trim(), provider: '' };
  }

  function peakClear() {
    document.querySelectorAll('[data-zprism-peak]').forEach(function (el) { el.remove(); });
  }

  function peakPad2(n) { return n < 10 ? '0' + n : String(n); }

  function peakStale() {
    var api = window.__zprism;
    return zpStale() || !api || api.version !== PRISM_VERSION;
  }

  function peakScan() {
    if (peakStale()) return 0;
    if (!peakCfg.enabled) {
      peakClear();
      return 0;
    }
    var panel = document.querySelector(EFF_PANEL);
    if (!panel) return 0;
    var rows = panel.querySelectorAll('[role="option"][data-testid^="chat-model-select-item-"]');
    var count = 0;
    var now = peakCfg.nowOverride != null ? peakCfg.nowOverride : Date.now();
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var opt = peakExtractOption(row);
      var existing = row.querySelector('[data-zprism-peak]');
      var info = peakProviderEligible(opt.provider) ? peakResolve(opt.modelId, now) : null;
      if (!info) {
        if (existing) existing.remove();
        continue;
      }
      var period = info.isPeak ? 'peak' : 'offpeak';
      var tip = peakFormatTooltip(info);
      if (existing) {
        if (existing.textContent !== info.label) existing.textContent = info.label;
        if (existing.getAttribute('data-zp-period') !== period) existing.setAttribute('data-zp-period', period);
        if (existing.title !== tip) existing.title = tip;
      } else {
        var badge = document.createElement('span');
        badge.className = 'zp-peak-badge';
        badge.setAttribute('data-zprism-peak', '1');
        badge.setAttribute('data-zprism-owned', '1');
        badge.setAttribute('data-zp-period', period);
        badge.title = tip;
        badge.textContent = info.label;
        var last = row.lastElementChild;
        if (last && last.tagName && last.tagName.toLowerCase() === 'svg') {
          row.insertBefore(badge, last);
        } else {
          row.appendChild(badge);
        }
      }
      count++;
    }
    return count;
  }

  function peakScheduleScan() {
    if (peakStale() || peakRaf) return;
    peakRaf = requestAnimationFrame(function () {
      peakRaf = 0;
      peakScan();
    });
  }

  function peakSetLimitType(lt) {
    var next = (typeof lt === 'string' && lt.trim()) ? lt.trim() : null;
    if (peakCfg.limitType === next) return;
    peakCfg.limitType = next;
    if (peakCfg.enabled && document.querySelector(EFF_PANEL)) peakScan();
  }

  function peakConfigure(patch) {
    if (patch && typeof patch === 'object') {
      if ('enabled' in patch) peakCfg.enabled = Boolean(patch.enabled);
      if ('rules' in patch) peakCfg.rules = peakNormalizeRules(patch.rules);
      if ('mode' in patch && (patch.mode === 'auto' || patch.mode === 'credits' || patch.mode === 'legacy')) {
        peakCfg.rules.mode = patch.mode;
      }
      if ('limitType' in patch) {
        peakCfg.limitType = (typeof patch.limitType === 'string' && patch.limitType.trim()) ? patch.limitType.trim() : null;
      }
      if ('nowMs' in patch) peakCfg.nowOverride = (patch.nowMs == null ? null : Number(patch.nowMs));
    }
    if (!peakCfg.enabled) peakClear();
    else peakScan();
    return peakState();
  }

  function peakState() {
    var now = peakCfg.nowOverride != null ? peakCfg.nowOverride : Date.now();
    var tm = peakIsPeakTime(now, peakCfg.rules.schedule);
    return {
      enabled: peakCfg.enabled,
      isPeak: tm.isPeak,
      periodLabel: tm.isPeak ? '高峰' : '非高峰',
      effectiveMode: peakEffectiveMode(),
      limitType: peakCfg.limitType,
      activeBadges: document.querySelectorAll('[data-zprism-peak]').length,
      rules: peakCfg.rules
    };
  }

  function peakBuild() {
    var style = document.getElementById('zprism-peak-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'zprism-peak-style';
      style.textContent =
        '.zp-peak-badge{display:inline-flex;align-items:center;flex:none;margin-left:auto;' +
        'padding:1px 6px;border-radius:999px;font:600 10px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;' +
        'font-variant-numeric:tabular-nums;letter-spacing:.02em;white-space:nowrap;pointer-events:auto}' +
        '.zp-peak-badge[data-zp-period="offpeak"]{color:var(--color-brand);' +
        'background:color-mix(in srgb,var(--color-brand) 14%,transparent);' +
        'border:1px solid color-mix(in srgb,var(--color-brand) 30%,transparent)}' +
        '.zp-peak-badge[data-zp-period="peak"]{color:var(--color-warning-surface-foreground,var(--color-warning));' +
        'background:var(--color-warning-surface,color-mix(in srgb,var(--color-warning) 16%,transparent));' +
        'border:1px solid color-mix(in srgb,var(--color-warning) 34%,transparent)}';
      document.documentElement.appendChild(style);
    }
    if (document.body) {
      var peakObs = new MutationObserver(function () {
        if (peakStale()) return;
        if (document.querySelector(EFF_PANEL)) peakScheduleScan();
      });
      peakObs.observe(document.body, { childList: true, subtree: true });
      zpAddObserver(peakObs);
    }
    zpAddInterval(function () {
      if (peakStale()) return;
      if (peakCfg.enabled && document.querySelector(EFF_PANEL)) peakScan();
    }, 30000, { pauseWhenHidden: true });
    zpAddDisposer(function () {
      if (peakRaf) { cancelAnimationFrame(peakRaf); peakRaf = 0; }
    });
    peakScan();
  }


