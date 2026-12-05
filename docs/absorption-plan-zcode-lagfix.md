# 外部参考评估与分期吸收计划：ck-ys/zcode-lagfix

- **日期**：2026-12-06
- **状态**：Phase 1 & Phase 2 Delivered（Phase 1 已落地并通过全量离线 34/34 与活体热升级 `#7745a7997065a949` 验收；Phase 2 修正版 A 案已按 §2.2 三条施工约束落地为新模块 [`app/payload/src/19f-perf-diag.js`](../app/payload/src/19f-perf-diag.js) + 离线套件 `perf-diag`，活体 rAF 泊车实证见 `HANDOFF.md`；两条纯 CSS 规则已进 `CUSTOM_CSS_GUIDE.md`）
- **评估对象**：[`ck-ys/zcode-lagfix`](https://github.com/ck-ys/zcode-lagfix)（静态源码与决策文档只读审查基线：`v0.4.6`，MIT License，零第三方运行时依赖）
- **本仓基线**：`zcode-prism` `v0.20.0+`（`HEAD` `e17a161`，纯 Node 24 + 外置 CDP daemon + 零磁盘篡改，稳态综合 CPU ~0.55% 个核，31 套离线套件 / 32 项含前置校验；[app/payload/src/](../app/payload/src/) 36 个模块）
- **法务边界**：虽 MIT 与本仓 `GPL-3.0-only` 兼容，本计划延续 [`docs/absorption-plan-zcode-statusbar.md`](./absorption-plan-zcode-statusbar.md) 与 [`docs/absorption-plan-agy-powertools.md`](./absorption-plan-agy-powertools.md) 确立的**净室独立实现纪律**——仅研读公开观测口径、CSS 缓解机制、宿主契约实证与安全包装模式，**零代码拷贝**（未在本机安装或运行 `zcode-lagfix`）。
- **UI 预览**：[poc/lagfix-preview/index.html](../poc/lagfix-preview/index.html)（A/B/C 三案交互对比，含深浅宿主主题切换与多工况模拟；拍板前不动 `app/payload/src/`）。

---

## 1. 参考项目核心评估摘要

> 完整评估基于对 `ck-ys/zcode-lagfix` 仓库源码、行为规格、发布说明与决策页面的只读静态审查（含其针对 ZCode 4.0.0 / 4.1.2 的实机日志统计）。

### 1.1 架构与体量画像

- **产品定位**：ZCode 桌面版超长会话卡顿的观测与缓解插件，聚焦三条主线程指标（rAF 帧间隔、`[data-session-id]` `data-projection-seq` 提交率、`PerformanceObserver('longtask')`）与长期采样归因报告。
- **实现栈与注入链**：
  1. `patch_install.py` + `install_monitor.py`（Python 3.8+）：解析并重打包 ZCode 的 `resources/app.asar`，在 `out/main/index.js` 尾部追加 dynamic import 加载 `~/.zcode/zcode-lagfix/lagfix-main.cjs`；
  2. `lagfix-main.cjs`（Electron 主进程）：在每个窗口 `dom-ready` 时通过 `webContents.executeJavaScript` 注入 `lagfix-observe.js`（6,870 行，尾部拼接 `//# sourceURL=lagfix-observe.js`）；
  3. 采集与报告：每 5s（默认，可设 1–120s）向渲染端拉取样本并追加 `~/.zcode/zcode-lagfix/observe-YYYYMMDD.jsonl`（5MB 轮转 `.1`/`.2`…、50MB 总预算、14 天保留），由 `lagfix_report.py`（109KB）通过 `/lagfix report` 生成诊断报告。

### 1.2 值得借鉴的硬核实践

1. **`//# sourceURL=` 解除 LoAF 匿名脚本盲区**（`lagfix-main.cjs`）：
   - Chromium 的 `long-animation-frame`（LoAF）与 V8 采样器对 CDP/Electron 注入脚本默认记为匿名来源（`sourceURL = ""`），导致宿主脚本片段、第三方覆盖层与自身载荷混为一谈。`v0.4.6` 在注入末尾附加 `//# sourceURL=` 后已在 ZCode 4.1.2 实机确认生效。
2. **ZCode 4.0.0 / 4.1.2 宿主 DOM 与行为实证**（`docs/decisions/v0.4.6-host-4.0-contract.html`）：
   - 验证了 4.1.2 打包产物中 17 个关键挂点的真实状态：时间线滚动容器 `[data-v4-timeline-scroll="true"]` 暴露 `data-following` / `data-window-row-count` / `data-total-row-count` / `data-loading-older`；正在生成的活尾携带 `data-v4-live-tail` / `data-v4-running-live-tail`；消息层 `[data-v4-timeline-message-layer="true"]` **已移除渐隐遮罩（`maskImage`）**；左侧栏 `[data-project-sidebar-panel="navigation"]` 跳动源于宿主按 `updatedAt` 倒序重排加虚拟列表 `estimateSize: 32` 动态测高。
3. **React 19 Store 包装安全不变量**（`lagfix-observe.js`）：
   - 总结了 `ConversationProjectionStore.subscribe` 挂在原型而非实例上的多处深坑：必须按 `this` 绑定并按实例 `WeakMap` 隔离窗口（React 19 每次 commit 重订阅）、只包装 1 参 `subscribe(listener)`（2+ 参 `subscribeWithSelector` 放行否则 UI 冻结）、使用 `{ orig, wrapped, gen }` 世代标记防覆盖宿主热替换的新方法、区分自有属性与原型属性还原。
4. **轻量 CSS 局部减负与精细归因口径**：
   - `O4`（`turnContentVisOn`）：纯 CSS `content-visibility: auto; contain-intrinsic-size: auto 160px` 只作用于 `[data-v4-turn-unit="true"]:not([data-v4-running-live-tail]) [data-row-id]`，避开被 virtualizer 测高的 turn 外壳与正在生成的活尾。
   - `P1`（`paneSwitchGuardOn`）：侧栏开合期间短时对 `[data-panel]:has([data-workspace-side-frame="true"])` 施加 `transition-duration: 0s !important`，消除开合动画连续重排。
   - LoAF 拆分 `styleMs` / `renderMs` / `scripts` 与无输入窗口 `scrollTop` 跳变归类（`follow` / `loadOlder` / `bottom` / `other`）。

### 1.3 `zcode-lagfix` 自身实证暴露的局限与必须避开的反模式

1. **强侵入 `app.asar` 手术 + Python 依赖**：修改宿主 `app.asar` 违反本仓零磁盘篡改红线；Python 3.8+ 报告链与后台值守进程违反零外部运行时依赖红线。
2. **4.1.2 实机数据证明多数缓解项效果有限或已失效**：
   - `maskOffOnScroll` 在 4.0.0/4.1.2 已无作用对象（`v0.4.6` 被迫加自检停用）；
   - `bigSessionOn`（拦截 `loadAllOlder`）与 `O4`（`content-visibility: auto`）均**未阻止** 4.1.2 切入超大会话后的自动 `loadOlder` 补页潮（实测 30s 内 130 次 / 9,120 行、DOM 达 13k–19k、输出期 51–121 长帧/分）；
   - `O8b` 已因引起滚动跳动于 `v0.4.3` 退役；其余实验项（`O3`、`O4`、`O5`、`T1`、`switchBackfillPageOn`、`stormGuardOn`）在 `v0.4.6` 中**全部处于默认关闭、尚未通过 3 轮 A/B 门槛的状态**。
3. **`bigSessionOn` 与本仓大纲能力直接冲突**：本仓 [`10-workbench.js`](../app/payload/src/10-workbench.js#L266-L285) 的 `wbEnsureFullHistory()` 显式调用 `bridge.onLoadAllOlder()` 为工作台大纲拉取全量历史；全局拦截并返回 `not-enough-queries` 会破坏大纲补拉。
4. **`subscribe` 通知节流违背克制边界**：直接包装宿主 `ConversationProjectionStore.prototype.subscribe` 会延迟 120–400ms 交付 React 提交，直接影响打字/流式跟手度、思考字幕 ticker 与工作态感知（`v4-stop` / `data-reasoning-streaming-text`），且维护税极高。
5. **常驻 60fps rAF + 5s JSONL 写盘 + UI 位置碰撞**：持续 rAF 循环与每小时 ~3.5MB JSONL 写盘会打破本仓 ~0.55% 核稳态预算；其输入台上方角标与独立居中设置弹窗直接与 `#zprism-beam`、`#zprism-rim`、`#zprism-vial-dock`、`19b-settings-page.js` 冲突。

---

## 2. 吸收红线（Non-Goals）

在任何期次落地前锁定以下不变量：

1. **零磁盘篡改 & 零 Python/npm 依赖**：绝不触碰 `ZCode.app` / `app.asar` / `zcode.cjs`；继续纯 Node 24 + 外置 CDP daemon + 浏览器原生能力。
2. **严守稳态预算（~0.55% 核、空闲 0 rAF / 0 GPU）**：绝不引入常驻 60fps rAF 采样循环、常驻 JSONL 落盘与日志轮转守护。所有诊断采样严格**按需突发**（命令行探针或手动点击触发，计时结束即 `disconnect`/`cancelAnimationFrame`）。
3. **不劫持宿主状态调度 & 不破坏大纲**：不吸收 `bigSessionOn`（`loadAllOlder` 拦截），不默认包裹 `ConversationProjectionStore.prototype.subscribe`；不引入未经 `zcode-lagfix` 自身 A/B 验收的实验项（`O3`/`O5`/`switchBackfillPageOn`/`stormGuardOn`）。
4. **UI 零碰撞与卸载对称**：不新增输入台上方常驻浮件与独立设置弹窗；任何进入 `app/payload/src/` 的新 DOM ID / `<style>` ID / `data-zp-*` 属性必须 100% 对称登记到 [`01-core-runtime.js`](../app/payload/src/01-core-runtime.js#L64-L106)（`zpSweepStale`）与 [`app/daemon.mjs`](../app/daemon.mjs#L87-L106)（`UNMOUNT_SNIPPET`），且色值棘轮基线（`boot.js <= 23 / sandbox.js === 0`）不升反降。

---

## 3. 分期实施路线图

结合 [`docs/cpu-starvation-lag-audit.md`](./cpu-starvation-lag-audit.md) 的本仓实测结论，采用「**先修自留热点与归因盲区（零 UI 改动）→ 再按 HTML 预览拍板可选 UI 诊断与 CSS 开关**」的两期结构：

---

### Phase 1（无 UI 改动）：本仓渲染热路径收口 + `//# sourceURL=` + 按需 CDP 诊断探针

**目标**：先解决本仓在 ZCode 4.1.2 上已实证存在的高频瓶颈与归因盲区，零 UI 侵入、零常驻负担。

#### 1.1 收口 `cpu-starvation-lag-audit.md` 遗留 3 项（本仓已有实测依据）

> 注：[`app/daemon.mjs`](../app/daemon.mjs#L703-L713) 已在提交 `8e17891` 中切至 `/usr/bin/open -a`（ZCode 宿主已摆脱 `PRI=20`）；其余 3 项目前仍在工作树中。

1. **修复 `17-beam.js` 每帧强制同步布局回流**（[`app/payload/src/17-beam.js`](../app/payload/src/17-beam.js#L344-L448)）：
   - `beamFrame()` 不再每帧无条件调用 `beamPlace()`；改由 `beamRo`（`ResizeObserver`）、`window.resize`、`beamSync()` 标脏或仅在目标断开/未初始化时更新；
   - `beamPlace()` 增加 `{ left, top, width, height, radius, exp }` 脏值比较，未变化时跳过 `beamEl.style.*` 与 7 次 SVG `setAttribute` 写入；
   - `beamRenderFrame()` 缓存上次写入的 `opacity` 字符串，未变化时不重复写 `beamEl.style.opacity`。
2. **修复 `11-omni.js` 扫描过滤器倒置**（[`app/payload/src/11-omni.js`](../app/payload/src/11-omni.js#L230-L239)）：
   - `omniScan()` 的 `TreeWalker.acceptNode` 中，将轻量正则预检（`OMNI_QUICK_RE` 与路径特征正则）提前到 18 选择器复合的 `el.closest(OMNI_EXCLUDE_SEL)` 之前，先纳秒级淘汰 90%+ 纯对话文本节点。
3. **加固 LaunchAgent `ProcessType=Interactive`**（[`app/install.sh`](../app/install.sh#L27-L48)）：
   - 在生成的 plist 中声明 `<key>ProcessType</key><string>Interactive</string>`，避免 100% CPU 满载时 daemon 自身被 Utility QoS（`PRI=20`）饿死并触发 CDP 8s 探测超时。

#### 1.2 CDP 注入脚本来源标识（`//# sourceURL=`）

- **位置**：[`app/daemon.mjs`](../app/daemon.mjs#L76-L86)（或 `cdp.mjs` 注入包装出口）
- **做法**：保持盘上 `app/payload/boot.js` 与 `sandbox.js` 字节纯净、不改 `BOOT_HASH` / `SANDBOX_HASH` 计算与 `payload-build-test` 校验；仅在送入 `addScriptOnNewDocument` 与 `evalJson` 的内存字符串尾部拼接：
  - 主页面：`\n//# sourceURL=zcode-prism-boot.js\n`
  - 沙盒 iframe：`\n//# sourceURL=zcode-prism-sandbox.js\n`
- **收益**：Chromium DevTools、V8 Profiler 与 LoAF `scripts[].sourceURL` 可直接区分 `zcode-prism` 与宿主/第三方注入代码。

#### 1.3 宿主 4.1.2 契约核验与 `CUSTOM_CSS_GUIDE.md` 配方

- **宿主契约核验**：通过只读探针在本地 ZCode 4.1.2 上核验后，将 `data-following`、`data-v4-running-live-tail`、消息层无 `maskImage` 及左栏虚拟化重排机制补充沉淀至 [`docs/HOST_FACTS.md`](./HOST_FACTS.md)。
- **可选 CSS 配方**：在 [`docs/CUSTOM_CSS_GUIDE.md`](./CUSTOM_CSS_GUIDE.md) 追加两则默认不启用、可按需复制的实验配方（不进生产 payload）：
  - 配方 D（侧栏瞬开免重排）：`[data-panel]:has([data-workspace-side-frame="true"]) { transition-duration: 0s !important; }`
  - 配方 E（长回合离屏跳过绘制，实验性）：`[data-v4-turn-unit="true"]:not([data-v4-running-live-tail]) [data-row-id] { content-visibility: auto; contain-intrinsic-size: auto 160px; }`（附注：滚入未渲染超长块时可能触发一次高度校准跳动）。

#### 1.4 按需只读 CDP 性能探针（`app/tools/probe-perf.mjs`）

- 借鉴 `zcode-lagfix` 经验证的观测口径，新增按需 CLI 探针（不常驻、不写 50MB JSONL、不修改宿主方法）：
  - 受控窗口（如 `--sec 10`）内采集：`rAF` 帧间隔 `p50 / p95 / max` 与 `>33ms / >100ms` 计数、`PerformanceObserver('longtask')`、`PerformanceObserver('long-animation-frame')`（提取 `styleMs`、`renderMs`、脚本 `sourceURL` 分桶归因，明确识别 `zcode-prism-boot.js` 占比）、无输入 `scrollTop` ≥120px 跳变分类（`follow` / `bottom` / `other`）。
  - 退出时自动断开一切临时观察器，零页面残留；可直接用于验证 Phase 1 优化前后的真实收益。

---

### Phase 2（UI 改动 · 按需排期，采用修正版 A 案）

**目标**：若 Phase 1 收口后仍需在产品界面内为不跑命令行的用户提供一键体检，按已选 **A 方案**落地；拍板前不触碰 `app/payload/src/` UI 模块。

#### 2.1 三套 UI 方案对比（交互预览见 [`poc/lagfix-preview/index.html`](../poc/lagfix-preview/index.html)）

| 方案 | 形态与落点 | 稳态开销 | 对既有 UI 影响 | 评估结论 |
| :--- | :--- | :--- | :--- | :--- |
| **A（已选）** | **设置中心折叠「渲染性能按需体检」子卡**<br>沿用 `v0.19.0` [`19b-settings-page.js`](../app/payload/src/19b-settings-page.js#L318-L352)「字幕通道诊断」同款折叠子卡形态：挂在 `config` 分组内，默认折叠。**关键修正（[`19d-view-gate.js`](../app/payload/src/19d-view-gate.js#L75-L85) 约束）**：设置页打开时 `data-zp-view="cover"` 会盖住对话层并停掉 `beam`/`rim` rAF，因此交互需采用「设置卡点按武装 → 切回对话正常滚动/流式时自动起表采 10 秒并停表 → 回设置卡看结果」。 | **0 rAF / 0 CPU**<br>（折叠态零采样、零定时） | **0px 位移、零常驻浮件**，完全不碰对话输入区 | **已拍板采纳（按需排期）**：复用成熟设计语言，避开遮蔽态假阴性 |
| **B** | **试管弹卡趋势页签微嵌入口**<br>在 `#zprism-vial-pop` 趋势区底部增加一行紧凑的「帧健康 · 点击运行 5 秒体检」按钮与折叠展开结果。 | **0 rAF / 0 CPU**<br>（关闭弹卡时不运行） | 不改输入区，但会撑高试管弹卡高度，与既有子代理明细卡/缓存页签竞争空间 | 未采纳：弹卡已承载配额/速率/上下文/子代理/缓存 5 类内容，再加渲染性能会跨定位 |
| **C（对照基线）** | **`zcode-lagfix` 式输入台上方常驻状态条 + 独立居中设置弹窗**<br>在 `.chat-composer-input-surface` 上方挂常驻胶囊（绿/黄/红判定 + P95ms + 齿轮），点击打开独立设置弹窗。 | **持续 60fps rAF + 位置同步定时器** | **直接碰撞** `#zprism-beam` / `#zprism-rim` 光圈上沿、排队横幅 `v4-queue` 与 `#zprism-vial-dock` 视觉焦点，且与原生设置页卡分裂 | **明确拒绝**：仅作反面视觉对照放进预览页 |

#### 2.2 Phase 2 施工约束（触发立项时遵守）

1. **模块拆分与体积控制**：当前 [`04-i18n-format.js`](../app/payload/src/04-i18n-format.js) 已达 **1,108 / 1,200 行**、[`19b-settings-page.js`](../app/payload/src/19b-settings-page.js) **978 / 1,200 行**；立项时需将体检面板与跨路由状态机拆入独立模块（如 `19f-perf-diag.js`）并登记进 [`app/payload/build.mjs`](../app/payload/build.mjs) `MODULES`，同时规划 i18n 文案扩容。
2. **卸载闭合**：若新增根属性或临时观察器，须对称补齐到 `zpSweepStale()`、`daemon.mjs` `UNMOUNT_SNIPPET` 与 `static-ratchet-test.mjs`；所有配色走 `--color-*` 语义变量，色值基线不超标。
3. **测试补齐**：扩展 `settings-center-test.mjs` 同步行数与白名单断言；新增纯离线套件覆盖「折叠态 0 rAF / 0 observer」「武装 → `cover→chat` 切回触发 10s 采样 → 自动停表」「`//# sourceURL=` 脚本归因识别」「卸载后零残留」，并在 [`app/tools/check.mjs`](../app/tools/check.mjs) `SUITES` 注册防孤儿。

#### 2.3 Phase 2 落地结果（2026-12-06）

- **施工约束 ①**：面板与状态机独立为 [`19f-perf-diag.js`](../app/payload/src/19f-perf-diag.js)（668 行，登记进 `build.mjs` `MODULES`，位于 `19e-fonts.js` 与 `20-boot.js` 之间）；i18n 文案改为模块内 `PD_I18N` 在 boot 期合并进 `UI_I18N`，`04-i18n-format.js` 维持 **1,172 / 1,200 行**未被挤压，`19b-settings-page.js` 仅 +3 行接线。
- **施工约束 ②**：子卡 DOM 全走 `data-pdiag*` 命名空间 + innerHTML 注入（无 `.id =` 赋值、无新增根属性），因此 `zpSweepStale()` / `UNMOUNT_SNIPPET` 无需新条目即保持对称（`static-ratchet` 仍报 37 IDs / 14 属性严格对称）；配色沿用 `var(--color-*)` 语义变量 + fallback，色值基线维持 **23 / 0 / 133** 未升。
- **施工约束 ③**：新增离线套件 `perf-diag`（`app/tools/perf-diag-test.mjs`，103 项断言，已注册 `check.mjs` `SUITES`）；`settings-center-test.mjs` 补一条 config 分组共存断言（折叠态、`.zp-sc-row` 仍为 27、子卡位于 about 页脚之前）。
- **交互实现**：`pdOnChatView()` / `pdOnCoverView()` 挂在 [`19d-view-gate.js`](../app/payload/src/19d-view-gate.js) 既有的 1s `viewGateSync` 真实翻转边沿上（零新增定时器）；被 cover 打断的**武装**窗口保留 arm 以便下一次翻转整窗重采，被切断的**程序强制**窗口不残留幽灵 arm。
- **两处由 Break check 逼出的实现约束**（易被误认为可省）：① 10s 窗口除 rAF 自停外另挂一次性 `setTimeout(PD_MS + 250)` 兜底——无遮挡/无绘制损伤时 `requestAnimationFrame` 会被完全饿死（headless 实测 1.2s 仅 4 个回调），否则窗口永不收表、5 个监听器与 2 个观察器长期泄漏；② `pdPaint(null)` 必须把 6 个指标格与归因条复位为占位符，否则「清除」后屏幕仍显示上一次结果。
- **人工实测后的补修（同日）**：真机设置页产出「长帧存在但 `entry.scripts` 为空」的 LoAF 条目（5 条长帧、三桶全 0），旧「无行」文案一律写「本次窗口内 PRISM 无长帧」＝无证据归因 → 拆成三态（不支持 / 无长帧 / 未记录到 ≥`PD_SCRIPT_MS` 脚本，阈值数字取自常量）。根因是离线套件从未产生真实 LoAF 条目（`top` 恒空），归因表 DOM 与空态文案零覆盖；补 §4b 用夹具 HTTP 下发的 `zcode-prism-fixture.js` / `host-fixture.js` 造真实条目（headless 不认 eval 上的 `//# sourceURL=`，见 [HOST_FACTS 事实 32](./HOST_FACTS.md)），套件 103 → 119 断言，另加 2 组 Break check（空态分支、归因行内容）
- **徽标可读性（C 案，同日）**：徽标只显示 P95 而判定由 `gt100` 驱动 → `gt100 > 0` 时徽标追加 `· 超100ms {n} 帧` 并把计数并入「最长单帧」格值；`perf-diag` 119 → 125 断言，新增第 10 组 Break check（打穿尾串分支与格值合并各出 2 条精准红）
- **人工眼验（同日，浅色 + 深色）**：6 格 3 列保持、`gt100 == 0` 时不加尾串、新空态三态文案在真机设置路由渲染正确。反查出两处零覆盖并补齐：慢帧计数算子必须严格 `>`（§0 源码守卫）、`max` 舍入与 `gt100` 的一致性（§3 两条不变量）；套件 125 → 128 断言，第 11 组 Break check（`> 100` → `>= 100` 精准 1 红）。详见 [LESSONS #9](../LESSONS.md)。

---

## 4. 变更影响面总览

| 期次 | 目标范围 | 预计改动文件 | 测试与验收门槛 |
| :--- | :--- | :--- | :--- |
| **Phase 1** | 本仓热路径 + `sourceURL` + 探针 + 文档 | `app/install.sh`、`app/daemon.mjs`、`app/payload/src/17-beam.js`、`app/payload/src/11-omni.js`、`app/tools/probe-perf.mjs`、`docs/HOST_FACTS.md`、`docs/CUSTOM_CSS_GUIDE.md` | `node app/tools/check.mjs` 全绿；`17-beam` 活体 Layout/样式重算与 `11-omni` `closest` 调用显著下降；LoAF 明细可识别 `zcode-prism-boot.js`；`prismctl resume` 零重启热升级验证 |
| **Phase 2** | 修正版 A 案设置卡体检子卡（按需排期，暂不动） | `app/payload/src/19b-settings-page.js`（或拆 `19f-perf-diag.js`）、`04-i18n-format.js`、`01-core-runtime.js`、`app/daemon.mjs` | 基于 [`poc/lagfix-preview/index.html`](../poc/lagfix-preview/index.html) 选定 A 案并修正为「武装 → 回对话采 10s」状态机；触发施工时补齐离线套件、`static-ratchet-test` 与活体 rAF 泊车实证 |

---

## 5. 已拍板决策记录（2026-12-06）

全部前置与分期拍板项均已确认：

- [x] **Q1 Phase 1 立即施工**：立即收口 `17-beam.js`、`11-omni.js`、`install.sh` `ProcessType=Interactive` 与 `daemon.mjs` `//# sourceURL=`，并配套 `app/tools/probe-perf.mjs` 与 `HOST_FACTS`/`CUSTOM_CSS_GUIDE` 文档更新。
- [x] **Q2 Phase 2 UI 方案去留**：采纳 **A 方案**，但**按需排入 Phase 2（不在本轮写入 `app/payload/src/`）**；若后续立项实施，采用「设置卡点按武装 → `19d-view-gate` 从 `cover→chat` 切回对话页后起表采 10 秒 → 回设置看结果」两段式交互。
- [x] **Q3 两条纯 CSS 开关位置**：**暂不进设置卡**（不增加 `SP_PREFS` 键与 `UNMOUNT` 表面），「侧栏开合零过渡」与「长回合离屏跳过绘制（实验）」均以即贴即用配方形式收入 [`CUSTOM_CSS_GUIDE.md`](./CUSTOM_CSS_GUIDE.md)。

---

## 6. 证据索引

### 6.1 外部参考（`ck-ys/zcode-lagfix` @ `v0.4.6`，只读审查）

| 内容 | 位置 |
| :--- | :--- |
| 项目契约与红线清单 | `AGENTS.md` |
| 主进程注入、`//# sourceURL=` 与日志轮转 | `plugins/zcode-lagfix/lagfix-main.cjs` |
| 渲染端观测、Fiber 查找、`subscribe` 节流、`loadAllOlder`/`loadOlder` 包装、`O4`/`P1`/跳变归因 | `plugins/zcode-lagfix/lagfix-observe.js` |
| `app.asar` 手术与重打包 | `plugins/zcode-lagfix/patch_install.py`、`install_monitor.py` |
| ZCode 4.0.0 / 4.1.2 宿主挂点与实机风暴数据 | `docs/specs/v0.4.6-host-4.0-contract.md`、`docs/decisions/v0.4.6-host-4.0-contract.html` |
| O3 失灵与切换瞬间帧数据 | `docs/decisions/v0.4.3-session-switch.html` |
| 第三方心跳对照与 O8b 退回证据 | `docs/decisions/v0.4.0-next-optimization.html` |

### 6.2 本仓对应基线

| 内容 | 位置 |
| :--- | :--- |
| CPU 饥饿审计与未落地热点 | [`docs/cpu-starvation-lag-audit.md`](./cpu-starvation-lag-audit.md) |
| 资源占用审计（~0.55% 核基线） | [`docs/resource-usage-audit.md`](./resource-usage-audit.md) |
| 宿主实测事实与法务边界 | [`docs/HOST_FACTS.md`](./HOST_FACTS.md) |
| LaunchAgent plist 生成（缺 `ProcessType`） | [`app/install.sh#L27-L48`](../app/install.sh#L27-L48) |
| `BOOT_SOURCE` 计算与 `LaunchServices` 启动 | [`app/daemon.mjs#L76-L86`](../app/daemon.mjs#L76-L86)、[`app/daemon.mjs#L703-L713`](../app/daemon.mjs#L703-L713) |
| 流光每帧布局读与 `omniScan` 过滤序 | [`app/payload/src/17-beam.js#L344-L448`](../app/payload/src/17-beam.js#L344-L448)、[`app/payload/src/11-omni.js#L230-L239`](../app/payload/src/11-omni.js#L230-L239) |
| 大纲 Fiber 桥接与 `onLoadAllOlder` 调用 | [`app/payload/src/10-workbench.js#L108-L169`](../app/payload/src/10-workbench.js#L108-L169)、[`L266-L285`](../app/payload/src/10-workbench.js#L266-L285) |
| 设置中心折叠诊断子卡范式（字幕通道诊断） | [`app/payload/src/19b-settings-page.js#L318-L352`](../app/payload/src/19b-settings-page.js#L318-L352) |
