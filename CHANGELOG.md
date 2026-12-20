# 更新日志 (Changelog)

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.3.0/) 的章节风格，版本号采用语义化版本（0.x 阶段：次版本号 = 功能面扩展，修订号 = 修复与加固）。

## [Unreleased]

（2026-12-21 的 `v0.26.0` 之后主干暂无未发布的代码增量；规划事项见下。）

### 计划中
- mermaid 矢量镜（三条路线待拍板）、思考存档（按需排期）
- 吸收计划 `github-zcode-landscape` 余项：真实上游与 `zai` 账号家族实测、`uitest-v*` 全量活体回归（三条平台任务已于 2026-12-08 补跑全绿；`uitest-v08` 的检视台媒体面已于 2026-12-10 固化为永久活体项，见 `[0.23.2]`）。
- 真实浅色账号下的原生浅色作用域（尤其光学试管 DAY 配色）仍待眼验——验证方法与两个假阴性陷阱见 [docs/HOST_FACTS.md](docs/HOST_FACTS.md) 事实 34（技术债 #4）。
- 活体未覆盖分支：`uitest-v043` §8/§9 真回合分支需非空会话（`uitest-v09` 的 OOPIF 主题链已于 2026-12-08 授权代点面板补跑直证，见 `[0.23.0]` 验证节）。
- 更新提醒（B 案：每日检查 + 通知）设计稿已入库 [docs/design-update-reminder.md](docs/design-update-reminder.md)，默认值待维护者拍板，本版本未实现。

## [0.26.0] - 2026-12-21

> 次版本号口径：`v0.25.0` 之后主干**新增一处能力面**——Start Plan（体验套餐）支持：HUD/试管浮层的余额面、宿主设置页读数器与读数持久化（新模块 `08n-start-plan.js`，47 → 48 模块，`06e1fb3`）；按文首 0.x 约定走次版本号。
>
> **载荷代际链**：`affd57948490a807`（v0.25.0）→ `84fc7269ddc18782`（发版前主干，20,286 行 / 985,331 B / gzip 263,433 B）→ 本版 bump 后 **`adc50d8903010d02`**（等长字面量替换，行 / 字节 / gzip 三项不变）。对 `v0.25.0` tag 的 `affd57948490a807`（19,394 行 / 933,998 B / gzip 248,476 B）实测 +892 行 / +51,333 B（+5.50%）、gzip +14,957 B（+6.02%）；运行时面 `app/payload/src/**` +949/−28（13 文件，其中新模块 836 行）、`app/data.mjs` +49/−3、`app/daemon.mjs` +2/−2、`app/omni*.mjs` 与 `sandbox.js` 零改动；测试面 `start-plan-quota-test.mjs` 新增 941 行（109 断言）、`data-plane-test.mjs` +49。

### 新增 — Start Plan（体验套餐）支持：档位轴、余额面、设置页读数器与读数持久化（`06e1fb3`，2026-12-21）
- **档位轴**：provider 按 `{family, planKind}` 二轴建模，`planKind: 'start-plan'` 成为一等公民——HUD 新增体验套餐行（「免费」徽标，`06-hud.js`），试管浮层改为分桶视图（活动/今日双分组，`08b-vial-pop.js`）；桶按「发放 + 到期」建模而非滚动窗口；已用/剩余跟随全局开关（`19-api.js` `setStartPlan` / `getStartPlan` / `startPlanSummary` / `startPlan.readNow`）。
- **设置页读数器**（08n `splanReadTick`，挂在 `19b` 的 1s 设置页 tick）：只读宿主自己的设置页「模型设置 › Start Plan」卡片——按**结构 + 子元素位置**取数（不依赖 class），每个数字与进度条宽度互校（`|width − rem/tot·100| ≤ max(1, 200/tot)`），日期解析向同一 `Intl` 引擎问月名词典（10 语言四种形状，含 id 的点分隔时间），永不猜周期与模型范围；读数周期未知时渲染为单一中性「额度」分组、不报「将到期」/「已作废」、过点后显「待刷新」（日桶昨读不描今 = `staleDaily`）。挂载面（活体实测）：余额卡只挂在「模型设置 › Start Plan」子项后，未读/待刷新文案点名整条路径（HOST_FACTS #43/#44、LESSONS #37）。
- **读数持久化**：`__zprism-start-plan`（`{v:1, at, d}` 信封）——只存可读读数，不可读/清空即删键；恢复时当不可信输入重新归一化（版本号校验、16 KB 体积上限、非 JSON 整键丢弃）；同签名读数 60 s 节流回写 `at`；不进配置导出（导出只走偏好表）。披露链同步：`SECURITY.md`（中英）、两份 README 落盘行、`docs/absorption-plan-obsidian-prism-settings.md` 非偏好键清单、`static-ratchet` 已披露清单 + 导出排除断言（键归「已披露非偏好」，违例即红）。
- **测试**：新套件 `start-plan-quota`（109 断言）——Red 89/13（持久化 Red 时键不存在）→ Green 109/0 ×2 → Break check：读数器变异 12/12 + 持久化变异 10/10（写入、删键、启动恢复、信任存档、版本检查、体积上限、节流、不可读恢复、双 try/catch 各自被杀）；`data-plane-test` +49 行（planKind 通道）。离线夹具含宿主卡结构桩（`window.__spHostCard`）与按 daemon 机制换内容哈希的重载模拟。

### 发布验证
- **`Ran:`** 本机全量 `check.mjs` **48/48（284.36s）** · `--fast` **14/14（9.31s）** · `--suite start-plan-quota` **109/0 ×2**（Red 4 败各自点名缺词）· `build.mjs --check` 载荷新鲜（48 模块 / 20,286 行 / `#adc50d8903010d02`）· `retro-digest` 缺验证注记 0 / 缺 Not run 行 0 · **真机零重启热升级两代**（gen 1→2 `affd5794→a2b2d5ae`、gen 2→3 `a2b2d5ae→84fc7269`，daemon 日志 `upgrade from` + `pushData targets=1` 双证）+ 真卡 DOM 对账（条宽 `2.07749%` 与 remaining/total 逐位一致）+ 读数落盘与 LS 跨代恢复（306 B、时间戳与数字逐位一致、设置页全程未开）+ 供应商门控活体验证（magpie 上下文浮层零泄入）。
- **`Not run:`** 「恢复读数驱动真实 HUD 行」的活体直接演示（验收窗口内会话已切到第三方供应商，体验套餐行按 `planKind` 门控隐藏；由离线 S32 恢复→渲染断言 + 活体 summary/存储恢复覆盖）· 待生效（pending）套餐是否单独处理待维护者拍板（当前照已购卡读入）· Windows / Linux 实机。

## [0.25.0] - 2026-12-19

> 次版本号口径：`v0.24.0` 之后主干**新增两处能力面**——Omni 检视台深化（表格深排：排序 / 过滤 / 分页 / 加载更多；图片检视 pan-zoom 与背景切换）与 MCP iframe 主题同步改事件推送（网关协议 `OMNI_GATEWAY_VERSION` `0.10.0` → `0.11.0`，新增 `POST /api/sandbox-theme`，daemon 删 800 ms 轮询）；按文首 0.x 约定走次版本号。同批含两处用户可见修复（「生成中」补子代理蜂群腿、TPS 仪表盘 4 列网格防撑破）与治理 / 门禁增量（锚点免检收紧 #20、产物锚点禁指 #21、活体前置声明棘轮 #22、纯文档 CI 四件子集、探针 JSON 分支 fd 同步写）。
>
> **载荷代际链**：`d800d0d7c04696a6`（v0.24.0）→ `b002e075ce64811d`（发版前主干，19,394 行 / 933,998 B / gzip 248,476 B）→ 本版 bump 后 **`affd57948490a807`**（等长字面量替换，行 / 字节 / gzip 三项不变）。对 `v0.24.0` tag 的 `d800d0d7c04696a6`（19,330 行 / 930,630 B / gzip 247,237 B）实测 +64 行 / +3,368 B（+0.36%）、gzip +1,239 B（+0.50%）；运行时面 `app/omni-workbench.mjs` +389/−35、`app/omni.mjs` +50/−2、`app/daemon.mjs` +32/−44、`app/data.mjs` +18/−3、`app/payload/src/**` +83/−19（5 文件），`sandbox.js` 零改动。

### 新增 — Omni 检视台深化：表格深排（过滤/排序/分页/加载更多，`a5aecf3`）与图片 pan-zoom / 背景切换（`dda7413`）（2026-12-18）
- **表格深排**：`renderTable` 从一次性铺满全部行的静态表改成带状态视图——点列头循环 无→升→降→无（表头 ▲/▼ + `aria-sort`，双有限数字按数值否则忽略大小写字符串，同值保持原加载序，`#` 列不可排）；过滤框对已加载单元格做忽略大小写子串匹配、先过滤再分页；`TABLE_PAGE_SIZE = 100`（经 `embedConstants` 注入页面脚本）只渲染当前页，上一页/下一页 + `第 P / T 页` 读数；`.wb-note` 保留「N 行 × M 列」并追加 `匹配 K 行` / `显示第 A–B 行` / 截断说明。截断表格经 `meta.nextOffset` 拉下一段（带 `x-zprism-token`），原始文本累加后整体重解析：CSV 用引号状态机判尾（`csvTailComplete`），切片切断的半行在有下一段时暂不渲染，JSONL 截到最后一个完整换行；合并后保留排序/过滤/页码，拉尽后按钮消失并改说「已全部加载」。
- **图片检视**：`mountImage` 加滚轮缩放（以光标为锚、`passive:false` + `preventDefault`）、指针拖拽平移、＋/－/重置按钮与百分比读数（scale 0.25–8）以及棋盘格 ↔ 纯色背景切换（CSS 变量随 `html[data-wb-theme]`，无新 LS 键）；监听全在 stage 子树内，`clearStage()` 卸载即清。
- **测试与证据**：`omni-viewer-test.mjs` **109 → 139 → 157 断言**（新增约 688 KB `big-table.csv` 在 256 KiB 切片边界切断两行的夹具、JSONL 夹具、内联 151 B 真实 PNG 与 SVG）。Break check（临时改实现后 cp 快照还原）：`cmpCells` 恒等 → 134 pass / 5 fail；wheel 监听首行 `return` → 155 pass / 2 fail；背景切换首行 `return` → 155 pass / 2 fail。
- **验证**：`node app/tools/check.mjs --fast` 14/14 · `omni-viewer-test` 157/0。

### 新增 — MCP iframe 主题同步改事件推送（`30473c6`，2026-12-18）
- **改法**：daemon 删 `pollSandboxTheme` / `sandboxThemeTimer` / 800 ms 轮询与 `lastMainPageWsUrl` 跟踪；载荷在主题变化时 `POST /api/sandbox-theme`（`notifySandboxTheme` 按 baseUrl+token+sig 去重，测试租约期内静默，8 s `AbortSignal.timeout`，失败清 key 以便重试）；网关 `OMNI_GATEWAY_VERSION` **`0.10.0` → `0.11.0`**，新路由仅 POST（其余 405）、需要 `X-ZPrism-Token`（401）、body ≤ 32 KiB（413）、JSON 与快照形状校验（400）、未接 provider 403；daemon 的 `sandboxThemeProvider` 在 `mcpIframe=off` / 未附着 / 暂停时回 `ignored`，同 sig 幂等，否则记 `lastThemeEventAt` 并 `syncSandboxesNow()`。
- **测试**：`omni-gateway-test.mjs` **338 → 351**（+13：403/401/405/413/400/200 updated/ignored/500 全枚举）；`sandbox-test.mjs` **29 → 47**（+18：静态断言 daemon 零轮询 + 真实网关活体事件链 + mock CDP 段验证主题推送一次、同 sig 不重贴、日志不泄 token）；`thought-gateway-test.mjs` 版本钉同步 0.11.0。
- **文档**：`probe-anchors --claims --json` → total 413 / gated 0；受影响锚点由 `--fix` 自动平移到新行号（仅锚点，无论断改动）。
- **验证**：`node app/payload/build.mjs --check` → fresh（19,394 行 / 933,998 B / `#b002e075ce64811d`，主干合入后的最终代际）· `node app/tools/check.mjs --fast` 14/14 · Break check（cp 备份还原，`cmp` 逐字节一致）：daemon provider 去重改 `if (false)` → sandbox-test 46 pass / 1 fail；payload 同 sig 去重改 `if (false && …)` → 46 pass / 1 fail。

### 修复 — 「生成中」补上子代理蜂群腿，四个生成中面统一走同一谓词（2026-12-14，维护者选定口径 A）
- **症状与根因**：主会话暂停、其子代理蜂群仍在跑时，HUD 泳道读「暂无生成中的会话」，而同一份推送里 TPS 仪表盘的蜂群卡正报 170.7 t/s。原因有二层：catalog 行的 `subagentActive` 被写死 `false`（数据面本来算得出来），且四个「生成中」面（泳道列出、泳道圆点、chip 计数与 gen 筛选、池内圆点与详情徽标）只读主腿。按拍板的 **口径 A**（主腿 **或** 蜂群腿任一在跑）修：`app/data.mjs` 由 rollup 的 `lastAt/running` 真算 `subagentActive`，新增随 lane 缓存的 `subagentLastAt` 锚点，缓存命中路径 `recomputeGenerating()` 一并复核两腿（守 [LESSONS.md](LESSONS.md) 第 1 条）；载荷侧 6 处渲染点全部改读单一谓词 `laneGenLit()`，不再各算各的。
- **文案随口径改**：`dashChipGenTip` 补主语、句子覆盖两腿；新增 `genSubTip`（zh/en 各一条）专说「主会话已停，子代理蜂群仍在跑」。同一条会话在泳道点 / 池行点 / 详情徽标三处必须同一句——`session-catalog-test.mjs` 的 tooltip 扫段已重写为**按 sessionId 取键**断言（旧的 first-match 全等靠夹具顺序侥幸绿，已废；取证脚本自身的两处假绿入 [LESSONS.md](LESSONS.md) 第 33 条）。
- **三条刻意不并入的残余**（口径与理由见 [docs/DECISIONS.md](docs/DECISIONS.md) 「生成中」口径 A 条）：① 胶囊数字仍是「在途子请求数」，不拿新鲜度冒充在途，所以会出现「点亮但读 `0/1`」；② 蜂群腿仍走 30s / 5min 常量，不吃用户旋钮 `genFreshSeconds`；③ HUD 泳道位仍是 `LANES_SHOW = 2`，第三条点亮会话会挤掉 `updated` 最旧那条（可能是主腿），但掉队者在仪表盘仍被计数、仍点亮——四条新断言把这一形状钉住，「哪条该出局」留待维护者定。
- **验证**：`session-catalog` **510 passed / 0 failed / 0 not evaluated** · `hud-i18n-quota` **90/0** · 全量 `check.mjs` **46/46** · Red check（同一批测试拷进 `cc81d4d` 的干净工作树）catalog **479/14/9**、quota **85/5**，14 条红全落新支与两条口径翻转，无既有行为回归 · before/after 无头快照对比页与其 70 项取证门禁同在 `poc/hud-lane-swarm-preview/`（未跟踪，含三记变异控制返 **65/5**）。独立子代理两轮高精度审核后 VERDICT PASS，取证数字逐条由复审方自跑复现。

### 修复 — TPS 仪表盘 4 列统计网格防撑破（技术债 #19，2026-12-18）
- **症状与根因**：`.zp-tpd-chips` / `.zp-tpd-stat4` 宽窗为 `grid-template-columns:repeat(4,1fr)`——`1fr` 的下限是 `auto`（min-content），一枚无断行机会的超长标签会把该列下限抬到文字宽度、把整张网格撑出面板（窄窗 ≤440 px 分支此前已是 `repeat(2,minmax(0,1fr))`）。按 #19 账「离线钉落地前不改视觉」的顺序，先在 `app/tools/session-catalog-test.mjs` 已打开的仪表盘上挂制造态断言：把首枚 chip 标签换成 72 字不断行串，断言四条轨道仍等宽、网格/面板零横向溢出、末枚 chip 不越右界、标签在自家 chip 内换行（测完原样还原），再改 CSS。
- **改法与证据**：两处 `repeat(4,1fr)` → `repeat(4,minmax(0,1fr))`；`.zp-tpd-chip` 加 `overflow-wrap:anywhere`（继承到 `-k`/`-n`，长标签/长数字在 chip 内折行；现有短标签零视觉变化）；≤440 px 分支注释改为「只减列数」。**Red check（旧载荷）**：`session-catalog-test` **514 passed / 4 failed**，恰为新断言四条（`chips cols [435.8, 81.2, 69.8, 81.2] spread 366.1 boxOver 86 dashOver 70 chipOver 86`，`stat4` boxOver 313 / dashOver 282 / chipOver 313.3）；**改后**重建 `boot.js`（19,350 行 / 931,826 B / `#56e8afbc337c8170`）· `session-catalog-test` **518 passed / 0 failed** · `check.mjs --fast` **14/14（205 断言）**。未做活体设置页目视（离线夹具制造态 + 真载荷渲染取证）。提交 `beabe8e`。

### 治理与门禁 — 锚点免检收紧 + 产物锚点改指源文件 + 活体前置声明棘轮（技术债 #20 / #21 / #22）
- **`基线 vN.N.N` 不再等于免检（#20）**：`probe-anchors.mjs` 的 `baseKind()` 先解析钉——能解析为**本仓 commit** 才算代际钉（按该树打分、`--fix` 不改写）；版本形态 token 只有在**本仓 `CHANGELOG.md` 标题或 `git tag`** 出现过才算本仓代际，否则判为**被研究项目的版本钉**：照常按工作树打分、照常改写，并单列可见桶 `BASE_UPSTREAM`（`--json` 的 `summary.upstreamBase` + `=== BASE_UPSTREAM ===` 分篇明细），不再静默 `BASE_GONE`。读数：**BASE_GONE 108 → 64**，44 条此前免检的锚点首次进入打分，暴露并逐条重指 **6 条真实 DRIFT**，`gated` 回到 **0**。取 CHANGELOG ∪ tag 是为守住主干压缩后的 **v0.10.2 / v0.16.0**：本仓发布过但解析不到的代际必须留在 `BASE_GONE`，不能被误判成上游。
- **文档锚点不再指向构建产物（#21）**：[docs/resource-usage-audit.md](docs/resource-usage-audit.md) 剩余的 **23 处** `app/payload/boot.js:LINE`（v0.13.1 产物行号，该代际已解析不到，且任何载荷改动都让整片行号漂移）全部改指 `app/payload/src/**` 的 **17 个源位**，逐条按现行内容复核；稿首新增「锚点口径」声明**锚点 = 论断当前所在源位**，被 §9 修掉的三处机制（700ms / 900ms 轮询、`.zp-vfill` → `.zp-vc-fb` 改名、`zpStart()` 无条件清扫）在句中以「当时 / 现」限定，数字仍是 v0.13.1 快照。**门禁证不了这一批**：该稿声明的基线解析不到，`--claims` 改前改后读数逐字相同（`gated 0` · `BASE_GONE 64`）；机械直证取自临时 worktree（只删该稿基线行、整篇拉进工作树打分）——本批 26 条 src 锚点 **VERIFIED 11 · NEAR 8 · BLOCK 3 · DRIFT_WEAK 4 · gated 0**。同一次打分顺带显形该稿 **8 条**既有 `daemon.mjs` / `data.mjs` gated DRIFT（免检期间从未进打分），归 #20 死基线那半，本批未动；「禁止文档引用产物行号」的防复发判据已于同日落地（见本节末条）。
- **活体前置缺失＝声明式 SKIP，不是产品红（#22）**：`uitest-v24.mjs` 的两处数据依赖断言改由**等待之前**的结构性判据把关（`getSessionId()` 非 draft **且** 宿主挂出过 `[data-row-id]` 行；探针新增 `rows` 计数），前置不满足走 `SKIP … (declared)`，只有现场确有轮次时超时才记产品红。真会话 `rows 9` 连跑两次 **18 pass / 0 fail / 0 skip**。**残余的 draft 现场腿已于 2026-12-12 闭环**（维护者授权切活体现场，开跑前先钉 `v4-composer-send.disabled` 才动面板）：点侧栏「新建任务」取到 `[data-session-id]="draft"` / `rows 0` 的现场，现行套件 **4 pass / 0 fail / 6 skip**，两条都按 `getSessionId() answers "draft"` 记 `(declared)`；**同一片现场**跑 `1cc677e~1` 的逐字节副本（配现行 `cdp.mjs` 与现行 `boot.js`，三份 `shasum` 已核）得 **4 pass / 2 fail / 4 skip**，两条红正是未加门的那两条，`/transcript` 的 detail 复现 12-11 根因（draft → **400 `Bad session`**、`okShape:false`）；复原回真会话后同套件 **12 pass / 0 fail / 2 skip 且零 `(declared)`**，证门不是 blanket skip。面板与状态逐项回读：`rows 2 / scroll 341 / 导轨闭合 / 任务列表 23 行不变 / 租约已释放 / localStorage 677 键增删各 0`。
- **同族第二处显形并修掉（#22 补，2026-12-12）**：授权切到**非聊天视图**（插件市场）时 `[data-session-id]` 节点为 **0**、`v4-timeline` 不在场（`rows -1`），而 §6 落点探针直接对 `null` 取 `querySelectorAll` → 抛 `TypeError` → 被 `if (!target)` 兜底吸成普通 `note`。**改前改后该现场终值同为 4 pass / 0 fail / 6 skip**，能区分的只有额外那行 `PAGE-EVAL-ERR`——「探针抛错」与「数据为空」共用同一个 `undefined` 出口，计数本身看不见（入 [LESSONS.md](LESSONS.md) 第 32 条）。改为探针先返回 `noTimeline` 哨兵、报告处按 `noTimeline / indexed / !indexed` 三岔，缺锚点走 `skipDeclared`；改后同一片视图零 `PAGE-EVAL-ERR` 且三条 `(declared)`，draft 现场仍 **4/0/6**、真会话仍 **12/0/2**。改动只落活体套件，载荷与守护零改动。
- **把这条纪律钉成门禁**：`agent-contract-test.mjs` 新增检测器 `dataFailWithoutDeclaredGate`——要求首个 `waitFor` **之前**存在 `skipDeclared|checkSkip|skip` **调用点**，否则其后每个 `ok(false, …)` 逐个记名；**24 → 30 断言**。两处 Red check（删光调用点 / 把等待挪到门之前）各自精准翻红 **29/30** 并点名文件与标签。判据若只看「文本在场」会被判据自身的定义与输出串满足——已入 [LESSONS.md](LESSONS.md) 第 31 条。
- `anchor-claims-test.mjs` **36 → 43 断言**：新增上游版本钉 fixture 与本仓已发布但不可解析 fixture，逐桶断言「决定豁免的是本仓发布记录，不是数字的写法」；Red check 证实上游钉享受旧免检时三条断言翻红。
- **产物锚点禁指棘轮（#21 防复发）**：同一测试新增第 5 段语料断言——**tracked 文档（现 43 篇 `*.md`，与探针同样排除 `reference/`）不得出现指向 `app/payload/boot.js` 的锚点形状行号**，命中逐个点名 `doc:行 拼写:行号`；**43 → 53 断言**。判据按**拼写形状**认产物：末段恰为 `boot.js` 且目录为空（裸写）或以 `payload/` 结尾——裸写与半截路径必须一起挡，因为探针的 `viaBasename` 会把它们解析进同一个产物；放行的三类是真源模块 `src/20-boot.js`、不带数字的散文表述、以及**别的目录下的同名文件**（吸收计划会正当引用上游项目的 `boot.js`，误判红只会教人删棘轮）。另加两条防空转/防腐烂的钉：语料枚举数下限、以及把守卫名与 `build.mjs` 现算的 `OUT_FILE` 对账。Red check 四记：植入全路径产物锚 **52/1** 精准点名；植入裸拼写 **52/1** 同一条断言点名；植入源模块两种拼写 **53/0** 仍绿（证不是子串匹配）；把守卫名换成 `20-boot.js` → **46/7**（4 条形状断言 + 对账钉 + 语料点名本仓 3 处真源锚）。台账自身原有 2 处产物行号也改写为散文（「产物第 1031 行」），**不给 HANDOFF/CHANGELOG 开豁免口**——判据第一次跑就把本批新写的 3 处举例式产物锚点名出来；收尾后语料里产物形态锚为 **0**，`--claims` total **397**（= 399 − 摘掉的 2 条）。
- **纯文档 push 走四套件子集（`5c85b66`，2026-12-16）**：`ci.yml` 新增不带 `name:` 的前置 `classify` job（绕开 static-ratchet §7e 的 job 名对齐棘轮；它是管道不是验证门），按变更路径判定——纯文档（`docs/` 与 `website/` 前缀、13 个根文件、`README*.md`）时三平台各只跑 static-ratchet / anchor-claims / docs-contract / agent-contract 四套，其余一律全量；未知路径、`changedPaths` 拿不到 before sha、非 push 或分类器崩了一律 fail-open 回全量。`ci-paths-test` 67/0 并登记进 SUITES（41 → 42 条，结果数 46 → 47），四记 Red check（摘 `fetch-depth: 0` / 摘 agent-contract / 给 classify 加 `name:` / 未知路径判惰性）按预期翻红；docs-only 子集三平台实测随后入台账（`b88ca44`）。
- **探针 JSON 分支同步写 fd（`c6600f7`，2026-12-16）**：语料 JSON 65,618 B 越过 64 KiB 管道 flush 窗口时，`console.log` 后紧跟 `process.exit()` 会被截断到 65,536 B 而退出码仍为 0、stderr 为空——一次静默假绿；`probe-anchors.mjs` 的 JSONOUT 分支改 `Buffer + writeSync(1, …)` 写完再退出，`anchor-claims-test` §4 加显式 status / 收尾字节 / 解析失败点名断言（Red check 51/2，还原后 54/0）。

### 测试夹具 — 超时自述诊断通道全量收口（技术债 #15 残余 7 套件 / 39 处等待，2026-12-18）
- **改法**：`view-gate`（13 处）· `cursor-rim`（12 处）· `phase-c-ui`（4 处）· `custom-css`（3 处）· `fonts`（3 处）· `motion-axis`（2 处）· `aura`（2 处）的本地 `until(fn, timeoutMs, stepMs)` 全部换成 sandbox-test 形状的对象签名 `until(fn, { ms, every, label, diag })`：超时抛 `timeout waiting for <label>[: lastErr] :: <pageDiag JSON>`，diag 自身失败降级 ` :: diag unavailable: …` 不遮原错；逐站保留原 `ms`/`every` 并补 label，只走失败路径的 `pageDiag` 复用各套件既有选择器/字段；首个 Chrome 端口等待尚无页面可读，挂 `exitCode` + stderr 尾巴非页面 diag。若干 `ok(await until(…))` 站点超时行为由「记 FAIL 继续」变为抛错中止（与 sandbox-test / omni-viewer 对齐），断言/选择器/打印文案未动。
- **证据**：一套一提交 `00f057d`（fonts 25/0）· `365545d`（view-gate 38/0）· `60757f4`（cursor-rim 22/0）· `629df4f`（motion-axis 24/0）· `f283202`（aura 32/0）· `f8502f4`（phase-c-ui 27/0）· `f410624`（custom-css 27/0），改前改后同计数、主树复跑同计数。

### 测试夹具 — 边界视觉压测夹具（`ce4331e`，2026-12-18）
- **新增 `poc/showcase-stage/stress.mjs`**：离线零依赖（自带 127.0.0.1 随机端口静态服务 + 无头 Chrome 发现），把真实 `app/payload/boot.js` 注入 `host.html`，经载荷 API（`setData`、`vial.open`、真实 `.click()`）制造高频视觉边界态并对真实 DOM 断言 computed style / 几何：`long-model`（14）· `day-light`（13，浅色作用域含 must-differ 色值对照）· `swarm-200`（27，240 并发子代理：泳道/胶囊/抽屉/仪表盘/卡面）· `coldstart`（26，`#zp-hud-warn` 单行、缓存冷启动卡 vs 缓存归零卡 `.t` 琥珀 ≠ 红、弹窗 476px 在视口内）。合计 **80 断言，1.7 s**；`--only <state>` / `--boot <path>` 可单跑，Chrome 缺失记 FAIL 退 1，临时 profile 在 finally 清理。
- **Break check**（临时 boot 拷贝）：长模型名截断改 `clip` → 79/1 fail；胶囊「运行中数」改成总数 → 24/3 fail。
- **验证**：`node poc/showcase-stage/stress.mjs` → `BOUNDARY STRESS PASS — 80 passed, 0 failed` · 无 `app/` 运行时改动。

### 发布验证
- **`Ran:`** 本机全量 `check.mjs` **47/47（261.04s）** · `--fast` **14/14（5.89s）** · `probe-anchors --claims --json` **gated 0**（total 413）· `build.mjs --check` 载荷新鲜（47 模块 / 19,394 行 / `#affd57948490a807`）· `retro-digest` 缺验证注记 0 / 缺 Not run 行 0 · `poc/showcase-stage/stress.mjs` **80/0**（4 态）· `render.mjs` 7/7 ✓（`settings-optics` 解码眼验徽标 `PRISM v0.25.0`）。
- **`Not run:`** 真实 ZCode 宿主里的新 Omni 交互（表格深排 / 图片 pan-zoom）与 MCP iframe 主题事件推送活体验证（需维护者窗口）· Windows / Linux 实机。

## [0.24.0] - 2026-12-11

> 次版本号口径：`v0.23.2` 之后主干**新增一处能力面**——会话大纲的逐轮标题目录（ophel 吸收 A1+A2：载荷 MODULES **46 → 47**、只读数据面新增 [`app/transcript.mjs`](app/transcript.mjs) 与网关 `POST /transcript`），另并入三处修复（目录横向溢出 / 当前轮首击折叠 / 亮色 HUD 轨道白底白线）、AGENTS 收缩与 `agent-contract` 门禁、锚点论断判定 `--claims`，以及对外文档与素材口径收口。
>
> **载荷代际链**：`353af1ebd30c0716`（A1+A2 首轮活体）→ `30a802133c2238a6`（F1 折叠修复）→ 本版 bump 后 **`d800d0d7c04696a6`**（19,330 行 / 930,630 B / gzip 247,237 B——三项与 `30a80213` 逐字节同值，`0.23.2` → `0.24.0` 是等长字面量替换）。对 `v0.23.2` 的 `ad8c873e95e0bae4`（18,873 行 / 909,126 B / gzip 241,042 B）为 **+457 行 / +21,504 B（+2.37%）**、gzip **+6,195 B（+2.57%）**；`app/payload/src/**` 净 **+486/−29**（10 个文件），`sandbox.js` 零改动。

### 新增 — 会话大纲的逐轮标题目录（ophel 吸收 A1+A2）
- 大纲里每个「轮」现在带可展开的标题目录与字数徽标。只读数据面新增转录索引 [`app/transcript.mjs`](app/transcript.mjs)（单请求 ≤600 ids、每轮 ≤40 标题、标题 ≤120 字符、`MAX_CACHED_SESSIONS = 8`，随 `dbStamp`（`db.sqlite` 与 `-wal` 的 mtime）失效）与本地网关 `POST /transcript`（沿用 `127.0.0.1` + 32B token + Host 钉死，`GET` 恒 405）；渲染层新增载荷模块 [`app/payload/src/10a-outline-tx.js`](app/payload/src/10a-outline-tx.js)（MODULES **46 → 47**）。行为按拍板 bundle 落地：逐轮降级（对齐度 `<90%` 的轮整体回退成字数徽标）、跳转即关面板且精确落在该标题（先 `wbCancelJump()` 取消宿主「迟到对齐」）、滚动跟随只改高亮、搜索命中显示整轮标题并 `<mark>`、折叠态仅存会话内存（**0 个新 localStorage 键 / 0 个新顶层 DOM ID / 0 条卸载登记 / 0 条 pref**）。书签与快速引用（A3/A4）按拍板不入本批。
- 三条宿主实测事实随本批入 [docs/HOST_FACTS.md](docs/HOST_FACTS.md) **40 / 41 / 42**（一个「轮」跨多个 `[data-row-id]` 且标题不在提示行内；轮跳转的「迟到对齐」会抹掉落点；测试 seam 绕过渲染门会量到「数据」而非「用户所见」），两条工具纪律入 [app/tools/AGENTS.md](app/tools/AGENTS.md) §2 规则 7 ⑪/⑫。成本面同日重测（冷挂载 14.8 ms / daemon RSS 74–79 MB / 空闲 0.2% 单核 / 待机 rAF p95 17.6 ms 零长帧 / LS 29 键 / 索引冷建 6.5–33.5 ms），见 [docs/deepening-cost-audit.md](docs/deepening-cost-audit.md) §2.1；细目见 [docs/absorption-plan-ophel.md](docs/absorption-plan-ophel.md) §6/§8/§9。

### 修复 — 目录横向溢出、当前轮首击折叠、亮色 HUD 轨道
- **OUTLINE 目录横向溢出（既有布局缺陷，本批徽标使其显形）**：目录列表 `#zp-w-list` 是 `display:grid` 却用默认 `auto` 轨道——`auto` 取网格项的 **min-content 下限**，而标题 `white-space:nowrap` 使下限等于整行宽度，轨道在 300 px 面板内长到约 984 px，结果是**标题被硬裁且没有省略号、字数/标题徽标被推出裁切区、并出现横向滚动条**。改为 `grid-template-columns:minmax(0,1fr)`（与 HUD 泳道自 `v0.22.0` 起采用的 `minmax(0,1fr)` + `min-width:0` 底座同一口径），活体 `overflowX` **709 → 0**，并新增 3 条轨道几何钉（无横向溢出 / 徽标在裁切区内 / 超长标题走省略号）。
- **当前轮首次点 `▾` 无响应**：`wbTxToggle` 把自动展开的当前轮当作「未展开」又加回 `wbTxOpen`，视觉不变且变成粘性展开。现识别自动展开态：首击记入 `wbTxShut`、次击恢复。离线新增 1 条断言（旧逻辑上 Red check 精准失败：`before 2 / after1 2 / after2 0`；复原后 `outline-virtual` **46/0**），活体 `uitest-v24` 增当前轮专用往返断言。
- **亮色 HUD 轨道不再白底白线**（`384e867`）：`.zp-bar` / `.zp-eff` 分隔线硬编码 `rgba(255,255,255,.1/.07)`，浅色作用域下与 HUD 面板底色同值，配额条余量段与分区线一起消失；改用仓内既有通道 `color-mix(in srgb,var(--color-foreground,#e5e5e5) N%,transparent)`（与相邻 `.zp-speed` 同口径）。同批：宿主不存在的 `--color-warning-toast` → 已验证的 `--color-warning`；10 处 `--color-error` → ZCode 4.x 原生危险色名 `--color-destructive`（`boot.js` 现 **0** 处 `--color-error`）；删掉 `.zp-cs-inline` 里无效的裸 `grid` 声明；`/compact` 关闭钮与分段按钮补 hover 态；`08b` / `08g` 配额行 `1fr` → `minmax(0,1fr)`。**色字面量棘轮基线 `boot.js` 23 → 21**。

