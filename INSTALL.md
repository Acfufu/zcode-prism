# zcode-prism 安装说明（产物内）

> 本文件随发布产物分发。仓库与在线文档：<https://github.com/Acfufu/zcode-prism>。
> English TL;DR: prerequisites are Node ≥ 24 plus the ZCode desktop app; run the platform installer; verify with `prismctl doctor`; activate by running `resume` yourself; update via `update --check` and a fresh artifact. Never force-kill ZCode.

## 1. 前置

- Node.js ≥ 24（零第三方 npm 依赖，只用标准库）
- ZCode 桌面端已安装（macOS / Linux / Windows Beta）

## 2. 安装（本产物已解压）

产物是扁平树：以下命令都在解压出的顶层目录（`zcode-prism-<platform>/`）内执行。

```bash
./install.sh                                                 # macOS
bash install-linux.sh                                        # Linux
powershell -ExecutionPolicy Bypass -File install-win.ps1     # Windows
```

安装器把运行时复制到**托管目录**（macOS `~/Library/Application Support/zcode-prism/runtime`、Linux `${XDG_DATA_HOME:-~/.local/share}/zcode-prism/runtime`、Windows `%LOCALAPPDATA%\zcode-prism\runtime`）并注册守护进程；默认 `paused`，不会触碰 ZCode。解压目录里的控制脚本会自动指向托管副本，安装器最后一行还会打印托管目录内的绝对路径；解压目录删除后也可继续使用该路径。

## 3. 自检

```bash
./prismctl doctor          # 加 --json 输出机器可读结果（Linux: ./prismctl-linux；Windows: powershell -File prismctl-win.ps1 doctor）
```

退出码：`0` 正常 / `1` 警告 / `2` 失败。`paused` 未激活与「ZCode 未运行」不是失败。

## 4. 激活（必须由人亲自执行）

```bash
./prismctl resume          # Linux: ./prismctl-linux resume
                           # Windows: powershell -File prismctl-win.ps1 resume
```

首次会弹一次确认框；同意后温和重启 ZCode 并注入。拒绝则进入 30 分钟冷却，不会打断进行中的对话。

## 5. 升级

```bash
./prismctl update --check  # 只读检查最新 Release（唯一联网命令，域 api.github.com）
```

有新版时：下载新产物 → `shasum -a 256 -c SHA256SUMS` → 运行新版 install 脚本。安装器原子替换运行时并重启守护进程，保留 `config.json` 与 `custom.css`。

## 6. 卸载

```bash
./uninstall.sh             # 默认保留 custom.css；--purge 全清
```

## 7. 给 AI 助手

把仓库链接交给助手，并要求其阅读本产物内附的 `AGENT-INSTALL.md`；该合同明确禁止助手代替你执行 `resume`，并要求用 `doctor --json` 汇报安装结果。
