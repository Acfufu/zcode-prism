  /* ---- model selector peak/off-peak multiplier badges (v0.10.1) --------- */
  /* Pure local time calculation (zero network requests). Injects compact
   * reference multiplier pills onto matching GLM model rows inside
   * [data-testid="composer-model-panel"] using --color-* semantic tokens. */
  var PEAK_DEFAULT_SCHEDULE = {
    timeZone: 'Asia/Shanghai',
    weekdays: [1, 2, 3, 4, 5],
    startHour: 14,
    endHour: 18
  };
  var PEAK_DEFAULT_MODELS = {
    'GLM-5.4': { peak: 2.0, offPeak: 0.67 },
    'GLM-5.3-Flash': { peak: 0.6, offPeak: 0.2 },
    'GLM-5.3': { peak: 3.0, offPeak: 1.0 },
    'GLM-5': { peak: 3.0, offPeak: 2.0 }
  };
  var PEAK_WD_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

  function peakNormalizeRules(override) {
    var schedule = {
      timeZone: PEAK_DEFAULT_SCHEDULE.timeZone,
      weekdays: PEAK_DEFAULT_SCHEDULE.weekdays.slice(),
      startHour: PEAK_DEFAULT_SCHEDULE.startHour,
      endHour: PEAK_DEFAULT_SCHEDULE.endHour
    };
    var models = {};
    for (var dk in PEAK_DEFAULT_MODELS) {
      if (Object.prototype.hasOwnProperty.call(PEAK_DEFAULT_MODELS, dk)) {
        models[dk] = { peak: PEAK_DEFAULT_MODELS[dk].peak, offPeak: PEAK_DEFAULT_MODELS[dk].offPeak };
      }
    }
    if (override && typeof override === 'object' && !Array.isArray(override)) {
      var hasStruct = Boolean(override.schedule || override.models);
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
      var src = hasStruct ? override.models : override;
      if (src && typeof src === 'object' && !Array.isArray(src)) {
        for (var k in src) {
          if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
          var v = src[k];
          if (v === null) { delete models[k]; continue; }
          if (v && typeof v === 'object') {
            var pk = Number(v.peak), op = Number(v.offPeak);
            if (isFinite(pk) && pk > 0 && isFinite(op) && op > 0) models[k] = { peak: pk, offPeak: op };
          }
        }
      }
    }
    return { schedule: schedule, models: models };
  }

  var peakCfg = {
    enabled: true,
    rules: peakNormalizeRules(null),
    nowOverride: null
  };
  var peakRaf = 0;

  function peakIsPeakTime(tsMs, sched) {
    var s = sched || peakCfg.rules.schedule;
    var tz = s.timeZone || PEAK_DEFAULT_SCHEDULE.timeZone;
    var dtf;
    try {
      dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
    } catch (e) {
      tz = PEAK_DEFAULT_SCHEDULE.timeZone;
      dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
    }
    var parts = {};
    var list = dtf.formatToParts(new Date(tsMs));
    for (var i = 0; i < list.length; i++) parts[list[i].type] = list[i].value;
    var wd = PEAK_WD_MAP[parts.weekday];
    if (wd == null) wd = 0;
    var hour = Number(parts.hour) % 24;
    var minute = Number(parts.minute) || 0;
    var inDay = s.weekdays.indexOf(wd) >= 0;
    var inWin = s.startHour < s.endHour
      ? (hour >= s.startHour && hour < s.endHour)
      : (hour >= s.startHour || hour < s.endHour);
    return { isPeak: inDay && inWin, weekday: wd, hour: hour, minute: minute, timeZone: tz };
  }

  function peakResolve(modelId, tsMs) {
    var raw = String(modelId || '').trim();
    if (!raw) return null;
    var lower = raw.toLowerCase();
    var models = peakCfg.rules.models;
    var keys = Object.keys(models).sort(function (a, b) { return b.length - a.length; });
    for (var i = 0; i < keys.length; i++) {
      var prefix = keys[i];
      if (lower.indexOf(prefix.toLowerCase()) === 0) {
        var now = tsMs != null ? tsMs : (peakCfg.nowOverride != null ? peakCfg.nowOverride : Date.now());
        var tm = peakIsPeakTime(now, peakCfg.rules.schedule);
        var rates = models[prefix];
        var mult = tm.isPeak ? rates.peak : rates.offPeak;
        return {
          modelPrefix: prefix,
          multiplier: mult,
          label: mult.toFixed(2) + '×',
          isPeak: tm.isPeak,
          periodLabel: tm.isPeak ? '高峰' : '非高峰',
          timeZone: tm.timeZone,
          startHour: peakCfg.rules.schedule.startHour,
          endHour: peakCfg.rules.schedule.endHour
        };
      }
    }
    return null;
  }

  function peakExtractModelId(el) {
    var tid = el.getAttribute('data-testid') || '';
    var pfx = 'chat-model-select-item-';
    if (tid.indexOf(pfx) === 0) {
      var rest = tid.slice(pfx.length);
      var segs = rest.split(':');
      var tail = segs[segs.length - 1] || '';
      try { tail = decodeURIComponent(tail); } catch (e) {}
      if (tail) return tail.trim();
    }
    var firstSpan = el.querySelector('span');
    var txt = firstSpan ? firstSpan.textContent : el.textContent;
    return String(txt || '').replace(/\s+/g, ' ').trim();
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
      var modelId = peakExtractModelId(row);
      var info = peakResolve(modelId, now);
      var existing = row.querySelector('[data-zprism-peak]');
      if (!info) {
        if (existing) existing.remove();
        continue;
      }
      var period = info.isPeak ? 'peak' : 'offpeak';
      var tip = '参考倍率（' + (info.isPeak ? '高峰时段' : '非高峰时段') + ' · 工作日 ' +
        peakPad2(info.startHour) + ':00-' + peakPad2(info.endHour) + ':00 ' + info.timeZone + '）';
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

  function peakConfigure(patch) {
    if (patch && typeof patch === 'object') {
      if ('enabled' in patch) peakCfg.enabled = Boolean(patch.enabled);
      if ('rules' in patch) peakCfg.rules = peakNormalizeRules(patch.rules);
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