### 治理与门禁 — AGENTS 收缩、`agent-contract`、锚点论断判定
- [AGENTS.md](AGENTS.md) 收缩为**机制优先**（`81353f0`）：**15,858 → 1,815 B**，只保留自动化无法替代的红线与人工验收，能由测试锁死的规则交给门禁。新离线套件 [`app/tools/agent-contract-test.mjs`](app/tools/agent-contract-test.mjs)（205 行，登记 `check.mjs`）钉住契约类红线（含「活体不得派发合成 `Escape`」）；`static-ratchet` 不再要求 AGENTS 复述模块计数（两份 README 的两条计数门禁保留）。
- 锚点审计提为两条互不干扰的判定（`f2dbef4`，技术债 **#18 闭合**）：`probe-anchors.mjs` 新增批次无关的 `--claims` / `--json`——逐条锚点只在自己所在子句内取标识符论据（中文 `，。、；—` 为硬边界、高频词不作证据），分 VERIFIED / NEAR(±4) / BLOCK 与三条 gated（DRIFT / OUT_OF_RANGE / MISMATCH），判断类另记 DRIFT_WEAK / NOCLAIM / OFFSITE / BASE_GONE；**声明基线的稿按「基线树 ∪ 工作树」取最优**，只在基线树才绿的单列 ERA_ONLY（宽纵必须显形）。新离线套件 [`app/tools/anchor-claims-test.mjs`](app/tools/anchor-claims-test.mjs) 经 `ZPRISM_ANCHOR_ROOT` 缝在临时 git 仓里逐桶钉住判定语义（**34/34**），并把**本仓 `gated === 0` 锁成棘轮**。终态读数：`total 368 · gated 0 · VERIFIED 77 · NEAR 37 · BLOCK 8 · 判断类 159 · BASE_GONE 108 · ERA_ONLY 6`；两处余量新录技术债 **#20**（108 条因死基线完全不打分，其中 44 条是上游版本 tag 造成的假钉）与 **#21**（23 处 `boot.js:LINE` 锚点指向构建产物）。
- 离线门禁规模随之变化：`*-test.mjs` 套件 **39 → 41**、`check.mjs` 全量条目 **44 → 46**、`--fast` **11 → 13**。

- **修 `anchor-claims` 在真实 Windows runner 上的 6 条红（发版批内收口）**：tag 前首跑 `windows-fast`（run `48715196257`，commit `111c253`）唯一红是 `anchor-claims` **28 pass / 6 fail**，六条全落 `BASE_GONE`。根因是基线解析 `git rev-parse <ref>^{commit}` 经 `execSync` 走 shell 字符串，而 **`cmd.exe` 把 `^` 当转义符吃掉**——git 实收 `<ref>{commit>`，于是**可达**基线在 Windows 上解析不到（macOS / Linux 判据正确，同 run 的 Linux 与 macOS 任务全绿；期望 `BASE_GONE` 的两条反而照旧绿，掩盖面正好是 era 组）。改为 `execFileSync('git', ['rev-parse', …])` 的 argv 形态。**本地证不了该平台的转义语义**（退回 shell 形态后 era 组在 macOS 仍全绿），故把**调用形态本身**钉成两条源码守卫：argv 解析在场 + 任何 `cd(...)` 调用里不得出现 `^`。**Break check**：退回 shell 形态 → 恰 **2 红**且只有这两条（34 passed / 2 failed），`cp` 快照 + `shasum -a 256 -c` 逐字节还原后 **36/36**（套件 34 → **36** 断言）；**宿主级实证已取得**——tag SHA `2d1e43d` 的 `windows-fast`（run `48717056499`，job `149754064209`）实测 `anchor-claims` **36 passed / 0 failed** 且 era 组 `PASS era-correct anchor stays VERIFIED after a 9-line shift upstream`。

### 文档与对外口径
- 两份 README 增补折叠目录说明与素材披露，并补上此前**未被任何正文引用**的 `speed-telemetry`（`3fde590`）。
- 文档站 hero 的 `alt` 不再声称「实机画面」——该图来自 `poc/showcase-stage` 离线渲染舞台，改为「界面演示」并按 README 同批口径补 `figcaption` 来源与虚构性披露（`fe27577`）；卡片品牌三色循环由 `4n` 收齐成 `3n`（当前站点 4 张卡取色逐张不变，修的是相邻同色的潜在缺陷）。
- **7 张对外素材随本版载荷同批重渲**（本版）：字节变化全部落在 ±0.1% 内（最大 `hero-light` −2,526 B / −0.054%，无版式漂移），`settings-optics` 的 PRISM 卡片徽标位图眼验读 **`PRISM v0.24.0`**（不靠源码推断）。

### 发布验证
- **`Ran:`** `node app/payload/build.mjs` + `--check`（boot 新鲜，47 模块 / 19,330 行 / `#d800d0d7c04696a6`）· 全量 `node app/tools/check.mjs` **46/46 passed, 0 failed（259.98s；版本 bump 后另一次独占重跑 264.72s 亦全绿）** · `--fast` **13/13** · `retro-digest.mjs` 只读复盘 · **真机零重启热升级**：`./app/prismctl resume` 后 daemon 日志 `injected payload v0.24.0#d800d0d7 into target 6E7319D5… (upgrade from 0.23.2#30a80213)` 与 `pushData … targets=1` · 活体 `uitest-v24` 开场代际钉 **PASS**（页面自证 `{version:"0.24.0", hash:"d800d0d7c04696a6"}` == 磁盘 `boot.js` sha256 前缀，`/health` 的 `build.boot` 同值）· 素材重渲 7 张 + 位图眼验 · 版本一致性门禁（`CITATION.cff` / 两份 README 徽标·正文·BibTeX / `SECURITY.md` `0.24.x` 行 / CHANGELOG 顶部版本段）全绿。
- **推送后远端闭环（tag `v0.24.0` → `2d1e43d`）**：CI run `48717056499` 三平台全绿——`Linux Fast Path` success · `Windows Fast Path` success / **42/42（232.67s）** · `macOS Native Relaunch & Launcher Guard` success；Draft Release run `48717773946` 五步全 success（CI 门禁 → `Verify tag matches PRISM_VERSION` → 打包 → 由本节 CHANGELOG 段构建正文 → 挂载资产），`gh release view v0.24.0` 为 `isDraft:true` / `target:main` / 4 项资产（`SHA256SUMS` + 三平台归档）。**产物字节实证**：本机下载后 `shasum -a 256 -c SHA256SUMS` 三归档 **OK**，解包后**三平台 `payload/boot.js` 的 sha256 全等于仓内 `app/payload/boot.js`**（`d800d0d7c04696a6…`，19,330 行）并各自实测 `var PRISM_VERSION = '0.24.0'`，`payload/sandbox.js` 三平台与仓内同字节（`c197c383…`），A1 新增的 `transcript.mjs`（7,621 B）随三包分发。**Draft 转正式由维护者手动执行**（同 `v0.23.2` 流程）；Release 正文是本段发布时的快照，此后的闭环补记只落仓内台账，不回灌 Release body。
- **tag 后活体补跑（同日 14:08，维护者授权）**：真会话 `sess_39bbe042-f20d-…`（`scroll 3779`、非 draft）上 `uitest-v24` **17 pass / 0 fail / 1 skip**（发版批终值 **4 pass / 2 fail / 4 skip**）。原先两条数据依赖红各自闭合：① `heading index reaches state=ready on the live session`（`uitest-v24.mjs:121` 的失败分支）本轮未触发，改走 else 分支 `gateway + DB join answers the live turn ids` **PASS**；② `live /transcript: bad session / oversized id list rejected, empty index well-formed`（`:480`）**PASS**。开场代际钉 `PASS live renderer runs the boot.js under test (d800d0d7c04696a6)`、测试租约取/还与 as-found 还原（`lease released and pane restored…`）**PASS**、零 UI 点击与零合成 `Escape` 不变。唯一 SKIP 是 `current-turn fold — the turn under the viewport has no headings`（`:248`），属规则 ⑤ 的**声明式**跳过而非红灯——这正是技术债 **#22** 要求的语义，本条证据只证「有轮次现场已绿」，不代证该判据已补齐。
- **`Not run:`** ① ~~活体 `uitest-v24` 的**两条数据依赖断言本轮未绿**~~ **已于 tag 后补跑闭环**——发版批当时的现场停在 `session:"draft"`、`timelineRows:0`，只读探针实证 `POST /transcript {session:"draft"}` 返回 **400 `Bad session`**（与 `sess_bad` 对照走同一路径），即前置态缺失而非本版回归；14:08 在有轮次真会话上复跑取得 **17 pass / 0 fail / 1 skip**（见上一条）。套件缺「无轮次即声明式 SKIP」的判据这一点仍未修，技术债 **#22** 保留，本批不擅动套件。**（后续闭环：判据已于 2026-12-11 收口轮落地并钉成离线棘轮，本条所述 draft 现场腿已于 2026-12-12 经维护者授权切现场补跑闭环——见 [HANDOFF.md](HANDOFF.md) #22 与 `[Unreleased]` 治理节。）**② ~~真实 Windows / Linux **runner** 上的三清单~~ **已随推送闭环**——见上一条 run `48717056499`（tag SHA `2d1e43d` 三平台全绿，`windows-fast` 42/42）。③ 亮色 HUD 轨道的**真实宿主浅色眼验**仍开放——`384e867` 的证据来自离线舞台，其 `--color-foreground` 取值与宿主未必相同，[docs/HOST_FACTS.md](docs/HOST_FACTS.md) 事实 34 的两个假阴性陷阱未走；且该 token 改名**无断言守住**（四套夹具同时定义 `--color-error` 与 `--color-destructive` 且同值，回退也不会翻红），属已披露的 Red check 缺口。

## [0.23.2] - 2026-12-10

> 修订号版本：`v0.23.1` 之后主干**无新增能力面**——四处 OS 级资源生命周期修复（`app/data.mjs` / `app/omni.mjs` / `app/omni-workbench.mjs`，合计 `+57/−42` 行）、夹具与活体覆盖收口、两条急性候选升格。`app/payload/**` 与 `app/daemon.mjs` 自 `v0.23.1` 起零改动，故 `boot.js` 只随版本字面量重算：`18,873` 行 / `909,126` B，`00c766e02a0650ac` → `ad8c873e95e0bae4`（字节数不变，纯字面量等长）。

### 工具与素材 — 展示舞台收口（技术债 #12 / #13，零运行时影响）
- 修好 `node poc/showcase-stage/render.mjs --only static` 在 HEAD 已断的 `/compact` 历史面板打开路径：旧代码点徽标，而徽标自 v0.21.1 C 案起在 `idle/warn` 态被改派去开确认卡，只有 4 秒完成闪光内才切换面板；现改走真实用户入口（缓存页签的压缩卡 → `cmpPanelOpen()`），并补「入口存在 / 面板 `.open` 且有历史行 / 盒子非零」三条落地断言。hero 第 96 帧同族的 `if (b) b.click()` 静默点击一并改为硬断言。
- 头部速度数字改为由同一条分段列表反推（`peakTps` `98.2 → 84.3`、`sessionAvgTps` `74.8 → 75.6`），并把渲染前门禁 `assertSpeedCoherent` 的检查面从 catalog 泳道扩到素材实际渲染的 `demo.speed`——这正是手写 98.2 此前能在「已检查一致性」的套件下存活的原因。
- **7 张对外素材同批全量重渲**（`hero-dark` / `hero-light` / `themes` / `vial-telemetry` / `workbench-omni-thought` / `settings-optics` / `speed-telemetry`）：README 画面随之更新，`settings-optics` 的 PRISM 版本徽标升到 `v0.23.1`，`themes` 六格 HUD 读 `75.6 t/s`，`vial-telemetry` 与 hero 首次真正呈现压缩历史面板。
- **随 `v0.23.2` 再渲一次**：上述批次渲染于版本 bump 之前，卡片徽标曾滞后停在 `v0.23.1`（已在交付汇报中披露）。`render.mjs` 不含版本字面量、徽标由注入的真实 `app/payload/boot.js` 自行渲染，故重渲即闭合——像素实证 `PRISM v0.23.2`，7 张素材字节变化均在 ±0.1% 内（无版式漂移）。

### 测试 — 可控时钟夹具改用区间夹逼（主干 `windows-fast` 假红收口，零运行时影响）
- `a222c35` 推送后 `windows-fast` 的唯一红是 `third-party-provider`：`{"injected":true,"offset":40000,"delta":39999}`。**载荷侧无缺陷**——`virtualClockClean()` 先读移位后的 `Date.now()`、**再**读一次原生时钟作参照，两次读跨毫秒边界时差值必然少 1，而断言写的是严格相等；同一断言在当天 09:42 的 `v0.23.1` 绿基线上刚通过，属间歇假红，且只在墙钟更粗的 Windows runner 上翻脸（本地 macOS 复现不出）。已升格进 [LESSONS.md](LESSONS.md) #26。
- 修法落在共享夹具而不是逐个调用点放宽：`app/tools/virtual-clock.mjs` 的探针改为用两次原生读把真实偏移夹在 `[delta, max]`，新增 Node 侧谓词 `virtualClockHolds(probe, offsetMs)`（旋钮一致 + 区间包含 + 宽度 ≤ `VIRTUAL_CLOCK_SPREAD_MS`，防「区间够宽就恒真」的新假绿）与 `virtualClockRestored(probe)`（包装已摘**且** `__zpOff` 归零——旧断言只看 `injected === false`，漏掉旋钮会静默阻断下一次注入）。
- **同类横扫**：仓内仅 2 套借用该接缝，共 5 处断言全部改走谓词（`third-party-provider` §7c 针 / §7d 针 / 2 处还原、`hud-i18n-quota` 1 处针 + 1 处还原）；§7d 的 300s 针此前**完全没有落地断言**（盲信注入成功），一并补上。规则改写进 [app/tools/AGENTS.md](app/tools/AGENTS.md) §1.2 与 §3 索引。
- **验证**：`Ran:` `check.mjs --fast` **11/11** · 本机全量 `check.mjs` **44/44（248.84s）** · CI 三清单本机实跑 `--ci-linux` **40/40（168.16s）** · `--ci-windows` **40/40（172.56s）** · `--ci-macos` **5/5（75.51s）** · `window-filter` 58 → **70**（§1 新增 12 条**无浏览器**确定性断言：把 CI 实测形状 `{delta:39999, max:40000}` 喂给脚本化时钟步进，证「新谓词绿 / 旧等式红」，另 4 类应拒状态与还原残留各自成句）· `third-party-provider` 51 → **52** · `hud-i18n-quota` **87/87**（计数不变，改的是谓词）· **三刀 Break check**——① 接缝失效（`Date.now` 不再被包装）→ §1 恰 3 红，且两套的针断言各自变红并带出下游冷却级联；② 探针退回单次读 → §1 恰 2 红（证 `max` 边承重）；③ 还原漏删 `__zpOff` → §1 1 红 + `third-party-provider` 2 红 + `hud-i18n-quota` 1 红，而**旧还原断言在这 4 处全绿**（`injected:false && delta:0` 依旧成立），即本刀是净增覆盖面 · 每次变异后 `shasum -a 256 -c` 逐字节还原复核（`app/tools/virtual-clock.mjs` = `7bb070b8…`）。**`Not run:`** Windows runner 上的真实再现——本地 macOS 造不出跨毫秒边界，改由伪造时钟步进的确定性夹具代证（与技术债 #11 中「URL 偏好本地单标签夹具不可观测 → 伪造 target 代证」同法）；宿主级实证随下一次 GitHub `windows-fast` 跑；活体 `uitest-v*` 未跑（`app/payload/**` 与 `app/daemon.mjs` 零改动，`boot.js` 未重建）。

### 测试 — 夹具超时自带页面状态（`linux-fast` 裸 timeout 无法归因收口，零运行时影响）
- `e965c5b` 推送后，同一条 CI run `48331437172` 出现两件事：**① 上一节的墙钟修复拿到宿主级实证**——`Windows Fast Path` 与 `macOS Native Relaunch & Launcher Guard` 双双 `success`（前一条「`Not run`: Windows runner 真实再现」就此闭环）；**② 新红在没人碰过的 `persist-orphan`**：`Error: timeout waiting for settings card mounted on page J`（套件 20.0s 退出＝15s 预算烧尽），消息里零页面状态，区分不了「载荷根本没装 / 装了但 seam 未识别 / 后台标签被节流」。CI 历史上该断言**首次且仅一次**翻红，同 commit 重跑三平台全绿（`Linux/Windows/macOS => success`）＝间歇性，且**现场不可重取**。已升格进 [LESSONS.md](LESSONS.md) #27。
- 处置按 #24 同族纪律走「先仪表化、不抬预算」：**共享门禁** `find-chrome.mjs` 的 `waitForFixtureDocument` / `waitForPageTarget` 在穷尽预算时各打一行 `console.warn`（最后一次探针 `{href, ready, hit}`、探针报错原文、或实际看到的 page URL 列表），**返回值契约一字不动**（仍 `null` / first-page fallback），所以新增输出不可能把红转成绿；**套件本地** `until()` 开可选 `diag`，`persist-orphan` 的 7 个挂载等待挂 `pageReport`（readyState / `visibilityState` / `__zpGen` / 载荷版本+hash / cap 三行 settings·view·hud / `fixture-settings-page` 与 `zprism-settings-card` 在场 / `__zpRes.intervals` 计数），`sandbox-test` 的 4 处挂 `pageDiag` 与 target 列表摘要。下一次再红，日志自己说清停在哪一格。
- **反向红线**：绿灯输出里不得漂假超时——`window-filter §1` 原有 3 处**故意构造超时**的自测改由 `captureWarn` 吞掉该行，新增的 7 条契约断言（58→**77** 执行中的 +7）正面覆盖「成功路径静默 / 无 `urlIncludes` 的 fallback 是文档行为不算 miss / 返回值在四种失败形状下都仍为 falsy」，其中「成功路径静默」与「无预期不打线」两条是**缺席断言**，摘掉 warn 仍绿（下表已如实标注）。
- **同类横扫**：`grep "timeout waiting for"` 全仓仅 3 个本地 `until` 定义——`persist-orphan` / `sandbox-test` 已挂 diag，**`omni-viewer-test.mjs` 本轮刻意未动**（该文件当前带着维护者未提交的 WIP，插桩会与之混提交），记入 [HANDOFF.md](HANDOFF.md) 技术债 #15 一并收口。
- **验证**：`Ran:` **CI 重跑 `48331437172` 三平台全绿**（Linux Fast / Windows Fast / macOS Guard，同一 commit `e965c5b`——墙钟修复取得宿主级实证，`persist-orphan` 红不复现）· 本机 `persist-orphan` **72/72（7.35s）** · `sandbox-test` **29/29** · `window-filter` **77 passed / 0 failed**（§1 无浏览器确定性断言，70 → 77）· `check.mjs --fast` **11/11** · 本机全量 `check.mjs` **44/44（251.88s）** · **Red check**（两处均为「强制不可能条件 + 缩预算」）：`persist-orphan` page-E 挂载等待 → `Error: timeout waiting for boot on page E :: {"ready":"complete","vis":"visible","gen":1,"mounted":true,"ver":"0.23.1","hash":null,…,"caps":{"settings":"not-applicable:-","view":"ready:-","hud":"ready:-"}}`；`sandbox-test` host 挂载等待 → `… :: {"ready":"complete","root":true,"styles":9,"host":{"ver":"0.23.1","sandboxTheme":"function"},"sandbox":null,…}`，插桩确实承重 · **Break check**：仅摘掉 `find-chrome.mjs` 两处 `console.warn`（保留返回语义）→ `window-filter §1` **恰 5 红**（72 passed / 5 failed），第 6 条缺席断言按设计仍绿 · 变异前 `cp` 快照、变异后 `grep` 哨兵确认落地、还原后 `shasum -a 256 -c` 逐字节复核（`find-chrome.mjs` = `6b2718eb…`、`sandbox-test.mjs` = `/tmp/st.good.mjs` 同摘要）。**`Not run:`** `omni-viewer-test` 的同族插桩（维护者 WIP 冲突，转技术债 #15）；Linux runner 上该超时的**再次现场**——单次不可复现，本轮只能证「下一次红会自证状态」，不能证根因；活体 `uitest-v*` 未跑（`app/payload/**`、`app/daemon.mjs`、`app/*.mjs` 运行时零改动，`boot.js` 未重建）。


### 运行时 — Omni 与检视台的 OS 级资源生命周期、速率快照多会话（零 UI 变更）
- **`/meta` 不再读取将被丢弃的媒体字节**：强制二进制（video/audio/pdf/font/非 SVG image）此前与文本走同一条 `read → NUL 嗅探` 路径，默认 `max` 即 `DEFAULT_HEAD_BYTES = 256 KiB`，一次元信息请求最多白读 **262,144 B**；现在 `readHeadSlice` 在 `open`/`fstat` 之后按扩展名直接返回 `{ kind, binary: true }`，**vetting 链（realpath → 敏感名 → `dev:ino` 复检）一字未动**，未列白名单的扩展名仍靠探针判定（夹具 `.unknown` 文本必须保持 `binary:false`）。实测 27 个强制二进制扩展名每次 `/meta` 的 `read` 累计 **4,079 B → 0 B**。
- **`/stream` 与 `/sandbox` 的 fd 归属**：客户端在 `openVettedReadFile` 期间断开时，响应 `close` 早于监听器注册，fd 与 read stream 双双泄漏——夹具实测 `fd:19` 仍被持有、`streams:[{destroyed:false}]`。`_serveFile` 拿到 fh 后先判 `res.destroyed || res.writableEnded` 并立即 `close()`；该判定到 `writeHead` 之间无 `await`，故不存在第二个竞态窗口（`openVettedReadFile` 全仓仅两个消费者，另一处 `readHeadSlice` 在 `finally` 无条件 close）。
- **检视台音频甲板的失败出口**：`decodeAudioData` 被拒/抛出时临时 `AudioContext` 留在 `running`，接线失败时 `audioCtx`/`analyser`/`timeBuf` 闭包引用不丢——六种注入故障（decode-reject / decode-throw / source / analyser / source-connect / analyser-connect）×3 轮重放下每轮净漏一个上下文（`live:1 → 4`）；现在 catch 里 `close()` 并置空，下一轮 `play` 重新接线（Chrome 对同一 `<audio>` 二次 `createMediaElementSource` 直接抛 `InvalidStateError`，见 [docs/HOST_FACTS.md](docs/HOST_FACTS.md) 事实 39）。
- **速率快照从单槽改 32 会话 LRU**：旧缓存只有一个槽位且带 `sessionId`，会话目录给每条泳道算过 speed 之后、聚焦读取仍逐条冷启（实测交错 12 会话命中 **0**、末位会话换库后读到**上一条**的 `total`）；改为 `Map` + 命中即刷新 recency + 超限逐出最旧，并把 `_speedCache.clear()` 挂进 `closeUsageDb()`——快照跨库代际必须归零。墙钟衰减语义不变（`subagentActive` 仍在读取时用 `Date.now()` 轻算，LESSONS #1）。
- **离线断言净增（执行数，非源码行数）**：`data-plane` **231 → 243**、`omni-gateway` **177 → 321**、`omni-viewer` **21 → 109**、`session-catalog` **478 → 480**。释放证据不用「计数差」冒充——`withOpenProbe` 包 `fs.promises.open` 留住原生 fd，`fdReleased()` 以 `fstatSync → EBADF` 判定（`FileHandle` 的 `close` 事件早于原生关闭结算，故另 await `close` 的 promise）；断开竞态一律用 `onOpen` 门控制造，不靠计时。
- **验证**：`Ran:` 恢复态 `check.mjs` **44/44** 全绿（含 `window-filter` 79/0、`omni-viewer` 109/0 单跑）、三件修复各自 Red check（回退 `app/data.mjs` → **239/4** 且 `session-catalog` 1 红、回退 `app/omni.mjs` → **286/35**、回退 `app/omni-workbench.mjs` → **83/26**；旧 `data.mjs` 快照断言红证明新断言不是空跑）、`/meta` 字节计数在旧代码上 **27×4,079 B**、变异前后 `shasum -a 256` 逐字节一致。**`Not run:`** 活体 `uitest-v08`（检视台媒体面离线已证、真机未跑）· 浅色眼验（零视觉变更）· 真机 relaunch。**CI 已闭环**：推送后 run `48510504655` 三平台全绿——`Linux Fast Path` **40/40（196.75s）** · `Windows Fast Path` **40/40（244.93s）** · `macOS Native Relaunch & Launcher Guard` **5/5（74.65s）**，且 runner 日志中 `timeout waiting for` / 两处门禁 warn 命中 **0 行**。

### 工程卫生 — 技术债 #15 前半收口：`omni-viewer` 挂载等待自带页面状态（零产品行为变更）
- **本地 `until()` 拿到 `diag` 钩子**：`app/tools/omni-viewer-test.mjs` 里 13 处真实挂载/渲染等待（波形可见、`wb-stage` 换面、字幕开关、graph/view 探针……）传 `diag: pageDiag()`，超时消息附带 `{hits, u, ready, vis, title, badge, stage, surface, toast, note, graph, res}`——该套件自跑历史仅 **21** 条断言，失败时最缺的就是这一句。`pageDiag` 的断言表达式与原 `until` 逐字一致（诊断器就是探针本身，不另写一份判据）。
- **刻意不装的位置已留账**：`{label:'chrome DevTools port'}` 在页面前、无页面可取；4 处 `.catch(() => null)` 的可选等待（A-B wrap / save-frame toast / frame PNG on disk / sibling assets through jail）把结果本身交给自己打分的 `ok()`，再加一份重复探针只会多一次往返。
- **`waitForPageTarget` 的最后一种裸 timeout**：技术债 #15 点名的「唯一省略 `urlIncludes` 的真实调用者」（`omni-viewer-test` 的浏览器启动路径）在 `listTargets` 全程失败时仍只报 `null`。warn 条件改为 `urlIncludes || !fallback`——零页面目标本身就是一种 miss；返回契约不动（仍回 `fallback`/`null`），因此不可能把红变绿。
- **`window-filter-test` §1 契约块 77 → 79 条**：新增「命中路径禁 warn」与「无 URL 预期但零页面目标必须 warn（含 `no urlIncludes` / `returning null` / `endpoint down`）」两条。Break check：仅删 `|| !fallback` → **78/1**，且唯一失败正是新增那条。
- **验证**：`Ran:` `window-filter` **79/0**（输出干净无 warn 尾注，成功路径静默契约同时被机械锁住）、`omni-viewer` **109/0**、`check.mjs --fast` 11/11（2.36s）、强制超时 diag 样例（`timeout waiting for subtitle translation request :: {"hits":0,"ready":"complete","surface":"",…}`，变异前后 `shasum -a 256` 一致）。**`Not run:`** ~~三平台 CI~~ **已随推送闭环**——run `48510504655` 三平台全绿，`window-filter`（含 §1 的 79 条契约断言）在 linux + windows 两台 runner 各跑绿，runner 日志 grep `waitForPageTarget timeout` / `waitForFixtureDocument timeout` / `timeout waiting for` = **0 行**（成功路径静默契约取得真机级实证）。**须如实标注的窄面**：`omni-viewer` 在 `check.mjs:73` 注册为 `platform: 'local-macos'`，CI 三清单从不执行它（日志零命中），故本轮 13 处 `diag` 只在本地失败时生效；慢宿主（`linux-fast`）上该形状的红仍由共享门禁与 `persist-orphan` / `sandbox-test` 的插桩承担。

### 测试 — 活体 `uitest-v08` 增列检视台音频甲板资源释放项（技术债 #7 收口，零运行时改动）
- 上一轮 `b045055` 交代的 `Not run`（「检视台媒体面离线已证、真机未跑」）本轮不仅补跑，还固化为**永久活体项**：`app/tools/uitest-v08.mjs` 新增 6b 段 **11 条**断言（该套件 13 → **24** 条）。三段骨架：① **先证通道**——网关工作台帧在真机是**独立 CDP target**（`type:'iframe'`），`Page.addScriptToEvaluateOnNewDocument` 能在文档构建前 wrapper `AudioContext`，而 `app/cdp.mjs` 的 `sandboxIframeTargets` 只匹配 `zcode-sandbox://plugin-*`、找不到它，且**必须按被测网关 `baseUrl` 前缀过滤**（生产 daemon 的检视台帧同时在场）；② **故障语义与离线 `installAudioResourceProbe()` 逐面对齐**（非 `none` 即拒解码 → 无波形 → `play()` 走 analyser 兜底接线，模式名就是抛出的接缝），使离线与活体证据可比；③ **断言取原生真相**：`closeCalls === closed && state === 'closed'` 且 `running === 0`，不是「调用过 close」。
- **两条净新增覆盖此前全仓零断言**：`.mkv`/`.avi` 容器提示与视频甲板零 `AudioContext`。顺带核出一条台账不实：技术债 #7 原记「仅离线断言过错误态文案」，`grep "无法直接解码"` 全仓**只有产品源码命中**（`app/omni-workbench.mjs:784`），从未有测试断言——口径已按实测改写，并说明本项断言刻意对两条文案取或（`/下载/` + 两条源码提取串之一），因为真机观测到容器预提示会被随后的 media error 提示覆盖。
- **文案断言一律从 `app/omni-workbench.mjs` 源码正则提取**（来源真）：提取失败即红（`extraction failed — handler shape changed`），不留手写字符串的漂移空间；`tone.wav` / `unknown-extensible.wav` / `clip.mkv` 三个夹具全部字节级自造，保持零依赖。
- **真机 Electron 新事实**（入 [docs/HOST_FACTS.md](docs/HOST_FACTS.md) 事实 39 的活体复核段）：真机**不挡** `audio.play()`（`started=true`、无 `NotAllowedError`，离线自启 Chrome 才需 `--autoplay-policy=no-user-gesture-required`）；**自然失败**（未知 SubFormat 的 WAV → 原生 `EncodingError`，零注入）在未修代码上同样把上下文留在 `running`，证明该陷阱是引擎行为而非夹具产物。
- **验证**：`Ran:` 活体 `uitest-v08` **24/24**（真机 ZCode，daemon 已 `prismctl resume` 到含 `b045055` 的代际）· **Red check**：回退 `app/omni-workbench.mjs` 到 `b045055^` → **20/24**，四条释放断言恰以 `closeCalls:0 / closed:0 / state:'running'`、`running:2` 精准变红，而帧通道 / 挂载 / 文案三条对照组仍绿（mkv 两条按设计也绿：它们是净新增覆盖，不是该轮回归钉）· **Break check**：摘掉 `clearStage()+hint` 出口与容器提示两处 → **21/24**，恰 3 条文案断言红、四条释放断言全绿，证明两类关注点未互相遮掩 · 变异前 `grep` 哨兵 `BREAK-CHECK-TEMP` 确认落地、变异后 `cp` 快照 + `shasum -a 256 -c` 逐字节还原（`96e6e330…`）· 前置：`./app/prismctl resume`（仅 kickstart，未 pause）后从 daemon 日志取 `injected payload …（upgrade from …）` + `pushData … targets=1` 证代际 · `check.mjs --fast` **11/11**。`Not run:` CI 三平台任务（改动只落 `app/tools/uitest-v08.mjs`，随本发版批统一跑）· 其余 13 套 `uitest-v*`（本轮无载荷/daemon 改动，`boot.js` 仅版本字面量变化）。

### 治理 — 急性候选 #28 / #14 升格移出错题本（零运行时改动）
- **`LESSONS #28` → 「资源三钉」**（急性线 `N=3 / D=1`，2026-12-10 由维护者裁决升格）：规则面进 [AGENTS.md](AGENTS.md) 验收纪律（①失败出口逐个释放，不假设宿主替你关；②代际失效出口——`close*()` 与热升级复位里清空缓存槽与闭包引用；③断言取原生真相——`fstatSync → EBADF` / `closeCalls === closed && state === 'closed'` / 「换代后必须为空」，竞态门控制造不靠计时），取证细则与现成实现进 [app/tools/AGENTS.md](app/tools/AGENTS.md) §1.2，活体帧 CDP 通道进 §2.7 ⑨；改前触发速查新增「资源获取 / 失败出口」一行。
- **`LESSONS #14` 的两半升格**（`N=3 / D=2`）：此前只落时钟谓词与超时自述两条，剩下的「路径基座拼写==realpath 展开（win32=`USERPROFILE`）」与「媒体查询显式钉 `no-preference`」补进 [app/tools/AGENTS.md](app/tools/AGENTS.md) §1.2，调用拼写逐字取自仓内既有实现（`motion-axis-test.mjs:142-144`、`omni-gateway-test.mjs:30`）。
- 两条错题本条目随之移出，[LESSONS.md](LESSONS.md) **103 → 95 行**（`1,5,6,7,9,…` 的空洞编号是本仓升格后的既有形态）；`docs/HOST_FACTS.md` 事实 39 与 [HANDOFF.md](HANDOFF.md) 技术债 #7 的指向同步改写。

## [0.23.1] - 2026-12-09

