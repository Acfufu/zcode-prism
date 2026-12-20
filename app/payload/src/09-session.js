  /* ---- session following (v0.11) ---------------------------------------
   * The host's main pane carries data-session-id (probe-verified 2026-12-02:
   * exactly one live node, wraps composer+timeline, flips on switch; the URL
   * never carries the id). Read it, expose getSessionId() for the daemon's
   * 3s probe (fallback channel), and watch switches to pull the fresh
   * snapshot straight from the omni gateway's GET /session (fast path; the
   * daemon's per-target push covers omni-off). Incoming ctx/speed whose
   * sessionId mismatches the focused one are dropped — a push computed for
   * the previous session mid-switch must never repaint the vial. */
  var zpSessionId = null;
  var zpSessionTimer = 0;
  var zpSessionModelDirty = false; // draft model/provider attr changed → re-enrich
  var SESS_ID_RE = /^sess_[A-Za-z0-9-]{6,80}$/;
  function zpReadSessionId() {
    var el = document.querySelector('[data-session-id]');
    var sid = el ? el.getAttribute('data-session-id') : null;
    if (sid === 'draft') return 'draft';
    return sid && SESS_ID_RE.test(sid) ? sid : null;
  }
  /* stale-ctx guard: apply remote ctx/speed only when it belongs to the
   * focused session (or either side is unknown — fixtures, home screen) */
  function zpSessionFresh(obj) {
    var sid = zpReadSessionId();
    if (!sid || !obj || typeof obj.sessionId !== 'string') return true;
    return obj.sessionId === sid;
  }

  /* ---- draft provider following (v0.21.x) --------------------------------
   * An unsent draft has no model_usage rows, so the daemon ctx carries no
   * provider metadata and the popover used to fall back to the Coding Plan
   * panel ("暂无数据") even when the composer had a third-party model
   * selected. The host exposes the live selection twice:
   *   • chat-model-select-trigger[data-model-current-value] =
   *       custom:<encodeURIComponent(providerId)>[:<encodeURIComponent(modelId)>]
   *     (host 4.1.2 builds every supplier value through this format; the
   *      legacy unencoded `builtin:<id>:<model>` shape is handled too)
   *   • [data-session-id="draft"] data-initial-draft-provider / -model
   *     (written by the pane only while its sessionId is null, i.e. draft)
   * Projecting that selection onto the draft ctx makes every consumer
   * (vialIsNonPlan / provider tab / model row / bg quota trigger) behave
   * exactly as it will after the first completed turn. Classification mirrors
   * data.mjs classifyProvider; name/protocol/capacity come from the daemon's
   * providerCatalog payload when present (otherwise the stripped id is the
   * label, matching resolveProviderInfo's fail-open behavior). */
  var ZP_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function zpDecodeUri(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }
  function zpModelSelection() {
    var trig = document.querySelector('[data-testid="v4-composer"] [data-testid="chat-model-select-trigger"]') ||
      document.querySelector('[data-testid="chat-model-select-trigger"]');
    var raw = trig ? trig.getAttribute('data-model-current-value') : null;
    var pid = null, mid = null;
    if (raw && raw.indexOf('custom:') === 0) {
      var rest = raw.slice(7);
      var parts = rest.split(':');
      if (parts.length >= 3 && parts[0] === 'builtin') {
        // legacy unencoded builtin id — host's own parser keeps the same case
        pid = parts[0] + ':' + parts[1];
        mid = parts.slice(2).join(':');
      } else {
        pid = parts[0];
        mid = parts.slice(1).join(':');
      }
      pid = pid ? zpDecodeUri(pid) : null;
      mid = mid ? zpDecodeUri(mid) : null;
    }
    if (!pid) {
      var pane = document.querySelector('[data-session-id="draft"]');
      if (pane) {
        var p = pane.getAttribute('data-initial-draft-provider');
        var m = pane.getAttribute('data-initial-draft-model');
        if (p) pid = p;
        if (!mid && m) mid = m;
      }
    }
    return (pid || mid) ? { providerId: pid || null, modelId: mid || null } : null;
  }
  function zpProviderKind(pid) {
    if (!pid) return null;
    if (/^(?:account|builtin):(?:bigmodel|zai)-.*plan\b/i.test(pid) || /^offpeak-idle-plan$/i.test(pid)) return 'plan';
    if (/^(?:account|builtin):(?:bigmodel|zai)$/i.test(pid)) return 'apikey';
    return 'third';
  }
  // mirror data.mjs planKindOf: the tier is read off the provider id (the host
  // labels the start-plan entry "BigModel- Coding Plan" in v2 config as well)
  function zpPlanKindOf(pid) {
    if (!pid) return null;
    var raw = String(pid).trim();
    if (/^offpeak-idle-plan$/i.test(raw)) return 'offpeak-idle-plan';
    var m = /^(?:account|builtin):(?:bigmodel|zai)-(start-plan|individual-coding-plan|team-coding-plan|offpeak-idle-plan)\b/i.exec(raw);
    return m ? m[1].toLowerCase() : null;
  }
  function zpProviderCatalogEntry(pid) {
    var d = (__zpApi && __zpApi.data) ? __zpApi.data : null;
    var cat = d && d.providerCatalog;
    if (!cat || !pid) return null;
    if (cat[pid]) return cat[pid];
    // mirror data.mjs catalogEntryFor: account:*plan ids alias the family's
    // builtin entries, picked by tier (start-plan reads its own entry)
    if (!/^account:(?:bigmodel|zai)-.*plan\b/i.test(pid)) return null;
    var isZai = /^account:zai-/i.test(pid);
    var cp = isZai ? 'builtin:zai-coding-plan' : 'builtin:bigmodel-coding-plan';
    var sp = isZai ? 'builtin:zai-start-plan' : 'builtin:bigmodel-start-plan';
    return zpPlanKindOf(pid) === 'start-plan' ? (cat[sp] || cat[cp] || null) : (cat[cp] || cat[sp] || null);
  }
  function zpProviderInfo(pid, mid) {
    var kind = zpProviderKind(pid);
    var planKind = kind === 'plan' ? zpPlanKindOf(pid) : null;
    var entry = zpProviderCatalogEntry(pid);
    var name = entry && entry.name ? String(entry.name) : null;
    if (kind === 'plan') name = planKind === 'start-plan' ? 'Start Plan' : planKind === 'team-coding-plan' ? 'Team Coding Plan' : 'Coding Plan';
    else if (kind === 'apikey') name = /^[^:]+:zai$/i.test(pid || '') ? 'Z.ai API' : 'BigModel API';
    else if (!name && pid) {
      var stripped = String(pid).replace(/^(?:account|builtin):/i, '');
      name = ZP_UUID_RE.test(stripped) ? 'custom' : stripped;
    }
    var cap = null;
    if (entry && entry.models && mid) {
      cap = entry.models[mid] || null;
      // mirror data.mjs modelsLower: config keys and host ids may differ in case
      if (!cap) {
        var want = String(mid).toLowerCase();
        for (var mk in entry.models) {
          if (mk.toLowerCase() === want) { cap = entry.models[mk]; break; }
        }
      }
    }
    var hasCap = Boolean(cap && cap.capacity > 0);
    return {
      kind: kind,
      planKind: planKind,
      name: name,
      protocol: entry && entry.protocol ? entry.protocol : null,
      capacity: hasCap ? cap.capacity : 0,
      capacitySource: hasCap ? (cap.source || 'config') : null,
    };
  }
  function zpDraftCapacityOn() {
    // independent switch (config.json draftCapacity, default on): gates only
    // the capacity write-back, so the empty vial's ticks can stay percent-based
    try {
      if (typeof spCfgGet === 'function') return spCfgGet('draftCapacity') !== 'off';
    } catch (e) {}
    return true;
  }
  function zpDraftCtxEnrich(ctx) {
    if (!ctx || ctx.sessionId !== 'draft') return ctx;
    var sel = zpModelSelection();
    var pid = sel ? sel.providerId : null;
    var mid = sel ? (sel.modelId || ctx.model) : null;
    var info = pid ? zpProviderInfo(pid, mid) : null;
    var capOn = zpDraftCapacityOn();
    var next = ctx;
    function put(k, v) {
      if (next[k] === v) return;
      if (next === ctx) next = Object.assign({}, ctx);
      next[k] = v;
    }
    put('providerId', pid);
    put('providerKind', info ? info.kind : null);
    put('planKind', info ? info.planKind : null);
    put('providerName', info ? info.name : null);
    put('protocol', info ? info.protocol : null);
    put('model', mid || null);
    put('capacity', info && capOn && info.capacity > 0 ? info.capacity : 0);
    put('capacitySource', info && capOn && info.capacity > 0 ? info.capacitySource : null);
    return next;
  }
  function zpDraftProviderSync() {
    if (zpStale() || !ctxData || ctxData.sessionId !== 'draft') return;
    var next = zpDraftCtxEnrich(ctxData);
    if (next === ctxData) return;
    ctxData = next;
    renderVial();
    vialRefreshOpenPop();
  }

  function zpSessionPull() {
    if (!zpSessionId) return;
    var seq = (zpSessionPull._seq = (zpSessionPull._seq || 0) + 1);
    if (zpSessionId === 'draft') {
      // unsent brand-new session (data-session-id="draft", verified live
      // 2026-12-02): no db.sqlite row exists yet — render the dormant empty
      // vial immediately without hitting the gateway (which stays sess_-only)
      ctxData = zpDraftCtxEnrich({
        sessionId: 'draft', model: null, input: 0, output: 0,
        cacheRead: 0, cacheWrite: 0, tokens: 0, capacity: 0, at: null,
        compacted: false, empty: true,
      });
      speedData = null;
      compactData = null; // draft session: no db rows yet, badge back to idle
      renderVial();
      var apiD = window.__zprism;
      if (apiD && apiD.data) {
        apiD.data = Object.assign({}, apiD.data, { speed: null });
        renderBody(apiD.data);
      } else renderBody({ speed: null });
      vialRefreshOpenPop();
      return;
    }
    var m = omniMeta;
    if (!m || !m.baseUrl || !m.token) return; // omni off → daemon fallback only
    var mySeq = seq;
    var askSid = zpSessionId;
    try {
      fetch(m.baseUrl + '/session?sessionId=' + encodeURIComponent(askSid), {
        headers: { 'X-ZPrism-Token': m.token },
        // don't let a wedged gateway hold the switch forever; the seq guard
        // below already makes a late arrival inert, this just frees it
        signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(3000) : undefined,
      }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j || !j.ok || zpStale() || mySeq !== zpSessionPull._seq) return;
        // the focused pane may have flipped again mid-flight (second switch,
        // home screen, remounted pane) — seq can't see that, so re-check the
        // live DOM: a snapshot for a session that is no longer focused must
        // never repaint
        if (zpReadSessionId() !== askSid) return;
        if (j.ctx) { ctxData = j.ctx; renderVial(); }
        speedData = j.speed || null;
        compactData = j.compact || null;
        if (omniMeta) {
          // mirror omniSetMeta's validation; a null/invalid root clears the
          // previous session's root instead of letting relative links
          // resolve against the wrong workspace until the next meta push
          if (typeof j.wsRoot === 'string' && omniIsAbsPath(j.wsRoot)) omniMeta.wsRoot = j.wsRoot;
          else delete omniMeta.wsRoot;
        }
        var api = window.__zprism;
        if (api && api.data) {
          // write back so __zprism.data agrees with the guarded module vars
          api.data = Object.assign({}, api.data, { speed: speedData, compact: compactData });
          renderBody(api.data);
        } else renderBody({ speed: speedData, compact: compactData });
        vialRefreshOpenPop();
      }).catch(function () {});
    } catch (e) {}
  }
  function zpOnSessionCheck() {
    if (zpStale()) return;
    var sid = zpReadSessionId();
    var modelDirty = zpSessionModelDirty;
    zpSessionModelDirty = false;
    if (sid === zpSessionId) {
      // same session: only a draft re-enriches on a live model switch
      if (modelDirty && sid === 'draft') zpDraftProviderSync();
      return;
    }
    zpSessionId = sid;
    // The subtitle task belongs to the stream that produced it: retire it on
    // the switch so no old-session chunk is ever posted or backfilled under the
    // new session's ids (and the gateway can attribute the cancel).
    if (typeof thRetireSession === 'function') thRetireSession();
    zpSessionPull(); // fast path; daemon per-target push is the fallback
    // the workbench outline re-scopes on the same signal: its own observer
    // watches childList only, so an attribute-only switch (rows swapped in
    // the same React commit as the flip, or an empty session with no rows to
    // mount) would otherwise leave the previous session's turns registered
    wbScheduleHarvest();
    if (typeof zpDraftCheckRestore === 'function') zpDraftCheckRestore();
    if (typeof zpWorkSync === 'function') zpWorkSync();
  }
  function zpOnSessionAttr(records) {
    if (zpStale()) return; // stale generation: its observer never disconnects, so just go inert
    if (records) {
      for (var i = 0; i < records.length; i++) {
        var an = records[i].attributeName;
        if (an === 'data-model-current-value' || an === 'data-initial-draft-provider' || an === 'data-initial-draft-model') {
          zpSessionModelDirty = true;
        }
      }
    }
    if (zpSessionTimer) return;
    zpSessionTimer = setTimeout(function () {
      zpSessionTimer = 0;
      zpOnSessionCheck();
    }, 120);
  }

