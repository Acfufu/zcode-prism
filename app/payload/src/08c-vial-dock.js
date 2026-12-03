  /* ---- composer telemetry dock (option 1: in-toolbar pill + meta) ------
   * Anchors a compact status pill ([dot %] + tok/s · cache%) inside the
   * composer's bottom .group/toolbar immediately left of the host's native
   * chat-context-usage-trigger ring, so there is never a duplicate ring and
   * the external 22×54 optical vial sits flush at composer.right + 10.
   * Falls back to composer-right placement when no toolbar slot exists. */

  function vialDockBuild() {
    var dock = document.getElementById('zprism-vial-dock');
    if (dock) return dock;
    dock = document.createElement('div');
    dock.id = 'zprism-vial-dock';
    dock.innerHTML =
      '<button type="button" class="zp-vd-ring" id="zp-vd-ring">' +
        '<i class="zp-vd-dot empty"></i>' +
        '<span class="zp-vd-pct">–</span>' +
      '</button>' +
      '<span class="zp-vd-meta"></span>';
    document.documentElement.appendChild(dock);
    var ring = dock.querySelector('#zp-vd-ring');
    var togglePop = function (e) {
      e.stopPropagation();
      var pop = document.getElementById('zprism-vial-pop');
      if (pop && pop.style.display === 'block') vialPopClose();
      else vialPopOpen(ring);
    };
    ring.addEventListener('click', togglePop);
    dock.querySelector('.zp-vd-meta').addEventListener('click', togglePop);
    return dock;
  }

  function vialDockSync() {
    var hasAny = !!(ctxData || (speedData && speedData.sampleCount > 0));
    var dock = document.getElementById('zprism-vial-dock');
    if (!hasAny) {
      if (dock) dock.style.display = 'none';
      return;
    }
    if (!dock) {
      if (!document.getElementById('zprism-vial-style')) buildVial();
      dock = vialDockBuild();
    }
    var metaEl = dock.querySelector('.zp-vd-meta');
    var dotEl = dock.querySelector('.zp-vd-dot');
    var pctEl = dock.querySelector('.zp-vd-pct');
    var ringEl = dock.querySelector('#zp-vd-ring');

    var parts = [];
    var liveTps = (speedData && speedData.sampleCount > 0)
      ? (speedData.lastTps != null ? speedData.lastTps : speedData.sessionAvgTps)
      : null;
    if (liveTps != null && isFinite(liveTps) && liveTps > 0) {
      parts.push('<span><b>' + Number(liveTps).toFixed(1) + '</b> tok/s</span>');
    }
    if (ctxData && !ctxData.empty && ctxData.input > 0 && ctxData.cacheRead != null) {
      var hitPct = Math.max(0, Math.min(100, (ctxData.cacheRead / ctxData.input) * 100));
      parts.push('<span>' + uiT('vialCacheHit') + ' <b>' + hitPct.toFixed(1) + '%</b></span>');
    }
    metaEl.innerHTML = parts.join(' <span class="dim">·</span> ');

    var hasCtx = !!(ctxData && !ctxData.empty);
    var pct = hasCtx ? ctxPct(ctxData) : 0;
    var col = hasCtx ? vialColCss(pct) : 'var(--color-brand,#2dd4bf)';
    if (dotEl) {
      dotEl.classList.toggle('empty', !hasCtx);
      dotEl.style.background = col;
    }
    if (pctEl) {
      pctEl.textContent = hasCtx ? (Math.round(pct) + '%') : '–';
      pctEl.style.color = (hasCtx && pct > 50) ? col : '';
    }
    if (ringEl) ringEl.title = uiT('vialDockRingTip');
    placeVial();
  }

  function vialDockToolbarSlot(comp) {
    if (!comp) return null;
    var tb = comp.querySelector('.group\\/toolbar');
    if (!tb) return null;
    var tbr = tb.getBoundingClientRect();
    if (tbr.width < 120 || tbr.height < 16) return null;
    var rightAnchor = comp.querySelector('[data-testid="chat-context-usage-trigger"]') ||
      comp.querySelector('[data-testid="chat-model-select-trigger"]') ||
      tb.lastElementChild;
    var rightEdge = tbr.right;
    if (rightAnchor) {
      var rr = rightAnchor.getBoundingClientRect();
      if (rr.width > 0) rightEdge = Math.min(rightEdge, rr.left);
    }
    if (tb.lastElementChild) {
      var lr = tb.lastElementChild.getBoundingClientRect();
      if (lr.width > 0) rightEdge = Math.min(rightEdge, lr.left);
    }
    rightEdge -= 8;
    var leftEdge = tbr.left;
    var leftWrap = tb.firstElementChild;
    if (leftWrap) {
      var inner = leftWrap.firstElementChild || leftWrap;
      var ir = inner.getBoundingClientRect();
      if (ir.width > 0) leftEdge = Math.max(leftEdge, ir.right);
    }
    leftEdge += 10;
    var avail = rightEdge - leftEdge;
    if (avail < 44) return null;
    return { left: leftEdge, right: rightEdge, top: tbr.top, height: tbr.height, avail: avail };
  }

  function vialDockPlace(comp, compRect) {
    var dock = document.getElementById('zprism-vial-dock');
    var hasAny = !!(ctxData || (speedData && speedData.sampleCount > 0));
    if (!compRect || !hasAny) {
      if (dock) dock.style.display = 'none';
      vialDockLastPos = null;
      return 0;
    }
    if (!dock) dock = vialDockBuild();
    if (dock.style.display !== 'flex') dock.style.display = 'flex';
    var metaEl = dock.querySelector('.zp-vd-meta');
    var hasMeta = !!(metaEl && metaEl.childNodes.length > 0);
    var slot = vialDockToolbarSlot(comp);
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var x, y, w, h, outsideW = 0;

    if (slot) {
      dock.classList.add('zp-vd-inbar');
      if (metaEl) metaEl.style.display = hasMeta ? '' : 'none';
      w = dock.offsetWidth || 0;
      if (hasMeta && w > slot.avail) {
        metaEl.style.display = 'none';
        w = dock.offsetWidth || 0;
      }
      h = dock.offsetHeight || 26;
      x = Math.round(Math.max(slot.left, slot.right - w));
      y = Math.round(slot.top + (slot.height - h) / 2);
      outsideW = 0; // lives inside composer toolbar — external mini vial stays flush at compRect.right + 10
    } else {
      dock.classList.remove('zp-vd-inbar');
      var availOut = vw - compRect.right - 16 - (vialDocked() ? 0 : VIAL_W + 10);
      if (metaEl) metaEl.style.display = hasMeta ? '' : 'none';
      w = dock.offsetWidth || 0;
      if (hasMeta && w > availOut) {
        metaEl.style.display = 'none';
        w = dock.offsetWidth || 0;
      }
      h = dock.offsetHeight || 26;
      x = Math.round(Math.max(4, Math.min(compRect.right + 10, vw - w - 4)));
      y = Math.round(Math.max(4, Math.min(compRect.bottom - h - 4, vh - h - 4)));
      outsideW = w > 0 ? (w + 8) : 0;
    }
    if (!vialDockLastPos || vialDockLastPos.x !== x || vialDockLastPos.y !== y || vialDockLastPos.w !== w) {
      vialDockLastPos = { x: x, y: y, w: w };
      dock.style.left = x + 'px';
      dock.style.top = y + 'px';
    }
    return outsideW;
  }
