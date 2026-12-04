/* preview.js — settings-preview 共享渲染与交互引擎（原型专用，不属于 app/ 交付物）。
 *
 * 三个页面 option-a/b/c.html 共用本文件，按 body[data-option] 决定行内控件形态：
 *   A 原生融合 —— 2 选项以上一律宿主风原生 <select>（右列固定 192px），
 *                仅纯布尔项用滑动开关，步进器保留，强调色为普通下拉选项；
 *   B 分段胶囊 —— 2~5 选项一律上游风紧凑分段胶囊条（aria-pressed 高亮，
 *                强调色每键带 7px 色点），右列自适应宽、窄列换到标题下方；
 *   C 混合排版 —— 2 选项走双段紧凑开关，3~4 选项走分段胶囊，
 *                长列表（深/浅色主题、强调色、GLM 模型）回退原生 select。
 *
 * 结构对齐 docs/absorption-plan-obsidian-prism-settings.md §6/§7 P0：
 * 折叠摘要（主题 · 动效 · 光效，实时更新）、场景预设（精确全匹配高亮）、
 * 6 页签（全部行常挂 DOM，靠 hidden 切换）、联动置灰（Omni 关 → 打开方式；
 * 字幕关 → 引擎）、动态提示（深色宿主 → 浅色主题行）、配置页脚
 * （白名单导出抽屉 / 模拟导入 / 恢复默认）与关于区。
 * 控制台热切宿主主题 / 内容栏宽度(896|760) / 卡片折叠 / A·B·C 直达；
 * 状态经 sessionStorage 在三页之间同步。 */

