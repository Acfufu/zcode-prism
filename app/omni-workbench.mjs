// omni-workbench.mjs — single-page viewer served by the Omni gateway.
// One route in, one HTML page out: a top bar (kind badge, file name, size,
// actions) above a stage that mounts per-kind viewers. All dynamic content
// goes through textContent / JSON embedding; nothing user-supplied is
// concatenated into markup. No external deps.
//
// v0.8 viewer stages (clean-room, own mechanism):
//  - video deck: ±1-frame step (pause + 1/30s seek), playback rate, single
//    loop, A-B loop (playback wraps B→A in the rAF tick), ms timecode,
//    frame capture to PNG (download / clipboard), time markers;
//  - audio deck: whole-file decode → peak buckets drawn on a canvas
//    (progress-tinted, A-B band, marker ticks, playhead), click/drag scrub;
//    oversized or undecodable files fall back to a live AnalyserNode trace
//    while playing;
//  - font stage: FontFace loaded straight off the stream URL, specimen
//    waterfall (12–56px), editable sample text, ligature toggle, glyph grid;
//  - html stage: live preview in a sandboxed iframe (no allow-same-origin)
//    pointed at the gateway's path-shaped sandbox mount so relative sibling
//    assets resolve, plus source/split modes, fixed viewport widths, reload.
//  - table stage: sortable headers (none→asc→desc→none, numeric-aware, stable),
//    substring filter over all loaded rows, fixed-size pages, slice-by-slice
//    growth via meta.nextOffset that merges rows cut by byte boundaries;
//  - image stage: wheel zoom anchored at the cursor (0.25×–8×), pointer-drag
//    pan, backdrop toggle (theme-aware checkerboard ↔ solid).

const KIND_LABELS = {
  video: '视频', audio: '音频', image: '图片', svg: 'SVG',
  pdf: 'PDF', table: '表格', text: '文本', html: 'HTML', font: '字体', binary: '二进制',
};
// Chromium plays none of these containers natively — say so up front.
const VIDEO_CONTAINER_HINTS = { '.mkv': 1, '.avi': 1, '.ogv': 1 };

// whole-file ceiling for the offline waveform decode; above it the audio
// stage skips peaks and drives the canvas from a live analyser instead
const WAVEFORM_MAX_BYTES = 64 * 1024 * 1024;
const WAVE_BUCKETS = 720;
const FRAME_STEP_SECONDS = 1 / 30;
const FONT_SIZES = [12, 16, 24, 36, 56];
const FONT_SPECIMEN = '天地玄黄 宇宙洪荒 · The quick brown fox jumps over the lazy dog · 0123456789 != === => <= ->';
// rows rendered per table page — keeps the DOM bounded for huge delimited files
const TABLE_PAGE_SIZE = 100;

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
/* mm:ss.mmm — the media deck's readout and marker chips */
function fmtTc(t) {
  if (!isFinite(t) || t < 0) t = 0;
  var m = Math.floor(t / 60), s = Math.floor(t % 60), ms = Math.floor((t * 1000) % 1000);
  var ss = s < 10 ? '0' + s : '' + s;
  var mmm = ms < 10 ? '00' + ms : (ms < 100 ? '0' + ms : '' + ms);
  return (m < 10 ? '0' + m : '' + m) + ':' + ss + '.' + mmm;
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

/* canvas colors must follow the page theme; stages register a redraw here */
var themeRedraws = [];
function fireThemeRedraws() {
  for (var i = 0; i < themeRedraws.length; i++) {
    try { themeRedraws[i](); } catch (e) {}
  }
}
function isLightTheme() {
  return document.documentElement.getAttribute('data-wb-theme') === 'light';
}
function setTheme(theme) {
  document.documentElement.setAttribute('data-wb-theme', theme === 'light' ? 'light' : 'dark');
  fireThemeRedraws();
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
    // the text viewer scrolls via the stage; the html source pane is its own
    // scroller — prefer whichever box actually clips this pre
    var s = stage();
    var scroller = (pre.scrollHeight > pre.clientHeight + 4 && pre.clientHeight > 0) ? pre : s;
    scroller.scrollTop = Math.max(0, r.top + scroller.scrollTop - scroller.getBoundingClientRect().top - 60);
    toast('跳到第 ' + lineNo + ' 行');
  } catch (e) {}
}

/* ---- table viewer -------------------------------------------------------- */
/* Deep table view: clicking a column header cycles none→asc→desc→none; a
 * case-insensitive substring filter runs over every loaded cell before
 * pagination; a fixed page size keeps the DOM bounded for huge files; and a
 * truncated slice grows through meta.nextOffset (raw text is accumulated and
 * re-parsed so a row cut by a byte boundary never renders as garbage; sort,
 * filter and page state survive the merge). */
