  /* ---- public API ---------------------------------------------------- */
  var __zpApi = {
    version: PRISM_VERSION,
    hash: PRISM_HASH || null,
    data: null,
    dataAt: 0,
    themes: Object.keys(THEMES),
    touch: function () { /* re-eval on same doc: theme + HUD survive */ },
    setData: function (d) {
      this.data = d;
      this.dataAt = Date.now();
      if (d && typeof d.usageUrl === 'string' && d.usageUrl.indexOf('https://') === 0) usageUrl = d.usageUrl;
      // session-following guard (v0.11): drop ctx/speed computed for a
      // session other than the focused one (mid-switch push race)
      var spFresh = !d || !('speed' in d) || zpSessionFresh(d.speed);
      if (d && 'speed' in d && spFresh) speedData = d.speed || null;
      // compaction history rides the same session guard: a push computed for
      // the previous session must not light this session's badge/panel
      if (d && 'compact' in d) compactData = (d.compact && zpSessionFresh(d.compact)) ? d.compact : null;
      if (d && 'reset' in d) resetData = d.reset || null;
      if (d && d.quota && 'limitType' in d.quota && typeof peakSetLimitType === 'function') {
        peakSetLimitType(d.quota.limitType);
      }
      /* Each writer below is a step, not a statement: one throwing consumer used
       * to abort the whole push, so a single bad card could blank the HUD and
       * every later card on every cycle, invisibly (the daemon only sees that
       * setData returned). Ownership decisions stay unguarded above — dropping a
       * misattributed push is a correctness call, not a failure to route around. */
      var view = d && 'speed' in d && !spFresh ? Object.assign({}, d, { speed: speedData }) : d;
      // the guard must hold on the render path too: renderBody paints
      // d.speed directly, so a stale push would still repaint the previous
      // session's SPEED row even with the module var protected
      zpStep('hud', function () { renderBody(view); });
      // catalog lanes (v0.22): global (not session-scoped) — repaint after
      // renderBody wiped #zp-body; open dash follows when visible
      if (d && 'catalog' in d) {
        zpStep('lanes', function () {
          renderLanes(view);
          lanesWire();
          if (typeof tpsDashEnsure === 'function') tpsDashEnsure();
          var tpd = document.getElementById('zprism-tps-dash');
          if (tpd && tpd.classList.contains('open')) tpdRender();
        });
      }
      zpStep('compact', function () {
        if (typeof cmpOnDataPush === 'function') cmpOnDataPush();
      });
      zpStep('vial', function () {
        if (d && d.ctx && zpSessionFresh(d.ctx)) __zpApi.setContext(d.ctx);
        if (d && 'ctxBreak' in d) __zpApi.setContextBreakdown(d.ctxBreak || null);
        vialRefreshOpenPop();
      });
      zpStep('beam', function () { if (typeof zpBeamRefresh === 'function') zpBeamRefresh(); });
      var dot = document.getElementById('zp-dot');
      if (dot) dot.classList.add('on');
    },
    setTheme: function (name) { return applyTheme(name); },
    /* capability report (C1): the daemon probe and the settings diagnostics
     * surface read this instead of inferring "mounted" from the API object's
     * existence — identity says which payload is running, not what landed */
    modules: function () { return zpCapReport(); },
    /* compact form for the daemon's per-tick probe (only what is wrong) */
    modulesDigest: function () { return zpCapDigest(); },
    getTheme: function () { return activeScopeName(); },
    getScopes: function () { return { dark: scopes.dark, light: scopes.light }; },
    setScopeTheme: function (scope, name) { return setScopeTheme(scope, name); },
    getLang: function () { return uiLang; },
    setLang: function (lang) { return setUiLang(lang); },
    getLangPref: function () { return uiLangPref; },
    getMotion: function () { return motionLevel; },
    setMotion: function (v) { return setMotionLevel(v); },
    getAmbient: function () { return ambientIntensity; },
    setAmbient: function (v) { return setAmbientIntensity(v); },
    getQuotaMode: function () { return quotaMode; },
    setQuotaMode: function (mode) { return setQuotaMode(mode); },
    getLayerMode: function () { return layerMode; },
    setLayerMode: function (mode) { return setLayerMode(mode); },
    sandboxTheme: function () { return sandboxThemeSnapshot(); },
    cycleTheme: function () {
      var cur = scopes.dark === 'none' ? null : scopes.dark;
      var i = cur ? this.themes.indexOf(cur) : -1;
      var next = this.themes[(i + 1) % this.themes.length];
      return this.setTheme(next);
    },
    setContext: function (ctx) {
      // draft ctx has no model_usage row behind it — enrich it from the
      // composer's live model selection (provider tab / model row / capacity)
      ctxData = zpDraftCtxEnrich(ctx);
      if (ctxData) renderVial();
      else {
        if (VBP) { VBP.target = 0; VBP.settled = true; if (VBP.raf) { cancelAnimationFrame(VBP.raf); VBP.raf = 0; } }
        vialPopClose();
        vialDockSync();
      }
    },
    getContext: function () { return ctxData; },
    /* transcript composition (v0.17.1): chars-ratio breakdown from the data
     * plane; session-guarded like ctx, consumed by the vial pop detail card */
    setContextBreakdown: function (cb) {
      ctxBreakData = (cb && zpSessionFresh(cb)) ? cb : null;
      vialRefreshOpenPop();
    },
    getContextBreakdown: function () { return ctxBreakData; },
    /* live DOM read (not the cached zpSessionId): the daemon's 3s probe uses
     * this as its fallback session-following channel, so it must reflect the
     * pane even if the attribute observer missed a flip */
    getSessionId: function () { return zpReadSessionId(); },
    setSpeed: function (sp) {
      speedData = sp || null;
      if (this.data) {
        var next = Object.assign({}, this.data, { speed: speedData });
        this.data = next;
        renderBody(next);
      } else {
        renderBody({ speed: speedData });
      }
      vialRefreshOpenPop();
    },
    getSpeed: function () { return speedData; },
    /* compaction history (v0.21): { sessionId, events[], threshold } from the
     * data plane; session-guarded like speed. Feeds the vial badge + panel. */
    setCompaction: function (cp) {
      compactData = (cp && zpSessionFresh(cp)) ? cp : null;
      if (typeof cmpOnDataPush === 'function') cmpOnDataPush(); else vialRefreshOpenPop();
    },
    getCompaction: function () { return compactData; },
    setReset: function (rst) {
      resetData = rst || null;
      if (this.data) {
        var next = Object.assign({}, this.data, { reset: resetData });
        this.data = next;
        renderBody(next);
      } else {
        renderBody({ reset: resetData });
      }
      vialRefreshOpenPop();
    },
    getReset: function () { return resetData; },
    /* start-plan balance reading (08n): the settings-page reader is the writer;
     * the page normalizes and projects it — an unparseable reading is flagged
     * unreadable, never coerced to a zero balance */
    setStartPlan: function (sp) {
      var d = splanNormalize(sp); // null clears the reading (back to 未读取)
      splanApply(d);
      return d;
    },
    getStartPlan: function () { return startPlanData; },
    startPlanSummary: function () { return splanSummarize(Date.now()); },
    /* the reader itself: one synchronous pass over the Settings page — the
     * same body the settings tick runs — for diagnostics and the offline suite */
    startPlan: {
      readNow: function () { return splanReadTick(); }
    },
    peak: {
      configure: function (patch) { return peakConfigure(patch); },
      state: function () { return peakState(); },
      scan: function () { return peakScan(); },
      resolve: function (modelId, tsMs) { return peakResolve(modelId, tsMs); }
    },
    vial: {
      /* optical engine introspection + card mode toggle (v0.17 upstream-aligned);
       * state(): {mode, cardMode, fill, target, settled, crit, tint, bubbles, dark, reduceMotion, running} */
      mode: function () { return vialBigGl && !vialBigGl.lost ? 'webgl2' : 'css'; },
      bigMode: function () { return vialBigGl && !vialBigGl.lost ? 'webgl2' : 'css'; },
      cardMode: function () { return vialCardMode(); },
      setCardMode: function (m) { return vialSetCardMode(m); },
      open: function () { vialPopOpen(); return Boolean(document.getElementById('zprism-vial-pop')?.style.display === 'block'); },
      close: function () { vialPopClose(); return true; },
      poke: function (u) { return vialBigPoke(typeof u === 'number' ? u : Math.random() * 1.4 - 0.7); },
      place: function () { vialDockLastPos = null; placeVial(); },
      state: function () {
        var p = VBP;
        if (!p) return null;
        return {
          mode: vialBigGl && !vialBigGl.lost ? 'webgl2' : 'css',
          cardMode: vialCardMode(),
          fill: +p.fill.toFixed(4),
          target: +p.target.toFixed(4),
          settled: p.settled,
          crit: p.crit,
          tint: p.tint,
          bubbles: p.bub.length,
          dark: p.dark,
          reduceMotion: p.reduceMotion,
          motion: zpFxScale().motion,
          ambient: zpFxScale().ambient,
          running: !!p.raf
        };
      }
    },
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
        return wbTurnList().map(function (t) {
          return {
            id: t.id,
            text: t.text,
            nav: t.nav || null,
            turnId: t.turnId || null,
            unitIndex: t.unitIndex != null ? t.unitIndex : null,
            mounted: !!wbMountedEl(t)
          };
        });
      },
      jump: function (delta) { return wbJump(delta); },
      jumpTo: function (id) { return wbJumpTo(id); },
      loadAll: function () {
        var started = wbEnsureFullHistory(true);
        return {
          started: started,
          loading: !!wbHistoryState.loading,
          canLoadOlder: !!wbHistoryState.canLoadOlder,
          turns: wbTurns.size
        };
      },
      bridge: function () {
        var b = wbTimelineBridge();
        return {
          connected: !!b,
          totalCount: b ? b.totalCount : 0,
          loadedRows: b && Array.isArray(b.rows) ? b.rows.length : 0,
          canLoadOlder: !!(b && b.canLoadOlder),
          loadingOlder: !!(b && b.loadingOlder),
          hasScrollToQuery: !!(b && b.scrollToQuery),
          hasVirtualizer: !!(b && b.virtualizer),
          turns: wbTurns.size
        };
      },
      foldMin: function () { return wbFoldMin; },
      setFoldMin: function (px) { return wbSetFoldMin(px); },
      /* outline transcript layer seams (live acceptance reads the rendered DOM,
       * never the internal cache, as the truth) */
      tx: function () {
        var curEl = document.querySelector('#zp-w-list .zp-w-item.cur');
        return {
          state: wbTxState,
          turns: wbTxMap.size,
          ids: wbTxIds().length,
          warn: wbTxWarn,
          hinted: wbTxHinted,
          opened: wbTxOpen.size,
          shut: wbTxShut.size,
          pending: !!wbTxPending,
          rows: document.querySelectorAll('#zp-w-list .zp-w-h').length,
          carets: document.querySelectorAll('#zp-w-list .zp-w-caret[data-caret]').length,
          marks: document.querySelectorAll('#zp-w-list mark').length,
          cur: curEl ? curEl.getAttribute('data-id') : null,
        };
      },
      /* the seam mirrors the render rule (wbTxHeadings), not the raw map: a test
       * that reads the map directly would see [] for prose-only turns and an
       * un-ready index, i.e. carets the rail deliberately does not paint */
      txHeadings: function (key) { return wbTxHeadings({ turnId: String(key || '') }); },
      txToggle: function (key) { wbTxToggle(String(key || '')); return wbTxOpen.has(String(key || '')); },
      txJump: function (key, idx) { return wbTxJump(String(key || ''), Number(idx) || 0); },
      txPull: function (force) { return wbTxEnsure(force !== false); },
      /* drops the client-side index only (the server cache is stamp-keyed) */
      txBust: function () { wbTxReset(); return wbTxState; },
      sync: function () { wbHarvest(); return wbTurns.size; },
      outline: function (open) {
        var pop = document.getElementById('zprism-wb-outline');
        if (!pop) return 'missing';
        var show = open == null ? pop.style.display !== 'block' : !!open;
        if (show) wbOpenOutline();
        else pop.style.display = 'none';
        return show ? 'open' : 'closed';
      }
    },
    omni: {
      configure: function (patch) { return omniConfigure(patch); },
      setMeta: function (m) { return omniSetMeta(m); },
      /* baseUrl only; the token stays internal (it gates file streaming).
       * wsRoot is not secret (a workspace dir path, feeds link resolution) */
      meta: function () {
        return omniMeta ? { baseUrl: omniMeta.baseUrl, wsRoot: omniMeta.wsRoot || null } : null;
      },
      linkTarget: function () { return omniCfg.linkTarget; },
      stats: function () { return { urls: omniCounts.urls, paths: omniCounts.paths, tracked: omniTracked.length, enabled: omniCfg.enabled }; },
      scan: function () { omniScan(); return omniCounts; },
      open: function (raw) {
        var s = String(raw || '').trim();
        if (/^https?:\/\//i.test(s)) { omniExternalOpen(s); return 'url'; }
        return omniRoutePath({ type: 'path', raw: s, path: s });
      },
      apps: function () { return omniOpenApps.slice(); },
      refreshApps: function () { return omniFetchOpenApps(true); },
      openWith: function (raw, appId, line, col) {
        var s = String(raw || '').trim();
        return omniOpenWith({ type: 'path', raw: s, path: s }, appId, line, col);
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
      contextUrl: function (sid) { return omniContextUrl(sid); },
      openContext: function (sid) { return omniOpenContext(sid); },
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
          mode: thMode, engine: thEngine, trigger: thTrigger, expanded: thExpanded,
          active: thActive, skipped: thSkip,
          buffered: thBuf.length, lines: thLines.length, queued: thQueue.length,
          busy: thBusy, ticker: thCurTicker.length, gateway: !!(omniMeta && omniMeta.baseUrl),
          svc: thSvc.state, cycleId: thSvc.cycleId, headDropped: thHeadDropped, gaps: thGaps
        };
      },
      /* current task ownership + the recovery action this window may take */
      task: function () { return thTaskState(); },
      cancelTask: function () { return thCancelTask(); },
      /* the shared entry: the subtitle hint and the card pill both land here, so
       * one in-flight promise dedupes a double click and no caller posts its own
       * text (thRetryNow only ever re-sends the queued chunk of its own cycle) */
      retryTask: function () { return thRetryTask(); },
      /* set({mode, engine, trigger}) with validation; cycle() walks the display modes */
      set: function (patch) {
        if (patch && patch.mode != null) {
          if (patch.mode === 'off' || patch.mode === 'bilingual' || patch.mode === 'immersive') thMode = patch.mode;
        }
        if (patch && patch.engine != null) thSetEngine(patch.engine);
        if (patch && patch.trigger != null) thSetTrigger(patch.trigger);
        thSavePrefs();
        if (thMode === 'off') { thStopQueue(); thHide(); }
        return thSettingsApiGet();
      },
      cycle: function () { thCycleMode(); return thSettingsApiGet(); },
      setEngine: function (e) { return this.set({ engine: e }); },
      stats: function () {
        return { seg: thStats.segments, req: thStats.requests, cacheHit: thStats.cacheHits, fails: thStats.fails, chars: thStats.charsIn, skipped: thStats.skipped, trigger: thTrigger, buffered: thBuf.length, expanded: thExpanded, lastError: thLastError, lines: thLines, waited: thStats.waited, stopped: thStats.stopped, cancelled: thStats.cancelled, retries: thStats.retries };
      },
      /* test-only force trigger of the expand-mode on-demand translation
       * (production UI relies on the tick's container presence check) */
      flushExpand: function () {
        if (thTrigger !== 'expand') return 'not-expand';
        thExpandTrigger();
        return 'ok';
      },
      probe: function () { return thProbe(); },
      probeState: function () { return thProbeState(); },
      scan: function () { thoughtTick(); return this.get(); }
    },
    setCustomCss: function (p) { return setCustomCss(p); },
    getCustomCss: function () { return getCustomCssState(); },
    /* daemon-pushed config.json snapshot (P1 bridge): the settings card's
     * daemon-key rows read it through spCfgGet; the daemon re-pushes after
     * every outbox consumption and each data cycle */
    config: {
      setSnapshot: function (s) {
        if (!s || typeof s !== 'object' || Array.isArray(s)) return spCfgSnap;
        spCfgSnap = s;
        /* settle the receipt state machine even with the settings card
         * unmounted: pending overrides and a waiting ack must resolve against
         * this snapshot now, or an override pinned by a closed card would
         * answer every later getter with a stale value */
        if (typeof spCfgSettle === 'function') spCfgSettle();
        // a fresh snapshot is newer truth than any acked override (it also
        // carries hand-edits to config.json); keep overrides only for keys
        // with an in-flight patch — those may still land after this snapshot
        var inflight = {};
        for (var id in spCfgPending) {
          var ks = spCfgPending[id].keys;
          for (var i = 0; i < ks.length; i++) inflight[ks[i]] = true;
        }
        for (var k in spCfgLocal) if ((k in s) && !inflight[k]) delete spCfgLocal[k];
        if (typeof spSync === 'function') spSync();
        // a hand-edit to config.json lands here before the next HUD render
        if (typeof hudWidthSync === 'function') hudWidthSync();
        return spCfgSnap;
      },
      snapshot: function () { return spCfgSnap; }
    },
    beam: {
      get: function () { return beamMode; },
      set: function (m) { return setBeamMode(m); },
      state: function () { return beamDiagnostics(); },
      refresh: function () { beamSync(true); return beamDiagnostics(); }
    },
    rim: {
      get: function () { return rimMode; },
      set: function (m) { return setRimMode(m); },
      state: function () { return rimDiagnostics(); },
      refresh: function () { rimSync(true); return rimDiagnostics(); }
    },
    aura: {
      /* persistent static composer under-glow (C 同源分层): get/set the
       * on/off pref, state() = auraDiagnostics() (running/alpha budget
       * coefficients), refresh() re-syncs the static layer in place */
      get: function () { return auraMode; },
      set: function (m) { return setAuraMode(m); },
      state: function () { return auraDiagnostics(); },
      refresh: function () { auraSync(true); return auraDiagnostics(); }
    },
    view: {
      /* host view gate (19d): covered() = full-page settings/automations route
       * active; sync() forces the poll body so tests skip the 1 s interval */
      covered: function () { return viewCovered; },
      sync: function () { viewGateSync(); return viewCovered; }
    },
    unread: {
      configure: function (p) { return unreadConfigure(p); },
      state: function () { return { enabled: unreadEnabled, count: unreadCount, title: document.title }; },
      clear: function () { return unreadClear(); },
      sync: function () { return workSync(); }
    },
    draft: {
      flush: function () { return draftFlushNow(); },
      restore: function () { return draftCheckRestore(); },
      list: function () { return draftReadMap(); }
    },
    isWorking: function () { return zpIsAgentWorking(); },
    openUsage: function () {
      try { window.open(usageUrl, '_blank'); } catch (e) {}
      return usageUrl;
    },
    /* hide = collapse to the gem pebble (zp-hidden class), never display:none:
     * an invisible state needs a visible way back — the pebble IS the affordance.
     * vanish = fully hidden (zp-gone → display:none) via the settings switch;
     * that same switch is the documented way back. */
    hide: function () {
      hideResetTip();
      var hud = document.getElementById('zprism-hud');
      if (hud) {
        hud.classList.remove('zp-gone');
        hud.classList.add('zp-hidden');
      }
      try { localStorage.setItem(LS_HUD_HIDDEN_KEY, '1'); } catch (e) {}
      try { localStorage.removeItem(LS_HUD_GONE_KEY); } catch (e) {}
      if (typeof spSync === 'function') spSync(); // settings-page card switch follows
      renderHudChrome();
    },
    show: function () {
      hideResetTip();
      var hud = document.getElementById('zprism-hud');
      if (hud) {
        hud.classList.remove('zp-hidden');
        hud.classList.remove('zp-gone');
      }
      try { localStorage.removeItem(LS_HUD_HIDDEN_KEY); } catch (e) {}
      try { localStorage.removeItem(LS_HUD_GONE_KEY); } catch (e) {}
      if (typeof spSync === 'function') spSync(); // settings-page card switch follows
      renderHudChrome();
    },
    vanish: function () {
      hideResetTip();
      var hud = document.getElementById('zprism-hud');
      if (hud) {
        hud.classList.remove('zp-hidden');
        hud.classList.add('zp-gone');
      }
      try { localStorage.setItem(LS_HUD_GONE_KEY, '1'); } catch (e) {}
      try { localStorage.removeItem(LS_HUD_HIDDEN_KEY); } catch (e) {}
      if (typeof spSync === 'function') spSync(); // settings-page card switch follows
      renderHudChrome();
    },
    /* native settings page card (19b/19c): open the host settings page
     * steered to the PRISM card, mount/sync it for tests, and drive the
     * settings-center primitives (tab / preset / export / import / reset) */
    settings: {
      open: function () { return typeof spOpenNative === 'function' ? spOpenNative() : 'missing'; },
      mount: function () {
        if (typeof spMountAttempt === 'function') spMountAttempt();
        return Boolean(document.getElementById('zprism-settings-card'));
      },
      present: function () { return Boolean(document.getElementById('zprism-settings-card')); },
      refresh: function () {
        if (typeof spSync === 'function') spSync();
        return Boolean(document.getElementById('zprism-settings-card'));
      },
      /* tab getter/setter — no arg reads, otherwise sets (invalid → current) */
      tab: function (t) {
        if (typeof spGetTab !== 'function') return null;
        if (t == null) return spGetTab();
        return spSetTab(t);
      },
      preset: function (n) { return typeof spApplyPreset === 'function' ? spApplyPreset(n) : 'missing'; },
      /* HUD panel width (hudWidth bridge key): no arg reads the effective px,
       * otherwise sets it — paints the panel now and enqueues through the
       * same bridge path the settings-card stepper uses. */
      hudWidth: function (px) {
        if (px != null && typeof zpHudSetWidth === 'function') zpHudSetWidth(px);
        return typeof spCfgGet === 'function' ? spCfgGet('hudWidth') : null;
      },
      exportPrefs: function () { return typeof spExportSettings === 'function' ? spExportSettings() : null; },
      importPrefs: function (s) {
        return typeof spImportSettings === 'function' ? spImportSettings(s) : { ok: false, error: 'missing' };
      },
      resetPrefs: function () {
        return typeof spResetSettings === 'function' ? spResetSettings() : { ok: false, error: 'missing' };
      },
      /* P3 font override axes (19e): fonts() = live state read;
       * fontDiagnostics() = per-axis mode/len + injected-style presence;
       * setFont(axis, mode[, stack]) flips a mode or commits a new stack
       * (illegal stack → 'invalid', axis falls back to host) */
      fonts: function () {
        return typeof zpFontApiState === 'function' ? zpFontApiState() : null;
      },
      fontDiagnostics: function () {
        return typeof zpFontDiagnostics === 'function' ? zpFontDiagnostics() : null;
      },
      setFont: function (axis, m, v) {
        return typeof zpFontApiSet === 'function' ? zpFontApiSet(axis, m, v) : 'missing';
      },
      /* perf: on-demand render checkup (19f). state() = fold/arm/run/verdict
       * summary; arm() flips the arm flag for the next cover→chat edge;
       * run(force) starts the 10s burst now (force skips the flip, which is
       * what app/tools/perf-diag-test.mjs uses); stop() closes a burst early;
       * reset() drops the arm flag and the result (the fold state stays where the
       * user left it; nothing is ever persisted) */
      perf: {
        state: function () {
          return typeof pdDiagnostics === 'function' ? pdDiagnostics() : { unavailable: true };
        },
        arm: function () {
          return typeof pdArm === 'function' ? pdArm() : 'missing';
        },
        open: function (v) {
          if (typeof pdApiSetOpen !== 'function') return 'missing';
          return v == null ? pdToggleOpen() : pdApiSetOpen(v);
        },
        run: function (force) {
          return typeof pdApiRun === 'function' ? pdApiRun(force) : { unavailable: true };
        },
        /* pure accessors so the verdict thresholds and the sourceURL
         * attribution class stay single-sourced (suite + probes reuse them) */
        verdict: function (p95, gt100) {
          return typeof pdApiVerdict === 'function' ? pdApiVerdict(p95, gt100) : 'missing';
        },
        classify: function (sourceURL) {
          return typeof pdClassSrc === 'function' ? pdClassSrc(sourceURL) : 'missing';
        },
        stop: function () {
          return typeof pdApiStop === 'function' ? pdApiStop() : { unavailable: true };
        },
        reset: function () {
          return typeof pdApiReset === 'function' ? pdApiReset() : { unavailable: true };
        },
        summary: function () {
          return typeof pdSummaryText === 'function' ? pdSummaryText() : '';
        },
      },
      /* modDiag: the capability check sub-card (19g, C2). state() = fold flag,
       * counts and the version evidence as the badge reads it; open(v) mirrors
       * the click route for scripted expansion (assertions still have to read
       * the real DOM); probe() reuses the one /health path the subtitle card
       * already owns; summary() is the desensitized copy payload; reason(r)
       * publishes the category→sentence map so nothing re-implements it. */
      modDiag: {
        state: function () {
          return typeof mdDiagnostics === 'function' ? mdDiagnostics() : { unavailable: true };
        },
        open: function (v) {
          if (typeof mdApiSetOpen !== 'function') return 'missing';
          return v == null ? mdToggleOpen() : mdApiSetOpen(v);
        },
        probe: function () { return typeof mdRunProbe === 'function' ? mdRunProbe() : 'missing'; },
        reset: function () {
          if (typeof mdReset === 'function') mdReset();
          if (typeof mdSyncDom === 'function') mdSyncDom();
          return typeof mdDiagnostics === 'function' ? mdDiagnostics() : { unavailable: true };
        },
        summary: function () { return typeof mdSummaryText === 'function' ? mdSummaryText() : ''; },
        reason: function (r) { return typeof mdReasonTxt === 'function' ? mdReasonTxt(r) : ''; },
      }
    }
  };
