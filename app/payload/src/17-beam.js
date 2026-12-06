  /* ---- ComposerWorkingBeam (WebGL2 rounded-rect SDF + SVG fallback) --- */
  var BEAM_PAD = 4;
  var beamEl = null;
  var beamSvgRect = null;
  var beamGl = null;
  var beamRo = null;
  var beamObsTarget = null;
  var beamRaf = 0;
  var beamThrottleTimer = 0;
  var beamLastTs = 0;
  var beamClock = 0;
  var beamFade = 0;
  var beamActive = false;
  var beamDraws = 0;
  var beamRect = null; // { left, top, width, height, radius, exp }
  var beamAppliedRect = null; // last rect written to DOM/SVG
  var beamPlaceDirty = true;
  var beamLastPlacedAt = 0;
  var beamLastOpacity = '';
  var beamLastCssExpr = '';
  var beamColorCanvas = null;
  var beamRgb = [0.176, 0.831, 0.749];
  var beamCssExpr = 'var(--color-brand)';

  var BEAM_VERT = [
    '#version 300 es',
    'in vec2 a_pos;',
    'out vec2 v_uv;',
    'void main() {',
    '  v_uv = a_pos * 0.5 + 0.5;',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}'
  ].join('\n');
  var BEAM_FRAG = [
    '#version 300 es',
    'precision highp float;',
    'in vec2 v_uv;',
    'out vec4 outColor;',
    'uniform vec2 u_size;',
    'uniform float u_pad;',
    'uniform float u_rad;',
    'uniform float u_exp;',
    'uniform float u_time;',
    'uniform float u_alpha;',
    'uniform vec3 u_color;',
    'float sdRoundBox(vec2 p, vec2 b, float r, float e) {',
    '  vec2 q = abs(p) - b + vec2(r);',
    '  vec2 a = max(q, vec2(0.0));',
    '  float dOut = 0.0;',
    '  if (a.x > 0.0 && a.y > 0.0 && abs(e - 2.0) > 0.05) {',
    '    float m = max(a.x, a.y);',
    '    vec2 n = a / m;',
    '    dOut = m * pow(pow(n.x, e) + pow(n.y, e), 1.0 / e);',
    '  } else {',
    '    dOut = length(a);',
    '  }',
    '  return dOut + min(max(q.x, q.y), 0.0) - r;',
    '}',
    'void main() {',
    '  vec2 px = vec2(v_uv.x, 1.0 - v_uv.y) * u_size;',
    '  vec2 center = u_size * 0.5;',
    '  vec2 halfBox = max(vec2(1.0), center - vec2(u_pad));',
    '  float rad = clamp(u_rad, 0.0, min(halfBox.x, halfBox.y));',
    '  float d = sdRoundBox(px - center, halfBox, rad, u_exp);',
    '  float rim = exp(-abs(d) * 1.45) * smoothstep(-1.4, 0.05, d);',
    '  float halo = exp(-max(d, 0.0) * 0.48) * smoothstep(-0.6, 0.5, d) * 0.42;',
    '  float ang = atan(px.y - center.y, px.x - center.x);',
    '  float w1 = 0.5 + 0.5 * cos(ang - u_time * 2.4);',
    '  float w2 = 0.5 + 0.5 * cos(ang * 2.0 + u_time * 1.4);',
    '  float beam = 0.30 + 0.50 * pow(w1, 3.0) + 0.22 * pow(w2, 2.0);',
    '  vec3 col = mix(u_color, vec3(1.0), 0.34 * pow(w1, 5.0));',
    '  float a = clamp((rim * 0.88 + halo) * beam * u_alpha, 0.0, 1.0);',
    '  if (a <= 0.002) { outColor = vec4(0.0); return; }',
    '  outColor = vec4(col, a);',
    '}'
  ].join('\n');

  function beamParseCssColor(raw) {
    var s = String(raw || '').trim();
    if (!s) return null;
    var m6 = /^#([0-9a-f]{6})$/i.exec(s);
    if (m6) {
      var n6 = parseInt(m6[1], 16);
      return [((n6 >> 16) & 255) / 255, ((n6 >> 8) & 255) / 255, (n6 & 255) / 255];
    }
    var m8 = /^#([0-9a-f]{8})$/i.exec(s);
    if (m8) {
      var n8 = parseInt(m8[1], 16);
      return [((n8 >> 24) & 255) / 255, ((n8 >> 16) & 255) / 255, ((n8 >> 8) & 255) / 255];
    }
    var m3 = /^#([0-9a-f]{3})$/i.exec(s);
    if (m3) {
      var c = m3[1];
      return [parseInt(c[0] + c[0], 16) / 255, parseInt(c[1] + c[1], 16) / 255, parseInt(c[2] + c[2], 16) / 255];
    }
    var mr = /^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)/i.exec(s);
    if (mr) {
      return [Math.min(1, Number(mr[1]) / 255), Math.min(1, Number(mr[2]) / 255), Math.min(1, Number(mr[3]) / 255)];
    }
    try {
      var cv = beamColorCanvas || (beamColorCanvas = document.createElement('canvas'));
      cv.width = 1; cv.height = 1;
      var ctx = cv.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = 'black';
        ctx.fillStyle = s;
        var norm = String(ctx.fillStyle || '');
        var m2 = /^#([0-9a-f]{6})$/i.exec(norm);
        if (m2) {
          var v2 = parseInt(m2[1], 16);
          return [((v2 >> 16) & 255) / 255, ((v2 >> 8) & 255) / 255, (v2 & 255) / 255];
        }
        ctx.fillRect(0, 0, 1, 1);
        var px = ctx.getImageData(0, 0, 1, 1).data;
        if (px && px[3] > 0) return [px[0] / 255, px[1] / 255, px[2] / 255];
      }
    } catch (e) {}
    return null;
  }
  function beamQuotaPct() {
    var q = __zpApi && __zpApi.data && __zpApi.data.quota;
    if (!q) return 0;
    var p5 = (zpQuotaUsable(q.fiveHour) && q.fiveHour.limit > 0) ? (q.fiveHour.used / q.fiveHour.limit) * 100 : 0;
    var pw = (zpQuotaUsable(q.weekly) && q.weekly.limit > 0) ? (q.weekly.used / q.weekly.limit) * 100 : 0;
    return Math.max(p5, pw);
  }
  function beamSampleColor() {
    var vars = ['--color-brand'];
    var cssExpr = 'var(--color-brand)';
    var fb = hostIsDark() ? [0.176, 0.831, 0.749] : [0.051, 0.580, 0.533];
    if (beamMode === 'quota') {
      var pct = beamQuotaPct();
      if (pct > 80) {
        vars = ['--color-danger', '--color-destructive'];
        cssExpr = 'var(--color-danger, var(--color-destructive))';
        fb = [0.937, 0.267, 0.267];
      } else if (pct > 50) {
        vars = ['--color-warning'];
        cssExpr = 'var(--color-warning)';
        fb = [0.961, 0.620, 0.043];
      }
    }
    var rgb = null;
    try {
      var cs = getComputedStyle(document.documentElement);
      for (var i = 0; i < vars.length; i++) {
        var raw = cs.getPropertyValue(vars[i]).trim();
        if (raw) {
          rgb = beamParseCssColor(raw);
          if (rgb) break;
        }
      }
    } catch (e) {}
    beamRgb = rgb || fb;
    beamCssExpr = cssExpr;
    if (beamEl && beamLastCssExpr !== cssExpr) {
      beamLastCssExpr = cssExpr;
      beamEl.style.setProperty('--zp-beam-css', cssExpr);
    }
  }
  function beamCompile(gl) {
    function make(type, src) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        var log = gl.getShaderInfoLog(sh) || 'beam shader error';
        gl.deleteShader(sh);
        throw new Error(log);
      }
      return sh;
    }
    var vs = make(gl.VERTEX_SHADER, BEAM_VERT);
    var fs = make(gl.FRAGMENT_SHADER, BEAM_FRAG);
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'beam link error');
    return prog;
  }
  function beamGlSetup(gl) {
    var prog = beamCompile(gl);
    var u = {
      size: gl.getUniformLocation(prog, 'u_size'),
      pad: gl.getUniformLocation(prog, 'u_pad'),
      rad: gl.getUniformLocation(prog, 'u_rad'),
      exp: gl.getUniformLocation(prog, 'u_exp'),
      time: gl.getUniformLocation(prog, 'u_time'),
      alpha: gl.getUniformLocation(prog, 'u_alpha'),
      color: gl.getUniformLocation(prog, 'u_color')
    };
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    return { prog: prog, buf: buf, u: u };
  }
  function beamDisposeGl(st) {
    if (!st || st.disposed) return;
    st.disposed = true;
    var gl = st.gl;
    if (!gl) return;
    try {
      if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
        st.lost = true;
        st.gl = null;
        return;
      }
      try { gl.useProgram(null); } catch (e) {}
      try { gl.bindBuffer(gl.ARRAY_BUFFER, null); } catch (e) {}
      if (st.buf) { try { gl.deleteBuffer(st.buf); } catch (e) {} st.buf = null; }
      if (st.prog) { try { gl.deleteProgram(st.prog); } catch (e) {} st.prog = null; }
      try {
        var lc = gl.getExtension && gl.getExtension('WEBGL_lose_context');
        if (lc && typeof lc.loseContext === 'function') lc.loseContext();
      } catch (e) {}
    } catch (e) {}
    st.lost = true;
    st.gl = null;
  }
  function beamEnsureDom() {
    if (!document.getElementById('zprism-beam-style')) {
      var stEl = document.createElement('style');
      stEl.id = 'zprism-beam-style';
      stEl.textContent =
        '#zprism-beam{position:fixed;z-index:2147483644;pointer-events:none;display:none;overflow:visible}' +
        '[data-zp-layer="normal"] #zprism-beam{z-index:' + ZP_LAYER_NORMAL_Z + '}' +
        '#zprism-beam canvas{display:none;width:100%;height:100%}' +
        '#zprism-beam.zp-beam-gl canvas{display:block}' +
        '#zprism-beam .zp-beam-svg{display:block;width:100%;height:100%;overflow:visible}' +
        '#zprism-beam.zp-beam-gl .zp-beam-svg{display:none}' +
        '#zprism-beam .zp-beam-rect{fill:none;stroke:var(--zp-beam-css,var(--color-brand));stroke-width:1.75;stroke-linecap:round;opacity:.88;stroke-dasharray:80 28;animation:zp-beam-dash 2.2s linear infinite}' +
        '@keyframes zp-beam-dash{to{stroke-dashoffset:-108}}';
      document.documentElement.appendChild(stEl);
    }
    var el = document.getElementById('zprism-beam');
    if (el && beamEl === el) return el;
    if (el) el.remove();
    el = document.createElement('div');
    el.id = 'zprism-beam';
    el.innerHTML = '<svg class="zp-beam-svg" aria-hidden="true"><rect class="zp-beam-rect" x="4" y="4" width="100" height="40" rx="16" ry="16"/></svg>';
    beamSvgRect = el.querySelector('.zp-beam-rect');
    var cv = document.createElement('canvas');
    el.appendChild(cv);
    document.documentElement.appendChild(el);
    beamEl = el;
    beamAppliedRect = null;
    beamPlaceDirty = true;
    beamLastOpacity = '';
    beamLastCssExpr = '';

    if (beamGl) { beamDisposeGl(beamGl); beamGl = null; }
    var gl = null;
    try { gl = cv.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false }); } catch (e) { gl = null; }
    if (gl) {
      try {
        var gs = beamGlSetup(gl);
        beamGl = { gl: gl, prog: gs.prog, buf: gs.buf, u: gs.u, canvas: cv, lost: false, disposed: false };
        el.classList.add('zp-beam-gl');
        zpAddListener(cv, 'webglcontextlost', function (e) {
          e.preventDefault();
          if (beamGl) beamGl.lost = true;
          if (zpStale() || !beamEl) return;
          beamEl.classList.remove('zp-beam-gl');
          beamSync(true);
        }, false);
        zpAddListener(cv, 'webglcontextrestored', function () {
          if (!beamGl || beamGl.disposed || zpStale()) return;
          try {
            var gl2 = cv.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false });
            var gs2 = beamGlSetup(gl2);
            beamGl.gl = gl2;
            beamGl.prog = gs2.prog;
            beamGl.buf = gs2.buf;
            beamGl.u = gs2.u;
            beamGl.lost = false;
            if (beamEl) beamEl.classList.add('zp-beam-gl');
          } catch (e) {
            beamGl.lost = true;
          }
          beamSync(true);
        }, false);
      } catch (e) {
        beamGl = null;
      }
    }
    if (!beamGl) el.classList.remove('zp-beam-gl');
    beamSampleColor();
    return el;
  }
  function zpComposerCardTarget() {
    var comps = document.querySelectorAll('[data-testid="v4-composer"]');
    var comp = null;
    for (var i = 0; i < comps.length; i++) {
      var cr0 = comps[i].getBoundingClientRect();
      if (cr0 && cr0.width > 10 && cr0.height > 10) { comp = comps[i]; break; }
    }
    if (!comp) comp = comps[0] || null;
    if (!comp) return null;
    var surf = comp.querySelector('.chat-composer-input-surface');
    var formCard = (surf || comp).querySelector('form > div:last-child');
    if (formCard) {
      var fr = formCard.getBoundingClientRect();
      if (fr && fr.width > 10 && fr.height > 10) {
        try {
          var fbr = parseFloat(getComputedStyle(formCard).borderTopLeftRadius);
          if (isFinite(fbr) && fbr > 0) return formCard;
        } catch (e) {}
      }
    }
    return surf || comp;
  }
  function zpComposerCardRadius(target) {
    var rad = 16;
    if (!target) return rad;
    try {
      var cs = getComputedStyle(target);
      var br = parseFloat(cs.borderTopLeftRadius || cs.borderRadius);
      if (isFinite(br) && br > 0) rad = br;
    } catch (e) {}
    return rad;
  }
  function zpComposerCardCornerExp(target) {
    if (!target) return 2;
    try {
      var cs = getComputedStyle(target);
      var raw = String(cs.cornerTopLeftShape || cs.cornerShape || '').trim().toLowerCase();
      if (!raw || raw === 'round' || raw === 'normal') return 2;
      if (raw === 'squircle') return 4;
      if (raw === 'bevel') return 1;
      var m = /^superellipse\(\s*([+-]?\d*\.?\d+)\s*\)/.exec(raw);
      if (m) {
        var k = Number(m[1]);
        if (isFinite(k)) return Math.max(0.5, Math.min(16, Math.pow(2, k)));
      }
    } catch (e) {}
    return 2;
  }
  function beamTargetNode() {
    return zpComposerCardTarget();
  }
  function beamSyncObserver(target) {
    if (!beamRo) return;
    if (beamObsTarget !== target) {
      if (beamObsTarget) { try { beamRo.unobserve(beamObsTarget); } catch (e) {} }
      if (target) { try { beamRo.observe(target); } catch (e) {} }
      beamObsTarget = target;
      beamPlaceDirty = true;
    }
  }
  function beamRectChanged(a, b) {
    return !a || a.left !== b.left || a.top !== b.top || a.width !== b.width ||
      a.height !== b.height || a.radius !== b.radius || a.exp !== b.exp;
  }
  function beamPlace() {
    var target = beamTargetNode();
    beamSyncObserver(target);
    beamPlaceDirty = false;
    beamLastPlacedAt = performance.now();
    if (!target || !target.isConnected) {
      beamRect = null;
      beamAppliedRect = null;
      return null;
    }
    var r = target.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) {
      beamRect = null;
      beamAppliedRect = null;
      return null;
    }
    var rad = zpComposerCardRadius(target);
    var exp = zpComposerCardCornerExp(target);
    var w = Math.round(r.width + BEAM_PAD * 2);
    var h = Math.round(r.height + BEAM_PAD * 2);
    var left = Math.round(r.left - BEAM_PAD);
    var top = Math.round(r.top - BEAM_PAD);
    beamRect = { left: left, top: top, width: w, height: h, radius: rad, exp: exp };
    if (beamEl && beamRectChanged(beamAppliedRect, beamRect)) {
      beamAppliedRect = { left: left, top: top, width: w, height: h, radius: rad, exp: exp };
      beamEl.style.left = left + 'px';
      beamEl.style.top = top + 'px';
      beamEl.style.width = w + 'px';
      beamEl.style.height = h + 'px';
      var svg = beamEl.querySelector('.zp-beam-svg');
      if (svg) svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      if (beamSvgRect) {
        beamSvgRect.setAttribute('x', String(BEAM_PAD));
        beamSvgRect.setAttribute('y', String(BEAM_PAD));
        beamSvgRect.setAttribute('width', String(Math.max(2, w - BEAM_PAD * 2)));
        beamSvgRect.setAttribute('height', String(Math.max(2, h - BEAM_PAD * 2)));
        beamSvgRect.setAttribute('rx', String(rad));
        beamSvgRect.setAttribute('ry', String(rad));
      }
    }
    return beamRect;
  }
  function beamParkTimers() {
    if (beamRaf) { cancelAnimationFrame(beamRaf); beamRaf = 0; }
    if (beamThrottleTimer) { clearTimeout(beamThrottleTimer); beamThrottleTimer = 0; }
    beamLastTs = 0;
  }
  function beamRenderFrame() {
    if (!beamEl || !beamRect) return;
    var fx = zpFxScale();
    if (beamGl && !beamGl.lost && beamGl.gl) {
      var gl = beamGl.gl;
      var u = beamGl.u;
      var cv = beamGl.canvas;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var pw = Math.max(2, Math.round(beamRect.width * dpr));
      var ph = Math.max(2, Math.round(beamRect.height * dpr));
      if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(beamGl.prog);
      gl.uniform2f(u.size, beamRect.width, beamRect.height);
      gl.uniform1f(u.pad, BEAM_PAD);
      gl.uniform1f(u.rad, beamRect.radius);
      if (u.exp) gl.uniform1f(u.exp, beamRect.exp || 2);
      gl.uniform1f(u.time, beamClock);
      gl.uniform1f(u.alpha, beamFade * fx.alpha * zpAuraBeamScale());
      gl.uniform3fv(u.color, beamRgb);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (beamLastOpacity !== '1') {
        beamLastOpacity = '1';
        beamEl.style.opacity = '1';
      }
    } else {
      var nextOp = (beamFade * fx.alpha * zpAuraBeamScale()).toFixed(3);
      if (beamLastOpacity !== nextOp) {
        beamLastOpacity = nextOp;
        beamEl.style.opacity = nextOp;
      }
    }
    beamDraws++;
  }
  function beamScheduleNext() {
    if (zpStale() || document.hidden || zpViewCovered()) { beamParkTimers(); return; }
    if (!beamActive && beamFade <= 0.001) {
      beamFade = 0;
      beamParkTimers();
      if (beamEl) beamEl.style.display = 'none';
      return;
    }
    if (beamRaf || beamThrottleTimer) return;
    var unfocused = typeof document.hasFocus === 'function' && !document.hasFocus();
    if (unfocused) {
      beamThrottleTimer = setTimeout(function () {
        beamThrottleTimer = 0;
        if (zpStale() || document.hidden || zpViewCovered()) return;
        beamRaf = requestAnimationFrame(beamFrame);
      }, 50);
    } else {
      beamRaf = requestAnimationFrame(beamFrame);
    }
  }
  function beamFrame(ts) {
    beamRaf = 0;
    if (zpStale() || document.hidden || zpViewCovered()) { beamParkTimers(); return; }
    var dt = beamLastTs ? Math.max(0.001, Math.min(0.12, (ts - beamLastTs) / 1000)) : 0.016;
    beamLastTs = ts;
    beamClock += dt * zpFxScale().speed;
    if (beamActive) beamFade = Math.min(1, beamFade + dt * 4.5);
    else beamFade = Math.max(0, beamFade - dt * 3.0);

    var needPlace = beamPlaceDirty || !beamRect || !beamObsTarget || !beamObsTarget.isConnected ||
      (ts - beamLastPlacedAt >= 350);
    var r = needPlace ? beamPlace() : beamRect;
    if (!r || (!beamActive && beamFade <= 0.001)) {
      beamFade = 0;
      beamParkTimers();
      if (beamEl) beamEl.style.display = 'none';
      return;
    }
    if (beamEl && beamEl.style.display !== 'block') beamEl.style.display = 'block';
    beamRenderFrame();
    beamScheduleNext();
  }
  function beamSync(immediate) {
    if (zpStale()) return;
    var fx = zpFxScale();
    var hasTarget = false;
    if (beamMode !== 'off' && fx.enabled && workActive) {
      hasTarget = (!immediate && !beamPlaceDirty && beamRect && beamObsTarget && beamObsTarget.isConnected)
        ? true
        : Boolean(beamTargetNode());
    }
    beamActive = beamMode !== 'off' && fx.enabled && workActive && hasTarget;
    if (beamMode === 'off' || !fx.enabled) {
      beamActive = false;
      beamFade = 0;
      beamParkTimers();
      if (beamEl) beamEl.style.display = 'none';
      return;
    }
    if (!beamEl && (beamActive || beamFade > 0)) beamEnsureDom();
    if (beamEl) beamSampleColor();
    if (document.hidden || zpViewCovered()) {
      beamParkTimers();
      return;
    }
    if (!beamActive && beamFade <= 0.001) {
      beamFade = 0;
      beamParkTimers();
      if (beamEl) beamEl.style.display = 'none';
      return;
    }
    var needPlace = immediate || beamPlaceDirty || !beamRect || !beamObsTarget || !beamObsTarget.isConnected ||
      (performance.now() - beamLastPlacedAt >= 350);
    var r = needPlace ? beamPlace() : beamRect;
    if (!r) {
      beamFade = 0;
      beamParkTimers();
      if (beamEl) beamEl.style.display = 'none';
      return;
    }
    if (beamEl) beamEl.style.display = 'block';
    if (immediate) {
      beamParkTimers();
      if (beamActive && beamFade < 0.15) beamFade = 0.2;
    }
    beamScheduleNext();
  }
  function setBeamMode(mode) {
    var next = normBeamMode(mode);
    if (!next) return beamMode;
    beamMode = next;
    try { localStorage.setItem(LS_BEAM_KEY, beamMode); } catch (e) {}
    if (typeof spSync === 'function') spSync(); // settings-page card follows
    beamSync(true);
    return beamMode;
  }
  function beamDiagnostics() {
    var fx = zpFxScale();
    return {
      mode: beamMode,
      motion: fx.motion,
      ambient: fx.ambient,
      alphaScale: +fx.alpha.toFixed(3),
      speedScale: fx.speed,
      active: beamActive,
      working: workActive,
      fade: +beamFade.toFixed(3),
      running: Boolean(beamRaf || beamThrottleTimer),
      pausedHidden: Boolean(document.hidden),
      throttledUnfocused: Boolean(typeof document.hasFocus === 'function' && !document.hasFocus() && !document.hidden),
      backend: (beamGl && !beamGl.lost) ? 'webgl2' : 'svg',
      draws: beamDraws,
      beamAlphaScale: zpAuraBeamScale(), // C-case aura budget: ×0.66 while the under-glow is on
      color: beamRgb.slice(),
      colorVar: beamCssExpr,
      rect: beamRect
    };
  }
  function beamBuild() {
    zpSetBeamMode = setBeamMode;
    zpBeamRefresh = function () {
      if (beamMode !== 'off') beamSampleColor();
      if (beamActive || beamFade > 0) beamSync(false);
      if (typeof auraSync === 'function') auraSync(false); // aura shares this color source
    };
    if (typeof ResizeObserver === 'function') {
      beamRo = zpAddObserver(new ResizeObserver(function () {
        if (zpStale()) return;
        beamPlaceDirty = true;
        if (beamActive || beamFade > 0) beamPlace();
      }));
    }
    zpAddListener(window, 'resize', function () {
      beamPlaceDirty = true;
      if (beamActive || beamFade > 0) beamPlace();
    });
    zpAddListener(document, 'visibilitychange', function () {
      if (document.hidden) beamParkTimers();
      else beamSync(true);
    });
    zpAddListener(window, 'focus', function () {
      unreadClear();
      if (beamThrottleTimer) {
        clearTimeout(beamThrottleTimer);
        beamThrottleTimer = 0;
      }
      if (beamActive || beamFade > 0) beamSync(false);
    });
    zpAddListener(window, 'blur', function () {
      if (beamActive || beamFade > 0) beamSync(false);
    });
    zpAddDisposer(function () {
      beamParkTimers();
      if (beamGl) { beamDisposeGl(beamGl); beamGl = null; }
      beamObsTarget = null;
      beamRo = null;
      beamRect = null;
      beamAppliedRect = null;
      beamPlaceDirty = true;
      beamLastOpacity = '';
      beamLastCssExpr = '';
      if (beamEl) { beamEl.remove(); beamEl = null; }
      beamSvgRect = null;
      var stEl = document.getElementById('zprism-beam-style');
      if (stEl) stEl.remove();
    });
    if (beamMode !== 'off') beamEnsureDom();
    beamSync(false);
  }
