# ophel 吸收评估与实施计划（Phase A/B/C）

- **日期**：2026-12-10
- **评估对象**：<https://github.com/urzeye/ophel>（Ophel Atlas，GPL-3.0-only，`main` 快照 v1.3.9 / 1,248 commits / 1.1k stars）
- **基准**：`zcode-prism` v0.23.2（`boot.js` 909,126 B / 18,873 行 / 46 模块；39 套件 / 75 个 `.mjs` / 1,824,661 B `app/tools`）
- **性质**：**评估 + 排期建议**。Phase B 的导出与提示词存储涉及既有决策面，按纪律留 [DECISIONS.md](DECISIONS.md) 由维护者拍板（见 §8）。本文件不改变任何运行时行为。
- **口径**：**实测**（本机只读 SQLite 查询 / 一次性 Node 原型）、**源码折算**（`wc -l` / 结构阅读）、**外推**（按仓库既有斜率放大）。外推值均标「推导」。ophel 数字来自 `reference/ophel-main` 快照静态清点，未运行其代码。

---

## 1. 结论

1. **ophel 值得吸收的不是功能清单，而是三套「长会话工程学」**：稳定行身份的大纲/阅读位置、Markdown 标题解析、导出与搜索的语法层。它的 63k 行站点适配器（`adapters/gemini.ts` 6,308 行等）对单宿主 ZCode **零可移植性**，反而暴露了「按站点写 DOM 适配」的成本结构——ZCode 有稳定 testid + 全量只读 SQLite，**DB 先手严格优于 DOM 补丁**。
2. **最高杠杆的一步是新增 daemon 侧只读「转录索引」**（`transcript.mjs`）：一次 SQL + 一个零依赖 Markdown 扫描器，产出紧凑大纲 JSON。本机实测最长的真实会话（1,337 条消息 / 2.67 MB 文本）冷扫描 **114.8 ms**、大纲 JSON **179.5 KB**；其余两个样本 32.5 / 60.5 ms。这比 ophel 2,684 行 `outline-manager.ts` 的 DOM 轮询路径小一个数量级，且不碰宿主 DOM。
3. **数据面已经内生两条关键契约，无需猜测**：
   - `message.data.semantics.transcriptVisibility = 'visible'` 精确区分真实对话与系统注入（实测 275,629 条可见 / 61,698 条 hidden，hidden 里 60,125 条是 `todo_reminder` 一类 user 注入）；
   - `session.revert.keptMessageIDs` 是编辑/重生成后的**活动分支**（86 个会话带值；样本会话 443 条消息按此筛到 192 条）。
   这两条把 ophel 最贵的「干净抓取」问题在 SQL 层解掉了。
4. **建议分三期**：Phase A（转录索引 + 大纲 v2 + 快速引用）为强吸收；Phase B（提示词库、会话导出、会话内搜索、标题守卫收口）中强、需拍板；Phase C 全部留备忘录（跨会话全文搜索、HTML/图片导出、能力矩阵、签名索引、标签）。**Phase A+B 全量落地后 `boot.js` 约 +5–9%（~0.96–0.99 MB）、套件 39→41–42、稳态空闲预算不变（全部按需触发）**。
5. **不吸收清单同样重要**：多站点适配、Shadow DOM 迁移、Mermaid/KaTeX vendor、WebDAV、水印移除、提示词队列/链式自动发送、模型锁、外部签名包注册表——逐条映射红线见 §7。

---

## 2. 评估口径与证据

**Ran:**
- 静态阅读 ophel 快照（`reference/ophel-main`，GPL-3.0，已 gitignore）：`outline-manager.ts`、`outline/dom-outline.ts`、`utils/markdown-headings.ts`、`reading-history.ts`、`inline-bookmark-manager.ts`、`conversation/manager.ts`、`exporter.ts` / `export-html.ts` / `export-html-inline.ts`、`global-search/*`、`prompts/*`、`model-locker.ts`、`tab-manager.ts`、`gemini-title-guard.ts`、`registry/*`、`CHANGELOG.md`、`docs/developer/architecture.md`。
- 本机只读 SQLite（`node:sqlite` `readOnly: true`，`~/.zcode/cli/db/db.sqlite`）：schema、可见性/角色/部件类型计数、`anchor.turnId` 覆盖率、`revert.keptMessageIDs`、单会话体积上界。
- 一次性 Node 原型 `/private/tmp/zp-ophel-probe.mjs`：对体积最大的三个真实会话执行「可见消息 + 活动分支 + 部件扫描 + 标题提取 + 大纲 JSON 序列化」计时。
- 读取本仓预算与契约：[deepening-cost-audit.md](deepening-cost-audit.md) §1–§3、[HOST_FACTS.md](HOST_FACTS.md) 事实 31、[DECISIONS.md](DECISIONS.md) 2026-12-07 条。

