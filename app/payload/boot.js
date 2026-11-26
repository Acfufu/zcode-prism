/* ZCode Prism payload — injected via CDP into the app renderer.
 * Idempotent: safe to evaluate repeatedly and on every new document.
 * Mounts: theme engine (CSS custom-property presets, chosen per light/dark
 * scope so a system appearance switch flips between presets), quota/usage
 * HUD (draggable, rows link to the official usage console, settings panel),
 * a context "vial" gauge docked next to the composer, an effort row that
 * bridges the host's native thought-effort slider (read from the model
 * trigger's aria, set via the React-controlled range input), the omni
 * activation layer (bare URL/path highlighting via the CSS Custom Highlight
 * API + right-click actions + floating workbench panel fed by the daemon's
 * local streaming gateway), thought subtitles (live translated captions for
 * the host's streaming-only reasoning ticker, engines run daemon-side via
 * the gateway's POST /api/translate), and the window.__zprism control API.
 * No external deps.
 */
;(function () {
  if (window.__zprism) { window.__zprism.touch(); return; }

  var PRISM_VERSION = '0.6.3';
  /* generation counter: every full boot increments it; listeners capture
   * their generation and go inert when a newer boot exists. Version sentinels
   * only separate releases — two same-version closures (daemon tick racing a
   * manual/test boot) would otherwise BOTH stay live and double-act. */
  var ZP_GEN = (parseInt(window.__zpGen || '0', 10) || 0) + 1;
  window.__zpGen = ZP_GEN;
  function zpStale() {
    return window.__zpGen !== ZP_GEN;
  }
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
          '<div class="zp-scoperow"><span class="zp-scope" title="thinking subtitles: bilingual / immersive / off">字幕</span>' +
          '<button class="zp-th" id="zp-th-mode" title="thinking subtitles: click to cycle 双语 → 沉浸 → 关"></button></div>' +
          '<div class="zp-scoperow"><span class="zp-scope" title="subtitle engine: MT (free) / GLM (plan quota)">引擎</span>' +
          '<button class="zp-th" id="zp-th-eng" title="translation engine: MT = free machine translation, GLM = coding-plan model"></button></div>' +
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
        // thought subtitles: mode/engine cyclers (persist via LS)
        thSettingsSync();
        panel.querySelector('#zp-th-mode').addEventListener('click', function () {
          thCycleMode(); thSettingsSync();
        });
        panel.querySelector('#zp-th-eng').addEventListener('click', function () {
          thCycleEngine(); thSettingsSync();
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

  /* ---- omni (v0.5) ----------------------------------------------------- *
   * Local-file/URL activation + right-click actions + workbench panel.
   * Zero DOM mutation in chat text: bare URLs and file paths are lit up with
   * the CSS Custom Highlight API (Range → Highlight registry), so React's
   * text nodes are never split. Left-click opens the gateway's workbench in
   * an in-app floating panel (iframe → 127.0.0.1 streaming gateway run by
   * the daemon); the daemon's meta (baseUrl+token) arrives via setData.
   * Everything else lives in the context menu — no hover bars. */
  var LS_OMNI_TARGET_KEY = '__zprism-omni-linktarget'; // 'panel' | 'external'
  var LS_OMNI_PANEL_KEY = '__zprism-omni-panel';       // { l, t, w, h }
  var LS_OMNI_META_KEY = '__zprism-omni-meta';         // cached gateway meta
  var OMNI_CONV_SEL = '[data-testid="conversation"]';
  var OMNI_EXCLUDE_SEL =
    'pre, code, a[href], button, svg, script, style, noscript, textarea, input, select, ' +
    '[contenteditable="true"], #zprism-hud, #zprism-vial, #zprism-vial-pop, ' +
    '#zprism-omni-panel, #zprism-omni-menu, [data-zprism-owned]';
  var OMNI_URL_RE = /https?:\/\/[^\s<>"'`\]]+/g;
  var OMNI_LOCALHOST_RE = /localhost:[0-9]{2,5}(?:\/[^\s<>"'`\]]*)?/g;
  var OMNI_ABS_PATH_RE = /(?:~\/|\.{1,2}\/|\/)(?:[\w.@+\-]+\/)*[\w.@+\-]+\.[A-Za-z0-9]{1,8}/g;
  var OMNI_REL_PATH_RE = /(?<![\w@:/.-])(?:[\w@+\-]+\/)+[\w@+\-]*\.[A-Za-z0-9]{1,8}/g;
  var OMNI_LINE_SUFFIX_RE = /^(#L(\d+)(?:-L?(\d+))?|:(\d+)(?:(?::(\d+))|-(\d+))?)/;
  var OMNI_TRAILING_PUNCT_RE = /[.,;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u3001\uff09\u3011\u300b"')\]]+$/;
  var OMNI_QUICK_RE = /https?:\/\/|localhost:[0-9]|~\/|\.\.?\//;

  var omniCfg = { enabled: true, linkTarget: 'panel' };
  var omni = { _hlUrl: null, _hlPath: null }; // Highlight registry refs
  var omniMeta = null;          // { baseUrl, token } from daemon push
  var panelBroken = false;      // iframe route failed once → degrade to external
  var panelAlive = false;
  var panelWatch = 0;
  var omniTracked = [];         // { node, start, end, type, raw, path, url, lineStart, lineEnd }
  var omniCounts = { urls: 0, paths: 0 };
  var omniScanTimer = 0;
  var omniHoverAt = 0;

  try { omniCfg.linkTarget = localStorage.getItem(LS_OMNI_TARGET_KEY) === 'external' ? 'external' : 'panel'; } catch (e) {}
  try {
    var omniMetaCache = JSON.parse(localStorage.getItem(LS_OMNI_META_KEY) || 'null');
    if (omniMetaCache && omniMetaCache.baseUrl && omniMetaCache.token) omniMeta = omniMetaCache;
  } catch (e) {}

  function omniStyleText() {
    var brand = 'var(--color-brand, #2dd4bf)';
    return '::highlight(zp-omni-url){color:' + brand + ';text-decoration:underline}' +
      '::highlight(zp-omni-path){color:' + brand + ';background-color:color-mix(in srgb,' + brand + ' 12%,transparent);text-decoration:underline dotted}' +
      'html[data-zp-omni-hover]{cursor:pointer}' +
      '#zprism-omni-toast{position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:2147483000;' +
      'background:var(--color-toast,var(--color-panel,#18231d));color:var(--color-foreground,#d7e2dc);' +
      'border:1px solid var(--color-border,#2b3b32);border-radius:8px;padding:7px 14px;font-size:12px;' +
      'opacity:0;pointer-events:none;transition:opacity .18s;box-shadow:0 4px 18px #0007}' +
      '#zprism-omni-toast.show{opacity:1}' +
      '#zprism-omni-menu{position:fixed;z-index:2147483001;min-width:196px;background:var(--color-menu,#18231d);' +
      'color:var(--color-foreground,#d7e2dc);border:1px solid var(--color-border,#2b3b32);border-radius:9px;' +
      'padding:4px;font-size:12px;box-shadow:0 8px 28px #000a}' +
      '#zprism-omni-menu .zp-omni-item{display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:6px;cursor:pointer;white-space:nowrap}' +
      '#zprism-omni-menu .zp-omni-item:hover{background:var(--color-menu-hover,var(--color-selected,#2dd4bf1f))}' +
      '#zprism-omni-menu .zp-omni-item .zp-omni-ico{width:16px;text-align:center;opacity:.75}' +
      '#zprism-omni-menu .zp-omni-sep{height:1px;margin:4px 6px;background:var(--color-border,#2b3b32);opacity:.6}' +
      '#zprism-omni-panel{position:fixed;z-index:2147482999;display:none;flex-direction:column;' +
      'background:var(--color-panel,#101713);border:1px solid var(--color-border,#2b3b32);border-radius:12px;' +
      'overflow:hidden;box-shadow:0 12px 44px #000c}' +
      '#zp-omni-phead{display:flex;align-items:center;gap:8px;padding:6px 8px 6px 12px;cursor:move;flex:none;' +
      'background:var(--color-header,var(--color-panel,#0a100d));border-bottom:1px solid var(--color-border,#2b3b32)}' +
      '#zp-omni-ptitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;' +
      'font-family:ui-monospace,Menlo,monospace;color:var(--color-foreground-subtle,#7f948a)}' +
      '#zp-omni-phead button{background:none;border:0;color:inherit;font-size:13px;cursor:pointer;padding:2px 6px;border-radius:5px}' +
      '#zp-omni-phead button:hover{background:var(--color-selected,#2dd4bf1f)}' +
      '#zp-omni-frame{flex:1;min-height:0;border:0;background:var(--color-background,#101713);width:100%}' +
      '#zp-omni-presize{position:absolute;right:0;bottom:0;width:14px;height:14px;cursor:nwse-resize}';
  }

  function omniToast(msg) {
    var t = document.getElementById('zprism-omni-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'zprism-omni-toast';
      t.setAttribute('data-zprism-owned', '1');
      document.documentElement.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(omniToast._h);
    omniToast._h = setTimeout(function () { t.classList.remove('show'); }, 1800);
  }

  /* system-browser open with a short per-URL LS-stamped dedupe window:
   * same-version sibling closures (fact 13) each run their own watchdog/
   * click path and must not double-open the SAME url, while rapid distinct
   * opens stay independent */
  function omniExternalOpen(url) {
    var key = '__zprism-omni-open:' + url;
    try {
      var now = Date.now();
      var last = parseInt(localStorage.getItem(key) || '0', 10);
      if (now - last < 400) return false;
      localStorage.setItem(key, String(now));
    } catch (e) {}
    window.open(url, '_blank');
    return true;
  }

  function omniCopy(text, okMsg) {
    var done = function () { omniToast(okMsg || '已复制'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { omniCopyFallback(text, done); });
    } else omniCopyFallback(text, done);
  }
  function omniCopyFallback(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.documentElement.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { omniToast('复制失败'); }
    ta.remove();
  }

  /* peel trailing punctuation (only when followed by whitespace/end, so a
   * path that genuinely ends in a dot keeps it) and split line suffixes */
  function omniPeelToken(raw, text, matchEnd) {
    var end = raw.length;
    while (end > 0 && OMNI_TRAILING_PUNCT_RE.test(raw.charAt(end - 1))) {
      var after = text.charAt(matchEnd - (raw.length - end) + end); // char right after the cut
      if (after && !/\s/.test(after)) break;
      end--;
    }
    var token = raw.slice(0, end);
    var consumed = end;
    var lineStart = null, lineEnd = null;
    var rest = text.slice(matchEnd - (raw.length - end));
    var m = OMNI_LINE_SUFFIX_RE.exec(rest);
    if (m && token && /\.[A-Za-z0-9]{1,8}$/.test(token)) {
      lineStart = parseInt(m[2] || m[4], 10) || null;
      lineEnd = parseInt(m[3] || m[5] || m[6], 10) || null;
      consumed = end + m[1].length;
    }
    return { token: token, consumed: consumed, lineStart: lineStart, lineEnd: lineEnd };
  }

  function omniEnsureHighlights() {
    if (!window.CSS || typeof window.Highlight !== 'function' || !window.CSS.highlights) return false;
    if (!omni._hlUrl) {
      omni._hlUrl = new Highlight();
      omni._hlPath = new Highlight();
      try {
        CSS.highlights.set('zp-omni-url', omni._hlUrl);
        CSS.highlights.set('zp-omni-path', omni._hlPath);
      } catch (e) { return false; }
    }
    return true;
  }

  function omniResetHighlights() {
    omniTracked = [];
    omniCounts = { urls: 0, paths: 0 };
    try { if (omni._hlUrl) omni._hlUrl.clear(); if (omni._hlPath) omni._hlPath.clear(); } catch (e) {}
  }

  function omniScan() {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    if (!omniCfg.enabled || !omniEnsureHighlights()) { omniResetHighlights(); return; }
    var conv = document.querySelector(OMNI_CONV_SEL);
    if (!conv) return;
    /* atomic scan: build into locals, swap in only on success — a mid-walk
     * exception (streaming re-renders detach nodes under the walker) keeps
     * the previous token set alive instead of flapping to empty */
    var fresh = [];
    var freshCounts = { urls: 0, paths: 0 };
    var ranges = [];
    try {
      var walker = document.createTreeWalker(conv, NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          var el = n.parentElement;
          if (!el || !n.nodeValue || n.nodeValue.length < 4) return NodeFilter.FILTER_REJECT;
          if (el.closest(OMNI_EXCLUDE_SEL)) return NodeFilter.FILTER_REJECT;
          var v = n.nodeValue;
          if (!OMNI_QUICK_RE.test(v) && !/[\w@+\-]\.[A-Za-z0-9]{1,8}\//.test(v) && !/\/[\w.@+\-]+\.[A-Za-z0-9]{1,8}/.test(v)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      var node;
      while ((node = walker.nextNode())) {
        var v = node.nodeValue;
        var marks = []; // [start, end, type, raw]
        var collect = function (re, type) {
          re.lastIndex = 0;
          var m;
          while ((m = re.exec(v))) {
            if (!m[0]) { re.lastIndex++; continue; }
            marks.push([m.index, m.index + m[0].length, type, m[0]]);
            if (type === 'url') break; // one URL match consumes the run; regex is global but single-alternative
          }
        };
        collect(OMNI_URL_RE, 'url');
        collect(OMNI_LOCALHOST_RE, 'url');
        collect(OMNI_ABS_PATH_RE, 'path');
        collect(OMNI_REL_PATH_RE, 'path');
        // drop overlaps (earlier start wins; nested duplicates trimmed)
        marks.sort(function (a, b) { return a[0] - b[0] || (b[1] - b[0]) - (a[1] - a[0]); });
        var clean = [];
        var lastEnd = -1;
        for (var i = 0; i < marks.length; i++) {
          if (marks[i][0] >= lastEnd) { clean.push(marks[i]); lastEnd = marks[i][1]; }
        }
        for (var j = 0; j < clean.length; j++) {
          var mk = clean[j];
          var peeled = omniPeelToken(mk[3], v, mk[1]);
          if (!peeled.token) continue;
          var rec = {
            node: node, start: mk[0], end: mk[0] + peeled.consumed, type: mk[2],
            raw: peeled.token, path: mk[2] === 'path' ? peeled.token : '',
            url: mk[2] === 'url' ? peeled.token : '',
            lineStart: peeled.lineStart, lineEnd: peeled.lineEnd
          };
          var r = document.createRange();
          try { r.setStart(node, rec.start); r.setEnd(node, Math.min(rec.end, v.length)); } catch (e) { continue; }
          ranges.push(r);
          fresh.push(rec);
          freshCounts[mk[2] === 'url' ? 'urls' : 'paths']++;
        }
      }
    } catch (e) {
      omni._lastErr = String(e && e.message || e);
      return; // keep previous state
    }
    omniResetHighlights();
    omniTracked = fresh;
    omniCounts = freshCounts;
    for (var k = 0; k < ranges.length; k++) {
      if (fresh[k] && fresh[k].type === 'url') omni._hlUrl.add(ranges[k]);
      else omni._hlPath.add(ranges[k]);
    }
  }

  function omniScheduleScan() {
    clearTimeout(omniScanTimer);
    omniScanTimer = setTimeout(omniScan, 200);
  }

  function omniHitTest(x, y) {
    var api = window.__zprism;
    if (!api || api.version !== PRISM_VERSION || !omniTracked.length) return null;
    var pr = null;
    try {
      if (document.caretRangeFromPoint) pr = document.caretRangeFromPoint(x, y);
      else if (document.caretPositionFromPoint) {
        var cp = document.caretPositionFromPoint(x, y);
        pr = cp ? { startContainer: cp.offsetNode, startOffset: cp.offset } : null;
      }
    } catch (e) { return null; }
    if (!pr || !pr.startContainer || pr.startContainer.nodeType !== 3) return null;
    var off = pr.startOffset;
    for (var i = 0; i < omniTracked.length; i++) {
      var t = omniTracked[i];
      if (t.node === pr.startContainer && off >= t.start && off <= t.end) return t;
    }
    return null;
  }

  function omniViewerUrl(rec) {
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) return '';
    var theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    var qs = 'token=' + encodeURIComponent(m.token) +
      '&path=' + encodeURIComponent(rec.path || rec.raw) +
      '&kind=auto&theme=' + theme;
    if (rec.lineStart) qs += '&lineStart=' + encodeURIComponent(rec.lineStart);
    if (rec.lineEnd) qs += '&lineEnd=' + encodeURIComponent(rec.lineEnd);
    return m.baseUrl + '/viewer?' + qs;
  }

  /* ---- floating workbench panel ---------------------------------------- */
  function omniBuildPanel() {
    var p = document.createElement('div');
    p.id = 'zprism-omni-panel';
    p.setAttribute('data-zprism-owned', '1');
    p.innerHTML =
      '<div id="zp-omni-phead">' +
      '<span id="zp-omni-ptitle"></span>' +
      '<button id="zp-omni-pext" title="在系统浏览器打开">↗</button>' +
      '<button id="zp-omni-pclose" title="关闭">✕</button></div>' +
      '<iframe id="zp-omni-frame" allow="clipboard-write"></iframe>' +
      '<div id="zp-omni-presize"></div>';
    document.documentElement.appendChild(p);
    var head = p.querySelector('#zp-omni-phead');
    var frame = p.querySelector('#zp-omni-frame');
    var drag = null, size = null;
    head.addEventListener('pointerdown', function (e) {
      if (e.target.tagName === 'BUTTON') return;
      var r = p.getBoundingClientRect();
      drag = { sx: e.clientX, sy: e.clientY, ol: r.left, ot: r.top };
      try { head.setPointerCapture(e.pointerId); } catch (err) {}
    });
    head.addEventListener('pointermove', function (e) {
      if (!drag) return;
      p.style.left = Math.max(0, drag.ol + e.clientX - drag.sx) + 'px';
      p.style.top = Math.max(0, drag.ot + e.clientY - drag.sy) + 'px';
    });
    head.addEventListener('pointerup', function () {
      if (!drag) return;
      drag = null;
      var r = p.getBoundingClientRect();
      try { localStorage.setItem(LS_OMNI_PANEL_KEY, JSON.stringify({ l: r.left, t: r.top, w: r.width, h: r.height })); } catch (e) {}
    });
    p.querySelector('#zp-omni-presize').addEventListener('pointerdown', function (e) {
      var r = p.getBoundingClientRect();
      size = { sx: e.clientX, sy: e.clientY, ow: r.width, oh: r.height };
      try { e.target.setPointerCapture(e.pointerId); } catch (err) {}
    });
    p.querySelector('#zp-omni-presize').addEventListener('pointermove', function (e) {
      if (!size) return;
      var w = Math.max(360, Math.min(window.innerWidth - 24, size.ow + e.clientX - size.sx));
      var h = Math.max(260, Math.min(window.innerHeight - 24, size.oh + e.clientY - size.sy));
      p.style.width = w + 'px';
      p.style.height = h + 'px';
    });
    p.querySelector('#zp-omni-presize').addEventListener('pointerup', function () {
      if (!size) return;
      size = null;
      var r = p.getBoundingClientRect();
      try { localStorage.setItem(LS_OMNI_PANEL_KEY, JSON.stringify({ l: r.left, t: r.top, w: r.width, h: r.height })); } catch (e) {}
    });
    p.querySelector('#zp-omni-pclose').addEventListener('click', omniClosePanel);
    p.querySelector('#zp-omni-pext').addEventListener('click', function () {
      var url = frame.src;
      if (url) omniExternalOpen(url);
    });
    return p;
  }

  function omniPlacePanel(p) {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS_OMNI_PANEL_KEY) || 'null'); } catch (e) {}
    var w = saved && saved.w ? Math.min(saved.w, window.innerWidth - 24) : Math.min(720, window.innerWidth - 48);
    var h = saved && saved.h ? Math.min(saved.h, window.innerHeight - 24) : Math.min(520, window.innerHeight - 48);
    var l = saved && saved.l != null ? Math.min(saved.l, window.innerWidth - w) : window.innerWidth - w - 24;
    var t = saved && saved.t != null ? Math.min(saved.t, window.innerHeight - h) : 80;
    p.style.left = Math.max(0, l) + 'px';
    p.style.top = Math.max(0, t) + 'px';
    p.style.width = w + 'px';
    p.style.height = h + 'px';
  }

  function omniOpenPanel(url, title) {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    var p = document.getElementById('zprism-omni-panel') || omniBuildPanel();
    omniPlacePanel(p);
    p.querySelector('#zp-omni-ptitle').textContent = title || url;
    p.querySelector('#zp-omni-frame').src = url;
    p.style.display = 'flex';
    panelAlive = false;
    clearTimeout(panelWatch);
    // the workbench page says hello via postMessage once its JS runs; if the
    // iframe route is blocked by the host we never hear back → degrade once
    // to the system browser for the rest of the session
    panelWatch = setTimeout(function () {
      if (!panelAlive) {
        panelBroken = true;
        omniClosePanel();
        omniToast('面板不可用,已改用系统浏览器打开');
        omniExternalOpen(url);
      }
    }, 4500);
    omniSyncPanelTheme();
  }

  function omniClosePanel() {
    clearTimeout(panelWatch);
    var p = document.getElementById('zprism-omni-panel');
    if (!p) return;
    var frame = p.querySelector('#zp-omni-frame');
    if (frame) frame.removeAttribute('src');
    p.style.display = 'none';
  }

  function omniSyncPanelTheme() {
    var p = document.getElementById('zprism-omni-panel');
    var frame = p && p.querySelector('#zp-omni-frame');
    if (!frame || !frame.contentWindow || !omniMeta) return;
    try {
      frame.contentWindow.postMessage(
        { type: 'zp-omni-sync', theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light' },
        omniMeta.baseUrl);
    } catch (e) {}
  }

  /* ---- context menu ------------------------------------------------------ */
  function omniCloseMenu() {
    var m = document.getElementById('zprism-omni-menu');
    if (m) m.remove();
  }

  function omniOpenMenu(rec, x, y) {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    omniCloseMenu();
    var items = [];
    if (rec.type === 'url') {
      items.push({ ico: '↗', label: '在系统浏览器打开', fn: function () { omniExternalOpen(rec.raw); } });
      items.push({ ico: '⧉', label: '复制链接地址', fn: function () { omniCopy(rec.raw); } });
    } else {
      if (omniMeta) items.push({ ico: '▣', label: '在检视台打开', fn: function () { omniRoutePath(rec); } });
      items.push({ ico: '⧉', label: '复制绝对路径', fn: function () { omniCopy(rec.raw, '已复制路径'); } });
      items.push({ ico: '@', label: '作为 @引用 填入输入框', fn: function () { omniMention(rec.raw); } });
      items.push({ sep: true });
      items.push({ ico: '⌖', label: '在访达中显示', fn: function () {
        var dir = rec.raw.replace(/\/[^/]*$/, '') || '/';
        omniExternalOpen(rec.raw.startsWith('/') ? 'file://' + dir : 'file://~/' + dir);
      } });
      items.push({ ico: '↗', label: '用系统默认程序打开', fn: function () {
        var target = rec.raw.startsWith('/') ? 'file://' + rec.raw : 'file://~/' + rec.raw;
        omniExternalOpen(target);
      } });
    }
    var m = document.createElement('div');
    m.id = 'zprism-omni-menu';
    m.setAttribute('data-zprism-owned', '1');
    for (var i = 0; i < items.length; i++) {
      (function (it) {
        if (it.sep) {
          var sep = document.createElement('div');
          sep.className = 'zp-omni-sep';
          m.appendChild(sep);
          return;
        }
        var row = document.createElement('div');
        row.className = 'zp-omni-item';
        var ico = document.createElement('span');
        ico.className = 'zp-omni-ico';
        ico.textContent = it.ico;
        var lb = document.createElement('span');
        lb.textContent = it.label;
        row.appendChild(ico);
        row.appendChild(lb);
        row.addEventListener('click', function () { omniCloseMenu(); it.fn(); });
        m.appendChild(row);
      })(items[i]);
    }
    document.documentElement.appendChild(m);
    var r = m.getBoundingClientRect();
    var l = Math.min(x, window.innerWidth - r.width - 8);
    var t = Math.min(y, window.innerHeight - r.height - 8);
    m.style.left = Math.max(4, l) + 'px';
    m.style.top = Math.max(4, t) + 'px';
  }

  function omniMention(path) {
    var comp = document.querySelector('[data-testid="v4-composer-input"]');
    var mention = '@' + path + ' ';
    if (!comp) { omniCopy(mention, '已复制 @引用(无输入框)'); return; }
    try { comp.focus(); } catch (e) {}
    var okInsert = false;
    try { okInsert = document.execCommand('insertText', false, mention); } catch (e) {}
    if (okInsert) omniToast('已填入 @引用');
    else omniCopy(mention, '已复制 @引用(自动填入不可用)');
  }

  function omniRoutePath(rec) {
    if (!omniMeta) { omniToast('网关未就绪(daemon 未推送 omni 元数据)'); return; }
    var url = omniViewerUrl(rec);
    if (!url) return;
    if (omniCfg.linkTarget === 'external' || panelBroken) { omniExternalOpen(url); return; }
    else omniOpenPanel(url, rec.raw);
  }

  /* ---- wiring ------------------------------------------------------------- */
  function omniBuild() {
    // stacked same-id styles from earlier boots: remove ALL stale copies
    // (getElementById only sees the first — one surviving copy re-triangles
    // the UNMOUNT gap forever)
    var olds = document.querySelectorAll('#zprism-omni-style');
    for (var i = 0; i < olds.length; i++) olds[i].remove();
    var st = document.createElement('style');
    st.id = 'zprism-omni-style';
    st.textContent = omniStyleText();
    document.documentElement.appendChild(st);

    document.addEventListener('click', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      if (!omniCfg.enabled || !omniTracked.length) return;
      var sel = window.getSelection();
      if (sel && sel.type === 'Range' && String(sel)) return; // user is selecting
      var hit = omniHitTest(e.clientX, e.clientY);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation(); // same-version sibling closures must not double-act (fact-13 guard)
      if (hit.type === 'url') omniExternalOpen(hit.url || hit.raw);
      else omniRoutePath(hit);
    }, true);

    document.addEventListener('contextmenu', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      omniCloseMenu();
      if (!omniCfg.enabled) return;
      var hit = omniHitTest(e.clientX, e.clientY);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation(); // one menu, one closure
      omniOpenMenu(hit, e.clientX, e.clientY);
    }, true);

    document.addEventListener('pointerdown', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      var m = document.getElementById('zprism-omni-menu');
      if (m && !m.contains(e.target)) omniCloseMenu();
    }, true);

    document.addEventListener('scroll', function () {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      omniCloseMenu();
    }, true);

    document.addEventListener('keydown', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      if (e.key === 'Escape' && document.getElementById('zprism-omni-menu')) {
        e.stopPropagation();
        omniCloseMenu();
      }
    }, true);

    document.addEventListener('mousemove', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      var now = Date.now();
      if (now - omniHoverAt < 120) return;
      omniHoverAt = now;
      var on = omniCfg.enabled && omniTracked.length && omniHitTest(e.clientX, e.clientY);
      if (on) document.documentElement.setAttribute('data-zp-omni-hover', '1');
      else document.documentElement.removeAttribute('data-zp-omni-hover');
    });

    window.addEventListener('message', function (ev) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      if (!omniMeta || ev.origin !== omniMeta.baseUrl) return;
      var d = ev.data;
      if (d && d.type === 'zp-omni-hello') {
        panelAlive = true;
        clearTimeout(panelWatch);
        omniSyncPanelTheme();
      }
    });

    // theme flips (host dark/light or prism preset) re-sync the panel page
    new MutationObserver(function () {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      omniSyncPanelTheme();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    new MutationObserver(omniScheduleScan).observe(document.body, { childList: true, subtree: true, characterData: true });
    setInterval(omniScan, 2500); // virtualization moves rows without mutations we always see
    setTimeout(omniScan, 300);
    omni._wired = true;
  }

  function omniConfigure(patch) {
    if (patch) {
      if (patch.enabled != null) omniCfg.enabled = !!patch.enabled;
      if (patch.linkTarget != null) {
        omniCfg.linkTarget = patch.linkTarget === 'external' ? 'external' : 'panel';
        // an explicit target change is the user asking to retry that route
        if (omniCfg.linkTarget === 'panel') panelBroken = false;
      }
      try { localStorage.setItem(LS_OMNI_TARGET_KEY, omniCfg.linkTarget); } catch (e) {}
      if (!omniCfg.enabled) {
        omniCloseMenu();
        omniClosePanel();
        omniResetHighlights();
        document.documentElement.removeAttribute('data-zp-omni-hover');
      } else omniScheduleScan();
    }
    return { enabled: omniCfg.enabled, linkTarget: omniCfg.linkTarget, panelBroken: panelBroken };
  }

  function omniSetMeta(m) {
    if (m && m.baseUrl && m.token) {
      omniMeta = { baseUrl: String(m.baseUrl), token: String(m.token) };
      try { localStorage.setItem(LS_OMNI_META_KEY, JSON.stringify(omniMeta)); } catch (e) {}
    } else {
      omniMeta = null;
      try { localStorage.removeItem(LS_OMNI_META_KEY); } catch (e) {}
    }
    omniScheduleScan();
    return omniMeta ? 'ready' : 'cleared';
  }

  /* ---- thought subtitles (v0.6) ----------------------------------------- *
   * The host's reasoning surface is STREAMING-ONLY: while a turn thinks,
   * a collapsible renders 「正在思考」 + a single-line rolling ticker
   * ([data-reasoning-streaming-text], whitespace-nowrap overflow-hidden);
   * when the segment ends the whole block unmounts (zero residue). The
   * ticker holds the latest slice of the raw reasoning text — never the
   * full transcript (the full-text container only mounts when the user
   * expands it). So translation here means LIVE SUBTITLES:
   *   capture — every 350ms read the ticker; it is a suffix-window of the
   *             stream, so each tick diff-appends the not-yet-seen tail
   *             (largest suffix/prefix overlap between buffer and ticker);
   *   chunk   — buffer flushes at sentence terminators (~600 chars) plus an
   *             idle flush and a segment-end flush;
   *   render  — a prism-owned fixed overlay anchored under the ticker row
   *             (never inside React-managed children): 沉浸 = translated
   *             lines only, 双语 = original ticker line + translation.
   * Transport reuses the omni gateway meta (baseUrl+token): chunks POST to
   * /api/translate; engines (mt = free gtx, glm = coding-plan completion)
   * run daemon-side, the page never sees a key. CJK thinking skips
   * translation entirely (zero requests). LS cache keyed by engine+sha256.
   */
  var LS_THOUGHT_MODE_KEY = '__zprism-thought-mode';   // 'off' | 'bilingual' | 'immersive'
  var LS_THOUGHT_ENGINE_KEY = '__zprism-thought-engine'; // 'mt' | 'glm'
  var LS_THOUGHT_CACHE_KEY = '__zprism-thought-cache';   // { [engine|sha24]: {s, d} } FIFO
  var TH_TICK_MS = 350;
  var TH_CHUNK_CHARS = 600;      // max chars per translation request
  var TH_IDLE_FLUSH_MS = 900;    // no ticker growth → flush the remainder
  var TH_MIN_CHUNK = 24;         // don't translate fragments
  var TH_FAIL_GIVEUP = 4;        // consecutive transport failures → idle for this segment

  var thMode = 'bilingual';
  var thEngine = 'mt';
  var thCache = {};
  var thCacheOrder = [];
  var thActive = false;
  var thSkip = false;        // this segment is already target-language
  var thBuf = '';            // recovered reasoning text so far
  var thQueuedFrom = 0;      // buffer offset the chunker has consumed
  var thLines = [];          // [{src, dst}] translated, in order
  var thCurTicker = '';
  var thLastGrowAt = 0;
  var thQueue = [];          // [{src}] awaiting POST
  var thBusy = false;
  var thFails = 0;
  var thGiveUp = false;
  var thFadeTimer = 0;
  var thStats = { requests: 0, cacheHits: 0, fails: 0, charsIn: 0, segments: 0, skipped: 0 };
  var thLastError = '';
  try {
    var thModeSaved = localStorage.getItem(LS_THOUGHT_MODE_KEY);
    if (thModeSaved === 'off' || thModeSaved === 'immersive' || thModeSaved === 'bilingual') thMode = thModeSaved;
    var thEngSaved = localStorage.getItem(LS_THOUGHT_ENGINE_KEY);
    if (thEngSaved === 'glm' || thEngSaved === 'mt') thEngine = thEngSaved;
    var thCacheSaved = JSON.parse(localStorage.getItem(LS_THOUGHT_CACHE_KEY) || '{}');
    if (thCacheSaved && typeof thCacheSaved === 'object') { thCache = thCacheSaved; thCacheOrder = Object.keys(thCacheSaved); }
  } catch (e) {}

  function thSavePrefs() {
    try { localStorage.setItem(LS_THOUGHT_MODE_KEY, thMode); } catch (e) {}
    try { localStorage.setItem(LS_THOUGHT_ENGINE_KEY, thEngine); } catch (e) {}
  }

  function thSha(s) {
    // sha-256 would need crypto.subtle (async); subtitles don't need crypto —
    // a 2×32-bit djb2 pair over head+tail+length is collision-tight enough
    // for a translation cache and stays synchronous like the wb fold signature
    var a = 5381, b = 52711;
    var probe = s.length > 4096 ? s.slice(0, 3072) + s.slice(-1024) : s;
    for (var i = 0; i < probe.length; i++) {
      var c = probe.charCodeAt(i);
      a = ((a << 5) + a + c) | 0;
      b = ((b << 7) + b + c) | 0;
    }
    return (a >>> 0).toString(16) + (b >>> 0).toString(16) + ':' + s.length;
  }

  function thCachePut(key, src, dst) {
    thCache[key] = { s: src, d: dst };
    thCacheOrder.push(key);
    while (thCacheOrder.length > 300) {
      var old = thCacheOrder.shift();
      delete thCache[old];
    }
    try { localStorage.setItem(LS_THOUGHT_CACHE_KEY, JSON.stringify(thCache)); } catch (e) {}
  }

  function thMostlyCjk(s) {
    var total = 0, cjk = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c === 32 || (c >= 9 && c <= 13)) continue;
      total++;
      if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) ||
          (c >= 0x3040 && c <= 0x30ff) || (c >= 0xac00 && c <= 0xd7af)) cjk++;
    }
    return total > 0 && cjk / total >= 0.3;
  }

  /* The ticker is a suffix window of the reasoning stream. Find the largest
   * overlap between the buffer's tail and the ticker's head; append the rest.
   * Overlap trust threshold (8 chars) avoids false merges on re-renders;
   * a tick with no trusted overlap simply waits for the next one. */
  function thAppendTicker(t) {
    var T = String(t || '');
    if (!T) return;
    if (!thBuf) { thBuf = T; thLastGrowAt = Date.now(); return; }
    var maxK = Math.min(thBuf.length, T.length);
    var best = 0;
    for (var k = maxK; k >= 8; k--) {
      if (thBuf.slice(thBuf.length - k) === T.slice(0, k)) { best = k; break; }
    }
    if (best > 0 && best < T.length) {
      thBuf += T.slice(best);
      thLastGrowAt = Date.now();
    } else if (!best && thBuf.length < 8) {
      thBuf = T;
      thLastGrowAt = Date.now();
    }
  }

  /* Sentence-boundary cut of the unconsumed buffer tail; returns the offset
   * one past the last clean chunk (remainder stays buffered). */
  function thCut(force) {
    var s = thBuf.slice(thQueuedFrom);
    if (!s) return thQueuedFrom;
    var cut = 0;
    for (var i = 0; i < s.length; i++) {
      if (i - cut >= TH_CHUNK_CHARS) break;
      var c = s[i];
      if (c === '.' || c === '!' || c === '?' || c === ';' || c === '\n' ||
          c === '。' || c === '!' || c === '?' || c === ';') cut = i + 1;
    }
    if (force) cut = s.length;
    return thQueuedFrom + cut;
  }

  function thEnqueue(from, to) {
    var src = thBuf.slice(from, to);
    thQueuedFrom = to;
    src = src.replace(/^\s+|\s+$/g, '');
    if (src.length < TH_MIN_CHUNK) return;
    if (thMostlyCjk(src)) { thStats.skipped++; return; }
    var key = thEngine + '|' + thSha(src);
    if (thCache[key]) {
      thStats.cacheHits++;
      thLines.push({ src: src, dst: thCache[key].d });
      if (thLines.length > 8) thLines = thLines.slice(-8);
      if (thVisibleOk()) thRender();
      return;
    }
    thQueue.push({ src: src, key: key });
    thPump();
  }

  function thPump() {
    if (thBusy || thGiveUp || !thQueue.length) return;
    if (!omniMeta || !omniMeta.baseUrl || !omniMeta.token) return; // gateway not known yet
    var item = thQueue.shift();
    thBusy = true;
    thStats.requests++;
    thStats.charsIn += item.src.length;
    var url = omniMeta.baseUrl + '/api/translate?token=' + encodeURIComponent(omniMeta.token);
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZPrism-Token': omniMeta.token },
      body: JSON.stringify({ text: item.src, engine: thEngine, target: 'zh-CN' }),
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      thBusy = false;
      thFails = 0;
      if (j && j.ok) {
        if (j.skipped) { thStats.skipped++; }
        else {
          thCachePut(item.key, item.src, j.translated);
          thLines.push({ src: item.src, dst: j.translated });
          if (thLines.length > 8) thLines = thLines.slice(-8);
        }
        if (thVisibleOk()) thRender();
      }
      thPump();
    }).catch(function (e) {
      thBusy = false;
      thFails++;
      thStats.fails++;
      thLastError = String(e && e.message || e).slice(0, 120);
      if (thFails >= TH_FAIL_GIVEUP) {
        thGiveUp = true; // transport dead: idle until the next segment
        thQueue = [];
      } else {
        thQueue.unshift(item); // retry this chunk after a beat
        setTimeout(thPump, 2000);
      }
      if (thVisibleOk()) thRender();
    });
  }

  function thBuildSub() {
    var olds = document.querySelectorAll('#zprism-thought-style');
    for (var i = 0; i < olds.length; i++) olds[i].remove();
    var st = document.createElement('style');
    st.id = 'zprism-thought-style';
    st.textContent =
      '#zprism-thought-sub{position:fixed;z-index:2147482998;display:none;max-width:72vw;' +
      'padding:6px 10px;font:11px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;' +
      'color:var(--color-foreground,#e5e5e5);background:color-mix(in srgb,var(--color-popover,#161616) 92%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 22%,transparent);' +
      'border-radius:9px;box-shadow:0 6px 20px rgba(0,0,0,.4);backdrop-filter:blur(6px);' +
      'pointer-events:none;user-select:none;-webkit-user-select:none;opacity:0;transition:opacity .25s}' +
      '#zprism-thought-sub.show{opacity:1}' +
      '#zprism-thought-sub .zp-th-orig{color:var(--color-foreground-subtle,#8a9a91);' +
      'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:64vw;margin-bottom:2px}' +
      '#zprism-thought-sub .zp-th-zh{white-space:normal;max-height:5.2em;overflow:hidden;' +
      '-webkit-mask-image:linear-gradient(#000 78%,transparent);mask-image:linear-gradient(#000 78%,transparent)}' +
      '#zprism-thought-sub .zp-th-badge{opacity:.4;font-size:9px;letter-spacing:.08em;margin-right:5px}';
    document.documentElement.appendChild(st);
    var sub = document.createElement('div');
    sub.id = 'zprism-thought-sub';
    sub.setAttribute('data-zprism-owned', '1');
    sub.innerHTML = '<div class="zp-th-orig"></div><div class="zp-th-zh"></div>';
    document.documentElement.appendChild(sub);
    return sub;
  }

  function thTickerRow() {
    var st = document.querySelector('[data-reasoning-streaming-text]');
    if (!st || !st.isConnected) return null;
    var row = st.closest('[data-slot="collapsible-trigger"]') || st.closest('[data-slot="collapsible"]') || st;
    var r = row.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return { el: row, rect: r, ticker: String(st.textContent || '') };
  }

  function thPlace(sub, row) {
    var x = Math.max(8, Math.min(row.rect.left, window.innerWidth - (sub.offsetWidth || 260) - 8));
    var y = row.rect.bottom + 6;
    var h = sub.offsetHeight || 40;
    if (y + h > window.innerHeight - 8) y = Math.max(8, row.rect.top - h - 6);
    sub.style.left = Math.round(x) + 'px';
    sub.style.top = Math.round(y) + 'px';
  }

  /* Late pump responses and cache hits must not resurrect a hidden subtitle:
   * renders from the async paths are gated on the live-visibility state
   * (active segment, mode on, not language-skipped). */
  function thVisibleOk() {
    return thActive && thMode !== 'off' && !thSkip;
  }

  function thRender() {
    var sub = document.getElementById('zprism-thought-sub');
    if (!sub) return;
    var zh = thLines.map(function (l) { return l.dst; }).join(' ');
    if (thBusy || thQueue.length) zh += ' …';
    if (thFails > 0 && !zh) zh = '(字幕通道不可用)';
    var orig = sub.querySelector('.zp-th-orig');
    var zhEl = sub.querySelector('.zp-th-zh');
    var badge = thEngine === 'glm' ? 'GLM' : 'MT';
    if (thMode === 'bilingual') {
      orig.style.display = '';
      orig.textContent = thCurTicker.slice(-160);
      zhEl.innerHTML = '<span class="zp-th-badge">' + badge + '</span>';
      zhEl.appendChild(document.createTextNode(zh));
    } else {
      orig.style.display = 'none';
      zhEl.innerHTML = '<span class="zp-th-badge">' + badge + '</span>';
      zhEl.appendChild(document.createTextNode(zh));
    }
    sub.style.display = 'block';
    sub.classList.add('show');
  }

  function thHide() {
    var sub = document.getElementById('zprism-thought-sub');
    if (!sub) return;
    sub.classList.remove('show');
    clearTimeout(thFadeTimer);
    thFadeTimer = setTimeout(function () {
      var s2 = document.getElementById('zprism-thought-sub');
      if (s2 && !s2.classList.contains('show')) s2.style.display = 'none';
    }, 300);
  }

  function thSegmentStart() {
    thBuf = '';
    thQueuedFrom = 0;
    thLines = [];
    thQueue = [];
    thBusy = false;
    thFails = 0;
    thGiveUp = false;
    thSkip = false;
    thCurTicker = '';
    thLastGrowAt = 0;
    thStats.segments++;
    clearTimeout(thFadeTimer);
  }

  function thoughtTick() {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    var row = thTickerRow();
    if (!row) {
      if (thActive) {
        // segment ended: flush the remainder, fade the subtitle
        thActive = false;
        var end = thCut(true);
        if (end > thQueuedFrom) thEnqueue(thQueuedFrom, end);
        thHide();
      }
      return;
    }
    if (!thActive) {
      thActive = true;
      thSegmentStart();
    }
    if (thMode === 'off') return;
    var grew = row.ticker && row.ticker !== thCurTicker;
    thCurTicker = row.ticker;
    if (grew) {
      thAppendTicker(row.ticker);
      // long CJK stretch → whole segment needs no translation
      if (!thSkip && thBuf.length > 200 && thMostlyCjk(thBuf.slice(-400))) {
        thSkip = true;
        thQueue = [];
        thStats.skipped++;
        thHide();
      }
    }
    /* flush scheduling runs EVERY tick (not only on growth): once the ticker
     * freezes the `grew` branch goes quiet and the remainder would sit
     * unflushed until segment end — the idle flush must stay reachable */
    if (!thSkip && thBuf.length > thQueuedFrom) {
      var idle = Date.now() - thLastGrowAt > TH_IDLE_FLUSH_MS;
      var to = thCut(false);
      if (to > thQueuedFrom && (idle || to - thQueuedFrom >= Math.min(TH_CHUNK_CHARS, 160))) {
        thEnqueue(thQueuedFrom, to);
      }
    }
    if (thSkip) return;
    var sub = document.getElementById('zprism-thought-sub') || thBuildSub();
    thPlace(sub, row);
    if (thLines.length || thQueue.length || thBusy) thRender();
  }

  function thoughtBuild() {
    thBuildSub();
    setInterval(thoughtTick, TH_TICK_MS);
    setTimeout(thoughtTick, 500);
  }

  function thCycleMode() {
    var order = ['bilingual', 'immersive', 'off'];
    thMode = order[(order.indexOf(thMode) + 1) % order.length];
    thSavePrefs();
    if (thMode === 'off') thHide();
    return thMode;
  }
  function thCycleEngine() {
    thEngine = thEngine === 'mt' ? 'glm' : 'mt';
    thSavePrefs();
    return thEngine;
  }
  function thSettingsSync() {
    var m = document.getElementById('zp-th-mode');
    if (m) m.textContent = thMode === 'off' ? '关' : (thMode === 'bilingual' ? '双语' : '沉浸');
    var g = document.getElementById('zp-th-eng');
    if (g) g.textContent = thEngine === 'glm' ? 'GLM' : 'MT';
  }
  function thSettingsApiGet() {
    return { mode: thMode, engine: thEngine };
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
    omni: {
      configure: function (patch) { return omniConfigure(patch); },
      setMeta: function (m) { return omniSetMeta(m); },
      /* baseUrl only; the token stays internal (it gates file streaming) */
      meta: function () { return omniMeta ? { baseUrl: omniMeta.baseUrl } : null; },
      linkTarget: function () { return omniCfg.linkTarget; },
      stats: function () { return { urls: omniCounts.urls, paths: omniCounts.paths, tracked: omniTracked.length, enabled: omniCfg.enabled }; },
      scan: function () { omniScan(); return omniCounts; },
      open: function (raw) {
        var s = String(raw || '').trim();
        if (/^https?:\/\//i.test(s)) { omniExternalOpen(s); return 'url'; }
        return omniRoutePath({ type: 'path', raw: s, path: s });
      },
      panel: {
        open: function (raw) {
          var s = String(raw || '').trim();
          if (!omniMeta) return 'no-meta';
          var url = omniViewerUrl({ type: 'path', raw: s, path: s });
          omniOpenPanel(url, s);
          return 'open';
        },
        close: function () { omniClosePanel(); return 'closed'; },
        toggle: function (raw) {
          var p = document.getElementById('zprism-omni-panel');
          if (p && p.style.display === 'flex') return omniClosePanel();
          return this.open(raw);
        }
      },
      /* diagnostics: hit-test probe + closure wiring state */
      _debug: function (x, y) {
        var hit = omniHitTest(x, y);
        return {
          wired: omni._wired || false,
          hit: hit ? { type: hit.type, raw: hit.raw } : null,
          tracked: omniTracked.slice(0, 6).map(function (t) {
            return { type: t.type, raw: (t.raw || '').slice(0, 40), live: t.node && t.node.isConnected };
          }),
          caret: (function () {
            try {
              var pr = document.caretRangeFromPoint(x, y);
              return pr ? { off: pr.startOffset, isText: pr.startContainer.nodeType === 3 } : null;
            } catch (e) { return 'err:' + e.message; }
          })(),
          styleCount: document.querySelectorAll('#zprism-omni-style').length
        };
      }
    },
    thought: {
      get: function () {
        return {
          mode: thMode, engine: thEngine, active: thActive, skipped: thSkip,
          buffered: thBuf.length, lines: thLines.length, queued: thQueue.length,
          busy: thBusy, ticker: thCurTicker.length, gateway: !!(omniMeta && omniMeta.baseUrl)
        };
      },
      /* set({mode, engine}) with validation; cycle() walks the display modes */
      set: function (patch) {
        if (patch && patch.mode != null) {
          if (patch.mode === 'off' || patch.mode === 'bilingual' || patch.mode === 'immersive') thMode = patch.mode;
        }
        if (patch && patch.engine != null) {
          if (patch.engine === 'mt' || patch.engine === 'glm') thEngine = patch.engine;
        }
        thSavePrefs();
        if (thMode === 'off') thHide();
        return thSettingsApiGet();
      },
      cycle: function () { thCycleMode(); return thSettingsApiGet(); },
      setEngine: function (e) { return this.set({ engine: e }); },
      stats: function () {
        return { seg: thStats.segments, req: thStats.requests, cacheHit: thStats.cacheHits, fails: thStats.fails, chars: thStats.charsIn, skipped: thStats.skipped, lastError: thLastError, lines: thLines };
      },
      scan: function () { thoughtTick(); return this.get(); }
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
  omniBuild();
  thoughtBuild();
  loadScopes();
  if (scopes.dark === 'none' && scopes.light === 'none') clearTheme(); // stock picked; keep across boots
  else applyTheme(null, { noSave: true });
  document.documentElement.setAttribute('data-zprism', 'on');
})();
