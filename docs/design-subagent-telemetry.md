# 子代理遥测展示设计:C 案「悬浮明细卡」+ 配额耗尽预测 + 今日子代理小字

- **日期**:2026-12-03
- **状态**:Decided——用户已拍板 C;数据面已实现(未提交,`HEAD e1ed21e` + 数据面改动的干净副本全量 22/22、`data-plane` 144/144),渲染层**未实现**,按本文 §5 落地
- **触发**:本地此前只有子代理总 token 与运行圆点,单个子代理的速度、轮数、水位不可见,配额也只有水位没有耗尽预测
- **本仓基线**:`v0.16.0` + `e1ed21e`
- **代际声明(2026-12-16 补)**:两个基线(`v0.16.0` 与 `e1ed21e`)均已不可解析;本稿不含本仓源文件的行号锚点,故 `probe-anchors --claims` 对本稿记 `BASE_GONE` **0** 条。稿内 §3.1 引 `app/data.mjs` 只写符号名不写行号,不受代际影响。
- **决策依据**:`poc/subagent-telemetry-preview/` 三案可交互对比(`index.html` 为对比页,`option-c.html` 为 C 的视觉与交互参照;样本数字由生产数据面对真库现跑生成,id 与标题虚构)

---

## 1. 背景与范围

2026-12-03 复核上游 obsidian-prism(`reference/` 只读,净室纪律同 absorption-plan):配额水位、线性耗尽预测、子代理 token / 缓存拆分都有;子代理速度与上下文聚合是上游设计上明确排除的。本地缺的三块这次一起补:

1. 逐子代理速度、轮数、上下文水位(数据面)
2. 配额线性耗尽预测(数据面)
3. 今日用量主 / 子拆分(数据面)

数据面三块已落在 `app/data.mjs`,契约见 §3;展示层方案由本文定,尚未接进 `app/payload/src/`。

## 2. 决策

### 2.1 三案与实测取舍

弹卡高度在原型上实测(1440×900,趋势页签现状 422px 为基线):

| 方案 | 做法 | 弹卡高度 | 代价 |
| :--- | :--- | :--- | :--- |
| A | 趋势页签加两行摘要,HUD tooltip 同步 | 466(+44,长类型名省略号,恒定) | 只有汇总,看不到单个代理 |
| B | 独立「子代理」页签:摘要 + 类型 + 前 16 列表 | 趋势页 448(+26);子代理页 458(+36);截断提示 485;加高档 578(+156) | 持平只露 3.7 行,加高 7 行再多 120px |
| **C** | 趋势页签两行摘要,行上悬浮可排序明细卡 | 466(+44,同 A) | 卡片上翻时盖住弹卡上半部 |

### 2.2 选定:C 悬浮明细卡

- 趋势页签新增子代理块:**无子代理的会话整块不渲染**。
  - 第一行:运行圆点 + 「子代理 N · X tok」;截断时只写数量(「子代理 201」),「前 16」只进 tooltip。
  - 第二行小字:均速 · 峰值 · 水位最高 · 类型分布;恒定一行,放不下省略号,全文留在 `title`。
- 第一行是明细卡的触发器,卡片内容见 §4.2。
- 已知并接受的代价:弹卡贴着输入台,下方放不下时卡片上翻。实测 7 行卡片 404×308,盖住弹卡(y 361–827)的 433–741 段;关掉卡片即恢复。
- 三案共通、一并落地:配额页签每个池一行耗尽预测(§4.3),HUD「今日」下加子代理小字(§4.4)。

## 3. 数据契约(数据面已提供)

### 3.1 `speed`(会话快照,`fetchSpeed()`)

| 字段 | 含义与口径 |
| :--- | :--- |
| `subagentCount` / `subagentTokens` | 直接子会话里 `query_source='subagent'` 的请求:子代理个数、总 token |
| `ownTokens` | 主会话自身 token,与 `subagentTokens` 互补 |
| `subagentAvgTps` | 子代理均速,**按输出 token 加权**(`totalOut / totalGenMs`),不是按总 token 加权 |
| `subPeakTps` / `subCtxMaxPct` | 蜂群极值,只统计 `subagents` 里已列出的代理;真库三样本(7 / 14 / 201 个)与全量极值一致 |
| `subagentTypes` | 类型分布,最多 5 类,按 token 降序:`{ agent, count, tokens }` |
| `subagentsTruncated` | 子代理多于 16 个时为 `true` |
| `subagents` | 按 token 降序的前 16 个,逐个明细,字段见下表 |
| `subagentActive` | 既有字段,摘要行圆点:30 秒内有子代理活动,或有未完成请求且 5 分钟内有活动。**2026-12-14 起**同一算法也用于 catalog 泳道(`app/data.mjs` 的 `computeSubagentActive(sw.lastAt, sw.running, now)`),并作为「生成中」的第二条腿喂给 HUD 泳道与 TPS 仪表盘四个面(口径见 [DECISIONS.md](./DECISIONS.md) 「生成中」口径 A);蜂群腿仍走 30s/5min 常量,不随 `genFreshSeconds` 调(主腿才吃这个旋钮,已记残余) |

