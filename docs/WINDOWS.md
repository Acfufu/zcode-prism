# Windows 支持指南（Beta）

> 适用版本：`zcode-prism v0.23.0+` · 实测环境：**Windows 11 arm64**（Parallels Desktop 27.1，Guest Tools）+ **ZCode Desktop 4.1.2 win-arm64**（NSIS 安装包）。
> macOS 仍是主目标平台；Windows 与 Linux 走同一套 CDP 注入载荷与只读数据面，仅平台胶水层不同（[`app/platform.mjs`](../app/platform.mjs)）。

## 1. 支持范围

| 层 | 状态 | 说明 |
| :--- | :--- | :--- |
| **CDP 注入通道** | ✅ 已验证 | `--remote-debugging-port=0` 被 Windows 版尊重；随机端口经 `DevToolsActivePort` 发现（`/json/version` 实测返回 `Chrome/152.0.7977.130`） |
| **产品运行时**（daemon + 注入 + HUD/试管/字幕等全部前端能力） | ✅ 注入链已验证 | 与 macOS/Linux 共用同一 `boot.js` / `sandbox.js` 载荷；平台胶水层独立。实机验证到 `install → resume → daemon 接管 → 注入 → 数据推送 → HUD 出现在真实 DOM`（见 §10）；依赖真实会话的试管卡等界面需有会话时才挂载 |
| **控制脚本**（`install-win.ps1` / `prismctl-win.ps1` / `uninstall-win.ps1`） | ✅ 已实现 | 安装 / 状态 / 暂停 / 激活 / 挂起 / 日志 / 关闭 / 卸载 |
| **离线开发与 CI**（`node app/tools/check.mjs --ci-windows`） | ✅ 已验证 | 与 macOS/Linux 共用全部 `platform: 'all'` 跨平台离线套件（清单以 `check.mjs --list` 为唯一真源）+ PowerShell 解析门禁；Windows 11 arm64 实机 **36/36 全绿**（2026-12-06 测量时点的项数） |
| **温和重启（关掉再拉起）** | ✅ 已验证 | 走 `WM_QUERYENDSESSION + WM_ENDSESSION`（`taskkill`/WM_CLOSE 在托盘模式下无效），实测 1 秒干净退出；daemon 仍绝不自动强杀，见 §6.1 |

## 2. 前置要求

- **Node.js ≥ 24**（零第三方依赖，仅标准库）。若 `node` 不在 `PATH`，用 `ZPRISM_NODE_BIN` 指定绝对路径。
- **ZCode 桌面端 Windows 版**（x64 / arm64 安装包）。默认安装到 `C:\Program Files\ZCode\ZCode.exe`。
- **PowerShell 5.1+**（Windows 10/11 自带）。控制脚本不需要管理员权限。
- 桌面通知为 best-effort：走 `WScript.Shell` COM 气泡；失败静默，永不影响 daemon。
- 确认框同样走 `WScript.Shell.Popup`；失败即视为「拒绝」，不会静默激活。

## 3. 事实（实机测得，非推断）

以下每条都在 Windows 11 arm64 + ZCode 4.1.2 上跑过：