function renderTable(text, kind, opts) {
  opts = opts || {};
  clearStage();
  var isJsonl = kind === 'table' && /\\.(jsonl|ndjson)$/i.test(INIT.ext || '');
  var delim = /\\.(tsv)$/i.test(INIT.ext || '') ? '\\t' : ',';
  var raw = text || '';
  var nextOffset = opts.nextOffset != null ? opts.nextOffset : null;
  var loadedAll = false;      // a load-more round consumed the final slice
  var sortCol = -1;
  var sortDir = 0;            // 0 = unsorted, 1 = asc, -1 = desc
  var filter = '';
  var page = 0;
  var loading = false;
  var cols = [];
  var rows = [];

  var wrap = el('div', 'wb-tablewrap');
  var bar = el('div', 'wb-toolbar');
  var filterInput = el('input', 'wb-input wb-table-filter');
  filterInput.type = 'search';
  filterInput.placeholder = '过滤…';
  filterInput.setAttribute('aria-label', '过滤表格');
  bar.appendChild(filterInput);
  var note = el('span', 'wb-note', '');
  bar.appendChild(note);
  var pager = el('span', 'wb-pager');
  var bPrev = el('button', 'wb-btn', '上一页');
  var bPage = el('span', 'wb-note wb-page-read', '');
  var bNext = el('button', 'wb-btn', '下一页');
  bPrev.title = '上一页';
  bNext.title = '下一页';
  pager.appendChild(bPrev);
  pager.appendChild(bPage);
  pager.appendChild(bNext);
  bar.appendChild(pager);
  var bMore = el('button', 'wb-btn', '加载更多');
  bMore.title = '续读下一段字节切片并合并(保留排序/过滤)';
  bar.appendChild(bMore);
  wrap.appendChild(bar);
  var scroll = el('div', 'wb-table-scroll');
  var table = el('table', 'wb-table');
  var thead = el('thead');
  var trh = el('tr');
  var idx = el('th', 'wb-idx', '#');
  trh.appendChild(idx);
  var tbody = el('tbody');
  table.appendChild(thead);
  table.appendChild(tbody);
  thead.appendChild(trh);
  scroll.appendChild(table);
  wrap.appendChild(scroll);
  stage().appendChild(wrap);

  function cellText(v) {
    return v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  function asNum(s) {
    var t = (s == null ? '' : String(s)).trim();
    if (!t) return NaN;
    var n = Number(t);
    return isFinite(n) ? n : NaN;
  }
  function cmpCells(a, b) {
    var na = asNum(a), nb = asNum(b);
    if (na === na && nb === nb) return na < nb ? -1 : (na > nb ? 1 : 0);
    var la = String(a).toLowerCase(), lb = String(b).toLowerCase();
    return la < lb ? -1 : (la > lb ? 1 : 0);
  }
  /* true only when raw stops exactly at a record boundary: outside quotes and
   * on a newline (a CRLF split leaves a trailing \\r → still partial) */
  function csvTailComplete(t) {
    var q = false;
    for (var i = 0; i < t.length; i++) {
      var ch = t.charAt(i);
      if (q) {
        if (ch === '"') {
          if (t.charAt(i + 1) === '"') i++;
          else q = false;
        }
      } else if (ch === '"') q = true;
    }
    return !q && /\\n$/.test(t);
  }
  /* While more slices remain, the tail of raw can be half a row: parseCsv
   * emits that fragment as a final row and JSON.parse would turn a cut JSONL
   * line into a bogus {value: fragment} row, so both branches drop it. CSV
   * checks quote state too — a quoted multi-line cell cut right after its
   * newline is still a partial row even though raw ends with \\n. */
  function parseRows() {
    var more = nextOffset != null;
    var parsed;
    if (isJsonl) {
      var partial = more && !/\\n$/.test(raw);
      var cut = partial ? raw.slice(0, raw.lastIndexOf('\\n') + 1) : raw;
      parsed = jsonlToRows(cut);
    } else {
      parsed = csvToRows(raw, delim, more && !csvTailComplete(raw));
    }
    cols = parsed.cols;
    rows = parsed.rows;
  }
  function shownIndices() {
    var q = filter.toLowerCase();
    var out = [];
    for (var r = 0; r < rows.length; r++) {
      if (q) {
        var hit = false;
        for (var c = 0; c < cols.length; c++) {
          if (cellText(rows[r][cols[c]]).toLowerCase().indexOf(q) >= 0) { hit = true; break; }
        }
        if (!hit) continue;
      }
      out.push(r);
    }
    if (sortCol >= 0 && sortDir !== 0 && cols[sortCol] != null) {
      var key = cols[sortCol];
      out.sort(function (ia, ib) {
        var d = cmpCells(cellText(rows[ia][key]), cellText(rows[ib][key]));
        if (d === 0) return ia - ib;   // stable: ties keep loaded order
        return sortDir > 0 ? d : -d;
      });
    }
    return out;
  }
  function buildHead() {
    trh.textContent = '';
    trh.appendChild(idx);
    for (var c = 0; c < cols.length; c++) {
      (function (ci) {
        var mark = sortCol === ci ? (sortDir > 0 ? ' ▲' : ' ▼') : '';
        var th = el('th', 'wb-sortable', cols[ci] + mark);
        if (sortCol === ci) th.setAttribute('aria-sort', sortDir > 0 ? 'ascending' : 'descending');
        th.title = '点击排序';
        th.addEventListener('click', function () {
          if (sortCol !== ci) { sortCol = ci; sortDir = 1; }
          else if (sortDir === 1) sortDir = -1;
          else { sortCol = -1; sortDir = 0; }
          page = 0;
          render();
        });
        trh.appendChild(th);
      })(c);
    }
  }
  function render() {
    var shown = shownIndices();
    var pages = Math.max(1, Math.ceil(shown.length / ${'TABLE_PAGE_SIZE'}));
    if (page >= pages) page = pages - 1;
    if (page < 0) page = 0;
    var start = page * ${'TABLE_PAGE_SIZE'};
    var end = Math.min(shown.length, start + ${'TABLE_PAGE_SIZE'});
    buildHead();
    tbody.textContent = '';
    var frag = document.createDocumentFragment();
    for (var k = start; k < end; k++) {
      var rowIdx = shown[k];
      var tr = el('tr');
      /* the # column is the row's original 1-based index in the loaded data
       * (not its sorted/filtered position) so rows stay identifiable */
      tr.appendChild(el('td', 'wb-idx', String(rowIdx + 1)));
      for (var c = 0; c < cols.length; c++) tr.appendChild(el('td', '', cellText(rows[rowIdx][cols[c]])));
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);

    var txt = rows.length + ' 行 × ' + cols.length + ' 列';
    if (filter) txt += ' · 匹配 ' + shown.length + ' 行';
    if (shown.length > ${'TABLE_PAGE_SIZE'}) txt += ' · 显示第 ' + (start + 1) + '–' + end + ' 行';
    if (nextOffset != null || (opts.truncated && !loadedAll)) {
      txt += ' · 已截断(前 ' + fmtSize(opts.shownBytes) + ' / 共 ' + fmtSize(opts.totalBytes) + ')';
    } else if (loadedAll) {
      txt += ' · 已全部加载';
    }
    note.textContent = txt;

    pager.hidden = pages <= 1;
    bPage.textContent = '第 ' + (page + 1) + ' / ' + pages + ' 页';
    bPrev.disabled = page <= 0;
    bNext.disabled = page >= pages - 1;

    if (nextOffset == null) {
      if (bMore.parentNode) bMore.parentNode.removeChild(bMore);
    } else {
      bMore.disabled = loading;
      bMore.textContent = loading ? '加载中…' : '加载更多';
    }
  }

  filterInput.addEventListener('input', function () {
    filter = filterInput.value || '';
    page = 0;
    render();
  });
  bPrev.addEventListener('click', function () {
    if (page > 0) { page--; render(); }
  });
  bNext.addEventListener('click', function () {
    page++;
    render();
  });
  bMore.addEventListener('click', function () {
    if (loading || nextOffset == null) return;
    loading = true;
    render();
    var sep = INIT.metaUrl.indexOf('?') >= 0 ? '&' : '?';
    fetch(INIT.metaUrl + sep + 'offset=' + nextOffset, { headers: { 'x-zprism-token': INIT.token } })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (m) {
        if (!m || !m.ok || typeof m.text !== 'string') throw new Error('片段无效');
        raw += m.text;
        opts.shownBytes = raw.length;
        nextOffset = m.nextOffset != null ? m.nextOffset : null;
        if (nextOffset == null) loadedAll = true;
        loading = false;
        parseRows();
        render();
        toast('已加载 ' + rows.length + ' 行');
      })
      .catch(function (e) {
        loading = false;
        render();
        toast('加载失败:' + e.message);
      });
  });

  parseRows();
  render();
}