**Not run:**
- 任何活体 ZCode 交互（未注入、未点击、未派发键盘事件、未触发 relaunch）。
- 宿主 DOM 探针：消息行是否暴露 `data-message-id`/`turnId`、标题锚点在虚拟行内的可定位性、宿主自身是否已恢复滚动位置、消息层内 `Selection` 取词行为。
- 提示词/引用的输入框插入原型（选词 → 追加到 ProseMirror 类编辑器的真实路径）。
- 导出渲染器原型与 Markdown 往返夹具；搜索 `LIKE`/FTS5 性能；daemon RSS 增量。
- 任何 Red check / Break check / 离线套件运行（本任务未改代码）。

---

## 3. ophel 画像

| 维度 | 数字/事实 | 对本仓含义 |
| :--- | :--- | :--- |
| 许可 | GPL-3.0-only | 与本仓 GPL-3.0 兼容，但 [AGENTS.md](../AGENTS.md) 净室红线仍禁止把 `reference/` 代码复制进 `app/`；只吸收机制 |
| 规模 | 216,401 行 TS/TSX；`adapters/*` 占大头（gemini 6,308 / aistudio 4,591 / claude 4,209 / deepseek 4,185 / qwen-studio 3,899 / chatgpt 3,830 / grok 3,472 / doubao 3,137 / kimi 2,945） | 多站点 DOM 适配是主要成本；ZCode 单宿主 + DB 可绕开 |
| 架构 | Plasmo 扩展 + Vite 用户脚本；React 18 + Shadow DOM UI；13 个 manager 初始化；站点能力走声明式 pack | Shadow DOM 与本仓「同页 token/样式同步」路线冲突；声明式能力矩阵可借鉴 |
| 核心机制体量 | `outline-manager.ts` 2,684；`dom-outline.ts` 117；`markdown-headings.ts` 301；`reading-history.ts` 816；`inline-bookmark-manager.ts` 1,038；`conversation/manager.ts` 3,040 | 大纲/阅读位置是成熟实现，可直接转译为我们的精简版 |
| 导出体量 | `exporter.ts` 1,630；`export-html.ts` 2,113；`export-html-inline.ts` 2,693；`export-assets.ts` 654；分段导出对话框 509 | HTML/图片导出成本高；MD/JSON/TXT 的语法层可小规模重写 |
| 搜索体量 | `components/global-search/*` 合计 4,788（数据层 1,452） | 语法过滤器可借；模糊匹配仅在有预算时再谈 |
| 提示词体量 | `PromptsTab.tsx` 3,835 + 对话框 3,304 + core 管理器/链/队列 | 变量与插入是强项；链式/队列触碰配额红线 |
| 工程习惯 | 轮询心跳（100 ms / 1 s / 3 s 智能滚动）、远程配置、签名包索引、WebDAV | 与「空闲 0 rAF」和零外部网络预算正面冲突，只做反面教材 |

---

## 4. 机制拆解与转译方案

### 4.1 转录索引（A1，新地基）

**ophel 做法**：从 DOM 抓消息/标题，配合 `virtual-outline-position.ts` 处理虚拟列表；书签用内容签名，历史位置存稳定行身份。

**我们的更优路径**：在 `app/transcript.mjs`（新文件，daemon 侧）完成查询与解析，payload 只收紧凑 JSON。