`subagents[]` 每项:

| 字段 | 含义 |
| :--- | :--- |
| `sessionId` / `agent` | 子会话 id、类型(`model_usage.agent`,`zcode-` 前缀已剥) |
| `title` | 派发给它的任务提示词,宿主截到 60 字符,数据面上限 120 |
| `turns` / `tokens` / `inputTokens` / `outputTokens` | 完成轮数;token 只计完成轮(input + output) |
| `avgTps` / `lastTps` / `peakTps` | 均速、上轮速度、稳健峰值(对该子会话最近 200 条完成行采样),无样本为 `null` |
| `lastTtftMs` / `lastAt` / `running` | 上轮首字、最近一条完成请求的时间、是否有未完成请求(status 不是 completed / error / cancelled) |
| `ctx` | `{ tokens, capacity, usedPct, compacted }` 或 `null`:取该子会话最近一条完成请求的 input + output,口径同 `fetchContext`;最新一条是 compact 行时 `compacted=true`、`tokens=0`,水位要到下一轮才可知 |

真库重算耗时:7 个子代理 16.8→17.8 ms,14 个 17.0→19.0 ms,201 个 19.5→23.4 ms,无子代理 17.0→16.9 ms。

### 3.2 `usage`(今日,本地零点起、`status='completed'`)

`subagentRequests` / `subagentTokensIn` / `subagentTokensOut`:与总量同一次扫描的条件求和,不多扫一遍。

### 3.3 `quota.<fiveHour|weekly|mcp>.forecast`

每次推数现算(`withQuotaForecast`),不随 5 分钟配额轮询变陈旧:

```js
{ status: 'exhaust' | 'tight' | 'ok' | 'idle' | 'reset',
  willExhaust, exhaustInMs, projectedUsedPct, leftMs } // 或 null(池没有 limit / resetAt)
```

- 线性外推:按窗口内至今的平均速度烧到重置时刻。
- 5 小时池至少跑满 15 分钟、周池 2 小时、MCP 池 1 小时才计入速率,新窗口第一笔请求不会读成无限烧速。
- 按速度外推的耗尽只在已用 ≥5% 时才报(噪声不报警);已用 ≥limit 直接是 `exhaust`;预计重置时用到 ≥80% 为 `tight`。
- 已过重置时刻为 `reset`,展示层不渲染。

## 4. 交互规格(以 `option-c.html` + `assets/core.js` 为准)

### 4.1 触发与关闭

- 悬停第一行 160ms 打开;离开行取消计时;点击行切换开 / 关。
- 关闭:卡片外 `pointerdown`(capture;卡片内与触发行除外)、弹卡关闭、再次点击触发行。`resize` 时重新定位。
- **生产实现禁止派发合成 `Escape`**(活体铁律,见根 AGENTS.md);原型里的按键监听只是原型便利。

### 4.2 明细卡

- 定位:`position: fixed`,右缘对齐触发行右缘,行下方 10px;下方放不下翻到行上方 10px;视口四周各留 10px。
- 尺寸:宽 404px;窄视口 `min(404px, calc(100vw - 20px))`(390 宽实测 370px,右缘 380)。列表 `max-height: 236px` 内滚动,7 行卡高 308px,16 行 394px。
- 结构自上而下:
  1. 标题「子代理明细」+ 排序 chip(token / 速度 / 水位,默认 token 降序,`null` 值沉底)
  2. 汇总行:N 个 · token · 运行圆点 · 均速 · 峰值 · 水位最高
  3. 类型行:`agent × count`,最多 5 类
  4. 列头:类型 / 任务 / 轮数 / 速度 / token / 水位,后三列可点排序
  5. 行:类型短标签、任务标题(单行省略)、轮数、均速(最快者高亮)、token、水位(≥80% 告警色);运行中的行类型短标签转成功色描边,打开时滚到列表尾部
  6. 截断时底部一行「按 token 显示前 16 / 共 N」
