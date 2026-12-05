  /* ---- context vial engine (optical shader + shared helpers) -----------
   * Shared clean-room WebGL2 glass/water shader template, color thresholds,
   * resize coordination, and popover/dock host lifecycle.
   * v0.17 upstream-aligned: no external composer-side mini vial; the optical
   * water vial lives inside the popover's left stage (08b-vial-pop.js) and
   * is summoned from the in-toolbar telemetry pill (08c-vial-dock.js). */
  var ctxData = null;
  var ctxBreakData = null; // transcript chars-ratio breakdown (data plane)
  var speedData = null;
  var compactData = null; // compaction history + host threshold (data plane, v0.21)
  var resetData = null;
  var zpVialWake = null; // set by buildVial; theme hooks call it guarded
  var zpBeamRefresh = null; // set by beamBuild; theme & data hooks call it guarded
  var zpSetBeamMode = null; // set by beamBuild; HUD settings panel calls it
  var zpRimRefresh = null; // set by rimBuild; theme & customCss hooks call it guarded
  var zpSetRimMode = null; // set by rimBuild; HUD settings panel calls it
  var zpDraftCheckRestore = null; // set by draftBuild; session observer calls it
  var zpWorkSync = null; // set by workBuild; session observer calls it
  var vialWired = false;
  var vialPlaceRaf = 0;
  var vialRo = null;
  var vialObsComp = null;
  var vialObsParent = null;
  var vialObsHud = null;
  var vialObsPop = null;

  function vialSyncResizeTargets() {
    if (!vialRo) return;
    var comp = document.querySelector('[data-testid="v4-composer"]');
    var parent = comp ? comp.parentElement : null;
    var hud = document.getElementById('zprism-hud');
    var pop = document.getElementById('zprism-vial-pop');
    if (vialObsComp !== comp) {
      if (vialObsComp) { try { vialRo.unobserve(vialObsComp); } catch (e) {} }
      if (comp) { try { vialRo.observe(comp); } catch (e) {} }
      vialObsComp = comp;
    }
    if (vialObsParent !== parent) {
      if (vialObsParent) { try { vialRo.unobserve(vialObsParent); } catch (e) {} }
      if (parent) { try { vialRo.observe(parent); } catch (e) {} }
      vialObsParent = parent;
    }
    if (vialObsHud !== hud) {
      if (vialObsHud) { try { vialRo.unobserve(vialObsHud); } catch (e) {} }
      if (hud) { try { vialRo.observe(hud); } catch (e) {} }
      vialObsHud = hud;
    }
    if (vialObsPop !== pop) {
      if (vialObsPop) { try { vialRo.unobserve(vialObsPop); } catch (e) {} }
      if (pop) { try { vialRo.observe(pop); } catch (e) {} }
      vialObsPop = pop;
    }
  }

  function vialSchedulePlace() {
    if (zpStale() || vialPlaceRaf) return;
    if (!ctxData && !speedData) {
      var pop = document.getElementById('zprism-vial-pop');
      if (!pop || pop.style.display !== 'block') return;
    }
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

  /* shallow-water wave sampler (shared with 08b-vial-pop.js) -------------- */
  function vialWaveAt(p, u) {
    var t = Math.max(0, Math.min(1, (u + 1) * 0.5)) * (p.N - 1);
    var i = Math.max(0, Math.min(p.N - 2, Math.floor(t)));
    var f = t - i;
    return p.h[i] * (1 - f) + p.h[i + 1] * f;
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
  /* v0.17 tier-C: the shader source is now a template (VIAL_FRAG_SRC) that
   * vialFragSrc(geoTable) instantiates, so the popover's big stage (08b)
   * reuses the same clean-room GLSL with its own geometry constants. The mini
   * table renders byte-identical to the previous inline string. */
  var VIAL_FRAG_SRC = [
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
  function vialFragSrc(g) {
    return VIAL_FRAG_SRC
      .replace('uniform vec4 u_bub[6];', 'uniform vec4 u_bub[' + g.nb + '];')
      .replace('const float CX = 11.0;', 'const float CX = ' + g.cx + ';')
      .replace('const float R_OUT = 10.0;', 'const float R_OUT = ' + g.rOut + ';')
      .replace('const float R_IN = 8.85;', 'const float R_IN = ' + g.rIn + ';')
      .replace('const float YMID = 27.0;', 'const float YMID = ' + g.yMid + ';')
      .replace('const float H_OUT = 26.0;', 'const float H_OUT = ' + g.hOut + ';')
      .replace('const float RC_OUT = 5.6;', 'const float RC_OUT = ' + g.rcOut + ';')
      .replace('const float H_IN = 24.8;', 'const float H_IN = ' + g.hIn + ';')
      .replace('const float RC_IN = 4.7;', 'const float RC_IN = ' + g.rcIn + ';')
      .replace('const float CH_TOP = 6.0;', 'const float CH_TOP = ' + g.chTop + ';')
      .replace('const float CH_BOT = 48.0;', 'const float CH_BOT = ' + g.chBot + ';')
      .replace('vec2 px = vec2(v_uv.x * 22.0, (1.0 - v_uv.y) * 54.0);',
        'vec2 px = vec2(v_uv.x * ' + g.uw + ', (1.0 - v_uv.y) * ' + g.uh + ');')
      .replace('float persp = 1.05 * nz;', 'float persp = ' + g.persp + ' * nz;')
      .replace('vnoise(vec2(dx * 0.55, px.y * 0.55 + u_time * 3.0))',
        'vnoise(vec2(dx * ' + g.nsc + ', px.y * ' + g.nsc + ' + u_time * 3.0))')
      .replace('hash12(floor(vec2(dx * 2.1, px.y * 2.1 - u_time * 4.0)))',
        'hash12(floor(vec2(dx * ' + g.ssc + ', px.y * ' + g.ssc + ' - u_time * 4.0)))')
      .replace('for (int i = 0; i < 6; i++) {', 'for (int i = 0; i < ' + g.nb + '; i++) {')
      .replace('if (px.y > 4.0 && px.y < 50.0) {',
        'if (px.y > ' + (g.thA || '4.0') + ' && px.y < ' + (g.thB || '50.0') + ') {')
      .replace('smoothstep(4.0, 9.0, px.y) * (1.0 - smoothstep(45.0, 50.0, px.y))',
        g.thWin || 'smoothstep(4.0, 9.0, px.y) * (1.0 - smoothstep(45.0, 50.0, px.y))')
      .replace('abs(dx + 6.2)', 'abs(dx + ' + g.thx + ')');
  }
  function vialCompile(gl, frag) {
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
    var fs = make(gl.FRAGMENT_SHADER, frag);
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
  function vialGlSetup(gl, frag) {
    var prog = vialCompile(gl, frag);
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
  function buildVial() {
    var pop = document.getElementById('zprism-vial-pop');
    var style = document.getElementById('zprism-vial-style');
    if (pop && style) return pop;
    ['zprism-vial', 'zprism-vial-pop', 'zprism-vial-dock', 'zprism-vial-style'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.remove();
    });
    vialDockLastPos = null;
    style = document.createElement('style');
    style.id = 'zprism-vial-style';
    style.textContent = VIAL_POP_CSS;
    document.documentElement.appendChild(style);
    pop = document.createElement('div');
    pop.id = 'zprism-vial-pop';
    document.documentElement.appendChild(pop);
    buildVialPopSkeleton(pop);
    vialDockBuild();
    zpVialWake = function () { vialBigWake(); };
    if (!vialWired) {
      vialWired = true;
      zpAddListener(document, 'pointerdown', function (e) {
        var pop2 = document.getElementById('zprism-vial-pop');
        if (!pop2 || pop2.style.display !== 'block') return;
        var t = e.target;
        if (pop2.contains(t)) return;
        var dockEl = document.getElementById('zprism-vial-dock');
        if (dockEl && dockEl.contains(t)) return;
        var subCardEl = document.getElementById('zprism-subagent-card');
        if (subCardEl && subCardEl.contains(t)) return;
        /* stacked compact floaters (v0.21.2): confirm card + panel ride ON
         * the open pop — tapping them must not kill the pop beneath */
        var csub = document.getElementById('zprism-compact-submit');
        if (csub && csub.contains(t)) return;
        var cpan = document.getElementById('zprism-compact-card');
        if (cpan && cpan.contains(t)) return;
        var caEl = document.getElementById('zprism-ctx-audit-card');
        if (caEl && caEl.contains(t)) return;
        vialPopClose();
      }, true);
      zpAddListener(document, 'visibilitychange', function () {
        if (!document.hidden) vialBigWake();
      });
      zpAddListener(window, 'resize', vialSchedulePlace);
      if (typeof ResizeObserver === 'function') {
        vialRo = zpAddObserver(new ResizeObserver(vialSchedulePlace));
      }
      zpAddDisposer(function () {
        if (vialPlaceRaf) { cancelAnimationFrame(vialPlaceRaf); vialPlaceRaf = 0; }
        vialObsComp = null;
        vialObsParent = null;
        vialObsHud = null;
        vialObsPop = null;
        vialRo = null;
      });
    }
    vialSyncResizeTargets();
    return pop;
  }

  function vialSyncStackedCards() {
    var cc = document.getElementById('zprism-compact-card');
    if (cc && cc.classList.contains('open') && typeof cmpPanelPlace === 'function') cmpPanelPlace();
    var cs = document.getElementById('zprism-compact-submit');
    if (cs && cs.classList.contains('open') && typeof cmpStackPlace === 'function') cmpStackPlace(cs);
    var ca = document.getElementById('zprism-ctx-audit-card');
    if (ca && ca.classList.contains('open') && typeof ctxAuditCardPlace === 'function') ctxAuditCardPlace(ca);
    var sc = document.getElementById('zprism-subagent-card');
    if (sc && sc.classList.contains('open') && typeof subCardPlace === 'function') {
      var st = document.getElementById('zp-v-subtrigger');
      if (st) subCardPlace(st);
    }
    var bq = document.getElementById('zprism-bgquota-card');
    if (bq && bq.classList.contains('open') && typeof bgqCardPlace === 'function') {
      var bt = document.getElementById('zp-bgq-trigger');
      if (bt) bgqCardPlace(bt);
    }
    if (typeof zpPlaceFloatPanel === 'function') zpPlaceFloatPanel();
  }

  /* Anchor popover above its trigger (falling back below only when below fits
   * or holds more space) and cap max-height to the chosen side's clearance so
   * expanding sections grow upward instead of sliding over the pill or off-screen. */
  function vialLayoutPop(pop, anchor) {
    if (!pop || pop.style.display !== 'block') return;
    var prevScroll = pop.scrollTop || 0;
    pop.style.maxHeight = '';
    var pw = pop.offsetWidth || (vialCardMode() === 'bar' ? 344 : 476);
    var ph = pop.offsetHeight || 310;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var gap = 14, pad = 8;
    var left, top, capped = false;
    if (anchor) {
      var r = anchor.getBoundingClientRect();
      var center = anchor.id === 'zp-vd-ring' || anchor.id === 'zprism-vial-dock';
      left = center ? (r.left + r.width / 2 - pw * 0.5) : (r.right - pw);
      var availAbove = Math.floor(r.top - gap - pad);
      var availBelow = Math.floor(vh - r.bottom - gap - pad);
      if (ph <= availAbove) {
        top = r.top - ph - gap;
      } else if (ph <= availBelow) {
        top = r.bottom + gap;
      } else if (availAbove >= availBelow && availAbove >= 160) {
        pop.style.maxHeight = availAbove + 'px';
        capped = true;
        ph = pop.offsetHeight || availAbove;
        top = r.top - ph - gap;
      } else if (availBelow > availAbove && availBelow >= 160) {
        pop.style.maxHeight = availBelow + 'px';
        capped = true;
        ph = pop.offsetHeight || availBelow;
        top = r.bottom + gap;
      } else {
        var capH = Math.max(120, vh - pad * 2);
        if (ph > capH) {
          pop.style.maxHeight = capH + 'px';
          capped = true;
          ph = pop.offsetHeight || capH;
        }
        top = Math.max(pad, Math.min(r.top - ph - gap, vh - ph - pad));
      }
    } else {
      var capNoAnchor = Math.max(160, vh - pad * 2);
      if (ph > capNoAnchor) {
        pop.style.maxHeight = capNoAnchor + 'px';
        capped = true;
        ph = pop.offsetHeight || capNoAnchor;
      }
      left = vw - pw - 16;
      top = vh - ph - 80;
    }
    pop.scrollTop = capped ? prevScroll : 0;
    left = Math.round(Math.max(pad, Math.min(left, vw - pw - pad)));
    top = Math.round(Math.max(pad, Math.min(top, vh - ph - pad)));
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    vialSyncStackedCards();
  }

  function renderVial() {
    if (!ctxData) return;
    var pop = buildVial();
    vialBigSyncTarget();
    if (pop && pop.style.display === 'block') {
      renderVialPop();
      placeVialPop();
    }
    vialDockSync();
  }

  function placeVial() {
    if (zpStale()) return;
    vialSyncResizeTargets();
    var comp = document.querySelector('[data-testid="v4-composer"]');
    var compR = null;
    if (comp) {
      var cr = comp.getBoundingClientRect();
      if (cr.width > 0 && cr.height > 0) compR = cr;
    }
    vialDockPlace(comp, compR);
    var pop = document.getElementById('zprism-vial-pop');
    if (pop && pop.style.display === 'block') placeVialPop();
  }