function csvToRows(text, delim, dropPartial) {
  var rows = parseCsv(text, delim);
  // the final parsed row is the fragment cut by a slice boundary — hold it
  // back until the next slice completes it (raw has more bytes coming)
  if (dropPartial && rows.length > 1) rows.pop();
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

/* ---- media deck (video + audio) ------------------------------------------- */
/* One mechanism for both kinds: transport bar (frame step for video, rate,
 * loop, A-B, ms timecode) + marker bar; audio additionally gets a waveform
 * canvas. Offline peaks come from a whole-file decodeAudioData; when the
 * file is too big or undecodable, a live AnalyserNode traces while playing. */
function mountMedia(isAudio, meta) {
  clearStage();
  var wrap = el('div', 'wb-media-wrap' + (isAudio ? ' is-audio' : ''));
  var media = document.createElement(isAudio ? 'audio' : 'video');
  media.className = isAudio ? 'wb-audio-ctl' : 'wb-video';
  media.controls = true;
  media.preload = 'metadata';
  media.src = INIT.streamUrl;

  if (isAudio) {
    var card = el('div', 'wb-wave-card');
    var canvas = el('canvas', 'wb-wave-canvas');
    card.appendChild(canvas);
    card.appendChild(media);
    wrap.appendChild(card);
  } else {
    var vp = el('div', 'wb-video-viewport');
    vp.appendChild(media);
    wrap.appendChild(vp);
  }

  var A = null;               // loop point A (seconds) — null = unset
  var B = null;               // loop point B
  var markers = [];           // sorted times
  var rafId = 0;
  var peaks = null;           // Float32Array of normalized 0..1 bucket peaks
  var peaksNoteShown = false;
  var liveWired = false;      // analyser fallback wired onto the element
  var audioCtx = null;
  var analyser = null;
  var timeBuf = null;

  var deck = el('div', 'wb-media-deck');
  var row = el('div', 'wb-toolbar wb-media-row');
  var markerBar = el('div', 'wb-markers');
  var tcRead = el('span', 'wb-mono-readout', '00:00.000 / 00:00.000');

  function curDur() {
    return isFinite(media.duration) && media.duration > 0 ? media.duration : Infinity;
  }
  function updateTime() {
    tcRead.textContent = fmtTc(media.currentTime || 0) + ' / ' +
      (isFinite(media.duration) ? fmtTc(media.duration) : '--:--.---');
  }
  function enforceAb() {
    // wrap B→A while playing; nudged into the past by 4ms so the seek
    // lands before B even after float round-trips
    if (media.paused || A === null || B === null || B <= A) return;
    if ((media.currentTime || 0) >= B - 0.004) media.currentTime = A;
  }

  /* transport */
  if (!isAudio) {
    var stepFrame = function (dir) {
      media.pause();
      var d = curDur();
      media.currentTime = Math.max(0, Math.min(d, (media.currentTime || 0) + dir * ${'FRAME_STEP'}));
    };
    var bPrev = el('button', 'wb-btn', '−1帧');
    var bNext = el('button', 'wb-btn', '+1帧');
    bPrev.title = '后退一帧(按 30fps)';
    bNext.title = '前进一帧(按 30fps)';
    bPrev.addEventListener('click', function () { stepFrame(-1); });
    bNext.addEventListener('click', function () { stepFrame(1); });
    row.appendChild(bPrev);
    row.appendChild(bNext);
  }

  var rateSel = el('select', 'wb-select');
  var RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
  for (var ri = 0; ri < RATES.length; ri++) {
    var opt = el('option', '', RATES[ri] + 'x');
    opt.value = String(RATES[ri]);
    if (RATES[ri] === 1) opt.selected = true;
    rateSel.appendChild(opt);
  }
  rateSel.addEventListener('change', function () {
    media.playbackRate = Number(rateSel.value) || 1;
  });
  row.appendChild(rateSel);

  var bLoop = el('button', 'wb-btn', '循环');
  bLoop.title = '整个文件单曲循环';
  bLoop.addEventListener('click', function () {
    media.loop = !media.loop;
    bLoop.setAttribute('data-active', media.loop ? '1' : '0');
  });
  row.appendChild(bLoop);

  var bA = el('button', 'wb-btn', '设 A');
  var bB = el('button', 'wb-btn', '设 B');
  var bClr = el('button', 'wb-btn', '清 A-B');
  bA.title = '把当前时刻记为循环点 A';
  bB.title = '把当前时刻记为循环点 B';
  function syncAb() {
    bA.textContent = A !== null ? 'A ' + fmtTc(A) : '设 A';
    bB.textContent = B !== null ? 'B ' + fmtTc(B) : '设 B';
    bA.setAttribute('data-active', A !== null ? '1' : '0');
    bB.setAttribute('data-active', B !== null ? '1' : '0');
    if (isAudio) drawWave();
  }
  bA.addEventListener('click', function () {
    A = media.currentTime || 0;
    if (B !== null && B <= A) B = null;
    syncAb();
  });
  bB.addEventListener('click', function () {
    var now = media.currentTime || 0;
    if (A === null) A = 0;
    if (now > A + 0.02) B = now;
    syncAb();
  });
  bClr.addEventListener('click', function () {
    A = null; B = null;
    syncAb();
  });
  row.appendChild(bA); row.appendChild(bB); row.appendChild(bClr);

  if (!isAudio) {
    var captureFrame = function (cb) {
      if (media.readyState < 2 || !media.videoWidth || !media.videoHeight) {
        toast('视频尚未就绪');
        return;
      }
      var cv = document.createElement('canvas');
      cv.width = media.videoWidth;
      cv.height = media.videoHeight;
      var cx = cv.getContext('2d');
      if (!cx) { toast('抓帧失败'); return; }
      try {
        cx.drawImage(media, 0, 0, cv.width, cv.height);
        cv.toBlob(function (blob) { if (blob) cb(blob); }, 'image/png');
      } catch (e) { toast('抓帧失败'); }
    };
    var saveBlob = function (blob, name) {
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 400);
    };
    var bSave = el('button', 'wb-btn', '存帧PNG');
    var bCopy = el('button', 'wb-btn', '复制帧');
    bSave.title = '当前帧存为 PNG';
    bCopy.title = '当前帧复制为图片(失败时转为下载)';
    bSave.addEventListener('click', function () {
      captureFrame(function (blob) {
        var stamp = fmtTc(media.currentTime || 0).replace(/[:.]/g, '-');
        saveBlob(blob, 'frame-' + stamp + '.png');
        toast('已保存帧 ' + media.videoWidth + '×' + media.videoHeight);
      });
    });
    bCopy.addEventListener('click', function () {
      captureFrame(function (blob) {
        var done = false;
        try {
          if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
            navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
              .then(function () { toast('帧已复制'); })
              .catch(function () { saveBlob(blob, 'frame.png'); toast('剪贴板不可用,已转为下载'); });
            done = true;
          }
        } catch (e) {}
        if (!done) { saveBlob(blob, 'frame.png'); toast('剪贴板不可用,已转为下载'); }
      });
    });
    row.appendChild(bSave);
    row.appendChild(bCopy);
  }

  row.appendChild(tcRead);

  /* markers */
  function renderMarkers() {
    markerBar.textContent = '';
    for (var i = 0; i < markers.length; i++) {
      (function (t, idx) {
        var chip = el('button', 'wb-marker-chip', '#' + (idx + 1) + ' ' + fmtTc(t));
        chip.title = '跳到该时刻';
        chip.addEventListener('click', function () {
          media.currentTime = t;
          updateTime();
          if (isAudio) drawWave();
        });
        markerBar.appendChild(chip);
      })(markers[i], i);
    }
    if (isAudio) drawWave();
  }
  var bMark = el('button', 'wb-btn', '打点');
  var bCopyMarks = el('button', 'wb-btn', '复制打点');
  bMark.title = '在当前时刻加一个标记';
  bCopyMarks.title = '复制全部标记时间码';
  bMark.addEventListener('click', function () {
    markers.push(media.currentTime || 0);
    markers.sort(function (x, y) { return x - y; });
    renderMarkers();
  });
  bCopyMarks.addEventListener('click', function () {
    var list = markers.length
      ? markers.map(function (t) { return fmtTc(t); }).join('\\n')
      : fmtTc(media.currentTime || 0);
    (navigator.clipboard ? navigator.clipboard.writeText(list) : Promise.reject())
      .then(function () { toast('已复制 ' + markers.length + ' 个时间码'); })
      .catch(function () { toast('复制失败'); });
  });
  var markRow = el('div', 'wb-toolbar wb-media-row');
  markRow.appendChild(bMark);
  markRow.appendChild(bCopyMarks);

  deck.appendChild(row);
  deck.appendChild(markRow);
  deck.appendChild(markerBar);
  wrap.appendChild(deck);
  stage().appendChild(wrap);

  /* waveform */
  function waveColors() {
    var light = isLightTheme();
    return {
      accent: light ? '#0f766e' : '#2dd4bf',
      dim: light ? '#9cb8ac' : '#3d5348',
      band: light ? 'rgba(15,118,110,.13)' : 'rgba(45,212,191,.13)',
      tick: light ? '#b45309' : '#d9a441',
    };
  }
  function drawWave() {
    if (!isAudio || !canvas) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var cssW = canvas.clientWidth || 640;
    var cssH = canvas.clientHeight || 96;
    var pw = Math.max(4, Math.round(cssW * dpr));
    var ph = Math.max(4, Math.round(cssH * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    var cx = canvas.getContext('2d');
    if (!cx) return;
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx.clearRect(0, 0, cssW, cssH);
    var col = waveColors();
    var dur = curDur();
    var finite = isFinite(dur) && dur > 0;
    var prog = finite ? Math.max(0, Math.min(1, (media.currentTime || 0) / dur)) : 0;

    if (finite && A !== null) {
      var xA = (A / dur) * cssW;
      var xB = B !== null ? (B / dur) * cssW : cssW;
      cx.fillStyle = col.band;
      cx.fillRect(xA, 0, Math.max(2, xB - xA), cssH);
    }

    var midY = cssH * 0.5;
    if (peaks && peaks.length) {
      var bars = peaks.length;
      var stepW = cssW / bars;
      var barW = Math.max(1.5, stepW * 0.62);
      for (var i = 0; i < bars; i++) {
        var x = i * stepW + (stepW - barW) * 0.5;
        var amp = peaks[i] * (cssH * 0.44);
        var played = i / bars <= prog;
        cx.fillStyle = col.accent;
        cx.globalAlpha = played ? 0.95 : 0.35;
        cx.fillRect(x, midY - amp, barW, amp * 2);
      }
      cx.globalAlpha = 1;
    } else if (analyser && timeBuf && !media.paused) {
      analyser.getByteTimeDomainData(timeBuf);
      cx.beginPath();
      cx.strokeStyle = col.accent;
      cx.lineWidth = 1.5;
      var sliceW = cssW / timeBuf.length;
      for (var k = 0; k < timeBuf.length; k++) {
        var v = (timeBuf[k] - 128) / 128;
        var y = midY + v * cssH * 0.46;
        if (k === 0) cx.moveTo(0, y);
        else cx.lineTo(k * sliceW, y);
      }
      cx.stroke();
    } else {
      cx.strokeStyle = col.dim;
      cx.globalAlpha = 0.5;
      cx.beginPath();
      cx.moveTo(0, midY);
      cx.lineTo(cssW, midY);
      cx.stroke();
      cx.globalAlpha = 1;
    }

    if (finite) {
      for (var m = 0; m < markers.length; m++) {
        var mx = (markers[m] / dur) * cssW;
        cx.fillStyle = col.tick;
        cx.globalAlpha = 0.85;
        cx.fillRect(Math.max(0, mx - 0.75), 0, 1.5, cssH);
      }
      cx.globalAlpha = 1;
      var px = prog * cssW;
      cx.fillStyle = col.accent;
      cx.fillRect(Math.max(0, px - 0.75), 0, 1.5, cssH);
    }
  }
  themeRedraws.push(function () { drawWave(); });

  /* whole-file decode → peak buckets. Stride-sampled so a long file costs
   * bounded work; a NUL-free wav/mp3/mp4-aac decodes via the WebAudio path
   * regardless of container support in <audio>. */
  var peaksTried = false;
  function loadPeaks(size) {
    if (peaksTried) return;
    peaksTried = true;
    if (size > ${'WAVEFORM_MAX'}) {
      if (!peaksNoteShown) { peaksNoteShown = true; toast('文件超过 ' + fmtSize(${'WAVEFORM_MAX'}) + ',静态波形不可用(播放时显示实时波形)'); }
      return;
    }
    fetch(INIT.streamUrl)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.arrayBuffer();
      })
      .then(function (buf) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) throw new Error('no AudioContext');
        var ac = new AC();
        return Promise.resolve().then(function () {
          return ac.decodeAudioData(buf);
        }).finally(function () {
          try { if (ac.close) ac.close().catch(function () {}); } catch (e) {}
        });
      })
      .then(function (audio) {
        var ch = audio.getChannelData(0);
        var len = ch.length;
        if (!len) throw new Error('empty');
        var N = ${'WAVE_BUCKETS'};
        var per = Math.max(1, Math.ceil(len / N));
        var count = Math.min(N, Math.max(1, Math.ceil(len / per)));
        var out = new Float32Array(count);
        var mx = 0.0001;
        for (var i = 0; i < out.length; i++) {
          var start = i * per;
          var end = Math.min(len, start + per);
          var stride = Math.max(1, Math.floor((end - start) / 4096));
          var pk = 0;
          for (var j = start; j < end; j += stride) {
            var v = ch[j] < 0 ? -ch[j] : ch[j];
            if (v > pk) pk = v;
          }
          out[i] = pk;
          if (pk > mx) mx = pk;
        }
        for (i = 0; i < out.length; i++) out[i] = Math.max(0.04, out[i] / mx);
        peaks = out;
        drawWave();
      })
      .catch(function () {
        peaks = null;
        if (!peaksNoteShown) {
          peaksNoteShown = true;
          toast('波形解码失败——播放时显示实时波形');
        }
      });
  }

  /* scrub */
  if (isAudio) {
    var scrubbing = false;
    var seekAt = function (clientX) {
      var dur = media.duration;
      if (!isFinite(dur) || dur <= 0) return;
      var r = canvas.getBoundingClientRect();
      var ratio = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
      media.currentTime = ratio * dur;
      updateTime();
      drawWave();
    };
    canvas.addEventListener('pointerdown', function (ev) {
      scrubbing = true;
      try { if (canvas.setPointerCapture) canvas.setPointerCapture(ev.pointerId); } catch (e) {}
      seekAt(ev.clientX);
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (scrubbing) seekAt(ev.clientX);
    });
    canvas.addEventListener('pointerup', function () { scrubbing = false; });
    canvas.addEventListener('pointercancel', function () { scrubbing = false; });
  }

  /* tick loop: A-B wrap + timecode + (audio) canvas while playing */
  function tick() {
    rafId = 0;
    updateTime();
    enforceAb();
    if (isAudio) drawWave();
    if (!media.paused && !media.ended) rafId = requestAnimationFrame(tick);
  }
  media.addEventListener('play', function () {
    // analyser fallback only when offline peaks are absent — wiring a
    // MediaElementSource otherwise needlessly reroutes the audio graph
    if (isAudio && !peaks && !liveWired) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        try {
          audioCtx = new AC();
          var src = audioCtx.createMediaElementSource(media);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 512;
          timeBuf = new Uint8Array(analyser.frequencyBinCount);
          src.connect(analyser);
          analyser.connect(audioCtx.destination);
          liveWired = true;
        } catch (e) {
          try { if (audioCtx && audioCtx.close) audioCtx.close().catch(function () {}); } catch (err) {}
          audioCtx = null;
          analyser = null;
          timeBuf = null;
          liveWired = false;
        }
      }
    }
    if (audioCtx && audioCtx.state === 'suspended' && audioCtx.resume) {
      audioCtx.resume().catch(function () {});
    }
    if (!rafId) rafId = requestAnimationFrame(tick);
  });
  media.addEventListener('pause', function () {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    updateTime();
    if (isAudio) drawWave();
  });
  media.addEventListener('timeupdate', function () {
    if (media.paused) { updateTime(); enforceAb(); if (isAudio) drawWave(); }
  });
  media.addEventListener('seeked', function () {
    updateTime();
    if (isAudio) drawWave();
  });
  media.addEventListener('loadedmetadata', function () {
    updateTime();
    if (isAudio) drawWave();
  });
  media.addEventListener('error', function () {
    clearStage();
    hint('媒体加载失败——格式可能不受支持,试试「下载」');
  });

  if (VIDEO_CONTAINER_HINTS[(INIT.ext || '').toLowerCase()]) {
    hint('此容器格式 Chromium 通常无法直接解码——下载后用本地播放器打开');
  }
  if (isAudio) loadPeaks(meta.size || 0);
  updateTime();
  if (isAudio) drawWave();
}

