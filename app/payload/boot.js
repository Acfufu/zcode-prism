/* ZCode Prism payload — injected via CDP into the app renderer.
 * Idempotent: safe to evaluate repeatedly and on every new document.
 * Mounts: theme engine (CSS custom-property presets, dark + light scopes,
 * follows the host's dark/light switch), quota/usage HUD (draggable, with a
 * small settings panel), and the window.__zprism control API. No external deps.
 */
;(function () {
  if (window.__zprism) { window.__zprism.touch(); return; }

  var PRISM_VERSION = '0.2.1';
  var LS_THEME_KEY = '__zprism-theme';
  var LS_HUD_POS_KEY = '__zprism-hud-pos';
  var LS_HUD_HIDDEN_KEY = '__zprism-hud-hidden';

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

  var curTheme = 'prism';

  function hostIsDark() {
    return document.documentElement.classList.contains('dark');
  }

  function applyTheme(name, opts) {
    var preset = THEMES[name];
    if (!preset) { curTheme = 'prism'; preset = THEMES.prism; } else { curTheme = name; }
    if (!opts || !opts.noSave) {
      try { localStorage.setItem(LS_THEME_KEY, curTheme); } catch (e) {}
    }
    var style = document.getElementById('zprism-theme-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'zprism-theme-style';
      document.documentElement.appendChild(style);
    }
    var isDark = hostIsDark();
    var vars = isDark ? preset.dark : preset.light;
    document.documentElement.setAttribute('data-zprism-theme', curTheme);
    if (!vars) {
      // light host + uncalibrated preset (or explicit stock): leave app stock
      style.textContent = '';
      return curTheme;
    }
    // scope: dark root keeps high specificity (html.dark[...]); light root
    // ties host's html.theme-zai-light at (0,1,1) and wins by document order
    // (this <style> is appended last).
    var scope = isDark ? 'html.dark' : 'html';
    var lines = [scope + '[data-zprism-theme="' + curTheme + '"]{'];
    for (var k in vars) lines.push(k + ':' + vars[k] + ';');
    lines.push('}');
    style.textContent = lines.join('');
    return curTheme;
  }

  function clearTheme() {
    try { localStorage.setItem(LS_THEME_KEY, 'none'); } catch (e) {}
    curTheme = null;
    var style = document.getElementById('zprism-theme-style');
    if (style) style.textContent = '';
    document.documentElement.removeAttribute('data-zprism-theme');
  }

  // follow the host's dark/light flip (system appearance change)
  new MutationObserver(function () { if (curTheme) applyTheme(curTheme, { noSave: true }); })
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
    var html = ['<button class="zp-th" data-th="none">stock</button>'];
    for (var i = 0; i < __zpApi.themes.length; i++) {
      var t = __zpApi.themes[i];
      html.push('<button class="zp-th" data-th="' + t + '">' + THEMES[t].label.toLowerCase() + '</button>');
    }
    return html.join('');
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
      '#zprism-hud .zp-panel{position:absolute;right:8px;top:26px;min-width:150px;padding:6px;' +
      'display:grid;gap:4px;border-radius:8px;font-weight:400;letter-spacing:normal;' +
      'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 24%,transparent);' +
      'box-shadow:0 8px 24px rgba(0,0,0,.5)}' +
      '#zprism-hud .zp-panel .zp-th{all:unset;cursor:pointer;padding:2px 8px;border-radius:5px;' +
      'font:10px/1.6 ui-monospace,Menlo,monospace;letter-spacing:.06em;color:inherit}' +
      '#zprism-hud .zp-panel .zp-th:hover{background:rgba(255,255,255,.08)}' +
      '#zprism-hud .zp-panel .zp-th.cur{color:var(--color-brand,#2dd4bf)}' +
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

    /* settings panel */
    var panel = hud.querySelector('#zp-panel');
    hud.querySelector('#zp-gear').addEventListener('click', function (e) {
      e.stopPropagation();
      var open = panel.style.display === 'none';
      if (open) {
        panel.innerHTML = themeButtons() +
          '<button class="zp-hide" id="zp-hidebtn">hide HUD</button>';
        var cur = window.__zprism && window.__zprism.getTheme();
        var kids = panel.querySelectorAll('.zp-th');
        for (var i = 0; i < kids.length; i++) {
          if (kids[i].getAttribute('data-th') === (cur || 'none')) kids[i].classList.add('cur');
          kids[i].addEventListener('click', function (ev) {
            var th = ev.target.getAttribute('data-th');
            if (th === 'none') clearTheme(); else applyTheme(th);
            ev.target.parentElement.querySelectorAll('.zp-th').forEach(function (b) { b.classList.remove('cur'); });
            ev.target.classList.add('cur');
          });
        }
        panel.querySelector('#zp-hidebtn').addEventListener('click', function () {
          window.__zprism.hide();
        });
      }
      panel.style.display = open ? 'grid' : 'none';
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
    var q = d.quota || {};
    if (q.fiveHour) {
      html.push('<div class="zp-row"><div class="zp-lab"><span>5H</span><span class="zp-val">' +
        fmt(q.fiveHour.used) + '/' + fmt(q.fiveHour.limit) + '</span></div>' +
        bar(q.fiveHour.used, q.fiveHour.limit) +
        '<div class="zp-sub">reset ' + until(q.fiveHour.resetAt) + '</div></div>');
    }
    if (q.weekly) {
      html.push('<div class="zp-row"><div class="zp-lab"><span>WEEK</span><span class="zp-val">' +
        fmt(q.weekly.used) + '/' + fmt(q.weekly.limit) + '</span></div>' +
        bar(q.weekly.used, q.weekly.limit) +
        '<div class="zp-sub">reset ' + until(q.weekly.resetAt) + '</div></div>');
    }
    if (q.mcp) {
      html.push('<div class="zp-row"><div class="zp-lab"><span>MCP DAY</span><span class="zp-val">' +
        fmt(q.mcp.used) + '/' + fmt(q.mcp.limit) + '</span></div>' +
        bar(q.mcp.used, q.mcp.limit) + '</div>');
    }
    var u = d.usage;
    if (u) {
      html.push('<div class="zp-row"><div class="zp-lab"><span>TODAY</span><span class="zp-val">' +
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
      var dot = document.getElementById('zp-dot');
      if (dot) dot.classList.add('on');
    },
    setTheme: function (name) { return applyTheme(name); },
    getTheme: function () { return curTheme; },
    cycleTheme: function () {
      var cur = curTheme || 'prism';
      var i = this.themes.indexOf(cur);
      var next = this.themes[(i + 1) % this.themes.length];
      return this.setTheme(next);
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
  var saved = 'prism';
  try { saved = localStorage.getItem(LS_THEME_KEY) || 'prism'; } catch (e) {}
  if (saved === 'none') clearTheme(); // user picked stock; keep it across boots
  else applyTheme(THEMES[saved] ? saved : 'prism');
  document.documentElement.setAttribute('data-zprism', 'on');
})();
