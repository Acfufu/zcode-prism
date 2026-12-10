/* ---- 10a: OUTLINE transcript layer (DB headings + word counts) ---------
 * Split out of 10-workbench.js for the 1200-line module ratchet. Fuses the
 * read-only transcript index (app/transcript.mjs → POST /transcript) into the
 * existing OUTLINE rail: every turn row doubles as a directory entry whose
 * children are the H1–H4 the model actually wrote. Mode A — the tree stays
 * collapsed except for the turn under the viewport, ▸/▾ stays manual, and the
 * session-only fold set costs 0 localStorage keys and 0 new top-level DOM ids
 * (everything lives inside #zprism-wb-outline, which the sweep already owns).
 *
 * Alignment is exact rather than guessed: the host timeline exposes
 * `rows[].turnId`, which IS the DB message id of that turn's prompt, so the
 * page sends the ids it is listing and never asks the daemon to reconstruct
 * turn boundaries. When that contract breaks (gateway off, foreign session,
 * ids absent from the DB) the rail degrades back to the prompt-only list. */
  var wbTxMap = new Map();   // turnId → { h: [[level, title]], w: words }
  var wbTxSig = '';          // signature of the id list wbTxMap answers to
  var wbTxAt = 0;            // when that list was accepted (TTL for streamed turns)
  var wbTxState = 'idle';    // idle | loading | ready | none
  var wbTxSeq = 0;           // drops responses from a superseded request/session
  var wbTxWarn = '';         // one-line degradation note in the rail footer
  var wbTxHinted = false;    // the 300ms "…" was shown → must be cleared on settle
  var wbTxHintTimer = 0;
  var wbTxOpen = new Set();  // turns the user expanded (session-only)
  var wbTxShut = new Set();  // current turn the user collapsed (session-only)
  var wbTxSeekRaf = 0;
  var wbTxPending = null;    // { rowId, nextId, title, tries } heading landing poll
  var WB_TX_TTL = 20000;     // re-pull on open: the streaming turn gains headings
  var WB_TX_MAX_IDS = 600;   // mirrors transcript.mjs MAX_IDS (gateway 400s above)

  /* Turn ids are DB message ids (`msg_…` today). Shape-checked, not prefix-
   * pinned: a host id change must drop the heading layer, never send junk. */
  function wbTurnId(v) {
    var s = typeof v === 'string' ? v : '';
    return /^[A-Za-z0-9_-]{8,90}$/.test(s) ? s : '';
  }

  function wbTxReset() {
    wbTxMap.clear();
    wbTxOpen.clear();
    wbTxShut.clear();
    wbTxSig = '';
    wbTxAt = 0;
    wbTxWarn = '';
    wbTxState = 'idle';
    wbTxSeq++;
    wbTxPending = null;
    if (wbTxHintTimer) { clearTimeout(wbTxHintTimer); wbTxHintTimer = 0; }
    wbTxHinted = false;
  }

  /* Turn ids in outline order, oldest first, capped to the newest window: the
   * rail is read top-down but a >600-turn session is worked at its tail. */
  function wbTxIds() {
    var out = [];
    var list = wbTurnList();
    for (var i = 0; i < list.length; i++) if (list[i].turnId) out.push(list[i].turnId);
    return out.length > WB_TX_MAX_IDS ? out.slice(out.length - WB_TX_MAX_IDS) : out;
  }

  /* djb2 over the id list — cheap, and any change of the listed window (older
   * pages hydrating in, a new turn) must re-pull. */
  function wbTxHash(ids) {
    var h = 5381;
    for (var i = 0; i < ids.length; i++) {
      var s = ids[i];
      for (var j = 0; j < s.length; j++) h = ((h << 5) + h + s.charCodeAt(j)) | 0;
    }
    return (h >>> 0).toString(36) + ':' + ids.length;
  }

  function wbTxIsLive() {
    var api = window.__zprism;
    return !zpStale() && !!api && api.version === PRISM_VERSION;
  }

  function wbTxRerender() {
    var pop = document.getElementById('zprism-wb-outline');
    if (pop && pop.style.display === 'block') wbRenderList(false);
  }

  function wbTxEnsure(force) {
    var m = (typeof omniMeta !== 'undefined') ? omniMeta : null;
    if (!m || !m.baseUrl || !m.token || typeof fetch !== 'function') {
      wbTxState = 'none';
      wbTxWarn = '';
      return false;
    }
    /* Live DOM read, not the cached zpSessionId: the harvest clears this index
     * the instant the pane flips, while the cached id only follows after the
     * session observer's debounce — asking the old session for the new pane's
     * ids would answer "turns not in db" and stall the rail for a whole TTL. */
    var live = (typeof zpReadSessionId === 'function') ? zpReadSessionId() : zpSessionId;
    var sid = (typeof live === 'string' && /^sess_[A-Za-z0-9-]{6,80}$/.test(live)) ? live : '';
    if (!sid) { wbTxState = 'none'; wbTxWarn = ''; return false; }
    var ids = wbTxIds();
    if (!ids.length) { wbTxState = 'none'; wbTxWarn = ''; return false; }
    var sig = sid + '#' + wbTxHash(ids);
    if (!force && sig === wbTxSig && Date.now() - wbTxAt < WB_TX_TTL) return wbTxState === 'ready';
    wbTxSig = sig;
    wbTxAt = Date.now();
    wbTxState = 'loading';
    wbTxWarn = '';
    var seq = ++wbTxSeq;
    if (!wbTxHintTimer) {
      wbTxHintTimer = setTimeout(function () {
        wbTxHintTimer = 0;
        if (!wbTxIsLive() || seq !== wbTxSeq || wbTxState !== 'loading') return;
        wbTxHinted = true;
        wbTxRerender(); // only after 300ms does the pull become visible at all
      }, 300);
    }
    try {
      fetch(m.baseUrl + '/transcript', {
        method: 'POST',
        headers: { 'X-ZPrism-Token': m.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sid, ids: ids }),
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(8000) : undefined,
      }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        wbTxSettle(seq, sid, ids, j);
      }).catch(function () { wbTxSettle(seq, sid, ids, null); });
    } catch (e) {
      wbTxSettle(seq, sid, ids, null);
    }
    return true;
  }

  function wbTxSettle(seq, sid, ids, j) {
    if (!wbTxIsLive() || seq !== wbTxSeq) return; // superseded by a switch/retry
    if (wbTxHintTimer) { clearTimeout(wbTxHintTimer); wbTxHintTimer = 0; }
    wbTxHinted = false;
    if (!j || j.ok !== true || !Array.isArray(j.turns) || j.available !== true) {
      wbTxState = 'none';
      wbTxWarn = (j && j.reason === 'no-db') ? 'no local db' : '';
      wbTxRerender();
      return;
    }
    if (j.session && sid && j.session !== sid) {
      wbTxState = 'none';
      wbTxWarn = 'session drift';
      wbTxRerender();
      return;
    }
    var map = new Map();
    for (var i = 0; i < j.turns.length; i++) {
      var t = j.turns[i];
      if (t && typeof t.id === 'string') map.set(t.id, { h: Array.isArray(t.h) ? t.h : [], w: Number(t.w) || 0 });
    }
    // Per-turn degradation is structural: an id the DB doesn't know yields no
    // entry (never a wrong tree). Only a broadly unaligned id list — the host
    // changing what turnId means, or a session the DB doesn't hold — drops the
    // whole index rather than mixing half a directory into the rail.
    var matched = 0;
    for (var k = 0; k < ids.length; k++) if (map.has(ids[k])) matched++;
    if (matched * 10 < ids.length * 9) {
      wbTxState = 'none';
      wbTxMap.clear();
      wbTxWarn = matched ? 'turn ids unaligned ' + matched + '/' + ids.length : 'turns not in db';
      wbTxRerender();
      return;
    }
    wbTxMap = map;
    wbTxState = 'ready';
    wbTxWarn = j.truncated === 'headings' ? '40+ headings per turn' : (j.truncated ? 'index truncated: ' + j.truncated : '');
    wbTxRerender();
  }

  /* ---- rail rendering -------------------------------------------------- */

  function wbTxK(n) { return n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n); }

  function wbTxNorm(s) {
    return String(s || '').toLowerCase().replace(/[*_`~[\]()#]/g, '').replace(/\s+/g, ' ').trim();
  }

  function wbTxMark(s, filter) {
    var hay = String(s || '');
    var at = filter ? hay.toLowerCase().indexOf(filter) : -1;
    if (at < 0) return wbEsc(hay);
    return wbEsc(hay.slice(0, at)) + '<mark>' + wbEsc(hay.slice(at, at + filter.length)) +
      '</mark>' + wbEsc(hay.slice(at + filter.length));
  }

  function wbTxHeadings(t) {
    if (wbTxState !== 'ready' || !t || !t.turnId) return null;
    var rec = wbTxMap.get(t.turnId);
    return rec && rec.h && rec.h.length ? rec.h : null;
  }

  /* A turn matches a filter through its prompt or through any heading, so the
   * search reads as "where is this talked about", not "who asked about it". */
  function wbTxMatch(t, filter) {
    var hs = wbTxHeadings(t);
    if (!hs) return false;
    for (var i = 0; i < hs.length; i++) if (wbTxNorm(hs[i][1]).indexOf(filter) >= 0) return true;
    return false;
  }

  function wbTxIsOpen(key, i, cur, filter) {
    if (!key) return false;
    if (filter) return true; // search reveals the whole directory it matched in
    if (wbTxOpen.has(key)) return true;
    return i === cur && !wbTxShut.has(key);
  }

  function wbTxItemHtml(t, i, cur, filter, txt, tip) {
    var key = t.turnId || '';
    var rec = key ? wbTxMap.get(key) : null;
    var hs = wbTxHeadings(t);
    var open = hs ? wbTxIsOpen(key, i, cur, filter) : false;
    var badge = hs
      ? (hs.length >= 40 ? '40+' : String(hs.length))
      : (rec && rec.w ? wbTxK(rec.w) + 'w' : '');
    var out = '<div class="zp-w-item' + (i === cur ? ' cur' : '') + (hs ? ' hasx' : '') +
      '" data-id="' + t.id + '"' + (tip ? ' title="' + wbEsc(tip) + '"' : '') + '>' +
      '<span class="zp-w-n">' + (i + 1) + '</span>' +
      (hs ? '<span class="zp-w-caret" data-caret="' + wbEsc(key) + '">' + (open ? '▾' : '▸') + '</span>'
          : '<span class="zp-w-caret zp-w-caret-x"></span>') +
      '<span class="zp-w-t">' + (filter ? wbTxMark(txt, filter) : wbEsc(txt)) + '</span>' +
      (badge ? '<span class="zp-w-x">' + badge + '</span>' : '') +
      '</div>';
    if (!open) return out;
    for (var j = 0; j < hs.length; j++) {
      var lvl = hs[j][0] || 2;
      var title = String(hs[j][1] || '');
      out += '<div class="zp-w-h l' + lvl + '" data-hk="' + wbEsc(key) + '" data-hi="' + j + '"' +
        (title ? ' title="H' + lvl + ' · ' + wbEsc(title) + '"' : '') + '>' +
        '<span class="zp-w-lv">H' + lvl + '</span><span class="zp-w-ht">' +
        (filter ? wbTxMark(title, filter) : wbEsc(title)) + '</span></div>';
    }
    return out;
  }

  function wbTxFoot(pop) {
    var foot = pop.querySelector('.zp-w-foot');
    if (!foot) return;
    var note = wbTxState === 'loading' && wbTxHinted ? 'reading headings…'
      : (wbTxWarn || (wbTxState === 'ready' ? '' : 'prompts only'));
    foot.innerHTML = '<span>click jump · alt+↑↓ prev/next turn</span>' +
      (note ? '<span class="zp-w-txnote">' + wbEsc(note) + '</span>' : '');
  }

  function wbTxToggle(key) {
    if (!key) return;
    if (wbTxOpen.has(key)) { wbTxOpen.delete(key); wbTxShut.add(key); }
    else if (wbTxShut.has(key)) { wbTxShut.delete(key); }
    else {
      /* the turn under the viewport renders expanded without being in wbTxOpen;
       * its first click has to close it, not re-"open" an already open row */
      var list = wbTurnList();
      var cur = wbCurrentIdx(list);
      if (cur >= 0 && list[cur] && list[cur].turnId === key) wbTxShut.add(key);
      else wbTxOpen.add(key);
    }
    wbRenderList(false);
  }

  /* ---- precise heading landing ------------------------------------------
   * The rail's own turn jump is the mount machine (virtualizer + settle
   * polling), so reuse it and then chase the rendered heading for a bounded
   * number of frames. Host markdown headings are real h1–h4 inside
   * [data-row-id] rows, so the answer lives between this turn's row and the
   * next turn's row — never in the chrome H1 (workspace title). */
  function wbTxFindHeading(rowId, nextId, title) {
    var conv = wbConv();
    if (!conv) return null;
    var want = wbTxNorm(title);
    if (!want) return null;
    var rows = conv.querySelectorAll('[data-row-id]');
    var best = null, bestScore = 9;
    var seen = 0;
    for (var i = 0; i < rows.length; i++) {
      var rid = parseInt(rows[i].getAttribute('data-row-id'), 10);
      if (isNaN(rid) || rid < rowId) continue;
      if (nextId != null && rid >= nextId) continue;
      var hs = rows[i].querySelectorAll('h1,h2,h3,h4');
      for (var j = 0; j < hs.length; j++) {
        var got = wbTxNorm(hs[j].textContent);
        if (!got) continue;
        // exact beats prefix beats containment; the counter keeps the DB's own
        // numbering ("一、", "2.1") from being demanded verbatim of the DOM
        var score = got === want ? 0
          : (got.indexOf(want) === 0 || want.indexOf(got) === 0) ? 1
            : (got.indexOf(want) >= 0 || want.indexOf(got) >= 0) ? 2 : 9;
        if (score < bestScore) { bestScore = score; best = hs[j]; seen++; }
      }
    }
    return bestScore <= 2 ? best : null;
  }

  function wbTxSeek() {
    wbTxSeekRaf = 0;
    if (!wbTxPending || !wbTxIsLive()) { wbTxPending = null; return; }
    var p = wbTxPending;
    // let the turn jump finish mounting + aligning the row first: chasing the
    // heading on the same frame would race the host's own settle scroll
    if (document.querySelector('[data-row-id="' + p.rowId + '"]')) p.settled++;
    else p.settled = 0;
    if (p.settled >= 3) {
      var el = wbTxFindHeading(p.rowId, p.nextId, p.title);
      if (el) {
        wbTxPending = null;
        // the turn jump keeps a late settle-align step in flight; left running it
        // re-scrolls to the prompt row and undoes this landing (live 2026-12-10:
        // the heading ended up 1996px above the pane top with no pulse)
        wbCancelJump();
        wbScrollToEl(el, true); // one landing, on the heading itself
        wbPulse(el);
        return;
      }
    }
    if (++p.tries > 90) { wbTxPending = null; return; } // turn jump already landed
    wbTxSeekRaf = requestAnimationFrame(wbTxSeek);
  }

  function wbTxJump(key, idx) {
    var rowId = null, nextId = null;
    var list = wbTurnList();
    for (var i = 0; i < list.length; i++) {
      if (list[i].turnId !== key) continue;
      rowId = list[i].id;
      nextId = i + 1 < list.length ? list[i + 1].id : null;
      break;
    }
    if (rowId == null) return false;
    var rec = wbTxMap.get(key);
    var h = rec && rec.h && rec.h[idx] ? rec.h[idx] : null;
    if (wbTxSeekRaf) { cancelAnimationFrame(wbTxSeekRaf); wbTxSeekRaf = 0; }
    wbTxPending = h ? { rowId: rowId, nextId: nextId, title: String(h[1] || ''), settled: 0, tries: 0 } : null;
    var jumped = wbJumpTo(rowId);
    if (!jumped) { wbTxPending = null; return false; }
    if (wbTxPending) wbTxSeekRaf = requestAnimationFrame(wbTxSeek);
    wbCloseOutline(); // a jump is a commit: the rail must not stay over the text
    return true;
  }

  /* Caret + heading clicks are consumed here; returning false lets 10's own
   * listener perform the plain turn jump. */
  function wbTxClick(e) {
    var el = e.target && e.target.closest ? e.target : null;
    if (!el) return false;
    var caret = el.closest('.zp-w-caret[data-caret]');
    if (caret) { wbTxToggle(caret.getAttribute('data-caret')); return true; }
    var hrow = el.closest('.zp-w-h');
    if (hrow) return wbTxJump(hrow.getAttribute('data-hk'), parseInt(hrow.getAttribute('data-hi'), 10));
    if (wbTxPending) { wbTxPending = null; return false; } // a prompt jump cancels the chase
    return false;
  }

  /* Scroll follow without re-render: only the highlight moves, the fold state
   * is the user's and a 600-row innerHTML swap on every frame is not free. */
  function wbTxFollowCur() {
    var pop = document.getElementById('zprism-wb-outline');
    if (!pop || pop.style.display !== 'block') return;
    var list = pop.querySelector('#zp-w-list');
    if (!list) return;
    var turns = wbTurnList();
    var cur = wbCurrentIdx(turns);
    if (cur < 0) return;
    var want = String(turns[cur].id);
    var items = list.querySelectorAll('.zp-w-item');
    var hit = null;
    for (var i = 0; i < items.length; i++) {
      var on = items[i].getAttribute('data-id') === want;
      if (items[i].classList.contains('cur') !== on) items[i].classList.toggle('cur', on);
      if (on) hit = items[i];
    }
    if (!hit) return;
    var lr = list.getBoundingClientRect(), hr = hit.getBoundingClientRect();
    if (hr.top < lr.top || hr.bottom > lr.bottom) {
      try { hit.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    }
  }

  function wbTxBind(pop) {
    if (!pop) return;
    // capture on the popover beats the target-phase turn-jump listener in 10
    pop.addEventListener('click', function (e) {
      if (!wbTxIsLive()) return;
      if (wbTxClick(e)) { e.stopPropagation(); e.preventDefault(); }
    }, true);
    zpAddDisposer(function () {
      wbTxSeq++;
      wbTxPending = null;
      if (wbTxSeekRaf) { cancelAnimationFrame(wbTxSeekRaf); wbTxSeekRaf = 0; }
      if (wbTxHintTimer) { clearTimeout(wbTxHintTimer); wbTxHintTimer = 0; }
      wbTxMap.clear();
      wbTxOpen.clear();
      wbTxShut.clear();
    });
  }