| 事实 | 证据 |
| :--- | :--- |
| 安装路径是 `C:\Program Files\ZCode\ZCode.exe`（不是 `%LOCALAPPDATA%\Programs`） | `Test-Path 'C:\Program Files\ZCode'` → 存在；`Get-ChildItem -Filter ZCode.exe -Recurse C:\` 命中 |
| session 目录是 `%APPDATA%\ZCode\session` | `DevToolsActivePort` 实际落在 `...\AppData\Roaming\ZCode\session\DevToolsActivePort` |
| `DevToolsActivePort` 格式与 macOS/Linux 完全一致（两行：端口 + ws 路径） | 文件内容 `54137\n/devtools/browser/<uuid>` |
| `--remote-debugging-port=0` **被尊重** | 该进程启动后 `/json/version` 返回 `Chrome/152.0.7977.130`（Electron 44.7.0） |
| 主进程命令行是裸的 `"C:\Program Files\ZCode\ZCode.exe" --remote-debugging-port=0` | `Win32_Process.CommandLine`；**没有** `--type=`，**没有** `--user-data-dir=` |
| 所有子进程都带 `--type=` 与 `--user-data-dir=` | renderer/gpu-process/utility/crashpad-handler 均如此 |
| **单实例锁生效**：已有实例在跑时，带调试端口的新实例立即退出 | 第二个 `Start-Process` 的 pid 6s 后已不存在；mains 计数不变 |
| **`taskkill`（不加 `/F`）关不掉它** | 8s 后主进程仍存活——默认「关窗隐藏到托盘」把 WM_CLOSE 变成隐藏 |
| **CDP `Browser.close` 能干净关掉** | 发出后 6s 主进程消失，mains 归零 |

### 3.1 离线套件的 headless 宿主（Windows 特有）

CI 与本地离线套件用 `app/tools/find-chrome.mjs` 找浏览器。Windows 上实测出三条与 macOS/Linux 不同的行为，都已固化进代码：

| 事实 | 证据 / 处理 |
| :--- | :--- |
| 官方镜像通常**没有 Chrome**，只有 Edge | 候选列表最后回退 `msedge.exe`；GitHub `windows-latest` 与 clean 安装的 Windows 11 都是这个形状 |
| Edge **从不**把 `DevTools listening on ws://…` 打到 stderr | 试过 `--enable-logging=stderr`、`--log-level=0`、`--v=1`：stderr 只有「Edge is running elevated」这类警告，端口行始终没有。因此端口发现改为**文件优先**（`<profile>/DevToolsActivePort`，三平台格式一致）+ stderr 兜底 |
| `DevToolsActivePort` 可能出现 **EBUSY** | 浏览器正在写该文件时读取会抛 `EBUSY: resource busy or locked`；读取点已包 try/catch，由外层等待循环重试 |
| 端口文件比第一个 page target **更早**出现 | 直接 `listTargets()` 会得到空数组（实测 `no page target on cdp 61945`）。所有套件改用 `waitForPageTarget()` 轮询 |

这两点合起来是 24 个离线套件在 Windows 上的共同前提；`windows-runtime-test.mjs` 第 9 节把「没有套件再单独抠 stderr」做成了棘轮。

### 3.2 CI 的运行身份

GitHub `windows-latest` 的 job 跑在**交互式会话**里，headless Edge 正常。但用 `prlctl exec` 之类的手段从宿主往 VM 里推命令时，进程落在 **session 0 / SYSTEM**，那里 headless Edge 会以退出码 `1002` 直接死掉（stderr 全空），且 `%APPDATA%` 解析成 `systemprofile`。

要在 VM 里复现 CI，把命令挂到**登录用户的交互式计划任务**上：

```powershell
$a = New-ScheduledTaskAction -Execute 'C:\Windows\System32\cmd.exe' -Argument '/c node app\tools\check.mjs --ci-windows > C:\tmp\ci.log 2>&1'
$p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Highest
Register-ScheduledTask -TaskName 'zprism-ci' -Action $a -Principal $p -Force
Start-ScheduledTask -TaskName 'zprism-ci'
```

两个连带事实（都实际踩过）：

- `prlctl exec` 下 `$env:USERNAME` 解析成**机器账户** `HOSTNAME$`，`Register-ScheduledTask` 会以「账户名与安全 ID 无映射」直接失败。此时把用户名写死成真实账户（`-UserId acfufu`）。
- 以 SYSTEM 身份 `Register-ScheduledTask -Principal (UserId=<真实用户>)` 时，任务仍会被注册成 **SYSTEM/ServiceAccount**——服务账户无法把任务安放进别人的交互会话。想在 VM 里得到正确的任务主体，**安装本身也必须从交互式任务里发起**，而不是从宿主的 `prlctl exec`。

## 4. 安装与激活

```powershell
git clone https://github.com/Acfufu/zcode-prism.git
cd zcode-prism\app

powershell -ExecutionPolicy Bypass -File install-win.ps1
powershell -ExecutionPolicy Bypass -File prismctl-win.ps1 resume
```

- **默认 paused**：安装只注册登录任务并落守护配置，绝不触碰正在运行的 ZCode；只有 `resume` 会记录人工 opt-in（`state.json` 的 `optIn`）。
- **首次激活需要一次终端确认**；非交互场景（脚本 / CI）显式传 `ZPRISM_ASSUME_YES=1`。拒绝则不做任何改动。注意 `ZPRISM_ASSUME_YES` 会被 `.Trim()`，因为在 cmd 里 `set ZPRISM_ASSUME_YES=1 && ...` 会带上尾随空格；stdin 被重定向时 `resume` **直接报错退出**而不是挂在 `Read-Host` 上。
- 若 ZCode 已带调试端口运行，`resume` 直接热注入；若它在跑但没有调试端口，daemon 会温和关闭一次并以 `--remote-debugging-port=0` 重新拉起（会话由宿主自行持久化）。
- **ZCode 完全没在跑时，daemon 不会把它拉起来**——这是刻意的：daemon 只接管已经存在的实例，不代替用户启动应用。点一下 ZCode 图标即可，下一 tick 会自动注入。

