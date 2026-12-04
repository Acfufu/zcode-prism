  /* ---- font override axes (settings center P3, minimal two-axis) ------- */
  /* The host is a Tailwind v4 font-token system: @layer theme defines
   * --font-sans / --font-mono, --default-font-family / --default-mono-
   * font-family are var() references to them, and the base html/:host rule,
   * the code/kbd/samp/pre rule and the .font-sans/.font-mono utilities all
   * read those two variables. Overriding the two root variables therefore
   * re-fonts the whole host UI. #zprism-font-style carries unlayered
   * `html:root{--font-sans:...}` / `--font-mono:...` lines (written only for
   * axes in custom mode with a legal stack) — unlayered rules beat the
   * host's layered @layer theme definitions and their :root:lang(ja)/ko
   * siblings regardless of specificity. Two hard boundaries by design:
   * KaTeX (.katex*) keeps its hardcoded formula fonts, and PRISM's own
   * floating chrome (HUD etc.) keeps its monospace (not synced).
   *
   * Per-axis storage: __zprism-font-body / __zprism-font-code hold
   * {"m":"host"|"custom","v":"<stack>"}; host keeps v so flipping back to
   * custom restores the last stack. Registered in SP_PREFS (19c) so export/
   * import/reset cover both keys; illegal values fall back to the host
   * state. zpFontSanitizeStack/zpFontNormState are pure functions, pinned
   * by app/tools/fonts-test.mjs (style mirrors the config-bridge validator). */

  var LS_FONT_BODY_KEY = '__zprism-font-body';
  var LS_FONT_CODE_KEY = '__zprism-font-code';
  var FONT_STACK_MAX = 160; // stack chars; longer is rejected, not truncated
  var FONT_STACK_CHAR_RE = /^[A-Za-z0-9 \t,._\-' "()]+$/;
  var FONT_STACK_BAD_RE = /[{};@\\]|url\s*\(/i;
  var fontStates = { body: { m: 'host', v: '' }, code: { m: 'host', v: '' } };
  var fontErrs = { body: false, code: false }; // inline invalid-input hint state

  /* pure: legal stack → trimmed string; anything hostile/empty/oversize →
   * null (caller folds it back to the host state). Allows letters/digits/
   * spaces/tabs/, - _ . quotes/parens; rejects {}, ;, @, backslash and url(. */
  function zpFontSanitizeStack(v) {
    if (typeof v !== 'string') return null;
    var s = v.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');
    if (!s.length || s.length > FONT_STACK_MAX) return null;
    if (FONT_STACK_BAD_RE.test(s)) return null;
    if (!FONT_STACK_CHAR_RE.test(s)) return null;
    return s;
  }
  /* pure: raw parsed LS/import payload → legal {m, v}; custom without a
   * legal stack folds to host ("empty stack == host") */
  function zpFontNormState(raw) {
    var src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    var m = src && src.m === 'custom' ? 'custom' : 'host';
    var v = zpFontSanitizeStack(src ? src.v : null);
    if (m === 'custom' && !v) m = 'host';
    return { m: m, v: v || '' };
  }
  function zpFontLoadState(key) {
    var out = { m: 'host', v: '' };
    try {
      var raw = localStorage.getItem(key);
      if (raw) out = zpFontNormState(JSON.parse(raw));
    } catch (e) {}
    return out;
  }
  fontStates.body = zpFontLoadState(LS_FONT_BODY_KEY);
  fontStates.code = zpFontLoadState(LS_FONT_CODE_KEY);

  function zpFontReadState(axis) {
    var s = fontStates[axis];
    return s ? { m: s.m, v: s.v } : { m: 'host', v: '' };
  }
  function zpFontSaveState(axis) {
    try {
      localStorage.setItem(axis === 'body' ? LS_FONT_BODY_KEY : LS_FONT_CODE_KEY,
        JSON.stringify(zpFontReadState(axis)));
    } catch (e) {}
  }
  function zpFontApplyStyle() {
    var el = document.getElementById('zprism-font-style');
    var css = '';
    var body = zpFontSanitizeStack(fontStates.body.v);
    var code = zpFontSanitizeStack(fontStates.code.v);
    if (fontStates.body.m === 'custom' && body) css += 'html:root{--font-sans:' + body + '}';
    if (fontStates.code.m === 'custom' && code) css += 'html:root{--font-mono:' + code + '}';
    if (!css) {
      if (el) el.remove(); // host state on every axis → zero injected style
      return false;
    }
    if (!el) {
      el = document.createElement('style');
      el.id = 'zprism-font-style';
      (document.head || document.documentElement).appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
    return true;
  }
  function zpFontSetMode(axis, m) {
    var s = fontStates[axis];
    if (!s) return 'no-axis';
    s.m = m === 'custom' ? 'custom' : 'host';
    fontErrs[axis] = false;
    zpFontSaveState(axis);
    zpFontApplyStyle(); // custom with an empty/stale v writes nothing yet
    if (typeof spSync === 'function') spSync();
    return zpFontReadState(axis);
  }
  /* commit from the row input (change / blur). Legal → custom + live style;
   * illegal → the axis falls back to the host state and the row shows the
   * error hint (input stays visible until fixed or re-flipped). */
  function zpFontCommitInput(axis, raw) {
    var s = fontStates[axis];
    if (!s) return 'no-axis';
    var clean = zpFontSanitizeStack(typeof raw === 'string' ? raw : '');
    if (!clean) {
      fontErrs[axis] = true;
      s.m = 'host';
      zpFontSaveState(axis);
      zpFontApplyStyle();
      if (typeof spSync === 'function') spSync();
      return 'invalid';
    }
    fontErrs[axis] = false;
    s.v = clean;
    s.m = 'custom';
    zpFontSaveState(axis);
    var applied = zpFontApplyStyle();
    if (typeof spSync === 'function') spSync();
    return applied ? 'applied' : 'custom';
  }
  /* SP_PREFS apply hook (import / reset): normalized payload lands directly */
  function zpFontApplyState(axis, n) {
    var s = fontStates[axis];
    if (!s) return;
    fontStates[axis] = zpFontNormState(n);
    fontErrs[axis] = false;
    zpFontSaveState(axis);
    zpFontApplyStyle();
  }
  function zpFontInputCommit(el) { // delegated change/focusout target from 19b
    var axis = el && el.getAttribute ? el.getAttribute('data-axis') : null;
    if (axis !== 'body' && axis !== 'code') return 'no-axis';
    return zpFontCommitInput(axis, el.value);
  }
  /* 19b spSyncRow hook for the dual+font rows: input visibility/value and
   * the row description error hint (text mirrors spSyncCfg's err pattern) */
  function zpFontSyncRow(r, c) {
    var axis = r.font;
    var s = fontStates[axis];
    if (!s || !c) return;
    var inp = c.querySelector('.zp-sc-fontin');
    var show = s.m === 'custom' || fontErrs[axis];
    if (inp) {
      if (inp.hidden !== !show) inp.hidden = !show;
      if (show && document.activeElement !== inp && inp.value !== s.v) inp.value = s.v;
      inp.classList.toggle('zp-sc-font-bad', !!fontErrs[axis]);
    }
    var dsc = document.querySelector('[data-dsc="' + r.id + '"]');
    if (dsc) {
      var txt = fontErrs[axis] ? uiT('fontErrInvalid') : uiT(r.dsc);
      if (dsc.textContent !== txt) dsc.textContent = txt;
      dsc.classList.toggle('zp-sc-err', !!fontErrs[axis]);
    }
  }
  /* 19b spControlHtml hook for kind 'dual' + font axis: two-segment toggle
   * plus the inline stack input (shown in custom mode or on an error) */
  function zpFontControlHtml(r) {
    var axis = r.font;
    var s = fontStates[axis];
    var labEsc = wbEsc(uiT(r.lab));
    var showInp = s.m === 'custom' || fontErrs[axis];
    return '<span class="zp-sc-fontctl" id="' + r.id + '" data-value="' + s.m +
      '" data-active="' + (s.m === 'custom' ? '1' : '0') + '">' +
      '<span class="zp-sc-dual" role="group" aria-label="' + labEsc + '">' +
      '<button type="button" data-v="host" aria-pressed="' + (s.m === 'host' ? 'true' : 'false') + '">' +
      wbEsc(uiT('fontHost')) + '</button>' +
      '<button type="button" data-v="custom" aria-pressed="' + (s.m === 'custom' ? 'true' : 'false') + '">' +
      wbEsc(uiT('fontCustom')) + '</button>' +
      '</span>' +
      '<input type="text" class="zp-sc-fontin" data-axis="' + axis + '" spellcheck="false"' +
      (showInp ? '' : ' hidden') +
      ' aria-label="' + labEsc + '" placeholder="' + wbEsc(uiT('fontInputPh')) +
      '" value="' + wbEsc(s.v) + '" /></span>';
  }
  function zpFontApiState() {
    var el = document.getElementById('zprism-font-style');
    return {
      body: { mode: fontStates.body.m, value: fontStates.body.v },
      code: { mode: fontStates.code.m, value: fontStates.code.v },
      applied: Boolean(el && el.isConnected)
    };
  }
  function zpFontDiagnostics() {
    var el = document.getElementById('zprism-font-style');
    var len = function (axis) {
      return zpFontSanitizeStack(fontStates[axis].v) ? fontStates[axis].v.length : 0;
    };
    return {
      body: { mode: fontStates.body.m, len: len('body') },
      code: { mode: fontStates.code.m, len: len('code') },
      applied: Boolean(el && el.isConnected),
      styleLen: el ? el.textContent.length : 0
    };
  }
  /* API setter (settings.setFont): optional stack first (validated), then mode */
  function zpFontApiSet(axis, m, v) {
    if (axis !== 'body' && axis !== 'code') return 'no-axis';
    if (typeof v === 'string') {
      var clean = zpFontSanitizeStack(v);
      if (!clean) return 'invalid';
      fontStates[axis].v = clean;
      zpFontSaveState(axis);
    }
    return zpFontSetMode(axis, m === 'custom' ? 'custom' : 'host');
  }
  function fontsBuild() {
    zpFontApplyStyle(); // idempotent: re-boot / re-mount / sweep recovery
  }

