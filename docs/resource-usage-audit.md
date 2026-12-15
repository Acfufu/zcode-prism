# prism 资源占用审计：实测画像、热点归因与优化建议

- **日期**：2026-12-02（初测窗口 05:40–05:58 UTC+8；优化实施与复测 13:05–13:35 UTC+8）
- **状态**：Implemented & Verified（§6 附带发现由 `5222fc2` + `v0.13.1` 收口；§5 全部 5 项已于 `v0.13.1` 实施并经活体与离线复测，详见 §9）
- **本仓基线**：`main` @ `1b037a7`（v0.13.0）；活实例载荷 `PRISM_VERSION = '0.12.6'`，与基线 `app/payload/boot.js` 一致
- **代际声明（2026-12-16 补）**：本稿全部行号锚点属 `1b037a7`（v0.13.0）代际，该 sha 在主干历史里已不可解析（`git cat-file -t` fatal），故 `probe-anchors --claims` 把本稿 **51** 条锚点整篇记为 `BASE_GONE`——**未打分不等于已通过**；要逐条复核须先恢复该代际的树，直接改稿内行号等于替测量记录改写真值。
- **测量环境**：ZCode 4.1.2（Electron 44.7.0 / Chrome 152），macOS arm64，Node v24.19.0；usage 库 `~/.zcode/cli/db/db.sqlite`（多 GB 级历史库，含 ~88K 行 `model_usage`）
- **采样条件**：5 个 agent 会话并发写库（22 秒内 40 次半秒采样有 21 次 WAL 变动），UI 期间切换过会话，属繁忙态
- **方法**：全程只读，口径与局限见 §7，复测步骤见 §8
- **时效声明（2026-12-07 补）**：本文全部数字为 **`v0.13.1`（2026-12-02）实测快照**，`v0.14.0`–`v0.21.0` 期间的能力扩展（上下文审计、`/context` 检视台、会话泳道、渲染体检与模块能力诊断两张折叠子卡等）**未重跑测量**，因此 DOM 节点数、`<style>` 体量、localStorage 键数与出站请求频率只反映测量时点，不代表当前版本；引用本文件时请按 §8 重测后再填新数（无新测量即不填新数）。
- **锚点口径（2026-12-12 补）**：§1–§6 的源码锚点原先写 `app/payload/boot.js:LINE`——那是 v0.13.1 构建产物的行号，该代际已解析不到，且任何载荷改动都会让整片行号漂移，故现统一改指 `app/payload/src/**` 现行源位。**锚点 = 论断当前所在的源码位置**，不是测量时点的行号；数字与代码状态叙述仍是 v0.13.1 快照，被 §9 修掉的机制在句中以「当时 / 现」限定，免得把现行代码读成旧缺陷。

文中数字分三类，未标注的均为**实测**；由源码推出的标「代码推导」，由现象反推的标「推断」。

---

## 1. 结论

prism 的内存、磁盘、GPU 与样式体量都很小（§4）。CPU 占用轻，但有三处持续空转，合计约 6–7% 个核；按 §5 处理后预估可降到约 0.5%。

| # | 热点 | 实测 | 位置 |
| :- | :--- | :--- | :--- |
| 1 | daemon 每 30s 重扫实例，派生 `lsof` 子进程 | 每次约 1.2s CPU，折合约 3.6% 个核 | `app/daemon.mjs:347`、`app/daemon.mjs:331` |
| 2 | v0.11.0 引入的水位全表扫描 | 每次刷新扫 2 遍（各 18ms），繁忙时每 3s 一次，对应 daemon 自身 1.2%–2.0% | `app/data.mjs:628` |
| 3 | 渲染层热升级后旧代际不回收 | 活页面已 boot 99 代，其中 9 代各跑一份 700ms 试管 `placeVial()` 布局轮询，占 prism 渲染层开销约八成 | `app/payload/src/08-vial.js:55`、`app/payload/src/08-vial.js:512` |

