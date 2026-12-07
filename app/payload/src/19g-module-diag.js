  /* ---- module capability diagnostics sub-card (C2) ----------------------- */
  /* Shows the C1 capability table where its evidence actually lives: inside the
   * document that runs it. Folded = a header + badge and nothing else — no
   * timer, observer, listener, interval or request of its own, because a
   * diagnostic surface that inspects on a schedule becomes the load it reports
   * (docs/DECISIONS.md 兼容性局部降级, plan C2 完成门). It paints on the ticks the
   * settings card already has (spSync while mounted, the existing /health probe
   * callback) and rebuilds its rows only when the table actually changed.
   * Every value names the source that produced it: "version" means a different
   * thing on the running payload, the daemon build waiting to be injected, and
   * the local gateway — and a stale live payload next to a newer daemon is
   * exactly the state this card exists to reveal. Unknown stays unknown: no
   * Chromium/UA string and no on-disk constant is ever substituted for a running
   * version, and a module `reason` is only ever shown as a controlled category
   * (never exception text, which can carry an absolute path). Quiet rows therefore
   * leave the reason column empty instead of filling it with a sentence, and the
   * hint is repeated under the table only while a fault exists.
   * Like 19f, every node here is innerHTML-built under `data-mdiag*` names —
   * never a `.id =`, never a `data-zp-*` attribute, no new colour and no
   * localStorage key — so zpSweepStale() and the daemon UNMOUNT_SNIPPET stay
   * symmetric without new entries; the sub-card leaves with the settings card it
   * is injected into, and leaving Settings closes the fold. */

  /* i18n lives here (04-i18n-format.js is at its line budget) and merges into
   * UI_I18N at boot — uiT() already falls back to the en table. */
  var MD_I18N = {
    en: {
      mdiTitle: 'Module capability check',
      mdiBadgeOk: '{n}/{t} ready',
      mdiBadgeWait: '{n} waiting',
      mdiBadgeFault: '{n} stopped',
      mdiHintOk: 'This is the live table of the payload running in this document. Not-applicable and waiting are states, not alarms.',
      mdiHintFault: 'A fault stops only its own chain: the modules that do not need it keep running. Details below name the seam that broke.',
      mdiEvTitle: 'Version evidence (each row carries its own source)',
      mdiRowsTitle: 'Modules (faults first)',
      mdiCountTotal: 'declared',
      mdiStReady: 'ready',
      mdiStWaiting: 'waiting',
      mdiStNa: 'not applicable',
      mdiStDegraded: 'degraded',
      mdiStFailed: 'failed',
      mdiStUnknown: 'unknown',
      mdiRequired: 'core',
      mdiParked: 'parked after repeated throws',
      mdiReasonBlocked: 'stopped: the {s} seam it depends on failed',
      mdiReasonThrew: 'this module threw; the resources it registered were released',
      mdiReasonRaw: 'reason: {r}',
      mdiUnknown: 'unknown',
      mdiSrcPayload: 'payload running in this document',
      mdiSrcGen: 'mount generation of this document',
      mdiSrcDaemon: 'build the daemon would inject next',
      mdiSrcSandbox: 'sandbox payload (daemon claim)',
      mdiSrcGateway: 'local gateway protocol',
      mdiNotePayload: 'read from the constants of this running generation — not from disk',
      mdiNoteNoHash: 'no content hash stamped: mounted by direct eval, not by the daemon',
      mdiNoteGen: 'increments on every hot upgrade',
      mdiNoteNotProbed: 'gateway not probed yet — open this fold or use the probe in the subtitle card',
      mdiNoteOff: 'local gateway is off, so the daemon build cannot be read',
      mdiNoteUnreachable: 'gateway probe failed ({s}) — the version stays unknown',
      mdiNoteNoBuild: 'gateway answered but reports no build (older daemon) — unknown instead of a guess',
      mdiNoteSame: 'matches what is running',
      mdiNoteSandbox: 'declared by the daemon only: the sandbox frame is another origin, so this document cannot verify what it runs',
      mdiNoteSkew: 'differs from the running payload — the hot upgrade has not landed (resume the daemon)',
      mdiNoteGateway: 'measured by GET /health — a protocol version, not the payload version',
      mdiNoteNoGatewayVersion: 'gateway answered without a version field — unknown instead of a guess',
      mdiReprobe: 'Probe gateway',
      mdiCopy: 'Copy summary',
      mdiCopied: 'Desensitised summary copied ({n} B, no message content, no paths).',
      mdiCopyFail: 'Clipboard blocked — the summary is in the console.',
    },
    zh: {
      mdiTitle: '模块能力体检',
      mdiBadgeOk: '{n}/{t} 就绪',
      mdiBadgeWait: '{n} 项等待',
      mdiBadgeFault: '{n} 项异常',
      mdiHintOk: '这张表就来自本文档正在运行的载荷本身。「不适用」与「等待」是状态，不是告警。',
      mdiHintFault: '异常只会停掉自己那条链，不依赖它的模块照常运行。下面的每一行都写明是哪条接缝断了。',
      mdiEvTitle: '版本证据（每行标注自己的来源）',
      mdiRowsTitle: '模块状态（异常优先）',
      mdiCountTotal: '已声明',
      mdiStReady: '就绪',
      mdiStWaiting: '等待',
      mdiStNa: '不适用',
      mdiStDegraded: '降级',
      mdiStFailed: '失败',
      mdiStUnknown: '未知',
      mdiRequired: '关键',
      mdiParked: '连续抛错后已停用',
      mdiReasonBlocked: '已停摆：它依赖的 {s} 接缝失败',
      mdiReasonThrew: '该模块自身抛错，它登记的资源已释放',
      mdiReasonRaw: '原因：{r}',
      mdiUnknown: '未知',
      mdiSrcPayload: '本文档正在运行的载荷',
      mdiSrcGen: '本文档的挂载代际',
      mdiSrcDaemon: '守护下次将注入的构建',
      mdiSrcSandbox: '沙盒载荷（仅守护声明）',
      mdiSrcGateway: '本地网关协议',
      mdiNotePayload: '取自本代运行时常量，不是磁盘上的数字',
      mdiNoteNoHash: '未被打上内容哈希：直接求值挂载，非 daemon 注入',
      mdiNoteGen: '每次热升级都会递增',
      mdiNoteNotProbed: '尚未探测网关——展开本折叠区，或用字幕诊断里的探测',
      mdiNoteOff: '本地网关未启用，取不到守护构建',
      mdiNoteUnreachable: '网关探测失败（{s}）——版本保持未知',
      mdiNoteNoBuild: '网关应答但未上报构建（旧 daemon）——宁可未知，不做猜测',
      mdiNoteSame: '与正在运行的一致',
      mdiNoteSandbox: '仅由守护声明：沙盒帧属另一来源，本文档无法证实其运行版本',
      mdiNoteSkew: '与运行载荷不一致：热升级尚未生效（需 resume 守护进程）',
      mdiNoteGateway: 'GET /health 实测——是网关协议版本，不是载荷版本',
      mdiNoteNoGatewayVersion: '网关应答但未带版本字段——宁可未知，不做猜测',
      mdiReprobe: '探测网关',
      mdiCopy: '复制摘要',
      mdiCopied: '已复制脱敏摘要（{n} B，不含会话正文与路径）。',
      mdiCopyFail: '剪贴板被拦截——摘要已打到控制台。',
    },
  };
  (function mdMergeI18n() {
    var langs = ['en', 'zh'];
    for (var i = 0; i < langs.length; i++) {
      var tab = UI_I18N[langs[i]];
      var src = MD_I18N[langs[i]];
      if (!tab || !src) continue;
      for (var k in src) tab[k] = src[k];
    }
  })();

  var mdOpen = false;    // folded by default; never persisted (memory only)
  var mdProbed = false;  // at most one gateway probe per settings mount, on open
  var mdSig = '';        // signature of the last painted table + evidence

  /* A `reason` is a category by C1's contract, and a version/build token is
   * semver-or-hex. Both are only ever shown when they look like that: the charset
   * excludes `/`, `\`, whitespace and quotes, so a path or a message body can
   * never travel through here into the panel or a copyable bug report. Dots stay
   * legal because PRISM_VERSION is semver. */
  function mdSafeReason(r) {
    var s = String(r == null ? '' : r);
    return /^[A-Za-z0-9:_+.-]{1,40}$/.test(s) ? s : '';
  }
  function mdReasonTxt(r) {
    var s = mdSafeReason(r);
    /* A quiet row prints nothing here on purpose (DECISIONS.md 模块能力体检卡): the
     * 20-odd waiting/ready rows all share this state, so a sentence would be 20
     * copies of the same words and would hide the rows that do carry information. */
    if (!s) return '';
    var m = /^blocked:([a-z0-9-]{1,24})$/.exec(s);
    if (m) return uiT('mdiReasonBlocked').replace('{s}', m[1]);
    if (s === 'threw') return uiT('mdiReasonThrew');
    return uiT('mdiReasonRaw').replace('{r}', s);
  }
  var MD_ST_KEY = {
    ready: 'mdiStReady', waiting: 'mdiStWaiting', 'not-applicable': 'mdiStNa',
    degraded: 'mdiStDegraded', failed: 'mdiStFailed',
  };
  function mdStatusTxt(st) { return uiT(MD_ST_KEY[st] || 'mdiStUnknown'); }

  /* Faults first, then the states that are not faults: `not-applicable` (no host
   * for this chain right now) and `waiting` (the seam has not landed yet) must
   * never read as an alarm, so they get their own group and no colour. */
  function mdOrder(st) {
    if (st === 'failed') return 0;
    if (st === 'degraded') return 1;
    if (st === 'waiting') return 2;
    if (st === 'not-applicable') return 3;
    return 4;
  }
  function mdCounts(mods) {
    var c = { total: mods.length, ready: 0, waiting: 0, na: 0, degraded: 0, failed: 0 };
    for (var i = 0; i < mods.length; i++) {
      var st = mods[i].status;
      if (st === 'ready') c.ready++;
      else if (st === 'waiting') c.waiting++;
      else if (st === 'not-applicable') c.na++;
      else if (st === 'degraded') c.degraded++;
      else if (st === 'failed') c.failed++;
    }
    return c;
  }

  function mdProbeState() {
    try {
      if (typeof __zpApi !== 'undefined' && __zpApi.thought && typeof __zpApi.thought.probeState === 'function') {
        var s = __zpApi.thought.probeState();
        if (s && typeof s === 'object') return s;
      }
    } catch (e) {}
    return { pending: false, result: null };
  }

  /* Each row: value, source sentence, state, note. `state` drives colour only
   * through the two classes the settings card already owns. */
  function mdEvidence() {
    var ps = mdProbeState();
    var r = ps.result;
    var build = (r && r.ok && r.build) ? r.build : null;
    var gen = (typeof ZP_GEN !== 'undefined' ? ZP_GEN : null);
    var out = [{
      v: 'PRISM v' + PRISM_VERSION + (PRISM_HASH ? ' · #' + PRISM_HASH : ' · ' + uiT('mdiUnknown')),
      s: uiT('mdiSrcPayload'),
      st: PRISM_HASH ? 'ok' : 'warn',
      n: PRISM_HASH ? uiT('mdiNotePayload') : uiT('mdiNoteNoHash'),
    }, {
      v: gen == null ? uiT('mdiUnknown') : String(gen),
      s: uiT('mdiSrcGen'),
      st: 'ok',
      n: uiT('mdiNoteGen'),
    }, {
      v: build ? 'v' + (mdSafeReason(String(build.prism || '')) || uiT('mdiUnknown')) +
        (mdSafeReason(String(build.boot || '')) ? ' · #' + mdSafeReason(String(build.boot)) : '') +
        ' · sandbox ' + (mdSafeReason(String(build.sandbox || '')) || uiT('mdiUnknown'))
        : uiT('mdiUnknown'),
      s: uiT('mdiSrcDaemon'),
      st: !r ? 'pending' : (r.ok ? (mdSameBuild(build) ? 'ok' : 'warn') : 'err'),
      n: !r ? uiT('mdiNoteNotProbed')
        : (!r.ok ? (r.state === 'disabled' ? uiT('mdiNoteOff')
          : uiT('mdiNoteUnreachable').replace('{s}', mdSafeReason(r.state) || 'error'))
          : (!build ? uiT('mdiNoteNoBuild') : (mdSameBuild(build) ? uiT('mdiNoteSame') : uiT('mdiNoteSkew')))),
    }, {
      /* the sandbox payload lives in another origin (zcode-sandbox://plugin-*),
       * so this document can only repeat what the daemon claims about it — the
       * row is labelled as a claim and never styled as a verified fact */
      v: build ? ('v' + (mdSafeReason(String(build.sandbox || '')) || uiT('mdiUnknown'))
        + (mdSafeReason(String(build.sandboxBoot || '')) ? ' · #' + mdSafeReason(String(build.sandboxBoot)) : ''))
        : uiT('mdiUnknown'),
      s: uiT('mdiSrcSandbox'),
      st: build ? 'claim' : (!r ? 'pending' : 'err'),
      n: build ? uiT('mdiNoteSandbox') : (!r ? uiT('mdiNoteNotProbed') : uiT('mdiNoteNoBuild')),
    }, {
      v: (r && r.ok) ? ((mdSafeReason(String(r.version || '')) ? 'GW v' + mdSafeReason(String(r.version)) : uiT('mdiUnknown'))
        + (typeof r.rtt === 'number' ? ' · ' + r.rtt + 'ms' : '')) : uiT('mdiUnknown'),
      s: uiT('mdiSrcGateway'),
      st: !r ? 'pending' : (r.ok ? (r.version ? 'ok' : 'warn') : 'err'),
      n: !r ? uiT('mdiNoteNotProbed')
        : (!r.ok ? uiT('mdiNoteUnreachable').replace('{s}', mdSafeReason(r.state) || 'error')
          : (r.version ? uiT('mdiNoteGateway') : uiT('mdiNoteNoGatewayVersion'))),
    }];
    return out;
  }
  /* The daemon reports the build it would inject next; the page reports what is
   * running now. Equal means a hot upgrade landed, unequal means it is pending.
   * With no stamped hash (offline fixture, direct eval) the version is all there
   * is to compare, so the hash half of the check is skipped rather than guessed. */
  function mdSameBuild(build) {
    if (!build) return false;
    if (build.prism != null && String(build.prism) !== PRISM_VERSION) return false;
    if (PRISM_HASH && build.boot && String(build.boot) !== PRISM_HASH) return false;
    return Boolean(build.prism != null || build.boot);
  }

  function mdView(rep) {
    var c = mdCounts(rep.mods);
    var faults = c.failed + c.degraded;
    var v = {
      counts: c, faults: faults,
      state: faults ? 'fault' : (c.waiting ? 'wait' : 'ok'),
      cls: faults ? 'zp-sc-diag-err' : 'zp-sc-diag-ok',
      badge: '', hint: '',
    };
    if (faults) v.badge = uiT('mdiBadgeFault').replace('{n}', String(faults));
    else if (c.waiting) v.badge = uiT('mdiBadgeWait').replace('{n}', String(c.waiting));
    else v.badge = uiT('mdiBadgeOk').replace('{n}', String(c.ready)).replace('{t}', String(c.total));
    v.hint = faults ? uiT('mdiHintFault') : uiT('mdiHintOk');
    return v;
  }

  function mdSigOf(rep, ev, v) {
    var s = rep.gen + '|' + rep.version + '|' + (rep.hash || '') + '|' + v.badge;
    for (var i = 0; i < rep.mods.length; i++) {
      s += '|' + rep.mods[i].id + rep.mods[i].status + mdSafeReason(rep.mods[i].reason) + (rep.mods[i].park ? 'p' : '');
    }
    for (var j = 0; j < ev.length; j++) s += '||' + ev[j].st + ev[j].v + ev[j].n;
    return s;
  }

  /* ---- copy path (mirrors 19f: execCommand → clipboard → console) -------- */

  function mdSummaryText() {
    var rep = zpCapReport();
    var ps = mdProbeState();
    var r = ps.result;
    var rows = [];
    for (var i = 0; i < rep.mods.length; i++) {
      var m = rep.mods[i];
      rows.push({ id: m.id, status: m.status, reason: mdSafeReason(m.reason) || null, required: m.required, park: m.park });
    }
    return JSON.stringify({
      prism: PRISM_VERSION,
      hash: PRISM_HASH || null,
      gen: rep.gen,
      daemonBuild: (r && r.ok && r.build) ? {
        prism: mdSafeReason(String(r.build.prism || '')) || null,
        boot: mdSafeReason(String(r.build.boot || '')) || null,
        sandbox: mdSafeReason(String(r.build.sandbox || '')) || null,
        sandboxBoot: mdSafeReason(String(r.build.sandboxBoot || '')) || null,
      } : null,
      gateway: (r && r.ok) ? { version: mdSafeReason(String(r.version || '')) || null, rttMs: r.rtt } : null,
      gatewayProbe: r ? { ok: Boolean(r.ok), state: mdSafeReason(String(r.state || '')) || null } : null,
      counts: mdCounts(rep.mods),
      modules: rows,
    }, null, 2);
  }

  function mdCopySummary() {
    var txt = mdSummaryText();
    try {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.setAttribute('aria-hidden', 'true');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.select();
      var done = !!(document.execCommand && document.execCommand('copy'));
      ta.remove();
      if (done) return { ok: true, n: txt.length };
    } catch (e) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        navigator.clipboard.writeText(txt).catch(function () { console.log('[zcode-prism] module diagnostics', txt); });
        return { ok: true, n: txt.length };
      } catch (e) {}
    }
    console.log('[zcode-prism] module diagnostics', txt);
    return { ok: false };
  }

  /* ---- DOM -------------------------------------------------------------- */

  var MD_STAT_KEYS = ['total', 'ready', 'waiting', 'na', 'degraded', 'failed'];
  var MD_STAT_LAB = {
    total: 'mdiCountTotal', ready: 'mdiStReady', waiting: 'mdiStWaiting',
    na: 'mdiStNa', degraded: 'mdiStDegraded', failed: 'mdiStFailed',
  };

  function mdCellsHtml(c) {
    var h = '';
    for (var i = 0; i < MD_STAT_KEYS.length; i++) {
      h += '<div class="zp-sc-diag-stat"><span class="zp-sc-diag-sl">' +
        wbEsc(uiT(MD_STAT_LAB[MD_STAT_KEYS[i]])) + '</span>' +
        '<span class="zp-sc-diag-sv" data-mdiag-stat="' + MD_STAT_KEYS[i] + '">' +
        c[MD_STAT_KEYS[i]] + '</span></div>';
    }
    return h;
  }

  function mdEvHtml(ev) {
    var h = '';
    for (var i = 0; i < ev.length; i++) {
      h += '<div class="zp-sc-diag-line" data-mdiag-ev="' + i + '" data-state="' + ev[i].st + '">' +
        '<div class="zp-sc-diag-src">' + wbEsc(ev[i].v) + ' — ' + wbEsc(ev[i].s) + '</div>' +
        '<div class="zp-sc-diag-dst">' + wbEsc(ev[i].n) + '</div></div>';
    }
    return h;
  }

  function mdRowsHtml(rep) {
    var mods = rep.mods.slice().sort(function (a, b) {
      var d = mdOrder(a.status) - mdOrder(b.status);
      return d;
    });
    var h = '';
    for (var i = 0; i < mods.length; i++) {
      var m = mods[i];
      var note = mdReasonTxt(m.reason);
      if (m.park) note = note ? note + ' · ' + uiT('mdiParked') : uiT('mdiParked');
      h += '<div class="zp-sc-diag-line" data-mdiag-row="' + wbEsc(m.id) + '" data-state="' + wbEsc(m.status) + '">' +
        '<div class="zp-sc-diag-src">' + wbEsc(m.id) + ' · ' + wbEsc(mdStatusTxt(m.status)) +
        (m.required ? ' · ' + wbEsc(uiT('mdiRequired')) : '') + '</div>' +
        '<div class="zp-sc-diag-dst">' + wbEsc(note) + '</div></div>';
    }
    return h;
  }

  function mdBodyHtml(rep, ev, v) {
    return '<div class="zp-sc-diag-health">' +
      '<span class="zp-sc-diag-status" data-mdiag="status" data-state="' + v.state + '" role="status">' + wbEsc(v.hint) + '</span>' +
      '<button type="button" class="zp-sc-pillbtn zp-sc-diag-btn" data-mdiag="reprobe">' + wbEsc(uiT('mdiReprobe')) + '</button>' +
      '<button type="button" class="zp-sc-pillbtn zp-sc-diag-btn" data-mdiag="copy">' + wbEsc(uiT('mdiCopy')) + '</button>' +
      '</div>' +
      '<div class="zp-sc-diag-subt">' + wbEsc(uiT('mdiEvTitle')) + '</div>' +
      '<div class="zp-sc-diag-lines" data-mdiag="ev">' + mdEvHtml(ev) + '</div>' +
      '<div class="zp-sc-diag-grid" data-mdiag="stats">' + mdCellsHtml(v.counts) + '</div>' +
      '<div class="zp-sc-diag-lhead"><span class="zp-sc-diag-subt">' + wbEsc(uiT('mdiRowsTitle')) + '</span>' +
      '<span class="zp-sc-diag-lcnt" data-mdiag="rowCount">' + rep.mods.length + '</span></div>' +
      /* only ever called with the fold open: the table is built on first open,
       * never while folded (mdSync returns before reaching here) */
      '<div class="zp-sc-diag-llist zp-mdiag-list" data-mdiag="list">' + mdRowsHtml(rep) + '</div>' +
      /* The hint is already the line above the buttons. It is repeated down here
       * only when a fault exists, because that is the one case where a long table
       * scrolls the explanation out of view (DECISIONS.md 模块能力体检卡). The node
       * stays in the DOM and is hidden instead: mdSync then flips one property
       * rather than inserting and removing a child every time faults appear. */
      '<div class="zp-sc-diag-errtxt" data-mdiag="hint"' + (v.faults ? '' : ' hidden') + '>' +
      wbEsc(v.hint) + '</div>';
  }

  function mdHtml() {
    var rep = zpCapReport();
    var ev = mdEvidence();
    var v = mdView(rep);
    mdSig = mdSigOf(rep, ev, v);
    return '<div class="zp-sc-diag' + (mdOpen ? ' zp-sc-diag-open' : '') + '" data-mdiag="root">' +
      '<button type="button" class="zp-sc-diag-head" data-mdiag="toggle" aria-expanded="' + (mdOpen ? 'true' : 'false') + '">' +
      '<span class="zp-sc-diag-title">' + wbEsc(uiT('mdiTitle')) + '</span>' +
      '<span class="zp-sc-diag-badge' + (v.cls ? ' ' + v.cls : '') + '" data-mdiag="badge" data-state="' + v.state + '">' +
      wbEsc(v.badge) + '</span>' +
      '<span class="zp-sc-diag-chev" aria-hidden="true"></span></button>' +
      '<div class="zp-sc-diag-body" data-mdiag="body"' + (mdOpen ? '' : ' hidden') + '>' +
      (mdOpen ? mdBodyHtml(rep, ev, v) : '') + '</div></div>';
  }

  function mdPaint(cell, rep, ev, v) {
    var set = function (sel, txt) {
      var el = cell.querySelector('[data-mdiag-stat="' + sel + '"]');
      if (el && el.textContent !== txt) el.textContent = txt;
    };
    var vals = { total: v.counts.total, ready: v.counts.ready, waiting: v.counts.waiting,
      na: v.counts.na, degraded: v.counts.degraded, failed: v.counts.failed };
    for (var k in vals) set(k, String(vals[k]));
    var evRoot = cell.querySelector('[data-mdiag="ev"]');
    if (evRoot) {
      var lines = evRoot.querySelectorAll('[data-mdiag-ev]');
      for (var i = 0; i < lines.length && i < ev.length; i++) {
        lines[i].setAttribute('data-state', ev[i].st);
        var src = ev[i].v + ' — ' + ev[i].s;
        var srcEl = lines[i].querySelector('.zp-sc-diag-src');
        if (srcEl && srcEl.textContent !== src) srcEl.textContent = src;
        var dstEl = lines[i].querySelector('.zp-sc-diag-dst');
        if (dstEl && dstEl.textContent !== ev[i].n) dstEl.textContent = ev[i].n;
      }
    }
    var list = cell.querySelector('[data-mdiag="list"]');
    if (list) list.innerHTML = mdRowsHtml(rep);
    var cnt = cell.querySelector('[data-mdiag="rowCount"]');
    if (cnt && cnt.textContent !== String(rep.mods.length)) cnt.textContent = String(rep.mods.length);
  }

  /* Cheap sync from 19b's existing 1 s tick and from the probe callback. While
   * folded only the badge is touched — the table is not built, not queried and
   * not repainted, so an open-forever settings card still costs nothing. */
  function mdSync(card) {
    if (!card || !card.isConnected) return;
    var root = card.querySelector('[data-mdiag="root"]');
    if (!root) return;
    var rep = zpCapReport();
    var v = mdView(rep);
    root.classList.toggle('zp-sc-diag-open', mdOpen);
    var toggle = root.querySelector('[data-mdiag="toggle"]');
    if (toggle) toggle.setAttribute('aria-expanded', mdOpen ? 'true' : 'false');
    var body = root.querySelector('[data-mdiag="body"]');
    if (body) body.hidden = !mdOpen;
    var badge = root.querySelector('[data-mdiag="badge"]');
    if (badge) {
      if (badge.textContent !== v.badge) badge.textContent = v.badge;
      if (badge.getAttribute('data-state') !== v.state) badge.setAttribute('data-state', v.state);
      badge.classList.toggle('zp-sc-diag-ok', v.cls === 'zp-sc-diag-ok');
      badge.classList.toggle('zp-sc-diag-err', v.cls === 'zp-sc-diag-err');
    }
    var ev = mdEvidence();
    var sig = mdSigOf(rep, ev, v);
    if (!mdOpen) { mdSig = ''; return; } // zero table churn while folded
    /* First open builds the body (the count grid, the five evidence lines, the
     * 23 rows); until then the fold is a header and a badge and nothing else. */
    if (!root.querySelector('[data-mdiag="list"]')) {
      if (body) body.innerHTML = mdBodyHtml(rep, ev, v);
      mdSig = sig;
      return;
    }
    var status = root.querySelector('[data-mdiag="status"]');
    if (status) {
      if (status.textContent !== v.hint) status.textContent = v.hint;
      if (status.getAttribute('data-state') !== v.state) status.setAttribute('data-state', v.state);
      status.classList.toggle('zp-sc-diag-ok', v.cls === 'zp-sc-diag-ok');
      status.classList.toggle('zp-sc-diag-err', v.cls === 'zp-sc-diag-err');
    }
    /* The bottom repeat follows faults on its own: it must not stay behind as a
     * frozen alarm line once the table recovers, and it must not need a table
     * rebuild (which the signature skip below can legitimately suppress). */
    var hint = root.querySelector('[data-mdiag="hint"]');
    if (hint) {
      if (hint.textContent !== v.hint) hint.textContent = v.hint;
      var wantHidden = !v.faults;
      if (hint.hidden !== wantHidden) hint.hidden = wantHidden;
    }
    var rp = root.querySelector('[data-mdiag="reprobe"]');
    if (rp) rp.disabled = mdProbeState().pending;
    if (sig === mdSig) return; // the table did not move — leave the DOM alone
    mdSig = sig;
    mdPaint(card, rep, ev, v);
  }

  function mdSyncDom() { mdSync(document.getElementById('zprism-settings-card')); }

  /* Leaving Settings closes the sub-card: nothing here is worth carrying across
   * a page visit, and no state survives a hot upgrade or an unmount. */
  function mdReset() {
    mdOpen = false;
    mdProbed = false;
    mdSig = '';
  }

  /* One probe per settings mount, and the SAME request the subtitle diagnostics
   * already makes — this card opens no second health path of its own. */
  function mdRunProbe() {
    if (typeof __zpApi === 'undefined' || !__zpApi.thought || typeof __zpApi.thought.probe !== 'function') return 'missing';
    if (mdProbeState().pending) return 'pending';
    __zpApi.thought.probe();
    mdSyncDom();
    return 'started';
  }

  function mdToggleOpen() {
    mdOpen = !mdOpen;
    mdSig = '';
    if (mdOpen && !mdProbed) { mdProbed = true; mdRunProbe(); }
    mdSyncDom();
    return mdOpen;
  }
  /* API path for probes / offline assertions: the click route is the product. */
  function mdApiSetOpen(x) {
    mdOpen = Boolean(x);
    mdSig = '';
    if (mdOpen && !mdProbed) { mdProbed = true; mdRunProbe(); }
    mdSyncDom();
    return mdOpen;
  }

  /* 19b click-delegation hook: returns true when the target was ours */
  function mdOnClick(t) {
    var el = t && t.closest ? t.closest('[data-mdiag="toggle"], [data-mdiag="reprobe"], [data-mdiag="copy"]') : null;
    if (!el) return false;
    var a = el.getAttribute('data-mdiag');
    if (a === 'toggle') mdToggleOpen();
    else if (a === 'reprobe') { if (!el.disabled) mdRunProbe(); }
    else if (a === 'copy') {
      var c = mdCopySummary();
      var st = document.querySelector('#zprism-settings-card [data-mdiag="status"]');
      if (st) {
        st.textContent = c.ok ? uiT('mdiCopied').replace('{n}', String(c.n)) : uiT('mdiCopyFail');
        st.classList.toggle('zp-sc-diag-err', !c.ok);
      }
    }
    return true;
  }

  function mdDiagnostics() {
    var rep = zpCapReport();
    var ps = mdProbeState();
    var r = ps.result;
    var v = mdView(rep);
    return {
      open: mdOpen, probed: mdProbed, pending: ps.pending,
      gen: rep.gen, version: PRISM_VERSION, hash: PRISM_HASH || null,
      counts: v.counts, faults: v.faults, badge: v.badge,
      daemonBuild: (r && r.ok && r.build) ? r.build : null,
      daemonSame: mdSameBuild((r && r.ok) ? r.build : null),
      gatewayVersion: (r && r.ok) ? (r.version || null) : null,
      probeState: r ? r.state : null,
      rows: rep.mods.map(function (m) {
        return m.id + ':' + m.status + ':' + (mdSafeReason(m.reason) || '-');
      }),
    };
  }