### 守护方式：登录任务

`install-win.ps1` 优先注册 **Task Scheduler 登录任务**（`Register-ScheduledTask -AtLogOn`，延迟 20s），失败则回退到 **启动文件夹** 的 `.cmd` 包装。

为什么不是 Windows 服务：服务跑在 session 0，那里没有用户的 `%APPDATA%`、没有窗口站——ZCode 的主窗口与 `DevToolsActivePort` 都不在那儿。登录任务与 Linux 的 XDG autostart 同理，运行在交互式桌面会话内，看到的是真实用户环境。

## 5. 常用命令

| 命令 | 说明 |
| :--- | :--- |
| `prismctl-win.ps1 status` | 任务状态 + daemon pid + app 路径 + config/state/log 位置 |
| `prismctl-win.ps1 pause` | `paused=true` 并重启 daemon（ZCode 不动） |
| `prismctl-win.ps1 resume` | 终端确认 → 记录 optIn → 重启 daemon → 必要时温和重启 ZCode 一次 |
| `prismctl-win.ps1 suspend` | `paused=true` + 写 suspend 标记；daemon 完全不碰 ZCode |
| `prismctl-win.ps1 logs [n]` | tail `%LOCALAPPDATA%\zcode-prism\daemon.log`（默认 50 行） |
| `prismctl-win.ps1 config` | 打印当前 `config.json` |
| `prismctl-win.ps1 close` | 手动关 ZCode：与 daemon 同一通道（会话结束消息，实测 1 秒干净退出），打不断才回退 WM_CLOSE 并如实报告「只是隐藏到托盘了」 |
| `prismctl-win.ps1 close --force` | 显式 `taskkill /F`（**可能丢失进行中的一轮对话**） |
| `uninstall-win.ps1 [-Purge]` | 停任务、停 daemon、清运行态；默认保留 `custom.css` |

## 6. 已知限制

### 6.1 托盘陷阱与真正的退出通道（最重要的差异）

Windows 版 ZCode 默认开启 **Settings → General → Hide to tray when closing window**。后果：

- `taskkill /PID`（不带 `/F`）只发 WM_CLOSE，应用把窗口藏进托盘，**进程继续活着**。实测 3/3 次、25s 内均不退出。
- **真正可用的温和退出通道是 `WM_QUERYENDSESSION` + `WM_ENDSESSION`**（Windows 注销/关机时自己发的那对消息），Electron 会走正常退出路径（`before-quit` → `window-all-closed`，会话照常持久化）。实测**未带调试端口的实例 1 秒内干净退出**（`windows=6 queried=1 accepted=1`）。
- daemon 因此改为发这对消息，`taskkill` 仅作兜底重试；**绝不自动升级为 `/F`**——那会在用户正在跑一轮对话时硬杀进程。

> **事故记录（2026-12-06，人工 review 发现）**：早期版本在 Windows 上用 `taskkill`（WM_CLOSE）做「温和重启」。用户退出 ZCode 后从开始菜单重开（无调试端口），daemon 检测到新实例 → 发 WM_CLOSE → 窗口被藏进托盘、进程不死 → `relaunch abort: app did not exit in time` → 每 ~100s 重复一次，**注入永远不恢复**，还反复把用户的窗口藏掉。根因有两层：① 退出动词选错（WM_CLOSE 在此平台不可能退出）；② 这条分支没有计入失败次数，所以退避与挂起机制都不生效，形成无限循环。两处均已修复，并在 `windows-runtime-test.mjs` 里加了源码级棘轮守护。

**现在不需要手动干预**：退出 ZCode 再从开始菜单打开（哪怕不带任何参数），daemon 会在下一轮检测到它、发会话结束消息让它干净退出、带上 `--remote-debugging-port=0` 重新拉起。实测从重开到恢复注入约 **25 秒**（daemon 3s 轮询 + 旧实例退出 ~5s + 新实例启动与端口出现 ~7s）。`prismctl-win.ps1 close` 仍保留为手动逃生口，会如实告诉你究竟是关掉了还是只隐藏了。

### 6.2 实例归属靠可执行文件路径

