
  /* ---- TPS dashboard overlay (v0.22, poc C-case) ------------------------
   * Summoned from the HUD lanes header (⤢), a lane click (preselected sid) or
   * the speed row. Full poc layout: 4 stat chips, session lane pool + detail
   * pane (big last-segment tps, meta line, 4 stat cards, recent-segments
   * curve, swarm card). Overlay id #zprism-tps-dash (summoned surface: stays
   * top-tier regardless of the layer switch, like the vial pop). Outside
   * pointerdown closes (never synthetic Escape). All numbers come from
   * d.catalog + speedData; the pane degrades gracefully lane-by-lane. The
   * pool lists the whole snapshot and scrolls inside the detail card's height,
   * so the chips and the list never disagree about how many lanes exist
   * (review 2026-12-06). */

  var TPD_CURVE_W = 380;
  var TPD_CURVE_H = 120;

  /* Hoverable generation-rate curve (same readout idiom as the vial spark in
   * 08b): nearest-segment crosshair + a live value in the card head. Kept on a
   * zero-anchored, labelled axis (unlike the vial's tight min/max) because the
   * pane shows the y scale as text, so the point must stay readable. */
  function tpdCurveHtml(pts) {
    var raw = (Array.isArray(pts) ? pts : []).filter(function (p) {
      return p && typeof p.tps === 'number' && isFinite(p.tps) && p.tps >= 0;
    });
    TPD_STATE.curve = null;
    if (raw.length < 2) return '<div class="zp-tpd-nocurve">—</div>';
    var w = TPD_CURVE_W, h = TPD_CURVE_H;
    var padR = 30, padT = 10, padB = 8;
    var iw = w - padR, ih = h - padT - padB;
    var max = Math.max.apply(null, raw.map(function (p) { return p.tps; }));
    var nice = Math.max(1, Math.ceil(max / 50) * 50);
    var yOf = function (v) { return padT + ih * (1 - v / nice); };
    var coords = raw.map(function (p, i) {
      return { x: (iw * i) / (raw.length - 1), y: yOf(p.tps), pt: p };
    });
    var line = vialBezierPath(coords);
    var botY = padT + ih;
    var area = line + ' L' + coords[coords.length - 1].x.toFixed(2) + ',' + botY.toFixed(2) +
      ' L' + coords[0].x.toFixed(2) + ',' + botY.toFixed(2) + ' Z';
    var avg = raw.reduce(function (a, b) { return a + b.tps; }, 0) / raw.length;
    var last = coords[coords.length - 1];
    var grid = [nice, nice / 2, 0].map(function (v) {
      return '<line x1="0" y1="' + yOf(v).toFixed(1) + '" x2="' + iw + '" y2="' + yOf(v).toFixed(1) + '" stroke="currentColor" stroke-opacity=".08"/>' +
        '<text x="' + (w - 2) + '" y="' + (yOf(v) + 3).toFixed(1) + '" text-anchor="end" font-size="8" fill="currentColor" fill-opacity=".4">' + Math.round(v) + '</text>';
    }).join('');
    TPD_STATE.curve = {
      coords: coords,
      defLabel: uiT('dashCurveSpan') + raw.length + uiT('dashCurveSegs'),
    };
    return '<svg class="zp-tpd-curve" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
      '<rect x="0" y="0" width="' + w + '" height="' + h + '" fill="none" pointer-events="all"/>' +
      '<defs><linearGradient id="zp-tpd-grad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity=".26"/>' +
      '<stop offset="100%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity=".02"/>' +
      '</linearGradient></defs>' + grid +
      '<path d="' + area + '" fill="url(#zp-tpd-grad)"/>' +
      '<line x1="0" y1="' + yOf(avg).toFixed(1) + '" x2="' + iw + '" y2="' + yOf(avg).toFixed(1) + '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity=".5" stroke-dasharray="3 3" stroke-width="1"/>' +
      '<path d="' + line + '" fill="none" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="' + last.x.toFixed(2) + '" cy="' + last.y.toFixed(2) + '" r="5" fill="var(--color-brand,#2dd4bf)" fill-opacity=".24"/>' +
      '<circle cx="' + last.x.toFixed(2) + '" cy="' + last.y.toFixed(2) + '" r="2.4" fill="var(--color-brand,#2dd4bf)"/>' +
      '<line id="zp-tpd-cxhair" x1="0" y1="' + padT + '" x2="0" y2="' + botY + '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity=".7" stroke-dasharray="2 2" stroke-width="1" style="display:none"/>' +
      '<circle id="zp-tpd-cxdot" cx="0" cy="0" r="3" fill="var(--color-brand,#2dd4bf)" stroke="var(--color-popover,#161616)" stroke-width="1.2" style="display:none"/>' +
      '</svg>';
  }

  /* '#35 · 62.4 t/s · 773 tok · 首字 3.8s' — the segment's own numbers. */
  function tpdCurveReadout(pt) {
    var s = (pt.idx != null ? '#' + pt.idx + ' · ' : '') + Number(pt.tps).toFixed(1) + ' t/s';
    if (pt.out != null) s += ' · ' + fmt(pt.out) + ' tok';
    if (pt.ttftMs != null && fmtMs(pt.ttftMs)) s += ' · ' + uiT('ttft') + fmtMs(pt.ttftMs);
    return s;
  }

  function tpdCurveReset() {
    var st = TPD_STATE.curve;
    if (!st || !st.shown) return;
    st.shown.style.display = 'none';
    st.dot.style.display = 'none';
    if (st.info) st.info.textContent = st.defLabel;
  }

  function tpdCurveMove(e) {
    var st = TPD_STATE.curve;
    if (!st) return;
    var svg = e.target && e.target.closest ? e.target.closest('.zp-tpd-curve') : null;
    if (!svg) { tpdCurveReset(); return; }
    if (!st.refs) {
      st.shown = svg.querySelector('#zp-tpd-cxhair');
      st.dot = svg.querySelector('#zp-tpd-cxdot');
      st.info = document.getElementById('zp-tpd-curve-info');
      st.refs = true;
    }
    if (!st.shown || !st.dot) return;
    var rect = svg.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    // the svg keeps its aspect ratio inside the card, so undo the letterboxing
    var scale = Math.min(rect.width / TPD_CURVE_W, rect.height / TPD_CURVE_H);
    if (!(scale > 0)) return;
    var offX = (rect.width - TPD_CURVE_W * scale) * 0.5;
    var svgX = (e.clientX - rect.left - offX) / scale;
    var best = st.coords[0], bestDist = Math.abs(st.coords[0].x - svgX);
    for (var i = 1; i < st.coords.length; i++) {
      var d = Math.abs(st.coords[i].x - svgX);
      if (d < bestDist) { bestDist = d; best = st.coords[i]; }
    }
    var bx = best.x.toFixed(2);
    st.shown.setAttribute('x1', bx);
    st.shown.setAttribute('x2', bx);
    st.shown.style.display = '';
    st.dot.setAttribute('cx', bx);
    st.dot.setAttribute('cy', best.y.toFixed(2));
    st.dot.style.display = '';
    if (st.info) st.info.textContent = tpdCurveReadout(best.pt);
  }

  function tpdChip(label, value, unit, cls, filter) {
    var fl = filter ? ' data-zp-tpd-filter="' + filter + '" data-zp-clickable="1"' : '';
    return '<div class="zp-tpd-chip' + (filter ? ' zp-tpd-chip-fl' : '') + (TPD_STATE.filter && TPD_STATE.filter === filter ? ' on' : '') + '"' + fl + '><div class="zp-tpd-chip-k">' + label + '</div>' +
      '<div class="zp-tpd-chip-n' + (cls ? ' ' + cls : '') + '">' + value +
      (unit ? '<small>' + unit + '</small>' : '') + '</div></div>';
  }

  /* model-bucketed stats (local patch): short bucket label for chips/meta */
  function tpdShortModel(m) {
    var s = String(m || '').split('/').pop().trim() || '(unknown)';
    return s.length > 18 ? s.slice(0, 17) + '…' : s;
  }

  function tpdLaneTps(lane) {
    var sp = lane.speed;
    if (!sp) return null;
    var v = (sp.lastTps != null && isFinite(sp.lastTps)) ? sp.lastTps : sp.sessionAvgTps;
    return (v != null && isFinite(v) && v > 0) ? Number(v).toFixed(1) : null;
  }

  function tpdPoolItemHtml(lane, sel) {
    var tps = tpdLaneTps(lane);
    var spark = '';
    var pts = (lane.speed && Array.isArray(lane.speed.recent)) ? lane.speed.recent.slice(-8) : [];
    if (pts.length >= 2) {
      var vals = pts.map(function (p) { return Number(p.tps) || 0; });
      var max = Math.max.apply(null, vals), min = Math.min.apply(null, vals);
      var span = max - min || 1;
      var w = 56, h = 18;
      var coords = vals.map(function (v, i) {
        return ((w * i) / (vals.length - 1)).toFixed(1) + ',' + (h - 2 - (h - 4) * (v - min) / span).toFixed(1);
      }).join(' ');
      spark = '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
        '<polyline points="' + coords + '" fill="none" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.2" opacity=".7"/>' +
        '</svg>';
    }
    var swarm = lane.subagentCount > 0
      ? ' · <span class="zp-tpd-pool-swarm' + (lane.subagentRunning > 0 ? ' run' : '') + '">⚡' +
        (Math.max(0, Number(lane.subagentRunning) || 0)) + uiT('swarmOf') + lane.subagentCount + '</span>'
      : '';
    var meta = (lane.speed && lane.speed.sampleCount > 0 ? lane.speed.sampleCount + uiT('laneSegsSuffix') : '') + swarm;
    return '<div class="zp-tpd-pool-item' + (sel ? ' sel' : '') + '" data-zp-tpd-pool="' + wbEsc(String(lane.sessionId || '')) + '">' +
      '<div class="zp-tpd-pool-r1"><span class="zp-tpd-pool-dot' + (lane.generating ? ' gen' : '') + '"></span>' +
      '<span class="zp-tpd-pool-name">' + wbEsc(laneShortTitle(lane.title, lane.sessionId)) + '</span></div>' +
      '<div class="zp-tpd-pool-r2"><span class="zp-tpd-pool-path">' + wbEsc(lane.directory ? titleAttrPath(lane.directory) : '') + '</span>' +
      spark + '<span class="zp-tpd-pool-tps">' + (tps || '—') + '<small> tok/s</small></span></div>' +
      '<div class="zp-tpd-pool-r3"><span>' + meta + '</span><span>' + (lane.updated ? fmtMDHM(lane.updated) : '') + '</span></div>' +
      '</div>';
  }

  function fmtMDHM(ts) {
    try {
      var dt = new Date(Number(ts));
      if (isNaN(dt.getTime())) return '';
      return pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()) + ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
    } catch (e) { return ''; }
  }

  function tpdSwarmCard(lane) {
    if (!(lane.subagentCount > 0)) return '';
    var agents = (laneActive(lane) && speedData && Array.isArray(speedData.subagents)) ? speedData.subagents : [];
    var head = uiT('dashSwarmLab') + ' · ' + lane.subagentCount +
      (lane.subagentRunning > 0 ? '（' + (Math.max(0, Number(lane.subagentRunning) || 0)) + uiT('dashSwarmRunSuffix') + '）' : '');
    var rows;
    if (agents.length) {
      rows = agents.slice(0, LANE_DRAWER_MAX).map(function (a) {
        var tps = (a.avgTps != null && isFinite(a.avgTps)) ? Number(a.avgTps).toFixed(1) : '—';
        var ctx = (a.ctx && a.ctx.usedPct != null && isFinite(a.ctx.usedPct)) ? Math.round(a.ctx.usedPct) + '%' : '—';
        return '<div class="zp-lane-swrow' + (a.running ? ' run' : '') + '">' +
          '<span class="zp-lane-swdot"></span>' +
          '<span class="zp-lane-swname">' + wbEsc(subAgentShort(a.agent)) + '</span>' +
          '<span class="zp-lane-swtok">' + wbEsc(fmt(a.tokens)) + '</span>' +
          '<span class="zp-lane-swctx">ctx ' + wbEsc(ctx) + '</span>' +
          '<span class="zp-lane-swtps">' + wbEsc(tps) + '<small> t/s</small></span></div>';
      }).join('');
      if (agents.length > LANE_DRAWER_MAX) {
        rows += '<div class="zp-lane-draw-more">+' + (agents.length - LANE_DRAWER_MAX) + ' · 08d</div>';
      }
    } else {
      rows = '<div class="zp-lane-draw-more">' + fmt(lane.subagentTokens) + ' tok</div>';
    }
    return '<div class="zp-tpd-card zp-tpd-swarm"><div class="zp-tpd-card-k"><span>' + head + '</span></div>' + rows + '</div>';
  }

  function tpdDetailHtml(lane) {
    var sp = lane.speed;
    var tps = tpdLaneTps(lane);
    var big = '<div class="zp-tpd-big"><span class="zp-tpd-big-n">≈' + (tps || '—') + '</span>' +
      '<span class="zp-tpd-big-u">' + uiT('dashBigSuffix') + '</span></div>';
    if (!sp) {
      // lane beyond the per-segment speed window: folded swarm tokens still
      // tell the story (per-agent rows need the focused-session snapshot)
      var hasSwarm = lane.subagentCount > 0;
      var meta0 = (hasSwarm || lane.subagentTokens > 0)
        ? fmt(lane.subagentTokens) + ' tok'
        : '—';
      if (hasSwarm) {
        meta0 += ' · ' + uiT('dashSwarmLab').replace(/ ·.*$/, '') + ' ' +
          (Math.max(0, Number(lane.subagentRunning) || 0)) + uiT('swarmOf') + lane.subagentCount;
      }
      return big + '<div class="zp-tpd-meta">' + meta0 + '</div>' + tpdSwarmCard(lane);
    }
    var meta = [];
    // model-bucketed stats (local patch): with >1 model in the session the
    // blended sessionAvgTps/peakTps describe nothing — the avg/peak chips and
    // the 峰值 meta read the CURRENT model's own bucket, older models collapse
    // into a side summary on the meta line (weighted avg per model_id)
    var tpdBuckets = (sp.byModel && sp.byModel.length > 1) ? sp.byModel : null;
    var tpdCur = null;
    if (tpdBuckets) {
      for (var tbi = 0; tbi < tpdBuckets.length; tbi++) {
        if (tpdBuckets[tbi].model === sp.lastModel) { tpdCur = tpdBuckets[tbi]; break; }
      }
      if (!tpdCur) tpdCur = tpdBuckets[0];
    }
    var tpdAvg = tpdCur ? tpdCur.avgTps : sp.sessionAvgTps;
    var tpdPeak = tpdCur ? tpdCur.peakTps : sp.peakTps;
    var tpdTag = tpdCur ? '·' + wbEsc(tpdShortModel(tpdCur.model)) : '';
    if (sp.lastTtftMs != null && fmtMs(sp.lastTtftMs)) meta.push('<span title="' + wbEsc(uiT('metricTtftTip')) + '">' + uiT('ttft') + '<b>' + fmtMs(sp.lastTtftMs) + '</b></span>');
    if (tpdPeak != null && isFinite(tpdPeak)) meta.push('<span title="' + wbEsc(uiT('metricScopeTip')) + '">' + uiT('dashMetaPeak') + '<b>' + Number(tpdPeak).toFixed(1) + '</b></span>');
    meta.push('<b>' + sp.sampleCount + '</b>' + uiT('laneSegsSuffix'));
    if (tpdBuckets) {
      var tpdOthers = [];
      for (var tbj = 0; tbj < tpdBuckets.length; tbj++) {
        if (tpdBuckets[tbj] === tpdCur || tpdBuckets[tbj].avgTps == null) continue;
        tpdOthers.push(wbEsc(tpdShortModel(tpdBuckets[tbj].model)) + ' <b>' + Number(tpdBuckets[tbj].avgTps).toFixed(1) + '</b>');
      }
      if (tpdOthers.length) meta.push('<span title="' + wbEsc(uiT('metricScopeTip')) + '">' + tpdOthers.join(' · ') + '</span>');
    }
    var cum = lane.subagentCount > 0
      ? uiT('dashMetaSwarm') + fmt(lane.subagentTokens)
      : '';
    // the two session chips read whole-session accounting (mainOutTokens /
    // mainReqCount), not the speed-sample subset the 段 counter uses: a turn
    // too short to sample still really produced its tokens (review 2026-12-06)
    var stat4 =
      tpdChip(uiT('dashCardAvg') + tpdTag, tpdAvg != null ? Number(tpdAvg).toFixed(1) : '—', '') +
      tpdChip(uiT('dashCardPeak') + tpdTag, tpdPeak != null ? Number(tpdPeak).toFixed(1) : '—', '') +
      tpdChip(uiT('dashCardCum'), fmt(sp.mainOutTokens || 0), ' tok') +
      tpdChip(uiT('dashCardReqs'), String(sp.mainReqCount || 0), uiT('reqUnit'));
    return big +
      '<div class="zp-tpd-meta">' + meta.join(' · ') + cum + '</div>' +
      '<div class="zp-tpd-stat4">' + stat4 + '</div>' +
      '<div class="zp-tpd-card"><div class="zp-tpd-card-k"><span>' + uiT('dashCurveLab') + '</span>' +
      '<span id="zp-tpd-curve-info" title="' + wbEsc(uiT('metricScopeTip')) + '">' + uiT('dashCurveSpan') + (sp.recent ? sp.recent.length : 0) + uiT('dashCurveSegs') + '</span></div>' +
      tpdCurveHtml(sp.recent) + '</div>' +
      tpdSwarmCard(lane);
  }

  function tpdChipsHtml(catalog) {
    var sessions = catalog && Array.isArray(catalog.sessions) ? catalog.sessions : [];
    var gen = 0, active = 0, totalOut = 0;
    var now = Date.now();
    for (var i = 0; i < sessions.length; i++) {
      var s = sessions[i];
      if (s.generating) gen++;
      if (s.updated && now - Number(s.updated) < 10 * 60 * 1000) active++;
      var spj = s.speed;
      // whole-session output, not the last-14-segments window the curve shows
      if (spj) totalOut += Number(spj.mainOutTokens) || 0;
    }
    // the three count chips are the pool filter itself (review 2026-12-06);
    // a trailing '+' marks that the snapshot hit the data-layer cap, so the
    // chip never reads as an exact count the list cannot show
    var n24 = String(sessions.length) + (catalog && catalog.truncated ? '+' : '');
    return tpdChip(uiT('dashChip24h'), n24, uiT('subUnitCount'), 'fl', 'all') +
      tpdChip(uiT('dashChipGen'), String(gen), uiT('subUnitCount'), 'g fl', 'gen') +
      tpdChip(uiT('dashChipActive'), String(active), uiT('subUnitCount'), 'fl', 'active') +
      tpdChip(uiT('dashChipCum'), fmt(totalOut), ' tok', 'a');
  }

  function tpdFilterLanes(sessions) {
    var now = Date.now();
    if (TPD_STATE.filter === 'gen') {
      return sessions.filter(function (s) { return s.generating; });
    }
    if (TPD_STATE.filter === 'active') {
      return sessions.filter(function (s) { return s.updated && now - Number(s.updated) < 10 * 60 * 1000; });
    }
    return sessions;
  }

  var TPD_STATE = { sel: null, filter: 'all' };

  function tpdRender() {
    var root = document.getElementById('zprism-tps-dash');
    if (!root) return;
    var d = __zpApi && __zpApi.data;
    var catalog = d && d.catalog;
    var sessions = (catalog && Array.isArray(catalog.sessions)) ? catalog.sessions : [];
    if (!sessions.length) {
      root.innerHTML = '<div class="zp-tpd-head"><span class="zp-tpd-title">' + uiT('dashTitle') + '</span>' +
        '<span class="zp-tpd-close" id="zp-tpd-close" data-zp-clickable="1">✕</span></div>' +
        '<div class="zp-tpd-empty">' + uiT('hudLanesEmpty') + '</div>';
      return;
    }
    var pool = tpdFilterLanes(sessions);
    if (!pool.some(function (s) { return s.sessionId === TPD_STATE.sel; })) {
      var cur = pool.filter(function (s) { return laneActive(s); });
      TPD_STATE.sel = (cur[0] || pool[0] || sessions[0]).sessionId;
    }
    // detail always renders a real lane even when the current filter empties
    // the pool (e.g. 生成中 tab with everything idle): keep the last selection
    var sel = sessions.filter(function (s) { return s.sessionId === TPD_STATE.sel; })[0] || sessions[0];
    var poolLab = TPD_STATE.filter === 'gen' ? uiT('dashChipGen')
      : TPD_STATE.filter === 'active' ? uiT('dashChipActive') : uiT('dashChip24h');
    root.innerHTML =
      '<div class="zp-tpd-head"><span class="zp-tpd-title">' + uiT('dashTitle') + '</span>' +
      '<span class="zp-tpd-live"><i></i>' + uiT('dashLive') + '</span>' +
      '<span class="zp-tpd-close" id="zp-tpd-close" data-zp-clickable="1">✕</span></div>' +
      '<div class="zp-tpd-chips">' + tpdChipsHtml(catalog) + '</div>' +
      '<div class="zp-tpd-grid">' +
      // the poolcell carries no height of its own, so the grid row is the
      // detail card's height and the pool list scrolls inside it
      '<div class="zp-tpd-poolcell"><div class="zp-tpd-pool">' +
      '<div class="zp-tpd-pool-lab">' + poolLab + ' · ' + pool.length + '</div>' +
      '<div class="zp-tpd-pool-list">' +
      (pool.length
        ? pool.map(function (s) { return tpdPoolItemHtml(s, s.sessionId === TPD_STATE.sel); }).join('')
        : '<div class="zp-tpd-pool-empty">' + uiT('dashPoolEmpty') + '</div>') +
      '</div></div></div>' +
      '<div class="zp-tpd-detail">' +
      '<div class="zp-tpd-dhead"><span class="zp-tpd-dname">' + wbEsc(laneShortTitle(sel.title, sel.sessionId)) + '</span>' +
      '<span class="zp-tpd-badge' + (sel.generating ? ' gen' : '') + '">' + (sel.generating ? uiT('dashChipGen') : '—') + '</span>' +
      '<span class="zp-tpd-dpath">' + wbEsc(sel.directory ? titleAttrPath(sel.directory) : '') + '</span></div>' +
      tpdDetailHtml(sel) +
      '</div>' +
      '</div>';
  }

  function tpsDashOpen(sid) {
    var root = document.getElementById('zprism-tps-dash');
    if (!root) return;
    if (sid) TPD_STATE.sel = sid;
    tpdRender();
    zpFloatRaise(root);   // v0.21.3: raise above any same-tier floater created after the last open
    root.classList.add('open');
    if (typeof vialSchedulePlace === 'function') vialSchedulePlace();
  }

  function tpsDashClose() {
    var root = document.getElementById('zprism-tps-dash');
    if (root) root.classList.remove('open');
  }

  function tpsDashEnsure() {
    var st = document.getElementById('zprism-tpd-style');
    if (!st) {
      st = document.createElement('style');
      st.id = 'zprism-tpd-style';
      st.textContent =
        '#zprism-tps-dash{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;' +
        'width:640px;max-width:calc(100vw - 24px);max-height:calc(100vh - 60px);overflow-y:auto;' +
        'left:50%;top:50%;transform:translate(-50%,-50%);padding:14px 16px;border-radius:14px;' +
        'color:var(--color-foreground,#e5e5e5);' +
        'background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 96%,transparent);' +
        'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 28%,transparent);' +
        'box-shadow:var(--zp-tip-shadow,0 18px 60px rgba(0,0,0,.55));backdrop-filter:blur(10px);' +
        'font:11px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;' +
        'user-select:none;-webkit-user-select:none}' +
        '#zprism-tps-dash.open{display:block}' +
        '#zprism-tps-dash .zp-tpd-head{display:flex;align-items:center;gap:10px;margin-bottom:10px}' +
        '#zprism-tps-dash .zp-tpd-title{font-size:13px;font-weight:800;letter-spacing:.02em}' +
        '#zprism-tps-dash .zp-tpd-live{display:inline-flex;align-items:center;gap:5px;font-size:10px;' +
        'color:var(--color-success,#22c55e)}' +
        '#zprism-tps-dash .zp-tpd-live i{width:6px;height:6px;border-radius:50%;background:var(--color-success,#22c55e)}' +
        '#zprism-tps-dash .zp-tpd-close{margin-left:auto;opacity:.55;cursor:pointer;padding:0 4px;font-size:13px}' +
        '#zprism-tps-dash .zp-tpd-close:hover{opacity:.95}' +
        '#zprism-tps-dash .zp-tpd-empty{opacity:.6;padding:24px 0;text-align:center}' +
        '#zprism-tps-dash .zp-tpd-chips{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:12px}' +
        '#zprism-tps-dash .zp-tpd-chip{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
        'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);border-radius:10px;padding:7px 11px}' +
        '#zprism-tps-dash .zp-tpd-chip-fl{cursor:pointer}' +
        '#zprism-tps-dash .zp-tpd-chip-fl:hover{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent)}' +
        '#zprism-tps-dash .zp-tpd-chip-fl.on{border-color:var(--color-brand,#2dd4bf);' +
        'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent)}' +
        '#zprism-tps-dash .zp-tpd-pool-empty{opacity:.5;text-align:center;padding:18px 0;font-size:10px}' +
        '#zprism-tps-dash .zp-tpd-chip-k{font-size:9.5px;opacity:.6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}' +
        '#zprism-tps-dash .zp-tpd-chip-n{font-size:16px;font-weight:800;margin-top:1px;font-variant-numeric:tabular-nums}' +
        '#zprism-tps-dash .zp-tpd-chip-n small{font-size:9px;opacity:.55;font-weight:400;margin-left:2px}' +
        '#zprism-tps-dash .zp-tpd-chip-n.g{color:var(--color-success,#22c55e)}' +
        '#zprism-tps-dash .zp-tpd-chip-n.a{color:var(--color-warning-toast,#e2b34b)}' +
        '#zprism-tps-dash .zp-tpd-grid{display:grid;grid-template-columns:216px minmax(0,1fr);gap:10px;align-items:stretch}' +
        '#zprism-tps-dash .zp-tpd-poolcell{min-width:0}' +
        /* two columns: the poolcell keeps no height of its own, so the row is
         * the detail card's height and the pool fills it (an in-flow pool would
         * push the row taller with its own max-content). One column: the pool
         * returns to normal flow under a fixed ceiling. */
        '@media (min-width:661px){#zprism-tps-dash .zp-tpd-poolcell{position:relative}' +
        '#zprism-tps-dash .zp-tpd-pool{position:absolute;inset:0}}' +
        '@media (max-width:660px){#zprism-tps-dash .zp-tpd-grid{grid-template-columns:minmax(0,1fr);align-items:start}' +
        '#zprism-tps-dash .zp-tpd-pool{max-height:300px}}' +
        '#zprism-tps-dash .zp-tpd-pool{display:flex;flex-direction:column;overflow:hidden;min-height:0;' +
        'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 3%,transparent);' +
        'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);border-radius:12px;padding:9px}' +
        '#zprism-tps-dash .zp-tpd-pool-lab{font-size:9.5px;opacity:.55;letter-spacing:.08em;margin-bottom:7px;flex:none}' +
        '#zprism-tps-dash .zp-tpd-pool-list{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding-right:2px}' +
        '#zprism-tps-dash .zp-tpd-pool-list::-webkit-scrollbar{width:4px}' +
        '#zprism-tps-dash .zp-tpd-pool-list::-webkit-scrollbar-thumb{border-radius:99px;' +
        'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 18%,transparent)}' +
        '#zprism-tps-dash .zp-tpd-pool-item{border-radius:9px;padding:7px 8px;cursor:pointer;' +
        'border-left:2px solid transparent}' +
        '#zprism-tps-dash .zp-tpd-pool-item:hover{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 7%,transparent)}' +
        '#zprism-tps-dash .zp-tpd-pool-item.sel{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 11%,transparent);' +
        'border-left-color:var(--color-brand,#2dd4bf)}' +
        '#zprism-tps-dash .zp-tpd-pool-r1{display:flex;align-items:center;gap:6px}' +
        '#zprism-tps-dash .zp-tpd-pool-name{font-weight:700;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}' +
        '#zprism-tps-dash .zp-tpd-pool-dot{width:6px;height:6px;border-radius:50%;' +
        'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent);flex:none}' +
        '#zprism-tps-dash .zp-tpd-pool-dot.gen{background:var(--color-success,#22c55e)}' +
        '#zprism-tps-dash .zp-tpd-pool-r2{display:flex;align-items:center;gap:7px;margin-top:3px}' +
        '#zprism-tps-dash .zp-tpd-pool-path{opacity:.45;font-size:9px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}' +
        '#zprism-tps-dash .zp-tpd-pool-tps{font-weight:800;font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}' +
        '#zprism-tps-dash .zp-tpd-pool-tps small{font-size:8.5px;opacity:.55;font-weight:400}' +
        '#zprism-tps-dash .zp-tpd-pool-r3{display:flex;justify-content:space-between;opacity:.4;font-size:9px;margin-top:3px;gap:8px}' +
        '#zprism-tps-dash .zp-tpd-pool-swarm.run{color:var(--color-success,#22c55e)}' +
        '#zprism-tps-dash .zp-tpd-detail{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 3%,transparent);' +
        'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);border-radius:12px;padding:12px 14px;min-width:0}' +
        '#zprism-tps-dash .zp-tpd-dhead{display:flex;align-items:center;gap:8px;flex-wrap:wrap}' +
        '#zprism-tps-dash .zp-tpd-dname{font-size:14px;font-weight:800}' +
        '#zprism-tps-dash .zp-tpd-badge{font-size:9px;border-radius:999px;padding:1px 8px;opacity:.6;' +
        'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent)}' +
        '#zprism-tps-dash .zp-tpd-badge.gen{color:var(--color-sidebar,#0a0a0a);background:var(--color-success,#22c55e);opacity:1;font-weight:700}' +
        '#zprism-tps-dash .zp-tpd-dpath{margin-left:auto;opacity:.45;font-size:10px}' +
        '#zprism-tps-dash .zp-tpd-big{display:flex;align-items:baseline;gap:8px;margin:9px 0 2px}' +
        '#zprism-tps-dash .zp-tpd-big-n{font-size:30px;font-weight:800;letter-spacing:-.02em;' +
        'color:var(--color-brand,#2dd4bf);font-variant-numeric:tabular-nums}' +
        '#zprism-tps-dash .zp-tpd-big-u{opacity:.55;font-size:10px}' +
        '#zprism-tps-dash .zp-tpd-meta{opacity:.65;font-size:10px;margin-bottom:9px}' +
        '#zprism-tps-dash .zp-tpd-meta b{font-weight:600;color:var(--color-foreground,#e5e5e5)}' +
        '#zprism-tps-dash .zp-tpd-stat4{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;margin-bottom:10px}' +
        '#zprism-tps-dash .zp-tpd-card{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
        'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);border-radius:10px;padding:9px 11px}' +
        '#zprism-tps-dash .zp-tpd-card-k{display:flex;justify-content:space-between;gap:10px;font-size:9.5px;opacity:.6;margin-bottom:6px}' +
        /* hover readout lives in the curve card head: keep it from reflowing
         * the label as the numbers change under the pointer */
        '#zprism-tps-dash .zp-tpd-card-k>span:last-child{font-variant-numeric:tabular-nums;white-space:nowrap;' +
        'overflow:hidden;text-overflow:ellipsis;opacity:1}' +
        '#zprism-tps-dash .zp-tpd-curve{cursor:crosshair}' +
        '#zprism-tps-dash .zp-tpd-nocurve{opacity:.4;text-align:center;padding:14px 0}' +
        '#zprism-tps-dash .zp-tpd-swarm{margin-top:8px}' +
        '#zprism-tps-dash svg{display:block;max-width:100%}' +
        /* drawer rows shared with the HUD lanes (08l) */
        '#zprism-tps-dash .zp-lane-swrow{display:flex;align-items:center;gap:7px;padding:2.5px 0;font-size:10px}' +
        '#zprism-tps-dash .zp-lane-swdot{width:5px;height:5px;border-radius:50%;' +
        'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent);flex:none}' +
        '#zprism-tps-dash .zp-lane-swrow.run .zp-lane-swdot{background:var(--color-success,#22c55e)}' +
        '#zprism-tps-dash .zp-lane-swname{font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}' +
        '#zprism-tps-dash .zp-lane-swtok{opacity:.55}' +
        '#zprism-tps-dash .zp-lane-swctx{opacity:.4;font-size:9px}' +
        '#zprism-tps-dash .zp-lane-swtps{margin-left:auto;font-weight:700;font-variant-numeric:tabular-nums}' +
        '#zprism-tps-dash .zp-lane-swtps small{font-size:8.5px;opacity:.55;font-weight:400}' +
        '#zprism-tps-dash .zp-lane-draw-more{opacity:.4;font-size:9px;padding:2px 0}' +
        '@media (max-width:440px){#zprism-tps-dash{width:calc(100vw - 20px);padding:11px 12px}}';
      document.documentElement.appendChild(st);
    }
    var root = document.getElementById('zprism-tps-dash');
    if (!root) {
      root = document.createElement('div');
      root.id = 'zprism-tps-dash';
      document.documentElement.appendChild(root);
    }
    if (!TPD_STATE.wired) {
      TPD_STATE.wired = true;
      zpAddListener(document, 'pointerdown', function (e) {
        var el = document.getElementById('zprism-tps-dash');
        if (!el || !el.classList.contains('open')) return;
        if (el.contains(e.target)) return;
        // HUD lane clicks open the dash — do not let the same click close it
        if (e.target && e.target.closest && e.target.closest('#zp-lanes')) return;
        tpsDashClose();
      }, true);
      zpAddListener(document, 'click', function (e) {
        if (zpStale()) return;
        var el = document.getElementById('zprism-tps-dash');
        if (!el || !el.classList.contains('open')) return;
        var fl = e.target && e.target.closest ? e.target.closest('[data-zp-tpd-filter]') : null;
        if (fl) {
          var next = fl.getAttribute('data-zp-tpd-filter');
          TPD_STATE.filter = (next === 'gen' || next === 'active') ? next : 'all';
          tpdRender();
          return;
        }
        var pool = e.target && e.target.closest ? e.target.closest('[data-zp-tpd-pool]') : null;
        if (pool) {
          TPD_STATE.sel = pool.getAttribute('data-zp-tpd-pool');
          tpdRender();
          return;
        }
        if (e.target && e.target.closest && e.target.closest('#zp-tpd-close')) {
          tpsDashClose();
        }
      });
      zpAddListener(root, 'pointermove', function (e) {
        if (zpStale()) return;
        tpdCurveMove(e);
      });
      zpAddListener(root, 'pointerleave', function () {
        if (zpStale()) return;
        tpdCurveReset();
      });
      zpAddDisposer(function () { TPD_STATE.wired = false; });
    }
    return root;
  }
