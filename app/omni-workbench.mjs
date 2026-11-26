// omni-workbench.mjs — single-page viewer served by the Omni gateway.
// One route in, one HTML page out: a top bar (kind badge, file name, size,
// actions) above a stage that mounts per-kind viewers. v1 keeps to native
// capabilities — video/audio/image/pdf via their own elements, text via a
// sliced <pre>, delimited data via a frozen-header table — with a binary
// fallback for everything else. All dynamic content goes through
// textContent / JSON embedding; nothing user-supplied is concatenated into
// markup. No external deps.

const KIND_LABELS = {
  video: '视频', audio: '音频', image: '图片', svg: 'SVG',
  pdf: 'PDF', table: '表格', text: '文本', html: 'HTML', binary: '二进制',
};
// Chromium plays none of these containers natively — say so up front.
const VIDEO_CONTAINER_HINTS = { '.mkv': 1, '.avi': 1, '.ogv': 1 };

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/* Embed state into the page's single inline script. `<`, line and paragraph
 * separators are escaped so `</script>` can never break out of the block. */
function embedJson(val) {
  return JSON.stringify(val)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function fmtSize(n) {
  if (!Number.isFinite(n) || n < 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return (i === 0 ? v : v.toFixed(1)) + ' ' + units[i];
}

/* ---- delimited data parsing --------------------------------------------- */
/* CSV with RFC-4180 quoting ("" escapes, quoted delimiters/newlines); TSV
 * reuses it with a tab delimiter. JSONL rows become column data via key
 * union; non-object lines fall back to a single `value` column. */

function parseDelimited(text, delim) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell); cell = '';
    } else if (ch === '\n' || (ch === '\r' && text[i + 1] === '\n')) {
      row.push(cell); rows.push(row); row = []; cell = '';
      if (ch === '\r') i++;
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  // drop a fully-empty trailing row from the final newline
  while (rows.length && rows[rows.length - 1].every((c) => c === '')) rows.pop();
  return rows;
}

function parseJsonLines(text) {
  const rows = [];
  const cols = [];
  const seen = new Set();
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    let obj;
    try { obj = JSON.parse(t); } catch { obj = { value: t }; }
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      for (const k of Object.keys(obj)) {
        if (!seen.has(k) && cols.length < 64) { seen.add(k); cols.push(k); }
      }
      rows.push(obj);
    } else {
      if (!seen.has('value')) { seen.add('value'); cols.push('value'); }
      rows.push({ value: obj });
    }
  }
  return { cols, rows };
}

