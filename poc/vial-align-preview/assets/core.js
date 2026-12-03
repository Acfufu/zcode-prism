/* core.js — vial-align-preview 共享引擎(原型专用,不属于 app/ 交付物)。
 *
 * 内容:
 *   1. WebGL2 光学试管引擎:在 app/payload/src/08-vial.js 的净室机制基础上
 *      参数化几何(同一份 GLSL 模板注入两组常量 → 22×54 迷你管 + 46×176 大管),
 *      16 节点浅水物理 + 气泡池 + settle 停帧纪律与生产一致。
 *   2. 双栏弹卡(原版截图对齐):左栏大试管+刻度尺,右栏上下文分段条 +
 *      遥测 + 模型 + 配额/趋势双页签。
 *   3. 档位差异全部由 body[data-tier] 驱动:A=外置试管入口;B=+输入台遥测簇
 *      (速率·缓存·环形%);C=B+HUD 模拟件与弹卡 ⚙ 设置面板。
 *   4. 数据为零后端模拟:SCENES 场景表 + 2s 速率抖动 + 1s 倒计时。
 *
 * 注意:本文件只服务原型预览;生产实现必须遵守 app/payload/AGENTS.md
 * (document-start 纯声明、代际回收、卸载对称门禁、色值棘轮)。
 * 原型页内 Escape 仅关本页弹层,生产严禁向宿主派发合成 Escape。 */
