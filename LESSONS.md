# LESSONS.md — 动态工程错题本

> **AI 每次动手改代码前必读**（总行数由 `app/tools/static-ratchet-test.mjs` 硬锁 **≤ 150 行**）。
> - 与 `docs/HOST_FACTS.md` 的边界：`HOST_FACTS.md` 只记外部宿主客观事实（Electron / CDP / SQLite / DOM）；本文件只记**本仓开发与验证中暴露的工程失误模式与正例（`Done right`）**。
> - 与 `docs/DECISIONS.md` 的边界：已拍板的产品/UI/架构取舍记在 `docs/DECISIONS.md`（人类主权区，未经明确指令严禁删改）。
> - **三级升格漏斗**：
>   1. **L1 记入本文件**：平时返工/漏测随手追加，或阶段/发版前运行 `node app/tools/retro-digest.mjs` 复盘更新；同类问题在不同日期复发时递增 `Seen N× (YYYY-MM-DD, ...)`。
>   2. **L2 升格硬规范**：同一活跃条目跨 **3 个不同日期**出现（`Seen 3×`），升格进 `AGENTS.md` 或对应子目录 `AGENTS.md`。
>   3. **L3 升格机械门禁**：凡能写成正则/AST/VM/单测守卫的，优先升格进 `app/tools/static-ratchet-test.mjs` 或 `check.mjs` 套件；**升格落地后即从本文件移出**，保持常驻短小。

## Active Lessons

1. **墙钟窗口状态不得仅靠写事件水位缓存**
   - `8f3c489` 的 `fetchSessionCatalog` 按 DB 写入水位缓存 `generating` 旗标，静默库下超 90s 窗口仍卡死 138s；`6f97686` 返工改为仅缓存重结构、读时轻算时间窗口。
   - 规则：凡含「距今 ≤N 秒」衰减语义的状态，缓存键须剥离墙钟态，读时做微秒级重算。
   - Done right: `6f97686` 保留目录结构水位缓存，读时仅补 presence + 单次窄索引复核。
   - Seen 1× (2026-12-06).

2. **窄栏 Grid 与动态高度浮层必做长文本防爆与切换后重锚**
   - 长模型名撑破试管右栏 grid 裁字（`fe58d4d`）、vial 切 breakdown 锚点漂移出 dock 上方（`e17a161`）、浮层设置卡被试管弹窗遮挡（`273136c`）、TPS 面板列表与详情卡高度失配（`35110b5`）。
   - 规则：新增或改写浮层/多栏卡片必带 `min-width:0` + 省略号防爆与内容切换后的锚点/高度复算，并顺手横扫同族弹层。
   - Done right: `8f3c489` 初版对泳道标题即落了 `16-char + min-width:0` 溢出自查。
   - Seen 2× (2026-12-05, 2026-12-06).

3. **关闭功能开关或切离宿主分页，不得只隐藏 DOM——须同步停队列、清定时、卸非托管挂载**
   - 切离设置页「外观」分页时 React 复用外层 wrapper 致 PRISM 卡片残留（`8f971d9`）；2026-12-05 实机审计确认关思考字幕开关后发送队列与段尾补发仍继续外发。
   - 规则：任何开关关闭、路由切离或热升级交接，必须同时验证「视觉不可见 + 队列/请求/rAF 归零」。
   - Seen 2× (2026-12-04, 2026-12-05).

4. **Headless Chrome 离线套件禁赌固定延迟，须等真实事件或挂载条件**
   - `ambient=0` rAF 竞态（`5901220`）、`sandbox-test` 未等 `Target.targetCreated` OOPIF 就绪（`d6f023b`）、CI 冷启动与 `DOMContentLoaded` 等待不足（`f8b47a4`）。
   - 规则：新建或修改 Headless Chrome 套件一律按事件/状态轮询收口（离开 `about:blank` → 夹具就绪 → `window.__zprism` 挂载 → OOPIF/rAF 稳定）。
   - Seen 1× (2026-12-04).

5. **安全过滤、路径归属与竞态测试须用对抗夹具做 Red check，防同构假阴性**
   - 2026-12-05 实机审计暴露 `lsof` 子串匹配误判兄弟目录 `ZCode-dev`、`SENSITIVE_NAMES` 漏 `.env.local/.env.production`、TOCTOU 响应按旧 `st.size` 截断致尾部检测串假阴性。
   - 规则：写安全/路径/竞态守卫测试必含兄弟前缀、变体后缀、头部探针等对抗用例，且先在未修代码上确认精准打穿（Red check）。
   - Seen 1× (2026-12-05).

6. **macOS 系统归属与启发式文本识别须走原生语义或显式白名单**
   - 直接 spawn ZCode 致 macOS TCC 麦克风权限归属错乱改走 LaunchServices（`8e17891`）；Omni 路径识别漏扩展名白名单致普通斜杠文本误高亮（`a6f0b51`）。
   - 规则：涉及系统权限/进程拉起优先走原生语义通道；启发式正则扫描一律加显式白名单收敛。
   - Seen 2× (2026-12-04, 2026-12-05).
