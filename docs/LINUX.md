# Linux 支持指南（Beta）

> 适用版本：`zcode-prism v0.21.0+` · 实测环境：Ubuntu 26.04 arm64（GNOME / Wayland）+ **ZCode Linux Beta 4.1.2**（deb）。
> macOS 仍是主目标平台；Linux 走同一套 CDP 注入载荷与只读数据面，仅平台胶水层不同（[`app/platform.mjs`](../app/platform.mjs)）。

## 1. 支持范围

| 层 | 状态 | 说明 |
| :--- | :--- | :--- |
| **产品运行时**（daemon + 注入 + HUD/试管/字幕等全部前端能力） | ✅ 已验证 | systemd user unit 与 XDG autostart 两种守护模式均通过 VM 实机验证 |
| **控制脚本**（`install-linux.sh` / `prismctl-linux` / `uninstall-linux.sh`） | ✅ 已验证 | 安装 / 激活 / 暂停 / 挂起 / 日志 / 卸载全链路 |
| **离线开发与 CI**（`node app/tools/check.mjs --ci-linux`） | ✅ 已验证 | 与 macOS / Windows 共用全部 `platform: 'all'` 跨平台离线套件（清单以 `check.mjs --list` 为唯一真源，另含语法与孤儿检测前置门禁）；平台专属套件按 OS 分流 |
| **ZCode Linux Beta 包形态** | ⚠️ deb 实测 | rpm 同路径（`/opt/ZCode/zcode`）；AppImage 需显式设 `ZPRISM_APP_PATH` |

## 2. 前置要求

- **Node.js ≥ 24**（零第三方依赖，仅标准库）。若 `node` 不在 `PATH`，用 `ZPRISM_NODE_BIN` 指定绝对路径。
- **ZCode 桌面端 Linux Beta**（deb / rpm / AppImage）。deb 安装后主程序位于 `/opt/ZCode/zcode`。
- **systemd 用户会话**（推荐）或任意支持 XDG autostart 的桌面（GNOME / KDE / XFCE…）。
- 桌面通知为 best-effort：有 `notify-send` 就推送；确认框优先 `zenity`、其次 `kdialog`，都没有时降级为「拒绝 + 终端提示」。

## 3. 安装与激活

```bash
git clone https://github.com/Acfufu/zcode-prism.git
cd zcode-prism/app

bash install-linux.sh      # 注册 systemd user unit（无 systemd 时写 XDG autostart）
./prismctl-linux resume    # 终端确认一次 -> daemon 温和重启 ZCode（带 CDP）-> 注入
```

- **默认 paused**：安装只落守护配置，绝不触碰正在运行的 ZCode；只有 `resume` 会记录人工 opt-in（`state.json` 的 `optIn`）。
- **首次激活需要一次终端确认**（TTY 内 `y`）；非交互场景（脚本/CI）显式传 `ZPRISM_ASSUME_YES=1`。拒绝则不做任何改动。
- 若 ZCode 已带调试端口运行，`resume` 直接热注入；否则 daemon 会 `SIGTERM` 一次并以 `--remote-debugging-port=0` 重新拉起（会话由宿主自行持久化）。

### 登录竞态与图形环境恢复（systemd 模式）

systemd user unit 可能在登录早期就启动，此时 `gnome-session` 尚未把 `DISPLAY` / `WAYLAND_DISPLAY` 导入 user manager，daemon 自身环境里只有 `XDG_RUNTIME_DIR`。在这种环境里直接 spawn Electron，ZCode 4.1.2 会以 `Missing X server or $DISPLAY` 立即退出——看起来就是「重启后 prism 没起来」。daemon 的处置顺序：

1. 尝试从正在运行的 ZCode `/proc/<pid>/environ` 读取会话变量。**注意**：Electron/Chromium 会把主进程标为 non-dumpable 并清空 environ，实测读到的是 0 字节，所以这一步通常为空；
2. 回退到 `systemctl --user show-environment`（桌面导入后的权威环境）；
3. 两者都拿不到 `DISPLAY` / `WAYLAND_DISPLAY` 时**拒绝 TERM**，保持用户实例不动，下一个 tick 再试；
4. 拿到后合并进 spawn env（app 环境优先于 manager 环境），再执行温和重启与注入。

