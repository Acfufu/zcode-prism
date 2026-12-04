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
    '#zprism-vial-pop .zp-vc-hitrow .zp-val.bad{color:var(--color-destructive,#ef4444)}';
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
    if (pts.length < 3) return null;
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
    /* cliff markers: anomaly-detectable drops get a destructive dot */
    var cliffDots = '';
    var evs = (sp.cacheEvents && Array.isArray(sp.cacheEvents.events)) ? sp.cacheEvents.events : [];
    for (var e = 0; e < evs.length; e++) {
      var ev = evs[e];
      if (!ev || ev.kind === 'model_switch') continue;
      for (var n = 0; n < pts.length; n++) {
        if (pts[n].hit * 100 === ev.curHit && (n === 0 || pts[n - 1].hit * 100 === ev.prevHit)) {
          cliffDots += '<circle cx="' + coords[n].x.toFixed(2) + '" cy="' + coords[n].y.toFixed(2) +
            '" r="3" fill="var(--color-destructive,#ef4444)"/>' +
            '<circle cx="' + coords[n].x.toFixed(2) + '" cy="' + coords[n].y.toFixed(2) +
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

  function vialCacheEvtCardHtml(ev) {
    if (!ev) return '';
    var isSwitch = ev.kind === 'model_switch';
    var cls = isSwitch ? 'zp-vc-cevt ok' : 'zp-vc-cevt';
    var title = isSwitch
      ? uiT('vialEvtSwitch')
      : (ev.kind === 'cleared' ? uiT('vialEvtCleared') : uiT('vialEvtDropped'));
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
    } else {
      parts.push(uiT('vialEvtRecoverNext'));
    }
    var right = !isSwitch && ev.gapSec != null ? (uiT('vialCacheGapTip') + ev.gapSec + 's') : '';
    return '<div class="' + cls + '" data-zp-cache-evt="' + (isSwitch ? 'switch' : 'cliff') + '">' +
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
      html.push('<div class="zp-vc-trow zp-vc-hitrow"><span>' + uiT('vialHitMinRow') + '</span><span class="zp-val' +
        (minHit != null && minHit < 0.5 ? ' bad' : '') + '">' +
        (minHit != null ? (minHit * 100).toFixed(1) + '%' : '—') + '</span></div>');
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
    if (vialHitSparkPending) {
      vialWireHitSpark(refs.cacheBox, vialHitSparkPending);
      vialHitSparkPending = null;
    }
    var cmpCard = refs.cacheBox.querySelector('[data-zp-cmp-card]');
    if (cmpCard) cmpCard.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof cmpPanelOpen === 'function') cmpPanelOpen(cmpCard);
    });
    var moreEl = refs.cacheBox.querySelector('[data-zp-cmp-more]');
    if (moreEl) moreEl.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof cmpPanelOpen === 'function') cmpPanelOpen(moreEl);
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
