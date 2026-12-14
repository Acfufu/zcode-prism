#!/usr/bin/env node
// hud-i18n-quota-test.mjs — v0.12.0 HUD + context vial bilingual (EN/ZH) &
// quota counter mode (used count-up / remaining count-down) + v0.12.2 hide→
// gem-pebble affordance offline verification.
// Runs in Headless Chrome with zero touch on live ZCode.
// Usage: node app/tools/hud-i18n-quota-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, chmodSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../cdp.mjs';
import { OmniGateway } from '../omni.mjs';
import { chromeHeadlessArgs, devToolsPortMatch, findChrome, isCiEnvironment, rmRf, waitForFixtureDocument, waitForPageTarget } from './find-chrome.mjs';
import { virtualClock, virtualClockAdvance, virtualClockClean, virtualClockHolds, virtualClockRestore, virtualClockRestored } from './virtual-clock.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 10_000, stepMs = 100) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

const chromePath = findChrome();
if (!chromePath) {
  if (isCiEnvironment()) {
    ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  console.log('SKIP: headless Chrome binary not found');
  process.exit(0);
}

console.log('HUD bilingual & quota counter mode (headless Chrome):');

const SID = 'sess_i18n1234-1111-2222-3333-444444444444';
const profile = mkdtempSync(join(tmpdir(), 'zprism-i18n-chrome-'));
let portHttp = 0;
const srv = createServer((req, res) => {
  const html = `<!doctype html><html class="dark"><body>
<div id="root"></div>
<button data-testid="chat-model-select-trigger" aria-label="GLM-5.3-Flash 最高">GLM-5.3-Flash 最高</button>
<div data-workspace-shell="true">
  <section data-workspace-conversation-frame="true">
    <div data-testid="v4-session-pane-workspace-main" data-session-id="${SID}" data-session-lifecycle="ready">
      <div data-testid="v4-timeline"></div>
      <div data-testid="v4-composer"></div>
    </div>
  </section>
</div>
</body></html>`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', () => { portHttp = srv.address().port; r(); }));

const chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
  `http://127.0.0.1:${portHttp}/index.html`,
]), { stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
chrome.stderr.on('data', (chunk) => { stderr += chunk; });

const now = Date.now();
const SAMPLE_DATA = {
  quota: {
    fiveHour: { used: 1700, limit: 2000, resetAt: now + 106 * 60_000 },
    weekly: { used: 7900, limit: 10000, resetAt: now + 494 * 60_000 },
    mcp: { used: 0, limit: 1000, refreshAt: now + 26 * 3600_000 },
  },
  reset: {
    fiveHour: 1,
    weekly: 3,
    total: 4,
    nearestExpireAt: new Date('2026-12-21T23:59:00+08:00').getTime(),
    fiveHourNearestExpireAt: new Date('2026-12-10T18:00:00+08:00').getTime(),
    weeklyNearestExpireAt: new Date('2026-12-21T23:59:00+08:00').getTime(),
  },
  usage: {
    requests: 1197,
    tokensIn: 126_400_000,
    tokensOut: 846_300,
    cacheRead: 122_100_000,
    cacheWrite: 0,
    models: [
      { model: 'GLM-5.3-Flash', count: 879 },
      { model: 'GLM-5.3', count: 318 },
    ],
  },
  ctx: {
    sessionId: SID,
    model: 'GLM-5.3-Flash',
    input: 120_000,
    output: 12_000,
    cacheRead: 110_000,
    cacheWrite: 1_500,
    tokens: 132_000,
    capacity: 1_048_576,
    at: now,
    compacted: false,
  },
  speed: {
    sessionId: SID,
    sessionAvgTps: 68.4,
    lastTps: 72.1,
    lastTtftMs: 1200,
    sampleCount: 4,
    subagentTokens: 42_800,
    subagentActive: true,
  },
};

try {
  let cdpPort = 0;
  const ready = await waitFor(() => {
    const m = devToolsPortMatch(profile, stderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, 25_000, 100);
  ok(ready, 'headless Chrome booted with synthetic page', ready ? '' : stderr.slice(-200));

  const target = await waitForPageTarget(listTargets, cdpPort, { urlIncludes: `127.0.0.1:${portHttp}` });
  if (!target) throw new Error(`no page target on cdp ${cdpPort} (stderr tail: ${stderr.slice(-200)})`);
  const c = new CdpClient(target.webSocketDebuggerUrl);
  await c.connect();
  const ev = (expr) => c.evalJson(expr);
  ok(Boolean(await waitForFixtureDocument(c, `127.0.0.1:${portHttp}`, '[data-session-id]')), 'fixture document committed before boot injection');

  await ev(BOOT_SRC);
  ok(await waitFor(async () => (await ev('Boolean(window.__zprism && window.__zprism.setLang && window.__zprism.setData)')).value === true), 'boot.js mounts the HUD API before the first data push');
  await ev(`window.__zprism.setData(${JSON.stringify(SAMPLE_DATA)})`);
  await sleep(100);

  // 1. Default state: EN + used (count-up)
  {
    const r = (await ev(`(function(){
      var qRow = function(k){
        var el = document.querySelector('#zp-body [data-zp-quota-kind="' + k + '"]');
        if (!el) return null;
        return {
          mode: el.getAttribute('data-zp-quota-mode'),
          lab: el.querySelector('.zp-lab span:first-child').firstChild.textContent.trim(),
          val: el.querySelector('.zp-val').textContent.trim(),
          bar: el.querySelector('.zp-fill').style.width,
          sub: el.querySelector('.zp-sub') ? el.querySelector('.zp-sub').textContent.trim() : null
        };
      };
      return {
        lang: window.__zprism.getLang(),
        qmode: window.__zprism.getQuotaMode(),
        r5h: qRow('5h'),
        rwk: qRow('week'),
        rmcp: qRow('mcp'),
        speedVal: document.querySelector('#zp-speed .zp-val')?.textContent,
        effLab: document.querySelector('#zp-eff .zp-eff-lab')?.textContent,
        age: document.getElementById('zp-age')?.textContent,
        pillWkTitle: document.getElementById('zp-reset-week')?.title
      };
    })()`)).value;

    ok(r.lang === 'en' && r.qmode === 'used', 'defaults to EN + used (count-up)', r);
    ok(
      r.r5h?.lab === '5H' && r.r5h?.val === '1.7K/2.0K' && r.r5h?.bar === '85%' && /^reset /.test(r.r5h?.sub || '') &&
      r.rwk?.lab === 'WEEK' && r.rwk?.val === '7.9K/10.0K' && r.rwk?.bar === '79%' &&
      r.rmcp?.lab === 'MCP DAY' && r.rmcp?.val === '0/1.0K' && r.rmcp?.bar === '0%' && /^reset /.test(r.rmcp?.sub || ''),
      'EN count-up renders used/limit, fill %, and reset countdowns (incl. MCP refreshAt)',
      { r5h: r.r5h, rwk: r.rwk, rmcp: r.rmcp },
    );
    ok(
      r.speedVal === '68.4 t/s · TTFT 1.2s' && r.effLab === 'EFFORT' && r.age === 'sync now' &&
      /Weekly reset card ×3/.test(r.pillWkTitle || ''),
      'EN HUD speed, effort, sync age, and reset-card tooltip match contract',
      { speedVal: r.speedVal, effLab: r.effLab, age: r.age, pillWkTitle: r.pillWkTitle },
    );
  }

  // 2. Native settings page card: fixture mounts the host settings-page DOM,
  //    card attaches at the appearance wrap tail, controls drive real setters
  const SETTINGS_FIXTURE = `(function(){
    var old = document.getElementById('fixture-settings-page');
    if (old) old.remove();
    var pg = document.createElement('div');
    pg.id = 'fixture-settings-page';
    pg.setAttribute('data-testid', 'settings-page');
    pg.innerHTML =
      '<aside><nav>' +
      '<button data-testid="settings-section-nav-general">General</button>' +
      '<button data-testid="settings-section-nav-appearance" aria-current="page">Appearance</button>' +
      '</nav></aside>' +
      '<section><main><div class="mx-auto">' +
      '<div data-slot="card">host appearance card</div>' +
      '</div></main></section>';
    document.body.appendChild(pg);
    return 'fixture-on';
  })()`;
  const SETTINGS_FIXTURE_OFF = `(function(){
    var old = document.getElementById('fixture-settings-page');
    if (old) old.remove();
    ['zprism-settings-card', 'zprism-settings-style'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.remove();
    });
    return 'fixture-off';
  })()`;
  /* settings-card control driver (C mixed layout): selects keep <select>
   * inside the container; seg/dual rows are button groups — click the
   * matching button and return the container's data-value */
  const fireSetting = (id, v) => `(function(){
    var c = document.getElementById('${id}');
    if (!c) return 'no-control';
    var sel = c.tagName === 'SELECT' ? c : c.querySelector('select');
    if (sel) {
      var setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, '${v}');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return c.getAttribute('data-value');
    }
    var btn = c.querySelector('button[data-v="${v}"]');
    if (!btn) return 'no-option';
    btn.click();
    return c.getAttribute('data-value');
  })()`;
  {
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    const mounted = (await ev(`(function(){
      var card = document.getElementById('zprism-settings-card');
      if (!card) return { present: false };
      return {
        present: true,
        inWrap: !!card.closest('#fixture-settings-page main > div'),
        hostCardBefore: !!card.previousElementSibling,
        scopeDarkOpts: document.querySelectorAll('#zp-sc-th-dark option').length,
        expectScopeOpts: window.__zprism.themes.length + 1,
        scopeDarkVal: document.getElementById('zp-sc-th-dark').getAttribute('data-value'),
        quotaVal: document.getElementById('zp-sc-quota').getAttribute('data-value'),
        langVal: document.getElementById('zp-sc-lang').getAttribute('data-value'),
        folded: card.classList.contains('zp-sc-folded'),
        styleAttached: !!document.getElementById('zprism-settings-style')
      };
    })()`)).value;
    ok(
      mounted.present && mounted.inWrap && mounted.hostCardBefore &&
      mounted.scopeDarkOpts === mounted.expectScopeOpts &&
      mounted.scopeDarkVal === 'prism' && mounted.quotaVal === 'used' && mounted.langVal === 'en' &&
      !mounted.folded && mounted.styleAttached,
      'settings card mounts at the appearance wrap tail with synced theme/quota/lang controls (default unfolded)',
      mounted,
    );

    // Switch count-down via the card control; HUD rows must re-render live
    const selVal = (await ev(fireSetting('zp-sc-quota', 'remaining'))).value;
    const rem = (await ev(`(function(){
      var qRow = function(k){
        var el = document.querySelector('#zp-body [data-zp-quota-kind="' + k + '"]');
        return el ? {
          mode: el.getAttribute('data-zp-quota-mode'),
          val: el.querySelector('.zp-val').textContent.trim(),
          bar: el.querySelector('.zp-fill').style.width
        } : null;
      };
      return {
        api: window.__zprism.getQuotaMode(),
        ls: localStorage.getItem('__zprism-quota-mode'),
        cardVal: document.getElementById('zp-sc-quota').getAttribute('data-value'),
        r5h: qRow('5h'),
        rwk: qRow('week'),
        rmcp: qRow('mcp')
      };
    })()`)).value;
    ok(
      selVal === 'remaining' && rem.api === 'remaining' && rem.ls === 'remaining' && rem.cardVal === 'remaining' &&
      rem.r5h?.val === '15% · 300/2.0K' && rem.r5h?.bar === '15%' &&
      rem.rwk?.val === '21% · 2.1K/10.0K' && rem.rwk?.bar === '21%' &&
      rem.rmcp?.val === '100% · 1.0K/1.0K' && rem.rmcp?.bar === '100%',
      'card quota select drives count-down mode: LS + HUD rows re-render live (15%, 21%, 100%)',
      rem,
    );

    // Dark-scope theme change must apply the scope without clobbering other controls
    const themeSet = (await ev(fireSetting('zp-sc-th-dark', 'forest'))).value;
    const th = (await ev(`({
      scopes: window.__zprism.getScopes(),
      rootAttr: document.documentElement.getAttribute('data-zprism-theme'),
      quotaVal: document.getElementById('zp-sc-quota').getAttribute('data-value'),
      langVal: document.getElementById('zp-sc-lang').getAttribute('data-value')
    })`)).value;
    ok(
      themeSet === 'forest' && th.scopes.dark === 'forest' &&
      th.quotaVal === 'remaining' && th.langVal === 'en',
      'dark scope select applies the theme and leaves quota/lang controls untouched',
      th,
    );

    // Fold: header click collapses + persists; refresh() must not fight it
    await ev(`document.querySelector('#zprism-settings-card .zp-sc-head').click()`);
    const folded = (await ev(`({
      folded: document.getElementById('zprism-settings-card').classList.contains('zp-sc-folded'),
      ls: localStorage.getItem('__zprism-settings-open'),
      afterRefresh: (function(){ window.__zprism.settings.refresh(); return document.getElementById('zprism-settings-card').classList.contains('zp-sc-folded'); })()
    })`)).value;
    ok(folded.folded && folded.ls === '0' && folded.afterRefresh, 'card fold persists to LS and survives a refresh sync', folded);
    await ev(`localStorage.removeItem('__zprism-settings-open')`);

    // Unmount symmetry: fixture teardown removes card + style
    await ev(SETTINGS_FIXTURE_OFF);
    const gone = (await ev(`({
      card: !!document.getElementById('zprism-settings-card'),
      style: !!document.getElementById('zprism-settings-style'),
      fixture: !!document.getElementById('fixture-settings-page')
    })`)).value;
    ok(!gone.card && !gone.style && !gone.fixture, 'fixture teardown removes card, style, and fixture cleanly', gone);
  }

  // 3. Edge cases in count-down mode: over-limit clamps to 0%, zero-limit avoids bogus %
  {
    const edgeData = {
      ...SAMPLE_DATA,
      quota: {
        fiveHour: { used: 2500, limit: 2000, resetAt: now + 60_000 },
        weekly: { used: 0, limit: 0, resetAt: now + 60_000 },
      },
    };
    await ev(`window.__zprism.setData(${JSON.stringify(edgeData)})`);
    const edge = (await ev(`({
      overVal: document.querySelector('#zp-body [data-zp-quota-kind="5h"] .zp-val')?.textContent,
      overBar: document.querySelector('#zp-body [data-zp-quota-kind="5h"] .zp-fill')?.style.width,
      zeroVal: document.querySelector('#zp-body [data-zp-quota-kind="week"] .zp-val')?.textContent,
      zeroBar: document.querySelector('#zp-body [data-zp-quota-kind="week"] .zp-fill')?.style.width
    })`)).value;
    ok(
      edge.overVal === '0% · 0/2.0K' && edge.overBar === '0%' &&
      edge.zeroVal === '0/0' && edge.zeroBar === '0%',
      'count-down clamps over-limit to 0% and handles zero-limit gracefully',
      edge,
    );
    await ev(`window.__zprism.setData(${JSON.stringify(SAMPLE_DATA)})`);
  }

  // 4. Open vial popover, then switch ZH via the settings card -> HUD + card + vial pop live-update!
  {
    await ev(SETTINGS_FIXTURE);
    await ev('window.__zprism.settings.mount()');
    await ev('document.getElementById("zp-vd-ring").click()');
    await sleep(80);
    // Open vial pop directly so both card and vial pop are visible simultaneously
    await ev('document.getElementById("zprism-vial-pop").style.display = "block"; window.__zprism.setLang("en");');
    const beforePop = (await ev('document.getElementById("zprism-vial-pop").textContent')).value;
    ok(beforePop.includes('Context window') && beforePop.includes('CTX') && beforePop.includes('official usage console ↗'), 'vial popover renders English in EN mode', beforePop);

    await ev(fireSetting('zp-sc-lang', 'zh'));
    const zh = (await ev(`(function(){
      var pop = document.getElementById('zprism-vial-pop');
      var hud = document.getElementById('zprism-hud');
      var card = document.getElementById('zprism-settings-card');
      var engBtn = document.querySelector('#zp-sc-eng button[aria-pressed="true"]');
      return {
        lang: window.__zprism.getLang(),
        ls: localStorage.getItem('__zprism-lang'),
        cardText: card ? card.textContent : '',
        cardLang: card ? card._zpLang : null,
        engLabel: engBtn ? engBtn.textContent : null,
        gearTitle: document.getElementById('zp-gear')?.title,
        hudText: document.getElementById('zp-body')?.textContent,
        pillWkTitle: document.getElementById('zp-reset-week')?.title,
        ringTitle: document.getElementById('zp-vd-ring')?.title,
        popText: pop.textContent,
        dotTitle: pop.querySelector('.zp-v-dot')?.title
      };
    })()`)).value;

    ok(
      zh.lang === 'zh' && zh.ls === 'zh' && zh.cardLang === 'zh' &&
      zh.gearTitle === '设置' &&
      zh.cardText.includes('深色') && zh.cardText.includes('浅色') &&
      zh.cardText.includes('原生') && zh.cardText.includes('棱镜') &&
      zh.cardText.includes('森林') && zh.cardText.includes('余烬') &&
      zh.engLabel === '机翻' &&
      zh.cardText.includes('正计') && zh.cardText.includes('倒计') &&
      zh.cardText.includes('语言') && zh.cardText.includes('隐藏面板'),
      'switching 中文 via the card rebuilds its labels and fully localizes card + HUD header',
      { lang: zh.lang, cardLang: zh.cardLang, engLabel: zh.engLabel, gearTitle: zh.gearTitle },
    );

    // Simulate a legacy v0.11.1 unguarded timer overwriting #zp-age with English "sync 23s ago"
    await ev('document.getElementById("zp-age").textContent = "sync 23s ago"');
    await sleep(30);
    const guardedAge = (await ev('document.getElementById("zp-age").textContent')).value;
    ok(
      !/^sync /.test(guardedAge || '') && /(刚刚同步|秒前同步)/.test(guardedAge || ''),
      'stale pre-upgrade English sync timer overwrite is immediately restored to ZH',
      guardedAge,
    );
    ok(
      zh.hudText.includes('5小时') && zh.hudText.includes('每周') && zh.hudText.includes('MCP 今日') &&
      zh.hudText.includes('后重置') && zh.hudText.includes('今日') && zh.hudText.includes('输入 ') &&
      zh.hudText.includes('输出 ') && zh.hudText.includes('缓存 ') && zh.hudText.includes('次') &&
      zh.hudText.includes('速度') && zh.hudText.includes('首字 ') && zh.hudText.includes('思考强度') &&
      zh.hudText.includes('刚刚同步') && /周重置卡 3 张/.test(zh.pillWkTitle || ''),
      'ZH mode localizes all HUD stats rows, speed, effort, age, and reset pill tooltip',
      { hudText: zh.hudText, pillWkTitle: zh.pillWkTitle },
    );
    ok(
      /^上下文 /.test(zh.ringTitle || '') &&
      zh.popText.includes('上下文窗口') && zh.popText.includes('已用') && zh.popText.includes('剩余') &&
      zh.popText.includes('缓存') && zh.popText.includes('当前模型') && zh.popText.includes('额度') &&
      zh.popText.includes('趋势') && zh.popText.includes('平均速度') && zh.popText.includes('上轮速度') &&
      zh.popText.includes('首字延迟') && zh.popText.includes('子代理') &&
      zh.popText.includes('官方用量控制台 ↗') && zh.dotTitle === '子代理运行中',
      'ZH mode live-updates open vial popover and dock tooltip completely',
      { ringTitle: zh.ringTitle, popText: zh.popText, dotTitle: zh.dotTitle },
    );
    await ev(SETTINGS_FIXTURE_OFF);
  }

  // 5. Empty draft & compacted vial states in ZH and EN
  {
    await ev(`window.__zprism.setContext(${JSON.stringify({ sessionId: 'draft', empty: true, compacted: false, tokens: 0, capacity: 0 })})`);
    await ev('document.getElementById("zprism-vial-pop").style.display = "block"; window.__zprism.setLang("zh");');
    const draftZh = (await ev(`({ title: document.getElementById('zp-vd-ring')?.title, pop: document.getElementById('zprism-vial-pop')?.textContent })`)).value;
    ok(
      draftZh.title === '当前会话暂无已完成轮次' &&
      draftZh.pop.includes('上下文窗口') && draftZh.pop.includes('会话') && draftZh.pop.includes('草稿') &&
      draftZh.pop.includes('当前会话暂无已完成轮次') && draftZh.pop.includes('跟随当前会话 · 容量可配置') &&
      draftZh.pop.includes('官方用量控制台 ↗'),
      'empty draft vial popover matches two-column structure in ZH',
      draftZh,
    );

    await ev(`window.__zprism.setContext(${JSON.stringify({ sessionId: SID, empty: true, compacted: true, tokens: 0, capacity: 0 })})`);
    await ev('window.__zprism.setLang("zh")');
    const compZh = (await ev(`({ title: document.getElementById('zp-vd-ring')?.title, pop: document.getElementById('zprism-vial-pop')?.textContent })`)).value;
    ok(
      compZh.title === '上下文已压缩 · 下轮对话刷新' && compZh.pop.includes('已压缩 · 下一轮对话后刷新水位'),
      'compacted empty vial state localizes in ZH',
      compZh,
    );
  }

  // 6. Invalid inputs ignored, aliases normalized
  {
    const apiRes = (await ev(`({
      badLang: window.__zprism.setLang('fr'),
      badMode: window.__zprism.setQuotaMode('bogus'),
      aliasEn: window.__zprism.setLang('en-US'),
      aliasUsed: window.__zprism.setQuotaMode('正计'),
      aliasZh: window.__zprism.setLang('zh-CN'),
      aliasRem: window.__zprism.setQuotaMode('倒计')
    })`)).value;
    ok(
      apiRes.badLang === 'zh' && apiRes.badMode === 'remaining' &&
      apiRes.aliasEn === 'en' && apiRes.aliasUsed === 'used' &&
      apiRes.aliasZh === 'zh' && apiRes.aliasRem === 'remaining',
      'setLang/setQuotaMode ignore invalid values and normalize aliases',
      apiRes,
    );
  }

  // 7. Persistence across page reload (localStorage -> fresh boot).
  // Page.reload can be deferred past a fixed sleep on a busy runner: boot then
  // lands on the OLD document and the reload evaporates it right after. Gate
  // on a pre-reload stamp disappearing (cross-document proof) instead.
  {
    await ev('window.__zpReloadGate = (Date.now() + Math.random()).toString(); null');
    await c.send('Page.reload');
    ok(await waitFor(async () => ((await ev('!window.__zpReloadGate && document.readyState !== "loading" && Boolean(document.body)')).value === true), 10_000, 60), 'reload landed on a fresh document before boot re-injection');
    await ev(BOOT_SRC);
    await ev(`window.__zprism.setData(${JSON.stringify(SAMPLE_DATA)})`);
    const persisted = (await ev(`({
      lang: window.__zprism.getLang(),
      qmode: window.__zprism.getQuotaMode(),
      r5hLab: document.querySelector('#zp-body [data-zp-quota-kind="5h"] .zp-lab span:first-child')?.firstChild?.textContent?.trim(),
      r5hVal: document.querySelector('#zp-body [data-zp-quota-kind="5h"] .zp-val')?.textContent?.trim(),
      r5hBar: document.querySelector('#zp-body [data-zp-quota-kind="5h"] .zp-fill')?.style.width
    })`)).value;
    ok(
      persisted.lang === 'zh' && persisted.qmode === 'remaining' &&
      persisted.r5hLab === '5小时' && persisted.r5hVal === '15% · 300/2.0K' && persisted.r5hBar === '15%',
      'ZH + count-down preferences persist across reload via localStorage',
      persisted,
    );
  }

  // 8. Hide → gem pebble affordance: class not display:none, visible way back
  {
    // API hide: zp-hidden class + LS, body collapsed, gem/dot still visible
    await ev('window.__zprism.hide()');
    const hidden = (await ev(`(function(){
      var hud = document.getElementById('zprism-hud');
      var gem = hud.querySelector('.zp-gem');
      var dot = hud.querySelector('.zp-dot');
      var gemR = gem.getBoundingClientRect();
      return {
        cls: hud.classList.contains('zp-hidden'),
        display: hud.style.display,
        ls: localStorage.getItem('__zprism-hud-hidden'),
        bodyHidden: getComputedStyle(hud.querySelector('.zp-body')).display === 'none',
        brandHidden: getComputedStyle(hud.querySelector('.zp-brand')).display === 'none',
        gemVisible: gemR.width > 0 && gemR.height > 0,
        dotVisible: dot.getBoundingClientRect().width > 0,
        w: hud.getBoundingClientRect().width,
        h: hud.getBoundingClientRect().height,
        op: Number(getComputedStyle(hud).opacity),
        title: hud.title
      };
    })()`)).value;
    ok(
      hidden.cls && hidden.display === '' && hidden.ls === '1' &&
      hidden.bodyHidden && hidden.brandHidden && hidden.gemVisible && hidden.dotVisible &&
      /* 60/30 were tuned on macOS text metrics. Windows renders the pebble's
       * glyphs a couple of px wider (measured 61.5 x 23 on win-arm64), which is
       * still unambiguously "collapsed" against the expanded HUD, so the bounds
       * stay loose enough not to encode a font stack. */
      hidden.w < 80 && hidden.h < 40 && hidden.op >= 0.5 && hidden.title === '唤回面板',
      'hide() collapses HUD to a visible gem pebble (class-based, LS kept, opacity ≥0.5, ZH title)',
      hidden,
    );

    // Clean click (no drag) on the pebble head restores the HUD
    await ev(`(function(){
      var head = document.getElementById('zp-head');
      var r = head.getBoundingClientRect();
      var opts = { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0,
        clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
      head.dispatchEvent(new PointerEvent('pointerdown', opts));
      head.dispatchEvent(new PointerEvent('pointerup', opts));
      return 'clicked';
    })()`);
    const shown = (await ev(`({
      cls: document.getElementById('zprism-hud').classList.contains('zp-hidden'),
      ls: localStorage.getItem('__zprism-hud-hidden'),
      bodyVisible: getComputedStyle(document.querySelector('#zprism-hud .zp-body')).display !== 'none',
      title: document.getElementById('zprism-hud').title
    })`)).value;
    ok(
      !shown.cls && shown.ls === null && shown.bodyVisible && shown.title === '',
      'clean click on the pebble restores the HUD and clears the hidden flag',
      shown,
    );

    // Gear jump flow: while HUD is pebbled, HUD ⚙ steers to the host settings
    // page (fixture) and mounts + expands + flashes the PRISM card. The float
    // panel is retired: #zp-panel must never come back.
    await ev('window.__zprism.hide(); window.__zprism.vial.open();');
    await ev(SETTINGS_FIXTURE);
    await ev(`localStorage.setItem('__zprism-settings-open', '0')`); // start folded
    const openRet = (await ev('window.__zprism.settings.open()')).value;
    let jump = null;
    await waitFor(async () => {
      jump = (await ev(`(function(){
        var card = document.getElementById('zprism-settings-card');
        return {
          panelGone: !document.getElementById('zp-panel'),
          cardMounted: !!card,
          cardInFixture: !!(card && card.closest('#fixture-settings-page main > div')),
          unfolded: !!(card && !card.classList.contains('zp-sc-folded')),
          lsRestored: localStorage.getItem('__zprism-settings-open'),
          flash: !!(card && card.classList.contains('zp-sc-flash')),
          hudStillPebbled: document.getElementById('zprism-hud').classList.contains('zp-hidden')
        };
      })()`)).value;
      return jump.unfolded && jump.flash;
    }, 3000, 100);
    ok(
      openRet === 'ok' && jump && jump.panelGone &&
      jump.cardMounted && jump.cardInFixture && jump.unfolded &&
      jump.lsRestored === '1' && jump.hudStillPebbled,
      'HUD gear opens the native settings flow: card mounts in the appearance wrap, unfolds (LS restored) and flashes while HUD stays pebbled',
      { openRet, jump },
    );
    // With neither the settings page nor the host entry button present the
    // gear degrades gracefully
    await ev(SETTINGS_FIXTURE_OFF);
    const noEntry = (await ev('window.__zprism.settings.open()')).value;
    ok(noEntry === 'no-entry', 'gear jump without settings page or entry button reports no-entry instead of throwing', noEntry);
    await ev('window.__zprism.setQuotaMode("remaining")');

    // Boot-time restore: LS='1' survives a fresh boot as the pebble (not display:none).
    // Unmount first — re-evaling the same version would short-circuit at touch().
    await ev('try { delete window.__zprism; } catch (e) {} ["zprism-hud","zprism-hud-style","zprism-vial","zprism-vial-pop","zprism-vial-dock","zprism-vial-style"].forEach(function(id){ var el = document.getElementById(id); if (el) el.remove(); }); "unmounted"');
    await ev('localStorage.setItem("__zprism-hud-hidden", "1")');
    await ev(BOOT_SRC);
    const bootHidden = (await ev(`(function(){
      var hud = document.getElementById('zprism-hud');
      return {
        cls: hud.classList.contains('zp-hidden'),
        display: hud.style.display,
        gemVisible: hud.querySelector('.zp-gem').getBoundingClientRect().width > 0
      };
    })()`)).value;
    ok(
      bootHidden.cls && bootHidden.display === '' && bootHidden.gemVisible,
      'fresh boot with hidden flag mounts as the pebble, never invisible',
      bootHidden,
    );
    await ev('window.__zprism.show()');
  }

  // 9. Phase B (v0.14.1): Vial Bezier sparkline + hover crosshair + cache anomaly pill + Omni external open-with
  {
    // GH runners point %TEMP% at the 8.3 short-name directory (RUNNER~1):
    // the '~' is not in the payload's path regex char class ([\w.@+\-]),
    // so a sample path under %TEMP% never matches OMNI_ABS_PATH_RE and the
    // context menu never builds. Fixture paths must live under the real
    // profile (USERPROFILE — long name, no '~'), and realpathSync.native is
    // still applied because the gateway's vetFile expands via the libuv
    // binding (fs.promises.realpath) whose spelling can differ from the
    // input (nodejs/node#50019).
    const realHome = process.env.USERPROFILE || process.env.HOME || tmpdir();
    const phaseBDir = realpathSync.native(mkdtempSync(join(realHome, 'zprism-hud-phaseb-')));
    const fakeApps = join(phaseBDir, 'Apps');
    // Windows has no POSIX exec bit (mode & 0o111 is always 0), so the whole
    // whitelist would collapse to Ghostty there. The production rule stays the
    // mode bit; on that host the suite injects the equivalent predicate.
    const execOpts = process.platform === 'win32' ? { isExecutable: () => true } : {};
    const mkCli = (bundle, cli) => {
      const full = join(fakeApps, bundle, cli);
      mkdirSync(join(full, '..'), { recursive: true });
      writeFileSync(full, '#!/bin/sh\nexit 0\n');
      chmodSync(full, 0o755);
    };
    mkCli('Cursor.app', 'Contents/Resources/app/bin/cursor');
    mkCli('Visual Studio Code.app', 'Contents/Resources/app/bin/code');
    mkCli('Zed.app', 'Contents/MacOS/cli');
    mkCli('Windsurf.app', 'Contents/Resources/app/bin/windsurf');
    mkCli('IntelliJ IDEA.app', 'Contents/MacOS/idea'); // 5th editor -> capped at 4 in menu
    mkdirSync(join(fakeApps, 'Ghostty.app', 'Contents'), { recursive: true });
    const sampleFile = join(phaseBDir, 'demo.ts');
    writeFileSync(sampleFile, 'export const x = 1;\n');
    const realSample = realpathSync.native(sampleFile);

    const spawns = [];
    const gwPb = new OmniGateway({
      openWith: {
        appsDirs: [fakeApps],
        platform: 'darwin',
        noCache: true,
        spawnImpl: (command, args, opts) => {
          spawns.push({ command, args, opts });
          return { on() {}, unref() {} };
        },
        ...execOpts,
      },
    });
    const gwPbInfo = await gwPb.start();
    try {
      await ev(`window.__zprism.setContext(${JSON.stringify({
        sessionId: SID, model: 'GLM-5.4', input: 100000, output: 1200,
        cacheRead: 0, cacheWrite: 500, tokens: 101200, capacity: 1048576, at: now,
      })})`);
      await ev(`window.__zprism.setSpeed(${JSON.stringify({
        sessionId: SID,
        sessionAvgTps: 64.0,
        lastTps: 70.5,
        lastTtftMs: 900,
        peakTps: 78.2,
        recent: [
          { idx: 1, tps: 55.0, out: 300, ttftMs: 1100, ts: now - 30_000 },
          { idx: 2, tps: 62.5, out: 400, ttftMs: 850, ts: now - 20_000 },
          { idx: 3, tps: 78.2, out: 500, ttftMs: 700, ts: now - 10_000 },
          { idx: 4, tps: 70.5, out: 450, ttftMs: 900, ts: now },
        ],
        cacheAnomaly: { kind: 'cleared', prevHit: 82, curHit: 0, gapSec: 42 },
        sampleCount: 4,
        subagentTokens: 0,
        subagentActive: false,
      })})`);
      await ev('window.__zprism.setLang("zh"); document.getElementById("zp-vd-ring").click(); document.querySelector("#zprism-vial-pop .zp-vc-tab[data-vtab=trend]").click();');
      await sleep(80);

      const sparkZh = (await ev(`(function(){
        var pop = document.getElementById('zprism-vial-pop');
        var svg = pop.querySelector('#zp-v-spark-svg');
        var warn = pop.querySelector('#zp-v-cache-warn');
        var peak = pop.querySelector('[data-zp-metric="peak-tps"] .zp-val');
        return {
          hasSvg: !!svg,
          vb: svg ? svg.getAttribute('viewBox') : null,
          par: svg ? svg.getAttribute('preserveAspectRatio') : null,
          hasAvg: !!pop.querySelector('#zp-v-avg-line'),
          hasLastDot: !!pop.querySelector('.zp-v-lastdot'),
          peak: peak ? peak.textContent : null,
          warnText: warn ? warn.textContent : null,
          warnTitle: warn ? warn.title : null,
          warnColor: warn ? getComputedStyle(warn).color : null,
        };
      })()`)).value;
      ok(
        sparkZh.hasSvg && sparkZh.vb === '0 0 240 48' && sparkZh.par === 'xMidYMid meet' &&
        sparkZh.hasAvg && sparkZh.hasLastDot && sparkZh.peak === '78.2 t/s' &&
        /82→0%/.test(sparkZh.warnText || '') && /缓存清空 82% → 0% · 间隔 42s/.test(sparkZh.warnTitle || ''),
        'vial popover renders 240x48 Bezier sparkline, peak TPS, and ZH cache anomaly pill',
        sparkZh,
      );

      // Hover crosshair readout with xMidYMid meet coordinate mapping
      const hoverRes = (await ev(`(function(){
        var svg = document.getElementById('zp-v-spark-svg');
        var r = svg.getBoundingClientRect();
        svg.dispatchEvent(new MouseEvent('mousemove', {
          bubbles: true,
          clientX: r.left + r.width * 0.66,
          clientY: r.top + r.height * 0.5,
        }));
        var xh = document.getElementById('zp-v-xhair');
        var info = document.getElementById('zp-v-spark-info');
        var during = { shown: xh.style.display !== 'none', info: info.textContent };
        svg.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
        var after = { hidden: xh.style.display === 'none', info: info.textContent };
        return { during: during, after: after };
      })()`)).value;
      ok(
        hoverRes && hoverRes.during.shown && /#3 · 78\.2 t\/s · 首字 700ms/.test(hoverRes.during.info) &&
        hoverRes.after.hidden && /近 4 轮/.test(hoverRes.after.info),
        'sparkline hover crosshair displays #idx / tok/s / TTFT and resets on mouseleave',
        hoverRes,
      );

      // 1 sample hides the sparkline (no direction to draw)
      await ev(`window.__zprism.setSpeed(${JSON.stringify({
        sessionId: SID, sessionAvgTps: 64.0, lastTps: 70.5, lastTtftMs: 900,
        recent: [{ idx: 1, tps: 60, out: 100, ttftMs: 500, ts: now }],
        cacheAnomaly: null, sampleCount: 1, subagentTokens: 0, subagentActive: false,
      })})`);
      const noSpark = (await ev('({ chart: !!document.getElementById("zp-v-spark-svg"), warn: !!document.getElementById("zp-v-cache-warn") })')).value;
      ok(!noSpark.chart && !noSpark.warn, 'sparkline hidden when recent < 2 (single sample) and warn hidden when cacheAnomaly is null', noSpark);

      // 2 samples draw a degenerate straight segment (fresh sessions/VMs hold
      // 1–2 valid samples through their first turns — the old >=3 gate left
      // the trend tab blank long past the point of feeling broken)
      await ev(`window.__zprism.setSpeed(${JSON.stringify({
        sessionId: SID, sessionAvgTps: 64.0, lastTps: 70.5, lastTtftMs: 900,
        recent: [{ idx: 1, tps: 60, out: 100, ttftMs: 500, ts: now }, { idx: 2, tps: 68, out: 120, ttftMs: 400, ts: now }],
        cacheAnomaly: null, sampleCount: 2, subagentTokens: 0, subagentActive: false,
      })})`);
      const twoSpark = (await ev('(function(){ var svg = document.getElementById("zp-v-spark-svg"); if (!svg) return null; var d = svg.querySelector(".zp-v-line").getAttribute("d"); return { segs: (d.match(/C/g) || []).length, lines: (d.match(/L/g) || []).length, hasDot: !!svg.querySelector(".zp-v-lastdot"), d: d }; })()')).value;
      ok(twoSpark && twoSpark.segs === 0 && twoSpark.lines === 1 && twoSpark.hasDot &&
        /^M6\.00,[\d.]+ L234\.00,[\d.]+$/.test(twoSpark.d),
        '2-sample sparkline draws a true straight segment (no bezier bend) with end dot', twoSpark);

      // cache tab: 2 hit-bearing samples likewise render the hit sparkline as a
      // straight segment (same vialBezierPath shared by 08h)
      await ev(`window.__zprism.setSpeed(${JSON.stringify({
        sessionId: SID, sessionAvgTps: 64.0, lastTps: 70.5, lastTtftMs: 900,
        recent: [{ idx: 1, tps: 60, out: 100, ttftMs: 500, ts: now, hit: 0.97 }, { idx: 2, tps: 68, out: 120, ttftMs: 400, ts: now, hit: 0.98 }],
        cacheAnomaly: null, sampleCount: 2, subagentTokens: 0, subagentActive: false,
      })})`);
      await ev('document.querySelector("#zprism-vial-pop .zp-vc-tab[data-vtab=cache]").click()');
      await sleep(60);
      const twoHit = (await ev('(function(){ var pane = document.querySelector("#zprism-vial-pop .zp-vc-cachetab"); var svg = pane && pane.querySelector("#zp-v-hit-svg"); if (!svg) return null; var d = svg.querySelector(".zp-v-line").getAttribute("d"); return { segs: (d.match(/C/g) || []).length, lines: (d.match(/L/g) || []).length, d: d }; })()')).value;
      ok(twoHit && twoHit.segs === 0 && twoHit.lines === 1 && /^M6\.00,[\d.]+ L234\.00,[\d.]+$/.test(twoHit.d),
        'cache-tab hit sparkline draws a straight segment from 2 hit-bearing samples', twoHit);
      await ev('document.querySelector("#zprism-vial-pop .zp-vc-tab[data-vtab=trend]").click()');
      await sleep(60);

      // Upstream-aligned: no external mini vial; in-toolbar telemetry dock + card-internal vial/bar toggle
      await ev(`(function(){
        var c = document.querySelector('[data-testid="v4-composer"]');
        if (c) {
          c.style.cssText = 'position:fixed;left:80px;bottom:40px;width:560px;height:64px;display:flex;align-items:flex-end;padding:8px;box-sizing:border-box';
          c.innerHTML =
            '<div class="group/toolbar" style="display:flex;align-items:center;width:100%;height:28px">' +
              '<div style="flex:1;display:flex;align-items:center"><div style="width:120px;height:28px"></div></div>' +
              '<div style="display:flex;align-items:center;gap:6px">' +
                '<button data-testid="chat-context-usage-trigger" aria-label="上下文已用 10,000 / 总量 272,000" style="width:28px;height:28px"></button>' +
                '<button data-testid="chat-model-select-trigger" style="width:100px;height:28px">GLM</button>' +
              '</div>' +
            '</div>';
        }
        window.__zprism.vial.place();
      })()`);
      const dockInfo = (await ev(`(function(){
        var comp = document.querySelector('[data-testid="v4-composer"]');
        var trig = comp.querySelector('[data-testid="chat-context-usage-trigger"]');
        var dock = document.getElementById('zprism-vial-dock');
        var ring = document.getElementById('zp-vd-ring');
        var pop = document.getElementById('zprism-vial-pop');
        var colL = pop.querySelector('.zp-vc-l');
        var tog = document.getElementById('zp-vc-vialtoggle');
        var cr = comp.getBoundingClientRect();
        var tr = trig.getBoundingClientRect();
        var dr = dock.getBoundingClientRect();
        var noExtVial = document.getElementById('zprism-vial') === null;
        if (pop.style.display !== 'block') ring.click();
        var beforeMode = pop.getAttribute('data-zp-vial-mode');
        var beforeW = Math.round(pop.getBoundingClientRect().width);
        var beforeColL = getComputedStyle(colL).display !== 'none';
        var beforeLabel = tog.textContent.trim();
        tog.click();
        var afterBarMode = pop.getAttribute('data-zp-vial-mode');
        var afterBarW = Math.round(pop.getBoundingClientRect().width);
        var afterBarColL = getComputedStyle(colL).display === 'none';
        var afterBarLabel = tog.textContent.trim();
        var barLs = localStorage.getItem('__zprism-vial-mode');
        var barRunning = window.__zprism.vial.state() ? window.__zprism.vial.state().running : null;
        tog.click();
        var afterVialMode = pop.getAttribute('data-zp-vial-mode');
        var afterVialW = Math.round(pop.getBoundingClientRect().width);
        var afterVialColL = getComputedStyle(colL).display !== 'none';
        var afterVialLabel = tog.textContent.trim();
        var vialLs = localStorage.getItem('__zprism-vial-mode');
        window.__zprism.setLang('en');
        var enVialLabel = tog.textContent.trim();
        tog.click();
        var enBarLabel = tog.textContent.trim();
        tog.click();
        window.__zprism.setLang('zh');
        return {
          dockShown: dock && getComputedStyle(dock).display === 'flex',
          inBar: dock && dock.classList.contains('zp-vd-inbar'),
          noDupSvg: ring ? !ring.querySelector('svg') : false,
          leftOfNative: dr.right <= tr.left && dr.left >= cr.left,
          noExtVial: noExtVial,
          ringText: ring ? ring.textContent.trim() : null,
          beforeMode: beforeMode, beforeW: beforeW, beforeColL: beforeColL, beforeLabel: beforeLabel,
          afterBarMode: afterBarMode, afterBarW: afterBarW, afterBarColL: afterBarColL, afterBarLabel: afterBarLabel,
          barLs: barLs, barRunning: barRunning,
          afterVialMode: afterVialMode, afterVialW: afterVialW, afterVialColL: afterVialColL, afterVialLabel: afterVialLabel,
          vialLs: vialLs,
          enVialLabel: enVialLabel, enBarLabel: enBarLabel
        };
      })()`)).value;
      ok(
        dockInfo.dockShown && dockInfo.inBar && dockInfo.noDupSvg && dockInfo.leftOfNative &&
        dockInfo.noExtVial && /^\d+%$/.test(dockInfo.ringText || '') &&
        dockInfo.beforeMode === 'vial' && dockInfo.beforeW === 476 && dockInfo.beforeColL && dockInfo.beforeLabel === '实体试管' &&
        dockInfo.afterBarMode === 'bar' && dockInfo.afterBarW === 344 && dockInfo.afterBarColL && dockInfo.afterBarLabel === '极简长条' &&
        dockInfo.barLs === 'bar' && dockInfo.barRunning === false &&
        dockInfo.afterVialMode === 'vial' && dockInfo.afterVialW === 476 && dockInfo.afterVialColL && dockInfo.afterVialLabel === '实体试管' &&
        dockInfo.vialLs === null && dockInfo.enVialLabel === 'Vial' && dockInfo.enBarLabel === 'Bar',
        'upstream-aligned: no external mini vial, toolbar pill left of native ring, and popover toggle switches card vial ↔ slim bar (476px ↔ 344px)',
        dockInfo,
      );

      // Omni external open-with integration in Headless Chrome
      await ev('document.getElementById("zprism-vial-pop").style.display = "none"');
      await ev(`window.__zprism.omni.setMeta(${JSON.stringify({ baseUrl: gwPbInfo.baseUrl, token: gwPbInfo.token })})`);
      await waitFor(async () => ((await ev('window.__zprism.omni.apps().length')).value || 0) === 6, 5_000, 50);
      const appsFromUi = (await ev('window.__zprism.omni.apps()')).value;
      ok(Array.isArray(appsFromUi) && appsFromUi.length === 6 && appsFromUi[0].id === 'cursor',
        'boot.js fetches /open-with/apps on omniSetMeta without exposing local paths', appsFromUi);

      await ev(`(function(){
        var conv = document.querySelector('[data-testid="conversation"]') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'zp-pb-conv' }));
        conv.setAttribute('data-testid', 'conversation');
        var p = document.createElement('p');
        p.id = 'zp-pb-link';
        p.style.cssText = 'position:fixed;left:320px;top:120px;margin:0;font:14px/1.6 monospace';
        p.textContent = 'Check ' + ${JSON.stringify(sampleFile)} + ':42:7 please.';
        conv.appendChild(p);
        window.__zprism.omni.scan();
      })()`);
      await sleep(80);
      const pt = (await ev(`(function(){
        var p = document.getElementById('zp-pb-link');
        var tn = p.firstChild;
        var idx = tn.nodeValue.indexOf(${JSON.stringify(sampleFile)});
        var r = document.createRange();
        r.setStart(tn, idx + 1);
        r.setEnd(tn, idx + 6);
        var rc = r.getBoundingClientRect();
        return { x: Math.round(rc.left + rc.width / 2), y: Math.round(rc.top + rc.height / 2) };
      })()`)).value;
      await ev(`document.elementFromPoint(${pt.x}, ${pt.y}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${pt.x}, clientY: ${pt.y} }))`);
      await sleep(80);
      const menuInfo = (await ev(`(function(){
        var m = document.getElementById('zprism-omni-menu');
        if (!m) return null;
        return {
          hdr: m.querySelector('.zp-omni-hdr')?.textContent || null,
          labels: Array.from(m.querySelectorAll('.zp-omni-item span:last-child')).map(function (s) { return s.textContent; }),
        };
      })()`)).value;
      ok(
        menuInfo && menuInfo.hdr === '用外部工具打开' &&
        menuInfo.labels.some((l) => l === 'Cursor :42:7') &&
        menuInfo.labels.some((l) => l === 'Ghostty 终端') &&
        !menuInfo.labels.some((l) => /IntelliJ/.test(l)),
        'context menu appends compact external-tools group (<=4 editors + 1 terminal) with :line:col',
        menuInfo,
      );
      await ev(`(function(){
        var rows = document.querySelectorAll('#zprism-omni-menu .zp-omni-item');
        for (var i = 0; i < rows.length; i++) {
          if (rows[i].textContent.indexOf('Cursor :42:7') >= 0) { rows[i].click(); break; }
        }
      })()`);
      const spawned = await waitFor(() => spawns.length === 1, 5_000, 50);
      ok(
        spawned && spawns[0].args[0] === '-g' && spawns[0].args[1] === `${realSample}:42:7`,
        'clicking external editor item invokes POST /open-with with header token and line:col',
        spawns,
      );
    } finally {
      await gwPb.stop();
      rmRf(phaseBDir);
    }
  }

  // 10. Reset-badge hover popover: expiry timestamp + live 1s countdown + multi-card + bilingual + resilience
  {
    const t0 = Date.now();
    const exp5hSoon = t0 + 95_000; // ~1m 35s (<1h -> destructive urgency color)
    const expWk1 = t0 + 5 * 3600_000 + 20_000; // ~5h (<24h -> warning)
    const expWk2 = t0 + 3 * 86400_000 + 4 * 3600_000; // >3d -> brand
    const expWk3 = t0 + 7 * 86400_000;
    const resetFixture = {
      fiveHour: 1,
      weekly: 3,
      total: 4,
      nearestExpireAt: exp5hSoon,
      fiveHourNearestExpireAt: exp5hSoon,
      weeklyNearestExpireAt: expWk1,
      fiveHourExpireAts: [exp5hSoon],
      weeklyExpireAts: [expWk1, expWk2, expWk3],
    };
    await ev(`window.__zprism.setLang('en'); window.__zprism.setData(${JSON.stringify({ ...SAMPLE_DATA, reset: resetFixture })})`);
    await sleep(60);

    // 10a. Hover 5H reset pill -> popover opens with exact expiry + countdown; native title suppressed
    const t1 = (await ev(`(function(){
      var p5 = document.getElementById('zp-reset-5h');
      var origTitle = p5.getAttribute('title');
      p5.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
      var tip = document.getElementById('zprism-reset-tip');
      var cs = tip ? getComputedStyle(tip) : null;
      return {
        origTitle: origTitle,
        suppressedTitle: p5.getAttribute('title'),
        owned: tip ? tip.getAttribute('data-zprism-owned') : null,
        display: tip ? tip.style.display : null,
        pe: cs ? cs.pointerEvents : null,
        text: tip ? tip.textContent : '',
        cd: tip ? tip.querySelector('[data-zp-rt="countdown"]')?.textContent : null,
        exp: tip ? tip.querySelector('[data-zp-rt="expire"]')?.textContent : null
      };
    })()`)).value;
    ok(
      Boolean(t1.origTitle) && t1.suppressedTitle === '' &&
      t1.owned === '1' && t1.display === 'block' && t1.pe === 'none' &&
      t1.text.includes('5H RESET CARD') && t1.text.includes('×1') &&
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t1.exp || '') &&
      /^1m \d{2}s$/.test(t1.cd || ''),
      'hovering 5H reset pill shows owned popover with exact expiry & countdown while suppressing native title',
      t1,
    );

    // 10b. Wait >1s -> live countdown ticks down
    await sleep(1250);
    const t2Cd = (await ev(`document.querySelector('#zprism-reset-tip [data-zp-rt="countdown"]')?.textContent`)).value;
    const parseMs = (s) => {
      const m = /^(\d+)m (\d+)s$/.exec(s || '');
      return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
    };
    ok(
      t2Cd !== t1.cd && parseMs(t2Cd) >= 0 && parseMs(t2Cd) < parseMs(t1.cd),
      'reset-card hover countdown ticks down live every second',
      { before: t1.cd, after: t2Cd },
    );

    // 10c. Switch hover to WEEK pill -> restores 5H title, shows multi-card list
    const wkHover = (await ev(`(function(){
      var p5 = document.getElementById('zp-reset-5h');
      var pw = document.getElementById('zp-reset-week');
      p5.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, cancelable: true, relatedTarget: pw }));
      pw.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, relatedTarget: p5 }));
      var tip = document.getElementById('zprism-reset-tip');
      return {
        p5TitleRestored: p5.getAttribute('title'),
        pwTitleSuppressed: pw.getAttribute('title'),
        text: tip ? tip.textContent : '',
        listRows: tip ? tip.querySelectorAll('.zp-rt-list .zp-rt-row').length : 0
      };
    })()`)).value;
    ok(
      /5H reset card ×1/.test(wkHover.p5TitleRestored || '') &&
      wkHover.pwTitleSuppressed === '' &&
      wkHover.text.includes('WEEKLY RESET CARD') && wkHover.text.includes('×3') &&
      wkHover.text.includes('all cards') && wkHover.listRows === 3,
      'moving hover to WEEK pill restores 5H title and renders multi-card breakdown list (3 rows)',
      wkHover,
    );

    // 10d. Live language switch while hovered repaints popover in ZH & re-binds rebuilt pill
    await ev(`window.__zprism.setLang('zh')`);
    const zhTip = (await ev(`(function(){
      var pw = document.getElementById('zp-reset-week');
      var tip = document.getElementById('zprism-reset-tip');
      return {
        display: tip ? tip.style.display : null,
        pwTitleSuppressed: pw ? pw.getAttribute('title') : null,
        text: tip ? tip.textContent : '',
        cd: tip ? tip.querySelector('[data-zp-rt="countdown"]')?.textContent : null
      };
    })()`)).value;
    ok(
      zhTip.display === 'block' && zhTip.pwTitleSuppressed === '' &&
      zhTip.text.includes('周重置卡') && zhTip.text.includes('3 张') &&
      zhTip.text.includes('最近过期') && zhTip.text.includes('全部重置卡') &&
      /时\d{2}分\d{2}秒/.test(zhTip.cd || ''),
      'setLang("zh") while hovered re-binds rebuilt pill and localizes popover + countdown live',
      zhTip,
    );

    // 10e. Expired & no-expiry fallbacks + clearing reset hides popover cleanly
    await ev(`window.__zprism.setReset(${JSON.stringify({ fiveHour: 0, weekly: 1, total: 1, nearestExpireAt: Date.now() - 2000, fiveHourNearestExpireAt: null, weeklyNearestExpireAt: Date.now() - 2000 })})`);
    const expState = (await ev(`document.querySelector('#zprism-reset-tip [data-zp-rt="countdown"]')?.textContent`)).value;
    await ev(`window.__zprism.setReset(${JSON.stringify({ fiveHour: 0, weekly: 1, total: 1, nearestExpireAt: null, fiveHourNearestExpireAt: null, weeklyNearestExpireAt: null })})`);
    const noExpState = (await ev(`document.querySelector('#zprism-reset-tip [data-zp-rt="expire"]')?.textContent`)).value;
    await ev(`window.__zprism.setReset(null)`);
    const goneDisp = (await ev(`document.getElementById('zprism-reset-tip')?.style.display`)).value;
    ok(
      expState === '已过期' && noExpState === '无过期时间' && goneDisp === 'none',
      'popover handles expired, no-expiry, and auto-hides when reset cards clear',
      { expState, noExpState, goneDisp },
    );

    // 10f. Viewport top-edge placement flips below pill + mouseout hides and restores title
    await ev(`window.__zprism.setReset(${JSON.stringify(resetFixture)})`);
    const edgeRes = (await ev(`(function(){
      var hud = document.getElementById('zprism-hud');
      hud.style.top = '6px';
      hud.style.bottom = 'auto';
      var p5 = document.getElementById('zp-reset-5h');
      p5.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
      var tip = document.getElementById('zprism-reset-tip');
      var pr = p5.getBoundingClientRect();
      var tr = tip.getBoundingClientRect();
      p5.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, cancelable: true, relatedTarget: document.body }));
      return {
        flippedBelow: tr.top >= pr.bottom,
        inViewport: tr.left >= 0 && tr.right <= window.innerWidth && tr.top >= 0 && tr.bottom <= window.innerHeight,
        hiddenAfterLeave: tip.style.display === 'none',
        restoredTitle: p5.getAttribute('title')
      };
    })()`)).value;
    ok(
      edgeRes.flippedBelow && edgeRes.inViewport && edgeRes.hiddenAfterLeave &&
      /5小时重置卡 1 张/.test(edgeRes.restoredTitle || ''),
      'popover flips below pill near top viewport edge, hides on mouseout, and restores pill title',
      edgeRes,
    );
  }

  // 11. Model selector credit-point / legacy badges, provider filter, boundary match & promo expiry
  {
    const readPanelBadges = () => ev(`(function(){
      var panel = document.querySelector('[data-testid="composer-model-panel"]');
      if (!panel) return [];
      return [].slice.call(panel.querySelectorAll('[role="option"]')).map(function(row){
        var b = row.querySelector('[data-zprism-peak]');
        return {
          testid: row.getAttribute('data-testid'),
          badge: b ? b.textContent : null,
          period: b ? b.getAttribute('data-zp-period') : null,
          title: b ? b.title : null
        };
      });
    })()`);
    await ev(`(function(){
      var p = document.createElement('div');
      p.setAttribute('data-testid', 'composer-model-panel');
      var rows = [
        ['chat-model-select-item-custom:account%3Abigmodel-individual-coding-plan:GLM-5.4', 'GLM-5.4'],
        ['chat-model-select-item-custom:account%3Abigmodel-individual-coding-plan:GLM-5.3', 'GLM-5.3'],
        ['chat-model-select-item-custom:account%3Abigmodel-individual-coding-plan:GLM-5.3-Flash', 'GLM-5.3-Flash'],
        ['chat-model-select-item-custom:account%3Abigmodel-individual-coding-plan:GLM-5.3-FlashX', 'GLM-5.3-FlashX'],
        ['chat-model-select-item-custom:bigmodel-api:GLM-5.3', 'GLM-5.3'],
        ['chat-model-select-item-custom:account%3Abigmodel-individual-coding-plan:GLM-5.2', 'GLM-5.2']
      ];
      rows.forEach(function(r){
        var d = document.createElement('div');
        d.setAttribute('role', 'option');
        d.setAttribute('data-testid', r[0]);
        var s = document.createElement('span');
        s.textContent = r[1];
        d.appendChild(s);
        p.appendChild(d);
      });
      document.body.appendChild(p);
    })()`);

    const tOffPromo = new Date('2026-12-03T13:59:00+08:00').getTime();
    const tPeakPromo = new Date('2026-12-03T14:30:00+08:00').getTime();
    const tOffPost = new Date('2026-12-25T13:59:00+08:00').getTime();

    await ev(`window.__zprism.setData(${JSON.stringify({ ...SAMPLE_DATA, quota: { ...SAMPLE_DATA.quota, limitType: 'CREDIT_LIMIT' } })})`);
    await ev(`window.__zprism.peak.configure({ enabled: true, nowMs: ${tOffPromo} })`);
    const offCredits = (await readPanelBadges()).value;
    const byId = (arr, pat) => arr.find((x) => pat.test(x.testid || ''));
    ok(
      byId(offCredits, /:GLM-5\.4$/)?.badge === '2.3/8' &&
      /缓存 0\.55/.test(byId(offCredits, /:GLM-5\.4$/)?.title || '') &&
      byId(offCredits, /coding-plan:GLM-5\.3$/)?.badge === '3.45/12' &&
      byId(offCredits, /:GLM-5\.3-Flash$/)?.badge === '0.58/2' &&
      /限时5折/.test(byId(offCredits, /:GLM-5\.3-Flash$/)?.title || '') &&
      byId(offCredits, /:GLM-5\.3-FlashX$/)?.badge === null &&
      byId(offCredits, /bigmodel-api:GLM-5\.3$/)?.badge === null &&
      byId(offCredits, /:GLM-5\.2$/)?.badge === null,
      'CREDIT_LIMIT off-peak renders compact 2-number credit pills, full tooltip, and skips FlashX/5.2/bigmodel-api',
      offCredits,
    );

    await ev(`window.__zprism.peak.configure({ nowMs: ${tPeakPromo} })`);
    const peakCredits = (await readPanelBadges()).value;
    ok(
      byId(peakCredits, /:GLM-5\.4$/)?.badge === '4.6/16' &&
      byId(peakCredits, /:GLM-5\.4$/)?.period === 'peak' &&
      byId(peakCredits, /coding-plan:GLM-5\.3$/)?.badge === '6.9/24' &&
      byId(peakCredits, /:GLM-5\.3-Flash$/)?.badge === '1.15/4',
      'CREDIT_LIMIT peak flips badges live to 4.6/16, 6.9/24, 1.15/4',
      peakCredits,
    );

    await ev(`window.__zprism.peak.configure({ nowMs: ${tOffPost} })`);
    const postCredits = (await readPanelBadges()).value;
    ok(
      byId(postCredits, /:GLM-5\.3-Flash$/)?.badge === '1.15/4' &&
      !/限时5折/.test(byId(postCredits, /:GLM-5\.3-Flash$/)?.title || ''),
      'Flash promo expires automatically on 2026-12-25 (0.58/2 -> 1.15/4)',
      postCredits,
    );

    await ev(`window.__zprism.peak.configure({ nowMs: ${tOffPromo} })`);
    await ev(`window.__zprism.setData(${JSON.stringify({ ...SAMPLE_DATA, quota: { ...SAMPLE_DATA.quota, limitType: 'TOKENS_LIMIT' } })})`);
    const legacyRows = (await readPanelBadges()).value;
    ok(
      byId(legacyRows, /:GLM-5\.4$/)?.badge === '0.67×' &&
      byId(legacyRows, /coding-plan:GLM-5\.3$/)?.badge === '1.00×' &&
      byId(legacyRows, /:GLM-5\.3-Flash$/)?.badge === '0.20×',
      'setData with legacy limitType (TOKENS_LIMIT) switches open panel live to V2 multipliers',
      legacyRows,
    );

    await ev(`(function(){ var p = document.querySelector('[data-testid="composer-model-panel"]'); if (p) p.remove(); window.__zprism.peak.configure({ nowMs: null, limitType: null }); })()`);
  }

  // 12. Manual quota refresh (docs/design-quota-manual-refresh.md): header ↻,
  //     open-time access pull, spinner → ✓ flash, 5s throttle, 15s failure
  //     cooldown, config switch / paused hiding.
  {
    const refHits = [];
    let refFail = false;
    const gwRef = new OmniGateway({
      openWith: false,
      quotaRefresh: async (mode) => {
        refHits.push(mode);
        await sleep(250); // keep the spinner observable
        if (refFail) throw new Error('boom');
        return { ok: true, refreshed: true };
      },
    });
    const refInfo = await gwRef.start();
    try {
      await ev(`window.__zprism.setLang('en')`);
      await ev(`window.__zprism.omni.setMeta(${JSON.stringify({ baseUrl: refInfo.baseUrl, token: refInfo.token })})`);

      // open through the API so the access pull fires exactly once
      await ev('window.__zprism.vial.close()');
      refHits.length = 0;
      await ev('window.__zprism.vial.open()');
      await waitFor(async () => refHits.length === 1, 3000, 50);
      ok(refHits.length === 1 && refHits[0] === 'access',
        'opening the popover fires one access pull (the 60s freshness window is the daemon\'s call)', refHits);

      const btn0 = (await ev(`(function(){
        var btn = document.getElementById('zp-vc-refresh');
        var gear = document.getElementById('zp-vc-gear');
        return btn ? {
          exists: true, text: btn.textContent, title: btn.title, hidden: btn.hidden,
          inTools: btn.parentElement === gear.parentElement && btn.nextElementSibling === gear,
          toolCount: btn.parentElement.querySelectorAll('button').length
        } : { exists: false };
      })()`)).value;
      ok(btn0.exists && btn0.text === '↻' && btn0.title === 'Refresh quota & reset cards now' &&
         !btn0.hidden && btn0.inTools && btn0.toolCount === 3,
        '↻ sits in the popover header tools next to ⚙ (idle: ↻ + EN tooltip)', btn0);

      await ev(`window.__zprism.setLang('zh')`);
      const btnZh = (await ev(`(function(){ var b = document.getElementById('zp-vc-refresh'); return { text: b.textContent, title: b.title }; })()`)).value;
      ok(btnZh.text === '↻' && btnZh.title === '立即刷新额度与重置卡',
        'the ↻ tooltip follows the language switch', btnZh);
      await ev(`window.__zprism.setLang('en')`);

      await sleep(350); // let the access request settle
      refHits.length = 0;
      const busy = (await ev(`(function(){
        var b = document.getElementById('zp-vc-refresh');
        b.click();
        return { loading: b.classList.contains('loading'), text: b.textContent, title: b.title };
      })()`)).value;
      ok(busy.loading && busy.title === 'Refreshing quota…',
        'a click enters the spinner state immediately', busy);

      await waitFor(async () => ((await ev('document.getElementById("zp-vc-refresh").textContent')).value === '✓'), 3000, 40);
      const done = (await ev(`(function(){
        var b = document.getElementById('zp-vc-refresh');
        return { text: b.textContent, title: b.title, ok: b.classList.contains('ok') };
      })()`)).value;
      ok(done.text === '✓' && done.ok && done.title === 'Quota refreshed' &&
         refHits.length === 1 && refHits[0] === 'force',
        'a successful force refresh flashes ✓ for 1s', { done, refHits });

      await sleep(1200);
      const idle = (await ev(`(function(){
        var b = document.getElementById('zp-vc-refresh');
        return { text: b.textContent, title: b.title, ok: b.classList.contains('ok'), loading: b.classList.contains('loading') };
      })()`)).value;
      ok(idle.text === '↻' && !idle.ok && !idle.loading && idle.title === 'Refresh quota & reset cards now',
        'the ✓ flash reverts to the idle ↻', idle);

      await ev('document.getElementById("zp-vc-refresh").click()');
      await sleep(400);
      ok(refHits.length === 1, 'clicks inside the 5s throttle window never reach the daemon', refHits);

      // failure path after the throttle window expires
      await sleep(3700);
      refFail = true;
      refHits.length = 0;
      await ev('document.getElementById("zp-vc-refresh").click()');
      await waitFor(async () => (await ev('document.getElementById("zp-vc-refresh").classList.contains("fail")')).value === true, 3000, 40);
      const failed = (await ev(`(function(){
        var b = document.getElementById('zp-vc-refresh');
        return { text: b.textContent, title: b.title, fail: b.classList.contains('fail') };
      })()`)).value;
      ok(failed.fail && failed.text === '↻' && failed.title === 'Refresh failed — try again in a moment' &&
         refHits.length === 1,
        'a failed force refresh shows the warning-tinted ↻ + failure tooltip (no toast)', { failed, refHits });

      await ev('document.getElementById("zp-vc-refresh").click()');
      await sleep(400);
      ok(refHits.length === 1, 'the 15s failure cooldown blocks immediate retries', refHits);

      // config switch + paused snapshot hide the button
      await ev(`window.__zprism.config.setSnapshot({ quotaRefresh: 'off' })`);
      await ev(`window.__zprism.setData(window.__zprism.data)`);
      const offState = (await ev(`(function(){
        var b = document.getElementById('zp-vc-refresh');
        return { hidden: b.hidden, display: getComputedStyle(b).display };
      })()`)).value;
      ok(offState.hidden && offState.display === 'none', 'quotaRefresh=off hides the ↻ button', offState);

      await ev(`window.__zprism.config.setSnapshot({ quotaRefresh: 'on', paused: false })`);
      await ev(`window.__zprism.setData(window.__zprism.data)`);
      const onState = (await ev(`(function(){
        var b = document.getElementById('zp-vc-refresh');
        return { hidden: b.hidden, display: getComputedStyle(b).display };
      })()`)).value;
      ok(!onState.hidden && onState.display !== 'none', 'quotaRefresh=on restores the button', onState);

      await ev(`window.__zprism.config.setSnapshot({ quotaRefresh: 'on', paused: true })`);
      await ev(`window.__zprism.setData(window.__zprism.data)`);
      const pausedHidden = (await ev('document.getElementById("zp-vc-refresh").hidden')).value;
      ok(pausedHidden === true, 'a paused snapshot hides the ↻ button too', pausedHidden);
      await ev(`window.__zprism.config.setSnapshot({ quotaRefresh: 'on', paused: false })`);
      await ev(`window.__zprism.setData(window.__zprism.data)`);
    } finally {
      await gwRef.stop();
    }
  }

  // 12b. Q3: the ↻ feedback follows the round's disposition, never the HTTP 200.
  //      A shifted page clock (real timers untouched) walks the 5s throttle and
  //      15s cooldown without sleeping through them.
  {
    let verdict = { disposition: 'cached' };
    const dispHits = [];
    const gwDisp = new OmniGateway({
      openWith: false,
      quotaRefresh: async (mode) => {
        dispHits.push(mode);
        await sleep(60);
        const out = { ok: true };
        if (verdict.rawRefreshed !== undefined) out.refreshed = verdict.rawRefreshed;
        if (verdict.disposition !== null) out.disposition = verdict.disposition;
        out.refreshId = 'r-' + dispHits.length;
        return out;
      },
    });
    const dispInfo = await gwDisp.start();
    const dispState = async () => (await ev(`(function(){
      var b = document.getElementById('zp-vc-refresh');
      return { text: b.textContent, title: b.title, ok: b.classList.contains('ok'),
        fail: b.classList.contains('fail'), loading: b.classList.contains('loading') };
    })()`)).value;
    const drive = async (v) => {
      verdict = v;
      dispHits.length = 0;
      await ev(virtualClockAdvance(6000));
      await ev('document.getElementById("zp-vc-refresh").click()');
      const hit = await waitFor(async () => dispHits.length === 1, 3000, 30);
      if (!hit) return { noRequest: true, hits: dispHits.slice() };
      await waitFor(async () => !(await dispState()).loading, 3000, 30);
      await sleep(60);
      return dispState();
    };
    try {
      await ev(virtualClock(30000));
      const pin = (await ev(virtualClockClean())).value;
      ok(virtualClockHolds(pin, 30000),
        'the pinned clock really runs 30s ahead — a leftover variable is not a wrapped Date.now', pin);
      await ev(`window.__zprism.setLang('en')`);
      await ev(`window.__zprism.omni.setMeta(${JSON.stringify({ baseUrl: dispInfo.baseUrl, token: dispInfo.token })})`);
      await ev('window.__zprism.vial.close()');
      await ev('window.__zprism.vial.open()');
      await sleep(200);

      const cached = await drive({ disposition: 'cached' });
      ok(cached.text === '✓' && cached.ok && cached.title === 'Already up to date',
        'a cached round earns ✓ with its own words, never "Quota refreshed"', cached);

      const done = await drive({ disposition: 'completed' });
      ok(done.text === '✓' && done.ok && done.title === 'Quota refreshed',
        'disposition=completed is the only state that claims a refresh landed', done);

      const inflight = await drive({ disposition: 'inflight' });
      ok(inflight.text === '↻' && !inflight.ok && !inflight.fail &&
         inflight.title === 'Refresh quota & reset cards now',
        'a round that belongs to the background cycle claims nothing for this click', inflight);

      const legacy = await drive({ disposition: null, rawRefreshed: false });
      ok(legacy.text === '↻' && !legacy.ok && !legacy.fail,
        'an answer with no disposition and no refreshed flag can never light ✓', legacy);

      const zhCached = await (async () => {
        await ev(`window.__zprism.setLang('zh')`);
        const s = await drive({ disposition: 'cached' });
        await ev(`window.__zprism.setLang('en')`);
        return s;
      })();
      ok(zhCached.text === '✓' && zhCached.title === '已是最新',
        'the cached wording follows the UI language', zhCached);

      const part = await drive({ disposition: 'partial' });
      ok(part.text === '↻' && part.fail &&
         part.title === 'Some sources did not update — retry in a moment',
        'a partial round shows the amber ↻ + its own tooltip instead of ✓', part);

      dispHits.length = 0;
      await ev(virtualClockAdvance(6000));
      await ev('document.getElementById("zp-vc-refresh").click()');
      await sleep(300);
      ok(dispHits.length === 0,
        'a partial round keeps the 15s cooldown, so a broken source is not hammered', dispHits);
    } finally {
      await ev(virtualClockRestore());
      await ev('window.__zprism.omni.setMeta(null)');
      await gwDisp.stop();
    }
    const after = (await ev(virtualClockClean())).value;
    ok(virtualClockRestored(after),
      'the virtual clock is withdrawn once the disposition block ends, so later sections read real time', after);
  }

  // 13. Q3 credibility marks in the persistent HUD layer: one dot, no new row,
  //     four distinct sentences, and the state vocabulary stays untranslated.
  {
    const base = (stamp) => ({
      fiveHour: { used: 1700, limit: 2000, resetAt: now + 106 * 60_000 },
      weekly: { used: 7900, limit: 10000, resetAt: now + 494 * 60_000 },
      mcp: { used: 0, limit: 1000, refreshAt: now + 26 * 3600_000 },
      ...stamp,
    });
    const readRows = async () => (await ev(`(function(){
      var out = {};
      ['5h','week','mcp'].forEach(function(k){
        var el = document.querySelector('#zp-body [data-zp-quota-kind="' + k + '"]');
        if (!el) { out[k] = null; return; }
        var dot = el.querySelector('.zp-qcred');
        out[k] = {
          dot: dot ? dot.getAttribute('data-zp-qcred') : null,
          dotRole: dot ? dot.getAttribute('role') : null,
          dotAria: dot ? (dot.getAttribute('aria-label') || '') : '',
          lab: el.querySelector('.zp-lab span:first-child').textContent.trim(),
          title: el.getAttribute('title') || ''
        };
      });
      out.rowCount = document.querySelectorAll('#zp-body [data-zp-quota-kind]').length;
      return out;
    })()`)).value;
    const push = async (quota) => {
      await ev(`window.__zprism.setData(${JSON.stringify({ ...SAMPLE_DATA, quota: quota({ ts: Date.now(), old: Date.now() - 22 * 60_000 }) })})`);
      await sleep(60);
      return readRows();
    };
    await ev(`window.__zprism.setLang('en')`);

    const fresh = await push(({ ts }) => base({
      fiveHour: { used: 1700, limit: 2000, resetAt: now + 106 * 60_000, freshness: 'fresh', validity: 'valid', acquiredAt: ts },
    }));
    ok(fresh.rowCount === 3 && !fresh['5h'].dot && /^5H/.test(fresh['5h'].lab) &&
       !/Last updated|Stale|Invalid|Unproven/.test(fresh['5h'].lab + fresh.week.lab + fresh.mcp.lab),
      'a fresh pool renders no mark, adds no row, and puts no sentence in the persistent labels', fresh);
    ok(!fresh.week.dot && !fresh.mcp.dot, 'pools with no credibility stamps stay unmarked', fresh);

    const mixed = await push(({ ts, old }) => base({
      fiveHour: { used: 1700, limit: 2000, resetAt: now + 106 * 60_000, freshness: 'stale', validity: 'valid', acquiredAt: old },
      weekly: { used: 7900, limit: 10000, resetAt: now + 494 * 60_000, freshness: 'fresh', validity: 'invalid', invalidReason: 'window-reset', acquiredAt: ts },
      mcp: { used: 0, limit: 1000, refreshAt: now + 26 * 3600_000, freshness: 'unknown', acquiredAt: null },
    }));
    ok(mixed['5h'].dot === 'stale' && /Stale · not refreshed for over two cycles/.test(mixed['5h'].title),
      'stale: amber dot plus the last-good sentence in the tooltip', mixed['5h']);
    ok(mixed.week.dot === 'invalid' && /Invalid · the account or reset point changed/.test(mixed.week.title),
      'invalid: its own dot state and sentence', mixed.week);
    ok(mixed.mcp.dot === 'unknown' && /No successful collection yet · blank is not zero/.test(mixed.mcp.title),
      'unknown: says nothing ever landed, so a zero bar is not read as a zero balance', mixed.mcp);
    const enTitles = [mixed['5h'].title, mixed.week.title, mixed.mcp.title];
    ok(new Set(enTitles).size === 3, 'stale / invalid / unknown stay three distinct EN sentences', enTitles);
    ok(mixed['5h'].dotRole === 'img' && mixed['5h'].dotAria.includes('Stale'),
      'the colour-only dot is announced (role=img + aria-label carries the sentence)', mixed['5h']);
    ok(!/#(?:[0-9a-fA-F]{3,8})/.test(mixed['5h'].title + mixed.week.title),
      'the mark never leaks a raw colour value into the tooltip text', mixed['5h'].title);

    const unproven = await push(({ ts }) => base({
      fiveHour: { used: 1700, limit: 2000, resetAt: now + 106 * 60_000, freshness: 'fresh', validity: 'unproven', acquiredAt: ts },
    }));
    ok(unproven['5h'].dot === 'unproven' && /Unproven this round/.test(unproven['5h'].title) &&
       unproven['5h'].title !== mixed['5h'].title,
      'unproven is a fifth sentence, not a synonym of stale or invalid', unproven['5h']);

    await ev(`window.__zprism.setLang('zh')`);
    const zh = await push(({ ts, old }) => base({
      fiveHour: { used: 1700, limit: 2000, resetAt: now + 106 * 60_000, freshness: 'stale', validity: 'valid', acquiredAt: old },
      weekly: { used: 7900, limit: 10000, resetAt: now + 494 * 60_000, freshness: 'fresh', validity: 'invalid', acquiredAt: ts },
      mcp: { used: 0, limit: 1000, refreshAt: now + 26 * 3600_000, freshness: 'fresh', validity: 'unproven', acquiredAt: ts },
    }));
    ok(/陈旧/.test(zh['5h'].title) && /已失效/.test(zh.week.title) && /本轮未被证明/.test(zh.mcp.title),
      'ZH: each state keeps its own translated sentence', [zh['5h'].title, zh.week.title, zh.mcp.title]);
    ok(zh['5h'].dot === 'stale' && zh.week.dot === 'invalid' && zh.mcp.dot === 'unproven',
      'translating the words never translates the state vocabulary (dot keys stay machine-readable)', zh);
    await ev(`window.__zprism.setLang('en')`);
  }

  // 13b. Q3 metric scope in the persistent layer: the HUD speed row and each lane
  //      read the same sentence in both languages, and the values never move.
  {
    const SCOPE_EN = 'speed covers completed turns only; history stays valid';
    const SCOPE_ZH = '速度仅统计已完成的轮次；历史数据不随时间失效';
    const GEN_TIP_EN = 'the main session or its subagent swarm is working: covers tool phases and the settle window after the last turn — it does not mean a request is still in flight';
    const GEN_TIP_ZH = '主会话或其子代理蜂群任一在跑：含工具执行阶段及完成后的判定窗口，不代表请求一定仍在途';
    const SUB_TIP_EN = 'the main session is idle — its subagent swarm is still working';
    const SUB_TIP_ZH = '主会话已停，子代理蜂群仍在跑';
    const laneData = {
      ...SAMPLE_DATA,
      catalog: {
        sessions: [{
          sessionId: SID, title: 'scope lane', directory: '/tmp/scope', updated: Date.now(),
          requests: 2, generating: true, subagentCount: 0, subagentRunning: 0,
          subagentTokens: 0, subagentActive: false, speed: SAMPLE_DATA.speed,
        }],
        truncated: false, windowMs: 24 * 3600 * 1000,
      },
    };
    const readScope = async () => (await ev(`(function(){
      var sp = document.getElementById('zp-speed');
      var lane = document.querySelector('#zp-lanes .zp-lane-tps');
      return {
        speedTitle: sp ? (sp.getAttribute('title') || '') : '',
        speedVal: sp ? sp.querySelector('.zp-val').textContent : '',
        laneTitle: lane ? (lane.getAttribute('title') || '') : '',
        laneText: lane ? lane.textContent.trim() : '',
        dotTitle: (document.querySelector('#zp-lanes .zp-lane-dot') || {}).title || ''
      };
    })()`)).value;
    await ev(`window.__zprism.setData(${JSON.stringify(laneData)})`);
    await sleep(140);
    const enScope = await readScope();
    ok(enScope.laneTitle === SCOPE_EN && enScope.speedTitle.endsWith(SCOPE_EN),
      'EN: HUD speed row and lane rate both end with the scope sentence', enScope);
    ok(enScope.speedVal === '68.4 t/s · TTFT 1.2s' && enScope.laneText.startsWith('72.1'),
      'the scope tooltip changed no number: rate values keep their pre-Q3 contract', enScope);
    ok(enScope.dotTitle === GEN_TIP_EN,
      'EN: the lit lane dot explains that "generating" covers tool phases, not an in-flight request', enScope.dotTitle);
    await ev(`window.__zprism.setLang('zh')`);
    await sleep(140);
    const zhScope = await readScope();
    ok(zhScope.laneTitle === SCOPE_ZH && zhScope.speedTitle.endsWith(SCOPE_ZH),
      'ZH: the same two mount points localize the scope sentence together', zhScope);
    ok(zhScope.speedVal === enScope.speedVal.replace('TTFT', '首字') &&
       zhScope.laneText === enScope.laneText && /^68\.4 t\/s/.test(zhScope.speedVal),
      'only the label translates: 68.4 / 72.1 / 1.2s stay identical across languages', { enScope, zhScope });
    ok(zhScope.dotTitle === GEN_TIP_ZH && zhScope.dotTitle !== enScope.dotTitle,
      'ZH: the same lane dot localizes the generating window without changing its state', { en: enScope.dotTitle, zh: zhScope.dotTitle });

    // the swarm-only leg carries its own sentence in BOTH locales: a paused main
    // session must not inherit the main-side settle-window explanation, and a key
    // added to one locale only would silently fall back in the other
    const subOnly = JSON.parse(JSON.stringify(laneData));
    subOnly.catalog.sessions[0].generating = false;
    subOnly.catalog.sessions[0].subagentActive = true;
    await ev(`window.__zprism.setData(${JSON.stringify(subOnly)})`);
    await sleep(140);
    const zhSub = (await ev(`(document.querySelector('#zp-lanes .zp-lane-dot') || {}).title || ''`)).value;
    ok(zhSub === SUB_TIP_ZH && zhSub !== zhScope.dotTitle,
      'ZH: a swarm-only lane dot says the swarm is working, not the main-side window', zhSub);
    await ev(`window.__zprism.setLang('en')`);
    await sleep(140);
    const enSub = (await ev(`(document.querySelector('#zp-lanes .zp-lane-dot') || {}).title || ''`)).value;
    ok(enSub === SUB_TIP_EN && enSub !== enScope.dotTitle,
      'EN: the same state swaps to the swarm sentence (key present in both locales)', enSub);
    ok(enSub !== zhSub, 'the two locales do not collapse onto one string', { en: enSub, zh: zhSub });
  }

  // 14. Empty HUD noData fallback + DB/Quota warning surfacing (no third-party false positives)
  {
    await ev(`window.__zprism.setLang('en')`);
    await ev(`window.__zprism.setData({ quota: {}, reset: null, usage: null, speed: null, catalog: { sessions: [] } })`);
    const emptyEn = (await ev(`({
      wait: document.querySelector('#zp-body .zp-wait')?.textContent || null,
      hasAge: !!document.getElementById('zp-age'),
      hasWarn: !!document.getElementById('zp-hud-warn')
    })`)).value;
    await ev(`window.__zprism.setLang('zh')`);
    const emptyZh = (await ev(`({
      wait: document.querySelector('#zp-body .zp-wait')?.textContent || null,
      hasWarn: !!document.getElementById('zp-hud-warn')
    })`)).value;
    ok(
      emptyEn.wait === 'no data' && emptyEn.hasAge && !emptyEn.hasWarn &&
      emptyZh.wait === '暂无数据' && !emptyZh.hasWarn,
      'empty HUD renders localized noData fallback alongside #zp-age without false warnings',
      { emptyEn, emptyZh },
    );

    // Harmless third-party / missing JWT errors must NOT warn
    await ev(`window.__zprism.setLang('en')`);
    await ev(`window.__zprism.setData({
      quota: { obs: { sources: {
        monitor: { source: 'monitor', attemptResult: 'skipped', errorClass: 'config', acquiredAt: null, pools: { fiveHour: false, weekly: false } },
        mcp: { source: 'mcp', attemptResult: 'skipped', errorClass: 'config', acquiredAt: null, pools: { mcp: false } },
      } } },
      ctx: { providerKind: 'third', tokens: 100, capacity: 1000 },
      usage: null, speed: null, catalog: { sessions: [] }
    })`);
    const thirdWarn = (await ev('!!document.getElementById("zp-hud-warn")')).value;
    await ev(`window.__zprism.setData({
      quota: { fiveHour: { used: 10, limit: 100 }, weekly: { used: 4, limit: 100 }, obs: { sources: {
        monitor: { source: 'monitor', attemptResult: 'ok', errorClass: null, acquiredAt: 1, pools: { fiveHour: true, weekly: true } },
        mcp: { source: 'mcp', attemptResult: 'skipped', errorClass: 'config', acquiredAt: null, pools: { mcp: false } },
      } } },
      usage: null, speed: null, catalog: { sessions: [] }
    })`);
    const partialWarn = (await ev('!!document.getElementById("zp-hud-warn")')).value;
    ok(thirdWarn === false && partialWarn === false,
      'third-party missing coding-plan key and partial missing start-plan JWT never show false warnings',
      { thirdWarn, partialWarn },
    );

    // Actionable Coding Plan monitor failure + DB error must render #zp-hud-warn in EN & ZH
    await ev(`window.__zprism.setData({
      quota: { obs: { sources: {
        monitor: { source: 'monitor', attemptResult: 'failed', errorClass: 'auth', acquiredAt: null, pools: { fiveHour: false, weekly: false } },
      } } },
      ctx: { providerKind: 'glm', tokens: 100, capacity: 1000 },
      diag: { dbError: { op: 'usage', code: 'SQLITE_CORRUPT', message: 'database disk image is malformed' } },
      usage: null, speed: null, catalog: { sessions: [] }
    })`);
    const warnEn = (await ev(`({
      text: document.getElementById('zp-hud-warn')?.textContent || null,
      title: document.getElementById('zp-hud-warn')?.title || null
    })`)).value;
    await ev(`window.__zprism.setLang('zh')`);
    const warnZh = (await ev(`({
      text: document.getElementById('zp-hud-warn')?.textContent || null,
      title: document.getElementById('zp-hud-warn')?.title || null
    })`)).value;
    ok(
      warnEn.text && warnEn.text.includes('SQLite') && warnEn.text.includes('Quota') &&
      (warnEn.title || '').includes('quota: auth') && (warnEn.title || '').includes('malformed') &&
      warnZh.text && warnZh.text.includes('数据库') && warnZh.text.includes('配额'),
      'HUD surfaces actionable DB & Coding Plan quota warnings concisely in both EN and ZH',
      { warnEn, warnZh },
    );

    await ev(`window.__zprism.setLang('en')`);
    await ev(`window.__zprism.setData(${JSON.stringify(SAMPLE_DATA)})`);
  }

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  await sleep(150);
  rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
