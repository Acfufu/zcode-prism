/* ZCode Prism sandbox iframe payload — injected via CDP into independent
 * zcode-sandbox://plugin-<hash>/instance/<id>/ iframe targets (MCP Apps,
 * Gen UI visualizations, and Extension Views).
 * Synchronizes active theme CSS tokens without touching host-only UI (HUD,
 * vial, workbench, omni, thought). Idempotent and cleanly removable. No deps.
 */
;(function () {
  var SANDBOX_VERSION = '0.15.0';
  var SANDBOX_HASH = '';
  var STYLE_ID = 'zprism-sandbox-style';
  var CUSTOM_CSS_ID = 'zprism-custom-css';
  var CSS_KEY_RE = /^--[a-z0-9-]+$/i;
  var CSS_BAD_VAL_RE = /[;{}<>]/;

  if (window.__zprismSandbox && window.__zprismSandbox.version === SANDBOX_VERSION &&
      (!SANDBOX_HASH || window.__zprismSandbox.hash === SANDBOX_HASH)) {
    return;
  }
  if (window.__zprismSandbox && typeof window.__zprismSandbox.unmount === 'function') {
    try { window.__zprismSandbox.unmount(); } catch (e) {}
  }

  var curState = { theme: 'none', dark: false, sig: '' };
  var customCssRev = -1;
  var customCssEnabled = false;

  function ensureStyle() {
    var els = document.querySelectorAll('#' + STYLE_ID);
    var style = els[0] || null;
    for (var i = 1; i < els.length; i++) els[i].remove();
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      style.setAttribute('data-zprism-owned', '1');
      document.documentElement.appendChild(style);
    }
    return style;
  }

  function ensureCustomCssStyle() {
    var els = document.querySelectorAll('#' + CUSTOM_CSS_ID);
    var style = els[0] || null;
    for (var i = 1; i < els.length; i++) els[i].remove();
    if (!style) {
      style = document.createElement('style');
      style.id = CUSTOM_CSS_ID;
      style.setAttribute('data-zprism-owned', '1');
    }
    var parent = document.head || document.documentElement;
    if (parent && (style.parentNode !== parent || parent.lastElementChild !== style)) {
      parent.appendChild(style);
    }
    return style;
  }

  function clearCustomCssStyle() {
    var els = document.querySelectorAll('#' + CUSTOM_CSS_ID);
    for (var i = 0; i < els.length; i++) els[i].remove();
  }

  function applyCustomCss(payload) {
    if (!payload || typeof payload !== 'object') return state();
    var rev = typeof payload.revision === 'number' && isFinite(payload.revision) ? payload.revision : null;
    if (rev !== null && rev < customCssRev) {
      return state();
    }
    var enabled = Boolean(payload.enabled);
    var css = typeof payload.css === 'string' ? payload.css : '';
    if (rev !== null && rev === customCssRev && enabled === customCssEnabled) {
      if (!enabled || !css) {
        if (!document.getElementById(CUSTOM_CSS_ID)) return state();
      } else {
        var existing = document.getElementById(CUSTOM_CSS_ID);
        var parent = document.head || document.documentElement;
        if (existing && existing.textContent === css && (!parent || parent.lastElementChild === existing)) {
          return state();
        }
      }
    }
    if (rev !== null) customCssRev = rev;
    customCssEnabled = enabled;
    if (!enabled || !css) {
      clearCustomCssStyle();
      return state();
    }
    var style = ensureCustomCssStyle();
    if (style.textContent !== css) style.textContent = css;
    return state();
  }

  function safeThemeName(name) {
    var s = String(name || 'none');
    return /^[a-z0-9_-]+$/i.test(s) ? s : 'none';
  }

  function clearApplied() {
    var els = document.querySelectorAll('#' + STYLE_ID);
    for (var i = 0; i < els.length; i++) els[i].textContent = '';
    document.documentElement.removeAttribute('data-zprism-theme');
  }

  /** Apply a host-resolved theme snapshot { theme, dark, sig, vars } to :root. */
  function apply(payload) {
    if (!payload || typeof payload !== 'object') return state();
    var theme = safeThemeName(payload.theme);
    var dark = Boolean(payload.dark);
    var sig = String(payload.sig || (theme + '|' + (dark ? 'd' : 'l')));
    var vars = payload.vars && typeof payload.vars === 'object' ? payload.vars : null;
    var style = ensureStyle();

    if (theme === 'none' || !vars) {
      curState = { theme: 'none', dark: dark, sig: sig };
      clearApplied();
      return state();
    }

    var decls = [];
    for (var k in vars) {
      if (!Object.prototype.hasOwnProperty.call(vars, k)) continue;
      if (!CSS_KEY_RE.test(k)) continue;
      var v = String(vars[k] == null ? '' : vars[k]).trim();
      if (!v || CSS_BAD_VAL_RE.test(v)) continue;
      decls.push(k + ':' + v + ' !important;');
    }

    if (!decls.length) {
      curState = { theme: 'none', dark: dark, sig: sig };
      clearApplied();
      return state();
    }

    var curAttr = document.documentElement.getAttribute('data-zprism-theme');
    if (curState.sig === sig && curAttr === theme && style.isConnected && style.textContent) {
      return {
        version: SANDBOX_VERSION,
        hash: SANDBOX_HASH || null,
        theme: theme,
        dark: dark,
        sig: sig,
        styleMounted: true,
        cached: true,
        customCssRev: customCssRev,
        customCssEnabled: customCssEnabled
      };
    }

    document.documentElement.setAttribute('data-zprism-theme', theme);
    style.textContent =
      ':root[data-zprism-theme="' + theme + '"]{' +
      'color-scheme:' + (dark ? 'dark' : 'light') + ' !important;' +
      decls.join('') +
      '}';
    curState = { theme: theme, dark: dark, sig: sig };
    return state();
  }

  function unmount() {
    var els = document.querySelectorAll('#' + STYLE_ID);
    for (var i = 0; i < els.length; i++) els[i].remove();
    var cels = document.querySelectorAll('#' + CUSTOM_CSS_ID);
    for (var j = 0; j < cels.length; j++) cels[j].remove();
    document.documentElement.removeAttribute('data-zprism-theme');
    curState = { theme: 'none', dark: false, sig: '' };
    customCssRev = -1;
    customCssEnabled = false;
    try { delete window.__zprismSandbox; } catch (e) { window.__zprismSandbox = undefined; }
  }

  function state() {
    var style = document.getElementById(STYLE_ID);
    var cstyle = document.getElementById(CUSTOM_CSS_ID);
    return {
      version: SANDBOX_VERSION,
      hash: SANDBOX_HASH || null,
      theme: curState.theme,
      dark: curState.dark,
      sig: curState.sig,
      styleMounted: Boolean(style && style.isConnected),
      activeRules: Boolean(style && style.textContent),
      customCssRev: customCssRev,
      customCssEnabled: customCssEnabled,
      customCssMounted: Boolean(cstyle && cstyle.isConnected)
    };
  }

  window.__zprismSandbox = {
    version: SANDBOX_VERSION,
    hash: SANDBOX_HASH || null,
    apply: apply,
    applyCustomCss: applyCustomCss,
    unmount: unmount,
    state: state
  };
})();
