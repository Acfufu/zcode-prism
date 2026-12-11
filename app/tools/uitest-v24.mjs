/* uitest-v24.mjs — live acceptance for the OUTLINE transcript layer (v0.24 feature work).
 *
 * WHY A LIVE SUITE: the offline browser suite proves the rail's logic against a
 * fixture fiber timeline. Only the real host can prove the join it rests on:
 * `rows[].turnId` IS the DB message id, host markdown headings really are
 * h1–h4 inside `[data-row-id]`, and the jump survives the host's own virtualizer
 * settle. Per AGENTS.md 注入类改动铁律, every assertion below is a DOM existence
 * check, never an evalJson "no exception" proxy.
 *
 * Discipline (app/tools/AGENTS.md §2): 0 pin the payload generation, 1 no synthetic
 * Escape and no clicks on the user's controls, 2 lease + snapshot/restore as found,
 * ⑤ missing preconditions are declared SKIPs rather than faked state, ⑥ live data is
 * cloned before the lease. Read-only: no writes to the host, its db, or config. */

import { existsSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets, mainRendererPages } from '../cdp.mjs';
import { bootHash } from './boot-stamp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BOOT_SRC = path.join(HERE, '..', 'payload', 'boot.js');
const PORT_FILE = path.join(homedir(), 'Library/Application Support/ZCode/session/DevToolsActivePort');
const MOUNT = '/Applications/ZCode.app/Contents/MacOS/ZCode';

