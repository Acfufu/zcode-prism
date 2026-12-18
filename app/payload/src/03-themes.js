  /* ---- theme presets ------------------------------------------------ */
  /* Values override the app's own semantic token layer (--color-* custom
   * properties on the html root). Each preset carries a `dark` map (applied
   * under html.dark) and a `light` map (applied on the light root), both
   * calibrated against the live app via probe (--emulate-light). */
  var THEMES = {
    prism: {
      label: 'Prism',
      zhLabel: '棱镜',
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
      zhLabel: '森林',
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
      zhLabel: '余烬',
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

  var syncTick = 0;
  function nudgeHostThemeObservers(clearOnly) {
    try {
      if (clearOnly) {
        if (document.documentElement.style.getPropertyValue('--zprism-sync')) {
          document.documentElement.style.removeProperty('--zprism-sync');
        }
      } else {
        document.documentElement.style.setProperty('--zprism-sync', String(++syncTick));
      }
    } catch (e) {}
  }

  // Mapping from ZCode's root semantic tokens to MCP Apps standard style
  // variables (matches the host's hostContext variable contract) and Gen-UI tokens.
  var MCP_VAR_MAP = [
    ['--color-background-primary', '--color-background'],
    ['--color-background-secondary', '--color-panel'],
    ['--color-background-tertiary', '--color-surface'],
    ['--color-background-inverse', '--color-primary'],
    ['--color-background-ghost', '--color-surface-hover', '--color-hover'],
    ['--color-background-info', '--color-accent'],
    ['--color-background-danger', '--color-destructive'],
    ['--color-background-success', '--color-success'],
    ['--color-background-warning', '--color-warning'],
    ['--color-background-disabled', '--color-secondary'],
    ['--color-text-primary', '--color-foreground'],
    ['--color-text-secondary', '--color-foreground-subtle'],
    ['--color-text-tertiary', '--color-foreground-subtlest'],
    ['--color-text-inverse', '--color-primary-foreground'],
    ['--color-text-ghost', '--color-foreground-subtlest'],
    ['--color-text-info', '--color-brand'],
    ['--color-text-danger', '--color-destructive'],
    ['--color-text-success', '--color-success'],
    ['--color-text-warning', '--color-warning'],
    ['--color-text-disabled', '--color-foreground-subtlest'],
    ['--color-border-primary', '--color-border'],
    ['--color-border-secondary', '--color-border-hover'],
    ['--color-border-tertiary', '--color-card-border'],
    ['--color-border-inverse', '--color-primary'],
    ['--color-border-ghost', '--color-surface'],
    ['--color-border-info', '--color-brand'],
    ['--color-border-danger', '--color-destructive'],
    ['--color-border-success', '--color-success'],
    ['--color-border-warning', '--color-warning'],
    ['--color-border-disabled', '--color-secondary'],
    ['--color-ring-primary', '--color-brand'],
    ['--color-ring-secondary', '--color-border-hover'],
    ['--color-ring-inverse', '--color-primary'],
    ['--color-ring-info', '--color-brand'],
    ['--color-ring-danger', '--color-destructive'],
    ['--color-ring-success', '--color-success'],
    ['--color-ring-warning', '--color-warning']
  ];
  var GENUI_VAR_MAP = [
    ['--gen-ui-primary', '--color-primary'],
    ['--gen-ui-primary-foreground', '--color-primary-foreground'],
    ['--gen-ui-secondary', '--color-secondary'],
    ['--gen-ui-foreground-subtlest', '--color-foreground-subtlest'],
    ['--gen-ui-card', '--color-card'],
    ['--gen-ui-card-border', '--color-card-border'],
    ['--gen-ui-input', '--color-input'],
    ['--gen-ui-input-focused', '--color-input-focused'],
    ['--gen-ui-input-border', '--color-input-border'],
    ['--gen-ui-input-border-hover', '--color-input-border-hover'],
    ['--gen-ui-input-border-focused', '--color-input-border-focused'],
    ['--gen-ui-hover', '--color-surface-hover', '--color-hover'],
    ['--gen-ui-selected', '--color-selected'],
    ['--gen-ui-border', '--color-border'],
    ['--gen-ui-border-hover', '--color-border-hover']
  ];

  function hashThemeSig(str) {
    var h = 5381;
    for (var i = 0; i < str.length; i++) {
      h = ((h << 5) + h) ^ str.charCodeAt(i);
    }
    return (h >>> 0).toString(36);
  }

  function sandboxThemeSnapshot() {
    var dark = hostIsDark();
    var cur = activeScopeName();
    var preset = cur !== 'none' ? THEMES[cur] : null;
    var presetVars = preset ? (dark ? preset.dark : preset.light) : null;
    if (!presetVars) {
      return {
        theme: 'none',
        dark: dark,
        scopes: { dark: scopes.dark, light: scopes.light },
        sig: 'none|' + (dark ? 'd' : 'l'),
        vars: {}
      };
    }
    var cs = getComputedStyle(document.documentElement);
    var pick = function (keys) {
      for (var i = 1; i < keys.length; i++) {
        var k = keys[i];
        var v = presetVars[k] || cs.getPropertyValue(k).trim();
        if (v) return v;
      }
      return '';
    };
    var vars = {};
    for (var pk in presetVars) {
      if (Object.prototype.hasOwnProperty.call(presetVars, pk)) vars[pk] = presetVars[pk];
    }
    var tables = [MCP_VAR_MAP, GENUI_VAR_MAP];
    for (var ti = 0; ti < tables.length; ti++) {
      var tbl = tables[ti];
      for (var i = 0; i < tbl.length; i++) {
        var val = pick(tbl[i]);
        if (val) vars[tbl[i][0]] = val;
      }
    }
    // Official ZCode MCP panels (typst-workbench, presentations/documents) extra tokens
    var brand = vars['--color-brand'] || cs.getPropertyValue('--color-brand').trim();
    var sel = vars['--color-selected'] || cs.getPropertyValue('--color-selected').trim();
    if (brand) { vars['--z-accent'] = brand; vars['--z-agent'] = brand; }
    if (sel) { vars['--z-selected'] = sel; vars['--selected'] = sel; }
    if (presetVars['--color-popover']) vars['--popover'] = presetVars['--color-popover'];
    if (presetVars['--color-menu-hover']) vars['--menu-hover'] = presetVars['--color-menu-hover'];
    if (presetVars['--color-input']) vars['--input'] = presetVars['--color-input'];

    var sigSrc = cur + '|' + (dark ? 'd' : 'l') + '|' +
      Object.keys(vars).sort().map(function (k) { return k + '=' + vars[k]; }).join(';');
    return {
      theme: cur,
      dark: dark,
      scopes: { dark: scopes.dark, light: scopes.light },
      sig: cur + '|' + (dark ? 'd' : 'l') + '|' + hashThemeSig(sigSrc),
      vars: vars
    };
  }

  /* Event-driven sandbox theme sync: the daemon used to poll sandboxTheme()
   * every 800ms. Every theme change (applyTheme / clearTheme / host scheme
   * flip) now best-effort POSTs the fresh snapshot to the local gateway's
   * POST /api/sandbox-theme, which pushes it to sandbox iframes. Dedupe by
   * (meta, sig) so an unchanged theme never spams; silent when omni meta is
   * absent (omni module off), under a live-test lease, or when fetch fails —
   * this must never be user-visible. */
  var sandboxThemeNotifyKey = '';
  function notifySandboxTheme() {
    if (typeof omniMeta === 'undefined' || !omniMeta || !omniMeta.baseUrl || !omniMeta.token) {
      sandboxThemeNotifyKey = '';
      return;
    }
    try {
      if (window.__zprismTestLease && Number(window.__zprismTestLease.until) > Date.now()) return;
    } catch (e) {}
    if (typeof fetch !== 'function') return;
    var snap = sandboxThemeSnapshot();
    if (!snap || typeof snap.sig !== 'string' || !snap.sig) return;
    var key = omniMeta.baseUrl + '|' + omniMeta.token + '|' + snap.sig;
    if (key === sandboxThemeNotifyKey) return;
    sandboxThemeNotifyKey = key;
    try {
      fetch(omniMeta.baseUrl + '/api/sandbox-theme', {
        method: 'POST',
        headers: { 'X-ZPrism-Token': omniMeta.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(snap),
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(8000) : undefined,
      }).catch(function () {
        // failed delivery: let the next trigger retry instead of staying silent
        if (sandboxThemeNotifyKey === key) sandboxThemeNotifyKey = '';
      });
    } catch (e) {
      if (sandboxThemeNotifyKey === key) sandboxThemeNotifyKey = '';
    }
  }

  function notifyThemeSubscribers() {
    if (typeof zpVialWake === 'function') zpVialWake(); // vial tint follows the scope
    if (typeof zpBeamRefresh === 'function') zpBeamRefresh();
    if (typeof zpRimRefresh === 'function') zpRimRefresh();
    notifySandboxTheme();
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
      nudgeHostThemeObservers(true);
      notifyThemeSubscribers();
      return 'none';
    }
    var preset = THEMES[cur];
    var vars = hostIsDark() ? preset.dark : preset.light;
    document.documentElement.setAttribute('data-zprism-theme', cur);
    if (!vars) {
      // this scope has no calibrated map for the preset: leave app stock
      style.textContent = '';
      nudgeHostThemeObservers(true);
      notifyThemeSubscribers();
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
    nudgeHostThemeObservers(false);
    notifyThemeSubscribers();
    return cur;
  }

  function clearTheme() {
    scopes.dark = 'none';
    scopes.light = 'none';
    saveScopes();
    var style = document.getElementById('zprism-theme-style');
    if (style) style.textContent = '';
    document.documentElement.removeAttribute('data-zprism-theme');
    nudgeHostThemeObservers(true);
    notifyThemeSubscribers();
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

  // follow the host's dark/light flip (system appearance change): wired in
  // zpStart() (never on same-version touch() re-evals) and disconnected on
  // cleanup; also wakes the optical vial immediately instead of polling.
  function startThemeObserver() {
    var obs = new MutationObserver(function () {
      if (zpStale()) { obs.disconnect(); return; }
      applyTheme(null, { noSave: true });
      if (typeof zpVialWake === 'function') zpVialWake();
      if (typeof zpBeamRefresh === 'function') zpBeamRefresh();
      if (typeof zpRimRefresh === 'function') zpRimRefresh();
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    zpAddObserver(obs);
  }

