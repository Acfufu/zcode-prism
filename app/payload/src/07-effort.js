  /* ---- effort strip ---------------------------------------------------- */
  /* The host ships a NATIVE thought-effort slider inside the model panel
   * (composer-model-panel → input[data-testid="composer-thought-slider"],
   * a React-controlled range 0..2 = 低/高/最高, aria-valuetext localized).
   * Bridge it without duplicating UI:
   *   read  — any time, from the model trigger's aria ("<model> 低|高|最高"),
   *           even while the panel is closed;
   *   set   — open the panel (synthetic mouse only), drive the range input
   *           via the HTMLInputElement.prototype value setter (React ignores
   *           bare .value=), verify the trigger aria followed, close the
   *           panel with an outside pointerdown. NO synthetic keyboard
   *           events anywhere: a synthetic Escape would trip the desktop
   *           CLI's interrupt shortcut in this very renderer.
   * The HUD row is display + click-to-cycle; the host persists the level. */
  var EFF_TRIGGER = '[data-testid="chat-model-select-trigger"]';
  var EFF_PANEL = '[data-testid="composer-model-panel"]';
  var EFF_SLIDER = 'input[data-testid="composer-thought-slider"]';
  var EFF_RE = /\s(低|中|高|最高)$/;
  var EFF_LEVELS = ['低', '高', '最高']; // host range 0..2, verified 0.4.4
  var effortLast = { seq: 0, pending: false, ok: false, level: null, label: null, error: null };

  function effortRead() {
    var trig = document.querySelector(EFF_TRIGGER);
    if (!trig) return null;
    var aria = trig.getAttribute('aria-label') || '';
    var m = aria.match(EFF_RE);
    if (!m) return null; // model without a thought suffix (or no composer)
    return { model: aria.replace(EFF_RE, ''), level: EFF_LEVELS.indexOf(m[1]), label: m[1] };
  }

  function effMouse(el) {
    var r = el.getBoundingClientRect();
    var o = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('click', o));
  }

  function effClosePanel() {
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  }

  function effNormLevel(v) {
    if (typeof v === 'number' && v >= 0 && v < EFF_LEVELS.length) return v;
    if (typeof v === 'string') {
      var i = EFF_LEVELS.indexOf(v);
      if (i >= 0) return i;
      var alias = { low: 0, high: 1, max: 2 }[v.toLowerCase()];
      if (alias != null) return alias;
    }
    return null;
  }

  function effortSet(v) {
    var level = effNormLevel(v);
    effortLast.seq++;
    effortLast.pending = true;
    effortLast.ok = false;
    effortLast.error = null;
    effortLast.level = null;
    effortLast.label = null;
    if (level == null) {
      effortLast.pending = false;
      effortLast.error = 'bad-level';
      return effortLast.seq;
    }
    var cur = effortRead();
    if (cur && cur.level === level) { // no-op already there
      effortLast.pending = false;
      effortLast.ok = true;
      effortLast.level = level;
      effortLast.label = cur.label;
      return effortLast.seq;
    }
    var trig = document.querySelector(EFF_TRIGGER);
    if (!trig) { effortLast.pending = false; effortLast.error = 'no-trigger'; return effortLast.seq; }
    var panelOpen = !!document.querySelector(EFF_PANEL);
    if (!panelOpen) effMouse(trig); // if the user had it open, leave it open
    var tries = 0;
    (function pollPanel() {
      var inp = document.querySelector(EFF_SLIDER);
      if (!inp) {
        if (++tries > 16) { if (!panelOpen) effClosePanel(); effortLast.pending = false; effortLast.error = 'panel-timeout'; return; }
        setTimeout(pollPanel, 150);
        return;
      }
      var max = Number(inp.max || EFF_LEVELS.length - 1);
      if (level > max) level = 0; // cycle wrap against the host's own scale
      var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, String(level));
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      var vtries = 0;
      (function pollVerify() {
        var now = effortRead();
        if (now && now.level === level) {
          if (!panelOpen) effClosePanel();
          effortLast.pending = false;
          effortLast.ok = true;
          effortLast.level = level;
          effortLast.label = now.label;
          return;
        }
        if (++vtries > 10) { if (!panelOpen) effClosePanel(); effortLast.pending = false; effortLast.error = 'verify-timeout'; return; }
        setTimeout(pollVerify, 120);
      })();
    })();
    return effortLast.seq;
  }

  function effortCycle() {
    var cur = effortRead();
    if (!cur || cur.level < 0) {
      effortLast.seq++;
      effortLast.pending = false;
      effortLast.ok = false;
      effortLast.error = cur ? 'unknown-level' : 'no-effort';
      return effortLast.seq;
    }
    return effortSet((cur.level + 1) % EFF_LEVELS.length);
  }

  /* sync the HUD row from the trigger aria — host truth re-read every tick,
   * so same-version payload copies converge (no closure state displayed) */
  function effortRowSync() {
    var body = document.getElementById('zp-body');
    if (!body) return;
    var api = window.__zprism;
    if (!api || api.version !== PRISM_VERSION) return; // stale-payload sentinel
    var row = document.getElementById('zp-eff');
    var e = effortRead();
    if (!e) { if (row) row.remove(); return; }
    if (!row) {
      row = document.createElement('div');
      row.id = 'zp-eff';
      row.className = 'zp-eff';
      body.appendChild(row);
      row.innerHTML = '<span class="zp-eff-lab"></span><span class="zp-eff-val"></span>';
    }
    var lab = row.querySelector('.zp-eff-lab');
    var labTxt = uiT('rowEffort');
    if (lab && lab.textContent !== labTxt) lab.textContent = labTxt;
    row.title = uiT('effortTipPrefix') + e.model + uiT('effortTipSuffix');
    var val = row.querySelector('.zp-eff-val');
    var txt = effortLast.pending ? '…' : e.label;
    if (val.textContent !== txt) val.textContent = txt;
  }
  /* effort-row ticker is registered via zpAddInterval inside buildHud() */