const WORKBENCH_JS = `
'use strict';
var INIT = %%INIT%%;

function $(id) { return document.getElementById(id); }
function el(tag, cls, text) {
  var n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function fmtSize(n) {
  var u = ['B', 'KB', 'MB', 'GB', 'TB'], v = n, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (i === 0 ? v : v.toFixed(1)) + ' ' + u[i];
}
function toast(msg) {
  var t = $('wb-toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._h);
  toast._h = setTimeout(function () { t.classList.remove('show'); }, 1800);
}
function stage() { return $('wb-stage'); }
function clearStage() { stage().textContent = ''; }

function setTheme(theme) {
  document.documentElement.setAttribute('data-wb-theme', theme === 'light' ? 'light' : 'dark');
}

/* ---- text viewer -------------------------------------------------------- */
function renderText(text, opts) {
  opts = opts || {};
  clearStage();
  var wrap = el('div', 'wb-textwrap');
  var bar = el('div', 'wb-toolbar');
  var wrapBtn = el('button', 'wb-btn', '换行: 关');
  var pre = el('pre', 'wb-pre');
  pre.textContent = text;
  wrapBtn.addEventListener('click', function () {
    var on = pre.classList.toggle('wrap');
    wrapBtn.textContent = '换行: ' + (on ? '开' : '关');
  });
  bar.appendChild(wrapBtn);
  if (opts.truncated) {
    bar.appendChild(el('span', 'wb-note', '已截断(前 ' + fmtSize(opts.shownBytes) + ' / 共 ' + fmtSize(opts.totalBytes) + ')'));
  }
  wrap.appendChild(bar);
  wrap.appendChild(pre);
  stage().appendChild(wrap);
  if (opts.lineStart) jumpToLine(pre, opts.lineStart);
}

function jumpToLine(pre, lineNo) {
  // virtual line map via textContent split is too big for huge files; only
  // index when the slice is modest, else just flash the jump hint
  var lines = pre.textContent.split('\\n');
  if (lineNo < 1 || lineNo > lines.length) return;
  var marker = el('div');
  marker.className = 'wb-line-target';
  marker.textContent = '第 ' + lineNo + ' 行';
  var range = document.createRange();
  var pos = 0;
  for (var i = 0; i < lineNo - 1; i++) pos += lines[i].length + 1;
  var tn = pre.firstChild;
  if (!tn) return;
  try {
    range.setStart(tn, Math.min(pos, tn.length));
    range.setEnd(tn, Math.min(pos + (lines[lineNo - 1] || '').length, tn.length));
    var r = range.getBoundingClientRect();
    var s = stage();
    s.scrollTop = Math.max(0, r.top + s.scrollTop - s.getBoundingClientRect().top - 60);
    toast('跳到第 ' + lineNo + ' 行');
  } catch (e) {}
}

/* ---- table viewer -------------------------------------------------------- */
function renderTable(text, kind, opts) {
  clearStage();
  var parsed;
  if (kind === 'table' && /\\.(jsonl|ndjson)$/i.test(INIT.ext || '')) {
    parsed = jsonlToRows(text);
  } else {
    var delim = /\\.(tsv)$/i.test(INIT.ext || '') ? '\\t' : ',';
    parsed = csvToRows(text, delim);
  }
  var cols = parsed.cols, rows = parsed.rows;
  var wrap = el('div', 'wb-tablewrap');
  var bar = el('div', 'wb-toolbar');
  bar.appendChild(el('span', 'wb-note', rows.length + ' 行 × ' + cols.length + ' 列' + (opts && opts.truncated ? ' · 已截断(前 ' + fmtSize(opts.shownBytes) + ' / 共 ' + fmtSize(opts.totalBytes) + ')' : '')));
  wrap.appendChild(bar);
  var scroll = el('div', 'wb-table-scroll');
  var table = el('table', 'wb-table');
  var thead = el('thead');
  var trh = el('tr');
  var idx = el('th', '', '#');
  idx.className = 'wb-idx';
  trh.appendChild(idx);
  for (var c = 0; c < cols.length; c++) trh.appendChild(el('th', '', cols[c]));
  thead.appendChild(trh);
  table.appendChild(thead);
  var tbody = el('tbody');
  for (var r = 0; r < rows.length; r++) {
    var tr = el('tr');
    var td0 = el('td', '', String(r + 1));
    td0.className = 'wb-idx';
    tr.appendChild(td0);
    for (var c2 = 0; c2 < cols.length; c2++) {
      var v = rows[r][cols[c2]];
      tr.appendChild(el('td', '', v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v))));
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  scroll.appendChild(table);
  wrap.appendChild(scroll);
  stage().appendChild(wrap);
}

function csvToRows(text, delim) {
  var rows = parseCsv(text, delim);
  if (!rows.length) return { cols: [], rows: [] };
  var cols = rows[0].map(function (c, i) { return c || '列' + (i + 1); });
  return { cols: cols, rows: rows.slice(1).map(function (r) {
    var o = {};
    for (var i = 0; i < cols.length; i++) o[cols[i]] = r[i] != null ? r[i] : '';
    return o;
  }) };
}

function parseCsv(text, delim) {
  var rows = [], row = [], cell = '', q = false;
  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    if (q) {
      if (ch === '"') {
        if (text.charAt(i + 1) === '"') { cell += '"'; i++; }
        else q = false;
      } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\\n' || (ch === '\\r' && text.charAt(i + 1) === '\\n')) {
      row.push(cell); rows.push(row); row = []; cell = '';
      if (ch === '\\r') i++;
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  while (rows.length && rows[rows.length - 1].join('') === '') rows.pop();
  return rows;
}

function jsonlToRows(text) {
  var cols = [], seen = {}, rows = [];
  var lines = text.split('\\n');
  for (var i = 0; i < lines.length; i++) {
    var t = lines[i].trim();
    if (!t) continue;
    var obj;
    try { obj = JSON.parse(t); } catch (e) { obj = { value: t }; }
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      var ks = Object.keys(obj);
      for (var j = 0; j < ks.length; j++) {
        if (!seen[ks[j]] && cols.length < 64) { seen[ks[j]] = 1; cols.push(ks[j]); }
      }
      rows.push(obj);
    } else {
      if (!seen.value) { seen.value = 1; cols.push('value'); }
      var o = {}; o.value = obj; rows.push(o);
    }
  }
  return { cols: cols, rows: rows };
}

/* ---- binary fallback ------------------------------------------------------ */
function renderBinary(meta) {
  clearStage();
  var box = el('div', 'wb-binary');
  box.appendChild(el('div', 'wb-binary-icon', '⬦'));
  box.appendChild(el('div', 'wb-binary-name', meta.name || INIT.name));
  box.appendChild(el('div', 'wb-binary-meta',
    fmtSize(meta.size) + ' · ' + (meta.mime || 'application/octet-stream') + ' · 无内建预览'));
  var a = el('a', 'wb-btn wb-btn-primary', '下载原始文件');
  a.href = INIT.streamUrl;
  a.download = meta.name || INIT.name;
  box.appendChild(a);
  stage().appendChild(box);
}

/* ---- top bar -------------------------------------------------------------- */
function buildTop(meta) {
  var pills = $('wb-pills');
  pills.textContent = '';
  pills.appendChild(el('span', 'wb-pill', fmtSize(meta.size)));
  if (meta.mtimeMs) pills.appendChild(el('span', 'wb-pill', new Date(meta.mtimeMs).toLocaleString()));
  var tools = $('wb-tools');
  tools.textContent = '';
  var copy = el('button', 'wb-btn', '复制路径');
  copy.addEventListener('click', function () {
    (navigator.clipboard ? navigator.clipboard.writeText(INIT.path) : Promise.reject())
      .then(function () { toast('已复制路径'); })
      .catch(function () { toast('复制失败'); });
  });
  tools.appendChild(copy);
  var dl = el('a', 'wb-btn', '下载');
  dl.href = INIT.streamUrl;
  dl.download = meta.name || INIT.name;
  tools.appendChild(dl);
  var themeBtn = el('button', 'wb-btn', '◐');
  themeBtn.title = '切换明暗';
  themeBtn.addEventListener('click', function () {
    setTheme(document.documentElement.getAttribute('data-wb-theme') === 'dark' ? 'light' : 'dark');
  });
  tools.appendChild(themeBtn);
}

function hint(msg) {
  var h = el('div', 'wb-hint', msg);
  stage().appendChild(h);
}

/* ---- boot ------------------------------------------------------------------ */
function mount(meta) {
  buildTop(meta);
  var kind = meta.binary ? 'binary' : (INIT.kind === 'auto' ? meta.kind : INIT.kind);
  if (INIT.kind !== 'auto' && meta.binary && INIT.kind !== 'pdf' && INIT.kind !== 'video' && INIT.kind !== 'audio') kind = 'binary';
  $('wb-badge').textContent = (INIT.kind === 'auto' ? meta.kind : INIT.kind).toUpperCase();
  document.title = (meta.name || INIT.name) + ' · zcode-prism omni';
  switch (kind) {
    case 'video':
      clearStage();
      var v = document.createElement('video');
      v.className = 'wb-video';
      v.controls = true;
      v.preload = 'metadata';
      v.src = INIT.streamUrl;
      stage().appendChild(v);
      if (VIDEO_CONTAINER_HINTS[(INIT.ext || '').toLowerCase()]) {
        hint('此容器格式 Chromium 通常无法直接解码——下载后用本地播放器打开');
      }
      break;
    case 'audio':
      clearStage();
      var box = el('div', 'wb-audio');
      var cover = el('div', 'wb-audio-icon', '♪');
      box.appendChild(cover);
      var au = document.createElement('audio');
      au.className = 'wb-audio-ctl';
      au.controls = true;
      au.preload = 'metadata';
      au.src = INIT.streamUrl;
      box.appendChild(au);
      stage().appendChild(box);
      break;
    case 'image':
    case 'svg':
      clearStage();
      var img = document.createElement('img');
      img.className = 'wb-img';
      img.alt = meta.name || INIT.name;
      img.src = INIT.streamUrl;
      img.addEventListener('error', function () { renderBinary(meta); });
      stage().appendChild(img);
      break;
    case 'pdf':
      clearStage();
      var f = document.createElement('iframe');
      f.className = 'wb-frame';
      f.src = INIT.streamUrl;
      stage().appendChild(f);
      hint('PDF 不显示时用「下载」或系统阅读器打开');
      break;
    case 'table':
    case 'html':
    case 'text':
      if (meta.text != null) {
        if (kind === 'table') renderTable(meta.text, 'table', { truncated: meta.truncated, shownBytes: (meta.text || '').length, totalBytes: meta.size });
        else {
          renderText(meta.text, { truncated: meta.truncated, shownBytes: (meta.text || '').length, totalBytes: meta.size, lineStart: INIT.lineStart });
          if (kind === 'html') hint('HTML 源码视图;沙盒预览将在后续版本提供');
        }
      } else {
        renderBinary(meta);
      }
      break;
    default:
      renderBinary(meta);
  }
}

function fetchMeta() {
  fetch(INIT.metaUrl, { headers: { 'x-zprism-token': INIT.token } })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (m) { if (m && m.ok) mount(m); else renderBinary({}); })
    .catch(function (e) {
      clearStage();
      hint('加载失败:' + e.message);
    });
}

window.addEventListener('message', function (ev) {
  if (ev.origin !== INIT.gateway) return;
  var d = ev.data;
  if (d && d.type === 'zp-omni-sync' && d.theme) setTheme(d.theme);
});

/* announce life to the embedding panel: the parent's watchdog degrades to
 * the system browser unless this hello arrives. targetOrigin must be '*'
 * here — it constrains the RECEIVER's origin, and the receiver is the app
 * window (file://), not the gateway; the parent validates ev.origin itself */
if (window.parent && window.parent !== window) {
  try { window.parent.postMessage({ type: 'zp-omni-hello', theme: INIT.theme }, '*'); } catch (e) {}
}

if (INIT.theme) setTheme(INIT.theme);
fetchMeta();
`;

