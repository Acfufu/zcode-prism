# AGENTS.md — zcode-prism

> 本文件是 `zcode-prism` 仓库的**唯一 Agent 规范真源**（`CLAUDE.md` 仅作 `@AGENTS.md` + `@LESSONS.md` 薄指针）。
> 项目定位：基于公开 Chrome DevTools Protocol（CDP）与本地 `127.0.0.1` 网关的 **ZCode 桌面版（Electron）净室光学增强套件**，主目标 macOS（Apple Silicon），并提供 Linux Beta（systemd user unit / XDG autostart；详见 [docs/LINUX.md](docs/LINUX.md)）与 Windows Beta（Task Scheduler 登录任务；详见 [docs/WINDOWS.md](docs/WINDOWS.md)）运行时，Node.js 24，零外部依赖。
> - **改代码/验收前硬动作（必须 `read_file`，勿凭记忆）**：若当前客户端未自动展开全文，**开工首步先读** [LESSONS.md](LESSONS.md)（动态工程错题本，≤150 行、≥135 行即出 `HINT`，`Seen N× / Dd` 双轴：跨 3 个不同日期强制升格、同日 ≥3 次只出提醒）；涉及 UI / 交互 / 架构边界前，**先读** [docs/DECISIONS.md](docs/DECISIONS.md) 对应模块节（人类主权区，未经明确指令严禁反转）。

## 绝对红线（Hard Invariants）

1. **零 npm 依赖**：`app/`、`poc/` 与仓库根目录严禁引入 `package.json` 或任何第三方 npm / Python 运行时包，只使用 Node 标准库与系统自带工具（macOS：`zsh`、`lsof`、`ps`、`osascript`；Linux：`bash`/`sh`、`systemctl`、`notify-send`、`zenity`/`kdialog`；Windows：`powershell`、`taskkill`、`Get-CimInstance Win32_Process`）。仅文档站构建目录 `website/` 允许独立持有 `package.json` / `package-lock.json`（不进入任何运行时或发布产物，详见 `static-ratchet-test.mjs` §6a）。
2. **净室与法务边界**：`reference/`（GPL-3.0 上游克隆，已 gitignore）仅限只读研读思路与机制，**严禁复制任何代码进 `app/`**。绝不提交 `reference/`、`app/config.json` 或 `app/evidence/` 下的截图与日志（仅 `app/evidence/v05-demo.csv` 演示夹具例外）。
3. **零磁盘篡改与最小权限**：不修改宿主 `ZCode.app` / `app.asar` / `zcode.cjs`（Linux：`/opt/ZCode/**`；Windows：`%ProgramFiles%\ZCode\**`）；数据面只读 `~/.zcode/v2/config.json` 与 `~/.zcode/cli/db/db.sqlite`（严禁触碰套餐核销/写接口）；CDP 与 Omni 网关仅绑定 `127.0.0.1` 随机端口；凭据永不回传前端或落盘。
4. **Payload 构建唯一入口**：修改渲染层载荷一律编辑 `app/payload/src/00..20*.js`，**严禁手改 `app/payload/boot.js`**（纯机械拼接产物）。改完必须执行 `node app/payload/build.mjs`，否则 `payload-build-test` 拦截漂移。
5. **不可破坏的静态契约**（由 `static-ratchet-test.mjs` 与 `payload-build-test.mjs` 机械锁死）：
   - `app/daemon.mjs` 中 `UNMOUNT_SNIPPET` 与 `PORT_FILE` 之间**禁止插入新常量**（活体测试正则提取边界）；新常量放 `COOLDOWN_FILE` 之后。
   - `boot.js` 与 `sandbox.js` 顶层只许纯声明，严禁在 `DOMContentLoaded` 前触碰 `document.documentElement` / `body` / `head`（`document-start` 时 `documentElement === null`）。
   - 新增任何顶层 DOM ID、`[data-zprism-owned]`、宿主 `data-zprism*` 属性、CSS Highlights、`--zprism-sync` 或 Shadow DOM 产物，必须对称补齐到 `app/payload/src/01-core-runtime.js`（`zpSweepStale`）与 `app/daemon.mjs`（`UNMOUNT_SNIPPET`）。
6. **活体交互铁律**：
   - **绝不对活体 ZCode 派发合成 `Escape` 键**——会触发宿主快捷键自中断当前驱动它的工具调用（关弹窗一律改用 `body` 外点 `pointerdown`）。
   - 注入类改动不能只看 `evalJson` 返回无异常，**验收必须落在真实 DOM 存在性断言**（历史上曾出现异常被吞或 `document-start` 静默死亡）。
   - 绝不在未验证实例归属保护的情况下触发真机 relaunch（详见 `docs/HOST_FACTS.md` 事故记录）。
   - **Windows 绝不自升级为 `taskkill /F`**：ZCode 默认「关窗隐藏到托盘」，WM_CLOSE 关不掉它；`/F` 是 `TerminateProcess`，会丢掉进行中的一轮对话。daemon 发 `WM_QUERYENDSESSION + WM_ENDSESSION`（注销/关机那对消息，实测 1 秒干净退出），WM_CLOSE 仅作一次兜底，仍打不断就计失败、退避、下一 tick 重试（详见 `docs/WINDOWS.md` §6.1）。