Linux 用 `/proc/<pid>/fd` 判断「这个进程是否打开着本 daemon 的 userData 目录」，macOS 用 `lsof`。Windows 对非提权进程不暴露打开文件列表，所以归属判定改为：

1. 命令行里显式带 `--user-data-dir=` 的，按目录边界比对（测试 profile 走这条）；
2. 否则按 `ExecutablePath` 与 `ZPRISM_APP_PATH` 比对。

**主进程判别不能只看 `--type=`**：ZCode 会用自己的镜像再拉起一套 CLI 运行时（`ZCode.exe …\resources\glm\zcode.cjs app-server --stdio`，以及每个 MCP 插件一个 `__zcode-plugin-host <server.mjs>`），这些进程**不带** `--type=`。实测一次无参数启动会产生 **9 个** `--type=` 规则认为是「主进程」的匹配项。判别依据是**它们显式点名的 CLI 入口**：命令行里出现 `resources\glm\zcode.cjs` 或 `__zcode-plugin-host` 的就不是窗口主进程（`windowsRunsBundledCli`）。

> 不要用「argv 之后有位置参数」当判别依据：用户「用 ZCode 打开某文件」时主进程就是 `ZCode.exe C:\src\a.ts`，那样会把所有打开文件的实例判成非主进程（离线套件的 mock 也是 `ZCode.exe <script.js>` 起的，第一次尝试正是这样把三个套件打红的）。

判错的后果很隐蔽：TERM 打到 `app-server` 子进程上，用户的窗口毫发无损，随后的重启又撞上单实例锁，于是永远注不进去。

副作用：**同一台机器上两个用同一份 `ZCode.exe` 安装、只靠不同 profile 目录区分的实例，daemon 无法区分**。生产场景下不会出现（单实例锁已经挡住了），但如果你手搓多 profile 调试，请在启动参数里显式带上 `--user-data-dir=`。

### 6.3 `/open-with` 在 Windows 上不可用

`resolveOpenWithEntries()` 对非 darwin 平台直接返回 `[]`（原本就是如此，与 Windows 移植无关）。检视台里的「用编辑器打开」菜单在 Windows 上是空的。

### 6.4 其余

- 登录任务启动的 daemon 与手跑的 daemon 不能并存（共用 pid 文件与 state），`prismctl-win.ps1` 会先停再起。
- 关机 / 重启不做特殊处理：任务在下次登录时自动拉起，与 Linux 的 `WantedBy=default.target` 等价。

## 7. 环境变量（按需覆盖）

| 变量 | 默认值 | 用途 |
| :--- | :--- | :--- |
| `ZPRISM_APP_PATH` | `%ProgramFiles%\ZCode\ZCode.exe` | ZCode 可执行文件 |
| `ZPRISM_SESSION_DIR` | `%APPDATA%\ZCode\session` | Electron `DevToolsActivePort` 所在目录 |
| `ZPRISM_STATE_DIR` | `%LOCALAPPDATA%\zcode-prism` | `state.json` / `cooldown` / `custom.css` / `daemon.pid` / `daemon.log` |
| `ZPRISM_CONFIG` | `app\config.json` | 运行配置路径 |
| `ZPRISM_NODE_BIN` | `Get-Command node` | Node 24 绝对路径（登录任务会固化写入） |
| `ZPRISM_ASSUME_YES` | `0` | 设为 `1` 跳过 `resume` 的终端确认 |

state 目录刻意选 `%LOCALAPPDATA%` 而不是 `%APPDATA%`：漫游配置会让同一份 pid / cooldown 跟着用户跑到另一台机器，两个 daemon 抢同一个状态文件。

## 8. 开发与 CI

```powershell
# 全量离线（Windows 上自动只跑跨平台套件）
node app\tools\check.mjs

# CI 同款（JS 语法 + 孤儿检测 + 32 套跨平台套件 + PowerShell 解析门禁）
node app\tools\check.mjs --ci-windows

# 单跑 Windows 平台胶水套件
node app\tools\check.mjs --suite windows-runtime
```