第 1 项在子进程里，`ps`/`top` 看 daemon 本身看不到。

## 2. 实测画像

### 2.1 总表

| 组件 | 指标 | 实测 |
| :--- | :--- | :--- |
| daemon 进程 | CPU | 1.2%–2.0% 个核（3 个 20–22s 窗口：2.0% / 1.15% / 1.86%） |
| | 内存 | RSS 85–111MB（`top` 常驻口径 36MB） |
| | 线程 / FD | 12 / 29 |
| | 套接字 | 1 个监听（Omni 网关 `127.0.0.1:<port>`）、2 条到 CDP 端口的连接、1 条渲染层到网关的连接 |
| daemon 子进程 | `lsof` | 每 ~33s 一次，1.14–1.23s user CPU / 次 |
| 渲染层载荷 | CPU（inclusive） | 273ms / 20.5s = 1.33% wall |
| | DOM | 约 149 节点（全页 33,165） |
| | CSS | 7 个 `<style>`，14.5KB，106 条规则，无 `infinite` 动画 |
| | WebGL | 1 个 WebGL2 上下文，22×54 CSS px（DPR 封顶 2，即 44×108），MSAA 开 |
| | localStorage | 30 个键共 87KB（全页 653 键 / 693KB） |
| 网络 | 出站 HTTPS | 约 174 次/小时（约 4,200 次/天），注入且未暂停时恒定 |
| 磁盘 | 运行时源码 | 383KB，零 npm 依赖 |
| | 状态目录 | 2 个文件共 60B |
| | 日志 | ~781KB / ~1.2 万行 / 多日运行（约 164KB/天），无轮转 |

### 2.2 daemon 进程

稳态行为（代码推导）：

- 每 3s 一次 tick（`app/daemon.mjs:912`）：1 次 `/json/version`、1 次 `/json/list`，每个主页面开一条短连接 WS 做探针。
- 每 60s 一次 `pushData`（`app/daemon.mjs:864`）：2 次配额外呼加本地指标重算。
- WAL mtime 变动且距上次推送 ≥2.5s 时 `pushLocalData`（`app/daemon.mjs:891`）。
- 每 30s 缓存过期后 `detectApp()`：`ps` 加 `lsof -p`（见 §3.1）。

CPU 构成：tick 的 CDP 开销很小——渲染层侧 DevTools 命令耗时实测 2.4ms / 10s。daemon 自身的 1.2%–2.0% 与 §3.2 的扫描耗时吻合（每次刷新 36–53ms，每 3s 一次，折合 1.2%–1.8%）。

### 2.3 渲染层

宿主上下文（同一时段 `top` 采样）：渲染进程 31.4% CPU / 1619MB，GPU 进程 13.5% / 431MB，主进程 2.0% / 226MB。

20.5 秒采样 profile（1ms 间隔）的构成：

| 类别 | 耗时 | 占比 |
| :--- | :--- | :--- |
| `(idle)` | 15,086ms | 73.55% |
| `(program)`（渲染管线等原生工作） | 3,457ms | 16.85% |
| 宿主 JS 触发的原生调用 | 994ms | 4.85% |
| 宿主 JS 自身 | 664ms | 3.24% |
| **prism JS 自身** | **147ms** | **0.72%** |
| **prism 触发的原生调用** | **126ms** | **0.61%** |
| `(garbage collector)` | 36ms | 0.18% |

prism inclusive 合计 273ms，占 wall 的 1.33%，占非空闲时间的 5.04%。按功能拆：

| 功能 | 入口 | 耗时 | 占 prism |
| :--- | :--- | :--- | :--- |
| 试管布局轮询 | 700ms 定时器回调 → `placeVial()`，9 代各一份 | ~222ms | 81% |
| omni 链接扫描 | `omniScan` 及其去抖调度 | ~23ms | 8% |
| 思考字幕 ticker | `thoughtTick` → `thTickerRow()` | ~19ms | 7% |
| EFFORT 同步 | `effortRowSync` | ~4ms | 1% |

