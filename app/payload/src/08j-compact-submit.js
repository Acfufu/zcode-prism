  /* ---- compaction submit flow (v0.21.1, C-case) -------------------------
   * "Confirm-to-submit" on top of 08i's badge/panel (poc/compact-submit-
   * preview/c-hybrid.html, user-picked C): the badge becomes an action
   * entry (idle/warn click → centered confirm card), the compaction panel
   * gains a fourth section (full-width CTA → inline confirm bar), and both
   * entries funnel into ONE submit channel.
   *
   * Submit channel (clean-room re-implementation of the upstream plugin's
   * approach, from public DOM/fiber observation only):
   *   1. Primary: the fiber `memoizedProps` on the host context-usage
   *      trigger button carries the SessionPane's programmatic compaction
   *      entry `onSendCompressionCommand("/compact")` — same chain as
   *      typing /compact by hand, leaves the composer untouched, queues
   *      behind a streaming turn. Resolved ONCE at card-open time (the
   *      trigger may be unmounted by Radix by confirm time; re-resolving
   *      then would degrade to "nearest to viewport top-left" and could
   *      hit the wrong pane in split view).
   *   2. Fallback (fiber channel missing): the official E2E bridge
   *      `__zcodeLexicalInputE2E.setText("/compact")` + composer send
   *      button. Lexical contenteditable direct DOM writes do NOT reach
   *      EditorState, so the fallback always goes through the bridge, and
   *      it is gated: stop button visible / send disabled / draft non-empty
   *      → refuse with a red error, leaving no residue.
   * Red lines honored: never synthesizes Escape (card closes via outside
   * pointerdown + cancel button), never touches composer drafts outside
   * the gated fallback, errors never silent (card stays open, red text).
   * New mountables swept symmetrically: #zprism-compact-submit +
   * [data-zp-cmp-submit] (01-core zpSweepStale + daemon UNMOUNT_SNIPPET).
   * v0.21.2 stacking: the card anchors to the vial popover via 08i's
   * cmpStackPlace (right-aligned inside the pop span, hanging below the
   * header) and COEXISTS with the panel — cmpPanelOpen no longer closes
   * this card, so the 「查看压缩面板」 link keeps it underneath. */
  var CMP_SUBMIT_FIBER_DEPTH = 60;
  var CMP_SUBMIT_STATE = { wired: false, card: null, anchor: null, fn: null, pulseUntil: 0 };

  var CMP_SUBMIT_CSS =
    '#zprism-compact-submit{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;' +
    'width:min(420px,calc(100vw - 20px));padding:14px 16px 14px;border-radius:14px;' +
    'font:11.5px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'font-variant-numeric:tabular-nums;color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);' +
    'box-shadow:var(--zp-pop-shadow,0 18px 48px rgba(0,0,0,.48));' +
    'backdrop-filter:blur(18px) saturate(1.2);-webkit-backdrop-filter:blur(18px) saturate(1.2);' +
    'user-select:none;-webkit-user-select:none}' +
    '#zprism-compact-submit.open{display:grid;gap:8px}' +
    '#zprism-compact-submit .zp-cs-title{font-size:12.5px;font-weight:700}' +
    '#zprism-compact-submit .zp-cs-body{font-size:11.5px;line-height:1.55}' +
    '#zprism-compact-submit .zp-cs-body b{font-weight:700;font-variant-numeric:tabular-nums}' +
    '#zprism-compact-submit .zp-cs-hint{font-size:10.5px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
    '#zprism-compact-submit .zp-cs-err{display:none;font-size:11px;color:var(--color-destructive,#ef4444)}' +
    '#zprism-compact-submit .zp-cs-err.on{display:block}' +
    '#zprism-compact-submit .zp-cs-link{all:unset;box-sizing:border-box;font-size:11px;font-weight:600;cursor:pointer;' +
    'width:fit-content;color:var(--color-brand,#2dd4bf)}' +
    '#zprism-compact-submit .zp-cs-link:hover{text-decoration:underline}' +
    '#zprism-compact-submit .zp-cs-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:2px}' +
    '#zprism-compact-submit button.zp-cs-btn{all:unset;box-sizing:border-box;cursor:pointer;padding:5px 14px;' +
    'border-radius:8px;font-size:11.5px;font-weight:600;' +
    'color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 16%,transparent)}' +
    '#zprism-compact-submit button.zp-cs-btn:hover{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 13%,transparent)}' +
    '#zprism-compact-submit button.zp-cs-btn.primary{color:var(--color-background,#0a0a0a);' +
    'background:var(--color-brand,#2dd4bf);border-color:transparent}' +
    '#zprism-compact-submit button.zp-cs-btn.primary:disabled{opacity:.55;cursor:default}' +
    '#zprism-compact-submit button.zp-cs-btn.danger{color:var(--color-background,#0a0a0a);' +
    'background:var(--color-destructive,#ef4444);border-color:transparent}' +
    /* panel fourth section: full-width CTA + inline confirm bar */
    '#zprism-compact-card .zp-cs-secwrap{display:grid;gap:8px;margin-top:2px;padding-top:8px;' +
    'border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent)}' +
    '#zprism-compact-card .zp-cs-cta{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:8px;' +
    'width:100%;cursor:pointer;padding:8px 12px;border-radius:10px;font-size:12px;font-weight:700;' +
    'color:var(--color-background,#0a0a0a);background:var(--color-brand,#2dd4bf);' +
    'justify-content:center}' +
    '#zprism-compact-card .zp-cs-cta:hover{filter:brightness(1.08)}' +
    '#zprism-compact-card .zp-cs-inline{display:none;gap:6px;padding:8px 9px;border-radius:10px;' +
    'font-size:11px;line-height:1.5;' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-destructive,#ef4444) 24%,transparent)}' +
    '#zprism-compact-card .zp-cs-inline.on{display:grid}' +
    '#zprism-compact-card .zp-cs-inline .zp-cs-ierr{display:none;font-size:10.5px;color:var(--color-destructive,#ef4444)}' +
    '#zprism-compact-card .zp-cs-inline .zp-cs-ierr.on{display:block}' +
    '#zprism-compact-card .zp-cs-inline .zp-cs-ifoot{display:flex;justify-content:flex-end;gap:8px}' +
    '#zprism-compact-card button.zp-cs-btn{all:unset;box-sizing:border-box;cursor:pointer;padding:4px 12px;' +
    'border-radius:8px;font-size:11px;font-weight:600;color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 16%,transparent)}' +
    '#zprism-compact-card button.zp-cs-btn.danger{color:var(--color-background,#0a0a0a);background:var(--color-destructive,#ef4444);border-color:transparent}' +
    '#zprism-compact-card button.zp-cs-btn.danger:disabled{opacity:.55;cursor:default}' +
    '@media (max-width:440px){#zprism-compact-submit{width:calc(100vw - 20px);padding:12px 13px}}';

  /* ---- submit channel ---------------------------------------------------- */

  /* fiber walker: nearest visible trigger button by rect-center distance
   * (hidden panes excluded — split view picks each pane's own fiber) */
  function cmpSubmitNearest(anchorEl, sel) {
    var list = [], r0 = null;
    try {
      list = document.querySelectorAll(sel);
      r0 = anchorEl && anchorEl.getBoundingClientRect ? anchorEl.getBoundingClientRect() : null;
    } catch (e) { return null; }
    var best = null, bd = Infinity;
    var cx = r0 ? r0.left + r0.width / 2 : 0;
    var cy = r0 ? r0.top + r0.height / 2 : 0;
    for (var i = 0; i < list.length; i++) {
      var r = null;
      try { r = list[i].getBoundingClientRect(); } catch (e2) {}
      if (!r || r.width <= 0 || r.height <= 0) continue;
      var dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy;
      var d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = list[i]; }
    }
    return best;
  }

  /* walk __reactFiber$ .return up to CMP_SUBMIT_FIBER_DEPTH looking for a
   * memoizedProps[prop] function (SessionPane programmatic entry residue) */
  function cmpSubmitFiberProp(el, prop) {
    try {
      var ks = Object.keys(el), fk = '';
      for (var i = 0; i < ks.length; i++) {
        if (ks[i].indexOf('__reactFiber$') === 0) { fk = ks[i]; break; }
      }
      if (!fk) return null;
      var f = el[fk], n = 0;
      while (f && n++ < CMP_SUBMIT_FIBER_DEPTH) {
        if (f.memoizedProps && typeof f.memoizedProps[prop] === 'function') return f.memoizedProps[prop];
        f = f.return;
      }
    } catch (e) {}
    return null;
  }

  /* resolve the primary submit fn — called ONLY at card-open time */
  function cmpSubmitResolve(anchorEl) {
    CMP_SUBMIT_STATE.fn = null;
    try {
      var trig = cmpSubmitNearest(anchorEl, '[data-testid="chat-context-usage-trigger"]');
      CMP_SUBMIT_STATE.fn = trig ? cmpSubmitFiberProp(trig, 'onSendCompressionCommand') : null;
    } catch (e) { CMP_SUBMIT_STATE.fn = null; }
  }

  /* composer truth helpers for the fallback gate (and busy error) */
  function cmpSubmitComposer() {
    try { return document.querySelector('[data-testid="v4-composer-input"]'); } catch (e) { return null; }
  }
  function cmpSubmitBusyHost() {
    try { return !!document.querySelector('[data-testid="v4-stop"]'); } catch (e) { return false; }
  }

  /* submit: returns '' on success, else an i18n error string.
   * Primary = cached fiber fn("/compact"); fallback = E2E bridge + send. */
  function cmpSubmitSend() {
    if (cmpSubmitBusyHost()) return uiT('cmpSubmitErrBusy');
    if (CMP_SUBMIT_STATE.fn) {
      try { CMP_SUBMIT_STATE.fn('/compact'); return ''; } catch (e) { CMP_SUBMIT_STATE.fn = null; }
    }
    var input = cmpSubmitComposer();
    var api = null;
    try { api = input ? input.__zcodeLexicalInputE2E : null; } catch (e) {}
    if (input && api && input.getAttribute('data-e2e-lexical-bridge') === 'ready') {
      try {
        var send = document.querySelector('[data-testid="v4-composer-send"]');
        if (!send || send.disabled) return uiT('cmpSubmitErrSend');
        var draft = '';
        try { draft = String(api.getText() || ''); } catch (e2) {}
        if (draft.replace(/\s+/g, '')) return uiT('cmpSubmitErrDraft');
        api.setText('/compact');
        send.click();
        return '';
      } catch (e3) { return uiT('cmpSubmitErrRetry'); }
    }
    return uiT('cmpSubmitErrChannel');
  }

  /* ---- confirm card (body-mounted, outside-pointerdown close) ------------ */

  function cmpSubmitCardEnsure() {
    cmpSubmitWireOutsideClose();   // outside-pointerdown close guard (lazy, once)
    var card = document.getElementById('zprism-compact-submit');
    if (card) return card;
    if (!document.getElementById('zprism-compact-submit-style')) {
      var st = document.createElement('style');
      st.id = 'zprism-compact-submit-style';
      st.textContent = CMP_SUBMIT_CSS;
      document.documentElement.appendChild(st);
    }
    card = document.createElement('div');
    card.id = 'zprism-compact-submit';
    card.setAttribute('data-zp-cmp-submit', '1');
    document.documentElement.appendChild(card);
    card.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    return card;
  }

  function cmpSubmitUsage() {
    /* used/total truth from the nearest trigger's aria-label (same source
     * 08b uses for the vial header); falls back to the vial ctx values */
    var trig = null;
    try { trig = cmpSubmitNearest(document.getElementById('zprism-vial-pop'), '[data-testid="chat-context-usage-trigger"]'); } catch (e) {}
    var label = trig ? String(trig.getAttribute('aria-label') || '') : '';
    var m = label.match(/([\d,，]+)\s*\/\s*(?:总量\s*)?([\d,，]+)/) ||
            label.match(/([\d,]+)\s+of\s+([\d,]+)/i);
    if (m) {
      return {
        used: m[1].replace(/[，,]/g, ''),
        total: m[2].replace(/[，,]/g, ''),
        real: true,
      };
    }
    var c = ctxData;
    if (c && c.capacity > 0) {
      return { used: c.tokens.toLocaleString('en-US'), total: c.capacity.toLocaleString('en-US'), real: false };
    }
    return null;
  }

  function cmpSubmitCardRender(card) {
    var u = cmpSubmitUsage();
    var body = u
      ? uiTF('cmpSubmitBody', { used: u.used, total: u.total })
      : uiT('cmpSubmitBodyPlain');
    var html = '<div class="zp-cs-title">' + wbEsc(uiT('cmpSubmitTitle')) + '</div>' +
      '<div class="zp-cs-body"><b>' + wbEsc(uiT('cmpSubmitBody').split('.')[0].replace('{used}', u ? u.used : '—').replace('{total}', u ? u.total : '—')) + '</b>' +
      '<span>' + wbEsc(uiT('cmpSubmitBodyPlain')) + '</span></div>' +
      '<div class="zp-cs-hint">' + wbEsc(uiT('cmpSubmitHint')) + '</div>' +
      '<div class="zp-cs-err" data-zp-cs-err></div>' +
      '<a class="zp-cs-link" href="javascript:void(0)" data-zp-cs-link>' + wbEsc(uiT('cmpSubmitPanelLink')) + '</a>' +
      '<div class="zp-cs-foot"><button type="button" class="zp-cs-btn" data-zp-cs-cancel>' + wbEsc(uiT('cmpSubmitCancel')) + '</button>' +
      '<button type="button" class="zp-cs-btn primary" data-zp-cs-ok>' + wbEsc(uiT('cmpSubmitConfirm')) + '</button></div>';
    card.innerHTML = html;
    var ok = card.querySelector('[data-zp-cs-ok]');
    var cancel = card.querySelector('[data-zp-cs-cancel]');
    var link = card.querySelector('[data-zp-cs-link]');
    var err = card.querySelector('[data-zp-cs-err]');
    if (ok) ok.addEventListener('click', function () {
      if (ok.disabled) return;
      ok.disabled = true;
      var fail = cmpSubmitSend();
      if (fail) {
        ok.disabled = false;
        err.textContent = fail;
        err.classList.add('on');
        return;
      }
      cmpSubmitCardClose();
      cmpBadgePulseBusy();
    });
    if (cancel) cancel.addEventListener('click', function (e) { e.stopPropagation(); cmpSubmitCardClose(); });
    if (link) link.addEventListener('click', function (e) {
      e.stopPropagation();
      /* v0.21.2 stacking: keep this card open underneath the panel — the
       * panel renders on top (later DOM order) and both close independently */
      cmpPanelOpen();
    });
  }

  function cmpSubmitCardOpen() {
    if (typeof ctxAuditCardClose === 'function') ctxAuditCardClose();
    var card = cmpSubmitCardEnsure();
    CMP_SUBMIT_STATE.card = card;
    CMP_SUBMIT_STATE.anchor = null;
    cmpSubmitResolve(document.getElementById('zprism-vial-pop'));   // fiber fn resolved ONCE at open time
    cmpSubmitCardRender(card);
    zpFloatRaise(card);   // v0.21.3: symmetric raise — re-opening the card paints it above the panel again
    card.classList.add('open');
    /* stack on the vial popover (08i cmpStackPlace): right-aligned inside
     * the pop span, hanging below its header — not viewport-center */
    if (typeof cmpStackPlace === 'function') cmpStackPlace(card);
  }

  function cmpSubmitCardClose() {
    var card = document.getElementById('zprism-compact-submit');
    if (card) card.classList.remove('open');
    CMP_SUBMIT_STATE.card = null;
    CMP_SUBMIT_STATE.anchor = null;
    CMP_SUBMIT_STATE.fn = null;
  }

  function cmpSubmitCardToggle() {
    var card = document.getElementById('zprism-compact-submit');
    if (card && card.classList.contains('open')) cmpSubmitCardClose();
    else cmpSubmitCardOpen();
  }

  /* outside pointerdown closes the confirm card — same lazy-wire pattern as
   * 08i (no extra document listener on a same-generation touch()) */
  function cmpSubmitWireOutsideClose() {
    if (CMP_SUBMIT_STATE.wired) return;
    CMP_SUBMIT_STATE.wired = true;
    zpAddListener(document, 'pointerdown', function (e) {
      var card = document.getElementById('zprism-compact-submit');
      if (!card || !card.classList.contains('open')) return;
      if (card.contains(e.target)) return;
      var pop = document.getElementById('zprism-vial-pop');
      var badge = document.querySelector('#zprism-vial-pop [data-zp-cmp-badge]');
      if (badge && badge.contains(e.target)) return;
      if (pop && pop.contains(e.target)) return;
      /* stacked sibling: the compaction panel rides on the same pop —
       * a pointerdown on it must not close this card (08i mirrors) */
      var panel = document.getElementById('zprism-compact-card');
      if (panel && panel.contains(e.target)) return;
      cmpSubmitCardClose();
    }, true);
    zpAddDisposer(function () { CMP_SUBMIT_STATE.wired = false; });
  }

  /* ---- panel fourth section ---------------------------------------------- */

  /* inject the CTA row into the compaction panel history section's tail;
   * called from 08i cmpPanelRender via cmpSubmitPanelSection(card) */
  function cmpSubmitPanelSection(card) {
    if (!card) return;
    var old = card.querySelector('[data-zp-cs-sec]');
    if (old) old.remove();
    var sec = document.createElement('div');
    sec.className = 'zp-cp-row';
    sec.style.display = 'block';
    /* all data-zp-cs-* hooks ride on innerHTML inside #zprism-compact-card
     * (removed wholesale with the card) — no setAttribute, keeping the
     * sweep-ratchet attr inventory untouched */
    sec.innerHTML = '<div data-zp-cs-sec="1" class="zp-cs-secwrap">' +
      '<button type="button" class="zp-cs-cta" data-zp-cs-cta>' + wbEsc(uiT('cmpSubmitCta')) + '</button>' +
      '<div class="zp-cs-inline" data-zp-cs-inline>' +
      '<div>' + wbEsc(uiT('cmpSubmitInlineAsk')) + '</div>' +
      '<div class="zp-cs-ierr" data-zp-cs-ierr></div>' +
      '<div class="zp-cs-ifoot"><button type="button" class="zp-cs-btn" data-zp-cs-icancel>' + wbEsc(uiT('cmpSubmitCancel')) + '</button>' +
      '<button type="button" class="zp-cs-btn danger" data-zp-cs-iok>' + wbEsc(uiT('cmpSubmitInlineOk')) + '</button></div></div></div>';
    card.appendChild(sec);
    sec = sec.querySelector('[data-zp-cs-sec]');
    var cta = sec.querySelector('[data-zp-cs-cta]');
    var bar = sec.querySelector('[data-zp-cs-inline]');
    var ierr = sec.querySelector('[data-zp-cs-ierr]');
    var iok = sec.querySelector('[data-zp-cs-iok]');
    var icancel = sec.querySelector('[data-zp-cs-icancel]');
    if (cta) cta.addEventListener('click', function (e) {
      e.stopPropagation();
      cmpSubmitResolve(document.getElementById('zprism-compact-card'));
      bar.classList.add('on');
      ierr.classList.remove('on');
      if (iok) iok.disabled = false;
    });
    if (icancel) icancel.addEventListener('click', function (e) {
      e.stopPropagation();
      bar.classList.remove('on');
      ierr.classList.remove('on');
    });
    if (iok) iok.addEventListener('click', function () {
      if (iok.disabled) return;
      iok.disabled = true;
      var fail = cmpSubmitSend();
      if (fail) {
        iok.disabled = false;
        ierr.textContent = fail;
        ierr.classList.add('on');
        return;
      }
      bar.classList.remove('on');
      ierr.classList.remove('on');
      cmpBadgePulseBusy();
    });
  }

  /* ---- badge click rewiring ----------------------------------------------- */

  /* the 08i badge click opens the panel; C-case: idle/warn click opens the
   * confirm card instead. 08i keeps calling cmpPanelToggle for busy/live
   * states and the panel's own ⚙-adjacent entries. */
  function cmpSubmitBadgeClick(e, refs) {
    e.stopPropagation();
    var pct = ctxData ? ctxPct(ctxData) : 0;
    var st = cmpBadgeState(compactData, pct);
    if (st === 'busy' || st === 'live') { cmpPanelToggle(); return; }
    cmpSubmitCardToggle();
  }

  /* busy pulse for the simulated submit: the real host compaction pushes a
   * running event via setCompaction; the local pulse covers the gap between
   * submit and the next data push so the badge never lies idle after a
   * confirmed submit. Cleared by the next real data push (cmpOnDataPush). */
  var CMP_SUBMIT_PULSE_MS = 240000;   // 4 min: longest expected compaction
  function cmpBadgePulseBusy() {
    CMP_SUBMIT_STATE.pulseUntil = Date.now() + CMP_SUBMIT_PULSE_MS;
    var pop = document.getElementById('zprism-vial-pop');
    if (pop && pop._zpvc) cmpBadgeSync(pop._zpvc);
    vialRefreshOpenPop();
  }
  function cmpBadgePulseActive() {
    return CMP_SUBMIT_STATE.pulseUntil && Date.now() <= CMP_SUBMIT_STATE.pulseUntil;
  }
