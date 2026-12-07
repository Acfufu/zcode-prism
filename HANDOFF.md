# HANDOFF — zcode-prism

> **活态交接卡**（最后更新：2026-12-07 · 基准版本：`v0.21.0`）。
> - AI 开发红线、架构地图与常用命令：**[AGENTS.md](AGENTS.md)**（另见 [app/payload/AGENTS.md](app/payload/AGENTS.md)、[app/tools/AGENTS.md](app/tools/AGENTS.md)）
> - 33 条 ZCode 宿主实测事实、事故复盘与法务边界：**[docs/HOST_FACTS.md](docs/HOST_FACTS.md)**
> - `v0.2–v0.16` 逐版历史验收日志与已清账技术债：**[docs/archive/HANDOFF_LOG.md](docs/archive/HANDOFF_LOG.md)**

## 当前生产与代码状态

- **上一版基线 `v0.20.0`**（2026-12-04）：在 `v0.19.0` 设置中心 P3 四项基础上并入 **缓存命中率页签与断崖归因（`08h-cache-tab.js`）**、**`/compact` 自动压缩边界与历史面板（`08i-compact.js` + `fetchCompactions()`）**、**离线展示渲染舞台（`poc/showcase-stage/`）** 与 **转公开全面脱敏/法务安全加固**（[NOTICE](NOTICE)、[SECURITY.md](SECURITY.md) 外联与 `wsRoot` 口径对齐、纯合成测试夹具、7 键配置桥文案统一）；详见 [CHANGELOG.md](CHANGELOG.md) `[0.20.0]`。
- **已发布基线 `v0.21.0`**（2026-12-06）：并入 **上下文审计 P1–P3**（[`app/context-audit.mjs`](app/context-audit.mjs) / [`app/context-ledger.mjs`](app/context-ledger.mjs) / [`app/context-page.mjs`](app/context-page.mjs) / [`app/context-events.mjs`](app/context-events.mjs) + `08e` 四/五桶 + `08k` 堆叠浪费卡 + Omni `GET /context`）、**HUD 会话速率泳道与 TPS 仪表盘**（`08l` / `08m` + `fetchSessionCatalog()`）、**`/compact` 确认提交与叠挂共存**（`08j`）、**缓存冷启动事件族**、**草稿卡跟随模型选择与目录推送二期**、**`lagfix` Phase 1 热路径减负 + Phase 2 渲染性能按需体检子卡**（`19f`）、**daemon 经 LaunchServices 拉起以保 TCC 麦克风归属**，以及**工程治理基线**（LESSONS / DECISIONS / retro-digest / `Not run` 门禁 / 公开仓协作与 CI 安全门禁）；详见 [CHANGELOG.md](CHANGELOG.md) `[0.21.0]`。
- **`lagfix` Phase 2 落地与人工眼验记录（2026-12-06，已并入 `v0.21.0`）**：`zcode-lagfix` 吸收计划 **Phase 2 已落地**——新模块 [`app/payload/src/19f-perf-diag.js`](app/payload/src/19f-perf-diag.js) 在原生设置中心 `config` 分组内挂默认折叠的「渲染性能按需体检」子卡（武装 → `19d` `cover→chat` 边沿自动起表采 10s → 自停 → 回设置看结果），配套新离线套件 `perf-diag`（128 断言）与 11 组 Break check；Phase 1 的 CSS/`sourceURL` 优化与探针 `app/tools/probe-perf.mjs` 同日并入。**活体已验（2026-12-06，只读 CDP 断言）**：`prismctl resume` 热升级后活体 `PRISM_HASH == 697f31e889bc7ead` 与本地 `build.mjs --check` 一致；待机态 `[data-pdiag]` DOM = 0 且 `state()` 全零；`run(true)` 窗口在 ~10s 自停（585 帧 / 58.5fps、p50 16.7 / p95 17.6ms、跳变 0）；LoAF 归因在真机把带 `//# sourceURL=zcode-prism-synthetic.js` 的回调如实记为 `prismMs≈169`、未打标签的落 `other`（详见 [docs/HOST_FACTS.md](docs/HOST_FACTS.md) 事实 32/33）；`reset()` 后残留归零。**人工眼验已完成（2026-12-06，浅色 + 深色双图）**：子卡在 `config` 分组内渲染正常、武装→返回→自动起表手感成立；**并当场查出一处真 bug**——真机设置页会产出「长帧存在但 LoAF 零脚本条目」的帧（5 条长帧 / `样式布局 9.7ms` / 三桶全 0），旧空态文案却写「本次窗口内 PRISM 无长帧」，属无证据归因。已改为三态分流（不支持 / 无长帧 / 未记录到 ≥`PD_SCRIPT_MS` 脚本），并给离线套件补 §4b：用夹具真实下发的 `.js` 文件产生**真 LoAF 条目**，首次覆盖归因表逐行 DOM 与三条空态文案（套件 103 → **128 断言**，11 组 Break check）。**遗留待办**：折叠态徽标只显示 `P95`、而判定实际由 `>100ms` 帧驱动（本次实测 `P95 17.5ms` 却判「轻微卡顿」，因存在 183ms 单帧）——**已按 C 案落地（同日）**：`gt100 > 0` 时徽标追加 `· 超100ms {n} 帧`，同时把计数并入「最长单帧」格值（`183.4ms · 1×>100`），不新增第 7 格以保住与字幕诊断子卡共用的 3 列节奏；计数为 0 时两处均不加尾串。活体已切至 `d4f000b940c9613a`。**人工眼验已完成（同日，浅色 + 深色双图）**：6 格 3 列不破、徽标在 `gt100 == 0` 时正确地不加尾串、新空态文案「长帧未记录到 ≥16ms 脚本（渲染 / 合成 / GC 所致）」在真机设置路由如实渲染（5 条长帧 / 零脚本条目）。眼验反查出两处此前零覆盖：慢帧计数的严格 `>` 算子无人锁（`>=` 漂移不会变红）与 `max` 格值 0.1ms 舍入同 `gt100` 原始比较的一致性——已补 §0 源码守卫 + §3 两条不变量（套件 125 → **128**，第 11 组 Break check：把 `> 100` 改成 `>= 100` 精准出 1 红）。**发版状态**：仓库 boot 已 bump 至 `#e48b9e30947a9f73`（`PRISM_VERSION 0.21.0`）；活体仍运行发版前同内容 boot `#d4f000b940c9613a`，待 `./app/prismctl resume` 切代际。**仍开放**：≤400px 窄窗下徽标尾串与归因行 `user-callback` 折行的眼验（待拍板）。详见 [docs/absorption-plan-zcode-lagfix.md](docs/absorption-plan-zcode-lagfix.md) §2.3。
- **Windows Beta 运行时（2026-12-06，已实现未提交）**：`platform.mjs` 补齐 win32（`%ProgramFiles%\ZCode\ZCode.exe` / `%APPDATA%\ZCode\session` / `%LOCALAPPDATA%\zcode-prism`、反斜杠与大小写无关的边界包含、`ZCode.exe` + 排除 `--type=` 的主进程判别、`Win32_Process` 归属、`WScript.Shell` 通知与确认框），`daemon.mjs` 新增 `detectAppWindows` / `CreationDate` pid 守卫 / 直启 / `WM_QUERYENDSESSION + WM_ENDSESSION` 关闭分支；新增 `install-win.ps1`（Task Scheduler 登录任务 + 启动文件夹兜底）、`prismctl-win.ps1`（含 `close [--force]` 逃生口）、`uninstall-win.ps1`；新增离线套件 `windows-runtime`（**195 断言**）、`check.mjs --ci-windows` 与 PowerShell AST 解析门禁、`ci.yml` 的 `windows-fast` job（含 release gate 同步）；`find-chrome.mjs` 补 win32 候选与 `makeMockZCodeApp` / `writeNodeFixture` 两个跨平台夹具 helper，`window-filter-test` / `session-follow-test` / `omni-gateway-test` 完成夹具跨平台化。**Windows 11 arm64 + ZCode 4.1.2 NSIS 实机测得**：`--remote-debugging-port=0` 被尊重、`DevToolsActivePort` 落 `%APPDATA%\ZCode\session`、`/json/version` 返回 Chrome 152；单实例锁生效；**`taskkill`（无 `/F`）因「关窗隐藏到托盘」关不掉应用**（3/3 次 25s 内仍存活）、**`WM_QUERYENDSESSION + WM_ENDSESSION` 1 秒干净退出**、CDP `Browser.close` 也能干净关闭——据此定下「发会话结束消息、回退 WM_CLOSE、绝不自动 `/F`」的关闭策略。**`--ci-windows` 在 VM 实机首轮 10/36 → 逐轮定位修复 → 最终树 36/36 全绿（0 失败；判别式返工后复跑 351.87s）**，期间修掉四类只有该平台才暴露的缺陷：① Edge 在 Windows 从不输出 `DevTools listening on`，端口发现改为**文件优先**（`readDevToolsPort` / `devToolsPortMatch`，含 `EBUSY` 重试）+ `waitForPageTarget` 竞态（端口文件早于首个 page target）；② POSIX 专有假设（exec-bit 白名单谓词、盘符 `@C:\…` 前缀、`rmSync`→带重试 `rmRf`、tarball 无 git index 时的 tracked-file 守卫）；③ **产品侧真实缺陷**——`omni.mjs` 两处 `import(path.join(...))` 在 Windows 把 `C:` 当 URL scheme（`ERR_UNSUPPORTED_ESM_URL_SCHEME`，被 `.catch` 吞掉后 `/workbench`、`/context` 静默回落占位页）改 `pathToFileURL()`，payload 的 `OMNI_ABS_PATH_RE` / `omniResolvePath` / `wsRoot` 校验补齐盘符与反斜杠（UNC 刻意不识别）；④ `prismctl-win.ps1` 三个挂死点（cmd 尾随空格使 consent 降级、计划任务里 `UserInteractive` 恒 true 导致 `Read-Host` 挂在重定向 stdin、PS 5.1 剥内层双引号使 `node -e` 静默失败）。**端到端实机验证**：交互式任务里 `install-win.ps1` → 任务主体 `acfufu/Interactive`、daemon 用真实 profile 起在 `%LOCALAPPDATA%`；`resume` 写入 `paused=false`/`optIn=true` 并重启 daemon；带 `--remote-debugging-port=0` 起 ZCode 后 daemon 日志 `app 39440 confirmed flagged (CDP answered)` → `injected payload v0.21.0#fd259597` → `pushData: quota=true … targets=1`，live renderer 真实 DOM 断言 `{version:"0.21.0", hash:"fd2595978095e24c", hud:true, themeStyle:true, hasOmni:true, hasData:true}`。顺带确认一条设计边界：**ZCode 完全没在跑时 daemon 不会冷启动它**（`daemon.mjs` 只接管已存在实例），`resume` 旧文案承诺「restarts it once」与实际不符，已改正并写进文档。**2026-12-06 人工 review 修掉「退出再打开不被接管」**（两层根因 + 一个同类横扫）：① Windows 的 `taskkill`/WM_CLOSE 因托盘隐藏**永不可能退出**（受控实验 3/3 次 25s 内均存活），改用 Windows 注销时自己发的 `WM_QUERYENDSESSION + WM_ENDSESSION`，实测无 flag 实例 **1 秒干净退出**（`windows=6 queried=1 accepted=1`）；② 该分支此前不计失败次数，退避与三次挂起都不生效，形成每 ~100s 一次的无限重试（每次都把用户窗口藏掉）；③ 同类横扫发现 `windowsProcessIsMain` 只排除 `--type=` 不够——ZCode 用自己的镜像再拉 `zcode.cjs app-server` 与每插件一个 `__zcode-plugin-host`，**都不带 `--type=`**，实测一次无参启动产生 **9 个**匹配项，daemon 取第一个可能打在子进程上（窗口毫发无损 → 重启撞单实例锁 → 永不注入），判别依据改为「命令行里是否点名 `resources\glm\zcode.cjs` 或 `__zcode-plugin-host`」（`windowsRunsBundledCli`；**第一版用「argv 之后有位置参数」判定被三套件当场打红**——用户「用 ZCode 打开文件」时主进程就是 `ZCode.exe C:\src\a.ts`）。**VM 实机回归**：带 flag 6s 注入 → 用户退出 → 无 flag 重开 → `asking pid 24408 to quit (WM_QUERYENDSESSION + WM_ENDSESSION)` → 1.3s 退出 → 2s 后重新注入，**重开到恢复共 25 秒**；`windows-runtime` 130 → **168 断言**（Red×6 + Break×1 均精准变红），`relaunch-guard` 新增 S3 覆盖「陈旧但仍新鲜的端口文件」。**第二轮实机验收又揪出两个次级缺陷**：⑥ 顺带修掉 `relaunch-guard-test` 每轮泄漏 130 个 `$TMPDIR/zprism-rgt-*` 目录（`mkdtemp` 从不删）与 `prismctl-win.ps1 close` 的同类死胡同（仍只发 WM_CLOSE）。④ Chromium 不删 `DevToolsActivePort`，重开时旧文件仍在 60s 新鲜期内 → `portFileFresh()` 放行新实例，日志实测静默 **57 秒**（正是用户报的症状本体），改为按实例启动时间与文件 mtime 比较；⑤ `Win32_Process` 普查超时被当成「应用已消失」→ 断开全部挂载并中止本轮，改为返回 `undefined`（未知）跳过本轮。文档见 [docs/WINDOWS.md](docs/WINDOWS.md)。**2026-12-07 第三轮人工 review 追加 daemon 自守护**：Windows 登录任务每次登录只触发一次，daemon 会话中途死掉（崩溃/误杀/清理）后整会话无人接管——「退出 ZCode 再进入没拉起」的实机取证正是 daemon 已死（无 node.exe，登录任务从未运行）。新增 `run-daemon-watchdog.ps1`（登录任务与手动启动同源 `-File` 启动；非零退出 3s→30s 重启、零退出不重启，对齐 systemd `Restart=on-failure`）+ 停止令牌 `daemon.stop`（uninstall/prismctl 先写令牌再杀，watchdog 尊重令牌不复活）+ daemon `mainGate` 启动单实例门（pid 文件持有者须 cmdline 验证为真 daemon 防复用误封；让路以退出码 0 避免重启自旋）。实测：强杀 daemon → 3.5s 自愈 → 接管+注入；退出→重开（无 flag）→ 恢复注入 **28 秒**；卸载不复活、状态目录被清。顺带修掉两个实机暴露缺陷：`uninstall-win.ps1` 的 `-PathType Link` 是 PS 7+ 枚举（5.1 抛异常 → 状态清理整段死代码，每次卸载静默保留 state.json/cooldown），改 ReparsePoint 属性检查；watchdog 起 node 必须重定向 stdout 到 daemon.log（否则日志面静默断流）。`windows-runtime` 168 → **195 断言**（Red×3 精准变红）；`--ci-windows` 36/36。
- **Linux Beta 运行时（2026-12-06，已实现未提交）**：新增平台胶水层 [`app/platform.mjs`](app/platform.mjs)（默认路径、主进程识别、实例归属 `lsof` / `/proc/<pid>/fd` 边界安全匹配、直启参数、通知命令、会话环境恢复），`daemon.mjs` 解耦 launchd 并新增 Linux 分支；新增 [`app/install-linux.sh`](app/install-linux.sh)（systemd user unit，`KillMode=process`，XDG autostart 兜底）、[`app/prismctl-linux`](app/prismctl-linux)（终端 opt-in 控制台）、[`app/uninstall-linux.sh`](app/uninstall-linux.sh) 与 [`app/daemon-linux.sh`](app/daemon-linux.sh)；离线新套件 `linux-runtime`（82 断言 + Break check；Linux 实机 85），`check.mjs` 新增 `--ci-linux` 与 Linux 控制脚本语法门禁。**Ubuntu 26.04 arm64 + ZCode Linux Beta 4.1.2（deb）实机已验证**：attach 注入、TERM+relaunch 注入、systemd 安装/激活/暂停/挂起/日志/卸载、daemon 重启不带走 ZCode（`KillMode=process`）、systemd 环境内 relaunch、XDG autostart 全生命周期；**登录竞态回归**——unit 早于桌面环境导入启动（daemon 无 `DISPLAY`），旧逻辑 spawn 的 Electron 直接 `Missing X server or $DISPLAY` 退出并反复 TERM 用户实例；现从 `systemctl --user show-environment` 恢复会话变量、拿不到图形会话时拒绝 TERM，实测恢复后 TERM 5137 → 重启 5732 → 注入成功（探针 `hud:true`、`visibility:visible`、957×736 真实窗口）；`--ci-linux` **34/34 全绿（115.9s）**，macOS 全量 **38/38（180.7s）**。同时修掉 macOS `lsof` 子串误判兄弟 profile（`ZCode-dev` / `ZCodePrismTest`）的归属缺陷。文档见 [docs/LINUX.md](docs/LINUX.md)。
- **`github-zcode-landscape` 吸收计划 P0–D1 已落地、V1 离线与活体只读半收口（2026-12-07，未发版）**：按切片边界分 7 次提交 `d33e542 → 1e44ecc → 232b1b9 → 360f285 → eb71cab → a093c89 → 56d19d5`，覆盖数据时效归属（P0/Q1–Q3）、字幕共享有界恢复与「提示文本即可点」的恢复入口（T1–T4）、模块级能力状态与局部清理（C1）、设置页兼容性折叠诊断与三源版本证据（C2，新模块 [`app/payload/src/19g-module-diag.js`](app/payload/src/19g-module-diag.js)）；`42734c2` 收口 D1 披露口径（出网面全清单、本地驻留生命周期、诊断脱敏边界，并修掉两处比代码更绝对的旧表述）。V1 另把浏览器侧可控时钟提为共享夹具 [`app/tools/virtual-clock.mjs`](app/tools/virtual-clock.mjs)（两组 Break check 精准变红，`hud-i18n-quota` 80 → 82、`third-party-provider` 40 → 42 断言）。**离线证据**：`check.mjs` 本机全量 41/41（boot.js 18,604 行 `#5b18862c86e782c4`）、`--ci-macos` 5/5、Red check 在 `a093c89` worktree 精准变红、13 组 Break check 复验；`Ran:` / `Not run:` 细项见 [CHANGELOG.md](CHANGELOG.md) `[Unreleased]` 同名小节与 [docs/absorption-plan-github-zcode-landscape.md](docs/absorption-plan-github-zcode-landscape.md) §V1 证据。**仍未做（需维护者授权或本机/runner）**：`--ci-linux` / `--ci-windows`、真实上游与 `zai` 家族实测——**离线 mock 全绿不等于真机一致性已验**。**活体只读半已验（2026-12-07，授权 `prismctl resume` + 只读 CDP 断言，零宿主重启）**：resume 前活体停在旧代 `#858fd06e`（`modules()` 不存在、`/health` 的 `build` 为 `null`，正是 C2 版本证据要暴露的形态），新 daemon 起后 4 秒日志 `injected payload v0.21.0#5b18862c（upgrade from 0.21.0#858fd06e）`、`targets=1` 无重复注入；三源版本一致（磁盘 `build.mjs --check` == `/health` `build.boot` == 页面自证 `__zprism.hash` == `#5b18862c86e782c4`，网关协议 `0.10.0` 属另一含义、非载荷版本）；`modules()` 真机读数 `gen 51 / 23 卡 = ready 19 · waiting 3(vial,lanes,compact) · not-applicable 1(settings) · failed 0`，必选模块无未就绪；残留核对无重复浮层、`zprism*` Shadow 宿主 0。**卡体真机直证补齐（2026-12-07，维护者自行打开原生设置页后）**：`[data-mdiag]` 真实 DOM 断言 53/53——折叠态锁定为「wrapper 恒在 + `hidden` + innerHTML 空 + 零行构建」（与离线 `settings-center-test.mjs:807` 同口径，先修掉本人把「折叠」误读成「不存在」的错断言），展开后 23 行清单 + 5 条版本证据逐行读数、`summary()` 隐私面 3,373 字符 0 路径分隔符；能力路由在设置页挂载后由 `ready 19 · not-applicable 1` 翻为 `ready 20 · not-applicable 0`，与卡片自述一致；浅色 / 360px / EN 三态改用宿主自身声明的 token 制造并加落地/活性门禁（`rgb(43,43,43)`→`rgb(255,255,255)`、深色最小对比 6.02:1 / 浅色 15.91:1、23 行全显无裁切、截图 md5 互异），另静态扫 58 条 `zp-sc-*` 色值声明 0 例字面量越界。全状态还原（折叠 / zh / prism 主题 / 动效 / 环境音 / `style` 残留归位），`zprism*` id 漂移 0。两处文案口径（23 行全「未记录原因」、底部重复顶部提示）只眼验记录、未擅改。细项见 [docs/absorption-plan-github-zcode-landscape.md](docs/absorption-plan-github-zcode-landscape.md) §V1 活体证据。
- **核心运行指标**：稳态综合 CPU ~0.55% 个核（**该数字为 `v0.13.1` 审计实测**，见 [docs/resource-usage-audit.md](docs/resource-usage-audit.md) §9.2；`v0.14.0`–`v0.21.0` 各切片未重跑性能测量，故不填新数）；离线套件与模块数的**唯一真源是代码**：套件清单跑 `node app/tools/check.mjs --list`（`check.mjs` 按 `platform` 分流 `all` / `macos` / `local-macos`，本机全量另含编排器清单校验与各 OS 的语法前置门禁，其中 5 套为 `--fast` 亚秒门禁），模块数以 `app/payload/build.mjs` 的 `MODULES` 为准（`static-ratchet-test.mjs:1121` 只守 `≥45` 下界，文档口径见 `AGENTS.md` 与 `README.md`）；本文不再硬编码总数以免漂移；色值棘轮基线 `boot.js: 23 / sandbox.js: 0 / omni-workbench.mjs: 133`。