`windows-runtime-test.mjs`（195 断言）覆盖：路径默认值（含 macOS/Linux 不回归）、反斜杠与大小写无关的边界包含、主进程判别（`--type=` **加**「命令行里是否点名了 `resources\glm\zcode.cjs` / `__zcode-plugin-host`」——那是同镜像 CLI 子进程的判别依据，且**必须**放行「打开文件」的主进程）、`--user-data-dir=` 归属解析、`ConvertTo-Json` 单对象/空/非法三种形状、`taskkill` 无 `/F` 与 `/F` 的规格、会话结束消息脚本（`0x0011` 门控 → `0x0016`、结果解析、无输出按拒绝处理）、「关闭请求打不断要计失败」与「启动失败同样要计失败」两条源码守卫、三个 PowerShell 脚本的必要不变量（含 consent 环境变量 `.Trim()` / `IsInputRedirected` / `Invoke-NodeScript` 的 `$LASTEXITCODE` 断言 / 交互式用户解析），以及 §3.1 那套 headless 端口发现规则（文件优先、半写文件、越界端口，外加「没有套件再用 stderr 单抠端口」与「产品侧动态 import 不得直接吃文件路径」两条棘轮）；再加上「普查失败 ≠ 应用消失」（`undefined` vs `null`，含 tick 与 TOCTOU 两处）与「端口文件新鲜期不得屏蔽比它更新的实例」（`portFileFresh(app)` + `pidStartMs`）两组源码守卫；`prismctl-win.ps1` close 也走会话结束通道且与 daemon 共用同一份脚本生成器、并按同一套 `--type=`/CLI/plugin-host 规则过滤候选进程；以及 §10.2 那组 watchdog 守卫（while 永续循环、零退出不重启/非零退出重启、`daemon.stop` 令牌、install/prismctl/uninstall 三脚本同源 `-File` 启动与令牌协议、daemon `mainGate` 单实例门）与「PS 5.1 兼容」（禁 `-PathType Link`，须 ReparsePoint 属性检查）。

Windows 11 arm64 实机 `--ci-windows` **36/36 全绿（0 失败；判别式返工后复跑 351.87s）**。

GitHub Actions 的 `windows-fast` job 跑同一套（`windows-latest` + Edge 作为 CDP 宿主），并与 `linux-fast`、`macos-guard` 一起构成发版前的三重门禁。

## 9. 排障

| 现象 | 排查 |
| :--- | :--- |
| `prismctl-win.ps1 status` 显示 daemon not running | 看 `%LOCALAPPDATA%\zcode-prism\daemon.log`；常见是 `node` 版本 < 24 或路径含空格未加引号 |
| daemon 日志出现 `app did not exit in time` | 会话结束消息也被拒（少见：应用无窗口，或被别的机制拦截）。daemon 会计入失败并退避，三次后挂起；手动退出 ZCode 或跑 `prismctl-win.ps1 close --force` |
| 日志出现 `Win32_Process query failed` | PowerShell 被策略禁用或 `Get-CimInstance` 不可用；daemon 会当作「没找到 app」继续重试 |
| 注入成功但 HUD 不出现 | 确认 ZCode 是**当前登录会话**里启动的（服务 / 其他会话启动的实例窗口在别处） |
| `--ci-windows` 报某套件失败 | 先单跑：`node app\tools\check.mjs --suite <id> --bail`；Windows 专属问题优先怀疑路径分隔符与文件名非法字符 |

## 10. 端到端实机验收记录（2026-12-06）

完整链路在一台 Windows 11 arm64（Parallels）上跑通，全程只读 CDP：

| 步骤 | 实际观测 |
| :--- | :--- |
| `install-win.ps1`（从**交互式**计划任务发起） | `installed (scheduled logon task): ZCodePrism`；任务主体 `acfufu` / `LogonType Interactive`；daemon 起在真实用户 profile 下 |
| `prismctl-win.ps1 resume`（`ZPRISM_ASSUME_YES=1`） | 写入 `paused=false` / `optIn=true` 到 `config.json` / `state.json`，daemon 以新配置重启 |
| 手动带 `--remote-debugging-port=0` 启动 ZCode 4.1.2 | `%APPDATA%\ZCode\session\DevToolsActivePort` 出现，端口 65342 |
| daemon 接管 | 日志 `app 39440 confirmed flagged (CDP answered)` |
| 载荷注入 | 日志 `injected payload v0.21.0#fd259597 into target A24EB82A…` |
| 数据面推送 | 日志 `pushData: quota=true reset=0 usage=true ctx[global=empty] targets=1` |
| 渲染层真实 DOM 断言 | `{version:"0.21.0", hash:"fd2595978095e24c", hud:true, themeStyle:true, hasOmni:true, hasData:true}`；HUD 文本 `◆PRISM⚙–TODAY in 0 · out 0 … sync 25s ago` |

`vial:false` 是当时的正确值——VM 里没有打开的会话，试管卡只在会话视图挂载。

### 10.1 退出再打开（2026-12-06 修复后复测）

