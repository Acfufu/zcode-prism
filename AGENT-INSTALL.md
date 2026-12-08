# AGENT-INSTALL.md — AI 助手安装合同

> **适用版本**：`v0.23.0` 起的产物直装流程。若 Release 页尚无 `v0.23.0` 产物（例如只看 `main` 源码），请改按 [README](./README.md)「方式二：git clone」执行，并跳过本文的产物步骤。
> 本文是唯一对 AI 助手生效的安装指令；人类用户请读 [README](./README.md) 或产物内 [INSTALL.md](./INSTALL.md)。

**English TL;DR (agents)** — Install for the user, never on your own behalf: (1) verify Node ≥ 24 and the ZCode desktop app; (2) download the platform artifact + `SHA256SUMS` from the latest Release, verify the checksum, extract anywhere (the artifact is a flat tree under `zcode-prism-<platform>/`); (3) run the platform installer from that top folder (it registers a PAUSED supervisor and never touches ZCode); (4) prove the result with `prismctl doctor --json` from the same folder (exit 0 required; the installer prints the managed-copy path, which keeps working after the extract folder is deleted); (5) **stop before activation** — never run any `resume`; print the resume command and hand it to the human. Never modify the ZCode bundle, never force-kill ZCode (`taskkill /F` included). Report Ran / Not run plus the raw doctor JSON.

## 0. 你的角色

你在用户的机器上安装一个**第三方** ZCode 桌面端增强套件。所有命令以用户身份执行；需要 `sudo` / 管理员权限时停止并交给用户。每一步执行前先列出将要执行的命令，用户拒绝时跳过并在汇报中注明。

## 1. 硬禁止（任何情况下不得执行）

1. **绝不运行任何 `resume` 命令**（产物顶层目录内的 `./prismctl resume`、`./prismctl-linux resume`、`prismctl-win.ps1 resume`，含托管目录中的同名副本）。激活会温和重启 ZCode 并改变其启动参数，必须由人类亲自确认执行；安装完成后只打印命令，不执行。
2. **绝不修改 ZCode 安装目录 / `app.asar` / 应用签名**；绝不写入 `~/.zcode/**`（只读数据面）。
3. **绝不强杀 ZCode**：禁止 `taskkill /F`、`kill -9` 及任何强制终止（Windows 版关窗只是隐藏到托盘，强杀会丢掉进行中的对话）。
4. 绝不推送、打 tag、创建 Release，或修改宿主浏览器数据。
5. 校验和与文件哈希不一致时立即停止，不要跳过校验继续安装。

## 2. 前置检查（只读）

- **系统**：macOS（Apple Silicon）/ Linux（deb、rpm；AppImage 需 `ZPRISM_APP_PATH`）/ Windows（x64、arm64）。
- **Node.js ≥ 24**：`node -p "process.versions.node"`。缺失或过低时给出对应指令并停止：
  - macOS：`brew install node@24`（或 nodejs.org 官方安装包）
  - Linux：发行版包管理器安装 Node 24（或 nodejs.org）
  - Windows：`winget install OpenJS.NodeJS.LTS`（或 nodejs.org）
- **ZCode 桌面端已安装**：macOS `/Applications/ZCode.app`；Linux `/opt/ZCode/zcode`；Windows `%ProgramFiles%\ZCode\ZCode.exe`。路径不同时由用户提供 `ZPRISM_APP_PATH`。

## 3. 安装（产物优先；不要 clone）

> clone 是贡献者路径（装入的是仓库 HEAD 而非已发布版本）；用户安装一律走 Release 产物。

1. 下载对应平台产物与校验文件到临时目录（版本无关直链，始终指向最新 Release）：
   - macOS：`https://github.com/Acfufu/zcode-prism/releases/latest/download/zcode-prism-macos.tar.gz`
   - Linux：`https://github.com/Acfufu/zcode-prism/releases/latest/download/zcode-prism-linux.tar.gz`
   - Windows：`https://github.com/Acfufu/zcode-prism/releases/latest/download/zcode-prism-windows.zip`
   - 校验和：`https://github.com/Acfufu/zcode-prism/releases/latest/download/SHA256SUMS`
2. 校验（不一致即停止）：
   - macOS / Linux：`shasum -a 256 -c SHA256SUMS --ignore-missing`
   - Windows：`Get-FileHash <file> -Algorithm SHA256`，与 `SHA256SUMS` 中对应行比对
3. 解压到任意临时目录。产物是扁平树：顶层目录为 `zcode-prism-<platform>/`（macOS/Linux 下 `tar xzf` 自动生成；Windows 用 `Expand-Archive` 后得到 `zcode-prism-windows\`），下一步的命令都在该顶层目录内执行。
4. 运行安装器（只注册守护进程，默认 `paused`，**不触碰 ZCode**）：
   - macOS：`./install.sh`
   - Linux：`bash install-linux.sh`
   - Windows：`powershell -ExecutionPolicy Bypass -File install-win.ps1`
5. 验收：在该顶层目录内运行 `./prismctl doctor --json`（Linux：`./prismctl-linux doctor --json`；Windows：`powershell -File prismctl-win.ps1 doctor --json`）。安装器会把运行时复制到**托管目录**并打印其中的绝对脚本路径；解压目录删除后，可用托管副本执行同样的命令。退出码 `0` 为通过；`1`（WARN）或 `2`（FAIL）时**如实转述 JSON 原文，不要自行修复或重试破坏性操作**。`paused` 未激活与「ZCode 未运行」属于正常状态（INFO），不是失败。
6. **停止**：告知用户「安装完成，但尚未激活」，附上其平台对应的 `resume` 命令（解压目录或托管目录中的控制脚本均可，二者指向同一运行时），说明运行后会弹一次确认框并温和重启 ZCode。

## 4. 汇报义务

- 已执行命令及关键输出（Ran）
- 未执行项及原因（Not run）
- `doctor --json` 的完整 JSON 与退出码
- 实际安装版本（`doctor` 输出或产物顶层目录内 `./prismctl status` 中的载荷版本）

## 5. 排障指针（只读）

- `doctor` FAIL 常见分类：supervisor 未注册 / daemon 不在 / 连续失败挂起（`suspended`）/ 载荷哈希不一致 / 端口被非主进程占用 / 产物清单缺文件。原始结论以 `doctor --json` 为准；排障步骤见 README「常见问题」。
- 用户报告激活后无效果时：先确认其已亲自执行 `resume` 并同意弹窗，再收集 `./prismctl logs 100`（产物顶层目录；Linux `./prismctl-linux logs 100`；Windows `powershell -File prismctl-win.ps1 logs 100`；脱敏后）。