> 修订号版本：`v0.23.0` 之后主干没有新增能力面，全部是修复与加固（按 [AGENTS.md](AGENTS.md) 的 `0.x` 口径——次版本号 = 功能面扩展，修订号 = 修复与加固）。运行时净变化为 4 个载荷文件 `+25/−8` 行。

### 新增 — 在线文档站（Astro Starlight + GitHub Pages）
- `website/` 文档站源码入库并部署到 `https://acfufu.github.io/zcode-prism/`：**12 篇页面**（`start` 安装/升级卸载 · `guides` 主题设置/遥测试管/思考字幕/Omni 检视台/自定义 CSS · `reference` CLI 与配置/隐私边界 · `troubleshooting` · `404`），配分享卡 og 元信息（`c8b8d2e` / `7aa24d2`）。两份 README 挂上导航行、徽章与目录树入口（`f9aed41`）。
- **零运行时影响**：`website/` 是全仓唯一允许持有 `package.json` / `package-lock.json` 的目录，且 [app/release-manifest.txt](app/release-manifest.txt) 零引用该目录——文档站不进任何发布产物；`.github/workflows/pages.yml` 只在 `website/**`、`assets/logo.svg`、`assets/screenshots/**` 与本文件变化时重建。

### 修复 — TPS 详情卡窄窗溢出与打开态语言重绘（`3f7e10c` / `11b83ba` / `a924c52`）
- 360–440px 窄窗四列网格降两列（布局轴 B，活体最坏 49.4px 溢出归零）、仪表盘开着切语言立即重绘（`tpsDashRefreshIfOpen()`）、TTFT 改说样本口径并在生成中入口加判定窗口说明——细目见下方同名小节。
- **载荷代际**：`PRISM_VERSION` `0.23.0` → `0.23.1`，`boot.js` `#462fb00c508f6fab` → `#00c766e02a0650ac`（18,873 行 / 909,126 B，本次 bump 只改版本字面量）。

### 治理 — 仓库卫生收口（三条新机械门禁）
- 新增 `static-ratchet-test.mjs` §6e/§6f 三条断言：分享卡 HTML 源存在、`assets/` 与 `website/public/` 两份 PNG 逐字节相同、HANDOFF 文档索引声明的宿主事实条数 == `docs/HOST_FACTS.md` 实数且编号连续。后两类计数漂移已发生两次（33→34、36→38），按 L3 口径机械锁死而非再手改一次数字。
- 清掉一处公开文件的本机绝对路径泄漏（`docs/research/github-zcode-landscape-2026-12-06.html` 两条 `file:///Users/...` 改为 GitHub blob 链接，并按实测把引用的行号从 `11-omni.js:200-206` / `01-core-runtime.js:83` 校正为 `206-213` / `345`），删除空的 `.github/workflows-diag/` 残留目录。
- **验证**：`Ran:` `check.mjs --fast` 11/11 · 全量 `check.mjs` **44/44 / 0 失败（274.46s）** · `build.mjs --check` 载荷新鲜 · **三刀 Red check**（HANDOFF 计数改错 → 恰 1 红；站点 PNG 追加 1 字节 → 恰逐字节相同断言红；HOST_FACTS 编号制造空洞 → 恰连续性断言红），变异后 `shasum -a 256 -c` 逐字节还原复核 · `retro-digest.mjs`。**`Not run:`** 活体 `uitest-v*`（本轮 `app/payload/src/` 仅版本字面量）；真机 Windows/Linux 宿主。

### 展示舞台 — 速度分镜与自洽夹具（仅仓内素材，零运行时改动）
- `poc/showcase-stage/` 新增速度分镜与 `makeSpeedPayload` + `assertSpeedCoherent` 渲染前锁死（`4c14151`），会话目录载荷收敛为 speed 专属；`assets/screenshots/speed-telemetry.webp`（92,968 B）入库。
- 两处既有债按实测定量记入 [HANDOFF.md](HANDOFF.md) 开放技术债 **#12**（`--only static` 在 HEAD 已断，`vial-telemetry` / `workbench-omni-thought` / `settings-optics` 三张当前无法重渲）与 **#13**（已发布 `hero-*.webp` / `themes.webp` 里手写 `peakTps: 98.2` 高于曲线 14 段最大 84.3，胶囊与曲线对不上），本版本刻意未重渲已发布素材以免 README 画面漂移。

### 测试 — 夹具页面选择收口为唯一通道（技术债 #11 清账，2026-12-09）
- `find-chrome.mjs` 新增纯函数 `pickPageTarget` 与 `waitForPageTarget({ urlIncludes })`、共享 `waitForFixtureDocument`（URL + 夹具标记 + 非 `loading` 三条件）；window-filter 两个本地副本（`waitForDocument` / `waitForUrlTarget`）删除，5 套手写内联 URL 轮询收敛到同一入口，19 套既有调用全部钉 needle（现测 24 套 / 23 套 26 处）。
- 横扫补齐 5 处真缺陷：hud-layer reload 后 `sleep(400)` 赌时间、ctx-ledger 只等旧文档同样恒真的 `complete`、hud-i18n 跨文档哨兵结果未 `ok()`、phase-c-ui 两处 reload 零门禁、注入后只 `await` 挂载等待而不断言（最初 8 套，同批再补 6 套 7 处剩余同类等待）。
- **验证**：`Ran:` 全量 `check.mjs` **44/44（247s / 252s，收口时与补挂载断言后各一次）** · `--fast` 11/11 · 四刀共享谓词 Break check（2/1/1/1 红，只落在目标断言）· 补挂载断言 Break check（cursor-rim / thought-trigger 各恰 1 红）· `--ci-linux` 40/40 / `--ci-windows` 40/40 / `--ci-macos` 5/5。**`Not run:`** 真 Windows/Edge 与 ARM64 宿主（本机 `--ci-*` 只切换套件清单）；活体 `uitest-v*`（payload/daemon 零改动）。

### 测试 — `window-filter` §3 目标选择与文档提交门禁（2026-12-09，windows-fast 假产品红复盘）
- `windows-fast` run `48178349156` 唯一红：`boot.js refuses to mount in ?windowKind=update-status page` 报 `{"api":true,"hud":true,"attr":"on"}`。根因在夹具不在产品——§3 沿用丢弃返回值的 `waitFor(location.href, 5_000)`，而 `waitForPageTarget` 按首个 `type:page` 取目标，Edge 首张页未必是 CLI URL 那张，boot 于是注入进 `location.search` 为空的文档并照常挂载（守卫逻辑本身未改，`boot.js` 与 HEAD 逐字节一致）。
- 修复：新增 `waitForUrlTarget()` 按 URL 命中优先（首张页仅作兜底）；§3 两条断言改为「先证文档已提交（href + 夹具 DOM）、再断挂载」，门禁不过输出 `not evaluated — document never committed`，不再级联假红（`a0c47b4`）。该本地副本已在同日技术债 #11 收口中移除，统一改走 `waitForPageTarget({ urlIncludes })`。
- **验证**：`Ran:` 本机全量 `check.mjs` 44/44 · Break check（临时摘掉 `00-header.js` 窗口守卫 → 门禁仍绿、refuses-to-mount 精准红且详情与 CI 日志逐字相同）· `a0c47b4` 推送后 `linux-fast` / `windows-fast` / `macos-guard` 全绿（run `48184709061`）。**`Not run:`** 真 Windows/Edge 本地复跑（本机无 Edge，以 CI 为证）。同类未修面已于同日技术债 #11 清账，见上一条与 [HANDOFF.md](HANDOFF.md)。

### 修复 — TPS 详情卡窄窗溢出与打开态语言重绘（2026-12-09，PR #4 主干整改）
- 360–440px 下四列 `repeat(4,1fr)` 等价 `minmax(auto,1fr)`，芯片 min-content 地板让轨道永不收缩，统计区与筛选行越过面板内右边界（离线 15.9 / 53.0 / 67.8px，活体最坏 **49.4px**）。修复：复用既有 `@media (max-width:440px)` 把 `.zp-tpd-chips` / `.zp-tpd-stat4` 降到 `repeat(2,minmax(0,1fr))`——窄窗归零，宽窗轨道与列数一字不动（布局轴选定 B，`auto-fit` 留作后续备选）。
- 顺带收口同轮活体发现的偏好缺口：仪表盘开着改语言不重绘（`setUiLang` 未列举 open 态浮层，只有数据推送路径会重绘）。新增 `tpsDashRefreshIfOpen()` 并在 `setUiLang()` 末尾调用；`08j-compact-submit.js` 与 `ctxData` 为空时整族被跳过这两处记为已知债，未混入本批。
- 门禁：`session-catalog-test.mjs` 加阶段 7 的 24 态布局矩阵（2 内容 × 2 语言 × 2 主题 × 1710/360 + 440/441/660/661 断点带，几何 + 墨迹 + 轨道三重判据、主题/语言/对抗内容三条跨态自证）与「只调偏好不推数据」的语言重绘断言。
- **验证**：`Ran:` `build.mjs` + `--check`（boot 909,126 B `462fb00c508f6fab`）· `check.mjs --fast` 11/11 · 全量 44/44 · `session-catalog` **478 passed / 0 failed / 0 not evaluated / 0 exceptions** · Red check（旧 CSS 精准红 16 窄窗态；摘掉语言钩子精准红 1 条且串面值互等）· 活体 baseline `5371fcf8` / candidate `7bd95017` 各 16 态台账（32 张 `captureBeyondViewport:false` 位图、逐行 hash 归属、as-found 还原 `ok`）· 活体语言重绘直证（不推数据，zh↔en 标签与 tooltip 双向互异、回翻复原）。**`Not run:`** Windows/Linux 实机眼验；真窗手动拖窄眼验；位图逐张人眼复核。**推送后 CI**：`7b78a9e` 的 `linux-fast` / `windows-fast` / `macos-guard` 三任务全绿（run `48158701911`，2026-12-09）。

### 修复 — mock CDP 升级套接字 RST 打崩套件（2026-12-08，发版后补）
- `v0.22.0` 发版门禁首轮在 `windows-fast` 唯一红：`session-follow` 全部断言通过后，teardown 期间未处理的 `read ECONNRESET` 让进程以 1 退出（release 门禁据此拒绝建 Draft）。根因是 `session-follow` 与 `window-filter` 的裸 `upgrade` socket 没有 `'error'` 监听，daemon 被 `SIGKILL` 后的对端 RST 成为未处理事件。
- 修复：两处同族一并补 `socket.on('error', () => {})`。最小复现 Red check（`resetAndDestroy` 制造 RST）无监听退出码 1、有监听 0，堆栈与 CI 日志同形。重跑 `windows-fast` **37/37**，release 门禁通过并生成 Draft。
- **验证**：`Ran:` `session-follow` 12.43s · `window-filter` 8.76s · `check.mjs --fast` 10/10 · CI `windows-fast` 重跑 37/37。**`Not run:`** Windows 本地复跑（本机 macOS，以 CI 重跑为证）。

## [0.23.0] - 2026-12-08

### 新增 — 安装体验：产物分发、托管安装、doctor 与 update --check（三平台同深度）
- **精选 Release 产物**：`zcode-prism-{macos,linux,windows}.{tar.gz|zip}` + `SHA256SUMS`，稳定资产名可走 `releases/latest/download/` 别名；真源为 [app/release-manifest.txt](app/release-manifest.txt)（common + docs + 平台脚本），由 [app/tools/package-user.mjs](app/tools/package-user.mjs) 扁平化打包（`app/` 前缀剥离，脚本仍按自身目录解析 `APP_DIR`）。校验和只防下载损坏、不防篡改，文档按此口径披露。
- **托管安装与原子替换**：三平台安装器识别产物树（有 `INSTALL.md`）后拷贝到稳定目录（macOS `~/Library/Application Support/zcode-prism/runtime` · Linux `${XDG_DATA_HOME:-~/.local/share}/zcode-prism/runtime` · Windows `%LOCALAPPDATA%\zcode-prism\runtime`），staging→换目录；**保留运行时 `config.json`、丢弃提取侧 `config.json`**、写入 `.zprism-managed` 标记。开发仓仍原地运行（`ZPRISM_INSTALL_MODE=auto|managed|inplace`、`ZPRISM_RUNTIME_DIR` 可覆写）。卸载默认只删托管代码并保留 `config.json`（`--purge` 全删），Windows 从托管副本自卸载时经 `%TEMP%` 重入规避文件锁。macOS 安装器补齐 Node≥24 与 `payload/boot.js` 预检；`install.sh` 支持 `ZPRISM_LAUNCH_PLIST`（与卸载器对称）。
- **`doctor`（只读、零外联）**：[app/doctor.mjs](app/doctor.mjs) 检查 Node、运行时闭包、config 解析、临时路径启发、宿主应用、监督注册、daemon pid、回环 CDP 端口与载荷指纹；**OK/WARN/FAIL = exit 0/1/2**，`paused` 与「ZCode 未运行」为 INFO，支持 `--json`；三平台控制 CLI 均为薄转发。
- **`update --check`（唯一显式外联）**：三平台控制 CLI 只读 GET `https://api.github.com/repos/Acfufu/zcode-prism/releases/latest`，退出码 0=已最新/未知 · 3=有新版 · 2=失败；无本地数据或标识。出网面已同步 [SECURITY.md](SECURITY.md) 与 README 隐私表。
- **Agent 安装合同**：[AGENT-INSTALL.md](AGENT-INSTALL.md)（产物优先、SHA256SUMS 校验、`doctor --json` 验收、**禁止代替用户执行任何 `resume`**、禁止改宿主/强杀、Ran/Not run 汇报）+ [INSTALL.md](INSTALL.md)（随产物分发）。
- **发版流水线**：`.github/workflows/release.yml` 在打 tag 时先校验 `tag == v PRISM_VERSION`，再打包并把 3 个归档 + `SHA256SUMS` 挂到 Draft Release；挂载前对 `listReleases` 的最终一致性延迟做最长 60s 重试（首轮实证 createRelease 后 17ms 即查询，Draft 尚不可见 → 挂载步骤失败）。
- **门禁**：新增离线套件 `docs-contract`（文档合同）、`user-artifact`（清单=daemon+doctor 的静态/动态 import 闭包、禁入路径、真打包 + 哈希复算、macOS/Linux 真装/重装/卸载/purge 行为）、`doctor`（判定与退出码、CLI 转发与唯一外联 URL）；本机套件总数 39（36 跨平台 + 2 macOS + 1 local-macos）。Break check：清单注入 `config.json` 与把 `paused` 判为 fail 均精准变红。
- **验证**：`Ran:` 本机全量 `check.mjs` **44/44**（246.67s）· `--fast` 11/11 · `--ci-linux` **40/40**（164.85s）· `--ci-macos` **5/5**（75.30s）· 单跑 `payload-build` 16/16 · `static-ratchet` · `user-artifact` 34/34 · `doctor` 10/10 · `docs-contract` · `app/payload/build.mjs` 重建（boot `#978fc9a6b5cdd565`，18,856 行）。
  - **真机 Windows 11 arm64（Parallels VM，`ZPRISM_SKIP_TASK` 隔离不注册计划任务、不碰宿主）**：`--ci-windows` 套件逐条跑，**11 套绿**（`payload-build` / `static-ratchet` / `docs-contract` / `user-artifact` / `doctor` / `data-plane` / `config-bridge` / `linux-runtime` / `windows-runtime` / `omni-gateway` / `thought-gateway`）——含 macOS 门禁抓不到的 4 处真缺陷（见 `LESSONS #22`）、真实 `[Parser]::ParseFile` 解析门禁与安装→重装→卸载→`--purge` 行为断言；真实 CLI 退出码 `prismctl-win.ps1 doctor` = 1（3 WARN）· `doctor --json` 可解析 · `update --check` 报「v0.23.0 新于线上 v0.22.0」= 3。
  - **活体 14 套 `uitest-v*` 单轮顺序跑**（macOS，真实登录态）：13 套绿 **237 断言 / 0 红 / 25 条 `SKIP … (declared)`**（v02 19 · v03 27 · v04 13 · v043 23 · v044 6 · v05 27 · v06 25 · v07 15 · v08 13 · v10 14 · v15 9 · v21 20 · v22 26）。本轮共修 5 处套件自身缺陷（浅/深色轴 `zp-gone` 第三态、v07 空态填充公式、v22 `waitFor` 返回布尔导致夹具内容丢失、v22 数据 clone 晚于测试租约、14 套一律未给沙盒载荷盖哈希戳）并新增两项活体硬件：`boot-stamp.mjs` 双通道盖戳（`readStampedBoot` / `readStampedSandbox`）+ `payload-build-test` 机械门禁，以及 `app/tools/AGENTS.md` 的「结构性前置条件 → 声明式跳过」与「数据轮询必须早于 `__zprismTestLease`」两条款。
  - **`uitest-v09` OOPIF 主题链直证（同日，维护者授权代点界面后补跑）**：非破坏性取得真实 `zcode-sandbox://plugin-*` 面板——侧栏 `plugin-store-sidebar-open`（插件市场）→ 已装插件卡片 `[data-testid="plugin-store-open-ui"]`「打开」，全程零发消息、零换模型。**PDF 与 Presentations 两个面板分别复跑 `13/13 绿 + 1 条声明式跳过`**（PDF 复跑时 `/json/list` 同时挂 4 个 retained/live OOPIF target，套件按 `/instance/<sbId>/` 选中正在绘制的 `sb-e82f113f…`，绘制实例选择因此也被反证），另在「关 TAB 后 retained `0×0` 面板」上跑通跳过分支（`12/12 绿 + 3 条跳过`）。核心读数：daemon 自行注入的 `sandbox.js` 代际 `#c197c3838b717049` 与磁盘 sha256 前缀逐位一致（证明走的是生产注入路径，非套件自注）；forest / ember / stock 三态把 guest 的 `--color-background-primary` 推到 `#101713 / #191411 / #161616` 且各自等于宿主 `sandboxTheme()` 下发值；`unmount()` 零残留（API `undefined`、样式节点 0、属性 `null`）；重注后回到 as-found 签名 `prism|d|1k94n39`；teardown 读回 `CLEAN`（预设 `{"dark":"prism","light":"prism"}` 逐字回原）。**唯一声明式跳过 = guest 像素直证**：CDP 拿不到（OOPIF target 拒 `Page.captureScreenshot`；host clip 盖住 webview 矩形实测 2576×3784 帧在 199,088 个采样点里**只有 1 种颜色**，且 guest 已报 `ember` 时 clip 仍是上一态字节），故 guest 的落地真改由 `getComputedStyle` 三态分离承担，`/tmp/zprism-it/logs/v09-panel-*.png` 降为信息性产物、`v09-live-*.png` 供眼验（HOST_FACTS 事实 37）。
  - **该轮挖出并修掉的 4 处套件缺陷 + 1 条 daemon 事实**：① 恢复类断言拿「恢复动作之后再读一次快照」当基线（`restored.sig === restSnap.sig`）构造上自洽、宿主预设根本没还原也恒绿 → 改为与 **as-found** 比对并新增 teardown 读回（`evalJson` 的错误是 resolve 不是 throw，静默跳过恢复正是曾经把用户面板留在 `none` 的原因）；② 同时存在 retained target 时 `sandboxes[0]` 可能是 `0×0` 的隐藏面板 → 按 `/instance/<sbId>/` 选**正在绘制**的那个；③ 把纯色 clip 当 guest 位图记账 → 撤下断言并显式声明；④ 前置条件不可满足时（`getScopes()` 读不到）从「照样改用户预设」改为**拒绝改动并声明跳过**；⑤ 实测 `__zprismTestLease` 只挡 `pollSandboxTheme` 的读，挡不住 `syncSandboxesNow → attachToSandboxes(…, lastThemeSnapshot)` 的写（300ms 内把 guest 推回旧 sig，HOST_FACTS 事实 38）→ 套件改为每次采集前重新 `apply` 并同页读回状态做归属；生产语义无害（非测试态缓存即当前主题），已按技术债记录未动 daemon 热路径。纪律同步升格进 [app/tools/AGENTS.md](app/tools/AGENTS.md) §2.7②③⑧ 与 [LESSONS.md](LESSONS.md) #19（`Seen 2× / 2d`）。本轮变异自证全程使用 `/tmp` 副本（不改工作树），`#8` 的四种形态一次未复现；该条目正文早已标注「已升格为 §1.5 变异自证三查」且 `retro-digest` 判 `Seen 3× / 3d` 触发慢性线，按 L2 口径从错题本移出（规则本体留在 [app/tools/AGENTS.md](app/tools/AGENTS.md) §1.5），`LESSONS.md` 现为 21 条活跃 / 91 行。
  - **Red / Break check**：`payload-build-test` 盖章门禁（摘掉 `uitest-v09` 的 `boot-stamp` import → 精准点名变红）· `uitest-v22` 泳道夹具（改不可能谓词 → 精准红）· `windows-runtime-test` 新守卫（PowerShell 源串改 `cmd /c "taskkill /F"` → 精准红）· `user-artifact` §6 行为断言（桩退出码强制 8 → 红后复绿）· `install-win.ps1` 托管哨兵（哨兵改写错一字 → 红后复绿）· `docs-contract`（`--purge` 披露删一行 → 红后复绿）· `doctor-test` 转发形状（`@docArgs`→`@otherArgs` → 红后复绿）；变异全程 `grep` 哨兵确认落地，还原后 `sha256` 逐字节校验并复链 `boot.js`。
- **`Not run:`** ① `.github/workflows/release.yml` 的真 tag 执行（按约定留待维护者）；② 真机 VM 的 25 套浏览器夹具套件——`prlctl exec` 以 `NT AUTHORITY\SYSTEM`（session 0）执行时 Edge 无论 `--headless=new`/`old`、加不加 `--no-sandbox` / `--no-zygote` / `--enable-logging=stderr` 均秒退且零 stderr（Edge 确实存在，`findChrome()` 解析正常），该面由 GitHub `windows-fast` runner 承担；③ 浅色 × 360px × EN/中文的眼验——`uitest-v10` 已产出互异位图（`/tmp/zprism-it/logs/hud-dark.png` / `hud-light.png`），人眼确认留给维护者；④ `uitest-v09` 的 **guest 像素**直证——CDP 通道不可达（事实 37），已改为 guest 计算样式三态分离并声明式跳过，如需位图只能真机眼验。

### 修复 — 发布前对抗性审核（2026-12-08，打 tag 前）
- **产物文档指向死路径**：归档是扁平树（`zcode-prism-<platform>/`，`app/` 前缀已剥离），但 README / [INSTALL.md](INSTALL.md) / [AGENT-INSTALL.md](AGENT-INSTALL.md) 仍写 `./app/install.sh`、`./app/prismctl`；实测解压后全部 ENOENT，按文档走 `resume` 会在提取目录找不到 `config.json`。四处文档改为产物相对路径；`docs-contract` §6b 新增哨兵（禁止 `app/` 前缀、要求 `zcode-prism-<platform>`、断言 README 两种方式节内的 `cd`/`install`/`doctor` 形状）。
- **解压侧控制 CLI 看不到托管运行时**：安装器把代码复制到托管目录，但 `prismctl` / `prismctl-linux` / `prismctl-win.ps1` 仍按自身目录解析 `config.json`，`config`/`resume` 读的是提取侧不存在的配置。三平台控制 CLI 增加托管委派（仅当同目录有 `INSTALL.md`、`ZPRISM_RUNTIME_DIR` 存在且含 `.zprism-managed` 标记；开发仓不受影响）；卸载器的残留配置提示同步指向托管路径。`user-artifact` 新增「解压侧 CLI 驱动托管 config」与「doctor 检查托管 runtime 树」断言（macOS/Linux 本机执行，Windows 分支仅在 win32 执行）。
- **launcher 包版本写死 `0.21.0`**：`prismctl launcher install` 的 `Info.plist` 与标记不随 `PRISM_VERSION` 走。改为从 `payload/boot.js` 解析；`launcher` 新增派生版本断言。
- **`doctor-test` 端口硬编码与环境泄漏**：断言用硬编码 `9222`（本机恰好有服务监听即假绿），且 `cdp` 只断言 level、不锁定被制造的端口——真实 `DevToolsActivePort` 存在时套件会为错误原因变绿。改用 bind(:0) 后立即关闭的临时端口，并把端口号钉进消息断言。另查清 `ZPRISM_SESSION_DIR` 早已由 [app/platform.mjs](app/platform.mjs) 支持，`doctor.mjs` 无需改动。
- **Windows 归档链收口（windows-fast 连续四轮红后取真因）**：GitHub runner 无 Info-ZIP，packager 的 PowerShell 回退连环踩坑——`ZipFile.CreateFromDirectory` 产出反斜杠条目（`zcode-prism-windows\install-win.ps1`，违反 ZIP 规范，Expand-Archive 把整串当字面文件名解出平铺文件）；runner 镜像的 `Expand-Archive` cmdlet 又对 `ExtractToDirectory` 调三参 .NET Core 重载（`-Force` 与否都抛），且在 Windows PowerShell 5.1 下是**非终止错误**（exit 0、零解压），连红三轮都被静默吞掉。最终：Windows 无 zip 时改用 bsdtar `tar -a -cf`（libarchive 按扩展名写规范 zip、保留顶层目录）；夹具改 `realpathSync.native` 长路径、前置 `$ErrorActionPreference='Stop'`、直接调用两参 `ZipFile.ExtractToDirectory`，顶层断言失败时输出解压树并干净返回。用户文档推荐的 `Expand-Archive` 不变（标准 Windows PowerShell 可用，Win11 VM 已证）。
- **验证**：`Ran:` `docs-contract` 38/38 · `launcher` 17/17 · `doctor` 10/10 · `user-artifact` 38/38（macOS/Linux 分支）· `build.mjs --check` 新鲜（`#978fc9a6b5cdd565`，18,856 行）· 本机全量 `check.mjs` **44/44**（242.88s）· `--ci-macos` **5/5**（75.34s）· `retro-digest`（慢性 0 / 急性 0 / `/ 2d` 观察 4）· **`--ci-windows`（GitHub windows-fast 真 runner）40/40**（237.26s，含 Windows 分支 `user-artifact` 31/31：打包 → 解包 → 安装 → 重装 → 卸载 → `--purge` → 解压侧 CLI 托管委派 → doctor 检查托管树）。**Red check ×4**（逐字节还原并 `cmp` 校验）：托管委派标记改字 → `user-artifact` 精准 4 红；launcher 标记版本回写 `0.21.0` → 精准 1 红；INSTALL.md 写回 `./app/install.sh` → `docs-contract` 精准 1 红；摘掉 `doctor` 夹具的 `ZPRISM_SESSION_DIR` → 精准 2 红（doctor 打到本机真实 ZCode，正是此前假绿的形态）。**`Not run:`** 活体 `uitest-v*`（`app/payload/**`、`app/daemon.mjs` 零改动）· `release.yml` 真 tag 执行（打 tag 后由 CI 承担）。

## [0.22.0] - 2026-12-08

### 测试 — 活体套件验收与离线导航竞态基座加固（2026-12-08）
- **六套活体回归按范本收口**：`uitest-v02`（设置页快照/还原、离页阻断、HUD 位置快照）· `v03` · `v043`（§8/§9 自适应：真回合 vs 显式 `SKIP` 并披露 `outlineSkipped`）· `v07` · `v15`（`busyProbeJs` 证据守卫、载荷镜像 `compRect`、设置快照）· `v21`（独立夹具 `zp-v21-stop-fixture` 与三层幂等清扫）；全部遵守测试租约 + `localStorage` 无损还原。
- **离线基座修掉一个真实竞态（`window-filter`）**：`--ci-linux` 36/37，§4 六条断言级联假红而后续「破坏性挂载」断言反而通过——根因是新开目标先在 `about:blank` 应答，`boot.js` 注入被随后提交的真实导航冲毁，`modulesDigest` 等待超时被静默吞掉。新增 `waitForDocument()` 门控（文档 + 夹具 DOM 就绪后才注入）并把等待本身断言出来；§3 一并替换旧 `sleep(500)`（同类横扫）。**Red check**：选择器改为不存在的 `#no-such-node-red-check` 后恰一条断言变红（43/1），还原后 44/44 ×3；`--ci-linux` **37/37**、`--ci-windows` **37/37**、`--ci-macos` **5/5**。
- **治理升格（L2）**：`LESSONS #4` 跨第 3 个不同日期命中，按慢性线升格进 [app/tools/AGENTS.md](app/tools/AGENTS.md) §1 规则 2，并补「把该等待本身断言出来」子句后移出错题本（当前 22 条活跃、慢性 0 · 急性 0）。
- **浅色模式眼验**：经宿主自身通道 `Emulation.setEmulatedMedia(prefers-color-scheme: light)` 制造（非手写 token），宿主 `--color-background` `#161616`→`#f8f8f8`、载荷 `--color-brand` `#2dd4bf`→`#0d9488`、位图互异，清除模拟后逐项回到基线；已知假阴性 `data-zprism-theme` 两态恒为 `"prism"` 复核通过。截图仅供眼验、未入库。
- **验证**：`Ran:` `build.mjs --check` · `check.mjs --fast` 10/10 · `--ci-linux` 37/37 · `--ci-windows` 37/37 · `--ci-macos` 5/5 · `window-filter` 44/44 ×3 + Red check · 六套活体回归（真实登录态）· 浅色眼验。**`Not run:`** `uitest-v09` OOPIF 主题链活体直证（合成 `zcode-sandbox://` iframe 不产生目标，需真实 Gen-UI / MCP App 面板；离线 `sandbox-test` 29/29 覆盖机制）· `uitest-v043` §8/§9 真回合分支（当前会话 0 回合）· 宿主自动化页 testid 取数（需导航维护者界面）· `omni-viewer-test`（本轮改动面外）。

### 治理 — 防遗忘与容量收口（2026-12-08 拍板，零 payload / 零宿主代码改动）
- **跨 Agent 上下文与复盘触发**：[AGENTS.md](AGENTS.md) 顶部将 `LESSONS.md` / `docs/DECISIONS.md` 读取升级为「改代码/验收前必须 `read_file`」硬动作并新增 7 条按域触发速查索引；收尾纪律明确连续 `fix` 返工或批量改 `app/` 后主动跑 `node app/tools/retro-digest.mjs`。[CLAUDE.md](CLAUDE.md) 维持 `@AGENTS.md` + `@LESSONS.md` 不增绑 `DECISIONS.md`；本地继续不加拦截性 commit hook。
- **行预算预警与 `#22` 收口**：[app/tools/static-ratchet-test.mjs](app/tools/static-ratchet-test.mjs) §7 新增 `LESSONS.md ≥ 135 / 150` 行非阻塞预警 `HINT`（提醒余量与运行 `retro-digest`）；`#22` 剩余三条现场经验（`captureBeyondViewport` 旧位图 / 忠实性 no-op 门禁 / 无头几何自报口径）合并升格进 [app/tools/AGENTS.md](app/tools/AGENTS.md) §2.7 并移出 `LESSONS.md`（清掉常驻急性提示）；其余条目在不改历史编号与 rules/正例的前提下压缩至 **95 / 150 行**（22 条活跃条目，慢性 0 · 急性 0 · `/ 2d` 观察 5）。
- **L3 门禁升格（#20）**：`static-ratchet-test.mjs` 新增 §10 披露守卫——解析 `boot.js` + `sandbox.js` 全部 `localStorage` 键（共 32 个），锁死在「3 个需显式披露的正文/令牌键（`SECURITY.md` / `README.md` / `README.en.md` 均须点名）+ 已审 3 个 IPC 键 + 26 个偏好键」并附注释过滤自测。
- **验证**：`Ran:` `node app/tools/check.mjs --suite static-ratchet`（136/136）· `node app/tools/check.mjs --fast`（10/10）· `node app/tools/retro-digest.mjs` · 三组 Break check（`LESSONS.md` 扩至 135 行打印预警 `HINT` 且仍 pass / `boot.js` 注入未登记 LS 键精准 FAIL / `SECURITY.md` 移去 `__zprism-omni-meta` 精准 FAIL，全部 `sha256` 逐字节还原）。**`Not run:`** 全量离线 `check.mjs`、`--ci-*` 平台任务与活体 `uitest-v*`（`app/payload/src/**`、`app/daemon.mjs` 与宿主驱动代码零改动）。