`placeVial()` 单次约 0.8ms，读 `offsetHeight` / `getBoundingClientRect`（`app/payload/src/08-vial.js:512`）。

同窗口全页布局约 77 次/秒、样式重算约 134 次/秒，主要来自宿主：原生重头 `setAttribute`（825ms）与 `getBoundingClientRect`（123ms）的最近 JS 调用方都是宿主的 `styles-CcuRr74i.js`。

常驻定时器（代码推导，每代各一份；下表周期为测量时点，700ms / 900ms 两项已按 §5-3 改为事件驱动）：

| 周期 | 回调 | 位置 | 备注 |
| :--- | :--- | :--- | :--- |
| 350ms | `thoughtTick` | `app/payload/src/12-thought.js:821` | 无思考流时只做一次 `querySelector` |
| 700ms | `placeVial()` | `app/payload/src/08-vial.js:55` | 当时回调与函数本身都没有 `zpStale()` 守卫 |
| 900ms | `wbPlaceTrigger` | `app/payload/src/10-workbench.js:875` | 读一次 timeline 的 rect |
| 2s | `effortRowSync` | `app/payload/src/06-hud.js:430` | 变哑后自清 |
| 2.5s | `omniScan` | `app/payload/src/11-omni.js:842` | 全量 TreeWalker |
| 5s | `renderAge` | `app/payload/src/06-hud.js:429` | 变哑后自清 |
| 30s | `peakScan` | `app/payload/src/13-peak.js:518` | 仅模型面板打开时干活 |

另有 3 个监听 `document.body` 子树的 MutationObserver（`app/payload/src/10-workbench.js:1005`、`app/payload/src/11-omni.js:839`、`app/payload/src/13-peak.js:511`），当时各 200ms 去抖（现 omni / wb 仍 200ms 定时器去抖，peak 已改 rAF 合并），流式期间每秒最多触发 5 次 omni 扫描与 5 次 wb harvest。本次采样的会话较小（46–73 个文本节点，无挂载代码块），这两项的逐块布局读未进入样本，开销随挂载的文本节点数线性增长（timeline 虚拟化，上限是挂载窗口）。

常驻可见元素里有两个 `backdrop-filter`：`#zprism-hud`（`app/payload/src/06-hud.js:175`）与 `#zprism-wb-trigger`（`app/payload/src/10-workbench.js:905`），GPU 侧未归因，列为候选项。

### 2.4 用量库查询

以 `readOnly` 打开活库，对 data plane 同款 SQL 各跑 15 次取中位数：

| 查询 | 调用方 | 执行计划 | 中位耗时 |
| :--- | :--- | :--- | :--- |
| 水位 `MAX(rowid), COUNT(*), MAX(completed_at)` | `fetchUsage`（`app/data.mjs:834`）、`fetchSpeed`（`app/data.mjs:964`） | `SCAN model_usage` | 17.97ms |
| 子代理递归 CTE | `fetchSpeed`（`app/data.mjs:1043`） | `SCAN m` | 16.97ms |
| 今日用量聚合 | `fetchUsage` | 索引 `model_usage_started_model_idx` | 0.30ms |
| 上下文行 | `fetchContext` | 索引 `model_usage_session_turn_idx` | 0.03ms |
| 速率行 | `fetchSpeed` | 同上 | 0.05ms |
| 在场会话 | `fetchContext` 等 | — | 0.01ms |

`model_usage` 现有 5 个索引，`completed_at` 不在其中；表体 67.5MB（16,490 页），含索引 90.5MB。

替代写法的实测：