## 快速上手与常用校验

```bash
./app/prismctl status              # 查看 daemon 状态、payload 版本与配置
./app/prismctl resume              # 激活 / kickstart daemon 触发热升级（ZCode 零重启）
./app/prismctl pause               # 暂停（daemon 留守但不触碰 app）
./app/uninstall.sh                 # 完全还原（默认保留用户 custom.css；--purge 全清）

# Linux（systemd user unit / XDG autostart；命令语义与 macOS 对齐）
./app/prismctl-linux status        # unit / daemon / app / config / state / log 一览
./app/prismctl-linux resume        # 终端确认 opt-in -> 温和重启 ZCode -> 注入
./app/uninstall-linux.sh           # 停 unit/autostart、清运行态（默认保留 custom.css）

node app/payload/build.mjs         # 修改 app/payload/src/ 后重建 boot.js
node app/tools/check.mjs --fast    # 亚秒级门禁：语法 + 构建新鲜度 + 静态棘轮 + 版本一致性
node app/tools/check.mjs           # 本机全量离线回归（自动执行当前 OS 全部离线套件）
node app/tools/check.mjs --ci-linux   # Linux CI 任务（GitHub Actions linux-fast 同款）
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
- **#4 光学试管浅色作用域眼验**：浅色作用域 DAY 配色逻辑已有断言覆盖，但尚未在真实浅色宿主环境下眼验。（2026-12-07 §V1 卡体浅色眼验把可复用方法论沉淀进 [LESSONS.md](LESSONS.md) #22：宿主 token 合并表 + 落地/活性门禁 + 深色 map no-op 忠实性校验；本项可直接沿用，但仍需真实浅色账号眼验，未清账。）
- **#5 合成 `WEBGL_lose_context` 恢复不可离线验证**：Chromium 152 上合成丢弃后 `restoreContext()` 恒无效；真实 GPU 丢失恢复 handler 已保留，仅可活体观察。
- **#7 检视台不可解媒体容器仅离线覆盖**：生产打开 `mkv`/`avi` 等不可解容器时走下载提示，目前仅离线断言过错误态文案。
- **#8 长会话作为活体套件默认假设**：新写活体 `uitest-*` 必须按长会话（timeline 虚拟化 + navigator dot 懒渲染）设计，包含滚顶预处理或环境自适应断言。

## 专题文档索引

| 文档 | 内容 |
| :--- | :--- |
| [docs/LINUX.md](docs/LINUX.md) | Linux Beta 指南：安装/激活、systemd 与 XDG autostart、平台差异、限制与排障 |
| [AGENTS.md](AGENTS.md) | Agent 唯一规则真源、红线与命令 |
| [LESSONS.md](LESSONS.md) | 动态工程错题本（≤150 行，`Seen 3×` 三级升格） |
| [docs/DECISIONS.md](docs/DECISIONS.md) | 已拍板产品/UI/架构决策账本（人类主权，不可擅自反转） |
| [docs/HOST_FACTS.md](docs/HOST_FACTS.md) | 33 条宿主实测事实、3 次事故复盘、净室边界与安全模型 |
| [docs/CUSTOM_CSS_GUIDE.md](docs/CUSTOM_CSS_GUIDE.md) | 用户 `custom.css` 稳定选择器、语义变量与配方 |
| [docs/resource-usage-audit.md](docs/resource-usage-audit.md) | 资源占用审计与 `v0.13.1` 五项优化前后实测对照 |
| [docs/cpu-starvation-lag-audit.md](docs/cpu-starvation-lag-audit.md) | 宿主机 CPU 饥饿下 ZCode 卡顿审计：`launchd` `PRI=20` 钳制遗传 + 2×2 因子实验 + V8 Profiler 热路径归因 |
| [docs/design-context-vial-session-following.md](docs/design-context-vial-session-following.md) | 上下文试管会话跟随设计方案 |
| [docs/design-subagent-telemetry.md](docs/design-subagent-telemetry.md) | 子代理遥测展示设计：C 案悬浮明细卡 + 配额耗尽预测 + 今日子代理小字（已拍板，已于 `e6ce5ac` 落地） |
| [docs/design-quota-manual-refresh.md](docs/design-quota-manual-refresh.md) | 配额手动刷新 + 按需同步设计：弹卡 ↻ + access 60s + force 穿透 + 配置键（已实现，§6 为落地表） |
| [docs/absorption-plan-agy-powertools.md](docs/absorption-plan-agy-powertools.md) | `agy-powertools` 净室吸收计划（Phase A–C + Q6 拆仓） |
| [docs/absorption-plan-zcode-statusbar.md](docs/absorption-plan-zcode-statusbar.md) | `zcode-token-usage-statusbar` 净室吸收计划（Phase 1–3 + Phase 4 预案） |
| [docs/absorption-plan-zcode-lagfix.md](docs/absorption-plan-zcode-lagfix.md) | `zcode-lagfix` 净室吸收计划（Phase 1 热路径 + Phase 2 渲染体检子卡，§2.3 为落地结果与反向验证约束） |
| [CHANGELOG.md](CHANGELOG.md) | 完整版本更新日志 |

## 环境快照

- macOS Apple Silicon arm64 · `ZCode.app 4.1.2`（Electron 44.7.0 / Chromium 152）· Node `v24.19.0` · launchd gui 域
- Linux 验证环境：Ubuntu 26.04 arm64（GNOME / Wayland）· `ZCode Linux Beta 4.1.2`（deb，`/opt/ZCode/zcode`）· Node `v24.23.0` · systemd user + XDG autostart 双模式
- launchd label：`dev.acfufu.zcode-prism` · plist：`~/Library/LaunchAgents/` · 日志：`~/Library/Logs/zcode-prism.log` · 状态：`~/Library/Application Support/zcode-prism/state.json`
- 端口 `9222` 常被本机 Chrome 占用，所有测试严格 `port=0` 随机分配