### 变更 — LESSONS `Seen` 双轴计数口径（2026-12-07 拍板 C，零 payload / 零宿主代码改动）
- **口径本体**：`Seen N× / Dd (YYYY-MM-DD, ...)` —— **N = 累计命中次数**、**D = 括号内不同日期数**（同日多次命中只加 N、不加 D）。此前一个数字兼任两件事：L1/L2 文本说「不同日期」，`static-ratchet-test.mjs:889` 与 `retro-digest.mjs:190` 却按 `count >= 3 || dates.length >= 3` 判定，而 :887 的合法性校验只要求 `count>=1 && dates>=1`，**从不校验 N 与自己的日期列表一致**；`retro-digest.mjs:180` 甚至留着一条全仓零引用的死代码 `effectiveCount = max(count, dates.length)`——矛盾被绕开过，但没被决定过。
- **L2 拆两条独立线**：**慢性线** `D ≥ 3` 强制升格；**急性线** `N ≥ 3` 且 `D < 3`（一天内多条独立证据坐实）只出提醒、由维护者判。#22 正是急性线的实例，`Seen 4× / 1d` 现在把「四次命中、只跨一天」写在脸上，不再需要正文里的免责说明来圆场。
- **数据归一**：22 条活跃条目全部补 D 轴（142 行不变），#20 与 #22 从「2×/3× 却只有 1 个日期」变为自洽的 `2× / 1d`、`3× / 1d`；#18 正文里「同日再命中（不计 Seen 日期）」改为「计 N 不新增 D」，与新口径同向。
- **机械侧**：`static-ratchet-test.mjs` §7 重写——新增 `validSeenEntry`（`1 ≤ D ≤ N` 且 `D === 去重日期数`）与 `classifySeen`（chronic/acute/watch/idle），并把旧单轴格式**故意做成不可解析**：漏改的行不会静默少算，而是触发「每个活跃条目必须有可解析双轴行」硬门（标题数 ≠ 条目数即红）。§7a 自测夹具扩到 5 个样本，含一条旧格式样本断言它确实解析不出（证明门禁有牙齿）。HINT 拆成 CHRONIC / ACUTE 两条非阻塞提示。
- **复盘侧**：`retro-digest.mjs` 同步双轴解析，队列从一栏变三栏（慢性 PROMOTE / 急性候选 / `/ 2d` 观察名单），新增「缺双轴行」与「MALFORMED `N× / Dd`」两类显式告警，删除 `effectiveCount` 死代码，并把 watchlist 的判定从 `count === 2` 改为 `days === 2`（旧版把 #20 列为「再跨一天即升格」，而它的两次命中都在同一天——按工具的 `||` 下一次同日命中就会直接触发，那个「一天」永远不会来）。
- **文档接线**：[AGENTS.md](AGENTS.md) 三处（红线导航、复盘命令注释、发版同步清单第 5 步）、[app/tools/AGENTS.md](app/tools/AGENTS.md) 的 `retro-digest` 条目、[HANDOFF.md](HANDOFF.md) 文档索引同步双轴措辞；[docs/DECISIONS.md](docs/DECISIONS.md) 工程治理节追加本条拍板与 A/B/D 三个否决理由。**顺带修掉一处无人看守的文档漂移**：HANDOFF 写「33 条宿主实测事实」，`docs/HOST_FACTS.md` 实测已 34 条（上一轮新增事实 34 时漏同步）。
- **验证**：`Ran:` `static-ratchet` 单跑全绿（含 4 条新自测）· `check.mjs --fast` 终态 **10/10**（其间一轮 9/10 是另一手半写 `app/payload/src/**` 时 `js-syntax` 抓到的瞬时态，复跑即绿）· 落笔后全量 `check.mjs` **41/41（252.85s）** · 中途一轮 **38/41** 经查与本切片**无因果**：同一棵树正被并行改动（`06-hud.js` / `19c-settings-schema.js` / `boot.js` 于 18:29–18:38 被另一手编辑，设置控件行 27→28），三条红均为该切片自己的常量，其修完后 serially 复跑 `fonts` 23/23、`perf-diag` 129/129、`thought-diagnostics` 75/75 全绿 · **Break/Red check 三连**（临时回改 LESSONS 行后立即复原、`sha256` 逐字节校验还原）：①旧单轴格式 → 「每条目必须有可解析双轴行」精准打红；②`2× / 3d` 与日期列表不符 → 自洽校验打红；③`1× / 2d`（D>N）→ 自洽校验打红；三例下 `retro-digest` 均打出 MALFORMED 告警。首轮自测断言本身写错过（`.every(got === true)` 把期望为 false 的负样本也算成通过），被自己的门禁当场打红后改为逐条比对期望值。**`Not run:`** payload 构建与任何活体套件（`app/payload/**`、`app/daemon.mjs`、宿主代码零改动）、`--ci-linux` / `--ci-windows` 平台任务、`retro-digest` 对旧格式行的 MALFORMED 覆盖（旧行只从队列静默消失，硬门在 ratchet 侧）。

### 变更 — 模块能力体检卡两处文案口径（2026-12-07 拍板 B + C）
- **原因列空态（B 案）**：`mdReasonTxt()` 在无已记录原因时返回空串，删除 `mdiReasonNone` 中英文两条词条。真机 23 行里 20 行原本是同一句「未记录原因」，现在留空——异常行因此一眼可辨（`mdOrder` 已把 failed/degraded 排到最前，且只有这两种态的行会印句子）。顺带修掉拼接缺陷：`park` 标记原先无条件前置 ` · `，在空原因行上会留下悬空分隔符，现按「有前文才加分隔符」组装。
- **卡底重复提示（C 案）**：`mdBodyHtml()` 的 `.zp-sc-diag-errtxt` 只在存在 `failed`/`degraded` 时可见（正常态 `hidden`），节点保留在 DOM 里由 `mdSync()` 每 tick 维护文案与 `hidden`——删节点会让「异常在已展开的表下出现」这条路径无法显形，也不加一次 `innerHTML` 重建。新增 `data-mdiag="hint"` 钩子用于在卡内精确定位（同类名节点被 19b 主题卡的 `data-diag="lastError"` 与 19f 性能卡的 `data-pdiag="leg"` 复用）。
- **同类横扫**：检查了共用 `.zp-sc-diag-errtxt` 的两个兄弟节点，它们各自只出现一次、语义不同，**不属于重复**，保持原样并补断言「不得被隐藏」。
- **验证**：`settings-center` 新增/改写 6 条真 DOM 断言（空态 23 列全空且无悬空分隔符、正常态底部行 `hidden` 且与顶部同句、异常在已展开折叠下于 tick 内显形且复用同一节点、只有 failed 行印句子、新代际重建后重新静音、路径形原因落为空列而非词条）。**Red check**：把 `19g` 退回旧代码后这 6 条全部精准打红（旧代码报 `quiet:0 / spoken:23×"no reason recorded"`、`footExists:false`）；恢复后 `settings-center` 79/79、`check.mjs --fast` 10/10、全量 `check.mjs` **41/41**（244s）全绿。预览对照页与 28 项无头门禁见 `poc/module-diag-copy-preview/`（未跟踪）。
- **活体直证（同日维护者打开设置页后）**：`/tmp/zp-mdiag-live-final.mjs` **9/9**（真机 `__zprism.hash == 4d8b0c922e03b085`、`gen 52`）。深色态：23 行 `.zp-sc-diag-dst` **23 格全空**、悬空分隔符 0、`faults:0` 下 `[data-mdiag="hint"]` 存在且 `hidden === true`、`textContent` 等于顶行状态句。浅色态经 CDP `Emulation.setEmulatedMedia({name:'prefers-color-scheme',value:'light'})` 真翻（159ms 内宿主摘 `dark`、`--color-brand`→`#0d9488`、卡片 `rgb(255,255,255)`、原因格墨色 `oklch(0.205 0 0)`），两条口径在浅色下同样成立且深浅两张位图 sha 互异；清除模拟后 `#zprism-theme-style` 规则文本逐字节、宿主两个类、`getComputedStyle` 三项均回到基线，折叠态与截图还原一致。截图 `poc/module-diag-copy-preview/shots/live-{dark,light,dark-restored}-card.png`（未跟踪）。C 的「有故障才显形」分支未真机直证：`faults` 只由挂载代际决定，现场 0 故障且无安全制造手段，由离线断言 + Red check 覆盖。
- **Not run**：`--ci-linux` / `--ci-windows` 平台任务；活体 `uitest-*` 全量回归；真实浅色账号下的原生浅色作用域（本轮浅色由媒体查询模拟制造，宿主 token 为真、非手工 map，但技术债 #4 的「浅色账号眼验」口径仍待真实账号）；体检卡 C 分支的真机故障态（见上一条）。

### 文档 — LESSONS #22 升格（2026-12-07 拍板 C + A，纯文档零代码）
- **事实半进 HOST_FACTS**：新增 [docs/HOST_FACTS.md](docs/HOST_FACTS.md) 事实 34——CDP `Emulation.setEmulatedMedia(prefers-color-scheme)` **能**真翻浅色且载荷传递性跟随（实测 **159ms**：宿主摘 `dark`、`--color-background` `#161616`→`#f8f8f8`、载荷 `--color-brand` `#2dd4bf`→`#0d9488`、体检卡 `rgb(43,43,43)`→`rgb(255,255,255)`）；记下两个假阴性陷阱（`data-zprism-theme` 深浅两态恒为 `"prism"`，只查属性必误判「无人消费」；只翻宿主类不重渲染＝杂交态）与还原口径（`features:[]`，本 Chromium 无 `clearEmulatedMedia`），并指回既有实现 [`app/tools/probe.mjs`](app/tools/probe.mjs) `--emulate-light`。
- **纪律半进 AGENTS.md**：[AGENTS.md](AGENTS.md) 「反假绿验证与同类横扫」下新增**制造态三件套**（来源真 / 落地真 / 未落地即输出 `not evaluated — state never manufactured`），作为 `Seen 3×` 的常驻升格条款。
- **否决 L3 机械门禁（B）并入库**：[docs/DECISIONS.md](docs/DECISIONS.md) 新增「工程治理（验证与升格）」节，锁定否决理由——`static-ratchet-test.mjs` 自陈零浏览器依赖只能查源码形状，治不了「检查了错的东西」；现网 8 个模拟调用命中文件里 `motion-axis-test.mjs` 用的是 `prefers-reduced-motion` CI 确定性钉而非视觉态，门禁会授权后人塞 vacuous `getComputedStyle` 交差。**未经明确指令不得反转**。
- **LESSONS 瘦身**：#22 的 ① 改为结论 + HOST_FACTS 指针，离线复刻版并入同一入口为 ④，文件 **143 → 142 行**（预算 150）；`Seen` 行补上真实口径说明——四次复发同日（12-07 的 V1 活体眼验 / 离线复刻预览 / 本日活体收口 / uitest-v22 墨迹不变式红检），按 L2「跨 3 个**不同**日期」严格定义**尚未自动触发**，本次由维护者据当日实证直接拍板。
- **验证**：`Ran:` 全量 `check.mjs` **41/41**（244.41s；该轮起跑早于 CHANGELOG / HANDOFF / `app/tools/AGENTS.md` 三处最后落笔，此三处仅被 `static-ratchet` 文档门禁读取）· 三处落笔后复跑 `check.mjs --fast` **10/10**（含 `static-ratchet` 的 LESSONS 142/150 行预算、`Seen N×` 解析、AGENTS/DECISIONS/HOST_FACTS 文档接线）· `static-ratchet` 单跑全绿 · 相对链接逐文件校验（新增链接 0 断链）· HOST_FACTS 事实编号连续性（33→34 无冲突）· `probe.mjs --emulate-light` 存在性核对。**`Not run:`** payload 构建与活体套件（`app/` 代码零改动，无需重跑）、`--ci-*` 平台任务。

### 新增 — Linux Beta 运行时与开发/CI 工具链
- **平台胶水层**：新增 [`app/platform.mjs`](app/platform.mjs)，集中默认路径（App / 会话 / 状态）、Electron 主进程识别（Linux 排除 `--type=` helper）、实例归属（macOS `lsof -F n` / Linux `/proc/<pid>/fd`，统一边界安全匹配）、直启参数与桌面通知命令；`daemon.mjs` 解耦 launchd 并新增 Linux 分支（`/opt/ZCode/zcode` 直启、pid 文件、`notify-send`、zenity/kdialog 确认）。
- **Linux 生命周期脚本**：新增 [`app/install-linux.sh`](app/install-linux.sh)（systemd **user** unit，`Restart=on-failure` + `KillMode=process`，无 systemd 时写 XDG autostart）、[`app/prismctl-linux`](app/prismctl-linux)（status / pause / resume / suspend / logs / config；`resume` 为终端 opt-in，非交互需 `ZPRISM_ASSUME_YES=1`）、[`app/uninstall-linux.sh`](app/uninstall-linux.sh)（默认保留 `custom.css`，`--purge` 全清）与 [`app/daemon-linux.sh`](app/daemon-linux.sh) 运行器。
- **安全修复（同类横扫）**：macOS `lsof` 实例归属改为 `-F n` 路径解析 + 边界安全匹配，修复兄弟 profile（`ZCode-dev` / `ZCodePrismTest`）子串误判；Linux `/proc` 扫描复用同一套边界规则。
- **工具链**：新增离线套件 `linux-runtime`（82 断言，含 Break check；Linux 实机额外 3 条真实 `/proc` 断言共 85）；`check.mjs` 新增 `--ci-linux`（JS 语法 + 孤儿检测 + 31 套跨平台套件，汇总 34 项）与 Linux 控制脚本 `bash -n` / `sh -n` 门禁；新增 [docs/LINUX.md](docs/LINUX.md) 指南。
- **修复登录竞态（systemd 模式）**：unit 在登录早期启动时 user manager 尚未导入 `DISPLAY` / `WAYLAND_DISPLAY`，旧逻辑会在无图形环境里 spawn ZCode——Electron 4.1.2 直接 `Missing X server or $DISPLAY` 退出（表现为「重启后 prism 没起来」），且会反复 TERM 用户正常实例。现 relaunch 前按「运行中 app 的 `/proc/<pid>/environ`（Electron 会清空，实测 0 字节）→ `systemctl --user show-environment`」恢复会话变量并合并进 spawn env（app 环境优先），两者都无图形会话时**拒绝 TERM**、下一 tick 重试。实测 daemon 在无 `DISPLAY` 环境恢复出 `DISPLAY=:0 / WAYLAND_DISPLAY=wayland-0`，TERM 用户实例后重启并注入成功（CDP 探针 `hud:true`、`visibility:visible`、957×736 真实窗口）。
- **实机验证**：Ubuntu 26.04 arm64 + `ZCode Linux Beta 4.1.2`（deb）完成 attach 注入、TERM+relaunch 注入、systemd 安装/激活/暂停/挂起/卸载、daemon 重启隔离（ZCode pid 不变）、systemd 环境内 relaunch、XDG autostart 全生命周期，以及登录竞态回归（无 DISPLAY 的 daemon 恢复 manager env 后重启注入）；`--ci-linux` 34/34 全绿（115.9s）。

### 新增 — Windows Beta 运行时
- **平台胶水层**：[`app/platform.mjs`](app/platform.mjs) 补齐 win32 分支——默认路径（`%ProgramFiles%\ZCode\ZCode.exe`、`%APPDATA%\ZCode\session`、`%LOCALAPPDATA%\zcode-prism`）、`pathWithinDir` 支持反斜杠与大小写无关比较、主进程判别（`ZCode.exe` + 排除 `--type=` helper）、实例归属（`Win32_Process` 命令行里的 `--user-data-dir=` 优先，其次 `ExecutablePath` 比对 `ZPRISM_APP_PATH`）、`windowsLaunchSpec` / `windowsTaskkillSpec` / `windowsProcessListCommand` / `parseWindowsProcessList`、`WScript.Shell` 气泡通知。
- **daemon Windows 分支**：[`app/daemon.mjs`](app/daemon.mjs) 新增 `detectAppWindows`（`Get-CimInstance Win32_Process` + JSON 解析，单对象/空/非法三种形状均归一）、`pidLstart` 改用 `CreationDate`、`windowsConfirmDialog`（`WScript.Shell.Popup`）、`launchManagedApp` 直启（无 LaunchServices / 无 TCC）与 `windowsHide`。**安全取舍**：relaunch 发 `WM_QUERYENDSESSION + WM_ENDSESSION`（见下方「重开不接管」修复），打不断才回退 `taskkill`（不带 `/F`）；**绝不自动升级为 `/F`**——那会硬杀进程、丢掉进行中的一轮对话。
- **Windows 生命周期脚本**：新增 [`app/install-win.ps1`](app/install-win.ps1)（Task Scheduler 登录任务，`Register-ScheduledTask` 失败回退启动文件夹 `.cmd`；默认 paused）、[`app/prismctl-win.ps1`](app/prismctl-win.ps1)（status / pause / resume / suspend / logs / config / `close [--force]`；`resume` 为终端 opt-in，非交互需 `ZPRISM_ASSUME_YES=1`；`close` 如实报告「关掉了」还是「只是隐藏到托盘了」）与 [`app/uninstall-win.ps1`](app/uninstall-win.ps1)（默认保留 `custom.css`，`-Purge`/`--purge` 全清）。
- **测试基础设施跨平台化**：[`app/tools/find-chrome.mjs`](app/tools/find-chrome.mjs) 补 win32 候选（Program Files 下的 Chrome / Chromium / Edge / Brave，含 arm64 的 `ProgramFiles(x86)` 括号变量）与 `--disable-gpu`；新增 `makeMockZCodeApp`（Windows 上把 node.exe 复制成 `ZCode.exe`，因为 `Win32_Process` 认的是镜像名）与 `writeNodeFixture`（替代 `#!/usr/bin/env node` + chmod 的 POSIX 契约）。`window-filter-test` / `session-follow-test` 改用共享 helper；`omni-gateway-test` 的敌意文件名夹具按平台分流（Windows 禁用 `" < >`）。
- **工具链**：新增离线套件 `windows-runtime`（**195 断言**：路径默认值不回归、反斜杠/大小写边界包含、`--type=` 判别、归属解析、`ConvertTo-Json` 三形状、托盘陷阱源码守卫、三个脚本的不变量、watchdog 自守护协议、PS 5.1 兼容棘轮）；`check.mjs` 新增 `--ci-windows`（与 Linux 同套跨平台套件）与 PowerShell AST 解析门禁（无 PowerShell 时降级为结构性不变量）；`.github/workflows/ci.yml` 新增 `windows-fast` job（`windows-latest` + Edge），`release.yml` 的 `REQUIRED_CHECKS` 同步加入。
- **实机验证（Windows 11 arm64 + ZCode 4.1.2 NSIS）**：`--remote-debugging-port=0` 被尊重、`DevToolsActivePort` 落 `%APPDATA%\ZCode\session`、`/json/version` 返回 `Chrome/152.0.7977.130`；单实例锁生效（带端口的新实例立即退出）；**`taskkill` 不加 `/F` 关不掉**（3/3 次、25s 内仍存活，托盘隐藏）、**CDP `Browser.close` 能干净关闭**、**`WM_QUERYENDSESSION + WM_ENDSESSION` 1 秒干净退出**。这几条直接决定了 daemon 的关闭策略。

### 修复 — Windows 退出 ZCode 再打开后不再被接管（人工 review）
- **现象**：`install → resume` 注入成功；用户从托盘退出 ZCode，再从开始菜单重新打开（不带调试参数），prism **再也不注入**，且窗口会周期性地被藏进托盘。
- **实机复现（Windows 11 arm64 + ZCode 4.1.2）**：`21:33:36 injected` → `21:33:37 user quits` → `21:33:47 reopen (no flag)` → `21:34:40 relaunch: asking pid 21160 to close (WM_CLOSE, no /F)` → `21:35:06 relaunch abort: app did not exit in time` → 此后每 ~100s 重复，注入永不恢复。
- **两层根因**：
  1. **退出动词选错**：Windows 版 ZCode 默认「关窗隐藏到托盘」，`taskkill`（WM_CLOSE）**在这个平台上不可能让它退出**——受控实验 3/3 次、25s 内全部存活。真正可用的是 Windows 在注销/关机时自己发的 `WM_QUERYENDSESSION + WM_ENDSESSION`：Electron 走正常退出路径、会话照常持久化，实测**未带调试端口的实例 1 秒内干净退出**（`windows=6 queried=1 accepted=1`）。daemon 改为发这对消息（`windowsQuitScript` / `parseWindowsQuitResult`），`taskkill` 降为兜底重试，仍**绝不**自动 `/F`。
  2. **失败没有计数**：这条分支走的是「发出了关闭请求但进程没退」，而 `recordRelaunchFail()` 只在「退出了但端口没起来」时才调用——于是退避与三次挂起机制都不生效，形成无限循环，每次都把用户的窗口藏掉。
- **同类横扫（第二个真 bug，同一 review 扫出）**：`windowsProcessIsMain` 只用「排除 `--type=`」判主进程，但 ZCode 会用自己的镜像再拉起 CLI 运行时（`ZCode.exe …\resources\glm\zcode.cjs app-server --stdio`，以及每个 MCP 插件一个 `__zcode-plugin-host <server.mjs>`），这些**不带** `--type=`。实测一次无参数启动产生 **9 个**匹配项，daemon 的「取第一个」可能选中 `app-server` 子进程——TERM 打在子进程上，用户窗口毫发无损，重启又撞单实例锁，同样注不进去。判别依据改为「命令行里是否点名了 `resources\glm\zcode.cjs` 或 `__zcode-plugin-host`」（`windowsRunsBundledCli`）。**第一版实现用「argv 之后有位置参数」判定，被离线套件当场打红**——用户「用 ZCode 打开文件」时主进程就是 `ZCode.exe C:\src\a.ts`，mock 应用也是 `ZCode.exe <script.js>` 起的，那会把所有打开文件的实例判成非主进程（`window-filter` / `session-follow` / `third-party-provider` 三个套件失败）。
- **验证**：新增 `windowsRunsBundledCli` / `windowsQuitScript` / `parseWindowsQuitResult` 与 `prismctl-win.ps1 close` 同类横扫的断言（`windows-runtime` 130 → **168**）；六处 Red check（去掉 CLI 入口守卫 → 2 条红；去掉失败计数 → 1 条红；去掉启动失败计数 → 1 条红；`close` 退回 WM_CLOSE-only → 2 条红；`close` 退回只滤 `--type=` → 1 条红；普查失败退回 `null` → 2 条红）与一处 Break check（去掉 query 门控 → 1 条红）均精准命中，`relaunch-guard` 新增的 S3 也在修复前的代码上确认 3 条全红。**VM 实机回归**：带 flag 启动 6s 注入 → 用户退出 → 无 flag 重开 → `relaunch: asking pid 24408 to quit (WM_QUERYENDSESSION + WM_ENDSESSION)` → 1.3s 退出 → `starting app with --remote-debugging-port=0` → `app 17684 confirmed flagged` → `injected payload`，**从重开到恢复注入 25 秒**。
- **同类横扫两处**：`prismctl-win.ps1 close` 仍只发 WM_CLOSE（同一个托盘死胡同，用户手动逃生口形同虚设）——改为与 daemon 共用 `windowsQuitScript` 生成的会话结束脚本、按同一套 `--type=`/CLI/plugin-host 规则过滤候选进程，打不断才回退 WM_CLOSE 并如实报告；`relaunch-guard-test` 每个场景 `mkdtemp` 却从不删除，一下午跑掉 130 个 `$TMPDIR/zprism-rgt-*`——补 `cleanupRoot()`（等子进程真正消失后再删，避免被杀进程异步重建目录）。
- **同日第二轮实机验收又暴露两个次级缺陷**（都被首轮「15 秒」这个偏乐观的数字掩盖）：① Chromium 干净退出后**不会删除** `DevToolsActivePort`（实测文件残留且仍含旧端口），用户重开时它仍在 60s 新鲜期内，`portFileFresh()` 把刚启动的新实例一并放行 —— daemon 日志实测 `app gone 14:44:02` 到下一次动作 `14:44:59` 之间静默 **57 秒**，正是用户报的「重开没反应」。改为把实例启动时间（`pidStartMs`，Windows `CreationDate` / POSIX `ps lstart`）与端口文件 mtime 比较：比文件更新的实例必然不是写它的那个，不再享受新鲜期豁免。② `Win32_Process` 普查 15s 超时被当成「应用已消失」，于是断开全部挂载、清空 confirmed 守卫，再以 `pid N is no longer the managed instance` 中止本轮。现在普查失败返回 `undefined`（未知 ≠ 不存在），tick 跳过本轮不改变任何状态，TOCTOU 守卫也拒绝在未知状态下 TERM。`relaunch-guard-test` 新增 S3（陈旧但仍新鲜的端口文件不得屏蔽新实例，Red check 3 条精准变红）；`windows-runtime` 154 → **168 断言**（普查未知语义 + 端口文件年龄比较各 2 条源码守卫，Red check 均精准命中）。
- **在 Windows 上真跑 `--ci-windows`，修掉四类只有该平台才暴露的缺陷**（Windows 11 arm64 实机首轮 10/36 → 逐轮定位修复 → **最终树 36/36 全绿，0 失败（复跑 351.87s）**）：
  - **headless 端口发现（24 个套件共用）**：Edge 在 Windows 上**从不**把 `DevTools listening on ws://…` 打到 stderr（`--enable-logging=stderr` / `--log-level=0` / `--v=1` 全试过，stderr 只有「Edge is running elevated」），但 `<profile>/DevToolsActivePort` 每次都写。`find-chrome.mjs` 新增 `readDevToolsPort` / `devToolsPortMatch`（**文件优先、stderr 兜底**，包住 Windows 上写文件时的 `EBUSY`）；`waitForPageTarget` 补上「端口文件比第一个 page target 更早出现」的竞态（实测报 `no page target on cdp 61945`）。24 个套件全量切换，并加棘轮禁止任何套件再单抠 stderr；`outline-virtual` / `session-follow` 是本轮之后才扫出的同类裸 `listTargets().find()` 调用点，一并改成轮询。
  - **POSIX 专有假设**：`resolveOpenWithEntries` 的可执行判定改为可注入谓词（`statSync().mode & 0o111` 在 Windows 恒为 0，会让白名单塌成只剩 Ghostty；生产默认仍是 mode 位）；`stripPathDecorations` 接受盘符路径的 `@C:\…` 前缀（原来只认 `/`，Windows 用户粘贴的 mention 会 404）；`linux-runtime` 的 `bash -n` / exec-bit 探测按平台跳过；临时目录清理由 `rmSync` 换成带重试的 `rmRf`（Windows 上 Chrome 还占着 profile 会 `EPERM`）；`static-ratchet` 的 tracked-file 守卫改为只在真实 git 工作树里断言（tarball 解出的源码树没有 index）；HUD 珠子尺寸断言放宽到不编码字体栈；`perf-diag` 的 quiet 文案改为从 `clear` 之后的干净态采集（原来继承 burst 残留，Windows 上 LoAF 有记录，导致两种文案撞车）。
  - **产品侧的 Windows 缺陷（不是测试问题）**：`omni.mjs` 的两处 `import(path.join(...))` 在 Windows 上把 `C:` 读成 URL scheme（`ERR_UNSUPPORTED_ESM_URL_SCHEME`），被 `.catch(() => null)` 吞掉后 `/workbench` 与 `/context` **静默回落到占位页** —— 改为 `pathToFileURL()`，并加棘轮禁止任何产品侧动态 import 直接吃文件路径。payload 的路径识别同理只认 `/`：`OMNI_ABS_PATH_RE` / `OMNI_QUICK_RE` / `omniResolvePath` / 两处 `wsRoot` 校验全部补齐盘符与反斜杠，使 `C:\…\a.ts:42:7` 能正常高亮、右键菜单与 open-with 能正常走通（UNC 共享路径刻意保持不识别——网关本就拒收）。
  - **`prismctl-win.ps1` 的三个真实挂死点**：`set ZPRISM_ASSUME_YES=1 && …` 在 cmd 里会带尾随空格，导致 consent 静默降级成交互提示；而 `[Environment]::UserInteractive` 在计划任务里为 **true**，提示于是挂在被重定向的 stdin 上永不返回——现在先 `Trim()`，并且 `[Console]::IsInputRedirected` 为真时直接报错退出。第二个：`& $NodeBin -e @'…'@` 的 here-string 交给原生 node 时，Windows PowerShell 5.1 会剥掉内层双引号，`require("node:fs")` 变成 `require(node:fs)`，config.json 实际没写成功而 `resume` 照旧打印成功——改为写临时 `.cjs` 再执行并断言 `$LASTEXITCODE`。
  - **VM 复现口径**：`prlctl exec` 落到 session 0 / SYSTEM，那里 headless Edge 直接退码 `1002`、`%APPDATA%` 是 `systemprofile`；要复现 CI 必须把命令挂到登录用户的交互式计划任务上（`LogonType Interactive`），而且 `$env:USERNAME` 在该上下文里是机器账户（`HOST$`），安装时也必须从交互式任务发起才能得到正确的任务主体。这两条写进了 [docs/WINDOWS.md](docs/WINDOWS.md) §3.2 与 §4。
- **Windows 端到端实机验证**：交互式任务里跑 `install-win.ps1` → 任务主体 `acfufu/Interactive`、daemon 用真实用户 profile 起在 `%LOCALAPPDATA%`；`prismctl-win.ps1 resume` 写入 `paused=false` / `optIn=true` 并以新配置重启 daemon；手动带 `--remote-debugging-port=0` 启动 ZCode 4.1.2 后，daemon 日志 `app 39440 confirmed flagged (CDP answered)` → `injected payload v0.21.0#fd259597` → `pushData: quota=true … targets=1`，live renderer 真实 DOM 断言 `{version:"0.21.0", hash:"fd2595978095e24c", hud:true, themeStyle:true, hasOmni:true, hasData:true}`。顺带确认一条设计边界：**ZCode 完全没在跑时 daemon 不会冷启动它**（只接管已存在实例），`resume` 的旧文案承诺「restarts it once」与实际不符，已改正并写进文档。

### 新增 — Windows daemon 自守护（watchdog，第三轮人工 review）
- **现象**：上一轮修复后人工 review 仍复现「退出 ZCode 再进入没有拉起」。实机取证显示这**不是接管逻辑回归**——daemon 进程已死（无 node.exe、日志止于上轮 e2e 收尾被杀的时刻、无崩溃栈），用户重开的 ZCode 发生在 daemon 死后 15 分钟。深层缺口：Windows 登录任务**每次登录只触发一次**，daemon 会话中途死掉（崩溃/误杀/清理脚本）后整会话无人接管——macOS 有 launchd `KeepAlive`、Linux 有 systemd `Restart=on-failure`，Windows 缺这个等价物。
- **修复**：新增 [`app/run-daemon-watchdog.ps1`](app/run-daemon-watchdog.ps1)——登录任务与 `prismctl-win.ps1` 手动启动**同源**以 `-File` 拉起这个外层循环（两个入口永不漂移）；node 非零退出（崩溃）3s 首试、其后 30s 一次重启，零退出（SIGTERM 型关停/卸载/单实例让路）不重启。配合两处协议：① 停止令牌 `%LOCALAPPDATA%\zcode-prism\daemon.stop`——uninstall / pause / suspend **先写令牌再杀进程**，watchdog 尊重令牌不复活，install / resume 启动时清令牌；② daemon `mainGate` 启动单实例门（[`app/daemon.mjs`](app/daemon.mjs)）——pid 文件持有者活着且 cmdline 验证为真 daemon（Windows 普查防 pid 复用误封）就以退出码 0 让路，避免 watchdog 与登录任务叠在手动启动上形成双 daemon 双注入。
- **顺带修掉两个实机暴露缺陷**：① `uninstall-win.ps1` 用了 `Test-Path -PathType Link`——那是 PowerShell 7+ 的枚举值，5.1 直接抛 `ParameterBindingException`，**状态清理整段是死代码**，每次卸载都静默保留 `state.json`/`cooldown`；改 `ReparsePoint` 属性位检查（5.1 安全等价）。② watchdog 起 node 必须显式 `-RedirectStandardOutput daemon.log`，否则 daemon 的 console.log 流入被丢弃的控制台句柄——实机踩中「daemon 活着但日志停在 20 分钟前」的假死排查陷阱。
- **验证**：`windows-runtime` 168 → **195 断言**（watchdog 永续循环/零退出不重启/非零重启/令牌协议/三脚本同源 `-File`/`mainGate` 单实例门/`-PathType Link` 禁用 + ReparsePoint 检查等源码守卫，Red×3 在回退代码上精准变红）；`--ci-windows` 36/36。**VM 实机**：强杀 daemon → 3.5s 自愈 → 自动接管 flagged 实例并注入；退出 → 开始菜单重开（无 flag）→ 会话结束 → 带 flag 拉起 → 注入，**重开到恢复 28 秒**；卸载后 daemon 不复活、`state.json`/`daemon.pid` 清空。

