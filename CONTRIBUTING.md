# 贡献指南 (Contributing)

欢迎 Issue 与 PR！这个项目体量不大但工程红线很清晰，先读一遍能省双方时间。如果你使用 AI 编程助手协作，也请让它遵循根目录的 [AGENTS.md](./AGENTS.md)（含 `app/payload/AGENTS.md`、`app/tools/AGENTS.md`）。

## 提 Issue

仓库已配置结构化 Issue 表单，请按场景选择对应模板：

- **缺陷报告**：附 `./app/prismctl status` 与 `./app/prismctl logs 100` 的输出；UI 问题尽量附截图。**务必打码你的会话内容、配额数字与敏感路径**。
- **官方更新导致失灵**：注明 ZCode 版本号（关于页可查）。宿主更新动 `DevToolsActivePort` / renderer 路径 / `v4-composer` testid / `diffs-container` / `composer-model-panel` 结构任一处都会让对应模块失能——这类报告尤其有价值。
- **功能请求**：先看 [CHANGELOG.md](./CHANGELOG.md) 的 `[Unreleased]` 区与 [HANDOFF.md](./HANDOFF.md) 的「下一步」，避免重复。
- **安全漏洞**：请勿公开披露，直接走 [GitHub Security Advisories](https://github.com/Acfufu/zcode-prism/security/advisories/new)（详见 [SECURITY.md](./SECURITY.md)）。

## 本地开发准备

要求 Node.js 24.x（macOS Apple Silicon）。克隆后建议启用仓库自带的零依赖 pre-commit hook（仅做只读门禁检查，1–2 秒完成）：

```bash
git config core.hooksPath .githooks
```

## 提 PR

1. **零依赖红线**：`app/` 保持零 npm 依赖、纯 Node 标准库与系统工具。不要引入 `package.json` 或任何第三方包。
2. **净室红线**：`app/` 不得复制 `reference/`（GPL 上游克隆）的任何代码；思路与机制可以借鉴，代码不行。PR 若引入上游代码片段会被整单拒绝。
3. **payload 改动走构建管线**：编辑 `app/payload/src/` 下的源模块（**勿手改 `app/payload/boot.js`**——它是构建产物，`payload-build-test` 新鲜度检查会拦下漂移），改完运行 `node app/payload/build.mjs` 重建。
4. **热升级与版本号口径**：
   - 日常开发期：`daemon.mjs` 已按 16 位 SHA-256 `BOOT_HASH` / `SANDBOX_HASH` 自动检测热升级，改完 `src/` + `build.mjs` 后 `./app/prismctl resume` 即可热更（ZCode 零重启），无需每次提交都 bump `PRISM_VERSION`。
   - 正式发版 bump `PRISM_VERSION`（`app/payload/src/00-header.js`）时：必须同步重建 `boot.js` 并更新 `CITATION.cff`、`README.md`、`README.en.md`、`CHANGELOG.md`、`SECURITY.md` 与 `HANDOFF.md`（由 `static-ratchet-test` 版本一致性门禁机械校验）。
5. **一键离线校验**：提交前运行统一编排器：
   ```bash
   node app/tools/check.mjs --fast   # 亚秒级：语法 + 孤儿测试检查 + 构建新鲜度 + 静态棘轮 + 版本一致性
   node app/tools/check.mjs          # 全量离线套件（macOS 29 套 / 32 项；CI 自动按平台分流）
   ```
   若新增了离线测试 `app/tools/*-test.mjs`，必须同步登记到 `app/tools/check.mjs` 的 `SUITES` 清单中，否则孤儿检测会拦下。
6. **UI 改动补跑活体回归**：涉及渲染层交互的改动，按模块补跑对应的 `app/tools/uitest-v*.mjs`（测试期间需 pause 生产 daemon 或使用页面测试租约 `window.__zprismTestLease`），结果贴进 PR。
7. **模块化与卸载棘轮**：单个 `src/` 模块上限 1,200 行（超出在下一个段横幅处拆分）；模块间共享同一 IIFE 作用域，保持 `build.mjs` 顺序稳定；任何新增挂载 DOM / 属性 / Highlight / Shadow DOM 产物须对称补齐 `zpSweepStale()` 与 `daemon.mjs` `UNMOUNT_SNIPPET`（勿在 `UNMOUNT_SNIPPET` 与 `PORT_FILE` 之间插新常量）。
8. **活体测试纪律**（详见 [docs/HOST_FACTS.md](./docs/HOST_FACTS.md)）：探针与活体套件一律纯鼠标合成事件（**严禁合成 `Escape` 键**，会自中断驱动它的工具调用）；断言必须落在真实 DOM 存在性上，不停在 `evalJson` 无异常。

## 提交信息约定

- 日常提交：`type(scope): 简洁摘要`（如 `feat(workbench): ...`、`fix(vial): ...`、`perf(daemon): ...`、`docs: ...`）
- 发版提交：`zcode-prism vX.Y.Z: 摘要`

正文写清动机与行为变化，中文英文皆可。

## 授权

提交即表示同意以 [GPL-3.0](./LICENSE) 授权你的贡献。
