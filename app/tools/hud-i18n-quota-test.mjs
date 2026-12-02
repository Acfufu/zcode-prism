#!/usr/bin/env node
// hud-i18n-quota-test.mjs — v0.12.0 HUD + context vial bilingual (EN/ZH) &
// quota counter mode (used count-up / remaining count-down) + v0.12.2 hide→
// gem-pebble affordance offline verification.
// Runs in Headless Chrome with zero touch on live ZCode.
// Usage: node app/tools/hud-i18n-quota-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpClient, listTargets } from '../cdp.mjs';
import { findChrome, chromeHeadlessArgs, isCiEnvironment, rmRf } from './find-chrome.mjs';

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
    const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderr);
    if (m) { cdpPort = Number(m[1]); return true; }
    return false;
  }, 10_000, 100);
  ok(ready, 'headless Chrome booted with synthetic page', ready ? '' : stderr.slice(-200));

  const target = (await listTargets(cdpPort)).find((t) => t.type === 'page');
  if (!target) throw new Error(`no page target on cdp ${cdpPort} (stderr tail: ${stderr.slice(-200)})`);
  const c = new CdpClient(target.webSocketDebuggerUrl);
  await c.connect();
  const ev = (expr) => c.evalJson(expr);
  await waitFor(async () => (await ev(`!!document.querySelector('[data-session-id]')`)).value === true, 10_000, 50);

  await ev(BOOT_SRC);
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

  // 2. Settings panel: theme [data-scope] compatibility + quota mode switch to count-down (remaining)
  {
    await ev('document.getElementById("zp-gear").click()');
    const panelInfo = (await ev(`(function(){
      var a = window.__zprism;
      return {
        open: document.getElementById('zp-panel').style.display,
        scopeBtns: document.querySelectorAll('#zp-panel .zp-th[data-scope]').length,
        expectScopeBtns: 2 * (a.themes.length + 1),
        usedCur: document.getElementById('zp-qm-used')?.classList.contains('cur'),
        enCur: document.getElementById('zp-lang-en')?.classList.contains('cur')
      };
    })()`)).value;
    ok(
      panelInfo.open === 'grid' && panelInfo.scopeBtns === panelInfo.expectScopeBtns &&
      panelInfo.usedCur && panelInfo.enCur,
      'settings panel opens with intact [data-scope] button count and active pills',
      panelInfo,
    );

    // Click count-down button (#zp-qm-rem)
    await ev('document.getElementById("zp-qm-rem").click()');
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
        remCur: document.getElementById('zp-qm-rem')?.classList.contains('cur'),
        usedCur: document.getElementById('zp-qm-used')?.classList.contains('cur'),
        r5h: qRow('5h'),
        rwk: qRow('week'),
        rmcp: qRow('mcp')
      };
    })()`)).value;
    ok(
      rem.api === 'remaining' && rem.ls === 'remaining' && rem.remCur && !rem.usedCur &&
      rem.r5h?.val === '15% · 300/2.0K' && rem.r5h?.bar === '15%' &&
      rem.rwk?.val === '21% · 2.1K/10.0K' && rem.rwk?.bar === '21%' &&
      rem.rmcp?.val === '100% · 1.0K/1.0K' && rem.rmcp?.bar === '100%',
      'count-down mode renders remaining % + left/limit and drains progress bars (15%, 21%, 100%)',
      rem,
    );

    // Clicking a theme button must NOT clobber .cur on quota/lang buttons
    await ev('document.querySelector(\'#zp-panel .zp-th[data-scope="dark"][data-th="forest"]\').click()');
    const stillCur = (await ev(`({
      remCur: document.getElementById('zp-qm-rem')?.classList.contains('cur'),
      enCur: document.getElementById('zp-lang-en')?.classList.contains('cur')
    })`)).value;
    ok(stillCur.remCur && stillCur.enCur, 'theme click preserves .cur highlight on quota and language buttons', stillCur);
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

  // 4. Open vial popover, then click ZH button in open settings panel -> BOTH HUD + panel + vial pop live-update!
  {
    await ev('document.getElementById("zprism-vial").click()');
    await sleep(80);
    // Re-open settings panel (clicking vial closed nothing in hud, but pointerdown outside hud closed panel)
    await ev('if (document.getElementById("zp-panel").style.display === "none") document.getElementById("zp-gear").click()');
    // Open vial pop directly so both panel and vial pop are visible simultaneously
    await ev('document.getElementById("zprism-vial-pop").style.display = "block"; window.__zprism.setLang("en");');
    const beforePop = (await ev('document.getElementById("zprism-vial-pop").textContent')).value;
    ok(beforePop.includes('CONTEXT') && beforePop.includes('official usage console ↗'), 'vial popover renders English in EN mode', beforePop);

    await ev('document.getElementById("zp-lang-zh").click()');
    const zh = (await ev(`(function(){
      var pop = document.getElementById('zprism-vial-pop');
      var hud = document.getElementById('zprism-hud');
      var panel = document.getElementById('zp-panel');
      return {
        lang: window.__zprism.getLang(),
        ls: localStorage.getItem('__zprism-lang'),
        panelOpen: panel.style.display,
        panelText: panel.textContent,
        maxBtnH: Math.max.apply(null, Array.from(panel.querySelectorAll('.zp-th')).map(function (b) { return Math.round(b.getBoundingClientRect().height); })),
        engText: document.getElementById('zp-th-eng')?.textContent,
        gearTitle: document.getElementById('zp-gear')?.title,
        hudText: document.getElementById('zp-body')?.textContent,
        pillWkTitle: document.getElementById('zp-reset-week')?.title,
        vialTitle: document.getElementById('zprism-vial')?.title,
        popText: pop.textContent,
        dotTitle: pop.querySelector('.zp-v-dot')?.title
      };
    })()`)).value;

    ok(
      zh.lang === 'zh' && zh.ls === 'zh' && zh.panelOpen === 'grid' &&
      zh.gearTitle === '设置' && zh.maxBtnH > 0 && zh.maxBtnH <= 26 &&
      zh.panelText.includes('深色') && zh.panelText.includes('浅色') &&
      zh.panelText.includes('原生') && zh.panelText.includes('棱镜') &&
      zh.panelText.includes('森林') && zh.panelText.includes('余烬') &&
      zh.engText === '机翻' &&
      zh.panelText.includes('正计') && zh.panelText.includes('倒计') &&
      zh.panelText.includes('语言') && zh.panelText.includes('隐藏面板'),
      'clicking 中文 keeps settings panel open, single-line buttons, and fully localizes panel + HUD header',
      { lang: zh.lang, panelOpen: zh.panelOpen, maxBtnH: zh.maxBtnH, engText: zh.engText, gearTitle: zh.gearTitle },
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
      /^上下文 /.test(zh.vialTitle || '') &&
      zh.popText.includes('上下文') && zh.popText.includes('已用') && zh.popText.includes('输入') &&
      zh.popText.includes('输出') && zh.popText.includes('缓存 读/写') && zh.popText.includes('平均速度') &&
      zh.popText.includes('上轮速度') && zh.popText.includes('首字延迟') && zh.popText.includes('子代理') &&
      zh.popText.includes('当前会话 · 最近一次请求估算') && zh.popText.includes('官方用量控制台 ↗') &&
      zh.dotTitle === '子代理运行中',
      'ZH mode live-updates open vial popover and vial tooltip completely',
      { vialTitle: zh.vialTitle, popText: zh.popText, dotTitle: zh.dotTitle },
    );
  }

  // 5. Empty draft & compacted vial states in ZH and EN
  {
    await ev(`window.__zprism.setContext(${JSON.stringify({ sessionId: 'draft', empty: true, compacted: false, tokens: 0, capacity: 0 })})`);
    await ev('document.getElementById("zprism-vial-pop").style.display = "block"; window.__zprism.setLang("zh");');
    const draftZh = (await ev(`({ title: document.getElementById('zprism-vial')?.title, pop: document.getElementById('zprism-vial-pop')?.textContent })`)).value;
    ok(
      draftZh.title === '当前会话暂无已完成轮次' &&
      draftZh.pop.includes('上下文') && draftZh.pop.includes('会话') && draftZh.pop.includes('草稿') &&
      draftZh.pop.includes('当前会话暂无已完成轮次') && draftZh.pop.includes('跟随当前会话 · 容量可配置') &&
      draftZh.pop.includes('官方用量控制台 ↗'),
      'empty draft vial popover matches 图3 structure in ZH',
      draftZh,
    );

    await ev(`window.__zprism.setContext(${JSON.stringify({ sessionId: SID, empty: true, compacted: true, tokens: 0, capacity: 0 })})`);
    await ev('window.__zprism.setLang("zh")');
    const compZh = (await ev(`({ title: document.getElementById('zprism-vial')?.title, pop: document.getElementById('zprism-vial-pop')?.textContent })`)).value;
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

  // 7. Persistence across page reload (localStorage -> fresh boot)
  {
    await c.send('Page.reload');
    await sleep(400);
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
      hidden.w < 60 && hidden.h < 30 && hidden.op >= 0.5 && hidden.title === '唤回面板',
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

    // Boot-time restore: LS='1' survives a fresh boot as the pebble (not display:none).
    // Unmount first — re-evaling the same version would short-circuit at touch().
    await ev('try { delete window.__zprism; } catch (e) {} ["zprism-hud","zprism-hud-style","zprism-vial","zprism-vial-pop","zprism-vial-style"].forEach(function(id){ var el = document.getElementById(id); if (el) el.remove(); }); "unmounted"');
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

  c.close();
} finally {
  try { chrome.kill('SIGKILL'); } catch {}
  srv.close();
  await sleep(150);
  rmRf(profile);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
