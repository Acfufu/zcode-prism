# 深化成本审计：HANDOFF「下一步」全量深化的体积与运行时预算

- **日期**：2026-12-09（测量窗口 06:45–08:10 UTC+8）
- **基准**：`v0.23.0` 未发版增量，`boot.js` = `#462fb00c508f6fab`（909,126 B / 18,873 行源码 / 46 模块），活体 ZCode 4.2.0（Chromium 152）本轮只读普查同一时刻 `gen=703`
- **性质**：**分析快照，不是决策文档**。§6 的决策点（mermaid 路线、存档落点、翻译外呼面）按纪律留 [docs/DECISIONS.md](DECISIONS.md) 由维护者拍板；本文只给数字与落点。
- **口径**：文中数字分三类——**实测**（活体只读 CDP / 一次性 headless Chrome / `ps` / `wc`）、**代码推导**（按源码结构折算）、**外推**（按实测斜率线性放大，非测量值）。未标注者均为实测。
- **时效声明**：所有运行时数字是 2026-12-09 快照。引用本文件前按 §8 重测；无新测量不填新数（同 [resource-usage-audit.md](resource-usage-audit.md) 的口径纪律）。上一轮对话口报的两个高估值（设置四轴 +55–75 KB、试管图例 +8–14 KB）已在 §4 按源码修正为 +23–41 KB / +3–6 KB。
- **范围**：只覆盖 [HANDOFF.md](../HANDOFF.md) §下一步 1–11，不包含任何尚未排期的想法。

---

## 1. 结论

**三面模型**：膨胀落在三个代价差一个数量级的面，必须先分清再谈总量。

| 面 | 载体 | 代价形态 | 现状 |
| :--- | :--- | :--- | :--- |
| 常驻注入 | `app/payload/src/` → `boot.js` | 每次热升级/刷新冷解析，常驻 DOM/CSS/定时器 | 909 KB / 436 元素 / 457 CSS 规则 |
| 打开态网关页 | `omni-workbench.mjs` / `context-page.mjs` → 宿主内 iframe | 只在面板打开期间占内存，关即销毁文档 | 45.7 KB / 49.7 KB HTML，打开态 17 / 66 元素 |
| daemon 进程 | `daemon.mjs` + `data.mjs` + `omni.mjs` + `translate.mjs` | 只涨 RSS 与外呼请求 | RSS 59 MB（本轮实测），出站 ~36 次/h |

**全量深化（不含 Phase 4）的两档投影**：

| 指标 | 现在 | 保守（下限） | 按仓库既有密度（×1.8–2.2） |
| :--- | :--- | :--- | :--- |
| `boot.js` | 909 KB | **0.96–1.01 MB**（+6–11%） | **1.01–1.13 MB**（+11–24%） |
| 冷挂载（实测 20.6 ms） | 20.6 ms | 22–23 ms | **23–26 ms** |
| prism CSS / 规则 | 65 KB / 457 | 68–74 KB / 490–540 | 72–85 KB / 500–560 |
| prism 常驻 DOM | 436 | 440–470 | 450–500（多数深化落在惰性/网关页，不进常驻） |
| localStorage | 88.7 KB | +0.5–2 KB（偏好键） | +2–5 KB；存档若留 LS 另 +50–300 KB（不建议，见 §6.2） |
| daemon RSS | 59 MB | 64–74 MB | 70–80 MB（含存档 SQLite 页缓存） |
| 稳态 CPU | 0.55%（v0.13.1 快照，未重测） | 0.65–0.85% | 0.8–1.1%；若每卡新增轮询则 1.5–2.5% |
| 出站 HTTPS | ~36 次/h | +30–120 次/h（活跃会话） | +150–500 次/h（翻译类默认开） |
| 发布产物 raw | 1.54 MB | 1.63–1.70 MB | 1.8–2.1 MB（自研 mermaid 子集上界） |
| 离线测试面 | 1.82 MB / 75 文件 / 39 套件 | 2.2–2.4 MB / ~85 文件 / ~46 套 | 2.4–2.6 MB / ~90 文件 / ~49 套 |
| 本机全量 `check.mjs` | ~245 s（HANDOFF 记录） | 300–360 s | 340–420 s |

**三条硬结论**：

