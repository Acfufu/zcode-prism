  /* ---- thought subtitles (v0.6) ----------------------------------------- *
   * The host's reasoning surface is STREAMING-ONLY: while a turn thinks,
   * a collapsible renders 「正在思考」 + a single-line rolling ticker
   * ([data-reasoning-streaming-text], whitespace-nowrap overflow-hidden);
   * when the segment ends the whole block unmounts (zero residue). The
   * ticker holds the latest slice of the raw reasoning text — never the
   * full transcript (the full-text container only mounts when the user
   * expands it). So translation here means LIVE SUBTITLES:
   *   capture — every 350ms read the ticker; it is a suffix-window of the
   *             stream, so each tick diff-appends the not-yet-seen tail
   *             (largest suffix/prefix overlap between buffer and ticker);
   *   chunk   — buffer flushes at sentence terminators (~600 chars) plus an
   *             idle flush and a segment-end flush;
   *   render  — a prism-owned fixed overlay anchored under the ticker row
   *             (never inside React-managed children): 沉浸 = translated
   *             lines only, 双语 = original ticker line + translation.
   * Transport reuses the omni gateway meta (baseUrl+token): chunks POST to
   * /api/translate; engines (mt = free gtx, glm = coding-plan completion)
   * run daemon-side, the page never sees a key. CJK thinking skips
   * translation entirely (zero requests). LS cache keyed by engine+sha256.
   *
   * Trigger axis (P3, dual): 'stream' = everything above, live during the
   * stream. 'expand' = the ticker is still sampled every tick but the raw
   * text only lands in a rolling tail buffer (zero /api/translate, zero
   * subtitle); translation waits for the host's full-text container
   * ([data-testid="chat-reasoning-content"]) to mount — it only mounts in
   * the Radix collapsible's OPEN state (HOST_FACTS #19), so "container in
   * DOM" IS the expanded signal, polled once per tick instead of a
   * MutationObserver (≤350ms latency is by design). On expand the whole
   * unconsumed buffer drains through the same sentence chunker once per
   * segment, and the owned overlay switches to a scrollable full-text list.
   * The buffer survives the segment end by a few seconds (late expand),
   * thSegmentStart clears it for the next segment.
   */
  var LS_THOUGHT_MODE_KEY = '__zprism-thought-mode';   // 'off' | 'bilingual' | 'immersive'
  var LS_THOUGHT_ENGINE_KEY = '__zprism-thought-engine'; // 'mt' | 'glm'
  var LS_THOUGHT_TRIGGER_KEY = '__zprism-thought-trigger'; // 'stream' | 'expand'
  var LS_THOUGHT_CACHE_KEY = '__zprism-thought-cache';   // { [engine|sha24]: {s, d} } FIFO
  var TH_TICK_MS = 350;
  var TH_CHUNK_CHARS = 600;      // max chars per translation request
  var TH_IDLE_FLUSH_MS = 900;    // no ticker growth → flush the remainder
  var TH_MIN_CHUNK = 24;         // don't translate fragments
  var TH_FAIL_GIVEUP = 4;        // consecutive transport failures → idle for this segment
  /* expand-mode raw buffer is a rolling tail window, not the live source:
   * 64KB covers any single reasoning segment's visible tail while keeping
   * the expansion request bounded; the HEAD is dropped when over. */
  var TH_EXPAND_BUF_MAX = 65536;

  var thMode = 'off';
  var thEngine = 'mt';
  var thTrigger = 'stream';  // 'stream' = live subtitles | 'expand' = buffer until expanded
  var thExpanded = false;    // expand mode: the auto-translate for THIS segment already fired
  var thCache = {};
  var thCacheOrder = [];
  var thActive = false;
  var thSkip = false;        // this segment is already target-language
  var thBuf = '';            // recovered reasoning text so far
  var thQueuedFrom = 0;      // buffer offset the chunker has consumed
  var thLines = [];          // [{src, dst}] translated, in order
  var thCurTicker = '';
  var thLastGrowAt = 0;
  var thQueue = [];          // [{src}] awaiting POST
  var thBusy = false;
  var thRetryTimer = 0;
  var thEpoch = 0;
  var thFails = 0;
  var thGiveUp = false;
  var thFadeTimer = 0;
  var thStats = { requests: 0, cacheHits: 0, fails: 0, charsIn: 0, segments: 0, skipped: 0 };
  var thLastError = '';
  var thProbeSeq = 0;
  var thProbePending = false;
  var thProbeLast = null; // { ok, state, version, rtt, status, error, at } | null
  function thSanitizeErr(err, tok) {
    var s = String(err && err.message || err || '').slice(0, 240);
    if (tok && s.indexOf(tok) >= 0) s = s.split(tok).join('[redacted]');
    return s.slice(0, 120);
  }
  try {
    var thModeSaved = localStorage.getItem(LS_THOUGHT_MODE_KEY);
    if (thModeSaved === 'off' || thModeSaved === 'immersive' || thModeSaved === 'bilingual') thMode = thModeSaved;
    var thEngSaved = localStorage.getItem(LS_THOUGHT_ENGINE_KEY);
    if (thEngSaved === 'glm' || thEngSaved === 'mt') thEngine = thEngSaved;
    var thTrigSaved = localStorage.getItem(LS_THOUGHT_TRIGGER_KEY);
    if (thTrigSaved === 'stream' || thTrigSaved === 'expand') thTrigger = thTrigSaved;
    var thCacheSaved = JSON.parse(localStorage.getItem(LS_THOUGHT_CACHE_KEY) || '{}');
    if (thCacheSaved && typeof thCacheSaved === 'object') { thCache = thCacheSaved; thCacheOrder = Object.keys(thCacheSaved); }
  } catch (e) {}

  function thSavePrefs() {
    try { localStorage.setItem(LS_THOUGHT_MODE_KEY, thMode); } catch (e) {}
    try { localStorage.setItem(LS_THOUGHT_ENGINE_KEY, thEngine); } catch (e) {}
    try { localStorage.setItem(LS_THOUGHT_TRIGGER_KEY, thTrigger); } catch (e) {}
  }

  function thSha(s) {
    // sha-256 would need crypto.subtle (async); subtitles don't need crypto —
    // a 2×32-bit djb2 pair over head+tail+length is collision-tight enough
    // for a translation cache and stays synchronous like the wb fold signature
    var a = 5381, b = 52711;
    var probe = s.length > 4096 ? s.slice(0, 3072) + s.slice(-1024) : s;
    for (var i = 0; i < probe.length; i++) {
      var c = probe.charCodeAt(i);
      a = ((a << 5) + a + c) | 0;
      b = ((b << 7) + b + c) | 0;
    }
    return (a >>> 0).toString(16) + (b >>> 0).toString(16) + ':' + s.length;
  }

  function thCachePut(key, src, dst) {
    thCache[key] = { s: src, d: dst };
    thCacheOrder.push(key);
    while (thCacheOrder.length > 300) {
      var old = thCacheOrder.shift();
      delete thCache[old];
    }
    try { localStorage.setItem(LS_THOUGHT_CACHE_KEY, JSON.stringify(thCache)); } catch (e) {}
  }

  function thMostlyCjk(s) {
    var total = 0, cjk = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c === 32 || (c >= 9 && c <= 13)) continue;
      total++;
      if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) ||
          (c >= 0x3040 && c <= 0x30ff) || (c >= 0xac00 && c <= 0xd7af)) cjk++;
    }
    return total > 0 && cjk / total >= 0.3;
  }

  /* The ticker is a suffix window of the reasoning stream. Find the largest
   * overlap between the buffer's tail and the ticker's head; append the rest.
   * Overlap trust threshold (8 chars) avoids false merges on re-renders;
   * a tick with no trusted overlap simply waits for the next one. */
  function thAppendTicker(t) {
    var T = String(t || '');
    if (!T) return;
    if (!thBuf) {
      thBuf = T;
      thLastGrowAt = Date.now();
    } else {
      var maxK = Math.min(thBuf.length, T.length);
      var best = 0;
      for (var k = maxK; k >= 8; k--) {
        if (thBuf.slice(thBuf.length - k) === T.slice(0, k)) { best = k; break; }
      }
      if (best > 0 && best < T.length) {
        thBuf += T.slice(best);
        thLastGrowAt = Date.now();
      } else if (!best && thBuf.length < 8) {
        thBuf = T;
        thLastGrowAt = Date.now();
      }
    }
    /* expand-mode rolling tail window (TH_EXPAND_BUF_MAX): the buffer feeds
     * the on-demand expansion, so cap it and drop the HEAD when over. The
     * consume pointer shifts with the drop so a post-expand continued stream
     * never double-counts. stream mode keeps the unbounded buffer (existing
     * behaviour untouched). */
    if (thTrigger === 'expand' && thBuf.length > TH_EXPAND_BUF_MAX) {
      var drop = thBuf.length - TH_EXPAND_BUF_MAX;
      thBuf = thBuf.slice(drop);
      thQueuedFrom = thQueuedFrom > drop ? thQueuedFrom - drop : 0;
    }
  }

  /* Sentence-boundary cut of the unconsumed buffer tail; returns the offset
   * one past the last clean chunk (remainder stays buffered). */
  function thCut(force) {
    var s = thBuf.slice(thQueuedFrom);
    if (!s) return thQueuedFrom;
    var cut = 0;
    for (var i = 0; i < s.length; i++) {
      if (i - cut >= TH_CHUNK_CHARS) break;
      var c = s[i];
      if (c === '.' || c === '!' || c === '?' || c === ';' || c === '\n' ||
          c === '。' || c === '!' || c === '?' || c === ';') cut = i + 1;
    }
    if (force) cut = s.length;
    return thQueuedFrom + cut;
  }

  function thStopQueue() {
    thEpoch++;
    thQueue = [];
    thBusy = false;
    clearTimeout(thRetryTimer);
    thRetryTimer = 0;
  }

  function thEnqueue(from, to) {
    if (thMode === 'off') return;
    var src = thBuf.slice(from, to);
    thQueuedFrom = to;
    src = src.replace(/^\s+|\s+$/g, '');
    if (src.length < TH_MIN_CHUNK) return;
    if (thMostlyCjk(src)) { thStats.skipped++; return; }
    var key = thEngine + '|' + thSha(src);
    if (thCache[key]) {
      thStats.cacheHits++;
      thLines.push({ src: src, dst: thCache[key].d });
      if (thLines.length > 8) thLines = thLines.slice(-8);
      if (thVisibleOk()) thRender();
      return;
    }
    thQueue.push({ src: src, key: key });
    thPump();
  }

  function thPump() {
    if (zpStale() || thMode === 'off') { thStopQueue(); return; }
    if (thBusy || thGiveUp || !thQueue.length) return;
    if (!omniMeta || !omniMeta.baseUrl || !omniMeta.token) return; // gateway not known yet
    var item = thQueue.shift();
    var epoch = thEpoch;
    thBusy = true;
    thStats.requests++;
    thStats.charsIn += item.src.length;
    var url = omniMeta.baseUrl + '/api/translate';
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZPrism-Token': omniMeta.token },
      body: JSON.stringify({ text: item.src, engine: thEngine, target: 'zh-CN' }),
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      if (zpStale() || epoch !== thEpoch || thMode === 'off') return;
      thBusy = false;
      thFails = 0;
      if (j && j.ok) {
        if (j.skipped) { thStats.skipped++; }
        else {
          thCachePut(item.key, item.src, j.translated);
          thLines.push({ src: item.src, dst: j.translated });
          if (thLines.length > 8) thLines = thLines.slice(-8);
        }
        if (thVisibleOk()) thRender();
      }
      thPump();
    }).catch(function (e) {
      if (zpStale() || epoch !== thEpoch || thMode === 'off') return;
      thBusy = false;
      thFails++;
      thStats.fails++;
      thLastError = thSanitizeErr(e, omniMeta && omniMeta.token);
      if (thFails >= TH_FAIL_GIVEUP) {
        thGiveUp = true; // transport dead: idle until the next segment
        thQueue = [];
      } else {
        thQueue.unshift(item); // retry this chunk after a beat
        clearTimeout(thRetryTimer);
        thRetryTimer = setTimeout(thPump, 2000);
      }
      if (thVisibleOk()) thRender();
    });
  }

  function thBuildSub() {
    var olds = document.querySelectorAll('#zprism-thought-style,#zprism-thought-sub');
    for (var i = 0; i < olds.length; i++) olds[i].remove();
    var st = document.createElement('style');
    st.id = 'zprism-thought-style';
    st.textContent =
      '#zprism-thought-sub{position:fixed;z-index:2147482998;display:none;max-width:72vw;' +
      'padding:6px 10px;font:11px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;' +
      'color:var(--color-foreground,#e5e5e5);background:color-mix(in srgb,var(--color-popover,#161616) 92%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 22%,transparent);' +
      'border-radius:9px;box-shadow:0 6px 20px rgba(0,0,0,.4);backdrop-filter:blur(6px);' +
      'pointer-events:none;user-select:none;-webkit-user-select:none;opacity:0;transition:opacity .25s}' +
      '#zprism-thought-sub.show{opacity:1}' +
      '#zprism-thought-sub .zp-th-orig{color:var(--color-foreground-subtle,#8a9a91);' +
      'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:64vw;margin-bottom:2px}' +
      '#zprism-thought-sub .zp-th-zh{white-space:normal;max-height:5.2em;overflow:hidden;' +
      '-webkit-mask-image:linear-gradient(#000 78%,transparent);mask-image:linear-gradient(#000 78%,transparent)}' +
      '#zprism-thought-sub .zp-th-badge{opacity:.4;font-size:9px;letter-spacing:.08em;margin-right:5px}' +
      /* full-text scrollable state (expand trigger): the same owned overlay
       * grows into a scrollable transcript list — no new top-level node */
      '#zprism-thought-sub.zp-th-expanded{max-width:66vw;max-height:46vh;overflow-y:auto;' +
      'pointer-events:auto;user-select:text;-webkit-user-select:text}' +
      '#zprism-thought-sub.zp-th-expanded .zp-th-zh{max-height:none;overflow:visible;' +
      '-webkit-mask-image:none;mask-image:none}' +
      '#zprism-thought-sub .zp-th-pair + .zp-th-pair{margin-top:6px;padding-top:6px;' +
      'border-top:1px solid var(--color-border,#27272a)}' +
      '#zprism-thought-sub .zp-th-psrc{color:var(--color-foreground-subtle,#8a9a91);' +
      'white-space:normal;word-break:break-word}' +
      '#zprism-thought-sub .zp-th-pdst{white-space:normal;word-break:break-word}' +
      '#zprism-thought-sub .zp-th-pending{opacity:.55;font-style:italic}';
    document.documentElement.appendChild(st);
    var sub = document.createElement('div');
    sub.id = 'zprism-thought-sub';
    sub.setAttribute('data-zprism-owned', '1');
    sub.innerHTML = '<div class="zp-th-orig"></div><div class="zp-th-zh"></div>';
    document.documentElement.appendChild(sub);
    return sub;
  }

  function thTickerRow() {
    var st = document.querySelector('[data-reasoning-streaming-text]');
    if (!st || !st.isConnected) return null;
    var row = st.closest('[data-slot="collapsible-trigger"]') || st.closest('[data-slot="collapsible"]') || st;
    var r = row.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return { el: row, rect: r, ticker: String(st.textContent || '') };
  }

  function thPlace(sub, row) {
    var x = Math.max(8, Math.min(row.rect.left, window.innerWidth - (sub.offsetWidth || 260) - 8));
    var y = row.rect.bottom + 6;
    var h = sub.offsetHeight || 40;
    if (y + h > window.innerHeight - 8) y = Math.max(8, row.rect.top - h - 6);
    sub.style.left = Math.round(x) + 'px';
    sub.style.top = Math.round(y) + 'px';
  }

  /* Late pump responses and cache hits must not resurrect a hidden subtitle:
   * renders from the async paths are gated on the live-visibility state
   * (active segment, mode on, not language-skipped). expand mode shows
   * nothing during the sample-only stream phase — visibility starts only
   * once the segment's expansion has fired (full-text list), and it stays
   * renderable after the segment ends (late-expand window) until the next
   * segment or a mode/trigger switch retires it. */
  function thVisibleOk() {
    if (thMode === 'off' || thSkip) return false;
    if (thTrigger === 'expand') return thExpanded;
    return thActive;
  }

  /* ---- expand trigger: sample-only buffer → on-demand full translation -- */

  /* Drain the whole unconsumed buffer through cap-bounded sentence slicing.
   * thCut() alone can't be reused for a bulk drain: its scan window only
   * bounds a terminator-LESS stretch, so sentence-dense text cuts straight
   * through to the buffer end — fine for the live stream where the 350ms
   * cadence bounds each chunk naturally, but a one-shot drain would post
   * the whole 64KB tail as a single giant request. Here every chunk is
   * TH_CHUNK_CHARS..2×TH_CHUNK_CHARS: cut at the first terminator past the
   * cap, hard-cap when a terminator-less stretch runs long. Terminator set
   * mirrors thCut exactly. */
  function thExpandDrain() {
    var guard = 0;
    while (thQueuedFrom < thBuf.length && guard++ < 8192) {
      var to = thQueuedFrom + TH_CHUNK_CHARS;
      if (to >= thBuf.length) {
        to = thBuf.length;
      } else {
        var found = 0;
        var hardEnd = Math.min(thBuf.length, to + TH_CHUNK_CHARS);
        for (var i = to; i < hardEnd; i++) {
          var ch = thBuf[i];
          if (ch === '.' || ch === '!' || ch === '?' || ch === ';' || ch === '\n' ||
              ch === '。' || ch === '!' || ch === '?' || ch === ';') { found = i + 1; break; }
        }
        if (found > 0) to = found;
      }
      thEnqueue(thQueuedFrom, to);
    }
  }

  /* Fires ONCE per segment: on the full-text container mounting (or via
   * thought.flushExpand() in tests). Fold + re-expand never re-translates;
   * thSegmentStart resets the flag for the next segment. */
  function thExpandTrigger() {
    if (thMode === 'off' || thExpanded) return;
    thExpanded = true;
    thExpandDrain();
    if (thVisibleOk()) thRender(); // routes to the full-text list
  }

  /* Full-text scrollable render (expand mode): the owned overlay lists every
   * translated pair — bilingual = src + dst per pair, immersive = dst only
   * (same semantics as the ticker form). Content rebuilds only when the
   * signature drifts; the pending tail mirrors thBusy/thQueue like the '…'
   * in the ticker form. */
  function thRenderFull() {
    var sub = document.getElementById('zprism-thought-sub') || thBuildSub();
    var orig = sub.querySelector('.zp-th-orig');
    var zhEl = sub.querySelector('.zp-th-zh');
    var badge = thEngine === 'glm' ? 'GLM' : 'MT';
    orig.style.display = 'none';
    sub.classList.add('zp-th-expanded');
    var sig = thMode + '|' + badge + '|' + thLines.length + '|' + ((thBusy || thQueue.length) ? 'p' : 'i') + '|' + (thFails > 0 && !thLines.length ? 'f' : 'n');
    for (var i = 0; i < thLines.length; i++) {
      sig += '|' + thLines[i].dst;
    }
    if (zhEl._zpFullSig !== sig) {
      zhEl._zpFullSig = sig;
      var h = '<span class="zp-th-badge">' + badge + '</span>';
      if (!thLines.length && thFails > 0 && !(thBusy || thQueue.length)) {
        h += '<div class="zp-th-pending">(字幕通道不可用)</div>';
      } else {
        var parts = [];
        for (var q = 0; q < thLines.length; q++) {
          var l = thLines[q];
          parts.push('<div class="zp-th-pair">' +
            (thMode === 'bilingual' ? '<div class="zp-th-psrc">' + wbEsc(String(l.src || '')) + '</div>' : '') +
            '<div class="zp-th-pdst">' + wbEsc(String(l.dst || '')) + '</div></div>');
        }
        if (thBusy || thQueue.length || (!thLines.length && thBuf.length > thQueuedFrom)) {
          parts.push('<div class="zp-th-pending">…</div>');
        }
        h += parts.join('');
      }
      zhEl.innerHTML = h;
    }
    thExpandPlace(sub);
    sub.style.display = 'block';
    sub.classList.add('show');
  }

  /* Anchor: the ticker row while it lives, else the expanded full-text
   * container, else keep the last fixed position (late expand after the
   * block unmounted). */
  function thExpandPlace(sub) {
    var r = null;
    var row = thTickerRow();
    if (row) r = row.rect;
    else {
      var el = document.querySelector('[data-testid="chat-reasoning-content"]');
      if (el && el.isConnected) r = el.getBoundingClientRect();
    }
    if (!r || (!r.width && !r.height)) return;
    var x = Math.max(8, Math.min(r.left, window.innerWidth - (sub.offsetWidth || 320) - 8));
    var y = r.bottom + 6;
    var h = Math.min(sub.offsetHeight || 120, Math.round(window.innerHeight * 0.46));
    if (y + h > window.innerHeight - 8) y = Math.max(8, r.top - h - 6);
    sub.style.left = Math.round(x) + 'px';
    sub.style.top = Math.round(y) + 'px';
  }

  /* Trigger-axis hot switch. stream→expand stops the streaming translation
   * tail: queued-but-unposted chunks are dropped AND the consume pointer is
   * rewound by exactly their length, so the expand drain re-includes that
   * raw text (no lost span; completed in-flight requests stay done and
   * cached). expand→stream retires the full-text list and falls back to the
   * live subtitle path on the next tick. */
  function thSetTrigger(t) {
    if (t !== 'stream' && t !== 'expand') return thTrigger;
    if (t === thTrigger) return thTrigger;
    if (t === 'expand') {
      var back = 0;
      for (var i = 0; i < thQueue.length; i++) back += thQueue[i].src.length;
      if (back > 0 && back <= thQueuedFrom) thQueuedFrom -= back;
      thQueue = [];
    } else {
      var sub = document.getElementById('zprism-thought-sub');
      thExpanded = false;
      if (sub) sub.classList.remove('zp-th-expanded');
      thHide();
    }
    thTrigger = t;
    thSavePrefs();
    return thTrigger;
  }

  function thRender() {
    if (thTrigger === 'expand' && thExpanded) { thRenderFull(); return; }
    var sub = document.getElementById('zprism-thought-sub');
    if (!sub) return;
    sub.classList.remove('zp-th-expanded'); // mutual exclusion with the full-text form
    var zh = thLines.map(function (l) { return l.dst; }).join(' ');
    if (thBusy || thQueue.length) zh += ' …';
    if (thFails > 0 && !zh) zh = '(字幕通道不可用)';
    var orig = sub.querySelector('.zp-th-orig');
    var zhEl = sub.querySelector('.zp-th-zh');
    var badge = thEngine === 'glm' ? 'GLM' : 'MT';
    if (thMode === 'bilingual') {
      orig.style.display = '';
      orig.textContent = thCurTicker.slice(-160);
      zhEl.innerHTML = '<span class="zp-th-badge">' + badge + '</span>';
      zhEl.appendChild(document.createTextNode(zh));
    } else {
      orig.style.display = 'none';
      zhEl.innerHTML = '<span class="zp-th-badge">' + badge + '</span>';
      zhEl.appendChild(document.createTextNode(zh));
    }
    sub.style.display = 'block';
    sub.classList.add('show');
  }

  function thHide() {
    var sub = document.getElementById('zprism-thought-sub');
    if (!sub) return;
    sub.classList.remove('show');
    clearTimeout(thFadeTimer);
    thFadeTimer = setTimeout(function () {
      var s2 = document.getElementById('zprism-thought-sub');
      if (s2 && !s2.classList.contains('show')) s2.style.display = 'none';
    }, 300);
  }

  function thSegmentStart() {
    thBuf = '';
    thQueuedFrom = 0;
    thLines = [];
    thStopQueue();
    thFails = 0;
    thGiveUp = false;
    thSkip = false;
    thCurTicker = '';
    thLastGrowAt = 0;
    thStats.segments++;
    clearTimeout(thFadeTimer);
    /* expand trigger state is per-segment: fold/unfold of the same block
     * never re-translates, but a fresh segment starts the cycle over (the
     * full-text list retires — form class included — until the new block
     * is expanded) */
    thExpanded = false;
    if (thTrigger === 'expand') {
      var thSub = document.getElementById('zprism-thought-sub');
      if (thSub) thSub.classList.remove('zp-th-expanded');
      thHide();
    }
  }

  function thoughtTick() {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    var row = thTickerRow();
    if (!row) {
      if (thActive) {
        // segment ended. stream: flush the remainder + fade the subtitle.
        // expand: no tail flush — the raw buffer stays un-translated until
        // the block is actually expanded, and an open full-text list keeps
        // showing while the late-expand window lasts.
        thActive = false;
        if (thMode !== 'off' && thTrigger !== 'expand') {
          var end = thCut(true);
          if (end > thQueuedFrom) thEnqueue(thQueuedFrom, end);
        }
        if (!(thTrigger === 'expand' && thExpanded)) thHide();
      }
      /* late-expand window: the raw buffer survives until the next segment
       * starts, so an expansion seconds after the segment ended (block
       * remount / fold open) still drains the buffer. One presence check
       * per tick — tick polling over a MutationObserver is by design
       * (≤350ms detection latency accepted). */
      if (thTrigger === 'expand' && thMode !== 'off' && !thSkip && !thExpanded && thBuf.length &&
          document.querySelector('[data-testid="chat-reasoning-content"]')) {
        thExpandTrigger();
      }
      return;
    }
    if (!thActive) {
      thActive = true;
      thSegmentStart();
    }
    if (thMode === 'off') return;
    var grew = row.ticker && row.ticker !== thCurTicker;
    thCurTicker = row.ticker;
    if (grew) {
      thAppendTicker(row.ticker);
      // long CJK stretch → whole segment needs no translation
      if (!thSkip && thBuf.length > 200 && thMostlyCjk(thBuf.slice(-400))) {
        thSkip = true;
        thQueue = [];
        thStats.skipped++;
        thHide();
      }
    }
    if (thTrigger === 'expand') {
      /* sample-only phase: zero translate scheduling, zero ticker subtitle.
       * The same presence check gates the once-per-segment auto trigger. */
      if (!thSkip && !thExpanded && thBuf.length &&
          document.querySelector('[data-testid="chat-reasoning-content"]')) {
        thExpandTrigger();
      }
      if (thExpanded && (thLines.length || thQueue.length || thBusy)) thRender();
      return;
    }
    /* flush scheduling runs EVERY tick (not only on growth): once the ticker
     * freezes the `grew` branch goes quiet and the remainder would sit
     * unflushed until segment end — the idle flush must stay reachable */
    if (!thSkip && thBuf.length > thQueuedFrom) {
      var idle = Date.now() - thLastGrowAt > TH_IDLE_FLUSH_MS;
      var to = thCut(false);
      if (to > thQueuedFrom && (idle || to - thQueuedFrom >= Math.min(TH_CHUNK_CHARS, 160))) {
        thEnqueue(thQueuedFrom, to);
      }
    }
    if (thSkip) return;
    var sub = document.getElementById('zprism-thought-sub') || thBuildSub();
    thPlace(sub, row);
    if (thLines.length || thQueue.length || thBusy) thRender();
  }

  function thoughtBuild() {
    thBuildSub();
    zpAddInterval(thoughtTick, TH_TICK_MS, { pauseWhenHidden: true });
    var thInitTimer = setTimeout(function () {
      if (!zpStale() && !document.hidden) thoughtTick();
    }, 500);
    zpAddDisposer(function () {
      clearTimeout(thInitTimer);
      clearTimeout(thFadeTimer);
      thStopQueue();
    });
  }

  function thCycleMode() {
    var order = ['bilingual', 'immersive', 'off'];
    thMode = order[(order.indexOf(thMode) + 1) % order.length];
    thSavePrefs();
    if (thMode === 'off') { thStopQueue(); thHide(); }
    return thMode;
  }
  function thCycleEngine() {
    thEngine = thEngine === 'mt' ? 'glm' : 'mt';
    thSavePrefs();
    return thEngine;
  }
  function thSettingsApiGet() {
    return { mode: thMode, engine: thEngine, trigger: thTrigger };
  }

  /* On-demand channel health probe (GET {omniMeta.baseUrl}/health with
   * X-ZPrism-Token header, mirroring 09-session.js). Never runs on a timer;
   * called when the settings diagnostics sub-card expands or on manual re-probe.
   * Result shape: { ok, state: 'ok'|'auth'|'unreachable'|'disabled', version,
   * rtt, status, error, at }. Token is never returned or embedded in errors. */
  function thNotifyDiag() {
    if (zpStale()) return;
    if (typeof spSyncThoughtDiag === 'function') {
      var card = document.getElementById('zprism-settings-card');
      if (card && card.isConnected) spSyncThoughtDiag(card);
    }
  }

  function thProbe() {
    var seq = ++thProbeSeq;
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) {
      var offRes = {
        ok: false, state: 'disabled', version: null,
        rtt: null, status: null, error: 'gateway-disabled', at: Date.now()
      };
      thProbePending = false;
      thProbeLast = offRes;
      thNotifyDiag();
      return Promise.resolve(Object.assign({}, offRes));
    }
    var tok = m.token;
    var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    thProbePending = true;
    thNotifyDiag();
    var finish = function (res) {
      if (!zpStale() && seq === thProbeSeq) {
        thProbePending = false;
        thProbeLast = res;
        thNotifyDiag();
      }
      return Object.assign({}, res);
    };
    var elapsed = function () {
      var now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      return Math.max(0, Math.round(now - t0));
    };
    try {
      return fetch(m.baseUrl + '/health', {
        headers: { 'X-ZPrism-Token': tok },
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(3000) : undefined,
      }).then(function (r) {
        var rtt = elapsed();
        if (r.status === 401 || r.status === 403) {
          return finish({
            ok: false, state: 'auth', version: null,
            rtt: rtt, status: r.status, error: 'HTTP ' + r.status, at: Date.now()
          });
        }
        if (!r.ok) {
          return finish({
            ok: false, state: 'unreachable', version: null,
            rtt: rtt, status: r.status, error: 'HTTP ' + r.status, at: Date.now()
          });
        }
        return r.json().then(function (j) {
          if (j && j.ok) {
            return finish({
              ok: true, state: 'ok',
              version: j.version != null ? String(j.version) : '',
              rtt: rtt, status: r.status, error: '', at: Date.now()
            });
          }
          return finish({
            ok: false, state: 'unreachable', version: null,
            rtt: rtt, status: r.status,
            error: thSanitizeErr(j && j.error || 'bad-health', tok), at: Date.now()
          });
        }, function (je) {
          return finish({
            ok: false, state: 'unreachable', version: null,
            rtt: rtt, status: r.status, error: thSanitizeErr(je, tok), at: Date.now()
          });
        });
      }).catch(function (e) {
        return finish({
          ok: false, state: 'unreachable', version: null,
          rtt: elapsed(), status: null, error: thSanitizeErr(e, tok), at: Date.now()
        });
      });
    } catch (e) {
      return Promise.resolve(finish({
        ok: false, state: 'unreachable', version: null,
        rtt: elapsed(), status: null, error: thSanitizeErr(e, tok), at: Date.now()
      }));
    }
  }

  function thProbeState() {
    return {
      pending: thProbePending,
      result: thProbeLast ? Object.assign({}, thProbeLast) : null
    };
  }