- **过滤**：`json_extract(message.data,'$.semantics.transcriptVisibility')='visible'`；旧数据回退 `semantics IS NULL AND synthetic!=1`（实测 251 条空语义 + 31 条 `synthetic=1`）。
- **活动分支**：`session.revert` 解析 `keptMessageIDs` 做交集（实测 86 个会话；样本 443→192）。
- **部件**：仅 `text` / `reasoning`（需要时加 `tool` 名称、`compaction` 标记）；`step-*` 不取。
- **标题**：零依赖扫描器（ATX + Setext，跳过 fenced code，CJK+拉丁词计数），约 120 行。
- **上限**：单次请求 ≤600 个 turn id（`MAX_IDS`，超出取最新窗口）、单轮 ≤40 标题（超出报 `truncated:"headings"`）、单标题 ≤120 字符；扫描侧 12 MB / 8,000 部件 / 8,000 轮。超限截断并返回 `{truncated}`。**不做「加载更早」分页**：大纲 v2 用现成的 `wbEnsureFullHistory` load-all 补齐轮次，标题索引随 id 窗口重拉。实测上界 2.67 MB / 1,337 轮，余量 >4×。
- **缓存**：按 `sid + watermark` 缓存最近 **8** 个会话结果（`MAX_CACHED_SESSIONS`），随 DB 代际（`stamp`）与热升级复位失效；不落盘、不写 DB、不缓存整篇正文（只缓存 `{h,w}` 骨架）。
- **映射（活体已证，取代原「`anchor.turnId` 候选键」假设）**：方向与本文原稿相反——不是 DB 的 `message.data.anchor.turnId` 映射到行，而是**宿主 fiber `props.rows[].turnId` 本身就是 DB `message.id`**（真机 740 轮会话逐条相等，HOST_FACTS 事实 40）。于是页面把「我正在列出的这批 id」交给网关，daemon 永不重建轮次边界；`anchor.turnId` 不再参与对齐。契约断裂（网关关闭/外来会话/ id 不在 DB）时按轮次降级，整体命中率 <90% 则整段回退为纯提示列表。
- **一个「轮」跨多个 `[data-row-id]`**：实测提示行自身 `h1..h4` 数为 0，标题落在同轮的后续回答行 → 二次定位的搜索域是 `[本轮 rowId, 下一轮 rowId)` 半开区间，且必须排除时间线外的工作区 `H1`。

**代价（实测）**：`app/transcript.mjs` **195 行**（预算 450–650，取「紧凑 JSON + 零依赖扫描器」的下界）；payload 新模块 `10a-outline-tx.js` **390 行**（F1 折叠修复后终值；预算 260–340，多出的是折叠/揭示/落点三态）；`omni.mjs` +1 路由 +1 handler；`daemon.mjs` provider 注入 +3。**不进入 `boot.js` 的常驻路径**（daemon 侧），载荷增量落在面板打开时。

### 4.2 大纲 v2（A2，已实施）

在现有 `#zprism-wb-outline`（[10-workbench.js:226](../app/payload/src/10-workbench.js)、`wbHarvest` 在 :416，此前只列用户轮且依赖 DOM/fiber）上升级：

- **形态已拍板为 A 案（融合，不是新面板）**：一个面板、复用 `#zprism-wb-outline`、**0 个新顶层 DOM ID / `[data-zprism-owned]`**（`zpSweepStale` 与 `UNMOUNT_SNIPPET` 因此无需扩张）；轮次行本身就是目录项，`▸/▾` 手风琴，只有视口下那一轮默认展开。
- 数据源分工：轮次与提示文案仍以 DOM/fiber harvest 为真源，A1 只补 `{标题, 字数}` 骨架。DB 缺某轮 → 该轮退回字数徽标；整表命中率 <90% → 整体退回纯提示列表（宁缺不错）。
- 折叠状态：**只在会话内**（`wbTxOpen` / `wbTxShut` 两个 Set），**0 个新增 localStorage 键**；原稿的「foldmemo 加会话维度 + 级别过滤 + 字数开关 + 复制大纲」与书签 / 快速引用一起留在本轮范围外（§8 拍板）。
- 搜索：命中任一标题即揭示该轮整棵目录并 `<mark>` 高亮；归一化与匹配用同一份函数（`wbTxNorm` / `wbTxMatch`），不会出现「搜索找得到、跳转找不到」。
- 跳转：仍复用已验证的 `scrollToQueryActionRef({rowId, unitIndex})` + 虚拟器滚动搜索（[outline-virtual-test.mjs](../app/tools/outline-virtual-test.mjs) 场景 4/5 证明）；标题二次定位改为「轮跳转完成后追渲染出的 `h1..h4`」，实测预算 = 连续 3 轮 settle 命中 + ≤90 rAF，失败即停在轮顶（可接受退化，不是错误）。**落点前必须 `wbCancelJump()`**，否则轮跳转自己的迟到对齐会把视图拉回提示行（HOST_FACTS 事实 41）。
- 预算：面板打开时一次 `POST /transcript`，非阻塞（300ms 后才出现「reading headings…」提示，快路径全程无感）；关闭即停；TTL 20s 重拉（流式轮次会新增标题）；**空闲 0 rAF 不变**——`wbTxSeek` 的 rAF 只在待落点期间存在，落点或超时即停。

### 4.3 阅读位置（A3，探针门控）

ophel 的 `reading-history.ts` 值得吸收的是两条纪律：**锚在稳定行身份**、**绝不做像素回退**。转译：

