  /* ---- workbench: turn registry + code fold/sticky + outline + jumps ---
   * Live-calibrated anchors (2026-11-26):
   *   scroll port  [data-testid="v4-timeline"] (the overflow-y-auto list)
   *   user turn    row [data-testid^="v4-row-"] containing a
   *                [data-v4-user-input-bubble]; numeric data-row-id is stable
   *   code block   fenced code in assistant messages renders inside a
   *                per-row `diffs-container` SHADOW root (open) as a bare
   *                pre[data-file=""] directly under the shadowRoot — no
   *                Streamdown code-block wrapper in the chat surface, no
   *                header bar, and NO .line elements (the component renders
   *                a windowed gutter, so line counts are unknowable → the
   *                fold threshold is rendered HEIGHT). File-diff cards
   *                (data-file="path") have their own collapse UI: skipped.
   *                Styling crosses via adoptedStyleSheets on each shadow
   *                root (shared CSSStyleSheet, marked __zprism for unmount).
   * The timeline is VIRTUALIZED (windowed DOM + older-page pagination) and
   * the host's own turn navigator renders its dots lazily. To break through
   * virtualization, wbTimelineBridge() reads the host timeline's React fiber
   * by semantic props/hooks (virtualizedUnits/liveUnit visibleUserInputs +
   * rows fallback) to discover every loaded user turn with its exact
   * unitIndex, triggers onLoadAllOlder()/onLoadOlder() on demand when
   * canLoadOlder is true, and jumps unmounted turns via the host's native
   * scrollToQueryActionRef / virtualizer.scrollToIndex (falling back to an
   * adaptive bidirectional row-id-guided scroll search when no fiber bridge
   * is present). DOM harvesting remains active as fallback & text merger. */
  /* v0.4.2 hardening: the fold threshold is user-adjustable (HUD settings),
   * and fold state is remembered by CONTENT signature — the host rebuilds
   * diffs-container shadow roots while a turn streams (per-node state dies
   * with them), so a fold is re-applied whenever a block with the same code
   * text re-appears. Memory persists in localStorage (survives restarts),
   * FIFO-capped. Blocks with identical content fold as one. */
  var wbFoldMin = 360; // fold threshold, rendered code height in px
  var wbFoldMemo = new Set();
  /* LS is the shared source of truth: same-version payload copies can be
   * co-resident (a test's unmount/boot racing a daemon tick) and each holds
   * its own closure state — reloading both settings on every harvest makes
   * copies converge instead of fighting (one creates the bar, the next
   * removes it). */
  function wbReloadPersisted() {
    try {
      var v = parseInt(localStorage.getItem(LS_WB_FOLDMIN_KEY), 10);
      if (v >= 120 && v <= 2000) wbFoldMin = v;
    } catch (e) {}
    try {
      var arr = JSON.parse(localStorage.getItem(LS_WB_FOLDMEMO_KEY) || '[]');
      wbFoldMemo = new Set(Array.isArray(arr) ? arr.filter(function (s) { return typeof s === 'string'; }) : []);
    } catch (e) {}
  }
  wbReloadPersisted();
  function wbSetFoldMin(px) {
    px = Math.round(Number(px));
    if (!isFinite(px)) return wbFoldMin;
    wbFoldMin = Math.max(120, Math.min(2000, px));
    try { localStorage.setItem(LS_WB_FOLDMIN_KEY, String(wbFoldMin)); } catch (e) {}
    wbScheduleHarvest();
    return wbFoldMin;
  }
  function wbSig(pre) {
    // djb2 over head+tail sample plus full length (cheap, stable across
    // shadow-root rebuilds; streaming partial renders hash differently until
    // the text settles — by design)
    var t = String(pre.textContent || '');
    var s = t.slice(0, 8192) + (t.length > 8192 ? t.slice(-1024) : '');
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return h + ':' + t.length;
  }
  function wbMemoFold(sig, folded) {
    if (folded) { wbFoldMemo.delete(sig); wbFoldMemo.add(sig); } // refresh recency
    else wbFoldMemo.delete(sig);
    var keep = Array.from(wbFoldMemo);
    if (keep.length > 400) keep = keep.slice(keep.length - 400);
    wbFoldMemo = new Set(keep);
    try { localStorage.setItem(LS_WB_FOLDMEMO_KEY, JSON.stringify(keep)); } catch (e) {}
  }

  var wbTurns = new Map(); // data-row-id -> { id, text, nav?, unitIndex? }
  var wbConvKey = null;
  var wbLastJumpId = null;
  var wbHarvestTimer = 0;
  var wbBoundTimeline = null;
  var wbShadowSheet = null;
  var wbStats = { folds: 0, jumps: 0, restores: 0 };
  var wbJumpSeq = 0;
  var wbJumpTimer = 0;
  var wbJumpRaf = 0;
  var wbLoadSeq = 0;
  var wbLoadTimer = 0;
  var wbHistoryState = { key: null, loading: false, canLoadOlder: false, totalCount: 0, loadedRows: 0 };

  var wbEsc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var wbCleanText = function (s) {
    return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 90);
  };

  function wbConv() { return document.querySelector('[data-testid="conversation"]'); }
  function wbTimeline() { return document.querySelector('[data-testid="v4-timeline"]'); }

  /* Read the host timeline's React fiber by semantic prop/state shape (never
   * minified component names or fixed hook indices): exposes all loaded user
   * turns beyond the virtualized DOM window, exact virtualizer unitIndex,
   * native scrollToQueryActionRef jump, and onLoadAllOlder pagination. Fails
   * closed to null on fixtures or future host refactors so DOM-only mode works. */
  function wbTimelineBridge() {
    var tl = wbTimeline();
    if (!tl) return null;
    try {
      var keys = Object.keys(tl);
      var fk = null;
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].indexOf('__reactFiber$') === 0 || keys[i].indexOf('__reactInternalInstance$') === 0) {
          fk = keys[i];
          break;
        }
      }
      if (!fk) return null;
      var f = tl[fk];
      var found = null;
      for (var depth = 0; f && depth < 25; depth++, f = f.return) {
        var p = f.memoizedProps;
        if (p && typeof p === 'object' && Array.isArray(p.rows) &&
            ('scrollToQueryActionRef' in p || 'canLoadOlder' in p || 'onLoadAllOlder' in p || 'totalCount' in p)) {
          found = f;
          break;
        }
      }
      if (!found) return null;
      var props = found.memoizedProps;
      var unitState = null;
      var virtualizer = null;
      var h = found.memoizedState;
      for (var hi = 0; h && hi < 120; hi++, h = h.next) {
        var raw = h.memoizedState;
        var cand = Array.isArray(raw) ? raw[0] : raw;
        if (!cand || typeof cand !== 'object') continue;
        if (!unitState && Array.isArray(cand.virtualizedUnits) && ('liveUnitIndex' in cand)) {
          unitState = cand;
        }
        if (!virtualizer) {
          if (typeof cand.scrollToIndex === 'function' && typeof cand.getVirtualItems === 'function') {
            virtualizer = cand;
          } else if (cand.current && typeof cand.current === 'object' &&
              typeof cand.current.scrollToIndex === 'function' && typeof cand.current.getVirtualItems === 'function') {
            virtualizer = cand.current;
          }
        }
        if (unitState && virtualizer) break;
      }
      var stqRef = props.scrollToQueryActionRef;
      return {
        props: props,
        rows: props.rows,
        totalCount: typeof props.totalCount === 'number' ? props.totalCount : props.rows.length,
        canLoadOlder: !!props.canLoadOlder,
        loadingOlder: !!props.loadingOlder,
        onLoadOlder: typeof props.onLoadOlder === 'function' ? props.onLoadOlder : null,
        onLoadAllOlder: typeof props.onLoadAllOlder === 'function' ? props.onLoadAllOlder : null,
        scrollToQuery: stqRef && typeof stqRef.current === 'function' ? stqRef.current : null,
        unitState: unitState,
        virtualizer: virtualizer
      };
    } catch (e) {
      return null;
    }
  }

  function wbExtractBridgeTurns(bridge) {
    var out = [];
    if (!bridge) return out;
    var seen = new Set();
    try {
      var us = bridge.unitState;
      if (us && Array.isArray(us.virtualizedUnits)) {
        var pushUnit = function (u, uIdx) {
          if (!u || !Array.isArray(u.visibleUserInputs)) return;
          /* A unit can batch several prompts, so its own turnId names a prompt
           * only when the unit holds exactly one visible input — otherwise the
           * heading tree would be duplicated onto the wrong turns. */
          var visible = 0;
          for (var q = 0; q < u.visibleUserInputs.length; q++) {
            var it = u.visibleUserInputs[q];
            if (it && it.visibility !== 'hidden') visible++;
          }
          var soloTurn = visible === 1 ? wbTurnId(u.turnId) : '';
          for (var j = 0; j < u.visibleUserInputs.length; j++) {
            var item = u.visibleUserInputs[j];
            if (!item || item.visibility === 'hidden') continue;
            var id = Number(item.rowId);
            if (!isFinite(id) || seen.has(id)) continue;
            seen.add(id);
            out.push({ id: id, text: wbCleanText(item.text), unitIndex: uIdx, turnId: wbTurnId(item.turnId) || soloTurn });
          }
        };
        for (var i = 0; i < us.virtualizedUnits.length; i++) pushUnit(us.virtualizedUnits[i], i);
        if (us.liveUnit && typeof us.liveUnitIndex === 'number') pushUnit(us.liveUnit, us.liveUnitIndex);
      }
      if (!out.length && Array.isArray(bridge.rows)) {
        for (var k = 0; k < bridge.rows.length; k++) {
          var r = bridge.rows[k];
          if (!r || r.visibility === 'hidden') continue;
          if (r.kind !== 'userInput' && r.role !== 'user') continue;
          var rid = Number(r.rowId != null ? r.rowId : r.id);
          if (!isFinite(rid) || seen.has(rid)) continue;
          seen.add(rid);
          out.push({ id: rid, text: wbCleanText(r.text), unitIndex: null, turnId: wbTurnId(r.turnId) });
        }
      }
    } catch (e) {}
    return out;
  }

  function wbCancelJump() {
    wbJumpSeq++;
    if (wbJumpTimer) { clearTimeout(wbJumpTimer); wbJumpTimer = 0; }
    if (wbJumpRaf) { cancelAnimationFrame(wbJumpRaf); wbJumpRaf = 0; }
  }

  function wbEnsureFullHistory(force, onDone) {
    var bridge = wbTimelineBridge();
    if (!bridge || !bridge.canLoadOlder) {
      wbHistoryState.loading = false;
      wbHistoryState.canLoadOlder = false;
      if (typeof onDone === 'function') onDone(false);
      return false;
    }
    if (wbHistoryState.loading && !force) return true;
    wbHistoryState.loading = true;
    wbHistoryState.key = wbConvKey;
    var seq = ++wbLoadSeq;
    var key = wbConvKey;
    var pop = document.getElementById('zprism-wb-outline');
    if (pop && pop.style.display === 'block') wbRenderList(false);

    var finish = function (changed) {
      if (zpStale() || seq !== wbLoadSeq || key !== wbConvKey) return;
      wbHistoryState.loading = false;
      wbHarvest();
      var p = document.getElementById('zprism-wb-outline');
      if (p && p.style.display === 'block') wbRenderList(false);
      if (typeof onDone === 'function') onDone(changed);
    };

    var pumpOlder = function (hopsLeft, prevLoaded) {
      if (zpStale() || seq !== wbLoadSeq || key !== wbConvKey) return;
      var b = wbTimelineBridge();
      if (!b || !b.canLoadOlder || hopsLeft <= 0 || !b.onLoadOlder) {
        finish(true);
        return;
      }
      try {
        Promise.resolve(b.onLoadOlder()).then(function () {
          if (zpStale() || seq !== wbLoadSeq || key !== wbConvKey) return;
          wbLoadTimer = setTimeout(function () {
            wbLoadTimer = 0;
            if (zpStale() || seq !== wbLoadSeq || key !== wbConvKey) return;
            var b2 = wbTimelineBridge();
            var curLoaded = b2 ? b2.rows.length : prevLoaded;
            wbHarvest();
            var p = document.getElementById('zprism-wb-outline');
            if (p && p.style.display === 'block') wbRenderList(false);
            if (b2 && b2.canLoadOlder && curLoaded > prevLoaded) {
              pumpOlder(hopsLeft - 1, curLoaded);
            } else {
              finish(true);
            }
          }, 80);
        }).catch(function () { finish(false); });
      } catch (e) { finish(false); }
    };

    if (bridge.onLoadAllOlder) {
      try {
        Promise.resolve(bridge.onLoadAllOlder()).then(function () {
          if (zpStale() || seq !== wbLoadSeq || key !== wbConvKey) return;
          wbLoadTimer = setTimeout(function () {
            wbLoadTimer = 0;
            if (zpStale() || seq !== wbLoadSeq || key !== wbConvKey) return;
            var b2 = wbTimelineBridge();
            if (b2 && b2.canLoadOlder && b2.onLoadOlder) {
              pumpOlder(20, b2.rows.length);
            } else {
              finish(true);
            }
          }, 80);
        }).catch(function () {
          pumpOlder(20, bridge.rows.length);
        });
      } catch (e) {
        pumpOlder(20, bridge.rows.length);
      }
    } else if (bridge.onLoadOlder) {
      pumpOlder(20, bridge.rows.length);
    } else {
      finish(false);
      return false;
    }
    return true;
  }
  function wbSessionKey() {
    /* Session identity = the pane's data-session-id (v0.11.1: same anchor the
     * vial follows; probe-verified 2026-12-02 — exactly one live node, flips
     * on switch). The title testid is NOT an identity: the current host build
     * renders it empty, so every session keyed '' and wbTurns never cleared
     * across switches — the outline mixed sessions and jumps landed on
     * foreign turns whose data-row-id collided (row ids are per-conversation,
     * so the stale entry even shadowed the new session's turn). Title text
     * stays a fallback for hosts without the pane attribute. */
    var el = document.querySelector('[data-session-id]');
    var sid = el ? el.getAttribute('data-session-id') : null;
    if (sid) return 'sid:' + sid;
    var t = document.querySelector('[data-testid="v4-session-title"]');
    return t ? 'title:' + String(t.textContent || '') : '';
  }

  /* One shared CSSStyleSheet adopted into every diffs-container shadow
   * root. The bar is sticky so it stays reachable while a huge block
   * scrolls past (it doubles as the header the fence never had). */
  function wbEnsureSheet() {
    if (wbShadowSheet) return wbShadowSheet;
    try {
      wbShadowSheet = new CSSStyleSheet();
      wbShadowSheet.replaceSync(
        '.zp-wbar{position:sticky;top:0;z-index:6;display:block;width:max-content;max-width:100%;' +
        'padding:3px 9px;border-radius:6px;border:1px solid rgba(127,127,127,.25);cursor:pointer;' +
        'font:10px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.05em;color:#9ca3af;}' +
        '.zp-wbar:hover{color:#2dd4bf;border-color:#2dd4bf66}' +
        'pre.zp-wfold{max-height:176px !important;overflow:hidden !important;' +
        '-webkit-mask-image:linear-gradient(#000 55%,transparent);mask-image:linear-gradient(#000 55%,transparent)}'
      );
      wbShadowSheet.__zprism = 1; // unmount identification
    } catch (e) { wbShadowSheet = null; }
    return wbShadowSheet;
  }

  function wbSyncCodeBlocks(conv) {
    var hosts = conv.querySelectorAll('diffs-container');
    for (var i = 0; i < hosts.length; i++) {
      var sr = hosts[i].shadowRoot;
      if (!sr) continue;
      var pre = sr.querySelector('pre[data-file=""]');
      if (!pre) continue;
      var sheet = wbEnsureSheet();
      if (sheet && sr.adoptedStyleSheets.indexOf(sheet) < 0) {
        try { sr.adoptedStyleSheets = sr.adoptedStyleSheets.concat(sheet); } catch (e) { continue; }
      }
      var bar = sr.querySelector('[data-zprism-owned].zp-wbar');
      /* Tallness must be FOLD-AGNOSTIC: a folded block clamps at 176px, so
       * rect height alone reads "short" and the next harvest would strip the
       * bar AND the user's fold — then the pass after that re-folds it
       * (oscillation; this is also what silently ate user folds in v0.4.1).
       * scrollHeight sees through the overflow:hidden clamp. */
      var h = Math.max(pre.scrollHeight, Math.round(pre.getBoundingClientRect().height));
      if (h < wbFoldMin) {
        if (bar) bar.remove();
        pre.classList.remove('zp-wfold');
        continue;
      }
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'zp-wbar';
        bar.setAttribute('data-zprism-owned', '1');
        bar.title = 'zprism: fold/expand this block';
        bar.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          var b = ev.currentTarget, p = b.nextSibling;
          if (!p || !p.isConnected || p.tagName !== 'PRE') return;
          var folded = p.classList.toggle('zp-wfold');
          b.textContent = folded ? '▴ expand' : '▾ fold';
          wbMemoFold(wbSig(p), folded); // remember by content, not by node
          if (folded) wbStats.folds++;
        });
        pre.insertAdjacentElement('beforebegin', bar); // pre sits directly under the shadowRoot
      }
      // rebuilt shadow root (streaming re-render / fresh mount): re-apply the
      // user's remembered fold before the label below syncs to it
      var sig = wbSig(pre);
      if (wbFoldMemo.has(sig) && !pre.classList.contains('zp-wfold')) {
        pre.classList.add('zp-wfold');
        wbStats.restores++;
      }
      var want = pre.classList.contains('zp-wfold') ? '▴ expand' : '▾ fold';
      if (bar.textContent !== want) bar.textContent = want;
      // blend the bar into the code surface; resampled on theme flips via
      // the root-class observer → harvest → here
      var bg = getComputedStyle(pre).backgroundColor;
      if (bg && bar.style.backgroundColor !== bg) bar.style.backgroundColor = bg;
    }
  }

  /* Host's turn navigator renders its dots lazily — often zero labeled nodes
   * (and sometimes no navigator at all in this view), so this is strictly
   * opportunistic: when ANY navigator on the page carries labeled items AND
   * the count matches the registry, labels map by index (dots are in
   * conversation order, registry sorts by row id) and become fallback copy
   * for outline entries. Otherwise stale nav text is dropped. */
  function wbNavLabels() {
    var navs = document.querySelectorAll('[data-testid="v4-turn-navigator"]');
    for (var i = 0; i < navs.length; i++) {
      var labeled = navs[i].querySelectorAll('[aria-label]');
      if (!labeled.length) continue;
      var arr = [];
      for (var j = 0; j < labeled.length; j++) {
        arr.push(String(labeled[j].getAttribute('aria-label') || '')
          .replace(/^(jump to|go to|跳转到|前往)\s*[:：]?\s*/i, ''));
      }
      return arr;
    }
    return null;
  }

  function wbHarvest() {
    wbHarvestTimer = 0;
    // stale-payload sentinel: after a hot upgrade the old copy's document
    // observers/intervals keep firing — stay inert unless we own the API
    var api = window.__zprism;
    if (!api || api.version !== PRISM_VERSION) return;
    wbReloadPersisted(); // converge with sibling copies + other tabs of state
    var conv = wbConv();
    if (!conv) return;
    var key = wbSessionKey();
    var switched = false;
    if (key !== wbConvKey) {
      switched = wbConvKey !== null; // the very first harvest only primes the key
      wbConvKey = key;
      wbTurns.clear();
      wbTxReset(); // the transcript index is session-scoped, never inherited
      wbLastJumpId = null;
      wbCancelJump();
      wbLoadSeq++;
      if (wbLoadTimer) { clearTimeout(wbLoadTimer); wbLoadTimer = 0; }
      wbHistoryState = { key: key, loading: false, canLoadOlder: false, totalCount: 0, loadedRows: 0 };
    }
    var prevSize = wbTurns.size;
    var prevCanLoad = wbHistoryState.canLoadOlder;
    /* Bridge harvest: the host timeline keeps loaded row data in its React
     * fiber state beyond the virtualized DOM window — merge those turns in so
     * the outline lists the whole loaded session, not just mounted rows. */
    var bridge = wbTimelineBridge();
    var bridgeTurns = wbExtractBridgeTurns(bridge);
    for (var bi = 0; bi < bridgeTurns.length; bi++) {
      var bt = bridgeTurns[bi];
      var existing = wbTurns.get(bt.id);
      if (!existing) {
        wbTurns.set(bt.id, { id: bt.id, text: bt.text, unitIndex: bt.unitIndex, turnId: bt.turnId || '' });
      } else {
        if (bt.text && !existing.text) existing.text = bt.text;
        existing.unitIndex = bt.unitIndex;
        if (bt.turnId) existing.turnId = bt.turnId;
      }
    }
    wbHistoryState.key = wbConvKey;
    wbHistoryState.canLoadOlder = !!(bridge && bridge.canLoadOlder);
    wbHistoryState.totalCount = bridge ? bridge.totalCount : 0;
    wbHistoryState.loadedRows = bridge && Array.isArray(bridge.rows) ? bridge.rows.length : 0;

    var rows = conv.querySelectorAll('[data-testid^="v4-row-"][data-row-id]');
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r.querySelector('[data-v4-user-input-bubble]')) continue;
      var id = parseInt(r.getAttribute('data-row-id'), 10);
      if (isNaN(id)) continue;
      // snippet from the bubble only — the row carries toolbar buttons whose
      // labels (copy/edit…) would pollute the outline text
      var bubble = r.querySelector('[data-v4-user-input-bubble]');
      var domText = wbCleanText((bubble || r).textContent);
      var curRec = wbTurns.get(id);
      if (!curRec) {
        wbTurns.set(id, { id: id, text: domText, unitIndex: null, turnId: '' });
      } else if (domText && !curRec.text) {
        curRec.text = domText;
      }
    }
    var nav = wbNavLabels();
    if (nav && nav.length === wbTurns.size) {
      var list = wbTurnList();
      for (var k = 0; k < list.length; k++) list[k].nav = nav[k] || null;
    } else {
      wbTurns.forEach(function (t) { delete t.nav; });
    }
    var prevTl = wbRoTarget;
    wbBindTimeline();
    wbSyncCodeBlocks(conv);
    var trig = document.getElementById('zprism-wb-trigger');
    if (trig) {
      var wasHidden = trig.style.display === 'none';
      var showTrig = wbTurns.size > 0;
      trig.style.display = showTrig ? '' : 'none';
      if (showTrig && (wasHidden || !wbLastTrigPos || wbRoTarget !== prevTl)) {
        wbPlaceTrigger();
      }
    }
    if (ctxData) {
      var curComp = document.querySelector('[data-testid="v4-composer"]');
      if (curComp !== vialObsComp || !vialDockLastPos) vialSchedulePlace();
    }
    if (switched || wbTurns.size !== prevSize || wbHistoryState.canLoadOlder !== prevCanLoad) {
      // a switch or history hydration mid-viewing must refresh the open outline
      var popOpen = document.getElementById('zprism-wb-outline');
      if (popOpen && popOpen.style.display === 'block') { wbRenderList(false); wbTxEnsure(false); }
    }
    wbTxFollowCur();
  }
  function wbScheduleHarvest() {
    if (zpStale()) return; // a same-version older closure must never harvest
    if (wbHarvestTimer) return;
    wbHarvestTimer = setTimeout(wbHarvest, 200);
  }
  var wbRo = null;
  var wbRoTarget = null;
  var wbPlaceRaf = 0;
  var wbLastTrigPos = null;
  function wbSchedulePlace() {
    if (zpStale() || wbPlaceRaf) return;
    wbPlaceRaf = requestAnimationFrame(function () {
      wbPlaceRaf = 0;
      wbPlaceTrigger();
    });
  }
  function wbBindTimeline() {
    var tl = wbTimeline();
    if (wbRo && tl !== wbRoTarget) {
      if (wbRoTarget) { try { wbRo.unobserve(wbRoTarget); } catch (e) {} }
      if (tl) { try { wbRo.observe(tl); } catch (e) {} }
      wbRoTarget = tl;
    }
    if (!tl || tl === wbBoundTimeline) return;
    if (wbBoundTimeline) wbBoundTimeline.removeEventListener('scroll', wbScheduleHarvest);
    tl.addEventListener('scroll', wbScheduleHarvest, { passive: true });
    wbBoundTimeline = tl;
  }

  function wbTurnList() {
    var arr = [];
    wbTurns.forEach(function (t) { arr.push(t); });
    arr.sort(function (a, b) { return a.id - b.id; });
    return arr;
  }
  function wbMountedEl(t) { return document.querySelector('[data-row-id="' + t.id + '"]'); }

  function wbVisibleRowRange(tl) {
    if (!tl) return null;
    var nodes = tl.querySelectorAll('[data-row-id]');
    var min = Infinity, max = -Infinity;
    for (var i = 0; i < nodes.length; i++) {
      var id = parseInt(nodes[i].getAttribute('data-row-id'), 10);
      if (isNaN(id)) continue;
      if (id < min) min = id;
      if (id > max) max = id;
    }
    return min <= max ? { min: min, max: max } : null;
  }

  function wbCurrentIdx(turns) {
    var tl = wbTimeline();
    if (!tl) return -1;
    var vr = tl.getBoundingClientRect();
    var mid = vr.top + Math.min(vr.height * 0.35, 260);
    var idx = -1, nearest = -1, nd = Infinity;
    for (var i = 0; i < turns.length; i++) {
      var el = wbMountedEl(turns[i]);
      if (!el) continue;
      var top = el.getBoundingClientRect().top;
      if (top <= mid + 8) idx = i;
      var d = Math.abs(top - vr.top);
      if (d < nd) { nd = d; nearest = i; }
    }
    if (idx < 0) idx = nearest;
    // Viewport sits inside a long assistant reply (no user bubble mounted):
    // infer the owning turn from any mounted [data-row-id] near the viewport.
    if (idx < 0 && turns.length) {
      var allRows = tl.querySelectorAll('[data-row-id]');
      var visId = -1, nearId = -1, nearDist = Infinity;
      for (var r = 0; r < allRows.length; r++) {
        var rid = parseInt(allRows[r].getAttribute('data-row-id'), 10);
        if (isNaN(rid)) continue;
        var rTop = allRows[r].getBoundingClientRect().top;
        if (rTop <= mid + 8) visId = rid;
        var rd = Math.abs(rTop - vr.top);
        if (rd < nearDist) { nearDist = rd; nearId = rid; }
      }
      var anchorId = visId >= 0 ? visId : nearId;
      if (anchorId >= 0) {
        for (var k = 0; k < turns.length; k++) {
          if (turns[k].id <= anchorId) idx = k;
          else break;
        }
        if (idx < 0) idx = 0;
      }
    }
    if (idx < 0 && wbLastJumpId != null) {
      for (var j = 0; j < turns.length; j++) if (turns[j].id === wbLastJumpId) idx = j;
    }
    return idx;
  }

  function wbScrollToEl(el, instant) {
    var tl = wbTimeline();
    if (!tl) { el.scrollIntoView({ block: 'start', behavior: instant ? 'auto' : 'smooth' }); return; }
    var tr = el.getBoundingClientRect(), vr = tl.getBoundingClientRect();
    var target = Math.max(0, tl.scrollTop + tr.top - vr.top - 14);
    if (instant) tl.scrollTop = target;
    else tl.scrollTo({ top: target, behavior: 'smooth' });
  }

  function wbPulse(el) {
    var bubble = el.querySelector('[data-v4-user-input-bubble]') || el;
    bubble.setAttribute('data-zprism-pulse', '1');
    setTimeout(function () { bubble.removeAttribute('data-zprism-pulse'); }, 950);
  }

  function wbFinishVirtualJump(t, el, settleAlign, seq) {
    var tl = wbTimeline();
    var beforeTop = tl ? tl.scrollTop : 0;
    if (settleAlign && tl) {
      var tr = el.getBoundingClientRect(), vr = tl.getBoundingClientRect();
      var delta = tr.top - vr.top;
      if (delta < -8 || delta > 64) {
        tl.scrollTop = Math.max(0, tl.scrollTop + delta - 14);
      }
    } else {
      wbScrollToEl(el, true);
    }
    var moved = tl && Math.abs(tl.scrollTop - beforeTop) >= 1;
    if (moved) {
      // If final alignment changed scrollTop, wait one frame for any scroll-driven
      // virtualizer re-render to settle, then pulse the live mounted node.
      wbJumpRaf = requestAnimationFrame(function () {
        wbJumpRaf = 0;
        if (zpStale() || seq !== wbJumpSeq) return;
        var liveEl = wbMountedEl(t) || (el.isConnected ? el : null);
        if (liveEl) wbPulse(liveEl);
      });
    } else {
      var liveEl = wbMountedEl(t) || (el.isConnected ? el : null);
      if (liveEl) wbPulse(liveEl);
    }
  }

  /* Async adaptive bidirectional scroll-search fallback when the host's
   * virtualizer jump isn't available or didn't mount the row in time. Uses
   * mounted [data-row-id] bounds to self-correct direction and halves step
   * size on overshoot so tall/short virtualized rows are never skipped. */
  function wbScrollSearch(t, initDir, seq, onFound) {
    var tl = wbTimeline();
    if (!tl) return false;
    var hops = 0;
    var curDir = initDir < 0 ? -1 : 1;
    var prevDir = 0;
    var stepScale = 0.85;
    var stalled = 0;
    var step = function () {
      wbJumpTimer = 0;
      if (zpStale() || seq !== wbJumpSeq || !tl.isConnected) return;
      if (wbHarvestTimer) { clearTimeout(wbHarvestTimer); wbHarvestTimer = 0; wbHarvest(); }
      var el = wbMountedEl(t);
      if (el) {
        onFound(t, el, false, seq);
        return;
      }
      if (++hops > 80) return;
      var range = wbVisibleRowRange(tl);
      if (range) {
        var nextDir = curDir;
        if (t.id < range.min) nextDir = -1;
        else if (t.id > range.max) nextDir = 1;
        if (prevDir && nextDir !== prevDir) {
          stepScale = Math.max(0.25, stepScale * 0.5);
        }
        prevDir = nextDir;
        curDir = nextDir;
      }
      var beforeTop = tl.scrollTop;
      var delta = Math.max(120, Math.round((tl.clientHeight || 400) * stepScale));
      var maxTop = Math.max(0, tl.scrollHeight - tl.clientHeight);
      var nextTop = Math.max(0, Math.min(maxTop, beforeTop + curDir * delta));
      tl.scrollTop = nextTop;
      if (Math.abs(tl.scrollTop - beforeTop) < 1) {
        stalled++;
        if (curDir < 0 && stalled === 1) {
          var b = wbTimelineBridge();
          if (b && b.canLoadOlder && b.onLoadOlder) {
            try { b.onLoadOlder(); } catch (e) {}
            wbJumpTimer = setTimeout(step, 180);
            return;
          }
        }
        if (stalled >= 2) return;
      } else {
        stalled = 0;
      }
      wbJumpTimer = setTimeout(step, 50);
    };
    step();
    return true;
  }

  function wbWaitVirtualMount(t, dir, seq, maxFrames, onFound) {
    var frames = 0;
    var tick = function () {
      wbJumpRaf = 0;
      if (zpStale() || seq !== wbJumpSeq) return;
      var el = wbMountedEl(t);
      if (el) {
        // Give the host's own rAF alignment 2 frames to settle, then verify
        // offset and pulse without fighting the host scrollTop assignment.
        var settle = 2;
        var post = function () {
          wbJumpRaf = 0;
          if (zpStale() || seq !== wbJumpSeq) return;
          var liveEl = wbMountedEl(t) || el;
          if (--settle > 0) { wbJumpRaf = requestAnimationFrame(post); return; }
          if (liveEl && liveEl.isConnected) onFound(t, liveEl, true, seq);
        };
        wbJumpRaf = requestAnimationFrame(post);
        return;
      }
      if (++frames < maxFrames) {
        wbJumpRaf = requestAnimationFrame(tick);
      } else {
        // Virtualizer jump didn't mount target in time — fall back cleanly.
        wbScrollSearch(t, dir, seq, onFound);
      }
    };
    wbJumpRaf = requestAnimationFrame(tick);
  }

  function wbJumpCore(t, dir) {
    wbCancelJump();
    var seq = wbJumpSeq;
    var el = wbMountedEl(t);
    if (el) {
      wbLastJumpId = t.id;
      wbScrollToEl(el, false);
      wbPulse(el);
      wbStats.jumps++;
      return true;
    }
    var tl = wbTimeline();
    if (!tl) return false;
    // Refresh unitIndex from live fiber right before jumping (older pagination
    // shifts unit indices as earlier turns prepend).
    var bridge = wbTimelineBridge();
    if (bridge) {
      var fresh = wbExtractBridgeTurns(bridge);
      for (var i = 0; i < fresh.length; i++) {
        if (fresh[i].id === t.id) {
          t.unitIndex = fresh[i].unitIndex;
          break;
        }
      }
    }
    wbLastJumpId = t.id;
    wbStats.jumps++;
    if (bridge && t.unitIndex != null) {
      var dispatched = false;
      if (bridge.scrollToQuery) {
        try { bridge.scrollToQuery({ rowId: t.id, unitIndex: t.unitIndex }); dispatched = true; } catch (e) {}
      } else if (bridge.virtualizer && typeof bridge.virtualizer.scrollToIndex === 'function') {
        try { bridge.virtualizer.scrollToIndex(t.unitIndex, { align: 'start', behavior: 'auto' }); dispatched = true; } catch (e) {}
      }
      if (dispatched) {
        wbWaitVirtualMount(t, dir, seq, 28, wbFinishVirtualJump);
        return true;
      }
    }
    return wbScrollSearch(t, dir, seq, wbFinishVirtualJump);
  }

  function wbJump(delta) {
    var turns = wbTurnList();
    if (!turns.length) return false;
    var idx = wbCurrentIdx(turns);
    if (idx < 0) idx = delta > 0 ? -1 : 0;
    // Alt+ArrowUp at the top of the currently loaded window while older pages
    // exist: hydrate full history, then step to the newly discovered turn above.
    if (delta < 0 && idx <= 0 && wbHistoryState.canLoadOlder) {
      var anchorId = turns[0].id;
      wbEnsureFullHistory(false, function () {
        var nextTurns = wbTurnList();
        var pos = -1;
        for (var i = 0; i < nextTurns.length; i++) if (nextTurns[i].id === anchorId) { pos = i; break; }
        if (pos > 0) wbJumpCore(nextTurns[pos - 1], -1);
      });
      return true;
    }
    var ti = Math.min(turns.length - 1, Math.max(0, idx + delta));
    return wbJumpCore(turns[ti], delta);
  }
  function wbJumpTo(id) {
    var turns = wbTurnList();
    var targetIdx = -1;
    for (var i = 0; i < turns.length; i++) if (turns[i].id === id) { targetIdx = i; break; }
    if (targetIdx < 0) return false;
    var t = turns[targetIdx];
    var dir = 1;
    var range = wbVisibleRowRange(wbTimeline());
    if (range) {
      dir = t.id < range.min ? -1 : 1;
    } else {
      var cur = wbCurrentIdx(turns);
      if (cur >= 0 && targetIdx < cur) dir = -1;
    }
    return wbJumpCore(t, dir);
  }

  function wbCloseOutline() {
    var pop = document.getElementById('zprism-wb-outline');
    if (pop) pop.style.display = 'none';
  }

  function wbOpenOutline() {
    var pop = document.getElementById('zprism-wb-outline');
    if (!pop) return false;
    wbHarvest();
    if (wbHistoryState.canLoadOlder) wbEnsureFullHistory(false);
    wbRenderList(true);
    wbTxEnsure(false); // non-blocking: the prompt list paints first, headings follow
    pop.style.display = 'block';
    wbPlaceOutline();
    var curItem = pop.querySelector('.zp-w-item.cur');
    if (curItem && typeof curItem.scrollIntoView === 'function') {
      try { curItem.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    }
    return true;
  }

  function wbRenderList(resetScroll) {
    var pop = document.getElementById('zprism-wb-outline');
    if (!pop) return;
    var list = pop.querySelector('#zp-w-list');
    var prevScroll = (list && !resetScroll) ? list.scrollTop : 0;
    var input = pop.querySelector('#zp-w-filter');
    var filter = input ? String(input.value || '').trim().toLowerCase() : '';
    var turns = wbTurnList();
    var cur = wbCurrentIdx(turns);
    var count = pop.querySelector('#zp-w-count');
    if (count) {
      var suffix = wbHistoryState.loading ? ' · loading…' : (wbHistoryState.canLoadOlder ? '+' : '');
      count.textContent = '· ' + turns.length + suffix + ' turns';
    }
    var html = [];
    for (var i = 0; i < turns.length; i++) {
      var t = turns[i];
      var txt = t.text || t.nav || '(prompt)';
      if (filter && txt.toLowerCase().indexOf(filter) < 0 && !wbTxMatch(t, filter)) continue;
      // tooltip prefers whichever copy is richer (navigator label vs bubble)
      var tip = (t.text || '').length >= (t.nav || '').length ? (t.text || t.nav) : t.nav;
      html.push(wbTxItemHtml(t, i, cur, filter, txt, tip));
    }
    if (list) {
      list.innerHTML = html.length ? html.join('') : '<div class="zp-w-empty">no matching turns</div>';
      if (!resetScroll && prevScroll > 0) list.scrollTop = prevScroll;
    }
    wbTxFoot(pop);
  }

  function wbPlaceOutline() {
    var pop = document.getElementById('zprism-wb-outline');
    var trig = document.getElementById('zprism-wb-trigger');
    if (!pop || !trig) return;
    var tr = trig.getBoundingClientRect();
    var pw = pop.offsetWidth || 300, ph = pop.offsetHeight || 320;
    var x = tr.right + 10;
    if (x + pw > window.innerWidth - 8) x = Math.max(8, tr.left - pw - 10);
    var y = Math.min(Math.max(8, tr.top - 20), window.innerHeight - ph - 8);
    pop.style.left = x + 'px';
    pop.style.top = y + 'px';
  }

  function wbPlaceTrigger() {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return; // stale-payload sentinel
    var trig = document.getElementById('zprism-wb-trigger');
    var tl = wbTimeline();
    if (!trig) return;
    if (!tl || trig.style.display === 'none') return;
    if (wbRo && wbRoTarget !== tl) wbBindTimeline();
    var vr = tl.getBoundingClientRect();
    var left = Math.max(4, Math.round(vr.left + 6));
    var top = Math.max(4, Math.round(vr.top + vr.height / 2 - 15));
    if (!wbLastTrigPos || wbLastTrigPos.left !== left || wbLastTrigPos.top !== top) {
      wbLastTrigPos = { left: left, top: top };
      trig.style.left = left + 'px';
      trig.style.top = top + 'px';
    }
    var pop = document.getElementById('zprism-wb-outline');
    if (pop && pop.style.display === 'block') wbPlaceOutline();
  }

  function buildWorkbench() {
    if (document.getElementById('zprism-wb-outline')) return;
    var style = document.createElement('style');
    style.id = 'zprism-wb-style';
    style.textContent =
      '[data-zprism] #zprism-wb-trigger{position:fixed;z-index:2147483645;width:22px;height:30px;' +
      'display:flex;align-items:center;justify-content:center;border-radius:8px;cursor:pointer;' +
      'font:12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--color-foreground-subtle,#888);' +
      'background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 82%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 22%,transparent);' +
      'backdrop-filter:blur(6px);user-select:none;-webkit-user-select:none}' +
      '[data-zprism][data-zp-layer="normal"] #zprism-wb-trigger{z-index:' + ZP_LAYER_NORMAL_Z + '}' +
      '[data-zprism] #zprism-wb-trigger:hover{color:var(--color-brand,#2dd4bf);' +
      'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent)}' +
      '#zprism-wb-outline{position:fixed;z-index:2147483646;display:none;width:300px;max-width:70vw;' +
      'font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--color-foreground,#e5e5e5);' +
      'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 24%,transparent);' +
      'border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.5);backdrop-filter:blur(8px);overflow:hidden}' +
      '#zprism-wb-outline .zp-w-head{padding:7px 10px 5px;letter-spacing:.09em;font-weight:700;display:flex;gap:6px;align-items:center}' +
      '#zprism-wb-outline .zp-w-head .zp-gem{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-wb-outline .zp-w-count{opacity:.5;font-weight:400;letter-spacing:normal;margin-left:auto}' +
      '#zprism-wb-outline .zp-w-searchrow{padding:0 8px 6px}' +
      '#zprism-wb-outline input{all:unset;display:block;width:100%;box-sizing:border-box;padding:4px 8px;' +
      'border-radius:6px;border:1px solid rgba(127,127,127,.25);font:inherit;color:inherit;background:rgba(127,127,127,.08)}' +
      '#zprism-wb-outline input:focus{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent)}' +
      /* minmax(0,1fr), not the default auto track: an auto track takes the grid
       * item's min-content floor, and with nowrap titles that floor is the whole
       * line — the track grew to ~984px inside a 300px rail, so titles hard-clipped
       * (no ellipsis) and the word/heading badges were pushed past the clip. */
      '#zprism-wb-outline .zp-w-list{max-height:46vh;overflow-y:auto;padding:2px 6px 6px;display:grid;' +
      'grid-template-columns:minmax(0,1fr);gap:2px}' +
      '#zprism-wb-outline .zp-w-item{display:flex;gap:8px;padding:5px 7px;border-radius:6px;cursor:pointer;align-items:baseline}' +
      '#zprism-wb-outline .zp-w-item:hover{background:rgba(127,127,127,.12)}' +
      '#zprism-wb-outline .zp-w-item.cur{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 14%,transparent)}' +
      '#zprism-wb-outline .zp-w-n{opacity:.5;font-size:10px;min-width:20px;text-align:right;font-variant-numeric:tabular-nums}' +
      '#zprism-wb-outline .zp-w-t{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1 1 auto;min-width:0}' +
      '#zprism-wb-outline .zp-w-caret{opacity:.5;font-size:9px;min-width:9px;text-align:center;cursor:pointer}' +
      '#zprism-wb-outline .zp-w-caret:hover{opacity:1;color:var(--color-brand,#2dd4bf)}' +
      '#zprism-wb-outline .zp-w-caret-x{opacity:0;cursor:default}' +
      '#zprism-wb-outline .zp-w-x{opacity:.45;font-size:9px;font-variant-numeric:tabular-nums}' +
      '#zprism-wb-outline .zp-w-h{display:flex;gap:6px;padding:2px 7px 2px 22px;border-radius:5px;cursor:pointer;' +
      'align-items:baseline;color:var(--color-foreground-subtle,#888)}' +
      '#zprism-wb-outline .zp-w-h:hover{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent);' +
      'color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-wb-outline .zp-w-h.l1{padding-left:16px}' +
      '#zprism-wb-outline .zp-w-h.l3{padding-left:30px}' +
      '#zprism-wb-outline .zp-w-h.l4{padding-left:38px}' +
      '#zprism-wb-outline .zp-w-lv{opacity:.5;font-size:9px;min-width:14px}' +
      '#zprism-wb-outline .zp-w-ht{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}' +
      '#zprism-wb-outline mark{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 30%,transparent);color:inherit;border-radius:2px}' +
      '#zprism-wb-outline .zp-w-empty{opacity:.5;padding:8px 10px}' +
      '#zprism-wb-outline .zp-w-foot{padding:5px 10px;border-top:1px solid rgba(127,127,127,.15);opacity:.45;font-size:10px;display:flex;gap:10px}' +
      '#zprism-wb-outline .zp-w-txnote{margin-left:auto;opacity:.85}' +
      '[data-zprism] [data-zprism-pulse]{animation:zprism-pulse .9s ease-out 1}' +
      '@keyframes zprism-pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--color-brand,#2dd4bf) 55%,transparent)}' +
      '70%{box-shadow:0 0 0 12px transparent}100%{box-shadow:0 0 0 0 transparent}}';
    document.documentElement.appendChild(style);

    var trig = document.createElement('div');
    trig.id = 'zprism-wb-trigger';
    trig.textContent = '☰';
    trig.title = 'conversation outline';
    trig.style.display = 'none';
    document.documentElement.appendChild(trig);

    var pop = document.createElement('div');
    pop.id = 'zprism-wb-outline';
    pop.innerHTML =
      '<div class="zp-w-head"><span class="zp-gem">◆</span> OUTLINE <span class="zp-w-count" id="zp-w-count"></span></div>' +
      '<div class="zp-w-searchrow"><input id="zp-w-filter" type="text" placeholder="filter prompts & headings…" spellcheck="false"></div>' +
      '<div class="zp-w-list" id="zp-w-list"></div>' +
      '<div class="zp-w-foot">click jump · alt+↑↓ prev/next turn</div>';
    document.documentElement.appendChild(pop);
    wbTxBind(pop);

    trig.addEventListener('click', function (e) {
      e.stopPropagation();
      var show = pop.style.display !== 'block';
      if (show) wbOpenOutline();
      else pop.style.display = 'none';
    });
    zpAddListener(document, 'pointerdown', function (e) {
      var api = window.__zprism;
      if (!api || api.version !== PRISM_VERSION) return; // stale-payload sentinel
      if (pop.style.display === 'block' && !pop.contains(e.target) && e.target !== trig) pop.style.display = 'none';
    }, true);
    pop.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'zp-w-filter') wbRenderList(true);
    });
    pop.querySelector('#zp-w-list').addEventListener('click', function (e) {
      var item = e.target.closest('.zp-w-item');
      if (!item) return;
      if (wbJumpTo(parseInt(item.getAttribute('data-id'), 10))) pop.style.display = 'none';
    });

    /* Alt+↑/↓ jumps between user turns; capture beats the host's own
     * keymap. Editable targets (composer, filter input) are left alone.
     * Both document-level handlers carry the stale-payload sentinel so a
     * hot upgrade never double-binds behavior. */
    zpAddListener(document, 'keydown', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      if (e.key === 'Escape') { if (pop.style.display === 'block') { e.stopPropagation(); wbCloseOutline(); } return; }
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      var t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(String(t.tagName)))) return;
      if (wbJump(e.key === 'ArrowUp' ? -1 : 1)) { e.preventDefault(); e.stopPropagation(); }
    }, true);

    var wbBodyObs = new MutationObserver(wbScheduleHarvest);
    wbBodyObs.observe(document.body, { childList: true, subtree: true });
    zpAddObserver(wbBodyObs);
    // root class flips (dark/light) change sticky/fold surfaces → resample
    var wbRootObs = new MutationObserver(wbScheduleHarvest);
    wbRootObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    zpAddObserver(wbRootObs);
    if (typeof ResizeObserver === 'function') {
      wbRo = zpAddObserver(new ResizeObserver(wbSchedulePlace));
    }
    zpAddListener(window, 'resize', function () {
      wbScheduleHarvest();
      wbSchedulePlace();
    });
    var wbInitTimer = setTimeout(function () {
      if (!zpStale()) wbHarvest();
    }, 400);
    zpAddDisposer(function () {
      clearTimeout(wbInitTimer);
      clearTimeout(wbHarvestTimer);
      wbHarvestTimer = 0;
      wbCancelJump();
      wbLoadSeq++;
      if (wbLoadTimer) { clearTimeout(wbLoadTimer); wbLoadTimer = 0; }
      if (wbPlaceRaf) { cancelAnimationFrame(wbPlaceRaf); wbPlaceRaf = 0; }
      if (wbBoundTimeline) {
        try { wbBoundTimeline.removeEventListener('scroll', wbScheduleHarvest); } catch (e) {}
        wbBoundTimeline = null;
      }
      wbRoTarget = null;
      wbRo = null;
      wbLastTrigPos = null;
    });
  }

