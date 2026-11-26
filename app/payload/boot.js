/* ZCode Prism payload — injected via CDP into the app renderer.
 * Idempotent: safe to evaluate repeatedly and on every new document.
 * Mounts: theme engine (CSS custom-property presets, chosen per light/dark
 * scope so a system appearance switch flips between presets), quota/usage
 * HUD (draggable, rows link to the official usage console, settings panel),
 * a context "vial" gauge docked next to the composer, an effort row that
 * bridges the host's native thought-effort slider (read from the model
 * trigger's aria, set via the React-controlled range input), and the
 * window.__zprism control API. No external deps.
 */
;(function () {
  if (window.__zprism) { window.__zprism.touch(); return; }

  var PRISM_VERSION = '0.4.4';
  var LS_THEME_KEY = '__zprism-theme'; // legacy v0.2 single-preset key (migrated)
  var LS_SCOPES_KEY = '__zprism-theme-scopes'; // { dark: name|'none', light: name|'none' }
  var LS_HUD_POS_KEY = '__zprism-hud-pos';
  var LS_HUD_HIDDEN_KEY = '__zprism-hud-hidden';
  var LS_WB_FOLDMEMO_KEY = '__zprism-wb-foldmemo'; // content-signature fold memory (v0.4.2)
  var LS_WB_FOLDMIN_KEY = '__zprism-wb-foldmin'; // adjustable fold threshold, px (v0.4.2)
  var USAGE_URL = 'https://z.ai/manage-apikey/subscription'; // host's own "manage plan" link

  /* ---- theme presets ------------------------------------------------ */
  /* Values override the app's own semantic token layer (--color-* custom
   * properties on the html root). Each preset carries a `dark` map (applied
   * under html.dark) and a `light` map (applied on the light root), both
   * calibrated against the live app via probe (--emulate-light). */
  var THEMES = {
    prism: {
      label: 'Prism',
      dark: {
        '--color-brand': '#2dd4bf',
        '--color-resize-handle': '#2dd4bf',
        '--color-workspace-admission-unread': '#2dd4bf',
        '--color-accent': '#0f3d3880',
        '--color-selected': '#2dd4bf1f',
        '--color-input-border-focused': '#2dd4bf',
        '--color-interaction-ask-surface': '#0f3d3880',
        '--color-interaction-ask-foreground': '#5eead4',
        '--color-interaction-ask-fill': '#2dd4bf3d',
        '--color-usage-chart-1': '#2dd4bf',
        '--color-usage-chart-2': '#5eead4',
        '--color-user-message-bubble': '#2dd4bf14'
      },
      light: {
        '--color-brand': '#0d9488',
        '--color-resize-handle': '#0d9488',
        '--color-selected': '#14b8a61f',
        '--color-input-border-focused': '#0d9488',
        '--color-usage-chart-1': '#0d9488',
        '--color-usage-chart-2': '#2dd4bf',
        '--color-user-message-bubble': '#14b8a61a'
      }
    },
    forest: {
      label: 'Forest',
      light: {
        '--color-background': '#eef4f0',
        '--color-background-alt': '#e2ebe6cc',
        '--color-sidebar': '#e3ece7',
        '--color-panel': '#eef4f0',
        '--color-header': '#eef4f0',
        '--color-card': '#f7faf8',
        '--color-card-selected': '#dcebe3',
        '--color-popover': '#f7faf8',
        '--color-popover-header': '#dcebe3',
        '--color-input': '#f7faf8',
        '--color-input-focused': '#ffffff',
        '--color-tab': '#f7faf8',
        '--color-tab-active': '#ffffff',
        '--color-menu': '#ffffff',
        '--color-menu-hover': '#eef4f0',
        '--color-toast': '#eef4f0',
        '--color-tooltip': '#ffffff',
        '--color-tooltip-tag': '#dcebe3',
        '--color-terminal-bg': '#e3ece7',
        '--color-brand': '#0d9488',
        '--color-resize-handle': '#0d9488',
        '--color-accent': '#0d948814',
        '--color-selected': '#0d94881f',
        '--color-surface-hover': '#0d94880d',
        '--color-input-border-focused': '#0d9488',
        '--color-user-message-bubble': '#0d94881a',
        '--color-foreground': '#1f2b25',
        '--color-foreground-subtle': '#47594f99',
        '--color-primary': '#132019',
        '--color-primary-foreground': '#f7faf8',
        '--color-interaction-ask-surface': '#d1f4e8',
        '--color-interaction-ask-foreground': '#0f766e',
        '--color-interaction-ask-fill': '#0d94883d',
        '--color-usage-chart-1': '#0d9488',
        '--color-usage-chart-2': '#14b8a6',
        '--color-usage-chart-3': '#0f766e',
        '--color-voice-input-surface': '#d1f4e8',
        '--color-voice-input-wave': '#0d9488'
      },
      dark: {
        '--color-background': '#101713',
        '--color-background-alt': '#16211b99',
        '--color-sidebar': '#0a100d',
        '--color-panel': '#101713',
        '--color-header': '#101713',
        '--color-card': '#18231d',
        '--color-card-selected': '#22312a',
        '--color-popover': '#18231d',
        '--color-popover-header': '#22312a',
        '--color-input': '#18231d',
        '--color-input-focused': '#0a100d',
        '--color-tab': '#18231d',
        '--color-tab-active': '#0a100d',
        '--color-menu': '#0a100d',
        '--color-menu-hover': '#101713',
        '--color-toast': '#101713',
        '--color-tooltip': '#101713',
        '--color-tooltip-tag': '#22312a',
        '--color-terminal-bg': '#0a100d',
        '--color-brand': '#34d399',
        '--color-resize-handle': '#34d399',
        '--color-accent': '#0f3d2980',
        '--color-selected': '#34d3991f',
        '--color-surface-hover': '#34d39914',
        '--color-input-border-focused': '#34d399',
        '--color-user-message-bubble': '#34d39914',
        '--color-foreground': '#d3e4da',
        '--color-foreground-subtle': '#a8c0b399',
        '--color-primary': '#e8f5ee',
        '--color-primary-foreground': '#0a100d',
        '--color-interaction-ask-surface': '#0f3d2980',
        '--color-interaction-ask-foreground': '#6ee7b7',
        '--color-interaction-ask-fill': '#34d3993d',
        '--color-usage-chart-1': '#34d399',
        '--color-usage-chart-2': '#a7f3d0',
        '--color-usage-chart-3': '#6ee7b7',
        '--color-voice-input-surface': '#0d2b1e',
        '--color-voice-input-wave': '#6ee7b7'
      }
    },
    ember: {
      label: 'Ember',
      light: {
        '--color-background': '#f6f1ea',
        '--color-background-alt': '#ede5d9cc',
        '--color-sidebar': '#eee4d7',
        '--color-panel': '#f6f1ea',
        '--color-header': '#f6f1ea',
        '--color-card': '#fbf7f1',
        '--color-card-selected': '#f0e4d4',
        '--color-popover': '#fbf7f1',
        '--color-popover-header': '#f0e4d4',
        '--color-input': '#fbf7f1',
        '--color-input-focused': '#ffffff',
        '--color-tab': '#fbf7f1',
        '--color-tab-active': '#ffffff',
        '--color-menu': '#ffffff',
        '--color-menu-hover': '#f6f1ea',
        '--color-toast': '#f6f1ea',
        '--color-tooltip': '#ffffff',
        '--color-tooltip-tag': '#f0e4d4',
        '--color-terminal-bg': '#eee4d7',
        '--color-brand': '#d97706',
        '--color-resize-handle': '#d97706',
        '--color-accent': '#d9770614',
        '--color-selected': '#d977061f',
        '--color-surface-hover': '#d977060d',
        '--color-input-border-focused': '#d97706',
        '--color-user-message-bubble': '#d977061a',
        '--color-foreground': '#2e2620',
        '--color-foreground-subtle': '#5c4d3f99',
        '--color-primary': '#241c14',
        '--color-primary-foreground': '#fbf7f1',
        '--color-interaction-ask-surface': '#fdeec9',
        '--color-interaction-ask-foreground': '#b45309',
        '--color-interaction-ask-fill': '#d977063d',
        '--color-usage-chart-1': '#d97706',
        '--color-usage-chart-2': '#f59e0b',
        '--color-usage-chart-3': '#b45309',
        '--color-voice-input-surface': '#fdeec9',
        '--color-voice-input-wave': '#d97706'
      },
      dark: {
        '--color-background': '#191411',
        '--color-background-alt': '#241b1699',
        '--color-sidebar': '#120d0a',
        '--color-panel': '#191411',
        '--color-header': '#191411',
        '--color-card': '#221a15',
        '--color-card-selected': '#2e231b',
        '--color-popover': '#221a15',
        '--color-popover-header': '#2e231b',
        '--color-input': '#221a15',
        '--color-input-focused': '#120d0a',
        '--color-tab': '#221a15',
        '--color-tab-active': '#120d0a',
        '--color-menu': '#120d0a',
        '--color-menu-hover': '#191411',
        '--color-toast': '#191411',
        '--color-tooltip': '#191411',
        '--color-tooltip-tag': '#2e231b',
        '--color-terminal-bg': '#120d0a',
        '--color-brand': '#f59e0b',
        '--color-resize-handle': '#f59e0b',
        '--color-accent': '#4a2a0880',
        '--color-selected': '#f59e0b1f',
        '--color-surface-hover': '#f59e0b14',
        '--color-input-border-focused': '#f59e0b',
        '--color-user-message-bubble': '#f59e0b14',
        '--color-foreground': '#e8ddd2',
        '--color-foreground-subtle': '#d6c5b399',
        '--color-primary': '#fdf0dd',
        '--color-primary-foreground': '#120d0a',
        '--color-interaction-ask-surface': '#4a2a0880',
        '--color-interaction-ask-foreground': '#fbbf24',
        '--color-interaction-ask-fill': '#f59e0b3d',
        '--color-usage-chart-1': '#f59e0b',
        '--color-usage-chart-2': '#fbbf24',
        '--color-usage-chart-3': '#fcd34d',
        '--color-voice-input-surface': '#3a2407',
        '--color-voice-input-wave': '#fcd34d'
      }
    }
  };

  /* ---- theme state: per-scope presets --------------------------------
   * scopes.dark / scopes.light hold a preset name or 'none' (stock).
   * The host's dark/light root flip (which tracks the OS appearance)
   * re-resolves the active preset — this is the "follow system" behavior:
   * e.g. dark → prism, light → ember switch automatically. */
  var scopes = { dark: 'prism', light: 'prism' };

  function loadScopes() {
    var raw = null;
    try { raw = localStorage.getItem(LS_SCOPES_KEY); } catch (e) {}
    if (raw) {
      try {
        var m = JSON.parse(raw);
        scopes.dark = THEMES[m.dark] ? m.dark : (m.dark === 'none' ? 'none' : 'prism');
        scopes.light = THEMES[m.light] ? m.light : (m.light === 'none' ? 'none' : 'prism');
        return;
      } catch (e) {}
    }
    // migrate v0.2 single-preset choice into both scopes
    var legacy = null;
    try { legacy = localStorage.getItem(LS_THEME_KEY); } catch (e) {}
    if (legacy === 'none') { scopes.dark = 'none'; scopes.light = 'none'; }
    else if (legacy && THEMES[legacy]) { scopes.dark = legacy; scopes.light = legacy; }
  }
  function saveScopes() {
    try { localStorage.setItem(LS_SCOPES_KEY, JSON.stringify(scopes)); } catch (e) {}
    // keep the legacy key roughly in sync so a v0.2-era payload (downgrade)
    // still restores something sensible
    try {
      localStorage.setItem(LS_THEME_KEY, scopes.dark === scopes.light ? scopes.dark : 'prism');
    } catch (e) {}
  }

  function hostIsDark() {
    return document.documentElement.classList.contains('dark');
  }

  function activeScopeName() {
    return (hostIsDark() ? scopes.dark : scopes.light) || 'none';
  }

  /* Re-render the theme <style> from the active scope. name === 'none' or a
   * preset without a map for this scope → app stock (style emptied). */
  function applyTheme(name, opts) {
    if (name && name !== 'none') {
      // explicit set: apply to BOTH scopes (v0.2 "one preset" behavior)
      if (!THEMES[name]) name = 'prism';
      scopes.dark = name;
      scopes.light = name;
      if (!opts || !opts.noSave) saveScopes();
    }
    var style = document.getElementById('zprism-theme-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'zprism-theme-style';
      document.documentElement.appendChild(style);
    }
    var cur = activeScopeName();
    if (cur === 'none') {
      style.textContent = '';
      document.documentElement.removeAttribute('data-zprism-theme');
      return 'none';
    }
    var preset = THEMES[cur];
    var vars = hostIsDark() ? preset.dark : preset.light;
    document.documentElement.setAttribute('data-zprism-theme', cur);
    if (!vars) {
      // this scope has no calibrated map for the preset: leave app stock
      style.textContent = '';
      return cur;
    }
    // scope: dark root keeps high specificity (html.dark[...]); light root
    // ties host's html.theme-zai-light at (0,1,1) and wins by document order
    // (this <style> is appended last).
    var scope = hostIsDark() ? 'html.dark' : 'html';
    var lines = [scope + '[data-zprism-theme="' + cur + '"]{'];
    for (var k in vars) lines.push(k + ':' + vars[k] + ';');
    lines.push('}');
    style.textContent = lines.join('');
    return cur;
  }

  function clearTheme() {
    scopes.dark = 'none';
    scopes.light = 'none';
    saveScopes();
    var style = document.getElementById('zprism-theme-style');
    if (style) style.textContent = '';
    document.documentElement.removeAttribute('data-zprism-theme');
  }

  function setScopeTheme(scopeName, name) {
    if (scopeName !== 'dark' && scopeName !== 'light') return activeScopeName();
    if (name === 'none' || !THEMES[name]) {
      if (name !== 'none') name = 'prism';
    }
    scopes[scopeName] = name;
    saveScopes();
    return applyTheme(null, { noSave: true });
  }

  // follow the host's dark/light flip (system appearance change): the
  // observer re-resolves per-scope presets, so dark→prism / light→ember
  // style pairings switch live
  new MutationObserver(function () { applyTheme(null, { noSave: true }); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  /* ---- HUD ---------------------------------------------------------- */
  var fmt = function (n) {
    if (n == null || isNaN(n)) return '–';
    if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(Math.round(n));
  };
  var until = function (ts) {
    if (!ts) return '';
    var s = Math.max(0, Math.round((ts - Date.now()) / 1000));
    if (s <= 0) return 'now';
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h > 0 ? (h + 'h' + (m ? m + 'm' : '')) : (m > 0 ? m + 'm' : s + 's');
  };
  var bar = function (used, limit) {
    var pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    return '<div class="zp-bar"><div class="zp-fill" style="width:' + pct + '%"></div></div>';
  };

  function themeButtons() {
    var rows = [];
    ['dark', 'light'].forEach(function (sc) {
      rows.push('<div class="zp-scoperow"><span class="zp-scope">' + sc + '</span>');
      var names = ['none'].concat(__zpApi.themes);
      for (var i = 0; i < names.length; i++) {
        var t = names[i];
        rows.push('<button class="zp-th" data-scope="' + sc + '" data-th="' + t + '">' +
          (t === 'none' ? 'stock' : THEMES[t].label.toLowerCase()) + '</button>');
      }
      rows.push('</div>');
    });
    return rows.join('');
  }

  function buildHud() {
    var hud = document.getElementById('zprism-hud');
    if (hud) return hud;
    hud = document.createElement('div');
    hud.id = 'zprism-hud';
    hud.innerHTML =
      '<div class="zp-head" id="zp-head">' +
      '<span class="zp-gem">◆</span> PRISM <span class="zp-dot" id="zp-dot"></span>' +
      '<span class="zp-actions"><span class="zp-btn" id="zp-gear" title="settings">⚙</span>' +
      '<span class="zp-btn zp-toggle" id="zp-toggle" title="collapse">–</span></span></div>' +
      '<div class="zp-body" id="zp-body"><div class="zp-wait">waiting for data…</div></div>' +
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
      '#zprism-hud .zp-age{margin-top:2px;opacity:.45;font-size:10px;text-align:right}' +
      '#zprism-hud .zp-eff{display:flex;justify-content:space-between;align-items:center;gap:8px;' +
      'cursor:pointer;border-top:1px solid rgba(255,255,255,.07);padding-top:4px}' +
      '#zprism-hud .zp-eff:hover .zp-eff-val{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-eff-lab{opacity:.6;font-size:10px;letter-spacing:.08em}' +
      '#zprism-hud .zp-eff-val{font-weight:700}' +
      '#zprism-hud .zp-link{cursor:pointer}' +
      '#zprism-hud .zp-link:hover .zp-lab span:first-child{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-panel{position:absolute;left:8px;top:26px;min-width:150px;padding:6px;' +
      'display:grid;gap:4px;border-radius:8px;font-weight:400;letter-spacing:normal;' +
      'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 24%,transparent);' +
      'box-shadow:0 8px 24px rgba(0,0,0,.5)}' +
      '#zprism-hud .zp-panel .zp-th{all:unset;cursor:pointer;padding:2px 8px;border-radius:5px;' +
      'font:10px/1.6 ui-monospace,Menlo,monospace;letter-spacing:.06em;color:inherit}' +
      '#zprism-hud .zp-panel .zp-th:hover{background:rgba(255,255,255,.08)}' +
      '#zprism-hud .zp-panel .zp-th.cur{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-panel .zp-scoperow{display:flex;gap:2px;align-items:center}' +
      '#zprism-hud .zp-panel .zp-scope{opacity:.5;font-size:9px;letter-spacing:.08em;width:36px;text-transform:uppercase}' +
      '#zprism-hud .zp-panel .zp-fminval{font:10px/1.6 ui-monospace,Menlo,monospace;opacity:.75;' +
      'min-width:44px;text-align:center;font-variant-numeric:tabular-nums}' +
      '#zprism-hud .zp-panel .zp-hide{all:unset;cursor:pointer;padding:2px 8px;border-radius:5px;' +
      'font:10px/1.6 ui-monospace,Menlo,monospace;opacity:.6;color:inherit}' +
      '#zprism-hud .zp-panel .zp-hide:hover{opacity:1;background:rgba(255,255,255,.08)}';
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
      } else {
        hud.classList.toggle('zp-collapsed');
        hud.querySelector('#zp-toggle').textContent = hud.classList.contains('zp-collapsed') ? '+' : '–';
      }
    });

    /* quota rows open the official usage console in the system browser
     * (renderer window.open → host's window-open handler → openExternal) */
    hud.querySelector('#zp-body').addEventListener('click', function (e) {
      if (e.target.closest('.zp-link')) window.__zprism.openUsage();
      if (e.target.closest('#zp-eff')) {
        var api = window.__zprism;
        if (api && api.effort) api.effort.cycle();
      }
    });

    /* settings panel: per-scope theme pickers + hide */
    var panel = hud.querySelector('#zp-panel');
    hud.querySelector('#zp-gear').addEventListener('click', function (e) {
      e.stopPropagation();
      var open = panel.style.display === 'none';
      if (open) {
        panel.innerHTML = themeButtons() +
          '<div class="zp-scoperow"><span class="zp-scope" title="code fold threshold (rendered height)">fold</span>' +
          '<button class="zp-th" id="zp-fmin-dec" title="lower fold threshold">−</button>' +
          '<span class="zp-fminval" id="zp-fmin-val">' + wbFoldMin + 'px</span>' +
          '<button class="zp-th" id="zp-fmin-inc" title="raise fold threshold">+</button></div>' +
          '<button class="zp-hide" id="zp-hidebtn">hide HUD</button>';
        var kids = panel.querySelectorAll('.zp-th');
        for (var i = 0; i < kids.length; i++) {
          var sc = kids[i].getAttribute('data-scope');
          if (scopes[sc] === kids[i].getAttribute('data-th')) kids[i].classList.add('cur');
          kids[i].addEventListener('click', function (ev) {
            var btn = ev.target;
            setScopeTheme(btn.getAttribute('data-scope'), btn.getAttribute('data-th'));
            panel.querySelectorAll('.zp-th').forEach(function (b) { b.classList.remove('cur'); });
            panel.querySelectorAll('.zp-th').forEach(function (b) {
              if (scopes[b.getAttribute('data-scope')] === b.getAttribute('data-th')) b.classList.add('cur');
            });
          });
        }
        panel.querySelector('#zp-hidebtn').addEventListener('click', function () {
          window.__zprism.hide();
        });
        // fold threshold stepper (±60px, clamped by wbSetFoldMin)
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
      }
      panel.style.display = open ? 'grid' : 'none';
      if (open) {
        // anchor toward the side with room (HUD may sit near either edge)
        var pw = panel.offsetWidth || 200;
        var roomRight = window.innerWidth - (hud.offsetLeft + hud.offsetWidth) - pw - 16;
        if (roomRight < 8) { panel.style.left = 'auto'; panel.style.right = '8px'; }
        else { panel.style.left = '8px'; panel.style.right = 'auto'; }
      }
    });
    document.addEventListener('pointerdown', function (e) {
      if (panel.style.display !== 'none' && !hud.contains(e.target)) panel.style.display = 'none';
    }, true);

    /* restore position / hidden state */
    try {
      var pos = JSON.parse(localStorage.getItem(LS_HUD_POS_KEY) || 'null');
      if (pos && isFinite(pos.l) && isFinite(pos.t)) positionHud(pos.l, pos.t);
    } catch (e) {}
    try { if (localStorage.getItem(LS_HUD_HIDDEN_KEY) === '1') hud.style.display = 'none'; } catch (e) {}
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
  }

  function renderBody(d) {
    var body = document.getElementById('zp-body');
    if (!body) return;
    var html = [];
    var rowOpen = '<div class="zp-row zp-link" title="open official usage console">';
    var q = d.quota || {};
    if (q.fiveHour) {
      html.push(rowOpen + '<div class="zp-lab"><span>5H</span><span class="zp-val">' +
        fmt(q.fiveHour.used) + '/' + fmt(q.fiveHour.limit) + '</span></div>' +
        bar(q.fiveHour.used, q.fiveHour.limit) +
        '<div class="zp-sub">reset ' + until(q.fiveHour.resetAt) + '</div></div>');
    }
    if (q.weekly) {
      html.push(rowOpen + '<div class="zp-lab"><span>WEEK</span><span class="zp-val">' +
        fmt(q.weekly.used) + '/' + fmt(q.weekly.limit) + '</span></div>' +
        bar(q.weekly.used, q.weekly.limit) +
        '<div class="zp-sub">reset ' + until(q.weekly.resetAt) + '</div></div>');
    }
    if (q.mcp) {
      html.push(rowOpen + '<div class="zp-lab"><span>MCP DAY</span><span class="zp-val">' +
        fmt(q.mcp.used) + '/' + fmt(q.mcp.limit) + '</span></div>' +
        bar(q.mcp.used, q.mcp.limit) + '</div>');
    }
    var u = d.usage;
    if (u) {
      html.push(rowOpen + '<div class="zp-lab"><span>TODAY</span><span class="zp-val">' +
        'in ' + fmt(u.tokensIn) + ' · out ' + fmt(u.tokensOut) + '</span></div>' +
        '<div class="zp-sub">cache ' + fmt(u.cacheRead) + ' · ' + (u.requests || 0) + ' req</div></div>');
      if (u.models && u.models.length) {
        var tops = u.models.slice(0, 3).map(function (m) {
          return m.model.replace(/^.*\//, '') + ' ×' + m.count;
        }).join(' · ');
        html.push('<div class="zp-sub">' + tops + '</div>');
      }
    }
    html.push('<div class="zp-age" id="zp-age"></div>');
    body.innerHTML = html.length ? html.join('') : '<div class="zp-wait">no data</div>';
    effortRowSync(); // renderBody wipes the body; re-add the effort row now
  }

  /* "sync Ns ago" ticker for the age line */
  setInterval(function () {
    var el = document.getElementById('zp-age');
    if (!el) return;
    var api = window.__zprism;
    if (!api || !api.dataAt) { el.textContent = ''; return; }
    var s = Math.round((Date.now() - api.dataAt) / 1000);
    el.textContent = 'sync ' + (s < 10 ? 'now' : s + 's ago');
  }, 5000);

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
      row.innerHTML = '<span class="zp-eff-lab">EFFORT</span><span class="zp-eff-val"></span>';
    }
    row.title = 'thinking effort · ' + e.model + ' (host-native slider bridge; click to cycle)';
    var val = row.querySelector('.zp-eff-val');
    var txt = effortLast.pending ? '…' : e.label;
    if (val.textContent !== txt) val.textContent = txt;
  }
  setInterval(effortRowSync, 2000);

  /* ---- context vial --------------------------------------------------- */
  /* Small vertical gauge docked next to the composer showing the live
   * conversation's context fill (token snapshot from the daemon's db read).
   * Without a composer (login wall, focused panels) it docks above the HUD
   * instead. Click opens a breakdown popover. CSS only — no canvas/GL. */
  var ctxData = null;

  function ctxPct(d) {
    return d && d.capacity > 0 ? Math.min(100, (d.tokens / d.capacity) * 100) : 0;
  }
  function ctxColor(p) {
    return p > 80 ? '#ef4444' : p > 50 ? '#f59e0b' : '';
  }

  function buildVial() {
    var v = document.getElementById('zprism-vial');
    if (v) return v;
    var style = document.createElement('style');
    style.id = 'zprism-vial-style';
    style.textContent =
      '#zprism-vial{position:fixed;z-index:2147483646;width:8px;height:46px;' +
      'border-radius:5px;cursor:pointer;user-select:none;-webkit-user-select:none;' +
      'background:rgba(127,127,127,.18);border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 40%,transparent);' +
      'overflow:hidden;transition:height .15s ease}' +
      '#zprism-vial:hover{border-color:var(--color-brand,#2dd4bf)}' +
      '#zprism-vial .zp-vfill{position:absolute;left:0;right:0;bottom:0;height:0%;' +
      'background:var(--color-brand,#2dd4bf);border-radius:0 0 4px 4px;transition:height .3s ease}' +
      '#zprism-vial-pop{position:fixed;z-index:2147483647;min-width:190px;padding:8px 9px;' +
      'font:11px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;display:none;gap:4px;' +
      'color:var(--color-foreground,#e5e5e5);background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 24%,transparent);' +
      'border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.5);backdrop-filter:blur(8px)}' +
      '#zprism-vial-pop .zp-v-head{letter-spacing:.09em;font-weight:700;display:flex;gap:6px;align-items:center}' +
      '#zprism-vial-pop .zp-v-head .zp-gem{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-vial-pop .zp-v-big{font-size:14px;font-weight:700;margin:3px 0 1px;font-variant-numeric:tabular-nums}' +
      '#zprism-vial-pop .zp-v-row{display:flex;justify-content:space-between;gap:12px;opacity:.8}' +
      '#zprism-vial-pop .zp-v-row .zp-val{font-variant-numeric:tabular-nums}' +
      '#zprism-vial-pop .zp-v-sub{opacity:.5;font-size:10px;margin-top:2px}' +
      '#zprism-vial-pop .zp-v-link{margin-top:5px;cursor:pointer;color:var(--color-brand,#2dd4bf);font-size:10px}' +
      '#zprism-vial-pop .zp-v-link:hover{text-decoration:underline}';
    document.documentElement.appendChild(style);
    v = document.createElement('div');
    v.id = 'zprism-vial';
    v.title = 'context usage';
    v.innerHTML = '<div class="zp-vfill"></div>';
    var pop = document.createElement('div');
    pop.id = 'zprism-vial-pop';
    document.documentElement.appendChild(v);
    document.documentElement.appendChild(pop);
    v.addEventListener('click', function (e) {
      e.stopPropagation();
      var pop2 = document.getElementById('zprism-vial-pop');
      var show = pop2.style.display !== 'block';
      if (show) {
        renderVialPop();
        pop2.style.display = 'block';
        placeVialPop();
      } else {
        pop2.style.display = 'none';
      }
    });
    document.addEventListener('pointerdown', function (e) {
      var pop2 = document.getElementById('zprism-vial-pop');
      if (pop2 && pop2.style.display === 'block' && !pop2.contains(e.target) && e.target.id !== 'zprism-vial') {
        pop2.style.display = 'none';
      }
    }, true);
    setInterval(placeVial, 700);
    return v;
  }

  function renderVial() {
    if (!ctxData) return;
    var v = buildVial();
    v.style.display = '';
    var pct = ctxPct(ctxData);
    var fill = v.querySelector('.zp-vfill');
    var col = ctxColor(pct);
    fill.style.height = Math.max(1.5, pct) + '%';
    fill.style.background = col || 'var(--color-brand,#2dd4bf)';
    v.title = 'context ' + fmt(ctxData.tokens) + ' / ' + fmt(ctxData.capacity) + ' · ' + pct.toFixed(1) + '%';
  }

  function renderVialPop() {
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop || !ctxData) return;
    var pct = ctxPct(ctxData);
    var col = ctxColor(pct);
    var when = ctxData.at ? new Date(ctxData.at).toLocaleTimeString() : '–';
    pop.innerHTML =
      '<div class="zp-v-head"><span class="zp-gem">◆</span> CONTEXT</div>' +
      '<div class="zp-v-big" style="color:' + (col || 'var(--color-brand,#2dd4bf)') + '">' +
      pct.toFixed(1) + '%</div>' +
      '<div class="zp-v-row"><span>fill</span><span class="zp-val">' + fmt(ctxData.tokens) + ' / ' + fmt(ctxData.capacity) + '</span></div>' +
      '<div class="zp-v-row"><span>input</span><span class="zp-val">' + fmt(ctxData.input) + '</span></div>' +
      '<div class="zp-v-row"><span>output</span><span class="zp-val">' + fmt(ctxData.output) + '</span></div>' +
      '<div class="zp-v-row"><span>cache r/w</span><span class="zp-val">' + fmt(ctxData.cacheRead) + ' / ' + fmt(ctxData.cacheWrite) + '</span></div>' +
      '<div class="zp-v-sub">' + String(ctxData.model || '–').replace(/^.*\//, '') + ' · last turn ' + when + '</div>' +
      '<div class="zp-v-sub">last request estimate · capacity configurable</div>' +
      '<div class="zp-v-link" id="zp-v-usage">official usage console ↗</div>';
    pop.querySelector('#zp-v-usage').addEventListener('click', function () {
      window.__zprism.openUsage();
      pop.style.display = 'none';
    });
  }

  function placeVial() {
    var v = document.getElementById('zprism-vial');
    if (!v || !ctxData) return;
    var h = v.offsetHeight || 46, w = v.offsetWidth || 8;
    var x = null, y = null;
    var comp = document.querySelector('[data-testid="v4-composer"]');
    if (comp) {
      var r = comp.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) { x = r.right + 10; y = r.bottom - h; }
    }
    if (x == null) {
      var hud = document.getElementById('zprism-hud');
      if (hud) {
        var hr = hud.getBoundingClientRect();
        x = hr.left + 8; y = hr.top - h - 8;
      }
    }
    if (x == null) return;
    x = Math.max(4, Math.min(x, window.innerWidth - w - 4));
    y = Math.max(4, Math.min(y, window.innerHeight - h - 4));
    v.style.left = x + 'px';
    v.style.top = y + 'px';
  }

  function placeVialPop() {
    var pop = document.getElementById('zprism-vial-pop');
    var v = document.getElementById('zprism-vial');
    if (!pop || !v) return;
    var vr = v.getBoundingClientRect();
    pop.style.left = '0px';
    pop.style.top = '0px';
    var pw = pop.offsetWidth || 200, ph = pop.offsetHeight || 140;
    var x = vr.left - pw / 2 + vr.width / 2;
    x = Math.max(4, Math.min(x, window.innerWidth - pw - 4));
    var y = vr.top - ph - 10;
    if (y < 4) y = vr.bottom + 10;
    pop.style.left = x + 'px';
    pop.style.top = y + 'px';
  }

  /* ---- workbench: turn registry + code fold/sticky + outline + jumps ---
   * Live-calibrated anchors (2026-11-26):
   *   scroll port  [data-testid="v4-timeline"] (the overflow-y-auto list)
   *   user turn    row [data-testid^="v4-row-"] containing a
   *                [data-v4-user-input-bubble]; numeric data-row-id is stable
   *   code block   fenced code in assistant messages renders inside a
   *                per-row `diffs-container` SHADOW root (open) as a bare
   *                pre[data-file=""] directly under the shadowRoot — no
   *                Streamdown code-block wrapper in the chat surface, no
   *                header bar, and NO .line elements (the component renders
   *                a windowed gutter, so line counts are unknowable → the
   *                fold threshold is rendered HEIGHT). File-diff cards
   *                (data-file="path") have their own collapse UI: skipped.
   *                Styling crosses via adoptedStyleSheets on each shadow
   *                root (shared CSSStyleSheet, marked __zprism for unmount).
   * The timeline is VIRTUALIZED (row ids ran past 60 while only ~23 nodes
   * were mounted) and the host's own turn navigator renders its dots lazily
   * (data-rendered-item-count stayed 0 even with visibility forced), so
   * jumps/outline run on our own registry: a debounced observer records user
   * turns as they pass through the mounted window (scrolling moves the
   * window), and jump-to-unmounted walks the list with scroll hops until the
   * target row mounts, then smooth-scrolls onto it. Known limits: turns
   * skipped before mount are learned only when scrolled through; while the
   * current turn streams the host force-follows the bottom and overrides
   * programmatic scrolls (jumps included) until the stream settles. */
  /* v0.4.2 hardening: the fold threshold is user-adjustable (HUD settings),
   * and fold state is remembered by CONTENT signature — the host rebuilds
   * diffs-container shadow roots while a turn streams (per-node state dies
   * with them), so a fold is re-applied whenever a block with the same code
   * text re-appears. Memory persists in localStorage (survives restarts),
   * FIFO-capped. Blocks with identical content fold as one. */
  var wbFoldMin = 360; // fold threshold, rendered code height in px
  var wbFoldMemo = new Set();
  /* LS is the shared source of truth: same-version payload copies can be
   * co-resident (a test's unmount/boot racing a daemon tick) and each holds
   * its own closure state — reloading both settings on every harvest makes
   * copies converge instead of fighting (one creates the bar, the next
   * removes it). */
  function wbReloadPersisted() {
    try {
      var v = parseInt(localStorage.getItem(LS_WB_FOLDMIN_KEY), 10);
      if (v >= 120 && v <= 2000) wbFoldMin = v;
    } catch (e) {}
    try {
      var arr = JSON.parse(localStorage.getItem(LS_WB_FOLDMEMO_KEY) || '[]');
      wbFoldMemo = new Set(Array.isArray(arr) ? arr.filter(function (s) { return typeof s === 'string'; }) : []);
    } catch (e) {}
  }
  wbReloadPersisted();
  function wbSetFoldMin(px) {
    px = Math.round(Number(px));
    if (!isFinite(px)) return wbFoldMin;
    wbFoldMin = Math.max(120, Math.min(2000, px));
    try { localStorage.setItem(LS_WB_FOLDMIN_KEY, String(wbFoldMin)); } catch (e) {}
    wbScheduleHarvest();
    return wbFoldMin;
  }
  function wbSig(pre) {
    // djb2 over head+tail sample plus full length (cheap, stable across
    // shadow-root rebuilds; streaming partial renders hash differently until
    // the text settles — by design)
    var t = String(pre.textContent || '');
    var s = t.slice(0, 8192) + (t.length > 8192 ? t.slice(-1024) : '');
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return h + ':' + t.length;
  }
  function wbMemoFold(sig, folded) {
    if (folded) { wbFoldMemo.delete(sig); wbFoldMemo.add(sig); } // refresh recency
    else wbFoldMemo.delete(sig);
    var keep = Array.from(wbFoldMemo);
    if (keep.length > 400) keep = keep.slice(keep.length - 400);
    wbFoldMemo = new Set(keep);
    try { localStorage.setItem(LS_WB_FOLDMEMO_KEY, JSON.stringify(keep)); } catch (e) {}
  }

  var wbTurns = new Map(); // data-row-id -> { id, text, nav? }
  var wbConvKey = null;
  var wbLastJumpId = null;
  var wbHarvestTimer = 0;
  var wbBoundTimeline = null;
  var wbShadowSheet = null;
  var wbStats = { folds: 0, jumps: 0, restores: 0 };

  var wbEsc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  function wbConv() { return document.querySelector('[data-testid="conversation"]'); }
  function wbTimeline() { return document.querySelector('[data-testid="v4-timeline"]'); }
  function wbSessionKey() {
    var t = document.querySelector('[data-testid="v4-session-title"]');
    return t ? String(t.textContent || '') : '';
  }

  /* One shared CSSStyleSheet adopted into every diffs-container shadow
   * root. The bar is sticky so it stays reachable while a huge block
   * scrolls past (it doubles as the header the fence never had). */
  function wbEnsureSheet() {
    if (wbShadowSheet) return wbShadowSheet;
    try {
      wbShadowSheet = new CSSStyleSheet();
      wbShadowSheet.replaceSync(
        '.zp-wbar{position:sticky;top:0;z-index:6;display:block;width:max-content;max-width:100%;' +
        'padding:3px 9px;border-radius:6px;border:1px solid rgba(127,127,127,.25);cursor:pointer;' +
        'font:10px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.05em;color:#9ca3af;}' +
        '.zp-wbar:hover{color:#2dd4bf;border-color:#2dd4bf66}' +
        'pre.zp-wfold{max-height:176px !important;overflow:hidden !important;' +
        '-webkit-mask-image:linear-gradient(#000 55%,transparent);mask-image:linear-gradient(#000 55%,transparent)}'
      );
      wbShadowSheet.__zprism = 1; // unmount identification
    } catch (e) { wbShadowSheet = null; }
    return wbShadowSheet;
  }

  function wbSyncCodeBlocks(conv) {
    var hosts = conv.querySelectorAll('diffs-container');
    for (var i = 0; i < hosts.length; i++) {
      var sr = hosts[i].shadowRoot;
      if (!sr) continue;
      var pre = sr.querySelector('pre[data-file=""]');
      if (!pre) continue;
      var sheet = wbEnsureSheet();
      if (sheet && sr.adoptedStyleSheets.indexOf(sheet) < 0) {
        try { sr.adoptedStyleSheets = sr.adoptedStyleSheets.concat(sheet); } catch (e) { continue; }
      }
      var bar = sr.querySelector('[data-zprism-owned].zp-wbar');
      /* Tallness must be FOLD-AGNOSTIC: a folded block clamps at 176px, so
       * rect height alone reads "short" and the next harvest would strip the
       * bar AND the user's fold — then the pass after that re-folds it
       * (oscillation; this is also what silently ate user folds in v0.4.1).
       * scrollHeight sees through the overflow:hidden clamp. */
      var h = Math.max(pre.scrollHeight, Math.round(pre.getBoundingClientRect().height));
      if (h < wbFoldMin) {
        if (bar) bar.remove();
        pre.classList.remove('zp-wfold');
        continue;
      }
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'zp-wbar';
        bar.setAttribute('data-zprism-owned', '1');
        bar.title = 'zprism: fold/expand this block';
        bar.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          var b = ev.currentTarget, p = b.nextSibling;
          if (!p || !p.isConnected || p.tagName !== 'PRE') return;
          var folded = p.classList.toggle('zp-wfold');
          b.textContent = folded ? '▴ expand' : '▾ fold';
          wbMemoFold(wbSig(p), folded); // remember by content, not by node
          if (folded) wbStats.folds++;
        });
        pre.insertAdjacentElement('beforebegin', bar); // pre sits directly under the shadowRoot
      }
      // rebuilt shadow root (streaming re-render / fresh mount): re-apply the
      // user's remembered fold before the label below syncs to it
      var sig = wbSig(pre);
      if (wbFoldMemo.has(sig) && !pre.classList.contains('zp-wfold')) {
        pre.classList.add('zp-wfold');
        wbStats.restores++;
      }
      var want = pre.classList.contains('zp-wfold') ? '▴ expand' : '▾ fold';
      if (bar.textContent !== want) bar.textContent = want;
      // blend the bar into the code surface; resampled on theme flips via
      // the root-class observer → harvest → here
      var bg = getComputedStyle(pre).backgroundColor;
      if (bg && bar.style.backgroundColor !== bg) bar.style.backgroundColor = bg;
    }
  }

  /* Host's turn navigator renders its dots lazily — often zero labeled nodes
   * (and sometimes no navigator at all in this view), so this is strictly
   * opportunistic: when ANY navigator on the page carries labeled items AND
   * the count matches the registry, labels map by index (dots are in
   * conversation order, registry sorts by row id) and become fallback copy
   * for outline entries. Otherwise stale nav text is dropped. */
  function wbNavLabels() {
    var navs = document.querySelectorAll('[data-testid="v4-turn-navigator"]');
    for (var i = 0; i < navs.length; i++) {
      var labeled = navs[i].querySelectorAll('[aria-label]');
      if (!labeled.length) continue;
      var arr = [];
      for (var j = 0; j < labeled.length; j++) {
        arr.push(String(labeled[j].getAttribute('aria-label') || '')
          .replace(/^(jump to|go to|跳转到|前往)\s*[:：]?\s*/i, ''));
      }
      return arr;
    }
    return null;
  }

  function wbHarvest() {
    wbHarvestTimer = 0;
    // stale-payload sentinel: after a hot upgrade the old copy's document
    // observers/intervals keep firing — stay inert unless we own the API
    var api = window.__zprism;
    if (!api || api.version !== PRISM_VERSION) return;
    wbReloadPersisted(); // converge with sibling copies + other tabs of state
    var conv = wbConv();
    if (!conv) return;
    var key = wbSessionKey();
    if (key !== wbConvKey) { wbConvKey = key; wbTurns.clear(); wbLastJumpId = null; }
    var rows = conv.querySelectorAll('[data-testid^="v4-row-"][data-row-id]');
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r.querySelector('[data-v4-user-input-bubble]')) continue;
      var id = parseInt(r.getAttribute('data-row-id'), 10);
      if (isNaN(id) || wbTurns.has(id)) continue;
      // snippet from the bubble only — the row carries toolbar buttons whose
      // labels (copy/edit…) would pollute the outline text
      var bubble = r.querySelector('[data-v4-user-input-bubble]');
      wbTurns.set(id, { id: id, text: String((bubble || r).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90) });
    }
    var nav = wbNavLabels();
    if (nav && nav.length === wbTurns.size) {
      var list = wbTurnList();
      for (var k = 0; k < list.length; k++) list[k].nav = nav[k] || null;
    } else {
      wbTurns.forEach(function (t) { delete t.nav; });
    }
    wbBindTimeline();
    wbSyncCodeBlocks(conv);
    var trig = document.getElementById('zprism-wb-trigger');
    if (trig) trig.style.display = wbTurns.size ? '' : 'none';
  }
  function wbScheduleHarvest() {
    if (wbHarvestTimer) return;
    wbHarvestTimer = setTimeout(wbHarvest, 200);
  }
  function wbBindTimeline() {
    var tl = wbTimeline();
    if (!tl || tl === wbBoundTimeline) return;
    if (wbBoundTimeline) wbBoundTimeline.removeEventListener('scroll', wbScheduleHarvest);
    tl.addEventListener('scroll', wbScheduleHarvest, { passive: true });
    wbBoundTimeline = tl;
  }

  function wbTurnList() {
    var arr = [];
    wbTurns.forEach(function (t) { arr.push(t); });
    arr.sort(function (a, b) { return a.id - b.id; });
    return arr;
  }
  function wbMountedEl(t) { return document.querySelector('[data-row-id="' + t.id + '"]'); }

  function wbCurrentIdx(turns) {
    var tl = wbTimeline();
    if (!tl) return -1;
    var vr = tl.getBoundingClientRect();
    var mid = vr.top + Math.min(vr.height * 0.35, 260);
    var idx = -1, nearest = -1, nd = Infinity;
    for (var i = 0; i < turns.length; i++) {
      var el = wbMountedEl(turns[i]);
      if (!el) continue;
      var top = el.getBoundingClientRect().top;
      if (top <= mid + 8) idx = i;
      var d = Math.abs(top - vr.top);
      if (d < nd) { nd = d; nearest = i; }
    }
    if (idx < 0) idx = nearest; // view sits inside a virtualized gap
    if (idx < 0 && wbLastJumpId != null) {
      for (var j = 0; j < turns.length; j++) if (turns[j].id === wbLastJumpId) idx = j;
    }
    return idx;
  }

  function wbScrollSearch(t, dir) {
    var tl = wbTimeline();
    if (!tl) return null;
    var hops = 0;
    var step = function () {
      if (wbHarvestTimer) { clearTimeout(wbHarvestTimer); wbHarvestTimer = 0; wbHarvest(); }
      var el = wbMountedEl(t);
      if (el) return el;
      if (++hops > 40 || !tl.isConnected) return null;
      tl.scrollTop += (dir >= 0 ? 1 : -1) * Math.round(tl.clientHeight * 0.75);
      setTimeout(step, 60);
      return null;
    };
    return step();
  }

  function wbScrollToEl(el) {
    var tl = wbTimeline();
    if (!tl) { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    var tr = el.getBoundingClientRect(), vr = tl.getBoundingClientRect();
    tl.scrollTo({ top: Math.max(0, tl.scrollTop + tr.top - vr.top - 14), behavior: 'smooth' });
  }

  function wbPulse(el) {
    var bubble = el.querySelector('[data-v4-user-input-bubble]') || el;
    bubble.setAttribute('data-zprism-pulse', '1');
    setTimeout(function () { bubble.removeAttribute('data-zprism-pulse'); }, 950);
  }

  function wbJumpCore(t, dir) {
    var el = wbMountedEl(t) || wbScrollSearch(t, dir);
    if (!el) return false;
    wbLastJumpId = t.id;
    wbScrollToEl(el);
    wbPulse(el);
    wbStats.jumps++;
    return true;
  }

  function wbJump(delta) {
    var turns = wbTurnList();
    if (!turns.length) return false;
    var idx = wbCurrentIdx(turns);
    if (idx < 0) idx = delta > 0 ? -1 : 0;
    var ti = Math.min(turns.length - 1, Math.max(0, idx + delta));
    return wbJumpCore(turns[ti], delta);
  }
  function wbJumpTo(id) {
    var turns = wbTurnList();
    for (var i = 0; i < turns.length; i++) if (turns[i].id === id) return wbJumpCore(turns[i], 1);
    return false;
  }

  function wbCloseOutline() {
    var pop = document.getElementById('zprism-wb-outline');
    if (pop) pop.style.display = 'none';
  }

  function wbRenderList() {
    var pop = document.getElementById('zprism-wb-outline');
    if (!pop) return;
    var input = pop.querySelector('#zp-w-filter');
    var filter = input ? String(input.value || '').trim().toLowerCase() : '';
    var turns = wbTurnList();
    var cur = wbCurrentIdx(turns);
    var count = pop.querySelector('#zp-w-count');
    if (count) count.textContent = '· ' + turns.length + ' turns';
    var html = [];
    for (var i = 0; i < turns.length; i++) {
      var t = turns[i];
      var txt = t.text || t.nav || '(prompt)';
      if (filter && txt.toLowerCase().indexOf(filter) < 0) continue;
      // tooltip prefers whichever copy is richer (navigator label vs bubble)
      var tip = (t.text || '').length >= (t.nav || '').length ? (t.text || t.nav) : t.nav;
      html.push('<div class="zp-w-item' + (i === cur ? ' cur' : '') + '" data-id="' + t.id + '"' +
        (tip ? ' title="' + wbEsc(tip) + '"' : '') + '>' +
        '<span class="zp-w-n">' + (i + 1) + '</span><span class="zp-w-t">' + wbEsc(txt) + '</span></div>');
    }
    var list = pop.querySelector('#zp-w-list');
    if (list) list.innerHTML = html.length ? html.join('') : '<div class="zp-w-empty">no matching turns</div>';
  }

  function wbPlaceOutline() {
    var pop = document.getElementById('zprism-wb-outline');
    var trig = document.getElementById('zprism-wb-trigger');
    if (!pop || !trig) return;
    var tr = trig.getBoundingClientRect();
    var pw = pop.offsetWidth || 300, ph = pop.offsetHeight || 320;
    var x = tr.right + 10;
    if (x + pw > window.innerWidth - 8) x = Math.max(8, tr.left - pw - 10);
    var y = Math.min(Math.max(8, tr.top - 20), window.innerHeight - ph - 8);
    pop.style.left = x + 'px';
    pop.style.top = y + 'px';
  }

  function wbPlaceTrigger() {
    var api = window.__zprism;
    if (!api || api.version !== PRISM_VERSION) return; // stale-payload sentinel
    var trig = document.getElementById('zprism-wb-trigger');
    var tl = wbTimeline();
    if (!trig) return;
    if (!tl || trig.style.display === 'none') return;
    var vr = tl.getBoundingClientRect();
    trig.style.left = Math.max(4, Math.round(vr.left + 6)) + 'px';
    trig.style.top = Math.max(4, Math.round(vr.top + vr.height / 2 - 15)) + 'px';
    var pop = document.getElementById('zprism-wb-outline');
    if (pop && pop.style.display === 'block') wbPlaceOutline();
  }

  function buildWorkbench() {
    if (document.getElementById('zprism-wb-outline')) return;
    var style = document.createElement('style');
    style.id = 'zprism-wb-style';
    style.textContent =
      '[data-zprism] #zprism-wb-trigger{position:fixed;z-index:2147483645;width:22px;height:30px;' +
      'display:flex;align-items:center;justify-content:center;border-radius:8px;cursor:pointer;' +
      'font:12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--color-foreground-subtle,#888);' +
      'background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 82%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 22%,transparent);' +
      'backdrop-filter:blur(6px);user-select:none;-webkit-user-select:none}' +
      '[data-zprism] #zprism-wb-trigger:hover{color:var(--color-brand,#2dd4bf);' +
      'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent)}' +
      '#zprism-wb-outline{position:fixed;z-index:2147483646;display:none;width:300px;max-width:70vw;' +
      'font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--color-foreground,#e5e5e5);' +
      'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 24%,transparent);' +
      'border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.5);backdrop-filter:blur(8px);overflow:hidden}' +
      '#zprism-wb-outline .zp-w-head{padding:7px 10px 5px;letter-spacing:.09em;font-weight:700;display:flex;gap:6px;align-items:center}' +
      '#zprism-wb-outline .zp-w-head .zp-gem{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-wb-outline .zp-w-count{opacity:.5;font-weight:400;letter-spacing:normal;margin-left:auto}' +
      '#zprism-wb-outline .zp-w-searchrow{padding:0 8px 6px}' +
      '#zprism-wb-outline input{all:unset;display:block;width:100%;box-sizing:border-box;padding:4px 8px;' +
      'border-radius:6px;border:1px solid rgba(127,127,127,.25);font:inherit;color:inherit;background:rgba(127,127,127,.08)}' +
      '#zprism-wb-outline input:focus{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent)}' +
      '#zprism-wb-outline .zp-w-list{max-height:46vh;overflow-y:auto;padding:2px 6px 6px;display:grid;gap:2px}' +
      '#zprism-wb-outline .zp-w-item{display:flex;gap:8px;padding:5px 7px;border-radius:6px;cursor:pointer;align-items:baseline}' +
      '#zprism-wb-outline .zp-w-item:hover{background:rgba(127,127,127,.12)}' +
      '#zprism-wb-outline .zp-w-item.cur{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 14%,transparent)}' +
      '#zprism-wb-outline .zp-w-n{opacity:.5;font-size:10px;min-width:20px;text-align:right;font-variant-numeric:tabular-nums}' +
      '#zprism-wb-outline .zp-w-t{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '#zprism-wb-outline .zp-w-empty{opacity:.5;padding:8px 10px}' +
      '#zprism-wb-outline .zp-w-foot{padding:5px 10px;border-top:1px solid rgba(127,127,127,.15);opacity:.45;font-size:10px}' +
      '[data-zprism] [data-zprism-pulse]{animation:zprism-pulse .9s ease-out 1}' +
      '@keyframes zprism-pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--color-brand,#2dd4bf) 55%,transparent)}' +
      '70%{box-shadow:0 0 0 12px transparent}100%{box-shadow:0 0 0 0 transparent}}';
    document.documentElement.appendChild(style);

    var trig = document.createElement('div');
    trig.id = 'zprism-wb-trigger';
    trig.textContent = '☰';
    trig.title = 'conversation outline';
    trig.style.display = 'none';
    document.documentElement.appendChild(trig);

    var pop = document.createElement('div');
    pop.id = 'zprism-wb-outline';
    pop.innerHTML =
      '<div class="zp-w-head"><span class="zp-gem">◆</span> OUTLINE <span class="zp-w-count" id="zp-w-count"></span></div>' +
      '<div class="zp-w-searchrow"><input id="zp-w-filter" type="text" placeholder="filter prompts…" spellcheck="false"></div>' +
      '<div class="zp-w-list" id="zp-w-list"></div>' +
      '<div class="zp-w-foot">click jump · alt+↑↓ prev/next turn</div>';
    document.documentElement.appendChild(pop);

    trig.addEventListener('click', function (e) {
      e.stopPropagation();
      var show = pop.style.display !== 'block';
      if (show) { wbRenderList(); pop.style.display = 'block'; wbPlaceOutline(); }
      else pop.style.display = 'none';
    });
    document.addEventListener('pointerdown', function (e) {
      var api = window.__zprism;
      if (!api || api.version !== PRISM_VERSION) return; // stale-payload sentinel
      if (pop.style.display === 'block' && !pop.contains(e.target) && e.target !== trig) pop.style.display = 'none';
    }, true);
    pop.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'zp-w-filter') wbRenderList();
    });
    pop.querySelector('#zp-w-list').addEventListener('click', function (e) {
      var item = e.target.closest('.zp-w-item');
      if (!item) return;
      if (wbJumpTo(parseInt(item.getAttribute('data-id'), 10))) pop.style.display = 'none';
    });

    /* Alt+↑/↓ jumps between user turns; capture beats the host's own
     * keymap. Editable targets (composer, filter input) are left alone.
     * Both document-level handlers carry the stale-payload sentinel so a
     * hot upgrade never double-binds behavior. */
    document.addEventListener('keydown', function (e) {
      var api = window.__zprism;
      if (!api || api.version !== PRISM_VERSION) return;
      if (e.key === 'Escape') { if (pop.style.display === 'block') { e.stopPropagation(); wbCloseOutline(); } return; }
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      var t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(String(t.tagName)))) return;
      if (wbJump(e.key === 'ArrowUp' ? -1 : 1)) { e.preventDefault(); e.stopPropagation(); }
    }, true);

    new MutationObserver(wbScheduleHarvest).observe(document.body, { childList: true, subtree: true });
    // root class flips (dark/light) change sticky/fold surfaces → resample
    new MutationObserver(wbScheduleHarvest).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', wbScheduleHarvest);
    setInterval(wbPlaceTrigger, 900);
    setTimeout(wbHarvest, 400);
  }

  /* ---- public API ---------------------------------------------------- */
  var __zpApi = {
    version: PRISM_VERSION,
    data: null,
    dataAt: 0,
    themes: Object.keys(THEMES),
    touch: function () { /* re-eval on same doc: theme + HUD survive */ },
    setData: function (d) {
      this.data = d;
      this.dataAt = Date.now();
      renderBody(d);
      if (d && d.ctx) this.setContext(d.ctx);
      var dot = document.getElementById('zp-dot');
      if (dot) dot.classList.add('on');
    },
    setTheme: function (name) { return applyTheme(name); },
    getTheme: function () { return activeScopeName(); },
    getScopes: function () { return { dark: scopes.dark, light: scopes.light }; },
    setScopeTheme: function (scope, name) { return setScopeTheme(scope, name); },
    cycleTheme: function () {
      var cur = scopes.dark === 'none' ? null : scopes.dark;
      var i = cur ? this.themes.indexOf(cur) : -1;
      var next = this.themes[(i + 1) % this.themes.length];
      return this.setTheme(next);
    },
    setContext: function (ctx) {
      ctxData = ctx;
      if (ctx) renderVial();
      else {
        var v = document.getElementById('zprism-vial');
        if (v) v.style.display = 'none';
        var pop = document.getElementById('zprism-vial-pop');
        if (pop) pop.style.display = 'none';
      }
    },
    getContext: function () { return ctxData; },
    effort: {
      levels: EFF_LEVELS.slice(),
      get: function () { return effortRead(); }, // {model, level, label} | null (sync)
      /* set/cycle run async page-side (panel open → setter → verify → close);
       * CDP can't await promises — poll `last` until seq advances and
       * pending flips false, then read the trigger aria as the truth */
      set: function (v) { return effortSet(v); },
      cycle: function () { return effortCycle(); },
      last: effortLast // {seq, pending, ok, level, label, error}
    },
    wb: {
      stats: wbStats,
      turns: function () {
        return wbTurnList().map(function (t) { return { id: t.id, text: t.text, nav: t.nav || null }; });
      },
      jump: function (delta) { return wbJump(delta); },
      jumpTo: function (id) { return wbJumpTo(id); },
      foldMin: function () { return wbFoldMin; },
      setFoldMin: function (px) { return wbSetFoldMin(px); },
      sync: function () { wbHarvest(); return wbTurns.size; },
      outline: function (open) {
        var pop = document.getElementById('zprism-wb-outline');
        if (!pop) return 'missing';
        var show = open == null ? pop.style.display !== 'block' : !!open;
        if (show) { wbRenderList(); pop.style.display = 'block'; wbPlaceOutline(); }
        else pop.style.display = 'none';
        return show ? 'open' : 'closed';
      }
    },
    openUsage: function () {
      try { window.open(USAGE_URL, '_blank'); } catch (e) {}
      return USAGE_URL;
    },
    hide: function () {
      var hud = document.getElementById('zprism-hud');
      if (hud) hud.style.display = 'none';
      try { localStorage.setItem(LS_HUD_HIDDEN_KEY, '1'); } catch (e) {}
    },
    show: function () {
      var hud = document.getElementById('zprism-hud');
      if (hud) hud.style.display = '';
      try { localStorage.removeItem(LS_HUD_HIDDEN_KEY); } catch (e) {}
    }
  };
  window.__zprism = __zpApi;

  /* ---- mount --------------------------------------------------------- */
  buildHud();
  buildWorkbench();
  loadScopes();
  if (scopes.dark === 'none' && scopes.light === 'none') clearTheme(); // stock picked; keep across boots
  else applyTheme(null, { noSave: true });
  document.documentElement.setAttribute('data-zprism', 'on');
})();
