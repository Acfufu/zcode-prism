  /* ---- context vial popover & composer telemetry dock (upstream-aligned) --
   * Two-column ↔ slim-bar context breakdown popover (left: 46×176 WebGL2
   * optical vial + tick ruler + live tok/s; right: segmented context bar,
   * telemetry, model row, Quota/Trend/Cache tabs — cache tab body & hit
   * sparkline live in 08h-cache-tab.js) paired with the composer
   * telemetry pill (dot % + tok/s · cache%).
   *
   * Key invariants:
   *   • Pure declarations at top level (document-start safety).
   *   • #zprism-vial-pop stays display:block when open (inner .zp-vc-grid
   *     owns the layout; [data-zp-vial-mode="bar"] hides .zp-vc-l & narrows
   *     the card from 476px to 344px) so display==='block' checks stay valid.
   *   • Popover skeleton & big-vial canvas are built ONCE; refreshes mutate
   *     only text/bars/list slots so the WebGL2 context is never torn down.
   *   • Big-vial GL initializes lazily on first popover open in vial mode and
   *     parks rAF whenever the popover closes, switches to bar mode, settles,
   *     or document.hidden.
   *   • Zero bare color literals outside var(--*, fallback) (color ratchet). */
  var VIAL_BIG_W = 46, VIAL_BIG_H = 176;
  var VIAL_BIG_R_IN = 18.6, VIAL_BIG_CH_TOP = 18, VIAL_BIG_CH_BOT = 158;
  var VIAL_BIG_BUB = 14;
  var VIAL_TICK_LEVELS = [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875];

  var VIAL_GEO_BIG = {
    uw: '46.0', uh: '176.0', cx: '23.0', rOut: '21.0', rIn: '18.6',
    yMid: '88.0', hOut: '86.0', rcOut: '14.0', hIn: '83.4', rcIn: '12.4',
    chTop: '18.0', chBot: '158.0', persp: '5.6', nsc: '0.42', ssc: '1.55',
    thx: '12.0', nb: VIAL_BIG_BUB,
    thA: '14.0', thB: '162.0',
    thWin: 'smoothstep(14.0, 30.0, px.y) * (1.0 - smoothstep(146.0, 162.0, px.y))'
  };

  var VBP = null; // big-vial physics state (lazy)
  var vialBigGl = null; // big-vial WebGL2 context state (lazy)
  var vialPopAnchor = null; // element the popover is currently anchored to
  var vialPopTab = 'quota'; // 'quota' | 'trend' | 'cache'
  var vialLastNonPlan = false; // tracks plan ↔ non-plan flip to auto-default tab
  var vialDockLastPos = null; // { x, y, w } — skip redundant dock writes

  var VIAL_POP_CSS =
    /* ---- two-column popover shell (vial | bar modes) ---- */
    '#zprism-vial-pop{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;width:476px;max-width:calc(100vw - 16px);' +
    'border-radius:16px;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;' +
    'font:12px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-popover,#161616) 94%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);' +
    'box-shadow:var(--zp-pop-shadow,0 18px 48px rgba(0,0,0,.48));' +
    'backdrop-filter:blur(20px) saturate(1.25);-webkit-backdrop-filter:blur(20px) saturate(1.25);' +
    'user-select:none;-webkit-user-select:none}' +
    '#zprism-vial-pop[data-zp-vial-mode="bar"]{width:344px}' +
    '#zprism-vial-pop::-webkit-scrollbar{width:4px}' +
    '#zprism-vial-pop::-webkit-scrollbar-thumb{border-radius:99px;background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 18%,transparent)}' +
    '#zprism-vial-pop .zp-v-glow{fill-opacity:calc(.24 * var(--zp-ambient,1))}' +
    '#zprism-vial-pop .zp-vc-grid{display:grid;grid-template-columns:132px minmax(0,1fr)}' +
    '#zprism-vial-pop[data-zp-vial-mode="bar"] .zp-vc-grid{grid-template-columns:minmax(0,1fr)}' +
    '#zprism-vial-pop[data-zp-vial-mode="bar"] .zp-vc-l{display:none}' +
    /* left column: CTX header + 46x176 optical stage + capacity ticks + tok/s */
    '#zprism-vial-pop .zp-vc-l{display:grid;grid-template-rows:auto 1fr auto;padding:14px 12px 12px;' +
    'border-right:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-vial-pop .zp-vc-ctxrow{display:flex;justify-content:space-between;align-items:baseline;padding:0 2px}' +
    '#zprism-vial-pop .zp-vc-ctxlab{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 48%,transparent);' +
    'font-weight:700;letter-spacing:.12em;font-size:11px}' +
    '#zprism-vial-pop .zp-vc-ctxpct{font-weight:800;font-size:15px;font-variant-numeric:tabular-nums}' +
    '#zprism-vial-pop .zp-vc-stagewrap{display:flex;justify-content:center;align-items:center;gap:7px;padding:12px 0 10px}' +
    '#zprism-vial-pop .zp-vc-stage{position:relative;width:' + VIAL_BIG_W + 'px;height:' + VIAL_BIG_H + 'px;cursor:pointer;flex:none}' +
    '#zprism-vial-pop .zp-vc-stage.zp-vial-empty{opacity:.5}' +
    '#zprism-vial-pop .zp-vc-fb{position:absolute;left:2px;right:2px;top:4px;bottom:4px;border-radius:14px;overflow:hidden;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 36%,transparent)}' +
    '#zprism-vial-pop .zp-vc-fbfill{position:absolute;left:0;right:0;bottom:0;height:0%;' +
    'background:var(--color-brand,#2dd4bf);border-radius:0 0 12px 12px;transition:height .3s ease}' +
    '#zprism-vial-pop .zp-vc-stage canvas{display:none}' +
    '#zprism-vial-pop .zp-vc-stage.zp-vial-gl .zp-vc-fb{visibility:hidden}' +
    '#zprism-vial-pop .zp-vc-stage.zp-vial-gl canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block}' +
    '#zprism-vial-pop .zp-vc-ticks{position:relative;width:42px;height:' + VIAL_BIG_H + 'px;flex:none}' +
    '#zprism-vial-pop .zp-vc-tick{position:absolute;left:0;height:0;display:flex;align-items:center;gap:5px;' +
    'transform:translateY(-50%);font-size:10px;font-variant-numeric:tabular-nums;white-space:nowrap;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
    '#zprism-vial-pop .zp-vc-tick i{display:block;width:5px;height:1.5px;border-radius:1px;background:currentColor;opacity:.75}' +
    '#zprism-vial-pop .zp-vc-tick.minor i{width:3px;opacity:.42}' +
    '#zprism-vial-pop .zp-vc-tick.minor span{display:none}' +
    '#zprism-vial-pop .zp-vc-tick.hot{color:var(--color-brand,#2dd4bf);font-weight:700}' +
    '#zprism-vial-pop .zp-vc-tps{text-align:center;font-size:12px;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);min-height:17px}' +
    /* right column: header + summary + segmented bar + telemetry + model + quota/trend */
    '#zprism-vial-pop .zp-vc-r{padding:14px 16px;display:grid;grid-template-columns:minmax(0,1fr);gap:0;min-width:0;align-content:start}' + // minmax(0,1fr) caps the implicit track: the nowrap model row used to blow the column 19px past its content box, clipping right-aligned values at the popover border
    '#zprism-vial-pop .zp-vc-hrow{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
    '#zprism-vial-pop .zp-vc-title{font-weight:800;font-size:14px;letter-spacing:.01em}' +
    '#zprism-vial-pop .zp-vc-tools{display:inline-flex;align-items:center;gap:6px;flex:none}' +
    '#zprism-vial-pop .zp-vc-pillbtn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:6px;' +
    'height:25px;padding:0 10px;border-radius:999px;cursor:pointer;font-size:11.5px;font-weight:600;' +
    'color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-vial-pop .zp-vc-pillbtn:hover{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 50%,transparent)}' +
    '#zprism-vial-pop .zp-vc-pillbtn i{width:6px;height:6px;border-radius:50%;background:var(--color-brand,#2dd4bf);' +
    'box-shadow:0 0 6px color-mix(in srgb,var(--color-brand,#2dd4bf) 80%,transparent)}' +
    '#zprism-vial-pop .zp-vc-pillbtn.bar{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 72%,transparent)}' +
    '#zprism-vial-pop .zp-vc-pillbtn.bar i{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 48%,transparent);box-shadow:none}' +
    '#zprism-vial-pop .zp-vc-gearbtn{all:unset;box-sizing:border-box;width:25px;height:25px;border-radius:999px;' +
    'display:inline-flex;align-items:center;justify-content:center;cursor:pointer;font-size:12px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-vial-pop .zp-vc-gearbtn:hover{color:var(--color-foreground,#e5e5e5);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 50%,transparent)}' +
    /* manual quota refresh (08f): idle ↻ → spinner → ✓ flash / warn tint */
    '#zprism-vial-pop .zp-vc-rebtn{font-size:13px;line-height:1}' +
    '#zprism-vial-pop .zp-vc-rebtn[hidden]{display:none}' +
    '#zprism-vial-pop .zp-vc-rebtn.loading{animation:zp-vc-spin .9s linear infinite;pointer-events:none;opacity:.7}' +
    '#zprism-vial-pop .zp-vc-rebtn.ok{color:var(--color-success,#22c55e);' +
    'border-color:color-mix(in srgb,var(--color-success,#22c55e) 45%,transparent)}' +
    '#zprism-vial-pop .zp-vc-rebtn.fail{color:var(--color-warning,#f59e0b);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 45%,transparent)}' +
    '@keyframes zp-vc-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}' +
    '#zprism-vial-pop .zp-vc-big{margin-top:9px;font-weight:800;font-size:15.5px;letter-spacing:.01em;font-variant-numeric:tabular-nums}' +
    '#zprism-vial-pop .zp-vc-sub{margin-top:2px;font-size:12px;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 65%,transparent)}' +
    /* segmented context bar + 80% warning marker */
    '#zprism-vial-pop .zp-vc-cbar{position:relative;margin-top:11px;height:7px;border-radius:4px;display:flex;overflow:visible;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 11%,transparent)}' +
    '#zprism-vial-pop .zp-vc-seg{height:100%;min-width:0;transition:width .35s ease,filter .15s ease;cursor:default}' +
    '#zprism-vial-pop .zp-vc-seg:hover{filter:brightness(1.35) saturate(1.1)}' +
    '#zprism-vial-pop .zp-vc-seg:first-child{border-radius:4px 0 0 4px}' +
    '#zprism-vial-pop .zp-vc-seg+.zp-vc-seg{margin-left:1.5px;border-radius:2px}' +
    '#zprism-vial-pop .zp-vc-seg.cache{background:linear-gradient(90deg,color-mix(in srgb,var(--color-brand,#2dd4bf) 74%,var(--color-background,#0a0a0a)),var(--color-brand,#2dd4bf))}' +
    '#zprism-vial-pop .zp-vc-seg.fresh{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 78%,var(--color-foreground,#e5e5e5))}' +
    '#zprism-vial-pop .zp-vc-seg.out{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 50%,var(--color-foreground,#e5e5e5))}' +
    '#zprism-vial-pop .zp-vc-mark80{position:absolute;top:-2px;bottom:-2px;left:80%;width:1.5px;border-radius:1px;background:var(--color-warning,#f59e0b);opacity:.85;pointer-events:none}' +
    /* transcript composition card (official-style dot list, collapsed by default) */
    '#zprism-vial-pop .zp-vc-brk{margin-top:7px;font-size:11.5px}' +
    '#zprism-vial-pop .zp-vc-brk-sum{display:flex;align-items:center;gap:6px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);cursor:default;min-height:16px}' +
    '#zprism-vial-pop .zp-vc-brk-sum .zp-vc-brk-caret{display:inline-block;transition:transform .2s ease;font-size:9px;opacity:.8}' +
    '#zprism-vial-pop .zp-vc-brk.open .zp-vc-brk-caret{transform:rotate(90deg)}' +
    '#zprism-vial-pop .zp-vc-brk-rows{display:none;margin-top:5px;grid-gap:5px}' +
    '#zprism-vial-pop .zp-vc-brk.open .zp-vc-brk-rows{display:grid}' +
    '#zprism-vial-pop .zp-vc-brk-row{display:flex;align-items:center;gap:7px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 72%,transparent)}' +
    '#zprism-vial-pop .zp-vc-brk-dot{width:7px;height:7px;border-radius:999px;flex:none}' +
    '#zprism-vial-pop .zp-vc-brk-lab{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-brk-val{margin-left:auto;font-weight:600;font-variant-numeric:tabular-nums;' +
    'color:var(--color-foreground,#e5e5e5);white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-tel{margin-top:9px;display:flex;justify-content:space-between;align-items:center;gap:8px;' +
    'font-size:12px;font-variant-numeric:tabular-nums;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);min-height:17px}' +
    '#zprism-vial-pop .zp-vc-tel-l{display:inline-flex;align-items:center;gap:6px;min-width:0}' +
    '#zprism-vial-pop .zp-vc-warn{padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;white-space:nowrap;' +
    'color:var(--color-warning,#f59e0b);background:color-mix(in srgb,var(--color-warning,#f59e0b) 14%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent)}' +
    '#zprism-vial-pop .zp-vc-div{margin:11px 0;height:1px;background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-vial-pop .zp-vc-mrow{display:flex;justify-content:space-between;align-items:baseline;gap:10px}' +
    '#zprism-vial-pop .zp-vc-mlab{font-size:12px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);flex:none}' +
    '#zprism-vial-pop .zp-vc-mval{font-weight:700;font-size:12.5px;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-mval small{font-weight:500;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent)}' +
    /* session cumulative row (Option A of poc/session-spend-preview): mirrors mrow */
    '#zprism-vial-pop .zp-vc-srow{display:flex;justify-content:space-between;align-items:baseline;gap:10px;cursor:default}' +
    '#zprism-vial-pop .zp-vc-slab{font-size:12px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 62%,transparent);flex:none}' +
    '#zprism-vial-pop .zp-vc-sval{font-weight:700;font-size:12.5px;text-align:right;font-variant-numeric:tabular-nums;' +
    'display:inline-flex;align-items:baseline;gap:6px;overflow:hidden;white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-sval .zp-vc-ssep{font-weight:400;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 30%,transparent)}' +
    '#zprism-vial-pop .zp-vc-sval.mute{font-weight:500;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 42%,transparent)}' +
    '#zprism-vial-pop .zp-vc-ssub{margin-top:2px;font-size:10.5px;line-height:1.4;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 48%,transparent);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '#zprism-vial-pop .zp-vc-sopen{display:none;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;margin-top:8px;' +
    'padding:8px 9px;border-radius:10px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 9%,transparent)}' +
    '#zprism-vial-pop .zp-vc-sopen.on{display:grid}' +
    '#zprism-vial-pop .zp-vc-sopen .zp-vc-scell{display:grid;gap:1px;min-width:0}' +
    '#zprism-vial-pop .zp-vc-sopen .zp-vc-scellk{font-size:9.5px;font-weight:700;letter-spacing:.05em;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 42%,transparent)}' +
    '#zprism-vial-pop .zp-vc-sopen .zp-vc-scellv{font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;' +
    'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-sopen .zp-vc-scellv.dim{font-weight:600;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 72%,transparent)}' +
    /* quota / trend header & tabs */
    '#zprism-vial-pop .zp-vc-qhead{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
    '#zprism-vial-pop .zp-vc-plan{display:inline-flex;align-items:center;gap:7px;font-weight:800;font-size:13.5px}' +
    '#zprism-vial-pop .zp-vc-badge{padding:1px 8px;border-radius:999px;font-size:10.5px;font-weight:700;' +
    'color:var(--color-success,#22c55e);border:1px solid color-mix(in srgb,var(--color-success,#22c55e) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-success,#22c55e) 13%,transparent)}' +
    '#zprism-vial-pop .zp-vc-badge.mid{color:var(--color-warning,#f59e0b);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 13%,transparent)}' +
    '#zprism-vial-pop .zp-vc-badge.bad{color:var(--color-destructive,#ef4444);' +
    'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 13%,transparent)}' +
    '#zprism-vial-pop .zp-vc-tabs{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:999px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}' +
    '#zprism-vial-pop .zp-vc-tab{all:unset;cursor:pointer;padding:2px 11px;border-radius:999px;font-size:11px;font-weight:600;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 52%,transparent)}' +
    '#zprism-vial-pop .zp-vc-tab.on{color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 16%,transparent)}' +
    /* quota rows */
    '#zprism-vial-pop .zp-vc-quota{margin-top:11px;display:grid;gap:10px}' +
    '#zprism-vial-pop .zp-vc-qrow{display:grid;grid-template-columns:80px minmax(0,1fr) auto;align-items:center;gap:9px}' +
    '#zprism-vial-pop .zp-vc-qlab{font-size:11.5px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);' +
    'white-space:nowrap;display:inline-flex;align-items:center;gap:4px}' +
    '#zprism-vial-pop .zp-reset-pill{display:inline-flex;align-items:center;gap:2px;padding:0 5px;border-radius:999px;' +
    'font-size:9.5px;line-height:1.45;font-weight:700;color:var(--color-brand,#2dd4bf);cursor:default;' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 14%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 34%,transparent)}' +
    '#zprism-vial-pop .zp-reset-pill:hover{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 24%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 60%,transparent)}' +
    '#zprism-vial-pop .zp-vc-qbar{height:6px;border-radius:3px;overflow:hidden;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 11%,transparent)}' +
    '#zprism-vial-pop .zp-vc-qfill{height:100%;border-radius:3px;transition:width .4s ease;' +
    'background:linear-gradient(90deg,color-mix(in srgb,var(--color-brand,#2dd4bf) 74%,var(--color-background,#0a0a0a)) 0%,' +
    'var(--color-brand,#2dd4bf) 60%,color-mix(in srgb,var(--color-brand,#2dd4bf) 76%,var(--color-foreground,#e5e5e5)) 100%)}' +
    '#zprism-vial-pop .zp-vc-qval{font-size:11.5px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}' +
    '#zprism-vial-pop .zp-vc-qval .treset{font-weight:500;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
    '#zprism-vial-pop .zp-vc-nodata{font-size:11.5px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 48%,transparent);padding:4px 0}' +
    /* trend panel */
    '#zprism-vial-pop .zp-vc-trend{margin-top:10px;display:none;gap:6px}' +
    '#zprism-vial-pop .zp-vc-trow{display:flex;justify-content:space-between;align-items:baseline;font-size:11.5px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent)}' +
    '#zprism-vial-pop .zp-vc-trow .zp-val{color:var(--color-foreground,#e5e5e5);font-weight:600;font-variant-numeric:tabular-nums}' +
    '#zprism-vial-pop .zp-v-dot{display:inline-block;margin-right:4px;font-size:9px;color:var(--color-brand,#2dd4bf)}' +
    '#zprism-vial-pop .zp-v-chart{margin-top:4px;display:grid;gap:3px}' +
    '#zprism-vial-pop .zp-v-chart-head{display:flex;justify-content:space-between;font-size:10.5px;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 50%,transparent)}' +
    '#zprism-vial-pop .zp-v-spark{display:block;width:100%;height:' + VIAL_SPARK_H + 'px;cursor:crosshair;overflow:visible}' +
    '#zprism-vial-pop .zp-vc-link{all:unset;cursor:pointer;margin-top:4px;font-size:11px;font-weight:600;width:fit-content;' +
    'color:var(--color-brand,#2dd4bf)}' +
    '#zprism-vial-pop .zp-vc-link:hover{text-decoration:underline}' +
    /* ---- quota forecast line + trend subagent 2-line summary ---- */
    '#zprism-vial-pop .zp-vc-qfc{grid-column:2 / -1;margin-top:-3px;font-size:10.5px;line-height:1.35;' +
    'font-variant-numeric:tabular-nums;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent)}' +
    '#zprism-vial-pop .zp-vc-qfc.warn{color:var(--color-warning,#f59e0b)}' +
    '#zprism-vial-pop .zp-vc-qfc.bad{color:var(--color-destructive,#ef4444);font-weight:600}' +
    '#zprism-vial-pop .zp-qcred{flex:none;width:5px;height:5px;border-radius:50%;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
    '#zprism-vial-pop .zp-qcred[data-zp-qcred="stale"]{background:var(--color-warning,#f59e0b)}' +
    '#zprism-vial-pop .zp-qcred[data-zp-qcred="invalid"]{background:var(--color-destructive,#ef4444)}' +
    '#zprism-vial-pop .zp-vc-qcred{grid-column:2 / -1;margin-top:-3px;font-size:10.5px;line-height:1.35;' +
    'min-width:0;overflow-wrap:anywhere;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent)}' +
    '#zprism-vial-pop .zp-vc-qcred[data-zp-qcred="stale"]{color:var(--color-warning,#f59e0b)}' +
    '#zprism-vial-pop .zp-vc-qcred[data-zp-qcred="invalid"]{color:var(--color-destructive,#ef4444);font-weight:600}' +
    '#zprism-vial-pop .zp-vc-subsum{display:grid;gap:2px}' +
    '#zprism-vial-pop .zp-vc-subline1{cursor:pointer}' +
    '#zprism-vial-pop .zp-vc-subline1:hover .zp-val{color:var(--color-brand,#2dd4bf)}' +
    '#zprism-vial-pop .zp-vc-subsum2{font-size:10.5px;line-height:1.4;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent);' +
    'white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    /* ---- composer telemetry dock (in-toolbar left of native ring, fallback outside/above HUD) ---- */
    '#zprism-vial-dock{position:fixed;z-index:2147483646;display:none;align-items:center;gap:8px;height:26px;' +
    'font:12px/1.3 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);' +
    'user-select:none;-webkit-user-select:none;pointer-events:auto}' +
    '#zprism-vial-dock.zp-vd-inbar{z-index:30}' +
    '[data-zp-layer="normal"] #zprism-vial-dock:not(.zp-vd-inbar){z-index:' + (ZP_LAYER_NORMAL_Z + 1) + '}' +
    '#zprism-vial-dock .zp-vd-ring{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:5px;' +
    'height:24px;padding:0 8px 0 7px;border-radius:8px;cursor:pointer;flex:none;' +
    'color:var(--color-foreground,#e5e5e5);font-weight:700;font-size:12px;font-variant-numeric:tabular-nums;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 6%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent);' +
    'transition:border-color .15s ease,background .15s ease}' +
    '#zprism-vial-dock:not(.zp-vd-inbar) .zp-vd-ring{background:color-mix(in srgb,var(--color-popover,#161616) 86%,transparent);' +
    'backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}' +
    '#zprism-vial-dock .zp-vd-ring:hover{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 58%,transparent);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 10%,transparent)}' +
    '#zprism-vial-dock .zp-vd-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--color-brand,#2dd4bf);' +
    'box-shadow:0 0 calc(6px * var(--zp-ambient,1)) color-mix(in srgb,var(--color-brand,#2dd4bf) 70%,transparent)}' +
    '#zprism-vial-dock .zp-vd-dot.empty{opacity:.45;box-shadow:none}' +
    '#zprism-vial-dock .zp-vd-meta{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;cursor:pointer;' +
    'font-size:11.5px;font-variant-numeric:tabular-nums}' +
    '#zprism-vial-dock .zp-vd-meta:hover{color:var(--color-foreground,#e5e5e5)}' +
    '#zprism-vial-dock .zp-vd-meta b{font-weight:600;color:var(--color-foreground,#e5e5e5)}' +
    '#zprism-vial-dock .zp-vd-meta .dim{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 38%,transparent)}';

  /* ---- helpers --------------------------------------------------------- */

  function vialCardMode() {
    try { return localStorage.getItem(LS_VIAL_MODE_KEY) === 'bar' ? 'bar' : 'vial'; } catch (e) { return 'vial'; }
  }

  function vialSetCardMode(mode) {
    var next = (mode === 'bar' || mode === false) ? 'bar' : 'vial';
    try {
      if (next === 'bar') localStorage.setItem(LS_VIAL_MODE_KEY, 'bar');
      else localStorage.removeItem(LS_VIAL_MODE_KEY);
    } catch (e) {}
    var pop = document.getElementById('zprism-vial-pop');
    if (pop) {
      pop.setAttribute('data-zp-vial-mode', next);
      if (pop._zpvc) vialSyncModeToggle(pop._zpvc);
      var isOpen = pop.style.display === 'block';
      if (next === 'bar') {
        if (VBP) {
          VBP.visible = false;
          if (VBP.raf) { cancelAnimationFrame(VBP.raf); VBP.raf = 0; }
        }
      } else if (isOpen && pop._zpvc) {
        var p = vialBigPhys();
        vialBigEnsureGl(pop._zpvc.stage);
        p.visible = true;
        vialBigSyncTarget();
        if (ctxData && !ctxData.empty && !p.reduceMotion && zpFxScale().motion === 'full') vialBigPoke(0.16);
        else vialBigWake();
      }
      if (isOpen) placeVialPop();
    }
    return next;
  }

  function vialColCss(pct) {
    return pct > 80
      ? 'var(--color-destructive,#ef4444)'
      : pct > 50
        ? 'var(--color-warning,#f59e0b)'
        : 'var(--color-brand,#2dd4bf)';
  }

  function vialFmtK1(n) {
    if (n == null || !isFinite(n)) return '–';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'm';
    if (n >= 1e5) return Math.round(n / 1e3) + 'k';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
    return String(Math.round(n));
  }

  function vialFmtTick(n) {
    if (!n || !isFinite(n)) return '';
    if (n >= 1e6) return (Math.round(n / 1e5) / 10) + 'm';
    return Math.round(n / 1e3) + 'k';
  }

  function vialFmtTpsFull(n) {
    if (n == null || !isFinite(n) || n <= 0) return null;
    return Number(n).toFixed(1) + ' tok/s';
  }

  function vialFmtShortReset(ts) {
    if (!ts) return '';
    var s = Math.max(0, Math.round((ts - Date.now()) / 1000));
    if (s <= 0) return uiLang === 'zh' ? '<1m' : 'now';
    var d = Math.floor(s / 86400);
    var h = Math.floor((s % 86400) / 3600);
    var m = Math.floor((s % 3600) / 60);
    if (d > 0) return d + 'd' + h + 'h';
    if (h > 0) return h + 'h' + pad2(m) + 'm';
    if (m > 0) return m + 'm';
    return s + 's';
  }

  /* ---- big optical vial engine (46×176, lazy WebGL2) ------------------- */

  function vialBigPhys() {
    if (VBP) return VBP;
    VBP = {
      N: 16,
      h: new Float32Array(16),
      v: new Float32Array(16),
      fill: 0.08,
      target: 0.08,
      crit: 0,
      tint: [0.176, 0.831, 0.749],
      dark: hostIsDark(),
      bub: [],
      still: 0,
      settled: true,
      dirty: true,
      visible: false,
      clock: 0,
      raf: 0,
      last: 0,
      bubArr: new Float32Array(VIAL_BIG_BUB * 4),
      reduceMotion: false
    };
    try {
      var mm = window.matchMedia('(prefers-reduced-motion: reduce)');
      VBP.reduceMotion = mm.matches;
      zpAddListener(mm, 'change', function (ev) {
        if (VBP) {
          VBP.reduceMotion = Boolean(ev.matches);
          vialBigWake();
        }
      });
    } catch (e) { VBP.reduceMotion = false; }
    zpAddDisposer(function () {
      if (VBP && VBP.raf) { cancelAnimationFrame(VBP.raf); VBP.raf = 0; }
      if (vialBigGl) { vialDisposeGl(vialBigGl); vialBigGl = null; }
      VBP = null;
      vialPopAnchor = null;
      vialDockLastPos = null;
    });
    return VBP;
  }

  function vialBigSurfaceY(p, dxOff) {
    return VIAL_BIG_CH_BOT - p.fill * (VIAL_BIG_CH_BOT - VIAL_BIG_CH_TOP) + vialWaveAt(p, dxOff / VIAL_BIG_R_IN);
  }

  function vialBigSpawnBub(p, xOff) {
    if (p.bub.length >= VIAL_BIG_BUB) return;
    var r = 0.9 + Math.random() * 1.5;
    var bore = Math.max(1.0, VIAL_BIG_R_IN - r - 2.0);
    p.bub.push({
      x: xOff == null ? (Math.random() * 2 - 1) * bore : Math.max(-bore, Math.min(bore, xOff)),
      y: VIAL_BIG_CH_BOT - 3.0,
      r: r,
      a: 0.9,
      vy: 13 + Math.random() * 13,
      ph: Math.random() * 6.283
    });
  }

  function vialBigStep(p, dt) {
    p.clock += dt;
    var i, h = p.h, v = p.v, N = p.N;
    for (var pass = 0; pass < 2; pass++) {
      for (i = 0; i < N; i++) {
        v[i] += ((h[(i + N - 1) % N] + h[(i + 1) % N]) * 0.5 - h[i]) * 42.0 * dt;
      }
    }
    var energy = 0;
    for (i = 0; i < N; i++) {
      v[i] -= h[i] * 3.0 * dt;
      v[i] *= Math.max(0, 1 - 3.4 * dt);
      h[i] += v[i] * dt;
      if (h[i] > 3.4) h[i] = 3.4; else if (h[i] < -3.4) h[i] = -3.4;
      energy += Math.abs(h[i]) + Math.abs(v[i]) * 0.35;
    }
    var df = p.target - p.fill;
    p.fill += df * Math.min(1, 5.5 * dt);
    if (df > 0.0004 && Math.random() < dt * 16) vialBigSpawnBub(p);
    for (i = p.bub.length - 1; i >= 0; i--) {
      var b = p.bub[i];
      b.ph += dt * 4.5;
      b.y -= b.vy * dt;
      b.x += Math.sin(b.ph) * 2.2 * dt;
      if (b.y < vialBigSurfaceY(p, b.x) + 2.0) p.bub.splice(i, 1);
    }
    if (Math.abs(p.target - p.fill) < 0.0015 && energy < 0.18 && p.bub.length === 0) {
      p.still += dt;
      if (p.still > 0.45) { p.fill = p.target; p.settled = true; }
    } else {
      p.still = 0;
    }
  }

  function vialBigPoke(u) {
    var p = vialBigPhys();
    if (!p || p.reduceMotion || zpFxScale().motion !== 'full') return false;
    u = Math.max(-0.9, Math.min(0.9, Number(u) || 0));
    for (var i = 0; i < p.N; i++) {
      var un = -1 + (2 * i) / (p.N - 1);
      var g = Math.exp(-((un - u) * (un - u)) / 0.12);
      p.v[i] += 15.0 * g * (0.75 + Math.random() * 0.5);
    }
    vialBigSpawnBub(p, u * 10);
    vialBigSpawnBub(p, u * 10 + (Math.random() - 0.5) * 9);
    if (Math.random() < 0.6) vialBigSpawnBub(p, (Math.random() - 0.5) * 16);
    p.settled = false;
    p.still = 0;
    vialBigWake();
    return true;
  }

  function vialBigEnsureGl(stageEl) {
    if (!stageEl) return null;
    if (vialBigGl && !vialBigGl.disposed) return vialBigGl;
    var cv = document.createElement('canvas');
    var gl = null;
    try { gl = cv.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false }); } catch (e) { gl = null; }
    if (!gl) return null;
    var frag = vialFragSrc(VIAL_GEO_BIG);
    var st;
    try {
      st = vialGlSetup(gl, frag);
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('[zprism] big vial optical init failed:', e && e.message);
      return null;
    }
    var state = { gl: gl, prog: st.prog, buf: st.buf, u: st.u, canvas: cv, frag: frag, lost: false, disposed: false };
    zpAddListener(cv, 'webglcontextlost', function (e) {
      e.preventDefault();
      state.lost = true;
      if (state.disposed || zpStale()) return;
      stageEl.classList.remove('zp-vial-gl');
      vialBigWake();
    }, false);
    zpAddListener(cv, 'webglcontextrestored', function () {
      if (state.disposed || zpStale()) return;
      try {
        var gl2 = cv.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false });
        var s2 = vialGlSetup(gl2, state.frag);
        state.gl = gl2;
        state.prog = s2.prog;
        state.buf = s2.buf;
        state.u = s2.u;
        state.lost = false;
        stageEl.classList.add('zp-vial-gl');
      } catch (e) {
        state.lost = true;
      }
      vialBigWake();
    }, false);
    stageEl.appendChild(cv);
    stageEl.classList.add('zp-vial-gl');
    vialBigGl = state;
    return state;
  }

  function vialBigRenderGl(p) {
    if (!vialBigGl || vialBigGl.lost) { p.dirty = false; return; }
    var gl = vialBigGl.gl, u = vialBigGl.u, cv = vialBigGl.canvas;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.round(VIAL_BIG_W * dpr), hh = Math.round(VIAL_BIG_H * dpr);
    if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; }
    gl.viewport(0, 0, w, hh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(vialBigGl.prog);
    var bub = p.bubArr;
    for (var i = 0; i < VIAL_BIG_BUB; i++) {
      var b = p.bub[i];
      bub[i * 4] = b ? b.x : 0;
      bub[i * 4 + 1] = b ? b.y : 0;
      bub[i * 4 + 2] = b ? b.r : 0;
      bub[i * 4 + 3] = b ? b.a : 0;
    }
    gl.uniform2f(u.res, w, hh);
    gl.uniform1f(u.time, p.clock);
    gl.uniform1f(u.dark, p.dark ? 1 : 0);
    gl.uniform1f(u.fill, p.fill);
    gl.uniform1f(u.crit, p.crit);
    gl.uniform3fv(u.tint, p.tint);
    gl.uniform1fv(u.wave, p.h);
    gl.uniform4fv(u.bub, bub);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    p.dirty = false;
  }

  function vialBigLoop(ts) {
    var p = VBP;
    if (!p || zpStale() || !p.visible || document.hidden) { if (p) p.raf = 0; return; }
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop || !pop.isConnected || pop.style.display !== 'block') { p.raf = 0; p.visible = false; return; }
    var fx = zpFxScale();
    if (!fx.enabled) {
      p.fill = p.target;
      p.settled = true;
      p.dirty = true;
      vialBigRenderGl(p);
      p.raf = 0;
      return;
    }
    if (!p.last) p.last = ts;
    var dt = Math.max(0.001, Math.min(0.05, (ts - p.last) / 1000));
    p.last = ts;
    if (p.reduceMotion || fx.motion !== 'full') {
      p.clock += dt * fx.speed;
      p.fill += (p.target - p.fill) * Math.min(1, dt * 30);
      p.settled = Math.abs(p.target - p.fill) < 0.002;
      if (p.settled) p.fill = p.target;
    } else {
      vialBigStep(p, dt);
    }
    vialBigRenderGl(p);
    if (p.settled && !p.dirty) { p.raf = 0; return; }
    p.raf = requestAnimationFrame(vialBigLoop);
  }

  function vialBigWake() {
    var p = VBP;
    if (!p || zpStale()) return;
    p.dark = hostIsDark();
    if (ctxData) {
      var pct = ctxPct(ctxData);
      p.tint = vialTintNow(pct);
      p.crit = pct > 80 ? 1 : 0;
    }
    p.dirty = true; if (zpFxScale().motion !== 'full') p.bub.length = 0;
    if (!zpFxScale().enabled) {
      p.fill = p.target;
      p.settled = true;
      if (p.raf) { cancelAnimationFrame(p.raf); p.raf = 0; }
      if (!p.visible || document.hidden) return;
      var popS = document.getElementById('zprism-vial-pop');
      if (!popS || popS.style.display !== 'block') return;
      vialBigRenderGl(p);
      return;
    }
    if (p.raf || !p.visible || document.hidden) return;
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop || pop.style.display !== 'block') return;
    p.last = 0;
    p.raf = requestAnimationFrame(vialBigLoop);
  }

  function vialBigSyncTarget() {
    var isNew = !VBP;
    var p = vialBigPhys();
    if (!p || !ctxData) return;
    var pct = ctxPct(ctxData);
    p.dark = hostIsDark();
    p.tint = vialTintNow(pct);
    p.crit = pct > 80 ? 1 : 0;
    var target = ctxData.empty ? 0 : Math.max(0.001, Math.min(1, pct / 100));
    if (isNew && ctxData.empty) p.fill = 0;
    if (target !== p.target) {
      p.target = target;
      p.settled = false;
      p.still = 0;
      if (p.reduceMotion) p.fill = target;
    }
    vialBigWake();
  }

  /* ---- popover skeleton & open/close/place ----------------------------- */

  function vialSyncModeToggle(refs) {
    if (!refs || !refs.vialToggle) return;
    var mode = vialCardMode();
    var isBar = mode === 'bar';
    refs.vialToggle.classList.toggle('bar', isBar);
    refs.vialToggle.setAttribute('data-mode', mode);
    refs.vialToggle.setAttribute('aria-pressed', isBar ? 'false' : 'true');
    refs.vialToggle.title = uiT('vialModeTip');
    var sp = refs.vialToggle.querySelector('span');
    if (sp) sp.textContent = isBar ? uiT('vialModeBar') : uiT('vialModeVial');
  }

  function vialSetTab(refs, tab) {
    vialPopTab = tab === 'trend' ? 'trend' : (tab === 'cache' ? 'cache' : 'quota');
    if (!refs) return;
    refs.tabQuota.classList.toggle('on', vialPopTab === 'quota');
    refs.tabTrend.classList.toggle('on', vialPopTab === 'trend');
    refs.tabCache.classList.toggle('on', vialPopTab === 'cache');
    refs.quotaBox.style.display = vialPopTab === 'quota' ? 'grid' : 'none';
    refs.trendBox.style.display = vialPopTab === 'trend' ? 'grid' : 'none';
    refs.cacheBox.style.display = vialPopTab === 'cache' ? 'block' : 'none';
    if (vialPopTab !== 'quota') hideResetTip();
    if (vialPopTab !== 'trend' && typeof subCardClose === 'function') subCardClose();
    if (vialPopTab === 'cache') renderVialCacheTab(refs);
  }

  /* Session cumulative row (Option A of poc/session-spend-preview):
   * left label 本次会话, right total tok, sub-line with in/out/cache/turns.
   * Data = ctxData.sessionUsage (querySessionTotals, db completed main_turn
   * rows; input_tokens already includes cache_read — HOST_FACTS #25).
   * Boundary states per poc: no data → row hidden; compacted → 累计跨压缩保留;
   * subagent → +Nk suffix on the sub line. Cost intentionally not rendered —
   * no price table exists yet (poc landing-cost table, phase 2). */
  function vialRenderSessRow(r, c) {
    var su = (c && c.sessionUsage && c.sessionUsage.turns > 0) ? c.sessionUsage : null;
    r.sessRow.style.display = '';
    r.sessSub.style.display = '';
    r.sessLab.textContent = uiT('vialSessLab');
    if (!su) {
      /* draft / blank session (poc boundary table): muted dash + hint line —
       * never hide the row, the flanking dividers would leave a dead gap */
      r.sessVal.textContent = '–';
      r.sessVal.classList.add('mute');
      r.sessSub.textContent = uiT('vialSessEmpty');
      r.sessOpen.classList.remove('on');
      r.sessOpen.innerHTML = '';
      return;
    }
    r.sessVal.classList.remove('mute');
    var tot = Math.max(0, (su.tokensIn || 0)) + Math.max(0, (su.tokensOut || 0));
    r.sessVal.textContent = vialFmtK1(tot) + ' tok';

    /* sub line: 入 x（缓存 y）· 出 z · N 轮 [+ subagent] [· compacted] */
    var subBits = [su.cacheRead > 0
      ? uiTF('vialSessIn', { n: vialFmtK1(su.tokensIn), c: vialFmtK1(su.cacheRead) })
      : uiT('vialSessIn') + ' ' + vialFmtK1(su.tokensIn),
      uiT('vialSessOut') + ' ' + vialFmtK1(su.tokensOut),
      su.turns + ' ' + uiT('vialSessTurns')];
    if (typeof speedData !== 'undefined' && speedData && speedData.subagentTokens > 0) {
      subBits.push('+' + vialFmtK1(speedData.subagentTokens) + uiT('vialSessSubag'));
    }
    if (c && c.compacted) subBits.push(uiT('vialSessCompacted'));
    r.sessSub.textContent = subBits.join(' · ');

    /* expanded 4-cell grid (展开态 A2) — rebuilt each render, open class persists */
    r.sessOpen.innerHTML =
      '<div class="zp-vc-scell"><span class="zp-vc-scellk">' + uiT('vialSessKIn') + '</span>' +
      '<span class="zp-vc-scellv">' + vialFmtK1(su.tokensIn) + '</span></div>' +
      '<div class="zp-vc-scell"><span class="zp-vc-scellk">' + uiT('vialSessKCache') + '</span>' +
      '<span class="zp-vc-scellv dim">' + vialFmtK1(su.cacheRead) + '</span></div>' +
      '<div class="zp-vc-scell"><span class="zp-vc-scellk">' + uiT('vialSessKOut') + '</span>' +
      '<span class="zp-vc-scellv">' + vialFmtK1(su.tokensOut) + '</span></div>' +
      '<div class="zp-vc-scell"><span class="zp-vc-scellk">' + uiT('vialSessKTurns') + '</span>' +
      '<span class="zp-vc-scellv">' + su.turns + '</span></div>';
  }

  function buildVialPopSkeleton(pop) {
    if (!pop || pop._zpvc) return;
    var ticksHtml = '';
    for (var i = 0; i < VIAL_TICK_LEVELS.length; i++) {
      var lv = VIAL_TICK_LEVELS[i];
      var isMajor = (i % 2 === 1); // 0.25, 0.5, 0.75
      var y = VIAL_BIG_CH_BOT - lv * (VIAL_BIG_CH_BOT - VIAL_BIG_CH_TOP);
      ticksHtml += '<div class="zp-vc-tick' + (isMajor ? '' : ' minor') +
        '" data-lv="' + lv + '" style="top:' + y.toFixed(1) + 'px"><i></i><span></span></div>';
    }
    pop.setAttribute('data-zp-vial-mode', vialCardMode());
    pop.innerHTML =
      '<div class="zp-vc-grid">' +
        '<div class="zp-vc-l">' +
          '<div class="zp-vc-ctxrow"><span class="zp-vc-ctxlab">CTX</span><span class="zp-vc-ctxpct">–</span></div>' +
          '<div class="zp-vc-stagewrap">' +
            '<div class="zp-vc-stage" id="zp-vc-stage"><div class="zp-vc-fb"><div class="zp-vc-fbfill"></div></div></div>' +
            '<div class="zp-vc-ticks">' + ticksHtml + '</div>' +
          '</div>' +
          '<div class="zp-vc-tps">–</div>' +
        '</div>' +
        '<div class="zp-vc-r">' +
          '<div class="zp-vc-hrow">' +
            '<span class="zp-vc-title"></span>' +
            '<span class="zp-vc-tools">' +
              '<button type="button" class="zp-vc-pillbtn" id="zp-vc-vialtoggle"><i></i><span></span></button>' +
              '<button type="button" class="zp-vc-gearbtn zp-vc-rebtn" id="zp-vc-refresh">↻</button>' +
              '<button type="button" class="zp-vc-gearbtn" id="zp-vc-gear">⚙</button>' +
            '</span>' +
          '</div>' +
          '<div class="zp-vc-big"></div>' +
          '<div class="zp-vc-sub"></div>' +
          '<div class="zp-vc-cbar">' +
            '<div class="zp-vc-seg cache"></div>' +
            '<div class="zp-vc-seg fresh"></div>' +
            '<div class="zp-vc-seg out"></div>' +
            '<div class="zp-vc-mark80"></div>' +
          '</div>' +
          '<div class="zp-vc-brk" id="zp-vc-brk"></div>' +
          '<div class="zp-vc-tel"><span class="zp-vc-tel-l"></span><span class="zp-vc-tel-r"></span></div>' +
          '<div class="zp-vc-div"></div>' +
          '<div class="zp-vc-mrow"><span class="zp-vc-mlab"></span><span class="zp-vc-mval"></span></div>' +
          '<div class="zp-vc-div"></div>' +
          /* session cumulative row (Option A, poc/session-spend-preview) */
          '<div class="zp-vc-srow" id="zp-v-sessrow" role="button" tabindex="0"><span class="zp-vc-slab"></span><span class="zp-vc-sval"></span></div>' +
          '<div class="zp-vc-ssub" id="zp-v-sesssub"></div>' +
          '<div class="zp-vc-sopen" id="zp-v-sessopen"></div>' +
          '<div class="zp-vc-div"></div>' +
          '<div class="zp-vc-qhead">' +
            '<span class="zp-vc-plan"><span class="zp-vc-planname">Coding Plan</span><span class="zp-vc-badge"></span></span>' +
            '<span class="zp-vc-tabs">' +
              '<button type="button" class="zp-vc-tab on" data-vtab="quota"></button>' +
              '<button type="button" class="zp-vc-tab" data-vtab="trend"></button>' +
              '<button type="button" class="zp-vc-tab" data-vtab="cache"><span></span><i id="zp-v-tab-dot" style="display:none"></i></button>' +
            '</span>' +
          '</div>' +
          '<div class="zp-vc-quota"></div>' +
          '<div class="zp-vc-trend"></div>' +
          '<div class="zp-vc-cachetab" id="zp-v-cache" style="display:none"></div>' +
          '<div class="zp-vc-bgslot"></div>' +
        '</div>' +
      '</div>';

    var refs = {
      ctxPct: pop.querySelector('.zp-vc-ctxpct'),
      stage: pop.querySelector('#zp-vc-stage'),
      fbFill: pop.querySelector('.zp-vc-fbfill'),
      ticks: pop.querySelectorAll('.zp-vc-tick'),
      tps: pop.querySelector('.zp-vc-tps'),
      title: pop.querySelector('.zp-vc-title'),
      vialToggle: pop.querySelector('#zp-vc-vialtoggle'),
      rebtn: pop.querySelector('#zp-vc-refresh'),
      gear: pop.querySelector('#zp-vc-gear'),
      big: pop.querySelector('.zp-vc-big'),
      sub: pop.querySelector('.zp-vc-sub'),
      cbar: pop.querySelector('.zp-vc-cbar'),
      brk: pop.querySelector('.zp-vc-brk'),
      segCache: pop.querySelector('.zp-vc-seg.cache'),
      segFresh: pop.querySelector('.zp-vc-seg.fresh'),
      segOut: pop.querySelector('.zp-vc-seg.out'),
      mark80: pop.querySelector('.zp-vc-mark80'),
      telL: pop.querySelector('.zp-vc-tel-l'),
      telR: pop.querySelector('.zp-vc-tel-r'),
      mlab: pop.querySelector('.zp-vc-mlab'),
      mval: pop.querySelector('.zp-vc-mval'),
      sessRow: pop.querySelector('#zp-v-sessrow'),
      sessLab: pop.querySelector('.zp-vc-slab'),
      sessVal: pop.querySelector('.zp-vc-sval'),
      sessSub: pop.querySelector('#zp-v-sesssub'),
      sessOpen: pop.querySelector('#zp-v-sessopen'),
      planName: pop.querySelector('.zp-vc-planname'),
      badge: pop.querySelector('.zp-vc-badge'),
      tabQuota: pop.querySelector('.zp-vc-tab[data-vtab="quota"]'),
      tabTrend: pop.querySelector('.zp-vc-tab[data-vtab="trend"]'),
      tabCache: pop.querySelector('.zp-vc-tab[data-vtab="cache"]'),
      tabCacheDot: pop.querySelector('#zp-v-tab-dot'),
      quotaBox: pop.querySelector('.zp-vc-quota'),
      trendBox: pop.querySelector('.zp-vc-trend'),
      cacheBox: pop.querySelector('.zp-vc-cachetab'),
      bgSlot: pop.querySelector('.zp-vc-bgslot')
    };
    pop._zpvc = refs;

    refs.stage.addEventListener('click', function (e) {
      e.stopPropagation();
      var r = refs.stage.getBoundingClientRect();
      vialBigPoke(((e.clientX - r.left) / Math.max(1, r.width) * 2 - 1) * 0.9);
    });
    /* cbar segment hover → left telemetry line shows the segment's label +
     * approx tokens (pct of capacity), water surface wakes like upstream
     * (hover line + composition card live in 08e-ctx-break.js) */
    refs.cbarSegs = [refs.segCache, refs.segFresh, refs.segOut];
    var segHoverIdx = -1;
    refs.cbar.addEventListener('pointerover', function (e) {
      if (zpStale()) return;
      var t = e.target && e.target.closest ? e.target.closest('.zp-vc-seg') : null;
      var i = t ? refs.cbarSegs.indexOf(t) : -1;
      if (i !== segHoverIdx) { segHoverIdx = i; vialSegHoverLine(); }
    });
    refs.cbar.addEventListener('pointerleave', function () {
      if (zpStale()) return;
      segHoverIdx = -1;
      vialSegHoverLine();
    });
    refs._segHoverIdx = function () { return segHoverIdx; };
    refs._segKinds = ['brkMessages', 'brkSystemTools', 'brkMcpTools'];
    refs.vialToggle.addEventListener('click', function (e) {
      e.stopPropagation();
      vialSetCardMode(vialCardMode() === 'bar' ? 'vial' : 'bar');
    });
    refs.gear.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof spOpenNative === 'function') spOpenNative(); // native settings → PRISM card
    });
    refs.rebtn.addEventListener('click', function (e) {
      e.stopPropagation();
      vialQuotaRefresh('force', true); // manual force refresh (08f)
    });
    /* session row click → expand 4-cell breakdown (stays open until re-click) */
    refs.sessRow.addEventListener('click', function (e) {
      e.stopPropagation();
      if (!refs.sessOpen.children.length) return; // draft state: nothing to expand
      refs.sessOpen.classList.toggle('on');
    });
    refs.sessRow.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (!refs.sessOpen.children.length) return;
      e.preventDefault();
      e.stopPropagation();
      refs.sessOpen.classList.toggle('on');
    });
    refs.tabQuota.addEventListener('click', function (e) {
      e.stopPropagation();
      vialSetTab(refs, 'quota');
      placeVialPop();
    });
    refs.tabTrend.addEventListener('click', function (e) {
      e.stopPropagation();
      vialSetTab(refs, 'trend');
      placeVialPop();
    });
    refs.tabCache.addEventListener('click', function (e) {
      e.stopPropagation();
      vialSetTab(refs, 'cache');
      placeVialPop();
    });

    /* delegate reset-pill hover inside the popover's quota panel */
    refs.quotaBox.addEventListener('mouseover', function (e) {
      if (zpStale()) return;
      var pill = e.target && e.target.closest ? e.target.closest('.zp-reset-pill') : null;
      if (pill) {
        if (pill !== resetTipPill) showResetTip(pill);
      } else if (resetTipPill && refs.quotaBox.contains(resetTipPill)) {
        hideResetTip();
      }
    });
    refs.quotaBox.addEventListener('mouseout', function (e) {
      if (zpStale() || !resetTipPill) return;
      var fromPill = e.target && e.target.closest ? e.target.closest('.zp-reset-pill') : null;
      if (!fromPill) return;
      var toPill = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.zp-reset-pill') : null;
      if (toPill !== fromPill) {
        if (toPill) showResetTip(toPill);
        else hideResetTip();
      }
    });
    refs.quotaBox.addEventListener('mouseleave', function () {
      if (!zpStale() && resetTipPill && refs.quotaBox.contains(resetTipPill)) hideResetTip();
    });
  }

  function vialPopOpen(anchorEl) {
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop) return;
    if (!pop._zpvc) buildVialPopSkeleton(pop);
    var mode = vialCardMode();
    pop.setAttribute('data-zp-vial-mode', mode);
    vialPopAnchor = anchorEl || document.getElementById('zp-vd-ring') || document.getElementById('zprism-vial-dock');
    pop.style.display = 'block';
    renderVialPop();
    placeVialPop();
    if (!(typeof vialIsNonPlan === 'function' && vialIsNonPlan(ctxData))) {
      vialQuotaRefresh('access', false); // daemon pulls when its snapshot is >60s old (08f)
    }
    if (mode === 'vial') {
      var p = vialBigPhys();
      vialBigEnsureGl(pop._zpvc.stage);
      p.visible = true;
      vialBigSyncTarget();
      if (ctxData && !ctxData.empty && !p.reduceMotion && zpFxScale().motion === 'full') vialBigPoke(0.16);
      else vialBigWake();
    } else if (VBP) {
      VBP.visible = false;
      if (VBP.raf) { cancelAnimationFrame(VBP.raf); VBP.raf = 0; }
    }
  }

  function vialPopClose() {
    var pop = document.getElementById('zprism-vial-pop');
    if (pop) pop.style.display = 'none';
    if (VBP) {
      VBP.visible = false;
      if (VBP.raf) { cancelAnimationFrame(VBP.raf); VBP.raf = 0; }
    }
    if (resetTipPill && pop && pop.contains(resetTipPill)) hideResetTip();
    if (typeof subCardClose === 'function') subCardClose();
    if (typeof bgqCardClose === 'function') bgqCardClose(); if (typeof ctxAuditCardClose === 'function') ctxAuditCardClose();
  }

  function vialHostCapFallback() {
    var trig = document.querySelector('[data-testid="chat-context-usage-trigger"]');
    if (!trig) return 0;
    var m = (trig.getAttribute('aria-label') || '').match(/\/\s*(?:总量\s*|total\s*)?([\d,]+)/i);
    if (!m) return 0;
    var n = parseInt(m[1].replace(/,/g, ''), 10);
    return (isFinite(n) && n > 0) ? n : 0;
  }

  function placeVialPop() {
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop || pop.style.display !== 'block') return;
    var anchor = vialPopAnchor;
    if (!anchor || !anchor.isConnected || anchor.offsetWidth === 0) {
      var ring = document.getElementById('zp-vd-ring');
      var dock = document.getElementById('zprism-vial-dock');
      var comp = document.querySelector('[data-testid="v4-composer"]');
      anchor = (ring && ring.offsetWidth > 0) ? ring
        : (dock && dock.offsetWidth > 0) ? dock
          : comp;
    }
    vialLayoutPop(pop, anchor);
  }

  /* ---- popover data renderer ------------------------------------------- */

  function renderVialPop() {
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop) return;
    if (!pop._zpvc) buildVialPopSkeleton(pop);
    var r = pop._zpvc;
    var c = ctxData;
    var sp = speedData;
    var pct = c ? ctxPct(c) : 0;
    var isEmpty = !c || !!c.empty;
    var colCss = vialColCss(pct);

    var nonPlan = (typeof vialIsNonPlan === 'function') && vialIsNonPlan(c);
    if (nonPlan !== vialLastNonPlan) {
      vialLastNonPlan = nonPlan;
      vialPopTab = nonPlan ? (isEmpty ? 'quota' : 'trend') : 'quota'; // draft: provider tab
    }

    /* chrome labels */
    r.title.textContent = uiT('vialCtxTitle');
    r.gear.title = uiT('vialGearTip');
    /* compaction badge (08i): title-row pill + warn-line mark + panel sync
     * (also owns the mark80 title now that the warn line is configurable) */
    if (typeof cmpSyncChrome === 'function') cmpSyncChrome(r); else r.mark80.title = uiT('vialMark80');
    r.mlab.textContent = uiT('vialModelLab');
    r.tabQuota.textContent = nonPlan ? uiT('vialTabProvider') : uiT('vialTabQuota');
    r.tabTrend.textContent = uiT('vialTabTrend');
    r.tabTrend.style.order = nonPlan ? '-1' : '';
    r.tabQuota.style.order = nonPlan ? '1' : '';
    /* cache tab chrome (label + unread dot) lives in 08h */
    if (typeof vialSyncCacheTabChrome === 'function') vialSyncCacheTabChrome(r, sp);
    pop.setAttribute('data-zp-vial-mode', vialCardMode());
    vialSyncModeToggle(r);
    vialSetTab(r, vialPopTab);
    vialRefreshSyncBtn(); // ↻ visibility/labels follow config + provider + flash state (08f)

    /* left column: pct, fallback fill, capacity ticks, live tok/s */
    r.ctxPct.textContent = isEmpty ? '–' : (Math.round(pct) + '%');
    r.ctxPct.style.color = (!isEmpty && pct > 50) ? colCss : '';
    r.stage.classList.toggle('zp-vial-empty', isEmpty);
    r.fbFill.style.height = isEmpty ? '0%' : (Math.max(2, pct) + '%');
    r.fbFill.style.background = colCss;

    var cap = (c && c.capacity > 0) ? c.capacity : vialHostCapFallback();
    var bestIdx = -1, bestDist = 1;
    if (!isEmpty && cap > 0) {
      var frac = pct / 100;
      for (var ti = 0; ti < VIAL_TICK_LEVELS.length; ti++) {
        var dist = Math.abs(VIAL_TICK_LEVELS[ti] - frac);
        if (dist < bestDist) { bestDist = dist; bestIdx = ti; }
      }
      if (bestDist > 0.14) bestIdx = -1;
    }
    for (var tk = 0; tk < r.ticks.length; tk++) {
      var elT = r.ticks[tk];
      var lv = VIAL_TICK_LEVELS[tk];
      var spn = elT.querySelector('span');
      if (spn && tk % 2 === 1) spn.textContent = cap > 0 ? vialFmtTick(cap * lv) : (Math.round(lv * 100) + '%');
      elT.classList.toggle('hot', tk === bestIdx);
    }

    var liveTps = (sp && sp.sampleCount > 0) ? (sp.lastTps != null ? sp.lastTps : sp.sessionAvgTps) : null;
    r.tps.textContent = vialFmtTpsFull(liveTps) || '— tok/s';
    /* right column: summary + segmented bar */
    if (!c) {
      r.big.textContent = uiT('noData');
      r.sub.textContent = uiT('vialFollowSub');
    } else if (c.empty) {
      var sessTag = c.sessionId === 'draft' ? (uiT('vialSession') + ' ' + uiT('vialDraft') + ' · ') : '';
      r.big.textContent = c.compacted ? uiT('vialCompacted') : uiT('vialEmpty');
      r.sub.textContent = sessTag + (c.compacted ? uiT('vialCompactedSub') : uiT('vialFollowSub'));
    } else {
      var remPct = Math.max(0, 100 - pct);
      var remTok = Math.max(0, (c.capacity || 0) - (c.tokens || 0));
      r.big.textContent = uiT('vialUsedWord') + ' ' + pct.toFixed(1) + '% · ' + uiT('vialLeftWord') + ' ' + remPct.toFixed(1) + '%';
      r.sub.textContent = vialFmtK1(c.tokens) + ' / ' + vialFmtK1(c.capacity) + ' tokens · ' + uiT('vialLeftWord') + ' ' + vialFmtK1(remTok);
    }

    var cacheRead = (!isEmpty && c.cacheRead > 0) ? c.cacheRead : 0;
    var inputTot = (!isEmpty && c.input > 0) ? c.input : 0;
    var fresh = Math.max(0, inputTot - cacheRead); // input_tokens already includes cache_read (HOST_FACTS #25)
    var outputTot = (!isEmpty && c.output > 0) ? c.output : 0;
    /* cbar segments: transcript composition (upstream semantics — the bar
     * mirrors what the water level is made of). Widths = chars-ratio from
     * the data plane × the fill pct, so the three segments always sum to
     * the water level and the 80% mark stays coordinate-true. Cache/fresh/
     * output token truths stay on the resting telemetry line below. */
    var cbSegs = vialSegWidths(pct, isEmpty, cap);
    vialSegLast = cbSegs; // { widths:[m,s,mcp] pct-of-cap, toks:[...] approx, ok }
    var segEls = [r.segCache, r.segFresh, r.segOut];
    for (var si = 0; si < 3; si++) segEls[si].style.width = cbSegs.widths[si].toFixed(2) + '%';
    vialSyncSegTint(r, pct, isEmpty);
    r.cbar.title = cbSegs.ok
      ? uiT('brkMessages') + ' ' + fmt(cbSegs.chars[0]) + ' · ' +
        uiT('brkSystemTools') + ' ' + fmt(cbSegs.chars[1]) + ' · ' +
        uiT('brkMcpTools') + ' ' + fmt(cbSegs.chars[2])
      : '';

    /* transcript composition card (see 08e-ctx-break.js) */
    vialRenderBreak(r);

    /* telemetry line: cache hit + anomaly badge + TTFT */
    var telLeft = '';
    if (!isEmpty && inputTot > 0) {
      var hitPct = Math.max(0, Math.min(100, (cacheRead / inputTot) * 100));
      telLeft = uiT('vialCacheHit') + ' ' + hitPct.toFixed(1) + '%';
    }
    var anomHtml = '';
    if (sp && sp.cacheAnomaly) {
      var ca = sp.cacheAnomaly;
      var aTip = (ca.kind === 'cleared' ? uiT('vialCacheClearedTip') : uiT('vialCacheDroppedTip')) +
        Number(ca.prevHit || 0) + '% → ' + Number(ca.curHit || 0) + '%' +
        uiT('vialCacheGapTip') + Number(ca.gapSec || 0) + 's' +
        uiT('vialEvtOpenTip');
      var aLabel = (ca.kind === 'cleared' ? uiT('vialCacheClearedBadge') : uiT('vialCacheDroppedBadge')) +
        ' ' + Number(ca.prevHit || 0) + '→' + Number(ca.curHit || 0) + '%' +
        (ca.gapSec != null ? ' ' + uiT('vialCacheGapTip') + Number(ca.gapSec || 0) + 's' : '');
      anomHtml = '<span class="zp-vc-warn" id="zp-v-cache-warn" data-zp-anomaly="' + wbEsc(ca.kind || 'dropped') +
        '" data-zp-role="cache-evt-open" title="' + wbEsc(aTip) + '" role="button" tabindex="0">' + wbEsc(aLabel) + '</span>';
    }
    r._telRest = (telLeft ? '<span>' + wbEsc(telLeft) + '</span>' : (isEmpty ? '<span>TTFT — · TPS —</span>' : '')) + anomHtml;
    r.telL.innerHTML = r._telRest;
    var warnEl = r.telL.querySelector('#zp-v-cache-warn');
    if (warnEl && !warnEl._zpCacheWired) {
      warnEl._zpCacheWired = true;
      warnEl.addEventListener('click', function (e) {
        e.stopPropagation();
        vialOpenCacheTab();
      });
    }
    var ttftStr = (sp && sp.lastTtftMs != null) ? fmtMs(sp.lastTtftMs) : null;
    r.telR.textContent = ttftStr
      ? (uiT('ttft') + ttftStr)
      : (isEmpty && cap > 0 ? ('0 / ' + vialFmtK1(cap) + ' tok') : '');

    /* model + effort row */
    var eff = typeof effortRead === 'function' ? effortRead() : null;
    if (typeof vialModelRowHtml === 'function') {
      r.mval.innerHTML = vialModelRowHtml(c, eff);
    } else {
      var modelName = (c && c.model) ? String(c.model).replace(/^.*\//, '') : (eff && eff.model ? eff.model : '–');
      var effSuffix = (eff && eff.label) ? (' <small>· ' + wbEsc(eff.label) + '</small>') : '';
      r.mval.innerHTML = wbEsc(modelName) + effSuffix;
    }

    /* session cumulative row (Option A): token truth from querySessionTotals
     * (rides ctx payload as ctxData.sessionUsage). */
    vialRenderSessRow(r, c);

    /* bottom panel: Coding Plan quota (plan) OR provider header + details (non-plan) */
    var d = (__zpApi && __zpApi.data) ? __zpApi.data : null;
    var q = (d && d.quota) ? d.quota : null;
    var rst = (d && 'reset' in d) ? d.reset : resetData;
    r.badge.classList.remove('mid', 'bad', 'muted');
    if (nonPlan) {
      if (r.planName) r.planName.textContent = vialProviderLabel(c);
      r.badge.style.display = '';
      r.badge.classList.add('muted');
      r.badge.textContent = c.providerKind === 'apikey' ? uiT('provBadgeApiKey') : uiT('provBadgeThird');
      r.quotaBox.innerHTML = vialProviderTabHtml(c);
    } else {
      if (r.planName) r.planName.textContent = vialPlanLabel(c);
      /* start plan (08n): per-bucket groups lead; monitor rows follow only if
       * that tier unexpectedly answers with 5h/weekly pools */
      var splan = splanVialRender(c);
      var built = vialBuildQuotaRows(q, rst, 'zp-vc-reset', true);
      r.quotaBox.innerHTML = (splan ? splan.html : '') + (built.count
        ? built.html
        : (!splan ? '<div class="zp-vc-nodata">' + uiT('noData') + '</div>' : ''));
      if (splan) {
        r.badge.style.display = '';
        r.badge.textContent = splan.badge;
        if (splan.badgeCls) r.badge.classList.add(splan.badgeCls);
      } else if (q && built.count) {
        r.badge.style.display = '';
        if (built.anyExhaust || built.worstUsed >= 85) { r.badge.textContent = uiT('vialBadgeBad'); r.badge.classList.add('bad'); }
        else if (built.worstUsed >= 60) { r.badge.textContent = uiT('vialBadgeMid'); r.badge.classList.add('mid'); }
        else { r.badge.textContent = uiT('vialBadgeOk'); }
      } else {
        r.badge.style.display = 'none';
      }
    }

    /* trend tab: speed rows + Bezier sparkline (+ console link on Coding Plan) */
    var tHtml = [];
    var sparkSpec = null;
    if (sp && ((sp.sampleCount > 0 && sp.sessionAvgTps != null) || sp.subagentCount > 0 || sp.subagentTokens > 0 || (Array.isArray(sp.recent) && sp.recent.length >= 3))) {
      if (sp.sampleCount > 0 && sp.sessionAvgTps != null) {
        var mScope = ' title="' + wbEsc(uiT('metricScopeTip')) + '"';
        var avgT = fmtTps(sp.sessionAvgTps);
        if (avgT) tHtml.push('<div class="zp-vc-trow" data-zp-metric="avg-tps"' + mScope + '><span>' + uiT('vialAvgSpeed') + '</span><span class="zp-val">' + wbEsc(avgT) + '</span></div>');
        var lastT = fmtTps(sp.lastTps);
        if (lastT) tHtml.push('<div class="zp-vc-trow" data-zp-metric="last-tps"' + mScope + '><span>' + uiT('vialLastTurn') + '</span><span class="zp-val">' + wbEsc(lastT) + '</span></div>');
        var peakT = fmtTps(sp.peakTps);
        if (peakT) tHtml.push('<div class="zp-vc-trow" data-zp-metric="peak-tps"' + mScope + '><span>' + uiT('vialPeakSpeed') + '</span><span class="zp-val">' + wbEsc(peakT) + '</span></div>');
        if (ttftStr) tHtml.push('<div class="zp-vc-trow" data-zp-metric="ttft" title="' + wbEsc(uiT('metricTtftTip')) + '"><span>' + uiT('vialTtft') + '</span><span class="zp-val">' + wbEsc(ttftStr) + '</span></div>');
      }
      if (typeof subSummaryHtml === 'function') {
        var subHtml = subSummaryHtml(sp);
        if (subHtml) tHtml.push(subHtml);
      }
      sparkSpec = vialSparkSpec(sp);
      if (sparkSpec) tHtml.push(sparkSpec.html);
    } else {
      tHtml.push('<div class="zp-vc-nodata">' + uiT('noData') + '</div>');
    }
    if (!nonPlan) tHtml.push('<button type="button" class="zp-vc-link" id="zp-v-usage">' + uiT('vialUsageLink') + '</button>');
    r.trendBox.innerHTML = tHtml.join('');

    if (sparkSpec) vialWireSpark(r.trendBox, sparkSpec);
    if (typeof subWireTrigger === 'function') subWireTrigger(r.trendBox);
    if (typeof subCardRefreshIfOpen === 'function') subCardRefreshIfOpen();
    if (typeof bgqRenderTriggerSlot === 'function') bgqRenderTriggerSlot(r.bgSlot, c, q);
    if (typeof bgqCardRefreshIfOpen === 'function') bgqCardRefreshIfOpen();
    var usageBtn = r.trendBox.querySelector('#zp-v-usage');
    if (usageBtn) {
      usageBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (window.__zprism && window.__zprism.openUsage) window.__zprism.openUsage();
      });
    }
  }

  function vialRefreshOpenPop() {
    var pop = document.getElementById('zprism-vial-pop');
    if (pop && pop.style.display === 'block') {
      renderVialPop();
      placeVialPop();
    }
    vialDockSync();
  }
