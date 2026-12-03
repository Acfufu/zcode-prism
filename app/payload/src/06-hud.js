
  function themeButtons() {
    var rows = [];
    ['dark', 'light'].forEach(function (sc) {
      var scLabel = sc === 'dark' ? uiT('scopeDark') : uiT('scopeLight');
      rows.push('<div class="zp-scoperow"><span class="zp-scope">' + scLabel + '</span>');
      var names = ['none'].concat(__zpApi.themes);
      for (var i = 0; i < names.length; i++) {
        var t = names[i];
        var label = t === 'none'
          ? uiT('themeStock')
          : (uiLang === 'zh' && THEMES[t].zhLabel ? THEMES[t].zhLabel : THEMES[t].label.toLowerCase());
        rows.push('<button class="zp-th" data-scope="' + sc + '" data-th="' + t + '">' +
          label + '</button>');
      }
      rows.push('</div>');
    });
    return rows.join('');
  }

  function renderPanel() {
    var panel = document.getElementById('zp-panel');
    if (!panel) return;
    panel.innerHTML = themeButtons() +
      '<div class="zp-scoperow"><span class="zp-scope" title="' + uiT('foldTitle') + '">' + uiT('foldLabel') + '</span>' +
      '<button class="zp-th" id="zp-fmin-dec" title="' + uiT('foldDecTitle') + '">−</button>' +
      '<span class="zp-fminval" id="zp-fmin-val">' + wbFoldMin + 'px</span>' +
      '<button class="zp-th" id="zp-fmin-inc" title="' + uiT('foldIncTitle') + '">+</button></div>' +
      '<div class="zp-scoperow"><span class="zp-scope" title="' + uiT('quotaTitle') + '">' + uiT('quotaLabel') + '</span>' +
      '<button class="zp-th' + (quotaMode === 'used' ? ' cur' : '') + '" id="zp-qm-used" data-qmode="used" title="' + uiT('quotaUsedTitle') + '">' + uiT('quotaUsed') + '</button>' +
      '<button class="zp-th' + (quotaMode === 'remaining' ? ' cur' : '') + '" id="zp-qm-rem" data-qmode="remaining" title="' + uiT('quotaRemTitle') + '">' + uiT('quotaRem') + '</button></div>' +
      '<div class="zp-scoperow"><span class="zp-scope" title="' + uiT('layerTitle') + '">' + uiT('layerLabel') + '</span>' +
      '<button class="zp-th' + (layerMode === 'top' ? ' cur' : '') + '" id="zp-layer-top" data-layer="top" title="' + uiT('layerTopTitle') + '">' + uiT('layerTop') + '</button>' +
      '<button class="zp-th' + (layerMode === 'normal' ? ' cur' : '') + '" id="zp-layer-normal" data-layer="normal" title="' + uiT('layerNormalTitle') + '">' + uiT('layerNormal') + '</button></div>' +
      '<div class="zp-scoperow"><span class="zp-scope" title="' + uiT('langTitle') + '">' + uiT('langLabel') + '</span>' +
      '<button class="zp-th' + (uiLang === 'en' ? ' cur' : '') + '" id="zp-lang-en" data-lang="en">EN</button>' +
      '<button class="zp-th' + (uiLang === 'zh' ? ' cur' : '') + '" id="zp-lang-zh" data-lang="zh">中文</button></div>' +
      '<div class="zp-scoperow"><span class="zp-scope" title="' + uiT('subTitle') + '">' + uiT('subLabel') + '</span>' +
      '<button class="zp-th" id="zp-th-mode" title="' + uiT('subModeTitle') + '"></button></div>' +
      '<div class="zp-scoperow"><span class="zp-scope" title="' + uiT('engTitle') + '">' + uiT('engLabel') + '</span>' +
      '<button class="zp-th" id="zp-th-eng" title="' + uiT('engBtnTitle') + '"></button></div>' +
      '<div class="zp-scoperow"><span class="zp-scope" title="' + uiT('beamTitle') + '">' + uiT('beamLabel') + '</span>' +
      '<button class="zp-th' + (beamMode === 'off' ? ' cur' : '') + '" id="zp-beam-off" data-beam="off" title="' + uiT('beamOffTitle') + '">' + uiT('beamOff') + '</button>' +
      '<button class="zp-th' + (beamMode === 'theme' ? ' cur' : '') + '" id="zp-beam-theme" data-beam="theme" title="' + uiT('beamThemeTitle') + '">' + uiT('beamTheme') + '</button>' +
      '<button class="zp-th' + (beamMode === 'quota' ? ' cur' : '') + '" id="zp-beam-quota" data-beam="quota" title="' + uiT('beamQuotaTitle') + '">' + uiT('beamQuota') + '</button></div>' +
      '<div class="zp-scoperow"><span class="zp-scope" title="' + uiT('rimTitle') + '">' + uiT('rimLabel') + '</span>' +
      '<button class="zp-th' + (rimMode === 'off' ? ' cur' : '') + '" id="zp-rim-off" data-rim="off" title="' + uiT('rimOffTitle') + '">' + uiT('rimOff') + '</button>' +
      '<button class="zp-th' + (rimMode === 'prism' ? ' cur' : '') + '" id="zp-rim-prism" data-rim="prism" title="' + uiT('rimPrismTitle') + '">' + uiT('rimPrism') + '</button>' +
      '<button class="zp-th' + (rimMode === 'theme' ? ' cur' : '') + '" id="zp-rim-theme" data-rim="theme" title="' + uiT('rimThemeTitle') + '">' + uiT('rimTheme') + '</button></div>' +
      '<button class="zp-hide" id="zp-hidebtn">' + uiT('hideHud') + '</button>';
    var kids = panel.querySelectorAll('.zp-th[data-scope]');
    for (var i = 0; i < kids.length; i++) {
      var sc = kids[i].getAttribute('data-scope');
      if (scopes[sc] === kids[i].getAttribute('data-th')) kids[i].classList.add('cur');
      kids[i].addEventListener('click', function (ev) {
        var btn = ev.target;
        setScopeTheme(btn.getAttribute('data-scope'), btn.getAttribute('data-th'));
        panel.querySelectorAll('.zp-th[data-scope]').forEach(function (b) { b.classList.remove('cur'); });
        panel.querySelectorAll('.zp-th[data-scope]').forEach(function (b) {
          if (scopes[b.getAttribute('data-scope')] === b.getAttribute('data-th')) b.classList.add('cur');
        });
      });
    }
    panel.querySelectorAll('.zp-th[data-qmode]').forEach(function (b) {
      b.addEventListener('click', function () {
        setQuotaMode(b.getAttribute('data-qmode'));
      });
    });
    panel.querySelectorAll('.zp-th[data-layer]').forEach(function (b) {
      b.addEventListener('click', function () {
        setLayerMode(b.getAttribute('data-layer'));
      });
    });
    panel.querySelectorAll('.zp-th[data-lang]').forEach(function (b) {
      b.addEventListener('click', function () {
        setUiLang(b.getAttribute('data-lang'));
      });
    });
    panel.querySelector('#zp-hidebtn').addEventListener('click', function () {
      window.__zprism.hide();
    });
    var fminShow = function () {
      var el = panel.querySelector('#zp-fmin-val');
      if (el) el.textContent = wbFoldMin + 'px';
    };
    panel.querySelector('#zp-fmin-dec').addEventListener('click', function () {
      wbSetFoldMin(wbFoldMin - 60); fminShow();
    });
    panel.querySelector('#zp-fmin-inc').addEventListener('click', function () {
      wbSetFoldMin(wbFoldMin + 60); fminShow();
    });
    thSettingsSync();
    panel.querySelector('#zp-th-mode').addEventListener('click', function () {
      thCycleMode(); thSettingsSync();
    });
    panel.querySelector('#zp-th-eng').addEventListener('click', function () {
      thCycleEngine(); thSettingsSync();
    });
    panel.querySelectorAll('.zp-th[data-beam]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (typeof zpSetBeamMode === 'function') zpSetBeamMode(b.getAttribute('data-beam'));
      });
    });
    panel.querySelectorAll('.zp-th[data-rim]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (typeof zpSetRimMode === 'function') zpSetRimMode(b.getAttribute('data-rim'));
      });
    });
  }

  var zpFloatAnchor = null;

  function zpDockPanel(keepOpen) {
    var hud = document.getElementById('zprism-hud');
    var panel = document.getElementById('zp-panel');
    zpFloatAnchor = null;
    if (hud) hud.classList.remove('zp-panel-float');
    if (panel) {
      panel.classList.remove('zp-panel-float');
      panel.style.top = '';
      panel.style.left = '';
      panel.style.right = '';
      panel.style.bottom = '';
      if (hud && panel.parentNode !== hud) hud.appendChild(panel);
      if (!keepOpen) panel.style.display = 'none';
    }
  }

  function zpPlaceFloatPanel(anchorEl) {
    var panel = document.getElementById('zp-panel');
    if (!panel || !panel.classList.contains('zp-panel-float') || panel.style.display === 'none') return;
    var target = anchorEl || zpFloatAnchor;
    var pw = panel.offsetWidth || 220;
    var ph = panel.offsetHeight || 220;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var left = vw - pw - 16;
    var top = 48;
    if (target && target.isConnected && target.getBoundingClientRect) {
      var r = target.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        left = r.right - pw;
        top = r.bottom + 8;
        if (top + ph > vh - 8) top = r.top - ph - 8;
      }
    }
    panel.style.left = Math.round(Math.max(8, Math.min(left, vw - pw - 8))) + 'px';
    panel.style.top = Math.round(Math.max(8, Math.min(top, vh - ph - 8))) + 'px';
  }

  function zpFloatPanelNear(anchorEl) {
    var hud = document.getElementById('zprism-hud');
    var panel = document.getElementById('zp-panel');
    if (!hud || !panel) return;
    if (panel.classList.contains('zp-panel-float') && panel.style.display !== 'none') {
      zpDockPanel();
      return;
    }
    zpFloatAnchor = anchorEl || null;
    renderPanel();
    panel.classList.add('zp-panel-float');
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.style.display = 'grid';
    if (panel.parentNode !== document.documentElement || document.documentElement.lastElementChild !== panel) {
      document.documentElement.appendChild(panel);
    }
    zpPlaceFloatPanel(zpFloatAnchor);
  }

  function renderHudChrome() {
    var hud = document.getElementById('zprism-hud');
    if (!hud) return;
    hud.title = hud.classList.contains('zp-hidden') ? uiT('showHudTitle') : '';
    var gear = hud.querySelector('#zp-gear');
    if (gear) gear.title = uiT('settingsTitle');
    var tog = hud.querySelector('#zp-toggle');
    if (tog) tog.title = hud.classList.contains('zp-collapsed') ? uiT('expandTitle') : uiT('collapseTitle');
    var panel = document.getElementById('zp-panel');
    if (panel && panel.style.display !== 'none') {
      renderPanel();
      if (panel.classList.contains('zp-panel-float')) zpPlaceFloatPanel();
    }
  }

  function setUiLang(lang) {
    var next = normUiLang(lang);
    if (!next) return uiLang;
    uiLang = next;
    try { localStorage.setItem(LS_LANG_KEY, uiLang); } catch (e) {}
    renderHudChrome();
    if (__zpApi && __zpApi.data) {
      renderBody(__zpApi.data);
    } else {
      var wait = document.querySelector('#zp-body .zp-wait');
      if (wait) wait.textContent = uiT('waitData');
      effortRowSync();
    }
    renderAge();
    if (ctxData) {
      renderVial();
      vialRefreshOpenPop();
    } else {
      vialDockSync();
    }
    return uiLang;
  }

  function setQuotaMode(mode) {
    var next = normQuotaMode(mode);
    if (!next) return quotaMode;
    quotaMode = next;
    try { localStorage.setItem(LS_QUOTA_MODE_KEY, quotaMode); } catch (e) {}
    var panel = document.getElementById('zp-panel');
    if (panel && panel.style.display !== 'none') {
      panel.querySelectorAll('.zp-th[data-qmode]').forEach(function (b) {
        if (b.getAttribute('data-qmode') === quotaMode) b.classList.add('cur');
        else b.classList.remove('cur');
      });
    }
    if (__zpApi && __zpApi.data) renderBody(__zpApi.data);
    vialRefreshOpenPop();
    return quotaMode;
  }

  /* ambient floats (HUD/pebble, vial, wb trigger) follow the layer switch via
   * a root attribute: the demote rules appended in each style block carry
   * higher specificity than the base z-index rules, so one attr flips all
   * three atomically. Summoned surfaces (vial pop, wb outline, omni panel/
   * menu/toast, thought subs) are deliberate or transient and stay top-tier. */
  function applyLayerMode() {
    var root = document.documentElement;
    if (layerMode === 'normal') root.setAttribute('data-zp-layer', 'normal');
    else root.removeAttribute('data-zp-layer');
  }
  function setLayerMode(mode) {
    var next = normLayerMode(mode);
    if (!next) return layerMode;
    layerMode = next;
    try { localStorage.setItem(LS_LAYER_KEY, layerMode); } catch (e) {}
    applyLayerMode();
    var panel = document.getElementById('zp-panel');
    if (panel && panel.style.display !== 'none') {
      panel.querySelectorAll('.zp-th[data-layer]').forEach(function (b) {
        if (b.getAttribute('data-layer') === layerMode) b.classList.add('cur');
        else b.classList.remove('cur');
      });
    }
    return layerMode;
  }

  function buildHud() {
    var hud = document.getElementById('zprism-hud');
    if (hud) return hud;
    hud = document.createElement('div');
    hud.id = 'zprism-hud';
    hud.innerHTML =
      '<div class="zp-head" id="zp-head">' +
      '<span class="zp-gem">◆</span><span class="zp-brand">PRISM</span><span class="zp-dot" id="zp-dot"></span>' +
      '<span class="zp-actions"><span class="zp-btn" id="zp-gear" title="' + uiT('settingsTitle') + '">⚙</span>' +
      '<span class="zp-btn zp-toggle" id="zp-toggle" title="' + uiT('collapseTitle') + '">–</span></span></div>' +
      '<div class="zp-body" id="zp-body"><div class="zp-wait">' + uiT('waitData') + '</div></div>' +
      '<div class="zp-panel" id="zp-panel" style="display:none"></div>';
    var style = document.createElement('style');
    style.id = 'zprism-hud-style';
    style.textContent =
      '#zprism-hud{position:fixed;left:14px;bottom:14px;z-index:2147483647;' +
      'font:11px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;' +
      'color:var(--color-foreground,#e5e5e5);background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 86%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 28%,transparent);' +
      'border-radius:10px;padding:7px 10px;min-width:210px;max-width:300px;' +
      'pointer-events:auto;user-select:none;-webkit-user-select:none;cursor:default;' +
      'box-shadow:0 6px 22px rgba(0,0,0,.45);backdrop-filter:blur(8px)}' +
      /* layer switch (v0.12.5): normal mode sinks the ambient trio below host
       * overlays; attr form outranks the base id rule on specificity */
      '[data-zp-layer="normal"] #zprism-hud{z-index:' + (ZP_LAYER_NORMAL_Z + 2) + '}' +
      '#zprism-hud .zp-head{display:flex;align-items:center;gap:6px;letter-spacing:.09em;' +
      'font-weight:700;cursor:grab;color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-hud .zp-head:active{cursor:grabbing}' +
      '#zprism-hud .zp-gem{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-dot{width:7px;height:7px;border-radius:50%;background:#777;' +
      'box-shadow:0 0 6px currentColor;flex:none}' +
      '#zprism-hud .zp-dot.on{background:var(--color-brand,#2dd4bf);color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-actions{margin-left:auto;display:flex;gap:4px;align-items:center}' +
      '#zprism-hud .zp-btn{opacity:.5;padding:0 3px;cursor:pointer}' +
      '#zprism-hud .zp-btn:hover{opacity:.9}' +
      '#zprism-hud .zp-body{margin-top:6px;display:grid;gap:5px}' +
      '#zprism-hud.zp-collapsed .zp-body{display:none}' +
      '#zprism-hud .zp-wait{opacity:.55}' +
      '#zprism-hud .zp-row{display:grid;gap:1px}' +
      '#zprism-hud .zp-lab{display:flex;justify-content:space-between;opacity:.75}' +
      '#zprism-hud .zp-val{font-variant-numeric:tabular-nums}' +
      '#zprism-hud .zp-bar{height:3px;border-radius:2px;background:rgba(255,255,255,.1);overflow:hidden}' +
      '#zprism-hud .zp-fill{height:100%;background:var(--color-brand,#2dd4bf);border-radius:2px}' +
      '#zprism-hud .zp-sub{opacity:.6;font-size:10px}' +
      '#zprism-hud .zp-reset-pill{display:inline-flex;align-items:center;gap:2px;margin-left:5px;padding:0 5px;' +
      'border-radius:999px;font-size:10px;line-height:1.45;font-weight:600;color:var(--color-brand);' +
      'background:color-mix(in srgb,var(--color-brand) 16%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand) 34%,transparent);vertical-align:baseline;' +
      'cursor:default;transition:background .12s ease,border-color .12s ease}' +
      '#zprism-hud .zp-reset-pill:hover{background:color-mix(in srgb,var(--color-brand) 26%,transparent);' +
      'border-color:color-mix(in srgb,var(--color-brand) 62%,transparent)}' +
      '#zprism-reset-tip{position:fixed;z-index:2147483647;pointer-events:none;display:none;' +
      'min-width:196px;max-width:264px;padding:8px 10px;border-radius:9px;' +
      'font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;' +
      'color:var(--color-foreground,#e5e5e5);' +
      'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 28%,transparent);' +
      'box-shadow:var(--zp-tip-shadow,0 8px 24px rgba(0,0,0,.45));backdrop-filter:blur(8px);' +
      'user-select:none;-webkit-user-select:none}' +
      '#zprism-reset-tip .zp-rt-head{display:flex;align-items:center;justify-content:space-between;gap:10px;' +
      'font-size:10px;font-weight:700;letter-spacing:.07em;margin-bottom:5px}' +
      '#zprism-reset-tip .zp-rt-title{display:inline-flex;align-items:center;gap:4px}' +
      '#zprism-reset-tip .zp-rt-ic{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-reset-tip .zp-rt-cnt{opacity:.7;font-variant-numeric:tabular-nums;letter-spacing:0}' +
      '#zprism-reset-tip .zp-rt-cd{font-size:13px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.35;margin:1px 0 4px}' +
      '#zprism-reset-tip .zp-rt-row{display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:10px}' +
      '#zprism-reset-tip .zp-rt-lab{opacity:.58;flex:none}' +
      '#zprism-reset-tip .zp-rt-val{font-variant-numeric:tabular-nums;white-space:nowrap}' +
      '#zprism-reset-tip .zp-rt-list{margin-top:6px;padding-top:5px;display:grid;gap:2px;' +
      'border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
      '#zprism-reset-tip .zp-rt-sub{opacity:.52;font-size:9.5px;margin-top:2px}' +
      '#zprism-hud .zp-speed{border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);padding-top:3px}' +
      '#zprism-hud .zp-age{margin-top:2px;opacity:.45;font-size:10px;text-align:right}' +
      '#zprism-hud .zp-eff{display:flex;justify-content:space-between;align-items:center;gap:8px;' +
      'cursor:pointer;border-top:1px solid rgba(255,255,255,.07);padding-top:4px}' +
      '#zprism-hud .zp-eff:hover .zp-eff-val{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-eff-lab{opacity:.6;font-size:10px;letter-spacing:.08em}' +
      '#zprism-hud .zp-eff-val{font-weight:700}' +
      '#zp-panel{position:absolute;left:8px;top:26px;min-width:150px;width:max-content;max-width:calc(100vw - 16px);' +
      'padding:6px 8px;box-sizing:border-box;display:grid;gap:4px;border-radius:8px;' +
      'font:11px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:400;letter-spacing:normal;' +
      'color:var(--color-foreground,#e5e5e5);pointer-events:auto;user-select:none;-webkit-user-select:none;cursor:default;' +
      'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 24%,transparent);' +
      'box-shadow:0 8px 24px rgba(0,0,0,.5)}' +
      '#zp-panel .zp-th{all:unset;cursor:pointer;padding:2px 6px;border-radius:5px;white-space:nowrap;flex:none;' +
      'font:10px/1.6 ui-monospace,Menlo,monospace;letter-spacing:.04em;color:inherit}' +
      '#zp-panel .zp-th:hover{background:rgba(255,255,255,.08)}' +
      '#zp-panel .zp-th.cur{color:var(--color-brand,#2dd4bf)}' +
      '#zp-panel .zp-scoperow{display:flex;gap:2px;align-items:center;flex-wrap:nowrap}' +
      '#zp-panel .zp-scope{opacity:.5;font-size:9px;letter-spacing:.08em;min-width:42px;flex:none;white-space:nowrap;text-transform:uppercase}' +
      '#zp-panel .zp-fminval{font:10px/1.6 ui-monospace,Menlo,monospace;opacity:.75;white-space:nowrap;' +
      'min-width:44px;text-align:center;font-variant-numeric:tabular-nums}' +
      '#zp-panel .zp-hide{all:unset;cursor:pointer;padding:2px 0;border-radius:5px;white-space:nowrap;text-align:left;' +
      'font:10px/1.6 ui-monospace,Menlo,monospace;opacity:.6;color:inherit}' +
      '#zp-panel .zp-hide:hover{opacity:1;background:rgba(255,255,255,.08)}' +
      /* hidden state: the hud itself shrinks to a gem pebble (◆ + sync dot) —
       * a visible way back that drags like the hud and restores on click. The
       * hint animation plays on every class attach (hide + boot restore) so the
       * pebble announces where the hud went; resting opacity stays findable */
      '#zprism-hud.zp-hidden{min-width:0;max-width:none;padding:2px 7px;opacity:.55;' +
      'background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 55%,transparent);' +
      'border-color:transparent;box-shadow:none;cursor:pointer;' +
      'animation:zp-pebble-hint 1.4s ease-out}' +
      '#zprism-hud.zp-hidden:hover{opacity:.95;' +
      'background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 86%,transparent);' +
      'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 28%,transparent)}' +
      '#zprism-hud.zp-hidden .zp-brand,#zprism-hud.zp-hidden .zp-btn,' +
      '#zprism-hud.zp-hidden .zp-body,#zprism-hud.zp-hidden .zp-panel{display:none}' +
      '#zprism-hud.zp-hidden .zp-head{cursor:pointer;gap:5px}' +
      /* tier-C: floating settings panel opened from the vial popover gear —
       * portaled onto documentElement so it escapes #zprism-hud's stacking
       * context and paints above #zprism-vial-pop without mutating the HUD */
      '#zp-panel.zp-panel-float{position:fixed;z-index:2147483647;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}' +
      '@keyframes zp-pebble-hint{from{opacity:1}to{opacity:.55}}';
    document.documentElement.appendChild(style);
    document.documentElement.appendChild(hud);

    /* drag by the head; a clean click still toggles collapse */
    var head = hud.querySelector('#zp-head');
    var drag = null;
    head.addEventListener('pointerdown', function (e) {
      if (e.target.id === 'zp-toggle' || e.target.id === 'zp-gear') return;
      var r = hud.getBoundingClientRect();
      drag = { sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false };
      try { head.setPointerCapture(e.pointerId); } catch (err) {}
    });
    head.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      drag.moved = true;
      positionHud(drag.ox + dx, drag.oy + dy);
    });
    head.addEventListener('pointerup', function () {
      if (!drag) return;
      var moved = drag.moved;
      drag = null;
      if (moved) {
        var r = hud.getBoundingClientRect();
        try { localStorage.setItem(LS_HUD_POS_KEY, JSON.stringify({ l: r.left, t: r.top })); } catch (e) {}
      } else if (hud.classList.contains('zp-hidden')) {
        zpDockPanel();
        window.__zprism.show(); // pebble click is the way back from hide
      } else {
        hud.classList.toggle('zp-collapsed');
        var isCol = hud.classList.contains('zp-collapsed');
        if (isCol) hideResetTip();
        var tog = hud.querySelector('#zp-toggle');
        tog.textContent = isCol ? '+' : '–';
        tog.title = isCol ? uiT('expandTitle') : uiT('collapseTitle');
      }
    });

    /* v0.12.4: quota/reset rows are display-only — the browser jump is cut to
     * avoid a second reset entry beside the host's native quota panel; the
     * vial popover link + openUsage API remain the explicit console entries */
    var bodyEl = hud.querySelector('#zp-body');
    bodyEl.addEventListener('click', function (e) {
      if (e.target.closest('#zp-eff')) {
        var api = window.__zprism;
        if (api && api.effort) api.effort.cycle();
      }
    });
    bodyEl.addEventListener('mouseover', function (e) {
      if (zpStale()) return;
      var pill = e.target && e.target.closest ? e.target.closest('.zp-reset-pill') : null;
      if (pill) {
        if (pill !== resetTipPill) showResetTip(pill);
      } else if (resetTipPill) {
        hideResetTip();
      }
    });
    bodyEl.addEventListener('mouseout', function (e) {
      if (zpStale() || !resetTipPill) return;
      var fromPill = e.target && e.target.closest ? e.target.closest('.zp-reset-pill') : null;
      if (!fromPill) return;
      var toPill = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.zp-reset-pill') : null;
      if (toPill !== fromPill) {
        if (toPill) showResetTip(toPill);
        else hideResetTip();
      }
    });
    bodyEl.addEventListener('mouseleave', function () {
      if (!zpStale() && resetTipPill) hideResetTip();
    });
    zpAddListener(window, 'blur', hideResetTip);
    zpAddListener(window, 'resize', hideResetTip);
    zpAddListener(document, 'visibilitychange', function () {
      if (document.hidden) hideResetTip();
    });

    /* settings panel: per-scope theme pickers, fold, quota mode, language, subtitles + hide */
    var panel = hud.querySelector('#zp-panel');
    hud.querySelector('#zp-gear').addEventListener('click', function (e) {
      e.stopPropagation();
      var wasFloat = panel.classList.contains('zp-panel-float');
      var open = wasFloat || panel.style.display === 'none';
      zpDockPanel(open);
      if (open) renderPanel();
      panel.style.display = open ? 'grid' : 'none';
      if (open) {
        // anchor toward the side with room (HUD may sit near either edge)
        var pw = panel.offsetWidth || 200;
        var roomRight = window.innerWidth - (hud.offsetLeft + hud.offsetWidth) - pw - 16;
        if (roomRight < 8) { panel.style.left = 'auto'; panel.style.right = '8px'; }
        else { panel.style.left = '8px'; panel.style.right = 'auto'; }
      }
    });
    zpAddListener(document, 'pointerdown', function (e) {
      if (panel.style.display === 'none') return;
      if (hud.contains(e.target) || panel.contains(e.target)) return;
      var vcGear = document.getElementById('zp-vc-gear');
      if (vcGear && vcGear.contains(e.target)) return;
      zpDockPanel();
    }, true);

    /* restore position / hidden state */
    try {
      var pos = JSON.parse(localStorage.getItem(LS_HUD_POS_KEY) || 'null');
      if (pos && isFinite(pos.l) && isFinite(pos.t)) positionHud(pos.l, pos.t);
    } catch (e) {}
    try {
      if (localStorage.getItem(LS_HUD_HIDDEN_KEY) === '1') { hud.classList.add('zp-hidden'); hud.title = uiT('showHudTitle'); }
    } catch (e) {}
    zpAddDisposer(function () {
      if (zpAgeObs) { try { zpAgeObs.disconnect(); } catch (e) {} zpAgeObs = null; }
      zpDockPanel();
      hideResetTip();
    });
    /* "sync Ns ago" & effort-row tickers: started at mount time and cleared on cleanup */
    zpAddInterval(renderAge, 5000);
    zpAddInterval(effortRowSync, 2000, { pauseWhenHidden: true });
    return hud;
  }

  function positionHud(x, y) {
    var hud = document.getElementById('zprism-hud');
    if (!hud) return;
    var w = hud.offsetWidth || 220, h = hud.offsetHeight || 80;
    x = Math.max(4, Math.min(x, window.innerWidth - w - 4));
    y = Math.max(4, Math.min(y, window.innerHeight - h - 4));
    hud.style.left = x + 'px';
    hud.style.top = y + 'px';
    hud.style.bottom = 'auto';
    hideResetTip();
    if (ctxData) vialSchedulePlace();
  }

  var zpAgeObs = null;
  function renderAge() {
    var el = document.getElementById('zp-age');
    if (!el) return;
    var api = window.__zprism;
    if (!api || !api.dataAt) { el.textContent = ''; return; }
    var s = Math.round((Date.now() - api.dataAt) / 1000);
    var txt = s < 10 ? uiT('syncNow') : (uiT('syncAgoPrefix') + s + uiT('syncAgoSuffix'));
    if (el.textContent !== txt) el.textContent = txt;
  }
  function watchAgeGuard() {
    if (zpAgeObs) { try { zpAgeObs.disconnect(); } catch (e) {} zpAgeObs = null; }
    var el = document.getElementById('zp-age');
    if (!el || typeof MutationObserver !== 'function') return;
    // Neutralize pre-v0.12.1 unguarded setInterval closures still alive on a
    // hot-upgraded document that overwrite #zp-age with English "sync ...".
    zpAgeObs = new MutationObserver(function () {
      if (zpStale()) { zpAgeObs.disconnect(); return; }
      if (uiLang === 'zh' && /^sync /.test(el.textContent || '')) renderAge();
    });
    zpAgeObs.observe(el, { childList: true, characterData: true, subtree: true });
  }

  function renderBody(d) {
    var body = document.getElementById('zp-body');
    if (!body) return;
    var html = [];
    var rowOpen = '<div class="zp-row">';
    var q = d.quota || {};
    var rst = (d && 'reset' in d) ? d.reset : resetData;
    var pill5h = (rst && rst.fiveHour > 0)
      ? resetPillHtml(rst.fiveHour, rst.fiveHourNearestExpireAt != null ? rst.fiveHourNearestExpireAt : rst.nearestExpireAt, 'zp-reset-5h', '5h')
      : '';
    var pillWeek = (rst && rst.weekly > 0)
      ? resetPillHtml(rst.weekly, rst.weeklyNearestExpireAt != null ? rst.weeklyNearestExpireAt : rst.nearestExpireAt, 'zp-reset-week', 'week')
      : '';
    if (q.fiveHour) {
      html.push(quotaRowHtml(uiT('row5h') + pill5h, q.fiveHour.used, q.fiveHour.limit, q.fiveHour.resetAt, '5h'));
      pill5h = '';
    }
    if (q.weekly) {
      html.push(quotaRowHtml(uiT('rowWeek') + pillWeek, q.weekly.used, q.weekly.limit, q.weekly.resetAt, 'week'));
      pillWeek = '';
    }
    if (q.mcp) {
      html.push(quotaRowHtml(uiT('rowMcp'), q.mcp.used, q.mcp.limit, q.mcp.refreshAt || q.mcp.resetAt || null, 'mcp'));
    }
    if (pill5h || pillWeek) {
      html.push(rowOpen + '<div class="zp-lab"><span>' + uiT('rowReset') + '</span><span>' + pill5h + pillWeek + '</span></div></div>');
    }
    var u = d.usage;
    if (u) {
      html.push(rowOpen + '<div class="zp-lab"><span>' + uiT('rowToday') + '</span><span class="zp-val">' +
        uiT('inTok') + fmt(u.tokensIn) + ' · ' + uiT('outTok') + fmt(u.tokensOut) + '</span></div>' +
        '<div class="zp-sub">' + uiT('cacheTok') + fmt(u.cacheRead) + ' · ' + (u.requests || 0) + uiT('reqUnit') + '</div></div>');
      if (u.models && u.models.length) {
        var tops = u.models.slice(0, 3).map(function (m) {
          return wbEsc(String(m.model || '').replace(/^.*\//, '')) + ' ×' + Number(m.count || 0);
        }).join(' · ');
        html.push('<div class="zp-sub">' + tops + '</div>');
      }
    }
    var sp = (d && 'speed' in d) ? d.speed : speedData;
    if (sp && sp.sampleCount > 0 && sp.sessionAvgTps != null) {
      var tpsTxt = fmtTps(sp.sessionAvgTps);
      if (tpsTxt) {
        var spParts = [tpsTxt];
        var ttftTxt = fmtMs(sp.lastTtftMs);
        if (ttftTxt) spParts.push(uiT('ttft') + ttftTxt);
        var tipParts = [uiT('speedAvgTip') + tpsTxt];
        if (sp.lastTps != null && fmtTps(sp.lastTps)) tipParts.push(uiT('speedLastTip') + fmtTps(sp.lastTps));
        if (ttftTxt) tipParts.push(uiT('ttft') + ttftTxt);
        tipParts.push(sp.sampleCount + uiT('speedTurnsTip'));
        if (sp.subagentTokens > 0) tipParts.push(uiT('speedSubTip') + fmt(sp.subagentTokens));
        html.push('<div class="zp-row zp-speed" id="zp-speed" title="' + tipParts.join(' · ') + '">' +
          '<div class="zp-lab"><span>' + uiT('rowSpeed') + '</span><span class="zp-val">' + spParts.join(' · ') + '</span></div></div>');
      }
    }
    html.push('<div class="zp-age" id="zp-age"></div>');
    body.innerHTML = html.length ? html.join('') : '<div class="zp-wait">' + uiT('noData') + '</div>';
    renderAge();
    watchAgeGuard();
    effortRowSync(); // renderBody wipes the body; re-add the effort row now
    syncResetTipAfterRender();
  }

  /* age ticker is registered via zpAddInterval inside buildHud() */