(function () {
  'use strict';

  var OPT = document.body.getAttribute('data-option') || 'a';
  var LS_KEY = 'zcode-prism-settings-preview-v1';
  var PRISM_VERSION = '0.17.0';
  var BUILD_HASH = '#2c0a8817';
  var FOLD_MIN = 120, FOLD_MAX = 2000, FOLD_STEP = 60;

  /* ---------- 字典 ---------- */

  var THEME_OPTS = [['none', '原生'], ['prism', '棱镜'], ['forest', '森林'], ['ember', '余烬']];
  var SCOPE_ZH = { none: '原生', prism: '棱镜', forest: '森林', ember: '余烬' };
  var SCOPE_BRAND = {
    prism: { dark: '#2dd4bf', light: '#0d9488' },
    forest: { dark: '#34d399', light: '#0d9488' },
    ember: { dark: '#f59e0b', light: '#d97706' },
  };
  var ACCENT_OPTS = [
    ['follow', '跟随主题'], ['cobalt', '钴蓝'], ['iris', '鸢尾紫'],
    ['amber', '琥珀金'], ['mono', '极简单色'],
  ];
  var ACCENT_DOT = {
    follow: 'var(--color-brand,#2dd4bf)',
    cobalt: '#3b82f6', iris: '#8b5cf6', amber: '#f59e0b', mono: '#a1a1aa',
  };
  var ACCENT_BRAND = {
    cobalt: '#3b82f6', iris: '#8b5cf6', amber: '#f59e0b',
    mono: { dark: '#a1a1aa', light: '#71717a' },
  };

  var TABS = [
    ['appearance', '外观'], ['fx', '光效'], ['modules', '功能模块'],
    ['thought', '思考字幕'], ['config', '配置与关于'], ['all', '全部'],
  ];
  var GROUP_TITLES = {
    appearance: '外观与版面', fx: '光效', modules: '功能模块',
    thought: '思考字幕', config: '配置与关于',
  };

  /* 场景预设：批量写 动效/光效强度/流光/边框/试管卡片；全键精确匹配才高亮 */
  var PRESETS = {
    full:   { label: '完整光效', patch: { motion: 'full',   ambient: '100', beam: 'theme', rim: 'prism', vialMode: 'vial' } },
    focus:  { label: '专注编码', patch: { motion: 'subtle', ambient: '35',  beam: 'off',   rim: 'theme', vialMode: 'vial' } },
    silent: { label: '静默省电', patch: { motion: 'off',    ambient: '0',   beam: 'off',   rim: 'off',   vialMode: 'bar' } },
  };

  var DEFAULTS = {
    darkScope: 'prism', lightScope: 'prism', lang: 'zh', accent: 'follow', customCss: false,
    motion: 'full', ambient: '100', beam: 'theme', rim: 'prism', vialMode: 'vial', layer: 'top',
    statsPanel: 'show', quotaMode: 'used', effortBar: true, peakBadge: true, unreadBadge: true,
    sandboxSync: true, omniModule: true, linkTarget: 'panel', foldMin: 360,
    subMode: 'bilingual', engine: 'mt', glmModel: 'glm-5.3-flash',
  };
  var S = Object.assign({}, DEFAULTS);
  var UI = { host: 'dark', hostMode: 'dark', width: 'std', card: 'open', tab: 'appearance', console: 'open' };

  var DESC = {
    darkScope: '深色模式下的表面与品牌色预设',
    lightScope: '浅色模式下的表面与品牌色预设',
    lang: '设置卡、统计面板与字幕界面的语言',
    accent: '流光、边框与焦点环读取品牌色，随此倾向联动',
    customCss: '样式经配置桥同步，由 daemon 热重载生效',
    motion: '关闭将停用流光与边框动画，试管静态渲染（省电）',
    ambient: '统一乘在流光、边框辉光与试管辉光的透明度上',
    beam: '输入框聚焦时的常驻流光',
    rim: '对话区边缘的辉光描边',
    vialMode: '上下文试管的呈现形态',
    layer: 'PRISM 浮件始终置顶，或跟随宿主弹层层级',
    statsPanel: 'HUD 统计面板的常驻形态',
    quotaMode: '配额数字的正计 / 倒计口径',
    effortBar: '模型菜单中的推理等级滑块',
    peakBadge: '峰谷时段徽标，规则存于 config.json 的 peakBadgeRules',
    unreadBadge: '后台会话在窗口标题的未读计数',
    sandboxSync: 'zcode-sandbox:// iframe 跟随主题配色',
    omniModule: '本地流式网关（仅 127.0.0.1）与链接激活',
    linkTarget: '左键点击 Omni 链接的打开位置',
    foldMin: '工作台源码视图的折叠阈值（120–2000px）',
    subMode: '思考块的实时字幕形态',
    engine: '字幕翻译使用的引擎',
    glmModel: 'GLM 润色通道使用的模型',
    diag: '网关与翻译通道连通性（模拟数据）',
  };
  var LIGHT_WARN = '当前处于深色模式，切换至浅色主题后生效';

  /* daemon 桥接行（P1 配置桥：写 config.json 并就地生效）标 micro 微标 */
  var ROWS = [
    { k: 'darkScope', tab: 'appearance', label: '深色主题', csel: true, opts: THEME_OPTS },
    { k: 'lightScope', tab: 'appearance', label: '浅色主题', csel: true, opts: THEME_OPTS },
    { k: 'lang', tab: 'appearance', label: '界面语言', opts: [['auto', '跟随系统'], ['zh', '中文'], ['en', 'EN']] },
    { k: 'accent', tab: 'appearance', label: '强调色倾向', csel: true, opts: ACCENT_OPTS },
    { k: 'customCss', tab: 'appearance', label: 'custom.css 热重载', bool: true, daemon: true },

    { k: 'motion', tab: 'fx', label: '动效档位', opts: [['off', '关闭'], ['subtle', '克制'], ['full', '完整']] },
    { k: 'ambient', tab: 'fx', label: '光效强度', opts: [['0', '0%'], ['35', '35%'], ['70', '70%'], ['100', '100%']] },
    { k: 'beam', tab: 'fx', label: '输入框流光', opts: [['off', '关闭'], ['theme', '跟随主题'], ['quota', '配额色彩']] },
    { k: 'rim', tab: 'fx', label: '边框辉光', opts: [['off', '关闭'], ['prism', '棱镜'], ['theme', '跟随主题']] },
    { k: 'vialMode', tab: 'fx', label: '试管卡片', opts: [['vial', '光学试管'], ['bar', '紧凑进度条']] },
    { k: 'layer', tab: 'fx', label: '浮层层级', opts: [['top', '始终置顶'], ['normal', '跟随层级']] },

    { k: 'statsPanel', tab: 'modules', label: '统计面板', opts: [['show', '显示'], ['pebble', '收成珠子'], ['hide', '隐藏']] },
    { k: 'quotaMode', tab: 'modules', label: '额度计数', opts: [['used', '已用正计'], ['remaining', '剩余倒计']] },
    { k: 'effortBar', tab: 'modules', label: '推理档位条', bool: true },
    { k: 'peakBadge', tab: 'modules', label: '峰谷徽标', bool: true, daemon: true },
    { k: 'unreadBadge', tab: 'modules', label: '后台未读标题', bool: true, daemon: true },
    { k: 'sandboxSync', tab: 'modules', label: '沙盒主题同步', bool: true, daemon: true },
    { k: 'omniModule', tab: 'modules', label: 'Omni 链接激活', bool: true, daemon: true },
    { k: 'linkTarget', tab: 'modules', label: '链接打开方式', opts: [['panel', '右侧内置面板'], ['external', '系统浏览器']] },
    { k: 'foldMin', tab: 'modules', label: '代码折叠阈值', steps: true },

    { k: 'subMode', tab: 'thought', label: '字幕模式', opts: [['off', '关闭'], ['bilingual', '双语对照'], ['immersive', '沉浸译文']] },
    { k: 'engine', tab: 'thought', label: '翻译引擎', opts: [['mt', '机器翻译'], ['glm', 'GLM 润色']] },
    { k: 'glmModel', tab: 'thought', label: 'GLM 字幕模型', csel: true, daemon: true, opts: [
      ['glm-5.3-flash', 'glm-5.3-flash（默认）'],
      ['glm-4.7-flash', 'glm-4.7-flash'],
      ['glm-4.5-air', 'glm-4.5-air'],
    ] },
    { k: 'diag', tab: 'thought', label: '通道诊断', special: true },
  ];

  var card, consEl, backdrop, drawer, toastEl, toastTimer = 0;

  /* ---------- 状态持久化（sessionStorage 三页共用） ---------- */

  function save() {
    try { sessionStorage.setItem(LS_KEY, JSON.stringify({ s: S, ui: UI })); } catch (e) { /* 隐私模式等 */ }
  }
  function loadSaved() {
    try {
      var raw = sessionStorage.getItem(LS_KEY);
      if (!raw) return;
      var m = JSON.parse(raw);
      if (m && m.s) S = Object.assign({}, DEFAULTS, m.s);
      if (m && m.ui) UI = Object.assign(UI, m.ui);
    } catch (e) { /* 损坏的快照直接回落默认 */ }
  }

  /* ---------- 控件形态解析 ---------- */

  function controlKind(r) {
    if (r.steps) return 'steps';
    if (r.special) return 'diag';
    if (r.bool) return 'switch';
    if (OPT === 'a') return 'select';       // A：一律原生下拉
    if (OPT === 'b') return 'seg';          // B：一律分段胶囊
    if (r.csel) return 'select';            // C：长列表回退原生下拉
    return r.opts.length === 2 ? 'dual' : 'seg'; // C：2 值双段开关 / 3~4 值胶囊
  }

  /* ---------- HTML 构建 ---------- */

  function optionsHtml(opts) {
    return opts.map(function (o) { return '<option value="' + o[0] + '">' + o[1] + '</option>'; }).join('');
  }

  function controlHtml(r) {
    var kind = controlKind(r);
    if (kind === 'steps') {
      return '<span class="zp-sc-steps">' +
        '<button type="button" class="zp-sc-step" data-step="-1" aria-label="减小折叠阈值">&minus;</button>' +
        '<span class="zp-sc-fmin" id="zp-sc-fmin-val">' + S.foldMin + 'px</span>' +
        '<button type="button" class="zp-sc-step" data-step="1" aria-label="增大折叠阈值">+</button>' +
        '</span>';
    }
    if (kind === 'diag') {
      return '<span class="zp-sc-diag">' +
        '<span class="zp-sc-diagstat" id="zp-sc-diagstat">24h 128 次 · 成功率 98.4% · P50 820ms</span>' +
        '<button type="button" class="zp-sc-pillbtn" id="zp-sc-diagbtn">一键检测</button>' +
        '</span>';
    }
    if (kind === 'switch') {
      return '<input type="checkbox" class="zp-sc-sw" data-k="' + r.k + '" aria-label="' + r.label + '" />';
    }
    if (kind === 'select') {
      // C 方案的强调色行保留原生下拉，但在控件内补一枚当前色点（呼应「带色点」）
      var dot = (OPT === 'c' && r.k === 'accent')
        ? '<i class="dot" data-accent-dot style="background:' + ACCENT_DOT[S.accent] + '"></i>' : '';
      var wrapCls = dot ? 'zp-sc-selwrap has-dot' : 'zp-sc-selwrap';
      return '<span class="' + wrapCls + '">' + dot +
        '<select class="zp-sc-sel" data-k="' + r.k + '" aria-label="' + r.label + '">' +
        optionsHtml(r.opts) + '</select></span>';
    }
    if (kind === 'dual') {
      var btns = r.opts.map(function (o) {
        return '<button type="button" data-v="' + o[0] + '" aria-pressed="false">' + o[1] + '</button>';
      }).join('');
      return '<span class="zp-sc-dual" data-k="' + r.k + '" role="group" aria-label="' + r.label +
        '" data-active="0">' + btns + '</span>';
    }
    var segs = r.opts.map(function (o) {
      var d = r.k === 'accent' ? '<i class="dot" style="background:' + ACCENT_DOT[o[0]] + '"></i>' : '';
      return '<button type="button" data-v="' + o[0] + '" aria-pressed="false">' + d + o[1] + '</button>';
    }).join('');
    return '<span class="zp-sc-seg" data-k="' + r.k + '" role="group" aria-label="' + r.label + '">' + segs + '</span>';
  }

  function rowHtml(r) {
    return '<div class="zp-sc-row" data-row="' + r.k + '">' +
      '<div class="zp-sc-rowmain"><div class="zp-sc-lab">' + r.label +
      (r.daemon ? '<span class="zp-sc-micro">daemon</span>' : '') + '</div>' +
      '<div class="zp-sc-dsc" data-dsc="' + r.k + '"></div></div>' +
      controlHtml(r) + '</div>';
  }

  function cfgHtml() {
    return '<div class="zp-sc-cfg">' +
      '<div class="zp-sc-lab">配置备份与重置</div>' +
      '<div class="zp-sc-dsc">导出仅含白名单偏好键；daemon 键经配置桥写回 config.json（0600）。</div>' +
      '<div class="zp-sc-cfgbar">' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="export">导出配置 JSON</button>' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="import">导入恢复</button>' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="reset">恢复默认</button>' +
      '</div></div>';
  }

  function aboutHtml() {
    return '<div class="zp-sc-about">' +
      '<div><b>PRISM v' + PRISM_VERSION + '</b> · 构建 <code>' + BUILD_HASH + '</code> · launchd 常驻 + CDP 注入</div>' +
      '<div>仓库 <span class="zp-sc-link" data-link="repo">Acfufu/zcode-prism</span>' +
      ' · 文档 <span class="zp-sc-link" data-link="doc">README.md</span></div>' +
      '<div>许可 GPL-3.0 · 净室实现，仅研读上游公开机制，不含其任何代码</div>' +
      '<div>致谢 上游 Obsidian Prism 设置中心提供的交互参考</div>' +
      '</div>';
  }

  function groupsHtml() {
    var out = '';
    Object.keys(GROUP_TITLES).forEach(function (g) {
      out += '<section class="zp-sc-group" data-group="' + g + '">' +
        '<div class="zp-sc-group-t">' + GROUP_TITLES[g] + '</div>';
      if (g === 'config') {
        out += cfgHtml() + aboutHtml();
      } else {
        ROWS.forEach(function (r) { if (r.tab === g) out += rowHtml(r); });
      }
      out += '</section>';
    });
    return out;
  }

  function renderCard() {
    var tabs = TABS.map(function (t) {
      return '<button type="button" class="zp-sc-tab" role="tab" data-tab="' + t[0] +
        '" aria-selected="false" tabindex="-1">' + t[1] + '</button>';
    }).join('');
    var pills = Object.keys(PRESETS).map(function (p) {
      return '<button type="button" class="zp-sc-pill" data-preset="' + p + '">' + PRESETS[p].label + '</button>';
    }).join('');
    card.innerHTML =
      '<div class="zp-sc-head" role="button" tabindex="0" aria-expanded="true">' +
      '<span class="zp-sc-gem">◆</span><span class="zp-sc-title">PRISM</span>' +
      '<span class="zp-sc-ver">v' + PRISM_VERSION + '</span>' +
      '<span class="zp-sc-sum" id="zp-sc-sum"></span>' +
      '<span class="zp-sc-chev" aria-hidden="true"></span></div>' +
      '<div class="zp-sc-body">' +
      '<div class="zp-sc-desc">PRISM 光学增强偏好，寄生挂载于宿主「外观」设置节尾部；以下控件仅影响 PRISM 自有组件。</div>' +
      '<div class="zp-sc-presets"><span class="zp-sc-plab">场景预设</span>' + pills + '</div>' +
      '<div class="zp-sc-tabs" role="tablist" aria-label="PRISM 设置页签">' + tabs + '</div>' +
      groupsHtml() +
      '</div>';
  }

  /* ---------- 交互 ---------- */

  function rowEl(k) { return card.querySelector('.zp-sc-row[data-row="' + k + '"]'); }

  function setDesc(k, text, warn) {
    var el = card.querySelector('[data-dsc="' + k + '"]');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('zp-sc-warn', !!warn);
  }

  function toggleFold() {
    UI.card = UI.card === 'open' ? 'folded' : 'open';
    syncCardState();
    syncConsole();
    save();
  }

  function setVal(k, v) {
    if (!(k in S)) return;
    S[k] = v;
    syncAll();
    save();
  }

  function bumpFold(dir) {
    S.foldMin = Math.min(FOLD_MAX, Math.max(FOLD_MIN, S.foldMin + dir * FOLD_STEP));
    syncAll();
    save();
  }

  function applyPreset(name) {
    var p = PRESETS[name];
    if (!p) return;
    Object.assign(S, p.patch);
    syncAll();
    save();
    toast('已应用场景预设「' + p.label + '」');
  }

  function setTab(t) {
    UI.tab = t;
    syncTabs();
    save();
  }

  function setHost(host, mode) {
    UI.host = host;
    UI.hostMode = mode;
    document.documentElement.setAttribute('data-host-theme', host);
    syncConsole();
    syncAll();
    save();
  }

  function setWidth(w) {
    UI.width = w;
    document.body.setAttribute('data-width', w);
    syncConsole();
    save();
  }

  function runDiag() {
    var btn = card.querySelector('#zp-sc-diagbtn');
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    var old = btn.textContent;
    btn.textContent = '检测中…';
    setTimeout(function () {
      btn.disabled = false;
      btn.textContent = old;
      toast('网关连通正常 · 通道延迟 42ms（模拟数据）');
    }, 700);
  }

  function doCfg(action) {
    if (action === 'export') { openDrawer(); return; }
    if (action === 'import') {
      toast('模拟导入：已应用 14 个合法键，白名单外与非法值已丢弃');
      return;
    }
    if (action === 'reset') {
      S = Object.assign({}, DEFAULTS);
      syncAll();
      save();
      toast('已恢复默认配置（daemon 键经配置桥写回生效）');
    }
  }

  function onCardClick(e) {
    var t = e.target;
    if (t.closest('.zp-sc-head')) { toggleFold(); return; }
    var pill = t.closest('.zp-sc-presets .zp-sc-pill');
    if (pill) { applyPreset(pill.getAttribute('data-preset')); return; }
    var tab = t.closest('.zp-sc-tab');
    if (tab) { setTab(tab.getAttribute('data-tab')); return; }
    var optBtn = t.closest('.zp-sc-seg button, .zp-sc-dual button');
    if (optBtn) {
      var wrap = optBtn.closest('[data-k]');
      if (wrap) setVal(wrap.getAttribute('data-k'), optBtn.getAttribute('data-v'));
      return;
    }
    var step = t.closest('.zp-sc-step');
    if (step && !step.disabled) { bumpFold(parseInt(step.getAttribute('data-step'), 10)); return; }
    if (t.closest('#zp-sc-diagbtn')) { runDiag(); return; }
    var cfg = t.closest('[data-cfg]');
    if (cfg) { doCfg(cfg.getAttribute('data-cfg')); return; }
    var link = t.closest('[data-link]');
    if (link) toast('原型环境不外跳：' + link.textContent);
  }

  function onCardChange(e) {
    var el = e.target;
    if (el.classList.contains('zp-sc-sel')) setVal(el.getAttribute('data-k'), el.value);
    else if (el.classList.contains('zp-sc-sw')) setVal(el.getAttribute('data-k'), el.checked);
  }

  function onCardKeydown(e) {
    var key = e.key;
    if (e.target.closest('.zp-sc-head') && (key === 'Enter' || key === ' ')) {
      e.preventDefault();
      toggleFold();
      return;
    }
    if (e.target.classList.contains('zp-sc-tab') && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      e.preventDefault();
      var dir = key === 'ArrowRight' ? 1 : -1;
      var keys = TABS.map(function (t) { return t[0]; });
      var i = keys.indexOf(UI.tab);
      var next = TABS[(i + dir + TABS.length) % TABS.length];
      setTab(next[0]);
      var btn = card.querySelector('.zp-sc-tab[data-tab="' + next[0] + '"]');
      if (btn) btn.focus();
    }
  }

  function wireCard() {
    card.addEventListener('click', onCardClick);
    card.addEventListener('change', onCardChange);
    card.addEventListener('keydown', onCardKeydown);
  }

  /* ---------- 同步（值 / 元信息） ---------- */

  function syncRow(r) {
    var kind = controlKind(r);
    if (kind === 'select') {
      var sel = card.querySelector('select[data-k="' + r.k + '"]');
      if (sel && sel.value !== String(S[r.k])) sel.value = String(S[r.k]);
      if (r.k === 'accent') {
        var dot = card.querySelector('[data-accent-dot]');
        if (dot) dot.style.background = ACCENT_DOT[S.accent];
      }
      return;
    }
    if (kind === 'switch') {
      var sw = card.querySelector('input[data-k="' + r.k + '"]');
      if (sw) sw.checked = !!S[r.k];
      return;
    }
    if (kind === 'seg' || kind === 'dual') {
      var wrap = card.querySelector('[data-k="' + r.k + '"]');
      if (!wrap) return;
      var cur = String(S[r.k]);
      wrap.querySelectorAll('button').forEach(function (b) {
        b.setAttribute('aria-pressed', b.getAttribute('data-v') === cur ? 'true' : 'false');
      });
      if (kind === 'dual') {
        var idx = 0;
        r.opts.forEach(function (o, i) { if (o[0] === cur) idx = i; });
        wrap.setAttribute('data-active', String(idx));
      }
      return;
    }
    if (kind === 'steps') {
      var val = card.querySelector('#zp-sc-fmin-val');
      if (val) val.textContent = S.foldMin + 'px';
      var dec = card.querySelector('[data-step="-1"]');
      var inc = card.querySelector('[data-step="1"]');
      if (dec) dec.disabled = S.foldMin <= FOLD_MIN;
      if (inc) inc.disabled = S.foldMin >= FOLD_MAX;
    }
    /* diag 行为纯按钮，无值可同步 */
  }

  function syncTabs() {
    card.querySelectorAll('.zp-sc-tab').forEach(function (b) {
      b.setAttribute('aria-selected', b.getAttribute('data-tab') === UI.tab ? 'true' : 'false');
    });
    card.querySelectorAll('.zp-sc-group').forEach(function (g) {
      g.hidden = !(UI.tab === 'all' || g.getAttribute('data-group') === UI.tab);
    });
  }

  function syncCardState() {
    var folded = UI.card === 'folded';
    card.classList.toggle('zp-sc-folded', folded);
    var head = card.querySelector('.zp-sc-head');
    if (head) head.setAttribute('aria-expanded', folded ? 'false' : 'true');
  }

  function syncMeta() {
    /* 1. 折叠摘要：主题 · 动效 · 光效 */
    var sum = card.querySelector('#zp-sc-sum');
    var scope = UI.host === 'dark' ? S.darkScope : S.lightScope;
    var motionZh = S.motion === 'off' ? '关闭' : (S.motion === 'subtle' ? '克制' : '完整');
    var fx = S.beam !== 'off' && S.rim !== 'off' ? '流光+边框'
      : (S.beam !== 'off' ? '流光' : (S.rim !== 'off' ? '边框' : '静默'));
    if (sum) sum.textContent = SCOPE_ZH[scope] + ' · ' + motionZh + ' · ' + fx;

    /* 2. 场景预设高亮：全键精确匹配才亮 */
    card.querySelectorAll('.zp-sc-presets .zp-sc-pill').forEach(function (p) {
      var pre = PRESETS[p.getAttribute('data-preset')];
      var on = !!pre && Object.keys(pre.patch).every(function (k) {
        return String(S[k]) === String(pre.patch[k]);
      });
      p.classList.toggle('zp-sc-on', on);
    });

    /* 3. 联动置灰（只降透明度不禁点） */
    rowEl('linkTarget').classList.toggle('zp-sc-dim', !S.omniModule);
    rowEl('engine').classList.toggle('zp-sc-dim', S.subMode === 'off');

    /* 4. 动态描述：深色宿主 → 浅色主题行高亮提示 */
    ROWS.forEach(function (r) {
      if (r.k === 'lightScope') setDesc(r.k, UI.host === 'dark' ? LIGHT_WARN : DESC[r.k], UI.host === 'dark');
      else setDesc(r.k, DESC[r.k], false);
    });

    /* 5. 品牌色内联覆写：强调色倾向 > 当前作用域预设 > 宿主原生 */
    var brand = null;
    if (S.accent !== 'follow') {
      var ab = ACCENT_BRAND[S.accent];
      brand = typeof ab === 'string' ? ab : ab[UI.host];
    } else if (scope !== 'none') {
      brand = SCOPE_BRAND[scope][UI.host];
    }
    if (brand) {
      card.style.setProperty('--color-brand', brand);
      card.style.setProperty('--color-input-border-focused', brand);
    } else {
      card.style.removeProperty('--color-brand');
      card.style.removeProperty('--color-input-border-focused');
    }

    /* 6. 宿主「外观模式」选择框回显 */
    var hap = document.getElementById('sp-host-appearance');
    if (hap && hap.value !== UI.hostMode) hap.value = UI.hostMode;
  }

  function syncAll() {
    ROWS.forEach(syncRow);
    syncMeta();
  }

  /* ---------- 导出抽屉（白名单脱敏 JSON） ---------- */

  function buildExportJson() {
    var settings = {
      '__zprism-theme-scopes': { dark: S.darkScope, light: S.lightScope },
      '__zprism-lang': S.lang,
      '__zprism-accent': S.accent,
      '__zprism-motion': S.motion,
      '__zprism-ambient': S.ambient,
      '__zprism-beam': S.beam,
      '__zprism-rim': S.rim,
      '__zprism-vial-mode': S.vialMode,
      '__zprism-layer': S.layer,
      '__zprism-stats-panel': S.statsPanel,
      '__zprism-quota-mode': S.quotaMode,
      '__zprism-wb-foldmin': S.foldMin,
      '__zprism-thought-mode': S.subMode,
      '__zprism-thought-engine': S.engine,
      '__zprism-thought-model': S.glmModel,
      '__zprism-effort-bar': S.effortBar,
    };
    var configBridge = {
      customCss: S.customCss,
      mcpIframe: S.sandboxSync,
      peakBadge: S.peakBadge,
      unreadBadge: S.unreadBadge,
      omniModule: S.omniModule,
    };
    return JSON.stringify({
      schema: 'zcode-prism-settings-v1',
      version: PRISM_VERSION,
      exportedAt: new Date().toISOString(),
      settings: settings,
      configBridge: configBridge,
    }, null, 2);
  }

  function openDrawer() {
    drawer.querySelector('#sp-export-code').textContent = buildExportJson();
    backdrop.classList.add('open');
    drawer.classList.add('open');
  }

  function closeDrawer() {
    backdrop.classList.remove('open');
    drawer.classList.remove('open');
  }

  function buildDrawer() {
    backdrop = document.createElement('div');
    backdrop.id = 'sp-backdrop';
    drawer = document.createElement('div');
    drawer.id = 'sp-drawer';
    drawer.innerHTML =
      '<div class="d-head"><b>导出配置 · 脱敏预览</b>' +
      '<button type="button" class="zp-sc-pillbtn" data-dclose>关闭</button></div>' +
      '<pre class="d-pre"><code id="sp-export-code"></code></pre>' +
      '<div class="d-note">白名单导出：仅偏好键（localStorage）与 daemon 桥键（config.json）。' +
      '绝不含 token、Omni 网关元数据、草稿正文与思考译文缓存。</div>';
    document.body.appendChild(backdrop);
    document.body.appendChild(drawer);
    backdrop.addEventListener('click', closeDrawer);
    drawer.querySelector('[data-dclose]').addEventListener('click', closeDrawer);
  }

  /* ---------- Toast ---------- */

  function buildToast() {
    toastEl = document.createElement('div');
    toastEl.id = 'sp-toast';
    document.body.appendChild(toastEl);
  }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2600);
  }

  /* ---------- 浮动预览控制台 ---------- */

  function buildConsole() {
    consEl = document.createElement('div');
    consEl.id = 'sp-console';
    consEl.innerHTML =
      '<div class="c-head"><span class="c-gem">◆</span>PRISM 设置预览 · 方案 <span class="c-opt">' +
      OPT.toUpperCase() + '</span><span class="c-fold" role="button" tabindex="0">收起</span></div>' +
      '<div class="c-body">' +
      '<div class="c-row"><span class="k">方案</span><span class="sp-seg">' +
      '<a href="option-a.html" data-opt="a">A 原生融合</a>' +
      '<a href="option-b.html" data-opt="b">B 分段胶囊</a>' +
      '<a href="option-c.html" data-opt="c">C 混合排版</a></span></div>' +
      '<div class="c-row"><span class="k">主题</span><span class="sp-seg">' +
      '<button type="button" data-host="dark">深色</button>' +
      '<button type="button" data-host="light">浅色</button></span></div>' +
      '<div class="c-row"><span class="k">宽度</span><span class="sp-seg">' +
      '<button type="button" data-width="std">标准 896px</button>' +
      '<button type="button" data-width="narrow">窄列 760px</button></span></div>' +
      '<div class="c-row"><span class="k">卡片</span><span class="sp-seg">' +
      '<button type="button" data-card="open">展开</button>' +
      '<button type="button" data-card="fold">折叠</button></span></div>' +
      '<div class="c-note">状态经 sessionStorage 在 A/B/C 三页间同步；原型专用，不属于 app/ 交付物。</div>' +
      '</div>';
    document.body.appendChild(consEl);
    consEl.addEventListener('click', function (e) {
      var t = e.target;
      if (t.closest('.c-fold')) {
        UI.console = UI.console === 'open' ? 'folded' : 'open';
        syncConsole();
        save();
        return;
      }
      var host = t.closest('[data-host]');
      if (host) { setHost(host.getAttribute('data-host'), host.getAttribute('data-host')); return; }
      var w = t.closest('[data-width]');
      if (w) { setWidth(w.getAttribute('data-width')); return; }
      var c = t.closest('[data-card]');
      if (c) { UI.card = c.getAttribute('data-card'); syncCardState(); syncConsole(); save(); }
      /* 方案直达 <a data-opt> 放行默认跳转：save() 已在每次变更时落盘 */
    });
    consEl.addEventListener('keydown', function (e) {
      var fold = e.target.closest('.c-fold');
      if (fold && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        UI.console = UI.console === 'open' ? 'folded' : 'open';
        syncConsole();
        save();
      }
    });
    save(); // 跳转前确保快照最新
  }

  function syncConsole() {
    consEl.classList.toggle('folded', UI.console === 'folded');
    var foldBtn = consEl.querySelector('.c-fold');
    if (foldBtn) foldBtn.textContent = UI.console === 'open' ? '收起' : '展开';
    mark('data-opt', OPT);
    mark('data-host', UI.host);
    mark('data-width', UI.width);
    mark('data-card', UI.card);
    function mark(attr, val) {
      consEl.querySelectorAll('[' + attr + ']').forEach(function (el) {
        el.classList.toggle('on', el.getAttribute(attr) === val);
      });
    }
  }

  /* ---------- 宿主语境联动 ---------- */

  function wireHost() {
    var hap = document.getElementById('sp-host-appearance');
    if (hap) hap.addEventListener('change', function () {
      if (hap.value === 'system') {
        UI.hostMode = 'system';
        syncAll();
        save();
        toast('跟随系统：原型保持当前主题观感');
      } else {
        setHost(hap.value, hap.value);
      }
    });
    ['sp-host-zoom', 'sp-host-fontsize'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('change', function () { toast('宿主设置卡仅为语境模拟，改动不落盘'); });
    });
    var liga = document.getElementById('sp-host-liga');
    if (liga) liga.addEventListener('change', function () { toast('宿主设置卡仅为语境模拟，改动不落盘'); });
    document.querySelectorAll('.sp-nav-i').forEach(function (n) {
      n.addEventListener('click', function () {
        if (!n.classList.contains('on')) toast('原型仅模拟「外观」设置节，其余页签未实现');
      });
    });
  }

  /* ---------- 启动 ---------- */

  function init() {
    card = document.getElementById('zprism-settings-card');
    if (!card) return;
    loadSaved();
    document.documentElement.setAttribute('data-host-theme', UI.host);
    document.body.setAttribute('data-width', UI.width);
    buildConsole();
    buildDrawer();
    buildToast();
    renderCard();
    syncCardState();
    wireCard();
    wireHost();
    syncTabs();
    syncAll();
    syncConsole();
    save();
  }

  init();
})();
