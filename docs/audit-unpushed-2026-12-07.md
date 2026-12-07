# 本地未推送内容验收 — 2026-12-07

## 1. 范围与结论

**结论：暂不通过，建议暂缓推送。** 现有离线回归全绿，但补充隔离复现确认了跨窗口译文隔离、任务取消、重试上限、账号归属及配置桥接等缺口。

| 项目 | 固定审查范围 |
| --- | --- |
| 分支 | `main` |
| 远端基线 | `0f8fd73979643fd66e97877418fbe0f0b8ecea44`；验收时通过 `git ls-remote origin refs/heads/main` 核对 |
| 本地 HEAD | `4bf03ac3d71b7d1a1b51eae7b75e934ba7145b25` |
| 未推送提交 | 19 个 |
| 差异规模 | 72 个文件，+12,714 / −741；包含生成物 `boot.js` |
| 工作区 | 验收开始与结束均干净；本报告在验收后单独新增，不属于上述 19 个提交 |
| 环境 | macOS arm64，Node.js 24.22.1 |
| 当前处置 | 仅审查和验证，未修复、未提交、未推送；所有发现仍为未关闭 |

固定比较命令：

```bash
git diff 0f8fd73979643fd66e97877418fbe0f0b8ecea44...4bf03ac3d71b7d1a1b51eae7b75e934ba7145b25
```

规范轴与需求轴分别审查，再逐条核对源码及复现候选问题。**规范轴 7 项，需求轴 9 项，对应 11 个独立问题**；两轴存在重叠，不应把 16 条计数当成 16 个独立缺陷。两轴最严重问题均包含跨窗口译文隔离失效。

下列源码行号均对应上述固定 HEAD，后续修复可能使行号漂移。本报告是该快照的验收记录，不代表后续版本状态。

## 2. Standards：规范轴 7 项

### S1 · P1 · 重试结果跨窗口串台