| 写法 | 中位耗时 | 备注 |
| :--- | :--- | :--- |
| 水位全表（现状） | 17.97ms | |
| 同上，连接缓存调到 128MB | 10.50ms | 只治标 |
| `MAX(rowid)` 单独 | ~0ms | 走 rowid B 树 |
| `COUNT(*)` 单独 | 0.01ms | 走最小索引 |
| `MAX(completed_at) WHERE rowid > 最大 rowid − 5000` | 0.20ms | 本次实测值与全表一致 |
| 子代理 CTE 加 `INDEXED BY model_usage_session_turn_idx` | 4.00ms | |

### 2.5 存储与网络

- **磁盘**：运行时源码约 383KB（`boot.js` 为主要载体），入库仅轻量源码与必要资源；本地工作区产生的 `app/evidence`、`.codegraph` 与只读 `reference/` 均不入库。
- **状态目录**：`state.json`、`cooldown` 均在百字节量级。
- **日志**：`~/Library/Logs/zcode-prism.log` 多日累计约 781KB，其中 41% 是 `pushData` 每分钟打印的 `usage fetched in`。
- **localStorage**：字幕缓存 `__zprism-thought-cache` 82.9KB（上限 300 条，`app/payload/src/12-thought.js:176`）；另有 16 个 `__zprism-omni-open:*` 键共 3.9KB，键名含当时的网关 token。
- **出站请求**（代码推导）：`pushData` 每 60s 调 `fetchQuota()`，无缓存，2 次（`app/data.mjs:202`）；`quotaLoop` 每 5 分钟再调一次（`app/daemon.mjs:988`）；重置卡 TTL 120s（`app/data.mjs:220`）。合计每小时 120 + 24 + 30 = 174 次。

## 3. 热点归因

### 3.1 `lsof` 重扫

`detectAppCached()` 的缓存 30s 过期（`app/daemon.mjs:54`），过期后无条件重跑 `detectApp()`：`ps -eo`（30ms）加 `lsof -n -P -p <pid>`（`app/daemon.mjs:331`）。

实测：

- `lsof` 单次 user CPU 1.14–1.23s，耗时与目标进程无关（ZCode 主进程 218 个 FD 1.14s，daemon 27 个 FD 1.15s，登录 shell 8 个 FD 1.20s），是本机的固定开销。
- 后台采样抓到 daemon 在 05:54:51、05:55:24 各派生一次 `lsof`，间隔约 33s。

pid 存活、CDP 端口在答时，这次重扫不产生新信息。`lsof` 的用途是按 userData 目录下的打开文件区分同一 `.app` 的多个实例，只在需要确认归属时才用得上；`relaunchWithCdp()` 在 TERM 前有独立的 `detectApp()` 复检（`app/daemon.mjs:446`），不受影响。

### 3.2 水位全表扫描

`readWatermark()`（`app/data.mjs:621`）取 `MAX(rowid), COUNT(*), MAX(completed_at)` 作缓存键。`completed_at` 无索引，SQLite 只能全表扫。

- **引入点**：v0.11.0（`dca495a`，2026-12-02 02:59），`git log -S"MAX(completed_at)"` 可查。日志里 `usage fetched in` 的中位数此前是 0–1ms，最近 200 次是 28ms（p95 42ms，最大 183ms）。
- **每次刷新扫两遍**：`fetchUsage` 与 `fetchSpeed` 各调一次 `readWatermark()`，缓存命中也要付。
- **静默空转**：`pushLocalData` 先 `refreshLocalMetrics()` 再比对签名，WAL 因聊天行变动但用量行未变时白付 36ms，且这一步不打日志。
- **水位变化时追加**：子代理 CTE 再全扫一次 17ms；`providerFirstChunkImmediate()` 的 500 行回归采样也按水位失效重跑（未单独计时）。

多会话并发时 WAL 几乎连续变动，以上每 3s 触发一次。纯空闲时只剩 60s 周期，这一项降到约 0.06%。

### 3.3 代际泄漏

