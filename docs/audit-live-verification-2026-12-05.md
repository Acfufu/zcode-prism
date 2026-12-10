# 实机验证记录 — 九项审查候选（2026-12-05）

> 锚点基线 `b4c6cf5`（2026-12-05 22:31 +0800，宿主 ZCode 0.20.0 / 载荷 `PRISM_VERSION 0.20.0` 时代快照）：
> 本文所有 `file:line` 按该代际判定，事后主干漂移**不回改数字**；`probe-anchors.mjs --claims` 对本文按「基线树 ∪ 当前工作树」取最优打分（两树都失准才记 gated）。

> 背景：会话 `7f18b1b7`（深度审查仓库）与 `78a60ac8`（诊断捞回）均因推理网关返回
> `406 Session blocked` 中断，九项候选中仅前五项的结论随 `78a60ac8` 的 transcript 捞回。
> 本文件是这九项在**本机真实环境**上的验证记录，作为后续修复计划的唯一依据。
> 未列入本文件的推断一律视为未确认。

## 验证环境

| 项 | 值 |
| :--- | :--- |
| 宿主 | ZCode 0.20.0，主进程 pid 46372（父进程 = daemon pid 1385） |
| CDP | `127.0.0.1:63648`（`~/Library/Application Support/ZCode/session/DevToolsActivePort`） |
| 注入载荷 | `PRISM_VERSION 0.20.0`，与仓库 `app/payload/boot.js` 同版本 |
| 系统 | macOS 27.2.0 arm64，Node 26.12.1（测试执行器） |

安全边界：全程未 relaunch 宿主、未派发合成 `Escape`、未读取任何真实凭据文件；
隔离网关测试自起 `127.0.0.1` 随机端口；活体改动测完全部复位并核验
（档位=最高、面板已卸载、输入框空、无残留草稿记录、探针已摘除且 `setTimeout`/`querySelector` 恢复原生）。

## 结论总表

| # | 候选 | 判定 | 依据 |
| :--- | :--- | :--- | :--- |
| 1 | 实例归属误判可致误杀其他实例 | **实机确认（含放大路径）** | 见下 |
| 2 | 敏感文件过滤遗漏 | **实机确认** | 真机沙盒 iframe 读取 |
| 3 | 关闭字幕后仍发送排队文本 | **实机确认** | 真机 + loopback 桩 |
| 4 | 校验与打开之间竞态 | **成立但需修正定性** → 已闭环 `85c5983` | 微任务级窗口；见 §4 处置 |
| 5 | 特殊文件名损坏检视台 | **实机确认** | 真机检视台两轮一致 |
| 6 | 完成记录更新后统计缓存持续过期 | **未复现，建议移出清单** | 观察期无自然写入 |
| 7 | 子代理上下文占用率忽略模型容量 | **函数路径确认，链路未验** | 真库只读抽查 |
| 8 | 热升级后旧回调改推理档位 | **静态违反确认，动态未复现** | 6 次尝试 0 残留 |
| 9 | 热升级丢失未落盘草稿 | **实机确认（含对照组）** | 真机代际切换 |

---

## #1 实例归属判定（P1，确认）

`app/daemon.mjs:532` 的归属判定为整行子串匹配：

```
txt.split('\n').some((l) => l.includes(userDataDir))
```

用机械提取的源码谓词跑合成场景，5 个场景误判 2 个：

| 场景 | 期望 | 现谓词 | 边界化原型 |
| :--- | :--- | :--- | :--- |
| 真实托管实例（`…/ZCode/…`） | true | true | true |
| 兄弟档案 `…/ZCode-dev/…` | false | **true（误判）** | false |
| 兄弟档案 `…/ZCodePrismTest/…` | false | **true（误判）** | false |
| 仅别处提及 `~/Backup/ZCode/old` | false | false | false |
| 反向：测试 daemon 看到真实实例 | false | false | false |

两点放大：

1. `detectApp()` 命中即 `return { pid }`，而 `ps -eo pid` 按 pid 升序 → 兄弟实例 pid 更小时会先被返回。
2. 带 CDP 重启前的「belt and braces」复检（`app/daemon.mjs:650`）调用的是**同一个** `detectApp()`，
   因此误判可以原样穿过复检直达 `process.kill(app.pid, 'SIGTERM')`。

真实只读对照：活体 pid 46372 的 `lsof` 有 80 行命中 `userDataDir`，正向判定本身有效。

修复入口：按 `NAME` 列（lsof 第 9 列起，含空格路径需 `cols.slice(8).join(' ')`）比较，
且必须满足 `name === userDataDir || name.startsWith(userDataDir + '/')`。
补测：同前缀多实例场景（本记录的合成夹具可直接固化为离线套件）。

## #2 敏感文件过滤遗漏（P1，确认）

`app/omni.mjs:94` 的 `SENSITIVE_NAMES` 为精确基名集合，不含环境文件变体。
活体 ZCode 的 HTML 预览沙盒内对同目录合成夹具发起读取（两轮一致）：