/* ---- font specimen --------------------------------------------------------- */
function mountFont(meta) {
  clearStage();
  var FAMILY = 'zpSpecimen';
  var bar = el('div', 'wb-toolbar');
  var input = el('input', 'wb-input');
  input.type = 'text';
  input.value = ${'FONT_SPECIMEN'};
  input.placeholder = '输入样张测试文本…';
  input.style.minWidth = '220px';
  bar.appendChild(input);
  var ligaBtn = el('button', 'wb-btn', '连字: 开');
  ligaBtn.title = '切换编程连字(liga/calt)';
  ligaBtn.setAttribute('data-active', '1');
  bar.appendChild(ligaBtn);
  if (meta.size) bar.appendChild(el('span', 'wb-note', fmtSize(meta.size)));
  stage().appendChild(bar);

  var scroll = el('div', 'wb-font-scroll');
  var samples = [];
  for (var i = 0; i < ${'FONT_SIZES'}.length; i++) {
    (function (sz) {
      var card = el('div', 'wb-font-row');
      card.appendChild(el('span', 'wb-font-size-tag', sz + 'px'));
      var sp = el('div', 'wb-font-sample', input.value);
      sp.style.fontSize = sz + 'px';
      sp.style.fontFamily = '"' + FAMILY + '", -apple-system, "PingFang SC", "Segoe UI", sans-serif';
      card.appendChild(sp);
      samples.push(sp);
      scroll.appendChild(card);
    })(${'FONT_SIZES'}[i]);
  }
  var glyphCard = el('div', 'wb-font-row');
  glyphCard.appendChild(el('span', 'wb-font-size-tag', '字符格栅'));
  var grid = el('div', 'wb-glyph-grid');
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=[]{};:,.<>/?\\\\|~';
  for (var g = 0; g < chars.length; g++) {
    (function (ch) {
      var cell = el('span', 'wb-glyph-cell', ch);
      cell.style.fontFamily = '"' + FAMILY + '", ui-monospace, Menlo, monospace';
      grid.appendChild(cell);
    })(chars.charAt(g));
  }
  glyphCard.appendChild(grid);
  scroll.appendChild(glyphCard);
  stage().appendChild(scroll);

  var ligaOn = true;
  function applyLiga() {
    var feat = ligaOn ? '"liga" 1, "calt" 1' : '"liga" 0, "calt" 0';
    for (var i = 0; i < samples.length; i++) samples[i].style.fontFeatureSettings = feat;
    ligaBtn.textContent = '连字: ' + (ligaOn ? '开' : '关');
    ligaBtn.setAttribute('data-active', ligaOn ? '1' : '0');
  }
  applyLiga();
  input.addEventListener('input', function () {
    var txt = input.value || ${'FONT_SPECIMEN'};
    for (var i = 0; i < samples.length; i++) samples[i].textContent = txt;
  });
  ligaBtn.addEventListener('click', function () {
    ligaOn = !ligaOn;
    applyLiga();
  });

  if (typeof FontFace === 'function' && document.fonts) {
    var face = new FontFace(FAMILY, 'url("' + INIT.streamUrl + '")');
    face.load().then(function (loaded) {
      document.fonts.add(loaded);
    }).catch(function () {
      var note = el('div', 'wb-hint', '字体加载失败——文件可能不是可用字体,或格式(变异字体/COLR?)不受支持');
      scroll.insertBefore(note, scroll.firstChild);
    });
  } else {
    hint('当前环境不支持 FontFace API,以下样张显示的是回退字体');
  }
}