### 新增 — 数据时效归属、字幕有界恢复与模块兼容诊断（`github-zcode-landscape` 吸收计划 P0–D1）
- **P0 / Q1–Q3 数据面来源与时效**：来源观测（`observedAt` / 新鲜度）贯通到上下文、速率与配额展示，读数按「何时取的、是否已过期」归属而非一律当现值；配额可信度只做极轻标记 + 详情解释（不做红绿恐吓），历史指标口径与窗口边界在卡内自述。**未重跑性能测量**，故本条不含任何新数字。
- **T1–T4 字幕共享有界恢复与恢复入口**：一次上游断连不再吃掉后续整段流——共享预算（同轮次退避重试）+ 网关准入 + 真实断连证据分级；耗尽态的**提示文本本身即可点 / 可聚焦**，与「思考字幕」诊断卡内按钮调用同一个重试动作（同一轮次标识、重复点击幂等），不新增常驻控件。
- **C1 模块能力状态与局部清理**：注入层 23 个模块的运行态改为**读取时再判定**（`not-applicable / waiting / ready / degraded / failed`），故障优先于「本宿主不适用」；每模块自带 disposer，某模块抛错只隔离它自己（连续 2 次抛错才 park，靠既有 `19d` cover→chat 边沿解冻），daemon 在其已在跑的探针上顺带读 `modulesDigest()` 并按 `(target, gen, status, reason)` 去重上报。
- **C2 兼容性折叠诊断与版本证据**：新模块 [`app/payload/src/19g-module-diag.js`](app/payload/src/19g-module-diag.js) 在 `config` 分组内挂默认折叠的「模块能力检查」子卡——折叠态只渲染标题 + 徽标（实测 4 个节点，表体首次展开才构建，展开期间 0 定时器 / 0 观察者）；三行版本证据分别来自活页自证（`PRISM_VERSION` + daemon 打的 `PRISM_HASH`，直接 eval 无哈希时如实写 `unknown`）、daemon 声称的下一次注入构建（经既有 `GET /health` 新增的 `build` 字段，与运行态不等时标注「热升级尚未落地」）、网关协议版本（明确「不是载荷版本」），沙盒构建因不同 scheme 只算 daemon 声称（`data-state="claim"`）。探测复用字幕卡已有的单次 `/health`，重绘走已有的完成回调，不新增轮询器、路由、顶层 ID 或色值。可复制摘要为纯 JSON（23 模块 + 构建指纹），异常文本经 `^[A-Za-z0-9:_+.-]{1,40}$` 白名单过滤，路径与令牌在结构上无法渲染。
- **D1 披露口径收口（文档，不含行为变更）**：`SECURITY.md` 与双语 `README.md` / `README.en.md` 的出网面改为**逐主机全清单**（配额/重置卡 `zcode.z.ai` 与区域家族 `open.bigmodel.cn` / `z.ai`，字幕 `translate.googleapis.com` / `edge.microsoft.com` / `api.z.ai`，并明确本项目无自有服务端）；修正两处过窄表述——「`/api/translate` 不夹带凭据」对 GLM 引擎不成立，「零凭据暴露于渲染层」需区分账号 Key/JWT（确实不下发）与 `__zprism-omni-meta` 按设计缓存的回环网关令牌与工作区路径；新增**本地驻留内容与生命周期**（`__zprism-pending-drafts` 15 分钟 TTL、`__zprism-thought-cache` FIFO 300 对且当前无代码路径主动清除、卸载脚本不碰宿主浏览器数据）与**诊断输出的脱敏边界**两节。`docs/LINUX.md`、`docs/WINDOWS.md`、`app/tools/AGENTS.md`、`app/tools/check.mjs` 与 `.github/workflows/ci.yml` 里会腐烂的套件总数改为指向 `check.mjs --list` 真源（历史实测项数保留并标注测量时点），`docs/resource-usage-audit.md` 头部补时效声明，`docs/DECISIONS.md` 两条「待实现」收敛为「已落地」并附 commit 与边界。
- **修复（Red check 顺带揪出的两处真缺陷）**：① `12-thought.js` 的 `thProbe()` 从不读 `j.build`，导致版本证据链永远拿不到 daemon 的声称；② C2 首版折叠态实际构建了整个表体且统计格写死 `0`，与「折叠零构建」的承诺相反——两条都由新断言先红后绿锁定。
- **V1 集成与反证（离线部分）**：浏览器侧可控时钟从两处内联副本提为共享夹具 [`app/tools/virtual-clock.mjs`](app/tools/virtual-clock.mjs)（`virtualClock` / `virtualClockAdvance` / `virtualClockRestore` / `virtualClockClean`，只偏移 `Date.now`，不碰 `performance.now` 与 rAF），并各加「注入后 `delta` 真偏移」与「`finally` 还原后 `delta === 0`」两条断言；`hud-i18n-quota` 80 → **82**、`third-party-provider` 40 → **42** 断言。§8.3 命令入口与 §8.1 矩阵逐套件复跑全绿，本机全量 41/41，`--ci-macos` 5/5。
- **V1 活体只读半（同日，经授权 `prismctl resume`，零宿主重启）**：resume 前活体停在旧代 `#858fd06e`（无 `modules()`，`/health` 的 `build` 为 `null`）——正是 C2 版本证据要暴露的「热升级未落地」形态；新 daemon 起后 4 秒日志 `injected payload v0.21.0#5b18862c（upgrade from 0.21.0#858fd06e）` 且 `targets=1` 无重复注入。三源版本一致：磁盘 `build.mjs --check` == `/health` `build.boot` == 页面自证 `__zprism.hash` == `#5b18862c86e782c4`（另实测网关协议版本 `0.10.0`，属另一含义、非载荷版本）。`modules()` 真机读数 `gen 51 / 23 卡 = ready 19 · waiting 3(vial,lanes,compact) · not-applicable 1(settings) · failed 0 · degraded 0`，必选模块无未就绪；残留核对无重复浮层、`zprism*` Shadow 宿主 0。`/health` 由页面内自带 token 的 `fetch` 读取，token 从不离开渲染层；探针为一次性 `/tmp` 脚本，未进 `app/tools`。
- **V1 卡体真机直证（同日，维护者自行打开原生设置页后，只读 CDP 断言）**：`[data-mdiag]` 子卡真实 DOM 断言 **53/53** 通过。折叠语义按源码纠正后锁定——`mdHtml()` 恒发射 body wrapper，真不变量是「`hidden` + `innerHTML` 为空 + 零行构建」（`19g-module-diag.js:439` / `:449`，离线同口径已锁在 `settings-center-test.mjs:807`），本人第一轮把「折叠」误断成「节点不存在」属错断言而非产品缺陷；`mdReset` + `settings.mount()` 重建后再次证明折叠零构建。展开态读出 23 行模块清单与 5 行版本证据（载荷自证 `0.21.0#5b18862c86e782c4`、daemon 声称、网关协议 `0.10.0` 明确标注非载荷版本、沙盒 `data-state="claim"`），能力路由随设置页挂载由 `ready 19 · not-applicable 1` 翻为 `ready 20 · not-applicable 0`，与卡片自述一致。`modDiag.summary()` 隐私面：单次解析（该 API 已返回字符串，二次 `JSON.stringify` 会把 JSON 转义反斜杠误数成路径分隔符）实测 3,373 字符、`/` 与 `\` **0 次**、无空格、无凭据字段。三态眼验改用**宿主自身声明的 token**制造（本载荷 `prefers-color-scheme` 规则为 0 条，浅色真源是 `03-themes.js:237 hostIsDark()` 读 `html.dark`；`Emulation.setEmulatedMedia` 与 `captureBeyondViewport` 组合会返回逐字节相同的旧位图）：浅色 map 落地由 `rgb(43,43,43)`→`rgb(255,255,255)` 与截图 md5 互异双门禁证明，对比度最小值深色 6.02:1 / 浅色 15.91:1；360px 与 375px 窄窗 `scrollW === innerW`、23 行全显、无文字裁切；EN 切换下卡片文案随 `spSync` 重建。静态扫描 58 条 `zp-sc-*` 色值声明，0 例 `var()` 之外的字面量，印证 [docs/DECISIONS.md](docs/DECISIONS.md)「零新色值」。全状态还原（折叠 / zh / prism 主题 / 动效 / 环境音 / `style` 残留归位），`zprism*` 顶层 id 漂移 0、`[data-zprism-owned]` 计数 1。**两处文案口径只记录未擅改**（属维护者主权）：23 行的原因列在无异常时统一显示「未记录原因」而非留空，与顶部状态提示重复的一份错误文本落在 `.zp-sc-diag-errtxt`。
- **验证（V1）**：`Ran:` `build.mjs --check` · `check.mjs --fast` 10/10 · `check.mjs` 本机全量 **41/41**（247.25s，时钟收口后的最终状态）· `--ci-macos` **5/5**（含 `relaunch-guard` 73.86s）· `hud-i18n-quota` 82/0 与 `third-party-provider` 42/0 定向复跑 · 时钟夹具两组 Break check（去 `Date.now` 包装 / 还原改空操作）精准变红后 `cmp` 确认还原字节一致 · 一致性核对（无新增 config 桥接键、payload 无 TODO/调试开关、tracked 文档不引用未入库工件）· 活体 `[data-mdiag]` 卡体 53/53 与浅色 / 360px / EN 三态眼验（见上一条）· 色值字面量静态审计 58/0。**`Not run:`** `--ci-linux` / `--ci-windows`（本机无 systemd、无 `powershell`/`pwsh`）· 真实浅色账号下的原生浅色作用域（本轮浅色态由宿主自身 token 制造，光学试管 DAY 配色眼验仍挂技术债 #4）· `uitest-v*` 全量活体回归 · 真实上游与 `zai` 账号家族。
- **验证**：`Ran:` `build.mjs --check`（boot.js 与 45 模块逐字节一致，18,604 行 `#5b18862c86e782c4`）· `check.mjs --fast` 10/10 · `check.mjs` 全量本机 **41/41** · `settings-center` 74/0 · `static-ratchet` 127/0 · `view-gate` 36/0 · `persist-orphan` 72/0 · `omni-gateway` 155/0 · Red check 在 `a093c89` 的独立 worktree 上精准变红 · 13 组 Break check（含折叠残留、点击路径、`j.build` 读取、摘要脱敏）恢复后复验全绿。**`Not run:`** 活体 `uitest-v*` 全量回归（`modules()` / 三源版本证据读数同日已补，见下两条）· `--ci-linux` / `--ci-windows` / `--ci-macos` 三条平台任务 · 浅色 × 深色 × EN/中文 × 360px 窄窗眼验（同日已补，见「V1 卡体真机直证」条）· 真实上游（`zcode.z.ai` / `open.bigmodel.cn` / `api.z.ai`）连通性与 `zai` 账号家族。

## [0.21.0] - 2026-12-06

### 新增 — 上下文审计 P1–P3：构成拆解 / `/context` 检视台 / 会话事件流
- **P1 构成 4/5 桶拆分与堆叠浪费卡（`6554dc8`）**：新模块 [`app/context-audit.mjs`](app/context-audit.mjs)（359 行，只读）解析 rollout `model-io-<sid>.jsonl` 尾窗（起始 1MB，按 ×4 扩至 8MB 上限；mtime/size 缓存）与 DB `synthetic:true` 注入 parts，配加权 token 估算器（ASCII ≈4 字符/tok、CJK ≈1.5，采样 64K 字符）。`08e-ctx-break.js` 无审计数据时保留原 3 桶回退，有数据时升级为「系统 + 工具 schema / 注入 / 消息 / 工具 IO」四桶；tail 保留缺口（实测 > 已记录 ×1.15）时追加斜纹「未记录」第 5 桶。新堆叠微卡 `08k-ctx-audit-card.js`（386 行，沿用 `08i`/`08d` 锚定范式）双页签：Tool Schemas（未用工具数 + 每轮 token 浪费，联查 `tool_usage` 调用数）与 Injections（分组 / 时间线 + 片段预览，≤16 组 / 24 条近期）；点击构成卡诊断药丸打开，外点 `pointerdown` 关闭（不派发合成 `Escape`）。
- **P2 Omni `/context` 检视台（`c244fbb`）**：新引擎 [`app/context-ledger.mjs`](app/context-ledger.mjs)（1067 行：24MiB 尾窗解析、单行 8MB 上限、主回合与 `session_title` / `compact` 辅调用分离、增量 token 记账，缓存 120 记录 × 8 会话）+ 独立页 [`app/context-page.mjs`](app/context-page.mjs)（1208 行），经 `omni.mjs` 新增 `GET /context` 与 `/api/ctx/summary|step|item` 路由（token 鉴权、`sess_` 白名单正则、严格 CSP、深浅主题同步），可在检视台 iframe 或外置浏览器打开；含步骤账本、总量 / 增量两态 SVG 趋势柱（点柱切步、✂ 标压缩边界）、正文替换块 Diff（≤320 行）与新增 / 移除徽标。试管审计卡与 Omni 菜单各加入口（`#zp-v-audit-omni`）。
- **P3 会话级上下文事件流（`7c262aa`）**：新模块 [`app/context-events.mjs`](app/context-events.mjs)（642 行）并置 DB `part` / `message` / `session.revert` 与近 3 天 `~/.zcode/cli/log/zcode-*.jsonl`（注入按长度 + SHA-256 匹配 rollout 条目），产出 ≤80 条事件：全会话注入、`model_change` 切换、MCP `tools.snapshot_applied` / 连接、rewind 与 compact 完成（DB 已清时回退日志），并从 active-branch 重建压缩摘要消息（≤60 条）；检视台新增 `/api/ctx/events` 消费面，点 MCP 事件即切「仅显示 MCP 工具」聚焦过滤。

### 新增 — HUD 会话速率泳道与 TPS 仪表盘（`8f3c489`）
- **只读会话目录**：`data.mjs` 新增 `fetchSessionCatalog()`——24h 窗口 `GROUP BY`（水位缓存、仅主会话为泳道、swarm 按父会话折叠），生成态 = 会话存在 ∧（有 running 行 ∨ 末个主回合 ≤90s），使工具执行阶段不再灭灯（纯流式行会闪断）；daemon 随每轮 `setData` 以全局字段下发。
- **泳道与仪表盘**：新模块 `08l-hud-lanes.js`（179 行）在 HUD 渲染仅生成态泳道（标题 / 迷你曲线 / TPS / 分段 + 3/5 swarm 徽标与内联抽屉，常驻行头即仪表盘入口，16 字标题 + `min-width:0` 防爆栏）；`08m-tps-dash.js`（490 行）全屏叠加仪表盘——筛选 chip 兼作池页签（24h / 生成中 / 活跃 10min）、泳道池 + 详情窗格（末段大字号 TPS、统计卡、近期曲线、swarm 卡）。

### 新增 — `/compact` 确认提交、叠挂共存与缓存冷启动事件族
- **确认即提交（`d2b5d1c`）**：新模块 `08j-compact-submit.js`（389 行）——`08i` 徽标 `idle` / `warn` 态点击弹出居中确认卡，压缩面板第四节新增 CTA 与行内确认条，两入口共用一条提交通道：主路在开卡瞬间从最近 trigger fiber 解析 `onSendCompressionCommand`（分屏 pane 归属正确），兜底走 E2E 桥 `setText` + `send` 并以 stop / send / draft 三真值门控；`zprism-compact-submit(-style)` 与 `data-zp-cmp-submit` 对称登记进 `zpSweepStale` 与 daemon `UNMOUNT_SNIPPET`，双语 22 条文案。
- **叠挂共存（`b4c6cf5`）**：`08i` 新增 `cmpStackPlace` 共享定位（右缘内贴弹卡、水平不越弹卡左右界、垂直自 `pop.top+56` 垂下可越底边、视口兜底、弹卡关闭退回右下角）；确认卡与压缩面板去互斥、后开者在上；`08-vial` 外点关闭豁免两张 compact 浮卡，两卡互豁对方；交互预览留档 `poc/compact-place-preview/`。
- **冷启动事件族（`7fadc43`）**：`data.mjs` 把超窗间隔（>3min）且 `cacheRead=0` 的断点降级为信息态 `cold` 事件（预期 TTL 失效，带 `idleSec` 与 `warmHit`），红色 `cleared` 异常族仍严格 3 分钟；`08h-cache-tab.js` 以琥珀色卡呈现冷启 / 切模型事件的重预热参考、闲置时长与重算 token。

### 新增 — 草稿卡跟随模型选择 / 目录推送二期
- **草稿会话的试管卡实时跟随 composer 选择**：未发送草稿 `data-session-id="draft"` 没有 `model_usage` 行，旧逻辑固定落回 Coding Plan /「暂无数据」。`09-session.js` 新增选择投影：优先读 `chat-model-select-trigger[data-model-current-value]`（宿主 4.1.2 `custom:<enc(provider)>[:<enc(model)>]`，兼容旧式 `builtin:<id>:<model>`），回退草稿 pane 的 `data-initial-draft-*`；分类镜像 `data.mjs classifyProvider`（含 `offpeak-idle-plan` 归 plan），并把 `providerId/providerKind/providerName/protocol/model/capacity/capacitySource` 写回草稿 ctx，provider 页签 / 模型行 / 无计划脚注 / 隐藏 ↻ 与首轮完成后的卡片一致。属性观察器只多挂 3 个 `data-*`，同会话内模型热切走 120ms 防抖重投影。
- **目录推送二期（provider catalog）**：`data.mjs` 新增 `providerCatalogSnapshot()`——v2 `config.json` 的凭据无关投影（provider 名称 / 协议 / 每模型容量，容量按 override > config limit 预解析），随 daemon 每轮 `setData` 下发；页面据此补齐草稿卡的显示名与 200K/1M 校准，`options/apiKey/baseURL` 永不进入载荷。
- **独立开关 `draftCapacity`**：`config.json` 新键（默认 `on`），只门控草稿卡的容量写回——`off` 时仍跟随 provider 选择，但 capacity 保持 0（百分比刻度），用于单独隔离「容量/tick 变化」的可见行为；作为只读标志随配置快照下发，不进入设置卡桥白名单。

### 新增 — 渲染性能按需体检子卡（`zcode-lagfix` 吸收计划 Phase 2）
- **`19f-perf-diag.js`（新模块，687 行）**：原生设置中心 `config` 分组内新增默认折叠的「渲染性能按需体检」子卡，沿用 `v0.19.0` 字幕通道诊断子卡的既有设计语言（`.zp-sc-diag*` 类名；零新增根属性、零新增 CSS Highlights）。交互为两段式状态机——**在设置卡点「武装 10 秒体检」→ 切回对话页自动起表采 10 秒 → 自动停表 → 回设置卡看结果**；折叠 / 展开 / 已武装三态实测 **0 rAF / 0 PerformanceObserver / 0 document 监听器 / 0 interval**，停表后回到同一基线（零残留）。
- **触发点复用 `19d-view-gate` 的真实翻转边沿**：`pdOnChatView()` / `pdOnCoverView()` 挂在既有 1s `viewGateSync` 的 `cover→chat` / `chat→cover` 翻转上（零新增定时器，`19d` 仅 +2 行钩子）。被覆盖视图打断的**武装**窗口丢弃半程样本并保留 arm 以便下一次整窗重采；被切断的**程序强制**窗口不残留幽灵 arm。
- **观测口径**：rAF 帧间隔 `p50 / p95 / max` 与 `>33 / >50 / >100ms` 计数、`PerformanceObserver('longtask')`、`long-animation-frame` 的 `styleAndLayout` 耗时与 `scripts[].sourceURL` 分桶归因（唯一识别 `zcode-prism-boot.js` 占比，宿主打包产物归 host）、无输入 200ms 内 ≥120px `scrollTop` 跳变三分类（`follow` / `bottom` / `other`，用户输入后 200ms 内的滚动不计）。判定阈值 `p95 ≤ 34ms 且无 >100ms 帧 = 绿`、`≤ 90ms = 黄`、其余 = 红。
- **零落盘、零外联**：结果只存模块变量（不新增 `SP_PREFS` 键、不写 `config.json`、不产生 JSONL）；「复制摘要」导出脱敏 JSON（无会话 ID / 消息内容 / 凭据）；新代际热升级自动复位为折叠待命。
- **徽标与格值同讲慢帧（人工实测后的可读性调整，同日）**：判定阈值里 `gt100 > 0` 单独就能把健康的 `P95` 打成黄（实测 `P95 17.5ms` + 1 帧 183ms → 「轻微卡顿」），而旧徽标只显示 `P95`，读起来像自相矛盾。现徽标在 `gt100 > 0` 时追加尾串（zh `… · 超100ms {n} 帧` / en `… · {n} over 100ms`），`>100ms` 计数同时并入「最长单帧」格值（`183.4ms · 1×>100`），指标网格保持 6 格 3 列节奏（第 7 格会在与字幕诊断子卡共用的 `.zp-sc-diag-grid` 里产生第一个孤格）。计数为 0 时两处均不追加尾串。
- **接线**：`build.mjs` `MODULES` 登记（`19e-fonts.js` 之后）、`20-boot.js` 调 `perfDiagBuild()`、`19b-settings-page.js` 三处（`pdHtml` / `pdSync` / `pdOnClick`，卡片卸载**故意不**复位武装态）、`19-api.js` 暴露 `settings.perf.{state,arm,open,run,stop,reset,summary,verdict,classify}`。

### 性能 — `lagfix` Phase 1 热路径减负（`cb0148d`）
- `17-beam.js` 三重去抖（`beamAppliedRect` / opacity / CSS 表达式）：几何未变即零 DOM 写、`beamPlace()` 走脏标记 + 350ms 重测底限、目标存在性复用上一帧结论；`11-omni.js` 把昂贵的 `closest()` 排除检查移到廉价正则之后并预编译提示正则；daemon 注入源尾附 `//# sourceURL=zcode-prism-boot.js` / `zcode-prism-sandbox.js`，使 LoAF 能把长帧归因到 PRISM（活体与 headless 差异见 [docs/HOST_FACTS.md](docs/HOST_FACTS.md) 事实 32）；新增只读按需探针 [`app/tools/probe-perf.mjs`](app/tools/probe-perf.mjs)（367 行：CDP 指标增量、rAF `p50/p95/max`、longtask / LoAF 归因、滚动跳变三分类、宿主 4.1.2 契约快照，零 DOM 变更、零方法包装）；launchd plist 补 `ProcessType=Interactive`。

### 修复
- **体检子卡「无行」空态不再替 PRISM 下结论**（人工实测暴露）：真机设置页会产出「长帧存在但 LoAF 未记录任何脚本」的条目（渲染 / 合成 / GC 所致），旧文案一律写「本次窗口内 PRISM 无长帧」——在无归因证据时断言了归因结论。现按三态分流：不支持 LoAF / 本窗无长帧 / 长帧未记录到 ≥16ms 脚本（阈值数字取自 `PD_SCRIPT_MS`，不硬编码）。
- **TPS 仪表盘池与速率窗补齐（`35110b5` + `fccc892`）**：24h chip 计 11 而列表止于 8——池改为渲染完整快照，触到 12 条数据上限时 chip 读 `12+`；`CATALOG_SPEED_SESSIONS` 从最新 6 条扩到整快照（活库 ~1ms/泳道，走水位缓存）；池格改为零自高，行高由详情卡决定、列表内滚。详情卡「会话累计」曾绑错 `lane.subagentTokens`（无子代理时恒 0）、「请求数」回显 `sampleCount` 漏掉无 TPS 样本的回合——data 层新增 `mainOutTokens` / `mainReqCount`，在样本过滤前按整会话计数；速率曲线复用试管 spark 的十字准星悬停读数（`#idx · tps · 段 tokens · 首字`）。
- **泳道生成态改每读重算 + `genFreshSeconds` 桥键（`6f97686`）**：目录缓存只在 DB 写入时失效，静默库上活体观测到超窗 138s 仍亮灯；生成标志现每读重算（存在性扫描 + 每活跃会话一条索引窄查），昂贵结构仍走水位缓存。新鲜窗成为**第 8 个**配置桥键（`30 / 90 / 180` 分段，非数值回落 90），daemon `applyGenFresh()` 在启动与每次消费桥后即时生效。
- **试管弹卡展开段不再压住 dock（`e17a161`）**：新增 `vialLayoutPop()` 锚定翻转（上方优先，仅下方更合适才向下）并按所选侧余量封顶 `max-height`，构成段展开时向上生长不滑出屏；弹卡自身纳入 ResizeObserver（含无 ctx 数据时），堆叠卡（compact / ctx-audit / subagent / bgquota）随 `vialSyncStackedCards()` 同步重排。
- **弹卡右栏 grid 轨道被长模型名撑破（`fe58d4d`）**：`nowrap` 模型名行把隐式轨道撑出内容盒 19px、右对齐数值被裁——`.zp-vc-r` 钉死 `grid-template-columns: minmax(0,1fr)`，长名省略号化并带 `title`；`third-party-provider-test` 补 1 条几何回归。
- **daemon 改经 LaunchServices 拉起 ZCode（`8e17891`）**：直接 `spawn()` 使受管实例的 TCC responsible process 变成 `node`（无用途描述），麦克风被静默拒绝（`promptPolicy=4`）且重授权无效；真实 bundle 一律 `open -a … --args --remote-debugging-port=0` 自证身份，授权跨 daemon 重启保留（活体：新 pid 的 `ppid=1`、responsible = `dev.zcode.app`、语音 granted）；无 `Info.plist` 的测试 mock 保留直 `spawn`。

### 治理与 CI
- **工程治理基线（`fc99378`）**：新增根 [LESSONS.md](LESSONS.md)（动态错题本，≤150 行，`Seen 3×` 三级升格漏斗）与人类主权的 [docs/DECISIONS.md](docs/DECISIONS.md)；零依赖只读复盘器 [`app/tools/retro-digest.mjs`](app/tools/retro-digest.mjs)（353 行：返工簇、多修热点、验证 / `Not run` 审计、升格队列）；交付纪律（`fix` 须 Red check + 同类横扫、三类高危 `feat` 须 Break check、显式 `Not run`）写入 `AGENTS.md` / PR 模板 / `pr-triage`；以上不变式锁进 `static-ratchet-test` Guard 7。
- **公开仓协作与 CI 门禁（`a55aec9`）**：新增 `CODE_OF_CONDUCT.md`、`.github/CODEOWNERS`、`SUPPORT.md`、`dependabot.yml` 与 tag 触发的 `release.yml`（仅 Draft Release）；安全 `pull_request_target` 分流 `pr-triage.yml`（零 `checkout`、零 shell 插值）；许可证口径统一 `GPL-3.0-only`；`static-ratchet` 新增第 6 守卫在 CI 拦截禁入 / 敏感 / npm 路径。
- **Actions 依赖升级（Dependabot）**：`actions/setup-node` 4→6、`actions/github-script` 7→9、`actions/checkout` 4→7（`969bc59` / `a66523d` / `49295a9`）。

### 测试
- `third-party-provider-test` 新增 13 条草稿断言（draft 翻转 → provider 页签/模型行/1M 校准；活体热切 UUID minimax → 200K·配置校准；切回 plan → Coding Plan 三行；`draftCapacity=off` → 仍跟随但 capacity 0；清空选择 → 回落 Coding Plan）；`data-plane-test` 新增目录投影/凭据零泄漏/override 优先级/缺配置 null 断言（170 PASS）；`config-bridge-test` 快照断言纳入只读 `draftCapacity`。
- **新增离线套件 `perf-diag`（`app/tools/perf-diag-test.mjs`，128 项断言）**：Node 侧纯守卫（`pdPercent` / `pdVerdict` 阈值表 / `pdClassSrc` 归因表 / `PD_I18N` en·zh 键集一致 / 自停与 teardown 的源码级配对）+ Headless Chrome 行为面（三态 0 成本、`cover→chat` 边沿自动起表并 ~10s 自停、观察器/监听器/rAF/定时器归零、结果渲染与复制脱敏、语言切换、覆盖态打断丢弃并保留 arm、跳变三分类与输入窗口、跨代际零残留）。§4b 用夹具服务器真实下发的 `zcode-prism-fixture.js` / `host-fixture.js` 产生**真实 LoAF 条目**（headless 不认 eval 上的 `//# sourceURL=`，见 HOST_FACTS #32），断言归因表逐行 DOM、三桶互不串味与三条「无行」空态文案两两不同；§4b 另造 3 帧真实慢帧，断言折叠徽标尾串与「最长单帧」格值合并同步出现、且网格仍为 6 格。§3 另加两条舍入安全不变量（`max > 100 ⇒ gt100 > 0`、`gt100 > 0 ⇒ max ≥ 100`），§0 加一条源码级守卫锁死慢帧计数用严格 `>`（改成 `>=` 会当场红，且红讯直接列出三个阈值算子）。11 组 Break/Red check 逐条确认能被打穿（归因表、watchdog、监听器解绑、19d 边沿、`fromArm` 语义、无帧回调下的 disposer 释放、空态分支、归因行内容、徽标尾串、格值合并、计数算子漂移）。`settings-center-test` 补 1 条共存断言（子卡折叠位于 `config` 分组、`.zp-sc-row` 仍为 27、位于 about 页脚之前）。

- **新增 4 套离线套件登记 `check.mjs`（29 → 33）**：`session-catalog`（70 断言，目录投影 / 生成态每读重算 / swarm 折叠 / 桥键生效）、`ctx-audit`（23）、`ctx-ledger`（43，含 `/context` 与 `/api/ctx/*` 路由鉴权、注入匹配与检视台 Chrome 面）、`perf-diag`（128，见上）。
- **既有套件扩面**：`data-plane-test` +46 断言覆盖 `cold` / `switch` / `cleared` 三分（`7fadc43`）；`relaunch-guard-test` +11 断言覆盖 LaunchServices 拉起与 mock 直 `spawn` 分支（`8e17891`）；活体回归 `uitest-v21` 17/17 覆盖确认卡链路（开卡 / 真值行 / 外点关闭 / 取消 / 卡→面板 / 行内条 / 忙态拒绝 / 卸载清扫 + 干净重注），`third-party-provider-test` 补长模型名几何回归。
- **CI headless Chrome 冷启动加固（`f8b47a4` + `d6f023b`）**：`omni-linkify` / `persist-orphan` / `sandbox` 先等导航离开 `about:blank` 且 `DOMContentLoaded` 完成再注入 `boot.js`；`sandbox-test` 改为 await OOPIF `Target.targetCreated` 事件而非定时赌注，消除 CI 偶发红。

### 变更
- 离线套件 29 → **33**（本机全量 `check.mjs` 连同编排器清单 / 语法 / shell 前置校验共 36 项，其中 3 项为 `--fast` 亚秒门禁）；`app/payload/src/` 35 → **40** 个模块（新增 `08j-compact-submit` / `08k-ctx-audit-card` / `08l-hud-lanes` / `08m-tps-dash` / `19f-perf-diag`）；`app/` 新增 4 个 daemon 侧只读引擎（`context-audit` / `context-ledger` / `context-page` / `context-events`）。
- 配置桥 7 → **8** 键（新增 `genFreshSeconds`），导出 / 导入白名单仍 24 键（本次无新增持久化键）；设置中心 `config` 分组新增折叠体检子卡，`.zp-sc-row` 计数与共存契约由 `settings-center-test` 锁死。
- 发版 boot `#e48b9e30947a9f73`（`PRISM_VERSION 0.21.0`，`build.mjs --check` 与 `src/` 字节一致）。

## [0.20.0] - 2026-12-04

### 新增 — 缓存命中率诊断 / `/compact` 自动压缩监控 / 开源规范化整理
- **缓存命中率页签与断崖归因**：Tier-C 试管弹卡新增第三个页签 `cache`（会话累计 / 上轮 / 谷值与 0–100% SVG 趋势曲线），自动标注 `缓存归零` 与 `切模型重预热` 事件并支持遥测告警徽标直跳；`data-plane-test` 扩至 160 断言。
- **`/compact` 自动压缩边界与历史面板**：`data.mjs` 新增只读 `fetchCompactions()` 配对宿主 `boundaryId` 起止记录与阈值；前端新增 `08i-compact.js`（4 态标题徽标、可切换 `80% / 90% / 95% / off` 纯视觉预警刻度线与压缩历史面板）；`cache` 页签联动展示 4 小时内压缩事件卡。
- **双语文档重构与离线渲染舞台**：重写 [README.md](README.md) 与 [README.en.md](README.en.md)，新增洁净室离线展示舞台 [poc/showcase-stage/](poc/showcase-stage/) 录制实码动画与高分静态总览图，消除 `motion-axis-test` `ambient=0` rAF 竞态。

### 修复与安全加固（Public-Release Audit）
- **隐私与样本脱敏**：重写 [poc/subagent-telemetry-preview/assets/sample-data.js](poc/subagent-telemetry-preview/assets/sample-data.js) 为纯合成构造数据集，清理 [poc/settings-preview/assets/preview.js](poc/settings-preview/assets/preview.js)、[docs/archive/HANDOFF_LOG.md](docs/archive/HANDOFF_LOG.md) 中残余本地路径与设备进程指纹（`cpu-starvation-lag-audit.md` / `resource-usage-audit.md` / `HOST_FACTS.md` / `CHANGELOG.md`），并将测试夹具自定义提供商 UUID 统一为纯合成 ID。
- **安全与法务边界对齐**：新增 [NOTICE](NOTICE)（版权归属、净室独立声明与 ZCode / BigModel / Z.ai 非官方免责声明），同步补全 [README.md](README.md) 与 [README.en.md](README.en.md) 免责条款；修正 [SECURITY.md](SECURITY.md) 中思考字幕翻译可选第三方外联通道（`translate.googleapis.com` / `edge.microsoft.com` / `api.z.ai`）与 `v0.8.0+` `wsRoot` 相对路径解析口径。
- **脚本与文案一致性**：[app/install.sh](app/install.sh) 补充 Homebrew / `/usr/local/bin` Node 探测兜底；修正设置中心配置桥数量描述（`6` → `7` 键，`04-i18n-format.js` / `19b` / `19c` / `settings-center-test.mjs`）；更新 `app/prismctl` launcher 元数据版本、[CITATION.cff](CITATION.cff)、[CONTRIBUTING.md](CONTRIBUTING.md) 与 [.gitignore](.gitignore) / [.githooks/pre-commit](.githooks/pre-commit) 防护规则。

## [0.19.0] - 2026-12-04

### 新增 — 设置中心 P3：通道诊断 / 底光 / 字体 / 触发时机

