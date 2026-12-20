  /* ---- third-party provider adaptation & floating background quota card ---
   * B+ fusion (Placement 1): when the active session runs on a non-plan
   * provider (third-party gateway / custom provider / direct API key), the
   * vial popover switches its bottom section to [provider · badge] +
   * [trend | provider] tabs so BigModel Coding Plan meters never mislead the
   * user. If the host still has BigModel/Z.ai Coding Plan quota snapshots in
   * the background, a compact low-weight footer trigger sits at the bottom of
   * the popover and opens #zprism-bgquota-card on hover (160ms) or click —
   * matching #zprism-subagent-card (08d) visually and closing mutually with it.
   *
   * Key invariants:
   *   • Pure declarations at top level (document-start safe).
   *   • Listeners & timers registered via zpAddListener / zpAddDisposer.
   *   • Zero bare color literals outside var(--*, fallback) (color ratchet).
   *   • Symmetric cleanup in 01-core-runtime.js & daemon.mjs UNMOUNT_SNIPPET. */

  var BGQ_STATE = { hoverTimer: 0, closeTimer: 0, pinned: false, wired: false };

  var BGQ_CSS =
    /* provider badges + note + footer trigger inside #zprism-vial-pop */
    '#zprism-vial-pop .zp-vc-mval{display:inline-flex;align-items:center;justify-content:flex-end;gap:5px;min-width:0}' +
    '#zprism-vial-pop .zp-vc-mname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-vial-pop .zp-prov-tag{flex:none;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;line-height:1.4;' +
    'color:var(--color-info,#60a5fa);' +
    'background:color-mix(in srgb,var(--color-info,#60a5fa) 14%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-info,#60a5fa) 36%,transparent)}' +
    '#zprism-vial-pop .zp-prov-tag.apikey{color:var(--color-warning,#f59e0b);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 14%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent)}' +
    '#zprism-vial-pop .zp-vc-badge.muted{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 74%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 18%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent)}' +
    '#zprism-vial-pop .zp-vc-pnote{margin-top:4px;padding:7px 9px;border-radius:8px;font-size:11px;line-height:1.45;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 66%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 9%,transparent)}' +
    '#zprism-vial-pop .zp-vc-bgslot{display:none;margin-top:10px;padding-top:9px;' +
    'border-top:1px dashed color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}' +
    '#zprism-vial-pop .zp-vc-bgslot.on{display:block}' +
    '#zprism-vial-pop .zp-bg-trig{all:unset;box-sizing:border-box;width:100%;display:flex;align-items:center;gap:6px;' +
    'padding:5px 9px;border-radius:8px;cursor:pointer;font-size:11px;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 64%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 9%,transparent);' +
    'transition:background .15s ease,border-color .15s ease,color .15s ease}' +
    '#zprism-vial-pop .zp-bg-trig:hover,#zprism-vial-pop .zp-bg-trig.open{color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 9%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 42%,transparent)}' +
    '#zprism-vial-pop .zp-bg-trig .caret{font-size:9px;opacity:.75;transition:transform .15s ease,color .15s ease}' +
    '#zprism-vial-pop .zp-bg-trig:hover .caret,#zprism-vial-pop .zp-bg-trig.open .caret{color:var(--color-brand,#2dd4bf);transform:translateX(2px)}' +
    '#zprism-vial-pop .zp-bg-trig .sum{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#zprism-vial-pop .zp-bg-trig .hint{margin-left:auto;flex:none;font-size:10px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 44%,transparent)}' +
    '#zprism-vial-pop .zp-bg-trig.open .hint{color:var(--color-brand,#2dd4bf)}' +
    /* floating background quota card (mirrors #zprism-subagent-card glass shell) */
    '#zprism-bgquota-card{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;' +
    'width:min(352px,calc(100vw - 20px));padding:11px 13px 12px;border-radius:12px;' +
    'font:11.5px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif;' +
    'font-variant-numeric:tabular-nums;color:var(--color-foreground,#e5e5e5);' +
    'background:color-mix(in srgb,var(--color-popover,#161616) 96%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent);' +
    'box-shadow:var(--zp-pop-shadow,0 18px 48px rgba(0,0,0,.48));' +
    'backdrop-filter:blur(18px) saturate(1.2);-webkit-backdrop-filter:blur(18px) saturate(1.2);' +
    'user-select:none;-webkit-user-select:none}' +
    '#zprism-bgquota-card.open{display:grid;gap:8px}' +
    '#zprism-bgquota-card .zp-bq-head{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
    '#zprism-bgquota-card .zp-bq-tgrp{display:inline-flex;align-items:center;gap:7px;min-width:0}' +
    '#zprism-bgquota-card .zp-bq-title{font-size:10px;font-weight:800;letter-spacing:.1em;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 58%,transparent)}' +
    '#zprism-bgquota-card .zp-bq-acts{display:inline-flex;align-items:center;gap:5px;flex:none}' +
    '#zprism-bgquota-card .zp-bq-btn{all:unset;box-sizing:border-box;width:23px;height:23px;border-radius:999px;' +
    'display:inline-flex;align-items:center;justify-content:center;cursor:pointer;font-size:12px;line-height:1;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 14%,transparent)}' +
    '#zprism-bgquota-card .zp-bq-btn:hover{color:var(--color-foreground,#e5e5e5);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 50%,transparent)}' +
    '#zprism-bgquota-card .zp-bq-btn[hidden]{display:none}' +
    '#zprism-bgquota-card .zp-bq-btn.loading{animation:zp-vc-spin .9s linear infinite;pointer-events:none;opacity:.7}' +
    '#zprism-bgquota-card .zp-bq-btn.ok{color:var(--color-success,#22c55e);' +
    'border-color:color-mix(in srgb,var(--color-success,#22c55e) 45%,transparent)}' +
    '#zprism-bgquota-card .zp-bq-btn.fail{color:var(--color-warning,#f59e0b);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 45%,transparent)}' +
    '#zprism-bgquota-card .zp-bq-sub{font-size:11px;padding-bottom:6px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 58%,transparent);' +
    'border-bottom:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 9%,transparent)}' +
    '#zprism-bgquota-card .zp-bq-sub b{color:var(--color-foreground,#e5e5e5);font-weight:600}' +
    '#zprism-bgquota-card .zp-vc-badge{padding:1px 7px;border-radius:999px;font-size:10px;font-weight:700;' +
    'color:var(--color-success,#22c55e);border:1px solid color-mix(in srgb,var(--color-success,#22c55e) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-success,#22c55e) 13%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-badge.mid{color:var(--color-warning,#f59e0b);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 13%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-badge.bad{color:var(--color-destructive,#ef4444);' +
    'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 38%,transparent);' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 13%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-quota{display:grid;gap:9px}' +
    '#zprism-bgquota-card .zp-vc-qrow{display:grid;grid-template-columns:78px minmax(0,1fr) auto;align-items:center;gap:9px}' +
    '#zprism-bgquota-card .zp-vc-qlab{font-size:11.5px;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 68%,transparent);' +
    'white-space:nowrap;display:inline-flex;align-items:center;gap:4px}' +
    '#zprism-bgquota-card .zp-reset-pill{display:inline-flex;align-items:center;gap:2px;padding:0 5px;border-radius:999px;' +
    'font-size:9.5px;line-height:1.45;font-weight:700;color:var(--color-brand,#2dd4bf);cursor:default;' +
    'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 14%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 34%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-qbar{height:6px;border-radius:3px;overflow:hidden;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 11%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-qfill{height:100%;border-radius:3px;transition:width .4s ease;' +
    'background:linear-gradient(90deg,color-mix(in srgb,var(--color-brand,#2dd4bf) 74%,var(--color-background,#0a0a0a)) 0%,' +
    'var(--color-brand,#2dd4bf) 60%,color-mix(in srgb,var(--color-brand,#2dd4bf) 76%,var(--color-foreground,#e5e5e5)) 100%)}' +
    '#zprism-bgquota-card .zp-vc-qval{font-size:11.5px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}' +
    '#zprism-bgquota-card .zp-vc-qval .treset{font-weight:500;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-qfc{grid-column:2 / -1;margin-top:-3px;font-size:10.5px;line-height:1.35;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-qfc.warn{color:var(--color-warning,#f59e0b)}' +
    '#zprism-bgquota-card .zp-vc-qfc.bad{color:var(--color-destructive,#ef4444);font-weight:600}' +
    '#zprism-bgquota-card .zp-qcred{flex:none;width:5px;height:5px;border-radius:50%;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 45%,transparent)}' +
    '#zprism-bgquota-card .zp-qcred[data-zp-qcred="stale"]{background:var(--color-warning,#f59e0b)}' +
    '#zprism-bgquota-card .zp-qcred[data-zp-qcred="invalid"]{background:var(--color-destructive,#ef4444)}' +
    '#zprism-bgquota-card .zp-vc-qcred{grid-column:2 / -1;margin-top:-3px;font-size:10.5px;line-height:1.35;' +
    'min-width:0;overflow-wrap:anywhere;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 55%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-qcred[data-zp-qcred="stale"]{color:var(--color-warning,#f59e0b)}' +
    '#zprism-bgquota-card .zp-vc-qcred[data-zp-qcred="invalid"]{color:var(--color-destructive,#ef4444);font-weight:600}' +
    '#zprism-bgquota-card .zp-bq-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:7px;' +
    'border-top:1px dashed color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent);font-size:10.5px;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 52%,transparent)}' +
    '#zprism-bgquota-card .zp-vc-link{all:unset;cursor:pointer;font-size:11px;font-weight:600;color:var(--color-brand,#2dd4bf)}' +
    '#zprism-bgquota-card .zp-vc-link:hover{text-decoration:underline}' +
    '@media (max-width:440px){#zprism-bgquota-card{width:calc(100vw - 20px);padding:10px 11px}}';

  function vialIsNonPlan(c) {
    return Boolean(c && (c.providerKind === 'third' || c.providerKind === 'apikey'));
  }

  /* Plan-tier label for the popover's bottom header. Paid and off-peak tiers
   * keep the historical wording; the start plan is named after the host's own
   * connection-mode label. */
  function vialPlanLabel(c) {
    return c && c.planKind === 'start-plan' ? uiT('planNameStart') : 'Coding Plan';
  }

  function vialProviderLabel(c) {
    if (!c) return '';
    if (c.providerName) return String(c.providerName);
    if (c.providerId) return String(c.providerId).replace(/^(?:account|builtin):/i, '');
    return uiT('provBadgeThird');
  }

  function vialModelRowHtml(c, eff) {
    var effSuffix = (eff && eff.label) ? (' <small>· ' + wbEsc(eff.label) + '</small>') : '';
    if (vialIsNonPlan(c)) {
      var pName = vialProviderLabel(c);
      var tagCls = c.providerKind === 'apikey' ? 'zp-prov-tag apikey' : 'zp-prov-tag';
      var fullModel = (c && c.model) ? String(c.model) : (eff && eff.model ? eff.model : '–');
      return '<span class="' + tagCls + '" data-zp-prov-tag="' + wbEsc(c.providerKind) + '">' + wbEsc(pName) + '</span>' +
        '<span class="zp-vc-mname" title="' + wbEsc(fullModel) + '">' + wbEsc(fullModel) + '</span>' + effSuffix;
    }
    var modelName = (c && c.model) ? String(c.model).replace(/^.*\//, '') : (eff && eff.model ? eff.model : '–');
    return '<span class="zp-vc-mname" title="' + wbEsc(modelName) + '">' + wbEsc(modelName) + '</span>' + effSuffix;
  }

  /* shared quota-row builder reused by both #zprism-vial-pop (plan mode) and
   * #zprism-bgquota-card (floating card on third-party/apikey sessions) */
  function vialQuotaForecastHtml(fc) {
    if (!fc || !fc.status || fc.status === 'reset') return '';
    var cls = 'zp-vc-qfc';
    var txt = '';
    if (fc.status === 'exhaust') {
      cls += ' bad';
      txt = uiT('quotaFcExhaustPrefix') + fmtDurHuman(fc.exhaustInMs) + uiT('quotaFcExhaustSuffix');
    } else if (fc.status === 'tight' || fc.status === 'ok') {
      if (fc.status === 'tight') cls += ' warn';
      txt = uiT('quotaFcPacePrefix') + Math.round(Number(fc.projectedUsedPct) || 0) + uiT('quotaFcPaceSuffix');
    } else if (fc.status === 'idle') {
      txt = uiT('quotaFcIdle');
    } else {
      return '';
    }
    return '<div class="' + cls + '" data-zp-forecast="' + wbEsc(fc.status) + '">' + wbEsc(txt) + '</div>';
  }

  /* Detail-surface credibility line: the persistent layers only carry the dot,
   * the vial popover explains the same state in words (and states the last good
   * collection even when nothing is wrong). */
  function vialQuotaCredLineHtml(item) {
    if (!item) return '';
    var c = zpQuotaCred(item);
    var level = c.level;
    var text = c.tip;
    if (!level) {
      if (item.freshness !== 'fresh') return '';
      level = 'fresh';
      text = uiTF('qCredTipFresh', { t: fmtExpire(item.acquiredAt) });
    }
    return '<div class="zp-vc-qcred" data-zp-qcred="' + level + '">' + wbEsc(text) + '</div>';
  }

  function vialBuildQuotaRows(q, rst, idPrefix, credDetail) {
    var worstUsed = 0;
    var anyExhaust = false;
    var rows = [];
    var isRem = quotaMode === 'remaining';
    var pref = idPrefix || 'zp-vc-reset';
    function pushRow(labelHtml, item, kind) {
      if (!item) return;
      var st = quotaStats(item.used, item.limit);
      if (kind !== 'mcp' && st.usedPct > worstUsed) worstUsed = st.usedPct;
      if (item.forecast && item.forecast.status === 'exhaust') anyExhaust = true;
      var barPct = isRem ? st.remPct : st.usedPct;
      var resetStr = vialFmtShortReset(item.refreshAt || item.resetAt || null);
      var cred = zpQuotaCred(item);
      var title = (isRem ? uiT('quotaRowRemTitle') : uiT('quotaRowUsedTitle')) +
        ' · ' + fmt(isRem ? st.rem : st.used) + '/' + fmt(st.limit);
      if (cred.level) title += ' · ' + cred.tip;
      rows.push(
        '<div class="zp-vc-qrow" title="' + wbEsc(title) + '">' +
          '<span class="zp-vc-qlab">' + labelHtml + zpQuotaCredHtml(item) + '</span>' +
          '<div class="zp-vc-qbar"><div class="zp-vc-qfill" style="width:' + barPct + '%"></div></div>' +
          '<span class="zp-vc-qval">' + barPct + '%' + (resetStr ? ' <span class="treset">· ' + wbEsc(resetStr) + '</span>' : '') + '</span>' +
          vialQuotaForecastHtml(item.forecast) +
          (credDetail ? vialQuotaCredLineHtml(item) : '') +
        '</div>'
      );
    }
    if (q) {
      var pill5h = (rst && rst.fiveHour > 0)
        ? resetPillHtml(rst.fiveHour, rst.fiveHourNearestExpireAt != null ? rst.fiveHourNearestExpireAt : rst.nearestExpireAt, pref + '-5h', '5h')
        : '';
      var pillWeek = (rst && rst.weekly > 0)
        ? resetPillHtml(rst.weekly, rst.weeklyNearestExpireAt != null ? rst.weeklyNearestExpireAt : rst.nearestExpireAt, pref + '-week', 'week')
        : '';
      pushRow(uiT('row5h') + pill5h, q.fiveHour, '5h');
      pushRow(uiT('rowWeek') + pillWeek, q.weekly, 'week');
      pushRow(uiT('rowMcp'), q.mcp, 'mcp');
    }
    return { html: rows.join(''), count: rows.length, worstUsed: worstUsed, anyExhaust: anyExhaust };
  }

  function vialProviderTabHtml(c) {
    if (!c) return '<div class="zp-vc-nodata">' + uiT('noData') + '</div>';
    var pName = vialProviderLabel(c);
    var rows = [];
    rows.push('<div class="zp-vc-trow"><span>' + wbEsc(uiT('provRowProvider')) + '</span><span class="zp-val">' + wbEsc(pName) + '</span></div>');
    if (c.protocol) {
      rows.push('<div class="zp-vc-trow"><span>' + wbEsc(uiT('provRowProtocol')) + '</span><span class="zp-val">' + wbEsc(c.protocol) + '</span></div>');
    }
    if (c.capacity > 0) {
      var srcKey = c.capacitySource === 'config' ? 'provCapConfig'
        : c.capacitySource === 'override' ? 'provCapOverride'
          : 'provCapDefault';
      rows.push('<div class="zp-vc-trow"><span>' + wbEsc(uiT('provRowCap')) + '</span><span class="zp-val">' +
        wbEsc(vialFmtK1(c.capacity) + ' · ' + uiT(srcKey)) + '</span></div>');
    }
    if (c.sessionUsage && c.sessionUsage.turns > 0) {
      var su = c.sessionUsage;
      var sVal = uiT('inTok') + fmt(su.tokensIn) + ' · ' + uiT('outTok') + fmt(su.tokensOut);
      rows.push('<div class="zp-vc-trow"><span>' + wbEsc(uiT('provRowSession')) + '</span><span class="zp-val">' + wbEsc(sVal) + '</span></div>');
    }
    rows.push('<div class="zp-vc-pnote">' + wbEsc(uiT('provNoPlanNotePrefix')) + '<b>' + wbEsc(pName) + '</b>' + wbEsc(uiT('provNoPlanNoteSuffix')) + '</div>');
    return rows.join('');
  }

  function bgqStyleEnsure() {
    if (!document.getElementById('zprism-bgquota-style')) {
      var st = document.createElement('style');
      st.id = 'zprism-bgquota-style';
      st.textContent = BGQ_CSS;
      document.documentElement.appendChild(st);
    }
  }

  function bgqCardEnsure() {
    bgqStyleEnsure();
    var card = document.getElementById('zprism-bgquota-card');
    if (!card) {
      card = document.createElement('div');
      card.id = 'zprism-bgquota-card';
      document.documentElement.appendChild(card);
    }
    if (!BGQ_STATE.wired) {
      BGQ_STATE.wired = true;
      zpAddListener(document, 'pointerdown', function (e) {
        var el = document.getElementById('zprism-bgquota-card');
        if (!el || !el.classList.contains('open')) return;
        if (el.contains(e.target)) return;
        var trig = document.getElementById('zp-bgq-trigger');
        if (trig && trig.contains(e.target)) return;
        bgqCardClose();
      }, true);
      zpAddListener(window, 'resize', function () {
        var el = document.getElementById('zprism-bgquota-card');
        if (!el || !el.classList.contains('open')) return;
        var trig = document.getElementById('zp-bgq-trigger');
        if (trig) bgqCardPlace(trig);
      });
      zpAddDisposer(function () {
        if (BGQ_STATE.hoverTimer) { clearTimeout(BGQ_STATE.hoverTimer); BGQ_STATE.hoverTimer = 0; }
        if (BGQ_STATE.closeTimer) { clearTimeout(BGQ_STATE.closeTimer); BGQ_STATE.closeTimer = 0; }
        BGQ_STATE.pinned = false;
        BGQ_STATE.wired = false;
      });
    }
    return card;
  }

  function bgqCancelTimers() {
    if (BGQ_STATE.hoverTimer) { clearTimeout(BGQ_STATE.hoverTimer); BGQ_STATE.hoverTimer = 0; }
    if (BGQ_STATE.closeTimer) { clearTimeout(BGQ_STATE.closeTimer); BGQ_STATE.closeTimer = 0; }
  }

  function bgqScheduleClose() {
    if (BGQ_STATE.pinned) return;
    if (BGQ_STATE.closeTimer) clearTimeout(BGQ_STATE.closeTimer);
    BGQ_STATE.closeTimer = setTimeout(function () {
      BGQ_STATE.closeTimer = 0;
      if (!zpStale() && !BGQ_STATE.pinned) bgqCardClose();
    }, 220);
  }

  function bgqHasQuota(q) {
    return Boolean(q && (q.fiveHour || q.weekly || q.mcp));
  }

  function bgqTriggerSummary(q) {
    if (!q) return '';
    var isRem = quotaMode === 'remaining';
    var parts = [uiT('bgqTriggerPrefix')];
    /* a disowned pool has no current percentage: the chip shows a dash rather
     * than a number the data plane no longer stands behind */
    if (q.fiveHour) {
      var s5 = quotaStats(q.fiveHour.used, q.fiveHour.limit);
      parts.push('5h ' + (zpQuotaUsable(q.fiveHour) ? (isRem ? s5.remPct : s5.usedPct) + '%' : '–'));
    }
    if (q.weekly) {
      var sw = quotaStats(q.weekly.used, q.weekly.limit);
      parts.push((uiLang === 'zh' ? '周 ' : 'wk ') + (zpQuotaUsable(q.weekly) ? (isRem ? sw.remPct : sw.usedPct) + '%' : '–'));
    }
    return parts.join(' · ');
  }

  function bgqSyncTriggerState() {
    var trig = document.getElementById('zp-bgq-trigger');
    if (!trig) return;
    var card = document.getElementById('zprism-bgquota-card');
    var isOpen = Boolean(card && card.classList.contains('open'));
    trig.classList.toggle('open', isOpen);
    var hint = trig.querySelector('.hint');
    if (hint) hint.textContent = isOpen ? uiT('bgqTriggerOpen') : uiT('bgqTriggerHint');
  }

  function bgqRenderTriggerSlot(slotEl, c, q) {
    if (!slotEl) return;
    bgqStyleEnsure();
    if (!vialIsNonPlan(c) || !bgqHasQuota(q)) {
      slotEl.classList.remove('on');
      slotEl.innerHTML = '';
      bgqCardClose();
      return;
    }
    var card = document.getElementById('zprism-bgquota-card');
    var isOpen = Boolean(card && card.classList.contains('open'));
    slotEl.classList.add('on');
    slotEl.innerHTML =
      '<button type="button" class="zp-bg-trig' + (isOpen ? ' open' : '') + '" id="zp-bgq-trigger">' +
        '<span class="caret">▶</span>' +
        '<span class="sum">' + wbEsc(bgqTriggerSummary(q)) + '</span>' +
        '<span class="hint">' + wbEsc(isOpen ? uiT('bgqTriggerOpen') : uiT('bgqTriggerHint')) + '</span>' +
      '</button>';
    var trig = slotEl.querySelector('#zp-bgq-trigger');
    if (!trig) return;
    trig.addEventListener('mouseenter', function () {
      if (zpStale()) return;
      bgqCancelTimers();
      var el = document.getElementById('zprism-bgquota-card');
      if (el && el.classList.contains('open')) return;
      BGQ_STATE.hoverTimer = setTimeout(function () {
        BGQ_STATE.hoverTimer = 0;
        if (!zpStale()) bgqCardOpen(trig, false);
      }, 160);
    });
    trig.addEventListener('mouseleave', function () {
      if (zpStale()) return;
      if (BGQ_STATE.hoverTimer) { clearTimeout(BGQ_STATE.hoverTimer); BGQ_STATE.hoverTimer = 0; }
      bgqScheduleClose();
    });
    trig.addEventListener('click', function (e) {
      if (zpStale()) return;
      e.stopPropagation();
      bgqCancelTimers();
      var el = document.getElementById('zprism-bgquota-card');
      if (el && el.classList.contains('open') && BGQ_STATE.pinned) {
        bgqCardClose();
      } else {
        bgqCardOpen(trig, true);
      }
    });
  }

  function bgqCardRender() {
    var card = bgqCardEnsure();
    var d = (__zpApi && __zpApi.data) ? __zpApi.data : null;
    var q = (d && d.quota) ? d.quota : null;
    var rst = (d && 'reset' in d) ? d.reset : resetData;
    if (!vialIsNonPlan(ctxData) || !bgqHasQuota(q)) {
      bgqCardClose();
      return false;
    }
    var built = vialBuildQuotaRows(q, rst, 'zp-bq-reset');
    if (!built.count) {
      bgqCardClose();
      return false;
    }
    var badgeCls = 'zp-vc-badge';
    var badgeTxt = uiT('vialBadgeOk');
    if (built.anyExhaust || built.worstUsed >= 85) { badgeCls += ' bad'; badgeTxt = uiT('vialBadgeBad'); }
    else if (built.worstUsed >= 60) { badgeCls += ' mid'; badgeTxt = uiT('vialBadgeMid'); }
    var pName = vialProviderLabel(ctxData);
    var syncTxt = '';
    if (__zpApi && __zpApi.dataAt) {
      var s = Math.max(0, Math.round((Date.now() - __zpApi.dataAt) / 1000));
      syncTxt = s < 10 ? uiT('syncNow') : (uiT('syncAgoPrefix') + s + uiT('syncAgoSuffix'));
    }
    card.innerHTML =
      '<div class="zp-bq-head">' +
        '<span class="zp-bq-tgrp">' +
          '<span class="zp-bq-title">' + wbEsc(uiT('bgqCardTitle')) + '</span>' +
          '<span class="' + badgeCls + '">' + wbEsc(badgeTxt) + '</span>' +
        '</span>' +
        '<span class="zp-bq-acts">' +
          '<button type="button" class="zp-bq-btn" id="zp-bgq-refresh">↻</button>' +
          '<button type="button" class="zp-bq-btn" id="zp-bgq-close" title="' + wbEsc(uiT('bgqCloseTip')) + '">×</button>' +
        '</span>' +
      '</div>' +
      '<div class="zp-bq-sub">' + wbEsc(uiT('bgqCardNotePrefix')) + '<b>' + wbEsc(pName) + '</b>' + wbEsc(uiT('bgqCardNoteSuffix')) + '</div>' +
      '<div class="zp-vc-quota">' + built.html + '</div>' +
      '<div class="zp-bq-foot">' +
        '<span>' + wbEsc(syncTxt) + '</span>' +
        '<button type="button" class="zp-vc-link" id="zp-bgq-usage">' + wbEsc(uiT('vialUsageLink')) + '</button>' +
      '</div>';

    if (typeof vialRefreshSyncBtn === 'function') vialRefreshSyncBtn();
    var refBtn = card.querySelector('#zp-bgq-refresh');
    if (refBtn) {
      refBtn.addEventListener('click', function (e) {
        if (zpStale()) return;
        e.stopPropagation();
        if (typeof vialQuotaRefresh === 'function') vialQuotaRefresh('force', true);
      });
    }
    var clsBtn = card.querySelector('#zp-bgq-close');
    if (clsBtn) {
      clsBtn.addEventListener('click', function (e) {
        if (zpStale()) return;
        e.stopPropagation();
        bgqCardClose();
      });
    }
    var useBtn = card.querySelector('#zp-bgq-usage');
    if (useBtn) {
      useBtn.addEventListener('click', function (e) {
        if (zpStale()) return;
        e.stopPropagation();
        if (window.__zprism && window.__zprism.openUsage) window.__zprism.openUsage();
      });
    }
    /* keep open when pointer crosses from trigger onto the floating card */
    card.onmouseenter = function () { if (!zpStale()) bgqCancelTimers(); };
    card.onmouseleave = function () { if (!zpStale()) bgqScheduleClose(); };
    /* reset-card pill hover inside the floating quota card */
    var qBox = card.querySelector('.zp-vc-quota');
    if (qBox) {
      qBox.addEventListener('mouseover', function (e) {
        if (zpStale()) return;
        var pill = e.target && e.target.closest ? e.target.closest('.zp-reset-pill') : null;
        if (pill) { if (pill !== resetTipPill) showResetTip(pill); }
        else if (resetTipPill && qBox.contains(resetTipPill)) hideResetTip();
      });
      qBox.addEventListener('mouseleave', function () {
        if (!zpStale() && resetTipPill && qBox.contains(resetTipPill)) hideResetTip();
      });
    }
    return true;
  }

  function bgqCardPlace(anchorEl) {
    var card = document.getElementById('zprism-bgquota-card');
    if (!card || !anchorEl) return;
    var vw = window.innerWidth || 1024;
    var vh = window.innerHeight || 768;
    var cw = card.offsetWidth || Math.min(352, vw - 20);
    var ch = card.offsetHeight || 220;
    var pop = document.getElementById('zprism-vial-pop');
    var pr = (pop && pop.style.display === 'block') ? pop.getBoundingClientRect() : null;
    var ar = anchorEl.getBoundingClientRect();
    var x, y;
    /* prefer beside the main popover (right, then left) so neither card covers
     * the other; fall back to aligned-right below/above the trigger on narrow viewports */
    if (pr && pr.right + 12 + cw <= vw - 10) {
      x = pr.right + 12;
      y = Math.max(10, Math.min(pr.bottom - ch, vh - ch - 10));
    } else if (pr && pr.left - 12 - cw >= 10) {
      x = pr.left - 12 - cw;
      y = Math.max(10, Math.min(pr.bottom - ch, vh - ch - 10));
    } else {
      x = Math.max(10, Math.min(ar.right - cw, vw - cw - 10));
      y = ar.bottom + 10;
      if (y + ch > vh - 10) y = Math.max(10, ar.top - ch - 10);
    }
    card.style.left = Math.round(x) + 'px';
    card.style.top = Math.round(y) + 'px';
  }

  function bgqCardOpen(anchorEl, pinned) {
    if (typeof subCardClose === 'function') subCardClose(); // mutually exclusive with 08d
    BGQ_STATE.pinned = Boolean(pinned);
    if (!bgqCardRender()) return;
    var card = document.getElementById('zprism-bgquota-card');
    if (!card) return;
    zpFloatRaise(card);   // v0.21.3: raise above any same-tier floater created after the last open
    card.classList.add('open');
    bgqSyncTriggerState();
    if (anchorEl) bgqCardPlace(anchorEl);
    if (typeof vialQuotaRefresh === 'function') vialQuotaRefresh('access', false);
  }

  function bgqCardClose() {
    bgqCancelTimers();
    BGQ_STATE.pinned = false;
    var card = document.getElementById('zprism-bgquota-card');
    if (card) {
      if (resetTipPill && card.contains(resetTipPill)) hideResetTip();
      card.classList.remove('open');
    }
    bgqSyncTriggerState();
  }

  function bgqCardRefreshIfOpen() {
    var card = document.getElementById('zprism-bgquota-card');
    if (!card || !card.classList.contains('open')) return;
    if (bgqCardRender()) {
      var trig = document.getElementById('zp-bgq-trigger');
      if (trig) bgqCardPlace(trig);
    }
  }
