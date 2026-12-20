  /* ---- native settings page card (upstream-aligned) -------------------- */
  /* ZCode's own settings page ([data-testid="settings-page"], a full-page
   * route in this same renderer) hosts a nav + content layout that React
   * re-renders per section. Like the upstream suite, we parasite-mount one
   * branded card at the tail of the host "Appearance" section (nav testid
   * settings-section-nav-appearance, stable across locales) and re-mount
   * idempotently whenever React wipes it. The old HUD float settings panel
   * is retired: both HUD ⚙ and the vial popover gear jump here instead.
   *
   * Row definitions, presets and the export/import whitelist live in
   * 19c-settings-schema.js; this module keeps mounting, rendering, sync and
   * the tab/preset/config-footnote interactions. Controls follow the C
   * mixed layout (upstream §6): native <select> for long enums, segmented
   * pills for 3–4 short options, two-segment toggles for 2 options, a
   * slide switch for booleans and a stepper for the numeric row. Each
   * control container keeps its legacy #zp-sc-* id and carries the current
   * value in data-value, so readers never depend on the control type.
 * Tab choice, card fold state, scene presets, dependency dimming, the
 * dark-host light-theme hint, config export/import/reset and the about
 * section are all covered here. The P1 config bridge rides the same card:
 * the seven config.json rows write optimistic patches into
 * __zprism-cfg-outbox and this tick repaints their descriptions from
 * __zprism-cfg-ack receipts (saving → saved/failed). */

  var LS_SET_OPEN_KEY = '__zprism-settings-open'; // card fold state '0'|'1' (default open)
  var SET_TICK_MS = 1000; // placement poll; 700/900ms periods are forbidden by persist-orphan F1
  var setCardNavSel = '[data-testid="settings-section-nav-appearance"]';
  var setCardPageSel = '[data-testid="settings-page"]';
  var spDiagOpen = false;   // thought diagnostics sub-card fold state (default folded)
  var spDiagProbed = false; // auto-probe once on first expand per card mount

  function spMouseClick(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    var o = {
      bubbles: true, cancelable: true, button: 0,
      clientX: r.x + r.width / 2, clientY: r.y + r.height / 2,
      pointerId: 1, pointerType: 'mouse', isPrimary: true,
    };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.dispatchEvent(new MouseEvent('click', o));
    return true;
  }

  function spEnsureStyle() {
    var old = document.getElementById('zprism-settings-style');
    if (old) old.remove();
    var st = document.createElement('style');
    st.id = 'zprism-settings-style';
    st.textContent =
      '#zprism-settings-card{border:1px solid var(--color-border,#27272a);border-radius:12px;' +
      'background:var(--color-card,#18181b);color:var(--color-foreground,#e5e5e5);overflow:hidden;font-size:13px;line-height:1.5}' +
      '#zprism-settings-card .zp-sc-head{display:flex;align-items:center;gap:7px;padding:12px 16px;cursor:pointer;' +
      'user-select:none;-webkit-user-select:none;border-bottom:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-head:hover{background:var(--color-surface-hover,rgba(255,255,255,.06))}' +
      '#zprism-settings-card.zp-sc-folded .zp-sc-head{border-bottom-color:transparent}' +
      '#zprism-settings-card .zp-sc-gem{color:var(--color-brand,#2dd4bf);font-weight:700}' +
      '#zprism-settings-card .zp-sc-title{font-weight:600;letter-spacing:.02em}' +
      '#zprism-settings-card .zp-sc-ver{font:10px/1.4 ui-monospace,Menlo,monospace;color:var(--color-foreground-subtle,#a1a1aa);' +
      'padding:1px 7px;border:1px solid var(--color-border,#27272a);border-radius:999px}' +
      '#zprism-settings-card .zp-sc-sum{margin-left:auto;min-width:0;font-size:12px;color:var(--color-foreground-subtle,#a1a1aa);' +
      'white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '#zprism-settings-card .zp-sc-chev{margin-left:2px;width:14px;height:14px;position:relative;flex:none;transition:transform .18s ease}' +
      '#zprism-settings-card .zp-sc-chev::after{content:"";position:absolute;left:3px;top:4px;width:7px;height:7px;' +
      'border-right:1.7px solid var(--color-foreground-subtle,#a1a1aa);border-bottom:1.7px solid var(--color-foreground-subtle,#a1a1aa);' +
      'transform:rotate(45deg)}' +
      '#zprism-settings-card.zp-sc-folded .zp-sc-chev{transform:rotate(-90deg)}' +
      '#zprism-settings-card .zp-sc-body{display:block;padding-bottom:6px}' +
      '#zprism-settings-card.zp-sc-folded .zp-sc-body{display:none}' +
      '#zprism-settings-card .zp-sc-desc{padding:10px 16px 4px;color:var(--color-foreground-subtle,#a1a1aa);font-size:12px}' +
      '#zprism-settings-card .zp-sc-presets{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:8px 16px 4px}' +
      '#zprism-settings-card .zp-sc-plab{margin-right:2px;font-size:11px;font-weight:700;letter-spacing:.08em;' +
      'color:var(--color-foreground-subtle,#a1a1aa)}' +
      '#zprism-settings-card .zp-sc-pill{appearance:none;-webkit-appearance:none;font:inherit;font-size:12px;padding:4px 12px;' +
      'border-radius:999px;cursor:pointer;color:var(--color-foreground-subtle,#a1a1aa);background:transparent;' +
      'border:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-pill:hover{color:var(--color-foreground,#e5e5e5);border-color:var(--color-input-border-hover,#52525b)}' +
      '#zprism-settings-card .zp-sc-pill.zp-sc-on{color:var(--color-foreground,#e5e5e5);' +
      'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 52%,transparent);' +
      'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 15%,transparent)}' +
      '#zprism-settings-card .zp-sc-tabs{display:flex;flex-wrap:wrap;gap:4px;padding:8px 16px 14px}' +
      '#zprism-settings-card .zp-sc-tab{appearance:none;-webkit-appearance:none;border:none;background:transparent;cursor:pointer;' +
      'font:inherit;font-size:12px;font-weight:600;padding:4px 12px;border-radius:999px;' +
      'color:var(--color-foreground-subtle,#a1a1aa)}' +
      '#zprism-settings-card .zp-sc-tab:hover{color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-settings-card .zp-sc-tab[aria-selected="true"]{background:var(--color-surface-hover,rgba(255,255,255,.06));' +
      'color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-settings-card .zp-sc-group{margin:0 16px 12px;border:1px solid var(--color-border,#27272a);border-radius:10px;' +
      'overflow:hidden;background:color-mix(in srgb,var(--color-input,#1f1f23) 28%,transparent)}' +
      '#zprism-settings-card .zp-sc-group-t{padding:8px 12px;font-size:11px;font-weight:700;letter-spacing:.08em;' +
      'color:var(--color-foreground-subtle,#a1a1aa);border-bottom:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px;align-items:center;' +
      'padding:11px 14px}' +
      '#zprism-settings-card .zp-sc-row + .zp-sc-row{border-top:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-lab{font-weight:500}' +
      '#zprism-settings-card .zp-sc-dsc{margin-top:2px;color:var(--color-foreground-subtle,#a1a1aa);font-size:12px}' +
      '#zprism-settings-card .zp-sc-dsc.zp-sc-warn{color:var(--color-brand,#2dd4bf);font-weight:500}' +
      '#zprism-settings-card .zp-sc-dsc.zp-sc-err{color:var(--color-destructive,#ef4444);font-weight:500}' +
      '#zprism-settings-card .zp-sc-row.zp-sc-dim{opacity:.55}' +
      '#zprism-settings-card .zp-sc-selwrap{position:relative;width:192px;max-width:100%}' +
      '#zprism-settings-card .zp-sc-sel{appearance:none;-webkit-appearance:none;box-sizing:border-box;width:100%;height:32px;' +
      'padding:0 26px 0 10px;border-radius:8px;border:1px solid var(--color-input-border,#3f3f46);' +
      'background:var(--color-input,#1f1f23);color:var(--color-foreground,#e5e5e5);font:inherit;font-size:12px;cursor:pointer;outline:none}' +
      '#zprism-settings-card .zp-sc-sel:hover{border-color:var(--color-input-border-hover,#52525b)}' +
      '#zprism-settings-card .zp-sc-sel:focus-visible{border-color:var(--color-input-border-focused,var(--color-brand,#2dd4bf))}' +
      '#zprism-settings-card .zp-sc-selwrap::after{content:"";position:absolute;right:9px;top:50%;width:7px;height:7px;' +
      'pointer-events:none;border-right:1.6px solid var(--color-foreground-subtle,#a1a1aa);' +
      'border-bottom:1.6px solid var(--color-foreground-subtle,#a1a1aa);transform:translateY(-70%) rotate(45deg)}' +
      '#zprism-settings-card .zp-sc-seg{display:inline-flex;flex-wrap:wrap;gap:2px;max-width:100%;padding:2px;border-radius:999px;' +
      'border:1px solid var(--color-border,#27272a);background:color-mix(in srgb,var(--color-input,#1f1f23) 72%,transparent)}' +
      '#zprism-settings-card .zp-sc-seg button{appearance:none;-webkit-appearance:none;border:none;background:transparent;cursor:pointer;' +
      'font:inherit;font-size:12px;font-weight:500;padding:4px 11px;border-radius:999px;' +
      'color:var(--color-foreground-subtle,#a1a1aa);white-space:nowrap}' +
      '#zprism-settings-card .zp-sc-seg button:hover{color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-settings-card .zp-sc-seg button[aria-pressed="true"]{color:var(--color-foreground,#e5e5e5);' +
      'background:linear-gradient(180deg,color-mix(in srgb,var(--color-brand,#2dd4bf) 24%,transparent),' +
      'color-mix(in srgb,var(--color-brand,#2dd4bf) 13%,transparent));' +
      'box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent)}' +
      '#zprism-settings-card .zp-sc-dual{position:relative;display:inline-grid;grid-auto-flow:column;grid-auto-columns:1fr;' +
      'padding:2px;border-radius:999px;border:1px solid var(--color-border,#27272a);background:var(--color-input,#1f1f23)}' +
      '#zprism-settings-card .zp-sc-dual::before{content:"";position:absolute;top:2px;bottom:2px;left:2px;width:calc(50% - 2px);' +
      'border-radius:999px;background:var(--color-surface-hover,rgba(255,255,255,.06));transition:transform .16s ease}' +
      '#zprism-settings-card .zp-sc-dual[data-active="1"]::before{transform:translateX(100%)}' +
      '#zprism-settings-card .zp-sc-dual button{position:relative;appearance:none;-webkit-appearance:none;border:none;' +
      'background:transparent;cursor:pointer;font:inherit;font-size:12px;padding:4px 12px;border-radius:999px;' +
      'color:var(--color-foreground-subtle,#a1a1aa);white-space:nowrap}' +
      '#zprism-settings-card .zp-sc-dual button:hover{color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-settings-card .zp-sc-dual button[aria-pressed="true"]{color:var(--color-foreground,#e5e5e5);font-weight:600}' +
      '#zprism-settings-card .zp-sc-steps{display:flex;align-items:center;gap:6px}' +
      '#zprism-settings-card .zp-sc-step{appearance:none;-webkit-appearance:none;box-sizing:border-box;width:26px;height:26px;' +
      'border-radius:8px;border:1px solid var(--color-input-border,#3f3f46);background:var(--color-input,#1f1f23);' +
      'color:var(--color-foreground,#e5e5e5);cursor:pointer;text-align:center;font:13px/22px ui-monospace,Menlo,monospace;padding:0}' +
      '#zprism-settings-card .zp-sc-step:hover{border-color:var(--color-input-border-hover,#52525b)}' +
      '#zprism-settings-card .zp-sc-step:disabled{opacity:.4;cursor:default}' +
      '#zprism-settings-card .zp-sc-fmin{min-width:52px;text-align:center;font:12px/22px ui-monospace,Menlo,monospace;' +
      'font-variant-numeric:tabular-nums}' +
      '#zprism-settings-card .zp-sc-sw{appearance:none;-webkit-appearance:none;box-sizing:border-box;width:38px;height:22px;' +
      'border-radius:999px;background:var(--color-input,#1f1f23);border:1px solid var(--color-border,#27272a);' +
      'position:relative;cursor:pointer;margin:0;justify-self:end;transition:background .15s ease,border-color .15s ease}' +
      '#zprism-settings-card .zp-sc-sw::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;' +
      'border-radius:50%;background:var(--color-foreground-subtle,#a1a1aa);transition:transform .15s ease,background .15s ease}' +
      '#zprism-settings-card .zp-sc-sw:checked{background:color-mix(in srgb,var(--color-brand,#2dd4bf) 75%,transparent);' +
      'border-color:var(--color-brand,#2dd4bf)}' +
      '#zprism-settings-card .zp-sc-sw:checked::after{transform:translateX(16px);background:var(--color-background,#0a0a0a)}' +
      '#zprism-settings-card .zp-sc-cfg{padding:12px 14px;display:grid;gap:6px}' +
      '#zprism-settings-card .zp-sc-cfgbar{display:flex;flex-wrap:wrap;gap:8px;margin-top:2px}' +
      '#zprism-settings-card .zp-sc-pillbtn{appearance:none;-webkit-appearance:none;font:inherit;font-size:12px;padding:4px 12px;' +
      'border-radius:999px;cursor:pointer;color:var(--color-foreground,#e5e5e5);background:var(--color-input,#1f1f23);' +
      'border:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-pillbtn:hover{border-color:var(--color-input-border-hover,#52525b)}' +
      '#zprism-settings-card .zp-sc-diag-k{font-size:11px;color:var(--color-foreground-subtle,#a1a1aa);' +
      'margin-right:6px;white-space:nowrap}' +
      '#zprism-settings-card .zp-sc-cfgstatus{min-height:1em;font-size:12px;color:var(--color-brand,#2dd4bf)}' +
      '#zprism-settings-card .zp-sc-cfgstatus.zp-sc-cfg-bad{color:var(--color-destructive,#ef4444)}' +
      '#zprism-settings-card .zp-sc-io{box-sizing:border-box;width:100%;resize:vertical;font:11px/1.6 ui-monospace,Menlo,monospace;' +
      'color:var(--color-foreground,#e5e5e5);background:color-mix(in srgb,var(--color-input,#1f1f23) 70%,transparent);' +
      'border:1px solid var(--color-border,#27272a);border-radius:8px;padding:8px;min-width:0}' +
      '#zprism-settings-card .zp-sc-about{padding:12px 14px;display:grid;gap:6px;font-size:12px;' +
      'color:var(--color-foreground-subtle,#a1a1aa);border-top:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-about b{color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-settings-card .zp-sc-about code{font-size:11px;color:var(--color-foreground,#e5e5e5)}' +
      '#zprism-settings-card .zp-sc-link{color:var(--color-brand,#2dd4bf);cursor:pointer;' +
      'border-bottom:1px dashed color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent)}' +
      '#zprism-settings-card .zp-sc-diag{border-top:1px solid var(--color-border,#27272a)}' +
      '#zprism-settings-card .zp-sc-diag-head{appearance:none;-webkit-appearance:none;width:100%;box-sizing:border-box;' +
      'display:flex;align-items:center;gap:8px;padding:10px 14px;border:none;background:transparent;color:inherit;' +
      'font:inherit;text-align:left;cursor:pointer}' +
      '#zprism-settings-card .zp-sc-diag-head:hover{background:var(--color-surface-hover,rgba(255,255,255,.06))}' +
      '#zprism-settings-card .zp-sc-diag-title{font-weight:500}' +
      '#zprism-settings-card .zp-sc-diag-badge{margin-left:auto;font:11px/1.4 ui-monospace,Menlo,monospace;' +
      'padding:1px 8px;border-radius:999px;border:1px solid var(--color-border,#27272a);' +
      'color:var(--color-foreground-subtle,#a1a1aa);white-space:nowrap}' +
      '#zprism-settings-card .zp-sc-diag-badge.zp-sc-diag-ok{color:var(--color-brand,#2dd4bf);' +
      'border-color:color-mix(in srgb,var(--color-brand,#2dd4bf) 45%,transparent);' +
      'background:color-mix(in srgb,var(--color-brand,#2dd4bf) 12%,transparent)}' +
      '#zprism-settings-card .zp-sc-diag-badge.zp-sc-diag-err{color:var(--color-destructive,#ef4444);' +
      'border-color:color-mix(in srgb,var(--color-destructive,#ef4444) 45%,transparent);' +
      'background:color-mix(in srgb,var(--color-destructive,#ef4444) 12%,transparent)}' +
      '#zprism-settings-card .zp-sc-diag-chev{width:12px;height:12px;position:relative;flex:none;transition:transform .16s ease;' +
      'transform:rotate(-90deg)}' +
      '#zprism-settings-card .zp-sc-diag-chev::after{content:"";position:absolute;left:2px;top:3px;width:6px;height:6px;' +
      'border-right:1.6px solid var(--color-foreground-subtle,#a1a1aa);border-bottom:1.6px solid var(--color-foreground-subtle,#a1a1aa);' +
      'transform:rotate(45deg)}' +
      '#zprism-settings-card .zp-sc-diag.zp-sc-diag-open .zp-sc-diag-chev{transform:rotate(0deg)}' +
      '#zprism-settings-card .zp-sc-diag-body{padding:2px 14px 12px;display:grid;gap:10px}' +
      '#zprism-settings-card .zp-sc-diag-body[hidden]{display:none}' +
      '#zprism-settings-card .zp-sc-diag-health{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;' +
      'padding:8px 10px;border-radius:8px;border:1px solid var(--color-border,#27272a);' +
      'background:color-mix(in srgb,var(--color-input,#1f1f23) 55%,transparent)}' +
      '#zprism-settings-card .zp-sc-diag-status{font-size:12px;color:var(--color-foreground-subtle,#a1a1aa);min-width:0;word-break:break-word}' +
      '#zprism-settings-card .zp-sc-diag-status.zp-sc-diag-ok{color:var(--color-brand,#2dd4bf);font-weight:500}' +
      '#zprism-settings-card .zp-sc-diag-status.zp-sc-diag-err{color:var(--color-destructive,#ef4444);font-weight:500}' +
      '#zprism-settings-card .zp-sc-diag-btn:disabled{opacity:.5;cursor:default}' +
      '#zprism-settings-card .zp-sc-diag-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}' +
      '#zprism-settings-card .zp-sc-diag-stat{padding:6px 9px;border-radius:8px;border:1px solid var(--color-border,#27272a);' +
      'background:color-mix(in srgb,var(--color-input,#1f1f23) 40%,transparent);display:flex;align-items:baseline;justify-content:space-between;gap:6px}' +
      '#zprism-settings-card .zp-sc-diag-sl{font-size:11px;color:var(--color-foreground-subtle,#a1a1aa);white-space:nowrap}' +
      '#zprism-settings-card .zp-sc-diag-sv{font:12px/1.3 ui-monospace,Menlo,monospace;font-variant-numeric:tabular-nums;' +
      'color:var(--color-foreground,#e5e5e5);font-weight:600}' +
      '#zprism-settings-card .zp-sc-diag-errbox{padding:7px 10px;border-radius:8px;border:1px solid var(--color-border,#27272a);' +
      'background:color-mix(in srgb,var(--color-input,#1f1f23) 35%,transparent);font-size:11px;display:grid;gap:2px}' +
      '#zprism-settings-card .zp-sc-diag-subt{font-size:11px;font-weight:600;color:var(--color-foreground-subtle,#a1a1aa)}' +
      '#zprism-settings-card .zp-sc-diag-errtxt{font:11px/1.45 ui-monospace,Menlo,monospace;color:var(--color-foreground-subtle,#a1a1aa);word-break:break-word}' +
      '#zprism-settings-card .zp-sc-diag-errtxt.zp-sc-diag-haserr{color:var(--color-destructive,#ef4444)}' +
      '#zprism-settings-card .zp-sc-diag-lines{display:grid;gap:5px}' +
      '#zprism-settings-card .zp-sc-diag-lhead{display:flex;align-items:center;justify-content:space-between;gap:6px}' +
      '#zprism-settings-card .zp-sc-diag-lcnt{font:11px/1.3 ui-monospace,Menlo,monospace;color:var(--color-foreground-subtle,#a1a1aa)}' +
      '#zprism-settings-card .zp-sc-diag-llist{display:grid;gap:4px;max-height:160px;overflow-y:auto}' +
      /* the capability list is 23 rows long, so it gets a taller scroll box than
       * the 8-line log list; geometry only — no new colour (guard 4) */
      '#zprism-settings-card .zp-mdiag-list{max-height:320px}' +
      '#zprism-settings-card .zp-sc-diag-empty{font-size:11px;color:var(--color-foreground-subtle,#a1a1aa);padding:4px 0}' +
      '#zprism-settings-card .zp-sc-diag-line{padding:6px 8px;border-radius:7px;border:1px solid var(--color-border,#27272a);' +
      'background:color-mix(in srgb,var(--color-input,#1f1f23) 35%,transparent);display:grid;gap:2px;font-size:11px;line-height:1.45}' +
      '#zprism-settings-card .zp-sc-diag-src{color:var(--color-foreground-subtle,#a1a1aa);word-break:break-word}' +
      '#zprism-settings-card .zp-sc-diag-dst{color:var(--color-foreground,#e5e5e5);word-break:break-word}' +
      '#zprism-settings-card.zp-sc-flash{animation:zp-sc-flash .9s ease-out 2}' +
      '@keyframes zp-sc-flash{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--color-brand,#2dd4bf) 55%,transparent)}' +
      '70%{box-shadow:0 0 0 6px transparent}100%{box-shadow:0 0 0 0 transparent}}' +
      '#zprism-settings-card .zp-sc-fontctl{display:flex;flex-direction:column;align-items:flex-end;gap:6px;min-width:0}' +
      '#zprism-settings-card .zp-sc-fontctl .zp-sc-dual::before{transform:none}' +
      '#zprism-settings-card .zp-sc-fontctl[data-active="1"] .zp-sc-dual::before{transform:translateX(100%)}' +
      '#zprism-settings-card .zp-sc-fontin{box-sizing:border-box;width:260px;max-width:100%;height:30px;padding:0 9px;' +
      'border-radius:8px;border:1px solid var(--color-input-border,#3f3f46);background:var(--color-input,#1f1f23);' +
      'color:var(--color-foreground,#e5e5e5);font:12px/1.3 ui-monospace,Menlo,monospace;outline:none}' +
      '#zprism-settings-card .zp-sc-fontin:focus{border-color:var(--color-input-border-focused,var(--color-brand,#2dd4bf))}' +
      '#zprism-settings-card .zp-sc-fontin.zp-sc-font-bad{border-color:var(--color-destructive,#ef4444)}' +
      '#zprism-settings-card .zp-sc-fontin[hidden]{display:none}' +
      '@media (max-width:860px){#zprism-settings-card .zp-sc-row{grid-template-columns:1fr}' +
      '#zprism-settings-card .zp-sc-diag-grid{grid-template-columns:repeat(2,minmax(0,1fr))}' +
      '#zprism-settings-card .zp-sc-fontctl{align-items:stretch}' +
      '#zprism-settings-card .zp-sc-selwrap,#zprism-settings-card .zp-sc-sw,#zprism-settings-card .zp-sc-seg,' +
      '#zprism-settings-card .zp-sc-dual,#zprism-settings-card .zp-sc-steps{justify-self:start}}';
    document.documentElement.appendChild(st);
  }

  /* ---- HTML assembly (schema-driven) ----------------------------------- */

  function spControlHtml(r) {
    if (r.kind === 'steps') {
      // row-parameterized stepper: bounds/step/unit and the aria labels all come
      // from the row, so 折叠 and 面板宽度 share one control with different
      // domains. The value span id derives from the row id (never global).
      var curV = Number(r.get());
      return '<span class="zp-sc-steps" id="' + r.id + '" data-value="' + curV + '">' +
        '<button type="button" class="zp-sc-step" data-step="-1" aria-label="' + wbEsc(uiT(r.decLab)) + '">&minus;</button>' +
        '<span class="zp-sc-fmin" id="' + r.id + '-val">' + curV + wbEsc(r.unit) + '</span>' +
        '<button type="button" class="zp-sc-step" data-step="1" aria-label="' + wbEsc(uiT(r.incLab)) + '">+</button></span>';
    }
    var labEsc = wbEsc(uiT(r.lab));
    if (r.kind === 'switch') {
      return '<input type="checkbox" class="zp-sc-sw" id="' + r.id + '" aria-label="' + labEsc + '"' +
        (r.get() ? ' checked' : '') + ' />';
    }
    if (r.kind === 'select') {
      var opts = r.opts(), cur = String(r.get());
      var h = '<span class="zp-sc-selwrap" id="' + r.id + '" data-value="' + cur + '">' +
        '<select class="zp-sc-sel" aria-label="' + labEsc + '">';
      for (var i = 0; i < opts.length; i++) {
        h += '<option value="' + opts[i].v + '"' + (String(opts[i].v) === cur ? ' selected' : '') + '>' +
          wbEsc(opts[i].t) + '</option>';
      }
      return h + '</select></span>';
    }
    var cls = r.kind === 'dual' ? 'zp-sc-dual' : 'zp-sc-seg';
    if (r.kind === 'dual' && r.font && typeof zpFontControlHtml === 'function') {
      return zpFontControlHtml(r); // dual+font composite: toggle + inline stack input (19e)
    }
    var opts2 = r.opts(), cur2 = String(r.get()), idx = 0;
    var h2 = '<span class="' + cls + '" id="' + r.id + '" role="group" aria-label="' + labEsc +
      '" data-value="' + cur2 + '"';
    if (r.kind === 'dual') {
      for (var q = 0; q < opts2.length; q++) if (String(opts2[q].v) === cur2) idx = q;
      h2 += ' data-active="' + idx + '"';
    }
    h2 += '>';
    for (var j = 0; j < opts2.length; j++) {
      h2 += '<button type="button" data-v="' + opts2[j].v + '" aria-pressed="' +
        (String(opts2[j].v) === cur2 ? 'true' : 'false') + '">' + wbEsc(opts2[j].t) + '</button>';
    }
    return h2 + '</span>';
  }

  function spRowHtml(r) {
    return '<div class="zp-sc-row" data-row="' + r.id + '">' +
      '<div><div class="zp-sc-lab">' + wbEsc(uiT(r.lab)) + '</div>' +
      '<div class="zp-sc-dsc" data-dsc="' + r.id + '">' + wbEsc(uiT(r.dsc)) + '</div></div>' +
      spControlHtml(r) + '</div>';
  }

  function spCfgHtml() {
    return '<div class="zp-sc-cfg">' +
      '<div class="zp-sc-lab">' + wbEsc(uiT('cfgLab')) + '</div>' +
      '<div class="zp-sc-dsc">' + wbEsc(uiT('cfgDesc')) + '</div>' +
      '<div class="zp-sc-cfgbar">' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="export">' + wbEsc(uiT('cfgExport')) + '</button>' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="import">' + wbEsc(uiT('cfgImport')) + '</button>' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="reset">' + wbEsc(uiT('cfgReset')) + '</button>' +
      '</div>' +
      '<div class="zp-sc-cfgstatus" id="zp-sc-cfg-status" role="status"></div>' +
      '<textarea class="zp-sc-io" id="zp-sc-export-text" rows="10" readonly spellcheck="false" hidden aria-label="' +
      wbEsc(uiT('cfgExport')) + '"></textarea>' +
      '<div class="zp-sc-cfgbar" id="zp-sc-export-bar" hidden>' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="copy">' + wbEsc(uiT('cfgCopy')) + '</button></div>' +
      '<textarea class="zp-sc-io" id="zp-sc-import-text" rows="6" spellcheck="false" hidden aria-label="' +
      wbEsc(uiT('cfgImport')) + '" placeholder="' + wbEsc(uiT('cfgImportHint')) + '"></textarea>' +
      '<div class="zp-sc-cfgbar" id="zp-sc-import-bar" hidden>' +
      '<button type="button" class="zp-sc-pillbtn" data-cfg="apply">' + wbEsc(uiT('cfgApply')) + '</button></div>' +
      '</div>';
  }

  function spAboutHtml() {
    var hash = PRISM_HASH ? '<code>' + wbEsc(PRISM_HASH) + '</code>' : '';
    return '<div class="zp-sc-about">' +
      '<div><b>PRISM v' + PRISM_VERSION + '</b>' + (hash ? ' · ' + wbEsc(uiT('aboutBuilt')) + ' ' + hash : '') +
      ' · launchd + CDP</div>' +
      '<div>' + wbEsc(uiT('aboutRepoLab')) + ' <span class="zp-sc-link" role="link" tabindex="0" data-link="repo">github.com/Acfufu/zcode-prism</span>' +
      ' · ' + wbEsc(uiT('aboutDocLab')) + ' <span class="zp-sc-link" role="link" tabindex="0" data-link="doc">README.md</span></div>' +
      '<div>' + wbEsc(uiT('aboutLicense')) + '</div>' +
      '<div>' + wbEsc(uiT('aboutCredits')) + '</div>' +
      '</div>';
  }

  function spThoughtDiagHtml() {
    var stats = [
      ['seg', 'thDiagStatSeg'],
      ['req', 'thDiagStatReq'],
      ['cacheHit', 'thDiagStatCache'],
      ['fails', 'thDiagStatFails'],
      ['chars', 'thDiagStatChars'],
      ['skipped', 'thDiagStatSkip'],
    ];
    var cells = '';
    for (var i = 0; i < stats.length; i++) {
      cells += '<div class="zp-sc-diag-stat">' +
        '<span class="zp-sc-diag-sl">' + wbEsc(uiT(stats[i][1])) + '</span>' +
        '<span class="zp-sc-diag-sv" data-diag-stat="' + stats[i][0] + '">0</span></div>';
    }
    return '<div class="zp-sc-diag' + (spDiagOpen ? ' zp-sc-diag-open' : '') + '" data-diag="root">' +
      '<button type="button" class="zp-sc-diag-head" data-diag="toggle" aria-expanded="' + (spDiagOpen ? 'true' : 'false') + '">' +
      '<span class="zp-sc-diag-title">' + wbEsc(uiT('thDiagTitle')) + '</span>' +
      '<span class="zp-sc-diag-badge" data-diag="badge">' + wbEsc(uiT('thDiagIdle')) + '</span>' +
      '<span class="zp-sc-diag-chev" aria-hidden="true"></span></button>' +
      '<div class="zp-sc-diag-body" data-diag="body"' + (spDiagOpen ? '' : ' hidden') + '>' +
      '<div class="zp-sc-diag-health">' +
      '<span class="zp-sc-diag-k">' + wbEsc(uiT('thDiagLocal')) + '</span>' +
      '<span class="zp-sc-diag-status" data-diag="status" data-state="idle" role="status">' + wbEsc(uiT('thDiagIdle')) + '</span>' +
      '<button type="button" class="zp-sc-pillbtn zp-sc-diag-btn" data-diag="reprobe">' + wbEsc(uiT('thDiagReprobe')) + '</button>' +
      '</div>' +
      /* a second row, because /health answers a different question than the
       * channel does: a reachable local gateway never proves the free upstream
       * recovered, and the recovery action belongs to this row (T4) */
      '<div class="zp-sc-diag-health">' +
      '<span class="zp-sc-diag-k">' + wbEsc(uiT('thDiagUpstream')) + '</span>' +
      '<span class="zp-sc-diag-status" data-diag="upstream" data-state="idle" role="status">' + wbEsc(uiT('thDiagUpIdle')) + '</span>' +
      '<button type="button" class="zp-sc-pillbtn zp-sc-diag-btn" data-diag="retry" disabled>' + wbEsc(uiT('thDiagRetry')) + '</button>' +
      '</div>' +
      '<div class="zp-sc-diag-grid" data-diag="stats">' + cells + '</div>' +
      '<div class="zp-sc-diag-errbox">' +
      '<div class="zp-sc-diag-subt">' + wbEsc(uiT('thDiagLastErr')) + '</div>' +
      '<div class="zp-sc-diag-errtxt" data-diag="lastError">' + wbEsc(uiT('thDiagNone')) + '</div></div>' +
      '<div class="zp-sc-diag-lines" data-diag="lines">' +
      '<div class="zp-sc-diag-lhead"><span class="zp-sc-diag-subt">' + wbEsc(uiT('thDiagLines')) + '</span>' +
      '<span class="zp-sc-diag-lcnt" data-diag="linesCount">0/8</span></div>' +
      '<div class="zp-sc-diag-llist" data-diag="linesList"><div class="zp-sc-diag-empty">' + wbEsc(uiT('thDiagNoLines')) + '</div></div>' +
      '</div></div></div>';
  }

  function spGroupsHtml() {
    var out = '';
    for (var g in SP_GROUPS) {
      out += '<section class="zp-sc-group" data-group="' + g + '">' +
        '<div class="zp-sc-group-t">' + wbEsc(uiT(SP_GROUPS[g])) + '</div>';
      if (g === 'config') {
        out += spCfgHtml();
        if (typeof pdHtml === 'function') out += pdHtml(); // on-demand render checkup (19f)
        if (typeof mdHtml === 'function') out += mdHtml(); // capability check (C2)
        out += spAboutHtml();
      } else {
        for (var i = 0; i < SP_ROWS.length; i++) {
          if (SP_ROWS[i].tab === g) out += spRowHtml(SP_ROWS[i]);
        }
        if (g === 'thought') out += spThoughtDiagHtml();
      }
      out += '</section>';
    }
    return out;
  }

  function spBodyHtml() {
    var pills = '';
    for (var i = 0; i < SP_PRESETS.length; i++) {
      pills += '<button type="button" class="zp-sc-pill" data-preset="' + SP_PRESETS[i].id + '">' +
        wbEsc(uiT(SP_PRESETS[i].lab)) + '</button>';
    }
    var tabs = '';
    for (var j = 0; j < SP_TABS.length; j++) {
      tabs += '<button type="button" class="zp-sc-tab" role="tab" data-tab="' + SP_TABS[j][0] +
        '" aria-selected="false" tabindex="-1">' + wbEsc(uiT(SP_TABS[j][1])) + '</button>';
    }
    return '<div class="zp-sc-desc">' + wbEsc(uiT('setDesc')) + '</div>' +
      '<div class="zp-sc-presets"><span class="zp-sc-plab">' + wbEsc(uiT('presetLab')) + '</span>' + pills + '</div>' +
      '<div class="zp-sc-tabs" role="tablist" aria-label="' + wbEsc(uiT('setTitle')) + '">' + tabs + '</div>' +
      spGroupsHtml();
  }

  /* ---- tabs ------------------------------------------------------------- */

  function spGetTab() {
    var t = null;
    try { t = localStorage.getItem(SP_TAB_KEY); } catch (e) {}
    for (var i = 0; i < SP_TABS.length; i++) if (SP_TABS[i][0] === t) return t;
    return 'appearance';
  }

  function spSyncTabs() {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    var cur = spGetTab();
    var tabs = card.querySelectorAll('.zp-sc-tab');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-tab') === cur;
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
      tabs[i].tabIndex = on ? 0 : -1;
    }
    var groups = card.querySelectorAll('.zp-sc-group');
    for (var j = 0; j < groups.length; j++) {
      var g = groups[j].getAttribute('data-group');
      groups[j].hidden = !(cur === 'all' || g === cur);
    }
  }

  function spSetTab(t) {
    for (var i = 0; i < SP_TABS.length; i++) {
      if (SP_TABS[i][0] !== t) continue;
      try { localStorage.setItem(SP_TAB_KEY, t); } catch (e) {}
      spSyncTabs();
      return t;
    }
    return spGetTab();
  }

  /* ---- per-row / card sync ---------------------------------------------- */

  function spSyncRow(r) {
    if (r.kind === 'switch') {
      var sw = document.getElementById(r.id);
      if (sw) {
        var on = !!r.get();
        if (sw.checked !== on) sw.checked = on;
      }
      return;
    }
    var c = document.getElementById(r.id);
    if (!c) return;
    if (r.kind === 'steps') {
      var curV = Number(r.get());
      if (c.getAttribute('data-value') !== String(curV)) c.setAttribute('data-value', curV);
      var val = document.getElementById(r.id + '-val');
      if (val && val.textContent !== curV + r.unit) val.textContent = curV + r.unit;
      var dec = c.querySelector('[data-step="-1"]');
      var inc = c.querySelector('[data-step="1"]');
      if (dec) dec.disabled = curV <= r.min;
      if (inc) inc.disabled = curV >= r.max;
      return;
    }
    var cur = String(r.get());
    if (c.getAttribute('data-value') === cur) return;
    c.setAttribute('data-value', cur);
    if (r.kind === 'select') {
      var sel = c.querySelector('select');
      if (sel && sel.value !== cur) sel.value = cur;
      return;
    }
    var btns = c.querySelectorAll('button[data-v]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-pressed', btns[i].getAttribute('data-v') === cur ? 'true' : 'false');
    }
    if (r.kind === 'dual') {
      var opts = r.opts(), idx = 0;
      for (var q = 0; q < opts.length; q++) if (String(opts[q].v) === cur) idx = q;
      c.setAttribute('data-active', String(idx));
    }
    if (r.font && typeof zpFontSyncRow === 'function') zpFontSyncRow(r, c); // input visibility + error hint (19e)
  }

  function spSyncLightWarn(card) {
    var el = card.querySelector('[data-dsc="zp-sc-th-light"]');
    if (!el) return;
    var dark = typeof hostIsDark === 'function' && hostIsDark();
    var txt = dark ? uiT('lightScopeWarn') : uiT('setThemeLightDesc');
    if (el.textContent !== txt) el.textContent = txt;
    el.classList.toggle('zp-sc-warn', dark);
  }

  function spSyncPresets(card) {
    for (var p = 0; p < SP_PRESETS.length; p++) {
      var pre = SP_PRESETS[p];
      var on = true;
      for (var k in pre.patch) {
        var r = spRowById(k);
        if (!r || String(r.get()) !== String(pre.patch[k])) { on = false; break; }
      }
      var pill = card.querySelector('.zp-sc-pill[data-preset="' + pre.id + '"]');
      if (pill) pill.classList.toggle('zp-sc-on', on);
    }
  }

  /* ---- thought channel diagnostics sub-card ----------------------------- */

  function spDiagProbeText(ps) {
    if (ps.pending) {
      return { state: 'probing', cls: '', badge: uiT('thDiagProbing'), text: uiT('thDiagProbing') };
    }
    var r = ps.result;
    if (!r) {
      return { state: 'idle', cls: '', badge: uiT('thDiagIdle'), text: uiT('thDiagIdle') };
    }
    if (r.state === 'ok') {
      var rtt = r.rtt != null ? r.rtt + 'ms' : '';
      var ver = r.version ? 'v' + r.version : '';
      var parts = [uiT('thDiagOk')];
      if (ver) parts.push(ver);
      if (rtt) parts.push(rtt);
      return {
        state: 'ok',
        cls: 'zp-sc-diag-ok',
        badge: uiT('thDiagBadgeOk') + (rtt ? ' · ' + rtt : ''),
        text: parts.join(' · ')
      };
    }
    if (r.state === 'auth') {
      return {
        state: 'auth',
        cls: 'zp-sc-diag-err',
        badge: uiT('thDiagBadgeAuth'),
        text: uiT('thDiagAuth')
      };
    }
    if (r.state === 'disabled') {
      return {
        state: 'disabled',
        cls: '',
        badge: uiT('thDiagBadgeOff'),
        text: uiT('thDiagDisabled')
      };
    }
    var errDetail = r.error ? (uiLang === 'zh' ? '（' + r.error + '）' : ' (' + r.error + ')') : '';
    return {
      state: 'unreachable',
      cls: 'zp-sc-diag-err',
      badge: uiT('thDiagBadgeUnreach'),
      text: uiT('thDiagUnreach') + errDetail
    };
  }

  function spSyncThoughtDiag(card) {
    if (!card || !card.isConnected) return;
    var root = card.querySelector('[data-diag="root"]');
    if (!root) return;
    root.classList.toggle('zp-sc-diag-open', spDiagOpen);
    var toggle = root.querySelector('[data-diag="toggle"]');
    if (toggle) toggle.setAttribute('aria-expanded', spDiagOpen ? 'true' : 'false');
    var body = root.querySelector('[data-diag="body"]');
    if (body) body.hidden = !spDiagOpen;

    var ps = (typeof __zpApi !== 'undefined' && __zpApi.thought && typeof __zpApi.thought.probeState === 'function')
      ? __zpApi.thought.probeState()
      : { pending: false, result: null };
    var pView = spDiagProbeText(ps);
    var badge = root.querySelector('[data-diag="badge"]');
    if (badge) {
      if (badge.textContent !== pView.badge) badge.textContent = pView.badge;
      badge.classList.toggle('zp-sc-diag-ok', pView.cls === 'zp-sc-diag-ok');
      badge.classList.toggle('zp-sc-diag-err', pView.cls === 'zp-sc-diag-err');
    }
    if (!spDiagOpen) return; // zero stats DOM churn while folded

    var status = root.querySelector('[data-diag="status"]');
    if (status) {
      if (status.textContent !== pView.text) status.textContent = pView.text;
      if (status.getAttribute('data-state') !== pView.state) status.setAttribute('data-state', pView.state);
      status.classList.toggle('zp-sc-diag-ok', pView.cls === 'zp-sc-diag-ok');
      status.classList.toggle('zp-sc-diag-err', pView.cls === 'zp-sc-diag-err');
    }
    var btn = root.querySelector('[data-diag="reprobe"]');
    if (btn) btn.disabled = !!ps.pending;

    /* Upstream row. The words are not re-derived here: the card quotes the very
     * view object the subtitle hint renders, so the two entries can never
     * describe one channel state differently. A green local probe says nothing
     * about the free upstream, which is why this line exists at all. */
    var up = root.querySelector('[data-diag="upstream"]');
    var retry = root.querySelector('[data-diag="retry"]');
    var tv = null;
    var svcState = 'ready';
    if ((up || retry) && typeof __zpApi !== 'undefined' && __zpApi.thought &&
      typeof __zpApi.thought.task === 'function') {
      var tsk = __zpApi.thought.task();
      tv = tsk && tsk.retry ? tsk.retry : null;
      svcState = (tsk && tsk.service && tsk.service.state) || 'ready';
    }
    if (tv) {
      var upState = tv.busy ? 'retrying' :
        (tv.stopped ? 'stopped' :
          (svcState === 'waiting' || svcState === 'blocked' ? 'waiting' :
            (svcState === 'unreachable' ? 'lost' : 'idle')));
      var upHint = thChannelHint(upState === 'retrying' ? 'exhausted' : svcState);
      var upTxt = upHint || uiT('thDiagUpIdle');
      /* the outcome sentence rides on the state sentence, and a retry in flight
       * replaces both: one channel line at a time, never three stacked */
      if (tv.busy) upTxt = uiT('thHintRetrying');
      else if (tv.note) upTxt += ' · ' + tv.note;
      if (up) {
        if (up.textContent !== upTxt) up.textContent = upTxt;
        if (up.getAttribute('data-state') !== upState) up.setAttribute('data-state', upState);
        up.classList.toggle('zp-sc-diag-err', upState === 'stopped' || upState === 'lost');
      }
      if (retry) {
        var canAct = tv.stopped && !tv.busy;
        if (retry.disabled === canAct) retry.disabled = !canAct;
        var rTxt = tv.busy ? uiT('thHintRetrying') : uiT('thDiagRetry');
        if (retry.textContent !== rTxt) retry.textContent = rTxt;
        retry.title = uiT('thDiagRetryTip');
      }
    }

    var st = (typeof __zpApi !== 'undefined' && __zpApi.thought && typeof __zpApi.thought.stats === 'function')
      ? __zpApi.thought.stats()
      : null;
    if (!st) return;
    var numKeys = ['seg', 'req', 'cacheHit', 'fails', 'chars', 'skipped'];
    for (var i = 0; i < numKeys.length; i++) {
      var k = numKeys[i];
      var sv = root.querySelector('[data-diag-stat="' + k + '"]');
      if (!sv) continue;
      var valTxt = String(st[k] != null ? st[k] : 0);
      if (sv.textContent !== valTxt) sv.textContent = valTxt;
    }
    var errEl = root.querySelector('[data-diag="lastError"]');
    if (errEl) {
      var hasErr = !!(st.lastError && String(st.lastError).length);
      var errTxt = hasErr ? String(st.lastError).slice(0, 120) : uiT('thDiagNone');
      if (errEl.textContent !== errTxt) errEl.textContent = errTxt;
      errEl.classList.toggle('zp-sc-diag-haserr', hasErr);
    }
    var lines = Array.isArray(st.lines) ? st.lines.slice(-8) : [];
    var cntEl = root.querySelector('[data-diag="linesCount"]');
    var cntTxt = lines.length + '/8';
    if (cntEl && cntEl.textContent !== cntTxt) cntEl.textContent = cntTxt;
    var listEl = root.querySelector('[data-diag="linesList"]');
    if (listEl) {
      var sig = uiLang + '|' + lines.length;
      for (var j = 0; j < lines.length; j++) {
        sig += '|' + (lines[j] && lines[j].src || '') + '\u0001' + (lines[j] && lines[j].dst || '');
      }
      if (listEl._zpSig !== sig) {
        listEl._zpSig = sig;
        if (!lines.length) {
          listEl.innerHTML = '<div class="zp-sc-diag-empty">' + wbEsc(uiT('thDiagNoLines')) + '</div>';
        } else {
          var lh = '';
          for (var q = lines.length - 1; q >= 0; q--) {
            var item = lines[q] || {};
            lh += '<div class="zp-sc-diag-line">' +
              '<div class="zp-sc-diag-src">' + wbEsc(String(item.src || '')) + '</div>' +
              '<div class="zp-sc-diag-dst">' + wbEsc(String(item.dst || '')) + '</div></div>';
          }
          listEl.innerHTML = lh;
        }
      }
    }
  }

  function spRunThoughtProbe() {
    var card = document.getElementById('zprism-settings-card');
    if (typeof __zpApi === 'undefined' || !__zpApi.thought || typeof __zpApi.thought.probe !== 'function') return;
    __zpApi.thought.probe().then(function () {
      if (zpStale()) return;
      var c = document.getElementById('zprism-settings-card');
      if (c && c.isConnected) spSyncThoughtDiag(c);
    });
    if (card && card.isConnected) spSyncThoughtDiag(card);
  }

  /* The card half of the recovery entry (T4). It posts nothing itself: it calls
   * the same action the subtitle hint calls, and repaints from the same answer,
   * so a click here and a click there are one round, not two. */
  function spRunThoughtRetry() {
    if (typeof __zpApi === 'undefined' || !__zpApi.thought || typeof __zpApi.thought.retryTask !== 'function') return;
    __zpApi.thought.retryTask().then(function () {
      if (zpStale()) return;
      var c = document.getElementById('zprism-settings-card');
      if (c && c.isConnected) spSyncThoughtDiag(c);
    });
  }

  function spToggleThoughtDiag() {
    spDiagOpen = !spDiagOpen;
    var card = document.getElementById('zprism-settings-card');
    if (card && card.isConnected) spSyncThoughtDiag(card);
    if (spDiagOpen && !spDiagProbed) {
      spDiagProbed = true;
      spRunThoughtProbe();
    }
  }

  /* cheap sync: push current module state into the controls without a
   * repaint; skips writes when nothing drifted (settings page may coexist
   * with CDP API changes) */
  function spSync() {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    if (card._zpLang !== uiLang) { spRebuild(); return; }
    for (var i = 0; i < SP_ROWS.length; i++) spSyncRow(SP_ROWS[i]);
    spSyncPresets(card);
    for (var d = 0; d < SP_ROWS.length; d++) {
      var rd = SP_ROWS[d];
      if (!rd.dim) continue;
      var rowEl = card.querySelector('.zp-sc-row[data-row="' + rd.id + '"]');
      if (rowEl) rowEl.classList.toggle('zp-sc-dim', !!rd.dim());
    }
    spSyncLightWarn(card);
    if (typeof spSyncCfg === 'function') spSyncCfg(card); // bridge receipts (saving/saved/failed)
    spSyncThoughtDiag(card);
    if (typeof pdSync === 'function') pdSync(card); // perf checkup badge (19f)
    if (typeof mdSync === 'function') mdSync(card); // capability check (C2)
    var sum = document.getElementById('zp-sc-sum');
    if (sum) {
      var txt = spSummaryText();
      if (sum.textContent !== txt) sum.textContent = txt;
    }
    var open = true;
    try { open = localStorage.getItem(LS_SET_OPEN_KEY) !== '0'; } catch (e) {}
    card.classList.toggle('zp-sc-folded', !open);
    var head = card.querySelector('.zp-sc-head');
    if (head) head.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  /* full rebuild: keeps the DOM node (React may have re-parented it) but
   * repaints labels/values — used on language switch and fresh mounts */
  function spRebuild() {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    card.innerHTML =
      '<div class="zp-sc-head" role="button" tabindex="0" aria-expanded="true">' +
      '<span class="zp-sc-gem">◆</span><span class="zp-sc-title">PRISM</span>' +
      '<span class="zp-sc-ver">v' + PRISM_VERSION + '</span>' +
      '<span class="zp-sc-sum" id="zp-sc-sum"></span>' +
      '<span class="zp-sc-chev" aria-hidden="true"></span></div>' +
      '<div class="zp-sc-body">' + spBodyHtml() + '</div>';
    var open = true;
    try { open = localStorage.getItem(LS_SET_OPEN_KEY) !== '0'; } catch (e) {}
    card.classList.toggle('zp-sc-folded', !open);
    card._zpLang = uiLang;
    spSyncTabs();
    spSync();
  }

  /* ---- delegated events (wired once per card element) -------------------- */

  function spToggleFold() {
    var card = document.getElementById('zprism-settings-card');
    if (!card) return;
    var folded = card.classList.toggle('zp-sc-folded');
    try { localStorage.setItem(LS_SET_OPEN_KEY, folded ? '0' : '1'); } catch (e) {}
    var head = card.querySelector('.zp-sc-head');
    if (head) head.setAttribute('aria-expanded', folded ? 'false' : 'true');
  }

  function spOpenLink(which) {
    var url = SP_LINKS[which];
    if (!url) return;
    try { window.open(url, '_blank'); } catch (e) {}
  }

  function spApplyRowValue(r, v) {
    if (!r) return;
    r.apply(v);
    if (r.rebuild) spRebuild();
    else spSync();
  }

  function spOnCardClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('.zp-sc-head')) { spToggleFold(); return; }
    var opt = t.closest('.zp-sc-seg button, .zp-sc-dual button');
    if (opt) {
      var wrap = opt.closest('[data-value]');
      if (wrap) spApplyRowValue(spRowById(wrap.id), opt.getAttribute('data-v'));
      return;
    }
    var pill = t.closest('.zp-sc-pill[data-preset]');
    if (pill) { spApplyPreset(pill.getAttribute('data-preset')); return; }
    var tab = t.closest('.zp-sc-tab[data-tab]');
    if (tab) { spSetTab(tab.getAttribute('data-tab')); return; }
    var step = t.closest('.zp-sc-step');
    if (step && !step.disabled) {
      var stepper = step.closest('.zp-sc-steps');
      var srow = stepper ? spRowById(stepper.id) : null;
      if (srow) {
        srow.apply(Number(srow.get()) + (step.getAttribute('data-step') === '1' ? srow.step : -srow.step));
        spSync();
      }
      return;
    }
    var cfg = t.closest('[data-cfg]');
    if (cfg) { spCfgAction(cfg.getAttribute('data-cfg')); return; }
    var diag = t.closest('[data-diag="toggle"], [data-diag="reprobe"], [data-diag="retry"]');
    if (diag) {
      var da = diag.getAttribute('data-diag');
      if (da === 'toggle') spToggleThoughtDiag();
      else if (da === 'reprobe' && !diag.disabled) { spDiagProbed = true; spRunThoughtProbe(); }
      /* the pill is not a second request path: it calls the same action the
       * subtitle hint calls, so the in-flight round stays shared */
      else if (da === 'retry' && !diag.disabled) spRunThoughtRetry();
      return;
    }
    if (typeof pdOnClick === 'function' && pdOnClick(t)) return; // perf checkup (19f)
    if (typeof mdOnClick === 'function' && mdOnClick(t)) return; // capability check (C2)
    var link = t.closest('.zp-sc-link');
    if (link) spOpenLink(link.getAttribute('data-link'));
  }

  function spOnCardChange(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var wrap = t.closest('.zp-sc-selwrap');
    if (wrap && t.tagName === 'SELECT') {
      spApplyRowValue(spRowById(wrap.id), t.value);
      return;
    }
    if (t.classList && t.classList.contains('zp-sc-sw')) {
      spApplyRowValue(spRowById(t.id), !!t.checked);
      return;
    }
    /* font stack input (19e): change fires on blur-with-edit; focusout below
     * covers blur-without-edit so both paths commit idempotently */
    if (t.classList && t.classList.contains('zp-sc-fontin') && typeof zpFontInputCommit === 'function') {
      zpFontInputCommit(t);
    }
  }

  function spOnCardFontBlur(e) {
    var t = e.target;
    if (t && t.classList && t.classList.contains('zp-sc-fontin') && typeof zpFontInputCommit === 'function') {
      zpFontInputCommit(t);
    }
  }

  /* keyboard reachability (§5.2 fix): the fold head answers Enter/Space,
   * tabs rove with ArrowLeft/ArrowRight, about links open on Enter/Space */
  function spOnCardKeydown(e) {
    var key = e.key;
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('.zp-sc-head') && (key === 'Enter' || key === ' ')) {
      e.preventDefault();
      spToggleFold();
      return;
    }
    if (t.classList.contains('zp-sc-tab') && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      e.preventDefault();
      var cur = spGetTab();
      var i = 0;
      for (var q = 0; q < SP_TABS.length; q++) if (SP_TABS[q][0] === cur) i = q;
      var next = SP_TABS[(i + (key === 'ArrowRight' ? 1 : -1) + SP_TABS.length) % SP_TABS.length];
      spSetTab(next[0]);
      var btn = document.querySelector('#zprism-settings-card .zp-sc-tab[data-tab="' + next[0] + '"]');
      if (btn) btn.focus();
      return;
    }
    if (t.classList.contains('zp-sc-link') && (key === 'Enter' || key === ' ')) {
      e.preventDefault();
      spOpenLink(t.getAttribute('data-link'));
    }
  }

  function spWireCard(card) {
    card.addEventListener('click', spOnCardClick);
    card.addEventListener('change', spOnCardChange);
    card.addEventListener('keydown', spOnCardKeydown);
    card.addEventListener('focusout', spOnCardFontBlur);
  }

  /* ---- config footnote: export / import / reset -------------------------- */

  function spCfgStatus(msg, bad) {
    var el = document.getElementById('zp-sc-cfg-status');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('zp-sc-cfg-bad', !!bad);
  }

  function spCfgShowBox(kind) {
    var exp = document.getElementById('zp-sc-export-text');
    var imp = document.getElementById('zp-sc-import-text');
    var expBar = document.getElementById('zp-sc-export-bar');
    var impBar = document.getElementById('zp-sc-import-bar');
    if (!exp || !imp) return;
    var showExp = kind === 'export' && exp.hidden;
    var showImp = kind === 'import' && imp.hidden;
    exp.hidden = !showExp;
    if (expBar) expBar.hidden = !showExp;
    imp.hidden = !showImp;
    if (impBar) impBar.hidden = !showImp;
    if (showExp) exp.value = spExportSettings();
    spCfgStatus('');
  }

  function spCfgAction(action) {
    var exp = document.getElementById('zp-sc-export-text');
    var imp = document.getElementById('zp-sc-import-text');
    if (!exp || !imp) return;
    if (action === 'export' || action === 'import') { spCfgShowBox(action); return; }
    if (action === 'copy') {
      exp.value = spExportSettings(); // refresh to the live state at copy time
      var done = false;
      try {
        exp.select();
        done = !!(document.execCommand && document.execCommand('copy'));
      } catch (e) {}
      if (!done && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(exp.value).then(
          function () { spCfgStatus(uiT('cfgCopied')); },
          function () { spCfgStatus(uiT('cfgCopyFail'), true); });
        return;
      }
      spCfgStatus(done ? uiT('cfgCopied') : uiT('cfgCopyFail'), !done);
      return;
    }
    if (action === 'apply') {
      var res = spImportSettings(imp.value);
      if (res.ok) {
        spCfgStatus(uiT('cfgImportOk').replace('{n}', String(res.applied)));
        imp.value = '';
        spCfgShowBox('none');
      } else {
        spCfgStatus(uiT(res.error === 'oversize' ? 'cfgOversize' : (res.error === 'no-legal-key' ? 'cfgNone' : 'cfgBad')), true);
      }
      return;
    }
    if (action === 'reset') {
      spResetSettings();
      spCfgStatus(uiT('cfgResetDone'));
    }
  }

  /* ---- mount / tick ------------------------------------------------------ */

  function spUnmountCard() {
    var card = document.getElementById('zprism-settings-card');
    if (card) card.remove();
    spDiagOpen = false;
    spDiagProbed = false;
    /* 19g's fold has nothing worth carrying across a page visit, and no sampler
     * depends on it: leaving Settings closes it and drops its probe allowance. */
    if (typeof mdReset === 'function') mdReset();
    /* 19f's fold/arm/run state is deliberately NOT reset here: the arm has to
     * survive this unmount, because leaving Settings (which unmounts the card)
     * is exactly the edge that starts the burst. */
  }

  /* Capability applicability seam (C1): the parasitic card only has a host to
   * live in while the user is on Settings → Appearance. Anywhere else the module
   * reports not-applicable — the absence of the card is the page's shape, never
   * a fault, and the existing mount tick keeps looking without a new poll. */
  function spOnAppearancePage() {
    var pg = document.querySelector(setCardPageSel);
    if (!pg) return false;
    return Boolean(pg.querySelector(setCardNavSel + '[aria-current="page"]'));
  }

  /* tick body: mount when the host shows Settings → Appearance, sync when
   * already mounted, and actively unmount whenever the user switches to any
   * other settings section or leaves Settings. React may reuse main > div.mx-auto
   * across section switches and leave our unmanaged trailing card behind if we
   * do not remove it explicitly. */
  function spMountAttempt() {
    if (zpStale()) return;
    splanReadTick(); // start-plan balance card (08n): read on every section, before the placement checks
    var pg = document.querySelector(setCardPageSel);
    if (!pg) { spUnmountCard(); return; }
    var nav = pg.querySelector(setCardNavSel + '[aria-current="page"]');
    if (!nav) { spUnmountCard(); return; }
    var main = pg.querySelector('main');
    if (!main) { spUnmountCard(); return; }
    var wrap = main.querySelector('div.mx-auto') || main.firstElementChild || main;
    var card = document.getElementById('zprism-settings-card');
    if (card && wrap.contains(card)) {
      if (card.parentNode === wrap && wrap.lastElementChild !== card) wrap.appendChild(card);
      spSync();
      return;
    }
    if (card && !wrap.contains(card)) card.remove(); // stale placement
    spEnsureStyle();
    card = document.createElement('div');
    card.id = 'zprism-settings-card';
    wrap.appendChild(card);
    spWireCard(card);
    spRebuild();
  }

  /* HUD ⚙ / vial-popover gear entry: open the host settings page, steer to
   * Appearance, then reveal + flash our card. Pure synthetic mouse events
   * (never Escape). Returns 'ok' | 'no-entry'. */
  function spOpenNative() {
    var pg = document.querySelector(setCardPageSel);
    if (!pg) {
      var entry = document.querySelector('[data-testid="task-settings-button"]');
      if (!entry) return 'no-entry';
      spMouseClick(entry);
    }
    var tries = 0;
    (function poll() {
      if (zpStale()) return;
      var page = document.querySelector(setCardPageSel);
      if (!page) {
        if (++tries > 40) return; // ~4 s: host refused to open settings
        setTimeout(poll, 100);
        return;
      }
      var cur = page.querySelector(setCardNavSel + '[aria-current="page"]');
      var card = document.getElementById('zprism-settings-card');
      if (cur && card && card.isConnected) { spRevealCard(); return; }
      if (!cur) {
        var nav = page.querySelector(setCardNavSel);
        if (nav) spMouseClick(nav);
      }
      spMountAttempt(); // don't wait for the next tick
      if (++tries > 40) return;
      setTimeout(poll, 100);
    })();
    return 'ok';
  }

  function spRevealCard() {
    var card = document.getElementById('zprism-settings-card');
    if (!card || !card.isConnected) return;
    if (card.classList.contains('zp-sc-folded')) {
      card.classList.remove('zp-sc-folded');
      try { localStorage.setItem(LS_SET_OPEN_KEY, '1'); } catch (e) {}
      var head = card.querySelector('.zp-sc-head');
      if (head) head.setAttribute('aria-expanded', 'true');
    }
    try { card.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    card.classList.remove('zp-sc-flash');
    void card.offsetWidth; // reflow to retrigger the flash animation
    card.classList.add('zp-sc-flash');
  }

  var spNavTimer = 0;

  function spOnNavInteract(e) {
    var t = e && e.target;
    if (!t || !t.closest) return;
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    if (!t.closest('[data-testid^="settings-section-nav-"],[data-testid="settings-back-button"]')) return;
    spMountAttempt();
    if (spNavTimer) clearTimeout(spNavTimer);
    spNavTimer = setTimeout(function () {
      spNavTimer = 0;
      spMountAttempt();
    }, 60);
  }

  function settingsCardBuild() {
    zpAddInterval(spMountAttempt, SET_TICK_MS, { pauseWhenHidden: true });
    zpAddListener(document, 'click', spOnNavInteract);
    zpAddListener(document, 'keydown', spOnNavInteract);
    zpAddDisposer(function () {
      if (spNavTimer) { clearTimeout(spNavTimer); spNavTimer = 0; }
    });
    spMountAttempt();
  }