- **字幕通道诊断**：思考字幕页签新增可折叠诊断子卡——`thought.stats()` 8 字段（段数/请求/缓存命中/失败/字符/跳过/最近错误/最近译文）随 1s 同步刷新；首次展开自动向网关发一次带 token 的 `GET /health` 连通性探测（可达含版本与 RTT；覆盖 401 / 网络异常 / 网关未启四态），提供「重新探测」；折叠态零探测、token 绝不入 DOM。页面→网关 fetch 复用既有生产通道（`09-session` 等四模块先例）。
- **输入框常驻底光（C 同源分层）**：新模块 `17c-aura.js`——composer 常驻纯 CSS 静态底光层（无动画无 rAF 无 WebGL），色源完全复用流光 `beamSampleColor()` 管线；一份 alpha 预算：底光开时流光 ×0.66、底光 ×0.42×光效强度，0 档双灭无补偿下限，动效档位不影响底光。fx 页签新滑动开关（默认关），场景预设扩键（完整=on），折叠摘要并入底光词；`data-zp-aura` 与 `zprism-aura`/`zprism-aura-style` 两 ID 对称登记进 `zpSweepStale` 与 daemon `UNMOUNT_SNIPPET`；导入导出白名单增至 24 键。
- **字体覆盖两轴**：新模块 `19e-fonts.js`——外观页签「正文字体 / 代码字体」两行（跟随宿主 / 自定义），自定义态行内文本输入（≤160 字符，sanitize 纯函数拒绝 `{}`、`;`、`@`、`\`、`url(` 等注入形态，非法回落宿主态并给行内错误提示）；经活体探针实证的宿主 Tailwind v4 变量链，以 `html:root` 特异性覆写 `--font-sans` / `--font-mono`（压过 `:root:lang(ja/ko)` 语种覆盖），一处变量即全局联动正文与代码链；KaTeX 公式字体与 PRISM 自有浮件字体刻意不随动；`#zprism-font-style` 顶层 ID 对称登记。
- **字幕触发时机双档**：思考字幕页签新行 `zp-sc-trigger`（流式实时 / 展开按需，默认流式；字幕关时与引擎行同置灰）。**流式档零行为变化**；**展开按需档**流式期只把原文 diff 进 64KB 滚动尾窗（零翻译请求、零字幕展示），宿主思考块全文容器挂载即视为展开（`[data-testid="chat-reasoning-content"]` closed 不挂载，HOST_FACTS #19），展开时对缓冲全文走既有分块管道翻译、每段只自动触发一次，译文进既有 `#zprism-thought-sub` 浮层全文滚动态（immersive/bilingual 语义沿用），段重启清缓冲重计；档位热切双向语义（stream→expand 回退已排队分块、expand→stream 恢复实时）；`thought.get()/stats()` 增 `trigger`/`buffered`/`expanded`，`thought.flushExpand()` 供测试强制触发。
- **文档**：`docs/absorption-plan-obsidian-prism-settings.md` 追加 2026-12-04 P3 复议拍板记录（§7 定案段 + §9 第二表 8 项）。

### 测试

- 新增 4 套离线套件（登记进 `check.mjs`，总套件数 29→32）：`thought-diagnostics`（18 断言：四态探测/token 零泄漏/折叠零 fetch）、`aura`（30 断言：预算算术/同源取色/预设/白名单/重挂/UNMOUNT）、`fonts`（23 断言：sanitize 纯函数表/`html:root` 覆写/KaTeX 边界/导入导出）、`thought-trigger`（41 断言：expand 流式零 fetch/64KB 尾窗/每段一次/热切两向/immersive 全文态）。
- 活体验收（CDP 只读 + 产品路径驱动，零合成 Escape）：诊断 8/8（实测网关可达 + RTT，token 零泄漏）、底光 21/21（computed alpha 与预算一致、UNMOUNT 模拟后字节级还原）、字体 23/23（活体 computed 字体实翻实还、宿主栈逐字节复原）、触发 15/15（设置行/双段落 LS/API 状态/dim 联动；翻译全链路由离线夹具覆盖并如实声明活体环境限制）。
- `settings-center` / `thought-diagnostics` 计数断言随行数与白名单同步（22→25 行、24 键白名单）。

### 变更

- 全量离线回归 32/32 全绿；发版 boot `#a2e4911b965d339d`，生产已零重启热升级。

## [0.18.0] - 2026-12-04

### 新增 — 设置中心 P2 新轴：动效档位 / 光效强度 / 语言跟随系统

- **动效档位（`__zprism-motion`，完整 / 克制 / 关闭）**：统一控制流光（17-beam）、光标边框辉光（17b-rim）与光学试管（08b-vial-pop）。关闭档停掉三者 rAF（零 GPU，试管只做一次静态渲染）并经根属性 `data-zp-motion="off"` 移除自有浮件的 CSS 过渡/动画；克制档流光时钟降速 0.4×、边框 alpha 降至 0.55×，试管关气泡与 poke 唤醒。
- **光效强度（`__zprism-ambient`，0 / 35 / 70 / 100）**：统一乘在流光 alpha、边框 alpha 与试管辉光上；0 档等同零 GPU。根属性 `data-zp-ambient` + CSS 变量 `--zp-ambient` 供纯 CSS 辉光（Spark 圆点、工具条遥测点）跟随缩放。
- **界面语言跟随系统**：语言行升为三态分段（跟随系统 / 中文 / EN），`__zprism-lang` 新增 `auto` 取值，按 `navigator.language` 解析（zh* → 中文，其余 → 英文），解析结果仍由 `uiLang` 承载，全部渲染面零改动。
- **设置中心联动**：`fx` 页签新增动效/光效两行；三个场景预设扩键（完整=full/100、专注=subtle/35、静默=off/0，高亮仍按全键精确匹配）；折叠摘要升为三段（主题 · 动效 · 光效）；导入导出白名单增至 21 键（14 偏好 + 7 配置桥）。
- **API**：`getMotion/setMotion`、`getAmbient/setAmbient`、`getLangPref`；`beam/rim/vial` 诊断新增 `motion`/`ambient`/`alphaScale`/`speedScale`。
- **卸载闭合**：`zprism-motion-style`、`data-zp-motion`、`data-zp-ambient` 与 `--zp-ambient` 对称登记进 `zpSweepStale` 与 daemon `UNMOUNT_SNIPPET`。

### 同期并入（v0.17.0 之后、本次发版前落地的提交）

- **子代理遥测 C 案明细卡（`e6ce5ac`）**：悬浮明细卡 + 配额耗尽预测 + HUD 今日子代理小字，新增 `subagent-telemetry-test.mjs`。
- **全页路由浮层隐身（`180b22a`）**：宿主设置/自动化全页路由期间隐藏全部 PRISM 浮层（19d-view-gate）。
- **HUD 隐藏双语义（`3987452`）**：– 按钮/点头部收珠子，设置开关完全隐藏（vanish），两者状态解耦。
- **试管上下文构成段 + 悬浮遥测行 + 来源卡（`f05d285`）**：08e 模块拆分，弹卡构成条按 chars 占比 × 水位语义。
- **配额手动刷新（`b7139d7`）**：弹卡 ↻ force 绕 TTL/退避 + 打开时 access 60s 拉取 + `POST /quota-refresh` + `quotaRefresh` 配置键。
- **Omni 路径扩展名白名单（`edcba49`）**：路径候选须命中已知扩展名，熄灭模型 ID 误报。
- **构建与重启守卫（`758cafd`）**：`build.mjs` CLI 入口守卫、`relaunch-guard-test` killTree。

### 验证

- **27 套离线套件全绿**（`node app/tools/check.mjs`，129.6s）：新增 `motion-axis-test.mjs` 22 断言（默认态 / off 泊车零绘制 / ambient=0 等效 / subtle 缩放与试管静默 / full 恢复 / 卡面与预设 / 卸载对称），`settings-center` 同步扩至 21 键白名单与 22 行、语言三态；`hud-i18n-quota`、`hud-layer`、`phase-c-ui`、`cursor-rim` 全数通过。
- **活体 10/10**（热升级 `v0.17.0#064bf061 → #35b8973a`，ZCode 零重启）：真实 DOM 断言根属性 `data-zp-motion` / `data-zp-ambient` / `--zp-ambient` 与 `#zprism-motion-style` 的建立与清除、beam/rim/vial 在 off 档 `running=false`、subtle/35 的 `alphaScale≈0.193`/`speedScale=0.4`，恢复 full/100 后根面零残留；全程零合成 Escape。

## [0.17.0] - 2026-12-03

### 新增 — 设置中心（吸收上游 Obsidian Prism Settings，P0+P1 合并）与工作台增强

- **设置迁入宿主原生设置页（`521b525`）**：外观页尾部寄生卡替代 HUD 齿轮弹卡入口，React 重挂幂等轮询锚定，宿主设置页原生滚动/主题体系零新增浮层。
- **Schema 驱动设置中心（`e1ed21e`）**：[app/payload/src/19c-settings-schema.js](app/payload/src/19c-settings-schema.js) 单一 schema 真源驱动 [19b-settings-page.js](app/payload/src/19b-settings-page.js) 渲染——6 页签 / 3 场景预设（默认·专注·性能）/ 折叠摘要 / 联动置灰 / 行内动态描述 / 白名单导入导出（`zcode-prism-settings-v1`）/ 一键重置；四套既有控件契约机械迁移，`hud-i18n-quota` 等套件断言同步改口径。
- **真源统一配置桥（`6e881cd`，[docs/absorption-plan-obsidian-prism-settings.md](docs/absorption-plan-obsidian-prism-settings.md) §7 P1）**：
  1. 新增 [app/config-bridge.mjs](app/config-bridge.mjs) 纯校验模块：六键白名单（`omniModule` / `mcpIframe` / `peakBadge` / `customCss` / `unreadBadge` / `thoughtModel`）、on-off 三态归一、thoughtModel 域校验（`^[A-Za-z0-9._-]{1,64}$`）、`__proto__` / `constructor` / `prototype` 与密钥形键拒收、outbox 批量解析（容量 16、id 截断）。
  2. daemon 桥循环：页面 `localStorage` outbox 每 tick 原子换出（单 JS 线程 read+clear）→ 白名单校验 → `0600` 合并写 `config.json`（保未知键 / `_comment` / 手改）→ 就地生效（网关启停 / custom.css 热重载开关 / 沙盒主题定时器）→ `__zprism-cfg-ack` 回执；快照推送压制非在途覆盖（手改 config.json 能透到卡上），孤儿 pending 15s 自愈。
  3. 页面侧 `window.__zprism.config` 快照 API（pending > snapshot > acked 优先级）+ 设置卡六行控件，行内动态描述三态（保存中 / 已写入 / 失败回退）；`prismctl pause` 期间字节级不落盘、resume 后补消费。
  4. §5.1 修复：`linkTarget` 从 daemon 持续覆盖降为**首次种子**（attach 探针读 localStorage `ltSet`，仅未设置时随 omni push 下发），用户选择穿越 daemon 重启保持。
  5. OmniGateway 改实例常驻 + `syncOmniModule()` 启停，`thoughtModel` 热改免重启（每请求读 `translate` 配置）。
- **Composer 光标跟随棱镜边框辉光（`1fcf2f8`，17b-rim 模块）**：输入框外框随光标位置流转的主题色渐变描边（rAF 泊车 / 能见度暂停），新增离线套件 `cursor-rim-test.mjs`。
- **上下文试管 Tier-C 双列弹卡（`b53ac30` / `f9027ae` / `5bacd4a`）**：移除外挂迷你试管，HUD 珠子点击在试管条与双列弹卡间切换；大光学舞台 + 区块明细双列布局；遥测胶囊锚入 composer 工具条（新模块 `08c-vial-dock`）。
- **峰谷徽标 BigModel 编码套餐倍率（`73b614e`）**：`limitType` 自动识别编码套餐与普通 5h 窗口两套倍率体系，模型 / 供应商匹配收紧防误挂。
- **Outline 穿透 timeline 虚拟化（`4bbd662`）**：增强工作台大纲滚动穿透 timeline 虚拟化，新增离线套件 `outline-virtual-test.mjs`。

### 修复

- **HUD 设置弹卡被试管弹卡压住（`ef5eeb0`）**：浮动设置面板提级到试管 popover 之上。

### 变更

- **项目规范化（`58f09ea`）**：`AGENTS.md` 分层体系（根 / payload / tools）、`HANDOFF.md` 三层拆分（当前卡 + 历史归档）、[app/tools/check.mjs](app/tools/check.mjs) 统一离线编排器（套件清单 + 孤儿检测）、色值 / 构建新鲜度 / 版本一致性静态门禁、`.gitattributes` / `.editorconfig` / `.githooks/pre-commit` 与 GitHub Issue/PR 模板。

### 验证

- **20 套离线套件全绿**（本地 macOS，新增 `config-bridge` **19 断言**、`cursor-rim`、`settings-center` 扩至 **38 断言**（含桥专测 §9：快照驱动 / 开关入队 / ok 与失败回执 / 导入单条多键补丁）、`outline-virtual`；`session-follow` / `window-filter` 两套 mock-CDP 探针识别标记与解析同步适配）；`--fast` 亚秒门禁 6/6。
- **活体 32/32**（真实 DOM 点击、零合成 Escape、不 relaunch）：peak 切换 `config.json` `0600` 落盘且行内「已写入 config.json」；`omniModule` 卡上关 → 网关端口关闭（fetch reject）→ 卡上重开 → 网关复活（`/meta` 401 = token 钉死拒绝无凭据，即活）；`prismctl pause` 期间字节级不落盘；`linkTarget` 穿越 daemon 重启保持用户选择。
- 设置面板 A/B/C 交互预览（[poc/settings-preview/](poc/settings-preview/)）三档对比后落地 C 档混合布局。

## [0.16.0] - 2026-12-03

### 变更 — 工程演进：`boot.js` 模块化拆仓（Q6 拆仓阈值触发）

`app/payload/boot.js` 达 6,104 行，触发 [Q6](docs/absorption-plan-agy-powertools.md) 锁定的 6,000 行拆仓硬阈值。运行时仍保持**单文件零构建**的注入形态——拆的是源码组织，不是注入单元。

- **[app/payload/src/](app/payload/src/) 21 源模块 + [app/payload/build.mjs](app/payload/build.mjs) 构建器**：
  1. **纯机械切分**：接缝全部落在既有 `/* ---- 段横幅 ---- */` 与空行边界（`00-header` 版本哈希与包装器、`01-core-runtime` 代际清扫、`02-state` LS 键、`03-themes` 主题引擎、`04-i18n-format` 双语与格式化、`05-reset-tip` 重置卡悬停、`06-hud` HUD 面板、`07-effort` 档位条、`08-vial` 光学试管、`09-session` 会话跟随、`10-workbench` 工作台、`11-omni` 链接激活层、`12-thought` 思考字幕、`13-peak` 峰谷徽标、`14-custom-css`、`15-drafts` 草稿守护、`16-unread` 未读标题、`17-beam` 工作流光、`18-work-sync`、`19-api` 控制面、`20-boot` 挂载尾），零新增注释、零改码；拆分初版 bundle 与原文件 `cmp` **逐字节相等**，运行语义零漂移。
  2. **`build.mjs` 零依赖零转换**：显式有序 `MODULES` 清单（唯一组装真源，孤儿/缺失即抛错）+ 原子写（tmp+rename，同 daemon `atomicWriteFile` 纪律）+ `--check` 新鲜度模式；bundle 就是 `cat src/00…src/20`，daemon 的单文件 CDP 注入契约（`BOOT_HASH` 指纹、`var PRISM_HASH = ''` 占位符替换、`BOOT_VERSION` 正则提取）原样成立。
  3. **`app/tools/payload-build-test.mjs`（新，15 断言，CI `linux-fast` 第 13 套）**：清单完整性（无缺失/孤儿/重复、模块尾 `\n`）、bundle 逐字节新鲜度（手改 `boot.js` 即 FAIL）、注入契约不变式（`PRISM_HASH` 单占位、`PRISM_VERSION` SemVer 且先于 `window.__zprism` 入口守卫、`zpBootMain` defer 包装器与 `DOMContentLoaded` 尾注——镜像 ratchet 契约做交叉防线）、单模块 ≤1200 行棘轮、`--check` 全新/污染双向 CLI 契约（临时目录克隆验证）。
  4. **daemon 与 25 个 tools 消费者零改动**（继续读构建产物 `payload/boot.js`）；`PRISM_VERSION 0.15.0→0.16.0` 走 src→build 管线（`git diff` 恰一行）；`sandbox.js` 未动（`SANDBOX_VERSION` 保持 0.15.0）。
- **custom-css-test 测试侧竞态修复（既有问题，与拆分无关）**：`ev(BOOT_SRC)` 落在 document-start 时 mount 依设计 defer 至 `DOMContentLoaded`，套件未等待即调 `setCustomCss`——当日 Chrome 时序抖动下稳定复现 `rRev2 undefined`，A/B 归因（golden 0.15.0 同样失败）确认非拆分引入；补「API 挂载」等待断言（25→26 项）。
- **README/HANDOFF 口径修正**：「改 `payload/boot.js` 无需任何操作」与实现不符——daemon 是**进程启动时**一次性读取 payload，热升级实际入口 = 改 src → `node app/payload/build.mjs` → `./prismctl resume`（重启 daemon，app 零重启）→ 下一 tick 指纹比对自动重注入。

### 验证

- 16 套离线套件全绿（本地 macOS，`CI=true` 口径零 SKIP）：`static-ratchet` **47/47**（色值基线 `28/0/133` 零增长）、`payload-build` **15/15**（新）、`data-plane` **105**、`omni-gateway` **107**、`thought-gateway` **96**、`sandbox` **29**、`window-filter` **20**、`persist-orphan` **57**、`session-follow` **26**、`hud-i18n-quota` **32**、`hud-layer` **16**、`custom-css` **26**、`phase-c-ui` **22**、`omni-viewer` **21**（本地 macOS）、`launcher` **15**、`relaunch-guard` **12/12**。
- **生产零重启热升级实测**：`./prismctl resume` kickstart daemon → 日志 `injected payload v0.16.0#135a1a9c into target … (upgrade from 0.15.0#234f60be)`；活体探针 `ver 0.16.0 / hash 135a1a9cabb4392f` 且 HUD/试管/Omni 全挂载。
- 活体 `uitest-v15` **6/8**：两个 FAIL 探针归因为套件「静默会话」假设被本轮对话打破（宿主真实 `v4-stop` 挂载 + `isWorking()===true`，beam 收杆与未读 `(N)` 依赖工作态下降沿；历史 8/8 录于无轮次进行时），非回归。

## [0.15.0] - 2026-12-02

### 新增与加固 — Phase C：macOS 直启包装器 + `custom.css` 热重载 + 光学流光（Opt-In）+ 未读标题 `(N)`

- **macOS 可选直启包装器与草稿守护（[app/prismctl](app/prismctl)、[app/uninstall.sh](app/uninstall.sh)、[app/payload/boot.js](app/payload/boot.js) `PRISM_VERSION = '0.15.0'`）**：
  1. `prismctl launcher install | remove | status`：纯按需在 `~/Applications/ZCode (Prism).app` 生成轻包装 `.app`（`LSUIElement=true`、`dev.acfufu.zcode-prism.launcher`、自动复制 `ZCode.app/Contents/Resources/*.icns`、`exec /usr/bin/open -a "/Applications/ZCode.app" --args --remote-debugging-port=0 "$@"`、`lsregister -f` + `mdimport`）；写入归属标记文件 `.zcode-prism-launcher`，`install`/`remove` 与 `uninstall.sh` 严格拒绝符号链接与未托管目录。
  2. `boot.js` 新增重启前未发送草稿保护：对 `[data-testid="v4-composer-input"]`（兼容 Lexical `contenteditable` 与 `<textarea>`）按 `data-session-id` 索引防抖镜像至 `localStorage['__zprism-pending-drafts']`（15 分钟 TTL、`window.__zpDocId` 同页代际守卫、清空/发送即删防误回填、`pagehide`/`beforeunload` 兜底刷盘），重启后对空输入框静默恢复并清除条目。
- **用户 `custom.css` TOCTOU 安全热重载与卸载防误删（[app/custom-css.mjs](app/custom-css.mjs)、[app/daemon.mjs](app/daemon.mjs)、[app/payload/boot.js](app/payload/boot.js)、[app/payload/sandbox.js](app/payload/sandbox.js) `SANDBOX_VERSION = '0.15.0'`、[app/config.default.json](app/config.default.json)、[docs/CUSTOM_CSS_GUIDE.md](docs/CUSTOM_CSS_GUIDE.md)）**：
  - `config.default.json` 新增 `customCss`（默认 `"off"`）；用户文件路径固定为 `~/Library/Application Support/zcode-prism/custom.css`（256KB UTF-8 上限）。
  - `custom-css.mjs` 采用 `lstatSync` 拒绝符号链接 → `openSync(O_RDONLY | O_NOFOLLOW | O_NONBLOCK)` → `fstatSync` + 后置 `lstatSync` `dev:ino` TOCTOU 复检；`daemon.mjs` 3s tick 按 `dev:ino:mtimeMs:ctimeMs:size` 检出变化后携带递增 `revision` 热推至主页面与 `sandbox.js`，`<style id="zprism-custom-css">` 恒置 `<head>` 末尾赢过层叠，乱序 `revision` 忽略、关闭即清节点不删盘文件。
  - `app/uninstall.sh` 改为精准删除 `state.json`、`cooldown` 与受管 `ZCode (Prism).app`，**默认保留用户 `custom.css`**，仅显式传 `--purge` 时一并清理。
  - 新增 [docs/CUSTOM_CSS_GUIDE.md](docs/CUSTOM_CSS_GUIDE.md)，收录活体探证的稳定选择器、语义 `--color-*` 变量体系及「紧凑排版」「用户消息气泡微着色」配方。
- **光学输入框工作流光（Opt-In）与后台未读标题 `(N)`（[app/tools/probe-working-state.mjs](app/tools/probe-working-state.mjs)、[app/payload/boot.js](app/payload/boot.js)、[app/config.default.json](app/config.default.json)）**：
  - 先行通过只读探针 `probe-working-state.mjs` 在活体 ZCode 4.x 采证 `[data-testid="v4-stop"]`、`[data-reasoning-streaming-text]`、`[data-testid^="v4-turn-navigator-item"][data-running="true"]` 组合信号与 `.chat-composer-input-surface` 几何及 `--color-destructive` / `--color-warning` / `--color-brand` 变量名。
  - `ComposerWorkingBeam`：在 `.chat-composer-input-surface` 外框叠加 DPR≤2 的 WebGL2 圆角矩形 SDF 画布（空闲 0 GPU 泊车 rAF、`document.hidden` 100% 暂停、`!document.hasFocus()` 降频至 ~20fps、聚焦 60fps、`webglcontextlost`/无 WebGL 自动退化 SVG 圆角描边、`zpAddDisposer` 显式 `deleteBuffer`/`deleteProgram`/`WEBGL_lose_context`）；HUD 齿轮面板新增 1 行 `BEAM`（`OFF`/`主题色`/`配额色`，默认 `OFF`），配色零新增硬编码色值（色值棘轮维持 `28 / 0 / 133`）。
  - `config.default.json` 新增 `unreadBadge`（默认 `"on"`）：失焦期间轮次完成自增 `(N) ` 窗口标题前缀，带同步 `titleLock` + `titleLastWritten` 与 `<head>` `MutationObserver` 防宿主覆写，窗口 `focus` 及卸载/热更新彻底剥离。
- **验证与 CI**：
  - 新增 [launcher-test.mjs](app/tools/launcher-test.mjs)（`15/15`）、[custom-css-test.mjs](app/tools/custom-css-test.mjs)（`25/25`）、[phase-c-ui-test.mjs](app/tools/phase-c-ui-test.mjs)（`22/22`）及活体 [uitest-v15.mjs](app/tools/uitest-v15.mjs)（`8/8`），扩展 [static-ratchet-test.mjs](app/tools/static-ratchet-test.mjs)（`47/47`）并同步接入 [.github/workflows/ci.yml](.github/workflows/ci.yml)（`linux-fast` + `macos-guard` 含 `zsh -n` 校验）；活体 `launchctl kickstart` 零重启热升级（`0.14.1#77455158 → 0.15.0#21c2342b → 0.15.0#e0c98464`，ZCode `<zcode_pid>` 不变）。

## [0.14.1] - 2026-12-02

### 新增与加固 — Phase B：Omni 外部编辑器精确跳行 + 数据面速度防失真 / 掉缓存异常 / 吞吐折线图

- **Omni 外部编辑器与终端精确跳行（[app/omni.mjs](app/omni.mjs) `OMNI_GATEWAY_VERSION = '0.10.0'`、[app/payload/boot.js](app/payload/boot.js) `PRISM_VERSION = '0.14.1'`、[SECURITY.md](SECURITY.md)）**：
  1. 新增只读白名单发现 `discoverOpenWithApps()`（60s 缓存，扫描 `/Applications`、`~/Applications` 及内置 `Terminal.app` 路径，涵盖 VS Code / VS Code Insiders / Cursor / Windsurf / Trae / Zed / Sublime Text / JetBrains 全家桶 / Android Studio / Xcode 及 iTerm / Ghostty / Warp / WezTerm / Kitty / Alacritty / Terminal）；`GET /open-with/apps` 仅返回 `{ id, label, kind }`，绝不暴露本机可执行路径。
  2. 新增 `POST /open-with`（`{ path, appId, line?, column? }`）：**强制 `X-ZPrism-Token` 请求头鉴权且拒绝 URL `?token=` 查询参数**；经 `vetFile()` / 目录目标 `isSensitivePath` + `realpath` 复检 + `isDirectory` 防穿越；`appId` 严格匹配实时白名单、`line`/`column` 仅接受 `1..1_000_000` 正整数；服务端自行拼装参数并以 `spawn(..., { detached: true, stdio: 'ignore', shell: false })` 派生后 `.unref()`。同步更新 [SECURITY.md](SECURITY.md) 安全边界说明。
  3. `boot.js` 右键菜单对文件链接追加紧凑「用外部工具打开」分组（优先前 4 个编辑器 + 1 个终端，未检出时静默省略），`omniPeelToken()` 提取 `:L:C` 列号透传；修复 `#zprism-omni-menu` 展开时被同置顶 HUD 遮挡的层级问题。
- **数据面速度防失真与掉缓存异常（[app/data.mjs](app/data.mjs)）**：
  - 导出 `isBufferedTailFlush(genMs, fullMs, outputTokens)`：识别 `genMs < 1500 && fullMs > 0 && (genMs / fullMs) < 0.06 && outputTokens >= 500` 的缓冲尾包冲刷，回退采用 `fullMs` 参与 `lastTps` 与加权 `sessionAvgTps`。
  - `fetchSpeed()` 向后兼容扩展 `peakTps`（`genMs >= 3000 && outputTokens >= 100` 持续流式样本经 `max(Q3 + 1.5*IQR, Q3 * 1.25)` 去离群峰值，无持续样本时回退全体有效样本）、`recent`（最近最多 14 次有效主对话 `[{ idx, tps, out, ttftMs, ts }]`）与 `cacheAnomaly`（同模型 `0 <= gapMs <= 180_000`、跨 `compact` 豁免、上轮 `cacheRead >= 4000` 且命中率 `>= 50%` 时检测 `cleared` / `dropped`）。
- **试管 Popover 微型吞吐折线图与告警胶囊（[app/payload/boot.js](app/payload/boot.js)）**：
  - `recent.length >= 3` 时渲染 240×48px 原生 SVG 贝塞尔面积折线图（均值虚线、末点光晕、hover 十字准线与 `xMidYMid meet` 坐标校正读数 `#idx · tok/s · TTFT`）及 `peak speed` / `稳健峰值` 行；`cacheAnomaly` 非空时于缓存读数行右侧挂 `--color-warning` 告警胶囊与悬停拆解。全部配色严格走 `--color-*` 语义变量（色值棘轮维持 `boot.js: 28`）。
- **验证与测试**：
  - 扩展 [data-plane-test.mjs](app/tools/data-plane-test.mjs)（`105/105`）、[omni-gateway-test.mjs](app/tools/omni-gateway-test.mjs)（`107/107`）、[hud-i18n-quota-test.mjs](app/tools/hud-i18n-quota-test.mjs)（`26/26`）、[thought-gateway-test.mjs](app/tools/thought-gateway-test.mjs)（`96/96`）及活体 [uitest-v10.mjs](app/tools/uitest-v10.mjs)（`18/18`）、[uitest-v05.mjs](app/tools/uitest-v05.mjs)（`27/27`）；[static-ratchet-test.mjs](app/tools/static-ratchet-test.mjs) `45/45`（色值基线 `28 / 0 / 133` 不变）；活体 `launchctl kickstart` 零重启热升级（含同版本跨指纹热更新 `0.14.1#2ea69f36 → 0.14.1#77455158`，ZCode `<zcode_pid>` 不变）。

## [0.14.0] - 2026-12-02

### 新增与加固 — Phase A：思考翻译引擎质变 + 热升级指纹 / WebGL 显式释放 / 原子写盘 / 隐藏态降耗

- **思考翻译引擎（[app/translate.mjs](app/translate.mjs)，`TRANSLATE_VERSION = '0.14.0'`）**：
  1. 新增 4 遍防冲突技术 Markdown 掩码 `maskTechnicalMarkdown()` / `unmaskTechnicalMarkdown()`：预扫描既有 `{{n}}` 避免撞号，依次掩码围栏代码块（` ``` ` / `~~~`，保留 `\r\n`）与独立分隔线、行内反引号、括号配平的 HTTP/HTTPS URL、POSIX 绝对/相对路径与常见项目文件名；还原容忍 `{ { 0 } }` / `｛｛0｝｝` 漂移并返回 `{ text, ok, missing }` 审计结果。
  2. 主路 Google GTX 改为 `POST`（`application/x-www-form-urlencoded;charset=UTF-8`）解除 GET 长度上限；新增 Microsoft Edge 免费端点回退（`translateWithEdge` / `parseEdgeResponse`），维护 10 分钟粘性通道 `TRANSPORT_STICKY_MS`；丢占位符时自动回退且不写入缓存，全部免费通道失败绝不静默切换 GLM。
  3. 新增 `shouldSkipTranslation()`（`isMostlyCjk()` 复用）：掩码并剔除 `{{n}}` 与 2–6 位大写缩写后仅统计 `\p{Script=Han}` 占比，中文目标下识别日文假名/韩文谚文不跳过。
  4. `sentenceCut()` 与新增 `splitSafeChunks()` 保护围栏代码块和 `{{n}}` 不被劈断；`translateWithGlm()` / `cacheKey()` 支持可选 `contextPrev`（截取末尾 `<= 400` 字注入 system 提示词）。
- **内容指纹与原子落盘（[app/daemon.mjs](app/daemon.mjs)）**：
  - 计算 `BOOT_HASH` / `SANDBOX_HASH`（16 位 SHA-256）并在注入时写入载荷，`attachToPages` / `attachToSandboxes` 同时校验 `version` 与 `hash`，同版本热改载荷自动卸载重注。
  - 新增 `atomicWriteFile()`（同目录 `wx` + `0o600` + `renameSync` + `finally unlinkSync`），替换 `saveState()` / `markCooldown()` 的裸 `writeFileSync`。
- **渲染层生命周期与降耗（[app/payload/boot.js](app/payload/boot.js) `PRISM_VERSION = '0.14.0'`、[app/payload/sandbox.js](app/payload/sandbox.js)）**：
  - `boot.js` 与 `sandbox.js` 入口守卫校验 `hash` 并暴露 `window.__zprism.hash` / `window.__zprismSandbox.hash`。
  - `vialGlSetup()` 记录 `buf`，`vialInitGl()` 注册 `vialDisposeGl()` 至 `zpAddDisposer`（按 `deleteBuffer` → `deleteProgram` → `WEBGL_lose_context.loseContext()` 显式释放），`vialPhys()` 监听 `prefers-reduced-motion` 动态变化。
  - `zpAddInterval(fn, ms, { pauseWhenHidden: true })` 接入 `effortRowSync`（2s）、`omniScan`（2.5s）、`thoughtTick`（350ms）、`peakBuild`（30s），`omniInitTimer`/`thInitTimer` 同步跳过隐藏态，恢复可见时通过 `visibilitychange` 立即补扫。
- **验证与测试**：
  - 扩展 [thought-gateway-test.mjs](app/tools/thought-gateway-test.mjs)（`96/96`）、[persist-orphan-test.mjs](app/tools/persist-orphan-test.mjs)（`57/57`）并适配 [uitest-v06.mjs](app/tools/uitest-v06.mjs) GTX POST stub；`CI=true` 离线 12 套全绿；活体 `launchctl kickstart` 零重启热升级（含同版本跨指纹热更新 `0.14.0#745168d4 → 0.14.0#9380e917`）及 `uitest-v10` `17/17 PASS` 验收通过。

## [0.13.1] - 2026-12-02

### 优化与修复 — 资源占用审计五项落地（稳态 CPU ~6–7% 降至 ~0.55% 个核）

- **背景**：[docs/resource-usage-audit.md](docs/resource-usage-audit.md) 实测暴露三处持续空转（daemon 每 30s 派生 `lsof` ≈ 3.6% 核、v0.11.0 水位全表扫描 18ms×2/3s、渲染层热升级旧代不回收且 700ms `placeVial` 无守卫）以及配额重复拉取（~174 次/小时）与 `__zprism-omni-open:*` 键无限增长。本版全部收口。
- **daemon（[app/daemon.mjs](app/daemon.mjs)）**：
  1. `detectAppCached()` 在缓存 pid 存活且 CDP 健康附着（`attachedPort` 非空、零 miss）时跳过 `ps+lsof` 重扫，非稳态 TTL 拉到 10 分钟，`relaunchWithCdp()` 保留 TERM 前无缓存 `detectApp()` 复检；45s 实测窗内 `lsof` 派生次数 **0 次**。
  2. 删除重复的 `quotaLoop` 定时器，合并为单一 `refreshRemoteQuota()`（启动预热 1 次、`pushData` 每 5 分钟刷新 1 次），清理只写不读的 `lastQuotaAt`；出站 HTTPS 由 ~174 次/小时降至 **~36 次/小时**（降 79%）。
  3. 每次刷新（`pushData` / `pushLocalData` / `sidChanged`）复用单次 `readUsageWatermark()`；`UNMOUNT_SNIPPET` 同步接入 `window.__zpCleanup()`。
- **数据面（[app/data.mjs](app/data.mjs)）**：
  1. `readWatermark()` 拆分为 `MAX(rowid)` + `COUNT(*)` + 近 2000 行尾部 `MAX(completed_at)`，保留 60s 全表校准兜底；导出 `readUsageWatermark()` 并支持 `fetchUsage(wm)` / `fetchSpeed(sid, wm)` 复用，消除单次刷新双扫。
  2. `fetchSpeed()` 子代理聚合改为两步查询（先递归 CTE 查 `session` 拿子会话 ID，无子代理直接返回，有子代理按 500 分块 `WHERE session_id IN (...)` 自动命中 `model_usage_session_turn_idx`，不硬编码 `INDEXED BY` 兼容无索引测试库）；活库实测无子代理 **0.077ms**、百级子代理父会话 **0.855ms**（原 17ms）。
  3. `providerFirstChunkImmediate()` 已稳定 provider（样本 ≥ 5）缓存 10 分钟，避免每次水位变动重跑 9ms 回归查询。
- **渲染层（[app/payload/boot.js](app/payload/boot.js)，`PRISM_VERSION` 升至 `0.13.1`）**：
  1. 新增本代资源注册表（`zpAddInterval` / `zpAddListener` / `zpAddObserver` / `zpAddDisposer` → `window.__zpCleanup`），在 `zpSweepStale()` 与 `UNMOUNT_SNIPPET` 对称调用，热升级/卸载时 100% 释放定时器、观察者、全局监听与 rAF；将原在 `zpStart()` 前执行的主题观察者与两个定时器收进挂载期，同版本 `touch()` 零分配。
  2. 移除 `placeVial`（700ms）与 `wbPlaceTrigger`（900ms）轮询，改为针对 `composer`/`#zprism-hud`/`timeline` 的 `ResizeObserver` + `window.resize` + 锚点变化触发，坐标未变不写样式；`html.dark` 翻转同步并入主题 `MutationObserver`。
  3. `omniExternalOpen()` 改为单一有界键 `__zprism-omni-open`（上限 16 条、60s TTL、剥除 `token=`/`t=` 参数），启动自动清扫历史 `__zprism-omni-open:*` 键；`thBuildSub()` 开头清除已有 `#zprism-thought-sub` 防重。
- **验证与复测**：
  - 离线 12 套（`CI=true` 零 SKIP）合计 **471/471 PASS**（新增 14 项：`static-ratchet` 45、`data-plane` §13 85、`persist-orphan` Scenario F 46、`relaunch-guard` 12 及其他 8 套全绿）。
  - 活体零重启热升级 `0.12.6 → 0.13.1`（ZCode `<zcode_pid>` 不变）；活体 6 套合计 **111/111 PASS**（`probe-v093-accept` 10、`uitest-v03` 26、`v04` 19、`v05` 24、`v07` 15、`v10` 17）。
  - 实测资源占用：daemon 繁忙态 CPU **0.27% 个核** + `lsof` **0 次**（原合计 ~4.8%–5.6%）；活页新代渲染层 20.5s **0.28% wall**（`placeVial`/`wbPlaceTrigger` 均 0ms）；纯净 6 代热升级文档 10s 活 scriptId **= 1**（**0.30% wall**）；综合约 **0.55% 个核**（详见 [docs/resource-usage-audit.md](docs/resource-usage-audit.md) §9）。

## [0.13.0] - 2026-12-02

### 新增 — 账号家族（region）贯穿：credentials 键家族 + monitor 域名区域适配

- **背景**：v0.12.6 只修了控制台链接跟随；`credentials()` 仍写死读 `builtin:bigmodel-*` 两把 key、`MONITOR_URL` 仍写死 `open.bigmodel.cn`——zai-only 账号（`builtin:zai-coding-plan` entitled）的额度面完全不可用。两处本质是同一概念「账号家族」，与 host 自身的分发同构（app.asar `resolveAccountProviderQuotaUrl: Di(e) ? buildZaiQuotaUrl : buildBigModelQuotaUrl`，同路径 `/api/monitor/usage/quota/limit`、按家族 origin）。
- **实现**（[data.mjs](app/data.mjs)，daemon 侧；payload 不动，`PRISM_VERSION` 保持 `0.12.6`）：
  1. **家族表** `REGION_FAMILIES`（新增导出）：每家族一组 `{codingPlan, startPlan, monitorOrigin}`——bigmodel `open.bigmodel.cn`（活体验证过）；zai `https://z.ai`（按 host `ZAI_*` 业务域常量模式，**待首个 entitled zai 账号实证**，错了由既有 401/403 冻结 fail-closed）。
  2. **credentials() 家族化**：provider id 从家族表取，返回值带 `region`；错误消息家族化（`coding-plan apiKey not found in v2 config (builtin:zai-coding-plan)`）。**缓存键掺入 region**：region 翻转而 v2 config 未动（mtime 不变）时必须立即换家族，不供旧 key——本条是本设计最容易漏的坑，立了专门回归用例。
  3. **monitor 动态化**：`MONITOR_URL` 常量改为 `familyFor(region).monitorOrigin + MONITOR_PATH`；header 形态不变（plain key，无 Bearer）。
  4. **冻结免费搭车**：region 翻转 → key 换 → fingerprint 变 → 既有 401/403 冻结自解，零新机制（§12 (c) 双向验证）。
  5. **`ZPRISM_REGION=zai|bigmodel` 强制覆盖**（3 行，同 `ZPRISM_V2_CONFIG` 钩子范式）：拿到 zai 账号后可单腿实测。
- **不变式**：双 entitled 维持 bigmodel（额度面锚定，与 v0.12.6 一条规则管三件事）；对现 bigmodel-only 用户零行为变化（同 key 同 URL）；`fetchResetStatus`/MCP 的三件套 header 不动（`zcode.z.ai` 统一网关按 JWT 分流）。
- **测试教训**：§12 首跑三红，根因是**夹具 mtime 撞车**——两次 `writeCache` 落同一毫秒且对称 payload size 相同（均 180B），`path+mtime+size` 热载键误判「文件没变」（§11 之前能过纯属跨毫秒运气的潜在不稳定）；修法为夹具改单调递增序列号定值 bump。另 §12 (c) 断言修正：首次 401 是裸错误（`monitor HTTP 401`），冻结暂停消息（`paused after HTTP 401`）在第二次调用。
- **套件**：[data-plane-test.mjs](app/tools/data-plane-test.mjs) 新增 §12 八断言（bigmodel 家族 / 未动 config 翻转防 stale-creds / 首次 401 裸错误 + 二次冻结消息 / 翻转自动解冻打 zai origin / env 双向强制 / 缺键家族化 fail-closed），合计 **79/79**。
- **验证边界**：bigmodel 腿活体可全验证；zai monitor 腿（origin、header 同形性）无 entitled 账号不可实证，按 host 模式实现 + 桩断言，标注待回验。

## [0.12.6] - 2026-12-02

### 修复 — 官方用量控制台链接区域适配（bigmodel / zai）

- **背景**：v0.12.4 砍掉 HUD 水位条跳转后，全 UI 唯一用户可见的控制台入口是试管浮层的「官方用量控制台」链接，但它写死 `https://z.ai/manage-apikey/subscription`（zai 国际控制台）——bigmodel（智谱国区）账号点开是错的台，UI 里实际没有任何一个指向正确控制台的入口。
- **host 依据**（app.asar 逆向，2026-12-02）：host 注册表按账号家族分 manage 链接——zai 用注册表字面量 `https://z.ai/manage-apikey/subscription`；bigmodel 经 `buildBigModelCodingPlanTeamManageUrl` → `resolveBigModelApiOrigin`（production 源 `https://bigmodel.cn`）拼路径 `/coding-plan/team/plans`，即 **`https://bigmodel.cn/coding-plan/team/plans`**（无 individual 变体，host 对 bigmodel 全系用这一条）。
- **实现**：
  1. [data.mjs](app/data.mjs)：新增 `resolveRegion()` / `usageConsoleUrl()` / `USAGE_CONSOLE_URLS`——区域读宿主权益缓存 `~/.zcode/v2/coding-plan-cache.json` 的 `entryStatus`（mtime 热载，同 credentials 范式）：仅 zai coding plan entitled → `zai`，其余（bigmodel entitled / 双 entitled / 缓存缺失 / 损坏）一律 `bigmodel` 兜底，与 credentials/MONITOR_URL 的 bigmodel 锚定同极，保证链接永远配对 HUD 额度数据的来源；永不抛错。
  2. [daemon.mjs](app/daemon.mjs)：`dataPayloadFor` 附带 `usageUrl`，随既有数据推送通道下发，无新增出站请求。
  3. [boot.js](app/payload/boot.js)（`PRISM_VERSION` 升至 `0.12.6`）：`USAGE_URL` 降级为兜底常量，`setData` 接收推送的 `usageUrl`（仅接受 `https://` 前缀，非法值忽略），`openUsage()` 改走可变 `usageUrl`。
- **边界**：本版只修控制台链接跟随；monitor 域名与 credentials 的 bigmodel 写死仍按原样（zai-only 账号的额度面适配另立）。
- **套件**：[data-plane-test.mjs](app/tools/data-plane-test.mjs) 新增 §11 六断言（缺缓存兜底 / bigmodel / 双 entitled 锚定 / zai-only 翻转 / mtime 热载回翻 / 损坏兜底），合计 71/71；[uitest-v03.mjs](app/tools/uitest-v03.mjs) §8 增至 5 断言、套件 24 → 26（推送跟随 + 非 https 忽略；openUsage 形状断言改为环境无关——活体页面已带 daemon 真推的 usageUrl,z.ai 兜底常量只在推前成立；openUsage 期间 stub `window.open` 不再真开标签页）。

## [0.12.5] - 2026-12-02

### 新增 — 常驻浮层层级开关（置顶 / 普通）

- **背景**：HUD、上下文水位计等常驻浮件以 int32 顶格 z-index 浮在一切之上——宿主开命令面板/弹窗/下拉菜单时 HUD 仍压在其上，遮罩之上再叠一层仪表读数。新增「层级」设置：**置顶**（默认，= 现状）或**普通**（沉到宿主弹层之下、页面正文之上，仍可见可拖拽可交互）。归类口径一句话：「常驻的跟开关，召唤的永远在最上」——常驻三件（HUD/隐藏珠子、水位计、工作台入口钮）跟随开关；召唤/瞬时件（试管浮层、OUTLINE、omni 面板/菜单/toast、思考字幕）不受影响永远顶格。
- **实现**（[app/payload/boot.js](app/payload/boot.js)，`PRISM_VERSION` 升至 `0.12.5`）：
  1. **根属性驱动**：`documentElement[data-zp-layer="normal"]` 一颗属性原子翻转三件——降档 CSS 追加在各 style 块基础规则闭合之后，靠属性选择器特异性压过基础 id 规则；降档值 `ZP_LAYER_NORMAL_Z=40`，常驻三件取 42/41/40 保持顶格层的相对次序（HUD > 水位计 > 入口钮）；
  2. **活体定值**：2026-12-02 热升级后对真宿主实测 z 全景——宿主内容/装饰层 `z=10/20`（均 `pointer-events-none`）→ **prism 普通档 40-42** → radix popper/下拉 `z=50` → 宿主浮层级 `z=9999`（[probe-layer-z.mjs](app/tools/probe-layer-z.mjs)，探针只读、测量后恢复置顶）——40 恰落「正文之上、宿主弹层之下」，弹窗/菜单可盖住普通档，正文与装饰层盖不住；
  3. **设置行与持久化**：gear 面板 QUOTA 行后新增「层级」行（置顶/普通 双按钮，en/zh 双语 label+title），LS `__zprism-layer`（`'top'|'normal'`，默认 top，显式存储同 quota-mode 范式）；`normLayerMode` 接受 置顶/普通/ONTOP/ALWAYS 别名，非法值原样返回当前档；
  4. **API 与生命周期**：`__zprism.setLayerMode()/getLayerMode()`（与 `setQuotaMode` 同范式）；`zpStart` 挂载即恢复，`zpSweepStale()` 与 [daemon.mjs](app/daemon.mjs) `UNMOUNT_SNIPPET` 同步补 `data-zp-layer` 清理（static-ratchet 卸载对称守卫覆盖）。
- **套件**：新 [hud-layer-test.mjs](app/tools/hud-layer-test.mjs) **16 断言**——默认顶格与 LS/根属性初始态、三件降档 42/41/40 且次序不变、召唤件（试管浮层/OUTLINE/omni/toast/字幕 CSS）全程顶格、合成 `z=60` 宿主遮罩下 `elementFromPoint` 行为双向断言（置顶盖住遮罩 / 普通被遮罩盖住而召唤浮层仍盖住遮罩）、珠子随档、别名与非法值、ZH 本地化、reload 与全新 mount 持久化；CI `linux-fast` 增至 10 套。
- **测试与验证**：离线 12 套全绿（2026-12-02，合计 **443/443**）：`static-ratchet` **44**、`data-plane` **65**、`omni-gateway` **86**、`thought-gateway` **65**、`sandbox` **29**、`window-filter` **20**、`persist-orphan` **39**、`session-follow` **26**、`hud-i18n-quota` **20**、`hud-layer` **16**、`omni-viewer` **21**（本地）、`relaunch-guard` **12**；活体热升级 `0.12.4 → 0.12.5` 经 `launchctl kickstart` 零重启完成（宿主 `<zcode_pid>` 不变，daemon 重载），实会话 [probe-v093-accept.mjs](app/tools/probe-v093-accept.mjs) **10/10**、[uitest-v10.mjs](app/tools/uitest-v10.mjs) **17/17** 全绿。

## [0.12.4] - 2026-12-02

### 移除 — HUD 配额/重置行的浏览器跳转（避免与宿主原生重置入口歧义）

- **背景**：PRISM HUD 的 5H/WEEK/MCP/重置卡区域整行可点，点击经 `window.open` → 宿主 openExternal 打开 `https://z.ai/manage-apikey/subscription`——但宿主 ZCode 自带原生额度面板（含重置卡原位消费），浏览器跳转构成第二个语义含混的重置入口（胶囊 `↺ n` 看似重置按钮，实际只是开网页）。2026-12-02 已逆向确认原生直连 API 契约（`POST /api/v1/coding-plan/reset/use` 等，双凭据与 PRISM 现有 `/reset/status` 同构），直连重置作为后续候选，本期先裁撤跳转。
- **移除**（[app/payload/boot.js](app/payload/boot.js)，`PRISM_VERSION` 升至 `0.12.4`）：
  1. 配额行 / RESET 回退行去掉 `zp-link` 类与 `cursor:pointer`/hover 高亮 CSS——HUD 配额区改为纯展示，重置卡胶囊仍展示张数与到期（只读口径不变）；
  2. `#zp-body` 点击委托删去 `.zp-link → openUsage()` 分支（`#zp-eff` 精力档轮换保留）；
  3. i18n 行 title 去掉「打开官方用量控制台」承诺（en/zh 同步），`openUsageTitle` 键随用点消亡移除；试管浮层的「官方用量控制台 ↗」显式链接与 `__zprism.openUsage()` API 保留（无歧义的显式入口）。
- **套件**：[uitest-v03.mjs](app/tools/uitest-v03.mjs) 第 8 节反转为无跳转断言（行无链接可供性、行点击零 `window.open`、API 仍返 URL），总项数 24 不变；第 11 节弹层断言修掉 v0.12.3 双语化遗留的英文字面量（`indexOf("CONTEXT")` → 结构断言 `.zp-v-head` + `/CONTEXT|上下文/`）——活体 ZH 模式下旧断言必 FAIL，非本期回归。

## [0.12.3] - 2026-12-02

### 新增 — HUD/试管双语 i18n + 配额计数模式 + 隐藏态改 ◆ 宝石珠子

- **HUD + 上下文试管 UI 语言切换**（[app/payload/boot.js](app/payload/boot.js)，`PRISM_VERSION` 升至 `0.12.3`）：EN/中文 切换，LS 持久化；HUD chrome、body 行、试管浮层/tooltip 活体重渲染；mutation-observer 守卫压制升级前旧代英文定时器写入（保持 ZH 不被回写英文）。
- **配额计数模式**：已用 count-up / 剩余 count-down 两种显示（% + left/limit）；超限钳 0%，零上限避免假 %。
- **隐藏可供性重设计**：`hide()` 改挂 `zp-hidden` class——HUD 缩成 ◆ 宝石珠子（带 sync 小点，静置透明度 .55，每次挂 class 播提示动画自报存在），不再 `display:none`，隐藏后始终留可见回归入口；干净点击还原，拖拽照常移位；LS `__zprism-hud-hidden` 语义不变，升级前已持久化的隐藏态 boot 时迁移为珠子而非继续隐身。
- **套件**：新 [hud-i18n-quota-test.mjs](app/tools/hud-i18n-quota-test.mjs) **20 断言**（双语渲染契约 / 配额模式与边界 / 别名归一 / LS 跨 reload 持久化 / 珠子契约：形态、点击还原、boot 还原、透明度下限 ≥0.5）；[uitest-v10.mjs](app/tools/uitest-v10.mjs) 快照/还原扩 lang + quotaMode，隐藏 flag 改读 `zp-hidden` class 并经 `__zprism.hide()` 还原；新 [probe-hud-pebble.mjs](app/tools/probe-hud-pebble.mjs) 只读活体探针——首跑即抓到静置 0.32 透明度的珠子实际不可见，促成透明度下限与提示动画；CI `linux-fast` 注册 `hud-i18n-quota-test`（9 套）。
- **测试与验证**：离线 10 套全绿（2026-12-02，合计 **406/406**：`static-ratchet` 44、`data-plane` 65、`omni-gateway` 86、`thought-gateway` 65、`sandbox` 29、`window-filter` 20、`persist-orphan` 39、`session-follow` 26、`hud-i18n-quota` 20、`relaunch-guard` 12）；活体热升级 `0.12.1 → 0.12.2 → 0.12.3` 经 daemon kickstart 零重启完成，probe 实测珠子在 viewport 内透明度 0.55；用户验收通过。

## [0.11.1] - 2026-12-02

### 修复 — 工作台 OUTLINE 会话串台（outline 加入会话跟随）

- **症状**：左侧 OUTLINE 把不同会话的用户轮次混在一起（如当前项目会话与其他项目会话的提问交错同列），点击条目跳不到正确位置——要么落在当前会话的另一条消息上，要么四处滚跳找不到行。
- **根因**（2026-12-02 活体 CDP 探针）：outline 的会话身份取自 `[data-testid="v4-session-title"]` 的**文本**，而当前宿主构建该节点存在但渲染为空 → 所有会话 key 同为 `''` → `wbHarvest` 的 `key !== wbConvKey` 永不成立，`wbTurns` 跨会话切换**永不清空**；而 `data-row-id` 是**每会话独立**的小整数，新会话复用 id 1..n 的行被 `wbTurns.has(id)` 拦下，注册表里挂的仍是上一会话的文案（试管 v0.11.0 已改用 `data-session-id`，outline 未跟上——两条同源信号只改了一条）。
- **修复**（[app/payload/boot.js](app/payload/boot.js)，`PRISM_VERSION` 升至 `0.11.1`）：
  1. `wbSessionKey()` 改读 pane 原生 `data-session-id`（与 v0.11 试管同源锚点：页面内恰一个活节点、切换即翻转），title 文本仅作无 sid 宿主的回退，key 加 `sid:` / `title:` 前缀防两类来源混同；
  2. `zpOnSessionCheck()`（属性翻转去抖回调）顺带调度 wb 收割——wb 自身观察器只盯 childList，纯属性翻转（空会话切换、行替换与翻转入同一 React commit）也要触发重收割；
  3. 检测到会话切换时若 outline 弹层开着，收割末尾强制重渲染列表——上一会话的串台列表不再停留在屏上（旧列表条目点击只会空跳：id 已不在注册表）。
- **套件加固**（[app/tools/omni-viewer-test.mjs](app/tools/omni-viewer-test.mjs)）：波形 scrub 断言先等 `<audio>` metadata（`duration` 就绪）再发——离线 peaks 解码先于 media metadata 解析完成画布即已着色，机器负载下旧立即探针间歇 `dur:null` FAIL；补 metadata 门后 3 连跑 21/21 确认消除。
- **测试与验证**：[session-follow-test.mjs](app/tools/session-follow-test.mjs) **26/26**（新增 5 条 outline 跟随断言：注册表按当前会话 prime、弹层列出当前会话轮次、**切换清空注册表且新会话复用同 row id 时取新会话文案**（复刻活体故障：同 id、换文案）、开着弹层切换强制重渲染、click-jump 脉冲落在当前会话对应行；判别性回退验证：还原旧 title-text identity 恰 2 FAIL）；离线 10 套全绿（2026-12-02，合计 **407/407**）：`session-follow` **26**、`data-plane` **65**、`omni-gateway` **86**、`thought-gateway` **65**、`static-ratchet` **44**、`sandbox` **29**、`window-filter` **20**、`persist-orphan` **39**、`omni-viewer` **21**、`relaunch-guard` **12**

## [0.11.0] - 2026-12-02

### 新增 — 上下文试管会话跟随（`data-session-id` 直读 + 空会话预填充语义）
- **数据层 per-session 取数**（[app/data.mjs](app/data.mjs)）：`fetchContext` / `fetchSpeed` / `fetchWorkspaceRoot` 增加可选 `sessionId` 参数——传入即 `WHERE session_id = ?` 严格查询：无任何完成行返回 `{ empty: true }` 无读数快照；最新完成行为 `compact`（新于最近 main_turn）返回 `{ compacted: true, empty: true }`；未传维持 presence → 全局最新口径，且 fill-source 过滤（`session_title` / `compact` 行不当水位）同步应用到全局路径——v0.10.2 的无过滤全局 pick 可能把 ~235 token 的标题行读成近零水位，属顺带修复（非字节级兼容）
- **缓存水位升级**：`readWatermark` 由裸 `MAX(rowid)` 改为 `(rowid, COUNT(*), MAX(completed_at))` 复合——用量行以 `running` 零值 INSERT、原地 UPDATE 补全完成（rowid/计数均不动），旧水位会把会话最后一轮的 speed/fill 缓存冻到下一行 INSERT 才解冻；`fetchContext` / `fetchSpeed` / `fetchUsage` 对齐模块头「失败以返回值表达、绝不 throw」契约（DB 缺失/损坏返回 null / 空形状，不再外抛）；`resetDataPlaneForTest` 补 `capacityOverride` 重置
- **daemon 会话跟随**（[app/daemon.mjs](app/daemon.mjs)）：attach probe 顺带读 `window.__zprism.getSessionId()`，per-target 记忆（主屏冻结在最后聚焦会话的 sticky 语义）；`(session, dbStamp)` 双键快照 memo（LRU 32，热键保活）；UI 切换在一个 tick 内即时重推（兜底通道，≤3s），且切换分支补 `refreshLocalMetrics` 防 usage 滞后；omni 载荷按会话携带 `wsRoot`；内建默认 `paused` 改 `true`（config.json 缺失/损坏时 fail-safe，与 config.default.json、SECURITY 口径一致）
- **前端**（[app/payload/boot.js](app/payload/boot.js)，`PRISM_VERSION` 升至 `0.11.0`）：挂载后读 pane 的 `[data-session-id]`（支持真实 `sess_` 格式校验及未发送新建草稿哨兵 `draft`）并暴露 `__zprism.getSessionId()`；attribute-filtered `MutationObserver` + 120ms 去抖盯切换，旧代闭包 `zpStale` 短路；切换至真实 `sess_*` 瞬间经网关 `GET /session` 即时拉取快路径（seq + 落地时 live-DOM askSid 双重防乱序/防跨会话重绘，fetch 带 3s 超时）；切换至新建草稿 `draft` 时零网关请求、前端直接切休眠试管并清空 HUD SPEED；stale-ctx guard 同时保护模块变量与渲染路径（外来推送不重绘试管亦不重绘 HUD SPEED 行）；快路径写 `wsRoot` 镜像 `setMeta` 校验、无效值清空防上一会话残留；空会话/草稿/已压缩渲染休眠试管（`opacity:.55`、无读数、文案区分 `no completed turn yet` / `compacted`），沿 openchamber「无读数而非 0」口径
- **网关**（[app/omni.mjs](app/omni.mjs)，`OMNI_GATEWAY_VERSION` 升至 `0.9.0`）：新增只读 `GET /session?sessionId=…`——与既有端点同源 token 鉴权（401 先于路由）、`sess_` 格式白名单 400 前置（provider 零触碰）、provider 关闭 403、provider 抛错 500 不倒监听、只回 `{ctx, speed, wsRoot}` 聚合（缺失字段归并 null）；`OPTIONS` 预检 + `ACAO:*` 服务 file:// 渲染器的 token-header fetch（无 token 读不到任何数据，与 `_serveFile` 先例一致）
- **审计加固**：[omni-workbench.mjs](app/omni-workbench.mjs) `%%INIT%%` 改函数型 replacement（字符串型会把文件名里的 `$'` / `` $` `` / `$&` 当 replace token 打穿整页内联脚本）；网关 `FALLBACK_PAGE` 补 HTML 转义（渲染器失效兜底页不再吃未转义 basename/path）；boot.js 三处 daemon 来源字符串（session 前缀 / model 名 / HUD models 行）入 innerHTML 前过 `wbEsc`；[install.sh](app/install.sh) node 探测加 `|| true`（`set -e` 下友好报错可达）；[uitest-v10.mjs](app/tools/uitest-v10.mjs) 夹具 `sessionId` 改为对齐活页 `getSessionId()` 以适配 `zpSessionFresh` 守卫
- **测试与验证**：新套件 [session-follow-test.mjs](app/tools/session-follow-test.mjs)（headless Chrome 真页面 + 真 OmniGateway 快路径 + mock CDP + fixture sqlite 兜底通道）**21/21**——含 boot.js 挂载竞态门（about:blank 的 readyState 也报 complete，等真实 pane 标记再注入）、两条守卫判别断言（回退验证：撤销修复恰 2 FAIL）及 `data-session-id="draft"` 空白草稿零请求休眠/拦截外推 3 条断言；SIGKILL 后 Chrome profile 清理竞态（ENOTEMPTY 崩溃/临时目录泄漏）以共享 `rmRf` helper（find-chrome.mjs 导出）接入五套件，window-filter-test 全绿断言后的收尾崩溃修复；离线 10 套全绿（2026-12-02，合计 **402/402**，CI 9 套 `CI=true` 零 SKIP + 本地 `omni-viewer`）：`session-follow` **21**、`data-plane` **65**、`omni-gateway` **86**、`thought-gateway` **65**、`static-ratchet` **44**、`sandbox` **29**、`window-filter` **20**、`persist-orphan` **39**、`omni-viewer` **21**、`relaunch-guard` **12**；CI `linux-fast` 增至 8 套 + `concurrency` 取消组；`omni-viewer-test` 因 MediaRecorder 专有编解码依赖维持本地 macOS 运行（ci.yml 已注明）；数据层回归补「原地 completion UPDATE 击穿 speed 缓存」判别断言；活体热升级与回归：`0.10.2 → 0.11.0` 经 `launchctl kickstart` 零重启完成（ZCode `<zcode_pid>` 零重启，daemon 重载），实会话上 [probe-v093-accept.mjs](app/tools/probe-v093-accept.mjs) **10/10**、[uitest-v10.mjs](app/tools/uitest-v10.mjs) **17/17** 全绿；设计文档 [docs/design-context-vial-session-following.md](docs/design-context-vial-session-following.md)

## [0.10.2] - 2026-12-02

### 新增与加固 — Phase 3：静态一致性棘轮 + 双 Job CI 门禁补全（吸收计划闭环）
- **纯 Node 静态一致性棘轮**（[app/tools/static-ratchet-test.mjs](app/tools/static-ratchet-test.mjs)、[app/tools/ratchet-baseline.json](app/tools/ratchet-baseline.json)，**44/44**）：
  1. **脚本边界与版本守卫**：锁死 [app/daemon.mjs](app/daemon.mjs) 中 `UNMOUNT_SNIPPET..PORT_FILE` 提取边界（供 `uitest-v06` / `uitest-v10` 正则提取）与 `SANDBOX_UNMOUNT_SNIPPET` 语法合法性；校验 `PRISM_VERSION` / `SANDBOX_VERSION` SemVer 合法性、声明位置先于入口守卫以及 `daemon.mjs` 版本提取一致性。
  2. **UNMOUNT 闭合与对称守卫**：静态提取 [app/payload/boot.js](app/payload/boot.js) 与 [app/payload/sandbox.js](app/payload/sandbox.js) 全部顶层 DOM/style ID（12 项）、`[data-zprism-owned]` 浮层（4 项）、宿主 `data-zprism*`/`data-zp-*` 属性（6 项）、CSS Custom Highlights（2 项）、`--zprism-sync` 与 Shadow DOM 清理项，校验 `daemon.mjs` `UNMOUNT_SNIPPET` 与 `boot.js` `zpSweepStale()` 100% 覆盖且严格对称。
  3. **document-start 顶层纯声明守卫**：正则字面量感知大括号配平静态检查 + `node:vm` `documentElement=null` 运行时仿真，锁死 `boot.js`（仅登记 `DOMContentLoaded` 回调）与 `sandbox.js` 顶层零 DOM 读写。
  4. **色值精准棘轮**：括号深度配平剥离 `var(--*, fallback)`（含嵌套 `rgba(...)` / `var(...)`），豁免 `THEMES` 调色板与 `:root` token 定义块；锁定基线 `boot.js` **28**、`sandbox.js` **0**、`omni-workbench.mjs` **133**；高于基线硬门禁 FAIL，低于基线 PASS 并输出 `HINT can tighten baseline`，支持 `--update-baseline` / `--baseline` / `--verbose`。
- **卸载缺口闭合与 POSIX 跨平台兼容**（[app/daemon.mjs](app/daemon.mjs)、[app/payload/boot.js](app/payload/boot.js)，`PRISM_VERSION` 升至 `0.10.2`）：`UNMOUNT_SNIPPET` 与 `zpSweepStale()` 同步补齐 `document.documentElement.removeAttribute('data-zprism')`；`daemon.mjs` `detectApp()` 由 BSD `ps -axo` 改为 POSIX 标准 `ps -eo` 以兼容 Linux CI。
- **跨平台 Chrome 探测与双 Job CI**（[app/tools/find-chrome.mjs](app/tools/find-chrome.mjs)、[.github/workflows/ci.yml](.github/workflows/ci.yml)）：
  - 新增纯 Node 跨平台 Chrome/Chromium 探测与启动参数 helper（支持环境变量、`darwin`/`linux` 路径与 PATH 扫描、Linux 自动附带 `--no-sandbox`/`--disable-dev-shm-usage`/`--disable-gpu`，且 `CI=true` 缺浏览器直接 FAIL 杜绝静默跳过），接入 [sandbox-test.mjs](app/tools/sandbox-test.mjs)、[window-filter-test.mjs](app/tools/window-filter-test.mjs)、[persist-orphan-test.mjs](app/tools/persist-orphan-test.mjs)、[omni-viewer-test.mjs](app/tools/omni-viewer-test.mjs)（同步补充 Linux TTF 字体候选）。
  - `.github/workflows/ci.yml` 拆分为 `linux-fast`（`ubuntu-latest`：语法检查 + `static-ratchet-test` + `data-plane-test` + `omni-gateway-test` + `thought-gateway-test` + Headless Chrome `sandbox-test` / `window-filter-test` / `persist-orphan-test`）与 `macos-guard`（`macos-latest`：`relaunch-guard-test`）。
- **测试与验证**：
  - 语法检查、`ci.yml` YAML 解析、棘轮三态自测（超基线 exit 1 / 低于基线 exit 0 + tighten HINT / `--update-baseline` 自动收紧）全部通过。
  - 9 套离线套件在 `CI=true` 零 SKIP 下全绿（合计 **353/353**）：`static-ratchet-test` **44/44**、`data-plane-test` **52/52**、`omni-gateway-test` **71/71**、`thought-gateway-test` **65/65**、`sandbox-test` **29/29**、`window-filter-test` **20/20**、`persist-orphan-test` **39/39**、`relaunch-guard-test` **12/12**、`omni-viewer-test` **21/21**。
  - 活体热升级与回归：`0.10.1 → 0.10.2` 经 `launchctl kickstart` 零重启完成（活体 ZCode `<zcode_pid>` 零重启，daemon 重载通过 `ps -eo` 准确识别并注入）；[probe-v093-accept.mjs](app/tools/probe-v093-accept.mjs) **10/10**、[uitest-v10.mjs](app/tools/uitest-v10.mjs) **17/17** 全绿。

## [0.10.1] - 2026-12-01

### 新增 — Phase 2：编码套餐重置卡状态（只读）+ 模型选择器峰谷倍率徽标
- **只读重置卡状态查询（`fetchResetStatus()`）**（[app/data.mjs](app/data.mjs)）：仅调用只读接口 `GET https://zcode.z.ai/api/v1/coding-plan/reset/status`，完全复用 `v2/config.json` 同源 `jwt`/`apiKey` 与 `Bigmodel-Target-Type: PERSONAL` 请求头（绝不触碰核销/领取/写接口）；白名单解析 `available_five_hour_resets` / `available_week_resets` 并过滤过期卡、兼容秒/毫秒时间戳；独立 2min TTL + 瞬时错误指数退避 + 401/403 按凭据指纹冻结；缺 JWT、非个人套餐或畸形载荷一律 fail-closed 返回 `null`。
- **纯本地峰谷倍率计算**（[app/data.mjs](app/data.mjs)、[app/config.default.json](app/config.default.json)）：新增 `DEFAULT_PEAK_RULES`、`normalizePeakRules()`、`isPeakTime()`、`resolvePeakMultiplier()`，默认内置 GLM Coding Plan 工作日 14:00–18:00 `Asia/Shanghai` 高峰/非高峰参考倍率（`GLM-5.4` `2.00×/0.67×`、`GLM-5.3-Flash` `0.60×/0.20×`、`GLM-5.3` `3.00×/1.00×`、`GLM-5` `3.00×/2.00×`），按最长前缀大小写不敏感匹配，未收录模型静默忽略；新增可选配置 `peakBadge`（默认 `"on"`）与 `peakBadgeRules` 覆盖表，零外部请求。
- **Daemon 数据下发与卸载清扫**（[app/daemon.mjs](app/daemon.mjs)）：`dataPayload()` 纳入 `reset`，`pushData()` 与 `quotaLoop()` 独立拉取 `fetchResetStatus()`；`attachToPages()` 首次/升级挂载时推送 `peak.configure(...)`；`UNMOUNT_SNIPPET` 同步清理 `#zprism-peak-style` 与 `[data-zprism-peak]`。
- **HUD 分周期重置卡胶囊与模型面板倍率徽标**（[app/payload/boot.js](app/payload/boot.js)，`PRISM_VERSION` 升至 `0.10.1`）：
  - HUD 按周期在 `5H` / `WEEK` 配额行标题右侧分别渲染主题自适应胶囊 `#zp-reset-5h` / `#zp-reset-week`（如 `↺ 3`，hover 显示对应张数与最近到期时间；缺失对应配额行时回退单独 `RESET` 行；无卡或失败零渲染）；暴露 `window.__zprism.getReset()` / `setReset()`。
  - 模型选择器（`[data-testid="composer-model-panel"]`）打开时，为匹配 GLM 模型行注入 `[data-zprism-peak]` 胶囊，使用 `--color-brand` / `--color-warning` 语义变量随主题与高峰/非高峰状态切换，tooltip 明示「参考倍率」；暴露 `window.__zprism.peak.{configure,state,scan,resolve}`；`zpSweepStale()` 同步清理 `#zprism-peak-style` 与 `[data-zprism-peak]`。
- **探针修正**（[app/tools/probe-model-menu2.mjs](app/tools/probe-model-menu2.mjs)）：扩展扫描 `[data-testid="composer-model-panel"] [role="option"]`，改用外部 `pointerdown` 关闭菜单（避免合成 `Escape` 误中断 CLI）。
- **测试与验证**：
  - 语法检查与 8 套离线测试全过：[data-plane-test.mjs](app/tools/data-plane-test.mjs) **52/52**、[omni-gateway-test.mjs](app/tools/omni-gateway-test.mjs) **71/71**、[thought-gateway-test.mjs](app/tools/thought-gateway-test.mjs) **65/65**、[sandbox-test.mjs](app/tools/sandbox-test.mjs) **29/29**、[persist-orphan-test.mjs](app/tools/persist-orphan-test.mjs) **39/39**、[window-filter-test.mjs](app/tools/window-filter-test.mjs) **20/20**、[relaunch-guard-test.mjs](app/tools/relaunch-guard-test.mjs) **12/12**、[omni-viewer-test.mjs](app/tools/omni-viewer-test.mjs) **21/21**（首次并发跑有 1 处音频波形点击竞态，独立复跑 21/21 通过）。
  - 活体套件（生产 daemon 活跃态，ZCode `<zcode_pid>` 零重启）：[uitest-v10.mjs](app/tools/uitest-v10.mjs) **17/17** 全绿（含目视复核 HUD 分周期重置卡胶囊与高峰/非高峰模型面板截图）；全套活体回归 `v02` **16/16**、`v03` **24/24**、`v04` **19/19**、`v043` **27/27**、`v044` **15/15**、`v05` **24/24**、`v06` **25/25**、`v07` **15/15**、`v08` **13/13** 全绿（`v09` 因当前无打开的 MCP App 沙箱 target 跳过）。
  - 热重载：`0.10.0 → 0.10.1` 及 `launchctl kickstart` 零重启重载实测通过（`claimed persist-script v0.10.1`，真实接口返回 `reset=3` 并精确挂于 `WEEK` 行）。

## [0.10.0] - 2026-12-01

### 新增与加固 — Phase 1：数据面工程加固 + 真实速率 / TTFT / 子代理遥测
- **SQLite 只读句柄与水位缓存**（[app/data.mjs](app/data.mjs)）：只读句柄空闲超 `60_000ms` 自动 `close()`（定时器 `.unref()`）防阻塞 WAL checkpoint，下次查询按需惰性重开，并导出 `closeUsageDb()` / `isUsageDbOpen()`；新增 `dbStamp()` 感知 `db.sqlite` 与 `-wal` 最大 `mtimeMs`；`fetchUsage()` 与 `fetchSpeed()` 均采用 `(dbPath, max(rowid))` 水位缓存（`fetchUsage` 含当日零点键，`fetchSpeed` 含活会话键并在缓存命中路径重算 30s `subagentActive` 窗口）。
- **凭据热重载与 401/403 指纹退避**（[app/data.mjs](app/data.mjs)）：`credentials()` 追踪 `v2/config.json` 的 `mtimeMs` 与 `size` 自动热重载；`monitor` 与 `mcp` 按各自凭据 SHA-256 前 16 位指纹维护独立冻结表，遇 401/403 暂停自动轮询，凭据轮换后自动解冻。
- **真实速率、TTFT 与子代理遥测（`fetchSpeed()`）**（[app/data.mjs](app/data.mjs)）：仅纳入 `status = 'completed'` 且主对话请求（`query_source = 'main_turn'` 或为空），排除 `subagent` / `session_title` / `compact` / `target_completion_verification`，有效生成耗时限定 `200ms <= gen_ms < 3_600_000ms`；区分普通请求（`completed_at - first_token_at`）与含思考请求（默认 `completed_at - started_at`，同 `provider_id` 历史样本 `>= 5` 且 `(reasoning_tokens, time_to_first_token_ms)` 最小二乘斜率 `< 2.0 ms/token` 时自动识别「首块即落章」改用 `completed_at - first_token_at`）；会话均速严格按加权总计 `Σoutput_tokens / (Σgen_ms / 1000)`；子代理沿 `session.parent_id`（含嵌套）聚合 `input_tokens + output_tokens`（经本机 2,141 条含 reasoning 记录 100% 实证 `computed_total_tokens === input_tokens + output_tokens`，不重复叠加，并同步修正 `fetchContext()` 的 `output` 口径）。
- **WAL 变动局部推送**（[app/daemon.mjs](app/daemon.mjs)）：`dataPayload()` 纳入 `speed`；3s `tick()` 在 60s 全量推送间隙检测 `dbStamp()` 变动并执行 `pushLocalData()`（节流 `2500ms`，仅刷新本地 `usage/ctx/speed`，绝不触发远程 quota HTTP，附 `localDataSig()` 快照签名去重以跳过流式期无变更的冗余 CDP 下发）；`SIGTERM` / `SIGINT` 退出前调用 `closeUsageDb()`。
- **HUD 与试管 Popover UI**（[app/payload/boot.js](app/payload/boot.js)，`PRISM_VERSION` 升至 `0.10.0`）：HUD 面板新增单行紧凑速率读数 `#zp-speed`（如 `68.4 t/s · TTFT 1.2s`，无样本零渲染不占高度）；上下文试管 Popover 新增 `avg speed` / `last turn` / `TTFT` 及有消耗时的 `subagents`（含活跃圆点）拆解，打开状态下随新数据实时刷新；暴露 `window.__zprism.getSpeed()` / `setSpeed()`。
- **测试与验证**：
  - 新增离线单测 [app/tools/data-plane-test.mjs](app/tools/data-plane-test.mjs) **28/28**；修复 [app/tools/window-filter-test.mjs](app/tools/window-filter-test.mjs) Headless Chrome 导航离 `about:blank` 前 eval 的竞态（**20/20**）；其余纯 Node 套件全绿：`persist-orphan-test` **39/39**、`relaunch-guard-test` **12/12**、`omni-gateway-test` **71/71**、`thought-gateway-test` **65/65**、`sandbox-test` **29/29**。
  - 新增活体套件 [app/tools/uitest-v10.mjs](app/tools/uitest-v10.mjs) **8/8**；活体回归 `v02` **16/16**、`v03` **24/24**、`v043` **27/27**、`v044` **15/15**、`v05` **24/24**、`v06` **25/25**、`v07` **15/15**、`v08` **13/13** 全绿（`v04` 17/19 因当前会话仅 1 轮次无法执行 `Alt+Arrow` 跨轮跳转，`v09` 因未打开 MCP App 沙箱页跳过）。
  - 热升级：`0.9.3 → 0.10.0` 经 `launchctl kickstart` 零重启热重载（活体 ZCode `<zcode_pid>` 零重启，第二十八度），实时速率与 `pushLocalData (db changed)` 链路实测通过。

## [0.9.3] - 2026-12-01

### 修复 — 技术债 #6：persist-script 代际蒸发 + document-start 挂载死锁（双真 bug）

- **根因甲（document-start 挂载死锁，潜伏期贯穿全部历史版本）**：`boot.js` 以 persist-script（`Page.addScriptToEvaluateOnNewDocument`）注册后，实际从未在新 document 上成功自挂载过——payload 顶层就有 DOM 依赖（522 行的主题观察器 `observe(document.documentElement, …)`，document-start 时连 `<html>` 都未创建，`documentElement` 为 null 即抛 TypeError），IIFE 当场整死且 Chromium 静默吞异常；每次 reload 后的「恢复」全靠 daemon 3s poll 的活体 eval 兜底。用 error 捕获 persist-script + `MutationObserver.observe` monkey-patch 探针实锤（栈帧直指顶层 observe 调用）。
- **载荷整体 DOM-ready defer**（[app/payload/boot.js](app/payload/boot.js)）：外层 `zpBootMain` wrapper 把整个 payload 推迟到 `DOMContentLoaded`（loading 态；活体 eval 落在就绪文档立即执行）；同 document 多个 persist-script 保持注册顺序在 DOMContentLoaded 内先后执行，新代 `zpStart` 仍可清扫旧代新挂载。守卫语义对齐 sandbox.js：同版本 touch 短路；异版本（孤儿 persist-script 残留）先 `zpSweepStale()`（与 daemon `UNMOUNT_SNIPPET` 同清单的 DOM/状态清扫，旧闭包靠 `zpStale()` 代际哨兵哑化）再全新 boot，不再把旧版本活体留给 daemon poll 治愈。`ZP_GEN` 挪至 `zpStart` 挂载期分配（顶层分配会让先注册一代的挂载被后注册一代顶层 bump 静音）。`PRISM_VERSION` 升至 `0.9.3`。
- **根因乙（代际 identifier 蒸发，技术债 #6 本体）**：daemon kickstart 换进程后，上一进程注册的 persist-script identifier 随内存 map 蒸发（CDP 无枚举接口），而 attach 逻辑「live 版本 == boot.js 即跳过注册」会让新进程永远拿不到自己的 identifier——下次升级无从 remove，旧版本孤儿脚本在每次新 document 先挂载。
- **无条件 claim**（[app/daemon.mjs](app/daemon.mjs)）：`attachToPages` 对「fresh 进程 + live 挂载已同版本」目标（`isNewTarget && mounted`）无条件 `addScriptOnNewDocument(BOOT_SOURCE)` 并记录 identifier（日志 `claimed persist-script vX … (no prior identifier; live mount already current)`，每 target 每进程恰一次）；`attachToSandboxes` 同构补挂（`!prev && mounted`）。活体验证：二次 kickstart（同版本）日志精确命中一次 claim、零重注、稳态无重复。
- **回归**：新增 [app/tools/persist-orphan-test.mjs](app/tools/persist-orphan-test.mjs) **39/39**（静态契约 + headless Chrome 五场景：孤儿 persist-script 挂旧版本→新代清扫重 boot、同版本双脚本幂等 touch、活体 eval 跨旧挂载清扫、同版本 eval 不重 boot、document-start 零异常 + persist-script 自挂载）；离线全绿：`sandbox-test` 29/29、`omni-gateway-test` 71/71、`thought-gateway-test` 65/65、`omni-viewer-test` 21/21、`window-filter-test` 20/20、`relaunch-guard-test` 12/12。
- **活体套件**（生产 daemon 活跃态）：`v02` 16/16、`v03` 24/24、`v04` 19/19、`v043` 27/27（v04/v043 各新增预清扫段，基线 18/26 各 +1；v043 曾因「先暂存 navigator testid 后判空」泄漏序 + 空引用崩溃把合成折叠夹具留在活会话，已加固并由专用清理探针 `probe-wb43-cleanup.mjs` 清零，见 HANDOFF 夹具泄漏事故）、`v044` 15/15、`v05` 24/24、`v06` 25/25、`v07` 15/15、`v08` 13/13 全绿；`v09` 需开着的 MCP/Gen-UI 面板，本轮无沙盒 target 未跑。`uitest-v03` 两条作用域断言改环境自适应（开场捕获真实 scopes、收尾还原真实态，替代硬编码 prism/prism——旧还原会把用户主题归一成 prism）。
- **热升级**：`0.9.2 → 0.9.3` 经 `launchctl kickstart` 热重载，ZCode 零重启（0.2.0 起第二十七度）；`injected payload v0.9.3 (upgrade from 0.9.2)` 后活页 10/10 断言全过（版本/全模块/GL 试管/工作台停靠/omni meta 含 wsRoot 且不透 token）。

## [0.9.2] - 2026-12-01

### 修复 — 排除升级状态弹窗等辅助窗口（双份 HUD/试管重影根治）
- **根因**：ZCode 4.0 的「版本更新已准备就绪」弹窗（`openUpdateStatusWindow`，512×170..224）复用同一个 `app.asar/out/renderer/index.html` 入口并携带 `?restoreSession=false&supportsSettings=false&windowKind=update-status`；旧版 `mainRendererPages` 仅按路径正则 `/app\.asar\/out\/renderer\/index\.html/` 过滤，将该辅助弹窗一并识别为主实例并注入 `boot.js`（生产日志 `06:18:37` 实录 `targets=2`），在窄弹窗内叠出第二套 HUD 与回退定位的上下文试管（共享同源 `localStorage`）。
- **CDP 目标过滤**（[app/cdp.mjs](app/cdp.mjs)）：新增 `isMainRendererUrl` 与 `auxiliaryRendererPages`，在 `mainRendererPages` 中排除携带非主窗口 `windowKind`（仅放行无 `windowKind` 或 `main`/`workspace`，拦截 `update-status` 及其他辅助弹窗）与 `#/update-status` 路由的页面。
- **载荷自守卫**（[app/payload/boot.js](app/payload/boot.js)）：入口处增设 `windowKind` 与 hash 守卫，拒绝对 `update-status` 等非主页面挂载任何 DOM 或全局状态（`PRISM_VERSION` 升至 `0.9.2`）。
- **热升级清扫**（[app/daemon.mjs](app/daemon.mjs)）：新增 `cleanupAuxiliaryPages`，每个附加端口会话首次扫描（以及先前已追踪 `injected` 目标转为辅助态时）自动卸载残留旧挂载并移除 `addScriptOnNewDocument`；对后续新弹出的更新窗口保持零 CDP 连接。
- **回归**：新增 [app/tools/window-filter-test.mjs](app/tools/window-filter-test.mjs) **20/20**（URL 过滤 + 隔离 mock CDP 含预污染清扫与新弹窗零连接验证 + headless Chrome `boot.js` 守卫实测）；`sandbox-test.mjs` **29/29**、`thought-gateway-test.mjs` **65/65**、`omni-gateway-test.mjs` **71/71**、`relaunch-guard-test.mjs` **12/12** 全过。
- **热升级**：`0.9.1 → 0.9.2`（payload `0.9.0 → 0.9.2`）经 `launchctl kickstart` 热重载，活体 ZCode（`<zcode_pid>`）零重启完成升级。

## [0.9.1] - 2026-12-01

### 修复 — relaunch 防误杀三重门（2026-11-29/12-01 三次误杀活实例事故的根治）
- **事故**：daemon 每 3s 的 `tick()` 里同步跑 `execSync('lsof -p')`（单次实测 1.2–1.4s，冻结整个事件循环；`-n -P` 无改善），与并发 tick 的 CDP 探活互相踩踏，把探活拖成假超时；而单次探活失败即被当作「未开调试口」，对正在跑任务的活实例发 TERM。11-29 16:04/16:20/16:44（UTC）、11-30 18:52、12-01 02:52/03:45（CST）共 6 次 TERM、3 次得手：02:52 杀掉已稳定运行 26.5h 的实例，03:45 时宿主日志明载 `app-quit … count=3`（三个并行任务被中断）；02:53 还有一次「25 秒未退」未遂。`injected.size > 0` 时打印 `app gone; detaching` 是误杀的签名证据；同毫秒双 `injected payload` 日志是无重入锁下并发 tick 的签名。
- **守卫一（确认制）**：新增 `confirmedCdp`（pid → ps lstart 映射）——凡端点应答过 CDP、或由 `relaunchWithCdp` 亲自拉起的 pid 一经确认，探针再失败也只记 `holding` 等待（同进程的调试 flag 是 spawn 时定死的，TERM+relaunch 无法恢复同进程 flag）；lstart 复核防 pid 复用继承守卫，命中上限自动裁剪。
- **守卫二（耐心探针 + 阈值）**：`discoverPort` 改两级探针（fast 3s → slow 6s，`probeFastMs`/`probeSlowMs`），忙端点的慢响应读作「活着」；未确认实例也要连续错过 `cdpMissThreshold`（3）次才允许 condemning，pid 更换即清零。
- **守卫三（最终守卫）**：`relaunchWithCdp` 在 TERM 前最后一刻重探端口文件端点（slow 预算），有活端点应答即 `relaunch abort: live CDP endpoint answered`——单此一条即可拦截迄今全部误杀。
- **去阻塞**：`execSync`（ps/lsof/osascript×2）全部改异步 `promisify(execFile)`；`detectApp` 结果缓存 30s（`appCacheMs`，期间 signal-0 探活零开销，进程死即刻重扫）；主循环改串行调度（`ticking` 锁，慢探针/实例扫描不再与下一 tick 重叠）。
- **cdp.mjs**：`isCdpAlive(port, timeoutMs = 2000)` 超时参数化（默认不变，决策方传耐心值）。
- **回归**：新增 [app/tools/relaunch-guard-test.mjs](app/tools/relaunch-guard-test.mjs) **12/12**——S1 事故直接复现（确认 flagged + 端点拖到 8s 超两级探针预算，45s 窗口零 TERM、只记 `holding`、实例存活）；S2 原功能保留（真未开 flag + 陈旧死端口文件，连续错过阈值后仍温和重启拉起 flagged 实例并武装守卫）。全程临时目录 + mock app 隔离，不触碰真实 ZCode。
- **热升级**：`0.9.0 → 0.9.1` daemon kickstart 重载，ZCode 零重启（0.2.0 起第二十六度）；kickstart 后 4 秒 `app <zcode_pid> confirmed flagged; relaunch guard armed`，pushData 无缝续推。payload 版本不变（0.9.0，daemon-only 改动）。

## [0.9.0] - 2026-11-27

### 新增 — MCP iframe 侧注入（独立 target 主题同步）
- **独立沙盒注入载荷**（[app/payload/sandbox.js](app/payload/sandbox.js)）：针对 ZCode 的 `zcode-sandbox://plugin-<64hex>/instance/<sbId>/` 跨源 `iframe` target（覆盖 MCP Apps、Gen UI `visualize` 与 Extension Views，明确排除内置网页浏览器与外站网页）提供幂等注入与干净卸载；通过 `:root[data-zprism-theme="..."]` + `!important` 压过 `gen-ui.js`/`@modelcontextprotocol/ext-apps` 写入的内联变量以及 `typst`/`presentations` 等官方面板硬编码色值，切换 `stock`（`none`）或卸载时零残留还原
- **宿主主题桥与观察器唤醒**（[app/payload/boot.js](app/payload/boot.js)）：新增 `__zprism.sandboxTheme()` 生成包含 ZCode `--color-*`、MCP Apps 标准 37 项 `styles.variables`、Gen UI 15 项 `--gen-ui-*` 及面板兼容 token 的主题快照，并以 `--zprism-sync` 属性更新唤醒宿主原生的 `Gen UI`/`Extension View` `MutationObserver`
- **CDP 目标发现与即时同步**（[app/cdp.mjs](app/cdp.mjs)、[app/daemon.mjs](app/daemon.mjs)）：新增 `sandboxIframeTargets`、`getBrowserWsUrl` 与 `CdpClient` 事件分发；`daemon.mjs` 启用 Browser-WS `Target.setDiscoverTargets` 即时捕获新建沙盒 `iframe`，并在沙盒打开期间启用 800ms 主题变化轮询（`config.mcpIframe: "on"|"off"` 可配）
- **修复**：`CdpClient.addScriptOnNewDocument` 在 Chromium 152 下未先调用 `Page.enable` 时会静默返回 identifier 却在页面 reload 时失效，现已前置 `Page.enable`
- **修复（技术债 #2：v06 stub 网关污染路径）**：`daemon.mjs` 的 `attachToPages()` 改为仅首次 attach、重注或页面缺失 `omniMeta` 时立即补推（消除稳态每 3s 无条件覆写 `localStorage['__zprism-omni-meta']` 与全 DOM 重扫），并在 `attachToPages` / `pushData` / `pollSandboxTheme` 中尊重短时效内存测试租约 `window.__zprismTestLease`；`uitest-v06` / `v05` / `v08` 接入租约隔离与生产 LS 快照无损还原（并修复 `v06` 先改偏好再读 `saved` 的时序 bug 及 `__zprism-thought-cache` 测试残留）
- **回归与热升级**：新增 `sandbox-test.mjs` 28/28（纯 Node + headless Chrome 跨源 OOPIF）与 `uitest-v09.mjs` 8/8（活体官方 `Typst` MCP App）；`omni-gateway-test.mjs` 71/71、`thought-gateway-test.mjs` 65/65、`omni-viewer-test.mjs` 21/21；活实例 `uitest-v02`/`v03`/`v044`/`v05`（24/24）/`v06`（25/25）/`v07`/`v08`（13/13）全绿（`v05`/`v06`/`v08` 已在生产 daemon 活跃未暂停态复验零劫持、零 LS 残留）；`0.8.1 → 0.9.0` 第 25 度零重启热升级（615–821ms 自动同步 `prism ↔ forest ↔ ember`）

## [0.8.0] - 2026-11-27

### 新增 — 检视台深化(视频/音频/字体/HTML 四面 + workspace 相对路径解析)
- **视频面板**:±1 帧步进(暂停 + 1/30s 定位)、倍速 0.25–2x、单曲循环、A-B 循环(播放越过 B 点自动回卷 A,毫秒级时间码)、当前帧抓为 PNG(下载/复制,剪贴板不可用自动转下载)、时间打点芯片(点击跳转、一键复制时间码列表)
- **音频面板**:整文件 WebAudio 解码 → 720 峰值桶静态波形(canvas,进度染色、A-B 区带、打点刻度、播放头),点击/拖拽 scrub 定位;>64MB 或解码失败自动退播放期 AnalyserNode 实时波形;同一套传输排(A-B/倍速/循环/打点)与视频共享
- **字体样张**:FontFace API 直连流 URL 加载,12–56px 五档瀑布 + 可编辑样张文本 + 编程连字(liga/calt)开关 + ASCII 字符格栅;加载失败行内提示
- **HTML 沙盒预览**:网关新增 sandbox 挂载子系统——HTML 所在目录注册为带独立 192-bit 路径令牌的 jail(`/sandbox/<id>/<tok>/<rel…>`,相对导航丢 query 也不掉鉴权),预览 iframe `sandbox` 无 `allow-same-origin`(不透明 origin,摸不到宿主与存储),兄弟资源相对引用天然解析;预览/分屏/源码三态 + 桌面/768/390 视口 + 缓存穿透刷新;jail 每文件复过敏感路径拦截,realpath 包容性检查封 `..` 与符号链接逃逸,内存态 LRU 上限 12
- **workspace 相对路径解析**:相对路径聊天链接(`src/foo.ts`、`../x/y`)此前依赖 daemon cwd(launchd 下 =/,大概率 404)——现由 daemon 从 usage 库 `session.directory` 直读活会话 workspace 根(零页面态读取,`session_runtime_presence` 优先),随 omni meta 下推 `wsRoot`,payload 在 viewer URL 出口统一解析;无 wsRoot 时保持旧行为;`meta()` API 透出 wsRoot 但继续不透 token
- **修复(v0.5 起潜伏)**:检视台 mount 判定把「强制二进制」的流媒体 kind 全部误送 binary 兜底——`<video>/<audio>/<img>` 查看器自交付起从未真正渲染过(离线端到端套件首次跑通即暴露);同族:`VIDEO_CONTAINER_HINTS` 模块常量未嵌入页面脚本,媒体面板一开即 ReferenceError
- **回归**:网关套件 46→71 项(+sandbox jail 鉴权/逃逸/敏感拦截/LRU/Range/双 CSP 口径、font kind);新增 `omni-viewer-test.mjs` 21 项(自起 headless Chrome 对真网关:MediaRecorder 现录 webm 驱动逐帧/A-B 回卷/抓帧,合成 wav 驱动波形/scrub/打点,系统 ttf 驱动 FontFace,html 站点驱动沙盒资源解析);活实例 `uitest-v08.mjs` 13/13(wsRoot 解析/越级/无根回退/token 不漏/面板链路/卸载清扫);旧套件 v02–v07 无真回归(v02/v03 仅台账内既有漂移,失败集与 0.6.3/0.7.2 基线逐条同集;v06 本轮 23/23 全过)
- **热升级**:0.7.2 → 0.8.0 第 23 度零重启(daemon kickstart 重载网关 + payload 版本差自动重注入)

## [0.7.2] - 2026-11-27

### 新增 — 光学上下文试管（试管美化；v0.7.0 → v0.7.2 三度热升级）
- **WebGL2 光学渲染**：输入框旁的 8px 纯 CSS 试管升级为 22×54 光学玻璃试管——净室重写的玻璃/液柱 shader（胶囊 SDF 玻璃壳 + 折射丝 + 外缘棱光、品牌色液柱垂直渐变 + 流动噪声、3D 液面椭圆 + 弯月面刀锋 + 液下折影、缓升气泡），调色跟随当前主题作用域的 `--color-brand`，阈值液色（琥珀/红）与 CSS 契约层同源
- **微物理水面**：16 节点浅水波 idle——填充变化缓动液位、rising fill 冒泡、点击试管戳出涟漪+气泡（`__zprism.vial.poke`）；settle 检测后 rAF 完全泊车（配合 `document.hidden` 可见性门，静止零空转）；`prefers-reduced-motion` 走静态光学帧
- **契约与降级**：`.zp-vfill` 仍是权威契约层（填充高度 + 阈值精确色，回归断言逐字保留），仅 GL 作画时视觉隐藏；无 WebGL2 / GPU 上下文丢失（`webglcontextlost` → CSS 顶上）/ 上下文恢复（重建程序）全路径降级保 v0.3 观感
- **API**：`__zprism.vial` = `{ mode() / poke() / state() }`（引擎模式、手动涟漪、物理+渲染状态快照，供测试与调试）
- **回归**：新套件 `uitest-v07.mjs` 15/15（引擎挂载/22×54 舞台、契约层、戳水→激发→泊车生命周期、阈值 tint/crit、暗色作用域翻转重取色、context-lost 降级与合成恢复不可用时的安全停靠、reduced-motion、fresh boot 重挂载）；遗产套件 v0.6.3 基线 A/B 全量对齐
- **热升级途中修（0.7.1/0.7.2）**：GLSL ES 保留字 `half` 作形参名致 shader 编译必挂（引擎静默降级 CSS）；GL 缺失/丢失时 `vialRenderGl` 未清 dirty 致 rAF 循环永不泊车；波能黏滞阻尼 1.4/s 过弱致 settle 轮询超时（提至 3.6/s）；GL 类容器 `border:none` 消除宿主 `border-box` 下的 2px 内容盒偏差；停靠断言升级为宽度无关（左缘 = composer 右缘 +10，旧式隐含 8px 宽度）

## [0.6.3] - 2026-11-26

### 新增 — 思考字幕（思考转译 v1，沉浸 / 双语；v0.6.0 → v0.6.3 四度热升级）
- **实时思考字幕**：宿主的推理块只在流式期间存在（`data-reasoning-streaming-text` 单行滚动 ticker，段结束整块卸载），prism 每 350ms 差分捕获滚动窗口的新增尾部（最大后缀/前缀重叠，8 字符信任阈值防误并），句界分块（~600 字符 + 900ms 空闲冲刷 + 段尾冲刷）送翻译，在 ticker 行下方锚定一行 prism 自有字幕（fixed 定位 portal，零 React DOM 篡改）：**双语** = 原文行 + 译文行，**沉浸** = 只译文；思考已是中文自动跳过（零请求零噪声）
- **双引擎 daemon 侧翻译**（`translate.mjs`，净室重写）：`mt` = 免费 gtx 机器翻译（零配置零配额，默认）；`glm` = coding-plan 端点 chat completions（复用配额监控已读的同一把 key，`thinking: disabled` 防翻译自烧推理配额）——**key 永不出 daemon**，页面只见译文；网关并发 ≤2，429 背压；引擎端哈希缓存（LRU 2000）+ 页面 LS 缓存（djb2 双签名，FIFO 300）
- **网关新路由** `POST /api/translate`（令牌鉴权 + Host 钉死沿用 Omni 通道；翻译关闭态 403；mock 引擎仅测试构造器放行；413/400 体量与内容守卫）
- **设置面**：HUD ⚙ 面板新增「字幕」(双语→沉浸→关) 与「引擎」(MT↔GLM) 两个循环钮，LS 持久化；API `__zprism.thought`（get / set / cycle / setEngine / stats 含 lastError 传输诊断 / scan）
- **韧性**：死网关 4 连败自动弃守（段级复位），恢复即续；迟到的翻译响应不复活已隐藏字幕（可见性门）；`UNMOUNT` 清单补 `#zprism-thought-style` sweep-all
- **热升级途中修**：idle 冲刷原挂在「ticker 有变化」分支内，流一冻结余量永不冲刷（改为每 tick 检查）；补 `stats.lastError` 传输诊断位

## [0.5.7] - 2026-11-26

### 新增 — Omni 检视台（v0.5.0 → v0.5.7 八度热升级）
- **路径 / URL 高亮激活**：会话文本中的本地路径、`@` 引用、`file://` URL、裸链接、`#L10-L20` 行号尾自动高亮可点（CSS Custom Highlight API，零 DOM 篡改）；五种 URL 形态识别，尾标点剥离
- **本地流式网关**（`omni.mjs`）：`127.0.0.1` 随机端口 + 32 字节 URL 令牌（constant-time 校验）+ `Host` 钉死 + 敏感路径拦截（`.ssh`/`.aws`/`.gnupg`/`.kube`/密钥扩展）+ UNC 拒绝 + `realpath` 复检 + NUL 探测 binary 嗅探 + UTF-8 断尾修剪 + `Range: bytes=` 四形态与 `416` + 检视台页严格 CSP
- **检视台查看器 v1**：video / audio / 图片（SVG 棋盘格）/ PDF / 文本（行号定位）/ CSV·TSV·JSONL 冻结表头表格 / HTML 源码视图 / binary 兜底；顶栏 badge、复制路径、下载、明暗切换
- **浮层面板**：应用内可拖拽 iframe 面板为主开面，`config.linkTarget` 可切系统浏览器；4.5s watchdog 无响应自动降级 external，`configure({linkTarget:'panel'})` 显式复位
- **右键菜单**：在检视台打开 / 复制绝对路径 / 作为 `@引用` 填入输入框 / 在访达中显示 / 用系统默认程序打开
- **API**：`__zprism.omni`（panel.open / configure / meta——meta 只回 `baseUrl` 不回令牌）
- **代际计数器**：`window.__zpGen` 文档级代际 + `zpStale()` 哑化旧闭包，根治同版本双闭包互拆（11 处哨兵挂遍 omni/workbench/hud）
- **修复**：`omniBuild` 同 id style 堆叠（unmount→boot 循环残留多个样式副本，改为 sweep-all 清理）；`evalJson` 透出 `exception.description`（此前页面异常被吞成 "ok"），daemon 附加 boot eval 失败日志

### 测试
- 网关独立测试 46/46（纯 Node 无浏览器）；活实例回归 24/24；旧套件 15/15 + 26/26 + 18/18 复跑全过

## [0.4.4] - 2026-11-26

### 新增 — EFFORT 档位条
- HUD 新行桥接宿主原生「思考强度」滑块：显示当前档名，点击循环 低→高→最高；档名真源 = 模型触发器 aria（2s tick 同步）
- `__zprism.effort` API：`levels / get / set / cycle / last`；set 接受 0/1/2、档名、英文别名；开面板→原型 setter→验 aria→关面板全程自动

## [0.4.3] - 2026-11-26

### 加固 — 工作台
- **折叠签名记忆**：djb2 签名（头 8192 + 尾 1024 采样 + 全长）+ localStorage 持久化，折叠态在流式重渲染 / unmount→fresh boot / 重启 app 后自动恢复
- **修复折叠无感测高**：`max(scrollHeight, rect.height)`——修复 v0.4.1 起每次 harvest 量到钳位高度而误拆用户手折块的振荡 bug
- **折叠阈值可调**：HUD 设置面板步进器（±60，clamp 120–2000，LS 持久化）+ `wb.foldMin()/setFoldMin()` API
- **大纲融合 navigator aria**：条目数匹配时吸收宿主原生导航文案，失配即丢弃不残留

## [0.4.1] - 2026-11-26

### 新增 — 工作台
- **会话大纲浮层**：☰ 触发器停靠 timeline，关键词过滤、点击跳转、Escape / 外点关闭；自建 turn 注册表（`data-row-id` 有序），容忍宿主 timeline 虚拟化与 navigator 懒渲染
- **`Alt+↑` / `Alt+↓` 轮次跳转**：滚动搜索移动窗口使目标行挂载；composer 聚焦守卫；目标气泡 950ms 脉冲
- **围栏代码块折叠**：穿透 per-row open shadow DOM（`adoptedStyleSheets` 共享样式），≥360px 手动折叠 + 吸顶条 + 底色跟随主题采样
- unmount shadow 清扫与重挂重建；document 级监听/interval 挂版本哨兵

## [0.3.0] - 2026-11-26

### 新增 — 上下文试管与双作用域主题
- **上下文试管**：composer 右缘停靠（无 composer 退 HUD 上方），实时上下文填充；点击拆解浮层（fill / input / output / cache 读写 + 容量口径说明）；60% / 85% 阈值变色
- **上下文口径校准**（300 行实测）：上下文填充 = input + output + reasoning；`cache_read` 是 input 子集而非加项（修正初版误读）
- **配额行跳官方用量页**：点击直达 `z.ai/manage-apikey/subscription`
- **亮暗双作用域主题**：DARK / LIGHT 各选预设，宿主亮暗翻转自动切换；v0.2 单键 LS 自动迁移；HUD 面板按屏幕边缘自适应锚定

## [0.2.1] - 2026-11-25

### 新增 — 基座
- **launchd 常驻 daemon 状态机**：watch → 确认弹窗（osascript，拒绝进 30 分钟冷却）→ 温和重启带 `--remote-debugging-port=0` → `DevToolsActivePort` 文件端口发现（stale 验活）→ attach → 注入 → 每分钟推数据
- **优雅降级**：relaunch 失败退避 2min/5min，3 连败挂起 + macOS 通知；`ZPRISM_CONFIG` 隔离配置
- **HUD 设置面板**：可拖拽、主题选择、sync 年龄行
- **版本化热注入**：daemon 记录 persist-script identifier，版本不符自动 remove + unmount + 重注入——改 payload 零重启

## [0.2.0] - 2026-11-25

### 新增
- relaunch 链路隔离实例全链路验证（AUTO_APPROVE 测试模式，两轮复跑）；实例归属判别改为「lsof 打开文件落管辖目录」（修复同 bundle 多实例误判事故）

## [0.1.0] - 2026-11-25

### 新增 — 原理验证
- CDP 注入原语 PoC（`poc/`，30 秒复现）：打包版 Electron 接受 `--remote-debugging-port=0`、渲染层 247 个语义 CSS 变量、无 CSP meta、数据面凭证可读
- 主题 + 配额 HUD 首版注入效果
