# 路线图 (Roadmap)

> **状态（2026-12-19）**：已入仓并挂 README 导航；未发布到文档站。
>
> 本页是**对外方向摘要，不是交付承诺**：除「进行中」外，其余条目可能长期停留在观望状态或直接取消。
> 工程真源仍是 [HANDOFF.md](HANDOFF.md) 的「下一步」与「开放技术债」；本页在每次发版时从那里同步，不反过来充当施工台账。
> 基线：`v0.26.0`（2026-12-21）。

## 已发布 (Shipped)

- **安装、自检与升级（v0.23.0，三平台同深度）**：精选 Release 产物 + `SHA256SUMS`、托管安装与原子替换、只读零外联 `doctor`（0/1/2）、`update --check`（唯一显式外联）、[AGENT-INSTALL.md](AGENT-INSTALL.md) 代理安装合同。
- **在线文档站（v0.23.1）**：Astro Starlight 站点部署到 GitHub Pages，简体中文 12 篇页面，与 `app/` 运行时和发布产物完全隔离（`website/` 是全仓唯一允许持有 `package.json` 的目录）。
- **运行时**：macOS（launchd，主目标）、Linux Beta（systemd user unit / XDG autostart）、Windows Beta（Task Scheduler 登录任务）。
- **光学主题与遥测**：主题/字体/光效、配额 HUD（双池 + 重置卡 + 峰谷倍率）、WebGL2 光学试管；子代理遥测 C 案与配额手动刷新（v0.18.0）。
- **思考字幕**：双语流式翻译、断流恢复、展开后全文翻译（v0.19.0）。
- **Omni 检视台**：媒体 / 表格 / 字体 / HTML 沙盒 / 源码检视与本地回环网关。
- **设置中心**：P0–P3（Schema 驱动、动效/光效/语言轴、通道诊断/底光/字体/触发时机；v0.17–v0.19），原生设置页 PRISM 卡契约。
- **Start Plan（体验套餐）支持（v0.26.0）**：`planKind: start-plan` 档位轴、HUD/试管浮层余额面（分桶视图）、宿主设置页读数器（条宽互校 + Intl 月名词典）与读数持久化 `__zprism-start-plan`。
- **Omni 检视台与 MCP iframe 深化（v0.25.0）**：表格深排（排序 / 过滤 / 分页 / 加载更多）、图片检视 pan-zoom 与背景切换；MCP iframe 主题同步改事件推送（删 800 ms 轮询，网关协议 0.11.0）；边界视觉压测夹具（`poc/showcase-stage/stress.mjs`，离线 4 态 80 断言）；「生成中」补子代理蜂群腿与 TPS 仪表盘网格防撑破。

## 进行中 (In progress)

| 条目 | 状态 | 说明 |
| :--- | :--- | :--- |
| PR #4：速度统计按 `model_id` 分桶 | 外部 PR 已审，待集成授权 | 审查后的主干整改已落地（`7b78a9e`）；合入需维护者单独授权 |
| 上游对齐与观察窗 | 持续 | 跟踪 ZCode 更新对 CDP 端口、渲染层选择器与宿主测试属性的影响，保持优雅降级 |
| 质量与兼容性维护 | 持续 | 三平台 CI 门禁与离线/活体回归；开放技术债（浅色眼验、`until` 无 `diag` 通道的 7 个套件等）见 [HANDOFF.md](HANDOFF.md) |

## 观望 / 按需 (Watching / On demand)

> 按需排期、不承诺版本；体积与运行时预算见 [docs/deepening-cost-audit.md](docs/deepening-cost-audit.md)。

- **更新提醒（B：每日检查 + 通知）**：设计稿已完成，默认值待维护者拍板（拍板前不预告默认外联姿态；关闭开关 `updateCheck:"off"`）。只提醒、不代劳升级。
- **Omni 检视台深化**：mermaid 矢量镜（三条路线与体积数值见 [docs/deepening-cost-audit.md](docs/deepening-cost-audit.md) §6.1，待维护者拍板）。
- **思考字幕深化**：段落终双语存档回看、OS 系统代理检测、工具摘要与会话标题翻译。
- **光学试管深化**：悬停切片图例；浅色作用域真实眼验（技术债 #4）。
- **MCP iframe 深化**：历史 Gen UI 卡片验收截图。
- **设置中心 P2 可选轴**：统计面板三态、推理档位条开关、强调色倾向、忽略系统减弱动态。
- **`zai` 账号家族活体实证**：等首个 entitled 外部账号；失败由 401/403 指纹 fail-closed 兜底。
- **社区插件生态**：评估中、未立项（见 [docs/design-plugin-ecosystem.md](docs/design-plugin-ecosystem.md)）。
- **半自动更新（M2，`update --apply`）**：仅下载 + 校验 + 调安装器，保留人类 `resume` 闸；尚未设计。
- **ZCode 原生扩展壳 Spike（Phase 4）**：已拍板延后；仅当官方封堵 `--remote-debugging-port=0` 时重启（见 [docs/absorption-plan-zcode-statusbar.md](docs/absorption-plan-zcode-statusbar.md)）。

## 非目标 (Non-goals)

- 不修改宿主 `ZCode.app` / `app.asar`，数据面只读 `~/.zcode/**`。
- 不引入 npm / Python 运行时依赖；不复制 `reference/` 下 GPL 代码。
- 不做无人值守的自动下载、自替换、自重启；更新至多半自动，激活必须人类确认。
