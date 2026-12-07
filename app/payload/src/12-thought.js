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
  /* The recovery budget is the service's, never this module's: these two beats
   * only pace the page for answers the gateway gave without a schedule
   * (local admission) or for a socket that produced no answer at all. */
  var TH_BUSY_RETRY_MS = 700;
  var TH_LOST_RETRY_MS = 2000;
  var TH_WAIT_MAX_MS = 150000;   // a service wait is clamped, not trusted blindly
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
  /* Full ordered pair list for the on-demand expansion. thLines is the live
   * ticker window (last 8) and its cap must not leak into the expanded
   * full-text form; thTask owns the whole task and grows only while the
   * expand trigger is active, so it stays bounded by TH_EXPAND_BUF_MAX. */
  var thTask = [];           // [{src, dst}] complete expand task, in order
  var thCurTicker = '';
  var thLastGrowAt = 0;
  var thQueue = [];          // [{src}] awaiting POST
  var thBusy = false;
  var thRetryTimer = 0;
  var thEpoch = 0;
  var thFails = 0;
  /* ---- task ownership (the gateway cannot cancel or retry what it cannot
   * attribute, and "cancel A must not kill B" is untestable without it) ----
   * one owner per injected generation, one task per reasoning segment, one
   * stable chunkId per queued chunk so a retry never looks like new text.
   * All parts stay inside the gateway id alphabet [A-Za-z0-9._:-]{1,64}. */
  var TH_OWNER_ID_CACHE = '';
  /* Lazy: this module's top level runs before 20-boot assigns the generation,
   * so the id is built on first use, not at parse time. */
  function thOwner() {
    if (!TH_OWNER_ID_CACHE) {
      var g = String(window.__zpGen || (typeof ZP_GEN === 'number' ? ZP_GEN : 0) || 0);
      TH_OWNER_ID_CACHE = 'w' + g + '-' + String(PRISM_HASH || 'x').slice(0, 8) +
        '-' + Math.random().toString(36).slice(2, 10);
    }
    return TH_OWNER_ID_CACHE;
  }
  function thSession() {
    var s = typeof zpSessionId === 'string' ? zpSessionId : '';
    return (s || 'none').slice(0, 64);
  }
  function thGeneration() {
    return 'g' + String(window.__zpGen || (typeof ZP_GEN === 'number' ? ZP_GEN : 0) || 0);
  }
  var thTaskSeq = 0;
  var thChunkSeq = 0;
  var thReqSeq = 0;
  var thActionSeq = 0;
  var thTaskId = 't1';
  var thInflight = null;         // { ctrl, item, reqId, taskId } | null
  var thWaitArmed = false;       // one wake-up per service window, never a poll loop
  /* Mirror of the last status the service gave this window. It carries no
   * counters of its own: the page obeys `nextAllowedAt`, stops on `exhausted`
   * and resumes when the service (or a user retry) says otherwise. */
  var thSvc = { state: 'ready', cycleId: null, nextAllowedAt: 0, waitMs: 0, roundsLeft: null, errorClass: null, at: 0 };
  /* Honesty about what the transcript does NOT contain: raw characters pushed
   * out of the rolling expand window, and chunks dropped by a switch. */
  var thHeadDropped = 0;
  var thGaps = 0;
  var thFadeTimer = 0;
  var thStats = { requests: 0, cacheHits: 0, fails: 0, charsIn: 0, segments: 0, skipped: 0, waited: 0, stopped: 0, cancelled: 0, retries: 0 };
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
      /* dropped raw head is disclosed in the transcript, never silently lost */
      thHeadDropped += drop;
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
    thWaitArmed = false;
    clearTimeout(thRetryTimer);
    thRetryTimer = 0;
    /* An un-posted queue is not a cancelled task. The socket has to actually
     * close, or the page keeps spending upstream quota (and DOM writes) for
     * text that was retired several ticks ago. */
    thAbortInflight();
  }

  function thAbortInflight() {
    var inf = thInflight;
    if (!inf) return false;
    thInflight = null;
    if (inf.ctrl) { try { inf.ctrl.abort(); } catch (e) {} }
    return true;
  }

  function thSvcReset() {
    var was = thSvc.state;
    thSvc = { state: 'ready', cycleId: null, nextAllowedAt: 0, waitMs: 0, roundsLeft: null, errorClass: null, at: 0 };
    thRetryNote = '';
    if (was !== 'ready') thNotifyDiag();
  }

  /* Records the service's answer so the page and the diagnostics card speak
   * from one source. A wait never counts as a payload-side failure. */
  function thSvcFrom(j) {
    var st = j.status || (j.ok ? 'result' : 'error');
    var abs = Number(j.nextAllowedAt) || 0;
    /* at most one channel sentence is visible: whatever the service says next
     * supersedes the outcome line a manual retry left behind */
    var changed = thSvc.state !== st;
    if (changed) thRetryNote = '';
    thSvc.state = st;
    thSvc.cycleId = j.cycleId || null;
    thSvc.roundsLeft = typeof j.roundsLeft === 'number' ? j.roundsLeft : null;
    thSvc.errorClass = j.errorClass || null;
    thSvc.nextAllowedAt = abs;
    /* the absolute deadline wins when it is later than the relative hint, so a
     * slow render of the previous answer cannot make the page wake early */
    thSvc.waitMs = Math.max(0, Math.min(TH_WAIT_MAX_MS,
      Math.max(Number(j.waitMs) || 0, abs ? abs - Date.now() : 0)));
    thSvc.at = Date.now();
    /* The card mirrors this same object, so a stop reached through the ordinary
     * pump has to reach the card too — otherwise the subtitle offers the entry
     * while the diagnostics row still reports its previous verdict. */
    if (changed) thNotifyDiag();
    return st;
  }

  /* One resolved pair: the ticker keeps its rolling last-8 window, the expand
   * task keeps every pair in order. */
  function thPushLine(src, dst) {
    thLines.push({ src: src, dst: dst });
    if (thLines.length > 8) thLines = thLines.slice(-8);
    /* fixed ordinal: the expanded transcript is numbered by arrival, so a late
     * or missing pair is visible as a hole instead of silently renumbering */
    if (thTrigger === 'expand') thTask.push({ src: src, dst: dst, n: thTask.length + 1 });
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
      thPushLine(src, thCache[key].d);
      if (thVisibleOk()) thRender();
      return;
    }
    thQueue.push({ src: src, key: key, taskId: thTaskId, chunkId: 'c' + (++thChunkSeq) });
    thPump();
  }

  /* Attribution for one outbound request. chunkId is pinned to the queue item,
   * so a retried chunk is recognisably the same text and requestId marks the
   * attempt; only the gateway's `retry` op adds an actionId. */
  function thTaskIds(item) {
    return {
      ownerId: thOwner(), generation: thGeneration(), sessionId: thSession(),
      taskId: (item && item.taskId) || thTaskId,
      chunkId: (item && item.chunkId) || 'c0',
      requestId: 'r' + (++thReqSeq)
    };
  }

  function thArmWait() {
    if (thWaitArmed) return;
    thWaitArmed = true;
    clearTimeout(thRetryTimer);
    var until = thSvc.nextAllowedAt ? thSvc.nextAllowedAt - Date.now() : thSvc.waitMs;
    thRetryTimer = setTimeout(function () {
      thRetryTimer = 0;
      thWaitArmed = false;
      /* The service's window has closed, so this page may ask once more on the
       * service's own budget. Dropping the mirrored wait is what turns "stay
       * quiet until T" back into "one admitted round after T"; leaving it set
       * would re-arm forever and the transcript would never finish. */
      if (thSvc.state === 'waiting' || thSvc.state === 'blocked') thSvcReset();
      thPump();
    }, Math.max(250, until));
  }

  /* One admitted round per service window, owned from post to settlement. The
   * payload no longer keeps a retry budget of its own: `waiting`/`blocked` are
   * obeyed against the service deadline, `busy` is local admission, `exhausted`
   * stops this page until the user acts, and only an answerless socket stays a
   * page-side transport failure. */
  function thPump() {
    if (zpStale() || thMode === 'off') { thStopQueue(); return; }
    if (thBusy || !thQueue.length) return;
    if (thSvc.state === 'exhausted') return;
    if (thSvc.state === 'waiting' || thSvc.state === 'blocked') { thArmWait(); return; }
    if (!omniMeta || !omniMeta.baseUrl || !omniMeta.token) return; // gateway not known yet
    var item = thQueue.shift();
    var epoch = thEpoch;
    var ids = thTaskIds(item);
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    thBusy = true;
    thStats.requests++;
    thStats.charsIn += item.src.length;
    thInflight = { ctrl: ctrl, item: item, reqId: ids.requestId, taskId: ids.taskId };
    var url = omniMeta.baseUrl + '/api/translate';
    var body = { text: item.src, engine: thEngine, target: 'zh-CN', op: 'submit' };
    for (var k in ids) body[k] = ids[k];
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZPrism-Token': omniMeta.token },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      /* the recovery schedule rides in 202/429/503 bodies as well, so the
       * status line alone can never be the signal the page acts on */
      return r.json().then(function (j) { return j; }, function () { return null; });
    }).then(function (j) {
      if (zpStale() || epoch !== thEpoch || thMode === 'off') return;
      thBusy = false;
      thInflight = null;
      var st = j ? thSvcFrom(j) : 'error';
      if (st === 'result') {
        thFails = 0;
        thSvcReset();
        if (j.skipped) { thStats.skipped++; }
        else {
          thCachePut(item.key, item.src, j.translated);
          thPushLine(item.src, j.translated);
        }
        if (thVisibleOk()) thRender();
        thPump();
        return;
      }
      if (st === 'cancelled') { thStats.cancelled++; thPump(); return; }
      if (st === 'waiting' || st === 'blocked') {
        thStats.waited++;
        thQueue.unshift(item);
        thArmWait();
        if (thVisibleOk()) thRender();
        return;
      }
      if (st === 'busy') {
        thQueue.unshift(item);
        clearTimeout(thRetryTimer);
        thRetryTimer = setTimeout(thPump, TH_BUSY_RETRY_MS);
        return;
      }
      if (st === 'exhausted') {
        // the channel stopped spending; only an explicit user retry continues
        thStats.stopped++;
        thQueue.unshift(item);
        if (thVisibleOk()) thRender();
        return;
      }
      if (st === 'error' && j && j.errorClass === 'input') {
        /* the text's own problem (shape/masking): re-posting it cannot help,
         * and silently dropping it would leave an unmarked hole */
        thStats.fails++;
        thGaps++;
        thSvcReset();
        thLastError = thSanitizeErr(new Error(String(j.error || 'input')), omniMeta && omniMeta.token);
        if (thVisibleOk()) thRender();
        thPump();
        return;
      }
      thTransportFail(item, null, 'HTTP translate');
    }).catch(function (e) {
      if (zpStale() || epoch !== thEpoch || thMode === 'off') return;
      thBusy = false;
      thInflight = null;
      if (e && e.name === 'AbortError') { thStats.cancelled++; thPump(); return; }
      thTransportFail(item, e, null);
    });
  }

  /* No usable service answer: the page keeps its own single retry beat (the
   * budget is the channel's, but a socket that never spoke carries no
   * schedule), and the chunk stays queued so the transcript keeps its order. */
  function thTransportFail(item, e, fallbackMsg) {
    thFails++;
    thStats.fails++;
    thSvc.state = 'unreachable';
    thSvc.at = Date.now();
    thSvc.waitMs = TH_LOST_RETRY_MS;
    thSvc.cycleId = null;
    thSvc.roundsLeft = null;
    thSvc.nextAllowedAt = 0;
    thLastError = thSanitizeErr(e || new Error(fallbackMsg || 'translate failed'), omniMeta && omniMeta.token);
    if (item) thQueue.unshift(item);
    thWaitArmed = false;
    clearTimeout(thRetryTimer);
    thRetryTimer = setTimeout(thPump, TH_LOST_RETRY_MS);
    if (thVisibleOk()) thRender();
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
      /* disclosure row for what the transcript knowingly omits — deliberately
       * not a .zp-th-pair, so pair counts stay "one row per chunk" */
      '#zprism-thought-sub .zp-th-gap{margin-bottom:6px;padding-bottom:4px;font-size:10px;' +
      'color:var(--color-foreground-subtle,#8a9a91);opacity:.8;' +
      'border-bottom:1px dashed var(--color-border,#27272a)}' +
      '#zprism-thought-sub .zp-th-psrc{color:var(--color-foreground-subtle,#8a9a91);' +
      'white-space:normal;word-break:break-word}' +
      '#zprism-thought-sub .zp-th-pdst{white-space:normal;word-break:break-word}' +
      /* the recovery entry (T4): the stopped hint IS the control, so it takes
       * pointer events back inside an otherwise click-through overlay. Existing
       * tokens only — no new colour literal. */
      '#zprism-thought-sub .zp-th-retry{appearance:none;-webkit-appearance:none;border:none;padding:0;' +
      'margin-left:5px;font:inherit;color:var(--color-brand,#2dd4bf);background:transparent;' +
      'cursor:pointer;pointer-events:auto;text-decoration:underline dotted;text-underline-offset:2px}' +
      '#zprism-thought-sub .zp-th-retry:hover{opacity:.78}' +
      '#zprism-thought-sub .zp-th-retry:focus-visible{outline:2px solid var(--color-brand,#2dd4bf);' +
      'outline-offset:2px;border-radius:3px}' +
      '#zprism-thought-sub .zp-th-retry.zp-th-busy{cursor:default;opacity:.65}' +
      '#zprism-thought-sub .zp-th-note{margin-left:6px;opacity:.75;font-style:italic}' +
      '#zprism-thought-sub .zp-th-pending{opacity:.55;font-style:italic}';
    document.documentElement.appendChild(st);
    var sub = document.createElement('div');
    sub.id = 'zprism-thought-sub';
    sub.setAttribute('data-zprism-owned', '1');
    sub.innerHTML = '<div class="zp-th-orig"></div><div class="zp-th-zh"></div>';
    /* One delegated listener serves every repaint of both subtitle forms. The
     * entry is a real <button>, so Enter/Space arrive as a click and keyboard
     * users need no separate key handler; the host never sees the event. */
    sub.addEventListener('click', function (e) {
      var hit = e.target && e.target.closest ? e.target.closest('.zp-th-retry') : null;
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      thRetryTask();
    });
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
    var pend = thBusy || thQueue.length > 0;
    var sig = thMode + '|' + badge + '|' + thTask.length + '|' + (pend ? 'p' : 'i') +
      '|' + thSvc.state + '|' + thHeadDropped + '|' + thGaps + '|' + uiLang +
      /* the entry changes shape without any pair changing: in-flight label and
       * the outcome sentence are part of the signature */
      '|' + (thRetryBusy ? 'b' : '') + '|' + thRetryNote;
    for (var i = 0; i < thTask.length; i++) {
      sig += '|' + thTask[i].dst;
    }
    /* one paint slot, form-prefixed: the ticker and the full-text list share the
     * same .zp-th-zh node, so a form switch must repaint exactly once */
    sig = 'f|' + sig;
    if (zhEl._zpPaintSig !== sig) {
      zhEl._zpPaintSig = sig;
      var h = '<span class="zp-th-badge">' + badge + '</span>';
      var parts = [thGapNote()];
      for (var q = 0; q < thTask.length; q++) {
        var l = thTask[q];
        parts.push('<div class="zp-th-pair">' +
          (thMode === 'bilingual' ? '<div class="zp-th-psrc">' + wbEsc(String(l.src || '')) + '</div>' : '') +
          '<div class="zp-th-pdst">' + wbEsc(String(l.dst || '')) + '</div></div>');
      }
      var note = thStatusText();
      var stopHtml = thRetryHtml();
      if (!note && !stopHtml && pend) note = '…';
      if (!note && !stopHtml && !thTask.length) {
        note = (thBuf.length || thHeadDropped) ? '(尚未译完)' : '(未取得全文)';
      }
      if (note) parts.push('<div class="zp-th-pending">' + note + '</div>');
      /* a stopped round gets its own row where the hint text IS the action, so
       * the transcript never reads "…" over a channel that already gave up */
      if (stopHtml) parts.push('<div class="zp-th-pending">' + stopHtml + '</div>');
      h += parts.join('');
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
      // Carry the ticker window into the task list on the first expansion of a
      // segment; later flips already have their own accumulated task.
      if (!thTask.length) thTask = thLines.slice();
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

  /* The engine IS the channel: its budget, its in-flight round and its armed
   * wait all belong to the engine that opened them. A switch therefore tears the
   * round down and drops the mirrored service state, otherwise an MT answer (or
   * an MT "exhausted") lands on the GLM channel. The text itself stays queued —
   * it still needs translating, just by somebody else. */
  function thSetEngine(e) {
    if (e !== 'mt' && e !== 'glm') return thEngine;
    if (e === thEngine) return thEngine;
    thEngine = e;
    /* Reclaim the round the old channel owns — socket, wait timer and mirrored
     * budget — but keep every chunk that still needs translating. Clearing the
     * queue here would silently delete reasoning text. */
    var lost = thInflight && thInflight.item;
    thEpoch++;
    thAbortInflight();
    if (lost) thQueue.unshift(lost);
    thBusy = false;
    thWaitArmed = false;
    clearTimeout(thRetryTimer);
    thRetryTimer = 0;
    thSvcReset();
    thFails = 0;
    thSavePrefs();
    thPump();
    return thEngine;
  }

  /* One wording source for both forms, driven only by the service mirror.
   * "未取得全文" is a capture gap a retry cannot fix; "尚未译完" is the
   * channel's. The stopped budget is NOT a sentence here: it renders as the
   * recovery entry itself, so the hint and the action are one control. */
  function thStatusText() {
    if (thSvc.state === 'exhausted') return '';
    var hint = thChannelHint(thSvc.state);
    return hint ? '(' + hint + ')' : '';
  }

  /* What the transcript knowingly does not contain. */
  function thGapNote() {
    var n = [];
    if (thHeadDropped > 0) n.push('前 ' + thHeadDropped + ' 字超出窗口');
    if (thGaps > 0) n.push('中段 ' + thGaps + ' 处未译');
    if (!n.length) return '';
    return '<div class="zp-th-gap">' + n.join(' · ') + '</div>';
  }

  function thRender() {
    if (thTrigger === 'expand' && thExpanded) { thRenderFull(); return; }
    var sub = document.getElementById('zprism-thought-sub');
    if (!sub) return;
    sub.classList.remove('zp-th-expanded'); // mutual exclusion with the full-text form
    var zh = thLines.map(function (l) { return l.dst; }).join(' ');
    var stopped = thSvc.state === 'exhausted';
    var note = thStatusText();
    if (note) zh += (zh ? ' ' : '') + note;
    /* a stopped channel never reads as "still working": no ellipsis, no
     * transport fallback under the recovery entry */
    else if (!stopped && (thBusy || thQueue.length)) zh += ' …';
    else if (!stopped && thFails > 0 && !zh) zh = '(' + uiT('thHintLost') + ')';
    var orig = sub.querySelector('.zp-th-orig');
    var zhEl = sub.querySelector('.zp-th-zh');
    var badge = thEngine === 'glm' ? 'GLM' : 'MT';
    var origText = thMode === 'bilingual' ? thCurTicker.slice(-160) : '';
    /* Identical paint means identical nodes. Rebuilding the caption every tick
     * threw away keyboard focus (the recovery entry could never be activated)
     * and churned DOM for text that had not changed. The language is an input
     * here, so a pack switch repaints instead of stranding the old wording. */
    var tsig = thMode + '|' + badge + '|' + zh + '|' + origText + '|' + uiLang +
      '|' + (stopped ? 's' : '') + '|' + (thRetryBusy ? 'b' : '') + '|' + thRetryNote;
    if (thMode === 'bilingual') orig.style.display = '';
    else orig.style.display = 'none';
    sub.style.display = 'block';
    sub.classList.add('show');
    if (zhEl._zpPaintSig === 't|' + tsig) return;
    zhEl._zpPaintSig = 't|' + tsig;
    if (thMode === 'bilingual') {
      orig.textContent = origText;
      zhEl.innerHTML = '<span class="zp-th-badge">' + badge + '</span>';
      zhEl.appendChild(document.createTextNode(zh));
    } else {
      zhEl.innerHTML = '<span class="zp-th-badge">' + badge + '</span>';
      zhEl.appendChild(document.createTextNode(zh));
    }
    if (stopped) thMountRetryEntry(zhEl);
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
    thTask = [];
    thStopQueue();
    thFails = 0;
    /* a new segment is a new task: it may ask the channel once more (the
     * service answers it without spending anything while a budget is closed) */
    thTaskId = 't' + (++thTaskSeq);
    thChunkSeq = 0;
    thHeadDropped = 0;
    thGaps = 0;
    thSvcReset();
    thWaitArmed = false;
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

  /* ---- task operations (T3): what this window owns right now ------------- */

  function thTaskState() {
    var chars = 0;
    for (var i = 0; i < thQueue.length; i++) chars += thQueue[i].src.length;
    return {
      owner: thOwner(), generation: thGeneration(), sessionId: thSession(), taskId: thTaskId,
      chunks: thChunkSeq, queued: thQueue.length, queuedChars: chars,
      inflight: thInflight ? {
        taskId: thInflight.taskId, reqId: thInflight.reqId,
        chunkId: thInflight.item ? thInflight.item.chunkId : null
      } : null,
      service: {
        state: thSvc.state, cycleId: thSvc.cycleId, roundsLeft: thSvc.roundsLeft,
        waitMs: thSvc.waitMs, nextAllowedAt: thSvc.nextAllowedAt,
        errorClass: thSvc.errorClass, at: thSvc.at
      },
      headDropped: thHeadDropped, gaps: thGaps,
      pairs: thTask.length || thLines.length,
      canRetry: thSvc.state === 'exhausted' && !!thSvc.cycleId && thQueue.length > 0,
      /* the very view object the subtitle renders, so the diagnostics card can
       * never invent a second vocabulary for one channel state (T4) */
      retry: thRetryView(),
      lastError: thLastError
    };
  }

  /* Retires THIS window's task and nothing else: the gateway scopes the abort by
   * owner/session/task, so another window's round keeps running to its end. */
  function thCancelTask() {
    var aborted = thAbortInflight();
    var live = aborted || thBusy || thQueue.length > 0;
    thGaps += thQueue.length;
    thQueue = [];
    thBusy = false;
    thWaitArmed = false;
    clearTimeout(thRetryTimer);
    thRetryTimer = 0;
    thSvcReset();
    var m = omniMeta;
    /* A page that never started a round has nothing to retire: staying silent
     * keeps "opt-in means zero outbound" true instead of pinging the gateway on
     * every session switch. */
    if (!live || !m || !m.baseUrl || !m.token) return { sent: false, aborted: aborted };
    var body = { op: 'cancel', engine: thEngine };
    var ids = thTaskIds(null);
    for (var k in ids) body[k] = ids[k];
    fetch(m.baseUrl + '/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZPrism-Token': m.token },
      body: JSON.stringify(body)
    }).then(function () {}, function () {});
    return { sent: true, aborted: aborted };
  }

  /* The only page action that may open a new cycle: it answers the exact cycle
   * this window was shown, carries a fresh action id, and translates the queued
   * chunk rather than any test text. */
  function thRetryNow() {
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) {
      return Promise.resolve({ ok: false, status: 'error', errorClass: 'network', error: 'gateway-unreachable' });
    }
    if (thSvc.state !== 'exhausted' || !thSvc.cycleId) {
      return Promise.resolve({ ok: false, status: 'error', errorClass: 'stale', cycleId: thSvc.cycleId });
    }
    var item = thQueue[0];
    if (!item) return Promise.resolve({ ok: false, status: 'error', errorClass: 'input', error: 'nothing queued' });
    thStats.retries++;
    var ids = thTaskIds(item);
    var body = {
      text: item.src, engine: thEngine, target: 'zh-CN', op: 'retry',
      expectedCycleId: thSvc.cycleId, actionId: 'a' + (++thActionSeq)
    };
    for (var k in ids) body[k] = ids[k];
    return fetch(m.baseUrl + '/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZPrism-Token': m.token },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().then(function (j) { return j; }, function () { return null; });
    }).then(function (j) {
      if (zpStale()) return { ok: false, status: 'cancelled' };
      var st = j ? thSvcFrom(j) : 'error';
      if (st === 'result') {
        thQueue.shift();
        thFails = 0;
        thSvcReset();
        if (!j.skipped) {
          thCachePut(item.key, item.src, j.translated);
          thPushLine(item.src, j.translated);
        }
        if (thVisibleOk()) thRender();
        thPump();
      } else if (st === 'waiting' || st === 'blocked') {
        thStats.waited++;
        thArmWait();
      } else if (st === 'exhausted') {
        thStats.stopped++;
      }
      thNotifyDiag();
      return j || { ok: false, status: 'error', errorClass: 'network' };
    }, function (e) {
      thLastError = thSanitizeErr(e, m.token);
      return { ok: false, status: 'error', errorClass: 'network' };
    });
  }

  /* A session switch retires the task outright: the stream that produced this
   * queue is gone, so its socket, its pending rounds and its service mirror all
   * go with it, and no late answer may write DOM for the previous session. */
  function thRetireSession() {
    thCancelTask();
    thStopQueue();
    thBuf = '';
    thQueuedFrom = 0;
    thLines = [];
    thTask = [];
    thCurTicker = '';
    thLastGrowAt = 0;
    thExpanded = false;
    thActive = false;
    thFails = 0;
    thSvcReset();
    thWaitArmed = false;
    thTaskId = 't' + (++thTaskSeq);
    thChunkSeq = 0;
    thHeadDropped = 0;
    thGaps = 0;
    var sub = document.getElementById('zprism-thought-sub');
    if (sub) sub.classList.remove('zp-th-expanded');
    thHide();
  }

  function thCycleMode() {
    var order = ['bilingual', 'immersive', 'off'];
    thMode = order[(order.indexOf(thMode) + 1) % order.length];
    thSavePrefs();
    if (thMode === 'off') { thStopQueue(); thHide(); }
    return thMode;
  }
  function thCycleEngine() {
    return thSetEngine(thEngine === 'mt' ? 'glm' : 'mt');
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
      /* one /health round serves every surface that reads it: the capability
       * check (19g) repaints from the same answer instead of probing again */
      if (typeof mdSyncDom === 'function') mdSyncDom();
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
            /* the daemon's next-to-inject build, carried on the SAME /health round:
             * it is a claim about a different build, never the running version */
            var b = (j.build && typeof j.build === 'object') ? j.build : null;
            return finish({
              ok: true, state: 'ok',
              version: j.version != null ? String(j.version) : '',
              build: b ? {
                prism: b.prism != null ? String(b.prism) : '',
                boot: b.boot != null ? String(b.boot) : '',
                sandbox: b.sandbox != null ? String(b.sandbox) : '',
                sandboxBoot: b.sandboxBoot != null ? String(b.sandboxBoot) : '',
              } : null,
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


