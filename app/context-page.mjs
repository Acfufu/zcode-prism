// context-page.mjs — standalone Omni Context Inspector HTML page (P2).
// Served at GET /context?sessionId=sess_... by omni.mjs; runs inside
// #zprism-omni-panel iframe or external browser with strict CSP, live
// theme sync (zp-omni-hello / zp-omni-sync), and on-demand pagination.
// Zero external dependencies.

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function embedJson(val) {
  return JSON.stringify(val)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const CONTEXT_PAGE_CSS = `
:root {
  color-scheme: dark;
  --bg: #0c120f;
  --card: #121b17;
  --content: #16211c;
  --border: #24352d;
  --fg: #e2ece7;
  --muted: #8ca197;
  --brand: #2dd4bf;
  --brand-fg: #071410;
  --warn: #f59e0b;
  --err: #ef4444;
  --ok: #22c55e;
  --c-system: #38bdf8;
  --c-schemas: #a78bfa;
  --c-user: #2dd4bf;
  --c-assistant: #60a5fa;
  --c-tool: #f59e0b;
}
html[data-wb-theme='light'] {
  color-scheme: light;
  --bg: #f3f7f5;
  --card: #ffffff;
  --content: #eaf2ee;
  --border: #cdded5;
  --fg: #1b2822;
  --muted: #5a7065;
  --brand: #0f766e;
  --brand-fg: #ffffff;
  --warn: #d97706;
  --err: #dc2626;
  --ok: #16a34a;
  --c-system: #0284c7;
  --c-schemas: #7c3aed;
  --c-user: #0f766e;
  --c-assistant: #2563eb;
  --c-tool: #d97706;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font: 12.5px/1.5 -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', sans-serif;
  font-variant-numeric: tabular-nums;
}
code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.wrap { max-width: 1360px; margin: 0 auto; padding: 12px; display: grid; gap: 10px; }
.topbar {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
  padding: 9px 12px; border-radius: 12px; background: var(--card); border: 1px solid var(--border);
}
.stepbar { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.stepgrp {
  display: inline-flex; align-items: center; border: 1px solid var(--border);
  border-radius: 8px; background: var(--content); overflow: hidden;
}
.stepgrp button, .btn {
  border: 0; background: transparent; color: var(--fg); cursor: pointer;
  padding: 5px 10px; font: 600 12px/1.2 inherit;
}
.stepgrp button:hover, .btn:hover { background: color-mix(in srgb, var(--fg) 8%, transparent); }
.stepgrp button:disabled { opacity: .4; cursor: default; }
.stepgrp select, .sel {
  border: 0; background: transparent; color: var(--fg); padding: 5px 8px;
  font: 600 12px/1.2 inherit; outline: none; max-width: 280px; cursor: pointer;
}
.sel {
  background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 4px 8px;
}
.pill {
  display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px;
  font-size: 11.5px; font-weight: 600; border: 1px solid var(--border); background: var(--content);
  color: var(--muted);
}
.pill.ok { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 35%, transparent); background: color-mix(in srgb, var(--ok) 11%, transparent); }
.pill.brand { color: var(--brand); border-color: color-mix(in srgb, var(--brand) 38%, transparent); background: color-mix(in srgb, var(--brand) 12%, transparent); cursor: pointer; }
.pill.warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 38%, transparent); background: color-mix(in srgb, var(--warn) 12%, transparent); }
.pill.err { color: var(--err); border-color: color-mix(in srgb, var(--err) 38%, transparent); background: color-mix(in srgb, var(--err) 12%, transparent); }
.banner {
  padding: 8px 12px; border-radius: 10px; font-size: 12px;
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
  border: 1px solid color-mix(in srgb, var(--warn) 35%, transparent);
  background: color-mix(in srgb, var(--warn) 11%, transparent);
}
.grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
@media (min-width: 960px) { .grid { grid-template-columns: 5fr 7fr; align-items: start; } }
.col { display: grid; gap: 10px; min-width: 0; }
.card {
  background: var(--card); border: 1px solid var(--border); border-radius: 12px;
  padding: 12px; display: grid; gap: 10px; min-width: 0;
}
.chead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.ctitle { font-size: 13px; font-weight: 700; }
.muted { color: var(--muted); }
.big { font-size: 20px; font-weight: 800; letter-spacing: -.01em; }
.bar {
  height: 11px; border-radius: 999px; background: var(--content); border: 1px solid var(--border);
  overflow: hidden; display: flex;
}
.barseg { height: 100%; transition: opacity .15s ease; }
.hatch {
  background-image: repeating-linear-gradient(
    -45deg,
    color-mix(in srgb, var(--fg) 26%, transparent) 0 4px,
    color-mix(in srgb, var(--fg) 7%, transparent) 4px 8px
  );
}
.legend { display: flex; flex-wrap: wrap; gap: 6px 12px; font-size: 12px; }
.legbtn {
  border: 0; background: transparent; color: var(--fg); padding: 0; cursor: pointer;
  display: inline-flex; align-items: center; gap: 6px; font: inherit;
}
.legbtn:hover { text-decoration: underline; }
.dot { width: 9px; height: 9px; border-radius: 50%; flex: none; }
.brief {
  border-top: 1px solid var(--border); padding-top: 8px; display: grid; gap: 5px; font-size: 12px;
}
.brow { display: grid; grid-template-columns: 42px minmax(0, 1fr); gap: 8px; align-items: baseline; }
.inlist { display: flex; flex-wrap: wrap; gap: 5px; min-width: 0; }
.chip {
  border: 1px solid var(--border); background: var(--content); color: var(--fg);
  border-radius: 7px; padding: 2px 7px; font: inherit; font-size: 11.5px; cursor: pointer;
  max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.chip:hover { border-color: var(--brand); }
.segsw {
  display: inline-flex; border: 1px solid var(--border); border-radius: 8px;
  background: var(--content); padding: 2px; gap: 2px;
}
.segsw button {
  border: 0; background: transparent; color: var(--muted); cursor: pointer;
  border-radius: 6px; padding: 3px 9px; font: 600 11.5px/1.2 inherit;
}
.segsw button.on { background: var(--brand); color: var(--brand-fg); }
.searchwrap { position: relative; display: inline-flex; align-items: center; }
.search {
  background: var(--content); border: 1px solid var(--border); color: var(--fg);
  border-radius: 8px; padding: 5px 24px 5px 9px; font: 12px inherit; outline: none; min-width: 170px;
}
.search:focus { border-color: var(--brand); }
.sclear {
  position: absolute; right: 5px; border: 0; background: transparent; color: var(--muted);
  cursor: pointer; font-size: 12px; padding: 2px;
}
.catbox { border: 1px solid var(--border); border-radius: 10px; background: var(--content); overflow: hidden; }
.cathead {
  width: 100%; border: 0; background: transparent; color: var(--fg); cursor: pointer;
  padding: 8px 10px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 8px; font: inherit; text-align: left;
}
.cathead:hover { background: color-mix(in srgb, var(--fg) 4%, transparent); }
.catleft, .catright { display: inline-flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.catrows { border-top: 1px solid var(--border); background: var(--card); }
.schbar {
  padding: 6px 10px; border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--warn) 8%, transparent);
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; font-size: 11.5px;
}
.itembtn {
  width: 100%; border: 0; border-top: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
  background: transparent; color: var(--fg); cursor: pointer; padding: 7px 10px;
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
  font: inherit; text-align: left;
}
.itembtn:first-child { border-top: 0; }
.itembtn:hover { background: color-mix(in srgb, var(--fg) 4%, transparent); }
.itembtn.removed { opacity: .62; }
.itembtn.removed .ititle { text-decoration: line-through; }
.ititle { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.imeta { display: inline-flex; align-items: center; gap: 6px; flex: none; }
.detail {
  padding: 9px 10px; border-top: 1px solid var(--border); background: var(--content);
  display: grid; gap: 8px;
}
.arggrid {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 6px;
  padding: 8px; border-radius: 8px; background: var(--card); border: 1px solid var(--border); font-size: 11.5px;
}
.prebox {
  margin: 0; padding: 9px; border-radius: 8px; background: var(--card); border: 1px solid var(--border);
  font-size: 11.5px; line-height: 1.45; white-space: pre-wrap; word-break: break-word;
  max-height: 300px; overflow: auto;
}
.dim { opacity: .28 !important; }
.empty {
  padding: 20px; text-align: center; color: var(--muted); border: 1px dashed var(--border);
  border-radius: 10px; background: var(--content);
}
.svgwrap { width: 100%; overflow-x: auto; }
svg { display: block; width: 100%; min-width: 300px; height: auto; }
.evcard {
  width: 100%; border: 1px solid var(--border); background: var(--content); color: var(--fg);
  border-radius: 10px; padding: 8px 10px; text-align: left; cursor: pointer; display: grid; gap: 3px; font: inherit;
}
.evcard:hover, .evcard.on { border-color: var(--brand); }
.cmpdrawer {
  padding: 10px; border-radius: 10px; border: 1px solid color-mix(in srgb, var(--warn) 36%, transparent);
  background: color-mix(in srgb, var(--warn) 9%, transparent); display: grid; gap: 6px;
}
.cmprow {
  display: flex; justify-content: space-between; gap: 8px; padding: 5px 8px;
  border-radius: 7px; background: var(--card); border: 1px solid var(--border); font-size: 11.5px;
}
`;

const CONTEXT_PAGE_JS = `
'use strict';
var INIT = %%INIT%%;

var CATS = [
  { id: 'system',    name: '系统指令', color: 'var(--c-system)' },
  { id: 'schemas',   name: '工具定义', color: 'var(--c-schemas)' },
  { id: 'user',      name: '用户消息', color: 'var(--c-user)' },
  { id: 'assistant', name: '助手消息', color: 'var(--c-assistant)' },
  { id: 'tool',      name: '工具结果', color: 'var(--c-tool)' }
];

var state = {
  summary: null,
  detail: null,
  events: null,
  stepId: null,
  followLatest: true,
  newerCount: 0,
  baselineId: 'prevStep',
  mode: 'all', // 'all' | 'changes'
  filter: '',
  schemaSort: 'size', // 'size' | 'calls' | 'name'
  trendMode: 'total', // 'total' | 'delta'
  adaptive: false,
  hoverCat: null,
  openCats: { system: false, schemas: true, user: true, assistant: true, tool: true },
  expandedId: null,
  itemCache: {}, // key -> item detail
  subView: 'readable', // 'readable' | 'diff' | 'raw'
  bodySearch: '',
  eventFocus: null, // null | { label, filterMcpOnly, highlightId }
  cmpDrawerOpen: false,
  cmpDrawerData: null,
  pollMs: 3000,
  lastSig: '',
};

function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>\"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
function fmtK(n) {
  if (n == null || !isFinite(n)) return '–';
  var sign = n < 0 ? '−' : '';
  var abs = Math.abs(n);
  if (abs >= 100000) return sign + Math.round(abs / 1000) + 'k';
  if (abs >= 1000) return sign + (abs / 1000).toFixed(1) + 'k';
  return sign + Math.round(abs);
}
function setTheme(theme) {
  document.documentElement.setAttribute('data-wb-theme', theme === 'light' ? 'light' : 'dark');
}
function apiUrl(path, params) {
  var q = ['sessionId=' + encodeURIComponent(INIT.sessionId)];
  for (var k in params) {
    if (params[k] != null && params[k] !== '') q.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
  }
  return INIT.gateway + path + '?' + q.join('&');
}
function apiGet(path, params) {
  return fetch(apiUrl(path, params), { headers: { 'x-zprism-token': INIT.token } })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
}

function userSelectingText() {
  try {
    var sel = window.getSelection();
    return Boolean(sel && !sel.isCollapsed && sel.toString().length > 0);
  } catch (e) { return false; }
}

function applyHoverDim() {
  var hc = state.hoverCat;
  document.querySelectorAll('[data-cat-el]').forEach(function (el) {
    el.classList.toggle('dim', Boolean(hc && el.getAttribute('data-cat-el') !== hc));
  });
  document.querySelectorAll('[data-trend-cat]').forEach(function (el) {
    var cid = el.getAttribute('data-trend-cat');
    el.setAttribute('fill-opacity', hc && cid !== hc ? '0.22' : '0.92');
  });
}

function renderTopBar() {
  var sum = state.summary;
  var steps = (sum && Array.isArray(sum.steps)) ? sum.steps : [];
  var aux = (sum && Array.isArray(sum.auxSteps)) ? sum.auxSteps : [];
  var curId = state.stepId || (sum && sum.latestStepId) || '';
  var idx = steps.findIndex(function (s) { return s.id === curId; });

  $('btn-prev').disabled = idx <= 0;
  $('btn-next').disabled = idx < 0 || idx >= steps.length - 1;

  var sel = $('step-select');
  var opts = steps.map(function (s) {
    return '<option value="' + esc(s.id) + '">' + esc(s.id + ' · T' + s.turn + ' · ' + fmtK(s.actual) + ' · ' + s.model.replace(/^.*\\//, '')) + '</option>';
  });
  if (aux.length) {
    opts.push('<option disabled>── 辅助请求 (不入趋势) ──</option>');
    for (var i = 0; i < aux.length; i++) {
      opts.push('<option value="' + esc(aux[i].id) + '">' + esc(aux[i].id + ' · ' + aux[i].querySource + ' · ' + fmtK(aux[i].actual)) + '</option>');
    }
  }
  sel.innerHTML = opts.join('') || '<option value="">无请求记录</option>';
  if (curId) sel.value = curId;

  var isLatest = Boolean(sum && sum.latestStepId && curId === sum.latestStepId);
  var fp = $('follow-pill');
  if (isLatest && state.followLatest) {
    fp.textContent = '● 跟随最新';
    fp.className = 'pill ok';
  } else {
    fp.textContent = state.expandedId ? '⏸ 阅读暂停跟随' : '⏸ 历史步骤';
    fp.className = 'pill';
  }
  var jb = $('btn-jump-latest');
  if (state.newerCount > 0 && !isLatest) {
    jb.style.display = '';
    jb.textContent = '跳回最新 (+' + state.newerCount + ' 个新请求)';
  } else if (!isLatest && sum && sum.latestStepId) {
    jb.style.display = '';
    jb.textContent = '跳回最新';
  } else {
    jb.style.display = 'none';
  }

  var det = state.detail && state.detail.step;
  $('meta-model').textContent = det ? det.model.replace(/^.*\\//, '') : '—';
  var rev = sum && sum.revert && sum.revert.active;
  $('meta-branch').textContent = rev ? '已回退分支' : '主分支 · 活跃';
  $('meta-branch').className = rev ? 'pill warn' : 'pill';
  $('tail-banner').style.display = (sum && sum.partial) ? 'flex' : 'none';
}

function renderOverview() {
  var d = state.detail;
  if (!d || !d.available || !d.step) {
    $('ov-card').innerHTML = '<div class="empty">当前会话尚无可用的 rollout 模型 I/O 记录</div>';
    return;
  }
  var s = d.step;
  var deltaTxt = s.delta == null
    ? (s.crossModel ? '跨模型切换' : '首步基线')
    : ((s.delta >= 0 ? '+' : '') + fmtK(s.delta) + ' 较上步');
  var deltaCls = s.crossModel ? 'warn' : (s.delta != null && s.delta < 0 ? 'ok' : '');

  var bks = s.buckets || {};
  var order = bks.unrecorded > 0
    ? [{ id: 'unrecorded', name: '更早消息(未记录)', hatch: true }, ...CATS]
    : CATS;
  var tot = 0;
  for (var i = 0; i < order.length; i++) tot += (bks[order[i].id] || 0);
  if (tot <= 0) tot = 1;

  var barHtml = order.map(function (c) {
    var v = bks[c.id] || 0;
    if (v <= 0) return '';
    var w = (v / tot) * 100;
    return '<div data-cat-el="' + c.id + '" class="barseg' + (c.hatch ? ' hatch' : '') + '" style="width:' +
      w.toFixed(2) + '%;' + (c.hatch ? '' : 'background:' + c.color) + '" title="' + esc(c.name + ': ' + fmtK(v)) + '"></div>';
  }).join('');

  var legHtml = order.map(function (c) {
    var v = bks[c.id] || 0;
    if (v <= 0) return '';
    var pct = ((v / tot) * 100).toFixed(1);
    return '<button type="button" class="legbtn" data-cat-el="' + c.id + '" data-cat-click="' + c.id + '">' +
      '<span class="dot' + (c.hatch ? ' hatch' : '') + '" style="' + (c.hatch ? '' : 'background:' + c.color) + '"></span>' +
      '<span>' + esc(c.name) + '</span>' +
      '<span class="muted">' + esc(fmtK(v) + ' (' + pct + '%)') + '</span></button>';
  }).join('');

  var br = d.brief || { turn: '—', added: [], reply: '—' };
  var inHtml = (br.added && br.added.length)
    ? br.added.map(function (a) {
        return '<button type="button" class="chip" data-open-id="' + esc(a.id) + '" data-open-cat="' + esc(a.cat) + '">' +
          esc(a.title) + ' <span class="muted">' + fmtK(a.tokens) + '</span></button>';
      }).join('')
    : '<span class="muted">无新增条目</span>';

  $('ov-card').innerHTML =
    '<div class="chead">' +
      '<div>' +
        '<div class="muted" style="font-size:11.5px">实际输入 (Provider 上报)</div>' +
        '<div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">' +
          '<span class="big">' + esc(fmtK(s.actual)) + '</span>' +
          '<span class="pill ' + deltaCls + '">' + esc(deltaTxt) + '</span>' +
          '<span class="pill brand">' + esc((s.partial ? '已记录 ' : '') + '实测 ' + s.measuredPct + '%') + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="muted" style="text-align:right;font-size:12px">' +
        '<div>输出 ' + esc(fmtK(s.output)) + ' · 缓存 ' + esc(s.cachePct.toFixed(1) + '%') + '</div>' +
        '<div>' + esc(s.isAux ? ('辅助: ' + s.querySource) : ('T' + s.turn + ' · ' + s.id)) + '</div>' +
      '</div>' +
    '</div>' +
    '<div class="bar">' + barHtml + '</div>' +
    '<div class="legend">' + legHtml + '</div>' +
    '<div class="brief">' +
      '<div class="brow"><span class="muted">本轮</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(br.turn) + '</span></div>' +
      '<div class="brow"><span class="muted">输入</span><div class="inlist">' + inHtml + '</div></div>' +
      '<div class="brow"><span class="muted">回复</span><span class="muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(br.reply) + '</span></div>' +
    '</div>';

  $('ov-card').querySelectorAll('[data-cat-el]').forEach(function (el) {
    el.addEventListener('mouseenter', function () { state.hoverCat = el.getAttribute('data-cat-el'); applyHoverDim(); });
    el.addEventListener('mouseleave', function () { state.hoverCat = null; applyHoverDim(); });
  });
  $('ov-card').querySelectorAll('[data-cat-click]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var cid = btn.getAttribute('data-cat-click');
      if (cid && cid !== 'unrecorded') {
        state.openCats[cid] = true;
        renderBrowser();
        var target = document.querySelector('[data-cat-box="' + cid + '"]');
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  });
  $('ov-card').querySelectorAll('[data-open-id]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var id = btn.getAttribute('data-open-id');
      var cat = btn.getAttribute('data-open-cat');
      if (cat) state.openCats[cat] = true;
      openItem(id);
    });
  });
}

function renderTrend() {
  var sum = state.summary;
  var steps = (sum && Array.isArray(sum.steps)) ? sum.steps : [];
  $('tr-tot').className = state.trendMode === 'total' ? 'on' : '';
  $('tr-del').className = state.trendMode === 'delta' ? 'on' : '';
  $('tr-adp').className = 'pill' + (state.adaptive ? ' brand' : '');
  if (!steps.length) {
    $('trend-svg').innerHTML = '';
    $('trend-info').textContent = '暂无主请求趋势数据';
    return;
  }

  var view = steps.slice(-30);
  var isDelta = state.trendMode === 'delta';
  var W = 460, H = 176, padL = 44, padR = 12, padT = 18, padB = 26;
  var plotW = W - padL - padR, plotH = H - padT - padB;
  var stepW = plotW / view.length;
  var barW = Math.max(4, Math.min(24, stepW * 0.62));

  var maxV = 1000, minV = 0;
  if (isDelta) {
    maxV = 1000; minV = -1000;
    for (var i = 0; i < view.length; i++) {
      var dv = view[i].delta != null ? view[i].delta : 0;
      if (dv > maxV) maxV = dv;
      if (dv < minV) minV = dv;
    }
    maxV = Math.ceil(maxV * 1.15);
    minV = Math.floor(minV * 1.15);
  } else {
    var peak = 1000, floor = Infinity;
    for (var j = 0; j < view.length; j++) {
      if (view[j].actual > peak) peak = view[j].actual;
      if (view[j].actual < floor) floor = view[j].actual;
    }
    maxV = Math.ceil(peak * 1.12);
    minV = state.adaptive ? Math.max(0, Math.floor(floor * 0.75)) : 0;
    if (maxV <= minV) maxV = minV + 1000;
  }
  var span = Math.max(1, maxV - minV);
  var zeroY = padT + (maxV / span) * plotH;
  var out = [];

  var ticks = isDelta ? [maxV, 0, minV] : [maxV, Math.round((maxV + minV) / 2), minV];
  for (var t = 0; t < ticks.length; t++) {
    var tv = ticks[t];
    var y = padT + ((maxV - tv) / span) * plotH;
    out.push('<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) +
      '" stroke="var(--border)" stroke-dasharray="' + (tv === 0 ? '' : '3 3') + '" />');
    out.push('<text x="' + (padL - 6) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" fill="var(--muted)" font-size="11">' + esc(fmtK(tv)) + '</text>');
  }

  var curId = state.stepId || sum.latestStepId;
  var labelEvery = Math.max(1, Math.ceil(view.length / 10));
  for (var k = 0; k < view.length; k++) {
    var s = view[k];
    var cx = padL + (k + 0.5) * stepW;
    var x = cx - barW / 2;
    var isSel = s.id === curId;
    if (isSel) {
      out.push('<rect x="' + (x - 2.5).toFixed(1) + '" y="' + (padT - 2) + '" width="' + (barW + 5).toFixed(1) +
        '" height="' + (plotH + 4) + '" rx="4" fill="color-mix(in srgb,var(--brand) 14%,transparent)" stroke="var(--brand)" stroke-width="1" />');
    }
    if (!isDelta) {
      var bks = s.buckets || {};
      var curY = padT + plotH;
      var order = bks.unrecorded > 0 ? [...CATS, { id: 'unrecorded', color: 'var(--muted)' }] : CATS;
      for (var bi = 0; bi < order.length; bi++) {
        var c = order[bi];
        var v = bks[c.id] || 0;
        if (v <= 0) continue;
        var h = Math.max(1, (v / span) * plotH);
        if (curY - h < padT) h = Math.max(0, curY - padT);
        curY -= h;
        out.push('<rect data-trend-cat="' + c.id + '" x="' + x.toFixed(1) + '" y="' + curY.toFixed(1) + '" width="' + barW.toFixed(1) +
          '" height="' + h.toFixed(1) + '" fill="' + c.color + '" fill-opacity="0.92" />');
      }
    } else {
      var dval = s.delta != null ? s.delta : 0;
      var dh = Math.max(2, (Math.abs(dval) / span) * plotH);
      var dy = dval >= 0 ? zeroY - dh : zeroY;
      out.push('<rect x="' + x.toFixed(1) + '" y="' + dy.toFixed(1) + '" width="' + barW.toFixed(1) +
        '" height="' + dh.toFixed(1) + '" rx="2" fill="' + (dval < 0 ? 'var(--ok)' : 'var(--brand)') + '" />');
    }
    if (s.compactedFrom) {
      out.push('<line x1="' + (x - 3).toFixed(1) + '" y1="' + padT + '" x2="' + (x - 3).toFixed(1) + '" y2="' + (padT + plotH) +
        '" stroke="var(--warn)" stroke-width="1.5" stroke-dasharray="3 2" />');
      out.push('<text x="' + (x - 3).toFixed(1) + '" y="' + (padT - 3) + '" text-anchor="middle" fill="var(--warn)" font-size="11">✂</text>');
    }
    if (isSel || k % labelEvery === 0 || k === view.length - 1) {
      out.push('<text x="' + cx.toFixed(1) + '" y="' + (H - 7) + '" text-anchor="middle" fill="' +
        (isSel ? 'var(--brand)' : 'var(--muted)') + '" font-weight="' + (isSel ? '700' : '400') + '" font-size="11">' + esc(s.id) + '</text>');
    }
    out.push('<rect data-trend-step="' + esc(s.id) + '" x="' + (cx - stepW / 2).toFixed(1) + '" y="' + padT + '" width="' + stepW.toFixed(1) +
      '" height="' + (plotH + 20) + '" fill="transparent" style="cursor:pointer" />');
  }
  $('trend-svg').innerHTML = out.join('');
  $('trend-svg').querySelectorAll('[data-trend-step]').forEach(function (r) {
    var sid = r.getAttribute('data-trend-step');
    r.addEventListener('mouseenter', function () {
      var st = view.find(function (x) { return x.id === sid; });
      if (st) $('trend-info').textContent = st.id + ' (T' + st.turn + ') · 输入 ' + fmtK(st.actual) + ' · 输出 ' + fmtK(st.output) + ' · 缓存 ' + st.cachePct.toFixed(1) + '%';
    });
    r.addEventListener('click', function () {
      selectStep(sid);
    });
  });
  applyHoverDim();
}

function renderBrowser() {
  var d = state.detail;
  var sum = state.summary;
  var steps = (sum && Array.isArray(sum.steps)) ? sum.steps : [];
  $('br-all').className = state.mode === 'all' ? 'on' : '';
  $('br-chg').className = state.mode === 'changes' ? 'on' : '';
  $('br-clear').style.display = state.filter ? '' : 'none';

  // Populate baseline select preserving current value
  var bSel = $('base-select');
  var bOpts = ['<option value="prevStep">上一步</option>', '<option value="prevTurn">上一轮末步</option>'];
  for (var bi = steps.length - 1; bi >= 0; bi--) {
    bOpts.push('<option value="' + esc(steps[bi].id) + '">' + esc(steps[bi].id + ' (T' + steps[bi].turn + ')') + '</option>');
  }
  bSel.innerHTML = bOpts.join('');
  bSel.value = state.baselineId;

  // Event focus banner (Phase 3 ready)
  var fb = $('focus-banner');
  if (state.eventFocus) {
    fb.style.display = 'flex';
    $('focus-text').innerHTML = '<strong>事件焦点：</strong>' + esc(state.eventFocus.label) +
      (state.filter ? ' <span class="muted">(原筛选 <del>' + esc(state.filter) + '</del> 已暂停)</span>' : '');
  } else {
    fb.style.display = 'none';
  }

  // Compaction summarized drawer & out-of-window fallback preview (Phase 3)
  var cd = $('cmp-drawer');
  if (state.cmpDrawerOpen && state.cmpDrawerData) {
    cd.style.display = 'grid';
    $('cmp-drawer-title').textContent = state.cmpDrawerData.title || '✂ 压缩摘要明细';
    var clist = state.cmpDrawerData.items || [];
    if (clist.length) {
      $('cmp-drawer-list').innerHTML = clist.map(function (m) {
        return '<div class="cmprow"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><strong>' +
          esc(m.role) + '</strong> · <span class="muted">' + esc(m.summary) + '</span></span>' +
          '<span class="muted" style="flex:none">' + esc(m.meta || '') + '</span></div>';
      }).join('');
    } else if (state.cmpDrawerData.fallbackText) {
      $('cmp-drawer-list').innerHTML = '<pre class="prebox" style="max-height:220px">' + esc(state.cmpDrawerData.fallbackText) + '</pre>';
    } else {
      $('cmp-drawer-list').innerHTML = '<div class="muted" style="font-size:12px">' + esc(state.cmpDrawerData.note || '当前分支无可用摘要明细') + '</div>';
    }
  } else {
    cd.style.display = 'none';
  }

  if (!d || !d.available) {
    $('br-cats').innerHTML = '<div class="empty">当前步骤无可读明细</div>';
    $('chg-strip').style.display = 'none';
    return;
  }

  if (state.mode === 'changes') {
    $('chg-strip').style.display = 'flex';
    $('chg-left').textContent = '对比基线 ' + (d.baselineId || '—') + ' → ' + d.step.id + ' · 新增 +' + d.changesSummary.added + ' / 移除 −' + d.changesSummary.removed;
    $('chg-right').textContent = d.partialDiffNotice || '点击条目可查看详情与正文 Diff';
  } else {
    $('chg-strip').style.display = 'none';
  }

  var html = [];
  if (d.step.partial && !state.eventFocus) {
    var recN = d.step.recordedMessages || 0;
    var totN = d.step.messageCount || 0;
    html.push('<div class="banner"><span><strong>更早消息（未记录）</strong> · 已记录末尾 ' + recN + ' / ' + totN + ' 条</span>' +
      '<span class="muted">' + esc(fmtK(d.step.buckets?.unrecorded || 0)) + ' tok</span></div>');
  }

  var cats = d.categories || [];
  for (var ci = 0; ci < cats.length; ci++) {
    var c = cats[ci];
    var meta = CATS.find(function (x) { return x.id === c.id; }) || { name: c.id, color: 'var(--muted)' };
    var rows = c.items || [];
    if (state.eventFocus && state.eventFocus.filterMcpOnly) {
      rows = c.id === 'schemas' ? rows.filter(function (r) { return r.mcp; }) : [];
    }
    var open = Boolean(state.openCats[c.id]);
    var deltaTag = (c.delta != null && c.delta !== 0)
      ? ('<span class="' + (c.delta < 0 ? 'pill ok' : 'muted') + '">' + (c.delta > 0 ? '+' : '') + fmtK(c.delta) + '</span>')
      : '';

    var schBanner = '';
    if (c.id === 'schemas' && open && d.unusedSchemas) {
      var u = d.unusedSchemas;
      var sBtn = function (k, lab) {
        return '<button type="button" class="pill ' + (state.schemaSort === k ? 'brand' : '') + '" data-sch-sort="' + k + '">' + lab + '</button>';
      };
      schBanner = '<div class="schbar">' +
        '<span><strong style="color:var(--warn)">' + u.unusedCount + ' / ' + u.totalCount + ' 未调用</strong> · 每轮 ≈' + fmtK(u.unusedTokens) + ' tok</span>' +
        '<span style="display:inline-flex;gap:4px;align-items:center"><span class="muted">排序:</span>' +
          sBtn('size', '大小') + sBtn('calls', '调用') + sBtn('name', '名称') +
        '</span></div>';
    }

    var bodyHtml = '';
    if (open) {
      if (!rows.length) {
        bodyHtml = '<div style="padding:10px" class="muted">' + esc(state.mode === 'changes' && d.partialDiffNotice ? d.partialDiffNotice : '当前筛选下无匹配条目') + '</div>';
      } else {
        bodyHtml = rows.map(function (it) { return renderItemRowHtml(it); }).join('');
      }
    }

    html.push(
      '<div class="catbox" data-cat-el="' + c.id + '" data-cat-box="' + c.id + '">' +
        '<button type="button" class="cathead" data-cat-toggle="' + c.id + '">' +
          '<span class="catleft">' +
            '<span class="muted">' + (open ? '▾' : '▸') + '</span>' +
            '<span class="dot" style="background:' + meta.color + '"></span>' +
            '<strong>' + esc(meta.name) + '</strong>' +
            '<span class="muted">' + rows.length + ' / ' + c.totalCount + ' 项</span>' +
            (c.addedCount ? '<span class="pill ok">+' + c.addedCount + '</span>' : '') +
            (c.removedCount ? '<span class="pill err">−' + c.removedCount + '</span>' : '') +
          '</span>' +
          '<span class="catright">' + deltaTag + '<strong>' + esc(fmtK(c.tokens)) + '</strong></span>' +
        '</button>' +
        (open ? '<div class="catrows">' + schBanner + bodyHtml + '</div>' : '') +
      '</div>'
    );
  }
  $('br-cats').innerHTML = html.join('');

  $('br-cats').querySelectorAll('[data-cat-toggle]').forEach(function (b) {
    b.addEventListener('click', function () {
      var id = b.getAttribute('data-cat-toggle');
      state.openCats[id] = !state.openCats[id];
      renderBrowser();
    });
  });
  $('br-cats').querySelectorAll('[data-sch-sort]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      state.schemaSort = b.getAttribute('data-sch-sort');
      loadStepDetail();
    });
  });
  $('br-cats').querySelectorAll('[data-item-id]').forEach(function (b) {
    b.addEventListener('click', function () {
      var id = b.getAttribute('data-item-id');
      if (state.expandedId === id) {
        state.expandedId = null;
        renderTopBar();
        renderBrowser();
      } else {
        openItem(id);
      }
    });
  });
  wireExpandedDetail();
  applyHoverDim();
}

function renderItemRowHtml(it) {
  var isExp = state.expandedId === it.id;
  var tokStr = (it.sizeKind === 'measured' ? '' : '≈ ') + fmtK(it.tokens);
  var entStr = it.entered ? ('T' + it.entered.turn + ' ' + it.entered.step) : (it.enteredBefore ? '更早' : '');
  var badges = '';
  if (it.diff === 'added') badges += '<span class="pill ok">+新增</span>';
  if (it.diff === 'removed') badges += '<span class="pill err">−移除</span>';
  if (it.calls !== null) {
    badges += it.calls === 0 ? '<span class="pill warn">×0 未用</span>' : '<span class="pill">×' + it.calls + '</span>';
  }
  if (entStr) badges += '<span class="pill">' + esc(entStr) + '</span>';

  var detHtml = '';
  if (isExp) {
    var key = (state.detail?.step?.id || '') + '|' + (state.detail?.baselineId || '') + '|' + it.id;
    var det = state.itemCache[key];
    if (!det) {
      detHtml = '<div class="detail"><span class="muted">加载正文详情中…</span></div>';
    } else {
      var kindNote = det.sizeKind === 'measured'
        ? '增量实测值'
        : (det.sizeKind === 'split' ? ('估算分摊 · ' + (det.sizeShare || '')) : '字符加权估算');
      var tabBtn = function (k, lab) {
        return '<button type="button" class="' + (state.subView === k ? 'on' : '') + '" data-subv="' + k + '">' + lab + '</button>';
      };
      var metaHtml = '';
      if (det.args && typeof det.args === 'object') {
        metaHtml = '<div class="arggrid">' + Object.keys(det.args).map(function (k) {
          var v = det.args[k];
          return '<div><span class="muted">' + esc(k) + ':</span> <code>' + esc(typeof v === 'string' ? v : JSON.stringify(v)) + '</code></div>';
        }).join('') + '</div>';
      } else if (Array.isArray(det.params) && det.params.length) {
        metaHtml = '<div class="arggrid">' + det.params.map(function (p) {
          return '<div><code>' + esc(p.name) + '</code> <span class="muted">' + esc(p.type) + (p.required ? ' *' : '') + '</span></div>';
        }).join('') + '</div>';
      }

      var bodyTxt = state.subView === 'raw'
        ? (det.rawJson || '')
        : (state.subView === 'diff' ? (det.diff || '当前基线无正文替换差异') : (det.body || ''));
      var matchInfo = '';
      if (state.bodySearch) {
        var q = state.bodySearch.toLowerCase();
        var low = bodyTxt.toLowerCase();
        var cnt = 0, pos = 0;
        while ((pos = low.indexOf(q, pos)) >= 0) { cnt++; pos += Math.max(1, q.length); if (cnt >= 100) break; }
        matchInfo = '<span class="muted">' + cnt + (cnt >= 100 ? '+' : '') + ' 处匹配</span>';
      }

      detHtml = '<div class="detail" data-detail-box="1">' +
        '<div class="chead">' +
          '<span class="muted">口径: <strong style="color:var(--fg)">' + esc(kindNote) + '</strong></span>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
            '<input id="body-find-inp" class="search" style="min-width:130px;padding:3px 8px" placeholder="块内查找..." value="' + esc(state.bodySearch) + '">' +
            matchInfo +
            '<span class="segsw">' + tabBtn('readable', '可读') + (det.diff ? tabBtn('diff', 'Diff') : '') + tabBtn('raw', '原始') + '</span>' +
            '<button type="button" class="pill brand" id="btn-copy-body">复制当前块</button>' +
          '</div>' +
        '</div>' +
        metaHtml +
        '<pre class="prebox" id="item-body-pre">' + esc(bodyTxt) + '</pre>' +
        (det.truncated ? '<div class="chead"><span class="muted">已截断展示前 12k 字符 (共 ' + det.totalChars + ')</span><button type="button" class="pill brand" id="btn-next-chunk">下一段 ›</button></div>' : '') +
      '</div>';
    }
  }

  return '<div>' +
    '<button type="button" class="itembtn' + (it.diff === 'removed' ? ' removed' : '') + '" data-item-id="' + esc(it.id) + '">' +
      '<span class="ititle" title="' + esc(it.title) + '">' + esc(it.title) + '</span>' +
      '<span class="imeta">' + badges + '<strong style="min-width:52px;text-align:right">' + esc(tokStr) + '</strong></span>' +
    '</button>' +
    detHtml +
  '</div>';
}

function wireExpandedDetail() {
  var box = document.querySelector('[data-detail-box]');
  if (!box) return;
  box.querySelectorAll('[data-subv]').forEach(function (b) {
    b.addEventListener('click', function () {
      state.subView = b.getAttribute('data-subv');
      renderBrowser();
    });
  });
  var findInp = $('body-find-inp');
  if (findInp) {
    findInp.addEventListener('input', function () {
      state.bodySearch = findInp.value;
      renderBrowser();
      var nf = $('body-find-inp');
      if (nf) { nf.focus(); nf.setSelectionRange(nf.value.length, nf.value.length); }
    });
  }
  var copyBtn = $('btn-copy-body');
  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      var pre = $('item-body-pre');
      if (pre && navigator.clipboard) {
        navigator.clipboard.writeText(pre.textContent || '').then(function () {
          copyBtn.textContent = '已复制 ✓';
          setTimeout(function () { copyBtn.textContent = '复制当前块'; }, 1400);
        });
      }
    });
  }
  var nextChunk = $('btn-next-chunk');
  if (nextChunk) {
    nextChunk.addEventListener('click', function () {
      var sid = state.detail?.step?.id;
      var bid = state.detail?.baselineId || '';
      var key = sid + '|' + bid + '|' + state.expandedId;
      var cur = state.itemCache[key];
      if (!cur || cur.nextOffset == null) return;
      apiGet('/api/ctx/item', { stepId: sid, baselineId: bid, itemId: state.expandedId, offset: cur.nextOffset })
        .then(function (r) { if (r && r.ok) { state.itemCache[key] = r.item; renderBrowser(); } });
    });
  }
}

function openItem(itemId) {
  state.expandedId = itemId;
  state.followLatest = false;
  state.subView = 'readable';
  state.bodySearch = '';
  renderTopBar();
  renderBrowser();
  var sid = state.detail?.step?.id || state.stepId;
  var bid = state.detail?.baselineId || '';
  var key = sid + '|' + bid + '|' + itemId;
  if (!state.itemCache[key]) {
    apiGet('/api/ctx/item', { stepId: sid, baselineId: bid, itemId: itemId })
      .then(function (r) {
        if (r && r.ok) {
          state.itemCache[key] = r.item;
          renderBrowser();
        }
      })
      .catch(function () {});
  }
}

function selectStep(stepId) {
  state.stepId = stepId;
  state.expandedId = null;
  state.newerCount = 0;
  if (state.autoBaseline) {
    state.baselineId = 'prevStep';
    state.autoBaseline = false;
  }
  state.followLatest = Boolean(state.summary && stepId === state.summary.latestStepId);
  loadStepDetail();
}

function loadStepDetail() {
  var sid = state.stepId || (state.summary && state.summary.latestStepId) || '';
  if (!sid) { renderTopBar(); renderOverview(); renderTrend(); renderBrowser(); return Promise.resolve(null); }
  return apiGet('/api/ctx/step', {
    stepId: sid,
    baselineId: state.baselineId,
    mode: state.mode,
    filter: state.eventFocus ? '' : state.filter,
    schemaSort: state.schemaSort,
  }).then(function (r) {
    if (r && r.ok) {
      state.detail = r;
      renderTopBar();
      renderOverview();
      renderTrend();
      renderBrowser();
    }
    return r;
  }).catch(function () { return null; });
}

window.__ctxHandleEvent = function (ev) {
  if (!ev) return;
  var steps = (state.summary && Array.isArray(state.summary.steps)) ? state.summary.steps : [];
  var hasStep = Boolean(ev.stepId && steps.some(function (s) { return s.id === ev.stepId; }));

  if (ev.kind !== 'compact' && state.autoBaseline) {
    state.baselineId = 'prevStep';
    state.autoBaseline = false;
  }

  if (ev.kind === 'injection') {
    state.cmpDrawerOpen = false;
    state.mode = 'all';
    state.openCats.user = true;
    if (hasStep) {
      state.eventFocus = { label: ev.title, filterMcpOnly: false };
      state.stepId = ev.stepId;
      state.expandedId = null;
      state.followLatest = Boolean(state.summary && ev.stepId === state.summary.latestStepId);
      loadStepDetail().then(function () {
        if (ev.itemId) openItem(ev.itemId);
      });
    } else {
      state.eventFocus = { label: ev.title + ' · 已离开当前 rollout 窗口', filterMcpOnly: false };
      state.cmpDrawerOpen = true;
      state.cmpDrawerData = {
        title: '↳ ' + ev.title + ' (SQLite 原始片段)',
        items: [],
        fallbackText: ev.fallbackText || ev.sub || '(无正文预览)'
      };
      renderBrowser();
    }
    return;
  }

  if (ev.kind === 'compact') {
    state.eventFocus = { label: ev.title, filterMcpOnly: false };
    state.cmpDrawerOpen = true;
    state.cmpDrawerData = {
      title: '✂ ' + ev.title,
      items: Array.isArray(ev.summarizedItems) ? ev.summarizedItems : [],
      note: ev.sub || '当前分支无可用摘要明细'
    };
    if (hasStep) {
      state.stepId = ev.stepId;
      state.expandedId = null;
      state.followLatest = false;
      if (ev.baselineId) {
        state.baselineId = ev.baselineId;
        state.autoBaseline = true;
        state.mode = 'changes';
      }
      loadStepDetail();
    } else {
      renderBrowser();
    }
    return;
  }

  if (ev.kind === 'mcp') {
    state.cmpDrawerOpen = false;
    state.openCats.schemas = true;
    state.mode = 'all';
    state.eventFocus = { label: ev.title + ' · 仅显示 MCP 工具', filterMcpOnly: true };
    if (hasStep) {
      state.stepId = ev.stepId;
      state.followLatest = Boolean(state.summary && ev.stepId === state.summary.latestStepId);
    }
    state.expandedId = null;
    loadStepDetail();
    return;
  }

  state.cmpDrawerOpen = false;
  state.eventFocus = { label: ev.title, filterMcpOnly: false };
  if (hasStep) {
    state.stepId = ev.stepId;
    state.followLatest = Boolean(state.summary && ev.stepId === state.summary.latestStepId);
  }
  state.expandedId = null;
  loadStepDetail();
};

function renderEventsCard() {
  var host = $('events-card');
  if (!state.events || !state.events.available) { host.style.display = 'none'; return; }
  host.style.display = 'grid';
  var evs = state.events.events || [];
  $('events-scope').textContent = state.events.scopeLabel || '整个会话';
  $('events-list').innerHTML = evs.length
    ? evs.map(function (ev, idx) {
        return '<button type="button" class="evcard' + (state.selectedEventIdx === idx ? ' on' : '') + '" data-ev-idx="' + idx + '">' +
          '<div class="chead"><span class="pill ' + esc(ev.tone || '') + '">' + esc(ev.badge) + '</span>' +
          '<span class="muted">' + esc(ev.stepHint || '') + '</span></div>' +
          '<strong style="font-size:12px">' + esc(ev.title) + '</strong>' +
          '<span class="muted" style="font-size:11.5px">' + esc(ev.sub || '') + '</span></button>';
      }).join('')
    : '<div class="muted" style="font-size:12px">本会话暂无上下文事件</div>';
  $('events-list').querySelectorAll('[data-ev-idx]').forEach(function (b) {
    b.addEventListener('click', function () {
      var idx = Number(b.getAttribute('data-ev-idx'));
      state.selectedEventIdx = idx;
      renderEventsCard();
      var ev = evs[idx];
      if (ev && typeof window.__ctxHandleEvent === 'function') window.__ctxHandleEvent(ev);
    });
  });
}

function pollOnce(force) {
  if (!force && (userSelectingText() || document.hidden)) return;
  apiGet('/api/ctx/summary', {}).then(function (sum) {
    if (!sum || !sum.ok) return;
    var sig = (sum.latestStepId || '') + ':' + (sum.steps ? sum.steps.length : 0);
    var changed = sig !== state.lastSig;
    if (changed) {
      state.pollMs = 3000;
      var oldLen = state.summary && state.summary.steps ? state.summary.steps.length : 0;
      var newLen = sum.steps ? sum.steps.length : 0;
      state.summary = sum;
      state.lastSig = sig;
      if (state.followLatest && !state.expandedId) {
        state.stepId = sum.latestStepId;
        state.newerCount = 0;
        loadStepDetail();
      } else if (newLen > oldLen) {
        state.newerCount += (newLen - oldLen);
        renderTopBar();
        renderTrend();
      } else {
        renderTopBar();
        renderTrend();
      }
    } else {
      state.pollMs = Math.min(10000, state.pollMs + 2000);
    }
  }).catch(function () {});
  apiGet('/api/ctx/events', {}).then(function (ev) {
    if (ev && ev.ok && ev.available) {
      state.events = ev;
      renderEventsCard();
    }
  }).catch(function () {});
}

/* ---- wire static controls & handshake ---------------------------------- */
$('btn-prev').addEventListener('click', function () {
  var steps = state.summary?.steps || [];
  var idx = steps.findIndex(function (s) { return s.id === state.stepId; });
  if (idx > 0) selectStep(steps[idx - 1].id);
});
$('btn-next').addEventListener('click', function () {
  var steps = state.summary?.steps || [];
  var idx = steps.findIndex(function (s) { return s.id === state.stepId; });
  if (idx >= 0 && idx < steps.length - 1) selectStep(steps[idx + 1].id);
});
$('step-select').addEventListener('change', function () { selectStep(this.value); });
$('btn-jump-latest').addEventListener('click', function () {
  if (state.summary?.latestStepId) {
    state.followLatest = true;
    selectStep(state.summary.latestStepId);
  }
});
$('tr-tot').addEventListener('click', function () { state.trendMode = 'total'; renderTrend(); });
$('tr-del').addEventListener('click', function () { state.trendMode = 'delta'; renderTrend(); });
$('tr-adp').addEventListener('click', function () { state.adaptive = !state.adaptive; renderTrend(); });
$('br-all').addEventListener('click', function () { state.mode = 'all'; loadStepDetail(); });
$('br-chg').addEventListener('click', function () { state.mode = 'changes'; loadStepDetail(); });
$('base-select').addEventListener('change', function () { state.baselineId = this.value; state.autoBaseline = false; loadStepDetail(); });
$('br-search').addEventListener('input', function () {
  state.filter = this.value;
  if (state.eventFocus) state.eventFocus = null;
  loadStepDetail();
});
$('br-clear').addEventListener('click', function () {
  state.filter = '';
  $('br-search').value = '';
  loadStepDetail();
});
$('focus-close').addEventListener('click', function () { state.eventFocus = null; state.selectedEventIdx = -1; renderEventsCard(); loadStepDetail(); });
$('cmp-drawer-close').addEventListener('click', function () { state.cmpDrawerOpen = false; renderBrowser(); });

window.addEventListener('keydown', function (e) {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.key === 'ArrowLeft') $('btn-prev').click();
  else if (e.key === 'ArrowRight') $('btn-next').click();
});

window.addEventListener('message', function (ev) {
  if (ev.origin !== INIT.gateway) return;
  var d = ev.data;
  if (d && d.type === 'zp-omni-sync' && d.theme) setTheme(d.theme);
});
if (window.parent && window.parent !== window) {
  try { window.parent.postMessage({ type: 'zp-omni-hello', theme: INIT.theme }, '*'); } catch (e) {}
}
if (INIT.theme) setTheme(INIT.theme);

pollOnce(true);
(function schedulePoll() {
  setTimeout(function () { pollOnce(false); schedulePoll(); }, state.pollMs);
})();
`;

export function renderContextPageHtml(ctx = {}) {
  const init = {
    gateway: String(ctx.gateway || ''),
    token: String(ctx.token || ''),
    sessionId: String(ctx.sessionId || ''),
    theme: ctx.theme === 'light' ? 'light' : 'dark',
  };
  const js = CONTEXT_PAGE_JS.replace('%%INIT%%', () => embedJson(init));
  return `<!DOCTYPE html>
<html lang="zh-CN" data-wb-theme="${esc(init.theme)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>上下文检视台 · ${esc(init.sessionId)}</title>
<style>${CONTEXT_PAGE_CSS}</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    <div class="stepbar">
      <div class="stepgrp">
        <button type="button" id="btn-prev" title="上一步 (←)">‹</button>
        <select id="step-select" aria-label="选择请求步骤"></select>
        <button type="button" id="btn-next" title="下一步 (→)">›</button>
      </div>
      <span class="pill" id="follow-pill">● 跟随最新</span>
      <button type="button" class="pill brand" id="btn-jump-latest" style="display:none">跳回最新</button>
    </div>
    <div class="stepbar">
      <span class="pill" id="meta-model">—</span>
      <span class="pill" id="meta-branch">主分支</span>
    </div>
  </div>

  <div class="banner" id="tail-banner" style="display:none">
    <span><strong>当前会话处于默认记录模式 (tail)：</strong>ZCode 仅保留末尾部分消息，更早消息以斜纹标示为未记录。开启「设置 → 通用 → 完整保留模型 I/O」可完整对比移除与正文 Diff。</span>
  </div>

  <div class="grid">
    <div class="col">
      <section class="card" id="ov-card"></section>
      <section class="card">
        <div class="chead">
          <span class="ctitle">上下文趋势</span>
          <div style="display:inline-flex;gap:6px;align-items:center">
            <span class="segsw">
              <button type="button" id="tr-tot" class="on">总量</button>
              <button type="button" id="tr-del">Δ 变化</button>
            </span>
            <button type="button" class="pill" id="tr-adp">自适应</button>
          </div>
        </div>
        <div class="muted" id="trend-info" style="font-size:12px">点击柱条切换步骤 · ✂ 标示压缩边界</div>
        <div class="svgwrap"><svg id="trend-svg" viewBox="0 0 460 176"></svg></div>
      </section>
      <section class="card" id="events-card" style="display:none">
        <div class="chead">
          <span class="ctitle">上下文事件</span>
          <span class="muted" id="events-scope" style="font-size:11.5px">整个会话</span>
        </div>
        <div id="events-list" style="display:grid;gap:6px"></div>
      </section>
    </div>

    <div class="col">
      <section class="card">
        <div class="chead">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="ctitle">上下文浏览器</span>
            <span class="segsw">
              <button type="button" id="br-all" class="on">全部</button>
              <button type="button" id="br-chg">仅变化</button>
            </span>
            <select class="sel" id="base-select" aria-label="对比基线"></select>
          </div>
          <div class="searchwrap">
            <input class="search" id="br-search" type="text" placeholder="筛选条目 / 工具名...">
            <button type="button" class="sclear" id="br-clear" style="display:none" title="清除">✕</button>
          </div>
        </div>

        <div class="banner" id="focus-banner" style="display:none;border-color:color-mix(in srgb,var(--brand) 38%,transparent);background:color-mix(in srgb,var(--brand) 12%,transparent)">
          <span id="focus-text"></span>
          <button type="button" class="pill" id="focus-close" style="cursor:pointer">退出焦点 ✕</button>
        </div>

        <div class="cmpdrawer" id="cmp-drawer" style="display:none">
          <div class="chead">
            <strong id="cmp-drawer-title" style="color:var(--warn)">✂ 压缩摘要明细</strong>
            <button type="button" class="pill" id="cmp-drawer-close" style="cursor:pointer">收起</button>
          </div>
          <div id="cmp-drawer-list" style="display:grid;gap:5px"></div>
        </div>

        <div class="chead" id="chg-strip" style="display:none;padding:6px 10px;border-radius:8px;background:var(--content);border:1px solid var(--border);font-size:12px">
          <span id="chg-left"></span>
          <span class="muted" id="chg-right"></span>
        </div>

        <div id="br-cats" style="display:grid;gap:8px"></div>
      </section>
    </div>
  </div>
</div>
<script>${js}</script>
</body>
</html>`;
}

export default { renderContextPageHtml };
