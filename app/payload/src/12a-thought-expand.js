  /* ---- expand-mode renderer: drain/adopt/full-list ----------------------
   * Split out of 12-thought.js for the 1200-line module ratchet. Owns the
   * expand trigger axis: the one-shot drain through the sentence chunker,
   * the containment-checked full-text adoption (吸收计划 §4.6), the
   * scrollable full-text overlay render and its anchor placement. All
   * state (thBuf, thQueuedFrom, thHeadDropped, thExpanded, thTask) and the
   * constants stay in 12-thought.js — this file is functions only. */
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
    thExpandAdopt();
    thExpandDrain();
    if (thVisibleOk()) thRender(); // routes to the full-text list
  }

  /* 吸收计划 §4.6: on expansion the host's own full-text container is the
   * preferred source; the sampled tail buffer is only the fallback. Adoption
   * is containment-checked (the container must actually contain the tail we
   * saw — a different render would fabricate text), works while the stream
   * kept growing past the sample, and is capped with the cap disclosed
   * through the head-drop counter. */
  function thExpandAdopt() {
    var el = document.querySelector('[data-testid="chat-reasoning-content"]');
    var full = el && el.isConnected ? String(el.textContent || '') : '';
    if (!full || full.length <= thBuf.length) return;
    var at = thBuf ? full.indexOf(thBuf) : 0;
    if (thBuf && at < 0) return;
    if (full.length > TH_EXPAND_ADOPT_MAX) {
      thHeadDropped += full.length - TH_EXPAND_ADOPT_MAX;
      full = full.slice(full.length - TH_EXPAND_ADOPT_MAX);
      at = thBuf ? full.indexOf(thBuf) : 0; // the sampled tail survives the cap by construction
    }
    /* the consumed offset rides the buffer: the tail we adopt from carries the
     * same text at a shifted position, so the drain continues after it */
    thQueuedFrom = thBuf ? at + thQueuedFrom : 0;
    thBuf = full;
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

