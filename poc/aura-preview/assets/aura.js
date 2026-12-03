/* aura.js — aura-preview 共享工具条与三案门控引擎（原型专用，不属于 app/ 交付物）。
 *
 * 工具条两轴：「输入框流光 开/关」×「光效强度 0/35/70/100」（档位同
 * normAmbientIntensity）。三案机制差异全部收敛在 OPTS[a|b|c].mix() 里：
 * 按 (beamOn, tier) 算出两个乘数写入根节点，视觉本体由 assets/aura.css 承担：
 *   --aura-a  底光层乘数（渐变本体峰值 α≈0.30）
 *   --beam-a  流光层乘数（环体亮瓣本体峰值 α≈0.88）
 * 量级参照 17-beam.js：rim 峰值 α≈0.88、halo≈0.42；强度档映射同 zpFxScale
 * （alpha = tier/100；本预览不含动效档位轴，B 案以「强度 0」近似动效关闭）。
 *
 * 默认态约定：三页 HTML 预置默认档（beam=on / tier=100）对应的 is-on class 与
 * html 内联乘数，首帧即正确、无过渡依赖；本脚本的 init apply() 与预置值幂等，
 * 仅交互后才产生样式变化（headless --virtual-time-budget 下被触发的
 * CSS transition 会冻结在起点，故截图/首帧严禁依赖 JS 写入）。
 */