(function () {
  'use strict';

  var TIER = (document.body.getAttribute('data-tier') || 'a').toLowerCase();
  var QS = new URLSearchParams(location.search);

  /* ================= 主题 / 品牌 ================= */

  var BRANDS = {
    ice: { rgb: [0.302, 0.612, 1.0] },
    teal: { rgb: [0.176, 0.831, 0.749] },
    violet: { rgb: [0.545, 0.361, 0.965] }
  };
  var TINT_WARN = [0.96, 0.65, 0.14];
  var TINT_BAD = [0.937, 0.267, 0.267];

  var STATE = {
    theme: QS.get('theme') === 'light' ? 'light' : 'dark',
    brand: BRANDS[QS.get('brand')] ? QS.get('brand') : 'ice',
    scene: QS.get('scene') || 's47',
    cacheHi: QS.get('cache') !== 'low',
    spike: QS.get('speed') === 'spike',
    quotaHot: QS.get('quota') === 'hot',
    quotaMode: 'used', // used | remaining
    vialVisible: true,
    hudPebble: QS.get('hud') === 'pebble'
  };
  if (!SCENES()[STATE.scene]) STATE.scene = 's47';

  function SCENES() {
    return {
      empty: { label: '空会话', empty: true },
      compacted: { label: '刚压缩', empty: true, compacted: true },
      s47: { tokens: 242400, input: 232000, output: 10400 },
      s65: { tokens: 334000, input: 315000, output: 19000 },
      s83: { tokens: 426000, input: 400000, output: 26000 },
      s95: { tokens: 487000, input: 452000, output: 35000 }
    };
  }
  var CAPACITY = 512000;
  var CACHE_WRITE = 8000;

  function applyStateToDom() {
    document.documentElement.setAttribute('data-pv-theme', STATE.theme);
    document.documentElement.setAttribute('data-pv-brand', STATE.brand);
  }

  /* ================= 数据模型(模拟) ================= */

  var DATA = null;
  var T0 = Date.now();

  function buildData() {
    var sc = SCENES()[STATE.scene];
    var hit = STATE.cacheHi ? 0.96 : 0.42;
    var series = STATE.spike
      ? [120, 132, 178, 191, 168, 140, 152, 158, 163, 149, 156, 150.4]
      : [138, 145, 152, 148, 156, 151, 158, 149, 153, 147, 155, 150.4];
    var q = STATE.quotaHot
      ? { fh: 0.93, fhReset: 18 * 60000, wk: 0.87, wkReset: (3 * 24 + 1) * 3600e3, mcp: 0.96, mcpReset: 42 * 60000, c5: 1, c5Exp: 18 * 60000, cw: 0, cwExp: 0 }
      : { fh: 0.45, fhReset: (2 * 60 + 41) * 60000, wk: 0.34, wkReset: (5 * 24 + 2) * 3600e3, mcp: 0.58, mcpReset: (11 * 60 + 12) * 60000, c5: 2, c5Exp: (1 * 60 + 12) * 60000, cw: 1, cwExp: (3 * 24 + 4) * 3600e3 };
    var now = Date.now();
    var empty = Boolean(sc.empty);
    var input = sc.input || 0;
    var output = sc.output || 0;
    var cacheRead = empty ? 0 : Math.round((input - CACHE_WRITE) * hit);
    return {
      scene: STATE.scene,
      empty: empty,
      compacted: Boolean(sc.compacted),
      capacity: CAPACITY,
      tokens: sc.tokens || 0,
      input: input,
      output: output,
      cacheRead: cacheRead,
      fresh: Math.max(0, input - cacheRead),
      hit: hit,
      model: 'GLM-5.3-Flash',
      effort: '思考 · 最高',
      ttftMs: 5810,
      tps: series[series.length - 1],
      tpsBase: series[series.length - 1],
      series: series,
      subagentTokens: 48600,
      quota: {
        fiveHour: { used: q.fh, resetAt: now + q.fhReset },
        weekly: { used: q.wk, resetAt: now + q.wkReset },
        mcp: { used: q.mcp, resetAt: now + q.mcpReset },
        card5h: { count: q.c5, expireAt: q.c5 ? now + q.c5Exp : 0 },
        cardWeek: { count: q.cw, expireAt: q.cw ? now + q.cwExp : 0 }
      }
    };
  }

  function ctxPct(d) {
    return d && d.capacity > 0 ? Math.min(100, (d.tokens / d.capacity) * 100) : 0;
  }
  function ctxColor(p) {
    return p > 80 ? 'var(--pv-bad)' : p > 50 ? 'var(--pv-warn)' : '';
  }
  function ctxTint(p) {
    return p > 80 ? TINT_BAD : p > 50 ? TINT_WARN : BRANDS[STATE.brand].rgb;
  }

  /* ================= 格式化 ================= */

  function fmtK(n) {
    if (n == null || isNaN(n)) return '–';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e4) return Math.round(n / 1e3) + 'K';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(Math.round(n));
  }
  function fmtK1(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'm';
    if (n >= 1e5) return Math.round(n / 1e3) + 'k';
    return (n / 1e3).toFixed(1) + 'k';
  }
  function fmtTick(n) {
    return n >= 1e6 ? Math.round(n / 1e5) / 10 + 'm' : Math.round(n / 1e3) + 'k';
  }
  function fmtTps(n) {
    return n == null || !isFinite(n) ? null : Number(n).toFixed(1) + ' tok/s';
  }
  function fmtMs(ms) {
    if (ms == null || !isFinite(ms)) return null;
    return ms >= 1000 ? (ms / 1000).toFixed(2) + 's' : Math.round(ms) + 'ms';
  }
  function pad2(x) { return x < 10 ? '0' + x : String(x); }
  function fmtDur(ms) {
    if (ms == null || ms <= 0) return '<1m';
    var s = Math.round(ms / 1000);
    var d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    if (d > 0) return d + 'd' + h + 'h';
    if (h > 0) return h + 'h' + pad2(m) + 'm';
    if (m > 0) return m + 'm';
    return s + 's';
  }
  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  /* ================= WebGL2 光学试管 ================= */

  var VIAL_VERT = [
    '#version 300 es',
    'in vec2 a_pos;',
    'out vec2 v_uv;',
    'void main() {',
    '  v_uv = a_pos * 0.5 + 0.5;',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}'
  ].join('\n');

  /* 几何注模板:同一份着色器,两组常量分别刻画迷你管与大管。 */
  function vialFragSrc(g) {
    function f(x) { return Number(x).toFixed(2); }
    return [
      '#version 300 es',
      'precision highp float;',
      'in vec2 v_uv;',
      'out vec4 outColor;',
      'uniform float u_time;',
      'uniform float u_dark;',
      'uniform float u_fill;',
      'uniform float u_crit;',
      'uniform vec3 u_tint;',
      'uniform float u_wave[16];',
      'uniform vec4 u_bub[' + g.bubMax + '];',
      'const float UW = ' + f(g.UW) + ';',
      'const float UH = ' + f(g.UH) + ';',
      'const float CX = ' + f(g.CX) + ';',
      'const float R_OUT = ' + f(g.R_OUT) + ';',
      'const float R_IN = ' + f(g.R_IN) + ';',
      'const float YMID = ' + f(g.YMID) + ';',
      'const float H_OUT = ' + f(g.H_OUT) + ';',
      'const float RC_OUT = ' + f(g.RC_OUT) + ';',
      'const float H_IN = ' + f(g.H_IN) + ';',
      'const float RC_IN = ' + f(g.RC_IN) + ';',
      'const float CH_TOP = ' + f(g.CH_TOP) + ';',
      'const float CH_BOT = ' + f(g.CH_BOT) + ';',
      'const float PERSP = ' + f(g.PERSP) + ';',
      'const float NSC = ' + f(g.noiseScale) + ';',
      'const float SSC = ' + f(g.speckScale) + ';',
      'const float THX = ' + f(g.threadX) + ';',
      'const int NB = ' + g.bubMax + ';',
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
      '  if (y < cyT) { float dd = cyT - y; return rSide - rc + sqrt(max(0.0, rc * rc - dd * dd)); }',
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
      '  vec2 fr = fract(p);',
      '  vec2 u = fr * fr * (3.0 - 2.0 * fr);',
      '  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),',
      '             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);',
      '}',
      'void main() {',
      '  vec2 px = vec2(v_uv.x * UW, (1.0 - v_uv.y) * UH);',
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
      '  float persp = PERSP * nz;',
      '  float surfB = surfC - persp;',
      '  float surfF = surfC + persp;',
      '  vec3 col = vec3(0.0);',
      '  float alpha = 0.0;',
      /* 玻璃空气背衬:边缘偏置透镜 */
      '  float lens = pow(abs(uOut), 2.6);',
      '  vec3 airCol = u_dark > 0.5 ? vec3(0.60, 0.72, 0.78) : vec3(0.85, 0.90, 0.93);',
      '  layerOver(col, alpha, airCol, (u_dark > 0.5 ? 0.10 : 0.22) * (0.30 + 0.70 * lens) * bodyAA);',
      /* 液体主体:品牌渐变 + 流动噪声 + 临界增亮 */
      '  if (inBore && px.y >= surfB - 0.5) {',
      '    float depth = max(0.0, px.y - surfC);',
      '    vec3 body = mix(u_tint * 0.52, u_tint, 0.30 + 0.70 * nz) * (0.62 + 0.38 * nz);',
      '    float flow = vnoise(vec2(dx * NSC, px.y * NSC + u_time * 3.0));',
      '    body *= 0.90 + 0.20 * flow * nz;',
      '    body += mix(u_tint, vec3(1.0), 0.42) * exp(-depth / 9.0) * (0.35 + 0.65 * nz) * 0.14;',
      '    if (u_crit > 0.5) body *= 1.10;',
      '    body = mix(body, u_tint * 0.42, smoothstep(3.0, 0.5, dIn) * 0.30);',
      '    float botScatter = exp(-dx * dx / 180.0 - (px.y - (UH - 14.0)) * (px.y - (UH - 14.0)) / 40.0);',
      '    body += mix(u_tint, vec3(1.0), 0.35) * botScatter * 0.14;',
      '    layerOver(col, alpha, clamp(body, vec3(0.0), vec3(1.0)), boreMask * 0.94);',
      '  }',
      /* 闪点(物理休眠时冻结 — 与生产一致) */
      '  if (inBore && px.y > surfC + 1.5) {',
      '    float rnd = hash12(floor(vec2(dx * SSC, px.y * SSC - u_time * 4.0)));',
      '    float tw = 0.5 + 0.5 * sin(u_time * 1.7 + rnd * 40.0);',
      '    layerOver(col, alpha, mix(vec3(1.0), u_tint, 0.25), step(0.965, rnd) * tw * nz * boreMask * 0.5);',
      '  }',
      /* 气泡 */
      '  for (int i = 0; i < NB; i++) {',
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
      /* 液面椭圆盘 + 弯月面刃 + 投影 */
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
      '    float dU = abs(px.y - (surfF + 1.4));',
      '    layerOver(col, alpha, u_tint * 0.45, (1.0 - smoothstep(0.20, 0.90, dU)) * boreMask * 0.4);',
      '  }',
      /* 玻璃竖向高光丝 */
      '  if (px.y > UH * 0.08 && px.y < UH * 0.92) {',
      '    bool sub = px.y >= surfC;',
      '    float th = (1.0 - smoothstep(0.20, 0.85, abs(dx + THX)))',
      '      * smoothstep(UH * 0.08, UH * 0.17, px.y) * (1.0 - smoothstep(UH * 0.83, UH * 0.92, px.y))',
      '      * smoothstep(0.60, 1.60, dOut);',
      '    vec3 thCol = sub ? vec3(0.97, 0.99, 1.0) : (u_dark > 0.5 ? vec3(0.72, 0.84, 0.90) : vec3(0.45, 0.62, 0.68));',
      '    layerOver(col, alpha, thCol, th * (sub ? 0.42 : 0.26));',
      '  }',
      /* 外壁轮廓 */
      '  float rim = smoothstep(1.50, 0.85, dOut) * smoothstep(-0.35, 0.35, dOut);',
      '  vec3 rimL = u_dark > 0.5 ? vec3(0.58, 0.72, 0.80) : vec3(0.20, 0.30, 0.34);',
      '  vec3 rimR = u_dark > 0.5 ? vec3(0.16, 0.24, 0.30) : vec3(0.28, 0.38, 0.42);',
      '  layerOver(col, alpha, mix(rimL, rimR, smoothstep(-0.60, 0.70, uOut)), rim * 0.85);',
      /* 8-bit 去带抖动 */
      '  float dith = (hash12(gl_FragCoord.xy + fract(u_time * 7.0) * 31.0) - 0.5) / 255.0;',
      '  outColor = vec4(clamp(col + vec3(dith), 0.0, 1.0), clamp(alpha + dith * step(0.01, alpha), 0.0, 1.0));',
      '}'
    ].join('\n');
  }

  /* 两组几何:迷你管沿用生产 08-vial.js 的常量;大管按原版截图比例重推。 */
  var GEO_MINI = {
    UW: 22, UH: 54, CX: 11, R_OUT: 10, R_IN: 8.85, YMID: 27,
    H_OUT: 26, RC_OUT: 5.6, H_IN: 24.8, RC_IN: 4.7,
    CH_TOP: 6, CH_BOT: 48, PERSP: 1.6,
    noiseScale: 0.55, speckScale: 2.1, threadX: 6.2,
    bubMax: 6, waveMax: 2.4, bubR: [0.55, 1.4], bubVy: [10, 19],
    fillRate: 9, energyFloor: 0.12
  };
  var GEO_BIG = {
    UW: 46, UH: 176, CX: 23, R_OUT: 21, R_IN: 18.6, YMID: 88,
    H_OUT: 86, RC_OUT: 14, H_IN: 83.4, RC_IN: 12.4,
    CH_TOP: 18, CH_BOT: 158, PERSP: 5.6,
    noiseScale: 0.42, speckScale: 1.55, threadX: 12,
    bubMax: 14, waveMax: 3.4, bubR: [0.9, 2.4], bubVy: [13, 26],
    fillRate: 16, energyFloor: 0.18
  };

  var VIALS = []; // 全部活试管实例(主题/数据推送广播)

  function mountVial(container, geo, opts) {
    var canvas = document.createElement('canvas');
    var fb = el('div'); // 无 GL 时的 CSS 回退
    fb.style.cssText = 'position:absolute;left:0;right:0;top:0;bottom:0;border-radius:6px;' +
      'background:var(--pv-track);overflow:hidden;display:none';
    var fbFill = el('div');
    fbFill.style.cssText = 'position:absolute;left:0;right:0;bottom:0;height:0%;background:var(--pv-brand)';
    fb.appendChild(fbFill);
    container.appendChild(fb);
    container.appendChild(canvas);
    container.style.position = 'relative';

    var gl = null, st = null;
    try { gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false }); } catch (e) { gl = null; }
    if (!gl && window.console) console.warn('[pv] webgl2 unavailable — CSS fallback for', opts.name || '(vial)');
    if (gl) {
      try { st = setupGl(gl); } catch (e) {
        if (window.console) console.warn('[pv] vial shader failed:', e && e.message);
        st = null;
      }
    }
    if (!st) { canvas.style.display = 'none'; fb.style.display = 'block'; }

    function setupGl(g) {
      function make(type, src) {
        var sh = g.createShader(type);
        g.shaderSource(sh, src);
        g.compileShader(sh);
        if (!g.getShaderParameter(sh, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(sh) || 'shader error');
        return sh;
      }
      var vs = make(g.VERTEX_SHADER, VIAL_VERT);
      var fs = make(g.FRAGMENT_SHADER, vialFragSrc(geo));
      var prog = g.createProgram();
      g.attachShader(prog, vs);
      g.attachShader(prog, fs);
      g.linkProgram(prog);
      g.deleteShader(vs);
      g.deleteShader(fs);
      if (!g.getProgramParameter(prog, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(prog) || 'link error');
      var u = {
        time: g.getUniformLocation(prog, 'u_time'),
        dark: g.getUniformLocation(prog, 'u_dark'),
        fill: g.getUniformLocation(prog, 'u_fill'),
        crit: g.getUniformLocation(prog, 'u_crit'),
        tint: g.getUniformLocation(prog, 'u_tint'),
        wave: g.getUniformLocation(prog, 'u_wave[0]'),
        bub: g.getUniformLocation(prog, 'u_bub[0]')
      };
      var buf = g.createBuffer();
      g.bindBuffer(g.ARRAY_BUFFER, buf);
      g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
      var loc = g.getAttribLocation(prog, 'a_pos');
      g.enableVertexAttribArray(loc);
      g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
      return { gl: g, prog: prog, buf: buf, u: u };
    }

    var p = {
      h: new Float32Array(16), v: new Float32Array(16),
      fill: 0.06, target: 0.06,
      tint: BRANDS[STATE.brand].rgb.slice(),
      dark: STATE.theme === 'dark',
      crit: 0,
      bub: [], bubArr: new Float32Array(geo.bubMax * 4),
      still: 0, settled: true, dirty: true,
      clock: 0, raf: 0, last: 0,
      visible: true, reduceMotion: false
    };
    try {
      var mm = window.matchMedia('(prefers-reduced-motion: reduce)');
      p.reduceMotion = mm.matches;
    } catch (e) { /* 原型忽略 */ }

    function waveAt(u) {
      var t = Math.max(0, Math.min(1, (u + 1) * 0.5)) * 15;
      var i = Math.max(0, Math.min(14, Math.floor(t)));
      var fr = t - i;
      return p.h[i] * (1 - fr) + p.h[i + 1] * fr;
    }
    function surfaceY(dx) {
      return geo.CH_BOT - p.fill * (geo.CH_BOT - geo.CH_TOP) + waveAt(dx / geo.R_IN);
    }
    function spawnBub(xOff) {
      if (p.bub.length >= geo.bubMax) return;
      var r = geo.bubR[0] + Math.random() * (geo.bubR[1] - geo.bubR[0]);
      var bore = Math.max(0.5, geo.R_IN - r - 1.4);
      p.bub.push({
        x: xOff == null ? (Math.random() * 2 - 1) * bore : Math.max(-bore, Math.min(bore, xOff)),
        y: geo.CH_BOT - 1.5,
        r: r, a: 0.9,
        vy: geo.bubVy[0] + Math.random() * (geo.bubVy[1] - geo.bubVy[0]),
        ph: Math.random() * 6.283
      });
    }
    function step(dt) {
      p.clock += dt;
      var i, h = p.h, v = p.v;
      for (var pass = 0; pass < 2; pass++) {
        for (i = 0; i < 16; i++) {
          v[i] += ((h[(i + 15) % 16] + h[(i + 1) % 16]) * 0.5 - h[i]) * 42.0 * dt;
        }
      }
      var energy = 0;
      for (i = 0; i < 16; i++) {
        v[i] -= h[i] * 3.0 * dt;
        v[i] *= Math.max(0, 1 - 3.6 * dt);
        h[i] += v[i] * dt;
        if (h[i] > geo.waveMax) h[i] = geo.waveMax; else if (h[i] < -geo.waveMax) h[i] = -geo.waveMax;
        energy += Math.abs(h[i]) + Math.abs(v[i]) * 0.35;
      }
      var df = p.target - p.fill;
      p.fill += df * Math.min(1, 5.5 * dt);
      if (df > 0.0004 && Math.random() < dt * geo.fillRate) spawnBub(null);
      for (i = p.bub.length - 1; i >= 0; i--) {
        var b = p.bub[i];
        b.ph += dt * 5.0;
        b.y -= b.vy * dt;
        b.x += Math.sin(b.ph) * 1.6 * dt;
        if (b.y < surfaceY(b.x) + 1.2) p.bub.splice(i, 1);
      }
      if (Math.abs(p.target - p.fill) < 0.0015 && energy < geo.energyFloor && p.bub.length === 0) {
        p.still += dt;
        if (p.still > 0.45) { p.fill = p.target; p.settled = true; }
      } else {
        p.still = 0;
      }
    }
    function render() {
      if (!st) return;
      var g = st.gl, u = st.u;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var w = Math.round(geo.UW * dpr), hh = Math.round(geo.UH * dpr);
      if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; }
      g.viewport(0, 0, w, hh);
      g.clearColor(0, 0, 0, 0);
      g.clear(g.COLOR_BUFFER_BIT);
      g.useProgram(st.prog);
      var bub = p.bubArr;
      for (var i = 0; i < geo.bubMax; i++) {
        var b = p.bub[i];
        bub[i * 4] = b ? b.x : 0;
        bub[i * 4 + 1] = b ? b.y : 0;
        bub[i * 4 + 2] = b ? b.r : 0;
        bub[i * 4 + 3] = b ? b.a : 0;
      }
      g.uniform1f(u.time, p.clock);
      g.uniform1f(u.dark, p.dark ? 1 : 0);
      g.uniform1f(u.fill, p.fill);
      g.uniform1f(u.crit, p.crit);
      g.uniform3fv(u.tint, p.tint);
      g.uniform1fv(u.wave, p.h);
      g.uniform4fv(u.bub, bub);
      g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      p.dirty = false;
    }
    function loop(ts) {
      if (!p.visible || document.hidden) { p.raf = 0; p.last = 0; return; }
      if (!p.last) p.last = ts;
      var dt = Math.max(0.001, Math.min(0.05, (ts - p.last) / 1000));
      p.last = ts;
      if (p.reduceMotion) {
        p.clock += dt;
        p.fill += (p.target - p.fill) * Math.min(1, dt * 30);
        p.settled = Math.abs(p.target - p.fill) < 0.002;
        if (p.settled) p.fill = p.target;
      } else {
        step(dt);
      }
      render();
      if (!st) { p.raf = 0; return; } // CSS 回退:画不动,停帧
      if (p.settled && !p.dirty) { p.raf = 0; return; }
      p.raf = requestAnimationFrame(loop);
    }
    function wake() {
      if (p.raf) return;
      if (document.hidden || !p.visible) { p.dirty = true; return; }
      p.last = 0;
      p.raf = requestAnimationFrame(loop);
    }

    var api = {
      geo: geo,
      setTarget: function (frac) {
        var t = Math.max(0.001, Math.min(1, frac));
        if (t !== p.target) { p.target = t; p.settled = false; p.still = 0; }
        if (p.reduceMotion) p.fill = t;
        fbFill.style.height = Math.round(t * 100) + '%';
        wake();
      },
      poke: function (u) {
        if (p.reduceMotion) return;
        u = Math.max(-0.9, Math.min(0.9, Number(u) || 0));
        for (var i = 0; i < 16; i++) {
          var un = -1 + (2 * i) / 15;
          var g2 = Math.exp(-((un - u) * (un - u)) / 0.1);
          p.v[i] += 11.0 * g2 * (0.75 + Math.random() * 0.5);
        }
        spawnBub(u * geo.R_IN * 0.5);
        if (Math.random() < 0.5) spawnBub(u * geo.R_IN * 0.5 + (Math.random() - 0.5) * 4);
        p.settled = false; p.still = 0;
        wake();
      },
      setTint: function (rgb) { p.tint = rgb; wake(); },
      setDark: function (d) { p.dark = d; wake(); },
      setVisible: function (vis) {
        p.visible = vis;
        if (!vis && p.raf) { cancelAnimationFrame(p.raf); p.raf = 0; }
        if (vis) wake();
      },
      wake: wake
    };
    container._pvVial = api;
    VIALS.push(api);
    return api;
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) VIALS.forEach(function (v) { v.wake(); });
  });

  /* ================= 广播:数据 / 主题 → 全部试管 ================= */

  function pushVialState() {
    var pct = ctxPct(DATA);
    var dormant = DATA.empty;
    var frac = dormant ? 0.06 : Math.max(0.02, pct / 100);
    VIALS.forEach(function (v) {
      v.setTint(dormant ? BRANDS[STATE.brand].rgb : ctxTint(pct));
      v.setDark(STATE.theme === 'dark');
      v.setTarget(frac);
    });
    [miniVialEl, POP.refs ? POP.refs.stage : null].forEach(function (n) {
      if (n) n.classList.toggle('dormant', dormant);
    });
  }

  /* ================= 常驻迷你试管(实体试管) ================= */

  var miniVialEl = null;
  var miniVial = null;

  function mountMiniVial() {
    miniVialEl = el('div');
    miniVialEl.id = 'pv-vial';
    miniVialEl.title = 'PRISM 上下文 · 点击查看 breakdown(再点戳水)';
    document.body.appendChild(miniVialEl);
    miniVial = mountVial(miniVialEl, GEO_MINI, { name: 'mini' });
    miniVialEl.addEventListener('click', function (e) {
      var r = miniVialEl.getBoundingClientRect();
      miniVial.poke(((e.clientX - r.left) / Math.max(1, r.width) * 2 - 1) * 0.9);
      togglePop();
    });
    placeMiniVial();
    window.addEventListener('resize', placeMiniVial);
  }
  function placeMiniVial() {
    if (!miniVialEl) return;
    var comp = document.querySelector('.pv-composer');
    if (!comp) return;
    var r = comp.getBoundingClientRect();
    var x = Math.round(r.right + 10);
    var y = Math.round(r.bottom - 54);
    x = Math.max(4, Math.min(x, window.innerWidth - 26));
    y = Math.max(4, Math.min(y, window.innerHeight - 58));
    miniVialEl.style.left = x + 'px';
    miniVialEl.style.top = y + 'px';
  }

  /* ================= 弹卡 DOM ================= */

  var POP = { root: null, refs: {} };
  var bigVial = null;
  var popOpenFlag = false;
  var popTab = 'quota'; // quota | trend

  function buildTicks() {
    var box = POP.refs.ticks;
    box.innerHTML = '';
    var levels = [
      { l: 0.125, minor: true }, { l: 0.25, minor: false }, { l: 0.375, minor: true },
      { l: 0.5, minor: false }, { l: 0.625, minor: true }, { l: 0.75, minor: false },
      { l: 0.875, minor: true }
    ];
    levels.forEach(function (t) {
      var bottomPct = (GEO_BIG.CH_BOT - t.l * (GEO_BIG.CH_BOT - GEO_BIG.CH_TOP)) / GEO_BIG.UH * 100;
      var lab = t.minor ? '' : fmtTick(DATA.capacity * t.l);
      var n = el('div', 'pv-tick' + (t.minor ? ' minor' : ''));
      n.style.bottom = bottomPct + '%';
      n.setAttribute('data-level', t.l);
      n.innerHTML = '<i></i>' + (lab ? '<span>' + lab + '</span>' : '');
      box.appendChild(n);
    });
  }
  function updateTicks() {
    if (!POP.refs.ticks) return;
    var pct = ctxPct(DATA);
    var best = null, bestD = 1e9;
    POP.refs.ticks.querySelectorAll('.pv-tick').forEach(function (n) {
      var lv = parseFloat(n.getAttribute('data-level'));
      var d = Math.abs(pct / 100 - lv);
      n.classList.remove('hot');
      if (!n.classList.contains('minor') && d < bestD) { bestD = d; best = n; }
    });
    if (best && !DATA.empty && bestD < 0.13) best.classList.add('hot');
  }

  function buildPopover() {
    var root = el('div');
    root.id = 'pv-pop';
    root.innerHTML =
      '<div class="pv-col-l">' +
      '  <div class="pv-ctxrow"><span class="lab">CTX</span><span class="pct">–</span></div>' +
      '  <div class="pv-stagewrap"><div id="pv-popstage" title="戳一下水"></div><div class="pv-ticks"></div></div>' +
      '  <div class="pv-tpsrow">–</div>' +
      '</div>' +
      '<div class="pv-col-r">' +
      '  <div class="pv-hrow"><span class="title">上下文窗口</span>' +
      '    <span class="pv-tools">' +
      '      <button class="pv-pillbtn" id="pv-vialtoggle"><i></i><span>实体试管</span></button>' +
      (TIER === 'c' ? '<button class="pv-gearbtn" id="pv-gear" title="设置(HUD 珠子化时的入口)">⚙</button>' : '') +
      '    </span></div>' +
      '  <div class="pv-bigline">–</div>' +
      '  <div class="pv-subline">–</div>' +
      '  <div class="pv-cbar"><div class="mark80" title="80% 警戒线"></div></div>' +
      '  <div class="pv-telrow"><span class="tl">–</span><span class="tr">–</span></div>' +
      '  <div class="pv-div"></div>' +
      '  <div class="pv-mrow"><span class="lab">当前模型</span><span class="val">–</span></div>' +
      '  <div class="pv-div"></div>' +
      '  <div class="pv-qhead">' +
      '    <span class="pv-plan"><span id="pv-planname">BigModel</span><span class="pv-badge">–</span></span>' +
      '    <span class="pv-tabs"><button data-tab="quota">额度</button><button data-tab="trend">趋势</button></span>' +
      '  </div>' +
      '  <div class="pv-qlist"></div>' +
      '  <div class="pv-trend" style="display:none"></div>' +
      '</div>';
    document.body.appendChild(root);
    POP.root = root;
    var r = POP.refs;
    r.pct = root.querySelector('.pv-ctxrow .pct');
    r.stage = root.querySelector('#pv-popstage');
    r.ticks = root.querySelector('.pv-ticks');
    r.tps = root.querySelector('.pv-tpsrow');
    r.big = root.querySelector('.pv-bigline');
    r.sub = root.querySelector('.pv-subline');
    r.cbar = root.querySelector('.pv-cbar');
    r.telL = root.querySelector('.pv-telrow .tl');
    r.telR = root.querySelector('.pv-telrow .tr');
    r.model = root.querySelector('.pv-mrow .val');
    r.planName = root.querySelector('#pv-planname');
    r.badge = root.querySelector('.pv-badge');
    r.qlist = root.querySelector('.pv-qlist');
    r.trend = root.querySelector('.pv-trend');
    r.vialToggle = root.querySelector('#pv-vialtoggle');

    buildTicks();
    bigVial = mountVial(r.stage, GEO_BIG, { name: 'big' });
    r.stage.addEventListener('click', function (e) {
      var rc = r.stage.getBoundingClientRect();
      bigVial.poke(((e.clientX - rc.left) / Math.max(1, rc.width) * 2 - 1) * 0.9);
    });

    /* 分段条:cache / fresh / out 三个段 */
    ['cache', 'fresh', 'out'].forEach(function (k) {
      var s = el('div', 'seg ' + k);
      s.style.width = '0%';
      r.cbar.insertBefore(s, r.cbar.querySelector('.mark80'));
      s.addEventListener('mousemove', function (ev) { showCbarTip(ev, k); });
      s.addEventListener('mouseleave', hideCbarTip);
    });

    /* 页签 */
    root.querySelectorAll('.pv-tabs button').forEach(function (b) {
      b.addEventListener('click', function () { setPopTab(b.getAttribute('data-tab')); });
    });

    /* 实体试管开关 */
    r.vialToggle.addEventListener('click', function () {
      STATE.vialVisible = !STATE.vialVisible;
      applyVialVisibility();
    });

    if (TIER === 'c') {
      root.querySelector('#pv-gear').addEventListener('click', function (e) {
        e.stopPropagation();
        toggleSettings(root.querySelector('#pv-gear'));
      });
    }

    buildQuotaRows();
    buildTrendBox();
    /* 外点关闭(capture),与生产一致不用合成 Escape */
    document.addEventListener('pointerdown', function (e) {
      if (!popOpenFlag) return;
      var t = e.target;
      if (POP.root.contains(t)) return;
      if (miniVialEl && miniVialEl.contains(t)) return;
      var ring = document.getElementById('pv-ring');
      if (ring && ring.contains(t)) return;
      closePop();
    }, true);
    /* 原型页自有关闭键(生产严禁派发合成 Escape,这里是本页监听真实按键) */
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (SET.el && SET.el.classList.contains('open')) { closeSettings(); return; }
      if (popOpenFlag) closePop();
    });
    window.addEventListener('resize', function () { if (popOpenFlag) placePop(); });
  }

  function applyVialVisibility() {
    if (miniVialEl) miniVialEl.style.display = STATE.vialVisible ? '' : 'none';
    if (POP.refs.vialToggle) {
      POP.refs.vialToggle.classList.toggle('off', !STATE.vialVisible);
      POP.refs.vialToggle.querySelector('span').textContent = STATE.vialVisible ? '实体试管' : '已收纳';
    }
  }

  function setPopTab(tab) {
    popTab = tab;
    POP.root.querySelectorAll('.pv-tabs button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-tab') === tab);
    });
    POP.refs.qlist.style.display = tab === 'quota' ? '' : 'none';
    POP.refs.trend.style.display = tab === 'trend' ? '' : 'none';
    if (tab === 'trend') renderTrend();
    if (popOpenFlag) placePop(); // 页签高度不同,重定位
  }

  function togglePop() {
    if (popOpenFlag) closePop(); else openPop();
  }
  function openPop() {
    if (!POP.root) return;
    popOpenFlag = true;
    POP.root.classList.add('open');
    updatePop();
    placePop();
    if (bigVial) bigVial.setVisible(true);
  }
  function closePop() {
    popOpenFlag = false;
    POP.root.classList.remove('open');
    if (bigVial) bigVial.setVisible(false);
    hideCbarTip();
  }
  function placePop() {
    if (!popOpenFlag) return;
    POP.root.style.left = '0px';
    POP.root.style.top = '0px';
    var pw = POP.root.offsetWidth, ph = POP.root.offsetHeight;
    var anchor = null;
    if (TIER !== 'a') anchor = document.getElementById('pv-ring');
    if (!anchor) anchor = document.querySelector('.pv-composer');
    if (!anchor) return;
    var ar = anchor.getBoundingClientRect();
    var x;
    if (TIER !== 'a') {
      x = ar.left + ar.width / 2 - pw * 0.5;
    } else {
      x = ar.left + ar.width * 0.36 - pw * 0.5;
    }
    x = Math.max(12, Math.min(x, window.innerWidth - pw - 12));
    var y = ar.top - ph - 14;
    if (y < 12) y = ar.bottom + 14;
    POP.root.style.left = Math.round(x) + 'px';
    POP.root.style.top = Math.round(y) + 'px';
  }

  var cbarTip = null;
  function showCbarTip(ev, kind) {
    if (!cbarTip) {
      cbarTip = el('div', 'pv-cbar-tip');
      document.body.appendChild(cbarTip);
    }
    var d = DATA;
    var head = kind === 'cache' ? '缓存读取' : kind === 'fresh' ? '新增输入(含缓存写入)' : '输出(含思考)';
    cbarTip.innerHTML = '<b>' + head + '</b> ' + fmtK(d[kind === 'fresh' ? 'fresh' : kind]) + ' tok<br>' +
      '缓存命中率 ' + Math.round(d.hit * 100) + '% · 合计 ' + ctxPct(d).toFixed(1) + '%';
    cbarTip.style.display = 'block';
    var x = Math.min(ev.clientX + 14, window.innerWidth - cbarTip.offsetWidth - 10);
    var y = ev.clientY - cbarTip.offsetHeight - 12;
    if (y < 8) y = ev.clientY + 16;
    cbarTip.style.left = x + 'px';
    cbarTip.style.top = y + 'px';
  }
  function hideCbarTip() {
    if (cbarTip) cbarTip.style.display = 'none';
  }

  /* ================= 弹卡右栏:上下文 ================= */

  function updatePop() {
    if (!POP.root) return;
    var r = POP.refs;
    var d = DATA;
    var pct = ctxPct(d);
    var col = ctxColor(pct);
    if (d.empty) {
      r.pct.textContent = '—';
      r.pct.style.color = '';
      r.big.textContent = d.compacted ? '已压缩 · 等待首轮 turn' : '空会话 · 等待首轮 turn';
      r.big.style.color = 'var(--pv-fg-3)';
      r.sub.textContent = '上下文读数将在首轮完成后出现';
      r.tps.textContent = '— tok/s';
      r.model.textContent = d.model;
      r.telL.textContent = 'TTFT — · TPS —';
      r.telR.textContent = '0 / ' + fmtK(d.capacity) + ' tok';
    } else {
      r.pct.textContent = Math.round(pct) + '%';
      r.pct.style.color = col || 'var(--pv-fg)';
      r.big.style.color = '';
      r.big.textContent = Math.round(pct) + '% 已用 · ' + Math.round(100 - pct) + '% 剩余';
      r.sub.textContent = fmtK(d.tokens) + ' / ' + fmtK(d.capacity) + ' tok';
      r.tps.textContent = fmtTps(DATA.tps) || '—';
      r.model.innerHTML = wbEsc(d.model) + ' <small>(' + wbEsc(d.effort) + ')</small>';
      r.telL.textContent = 'TTFT ' + (fmtMs(d.ttftMs) || '—') + ' · TPS ' + (fmtTps(DATA.tps) || '—');
      r.telR.textContent = fmtK1(d.tokens) + ' / ' + fmtK1(d.capacity);
    }
    /* 分段条 */
    var segs = { cache: d.cacheRead, fresh: d.fresh, out: d.output };
    r.cbar.querySelectorAll('.seg').forEach(function (s) {
      var k = s.classList.contains('cache') ? 'cache' : s.classList.contains('fresh') ? 'fresh' : 'out';
      s.style.width = d.empty ? '0%' : (segs[k] / d.capacity * 100) + '%';
    });
    updateTicks();
    updateQuotaRows();
    if (popTab === 'trend') renderTrend();
  }
  function wbEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ================= 弹卡右栏:配额 / 趋势 ================= */

  var QROWS = [];
  function buildQuotaRows() {
    POP.refs.qlist.innerHTML = '';
    QROWS = [];
    [
      { k: 'fiveHour', label: '5h窗口', card: 'card5h' },
      { k: 'weekly', label: '周额度', card: 'cardWeek' },
      { k: 'mcp', label: 'MCP 日池', card: null }
    ].forEach(function (def) {
      var row = el('div', 'pv-qrow');
      row.setAttribute('data-qk', def.k);
      var lab = el('span', 'lab', def.label);
      if (def.card) {
        var pill = el('span', 'rpill');
        pill.title = '重置卡';
        pill.addEventListener('mouseenter', function (ev) { showResetTip(ev, def.card); });
        pill.addEventListener('mouseleave', hideResetTip);
        lab.appendChild(pill);
      }
      var bar = el('div', 'pv-qbar');
      var fill = el('div', 'fill');
      bar.appendChild(fill);
      var val = el('span', 'val');
      row.appendChild(lab);
      row.appendChild(bar);
      row.appendChild(val);
      POP.refs.qlist.appendChild(row);
      QROWS.push({ def: def, row: row, pill: pill, fill: fill, val: val });
    });
  }
  function updateQuotaRows() {
    var q = DATA.quota;
    QROWS.forEach(function (r) {
      var pool = q[r.def.k];
      if (!pool) { r.row.style.display = 'none'; return; }
      r.row.style.display = '';
      var usedPct = Math.round(pool.used * 100);
      var remPct = 100 - usedPct;
      var showPct = STATE.quotaMode === 'remaining' ? remPct : usedPct;
      r.fill.style.width = showPct + '%';
      var remainMs = Math.max(0, pool.resetAt - Date.now());
      r.val.innerHTML = showPct + '% · <span class="treset">' + fmtDur(remainMs) + '</span>';
      if (r.pill) {
        var card = q[r.def.card];
        if (card && card.count > 0) {
          r.pill.style.display = '';
          r.pill.textContent = '↺' + card.count;
        } else {
          r.pill.style.display = 'none';
        }
      }
    });
    /* 套餐徽章:双池剩余取最低 */
    var minRem = Math.min(1 - q.fiveHour.used, 1 - q.weekly.used);
    var b = POP.refs.badge;
    if (minRem >= 0.5) { b.textContent = '充裕'; b.className = 'pv-badge'; }
    else if (minRem >= 0.2) { b.textContent = '适中'; b.className = 'pv-badge mid'; }
    else { b.textContent = '偏紧'; b.className = 'pv-badge bad'; }
    POP.refs.planName.textContent = STATE.quotaHot ? 'BigModel(高压)' : 'BigModel';
  }

  var resetTip = null;
  function showResetTip(ev, cardKey) {
    if (!resetTip) {
      resetTip = el('div', 'pv-cbar-tip');
      resetTip.id = 'pv-reset-tip';
      document.body.appendChild(resetTip);
    }
    resetTip.setAttribute('data-card', cardKey);
    renderResetTip();
    resetTip.style.display = 'block';
    var x = Math.min(ev.clientX + 12, window.innerWidth - resetTip.offsetWidth - 10);
    resetTip.style.left = x + 'px';
    resetTip.style.top = (ev.clientY - resetTip.offsetHeight - 10) + 'px';
  }
  function renderResetTip() {
    if (!resetTip || resetTip.style.display === 'none') return;
    var card = DATA.quota[resetTip.getAttribute('data-card')];
    if (!card || !(card.count > 0)) { hideResetTip(); return; }
    var remain = Math.max(0, card.expireAt - Date.now());
    var zh = card === DATA.quota.card5h ? '5 小时重置卡' : '周重置卡';
    var dt = new Date(card.expireAt);
    resetTip.innerHTML = '<b>' + zh + '</b> ×' + card.count + '<br>最近到期 ' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()) +
      ' ' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes()) + ' · 余 ' + fmtDur(remain);
  }
  function hideResetTip() {
    if (resetTip) resetTip.style.display = 'none';
  }

  var TREND = { built: '', svg: null, info: null, coords: [] };
  var SPARK_W = 260, SPARK_H = 40;

  function buildTrendBox() {
    var t = POP.refs.trend;
    t.innerHTML =
      '<div class="pv-sparkhead"><span class="si">–</span><span class="sr">–</span></div>' +
      '<svg class="pv-spark" viewBox="0 0 ' + SPARK_W + ' ' + SPARK_H + '" preserveAspectRatio="xMidYMid meet"></svg>' +
      '<div class="pv-trow"><span>会话均值</span><b class="avg">–</b></div>' +
      '<div class="pv-trow"><span>峰值(去离群)</span><b class="peak">–</b></div>' +
      '<div class="pv-trow"><span>子代理消耗</span><b class="sub">–</b></div>' +
      '<div class="pv-link">打开用量控制台 ↗</div>';
    t.querySelector('.pv-link').addEventListener('click', function () {
      toast('原型演示:生产环境将打开 usage 控制台(omni /viewer)');
    });
    TREND.info = t.querySelector('.si');
  }
  function sparkPath(coords) {
    var d = 'M' + coords[0].x.toFixed(2) + ',' + coords[0].y.toFixed(2);
    for (var i = 0; i < coords.length - 1; i++) {
      var p0 = coords[Math.max(0, i - 1)], p1 = coords[i], p2 = coords[i + 1], p3 = coords[Math.min(coords.length - 1, i + 2)];
      var minY = Math.min(p1.y, p2.y), maxY = Math.max(p1.y, p2.y);
      var c1x = p1.x + (p2.x - p0.x) / 6;
      var c1y = Math.max(minY, Math.min(maxY, p1.y + (p2.y - p0.y) / 6));
      var c2x = p2.x - (p3.x - p1.x) / 6;
      var c2y = Math.max(minY, Math.min(maxY, p2.y - (p3.y - p1.y) / 6));
      d += ' C' + c1x.toFixed(2) + ',' + c1y.toFixed(2) + ' ' + c2x.toFixed(2) + ',' + c2y.toFixed(2) + ' ' + p2.x.toFixed(2) + ',' + p2.y.toFixed(2);
    }
    return d;
  }
  function renderTrend() {
    var t = POP.refs.trend;
    var d = DATA;
    var series = d.series;
    var avg = series.reduce(function (a, b) { return a + b; }, 0) / series.length;
    var peak = Math.max.apply(null, series);
    t.querySelector('.avg').textContent = avg.toFixed(1) + ' t/s';
    t.querySelector('.peak').textContent = peak.toFixed(1) + ' t/s';
    t.querySelector('.sub').textContent = d.subagentTokens > 0 ? fmtK(d.subagentTokens) + ' tok · 活跃' : '—';
    t.querySelector('.sr').textContent = 'peak ' + peak.toFixed(1) + ' t/s';
    var key = STATE.scene + '|' + STATE.spike;
    var svg = t.querySelector('.pv-spark');
    if (TREND.built !== key) {
      TREND.built = key;
      var padX = 6, padT = 5, padB = 5;
      var minV = Math.min.apply(null, series), maxV = Math.max.apply(null, series);
      var padV = Math.max(2, (maxV - minV) * 0.18);
      var lo = Math.max(0, minV - padV), hi = maxV + padV;
      var coords = series.map(function (v, i) {
        return {
          x: padX + (i / (series.length - 1)) * (SPARK_W - 2 * padX),
          y: padT + (1 - (v - lo) / (hi - lo)) * (SPARK_H - padT - padB),
          v: v
        };
      });
      TREND.coords = coords;
      var line = sparkPath(coords);
      var botY = (SPARK_H - padB).toFixed(2);
      var area = line + ' L' + coords[coords.length - 1].x.toFixed(2) + ',' + botY + ' L' + coords[0].x.toFixed(2) + ',' + botY + ' Z';
      var lastC = coords[coords.length - 1];
      var avgY = padT + (1 - (avg - lo) / (hi - lo)) * (SPARK_H - padT - padB);
      svg.innerHTML =
        '<defs><linearGradient id="pv-sg" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" stop-color="var(--pv-brand)" stop-opacity="0.28"/>' +
        '<stop offset="100%" stop-color="var(--pv-brand)" stop-opacity="0.02"/></linearGradient></defs>' +
        '<line x1="' + padX + '" y1="' + avgY.toFixed(2) + '" x2="' + (SPARK_W - padX) + '" y2="' + avgY.toFixed(2) + '" stroke="var(--pv-fg-3)" stroke-opacity="0.55" stroke-dasharray="3 3" stroke-width="1"/>' +
        '<path d="' + area + '" fill="url(#pv-sg)"/>' +
        '<path d="' + line + '" fill="none" stroke="var(--pv-brand)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<circle cx="' + lastC.x.toFixed(2) + '" cy="' + lastC.y.toFixed(2) + '" r="4.5" fill="var(--pv-brand)" fill-opacity="0.24"/>' +
        '<circle cx="' + lastC.x.toFixed(2) + '" cy="' + lastC.y.toFixed(2) + '" r="2.2" fill="var(--pv-brand)"/>' +
        '<line class="xh" x1="0" y1="2" x2="0" y2="' + (SPARK_H - 2) + '" stroke="var(--pv-fg-3)" stroke-opacity="0.7" stroke-dasharray="2 2" stroke-width="1" style="display:none"/>' +
        '<circle class="xd" cx="0" cy="0" r="2.8" fill="var(--pv-brand)" stroke="var(--pv-pop-bg)" stroke-width="1.2" style="display:none"/>';
      svg.onmousemove = function (ev) {
        var rect = svg.getBoundingClientRect();
        if (!rect.width) return;
        var scale = rect.width / SPARK_W;
        var svgX = (ev.clientX - rect.left) / scale;
        var best = coords[0], bd = 1e9;
        coords.forEach(function (c) { var dd = Math.abs(c.x - svgX); if (dd < bd) { bd = dd; best = c; } });
        var xh = svg.querySelector('.xh'), xd = svg.querySelector('.xd');
        xh.setAttribute('x1', best.x.toFixed(2)); xh.setAttribute('x2', best.x.toFixed(2)); xh.style.display = '';
        xd.setAttribute('cx', best.x.toFixed(2)); xd.setAttribute('cy', best.y.toFixed(2)); xd.style.display = '';
        var i = coords.indexOf(best);
        TREND.info.textContent = '#' + (i + 1) + ' · ' + best.v.toFixed(1) + ' t/s';
      };
      svg.onmouseleave = function () {
        var xh = svg.querySelector('.xh'), xd = svg.querySelector('.xd');
        if (xh) xh.style.display = 'none';
        if (xd) xd.style.display = 'none';
        TREND.info.textContent = '近 ' + series.length + ' turn';
      };
    }
    TREND.info.textContent = '近 ' + series.length + ' turn';
  }

  /* ================= B/C:输入台遥测簇 ================= */

  function buildTelemetry() {
    if (TIER === 'a') return;
    var bar = document.querySelector('.pv-composer .crow');
    if (!bar) return;
    var tel = el('span', 'pv-telemetry');
    tel.id = 'pv-telemetry';
    tel.innerHTML = '<b class="tps">–</b><span class="dim">·</span><span>缓存 <b class="hit">–</b></span>';
    var ring = el('button', 'pv-ring');
    ring.id = 'pv-ring';
    ring.title = 'PRISM 上下文 · 点击查看 breakdown';
    ring.innerHTML =
      '<svg width="18" height="18" viewBox="0 0 18 18">' +
      '<circle class="tr" cx="9" cy="9" r="6.5"></circle>' +
      '<circle class="pr" cx="9" cy="9" r="6.5" stroke-dasharray="0 40.84"></circle>' +
      '</svg><span class="pct">–</span>';
    var turboAnchor = bar.querySelector('.pv-turbo');
    if (turboAnchor) bar.insertBefore(tel, turboAnchor); else bar.appendChild(tel);
    bar.insertBefore(ring, tel);
    ring.addEventListener('click', function (e) {
      e.stopPropagation();
      togglePop();
    });
    updateTelemetry();
  }
  function updateTelemetry() {
    if (TIER === 'a') return;
    var tel = document.getElementById('pv-telemetry');
    var ring = document.getElementById('pv-ring');
    if (!ring) return;
    var pct = ctxPct(DATA);
    var col = ctxColor(pct);
    var pctTxt = DATA.empty ? '—' : Math.round(pct) + '%';
    var pctEl = ring.querySelector('.pct');
    var pr = ring.querySelector('.pr');
    pctEl.textContent = pctTxt;
    pctEl.style.color = col || '';
    var C = 40.84;
    var frac = DATA.empty ? 0 : Math.max(0.02, Math.min(1, pct / 100));
    pr.style.strokeDasharray = (C * frac).toFixed(2) + ' ' + C.toFixed(2);
    pr.style.strokeDashoffset = '0';
    pr.style.stroke = pct > 80 ? 'var(--pv-bad)' : pct > 50 ? 'var(--pv-warn)' : 'var(--pv-brand)';
    if (tel) {
      tel.querySelector('.tps').textContent = fmtTps(DATA.tps) || '—';
      tel.querySelector('.hit').textContent = DATA.empty ? '—' : Math.round(DATA.hit * 100) + '%';
    }
  }

  /* ================= C:HUD 模拟件 + 设置面板 ================= */

  var SET = { el: null };
  function buildHud() {
    if (TIER !== 'c') return;
    var hud = el('div');
    hud.id = 'pv-hud';
    hud.innerHTML =
      '<div class="hd"><span class="gem">◆</span>PRISM<span class="dot"></span>' +
      '<span class="acts"><span class="g" title="设置">⚙</span><span class="m" title="隐藏成珠子">–</span></span></div>' +
      '<div class="bd">' +
      '<div>今日 in <b>1.2M</b> · out <b>84K</b></div>' +
      '<div>速率 <b>150.4 t/s</b> · TTFT <b>5.81s</b></div>' +
      '<div class="age">同步 3s 前</div>' +
      '</div>';
    document.body.appendChild(hud);
    hud.querySelector('.m').addEventListener('click', function (e) {
      e.stopPropagation();
      setHudPebble(true);
    });
    hud.querySelector('.g').addEventListener('click', function (e) {
      e.stopPropagation();
      toggleSettings(hud);
    });
    hud.addEventListener('click', function () {
      if (hud.classList.contains('pebble')) setHudPebble(false);
    });
    if (STATE.hudPebble) setHudPebble(true);
  }
  function setHudPebble(on) {
    STATE.hudPebble = on;
    var hud = document.getElementById('pv-hud');
    if (hud) hud.classList.toggle('pebble', on);
    syncConsole();
  }
  function buildSettings() {
    if (TIER !== 'c') return;
    var s = el('div');
    s.id = 'pv-set';
    s.innerHTML =
      '<div class="set-t">PRISM 设置(原型)</div>' +
      '<div class="set-row"><span>主题作用域</span><span data-set="theme"></span></div>' +
      '<div class="set-row"><span>配额口径</span><span data-set="quota"></span></div>' +
      '<div class="set-row"><span>层级模式</span><span data-set="layer"></span></div>';
    document.body.appendChild(s);
    SET.el = s;
    SET.layerTop = true;
    s.addEventListener('click', function (e) { e.stopPropagation(); });
    renderSettings();
    document.addEventListener('pointerdown', function (e) {
      if (!SET.el.classList.contains('open')) return;
      if (SET.el.contains(e.target)) return;
      /* 点齿轮本身不关(齿轮 click 随后自行切换) */
      var gear = POP.root && POP.root.querySelector('#pv-gear');
      if (gear && gear.contains(e.target)) return;
      var hg = document.querySelector('#pv-hud .g');
      if (hg && hg.contains(e.target)) return;
      closeSettings();
    }, true);
  }
  function segControl(opts, cur, onPick) {
    var box = el('span', 'pv-seg');
    opts.forEach(function (o) {
      var b = el('button', o.v === cur ? 'on' : '', o.t);
      b.addEventListener('click', function () { onPick(o.v); });
      box.appendChild(b);
    });
    return box;
  }
  function renderSettings() {
    if (!SET.el) return;
    var slots = {
      theme: [['dark', '深', 'dark'], ['light', '浅', 'light']],
      quota: [['used', '已用', 'used'], ['remaining', '剩余', 'remaining']],
      layer: [['top', '置顶', 'top'], ['normal', '普通', 'normal']]
    };
    SET.el.querySelector('[data-set="theme"]').innerHTML = '';
    SET.el.querySelector('[data-set="theme"]').appendChild(
      segControl(slots.theme.map(function (x) { return { v: x[2], t: x[1] }; }), STATE.theme, function (v) { applyTheme(v); renderSettings(); }));
    SET.el.querySelector('[data-set="quota"]').innerHTML = '';
    SET.el.querySelector('[data-set="quota"]').appendChild(
      segControl(slots.quota.map(function (x) { return { v: x[2], t: x[1] }; }), STATE.quotaMode, function (v) { applyQuotaMode(v); renderSettings(); }));
    SET.el.querySelector('[data-set="layer"]').innerHTML = '';
    SET.el.querySelector('[data-set="layer"]').appendChild(
      segControl(slots.layer.map(function (x) { return { v: x[2], t: x[1] }; }), SET.layerTop ? 'top' : 'normal', function (v) {
        SET.layerTop = v === 'top';
        if (POP.root) POP.root.style.zIndex = SET.layerTop ? '' : '40';
        renderSettings();
      }));
  }
  function toggleSettings(anchorEl) {
    if (!SET.el) return;
    if (SET.el.classList.contains('open')) { closeSettings(); return; }
    SET.el.classList.add('open');
    renderSettings();
    var ar = anchorEl.getBoundingClientRect();
    var sw = SET.el.offsetWidth || 220, sh = SET.el.offsetHeight || 120;
    var x = Math.max(10, Math.min(ar.right - sw, window.innerWidth - sw - 10));
    var y = ar.bottom + 10;
    if (y + sh > window.innerHeight - 10) y = Math.max(10, ar.top - sh - 10);
    SET.el.style.left = x + 'px';
    SET.el.style.top = y + 'px';
  }
  function closeSettings() {
    if (SET.el) SET.el.classList.remove('open');
  }

  /* ================= 原型控制台 ================= */

  var CON = { el: null };
  function buildConsole() {
    var c = el('div');
    c.id = 'pv-console';
    var tierName = { a: '档位 A · 弹卡双栏精装版', b: '档位 B · 弹卡 + 底栏胶囊', c: '档位 C · 全对齐 + 单入口' }[TIER] || TIER;
    c.innerHTML =
      '<div class="c-head">原型控制台 · <span class="tier">' + tierName + '</span><span class="fold">—</span></div>' +
      '<div class="c-body">' +
      '<div class="c-row"><span class="k">主题</span><span data-c="theme"></span></div>' +
      '<div class="c-row"><span class="k">品牌</span><span data-c="brand"></span></div>' +
      '<div class="c-row"><span class="k">场景</span><span data-c="scene"></span></div>' +
      '<div class="c-row"><span class="k">缓存</span><span data-c="cache"></span></div>' +
      '<div class="c-row"><span class="k">速率</span><span data-c="speed"></span></div>' +
      '<div class="c-row"><span class="k">配额</span><span data-c="quota"></span></div>' +
      (TIER === 'c' ? '<div class="c-row"><span class="k">HUD</span><span data-c="hud"></span></div>' : '') +
      '<div class="c-row"><span class="k">弹卡</span><span data-c="pop"></span></div>' +
      '<div class="c-note">点击迷你试管' + (TIER !== 'a' ? ' / 环形胶囊' : '') + '打开弹卡;点空白处关闭;点大小试管戳水。</div>' +
      '</div>';
    document.body.appendChild(c);
    CON.el = c;
    c.querySelector('.fold').addEventListener('click', function () {
      c.classList.toggle('folded');
      c.querySelector('.fold').textContent = c.classList.contains('folded') ? '+' : '—';
    });
    syncConsole();
  }
  function syncConsole() {
    if (!CON.el) return;
    put('theme', [['dark', '深色'], ['light', '浅色']], STATE.theme, function (v) { applyTheme(v); });
    put('brand', [['ice', '冰蓝'], ['teal', '青碧'], ['violet', '紫电']], STATE.brand, function (v) { applyBrand(v); });
    put('scene', [['empty', '空'], ['s47', '47'], ['s65', '65'], ['s83', '83'], ['s95', '95'], ['compacted', '压缩']], STATE.scene, function (v) { applyScene(v); });
    put('cache', [['hi', '高'], ['low', '低']], STATE.cacheHi ? 'hi' : 'low', function (v) {
      STATE.cacheHi = v === 'hi';
      rebuildData();
    });
    put('speed', [['flat', '平稳'], ['spike', '尖峰']], STATE.spike ? 'spike' : 'flat', function (v) {
      STATE.spike = v === 'spike';
      rebuildData();
    });
    put('quota', [['loose', '宽松'], ['hot', '高压']], STATE.quotaHot ? 'hot' : 'loose', function (v) {
      STATE.quotaHot = v === 'hot';
      rebuildData();
    });
    if (TIER === 'c') {
      put('hud', [['card', '卡'], ['pebble', '珠']], STATE.hudPebble ? 'pebble' : 'card', function (v) {
        setHudPebble(v === 'pebble');
      });
    }
    put('pop', [['off', '关'], ['quota', '额度页'], ['trend', '趋势页']], popOpenFlag ? popTab : 'off', function (v) {
      if (v === 'off') { closePop(); return; }
      if (!popOpenFlag) openPop();
      setPopTab(v);
    });
    function put(key, opts, cur, fn) {
      var slot = CON.el.querySelector('[data-c="' + key + '"]');
      if (!slot) return;
      slot.innerHTML = '';
      slot.appendChild(segControl(opts.map(function (o) { return { v: o[0], t: o[1] }; }), cur, fn));
    }
  }

  /* ================= 状态应用 ================= */

  function applyTheme(v) {
    STATE.theme = v;
    applyStateToDom();
    VIALS.forEach(function (x) { x.setDark(v === 'dark'); });
  }
  function applyBrand(v) {
    STATE.brand = v;
    applyStateToDom();
    pushVialState();
  }
  function applyScene(v) {
    STATE.scene = v;
    rebuildData();
  }
  function applyQuotaMode(v) {
    STATE.quotaMode = v;
    updateQuotaRows();
    syncConsole();
  }
  function rebuildData() {
    DATA = buildData();
    pushVialState();
    updateTelemetry();
    if (popOpenFlag) { updatePop(); placePop(); }
    syncConsole();
  }

  var toastTimer = 0;
  function toast(msg) {
    var t = document.getElementById('pv-toast');
    if (!t) {
      t = el('div');
      t.id = 'pv-toast';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }

  /* ================= 节拍:速率抖动 + 倒计时 ================= */

  setInterval(function () {
    if (document.hidden) return;
    if (DATA.empty) return;
    var wob = (Math.random() * 2 - 1) * 6;
    DATA.tps = Math.max(20, DATA.tpsBase + wob);
    var tel = document.getElementById('pv-telemetry');
    if (tel) tel.querySelector('.tps').textContent = fmtTps(DATA.tps);
    if (POP.root && popOpenFlag) {
      POP.refs.tps.textContent = fmtTps(DATA.tps) || '—';
      POP.refs.telL.textContent = 'TTFT ' + (fmtMs(DATA.ttftMs) || '—') + ' · TPS ' + fmtTps(DATA.tps);
    }
  }, 2000);
  setInterval(function () {
    if (document.hidden) return;
    if (popOpenFlag) updateQuotaRows();
    renderResetTip();
  }, 1000);

  /* ================= 启动 ================= */

  applyStateToDom();
  DATA = buildData();
  buildPopover();
  mountMiniVial();
  buildTelemetry();
  buildHud();
  buildSettings();
  buildConsole();
  applyVialVisibility();
  pushVialState();
  if (bigVial) bigVial.setVisible(false); // 弹卡未开,大管先停帧
  /* 预开弹卡(?pop=quota|trend)与设置面板(?set=1)供 QA */
  var pre = QS.get('pop');
  if (pre === 'quota' || pre === 'trend') {
    openPop();
    setPopTab(pre);
  }
  if (QS.get('set') === '1' && TIER === 'c') {
    var gear = POP.root.querySelector('#pv-gear');
    if (gear) toggleSettings(gear);
  }
})();