1. **常驻面只涨 11–24%，真正的涨幅在测试面（+13–20% 文件量）和打开态网关页**。深化 Omni 几乎不碰 `boot.js`——检视台是独立的网关页文档（[app/payload/src/11-omni.js:429](../app/payload/src/11-omni.js)；[app/omni.mjs:1425](../app/omni.mjs)）。
2. **唯一能把产物体积翻倍以上的单项是 mermaid vendor**：官方 `mermaid@11/dist/mermaid.min.js` 实测 **3,572,661 B raw / 976,684 B gzip**（UMD 已含 d3 等内部依赖），产物会从 1.54 MB 到 ~5.1 MB。且它与 [NOTICE](../NOTICE) §2「No code from external GPL/MIT reference repositories is copied into `app/` or `poc/` deliverables」及零依赖红线正面冲突——必须单独立项，不算进深化预算（§6.1）。
3. **表格深化其实是还债**：现状 `renderTable` 全量落 DOM（[app/omni-workbench.mjs:240](../app/omni-workbench.mjs)），实测 1 MB CSV（2 万行×6 列）→ **160,031 节点 / 构建 47.5 ms / 布局 631 ms**，且这是发生在宿主渲染进程里的布局。网关侧 `max/offset/nextOffset` 通道已存在（[app/omni.mjs:1217](../app/omni.mjs)），分页/虚拟化的增量主要是 UI 字节，收益是拆掉这颗雷。

---

## 2. 当前基线（2026-12-09 实测）

| 面 | 指标 | 值 | 方法 |
| :--- | :--- | :--- | :--- |
| 载荷源码 | `boot.js` | 909,126 B / 18,873 行；gzip -9 = **239,658 B** | `wc -c` / `gzip -c` |
| 载荷结构 | 模块数 | 46（`build.mjs` MODULES；单模块上限 1,200 行） | `payload-build-test` |
| 冷挂载 | 一次性 headless Chrome 内 `eval(boot.js)` | **20.6 ms**（首跑；二次执行 0.2 ms＝同代早退） | `/private/tmp/zp-bootcost.mjs` |
| 活体常驻 | prism 自有元素合计 | **436**（`tps-dash` 197、`vial-pop` 163、`hud` 31、`vial-dock` 10、`wb-outline` 8…）；页面总 3,390 / 全文档 8,907 | 只读 CDP 普查 |
| 活体 CSS | 14 个 `<style>` | **64,946 B / 457 规则**（v0.13.1 审计时 14.5 KB/106 规则 → 一周 4.5×） | 同上 |
| 活体 LS | `__zprism*` | **28 键 / 88,744 B**（`__zprism-thought-cache` 独占 87,467） | 同上 |
| daemon | RSS / 运行时长 | **59 MB** / 3h20m（`pid=$(cat daemon.pid)`） | `ps -o rss=` |
| 出站 | 代码推导 | 3 次/轮 × 12 轮/h ≈ 36 次/h（monitor + mcp + reset 各 1） | `data.mjs` 三个 URL 常量 |
| 网关页 | workbench 打开态 | 45.7 KB HTML（CSS 10.4 KB 内联），17 元素，DCL ~110 ms | headless 加载 `renderWorkbenchHtml` 产物 |
| 网关页 | context 打开态 | 49.7 KB HTML（CSS 9.3 KB），66 元素 | 同上 `renderContextPageHtml` |
| 发布产物 | common+docs+macos 闭包 | **1,542,404 B raw**；逐文件 gzip 合计 **440,144 B**（`boot.js` 占 raw 59%） | manifest 逐文件称量 |
| 日志 | `~/Library/Logs/zcode-prism.log` | 1,472,909 B / 20,478 行（多日累计，无轮转） | `ls -l` / `wc -l` |
| 测试面 | `app/tools` | 1,824,661 B / 75 个 `.mjs` / 39 套件（`check.mjs --list` 为真源） | `wc -c` / `--list` |
| 静态契约 | 扫清清单 | `zpSweepStale` 35 个 `zprism-*` ID + 2 style-only + 10 个 `data-zp*` 属性；daemon `UNMOUNT_SNIPPET` 逐字镜像（[app/daemon.mjs:91](../app/daemon.mjs)） | 源码计数 |
| 偏好键门禁 | `REVIEWED_PREF_KEYS` | 26 条（[app/tools/static-ratchet-test.mjs:1311](../app/tools/static-ratchet-test.mjs)）；LS 键 ↔ `SECURITY.md`/README 双向锁 | 同上 |
| 色值棘轮 | `ratchet-baseline.json` | `boot.js: 23 / sandbox.js: 0 / omni-workbench.mjs: 133` | 文件原文 |

