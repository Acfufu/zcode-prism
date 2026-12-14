
  /* ---- HUD session lanes (v0.22, C-case from poc/hud-tps-upgrade-preview)
   * Two swimlanes under the TODAY block: one per recent main conversation
   * (title / model-free path / last-segment tps / seg count / sparkline), the
   * focused one first. Subagent swarms never get their own lane (one task can
   * spawn a dozen child sessions) — they ride the parent lane as a compact
   * `run/total swarm` pill (3/5 semantics: running/total) that expands an
   * inline drawer with the per-agent rows. Deep details stay in the TPS
   * dashboard (08m) and the 08d subagent card; both consume the same
   * speed.subagents snapshot. Data source: d.catalog from the daemon push
   * (fetchSessionCatalog: watermark-cached read-only GROUP BY). Everything
   * degrades to "no lanes" on absence — the module never throws. */

  var LANES_SHOW = 2;       // visible lanes in the HUD body
  var LANE_SPARK_W = 54;    // sparkline svg width, px
  var LANE_SPARK_H = 16;
  var LANE_TITLE_MAX = 40;  // DOM-size guard only; CSS ellipsis does the trimming
  var LANE_DRAWER_MAX = 5;  // per-agent rows before "see the subagent card"

  function laneSparkSvg(pts) {
    if (!Array.isArray(pts) || pts.length < 2) return '';
    var vals = pts.map(function (p) { return Number(p.tps) || 0; });
    var max = Math.max.apply(null, vals);
    var min = Math.min.apply(null, vals);
    var span = max - min || 1;
    var w = LANE_SPARK_W, h = LANE_SPARK_H;
    var coords = vals.map(function (v, i) {
      return ((w * i) / (vals.length - 1)).toFixed(1) + ',' +
        (h - 2 - (h - 4) * (v - min) / span).toFixed(1);
    }).join(' ');
    return '<svg class="zp-lane-spark" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
      '<polyline points="' + coords + '" fill="none" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.2" opacity=".78"/>' +
      '</svg>';
  }

  function laneShortTitle(title, sid) {
    var t = String(title || '').trim();
    if (!t || t === '—') return sid ? sid.slice(5, 13) : '—';
    // only a DOM-size guard now: the fixed-width panel lets CSS ellipsis do the
    // visual truncation, so a real conversation name reaches the row intact
    return t.length > LANE_TITLE_MAX ? t.slice(0, LANE_TITLE_MAX - 1) + '…' : t;
  }

  function laneTpsText(lane) {
    var sp = lane && lane.speed;
    if (!sp) return null;
    // last completed segment wins (the "≈" semantics from the poc); fall back
    // to the session average only when no last-segment figure exists
    var v = (sp.lastTps != null && isFinite(sp.lastTps)) ? sp.lastTps : sp.sessionAvgTps;
    return (v != null && isFinite(v) && v > 0) ? Number(v).toFixed(1) : null;
  }

  function laneActive(lane) {
    var sid = zpReadSessionId();
    return Boolean(sid && lane && lane.sessionId === sid);
  }

  /* A lane is "working" when either leg burns: the main session itself, or its
   * subagent swarm — a paused main session keeps spending through its children.
   * Every generating surface (HUD dot, lane filter, dashboard chip, pool
   * filter, detail badge) reads this one predicate so they cannot diverge. */
  function laneGenLit(lane) {
    return Boolean(lane && (lane.generating || lane.subagentActive));
  }

  /* the swarm-only case deserves its own words: the tip would otherwise claim
   * a main-turn settle window that is exactly what has expired */
  function laneGenTip(lane) {
    return (lane && !lane.generating && lane.subagentActive)
      ? uiT('genSubTip') : uiT('dashChipGenTip');
  }

  function laneSwarmPillHtml(lane) {
    if (!(lane.subagentCount > 0)) return '';
    var running = Math.max(0, Number(lane.subagentRunning) || 0);
    var total = Number(lane.subagentCount);
    var tip = uiT('laneSwarmTip') + running + uiT('swarmOf') + total;
    if (lane.subagentTokens > 0) tip += ' · ' + fmt(lane.subagentTokens) + ' tok';
    // the count is in-flight child requests, which a child mid-tool-call has
    // none of; the run state follows the freshness flag instead of the count
    return '<span class="zp-lane-swarm' + (running > 0 || lane.subagentActive ? ' run' : '') + '" data-zp-swarm="1" title="' + wbEsc(tip) + '">' +
      '<i></i>' + running + uiT('swarmOf') + total + uiT('swarmUnit') + '›</span>';
  }

  function laneDrawerHtml(lane) {
    if (!(lane.subagentCount > 0)) return '';
    var agents = (speedData && Array.isArray(speedData.subagents)) ? speedData.subagents : [];
    if (!agents.length || !laneActive(lane)) {
      // swarm exists but per-agent rows only cover the focused session: keep
      // the drawer honest instead of showing another session's agents
      return '<div class="zp-lane-drawer" data-zp-lane-drawer="1">' +
        '<div class="zp-lane-draw-more">' + fmt(lane.subagentTokens) + ' tok</div></div>';
    }
    var rows = agents.slice(0, LANE_DRAWER_MAX).map(function (a) {
      var tps = (a.avgTps != null && isFinite(a.avgTps)) ? Number(a.avgTps).toFixed(1) : '—';
      var ctx = (a.ctx && a.ctx.usedPct != null && isFinite(a.ctx.usedPct))
        ? Math.round(a.ctx.usedPct) + '%' : '—';
      return '<div class="zp-lane-swrow' + (a.running ? ' run' : '') + '">' +
        '<span class="zp-lane-swdot"></span>' +
        '<span class="zp-lane-swname">' + wbEsc(subAgentShort(a.agent)) + '</span>' +
        '<span class="zp-lane-swtok">' + wbEsc(fmt(a.tokens)) + '</span>' +
        '<span class="zp-lane-swctx">ctx ' + wbEsc(ctx) + '</span>' +
        '<span class="zp-lane-swtps">' + wbEsc(tps) + '<small> t/s</small></span>' +
        '</div>';
    });
    var more = agents.length > LANE_DRAWER_MAX
      ? '<div class="zp-lane-draw-more">+' + (agents.length - LANE_DRAWER_MAX) + ' · 08d</div>'
      : '';
    return '<div class="zp-lane-drawer" data-zp-lane-drawer="1">' + rows.join('') + more + '</div>';
  }

  /* v0.22.x 两行泳道（POC B 案，随定宽面板一起改）：第一行 状态点 + 会话名 +
   * 蜂群胶囊，第二行 迷你曲线 + 末段 t/s + 段数/累计 tok。单行在 280px 里塞不
   * 下全部信息（溢出 53–100px 的成因就是这一行的 min-content 撑宽 grid 轨道），
   * 所以把第二行整条换行、左侧缩进 11px 对齐会话名，而不是砍 spark 或段数。 */
  function laneHtml(lane, idx) {
    var cls = 'zp-lane' + (idx === 0 ? ' first' : '');
    if (laneActive(lane)) cls += ' cur';
    var tps = laneTpsText(lane);
    var segs = (lane.speed && lane.speed.sampleCount > 0) ? lane.speed.sampleCount : null;
    var meta = '<div class="zp-lane-meta">' + (segs ? segs + uiT('laneSegsSuffix') : '') +
      (lane.subagentCount > 0 ? uiT('laneCumSuffix') + fmt(lane.subagentTokens) : '') + '</div>';
    var tpsHtml = tps
      ? '<div class="zp-lane-tps" title="' + wbEsc(uiT('metricScopeTip')) + '"><b>' + tps + '</b><small> t/s</small></div>'
      : '';
    var right = '<div class="zp-lane-right">' + tpsHtml + (tps ? meta : '<div class="zp-lane-meta">—</div>') + '</div>';
    var genLit = laneGenLit(lane);
    var genDot = '<span class="zp-lane-dot' + (genLit ? ' gen' : '') + '"' + (genLit ? ' title="' + wbEsc(laneGenTip(lane)) + '"' : '') + '></span>';
    var title = wbEsc(laneShortTitle(lane.title, lane.sessionId));
    var dir = lane.directory ? titleAttrPath(lane.directory) : '';
    return '<div class="' + cls + '" data-zp-lane="' + wbEsc(String(lane.sessionId || '')) + '" ' +
      (dir ? 'title="' + wbEsc(dir) + '" ' : '') + 'data-zp-clickable="1">' +
      genDot +
      '<div class="zp-lane-name">' + title + '</div>' +
      laneSwarmPillHtml(lane) +
      '<div class="zp-lane-l2">' + laneSparkSvg(lane.speed && lane.speed.recent) + right + '</div>' +
      '</div>' +
      laneDrawerHtml(lane);
  }

  function titleAttrPath(dir) {
    // bare basename is enough in a tooltip; the full path lives in the dashboard
    var parts = String(dir || '').split('/');
    return parts[parts.length - 1] || String(dir);
  }

  /* called from renderBody after the TODAY block. The lanes HEADER is
   * permanent since the review round: it is the dashboard's only entry while
   * no session is generating (the user picked "泳道头常驻"). Lane rows show
   * ONLY working sessions — main-side or swarm-side (laneGenLit); an idle host
   * renders header + empty hint. */
  function renderLanes(d) {
    var body = document.getElementById('zp-body');
    if (!body) return;
    var old = document.getElementById('zp-lanes');
    if (old) { try { old.remove(); } catch (e) {} }
    var catalog = d && d.catalog;
    var sessions = (catalog && Array.isArray(catalog.sessions)) ? catalog.sessions : [];
    var lanes = sessions.filter(laneGenLit).slice(0, LANES_SHOW);
    if (!sessions.length) return; // no catalog data at all (fresh install)
    var html = '<div id="zp-lanes" data-zp-lanes="1">' +
      '<div class="zp-lanes-head"><span>' + uiT('hudLanesLab') + '</span>' +
      '<span class="zp-lanes-open" id="zp-lanes-open" data-zp-clickable="1">' + uiT('hudLanesOpen') + '⤢</span></div>' +
      (lanes.length ? lanes.map(laneHtml).join('') : '<div class="zp-lanes-empty">' + uiT('hudLanesNone') + '</div>') +
      '</div>';
    var age = document.getElementById('zp-age');
    if (age) age.insertAdjacentHTML('beforebegin', html);
    else body.insertAdjacentHTML('beforeend', html);
  }

  /* swarm pill click: expand/collapse the inline drawer (outside pointerdown
   * close follows the 08d pattern; Escape is forbidden on live hosts) */
  function lanesWire(root) {
    var body = document.getElementById('zp-body');
    if (!body || body.dataset.lanesWired === '1') return;
    body.dataset.lanesWired = '1';
    zpAddListener(body, 'click', function (e) {
      if (zpStale()) return;
      var pill = e.target && e.target.closest ? e.target.closest('.zp-lane-swarm') : null;
      if (pill) {
        var laneEl = pill.closest('.zp-lane');
        if (!laneEl) return;
        var drawer = laneEl.nextElementSibling;
        if (drawer && drawer.hasAttribute('data-zp-lane-drawer')) {
          var open = drawer.classList.toggle('on');
          pill.classList.toggle('open', open);
        }
        e.stopPropagation();
        return;
      }
      var openBtn = e.target && e.target.closest ? e.target.closest('#zp-lanes-open') : null;
      if (openBtn) {
        if (typeof tpsDashOpen === 'function') tpsDashOpen(null);
        e.stopPropagation();
        return;
      }
      var lane = e.target && e.target.closest ? e.target.closest('.zp-lane') : null;
      if (lane && lane.getAttribute('data-zp-lane')) {
        if (typeof tpsDashOpen === 'function') tpsDashOpen(lane.getAttribute('data-zp-lane'));
      }
    });
  }
