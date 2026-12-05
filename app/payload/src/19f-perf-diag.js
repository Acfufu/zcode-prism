  /* ---- render-perf on-demand checkup sub-card (settings P3, plan A) ------ */
  /* Strictly bursty by decision (docs/DECISIONS.md: steady budget ~0.55% core,
   * idle 0 rAF / 0 GPU): folded = a header + badge and nothing else — no rAF,
   * no PerformanceObserver, no timer. The settings page is a cover view whose
   * rAF feeds 19d parks, so a burst can never be measured from inside the
   * card: interaction is "arm here → 19d fires pdOnChatView() on its
   * cover→chat edge → one self-closing PD_MS burst → read the numbers back".
   * Phase 1 appends `//# sourceURL=zcode-prism-boot.js` to the injected
   * payload, which is what lets LoAF script entries bill milliseconds to
   * PRISM instead of the host bundle.
   * Results live in module variables only: no localStorage key and no
   * SP_PREFS entry (plan §4 Q3), so a hot upgrade or unmount drops them.
   * Every node here is built by innerHTML with `data-pdiag*` /
   * `data-pdiag-stat` names — never a `.id =` assignment and never a
   * data-zp-* attribute — so zpSweepStale() and the daemon UNMOUNT_SNIPPET
   * stay symmetric without new entries; the whole sub-card leaves with the
   * settings card it is injected into. */

  var PD_MS = 10000; // window length pinned by docs/DECISIONS.md (10s burst)
  var PD_JUMP_PX = 120; // ≥ this many px with no recent input == a jump
  var PD_JUMP_MS = 200; // input considered "recent" for this long
  var PD_LOAF_MS = 50; // LoAF entries below this are not long frames
  var PD_SCRIPT_MS = 16; // LoAF script entries below this are not worth a row
  var PD_TOPN = 5; // attribution rows listed under the metric grid

  var pdOpen = false; // survives settings-card remounts (deliberate: pdArmed
  var pdArmed = false; // must too, or flipping pages would cancel the arm)
  var pdRun = null; // live sampler, non-null only during the burst
  var pdRes = null; // last completed result (memory only, never persisted)

  /* pure: percentile over an ascending ms list (same ranking as probe-perf) */
  function pdPercent(sorted, p) {
    if (!sorted.length) return 0;
    var i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
    return Math.round(sorted[i] * 10) / 10;
  }
  /* pure: verdict from frame p95 + >=100ms frame count — the one place the
   * red/yellow/green call is made, pinned by app/tools/perf-diag-test.mjs */
  function pdVerdict(p95, gt100) {
    if (p95 <= 34 && gt100 === 0) return 'ok'; // 2 frames of slack at 60Hz
    if (p95 <= 90) return 'warn';
    return 'bad';
  }
  /* pure: LoAF sourceURL → attribution class, driven by the Phase 1
   * sourceURL markers (the un-marked host bundle must land in `host`) */
  function pdClassSrc(u) {
    var s = String(u || '');
    if (/zcode-prism/i.test(s)) return 'prism';
    if (/^about:client/i.test(s)) return 'other';
    if (!s) return 'other';
    return 'host';
  }
  /* pure: raw LoAF script entry → aggregated ms attribution object */
  function pdAddScript(attr, src, dur) {
    var k = pdClassSrc(src);
    attr[k] = Math.round((attr[k] + dur) * 10) / 10;
  }

  /* i18n lives here (04-i18n-format.js is at its line budget) and merges into
   * UI_I18N at boot — uiT() already falls back to the en table. */
  var PD_I18N = {
    en: {
      pdiTitle: 'Render-perf checkup (on demand)',
      pdiIdle: 'standby · 0 rAF',
      pdiArmed: 'armed · back to chat',
      pdiRun: 'sampling · {n}s left',
      pdiDoneOk: 'smooth · P95 {p}ms',
      pdiDoneWarn: 'janky · P95 {p}ms',
      pdiDoneBad: 'stalled · P95 {p}ms',
      pdiSlowTail: '{n} over 100ms',
      pdiHintIdle: 'Arms nothing. After you arm it, the 10s burst starts the moment you leave Settings and stops itself — this card is a cover view, so no sampling happens here.',
      pdiHintArmed: 'Armed: switch back to the conversation (normal scrolling or streaming) and sampling starts by itself.',
      pdiHintRun: 'Burst in progress: {n}s of rAF + long-animation-frame + jump sampling left.',
      pdiArm: 'Arm 10s checkup',
      pdiCancel: 'Cancel arm',
      pdiCopy: 'Copy summary',
      pdiClear: 'Clear',
      pdiCopied: 'Desensitised summary copied ({n} B, no message content).',
      pdiCopyFail: 'Clipboard blocked — the summary is in the console.',
      pdiStats: 'Frame health (10s burst)',
      pdiAttrib: 'Long-frame split (by //# sourceURL=)',
      pdiTop: 'Heaviest LoAF scripts',
      pdiNone: 'No measurement yet — arm it, then browse the conversation.',
      pdiNoLong: 'no long frame in this window',
      pdiNoAttrib: 'long frames carry no script ≥{n}ms (render / compositor / GC)',
      pdiUnsupported: 'long-animation-frame unavailable in this Chromium',
      pdStatP95: 'frame P95',
      pdStatMax: 'slowest frame',
      pdStatLaf: '≥50ms frames',
      pdStatStyle: 'style/layout',
      pdStatPrism: 'PRISM share',
      pdStatJump: 'jumps (no input)',
      pdLegend: 'style/layout {a}ms · PRISM {b}ms · host {c}ms · other {d}ms',
    },
    zh: {
      pdiTitle: '渲染性能按需体检',
      pdiIdle: '待命 · 0 rAF',
      pdiArmed: '已武装 · 切回对话起表',
      pdiRun: '采样中 · 剩 {n}s',
      pdiDoneOk: '流畅 · P95 {p}ms',
      pdiDoneWarn: '轻微卡顿 · P95 {p}ms',
      pdiDoneBad: '明显卡顿 · P95 {p}ms',
      pdiSlowTail: '超100ms {n} 帧',
      pdiHintIdle: '武装本身不接任何表。切回对话时才起表采 10 秒并自动停表——设置页是覆盖视图，在这里采样测不到东西。',
      pdiHintArmed: '已武装：切回对话正常滚动或流式输出即自动起表。',
      pdiHintRun: '采样中：本次突发还剩 {n}s（rAF + 长动画帧 + 无输入跳变）。',
      pdiArm: '武装 10 秒体检',
      pdiCancel: '取消武装',
      pdiCopy: '复制摘要',
      pdiClear: '清空结果',
      pdiCopied: '已生成脱敏诊断摘要（{n} B，不含任何会话正文）。',
      pdiCopyFail: '剪贴板被拦截——摘要已打到控制台。',
      pdiStats: '帧健康度（10 秒突发）',
      pdiAttrib: '长帧时间构成（按 //# sourceURL= 归因）',
      pdiTop: '最重的长帧脚本',
      pdiNone: '尚无数据：先武装，再回对话里滚一段。',
      pdiNoLong: '本次窗口内无长帧',
      pdiNoAttrib: '长帧未记录到 ≥{n}ms 脚本（渲染 / 合成 / GC 所致）',
      pdiUnsupported: '当前 Chromium 不支持 long-animation-frame',
      pdStatP95: '帧 P95',
      pdStatMax: '最长单帧',
      pdStatLaf: '≥50ms 长帧',
      pdStatStyle: '样式/布局',
      pdStatPrism: 'PRISM 归因',
      pdStatJump: '无输入跳动',
      pdLegend: '样式/布局 {a}ms · PRISM {b}ms · 宿主 {c}ms · 其它 {d}ms',
    },
  };
  (function pdMergeI18n() {
    var langs = ['en', 'zh'];
    for (var i = 0; i < langs.length; i++) {
      var tab = UI_I18N[langs[i]];
      var src = PD_I18N[langs[i]];
      if (!tab || !src) continue;
      for (var k in src) tab[k] = src[k];
    }
  })();

  /* ---- sampler: one burst, self-closing, fully torn down ----------------- */

  function pdStopRun() {
    var st = pdRun;
    pdRun = null;
    if (!st) return;
    st.stopped = true;
    if (st.rafId) {
      try { cancelAnimationFrame(st.rafId); } catch (e) {}
      st.rafId = 0;
    }
    if (st.ltObs) { try { st.ltObs.disconnect(); } catch (e) {} st.ltObs = null; }
    if (st.lafObs) { try { st.lafObs.disconnect(); } catch (e) {} st.lafObs = null; }
    for (var i = 0; i < st.binds.length; i++) {
      var b = st.binds[i];
      try { b[0].removeEventListener(b[1], b[2], true); } catch (e) {}
    }
    st.binds.length = 0;
    st.frames.length = 0;
    st.top.length = 0;
    st.seen = null;
    if (st.timer) { clearTimeout(st.timer); st.timer = 0; }
  }

  /* pure over a closed sampler: rank frames, bill LoAF time, count jumps */
  function pdCollect(st) {
    var sorted = st.frames.slice().sort(function (a, b) { return a - b; });
    var gt33 = 0, gt50 = 0, gt100 = 0;
    for (var i = 0; i < sorted.length; i++) {
      if (sorted[i] > 33.4) gt33++;
      if (sorted[i] > 50) gt50++;
      if (sorted[i] > 100) gt100++;
    }
    var elapsed = Math.max(1, st.deadline - st.t0) / 1000;
    var attr = st.attr;
    var scriptMs = attr.prism + attr.host + attr.other;
    var ms = function (v) { return Math.round(v * 10) / 10; };
    var top = st.top.slice().sort(function (a, b) { return b.ms - a.ms; }).slice(0, PD_TOPN);
    return {
      at: Date.now(),
      ms: Math.round(st.lastT - st.t0),
      raf: {
        count: st.frames.length,
        fps: Math.round((st.frames.length / elapsed) * 10) / 10,
        p50: pdPercent(sorted, 0.5),
        p95: pdPercent(sorted, 0.95),
        max: ms(sorted.length ? sorted[sorted.length - 1] : 0),
        gt33: gt33, gt50: gt50, gt100: gt100,
      },
      longtasks: { count: st.lt.count, totalMs: ms(st.lt.totalMs), maxMs: ms(st.lt.maxMs) },
      laf: {
        supported: st.lafSupported,
        count: st.laf.count,
        totalMs: ms(st.laf.totalMs),
        maxMs: ms(st.laf.maxMs),
        styleMs: ms(attr.style),
        scriptMs: ms(scriptMs),
      },
      prismMs: ms(attr.prism),
      hostMs: ms(attr.host),
      otherMs: ms(attr.other),
      prismPct: scriptMs > 0 ? Math.round((attr.prism / scriptMs) * 1000) / 10 : 0,
      top: top,
      jumps: { count: st.jumps.count, maxPx: st.jumps.maxPx, follow: st.jumps.follow, bottom: st.jumps.bottom, other: st.jumps.other },
      verdict: pdVerdict(pdPercent(sorted, 0.95), gt100),
    };
  }

  function pdStartRun(fromArm) {
    pdStopRun(); // defensive: never two bursts at once
    pdArmed = false; // the window is open, so the arm is spent
    var st = {
      stopped: false, fromArm: !!fromArm,
      t0: performance.now(), lastT: 0, deadline: 0, rafId: 0, timer: 0,
      frames: [], last: 0, lt: { count: 0, totalMs: 0, maxMs: 0 }, ltObs: null,
      laf: { count: 0, totalMs: 0, maxMs: 0 }, lafObs: null, lafSupported: false,
      attr: { style: 0, prism: 0, host: 0, other: 0 }, top: [],
      jumps: { count: 0, maxPx: 0, follow: 0, bottom: 0, other: 0 },
      lastInputAt: 0, seen: typeof WeakMap === 'function' ? new WeakMap() : null,
      binds: [],
    };
    st.deadline = st.t0 + PD_MS;
    st.lastT = st.t0;
    var tick = function (t) {
      if (st.stopped || zpStale()) { pdStopRun(); return; }
      st.lastT = t;
      if (document.hidden) st.last = 0; // background stall is not jank
      else if (st.last) {
        var dt = t - st.last;
        if (dt > 0 && dt < 5000 && st.frames.length < 5000) st.frames.push(dt);
      }
      st.last = t;
      if (t >= st.deadline) { pdFinish(st); return; }
      st.rafId = requestAnimationFrame(tick);
    };
    st.rafId = requestAnimationFrame(tick);

    if (typeof PerformanceObserver === 'function') {
      try {
        st.ltObs = new PerformanceObserver(function (list) {
          var es = list.getEntries();
          for (var i = 0; i < es.length; i++) {
            var d = Number(es[i].duration) || 0;
            st.lt.count++;
            st.lt.totalMs += d;
            if (d > st.lt.maxMs) st.lt.maxMs = d;
          }
        });
        st.ltObs.observe({ entryTypes: ['longtask'] });
      } catch (e) { st.ltObs = null; }
      var sup = PerformanceObserver.supportedEntryTypes || [];
      if (sup.indexOf('long-animation-frame') >= 0) {
        st.lafSupported = true;
        try {
          st.lafObs = new PerformanceObserver(function (list) {
            var es = list.getEntries();
            for (var i = 0; i < es.length; i++) {
              var e = es[i];
              var dur = Number(e.duration) || 0;
              if (dur < PD_LOAF_MS) continue;
              st.laf.count++;
              st.laf.totalMs += dur;
              if (dur > st.laf.maxMs) st.laf.maxMs = dur;
              var ss = Number(e.styleAndLayoutStart) || 0;
              var end = (Number(e.startTime) || 0) + dur;
              if (ss > 0 && end > ss) st.attr.style += end - ss;
              var sc = Array.isArray(e.scripts) ? e.scripts : [];
              for (var j = 0; j < sc.length; j++) {
                var s = sc[j] || {};
                var sd = Number(s.duration) || 0;
                pdAddScript(st.attr, s.sourceURL, sd);
                if (sd >= PD_SCRIPT_MS) {
                  st.top.push({
                    src: String(s.sourceURL || '').split('/').pop().split('?')[0] || '<anonymous>',
                    fn: String(s.sourceFunctionName || '').slice(0, 48),
                    inv: String(s.invokerType || '').slice(0, 16),
                    ms: Math.round(sd * 10) / 10,
                  });
                }
              }
            }
          });
          st.lafObs.observe({ entryTypes: ['long-animation-frame'] });
        } catch (e) { st.lafObs = null; }
      }
    }

    var onInput = function () { st.lastInputAt = performance.now(); };
    var onKey = function (ev) {
      var k = ev && ev.key ? String(ev.key) : '';
      if (k === 'PageUp' || k === 'PageDown' || k === 'Home' || k === 'End' ||
        k === 'ArrowUp' || k === 'ArrowDown' || k === ' ') st.lastInputAt = performance.now();
    };
    var onScroll = function (ev) {
      var el = ev && ev.target;
      if (!el || el.nodeType !== 1 || !st.seen) return;
      var cls = el.className;
      if (typeof cls !== 'string' || cls.indexOf('overflow-y-auto') < 0) return;
      var top = el.scrollTop;
      if (typeof top !== 'number' || !isFinite(top)) return;
      var prev = st.seen.get(el);
      var now = performance.now();
      if (prev !== undefined) {
        var delta = top - prev;
        var px = Math.abs(delta);
        if (px >= PD_JUMP_PX && !(st.lastInputAt > 0 && now - st.lastInputAt <= PD_JUMP_MS)) {
          st.jumps.count++;
          if (px > st.jumps.maxPx) st.jumps.maxPx = Math.round(px);
          if (el.hasAttribute('data-following')) st.jumps.follow++;
          else if (delta > 0 && el.scrollHeight - top - el.clientHeight < 80) st.jumps.bottom++;
          else st.jumps.other++;
        }
      }
      st.seen.set(el, top);
    };
    var bind = function (type, fn) {
      document.addEventListener(type, fn, { passive: true, capture: true });
      st.binds.push([document, type, fn]);
    };
    bind('wheel', onInput);
    bind('touchstart', onInput);
    bind('pointerdown', onInput);
    bind('keydown', onKey);
    bind('scroll', onScroll);
    /* Deadline watchdog: rAF stops being delivered when the window is
     * occluded or the renderer idles (headless does both), and a burst that
     * never closes would keep its 5 listeners and 2 observers alive
     * indefinitely. One-shot, cleared by pdStopRun — the folded/armed
     * standby contract stays timer-free because this only exists mid-window. */
    st.timer = setTimeout(function () { if (!st.stopped) pdFinish(st); }, PD_MS + 250);
    pdRun = st;
    return st;
  }

  function pdFinish(st) {
    var res = pdCollect(st);
    pdStopRun();
    pdRes = res;
    pdSyncDom();
    if (typeof spSync === 'function') spSync(); // refresh the fold summary line
  }

  /* 19d viewGateSync hook: the cover→chat edge is the only place a burst can
   * be started from. Zero cost when unarmed (one boolean test per flip). */
  function pdOnChatView() {
    if (!pdArmed || pdRun) return;
    if (zpStale()) { pdArmed = false; return; }
    pdStartRun(true);
    pdSyncDom();
  }

  /* 19d hook for the opposite edge: going back to Settings mid-burst would
   * measure a parked cover view, so the partial window is discarded and an
   * armed window keeps its arm — the next cover→chat flip retries it whole. */
  function pdOnCoverView() {
    if (!pdRun) return;
    pdArmed = !!pdRun.fromArm;
    pdStopRun();
    pdSyncDom();
  }

  /* ---- state transitions ------------------------------------------------- */

  function pdArm() {
    if (pdRun) return 'running';
    pdArmed = !pdArmed;
    pdSyncDom();
    return pdArmed ? 'armed' : 'idle';
  }
  function pdToggleOpen() {
    pdOpen = !pdOpen;
    pdSyncDom();
    return pdOpen;
  }
  /* API path for probes / live verification: the click route is the product,
   * this only mirrors it for scripted expansion (assertions must still read
   * the real DOM, never this flag) */
  function pdApiSetOpen(v) {
    pdOpen = !!v;
    pdSyncDom();
    return pdOpen;
  }
  function pdClear() {
    pdRes = null;
    pdArmed = false;
    pdStopRun();
    pdSyncDom();
  }

  /* copy path mirrors 19b cfgCopy: execCommand → clipboard → console */
  function pdCopySummary() {
    var txt = pdSummaryText();
    try {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.setAttribute('aria-hidden', 'true');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.select();
      var ok = !!(document.execCommand && document.execCommand('copy'));
      ta.remove();
      if (ok) return { ok: true, n: txt.length };
    } catch (e) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        navigator.clipboard.writeText(txt).catch(function () { console.log('[zcode-prism] perf summary', txt); });
        return { ok: true, n: txt.length };
      } catch (e) {}
    }
    console.log('[zcode-prism] perf summary', txt);
    return { ok: false };
  }
  function pdSummaryText() {
    var r = pdRes;
    if (!r) return JSON.stringify({ armed: pdArmed, result: null }, null, 2);
    return JSON.stringify({
      prism: PRISM_VERSION,
      verdict: r.verdict,
      raf: r.raf,
      longtasks: r.longtasks,
      loaf: r.laf,
      attributionMs: { styleLayout: r.laf.styleMs, prism: r.prismMs, host: r.hostMs, other: r.otherMs },
      prismSharePct: r.prismPct,
      jumps: r.jumps,
    }, null, 2);
  }

  /* ---- DOM (injected into the 19b settings card by innerHTML) ------------ */

  var PD_STAT_KEYS = ['p95', 'max', 'laf', 'style', 'prism', 'jump'];
  var PD_STAT_LAB = {
    p95: 'pdStatP95', max: 'pdStatMax', laf: 'pdStatLaf',
    style: 'pdStatStyle', prism: 'pdStatPrism', jump: 'pdStatJump',
  };

  function pdView() {
    if (pdRun) {
      var left = Math.max(0, Math.ceil((pdRun.deadline - performance.now()) / 1000));
      return { state: 'run', cls: 'zp-sc-diag-err', badge: uiT('pdiRun').replace('{n}', String(left)),
        hint: uiT('pdiHintRun').replace('{n}', String(left)) };
    }
    if (pdArmed) return { state: 'armed', cls: '', badge: uiT('pdiArmed'), hint: uiT('pdiHintArmed') };
    var r = pdRes;
    if (r) {
      var key = r.verdict === 'ok' ? 'pdiDoneOk' : (r.verdict === 'warn' ? 'pdiDoneWarn' : 'pdiDoneBad');
      var cls = r.verdict === 'ok' ? 'zp-sc-diag-ok' : (r.verdict === 'bad' ? 'zp-sc-diag-err' : '');
      /* the ok→warn edge is counted in slow frames, not in P95: a healthy
       * 17.5ms P95 next to one 183ms frame reads as a contradiction until the
       * badge says what the verdict actually counted (user report 12-06) */
      var bt = uiT(key).replace('{p}', String(r.raf.p95));
      if (r.raf.gt100 > 0) bt += ' · ' + uiT('pdiSlowTail').replace('{n}', String(r.raf.gt100));
      return { state: 'done', cls: cls, badge: bt, hint: uiT('pdiStats') };
    }
    return { state: 'idle', cls: '', badge: uiT('pdiIdle'), hint: uiT('pdiHintIdle') };
  }

  function pdCellsHtml() {
    var out = '';
    for (var i = 0; i < PD_STAT_KEYS.length; i++) {
      var k = PD_STAT_KEYS[i];
      out += '<div class="zp-sc-diag-stat">' +
        '<span class="zp-sc-diag-sl">' + wbEsc(uiT(PD_STAT_LAB[k])) + '</span>' +
        '<span class="zp-sc-diag-sv" data-pdiag-stat="' + k + '">—</span></div>';
    }
    return out;
  }

  function pdBodyHtml() {
    var segs = [['style', 'var(--color-warning,#f59e0b)'], ['prism', 'var(--color-brand,#2dd4bf)'],
      ['host', 'color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)'], ['other', 'var(--color-destructive,#ef4444)']];
    var bar = '';
    for (var i = 0; i < segs.length; i++) {
      bar += '<span data-pdiag-seg="' + segs[i][0] + '" style="display:block;height:6px;width:0%;background:' + segs[i][1] + '"></span>';
    }
    return '<div class="zp-sc-diag-grid" data-pdiag="stats">' + pdCellsHtml() + '</div>' +
      '<div class="zp-sc-diag-errbox">' +
      '<div class="zp-sc-diag-lhead"><span class="zp-sc-diag-subt">' + wbEsc(uiT('pdiAttrib')) + '</span></div>' +
      '<div style="display:grid;grid-auto-flow:column;grid-auto-columns:0fr;gap:2px;border-radius:3px;overflow:hidden">' + bar + '</div>' +
      '<div class="zp-sc-diag-errtxt" data-pdiag="leg">' + wbEsc(uiT('pdiNone')) + '</div></div>' +
      '<div class="zp-sc-diag-lines" data-pdiag="topwrap">' +
      '<div class="zp-sc-diag-lhead"><span class="zp-sc-diag-subt">' + wbEsc(uiT('pdiTop')) + '</span>' +
      '<span class="zp-sc-diag-lcnt" data-pdiag="topCount">0</span></div>' +
      '<div class="zp-sc-diag-llist" data-pdiag="topList"><div class="zp-sc-diag-empty">' + wbEsc(uiT('pdiNone')) + '</div></div></div>' +
      '<div class="zp-sc-cfgbar">' +
      '<button type="button" class="zp-sc-pillbtn" data-pdiag="copy">' + wbEsc(uiT('pdiCopy')) + '</button>' +
      '<button type="button" class="zp-sc-pillbtn" data-pdiag="clear">' + wbEsc(uiT('pdiClear')) + '</button></div>';
  }

  function pdHtml() {
    var v = pdView();
    return '<div class="zp-sc-diag' + (pdOpen ? ' zp-sc-diag-open' : '') + '" data-pdiag="root">' +
      '<button type="button" class="zp-sc-diag-head" data-pdiag="toggle" aria-expanded="' + (pdOpen ? 'true' : 'false') + '">' +
      '<span class="zp-sc-diag-title">' + wbEsc(uiT('pdiTitle')) + '</span>' +
      '<span class="zp-sc-diag-badge' + (v.cls ? ' ' + v.cls : '') + '" data-pdiag="badge" data-state="' + v.state + '">' +
      wbEsc(v.badge) + '</span>' +
      '<span class="zp-sc-diag-chev" aria-hidden="true"></span></button>' +
      '<div class="zp-sc-diag-body" data-pdiag="body"' + (pdOpen ? '' : ' hidden') + '>' +
      '<div class="zp-sc-diag-health">' +
      '<span class="zp-sc-diag-status" data-pdiag="status" data-state="' + v.state + '" role="status">' + wbEsc(v.hint) + '</span>' +
      '<button type="button" class="zp-sc-pillbtn zp-sc-diag-btn" data-pdiag="arm">' +
      wbEsc(pdArmed ? uiT('pdiCancel') : uiT('pdiArm')) + '</button></div>' +
      pdBodyHtml() + '</div></div>';
  }

  function pdPaint(r) {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    var set = function (sel, txt) {
      var el = card.querySelector('[data-pdiag-stat="' + sel + '"]');
      if (el && el.textContent !== txt) el.textContent = txt;
    };
    if (!r) {
      /* no result (fresh boot or after 清除): every cell, segment and list must
       * fall back to the placeholder, or a stale number keeps advertising a
       * measurement that no longer exists. */
      var i0, j0;
      for (i0 = 0; i0 < PD_STAT_KEYS.length; i0++) set(PD_STAT_KEYS[i0], '—');
      var segs0 = card.querySelectorAll('[data-pdiag-seg]');
      for (j0 = 0; j0 < segs0.length; j0++) segs0[j0].style.width = '0%';
      var leg0 = card.querySelector('[data-pdiag="leg"]');
      if (leg0) { leg0.textContent = uiT('pdiNone'); leg0.classList.remove('zp-sc-diag-haserr'); }
      var cnt0 = card.querySelector('[data-pdiag="topCount"]');
      if (cnt0) cnt0.textContent = '0';
      var list0 = card.querySelector('[data-pdiag="topList"]');
      if (list0) list0.innerHTML = '<div class="zp-sc-diag-empty">' + wbEsc(uiT('pdiNone')) + '</div>';
      return;
    }
    set('p95', r.raf.p95 + 'ms');
    /* the slow-frame count rides on the max cell instead of a 7th grid slot:
     * the 3-column rhythm is shared with the subtitle diagnostics sub-card */
    set('max', r.raf.max + 'ms' + (r.raf.gt100 > 0 ? ' · ' + r.raf.gt100 + '×>100' : ''));
    set('laf', r.laf.count + (r.laf.supported ? '' : ' · n/a'));
    set('style', r.laf.styleMs + 'ms');
    set('prism', r.prismMs + 'ms · ' + r.prismPct + '%');
    set('jump', String(r.jumps.count));
    var tot = r.laf.styleMs + r.prismMs + r.hostMs + r.otherMs;
    var segs = { style: r.laf.styleMs, prism: r.prismMs, host: r.hostMs, other: r.otherMs };
    for (var k in segs) {
      var sg = card.querySelector('[data-pdiag-seg="' + k + '"]');
      if (sg) sg.style.width = (tot > 0 ? Math.round((segs[k] / tot) * 1000) / 10 : 0) + '%';
    }
    var leg = card.querySelector('[data-pdiag="leg"]');
    if (leg) {
      var lt = uiT('pdLegend')
        .replace('{a}', String(r.laf.styleMs)).replace('{b}', String(r.prismMs))
        .replace('{c}', String(r.hostMs)).replace('{d}', String(r.otherMs));
      if (leg.textContent !== lt) leg.textContent = lt;
      leg.classList.toggle('zp-sc-diag-haserr', r.verdict === 'bad');
    }
    var cnt = card.querySelector('[data-pdiag="topCount"]');
    if (cnt && cnt.textContent !== String(r.top.length)) cnt.textContent = String(r.top.length);
    var list = card.querySelector('[data-pdiag="topList"]');
    if (list) {
      /* three distinct "no rows" states — claiming "PRISM has no long frame"
       * while LoAF recorded frames it could not attribute would mislead (the
       * live 4.1.2 settings route does exactly that: frames, zero scripts) */
      var empty = '';
      if (!r.top.length) {
        if (!r.laf.supported) empty = uiT('pdiUnsupported');
        else if (r.laf.count > 0) empty = uiT('pdiNoAttrib').replace('{n}', String(PD_SCRIPT_MS));
        else empty = uiT('pdiNoLong');
      }
      if (empty) {
        list.innerHTML = '<div class="zp-sc-diag-empty">' + wbEsc(empty) + '</div>';
      } else {
        var h = '';
        for (var i = 0; i < r.top.length; i++) {
          var t = r.top[i];
          h += '<div class="zp-sc-diag-line"><div class="zp-sc-diag-src">' +
            wbEsc(t.ms + 'ms · ' + t.src + (t.fn ? ' · ' + t.fn : '')) + '</div>' +
            '<div class="zp-sc-diag-dst">' + wbEsc(t.inv || '—') + '</div></div>';
        }
        list.innerHTML = h;
      }
    }
  }

  /* cheap sync: 19b calls this from spSync every 1s tick while the card is
   * mounted; the badge (and the remaining-seconds hint while running) is the
   * only thing touched when folded — the body stays hidden and untouched. */
  function pdSync(card) {
    if (!card || !card.isConnected) return;
    var root = card.querySelector('[data-pdiag="root"]');
    if (!root) return;
    var v = pdView();
    root.classList.toggle('zp-sc-diag-open', pdOpen);
    var toggle = root.querySelector('[data-pdiag="toggle"]');
    if (toggle) toggle.setAttribute('aria-expanded', pdOpen ? 'true' : 'false');
    var body = root.querySelector('[data-pdiag="body"]');
    if (body) body.hidden = !pdOpen;
    var badge = root.querySelector('[data-pdiag="badge"]');
    if (badge) {
      if (badge.textContent !== v.badge) badge.textContent = v.badge;
      if (badge.getAttribute('data-state') !== v.state) badge.setAttribute('data-state', v.state);
      badge.classList.toggle('zp-sc-diag-ok', v.cls === 'zp-sc-diag-ok');
      badge.classList.toggle('zp-sc-diag-err', v.cls === 'zp-sc-diag-err');
    }
    var btn = root.querySelector('[data-pdiag="arm"]');
    if (btn) {
      var want = pdArmed ? uiT('pdiCancel') : uiT('pdiArm');
      if (btn.textContent !== want) btn.textContent = want;
      btn.disabled = !!pdRun;
    }
    var status = root.querySelector('[data-pdiag="status"]');
    if (status) {
      if (status.textContent !== v.hint) status.textContent = v.hint;
      if (status.getAttribute('data-state') !== v.state) status.setAttribute('data-state', v.state);
      status.classList.toggle('zp-sc-diag-ok', v.cls === 'zp-sc-diag-ok');
      status.classList.toggle('zp-sc-diag-err', v.cls === 'zp-sc-diag-err');
    }
    if (!pdOpen) return; // zero metric DOM churn while folded
    pdPaint(pdRes);
  }
  function pdSyncDom() {
    pdSync(document.getElementById('zprism-settings-card'));
  }

  /* 19b click-delegation hook: returns true when the target was ours */
  function pdOnClick(t) {
    var el = t && t.closest ? t.closest('[data-pdiag="toggle"], [data-pdiag="arm"], [data-pdiag="copy"], [data-pdiag="clear"]') : null;
    if (!el) return false;
    var a = el.getAttribute('data-pdiag');
    if (a === 'toggle') pdToggleOpen();
    else if (a === 'arm') pdArm();
    else if (a === 'clear') pdClear();
    else if (a === 'copy') {
      var c = pdCopySummary();
      var st = document.querySelector('#zprism-settings-card [data-pdiag="status"]');
      if (st) {
        st.textContent = c.ok ? uiT('pdiCopied').replace('{n}', String(c.n)) : uiT('pdiCopyFail');
        st.classList.toggle('zp-sc-diag-err', !c.ok);
      }
    }
    return true;
  }

  function pdDiagnostics() {
    /* while a burst is open, report the live tally instead of the previous
     * result, so probes and the offline suite can assert mid-window behaviour
     * (an input-driven scroll must not bill as a jump while sampling). */
    var r = pdRes;
    if (pdRun) { try { r = pdCollect(pdRun); } catch (e) { r = pdRes; } }
    return {
      open: pdOpen, armed: pdArmed, running: !!pdRun,
      windowMs: PD_MS, verdict: r ? r.verdict : 'none',
      p95Ms: r ? r.raf.p95 : 0, maxMs: r ? r.raf.max : 0,
      frames: r ? r.raf.count : 0, gt100: r ? r.raf.gt100 : 0,
      loafCount: r ? r.laf.count : 0, loafSupported: r ? r.laf.supported : null,
      styleMs: r ? r.laf.styleMs : 0, prismMs: r ? r.prismMs : 0,
      topLen: r ? r.top.length : 0, jumps: r ? r.jumps.count : 0,
      jumpFollow: r ? r.jumps.follow : 0, jumpBottom: r ? r.jumps.bottom : 0,
      jumpOther: r ? r.jumps.other : 0,
    };
  }

  /* API surface (19-api.js settings.perf): arm is idempotent, run(true) forces
   * a burst without the view flip so the 10s window can be asserted offline. */
  function pdApiRun(force) {
    if (pdRun) return pdDiagnostics();
    if (force) pdStartRun(false);
    else if (pdArmed) pdStartRun(true);
    pdSyncDom();
    return pdDiagnostics();
  }
  /* pure accessors, published for the offline suite and future probes so the
   * red/yellow/green call and the sourceURL attribution stay single-sourced */
  function pdApiVerdict(p95, gt100) {
    return pdVerdict(Number(p95) || 0, Number(gt100) || 0);
  }
  function pdApiStop() {
    if (pdRun) pdFinish(pdRun);
    pdArmed = false;
    pdSyncDom();
    return pdDiagnostics();
  }
  function pdApiReset() {
    pdClear();
    return pdDiagnostics();
  }

  /* boot / re-boot: folded by default, every sampler and the arm flag dropped.
   * No timers, observers or rAF are created here — that is the whole point. */
  function perfDiagBuild() {
    pdOpen = false;
    pdArmed = false;
    pdStopRun();
    pdRes = null;
    zpAddDisposer(pdStopRun);
  }