let pass = 0, fail = 0, skip = 0;
const ok = (cond, msg, extra) => {
  if (cond) { pass++; console.log('  PASS ' + msg); }
  else { fail++; console.log('  FAIL ' + msg + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
};
const note = (msg, reason, extra) => {
  skip++;
  console.log('  SKIP ' + msg + ' — ' + reason + (extra !== undefined ? ' · ' + JSON.stringify(extra) : ''));
};
/* app/tools/AGENTS.md §2 rule 7 ⑤: a missing host precondition is a declared
 * skip keyed on the host's own anchor being absent — never a product red, and
 * never classified from the outcome of my own call. */
const skipDeclared = (msg, judge, extra) => {
  skip++;
  console.log(`  SKIP  ${msg} (declared): ${judge}` + (extra !== undefined ? ' · ' + JSON.stringify(extra) : ''));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* mirrors wbTxNorm in 10a: the live assertion must use the payload's own rule,
 * not a looser one that would pass on a different heading */
const norm = (s) => String(s || '').toLowerCase().replace(/[*_`~[\]()#]/g, '').replace(/\s+/g, ' ').trim();
const score = (got, want) => got === want ? 0
  : (got.indexOf(want) === 0 || want.indexOf(got) === 0) ? 1
    : (got.indexOf(want) >= 0 || want.indexOf(got) >= 0) ? 2 : 9;

async function main() {
  /* ---- 0. preconditions ------------------------------------------------ */
  if (!existsSync(PORT_FILE)) { console.log('SKIP live: no DevToolsActivePort (ZCode not running with CDP)'); return 0; }
  if (!existsSync(MOUNT)) { console.log('SKIP live: ZCode.app not at ' + MOUNT); return 0; }
  const pidOut = execSync('pgrep -f "ZCode Helper \\(Renderer\\)" | head -3', { encoding: 'utf8' }).trim();
  if (!pidOut) { console.log('SKIP live: no renderer process'); return 0; }
  const boot = readFileSync(BOOT_SRC, 'utf8');
  const expectedHash = bootHash(boot); // daemon hashes the raw file text, same helper

  const port = Number(readFileSync(PORT_FILE, 'utf8').split('\n')[0]);
  const pages = mainRendererPages(await listTargets(port));
  if (!pages.length) { console.log('SKIP live: no main renderer target'); return 0; }
  const c = new CdpClient(pages[0].webSocketDebuggerUrl);
  await c.connect();
  /* a page exception must never read as "the assertion data was empty": surface it */
  const ev = async (expr) => {
    const r = await c.evalJson(expr);
    if (r.error) console.log('  PAGE-EVAL-ERR ' + String(r.error).slice(0, 240));
    return r.value;
  };
  /* Runtime.evaluate does NOT await an async IIFE (§2 rule 5): these probes need
   * awaitPromise or they silently assert against a Promise object. */
  const evAsync = async (body) => {
    const msg = await c.send('Runtime.evaluate', {
      expression: '(async function(){' + body + '})()',
      returnByValue: true, awaitPromise: true,
    });
    const r = msg?.result; // envelope is msg.result, evaluated value is msg.result.result
    if (msg?.error || r?.exceptionDetails) {
      return { __err: String(r?.exceptionDetails?.exception?.description || msg?.error?.message || 'page exception').slice(0, 240) };
    }
    return r?.result?.value;
  };
  const waitFor = async (fn, ms = 10000, step = 250) => {
    const until = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > until) return false;
      await sleep(step);
    }
  };

  /* ---- 1. snapshot the pane exactly as found --------------------------- */
  const snap = await ev(`(function(){
    var tl = document.querySelector('[data-testid="v4-timeline"]');
    var pop = document.getElementById('zprism-wb-outline');
    var ls = []; for (var i = 0; i < localStorage.length; i++) ls.push(localStorage.key(i));
    return { scroll: tl ? tl.scrollTop : null, scrollHeight: tl ? tl.scrollHeight : 0,
             rows: tl ? tl.querySelectorAll('[data-row-id]').length : -1,
             open: pop ? pop.style.display === 'block' : null,
             session: window.__zprism.getSessionId(), hash: window.__zprism.hash,
             lsKeys: ls.sort(), version: window.__zprism.version,
             meta: window.__zprism.omni ? window.__zprism.omni.meta() : null };
  })()`);
  if (!snap || !snap.version) {
    console.log('SKIP live: no zcode-prism generation on this renderer (unmounted or foreign build)');
    await c.close();
    return 0;
  }
  console.log(`live renderer ${snap.version} boot#${snap.hash} · session ${snap.session || '(none)'} · scroll ${Math.round(snap.scroll)} · rows ${snap.rows} · rail open ${snap.open}`);
  ok(snap.hash === expectedHash, `live renderer runs the boot.js under test (${expectedHash})`, snap.hash);

  /* ---- 2. lease, so the daemon will not relaunch under us ------------- */
  await c.evalJson(`window.__zprismTestLease = { owner: 'uitest-v24', until: Date.now() + 180000 };`);
  const leased = await ev('window.__zprismTestLease && window.__zprismTestLease.owner');
  ok(leased === 'uitest-v24', 'test lease taken (daemon will not touch this instance)');

  try {
    /* ---- 2b. structural precondition, read from the host's own anchors --
     * The turn index only exists when the host has a session the gateway can
     * answer for AND mounts turn rows in its own timeline. Judged on structure
     * (getSessionId / [data-row-id]) before any wait: an empty draft card or an
     * unmounted timeline is a declared skip, a real session whose index never
     * reaches ready stays red (§2 rule 7 ⑤). */
    const sessOk = Boolean(snap.session && snap.session !== 'draft');
    const rowsOk = Boolean(snap.rows > 0);
    const indexed = sessOk && rowsOk;
    if (!indexed) {
      skipDeclared('OUTLINE turn index on live data',
        !sessOk ? `getSessionId() answers "${snap.session || '(none)'}" — no committed turn to index`
                : 'the host timeline mounts no [data-row-id] turn row',
        { session: snap.session, rows: snap.rows });
    }
    /* ---- 3. the alignment claim, on the host's real rows -------------- */
    await ev('window.__zprism.wb.outline(true); window.__zprism.wb.sync();');
    const idx = indexed ? await waitFor(async () => {
      const t = await ev('window.__zprism.wb.tx()');
      return t && t.state === 'ready' ? t : false;
    }, 15000, 400) : null;
    if (!idx) {
      if (indexed) ok(false, 'heading index reaches state=ready on the live session', await ev('window.__zprism.wb.tx()'));
    } else {
      ok(idx.state === 'ready' && idx.ids > 0 && !/unaligned|not in db/.test(idx.warn || ''),
        'gateway + DB join answers the live turn ids', idx);
      const shape = await ev(`(function(){
        var z = window.__zprism, list = z.wb.turns();
        var rows = document.querySelectorAll('[data-testid="v4-timeline"] [data-row-id]');
        var withTurnId = 0, maxIdx = 0, heads = 0;
        for (var i = 0; i < list.length; i++) {
          if (list[i].turnId) withTurnId++;
          var hs = z.wb.txHeadings(list[i].turnId);
          if (hs) { maxIdx++; heads += hs.length; }
        }
        return { turns: list.length, mountedRows: rows.length, withTurnId: withTurnId,
                 headingTurns: maxIdx, headings: heads, carets: document.querySelectorAll('.zp-w-caret[data-caret]').length };
      })()`);
      ok(shape.turns > 0 && shape.withTurnId === shape.turns && shape.mountedRows > 0,
        'every listed turn carries a host turnId and the pane has mounted rows', shape);
      if (!shape.headingTurns) note('heading layer assertions', 'no turn in this live session wrote an H1–H4');
      else {
        /* a settle that lands between the harvest and this read leaves the rail one
         * render behind; the rail re-renders on every settle, so re-open and recount */
        let caret = null;
        const matched = await waitFor(async () => {
          await ev('window.__zprism.wb.outline(true);');
          caret = await ev(`(function(){
            var z = window.__zprism, pop = document.getElementById('zprism-wb-outline');
            var have = {};
            pop.querySelectorAll('.zp-w-caret[data-caret]').forEach(function (el) { have[el.getAttribute('data-caret')] = 1; });
            var want = [], list = z.wb.turns();
            for (var i = 0; i < list.length; i++) if (list[i].turnId && z.wb.txHeadings(list[i].turnId)) want.push(list[i].turnId);
            var dirBadges = pop.querySelectorAll('.zp-w-item.hasx .zp-w-x');
            var numeric = 0;
            dirBadges.forEach(function (el) { var t = String(el.textContent).trim(); if (/^[0-9]+$/.test(t) || t === '40+') numeric++; });
            return { want: want.length, items: pop.querySelectorAll('.zp-w-item').length,
                     carets: Object.keys(have).length, hasx: pop.querySelectorAll('.zp-w-item.hasx').length,
                     caretCells: pop.querySelectorAll('.zp-w-caret').length,
                     badges: pop.querySelectorAll('.zp-w-item:not(.hasx) .zp-w-x').length,
                     dirBadge: dirBadges.length, dirNum: numeric,
                     missing: want.filter(function (k) { return !have[k]; }).slice(0, 3) };
          })()`);
          return caret && caret.missing.length === 0 && caret.carets === caret.want &&
            caret.hasx === caret.want && caret.caretCells === caret.items &&
            caret.badges <= caret.items - caret.want &&
            caret.dirBadge === caret.want && caret.dirNum === caret.want ? caret : false;
        }, 4000, 600);
        ok(Boolean(matched) && matched.want > 0,
          'a directory item gets caret + heading count, a prose item the inert caret + word badge',
          matched || caret);
      }
    }

    /* ---- 4. folds: real caret click, session-only, 0 persisted keys ----
     * clicking my own caret node inside my own rail (never a host control) also
     * exercises the capture listener that routes caret vs item clicks */
    const fold = await ev(`(function(){
      var pop = document.getElementById('zprism-wb-outline');
      var it = pop.querySelector('.zp-w-item:not(.cur) .zp-w-caret[data-caret]') ||
               pop.querySelector('.zp-w-caret[data-caret]');
      if (!it) return null;
      var before = pop.querySelectorAll('.zp-w-h').length;
      it.click();
      return { key: it.getAttribute('data-caret'), before: before,
               after: pop.querySelectorAll('.zp-w-h').length,
               all: document.querySelectorAll('.zp-w-h').length,
               open: window.__zprism.wb.tx().opened, shut: window.__zprism.wb.tx().shut };
    })()`);
    if (!fold) note('fold round trip', 'no caret-bearing turn in the live window');
    else {
      const grew = fold.after > fold.before;
      ok(grew || fold.after === 0, '▸/▾ toggles that turn\'s directory, rendered entirely inside the rail',
        fold);
      if (!grew) {
        note('directory expansion assertions', 'the picked turn was already expanded; toggle collapsed it',
          { before: fold.before, after: fold.after });
        /* the fallback picked the auto-expanded current turn (short session): its
         * first click must collapse it, and the second must restore auto-open */
        const reopen = await ev(`(function(){
          var pop = document.getElementById('zprism-wb-outline');
          var it = pop.querySelector('.zp-w-caret[data-caret="' + ${JSON.stringify(fold.key)} + '"]');
          var before = pop.querySelectorAll('.zp-w-h').length;
          if (it) it.click();
          return { found: !!it, before: before, after: pop.querySelectorAll('.zp-w-h').length };
        })()`);
        ok(reopen.found && reopen.after === fold.before,
          'a second click re-expands the auto-opened current turn (session-only fold round trip)', reopen);
      }
      else {
        ok(fold.all === fold.after, 'no heading row leaks outside #zprism-wb-outline',
          { all: fold.all, after: fold.after });
        await ev('window.__zprism.wb.sync(); window.__zprism.wb.outline(true);');
        const after = await ev(`(function(){
          var ls = []; for (var i = 0; i < localStorage.length; i++) ls.push(localStorage.key(i));
          return { rows: document.querySelectorAll('#zp-w-list .zp-w-h').length,
                   open: window.__zprism.wb.tx().opened, shut: window.__zprism.wb.tx().shut,
                   ls: ls.sort().join('|') };
        })()`);
        ok(after.rows > 0 && after.ls === snap.lsKeys.join('|'),
          'a manual ▸ survives a harvest re-render and costs 0 localStorage keys',
          { rows: after.rows, open: after.open, shut: after.shut, lsKeys: after.ls.split('|').length });
        const back = await ev(`(function(){
          var pop = document.getElementById('zprism-wb-outline');
          var it = pop.querySelector('.zp-w-caret[data-caret="' + ${JSON.stringify(fold.key)} + '"]');
          var before = pop.querySelectorAll('.zp-w-h').length;
          if (it) it.click();
          return { found: !!it, before: before, after: pop.querySelectorAll('.zp-w-h').length };
        })()`);
        ok(back.found && back.after < back.before,
          '▾ again folds the turn away (the fold set is the user\'s, both directions)', back);
      }
    }

    /* ---- 4b. the auto-expanded current turn is not in the user's fold set -
     * mode A opens the turn under the viewport on its own; its caret must still
     * close on the FIRST click even when the preferred non-current pick exists */
    const curFold = await ev(`(function(){
      var pop = document.getElementById('zprism-wb-outline');
      var cur = pop.querySelector('.zp-w-item.cur .zp-w-caret[data-caret]');
      if (!cur) return null;
      var rows = function () { return pop.querySelectorAll('.zp-w-h').length; };
      var before = rows();
      cur.click();
      var after1 = rows();
      var again = pop.querySelector('.zp-w-item.cur .zp-w-caret[data-caret]');
      if (again) again.click();
      return { key: cur.getAttribute('data-caret'), before: before, after1: after1, after2: rows() };
    })()`);
    if (!curFold) note('current-turn fold', 'the turn under the viewport has no headings');
    else ok(curFold.after1 === 0 && curFold.after2 === curFold.before,
      'the auto-expanded current turn folds on the first caret click and reopens on the second', curFold);

    /* ---- 5. search reveals the directory a heading matched in ---------
     * the term comes from the index, not from the rendered rail: mode A keeps
     * most turns collapsed, and the claim IS that a heading hit unfolds them */
    const probe = await ev(`(function(){
      var list = window.__zprism.wb.turns();
      for (var i = list.length - 1; i >= 0; i--) {
        var hs = list[i].turnId && window.__zprism.wb.txHeadings(list[i].turnId);
        if (!hs) continue;
        for (var j = 0; j < hs.length; j++) {
          var t = String(hs[j][1] || '').trim();
          if (t.length < 4) continue;
          var word = t.split(/[\\s，。、：:；;（）()【】\\[\\]"'、|·]+/).filter(function (w) { return w.length >= 2; })[0];
          if (!word) continue;
          var cur = document.querySelector('#zp-w-list .zp-w-item.cur .zp-w-t');
          return { key: list[i].turnId, word: word.slice(0, 12), folded: !(cur && cur.getAttribute &&
                   cur.closest('.zp-w-item').classList.contains('hasx') &&
                   cur.closest('.zp-w-item').querySelector('.zp-w-h')) };
        }
      }
      return null;
    })()`);
    if (!probe) note('heading search', 'no index heading long enough to search for');
    else {
      const searched = await ev(`(function(){
        var pop = document.getElementById('zprism-wb-outline');
        var input = pop.querySelector('#zp-w-filter');
        if (!input) return { items: -1 };
        input.value = ${JSON.stringify(probe.word)};
        input.dispatchEvent(new Event('input', { bubbles: true }));
        var want = ${JSON.stringify(probe.key)};
        var revealed = false;
        pop.querySelectorAll('.zp-w-h').forEach(function (r) { if (r.getAttribute('data-hk') === want) revealed = true; });
        var out = { items: pop.querySelectorAll('.zp-w-item').length,
                    rows: pop.querySelectorAll('.zp-w-h').length,
                    marks: pop.querySelectorAll('mark').length,
                    revealed: revealed };
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return out;
      })()`);
      ok(searched.rows >= 1 && searched.marks >= 1 && (!probe.folded || searched.revealed === true),
        'a filter that matches a heading unfolds that turn\'s directory and highlights the hit',
        { word: probe.word, fromCollapsed: probe.folded, ...searched });
    }

    /* ---- 6. the heading jump on real host markup ----------------------
     * The live claim is the DB↔DOM text join plus the landing: the picked turn's
     * row must already render that DB heading as a real h1–h4, and the jump must
     * stop on it. Deep-history mounting of an unmounted row is the pre-existing
     * turn-jump machine (module 10), covered offline against a fixture mount. */
    const target = await ev(`(function(){
      var tl = document.querySelector('[data-testid="v4-timeline"]');
      if (!tl) return { noTimeline: 1 };
      var z = window.__zprism, list = z.wb.turns();
      var norm = function (s) { return String(s || '').toLowerCase().replace(/[*_\`~[\\]()#]/g, '').replace(/\\s+/g, ' ').trim(); };
      var score = function (g, w) { return g === w ? 0 : (g.indexOf(w) === 0 || w.indexOf(g) === 0) ? 1
        : (g.indexOf(w) >= 0 || w.indexOf(g) >= 0) ? 2 : 9; };
      var ids = [];
      tl.querySelectorAll('[data-row-id]').forEach(function (r) {
        var v = parseInt(r.getAttribute('data-row-id'), 10); if (!isNaN(v)) ids.push(v);
      });
      ids.sort(function (a, b) { return a - b; });
      if (!ids.length) return null;
      var lo = ids[0], hi = ids[ids.length - 1], cur = z.wb.tx().cur;
      var out = { window: [lo, hi], cur: cur, scanned: 0, mountedTurns: 0, joined: 0,
                  joinSample: null, pick: null, near: null };
      for (var i = 0; i < list.length; i++) {
        var t = list[i], hs = t.turnId && z.wb.txHeadings(t.turnId);
        if (!hs) continue;
        out.scanned++;
        var row = tl.querySelector('[data-row-id="' + t.id + '"]');
        var dh = row ? row.querySelectorAll('h1,h2,h3,h4') : null;
        var mounted = !!(dh && dh.length);
        if (mounted) out.mountedTurns++;
        var dist = t.id < lo ? lo - t.id : (t.id > hi ? t.id - hi : 0);
        var isCur = String(t.id) === String(cur);
        if (mounted) {
          var hit = -1;
          for (var j = 0; j < hs.length; j++) {
            var want = norm(hs[j][1]);
            if (want.length < 4) continue;
            for (var k = 0; k < dh.length; k++) {
              var got = norm(dh[k].textContent);
              if (!got || score(got, want) > 2) continue;
              out.joined++;
              if (!out.joinSample) out.joinSample = { rowId: t.id, db: want.slice(0, 56), dom: got.slice(0, 56) };
              if (hit < 0 && !isCur) hit = j;
            }
          }
          if (hit >= 0 && !out.pick) {
            out.pick = { key: t.turnId, rowId: t.id, idx: hit, mounted: true, dist: 0,
                         title: String(hs[hit][1]).slice(0, 80), next: list[i + 1] ? list[i + 1].id : null };
          }
        } else if (!isCur && (!out.near || dist < out.near.dist)) {
          out.near = { key: t.turnId, rowId: t.id, idx: 0, mounted: false, dist: dist,
                       title: String(hs[0][1] || '').slice(0, 80), next: list[i + 1] ? list[i + 1].id : null };
        }
      }
      return out;
    })()`);
    if (!target || !target.scanned) {
      /* same §2 rule 7 ⑤ shape as 2b: a non-chat host view (no timeline node at
       * all) or a session with no mounted row is a missing precondition, and the
       * probe must say so instead of throwing on a null anchor */
      if (target && target.noTimeline) {
        skipDeclared('heading landing on live markup',
          'the host mounts no [data-testid="v4-timeline"] in this view',
          { session: snap.session, rows: snap.rows });
      } else if (indexed) {
        note('heading landing', 'no heading turn in the live index', target);
      } else {
        skipDeclared('heading landing on live markup',
          'the host timeline mounts no [data-row-id] turn row to land on',
          { session: snap.session, rows: snap.rows });
      }
    } else {
      /* land on a mounted heading turn when the window holds one; otherwise take the
       * nearest heading turn and let the pre-existing jump machine mount it, which is
       * exactly what a real click on a far-away turn does */
      const pick = target.pick || target.near;
      if (!pick || !pick.title) note('precise heading landing', 'no jumpable heading turn in this live session',
        { window: target.window, near: pick && { rowId: pick.rowId, dist: pick.dist } });
      else {
        const rowId = Number(pick.rowId);
        const upper = pick.next != null ? Math.max(Number(pick.next), rowId + 1) : rowId + 1;
        const want = norm(pick.title);
        const scan = `(function(){
          var tl = document.querySelector('[data-testid="v4-timeline"]');
          if (!tl) return [];
          var rows = tl.querySelectorAll('[data-row-id]'), out = [];
          for (var i = 0; i < rows.length; i++) {
            var rid = parseInt(rows[i].getAttribute('data-row-id'), 10);
            if (isNaN(rid) || rid < ${rowId} || rid > ${upper}) continue;
            rows[i].querySelectorAll('h1,h2,h3,h4').forEach(function (h) {
              out.push({ rid: rid, text: (h.textContent || '').trim().slice(0, 80),
                         pulsed: h.hasAttribute('data-zprism-pulse'),
                         top: Math.round(h.getBoundingClientRect().top - tl.getBoundingClientRect().top) });
            });
          }
          return out;
        })()`;
        const hit = (h) => score(norm(h.text), want) <= 2;
        await ev(`window.__zprism.wb.txJump(${JSON.stringify(pick.key)}, ${Number(pick.idx)})`);
        const rowUp = await waitFor(async () => {
          const r = await ev(`(function(){ var tl = document.querySelector('[data-testid="v4-timeline"]');
            var el = tl.querySelector('[data-row-id="' + ${rowId} + '"]');
            return el ? { heads: el.querySelectorAll('h1,h2,h3,h4').length,
                           top: Math.round(el.getBoundingClientRect().top - tl.getBoundingClientRect().top) } : false; })()`);
          return r || false;
        }, pick.mounted ? 4000 : 12000, 400);
        if (!rowUp) note('precise heading landing', 'the host virtualizer did not mount that turn within 12s',
          { rowId, dist: pick.dist, window: target.window });
        else {
          const landed = await waitFor(async () => {
            const found = await ev(scan);
            if (!Array.isArray(found) || !found.length) return false;
            return found.some((h) => hit(h) && (h.pulsed === true || Math.abs(h.top - 14) <= 40)) ? found : false;
          }, 12000, 300);
          ok(Array.isArray(landed), 'a heading jump lands on that heading in the real pane',
            { title: pick.title, rowId, wasMounted: pick.mounted,
              saw: landed === false ? 'no landing within 12s' : (landed || []).filter(hit).slice(0, 2) });
          if (Array.isArray(landed)) {
            /* the join, proved on the turn we landed on and across the same row range the
             * chase scanned: a turn spans several host rows (prompt + answer), so its
             * headings are not confined to the prompt row */
            const dbHeads = await ev(`(function(){
              var hs = window.__zprism.wb.txHeadings(${JSON.stringify(pick.key)}) || [];
              return hs.map(function (x) { return String(x[1] || ''); });
            })()`);
            const domTexts = (Array.isArray(landed) ? landed : []).map((h) => h.text);
            const joined = dbHeads.filter((t) => domTexts.some((g) => score(norm(g), norm(t)) <= 2)).length;
            ok(domTexts.length > 0 && joined >= 1,
              'the jumped turn\'s DB headings really are host <h1..h4> inside its own row range (text join)',
              { db: dbHeads.length, dom: domTexts.length, joined, rowId,
                title: norm(pick.title).slice(0, 40), domSample: domTexts.slice(0, 3) });
          }
          /* the pane belongs to the user: a wheel/pointer/key event inside the hold
           * window makes any movement theirs, not the payload's re-scroll defect */
          await ev(`(function(){
            window.__zpHold = 0;
            window.__zpHoldOff = function () { window.__zpHold++; };
            window.addEventListener('wheel', window.__zpHoldOff, { passive: true, capture: true });
            window.addEventListener('pointerdown', window.__zpHoldOff, true);
            window.addEventListener('keydown', window.__zpHoldOff, true);
            return 1;
          })()`);
          await sleep(1200); // the host's own settle-align, if still queued, fires here
          const after = await ev(`(function(){
            var tl = document.querySelector('[data-testid="v4-timeline"]');
            var r = { heads: ${scan}, pending: window.__zprism.wb.tx().pending,
                      top: tl ? Math.round(tl.scrollTop) : null, touched: window.__zpHold || 0 };
            window.removeEventListener('wheel', window.__zpHoldOff, true);
            window.removeEventListener('pointerdown', window.__zpHoldOff, true);
            window.removeEventListener('keydown', window.__zpHoldOff, true);
            delete window.__zpHoldOff;
            delete window.__zpHold;
            return r;
          })()`);
          const mine = ((after && after.heads) || []).filter(hit);
          if (after && after.touched > 0) note('the landing holds',
            'the user interacted with the pane during the hold window',
            { touched: after.touched, pending: after.pending, top: after.top });
          else ok(after && after.pending === false && mine.length > 0 && mine.some((h) => Math.abs(h.top - 14) <= 60),
            'the landing holds: the turn jump cannot re-scroll off the heading afterwards',
            after === undefined ? 'probe failed'
              : { pending: after.pending, mine: mine.slice(0, 2), others: (after.heads || []).length });
          ok((await ev('(function(){ var p = document.getElementById("zprism-wb-outline"); return p.style.display !== "block"; })()')) === true,
            'the rail closed itself on the jump (a jump is a commit)');
        }
      }
    }

    /* ---- 7. the live gateway keeps the /transcript contract -----------
     * evalJson never awaits an async IIFE (§2 rule 5), so these fetch probes go
     * through awaitPromise. The token is deliberately absent from
     * __zprism.omni.meta() (only baseUrl is published); the page's own restored
     * copy in localStorage is the only in-page source, and it never leaves. */
    const ct = await evAsync(`
      var m = window.__zprism.omni.meta();
      var tok = '';
      try { tok = (JSON.parse(localStorage.getItem('__zprism-omni-meta') || '{}')).token || ''; } catch (e) {}
      var h = { 'X-ZPrism-Token': tok, 'Content-Type': 'application/json' };
      var sid = ${JSON.stringify(String(snap.session))};
      var out = { hasToken: tok.length > 8 };
      out.getMethod = (await fetch(m.baseUrl + '/transcript', { headers: h })).status;
      out.noToken = (await fetch(m.baseUrl + '/transcript', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: '{}' })).status;
      if (!out.hasToken) return out;
      out.badSession = (await fetch(m.baseUrl + '/transcript', { method: 'POST', headers: h,
        body: JSON.stringify({ session: 'sess_bad', ids: ['msg_x'] }) })).status;
      out.tooManyIds = (await fetch(m.baseUrl + '/transcript', { method: 'POST', headers: h,
        body: JSON.stringify({ session: sid, ids: Array.from({ length: 700 }, function () { return 'msg_deadbeef0'; }) }) })).status;
      var r = await fetch(m.baseUrl + '/transcript', { method: 'POST', headers: h,
        body: JSON.stringify({ session: sid, ids: ['msg_does_not_exist_01'] }) });
      var b = await r.json().catch(function () { return null; });
      out.okShape = r.status === 200 && !!b && b.ok === true && Array.isArray(b.turns) && b.turns.length === 0;
      return out;
    `);
    if (ct && ct.__err) ok(false, 'live /transcript contract probes', ct.__err);
    else {
      ok(ct.getMethod === 405 && ct.noToken === 401, 'live /transcript: GET 405 and a token-less POST is refused (401)', ct);
      if (!ct.hasToken) note('live /transcript validation codes', 'no restored gateway token in the page');
      else if (!sessOk) skipDeclared('live /transcript validation codes',
        `getSessionId() answers "${snap.session || '(none)'}" — the gateway has no committed session to accept`,
        { session: snap.session, rows: snap.rows });
      else ok(ct.badSession >= 400 && ct.badSession !== 401 && ct.tooManyIds === 400 && ct.okShape === true,
        'live /transcript: bad session / oversized id list rejected, empty index well-formed', ct);
    }
  } finally {
    /* ---- 8. restore exactly as found ---------------------------------- */
    await ev(`(function(){
      var tl = document.querySelector('[data-testid="v4-timeline"]');
      if (tl && ${JSON.stringify(String(snap.scroll))} !== 'null') tl.scrollTop = ${Number(snap.scroll)};
      window.__zprism.wb.txBust();
      window.__zprism.wb.outline(${snap.open ? 'true' : 'false'});
      return 1;
    })()`);
    await c.evalJson(`try { delete window.__zprismTestLease; } catch (e) { window.__zprismTestLease = undefined; }`);
    const clean = await ev('window.__zprismTestLease === undefined');
    ok(clean === true, 'lease released and pane restored to the as-found scroll/rail state');
    await c.close();
  }
  console.log(`\nuitest-v24: ${pass} pass, ${fail} fail, ${skip} skip`);
  return fail ? 1 : 0;
}

process.exitCode = await main();
