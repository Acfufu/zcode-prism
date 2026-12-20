
  /* ---- Start Plan (体验套餐) balance surface --------------------------------
   * The free tier has no 5h/weekly pool: its quota is a set of granted buckets
   * (one-time grants with an expiry, plus per-day buckets that restore), so the
   * monitor rows describe nothing on that tier — the HUD used to sit at "no
   * data" while the account ran dry. This module renders the buckets on the two
   * persistent surfaces (poc/start-plan-quota-preview, maintainer-picked
   * variants):
   *   • HUD: one summary row above TODAY (variant C) — plan + free tag + a
   *     per-bucket toggle, the primary bar, a sub line, and an alert line only
   *     when something is wrong.
   *   • vial popover: grouped per-bucket rows (variant B) — one-time grants
   *     first, daily buckets listed separately, never summed into the grants.
   * The reading arrives through setStartPlan() as {at, source, planCount,
   * periodKnown, planTitle, buckets[{name, models, period, total, used,
   * remaining, expiresAt}]}; in the shipped flow its writer is the
   * settings-page reader at the bottom of this module. The page only normalizes
   * and projects it:
   *   • an absent or unparseable reading renders as 未读取 / 不可读, never as a
   *     zero balance (a blank is not a zero);
   *   • an expired grant is history, not a balance: it leaves the bars — but
   *     only a period-known reading may call a lapse "expired"; one that cannot
   *     tell grants from daily buckets reads 待刷新 instead;
   *   • a daily bucket read on an earlier local day describes a day that is
   *     over: it leaves the summary;
   *   • the used/remaining counter follows the global quotaMode switch, values
   *     use the M/K units shared with the other quota rows;
   *   • tone follows the remaining share in both counter modes;
   *   • nothing here forecasts: no burn rate is derived from a reading whose
   *     sampling interval the page does not control.
   *
   * Key invariants:
   *   • Top level stays DOM-free (document-start safe); its one call restores
   *     the stored reading (a localStorage read inside try, as the prefs do).
   *   • Listener registered via zpAddListener; the style node is swept by both
   *     unmount closures (zprism-startplan-style).
   *   • Zero bare color literals outside var(--*, fallback) (color ratchet). */

  var SPLAN_MAX_BUCKETS = 12;                  // DOM-size guard on a reading
  var SPLAN_EXPIRE_SOON_MS = 6 * 3600 * 1000;  // a grant inside this window reads "expiring"
  var SPLAN_LOW_PCT = 15;                      // remaining share at which a grant reads "low"
  var SPLAN_MID_PCT = 60;                      // ... and "moderate"
  var SPLAN_READ_AGE_MS = 60 * 1000;           // readings older than this print their age
  var SPLAN_SAVE_EVERY_MS = 60 * 1000;         // an unchanged reading saves its read time at most this often
  var SPLAN_STORE_MAX = 16384;                 // a stored reading larger than this is not a reading
  var splanSavedAt = 0;                        // read time last written to the store
  var startPlanData = splanRestore();          // last reading, normalized (null = never read)
  var splanDrawerOpen = false;                 // HUD per-bucket drawer; page state, not persisted

  var ZP_STARTPLAN_I18N = {
    en: {
      spFree: 'Free',
      spToggle: '▸ {n} bkt',
      spCollapse: '▾ collapse',
      spToggleTip: 'show / hide the per-bucket breakdown',
      spUsedPrefix: 'Used ',
      spExpiredShort: 'expired',
      spOtShort: 'activity ',
      spDayShort: 'today ',
      spReadAgo: 'read {ago}',
      spGrpOt: 'One-time grants',
      spGrpDay: 'Daily quota',
      spGrpQuota: 'Quota',
      spQuotaShort: 'quota ',
      spExpiresPrefix: 'expires ',
      spDuePrefix: 'due ',
      spRestoresPrefix: 'restores ',
      spRestoresDaily: 'restores daily',
      spExpiresIn: 'expires in {dur}',
      spTotals: 'total {total} · used {used} · left {left}',
      spAlertExhaust: 'Start Plan quota used up — switch to a Coding Plan or wait for the next grant.',
      spAlertExpired: 'Start Plan grant expired ({n} tokens left on it are void).',
      spAlertModel: '{model} has no Start Plan quota left; {alt} still has {n}.',
      spAlertExpiring: 'expires in {dur} — {n} tokens will be void',
      spAlertLow: 'primary quota {pct}% left ({n})',
      spAlertDaily: "today's quota is used up; one-time grants are covering",
      spBadgeExpiring: 'expiring',
      spBadgeLow: 'low',
      spBadgeExhaust: 'exhausted',
      spBadgeExpired: 'expired',
      spBadgeModel: 'model exhausted',
      spBadgeDaily: 'today used up',
      spBadgeUnread: 'not read',
      spBadgeUnreadable: 'unreadable',
      spBadgeStale: 'stale',
      /* the host mounts the balance card only behind the Start Plan sub-nav item of
       * 模型设置 (live 2026-12-21) — "open Settings" alone reads nothing, so both
       * notes name the whole path */
      spNoteAbsent: 'Free tier. Balance not read yet — open ZCode Settings › Model settings and select “Start Plan” to read it.',
      spNoteStale: 'Free tier. This reading predates the current quota period — open ZCode Settings › Model settings › “Start Plan” to read it again.',
      spNoteUnreadable: 'Free tier. Balance unreadable right now — a blank is not a zero; the Settings page is authoritative.'
    },
    zh: {
      spFree: '免费',
      spToggle: '▸ {n}桶',
      spCollapse: '▾ 收起',
      spToggleTip: '展开 / 收起分桶明细',
      spUsedPrefix: '已用 ',
      spExpiredShort: '已过期',
      spOtShort: '活动 ',
      spDayShort: '今日 ',
      spReadAgo: '{ago}读取',
      spGrpOt: '活动额度 · 一次性发放',
      spGrpDay: '今日额度 · 每日恢复',
      spGrpQuota: '额度',
      spQuotaShort: '额度 ',
      spExpiresPrefix: '过期时间 ',
      spDuePrefix: '到期 ',
      spRestoresPrefix: '恢复时间 ',
      spRestoresDaily: '每日恢复',
      spExpiresIn: '{dur}后到期',
      spTotals: '总量 {total} · 已用 {used} · 剩余 {left}',
      spAlertExhaust: '体验套餐可用额度已用完，请切换 Coding Plan 或等待下一次发放。',
      spAlertExpired: '体验套餐已过期（原剩 {n} 已作废）。',
      spAlertModel: '{model} 可用额度已用完，{alt} 仍有 {n}。',
      spAlertExpiring: '{dur}后到期 · 剩 {n} 将作废',
      spAlertLow: '活动额度剩余 {pct}%（{n}）',
      spAlertDaily: '今日额度已用完，当前消耗活动额度',
      spBadgeExpiring: '将到期',
      spBadgeLow: '偏低',
      spBadgeExhaust: '已用完',
      spBadgeExpired: '已过期',
      spBadgeModel: '单模型耗尽',
      spBadgeDaily: '今日耗尽',
      spBadgeUnread: '未读取',
      spBadgeUnreadable: '不可读',
      spBadgeStale: '待刷新',
      spNoteAbsent: '体验套餐 · 免费 · 余额尚未读取：打开 ZCode 设置的「模型设置」，选中「Start Plan」即可读入。',
      spNoteStale: '体验套餐 · 免费 · 上次读取已早于当前额度周期：打开 ZCode 设置的「模型设置」，选中「Start Plan」即可刷新。',
      spNoteUnreadable: '体验套餐 · 免费 · 余额暂不可读（空白不等于零），以 ZCode 设置页为准。'
    }
  };
  zpMergeI18n(ZP_STARTPLAN_I18N);

  var SPLAN_CSS =
    /* HUD summary row (variant C) */
    '#zprism-hud .zp-sp{border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);padding-top:3px}' +
    '#zprism-hud .zp-sp-tag{display:inline-flex;align-items:center;margin-left:5px;padding:0 5px;border-radius:999px;' +
    'font-size:9.5px;line-height:1.5;font-weight:700;font-style:normal;vertical-align:baseline;' +
    'color:var(--color-brand,#2dd4bf);background:color-mix(in srgb,var(--color-brand,#2dd4bf) 14%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-brand,#2dd4bf) 36%,transparent)}' +
    '#zprism-hud .zp-sp-tag.warn{color:var(--color-warning,#f59e0b);' +
    'background:color-mix(in srgb,var(--color-warning,#f59e0b) 14%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-warning,#f59e0b) 38%,transparent)}' +
    '#zprism-hud .zp-sp-tag.bad{color:var(--color-destructive,#ef4444);' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 14%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 38%,transparent)}' +
    '#zprism-hud .zp-sp-tag.mute{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 64%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 18%,transparent)}' +
    '#zprism-hud .zp-sp-tog{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;' +
    'margin-left:5px;padding:0 5px;border-radius:4px;font-size:9.5px;line-height:1.5;font-weight:600;' +
    'font-variant-numeric:tabular-nums;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 72%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 7%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}' +
    '#zprism-hud .zp-sp-tog:hover{color:var(--color-brand,#2dd4bf);' +
    'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 42%,transparent)}' +
    '#zprism-hud .zp-fill.ok{background:var(--color-brand,#2dd4bf)}' +
    '#zprism-hud .zp-fill.warn{background:var(--color-warning,#f59e0b)}' +
    '#zprism-hud .zp-fill.bad{background:var(--color-destructive,#ef4444)}' +
    '#zprism-hud .zp-fill.mute{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 34%,transparent)}' +
    '#zprism-hud .zp-sp-val.warn{color:var(--color-warning,#f59e0b)}' +
    '#zprism-hud .zp-sp-val.bad{color:var(--color-destructive,#ef4444)}' +
    '#zprism-hud .zp-sp-val.mute{opacity:.5}' +
    '#zprism-hud .zp-sp-alert{margin-top:2px;padding:3px 6px;border-radius:5px;font-size:10px;line-height:1.4;overflow-wrap:anywhere;' +
    'color:var(--color-warning,#f59e0b);background:color-mix(in srgb,var(--color-warning,#f59e0b) 11%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-warning,#f59e0b) 30%,transparent)}' +
    '#zprism-hud .zp-sp-alert.bad{color:var(--color-destructive,#ef4444);' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 11%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 32%,transparent)}' +
    '#zprism-hud .zp-sp-alert.mute{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 64%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}' +
    '#zprism-hud .zp-sp-drawer{margin-top:3px;padding:5px 6px;border-radius:6px;display:grid;gap:4px;' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 4.5%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 9%,transparent)}' +
    '#zprism-hud .zp-sp-grp{display:grid;gap:3px;min-width:0}' +
    '#zprism-hud .zp-sp-grp + .zp-sp-grp{padding-top:3px;' +
    'border-top:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent)}' +
    '#zprism-hud .zp-sp-ghd{display:flex;justify-content:space-between;align-items:baseline;gap:6px;' +
    'font-size:9px;letter-spacing:.05em;color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 50%,transparent)}' +
    '#zprism-hud .zp-sp-ghd span:last-child{flex:none;font-variant-numeric:tabular-nums;letter-spacing:0}' +
    '#zprism-hud .zp-sp-bkt{display:grid;gap:1.5px;min-width:0}' +
    '#zprism-hud .zp-sp-bl1{display:flex;justify-content:space-between;align-items:baseline;gap:6px;min-width:0;font-size:10.5px}' +
    '#zprism-hud .zp-sp-bname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 86%,transparent)}' +
    '#zprism-hud .zp-sp-bval{flex:none;font-size:10px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}' +
    /* vial popover: grouped per-bucket rows (variant B) */
    '#zprism-vial-pop .zp-sp-vial,#zprism-vial-pop .zp-sp-vwrap{display:grid;gap:8px;min-width:0}' +
    '#zprism-vial-pop .zp-sp-vgrp{display:grid;gap:6px;min-width:0}' +
    '#zprism-vial-pop .zp-sp-vhd{display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding-bottom:2px;' +
    'font-size:10px;font-weight:700;letter-spacing:.06em;font-variant-numeric:tabular-nums;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 50%,transparent);' +
    'border-bottom:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 8%,transparent)}' +
    '#zprism-vial-pop .zp-sp-vhd span:last-child{font-weight:500;letter-spacing:0;flex:none}' +
    '#zprism-vial-pop .zp-sp-vrow{grid-template-columns:minmax(84px,132px) minmax(0,1fr) auto}' +
    '#zprism-vial-pop .zp-sp-vrow .zp-vc-qlab{min-width:0;overflow:hidden;text-overflow:ellipsis}' +
    '#zprism-vial-pop .zp-vc-qfill.warn{background:linear-gradient(90deg,' +
    'color-mix(in srgb,var(--color-warning,#f59e0b) 76%,var(--color-background,#0a0a0a)) 0%,var(--color-warning,#f59e0b) 100%)}' +
    '#zprism-vial-pop .zp-vc-qfill.bad{background:var(--color-destructive,#ef4444)}' +
    '#zprism-vial-pop .zp-vc-qfill.mute{background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 32%,transparent)}' +
    '#zprism-vial-pop .zp-sp-note{padding:7px 9px;border-radius:8px;font-size:11px;line-height:1.45;overflow-wrap:anywhere;' +
    'color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 74%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent);' +
    'border:1px solid color-mix(in srgb,var(--color-foreground,#e5e5e5) 10%,transparent)}' +
    '#zprism-vial-pop .zp-sp-note.bad{color:var(--color-destructive,#ef4444);' +
    'background:color-mix(in srgb,var(--color-destructive,#ef4444) 10%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 32%,transparent)}' +
    '#zprism-vial-pop .zp-sp-note.mute{color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 64%,transparent);' +
    'background:color-mix(in srgb,var(--color-foreground,#e5e5e5) 5%,transparent);' +
    'border-color:color-mix(in srgb,var(--color-foreground,#e5e5e5) 12%,transparent)}';

  function splanEnsureStyle() {
    var st = document.getElementById('zprism-startplan-style');
    if (!st) {
      st = document.createElement('style');
      st.id = 'zprism-startplan-style';
      st.textContent = SPLAN_CSS;
      document.documentElement.appendChild(st);
    }
    return st;
  }

  /* ---- normalization: a hostile or partial reading never throws ------------ */
  function splanNum(v) {
    var n = Number(v);
    return isFinite(n) && n > 0 ? n : 0;
  }
  function splanModelKey(m) {
    return String(m == null ? '' : m).replace(/^.*\//, '').trim().toLowerCase();
  }
  /* display form keeps the host's casing; matching goes through the key */
  function splanModelName(m) {
    return String(m == null ? '' : m).replace(/^.*\//, '').trim().slice(0, 40);
  }
  /* whitespace as one engine sees it: NBSP, narrow NBSP, ideographic space */
  function splanNorm(str) {
    return String(str == null ? '' : str).replace(/\s+/g, ' ').trim();
  }
  function splanNormalize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var out = {
      at: splanNum(raw.at) || Date.now(),
      source: String(raw.source || 'unknown').slice(0, 40),
      planCount: Math.max(1, Math.round(splanNum(raw.planCount)) || 1),
      /* a source that cannot tell grants from daily buckets says so; the
       * projection then drops every period-dependent claim (split, alarms) */
      periodKnown: raw.periodKnown !== false,
      planTitle: splanNorm(raw.planTitle).slice(0, 60),
      unreadable: raw.unreadable === true,
      buckets: []
    };
    if (out.unreadable) return out;
    var src = Array.isArray(raw.buckets) ? raw.buckets : [];
    for (var i = 0; i < src.length && out.buckets.length < SPLAN_MAX_BUCKETS; i++) {
      var b = src[i];
      if (!b || typeof b !== 'object') continue;
      var total = splanNum(b.total);
      if (!(total > 0)) continue; // a grant with no size carries no balance
      var used = Math.min(splanNum(b.used), total);
      var rem = splanNum(b.remaining);
      if (!(rem > 0) && used < total) rem = total - used; // tolerate a missing remaining figure
      out.buckets.push({
        name: splanNorm(b.name).slice(0, 60) || '—',
        models: Array.isArray(b.models) ? b.models.slice(0, 8).map(splanModelName).filter(Boolean) : [],
        period: out.periodKnown && b.period === 'daily' ? 'daily' : 'one_time',
        total: total, used: used, remaining: Math.min(rem, total),
        expiresAt: splanNum(b.expiresAt) || null
      });
    }
    /* nothing parseable is not a zero balance */
    if (!out.buckets.length) out.unreadable = true;
    return out;
  }

  /* ---- projection: one summary both surfaces read -------------------------- */
  function splanPct(part, whole) {
    return whole > 0 ? Math.max(0, Math.min(100, Math.round((part / whole) * 100))) : 0;
  }
  function splanPeriodKnown() {
    return Boolean(startPlanData) && startPlanData.periodKnown !== false;
  }
  function splanSameLocalDay(a, b) {
    var x = new Date(a), y = new Date(b);
    return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
  }
  function splanTone(b, now) {
    var remPct = splanPct(b.remaining, b.total);
    if (b.expiresAt && b.expiresAt <= now) return 'mute';
    if (b.remaining <= 0) return 'bad';
    // the daily reset is a restore, not a loss: no "expiring" warning on it —
    // nor on a bucket whose period the source could not tell
    if (b.period !== 'daily' && splanPeriodKnown() && b.expiresAt && b.expiresAt - now <= SPLAN_EXPIRE_SOON_MS) return 'warn';
    return remPct <= SPLAN_LOW_PCT ? 'warn' : 'ok';
  }
  function splanMd(ts) {
    if (!ts || !isFinite(ts)) return '';
    var dt = new Date(ts);
    if (isNaN(dt.getTime())) return '';
    var md = pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
    return dt.getFullYear() === new Date().getFullYear() ? md : dt.getFullYear() + '-' + md;
  }
  /* the moment a bucket's figures stop describing it: an expiry for a grant,
   * a restore for a daily bucket — and merely "due" when the source could not
   * tell which */
  function splanExpiryPrefix(b) {
    if (!splanPeriodKnown()) return 'spDuePrefix';
    return b.period === 'daily' ? 'spRestoresPrefix' : 'spExpiresPrefix';
  }
  function splanBucketTitle(b, now) {
    var parts = [];
    if (b.models.length) parts.push(b.models.join(', '));
    parts.push(uiTF('spTotals', { total: fmt(b.total), used: fmt(b.used), left: fmt(b.remaining) }));
    if (b.expiresAt) parts.push(uiT(splanExpiryPrefix(b)) + fmtExpire(b.expiresAt));
    return parts.join(' · ');
  }

  function splanSummarize(now) {
    now = now || Date.now();
    var d = startPlanData;
    var sum = {
      present: Boolean(d),
      unreadable: !d || d.unreadable,
      /* blank = nothing to draw: never read, unreadable, or read too long ago
       * to describe the current period (note names the reason) */
      blank: !d || d.unreadable,
      state: d ? 'unreadable' : 'unread', tone: 'mute',
      badgeKey: d && d.unreadable ? 'spBadgeUnreadable' : 'spBadgeUnread', badgeCls: 'muted',
      note: d ? 'spNoteUnreadable' : 'spNoteAbsent',
      alert: null,
      all: [], ot: [], day: [], expiredLost: 0, staleDaily: 0,
      remTotal: 0, usedTotal: 0, grantTotal: 0,
      pRem: 0, pUsed: 0, pExpiry: null, remPct: 0, usedPct: 0,
      otRem: 0, dayRem: 0, otExpiry: null, dayExpiry: null,
      models: [],
      periodKnown: d ? d.periodKnown !== false : true,
      planTitle: d ? d.planTitle : '',
      planCount: d ? d.planCount : 1, at: d ? d.at : 0
    };
    if (sum.blank) return sum;
    var i, b, k;
    var modelKeys = [];
    for (i = 0; i < d.buckets.length; i++) {
      b = d.buckets[i];
      /* a daily bucket read on an earlier local day describes a day that is
       * over; it leaves the summary (the reading itself is kept) */
      if (b.period === 'daily' && !splanSameLocalDay(d.at, now)) { sum.staleDaily++; continue; }
      if (b.expiresAt && b.expiresAt <= now) { sum.expiredLost += b.remaining; continue; }
      sum.all.push(b);
      if (b.period === 'daily') sum.day.push(b); else sum.ot.push(b);
      sum.remTotal += b.remaining; sum.usedTotal += b.used; sum.grantTotal += b.total;
      for (k = 0; k < b.models.length; k++) {
        var mk = splanModelKey(b.models[k]);
        if (modelKeys.indexOf(mk) < 0) { modelKeys.push(mk); sum.models.push(b.models[k]); }
      }
    }
    /* the primary metric is the one-time grants; the daily group stands in
     * only when the account holds no grant at all */
    var prim = sum.ot.length ? sum.ot : sum.day;
    var pTot = 0;
    for (i = 0; i < prim.length; i++) {
      sum.pRem += prim[i].remaining; sum.pUsed += prim[i].used; pTot += prim[i].total;
      if (prim[i].expiresAt && (!sum.pExpiry || prim[i].expiresAt < sum.pExpiry)) sum.pExpiry = prim[i].expiresAt;
    }
    for (i = 0; i < sum.ot.length; i++) {
      sum.otRem += sum.ot[i].remaining;
      if (sum.ot[i].expiresAt && (!sum.otExpiry || sum.ot[i].expiresAt < sum.otExpiry)) sum.otExpiry = sum.ot[i].expiresAt;
    }
    for (i = 0; i < sum.day.length; i++) {
      sum.dayRem += sum.day[i].remaining;
      if (sum.day[i].expiresAt && (!sum.dayExpiry || sum.day[i].expiresAt < sum.dayExpiry)) sum.dayExpiry = sum.day[i].expiresAt;
    }
    sum.remPct = splanPct(sum.pRem, pTot);
    sum.usedPct = splanPct(sum.pUsed, pTot);

    /* does the current model still have a bucket to draw from? unknown scope
     * (no model list on any bucket) never raises this */
    var model = (ctxData && ctxData.model) ? splanModelKey(ctxData.model) : '';
    var scoped = sum.all.some(function (x) { return x.models.length > 0; });
    var serves = function (x) {
      return x.remaining > 0 && (x.models.length === 0 || x.models.some(function (m) { return splanModelKey(m) === model; }));
    };
    var alt = null;
    for (i = 0; i < sum.all.length; i++) {
      if (sum.all[i].remaining > 0 && sum.all[i].models.length && !serves(sum.all[i])) { alt = sum.all[i]; break; }
    }
    var modelState = Boolean(model && scoped && alt && !sum.all.some(serves));

    var st = 'ok', tone = 'ok', key = 'vialBadgeOk', cls = '';
    /* "expired · void" is a claim only a period-known reading can make: the
     * settings card prints one reset time for grants and daily buckets alike,
     * so a lapse there may be a restore — that reading is merely out of date */
    if (!sum.all.length && sum.periodKnown && sum.expiredLost) { st = 'expired'; tone = 'mute'; key = 'spBadgeExpired'; cls = 'muted'; }
    else if (!sum.all.length) { st = 'stale'; tone = 'mute'; key = 'spBadgeStale'; cls = 'muted'; }
    else if (sum.pRem <= 0) { st = 'exhaust'; tone = 'bad'; key = 'spBadgeExhaust'; cls = 'bad'; }
    else if (modelState) { st = 'model'; tone = 'bad'; key = 'spBadgeModel'; cls = 'bad'; }
    else if (sum.periodKnown && sum.otExpiry && sum.otExpiry - now <= SPLAN_EXPIRE_SOON_MS) { st = 'expiring'; tone = 'warn'; key = 'spBadgeExpiring'; cls = 'mid'; }
    else if (sum.remPct <= SPLAN_LOW_PCT) { st = 'low'; tone = 'warn'; key = 'spBadgeLow'; cls = 'mid'; }
    else if (sum.ot.length && sum.day.length && sum.dayRem <= 0) { st = 'daily'; key = 'spBadgeDaily'; cls = 'mid'; }
    else if (sum.remPct < SPLAN_MID_PCT) { st = 'mid'; key = 'vialBadgeMid'; cls = 'mid'; }
    sum.state = st; sum.tone = tone; sum.badgeKey = key; sum.badgeCls = cls;
    if (st === 'stale') { sum.blank = true; sum.note = 'spNoteStale'; }

    if (st === 'expired') sum.alert = { kind: 'expired', cls: 'mute', text: uiTF('spAlertExpired', { n: fmt(sum.expiredLost) }) };
    else if (st === 'exhaust') sum.alert = { kind: 'exhaust', cls: 'bad', text: uiT('spAlertExhaust') };
    else if (st === 'model') sum.alert = { kind: 'model', cls: 'bad', text: uiTF('spAlertModel', { model: splanModelName(ctxData.model), alt: alt.models.join(', '), n: fmt(alt.remaining) }) };
    else if (st === 'expiring') sum.alert = { kind: 'expiring', cls: 'warn', text: uiTF('spAlertExpiring', { dur: fmtDurHuman(sum.otExpiry - now), n: fmt(sum.otRem) }) };
    else if (st === 'low') sum.alert = { kind: 'low', cls: 'warn', text: uiTF('spAlertLow', { pct: sum.remPct, n: fmt(sum.pRem) }) };
    else if (st === 'daily') sum.alert = { kind: 'daily', cls: 'warn', text: uiT('spAlertDaily') };
    return sum;
  }

  /* ---- shared pieces ------------------------------------------------------- */
  function splanGroupsHtml(sum, rowFn, grpCls, hdCls, now) {
    var html = '';
    var rows = function (list) { return list.map(function (b) { return rowFn(b, now); }).join(''); };
    if (sum.ot.length) {
      /* a period-unknown reading is one neutral group: the card's reset time
       * reads the same for a grant and a daily bucket, so neither is claimed */
      var unknown = !sum.periodKnown;
      html += '<div class="' + grpCls + '"><div class="' + hdCls + '"><span>' + wbEsc(uiT(unknown ? 'spGrpQuota' : 'spGrpOt')) + '</span><span>' +
        wbEsc(uiT(unknown ? 'spDuePrefix' : 'spExpiresPrefix') + fmtExpireShort(sum.otExpiry, now)) + '</span></div>' +
        rows(sum.ot) + '</div>';
    }
    if (sum.day.length) {
      html += '<div class="' + grpCls + '"><div class="' + hdCls + '"><span>' + wbEsc(uiT('spGrpDay')) + '</span><span>' +
        wbEsc(sum.dayExpiry ? uiT('spRestoresPrefix') + fmtExpireShort(sum.dayExpiry, now) : uiT('spRestoresDaily')) + '</span></div>' +
        rows(sum.day) + '</div>';
    }
    return html;
  }

  /* ---- HUD (variant C) ----------------------------------------------------- */
  function splanHudBucketRow(b, now) {
    var isRem = quotaMode === 'remaining';
    var dispPct = isRem ? splanPct(b.remaining, b.total) : splanPct(b.used, b.total);
    return '<div class="zp-sp-bkt" data-zp-sp-bkt="1" title="' + wbEsc(splanBucketTitle(b, now)) + '">' +
      '<div class="zp-sp-bl1"><span class="zp-sp-bname">' + wbEsc(b.name) + '</span>' +
      '<span class="zp-sp-bval">' + dispPct + '% · ' + wbEsc(fmt(isRem ? b.remaining : b.used) + '/' + fmt(b.total)) + '</span></div>' +
      '<div class="zp-bar"><div class="zp-fill ' + splanTone(b, now) + '" style="width:' + dispPct + '%"></div></div>' +
      '</div>';
  }

  function splanHudRowHtmlInner(now) {
    var sum = splanSummarize(now);
    splanEnsureStyle();
    var isRem = quotaMode === 'remaining';
    var title = uiT('planNameStart') + (sum.planTitle ? ' · ' + sum.planTitle : '') + ' · ' + uiT('spFree') + ' · ' + (isRem ? uiT('quotaRowRemTitle') : uiT('quotaRowUsedTitle'));
    if (sum.at) title += ' · ' + uiTF('spReadAgo', { ago: fmtAgoHuman(now - sum.at) });
    var open = '<div class="zp-row zp-sp" data-zp-sp="1" data-zp-quota-mode="' + quotaMode + '" data-zp-sp-state="' + sum.state + '" title="' + wbEsc(title) + '">';
    var head = '<span>' + wbEsc(uiT('planNameStart')) + ' <i class="zp-sp-tag ' + sum.tone + '">' + wbEsc(uiT('spFree')) + '</i>';
    var val = function (cls, text) { return '<span class="zp-val zp-sp-val ' + cls + '">' + wbEsc(text) + '</span>'; };
    if (sum.blank) {
      return open + '<div class="zp-lab">' + head + '</span>' + val('mute', '—') + '</div>' +
        '<div class="zp-sub">' + wbEsc(uiT(sum.note)) + '</div></div>';
    }
    var tog = sum.all.length
      ? '<button type="button" class="zp-sp-tog" data-zp-sp-tog="1" title="' + wbEsc(uiT('spToggleTip')) + '">' +
        wbEsc(splanDrawerOpen ? uiT('spCollapse') : uiTF('spToggle', { n: sum.all.length })) + '</button>'
      : '';
    var valText;
    if (sum.state === 'expired') valText = uiT('spExpiredShort');
    else if (isRem) valText = fmt(sum.pRem) + (sum.pExpiry ? ' · ' + splanMd(sum.pExpiry) : '');
    else valText = uiT('spUsedPrefix') + fmt(sum.pUsed);
    /* group totals: whenever both groups exist (the split matters), or in used
     * mode where the head line carries no remaining figure */
    var subParts = [];
    if ((sum.ot.length && sum.day.length) || !isRem) {
      if (!sum.periodKnown) subParts.push(uiT('spQuotaShort') + fmt(sum.remTotal));
      else {
        if (sum.ot.length) subParts.push(uiT('spOtShort') + fmt(sum.otRem));
        if (sum.day.length) subParts.push(uiT('spDayShort') + fmt(sum.dayRem));
      }
    }
    if (sum.models.length) {
      subParts.push(sum.models.slice(0, 3).join(', ') + (sum.models.length > 3 ? ' +' + (sum.models.length - 3) : ''));
    }
    if (sum.at && now - sum.at > SPLAN_READ_AGE_MS) subParts.push(uiTF('spReadAgo', { ago: fmtAgoHuman(now - sum.at) }));
    var sub = subParts.length ? '<div class="zp-sub">' + wbEsc(subParts.join(' · ')) + '</div>' : '';
    var bar = sum.state === 'expired' ? ''
      : '<div class="zp-bar"><div class="zp-fill ' + sum.tone + '" style="width:' + (isRem ? sum.remPct : sum.usedPct) + '%"></div></div>';
    var alert = sum.alert
      ? '<div class="zp-sp-alert ' + sum.alert.cls + '" data-zp-sp-alert="' + sum.alert.kind + '">' + wbEsc(sum.alert.text) + '</div>'
      : '';
    var drawer = (splanDrawerOpen && sum.all.length)
      ? '<div class="zp-sp-drawer" data-zp-sp-drawer="1">' +
        splanGroupsHtml(sum, splanHudBucketRow, 'zp-sp-grp', 'zp-sp-ghd', now) + '</div>'
      : '';
    return open + '<div class="zp-lab">' + head + tog + '</span>' + val(sum.tone, valText) + '</div>' +
      bar + sub + alert + drawer + '</div>';
  }
  /* never throws: renderBody also runs outside zpStep (setQuotaMode, API) */
  function splanHudRowHtml(now) {
    try { return splanHudRowHtmlInner(now || Date.now()); } catch (e) { return ''; }
  }
  function splanHudWire() {
    var body = document.getElementById('zp-body');
    if (!body || body.dataset.splanWired === '1') return;
    body.dataset.splanWired = '1';
    zpAddListener(body, 'click', function (e) {
      if (zpStale()) return;
      var tog = e.target && e.target.closest ? e.target.closest('[data-zp-sp-tog]') : null;
      if (!tog) return;
      splanDrawerOpen = !splanDrawerOpen;
      e.stopPropagation();
      if (__zpApi && __zpApi.data) renderBody(__zpApi.data);
    });
  }

  /* ---- vial popover (variant B) -------------------------------------------- */
  function splanVialBucketRow(b, now) {
    var isRem = quotaMode === 'remaining';
    var dispPct = isRem ? splanPct(b.remaining, b.total) : splanPct(b.used, b.total);
    var fcParts = [];
    if (b.models.length) fcParts.push(b.models.join(', '));
    fcParts.push(uiTF('spTotals', { total: fmt(b.total), used: fmt(b.used), left: fmt(b.remaining) }));
    if (b.expiresAt) {
      /* the card's reset time is "due" for a grant and a daily bucket alike */
      fcParts.push(!splanPeriodKnown()
        ? uiT('spDuePrefix') + fmtExpireShort(b.expiresAt, now)
        : b.period === 'daily'
          ? uiT('spRestoresPrefix') + fmtExpireShort(b.expiresAt, now)
          : uiTF('spExpiresIn', { dur: fmtDurHuman(b.expiresAt - now) }));
    }
    return '<div class="zp-vc-qrow zp-sp-vrow" data-zp-sp-bkt="1" title="' + wbEsc(splanBucketTitle(b, now)) + '">' +
      '<span class="zp-vc-qlab">' + wbEsc(b.name) + '</span>' +
      '<div class="zp-vc-qbar"><div class="zp-vc-qfill ' + splanTone(b, now) + '" style="width:' + dispPct + '%"></div></div>' +
      '<span class="zp-vc-qval">' + dispPct + '% <span class="treset">· ' +
      wbEsc(fmt(isRem ? b.remaining : b.used) + '/' + fmt(b.total)) + '</span></span>' +
      '<div class="zp-vc-qfc">' + wbEsc(fcParts.join(' · ')) + '</div>' +
      '</div>';
  }

  function splanVialRenderInner(c, now) {
    var sum = splanSummarize(now);
    splanEnsureStyle();
    var body = '';
    if (sum.blank) {
      body = '<div class="zp-sp-note" data-zp-sp-note="' + (sum.state === 'unread' ? 'absent' : sum.state) + '">' +
        wbEsc(uiT(sum.note)) + '</div>';
    } else {
      // a loss (exhausted / expired / model) gets the note; the softer alerts
      // stay on the HUD and in the badge wording
      var loss = sum.alert && sum.alert.cls !== 'warn';
      body = (loss ? '<div class="zp-sp-note ' + sum.alert.cls + '" data-zp-sp-note="' + sum.alert.kind + '">' +
        wbEsc(sum.alert.text) + '</div>' : '') +
        '<div class="zp-sp-vwrap">' + splanGroupsHtml(sum, splanVialBucketRow, 'zp-sp-vgrp', 'zp-sp-vhd', now) + '</div>';
    }
    return {
      html: '<div class="zp-sp-vial" data-zp-sp-vial="1">' + body + '</div>',
      count: sum.blank ? 0 : sum.all.length,
      badge: uiT(sum.badgeKey), badgeCls: sum.badgeCls
    };
  }
  /* null off the start-plan tier (the caller keeps the monitor rows); never throws */
  function splanVialRender(c) {
    if (!c || c.planKind !== 'start-plan') return null;
    try { return splanVialRenderInner(c, Date.now()); } catch (e) { return null; }
  }

  /* ---- settings-page reader -------------------------------------------------
   * The maintainer-picked source: while ZCode's Settings is open, read the
   * model provider's Start Plan card straight out of the host DOM — no request
   * of PRISM's own, nothing kept beyond the page's memory. The settings tick
   * (19b) calls splanReadTick() once a second.
   *
   * Card shape, from the host's own components (drr / Dnr / Jnr / Ynr): per
   * plan one card — h3 = plan name, a status row carrying "过期时间 {date}",
   * a divider, then the balance block: h4 "今日余额" (+ "到期 {date}") and one
   * block per limit whose children are, in order: label · [percent + reset
   * label] · bar · "remaining / total". Positioned children, not class names:
   * a restyle leaves the reader working; a restructure turns the reading
   * unreadable instead of wrong.
   *
   * What the card does not carry stays unknown rather than guessed:
   *   • period — the reset label is the bucket's own expires_at for one-time
   *     and daily buckets alike, so the reading is period-unknown;
   *   • model scope — the label is the bucket's show_name, which says nothing
   *     about models, so no bucket ever claims a scope.
   * Every figure is checked against a second rendering of the same ratio (the
   * bar width) before it is believed. */
  var SPLAN_BALANCE_TITLES = ['今日余额', "today's balance", '本日の残高', 'баланс на сегодня', '오늘 잔액',
    'saldo de hoy', 'saldo de hoje', 'saldo hari ini', 'आज का बैलेंस', 'bugünkü bakiye'];
  /* locales whose month names the reader can look for: the host's languages
   * (plus the page's own), tried after what the document reports */
  var SPLAN_LOCALES = ['zh-CN', 'zh-TW', 'en-US', 'en-GB', 'ja-JP', 'ko-KR', 'ru-RU', 'es-ES', 'pt-BR', 'pt-PT',
    'id-ID', 'hi-IN', 'tr-TR', 'de-DE', 'fr-FR'];

  /* digits as Intl prints them for these locales (Latin plus the Arabic-Indic
   * sets), so a grouped integer reduces to its digits */
  function splanDigits(str) {
    return String(str == null ? '' : str)
      .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x660); })
      .replace(/[\u06f0-\u06f9]/g, function (c) { return String(c.charCodeAt(0) - 0x6f0); });
  }
  function splanParseInt(str) {
    var s = splanDigits(str).replace(/\D/g, '');
    return s.length > 0 && s.length <= 15 ? Number(s) : null;
  }

  /* The card prints dates through Intl in the host locale, and that differs
   * per language in month name, in day order and even in the time separator
   * ("Dec 24, 09:05" · "24 Dec, 09:05" · "24 дек., 09:05" · "24 Des, 09.05").
   * Rather than a pattern per language, the reader asks the same engine what
   * each month is called and looks for that in the text: day and time are
   * digits everywhere. Built once, on the first card ever read. */
  var splanLexicon = null;
  function splanMonthLexicon() {
    if (splanLexicon) return splanLexicon;
    var tags = [];
    var push = function (t) { t = splanNorm(t).toLowerCase(); if (t && tags.indexOf(t) < 0) tags.push(t); };
    try {
      if (document.documentElement && document.documentElement.lang) push(document.documentElement.lang);
      if (navigator.languages && navigator.languages.length) {
        for (var n = 0; n < navigator.languages.length; n++) push(navigator.languages[n]);
      }
      if (navigator.language) push(navigator.language);
    } catch (e) {}
    for (var i = 0; i < SPLAN_LOCALES.length; i++) push(SPLAN_LOCALES[i]);
    var lex = [];
    for (i = 0; i < tags.length; i++) {
      var names = [];
      try {
        var one = new Intl.DateTimeFormat(tags[i], { month: 'short' });
        for (var m = 0; m < 12; m++) names.push(splanDigits(splanNorm(one.format(new Date(2026, m, 10)))));
      } catch (e2) { continue; } // not a tag this engine takes
      lex.push(names);
    }
    splanLexicon = lex;
    return lex;
  }

  /* "{date}[ HH:mm]" as the card prints it → {ts, hasTime}; null for text
   * that is not a date this engine can name — no date beats a wrong one */
  function splanParseDateText(str) {
    var s = splanDigits(splanNorm(str));
    var tm = /(\d{1,2})[:.](\d{2})/.exec(s);
    var hasTime = Boolean(tm);
    var hh = hasTime ? Number(tm[1]) : 0, mi = hasTime ? Number(tm[2]) : 0;
    if (hh === 24) hh = 0; // hour12:false prints midnight as 24:00 on some ICU builds
    var rest = hasTime ? s.replace(tm[0], ' ') : s;
    var ym = /(^|\D)(\d{4})(?!\d)/.exec(rest);
    // the host prints a year only when it differs from the current one
    var year = ym ? Number(ym[2]) : new Date().getFullYear();
    if (ym) rest = rest.replace(ym[2], ' ');
    var lex = splanMonthLexicon(), month = 0, hit = -1, hitLen = 0, i, m, nm, at;
    for (i = 0; i < lex.length && !month; i++) {
      for (m = 0; m < 12 && !month; m++) {
        nm = lex[i][m];
        if (!nm || /^\d+$/.test(nm)) continue; // a bare number is no name
        at = rest.indexOf(nm);
        while (at > 0 && /\d/.test(rest.charAt(at - 1))) at = rest.indexOf(nm, at + 1); // "1月" inside "11月"
        if (at >= 0) { month = m + 1; hit = at; hitLen = nm.length; }
      }
    }
    var dm = month ? /(^|\D)(\d{1,2})(?!\d)/.exec(rest.slice(0, hit) + ' ' + rest.slice(hit + hitLen)) : null;
    if (!dm) return null;
    var day = Number(dm[2]);
    var dt = new Date(year, month - 1, day, hh, mi, 0, 0);
    if (isNaN(dt.getTime()) || dt.getMonth() !== month - 1 || dt.getDate() !== day || hh > 23 || mi > 59) return null;
    return { ts: dt.getTime(), hasTime: hasTime };
  }
  /* a bare "HH:mm" reset label is a time today (the host prints it so only
   * for a reset that falls on the current day) */
  function splanTodayAt(hh, mi) {
    var d = new Date();
    d.setHours(hh, mi, 0, 0);
    return d.getTime();
  }

  /* one limit block (Ynr). The figures and the bar are two renderings of one
   * ratio; a block whose two disagree is not read at all. */
  function splanReadBlock(el) {
    var c = el.children;
    if (c.length < 4) return null;
    var figs = splanDigits(splanNorm(c[3].textContent)).split('/');
    if (figs.length !== 2) return null;
    var rem = splanParseInt(figs[0]), tot = splanParseInt(figs[1]);
    if (rem == null || tot == null || !(tot > 0) || rem > tot) return null;
    var fill = c[2].firstElementChild;
    var width = fill && fill.style ? parseFloat(fill.style.width) : NaN;
    // Intl rounds both figures to integers, so a tiny grant may drift
    if (!isFinite(width) || Math.abs(width - rem / tot * 100) > Math.max(1, 200 / tot)) return null;
    var row = c[1].children;
    var reset = { kind: 'none', ts: null, hasTime: false };
    if (row.length > 1) {
      var t = splanDigits(splanNorm(row[1].textContent));
      var tm = /^(\d{1,2})[:.](\d{2})$/.exec(t);
      var pd = tm ? null : splanParseDateText(t);
      if (tm) reset = { kind: 'time', ts: splanTodayAt(Number(tm[1]), Number(tm[2])), hasTime: true };
      else if (pd) reset = { kind: 'date', ts: pd.ts, hasTime: pd.hasTime };
      else reset = { kind: 'unreadable', ts: null, hasTime: false };
    }
    return { name: splanNorm(c[0].textContent).slice(0, 60) || '—', total: tot, used: tot - rem, remaining: rem, reset: reset };
  }

  /* the balance block under an h4 "今日余额" (Jnr): a header row — title cell
   * (h4, plus a spinner while fetching) and the right-hand "到期 {date}" —
   * then one row of limit blocks. null when the node is not that block. */
  function splanReadCard(h4) {
    var cell = h4.parentElement, headRow = cell ? cell.parentElement : null, root = headRow ? headRow.parentElement : null;
    if (!root || !headRow || headRow === root) return null;
    var blocks = [], i, k, b;
    for (i = 0; i < root.children.length && blocks.length < SPLAN_MAX_BUCKETS; i++) {
      var rowEl = root.children[i];
      if (rowEl === headRow) continue;
      b = splanReadBlock(rowEl);
      if (b) { blocks.push(b); continue; }
      for (k = 0; k < rowEl.children.length && blocks.length < SPLAN_MAX_BUCKETS; k++) {
        b = splanReadBlock(rowEl.children[k]);
        if (b) blocks.push(b);
      }
    }
    /* the plan card around the block: h3 plan name · status row · divider ·
     * block — the nearest ancestor holding exactly one balance heading */
    var card = root.parentElement;
    for (i = 0; i < 3 && card && !(card.querySelector('h3') && card.querySelectorAll('h4').length <= 1); i++) card = card.parentElement;
    var due = null;
    if (headRow.children.length > 1) due = splanParseDateText(headRow.children[headRow.children.length - 1].textContent);
    if (!due && card) {
      // no "到期" label: the status row's last bare date is the expiry (a
      // "待生效 {date}" span, when present, comes before it)
      var spans = card.querySelectorAll('span');
      for (k = spans.length - 1; k >= 0 && !due; k--) {
        if (spans[k].children.length || root.contains(spans[k])) continue;
        due = splanParseDateText(spans[k].textContent);
      }
    }
    for (i = 0; i < blocks.length; i++) {
      var r = blocks[i].reset, exp = null;
      if (r.kind === 'none') exp = due ? due.ts : null;                       // no time of its own: the plan's
      else if (r.kind === 'time' || r.hasTime) exp = r.ts;                      // its own instant
      else if (r.kind === 'date') exp = due && splanSameLocalDay(r.ts, due.ts) ? due.ts : r.ts; // a bare date on the plan's last day takes the plan's time
      // 'unreadable' stays null: a time the reader cannot name is not guessed
      blocks[i] = { name: blocks[i].name, total: blocks[i].total, used: blocks[i].used, remaining: blocks[i].remaining, expiresAt: exp };
    }
    var h3 = card ? card.querySelector('h3') : null;
    return {
      title: h3 ? splanNorm(h3.textContent).slice(0, 60) : '',
      loading: !blocks.length && Boolean(headRow.querySelector('svg')),
      blocks: blocks
    };
  }

  /* ---- the store ------------------------------------------------------------
   * The last reading outlives the page in localStorage (key disclosed in
   * SECURITY.md and both READMEs): a restart must not drop the HUD back to
   * 未读取 before Settings is opened again. Only a readable reading is kept —
   * an unreadable or cleared one removes the key, because after a restart
   * "unreadable" would be a claim about a read that is not happening. What
   * comes back is untrusted input: it is normalized again on the way in, and
   * anything that is not a v1 reading is discarded together with the key.
   * Account figures only (bucket names, remaining/total, expiry, read time) —
   * never a credential, and never part of the settings export, which walks the
   * SP_PREFS table and not the key prefix. */
  function splanStoreDrop() {
    try { localStorage.removeItem(LS_START_PLAN_KEY); } catch (e) {}
    splanSavedAt = 0;
  }
  function splanRestore() {
    try {
      var raw = localStorage.getItem(LS_START_PLAN_KEY);
      if (!raw) return null;
      var env = null;
      if (raw.length <= SPLAN_STORE_MAX) {
        try { env = JSON.parse(raw); } catch (e2) { env = null; } // not JSON: dropped with the key, like a wrong envelope
      }
      var d = env && env.v === 1 && env.d && typeof env.d === 'object' ? splanNormalize(env.d) : null;
      if (!d || d.unreadable) { splanStoreDrop(); return null; }
      splanSavedAt = splanNum(env.at) || d.at;
      return d;
    } catch (e) { return null; } // storage blocked: start as never read
  }
  function splanPersist(d, now) {
    try {
      if (!d || d.unreadable || !d.buckets.length) { splanStoreDrop(); return; }
      localStorage.setItem(LS_START_PLAN_KEY, JSON.stringify({ v: 1, at: now, d: d }));
      splanSavedAt = now;
    } catch (e) {} // storage blocked or over quota: the in-memory reading still renders
  }

  /* the reader's write side. An unchanged reading only moves its read time:
   * the tick runs every second, and a repaint per tick would be churn */
  function splanSig(d) {
    return JSON.stringify([d.unreadable, d.periodKnown, d.planCount, d.planTitle, d.buckets]);
  }
  function splanApply(d) {
    startPlanData = d;
    splanPersist(d, d ? d.at : Date.now());
    if (__zpApi && __zpApi.data) renderBody(__zpApi.data);
    vialRefreshOpenPop();
  }
  function splanCommit(reading) {
    var d = splanNormalize(reading);
    if (!d) return false;
    var prev = startPlanData;
    if (prev && splanSig(prev) === splanSig(d)) {
      prev.at = d.at;
      if (d.at - splanSavedAt >= SPLAN_SAVE_EVERY_MS) splanPersist(prev, d.at);
      return false;
    }
    splanApply(d);
    return true;
  }
  /* one pass over the Settings page → {card: absent|loading|found, committed,
   * blocks}. Never throws: it runs on the settings tick, outside zpStep.
   *   • absent — Settings closed, or open on a section without the card: the
   *     last reading stands;
   *   • loading — the card is fetching: a blank must not overwrite a reading;
   *   • found with no readable block — committed as unreadable (a blank is not
   *     a zero), so the HUD says so instead of showing a figure. */
  function splanReadTick() {
    var out = { card: 'absent', committed: false, blocks: 0 };
    try {
      var pg = document.querySelector('[data-testid="settings-page"]');
      if (!pg) return out;
      var h4s = pg.querySelectorAll('h4'), cards = [], loading = false, i;
      for (i = 0; i < h4s.length; i++) {
        var title = splanNorm(h4s[i].textContent).toLowerCase().replace(/[\u2018\u2019]/g, "'");
        if (SPLAN_BALANCE_TITLES.indexOf(title) < 0) continue;
        var card = splanReadCard(h4s[i]);
        if (!card) continue;
        if (card.loading) loading = true; else cards.push(card);
      }
      if (!cards.length) { out.card = loading ? 'loading' : 'absent'; return out; }
      out.card = 'found';
      var reading = { at: Date.now(), source: 'settings-page', periodKnown: false, planCount: cards.length + (loading ? 1 : 0), planTitle: '', buckets: [] };
      for (i = 0; i < cards.length; i++) {
        if (!reading.planTitle) reading.planTitle = cards[i].title;
        for (var k = 0; k < cards[i].blocks.length && reading.buckets.length < SPLAN_MAX_BUCKETS; k++) reading.buckets.push(cards[i].blocks[k]);
      }
      out.blocks = reading.buckets.length;
      out.committed = splanCommit(reading);
      return out;
    } catch (e) { out.error = String((e && e.message) || e).slice(0, 120); return out; }
  }
