
  /* settings UI moved into the host's native settings page (19b-settings-page):
   * renderPanel/zpDockPanel/zpPlaceFloatPanel/zpFloatPanelNear and the
   * #zp-panel float machinery are retired; #zp-gear and the vial-popover gear
   * now jump to Settings → Appearance → the PRISM card via spOpenNative(). */

  function renderHudChrome() {
    var hud = document.getElementById('zprism-hud');
    if (!hud) return;
    hud.title = hud.classList.contains('zp-hidden') ? uiT('showHudTitle') : '';
    var gear = hud.querySelector('#zp-gear');
    if (gear) gear.title = uiT('settingsTitle');
    var tog = hud.querySelector('#zp-toggle');
    if (tog) tog.title = uiT('hideHudTitle');
  }

  function setUiLang(lang) {
    var next = normUiLang(lang);
    if (!next) return uiLang;
    uiLangPref = next;
    uiLang = zpResolveLang(next);
    try { localStorage.setItem(LS_LANG_KEY, uiLangPref); } catch (e) {}
    renderHudChrome();
    if (__zpApi && __zpApi.data) {
      renderBody(__zpApi.data);
    } else {
      var wait = document.querySelector('#zp-body .zp-wait');
      if (wait) wait.textContent = uiT('waitData');
      effortRowSync();
    }
    renderAge();
    if (ctxData) {
      renderVial();
      vialRefreshOpenPop();
    } else {
      vialDockSync();
    }
    if (typeof spSync === 'function') spSync(); // card follows the pref (auto included)
    if (typeof thLangRepaint === 'function') thLangRepaint(); // live caption is localized too
    if (typeof tpsDashRefreshIfOpen === 'function') tpsDashRefreshIfOpen(); // open dashboard too
    return uiLang;
  }

  function setQuotaMode(mode) {
    var next = normQuotaMode(mode);
    if (!next) return quotaMode;
    quotaMode = next;
    try { localStorage.setItem(LS_QUOTA_MODE_KEY, quotaMode); } catch (e) {}
    if (typeof spSync === 'function') spSync(); // settings-page card follows
    if (__zpApi && __zpApi.data) renderBody(__zpApi.data);
    vialRefreshOpenPop();
    return quotaMode;
  }

  /* ambient floats (HUD/pebble, vial, wb trigger) follow the layer switch via
   * a root attribute: the demote rules appended in each style block carry
   * higher specificity than the base z-index rules, so one attr flips all
   * three atomically. Summoned surfaces (vial pop, wb outline, omni panel/
   * menu/toast, thought subs) are deliberate or transient and stay top-tier. */
  function applyLayerMode() {
    var root = document.documentElement;
    if (layerMode === 'normal') root.setAttribute('data-zp-layer', 'normal');
    else root.removeAttribute('data-zp-layer');
  }
  function setLayerMode(mode) {
    var next = normLayerMode(mode);
    if (!next) return layerMode;
    layerMode = next;
    try { localStorage.setItem(LS_LAYER_KEY, layerMode); } catch (e) {}
    applyLayerMode();
    if (typeof spSync === 'function') spSync(); // settings-page card follows
    return layerMode;
  }

  /* ---- P2 axes: motion level & optical intensity -----------------------
   * One shared fan-out for every optical surface. The JS renderers read the
   * state vars through zpFxScale(): motion 'off' or intensity 0 parks all
   * rAF loops (zero GPU), 'subtle' slows the beam clock and fades the rim,
   * and the vial drops bubbles/wake. The root attrs serve CSS only:
   *   html[data-zp-motion="off"] → our own floats drop transitions/animations
   *   html[data-zp-ambient]      → --zp-ambient scales glow-only CSS */
  function zpFxScale() {
    var amb = ambientIntensity / 100;
    return {
      motion: motionLevel,
      ambient: ambientIntensity,
      enabled: motionLevel !== 'off' && amb > 0,
      alpha: amb * (motionLevel === 'subtle' ? 0.55 : 1),
      speed: motionLevel === 'subtle' ? 0.4 : 1,
    };
  }

  function zpMotionStyleSync() {
    var id = 'zprism-motion-style';
    var el = document.getElementById(id);
    if (motionLevel !== 'off') {
      if (el) el.remove();
      return;
    }
    if (el) return;
    el = document.createElement('style');
    el.id = id;
    el.textContent =
      'html[data-zp-motion="off"] [id^="zprism-"],html[data-zp-motion="off"] [id^="zprism-"] *' +
      '{transition:none!important;animation:none!important}';
    document.documentElement.appendChild(el);
  }

  function applyMotionAxes() {
    var root = document.documentElement;
    if (motionLevel === 'off') root.setAttribute('data-zp-motion', 'off');
    else root.removeAttribute('data-zp-motion');
    if (ambientIntensity >= 100) root.removeAttribute('data-zp-ambient');
    else root.setAttribute('data-zp-ambient', String(ambientIntensity));
    try { root.style.setProperty('--zp-ambient', String(ambientIntensity / 100)); } catch (e) {}
    zpMotionStyleSync();
  }

  /* wake every optical surface after an axis change: beam/rim re-evaluate
   * their gates, the vial re-targets (static frame when parked) */
  function zpFxRefreshAll() {
    if (typeof beamSync === 'function') beamSync(true);
    if (typeof rimSync === 'function') rimSync(true);
    if (typeof auraSync === 'function') auraSync(true); // static layer: re-evaluate intensity gate + alpha
    if (typeof vialBigSyncTarget === 'function') vialBigSyncTarget();
  }

  function setMotionLevel(level) {
    var next = normMotionLevel(level);
    if (!next) return motionLevel;
    motionLevel = next;
    try { localStorage.setItem(LS_MOTION_KEY, motionLevel); } catch (e) {}
    applyMotionAxes();
    zpFxRefreshAll();
    if (typeof spSync === 'function') spSync();
    return motionLevel;
  }

  function setAmbientIntensity(v) {
    var next = normAmbientIntensity(v);
    if (next === null) return ambientIntensity;
    ambientIntensity = next;
    try { localStorage.setItem(LS_AMBIENT_KEY, String(ambientIntensity)); } catch (e) {}
    applyMotionAxes();
    zpFxRefreshAll();
    if (typeof spSync === 'function') spSync();
    return ambientIntensity;
  }

  function buildHud() {
    var hud = document.getElementById('zprism-hud');
    if (hud) return hud;
    hud = document.createElement('div');
    hud.id = 'zprism-hud';
    hud.innerHTML =
      '<div class="zp-head" id="zp-head">' +
      '<span class="zp-gem">◆</span><span class="zp-brand">PRISM</span><span class="zp-dot" id="zp-dot"></span>' +
      '<span class="zp-actions"><span class="zp-btn" id="zp-gear" title="' + uiT('settingsTitle') + '">⚙</span>' +
      '<span class="zp-btn zp-toggle" id="zp-toggle" title="' + uiT('hideHudTitle') + '">–</span></span></div>' +
      '<div class="zp-body" id="zp-body"><div class="zp-wait">' + uiT('waitData') + '</div></div>';
    var style = document.createElement('style');
    style.id = 'zprism-hud-style';
    style.textContent =
      '#zprism-hud{position:fixed;left:14px;bottom:14px;z-index:2147483647;' +
      'font:11px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;' +
      'color:var(--color-foreground,#e5e5e5);background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 86%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 28%,transparent);' +
      /* width is pinned (hudWidth, 240–360, default 280): with position:fixed and
       * no explicit width the panel shrink-wraps its content, so a long model name
       * or a busy lane row silently changed the panel's shape. border-box is
       * spelled out because the host's global reset is not ours to rely on. */
      'border-radius:10px;padding:7px 10px;box-sizing:border-box;' +
      'width:var(--zp-hud-w,280px);min-width:0;max-width:calc(100vw - 28px);' +
      'pointer-events:auto;user-select:none;-webkit-user-select:none;cursor:default;' +
      'box-shadow:0 6px 22px rgba(0,0,0,.45);backdrop-filter:blur(8px)}' +
      /* layer switch (v0.12.5): normal mode sinks the ambient trio below host
       * overlays; attr form outranks the base id rule on specificity */
      '[data-zp-layer="normal"] #zprism-hud{z-index:' + (ZP_LAYER_NORMAL_Z + 2) + '}' +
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
      /* minmax(0,1fr) + min-width:0 on the children: an implicit `auto` grid
       * track never shrinks below its largest min-content contribution, which
       * is how one wide lane row pushed every row past the panel border. */
      '#zprism-hud .zp-body{margin-top:6px;display:grid;gap:5px;grid-template-columns:minmax(0,1fr)}' +
      '#zprism-hud .zp-body>*{min-width:0}' +
      '#zprism-hud.zp-collapsed .zp-body{display:none}' +
      '#zprism-hud .zp-wait{opacity:.55}' +
      '#zprism-hud .zp-row{display:grid;gap:1px}' +
      /* 定宽面板下标签行的收放方向：标签永不压缩（宿主文案短），数值侧省略号
       * 兜底 — 溢出好过把内容顶出边框。数值侧只作用于 HUD 自己的 .zp-lab。 */
      '#zprism-hud .zp-lab{display:flex;justify-content:space-between;gap:10px;opacity:.75;min-width:0}' +
      '#zprism-hud .zp-lab>*:first-child{flex:none}' +
      '#zprism-hud .zp-val{font-variant-numeric:tabular-nums}' +
      '#zprism-hud .zp-lab>.zp-val{min-width:0;flex:0 1 auto;text-align:right;' +
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '#zprism-hud .zp-bar{height:3px;border-radius:2px;overflow:hidden;' +
      'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
      '#zprism-hud .zp-fill{height:100%;background:var(--color-brand,#2dd4bf);border-radius:2px}' +
      '#zprism-hud .zp-sub{opacity:.6;font-size:10px}' +
      /* 今日模型: one span per model so wrapping is atomic — a name that does
       * not fit moves whole to the next line. max-width:100% + ellipsis only
       * bites at the narrowest panel (240px) where a single long id cannot fit
       * any line: clipping beats spilling past the border or hyphen-splitting. */
      '#zprism-hud .zp-sub.zp-mrow{display:flex;flex-wrap:wrap;gap:1px 9px}' +
      '#zprism-hud .zp-sub.zp-mrow>span{white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}' +
      /* quota credibility: one dot, no permanent text — the words live in title
       * and, for the vial popover, in a detail line (docs/DECISIONS.md Q-series) */
      '#zprism-hud .zp-qcred{display:inline-block;flex:none;width:5px;height:5px;border-radius:50%;' +
      'margin-left:4px;vertical-align:middle;' +
      'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
      '#zprism-hud .zp-qcred[data-zp-qcred="stale"]{background:var(--color-warning,#f59e0b)}' +
      '#zprism-hud .zp-qcred[data-zp-qcred="invalid"]{background:var(--color-destructive,#ef4444)}' +
      '#zprism-hud .zp-reset-pill{display:inline-flex;align-items:center;gap:2px;margin-left:5px;padding:0 5px;' +
      'border-radius:999px;font-size:10px;line-height:1.45;font-weight:600;color:var(--color-brand);' +
      'background:color-mix(in srgb,var(--color-brand) 16%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand) 34%,transparent);vertical-align:baseline;' +
      'cursor:default;transition:background .12s ease,border-color .12s ease}' +
      '#zprism-hud .zp-reset-pill:hover{background:color-mix(in srgb,var(--color-brand) 26%,transparent);' +
      'border-color:color-mix(in srgb,var(--color-brand) 62%,transparent)}' +
      '#zprism-reset-tip{position:fixed;z-index:2147483647;pointer-events:none;display:none;' +
      'min-width:196px;max-width:264px;padding:8px 10px;border-radius:9px;' +
      'font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;' +
      'color:var(--color-foreground,#e5e5e5);' +
      'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 28%,transparent);' +
      'box-shadow:var(--zp-tip-shadow,0 8px 24px rgba(0,0,0,.45));backdrop-filter:blur(8px);' +
      'user-select:none;-webkit-user-select:none}' +
      '#zprism-reset-tip .zp-rt-head{display:flex;align-items:center;justify-content:space-between;gap:10px;' +
      'font-size:10px;font-weight:700;letter-spacing:.07em;margin-bottom:5px}' +
      '#zprism-reset-tip .zp-rt-title{display:inline-flex;align-items:center;gap:4px}' +
      '#zprism-reset-tip .zp-rt-ic{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-reset-tip .zp-rt-cnt{opacity:.7;font-variant-numeric:tabular-nums;letter-spacing:0}' +
      '#zprism-reset-tip .zp-rt-cd{font-size:13px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.35;margin:1px 0 4px}' +
      '#zprism-reset-tip .zp-rt-row{display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:10px}' +
      '#zprism-reset-tip .zp-rt-lab{opacity:.58;flex:none}' +
      '#zprism-reset-tip .zp-rt-val{font-variant-numeric:tabular-nums;white-space:nowrap}' +
      '#zprism-reset-tip .zp-rt-list{margin-top:6px;padding-top:5px;display:grid;gap:2px;' +
      'border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
      '#zprism-reset-tip .zp-rt-sub{opacity:.52;font-size:9.5px;margin-top:2px}' +
      '#zprism-hud .zp-speed{border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);padding-top:3px}' +
      '#zprism-hud .zp-age{margin-top:2px;opacity:.45;font-size:10px;text-align:right}' +
      '#zprism-hud .zp-eff{display:flex;justify-content:space-between;align-items:center;gap:8px;' +
      'cursor:pointer;padding-top:4px;' +
      'border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent)}' +
      '#zprism-hud .zp-eff:hover .zp-eff-val{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-eff-lab{opacity:.6;font-size:10px;letter-spacing:.08em}' +
      '#zprism-hud .zp-eff-val{font-weight:700}' +
      /* hidden state: the hud itself shrinks to a gem pebble (◆ + sync dot) —
       * a visible way back that drags like the hud and restores on click. The
       * hint animation plays on every class attach (hide + boot restore) so the
       * pebble announces where the hud went; resting opacity stays findable */
      '#zprism-hud.zp-hidden{width:auto;min-width:0;max-width:none;padding:2px 7px;opacity:.55;' +
      'background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 55%,transparent);' +
      'border-color:transparent;box-shadow:none;cursor:pointer;' +
      'animation:zp-pebble-hint 1.4s ease-out}' +
      '#zprism-hud.zp-hidden:hover{opacity:.95;' +
      'background:color-mix(in srgb,var(--color-sidebar,#0a0a0a) 86%,transparent);' +
      'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 28%,transparent)}' +
      '#zprism-hud.zp-hidden .zp-brand,#zprism-hud.zp-hidden .zp-toggle,' +
      '#zprism-hud.zp-hidden .zp-body{display:none}' +
      '#zprism-hud.zp-hidden .zp-head{cursor:pointer;gap:5px}' +
      '@keyframes zp-pebble-hint{from{opacity:1}to{opacity:.55}}' +
      /* fully hidden (settings switch): display:none — invisible by design.
       * The visible way back is the settings switch, surfaced via the HUD
       * gear → spOpenNative() jump and the settings-center row. */
      '#zprism-hud.zp-gone{display:none}' +
      /* session swimlanes (v0.22, 08l): two recent conversations under TODAY;
       * swarm pill (running/total) expands an inline per-agent drawer.
       * v0.22.x 定宽面板下的两行泳道（POC B 案）：第一行 状态点 + 会话名 + 蜂群
       * 胶囊，第二行 迷你曲线 + t/s + 段数/累计 tok — 单行塞不下 280px，信息一律
       * 保留，不砍 spark 也不砍段数。 */
      '#zprism-hud #zp-lanes{min-width:0}' +
      '#zprism-hud .zp-lanes-head{display:flex;justify-content:space-between;align-items:baseline;' +
      'margin-top:3px;font-size:9px;letter-spacing:.14em;opacity:.62;' +
      'border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);padding-top:5px}' +
      '#zprism-hud .zp-lanes-empty{font-size:9.5px;opacity:.4;padding:3px 0 1px}' +
      '#zprism-hud .zp-lanes-open{opacity:.7;cursor:pointer;letter-spacing:.04em;color:var(--color-brand,#2dd4bf)}' +
      '#zprism-hud .zp-lanes-open:hover{opacity:1}' +
      '#zprism-hud .zp-lane{display:flex;flex-wrap:wrap;align-items:center;gap:2px 6px;' +
      'padding:3px 4px;margin:0 -4px;border-radius:7px;cursor:pointer;min-width:0;overflow:hidden}' +
      '#zprism-hud .zp-lane:hover{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 8%,transparent)}' +
      '#zprism-hud .zp-lane-dot{width:6px;height:6px;border-radius:50%;' +
      'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 40%,transparent);flex:none}' +
      '#zprism-hud .zp-lane-dot.gen{background:var(--color-success,#22c55e)}' +
      '#zprism-hud .zp-lane-name{font-weight:700;font-size:10.5px;min-width:60px;overflow:hidden;' +
      'text-overflow:ellipsis;white-space:nowrap;flex:1 1 60px}' +
      '#zprism-hud .zp-lane-l2{flex:1 1 100%;display:flex;align-items:center;gap:6px;' +
      'margin-left:11px;min-width:0}' +
      '#zprism-hud .zp-lane-l2 .zp-lane-meta{opacity:.42}' +
      '#zprism-hud .zp-lane-spark{flex:0 1 54px;min-width:22px}' +
      '#zprism-hud .zp-lane-right{margin-left:auto;text-align:right;flex:0 1 auto;min-width:0;font-variant-numeric:tabular-nums}' +
      '#zprism-hud .zp-lane-tps b{font-weight:800;font-size:11px;font-variant-numeric:tabular-nums}' +
      '#zprism-hud .zp-lane-tps small{font-size:8.5px;opacity:.55}' +
      '#zprism-hud .zp-lane-meta{font-size:8.5px;opacity:.45;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '#zprism-hud .zp-lane-swarm{display:inline-flex;align-items:center;gap:3px;flex:none;' +
      'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);border-radius:999px;' +
      'padding:0 6px;font-size:9px;opacity:.75;cursor:pointer;line-height:1.7;white-space:nowrap}' +
      '#zprism-hud .zp-lane-swarm:hover{opacity:1;border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 40%,transparent)}' +
      '#zprism-hud .zp-lane-swarm i{width:5px;height:5px;border-radius:50%;' +
      'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent);flex:none}' +
      '#zprism-hud .zp-lane-swarm.run i{background:var(--color-success,#22c55e)}' +
      '#zprism-hud .zp-lane-swarm.open{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 55%,transparent);opacity:1}' +
      '#zprism-hud .zp-lane-drawer{margin:1px 0 3px 16px;border-left:2px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 35%,transparent);' +
      'padding:1px 0 1px 8px;display:none}' +
      '#zprism-hud .zp-lane-drawer.on{display:block}' +
      '#zprism-hud .zp-lane-swrow{display:flex;align-items:center;gap:6px;padding:1.5px 0;font-size:9.5px}' +
      '#zprism-hud .zp-lane-swdot{width:5px;height:5px;border-radius:50%;' +
      'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 40%,transparent);flex:none}' +
      '#zprism-hud .zp-lane-swrow.run .zp-lane-swdot{background:var(--color-success,#22c55e)}' +
      '#zprism-hud .zp-lane-swname{font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}' +
      '#zprism-hud .zp-lane-swtok{opacity:.55}' +
      '#zprism-hud .zp-lane-swctx{opacity:.4;font-size:8.5px}' +
      '#zprism-hud .zp-lane-swtps{margin-left:auto;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}' +
      '#zprism-hud .zp-lane-swtps small{font-size:8px;opacity:.55;font-weight:400}' +
      '#zprism-hud .zp-lane-draw-more{opacity:.4;font-size:8.5px;padding:1px 0}' +
      '#zprism-hud .zp-warn{margin-top:4px;padding:3px 6px;border-radius:4px;font-size:10px;line-height:1.35;color:var(--color-warning,#f59e0b);background:color-mix(in srgb,var(--color-warning,#f59e0b) 10%,transparent);border:1px solid color-mix(in srgb,var(--color-warning,#f59e0b) 28%,transparent);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}';
    document.documentElement.appendChild(style);
    document.documentElement.appendChild(hud);

    /* drag by the head; a clean click pebbles the HUD (hide) — and when
     * pebbled, the same click is the way back (show) */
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
      } else if (hud.classList.contains('zp-hidden')) {
        window.__zprism.show(); // pebble click is the way back from hide
      } else {
        window.__zprism.hide(); // clean head click = pebble (same as –)
      }
    });

    /* the – button pebbles the HUD directly; pointerdown on it is excluded
     * from the drag state above, so wire its own click here */
    hud.querySelector('#zp-toggle').addEventListener('click', function (e) {
      e.stopPropagation();
      window.__zprism.hide();
    });

    /* v0.12.4: quota/reset rows are display-only — the browser jump is cut to
     * avoid a second reset entry beside the host's native quota panel; the
     * vial popover link + openUsage API remain the explicit console entries */
    var bodyEl = hud.querySelector('#zp-body');
    bodyEl.addEventListener('click', function (e) {
      if (e.target.closest('#zp-eff')) {
        var api = window.__zprism;
        if (api && api.effort) api.effort.cycle();
      }
    });
    bodyEl.addEventListener('mouseover', function (e) {
      if (zpStale()) return;
      var pill = e.target && e.target.closest ? e.target.closest('.zp-reset-pill') : null;
      if (pill) {
        if (pill !== resetTipPill) showResetTip(pill);
      } else if (resetTipPill) {
        hideResetTip();
      }
    });
    bodyEl.addEventListener('mouseout', function (e) {
      if (zpStale() || !resetTipPill) return;
      var fromPill = e.target && e.target.closest ? e.target.closest('.zp-reset-pill') : null;
      if (!fromPill) return;
      var toPill = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.zp-reset-pill') : null;
      if (toPill !== fromPill) {
        if (toPill) showResetTip(toPill);
        else hideResetTip();
      }
    });
    bodyEl.addEventListener('mouseleave', function () {
      if (!zpStale() && resetTipPill) hideResetTip();
    });
    zpAddListener(window, 'blur', hideResetTip);
    zpAddListener(window, 'resize', hideResetTip);
    zpAddListener(document, 'visibilitychange', function () {
      if (document.hidden) hideResetTip();
    });

    /* settings: the gear jumps to the host's native settings page (Appearance
     * section, PRISM card) — the float panel is retired. The gear must stay
     * clickable while pebbled/vanished-adjacent states hide the other chrome,
     * so it is excluded from the zp-hidden CSS sweep below (kept via re-show
     * rule) and from the drag/click guards. */
    hud.querySelector('#zp-gear').addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof spOpenNative === 'function') spOpenNative();
    });

    /* restore position / hidden state */
    try {
      var pos = JSON.parse(localStorage.getItem(LS_HUD_POS_KEY) || 'null');
      if (pos && isFinite(pos.l) && isFinite(pos.t)) positionHud(pos.l, pos.t);
    } catch (e) {}
    try {
      if (localStorage.getItem(LS_HUD_GONE_KEY) === '1') { hud.classList.add('zp-gone'); }
      else if (localStorage.getItem(LS_HUD_HIDDEN_KEY) === '1') { hud.classList.add('zp-hidden'); hud.title = uiT('showHudTitle'); }
    } catch (e) {}
    hudWidthSync();
    zpAddDisposer(function () {
      if (zpAgeObs) { try { zpAgeObs.disconnect(); } catch (e) {} zpAgeObs = null; }
      hideResetTip();
    });
    /* "sync Ns ago" & effort-row tickers: started at mount time and cleared on cleanup */
    zpAddInterval(renderAge, 5000);
    zpAddInterval(effortRowSync, 2000, { pauseWhenHidden: true });
    return hud;
  }

  /* hudWidth lives in config.json (settings-card bridge), not localStorage:
   * the renderer only mirrors it into --zp-hud-w. Same clamp as
   * app/config-bridge.mjs normalizeHudWidth — the 240–360 domain is written
   * twice on purpose (the CSS fallback and here) because the payload cannot
   * import the daemon module; settings-center-test pins the two against each
   * other. No bridge value yet (older daemon / first tick) keeps 280px. */
  function hudWidthSync() {
    var el = document.getElementById('zprism-hud');
    if (!el) return;
    var want = '';
    if (typeof spCfgGet === 'function') {
      var raw = Number(spCfgGet('hudWidth'));
      if (isFinite(raw) && raw >= 240 && raw <= 360) want = Math.round(raw) + 'px';
    }
    if (el.style.getPropertyValue('--zp-hud-w') !== want) {
      if (want) el.style.setProperty('--zp-hud-w', want);
      else el.style.removeProperty('--zp-hud-w');
    }
  }

  /* setter for the settings-card stepper and the API: the bridge normalizer
   * owns the domain (clamp 240–360, non-numeric → 280), so this only forwards
   * and then paints whatever the effective value ended up being. */
  function zpHudSetWidth(px) {
    if (typeof spCfgApply === 'function') spCfgApply('hudWidth', px);
    hudWidthSync();
    if (typeof spSync === 'function') spSync();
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
    hideResetTip();
    if (ctxData) vialSchedulePlace();
  }

  var zpAgeObs = null;
  function renderAge() {
    var el = document.getElementById('zp-age');
    if (!el) return;
    var api = window.__zprism;
    if (!api || !api.dataAt) { el.textContent = ''; return; }
    var s = Math.round((Date.now() - api.dataAt) / 1000);
    var txt = s < 10 ? uiT('syncNow') : (uiT('syncAgoPrefix') + s + uiT('syncAgoSuffix'));
    if (el.textContent !== txt) el.textContent = txt;
  }
  function watchAgeGuard() {
    if (zpAgeObs) { try { zpAgeObs.disconnect(); } catch (e) {} zpAgeObs = null; }
    var el = document.getElementById('zp-age');
    if (!el || typeof MutationObserver !== 'function') return;
    // Neutralize pre-v0.12.1 unguarded setInterval closures still alive on a
    // hot-upgraded document that overwrite #zp-age with English "sync ...".
    zpAgeObs = new MutationObserver(function () {
      if (zpStale()) { zpAgeObs.disconnect(); return; }
      if (uiLang === 'zh' && /^sync /.test(el.textContent || '')) renderAge();
    });
    zpAgeObs.observe(el, { childList: true, characterData: true, subtree: true });
  }

  function renderBody(d) {
    hudWidthSync();
    var body = document.getElementById('zp-body');
    if (!body) return;
    var html = [];
    var rowOpen = '<div class="zp-row">';
    var q = d.quota || {};
    var rst = (d && 'reset' in d) ? d.reset : resetData;
    var pill5h = (rst && rst.fiveHour > 0)
      ? resetPillHtml(rst.fiveHour, rst.fiveHourNearestExpireAt != null ? rst.fiveHourNearestExpireAt : rst.nearestExpireAt, 'zp-reset-5h', '5h')
      : '';
    var pillWeek = (rst && rst.weekly > 0)
      ? resetPillHtml(rst.weekly, rst.weeklyNearestExpireAt != null ? rst.weeklyNearestExpireAt : rst.nearestExpireAt, 'zp-reset-week', 'week')
      : '';
    if (q.fiveHour) {
      html.push(quotaRowHtml(uiT('row5h') + pill5h, q.fiveHour.used, q.fiveHour.limit, q.fiveHour.resetAt, '5h', q.fiveHour));
      pill5h = '';
    }
    if (q.weekly) {
      html.push(quotaRowHtml(uiT('rowWeek') + pillWeek, q.weekly.used, q.weekly.limit, q.weekly.resetAt, 'week', q.weekly));
      pillWeek = '';
    }
    if (q.mcp) {
      html.push(quotaRowHtml(uiT('rowMcp'), q.mcp.used, q.mcp.limit, q.mcp.refreshAt || q.mcp.resetAt || null, 'mcp', q.mcp));
    }
    if (pill5h || pillWeek) {
      html.push(rowOpen + '<div class="zp-lab"><span>' + uiT('rowReset') + '</span><span>' + pill5h + pillWeek + '</span></div></div>');
    }
    /* start-plan tier (08n): granted buckets stand in for the absent 5h/weekly
     * pools, directly above TODAY */
    if (((d && d.ctx && d.ctx.planKind) || (ctxData && ctxData.planKind)) === 'start-plan') {
      var splanRow = splanHudRowHtml(Date.now());
      if (splanRow) html.push(splanRow);
    }
    var u = d.usage;
    if (u) {
      var subTodayTok = (Number(u.subagentTokensIn) || 0) + (Number(u.subagentTokensOut) || 0);
      var subTodayHtml = subTodayTok > 0
        ? '<div class="zp-sub" data-zp-subtoday="1">' + uiT('hudSubToday') + fmt(subTodayTok) + '</div>'
        : '';
      html.push(rowOpen + '<div class="zp-lab"><span>' + uiT('rowToday') + '</span><span class="zp-val">' +
        uiT('inTok') + fmt(u.tokensIn) + ' · ' + uiT('outTok') + fmt(u.tokensOut) + '</span></div>' +
        '<div class="zp-sub">' + uiT('cacheTok') + fmt(u.cacheRead) + ' · ' + (u.requests || 0) + uiT('reqUnit') + '</div>' +
        subTodayHtml + '</div>');
      if (u.models && u.models.length) {
        // atomic chips: the gap is the separator, so a model name that does not
        // fit moves whole to the next line instead of breaking mid-identifier
        var tops = u.models.slice(0, 3).map(function (m) {
          return '<span>' + wbEsc(String(m.model || '').replace(/^.*\//, '')) + ' ×' + Number(m.count || 0) + '</span>';
        }).join('');
        html.push('<div class="zp-sub zp-mrow">' + tops + '</div>');
      }
    }
    var sp = (d && 'speed' in d) ? d.speed : speedData;
    if (sp && sp.sampleCount > 0 && sp.sessionAvgTps != null) {
      var tpsTxt = fmtTps(sp.sessionAvgTps);
      if (tpsTxt) {
        var spParts = [tpsTxt];
        var ttftTxt = fmtMs(sp.lastTtftMs);
        if (ttftTxt) spParts.push(uiT('ttft') + ttftTxt);
        var tipParts = [uiT('speedAvgTip') + tpsTxt];
        if (sp.lastTps != null && fmtTps(sp.lastTps)) tipParts.push(uiT('speedLastTip') + fmtTps(sp.lastTps));
        if (ttftTxt) tipParts.push(uiT('ttft') + ttftTxt);
        tipParts.push(sp.sampleCount + uiT('speedTurnsTip'));
        if (sp.subagentTokens > 0) tipParts.push(uiT('speedSubTip') + fmt(sp.subagentTokens));
        tipParts.push(uiT('metricScopeTip'));
        html.push('<div class="zp-row zp-speed" id="zp-speed" title="' + tipParts.join(' · ') + '">' +
          '<div class="zp-lab"><span>' + uiT('rowSpeed') + '</span><span class="zp-val">' + spParts.join(' · ') + '</span></div></div>');
      }
    }
    var warns = [];
    var warnTips = [];
    var dbErr = d && d.diag && d.diag.dbError;
    if (dbErr && dbErr.message) {
      warns.push(uiT('errDb'));
      warnTips.push((dbErr.op ? dbErr.op + ': ' : '') + String(dbErr.message));
    }
    var provKind = (d && d.ctx && d.ctx.providerKind) || (ctxData && ctxData.providerKind) || null;
    var planKind = (d && d.ctx && d.ctx.planKind) || (ctxData && ctxData.planKind) || null;
    /* The page never sees upstream prose, so the warning keys off the round's
     * controlled class instead of a message string. A source with no credential
     * to use never applied and stays quiet, as before. The monitor source has
     * no 5h/weekly pool for the start plan at all, so on that tier an empty
     * observation is the tier's shape, not a quota fault. */
    var monRec = q && q.obs && q.obs.sources && q.obs.sources.monitor;
    if (monRec && monRec.attemptResult === 'failed' && !q.fiveHour && !q.weekly &&
        provKind !== 'third' && provKind !== 'apikey' && planKind !== 'start-plan') {
      warns.push(uiT('errQuota'));
      warnTips.push('quota: ' + (monRec.errorClass || 'unknown'));
    }
    if (warns.length) {
      html.push('<div class="zp-warn" id="zp-hud-warn" title="' + wbEsc(warnTips.join(' · ').slice(0, 160)) + '">' + wbEsc(warns.join(' · ')) + '</div>');
    }
    var hasLanes = !!(d && d.catalog && Array.isArray(d.catalog.sessions) && d.catalog.sessions.length);
    if (!html.length && !hasLanes) html.push('<div class="zp-wait">' + uiT('noData') + '</div>');
    html.push('<div class="zp-age" id="zp-age"></div>');
    body.innerHTML = html.join('');
    // lanes (v0.22) live between the rows and the age line; renderBody runs on
    // every push, so the catalog must repaint here or the next wipe drops it
    renderLanes(d);
    lanesWire();
    splanHudWire();
    if (typeof tpsDashEnsure === 'function') tpsDashEnsure();
    renderAge();
    watchAgeGuard();
    effortRowSync(); // renderBody wipes the body; re-add the effort row now
    syncResetTipAfterRender();
  }

  /* age ticker is registered via zpAddInterval inside buildHud() */

