  var LS_THEME_KEY = '__zprism-theme'; // legacy v0.2 single-preset key (migrated)
  var LS_SCOPES_KEY = '__zprism-theme-scopes'; // { dark: name|'none', light: name|'none' }
  var LS_HUD_POS_KEY = '__zprism-hud-pos';
  var LS_HUD_HIDDEN_KEY = '__zprism-hud-hidden';
  var LS_HUD_GONE_KEY = '__zprism-hud-gone'; // fully hidden (display:none) via the settings switch
  var LS_WB_FOLDMEMO_KEY = '__zprism-wb-foldmemo'; // content-signature fold memory (v0.4.2)
  var LS_WB_FOLDMIN_KEY = '__zprism-wb-foldmin'; // adjustable fold threshold, px (v0.4.2)
  var LS_LANG_KEY = '__zprism-lang'; // UI language pref: 'auto' | 'en' | 'zh' (v0.12.0, auto in v0.18.0)
  var LS_QUOTA_MODE_KEY = '__zprism-quota-mode'; // quota counter: 'used' | 'remaining' (v0.12.0)
  var LS_LAYER_KEY = '__zprism-layer'; // ambient floating layer: 'top' | 'normal' (v0.12.5)
  var LS_BEAM_KEY = '__zprism-beam'; // composer working beam: 'off' | 'theme' | 'quota' (v0.15.0)
  var LS_RIM_KEY = '__zprism-rim'; // composer cursor prism rim: 'prism' | 'theme' | 'off'
  var LS_MOTION_KEY = '__zprism-motion'; // motion level: 'full' | 'subtle' | 'off' (v0.18.0)
  var LS_AMBIENT_KEY = '__zprism-ambient'; // fx intensity: 0 | 35 | 70 | 100 (v0.18.0)
  var LS_AURA_KEY = '__zprism-aura'; // composer persistent under-glow: 'on' | 'off' (default off)
  var LS_DRAFT_KEY = '__zprism-pending-drafts'; // composer draft guard across gentle restarts (v0.15.0)
  var LS_VIAL_MODE_KEY = '__zprism-vial-mode'; // popover vial display mode: 'vial' (default) | 'bar'
  var LS_START_PLAN_KEY = '__zprism-start-plan'; // last Start Plan balance reading {v:1, at, d} (08n): account figures, not a pref — disclosed in SECURITY.md, never exported
  var DRAFT_TTL_MS = 15 * 60 * 1000;
  var DOC_BOOT_ID = window.__zpDocId || (window.__zpDocId = 'doc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8));
  /* demoted z-index for ambient floats in 'normal' layer mode: must sit above
   * host page content yet below host overlays (menus/modals/command palette —
   * measured live against the real host). Relative order of the ambient trio
   * mirrors the top tier: HUD > vial > wb trigger. Summoned surfaces (vial
   * pop, wb outline, omni panel/menu/toast, thought subs) always stay top. */
  var ZP_LAYER_NORMAL_Z = 40;
  /* v0.12.6: region-aware console link. Fallback below is the zai registry
   * link; the daemon pushes the real one per dataPayloadFor (usageConsoleUrl,
   * region resolved from the host's coding-plan entitlement cache — bigmodel
   * accounts get https://bigmodel.cn/coding-plan/team/plans). */
  var USAGE_URL = 'https://z.ai/manage-apikey/subscription';
  var usageUrl = USAGE_URL;

