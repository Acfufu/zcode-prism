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
   * The timeline is VIRTUALIZED (row ids ran past 60 while only ~23 nodes
   * were mounted) and the host's own turn navigator renders its dots lazily
   * (data-rendered-item-count stayed 0 even with visibility forced), so
   * jumps/outline run on our own registry: a debounced observer records user
   * turns as they pass through the mounted window (scrolling moves the
   * window), and jump-to-unmounted walks the list with scroll hops until the
   * target row mounts, then smooth-scrolls onto it. Known limits: turns
   * skipped before mount are learned only when scrolled through; while the
   * current turn streams the host force-follows the bottom and overrides
   * programmatic scrolls (jumps included) until the stream settles. */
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

  var wbTurns = new Map(); // data-row-id -> { id, text, nav? }
  var wbConvKey = null;
  var wbLastJumpId = null;
  var wbHarvestTimer = 0;
  var wbBoundTimeline = null;
  var wbShadowSheet = null;
  var wbStats = { folds: 0, jumps: 0, restores: 0 };

  var wbEsc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  function wbConv() { return document.querySelector('[data-testid="conversation"]'); }
  function wbTimeline() { return document.querySelector('[data-testid="v4-timeline"]'); }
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
      wbConvKey = key; wbTurns.clear(); wbLastJumpId = null;
    }
    var rows = conv.querySelectorAll('[data-testid^="v4-row-"][data-row-id]');
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r.querySelector('[data-v4-user-input-bubble]')) continue;
      var id = parseInt(r.getAttribute('data-row-id'), 10);
      if (isNaN(id) || wbTurns.has(id)) continue;
      // snippet from the bubble only — the row carries toolbar buttons whose
      // labels (copy/edit…) would pollute the outline text
      var bubble = r.querySelector('[data-v4-user-input-bubble]');
      wbTurns.set(id, { id: id, text: String((bubble || r).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90) });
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
      if (curComp !== vialObsComp || !vialLastPos) vialSchedulePlace();
    }
    if (switched) {
      // a switch mid-viewing must not leave the previous session's list on
      // screen: the popup only re-renders on open/filter otherwise, and a
      // stale item's click would land on a foreign row (or nowhere)
      var popOpen = document.getElementById('zprism-wb-outline');
      if (popOpen && popOpen.style.display === 'block') wbRenderList();
    }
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
    if (idx < 0) idx = nearest; // view sits inside a virtualized gap
    if (idx < 0 && wbLastJumpId != null) {
      for (var j = 0; j < turns.length; j++) if (turns[j].id === wbLastJumpId) idx = j;
    }
    return idx;
  }

  function wbScrollSearch(t, dir) {
    var tl = wbTimeline();
    if (!tl) return null;
    var hops = 0;
    var step = function () {
      if (wbHarvestTimer) { clearTimeout(wbHarvestTimer); wbHarvestTimer = 0; wbHarvest(); }
      var el = wbMountedEl(t);
      if (el) return el;
      if (++hops > 40 || !tl.isConnected) return null;
      tl.scrollTop += (dir >= 0 ? 1 : -1) * Math.round(tl.clientHeight * 0.75);
      setTimeout(step, 60);
      return null;
    };
    return step();
  }

  function wbScrollToEl(el) {
    var tl = wbTimeline();
    if (!tl) { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    var tr = el.getBoundingClientRect(), vr = tl.getBoundingClientRect();
    tl.scrollTo({ top: Math.max(0, tl.scrollTop + tr.top - vr.top - 14), behavior: 'smooth' });
  }

  function wbPulse(el) {
    var bubble = el.querySelector('[data-v4-user-input-bubble]') || el;
    bubble.setAttribute('data-zprism-pulse', '1');
    setTimeout(function () { bubble.removeAttribute('data-zprism-pulse'); }, 950);
  }

  function wbJumpCore(t, dir) {
    var el = wbMountedEl(t) || wbScrollSearch(t, dir);
    if (!el) return false;
    wbLastJumpId = t.id;
    wbScrollToEl(el);
    wbPulse(el);
    wbStats.jumps++;
    return true;
  }

  function wbJump(delta) {
    var turns = wbTurnList();
    if (!turns.length) return false;
    var idx = wbCurrentIdx(turns);
    if (idx < 0) idx = delta > 0 ? -1 : 0;
    var ti = Math.min(turns.length - 1, Math.max(0, idx + delta));
    return wbJumpCore(turns[ti], delta);
  }
  function wbJumpTo(id) {
    var turns = wbTurnList();
    for (var i = 0; i < turns.length; i++) if (turns[i].id === id) return wbJumpCore(turns[i], 1);
    return false;
  }

  function wbCloseOutline() {
    var pop = document.getElementById('zprism-wb-outline');
    if (pop) pop.style.display = 'none';
  }

  function wbRenderList() {
    var pop = document.getElementById('zprism-wb-outline');
    if (!pop) return;
    var input = pop.querySelector('#zp-w-filter');
    var filter = input ? String(input.value || '').trim().toLowerCase() : '';
    var turns = wbTurnList();
    var cur = wbCurrentIdx(turns);
    var count = pop.querySelector('#zp-w-count');
    if (count) count.textContent = '· ' + turns.length + ' turns';
    var html = [];
    for (var i = 0; i < turns.length; i++) {
      var t = turns[i];
      var txt = t.text || t.nav || '(prompt)';
      if (filter && txt.toLowerCase().indexOf(filter) < 0) continue;
      // tooltip prefers whichever copy is richer (navigator label vs bubble)
      var tip = (t.text || '').length >= (t.nav || '').length ? (t.text || t.nav) : t.nav;
      html.push('<div class="zp-w-item' + (i === cur ? ' cur' : '') + '" data-id="' + t.id + '"' +
        (tip ? ' title="' + wbEsc(tip) + '"' : '') + '>' +
        '<span class="zp-w-n">' + (i + 1) + '</span><span class="zp-w-t">' + wbEsc(txt) + '</span></div>');
    }
    var list = pop.querySelector('#zp-w-list');
    if (list) list.innerHTML = html.length ? html.join('') : '<div class="zp-w-empty">no matching turns</div>';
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
      '#zprism-wb-outline .zp-w-list{max-height:46vh;overflow-y:auto;padding:2px 6px 6px;display:grid;gap:2px}' +
      '#zprism-wb-outline .zp-w-item{display:flex;gap:8px;padding:5px 7px;border-radius:6px;cursor:pointer;align-items:baseline}' +
      '#zprism-wb-outline .zp-w-item:hover{background:rgba(127,127,127,.12)}' +
      '#zprism-wb-outline .zp-w-item.cur{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 14%,transparent)}' +
      '#zprism-wb-outline .zp-w-n{opacity:.5;font-size:10px;min-width:20px;text-align:right;font-variant-numeric:tabular-nums}' +
      '#zprism-wb-outline .zp-w-t{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '#zprism-wb-outline .zp-w-empty{opacity:.5;padding:8px 10px}' +
      '#zprism-wb-outline .zp-w-foot{padding:5px 10px;border-top:1px solid rgba(127,127,127,.15);opacity:.45;font-size:10px}' +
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
      '<div class="zp-w-searchrow"><input id="zp-w-filter" type="text" placeholder="filter prompts…" spellcheck="false"></div>' +
      '<div class="zp-w-list" id="zp-w-list"></div>' +
      '<div class="zp-w-foot">click jump · alt+↑↓ prev/next turn</div>';
    document.documentElement.appendChild(pop);

    trig.addEventListener('click', function (e) {
      e.stopPropagation();
      var show = pop.style.display !== 'block';
      if (show) { wbRenderList(); pop.style.display = 'block'; wbPlaceOutline(); }
      else pop.style.display = 'none';
    });
    zpAddListener(document, 'pointerdown', function (e) {
      var api = window.__zprism;
      if (!api || api.version !== PRISM_VERSION) return; // stale-payload sentinel
      if (pop.style.display === 'block' && !pop.contains(e.target) && e.target !== trig) pop.style.display = 'none';
    }, true);
    pop.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'zp-w-filter') wbRenderList();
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