XDG autostart 模式由桌面会话直接拉起，天然带完整环境。排障时看 `prismctl-linux logs`：成功会打印 `relaunch: recovered session env (...)`；若出现 `no DISPLAY/WAYLAND_DISPLAY ... not touching the app`，说明 user manager 还没导入桌面环境（等几秒或确认桌面会话正常）。

### 环境变量（按需覆盖）

| 变量 | 默认值 | 用途 |
| :--- | :--- | :--- |
| `ZPRISM_APP_PATH` | `/opt/ZCode/zcode` | ZCode 可执行文件（AppImage 指向其 `--appimage-extract` 后的二进制或包装脚本） |
| `ZPRISM_SESSION_DIR` | `${XDG_CONFIG_HOME:-~/.config}/ZCode/session` | Electron `DevToolsActivePort` 所在目录 |
| `ZPRISM_STATE_DIR` | `${XDG_STATE_HOME:-~/.local/state}/zcode-prism` | `state.json` / `cooldown` / `custom.css` / `daemon.pid` |
| `ZPRISM_CONFIG` | `app/config.json` | 运行配置路径 |
| `ZPRISM_NODE_BIN` | `command -v node` | Node 24 绝对路径（systemd unit 会固化写入） |
| `ZPRISM_SKIP_SYSTEMD` | `0` | 设为 `1` 强制走 XDG autostart 兜底 |

## 4. 常用命令

```bash
./prismctl-linux status            # unit/daemon/app/config/state/log 一览
./prismctl-linux resume            # 激活 / 热升级（终端确认 opt-in）
./prismctl-linux pause             # 暂停：停触宿主并卸载前端浮层，ZCode 不动
./prismctl-linux suspend           # 硬停：即使配置激活也完全不碰 ZCode
./prismctl-linux logs 100          # 最近 100 行 daemon 日志
./prismctl-linux config            # 打印当前 config.json

./uninstall-linux.sh               # 停守护、移除 unit/autostart、清运行态（保留 custom.css）
./uninstall-linux.sh --purge       # 连 custom.css 与状态目录一并删除
```

systemd 模式下也可直接用 `systemctl --user restart|status zcode-prism.service`；`prismctl-linux` 会自动识别当前安装模式。

## 5. 与 macOS 实现的对应关系

| 关注点 | macOS | Linux |
| :--- | :--- | :--- |
| 守护进程 | launchd LaunchAgent | systemd **user** unit（`Restart=on-failure`）+ XDG autostart 兜底 |
| 实例归属校验 | `lsof -F n` 打开文件路径（边界安全匹配） | `/proc/<pid>/fd` 符号链接扫描（同一套边界规则） |
| 主进程识别 | `comm == ZCode` | `comm == ZCode` 且 cmdline 不含 `--type=`（排除 helper） |
| 拉起宿主 | `open -a`（保 TCC 归属） | 直接 spawn `/opt/ZCode/zcode`，`cwd` 设为二进制目录 |
| 通知 / 确认 | `osascript` | `notify-send` / `zenity` / `kdialog` |
| 运行状态目录 | `~/Library/Application Support/zcode-prism` | `${XDG_STATE_HOME:-~/.local/state}/zcode-prism` |
| 日志 | `~/Library/Logs/zcode-prism.log` | `${ZPRISM_STATE_DIR}/daemon.log` |

**`KillMode=process` 是硬约束**：ZCode 由 daemon spawn 后落在同一 unit cgroup 内，默认的 control-group kill 会在重启 daemon 时把宿主一起杀掉。unit 文件由 `install-linux.sh` 生成，已固定该设置。

## 6. 文件与数据面