> CPU 0.55% 是 [resource-usage-audit.md](resource-usage-audit.md) 的 `v0.13.1` 快照，`v0.14–v0.23` 未重测（审计文档自述）；本表不据此填新数。

---

## 3. 成本模型（斜率与类比，均为实测回填）

| 系数 | 值 | 来源 |
| :--- | :--- | :--- |
| 每个新 payload 模块 | **≈ 25.6 KB** `boot.js` | v0.16 (268,719 B/21) → v0.23 (907,698 B/46)：`(907,698−268,719)/(46−21)` |
| 每个新离线套件 | **≈ 36.9 KB** 测试源码 | `app/tools` (1,824,661 B/75) 对 v0.16 (641,927 B/43) |
| 设置轴（schema 驱动） | **+3–5 KB** payload + ~2 KB i18n/轴，**19b 零改动** | v0.18 实测 numstat：19c +33/−15、i18n +57/−4、06-hud +78、beam/rim +30、19b 未改 |
| 每张卡的 CSS | **≈ 4.6 KB** / style 块 | 活体 64,946 B ÷ 14 块；`VIAL_POP_CSS` 单块 ~20 KB（[app/payload/src/08b-vial-pop.js:40](../app/payload/src/08b-vial-pop.js)） |
| 冷挂载线性度 | **≈ 2.3 ms / +100 KB** 源码 | 20.6 ms @ 897,723 字符（UTF-8 3 字节中文令字节数略高） |
| 表格节点公式 | `rows × (cols + 2) + ~30` | 实测 200/2,000/20,000 行三点拟合 |
| 表格悬崖 | 1 MB CSV → 160,031 节点 / 布局 631 ms；2 MB 上限 → ~32 万节点 / ~1.3 s | 实测 + 线性外推到 `MAX_TEXT_SLICE_BYTES`（[app/omni.mjs:19](../app/omni.mjs)） |
| 单文件负增长也真实 | v0.18 的 P2 两轴合计 payload 仅 +232 行 | schema 复用 `seg/switch/steps` 时渲染层与 CSS 零改动 |

**静态契约税**（每项深化都要过，与字节无关的人工面）：

- 新增顶层 DOM ID / `[data-zprism-owned]` / `data-zprism*` 属性 → 对称补 `zpSweepStale`（[app/payload/src/01-core-runtime.js:329](../app/payload/src/01-core-runtime.js)）与 `UNMOUNT_SNIPPET`（[app/daemon.mjs:91](../app/daemon.mjs)）；
- 新增 `__zprism-*` 偏好键 → `REVIEWED_PREF_KEYS` + `SECURITY.md`「本地驻留内容」与 README 披露（L3 门禁，LESSONS #20）；
- 新增裸色值 → `ratchet-baseline.json` 走 `--update-baseline`；
- 涉及 `config.json` 键 → `CFG_BRIDGE_SPECS` 9 键白名单（[app/config-bridge.mjs:82](../app/config-bridge.mjs)）+ `config-bridge-test`；
- 单模块 > 1,200 行（`payload-build-test` 硬拦）→ 必拆模块，模块数本身进冷挂载斜率。

---

## 4. 逐项台账（HANDOFF §下一步 1–11）

> 单位 KB；「测试」含离线套件 + 新增活体套件。落点行号为 2026-12-09 工作树，改码时以 grep 复核。

