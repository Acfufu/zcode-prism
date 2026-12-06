  /* ---- HUD ---------------------------------------------------------- */
  var fmt = function (n) {
    if (n == null || isNaN(n)) return '–';
    if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(Math.round(n));
  };
  var fmtTps = function (n) {
    if (n == null || !isFinite(n) || n <= 0) return null;
    return Number(n).toFixed(1) + ' t/s';
  };
  var fmtMs = function (ms) {
    if (ms == null || !isFinite(ms) || ms < 0) return null;
    return ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : Math.round(ms) + 'ms';
  };
  var fmtDurHuman = function (ms) {
    if (ms == null || !isFinite(ms) || ms <= 0) return uiLang === 'zh' ? '不足 1 分钟' : '<1m';
    var s = Math.round(ms / 1000);
    var d = Math.floor(s / 86400);
    var h = Math.floor((s % 86400) / 3600);
    var m = Math.floor((s % 3600) / 60);
    if (uiLang === 'zh') {
      if (d > 0) return d + ' 天 ' + h + ' 小时';
      if (h > 0) return h + ' 小时 ' + m + ' 分';
      if (m > 0) return m + ' 分钟';
      return '不足 1 分钟';
    }
    if (d > 0) return d + 'd ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm';
    return '<1m';
  };
  var fmtAgoHuman = function (ms) {
    if (ms == null || !isFinite(ms) || ms < 0) return '–';
    var s = Math.floor(ms / 1000);
    if (uiLang === 'zh') {
      if (s < 60) return s + ' 秒前';
      var m = Math.floor(s / 60);
      if (m < 60) return m + ' 分钟前';
      var h = Math.floor(m / 60);
      if (h < 24) return h + ' 小时前';
      return Math.floor(h / 24) + ' 天前';
    }
    if (s < 60) return s + 's ago';
    var me = Math.floor(s / 60);
    if (me < 60) return me + 'm ago';
    var he = Math.floor(me / 60);
    if (he < 24) return he + 'h ago';
    return Math.floor(he / 24) + 'd ago';
  };
  /* ---- UI i18n & quota counter mode (v0.12.0) ------------------------- */
  var UI_I18N = {
    en: {
      settingsTitle: 'settings',
      collapseTitle: 'collapse',
      expandTitle: 'expand',
      waitData: 'waiting for data…',
      noData: 'no data',
      errDb: 'SQLite read error',
      errQuota: 'Quota fetch failed',
      quotaRowUsedTitle: 'used quota',
      quotaRowRemTitle: 'remaining quota',
      row5h: '5H',
      rowWeek: 'WEEK',
      rowMcp: 'MCP DAY',
      rowReset: 'RESET',
      rowToday: 'TODAY',
      rowSpeed: 'SPEED',
      rowEffort: 'EFFORT',
      inTok: 'in ',
      outTok: 'out ',
      cacheTok: 'cache ',
      reqUnit: ' req',
      ttft: 'TTFT ',
      speedAvgTip: 'session avg ',
      speedLastTip: 'last ',
      speedTurnsTip: ' turns',
      speedSubTip: 'subagents ',
      syncNow: 'sync now',
      syncAgoPrefix: 'sync ',
      syncAgoSuffix: 's ago',
      effortTipPrefix: 'thinking effort · ',
      effortTipSuffix: ' (host-native slider bridge; click to cycle)',
      scopeDark: 'dark',
      scopeLight: 'light',
      themeStock: 'stock',
      foldLabel: 'fold',
      foldTitle: 'code fold threshold (rendered height)',
      foldDecTitle: 'lower fold threshold',
      foldIncTitle: 'raise fold threshold',
      quotaLabel: 'quota',
      quotaTitle: 'quota counter: used (count-up) / left (count-down)',
      quotaUsed: 'used',
      quotaRem: 'left',
      quotaUsedTitle: 'count-up: show used / limit',
      quotaRemTitle: 'count-down: show remaining % and left / limit',
      layerLabel: 'layer',
      layerTitle: 'floating layer: top (default, above host overlays) / normal (host overlays can cover)',
      layerTop: 'top',
      layerNormal: 'normal',
      layerTopTitle: 'always on top: HUD & context vial float above host dialogs/menus',
      layerNormalTitle: 'normal: host dialogs/menus can cover HUD & vial (summoned panels stay on top)',
      langLabel: 'lang',
      langTitle: 'UI language (HUD, vial capsule & this settings card): follow system / 中文 / EN',
      langAuto: 'auto',
      subLabel: 'subs',
      subTitle: 'thinking subtitles: bilingual / immersive / off',
      subModeTitle: 'thinking subtitles: click to cycle bilingual → immersive → off',
      subOff: 'off',
      subBi: 'bilingual',
      subImm: 'immersive',
      engLabel: 'engine',
      engTitle: 'subtitle engine: MT (free) / GLM (plan quota)',
      engBtnTitle: 'translation engine: MT = free machine translation, GLM = coding-plan model',
      engMt: 'MT',
      engGlm: 'GLM',
      triggerLab: 'trigger',
      triggerTitle: 'when to translate: stream = live subtitles while thinking streams; expand = buffer silently during the stream, translate only when the thought block is expanded',
      trigStream: 'stream',
      trigExpand: 'expand',
      beamLabel: 'beam',
      beamTitle: 'composer working beam (opt-in): off / theme color / quota color',
      beamOff: 'off',
      beamTheme: 'theme',
      beamQuota: 'quota',
      beamOffTitle: 'disable composer working beam (0 GPU)',
      beamThemeTitle: 'use active theme brand color (--color-brand)',
      beamQuotaTitle: 'follow 5H/weekly quota threshold color',
      rimLabel: 'rim',
      rimTitle: 'cursor-following composer border glow: prism / theme / off',
      rimOff: 'off',
      rimPrism: 'prism',
      rimTheme: 'theme',
      rimOffTitle: 'disable cursor border glow (0 GPU)',
      rimPrismTitle: 'iridescent prism spectrum following cursor',
      rimThemeTitle: 'follow active theme brand color (--color-brand)',
      auraLabel: 'aura',
      auraTitle: 'Persistent static under-glow beneath the composer, sharing the beam color source. Alpha budget: beam ×0.66 · aura ×0.42 × fx intensity (0% kills both).',
      hideHud: 'hide HUD',
      showHudTitle: 'show HUD',
      /* native settings page card (upstream-aligned) */
      setTitle: 'PRISM optics suite',
      setDesc: 'Theme, HUD, composer beam & rim, thought subtitles — changes apply live.',
      setThemeDarkDesc: 'PRISM theme preset for the host dark appearance ("stock" keeps the host palette).',
      setThemeLightDesc: 'PRISM theme preset for the host light appearance ("stock" keeps the host palette).',
      motionLabel: 'motion',
      motionTitle: 'interaction motion: full / subtle (beam slows, rim fades) / off (beam & rim park, vial renders static)',
      motionFull: 'full',
      motionSubtle: 'subtle',
      motionOff: 'off',
      ambientLabel: 'fx intensity',
      ambientTitle: 'global optical intensity multiplied into the beam, rim and vial glow; 0 = zero GPU',
      setHideDesc: 'Fully hide the HUD (invisible). Bring it back: turn this switch off in Settings → PRISM.',
      hideHudTitle: 'Hide the HUD (gem pebble); click the pebble to restore.',
      /* settings center: tabs, presets, summary, config footnote, about */
      tabAppearance: 'appearance',
      tabFx: 'effects',
      tabModules: 'modules',
      tabThought: 'subtitles',
      tabConfig: 'config & about',
      tabAll: 'all',
      grpAppearance: 'appearance & layout',
      grpFx: 'optical effects',
      grpModules: 'function modules',
      grpThought: 'thought subtitles',
      grpConfig: 'config & about',
      presetLab: 'presets',
      presetFull: 'full effects',
      presetFocus: 'focus coding',
      presetSilent: 'silent & save',
      sumBeam: 'beam',
      sumRim: 'rim',
      sumBeamRim: 'beam+rim',
      sumAura: 'aura',
      sumAuraSuffix: '+aura',
      sumSilent: 'silent',
      lightScopeWarn: 'dark mode is active — applies once you switch to the light theme',
      cfgLab: 'config backup & reset',
      cfgDesc: 'Export covers the whitelisted keys only — the preference keys plus the seven config.json bridge keys — never the gateway token, composer drafts or thought caches. Import accepts the same schema (≤64KB); unknown keys are dropped and illegal values fall back to defaults.',
      cfgExport: 'export JSON',
      cfgImport: 'import restore',
      cfgReset: 'restore defaults',
      cfgCopy: 'copy',
      cfgApply: 'apply',
      cfgCopied: 'copied to clipboard',
      cfgCopyFail: 'copy failed — select the text and copy manually',
      cfgImportHint: 'paste an exported PRISM settings JSON, then press apply',
      cfgImportOk: 'applied {n} legal keys',
      cfgBad: 'invalid PRISM settings JSON',
      cfgOversize: 'rejected: larger than 64KB',
      cfgNone: 'no legal keys found in the payload',
      cfgResetDone: 'preferences restored to defaults',
      /* P1 config bridge: receipts + the seven config.json rows */
      cfgSaving: 'saving… (writing config.json)',
      cfgSaved: 'saved to config.json',
      cfgSaveFail: 'save failed',
      customCssLab: 'custom.css',
      customCssTitle: 'Hot-reload ~/Library/Application Support/zcode-prism/custom.css into host & sandbox iframes (≤256KB, non-symlink).',
      fontBodyLab: 'body font',
      fontBodyTitle: 'Override the host UI font (--font-sans) with a custom stack. KaTeX formula fonts are kept; PRISM floating chrome (HUD etc.) intentionally does not follow.',
      fontCodeLab: 'code font',
      fontCodeTitle: 'Override the host code font (--font-mono) with a custom stack. KaTeX formula fonts are kept.',
      fontHost: 'host',
      fontCustom: 'custom',
      fontInputPh: 'font stack, e.g. "SF Pro", system-ui, sans-serif',
      fontErrInvalid: 'invalid font stack — letters, digits, spaces, , - _ . quotes, parens only; ≤160 chars',
      peakBadgeLab: 'peak badges',
      peakBadgeTitle: 'Peak/off-peak reference credit & multiplier pills on Coding Plan GLM rows in the model selector.',
      unreadLab: 'unread title badge',
      unreadTitle: 'Prefix the window title with (N) when an agent turn completes while ZCode is unfocused; clears on focus.',
      quotaRefreshLab: 'manual quota refresh',
      quotaRefreshTitle: 'Adds a ↻ button to the context/quota popover that force-refreshes the 5h/weekly quota and reset cards; opening the popover also re-checks when the snapshot is older than 60s.',
      genFreshLab: 'generating window',
      genFreshTitle: 'How long HUD lanes and the TPS dashboard keep a session lit as "generating" after its last completed turn (tool phases stream no rows, so the flag rides the last completion). 30s flips off fast; 180s keeps long tool runs lit.',
      sandboxLab: 'sandbox theme sync',
      sandboxTitle: 'Sync active theme tokens into zcode-sandbox:// MCP App / Gen UI iframes.',
      omniModLab: 'Omni links',
      omniModTitle: 'Local streaming gateway + bare URL/path link activation (workbench viewer, context menu, open-with). Turning it off stops the gateway; the card can turn it back on.',
      tmLab: 'GLM subtitle model',
      tmTitle: 'Model for the GLM subtitle translation engine (coding plan quota). Default = glm-5.3-flash with thinking disabled.',
      tmDefault: 'default (glm-5.3-flash)',
      thDiagTitle: 'channel diagnostics',
      thDiagIdle: 'expand to check',
      thDiagProbing: 'probing gateway…',
      thDiagBadgeOk: 'OK',
      thDiagBadgeAuth: '401 auth',
      thDiagBadgeUnreach: 'unreachable',
      thDiagBadgeOff: 'disabled',
      thDiagOk: 'gateway reachable',
      thDiagAuth: 'authentication failed (HTTP 401)',
      thDiagUnreach: 'gateway unreachable',
      thDiagDisabled: 'gateway disabled (Omni module is off)',
      thDiagReprobe: 're-probe',
      thDiagStatSeg: 'segments',
      thDiagStatReq: 'requests',
      thDiagStatCache: 'cache hits',
      thDiagStatFails: 'failures',
      thDiagStatChars: 'chars',
      thDiagStatSkip: 'skipped',
      thDiagLastErr: 'last error',
      thDiagNone: 'none',
      thDiagLines: 'recent lines',
      thDiagNoLines: 'no translated lines yet',
      aboutBuilt: 'build',
      aboutRepoLab: 'repo',
      aboutDocLab: 'docs',
      aboutLicense: 'GPL-3.0 · clean-room implementation: upstream studied for mechanism only, zero code copied',
      aboutCredits: 'credits: the upstream Obsidian Prism settings center for the interaction reference',
      vialModeLabel: 'vial card',
      omniTargetLab: 'link opening',
      omniTargetTitle: 'Where Omni link hits open: in-workbench viewer panel or the system browser.',
      omniTargetPanel: 'workbench panel',
      omniTargetExternal: 'external browser',
      vialTitleInit: 'context usage',
      vialCompacted: 'context compacted · next turn refreshes',
      vialEmpty: 'no completed turn yet in this session',
      vialCtxPrefix: 'context ',
      vialHead: 'CONTEXT',
      vialSession: 'session',
      vialDraft: 'draft',
      vialCompactedSub: 'compacted · next turn refreshes the fill',
      vialFollowSub: 'following current session · capacity configurable',
      vialUsageLink: 'official usage console ↗',
      vialFill: 'fill',
      vialInput: 'input',
      vialOutput: 'output',
      vialCacheRw: 'cache r/w',
      vialAvgSpeed: 'avg speed',
      vialLastTurn: 'last turn',
      vialPeakSpeed: 'peak speed',
      vialTtft: 'TTFT',
      vialSubagents: 'subagents',
      vialSubActive: 'subagent active',
      vialSparkTurnsPrefix: 'recent ',
      vialSparkTurnsSuffix: ' turns',
      vialCacheClearedTip: 'cache cleared ',
      vialCacheDroppedTip: 'cache dropped ',
      vialCacheGapTip: ' · gap ',
      vialCacheClearedBadge: 'cache 0%',
      vialCacheDroppedBadge: 'cache drop',
      vialLastTurnAt: ' · last turn ',
      vialEstSub: 'current session · last request estimate',
      vialCtxTitle: 'Context window',
      vialUsedWord: 'used',
      vialLeftWord: 'left',
      vialTabQuota: 'quota',
      vialTabTrend: 'trend',
      vialTabCache: 'cache',
      vialTabProvider: 'provider',
      vialSessLab: 'this session',
      vialSessEmpty: 'no completed turns yet',
      vialSessIn: 'in {n} (cached {c})',
      vialSessOut: 'out',
      vialSessTurns: 'turns',
      vialSessSubag: ' (subagents)',
      vialSessCompacted: 'kept across compaction',
      vialSessKIn: 'INPUT',
      vialSessKCache: 'CACHED',
      vialSessKOut: 'OUTPUT',
      vialSessKTurns: 'TURNS',
      vialHitTurnsSuffix: ' turns (hit)',
      vialHitCum: 'avg hit rate',
      vialHitLast: 'last hit',
      vialHitMinRow: 'floor',
      vialHitMin: 'min',
      vialHitLegendInst: 'last 14 turns',
      vialHitLegendCum: 'session avg',
      vialEvtCleared: 'cache cleared',
      vialEvtDropped: 'cache dropped',
      vialEvtCold: 'cache cold start',
      vialEvtColdIdle: 'idle {t}',
      vialEvtColdRecompute: 'full recompute {n} tok',
      vialEvtColdWarm: 're-warmed {h}%',
      vialEvtColdSwitchCache: 'cache is per-model',
      vialEvtMore: 'events',
      vialEvtPopFoot: 'latest {n} events only · older ones live on the sparkline',
      vialEvtSwitch: 'model re-warm',
      vialEvtWarming: 're-warming',
      vialEvtRecoverNext: 'recovered next turn',
      vialEvtClean: 'no cache events',
      vialEvtCleanSub: 'hit rate steady across recent turns',
      vialEvtOpenTip: ' · click for cache tab',
      provBadgeThird: '3rd-party',
      provBadgeApiKey: 'API Key',
      provRowProvider: 'provider',
      provRowProtocol: 'protocol',
      provRowCap: 'context limit',
      provRowSession: 'session total',
      provCapConfig: 'config',
      provCapOverride: 'override',
      provCapDefault: 'default',
      provNoPlanNotePrefix: 'Served by ',
      provNoPlanNoteSuffix: ' — does not consume BigModel Coding Plan quota.',
      bgqTriggerPrefix: 'BigModel plan',
      bgqTriggerHint: 'bg quota',
      bgqTriggerOpen: 'open',
      bgqCardTitle: 'CODING PLAN · BG QUOTA',
      bgqCardNotePrefix: 'Excluded from current ',
      bgqCardNoteSuffix: ' model · account balance only',
      bgqCloseTip: 'Close floating quota card',
      vialModeVial: 'Vial',
      vialModeBar: 'Bar',
      vialModeTip: 'Toggle optical vial / slim bar view',
      vialGearTip: 'PRISM settings (works while HUD is minimized)',
      vialQuotaRefreshTip: 'Refresh quota & reset cards now',
      vialQuotaRefreshBusy: 'Refreshing quota…',
      vialQuotaRefreshDone: 'Quota refreshed',
      vialQuotaRefreshFail: 'Refresh failed — try again in a moment',
      brkTitle: 'context sources',
      brkMessages: 'messages',
      brkInjections: 'runtime injections',
      brkSysSchemas: 'system & tool schemas',
      brkToolIo: 'tool calls & results',
      brkUnrecorded: 'earlier (not recorded)',
      brkSystemTools: 'system tools',
      brkMcpTools: 'MCP tools',
      caWastePill: 'tools {unused}/{total} unused · ~{tok}/turn',
      caWasteCleanPill: '{total} tools all used',
      caWastePurgedPill: 'tool audit · rollout purged',
      caInjPill: 'injections {n} ({g} types) · ~{tok}',
      caCardTitle: 'CONTEXT AUDIT',
      caTabWaste: 'Tool Schemas',
      caTabInject: 'Injections',
      caCloseTip: 'close (no Escape key)',
      caWasteSum: '{unused}/{total} never called · ~{tok}/turn wasted',
      caWasteTot: 'all schemas ~{tok}',
      caSortWaste: 'waste first',
      caSortSize: 'size',
      caSortCalls: 'calls',
      caOnlyUnused: 'unused (×0)',
      caUnusedTag: '×0 unused',
      caBadgeMcp: 'MCP',
      caBadgeBuiltin: 'built-in',
      caPurgedTitle: 'Model I/O rollout not found for this session',
      caPurgedHint: 'ZCode keeps rollout files for only the latest ~3 sessions by default. Only recorded tool call counts are shown:',
      caWasteEmpty: 'No unused tool schemas in this view.',
      caInjSum: '{n} runtime injections · ~{tok} total',
      caInjSource: 'source: synthetic parts',
      caInjGrouped: 'grouped',
      caInjTimeline: 'recent',
      caInjRepeated: '×{n} repeat',
      caInjExpandTip: 'click any row to inspect the injected snippet',
      caInjEmpty: 'No runtime injections recorded in scanned parts.',
      caCatSkills: 'Skill catalog',
      caCatInstructions: 'Project instructions',
      caCatDeferred: 'Deferred tool index',
      caCatSubagents: 'Subagent catalog',
      caCatTodo: 'TodoWrite nudge',
      caCatProgress: 'Progress nudge',
      caCatEnv: 'Environment info',
      caCatGit: 'Git status',
      caCatModel: 'Model identity',
      caCatDate: 'Current date',
      caCatOther: 'Runtime reminder',
      caOpenInspector: 'Context Inspector ›',
      caOpenInspectorTip: 'Open Omni Context Inspector for turn-by-turn growth, buckets & diff',
      caInspectorPill: 'Inspector ◫',
      caNoSessionToast: 'No active session ID for Context Inspector',
      vialMark80: '80% warning mark',
      vialBadgeOk: 'healthy',
      vialBadgeMid: 'moderate',
      vialBadgeBad: 'tight',
      /* compaction badge + panel (v0.21) */
      cmpBadgeIdle: '/compact',
      cmpBadgeWarn: '/compact {pct}%',
      cmpBadgeBusy: '/compact compacting…',
      cmpBadgeDonePrefix: '✓ compacted ',
      cmpBadgeDoneArrow: '→',
      cmpPanelTitle: 'compaction panel',
      cmpThresholdLab: 'auto-compact threshold (host value · read-only)',
      cmpThresholdHint: '{tok} tok = {win} window × {pct}% · from the latest compaction row autoCompactThreshold',
      cmpThresholdNone: 'no compaction recorded yet in this session — host threshold unknown',
      cmpWarnLineLab: 'compaction warn line',
      cmpWarnLineHint: 'visual-only vial mark + badge tint; does not affect the host',
      cmpHistoryLab: 'compaction history',
      cmpHistorySession: 'this session · {n} in the last 4h',
      cmpHistoryAll: 'all sessions · newest first',
      cmpHistoryEmpty: 'no compaction in this session yet',
      cmpEvtAuto: 'auto compact',
      cmpEvtManual: 'manual /compact',
      cmpEvtReactive: 'reactive compact (context overflow)',
      cmpEvtPartial: 'partial compact',
      cmpEvtMemory: 'session-memory compact',
      cmpEvtRunning: 'compacting…',
      cmpEvtReasonCtx: 'trigger: context limit',
      cmpEvtReasonOther: 'trigger: {reason}',
      cmpEvtMsgsSuffix: ' turns summarized',
      cmpMoreLink: 'all compactions · {n} ›',
      cmpPanelClose: 'close (no Escape key)',
      /* C-case submit flow (v0.21.1): badge → confirm card, panel CTA → inline bar */
      cmpSubmitTitle: 'compact context',
      cmpSubmitBody: 'Used {used} of {total}. The conversation history will be summarized to free context window space; usage drops afterwards.',
      cmpSubmitBodyPlain: 'The conversation history will be summarized to free context window space; usage drops afterwards.',
      cmpSubmitHint: 'Compaction usually takes 2–4 minutes with no progress indicator. Don\'t send new messages or stop during it — that cancels it.',
      cmpSubmitConfirm: 'Compact',
      cmpSubmitCancel: 'Cancel',
      cmpSubmitErrBusy: 'A reply is being generated; wait for it to finish before compacting',
      cmpSubmitErrSend: 'Send button is unavailable right now (a reply may be running)',
      cmpSubmitErrDraft: 'The composer has an unsent draft; send or clear it before compacting',
      cmpSubmitErrChannel: 'No available submit channel (ZCode desktop required)',
      cmpSubmitErrRetry: 'Submit failed; please try again',
      cmpSubmitPanelLink: 'open compaction panel ›',
      cmpSubmitCta: 'compact context',
      cmpSubmitInlineAsk: 'Compact the current conversation history? Compaction takes 2–4 minutes with no progress feedback; do not send new messages or stop during it.',
      cmpSubmitInlineOk: 'confirm compact',
      cmpSubmitBusy: 'submitted, compacting…',
      vialModelLab: 'model',
      vialCacheHit: 'cache',
      vialDockRingTip: 'open context & quota panel',
      resetCard5h: '5H RESET CARD',
      resetCardWeek: 'WEEKLY RESET CARD',
      resetExpiresAt: 'expires at',
      resetNearestAt: 'next expiry',
      resetCountdown: 'expires in',
      resetNearestIn: 'next in',
      resetExpired: 'expired',
      resetNoExpiry: 'no expiry',
      resetAllCards: 'all cards',
      resetMoreSuffix: ' more',
      resetNoExpiryCountSuffix: ' no expiry',
      quotaFcExhaustPrefix: 'exhausts in ~',
      quotaFcExhaustSuffix: '',
      quotaFcPacePrefix: 'at current pace, ~',
      quotaFcPaceSuffix: '% by reset',
      quotaFcIdle: 'no usage in this window',
      hudSubToday: 'subagents ',
      hudLanesLab: 'session speed',
      hudLanesOpen: 'dashboard',
      hudLanesEmpty: 'no sessions in 24h',
      hudLanesNone: 'no sessions generating',
      dashPoolEmpty: 'no sessions in this view',
      laneSegsSuffix: ' segs',
      laneCumSuffix: ' · ',
      laneSwarmTip: 'subagent swarm: ',
      swarmOf: '/',
      swarmUnit: ' swarm',
      dashTitle: 'token speed · per session',
      dashLive: 'live',
      dashChip24h: 'sessions (24h)',
      dashChipGen: 'generating',
      dashChipActive: 'active (<10min)',
      dashChipCum: 'cumulative output',
      dashPoolLab: 'session lanes',
      dashBigSuffix: 'tok/s · last segment',
      dashMetaPeak: 'peak ',
      dashMetaSwarm: ' · swarm ',
      dashCardAvg: 'recent avg',
      dashCardPeak: 'recent peak',
      dashCardCum: 'session output',
      dashCardReqs: 'session requests',
      dashCurveLab: 'generation speed',
      dashCurveSpan: 'last ',
      dashCurveSegs: ' segments',
      dashSwarmLab: 'subagent swarm',
      dashSwarmRunSuffix: ' running',
      dashClose: 'collapse',
      subCardTitle: 'SUBAGENTS',
      subSortTokens: 'tokens',
      subSortSpeed: 'speed',
      subSortCtx: 'ctx',
      subColType: 'type',
      subColTask: 'task',
      subColTurns: 'turns',
      subColSpeed: 'speed',
      subColTokens: 'tokens',
      subColCtx: 'ctx',
      subAvgLab: 'avg ',
      subPeakLab: 'peak ',
      subMaxCtxLab: 'max ctx ',
      subTruncTip: ' · top 16 by tokens',
      subTruncFootPrefix: 'top 16 by tokens / ',
      subTruncFootSuffix: ' total',
      subUnitCount: '',
      subTipLast: 'last ',
      subTipPeak: 'peak ',
      subTipTtft: 'TTFT ',
      subTipAgo: 'active ',
      subAgentGeneral: 'general'
    },
    zh: {
      settingsTitle: '设置',
      collapseTitle: '收起',
      expandTitle: '展开',
      waitData: '等待数据…',
      noData: '暂无数据',
      errDb: '数据库读取失败',
      errQuota: '配额拉取失败',
      quotaRowUsedTitle: '正计（已用额度）',
      quotaRowRemTitle: '倒计（剩余额度）',
      row5h: '5小时',
      rowWeek: '每周',
      rowMcp: 'MCP 今日',
      rowReset: '重置卡',
      rowToday: '今日',
      rowSpeed: '速度',
      rowEffort: '思考强度',
      inTok: '输入 ',
      outTok: '输出 ',
      cacheTok: '缓存 ',
      reqUnit: ' 次',
      ttft: '首字 ',
      speedAvgTip: '会话均速 ',
      speedLastTip: '上轮 ',
      speedTurnsTip: ' 轮',
      speedSubTip: '子代理 ',
      syncNow: '刚刚同步',
      syncAgoPrefix: '',
      syncAgoSuffix: '秒前同步',
      effortTipPrefix: '思考强度 · ',
      effortTipSuffix: '（桥接原生滑块，点击切换）',
      scopeDark: '深色',
      scopeLight: '浅色',
      themeStock: '原生',
      foldLabel: '折叠',
      foldTitle: '代码块折叠高度阈值',
      foldDecTitle: '降低折叠阈值',
      foldIncTitle: '提高折叠阈值',
      quotaLabel: '额度',
      quotaTitle: '额度统计方式：正计（已用）/ 倒计（剩余）',
      quotaUsed: '正计',
      quotaRem: '倒计',
      quotaUsedTitle: '正计：显示已用 / 总额',
      quotaRemTitle: '倒计：显示剩余百分比与余量 / 总额',
      layerLabel: '层级',
      layerTitle: '浮层层级：置顶（默认，盖住宿主弹层）/ 普通（宿主弹层可盖住）',
      layerTop: '置顶',
      layerNormal: '普通',
      layerTopTitle: '置顶：统计面板与水位计浮在宿主弹窗、菜单之上',
      layerNormalTitle: '普通：宿主弹窗/菜单可盖住统计面板与水位计（召唤面板不受影响）',
      langLabel: '语言',
      langTitle: '界面语言（统计面板、水位胶囊与设置卡）：跟随系统 / 中文 / EN',
      langAuto: '跟随系统',
      subLabel: '字幕',
      subTitle: '思考字幕：双语 / 沉浸 / 关',
      subModeTitle: '思考字幕：点击切换 双语 → 沉浸 → 关',
      subOff: '关',
      subBi: '双语',
      subImm: '沉浸',
      engLabel: '引擎',
      engTitle: '翻译引擎：机翻（免费）/ GLM（消耗额度）',
      engBtnTitle: '翻译引擎：机翻 = 免费机翻，GLM = Coding Plan 模型',
      engMt: '机翻',
      engGlm: 'GLM',
      triggerLab: '触发时机',
      triggerTitle: '字幕触发时机：流式实时 = 思考流式期间实时翻译；按需档：展开思考块才开始翻译，流式期只缓存。',
      trigStream: '流式实时',
      trigExpand: '展开按需',
      beamLabel: '流光',
      beamTitle: '输入框工作流光（可选）：关 / 主题色 / 配额色',
      beamOff: '关',
      beamTheme: '主题色',
      beamQuota: '配额色',
      beamOffTitle: '关闭工作流光（零 GPU 占用）',
      beamThemeTitle: '跟随当前主题品牌色（--color-brand）',
      beamQuotaTitle: '按 5H / 周配额阈值自动切换状态色',
      rimLabel: '边框',
      rimTitle: '跟随鼠标的对话框棱镜边框高光：棱镜 / 主题色 / 关',
      rimOff: '关',
      rimPrism: '棱镜',
      rimTheme: '主题色',
      rimOffTitle: '关闭鼠标跟随边框高光（零 GPU 占用）',
      rimPrismTitle: '跟随鼠标的彩虹棱镜光谱边框',
      rimThemeTitle: '跟随当前主题品牌色（--color-brand）',
      auraLabel: '底光',
      auraTitle: '输入框常驻静态底光，与流光共用同一色源。alpha 预算：流光 ×0.66 · 底光 ×0.42 × 光效强度（0 档全灭）。',
      hideHud: '隐藏面板',
      showHudTitle: '唤回面板',
      /* 原生设置页卡（与上游一致） */
      setTitle: 'PRISM 光学套件',
      setDesc: '主题、HUD、工作光束与描边、思考字幕等 PRISM 注入层设置，改动即时生效。',
      setThemeDarkDesc: '宿主深色外观下的 PRISM 主题预设（「原生」保持宿主配色）。',
      setThemeLightDesc: '宿主浅色外观下的 PRISM 主题预设（「原生」保持宿主配色）。',
      motionLabel: '动效',
      motionTitle: '交互动效：完整 / 克制（流光降速、边框减淡）/ 关闭（流光与边框停画、试管静态渲染）',
      motionFull: '完整',
      motionSubtle: '克制',
      motionOff: '关闭',
      ambientLabel: '光效强度',
      ambientTitle: '统一乘在流光、边框与试管辉光上的强度；0 档等同零 GPU',
      setHideDesc: '完全隐藏 HUD（不可见）。恢复方式：回设置页关掉本开关。',
      hideHudTitle: '隐藏 HUD（收成 ◆ 珠子），点珠子恢复。',
      /* 设置中心：页签、场景预设、折叠摘要、配置页脚、关于区 */
      tabAppearance: '外观',
      tabFx: '光效',
      tabModules: '功能模块',
      tabThought: '思考字幕',
      tabConfig: '配置与关于',
      tabAll: '全部',
      grpAppearance: '外观与版面',
      grpFx: '光效',
      grpModules: '功能模块',
      grpThought: '思考字幕',
      grpConfig: '配置与关于',
      presetLab: '场景预设',
      presetFull: '完整光效',
      presetFocus: '专注编码',
      presetSilent: '静默省电',
      sumBeam: '流光',
      sumRim: '边框',
      sumBeamRim: '流光+边框',
      sumAura: '底光',
      sumAuraSuffix: '+底光',
      sumSilent: '静默',
      lightScopeWarn: '当前处于深色模式，切换至浅色主题后生效',
      cfgLab: '配置备份与重置',
      cfgDesc: '导出仅含白名单键——偏好键加七个 config.json 桥接键，绝不含网关 token、草稿正文与思考译文缓存；导入接受同一 schema（≤64KB），未知键丢弃，非法值回落默认。',
      cfgExport: '导出配置 JSON',
      cfgImport: '导入恢复',
      cfgReset: '恢复默认',
      cfgCopy: '复制',
      cfgApply: '应用',
      cfgCopied: '已复制到剪贴板',
      cfgCopyFail: '复制失败，请手动全选复制',
      cfgImportHint: '粘贴导出的 PRISM 设置 JSON 后点「应用」',
      cfgImportOk: '已应用 {n} 个合法键',
      cfgBad: 'PRISM 设置 JSON 无效',
      cfgOversize: '已拒绝：超过 64KB',
      cfgNone: '没有可导入的合法键',
      cfgResetDone: '已恢复默认偏好',
      /* P1 配置桥：回执 + 七个 config.json 行 */
      cfgSaving: '保存中…（写入 config.json）',
      cfgSaved: '已写入 config.json',
      cfgSaveFail: '保存失败',
      customCssLab: 'custom.css',
      customCssTitle: '热重载 ~/Library/Application Support/zcode-prism/custom.css 进宿主与沙盒 iframe（≤256KB，拒绝符号链接）。',
      fontBodyLab: '正文字体',
      fontBodyTitle: '用自定义字体栈覆写宿主正文字体（--font-sans）；KaTeX 公式字体保留，PRISM 浮层（HUD 等）字体不随动。',
      fontCodeLab: '代码字体',
      fontCodeTitle: '用自定义字体栈覆写宿主代码字体（--font-mono）；KaTeX 公式字体保留。',
      fontHost: '跟随宿主',
      fontCustom: '自定义',
      fontInputPh: '字体栈，如 "PingFang SC", system-ui, sans-serif',
      fontErrInvalid: '非法字体栈——仅允许字母/数字/空格/，- _ . 引号与括号，≤160 字符',
      peakBadgeLab: '峰谷徽标',
      peakBadgeTitle: '模型选择器中 Coding Plan GLM 行的峰谷参考额度与倍率胶囊。',
      unreadLab: '后台未读标题',
      unreadTitle: 'ZCode 失焦期间代理轮次完成时在窗口标题前缀 (N)，聚焦后清除。',
      quotaRefreshLab: '配额手动刷新',
      quotaRefreshTitle: '在上下文/配额弹卡标题行加 ↻ 按钮，强制从服务端刷新 5 小时/每周额度与重置卡；弹卡打开时若快照超过 60 秒也会自动拉取。',
      genFreshLab: '生成中判定窗口',
      genFreshTitle: 'HUD 泳道与 TPS 仪表盘在会话最后一轮完成后继续亮「生成中」的时长（工具执行阶段不产生流式行，标志只能骑在最后一轮完成上）。30s 熄灯快；180s 长工具运行全程常亮。',
      sandboxLab: '沙盒主题同步',
      sandboxTitle: '把当前主题 token 同步进 zcode-sandbox:// 的 MCP App / Gen UI iframe。',
      omniModLab: 'Omni 链接',
      omniModTitle: '本地流式网关与裸 URL/路径链接激活（检视台、右键菜单、打开方式）。关闭即停网关，之后仍可在卡上重新打开。',
      tmLab: 'GLM 字幕模型',
      tmTitle: 'GLM 字幕翻译引擎使用的模型（消耗编码套餐额度）。默认 = glm-5.3-flash（关闭思考）。',
      tmDefault: '默认（glm-5.3-flash）',
      thDiagTitle: '通道诊断',
      thDiagIdle: '展开检测',
      thDiagProbing: '探测中…',
      thDiagBadgeOk: '可达',
      thDiagBadgeAuth: '鉴权失败',
      thDiagBadgeUnreach: '不可达',
      thDiagBadgeOff: '未启用',
      thDiagOk: '网关可达',
      thDiagAuth: '鉴权失败（HTTP 401）',
      thDiagUnreach: '网关不可达',
      thDiagDisabled: '网关未启用（Omni 模块已关闭）',
      thDiagReprobe: '重新探测',
      thDiagStatSeg: '分段',
      thDiagStatReq: '请求',
      thDiagStatCache: '缓存命中',
      thDiagStatFails: '失败',
      thDiagStatChars: '字符',
      thDiagStatSkip: '跳过',
      thDiagLastErr: '最近错误',
      thDiagNone: '无',
      thDiagLines: '最近译文',
      thDiagNoLines: '暂无译文记录',
      aboutBuilt: '构建',
      aboutRepoLab: '仓库',
      aboutDocLab: '文档',
      aboutLicense: 'GPL-3.0 · 净室实现：仅研读上游公开机制，不含其任何代码',
      aboutCredits: '致谢：上游 Obsidian Prism 设置中心提供交互参考',
      vialModeLabel: '试管样式',
      omniTargetLab: '链接打开',
      omniTargetTitle: 'Omni 链接命中后的打开方式：检视台内嵌面板或系统浏览器。',
      omniTargetPanel: '检视台面板',
      omniTargetExternal: '外部浏览器',
      vialTitleInit: '上下文水位',
      vialCompacted: '上下文已压缩 · 下轮对话刷新',
      vialEmpty: '当前会话暂无已完成轮次',
      vialCtxPrefix: '上下文 ',
      vialHead: '上下文',
      vialSession: '会话',
      vialDraft: '草稿',
      vialCompactedSub: '已压缩 · 下一轮对话后刷新水位',
      vialFollowSub: '跟随当前会话 · 容量可配置',
      vialUsageLink: '官方用量控制台 ↗',
      vialFill: '已用',
      vialInput: '输入',
      vialOutput: '输出',
      vialCacheRw: '缓存 读/写',
      vialAvgSpeed: '平均速度',
      vialLastTurn: '上轮速度',
      vialPeakSpeed: '稳健峰值',
      vialTtft: '首字延迟',
      vialSubagents: '子代理',
      vialSubActive: '子代理运行中',
      vialSparkTurnsPrefix: '近 ',
      vialSparkTurnsSuffix: ' 轮吞吐',
      vialCacheClearedTip: '缓存清空 ',
      vialCacheDroppedTip: '缓存骤降 ',
      vialCacheGapTip: ' · 间隔 ',
      vialCacheClearedBadge: '缓存归零',
      vialCacheDroppedBadge: '缓存骤降',
      vialLastTurnAt: ' · 上轮 ',
      vialEstSub: '当前会话 · 最近一次请求估算',
      vialCtxTitle: '上下文窗口',
      vialUsedWord: '已用',
      vialLeftWord: '剩余',
      vialTabQuota: '额度',
      vialTabTrend: '趋势',
      vialTabCache: '缓存',
      vialTabProvider: '提供商',
      vialSessLab: '本次会话',
      vialSessEmpty: '尚无完成轮次',
      vialSessIn: '入 {n}（缓存 {c}）',
      vialSessOut: '出',
      vialSessTurns: '轮',
      vialSessSubag: '（子代理）',
      vialSessCompacted: '累计跨压缩保留',
      vialSessKIn: '输入',
      vialSessKCache: '其中缓存',
      vialSessKOut: '输出',
      vialSessKTurns: '轮次',
      vialHitTurnsSuffix: ' 轮命中',
      vialHitCum: '平均命中率',
      vialHitLast: '上轮命中',
      vialHitMinRow: '谷值',
      vialHitMin: 'min',
      vialHitLegendInst: '近 14 轮瞬时',
      vialHitLegendCum: '会话累计',
      vialEvtCleared: '缓存归零',
      vialEvtDropped: '缓存骤降',
      vialEvtCold: '缓存冷启动',
      vialEvtColdIdle: '空闲 {t}',
      vialEvtColdRecompute: '全量重算 {n} tok',
      vialEvtColdWarm: '次轮回暖 {h}%',
      vialEvtColdSwitchCache: '缓存按模型隔离',
      vialEvtMore: '条事件',
      vialEvtPopFoot: '仅保留最近 {n} 条 · 更早事件见曲线标记',
      vialEvtSwitch: '切模型重预热',
      vialEvtWarming: '预热中',
      vialEvtRecoverNext: '下一轮已恢复',
      vialEvtClean: '近期无缓存事件',
      vialEvtCleanSub: '近几轮命中率平稳',
      vialEvtOpenTip: ' · 点击查看缓存页',
      provBadgeThird: '第三方',
      provBadgeApiKey: '按量直连',
      provRowProvider: '提供商',
      provRowProtocol: '协议类型',
      provRowCap: '容量上限',
      provRowSession: '本会话累计',
      provCapConfig: '配置校准',
      provCapOverride: '自定义覆写',
      provCapDefault: '默认',
      provNoPlanNotePrefix: '当前模型由 ',
      provNoPlanNoteSuffix: ' 提供，不消耗 BigModel Coding Plan 额度。',
      bgqTriggerPrefix: 'BigModel 套餐',
      bgqTriggerHint: '后台余量',
      bgqTriggerOpen: '浮卡已开',
      bgqCardTitle: 'CODING PLAN · 后台余量',
      bgqCardNotePrefix: '不计入当前 ',
      bgqCardNoteSuffix: ' 模型 · 仅显示已登录账号余量',
      bgqCloseTip: '收起浮卡',
      vialModeVial: '实体试管',
      vialModeBar: '极简长条',
      vialModeTip: '切换卡片内实体试管 / 极简长条视图',
      vialGearTip: 'PRISM 设置（HUD 珠子化时可直接从这里进）',
      vialQuotaRefreshTip: '立即刷新额度与重置卡',
      vialQuotaRefreshBusy: '正在刷新额度…',
      vialQuotaRefreshDone: '额度已刷新',
      vialQuotaRefreshFail: '刷新失败，稍后再试',
      brkTitle: '上下文来源',
      brkMessages: '对话消息',
      brkInjections: '隐式注入',
      brkSysSchemas: '系统与定义',
      brkToolIo: '工具调用与返回',
      brkUnrecorded: '更早消息(未记录)',
      brkSystemTools: '系统工具',
      brkMcpTools: 'MCP 工具',
      caWastePill: '工具定义 {unused}/{total} 未用 · ≈{tok}/轮',
      caWasteCleanPill: '{total} 个工具全命中',
      caWastePurgedPill: '工具定义 · 记录已清理',
      caInjPill: '↳ 注入 {n} 条 ({g} 类) · ≈{tok}',
      caCardTitle: '上下文体检',
      caTabWaste: '工具定义',
      caTabInject: '隐式注入',
      caCloseTip: '关闭(不派发 Escape)',
      caWasteSum: '未调用 {unused}/{total} · 每轮白占 ≈{tok}',
      caWasteTot: '全部定义 ≈{tok}',
      caSortWaste: '浪费优先',
      caSortSize: '按大小',
      caSortCalls: '按调用',
      caOnlyUnused: '仅看未用 (×0)',
      caUnusedTag: '×0 未用',
      caBadgeMcp: 'MCP',
      caBadgeBuiltin: '内置',
      caPurgedTitle: '未找到本会话的模型 I/O 记录文件',
      caPurgedHint: 'ZCode 默认仅保留最近约 3 个会话的 rollout 记录，无法读取发往模型的 tools 定义体积，仅展示已记录的调用次数:',
      caWasteEmpty: '当前筛选下无未调用工具定义。',
      caInjSum: '共 {n} 次运行时注入 · 累计 ≈{tok}',
      caInjSource: '来源: synthetic 标记',
      caInjGrouped: '同类合并',
      caInjTimeline: '最近逐条',
      caInjRepeated: '×{n} 重复',
      caInjExpandTip: '点击任意行可展开注入原文片段',
      caInjEmpty: '当前扫描范围内无运行时隐式注入。',
      caCatSkills: 'Skill 清单',
      caCatInstructions: '项目指令 (AGENTS/CLAUDE)',
      caCatDeferred: '延迟工具目录',
      caCatSubagents: '子代理列表',
      caCatTodo: 'TodoWrite 提醒',
      caCatProgress: '进度更新提醒',
      caCatEnv: '运行环境信息',
      caCatGit: 'Git 工作区状态',
      caCatModel: '模型身份声明',
      caCatDate: '当前日期',
      caCatOther: '其他运行时注入',
      caOpenInspector: '全景检视 ›',
      caOpenInspectorTip: '在 Omni 独立检视台查看逐轮增长、增量 Diff 与上下文浏览器',
      caInspectorPill: '全景检视 ◫',
      caNoSessionToast: '当前暂无活跃会话 ID，无法打开全景检视',
      vialMark80: '80% 警戒线',
      vialBadgeOk: '充裕',
      vialBadgeMid: '适中',
      vialBadgeBad: '偏紧',
      /* 压缩徽章与面板(v0.21) */
      cmpBadgeIdle: '/compact',
      cmpBadgeWarn: '/compact {pct}%',
      cmpBadgeBusy: '/compact 压缩中…',
      cmpBadgeDonePrefix: '✓ 已压缩 ',
      cmpBadgeDoneArrow: '→',
      cmpPanelTitle: '压缩面板',
      cmpThresholdLab: '自动压缩阈值(宿主真值 · 只读)',
      cmpThresholdHint: '{tok} tok = {win} 窗口 × {pct}% · 来自最近一次 compaction 行 autoCompactThreshold',
      cmpThresholdNone: '本会话暂无压缩记录 · 宿主阈值未知',
      cmpWarnLineLab: '压缩预警线',
      cmpWarnLineHint: '试管刻度 + 徽章变色的视觉阈值,纯本地,不影响宿主',
      cmpHistoryLab: '压缩历史',
      cmpHistorySession: '本会话 · 近 4h {n} 次',
      cmpHistoryAll: '全部会话 · 最近在前',
      cmpHistoryEmpty: '本会话暂无压缩',
      cmpEvtAuto: '自动压缩',
      cmpEvtManual: '手动 /compact',
      cmpEvtReactive: '被动压缩(上下文超限)',
      cmpEvtPartial: '部分压缩',
      cmpEvtMemory: '会话记忆压缩',
      cmpEvtRunning: '压缩中…',
      cmpEvtReasonCtx: '触发:上下文达限',
      cmpEvtReasonOther: '触发:{reason}',
      cmpEvtMsgsSuffix: ' 轮摘要',
      cmpMoreLink: '全部压缩记录 · {n} 次 ›',
      cmpPanelClose: '关闭(不派发 Escape)',
      /* C 档提交链(v0.21.1):徽章→确认卡;面板 CTA→原地确认条 */
      cmpSubmitTitle: '压缩上下文',
      cmpSubmitBody: '当前已用 {used} / 总量 {total}。将把会话历史总结压缩以释放上下文窗口,压缩后上下文占比会回落。',
      cmpSubmitBodyPlain: '将把会话历史总结压缩以释放上下文窗口,压缩后上下文占比会回落。',
      cmpSubmitHint: '压缩通常需要 2-4 分钟且没有进度反馈,期间请勿发送新消息或点停止——那会取消压缩。',
      cmpSubmitConfirm: '压缩',
      cmpSubmitCancel: '取消',
      cmpSubmitErrBusy: '正在生成回复,请等待完成后再压缩',
      cmpSubmitErrSend: '发送键当前不可用(可能正在生成回复)',
      cmpSubmitErrDraft: '输入框有未发送草稿,请先发送或清空后再压缩',
      cmpSubmitErrChannel: '未找到可用的提交通道(需 ZCode 桌面端)',
      cmpSubmitErrRetry: '发送失败,请重试',
      cmpSubmitPanelLink: '查看压缩面板 ›',
      cmpSubmitCta: '压缩上下文',
      cmpSubmitInlineAsk: '确认压缩当前会话历史?压缩需 2-4 分钟且无进度反馈,期间请勿发送新消息或点停止。',
      cmpSubmitInlineOk: '确认压缩',
      cmpSubmitBusy: '已提交,压缩进行中…',
      vialModelLab: '当前模型',
      vialCacheHit: '缓存',
      vialDockRingTip: '打开上下文与配额面板',
      resetCard5h: '5小时重置卡',
      resetCardWeek: '周重置卡',
      resetExpiresAt: '过期时间',
      resetNearestAt: '最近过期',
      resetCountdown: '剩余时间',
      resetNearestIn: '最近剩余',
      resetExpired: '已过期',
      resetNoExpiry: '无过期时间',
      resetAllCards: '全部重置卡',
      resetMoreSuffix: ' 张更多',
      resetNoExpiryCountSuffix: ' 张无期限',
      quotaFcExhaustPrefix: '约 ',
      quotaFcExhaustSuffix: '后耗尽',
      quotaFcPacePrefix: '按当前节奏，重置时约用到 ',
      quotaFcPaceSuffix: '%',
      quotaFcIdle: '本窗口暂无用量',
      hudSubToday: '子代理 ',
      hudLanesLab: '会话速率',
      hudLanesOpen: '仪表盘',
      hudLanesEmpty: '24h 内无会话',
      hudLanesNone: '暂无生成中的会话',
      dashPoolEmpty: '当前视图无会话',
      laneSegsSuffix: ' 段',
      laneCumSuffix: ' · 累计 ',
      laneSwarmTip: '子代理蜂群：',
      swarmOf: '/',
      swarmUnit: ' 蜂群',
      dashTitle: 'token 速率 · 每会话',
      dashLive: '实时',
      dashChip24h: '24h 内会话',
      dashChipGen: '生成中',
      dashChipActive: '活跃 (10 分钟内)',
      dashChipCum: '各会话累计输出',
      dashPoolLab: '会话泳道',
      dashBigSuffix: 'tok/s · 最近一段速率',
      dashMetaPeak: '峰 ',
      dashMetaSwarm: ' · 子代理 ',
      dashCardAvg: '近段均值',
      dashCardPeak: '近段峰值',
      dashCardCum: '会话累计输出',
      dashCardReqs: '会话请求数',
      dashCurveLab: '生成速率曲线',
      dashCurveSpan: '近 ',
      dashCurveSegs: ' 段',
      dashSwarmLab: '子代理蜂群',
      dashSwarmRunSuffix: ' 运行中',
      dashClose: '收起',
      subCardTitle: '子代理明细',
      subSortTokens: 'token',
      subSortSpeed: '速度',
      subSortCtx: '水位',
      subColType: '类型',
      subColTask: '任务',
      subColTurns: '轮数',
      subColSpeed: '速度',
      subColTokens: 'token',
      subColCtx: '水位',
      subAvgLab: '均速 ',
      subPeakLab: '峰值 ',
      subMaxCtxLab: '水位最高 ',
      subTruncTip: ' · 列表按 token 取前 16',
      subTruncFootPrefix: '按 token 显示前 16 / 共 ',
      subTruncFootSuffix: '',
      subUnitCount: ' 个',
      subTipLast: '上轮 ',
      subTipPeak: '稳健峰值 ',
      subTipTtft: '首字 ',
      subTipAgo: '最近活跃 ',
      subAgentGeneral: '通用'
    }
  };
  /* uiLangPref keeps the stored choice ('auto' follows the OS/browser
   * language); uiLang is always the resolved 'en'|'zh' the renderers read. */
  var uiLangPref = 'en';
  var uiLang = 'en';
  try {
    var savedLang = localStorage.getItem(LS_LANG_KEY);
    if (savedLang === 'auto' || savedLang === 'en' || savedLang === 'zh') uiLangPref = savedLang;
  } catch (e) {}
  var zpResolveLang = function (pref) {
    if (pref === 'zh' || pref === 'en') return pref;
    var nav = '';
    try { nav = String(navigator.language || (navigator.languages && navigator.languages[0]) || ''); } catch (e) {}
    return /^zh($|[-_])/i.test(nav) ? 'zh' : 'en';
  };
  uiLang = zpResolveLang(uiLangPref);
  var quotaMode = 'used';
  try {
    var savedQM = localStorage.getItem(LS_QUOTA_MODE_KEY);
    if (savedQM === 'used' || savedQM === 'remaining') quotaMode = savedQM;
  } catch (e) {}
  var layerMode = 'top';
  try {
    if (localStorage.getItem(LS_LAYER_KEY) === 'normal') layerMode = 'normal';
  } catch (e) {}
  var beamMode = 'off';
  try {
    var savedBeam = localStorage.getItem(LS_BEAM_KEY);
    if (savedBeam === 'off' || savedBeam === 'theme' || savedBeam === 'quota') beamMode = savedBeam;
  } catch (e) {}
  var rimMode = 'prism';
  try {
    var savedRim = localStorage.getItem(LS_RIM_KEY);
    if (savedRim === 'off' || savedRim === 'prism' || savedRim === 'theme') rimMode = savedRim;
  } catch (e) {}
  /* P2 axes: motionLevel gates animation (off parks every rAF), and
   * ambientIntensity (0/35/70/100) scales the optical alpha of the beam,
   * rim and vial glow. Defaults preserve pre-P2 behavior (full / 100). */
  var motionLevel = 'full';
  try {
    var savedMotion = localStorage.getItem(LS_MOTION_KEY);
    if (savedMotion === 'off' || savedMotion === 'subtle' || savedMotion === 'full') motionLevel = savedMotion;
  } catch (e) {}
  var ambientIntensity = 100;
  try {
    var savedAmb = parseInt(localStorage.getItem(LS_AMBIENT_KEY), 10);
    if (savedAmb === 0 || savedAmb === 35 || savedAmb === 70 || savedAmb === 100) ambientIntensity = savedAmb;
  } catch (e) {}
  /* composer persistent under-glow (C 同源分层): a static layer sharing the
   * beam color pipeline; 'on' splits the alpha budget (beam ×0.66 / aura
   * ×0.42 × ambient). Default off. */
  var auraMode = 'off';
  try {
    if (localStorage.getItem(LS_AURA_KEY) === 'on') auraMode = 'on';
  } catch (e) {}
  var uiT = function (k) {
    var pack = UI_I18N[uiLang] || UI_I18N.en;
    return pack[k] != null ? pack[k] : (UI_I18N.en[k] || k);
  };
  /* uiT with {placeholder} interpolation (v0.21): uiTF('cmpBadgeWarn', {pct: 90}) */
  var uiTF = function (k, args) {
    var s = uiT(k);
    if (args && typeof s === 'string') {
      for (var a in args) {
        if (Object.prototype.hasOwnProperty.call(args, a)) {
          s = s.split('{' + a + '}').join(String(args[a]));
        }
      }
    }
    return s;
  };
  var normUiLang = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'auto' || s === 'system' || s === '跟随系统') return 'auto';
    if (s === 'zh' || s === 'zh-cn' || s === 'zh-hans' || s === 'cn' || s === '中文') return 'zh';
    if (s === 'en' || s === 'en-us' || s === 'en-gb') return 'en';
    return null;
  };
  var normQuotaMode = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'used' || s === 'up' || s === 'countup' || s === '正计') return 'used';
    if (s === 'remaining' || s === 'left' || s === 'down' || s === 'countdown' || s === '倒计') return 'remaining';
    return null;
  };
  var normLayerMode = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'top' || s === 'always' || s === 'ontop' || s === '置顶') return 'top';
    if (s === 'normal' || s === '普通') return 'normal';
    return null;
  };
  var normBeamMode = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'off' || s === 'none' || s === '关') return 'off';
    if (s === 'theme' || s === 'brand' || s === '主题' || s === '主题色') return 'theme';
    if (s === 'quota' || s === '配额' || s === '配额色') return 'quota';
    return null;
  };
  var normRimMode = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'off' || s === 'none' || s === '关') return 'off';
    if (s === 'prism' || s === 'rainbow' || s === '棱镜' || s === '彩虹') return 'prism';
    if (s === 'theme' || s === 'brand' || s === '主题' || s === '主题色') return 'theme';
    return null;
  };
  var normMotionLevel = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'off' || s === 'none' || s === '关闭') return 'off';
    if (s === 'subtle' || s === 'calm' || s === '克制' || s === '低') return 'subtle';
    if (s === 'full' || s === 'ultra' || s === 'standard' || s === '完整') return 'full';
    return null;
  };
  var normAmbientIntensity = function (v) {
    var n = typeof v === 'number' ? v : parseInt(String(v), 10);
    if (n === 0 || n === 35 || n === 70 || n === 100) return n;
    return null;
  };
  var normAuraMode = function (v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'on' || s === '开') return 'on';
    if (s === 'off' || s === 'none' || s === '关') return 'off';
    return null;
  };

  var fmtReset = function (ts) {
    if (!ts) return '';
    var s = Math.max(0, Math.round((ts - Date.now()) / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    if (uiLang === 'zh') {
      if (s <= 0) return '即将重置';
      if (h >= 24) {
        var d = Math.floor(h / 24), rh = h % 24;
        return d + '天' + (rh ? rh + '小时' : '') + '后重置';
      }
      if (h > 0) return h + '小时' + (m ? m + '分' : '') + '后重置';
      return (m > 0 ? m + '分' : s + '秒') + '后重置';
    }
    if (s <= 0) return 'reset now';
    return 'reset ' + (h > 0 ? (h + 'h' + (m ? m + 'm' : '')) : (m > 0 ? m + 'm' : s + 's'));
  };
  var pad2 = function (x) { return x < 10 ? '0' + x : String(x); };
  var fmtExpire = function (ts) {
    if (!ts || !isFinite(ts)) return '';
    var dt = new Date(ts);
    if (isNaN(dt.getTime())) return '';
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()) +
      ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
  };
  var fmtExpireFull = function (ts) {
    if (!ts || !isFinite(ts)) return '';
    var dt = new Date(ts);
    if (isNaN(dt.getTime())) return '';
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()) +
      ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes()) + ':' + pad2(dt.getSeconds());
  };
  var fmtExpireShort = function (ts, now) {
    if (!ts || !isFinite(ts)) return '';
    var dt = new Date(ts);
    if (isNaN(dt.getTime())) return '';
    var refY = new Date(now || Date.now()).getFullYear();
    var md = pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
    var prefix = dt.getFullYear() === refY ? md : (dt.getFullYear() + '-' + md);
    return prefix + ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
  };
  var fmtCountdown = function (ts, now) {
    if (!ts || !isFinite(ts)) return '';
    var diff = ts - (now != null ? now : Date.now());
    if (diff <= 0) return uiT('resetExpired');
    var s = Math.ceil(diff / 1000);
    var d = Math.floor(s / 86400);
    var h = Math.floor((s % 86400) / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    if (uiLang === 'zh') {
      if (d > 0) return d + '天 ' + pad2(h) + '时' + pad2(m) + '分' + pad2(sec) + '秒';
      if (h > 0) return h + '时' + pad2(m) + '分' + pad2(sec) + '秒';
      if (m > 0) return m + '分' + pad2(sec) + '秒';
      return sec + '秒';
    }
    if (d > 0) return d + 'd ' + pad2(h) + 'h ' + pad2(m) + 'm ' + pad2(sec) + 's';
    if (h > 0) return h + 'h ' + pad2(m) + 'm ' + pad2(sec) + 's';
    if (m > 0) return m + 'm ' + pad2(sec) + 's';
    return sec + 's';
  };
  var resetUrgencyColor = function (ts, now) {
    if (!ts || !isFinite(ts)) return 'var(--color-brand,#2dd4bf)';
    var diff = ts - (now != null ? now : Date.now());
    if (diff <= 3600 * 1000) return 'var(--color-destructive,#ef4444)';
    if (diff <= 24 * 3600 * 1000) return 'var(--color-warning,#f59e0b)';
    return 'var(--color-brand,#2dd4bf)';
  };
  var resetPillHtml = function (count, expireAt, id, kind) {
    if (!(count > 0)) return '';
    var expStr = fmtExpire(expireAt);
    var tip;
    if (uiLang === 'zh') {
      tip = (kind === '5h' ? '5小时重置卡' : '周重置卡') + ' ' + count + ' 张';
      if (expStr) tip += ' · 最近到期 ' + expStr;
    } else {
      tip = (kind === '5h' ? '5H reset card' : 'Weekly reset card') + ' ×' + count;
      if (expStr) tip += ' · expires ' + expStr;
    }
    return '<span class="zp-reset-pill" id="' + id + '" data-zp-reset="' + kind + '" title="' + tip + '">↺ ' + count + '</span>';
  };