`boot.js` 每次 mount 新建 7 个 `setInterval`，其中 5 个从不清除，只靠回调里的 `zpStale()` 提前返回；8 个 MutationObserver 升级后都不 `disconnect`；13 个 document/window 监听（document 11、window 2）不移除，全文件只有 1 处 `removeEventListener`（12-05 口径，源在 `app/payload/src/01-core-runtime.js:100`；现 `boot.js` 已 4 处）。

活页面现状：`window.__zpGen` = 99（文档存活约 15.3 小时，即约每 10 分钟一次 boot）；profile 中 `placeVial` 出现在 9 个不同 scriptId 上，合计 11 个 prism scriptId 有采样命中。

- `placeVial()`（`app/payload/src/08-vial.js:512`）当时没有 `zpStale()` 守卫，且按共享的 `#zprism-vial` id 操作：拿到过数据的旧代每 700ms 照常读布局，9 代叠加就是 §2.3 里那 81%。
- 其余变哑回调按代码推算每代每秒约 5.8 次，99 代约 577 次/秒，单次不到 1µs；profile 中 `zpStale` 自身 4.9ms / 20.5s 与此吻合。CPU 上可忽略，但页面重载前只增不减。

99 代是开发机上反复热挂载与测试累积的；普通用户升级次数少，量级小得多，机制相同。

## 4. 确认轻量的部分

- **内存**：daemon RSS 85–111MB；载荷约 149 个 DOM 节点、14.5KB CSS。
- **GPU**：试管画布 44×108，液面静止即停 rAF，无 `infinite` CSS 动画。
- **磁盘**：零依赖，运行时 383KB。
- **SQLite**：除 §3.2 的两处外全部走索引，连接只读、空闲 60s 释放。
- **网关**：`createReadStream` 流式读文件，文本切片上限 2MB，字幕翻译缓存上限 2000 条，并发上限 2。
- **日志**：约 164KB/天，现阶段不需要轮转。

## 5. 优化建议（按收益排序）

| # | 改动 | 位置 | 预估收益 |
| :- | :--- | :--- | :--- |
| 1 | 缓存 pid 存活且端口在答时不重扫，只在失效时全扫（或把 TTL 拉到 10 分钟以上） | `app/daemon.mjs:347` | 省约 3.6% 个核 |
| 2 | 水位改 `MAX(completed_at) WHERE rowid > 上次水位`；一次刷新内复用同一水位；CTE 加 `INDEXED BY` 或按子会话逐个走索引 | `app/data.mjs:628`、`app/data.mjs:964`、`app/data.mjs:1043` | daemon 降到约 0.1%–0.2% |
| 3 | 700ms 回调与 `placeVial()` 加 `zpStale()` 守卫并自清；热升级时清掉旧代的定时器、观察者、监听；`placeVial` / `wbPlaceTrigger` 改 ResizeObserver | `app/payload/src/08-vial.js:55`、`app/payload/src/08-vial.js:512`、`app/payload/src/10-workbench.js:875` | 渲染层 prism 1.33% 降到约 0.3% |
| 4 | `quotaLoop` 与 `pushData` 的配额拉取二选一；配额是 5 小时/周窗口，60s 可放宽到 5 分钟 | `app/daemon.mjs:988`、`app/daemon.mjs:867` | 出站请求降到约三分之一 |
| 5 | `__zprism-omni-open:*` 键设上限 | omni 面板位置记忆 | 防止无限增长 |

第 2 项的注意点：行以 `status='running'` 插入、完成后原地 UPDATE，完成 UPDATE 几乎总落在最新的行上；回看窗口外的迟到完成会漏检，可保留 60s 周期的一次全表校准兜底（18ms / 60s ≈ 0.03%）。

第 4 项的顺带清理：`lastQuotaAt`（`app/daemon.mjs:128`）只写不读。

## 6. 附带发现：活实例的试管引擎未初始化