| # | 项 | 落点 | Δboot.js | Δ网关页 | Δdaemon | Δ测试 | 门禁 / 披露 |
| :- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | Omni 表格深排（过滤/排序/分页/列宽） | `renderTable` [omni-workbench.mjs:215](../app/omni-workbench.mjs) + CSS :1179 | +1–2 | **+12–19** | 0（`max/offset/nextOffset` 已有） | +25–40 | 表格视图偏好若持久化 → 新 LS 键 |
| 1b | mermaid 矢量镜（自研净室子集） | 新 `.mmd` 分支（`mount` :1005 / `renderText` :166） | +1–3 | **+150–350**（惰性） | 0 | +40–80 | **红线 #1 / NOTICE §2 冲突，见 §6.1** |
| 1c | 图片 pan-zoom + 背景切换 | 裸 `<img>` :1016 + `.wb-img` CSS :1314（棋盘已硬编码） | 0–1 | +6–12 | 0 | +10–20 | 偏好键可复用 `__zprism-omni-panel` 模式 |
| 1d | 逐帧步进对齐帧率 | `FRAME_STEP=1/30` :32 → `requestVideoFrameCallback` 或 `/meta` 增 `fps` | 0 | +2–4 | +2–4 | +10–20 | — |
| 2 | 思考字幕双语存档回看 | `12-thought` + 新存储面 | +15–25 | +15–30（回看页签） | +8–15 | +40–60 | **§6.2 落点决策 + 披露** |
| 2b | OS 系统代理检测 | `platform.mjs` 平台函数模式（纯函数 + 注入 env） | 0 | 0 | +4–8 | +15–25 | macOS `scutil` / Win 注册表 / Linux env；新探测函数进 linux/windows-runtime 套件 |
| 2c | 工具摘要 / 会话标题翻译 | `translate.mjs` + `12-thought` 触发 | +10–18 | +3–6 | +8–15 | +30–50 | **§6.3：无现成 tool-call 锚点；出网面披露** |
| 3 | 试管悬停切片图例 | 复用 `vialSegHoverLine`（[08e-ctx-break.js:181](../app/payload/src/08e-ctx-break.js)）+ 骨架插槽 [08b:723](../app/payload/src/08b-vial-pop.js) | +3–6 | 0 | 0 | +15–25 | 复用既有 `brkMessages` 词条，i18n 0；`08b` 已 1,169 行（97% 上限）→ 大概率拆模块 |
| 4 | MCP iframe 事件收紧 | 删 daemon 800 ms `pollSandboxTheme` + debounce 探针（[app/daemon.mjs:1127](../app/daemon.mjs)） | 0–1 | 0 | **−1 interval / −1 timer**（净零或负） | +10–20 | `sandbox.js` 194 行零监听，页面侧无可删；`SANDBOX_UNMOUNT` 对称不变 |
| 5 | Phase 4 原生扩展壳（已拍板延后） | 新注入面 | +20–40 | 0 | +30–60 | +60–120 | 不计入主预算 |
| 6/7/11 | 上游观察 / zai 实证 / 边界夹具 | 文档 + `poc/` | 0 | 0 | 0 | +5–55 | 夹具出仓即 0 运行时字节 |
| 8 | 子代理遥测扩字段 | `08d-subagent-card`（348 行 / 14 函数）+ `data.mjs` CTE | +2–4 | 0 | +2–4 | +10–20 | 改 4 层：SQL select / rollup 默认 / 行模板 +2 i18n；daemon 透传不改 |
| 10 | 设置中心 P2 四轴（统计三态 / 推理条开关 / 强调色 / 忽略减动效） | `19c` schema（28 行）+ 各轴引擎 | **+23–41** | 0 | 0（新轴是 LS 偏好，不入 config.json） | +50–80 | 19b 零改动；每轴 ~2 KB i18n；4 个新偏好键进 `REVIEWED_PREF_KEYS` |

**逐项说明（只记非显然处）**：