| 目标 | 状态码 |
| :--- | :--- |
| `ordinary.txt` | 200（基线） |
| `.env` | 403（已拦） |
| `.env.local` | **200** |
| `.env.production` | **200** |
| `.zcode/v2/config.json` 形状 | **200** |

前提修正：这不是未鉴权任意读取，攻击前提是已具备预览挂载或网关访问能力。
修复入口：环境文件变体（`/^\.env(\..+)?$/`）与宿主凭据路径显式条目，
覆盖 `/sandbox`、`/meta`、`/stream` 三条入口。

## #3 关闭字幕后仍发送排队文本（P1，确认）

`app/payload/src/12-thought.js` 的发送队列不检查开关状态。活体渲染层 + 纯 loopback 响应桩：

- 对照组（从头 `mode: off`）：请求数 0。
- 实验组：`requestsBeforeOff=1 → requestsAfterDrain=2`，两轮 repeat 均复现。
- 段尾补发：`requestsAfterOff=1`。
- 关闭后 `subtitleVisible=false` 但 `active=true, buffered=503` → 只隐藏不拦截。
- 收尾核验：`externalRequests=0`，偏好/网关/租约全部还原。

修复入口：关闭时清队列并取消重试；发送、回包、尾部补发三处统一检查开关与代际。

## #4 校验与打开之间的竞态（P2，定性修正）

`vetFile()` 只做 `realpath` + `stat` 并返回 `{real, st}`；真正的读取在
`_pipe` → `fs.createReadStream(real)`（`app/omni.mjs:943`）与
`readHeadSlice` → `fs.promises.open(real, 'r')`（`app/omni.mjs:340`）里**按路径重开**，
既无 `O_NOFOLLOW`，也无 fd 身份复核。

隔离网关（自起 `127.0.0.1` 随机端口，全合成夹具）实测：

- 基线：`.pem` / `.env` / `.ssh/id_rsa` 直接查询 3/3 返回 403，守卫本身有效。
- 自然竞态：并发 200 请求 + 换链循环 → **0 次逃逸**。原因不是安全，而是窗口太小：
  `vetFile → _pipe` 全程在微任务内完成，同事件循环里的换链动作根本插不进去。
- 故障注入（在 `stat` 返回后立即换链，等价于并发写进程抢占）：`/stream` 与 `/meta`
  **6/6 逃逸**，响应体头部为受害者内容（注意响应仍按旧 `st.size` 截断，长标记会被切掉，
  检测串必须落在头部，否则假阴性）。
- 修复原型（`O_NOFOLLOW` + `fstat` 身份复核，复用 `app/custom-css.mjs` 既有姿势）：
  同样注入下 3/3 被挡（`ELOOP`），未换链的正常文件仍可读取。

定性修正：**真实风险前提是存在能并发写 jail 目录的进程**（另一进程/同步工具/恶意本地程序），
而非同页面的逻辑竞态。保持 P2 防御纵深，但计划里应按此前提描述。

> **处置（2026-12-11 复核：本项已闭环）**：`85c5983`（2026-12-06）把「按路径重开」改为
> `O_NOFOLLOW` + `fstat` 身份复核——现行入口 `openVettedReadFile`（`app/omni.mjs:363`，
> 由 `readHeadSlice` 与 `/stream` 共用），`_pipe` 只接收已核验的 fd（`app/omni.mjs:1425`）。
> 上表的 `:943` 与 `:340` 属修复前代际，按本文锚点基线原样保留、不回改。

## #5 特殊文件名损坏检视台（P2，确认）

`app/omni-workbench.mjs:1372` 顺序颠倒——先嵌用户数据再替换模板常量：

```
const js = embedConstants(WORKBENCH_JS.replace('%%INIT%%', () => embedJson(init)));
```

活体检视台两轮一致：

| 文件名 | 结果 |
| :--- | :--- |
| `ordinary.txt` | 正常（`pathPreserved: true`，无异常） |
| `FRAME_STEP.txt` | 渲染正常但 `pathPreserved: false`（名称被常量替换改写） |
| `FONT_SPECIMEN.txt` | `syntaxErrorsObserved: 1`，`stageEmpty: true`，空白预览 |
| `VIDEO_CONTAINER_HINTS.txt` | `syntaxErrorsObserved: 1`，`stageEmpty: true`，空白预览 |

修复入口：先替换模板常量，再嵌入数据（反转 `1372` 两行嵌套顺序即可）。

## #6 统计缓存标识（建议移出清单）

`app/data.mjs:921` 的缓存标识仅依赖 `MAX(rowid):COUNT(*):MAX(completed_at)`，
逻辑上对「同 `completed_at` 原地更新」不敏感，但真机 63 秒 / 22 次观察 / 95,129 行
无自然增删改，**未复现**。按「实机确认后才纳入修复计划」的要求移出。
若将来要修，需要的是可靠变更代次 + 强制重算兜底，而不是继续调这三个字段。