const WORKBENCH_CSS = `
:root { color-scheme: dark; }
html[data-wb-theme='light'] { color-scheme: light; }
* { box-sizing: border-box; }
html, body { height: 100%; }
body {
  margin: 0;
  font: 13px/1.5 -apple-system, 'PingFang SC', 'Segoe UI', sans-serif;
  background: #101713;
  color: #d7e2dc;
}
html[data-wb-theme='light'] body { background: #f4f8f6; color: #1f2b25; }
#wb-app { display: flex; flex-direction: column; height: 100%; }
#wb-topbar {
  display: flex; align-items: center; gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid #22312a;
  background: #0a100d;
  flex: none;
}
html[data-wb-theme='light'] #wb-topbar { border-bottom-color: #d3e2da; background: #e9f1ed; }
#wb-badge {
  font: 600 10px/1 ui-monospace, monospace;
  letter-spacing: .08em;
  color: #2dd4bf;
  border: 1px solid #2dd4bf55;
  border-radius: 4px;
  padding: 3px 6px;
  flex: none;
}
#wb-title {
  font-weight: 600;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  min-width: 0;
}
#wb-pills { display: flex; gap: 6px; flex: none; }
.wb-pill {
  font: 11px ui-monospace, monospace;
  color: #7f948a;
  background: #18231d;
  border-radius: 4px;
  padding: 2px 7px;
  white-space: nowrap;
}
html[data-wb-theme='light'] .wb-pill { color: #5b6f64; background: #dcebe3; }
#wb-tools { display: flex; gap: 6px; margin-left: auto; flex: none; }
.wb-btn {
  font: 12px -apple-system, 'PingFang SC', sans-serif;
  color: #d7e2dc;
  background: #18231d;
  border: 1px solid #2b3b32;
  border-radius: 5px;
  padding: 4px 10px;
  cursor: pointer;
  text-decoration: none;
  white-space: nowrap;
}
.wb-btn:hover { border-color: #2dd4bf88; color: #5eead4; }
html[data-wb-theme='light'] .wb-btn { color: #24322b; background: #f7faf8; border-color: #c4d6cc; }
.wb-btn-primary { color: #0a100d; background: #2dd4bf; border-color: #2dd4bf; font-weight: 600; }
.wb-btn-primary:hover { color: #0a100d; background: #5eead4; }
#wb-stage { flex: 1; min-height: 0; overflow: auto; position: relative; }
.wb-toolbar {
  display: flex; align-items: center; gap: 10px;
  padding: 6px 12px;
  border-bottom: 1px solid #22312a;
  position: sticky; top: 0;
  background: #101713ee;
  backdrop-filter: blur(4px);
  z-index: 2;
}
html[data-wb-theme='light'] .wb-toolbar { border-bottom-color: #d3e2da; background: #f4f8f6ee; }
.wb-note { font: 11px ui-monospace, monospace; color: #7f948a; }
.wb-hint {
  padding: 6px 12px;
  font: 12px ui-monospace, monospace;
  color: #d9a441;
  border-bottom: 1px solid #22312a;
  position: sticky; top: 0;
  background: #1a1509ee;
  z-index: 2;
}
html[data-wb-theme='light'] .wb-hint { color: #8a6a1f; background: #f7f1dfcc; border-bottom-color: #d3e2da; }
.wb-pre {
  margin: 0; padding: 12px 14px 40px;
  font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace;
  tab-size: 4;
  white-space: pre;
}
.wb-pre.wrap { white-space: pre-wrap; word-break: break-all; }
.wb-textwrap { min-height: 100%; }
.wb-tablewrap { min-height: 100%; display: flex; flex-direction: column; }
.wb-table-scroll { overflow: auto; flex: 1; }
.wb-table { border-collapse: separate; border-spacing: 0; font: 12px ui-monospace, monospace; min-width: 100%; }
.wb-table th, .wb-table td {
  border-bottom: 1px solid #1d2a23;
  border-right: 1px solid #1d2a23;
  padding: 4px 10px;
  text-align: left;
  max-width: 420px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
html[data-wb-theme='light'] .wb-table th, html[data-wb-theme='light'] .wb-table td { border-color: #dde8e2; }
.wb-table thead th {
  position: sticky; top: 0;
  background: #18231d;
  color: #5eead4;
  font-weight: 600;
  z-index: 1;
}
html[data-wb-theme='light'] .wb-table thead th { background: #dcebe3; color: #0f766e; }
.wb-table td.wb-idx, .wb-table th.wb-idx {
  position: sticky; left: 0;
  background: #0f1713;
  color: #566a5f;
  text-align: right;
  z-index: 0;
}
.wb-video, .wb-frame { display: block; width: 100%; height: 100%; border: 0; background: #000; }
.wb-audio { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 18px; }
.wb-audio-icon { font-size: 64px; color: #2dd4bf66; }
.wb-audio-ctl { width: min(560px, 86%); }
.wb-img {
  display: block; margin: 24px auto; max-width: calc(100% - 48px); max-height: calc(100% - 48px);
  border-radius: 6px; box-shadow: 0 4px 24px #0008;
  background:
    conic-gradient(#1a2620 25%, #121b16 0 50%, #1a2620 0 75%, #121b16 0) 0 0/24px 24px;
}
html[data-wb-theme='light'] .wb-img { box-shadow: 0 4px 24px #0002; background: conic-gradient(#e6efe9 25%, #f2f7f4 0 50%, #e6efe9 0 75%, #f2f7f4 0) 0 0/24px 24px; }
.wb-binary { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 10px; text-align: center; padding: 24px; }
.wb-binary-icon { font-size: 48px; color: #2dd4bf55; }
.wb-binary-name { font: 600 15px/1.4 ui-monospace, monospace; word-break: break-all; }
.wb-binary-meta { color: #7f948a; font-size: 12px; }
.wb-line-target { display: none; }
#wb-toast {
  position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%) translateY(12px);
  background: #18231d; color: #d7e2dc;
  border: 1px solid #2b3b32; border-radius: 6px;
  padding: 6px 14px; font-size: 12px;
  opacity: 0; pointer-events: none;
  transition: opacity .18s, transform .18s;
  z-index: 9;
}
html[data-wb-theme='light'] #wb-toast { background: #ffffff; color: #24322b; border-color: #c4d6cc; }
#wb-toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
`;