(function () {
  'use strict';

  var TIERS = [0, 35, 70, 100];

  /* 底光渐变本体峰值 α（blur 摊薄前），用于状态读数 */
  var AURA_PEAK = 0.30;

  var WHY = {
    'on': '常驻垫底',
    'off-by-intensity': '强度0全灭',
    'yield': '让位·流光优先',
    'compensate': '静态补偿',
    'compensate-floor': '补偿下限×0.55'
  };

  /* ---- 三案核心：唯一允许出现机制分叉的地方 ----
   * note = 顶部一句话机制标注；detail = 合并对比页(index)随案更新的差异说明。
   * 单案页的标注是静态 HTML 文案（与 note 保持同句），本脚本只在 index 覆写。 */
  var OPTS = {
    /* A 叠加共存：底光是静态、极低 alpha 的垫底，流光原样叠加，互不感知。 */
    a: {
      label: '方案 A · 叠加共存',
      note: '底光是静态、极低 alpha 的底部渐变垫底,与流光互不感知;流光动画照常原样叠加,两者同时可见。',
      detail: '差异说明:与流光完全解耦,实现最省;已知代价是高光档下两光叠亮区发糊,底光只能压到极低量级(峰值≈α0.12),氛围可承担、身份感弱。',
      mix: function (beamOn, tier) {
        var t = tier / 100;
        return {
          beam: beamOn && tier > 0 ? t : 0,
          aura: tier > 0 ? 0.40 * t : 0, /* 峰值 ≈ 0.30×0.40 = α0.12，极低 */
          auraWhy: tier > 0 ? 'on' : 'off-by-intensity'
        };
      }
    },
    /* B 互斥联动：流光点亮期间底光完全让位；流光被关掉（开关 off，或强度 0
     * ≈ 光效/动效关闭）时底光才作为静态补偿出现；强度 0 给 0.55 倍下限
     * （呼应 zpFxScale subtle 系数量级）。 */
    b: {
      label: '方案 B · 互斥联动',
      note: '流光点亮期间底光完全不出现;流光关闭(或动效档位为克制/关闭)时,底光才作为静态补偿出现。',
      detail: '差异说明:任一时刻只有一种光,观感最干净;代价是流光点亮期间没有常驻感,且门控要挂流光开关与动效档位两轴,状态机最复杂。',
      mix: function (beamOn, tier) {
        var beamLit = beamOn && tier > 0;
        return {
          beam: beamLit ? tier / 100 : 0,
          aura: beamLit ? 0 : (tier > 0 ? 0.95 * tier / 100 : 0.95 * 0.55),
          auraWhy: beamLit ? 'yield' : (tier > 0 ? 'compensate' : 'compensate-floor')
        };
      }
    },
    /* C 同源分层：底光常驻作静态层，流光是其上的动态高亮层；同一色源
     * （--aura-color），alpha 预算拆分：底光拿 ≈0.13 峰值，流光乘 0.66，
     * 两层合计与现役流光的可见量级相当。 */
    c: {
      label: '方案 C · 同源分层',
      note: '底光常驻作静态层、流光是其上的动态高亮层,两层共用同一色源(--aura-color),alpha 预算拆分为底光≈0.13 / 流光×0.66。',
      detail: '差异说明:常驻感与动态高亮兼得,同源色保证不打架;代价是要把 17-beam.js 的 alpha 拆出固定份额给底光(流光 ×0.66),改动集中但侵入流光本体。推荐案:默认选中。',
      mix: function (beamOn, tier) {
        var t = tier / 100;
        return {
          beam: beamOn && tier > 0 ? t * 0.66 : 0,
          aura: tier > 0 ? 0.42 * t : 0, /* 峰值 ≈ 0.30×0.42 = α0.13 */
          auraWhy: tier > 0 ? 'on' : 'off-by-intensity'
        };
      }
    }
  };

  var state = { opt: 'c', beam: 'on', tier: 100 };

  function byId(id) { return document.getElementById(id); }

  function apply() {
    var body = document.body;
    if (!OPTS[state.opt]) state.opt = 'c';
    var opt = OPTS[state.opt];
    var beamOn = state.beam === 'on';
    var tier = state.tier;
    if (TIERS.indexOf(tier) < 0) tier = 100;
    var m = opt.mix(beamOn, tier);

    var root = document.documentElement;
    root.style.setProperty('--beam-a', m.beam.toFixed(3));
    root.style.setProperty('--aura-a', m.aura.toFixed(3));

    var beamEl = document.querySelector('.zp-beam');
    var auraEl = document.querySelector('.zp-aura');
    if (beamEl) beamEl.classList.toggle('is-on', m.beam > 0.001);
    if (auraEl) auraEl.classList.toggle('is-on', m.aura > 0.001);

    body.setAttribute('data-opt', state.opt);
    body.setAttribute('data-beam', beamOn ? 'on' : 'off');
    body.setAttribute('data-int', String(tier));

    syncSeg('ap-seg-beam', beamOn ? 'on' : 'off');
    syncSeg('ap-seg-int', String(tier));
    syncOptSegs();

    /* 合并对比页(index)随案更新的标注槽；单案页无这些 id，保持静态 HTML */
    var labelEl = byId('ap-opt-label');
    if (labelEl) labelEl.textContent = opt.label;
    var noteOpt = byId('ap-note-opt');
    if (noteOpt) noteOpt.textContent = opt.label;
    var noteSentence = byId('ap-note-sentence');
    if (noteSentence) noteSentence.textContent = opt.note;
    var noteDetail = byId('ap-note-detail');
    if (noteDetail) noteDetail.textContent = opt.detail;

    var status = byId('ap-status');
    if (status) {
      var auraEff = (AURA_PEAK * m.aura).toFixed(2); /* 乘数 × 本体峰值 */
      var lines = [
        '流光' + (beamOn ? '开' : '关') + ' · 强度 ' + tier + ' · ' + opt.label,
        '流光 ×' + m.beam.toFixed(2) + ' · 底光 ×' + m.aura.toFixed(2) +
          '（峰值≈α' + auraEff + ' · ' + (WHY[m.auraWhy] || m.auraWhy) + '）'
      ];
      status.textContent = lines.join('\n');
      status.setAttribute('data-aura-why', m.auraWhy);
    }
  }

  function syncSeg(segId, activeVal) {
    var seg = byId(segId);
    if (!seg) return;
    var btns = seg.querySelectorAll('button[data-v]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-v') === activeVal;
      if (on) btns[i].setAttribute('aria-pressed', 'true');
      else btns[i].setAttribute('aria-pressed', 'false');
    }
  }

  /* 方案切换组：同一页可有多个胶囊（index 顶部全名 + console 单字母），
   * 用 data-seg="opt" 分组，aria-pressed 全组同步。单案页无该组，空操作。 */
  function syncOptSegs() {
    var btns = document.querySelectorAll('[data-seg="opt"] button[data-v]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-v') === state.opt;
      if (on) btns[i].setAttribute('aria-pressed', 'true');
      else btns[i].setAttribute('aria-pressed', 'false');
    }
  }

  function wireSeg(segId, onPick) {
    var seg = byId(segId);
    if (!seg) return;
    var btns = seg.querySelectorAll('button[data-v]');
    for (var i = 0; i < btns.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          onPick(btn.getAttribute('data-v'));
          apply();
        });
      })(btns[i]);
    }
  }

  /* 方案切换：切 opt 只换底光机制层（OPTS[state.opt].mix 的乘数）与标注文案，
   * state.beam / state.tier 跨案保持、不重置。 */
  function wireOptSegs() {
    var segs = document.querySelectorAll('[data-seg="opt"]');
    for (var i = 0; i < segs.length; i++) {
      (function (seg) {
        var btns = seg.querySelectorAll('button[data-v]');
        for (var j = 0; j < btns.length; j++) {
          (function (btn) {
            btn.addEventListener('click', function () {
              var v = btn.getAttribute('data-v');
              if (OPTS[v]) state.opt = v;
              apply();
            });
          })(btns[j]);
        }
      })(segs[i]);
    }
  }

  function init() {
    var body = document.body;
    var optKey = body.getAttribute('data-opt') || 'c';
    if (OPTS[optKey]) state.opt = optKey;
    var label = byId('ap-opt-label');
    if (label && OPTS[state.opt]) label.textContent = OPTS[state.opt].label;

    wireOptSegs();
    wireSeg('ap-seg-beam', function (v) { state.beam = v === 'on' ? 'on' : 'off'; });
    wireSeg('ap-seg-int', function (v) {
      var n = parseInt(v, 10);
      state.tier = TIERS.indexOf(n) >= 0 ? n : 100;
    });

    var savedBeam = body.getAttribute('data-beam');
    var savedInt = parseInt(body.getAttribute('data-int'), 10);
    if (savedBeam === 'off') state.beam = 'off';
    if (TIERS.indexOf(savedInt) >= 0) state.tier = savedInt;

    apply();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