**现象**：当前活页面的第 99 代有 ctx 数据（`getContext()` 非空），但 `__zprism.vial.state()` 返回 `null`；画布停在默认的 300×150（从未渲染），元素带 `zp-vial-gl` 类，此时 CSS 液柱被 `.zp-vial-gl .zp-vfill{visibility:hidden}`（12-02 类名，同名规则现在 `app/payload/src/08b-vial-pop.js:74`，填充类已改 `.zp-vc-fb`）隐藏。按 CSS 推导试管不可见，未截图目视确认。

**同源佐证**：DOM 里有 7 个同 id 的 `#zprism-thought-sub`。

**推断的因果链**（残留状态是实测的，具体由哪次操作留下未确认）：

1. 有工具只做部分卸载就重新 boot，例如 `app/tools/hud-i18n-quota-test.mjs:465` 只删 HUD 与其样式，`app/tools/hud-layer-test.mjs:313` 不清 `[data-zprism-owned]`。
2. `zpStart()` 当时在 `window.__zprism` 不存在时不清扫（12-02 行为，§9.1「§6 尾项」已收口；现行入口无条件 `zpSweepStale()`，见 `app/payload/src/20-boot.js:45`），残留的 `#zprism-vial` 留在页面上。
3. 新代拿到 ctx 后 `renderVial()` → `buildVial()` 发现元素已存在，直接返回（`app/payload/src/08-vial.js:364`），`vialPhys()` 没被调用。
4. `renderVial()` 里 `if (p)` 不成立，渲染循环永不唤醒。

`thBuildSub()`（`app/payload/src/12-thought.js:493`）每次 mount 都新建一个字幕元素，`zpSweepStale()`（`app/payload/src/01-core-runtime.js:326`）的清单里没有它，重复 id 由此累积。下一次 daemon 驱动的完整卸载重挂载会自愈。

**修复方向**：`zpStart()` 在 API 缺失时也清扫已知残留；或 `buildVial()` 对非本代创建的元素重建；测试工具统一复用 daemon 的 `UNMOUNT_SNIPPET`。

## 7. 验证口径与局限

- **只读**：CDP 只用 Performance / Memory / 采样 profiler 与无副作用的 evaluate；SQLite 以 `readOnly` 打开跑 daemon 同款 SQL；OS 侧用 `top`、`lsof`、子进程采样。
- **归因方法**：渲染层数字来自 V8 采样 profiler（1ms × 20.5s）的 inclusive 时间，按 `boot.js` 函数名把被求值脚本的 scriptId 归为 prism，原生调用按最近的 prism 调用方归属。
- **无 A/B 基线**：没有「无 prism」对照，主题 CSS 对宿主样式重算的增量、GPU 进程里 prism 的份额都没有测。
- **繁忙态采样**：数字取自多会话并发写库、UI 切会话的时段；纯空闲时 §3.2 会明显下降，§3.1 不变。
- **测量期干扰**：daemon 中途被外部重启过一次（pid 18473 → 46745，SIGTERM，非本次探测触发），数字全部取自 46745。
- **未覆盖**：`wbHarvest` 的逐代码块布局读（采样会话无挂载代码块）、`providerFirstChunkImmediate` 的耗时、sandbox 载荷（当前无插件 iframe）。

## 8. 复测方法

探测脚本是 `/tmp` 下的一次性文件，未入库；步骤如下，可据此重写。

1. **daemon CPU**：`ps -o time= -p <pid>` 前后相减除以窗口时长；同时用 `tail`/`wc -l` 看日志行数，区分有推送与静默窗口。
2. **子进程**：每 0.25s 跑一次 `pgrep -P <pid>`，记录子进程名与出现时间；单次开销用 `/usr/bin/time -p lsof -n -P -p <pid>`。
3. **渲染层普查**：经 CDP `Runtime.evaluate` 只读统计 `__zpGen`、`#zprism-*` 各根的节点数与样式字符数、canvas 尺寸、localStorage 键长；`Performance.getMetrics` 与 `Memory.getDOMCounters` 取前后差。
4. **渲染层归因**：`Profiler.setSamplingInterval(1000)` → `Profiler.start` → 等 20s → `Profiler.stop`，按 `boot.js` 的函数名集合筛出 prism 的 scriptId，分别累计 JS 自身与原生调用的 self time。
5. **用量库**：`new DatabaseSync(path, { readOnly: true })`，对每条 SQL 用 `performance.now()` 计时 15 次取中位数，`EXPLAIN QUERY PLAN` 看计划。

