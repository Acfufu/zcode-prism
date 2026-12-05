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

## HUD 与 TPS 泳道 / 仪表盘

- **隐藏语义拆分**：HUD 顶部切换钮收起为珠子（pebble）；仅设置中心总开关才彻底隐藏 HUD（`bcc3119`）。
- **泳道头空闲常驻 + chips 兼任池 tab**：HUD 泳道头在空闲态依然常驻，作为 TPS 仪表盘固定入口；TPS 仪表盘的筛选 chips 直接兼任泳道池 tab（`24h` / `generating` / `active-10min`）（`8f3c489`）。
- **常驻件与召唤件层级分离**：`html[data-zp-layer="normal"]` 时常驻件（HUD/珠子/试管/大纲入口）降档为 `42/41/40`，召唤类面板/菜单/弹窗保持顶格（[app/payload/AGENTS.md](../app/payload/AGENTS.md)）。

## 光学试管、`/compact` 与子代理遥测

- **子代理遥测采用 C 案**：悬浮明细卡 + 配额耗尽预测 + HUD 今日子代理小字（[design-subagent-telemetry.md](./design-subagent-telemetry.md) / `26f5532`）。
- **`/compact` 叠挂共存 + C 案提交流程**：确认卡与压缩面板在试管卡内叠挂共存、不做互斥切换，走 C 案 confirm-to-submit（card + panel CTA + fiber channel）（`d2b5d1c` / `b4c6cf5`）。
- **配额手动刷新采用收窄 A 案**：↻ 转圈 → ✓ 闪 1s → 恢复，失败轻提示无弹窗，进度条复用既有 500ms transition 且**零新增裸色值**（不碰 `boot.js` 色值基线）（[design-quota-manual-refresh.md](./design-quota-manual-refresh.md) / `3fd995d`）。

## 设置中心、底光与按需体检

- **设置中心寄生卡 + C 混合排版 + 预设匹配规则**：以「外观页尾部寄生卡」挂载并采用 C 混合控件排版；预设仅在所含全部键均精确相等时高亮，且预设不碰主题配色与语言（[absorption-plan-obsidian-prism-settings.md](./absorption-plan-obsidian-prism-settings.md)）。
- **输入框常驻底光采用 C 案同源分层预算**：静态基线 ×0.42、流光 ×0.66，共用一份 alpha 预算随光效强度整体乘，0 档全灭（`50eda15`）。
- **渲染性能 UI 体检（按需排期）采用 A 案**：挂在设置中心折叠子卡内，采用「点按武装 → 切回对话采 10 秒 → 回看结果」，不增常驻浮件、不碰对话输入区（[absorption-plan-zcode-lagfix.md](./absorption-plan-zcode-lagfix.md)）。