/* ---- html live preview ------------------------------------------------------ */
function mountHtml(meta) {
  clearStage();
  var hasSandbox = Boolean(INIT.sandboxUrl);
  var text = meta.text != null ? meta.text : '';

  var bar = el('div', 'wb-toolbar');
  var modeSeg = el('div', 'wb-seg');
  var vpSeg = el('div', 'wb-seg');
  var layout = 'preview';   // preview | split | source
  var vpMode = 'desktop';   // desktop | tablet | mobile
  var lineJumped = false;

  var shell = el('div', 'wb-htmlshell');
  var previewPane = el('div', 'wb-html-preview');
  var frameWrap = el('div', 'wb-html-frame-wrap');
  var frame = document.createElement('iframe');
  // no allow-same-origin: the previewed page runs in an opaque origin and
  // cannot reach the gateway page, its parent, or storage; scripts stay on
  // so live demos work
  frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-popups');
  frame.className = 'wb-html-frame';
  frame.title = 'HTML 预览';
  frameWrap.appendChild(frame);
  previewPane.appendChild(frameWrap);
  var srcPane = el('pre', 'wb-pre wb-html-src');
  srcPane.textContent = text;
  srcPane.hidden = true;
  shell.appendChild(previewPane);
  shell.appendChild(srcPane);
  stage().appendChild(bar);
  stage().appendChild(shell);

  function applyMode() {
    previewPane.hidden = layout === 'source';
    srcPane.hidden = layout === 'preview';
    shell.setAttribute('data-layout', layout);
    var kids = modeSeg.children;
    for (var i = 0; i < kids.length; i++) kids[i].setAttribute('data-active', kids[i]._mode === layout ? '1' : '0');
    if (!previewPane.hidden && !lineJumped && INIT.lineStart && text) {
      lineJumped = true;
      jumpToLine(srcPane, INIT.lineStart);
    }
  }
  var MODES = [['preview', '预览'], ['split', '分屏'], ['source', '源码']];
  for (var mi = 0; mi < MODES.length; mi++) {
    (function (id, label) {
      var b = el('button', 'wb-seg-btn', label);
      b._mode = id;
      b.addEventListener('click', function () {
        layout = id;
        applyMode();
      });
      modeSeg.appendChild(b);
    })(MODES[mi][0], MODES[mi][1]);
  }
  bar.appendChild(modeSeg);

  var VPS = [['desktop', '桌面', '100%'], ['tablet', '768', '768px'], ['mobile', '390', '390px']];
  for (var vi = 0; vi < VPS.length; vi++) {
    (function (id, label, w) {
      var b = el('button', 'wb-seg-btn', label);
      b._vp = id;
      b.addEventListener('click', function () {
        vpMode = id;
        frameWrap.style.width = w;
        var kids = vpSeg.children;
        for (var i = 0; i < kids.length; i++) kids[i].setAttribute('data-active', kids[i]._vp === id ? '1' : '0');
      });
      vpSeg.appendChild(b);
    })(VPS[vi][0], VPS[vi][1], VPS[vi][2]);
  }
  bar.appendChild(vpSeg);

  var bReload = el('button', 'wb-btn', '刷新');
  bReload.title = '重载预览(绕过缓存)';
  bReload.addEventListener('click', function () {
    if (!INIT.sandboxUrl) return;
    frame.src = INIT.sandboxUrl + '?_t=' + Date.now();
  });
  bar.appendChild(bReload);

  if (hasSandbox) {
    frame.src = INIT.sandboxUrl;
  } else {
    var note = el('div', 'wb-html-nosb', '网关无沙盒挂载(版本过旧)——仅源码可用');
    frameWrap.appendChild(note);
    layout = 'source';
  }

  if (meta.truncated) {
    bar.appendChild(el('span', 'wb-note', '源码已截断(前 ' + fmtSize(text.length) + ' / 共 ' + fmtSize(meta.size) + ')'));
  }
  applyMode();
  var kids2 = vpSeg.children;
  for (var vi2 = 0; vi2 < kids2.length; vi2++) kids2[vi2].setAttribute('data-active', kids2[vi2]._vp === 'desktop' ? '1' : '0');
}

