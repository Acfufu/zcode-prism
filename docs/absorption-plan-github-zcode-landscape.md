# GitHub ZCode 生态纵深吸收：完整实施计划

> 日期：2026-12-07。状态：**计划已落盘，功能未实施，全部实施与功能验收项待执行**。
> 本轮授权仅为整理完整计划；不修改功能代码、不操作活体宿主、不提交或发布。
> 产品依据：Q1–Q16 访谈确认及 [已确认方案](research/github-zcode-landscape-2026-12-06.html#accepted-plan)。原调研核对基线为 `c3fe281` / v0.21.0；本计划补充源码核对基线为 `0f8fd73`，不能用旧快照覆盖后续会话累计行、曲线和浮层修复。

## 目录

- [1. 真源、目标与停止线](#scope)
- [2. 当前实现与目标差距](#gap)
- [3. 配额可信度设计](#quota)
- [4. 免费字幕恢复设计](#translation)
- [5. 兼容性诊断设计](#compatibility)
- [6. 数据与开销披露](#disclosure)
- [7. 执行顺序与任务切片](#slices)
- [8. 验收矩阵与反证](#verification)
- [9. 交付、热升级与回退](#delivery)
- [10. 决策追踪、技术门与后续候选](#traceability)
- [11. 本计划检查记录](#plan-validation)

<a id="scope"></a>
## 1. 真源、目标与停止线

### 1.1 真源顺序

1. [根规范](../AGENTS.md)、[工程错题本](../LESSONS.md) 及目录内规范约束实现。
2. [决策账本](DECISIONS.md) 和 [已确认方案 §10.2–§10.6](research/github-zcode-landscape-2026-12-06.html#accepted-plan) 决定产品行为；本计划只细化实现，不反转它们。
3. [术语表](../GLOSSARY.md) 统一“采集成功 / 陈旧 / 失效 / 恢复周期 / 主动重试”等含义。
4. 本计划中的字段名、任务拆分和接线方式是**拟议技术设计**，不是已存在 API；实施时可等价调整，但不能削弱验收契约。
5. 源码行号只指上述核对时刻；执行前按符号重新定位。当前工作树及新提交优先于历史交接摘要。

### 1.2 首批交付目标

| 主线 | 用户可观察结果 | 不做什么 |
| --- | --- | --- |
| 配额可信度 | 知道数据来自哪里、何时采集、是否本次失败、是否还适用于当前窗口；刷新不假报成功 | 不增加 HUD 常驻指标，不改配额预测公式或采集频率 |
| 免费字幕恢复 | 临时失败有提醒和有界恢复；关闭/切会话真正停止旧请求；可明确主动重试 | 不增加付费回退，不重排免费候选，不扩展 GLM 自动重试 |
| 兼容性诊断 | 暂时未挂载、不适用、局部故障可区分；其他可用模块继续工作 | 不新增重启链、第二套重注链或常驻扫描 |
| 披露口径 | 读取来源、出站内容、缓存边界和性能证据与实际实现一致 | 不伪造开销数字，不宣称不读正文或只读两个文件 |

### 1.3 继承的硬约束

- 零 npm/Python 运行时依赖，`app/` 和 `poc/` 不添加 `package.json`；只用 Node 标准库和既有系统工具。
- `reference/` 只读研读机制，不能复制上游代码进入产品；不提交凭据、用户配置、日志与现场截图。
- 不改宿主安装包、数据库或套餐核销接口；保持回环地址、随机端口、现有 Host/Origin/token 等边界。
- 上游凭据及凭据指纹不回传前端、不落盘；本地网关能力 token 与上游凭据分开讨论。
- 字幕默认关闭；关闭时不得向翻译服务发送内容。免费 MT 不静默转付费 GLM。
- 保持空闲 `0 rAF / 0 GPU`，不新增长期录制、轮询、扫描或采样循环。
- Payload 只编辑 `src/`，通过构建生成 `boot.js`；遵守 document-start、代际隔离、资源登记、1,200 行模块上限和对称卸载。
- 不合成 Escape；不在归属未验证时 relaunch；Windows 不升级为 `taskkill /F`。
- 本计划不要求 bump 版本。实际发版另按根规范同步版本、文档、门禁和发布证据。

### 1.4 明确排除

内容级会话导出、逐 token 间隔、曲线重写、Apple 本地引擎、官方扩展壳、新增内置主题均不进入首批。网关资源 URL 授权收窄和白名单诊断摘要是独立设计项，**不是本计划中顺手加入的安全或导出功能**。现有本地检视保持原范围，不新增正文录制或持久化。

<a id="gap"></a>
## 2. 当前实现与目标差距

以下是源码事实，不是功能验收结果；本轮未连接宿主或调用真实翻译/配额服务。

| 接缝 | 已核对事实 | 目标增量 |
| --- | --- | --- |
| [data.mjs:182](../app/data.mjs#L182) `credentials` | 有凭据缓存和指纹；这不是经过证明的稳定账号 ID | 使用保守的归属代际；一次采集使用一致的凭据/区域上下文，迟到结果复核归属 |
| [data.mjs:301](../app/data.mjs#L301) `fetchQuota` | monitor / MCP 使用 `allSettled`；monitor 还能返回空对象 | 区分 HTTP/Promise 完成与有效观测；按来源、池、窗口保留成功值 |
| [data.mjs:364](../app/data.mjs#L364) `withQuotaForecast` | 只要存在池对象便附加预测 | 在公式外增加可信度资格门，不改变预测计算 |
| [data.mjs:449](../app/data.mjs#L449) `fetchResetStatus` | 有 TTL、退避和鉴权冻结；缓存命中与新采集未显式区分，失败可返回 null | 保留节流政策，标明缓存/失败/不适用；不把缓存命中当新成功 |
| [daemon.mjs:324](../app/daemon.mjs#L324)、[daemon.mjs:1449](../app/daemon.mjs#L1449) | 刷新节流时间失败后也推进；刷新 provider 最终可返回 `refreshed:true` | 分离尝试、成功、调度；返回真实来源结果；不改变正常频率 |
| [omni.mjs:787](../app/omni.mjs#L787)、[08f-vial-refresh.js:80](../app/payload/src/08f-vial-refresh.js#L80) | 网关结果被压成 `ok/refreshed/reason`，页面把 `ok` 当成功反馈 | 贯通完成/部分失败/仅受理等结果；保持既定轻提示和按钮交互 |
| [19-api.js:9](../app/payload/src/19-api.js#L9) | `dataAt` 是收到推送的时间 | 不用接收时间为采集“续鲜”；独立保留会话防串台 |
| [translate.mjs:561](../app/translate.mjs#L561)、[translate.mjs:649](../app/translate.mjs#L649) | 候选超时目前只覆盖响应头；已有免费候选回退、掩码和 sticky | 覆盖正文/完整性审计的期限、结构化错误、共享故障预算 |
| [omni.mjs:747](../app/omni.mjs#L747) | 翻译请求占用全局并发槽；未传递取消 | 完整取消链；等待不占上游执行槽；免费恢复不影响 GLM 范围 |
| [12-thought.js:184](../app/payload/src/12-thought.js#L184) | 清队列主要屏蔽旧结果；局部固定延迟会被入队绕过 | 任务生命周期与通道故障预算分离；新段不重置共享预算 |
| [12-thought.js:161](../app/payload/src/12-thought.js#L161)、[12-thought.js:203](../app/payload/src/12-thought.js#L203)、[12-thought.js:364](../app/payload/src/12-thought.js#L364) | 展开采样缓冲会丢头，两处译文只留最近 8 段，展开消费现有缓冲 | 完整任务与采样缺失分开；展开任务不能复用实时字幕的静默裁剪 |
| [09-session.js:238](../app/payload/src/09-session.js#L238) | 会话切换已接入字幕任务退休（T3 `232b1b9`：`thRetireSession()` 在 `sid` 变化时调用，旧会话不再外呼与回写，网关可归因取消） | 仍不得仅靠 ticker 消失推断切会话；新增消费者须复用同一显式取消 |
| [20-boot.js:12](../app/payload/src/20-boot.js#L12)、[01-core-runtime.js:11](../app/payload/src/01-core-runtime.js#L11) | 模块顺序挂载；API 先发布；清理登记主要按整代管理 | 模块健康不等于 API 存在；局部资源可清理，公共基础设施失败则停止相关链路 |
| [daemon.mjs:1294](../app/daemon.mjs#L1294)、[cdp.mjs:143](../app/cdp.mjs#L143) | 已有目标补挂载/hash 重注；`/json/version` 当前用于 CDP 可达性及 WS | 复用现有机会收集诊断；不能把 Chromium 或磁盘版本冒充运行宿主版本 |
| [19b-settings-page.js:354](../app/payload/src/19b-settings-page.js#L354)、[19d-view-gate.js:98](../app/payload/src/19d-view-gate.js#L98) | 配置与关于已有组装点，路由覆盖检测已有生命周期 | 兼容性详情折叠放入该组；复用既有检查机会，不增加巡检循环 |

<a id="quota"></a>
## 3. 配额可信度设计

### 3.1 归属与采集边界

内部归属至少包含 `credentialEpoch + region/sourceFamily + source + pool + windowKey`。它是“可证明仍是同一观测上下文”的键，不是新增账号系统。

- 若无稳定账号标识，保守使用现有凭据材料生成仅后端可见的归属代际；凭据轮换可保守失效，不能误保留前账号值。
- monitor 下的 `fiveHour`、`weekly` 是两个窗口；MCP 为独立来源/池。不得因 monitor 一个请求成功就认为两个池都获得有效数据。
- 启动一轮采集前固定凭据、区域和来源上下文；quota 与 reset 不能在同一轮分别读取不一致的账号后拼接。
- 写入结果及每次序列化推送前复核当前归属；账号切换期间旧请求迟到不得写入。读取凭据失败属于“归属未知”，不能凭旧缓存推定一致。
- 窗口采用实际返回的 reset 边界，不凭本地时间猜窗口 ID。越过已知重置点立即失效，旧值不能等下一次网络成功才退出。
- 缺少可验证 reset 边界时显式标窗口依据不足：不虚构下一周期，不允许预测；已证明归属的历史观测可注明时间展示，但不能冒充已验证的当前窗口余额。
- 重置卡到期时间与配额窗口 reset 时间是不同概念；保持卡到期过滤，不据余额变化推断核销事件。

### 3.2 最小状态与前端投影

沿用现有池数值结构，新增相邻元数据，避免无关 TPS/context schema 迁移。后端保存每来源/池的 `lastGood` 与最近尝试结果；前端仅收到所需白名单字段。

| 维度 | 拟议字段 | 语义 |
| --- | --- | --- |
| 观测来源 | `source`、`method` | 官方 monitor / MCP / reset-card；返回值或现有推导方式，不混入第三方用量 |
| 成功观测 | `acquiredAt`、有效数值、实际 reset 边界 | 只有有效新采集才能更新；同值新采集也更新 |
| 最近尝试 | `attemptedAt`、`attemptResult`、`errorClass` | 成功、失败、未尝试/跳过；错误只给受控类别，不透传上游正文 |
| 时效 | `freshness`、`staleAfterMs` | `fresh/stale/unknown`；按最近成功而非推送时间派生 |
| 适用性 | `validity`、`invalidReason` | 当前归属/窗口有效、失效或无法证明；与时效分开 |
| 刷新关联 | `refreshId`、来源结果 | 将本次手动操作与该轮采集联系起来，避免无关后台成功误闪成功 |

`failed` 与 `stale` 不是互斥枚举：失败可以发生在仍新鲜的快照上，也可以发生在陈旧快照上。`invalid` 则禁止作为当前配额依据，即使采集时间很近。

合并规则：

1. 有效新采集只更新成功的来源/池；缺字段、无效数字、解析异常不能通过 `|| 0` 伪装成零配额。
2. 失败且归属/窗口一致：保留上次成功值，立即显示“本次未更新”和成功采集时间；从未成功则未知。
3. 来源不适用与来源故障分开；某来源无需凭据/当前不支持时，不能把它算作全部成功，也不能错误报警为全功能坏掉。
4. `now - acquiredAt > 2 × 正常采集周期` 标为陈旧；当前 `quotaMs=5 分钟`，即超过 10 分钟。恰好边界与边界后一并测试，不改变周期。
5. 暂停、关闭、请求进行中、缓存复用只影响操作结果，不更新 `acquiredAt`；失败时间推进不能混用为成功时间。
6. reset-card 保留原 TTL、退避与鉴权冻结；保旧也要重新过滤卡有效期。账号未知或变更时不复用旧卡。
7. 状态只在内存维护；daemon 重启后先未知，重新采集，不新增持久化配额历史。

### 3.3 时间推进与预测资格

`forecastPool` 公式保持不变。调用前同时要求：当前归属/窗口有效、有效成功值存在、没有本次采集失败、未陈旧、窗口依据足够。否则 `forecast` 为空，不显示“充裕 / 偏紧 / 撑到重置”等结论，也不触发相应预测强调。

时间派生在现有 daemon 推送/探查机会、详情打开/刷新及页面恢复可见时轻算；即使 WAL 没变化，也要传播时效状态变化。不要让 `pushLocalData` 的相同签名早退冻结这部分状态，也不要为它增加常驻定时器。休眠或时钟异常不能把已失效快照恢复为有效。

### 3.4 手动刷新协议与交互

保留 `POST /quota-refresh`、`mode: force|access`、既有鉴权和前端 5s 节流/15s 冷却。`ok` 仅表示协议处理成功，不能再用它直接点亮采集成功。

拟议响应增加 `disposition`、`refreshId` 和各来源结果：

| 结果 | 按钮/提示 | 数据处理 |
| --- | --- | --- |
| `completed` 且所需来源均新采集成功 | 原有成功闪 1s | 更新成功时间，即使数值相同 |
| `partial` | 轻提示“部分未更新”，不伪装全成功 | 成功来源更新；失败来源按保旧规则 |
| `failed` | 轻提示未更新 | 未知或保旧；禁止预测 |
| `inflight/accepted` | 已在刷新/已受理，不闪采集成功 | 不增加重复外呼；通过同轮结果或后续正常推送更新 |
| `cached/fresh` | 复用了最近观测 | 不续鲜，不制造成功计数 |
| `paused/off` | 说明没有执行 | 不恢复关闭状态，不发额外采集 |

正常调用优先等待该轮有界采集结果；已有进行中的轮次返回关联 ID/状态，不另开一轮。来源 HTTP 超时需覆盖正文读取；总等待界由 quota 和 reset 的执行路径得出，前端 deadline 要覆盖后端总界及传输余量，不能机械保留现有 20s 而丢掉最终结果。客户端超时只能报告结果未知，不能替源数据标记采集失败。

### 3.5 消费者横扫

- [06-hud.js:431](../app/payload/src/06-hud.js#L431)：保留常驻项数量；状态说明进入既有详情/title，不用 `dataAt` 显示采集时间。
- [08g-bgquota-card.js:149](../app/payload/src/08g-bgquota-card.js#L149)：共享配额行、预测行、后台卡触发摘要都遵守资格门；不能只隐藏主卡预测。
- [08b-vial-pop.js:938](../app/payload/src/08b-vial-pop.js#L938)：与后台卡同源；不覆盖新加入的会话累计行、两点曲线和叠层修复。
- [08f-vial-refresh.js](../app/payload/src/08f-vial-refresh.js)：两个刷新入口共用结果处理，不因推送重新打开已关卡片。
- [04-i18n-format.js:53](../app/payload/src/04-i18n-format.js#L53)、[08m-tps-dash.js](../app/payload/src/08m-tps-dash.js)、[08b2-vial-spark.js](../app/payload/src/08b2-vial-spark.js)：TPS/TTFT 只澄清已完成请求及统计口径，不改公式、14 点上限或历史有效性。
- [09-session.js](../app/payload/src/09-session.js) 与 catalog：保留会话归属防线；不为文案变更扩展遥测数据字段。确有字段新增才检查 catalog 显式投影。

<a id="translation"></a>
## 4. 免费字幕恢复设计

### 4.1 服务与任务分层

恢复预算由 daemon 生命周期内的同一个翻译服务持有，放在 [translate.mjs](../app/translate.mjs) / [omni.mjs](../app/omni.mjs) 现有边界，不随页面、新会话或配置对象替换而重建。

- **通道状态**：`cycleId/state/attempts/startedAt/deadline/nextAllowedAt`；只描述服务恢复，不存共享原文。候选级 `candidateBlocks/notBefore` 独立保留，不能被周期清零操作一起清除。
- **任务状态**：`ownerId/generation/sessionId/taskId/chunkId/requestId/status`；文本与结果只归该任务。
- **前端职责**：原文/切片顺序、当前任务、取消、展示，以及遵守服务返回的等待时刻；删除免费 MT 自主计数和自主固定重试。
- **后端职责**：错误分类、准入、唯一预算、候选回退、deadline、任务归属检查与上游取消。
- 现有健康期并发上限与 GLM 行为不顺带重写；只让**故障恢复轮次**单飞，等待不占上游执行槽。不得以“共享预算”为名静默串行化所有健康 MT 请求。

### 4.2 固定预算

| 参数 | 不可改变的值 |
| --- | --- |
| 自动次数 | 首次尝试 + 最多 3 次重试 = 最多 4 个逻辑轮次 |
| 本地等待 | 上轮失败后分别 2、4、8 秒 |
| 单轮期限 | 25 秒，包含该轮免费候选回退、完整响应正文、解析与完整性检查 |
| 周期期限 | 从首次尝试发起算起 120 秒，包含等待；任一上限先到即停止 |
| Retry-After | 有效秒数或 HTTP-date；取本地等待与服务要求中的较晚时刻，不能提前 |
| 无法等到下一轮 | 若合法等待超出周期剩余时间，直接停止，不抢跑 |
| 成功清零 | 只有仍有效任务得到可用的真实上游翻译成功；缓存、skip、health 均不算 |

保留当前免费候选顺序和 sticky 策略。每个候选的可用时间不得超过其原有限额、25s 单轮剩余及 120s 周期剩余中的最小值；取消或期限到达后不再访问后续候选。累计耗时用单调时钟控制，Retry-After 日期只在边界转换，休眠恢复后先核对是否已到期。

候选返回有效 Retry-After 时，立即保存该候选的 `notBefore`，即使本轮另一候选成功也不清除。成功仅清故障计数/周期，主动重试也不得绕过未到期的服务端等待；未受限候选仍可按原顺序/sticky 规则提供服务，不连带串行化健康请求。若所有可用候选都须等待，下一轮准入同时遵守本地退避与候选可用时刻；候选轮内等待也计入 25s/120s，不能在额度外挂起。

### 4.3 状态机与并发边界

`ready → attempting → waiting → attempting → exhausted/blocked`；有效成功回到 `ready`。`cancelled` 是任务结果，不等于服务故障或预算重置。

- 第一个可恢复的整条免费通道失败打开恢复周期，起点回溯到该次逻辑尝试开始；一个候选失败但回退成功不打开故障周期。
- `waiting` 期间所有窗口、新切片和新会话共享 `nextAllowedAt`。到时只有一个请求能取得下一轮租约，其他请求获得等待/忙状态，不能各自再开首次。
- 故障被观察前已经合法出站的并发请求必须显式记录为既存在途任务：其失败并入同一故障波次，不另建恢复周期、不各获 3 次重试；其有效成功可结束该次故障，其他结果按轮号/任务归属处理。
- **计数口径不得藏起来**：最多 4 轮指触发故障的尝试及共享恢复尝试；故障被观察前其他既存在途请求的物理调用单独计数，不能宣称全系统窗口内只有 4 次 HTTP 调用。轮内候选回退也单独计数。
- 开始恢复后不得再放行新的“健康首次”绕过预算。旧轮、已取消任务和手动重试前周期的迟到结果不能重置新周期或回填失效任务。
- 出站前取消不占上游尝试；恢复轮一旦开始出站就占用轮次，后续取消不返还、不重置截止，也不提前已有等待。取消只终止该任务，不新增通道故障；该轮结束后的后续准入仍由共享轮次和退避决定，不能通过不断取消 A、换任务 B 获得额外尝试。
- 无有效任务时撤掉任务等待，不自动发探测；保留失败预算与绝对截止。新任务进入只复核原周期，不从零开始；已过截止则维持停止态。
- 多窗口健康并发、故障前双在途和故障后的单飞需分别测试；若现有并发接缝无法满足上述口径，先停止该切片修正准入设计，不能默改并发或弱化已确认上限。

### 4.4 错误分类

| 类别 | 处理 |
| --- | --- |
| 超时、临时网络/DNS、上游 429、可恢复 5xx | 进入共享有界恢复；尊重 Retry-After |
| 明确鉴权失败或接口不兼容 | 屏蔽受影响候选，不重复撞同一确定性错误；仍可尝试另一免费候选，全部不可用则 blocked |
| 空文本、过长输入、单段掩码/完整性问题 | 标为任务/输入失败，不把整条通道永久停用；原文和失败位置保留 |
| 本地忙、功能关闭、取消、已退休任务 | 不计为上游故障；仅未出站时不占尝试，已经出站的恢复轮取消后不返还次数 |
| 解析异常 | 依据错误证据区分输入问题与接口变化；不能仅凭一次异常断言永久不兼容 |

网关返回受控 `errorClass/status/retryAt/cycleId/attempt`，不传原始上游错误正文、凭据或本机路径。GLM 保持独立政策；可共用完整读取/取消基础设施，但不获得免费 MT 的新增自动重试。

### 4.5 协议与取消链

优先沿用现有 `POST /api/translate` JSON 请求/响应，补充 `op: submit|cancel|retry` 和归属字段；不为本轮另建 SSE/NDJSON 服务。

- 单次 `submit` 最多执行一轮，响应为 `result/waiting/busy/exhausted/blocked/cancelled/error`；等待时尽快返回，不把一个 HTTP 连接挂满 120s。
- 前端可为当前有效任务设置一次性唤醒，执行服务给出的等待，不自己计算新的退避/预算。任何唤醒、新切片入队或重开界面都必须经过同一后端准入；本地“忙”不触发高频重发，复用既有任务调度或返回的下一次可用时机。
- 在切会话、关闭和热升级时：清前端队列/定时器 → AbortController 中断在途 → 精确退休该 owner/task → 后端中断 fetch、正文读取及后续候选；迟到结果同时过代际/会话/任务/轮号检查。
- 网关监听 `req.aborted` 及未完成响应的 `res.close`；正常请求体结束的 `req.close` 不能误判取消。HTTP 完成不意味着等待任务应自动退休。
- 任务登记有界、终态释放文本；等待状态只保留必要元数据，退休标记覆盖旧请求可能到达的周期。断页、daemon 停止、网关关闭与配置禁用也须回收。
- 取消窗口 A 的任务不能取消窗口 B 的有效任务；共享的是故障预算，不是原文、任务结果或一个全局 AbortController。
- `ownerId` 等是归属标识，不是新的权限凭据；仍使用现有网关 token/Host/Origin 保护，输入字段须校验并绑定已登记任务，不能靠调用方声明越过检查。

### 4.6 实时字幕、展开即译与主动重试

**实时字幕**：恢复后优先当前内容，过期积压不全量回放；记录并显示未译片段/gap，不能把有缺段的输出标为完整。保留原文，维持原有切段与约 900ms 尾部策略，不引入批量并发。

**展开即译**：展开时固定所选任务、原文范围和切片序号，按片记录待译/完成/失败/取消。选定任务不使用 `slice(-8)` 丢译文，不因失败清空所有片段；折叠再展开不能重复计费/重复翻译已完成片段。

现有 64KB 采样尾缓冲不是全文证据。优先从当前展开容器取得所选原文；若宿主只提供采样/虚拟化局部，必须明确“原文未完整取得”，不能把缺失伪装成还在翻译。任务结束/取消后释放临时内容，不扩展为跨会话档案；超出安全处理边界须显示未完成范围，不能偷偷裁剪为成功。

**主动重试**：字幕失败提示与既有设置诊断卡调用同一个恢复操作，携带 `expectedCycleId` 和幂等操作 ID，只恢复当前有效任务。重复点击不生成多个新周期；无有效任务不发送测试文本、不复活退休任务。重开字幕/切会话不是主动重试。首次失败轻提醒、等待阶段只更新状态、耗尽再提示可重试；`/health` 成功只表示本地网关可达。

<a id="compatibility"></a>
## 5. 兼容性诊断设计

### 5.1 检查对象与状态

维护最小模块契约表，包含 `moduleId/applicability/required/optional/evidence/status/reason`。不把所有 selector 汇成一个“全站必须存在”的清单。

| 对象 | 判定依据 | 缺失处理 |
| --- | --- | --- |
| 实例归属、鉴权、目标类型 | 既有 daemon/platform/CDP 守卫 | 不可信则停止相关注入/数据链路，不能降级放行 |
| 活跃会话归属 | 既有 session 标识与防串台检查 | 不发送/渲染无法归属的会话遥测与字幕；全局非会话功能不连坐 |
| 设置寄生卡 | 当前是否在设置外观页、宿主挂载容器是否就绪 | 非该页不适用；过渡期等待；确认应存在却持续失败才降级该卡 |
| 试管/底光/光束/光环 | 当前对话、composer 与功能开关 | 无 composer 的页面不适用，不判整个宿主不兼容 |
| 思考字幕 | 当前模式、触发器和展开/增长内容 | 无思考内容不是故障；具体任务挂载失败只影响字幕链路 |
| Omni/Workbench | 所需 DOM 能力和当前可处理内容 | 无可高亮路径/无大纲内容不是挂载失败 |

对外状态为 `not-applicable/waiting/ready/degraded/failed`。`waiting` 必须在已确认适用上下文中通过既有重探机会推进；使用现有挂载等待边界或一次性有界 deadline，不能靠一次 querySelector 为空就报警。可选能力缺失记录 degraded，不让模块整体不可用。

### 5.2 局部降级与清理

- 在 `zpStart` 各模块入口隔离错误，但不能只包一个吞异常的总 try/catch；模块结果应包含实际挂载/能力证据。
- 模块资源采用最小作用域登记：DOM、监听器、Observer、计时器、rAF、GL 与异步任务归该模块；局部失败只清该桶，整代卸载仍清全部。异步回调后创建的资源也必须继承归属。
- 公共代际、清理设施或关键安全上下文不可用时停止依赖链路，不能在基础设施半坏时继续挂载。
- 不只治理 build：`setData`、路由回调、任务回写、设置同步等运行期入口也检查模块是否可用，防止坏模块每次推送继续抛错、阻断后续消费者。
- 局部恢复只使用已有挂载/路由/复探机会；同 hash 的局部失败不能触发整页无限重注或自动重启。
- API/hash 仅说明载荷身份，不代表所有模块 ready；daemon 读取必要状态摘要，不以 `window.__zprism` 存在替代真实 DOM 断言。
- 新挂载标记对称加入 [01-core-runtime.js](../app/payload/src/01-core-runtime.js) 和 daemon `UNMOUNT_SNIPPET`；不在后者与 `PORT_FILE` 之间插入常量。
- 共享清单不能替代测试：至少一组夹具独立断言关键 DOM、功能动作及资源回收，避免产品/测试共用错误 selector 同时假绿。

### 5.3 版本证据与呈现

展示 Prism 版本/hash、平台、检查时间、模块状态和受控原因。运行宿主版本须有与当前进程关联的可靠来源；当前仅见 CDP 可达性/WS 读取，未证明能可靠取得 ZCode 应用版本。

因此运行宿主版本允许为“未知”；Chromium/Electron 信息、磁盘 bundle 版本只能分别标注来源，不能冒充正在运行的 ZCode 版本。不得为填一个版本号去读取宿主私有包、增加权限或重启进程。

兼容性详细结果放入设置中心“配置与关于”的折叠区，默认不展开；仅实际功能受阻时按模块/原因/当前代去重轻提示一次。不适用不报警，等待不写“版本不兼容”。设置卡自身失败时保留后端受控诊断，不为了展示诊断再建常驻浮窗。现有 thought 诊断卡保留，其恢复按钮使用同一字幕动作。

<a id="disclosure"></a>
## 6. 数据与开销披露

实施后核对 [README.md](../README.md)、[README.en.md](../README.en.md)、[SECURITY.md](../SECURITY.md)；按实际影响更新 [HANDOFF.md](../HANDOFF.md) 和 [CHANGELOG.md](../CHANGELOG.md)，不能提前写成已交付。

| 披露项 | 应说明的内容 | 禁止误述 |
| --- | --- | --- |
| 本地读取 | 按功能列出配置、缓存、数据库、日志/rollout、用户明确选择的文件；路径类别与用途 | “只读两个文件”“从不读取正文” |
| 官方配额查询 | 端点类别、认证由后端使用、查询只读、来源独立失败 | 将保旧描述为当前实时余额；暗示会核销/重置套餐 |
| 翻译出站 | 用户启用后向所选免费/付费引擎发送待译文本；掩码不等于匿名化 | “全部本地”“技术掩码能去除全部隐私” |
| 临时状态 | 配额 lastGood、恢复预算、任务文本、LRU/采样缓冲的内存与清理生命周期 | 将临时缓存说成内容级会话导出；新增永久留存 |
| 诊断 | 受控错误类别、模块状态和时间；不默认含正文、路径、原始响应 | 将本地健康探测说成上游恢复；顺手加诊断导出 |
| 性能 | 测试环境、负载、时窗、方法、对照版本与局限 | 未测的新数字、异机异负载排名、凭源码形状承诺加速 |

本轮性能目标是“不增加稳态工作”；按需验证空闲资源、失败等待与关闭后的资源归零。既有采样不能产生证据时明确未测，不能用静态扫描替代运行时测量。

<a id="slices"></a>
## 7. 执行顺序与任务切片

依赖顺序：`P0 → Q1 → Q2 → Q3 → T1 → T2 → T3 → T4 → C1 → C2 → D1 → V1`。配额交付门过后再合入字幕，字幕稳定后再合入兼容性；测试夹具和披露盘点可独立准备。不要并行写同一 daemon、gateway 或 payload 共享模块。

> **执行进度（2026-12-07）**：P0（含浏览器侧可控时钟，见 §P0 证据）、Q1、Q2、Q3、T1、T2、T3、T4、C1、C2、D1 已落地并通过离线回归；
> 完成门以 `node app/tools/check.mjs` **41/41 全绿**（2026-12-07，209.28s）为准，另 `thought-gateway-test` 181 pass、`thought-trigger-test` 81 pass、`thought-diagnostics-test` 75 pass。
> T2 的四条守卫（准入周期门 / 任务退休门 / `expectedCycleId` 匹配 / `mtRelease` 回滚）与 T3 的七条守卫逐一 Break 后观察为红再还原转绿。
> Q3 的展示口径与维护者拍板形状（极轻标记 + 详情解释）已落进 UI，逐点 Break 见 §Q3 证据；T4 的恢复入口形状（字幕提示文本本身即入口 + 卡内 pill 共用同一动作）与维护者选定一致，见 §T4 证据；剩余切片：V1（P0 夹具含浏览器侧可控时钟、Q1–Q3、T1–T4、C1–C2、D1 均已落地）。

下列是建议的提交边界，不是现在执行 git commit 的授权。每一切片都要保持可运行，不把已合入功能依赖的 UI/取消/清理留为永久半成品。

### P0 — 建立执行基线与可证伪夹具

- [x] 重新读取规范、决策和工作树；记录 HEAD 与已有修改，确认不覆盖会话累计行/曲线/叠层修复。
- [x] 阅读 [app/tools/AGENTS.md](../app/tools/AGENTS.md) 与 [app/payload/AGENTS.md](../app/payload/AGENTS.md)；运行现有 baseline，已有失败单列而非吞掉。
- [x] 扩展现有测试注入点：可控时钟、来源部分成功、凭据切换、迟到结果、挂起响应体、可观察 abort 的 fetch、真实本地 HTTP 断连。
- [x] 夹具与测试使用合成文本/账号材料，不发送真实内容到外网；Node 标准库完成，不添加依赖。
- [x] 记录每个失败用例的预期断言；新套件只有确有必要才创建，并登记 `check.mjs`，不新增孤儿测试。

完成门：能在旧代码上重现至少一个配额假成功、body 超时/取消缺口和展开丢段行为；测试失败必须落到行为断言，不是解析/导入错误。

> P0 证据补记（2026-12-07，V1 期间收口浏览器侧可控时钟）：`app/tools/hud-i18n-quota-test.mjs` 与 `app/tools/third-party-provider-test.mjs` 原来各自内联 `window.__zpRealNow` / `__zpOff` 改写 `Date.now`，V1 把该注入点提为共享夹具模块 [`app/tools/virtual-clock.mjs`](../app/tools/virtual-clock.mjs)（`virtualClock` / `virtualClockAdvance` / `virtualClockRestore` / `virtualClockClean`，纯 Node 标准库、零依赖、只偏移 `Date.now`，不碰 `performance.now` 与 rAF）。两处调用点改为共享源码，并各加**两条新断言**：注入后 `delta === 30000/40000`（证明「变量写了」不等于「`Date.now` 真的被包住」），`finally` 还原后 `injected === false && delta === 0`（证明不留代际给同文档的后续小节）。
> 两组 Break check 精准变红后还原并 `cmp` 确认夹具文件字节一致：① 去掉 `Date.now` 包装（只留变量）→ 两套件各出一条 `delta: 0` 红；② 把还原改成空操作 → `hud-i18n-quota` 81 pass/1 fail（`{"injected":true,"offset":72000,"delta":72000}`）、`third-party-provider` 41 pass/1 fail（`delta: 100000`）。断言计数因此从 80 → **82** 与 40 → **42**。

### Q1 — 来源观测与归属模型

- [x] 修改 `app/data.mjs`：一致采集上下文、来源/池有效性校验、结构化结果与时效字段。
- [x] 保留鉴权冻结、reset TTL/退避和卡过期过滤；区分网络成功、缓存复用、失败、不适用。
- [x] 保守处理缺少窗口依据；补同值成功、有效零值、缺字段非零值、两方向部分失败及凭据中途变化。
- [x] 在 `data-plane-test.mjs` 补采集/合并断言，在 `subagent-telemetry-test.mjs` 证明仅资格门改变、预测公式不变。

完成门：旧账号迟到结果不能采用，旧来源缓存不串用；首次失败不显示零；Red/Break 证据可重现。

### Q2 — daemon 合并、时间推进与刷新协议

- [x] 修改 `app/daemon.mjs`：每来源 lastGood、attempt/success 分离，推送前归属复核、时间派生变化传播。
- [x] 修改 `app/omni.mjs` 的 quota provider 接缝：透传受控来源结果、refreshId、完成与未执行原因。
- [x] 统一刷新在途去重和总等待界；保持 quotaMs、access 策略、暂停/关闭、鉴权冻结，不以 force 绕过安全冻结。
- [x] 在 `omni-gateway-test.mjs` 与数据面测试覆盖“accepted 不等于成功”、同轮关联、部分失败和客户端断开。

完成门：静默 DB、缓存重推、休眠恢复不续鲜或冻结陈旧状态；数据 payload 无凭据/指纹。

### Q3 — 配额 UI 与历史指标说明纵切片

- [x] 修改 `19-api.js`、`06-hud.js`、`08b-vial-pop.js`、`08g-bgquota-card.js`、`08f-vial-refresh.js`、`04-i18n-format.js` 必要接缝。
- [x] 两个刷新入口共用状态语义；所有预测消费者停用失败/陈旧/失效值；不增加 HUD 常驻项。
- [x] TPS/TTFT 只改说明，横扫仪表盘、曲线提示及 catalog 展示，不改统计/查询。
- [x] 补 `hud-i18n-quota`、`third-party-provider`、`subagent-telemetry`、`session-follow`、`session-catalog` 的真实 DOM 断言。
- [x] 浏览器用合成状态覆盖暗亮、中英、窄窗、长文案、隐藏/关闭、官方/第三方模式和重新定位。

完成门：一轮真实数据契约贯通到可见结果，部分失败、陈旧与失效互不混淆；既有会话信息及叠层回归通过。

> Q3 证据（2026-12-07）：落地面为 `04-i18n-format.js`（因 1200 行模块棘轮拆出 `04b-quota-cred.js`）、`05-reset-tip.js`、`06-hud.js`、
> `08b-vial-pop.js`、`08b2-vial-spark.js`、`08d-subagent-card.js`、`08f-vial-refresh.js`、`08g-bgquota-card.js`、`08l-hud-lanes.js`、`08m-tps-dash.js`、`17-beam.js`；
> `19-api.js` 复核后确认无需新接缝（测试一律走 `setData` 与真实 DOM）。常驻层只出现 5px 小点（`role=img` + `aria-label`，色值全走既有 token 的 `var(--x, 兜底)`），
> 完整句子只进试管详情、行 `title` 与 HUD 行 `title`；被失效/未证明的池在触发摘要改显 `–`、环境底光不再取色，且 `forecast` 一律停用。
> 套件增量：`hud-i18n-quota` 58→**80 / 0**、`third-party-provider` 28→**40 / 0**、`subagent-telemetry` 27→**50 / 0**、`session-catalog` 70→**73 / 0**、`session-follow` 26 / 0；
> 全量 `node app/tools/check.mjs` **41/41 全绿**（226.69s）。
> 逐组 Break 后观察为红再还原（源文件与 `boot.js` 均字节级还原、`build.mjs --check` 判新鲜）：A 后台部分成功不着色 / B 两入口不再共用 15s 退避 /
> C 无 `disposition` 却信任 `refreshed:false` 为完成 / D 小点规则被写成 dark-only / F 重开试管沿用旧 DOM 不重绘 / G–J HUD 行、泳道、仪表盘曲线、子代理卡四处口径说明逐个摘除。
> 窄窗（360px）证明可信度长句只在卡内换行、`scrollWidth` 增量与不带句子时完全一致；亮/暗根节点断言的是“同一色值与盒子”，真机浅色眼验仍列在未跑项。

### T1 — 翻译错误分类、正文期限与取消基础

- [x] 修改 `app/translate.mjs`：外部 signal、候选完整读取 deadline、受控错误类型、Retry-After 解析及免费候选剩余预算。
- [x] 掩码完整性/缓存/skip 与通道恢复证据分开；GLM 不新增自动重试。
- [x] `thought-gateway-test.mjs` 加 headers 成功但 body 挂起、响应晚到、回退成功、解析/掩码失败和预先取消。

完成门：25s 覆盖正文及候选整体；取消后无第二候选出站；现有翻译正确性与缓存断言仍通过。

### T2 — 共享恢复协调与网关准入

- [x] 在现有翻译服务生命周期内实现周期、轮租约、绝对 deadline、候选屏蔽和状态响应；配置替换不重建预算。
- [x] `omni.mjs` 接入协议和槽位；等待不占槽，本地 busy 不冒充上游 429，缓存/health 不清零。
- [x] 以可控时钟测试 2/4/8s、4 轮、25s、120s、Retry-After、多窗口等待、新段绕过及耗尽停止。
- [x] 专门覆盖健康双在途、故障首次观察时已有在途、迟到成功、出站后连续取消并换任务、手动重试换周期；统计逻辑轮次与每个候选真实外呼。
- [x] 覆盖 GTX 限流 → Edge 成功 → Edge 失败再回退 GTX，以及限流中主动重试；确认未到期 `notBefore` 不被成功或新周期清除。

完成门：新窗口/会话不能生成独立恢复预算；不通过删除健康并发断言换取假绿；无有效任务不出站。

### T3 — 任务归属、完整性与端到端取消

- [x] `12-thought.js` 删除 MT 本地独立恢复预算，接入服务状态；`09-session.js` 明确退休旧任务。
- [x] `19-api.js` 暴露当前任务操作；清理路径、关闭、换引擎/触发模式、热升级均回收请求和等待。
- [x] 实时字幕实现当前内容优先和 gap；展开任务固定原文范围/序号，不再静默丢头、丢已译片段或清空失败任务。
- [x] `thought-trigger-test.mjs`、`persist-orphan-test.mjs` 验证超过 8 段、超过采样缓冲、切会话、关闭、热升级与折叠重开。
- [x] 网关测试通过真实本地 HTTP 断连证明 abort 已达上游，而非仅前端 Promise 不回写。

完成门：取消 A 不误杀 B；旧代/旧会话无后续外呼和 DOM 回填；未取得全文与尚未译完有不同提示。

> T3 证据（2026-12-07）：`thought-trigger-test` 81 pass / 0 fail（新增 §12 归属·状态服从·端到端取消 34 条，含 §12i「关闭态切会话零出站」）；
> `thought-gateway-test` 181 / 0 的真实断连块证明 abort 已释放上游槽位；`persist-orphan-test` 58 / 0；`session-follow-test` 26 / 0。
> 七条 T3 守卫（pump 服从耗尽门 / 到点唤醒释放镜像等待 / 队列拆除断 socket / 请求带 AbortSignal / 换引擎清镜像 / 换引擎留在途片段 / 会话退休任务）逐组 Break 后观察为红，还原重建后转绿。
> 全量回归暴露的真实产品缺口已修：`thCancelTask` 原无条件下发 `op:'cancel'`，使空闲或关闭字幕的页面在每次切会话时外呼——现只在确有在途/积压时退休，Red check 证明该断言能精准打穿旧行为。

### T4 — 共用主动重试与准确诊断

- [x] 修改 `19b-settings-page.js`、`19-api.js`、`04-i18n-format.js`：两入口调用同一动作，状态文案区分本地可达与上游服务。
- [x] 首次提醒、过程更新、耗尽提示去重；无任务、重复点击、旧 cycleId 不发测试文本或复活旧任务。
- [x] `thought-diagnostics-test.mjs` 验证状态真实 DOM、按钮可操作性、键盘可达性及双语/主题/窄窗。

完成门：用户明确主动重试才新开恢复周期；默认关闭和不静默付费的边界通过 Break check。

> T4 证据（2026-12-07）：动作唯一入口 `thRetryTask()`（`12b-thought-retry.js`，因 1200 行模块棘轮从 `12-thought.js` 拆出；恢复文案同样拆到 `04c-recovery-i18n.js`，
> `04-i18n-format.js` 本体已达上限），字幕 `.zp-th-retry` 与卡内 `[data-diag="retry"]` 复用 `zp-sc-pillbtn` 并读同一份 `thRetryView()`；
> 设置卡把「本地网关可达」与「上游通道判决」拆成两行，本地绿灯不再被当作上游恢复。
> 套件增量：`thought-diagnostics` 18→**75 / 0**（§5 新增 57 条：入口是真 `<button>`、恰好一句、双击与两入口共用一轮、四种结局各自成句、
> 无 cycle / 空队列 / 健康通道三态拒绝零出站、真实 `Enter`、双语 × 双主题 × 360px、恢复行零 token）；`thought-trigger` **81 / 0**、`thought-gateway` **181 / 0**。
> Red check：还原到 T4 之前的 `boot.js` 后 §5 打红 35 条、§1–§4 仍 18 条绿——旧代码在耗尽态只写一句 `MT(通道已停 · 可在设置里重试)` 且没有上游行。
> Break check 五组逐条转红后还原：A 去在途合并（两入口各发一轮）/ C 去掉字幕重绘签名（焦点被下一个 tick 吞掉，`Enter` 失效）/ D 去健康态拒绝（在正常字幕上写下恢复句子）/
> E 去语言切换重绘（ZH 下入口残留英文）/ F 去 `thSvcFrom` 状态跃变的卡片同步（字幕已给出入口，诊断卡仍停在旧判决、pill 恒 disabled）。
> 另有一组 Break 全绿——`thRetryTask` 内的「空队列 / 无 cycle」本地拒绝与 `thRetryNow` 出站前的拒绝等价，属冗余分支，已删除（不是用红灯换整洁）。
> 两处仅靠时序才暴露的假绿一并修进夹具（见 LESSONS #19）：`Input.dispatchKeyEvent` 的 `text` 必须是真实字符 `'\r'`；焦点与副作用断言必须跨过 ≥2 个重绘节拍并在动作之后取样。

### C1 — 模块能力状态与局部清理

- [x] 修改 `01-core-runtime.js`、`20-boot.js` 的必要生命周期接缝，建立最小模块资源归属和错误隔离。
- [x] 梳理模块依赖及 `19-api.js`/路由等运行期调用：局部失败不阻断不相关模块，关键安全失败不继续链路。
- [x] 复用 `19d-view-gate.js`、设置挂载和 daemon probe 时机；不新增扫描间隔或全局捕获来吞所有异常。
- [x] `window-filter`、`view-gate`、`persist-orphan`、`static-ratchet` 夹具分别制造临时缺失、真失败、可选缺失和关键归属失败。

完成门：半挂载资源可回收，连续热升级无残留；同 hash 局部失败不导致全量重注风暴；真实 DOM 与清单双轨断言。

> C1 证据（2026-12-07）：能力表 `ZP_CAPS`（23 行）落在 `01-core-runtime.js`，`zpBootModule()` 使每个挂载接缝独立成桶——`zpAddDisposer` 把同一条目按引用同时登记进代际总表与模块桶，先跑的一方置 `done`，另一方跳过，故半挂载只回收自己那一桶，代际清理不会二次释放。
> 状态只在**读取时**由 `na()` / `ev()` / `needs` 重算：不新增 interval，不加全局捕获。`not-applicable` 与 `waiting` 不是告警；断链读作 `failed:blocked:<seam>` 且排在适用性之前——故障优先于耸肩。`reason` 永远是受控类别，异常文本（可能含绝对路径）不出页面。
> 运行期调用按接缝分组：`setData` 的所有权判断（会话/时效）保持裸判，五个渲染器各自成为 `zpStep` 单元——一个写入者抛错不再清空整个 HUD；连续两次抛错才 park，恢复只挂在既有边上（`19d-view-gate.js` 的 cover→chat 调 `zpCapUnpark()`）。daemon 沿用每 tick 已有的 probe 读 `modulesDigest()`，`noteModuleStates()` 按 (target, gen, module:status:reason) 去重、恢复静默。
> 套件增量：`static-ratchet` 87→**106 / 0**（§8 机械对账：id 唯一、`needs` 指向已声明且无环、`roots` 35 节点全部由两套卸载闭包回收且只属一个模块、19 条挂载接缝按 needs 顺序、`zpStart` 无裸 builder、daemon 与页面接缝同名）；`window-filter` 20→**42 / 0**（§4 真失败 14 条 + §5 去重 8 条）；`view-gate` 26→**32 / 0**（§7 适用性与 park→unpark）；`persist-orphan` 58→**65 / 0**（场景 I 半挂载）。
> Red check：还原 C1 之前的 `boot.js` / `daemon.mjs` 后 §8 打红 8 条（「无裸 builder」点名 `startThemeObserver…rimBuild` 十条调用）、§4 打红 11 条。
> Break check 五组各自转红后还原：去 `zpReleaseModule`（I2/I3 红）/ 去 cover→chat 的 `zpCapUnpark`（park 永不解除，下一轮推送仍不重绘）/ 去 `zpStep` 的 park 门（每次推送重复抛）/ 去 `zpCapStatus` 的 needs 走查（断链只报 `waiting`）/ 去 `noteModuleStates` 的去重（每 tick 刷同一行）。
> 夹具打出的是两个真实缺陷，不是改期望：`zpAddDisposer` 原先只写代际总表，模块桶恒空，「局部回收」是静默 no-op（I3 的资源计数暴露）；`session` 接缝原先排在 `thought` 之后，`needs` 门读不到结果，thought 已建好表面却报 `blocked:session`——清单与 DOM 相反比没有清单更坏，故挂载顺序改为跟随依赖图，并由 §8 机械锁死（Break 证明重新调序会被打红）。
> 已知边界：`waiting` 的第三条前进路径（模块自身既有 interval，如 `spMountAttempt`）无法在本单元夹具内单独观测；「关键归属失败」按行为放在 `window-filter`（静态套件无法制造），`static-ratchet` 只锁机械不变量。活体宿主的 `modules()` 读数留待 C2 与 `uitest-*` 一并验。

### C2 — 兼容性折叠诊断与版本证据

- [x] 在设置“配置与关于”增加折叠内容，显示来源清楚的版本/能力/模块状态与受控原因。
- [x] daemon/CDP 仅复用已有请求和生命周期；没有可靠运行版本则显示未知，不拿磁盘/Chromium 版本代替。
- [x] 通知按模块/原因/代去重；不适用与等待不报警，不新增 HUD 常驻项。
- [x] `settings-center`、`view-gate`、平台运行时及会话套件覆盖隐藏、重开、禁用、无设置页与三平台证据差异。

完成门：诊断面不会自身制造巡检、常驻绘制或重启；设置卡失败不影响其他独立模块。

> C2 证据（2026-12-07）：第 45 个模块 `19g-module-diag.js`（541 行）在 `config` 分组内、`.zp-sc-about` 之前落一张默认折叠的子卡，沿用 `19f` 的既有 `.zp-sc-diag*` 类名——**零新增顶层 ID、零 `data-zp-*`、零 CSS Highlights、零新色值、零 localStorage 键**，故 `zpSweepStale()` 与 `UNMOUNT_SNIPPET` 无需对称补齐（节点随设置卡整体移除，由 `persist-orphan` 场景 J 实证）。
> 折叠态只有 header + badge（实测 `[data-mdiag]` 4 节点、0 行、0 证据行、0 按钮）；首次展开才构建计数栅格、5 行版本证据与 23 行模块表。`mdSync` 在折叠时提前返回，展开后按 `gen|version|hash|badge` 签名跳绘——状态未变即一个节点都不动，**不新增 interval / observer / document 监听 / fetch**（`static-ratchet` §9 机械锁死，`persist-orphan` J3/J6 用资源磁带实证 0 残留）。
> 版本诚实性是这张卡的核心：三处「版本」含义不同，各占一行并标注来源——运行载荷自证（`PRISM_VERSION` + daemon 盖的 `PRISM_HASH`，未盖章即写 unknown 而不猜）、daemon 下次将注入的构建（`GET /health` 新增 `build:{prism,boot,sandbox,sandboxBoot}`，与运行态不等即写「热升级尚未落地」）、网关协议版本（`OMNI_GATEWAY_VERSION`，明示非载荷版本）。沙盒构建来自另一 scheme（`zcode-sandbox://plugin-*`），本文档永远无法自证，故该行 `data-state="claim"` 且不加 alarm 类。**未知就写未知**：不拿 Chromium/UA 串、不拿磁盘常量代填。
> 复用而非新建通道：探测走 `12-thought.js` 既有的 `thProbe()`（一次设置挂载最多一次 `/health`），并挂在它已有的完成回调 `thNotifyDiag()` 上重绘——删掉该钩子，「零 page interval 仍能落地」的 J 路径断言立刻打红。排序故障优先，`not-applicable` 与 `waiting` 只是状态不是告警；`reason` 只接受 `^[A-Za-z0-9:_+.-]{1,40}$`（不含 `/` `\` 空格），异常文本不过页面，可复制摘要为纯 JSON（无 token、无路径）。
> 套件增量：`settings-center` 43→**74 / 0**（§11 折叠待机 / 点击与 API 同路 / 一次探测只走一轮 `/health` 且令牌不外泄 / skew 与 claim 标注 / 不可达与老网关只留 unknown / park 后首行 / 摘要脱敏 / 卸载复位 / 新代际回到折叠待机）；`static-ratchet` 106→**127 / 0**（§9 二十一条：自持工作为零、无 ID/属性/色值、四处接线、en↔zh 43 键对称、证据链 daemon→网关→页面、文档模块数不再漂移）；`view-gate` 32→**36 / 0**（§7b 跨路由：在 chat 停用的写入者进 Settings 即为首行且计数一致，恢复边后重建的表已自愈——缓存不留旧故障）；`persist-orphan` 65→**72 / 0**（场景 J 折叠待机→展开→离开路由的磁带与 style 数全程回到基线）；`omni-gateway` 151→**155 / 0**（standalone 网关 `build:null`、声明原样序列化、非对象声明被丢弃——该项在 linux/windows CI 同跑，即三平台证据差异的机械覆盖）。
> Red check：`git worktree` 还原 C1 快照的 `boot.js` 后跑新 §11，第一条即 `TypeError`（`settings.modDiag` 不存在），整节无法转绿。
> Break check 十三组各自转红后还原：放行任意 reason（摘要/受控原因红）· 摘要带原始异常文本（键锁红）· 折叠时仍建 body（J1 与 md0 红）· 去签名跳绘（同节点仍重建，md3 红）· 卸载不复位探测额度（红）· 沙盒 claim 当已验证（红）· 去 `thNotifyDiag` 的 `mdSyncDom`（零 interval 重绘红）· 网关无版本仍写「实测」行（unknown 行红）· `mdApiSetOpen` 里加一个 interval + document 监听（J3/J6 红）· `mdOrder` 恒定（view-gate 首行与 parked 首行双双红）· 19b 去掉 `mdOnClick` 接线（点击两断言红）· 19g 里塞 `setInterval`（§9 红）· README 模块数改一位（§9 红）。
> 夹具打出的是两个真实缺陷，不是改期望：`thProbe()` 从未读过 `j.build`，daemon 声明会永远显示 unknown（skew 断言暴露）；折叠态仍在生成 body，且计数格先写死 `0` 再等第二次 sync 才更正——「折叠 = 只剩标题」当时是假话，故改为首次展开建表并按当前计数落格。
> 已知边界：活体宿主的 `modules()` 读数与三主题/双语/窄屏眼验仍未做（离线套件覆盖机制，不覆盖观感）；直接求值挂载的夹具天然无 `PRISM_HASH`，该行走 `warn` + 「未被打上内容哈希」；沙盒行的来源永远只能是 daemon 声明（跨 scheme），卡片如实标注；通知路径未新增，仍复用 C1 的 daemon 去重，HUD 无新增常驻项。

### D1 — 披露与文档收口

- [x] 核对实际文件读取、网络出站、缓存与数据生命周期，双语 README/SECURITY 同步。
- [x] 将本计划、决策账本中的“待实现”按实际通过范围更新；未完成部分保持待实施。
- [x] HANDOFF/CHANGELOG 只记录已完成行为、已跑验证和明确未跑项；不重写原调研日期或历史验证记录。
- [x] 无新性能测量则不填新数字；仍未核验的平台、账号家族和真实上游列明限制。

完成门：文档不早于实现，也不把离线 mock 通过描述为真实上游可靠性验证。

> D1 证据（2026-12-07）：**出站面按代码逐条核对后写进文档**——配额/重置卡只打宿主账号自身的 `zcode.z.ai`（`MCP_USAGE_URL` / `RESET_STATUS_URL`）与区域家族 `open.bigmodel.cn` / `z.ai` 的 `/api/monitor`（`REGION_FAMILIES`），字幕只打 `translate.googleapis.com` / `edge.microsoft.com` / `api.z.ai`；本项目无服务端。**修正两处过窄表述**：README 原写「`/api/translate` 不夹带用户凭据」，对 GLM 引擎不成立（`translate.mjs` 以 `Authorization: Bearer` 携带宿主 Key），改为“默认零外联 + GLM 显式例外”双语同步；原写「零凭据暴露于渲染层」补上必要区分——账号 Key/JWT 确实不下发（`/api/translate` 的 `glmApiKey` 只在 daemon 进程内组装），但 `__zprism-omni-meta` 按设计缓存回环网关 `{baseUrl, token, wsRoot}`。**新增本地驻留数据生命周期披露**（双语同文）：`__zprism-pending-drafts`（草稿正文，15 分钟 TTL，读时剪枝、空即自删）与 `__zprism-thought-cache`（思考原文+译文，FIFO 300 对，**当前无任何代码路径清它**，只随宿主站点数据消失），并写明 `uninstall*` 三平台均不碰宿主浏览器数据。**账本收口**：`DECISIONS.md` 首批范围与兼容性降级两条由「待实现」改「已落地」并附 commit 与实现边界（决策文字未改写，不做反转）；`HANDOFF.md` 核心运行指标改为**不再硬编码总数**：套件清单指向 `check.mjs --list`、模块数指向 `build.mjs` 的 `MODULES`（`static-ratchet-test.mjs:1121` 只守 `≥45` 下界，故文档口径与代码下界分述），并给 ~0.55% 个核标出 `v0.13.1` 测量出处（`resource-usage-audit.md` §9.2）；`CHANGELOG.md` 只在 `[Unreleased]` 记已完成行为与 `Ran:` / `Not run:`，历史版本段与原调研日期一字未动。**未填新数字**：P0–C2 期间没有重跑任何性能测量，`resource-usage-audit` 与 HANDOFF 均引用旧实测并注明口径；未核验平台（rpm / AppImage）、`zai` 账号家族与真实上游限制继续挂在 README 免责声明、§8.1 与 V1。**核对方法备忘**：本轮两份委托审计报告均含臆造细节（不存在的 `__zprism-config` 键、把 `/open-with/apps` 说成动态枚举、`/health` 无 `build` 字段、`state.json` 无 0600），全部按代码复核后弃用——文档只收进能指到 `file:line` 的事实。

### V1 — 集成、反证与可交付状态

- [x] 完成下节矩阵、Red/Break 与同类横扫；重新构建并执行本机完整离线回归。
- [x] 在分别可用的平台执行对应 CI 命令；未执行的平台明确 Not run。（本机仅 `--ci-macos` 可用 → 5/5；`--ci-linux` / `--ci-windows` 需各自 runner，见下方 V1 证据的 `Not run`）
- [x] 经维护者授权执行活体零宿主重启热升级，保留隐私安全的真实读数摘要。（2026-12-07 只读半已验：代际落地 + `modules()` + 三源版本自证，见下方「V1 活体证据」）
- [x] 活体设置路由下的 `[data-mdiag]` 卡真实 DOM 断言与折叠/展开眼验。（2026-12-07 维护者自行打开原生设置页后补齐：真实 DOM 断言 53/53、折叠零构建真机直证、`summary()` 隐私面、浅色 / 360px / EN 三态眼验，见下方「V1 活体证据（卡体）」。全程未代宿主导航、未派发事件）
- [x] 卡体两处文案口径**已拍板并落地（2026-12-07，B + C）**：①原因列空态取 **B 案**——`mdReasonTxt()` 无已记录原因时返回空串，删 `mdiReasonNone` 中英词条（23 行里 20 行原本同一句话，把有信息的行埋掉），残留的「未记录 vs 无需记录」口径缺口作为已接受的信息损失记录在 [DECISIONS.md](DECISIONS.md)；②卡底重复提示取 **C 案**——仅存在 `failed`/`degraded` 时可见，节点常驻 DOM 用 `hidden` 控制并由 `mdSync` 每 tick 维护（新增 `data-mdiag="hint"` 钩子，避免与 19b `data-diag="lastError"` / 19f `data-pdiag="leg"` 同类名节点误伤，二者经横扫确认各自唯一、保持可见）。对照预览：`poc/module-diag-copy-preview/index.html`（4 方案 × 深浅两色 × 正常/异常/中英，28 项无头门禁）；离线 6 条真 DOM 断言 + Red check 见 [CHANGELOG.md](../CHANGELOG.md) `[Unreleased]`。
- [x] 验证源文件、机械产物、hash/代际、运行状态一致；无未恢复夹具、开关、存储或定时器。（离线 + 活体两侧均已核对：磁盘 `build.mjs --check` == daemon `/health` 声明 == 运行载荷自证 == 代际日志，见「V1 证据」与「V1 活体证据」）

完成门：允许按切片交付，但只有全部首批目标及对应证据齐备才称“完整首批已完成”。

> V1 证据（2026-12-07）：**§8.3 命令入口与 §8.1 矩阵逐套件复跑全绿**——`thought-trigger` 81、`thought-diagnostics` 75、`hud-i18n-quota` **82**（时钟收口后）、`third-party-provider` **42**、`settings-center` 74、`session-catalog` 73、`window-filter` 42、`session-follow` 26、`hud-layer` 17、`motion-axis` 22、`view-gate` 36、`compact-stack` 17、`ctx-audit` 23、`ctx-ledger` 43、`subagent-telemetry` 50；`data-plane` / `omni-gateway` / `thought-gateway` / `persist-orphan` 不打印自计总行，按 `grep -cE "^  (PASS|ok)"` 口径为 218 / 156 / 182 / 73。**本机全量 `check.mjs` 41/41（247.25s）** 与 `--fast` 10/10、`build.mjs --check`（45 模块逐字节一致，18,604 行 `#5b18862c86e782c4`）在时钟收口与全部文档改动落地后的最终状态下复跑。
> **反证留存**：P0–C2 各切片的 `Ran:` / `Red` / `Break` 记录逐条在 7 条切片提交正文内（`git log d33e542..56d19d5`），Red check 在 `a093c89` 的独立 worktree 上精准变红；V1 另加 P0 的两组夹具 Break（见 §P0 证据）。
> **一致性核对**：`boot.js == concat(45 modules)`；`PRISM_VERSION` 仍为 `0.21.0`（按计划不发版）；三条主线**未新增任何 config 桥接键 / feature flag**（`git diff d33e542~1..42734c2 -- app/config-bridge.mjs app/config.json` 无 `+ key:` 命中）；payload 无 `TODO` / `FIXME` / 调试开关，仅 19f/19g 两卡在剪贴板不可用时打印**已脱敏的摘要 JSON**（既有同款设计）；`/health` 实测只回 `{ok, version, build}`；D1 的披露改动只动文档与注释（`ci.yml` / `check.mjs` 均为注释行）。
> **仓库自洽**：tracked 文档引用的 `docs/research/github-zcode-landscape-2026-12-06.html` 已入库，`git grep` 确认 tracked 文件不引用任何仍为 untracked 的 `docs/research/zcode-plugins*`、`poc/*`、`zcodebox-research.html`，克隆后无断链。
> **`Not run`（不得由离线绿灯补位）**：`--ci-linux` / `--ci-windows`（本机无 systemd、无 `powershell`/`pwsh`，`--fast` 在该项打印 SKIP）；真实上游（`zcode.z.ai` / `open.bigmodel.cn` / `api.z.ai`）连通性与 `zai` 账号家族；rpm / AppImage 包形态。**已补位（同日卡体一轮，见「V1 活体证据（卡体）」）**：活体设置路由下 `[data-mdiag]` 卡体真实 DOM 断言与折叠/展开截图、浅色 × 深色 × EN/中文 × 360px 眼验。
>
> V1 活体证据（2026-12-07，经维护者授权 `prismctl resume` + 只读 CDP 断言，全程零宿主重启；下文日志戳按日志原样 UTC，本地时间 = +8h）：**先钉代际再发言**——resume 前活体自证 `__zprism.hash = 858fd06e1adc`（旧代，日志 `2026-12-06T19:52Z` = 本地 12-07 03:52 注入，`modules()` 直接 `TypeError`），`GET /health` 的 `build` 为 `null`（旧 daemon 本地 03:51 启动，早于 C2 提交 09:07，故 `/health` 尚不带 `build`）。这两项正是 C2 版本证据要暴露的「热升级未落地」形态，本机当场拿到了一次真实样本。
> **代际落地**：新 daemon（pid 36293）启动 4 秒后日志一条 `injected payload v0.21.0#5b18862c into target 14DD474B…（upgrade from 0.21.0#858fd06e）`，无 relaunch（同刻日志 `app 76558 confirmed flagged (CDP answered); relaunch guard armed`，走既有实例确认；CDP 61593 在），此后 `pushData … targets=1` 严格每分钟一条 → 无重复注入、无双代并存。
> **三源版本一致（仅版本/哈希，无用户内容）**：磁盘 `build.mjs --check` = `#5b18862c86e782c4`（45 模块逐字节）；daemon 声明 `GET /health` → `build:{prism:"0.21.0", boot:"5b18862c86e782c4", sandbox:"0.15.0", sandboxBoot:"c197c3838b717049"}`（第四值可独立复算：`sha256(app/payload/sandbox.js)[:16] == c197c3838b717049`，与 `daemon.mjs:88` 同式）；运行载荷自证 `__zprism.version/hash` = `0.21.0` / `5b18862c86e7`、`modules().gen = 51`。另实测网关协议版本 `/health.version = 0.10.0`——它与载荷版本含义不同，卡体把三者各占一行属离线 `settings-center` 已锁的设计，本轮活体未渲染该卡故不复述其 DOM。`/health` 由页面内自带 token 的 `fetch` 读取，token 从不离开渲染层。
> **`modules()` 真机读数**：23 张能力卡 = `ready 19` / `waiting 3`（`vial`、`lanes`、`compact`，`reason` 均为 `null`）/ `not-applicable 1`（`settings`，因设置路由未开）/ `failed 0` / `degraded 0`；必选模块无一条未就绪；`modulesDigest() = {gen:51,total:23,ready:19,bad:[]}`。故徽标应读作「等待 3」而非故障，与离线 `settings-center` 的等待态分支同构；顺带真机证明 `mdReasonTxt(null)` 落 `mdiReasonNone` 而不是 `undefined`。
> **只读残留核对**：`#zprism-hud` / `#zprism-beam` / `#zprism-aura` 各恰好 1，无重复浮层；`zprism*` Shadow 宿主 0 个。活体共 22 个 `zprism-*` 顶层 ID，其中 21 个直接出现在 `zpSweepStale` 的 ID 清单里；唯一不在清单的 `#zprism-thought-sub` 由 `12-thought.js:503` 挂 `data-zprism-owned`，而 `zpSweepStale`（`01-core-runtime.js:347`）与 `UNMOUNT_SNIPPET` 都按属性清扫——活体 `[data-zprism-owned]` 恰好就是这一个节点，归属闭环成立。
> **热升级未复位用户态**：换代后 `sandboxTheme()` 仍返回 `{theme:"prism", dark:true, sig:"prism|d|1k94n39"}`（`scopes.dark/light` 均为 `prism`），`getMotion() = full`、`getAmbient() = 100`、`getLang() = zh` 全部保持；当时无沙盒 iframe 目标（`sandboxIframeTargets = 0` / 共 5 个 target），故跨代沙盒主题同步本轮只观察到底层快照，未做真机 iframe 断言。
> **Q1/Q3 的活体侧证（只读，未据此改代码）**：`__zprism.data.quota.obs` 在真机携带完整来源结构——`refreshId:"q2"`、`owner{known:true,stable:true,changedDuringRound:false}`、`sources.monitor{source:"monitor",attemptResult:"failed",errorClass:"empty"}`、`sources.mcp{source:"mcp",attemptResult:"skipped",errorClass:"frozen"}`。这解释了日志里 `quota round q1: failed`（daemon 启动 0.6s）与 `quota round q2: failed`（首个计划刷新，日志 `2026-12-07T07:56:26Z` = 本地 15:56）两条：`classifyQuotaRound`（`app/data.mjs:489`）在 `good === 0` 时判 `failed`，而 `frozen` 计为 `aside`（既不算胜也不算通道故障，`data.mjs:487`）——同轮 `pushData: quota=true` 依旧推送，即「失败来源保留上一次真实观测时刻」的设计在真机成立。`frozen` 腿是此前 401/403 的按凭据指纹冻结（`checkAuthFreeze`，`data.mjs:217-224`），凭据指纹变化即自动解冻，非永久停摆。全日志 `quota round … : failed` 共 2 条，均为此形态，非回归。
> **活体轮之后的最终树复跑**：本机全量 `check.mjs` **41/41（278.37s）**、`--fast` 10/10、`build.mjs --check` 仍逐字节新鲜——本轮只动文档与 `app/tools/AGENTS.md`，无产品代码变更。
> **顺带记下一条本机观察**（只读取证，未动任何进程）：`prismctl resume` 让旧 daemon 96078 干净退出（日志 `SIGTERM; bye`），新 daemon 36293 成为唯一监听者（`lsof` 仅 `127.0.0.1:61140`），此后 `pushData … targets=1` 与 `injected payload` 各只出现一份 → 无双注入。**但另有一个 12-06 23:03 起、无任何监听的 `daemon.mjs` 遗留进程 41747 仍存活**：resume 后再观察 ~16 分钟，其 CPU 从 `0:39` 涨到 `0:41`（说明它在跑某种定时器），日志里却没有它的第二条 `pushData`，也没有第二次注入。该进程早于 `mainGate` 单实例门的引入时点，不影响本轮交付证据，**是否清理由维护者决定**（不擅自 `kill`）。
>
> V1 活体证据（卡体，2026-12-07 同日续；维护者自行打开原生设置页后补齐，探针 `/tmp/live-card2.mjs` / `/tmp/live-light4.mjs` / `/tmp/live-360.mjs` / `/tmp/color-audit.mjs`，一次性只读、未进 `app/tools`）。**代际先钉**：`shasum -a 256 app/payload/boot.js` 前 16 位 `5b18862c86e782c4` == 活体 `__zprism.hash`，`sandbox.js` 前 16 位 `c197c3838b717049`，`modules().gen = 51` → 活体即当前树，本轮无需 resume。**真实 DOM 断言 53/53 全绿**：折叠态 = 头部 + 徽标（`[data-mdiag="body"]` 带 `hidden`、`getClientRects() === 0`、可见行 0），展开后 23 行 == `rowCount` == `modules().mods.length`、6 个计数格逐项等于报告、徽标「3 项等待」`data-state=wait`、行序「等待在前、就绪垫底」、总数标签为「已声明」、`reprobe` + `copy` 两按钮就位、无 clipped 溢出。
> **上一版探针的三条红灯全部是我方缺陷，不是产品缺陷**（教训入 LESSONS 22）：①折叠语义用错——`mdHtml()` 恒发 `body` 包裹、`mdSync()` 折叠时只翻 `hidden` 并提前返回（`19g-module-diag.js:439` / `:449`），「零构建」指表格未生成，而非包裹节点不存在，离线 `settings-center-test.mjs:807` 早已用 `rowsBuilt === 0` 锁死该不变量；②`modDiag.summary()` 本身返回字符串，我再套一层 `JSON.stringify` 导致二次编码，键名退化成字符下标、571 个「路径分隔符」全是 JSON 转义反斜杠；③一处抛错把后续浅色 / 窄窗 / EN 阶段整体吞掉。修正后重跑 53/53。
> **折叠零构建的真机直证**：移除 `#zprism-settings-card` 后调用 `__zprism.settings.mount()`（daemon 每 tick 用的同一入口）→ 新挂载读数 `body.innerHTML 0` / `rows 0` / `ev 0` / `btns 0`，而徽标仍由报告算出「3 waiting」。**展开态版本证据五行原样**：`PRISM v0.21.0 · #5b18862c86e782c4 — 本文档正在运行的载荷 / 取自本代运行时常量，不是磁盘上的数字`、`51 — 本文档的挂载代际 / 每次热升级都会递增`、`v0.21.0 · #5b18862c86e782c4 · sandbox 0.15.0 — 守护下次将注入的构建 | 与正在运行的一致`、`v0.15.0 · #c197c3838b717049 — 沙盒载荷（仅守护声明）| 仅由守护声明：沙盒帧属另一来源，本文档无法证实其运行版本`、`GW v0.10.0 · 18ms — 本地网关协议 | GET /health 实测——是网关协议版本，不是载荷版本`。上一段「本轮活体未渲染该卡故不复述其 DOM」的限制到此解除。
> **能力报告随路由翻转（C1「读取时判定」真机成立）**：Settings 未开时 `ready 19 / not-applicable 1（settings）`，开启后同一文档 `ready 20 / waiting 3 / na 0`，无需重启或换代。
> **`summary()` 隐私面（真机 3,373 字符）**：`/` 与 `\` 命中 **0** 次（`mdSafeReason` 的 `[A-Za-z0-9:_+.-]{1,40}` 字符集天然排除路径分隔符）、无 token / cookie / authorization / localStorage / sqlite / `Users` 字样、`modules[].reason` 全为 `null` 或匹配该字符集、行数 == 报告行数、`daemonBuild.boot == 运行 hash`、`gateway = {version:"0.10.0", rttMs:18}`。
> **浅色模式（方法学修正）**：`Emulation.setEmulatedMedia(prefers-color-scheme: light)` 对本卡体无效——payload 内 `prefers-color-scheme` 命中 0 处，浅色真源是 `html.dark` 类（`03-themes.js:237 hostIsDark()`），改仿真只动 `matchMedia` 不动像素；而宿主 `dark` 类由宿主持久化，不能代改。改为读取宿主**自己声明**的浅色 token（`@theme :root, :host` + `.theme-zai-light`，10/10 解析出字面值）并只内联在 `#zprism-settings-card` 上，配三道自证门禁：①把抽出的 **dark** 映射重新内联必须是无操作（实测 `cardBg` / `titleColor` 一字不变 → 抽取忠实）；②浅色必须让 `cardBg` 真的翻转（`rgb(43,43,43)` → `rgb(255,255,255)`）；③成对截图 md5 必须不同。结果：9 类文本样本 WCAG AA 全过，**深色 min 6.02:1 / 浅色 min 15.91:1**，两态均无 clipped。**捕获陷阱**：`captureBeyondViewport: true` 叠 `setDeviceMetricsOverride` 时返回陈旧位图（配色改了、两张 PNG 的 md5 仍完全相同），故所有截图改为 `scrollIntoView` 后视口内 clip + `captureBeyondViewport: false`，并以「已知变更必须改变像素」为门禁。
> **360px 与 375px 窄窗**：`innerW 360 / scrollW 360`（无横向溢出）、23 行全可见、5 证据行、0 clipped 文本，浅色同测通过；EN 态徽标 `3 waiting`、标签 `declared`、五行注记全英文、0 clipped。
> **静态色值审计**：`/tmp/color-audit.mjs` 扫 `app/payload/src/19*.js` 的 58 条颜色声明，**0 条**脱离宿主 token 硬编码（字面量只允许出现在 `var()` 兜底位）→ 正面印证 `docs/DECISIONS.md:37` 的「零新色值」边界，浅色跟随宿主属构造性成立而非猜测。
> **复位与残留**：折叠回原态、`getLang() = zh`、`theme/motion/ambient` 未动、卡片 `style` 属性回到 `null`、探针属性 `data-zprobe-*` / `data-zprism-light` 全部移除、滚动位置逐容器还原、`zprism-*` 顶层 ID 集合与前置**完全一致（+0 / −0）**、`[data-zprism-owned]` 仍恰为 1 个节点。全程未派发任何输入事件、未 `Page.reload`、未代宿主导航；卡片重挂只走 `settings.mount()` 这一既有入口。
> **眼验发现的两条文案口径已拍板落地（2026-12-07，B + C）**：原因列空态留空（不再逐行「未记录原因」），卡底重复提示仅在异常态出现；实现与断言见上方清单项与 [CHANGELOG.md](../CHANGELOG.md) `[Unreleased]`。
> **本轮之后复跑**：`node app/tools/check.mjs --fast` 10/10、`build.mjs --check` 逐字节新鲜（卡体一轮零产品代码变更，只动文档与 `LESSONS.md`）。

<a id="verification"></a>
## 8. 验收矩阵与反证

### 8.1 必测行为

| 编号 | 场景 | 必须观察到的结果 | 套件 |
| --- | --- | --- | --- |
| Q-A | 首次全失败、空对象、缺字段、合法零值 | 未知与零可区分；无伪造采集成功 | data-plane |
| Q-B | monitor 成功/MCP 失败及反向 | 独立更新，部分失败可见 | data-plane、omni-gateway、hud-i18n-quota |
| Q-C | 同值新采集、缓存重推、paused/off/inflight | 只有新采集更新成功时间/成功反馈 | omni-gateway、hud-i18n-quota |
| Q-D | 两周期前/等于/后一刻，静默库，休眠恢复 | 陈旧按成功时间派生，不依赖 DB 水位 | data-plane、hud-i18n-quota |
| Q-E | 账号/区域/来源切换、已知 reset 跨越、迟到结果 | 旧值不进入当前余额和预测；凭据读取失败不当相同账号 | data-plane、omni-gateway |
| Q-F | 失败/陈旧/失效，恢复成功 | 所有卡及强调停止/恢复预测；公式保持不变 | subagent-telemetry、third-party-provider |
| Q-G | reset 缓存、退避、卡到期、鉴权冻结 | 缓存不续鲜，过期卡不复活，force 不绕过冻结 | data-plane |
| T-A | 单候选限流、回退成功，随后再回退受限候选 | 不误停整个 MT；未到期 notBefore 跨成功/主动重试保留，逻辑轮次与物理请求分开 | thought-gateway |
| T-B | 新片、新窗、切会话撞 2/4/8s 等待 | 不提前出站，不产生独立预算 | thought-gateway、thought-trigger |
| T-C | 第 5 轮、25s body 挂起、120s 到期、Retry-After 超界 | 到界停止；无“只限制 headers”或每候选重开 25s | thought-gateway |
| T-D | 本地忙、输入错误、缓存/skip/health、明确鉴权错误 | 错误正确分域；缓存与本地健康不清零 | thought-gateway、thought-diagnostics |
| T-E | 关闭/切会话/热升级发生在 fetch、body、等待、候选之间；连续取消再换有效任务 | abort 与零旧任务后续出站；不回填、不返还已出站轮次，不突破共享预算 | thought-gateway、thought-trigger、persist-orphan |
| T-F | 两窗口健康并发、故障前在途、恢复单飞、取消一窗 | 不放大恢复预算；不误杀另一有效任务 | thought-gateway |
| T-G | 实时积压、展开 >8 段/采样缺头、失败后重开 | gap 可见；展开不静默丢任务，未取得与未译完不同 | thought-trigger |
| T-H | 两主动重试入口、双击、旧 cycle、无任务 | 同动作、幂等、无测试文本、无旧任务复活 | thought-diagnostics、thought-gateway |
| C-A | 非适用页面、延迟 DOM、可选缺失、必需失败 | 各状态不同；仅真受阻轻提示一次 | view-gate、settings-center、window-filter |
| C-B | build 中途失败、setData 某消费者失败、基础归属失效 | 局部清理/隔离；关键链路 fail closed | persist-orphan、window-filter、session-follow |
| C-C | 同 hash 局部失败、重复路由、连续热升级 | 不全量重注风暴、不重复监听/通知、无资源残留 | persist-orphan、static-ratchet |
| X-A | 中英/暗亮/窄窗/长字/隐藏/关闭/低动效 | 文字可读，重锚正确，关闭不被推送打开 | hud-i18n-quota、hud-layer、settings-center、motion-axis |
| X-B | 草稿/真实会话切换、第三方与官方、历史 TPS/TTFT | 数值与说明不串台；历史事实不因时间过期 | session-follow、session-catalog、third-party-provider |
| X-C | 对话/设置/自动化、上下文/压缩叠层、媒体检视 | 与既有功能共存，无遮挡/残留回归 | compact-stack、view-gate、ctx-audit、ctx-ledger、omni-viewer |

### 8.2 Red check、Break check 与同类横扫

- **Red**：对 fix 的新增断言，在旧实现或仅撤去该修补的隔离副本精准失败；记录失败断言及原因。不能把语法错误、缺依赖或跳过当红灯。
- **Break**：分别临时破坏账号代际守卫、采集时间更新门、预测资格门、共享预算/截止、取消归属、cache/health 成功判定、局部清理、安全拒绝中的核心分支，证明对应行为断言真红。
- **横扫**：quota 主卡/后台卡/刷新两入口/预测强调；MT 两候选/stream-expand/设置与字幕重试/所有取消出口；模块 build/数据推送/路由/清理，不只修报告中的单入口。
- 变异在隔离副本优先执行；不能覆盖现有未提交工作。收尾固定为源码 SHA 复核 → 重建 boot → `build --check` → 相应绿测；只看 git status 不够。
- headless 等真实挂载事件/DOM 条件；跨 reload 要证明已进入新文档，不能赌固定 sleep。
- 模拟 fetch 必须响应 AbortSignal，另用本地 HTTP 证明连接关闭确实到达取消链；否则“无旧回写”不代表“无旧出站”。

### 8.3 命令入口（V1 已于 2026-12-07 在本机逐条执行，结果见 §V1 证据；Linux / Windows 平台任务仍为 Not run）

以 [check.mjs:34](../app/tools/check.mjs#L34) 为套件真源，不在多个文档硬编码总套件数。

```bash
node app/tools/check.mjs --list
node app/payload/build.mjs
node app/payload/build.mjs --check
node app/tools/check.mjs --fast
node app/tools/check.mjs --suite data-plane
node app/tools/check.mjs --suite omni-gateway
node app/tools/check.mjs --suite thought-gateway
node app/tools/check.mjs --suite thought-trigger
node app/tools/check.mjs --suite thought-diagnostics
node app/tools/check.mjs --suite hud-i18n-quota
node app/tools/check.mjs --suite third-party-provider
node app/tools/check.mjs --suite settings-center
node app/tools/check.mjs --suite persist-orphan
node app/tools/check.mjs
```

矩阵中的其余定向套件按相同 `--suite <id>` 入口执行。分别在对应 OS 执行 `--ci-linux`、`--ci-windows`、`--ci-macos`；macOS 本机通过不能冒称 Linux/Windows 已验证。`omni-viewer` 本地专有媒体能力与真实宿主验收单列。

### 8.4 浏览器、活体与性能验证

先在本地 fixture server 的浏览器使用功能，检查黄金路径和矩阵中的边界，观察 console/network 和旧功能回归。UI 验收必须有真实 DOM/可见结果，不止 evalJson 无异常；无需故意向真实翻译服务发送错误或测试文本。

活体操作另行取得授权后，先确认实例/目标归属与测试租约，保存并在 finally 恢复设置、localStorage、lease 和临时挂载。通过受控本地夹具制造陈旧、耗尽、挂起正文、长译文、缺 landmark 等稀有状态，交给维护者眼验；不点击其进行中的会话、不合成 Escape、不随意重启宿主。

记录：空闲与关闭后的 rAF/GPU/观察器/计时器/队列数量，恢复等待时外呼计数，热升级后的旧代资源。若不能运行浏览器或活体，明确 Not run 与阻碍，不用离线绿灯补位。

<a id="delivery"></a>
## 9. 交付、热升级与回退

### 9.1 集成纪律

- quota、translation、compatibility 三条主线可分别评审，生产启用只使用完整纵切片；不新增用于长期兼容半成品的 feature flag。
- 协议双方随同一交付更新；复用现有 hash/代际热升级，旧代任务退休。不要永久维护两套成功/失败语义。
- 配置同步不能重建通道预算；daemon 进程确实重启后内存状态自然丢失，首次采集未知，不宣称可跨进程保存恢复周期。
- 未知协议/失效任务宁可返回受控不可用，不发送不受预算管辖的翻译或把旧数据当成功。
- 当前任务不修改 CI/CD、安装器、权限或宿主控制策略；确需改变这些边界须单独说明并获授权。

### 9.2 经授权后的零宿主重启升级

1. 复核所交付源码、工作树和独立测试结果，重建 boot 并检查机械一致性。
2. 按当前平台现有 daemon 控制流程刷新服务；macOS 可沿用已验证的 `./app/prismctl resume`，但执行前仍核对实例和当前运行状态。
3. 下一既有 tick 卸旧代/注新代；确认宿主 PID 未因本任务变化，payload hash/代际与真实 DOM 一致。
4. 检查新旧 protocol/task 交接、两个窗口、已打开卡片、正在等待的字幕及设置关闭状态。
5. 记录实际 Ran/Not run，未验证的平台/真实账号家族/真实上游不补写为通过。

### 9.3 回退与停止条件

出现跨账号/会话混用、关闭后出站、旧代复活、重试超界、宿主归属放行、永久资源残留或全量重注风暴，停止对应交付，不以隐藏提示掩盖。

优先停止受影响模块/任务，不新增宿主重启逃生链；保留原文与用户设置。回退到已验证的完整源码与协议组合，重新构建、跑门禁，再按授权热升级。不能只回退 `boot.js`，不能使用 `git reset --hard` 或覆盖他人未提交工作；已提交的回退另行走明确授权的可审查更正提交。

<a id="traceability"></a>
## 10. 决策追踪、技术门与后续候选

### 10.1 Q1–Q16 追踪

| 决策 | 本计划落实点 | 完成证据 |
| --- | --- | --- |
| Q1 可信可靠优先 | §1、Q/T/C/D 纵切片 | 不新增指标/发布面 |
| Q2 内容导出排除 | §1.4、§6 | 无新增录制/正文导出/持久化 |
| Q3 不增 HUD 且评估波及面 | §3.5、§8 | 主卡/后台/会话/第三方横扫 |
| Q4 文档与术语落盘 | §1.1、本计划及原报告/词表/账本 | 链接与状态一致，待实现不冒充已实现 |
| Q5 保旧但不假信 | §3.1–§3.3 | Q-A/B/E/F |
| Q6 受理与成功分离 | §3.4 | Q-C |
| Q7 局部降级、安全停链 | §5.1–§5.2 | C-A/B/C |
| Q8 失败提醒与有界恢复 | §4.2–§4.4 | T-A/B/C/D |
| Q9 共享故障预算 | §4.1、§4.3 | T-B/F |
| Q10 实时与展开不同积压语义 | §4.6 | T-G |
| Q11 动态治理只限配额 | §3.5 | X-B；统计公式未变 |
| Q12 网关授权独立设计 | §1.4、§10.3 | 未混入资源授权重构 |
| Q13 两周期、跨归属/reset 失效 | §3.1–§3.3 | Q-D/E/G |
| Q14 2/4/8s、3 次重试、25s/120s | §4.2–§4.3 | T-B/C/F，逻辑轮次与真实调用账分开 |
| Q15 共用主动重试、health 不算恢复 | §4.5–§4.6 | T-D/H |
| Q16 配置与关于折叠诊断、不增巡检 | §5.3 | C-A/C、X-A |

### 10.2 执行前技术验证门（不是重问产品决策）

| 门 | 必须确认 | 不能证明时的处理 |
| --- | --- | --- |
| G1 归属/窗口证据 | 来源实际返回字段、身份中途变化、窗口边界是否足够 | 保守未知/失效，禁止预测；不发明账号 API 或 reset 周期 |
| G2 可取消测试基础 | mock body 挂起可中断，真实本地 HTTP 断连可观察 | 先修夹具，不能宣布取消已实现 |
| G3 恢复并发 | 健康并发、故障前在途与单飞恢复计数可审计 | 停该切片修正准入，不静默扩大次数或全局串行化 |
| G4 展开全文依据 | 当前 DOM 是否提供完整所选文本，缓冲是否截断 | 明示未完整取得，不能声称完整翻译；不新增后台录制 |
| G5 模块局部清理 | Build 与运行期资源都可归属/回收，依赖关系明确 | 先补该模块生命周期，不放任半挂载或总 catch 吞错 |
| G6 运行宿主版本 | 能否与当前运行进程关联 | 显示未知；不混用磁盘/Chromium 版本 |
| G7 平台与活体可用性 | 真实测试环境、授权、账号条件 | 分平台/服务列 Not run，不能由 mock 推导上线结论 |

### 10.3 十四项原提案处置

| 原编号 | 处置 | 重新进入工作的条件 |
| --- | --- | --- |
| 1 逐 token 间隔/轮次 diff | 暂缓 | 合法只读数据源、指标定义和真实需求成立；刷新间隔不能冒充 token 间隔 |
| 2 pace | 后续候选 | 配额可信度完成，窗口/薄样本语义清楚，UI 另行确认 |
| 3 数字出处徽标 | 收窄为首批配额可信度 | 本计划 Q1–Q3，不推广到所有数字 |
| 4 二分/游标/rect 缓存 | 暂缓 | 同负载剖析证明当前 14 点图确有热点，完整考虑布局失效 |
| 5 缓存 miss 原因族 | 后续候选 | 宿主字段支持证据/推断/未知分层，不臆断服务端 TTL |
| 6 版本监听重注 | 改为兼容诊断 | 本计划 C1–C2，复用原链路 |
| 7 landmark 契约 | 首批 | 本计划 C1–C2，独立行为断言不可省 |
| 8 SQLite 简单最低版本门槛 | 不采纳 | 可记录版本/补丁诊断；不阻断启动或写宿主库 |
| 9 免费端点恢复 | 首批 | 本计划 T1–T4；Edge keyless 不是新功能 |
| 10 批量与尾部策略 | 后置 | 首批只做恢复/取消/任务完整性；批量、最大等待另行验证 |
| 11 Apple 引擎 | 暂缓研究 | 模型/许可/daemon/分发/跨平台事实先核实，不承诺零网络 |
| 12 单文件会话 trace | 内容导出排除 | 白名单诊断摘要另案；正文导出需独立隐私与生命周期设计 |
| 13 官方插件壳 | 保持延期 | 官方 CDP 封堵信号或真实零 CDP 只读需求触发后另行立项 |
| 14 读取与开销披露 | 首批 | 本计划 D1；数字须有同环境可复现证据 |

网关资源授权收窄另案须考虑原生媒体/字体/Range/重试等资源请求不能一律加 header，也不能机械改为用一次即失效的 token；本计划不实现该协议。

<a id="plan-validation"></a>
## 11. 本计划检查记录

- **Ran（计划层）**：只读核对当前源码/测试清单及 Q1–Q16；独立字幕实现接缝研究和完整计划契约审阅；修正取消返还次数、候选限流等待被清零两处歧义；本地链接、源码引用、预算参数、任务状态和文档格式检查；原报告入口真实 DOM 与控制台检查。
- **Not run（功能层）**：payload 构建、fast/完整/定向功能套件、Red/Break、浏览器功能与活体宿主验收、真实配额/翻译请求、跨平台执行、性能测量。均未因本计划落盘而获得执行或发布证明。
- 当前交付只新增实施计划及原报告的入口链接；不改变上述功能现状，不操作宿主，不创建提交。
