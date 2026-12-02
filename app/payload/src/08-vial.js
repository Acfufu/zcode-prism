  /* ---- context vial (optical, v0.7.0) ----------------------------------
   * Slim optical water vial docked next to the composer showing the live
   * conversation's context fill (token snapshot from the daemon's db read).
   * v0.7.0: a WebGL2 renderer paints glass shell, liquid column, meniscus
   * and rising bubbles; the liquid colour follows the active scope's
   * --color-brand and slides to the amber/red thresholds exactly like the
   * CSS path. Clean-room re-implementation of the upstream optical-vial
   * mechanism (reference/obsidian-prism) — own shader, own physics, no
   * copied code. The physics is a 16-node shallow-water idle (fill easing,
   * poke splashes, bubble pool) with settle detection: the rAF loop parks
   * completely once the surface is still, on document.hidden and when the
   * element is gone (same discipline as the thought-subtitle gate).
   * Fallbacks: no WebGL2 / context lost / prefers-reduced-motion → the
   * v0.3 pure-CSS liquid. .zp-vfill is BOTH that fallback and the
   * authoritative contract layer — fill height + threshold colour are
   * always written to it (only visually hidden while the canvas paints).
   * Without a composer (login wall, focused panels) it docks above the
   * HUD. Click opens the breakdown popover (and pokes the water). */
  var ctxData = null;
  var speedData = null;
  var resetData = null;
  var VIAL_W = 22, VIAL_H = 54; // CSS px of the optical stage
  var VIAL_R_IN = 8.85, VIAL_CH_TOP = 6, VIAL_CH_BOT = 48; // keep in sync with shader consts
  var vialGl = null; // {gl, prog, u, canvas, lost} once the optical engine is up
  var zpVialWake = null; // set by buildVial; theme hooks call it guarded
  var zpBeamRefresh = null; // set by beamBuild; theme & data hooks call it guarded
  var zpSetBeamMode = null; // set by beamBuild; HUD settings panel calls it
  var zpDraftCheckRestore = null; // set by draftBuild; session observer calls it
  var zpWorkSync = null; // set by workBuild; session observer calls it
  var VP = null; // physics state
  var vialWired = false;
  var vialPlaceRaf = 0;
  var vialRo = null;
  var vialObsComp = null;
  var vialObsHud = null;
  var vialLastPos = null; // { x, y } — skip redundant style writes when unchanged

  function vialSyncResizeTargets() {
    if (!vialRo) return;
    var comp = document.querySelector('[data-testid="v4-composer"]');
    var hud = document.getElementById('zprism-hud');
    if (vialObsComp !== comp) {
      if (vialObsComp) { try { vialRo.unobserve(vialObsComp); } catch (e) {} }
      if (comp) { try { vialRo.observe(comp); } catch (e) {} }
      vialObsComp = comp;
    }
    if (vialObsHud !== hud) {
      if (vialObsHud) { try { vialRo.unobserve(vialObsHud); } catch (e) {} }
      if (hud) { try { vialRo.observe(hud); } catch (e) {} }
      vialObsHud = hud;
    }
  }

  function vialSchedulePlace() {
    if (zpStale() || !ctxData || vialPlaceRaf) return;
    vialPlaceRaf = requestAnimationFrame(function () {
      vialPlaceRaf = 0;
      if (zpStale()) return;
      placeVial();
    });
  }

  function ctxPct(d) {
    return d && d.capacity > 0 ? Math.min(100, (d.tokens / d.capacity) * 100) : 0;
  }
  function ctxColor(p) {
    return p > 80 ? '#ef4444' : p > 50 ? '#f59e0b' : '';
  }
  function vialHexRgb(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    var n = parseInt(m[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  var vialTintMemo = { at: 0, val: null };
  function vialTintNow(pct) {
    var thr = ctxColor(pct);
    if (thr) return vialHexRgb(thr);
    var now = Date.now();
    if (!vialTintMemo.val || now - vialTintMemo.at > 2000) {
      var cs = getComputedStyle(document.documentElement).getPropertyValue('--color-brand');
      vialTintMemo.val = vialHexRgb(cs) || (hostIsDark() ? [0.176, 0.831, 0.749] : [0.051, 0.58, 0.533]);
      vialTintMemo.at = now;
    }
    return vialTintMemo.val;
  }

  /* optical physics: 16-node shallow-water idle -------------------------- */
  function vialPhys() {
    if (VP) return VP;
    VP = {
      N: 16,
      h: new Float32Array(16), // wave height, px
      v: new Float32Array(16), // wave velocity
      fill: 0.08,
      target: 0.08,
      crit: 0,
      tint: [0.176, 0.831, 0.749],
      dark: hostIsDark(),
      bub: [],
      still: 0,
      settled: true,
      dirty: true,
      clock: 0,
      raf: 0,
      last: 0,
      bubArr: new Float32Array(24),
      reduceMotion: false
    };
    try {
      var mm = window.matchMedia('(prefers-reduced-motion: reduce)');
      VP.reduceMotion = mm.matches;
      zpAddListener(mm, 'change', function (ev) {
        if (VP) {
          VP.reduceMotion = Boolean(ev.matches);
          vialWake();
        }
      });
    } catch (e) { VP.reduceMotion = false; }
    return VP;
  }
  function vialWaveAt(p, u) {
    var t = Math.max(0, Math.min(1, (u + 1) * 0.5)) * (p.N - 1);
    var i = Math.max(0, Math.min(p.N - 2, Math.floor(t)));
    var f = t - i;
    return p.h[i] * (1 - f) + p.h[i + 1] * f;
  }
  function vialSurfaceY(p, dxOff) {
    return VIAL_CH_BOT - p.fill * (VIAL_CH_BOT - VIAL_CH_TOP) + vialWaveAt(p, dxOff / VIAL_R_IN);
  }
  function vialSpawnBub(p, xOff) {
    if (p.bub.length >= 6) return;
    var r = 0.55 + Math.random() * 0.85;
    var bore = Math.max(0.5, VIAL_R_IN - r - 1.4);
    p.bub.push({
      x: xOff == null ? (Math.random() * 2 - 1) * bore : Math.max(-bore, Math.min(bore, xOff)),
      y: VIAL_CH_BOT - 1.5,
      r: r,
      a: 0.9,
      vy: 10 + Math.random() * 9,
      ph: Math.random() * 6.283
    });
  }
  function vialStep(p, dt) {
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
      v[i] *= Math.max(0, 1 - 3.6 * dt);
      h[i] += v[i] * dt;
      if (h[i] > 2.4) h[i] = 2.4; else if (h[i] < -2.4) h[i] = -2.4;
      energy += Math.abs(h[i]) + Math.abs(v[i]) * 0.35;
    }
    var df = p.target - p.fill;
    p.fill += df * Math.min(1, 5.5 * dt);
    if (df > 0.0004 && Math.random() < dt * 9) vialSpawnBub(p);
    for (i = p.bub.length - 1; i >= 0; i--) {
      var b = p.bub[i];
      b.ph += dt * 5.0;
      b.y -= b.vy * dt;
      b.x += Math.sin(b.ph) * 1.6 * dt;
      if (b.y < vialSurfaceY(p, b.x) + 1.2) p.bub.splice(i, 1);
    }
    if (Math.abs(p.target - p.fill) < 0.0015 && energy < 0.12 && p.bub.length === 0) {
      p.still += dt;
      if (p.still > 0.45) { p.fill = p.target; p.settled = true; }
    } else {
      p.still = 0;
    }
  }
  function vialPoke(u) {
    var p = VP;
    if (!p || p.reduceMotion) return false;
    u = Math.max(-0.9, Math.min(0.9, Number(u) || 0));
    for (var i = 0; i < p.N; i++) {
      var un = -1 + (2 * i) / (p.N - 1);
      var g = Math.exp(-((un - u) * (un - u)) / 0.1);
      p.v[i] += 11.0 * g * (0.75 + Math.random() * 0.5);
    }
    vialSpawnBub(p, u * 5);
    if (Math.random() < 0.5) vialSpawnBub(p, u * 5 + (Math.random() - 0.5) * 4);
    p.settled = false;
    p.still = 0;
    vialWake();
    return true;
  }

  /* optical renderer: WebGL2 glass/water, clean-room shader -------------- */
  var VIAL_VERT = [
    '#version 300 es',
    'in vec2 a_pos;',
    'out vec2 v_uv;',
    'void main() {',
    '  v_uv = a_pos * 0.5 + 0.5;',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}'
  ].join('\n');
  var VIAL_FRAG = [
    '#version 300 es',
    'precision highp float;',
    'in vec2 v_uv;',
    'out vec4 outColor;',
    'uniform vec2 u_res;',
    'uniform float u_time;',
    'uniform float u_dark;',
    'uniform float u_fill;',
    'uniform float u_crit;',
    'uniform vec3 u_tint;',
    'uniform float u_wave[16];',
    'uniform vec4 u_bub[6];',
    'const float CX = 11.0;',
    'const float R_OUT = 10.0;',
    'const float R_IN = 8.85;',
    'const float YMID = 27.0;',
    'const float H_OUT = 26.0;',
    'const float RC_OUT = 5.6;',
    'const float H_IN = 24.8;',
    'const float RC_IN = 4.7;',
    'const float CH_TOP = 6.0;',
    'const float CH_BOT = 48.0;',
    'void layerOver(inout vec3 c, inout float a, vec3 sc, float sa) {',
    '  float s = clamp(sa, 0.0, 1.0);',
    '  if (s <= 1e-4) return;',
    '  float oa = s + a * (1.0 - s);',
    '  c = (sc * s + c * a * (1.0 - s)) / max(oa, 1e-4);',
    '  a = oa;',
    '}',
    'float rBox(vec2 p, vec2 he, float r) {',
    '  vec2 d = abs(p) - (he - vec2(r));',
    '  return length(max(d, vec2(0.0))) + min(max(d.x, d.y), 0.0) - r;',
    '}',
    'float capsuleHalf(float y, float rSide, float rc) {',
    '  float top = YMID - rSide;',
    '  float bot = YMID + rSide;',
    '  if (y < top || y > bot) return 0.0;',
    '  float cyT = top + rc;',
    '  if (y < cyT) { float ddt = cyT - y; return rSide - rc + sqrt(max(0.0, rc * rc - ddt * ddt)); }',
    '  float cyB = bot - rc;',
    '  if (y > cyB) { float db = y - cyB; return rSide - rc + sqrt(max(0.0, rc * rc - db * db)); }',
    '  return rSide;',
    '}',
    'float waveAt(float u) {',
    '  float t = clamp((u + 1.0) * 0.5, 0.0, 1.0) * 15.0;',
    '  float acc = u_wave[0];',
    '  for (int i = 0; i < 15; i++) acc = mix(acc, u_wave[i + 1], clamp(t - float(i), 0.0, 1.0));',
    '  return acc;',
    '}',
    'float hash12(vec2 p) {',
    '  vec3 p3 = fract(vec3(p.xyx) * 0.1031);',
    '  p3 += dot(p3, p3.zyx + 31.32);',
    '  return fract((p3.x + p3.y) * p3.z);',
    '}',
    'float vnoise(vec2 p) {',
    '  vec2 i = floor(p);',
    '  vec2 f = fract(p);',
    '  vec2 u = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),',
    '             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);',
    '}',
    'void main() {',
    '  vec2 px = vec2(v_uv.x * 22.0, (1.0 - v_uv.y) * 54.0);',
    '  float dx = px.x - CX;',
    '  float dOut = -rBox(vec2(dx, px.y - YMID), vec2(R_OUT, H_OUT), RC_OUT);',
    '  if (dOut <= -0.7) { outColor = vec4(0.0); return; }',
    '  float dIn = -rBox(vec2(dx, px.y - YMID), vec2(R_IN, H_IN), RC_IN);',
    '  float bodyAA = smoothstep(-0.55, 0.45, dOut);',
    '  float uOut = clamp(dx / R_OUT, -1.0, 1.0);',
    '  float rIn = capsuleHalf(px.y, R_IN, RC_IN);',
    '  float uIn = rIn > 0.5 ? clamp(dx / rIn, -1.0, 1.0) : clamp(dx / R_IN, -1.0, 1.0);',
    '  float nz = sqrt(max(0.0, 1.0 - uIn * uIn));',
    '  bool inBore = dIn > -0.5;',
    '  float boreMask = smoothstep(-0.45, 0.55, dIn);',
    '  float baseSurf = CH_BOT - clamp(u_fill, 0.0, 1.0) * (CH_BOT - CH_TOP);',
    '  float surfC = baseSurf + waveAt(uIn) + waveAt(uIn * 0.8) * 0.3;',
    '  float persp = 1.05 * nz;',
    '  float surfB = surfC - persp;',
    '  float surfF = surfC + persp;',
    '  vec3 col = vec3(0.0);',
    '  float alpha = 0.0;',
    // glass air backing, edge-biased lens
    '  float lens = pow(abs(uOut), 2.6);',
    '  vec3 airCol = u_dark > 0.5 ? vec3(0.60, 0.72, 0.78) : vec3(0.85, 0.90, 0.93);',
    '  layerOver(col, alpha, airCol, (u_dark > 0.5 ? 0.10 : 0.22) * (0.30 + 0.70 * lens) * bodyAA);',
    // liquid body: brand gradient + flow noise + surface crown + critical shift
    '  if (inBore && px.y >= surfB - 0.5) {',
    '    float depth = max(0.0, px.y - surfC);',
    '    vec3 body = mix(u_tint * 0.52, u_tint, 0.30 + 0.70 * nz) * (0.62 + 0.38 * nz);',
    '    float flow = vnoise(vec2(dx * 0.55, px.y * 0.55 + u_time * 3.0));',
    '    body *= 0.90 + 0.20 * flow * nz;',
    '    body += mix(u_tint, vec3(1.0), 0.42) * exp(-depth / 6.0) * (0.35 + 0.65 * nz) * 0.14;',
    '    if (u_crit > 0.5) body *= 1.10;',
    '    body = mix(body, u_tint * 0.42, smoothstep(2.2, 0.35, dIn) * 0.30);',
    '    float botScatter = exp(-dx * dx / 49.0 - (px.y - 45.0) * (px.y - 45.0) / 12.0);',
    '    body += mix(u_tint, vec3(1.0), 0.35) * botScatter * 0.14;',
    '    layerOver(col, alpha, clamp(body, vec3(0.0), vec3(1.0)), boreMask * 0.94);',
    '  }',
    // speckles (twinkle freezes when the physics sleeps — intended)
    '  if (inBore && px.y > surfC + 1.5) {',
    '    float rnd = hash12(floor(vec2(dx * 2.1, px.y * 2.1 - u_time * 4.0)));',
    '    float tw = 0.5 + 0.5 * sin(u_time * 1.7 + rnd * 40.0);',
    '    layerOver(col, alpha, mix(vec3(1.0), u_tint, 0.25), step(0.965, rnd) * tw * nz * boreMask * 0.5);',
    '  }',
    // bubbles
    '  for (int i = 0; i < 6; i++) {',
    '    vec4 b = u_bub[i];',
    '    if (b.w <= 0.0 || px.y < surfC + 0.8) continue;',
    '    float bd = length(px - vec2(CX + b.x, b.y)) / max(0.55, b.z);',
    '    float halo = exp(-bd * bd * 1.6) * b.w * boreMask;',
    '    float ring = (1.0 - smoothstep(0.62, 1.05, bd)) * smoothstep(0.30, 0.72, bd) * b.w * boreMask;',
    '    float core = (1.0 - smoothstep(0.16, 0.60, bd)) * b.w * boreMask;',
    '    layerOver(col, alpha, mix(u_tint, vec3(1.0), 0.5), halo * 0.35);',
    '    layerOver(col, alpha, mix(u_tint, vec3(0.85, 0.95, 1.0), 0.6), ring * 0.7);',
    '    layerOver(col, alpha, vec3(0.96, 0.99, 1.0), core * 0.85);',
    '  }',
    // surface disc + meniscus blade + under-shadow
    '  if (inBore) {',
    '    if (px.y >= surfB - 0.5 && px.y <= surfF + 0.5) {',
    '      float dv = clamp((px.y - surfB) / max(0.7, surfF - surfB), 0.0, 1.0);',
    '      vec3 disc = mix(u_tint * 0.85, mix(u_tint, vec3(1.0), 0.5), 0.3 + 0.7 * dv);',
    '      float dm = smoothstep(-0.45, 0.45, px.y - surfB) * smoothstep(-0.45, 0.45, surfF - px.y) * boreMask;',
    '      layerOver(col, alpha, disc, dm * (u_dark > 0.5 ? 0.62 : 0.55));',
    '    }',
    '    float dF = abs(px.y - surfF);',
    '    vec3 mCol = mix(u_tint, vec3(1.0), 0.55);',
    '    if (u_crit > 0.5) mCol = mix(mCol, vec3(1.0, 0.93, 0.82), 0.45);',
    '    layerOver(col, alpha, mCol, exp(-dF * dF / 3.6) * boreMask * 0.35);',
    '    layerOver(col, alpha, mix(mCol, vec3(1.0), 0.35), (1.0 - smoothstep(0.30, 0.90, dF)) * boreMask * 0.9);',
    '    float dU = abs(px.y - (surfF + 1.1));',
    '    layerOver(col, alpha, u_tint * 0.45, (1.0 - smoothstep(0.20, 0.90, dU)) * boreMask * 0.4);',
    '  }',
    // vertical glass specular thread
    '  if (px.y > 4.0 && px.y < 50.0) {',
    '    bool sub = px.y >= surfC;',
    '    float th = (1.0 - smoothstep(0.20, 0.85, abs(dx + 6.2)))',
    '      * smoothstep(4.0, 9.0, px.y) * (1.0 - smoothstep(45.0, 50.0, px.y))',
    '      * smoothstep(0.60, 1.60, dOut);',
    '    vec3 thCol = sub ? vec3(0.97, 0.99, 1.0) : (u_dark > 0.5 ? vec3(0.72, 0.84, 0.90) : vec3(0.45, 0.62, 0.68));',
    '    layerOver(col, alpha, thCol, th * (sub ? 0.42 : 0.26));',
    '  }',
    // outer capsule rim
    '  float rim = smoothstep(1.50, 0.85, dOut) * smoothstep(-0.35, 0.35, dOut);',
    '  vec3 rimL = u_dark > 0.5 ? vec3(0.58, 0.72, 0.80) : vec3(0.20, 0.30, 0.34);',
    '  vec3 rimR = u_dark > 0.5 ? vec3(0.16, 0.24, 0.30) : vec3(0.28, 0.38, 0.42);',
    '  layerOver(col, alpha, mix(rimL, rimR, smoothstep(-0.60, 0.70, uOut)), rim * 0.85);',
    // dither against 8-bit banding
    '  float dith = (hash12(gl_FragCoord.xy + fract(u_time * 7.0) * 31.0) - 0.5) / 255.0;',
    '  outColor = vec4(clamp(col + vec3(dith), 0.0, 1.0), clamp(alpha + dith * step(0.01, alpha), 0.0, 1.0));',
    '}'
  ].join('\n');

  function vialCompile(gl) {
    function make(type, src) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        var log = gl.getShaderInfoLog(sh) || 'shader error';
        gl.deleteShader(sh);
        throw new Error(log);
      }
      return sh;
    }
    var vs = make(gl.VERTEX_SHADER, VIAL_VERT);
    var fs = make(gl.FRAGMENT_SHADER, VIAL_FRAG);
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link error');
    return prog;
  }
  /* program + buffer + attribs for one GL context (fresh or restored) */
  function vialGlSetup(gl) {
    var prog = vialCompile(gl);
    var u = {
      res: gl.getUniformLocation(prog, 'u_res'),
      time: gl.getUniformLocation(prog, 'u_time'),
      dark: gl.getUniformLocation(prog, 'u_dark'),
      fill: gl.getUniformLocation(prog, 'u_fill'),
      crit: gl.getUniformLocation(prog, 'u_crit'),
      tint: gl.getUniformLocation(prog, 'u_tint'),
      wave: gl.getUniformLocation(prog, 'u_wave[0]'),
      bub: gl.getUniformLocation(prog, 'u_bub[0]')
    };
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    return { prog: prog, buf: buf, u: u };
  }
  function vialDisposeGl(st) {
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
  function vialInitGl(v) {
    var cv = document.createElement('canvas');
    var gl = null;
    try { gl = cv.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false }); } catch (e) { gl = null; }
    if (!gl) return null;
    var st;
    try {
      st = vialGlSetup(gl);
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('[zprism] vial optical init failed:', e && e.message);
      return null;
    }
    var state = { gl: gl, prog: st.prog, buf: st.buf, u: st.u, canvas: cv, lost: false, disposed: false };
    zpAddListener(cv, 'webglcontextlost', function (e) {
      e.preventDefault();
      state.lost = true;
      if (state.disposed || zpStale()) return;
      v.classList.remove('zp-vial-gl'); // CSS fallback takes over instantly
      vialWake();
    }, false);
    zpAddListener(cv, 'webglcontextrestored', function () {
      if (state.disposed || zpStale()) return;
      try {
        var gl2 = cv.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false });
        var s2 = vialGlSetup(gl2);
        state.gl = gl2;
        state.prog = s2.prog;
        state.buf = s2.buf;
        state.u = s2.u;
        state.lost = false;
        v.classList.add('zp-vial-gl');
      } catch (e) {
        state.lost = true;
      }
      vialWake();
    }, false);
    zpAddDisposer(function () {
      vialDisposeGl(state);
      if (vialGl === state) vialGl = null;
    });
    return state;
  }
  function vialRenderGl(p) {
    if (!vialGl || vialGl.lost) { p.dirty = false; return; } // CSS fallback: let the loop park
    var gl = vialGl.gl, u = vialGl.u, cv = vialGl.canvas;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.round(VIAL_W * dpr), hh = Math.round(VIAL_H * dpr);
    if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; }
    gl.viewport(0, 0, w, hh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(vialGl.prog);
    var bub = p.bubArr;
    for (var i = 0; i < 6; i++) {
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
  /* rAF loop with settle parking: runs only while the surface is excited,
   * the document is visible and the element is alive. */
  function vialLoop(ts) {
    var p = VP;
    if (!p || zpStale()) { if (p) p.raf = 0; return; }
    var v = document.getElementById('zprism-vial');
    if (!v || !v.isConnected || v.style.display === 'none' || document.hidden) { p.raf = 0; return; }
    if (!p.last) p.last = ts;
    var dt = Math.max(0.001, Math.min(0.05, (ts - p.last) / 1000));
    p.last = ts;
    if (p.reduceMotion) {
      p.clock += dt;
      p.fill += (p.target - p.fill) * Math.min(1, dt * 30);
      p.settled = Math.abs(p.target - p.fill) < 0.002;
      if (p.settled) p.fill = p.target;
    } else {
      vialStep(p, dt);
    }
    vialRenderGl(p);
    if (p.settled && !p.dirty) { p.raf = 0; return; } // still surface → park
    p.raf = requestAnimationFrame(vialLoop);
  }
  function vialWake() {
    var p = VP;
    if (!p || zpStale() || p.raf) return;
    if (ctxData) { // re-tint on every wake: theme/scope flips land without a data push
      p.tint = vialTintNow(ctxPct(ctxData));
      p.crit = ctxPct(ctxData) > 80 ? 1 : 0;
    }
    if (document.hidden || !ctxData) { p.dirty = true; return; }
    var v = document.getElementById('zprism-vial');
    if (!v || v.style.display === 'none') { p.dirty = true; return; }
    p.last = 0;
    p.raf = requestAnimationFrame(vialLoop);
  }

  function buildVial() {
    var v = document.getElementById('zprism-vial');
    if (v && VP) return v;
    if (v) {
      ['zprism-vial', 'zprism-vial-pop', 'zprism-vial-style'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.remove();
      });
    }
    vialLastPos = null;
    var style = document.createElement('style');
    style.id = 'zprism-vial-style';
    style.textContent =
      '#zprism-vial{position:fixed;z-index:2147483646;width:8px;height:46px;' +
      'border-radius:5px;cursor:pointer;user-select:none;-webkit-user-select:none;' +
      'background:rgba(127,127,127,.18);border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 40%,transparent);' +
      'overflow:hidden;transition:height .15s ease}' +
      '[data-zp-layer="normal"] #zprism-vial{z-index:' + (ZP_LAYER_NORMAL_Z + 1) + '}' +
      '#zprism-vial:hover{border-color:var(--color-brand,#2dd4bf)}' +
      '#zprism-vial.zp-vial-empty{opacity:.55}' +
      '#zprism-vial .zp-vfill{position:absolute;left:0;right:0;bottom:0;height:0%;' +
      'background:var(--color-brand,#2dd4bf);border-radius:0 0 4px 4px;transition:height .3s ease}' +
      '#zprism-vial canvas{display:none}' +
      '#zprism-vial.zp-vial-gl{width:' + VIAL_W + 'px;height:' + VIAL_H + 'px;background:transparent;' +
      'border:none;transition:none}' + // border:none: content box = 22x54 under any box-sizing
      '#zprism-vial.zp-vial-gl .zp-vfill{visibility:hidden}' +
      '#zprism-vial.zp-vial-gl canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block}' +
      '#zprism-vial-pop{position:fixed;z-index:2147483647;min-width:190px;padding:8px 9px;' +
      'font:11px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;display:none;gap:4px;' +
      'color:var(--color-foreground,#e5e5e5);background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 24%,transparent);' +
      'border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.5);backdrop-filter:blur(8px)}' +
      '#zprism-vial-pop .zp-v-head{letter-spacing:.09em;font-weight:700;display:flex;gap:6px;align-items:center}' +
      '#zprism-vial-pop .zp-v-head .zp-gem{color:var(--color-brand,#2dd4bf)}' +
      '#zprism-vial-pop .zp-v-big{font-size:14px;font-weight:700;margin:3px 0 1px;font-variant-numeric:tabular-nums}' +
      '#zprism-vial-pop .zp-v-row{display:flex;justify-content:space-between;gap:12px;opacity:.8}' +
      '#zprism-vial-pop .zp-v-row .zp-val{font-variant-numeric:tabular-nums}' +
      '#zprism-vial-pop .zp-v-sep{margin-top:4px;padding-top:4px;border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
      '#zprism-vial-pop .zp-v-dot{color:var(--color-brand,#2dd4bf);font-size:9px;margin-right:3px}' +
      '#zprism-vial-pop .zp-v-warn{display:inline-flex;align-items:center;margin-left:5px;padding:0 5px;' +
      'border-radius:999px;font-size:9px;line-height:1.45;font-weight:600;color:var(--color-warning,#f59e0b);' +
      'background:color-mix(in srgb,var(--color-warning,#f59e0b) 15%,transparent);' +
      'border:1px solid color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent);vertical-align:baseline;white-space:nowrap}' +
      '#zprism-vial-pop .zp-v-chart{margin-top:5px;padding-top:4px;border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent)}' +
      '#zprism-vial-pop .zp-v-chart-head{display:flex;justify-content:space-between;gap:8px;font-size:10px;opacity:.75;margin-bottom:3px;font-variant-numeric:tabular-nums}' +
      '#zprism-vial-pop .zp-v-spark{display:block;width:240px;height:48px;overflow:visible;cursor:crosshair}' +
      '#zprism-vial-pop .zp-v-sub{opacity:.5;font-size:10px;margin-top:2px}' +
      '#zprism-vial-pop .zp-v-link{margin-top:5px;cursor:pointer;color:var(--color-brand,#2dd4bf);font-size:10px}' +
      '#zprism-vial-pop .zp-v-link:hover{text-decoration:underline}';
    document.documentElement.appendChild(style);
    v = document.createElement('div');
    v.id = 'zprism-vial';
    v.title = uiT('vialTitleInit');
    v.innerHTML = '<div class="zp-vfill"></div>';
    var pop = document.createElement('div');
    pop.id = 'zprism-vial-pop';
    document.documentElement.appendChild(v);
    document.documentElement.appendChild(pop);
    v.addEventListener('click', function (e) {
      e.stopPropagation();
      var r = v.getBoundingClientRect();
      vialPoke(((e.clientX - r.left) / Math.max(1, r.width) * 2 - 1) * 0.9);
      var pop2 = document.getElementById('zprism-vial-pop');
      var show = pop2.style.display !== 'block';
      if (show) {
        renderVialPop();
        pop2.style.display = 'block';
        placeVialPop();
      } else {
        pop2.style.display = 'none';
      }
    });
    /* optical engine (WebGL2); any failure → the CSS path stays */
    var p = vialPhys();
    if (vialGl) { vialDisposeGl(vialGl); vialGl = null; }
    vialGl = vialInitGl(v);
    if (vialGl) {
      v.appendChild(vialGl.canvas);
      v.classList.add('zp-vial-gl');
    }
    zpVialWake = vialWake;
    if (!vialWired) {
      vialWired = true;
      zpAddListener(document, 'pointerdown', function (e) {
        var pop2 = document.getElementById('zprism-vial-pop');
        if (pop2 && pop2.style.display === 'block' && !pop2.contains(e.target) && e.target.id !== 'zprism-vial') {
          pop2.style.display = 'none';
        }
      }, true);
      zpAddListener(document, 'visibilitychange', function () {
        if (!document.hidden) vialWake();
      });
      zpAddListener(window, 'resize', vialSchedulePlace);
      if (typeof ResizeObserver === 'function') {
        vialRo = zpAddObserver(new ResizeObserver(vialSchedulePlace));
      }
      zpAddDisposer(function () {
        if (vialPlaceRaf) { cancelAnimationFrame(vialPlaceRaf); vialPlaceRaf = 0; }
        if (VP && VP.raf) { cancelAnimationFrame(VP.raf); VP.raf = 0; }
        vialObsComp = null;
        vialObsHud = null;
        vialRo = null;
      });
    }
    return v;
  }

  function renderVial() {
    if (!ctxData) return;
    var v = buildVial();
    v.style.display = '';
    var pct = ctxPct(ctxData);
    var fill = v.querySelector('.zp-vfill');
    var col = ctxColor(pct);
    if (ctxData.empty) {
      // brand-new (or just-compacted) session: no completed turn to measure —
      // show a dormant vial instead of another session's fill
      v.classList.add('zp-vial-empty');
      fill.style.height = '0%';
      v.title = ctxData.compacted ? uiT('vialCompacted') : uiT('vialEmpty');
    } else {
      v.classList.remove('zp-vial-empty');
      fill.style.height = Math.max(1.5, pct) + '%';
      fill.style.background = col || 'var(--color-brand,#2dd4bf)';
      v.title = uiT('vialCtxPrefix') + fmt(ctxData.tokens) + ' / ' + fmt(ctxData.capacity) + ' · ' + pct.toFixed(1) + '%';
    }
    var p = VP;
    if (p) {
      p.tint = vialTintNow(pct);
      p.crit = pct > 80 ? 1 : 0;
      var target = ctxData.empty ? 0 : Math.max(0.001, Math.min(1, pct / 100));
      if (target !== p.target) {
        p.target = target;
        p.settled = false;
        p.still = 0;
        if (p.reduceMotion) p.fill = target;
      }
      vialWake();
    }
    placeVial();
  }

  var VIAL_SPARK_W = 240, VIAL_SPARK_H = 48;
  function vialClampY(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }
  function vialBezierPath(coords) {
    var d = 'M' + coords[0].x.toFixed(2) + ',' + coords[0].y.toFixed(2);
    for (var i = 0; i < coords.length - 1; i++) {
      var p0 = coords[Math.max(0, i - 1)];
      var p1 = coords[i];
      var p2 = coords[i + 1];
      var p3 = coords[Math.min(coords.length - 1, i + 2)];
      var minY = Math.min(p1.y, p2.y), maxY = Math.max(p1.y, p2.y);
      var cp1x = p1.x + (p2.x - p0.x) / 6;
      var cp1y = vialClampY(p1.y + (p2.y - p0.y) / 6, minY, maxY);
      var cp2x = p2.x - (p3.x - p1.x) / 6;
      var cp2y = vialClampY(p2.y - (p3.y - p1.y) / 6, minY, maxY);
      d += ' C' + cp1x.toFixed(2) + ',' + cp1y.toFixed(2) + ' ' + cp2x.toFixed(2) + ',' + cp2y.toFixed(2) + ' ' + p2.x.toFixed(2) + ',' + p2.y.toFixed(2);
    }
    return d;
  }
  function vialSparkSpec(sp) {
    var raw = sp && Array.isArray(sp.recent) ? sp.recent : [];
    var pts = [];
    for (var i = 0; i < raw.length; i++) {
      var r = raw[i];
      if (r && typeof r.tps === 'number' && isFinite(r.tps) && r.tps >= 0) pts.push(r);
    }
    if (pts.length < 3) return null;
    var padX = 6, padTop = 6, padBot = 6;
    var minV = pts[0].tps, maxV = pts[0].tps;
    for (var j = 1; j < pts.length; j++) {
      if (pts[j].tps < minV) minV = pts[j].tps;
      if (pts[j].tps > maxV) maxV = pts[j].tps;
    }
    var padV = Math.max(2, (maxV - minV) * 0.18);
    var lo = Math.max(0, minV - padV);
    var hi = maxV + padV;
    var coords = [];
    for (var k = 0; k < pts.length; k++) {
      var cx = padX + (k / (pts.length - 1)) * (VIAL_SPARK_W - 2 * padX);
      var cy = padTop + (1 - (pts[k].tps - lo) / (hi - lo)) * (VIAL_SPARK_H - padTop - padBot);
      coords.push({ x: cx, y: cy, pt: pts[k] });
    }
    var lineD = vialBezierPath(coords);
    var botY = (VIAL_SPARK_H - padBot).toFixed(2);
    var areaD = lineD + ' L' + coords[coords.length - 1].x.toFixed(2) + ',' + botY + ' L' + coords[0].x.toFixed(2) + ',' + botY + ' Z';
    var avgLine = '';
    if (typeof sp.sessionAvgTps === 'number' && isFinite(sp.sessionAvgTps) && sp.sessionAvgTps > 0) {
      var ay = vialClampY(padTop + (1 - (sp.sessionAvgTps - lo) / (hi - lo)) * (VIAL_SPARK_H - padTop - padBot), padTop, VIAL_SPARK_H - padBot);
      avgLine = '<line id="zp-v-avg-line" x1="' + padX + '" y1="' + ay.toFixed(2) + '" x2="' + (VIAL_SPARK_W - padX) + '" y2="' + ay.toFixed(2) + '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity="0.55" stroke-dasharray="3 3" stroke-width="1"/>';
    }
    var lastC = coords[coords.length - 1];
    var defLabel = uiT('vialSparkTurnsPrefix') + pts.length + uiT('vialSparkTurnsSuffix');
    var rightLabel = (sp.peakTps != null && fmtTps(sp.peakTps)) ? ('peak ' + fmtTps(sp.peakTps)) : (minV.toFixed(0) + '–' + maxV.toFixed(0) + ' t/s');
    var html = '<div class="zp-v-chart" id="zp-v-chart">' +
      '<div class="zp-v-chart-head"><span id="zp-v-spark-info">' + wbEsc(defLabel) + '</span><span>' + wbEsc(rightLabel) + '</span></div>' +
      '<svg class="zp-v-spark" id="zp-v-spark-svg" viewBox="0 0 ' + VIAL_SPARK_W + ' ' + VIAL_SPARK_H + '" preserveAspectRatio="xMidYMid meet">' +
      '<defs><linearGradient id="zp-v-grad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity="0.28"/>' +
      '<stop offset="100%" stop-color="var(--color-brand,#2dd4bf)" stop-opacity="0.02"/>' +
      '</linearGradient></defs>' +
      avgLine +
      '<path class="zp-v-area" d="' + areaD + '" fill="url(#zp-v-grad)"/>' +
      '<path class="zp-v-line" d="' + lineD + '" fill="none" stroke="var(--color-brand,#2dd4bf)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle class="zp-v-glow" cx="' + lastC.x.toFixed(2) + '" cy="' + lastC.y.toFixed(2) + '" r="5" fill="var(--color-brand,#2dd4bf)" fill-opacity="0.24"/>' +
      '<circle class="zp-v-lastdot" cx="' + lastC.x.toFixed(2) + '" cy="' + lastC.y.toFixed(2) + '" r="2.4" fill="var(--color-brand,#2dd4bf)"/>' +
      '<line id="zp-v-xhair" x1="0" y1="2" x2="0" y2="' + (VIAL_SPARK_H - 2) + '" stroke="var(--color-foreground-subtle,#9ca3af)" stroke-opacity="0.7" stroke-dasharray="2 2" stroke-width="1" style="display:none"/>' +
      '<circle id="zp-v-xdot" cx="0" cy="0" r="3" fill="var(--color-brand,#2dd4bf)" stroke="var(--color-popover,#161616)" stroke-width="1.2" style="display:none"/>' +
      '</svg></div>';
    return { html: html, coords: coords, defLabel: defLabel };
  }
  function vialWireSpark(pop, spec) {
    if (!spec) return;
    var svg = pop.querySelector('#zp-v-spark-svg');
    var info = pop.querySelector('#zp-v-spark-info');
    var xh = pop.querySelector('#zp-v-xhair');
    var xd = pop.querySelector('#zp-v-xdot');
    if (!svg || !info || !xh || !xd) return;
    var coords = spec.coords;
    svg.addEventListener('mousemove', function (e) {
      var rect = svg.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      // xMidYMid meet coordinate correction
      var scale = Math.min(rect.width / VIAL_SPARK_W, rect.height / VIAL_SPARK_H);
      if (!(scale > 0)) return;
      var offX = (rect.width - VIAL_SPARK_W * scale) * 0.5;
      var svgX = (e.clientX - rect.left - offX) / scale;
      var best = coords[0], bestDist = Math.abs(coords[0].x - svgX);
      for (var i = 1; i < coords.length; i++) {
        var d = Math.abs(coords[i].x - svgX);
        if (d < bestDist) { bestDist = d; best = coords[i]; }
      }
      var bx = best.x.toFixed(2), by = best.y.toFixed(2);
      xh.setAttribute('x1', bx);
      xh.setAttribute('x2', bx);
      xh.style.display = '';
      xd.setAttribute('cx', bx);
      xd.setAttribute('cy', by);
      xd.style.display = '';
      var pt = best.pt;
      var idxStr = pt.idx != null ? ('#' + pt.idx + ' · ') : '';
      var ttftStr = pt.ttftMs != null && fmtMs(pt.ttftMs) ? (' · ' + uiT('ttft') + fmtMs(pt.ttftMs)) : '';
      info.textContent = idxStr + Number(pt.tps).toFixed(1) + ' t/s' + ttftStr;
    });
    svg.addEventListener('mouseleave', function () {
      xh.style.display = 'none';
      xd.style.display = 'none';
      info.textContent = spec.defLabel;
    });
  }

  function renderVialPop() {
    var pop = document.getElementById('zprism-vial-pop');
    if (!pop || !ctxData) return;
    if (ctxData.empty) {
      pop.innerHTML =
        '<div class="zp-v-head"><span class="zp-gem">◆</span> ' + uiT('vialHead') + '</div>' +
        '<div class="zp-v-big" style="opacity:.45">—</div>' +
        '<div class="zp-v-row"><span>' + uiT('vialSession') + '</span><span class="zp-val">' + (ctxData.sessionId === 'draft' ? uiT('vialDraft') : (ctxData.sessionId ? wbEsc(ctxData.sessionId.slice(0, 13)) + '…' : '–')) + '</span></div>' +
        '<div class="zp-v-sub">' + (ctxData.compacted ? uiT('vialCompactedSub') : uiT('vialEmpty')) + '</div>' +
        '<div class="zp-v-sub">' + uiT('vialFollowSub') + '</div>' +
        '<div class="zp-v-link" id="zp-v-usage">' + uiT('vialUsageLink') + '</div>';
      pop.querySelector('#zp-v-usage').addEventListener('click', function () {
        window.__zprism.openUsage();
        pop.style.display = 'none';
      });
      return;
    }
    var pct = ctxPct(ctxData);
    var col = ctxColor(pct);
    var when = ctxData.at ? new Date(ctxData.at).toLocaleTimeString() : '–';
    var spHtml = '';
    var sparkSpec = null;
    if (speedData && ((speedData.sampleCount > 0 && speedData.sessionAvgTps != null) || speedData.subagentTokens > 0 || (Array.isArray(speedData.recent) && speedData.recent.length >= 3))) {
      var spRows = [];
      if (speedData.sampleCount > 0 && speedData.sessionAvgTps != null) {
        var avgT = fmtTps(speedData.sessionAvgTps);
        if (avgT) spRows.push('<div class="zp-v-row" data-zp-metric="avg-tps"><span>' + uiT('vialAvgSpeed') + '</span><span class="zp-val">' + avgT + '</span></div>');
        var lastT = fmtTps(speedData.lastTps);
        if (lastT) spRows.push('<div class="zp-v-row" data-zp-metric="last-tps"><span>' + uiT('vialLastTurn') + '</span><span class="zp-val">' + lastT + '</span></div>');
        var peakT = fmtTps(speedData.peakTps);
        if (peakT) spRows.push('<div class="zp-v-row" data-zp-metric="peak-tps"><span>' + uiT('vialPeakSpeed') + '</span><span class="zp-val">' + peakT + '</span></div>');
        var ttftT = fmtMs(speedData.lastTtftMs);
        if (ttftT) spRows.push('<div class="zp-v-row" data-zp-metric="ttft"><span>' + uiT('vialTtft') + '</span><span class="zp-val">' + ttftT + '</span></div>');
      }
      if (speedData.subagentTokens > 0) {
        var dotHtml = speedData.subagentActive ? '<span class="zp-v-dot" title="' + uiT('vialSubActive') + '">●</span>' : '';
        spRows.push('<div class="zp-v-row" data-zp-metric="subagent"><span>' + uiT('vialSubagents') + '</span><span class="zp-val">' + dotHtml + fmt(speedData.subagentTokens) + '</span></div>');
      }
      sparkSpec = vialSparkSpec(speedData);
      if (spRows.length || sparkSpec) {
        spHtml = '<div class="zp-v-sep" id="zp-v-speed">' + spRows.join('') + (sparkSpec ? sparkSpec.html : '') + '</div>';
      }
    }
    var cacheWarnHtml = '';
    if (speedData && speedData.cacheAnomaly) {
      var ca = speedData.cacheAnomaly;
      var caTip = (ca.kind === 'cleared' ? uiT('vialCacheClearedTip') : uiT('vialCacheDroppedTip')) +
        Number(ca.prevHit || 0) + '% → ' + Number(ca.curHit || 0) + '%' +
        uiT('vialCacheGapTip') + Number(ca.gapSec || 0) + 's';
      var caBadge = (ca.kind === 'cleared' ? uiT('vialCacheClearedBadge') : uiT('vialCacheDroppedBadge')) +
        ' ' + Number(ca.prevHit || 0) + '→' + Number(ca.curHit || 0) + '%';
      cacheWarnHtml = '<span class="zp-v-warn" id="zp-v-cache-warn" data-zp-anomaly="' + wbEsc(ca.kind || 'dropped') + '" title="' + wbEsc(caTip) + '">' + wbEsc(caBadge) + '</span>';
    }
    pop.innerHTML =
      '<div class="zp-v-head"><span class="zp-gem">◆</span> ' + uiT('vialHead') + '</div>' +
      '<div class="zp-v-big" style="color:' + (col || 'var(--color-brand,#2dd4bf)') + '">' +
      pct.toFixed(1) + '%</div>' +
      '<div class="zp-v-row"><span>' + uiT('vialFill') + '</span><span class="zp-val">' + fmt(ctxData.tokens) + ' / ' + fmt(ctxData.capacity) + '</span></div>' +
      '<div class="zp-v-row"><span>' + uiT('vialInput') + '</span><span class="zp-val">' + fmt(ctxData.input) + '</span></div>' +
      '<div class="zp-v-row"><span>' + uiT('vialOutput') + '</span><span class="zp-val">' + fmt(ctxData.output) + '</span></div>' +
      '<div class="zp-v-row" data-zp-metric="cache"><span>' + uiT('vialCacheRw') + '</span><span class="zp-val">' + fmt(ctxData.cacheRead) + ' / ' + fmt(ctxData.cacheWrite) + cacheWarnHtml + '</span></div>' +
      spHtml +
      '<div class="zp-v-sub">' + wbEsc(String(ctxData.model || '–').replace(/^.*\//, '')) + uiT('vialLastTurnAt') + when + '</div>' +
      '<div class="zp-v-sub">' + uiT('vialEstSub') + '</div>' +
      '<div class="zp-v-link" id="zp-v-usage">' + uiT('vialUsageLink') + '</div>';
    vialWireSpark(pop, sparkSpec);
    pop.querySelector('#zp-v-usage').addEventListener('click', function () {
      window.__zprism.openUsage();
      pop.style.display = 'none';
    });
  }

  function placeVial() {
    if (zpStale()) return;
    var v = document.getElementById('zprism-vial');
    if (!v || !ctxData) return;
    vialSyncResizeTargets();
    var isGl = v.classList.contains('zp-vial-gl');
    var h = isGl ? VIAL_H : 46, w = isGl ? VIAL_W : 8;
    var x = null, y = null;
    var comp = document.querySelector('[data-testid="v4-composer"]');
    if (comp) {
      var r = comp.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) { x = r.right + 10; y = r.bottom - h; }
    }
    if (x == null) {
      var hud = document.getElementById('zprism-hud');
      if (hud) {
        var hr = hud.getBoundingClientRect();
        x = hr.left + 8; y = hr.top - h - 8;
      }
    }
    if (x == null) return;
    x = Math.round(Math.max(4, Math.min(x, window.innerWidth - w - 4)));
    y = Math.round(Math.max(4, Math.min(y, window.innerHeight - h - 4)));
    if (vialLastPos && vialLastPos.x === x && vialLastPos.y === y) return;
    vialLastPos = { x: x, y: y };
    v.style.left = x + 'px';
    v.style.top = y + 'px';
  }

  function vialRefreshOpenPop() {
    var pop = document.getElementById('zprism-vial-pop');
    if (pop && pop.style.display === 'block' && ctxData) {
      renderVialPop();
      placeVialPop();
    }
  }

  function placeVialPop() {
    var pop = document.getElementById('zprism-vial-pop');
    var v = document.getElementById('zprism-vial');
    if (!pop || !v || v.style.display === 'none') return;
    var vr = v.getBoundingClientRect();
    if (vr.width <= 0 && vr.height <= 0) return;
    pop.style.left = '0px';
    pop.style.top = '0px';
    var pw = pop.offsetWidth || 200, ph = pop.offsetHeight || 140;
    var x = vr.left - pw / 2 + vr.width / 2;
    x = Math.max(4, Math.min(x, window.innerWidth - pw - 4));
    var y = vr.top - ph - 10;
    if (y < 4) y = vr.bottom + 10;
    pop.style.left = x + 'px';
    pop.style.top = y + 'px';
  }