- **1 表格**：`/meta` 已支持 `max`/`offset` 并回 `nextOffset`（[app/omni.mjs:1217](../app/omni.mjs)、[:1245](../app/omni.mjs)），默认 256 KB、上限 2 MB——分页/增量拉取**网关零改动**。CSP 现状 `default-src 'self'` + inline 已允许，拖拽排序与下载无需放宽；只有「粘贴图片」需要给 iframe 加 `allow="clipboard-read"`。
- **1b mermaid**：落点是网关页（惰性），不影响常驻。但「自研子集」的 150–350 KB 是**代码量下限**，真正成本是写 Sugiyama 分层布局 + 时序图排版的工作量（周级）；**该区间置信度低**，宁可按 350–500 KB 规划。
- **2 存档**：现缓存每 put 一次全量 `JSON.stringify` 回写 localStorage，QuotaExceeded 被静默吞（[app/payload/src/12-thought.js:180](../app/payload/src/12-thought.js)）；300 条已占 87 KB。存档回看若沿用 LS 会放大写放大且不可观测，落点为**自有状态目录**（红线 3 只禁写宿主 `~/.zcode`，自有目录 daemon 常态可写）。
- **2b 代理**：全仓无 `scutil`/`HTTP_PROXY` 读取（仅测试注释提及），需新增；`platform.mjs` 的单函数成本参照 `notificationCommand`/`readProcEnv` 约 0.5–1.2 KB。
- **2c 标题/工具摘要**：会话标题 `[data-testid="v4-session-title"]`（[app/payload/src/10-workbench.js:306](../app/payload/src/10-workbench.js)）存在但宿主渲空串；工具摘要没有任何选择器/hook，需先写探测。每轮新增请求 = 1（标题）+ 工具调用数（摘要），见 §6.3 公式。
- **10 设置轴**：与上一轮口报的 +55–75 KB 相比大幅下修，依据是 v0.18 实测：schema 复用 `seg/switch/steps` 时 19b 与 CSS 零改动；真正的增量是各轴引擎（06-hud 统计、07-effort 开关、03-themes 强调色、跨模块减动效）。

---

## 5. 汇总投影（不含 Phase 4）

两档的定义：**保守** = 只实现功能最小面；**既有密度** = 历史上每个「深化」都附带的 i18n 扩面、诊断/空态行、`*RefreshIfOpen` 重绘钩子与设置联动，实测折算 ×1.8–2.2。

| 指标 | 现在 | 保守 | 既有密度 |
| :--- | :--- | :--- | :--- |
| `boot.js` | 909 KB / 46 模块 | 0.96–1.01 MB / 48–50 模块 | 1.01–1.13 MB / 50–53 模块 |
| 冷挂载（每次热升级/刷新） | 20.6 ms | 22–23 ms | 23–26 ms |
| prism CSS | 65 KB / 457 规则 | 68–74 KB / 490–540 | 72–85 KB / 500–560 |
| prism 常驻 DOM | 436 | 440–470 | 450–500 |
| 网关页 workbench（打开态） | 53 KB 源码 / 45.7 KB HTML | 250–300 KB / ~240 KB HTML（含自研 mermaid） | 300–480 KB；裁掉 mermaid 则 65–118 KB |
| localStorage | 88.7 KB | +0.5–2 KB | +2–5 KB（存档走磁盘，见 §6.2） |
| daemon RSS | 59 MB | 64–74 MB | 70–80 MB |
| 稳态 CPU | 0.55%（未重测） | 0.65–0.85% | 0.8–1.1%；**若破坏观察者纪律、每卡加轮询 → 1.5–2.5%** |
| 出站 HTTPS | ~36 次/h | +30–120（活跃会话） | +150–500（翻译默认开） |
| 发布产物 raw | 1.54 MB | 1.63–1.70 MB | 1.8–2.1 MB（自研 mermaid 上界） |
| 发布产物 gzip | ~440 KB | 470–500 KB | 520–600 KB |
| 离线测试面 | 1.82 MB / 75 文件 / 39 套 | 2.2–2.4 MB / ~85 / ~46 | 2.4–2.6 MB / ~90 / ~49 |
| 本机全量 `check.mjs` | ~245 s | 300–360 s | 340–420 s |
| 活体套件 | 14 套 | 18–20 | 20–24 |
| 日志 | 1.47 MB / 20,478 行 | +0.3–1 MB/多日 | +0.5–2 MB/多日 |

**对照：mermaid vendor 一行**——产物 1.54 MB → **~5.1 MB raw / ~1.4 MB gzip**，网关页每次带图打开多付 ~3.57 MB 脚本解析（同基准下 ≈82 ms 冷解析），并触发色值棘轮基线整体上调，**已单列不并入上表**。

---

## 6. 硬约束与决策点（本文不拍板）

### 6.1 mermaid 三条路线