## 仓库架构速查

| 路径 | 职责 |
| :--- | :--- |
| `app/daemon.mjs` | 常驻状态机（macOS launchd / Linux systemd）：检测实例 → 首次确认 → 温和带 CDP 重启 → 端口发现 → 主窗与沙盒注入 → WAL 增量/定期推数 |
| `app/platform.mjs` | 平台胶水层：默认路径（App/会话/状态）、主进程识别、实例归属（macOS `lsof` / Linux `/proc/<pid>/fd` / Windows `Win32_Process` + `--user-data-dir=`，均为边界安全匹配）、直启与关闭参数、通知命令 |
| `app/cdp.mjs` | 最小 CDP 客户端（`/json/list`、`/json/version`、Browser/Page WS、persist-script、辅助弹窗过滤） |
| `app/data.mjs` | 只读数据面：双池配额 + 重置卡 + 峰谷倍率 + `db.sqlite`（WAL 只读）上下文/速率/TTFT/子代理 + 区域家族解析 |
| `app/omni.mjs` | 本地流式网关（`127.0.0.1` + 32B token + Host 钉死）：`/meta`、`/stream`（Range 206）、`/viewer`、`/sandbox`、`/session`、`/api/translate`、`/open-with` |
| `app/omni-workbench.mjs` | Omni 检视台单页渲染器（媒体/表格/字体/HTML 沙盒/源码） |
| `app/translate.mjs` | 思考字幕翻译引擎（4 遍 Markdown 掩码 + GTX POST / Edge / GLM） |
| `app/custom-css.mjs` | 用户 `custom.css` TOCTOU 安全读取（`O_NOFOLLOW` + `dev:ino` 复检）与热重载指纹 |
| `app/payload/src/` + `build.mjs` → `boot.js` | 主渲染层注入载荷（46 个有序模块拼接为单 IIFE 文件，真源是 `build.mjs` 的 `MODULES`；详见 `app/payload/AGENTS.md`） |
| `app/payload/sandbox.js` | `zcode-sandbox://plugin-*` 独立 iframe 主题同步载荷 |
| `app/prismctl` / `install.sh` / `uninstall.sh` | macOS launchd 控制、可选直启包装器（`launcher`）与无损卸载脚本 |
| `app/prismctl-linux` / `install-linux.sh` / `uninstall-linux.sh` / `daemon-linux.sh` | Linux 运行时：systemd user unit（`KillMode=process`，XDG autostart 兜底）、终端 opt-in 控制台、无损卸载（详见 `docs/LINUX.md`） |
| `app/prismctl-win.ps1` / `install-win.ps1` / `uninstall-win.ps1` | Windows 运行时：Task Scheduler 登录任务（启动文件夹兜底）、终端 opt-in 控制台与 `close` 逃生口、无损卸载（详见 `docs/WINDOWS.md`） |
| `app/tools/` | 统一校验编排器 `check.mjs` + 离线测试套件（以 `check.mjs --list` 为真源）+ 只读复盘采集 `retro-digest.mjs` + 活体回归 `uitest-*` + 探针 `probe-*`（详见 `app/tools/AGENTS.md`） |
| `website/` | Astro Starlight 在线文档站源码（仅构建 GitHub Pages，与 `app/` 运行时与发布产物完全隔离） |

## 常用开发与验证命令

```bash
# 1. 重建 payload/boot.js（修改 app/payload/src/ 后必跑）
node app/payload/build.mjs
node app/payload/build.mjs --check

# 2. 亚秒级静态与构建门禁（语法 + boot.js 新鲜度 + 静态棘轮 + 版本一致性）
node app/tools/check.mjs --fast

# 3. 本机全量离线回归（自动执行当前 OS 支持的全部离线套件 + 孤儿测试检测）
node app/tools/check.mjs

# 3b. CI 平台任务（GitHub Actions 同款；--ci 按当前 OS 自动选择）
node app/tools/check.mjs --ci-linux
node app/tools/check.mjs --ci-windows
node app/tools/check.mjs --ci-macos

# 4. 单跑指定离线套件 / 查看全部离线套件清单
node app/tools/check.mjs --list
node app/tools/check.mjs --suite static-ratchet

# 5. 启用本机零依赖 pre-commit hook（一次配置）
git config core.hooksPath .githooks

# 6. 阶段 / 发版前只读复盘信号采集（返工簇 / 漏交代验证 / 慢性与急性待升格条目）
node app/tools/retro-digest.mjs
```