- 存 `{messageId, turnId, unitIndex}`（单键 `__zprism-read-pos`，LRU 100 会话，≤16 KB）。
- 仅在「会话挂载且未处于 `data-following`」时恢复一次；用户 `wheel`/`keydown`/`pointerdown` 即放弃；生成中不恢复。
- **先探针**：若宿主已原生恢复，本项目只补「跨重启/重开」缺口，避免双恢复打架。探针前不写代码。

### 4.4 快速引用（A4）

选中消息层文本 → 追加 `> 引用\n\n` 到输入框。复用已验证的写入原语 [15-drafts.js:47](../app/payload/src/15-drafts.js)（原生 value setter + `InputEvent` + `execCommand` 兜底），但语义是「读现值 + 追加」，不做光标定位。不做 ophel 的 marker 高亮与引用溯源（v1）。成本 ~60–80 行。

### 4.5 提示词库（B1）

吸收：变量模板（`{{name}}` + 默认值/选项）、本地库、导入导出、快速引用模板。丢弃：链式执行、队列自动发送、按站点/编辑器的多插入策略（我们有唯一 composer 原语）。

存储落点是决策项（§8 Q2）：
- **A 案 Support 目录** `~/Library/Application Support/zcode-prism/prompts.json`（0600、原子写、256 KB 上限；daemon +~90 行、GET/PUT 路由 +~30）：耐久、与 `custom.css` 先例一致，但新增一条用户写路径。
- **B 案 localStorage**（+1 LS 键，随站点数据清除；需 SECURITY/README 披露与 `REVIEWED_PREF_KEYS` 登记）：零 daemon 写面，但用户清站点数据即丢失。

UI：设置卡片新增「提示词」子页 + 输入框旁快捷选择器；新增 1 个顶层 ID/样式块（约 4.6 KB CSS，按既有斜率）。

### 4.6 会话导出（B2，需重开决策）

[DECISIONS.md:14](DECISIONS.md) 2026-12-07 将「内容级会话导出」定为**不进入本轮**（非禁令）。本轮评估认为数据面已就绪，可重开为独立一轮：

- 格式：Markdown（正文 + 可选思考折叠块 + 工具名清单 + 压缩标记）、JSON（结构化轮次）、TXT。
- 分段：按轮次区间导出；不打包附件二进制，不内嵌远程图片；`file` 部件只出文件名。
- 通道：daemon 渲染 → 带 `X-ZPrism-Token` 的 GET → payload `Blob` + `a[download]`。不写宿主目录、不外发。
- HTML 独立页与图片导出**不在本轮**（渲染器复用是另一项工程，见 C2）。

### 4.7 会话内搜索（B3）

A1 上加 `mode=search`：当前会话 `LIKE` + 上限（命中 ≤200、每段 ≤200 字上下文），返回 `{messageId, turnId, snippet}`；大纲面板加查询框，点击跳转复用 A2。**跨会话全文搜索不在本轮**（C1）。

### 4.8 标题守卫（B4，小修）

现有 [16-unread.js](../app/payload/src/16-unread.js) 已有 `titleLock`/`titleLastWritten`/前缀剥离与卸载恢复。借 ophel `gemini-title-guard` 的「先记原生标题、失焦/关闭时还原」思路，仅补两处断言测试（宿主改标题、卸载还原）。改动 <30 行，无新 ID。

---

## 5. 候选分级账本