- 位置：[app/omni.mjs:1005–1007](../app/omni.mjs#L1005)、[app/omni.mjs:1057](../app/omni.mjs#L1057)、[app/payload/src/12-thought.js:976](../app/payload/src/12-thought.js#L976)。
- 原因：网关幂等账本只按 `actionId` 查找和写入；各窗口的操作序列从 `a1` 起，没有把 owner、代际或任务纳入账本键。
- 复现：独立回环网关使用全模拟上游；A 耗尽后以 `a1` 重试成功，B 在自己的有效任务中耗尽后也以 `a1` 重试。
- 实际：B 收到 `translated:Alpha original reasoning sentence.`，与 A 的译文相同；B 此次上游调用数为 0，B 自己的任务仍在登记表中。
- 契约：[吸收计划 §4.5–4.6](absorption-plan-github-zcode-landscape.md#L206) 要求共享故障预算，不共享任务结果；主动重试仅恢复当前有效任务。

### S2 · P1 · 主动重试迟到结果污染新会话

- 位置：[app/payload/src/12-thought.js:979–998](../app/payload/src/12-thought.js#L979)。
- 原因：`thRetryNow()` 未像普通 `submit` 那样登记可中断在途请求；回写仅检查 `zpStale()`，不检查 epoch、当前会话、任务或字幕开关。
- 复现：VM 执行实际载荷函数，挂起旧会话的重试响应，调用真实 `thRetireSession()`，建立新会话队列后再交付旧响应。
- 实际：当前已是 `session-B`，字幕列表仍插入 `Old session source text.` 的译文；新会话队列从 1 项变为 0，首项被旧响应的 `thQueue.shift()` 移除。
- 契约：[DECISIONS「取消与积压语义」](DECISIONS.md#L47) 与[吸收计划 §4.5](absorption-plan-github-zcode-landscape.md#L212) 要求切会话退休旧任务，迟到结果通过归属检查后才能回写。

### S3 · P2 · 网关主动重试取消链断开

- 位置：[app/omni.mjs:1034–1042](../app/omni.mjs#L1034)。
- 原因：重试分支创建 `AbortController` 并挂到任务上，却未设置 `opts.signal`；`mtRunRound()` 收不到取消信号。普通提交分支有该赋值，不能据其通过推定重试分支也正确。
- 复现：独立回环网关中挂起模拟上游的重试请求，通过真实 HTTP 发出 `op: cancel`，检查上游 signal 后再释放响应。
- 实际：取消响应为 `cancelled`，上游 `signal.aborted === false`；迟到请求仍返回 `result`，共享通道状态变回 `ready`。
- 契约：[DECISIONS:47](DECISIONS.md#L47) 要求取消旧任务及后续出站；[吸收计划:175](absorption-plan-github-zcode-landscape.md#L175) 只允许有效任务的真实成功清零预算。

### S4 · P2 · GLM 自动重试失去上限

- 位置：[app/payload/src/12-thought.js:437–450](../app/payload/src/12-thought.js#L437)。
- 原因：原 `TH_FAIL_GIVEUP = 4` 与截止分支被删除，GLM 的结构化服务错误也进入固定两秒重试；免费 MT 的后端预算不适用于 GLM。
- 复现：VM 执行实际 `thPump()`，设引擎为 GLM，上游始终返回 `status:error, errorClass:server`；使用受控定时回调推进，不等待真实上游。
- 实际：请求数和失败数均达到 7，队列仍有 1 项，下一次延迟仍为 2000ms。
- 契约：[DECISIONS:46](DECISIONS.md#L46) 明确不扩展付费 GLM 自动重试范围；[吸收计划:163、204](absorption-plan-github-zcode-landscape.md#L163) 要求保持 GLM 独立政策。

### S5 · P2 · 跨轮切换账号仍保留旧余额与重置卡

- 位置：[app/data.mjs:505–515](../app/data.mjs#L505)、[app/daemon.mjs:1547–1548](../app/daemon.mjs#L1547)。
- 原因：配额合并只检查本轮 `ownerChangedDuringRound`，没有比较前后两轮的归属；reset 返回空时，daemon 继续保留 `lastReset`。
- 复现：使用临时虚构凭据文件和模拟 fetch，调用实际数据模块与从 daemon 提取的 `runQuotaRound()`；A 成功后，在下一轮开始前换成 B，让 B 的来源全部返回 503。
- 实际：本轮 `ownerStable:true`、`ownerChangedDuringRound:false`；仍显示 A 的 `used:123`，仅标 `validity:unproven`，同时保留 A 的 1 张重置卡。123 与卡数均为测试夹具，不是真实账号数据。
- 契约：[DECISIONS:33](DECISIONS.md#L33) 要求跨账号失效；[吸收计划:87、117](absorption-plan-github-zcode-landscape.md#L87) 禁止误保留前账号值，账号未知或变更时不得复用旧卡。

### S6 · P2 · 活体脚本异常路径会遗留用户宽度与配置写入

- 位置：[app/tools/uitest-v22.mjs:250–273](../app/tools/uitest-v22.mjs#L250)。
- 原因：宽度恢复在 `try` 中，`finally` 只恢复媒体模拟、HUD 类名并释放租约；没有无损恢复宽度及 outbox。
- 复现：只在隔离 VM 执行脚本实际宽度段与 `finally`，模拟 240px 已应用后 CDP 响应丢失；未在生产上执行该故障路径。
- 实际：原始宽度 280，残留宽度 240，outbox 最后一项也是 240，租约已释放；真实 daemon 后续可消费这个测试值并写入配置。
- 契约：[app/tools/AGENTS.md:29–32](../app/tools/AGENTS.md#L29) 要求开场捕获真实状态，`finally` 无损恢复。
- 处置：本次未直接运行完整 `uitest-v22.mjs`，改用带独立快照和还原校验的临时活体探针。

### S7 · P2 · 全失败刷新被当成中性结果

- 位置：[app/payload/src/08f-vial-refresh.js:134–144](../app/payload/src/08f-vial-refresh.js#L134)；响应来源为 [app/daemon.mjs:355–363](../app/daemon.mjs#L355)。
- 原因：daemon 可以返回 `ok:true, disposition:failed`，前端却在 `serverOk` 分支提前返回，绕过失败反馈与 15 秒冷却。
- 复现：VM 执行实际刷新模块，返回上述结果，再推进受控时钟 5001ms 发起第二次手动刷新。
- 实际：`vialRefCool === null`，15 秒内接受了两次请求；没有失败提示，也没有约定冷却。
- 契约：[DECISIONS:32–34](DECISIONS.md#L32)、[吸收计划:128、136](absorption-plan-github-zcode-landscape.md#L128) 区分协议成功与采集成功，并保留失败轻提示和冷却。

## 3. Spec：需求轴 9 项

需求来源为[纵深吸收计划](absorption-plan-github-zcode-landscape.md)与[已拍板决策](DECISIONS.md)。以下保留需求轴的独立计数，不与规范轴相加。

| 编号 | 需求缺口 | 对应证据 |
| --- | --- | --- |
| R1 | 跨窗口结果隔离与幂等作用域错误 | S1 |
| R2 | 主动重试端到端取消及迟到回写失效 | S2 + S3；需求轴按一个取消链问题计数 |
| R3 | GLM 自动重试范围扩大 | S4 |
| R4 | 跨账号配额与重置卡失效不完整 | S5 |
| R5 | 通道耗尽后的新任务无法主动恢复 | 下文 R5 |
| R6 | 展开即译没有取得可用全文，也未披露缺头 | 下文 R6 |
| R7 | 503 的服务端等待未被遵守 | 下文 R7 |
| R8 | 全失败刷新缺少失败反馈与冷却 | S7 |
| R9 | 新增 hudWidth 暴露旧配置桥接回执滞留 | 下文 R9 |

### R5 · P2 · 通道耗尽后的新任务无法主动恢复

- 位置：[app/omni.mjs:901–904](../app/omni.mjs#L901)、[app/omni.mjs:1009–1010](../app/omni.mjs#L1009)。
- 原因：`mtAdmit()` 拒绝执行时提前返回，尚未登记当前任务；随后的主动重试因查不到该任务而被拒绝。
- 复现：在独立网关耗尽 A 的共享预算后，以新 owner/session/task 首次提交，再携带返回的 cycleId 主动重试。
- 实际：首次提交返回 `exhausted`，任务未登记；重试返回 HTTP 409 / `No live task to retry`。
- 契约：[吸收计划:191、226](absorption-plan-github-zcode-landscape.md#L191) 要求新任务继承停止状态，但允许通过主动恢复操作处理当前有效任务。

### R6 · P2 · 展开已有全文时仍只消费采样尾缓冲

- 位置：[app/payload/src/12-thought.js:584–587](../app/payload/src/12-thought.js#L584)、[app/payload/src/12-thought.js:842–870](../app/payload/src/12-thought.js#L842)。
- 原因：展开容器只作为存在性信号，`thExpandTrigger()` 直接排空 `thBuf`，没有读取已展开原文；晚开启字幕造成的缺头也不会增加 `thHeadDropped` 或 `thGaps`。
- 复核：完整控制流审查，加上实际函数的 VM 复现；让 DOM 接缝可提供完整原文，同时缓冲区只有采样尾部。
- 实际：触发函数没有查询全文，入队内容仅为 `Only the sampled tail was captured.`，缺头与 gap 计数均为 0。
- 契约：[吸收计划:224](absorption-plan-github-zcode-landscape.md#L224) 要求优先读取当前展开容器的原文；无法完整取得时明确披露。
- 定性：属于本轮需求未兑现；不能把原先就存在的尾缓冲行为描述为本轮才引入。

### R7 · P2 · 503 的 Retry-After 被忽略

- 位置：[app/translate.mjs:577–585](../app/translate.mjs#L577)、[app/translate.mjs:925–932](../app/translate.mjs#L925)。
- 原因：仅 `rate-limit` 类别读取并保存等待；带 `Retry-After` 的 503 被分类为 `server` 后丢失服务端等待。
- 复现：实际 MT 准入与轮次函数，两个模拟候选均返回 503 / `Retry-After: 30`，通过模块时钟接缝推进。
- 实际：首轮仅要求等待 2000ms；2 秒后再次准入并调用候选，累计 4 次候选调用，早于服务要求的 30 秒。
- 契约：[吸收计划:173、179、198](absorption-plan-github-zcode-landscape.md#L173) 要求等待取本地退避与有效服务端要求中的较晚时刻。

### R9 · P2 · hudWidth 配置被未清理的乐观覆盖值锁住

- 位置：[app/payload/src/19-api.js:343–357](../app/payload/src/19-api.js#L343)、[app/payload/src/19b-settings-page.js:714–727](../app/payload/src/19b-settings-page.js#L714)、[app/payload/src/19c-settings-schema.js:367–403](../app/payload/src/19c-settings-schema.js#L367)。
- 原因：回执消费和 pending 超时清理只在 `spSyncCfg(card)` 中执行；设置卡未挂载时，`spSync()` 提前返回，pending 覆盖值继续优先于新快照。
- 活体线索：outbox 已空，但临时推入 240px 快照后 getter/CSS 仍为 280px，宽度状态未能制造；探针随后完成还原。
- 独立复现：VM 加载实际配置桥接函数；先从 280 改为 240，写入成功回执并清空 outbox，在设置卡不存在的情况下推进 60 秒，再推入 360 快照。
- 实际：`snapshot:360, effective:240, pending:1`；显式调用真实回执消费者后再推快照，effective 才变为 360。
- 契约：[DECISIONS:23–24](DECISIONS.md#L23) 的 hudWidth 配置桥接与末值胜出要求。
- 定性：回执依赖设置卡的底层缺陷早于本轮，本轮新增 hudWidth API/同步路径暴露了该缺陷；不将整个旧机制误记为新增回归。

## 4. 已运行与未覆盖范围

### Ran

| 检查 | 结果与边界 |
| --- | --- |
| 远端与固定范围核对 | 远端 main 与上述基线相同；本地领先 19 个提交 |
| `node app/tools/check.mjs` | **41/41 passed, 0 failed，265.06s**；包含本机 `omni-viewer`，不是只跑 fast |
| `node app/payload/build.mjs --check` | 45 个模块、18,748 行；载荷新鲜，SHA-256 前 16 位 `b65a8a0be97f4c37` |
| `node app/tools/retro-digest.mjs --since 0f8fd73979643fd66e97877418fbe0f0b8ecea44` | 19 个提交；涉及 app 改动的提交均有验证说明及显式 Not run；未发现缺失声明 |
| 固定 diff 双轴审查 | 源码、规范、需求与测试入口；生成物按构建一致性处理，不把代理候选结论直接当事实 |
| 补充隔离复现 | S1–S7、R5–R7、R9；使用独立回环网关、模拟上游、虚构凭据或实际函数的 VM 接缝，不请求真实翻译/配额服务 |
| 活体只读检查 | 磁盘、网关 build、页面 hash 一致；HUD 与主题节点存在，无重复挂载；23 个模块中 19 ready、3 waiting、1 not-applicable，0 failed/degraded |
| HUD 预览浏览器验证 | 两行泳道 B 案、原子 chips、宽度与蜂群示例交互；修复示例无所测溢出，原问题示例能复现溢出 |
| 研究 HTML 浏览器验证 | 22 张表、265 行、4 张图加载；检索与清空、主题切换和刷新持久化；深浅计算颜色与截图哈希确实不同 |
| 临时活体制造态探针 | 合成两条泳道确实落地，几何与视口内位图发生变化；随后宽度制造失败，未宣称宽度/浅色通过 |
| 现场还原检查 | HUD 恢复 `zp-hidden`、宽度 280、outbox 长度 0；租约、临时标记、合成 catalog 均不存在 |

`git diff --check` **未通过**，另有一项非阻断格式问题：[app/payload/src/04b-quota-cred.js:118](../app/payload/src/04b-quota-cred.js#L118) 为 `new blank line at EOF`。该项不计入上述行为缺陷数量。

### Not run

- Linux / Windows 原生运行时与原生 CI 环境；本机通过的结构/模拟测试不等同于跨平台实机验证。
- PowerShell 原生语法解析：本机无 PowerShell/pwsh；已有结构守卫通过。Linux `/proc/self/fd`、`/proc/self/environ` 原生分支未在 macOS 执行。
- 真实上游服务故障、恢复、限流与真实账号切换；相关缺陷通过隔离夹具复现，没有发送用户原文或真实凭据。
- 完整活体 `uitest-v*` 矩阵，包括因 S6 未直接执行的 `uitest-v22.mjs`。
- 生产设置诊断卡的界面验收：设置页未打开，未替用户导航或点击。
- 临时活体探针剩余的 240/280/360 宽度与反向主题检查：**`not evaluated — state never manufactured`**；不沿用旧态基线凑绿。
- 修复后的 Red/Break check：本次没有修复。已有缺陷复现不等于已新增并验收正式回归测试。
- 第三方研究材料中每项事实的重新外部核验；研究 HTML 只完成上述界面与本地材料检查。

## 5. 证据留存与复验门槛

- 本报告内的复现输入与结果是可长期阅读的摘要；一次性 VM/HTTP 探针未加入正式测试套件。
- 全量运行原始日志在验收机临时路径 `/tmp/zprism-accept-81fa-full.log`；它不是仓库内长期证据，可能被系统清理。本报告已记录其最终结果与耗时。
- 活体截图仅留在验收机临时目录，未复制到仓库、未上传或提交；可能包含用户界面数据，不作为公开附件。
- 现有全绿套件未拦住这些已复现行为，不能据 41/41 覆盖或关闭本报告发现。
- 再验收前，应为相关修复补充针对性回归并完成 Red check；重点覆盖 `submit` 与 `retry` 两条路径、不同 owner 的同操作 ID、轮间账号切换、设置卡未挂载时的回执，以及活体脚本异常退出恢复。
- 修复后按涉及模块重跑全量离线与安全可控的活体检查，逐项更新已运行/未覆盖面；本报告本身不授权修复、生产导航、提交或推送。

## 6. 修复收口 — 2026-12-08

11 项缺陷全部修复于工作区（未提交）；每项均有针对性回归，除 S6 外均完成 Red check（临时回退修补上断言精准变红，恢复后复绿）。EOF 格式项（04b 文件尾空行）已随工作区移除，`git diff --check` 通过。

| 项 | 修复落点 | 回归（套件 · 断言数） | Red check 证据 |
| :-- | :-- | :-- | :-- |
| S1 | `omni.mjs` 重试台账按窗口实例键控 | omni-gateway-test · 177/0 | 台账串台断言在旧代码上精准红（前次会话完成） |
| S2 | `12-thought.js` thRetryNow 写回补 `zpStale()/epoch/thMode` 门；thAbortInflight 连带 abort 重试轮 | thought-trigger-test §12j · 99/0 | aborts:0 + 'MTZH-late-retry' 污染新会话转录 |
| S3 | `omni.mjs` 取消链贯穿重试轮 | omni-gateway-test · 177/0 | 旧代码上取消后重试仍发请求（前次会话完成） |
| S4 | `12-thought.js` thPump 补 `thGaveUp` 门（GLM 封顶后不再出弹） | thought-trigger-test §12k · 99/0 | 旧代码第 5 轮出弹、svc 复位 ready |
| S5 | `data.mjs` obs 只携带布尔（`ownerChangedSinceLastRound` 等）；`foldQuotaRound` retain 规则；`quotaRoundKeepsResetCard` fail-closed 谓词；`daemon.mjs:1552` 接线 | data-plane-test §14 · 231/0 | 毒轮折叠保留旧账号池（fiveHour/weekly）等 8 断言红 |
| S6 | `uitest-v22.mjs` finally 租约内回队 as-found 宽度 | 活体套件本身（见 Not run） | **Not run**：需真机跑故障路径，预修复行为会把 240px 真写进用户 `config.json`；沿用本报告 §4 隔离探针先例，不主动污染生产配置 |
| S7 | `08f-vial-refresh.js` settle 路由 `failed` 入失败分支（琥珀 ↻ + 15s 冷却，手动与后台拉取同权） | third-party-provider-test §7d · 50/0 | 旧代码全失败停留中性（默认 tooltip、无 tint），+8s 第二击真发出 |
| R5 | `omni.mjs` 耗尽后新任务准入路径 | omni-gateway-test · 177/0 | 旧代码 409（前次会话完成） |
| R6 | expand 轴拆分 `12a-thought-expand.js`（1200 行棘轮）并改从容器全文采纳 | thought-trigger-test §12l · 99/0 | 旧代码 buffered 555/999、dropped 0/9150 |
| R7 | `translate.mjs` httpError 对所有类读 Retry-After + parkCandidateFromError `asked>0` 分支 | thought-gateway-test §4-R7 · 186/0 | 旧代码零 park，2s 拍挤进（waitMs:4000、calls 2→4）；429 族全绿保证归因精准 |
| R9 | `19-api.js` setSnapshot 无卡也 settle；`19c` 回执游标从卡实例改模块级 `spCfgAckAt` | settings-center-test §9g · 93/0 | 关卡旧代码覆盖值锁 320（真值 280），重开卡仍 320 |

注：§9g 必须真实卸载设置卡——页面侧 1s `spMountAttempt` tick 会同步桥并替测试 settle（首版红检因此假绿，改为 General 化卸载后归因精准）。

Ran（2026-12-08 全量）：`node app/tools/check.mjs` 41/41（269s，含上述全部新增回归）；各改动套件单跑复绿（omni-gateway 177/0、thought-trigger 99/0、data-plane 231/0、third-party-provider 50/0、thought-gateway 186/0、settings-center 93/0）；`git diff --check` 干净。
Not run：活体 `uitest-v*` 全矩阵（含 S6 的 uitest-v22 及其 Red check，理由如上）；跨平台 CI（ci-linux / ci-windows）；真实上游故障/限流/换号；浅色模式眼验；`retro-digest.mjs`（未提交，按纪律仅提交前跑）。
