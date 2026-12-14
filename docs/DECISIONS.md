# docs/DECISIONS.md — 已拍板产品与架构决策账本

> **Don't reverse deliberate decisions（人类主权区）**：
> 本文件只记录维护者已明确拍板的**不可擅自反转**的产品、UI、交互与架构取舍。
> - **AI 约束**：修改对应模块的 UI / 交互 / 架构前，必先核对对应章节；**未经用户明确指令，严禁在重构或“优化”中反转下列任何决定，也不得擅自删改本文件条目**。
> - 若用户给出新的拍板决定（含 `(user-picked ...)`），在对应模块追加 1–2 行结论与依据出处即可，不展开长篇设计论证（详细推演留在 `docs/design-*.md` 或 `docs/absorption-plan-*.md`）。

## 架构与产品边界

- **内置主题封顶**：不往 `boot.js` 持续堆叠新内置主题预设；个性化皮肤统一走 `custom.css` + GitHub Discussions 分享（[CONTRIBUTING.md](../CONTRIBUTING.md)）。
- **翻译引擎不静默降级到付费通道**：免费 `mt`（GTX）通道失败时**绝不**静默回退到消耗套餐额度的 `glm` 引擎；严禁硬编码第三方 API Key（[absorption-plan-agy-powertools.md](./absorption-plan-agy-powertools.md)）。
- **严守空闲 `0 rAF / 0 GPU` 稳态预算**：性能体检严格按需突发，不引入常驻 60fps 采样循环、常驻 JSONL 落盘守护，不吸收 `loadAllOlder` 拦截或默认 `subscribe` 宿主猴补丁（[absorption-plan-zcode-lagfix.md](./absorption-plan-zcode-lagfix.md)）。
- **ZCode 4.0 原生扩展壳（Phase 4）延后备忘**：不并行双轨维护扩展壳，仅在官方释放封堵 `--remote-debugging-port=0` 信号或出现零 CDP 只读刚需时再立项（[absorption-plan-zcode-statusbar.md](./absorption-plan-zcode-statusbar.md)）。
- **纵深吸收范围（2026-12-07 已拍板，首批四条已落地）**：首批只做配额可信度（Q1–Q3）、免费字幕恢复（T1–T4）、兼容性诊断（C1–C2）和披露口径（D1，本次收口）；内容级会话导出不进入本轮，诊断摘要与网关资源授权收窄独立设计，不并行扩展壳。范围外的 V1 集成与反证仍属待做（[确认方案](./research/github-zcode-landscape-2026-12-06.html#accepted-plan)）。

## HUD 与 TPS 泳道 / 仪表盘

- **隐藏语义拆分**：HUD 顶部切换钮收起为珠子（pebble）；仅设置中心总开关才彻底隐藏 HUD（`bcc3119`）。
- **泳道头空闲常驻 + chips 兼任池 tab**：HUD 泳道头在空闲态依然常驻，作为 TPS 仪表盘固定入口；TPS 仪表盘的筛选 chips 直接兼任泳道池 tab（`24h` / `generating` / `active-10min`）（`8f3c489`）。
- **常驻件与召唤件层级分离**：`html[data-zp-layer="normal"]` 时常驻件（HUD/珠子/试管/大纲入口）降档为 `42/41/40`，召唤类面板/菜单/弹窗保持顶格（[app/payload/AGENTS.md](../app/payload/AGENTS.md)）。
- **可信度信息预算（2026-12-07 已拍板，Q1–Q3 已落地）**：本轮不增 HUD 常驻项，来源/时效/故障解释优先进入现有详情或提示；动态治理先限配额，TPS/TTFT 仅澄清已完成请求口径，不改公式、不把历史事实按时间判为失效（[确认方案](./research/github-zcode-landscape-2026-12-06.html#quota-contract)）。
  - **展示形状（2026-12-07 维护者选定）**：常驻层只用极轻标记（沿用既有 token 的小点，不加文字后缀、不新增裸色值）；`freshness` / `validity` 的完整解释与「本次未更新」进试管详情既有区块，窄栏按 min-width:0 防爆。
- **HUD 定宽面板（2026-12-07 已拍板）**：面板宽度改为 config bridge 键 `hudWidth`（默认 280、clamp 240–360、步长 10，非数值回落 280），`box-sizing:border-box` + `max-width:calc(100vw - 28px)`，珠子态 `width:auto`。起因是面板随今日模型名变长而变宽（`position:fixed` 无显式宽度 = shrink-to-fit 内容宽度）；不做「内容决定宽度」的自适应（面板形状会随数据抖动，无法眼验）。设置卡用 `steps` 步进控件而非滑动条：视图门控（`html[data-zp-view="cover"]`）在设置页打开时隐藏 HUD，滑块的实时预览优势天然作废，且 payload 内自写 `input[type=range]` 将是首例。
- **步进不加防抖（2026-12-07 已拍板）**：12 次点击 = 12 条 outbox 条目（环 32，不合并），由 `consumeConfigBridge` 的 `Object.assign` 按序折叠 + 每 tick 一次 `atomicWriteFile` 保证「末值胜出」；不引入定时器与「待提交」状态（LESSONS #16 不做无人要求的二次防御）。
- **泳道两行布局 B 案（2026-12-07 已拍板）**：第一行 状态点 + 会话名 + 蜂群胶囊，第二行（缩进 11px）迷你曲线 + 末段 t/s + 段数/累计 tok。信息全部保留，不砍 spark 也不砍段数；溢出根因不是会话，而是 `.zp-body` 隐式 `auto` grid 轨道的基线尺寸取泳道 min-content（385–389px）且**永不压缩** → 修复基座为 `grid-template-columns:minmax(0,1fr)` + 自上而下 `min-width:0` 链。会话名截断交 CSS ellipsis，JS 侧 `LANE_TITLE_MAX` 降为 DOM 体积保护（40）。
- **模型行原子折行（2026-12-07 已拍板）**：`.zp-mrow` 每个模型一个 `nowrap` span、分隔靠 `column-gap`；与纯折行等高（像素级相同），但名字内部绝不拆断。放弃「只留 2 个」（面板高度不变却少一条信息）与「单行省略」（只省 15px 且遮住 2/3 模型）。
- **TTFT tooltip 说样本口径（2026-12-09 维护者选定，PR #4 整改 P4）**：`metricTtftTip` 改为「最近一个有效测速样本的首字延迟」/ "time to first token of the latest valid speed sample"，与 `lastTtftMs = samples[last]` 的真实取数口径一致；只改文案，公式与数值不变（`a924c52`）。待定项：HUD tooltip `speedTurnsTip` 仍写「轮次」而实际挂 `sp.sampleCount`，属同类文案缺陷，未自行改动。
- **「生成中」加判定窗口说明（2026-12-09 维护者选定，PR #4 整改 P5）**：选 `提示` 而非改算法——四处入口（仪表盘 生成中 chip、主详情徽标、池行小点、HUD 泳道点）统一挂 `dashChipGenTip` 说明窗口含工具阶段与完成后的判定窗口；「无 presence 的新鲜完成仍判非生成中」保持为已接受边界，不写进「修复」。
- **「生成中」口径 A：主腿或蜂群腿任一在跑（2026-12-14 维护者选定 A）**：12-09 那条「只加提示、不改算法」在蜂群腿上是错的——`subagentActive` 在 catalog 泳道里被写死 `false`，主会话暂停而子代理在跑时四处入口全灭（活体复现：主末轮 689s 前、子会话末行 4.6s 前、47 条子请求，HUD 读「暂无生成中的会话」）。现四处入口（含 6 处渲染点）统一走 `laneGenLit(lane) = lane.generating || lane.subagentActive`；蜂群锚点 `subagentLastAt` 随 lane 缓存、每次读复核（LESSONS #1）。**取代 12-09 的只有「统一挂同一句话」这半**：`dashChipGenTip` 文案改覆盖两腿并继续挂在池级 chip 上，逐会话面（泳道点 / 池行点 / 详情徽标）新增 `genSubTip` 说主停蜂跑——同一条会话在三个位置必须同一句，`session-catalog-test.mjs` 的 tooltip 扫段已改成按 sessionId 取键断言（旧的 first-match 全等断言靠夹具顺序侥幸绿，已废）。**刻意不并入的两条**：① 胶囊数字仍是「在途子请求数」，不用新鲜度冒充在途，所以会出现「点亮但读 0/N」；② 主腿吃用户旋钮 `genFreshSeconds`（30/90/180），蜂群腿仍是 30s/5min 常量——子代理单次工具执行超过 30s 且无更新完成时仍会隐身，这条窗口对齐属维护者轴，未自行改（[design-subagent-telemetry.md](./design-subagent-telemetry.md) §3.1 已记）。 **不动的第三条 ③**：HUD 泳道位仍是 `LANES_SHOW = 2`——蜂群腿让「生成中」的候选变多，第三条点亮会话会挤掉 `updated` 最旧那条（被挤掉的可能是主腿：主腿靠一条在途请求点亮时父会话 `updated` 可以很旧），但掉队那条在仪表盘仍被计数、仍点亮（四条新断言钉住当前形状：HUD 恒 2 行、取 pushed 倒序的前两、池内列 3 条且掉队者点亮、chip 读 3）。哪条该出局属维护者轴，未自行改。
- **TPS 详情卡窄窗形状（2026-12-09 维护者选定 B）**：≤440px 时 `.zp-tpd-chips` / `.zp-tpd-stat4` 从四列降到 `repeat(2,minmax(0,1fr))`，宽窗（>440）恒四列不变形；C「auto-fit 自适应列宽」作为后续备选保留（宽窗 1710 会退化回 3 列——`auto-fit` 只按容器宽度推轨道，4 项排成 3+1 孤儿行），有需求再切；D「恒四列 + 单元格收缩截断」已实测否决（360px 仍溢出 12.4px）。实施落在 `08m-tps-dash.js` 的 `@media (max-width:440px)`，门禁是 `session-catalog-test.mjs` 阶段 7 的 24 态矩阵；操作性预览与逐态位图在临时取证区 `/private/tmp/zprism-pr4-e2e/preview/index.html`（1710/441/440/360 × 常规/对抗长内容；macOS 重启即清，该指针只记取证当时的位置，几何数字已抄在上文与门禁断言里）。
- **打开态浮层随偏好重绘（2026-12-09 维护者选定「一层收口 + 一层记录」，PR #4 收尾追加项）**：TPS 详情卡开着改语言必须立刻换语——`08m-tps-dash.js` 加 `tpsDashRefreshIfOpen()`，`06-hud.js` 的 `setUiLang()` 末尾按既有 `if (typeof … === 'function')` idiom 调用；回归断言规定「先开层、只调偏好、中间不推数据」（带 `setData` 的矩阵走的是推送重绘路径，测不到这个缺口），摘掉钩子即精准红。**同族两处只记录不修**：`08j-compact-submit.js` 无 `RefreshIfOpen` 入口；`ctxData` 为空时 `*RefreshIfOpen` 家族被 `if (ctxData)` 整段跳过——要动分支结构，另事另批。规则升格落 `app/payload/AGENTS.md` §3 第 4 条（LESSONS #3 触慢性线）。

## 光学试管、`/compact` 与子代理遥测

- **子代理遥测采用 C 案**：悬浮明细卡 + 配额耗尽预测 + HUD 今日子代理小字（[design-subagent-telemetry.md](./design-subagent-telemetry.md) / `26f5532`）。
- **`/compact` 叠挂共存 + C 案提交流程**：确认卡与压缩面板在试管卡内叠挂共存、不做互斥切换，走 C 案 confirm-to-submit（card + panel CTA + fiber channel）（`d2b5d1c` / `b4c6cf5`）。
- **配额手动刷新采用收窄 A 案**：↻ 转圈 → ✓ 闪 1s → 恢复，失败轻提示无弹窗，进度条复用既有 500ms transition 且**零新增裸色值**（不碰 `boot.js` 色值基线）（[design-quota-manual-refresh.md](./design-quota-manual-refresh.md) / `3fd995d`）。
- **配额旧值与成功语义（2026-12-07 已拍板，Q1–Q3 已落地）**：失败保留同账号/来源/窗口上次成功值并标注，超过两个正常采集周期标陈旧，跨账号或重置点失效；失败/陈旧停止预测判断，缓存重推不续鲜，刷新受理与采集成功分开反馈且不改变既定轻提示风格（[确认方案](./research/github-zcode-landscape-2026-12-06.html#quota-contract)）。
  - **刷新状态机（Q3 落地形状）**：`↻` 的反馈只看 daemon 的 `disposition`——`completed` 才闪 `✓ 额度已刷新`，`cached` 用「已是最新」另措，`partial` 与网络失败共用 15s 退避并显示琥珀 `↻`，`inflight` / `paused` / `off` / 无 `disposition` 一律保持中性；试管弹层与浮动后台额度卡读同一份状态，后台轮次观察到的部分成功同样立即着色，避免按钮看着空闲却静默拒绝点击。

## 设置中心、底光与按需体检

- **设置中心寄生卡 + C 混合排版 + 预设匹配规则**：以「外观页尾部寄生卡」挂载并采用 C 混合控件排版；预设仅在所含全部键均精确相等时高亮，且预设不碰主题配色与语言（[absorption-plan-obsidian-prism-settings.md](./absorption-plan-obsidian-prism-settings.md)）。
- **输入框常驻底光采用 C 案同源分层预算**：静态基线 ×0.42、流光 ×0.66，共用一份 alpha 预算随光效强度整体乘，0 档全灭（`50eda15`）。
- **渲染性能 UI 体检（按需排期）采用 A 案**：挂在设置中心折叠子卡内，采用「点按武装 → 切回对话采 10 秒 → 回看结果」，不增常驻浮件、不碰对话输入区（[absorption-plan-zcode-lagfix.md](./absorption-plan-zcode-lagfix.md)）。
- **兼容性局部降级（2026-12-07 已拍板，C1/C2 已落地）**：局部挂载失败只停受影响模块，关键安全/实例/会话归属不可信则停相关链路；区分不适用、等待、失败，详情放“配置与关于”折叠诊断区，功能受阻轻提示一次，沿用既有检查时机、不增常驻巡检（落地：`a093c89` 模块态读取时判定 + 每模块 disposer + 连续 2 次抛错才 park；`56d19d5` 折叠诊断子卡复用既有 `/health` 单次探测与既有 `.zp-sc-diag*` 类，零新顶层 ID / 零新色值；均未新增常驻巡检）（[确认方案](./research/github-zcode-landscape-2026-12-06.html#compat-contract)）。
- **模块能力体检卡两处文案口径（2026-12-07 已拍板，B + C 已落地）**：**原因列空态取 B 案**——没有已记录原因的行留空，不再逐行重复「未记录原因」（23 行里 20 行是同一句话，反而把有信息的行埋掉）。残留口径缺口已知并接受：光看空列无法区分「未记录」与「无需记录」，承担这一点信息损失换来的是异常行一眼可见（`mdOrder` 已把 failed/degraded 排在最前，且只有这两种态的行才会印句子）。**卡底重复提示取 C 案**——只在存在 `failed`/`degraded` 时出现：正常态顶部 status 与底部同一句话出现两次，且类名 `errtxt` 会让人误以为底部是错误详情；滚到底仍有解释的价值只在异常态才成立。实现上底部节点常驻 DOM 用 `hidden` 控制（不是删节点），并由 `mdSync` 每 tick 维护文案与 `hidden`——否则折叠保持时新出现的异常无法显形，恢复后的旧告警也会滞留。共用 `.zp-sc-diag-errtxt` 类的兄弟节点（19b `data-diag="lastError"`、19f `data-pdiag="leg"`）语义各自唯一，**不随之隐藏**，已由各自套件断言可见。

## 思考字幕恢复（2026-12-07 已拍板，T1–T4 已落地）

- **共享有界恢复**：免费 MT 的连续通道故障跨窗口/会话共享递增重试预算，新切片与切会话不得重置或绕过等待；次数和总耗时双上限，成功清零、耗尽后主动重试，单段输入问题不连带停用通道，不扩展付费 GLM 的自动重试范围（[参数与验收](./research/github-zcode-landscape-2026-12-06.html#translation-contract)）。
- **取消与积压语义**：关闭字幕、切会话或热升级取消旧任务及后续出站；实时字幕恢复后优先当前内容并提示未译片段，展开即译保留任务完整性，不静默丢段，原文不删除（[确认方案](./research/github-zcode-landscape-2026-12-06.html#translation-contract)）。
- **失败与主动重试入口**：首次失败轻提示、过程中更新状态、耗尽提示可主动重试；字幕故障提示与现有设置诊断卡共用恢复操作，不增常驻按钮、不发测试文本、不复活失效任务，本地健康探测不代表上游恢复（[确认方案](./research/github-zcode-landscape-2026-12-06.html#translation-contract)）。
  - **入口形状（2026-12-07 维护者选定）**：耗尽态的字幕提示文本本身即可点 / 可聚焦入口，与设置诊断卡按钮调用同一个重试动作（同一 `cycleId`、双击幂等）；卡内按钮复用既有 `zp-sc-pillbtn` 样式，不新增常驻控件、不碰 `boot.js` 色值基线。
  - 落地口径：`thRetryTask()` 是唯一动作（在途合并、非耗尽态直接拒绝且不写句子），字幕 `.zp-th-retry` 与卡内 `[data-diag="retry"]` 共用 `thRetryView()` 一份文案；本地 `/health` 与上游通道分两行。门禁在 `thought-diagnostics-test.mjs` §5（含真实 Enter、双语/双主题/360px）。

## 工程治理（验证与升格）

- **`Seen` 双轴计数口径（2026-12-07 已拍板，C 案已落地；A/B/D 明确否决）**：`Seen N× / Dd (日期列表)` 中 **N = 累计命中次数、D = 不同日期数**，两轴不再压进同一个数字；L2 拆成**慢性线**（`D ≥ 3` 强制升格）与**急性线**（`N ≥ 3` 且 `D < 3` 只出提醒，是否升格由维护者判）。否决 A（只按不同日期计数）——会把「一天内被多条独立证据坐实的深度收口」永久挡在漏斗外；否决 B（只按命中次数）——重新把两件事混成一个信号，且与文档措辞冲突；否决 D（只改数据不改口径）——矛盾源（`count` 与自身日期列表打架无人校验）仍在。机械侧由 `static-ratchet-test.mjs` §7 的「每个活跃条目必须有可解析双轴行」（旧格式行静默消失 → titles≠entries 即红）与 D 自洽校验锁死；**未经明确指令不得反转，也不得把两轴重新合并成单轴**。
- **LESSONS #22 的升格口径（2026-12-07 已拍板，C + A 已落地，B 明确否决；2026-12-08 维护者拍板全量收口）**：`Seen 3×` 分半处理——**事实半**（CDP 模拟媒体查询能真翻浅色、159ms 传递性、`data-zprism-theme` 属性假阴性、只翻类不重渲染＝杂交态、`features:[]` 还原）进 [docs/HOST_FACTS.md](HOST_FACTS.md) 事实 34；**纪律半**（制造态三件套：来源真 / 落地真 / 未落地即声明）进 [AGENTS.md](../AGENTS.md) 验收纪律常驻条款。2026-12-08 进一步拍板把剩余三条现场经验（`captureBeyondViewport` 旧位图 / 忠实性 no-op 门禁 / 无头几何自报口径）合并升格进 [app/tools/AGENTS.md](../app/tools/AGENTS.md) §2.7，并将 `#22` 完整移出 `LESSONS.md`（清掉常驻急性提示）。**未经明确指令不得反转以下两条否决**：①否决 `static-ratchet-test.mjs` 的「凡调用 `setEmulatedMedia` / `setDeviceMetricsOverride` 必须同文件读 `getComputedStyle`」lint 门禁——ratchet 自陈零浏览器依赖，只能查源码形状，治不了「检查了错的东西」；且现网 8 个命中文件里 `motion-axis-test.mjs` 的模拟是 `prefers-reduced-motion` 的 CI 确定性钉而非视觉态，门禁只会授权后人塞一条 vacuous `getComputedStyle` 交差，把假绿换个合法位置长出来。②否决把事实细节留在 LESSONS——该文件有 150 行硬预算，事实需要的是可检索而非强制力。
- **治理「防遗忘/降摩擦」升级边界（2026-12-08 已拍板）**：保持已有人工拍板边界与非阻塞哲学（不增设本地拦截 `commit-msg` / `prepare-commit-msg` hook，继续靠 `AGENTS.md` + `pr-triage.yml` + `retro-digest` 护 `Not run`；`CLAUDE.md` 维持 `@AGENTS.md` + `@LESSONS.md` 不增绑 `DECISIONS.md`，省 Claude 会话首屏 ~14KB）。同时升级三处防漏：① `AGENTS.md` 强化改码前必先 `read_file` `LESSONS`/`DECISIONS` 硬动作与按域触发速查；② `static-ratchet-test.mjs` §7 新增 `LESSONS.md ≥ 135/150` 行非阻塞预警 `HINT`（提醒余量与运行 `retro-digest`）；③ `LESSONS #20` 的「载荷 `localStorage` 键集合 ↔ `SECURITY.md` 披露清单 + 偏好/IPC 白名单」升格为 `static-ratchet-test.mjs` L3 机械门禁。