| 路线 | 体积 | 代价 | 与红线关系 |
| :--- | :--- | :--- | :--- |
| A. vendor `mermaid@11`（MIT） | +3.57 MB raw / +0.98 MB gzip（UMD 已含 d3/dagre）；d3 单独 dist 280 KB 仅供参考 | 供应链面 +1；色值棘轮基线 133 需整体上调；浅色/深色两套图主题需自己接 | **违红线 #1**；与 [NOTICE](../NOTICE) §2「No code from external GPL/MIT reference repositories is copied into `app/`」直接冲突 → 需显式决议并改 NOTICE 措辞 |
| B. 净室自研子集（flowchart + sequence） | 网关页 +150–350 KB（低置信度，可能 350–500 KB） | 写布局引擎，周级工作量；CSP 现状允许（inline + `self`） | 红线内；GPL-3.0 输出，无供应链面 |
| C. 砍档：`.mmd` 按代码块展示（可选语法高亮） | +0–2 KB | 无 | 红线内；用户可「外部打开」看真图 |
| — | 网关页仍是惰性加载（`#zp-omni-frame` 只在打开时挂 `src`，关闭即销毁文档，[app/payload/src/11-omni.js:517](../app/payload/src/11-omni.js)） | — | 不论哪条路线，常驻 `boot.js` 都只 +1–3 KB |

### 6.2 双语存档落点

- **不建议 localStorage**：单键 300 条已 87 KB，且每次 put 全量重写（[12-thought.js:180](../app/payload/src/12-thought.js)），QuotaExceeded 静默；存档是单调增长面，写放大与不可观测会同步放大。
- **建议自有状态目录**（`~/Library/Application Support/zcode-prism`，Linux/Windows 同构；`ZPRISM_STATE_DIR` 可覆盖）：daemon 已常态写 `state.json/cooldown/daemon.pid`，红线 3 只禁改宿主 `~/.zcode`；`DatabaseSync` 读写模式可复用（宿主库仍只读）。
- **披露义务**：新增驻留内容要写进 `SECURITY.md`「本地驻留内容与生命周期」（现只列 drafts + thought-cache 两件）与 `static-ratchet` §10 的键集合；若按会话落盘，给单会话上限与总量淘汰（建议 50–300 KB/会话、总上限 50 MB 量级）。
- **容量公式**：单条 = 原文 + 译文两段（~0.6–1.5 KB/次请求负载，[12-thought.js:40](../app/payload/src/12-thought.js)）；一个 20 轮会话约 10–30 KB；100 个会话 ≈ 1–3 MB。

### 6.3 翻译外呼面

- 现状：`pushData` 每 5 分钟一轮、每轮 3 次（monitor/mcp/reset），≈36 次/h；翻译走 `/api/translate` → GTX / Edge / GLM，`MAX_INFLIGHT=2`，LRU 2000 条，单请求正文 ≤32 KB（[app/omni.mjs:751](../app/omni.mjs)）。
- 标题/工具摘要新增量：`R = 1（标题）+ N_tool（摘要）` 每轮 ×（1 + 重试率）；正常重试率 0–25%，最坏 `MT_MAX_ROUNDS×2 = 8`（[app/translate.mjs:866](../app/translate.mjs)）。
- 若默认开启：活跃会话 +30–120 次/h；重度自动化（每轮 10+ 工具调用、每小时 10 轮）→ +300–500 次/h，**抵消 v0.13.1 把出站从 174 降到 36 的成果**。
- 披露面：`SECURITY.md` 的出网清单是「用户显式开启字幕才出网」口径（[:7](../SECURITY.md)、[:43](../SECURITY.md)）；若把摘要/标题也做翻译，必须写明默认状态与开关，并同步 README 双语文档。

### 6.4 结构性约束（与字节无关但决定能不能做）

- **1,200 行/模块棘轮**：`08b-vial-pop` 1,169（97%）、`04-i18n-format` 1,144、`12-thought` 1,110、`19b-settings-page` 1,079、`10-workbench` 1,006——试管图例、字幕存档几乎必然新开模块；
- **CSP 现状**：`default-src 'self'` + inline script/style 已允许；无 `frame-ancestors`（嵌入前提，不可加）；补 iframe `sandbox` 属性会立刻杀掉现有下载/剪贴板，**不要顺手加**（[app/omni.mjs:1453](../app/omni.mjs)）；
- **网关页每次整页重渲**（`/viewer` 不缓存 HTML，`no-store`，[app/omni.mjs:1425](../app/omni.mjs)）：页面变大 = 每次打开重新解析，但关闭即释放——打开态成本随页面体积线性，常驻成本为零。

---

