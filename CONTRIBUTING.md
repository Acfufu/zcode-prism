# 贡献指南 (Contributing)

> **English TL;DR**
> - **Community & Conduct**: Please follow our [Code of Conduct](./CODE_OF_CONDUCT.md). For Q&A, troubleshooting, or `custom.css` theme sharing, use [GitHub Discussions](https://github.com/Acfufu/zcode-prism/discussions) (see [.github/SUPPORT.md](./.github/SUPPORT.md)).
> - **Hard Invariants**: Zero npm/Python dependencies in `app/` and `poc/`; strict clean-room (never copy code from `reference/` or external repos); never touch `ZCode.app` / `app.asar`; read-only data plane; edit `app/payload/src/*` and rebuild via `node app/payload/build.mjs` (never hand-edit `app/payload/boot.js`).
> - **Scope**: macOS Apple Silicon is the primary target; Linux (deb/rpm/AppImage) and Windows (x64/arm64) are **Beta** runtimes maintained in-tree (see [docs/LINUX.md](./docs/LINUX.md) and [docs/WINDOWS.md](./docs/WINDOWS.md)). Platform PRs must stay zero-dependency, ship isolated offline tests, and not regress macOS/Linux/the other Beta platform. Custom skins belong in `custom.css` (shared in Discussions), not new built-in themes.
> - **AI-Assisted PRs**: Permitted with full transparency and human accountability — disclose the exact AI model and agent/tool in the PR template, follow [AGENTS.md](./AGENTS.md), review every line yourself, run `node app/tools/check.mjs`, and attach **redacted before/after screenshots** for any UI/visual changes.
> - **License**: Inbound = Outbound under **`GPL-3.0-only`** (no CLA / no mandatory DCO). Contributors retain copyright to their own contributions.

欢迎 Issue、Discussion 与 PR！参与本项目前请先阅读并遵守 [社区行为准则（Code of Conduct）](./CODE_OF_CONDUCT.md)。项目体量不大但工程红线很清晰，动笔前花两分钟核对以下规则能为双方省下大量时间。

## 问题反馈与分流

请按场景选择对应通道（详见 [.github/SUPPORT.md](./.github/SUPPORT.md)）：

- **使用问答 / 排障 / `custom.css` 皮肤分享 / 开放想法**：请发往 [GitHub Discussions](https://github.com/Acfufu/zcode-prism/discussions)，保持 Issue 列表聚焦。
- **缺陷报告**：使用 Bug Report 表单，附控制台状态与日志（macOS `./app/prismctl status` / `logs 100`；Linux `./app/prismctl-linux status` / `logs 100`；Windows `powershell -File app\prismctl-win.ps1 status` / `logs 100`）；UI 问题附截图。**务必打码你的会话内容、配额数字、凭据与敏感路径**。
- **官方更新导致失灵**：使用 Host Breakage 表单并注明 ZCode 版本号（关于页可查）。宿主更新动 `DevToolsActivePort` / renderer 路径 / `v4-composer` testid / `diffs-container` / `composer-model-panel` 结构任一处都会让对应模块失能——这类报告尤其有价值。
- **功能建议**：先看 [CHANGELOG.md](./CHANGELOG.md) 的 `[Unreleased]` 区与 [HANDOFF.md](./HANDOFF.md) 的「下一步」，避免重复。
- **安全漏洞**：请勿公开披露，直接走 [GitHub Security Advisories](https://github.com/Acfufu/zcode-prism/security/advisories/new)（详见 [SECURITY.md](./SECURITY.md)）。

## 接纳范围与非目标 (Scope & Non-Goals)

- **大改动先对齐设计**：除明确的小修补丁、文档修正或已有 Issue 认领的任务外，提交非平凡新功能或跨模块重构 PR 前，请**先开 Issue 或 Discussion 对齐方案**，避免投入大量时间却因方向不符无法合入。
- **跨平台适配**：项目主力目标为 **macOS（Apple Silicon）+ Node.js 24.x**；**Linux 与 Windows 均已作为 Beta 运行时在树内维护**（Linux：systemd user unit / XDG autostart，见 [docs/LINUX.md](./docs/LINUX.md)；Windows：Task Scheduler 登录任务，见 [docs/WINDOWS.md](./docs/WINDOWS.md)），两个 Beta 平台的修复与平台胶水层改进可直接提 PR。任何平台改动须同时满足：**零第三方依赖、零宿主磁盘篡改、自带隔离的离线测试、不拖累或破坏现有 macOS / Linux / Windows 路径**。
- **自定义皮肤与视觉主题**：仓库已内置 3 套光学主题并提供 `custom.css` TOCTOU 安全热重载（见 [docs/CUSTOM_CSS_GUIDE.md](./docs/CUSTOM_CSS_GUIDE.md)）。个性化皮肤请优先通过 `custom.css` 实现并在 [GitHub Discussions](https://github.com/Acfufu/zcode-prism/discussions) 分享，原则上不持续往 `boot.js` 堆叠新的内置主题预设。
- **明确拒收方向**：任何绕过或篡改 ZCode 鉴权、配额核销/写接口、解包修改 `app.asar`、引入 npm/Python 外部依赖、或复制外部项目代码的 PR 将被直接关闭。

## 用户安装路径 vs 贡献者开发路径

- **用户**：优先使用 GitHub Release 发布产物（自 `v0.23.0` 起提供；此前可用 README 的四步 clone 流程），安装后运行时位于托管目录。让 AI 助手代装时，唯一约定是根目录 [`AGENT-INSTALL.md`](./AGENT-INSTALL.md)：助手必须校验 `SHA256SUMS`、用 `prismctl doctor --json` 验收，且**不得代替用户执行 `resume`**。
- **贡献者**：按本指南 `git clone` 并在仓库原位安装；请勿从 Downloads / 临时目录运行长期实例（移动或删除克隆目录会让守护进程指向失效路径）。

## 本地开发准备

要求 Node.js 24.x（主力环境为 macOS Apple Silicon；Linux 开发环境同样受支持，离线套件在 Ubuntu 26.04 上全绿）。克隆后强烈建议启用仓库自带的零依赖 pre-commit hook（仅做只读门禁检查，1–2 秒完成）：

```bash
git config core.hooksPath .githooks
```

## AI 辅助贡献规范 (AI-Assisted Contributions)

本项目欢迎合理使用 AI 编程助手协作，并已提供完整的 [AGENTS.md](./AGENTS.md)（含 [app/payload/AGENTS.md](./app/payload/AGENTS.md)、[app/tools/AGENTS.md](./app/tools/AGENTS.md)）作为上下文规范。使用 AI 生成或修改代码提交 PR 时，必须遵守以下三条规则：

1. **透明披露具体型号与 Agent**：必须在 PR 模板的「AI 辅助披露」栏如实注明使用的 **具体模型型号与 Agent/工具名称**（例如 `Claude Sonnet 4.6 + Claude Code`、`Gemini 3.1 Pro + Antigravity` 等；纯手写请填 `None`）。
2. **人类逐行自审与全责**：PR 提交者须对每一行改动负全责——必须亲自读懂所有 diff、确认符合 `AGENTS.md` 红线并完成本地验证。不接受未经人工理解与验证的盲投式批量 AI PR（仓库配有自动分流 Bot 标记缺失项，维护者有权直接关闭低信号盲投 PR）。
3. **验证与截图证据分级**：
   - **纯文档、CI、数据面或跨平台离线逻辑改动**：通过 `node app/tools/check.mjs` 全量离线回归即可。
   - **涉及渲染层 UI / 视觉 / DOM 交互改动**：除离线测试外，必须在 PR 中附上**脱敏后的人类可审前后对比截图**（隐藏个人对话、配额数值与本机隐私路径），并说明在活体 ZCode 上的对应验收结果（`uitest-v*.mjs` 或真实 DOM 存在性检查）。

## 提 PR 工程红线

1. **零依赖红线**：`app/` 与 `poc/` 保持零 npm/Python 依赖、纯 Node 标准库与系统工具。不要在 `website/` 以外引入 `package.json`、lockfile、`node_modules` 或任何第三方包（CI 静态棘轮与 PR 分流会自动拦截；`website/` 仅用于构建 GitHub Pages 文档站，不进入运行时与发版产物）。
2. **净室红线**：`app/` 与 `poc/` 不得复制 `reference/`（GPL 上游克隆）或任何外部项目的代码片段；思路与机制可以借鉴，代码不行。引入外部拷贝代码的 PR 会被整单拒绝。
3. **payload 改动走构建管线**：编辑 `app/payload/src/` 下的源模块（**勿手改 `app/payload/boot.js`**——它是机械拼接产物，`payload-build-test` 新鲜度检查会拦下漂移），改完运行 `node app/payload/build.mjs` 重建。若多 PR 并发导致 `boot.js` 冲突，只需解决 `src/` 冲突后重跑 `node app/payload/build.mjs`。
4. **热升级与版本号口径**：
   - 日常开发与外部 PR：`daemon.mjs` 按 16 位 SHA-256 `BOOT_HASH` / `SANDBOX_HASH` 自动热升级，改完 `src/` + `build.mjs` 后 `./app/prismctl resume` 即可热更（ZCode 零重启）。**外部 PR 无需自行 bump `PRISM_VERSION`**，版本号由维护者发版时统一推进。
   - 正式发版 bump `PRISM_VERSION`（`app/payload/src/00-header.js`）时：必须同步重建 `boot.js` 并更新 `CITATION.cff`、`README.md`、`README.en.md`、`CHANGELOG.md`、`SECURITY.md` 与 `HANDOFF.md`（由 `static-ratchet-test` 版本一致性门禁机械校验）。
5. **一键离线校验**：提交前运行统一编排器（本仓库由单维护者 **Best-Effort** 评审维护）：
   ```bash
   node app/tools/check.mjs --fast   # 亚秒级：语法 + 孤儿测试 + 构建新鲜度 + 静态棘轮（含禁入文件/许可证/版本一致）
   node app/tools/check.mjs          # 全量离线套件（本机 macOS 39 项：36 跨平台 + 2 macOS + 1 local-macos；CI 自动按平台分流）
   node app/tools/check.mjs --ci-linux   # Linux CI 任务（36 套跨平台套件；与 GitHub Actions linux-fast 一致）
   ```
   若新增了离线测试 `app/tools/*-test.mjs`，必须同步登记到 `app/tools/check.mjs` 的 `SUITES` 清单中，否则孤儿检测会拦下。
6. **UI 改动补跑活体回归与对比截图**：涉及渲染层交互的改动，按模块补跑对应的 `app/tools/uitest-v*.mjs`（测试期间需 pause 生产 daemon 或使用页面测试租约 `window.__zprismTestLease`），并将结果与**脱敏前后对比截图**贴进 PR。
7. **模块化与卸载棘轮**：单个 `src/` 模块上限 1,200 行（超出在下一个段横幅处拆分）；模块间共享同一 IIFE 作用域，保持 `build.mjs` 顺序稳定；任何新增挂载 DOM / 属性 / Highlight / Shadow DOM 产物须对称补齐 `zpSweepStale()` 与 `daemon.mjs` `UNMOUNT_SNIPPET`（勿在 `UNMOUNT_SNIPPET` 与 `PORT_FILE` 之间插新常量）。
8. **活体测试纪律**（详见 [docs/HOST_FACTS.md](./docs/HOST_FACTS.md)）：探针与活体套件一律纯鼠标合成事件（**严禁合成 `Escape` 键**，会自中断驱动它的工具调用）；断言必须落在真实 DOM 存在性上，不停在 `evalJson` 无异常。

## 提交与合并约定

- **PR 合并方式**：外部 PR 默认采用 **Squash Merge** 合入 `main` 并自动删除源分支。贡献者无需在 PR 分支手工 rebase/squash 提交，但请把 **PR 标题** 写规范（它将成为主干提交信息）：
  - 日常提交 / PR 标题：`type(scope): 简洁摘要`（如 `feat(workbench): ...`、`fix(vial): ...`、`perf(daemon): ...`、`docs: ...`）
  - 发版提交（维护者专用）：`zcode-prism vX.Y.Z: 摘要`
- 动机与行为变化写清在 PR 正文，中文英文皆可。
- 首次外部 Fork 贡献者的完整 CI 任务需维护者审核触发一次；轻量 PR 模板分流检查会在开 PR 后自动提示缺失项。

## 授权、版权与净室原创声明 (Licensing & Inbound Contributions)

本项目采用轻量化 **Inbound = Outbound** 模式（无额外 CLA，不强制 `git commit -s`）：

- 你对自己的贡献**保留版权**。
- 向本仓库提交 Pull Request、补丁或文档修改，即表示你确认该贡献为你拥有合法权利提交的**净室原创作品**（未抄袭 `reference/` 或任何未授权外部代码），并同意按本项目许可证 **[GNU General Public License v3.0 only (`GPL-3.0-only`)](./LICENSE)** 向本项目及公众授权。