/* ---- image stage (pan-zoom + backdrop toggle) ------------------------------- */
/* Raster and SVG both land here (same <img class="wb-img">). Wheel zooms about
 * the cursor (0.25×–8×), pointer drag pans; both are plain transforms on the
 * image (translate + scale, origin 0 0), so nothing reflows. The backdrop
 * (default checkerboard, or a solid token) lives on the stage element and
 * follows data-wb-theme through CSS. Every listener sits on a node inside the
 * stage subtree, so clearStage() unmounts them — no window-level leaks. */
function mountImage(meta) {
  clearStage();
  var MIN_SCALE = 0.25, MAX_SCALE = 8, ZOOM_STEP = 1.25;
  var scale = 1, tx = 0, ty = 0;
  var dragging = false, lastX = 0, lastY = 0;
  var solid = false;

  var wrap = el('div', 'wb-img-wrap');
  var bar = el('div', 'wb-toolbar wb-img-bar');
  var bOut = el('button', 'wb-btn', '－');
  bOut.title = '缩小';
  var bIn = el('button', 'wb-btn', '＋');
  bIn.title = '放大';
  var bReset = el('button', 'wb-btn', '重置');
  bReset.title = '回到 100% 且平移归零';
  var read = el('span', 'wb-note wb-zoom-read', '100%');
  var bBg = el('button', 'wb-btn', '背景: 棋盘');
  bBg.title = '切换背景: 棋盘 / 纯色';
  bBg.setAttribute('data-active', '0');
  bar.appendChild(bOut);
  bar.appendChild(bIn);
  bar.appendChild(bReset);
  bar.appendChild(read);
  bar.appendChild(bBg);

  var box = el('div', 'wb-img-stage');
  var img = document.createElement('img');
  img.className = 'wb-img';
  img.alt = meta.name || INIT.name;
  img.src = INIT.streamUrl;
  img.draggable = false;
  img.addEventListener('error', function () { renderBinary(meta); });

  function apply() {
    img.style.transform = 'translate(' + tx + 'px, ' + ty + 'px) scale(' + scale + ')';
    read.textContent = Math.round(scale * 100) + '%';
  }
  function clampScale(s) {
    return Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));
  }
  /* keep the image point under (clientX, clientY) fixed: the rendered top-left
   * is layout offset + translate (transform-origin 0 0, so scale never moves
   * it), which gives the image-local coordinates before/after directly */
  function zoomAt(clientX, clientY, next) {
    var s1 = clampScale(next);
    if (s1 === scale) return;
    var r = box.getBoundingClientRect();
    var px = clientX - r.left, py = clientY - r.top;
    var ox = img.offsetLeft + tx, oy = img.offsetTop + ty;
    var ix = (px - ox) / scale, iy = (py - oy) / scale;
    scale = s1;
    tx = px - img.offsetLeft - ix * scale;
    ty = py - img.offsetTop - iy * scale;
    apply();
  }
  function zoomCenter(next) {
    var r = box.getBoundingClientRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, next);
  }
  bIn.addEventListener('click', function () { zoomCenter(scale * ZOOM_STEP); });
  bOut.addEventListener('click', function () { zoomCenter(scale / ZOOM_STEP); });
  bReset.addEventListener('click', function () {
    scale = 1; tx = 0; ty = 0;
    apply();
  });
  bBg.addEventListener('click', function () {
    solid = !solid;
    box.classList.toggle('wb-img-bg-solid', solid);
    bBg.textContent = solid ? '背景: 纯色' : '背景: 棋盘';
    bBg.setAttribute('data-active', solid ? '1' : '0');
  });
  box.addEventListener('wheel', function (ev) {
    ev.preventDefault();
    var factor = ev.deltaY < 0 ? ZOOM_STEP : (ev.deltaY > 0 ? 1 / ZOOM_STEP : 1);
    zoomAt(ev.clientX, ev.clientY, scale * factor);
  }, { passive: false });
  box.addEventListener('pointerdown', function (ev) {
    if (ev.button != null && ev.button !== 0) return;
    dragging = true;
    lastX = ev.clientX;
    lastY = ev.clientY;
    box.classList.add('is-dragging');
    try { if (box.setPointerCapture) box.setPointerCapture(ev.pointerId); } catch (e) {}
    ev.preventDefault();
  });
  box.addEventListener('pointermove', function (ev) {
    if (!dragging) return;
    tx += ev.clientX - lastX;
    ty += ev.clientY - lastY;
    lastX = ev.clientX;
    lastY = ev.clientY;
    apply();
  });
  function endDrag() {
    if (!dragging) return;
    dragging = false;
    box.classList.remove('is-dragging');
  }
  box.addEventListener('pointerup', endDrag);
  box.addEventListener('pointercancel', endDrag);

  box.appendChild(img);
  wrap.appendChild(bar);
  wrap.appendChild(box);
  stage().appendChild(wrap);
  apply();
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
  stage().insertBefore(h, stage().firstChild);
}