## #7 子代理上下文占用率（函数路径确认，链路未验）

只读抽查真实 `db.sqlite`（`readOnly` + `query_only`）：2 个父会话、17 个子代理，
`fetchSpeed` 容量恒返回 **1,048,576**，而配置解析（`app/data.mjs:1064-1107`）应取
256,000×1 与 1,000,000×16 → 占用率分母用错。

未验部分：子代理查询未携带供应商标识（`app/data.mjs:2092-2102`，`2137`）→
daemon 覆盖设置 → 实际 UI 呈现。前提规模存在（36,818 条子代理记录，
1,183 份最新填充样本中 758 份命中非默认配置容量），但这不等于 758 处实际错误。

## #8 推理档位轮询的代际泄漏（降级：静态违反确认，动态未复现）

静态面（决定性）：`app/payload/src/07-effort.js:80-107` 的两个递归轮询
（`pollPanel` 16×150ms、`pollVerify` 10×120ms）既未登记 `zpAddInterval`/`zpAddDisposer`，
也不检查 `zpStale()`。全载荷横向对照后，**这是唯一「用了 `setTimeout` 却零 `zpStale`」的模块**：

| 模块 | `setTimeout` | `zpStale` | 登记回收 |
| :--- | :--- | :--- | :--- |
| 07-effort.js | 2 | **0** | 1（仅 HUD ticker） |
| 10-workbench.js | 7 | 15 | 4 |
| 11-omni.js | 4 | 13 | 4 |
| 12-thought.js | 3 | 4 | 2 |
| 15-drafts.js | 1 | 4 | 1 |

动态面：真机在面板关闭态（`panelInDom: false`、`sliderInDom: false`）下触发
`effort.set()`，于 0 / 20 / 60 / 80 / 140 / 150 ms 六个偏移做 UNMOUNT + 重注，
统计旧代轮询回调执行次数 → **0 次残留**。原因：宿主面板在这台机器上是同步挂载的，
写入基本在一到两个 tick 内收敛，窗口没有真正打开过（`set-convergence` 实测 218ms / 8 次采样）。

判定：按 `app/payload/AGENTS.md` §3 这是明确的契约违反，应当修（补齐登记 + `zpStale` 守卫），
并加一条静态棘轮：任何含 `setTimeout(`/`setInterval(` 的载荷模块必须至少出现一次 `zpStale(`。
但**不应**按「已观察到的档位被旧代改写」来排优先级。

## #9 热升级丢失未落盘草稿（P2，确认，含对照组）

`app/payload/src/15-drafts.js:200-204` 的 disposer 直接 `clearTimeout(draftTimer)`，
未像 `pagehide` / `beforeunload`（`194-199`）那样先 `draftFlushNow()`；
而新代接管的 `draftCheckRestore()` 对非空输入只标记 `draftHandledSids` 后 `return false`
（`143-150`），不补写存储。

活体 ZCode 真机结果：

| 用例 | 结果 |
| :--- | :--- |
| 输入后等待 >300ms 防抖 | 落盘 ✓（`{"draft":{…}}`） |
| 输入后 60ms 内代际切换 | **`{}` — 待写草稿被丢弃** |
| 切换后新代调用 `draft.restore()` | 返回 `false`，`list()` 仍为 `{}` → 确认不补存 |
| 同上，输入框 DOM 文本 | 仍存在（34 字符）→ 丢失条件是「此后发生重载」而非立即可见 |
| `pagehide` 对照 | 落盘 ✓ → 证明只有代际切换这条路径漏了 |

修复入口：disposer 内在 `clearTimeout` 之前先 `draftFlushNow()`（复用既有函数）；
补测：「输入 → 立即热升级 → 重载」三段式活体用例。

---

## 复现资产

| 脚本 | 覆盖 | 性质 |
| :--- | :--- | :--- |
| `/tmp/zprism-ownership-20261205.mjs` | #1 | 只读 + 合成信号，机械提取源码谓词 |
| `/tmp/zprism-toctou-20261205.mjs` | #4 | 隔离网关，全合成夹具 |
| `/tmp/zprism-live-viewer-audit-20261205.mjs` | #2 #5 | 活体，含实例归属前置校验与还原核验 |
| `/tmp/zprism-live-thought-audit-20261205.mjs` | #3 | 活体 + loopback 桩 |
| `/tmp/zprism-live-gen-audit-20261205.mjs` | #9（含 #8 首轮） | 活体，UNMOUNT + 重注代际切换 |
| `/tmp/zprism-live-stale8b-20261205.mjs` | #8 决定性 | 活体，面板关闭态逼窗口 |

建议把前两个固化为离线套件（登记进 `app/tools/check.mjs` 的 `SUITES`），
后四个整合为一个 `uitest-*` 活体回归；`/tmp` 不是长期存放位置。