| # | 候选 | 级别 | 判定依据 |
| :--- | :--- | :--- | :--- |
| A1 | 转录索引（daemon 只读） | **强** | 实测 114.8 ms / 179.5 KB 上界；SQL 层已有可见性 + 活动分支契约；复用 `node:sqlite` 只读与 `/session` 鉴权模式；无宿主 DOM 风险 |
| A2 | 大纲 v2（标题树/书签/字数/复制/跳转） | **强** | 现有 popover 与虚拟跳转原语可直接扩展；A1 数据已实测；书签/折叠是本地状态 |
| A4 | 快速引用 | **强** | 复用已验证 composer 写入原语；改动 ~70 行；只追加不定位，风险低 |
| A3 | 阅读位置恢复 | **中** | 机制正确（稳定身份、无像素回退），但宿主是否已原生恢复未知；需活体探针后才能定价 |
| B1 | 提示词库（变量 + 导入导出） | **中** | 用户价值高、与草稿原语契合；存储落点与设置 UI 是新增面，且需决定耐久性 |
| B2 | 会话导出 MD/JSON/TXT | **中** | 数据面就绪；但 2026-12-07 决策曾定「不进本轮」，需明确重开；渲染器与附件边界需锁定 |
| B3 | 会话内搜索 | **中** | A1 边际成本低（+80–120 行）；跨会话搜索才是成本大头，先做会话内 |
| B4 | 标题守卫收口 | **中（小）** | 现实现已覆盖大半；补两条断言即可，属于加固而非新功能 |
| C1 | 跨会话全文搜索 + 模糊语法 | **弱** | 4,788 行参考实现；FTS5 可用性与延迟未测；需独立预算 |
| C2 | HTML 独立页 / 图片导出 | **弱** | 参考实现 2,113 + 2,693 行；图片导出需第三方渲染（违反零依赖） |
| C3 | 声明式宿主能力矩阵 | **弱（备忘录）** | 单宿主收益有限；但「选择器契约 + 校验」可降宿主漂移成本 |
| C4 | 签名发布索引（Ed25519/LKG/双源） | **弱（备忘录）** | 属发布硬化，不属光学套件；零依赖可实现，但优先级低于现状 SHA256SUMS |
| C5 | 会话标签/收藏夹 | **弱** | 宿主已有项目/会话组织；文件夹树重复造轮子，标签缺 UI 落点 |
| C6 | Zen/页宽/模型锁/内联书签 | **弱** | 与宿主布局/设置冲突，或收益不抵 DOM 耦合成本 |
| — | 多站点适配、Shadow DOM、Mermaid/KaTeX、WebDAV、水印移除、队列/链、外部包注册表 | **拒绝** | 见 §7 红线映射 |

---

## 6. 分期与变更面

### Phase A —— 强吸收（建议先做）

范围：A1 转录索引 + A2 大纲 v2 + A4 快速引用；A3 仅探针，不写功能。

| 面 | 文件 | 增量（推导） |
| :--- | :--- | :--- |
| daemon 数据层 | `app/transcript.mjs`（新） | 450–650 行；扫描/分支/上限/缓存/Markdown 扫描器 |
| 网关 | `app/omni.mjs` | +60–90（`GET /transcript`，沿用 `/session` 的 sid 正则与 token 头；响应上限 300 KB） |
| 装配 | `app/daemon.mjs` | +10–15（provider 注入；`UNMOUNT_SNIPPET` 仅加 1 个样式 id，若新增） |
| payload | `app/payload/src/10b-outline-db.js`（新） | 260–340 行；`build.mjs` MODULES 登记（单模块 <1,200 行上限） |
| payload 集成 | `10-workbench.js` / `01-core-runtime.js` / `02-state.js` / `19c-settings-schema.js` | ±100 / +2 清理项 / +3 LS 键 / +30–50（2–3 行设置） |
| i18n | en/zh | +12 条 |
| 契约 | `static-ratchet-test.mjs`、`SECURITY.md`、两份 README | `REVIEWED_PREF_KEYS` 26→29；3 个键披露；`zpSweepStale`/`UNMOUNT` 对称 |
| 载荷 | `boot.js` | +25–35 KB（约 +2.8–3.9%，模块斜率 25.6 KB） |
| 测试 | 新 `transcript-outline-test.mjs` + 扩展 `outline-virtual-test.mjs` | +900–1,200 行 / +150 行；套件 39→40；测试源 +~37 KB |
| 预算 | — | 冷挂载 +<1 ms（400 行量级）；空闲 CPU/rAF 不变；出站 +0；daemon RSS +≤4 MB（缓存上限）；LS +≤20 KB |

**测试门**：夹具用 `DatabaseSync` 建临时 DB（分支/注入/压缩/超限/旧语义）；Break check 三处——可见性过滤、`keptMessageIDs` 交集、上限截断；活体套件 `app/tools/uitest-v24.mjs`（真实 DOM 断言：标题轮 caret 与索引逐一对齐、折叠往返 0 个 LS 键、搜索揭示整轮目录、`txJump` 后落在宿主自己的 `h1..h4` 上并保持、`/transcript` 契约码；不派发 Escape，不点用户控件）。