---

## 9. 实施与复测（v0.13.1，2026-12-02）

§5 全部 5 项建议与 §6 剩余尾项已在工作树实施并热升级至活体实例（`PRISM_VERSION = '0.13.1'`，ZCode `<zcode_pid>` 零重启）。

### 9.1 改动摘要

| §5 | 实施内容 | 改动位置 |
| :- | :--- | :--- |
| 1 | `detectAppCached()` 在缓存 pid 存活且 CDP 已健康附着（`attachedPort` 非空且 `cdpMissStreak === 0`）时跳过 `ps+lsof` 重扫；非稳态 TTL 拉到 10 分钟，`relaunchWithCdp()` 保留 TERM 前独立 `detectApp()` 复检 | `app/daemon.mjs` |
| 2 | `readWatermark()` 拆为 `MAX(rowid)` + `COUNT(*)` + 近 2000 行尾部 `MAX(completed_at)`，保留 60s 全表校准兜底；导出 `readUsageWatermark()` 供单次刷新内 `fetchUsage()` / `fetchSpeed()` 复用；子代理聚合改为两步查询（先 CTE 查 `session` 表拿子会话 ID，无子会话 0.007ms 返回，有子会话分块 `WHERE session_id IN (...)` 自动走 `model_usage_session_turn_idx`，无需 `INDEXED BY` 保持对无索引夹具兼容）；顺带将已稳定 provider（样本 ≥ 5）的 OLS 首块斜率缓存 10 分钟 | `app/data.mjs`、`app/daemon.mjs` |
| 3 | `boot.js` 引入本代资源注册表 `window.__zpCleanup`（在 `zpSweepStale()` 与 `daemon.mjs` `UNMOUNT_SNIPPET` 对称调用，静态棘轮锁死），热升级或卸载时释放 100% 定时器、观察者、全局监听与 rAF；3 处原先在 `zpStart()` 前启动的主题观察者/定时器收口进挂载期，同版本 `touch()` 零分配；移除 `placeVial`（700ms）与 `wbPlaceTrigger`（900ms）轮询，改为针对 `composer`/`#zprism-hud`/`timeline` 的 `ResizeObserver` + `window.resize` + 节点变更触发，位置未变不写 DOM style；`html.dark` 翻转同步并入主题 `MutationObserver` | `app/payload/boot.js`、`app/daemon.mjs` |
| 4 | 删除重复的 `quotaLoop` 定时器，改为单一 `refreshRemoteQuota()`，启动预热 1 次、`pushData` 每 5 分钟拉取 1 次；清理只写不读的 `lastQuotaAt` | `app/daemon.mjs` |
| 5 | `omniExternalOpen()` 改为单一有界键 `__zprism-omni-open`（上限 16 条、60s TTL、剥除 `token=`/`t=` 参数），`omniBuild()` 启动时自动清扫历史遗留的 `__zprism-omni-open:*` 键 | `app/payload/boot.js` |
| §6 尾项 | `5222fc2` 已修孤儿试管重建与无条件 `zpSweepStale()`；本轮补齐 `thBuildSub()` 防重清理、`hud-layer-test` 与 `uitest-v03/v04/v05/v07` 内联卸载调用 `__zpCleanup()` | `app/payload/boot.js`、`app/tools/*` |

