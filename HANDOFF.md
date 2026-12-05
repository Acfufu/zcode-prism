# HANDOFF — zcode-prism

> **活态交接卡**（最后更新：2026-12-04 · 基准版本：`v0.20.0`）。
> - AI 开发红线、架构地图与常用命令：**[AGENTS.md](AGENTS.md)**（另见 [app/payload/AGENTS.md](app/payload/AGENTS.md)、[app/tools/AGENTS.md](app/tools/AGENTS.md)）
> - 26 条 ZCode 宿主实测事实、事故复盘与法务边界：**[docs/HOST_FACTS.md](docs/HOST_FACTS.md)**
> - `v0.2–v0.16` 逐版历史验收日志与已清账技术债：**[docs/archive/HANDOFF_LOG.md](docs/archive/HANDOFF_LOG.md)**

## 当前生产与代码状态

- **已发布基线 `v0.20.0`**（2026-12-04）：在 `v0.19.0` 设置中心 P3 四项基础上并入 **缓存命中率页签与断崖归因（`08h-cache-tab.js`）**、**`/compact` 自动压缩边界与历史面板（`08i-compact.js` + `fetchCompactions()`）**、**离线展示渲染舞台（`poc/showcase-stage/`）** 与 **转公开全面脱敏/法务安全加固**（[NOTICE](NOTICE)、[SECURITY.md](SECURITY.md) 外联与 `wsRoot` 口径对齐、纯合成测试夹具、7 键配置桥文案统一）；详见 [CHANGELOG.md](CHANGELOG.md) `[0.20.0]`。
- **核心运行指标**：稳态综合 CPU ~0.55% 个核（见 [docs/resource-usage-audit.md](docs/resource-usage-audit.md)）；离线套件 29 套（26 套全平台 + 2 套 macOS CI + 1 套本地 macOS `omni-viewer-test.mjs`，其中 3 套 `--fast` 亚秒门禁；连同编排器清单/语法前置校验共 32 项）；色值棘轮基线 `boot.js: 23 / sandbox.js: 0 / omni-workbench.mjs: 133`。

## 快速上手与常用校验

```bash
./app/prismctl status              # 查看 daemon 状态、payload 版本与配置
./app/prismctl resume              # 激活 / kickstart daemon 触发热升级（ZCode 零重启）
./app/prismctl pause               # 暂停（daemon 留守但不触碰 app）
./app/uninstall.sh                 # 完全还原（默认保留用户 custom.css；--purge 全清）

node app/payload/build.mjs         # 修改 app/payload/src/ 后重建 boot.js
node app/tools/check.mjs --fast    # 亚秒级门禁：语法 + 构建新鲜度 + 静态棘轮 + 版本一致性
node app/tools/check.mjs           # 本机全量离线回归（自动执行当前 OS 全部离线套件）
```

## 下一步（按需排期，当前无阻断项）

1. **Omni 检视台深化**（按需）：上游的表格深排（过滤/排序/分页）、mermaid 矢量镜、图片 pan-zoom/背景切换；逐帧步进当前按 30fps 假设，若未来有帧率元数据通道可对齐。
2. **思考字幕深化**（按需）：~~展开思考块的全文翻译~~ 已随 `v0.19.0` 落地（触发时机双档「展开按需」）；剩余段终双语存档回看（按需档原文缓存即其地基）、OS 系统代理检测（gtx 不可达地区）、工具摘要/会话标题翻译。
3. **光学试管深化**（按需）：悬停切片图例；浅色作用域真实视觉眼验（见技术债 #4）。
4. **MCP iframe 深化**（按需）：将「新建沙盒打开」与「HUD 切主题」合入更紧的事件通知，及历史 Gen UI 卡片验收截图。
5. **战略备忘预案（Phase 4：ZCode 4.0 原生扩展壳 Spike）**：已拍板延后（[docs/absorption-plan-zcode-statusbar.md](docs/absorption-plan-zcode-statusbar.md) §Phase 4），仅当官方释放封堵 `--remote-debugging-port=0` 信号或需要零 CDP 只读入口时再立项。
6. **上游对齐与观察窗**：持续关注 ZCode 更新是否改动 `DevToolsActivePort` / renderer 路径 / `v4-composer` / `diffs-container` / `composer-model-panel`；优雅降级 3 连败挂起路径上线后至今零触发。
7. **`zai` 账号家族活体实证**（`v0.13.0` 遗留，待外部账号）：`REGION_FAMILIES` 的 `zai` 腿（`https://z.ai`）目前由桩断言覆盖，拿到首个 entitled `zai` 账号后用 `ZPRISM_REGION=zai` 单腿实测，失败由 401/403 指纹冻结 fail-closed 兜底。
8. **子代理遥测展示（C 案悬浮明细卡）**：已随 `e6ce5ac` 落地（`08d-subagent-card` 悬浮明细卡 + 配额耗尽预测 + HUD 今日子代理小字，`subagent-telemetry-test` 覆盖），后续按需扩字段。
9. **配额手动刷新 + 按需同步**：已随 `b7139d7` 落地（弹卡 ↻ force 绕 TTL/退避 + 打开时 access 60s 拉取 + `POST /quota-refresh` + `quotaRefresh` 配置键），落地表与取舍见 [docs/design-quota-manual-refresh.md](docs/design-quota-manual-refresh.md) §6。
10. **设置中心 P2 后续（按需）**：可选轴——统计面板三态（显示/珠子/隐藏）、推理档位条开关、强调色倾向、忽略系统减弱动态；P3 已于 2026-12-04 复议拍板并随 `v0.19.0` 落地（通道诊断/触发时机/字体两轴/底光 C），结论见 [docs/absorption-plan-obsidian-prism-settings.md](docs/absorption-plan-obsidian-prism-settings.md) §9 第二表。
11. **边界视觉压测夹具（按需）**：将高频视觉边界样本（长模型名截断、浅色作用域 DAY 配色、200+ 并发子代理 swarm、冷启动异常卡等）固化进 `poc/showcase-stage/`，便于后续每次改 UI 后离线一次性扫齐边界态。

