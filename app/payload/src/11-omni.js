  /* ---- omni (v0.5) ----------------------------------------------------- *
   * Local-file/URL activation + right-click actions + workbench panel.
   * Zero DOM mutation in chat text: bare URLs and file paths are lit up with
   * the CSS Custom Highlight API (Range → Highlight registry), so React's
   * text nodes are never split. Left-click opens the gateway's workbench in
   * an in-app floating panel (iframe → 127.0.0.1 streaming gateway run by
   * the daemon); the daemon's meta (baseUrl+token) arrives via setData.
   * Everything else lives in the context menu — no hover bars. */
  var LS_OMNI_TARGET_KEY = '__zprism-omni-linktarget'; // 'panel' | 'external'
  var LS_OMNI_PANEL_KEY = '__zprism-omni-panel';       // { l, t, w, h }
  var LS_OMNI_META_KEY = '__zprism-omni-meta';         // cached gateway meta
  var OMNI_CONV_SEL = '[data-testid="conversation"]';
  var OMNI_EXCLUDE_SEL =
    'pre, code, a[href], button, svg, script, style, noscript, textarea, input, select, ' +
    '[contenteditable="true"], #zprism-hud, #zprism-vial-dock, #zprism-vial-pop, ' +
    '#zprism-omni-panel, #zprism-omni-menu, [data-zprism-owned]';
  var OMNI_URL_RE = /https?:\/\/[^\s<>"'`\]]+/g;
  var OMNI_LOCALHOST_RE = /localhost:[0-9]{2,5}(?:\/[^\s<>"'`\]]*)?/g;
  /* Path shape regexes accept BOTH separators and a Windows drive prefix.
   * Windows chat text spells paths `C:\Users\me\a.ts`; a POSIX-only `\/` body
   * left every such path dark, so the whole omni layer (highlight → hit test →
   * context menu → open-with) never engaged there. A bare leading `\` is
   * deliberately NOT an absolute lead-in: `\\server\share\x.ts` is a UNC
   * remote share and the gateway rejects those (isRemoteSharePath), so it must
   * stay dark instead of offering a menu that always 403s. */
  var OMNI_ABS_PATH_RE = /(?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|\/)(?:[\w.@+\-]+[\\/])*[\w.@+\-]+\.[A-Za-z0-9]{1,8}/g;
  var OMNI_REL_PATH_RE = /(?<![\\\w@:/.+-])(?:[\w@+\-]+[\\/])+[\w@+\-]*\.[A-Za-z0-9]{1,8}/g;
  var OMNI_LINE_SUFFIX_RE = /^(#L(\d+)(?:-L?(\d+))?|:(\d+)(?:(?::(\d+))|-(\d+))?)/;
  var OMNI_TRAILING_PUNCT_RE = /[.,;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u3001\uff09\u3011\u300b"')\]]+$/;
  var OMNI_QUICK_RE = /https?:\/\/|localhost:[0-9]|~[\\/]|\.{1,2}[\\/]|[A-Za-z]:[\\/]/;
  var OMNI_REL_HINT_RE = /[\w@+\-]\.[A-Za-z0-9]{1,8}[\\/]/;
  var OMNI_PATH_HINT_RE = /[\\/][\w.@+\-]+\.[A-Za-z0-9]{1,8}/;
  /* path candidates must end in a KNOWN extension (upstream-parity semantic
   * gate): shape regexes alone light up model ids like magpie/workbuddy/glm-5.3
   * (.3 parses as an ext). Union of the upstream hand list and the gateway's
   * own MIME table + common archives — mirrored by omni-linkify-test.mjs. */
  var OMNI_PATH_EXTS = ',js,mjs,cjs,jsx,ts,mts,cts,tsx,json,jsonc,yaml,yml,toml,ini,env,conf,' +
    'md,mdx,txt,log,rst,css,scss,less,vue,svelte,html,htm,' +
    'py,rb,go,rs,java,kt,swift,c,h,cpp,hpp,cs,php,lua,sh,bash,zsh,ps1,bat,cmd,' +
    'sql,graphql,proto,xml,lock,dockerfile,' +
    'csv,tsv,jsonl,ndjson,mmd,srt,vtt,' +
    'svg,png,jpg,jpeg,webp,gif,ico,avif,bmp,pdf,' +
    'mp4,m4v,mov,webm,mkv,avi,ogv,mp3,wav,ogg,opus,m4a,aac,flac,' +
    'ttf,otf,woff,woff2,tar,gz,bz2,xz,zip,7z,3gp,wasm,';
  function omniPathExt(token) {
    var base = String(token || '').split('?')[0].split('#')[0];
    var slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
    if (slash >= 0) base = base.slice(slash + 1);
    var dot = base.lastIndexOf('.');
    if (dot <= 0 || dot === base.length - 1) return ''; // no ext / dotfile
    return base.slice(dot + 1).toLowerCase();
  }
  function omniIsKnownPath(token) {
    var ext = omniPathExt(token);
    return !!ext && OMNI_PATH_EXTS.indexOf(',' + ext + ',') !== -1;
  }

  var omniCfg = { enabled: true, linkTarget: 'panel' };
  var omni = { _hlUrl: null, _hlPath: null }; // Highlight registry refs
  var omniMeta = null;          // { baseUrl, token } from daemon push
  var omniOpenApps = [];        // [{ id, label, kind }] discovered via GET /open-with/apps
  var omniOpenAppsKey = '';     // baseUrl|token for current cached apps list
  var omniOpenAppsAt = 0;
  var panelBroken = false;      // iframe route failed once → degrade to external
  var panelAlive = false;
  var panelWatch = 0;
  var omniTracked = [];         // { node, start, end, type, raw, path, url, lineStart, lineEnd }
  var omniCounts = { urls: 0, paths: 0 };
  var omniScanTimer = 0;
  var omniHoverAt = 0;

  try { omniCfg.linkTarget = localStorage.getItem(LS_OMNI_TARGET_KEY) === 'external' ? 'external' : 'panel'; } catch (e) {}
  try {
    var omniMetaCache = JSON.parse(localStorage.getItem(LS_OMNI_META_KEY) || 'null');
    if (omniMetaCache && omniMetaCache.baseUrl && omniMetaCache.token) omniMeta = omniMetaCache;
  } catch (e) {}

  function omniStyleText() {
    var brand = 'var(--color-brand, #2dd4bf)';
    return '::highlight(zp-omni-url){color:' + brand + ';text-decoration:underline}' +
      '::highlight(zp-omni-path){color:' + brand + ';background-color:color-mix(in srgb,' + brand + ' 12%,transparent);text-decoration:underline dotted}' +
      'html[data-zp-omni-hover]{cursor:pointer}' +
      '#zprism-omni-toast{position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:2147483000;' +
      'background:var(--color-toast,var(--color-panel,#18231d));color:var(--color-foreground,#d7e2dc);' +
      'border:1px solid var(--color-border,#2b3b32);border-radius:8px;padding:7px 14px;font-size:12px;' +
      'opacity:0;pointer-events:none;transition:opacity .18s;box-shadow:0 4px 18px #0007}' +
      '#zprism-omni-toast.show{opacity:1}' +
      '#zprism-omni-menu{position:fixed;z-index:2147483001;min-width:196px;background:var(--color-menu,#18231d);' +
      'color:var(--color-foreground,#d7e2dc);border:1px solid var(--color-border,#2b3b32);border-radius:9px;' +
      'padding:4px;font-size:12px;box-shadow:0 8px 28px #000a}' +
      '#zprism-omni-menu .zp-omni-item{display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:6px;cursor:pointer;white-space:nowrap}' +
      '#zprism-omni-menu .zp-omni-item:hover{background:var(--color-menu-hover,var(--color-selected,#2dd4bf1f))}' +
      '#zprism-omni-menu .zp-omni-item .zp-omni-ico{width:16px;text-align:center;opacity:.75}' +
      '#zprism-omni-menu .zp-omni-sep{height:1px;margin:4px 6px;background:var(--color-border,#2b3b32);opacity:.6}' +
      '#zprism-omni-menu .zp-omni-hdr{padding:4px 10px 2px;font-size:10px;opacity:.55;letter-spacing:.04em;pointer-events:none}' +
      '#zprism-omni-panel{position:fixed;z-index:2147482999;display:none;flex-direction:column;' +
      'background:var(--color-panel,#101713);border:1px solid var(--color-border,#2b3b32);border-radius:12px;' +
      'overflow:hidden;box-shadow:0 12px 44px #000c}' +
      '#zp-omni-phead{display:flex;align-items:center;gap:8px;padding:6px 8px 6px 12px;cursor:move;flex:none;' +
      'background:var(--color-header,var(--color-panel,#0a100d));border-bottom:1px solid var(--color-border,#2b3b32)}' +
      '#zp-omni-ptitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;' +
      'font-family:ui-monospace,Menlo,monospace;color:var(--color-foreground-subtle,#7f948a)}' +
      '#zp-omni-phead button{background:none;border:0;color:inherit;font-size:13px;cursor:pointer;padding:2px 6px;border-radius:5px}' +
      '#zp-omni-phead button:hover{background:var(--color-selected,#2dd4bf1f)}' +
      '#zp-omni-frame{flex:1;min-height:0;border:0;background:var(--color-background,#101713);width:100%}' +
      '#zp-omni-presize{position:absolute;right:0;bottom:0;width:14px;height:14px;cursor:nwse-resize}';
  }

  function omniToast(msg) {
    var t = document.getElementById('zprism-omni-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'zprism-omni-toast';
      t.setAttribute('data-zprism-owned', '1');
      document.documentElement.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(omniToast._h);
    omniToast._h = setTimeout(function () { t.classList.remove('show'); }, 1800);
  }

  /* system-browser open with a short per-URL LS-stamped dedupe window:
   * same-version sibling closures (fact 13) each run their own watchdog/
   * click path and must not double-open the SAME url, while rapid distinct
   * opens stay independent. Stored in one bounded key (max 16 recent entries,
   * 60s TTL, gateway token stripped) instead of unbounded per-URL keys. */
  var LS_OMNI_OPEN_KEY = '__zprism-omni-open';
  var OMNI_OPEN_MAX = 16;
  var OMNI_OPEN_TTL_MS = 60000;
  function omniPurgeLegacyOpenKeys() {
    try {
      var rm = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('__zprism-omni-open:') === 0) rm.push(k);
      }
      for (var j = 0; j < rm.length; j++) localStorage.removeItem(rm[j]);
    } catch (e) {}
  }
  function omniExternalOpen(url) {
    var norm = String(url || '').replace(/([?&])(token|t)=[^&]*/gi, '$1$2=_');
    try {
      var now = Date.now();
      var map = JSON.parse(localStorage.getItem(LS_OMNI_OPEN_KEY) || '{}');
      if (!map || typeof map !== 'object' || Array.isArray(map)) map = {};
      var last = Number(map[norm] || 0);
      if (now - last < 400) return false;
      var kept = [];
      for (var k in map) {
        if (!Object.prototype.hasOwnProperty.call(map, k) || k === norm) continue;
        var ts = Number(map[k] || 0);
        if (ts > 0 && now - ts < OMNI_OPEN_TTL_MS) kept.push([k, ts]);
      }
      kept.sort(function (a, b) { return b[1] - a[1]; });
      var next = {};
      next[norm] = now;
      for (var i = 0; i < kept.length && i < OMNI_OPEN_MAX - 1; i++) {
        next[kept[i][0]] = kept[i][1];
      }
      localStorage.setItem(LS_OMNI_OPEN_KEY, JSON.stringify(next));
    } catch (e) {}
    window.open(url, '_blank');
    return true;
  }

  function omniCopy(text, okMsg) {
    var done = function () { omniToast(okMsg || '已复制'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { omniCopyFallback(text, done); });
    } else omniCopyFallback(text, done);
  }
  function omniCopyFallback(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.documentElement.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { omniToast('复制失败'); }
    ta.remove();
  }

  /* peel trailing punctuation (only when followed by whitespace/end, so a
   * path that genuinely ends in a dot keeps it) and split line suffixes */
  function omniPeelToken(raw, text, matchEnd) {
    var end = raw.length;
    while (end > 0 && OMNI_TRAILING_PUNCT_RE.test(raw.charAt(end - 1))) {
      var after = text.charAt(matchEnd - (raw.length - end) + end); // char right after the cut
      if (after && !/\s/.test(after)) break;
      end--;
    }
    var token = raw.slice(0, end);
    var consumed = end;
    var lineStart = null, lineEnd = null, col = null;
    var rest = text.slice(matchEnd - (raw.length - end));
    var m = OMNI_LINE_SUFFIX_RE.exec(rest);
    if (m && token && /\.[A-Za-z0-9]{1,8}$/.test(token)) {
      lineStart = parseInt(m[2] || m[4], 10) || null;
      col = m[5] ? (parseInt(m[5], 10) || null) : null;
      lineEnd = parseInt(m[3] || m[5] || m[6], 10) || null;
      consumed = end + m[1].length;
    }
    return { token: token, consumed: consumed, lineStart: lineStart, lineEnd: lineEnd, col: col };
  }

  function omniEnsureHighlights() {
    if (!window.CSS || typeof window.Highlight !== 'function' || !window.CSS.highlights) return false;
    if (!omni._hlUrl) {
      omni._hlUrl = new Highlight();
      omni._hlPath = new Highlight();
      try {
        CSS.highlights.set('zp-omni-url', omni._hlUrl);
        CSS.highlights.set('zp-omni-path', omni._hlPath);
      } catch (e) { return false; }
    }
    return true;
  }

  function omniResetHighlights() {
    omniTracked = [];
    omniCounts = { urls: 0, paths: 0 };
    try { if (omni._hlUrl) omni._hlUrl.clear(); if (omni._hlPath) omni._hlPath.clear(); } catch (e) {}
  }

  function omniScan() {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    if (!omniCfg.enabled || !omniEnsureHighlights()) { omniResetHighlights(); return; }
    var conv = document.querySelector(OMNI_CONV_SEL);
    if (!conv) return;
    /* atomic scan: build into locals, swap in only on success — a mid-walk
     * exception (streaming re-renders detach nodes under the walker) keeps
     * the previous token set alive instead of flapping to empty */
    var fresh = [];
    var freshCounts = { urls: 0, paths: 0 };
    var ranges = [];
    try {
      var walker = document.createTreeWalker(conv, NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          var el = n.parentElement;
          if (!el || !n.nodeValue || n.nodeValue.length < 4) return NodeFilter.FILTER_REJECT;
          var v = n.nodeValue;
          if (!OMNI_QUICK_RE.test(v) && !OMNI_REL_HINT_RE.test(v) && !OMNI_PATH_HINT_RE.test(v)) {
            return NodeFilter.FILTER_REJECT;
          }
          if (el.closest(OMNI_EXCLUDE_SEL)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      var node;
      while ((node = walker.nextNode())) {
        var v = node.nodeValue;
        var marks = []; // [start, end, type, raw]
        var collect = function (re, type) {
          re.lastIndex = 0;
          var m;
          while ((m = re.exec(v))) {
            if (!m[0]) { re.lastIndex++; continue; }
            marks.push([m.index, m.index + m[0].length, type, m[0]]);
            if (type === 'url') break; // one URL match consumes the run; regex is global but single-alternative
          }
        };
        collect(OMNI_URL_RE, 'url');
        collect(OMNI_LOCALHOST_RE, 'url');
        collect(OMNI_ABS_PATH_RE, 'path');
        collect(OMNI_REL_PATH_RE, 'path');
        // semantic gate BEFORE overlap resolution: a rejected path candidate
        // exits entirely so an overlapping later candidate can still win
        marks = marks.filter(function (m) { return m[2] !== 'path' || omniIsKnownPath(m[3]); });
        // drop overlaps (earlier start wins; nested duplicates trimmed)
        marks.sort(function (a, b) { return a[0] - b[0] || (b[1] - b[0]) - (a[1] - a[0]); });
        var clean = [];
        var lastEnd = -1;
        for (var i = 0; i < marks.length; i++) {
          if (marks[i][0] >= lastEnd) { clean.push(marks[i]); lastEnd = marks[i][1]; }
        }
        for (var j = 0; j < clean.length; j++) {
          var mk = clean[j];
          var peeled = omniPeelToken(mk[3], v, mk[1]);
          if (!peeled.token) continue;
          var rec = {
            node: node, start: mk[0], end: mk[0] + peeled.consumed, type: mk[2],
            raw: peeled.token, path: mk[2] === 'path' ? peeled.token : '',
            url: mk[2] === 'url' ? peeled.token : '',
            lineStart: peeled.lineStart, lineEnd: peeled.lineEnd, col: peeled.col
          };
          var r = document.createRange();
          try { r.setStart(node, rec.start); r.setEnd(node, Math.min(rec.end, v.length)); } catch (e) { continue; }
          ranges.push(r);
          fresh.push(rec);
          freshCounts[mk[2] === 'url' ? 'urls' : 'paths']++;
        }
      }
    } catch (e) {
      omni._lastErr = String(e && e.message || e);
      return; // keep previous state
    }
    omniResetHighlights();
    omniTracked = fresh;
    omniCounts = freshCounts;
    for (var k = 0; k < ranges.length; k++) {
      if (fresh[k] && fresh[k].type === 'url') omni._hlUrl.add(ranges[k]);
      else omni._hlPath.add(ranges[k]);
    }
  }

  function omniScheduleScan() {
    clearTimeout(omniScanTimer);
    omniScanTimer = setTimeout(omniScan, 200);
  }

  function omniHitTest(x, y) {
    var api = window.__zprism;
    if (!api || api.version !== PRISM_VERSION || !omniTracked.length) return null;
    var pr = null;
    try {
      if (document.caretRangeFromPoint) pr = document.caretRangeFromPoint(x, y);
      else if (document.caretPositionFromPoint) {
        var cp = document.caretPositionFromPoint(x, y);
        pr = cp ? { startContainer: cp.offsetNode, startOffset: cp.offset } : null;
      }
    } catch (e) { return null; }
    if (!pr || !pr.startContainer || pr.startContainer.nodeType !== 3) return null;
    var off = pr.startOffset;
    for (var i = 0; i < omniTracked.length; i++) {
      var t = omniTracked[i];
      if (t.node === pr.startContainer && off >= t.start && off <= t.end) return t;
    }
    return null;
  }

  /* absolute-path test shared by the resolver and the meta validators.
   * Windows drive (`C:\x`, `C:/x`), UNC (`\\srv\share`) and both POSIX forms
   * count; `~` alone counts because the gateway expands it. */
  var OMNI_ABS_RE = /^(?:[A-Za-z]:[\\/]|[\\/]|~(?:[\\/]|$))/;
  function omniIsAbsPath(p) {
    return OMNI_ABS_RE.test(String(p || ''));
  }

  /* relative chat-path link → absolute, against the daemon-pushed wsRoot.
   * Absolute (/, ~/, C:\\) paths pass through; without wsRoot (old daemon, or
   * resolution unavailable) the raw path flows on unchanged — the gateway
   * then falls back to its own cwd behavior. */
  function omniResolvePath(raw) {
    var p = String(raw || '');
    if (!p || omniIsAbsPath(p)) return p;
    var m = omniMeta;
    var root = m && typeof m.wsRoot === 'string' ? m.wsRoot : '';
    if (!root) return p;
    /* a Windows root joins with its own separator (`C:\ws/rel` is a mixed
     * spelling Windows tools choke on), and the UNC / POSIX lead-in has to
     * survive the segment walk: splitting and re-joining drops an empty first
     * segment, so `\\srv\share` and `/Users/me` both lose their root marker */
    var sep = root.indexOf('\\') >= 0 ? '\\' : '/';
    var lead = /^\\\\/.test(root) ? '\\\\' : (root.charAt(0) === '/' ? '/' : '');
    var parts = root.split(/[\\/]/).filter(function (s) { return !!s; });
    var segs = p.split(/[\\/]/);
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (!s || s === '.') continue;
      if (s === '..') { if (parts.length > 1) parts.pop(); continue; }
      parts.push(s);
    }
    return lead + parts.join(sep);
  }

  function omniViewerUrl(rec) {
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) return '';
    var theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    var qs = 'token=' + encodeURIComponent(m.token) +
      '&path=' + encodeURIComponent(omniResolvePath(rec.path || rec.raw)) +
      '&kind=auto&theme=' + theme;
    if (rec.lineStart) qs += '&lineStart=' + encodeURIComponent(rec.lineStart);
    if (rec.lineEnd) qs += '&lineEnd=' + encodeURIComponent(rec.lineEnd);
    return m.baseUrl + '/viewer?' + qs;
  }

  function omniResolveSessionId(explicitSid) {
    var s = explicitSid != null ? String(explicitSid).trim() : '';
    if (s) return s;
    if (typeof ctxBreakData !== 'undefined' && ctxBreakData && ctxBreakData.sessionId) return String(ctxBreakData.sessionId);
    if (typeof ctxData !== 'undefined' && ctxData && ctxData.sessionId) return String(ctxData.sessionId);
    return '';
  }

  function omniContextUrl(explicitSid) {
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) return '';
    var sid = omniResolveSessionId(explicitSid);
    if (!sid) return '';
    var theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    return m.baseUrl + '/context?token=' + encodeURIComponent(m.token) +
      '&sessionId=' + encodeURIComponent(sid) + '&theme=' + theme;
  }

  function omniOpenContext(explicitSid) {
    if (!omniMeta || !omniMeta.baseUrl || !omniMeta.token) {
      omniToast('网关未就绪(daemon 未推送 omni 元数据)');
      return 'no-meta';
    }
    var sid = omniResolveSessionId(explicitSid);
    if (!sid) {
      if (typeof uiT === 'function') omniToast(uiT('caNoSessionToast'));
      return 'no-session';
    }
    var url = omniContextUrl(sid);
    if (!url) return 'no-url';
    if (omniCfg.linkTarget === 'external' || panelBroken) {
      omniExternalOpen(url);
      return 'external';
    }
    if (typeof ctxAuditCardClose === 'function') ctxAuditCardClose();
    if (typeof vialPopClose === 'function') vialPopClose();
    omniOpenPanel(url, 'Context · ' + sid.slice(0, 14), { w: 940, h: 660 });
    return 'panel';
  }

  /* ---- floating workbench panel ---------------------------------------- */
  function omniBuildPanel() {
    var p = document.createElement('div');
    p.id = 'zprism-omni-panel';
    p.setAttribute('data-zprism-owned', '1');
    p.innerHTML =
      '<div id="zp-omni-phead">' +
      '<span id="zp-omni-ptitle"></span>' +
      '<button id="zp-omni-pext" title="在系统浏览器打开">↗</button>' +
      '<button id="zp-omni-pclose" title="关闭">✕</button></div>' +
      '<iframe id="zp-omni-frame" allow="clipboard-write"></iframe>' +
      '<div id="zp-omni-presize"></div>';
    document.documentElement.appendChild(p);
    var head = p.querySelector('#zp-omni-phead');
    var frame = p.querySelector('#zp-omni-frame');
    var drag = null, size = null;
    head.addEventListener('pointerdown', function (e) {
      if (e.target.tagName === 'BUTTON') return;
      var r = p.getBoundingClientRect();
      drag = { sx: e.clientX, sy: e.clientY, ol: r.left, ot: r.top };
      try { head.setPointerCapture(e.pointerId); } catch (err) {}
    });
    head.addEventListener('pointermove', function (e) {
      if (!drag) return;
      p.style.left = Math.max(0, drag.ol + e.clientX - drag.sx) + 'px';
      p.style.top = Math.max(0, drag.ot + e.clientY - drag.sy) + 'px';
    });
    head.addEventListener('pointerup', function () {
      if (!drag) return;
      drag = null;
      var r = p.getBoundingClientRect();
      try { localStorage.setItem(LS_OMNI_PANEL_KEY, JSON.stringify({ l: r.left, t: r.top, w: r.width, h: r.height })); } catch (e) {}
    });
    p.querySelector('#zp-omni-presize').addEventListener('pointerdown', function (e) {
      var r = p.getBoundingClientRect();
      size = { sx: e.clientX, sy: e.clientY, ow: r.width, oh: r.height };
      try { e.target.setPointerCapture(e.pointerId); } catch (err) {}
    });
    p.querySelector('#zp-omni-presize').addEventListener('pointermove', function (e) {
      if (!size) return;
      var w = Math.max(360, Math.min(window.innerWidth - 24, size.ow + e.clientX - size.sx));
      var h = Math.max(260, Math.min(window.innerHeight - 24, size.oh + e.clientY - size.sy));
      p.style.width = w + 'px';
      p.style.height = h + 'px';
    });
    p.querySelector('#zp-omni-presize').addEventListener('pointerup', function () {
      if (!size) return;
      size = null;
      var r = p.getBoundingClientRect();
      try { localStorage.setItem(LS_OMNI_PANEL_KEY, JSON.stringify({ l: r.left, t: r.top, w: r.width, h: r.height })); } catch (e) {}
    });
    p.querySelector('#zp-omni-pclose').addEventListener('click', omniClosePanel);
    p.querySelector('#zp-omni-pext').addEventListener('click', function () {
      var url = frame.src;
      if (url) omniExternalOpen(url);
    });
    return p;
  }

  function omniPlacePanel(p, opts) {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS_OMNI_PANEL_KEY) || 'null'); } catch (e) {}
    var defW = opts && opts.w ? opts.w : 720;
    var defH = opts && opts.h ? opts.h : 520;
    var w = saved && saved.w ? Math.min(saved.w, window.innerWidth - 24) : Math.min(defW, window.innerWidth - 48);
    var h = saved && saved.h ? Math.min(saved.h, window.innerHeight - 24) : Math.min(defH, window.innerHeight - 48);
    var l = saved && saved.l != null ? Math.min(saved.l, window.innerWidth - w) : window.innerWidth - w - 24;
    var t = saved && saved.t != null ? Math.min(saved.t, window.innerHeight - h) : 80;
    p.style.left = Math.max(0, l) + 'px';
    p.style.top = Math.max(0, t) + 'px';
    p.style.width = w + 'px';
    p.style.height = h + 'px';
  }

  function omniOpenPanel(url, title, opts) {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    var p = document.getElementById('zprism-omni-panel') || omniBuildPanel();
    omniPlacePanel(p, opts);
    p.querySelector('#zp-omni-ptitle').textContent = title || url;
    p.querySelector('#zp-omni-frame').src = url;
    p.style.display = 'flex';
    panelAlive = false;
    clearTimeout(panelWatch);
    // the workbench page says hello via postMessage once its JS runs; if the
    // iframe route is blocked by the host we never hear back → degrade once
    // to the system browser for the rest of the session
    panelWatch = setTimeout(function () {
      if (!panelAlive) {
        panelBroken = true;
        omniClosePanel();
        omniToast('面板不可用,已改用系统浏览器打开');
        omniExternalOpen(url);
      }
    }, 4500);
    omniSyncPanelTheme();
  }

  function omniClosePanel() {
    clearTimeout(panelWatch);
    var p = document.getElementById('zprism-omni-panel');
    if (!p) return;
    var frame = p.querySelector('#zp-omni-frame');
    if (frame) frame.removeAttribute('src');
    p.style.display = 'none';
  }

  function omniSyncPanelTheme() {
    var p = document.getElementById('zprism-omni-panel');
    var frame = p && p.querySelector('#zp-omni-frame');
    if (!frame || !frame.contentWindow || !omniMeta) return;
    try {
      frame.contentWindow.postMessage(
        { type: 'zp-omni-sync', theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light' },
        omniMeta.baseUrl);
    } catch (e) {}
  }

  /* ---- context menu & external open-with ------------------------------- */
  function omniFetchOpenApps(force) {
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) {
      omniOpenApps = [];
      omniOpenAppsKey = '';
      omniOpenAppsAt = 0;
      return Promise.resolve([]);
    }
    var key = m.baseUrl + '|' + m.token;
    if (!force && omniOpenAppsKey === key && (Date.now() - omniOpenAppsAt) < 60000) {
      return Promise.resolve(omniOpenApps);
    }
    try {
      return fetch(m.baseUrl + '/open-with/apps', {
        headers: { 'X-ZPrism-Token': m.token },
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(2500) : undefined,
      }).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (j) {
        if (zpStale() || !omniMeta || (omniMeta.baseUrl + '|' + omniMeta.token) !== key) return [];
        if (j && j.ok && Array.isArray(j.apps)) {
          omniOpenApps = j.apps.filter(function (a) {
            return a && typeof a.id === 'string' && typeof a.label === 'string' && (a.kind === 'editor' || a.kind === 'terminal');
          });
          omniOpenAppsKey = key;
          omniOpenAppsAt = Date.now();
          return omniOpenApps;
        }
        omniOpenApps = [];
        return [];
      }).catch(function () {
        if (omniOpenAppsKey !== key) omniOpenApps = [];
        return [];
      });
    } catch (e) {
      return Promise.resolve([]);
    }
  }

  function omniOpenWith(rec, appId, explicitLine, explicitCol) {
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) { omniToast('网关未就绪(daemon 未推送 omni 元数据)'); return Promise.resolve(false); }
    var abs = omniResolvePath((rec && (rec.path || rec.raw)) || '');
    if (!abs || !appId) return Promise.resolve(false);
    var payload = { path: abs, appId: String(appId) };
    var ln = explicitLine != null ? explicitLine : (rec && rec.lineStart != null ? rec.lineStart : null);
    var cl = explicitCol != null ? explicitCol : (rec && rec.col != null ? rec.col : null);
    if (ln != null) payload.line = ln;
    if (cl != null && ln != null) payload.column = cl;
    try {
      return fetch(m.baseUrl + '/open-with', {
        method: 'POST',
        headers: { 'X-ZPrism-Token': m.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(4000) : undefined,
      }).then(function (r) {
        return r.json().catch(function () { return null; }).then(function (j) {
          if (r && r.ok && j && j.ok) return true;
          omniToast('外部打开失败: ' + ((j && j.error) || ('HTTP ' + (r ? r.status : '?'))));
          return false;
        });
      }).catch(function () {
        omniToast('外部打开失败');
        return false;
      });
    } catch (e) {
      omniToast('外部打开失败');
      return Promise.resolve(false);
    }
  }

  function omniCloseMenu() {
    var m = document.getElementById('zprism-omni-menu');
    if (m) m.remove();
  }

  /* Filesystem-ui wording follows the host OS: there is no Finder on Windows. */
  function omniRevealLabel() {
    try { return /Windows/i.test(navigator.userAgent || '') ? '在资源管理器中显示' : '在访达中显示'; } catch (e) { return '在访达中显示'; }
  }

  /* path → file:// URL for the system handler. POSIX keeps the historical raw
   * form (`file:///Users/..`, or `file://~/..` when the daemon never pushed a
   * wsRoot); a Windows path needs `/` separators and the empty authority —
   * `file://C:\..` parses the drive letter as a HOST and Electron refuses it. */
  function omniFileUrl(abs, forDir) {
    var p = String(abs || '');
    var cut = forDir ? (p.replace(/[\\/][^\\/]*$/, '') || p) : p;
    if (/^[A-Za-z]:[\\/]/.test(p)) {
      var u = cut.replace(/\\/g, '/');
      if (/:$/.test(u)) u += '/';
      return 'file:///' + u;
    }
    return 'file://' + (cut.charAt(0) === '/' ? cut : '~/' + cut);
  }

  function omniOpenMenu(rec, x, y) {
    var api = window.__zprism;
    if (zpStale() || !api || api.version !== PRISM_VERSION) return;
    omniCloseMenu();
    var items = [];
    if (rec.type === 'url') {
      items.push({ ico: '↗', label: '在系统浏览器打开', fn: function () { omniExternalOpen(rec.raw); } });
      items.push({ ico: '⧉', label: '复制链接地址', fn: function () { omniCopy(rec.raw); } });
    } else {
      var abs = omniResolvePath(rec.raw);
      if (omniMeta) items.push({ ico: '▣', label: '在检视台打开', fn: function () { omniRoutePath(rec); } });
      items.push({ ico: '⧉', label: '复制绝对路径', fn: function () { omniCopy(abs, '已复制路径'); } });
      items.push({ ico: '@', label: '作为 @引用 填入输入框', fn: function () { omniMention(rec.raw); } });
      items.push({ sep: true });
      items.push({ ico: '⌖', label: omniRevealLabel(), fn: function () {
        omniExternalOpen(omniFileUrl(abs, true));
      } });
      items.push({ ico: '↗', label: '用系统默认程序打开', fn: function () {
        omniExternalOpen(omniFileUrl(abs, false));
      } });
      if (omniMeta && omniOpenApps.length) {
        var extEditors = [];
        var extTerm = null;
        for (var ai = 0; ai < omniOpenApps.length; ai++) {
          var app = omniOpenApps[ai];
          if (app.kind === 'editor' && extEditors.length < 4) extEditors.push(app);
          else if (app.kind === 'terminal' && !extTerm) extTerm = app;
        }
        if (extEditors.length || extTerm) {
          items.push({ sep: true });
          items.push({ hdr: '用外部工具打开' });
          var lineTag = rec.lineStart ? (' :' + rec.lineStart + (rec.col ? ':' + rec.col : '')) : '';
          for (var ei = 0; ei < extEditors.length; ei++) {
            (function (ed) {
              items.push({
                ico: '✎',
                label: ed.label + lineTag,
                fn: function () { omniOpenWith(rec, ed.id); },
              });
            })(extEditors[ei]);
          }
          if (extTerm) {
            (function (tm) {
              items.push({
                ico: '⌘',
                label: tm.label + ' 终端',
                fn: function () { omniOpenWith(rec, tm.id); },
              });
            })(extTerm);
          }
        }
      }
    }
    var m = document.createElement('div');
    m.id = 'zprism-omni-menu';
    m.setAttribute('data-zprism-owned', '1');
    for (var i = 0; i < items.length; i++) {
      (function (it) {
        if (it.sep) {
          var sep = document.createElement('div');
          sep.className = 'zp-omni-sep';
          m.appendChild(sep);
          return;
        }
        if (it.hdr) {
          var hdr = document.createElement('div');
          hdr.className = 'zp-omni-hdr';
          hdr.textContent = it.hdr;
          m.appendChild(hdr);
          return;
        }
        var row = document.createElement('div');
        row.className = 'zp-omni-item';
        var ico = document.createElement('span');
        ico.className = 'zp-omni-ico';
        ico.textContent = it.ico;
        var lb = document.createElement('span');
        lb.textContent = it.label;
        row.appendChild(ico);
        row.appendChild(lb);
        row.addEventListener('click', function () { omniCloseMenu(); it.fn(); });
        m.appendChild(row);
      })(items[i]);
    }
    document.documentElement.appendChild(m);
    var r = m.getBoundingClientRect();
    var l = Math.min(x, window.innerWidth - r.width - 8);
    var t = Math.min(y, window.innerHeight - r.height - 8);
    m.style.zIndex = '2147483647';
    m.style.left = Math.max(4, l) + 'px';
    m.style.top = Math.max(4, t) + 'px';
  }

  function omniMention(path) {
    var comp = document.querySelector('[data-testid="v4-composer-input"]');
    var mention = '@' + path + ' ';
    if (!comp) { omniCopy(mention, '已复制 @引用(无输入框)'); return; }
    try { comp.focus(); } catch (e) {}
    var okInsert = false;
    try { okInsert = document.execCommand('insertText', false, mention); } catch (e) {}
    if (okInsert) omniToast('已填入 @引用');
    else omniCopy(mention, '已复制 @引用(自动填入不可用)');
  }

  function omniRoutePath(rec) {
    if (!omniMeta) { omniToast('网关未就绪(daemon 未推送 omni 元数据)'); return; }
    var url = omniViewerUrl(rec);
    if (!url) return;
    if (omniCfg.linkTarget === 'external' || panelBroken) { omniExternalOpen(url); return; }
    else omniOpenPanel(url, rec.raw);
  }

  /* ---- wiring ------------------------------------------------------------- */
  function omniBuild() {
    // stacked same-id styles from earlier boots: remove ALL stale copies
    // (getElementById only sees the first — one surviving copy re-triangles
    // the UNMOUNT gap forever)
    omniPurgeLegacyOpenKeys();
    var olds = document.querySelectorAll('#zprism-omni-style');
    for (var i = 0; i < olds.length; i++) olds[i].remove();
    var st = document.createElement('style');
    st.id = 'zprism-omni-style';
    st.textContent = omniStyleText();
    document.documentElement.appendChild(st);

    zpAddListener(document, 'click', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      if (!omniCfg.enabled || !omniTracked.length) return;
      var sel = window.getSelection();
      if (sel && sel.type === 'Range' && String(sel)) return; // user is selecting
      var hit = omniHitTest(e.clientX, e.clientY);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation(); // same-version sibling closures must not double-act (fact-13 guard)
      if (hit.type === 'url') omniExternalOpen(hit.url || hit.raw);
      else omniRoutePath(hit);
    }, true);

    zpAddListener(document, 'contextmenu', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      omniCloseMenu();
      if (!omniCfg.enabled) return;
      var hit = omniHitTest(e.clientX, e.clientY);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation(); // one menu, one closure
      omniOpenMenu(hit, e.clientX, e.clientY);
    }, true);

    zpAddListener(document, 'pointerdown', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      var m = document.getElementById('zprism-omni-menu');
      if (m && !m.contains(e.target)) omniCloseMenu();
    }, true);

    zpAddListener(document, 'scroll', function () {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      omniCloseMenu();
    }, true);

    zpAddListener(document, 'keydown', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      if (e.key === 'Escape' && document.getElementById('zprism-omni-menu')) {
        e.stopPropagation();
        omniCloseMenu();
      }
    }, true);

    zpAddListener(document, 'mousemove', function (e) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      var now = Date.now();
      if (now - omniHoverAt < 120) return;
      omniHoverAt = now;
      var on = omniCfg.enabled && omniTracked.length && omniHitTest(e.clientX, e.clientY);
      if (on) document.documentElement.setAttribute('data-zp-omni-hover', '1');
      else document.documentElement.removeAttribute('data-zp-omni-hover');
    });

    zpAddListener(window, 'message', function (ev) {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      if (!omniMeta || ev.origin !== omniMeta.baseUrl) return;
      var d = ev.data;
      if (d && d.type === 'zp-omni-hello') {
        panelAlive = true;
        clearTimeout(panelWatch);
        omniSyncPanelTheme();
      }
    });

    // theme flips (host dark/light or prism preset) re-sync the panel page
    var omniRootObs = new MutationObserver(function () {
      var api = window.__zprism;
      if (zpStale() || !api || api.version !== PRISM_VERSION) return;
      omniSyncPanelTheme();
    });
    omniRootObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    zpAddObserver(omniRootObs);

    var omniBodyObs = new MutationObserver(omniScheduleScan);
    omniBodyObs.observe(document.body, { childList: true, subtree: true, characterData: true });
    zpAddObserver(omniBodyObs);
    zpAddInterval(omniScan, 2500, { pauseWhenHidden: true }); // virtualization moves rows without mutations we always see
    var omniInitTimer = setTimeout(function () {
      if (!zpStale() && !document.hidden) omniScan();
    }, 300);
    zpAddDisposer(function () {
      clearTimeout(omniInitTimer);
      clearTimeout(omniScanTimer);
      clearTimeout(panelWatch);
      clearTimeout(omniToast._h);
    });
    omni._wired = true;
    if (omniMeta) omniFetchOpenApps(false);
  }

  function omniConfigure(patch) {
    if (patch) {
      if (patch.enabled != null) omniCfg.enabled = !!patch.enabled;
      if (patch.linkTarget != null) {
        omniCfg.linkTarget = patch.linkTarget === 'external' ? 'external' : 'panel';
        // an explicit target change is the user asking to retry that route
        if (omniCfg.linkTarget === 'panel') panelBroken = false;
      }
      try { localStorage.setItem(LS_OMNI_TARGET_KEY, omniCfg.linkTarget); } catch (e) {}
      if (!omniCfg.enabled) {
        omniCloseMenu();
        omniClosePanel();
        omniResetHighlights();
        document.documentElement.removeAttribute('data-zp-omni-hover');
      } else omniScheduleScan();
    }
    return { enabled: omniCfg.enabled, linkTarget: omniCfg.linkTarget, panelBroken: panelBroken };
  }

  function omniSetMeta(m) {
    if (m && m.baseUrl && m.token) {
      omniMeta = { baseUrl: String(m.baseUrl), token: String(m.token) };
      /* wsRoot = workspace root pushed by the daemon (live session's
       * `session.directory`); optional — meta without it keeps old behavior */
      if (m.wsRoot && typeof m.wsRoot === 'string' && omniIsAbsPath(m.wsRoot)) {
        omniMeta.wsRoot = m.wsRoot;
      }
      try { localStorage.setItem(LS_OMNI_META_KEY, JSON.stringify(omniMeta)); } catch (e) {}
      omniFetchOpenApps(false);
    } else {
      omniMeta = null;
      omniOpenApps = [];
      omniOpenAppsKey = '';
      omniOpenAppsAt = 0;
      try { localStorage.removeItem(LS_OMNI_META_KEY); } catch (e) {}
    }
    // meta arrival/clear is the other half of the sandbox theme event path:
    // resend the current snapshot whenever the gateway identity (re)appears
    // (covers boot-before-meta ordering and daemon restarts); clear resets the
    // dedupe key in notifySandboxTheme so a later meta re-sends.
    if (typeof notifySandboxTheme === 'function') notifySandboxTheme();
    omniScheduleScan();
    return omniMeta ? 'ready' : 'cleared';
  }

