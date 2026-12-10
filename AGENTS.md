# AGENTS.md — zcode-prism

零依赖 Node 24 仓（macOS 主目标，Linux / Windows Beta）。本文件只保留自动化无法替代的约束；凡能由测试 / lint 锁死的规则都在门禁里，失败信息即规格。机制优先：新失败模式先补测试，再考虑写一句规则。

## 红线（未自动化，必须遵守）

- **净室与法务**：`reference/` 只读研读，严禁复制代码进 `app/`；绝不提交 `reference/`、`app/config.json`、`app/evidence/` 截图与日志（仅 `v05-demo.csv` 例外）。
- **人类主权**：`docs/DECISIONS.md` 已拍板项未经明确指令不得反转；UI / 交互 / 架构取舍由维护者定。
- **宿主只读与最小权限**：不改 `ZCode.app` / `app.asar` / `zcode.cjs`；数据面只读 `~/.zcode/v2/config.json` 与 `~/.zcode/cli/db/db.sqlite`；CDP / Omni 只绑 `127.0.0.1` 随机端口；凭据不回传、不落盘。
- **Windows 不自升级 `taskkill /F`**：按 `docs/WINDOWS.md` §6.1 用 `WM_QUERYENDSESSION + WM_ENDSESSION`，`WM_CLOSE` 仅一次兜底。
- **活体不派发合成 `Escape`**（`agent-contract-test` 拦截），关弹窗用 `body` 外点 `pointerdown`；payload 只改 `app/payload/src/00..20*.js`，改后必须 `node app/payload/build.mjs`。

## 验收（只有人能判）

- 交付与改 `app/` 的 commit / PR 列 `Ran:` / `Not run:`；`fix` 做 Red check，高危 `feat` 做 Break check（形状见 `app/tools/AGENTS.md` §1.2 / §2.7）。
- UI 改动按制造态三件套与资源三钉取证；活体先钉运行代际，断言真实 DOM。
- 批量改 `app/` 收尾跑 `node app/tools/retro-digest.mjs`。

## 命令

`node app/payload/build.mjs` · `node app/tools/check.mjs --fast` · `node app/tools/check.mjs`

<!-- 门禁引用的文档：LESSONS.md（按需）docs/DECISIONS.md -->
