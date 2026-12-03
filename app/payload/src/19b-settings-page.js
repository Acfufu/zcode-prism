  /* ---- native settings page card (upstream-aligned) -------------------- */
  /* ZCode's own settings page ([data-testid="settings-page"], a full-page
   * route in this same renderer) hosts a nav + content layout that React
   * re-renders per section. Like the upstream suite, we parasite-mount one
   * branded card at the tail of the host "Appearance" section (nav testid
   * settings-section-nav-appearance, stable across locales) and re-mount
   * idempotently whenever React wipes it. The old HUD float settings panel
   * is retired: both HUD ⚙ and the vial popover gear jump here instead.
   * All controls reuse the existing module setters, so this card, the CDP
   * API and any legacy closure stay one source of truth. */

  var LS_SET_OPEN_KEY = '__zprism-settings-open'; // card fold state '0'|'1' (default open)
  var SET_TICK_MS = 1000; // placement poll; 700/900ms periods are forbidden by persist-orphan F1
  var setCardNavSel = '[data-testid="settings-section-nav-appearance"]';
  var setCardPageSel = '[data-testid="settings-page"]';

  function spMouseClick(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    var o = {
      bubbles: true, cancelable: true, button: 0,
      clientX: r.x + r.width / 2, clientY: r.y + r.height / 2,
      pointerId: 1, pointerType: 'mouse', isPrimary: true,
    };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.dispatchEvent(new MouseEvent('click', o));
    return true;
  }

  function spEnsureStyle() {
    var old = document.getElementById('zprism-settings-style');
    if (old) old.remove();
    var st = document.createElement('style');
    st.id = 'zprism-settings-style';
    st.textContent =
      '#zprism-settings-card{border:1px solid var(--color-border,#27272a);border-radius:12px;' +
      'background:var(--color-card,#18181b);color:var(--color-foreground,#e5e5e5);overflow:hidden;font-size:13px;line-height:1.5}' +
      '#zprism-settings-card .zp-sc-head{display:flex;align-items:center;gap:7px;padding:12px 16px;cursor:pointer;' +
      'user-select:none;-webkit-user-select:none;border-bottom:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card.zp-sc-folded .zp-sc-head{border-bottom-color:transparent}' +
      '#zprism-settings-card .zp-sc-gem{color:var(--color-brand,#2dd4bf);font-weight:700}' +
      '#zprism-settings-card .zp-sc-title{font-weight:600;letter-spacing:.02em}' +
      '#zprism-settings-card .zp-sc-ver{font:10px/1.4 ui-monospace,Menlo,monospace;color:var(--color-foreground-subtle,#a1a1aa);' +
      'padding:1px 7px;border:1px solid var(--color-border,#27272a);border-radius:999px}' +
      '#zprism-settings-card .zp-sc-chev{margin-left:auto;width:14px;height:14px;position:relative;flex:none;transition:transform .18s ease}' +
      '#zprism-settings-card .zp-sc-chev::after{content:"";position:absolute;left:3px;top:4px;width:7px;height:7px;' +
      'border-right:1.7px solid var(--color-foreground-subtle,#a1a1aa);border-bottom:1.7px solid var(--color-foreground-subtle,#a1a1aa);' +
      'transform:rotate(45deg)}' +
      '#zprism-settings-card.zp-sc-folded .zp-sc-chev{transform:rotate(-90deg)}' +
      '#zprism-settings-card .zp-sc-body{display:block}' +
      '#zprism-settings-card.zp-sc-folded .zp-sc-body{display:none}' +
      '#zprism-settings-card .zp-sc-desc{padding:10px 16px 2px;color:var(--color-foreground-subtle,#a1a1aa);font-size:12px}' +
      '#zprism-settings-card .zp-sc-row{display:grid;grid-template-columns:minmax(0,1fr) 192px;gap:16px;align-items:center;' +
      'padding:12px 16px;border-top:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-row:first-of-type{border-top:0}' +
      '#zprism-settings-card .zp-sc-lab{font-weight:500}' +
      '#zprism-settings-card .zp-sc-dsc{margin-top:2px;color:var(--color-foreground-subtle,#a1a1aa);font-size:12px}' +
      '#zprism-settings-card .zp-sc-selwrap{position:relative;width:100%;max-width:192px;justify-self:end}' +
      '#zprism-settings-card .zp-sc-sel{appearance:none;-webkit-appearance:none;box-sizing:border-box;width:100%;height:32px;' +
      'padding:0 26px 0 10px;border-radius:8px;border:1px solid var(--color-input-border,#3f3f46);' +
      'background:var(--color-input,#1f1f23);color:var(--color-foreground,#e5e5e5);font:inherit;font-size:12px;cursor:pointer;outline:none}' +
      '#zprism-settings-card .zp-sc-sel:hover{border-color:var(--color-input-border-hover,#52525b)}' +
      '#zprism-settings-card .zp-sc-sel:focus-visible{border-color:var(--color-input-border-focused,var(--color-brand,#2dd4bf))}' +
      '#zprism-settings-card .zp-sc-selwrap::after{content:"";position:absolute;right:9px;top:50%;width:7px;height:7px;' +
      'pointer-events:none;border-right:1.6px solid var(--color-foreground-subtle,#a1a1aa);' +
      'border-bottom:1.6px solid var(--color-foreground-subtle,#a1a1aa);transform:translateY(-70%) rotate(45deg)}' +
      '#zprism-settings-card .zp-sc-steps{display:flex;align-items:center;gap:6px;justify-content:flex-end}' +
      '#zprism-settings-card .zp-sc-step{appearance:none;-webkit-appearance:none;box-sizing:border-box;width:26px;height:26px;' +
      'border-radius:8px;border:1px solid var(--color-input-border,#3f3f46);background:var(--color-input,#1f1f23);' +
      'color:var(--color-foreground,#e5e5e5);cursor:pointer;text-align:center;font:13px/22px ui-monospace,Menlo,monospace;padding:0}' +
      '#zprism-settings-card .zp-sc-step:hover{border-color:var(--color-input-border-hover,#52525b)}' +
      '#zprism-settings-card .zp-sc-fmin{min-width:52px;text-align:center;font:12px/22px ui-monospace,Menlo,monospace;' +
      'font-variant-numeric:tabular-nums}' +
      '#zprism-settings-card .zp-sc-sw{appearance:none;-webkit-appearance:none;box-sizing:border-box;width:38px;height:22px;' +
      'border-radius:999px;background:var(--color-input,#1f1f23);border:1px solid var(--color-border,#27272a);' +
      'position:relative;cursor:pointer;margin:0;justify-self:end;transition:background .15s ease,border-color .15s ease}' +
      '#zprism-settings-card .zp-sc-sw::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;' +
      'border-radius:50%;background:var(--color-foreground-subtle,#a1a1aa);transition:transform .15s ease,background .15s ease}' +
      '#zprism-settings-card .zp-sc-sw:checked{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 75%,transparent);' +
      'border-color:var(--color-brand,#2dd4bf)}' +
      '#zprism-settings-card .zp-sc-sw:checked::after{transform:translateX(16px);background:var(--color-background,#0a0a0a)}' +
      '#zprism-settings-card.zp-sc-flash{animation:zp-sc-flash .9s ease-out 2}' +
      '@keyframes zp-sc-flash{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--color-brand,#2dd4bf) 55%,transparent)}' +
      '70%{box-shadow:0 0 0 6px transparent}100%{box-shadow:0 0 0 0 transparent}}' +
      '@media (max-width:860px){#zprism-settings-card .zp-sc-row{grid-template-columns:1fr}' +
      '#zprism-settings-card .zp-sc-selwrap,#zprism-settings-card .zp-sc-sw{justify-self:start}}';
    document.documentElement.appendChild(st);
  }

  function spOpt(v, label, cur) {
    return '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + wbEsc(label) + '</option>';
  }

  function spThemeOpts(scope) {
    var cur = scopes[scope];
    var names = ['none'].concat(__zpApi.themes);
    var out = '';
    for (var i = 0; i < names.length; i++) {
      var t = names[i];
      var label = t === 'none' ? uiT('themeStock')
        : (uiLang === 'zh' && THEMES[t].zhLabel ? THEMES[t].zhLabel : THEMES[t].label.toLowerCase());
      out += spOpt(t, label, cur);
    }
    return out;
  }

  function spRow(label, desc, ctrl) {
    return '<div class="zp-sc-row"><div><div class="zp-sc-lab">' + label + '</div>' +
      (desc ? '<div class="zp-sc-dsc">' + desc + '</div>' : '') +
      '</div>' + ctrl + '</div>';
  }

  function spSel(id, opts) {
    return '<span class="zp-sc-selwrap"><select class="zp-sc-sel" id="' + id + '">' + opts + '</select></span>';
  }

  function spBodyHtml() {
    var hud = document.getElementById('zprism-hud');
    var hudHidden = !!(hud && hud.classList.contains('zp-hidden'));
    return '<div class="zp-sc-desc">' + uiT('setDesc') + '</div>' +
      spRow(uiT('scopeDark'), uiT('setThemeDarkDesc'), spSel('zp-sc-th-dark', spThemeOpts('dark'))) +
      spRow(uiT('scopeLight'), uiT('setThemeLightDesc'), spSel('zp-sc-th-light', spThemeOpts('light'))) +
      spRow(uiT('langLabel'), uiT('langTitle'),
        spSel('zp-sc-lang', spOpt('en', 'EN', uiLang) + spOpt('zh', '中文', uiLang))) +
      spRow(uiT('quotaLabel'), uiT('quotaTitle'),
        spSel('zp-sc-quota', spOpt('used', uiT('quotaUsed'), quotaMode) + spOpt('remaining', uiT('quotaRem'), quotaMode))) +
      spRow(uiT('layerLabel'), uiT('layerTitle'),
        spSel('zp-sc-layer', spOpt('top', uiT('layerTop'), layerMode) + spOpt('normal', uiT('layerNormal'), layerMode))) +
      spRow(uiT('beamLabel'), uiT('beamTitle'),
        spSel('zp-sc-beam', spOpt('off', uiT('beamOff'), beamMode) + spOpt('theme', uiT('beamTheme'), beamMode) + spOpt('quota', uiT('beamQuota'), beamMode))) +
      spRow(uiT('rimLabel'), uiT('rimTitle'),
        spSel('zp-sc-rim', spOpt('off', uiT('rimOff'), rimMode) + spOpt('prism', uiT('rimPrism'), rimMode) + spOpt('theme', uiT('rimTheme'), rimMode))) +
      spRow(uiT('vialModeLabel'), uiT('vialModeTip'),
        spSel('zp-sc-vial', spOpt('vial', uiT('vialModeVial'), vialCardMode()) + spOpt('bar', uiT('vialModeBar'), vialCardMode()))) +
      spRow(uiT('omniTargetLab'), uiT('omniTargetTitle'),
        spSel('zp-sc-omni', spOpt('panel', uiT('omniTargetPanel'), omniCfg.linkTarget) + spOpt('external', uiT('omniTargetExternal'), omniCfg.linkTarget))) +
      spRow(uiT('subLabel'), uiT('subTitle'),
        spSel('zp-sc-mode', spOpt('off', uiT('subOff'), thMode) + spOpt('bilingual', uiT('subBi'), thMode) + spOpt('immersive', uiT('subImm'), thMode))) +
      spRow(uiT('engLabel'), uiT('engTitle'),
        spSel('zp-sc-eng', spOpt('mt', uiT('engMt'), thEngine) + spOpt('glm', uiT('engGlm'), thEngine))) +
      spRow(uiT('foldLabel'), uiT('foldTitle'),
        '<span class="zp-sc-steps"><button type="button" class="zp-sc-step" id="zp-sc-fmin-dec" title="' + uiT('foldDecTitle') + '">&minus;</button>' +
        '<span class="zp-sc-fmin" id="zp-sc-fmin-val">' + wbFoldMin + 'px</span>' +
        '<button type="button" class="zp-sc-step" id="zp-sc-fmin-inc" title="' + uiT('foldIncTitle') + '">+</button></span>') +
      spRow(uiT('hideHud'), uiT('setHideDesc'),
        '<input type="checkbox" class="zp-sc-sw" id="zp-sc-hide"' + (hudHidden ? ' checked' : '') + ' />');
  }

  function spWire(card) {
    card.querySelector('.zp-sc-head').addEventListener('click', function () {
      var folded = card.classList.toggle('zp-sc-folded');
      try { localStorage.setItem(LS_SET_OPEN_KEY, folded ? '0' : '1'); } catch (e) {}
    });
    var bind = function (id, fn) {
      var el = card.querySelector(id);
      if (el) el.addEventListener('change', function () { fn(el.value); });
    };
    bind('#zp-sc-th-dark', function (v) { setScopeTheme('dark', v); });
    bind('#zp-sc-th-light', function (v) { setScopeTheme('light', v); });
    bind('#zp-sc-lang', function (v) { setUiLang(v); spRebuild(); });
    bind('#zp-sc-quota', function (v) { setQuotaMode(v); });
    bind('#zp-sc-layer', function (v) { setLayerMode(v); });
    bind('#zp-sc-beam', function (v) { if (typeof setBeamMode === 'function') setBeamMode(v); });
    bind('#zp-sc-rim', function (v) { if (typeof setRimMode === 'function') setRimMode(v); });
    bind('#zp-sc-vial', function (v) { vialSetCardMode(v); });
    bind('#zp-sc-omni', function (v) { omniConfigure({ linkTarget: v }); });
    bind('#zp-sc-mode', function (v) { __zpApi.thought.set({ mode: v }); });
    bind('#zp-sc-eng', function (v) { __zpApi.thought.set({ engine: v }); });
    var hideSw = card.querySelector('#zp-sc-hide');
    if (hideSw) hideSw.addEventListener('change', function () {
      if (hideSw.checked) window.__zprism.hide();
      else window.__zprism.show();
    });
    var fminShow = function () {
      var el = card.querySelector('#zp-sc-fmin-val');
      if (el) el.textContent = wbFoldMin + 'px';
    };
    var dec = card.querySelector('#zp-sc-fmin-dec');
    var inc = card.querySelector('#zp-sc-fmin-inc');
    if (dec) dec.addEventListener('click', function () { wbSetFoldMin(wbFoldMin - 60); fminShow(); });
    if (inc) inc.addEventListener('click', function () { wbSetFoldMin(wbFoldMin + 60); fminShow(); });
  }

  /* full rebuild: keeps the DOM node (React may have re-parented it) but
   * repaints labels/values — used on language switch and fresh mounts */
  function spRebuild() {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    card.innerHTML =
      '<div class="zp-sc-head" role="button" tabindex="0">' +
      '<span class="zp-sc-gem">◆</span><span class="zp-sc-title">PRISM</span>' +
      '<span class="zp-sc-ver">v' + PRISM_VERSION + '</span><span class="zp-sc-chev"></span></div>' +
      '<div class="zp-sc-body">' + spBodyHtml() + '</div>';
    var open = localStorage.getItem(LS_SET_OPEN_KEY) !== '0'; // default open
    card.classList.toggle('zp-sc-folded', !open);
    card._zpLang = uiLang;
    spWire(card);
  }

  /* cheap sync: push current module state into the controls without a
   * repaint; skips writes when nothing drifted (settings page may coexist
   * with CDP API changes) */
  function spSync() {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    if (card._zpLang !== uiLang) { spRebuild(); return; }
    var map = [
      ['#zp-sc-th-dark', scopes.dark], ['#zp-sc-th-light', scopes.light],
      ['#zp-sc-lang', uiLang], ['#zp-sc-quota', quotaMode], ['#zp-sc-layer', layerMode],
      ['#zp-sc-beam', beamMode], ['#zp-sc-rim', rimMode], ['#zp-sc-vial', vialCardMode()],
      ['#zp-sc-omni', omniCfg.linkTarget], ['#zp-sc-mode', thMode], ['#zp-sc-eng', thEngine],
    ];
    for (var i = 0; i < map.length; i++) {
      var sel = card.querySelector(map[i][0]);
      if (sel && sel.value !== map[i][1]) sel.value = map[i][1];
    }
    var fmin = card.querySelector('#zp-sc-fmin-val');
    if (fmin && fmin.textContent !== wbFoldMin + 'px') fmin.textContent = wbFoldMin + 'px';
    var hud = document.getElementById('zprism-hud');
    var sw = card.querySelector('#zp-sc-hide');
    if (sw) {
      var hidden = !!(hud && hud.classList.contains('zp-hidden'));
      if (sw.checked !== hidden) sw.checked = hidden;
    }
    var open = localStorage.getItem(LS_SET_OPEN_KEY) !== '0';
    card.classList.toggle('zp-sc-folded', !open);
  }

  /* tick body: mount when the host shows Settings → Appearance, sync when
   * already mounted. React wipes our unmanaged node on section switches, so
   * a missed mount is retried on the next tick (≤1 s). */
  function spMountAttempt() {
    if (zpStale()) return;
    var pg = document.querySelector(setCardPageSel);
    if (!pg) return;
    var nav = pg.querySelector(setCardNavSel + '[aria-current="page"]');
    if (!nav) return;
    var main = pg.querySelector('main');
    if (!main) return;
    var wrap = main.querySelector('div.mx-auto') || main.firstElementChild || main;
    var card = document.getElementById('zprism-settings-card');
    if (card && wrap.contains(card)) { spSync(); return; }
    if (card && !wrap.contains(card)) card.remove(); // stale placement
    spEnsureStyle();
    card = document.createElement('div');
    card.id = 'zprism-settings-card';
    wrap.appendChild(card);
    spRebuild();
  }

  /* HUD ⚙ / vial-popover gear entry: open the host settings page, steer to
   * Appearance, then reveal + flash our card. Pure synthetic mouse events
   * (never Escape). Returns 'ok' | 'no-entry'. */
  function spOpenNative() {
    var pg = document.querySelector(setCardPageSel);
    if (!pg) {
      var entry = document.querySelector('[data-testid="task-settings-button"]');
      if (!entry) return 'no-entry';
      spMouseClick(entry);
    }
    var tries = 0;
    (function poll() {
      if (zpStale()) return;
      var page = document.querySelector(setCardPageSel);
      if (!page) {
        if (++tries > 40) return; // ~4 s: host refused to open settings
        setTimeout(poll, 100);
        return;
      }
      var cur = page.querySelector(setCardNavSel + '[aria-current="page"]');
      var card = document.getElementById('zprism-settings-card');
      if (cur && card && card.isConnected) { spRevealCard(); return; }
      if (!cur) {
        var nav = page.querySelector(setCardNavSel);
        if (nav) spMouseClick(nav);
      }
      spMountAttempt(); // don't wait for the next tick
      if (++tries > 40) return;
      setTimeout(poll, 100);
    })();
    return 'ok';
  }

  function spRevealCard() {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    if (card.classList.contains('zp-sc-folded')) {
      card.classList.remove('zp-sc-folded');
      try { localStorage.setItem(LS_SET_OPEN_KEY, '1'); } catch (e) {}
    }
    try { card.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    card.classList.remove('zp-sc-flash');
    void card.offsetWidth; // reflow to retrigger the flash animation
    card.classList.add('zp-sc-flash');
  }

  function settingsCardBuild() {
    zpAddInterval(spMountAttempt, SET_TICK_MS, { pauseWhenHidden: true });
    spMountAttempt();
  }