**实际落地（2026-12-11，与上表预算的差额）**：A1 + A2 已实施，**A4 快速引用按拍板退出本批**（§8）。`app/transcript.mjs` **195**（预算 450–650）；`app/omni.mjs` **+59/−1**（1 条 `POST` 路由 + `_transcript`，响应仍走 `_json`）；`app/daemon.mjs` **+8/−2**（provider 注入 + 缓存复位钩子）；`app/data.mjs` **+23**；payload 新模块 `10a-outline-tx.js` **390**（预算 260–340），`10-workbench.js` **+46/−13**、`19-api.js` **+29**；`boot.js` **+452 行 / +21,063 B（+2.32%，对 HEAD 的 18,878 行 / 909,567 B 实测；gzip 247,237 B = +6,183 / +2.57%；预算 +25–35 KB）**；**0 个新顶层 DOM ID / 0 个新 LS 键 / 0 条新 REVIEWED_PREF_KEYS**（原稿的 +3 键、+2 清理项、i18n +12 条、设置 2–3 行全部未发生——折叠改判为仅会话内，故无需登记）；离线套件数 **44 → 45**（新增 `agent-contract`），新增断言分布在 `data-plane-test` **+163**、`omni-gateway-test` **+101**、`outline-virtual-test` **+345/−3**，另加活体 `uitest-v24` **500** 行。冷挂载与空闲 CPU 未重测（无新常驻路径：索引只在面板打开时拉取，`wbTxFollowCur` 只改高亮不重排）。

### Phase B —— 中强吸收（需拍板）

| 子项 | 新增/改动 | 增量（推导） |
| :--- | :--- | :--- |
| B1 提示词库 | `15b-prompts.js`（新）+ 设置子页 + 存储（A/B 案） | payload 350–450 + UI ~200；daemon 0 或 +90；LS +1 键或 Support 文件；测试 +600–800；套件 +1；`boot.js` +10–15 KB |
| B2 导出 | `transcript.mjs` + `omni.mjs` + payload 导出对话框 | +250–350 / +40 / +120–180；测试 +800–1,000；套件 +1；`boot.js` +5–8 KB |
| B3 会话内搜索 | `transcript.mjs` + `omni.mjs` + 大纲查询框 | +80–120 / +20 / +100；测试 +300（扩展现有套件） |
| B4 标题守卫 | `16-unread.js` + 测试 | <30 行；+120 测试；无新套件 |

**合并预算（A+B 全量，不含 B1 A 案之外的额外 UI）**：`boot.js` 909 KB → **~0.96–0.99 MB**（+5–9%）；套件 39→41–42；`app/tools` 1.82 MB→2.05–2.15 MB；本机全量 `check.mjs` +25–45 s；冷挂载 +1–2 ms；空闲预算不变；出站 +0。CI 触发：新增离线套件进入 `--ci-*` 清单（三平台无分支代码），release workflow 阈值不变；文档站不触发。

### Phase C —— 备忘录（不排期）

- C1 跨会话搜索：先测 `LIKE` 与 FTS5 可用性/延迟，再决定是否用「最近 N 会话 + 预算」；模糊匹配最后考虑。
- C2 独立 HTML：优先复用 `omni-workbench.mjs` 渲染器产物，而不是重写 2k 行导出器。
- C3 能力矩阵：把 composer/timeline/发送/模型触发器收敛为一张带校验的选择器表，降低宿主升级漂移。
- C4 发布签名：Node `crypto` Ed25519 + 公钥入库 + 双源/LKG，作为供应链硬化单独立项。
- C5 标签：仅在会话目录获得稳定 UI 落点后重估。

---

## 7. Non-Goals 与红线映射

| 不吸收 | 原因 |
| :--- | :--- |
| `adapters/*` 多站点适配、SitePacks 运行时 | 单宿主；且远程包注册表违背「零外部依赖 + 无外呼」 |
| Shadow DOM UI / React / Zustand / 组件库 | 与本仓同页 token、样式同步、零依赖红线冲突 |
| Mermaid / KaTeX vendor | 深化审计实测 mermaid 单文件 3.57 MB；零依赖红线；既有「自研子集」另立项 |
| WebDAV 备份/同步、远程配置拉取 | 外部网络与凭据面；超出本地只读产品边界 |
| 水印移除、图片导出（第三方渲染） | 法律/依赖风险；非产品定位 |
| 提示词链、队列自动发送、定时任务 | 替用户消耗配额，违反「人类在环」与「不自动核销」 |
| 模型锁 | 宿主已有默认模型；抢设置会与用户操作打架 |
| 内联书签注入宿主消息 DOM | 高破版风险；大纲书签已覆盖需求 |
| 轮询式滚动/位置纠正（ophel 1–3 s 轮询） | 违反空闲 0 rAF/GPU 稳态预算 |
| 合成 `Escape`、强制 relaunch、写宿主 DB | 既有铁律；本计划全程只读 |

---

## 8. 待拍板决策

- **Q1 会话导出是否重开本轮？**（[DECISIONS.md:14](DECISIONS.md) 2026-12-07 曾定「不进入本轮」）
  建议：纳入 Phase B，仅 Markdown/JSON/TXT、按轮分段、附件只留文件名、不打包二进制。
