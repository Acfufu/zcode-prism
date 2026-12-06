  /* ---- 08h-cache-tab: vial-pop cache page (v0.20.0) ----------------------
   * Third popover tab (quota/trend/cache): anomaly cliff cards (red) +
   * model re-warm cards (green), cumulative/last/floor hit rows, and a
   * fixed-axis (0-100%) hit sparkline. Data: speedData.recent[].hit +
   * speedData.cacheEvents (data.mjs detectCacheEvents), cumulative hit
   * reads ctxData.sessionUsage (querySessionTotals). The telemetry-row
   * anomaly badge routes here via vialOpenCacheTab(). Split from 08b to
   * hold the 1200-line module ratchet.
   *
   * Styles: appended once into #zprism-vial-style (the skeleton style tag
   * 08b owns) on first cache-tab render. They must NOT be bare string
   * expressions here — a trailing `+` would glue the next function
   * declaration into a named function expression (no outer hoisting, the
   * exact bug this module's first cut shipped with). */
  var CACHE_TAB_CSS =
    '#zprism-vial-pop .zp-vc-cachetab{margin-top:10px}' +
    '#zprism-vial-pop .zp-vc-cevt{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:baseline;' +
    'font-size:11px;padding:6px 9px;border-radius:9px;margin-bottom:6px;' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 8%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-destructive,#ef4444) 22%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cevt.ok{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 7%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 20%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cevt .t{font-weight:600;font-variant-numeric:tabular-nums;' +
    'color:var(--color-destructive,#ef4444);white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-cevt.ok .t{color:var(--color-brand,#2dd4bf)}' +
    '#zprism-vial-pop .zp-vc-cevt .d{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);' +
    'font-size:10.5px;line-height:1.35;min-width:0}' +
    '#zprism-vial-pop .zp-vc-cevt .g{font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent);font-size:10px;white-space:nowrap}' +
    '#zprism-vial-pop #zp-v-tab-dot{display:inline-block;width:5px;height:5px;border-radius:50%;' +
    'background:var(--color-destructive,#ef4444);margin-left:5px;vertical-align:middle}' +
    '#zprism-vial-pop .zp-vc-hitrow .zp-val.bad{color:var(--color-destructive,#ef4444)}' +
    /* amber family (v0.21 cold start): expected TTL-expiry cold starts, not faults */
    '#zprism-vial-pop .zp-vc-cevt.warn{background:color-mix(in srgb,var(--color-warning,#f59e0b) 9%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 24%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cevt.warn .t{color:var(--color-warning,#f59e0b)}' +
    '#zprism-vial-pop .zp-vc-cbadge{display:inline-flex;align-items:center;margin-left:5px;' +
    'font-size:9.5px;line-height:1;padding:2.5px 6px;border-radius:999px;font-variant-numeric:tabular-nums;' +
    'color:var(--color-warning,#f59e0b);cursor:default;' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 12%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-warning,#f59e0b) 30%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cbadge.red{color:var(--color-destructive,#ef4444);' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 12%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 30%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cbadge.ok{color:var(--color-brand,#2dd4bf);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 30%,transparent)}' +
    '#zprism-vial-pop #zp-v-tab-cnt{display:inline-flex;align-items:center;justify-content:center;' +
    'min-width:14px;height:14px;padding:0 4px;margin-left:5px;border-radius:999px;vertical-align:middle;' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 18%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-warning,#f59e0b) 42%,transparent);' +
    'color:var(--color-warning,#f59e0b);font-size:9.5px;font-weight:700;cursor:pointer}' +
    '#zprism-vial-pop #zp-v-evt-pop{position:absolute;left:10px;right:10px;top:34px;z-index:20;' +
    'background:var(--color-popover,#161616);border:1px solid var(--color-border,rgba(255,255,255,.08));' +
    'border-radius:10px;padding:7px;box-shadow:var(--zp-tip-shadow,0 8px 24px rgba(0,0,0,.45))}' +
    '#zprism-vial-pop .zp-vc-ovrow{display:flex;gap:9px;align-items:flex-start;padding:4px 6px;border-radius:7px;font-size:10.5px}' +
    '#zprism-vial-pop .zp-vc-ovrow:hover{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent)}' +
    '#zprism-vial-pop .zp-vc-ovrow .t{font-weight:600;font-size:10.5px;white-space:nowrap;flex:none}' +
    '#zprism-vial-pop .zp-vc-ovrow .d{display:block;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent);' +
    'font-size:10px;margin-top:1px;line-height:1.35;min-width:0}' +
    '#zprism-vial-pop .zp-vc-ovdot{flex:none;width:9px;height:9px;border-radius:50%;margin-top:3px}' +
    '#zprism-vial-pop .zp-vc-ovdot.cliff{background:var(--color-destructive,#ef4444)}' +
    '#zprism-vial-pop .zp-vc-ovdot.cold{background:var(--color-popover,#161616);border:2px solid var(--color-warning,#f59e0b);width:8px;height:8px}' +
    '#zprism-vial-pop .zp-vc-ovdot.switch{background:var(--color-popover,#161616);border:2px solid var(--color-brand,#2dd4bf);width:8px;height:8px}' +
    '#zprism-vial-pop .zp-vc-ovfoot{font-size:9.5px;color:var(--color-foreground-subtle,#9ca3af);text-align:center;' +
    'padding:4px 0 1px;border-top:1px solid var(--color-border,rgba(255,255,255,.08));margin-top:4px}';
  var cacheTabCssDone = false;
  function vialEnsureCacheTabCss() {
    if (cacheTabCssDone) return;
    var st = document.getElementById('zprism-vial-style');
    if (st && st.textContent.indexOf('.zp-vc-cachetab') < 0) {
      st.appendChild(document.createTextNode(CACHE_TAB_CSS));
    }
    cacheTabCssDone = true;
  }

  /* ---- cache tab (v0.20.0) ---------------------------------------------- */

  /* Fixed-axis (0–100%) hit-ratio sparkline spec. Reuses vialBezierPath and
   * the same geometry constants as vialSparkSpec, but the Y scale is pinned:
   * a hit ratio is a proportion, and auto-scaling would paint a 0.1% cliff
   * as a full-amplitude dip (honest-magnitudes rule from 08e). */
  function vialHitSparkSpec(sp) {
    var raw = sp && Array.isArray(sp.recent) ? sp.recent : [];
    var pts = [];
    for (var i = 0; i < raw.length; i++) {
      var r = raw[i];
      if (r && typeof r.hit === 'number' && isFinite(r.hit) && r.hit >= 0) pts.push(r);
    }
    /* 2 points draw a degenerate straight segment — same rationale as 08b2:
     * fresh sessions hold 1–2 valid samples for their first turns and the
     * hit sparkline would stay blank far past the point of feeling broken. */
    if (pts.length < 2) return null;
    var padX = 6, padTop = 6, padBot = 6;
    var coords = [];
    for (var k = 0; k < pts.length; k++) {
      var cx = padX + (k / (pts.length - 1)) * (VIAL_SPARK_W - 2 * padX);
      var cy = padTop + (1 - pts[k].hit) * (VIAL_SPARK_H - padTop - padBot);
      coords.push({ x: cx, y: cy, pt: pts[k] });
    }
    var lineD = vialBezierPath(coords);
    var botY = (VIAL_SPARK_H - padBot).toFixed(2);
    var areaD = lineD + ' L' + coords[coords.length - 1].x.toFixed(2) + ',' + botY +
      ' L' + coords[0].x.toFixed(2) + ',' + botY + ' Z';
    /* session-cumulative average as the dashed reference line */
    var cum = vialSessionCumHit();
    var avgLine = '';
    if (cum != null) {
      var ay = vialClampY(padTop + (1 - cum / 100) * (VIAL_SPARK_H - padTop - padBot), padTop, VIAL_SPARK_H - padBot);
      avgLine = '<line x1="' + padX + '" y1="' + ay.toFixed(2) + '" x2="' + (VIAL_SPARK_W - padX) + '" y2="' + ay.toFixed(2) +
        '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity="0.55" stroke-dasharray="3 3" stroke-width="1"/>';
    }
    /* cliff markers: red solid dots for anomaly drops, amber hollow dots for
     * expected cold starts / model switches (informational family).
     * Matching rounds both sides (Math.round): recent[].hit is a 0..1 float
     * while events carry integer percents, and strict float equality would
     * silently drop markers for non-integer ratios (0.973*100 !== 97). */
    var cliffDots = '';
    var hitPct = [];
    for (var h = 0; h < pts.length; h++) hitPct.push(Math.round(pts[h].hit * 100));
    var evs = (sp.cacheEvents && Array.isArray(sp.cacheEvents.events)) ? sp.cacheEvents.events : [];
    for (var e = 0; e < evs.length; e++) {
      var ev = evs[e];
      if (!ev) continue;
      if (ev.kind === 'cold') {
        for (var n = 0; n < pts.length; n++) {
          if (hitPct[n] === ev.curHit && (n === 0 || hitPct[n - 1] === ev.prevHit)) {
            cliffDots += '<circle cx="' + coords[n].x.toFixed(2) + '" cy="' + coords[n].y.toFixed(2) +
              '" r="5.5" fill="var(--color-warning,#f59e0b)" fill-opacity="0.16"/>' +
              '<circle cx="' + coords[n].x.toFixed(2) + '" cy="' + coords[n].y.toFixed(2) +
              '" r="3" fill="var(--color-popover,#161616)" stroke="var(--color-warning,#f59e0b)" stroke-width="1.6"/>';
            break;
          }
        }
        continue;
      }
      if (ev.kind === 'model_switch') {
        /* hollow brand dot at the switch turn itself (curHit is the
         * post-switch miss, prevHit the pre-switch hit — both rounded) */
        for (var sw = 0; sw < pts.length; sw++) {
          if (hitPct[sw] === ev.curHit && (sw === 0 || hitPct[sw - 1] === ev.fromHit)) {
            cliffDots += '<circle cx="' + coords[sw].x.toFixed(2) + '" cy="' + coords[sw].y.toFixed(2) +
              '" r="5.5" fill="var(--color-brand,#2dd4bf)" fill-opacity="0.16"/>' +
              '<circle cx="' + coords[sw].x.toFixed(2) + '" cy="' + coords[sw].y.toFixed(2) +
              '" r="3" fill="var(--color-popover,#161616)" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.6"/>';
            break;
          }
        }
        continue;
      }
      for (var n2 = 0; n2 < pts.length; n2++) {
        if (hitPct[n2] === ev.curHit && (n2 === 0 || hitPct[n2 - 1] === ev.prevHit)) {
          cliffDots += '<circle cx="' + coords[n2].x.toFixed(2) + '" cy="' + coords[n2].y.toFixed(2) +
            '" r="3" fill="var(--color-destructive,#ef4444)"/>' +
            '<circle cx="' + coords[n2].x.toFixed(2) + '" cy="' + coords[n2].y.toFixed(2) +
            '" r="5.5" fill="var(--color-destructive,#ef4444)" fill-opacity="0.22"/>';
          break;
        }
      }
    }
    var lastC = coords[coords.length - 1];
    var defLabel = uiT('vialSparkTurnsPrefix') + pts.length + uiT('vialHitTurnsSuffix');
    var minV = pts[0].hit, maxV = pts[0].hit;
    for (var j = 1; j < pts.length; j++) {
      if (pts[j].hit < minV) minV = pts[j].hit;
      if (pts[j].hit > maxV) maxV = pts[j].hit;
    }
    var rightLabel = uiT('vialHitMin') + ' ' + (minV * 100).toFixed(1) + '%';
    var html = '<div class="zp-v-chart" id="zp-v-hit-chart">' +
      '<div class="zp-v-chart-head"><span id="zp-v-hit-info">' + wbEsc(defLabel) + '</span><span>' + wbEsc(rightLabel) + '</span></div>' +
      '<svg class="zp-v-spark" id="zp-v-hit-svg" viewBox="0 0 ' + VIAL_SPARK_W + ' ' + VIAL_SPARK_H + '" preserveAspectRatio="xMidYMid meet">' +
      '<defs><linearGradient id="zp-v-hit-grad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity="0.28"/>' +
      '<stop offset="100%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity="0.02"/>' +
      '</linearGradient></defs>' +
      avgLine +
      '<path class="zp-v-area" d="' + areaD + '" fill="url(#zp-v-hit-grad)"/>' +
      '<path class="zp-v-line" d="' + lineD + '" fill="none" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      cliffDots +
      '<circle class="zp-v-glow" cx="' + lastC.x.toFixed(2) + '" cy="' + lastC.y.toFixed(2) + '" r="5" fill="var(--color-brand,#2dd4bf)" fill-opacity="0.24"/>' +
      '<circle class="zp-v-lastdot" cx="' + lastC.x.toFixed(2) + '" cy="' + lastC.y.toFixed(2) + '" r="2.4" fill="var(--color-brand,#2dd4bf)"/>' +
      '<line id="zp-v-hit-xhair" x1="0" y1="2" x2="0" y2="' + (VIAL_SPARK_H - 2) + '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity="0.7" stroke-dasharray="2 2" stroke-width="1" style="display:none"/>' +
      '<circle id="zp-v-hit-xdot" cx="0" cy="0" r="3" fill="var(--color-brand,#2dd4bf)" stroke="var(--color-popover,#161616)" stroke-width="1.2" style="display:none"/>' +
      '</svg>' +
      '<div class="zp-v-chart-head"><span>' + wbEsc(uiT('vialHitLegendInst')) + '</span><span>' +
      (cum != null ? wbEsc(uiT('vialHitLegendCum') + ' ' + cum.toFixed(1) + '%') : '') + '</span></div>' +
      '</div>';
    return { html: html, coords: coords, defLabel: defLabel };
  }

  /* Session-cumulative hit (ΣcacheRead / Σinput over completed main_turn
   * rows) — the official capacity-card口径 so the two surfaces read as one
   * truth. querySessionTotals already rides the ctx payload (sessionUsage);
   * the speed snapshot needs no extra field. */
  function vialSessionCumHit() {
    var c = ctxData;
    var t = c && c.sessionUsage;
    return (t && t.tokensIn > 0 && t.cacheRead != null)
      ? Math.min(100, Math.max(0, (t.cacheRead / t.tokensIn) * 100))
      : null;
  }

  function vialWireHitSpark(container, spec) {
    if (!spec) return;
    var svg = container.querySelector('#zp-v-hit-svg');
    var info = container.querySelector('#zp-v-hit-info');
    var xh = container.querySelector('#zp-v-hit-xhair');
    var xd = container.querySelector('#zp-v-hit-xdot');
    if (!svg || !info || !xh || !xd) return;
    var coords = spec.coords;
    svg.addEventListener('mousemove', function (e) {
      var rect = svg.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      var scale = Math.min(rect.width / VIAL_SPARK_W, rect.height / VIAL_SPARK_H);
      if (!(scale > 0)) return;
      var offX = (rect.width - VIAL_SPARK_W * scale) * 0.5;
      var svgX = (e.clientX - rect.left - offX) / scale;
      var best = coords[0], bestDist = Math.abs(coords[0].x - svgX);
      for (var i = 1; i < coords.length; i++) {
        var d = Math.abs(coords[i].x - svgX);
        if (d < bestDist) { bestDist = d; best = coords[i]; }
      }
      var bx = best.x.toFixed(2), by = best.y.toFixed(2);
      xh.setAttribute('x1', bx);
      xh.setAttribute('x2', bx);
      xh.style.display = '';
      xd.setAttribute('cx', bx);
      xd.setAttribute('cy', by);
      xd.style.display = '';
      var pt = best.pt;
      var idxStr = pt.idx != null ? ('#' + pt.idx + ' · ') : '';
      info.textContent = idxStr + (pt.hit * 100).toFixed(1) + '%';
    });
    svg.addEventListener('mouseleave', function () {
      xh.style.display = 'none';
      xd.style.display = 'none';
      info.textContent = spec.defLabel;
    });
  }

  /* idle minutes for cold cards: sub-minute shows seconds, else whole minutes */
  function vialFmtIdleMin(idleSec) {
    var s = Number(idleSec);
    if (!isFinite(s) || s <= 0) return '';
    if (s < 60) return s + 's';
    return Math.round(s / 60) + 'm';
  }

  /* token count for cold cards: vialFmtTick has no fractional k, keep 48.2K style */
  function vialFmtRecompute(n) {
    var v = Number(n);
    if (!isFinite(v) || v <= 0) return '';
    if (v >= 1e6) return (Math.round(v / 1e5) / 10) + 'M';
    if (v >= 1000) return (Math.round(v / 100) / 10) + 'K';
    return String(v);
  }

  function vialCacheEvtCardHtml(ev) {
    if (!ev) return '';
    var isSwitch = ev.kind === 'model_switch';
    var isCold = ev.kind === 'cold';
    var cls = isSwitch ? 'zp-vc-cevt ok' : (isCold ? 'zp-vc-cevt warn' : 'zp-vc-cevt');
    var title = isSwitch
      ? uiT('vialEvtSwitch')
      : (isCold ? uiT('vialEvtCold')
        : (ev.kind === 'cleared' ? uiT('vialEvtCleared') : uiT('vialEvtDropped')));
    var fromV = isSwitch ? ev.fromHit : ev.prevHit;
    var toV = isSwitch ? ev.warmHit : ev.curHit;
    var head = title + ' ' + (fromV != null ? fromV : '–') + '→' + (toV != null ? toV : '–') + '%';
    var parts = [];
    if (ev.at != null) {
      try { parts.push(vialEvtTime(ev.at)); } catch (e) { /* clock drift guard */ }
    }
    if (isSwitch) {
      if (ev.model) parts.push(wbEsc(String(ev.model).replace(/^.*\//, '')));
      if (ev.warmHit == null) parts.push(uiT('vialEvtWarming'));
    } else if (isCold) {
      var idle = vialFmtIdleMin(ev.idleSec);
      if (idle) parts.push(uiTF('vialEvtColdIdle', { t: idle }));
      var rec = vialFmtRecompute(ev.recomputeTokens);
      if (rec) parts.push(uiTF('vialEvtColdRecompute', { n: rec }));
      if (ev.warmHit != null) parts.push(uiTF('vialEvtColdWarm', { h: ev.warmHit }));
    } else {
      parts.push(uiT('vialEvtRecoverNext'));
    }
    var right = !isSwitch && !isCold && ev.gapSec != null ? (uiT('vialCacheGapTip') + ev.gapSec + 's') : '';
    var kindAttr = isSwitch ? 'switch' : (isCold ? 'cold' : 'cliff');
    return '<div class="' + cls + '" data-zp-cache-evt="' + kindAttr + '">' +
      '<span class="t">' + wbEsc(head) + '</span>' +
      '<span class="d">' + parts.join(' · ') + '</span>' +
      '<span class="g">' + wbEsc(right) + '</span>' +
    '</div>';
  }

  function vialEvtTime(at) {
    var d = new Date(Number(at));
    if (!isFinite(d.getTime())) return '';
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    return hh + ':' + mm;
  }

  /* Per-cause mini badges after the floor value: ⚠ cliff (red), ⏸ cold with
   * idle time, ⇄ switch (brand). Only events whose curHit matches the floor
   * get one, so the badges explain THIS trough rather than generic history. */
  function vialFloorBadgesHtml(evs) {
    if (!evs || !evs.length) return '';
    var out = '';
    for (var i = evs.length - 1; i >= 0; i--) {
      var ev = evs[i];
      if (!ev) continue;
      var tip = '';
      if (ev.kind === 'cold') {
        tip = uiT('vialEvtCold') + ' · ' + uiTF('vialEvtColdIdle', { t: vialFmtIdleMin(ev.idleSec) });
        out += '<span class="zp-vc-cbadge" title="' + wbEsc(tip) + '">⏸' + wbEsc(vialFmtIdleMin(ev.idleSec)) + '</span>';
      } else if (ev.kind === 'model_switch') {
        tip = uiT('vialEvtSwitch') + ' · ' + uiT('vialEvtColdSwitchCache');
        out += '<span class="zp-vc-cbadge ok" title="' + wbEsc(tip) + '">⇄</span>';
      } else {
        tip = (ev.kind === 'cleared' ? uiT('vialEvtCleared') : uiT('vialEvtDropped')) +
          ' · ' + (ev.prevHit != null ? ev.prevHit : '–') + '→' + (ev.curHit != null ? ev.curHit : '–') + '%';
        out += '<span class="zp-vc-cbadge red" title="' + wbEsc(tip) + '">⚠</span>';
      }
    }
    return out;
  }

  /* Compact one-line rows for the overflow popup (F): colored dot + cause. */
  function vialEvtPopRowHtml(ev) {
    var kind = ev.kind === 'model_switch' ? 'switch' : (ev.kind === 'cold' ? 'cold' : 'cliff');
    var title = ev.kind === 'model_switch'
      ? uiT('vialEvtSwitch')
      : (ev.kind === 'cold' ? uiT('vialEvtCold')
        : (ev.kind === 'cleared' ? uiT('vialEvtCleared') : uiT('vialEvtDropped')));
    var detail;
    if (ev.kind === 'model_switch') {
      detail = (ev.model ? '→ ' + wbEsc(String(ev.model).replace(/^.*\//, '')) + ' · ' : '') +
        (ev.warmHit != null ? uiTF('vialEvtColdWarm', { h: ev.warmHit }) : uiT('vialEvtWarming'));
    } else if (ev.kind === 'cold') {
      detail = uiTF('vialEvtColdIdle', { t: vialFmtIdleMin(ev.idleSec) }) +
        ' · ' + uiTF('vialEvtColdRecompute', { n: vialFmtRecompute(ev.recomputeTokens) }) +
        (ev.warmHit != null ? ' · ' + uiTF('vialEvtColdWarm', { h: ev.warmHit }) : '');
    } else {
      detail = (ev.prevHit != null ? ev.prevHit : '–') + '%→' + (ev.curHit != null ? ev.curHit : '–') + '%' +
        (ev.gapSec != null ? ' · ' + uiT('vialCacheGapTip') + ev.gapSec + 's' : '');
    }
    return '<div class="zp-vc-ovrow"><span class="zp-vc-ovdot ' + kind + '"></span>' +
      '<div style="min-width:0"><b class="t" style="font-weight:600">' + wbEsc(title) + '</b>' +
      '<span class="d">' + detail + '</span></div></div>';
  }

  /* Overflow popup wiring (F): toggle on the count chip, outside-click close.
   * The popup lists the full (already server-capped to 4) event history. */
  function vialWireEvtOverflow(cacheBox) {
    var cnt = cacheBox.querySelector('#zp-v-tab-cnt');
    var pop = cacheBox.querySelector('#zp-v-evt-pop');
    if (!cnt || !pop) return;
    cnt.addEventListener('click', function (e) {
      e.stopPropagation();
      pop.hidden = !pop.hidden;
    });
    cnt.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pop.hidden = !pop.hidden;
      }
    });
    if (!vialEvtOverflowDocWired) {
      document.addEventListener('click', function (e) {
        var open = document.querySelector('#zprism-vial-pop #zp-v-evt-pop:not([hidden])');
        if (open && !open.contains(e.target)) open.hidden = true;
      });
      vialEvtOverflowDocWired = true;
    }
  }

  var vialEvtOverflowDocWired = false;

  /* Cache tab body: event cards first (anomaly cliffs red, model switches
   * green), then the three value rows (cumulative / last / min) and the
   * fixed-axis hit sparkline. Idempotent: refreshes mutate slots only. */
  function renderVialCacheTab(refs) {
    if (!refs || !refs.cacheBox) return;
    vialEnsureCacheTabCss();
    var sp = speedData;
    var hasSpark = !!(sp && Array.isArray(sp.recent));
    var hitPts = hasSpark ? sp.recent.filter(function (p) { return p && typeof p.hit === 'number'; }) : [];
    var cum = vialSessionCumHit();
    var lastHit = hitPts.length > 0 ? hitPts[hitPts.length - 1].hit : null;
    var minHit = null;
    for (var i = 0; i < hitPts.length; i++) {
      if (minHit == null || hitPts[i].hit < minHit) minHit = hitPts[i].hit;
    }
    var evs = (sp && sp.cacheEvents && Array.isArray(sp.cacheEvents.events)) ? sp.cacheEvents.events : [];

    var html = [];
    if (evs.length > 0) {
      for (var e = evs.length - 1; e >= 0 && e >= evs.length - 2; e--) {
        html.push(vialCacheEvtCardHtml(evs[e]));
      }
      /* F-style overflow: a count chip next to the newest card opens the full
       * event list popup (cards stay capped at 2 — history lives in the popup
       * and the sparkline markers). */
      if (evs.length > 2) {
        html.push('<div class="zp-vc-cbadge" id="zp-v-tab-cnt" data-zp-cache-cnt="' + evs.length + '" role="button" tabindex="0">' +
          wbEsc(String(evs.length)) + ' ' + wbEsc(uiT('vialEvtMore')) + '</div>');
      }
    } else if (!sp || hitPts.length === 0) {
      html.push('<div class="zp-vc-nodata">' + uiT('noData') + '</div>');
    } else {
      html.push('<div class="zp-vc-cevt ok" data-zp-cache-evt="clean"><span class="t">' + wbEsc(uiT('vialEvtClean')) + '</span>' +
        '<span class="d">' + wbEsc(uiT('vialEvtCleanSub')) + '</span><span class="g"></span></div>');
    }

    if (hitPts.length > 0) {
      html.push('<div class="zp-vc-trow zp-vc-hitrow"><span>' + uiT('vialHitCum') + '</span><span class="zp-val">' +
        (cum != null ? cum.toFixed(1) + '%' : '—') + '</span></div>');
      html.push('<div class="zp-vc-trow zp-vc-hitrow"><span>' + uiT('vialHitLast') + '</span><span class="zp-val">' +
        (lastHit != null ? (lastHit * 100).toFixed(1) + '%' : '—') + '</span></div>');
      /* floor row with per-cause mini badges (amber cold/switch, red cliff) */
      var floorBadges = vialFloorBadgesHtml(evs);
      html.push('<div class="zp-vc-trow zp-vc-hitrow"><span>' + uiT('vialHitMinRow') + '</span><span class="zp-val' +
        (minHit != null && minHit < 0.5 ? ' bad' : '') + '">' +
        (minHit != null ? (minHit * 100).toFixed(1) + '%' : '—') + floorBadges + '</span></div>');
      var spec = vialHitSparkSpec(sp);
      if (spec) {
        html.push(spec.html);
        vialHitSparkPending = spec;
      }
    }
    /* compaction card (v0.21, review-v3 placement): AFTER the hit sparkline,
     * shown only when this session has a recent (4h) compaction — the calm
     * state renders nothing new vs the pre-v0.21 cache tab. The card reuses
     * 08i's shared event-card renderer; clicking opens the compaction panel.
     * The tab unread dot stays cache-events-only (no sharing). */
    if (typeof cmpRecentCount === 'function' && typeof compactData !== 'undefined' && compactData) {
      var cmpEvs = (Array.isArray(compactData.events) && compactData.events.length)
        ? compactData.events.filter(function (ce) {
            return ce && (ce.running || (ce.at != null && Date.now() - ce.at <= 14400000));
          })
        : [];
      if (cmpEvs.length > 0) {
        html.push('<div data-zp-cmp-card>' + cmpEvtCardHtml(cmpEvs[0]) + '</div>');
        var tot = (typeof cmpRecentCount === 'function') ? cmpRecentCount(compactData) : cmpEvs.length;
        if (tot > 1) {
          html.push('<div class="zp-vc-cevt more" data-zp-cmp-more style="cursor:pointer;justify-content:center;' +
            'text-align:center;display:flex;font-size:10.5px;padding:4px 9px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 50%,transparent);' +
            'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
            'border:1px dashed color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)">' +
            wbEsc(uiTF('cmpMoreLink', { n: tot })) + '</div>');
        }
      }
    }
    refs.cacheBox.innerHTML = html.join('');
    /* overflow popup: only when the count chip rendered (evs.length > 2) */
    var cntEl = refs.cacheBox.querySelector('#zp-v-tab-cnt');
    if (cntEl) {
      var popHtml = '<div id="zp-v-evt-pop" hidden>';
      for (var p = evs.length - 1; p >= 0; p--) popHtml += vialEvtPopRowHtml(evs[p]);
      popHtml += '<div class="zp-vc-ovfoot">' + wbEsc(uiTF('vialEvtPopFoot', { n: evs.length })) + '</div></div>';
      cntEl.insertAdjacentHTML('afterend', popHtml);
      vialWireEvtOverflow(refs.cacheBox);
    }
    if (vialHitSparkPending) {
      vialWireHitSpark(refs.cacheBox, vialHitSparkPending);
      vialHitSparkPending = null;
    }
    var cmpCard = refs.cacheBox.querySelector('[data-zp-cmp-card]');
    if (cmpCard) cmpCard.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof cmpPanelOpen === 'function') cmpPanelOpen();
    });
    var moreEl = refs.cacheBox.querySelector('[data-zp-cmp-more]');
    if (moreEl) moreEl.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof cmpPanelOpen === 'function') cmpPanelOpen();
    });
  }

  var vialHitSparkPending = null; // single-build spec handed to vialWireHitSpark

  /* Cache tab chrome (called from 08b renderVialPop): localized tab label +
   * unread dot whenever any cache event exists (cliff or model switch). */
  function vialSyncCacheTabChrome(r, sp) {
    if (!r) return;
    if (r.tabCache) {
      var lab = uiT('vialTabCache');
      var labSpan = r.tabCache.querySelector('span');
      if (labSpan) labSpan.textContent = lab; else r.tabCache.textContent = lab;
    }
    if (r.tabCacheDot) {
      var hasEvt = !!(sp && sp.cacheEvents && sp.cacheEvents.latest);
      r.tabCacheDot.style.display = hasEvt ? '' : 'none';
    }
  }

  /* Cross-tab entry points. The telemetry-row anomaly badge (r._telRest) and
   * the cache tab red dot both route here; vialOpenCacheTab is the public
   * hook other modules (or tests) may call. */
  function vialOpenCacheTab() {
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop) return;
    if (pop.style.display !== 'block') {
      vialPopOpen();
    }
    var r = pop._zpvc;
    if (!r) return;
    vialSetTab(r, 'cache');
    placeVialPop();
  }