### 生产零重启热升级流程

- **开发期改 payload**：自 `v0.14.0` 起 daemon 通过 16 位 SHA-256 `BOOT_HASH` / `SANDBOX_HASH` 检测变更，开发期改 `src/` 无需急着 bump `PRISM_VERSION`。流程：改 `app/payload/src/*.js` → `node app/payload/build.mjs` → `node app/tools/check.mjs --fast` → `./app/prismctl resume`（kickstart daemon，ZCode 宿主零重启，下一 tick 自动卸载旧代并重注）。
- **改 `app/config.json`**：`./app/prismctl pause && ./app/prismctl resume`。

## 验收纪律与发版约定

- **显式声明未运行项（`Not run` 严禁省略）**：
  - 每次任务交付汇报、涉及 `app/` 改动的 commit 正文与 PR 正文，必须同时列出已执行的校验（`Ran:`）与未执行的校验（`Not run:`，若全部覆盖则显式写 `None`），不得只报绿灯而省略未覆盖面（如本地 `omni-viewer-test`、活体 `uitest-v*`、浅色模式眼验）。
- **反假绿验证与同类横扫**：
  - **所有 `fix` 类 bug 修复**：新增或强化的离线测试必须完成 **Red check**（在旧代码或临时回退修补上验证以预期行为断言精准失败——编译/语法错误或被跳过不算），并顺手做 **同类横扫（Siblings sweep）** 一并修齐同族入口。
  - **三类高危 `feat` 守卫**：涉及**安全/路径过滤**、**进程/热升级代际隔离**、**缓存/状态失效**的新功能测试，须对核心守卫断言做一次 **Break check**（临时改坏守卫分支确认断言真红）。
  - **制造态三件套**（LESSONS #22 升格条款，无头/no-op/截图细则见 [app/tools/AGENTS.md](app/tools/AGENTS.md) §2.7）：凡「先制造一个状态（浅色 / 窄窗 / 故障 / 折叠 / 动效关闭）再断言」，必须先自证三件事——**来源真**（值取自宿主自己声明的选择器合并表或仓内既有实现，严禁凭印象手写 token）、**落地真**（制造前后各读一次 `getComputedStyle` 必须不同、视口内截图位图必须互异；`captureBeyondViewport: true` 的产物一律不信）、**未落地即声明**（状态没落成就输出 `not evaluated — state never manufactured`，严禁静默跳过或沿用上一态基线凑绿）。活体浅色的正确通道与两个假阴性陷阱（`data-zprism-theme` 深浅两态恒为 `"prism"`；只翻宿主类不重渲染＝杂交态）见 [docs/HOST_FACTS.md](docs/HOST_FACTS.md) 事实 34。
  - **资源三钉**（原 `LESSONS #28`，2026-12-10 急性线由维护者裁决升格，取证细则与现成实现见 [app/tools/AGENTS.md](app/tools/AGENTS.md) §1.2）：新增或改动任何 **OS 级资源获取**（fd / read stream / `AudioContext` / SQLite 句柄 / 子进程 / 缓存槽）必须同时钉住三件事——①**失败出口**：每条 `catch` 与提前 `return` 分支逐个释放，**不得假设宿主替你关**（失败的 `AudioContext` 就停在 `running`）；②**代际失效出口**：`close*()` 与热升级复位里清空对应缓存槽与闭包引用，否则测试与生产共用的复位路径会替假绿背书；③**断言取原生真相**：「DOM/响应存在」与「open/close 计数差」都证不了释放——fd 用 `fstatSync → EBADF`、上下文用 `closeCalls === closed && state === 'closed'` 且引用置空、缓存断言写成「换代后必须为空」而非「新值正确」，竞态一律门控制造（`onOpen` / `Promise.withResolvers`）不靠计时。历史上三处共病时 **44 套全绿**，盲点正是「只钉响应面、从不钉句柄归属」。
- **阶段收尾与复盘触发**：连续同一 `scope` 多次 `fix` 返工或批量改动 `app/` 收尾时，主动跑一次 `node app/tools/retro-digest.mjs` 检查返工簇、漏交代的 `Not run` 与 `LESSONS.md` 升格队列（本地不加拦截 commit hook，保持 WIP/热修零摩擦）。
- **提交信息与 PR 合并风格**（中英皆可）：
  - 日常提交：`type(scope): 简洁摘要`（如 `feat(workbench): ...`、`fix(vial): ...`、`perf(daemon): ...`、`docs: ...`）
  - 发版提交：`zcode-prism vX.Y.Z: 摘要`
  - 外部 PR 合并锁定已审快照：`gh pr merge <num> --squash --match-head-commit <reviewed-sha>`，避免审完到合入间混入未审提交。
