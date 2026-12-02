## 变更摘要

<!-- 简述本次改动解决的问题、动机与用户可感知行为变化 -->

## 校验与测试结果

- [ ] `node app/tools/check.mjs --fast` 通过（语法 + `boot.js` 新鲜度 + 静态棘轮 + 版本一致性）
- [ ] `node app/tools/check.mjs` 全量离线套件通过
- [ ] （若涉及渲染层 UI/DOM 改动）已对活体 ZCode 跑通对应 `uitest-v*.mjs` / DOM 存在性验收（附简要结果）

```text
<!-- 粘贴 check.mjs 汇总或活体回归结果 -->
```

## 红线核对清单

- [ ] **零依赖红线**：`app/` 未引入任何 `package.json` 或第三方 npm/Python 依赖
- [ ] **净室红线**：未从 `reference/`（GPL 上游）或其它外部项目复制代码片段
- [ ] **构建管线**：若修改注入载荷，仅编辑 `app/payload/src/` 并已运行 `node app/payload/build.mjs`（未手改 `boot.js`）
- [ ] **卸载对称**：若新增顶层 DOM ID / 属性 / Highlight / Shadow DOM 产物，已同步补齐 `zpSweepStale()` 与 `UNMOUNT_SNIPPET`
- [ ] **版本同步**（仅发版 bump `PRISM_VERSION` 时适用）：已同步更新 `CITATION.cff`、`README.md`、`README.en.md`、`CHANGELOG.md`、`SECURITY.md` 与 `HANDOFF.md`
- [ ] **隐私边界**：未提交 `app/config.json` 或 `app/evidence/` 下的真实截图/日志