**实施中实测抓到的回炉点**：首版 `ResizeObserver` 观测了 `document.body` 与 `composer.parentElement`，且 `wbHarvest()` 每次流式收割（200ms）都调度了 `vialSchedulePlace()`，导致首轮活页 V8 Profiler 中新代 `placeVial` 反而占了 53ms；收紧为只观测 `composer`/`#zprism-hud`/`timeline` 且仅在锚点节点变化或可见态翻转时重定位后，新代 `placeVial` / `wbPlaceTrigger` 在 20.5s 采样中均降为 0ms。

### 9.2 复测结果对照

复测沿用 §8 相同只读口径（同款 ~88K 行量级活库；活体 daemon `<daemon_pid>`，ZCode `<zcode_pid>`）：

| 指标 | 优化前（§2 基线） | 优化后（v0.13.1 实测） | 说明 |
| :--- | :--- | :--- | :--- |
| daemon 子进程 `lsof` | 每 ~33s 一次，1.14–1.23s CPU（~3.6% 个核） | **0 次 / 45s（0.00% 个核）** | 45s 稳态窗内 0.2s 轮询 `pgrep -P`，无子进程派生 |
| daemon 自身 CPU（繁忙态） | 1.2%–2.0% 个核 | **0.27% 个核**（0.12s / 45.06s） | 窗口内 45 次 WAL 变动，含 1 次 60s 全表校准 |
| 水位查询中位数（活库） | 17.97ms × 2 / 刷新 | **0.78ms**（并发忙态）× 1 / 刷新；单进程无竞争 0.09ms | 60s 全表校准 25.6ms（≈ 0.04% CPU） |
| 子代理查询（`fetchSpeed` miss） | 16.97ms（全表扫 `SCAN m`） | 无子代理 **0.077ms**；百级子代理父会话 **0.855ms** | 两步查询自动走索引 |
| 出站 HTTPS（代码推导） | ~174 次/小时 | **~36 次/小时**（降 79%） | `fetchQuota` 12×2 + `fetchResetStatus` 12×1 |
| 渲染层新代 CPU（活页 20.5s） | 273ms / 20.5s = 1.33% wall | **57.5ms / 20.8s = 0.28% wall**（`placeVial`/`wbPlaceTrigger` 均为 0ms） | 老文档未 reload 前，pre-v0.13.1 遗留旧代因未接入 `__zpCleanup` 仍有 346.9ms 遗产，首次 reload 后清零 |
| 渲染层纯净多代升级（Headless 10s） | 9 代叠加泄漏 | 6 代热升级后活 scriptId **= 1**，**30.4ms / 10.0s = 0.30% wall** | 含每 250ms 持续流式写入；前 5 代零采样命中 |
| 活页试管引擎与残留 | `vial.state() === null`、300×150、`#zprism-thought-sub` × 7、`__zprism-omni-open:*` × 16（3.9KB） | **WebGL2 正常（44×108）**、`#zprism-thought-sub` **× 1**、旧 `omni-open:*` **0 个**（单键 244B）、LS 键 30 → **15** | 全部收口 |

综合稳态 CPU（daemon 自身 0.27% + `lsof` 0.00% + 新代渲染层 0.28%）合计约 **0.55% 个核**，达到 §1 预估目标（约 0.5%）。

### 9.3 回归验证

- **离线 12 套（`CI=true` 零 SKIP）**：**471/471 PASS**（`static-ratchet-test` 45/45 含 `__zpCleanup` 对称门禁、`data-plane-test` 85/85 含 §13 增量水位/60s 校准/复用/两步子代理、`persist-orphan-test` 46/46 含 Scenario F 多代零泄漏/无 700·900ms 轮询/有界去 token `omni-open`、`relaunch-guard-test` 12/12 及其他 8 套全绿）。
- **活体 6 套**：`probe-v093-accept` 10/10、`uitest-v03` 26/26、`uitest-v04` 19/19、`uitest-v05` 24/24、`uitest-v07` 15/15、`uitest-v10` 17/17，合计 **111/111 PASS**。

