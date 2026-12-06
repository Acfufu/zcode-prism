  /* ---- 08k-ctx-audit-card: stacked tool-waste & synthetic injection card -
   * Mirrors 08i (#zprism-compact-card) + 08d (#zprism-subagent-card):
   *   • Anchored onto #zprism-vial-pop via cmpStackPlace (right-aligned inside
   *     pop span, top = pop.top + 56px, extending past bottom).
   *   • Two segmented tabs: Tool Schemas (unused count + per-turn token waste)
   *     and Injections (synthetic:true parts grouped or timeline with snippet
   *     preview).
   *   • Pure declarations at top level (document-start safe); zero bare colors;
   *     outside pointerdown closes (never synthetic Escape). */

  var CTX_AUDIT_STATE = {
    tab: 'waste',       // 'waste' | 'inject'
    sort: 'waste',      // 'waste' | 'size' | 'calls'
    onlyUnused: false,
    injMode: 'grouped', // 'grouped' | 'timeline'
    expandedIdx: -1,
    wired: false
  };

  var CTX_AUDIT_CSS =
    '#zprism-ctx-audit-card{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;' +
    'width:min(476px,calc(100vw - 20px));padding:12px 14px 13px;border-radius:14px;' +
    'font:11.5px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'font-variant-numeric:tabular-nums;color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);' +
    'box-shadow:var(--zp-pop-shadow,0 18px 48px rgba(0,0,0,.48));' +
    'backdrop-filter:blur(18px) saturate(1.2);-webkit-backdrop-filter:blur(18px) saturate(1.2);' +
    'user-select:none;-webkit-user-select:none}' +
    '#zprism-ctx-audit-card.open{display:grid;gap:8px}' +
    '#zprism-ctx-audit-card .zp-ca-head{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
    '#zprism-ctx-audit-card .zp-ca-hleft{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}' +
    '#zprism-ctx-audit-card .zp-ca-title{font-size:12px;font-weight:700;white-space:nowrap}' +
    '#zprism-ctx-audit-card .zp-ca-segs{display:inline-flex;gap:2px;padding:2px;border-radius:9px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 6%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-segs button{all:unset;box-sizing:border-box;padding:2px 9px;border-radius:7px;' +
    'font-size:11px;cursor:pointer;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 60%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-segs button.on{color:var(--color-foreground,#e5e5e5);font-weight:600;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-hright{display:inline-flex;align-items:center;gap:6px;flex:none}' +
    '#zprism-ctx-audit-card .zp-ca-insp{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:3px;' +
    'padding:0 8px;height:22px;border-radius:999px;font-size:10.5px;font-weight:600;cursor:pointer;' +
    'color:var(--color-brand,#2dd4bf);background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 34%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-insp:hover{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 70%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-x{all:unset;box-sizing:border-box;width:22px;height:22px;border-radius:999px;flex:none;' +
    'cursor:pointer;font-size:11px;text-align:center;line-height:22px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 60%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-sum{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;' +
    'padding:6px 9px;border-radius:9px;font-size:11px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-sum b.warn{color:var(--color-warning,#f59e0b)}' +
    '#zprism-ctx-audit-card .zp-ca-sum b.brand{color:var(--color-brand,#2dd4bf)}' +
    '#zprism-ctx-audit-card .zp-ca-ctrl{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:10.5px}' +
    '#zprism-ctx-audit-card .zp-ca-pills{display:inline-flex;gap:4px;flex-wrap:wrap}' +
    '#zprism-ctx-audit-card .zp-ca-pill{all:unset;box-sizing:border-box;cursor:pointer;padding:2px 8px;border-radius:999px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 60%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-pill.on{color:var(--color-brand,#2dd4bf);font-weight:600;' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 40%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-chk{display:inline-flex;align-items:center;gap:4px;cursor:pointer;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-chk input{accent-color:var(--color-brand,#2dd4bf);margin:0}' +
    '#zprism-ctx-audit-card .zp-ca-list{display:grid;gap:5px;align-content:start;max-height:232px;overflow-y:auto;padding-right:2px}' +
    '#zprism-ctx-audit-card .zp-ca-list::-webkit-scrollbar{width:4px}' +
    '#zprism-ctx-audit-card .zp-ca-list::-webkit-scrollbar-thumb{border-radius:99px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 18%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-row{padding:6px 8px;border-radius:9px;display:grid;gap:4px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-row.warn{background:color-mix(in srgb,var(--color-warning,#f59e0b) 6%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 24%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-rtop{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
    '#zprism-ctx-audit-card .zp-ca-rleft{display:flex;align-items:center;gap:6px;min-width:0;flex:1}' +
    '#zprism-ctx-audit-card .zp-ca-tag{padding:0 5px;border-radius:5px;font-size:10px;font-weight:700;flex:none;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-tag.mcp{color:var(--color-brand,#2dd4bf);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 13%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-tag.warn{color:var(--color-warning,#f59e0b);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 14%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-name{font-size:11px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-ctx-audit-card .zp-ca-rright{display:flex;align-items:center;gap:6px;flex:none;font-size:11px}' +
    '#zprism-ctx-audit-card .zp-ca-bar{height:3px;border-radius:99px;overflow:hidden;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 9%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-bfill{height:100%;border-radius:99px;background:var(--color-brand,#2dd4bf)}' +
    '#zprism-ctx-audit-card .zp-ca-row.warn .zp-ca-bfill{background:var(--color-warning,#f59e0b)}' +
    '#zprism-ctx-audit-card .zp-ca-injbtn{all:unset;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;' +
    'gap:8px;width:100%;cursor:pointer;text-align:left}' +
    '#zprism-ctx-audit-card .zp-ca-snip{margin:4px 0 0;padding:6px 8px;border-radius:7px;font-size:10.5px;line-height:1.4;' +
    'font-family:ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word;' +
    'max-height:92px;overflow-y:auto;user-select:text;-webkit-user-select:text;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 72%,transparent);' +
    'background:color-mix(in srgb,var(--color-background,#0a0a0a) 55%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-ctx-audit-card .zp-ca-empty{font-size:11px;padding:10px;border-radius:9px;display:grid;gap:6px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 58%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
    'border:1px dashed color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '@media (max-width:440px){#zprism-ctx-audit-card{width:calc(100vw - 20px);padding:10px 11px}}';

  function ctxAuditCatLabel(key) {
    var map = {
      skills: 'caCatSkills',
      instructions: 'caCatInstructions',
      deferred_tools: 'caCatDeferred',
      subagents: 'caCatSubagents',
      todowrite_nudge: 'caCatTodo',
      progress_nudge: 'caCatProgress',
      environment: 'caCatEnv',
      git_status: 'caCatGit',
      model_identity: 'caCatModel',
      date: 'caCatDate',
      other: 'caCatOther'
    };
    return uiT(map[key] || 'caCatOther');
  }

  function ctxAuditWireEvents() {
    if (CTX_AUDIT_STATE.wired) return;
    CTX_AUDIT_STATE.wired = true;
    zpAddListener(document, 'pointerdown', function (e) {
      var card = document.getElementById('zprism-ctx-audit-card');
      if (!card || !card.classList.contains('open')) return;
      if (card.contains(e.target)) return;
      var wBtn = document.getElementById('zp-v-audit-waste');
      var iBtn = document.getElementById('zp-v-audit-inj');
      if ((wBtn && wBtn.contains(e.target)) || (iBtn && iBtn.contains(e.target))) return;
      ctxAuditCardClose();
    }, true);
    zpAddListener(window, 'resize', function () {
      var card = document.getElementById('zprism-ctx-audit-card');
      if (card && card.classList.contains('open')) ctxAuditCardPlace(card);
    });
    zpAddDisposer(function () {
      CTX_AUDIT_STATE.wired = false;
      CTX_AUDIT_STATE.expandedIdx = -1;
    });
  }

  function ctxAuditCardBuild() {
    ctxAuditWireEvents();
    var card = document.getElementById('zprism-ctx-audit-card');
    if (card) return card;
    if (!document.getElementById('zprism-ctx-audit-style')) {
      var st = document.createElement('style');
      st.id = 'zprism-ctx-audit-style';
      st.textContent = CTX_AUDIT_CSS;
      document.documentElement.appendChild(st);
    }
    card = document.createElement('div');
    card.id = 'zprism-ctx-audit-card';
    document.documentElement.appendChild(card);
    card.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    return card;
  }

  function ctxAuditCardPlace(card) {
    if (!card) return;
    if (typeof cmpStackPlace === 'function') {
      cmpStackPlace(card);
      return;
    }
    var pop = document.getElementById('zprism-vial-pop');
    var pr = (pop && pop.style.display === 'block') ? pop.getBoundingClientRect() : null;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var cw = card.offsetWidth || Math.min(476, vw - 20);
    var ch = card.offsetHeight || 320;
    var x = pr ? Math.max(pr.left, Math.min(pr.right - cw, vw - cw - 10)) : (vw - cw - 16);
    var y = pr ? (pr.top + 56) : (vh - ch - 80);
    if (y + ch > vh - 10) y = Math.max(8, vh - ch - 10);
    card.style.left = Math.round(Math.max(8, x)) + 'px';
    card.style.top = Math.round(Math.max(8, y)) + 'px';
  }

  function ctxAuditWasteBodyHtml(cb) {
    var ta = cb && cb.toolAudit;
    if (!ta || !ta.available) {
      var used = (ta && Array.isArray(ta.usedOnly)) ? ta.usedOnly : [];
      var pills = used.map(function (u) {
        return '<span class="zp-ca-tag' + (u.mcp ? ' mcp' : '') + '">' + wbEsc(u.name) + ' ×' + Number(u.calls || 0) + '</span>';
      }).join(' ');
      return '<div class="zp-ca-empty"><strong>' + wbEsc(uiT('caPurgedTitle')) + '</strong>' +
        '<span>' + wbEsc(uiT('caPurgedHint')) + '</span>' +
        (pills ? '<div style="display:flex;flex-wrap:wrap;gap:4px">' + pills + '</div>' : '') + '</div>';
    }
    var raw = Array.isArray(ta.items) ? ta.items.slice() : [];
    var items = CTX_AUDIT_STATE.onlyUnused
      ? raw.filter(function (it) { return Number(it.calls || 0) === 0; })
      : raw;
    items.sort(function (a, b) {
      if (CTX_AUDIT_STATE.sort === 'waste') {
        var au = a.calls === 0 ? 0 : 1, bu = b.calls === 0 ? 0 : 1;
        if (au !== bu) return au - bu;
      } else if (CTX_AUDIT_STATE.sort === 'calls') {
        if ((b.calls || 0) !== (a.calls || 0)) return (b.calls || 0) - (a.calls || 0);
      }
      return (b.estTokens || 0) - (a.estTokens || 0);
    });
    var maxTok = 1;
    for (var m = 0; m < raw.length; m++) {
      if ((raw[m].estTokens || 0) > maxTok) maxTok = raw[m].estTokens;
    }
    var sumHtml = '<div class="zp-ca-sum"><span><b class="' + (ta.unusedCount > 0 ? 'warn' : 'brand') + '">' +
      wbEsc(uiTF('caWasteSum', { unused: ta.unusedCount, total: ta.totalTools, tok: vialFmtK1(ta.unusedEstTokens) })) +
      '</b></span><span style="opacity:.68">' + wbEsc(uiTF('caWasteTot', { tok: vialFmtK1(ta.totalEstTokens) })) + '</span></div>';

    var sortBtn = function (k, lab) {
      return '<button type="button" class="zp-ca-pill' + (CTX_AUDIT_STATE.sort === k ? ' on' : '') + '" data-ca-sort="' + k + '">' + wbEsc(uiT(lab)) + '</button>';
    };
    var ctrlHtml = '<div class="zp-ca-ctrl"><span class="zp-ca-pills">' +
      sortBtn('waste', 'caSortWaste') + sortBtn('size', 'caSortSize') + sortBtn('calls', 'caSortCalls') +
      '</span><label class="zp-ca-chk"><input type="checkbox" data-ca-unused' + (CTX_AUDIT_STATE.onlyUnused ? ' checked' : '') + '>' +
      '<span>' + wbEsc(uiT('caOnlyUnused')) + '</span></label></div>';

    if (!items.length) {
      return sumHtml + ctrlHtml + '<div class="zp-ca-empty">' + wbEsc(uiT('caWasteEmpty')) + '</div>';
    }
    var rows = items.map(function (it) {
      var isUn = Number(it.calls || 0) === 0;
      var wPct = Math.max(3, Math.round(((it.estTokens || 0) / maxTok) * 100));
      var cTxt = isUn ? uiT('caUnusedTag') : ('×' + Number(it.calls));
      return '<div class="zp-ca-row' + (isUn ? ' warn' : '') + '" data-ca-tool="' + wbEsc(it.name) + '">' +
        '<div class="zp-ca-rtop"><span class="zp-ca-rleft">' +
          '<span class="zp-ca-tag' + (it.mcp ? ' mcp' : '') + '">' + wbEsc(uiT(it.mcp ? 'caBadgeMcp' : 'caBadgeBuiltin')) + '</span>' +
          '<span class="zp-ca-name" title="' + wbEsc(it.name) + '">' + wbEsc(it.name) + '</span>' +
        '</span><span class="zp-ca-rright">' +
          '<span class="zp-ca-tag' + (isUn ? ' warn' : '') + '">' + wbEsc(cTxt) + '</span>' +
          '<b>≈' + wbEsc(vialFmtK1(it.estTokens)) + '</b>' +
        '</span></div>' +
        '<div class="zp-ca-bar"><div class="zp-ca-bfill" style="width:' + wPct + '%"></div></div></div>';
    }).join('');
    return sumHtml + ctrlHtml + '<div class="zp-ca-list">' + rows + '</div>';
  }

  function ctxAuditInjectBodyHtml(cb) {
    var inj = cb && cb.injectionSummary;
    if (!inj || !(inj.totalCount > 0)) {
      return '<div class="zp-ca-empty">' + wbEsc(uiT('caInjEmpty')) + '</div>';
    }
    var sumHtml = '<div class="zp-ca-sum"><span><b class="brand">' +
      wbEsc(uiTF('caInjSum', { n: inj.totalCount, tok: vialFmtK1(inj.estTokens) })) +
      '</b></span><span style="opacity:.68">' + wbEsc(uiT('caInjSource')) + '</span></div>';

    var modeBtn = function (k, lab) {
      return '<button type="button" class="' + (CTX_AUDIT_STATE.injMode === k ? 'on' : '') + '" data-ca-injmode="' + k + '">' + wbEsc(uiT(lab)) + '</button>';
    };
    var ctrlHtml = '<div class="zp-ca-ctrl"><span style="opacity:.62">' + wbEsc(uiT('caInjExpandTip')) + '</span>' +
      '<span class="zp-ca-segs">' + modeBtn('grouped', 'caInjGrouped') + modeBtn('timeline', 'caInjTimeline') + '</span></div>';

    var src = CTX_AUDIT_STATE.injMode === 'timeline'
      ? (Array.isArray(inj.recent) ? inj.recent : [])
      : (Array.isArray(inj.groups) ? inj.groups : []);

    var rows = src.map(function (item, idx) {
      var open = CTX_AUDIT_STATE.expandedIdx === idx;
      var cnt = Number(item.count || 1);
      var repHtml = cnt > 1
        ? '<span class="zp-ca-tag warn">' + wbEsc(uiTF('caInjRepeated', { n: cnt })) + '</span>'
        : '';
      var snipHtml = (open && item.preview)
        ? '<pre class="zp-ca-snip">' + wbEsc(item.preview) + '</pre>'
        : '';
      return '<div class="zp-ca-row" data-ca-inj-row="' + idx + '">' +
        '<button type="button" class="zp-ca-injbtn" data-ca-inj-idx="' + idx + '">' +
          '<span class="zp-ca-rleft"><span>' + (open ? '▾' : '▸') + '</span>' +
            '<span class="zp-ca-name">' + wbEsc(ctxAuditCatLabel(item.key)) + '</span>' + repHtml +
          '</span><span class="zp-ca-rright"><b>≈' + wbEsc(vialFmtK1(item.estTokens)) + '</b></span>' +
        '</button>' + snipHtml + '</div>';
    }).join('');
    return sumHtml + ctrlHtml + '<div class="zp-ca-list">' + rows + '</div>';
  }

  function ctxAuditCardRender(card) {
    var cb = (typeof ctxBreakData !== 'undefined') ? ctxBreakData : null;
    var tabBtn = function (k, lab) {
      return '<button type="button" class="' + (CTX_AUDIT_STATE.tab === k ? 'on' : '') + '" data-ca-tab="' + k + '">' + wbEsc(uiT(lab)) + '</button>';
    };
    var headHtml = '<div class="zp-ca-head"><div class="zp-ca-hleft">' +
      '<span class="zp-ca-title">' + wbEsc(uiT('caCardTitle')) + '</span>' +
      '<span class="zp-ca-segs">' + tabBtn('waste', 'caTabWaste') + tabBtn('inject', 'caTabInject') + '</span>' +
      '</div><div class="zp-ca-hright">' +
      '<button type="button" class="zp-ca-insp" data-ca-omni title="' + wbEsc(uiT('caOpenInspectorTip')) + '">' + wbEsc(uiT('caOpenInspector')) + '</button>' +
      '<button type="button" class="zp-ca-x" data-ca-close title="' + wbEsc(uiT('caCloseTip')) + '">✕</button>' +
      '</div></div>';

    var bodyHtml = CTX_AUDIT_STATE.tab === 'inject'
      ? ctxAuditInjectBodyHtml(cb)
      : ctxAuditWasteBodyHtml(cb);
    card.innerHTML = headHtml + bodyHtml;

    var closeBtn = card.querySelector('[data-ca-close]');
    if (closeBtn) closeBtn.addEventListener('click', function (e) { e.stopPropagation(); ctxAuditCardClose(); });
    var omniBtn = card.querySelector('[data-ca-omni]');
    if (omniBtn) omniBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof omniOpenContext === 'function') omniOpenContext(cb && cb.sessionId);
    });

    var tabs = card.querySelectorAll('[data-ca-tab]');
    for (var ti = 0; ti < tabs.length; ti++) {
      tabs[ti].addEventListener('click', function (e) {
        e.stopPropagation();
        CTX_AUDIT_STATE.tab = this.getAttribute('data-ca-tab') || 'waste';
        CTX_AUDIT_STATE.expandedIdx = -1;
        ctxAuditCardRender(card);
        ctxAuditCardPlace(card);
      });
    }
    var sorts = card.querySelectorAll('[data-ca-sort]');
    for (var si = 0; si < sorts.length; si++) {
      sorts[si].addEventListener('click', function (e) {
        e.stopPropagation();
        CTX_AUDIT_STATE.sort = this.getAttribute('data-ca-sort') || 'waste';
        ctxAuditCardRender(card);
        ctxAuditCardPlace(card);
      });
    }
    var chk = card.querySelector('[data-ca-unused]');
    if (chk) {
      chk.addEventListener('change', function (e) {
        e.stopPropagation();
        CTX_AUDIT_STATE.onlyUnused = Boolean(this.checked);
        ctxAuditCardRender(card);
        ctxAuditCardPlace(card);
      });
    }
    var injModes = card.querySelectorAll('[data-ca-injmode]');
    for (var mi = 0; mi < injModes.length; mi++) {
      injModes[mi].addEventListener('click', function (e) {
        e.stopPropagation();
        CTX_AUDIT_STATE.injMode = this.getAttribute('data-ca-injmode') || 'grouped';
        CTX_AUDIT_STATE.expandedIdx = -1;
        ctxAuditCardRender(card);
        ctxAuditCardPlace(card);
      });
    }
    var injBtns = card.querySelectorAll('[data-ca-inj-idx]');
    for (var ii = 0; ii < injBtns.length; ii++) {
      injBtns[ii].addEventListener('click', function (e) {
        e.stopPropagation();
        var idx = parseInt(this.getAttribute('data-ca-inj-idx'), 10);
        CTX_AUDIT_STATE.expandedIdx = (CTX_AUDIT_STATE.expandedIdx === idx) ? -1 : idx;
        ctxAuditCardRender(card);
        ctxAuditCardPlace(card);
      });
    }
  }

  function ctxAuditCardOpen(tab) {
    if (tab === 'waste' || tab === 'inject') CTX_AUDIT_STATE.tab = tab;
    if (typeof subCardClose === 'function') subCardClose();
    if (typeof bgqCardClose === 'function') bgqCardClose();
    if (typeof cmpPanelClose === 'function') cmpPanelClose();
    if (typeof cmpSubmitCardClose === 'function') cmpSubmitCardClose();
    var card = ctxAuditCardBuild();
    ctxAuditCardRender(card);
    zpFloatRaise(card);   // v0.21.3: raise above any same-tier floater created after the last open
    card.classList.add('open');
    ctxAuditCardPlace(card);
  }

  function ctxAuditCardClose() {
    var card = document.getElementById('zprism-ctx-audit-card');
    if (card) card.classList.remove('open');
  }

  function ctxAuditCardToggle(tab) {
    var card = document.getElementById('zprism-ctx-audit-card');
    if (card && card.classList.contains('open') && (!tab || CTX_AUDIT_STATE.tab === tab)) {
      ctxAuditCardClose();
    } else {
      ctxAuditCardOpen(tab || CTX_AUDIT_STATE.tab);
    }
  }

  function ctxAuditRefreshIfOpen() {
    var card = document.getElementById('zprism-ctx-audit-card');
    if (!card || !card.classList.contains('open')) return;
    ctxAuditCardRender(card);
    ctxAuditCardPlace(card);
  }
