  /* ---- 08e-ctx-break: cbar segments, hover line + composition card ------
   * Upstream-style interplay (reference/obsidian-prism pulse-vial-bridge):
   * the context bar segments mirror what the water level is made of
   * (对话消息 / 系统工具 / MCP 工具 — upstream 系统与规则 / 对话消息 /
   * 工具输出 semantics), hovering a segment swaps the left stage's
   * telemetry line to `label · ~tokens (pct)` and stirs the water; the
   * composition card under the bar mirrors the official 上下文来源 dot
   * list. Segment geometry: chars-ratio × fill pct so widths always sum to
   * the water level and the 80% mark stays coordinate-true. Cache/fresh/
   * output token truths stay on the resting telemetry line below. */

  /* last painted cbar segment metrics, kept for the hover line */
  var vialSegLast = null; // { ok, widths:[m,s,mcp] pct-of-cap, toks:[...], chars:[...] }
  var vialBreakDotColors = null; // tint-synced dot colors (set by vialSyncSegTint)
  var vialRenderBreakLastOk = false; // composition card had data on last paint

  /* Segment widths for the composition bar: chars-ratio × fill pct.
   * Fallback (no/stale breakdown or empty fill): a single full-width
   * segment at the fill pct so the bar still reads as a level gauge. */
  function vialSegWidths(pct, isEmpty, cap) {
    var cb = (typeof ctxBreakData !== 'undefined') ? ctxBreakData : null;
    var ok = !!(cb && zpSessionFresh(cb) && cb.total > 0 && !isEmpty && cap > 0);
    if (!ok) {
      var w = isEmpty ? 0 : Math.max(0, Math.min(100, pct));
      return { ok: false, widths: [w, 0, 0], toks: [0, 0, 0], chars: [0, 0, 0] };
    }
    var m = cb.messages / cb.total, s = cb.systemTools / cb.total, mc = cb.mcpTools / cb.total;
    var fill = Math.max(0, Math.min(100, pct));
    return {
      ok: true,
      widths: [fill * m, fill * s, fill * mc],
      // char proportions projected into token space by the fill ratio:
      // honest only as magnitudes, so hover labels say "~"
      toks: [cap * fill / 100 * m, cap * fill / 100 * s, cap * fill / 100 * mc],
      chars: [cb.messages, cb.systemTools, cb.mcpTools],
    };
  }

  /* Segment colors follow the water tint (upstream cs[i] semantics): brand
   * at rest, warning/destructive past ctxColor() thresholds, three
   * lightness steps so the composition stays readable on both themes. */
  function vialSegTintColors(pct) {
    var base = ctxColor(pct);
    if (!base) {
      try {
        var cs = getComputedStyle(document.documentElement).getPropertyValue('--color-brand');
        base = cs && cs.trim() ? cs.trim() : 'var(--color-brand,#2dd4bf)';
      } catch (e) { base = 'var(--color-brand,#2dd4bf)'; }
    }
    return [
      // vivid / pale / deep: adjacent segments stay clearly distinguishable
      // in both themes (dark: bright teal vs mint vs near-black teal)
      'color-mix(in srgb,' + base + ' 88%,var(--color-background,#0a0a0a))',
      'color-mix(in srgb,' + base + ' 55%,var(--color-foreground,#e5e5e5))',
      'color-mix(in srgb,' + base + ' 34%,var(--color-background,#0a0a0a))',
    ];
  }

  function vialSyncSegTint(r, pct) {
    if (!r || !r.segCache) return;
    var cols = vialSegTintColors(pct);
    r.segCache.style.background = cols[0];
    r.segFresh.style.background = cols[1];
    r.segOut.style.background = cols[2];
    /* keep the composition-card dots in step with the bar */
    vialBreakDotColors = cols;
    var dots = r.brk ? r.brk.querySelectorAll('.zp-vc-brk-dot') : null;
    if (dots && dots.length === 3 && vialRenderBreakLastOk) {
      for (var i = 0; i < 3; i++) dots[i].style.background = cols[i];
    }
  }

  function vialSegHoverLine() {
    var pop = document.getElementById('zprism-vial-pop');
    var r = pop && pop._zpvc;
    if (!r) return;
    var i = r._segHoverIdx ? r._segHoverIdx() : -1;
    if (i < 0 || !vialSegLast || !vialSegLast.ok || !(vialSegLast.toks[i] > 0)) {
      /* restore the resting telemetry line (cache hit + anomaly badge) */
      r.telL.innerHTML = r._telRest || '<span>TTFT — · TPS —</span>';
      if (!zpStale() && typeof vialBigWake === 'function') vialBigWake();
      return;
    }
    var kinds = r._segKinds || ['brkMessages', 'brkSystemTools', 'brkMcpTools'];
    var label = uiT(kinds[i]);
    var toks = vialSegLast.toks[i];
    var pct = vialSegLast.widths[i];
    r.telL.innerHTML = '<span>' + wbEsc(label + ' · ~' + vialFmtK1(toks) + ' (' + pct.toFixed(1) + '%)') + '</span>';
    /* upstream-style: hovering a segment stirs the water */
    if (!zpStale() && typeof vialBigPoke === 'function') vialBigPoke(0.12);
    else if (typeof vialBigWake === 'function') vialBigWake();
  }

  function brkRowHtml(dotCss, label, pct, chars) {
    return '<div class="zp-vc-brk-row" data-zp-brk-row="1" title="' + wbEsc(label + ' · ' + vialFmtK1(chars) + ' chars') + '">' +
      '<span class="zp-vc-brk-dot" style="background:' + dotCss + '"></span>' +
      '<span class="zp-vc-brk-lab">' + wbEsc(label) + '</span>' +
      '<span class="zp-vc-brk-val">' + pct.toFixed(1) + '%</span>' +
    '</div>';
  }

  /* transcript composition card: chars-ratio over the newest transcript
   * parts (data plane ctxBreakData via __zpApi.setContextBreakdown); dots
   * reuse the segment tint so card and bar read as one surface */
  function vialRenderBreak(r) {
    if (!r || !r.brk) return;
    var cb = (typeof ctxBreakData !== 'undefined') ? ctxBreakData : null;
    var cbFreshOk = cb && zpSessionFresh(cb) && cb.total > 0;
    vialRenderBreakLastOk = !!cbFreshOk;
    if (cbFreshOk) {
      var cbPct = function (v) { return cb.total > 0 ? (v / cb.total) * 100 : 0; };
      var pMsg = cbPct(cb.messages || 0);
      var pSys = cbPct(cb.systemTools || 0);
      var pMcp = cbPct(cb.mcpTools || 0);
      var caret = '<span class="zp-vc-brk-caret">▶</span>';
      var sumLab = uiT('brkTitle') + ' · ' + uiT('brkMessages') + ' ' + pMsg.toFixed(1) + '%';
      var cols = vialBreakDotColors || vialSegTintColors(0);
      var sumHtml = '<div class="zp-vc-brk-sum" role="button" tabindex="0" data-zp-brk-toggle="1">' +
        caret + '<span>' + wbEsc(sumLab) + '</span></div>' +
        '<div class="zp-vc-brk-rows">' +
          brkRowHtml(cols[0], uiT('brkMessages'), pMsg, cb.messages) +
          brkRowHtml(cols[1], uiT('brkSystemTools'), pSys, cb.systemTools) +
          brkRowHtml(cols[2], uiT('brkMcpTools'), pMcp, cb.mcpTools) +
        '</div>';
      var brkSig = String(cb.total);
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
        toggle.addEventListener('click', function (e) {
          e.stopPropagation();
          if (!zpStale()) r.brk.classList.toggle('open');
        });
      }
    } else {
      r.brk.innerHTML = '';
      r._brkSig = null;
    }
  }
