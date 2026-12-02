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
   */
  var LS_THOUGHT_MODE_KEY = '__zprism-thought-mode';   // 'off' | 'bilingual' | 'immersive'
  var LS_THOUGHT_ENGINE_KEY = '__zprism-thought-engine'; // 'mt' | 'glm'
  var LS_THOUGHT_CACHE_KEY = '__zprism-thought-cache';   // { [engine|sha24]: {s, d} } FIFO
  var TH_TICK_MS = 350;
  var TH_CHUNK_CHARS = 600;      // max chars per translation request
  var TH_IDLE_FLUSH_MS = 900;    // no ticker growth → flush the remainder
  var TH_MIN_CHUNK = 24;         // don't translate fragments
  var TH_FAIL_GIVEUP = 4;        // consecutive transport failures → idle for this segment

  var thMode = 'bilingual';
  var thEngine = 'mt';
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
  var thFails = 0;
  var thGiveUp = false;
  var thFadeTimer = 0;
  var thStats = { requests: 0, cacheHits: 0, fails: 0, charsIn: 0, segments: 0, skipped: 0 };
  var thLastError = '';
  try {
    var thModeSaved = localStorage.getItem(LS_THOUGHT_MODE_KEY);
    if (thModeSaved === 'off' || thModeSaved === 'immersive' || thModeSaved === 'bilingual') thMode = thModeSaved;
    var thEngSaved = localStorage.getItem(LS_THOUGHT_ENGINE_KEY);
    if (thEngSaved === 'glm' || thEngSaved === 'mt') thEngine = thEngSaved;
    var thCacheSaved = JSON.parse(localStorage.getItem(LS_THOUGHT_CACHE_KEY) || '{}');
    if (thCacheSaved && typeof thCacheSaved === 'object') { thCache = thCacheSaved; thCacheOrder = Object.keys(thCacheSaved); }
  } catch (e) {}

  function thSavePrefs() {
    try { localStorage.setItem(LS_THOUGHT_MODE_KEY, thMode); } catch (e) {}
    try { localStorage.setItem(LS_THOUGHT_ENGINE_KEY, thEngine); } catch (e) {}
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
    if (!thBuf) { thBuf = T; thLastGrowAt = Date.now(); return; }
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

  function thEnqueue(from, to) {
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
    if (thBusy || thGiveUp || !thQueue.length) return;
    if (!omniMeta || !omniMeta.baseUrl || !omniMeta.token) return; // gateway not known yet
    var item = thQueue.shift();
    thBusy = true;
    thStats.requests++;
    thStats.charsIn += item.src.length;
    var url = omniMeta.baseUrl + '/api/translate?token=' + encodeURIComponent(omniMeta.token);
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZPrism-Token': omniMeta.token },
      body: JSON.stringify({ text: item.src, engine: thEngine, target: 'zh-CN' }),
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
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
      thBusy = false;
      thFails++;
      thStats.fails++;
      thLastError = String(e && e.message || e).slice(0, 120);
      if (thFails >= TH_FAIL_GIVEUP) {
        thGiveUp = true; // transport dead: idle until the next segment
        thQueue = [];
      } else {
        thQueue.unshift(item); // retry this chunk after a beat
        setTimeout(thPump, 2000);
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
      '#zprism-thought-sub .zp-th-badge{opacity:.4;font-size:9px;letter-spacing:.08em;margin-right:5px}';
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
   * (active segment, mode on, not language-skipped). */
  function thVisibleOk() {
    return thActive && thMode !== 'off' && !thSkip;
  }

  function thRender() {
    var sub = document.getElementById('zprism-thought-sub');
    if (!sub) return;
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
    thQueue = [];
    thBusy = false;
    thFails = 0;
    thGiveUp = false;
    thSkip = false;
    thCurTicker = '';
    thLastGrowAt = 0;
    thStats.segments++;
    clearTimeout(thFadeTimer);
  }

  function thoughtTick() {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    var row = thTickerRow();
    if (!row) {
      if (thActive) {
        // segment ended: flush the remainder, fade the subtitle
        thActive = false;
        var end = thCut(true);
        if (end > thQueuedFrom) thEnqueue(thQueuedFrom, end);
        thHide();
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
    });
  }

  function thCycleMode() {
    var order = ['bilingual', 'immersive', 'off'];
    thMode = order[(order.indexOf(thMode) + 1) % order.length];
    thSavePrefs();
    if (thMode === 'off') thHide();
    return thMode;
  }
  function thCycleEngine() {
    thEngine = thEngine === 'mt' ? 'glm' : 'mt';
    thSavePrefs();
    return thEngine;
  }
  function thSettingsSync() {
    var m = document.getElementById('zp-th-mode');
    if (m) m.textContent = thMode === 'off' ? uiT('subOff') : (thMode === 'bilingual' ? uiT('subBi') : uiT('subImm'));
    var g = document.getElementById('zp-th-eng');
    if (g) g.textContent = thEngine === 'glm' ? uiT('engGlm') : uiT('engMt');
  }
  function thSettingsApiGet() {
    return { mode: thMode, engine: thEngine };
  }

