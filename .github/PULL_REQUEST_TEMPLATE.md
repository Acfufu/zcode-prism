## 变更摘要 / Summary

<!-- 简述本次改动解决的问题、动机与用户可感知行为变化 / Describe the problem, motivation, and user-visible changes -->

## 关联 Issue / Linked Issue

<!-- 非平凡功能或跨平台改动请先在 Issue / Discussion 对齐设计；填 Closes #123、Refs #123 或 N/A（小修/文档） -->

## AI 辅助披露 / AI Assistance Disclosure

<!-- 如实填写；纯手写填 None / N/A。未如实披露或未经人工理解验证的盲投 PR 将被标记分流 -->
- **使用情况 / Usage**: <!-- 填 None（纯手写）或 Assisted（AI 辅助） -->
- **具体模型 / Model**: <!-- 如 Claude Sonnet 4.6 / Gemini 3.1 Pro / GPT-5；纯手写填 N/A -->
- **Agent / 工具**: <!-- 如 Claude Code / Antigravity / Codex / Cursor；纯手写填 N/A -->

## UI / 视觉前后对比截图 / UI Before-After Screenshots

<!-- 涉及 app/payload/src/、sandbox.js、omni-workbench.mjs 或 context-page.mjs 等界面/交互改动时必填：请附脱敏后的人类可审 Before / After 截图（打码个人会话、配额数值与本机路径）；纯逻辑/文档改动可填 N/A -->

## 校验与测试结果 / Verification & Tests

- [ ] `node app/tools/check.mjs --fast` 通过（语法 + `boot.js` 新鲜度 + 静态棘轮 + 禁入文件/许可证/版本一致）
- [ ] `node app/tools/check.mjs` 全量离线套件通过
- [ ] （若涉及渲染层 UI/DOM 改动）已对活体 ZCode 跑通对应 `uitest-v*.mjs` / 真实 DOM 存在性验收，并已附脱敏前后对比截图
- **未验证 / Not run**: <!-- 涉及 app/ 改动时必填：显式列出未跑的检查（如 omni-viewer-test、活体 uitest-v*、浅色模式眼验）；若全覆盖请填 None，严禁留空或省略 -->
- **Red / Break check**: <!-- fix 修复（以及涉及安全/路径过滤、进程/代际隔离、缓存/状态失效的 feat）适用：简述旧代码或破坏守卫后新测试的精确失败信息；不适用可填 N/A -->

```text
<!-- 粘贴 check.mjs 汇总或活体回归结果 / Paste check.mjs summary or live verification output -->
```

## 红线与合规核对清单 / Red-Lines & Compliance Checklist

- [ ] **人工逐行自审 / Human Ownership**：我已逐行阅读、理解并亲自验证全部变更（含 AI 生成部分），确认遵循 `AGENTS.md`
- [ ] **零依赖红线 / Zero Dependencies**：`app/` 与 `poc/` 未引入任何 `package.json`、`node_modules` 或第三方 npm/Python 依赖
- [ ] **净室原创 / Clean-Room**：本 PR 为有权提交的净室原创作品，未从 `reference/`（GPL 上游）或其它外部项目复制代码片段
- [ ] **构建与卸载对称 / Build & Unmount**：若修改注入载荷，仅编辑 `app/payload/src/` 并已运行 `node app/payload/build.mjs`（未手改 `boot.js`）；新增挂载 DOM / 属性 / Highlight / Shadow DOM 已同步补齐 `zpSweepStale()` 与 `UNMOUNT_SNIPPET`
- [ ] **隐私边界 / Privacy**：未提交 `app/config.json` 或 `app/evidence/` 下的真实截图/日志，PR 附图中无个人会话、配额或凭据泄露
- [ ] **许可证授权 / License (`GPL-3.0-only`)**：我保留对自己贡献的版权，并同意按本项目 `GPL-3.0-only` 许可证授权发布（若为发版 bump `PRISM_VERSION`，已同步所有版本文档）
