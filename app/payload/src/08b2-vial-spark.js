  /* ---- 08b2 · vial-pop sparkline helpers --------------------------------
   * Split from 08b-vial-pop.js (1200-line ratchet). Pure helpers only:
   * vialClampY / vialBezierPath / vialSparkSpec / vialWireSpark, plus the
   * VIAL_SPARK_* geometry constants shared with 08h-cache-tab.js.
   * Single-IIFE scope: MODULES join order keeps these before their users. */
  var VIAL_SPARK_W = 240, VIAL_SPARK_H = 48;
  /* ---- sparkline helpers (moved from 08-vial.js) ----------------------- */

  function vialClampY(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function vialBezierPath(coords) {
    /* 2 points: emit a true straight segment. The generic Catmull-Rom path
     * below clamps p0/p3 to the endpoints themselves, which bends the control
     * points off the chord — a fresh session's two-sample trend rendered as an
     * unwarranted S-curve. */
    if (coords.length === 2) {
      return 'M' + coords[0].x.toFixed(2) + ',' + coords[0].y.toFixed(2) +
        ' L' + coords[1].x.toFixed(2) + ',' + coords[1].y.toFixed(2);
    }
    var d = 'M' + coords[0].x.toFixed(2) + ',' + coords[0].y.toFixed(2);
    for (var i = 0; i < coords.length - 1; i++) {
      var p0 = coords[Math.max(0, i - 1)];
      var p1 = coords[i];
      var p2 = coords[i + 1];
      var p3 = coords[Math.min(coords.length - 1, i + 2)];
      var minY = Math.min(p1.y, p2.y), maxY = Math.max(p1.y, p2.y);
      var cp1x = p1.x + (p2.x - p0.x) / 6;
      var cp1y = vialClampY(p1.y + (p2.y - p0.y) / 6, minY, maxY);
      var cp2x = p2.x - (p3.x - p1.x) / 6;
      var cp2y = vialClampY(p2.y - (p3.y - p1.y) / 6, minY, maxY);
      d += ' C' + cp1x.toFixed(2) + ',' + cp1y.toFixed(2) + ' ' +
        cp2x.toFixed(2) + ',' + cp2y.toFixed(2) + ' ' +
        p2.x.toFixed(2) + ',' + p2.y.toFixed(2);
    }
    return d;
  }

  function vialSparkSpec(sp) {
    var raw = sp && Array.isArray(sp.recent) ? sp.recent : [];
    var pts = [];
    for (var i = 0; i < raw.length; i++) {
      var r = raw[i];
      if (r && typeof r.tps === 'number' && isFinite(r.tps) && r.tps >= 0) pts.push(r);
    }
    /* 2 points draw a degenerate straight segment (new sessions/VMs accrue
     * valid samples slowly — the first rejected sub-200ms turn leaves the
     * trend tab permanently blank at >=3); a single point still has no
     * direction to draw, so the empty state stays for length < 2. */
    if (pts.length < 2) return null;
    var padX = 6, padTop = 6, padBot = 6;
    var minV = pts[0].tps, maxV = pts[0].tps;
    for (var j = 1; j < pts.length; j++) {
      if (pts[j].tps < minV) minV = pts[j].tps;
      if (pts[j].tps > maxV) maxV = pts[j].tps;
    }
    var padV = Math.max(2, (maxV - minV) * 0.18);
    var lo = Math.max(0, minV - padV);
    var hi = maxV + padV;
    var coords = [];
    for (var k = 0; k < pts.length; k++) {
      var cx = padX + (k / (pts.length - 1)) * (VIAL_SPARK_W - 2 * padX);
      var cy = padTop + (1 - (pts[k].tps - lo) / (hi - lo)) * (VIAL_SPARK_H - padTop - padBot);
      coords.push({ x: cx, y: cy, pt: pts[k] });
    }
    var lineD = vialBezierPath(coords);
    var botY = (VIAL_SPARK_H - padBot).toFixed(2);
    var areaD = lineD + ' L' + coords[coords.length - 1].x.toFixed(2) + ',' + botY +
      ' L' + coords[0].x.toFixed(2) + ',' + botY + ' Z';
    var avgLine = '';
    if (typeof sp.sessionAvgTps === 'number' && isFinite(sp.sessionAvgTps) && sp.sessionAvgTps > 0) {
      var ay = vialClampY(padTop + (1 - (sp.sessionAvgTps - lo) / (hi - lo)) * (VIAL_SPARK_H - padTop - padBot), padTop, VIAL_SPARK_H - padBot);
      avgLine = '<line id="zp-v-avg-line" x1="' + padX + '" y1="' + ay.toFixed(2) + '" x2="' + (VIAL_SPARK_W - padX) + '" y2="' + ay.toFixed(2) + '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity="0.55" stroke-dasharray="3 3" stroke-width="1"/>';
    }
    var lastC = coords[coords.length - 1];
    var defLabel = uiT('vialSparkTurnsPrefix') + pts.length + uiT('vialSparkTurnsSuffix');
    var rightLabel = (sp.peakTps != null && fmtTps(sp.peakTps))
      ? ('peak ' + fmtTps(sp.peakTps))
      : (minV.toFixed(0) + '–' + maxV.toFixed(0) + ' t/s');
    var html = '<div class="zp-v-chart" id="zp-v-chart">' +
      '<div class="zp-v-chart-head"><span id="zp-v-spark-info" title="' + wbEsc(uiT('metricScopeTip')) + '">' + wbEsc(defLabel) + '</span><span>' + wbEsc(rightLabel) + '</span></div>' +
      '<svg class="zp-v-spark" id="zp-v-spark-svg" viewBox="0 0 ' + VIAL_SPARK_W + ' ' + VIAL_SPARK_H + '" preserveAspectRatio="xMidYMid meet">' +
      '<defs><linearGradient id="zp-v-grad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity="0.28"/>' +
      '<stop offset="100%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity="0.02"/>' +
      '</linearGradient></defs>' +
      avgLine +
      '<path class="zp-v-area" d="' + areaD + '" fill="url(#zp-v-grad)"/>' +
      '<path class="zp-v-line" d="' + lineD + '" fill="none" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle class="zp-v-glow" cx="' + lastC.x.toFixed(2) + '" cy="' + lastC.y.toFixed(2) + '" r="5" fill="var(--color-brand,#2dd4bf)" fill-opacity="0.24"/>' +
      '<circle class="zp-v-lastdot" cx="' + lastC.x.toFixed(2) + '" cy="' + lastC.y.toFixed(2) + '" r="2.4" fill="var(--color-brand,#2dd4bf)"/>' +
      '<line id="zp-v-xhair" x1="0" y1="2" x2="0" y2="' + (VIAL_SPARK_H - 2) + '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity="0.7" stroke-dasharray="2 2" stroke-width="1" style="display:none"/>' +
      '<circle id="zp-v-xdot" cx="0" cy="0" r="3" fill="var(--color-brand,#2dd4bf)" stroke="var(--color-popover,#161616)" stroke-width="1.2" style="display:none"/>' +
      '</svg></div>';
    return { html: html, coords: coords, defLabel: defLabel };
  }

  function vialWireSpark(container, spec) {
    if (!spec) return;
    var svg = container.querySelector('#zp-v-spark-svg');
    var info = container.querySelector('#zp-v-spark-info');
    var xh = container.querySelector('#zp-v-xhair');
    var xd = container.querySelector('#zp-v-xdot');
    if (!svg || !info || !xh || !xd) return;
    var coords = spec.coords;
    svg.addEventListener('mousemove', function (e) {
      var rect = svg.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      // xMidYMid meet coordinate correction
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
      var ttftStr = pt.ttftMs != null && fmtMs(pt.ttftMs) ? (' · ' + uiT('ttft') + fmtMs(pt.ttftMs)) : '';
      info.textContent = idxStr + Number(pt.tps).toFixed(1) + ' t/s' + ttftStr;
    });
    svg.addEventListener('mouseleave', function () {
      xh.style.display = 'none';
      xd.style.display = 'none';
      info.textContent = spec.defLabel;
    });
  }
