  /* ---- settings center schema (upstream-aligned) --------------------- */
  /* Single source of truth for the native settings-page card: the tab
   * list, per-row definitions (control kind, i18n keys, getter/setter),
   * scene presets, and the whitelisted preference export/import/reset
   * policy. 19b keeps only mounting, rendering and sync.
   *
   * The export whitelist below is a HARD boundary: the same __zprism-*
   * localStorage prefix also carries the omni gateway token
   * (__zprism-omni-meta), composer drafts (__zprism-pending-drafts) and
   * thought translation caches (__zprism-thought-cache) — export must
   * never dump-by-prefix. Only keys listed in SP_PREFS are read or
   * written by export/import/reset. */

  var SP_TAB_KEY = '__zprism-settings-tab'; // selected tab: appearance|fx|modules|thought|config|all
  var SP_EXPORT_SCHEMA = 'zcode-prism-settings-v1';
  var SP_IMPORT_MAX = 64 * 1024; // accepted import JSON size, chars
  var SP_FOLD_MIN = 120; // workbench fold threshold bounds (mirror 10-workbench)
  var SP_FOLD_MAX = 2000;
  var SP_FOLD_STEP = 60;

  var SP_LINKS = {
    repo: 'https://github.com/Acfufu/zcode-prism',
    doc: 'https://github.com/Acfufu/zcode-prism/blob/main/README.md',
  };

  var SP_TABS = [
    ['appearance', 'tabAppearance'], ['fx', 'tabFx'], ['modules', 'tabModules'],
    ['thought', 'tabThought'], ['config', 'tabConfig'], ['all', 'tabAll'],
  ];
  /* one group card per tab (plus config); visible iff tab === 'all' || tab === group */
  var SP_GROUPS = {
    appearance: 'grpAppearance', fx: 'grpFx', modules: 'grpModules',
    thought: 'grpThought', config: 'grpConfig',
  };

  function spThemeOptsList() {
    var out = [{ v: 'none', t: uiT('themeStock') }];
    var names = Object.keys(THEMES);
    for (var i = 0; i < names.length; i++) {
      var t = names[i];
      out.push({
        v: t,
        t: uiLang === 'zh' && THEMES[t].zhLabel ? THEMES[t].zhLabel : THEMES[t].label.toLowerCase(),
      });
    }
    return out;
  }

  /* Row definitions. kind selects the C-mixed control: 'select' for ≥5
   * options (or long enums), 'seg' for 3–4 short options, 'dual' for 2
   * options, 'switch' for plain booleans, 'steps' for the numeric stepper.
   * get()/apply() delegate to the owning module setters so this card, the
   * CDP API and legacy closures stay one source of truth. `dim` marks rows
   * greyed out by a cross-row dependency (opacity only — still clickable,
   * mirroring upstream). `hintLightWarn` swaps the description for the
   * dark-host hint on the light-theme row. */
  var SP_ROWS = [
    /* appearance */
    { id: 'zp-sc-th-dark', tab: 'appearance', kind: 'select', lab: 'scopeDark', dsc: 'setThemeDarkDesc',
      opts: spThemeOptsList, get: function () { return scopes.dark; },
      apply: function (v) { setScopeTheme('dark', v); } },
    { id: 'zp-sc-th-light', tab: 'appearance', kind: 'select', lab: 'scopeLight', dsc: 'setThemeLightDesc',
      opts: spThemeOptsList, get: function () { return scopes.light; },
      apply: function (v) { setScopeTheme('light', v); }, hintLightWarn: true },
    { id: 'zp-sc-lang', tab: 'appearance', kind: 'dual', lab: 'langLabel', dsc: 'langTitle', rebuild: true,
      opts: function () { return [{ v: 'en', t: 'EN' }, { v: 'zh', t: '中文' }]; },
      get: function () { return uiLang; }, apply: function (v) { setUiLang(v); } },
    /* fx */
    { id: 'zp-sc-beam', tab: 'fx', kind: 'seg', lab: 'beamLabel', dsc: 'beamTitle',
      opts: function () { return [{ v: 'off', t: uiT('beamOff') }, { v: 'theme', t: uiT('beamTheme') }, { v: 'quota', t: uiT('beamQuota') }]; },
      get: function () { return beamMode; },
      apply: function (v) { if (typeof setBeamMode === 'function') setBeamMode(v); } },
    { id: 'zp-sc-rim', tab: 'fx', kind: 'seg', lab: 'rimLabel', dsc: 'rimTitle',
      opts: function () { return [{ v: 'off', t: uiT('rimOff') }, { v: 'prism', t: uiT('rimPrism') }, { v: 'theme', t: uiT('rimTheme') }]; },
      get: function () { return rimMode; },
      apply: function (v) { if (typeof setRimMode === 'function') setRimMode(v); } },
    { id: 'zp-sc-vial', tab: 'fx', kind: 'dual', lab: 'vialModeLabel', dsc: 'vialModeTip',
      opts: function () { return [{ v: 'vial', t: uiT('vialModeVial') }, { v: 'bar', t: uiT('vialModeBar') }]; },
      get: function () { return vialCardMode(); }, apply: function (v) { vialSetCardMode(v); } },
    { id: 'zp-sc-layer', tab: 'fx', kind: 'dual', lab: 'layerLabel', dsc: 'layerTitle',
      opts: function () { return [{ v: 'top', t: uiT('layerTop') }, { v: 'normal', t: uiT('layerNormal') }]; },
      get: function () { return layerMode; }, apply: function (v) { setLayerMode(v); } },
    /* modules */
    { id: 'zp-sc-hide', tab: 'modules', kind: 'switch', lab: 'hideHud', dsc: 'setHideDesc',
      get: function () {
        var hud = document.getElementById('zprism-hud');
        return !!(hud && hud.classList.contains('zp-hidden'));
      },
      apply: function (v) {
        if (v && typeof window.__zprism.hide === 'function') window.__zprism.hide();
        else if (!v && typeof window.__zprism.show === 'function') window.__zprism.show();
      } },
    { id: 'zp-sc-quota', tab: 'modules', kind: 'dual', lab: 'quotaLabel', dsc: 'quotaTitle',
      opts: function () { return [{ v: 'used', t: uiT('quotaUsed') }, { v: 'remaining', t: uiT('quotaRem') }]; },
      get: function () { return quotaMode; }, apply: function (v) { setQuotaMode(v); } },
    { id: 'zp-sc-foldmin', tab: 'modules', kind: 'steps', lab: 'foldLabel', dsc: 'foldTitle',
      get: function () { return wbFoldMin; },
      apply: function (v) { if (typeof wbSetFoldMin === 'function') wbSetFoldMin(Number(v)); } },
    { id: 'zp-sc-omni', tab: 'modules', kind: 'dual', lab: 'omniTargetLab', dsc: 'omniTargetTitle',
      opts: function () { return [{ v: 'panel', t: uiT('omniTargetPanel') }, { v: 'external', t: uiT('omniTargetExternal') }]; },
      get: function () { return omniCfg.linkTarget; },
      apply: function (v) { omniConfigure({ linkTarget: v }); },
      dim: function () { return !omniCfg.enabled; } },
    /* thought */
    { id: 'zp-sc-mode', tab: 'thought', kind: 'seg', lab: 'subLabel', dsc: 'subTitle',
      opts: function () { return [{ v: 'off', t: uiT('subOff') }, { v: 'bilingual', t: uiT('subBi') }, { v: 'immersive', t: uiT('subImm') }]; },
      get: function () { return thMode; },
      apply: function (v) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ mode: v }); } },
    { id: 'zp-sc-eng', tab: 'thought', kind: 'dual', lab: 'engLabel', dsc: 'engTitle',
      opts: function () { return [{ v: 'mt', t: uiT('engMt') }, { v: 'glm', t: uiT('engGlm') }]; },
      get: function () { return thEngine; },
      apply: function (v) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ engine: v }); },
      dim: function () { return thMode === 'off'; } },
  ];

  function spRowById(id) {
    for (var i = 0; i < SP_ROWS.length; i++) if (SP_ROWS[i].id === id) return SP_ROWS[i];
    return null;
  }

  /* Scene presets (P0: existing axes only; P2 extends the patch with the
   * motion/ambient rows). Highlight rule mirrors upstream: every patched
   * key must equal its current value (`every`), otherwise no pill lights
   * up. Presets never touch theme or HUD rows. */
  var SP_PRESETS = [
    { id: 'full', lab: 'presetFull',
      patch: { 'zp-sc-beam': 'theme', 'zp-sc-rim': 'prism', 'zp-sc-vial': 'vial' } },
    { id: 'focus', lab: 'presetFocus',
      patch: { 'zp-sc-beam': 'off', 'zp-sc-rim': 'theme', 'zp-sc-vial': 'vial' } },
    { id: 'silent', lab: 'presetSilent',
      patch: { 'zp-sc-beam': 'off', 'zp-sc-rim': 'off', 'zp-sc-vial': 'bar' } },
  ];

  function spApplyPreset(pid) {
    var p = null;
    for (var i = 0; i < SP_PRESETS.length; i++) if (SP_PRESETS[i].id === pid) p = SP_PRESETS[i];
    if (!p) return 'no-preset';
    for (var k in p.patch) {
      var r = spRowById(k);
      if (r) r.apply(p.patch[k]);
    }
    if (typeof spSync === 'function') spSync();
    return 'ok';
  }

  /* folded-head summary: 「theme · fx」 — two segments until the P2 motion
   * axis exists (upstream shows theme · motion · fx). */
  function spSummaryText() {
    var scope = activeScopeName();
    var themeT = scope === 'none' || !THEMES[scope] ? uiT('themeStock')
      : (uiLang === 'zh' && THEMES[scope].zhLabel ? THEMES[scope].zhLabel : THEMES[scope].label.toLowerCase());
    var fx = beamMode !== 'off' && rimMode !== 'off' ? uiT('sumBeamRim')
      : (beamMode !== 'off' ? uiT('sumBeam') : (rimMode !== 'off' ? uiT('sumRim') : uiT('sumSilent')));
    return themeT + ' · ' + fx;
  }

  /* ---- whitelisted preference export / import / reset ------------------
   * normalize() maps any incoming value onto the legal domain (invalid →
   * default, mirroring upstream "illegal values fall back to defaults");
   * read() returns the effective live value for export; apply() routes
   * through the owning module setter so effects land immediately and the
   * storage key stays owned by its module. */
  function spOneOf(v, allowed, dflt) {
    if (typeof v !== 'string') return dflt;
    return allowed.indexOf(v) >= 0 ? v : dflt;
  }
  function spThemeName(v) { return v === 'none' || !!THEMES[v] ? v : 'prism'; }

  var SP_PREFS = [
    { key: '__zprism-theme-scopes', def: { dark: 'prism', light: 'prism' },
      read: function () { return { dark: scopes.dark, light: scopes.light }; },
      normalize: function (v) {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return { dark: 'prism', light: 'prism' };
        return { dark: spThemeName(v.dark), light: spThemeName(v.light) };
      },
      apply: function (n) { setScopeTheme('dark', n.dark); setScopeTheme('light', n.light); } },
    { key: '__zprism-lang', def: 'en',
      read: function () { return uiLang; },
      normalize: function (v) { return spOneOf(v, ['en', 'zh'], 'en'); },
      apply: function (n) { setUiLang(n); } },
    { key: '__zprism-quota-mode', def: 'used',
      read: function () { return quotaMode; },
      normalize: function (v) { return spOneOf(v, ['used', 'remaining'], 'used'); },
      apply: function (n) { setQuotaMode(n); } },
    { key: '__zprism-layer', def: 'top',
      read: function () { return layerMode; },
      normalize: function (v) { return spOneOf(v, ['top', 'normal'], 'top'); },
      apply: function (n) { setLayerMode(n); } },
    { key: '__zprism-beam', def: 'off',
      read: function () { return beamMode; },
      normalize: function (v) { return spOneOf(v, ['off', 'theme', 'quota'], 'off'); },
      apply: function (n) { if (typeof setBeamMode === 'function') setBeamMode(n); } },
    { key: '__zprism-rim', def: 'prism',
      read: function () { return rimMode; },
      normalize: function (v) { return spOneOf(v, ['prism', 'theme', 'off'], 'prism'); },
      apply: function (n) { if (typeof setRimMode === 'function') setRimMode(n); } },
    { key: '__zprism-vial-mode', def: 'vial',
      read: function () { return vialCardMode(); },
      normalize: function (v) { return spOneOf(v, ['vial', 'bar'], 'vial'); },
      apply: function (n) { vialSetCardMode(n); } },
    { key: '__zprism-wb-foldmin', def: 360,
      read: function () { return wbFoldMin; },
      normalize: function (v) {
        var num = Number(v);
        return isFinite(num) ? Math.max(SP_FOLD_MIN, Math.min(SP_FOLD_MAX, Math.round(num))) : 360;
      },
      apply: function (n) { if (typeof wbSetFoldMin === 'function') wbSetFoldMin(n); } },
    { key: '__zprism-hud-hidden', def: false,
      read: function () {
        var hud = document.getElementById('zprism-hud');
        return !!(hud && hud.classList.contains('zp-hidden'));
      },
      normalize: function (v) { return v === true || v === 1 || v === '1'; },
      apply: function (n) {
        if (n && typeof window.__zprism.hide === 'function') window.__zprism.hide();
        else if (!n && typeof window.__zprism.show === 'function') window.__zprism.show();
      } },
    { key: '__zprism-thought-mode', def: 'bilingual',
      read: function () { return thMode; },
      normalize: function (v) { return spOneOf(v, ['off', 'bilingual', 'immersive'], 'bilingual'); },
      apply: function (n) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ mode: n }); } },
    { key: '__zprism-thought-engine', def: 'mt',
      read: function () { return thEngine; },
      normalize: function (v) { return spOneOf(v, ['mt', 'glm'], 'mt'); },
      apply: function (n) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ engine: n }); } },
    { key: '__zprism-omni-linktarget', def: 'panel',
      read: function () { return omniCfg.linkTarget; },
      normalize: function (v) { return spOneOf(v, ['panel', 'external'], 'panel'); },
      apply: function (n) { omniConfigure({ linkTarget: n }); } },
  ];

  /* export: { schema, version, exportedAt, settings } — whitelist only */
  function spExportSettings() {
    var settings = {};
    for (var i = 0; i < SP_PREFS.length; i++) settings[SP_PREFS[i].key] = SP_PREFS[i].read();
    return JSON.stringify({
      schema: SP_EXPORT_SCHEMA,
      version: PRISM_VERSION,
      exportedAt: new Date().toISOString(),
      settings: settings,
    }, null, 2);
  }

  /* deep-copy a plain object dropping __proto__/constructor/prototype keys
   * (JSON.parse defines them as own properties, so Object.keys sees them) */
  var SP_FORBIDDEN_KEY_RE = /__proto__|constructor|prototype/;
  function spSanitizePlain(o, depth) {
    if (!o || typeof o !== 'object' || depth > 2) return null;
    var out = Array.isArray(o) ? [] : {};
    var keys = Object.keys(o);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (SP_FORBIDDEN_KEY_RE.test(k)) continue;
      var val = o[k];
      out[k] = val && typeof val === 'object' ? spSanitizePlain(val, depth + 1) : val;
    }
    return out;
  }

  function spImportSettings(text) {
    if (typeof text !== 'string' || !text.length) return { ok: false, error: 'empty' };
    if (text.length > SP_IMPORT_MAX) return { ok: false, error: 'oversize' };
    var root;
    try { root = JSON.parse(text); } catch (e) { return { ok: false, error: 'parse' }; }
    if (!root || typeof root !== 'object' || Array.isArray(root)) return { ok: false, error: 'shape' };
    var src = root.settings && typeof root.settings === 'object' && !Array.isArray(root.settings)
      ? root.settings : root;
    src = spSanitizePlain(src, 0);
    if (!src) return { ok: false, error: 'shape' };
    var applied = 0, skipped = 0;
    for (var i = 0; i < SP_PREFS.length; i++) {
      var p = SP_PREFS[i];
      if (!(p.key in src)) continue;
      if (SP_FORBIDDEN_KEY_RE.test(p.key)) { skipped++; continue; }
      p.apply(p.normalize(src[p.key]));
      applied++;
    }
    if (!applied) return { ok: false, error: 'no-legal-key', skipped: skipped };
    if (typeof spSync === 'function') spSync();
    return { ok: true, applied: applied, skipped: skipped };
  }

  function spResetSettings() {
    for (var i = 0; i < SP_PREFS.length; i++) {
      var p = SP_PREFS[i];
      p.apply(p.normalize(p.def));
    }
    if (typeof spSync === 'function') spSync();
    return { ok: true, reset: SP_PREFS.length };
  }

