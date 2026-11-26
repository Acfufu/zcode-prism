# 贡献指南 (Contributing)

欢迎 Issue 与 PR！这个项目体量不大但约束不少，先读一遍能省双方时间。

## 提 Issue

- **缺陷**：附 `./prismctl logs 100` 的输出与 `./prismctl status` 的 JSON；UI 问题尽量附截图。**打码你的会话内容与配额数字**（那是你自己的数据）。
- **官方更新导致失灵**：注明 ZCode 版本号（关于页可查）。宿主更新动 `DevToolsActivePort` / renderer 路径 / `v4-composer` testid / `diffs-container` 结构任一处都会让对应模块失能——这类报告尤其有价值。
- **功能请求**：先看 [CHANGELOG](./CHANGELOG.md) 的 Unreleased 区与 [HANDOFF](./HANDOFF.md) 的「下一步」，避免重复。

## 提 PR

1. **零依赖红线**：`app/` 保持零 npm 依赖、纯 Node 标准库。不要引入任何 `require`/`import` 的第三方包。
2. **净室红线**：`app/` 不得复制 `reference/`（GPL 上游克隆）的任何代码；思路与机制可以借鉴，代码不行。PR 若引入上游代码片段会被整单拒绝。
3. **payload 改动必须 bump `PRISM_VERSION`**（`app/payload/boot.js`）：daemon 只按版本差重注入，改源不 bump 会导致旧脚本复活且永不自愈。
4. **UI 改动要过回归**：改了哪个模块就跑对应套件（`node app/tools/uitest-v0{3,4,43,44,5}.mjs`，需要生产 daemon paused + 测试网关），结果贴进 PR；网关改动跑 `node app/tools/omni-gateway-test.mjs`（纯 Node，CI 也会跑）。
5. **测试纪律**（血泪教训，详见 HANDOFF）：探针一律纯鼠标合成事件（合成 ESC 会自中断驱动它的工具调用）；测试期间必须 pause 生产 daemon；断言落在 DOM 存在性上，不停在 eval 无异常。

## 提交信息

沿用现有风格：`模块: 动词开头的摘要`，正文写清动机与行为变化。中文英文皆可。

## 授权

提交即表示同意以 [GPL-3.0](./LICENSE) 授权你的贡献。
