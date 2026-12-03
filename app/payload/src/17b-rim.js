  /* ---- ComposerPrismRim (cursor-following prismatic border spotlight) ---- */
  var RIM_PAD = 4;
  var RIM_PROXIMITY = 260;
  var RIM_GRAD_R = 240;
  var RIM_EPS = 0.75;
  var rimEl = null;
  var rimCanvas = null;
  var rimCtx = null;
  var rimCssEl = null;
  var rimFallback = false;
  var rimRo = null;
  var rimObsTarget = null;
  var rimObsComp = null;
  var rimTargetCache = null;
  var rimTargetAt = 0;
  var rimRaf = 0;
  var rimHideTimer = 0;
  var rimShrinkTimer = 0;
  var rimVisible = false;
  var rimDraws = 0;
  var rimRect = null;
  var rimLastCardRect = null;
  var rimLastRectAt = 0;
  var rimPtr = { x: -9999, y: -9999, active: false };
  var rimStops = null;
  var rimStopsSig = '';
  var rimGrad = null;
  var rimGradSig = '';
  var rimLastSig = '';
  var rimLastLx = -9999;
  var rimLastLy = -9999;

  function rimHexAlpha(rgb, a) {
    var h2 = function (v) {
      var n = Math.max(0, Math.min(255, Math.round(v * 255)));
      return (n < 16 ? '0' : '') + n.toString(16);
    };
    return '#' + h2(rgb[0]) + h2(rgb[1]) + h2(rgb[2]) + h2(a);
  }

  function rimReadCssRgb(names, fb) {
    try {
      var cs = getComputedStyle(document.documentElement);
      for (var i = 0; i < names.length; i++) {
        var raw = cs.getPropertyValue(names[i]).trim();
        if (raw) {
          var parsed = beamParseCssColor(raw);
          if (parsed) return parsed;
        }
      }
    } catch (e) {}
    return fb;
  }

  function rimSampleStops(force) {
    var dark = hostIsDark();
    if (!force && rimStops && rimStopsSig.indexOf(rimMode + '|' + (dark ? 1 : 0) + '|') === 0) {
      return rimStops;
    }
    var stops = [];
    if (rimMode === 'theme') {
      var brand = rimReadCssRgb(['--color-brand'], dark ? [0.176, 0.831, 0.749] : [0.051, 0.580, 0.533]);
      var fg = rimReadCssRgb(['--color-foreground'], dark ? [0.95, 0.96, 0.98] : [0.08, 0.10, 0.14]);
      if (dark) {
        var core = [
          brand[0] * 0.42 + fg[0] * 0.58,
          brand[1] * 0.42 + fg[1] * 0.58,
          brand[2] * 0.42 + fg[2] * 0.58
        ];
        stops = [
          [0, rimHexAlpha(core, 0.96)],
          [0.26, rimHexAlpha(brand, 0.94)],
          [0.64, rimHexAlpha(brand, 0.40)],
          [1, rimHexAlpha(brand, 0)]
        ];
      } else {
        stops = [
          [0, rimHexAlpha(brand, 0.94)],
          [0.40, rimHexAlpha(brand, 0.58)],
          [0.78, rimHexAlpha(brand, 0.20)],
          [1, rimHexAlpha(brand, 0)]
        ];
      }
    } else {
      var cs = null;
      try { cs = getComputedStyle(document.documentElement); } catch (e) {}
      var getTok = function (k) {
        return cs ? cs.getPropertyValue(k).trim() : '';
      };
      if (dark) {
        var d0 = getTok('--zp-rim-d0');
        var d1 = getTok('--zp-rim-d1');
        var d2 = getTok('--zp-rim-d2');
        var d3 = getTok('--zp-rim-d3');
        var d4 = getTok('--zp-rim-d4');
        var d5 = getTok('--zp-rim-d5');
        if (d0 && d1 && d2 && d3 && d4 && d5) {
          stops = [[0, d0], [0.24, d1], [0.50, d2], [0.74, d3], [0.92, d4], [1, d5]];
        } else {
          var fbD = rimReadCssRgb(['--color-brand'], [0.259, 0.522, 0.957]);
          stops = [[0, rimHexAlpha([1, 1, 1], 0.95)], [0.35, rimHexAlpha(fbD, 0.9)], [1, rimHexAlpha(fbD, 0)]];
        }
      } else {
        var l0 = getTok('--zp-rim-l0');
        var l1 = getTok('--zp-rim-l1');
        var l2 = getTok('--zp-rim-l2');
        var l3 = getTok('--zp-rim-l3');
        var l4 = getTok('--zp-rim-l4');
        if (l0 && l1 && l2 && l3 && l4) {
          stops = [[0, l0], [0.32, l1], [0.64, l2], [0.88, l3], [1, l4]];
        } else {
          var fbL = rimReadCssRgb(['--color-brand'], [0.145, 0.388, 0.922]);
          stops = [[0, rimHexAlpha(fbL, 0.9)], [0.55, rimHexAlpha(fbL, 0.45)], [1, rimHexAlpha(fbL, 0)]];
        }
      }
    }
    var sig = rimMode + '|' + (dark ? 1 : 0) + '|' + stops.map(function (s) { return s[1]; }).join(',');
    if (sig !== rimStopsSig) {
      rimStopsSig = sig;
      rimGrad = null;
      rimGradSig = '';
      rimLastSig = '';
    }
    rimStops = stops;
    return stops;
  }

  function rimEnsureDom() {
    if (!document.getElementById('zprism-rim-style')) {
      var stEl = document.createElement('style');
      stEl.id = 'zprism-rim-style';
      stEl.textContent =
        ':root{--zp-rim-d0:rgba(255,255,255,.96);--zp-rim-d1:#4285f4;--zp-rim-d2:#9b72cb;--zp-rim-d3:#ea4335;--zp-rim-d4:#fbbc04;--zp-rim-d5:rgba(251,188,4,0);--zp-rim-l0:#2563eb;--zp-rim-l1:#7c3aed;--zp-rim-l2:#ea4335;--zp-rim-l3:#d97706;--zp-rim-l4:rgba(217,119,6,0)}' +
        '#zprism-rim{position:fixed;z-index:25;pointer-events:none;display:none;overflow:visible;opacity:0;transition:opacity 180ms ease}' +
        '#zprism-rim.zp-rim-vis{opacity:1}' +
        '#zprism-rim canvas{display:block;width:100%;height:100%}' +
        '#zprism-rim .zp-rim-css{position:absolute;inset:' + RIM_PAD + 'px;border-radius:16px;padding:1.5px;display:none;pointer-events:none;-webkit-mask:linear-gradient(black 0 0) content-box,linear-gradient(black 0 0);-webkit-mask-composite:xor;mask-composite:exclude}' +
        '#zprism-rim.zp-rim-fallback canvas{display:none}' +
        '#zprism-rim.zp-rim-fallback .zp-rim-css{display:block}' +
        '@media (prefers-reduced-motion:reduce){#zprism-rim{transition:none}}';
      document.documentElement.appendChild(stEl);
    }
    var el = document.getElementById('zprism-rim');
    if (el && rimEl === el) return el;
    if (el) el.remove();
    el = document.createElement('div');
    el.id = 'zprism-rim';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="zp-rim-css"></div><canvas></canvas>';
    document.documentElement.appendChild(el);
    rimEl = el;
    rimCssEl = el.querySelector('.zp-rim-css');
    rimCanvas = el.querySelector('canvas');
    rimCtx = null;
    rimFallback = false;
    try {
      var ctx = rimCanvas && typeof rimCanvas.getContext === 'function' ? rimCanvas.getContext('2d') : null;
      if (ctx && typeof ctx.createRadialGradient === 'function') {
        rimCtx = ctx;
      } else {
        rimFallback = true;
      }
    } catch (e) {
      rimFallback = true;
    }
    if (rimFallback) el.classList.add('zp-rim-fallback');
    else el.classList.remove('zp-rim-fallback');
    rimSampleStops(true);
    return el;
  }

  function rimSyncObserver(target) {
    if (!rimRo) return;
    var comp = target && target.closest ? target.closest('[data-testid="v4-composer"]') : null;
    if (rimObsTarget !== target) {
      if (rimObsTarget) { try { rimRo.unobserve(rimObsTarget); } catch (e) {} }
      if (target) { try { rimRo.observe(target); } catch (e) {} }
      rimObsTarget = target;
    }
    if (rimObsComp !== comp) {
      if (rimObsComp) { try { rimRo.unobserve(rimObsComp); } catch (e) {} }
      if (comp && comp !== target) { try { rimRo.observe(comp); } catch (e) {} }
      rimObsComp = comp;
    }
  }

  function rimResolveTarget(force) {
    var now = Date.now();
    if (!force && rimTargetCache && rimTargetCache.isConnected && (now - rimTargetAt < 2000)) {
      rimSyncObserver(rimTargetCache);
      return rimTargetCache;
    }
    var t = zpComposerCardTarget();
    rimTargetCache = t;
    rimTargetAt = now;
    rimSyncObserver(t);
    return t;
  }

  function rimRoundedRectPath(ctx, x, y, w, h, r, exp) {
    var cr = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
    var p = isFinite(exp) && exp > 0 ? exp : 2;
    ctx.beginPath();
    if (cr > 0.5 && Math.abs(p - 2) > 0.05) {
      var steps = 16;
      var k = 2 / p;
      var i, t, c, s;
      ctx.moveTo(x + cr, y);
      ctx.lineTo(x + w - cr, y);
      for (i = 1; i <= steps; i++) {
        t = (i / steps) * (Math.PI * 0.5);
        s = Math.pow(Math.sin(t), k);
        c = Math.pow(Math.cos(t), k);
        ctx.lineTo(x + w - cr + cr * s, y + cr - cr * c);
      }
      ctx.lineTo(x + w, y + h - cr);
      for (i = 1; i <= steps; i++) {
        t = (i / steps) * (Math.PI * 0.5);
        c = Math.pow(Math.cos(t), k);
        s = Math.pow(Math.sin(t), k);
        ctx.lineTo(x + w - cr + cr * c, y + h - cr + cr * s);
      }
      ctx.lineTo(x + cr, y + h);
      for (i = 1; i <= steps; i++) {
        t = (i / steps) * (Math.PI * 0.5);
        s = Math.pow(Math.sin(t), k);
        c = Math.pow(Math.cos(t), k);
        ctx.lineTo(x + cr - cr * s, y + h - cr + cr * c);
      }
      ctx.lineTo(x, y + cr);
      for (i = 1; i <= steps; i++) {
        t = (i / steps) * (Math.PI * 0.5);
        c = Math.pow(Math.cos(t), k);
        s = Math.pow(Math.sin(t), k);
        ctx.lineTo(x + cr - cr * c, y + cr - cr * s);
      }
      ctx.closePath();
      return;
    }
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, w, h, cr);
      return;
    }
    ctx.moveTo(x + cr, y);
    ctx.arcTo(x + w, y, x + w, y + h, cr);
    ctx.arcTo(x + w, y + h, x, y + h, cr);
    ctx.arcTo(x, y + h, x, y, cr);
    ctx.arcTo(x, y, x + w, y, cr);
    ctx.closePath();
  }

  function rimCancelTimers() {
    if (rimRaf) { cancelAnimationFrame(rimRaf); rimRaf = 0; }
    if (rimHideTimer) { clearTimeout(rimHideTimer); rimHideTimer = 0; }
    if (rimShrinkTimer) { clearTimeout(rimShrinkTimer); rimShrinkTimer = 0; }
  }

  function rimClearCanvas(shrink) {
    rimLastSig = '';
    rimLastLx = -9999;
    rimLastLy = -9999;
    if (rimCtx && rimCanvas && (rimCanvas.width > 0 || rimCanvas.height > 0)) {
      try { rimCtx.clearRect(0, 0, rimCanvas.width, rimCanvas.height); } catch (e) {}
    }
    if (shrink && rimCanvas && (rimCanvas.width || rimCanvas.height)) {
      rimCanvas.width = 0;
      rimCanvas.height = 0;
    }
  }

  function rimPark(immediate) {
    if (rimRaf) { cancelAnimationFrame(rimRaf); rimRaf = 0; }
    if (rimHideTimer) { clearTimeout(rimHideTimer); rimHideTimer = 0; }
    if (rimShrinkTimer) { clearTimeout(rimShrinkTimer); rimShrinkTimer = 0; }
    rimVisible = false;
    if (rimEl) {
      rimEl.classList.remove('zp-rim-vis');
      if (immediate) rimEl.style.display = 'none';
    }
    if (immediate) rimClearCanvas(true);
  }

  function rimHideSmooth() {
    if (rimRaf) { cancelAnimationFrame(rimRaf); rimRaf = 0; }
    rimVisible = false;
    if (!rimEl) return;
    rimEl.classList.remove('zp-rim-vis');
    if (rimHideTimer) clearTimeout(rimHideTimer);
    rimHideTimer = setTimeout(function () {
      rimHideTimer = 0;
      if (zpStale() || rimVisible) return;
      rimClearCanvas(false);
      if (rimEl) rimEl.style.display = 'none';
    }, 210);
    if (rimShrinkTimer) clearTimeout(rimShrinkTimer);
    rimShrinkTimer = setTimeout(function () {
      rimShrinkTimer = 0;
      if (zpStale() || rimVisible) return;
      rimClearCanvas(true);
      if (rimEl) rimEl.style.display = 'none';
    }, 2000);
  }

  function rimRenderFrame() {
    var fx = zpFxScale();
    if (zpStale() || rimMode === 'off' || !fx.enabled || document.hidden || zpViewCovered()) {
      rimPark(true);
      return;
    }
    var target = rimResolveTarget(false);
    if (!target || !target.isConnected) {
      rimRect = null;
      rimLastCardRect = null;
      rimHideSmooth();
      return;
    }
    var r = target.getBoundingClientRect();
    if (!r || r.width <= 4 || r.height <= 4) {
      rimRect = null;
      rimLastCardRect = null;
      rimHideSmooth();
      return;
    }
    rimLastCardRect = r;
    rimLastRectAt = performance.now();

    if (!rimPtr.active) {
      rimHideSmooth();
      return;
    }
    var px = rimPtr.x;
    var py = rimPtr.y;
    if (
      px < r.left - RIM_PROXIMITY || px > r.right + RIM_PROXIMITY ||
      py < r.top - RIM_PROXIMITY || py > r.bottom + RIM_PROXIMITY
    ) {
      rimHideSmooth();
      return;
    }
    var dx = px < r.left ? r.left - px : (px > r.right ? px - r.right : 0);
    var dy = py < r.top ? r.top - py : (py > r.bottom ? py - r.bottom : 0);
    var distOut = Math.hypot(dx, dy);
    var prox = distOut <= 24 ? 1 : Math.max(0, 1 - (distOut - 24) / (RIM_PROXIMITY - 24));
    if (prox <= 0.01) {
      rimHideSmooth();
      return;
    }

    if (rimHideTimer) { clearTimeout(rimHideTimer); rimHideTimer = 0; }
    if (rimShrinkTimer) { clearTimeout(rimShrinkTimer); rimShrinkTimer = 0; }

    var el = rimEnsureDom();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var rad = zpComposerCardRadius(target);
    var exp = zpComposerCardCornerExp(target);
    var left = Math.round((r.left - RIM_PAD) * dpr) / dpr;
    var top = Math.round((r.top - RIM_PAD) * dpr) / dpr;
    var w = r.width + RIM_PAD * 2;
    var h = r.height + RIM_PAD * 2;
    rimRect = {
      left: Math.round(left),
      top: Math.round(top),
      width: Math.round(w),
      height: Math.round(h),
      radius: rad,
      exp: exp
    };

    el.style.left = left + 'px';
    el.style.top = top + 'px';
    el.style.width = w + 'px';
    el.style.height = h + 'px';
    if (el.style.display !== 'block') el.style.display = 'block';

    var lx = px - r.left;
    var ly = py - r.top;
    var stops = rimSampleStops(false);
    var dark = hostIsDark();

    if (!rimFallback && rimCtx && rimCanvas) {
      var pw = Math.max(4, Math.round(w * dpr));
      var ph = Math.max(4, Math.round(h * dpr));
      var sig = pw + '|' + ph + '|' + rad.toFixed(1) + '|' + exp.toFixed(2) + '|' + rimStopsSig + '|' + Math.round(prox * 40);
      if (
        rimVisible &&
        rimCanvas.width === pw &&
        rimCanvas.height === ph &&
        rimLastSig === sig &&
        Math.abs(lx - rimLastLx) < RIM_EPS &&
        Math.abs(ly - rimLastLy) < RIM_EPS
      ) {
        return;
      }
      if (rimCanvas.width !== pw || rimCanvas.height !== ph) {
        rimCanvas.width = pw;
        rimCanvas.height = ph;
      }
      rimLastSig = sig;
      rimLastLx = lx;
      rimLastLy = ly;

      var ctx = rimCtx;
      ctx.clearRect(0, 0, pw, ph);
      var gx = (lx + RIM_PAD) * dpr;
      var gy = (ly + RIM_PAD) * dpr;
      var gr = RIM_GRAD_R * dpr;
      var gKey = gr + '|' + rimStopsSig;
      var canXform = typeof ctx.save === 'function' && typeof ctx.translate === 'function' && typeof ctx.restore === 'function';
      var inset = RIM_PAD * dpr + 0.35 * dpr;
      var rw = Math.max(2, pw - inset * 2);
      var rh = Math.max(2, ph - inset * 2);
      var rr = Math.min(rw * 0.5, rh * 0.5, Math.max(0, rad - 0.35) * dpr);
      var prevAlpha = ctx.globalAlpha;

      if (canXform) {
        if (!rimGrad || rimGradSig !== gKey) {
          var g = ctx.createRadialGradient(0, 0, 0, 0, 0, gr);
          for (var i = 0; i < stops.length; i++) g.addColorStop(stops[i][0], stops[i][1]);
          rimGrad = g;
          rimGradSig = gKey;
        }
        ctx.save();
        ctx.translate(gx, gy);
        rimRoundedRectPath(ctx, inset - gx, inset - gy, rw, rh, rr, exp);
        ctx.strokeStyle = rimGrad;
        ctx.globalAlpha = prox * (dark ? 0.22 : 0.14) * fx.alpha;
        ctx.lineWidth = 3.8 * dpr;
        ctx.stroke();
        ctx.globalAlpha = prox * (dark ? 0.96 : 0.88) * fx.alpha;
        ctx.lineWidth = 1.45 * dpr;
        ctx.stroke();
        ctx.restore();
      } else {
        var gd = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
        for (var j = 0; j < stops.length; j++) gd.addColorStop(stops[j][0], stops[j][1]);
        rimRoundedRectPath(ctx, inset, inset, rw, rh, rr, exp);
        ctx.strokeStyle = gd;
        ctx.globalAlpha = prox * (dark ? 0.96 : 0.88) * fx.alpha;
        ctx.lineWidth = 1.45 * dpr;
        ctx.stroke();
      }
      ctx.globalAlpha = prevAlpha !== undefined ? prevAlpha : 1;
    } else if (rimCssEl) {
      var stopStr = stops.map(function (s) {
        return s[1] + ' ' + Math.round(s[0] * 100) + '%';
      }).join(',');
      rimCssEl.style.borderRadius = rad + 'px';
      rimCssEl.style.opacity = (prox * (dark ? 0.95 : 0.85) * fx.alpha).toFixed(3);
      rimCssEl.style.background = 'radial-gradient(' + RIM_GRAD_R + 'px circle at ' + lx.toFixed(1) + 'px ' + ly.toFixed(1) + 'px,' + stopStr + ')';
    }

    rimVisible = true;
    el.classList.add('zp-rim-vis');
    rimDraws++;
  }

  function rimScheduleFrame() {
    if (zpStale() || rimMode === 'off' || !zpFxScale().enabled || document.hidden || zpViewCovered() || rimRaf) return;
    rimRaf = requestAnimationFrame(function () {
      rimRaf = 0;
      rimRenderFrame();
    });
  }

  function rimSync(force) {
    if (zpStale()) return;
    if (rimMode === 'off' || !zpFxScale().enabled || document.hidden || zpViewCovered()) {
      rimPark(true);
      return;
    }
    if (force) {
      rimResolveTarget(true);
      rimSampleStops(true);
    }
    if (rimPtr.active) rimScheduleFrame();
    else if (rimVisible) rimHideSmooth();
  }

  function rimOnPointerMove(e) {
    if (zpStale() || rimMode === 'off' || !zpFxScale().enabled || document.hidden || zpViewCovered()) return;
    var x = Number(e.clientX);
    var y = Number(e.clientY);
    if (!isFinite(x) || !isFinite(y)) return;
    rimPtr.x = x;
    rimPtr.y = y;
    rimPtr.active = true;
    if (!rimVisible && rimLastCardRect && (performance.now() - rimLastRectAt < 1500)) {
      if (
        x < rimLastCardRect.left - 320 || x > rimLastCardRect.right + 320 ||
        y < rimLastCardRect.top - 320 || y > rimLastCardRect.bottom + 320
      ) {
        return;
      }
    }
    rimScheduleFrame();
  }

  function setRimMode(mode) {
    var next = normRimMode(mode);
    if (!next) return rimMode;
    rimMode = next;
    try { localStorage.setItem(LS_RIM_KEY, rimMode); } catch (e) {}
    if (typeof spSync === 'function') spSync(); // settings-page card follows
    if (rimMode === 'off' || !zpFxScale().enabled) {
      rimPark(true);
    } else {
      rimEnsureDom();
      rimSync(true);
    }
    return rimMode;
  }

  function rimDiagnostics() {
    var fx = zpFxScale();
    return {
      mode: rimMode,
      motion: fx.motion,
      ambient: fx.ambient,
      alphaScale: +fx.alpha.toFixed(3),
      visible: rimVisible,
      running: Boolean(rimRaf),
      backend: rimFallback ? 'css' : 'canvas2d',
      draws: rimDraws,
      pointer: { x: rimPtr.x, y: rimPtr.y, active: rimPtr.active },
      rect: rimRect
    };
  }

  function rimBuild() {
    zpSetRimMode = setRimMode;
    zpRimRefresh = function () {
      if (rimMode === 'off') return;
      rimSampleStops(true);
      if (rimVisible || rimPtr.active) rimScheduleFrame();
    };
    if (typeof ResizeObserver === 'function') {
      rimRo = zpAddObserver(new ResizeObserver(function () {
        if (zpStale() || rimMode === 'off' || !zpFxScale().enabled) return;
        rimTargetAt = 0;
        if (rimVisible || rimPtr.active) rimScheduleFrame();
      }));
    }
    zpAddListener(document, 'pointermove', rimOnPointerMove, { passive: true });
    zpAddListener(document.documentElement, 'pointerleave', function () {
      rimPtr.active = false;
      rimHideSmooth();
    });
    zpAddListener(window, 'blur', function () {
      rimPtr.active = false;
      rimHideSmooth();
    });
    zpAddListener(window, 'resize', function () {
      rimTargetAt = 0;
      if (rimMode !== 'off' && zpFxScale().enabled && (rimVisible || rimPtr.active)) rimScheduleFrame();
    });
    zpAddListener(document, 'visibilitychange', function () {
      if (document.hidden) rimPark(true);
      else if (rimMode !== 'off' && zpFxScale().enabled && rimPtr.active) rimSync(true);
    });
    zpAddDisposer(function () {
      rimCancelTimers();
      rimObsTarget = null;
      rimObsComp = null;
      rimTargetCache = null;
      rimRo = null;
      rimGrad = null;
      rimCtx = null;
      rimCanvas = null;
      rimCssEl = null;
      if (rimEl) { rimEl.remove(); rimEl = null; }
      var stEl = document.getElementById('zprism-rim-style');
      if (stEl) stEl.remove();
    });
    if (rimMode !== 'off' && zpFxScale().enabled) {
      rimEnsureDom();
      rimResolveTarget(true);
    }
  }