- **宿主零改写**：不修改 `/opt/ZCode/**`、`resources/app.asar` 或任何签名文件；卸载并重开 ZCode 即完全还原。
- **只读数据面与 macOS 一致**：`~/.zcode/v2/config.json`、`~/.zcode/cli/db/db.sqlite`（WAL 只读）。
- **会话数据**：`${XDG_CONFIG_HOME:-~/.config}/ZCode/session/DevToolsActivePort`（由 Electron 写入，daemon 只读端口号）。
- **用户样式**：`${ZPRISM_STATE_DIR}/custom.css`（Linux 下不再位于 `~/Library/...`）。
- **systemd unit**：`${XDG_CONFIG_HOME:-~/.config}/systemd/user/zcode-prism.service`。
- **autostart 条目**：`${XDG_CONFIG_HOME:-~/.config}/autostart/zcode-prism.desktop`。

## 7. 已知限制

- **`/open-with` 编辑器发现为空**：Linux 版未实现 VS Code / Cursor / Zed 的本地探测，Omni 右键菜单中的「用编辑器打开」会给出空列表；复制路径与检视台不受影响。
- **AppImage**：需自行解包或提供包装脚本，并设 `ZPRISM_APP_PATH` 指向可执行入口；daemon 以该路径直接 spawn。
- **无 GUI 确认弹窗**：Linux 端的同意语义收敛在终端（`prismctl-linux resume`）。daemon 侧的 zenity/kdialog 仅作 best-effort 提醒，缺工具时按拒绝处理（30 分钟冷却）。
- **Wayland 会话**：ZCode 4.1.2 在 Wayland 桌面默认走 XWayland，spawn 必须带 `DISPLAY`；daemon 会按上面的恢复顺序补齐，拿不到图形会话时宁可不动用户实例。XDG autostart 模式天然满足。
- **macOS 专属能力不适用**：launcher 包装器、`osascript` 对话框、TCC 麦克风归属逻辑均为 macOS-only，Linux 不提供对应入口。

## 8. 开发与 CI

```bash
node app/payload/build.mjs        # 改 payload/src 后重建 boot.js
node app/tools/check.mjs --fast   # 语法 + 构建新鲜度 + 静态棘轮 + 版本一致性
node app/tools/check.mjs --ci-linux   # Linux CI 任务：JS 语法 + 孤儿检测 + 全部 platform:'all' 套件（清单以 --list 为真源）
node app/tools/check.mjs          # 本机全量（自动按 OS 选择支持套件）
```

- 新增的 Linux 平台胶水由 [`app/tools/linux-runtime-test.mjs`](../app/tools/linux-runtime-test.mjs) 覆盖（路径解析、边界安全归属、`/proc` fd 扫描、主进程匹配、会话环境恢复、脚本语法与静态守卫，82 断言；Linux 实机额外跑 3 条真实 `/proc` 断言共 85）。
- `--ci-linux` 与 `--ci-macos` 互斥；GitHub Actions 的 `linux-fast` job 即执行前者。
- 活体调试：`ZPRISM_STATE_DIR=/tmp/zprism-state ./prismctl-linux status` 可隔离生产状态，避免污染真实运行态。

## 9. 排障

| 现象 | 排查 |
| :--- | :--- |
| `install-linux.sh` 报 node 不存在 | 设 `ZPRISM_NODE_BIN=/path/to/node24`（unit 会固化该路径） |
| daemon 起来了但 ZCode 没被重启 | 看 `prismctl-linux logs`：出现 `recovered session env` 表示已从 user manager 补回图形环境；出现 `not touching the app` 表示还没拿到 `DISPLAY`/`WAYLAND_DISPLAY`，等下一个 tick 或确认桌面会话正常 |
| `systemctl --user` 不可用 | 安装脚本自动降级 XDG autostart；也可 `ZPRISM_SKIP_SYSTEMD=1` 强制 |
| 重启 daemon 后 ZCode 被带走 | 检查 unit 是否被手改丢了 `KillMode=process` |
| 注入成功但数据为空 | 确认 `~/.zcode/cli/db/db.sqlite` 存在且当前用户可读；Linux 版 CLI 数据路径与 macOS 相同 |
| 端口被占用 / 找不到 CDP | daemon 始终用 `port=0` 随机端口，读 `DevToolsActivePort`；检查是否有旧实例占着 session 目录 |
