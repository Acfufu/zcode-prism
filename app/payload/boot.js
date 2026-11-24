/* ZCode Prism payload — injected via CDP into the app renderer.
 * Idempotent: safe to evaluate repeatedly and on every new document.
 * Mounts: theme engine (CSS custom-property presets), quota/usage HUD,
 * and the window.__zprism control API. No external deps.
 */
;(function () {
  if (window.__zprism) { window.__zprism.touch(); return; }

  var PRISM_VERSION = '0.1.0';
  var LS_THEME_KEY = '__zprism-theme';

  /* ---- theme presets ------------------------------------------------ */
  /* Values override the app's own semantic token layer
   * (--color-* custom properties declared on html.theme-zai-dark). */
  var THEMES = {
    prism: {
      label: 'Prism',
      vars: {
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
      }
    },
    forest: {
      label: 'Forest',
      vars: {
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
      vars: {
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

  function applyTheme(name) {
    var preset = THEMES[name] || THEMES.prism;
    try { localStorage.setItem(LS_THEME_KEY, preset === THEMES[name] ? name : 'prism'); } catch (e) {}
    var style = document.getElementById('zprism-theme-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'zprism-theme-style';
      document.documentElement.appendChild(style);
    }
    var lines = ['html.dark[data-zprism-theme="' + name + '"]{'];
    for (var k in preset.vars) lines.push(k + ':' + preset.vars[k] + ';');
    lines.push('}');
    style.textContent = lines.join('');
    document.documentElement.setAttribute('data-zprism-theme', name);
  }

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

  function buildHud() {
    var hud = document.getElementById('zprism-hud');
    if (hud) return hud;
    hud = document.createElement('div');
    hud.id = 'zprism-hud';
    hud.innerHTML =
      '<div class="zp-head" id="zp-head">' +
      '<span class="zp-gem">◆</span> PRISM <span class="zp-dot" id="zp-dot"></span>' +
      '<span class="zp-toggle" id="zp-toggle">–</span></div>' +
      '<div class="zp-body" id="zp-body"><div class="zp-wait">waiting for data…</div></div>';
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
      'font-weight:700;cursor:pointer;color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-hud .zp-gem{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-dot{width:7px;height:7px;border-radius:50%;background:#777;' +
      'box-shadow:0 0 6px currentColor;flex:none}' +
      '#zprism-hud .zp-dot.on{background:var(--color-brand,#2dd4bf);color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-toggle{margin-left:auto;opacity:.5;padding:0 3px}' +
      '#zprism-hud .zp-body{margin-top:6px;display:grid;gap:5px}' +
      '#zprism-hud.zp-collapsed .zp-body{display:none}' +
      '#zprism-hud .zp-wait{opacity:.55}' +
      '#zprism-hud .zp-row{display:grid;gap:1px}' +
      '#zprism-hud .zp-lab{display:flex;justify-content:space-between;opacity:.75}' +
      '#zprism-hud .zp-val{font-variant-numeric:tabular-nums}' +
      '#zprism-hud .zp-bar{height:3px;border-radius:2px;background:rgba(255,255,255,.1);overflow:hidden}' +
      '#zprism-hud .zp-fill{height:100%;background:var(--color-brand,#2dd4bf);border-radius:2px}' +
      '#zprism-hud .zp-sub{opacity:.6;font-size:10px}';
    document.documentElement.appendChild(style);
    document.documentElement.appendChild(hud);
    hud.querySelector('#zp-head').addEventListener('click', function () {
      hud.classList.toggle('zp-collapsed');
      hud.querySelector('#zp-toggle').textContent = hud.classList.contains('zp-collapsed') ? '+' : '–';
    });
    return hud;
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
    body.innerHTML = html.length ? html.join('') : '<div class="zp-wait">no data</div>';
  }

  /* ---- public API ---------------------------------------------------- */
  window.__zprism = {
    version: PRISM_VERSION,
    data: null,
    dataAt: 0,
    themes: Object.keys(THEMES),
    touch: function () { /* re-eval on same doc: nothing to redo */ },
    setData: function (d) {
      this.data = d;
      this.dataAt = Date.now();
      renderBody(d);
      var dot = document.getElementById('zp-dot');
      if (dot) dot.classList.add('on');
    },
    setTheme: function (name) { applyTheme(name); return name; },
    getTheme: function () { return document.documentElement.getAttribute('data-zprism-theme'); },
    cycleTheme: function () {
      var cur = this.getTheme() || 'prism';
      var i = this.themes.indexOf(cur);
      var next = this.themes[(i + 1) % this.themes.length];
      return this.setTheme(next);
    },
    hide: function () {
      var hud = document.getElementById('zprism-hud');
      if (hud) hud.style.display = 'none';
    },
    show: function () {
      var hud = document.getElementById('zprism-hud');
      if (hud) hud.style.display = '';
    }
  };

  /* ---- mount --------------------------------------------------------- */
  buildHud();
  var saved = 'prism';
  try { saved = localStorage.getItem(LS_THEME_KEY) || 'prism'; } catch (e) {}
  applyTheme(THEMES[saved] ? saved : 'prism');
  document.documentElement.setAttribute('data-zprism', 'on');
})();