export function renderWorkbenchHtml(ctx = {}) {
  const kind = String(ctx.kind || 'auto');
  const init = {
    gateway: String(ctx.gateway || ''),
    token: String(ctx.token || ''),
    path: String(ctx.path || ''),
    name: String(ctx.name || ''),
    ext: String(ctx.ext || ''),
    kind,
    streamUrl: String(ctx.streamUrl || ''),
    metaUrl: String(ctx.metaUrl || ''),
    theme: ctx.theme === 'light' ? 'light' : 'dark',
    lineStart: ctx.lineStart || null,
    lineEnd: ctx.lineEnd || null,
  };
  const js = WORKBENCH_JS.replace('%%INIT%%', embedJson(init));
  const badge = esc(KIND_LABELS[init.kind] || kind.toUpperCase());
  return `<!DOCTYPE html>
<html lang="zh-CN" data-wb-theme="${esc(init.theme)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(init.name)} · zcode-prism omni</title>
<style>${WORKBENCH_CSS}</style>
</head>
<body>
<div id="wb-app">
  <header id="wb-topbar">
    <span id="wb-badge">${badge}</span>
    <span id="wb-title" title="${esc(init.path)}">${esc(init.name)}</span>
    <span id="wb-pills"></span>
    <span id="wb-tools"></span>
  </header>
  <main id="wb-stage"></main>
</div>
<div id="wb-toast" role="status" aria-live="polite"></div>
<script>${js}</script>
</body>
</html>`;
}

export default { renderWorkbenchHtml };