## 7. 建议排序（便宜 → 贵，基于 §4）

1. **6/7/11** 零运行时字节（文档/活体凭证/`poc/` 夹具）；
2. **1c 图片 pan-zoom**（网关页 +6–12 KB，已验证 CSP/下载路径不需要放宽）；
3. **1 表格分页/虚拟化**（网关已有 offset 通道；同时拆掉 631 ms 布局悬崖——**收益最大的一项**）；
4. **4 MCP 事件收紧**（净删 1 个 800 ms 轮询 + 1 个 debounce，工期小、CPU 负增长）；
5. **3 试管图例**（复用插槽与词条，+3–6 KB；但 `08b` 已在行数上限 → 拆模块）；
6. **2b 代理检测**（daemon +4–8 KB，一次性探测）；
7. **2c 摘要/标题翻译**（先做锚点探测，再按出网预算决定默认开/关）；
8. **10 设置四轴**（boot +23–41 KB，四轴里两轴要动引擎）；
9. **2 双语存档**（唯一需要新磁盘面 + 披露修订的项目）；
10. **1b mermaid**（另案：A/B/C 三路线先拍板，不并入本轮预算）。

---

## 8. 复测方法（数字随时间腐烂，方法不腐烂）

```bash
# 1) 载荷与压缩
wc -c app/payload/boot.js app/payload/sandbox.js
gzip -9 -c app/payload/boot.js | wc -c

# 2) 冷挂载（一次性 headless Chrome；结果写入 /private/tmp，不入仓）
#    以 data:text/html 打开空白页 -> Runtime.evaluate('window.__t0=performance.now(); try{<boot.js 源码>}catch(e){}
#    window.__cost=performance.now()-window.__t0') -> 读数 ×5（第 1 次为冷挂载）

# 3) 活体只读普查（不触碰 UI）：CDP Runtime.evaluate
#    统计 [id^="zprism"] 顶层元素子树节点和、style 文本字节、CSSStyleSheet.cssRules.length、
#    localStorage 里 __zprism* 键数与字节、__zprism.modules()、__zpGen
#    代际一致性：页面 __zprism.hash == node app/payload/build.mjs --check 的哈希

# 4) 表格悬崖（headless 加载 renderWorkbenchHtml 产物后直调）
#    renderTable(csv, 'table', {}) -> getElementsByTagName('*').length + 强制布局 offsetHeight 计时
#    取 200 / 2,000 / 20,000 行三点，验证 rows × (cols+2) 公式

# 5) 网关页打开态（headless 加载两页产物）
#    navigation timing + 元素数 + style 字节；CSP 从 app/omni.mjs 的 _viewer 响应头取

# 6) 斜率与类比
#    对 v0.16 / v0.23 提交分别求和 app/payload/src 与 app/tools 字节 -> 模块/套件斜率
#    git show --numstat <v0.18 提交> 取单轴实测增量

# 7) daemon / 日志
ps -o pid,rss,%cpu,etime -p "$(cat "$HOME/Library/Application Support/zcode-prism/daemon.pid")"
ls -l ~/Library/Logs/zcode-prism.log
```

---

## 9. 本次执行的验证

**Ran:** 只读活体 CDP 普查（`gen=703`、`hash=462fb00c508f6fab`、DOM/CSS/LS/modules）；一次性 headless Chrome 冷挂载 ×5、网关页打开态 ×2、表格悬崖 ×4（200/2,000/20,000×6、10,000×8）；`wc/gzip` 体积、`ps` RSS、日志/状态目录读数；git 历史斜率（v0.16–v0.23 载荷与测试面、v0.18 逐文件 numstat）；逐项 `grep` 取证到 `file:line`（LESSONS #20）。

**Not run:** 全量 `check.mjs`（本文只改文档，交付时另跑 `--fast`）；活体 iframe 打开态的真实堆增量（需在真实面板打开时测，未代操作宿主 UI）；`sandbox.js` 每 iframe 的挂载计时（结构为 194 行纯 apply 脚本，未计时）；mermaid 的 `dagre`/`cytoscape` 等子依赖逐项称量（以 UMD 整包实测值代替）；稳态 CPU / daemon 忙态 RSS 的当期重测（CPU 沿用 v0.13.1 快照并已标注）；活体 `uitest-v*`（零 payload 改动）。