- **Q2 提示词存储落点？**
  建议：A 案 Support 目录 `prompts.json`（耐久、与 `custom.css` 一致，代价是 daemon 新增一条 0600 原子写路径 + 测试）；若要求最小写面，则 B 案 LS + 披露 + 设置导出，接受「清站点数据即丢失」。
- **Q3 阅读位置先探针还是先实现？**
  建议：先做一次性只读探针（宿主是否原生恢复、`data-following` 干扰、行 id 形态），探针结论落 `HOST_FACTS.md` 再定价；不做像素回退。
- **Q4 会话标签/收藏夹是否立项？**
  建议：不立项（宿主已有项目/会话组织）；只保留大纲书签。
- **Q5 跨会话全文搜索？**
  建议：Phase C 备忘录；先测 FTS5/延迟，再谈模糊与语法操作符。
- **Q6 本文件是否入库？**
  当前已写入工作区、未提交（等待评审）。若通过，再决定 `docs/absorption-plan-ophel.md` 入库并同步 [ROADMAP.md](../ROADMAP.md) 基线。

### 拍板结果（2026-12-11，已实施）

**采纳的组合**：A 案融合面板 + 逐轮降级（整体命中率 <90% 才整段回退）+ 跳转即关面板 + 滚动只跟高亮（不重排）+ 搜索揭示整轮标题 + 折叠状态仅会话内 + 保留 `wbEnsureFullHistory` load-all；H1–H4 / 单轮 ≤40 标题 / 围栏代码感知。
**明确不进首轮**：书签（A2 原稿的 ghost cleanup）、快速引用（A4）、级别过滤、字数开关、复制大纲。
**仍待拍板**：Q1 会话导出、Q2 提示词存储落点、Q4 标签/收藏夹、Q5 跨会话全文搜索。Q3 阅读位置的「行 id 形态」部分已由本次活体探针代跑并入库（HOST_FACTS 事实 40），宿主是否原生恢复与 `data-following` 干扰仍未测——A3 继续按「先探针再写码」执行。
**Q6**：本文件随本批入库；推送仍需显式指令。

---

## 9. 附录：实测与字段证据

**只读 SQLite（2026-12-10 本机快照；宿主活跃时计数会随写持续变化）**

| 项 | 值 |
| :--- | :--- |
| `message` 可见性 | visible assistant 265,552 / visible user 10,026 / hidden user 60,125 / hidden assistant 1,573 / 空语义 282（其中 `synthetic=1` 31） |
| `part` 类型 | tool 323,984 / step-start 262,942 / step-finish 261,630 / text 190,824 / reasoning 184,879 / timeline 4,405 / file 488 / compaction 142 |
| `anchor.turnId` 覆盖 | 271,235 / 275,629 可见消息（98.4%） |
| `session.revert` | 86 个会话带 `keptMessageIDs`；样本 443 条消息按交集筛至 192 |
| 单会话上界 | 2,667,235 B / 1,155 text+reasoning 部件 / 1,337 可见消息 |

**原型（`/private/tmp/zp-ophel-probe.mjs`，冷跑一次）**

| 会话 | 部件 | 消息 | 保留 | 轮 | 标题 | 大纲 JSON | 扫描 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `sess_4ec93…` | 1,155 | 1,337 | 1,337 | 1,337 | 10 | 179,523 B | 114.8 ms |
| `sess_92a65…` | 112 | 97 | 97 | 97 | 5 | 13,399 B | 32.5 ms |
| `sess_6ad08…` | 597 | 443 | 192 | 192 | 22 | 26,911 B | 60.5 ms |

**活体只读探针 + 验收（2026-12-11，真机 ZCode，`app/tools/uitest-v24.mjs`，全程 `__zprismTestLease` + as-found 还原）**

| 项 | 实测 |
| :--- | :--- |
| `rows[].turnId` ↔ DB `message.id` | 740 轮真实会话逐条相等；形如 `msg_mxhuj79n_4f7cd752-…`（长度 8 + UUID） |
| 行号形态 | `data-row-id` 每轮约 +1，跨 `2..1094`；虚拟窗口一次挂 200± 行（两轮分别 `[910,1110]` / `[925,1328]`） |
| 标题 DOM | 宿主渲染真 `h1..h4`，且**不在提示行内**（rowId `241` 的提示行 0 个）——落在同一轮的后续回答行；pane 之外另有 1 个工作区 `H1` |
| 索引规模 | 单会话 4–45 个「有目录的轮」/ 活标题 ≤180；caret 数与有目录的轮逐一对齐，纯文字轮只有字数徽标 |
| 网关契约码 | `GET 405`、无 token `POST 401`、坏 session `4xx`（非 401）、700 ids `400`、未知 id `200 {ok:true,turns:[]}` |
| 落点 | 未挂载的邻轮经 `txJump` 挂载后确实落在该标题上并保持；一次 `top:-4363` 复测经输入门判定为用户自己在滚，按声明式 SKIP 记账而非记产品红灯 |