- **发版同步清单**（bump `app/payload/src/00-header.js` 的 `PRISM_VERSION` 时必须同步，否则 `static-ratchet-test.mjs` 版本一致性门禁报错）：
  1. `node app/payload/build.mjs` 重建 `app/payload/boot.js`
  2. 同步版本号：`CITATION.cff`、`README.md`（徽标/正文/BibTeX）、`README.en.md`（徽标/正文/BibTeX）、`CHANGELOG.md`（顶部版本段）
  3. 确认 `SECURITY.md` 支持版本表覆盖当前 `major.minor.x`
  4. 更新 `HANDOFF.md` 顶部当前状态（历史验收细项按需追加到 `docs/archive/HANDOFF_LOG.md`）
  5. 运行 `node app/tools/retro-digest.mjs` 复盘近期提交并处理 `LESSONS.md` 中触发**慢性线**（`/ 3d` 及以上）的条目，并逐条判定**急性候选**（`N ≥ 3` 但 `D < 3`）
  6. 运行 `node app/tools/check.mjs` 全绿，按改动范围补跑对应活体回归；推 tag 后由 `.github/workflows/release.yml` 硬校验目标 commit 的 `linux-fast` + `macos-guard` 双绿再生成 Draft Release
  7. 同步 `ROADMAP.md` 顶部基线版本/日期，并核对文中「开放技术债」举例仍在 `HANDOFF.md` 未清账列表中（`ROADMAP.md` 是对外摘要，不得领先或落后工程台账）

## 局部规则与深度文档导航（按需加载）

- **开工必读错题本**：**[LESSONS.md](LESSONS.md)**（返工/漏测模式、`Done right` 正例与三级升格规则）
- **已拍板决策账本（改 UI/交互/架构前必查）**：**[docs/DECISIONS.md](docs/DECISIONS.md)**
- **改前触发速查（按改动域精准点读，避免漏规则）**：
  - 配额 / 重置卡 / 区域家族 / 缓存水位 → `DECISIONS.md`（光学试管节）+ `LESSONS` `#1, #18`
  - 思考字幕 / 翻译重试 / 取消链 / 诊断卡 → `DECISIONS.md`（思考字幕恢复节）+ `LESSONS` `#3, #17, #18, #19`
  - HUD / 泳道 / 试管 / `/compact` 叠层 / 窄栏防爆 → `DECISIONS.md`（HUD / 光学试管节）+ `LESSONS` `#2, #15, #23`
  - 设置中心 / 底光 / 体检 / 模块能力检查 → `DECISIONS.md`（设置中心节）+ `LESSONS` `#7, #9`
  - 载荷构建 / 热升级 / 变异检查 / 语法报错 → `app/payload/AGENTS.md` + `LESSONS` `#8, #16, #21`
  - 进程拉起 / 归属 / Linux·Windows 运行时 / 路径安全 → `LESSONS` `#5, #6, #10, #11, #12, #13`
  - 资源获取 / 失败出口 / fd·上下文·缓存槽释放 → 本文件验收纪律「资源三钉」+ `app/tools/AGENTS.md` §1.2 取证细则、§2.7 ⑨（网关帧的活体 CDP 通道）
  - Headless 夹具 / 制造态 / 披露边界 → `app/tools/AGENTS.md` §1.2 注入门禁 + §2.7 + `HOST_FACTS.md` #34 + `LESSONS` `#19, #20, #23`
- 修改 `app/payload/src/` 或 `sandbox.js` 前，先读 **[app/payload/AGENTS.md](app/payload/AGENTS.md)**
- 新增或运行测试/探针前，先读 **[app/tools/AGENTS.md](app/tools/AGENTS.md)**
- 排查宿主 DOM / Electron / CDP / SQLite 怪癖或历史事故，查 **[docs/HOST_FACTS.md](docs/HOST_FACTS.md)**
- 查看当前生产状态、活跃路线图与开放技术债，查 **[HANDOFF.md](HANDOFF.md)**
- 追溯 `v0.2–v0.16` 逐版历史验收细节，查 **[docs/archive/HANDOFF_LOG.md](docs/archive/HANDOFF_LOG.md)**
- 专题文档：`docs/LINUX.md`（Linux 安装/守护模式/限制/CI）、`docs/WINDOWS.md`（Windows 安装/登录任务/托盘陷阱/CI）、`docs/CUSTOM_CSS_GUIDE.md`、`docs/resource-usage-audit.md`、`docs/deepening-cost-audit.md`（下一步全量深化的体积/运行时预算）、`docs/design-context-vial-session-following.md`、`docs/absorption-plan-agy-powertools.md`、`docs/absorption-plan-zcode-statusbar.md`
- 协作与安全策略：`CONTRIBUTING.md`、`SECURITY.md`
