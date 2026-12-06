  /* ---- one recovery action, two entries (T4) ----------------------------
   * The exhausted subtitle hint and the diagnostics-card pill are the same
   * control seen from two surfaces, so both call thRetryTask(): one shared
   * in-flight promise (two clicks post a single op:'retry'), the cycleId this
   * window was shown (thRetryNow refuses anything else), and only queued
   * reasoning text — never a probe string. thRetryNote is the sentence the last
   * attempt left behind; any new service state supersedes it, so at most one
   * channel sentence is ever visible. Split out of 12-thought.js for the
   * 1200-line module ratchet. */
  var thRetryBusy = false;
  var thRetryInflight = null;
  var thRetryNote = '';

  /* the one wording source for a channel state, quoted verbatim by the subtitle
   * and by the diagnostics card so the two can never drift apart */
  function thChannelHint(st) {
    if (st === 'exhausted') return uiT('thHintStop');
    if (st === 'waiting' || st === 'blocked') return uiT('thHintWait');
    if (st === 'unreachable') return uiT('thHintLost');
    return '';
  }

  /* what the gateway's answer means in the user's language */
  function thRetryNoteKey(r) {
    if (!r) return 'thRetryFail';
    if (r.status === 'result') return '';
    if (r.status === 'waiting' || r.status === 'blocked') return 'thRetryWait';
    if (r.status === 'exhausted') return 'thRetryStop';
    if (r.errorClass === 'cooldown') return 'thRetryWait';
    if (r.errorClass === 'input') return 'thRetryNone';
    if (r.errorClass === 'stale' || r.errorClass === 'cancelled') return 'thRetryStale';
    return 'thRetryFail';
  }

  function thRetryView() {
    var stopped = thSvc.state === 'exhausted';
    return {
      stopped: stopped,
      /* whether a click can actually put text on the wire */
      canRetry: stopped && !!thSvc.cycleId && thQueue.length > 0,
      busy: thRetryBusy,
      label: thRetryBusy ? uiT('thHintRetrying') : uiT('thHintStop'),
      note: thRetryNote ? uiT(thRetryNote) : '',
      tip: uiT('thDiagRetryTip')
    };
  }

  /* innerHTML form for the expanded transcript: every string is a localised
   * constant, escaped exactly like the pairs around it. */
  function thRetryHtml() {
    var v = thRetryView();
    if (!v.stopped) return '';
    var h = '<button type="button" class="zp-th-retry' + (v.busy ? ' zp-th-busy' : '') + '"' +
      ' title="' + wbEsc(v.tip) + '"' + (v.busy ? ' aria-disabled="true"' : '') + '>' +
      wbEsc(v.label) + '</button>';
    if (v.note) h += '<span class="zp-th-note">' + wbEsc(v.note) + '</span>';
    return h;
  }

  /* DOM form for the ticker row, which inserts its text as text nodes. */
  function thMountRetryEntry(host) {
    var v = thRetryView();
    if (!v.stopped || !host) return;
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'zp-th-retry' + (v.busy ? ' zp-th-busy' : '');
    b.title = v.tip;
    if (v.busy) b.setAttribute('aria-disabled', 'true');
    b.textContent = v.label;
    host.appendChild(b);
    if (v.note) {
      var n = document.createElement('span');
      n.className = 'zp-th-note';
      n.textContent = v.note;
      host.appendChild(n);
    }
  }

  /* Both surfaces repaint from one call, and neither polls: the subtitle only if
   * it is on screen, the card only if it is mounted (thNotifyDiag guards). */
  function thPaintRecovery() {
    if (zpStale()) return;
    if (thVisibleOk()) thRender();
    thNotifyDiag();
  }

  /* setUiLang() re-syncs every surface that holds localised text; the caption is
   * one of them now that the stopped hint IS a control. Without this the entry
   * keeps the previous pack's wording until the next chunk arrives. */
  function thLangRepaint() {
    if (zpStale()) return;
    if (thVisibleOk()) thRender();
    thNotifyDiag();
  }

  function thRetryTask() {
    /* the shared promise, not a second request: a double click, or the card pill
     * and the subtitle hint racing each other, is still one round for one cycle */
    if (thRetryInflight) return thRetryInflight;
    /* Nothing stopped this channel, so there is no cycle to answer. Refuse here,
     * not through the gateway path: a recovery sentence written over a healthy
     * transcript would be its own false state, and the entries are not even
     * rendered in this case. */
    if (thSvc.state !== 'exhausted') {
      return Promise.resolve({ ok: false, status: 'error', errorClass: 'stale', cycleId: thSvc.cycleId });
    }
    /* a stop with no cycle to answer, or a queue a trigger switch just dropped,
     * is refused inside thRetryNow before anything leaves the page */
    thRetryBusy = true;
    thRetryNote = '';
    thPaintRecovery();
    var settle = function (r) {
      thRetryInflight = null;
      thRetryBusy = false;
      thRetryNote = thRetryNoteKey(r);
      thPaintRecovery();
      return r;
    };
    var p = thRetryNow().then(settle, function () {
      return settle({ ok: false, status: 'error', errorClass: 'network' });
    });
    thRetryInflight = p;
    return p;
  }