- 行 `title`:全文标题 · 上轮 t/s · 稳健峰值 · 首字 · 最近活跃。
- 类型短标签:`general-purpose` → 「通用」,其余取 `:` 前一段。

### 4.3 配额页签耗尽预测行

每个池的水位行下加一行小字,文案:

| `status` | 文案 | 色 |
| :--- | :--- | :--- |
| `exhaust` | 约 N 后耗尽(`fmtDurZh`,如「约 47 分钟后耗尽」) | 告警 |
| `tight` / `ok` | 按当前节奏,重置时约用到 X% | `tight` 警示,`ok` 常规 |
| `idle` | 本窗口暂无用量 | 常规 |
| `reset` / `null` | 不渲染 | — |

### 4.4 HUD「今日」子代理小字

`subagentTokensIn + subagentTokensOut > 0` 时显示「子代理 X」,否则整行不出现。

## 5. 渲染层落点与约束(未实现)

| 内容 | 落点 | 备注 |
| :--- | :--- | :--- |
| 趋势页签子代理块 | `app/payload/src/08b-vial-pop.js`(`.zp-vc-trend`) | 该文件已 1088 行,单模块硬上限 1200 |
| 明细卡 | **新模块**(建议 `08d-subagent-card.js`),登记进 `app/payload/build.mjs` 的 `MODULES`,排在 `08c-vial-dock.js` 之后 | 避免把 `08b` 顶过上限 |
| 配额页签预测行 | `app/payload/src/08b-vial-pop.js` 配额区 | 少量增量,留意上限 |
| HUD 子代理小字 | `app/payload/src/06-hud.js` 今日行(`d.usage`) | — |
| 文案 | `uiT()` 键加在 `app/payload/src/04-i18n-format.js` | 2026-12-03 并行会话在改该文件,落地前先合 |

落地时必须守的约束(详见 [app/payload/AGENTS.md](../app/payload/AGENTS.md)):

- 新顶层节点(建议 `#zprism-subagent-card`)与 `[data-zprism-owned]` 元素,同步登记 `01-core-runtime.js` 的 `zpSweepStale()` 与 `app/daemon.mjs` 的 `UNMOUNT_SNIPPET`;不在 `UNMOUNT_SNIPPET` 与 `PORT_FILE` 之间插常量。
- 监听、定时器经 `01-core-runtime.js` 的 `zpAddListener` / `zpAddInterval` / `zpAddObserver` / `zpAddDisposer` 注册,回调查 `zpStale()`;`*Build()` 幂等。(payload AGENTS.md §3 把 `zpAddListener` 写成了 `zpAddEvent`,以源码为准。)
- 样式消费宿主 `--color-*` 语义变量,裸色值棘轮基线不涨;卡片属召唤件,级层保持顶格。
- 原型代码只作视觉与交互参照,不搬进 payload(原型用 `--pv-*` 自有 token,生产走 `uiT()` 与字符串拼 CSS)。
- 验证顺序:`node app/payload/build.mjs` → `node app/tools/check.mjs --fast` → `node app/tools/check.mjs` → `./app/prismctl resume`。

## 6. 验收清单(实现时逐项)

- 验收落在**真实 DOM 存在性断言**,不以 eval 无异常为准。
- 离线断言覆盖五个场景:7 个、14 个、截断(201 个取前 16)、运行中、无子代理(整块不渲染、不出卡片)。
- 三个排序键各自降序、`null` 沉底;截断提示文案与总数;行 `title` 全文。
- 卡片外 `pointerdown` 关闭;弹卡关闭连带关闭;`zpSweepStale()` 与 `UNMOUNT_SNIPPET` 卸载后无残留节点与监听。
- 窄视口卡片 `getBoundingClientRect().right <= innerWidth`;钳位的 `@media` 规则须写在基础规则之后,否则被级联覆盖。
- 趋势页签高度:无子代理时与现状持平(原型 422,空容器不渲染);有子代理 466(长类型名不换行)。
- 活体回归关闭卡片一律用 body 外点 `pointerdown`。

## 7. 未决项

1. 「通用」短标签是原型提议,未单独拍板。
2. `poc/subagent-telemetry-preview/` 是否入库:已入库并将 `sample-data.js` 全部改写为纯合成样例数值(无真实用量、标题、id 与路径)。
3. 数据面提交时机:`app/daemon.mjs` 里数据面的两处改动与并行会话的设置桥接改动同在一个文件,需等后者稳定后一起提或分开提。
