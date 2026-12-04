  /* ---- ComposerAura (persistent static composer under-glow, C 同源分层) --
   * A pure-CSS static glow layer anchored to the composer card, always lit
   * while the switch is on (no rAF, no WebGL — motion level intentionally
   * does not gate it; only fx intensity 0 kills it). It shares the 17-beam
   * color pipeline (beamSampleColor → beamRgb / beamCssExpr) and splits the
   * alpha budget with the animated beam exactly as decided in the C case of
   * poc/aura-preview: aura ON → beam alpha ×0.66, aura ×0.42 × ambient;
   * aura OFF → beam ×1.0, aura 0. The gradient body peak (AURA_BODY_PEAK
   * ≈0.30, mirroring the beam halo order of magnitude) is painted at runtime
   * from beamRgb as 8-digit hex strings (zero source-level color literals),
   * so a theme or quota-threshold flip re-tints the layer via the beam
   * refresh hook. DOM contract: #zprism-aura-style + #zprism-aura (both in
   * zpSweepStale/UNMOUNT_SNIPPET) and html[data-zp-aura] (symmetric attr
   * sweep), hidden on covered host routes by the 19d view-gate rule. */
  var AURA_PAD_X = 40;      // horizontal bleed beyond the composer card, px
  var AURA_PAD_BOTTOM = 30; // glow extends this far below the card, px
  var AURA_ALPHA = 0.42;    // aura layer multiplier from the C-case budget
  var AURA_BEAM_DIM = 0.66; // beam alpha multiplier while the aura is on
  var AURA_BODY_PEAK = 0.30; // gradient body peak alpha (pre-multiplier)
  var auraEl = null;
  var auraBand = null;
  var auraRo = null;
  var auraObsTarget = null;
  var auraRect = null;

  function zpAuraBeamScale() {
    return auraMode === 'on' ? AURA_BEAM_DIM : 1;
  }
  function zpAuraAlphaScale() {
    return auraMode === 'on' ? AURA_ALPHA * (ambientIntensity / 100) : 0;
  }
  function auraCss(rgb, a) {
    var h2 = function (v) {
      var n = Math.max(0, Math.min(255, Math.round(v * 255)));
      return (n < 16 ? '0' : '') + n.toString(16);
    };
    return '#' + h2(rgb[0]) + h2(rgb[1]) + h2(rgb[2]) + h2(a);
  }
  function auraEnsureDom() {
    if (!document.getElementById('zprism-aura-style')) {
      var stEl = document.createElement('style');
      stEl.id = 'zprism-aura-style';
      stEl.textContent =
        '#zprism-aura{position:fixed;z-index:2147483643;pointer-events:none;display:none;overflow:visible}' +
        '[data-zp-layer="normal"] #zprism-aura{z-index:' + (ZP_LAYER_NORMAL_Z - 2) + '}' +
        '#zprism-aura .zp-aura-band{position:absolute;inset:0;filter:blur(22px) saturate(1.15)}';
      document.documentElement.appendChild(stEl);
    }
    var el = document.getElementById('zprism-aura');
    if (el && auraEl === el) return el;
    if (el) el.remove();
    el = document.createElement('div');
    el.id = 'zprism-aura';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="zp-aura-band"></div>';
    document.documentElement.appendChild(el);
    auraEl = el;
    auraBand = el.querySelector('.zp-aura-band');
    return el;
  }
  function auraPaint() {
    if (!auraBand) return;
    var c = beamRgb;
    var hi = [0.34 + 0.66 * c[0], 0.34 + 0.66 * c[1], 0.34 + 0.66 * c[2]];
    auraBand.style.background =
      'radial-gradient(52% 96% at 50% 110%,' + auraCss(c, AURA_BODY_PEAK) + ' 0%,' + auraCss(c, 0) + ' 68%),' +
      'radial-gradient(34% 72% at 24% 116%,' + auraCss(hi, 0.18) + ' 0%,' + auraCss(hi, 0) + ' 70%),' +
      'radial-gradient(34% 72% at 78% 116%,' + auraCss(c, 0.15) + ' 0%,' + auraCss(c, 0) + ' 72%)';
  }
  function auraSyncObserver(target) {
    if (!auraRo) return;
    if (auraObsTarget !== target) {
      if (auraObsTarget) { try { auraRo.unobserve(auraObsTarget); } catch (e) {} }
      if (target) { try { auraRo.observe(target); } catch (e) {} }
      auraObsTarget = target;
    }
  }
  function auraPlace() {
    var target = zpComposerCardTarget();
    auraSyncObserver(target);
    if (!target || !target.isConnected) { auraRect = null; return null; }
    var r = target.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) { auraRect = null; return null; }
    var w = Math.round(r.width + AURA_PAD_X * 2);
    var h = Math.round(Math.max(190, Math.min(window.innerHeight * 0.30, 280)));
    var left = Math.round(r.left - AURA_PAD_X);
    var top = Math.round(r.bottom + AURA_PAD_BOTTOM - h);
    auraRect = { left: left, top: top, width: w, height: h };
    if (auraEl) {
      auraEl.style.left = left + 'px';
      auraEl.style.top = top + 'px';
      auraEl.style.width = w + 'px';
      auraEl.style.height = h + 'px';
    }
    return auraRect;
  }
  function auraPark() {
    auraRect = null;
    if (auraEl) auraEl.style.display = 'none';
    try {
      if (document.documentElement.getAttribute('data-zp-aura') === 'on') {
        document.documentElement.removeAttribute('data-zp-aura');
      }
    } catch (e) {}
  }
  /* one sync = re-read the shared color pipeline, repaint, re-place, light
   * the root attr. Called from the setter, the P2 refresh fan-out, the beam
   * refresh hook (theme/quota/custom.css re-tints), layout listeners and
   * boot — never from a timer (the layer is static between those events). */
  function auraSync(force) {
    if (zpStale()) return;
    if (auraMode !== 'on' || ambientIntensity <= 0) { auraPark(); return; }
    if (!zpComposerCardTarget()) { auraPark(); return; }
    beamSampleColor(); // shared color source: refresh beamRgb / beamCssExpr
    auraEnsureDom();
    auraPaint();
    auraPlace();
    if (!auraRect) { auraPark(); return; }
    if (auraEl) {
      if (auraEl.style.display !== 'block') auraEl.style.display = 'block';
      auraEl.style.opacity = zpAuraAlphaScale().toFixed(3);
    }
    try { document.documentElement.setAttribute('data-zp-aura', 'on'); } catch (e) {}
  }
  function setAuraMode(mode) {
    var next = normAuraMode(mode);
    if (!next) return auraMode;
    auraMode = next;
    try { localStorage.setItem(LS_AURA_KEY, auraMode); } catch (e) {}
    if (typeof spSync === 'function') spSync(); // settings-page card follows
    auraSync(true);
    return auraMode;
  }
  function auraDiagnostics() {
    var fx = zpFxScale();
    return {
      mode: auraMode,
      running: Boolean(auraEl && auraEl.isConnected && auraEl.style.display === 'block'),
      covered: zpViewCovered(),
      motion: fx.motion,
      ambient: fx.ambient,
      alphaScale: +zpAuraAlphaScale().toFixed(3),
      auraPeakAlpha: +(zpAuraAlphaScale() * AURA_BODY_PEAK).toFixed(3),
      beamAlphaScale: zpAuraBeamScale(),
      colorVar: beamCssExpr,
      color: beamRgb.slice(),
      rect: auraRect
    };
  }
  function auraBuild() {
    if (typeof ResizeObserver === 'function') {
      auraRo = zpAddObserver(new ResizeObserver(function () {
        if (!zpStale() && auraMode === 'on' && ambientIntensity > 0) auraSync(false);
      }));
    }
    zpAddListener(window, 'resize', function () {
      if (auraMode === 'on' && ambientIntensity > 0) auraSync(false);
    });
    zpAddListener(document, 'visibilitychange', function () {
      if (!document.hidden) auraSync(false);
    });
    zpAddDisposer(function () {
      auraObsTarget = null;
      auraRo = null;
      auraBand = null;
      if (auraEl) { auraEl.remove(); auraEl = null; }
      var stEl = document.getElementById('zprism-aura-style');
      if (stEl) stEl.remove();
      try { document.documentElement.removeAttribute('data-zp-aura'); } catch (e) {}
    });
    auraSync(false);
  }
