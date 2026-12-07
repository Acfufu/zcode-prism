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
  /* HUD panel width bounds (mirror normalizeHudWidth in app/config-bridge.mjs;
   * config-bridge-test pins the two domains against each other) */
  var SP_HUD_W_MIN = 240;
  var SP_HUD_W_MAX = 360;
  var SP_HUD_W_STEP = 10;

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
    { id: 'zp-sc-lang', tab: 'appearance', kind: 'seg', lab: 'langLabel', dsc: 'langTitle', rebuild: true,
      opts: function () { return [{ v: 'auto', t: uiT('langAuto') }, { v: 'zh', t: '中文' }, { v: 'en', t: 'EN' }]; },
      get: function () { return uiLangPref; }, apply: function (v) { setUiLang(v); } },
    { id: 'zp-sc-customcss', tab: 'appearance', kind: 'switch', lab: 'customCssLab', dsc: 'customCssTitle',
      get: function () { return spCfgGet('customCss') === 'on'; },
      apply: function (v) { spCfgApply('customCss', v ? 'on' : 'off'); } },
    /* font override axes (P3, minimal two-axis; module 19e-fonts.js owns the
     * state/style; kind 'dual' + font marks the dual+input composite control */
    { id: 'zp-sc-font-body', tab: 'appearance', kind: 'dual', font: 'body', lab: 'fontBodyLab', dsc: 'fontBodyTitle',
      opts: function () { return [{ v: 'host', t: uiT('fontHost') }, { v: 'custom', t: uiT('fontCustom') }]; },
      get: function () { return zpFontReadState('body').m; },
      apply: function (v) { zpFontSetMode('body', v); } },
    { id: 'zp-sc-font-code', tab: 'appearance', kind: 'dual', font: 'code', lab: 'fontCodeLab', dsc: 'fontCodeTitle',
      opts: function () { return [{ v: 'host', t: uiT('fontHost') }, { v: 'custom', t: uiT('fontCustom') }]; },
      get: function () { return zpFontReadState('code').m; },
      apply: function (v) { zpFontSetMode('code', v); } },
    /* fx */
    { id: 'zp-sc-motion', tab: 'fx', kind: 'seg', lab: 'motionLabel', dsc: 'motionTitle',
      opts: function () { return [{ v: 'off', t: uiT('motionOff') }, { v: 'subtle', t: uiT('motionSubtle') }, { v: 'full', t: uiT('motionFull') }]; },
      get: function () { return motionLevel; },
      apply: function (v) { if (typeof setMotionLevel === 'function') setMotionLevel(v); } },
    { id: 'zp-sc-ambient', tab: 'fx', kind: 'seg', lab: 'ambientLabel', dsc: 'ambientTitle',
      opts: function () { return [{ v: '0', t: '0%' }, { v: '35', t: '35%' }, { v: '70', t: '70%' }, { v: '100', t: '100%' }]; },
      get: function () { return ambientIntensity; },
      apply: function (v) { if (typeof setAmbientIntensity === 'function') setAmbientIntensity(v); } },
    { id: 'zp-sc-beam', tab: 'fx', kind: 'seg', lab: 'beamLabel', dsc: 'beamTitle',
      opts: function () { return [{ v: 'off', t: uiT('beamOff') }, { v: 'theme', t: uiT('beamTheme') }, { v: 'quota', t: uiT('beamQuota') }]; },
      get: function () { return beamMode; },
      apply: function (v) { if (typeof setBeamMode === 'function') setBeamMode(v); } },
    { id: 'zp-sc-rim', tab: 'fx', kind: 'seg', lab: 'rimLabel', dsc: 'rimTitle',
      opts: function () { return [{ v: 'off', t: uiT('rimOff') }, { v: 'prism', t: uiT('rimPrism') }, { v: 'theme', t: uiT('rimTheme') }]; },
      get: function () { return rimMode; },
      apply: function (v) { if (typeof setRimMode === 'function') setRimMode(v); } },
    { id: 'zp-sc-aura', tab: 'fx', kind: 'switch', lab: 'auraLabel', dsc: 'auraTitle',
      get: function () { return auraMode === 'on'; },
      apply: function (v) { if (typeof setAuraMode === 'function') setAuraMode(v ? 'on' : 'off'); } },
    { id: 'zp-sc-vial', tab: 'fx', kind: 'dual', lab: 'vialModeLabel', dsc: 'vialModeTip',
      opts: function () { return [{ v: 'vial', t: uiT('vialModeVial') }, { v: 'bar', t: uiT('vialModeBar') }]; },
      get: function () { return vialCardMode(); }, apply: function (v) { vialSetCardMode(v); } },
    { id: 'zp-sc-layer', tab: 'fx', kind: 'dual', lab: 'layerLabel', dsc: 'layerTitle',
      opts: function () { return [{ v: 'top', t: uiT('layerTop') }, { v: 'normal', t: uiT('layerNormal') }]; },
      get: function () { return layerMode; }, apply: function (v) { setLayerMode(v); } },
    /* modules */
    /* on = fully hidden (display:none, vanish); off = HUD visible. The pebble
     * (zp-hidden) is NOT this switch's state — it is the HUD's own – button
     * and does not grey this row. Re-toggling on re-enters vanish. */
    { id: 'zp-sc-hide', tab: 'modules', kind: 'switch', lab: 'hideHud', dsc: 'setHideDesc',
      get: function () {
        var hud = document.getElementById('zprism-hud');
        return !!(hud && hud.classList.contains('zp-gone'));
      },
      apply: function (v) {
        var api = window.__zprism;
        if (v && typeof api.vanish === 'function') api.vanish();
        else if (!v && typeof api.show === 'function') api.show();
      } },
    { id: 'zp-sc-quota', tab: 'modules', kind: 'dual', lab: 'quotaLabel', dsc: 'quotaTitle',
      opts: function () { return [{ v: 'used', t: uiT('quotaUsed') }, { v: 'remaining', t: uiT('quotaRem') }]; },
      get: function () { return quotaMode; }, apply: function (v) { setQuotaMode(v); } },
    { id: 'zp-sc-peak', tab: 'modules', kind: 'switch', lab: 'peakBadgeLab', dsc: 'peakBadgeTitle',
      get: function () { return spCfgGet('peakBadge') === 'on'; },
      apply: function (v) { spCfgApply('peakBadge', v ? 'on' : 'off'); } },
    { id: 'zp-sc-unread', tab: 'modules', kind: 'switch', lab: 'unreadLab', dsc: 'unreadTitle',
      get: function () { return spCfgGet('unreadBadge') === 'on'; },
      apply: function (v) { spCfgApply('unreadBadge', v ? 'on' : 'off'); } },
    { id: 'zp-sc-quotaref', tab: 'modules', kind: 'switch', lab: 'quotaRefreshLab', dsc: 'quotaRefreshTitle',
      get: function () { return spCfgGet('quotaRefresh') === 'on'; },
      apply: function (v) { spCfgApply('quotaRefresh', v ? 'on' : 'off'); } },
    { id: 'zp-sc-genfresh', tab: 'modules', kind: 'seg', lab: 'genFreshLab', dsc: 'genFreshTitle',
      opts: function () { return [{ v: '30', t: '30s' }, { v: '90', t: '90s' }, { v: '180', t: '180s' }]; },
      get: function () { return String(spCfgGet('genFreshSeconds')); },
      apply: function (v) { spCfgApply('genFreshSeconds', Number(v)); } },
    { id: 'zp-sc-sandbox', tab: 'modules', kind: 'switch', lab: 'sandboxLab', dsc: 'sandboxTitle',
      get: function () { return spCfgGet('mcpIframe') === 'on'; },
      apply: function (v) { spCfgApply('mcpIframe', v ? 'on' : 'off'); } },
    { id: 'zp-sc-omnimod', tab: 'modules', kind: 'switch', lab: 'omniModLab', dsc: 'omniModTitle',
      get: function () { return spCfgGet('omniModule') === 'on'; },
      apply: function (v) { spCfgApply('omniModule', v ? 'on' : 'off'); } },
    { id: 'zp-sc-omni', tab: 'modules', kind: 'dual', lab: 'omniTargetLab', dsc: 'omniTargetTitle',
      opts: function () { return [{ v: 'panel', t: uiT('omniTargetPanel') }, { v: 'external', t: uiT('omniTargetExternal') }]; },
      get: function () { return omniCfg.linkTarget; },
      apply: function (v) { omniConfigure({ linkTarget: v }); },
      dim: function () { return spCfgGet('omniModule') === 'off' || !omniCfg.enabled; } },
    { id: 'zp-sc-foldmin', tab: 'modules', kind: 'steps', lab: 'foldLabel', dsc: 'foldTitle',
      min: SP_FOLD_MIN, max: SP_FOLD_MAX, step: SP_FOLD_STEP, unit: 'px',
      decLab: 'foldDecTitle', incLab: 'foldIncTitle',
      get: function () { return wbFoldMin; },
      apply: function (v) { if (typeof wbSetFoldMin === 'function') wbSetFoldMin(Number(v)); } },
    /* HUD panel width (v0.22.x): a config-bridge key, not localStorage — the
     * daemon owns it so a hand-edit to config.json survives a profile move.
     * Stepper, no debouncing: 12 clicks are 12 outbox entries, and the daemon
     * folds the batch with Object.assign in order → last value wins. */
    { id: 'zp-sc-hudw', tab: 'modules', kind: 'steps', lab: 'hudWidthLab', dsc: 'hudWidthTitle',
      min: SP_HUD_W_MIN, max: SP_HUD_W_MAX, step: SP_HUD_W_STEP, unit: 'px',
      decLab: 'stepDecTitle', incLab: 'stepIncTitle',
      get: function () { return spCfgGet('hudWidth'); },
      apply: function (v) {
        spCfgApply('hudWidth', Number(v));
        if (typeof hudWidthSync === 'function') hudWidthSync();
      } },
    /* thought */
    { id: 'zp-sc-mode', tab: 'thought', kind: 'seg', lab: 'subLabel', dsc: 'subTitle',
      opts: function () { return [{ v: 'off', t: uiT('subOff') }, { v: 'bilingual', t: uiT('subBi') }, { v: 'immersive', t: uiT('subImm') }]; },
      get: function () { return thMode; },
      apply: function (v) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ mode: v }); } },
    /* subtitle trigger timing (P3, dual): stream = live while thinking
     * streams (legacy behaviour); expand = buffer the raw text only, then
     * translate once the host's thought block is expanded. Greyed out with
     * the engine row while subtitles are off (same dependency). */
    { id: 'zp-sc-trigger', tab: 'thought', kind: 'dual', lab: 'triggerLab', dsc: 'triggerTitle',
      opts: function () { return [{ v: 'stream', t: uiT('trigStream') }, { v: 'expand', t: uiT('trigExpand') }]; },
      get: function () { return thTrigger; },
      apply: function (v) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ trigger: v }); },
      dim: function () { return thMode === 'off'; } },
    { id: 'zp-sc-eng', tab: 'thought', kind: 'dual', lab: 'engLabel', dsc: 'engTitle',
      opts: function () { return [{ v: 'mt', t: uiT('engMt') }, { v: 'glm', t: uiT('engGlm') }]; },
      get: function () { return thEngine; },
      apply: function (v) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ engine: v }); },
      dim: function () { return thMode === 'off'; } },
    { id: 'zp-sc-tmodel', tab: 'thought', kind: 'select', lab: 'tmLab', dsc: 'tmTitle',
      opts: function () {
        return [
          { v: '', t: uiT('tmDefault') },
          { v: 'glm-5.3-flash', t: 'glm-5.3-flash' },
          { v: 'glm-5.3', t: 'glm-5.3' },
          { v: 'glm-5.4', t: 'glm-5.4' },
        ];
      },
      get: function () { var m = spCfgGet('thoughtModel'); return m ? String(m) : ''; },
      apply: function (v) { spCfgApply('thoughtModel', v === '' ? null : String(v)); } },
  ];

  function spRowById(id) {
    for (var i = 0; i < SP_ROWS.length; i++) if (SP_ROWS[i].id === id) return SP_ROWS[i];
    return null;
  }

  /* Scene presets. Highlight rule mirrors upstream: every patched key must
   * equal its current value (`every`), otherwise no pill lights up. Presets
   * never touch theme or HUD rows. P2 extends the patch with the motion and
   * ambient axes (full=100 / subtle=35 / off=0, mirroring upstream). */
  var SP_PRESETS = [
    { id: 'full', lab: 'presetFull',
      patch: { 'zp-sc-motion': 'full', 'zp-sc-ambient': '100', 'zp-sc-beam': 'theme', 'zp-sc-rim': 'prism', 'zp-sc-aura': true, 'zp-sc-vial': 'vial' } },
    { id: 'focus', lab: 'presetFocus',
      patch: { 'zp-sc-motion': 'subtle', 'zp-sc-ambient': '35', 'zp-sc-beam': 'off', 'zp-sc-rim': 'theme', 'zp-sc-aura': false, 'zp-sc-vial': 'vial' } },
    { id: 'silent', lab: 'presetSilent',
      patch: { 'zp-sc-motion': 'off', 'zp-sc-ambient': '0', 'zp-sc-beam': 'off', 'zp-sc-rim': 'off', 'zp-sc-aura': false, 'zp-sc-vial': 'bar' } },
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

  /* folded-head summary: 「theme · motion · fx」 (upstream shows the same
   * three-segment digest; P2 added the motion axis). The fx segment folds in
   * the under-glow state: 「beam+rim+aura」 while the aura is on, nothing
   * appended while off; aura alone (beam/rim off) replaces 「silent」. */
  function spSummaryText() {
    var scope = activeScopeName();
    var themeT = scope === 'none' || !THEMES[scope] ? uiT('themeStock')
      : (uiLang === 'zh' && THEMES[scope].zhLabel ? THEMES[scope].zhLabel : THEMES[scope].label.toLowerCase());
    var motionT = motionLevel === 'off' ? uiT('motionOff')
      : (motionLevel === 'subtle' ? uiT('motionSubtle') : uiT('motionFull'));
    var fx = null;
    if (beamMode !== 'off' && rimMode !== 'off') fx = uiT('sumBeamRim');
    else if (beamMode !== 'off') fx = uiT('sumBeam');
    else if (rimMode !== 'off') fx = uiT('sumRim');
    if (auraMode === 'on') fx = fx ? fx + uiT('sumAuraSuffix') : uiT('sumAura');
    if (!fx) fx = uiT('sumSilent');
    return themeT + ' · ' + motionT + ' · ' + fx;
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

  /* ---- config bridge (P1): the nine daemon-side keys -------------------
   * get() reads the daemon-pushed snapshot (window.__zprism.config
   * .setSnapshot), an optimistic override while a patch is in flight, or
   * the factory default; apply() enqueues a patch into __zprism-cfg-outbox
   * and the daemon (app/config-bridge.mjs — the hard gate) validates,
   * merge-writes config.json (0600, unknown keys/_comment preserved) and
   * acknowledges via __zprism-cfg-ack. Page-side normalization mirrors the
   * documented domain so hand-crafted outbox entries can't wedge the card;
   * the daemon re-validates everything it consumes. */
  var SP_CFG_OUTBOX_KEY = '__zprism-cfg-outbox';
  var SP_CFG_ACK_KEY = '__zprism-cfg-ack';
  var SP_CFG_PENDING_MS = 15000; // no ack within this window → row reports a timeout
  var SP_CFG_OK_SHOW_MS = 4000;  // "saved" hint lifetime in the row description
  var SP_CFG_ERR_SHOW_MS = 6000;
  var spCfgSnap = null;  // daemon-pushed snapshot { key: value } | null
  var spCfgLocal = {};   // optimistic overrides awaiting the ack
  var spCfgPending = {}; // id -> { keys: [...], at }
  var spCfgNotes = {};   // key -> { state: 'ok'|'err', msg, at }

  var SP_CFG_DEFS = [
    { key: 'omniModule', def: 'on', row: 'zp-sc-omnimod', dsc: 'omniModTitle',
      norm: function (v) { return spOneOf(v, ['on', 'off'], 'on'); } },
    { key: 'mcpIframe', def: 'on', row: 'zp-sc-sandbox', dsc: 'sandboxTitle',
      norm: function (v) { return spOneOf(v, ['on', 'off'], 'on'); } },
    { key: 'peakBadge', def: 'on', row: 'zp-sc-peak', dsc: 'peakBadgeTitle',
      norm: function (v) { return spOneOf(v, ['on', 'off'], 'on'); } },
    { key: 'customCss', def: 'off', row: 'zp-sc-customcss', dsc: 'customCssTitle',
      norm: function (v) { return spOneOf(v, ['on', 'off'], 'off'); } },
    { key: 'unreadBadge', def: 'on', row: 'zp-sc-unread', dsc: 'unreadTitle',
      norm: function (v) { return spOneOf(v, ['on', 'off'], 'on'); } },
    { key: 'quotaRefresh', def: 'on', row: 'zp-sc-quotaref', dsc: 'quotaRefreshTitle',
      norm: function (v) { return spOneOf(v, ['on', 'off'], 'on'); } },
    { key: 'genFreshSeconds', def: 90, row: 'zp-sc-genfresh', dsc: 'genFreshTitle',
      norm: function (v) {
        var isNum = typeof v === 'number' ? isFinite(v)
          : (typeof v === 'string' && v.replace(/^\s+|\s+$/g, '') !== '' && isFinite(Number(v)));
        if (!isNum) return 90;
        var n = Number(v), steps = [30, 90, 180], best = 30;
        for (var i = 0; i < steps.length; i++) {
          if (Math.abs(n - steps[i]) <= Math.abs(n - best)) best = steps[i]; // ties snap up
        }
        return best;
      } },
    { key: 'thoughtModel', def: null, row: 'zp-sc-tmodel', dsc: 'tmTitle',
      norm: function (v) {
        if (v == null || v === '') return null; // null = engine default (glm-5.3-flash)
        var s = typeof v === 'string' ? v.replace(/^\s+|\s+$/g, '') : '';
        return /^[A-Za-z0-9._-]{1,64}$/.test(s) ? s : null;
      } },
    { key: 'hudWidth', def: 280, row: 'zp-sc-hudw', dsc: 'hudWidthTitle',
      norm: function (v) {
        var isNum = typeof v === 'number' ? isFinite(v)
          : (typeof v === 'string' && v.replace(/^\s+|\s+$/g, '') !== '' && isFinite(Number(v)));
        if (!isNum) return 280;
        // clamp, do not snap to a 10px stop: inside 240–360 any width is legal
        return Math.min(SP_HUD_W_MAX, Math.max(SP_HUD_W_MIN, Math.round(Number(v))));
      } },
  ];

  function spCfgGet(key) {
    if (key in spCfgLocal) return spCfgLocal[key];
    if (spCfgSnap && key in spCfgSnap) return spCfgSnap[key];
    for (var i = 0; i < SP_CFG_DEFS.length; i++) if (SP_CFG_DEFS[i].key === key) return SP_CFG_DEFS[i].def;
    return null;
  }

  function spCfgNorm(key, v) {
    for (var i = 0; i < SP_CFG_DEFS.length; i++) if (SP_CFG_DEFS[i].key === key) return SP_CFG_DEFS[i].norm(v);
    return undefined; // not a bridge key
  }

  function spCfgEnqueue(patch) {
    var keys = [], k;
    for (k in patch) keys.push(k);
    if (!keys.length) return null;
    var id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    var arr = null;
    try { arr = JSON.parse(localStorage.getItem(SP_CFG_OUTBOX_KEY) || 'null'); } catch (e) {}
    if (!Array.isArray(arr)) arr = [];
    arr.push({ id: id, patch: patch, at: Date.now() });
    if (arr.length > 32) arr = arr.slice(-32);
    try { localStorage.setItem(SP_CFG_OUTBOX_KEY, JSON.stringify(arr)); } catch (e) {}
    for (var j = 0; j < keys.length; j++) {
      k = keys[j];
      spCfgLocal[k] = patch[k];
      delete spCfgNotes[k];
    }
    spCfgPending[id] = { keys: keys, at: Date.now() };
    return id;
  }

  function spCfgApply(key, v) {
    var n = spCfgNorm(key, v);
    if (n === undefined) return 'no-key';
    var p = {};
    p[key] = n;
    spCfgEnqueue(p);
    return 'ok';
  }

  /* bridge receipts: consume __zprism-cfg-ack once per ack timestamp, expire
   * stale pending patches, and prune overrides that now equal the snapshot.
   * This state machine owns the DATA, so it must run whether or not the
   * settings card is mounted: a card closed mid-save would otherwise pin the
   * optimistic override forever and answer a later snapshot with a stale
   * value (or mark a genuinely-saved patch as a timeout on reopen). The
   * card-bound repainting lives in spSyncCfg below. */
  var spCfgAckAt = 0;
  function spCfgSettle() {
    var now = Date.now();
    var changed = false;
    var ack = null;
    try { ack = JSON.parse(localStorage.getItem(SP_CFG_ACK_KEY) || 'null'); } catch (e) {}
    if (ack && ack.results && ack.at && spCfgAckAt !== ack.at) {
      spCfgAckAt = ack.at;
      for (var i = 0; i < ack.results.length; i++) {
        var r = ack.results[i];
        var pend = spCfgPending[r.id];
        if (!pend) continue;
        delete spCfgPending[r.id];
        changed = true;
        for (var j = 0; j < pend.keys.length; j++) {
          var key = pend.keys[j];
          if (r.ok && r.values && key in r.values) {
            spCfgLocal[key] = r.values[key];
            spCfgNotes[key] = { state: 'ok', msg: '', at: now };
          } else {
            delete spCfgLocal[key]; // revert the optimistic override
            spCfgNotes[key] = { state: 'err', msg: r.error || 'error', at: now };
          }
        }
      }
    }
    for (var id in spCfgPending) {
      if (now - spCfgPending[id].at <= SP_CFG_PENDING_MS) continue;
      var keys = spCfgPending[id].keys;
      delete spCfgPending[id];
      changed = true;
      for (var q = 0; q < keys.length; q++) {
        delete spCfgLocal[keys[q]];
        spCfgNotes[keys[q]] = { state: 'err', msg: 'timeout', at: now };
      }
    }
    for (var lk in spCfgLocal) {
      if (spCfgSnap && lk in spCfgSnap && spCfgLocal[lk] === spCfgSnap[lk]) delete spCfgLocal[lk];
    }
    return changed;
  }

  /* Receipts resolved THIS tick repaint the affected controls immediately
   * (spSyncCfg runs after spSyncRow in the spSync pass — without this the
   * revert/saved state would only show one tick later). */
  function spSyncCfg(card) {
    var now = Date.now();
    var changed = spCfgSettle();
    if (changed && typeof spSyncRow === 'function') {
      for (var d2 = 0; d2 < SP_CFG_DEFS.length; d2++) {
        var rr = typeof spRowById === 'function' ? spRowById(SP_CFG_DEFS[d2].row) : null;
        if (rr) spSyncRow(rr);
      }
    }
    for (var d = 0; d < SP_CFG_DEFS.length; d++) {
      var def = SP_CFG_DEFS[d];
      var el = card.querySelector('[data-dsc="' + def.row + '"]');
      if (!el) continue;
      var note = spCfgNotes[def.key];
      var txt = null, err = false, warn = false;
      if (note && note.state === 'err' && now - note.at <= SP_CFG_ERR_SHOW_MS) {
        txt = uiT('cfgSaveFail') + (note.msg ? ' (' + note.msg + ')' : '');
        err = true;
      } else if (note && note.state === 'ok' && now - note.at <= SP_CFG_OK_SHOW_MS) {
        txt = uiT('cfgSaved');
        warn = true;
      } else {
        for (var pid in spCfgPending) {
          if (spCfgPending[pid].keys.indexOf(def.key) >= 0) { txt = uiT('cfgSaving'); warn = true; break; }
        }
      }
      if (txt === null) txt = uiT(def.dsc);
      if (el.textContent !== txt) el.textContent = txt;
      el.classList.toggle('zp-sc-warn', warn);
      el.classList.toggle('zp-sc-err', err);
    }
  }

  var SP_PREFS = [
    { key: '__zprism-theme-scopes', def: { dark: 'prism', light: 'prism' },
      read: function () { return { dark: scopes.dark, light: scopes.light }; },
      normalize: function (v) {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return { dark: 'prism', light: 'prism' };
        return { dark: spThemeName(v.dark), light: spThemeName(v.light) };
      },
      apply: function (n) { setScopeTheme('dark', n.dark); setScopeTheme('light', n.light); } },
    { key: '__zprism-lang', def: 'en',
      read: function () { return uiLangPref; },
      normalize: function (v) { return spOneOf(v, ['auto', 'en', 'zh'], 'en'); },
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
    { key: '__zprism-aura', def: 'off',
      read: function () { return auraMode; },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'off'); },
      apply: function (n) { if (typeof setAuraMode === 'function') setAuraMode(n); } },
    { key: '__zprism-motion', def: 'full',
      read: function () { return motionLevel; },
      normalize: function (v) { return normMotionLevel(v) || 'full'; },
      apply: function (n) { if (typeof setMotionLevel === 'function') setMotionLevel(n); } },
    { key: '__zprism-ambient', def: 100,
      read: function () { return ambientIntensity; },
      normalize: function (v) { var n = normAmbientIntensity(v); return n === null ? 100 : n; },
      apply: function (n) { if (typeof setAmbientIntensity === 'function') setAmbientIntensity(n); } },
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
        return !!(hud && (hud.classList.contains('zp-hidden') || hud.classList.contains('zp-gone')));
      },
      normalize: function (v) { return v === true || v === 1 || v === '1'; },
      apply: function (n) {
        if (n && typeof window.__zprism.hide === 'function') window.__zprism.hide();
        else if (!n && typeof window.__zprism.show === 'function') window.__zprism.show();
      } },
    { key: '__zprism-thought-mode', def: 'off',
      read: function () { return thMode; },
      normalize: function (v) { return spOneOf(v, ['off', 'bilingual', 'immersive'], 'off'); },
      apply: function (n) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ mode: n }); } },
    { key: '__zprism-thought-engine', def: 'mt',
      read: function () { return thEngine; },
      normalize: function (v) { return spOneOf(v, ['mt', 'glm'], 'mt'); },
      apply: function (n) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ engine: n }); } },
    { key: '__zprism-thought-trigger', def: 'stream',
      read: function () { return thTrigger; },
      normalize: function (v) { return spOneOf(v, ['stream', 'expand'], 'stream'); },
      apply: function (n) { if (typeof __zpApi !== 'undefined' && __zpApi.thought) __zpApi.thought.set({ trigger: n }); } },
    { key: '__zprism-omni-linktarget', def: 'panel',
      read: function () { return omniCfg.linkTarget; },
      normalize: function (v) { return spOneOf(v, ['panel', 'external'], 'panel'); },
      apply: function (n) { omniConfigure({ linkTarget: n }); } },
    /* P3 font override axes: values are {"m":"host"|"custom","v":"<stack>"}
     * objects; zpFontNormState (19e) folds any illegal shape back to the
     * host default and zpFontApplyState lands it live + persists */
    { key: '__zprism-font-body', def: { m: 'host', v: '' },
      read: function () { return zpFontReadState('body'); },
      normalize: function (v) { return zpFontNormState(v); },
      apply: function (n) { zpFontApplyState('body', n); } },
    { key: '__zprism-font-code', def: { m: 'host', v: '' },
      read: function () { return zpFontReadState('code'); },
      normalize: function (v) { return zpFontNormState(v); },
      apply: function (n) { zpFontApplyState('code', n); } },
    /* P1 bridge keys: config.json through the outbox (daemon re-validates).
     * Import/reset batch them into ONE outbox patch so a single daemon
     * consumption applies the whole snapshot atomically. */
    { key: 'omniModule', bridge: true, def: 'on',
      read: function () { return spCfgGet('omniModule'); },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'on'); },
      apply: function (n) { var p = {}; p.omniModule = n; spCfgEnqueue(p); } },
    { key: 'mcpIframe', bridge: true, def: 'on',
      read: function () { return spCfgGet('mcpIframe'); },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'on'); },
      apply: function (n) { var p = {}; p.mcpIframe = n; spCfgEnqueue(p); } },
    { key: 'peakBadge', bridge: true, def: 'on',
      read: function () { return spCfgGet('peakBadge'); },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'on'); },
      apply: function (n) { var p = {}; p.peakBadge = n; spCfgEnqueue(p); } },
    { key: 'customCss', bridge: true, def: 'off',
      read: function () { return spCfgGet('customCss'); },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'off'); },
      apply: function (n) { var p = {}; p.customCss = n; spCfgEnqueue(p); } },
    { key: 'unreadBadge', bridge: true, def: 'on',
      read: function () { return spCfgGet('unreadBadge'); },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'on'); },
      apply: function (n) { var p = {}; p.unreadBadge = n; spCfgEnqueue(p); } },
    { key: 'quotaRefresh', bridge: true, def: 'on',
      read: function () { return spCfgGet('quotaRefresh'); },
      normalize: function (v) { return spOneOf(v, ['on', 'off'], 'on'); },
      apply: function (n) { var p = {}; p.quotaRefresh = n; spCfgEnqueue(p); } },
    { key: 'genFreshSeconds', bridge: true, def: 90,
      read: function () { return spCfgGet('genFreshSeconds'); },
      normalize: function (v) { return spCfgNorm('genFreshSeconds', v); },
      apply: function (n) { var p = {}; p.genFreshSeconds = n; spCfgEnqueue(p); } },
    { key: 'thoughtModel', bridge: true, def: null,
      read: function () { return spCfgGet('thoughtModel'); },
      normalize: function (v) { return spCfgNorm('thoughtModel', v); },
      apply: function (n) { var p = {}; p.thoughtModel = n; spCfgEnqueue(p); } },
    { key: 'hudWidth', bridge: true, def: 280,
      read: function () { return spCfgGet('hudWidth'); },
      normalize: function (v) { return spCfgNorm('hudWidth', v); },
      apply: function (n) {
        var p = {}; p.hudWidth = n; spCfgEnqueue(p);
        if (typeof hudWidthSync === 'function') hudWidthSync();
      } },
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
    var applied = 0, skipped = 0, bridgePatch = null;
    for (var i = 0; i < SP_PREFS.length; i++) {
      var p = SP_PREFS[i];
      if (!(p.key in src)) continue;
      if (SP_FORBIDDEN_KEY_RE.test(p.key)) { skipped++; continue; }
      var n = p.normalize(src[p.key]);
      if (p.bridge) {
        if (!bridgePatch) bridgePatch = {};
        bridgePatch[p.key] = n;
      } else {
        p.apply(n);
      }
      applied++;
    }
    if (bridgePatch) spCfgEnqueue(bridgePatch); // one daemon consumption for the whole import
    if (!applied) return { ok: false, error: 'no-legal-key', skipped: skipped };
    if (typeof spSync === 'function') spSync();
    return { ok: true, applied: applied, skipped: skipped };
  }

  function spResetSettings() {
    var bridgePatch = {};
    for (var i = 0; i < SP_PREFS.length; i++) {
      var p = SP_PREFS[i];
      var n = p.normalize(p.def);
      if (p.bridge) bridgePatch[p.key] = n;
      else p.apply(n);
    }
    if (Object.keys(bridgePatch).length) spCfgEnqueue(bridgePatch);
    if (typeof spSync === 'function') spSync();
    return { ok: true, reset: SP_PREFS.length };
  }

