  /* ---- 08e-ctx-break: cbar segments, hover line + composition card ------
   * P1 upgrade: supports classic 3-bucket fallback (messages / systemTools /
   * mcpTools) when neither synthetic injections nor rollout schemas are
   * present, and upgrades seamlessly to 4-bucket + optional hatched `tail`
   * unrecorded segment when P1 context audit data is available. Hovering a
   * segment swaps the telemetry line to `label · ~tokens (pct)` and stirs
   * the water; clicking diagnostic pills opens #zprism-ctx-audit-card (08k). */

  var vialSegLast = null;
  var vialBreakDotColors = null;
  var vialRenderBreakLastOk = false;
  var vialBrkCssDone = false;

  var BRK_P1_CSS =
    '#zprism-vial-pop .zp-vc-seg.unrec{background:repeating-linear-gradient(-45deg,' +
    'color-mix(in srgb,var(--color-foreground,#e5e5e5) 26%,transparent) 0 3px,' +
    'color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent) 3px 6px)!important}' +
    '#zprism-vial-pop .zp-vc-brk-dot.unrec{background:repeating-linear-gradient(-45deg,' +
    'color-mix(in srgb,var(--color-foreground,#e5e5e5) 36%,transparent) 0 2px,' +
    'color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent) 2px 4px)}' +
    '#zprism-vial-pop .zp-vc-brk-pills{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}' +
    '#zprism-vial-pop .zp-vc-apill{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;' +
    'gap:4px;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:600;cursor:pointer;' +
    'font-variant-numeric:tabular-nums;color:var(--color-brand,#2dd4bf);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 11%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 30%,transparent)}' +
    '#zprism-vial-pop .zp-vc-apill:hover{border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 65%,transparent)}' +
    '#zprism-vial-pop .zp-vc-apill.warn{color:var(--color-warning,#f59e0b);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 12%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 36%,transparent)}' +
    '#zprism-vial-pop .zp-vc-apill.warn:hover{border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 70%,transparent)}' +
    '#zprism-vial-pop .zp-vc-apill.muted{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 65%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 6%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 16%,transparent)}';

  function vialEnsureBrkCss() {
    if (vialBrkCssDone) return;
    var st = document.getElementById('zprism-vial-style');
    if (st && st.textContent.indexOf('.zp-vc-apill') < 0) {
      st.appendChild(document.createTextNode(BRK_P1_CSS));
    }
    vialBrkCssDone = true;
  }

  function vialBuildBuckets(cb, pct, isEmpty, cap) {
    var fill = isEmpty ? 0 : Math.max(0, Math.min(100, pct));
    if (!(cb && zpSessionFresh(cb) && cb.total > 0 && !isEmpty && cap > 0)) {
      return { ok: false, fill: fill, buckets: [] };
    }
    var hasP1 = Boolean(
      (cb.injections > 0 || cb.sysPromptChars > 0 || cb.toolSchemaChars > 0) &&
      cb.estTokens && cb.estTokens.total > 0
    );
    if (!hasP1) {
      var list3 = [
        { kind: 'brkMessages', chars: cb.messages || 0, estTok: cap * fill / 100 * ((cb.messages || 0) / cb.total), share: ((cb.messages || 0) / cb.total) * 100 },
        { kind: 'brkSystemTools', chars: cb.systemTools || 0, estTok: cap * fill / 100 * ((cb.systemTools || 0) / cb.total), share: ((cb.systemTools || 0) / cb.total) * 100 },
        { kind: 'brkMcpTools', chars: cb.mcpTools || 0, estTok: cap * fill / 100 * ((cb.mcpTools || 0) / cb.total), share: ((cb.mcpTools || 0) / cb.total) * 100 },
      ];
      for (var i3 = 0; i3 < list3.length; i3++) {
        list3[i3].width = fill * (list3[i3].chars / cb.total);
        list3[i3].hatched = false;
      }
      return { ok: true, fill: fill, isP1: false, buckets: list3 };
    }

    var et = cb.estTokens;
    var recTok = et.total;
    var actTok = (ctxData && ctxData.tokens > 0) ? ctxData.tokens : recTok;
    var isTailGap = cb.retention === 'tail' &&
      cb.messageCount != null && cb.recordedMessages != null &&
      cb.messageCount > cb.recordedMessages && actTok > recTok * 1.15;
    var unrecTok = isTailGap ? Math.max(0, actTok - recTok) : 0;
    var denom = recTok + unrecTok;
    var raw = [];
    if (unrecTok > 0) {
      raw.push({ kind: 'brkUnrecorded', chars: 0, estTok: unrecTok, hatched: true });
    }
    if (et.sysSchemas > 0) {
      raw.push({ kind: 'brkSysSchemas', chars: (cb.sysPromptChars || 0) + (cb.toolSchemaChars || 0), estTok: et.sysSchemas, hatched: false });
    }
    if (et.injections > 0) {
      raw.push({ kind: 'brkInjections', chars: cb.injections || 0, estTok: et.injections, hatched: false });
    }
    if (et.messages > 0) {
      raw.push({ kind: 'brkMessages', chars: cb.messages || 0, estTok: et.messages, hatched: false });
    }
    if (et.toolIo > 0) {
      raw.push({ kind: 'brkToolIo', chars: (cb.systemTools || 0) + (cb.mcpTools || 0), estTok: et.toolIo, hatched: false });
    }
    if (!raw.length) return { ok: false, fill: fill, buckets: [] };
    for (var j = 0; j < raw.length; j++) {
      var frac = denom > 0 ? (raw[j].estTok / denom) : 0;
      raw[j].width = fill * frac;
      raw[j].share = frac * 100;
      raw[j].tok = (cap * fill / 100) * frac;
    }
    return { ok: true, fill: fill, isP1: true, buckets: raw };
  }

  function vialSegWidths(pct, isEmpty, cap) {
    var cb = (typeof ctxBreakData !== 'undefined') ? ctxBreakData : null;
    var built = vialBuildBuckets(cb, pct, isEmpty, cap);
    if (!built.ok) {
      var w = isEmpty ? 0 : Math.max(0, Math.min(100, pct));
      return { ok: false, widths: [w, 0, 0], toks: [0, 0, 0], chars: [0, 0, 0], kinds: ['brkMessages', 'brkSystemTools', 'brkMcpTools'], buckets: [] };
    }
    var widths = [], toks = [], chars = [], kinds = [];
    for (var i = 0; i < built.buckets.length; i++) {
      var b = built.buckets[i];
      widths.push(b.width);
      toks.push(b.tok != null ? b.tok : b.estTok);
      chars.push(b.chars);
      kinds.push(b.kind);
    }
    while (widths.length < 3) { widths.push(0); toks.push(0); chars.push(0); kinds.push('brkMessages'); }
    return { ok: true, isP1: built.isP1, widths: widths, toks: toks, chars: chars, kinds: kinds, buckets: built.buckets };
  }

  function vialSegTintColors(pct) {
    var base = ctxColor(pct);
    if (!base) {
      try {
        var cs = getComputedStyle(document.documentElement).getPropertyValue('--color-brand');
        base = cs && cs.trim() ? cs.trim() : 'var(--color-brand,#2dd4bf)';
      } catch (e) { base = 'var(--color-brand,#2dd4bf)'; }
    }
    return [
      'color-mix(in srgb,' + base + ' 88%,var(--color-background,#0a0a0a))',
      'color-mix(in srgb,' + base + ' 55%,var(--color-foreground,#e5e5e5))',
      'color-mix(in srgb,' + base + ' 34%,var(--color-background,#0a0a0a))',
      'color-mix(in srgb,var(--color-chart-4,' + base + ') 72%,var(--color-foreground,#e5e5e5))',
      'color-mix(in srgb,var(--color-chart-2,' + base + ') 76%,var(--color-background,#0a0a0a))',
    ];
  }

  function vialEnsureExtraSegs(r, count) {
    if (!r || !r.cbar) return [r.segCache, r.segFresh, r.segOut];
    var list = [r.segCache, r.segFresh, r.segOut];
    if (!r._extraSegs) r._extraSegs = [];
    while (r._extraSegs.length < Math.max(0, count - 3)) {
      var el = document.createElement('div');
      el.className = 'zp-vc-seg';
      r.cbar.insertBefore(el, r.mark80 || null);
      r._extraSegs.push(el);
    }
    for (var i = 0; i < r._extraSegs.length; i++) list.push(r._extraSegs[i]);
    return list;
  }

  function vialSyncSegTint(r, pct) {
    if (!r || !r.segCache) return;
    var cols = vialSegTintColors(pct);
    var segs = r.cbarSegs || [r.segCache, r.segFresh, r.segOut];
    var bks = (vialSegLast && vialSegLast.buckets) ? vialSegLast.buckets : [];
    var colIdx = 0;
    var bucketCols = [];
    for (var i = 0; i < segs.length; i++) {
      var el = segs[i];
      var isHatch = Boolean(bks[i] && bks[i].hatched);
      if (el) el.classList.toggle('unrec', isHatch);
      if (isHatch) {
        if (el) el.style.background = '';
        bucketCols.push(null);
      } else {
        var c = cols[colIdx % cols.length];
        colIdx++;
        if (el) el.style.background = c;
        bucketCols.push(c);
      }
    }
    vialBreakDotColors = bucketCols;
    var dots = r.brk ? r.brk.querySelectorAll('.zp-vc-brk-dot') : null;
    if (dots && vialRenderBreakLastOk) {
      for (var d = 0; d < dots.length; d++) {
        if (bucketCols[d]) dots[d].style.background = bucketCols[d];
      }
    }
  }

  function vialSegHoverLine() {
    var pop = document.getElementById('zprism-vial-pop');
    var r = pop && pop._zpvc;
    if (!r) return;
    var i = r._segHoverIdx ? r._segHoverIdx() : -1;
    if (i < 0 || !vialSegLast || !vialSegLast.ok || !(vialSegLast.toks[i] > 0)) {
      r.telL.innerHTML = r._telRest || '<span>TTFT — · TPS —</span>';
      if (!zpStale() && typeof vialBigWake === 'function') vialBigWake();
      return;
    }
    var kinds = r._segKinds || ['brkMessages', 'brkSystemTools', 'brkMcpTools'];
    var label = uiT(kinds[i] || 'brkMessages');
    var toks = vialSegLast.toks[i];
    var pct = vialSegLast.widths[i];
    r.telL.innerHTML = '<span>' + wbEsc(label + ' · ~' + vialFmtK1(toks) + ' (' + pct.toFixed(1) + '%)') + '</span>';
    if (!zpStale() && typeof vialBigPoke === 'function') vialBigPoke(0.12);
    else if (typeof vialBigWake === 'function') vialBigWake();
  }

  function brkRowHtml(dotCss, isHatch, label, pct, chars, estTok) {
    var tip = isHatch
      ? (label + ' · ~' + vialFmtK1(estTok) + ' tok')
      : (label + ' · ' + vialFmtK1(chars) + ' chars');
    var dotHtml = isHatch
      ? '<span class="zp-vc-brk-dot unrec"></span>'
      : '<span class="zp-vc-brk-dot" style="background:' + dotCss + '"></span>';
    return '<div class="zp-vc-brk-row" data-zp-brk-row="1" title="' + wbEsc(tip) + '">' +
      dotHtml +
      '<span class="zp-vc-brk-lab">' + wbEsc(label) + '</span>' +
      '<span class="zp-vc-brk-val">' + pct.toFixed(1) + '%</span>' +
    '</div>';
  }

  function vialAuditPillsHtml(cb) {
    var pills = [];
    var ta = cb && cb.toolAudit;
    if (ta && ta.available && ta.totalTools > 0) {
      var cls = ta.unusedCount > 0 ? 'zp-vc-apill warn' : 'zp-vc-apill muted';
      var lab = ta.unusedCount > 0
        ? uiTF('caWastePill', { unused: ta.unusedCount, total: ta.totalTools, tok: vialFmtK1(ta.unusedEstTokens) })
        : uiTF('caWasteCleanPill', { total: ta.totalTools });
      pills.push('<button type="button" class="' + cls + '" id="zp-v-audit-waste" data-zp-audit-tab="waste">' + wbEsc(lab) + '</button>');
    } else if (ta && ta.usedOnly && ta.usedOnly.length > 0) {
      pills.push('<button type="button" class="zp-vc-apill muted" id="zp-v-audit-waste" data-zp-audit-tab="waste">' + wbEsc(uiT('caWastePurgedPill')) + '</button>');
    }
    var inj = cb && cb.injectionSummary;
    if (inj && inj.totalCount > 0) {
      pills.push('<button type="button" class="zp-vc-apill" id="zp-v-audit-inj" data-zp-audit-tab="inject">' +
        wbEsc(uiTF('caInjPill', { n: inj.totalCount, g: inj.groupCount, tok: vialFmtK1(inj.estTokens) })) + '</button>');
    }
    var hasAudit = Boolean(
      (ta && ((ta.available && ta.totalTools > 0) || (ta.usedOnly && ta.usedOnly.length > 0))) ||
      (inj && inj.totalCount > 0) ||
      (cb && (cb.sysPromptChars > 0 || cb.toolSchemaChars > 0))
    );
    var hasOmni = Boolean(typeof omniMeta !== 'undefined' && omniMeta && omniMeta.baseUrl);
    if (cb && cb.sessionId && (hasAudit || hasOmni)) {
      pills.push('<button type="button" class="zp-vc-apill" id="zp-v-audit-omni" data-zp-audit-omni="1" title="' +
        wbEsc(uiT('caOpenInspectorTip')) + '">' + wbEsc(uiT('caInspectorPill')) + '</button>');
    }
    return pills.length ? ('<div class="zp-vc-brk-pills">' + pills.join('') + '</div>') : '';
  }

  function vialRenderBreak(r) {
    if (!r || !r.brk) return;
    vialEnsureBrkCss();
    var cb = (typeof ctxBreakData !== 'undefined') ? ctxBreakData : null;
    var segs = vialSegLast;
    var cbFreshOk = Boolean(cb && zpSessionFresh(cb) && cb.total > 0 && segs && segs.ok && segs.buckets && segs.buckets.length);
    vialRenderBreakLastOk = cbFreshOk;

    if (cbFreshOk) {
      var buckets = segs.buckets;
      var segEls = vialEnsureExtraSegs(r, buckets.length);
      var activeEls = [];
      var kinds = [];
      var tipParts = [];
      for (var i = 0; i < segEls.length; i++) {
        var el = segEls[i];
        if (!el) continue;
        if (i < buckets.length) {
          el.style.display = '';
          el.style.width = buckets[i].width.toFixed(2) + '%';
          activeEls.push(el);
          kinds.push(buckets[i].kind);
          tipParts.push(uiT(buckets[i].kind) + ' ' + buckets[i].share.toFixed(1) + '%');
        } else {
          el.style.width = '0%';
          el.style.display = 'none';
          el.classList.remove('unrec');
        }
      }
      r.cbarSegs = activeEls;
      r._segKinds = kinds;
      r.cbar.title = tipParts.join(' · ');
      var pct = ctxData ? ctxPct(ctxData) : 0;
      vialSyncSegTint(r, pct);

      var cols = vialBreakDotColors || vialSegTintColors(pct);
      var rowsHtml = '';
      var leadBucket = buckets[0];
      for (var bi = 0; bi < buckets.length; bi++) {
        var b = buckets[bi];
        if (!b.hatched && (leadBucket.hatched || b.share > leadBucket.share)) leadBucket = b;
        rowsHtml += brkRowHtml(cols[bi] || cols[0], b.hatched, uiT(b.kind), b.share, b.chars, b.estTok);
      }
      var caret = '<span class="zp-vc-brk-caret">▶</span>';
      var sumLab = uiT('brkTitle') + ' · ' + uiT(leadBucket.kind) + ' ' + leadBucket.share.toFixed(1) + '%';
      var pillsHtml = vialAuditPillsHtml(cb);
      var sumHtml = '<div class="zp-vc-brk-sum" role="button" tabindex="0" data-zp-brk-toggle="1">' +
        caret + '<span>' + wbEsc(sumLab) + '</span></div>' +
        '<div class="zp-vc-brk-rows">' + rowsHtml + pillsHtml + '</div>';

      var brkSig = String(cb.sessionId || '') + ':' + String(cb.total) + ':' + buckets.length;
      if (r._brkSig !== brkSig) {
        r._brkSig = brkSig;
        r.brk.classList.remove('open');
      }
      var wasOpen = r.brk.classList.contains('open');
      r.brk.innerHTML = sumHtml;
      r.brk.classList.toggle('open', wasOpen);
      var toggle = r.brk.querySelector('[data-zp-brk-toggle]');
      if (toggle && !toggle._zpBrkWired) {
        toggle._zpBrkWired = true;
        var flipBrk = function (e) {
          e.stopPropagation();
          if (zpStale()) return;
          r.brk.classList.toggle('open');
          if (typeof placeVialPop === 'function') placeVialPop();
        };
        toggle.addEventListener('click', flipBrk);
        toggle.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            flipBrk(e);
          }
        });
      }
      var auditBtns = r.brk.querySelectorAll('[data-zp-audit-tab]');
      for (var ai = 0; ai < auditBtns.length; ai++) {
        (function (btn) {
          btn.addEventListener('click', function (e) {
            e.stopPropagation();
            if (zpStale()) return;
            var tab = btn.getAttribute('data-zp-audit-tab') || 'waste';
            if (typeof ctxAuditCardToggle === 'function') ctxAuditCardToggle(tab);
          });
        })(auditBtns[ai]);
      }
      var omniBtn = r.brk.querySelector('[data-zp-audit-omni]');
      if (omniBtn) {
        omniBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          if (zpStale()) return;
          if (typeof omniOpenContext === 'function') omniOpenContext(cb && cb.sessionId);
        });
      }
    } else {
      r.brk.innerHTML = '';
      r.brk.classList.remove('open');
      r._brkSig = null;
      var segElsOff = vialEnsureExtraSegs(r, 3);
      for (var k = 3; k < segElsOff.length; k++) {
        if (segElsOff[k]) { segElsOff[k].style.width = '0%'; segElsOff[k].style.display = 'none'; }
      }
      r.cbarSegs = [r.segCache, r.segFresh, r.segOut];
      r._segKinds = ['brkMessages', 'brkSystemTools', 'brkMcpTools'];
    }
    if (typeof ctxAuditRefreshIfOpen === 'function') ctxAuditRefreshIfOpen();
  }
