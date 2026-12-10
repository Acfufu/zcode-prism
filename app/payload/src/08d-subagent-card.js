  /* ---- subagent floating detail card (Option C) -----------------------
   * Trend tab renders a 2-line subagent summary (omitted completely when a
   * session has no subagents). Hovering (160ms) or clicking the first line
   * opens #zprism-subagent-card: sortable by tokens / speed / ctx (desc,
   * nulls last), fixed-positioned aligned to the trigger's right edge and
   * flipping above when viewport bottom space is insufficient.
   *
   * Key invariants:
   *   • Pure declarations at top level (document-start safe).
   *   • Listeners & hover timer registered via zpAddListener / zpAddDisposer.
   *   • Zero bare color literals outside var(--color-*, fallback).
   *   • Narrow-viewport @media clamp placed AFTER base #zprism-subagent-card. */

  var SUBC_STATE = { sort: 'tokens', dir: 'desc', hoverTimer: 0, wired: false };

  var SUBC_CSS =
    '#zprism-subagent-card{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;' +
    'width:min(404px,calc(100vw - 20px));padding:10px 12px 11px;border-radius:12px;' +
    'font:11.5px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'font-variant-numeric:tabular-nums;color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);' +
    'box-shadow:var(--zp-pop-shadow,0 18px 48px rgba(0,0,0,.48));' +
    'backdrop-filter:blur(18px) saturate(1.2);-webkit-backdrop-filter:blur(18px) saturate(1.2);' +
    'user-select:none;-webkit-user-select:none}' +
    '#zprism-subagent-card.open{display:grid;gap:7px}' +
    '#zprism-subagent-card .zp-sc-head{display:flex;align-items:center;justify-content:space-between;gap:10px}' +
    '#zprism-subagent-card .zp-sc-title{font-size:10px;font-weight:800;letter-spacing:.1em;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent)}' +
    '#zprism-subagent-card .zp-sc-sort{display:inline-flex;gap:3px}' +
    '#zprism-subagent-card .zp-sc-sort button,#zprism-subagent-card .zp-sc-headrow button{' +
    'all:unset;box-sizing:border-box;cursor:pointer;font-size:10px;padding:1px 7px;border-radius:999px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 6%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}' +
    '#zprism-subagent-card .zp-sc-headrow button{border:none;background:none;padding:1px 2px;text-align:right;border-radius:4px}' +
    '#zprism-subagent-card .zp-sc-sort button.on{color:var(--color-brand,#2dd4bf);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 42%,transparent);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent)}' +
    '#zprism-subagent-card .zp-sc-headrow button:hover{color:var(--color-foreground,#e5e5e5)}' +
    '#zprism-subagent-card .zp-sc-headrow button.on{color:var(--color-brand,#2dd4bf);font-weight:700}' +
    '#zprism-subagent-card .zp-sc-sum{font-size:11.5px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 78%,transparent)}' +
    '#zprism-subagent-card .zp-sc-sum b{color:var(--color-foreground,#e5e5e5);font-weight:700}' +
    '#zprism-subagent-card .zp-sc-types{font-size:11px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent);' +
    'white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '#zprism-subagent-card .zp-sc-grid{display:grid;grid-template-columns:58px minmax(0,1fr) 30px 52px 44px 40px;gap:0 6px;align-items:center}' +
    '#zprism-subagent-card .zp-sc-headrow{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent);' +
    'font-size:10px;padding:3px 0 4px;border-bottom:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-subagent-card .zp-sc-list{display:grid;gap:3px;align-content:start;max-height:236px;overflow-y:auto;padding-right:2px}' +
    '#zprism-subagent-card .zp-sc-row{display:grid;grid-template-columns:58px minmax(0,1fr) 30px 52px 44px 40px;gap:0 6px;align-items:center;' +
    'font-size:11px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 82%,transparent);padding:2px 2px;border-radius:6px}' +
    '#zprism-subagent-card .zp-sc-row.running{background:color-mix(in srgb,var(--color-success,#22c55e) 10%,transparent)}' +
    '#zprism-subagent-card .zp-sc-badge{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
    'padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;text-align:center;' +
    'color:var(--color-brand,#2dd4bf);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 34%,transparent);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent)}' +
    '#zprism-subagent-card .zp-sc-row.running .zp-sc-badge{color:var(--color-success,#22c55e);' +
    'border-color:color-mix(in srgb,var(--color-success,#22c55e) 50%,transparent);' +
    'background:color-mix(in srgb,var(--color-success,#22c55e) 14%,transparent)}' +
    '#zprism-subagent-card .zp-sc-stitle{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-subagent-card .zp-sc-num{text-align:right;font-variant-numeric:tabular-nums}' +
    '#zprism-subagent-card .zp-sc-num.best{color:var(--color-brand,#2dd4bf);font-weight:700}' +
    '#zprism-subagent-card .zp-sc-num.hot{color:var(--color-destructive,#ef4444);font-weight:700}' +
    '#zprism-subagent-card .zp-sc-foot{font-size:10.5px;text-align:center;padding-top:4px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent);' +
    'border-top:1px dashed color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}' +
    '#zprism-subagent-card .zp-sc-dot{display:inline-block;width:7px;height:7px;border-radius:50%;' +
    'vertical-align:1px;margin-right:3px;background:var(--color-success,#22c55e);' +
    'box-shadow:0 0 6px color-mix(in srgb,var(--color-success,#22c55e) 75%,transparent)}' +
    '@media (max-width:440px){#zprism-subagent-card{width:calc(100vw - 20px);padding:9px 10px}}';

  function subAgentShort(agent) {
    var a = String(agent || '');
    if (a === 'general-purpose') return uiT('subAgentGeneral');
    var head = a.split(':')[0];
    return head || '—';
  }

  function subTypeLine(sp) {
    var types = sp && Array.isArray(sp.subagentTypes) ? sp.subagentTypes : [];
    if (!types.length) return '';
    return types.slice(0, 5).map(function (t) {
      return String(t.agent || '') + ' ×' + Number(t.count || 0);
    }).join(' · ');
  }

  function subFmtTpsShort(v) {
    return (v != null && isFinite(v) && v > 0) ? (Number(v).toFixed(1) + ' t/s') : '—';
  }

  function subSummaryHtml(sp) {
    if (!sp) return '';
    var dot = sp.subagentActive
      ? '<span class="zp-v-dot" title="' + wbEsc(uiT('vialSubActive')) + '">●</span>'
      : '';
    if (!(sp.subagentCount > 0)) {
      if (sp.subagentTokens > 0) {
        return '<div class="zp-vc-trow" data-zp-metric="subagent"><span>' + wbEsc(uiT('vialSubagents')) + '</span><span class="zp-val">' + dot + wbEsc(fmt(sp.subagentTokens)) + '</span></div>';
      }
      return '';
    }
    var valTxt = sp.subagentsTruncated
      ? String(sp.subagentCount)
      : (sp.subagentCount + ' · ' + fmt(sp.subagentTokens) + ' tok');
    var tipTxt = sp.subagentCount + uiT('subUnitCount') + ' · ' + fmt(sp.subagentTokens) + ' tok' +
      (sp.subagentsTruncated ? uiT('subTruncTip') : '');
    var typeStr = subTypeLine(sp) || '—';
    var smallParts = [
      uiT('subAvgLab') + subFmtTpsShort(sp.subagentAvgTps),
      uiT('subPeakLab') + (sp.subPeakTps != null && isFinite(sp.subPeakTps) ? Number(sp.subPeakTps).toFixed(1) : '—'),
      uiT('subMaxCtxLab') + (sp.subCtxMaxPct != null && isFinite(sp.subCtxMaxPct) ? Math.round(sp.subCtxMaxPct * 10) / 10 + '%' : '—'),
      typeStr
    ];
    var smallTxt = smallParts.join(' · ');
    return '<div class="zp-vc-subsum" data-zp-subsum="1">' +
      '<div class="zp-vc-trow zp-vc-subline1" id="zp-v-subtrigger" data-zp-metric="subagent" title="' + wbEsc(tipTxt) + '">' +
        '<span>' + wbEsc(uiT('vialSubagents')) + '</span>' +
        '<span class="zp-val">' + dot + wbEsc(valTxt) + '</span>' +
      '</div>' +
      '<div class="zp-vc-subsum2" title="' + wbEsc(smallTxt) + '">' + wbEsc(smallTxt) + '</div>' +
    '</div>';
  }

  function subCardEnsure() {
    var st = document.getElementById('zprism-subagent-style');
    if (!st) {
      st = document.createElement('style');
      st.id = 'zprism-subagent-style';
      st.textContent = SUBC_CSS;
      document.documentElement.appendChild(st);
    }
    var card = document.getElementById('zprism-subagent-card');
    if (!card) {
      card = document.createElement('div');
      card.id = 'zprism-subagent-card';
      document.documentElement.appendChild(card);
    }
    if (!SUBC_STATE.wired) {
      SUBC_STATE.wired = true;
      zpAddListener(document, 'pointerdown', function (e) {
        var el = document.getElementById('zprism-subagent-card');
        if (!el || !el.classList.contains('open')) return;
        if (el.contains(e.target)) return;
        var trig = document.getElementById('zp-v-subtrigger');
        if (trig && trig.contains(e.target)) return;
        subCardClose();
      }, true);
      zpAddListener(window, 'resize', function () {
        var el = document.getElementById('zprism-subagent-card');
        if (!el || !el.classList.contains('open')) return;
        var trig = document.getElementById('zp-v-subtrigger');
        if (trig) subCardPlace(trig);
      });
      zpAddDisposer(function () {
        if (SUBC_STATE.hoverTimer) { clearTimeout(SUBC_STATE.hoverTimer); SUBC_STATE.hoverTimer = 0; }
        SUBC_STATE.wired = false;
      });
    }
    return card;
  }

  function subSortVal(s, k) {
    if (k === 'tps') return (s.avgTps != null && isFinite(s.avgTps)) ? s.avgTps : null;
    if (k === 'ctx') return (s.ctx && s.ctx.usedPct != null && isFinite(s.ctx.usedPct)) ? s.ctx.usedPct : null;
    return (s.tokens != null && isFinite(s.tokens)) ? s.tokens : null;
  }

  function subCardRowHtml(s, maxTps) {
    var tpsTxt = (s.avgTps != null && isFinite(s.avgTps)) ? Number(s.avgTps).toFixed(1) : '—';
    var ctxPctVal = (s.ctx && s.ctx.usedPct != null && isFinite(s.ctx.usedPct))
      ? (Math.round(s.ctx.usedPct * 10) / 10)
      : null;
    var tip = [String(s.title || '')];
    if (s.lastTps != null && isFinite(s.lastTps)) tip.push(uiT('subTipLast') + Number(s.lastTps).toFixed(1) + ' t/s');
    if (s.peakTps != null && isFinite(s.peakTps)) tip.push(uiT('subTipPeak') + Number(s.peakTps).toFixed(1) + ' t/s');
    if (s.lastTtftMs != null && fmtMs(s.lastTtftMs)) tip.push(uiT('subTipTtft') + fmtMs(s.lastTtftMs));
    if (s.lastAt != null && isFinite(s.lastAt)) tip.push(uiT('subTipAgo') + fmtAgoHuman(Date.now() - s.lastAt));
    var isBest = s.avgTps != null && maxTps > 0 && s.avgTps >= maxTps * 0.999;
    var isHot = ctxPctVal != null && ctxPctVal >= 80;
    return '<div class="zp-sc-row' + (s.running ? ' running' : '') + '" data-zp-sub-id="' + wbEsc(s.sessionId || '') + '" title="' + wbEsc(tip.join(' · ')) + '">' +
      '<span class="zp-sc-badge" title="' + wbEsc(s.agent || '') + '">' + wbEsc(subAgentShort(s.agent)) + '</span>' +
      '<span class="zp-sc-stitle">' + wbEsc(s.title || '—') + '</span>' +
      '<span class="zp-sc-num">' + Number(s.turns || 0) + '</span>' +
      '<span class="zp-sc-num' + (isBest ? ' best' : '') + '">' + wbEsc(tpsTxt) + '</span>' +
      '<span class="zp-sc-num">' + wbEsc(fmt(s.tokens)) + '</span>' +
      '<span class="zp-sc-num' + (isHot ? ' hot' : '') + '">' + wbEsc(ctxPctVal != null ? (ctxPctVal + '%') : '—') + '</span>' +
    '</div>';
  }

  function subCardRender() {
    var card = subCardEnsure();
    var sp = speedData;
    var items = (sp && Array.isArray(sp.subagents)) ? sp.subagents : [];
    if (!sp || !(sp.subagentCount > 0) || !items.length) {
      subCardClose();
      return false;
    }
    var sortKey = SUBC_STATE.sort;
    var sortDir = SUBC_STATE.dir === 'asc' ? 'asc' : 'desc';
    var list = items.slice().sort(function (a, b) {
      var va = subSortVal(a, sortKey), vb = subSortVal(b, sortKey);
      if (va == null && vb == null) return (b.tokens || 0) - (a.tokens || 0);
      if (va == null) return 1;
      if (vb == null) return -1;
      return sortDir === 'asc' ? (va - vb) : (vb - va);
    });
    var maxTps = 0;
    for (var i = 0; i < items.length; i++) {
      if (items[i].avgTps != null && items[i].avgTps > maxTps) maxTps = items[i].avgTps;
    }
    var sortDefs = [
      { k: 'tokens', label: uiT('subSortTokens') },
      { k: 'tps', label: uiT('subSortSpeed') },
      { k: 'ctx', label: uiT('subSortCtx') }
    ];
    var arrow = sortDir === 'asc' ? ' ↑' : ' ↓';
    var sortHtml = sortDefs.map(function (sd) {
      var on = sd.k === sortKey;
      var tip = sd.k === 'tps' ? ' title="' + wbEsc(uiT('metricScopeTip')) + '"' : '';
      return '<button type="button" class="' + (on ? 'on' : '') + '" data-zp-sort="' + sd.k + '"' + tip + '>' +
        wbEsc(sd.label) + (on ? arrow : '') + '</button>';
    }).join('');
    var dotHtml = sp.subagentActive
      ? '<span class="zp-sc-dot" title="' + wbEsc(uiT('vialSubActive')) + '"></span>'
      : '';
    var rowsHtml = list.map(function (s) { return subCardRowHtml(s, maxTps); }).join('');
    var footHtml = sp.subagentsTruncated
      ? '<div class="zp-sc-foot">' + wbEsc(uiT('subTruncFootPrefix') + sp.subagentCount + uiT('subTruncFootSuffix')) + '</div>'
      : '';
    card.innerHTML =
      '<div class="zp-sc-head"><span class="zp-sc-title">' + wbEsc(uiT('subCardTitle')) + '</span>' +
        '<span class="zp-sc-sort">' + sortHtml + '</span></div>' +
      '<div class="zp-sc-sum"><b>' + Number(sp.subagentCount) + '</b>' + wbEsc(uiT('subUnitCount')) + ' · ' +
        wbEsc(fmt(sp.subagentTokens)) + ' tok ' + dotHtml +
        ' · ' + wbEsc(uiT('subAvgLab') + subFmtTpsShort(sp.subagentAvgTps)) +
        ' · ' + wbEsc(uiT('subPeakLab') + (sp.subPeakTps != null && isFinite(sp.subPeakTps) ? Number(sp.subPeakTps).toFixed(1) : '—')) +
        ' · ' + wbEsc(uiT('subMaxCtxLab') + (sp.subCtxMaxPct != null && isFinite(sp.subCtxMaxPct) ? Math.round(sp.subCtxMaxPct * 10) / 10 + '%' : '—')) +
      '</div>' +
      '<div class="zp-sc-types">' + wbEsc(subTypeLine(sp) || '—') + '</div>' +
      '<div class="zp-sc-grid zp-sc-headrow">' +
        '<span>' + wbEsc(uiT('subColType')) + '</span>' +
        '<span>' + wbEsc(uiT('subColTask')) + '</span>' +
        '<span class="zp-sc-num">' + wbEsc(uiT('subColTurns')) + '</span>' +
        '<button type="button" class="zp-sc-num' + (sortKey === 'tps' ? ' on' : '') + '" data-zp-sort="tps" title="' + wbEsc(uiT('metricScopeTip')) + '">' + wbEsc(uiT('subColSpeed')) + '</button>' +
        '<button type="button" class="zp-sc-num' + (sortKey === 'tokens' ? ' on' : '') + '" data-zp-sort="tokens">' + wbEsc(uiT('subColTokens')) + '</button>' +
        '<button type="button" class="zp-sc-num' + (sortKey === 'ctx' ? ' on' : '') + '" data-zp-sort="ctx">' + wbEsc(uiT('subColCtx')) + '</button>' +
      '</div>' +
      '<div class="zp-sc-list">' + rowsHtml + '</div>' +
      footHtml;

    var btns = card.querySelectorAll('[data-zp-sort]');
    for (var b = 0; b < btns.length; b++) {
      btns[b].addEventListener('click', function (e) {
        if (zpStale()) return;
        e.stopPropagation();
        var next = this.getAttribute('data-zp-sort');
        if (next === 'tokens' || next === 'tps' || next === 'ctx') {
          if (SUBC_STATE.sort === next) {
            SUBC_STATE.dir = SUBC_STATE.dir === 'asc' ? 'desc' : 'asc';
          } else {
            SUBC_STATE.sort = next;
            SUBC_STATE.dir = 'desc';
          }
          subCardRender();
          var trig = document.getElementById('zp-v-subtrigger');
          if (trig) subCardPlace(trig);
        }
      });
    }
    var listEl = card.querySelector('.zp-sc-list');
    if (listEl && list.some(function (s) { return s.running; })) {
      listEl.scrollTop = listEl.scrollHeight;
    }
    return true;
  }

  function subCardPlace(anchorEl) {
    var card = document.getElementById('zprism-subagent-card');
    if (!card || !anchorEl) return;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var sw = card.offsetWidth || Math.min(404, vw - 20);
    var sh = card.offsetHeight || 300;
    var ar = anchorEl.getBoundingClientRect();
    var x = Math.max(10, Math.min(ar.right - sw, vw - sw - 10));
    var y = ar.bottom + 10;
    if (y + sh > vh - 10) y = Math.max(10, ar.top - sh - 10);
    card.style.left = Math.round(x) + 'px';
    card.style.top = Math.round(y) + 'px';
  }

  function subCardOpen(anchorEl) {
    if (typeof bgqCardClose === 'function') bgqCardClose();
    var ok = subCardRender();
    if (!ok) return;
    var card = document.getElementById('zprism-subagent-card');
    if (!card) return;
    zpFloatRaise(card);   // v0.21.3: raise above any same-tier floater created after the last open
    card.classList.add('open');
    if (anchorEl) subCardPlace(anchorEl);
  }

  function subCardClose() {
    if (SUBC_STATE.hoverTimer) { clearTimeout(SUBC_STATE.hoverTimer); SUBC_STATE.hoverTimer = 0; }
    var card = document.getElementById('zprism-subagent-card');
    if (card) card.classList.remove('open');
  }

  function subCardToggle(anchorEl) {
    var card = document.getElementById('zprism-subagent-card');
    if (card && card.classList.contains('open')) subCardClose();
    else subCardOpen(anchorEl);
  }

  function subCardRefreshIfOpen() {
    var card = document.getElementById('zprism-subagent-card');
    if (!card || !card.classList.contains('open')) return;
    if (subCardRender()) {
      var trig = document.getElementById('zp-v-subtrigger');
      if (trig) subCardPlace(trig);
    }
  }

  function subWireTrigger(trendBox) {
    if (!trendBox) return;
    var trig = trendBox.querySelector('#zp-v-subtrigger');
    if (!trig) {
      subCardClose();
      return;
    }
    trig.addEventListener('mouseenter', function () {
      if (zpStale()) return;
      if (SUBC_STATE.hoverTimer) clearTimeout(SUBC_STATE.hoverTimer);
      SUBC_STATE.hoverTimer = setTimeout(function () {
        SUBC_STATE.hoverTimer = 0;
        if (!zpStale()) subCardOpen(trig);
      }, 160);
    });
    trig.addEventListener('mouseleave', function () {
      if (SUBC_STATE.hoverTimer) { clearTimeout(SUBC_STATE.hoverTimer); SUBC_STATE.hoverTimer = 0; }
    });
    trig.addEventListener('click', function (e) {
      if (zpStale()) return;
      e.stopPropagation();
      subCardToggle(trig);
    });
  }