/* ---- boot ------------------------------------------------------------------ */
function mount(meta) {
  buildTop(meta);
  var kind = INIT.kind === 'auto' ? meta.kind : INIT.kind;
  // binary=true is FORCED for stream kinds (video/audio/pdf/font/raster
  // images) — it means "never render as text", not "no viewer". Only a
  // sniffed binary (NUL) of a non-stream kind falls to the binary fallback.
  // (v0.5–v0.7 keyed the first branch off meta.binary and routed every
  // forced-binary kind to the fallback; no suite ever opened real media.)
  var streamKind = kind === 'video' || kind === 'audio' || kind === 'pdf'
    || kind === 'font' || (kind === 'image' && (INIT.ext || '').toLowerCase() !== '.svg');
  if (meta.binary && !streamKind) kind = 'binary';
  $('wb-badge').textContent = (INIT.kind === 'auto' ? meta.kind : INIT.kind).toUpperCase();
  document.title = (meta.name || INIT.name) + ' · zcode-prism omni';
  switch (kind) {
    case 'video':
      mountMedia(false, meta);
      break;
    case 'audio':
      mountMedia(true, meta);
      break;
    case 'font':
      if (meta.size != null) mountFont(meta);
      else renderBinary(meta);
      break;
    case 'image':
    case 'svg':
      mountImage(meta);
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
      if (meta.text != null) {
        renderTable(meta.text, 'table', {
          truncated: meta.truncated,
          shownBytes: (meta.text || '').length,
          totalBytes: meta.size,
          nextOffset: meta.nextOffset,
        });
      } else {
        renderBinary(meta);
      }
      break;
    case 'html':
      if (meta.text != null) mountHtml(meta);
      else renderBinary(meta);
      break;
    case 'text':
      if (meta.text != null) {
        renderText(meta.text, { truncated: meta.truncated, shownBytes: (meta.text || '').length, totalBytes: meta.size, lineStart: INIT.lineStart });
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
:root {
  color-scheme: dark;
  /* image-stage backdrop tokens: checkerboard (default) + solid toggle,
     defined here so the theme variants stay in one place */
  --wb-img-checker-a: #1a2620;
  --wb-img-checker-b: #121b16;
  --wb-img-checker-light-a: #e6efe9;
  --wb-img-checker-light-b: #f2f7f4;
  --wb-img-solid: #0a0f0c;
  --wb-img-solid-light: #eaf2ee;
}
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
.wb-btn[data-active='1'] { color: #0a100d; background: #2dd4bf; border-color: #2dd4bf; font-weight: 600; }
.wb-btn-primary { color: #0a100d; background: #2dd4bf; border-color: #2dd4bf; font-weight: 600; }
.wb-btn-primary:hover { color: #0a100d; background: #5eead4; }
html[data-wb-theme='light'] .wb-btn { color: #24322b; background: #f7faf8; border-color: #c4d6cc; }
html[data-wb-theme='light'] .wb-btn[data-active='1'] { color: #ffffff; background: #0f766e; border-color: #0f766e; }
#wb-stage { flex: 1; min-height: 0; overflow: auto; position: relative; display: flex; flex-direction: column; }
.wb-toolbar {
  display: flex; align-items: center; gap: 10px;
  padding: 6px 12px;
  border-bottom: 1px solid #22312a;
  position: sticky; top: 0;
  background: #101713ee;
  backdrop-filter: blur(4px);
  z-index: 2;
  flex-wrap: wrap;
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
.wb-table-filter { min-width: 150px; }
.wb-pager { display: inline-flex; align-items: center; gap: 6px; }
.wb-pager[hidden] { display: none; }
.wb-table thead th.wb-sortable { cursor: pointer; user-select: none; white-space: nowrap; }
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
.wb-video-viewport { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; background: #0a0f0c; padding: 12px; }
.wb-video { max-width: 100%; max-height: 100%; width: auto; height: auto; }

/* media deck */
.wb-media-wrap { min-height: 100%; display: flex; flex-direction: column; }
.wb-media-deck { flex: none; border-top: 1px solid #22312a; background: #0d1411; }
html[data-wb-theme='light'] .wb-media-deck { border-top-color: #d3e2da; background: #edf4f0; }
.wb-media-row { gap: 6px; padding: 6px 10px; }
.wb-mono-readout {
  font: 11px ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
  color: #7f948a;
  margin-left: auto;
  white-space: nowrap;
}
html[data-wb-theme='light'] .wb-mono-readout { color: #5b6f64; }
.wb-select, .wb-input {
  font: 12px -apple-system, 'PingFang SC', sans-serif;
  color: #d7e2dc;
  background: #18231d;
  border: 1px solid #2b3b32;
  border-radius: 5px;
  padding: 4px 6px;
}
.wb-input { padding: 4px 10px; min-width: 180px; }
html[data-wb-theme='light'] .wb-select, html[data-wb-theme='light'] .wb-input { color: #24322b; background: #f7faf8; border-color: #c4d6cc; }
.wb-markers { display: flex; flex-wrap: wrap; gap: 5px; padding: 2px 10px 8px; min-height: 12px; }
.wb-marker-chip {
  font: 10.5px ui-monospace, monospace;
  color: #d9a441;
  background: #1a231d;
  border: 1px solid #4a3b20;
  border-radius: 4px;
  padding: 2px 6px;
  cursor: pointer;
}
.wb-marker-chip:hover { border-color: #d9a441aa; color: #ecc56a; }
html[data-wb-theme='light'] .wb-marker-chip { color: #8a6a1f; background: #f7f1df; border-color: #d9c48a; }

/* audio waveform */
.wb-wave-card {
  flex: 1; min-height: 0;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 14px; padding: 18px 16px 8px;
}
.wb-wave-canvas {
  display: block; width: 100%; height: 96px;
  border: 1px solid #22312a;
  border-radius: 6px;
  background: #0a100d;
  cursor: crosshair;
  touch-action: none;
}
html[data-wb-theme='light'] .wb-wave-canvas { border-color: #d3e2da; background: #eaf2ee; }
.wb-audio-ctl { width: min(560px, 92%); }

/* font specimen */
.wb-font-scroll { flex: 1; min-height: 0; overflow: auto; padding: 14px 16px 28px; display: flex; flex-direction: column; gap: 12px; }
.wb-font-row { display: flex; align-items: baseline; gap: 12px; border-bottom: 1px dashed #1d2a23; padding-bottom: 10px; }
html[data-wb-theme='light'] .wb-font-row { border-bottom-color: #d3e2da; }
.wb-font-size-tag { flex: none; width: 64px; font: 10.5px ui-monospace, monospace; color: #7f948a; }
.wb-font-sample { color: inherit; word-break: break-word; line-height: 1.35; min-width: 0; }
.wb-glyph-grid { display: flex; flex-wrap: wrap; gap: 2px; min-width: 0; }
.wb-glyph-cell {
  width: 26px; height: 26px;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 14px;
  border: 1px solid #1d2a23;
  border-radius: 4px;
  color: inherit;
}
html[data-wb-theme='light'] .wb-glyph-cell { border-color: #d3e2da; }

/* html live preview */
.wb-htmlshell { flex: 1; min-height: 0; display: flex; overflow: hidden; }
.wb-htmlshell[data-layout='split'] { flex-direction: row; }
.wb-htmlshell[data-layout='source'] { flex-direction: column; }
.wb-html-preview {
  flex: 1; min-width: 0; min-height: 0;
  display: flex; justify-content: center;
  overflow: auto;
  padding: 10px;
  background:
    conic-gradient(#141f19 25%, #0e1613 0 50%, #141f19 0 75%, #0e1613 0) 0 0/24px 24px;
}
html[data-wb-theme='light'] .wb-html-preview { background: conic-gradient(#e2ede7 25%, #eef5f1 0 50%, #e2ede7 0 75%, #eef5f1 0) 0 0/24px 24px; }
.wb-htmlshell[data-layout='split'] .wb-html-preview { border-right: 1px solid #22312a; }
html[data-wb-theme='light'] .wb-htmlshell[data-layout='split'] .wb-html-preview { border-right-color: #d3e2da; }
.wb-html-frame-wrap { width: 100%; height: 100%; transition: width .15s ease; }
.wb-html-frame { width: 100%; height: 100%; border: 0; border-radius: 6px; background: #fff; box-shadow: 0 2px 16px #0006; }
.wb-html-src { flex: 1; min-height: 0; overflow: auto; }
.wb-html-nosb { padding: 18px; color: #d9a441; font: 12px ui-monospace, monospace; }
.wb-seg { display: inline-flex; border: 1px solid #2b3b32; border-radius: 5px; overflow: hidden; }
html[data-wb-theme='light'] .wb-seg { border-color: #c4d6cc; }
.wb-seg-btn {
  height: 24px; border: 0; background: transparent;
  padding: 0 9px;
  font: 11.5px -apple-system, 'PingFang SC', sans-serif;
  color: #7f948a;
  cursor: pointer;
}
.wb-seg-btn + .wb-seg-btn { border-left: 1px solid #2b3b32; }
html[data-wb-theme='light'] .wb-seg-btn { color: #5b6f64; }
html[data-wb-theme='light'] .wb-seg-btn + .wb-seg-btn { border-left-color: #c4d6cc; }
.wb-seg-btn[data-active='1'] { background: #2dd4bf22; color: #5eead4; font-weight: 600; }
html[data-wb-theme='light'] .wb-seg-btn[data-active='1'] { background: #0f766e1a; color: #0f766e; }

.wb-img {
  display: block; margin: 24px auto; max-width: calc(100% - 48px); max-height: calc(100% - 48px);
  border-radius: 6px; box-shadow: 0 4px 24px #0008;
  background:
    conic-gradient(#1a2620 25%, #121b16 0 50%, #1a2620 0 75%, #121b16 0) 0 0/24px 24px;
}
html[data-wb-theme='light'] .wb-img { box-shadow: 0 4px 24px #0002; background: conic-gradient(#e6efe9 25%, #f2f7f4 0 50%, #e6efe9 0 75%, #f2f7f4 0) 0 0/24px 24px; }
/* image stage: the backdrop (checker / solid, per theme) lives on the stage
   element, so the image transform never drags it along */
.wb-img-wrap { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.wb-img-stage {
  flex: 1; min-height: 0; position: relative; overflow: hidden;
  display: flex; align-items: center; justify-content: center;
  cursor: grab; touch-action: none;
  background: conic-gradient(var(--wb-img-checker-a) 25%, var(--wb-img-checker-b) 0 50%, var(--wb-img-checker-a) 0 75%, var(--wb-img-checker-b) 0) 0 0/24px 24px;
}
html[data-wb-theme='light'] .wb-img-stage { background: conic-gradient(var(--wb-img-checker-light-a) 25%, var(--wb-img-checker-light-b) 0 50%, var(--wb-img-checker-light-a) 0 75%, var(--wb-img-checker-light-b) 0) 0 0/24px 24px; }
.wb-img-stage.wb-img-bg-solid { background: var(--wb-img-solid); }
html[data-wb-theme='light'] .wb-img-stage.wb-img-bg-solid { background: var(--wb-img-solid-light); }
.wb-img-stage.is-dragging { cursor: grabbing; }
.wb-img-stage .wb-img,
html[data-wb-theme='light'] .wb-img-stage .wb-img {
  margin: 0; max-width: 100%; max-height: 100%;
  transform-origin: 0 0; background: transparent;
  will-change: transform;
}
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

/* JS constants that live on the module side get spliced into the embedded
 * page script verbatim (single source of truth for thresholds/sizes). The
 * template interpolates them as bare identifiers; word-boundary replaces
 * turn them into JSON literals. */
function embedConstants(js) {
  return js
    .replace(/\bFRAME_STEP\b/g, JSON.stringify(FRAME_STEP_SECONDS))
    .replace(/\bWAVEFORM_MAX\b/g, JSON.stringify(WAVEFORM_MAX_BYTES))
    .replace(/\bWAVE_BUCKETS\b/g, JSON.stringify(WAVE_BUCKETS))
    .replace(/\bFONT_SIZES\b/g, JSON.stringify(FONT_SIZES))
    .replace(/\bFONT_SPECIMEN\b/g, JSON.stringify(FONT_SPECIMEN))
    .replace(/\bTABLE_PAGE_SIZE\b/g, JSON.stringify(TABLE_PAGE_SIZE))
    .replace(/\bVIDEO_CONTAINER_HINTS\b/g, JSON.stringify(VIDEO_CONTAINER_HINTS));
}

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
    sandboxUrl: ctx.sandboxUrl == null ? null : String(ctx.sandboxUrl),
    theme: ctx.theme === 'light' ? 'light' : 'dark',
    lineStart: ctx.lineStart || null,
    lineEnd: ctx.lineEnd || null,
  };
  // function-form replacement: a string replacement would interpret $' / $`
  // / $& / $$ patterns inside a raw basename/path (e.g. 发票$'.md) as replace
  // tokens and corrupt the whole inline script
  const js = embedConstants(WORKBENCH_JS.replace('%%INIT%%', () => embedJson(init)));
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
