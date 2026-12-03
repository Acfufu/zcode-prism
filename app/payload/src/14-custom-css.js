  /* ---- Phase C: custom.css hot-reload (v0.15.0) ---------------------- */
  var customCssRev = -1;
  var customCssEnabled = false;
  var customCssContent = '';
  function getCustomCssState() {
    var el = document.getElementById('zprism-custom-css');
    return {
      revision: customCssRev,
      enabled: customCssEnabled,
      mounted: Boolean(el && el.isConnected),
      length: customCssContent.length
    };
  }
  function setCustomCss(payload) {
    if (!payload || typeof payload !== 'object') return getCustomCssState();
    var rev = typeof payload.revision === 'number' && isFinite(payload.revision) ? payload.revision : null;
    if (rev !== null && rev < customCssRev) {
      return getCustomCssState();
    }
    var enabled = Boolean(payload.enabled);
    var css = typeof payload.css === 'string' ? payload.css : '';
    if (rev !== null && rev === customCssRev && enabled === customCssEnabled && css === customCssContent) {
      var curEl = document.getElementById('zprism-custom-css');
      var curParent = document.head || document.documentElement;
      if (!enabled || !css) {
        if (!curEl) return getCustomCssState();
      } else if (curEl && curEl.textContent === css && (!curParent || curParent.lastElementChild === curEl)) {
        return getCustomCssState();
      }
    }
    if (rev !== null) customCssRev = rev;
    customCssEnabled = enabled;
    customCssContent = css;
    var existing = document.getElementById('zprism-custom-css');
    if (!enabled || !css) {
      if (existing) existing.remove();
      if (typeof zpBeamRefresh === 'function') zpBeamRefresh();
      if (typeof zpRimRefresh === 'function') zpRimRefresh();
      return getCustomCssState();
    }
    var style = existing || document.createElement('style');
    style.id = 'zprism-custom-css';
    if (style.textContent !== css) style.textContent = css;
    var parent = document.head || document.documentElement;
    if (parent && (style.parentNode !== parent || parent.lastElementChild !== style)) {
      parent.appendChild(style);
    }
    if (typeof zpBeamRefresh === 'function') zpBeamRefresh();
    if (typeof zpRimRefresh === 'function') zpRimRefresh();
    return getCustomCssState();
  }