**本批验证口径**：离线 `outline-virtual` **42 passed / 0 failed**（§10 为本批新增标题层；收尾修溢出时再加 3 条几何钉 → **45/0**，见下文补记）、`static-ratchet` **141**（含三条模块计数与 HANDOFF 宿主事实计数门禁）、`--fast` 11/11。全量 `node app/tools/check.mjs` 独占重跑（`/tmp/check-full2.log`，258.14s）**首测 43/44**——唯一红灯与产品无关：本人边跑边改 `HANDOFF.md`，宿主事实计数两处只补了一处（详见 [LESSONS.md](../LESSONS.md) #29）；补齐后 `static-ratchet` 单跑转绿，全量终值记 [HANDOFF.md](../HANDOFF.md) 增量行。**不再引用「1,204 断言」这一未亲自数过的合计**；CI 三清单本机串行实跑 `--ci-linux` **40/40（175.48s）** / `--ci-windows` **40/40（175.20s）** / `--ci-macos` **5/5（75.91s）**，且已核对本批相关的五套（`payload-build` / `static-ratchet` / `data-plane` / `omni-gateway` / `outline-virtual`）**确在两条平台清单中执行**。活体 `uitest-v24` **17 pass / 0 fail / 0 skip**，开场钉代际 `boot#353af1ebd30c0716`（daemon 日志 `injected payload v0.23.2#353af1eb … (upgrade from 0.23.2#233abc68)`；同套亦在旧代 `#233abc68` 跑过一遍 17/0/0）。**Red check**：删掉 `wbTxSeek` 落点前的 `wbCancelJump()` → 离线「标题仍是落点」断言精准变红（41 passed / 1 failed，`htop:120`）。**Break check**：网关 `POST`-only 分派与客户端 `<90%` 对齐回退两条守卫各被临时改坏一次，对应断言转红后复原。**同批 A2 收尾另有一条 Red check**：摘掉 `.zp-w-list` 的 `grid-template-columns:minmax(0,1fr)` → 三条新几何钉**恰好同时转红**且其余全绿（42 passed / 3 failed，`cols 346.969px` / `overflowX 74` / `badgesOut 8`），复原后 `outline-virtual` **45/0**。

**A2 收尾补记（2026-12-11，Not-run 清账轮）**：标题目录在真机上暴露出 `.zp-w-list` 的**既有**横向溢出缺陷（默认 `auto` 轨道吃 nowrap 标题的 min-content 下限，300 px 面板内长到 ~984 px → 标题硬裁无省略号、徽标被推出裁切区）；改一行 `minmax(0,1fr)` 后活体 `overflowX 709 → 0`，`badgeN 17 / badgesOut 0`。归因为既有（打掉本批索引仍测得 709），但它是徽标面的完成条件，计入本批。**同类横扫**：静态扫全载荷 `display:grid` 规则，声明列却不用 `minmax(0` 的只剩 3 条（`08h-cache-tab.js` 的 `auto 1fr auto` 其中弹性列已带 `min-width:0`；`08m-tps-dash.js` 两条 `repeat(4,1fr)` 内容为短标签+数字且窄窗已降两列）；活体侧对 22 个 prism 根做「自身可裁剪且内容更宽」普查，静止态 **0 命中**、目录打开态仅 6 个 `span.zp-w-t`（即预期的省略号目标本身），深浅两态一致。**浅色眼验与对比度**（真实画布像素，`fillRect` + `getImageData` 合成 alpha）：条目 / 徽标 / 页脚 **深 12.99:1 · 浅 17.93:1**，搜索命中 `<mark>` **深 6.64:1 · 浅 17.68:1**。

**本仓基线**：`boot.js` 930,630 B / 19,330 行 / 47 模块（A2 落地 + F1 修复后；原稿记 909,126 B / 18,873 行 / 46 模块）；本机全量 **45** 套（含新增 `agent-contract`；以 `check.mjs` 汇总行为准）；冷挂载、LS 键数、daemon RSS、出站频次已于 **2026-12-11 重测**并落入 [deepening-cost-audit.md](deepening-cost-audit.md) **§2.1**（12-05/12-09 快照仅保留为该节原表）。