用户最常见的路径是「从托盘退出 ZCode，过一会儿从开始菜单重新打开」——重开的实例**不带** `--remote-debugging-port=0`。修复后的实测时间线（daemon 日志原样）：

```
15:01:30  用户从开始菜单重开（无 flag）                                 ← 新实例出现
15:01:40  relaunch: asking pid 16884 to quit (WM_QUERYENDSESSION + WM_ENDSESSION)
15:01:45  relaunch: starting app with --remote-debugging-port=0         ← 旧实例 5s 干净退出
15:01:46  app 17684 confirmed flagged (CDP answered); relaunch guard armed
15:01:52  injected payload v0.21.0#fd259597 into target EEBABD67…       ← 恢复注入
```

**从重开到恢复注入 25 秒**（重开 → 10s 后 daemon 发起会话结束 → 5s 退出 → 新实例启动 → 6s 注入）。修复前同一场景是每 ~100s 发一次无效的 WM_CLOSE、注入永不恢复。

> **同日第二轮实测暴露的两个次级缺陷**（首轮被 15 秒这个数字掩盖了）：① Chromium **不会删除** `DevToolsActivePort`，干净退出后文件连同旧端口留在原处；用户重开时它还在 60s「新鲜期」内，`portFileFresh()` 于是把**刚启动的新实例**也放行——日志实测 `app gone` 到下一次动作之间静默 **57 秒**。修法是拿实例启动时间与文件 mtime 比较：比文件更新的实例一定不是写它的那个，必须照常探测（`portFileFresh(app)` + `pidStartMs`）。② `Win32_Process` 普查超时被当成「应用已消失」，于是断开全部挂载、清空 confirmed 守卫，再以 `pid N is no longer the managed instance` 中止本轮。现在普查失败返回 `undefined`（未知）而不是 `null`（不存在），tick 直接跳过本轮，TOCTOU 守卫也拒绝在这种状态下动手。

**顺带确认的设计边界**：ZCode 完全没在跑时 daemon **不会**冷启动它（`daemon.mjs` 里 `if (!app) { … return; }`），只接管已存在的实例。`resume` 早期文案承诺「restarts it once」与该行为不符，已改正为「下一次启动 ZCode 时接管」。

### 10.2 daemon 自守护（watchdog，2026-12-07）

macOS 有 launchd `KeepAlive`、Linux 有 systemd `Restart=on-failure`；Windows 登录任务**每次登录只触发一次**，daemon 一旦在会话中途死掉（崩溃、误杀、清理脚本），整个会话就再无人接管——人工 review 的「退出 ZCode 再进入没有拉起」实测正是这个：daemon 已死（无 node.exe），用户重开自然无人响应。

修复（`run-daemon-watchdog.ps1`）：登录任务与手动启动现在都拉起这个自守护外层循环——node 非零退出（崩溃）3s 后重启、之后每次 30s；零退出（SIGTERM 型关停/卸载/「已有 daemon 在跑」）不再重启。配合两处协议：

- **停止令牌 `daemon.stop`**：`uninstall` / `prismctl pause|suspend` 先写令牌再杀进程，watchdog 尊重令牌不复活；`install` / `resume` 启动时清令牌。
- **daemon 启动单实例门**（`mainGate`）：读 `daemon.pid`，活着的持有者若是真 daemon（Windows 普查 cmdline 验证，防 pid 复用误封）就以退出码 0 让路——watchdog 重启与登录任务叠在手动启动上时不会双 daemon 双注入。

实测（Win11 arm64，全部经交互任务驱动）：强杀 daemon → **3.5s 后同一 watchdog 拉起新 daemon** → 自动确认接管 flagged 实例并注入；退出 ZCode → 开始菜单重开（无 flag）→ 会话结束 → 带 flag 拉起 → 注入，重开到恢复 **28 秒**；卸载后 daemon 不复活、状态目录被清。

> **顺带修掉的 PS 5.1 兼容缺陷**：`uninstall-win.ps1` 用了 `-PathType Link`（PS 7+ 枚举，5.1 直接抛 `ParameterBindingException`），状态清理整段是死代码——每次卸载都静默保留 `state.json`/`cooldown`。改用 `ReparsePoint` 属性位检查（5.1 安全等价）。另：watchdog 起 node 时必须 `-RedirectStandardOutput daemon.log`，否则 daemon 的 console.log 全部流入被丢弃的控制台句柄，日志面看似停在几十分钟前（VM 实测踩中）。
