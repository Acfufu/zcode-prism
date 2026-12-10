  /* ---- compaction badge + panel (v0.21) --------------------------------
   * Host-reported context compaction lifecycle, clean-room over the data
   * plane's fetchCompactions() (daemon push `compact` + GET /session).
   * Surfaces:
   *   • A badge — 4-state pill after the popover title (08b skeleton hook):
   *     idle gray (always-on panel entry), warn amber (fill ≥ warn line),
   *     busy dashed (an event row timelineStatus=running), done teal flash
   *     (≤4s after a completed event) then back to idle/warn.
   *   • Warn-line mark — the cbar's .zp-vc-mark80 moves to the configured
   *     warn fraction (80/90/95/off) instead of the hard-coded 80%.
   *   • Panel — #zprism-compact-card floating card (mirrors 08d glass shell):
   *     read-only host threshold row, warn-line seg (localStorage, visual
   *     only), history list. Opened from the badge / cache-tab cards.
   *   • Stacking (v0.21.2) — confirm card (08j) + panel anchor to the vial
   *     popover itself via cmpStackPlace: right-hugging INSIDE the pop's
   *     horizontal span, hanging just below its header block and extending
   *     past its bottom edge; they coexist (opening one never closes the
   *     other, last-opened paints on top) and the pop stays open beneath.
   *   • Cache-tab event card + "all compactions" link live in 08h and call
   *     cmpOpen() / cmpPanelHistoryHtml() exported below.
   * Red lines honored: never synthesizes Escape (panel closes via outside
   * pointerdown), never writes /compact into the composer, threshold is
   * read-only display truth. */
  var CMP_DONE_FLASH_MS = 4000;   // done-flash window after the latest event
  var CMP_RECENT_Hms = 4 * 3600 * 1000; // "recent" window for badge/cards
  var CMP_LS_WARN = 'zprism.cmpWarn.v1';

  var CMP_CSS =
    '#zprism-vial-pop .zp-vc-cmpbadge{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;' +
    'gap:4px;padding:1px 8px;border-radius:999px;font-size:10.5px;font-weight:700;cursor:pointer;' +
    'white-space:nowrap;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 16%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 6%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cmpbadge.warn{color:var(--color-warning,#f59e0b);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 13%,transparent)}' +
    '#zprism-vial-pop .zp-vc-cmpbadge.busy{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent);' +
    'border-style:dashed;animation:zpCmpPulse 1.2s ease-in-out infinite}' +
    '#zprism-vial-pop .zp-vc-cmpbadge.live{color:var(--color-brand,#2dd4bf);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 13%,transparent)}' +
    '@keyframes zpCmpPulse{50%{opacity:.45}}' +
    '#zprism-compact-card{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;' +
    'width:min(476px,calc(100vw - 20px));padding:12px 14px 13px;border-radius:14px;' +
    'font:11.5px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'font-variant-numeric:tabular-nums;color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);' +
    'box-shadow:var(--zp-pop-shadow,0 18px 48px rgba(0,0,0,.48));' +
    'backdrop-filter:blur(18px) saturate(1.2);-webkit-backdrop-filter:blur(18px) saturate(1.2);' +
    'user-select:none;-webkit-user-select:none}' +
    '#zprism-compact-card.open{display:grid;gap:6px}' +
    '#zprism-compact-card .zp-cp-head{display:flex;align-items:center;justify-content:space-between}' +
    '#zprism-compact-card .zp-cp-title{font-size:12px;font-weight:700}' +
    '#zprism-compact-card .zp-cp-x{all:unset;box-sizing:border-box;width:22px;height:22px;border-radius:999px;' +
    'cursor:pointer;font-size:11px;text-align:center;line-height:22px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 60%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-compact-card .zp-cp-x:hover{color:var(--color-foreground,#e5e5e5);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 50%,transparent)}' +
    '#zprism-compact-card .zp-cp-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:5px 0}' +
    '#zprism-compact-card .zp-cp-row + .zp-cp-row{border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent)}' +
    '#zprism-compact-card .zp-cp-lab{font-size:12px;font-weight:600}' +
    '#zprism-compact-card .zp-cp-hint{font-size:10.5px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent);margin-top:1px}' +
    '#zprism-compact-card .zp-cp-segs{display:inline-flex;gap:2px;padding:2px;border-radius:9px;flex-shrink:0;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 6%,transparent)}' +
    '#zprism-compact-card .zp-cp-segs button{all:unset;box-sizing:border-box;padding:3px 10px;border-radius:7px;' +
    'font-size:11px;cursor:pointer;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 60%,transparent)}' +
    '#zprism-compact-card .zp-cp-segs button:hover{color:var(--color-foreground,#e5e5e5)}' +
    '#zprism-compact-card .zp-cp-segs button.on{color:var(--color-foreground,#e5e5e5);font-weight:600;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-compact-card .zp-cp-val{font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;padding:2px 9px;' +
    'border-radius:999px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 78%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-compact-card .zp-cp-list{display:grid;gap:5px;align-content:start;max-height:196px;overflow-y:auto;padding-right:2px}' +
    '#zprism-compact-card .zp-cp-list::-webkit-scrollbar{width:4px}' +
    '#zprism-compact-card .zp-cp-list::-webkit-scrollbar-thumb{border-radius:99px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 18%,transparent)}' +
    '#zprism-compact-card .zp-cp-empty{font-size:11px;padding:8px 9px;border-radius:9px;text-align:center;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
    'border:1px dashed color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '@media (max-width:440px){#zprism-compact-card{width:calc(100vw - 20px);padding:10px 11px}#zprism-compact-card .zp-cp-row{flex-wrap:wrap}}';

  var CMP_STATE = { lastDoneAt: 0, wired: false };

  function cmpWarnPct() {
    try {
      var v = localStorage.getItem(CMP_LS_WARN);
      if (v === '80' || v === '90' || v === '95') return parseInt(v, 10);
    } catch (e) {}
    return 90;
  }

  function cmpWarnOff() {
    try { return localStorage.getItem(CMP_LS_WARN) === 'off'; } catch (e) { return false; }
  }

  function cmpSetWarn(v) {
    try { localStorage.setItem(CMP_LS_WARN, String(v)); } catch (e) {}
  }

  /* latest event helper: events are newest-first from the data plane */
  function cmpLatest(cp) {
    return (cp && Array.isArray(cp.events) && cp.events.length) ? cp.events[0] : null;
  }

  function cmpBadgeState(cp, fillPct) {
    var ev = cmpLatest(cp);
    if (ev && ev.running) return 'busy';
    /* local submit pulse (08j C-case): confirmed submit → busy until the
     * next real data push arrives with the actual running/completed row */
    if (typeof cmpBadgePulseActive === 'function' && cmpBadgePulseActive()) return 'busy';
    if (ev && ev.at && ev.status === 'completed' && Date.now() - ev.at <= CMP_DONE_FLASH_MS) return 'live';
    var warn = cmpWarnPct();
    if (!cmpWarnOff() && fillPct >= warn) return 'warn';
    return 'idle';
  }

  function cmpFmtTokShort(n) {
    if (n == null || !isFinite(n) || n <= 0) return '—';
    if (n >= 1000000) return (n / 1e6).toFixed(n % 1e6 ? 2 : 0) + 'M';
    if (n >= 1000) return Math.round(n / 1000) + 'K';
    return String(n);
  }

  function cmpEvtKind(ev) {
    var t = String(ev && ev.trigger || '');
    if (t === 'auto') return 'cmpEvtAuto';
    if (t === 'manual') return 'cmpEvtManual';
    if (t === 'reactive') return 'cmpEvtReactive';
    if (t === 'partial') return 'cmpEvtPartial';
    if (t === 'session_memory') return 'cmpEvtMemory';
    return 'cmpEvtAuto';
  }

  function cmpEvtTone(ev) {
    var t = String(ev && ev.trigger || '');
    if (t === 'reactive') return 'red';
    if (t === 'manual') return 'ok';
    return 'warn';
  }

  function cmpRelTime(at) {
    if (at == null || !isFinite(at)) return '';
    var diff = Date.now() - at;
    if (diff < 0 || diff > 604800000) {
      var d = new Date(at);
      return (d.getMonth() + 1) + '-' + d.getDate();
    }
    if (diff < 60000) return 'now';
    if (diff < 3600000) return Math.floor(diff / 60000) + 'm';
    if (diff < 86400000) return Math.floor(diff / 3600000) + 'h';
    return Math.floor(diff / 86400000) + 'd';
  }

  function cmpFmtDur(ms) {
    if (ms == null || !isFinite(ms) || ms <= 0) return '';
    if (ms < 60_000) return (ms / 1000).toFixed(1) + 's';
    return Math.floor(ms / 60_000) + 'm' + Math.round((ms % 60_000) / 1000) + 's';
  }

  /* shared event-card html — used by the panel list AND the cache-tab card */
  function cmpEvtCardHtml(ev) {
    var tone = cmpEvtTone(ev);
    var cls = tone === 'ok' ? 'ok' : '';
    var style = tone === 'red'
      ? ' style="background:color-mix(in srgb,var(--color-destructive,#ef4444) 8%,transparent);' +
        'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 22%,transparent)"'
      : '';
    var tCol = tone === 'red' ? ' style="color:var(--color-destructive,#ef4444)"' : '';
    var arrow = ev.preTokens != null && ev.postTokens != null
      ? cmpFmtTokShort(ev.preTokens) + ' ' + uiT('cmpBadgeDoneArrow') + ' ' + cmpFmtTokShort(ev.postTokens)
      : null;
    var icon = ev.running ? '◌' : (cmpEvtTone(ev) === 'ok' ? '✋' : (tone === 'red' ? '⚠' : '↓'));
    var tHtml = ev.running
      ? wbEsc(uiT('cmpEvtRunning'))
      : wbEsc(icon + ' ' + (arrow || uiT('cmpEvtRunning')));
    var dParts = [];
    dParts.push(wbEsc(uiT(cmpEvtKind(ev))));
    if (ev.summarizedMessages != null) dParts.push(wbEsc(cmpFmtTokShort(ev.summarizedMessages)) + uiT('cmpEvtMsgsSuffix'));
    var dur = cmpFmtDur(ev.durationMs);
    if (dur) dParts.push('<b>' + wbEsc(dur) + '</b>');
    if (ev.reason && ev.reason !== 'context_limit') dParts.push(wbEsc(uiTF('cmpEvtReasonOther', { reason: ev.reason })));
    else if (ev.reason === 'context_limit') dParts.push(wbEsc(uiT('cmpEvtReasonCtx')));
    var rel = cmpRelTime(ev.at);
    var drop = (ev.preTokens > 0 && ev.postTokens != null)
      ? '−' + Math.max(0, Math.min(100, Math.round((1 - ev.postTokens / ev.preTokens) * 100))) + '%'
      : '';
    return '<div class="zp-vc-cevt ' + cls + '"' + style + (ev.running ? ' data-zp-cmp-running="1"' : '') + '>' +
      '<span class="t"' + tCol + '>' + tHtml + '</span>' +
      '<span class="d">' + dParts.join(' · ') + '</span>' +
      '<span class="g">' + wbEsc((rel ? rel + (drop ? ' · ' : '') : '') + drop) + '</span></div>';
  }

  function cmpPanelHistoryHtml(cp) {
    var evs = (cp && Array.isArray(cp.events)) ? cp.events : [];
    if (!evs.length) return '<div class="zp-cp-empty">' + wbEsc(uiT('cmpHistoryEmpty')) + '</div>';
    return '<div class="zp-cp-list">' + evs.map(cmpEvtCardHtml).join('') + '</div>';
  }

  /* count of events inside the recent window (badge + cache-tab cards use it) */
  function cmpRecentCount(cp) {
    var evs = (cp && Array.isArray(cp.events)) ? cp.events : [];
    var n = 0;
    for (var i = 0; i < evs.length; i++) {
      if (evs[i].at != null && Date.now() - evs[i].at <= CMP_RECENT_Hms) n++;
      else if (evs[i].running) n++;
    }
    return n;
  }

  /* ---- badge (08b title row) ------------------------------------------- */

  function cmpBadgeEnsure(refs) {
    // re-attach whenever the stored node is gone: renderVialPop writes
    // r.title.textContent on every cycle, which wipes children — a stale
    // ref must not shadow the (re)mount, or the badge shows only one frame
    if (!refs || !refs.title) return null;
    if (refs.cmpBadge && refs.cmpBadge.isConnected &&
        refs.cmpBadge.parentElement === refs.title) return refs.cmpBadge;
    if (!document.getElementById('zprism-compact-style')) {
      var st = document.createElement('style');
      st.id = 'zprism-compact-style';
      st.textContent = CMP_CSS;
      document.documentElement.appendChild(st);
    }
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'zp-vc-cmpbadge';
    b.setAttribute('data-zp-cmp-badge', '1');
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      /* v0.21.1 C-case: 08j reroutes idle/warn clicks to the confirm card;
       * busy/live fall back to the info panel. Direct call — the function
       * is defined in 08j which always loads with this module set. */
      if (typeof cmpSubmitBadgeClick === 'function') { cmpSubmitBadgeClick(e, refs); return; }
      cmpPanelToggle();
    });
    refs.title.appendChild(b);
    refs.cmpBadge = b;
    return b;
  }

  function cmpBadgeSync(refs) {
    var b = cmpBadgeEnsure(refs);
    if (!b) return;
    var c = ctxData;
    var pct = c ? ctxPct(c) : 0;
    var st = cmpBadgeState(compactData, pct);
    b.classList.remove('warn', 'busy', 'live');
    if (st !== 'idle') b.classList.add(st);
    var ev = cmpLatest(compactData);
    var txt;
    if (st === 'busy') txt = uiT('cmpBadgeBusy');
    else if (st === 'live') {
      txt = uiT('cmpBadgeDonePrefix') +
        (ev && ev.preTokens != null && ev.postTokens != null
          ? cmpFmtTokShort(ev.preTokens) + uiT('cmpBadgeDoneArrow') + cmpFmtTokShort(ev.postTokens)
          : '');
    } else if (st === 'warn') txt = uiTF('cmpBadgeWarn', { pct: pct });
    else txt = uiT('cmpBadgeIdle');
    if (b.textContent !== txt) b.textContent = txt;
    var n = cmpRecentCount(compactData);
    b.title = (n > 0 ? uiTF('cmpHistorySession', { n: n }) : uiT('cmpBadgeIdle')) +
      ' · ' + uiT('cmpPanelTitle');
  }

  /* ---- warn-line mark (cbar .zp-vc-mark80 follows the seg) -------------- */

  function cmpWarnMarkSync(refs) {
    if (!refs || !refs.mark80) return;
    if (cmpWarnOff()) {
      refs.mark80.style.display = 'none';
      return;
    }
    refs.mark80.style.display = '';
    var left = cmpWarnPct() + '%';
    if (refs.mark80.style.left !== left) refs.mark80.style.left = left;
    refs.mark80.title = uiTF('cmpBadgeWarn', { pct: cmpWarnPct() });
  }

  /* ---- panel ------------------------------------------------------------ */

  function cmpPanelBuild() {
    cmpWireOutsideClose();
    var card = document.getElementById('zprism-compact-card');
    if (card) return card;
    if (!document.getElementById('zprism-compact-style')) {
      var st = document.createElement('style');
      st.id = 'zprism-compact-style';
      st.textContent = CMP_CSS;
      document.documentElement.appendChild(st);
    }
    card = document.createElement('div');
    card.id = 'zprism-compact-card';
    document.documentElement.appendChild(card);
    card.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    return card;
  }

  function cmpPanelRender(card) {
    var cp = compactData;
    var thr = cp && cp.threshold != null ? cp.threshold : null;
    var ev = cmpLatest(cp);
    var html = '<div class="zp-cp-head"><span class="zp-cp-title">' + wbEsc(uiT('cmpPanelTitle')) + '</span>' +
      '<button type="button" class="zp-cp-x" data-zp-cmp-x title="' + wbEsc(uiT('cmpPanelClose')) + '">✕</button></div>';
    var win = (ctxData && ctxData.capacity > 0) ? cmpFmtTokShort(ctxData.capacity) + ' tok' : '—';
    html += '<div class="zp-cp-row"><div><div class="zp-cp-lab">' + wbEsc(uiT('cmpThresholdLab')) + '</div>' +
      '<div class="zp-cp-hint">' + (thr != null && ctxData && ctxData.capacity > 0
        ? wbEsc(uiTF('cmpThresholdHint', {
            tok: thr.toLocaleString('en-US'),
            win: win,
            pct: Math.round((thr / ctxData.capacity) * 1000) / 10,
          }))
        : wbEsc(uiT('cmpThresholdNone'))) + '</div></div>' +
      (thr != null ? '<span class="zp-cp-val">' + wbEsc(cmpFmtTokShort(thr) + (ctxData && ctxData.capacity > 0
        ? ' / ' + (Math.round((thr / ctxData.capacity) * 1000) / 10) + '%' : '')) + '</span>' : '') + '</div>';
    var warn = cmpWarnPct();
    var seg = function (v, lab) {
      return '<button type="button" data-zp-warn="' + v + '" class="' +
        ((cmpWarnOff() ? 'off' : String(warn)) === v ? 'on' : '') + '">' + wbEsc(lab) + '</button>';
    };
    html += '<div class="zp-cp-row"><div><div class="zp-cp-lab">' + wbEsc(uiT('cmpWarnLineLab')) + '</div>' +
      '<div class="zp-cp-hint">' + wbEsc(uiT('cmpWarnLineHint')) + '</div></div>' +
      '<span class="zp-cp-segs" data-zp-warnsegs>' + seg('80', '80%') + seg('90', '90%') + seg('95', '95%') + seg('off', 'off') + '</span></div>';
    var n = cmpRecentCount(cp);
    html += '<div class="zp-cp-row" style="display:block"><div class="zp-cp-lab" style="margin-bottom:4px">' +
      wbEsc(uiT('cmpHistoryLab')) + ' <span style="font-weight:400;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)">' +
      wbEsc(n > 0 ? uiTF('cmpHistorySession', { n: n }) : '') + '</span></div>' +
      cmpPanelHistoryHtml(cp) + '</div>';
    card.innerHTML = html;
    var x = card.querySelector('[data-zp-cmp-x]');
    if (x) x.addEventListener('click', function (e) { e.stopPropagation(); cmpPanelClose(); });
    var segs = card.querySelector('[data-zp-warnsegs]');
    if (segs) segs.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-zp-warn]') : null;
      if (!b) return;
      e.stopPropagation();
      cmpSetWarn(b.getAttribute('data-zp-warn'));
      var pop = document.getElementById('zprism-vial-pop');
      if (pop && pop._zpvc) {
        cmpWarnMarkSync(pop._zpvc);
        cmpBadgeSync(pop._zpvc);
      }
      cmpPanelRender(card);
    });
    /* fourth section (v0.21.1 C-case): CTA + inline confirm bar, injected by
     * 08j so the panel stays informational-only when 08j is absent */
    if (typeof cmpSubmitPanelSection === 'function') cmpSubmitPanelSection(card);
  }

  /* ---- stacking placement (v0.21.2, shared with 08j) ---------------------
   * Both compact floaters stack ON the vial popover (user-picked scheme,
   * 2026-12-05): horizontally right-aligned INSIDE the pop's span — the
   * card's right edge may not stick out past the pop's right edge (the old
   * viewport-center placement clipped card text against sibling windows) —
   * vertically hanging from just below the pop's header block and allowed
   * to extend past the pop's bottom edge (mirrors the 08d sub-card hang).
   * Falls back to the old bottom-right corner when the pop is closed. */
  function cmpStackPlace(card) {
    var pop = document.getElementById('zprism-vial-pop');
    var pr = (pop && pop.style.display === 'block') ? pop.getBoundingClientRect() : null;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var cw = card.offsetWidth || Math.min(476, vw - 20);
    var ch = card.offsetHeight || 320;
    var x, y;
    if (pr && pr.width > 0) {
      /* right edges aligned, clamped so the card never pokes out of the
       * pop's left edge either (floor = pr.left: a pop-width card aligns
       * exactly, narrower cards hug right) */
      x = Math.max(pr.left, Math.min(pr.right - cw, vw - cw - 10));
      /* hang below the header row (~56px into the pop), then keep the whole
       * card on-screen; only clamp back INSIDE the pop bottom when the
       * viewport has no room below it at all */
      y = pr.top + 56;
      if (y + ch > vh - 10) {
        y = Math.max(pr.top + 44, Math.min(vh - ch - 10, pr.bottom - ch));
      }
    } else {
      x = vw - cw - 16;
      y = vh - ch - 80;
    }
    card.style.left = Math.round(Math.max(8, x)) + 'px';
    card.style.top = Math.round(Math.max(8, y)) + 'px';
  }

  function cmpPanelPlace() {
    var card = document.getElementById('zprism-compact-card');
    if (card) cmpStackPlace(card);
  }

  function cmpPanelOpen() {
    /* v0.21.2 stacking: the panel coexists with the confirm card (08j) and
     * the 08d/08g sibling cards — opening it never closes the others */
    if (typeof ctxAuditCardClose === 'function') ctxAuditCardClose();
    var card = cmpPanelBuild();
    cmpPanelRender(card);
    zpFloatRaise(card);   // v0.21.3: re-opening an already-built panel must paint above the confirm card
    card.classList.add('open');
    cmpPanelPlace();
  }

  function cmpPanelClose() {
    var card = document.getElementById('zprism-compact-card');
    if (card) card.classList.remove('open');
  }

  function cmpPanelToggle() {
    var card = document.getElementById('zprism-compact-card');
    if (card && card.classList.contains('open')) cmpPanelClose();
    else cmpPanelOpen();
  }

  function cmpPanelRefreshIfOpen() {
    var card = document.getElementById('zprism-compact-card');
    if (!card || !card.classList.contains('open')) return;
    cmpPanelRender(card);
    cmpPanelPlace();
  }

  /* outside pointerdown closes the panel (never Escape — host shortcut red line).
   * Wired lazily on first panel build, NOT at module eval: a same-version
   * touch() re-eval must not allocate an extra document listener (the
   * persist-orphan F2 zero-allocation gate counts per-generation listeners). */
  function cmpWireOutsideClose() {
    if (CMP_STATE.wired) return;
    CMP_STATE.wired = true;
    zpAddListener(document, 'pointerdown', function (e) {
      var card = document.getElementById('zprism-compact-card');
      if (!card || !card.classList.contains('open')) return;
      if (card.contains(e.target)) return;
      var pop = document.getElementById('zprism-vial-pop');
      var badge = document.querySelector('#zprism-vial-pop [data-zp-cmp-badge]');
      if (badge && badge.contains(e.target)) return;
      if (pop && pop.contains(e.target)) return;
      /* stacked siblings: the confirm card (08j) rides on the same pop —
       * a pointerdown on it must not close this panel (and 08j mirrors) */
      var sub = document.getElementById('zprism-compact-submit');
      if (sub && sub.contains(e.target)) return;
      cmpPanelClose();
    }, true);
    zpAddDisposer(function () {
      CMP_STATE.wired = false;
      CMP_STATE.lastDoneAt = 0;
    });
  }

  /* ---- data hooks -------------------------------------------------------- */

  /* called from 08b renderVialPop's chrome section (title row + warn mark) */
  function cmpSyncChrome(refs) {
    cmpBadgeSync(refs);
    cmpWarnMarkSync(refs);
    cmpPanelRefreshIfOpen();
  }

  /* called from 19-api setData after compactData assignment: a fresh push
   * with a newly completed event re-arms the done-flash window */
  function cmpOnDataPush() {
    /* a real data push ends the local submit pulse (08j C-case) */
    if (typeof cmpBadgePulseActive === 'function') CMP_SUBMIT_STATE.pulseUntil = 0;
    var ev = cmpLatest(compactData);
    if (ev && ev.status === 'completed' && ev.at && Date.now() - ev.at <= CMP_DONE_FLASH_MS) {
      CMP_STATE.lastDoneAt = ev.at;
    }
    vialRefreshOpenPop();
  }