## 开放技术债

> 已清账项（#1 遗产套件现代化、#2 v06 stub 网关污染、#6 persist-script 蒸发与 document-start 死锁）完整归档在 [docs/archive/HANDOFF_LOG.md](docs/archive/HANDOFF_LOG.md)。

- **#3 `v05` clipboard 偶发抖动族**：「menu 复制路径 → clipboard captured」若再次偶发抖动，改为轮询重试。
- **#4 光学试管浅色作用域眼验**：浅色作用域 DAY 配色逻辑已有断言覆盖，但尚未在真实浅色宿主环境下眼验。
- **#5 合成 `WEBGL_lose_context` 恢复不可离线验证**：Chromium 152 上合成丢弃后 `restoreContext()` 恒无效；真实 GPU 丢失恢复 handler 已保留，仅可活体观察。
- **#7 检视台不可解媒体容器仅离线覆盖**：生产打开 `mkv`/`avi` 等不可解容器时走下载提示，目前仅离线断言过错误态文案。
- **#8 长会话作为活体套件默认假设**：新写活体 `uitest-*` 必须按长会话（timeline 虚拟化 + navigator dot 懒渲染）设计，包含滚顶预处理或环境自适应断言。

## 专题文档索引

| 文档 | 内容 |
| :--- | :--- |
| [AGENTS.md](AGENTS.md) | Agent 唯一规则真源、红线与命令 |
| [LESSONS.md](LESSONS.md) | 动态工程错题本（≤150 行，`Seen 3×` 三级升格） |
| [docs/DECISIONS.md](docs/DECISIONS.md) | 已拍板产品/UI/架构决策账本（人类主权，不可擅自反转） |
| [docs/HOST_FACTS.md](docs/HOST_FACTS.md) | 26 条宿主实测事实、3 次事故复盘、净室边界与安全模型 |
| [docs/CUSTOM_CSS_GUIDE.md](docs/CUSTOM_CSS_GUIDE.md) | 用户 `custom.css` 稳定选择器、语义变量与配方 |
| [docs/resource-usage-audit.md](docs/resource-usage-audit.md) | 资源占用审计与 `v0.13.1` 五项优化前后实测对照 |
| [docs/cpu-starvation-lag-audit.md](docs/cpu-starvation-lag-audit.md) | 宿主机 CPU 饥饿下 ZCode 卡顿审计：`launchd` `PRI=20` 钳制遗传 + 2×2 因子实验 + V8 Profiler 热路径归因 |
| [docs/design-context-vial-session-following.md](docs/design-context-vial-session-following.md) | 上下文试管会话跟随设计方案 |
| [docs/design-subagent-telemetry.md](docs/design-subagent-telemetry.md) | 子代理遥测展示设计：C 案悬浮明细卡 + 配额耗尽预测 + 今日子代理小字（已拍板，已于 `e6ce5ac` 落地） |
| [docs/design-quota-manual-refresh.md](docs/design-quota-manual-refresh.md) | 配额手动刷新 + 按需同步设计：弹卡 ↻ + access 60s + force 穿透 + 配置键（已实现，§6 为落地表） |
| [docs/absorption-plan-agy-powertools.md](docs/absorption-plan-agy-powertools.md) | `agy-powertools` 净室吸收计划（Phase A–C + Q6 拆仓） |
| [docs/absorption-plan-zcode-statusbar.md](docs/absorption-plan-zcode-statusbar.md) | `zcode-token-usage-statusbar` 净室吸收计划（Phase 1–3 + Phase 4 预案） |
| [CHANGELOG.md](CHANGELOG.md) | 完整版本更新日志 |

## 环境快照

- macOS Apple Silicon arm64 · `ZCode.app 4.1.2`（Electron 44.7.0 / Chromium 152）· Node `v24.19.0` · launchd gui 域
- launchd label：`dev.acfufu.zcode-prism` · plist：`~/Library/LaunchAgents/` · 日志：`~/Library/Logs/zcode-prism.log` · 状态：`~/Library/Application Support/zcode-prism/state.json`
- 端口 `9222` 常被本机 Chrome 占用，所有测试严格 `port=0` 随机分配
