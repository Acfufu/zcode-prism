  /* ---- Phase C: composer draft guard (v0.15.0) ----------------------- */
  var draftTimer = 0;
  var draftInputEl = null;
  var draftInputObs = null;
  var draftHandledSids = Object.create(null);

  function draftReadMap() {
    var out = {};
    try {
      var raw = localStorage.getItem(LS_DRAFT_KEY);
      if (!raw) return out;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return out;
      var now = Date.now();
      var pruned = false;
      for (var k in parsed) {
        if (!Object.prototype.hasOwnProperty.call(parsed, k)) continue;
        var rec = parsed[k];
        if (!rec || typeof rec.text !== 'string' || !rec.text || (now - Number(rec.at || 0)) > DRAFT_TTL_MS) {
          pruned = true;
          continue;
        }
        out[k] = rec;
      }
      if (pruned) draftWriteMap(out);
    } catch (e) {}
    return out;
  }
  function draftWriteMap(map) {
    try {
      var keys = Object.keys(map || {});
      if (!keys.length) localStorage.removeItem(LS_DRAFT_KEY);
      else localStorage.setItem(LS_DRAFT_KEY, JSON.stringify(map));
    } catch (e) {}
  }
  function draftReadInputText(el) {
    if (!el) return '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      return String(el.value || '');
    }
    var tc = String(el.textContent || '').replace(/\u200b/g, '');
    if (!tc.trim()) return '';
    var it = typeof el.innerText === 'string' ? el.innerText.replace(/\u200b/g, '') : tc;
    var val = it.replace(/\n+$/, '');
    return val || tc;
  }
  function draftWriteInputText(el, text) {
    if (!el || !text) return false;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      try {
        var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        var desc = Object.getOwnPropertyDescriptor(proto, 'value');
        if (desc && typeof desc.set === 'function') desc.set.call(el, text);
        else el.value = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (e) {
        el.value = text;
      }
      return Boolean(draftReadInputText(el));
    }
    try {
      if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
        var dt = new DataTransfer();
        dt.setData('text/plain', text);
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      }
    } catch (e) {}
    if (!draftReadInputText(el)) {
      try {
        if (typeof el.focus === 'function') el.focus({ preventScroll: true });
        var sel = window.getSelection && window.getSelection();
        if (sel && document.createRange) {
          var range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        if (typeof document.execCommand === 'function') {
          document.execCommand('insertText', false, text);
        }
      } catch (e) {}
    }
    if (!draftReadInputText(el)) {
      el.textContent = text;
      try {
        el.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: text, bubbles: true }));
      } catch (e) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    return Boolean(draftReadInputText(el));
  }
  function draftClearSid(sid) {
    var key = sid || 'draft';
    var map = draftReadMap();
    if (Object.prototype.hasOwnProperty.call(map, key)) {
      delete map[key];
      draftWriteMap(map);
    }
  }
  function draftFlushNow() {
    if (draftTimer) { clearTimeout(draftTimer); draftTimer = 0; }
    var el = document.querySelector('[data-testid="v4-composer-input"]');
    if (!el) return false;
    var sid = zpReadSessionId() || 'draft';
    var txt = draftReadInputText(el);
    if (!txt || !txt.trim()) {
      draftClearSid(sid);
      return false;
    }
    draftHandledSids[sid] = true;
    var map = draftReadMap();
    map[sid] = { text: txt, at: Date.now(), doc: DOC_BOOT_ID };
    draftWriteMap(map);
    return true;
  }
  function draftOnInputChange() {
    if (zpStale()) return;
    var el = document.querySelector('[data-testid="v4-composer-input"]');
    if (!el) return;
    var sid = zpReadSessionId() || 'draft';
    var txt = draftReadInputText(el);
    draftHandledSids[sid] = true;
    if (!txt || !txt.trim()) {
      if (draftTimer) { clearTimeout(draftTimer); draftTimer = 0; }
      draftClearSid(sid);
      return;
    }
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      draftTimer = 0;
      if (!zpStale()) draftFlushNow();
    }, 300);
  }
  function draftCheckRestore() {
    if (zpStale()) return false;
    var el = document.querySelector('[data-testid="v4-composer-input"]');
    if (!el) return false;
    var sid = zpReadSessionId() || 'draft';
    var cur = draftReadInputText(el);
    if (cur && cur.trim()) {
      draftHandledSids[sid] = true;
      var liveMap = draftReadMap();
      if (liveMap[sid] && liveMap[sid].doc !== DOC_BOOT_ID) {
        delete liveMap[sid];
        draftWriteMap(liveMap);
      }
      return false;
    }
    if (draftHandledSids[sid]) return false;
    var map = draftReadMap();
    var rec = map[sid];
    if (!rec || !rec.text || rec.doc === DOC_BOOT_ID) {
      return false;
    }
    draftHandledSids[sid] = true;
    var restored = draftWriteInputText(el, rec.text);
    delete map[sid];
    draftWriteMap(map);
    return restored;
  }
  function draftBindInputObserver() {
    var el = document.querySelector('[data-testid="v4-composer-input"]');
    if (el === draftInputEl) return;
    if (draftInputObs) { try { draftInputObs.disconnect(); } catch (e) {} draftInputObs = null; }
    draftInputEl = el;
    if (el && typeof MutationObserver === 'function') {
      draftInputObs = new MutationObserver(function () {
        if (zpStale()) return;
        draftOnInputChange();
      });
      try {
        draftInputObs.observe(el, { childList: true, characterData: true, subtree: true });
      } catch (e) {}
    }
    if (el) draftCheckRestore();
  }
  function draftBuild() {
    zpDraftCheckRestore = draftCheckRestore;
    zpAddListener(document, 'input', function (e) {
      var t = e.target;
      if (t && t.closest && t.closest('[data-testid="v4-composer-input"]')) draftOnInputChange();
    }, true);
    zpAddListener(document, 'keyup', function (e) {
      var t = e.target;
      if (t && t.closest && t.closest('[data-testid="v4-composer-input"]')) draftOnInputChange();
    }, true);
    zpAddListener(document, 'compositionend', function (e) {
      var t = e.target;
      if (t && t.closest && t.closest('[data-testid="v4-composer-input"]')) draftOnInputChange();
    }, true);
    zpAddListener(window, 'pagehide', function () {
      if (draftTimer) draftFlushNow();
    });
    zpAddListener(window, 'beforeunload', function () {
      if (draftTimer) draftFlushNow();
    });
    zpAddDisposer(function () {
      if (draftTimer) { clearTimeout(draftTimer); draftTimer = 0; }
      if (draftInputObs) { try { draftInputObs.disconnect(); } catch (e) {} draftInputObs = null; }
      draftInputEl = null;
    });
    draftBindInputObserver();
    draftCheckRestore();
  }

