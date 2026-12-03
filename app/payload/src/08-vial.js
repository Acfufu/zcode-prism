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
  /* GLSL const table consumed by vialFragSrc() (08b): values are pre-formatted
   * GLSL float literals so the mini geometry renders byte-identical to the old
   * inline shader. The popover's big stage (08b-vial-pop.js) passes its own
   * table shaped the same way. */
  var VIAL_GEO_MINI = {
    uw: '22.0', uh: '54.0', cx: '11.0', rOut: '10.0', rIn: '8.85',
    yMid: '27.0', hOut: '26.0', rcOut: '5.6', hIn: '24.8', rcIn: '4.7',
    chTop: '6.0', chBot: '48.0', persp: '1.05', nsc: '0.55', ssc: '2.1',
    thx: '6.2', nb: 6
  };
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
  var vialObsParent = null;
  var vialObsHud = null;
  var vialLastPos = null; // { x, y } — skip redundant style writes when unchanged

  function vialSyncResizeTargets() {
    if (!vialRo) return;
    var comp = document.querySelector('[data-testid="v4-composer"]');
    var parent = comp ? comp.parentElement : null;
    var hud = document.getElementById('zprism-hud');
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
  }

  function vialSchedulePlace() {
    if (zpStale() || (!ctxData && !speedData) || vialPlaceRaf) return;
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
  var VIAL_FRAG = vialFragSrc(VIAL_GEO_MINI);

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
    var fs = make(gl.FRAGMENT_SHADER, frag || VIAL_FRAG);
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
      ['zprism-vial', 'zprism-vial-pop', 'zprism-vial-dock', 'zprism-vial-style'].forEach(function (id) {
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
      VIAL_POP_CSS;
    document.documentElement.appendChild(style);
    v = document.createElement('div');
    v.id = 'zprism-vial';
    v.title = uiT('vialTitleInit');
    v.innerHTML = '<div class="zp-vfill"></div>';
    var pop = document.createElement('div');
    pop.id = 'zprism-vial-pop';
    document.documentElement.appendChild(v);
    document.documentElement.appendChild(pop);
    buildVialPopSkeleton(pop);
    v.addEventListener('click', function (e) {
      e.stopPropagation();
      var r = v.getBoundingClientRect();
      vialPoke(((e.clientX - r.left) / Math.max(1, r.width) * 2 - 1) * 0.9);
      var pop2 = document.getElementById('zprism-vial-pop');
      var show = pop2.style.display !== 'block';
      if (show) vialPopOpen(v);
      else vialPopClose();
    });
    /* optical engine (WebGL2); any failure → the CSS path stays */
    var p = vialPhys();
    if (vialGl) { vialDisposeGl(vialGl); vialGl = null; }
    vialGl = vialInitGl(v);
    if (vialGl) {
      v.appendChild(vialGl.canvas);
      v.classList.add('zp-vial-gl');
    }
    zpVialWake = function () { vialWake(); vialBigWake(); };
    if (!vialWired) {
      vialWired = true;
      zpAddListener(document, 'pointerdown', function (e) {
        var pop2 = document.getElementById('zprism-vial-pop');
        if (!pop2 || pop2.style.display !== 'block') return;
        var t = e.target;
        if (pop2.contains(t)) return;
        var vEl = document.getElementById('zprism-vial');
        if (vEl && vEl.contains(t)) return;
        var dockEl = document.getElementById('zprism-vial-dock');
        if (dockEl && dockEl.contains(t)) return;
        var panelEl = document.getElementById('zp-panel');
        if (panelEl && panelEl.style.display !== 'none' && panelEl.contains(t)) return;
        vialPopClose();
      }, true);
      zpAddListener(document, 'visibilitychange', function () {
        if (!document.hidden) { vialWake(); vialBigWake(); }
      });
      zpAddListener(window, 'resize', vialSchedulePlace);
      if (typeof ResizeObserver === 'function') {
        vialRo = zpAddObserver(new ResizeObserver(vialSchedulePlace));
      }
      zpAddDisposer(function () {
        if (vialPlaceRaf) { cancelAnimationFrame(vialPlaceRaf); vialPlaceRaf = 0; }
        if (VP && VP.raf) { cancelAnimationFrame(VP.raf); VP.raf = 0; }
        vialObsComp = null;
        vialObsParent = null;
        vialObsHud = null;
        vialRo = null;
      });
    }
    return v;
  }

  function renderVial() {
    if (!ctxData) return;
    var v = buildVial();
    v.style.display = vialDocked() ? 'none' : '';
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
    vialBigSyncTarget();
    placeVial();
    vialDockSync();
  }

  function placeVial() {
    if (zpStale()) return;
    /* the composer telemetry dock (08b) owns the slot right of the composer;
     * the vial stacks to its right, so the dock places first and reports the
     * width it occupied (0 when hidden) */
    var comp = document.querySelector('[data-testid="v4-composer"]');
    var compR = null;
    if (comp) {
      var cr = comp.getBoundingClientRect();
      if (cr.width > 0 && cr.height > 0) compR = cr;
    }
    var dockW = vialDockPlace(comp, compR);
    var v = document.getElementById('zprism-vial');
    if (!v || !ctxData) return;
    vialSyncResizeTargets();
    var isGl = v.classList.contains('zp-vial-gl');
    var h = isGl ? VIAL_H : 46, w = isGl ? VIAL_W : 8;
    var x = null, y = null;
    if (compR) {
      x = compR.right + 10 + dockW; y = compR.bottom - h;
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
