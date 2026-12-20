<p align="center">
  <img src="./assets/logo.svg" width="96" height="96" alt="zcode-prism logo" />
</p>

<h1 align="center">zcode-prism</h1>

<p align="center">
  <strong>ZCode 桌面端（Electron）净室光学增强、只读配额与缓存遥测、Omni 文件检视与思考字幕套件</strong>
</p>

<p align="center">
  基于公开 Chrome DevTools Protocol（CDP）与本地 <code>127.0.0.1</code> 网关构建 · 零 npm 依赖 · 零磁盘篡改 · 支持秒级无损卸载
</p>

<p align="center">
  <a href="https://acfufu.github.io/zcode-prism/">在线文档</a> ·
  <a href="./README.md"><b>简体中文</b></a> ·
  <a href="./README.en.md">English</a> ·
  <a href="./CHANGELOG.md">更新日志</a> ·
  <a href="./ROADMAP.md">路线图</a> ·
  <a href="./CONTRIBUTING.md">贡献指南</a> ·
  <a href="./SECURITY.md">安全策略</a> ·
  <a href="./HANDOFF.md">工程交接</a> ·
  <a href="https://github.com/Acfufu/zcode-prism/discussions">社区讨论</a> ·
  <a href="https://github.com/Acfufu/zcode-prism/issues">问题反馈</a>
</p>

<p align="center">
  <a href="https://github.com/Acfufu/zcode-prism/releases"><img src="https://img.shields.io/badge/Version-0.26.0-0f172a?style=flat-square&logo=semver" alt="Version 0.26.0" /></a>
  <img src="https://img.shields.io/badge/Checks-43%20Offline%20Suites-0d9488?style=flat-square" alt="43 Offline Checks" />
  <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Linux%20%7C%20Windows%20(Beta)-222?style=flat-square&logo=linux&logoColor=white" alt="Platform macOS | Linux | Windows Beta" />
  <img src="https://img.shields.io/badge/Runtime-Node.js%2024%2B%20(Zero%20Deps)-15803d?style=flat-square&logo=node.js" alt="Zero Dependencies" />
  <a href="https://github.com/Acfufu/zcode-prism/actions"><img src="https://img.shields.io/github/actions/workflow/status/Acfufu/zcode-prism/ci.yml?branch=main&style=flat-square&label=CI" alt="CI Status" /></a>
  <a href="https://acfufu.github.io/zcode-prism/"><img src="https://img.shields.io/badge/Docs-Online-7c3aed?style=flat-square&logo=astro&logoColor=white" alt="Online Documentation" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-1d4ed8?style=flat-square" alt="GPL-3.0 License" /></a>
</p>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/screenshots/hero-dark.webp" />
  <source media="(prefers-color-scheme: light)" srcset="./assets/screenshots/hero-light.webp" />
  <img src="./assets/screenshots/hero-dark.webp" width="100%" alt="zcode-prism (v0.26.0) — 暗/亮双通道主题、WebGL2 上下文试管、缓存断崖诊断、双语思考字幕与光学输入框动态演示" />
</picture>

<p align="center">
  <sub>以上画面由离线渲染舞台 <a href="./poc/showcase-stage"><code>poc/showcase-stage</code></a> 直接运行本仓库真实前端源码（<code>app/payload/boot.js</code> 与 <code>app/omni-workbench.mjs</code>）逐帧录制，示例工作区（<code>lumen-atelier</code>）与对话内容均为虚构。</sub>
</p>

<details>
<summary><b>目录</b></summary>

- [zcode-prism 是什么？](#zcode-prism-是什么)
- [核心特性](#核心特性)
- [视觉全景](#视觉全景)
- [原生 ZCode vs. `zcode-prism` 对比](#原生-zcode-vs-zcode-prism-对比)
- [快速上手](#快速上手)
- [让你的 AI 助手帮你安装与排障](#让你的-ai-助手帮你安装与排障)
- [隐私与安全边界](#隐私与安全边界)
- [配置速查与二次开发](#配置速查与二次开发)
- [仓库目录结构](#仓库目录结构)
- [常见问题（FAQ）](#常见问题faq)
- [净室声明、非官方免责声明与致谢](#净室声明非官方免责声明与致谢)
- [许可证与引用](#许可证与引用)

</details>

---

## zcode-prism 是什么？

**zcode-prism (`v0.26.0`)** 是一套专为 **ZCode 桌面端（Electron）** 设计的净室（Clean-Room）前端与遥测增强套件，主目标为 **macOS（Apple Silicon）**，并提供 **Linux Beta**（deb 已随 `ZCode Linux Beta 4.1.2` 实机验证；rpm 同路径，AppImage 需设 `ZPRISM_APP_PATH`）与 **Windows Beta**（x64 / arm64 安装包，已在 Windows 11 arm64 + `ZCode 4.1.2` 实机验证 CDP 注入链）运行时，涵盖暗/亮双通道主题与原生设置控制中心、双轴字体覆写、WebGL2 上下文试管、**缓存命中率页签与断崖归因**、**`/compact` 自动压缩边界与历史面板**、**子代理明细抽屉**、**第三方 API Key 悬浮配额卡**、**上下文审计与 `/context` 检视台**、**会话速率泳道与 TPS 仪表盘**、思考字幕（含通道诊断与触发双档）以及 Omni 沙盒检视台。

与传统通过解包 `app.asar` 或 Hook 二进制的破解补丁不同，`zcode-prism` 始终遵守 **零 npm 依赖、零磁盘篡改、最小只读权限** 三项硬约束：

1. **宿主磁盘零改写**：不修改 `ZCode.app`、`app.asar`、签名或任何扩展包；退出并 `./app/uninstall.sh` 后，重新打开 ZCode 即 100% 还原官方原生状态。
2. **只读数据面**：仅以只读方式读取本地 `~/.zcode/v2/config.json` 与 `~/.zcode/cli/db/db.sqlite`（SQLite WAL 增量探测），严禁触碰任何套餐额度核销或写接口。
3. **沙盒化运行时**：全部增强通过常驻守护进程（macOS `launchd` / Linux systemd user unit）经由 loopback `127.0.0.1` 随机端口的 **Chrome DevTools Protocol（CDP）** 注入渲染层，本地 Omni 网关以 `32-byte` 一次性令牌 + `Host` 钉死（防止 DNS Rebinding）保护。

---

## 核心特性

### 1. 暗/亮独立双通道主题与原生设置中心
- **3 套光学主题 × 暗/亮双作用域**：内置 `Prism（棱镜）`、`Forest（松岚）` 与 `Ember（琥珀）`，通过 `scopes.dark` 与 `scopes.light` 独立指定，监听宿主根节点类切换自动跟随，无需手动切换。
- **MCP 沙盒全同调**：向 `zcode-sandbox://plugin-*` OOPIF 隔离 iframe 同步注入轻量主题样式，消除内置插件弹窗主题撕裂。
- **原生外观设置中心**：直接寄生于 ZCode 原生设置页外观卡片上方（`PRISM v0.26.0`），提供 **6 个页签**（外观 / 光效 / 功能模块 / 思考字幕 / 配置与关于 / 全部）、**3 个一键场景预设**（完整光效 / 专注编码 / 静默省电）、**25 项即时控制**（含 7 键类型白名单桥接 `config.json` 与 24 键导出/导入白名单）、正文与代码双轴字体覆写（自动保留 KaTeX 公式排版），以及 JSON 导入/导出/恢复默认；`config` 分组内另挂**默认折叠的「渲染性能按需体检」子卡**——武装后切回对话自动采 10 秒帧间隔、长帧与 LoAF 归因三桶，折叠 / 展开 / 已武装三态实测 0 rAF、0 观察器、0 定时器。
- **模块级兼容性与版本证据**：同一 `config` 分组内另挂**默认折叠的「模块能力检查」子卡**——读取注入层自身的 23 个模块运行态（就绪 / 等待 / 降级 / 失败 / 不适用），某个模块抛错只隔离该模块并给出可复制的脱敏摘要，其余功能继续运行；卡内三行版本证据分别来自「活页自证」`PRISM_VERSION + #BOOT_HASH`、daemon 声称的下一次注入构建、以及网关协议版本，三者不一致时如实标注而不是择一冒充。折叠态零构建、零定时器、零观察者。
- **`custom.css` TOCTOU 安全热重载**：通过 `O_NOFOLLOW` + `dev:ino` 双重校验读取用户 `~/Library/Application Support/zcode-prism/custom.css`（上限 `256 KB`），秒级热注入宿主与沙盒且在卸载时默认保留。

### 2. Coding Plan 配额、缓存命中率与 `/compact` 自动压缩遥测
- **悬浮配额 HUD & 宝石胶囊**：实时显示 **5 小时 / 每周 / MCP 今日** 窗口配额，悬停提示重置倒计时、估算耗尽/重置余量（`充裕` vs `偏紧`）与今日 Token / 缓存 / 子代理分类账；支持拖拽定位、折叠为棱镜微标胶囊、一键切换置顶图层与 `跟随系统 / 中文 / EN` 双语界面。
- **Tier-C WebGL2 1M 上下文实体试管**：工具条常态停靠胶囊（实时展示上下文水位、生成速率与缓存命中率），点击展开 **WebGL2 动态液面试管浮层**（附指针/倾斜液面波纹与阈值刻度线）：
  - **上下文拆解**：区分对话消息、系统工具与 MCP 工具各自占比。
  - **趋势页签 & 子代理抽屉**：展示近期吞吐 `tok/s` 与首字延迟 `TTFT` 迷你折线，并支持点开按 Token / 速度 / 最高水位排序的 **子代理明细卡**（`#zprism-subagent-card`）。
  - **缓存页签 & 异常归因**：SVG 缓存命中率曲线自动标注 `缓存归零（99→0%）`、`切模型重预热` 与间隔断点事件。
  - **`/compact` 压缩边界与历史面板**：从宿主 compaction 记录读取只读 `autoCompactThreshold`，支持设置 `80% / 90% / 95% / off` 纯视觉阈值预警线，并回溯单会话压缩前后 Token 差额与触发耗时。
  - **上下文审计与 `/context` 检视台**：构成拆解升级为「系统 + 工具 schema / 注入 / 消息 / 工具 IO」四桶（tail 缺口另计第 5 桶），堆叠微卡给出未用工具的每轮 Token 浪费与会话注入时间线；Omni 检视台新增 `/context` 页——步骤账本、总量 / 增量趋势柱、正文替换块 Diff 与会话级事件流。
  - **会话速率泳道与 TPS 仪表盘**：HUD 常驻行头展开 24h 会话池，生成中泳道显示实时 `tok/s`、迷你曲线与 swarm 折叠，详情窗格给末段大字号速率、统计卡与可悬停的近期曲线。
- **第三方 API Key / 异地账号自适应**：检测到当前使用自定义 API Key 或非 Coding Plan 通道时，HUD 与试管自动切换为 **今日用量流水 + 悬浮后台 Coding Plan 配额卡**（B+ 融合布局）。
- **模型峰谷倍率与思考强度桥接**：模型选择面板自动注入 Coding Plan 各时段倍率徽标（`0.20×`–`1.00×`），HUD 同步桥接原生 `思考强度（^T）` 调节与实时读数。

### 3. 思考过程双语字幕、Omni 文件检视台与工作区增强
- **思考字幕翻译引擎**：四遍 Markdown 掩码保护代码块与行内路径，`MT`（GTX POST）与可选 `GLM` 双引擎，支持 **流式实时字幕** 与 **展开即译全量面板**（含 `64 KB` 尾部缓冲与热切换无损回卷）两种触发模式，内置只读 `/health` 连通性探测与脱敏诊断面板。
- **字幕断流的有界恢复**：上游一次断连不会吃掉后续流——共享有界恢复预算（退避重试 + 同一轮次归属）与网关准入，耗尽态的**提示文本本身即为可点 / 可聚焦的重试入口**，与「思考字幕」页签诊断卡内的按钮共用同一个重试动作（同一轮次标识，重复点击幂等），不会新增常驻控件。
- **CSS Highlights 零 DOM 篡改文件超链**：基于浏览器原生 `CSS.highlights` 识别对话气泡与工作流中的 `file:line:col` 路径和 URL（不插 `<a>` / `<span>` 标签，零干扰 React Diff 与选中复制），右键即开 **Omni 原生菜单**：悬浮检视台、复制绝对路径、转为 `@引用`、访达定位或精准跳行直达 **VS Code / Cursor / Zed / Antigravity / iTerm**。
- **Omni 沙盒检视台**：支持 CSV/TSV/JSONL 冻结表头可排序表格、PDF 双页对照、音频波形预览、视频逐帧步进、字体瀑布流与沙盒隔离 HTML 预览。
- **长对话导航与虚拟滚动突围**：自动提取用户提问生成可检索 **会话大纲浮层**；利用持久化会话锚点突破虚拟列表滚动限制，一键跳回已卸载的历史轮次；`<diffs-container>` Open Shadow DOM 代码块支持吸顶工具条与一键折叠。

### 4. 输入框光学堆叠与日常工作流护航
- **三层同源光学叠层**：生成期间驱动 **WebGL2 SDF 工作流光（Beam）** + 跟随鼠标高光的 **棱镜边框（Prism Rim）** + 可控透明预算的 **持久同源底光（Aura）**，并受 P2 动效等级（`完整 / 克制 / 关闭`，对应 `full / subtle / off`）与环境光强（`0% / 35% / 70% / 100%`）统一约束。
- **后台未读提醒 & 草稿守护**：ZCode 后台完成输出时标签页标题自动显示未读计数 `(N)`；可选安装 macOS 直启包装器（`./app/prismctl launcher install`），保障带 `--remote-debugging-port` 启动与重启草稿无感留存。

---

## 视觉全景

> 本节全部画面均由离线渲染舞台 [`poc/showcase-stage`](./poc/showcase-stage) 运行本仓库真实前端源码渲染；示例工作区（`lumen-atelier`）与全部数值均为虚构演示夹具。

### 三套光学主题 × 暗/亮双通道自切换

`scopes.dark` 与 `scopes.light` 彼此独立持久化；通过观察宿主根元素暗/亮类自动无缝切换 `Prism（棱镜）`、`Forest（松岚）` 与 `Ember（琥珀）`，所有浮层与 MCP 插件沙盒同步着墨。

![zcode-prism 三套主题暗亮双通道视觉对比](./assets/screenshots/themes.webp)

### Tier-C 上下文实体试管、缓存命中率曲线与 `/compact` 压缩面板

WebGL2 物理液面试管内置上下文来源拆解、吞吐/首字延迟走势、按指标排序的 **子代理明细卡**、**缓存命中率异常归因曲线**，以及只读联动宿主阈值的 **`/compact` 自动压缩边界与历史面板**。

![zcode-prism Tier-C 上下文试管与遥测洞察面板](./assets/screenshots/vial-telemetry.webp)

### 会话速率泳道、TPS 仪表盘与悬停读数

HUD 泳道头常驻展开 24h 会话池与 4 枚统计胶囊，生成中泳道给末段 `t/s` 与子代理遥测抽屉；分段曲线支持光标十字线悬停读数，与泳道逐段对照。

![zcode-prism 会话速率泳道、TPS 仪表盘与分段曲线悬停读数](./assets/screenshots/speed-telemetry.webp)

### Omni 文件检视台、会话大纲与双语思考字幕

零 DOM 篡改 `CSS.highlights` 识别文件与 URL，右键精准跳行编辑器或在内置 Omni 检视台直接打开冻结表头 CSV/TSV 数据表、PDF、音视频与字体预览；搭配折叠大纲与双语流式思考字幕。

![zcode-prism Omni 检视台、会话大纲与双语思考字幕](./assets/screenshots/workbench-omni-thought.webp)

### 宿主外观原生设置中心、输入框光学堆叠与峰谷倍率

原生宿主外观页嵌入 `6` 页签设置中心（一键切换 `完整光效 / 专注编码 / 静默省电` 与字体两轴覆写），搭配输入框三层光学动效及模型面板 Coding Plan 峰谷倍率徽标。

![zcode-prism 原生设置中心与输入框光学堆叠](./assets/screenshots/settings-optics.webp)

---

## 原生 ZCode vs. `zcode-prism` 对比

| 能力维度 | 原生 ZCode Desktop | 安装 `zcode-prism` 之后 |
| :--- | :--- | :--- |
| **主题与字体** | 仅自带固定浅/深色配色 | **3 套光学主题 × 暗/亮独立记忆**、字体两轴覆写、`custom.css` 热重载、MCP 沙盒全同调 |
| **额度与缓存观测** | 需打开网页后台手动查看 | **5h / 周 / MCP 配额 + 重置速率预测**、模型**峰谷倍率**、**缓存断崖诊断**与 **`/compact` 阈值历史** |
| **上下文与子代理** | 仅有限状态数字展示 | **WebGL2 物理液体试管**、上下文三分拆解、TPS / TTFT 趋势曲线、**子代理开销明细排序抽屉** |
| **思考过程阅读** | 纯英文滚动行 / 长折叠块 | **实时中英双语/沉浸字幕**（4 遍 Markdown 掩码、MT/GLM 双引擎、展开全量面板与通道自检） |
| **路径与文件预览** | 依赖手工复制路径切换软件 | **零 DOM 篡改高亮 + 右键直跳编辑器精确行号** + 内置表格 / 媒体 / 字体 / HTML 沙盒检视台 |
| **系统入侵性** | — | **零文件修改**，`app.asar` 与官网签名完好无损，`./app/uninstall.sh` 重启即还原 |

---

## 快速上手

### 运行环境要求

| 依赖项 | 最低要求 | 说明 |
| :--- | :--- | :--- |
| **操作系统** | macOS（Apple Silicon，主目标）/ Linux（Beta）/ Windows（Beta） | macOS 走 `launchd`；Linux 走 systemd user unit（无 systemd 时 XDG autostart，见 [docs/LINUX.md](./docs/LINUX.md)）；Windows 走 Task Scheduler 登录任务（见 [docs/WINDOWS.md](./docs/WINDOWS.md)） |
| **宿主软件** | ZCode Desktop（Electron） | macOS 实测基线：`ZCode 4.2.0.11320`（Electron 44.7.0 / Chromium 152.0.7977.130；`4.0.0`–`4.1.2` 同链已验证）；Linux 实测基线：`ZCode Linux Beta 4.1.2`（deb）；Windows 实测基线：`ZCode 4.1.2 win-arm64`（NSIS） |
| **Node.js** | `>= 24.0.0`（支持 ESM） | 零第三方 npm 依赖，实测基线 `Node v24.19.0` |
| **可选凭证（GLM 翻译）** | `~/.zcode/v2/config.json` | 思考字幕默认 `off`；仅当手动开启并切换 `GLM` 引擎时按需读取本地 Coding Plan API Key（无需额外环境变量） |

### 方式一：产物直装（自 `v0.23.0` 起）

> **状态**：发布产物自 `v0.23.0` 起提供（CI 打包 `zcode-prism-{macos,linux,windows}` + `SHA256SUMS`）；在此之前请使用下方「方式二：git clone」。

```bash
# macOS（Linux 同理：把 macos 换成 linux，改跑 bash install-linux.sh）
curl -fLO https://github.com/Acfufu/zcode-prism/releases/latest/download/zcode-prism-macos.tar.gz
curl -fLO https://github.com/Acfufu/zcode-prism/releases/latest/download/SHA256SUMS
shasum -a 256 -c SHA256SUMS --ignore-missing
tar xzf zcode-prism-macos.tar.gz && cd zcode-prism-macos
./install.sh
./prismctl doctor        # 自检：0 通过 / 1 警告 / 2 失败
# 然后由你亲自运行：./prismctl resume
```

```powershell
# Windows
curl.exe -fLO https://github.com/Acfufu/zcode-prism/releases/latest/download/zcode-prism-windows.zip
curl.exe -fLO https://github.com/Acfufu/zcode-prism/releases/latest/download/SHA256SUMS
Get-FileHash zcode-prism-windows.zip -Algorithm SHA256   # 与 SHA256SUMS 中对应行比对
Expand-Archive zcode-prism-windows.zip -DestinationPath .
cd zcode-prism-windows
powershell -ExecutionPolicy Bypass -File install-win.ps1
powershell -File prismctl-win.ps1 doctor
# 然后由你亲自运行：powershell -File prismctl-win.ps1 resume
```

产物是**扁平树**（`zcode-prism-<platform>/` 顶层直接是 `install.sh`、`daemon.mjs`、`payload/`）。安装会把运行时复制到**托管目录**（macOS `~/Library/Application Support/zcode-prism/runtime`、Linux `${XDG_DATA_HOME:-~/.local/share}/zcode-prism/runtime`、Windows `%LOCALAPPDATA%\zcode-prism\runtime`），解压目录内的控制脚本会自动指向托管副本；安装器最后一行还会打印托管目录里的绝对路径，解压目录删除后也可用它继续 `status` / `doctor` / `resume`。安装器默认 `paused`——在你自己运行 `resume` 之前不会触碰 ZCode。校验和取自同一发布服务器，只能防下载损坏、不能防篡改。

### 方式二：git clone（当前可用 / 贡献者）

> 克隆后安装脚本按原位模式从仓库目录运行（与产物方式的托管副本不同），请把克隆目录放在固定位置；移动或删除它会让守护进程指向失效路径。

**macOS（主目标）**

```bash
git clone https://github.com/Acfufu/zcode-prism.git
cd zcode-prism/app
./install.sh        # 注册 launchd 守护进程（默认处于 paused 静默状态，不触碰 ZCode）
./prismctl resume   # 弹一次确认弹窗 -> 温和带 CDP 重启 -> 注入前端载荷
```

激活流程采用严格的人机确认设计：执行 `./prismctl resume` 后，首次接入时 macOS 会弹出一次 `osascript` 原生确认对话框，同意后才以带 CDP 随机调试端口的方式温和重启 ZCode（拒绝则进入 30 分钟冷却，绝不未经同意打断工作）。

**Linux（Beta）**

```bash
git clone https://github.com/Acfufu/zcode-prism.git
cd zcode-prism/app
bash install-linux.sh      # 注册 systemd user unit（无 systemd 时写 XDG autostart）
./prismctl-linux resume    # 终端确认一次 -> 温和带 CDP 重启 -> 注入
```

Linux 端 opt-in 收敛在终端（TTY 内确认；非交互场景需显式 `ZPRISM_ASSUME_YES=1`），默认同样 paused。`KillMode=process` 保证重启 daemon 不会带走 ZCode。AppImage / 自定义安装路径用 `ZPRISM_APP_PATH` 指定。完整差异、限制与排障见 [docs/LINUX.md](./docs/LINUX.md)。

**Windows（Beta）**

```powershell
git clone https://github.com/Acfufu/zcode-prism.git
cd zcode-prism
powershell -ExecutionPolicy Bypass -File app\install-win.ps1
powershell -File app\prismctl-win.ps1 resume   # 终端确认一次 -> 温和带 CDP 重启 -> 注入
```

Windows 端以计划任务（登录时触发）+ `run-daemon-watchdog.ps1` 自守护运行，opt-in 同样在终端确认。关闭策略绝不强杀（先发 `WM_QUERYENDSESSION`，实测 1 秒干净退出），详见 [docs/WINDOWS.md](./docs/WINDOWS.md)。

<details>
<summary>完整 CLI 管理命令速查（<code>./app/prismctl</code> / <code>./app/uninstall.sh</code>）</summary>

| 命令 | 作用说明 |
| :--- | :--- |
| `./app/prismctl status` | 查看 daemon 状态、已连接 CDP 端口、payload 指纹与当前激活配置 |
| `./app/prismctl pause` | 暂停增强：daemon 留守但立即停触宿主并卸载前端浮层，不重启 ZCode |
| `./app/prismctl resume` | 激活 / 热升级：首次弹窗确认后带 CDP 温和重启；开发改完 payload 可直接热重注 |
| `./app/prismctl suspend` | 硬停模式：即使配置激活也完全不触碰 ZCode，仅 `resume` 可解锁 |
| `./app/prismctl logs [n]` | 查看最近 `n` 行 daemon / 网关日志 |
| `./app/prismctl config` | 在终端打印当前活跃配置路径与内容 |
| `./app/prismctl launcher install\|remove\|status` | 安装、移除或检查 macOS `/Applications` 直启包装器（避免后续手工开调试端口） |
| `./app/prismctl doctor [--json]` | 安装自检（自 `v0.23.0` 起）：Node / 宿主 / 守护进程 / CDP 端口归属 / 活体载荷哈希 / 产物清单完整性，只读零联网；退出码 `0/1/2` |
| `./app/prismctl update --check` | 只读检查最新 Release 版本（自 `v0.23.0` 起；本项目唯一显式联网命令，域 `api.github.com`） |
| `./app/prismctl-linux status\|pause\|resume\|suspend\|logs\|config` | Linux 等价控制台（systemd unit / XDG autostart 双模式自动识别；`resume` 走终端确认） |
| `./app/uninstall.sh` | 一键彻底卸载：停用 daemon、移除 LaunchAgent plist、清理运行态并默认保留用户 `custom.css` |
| `./app/uninstall-linux.sh [--purge]` | Linux 卸载：停 unit/autostart、清运行态，默认保留 `custom.css`（`--purge` 全清） |

</details>

---

## 让你的 AI 助手帮你安装与排障

把仓库链接 `https://github.com/Acfufu/zcode-prism` 交给你的 AI 助手（ZCode / Claude Code / Antigravity / Codex CLI），并附一句话即可：

```text
请阅读仓库根目录的 AGENT-INSTALL.md，并严格按其执行安装；完成后停下，由我亲自运行激活命令。
```

[`AGENT-INSTALL.md`](./AGENT-INSTALL.md) 是唯一对助手生效的安装合同：自 `v0.23.0` 起它约束助手使用已发布产物（禁用 clone）、校验 `SHA256SUMS`、用产物内 `./prismctl doctor --json` 自证结果（克隆版为 `./app/prismctl`），并**明确禁止代替你执行 `resume`**（激活会温和重启 ZCode，必须由你亲自确认）、禁止任何强制结束进程；产物内另附同名文件。

---

## 隐私与安全边界

| 防线维度 | 具体工程实现 | 代码依据 |
| :--- | :--- | :--- |
| **宿主完整性** | 零修改 `ZCode.app`、`app.asar` 及签名，所有增强只存在于进程内存 | [`app/daemon.mjs`](./app/daemon.mjs) |
| **本地最小通信面** | CDP 与 Omni 网关严格绑定 `127.0.0.1` 随机空闲端口，拒绝非环回地址访问 | [`app/cdp.mjs`](./app/cdp.mjs) · [`app/omni.mjs`](./app/omni.mjs) |
| **防 DNS Rebinding & 鉴权** | 网关校验 `32-byte` 随机会话令牌（`X-ZPrism-Token`）、钉死 `Host` 并通过 `Origin` 门禁（拒绝对外站及 `*` 通配）；文件读取经 `vetFile()` + `O_NOFOLLOW` + `dev:ino` 复检并硬拦截 `.ssh` / `.env*` / `.zcode` / 历史记录；HTML 预览 `/sandbox/` 落入 root-jail | [`app/omni.mjs`](./app/omni.mjs) |
| **实例归属 TOCTOU 防护** | 温和重启前通过 `lsof` 校验打开文件是否落在当前用户宿主辖区，发信号前二次校验 PID 与命令路径，25s 优雅等待绝不 `SIGKILL` | [`app/daemon.mjs`](./app/daemon.mjs) |
| **只读数据面与字幕开关** | 只读读取 `~/.zcode/v2/config.json` 与 `db.sqlite`；思考字幕出厂默认 `off`（此路径零第三方外联），`/api/translate` 与 `/health` 均不走 URL query token、不下发账号凭据至渲染层（GLM 引擎例外：仅在你显式切到 GLM 时，宿主 API Key 由 daemon 进程内组装为 `Authorization: Bearer` 发往 `api.z.ai`） | [`app/data.mjs`](./app/data.mjs) · [`app/translate.mjs`](./app/translate.mjs) · [`app/payload/src/12-thought.js`](./app/payload/src/12-thought.js) |
| **出网面全清单** | 本项目**没有自己的服务端**。主动外联只有三类：配额/重置卡读取宿主账号自身的 `zcode.z.ai` 与 `open.bigmodel.cn` / `z.ai`（按区域家族，目标取自本地 `config.json` 的 `quotaUrl[]`）；开启字幕后的 `translate.googleapis.com` / `edge.microsoft.com` / `api.z.ai`；以及（仅当你显式运行 `prismctl update --check` 时）GitHub Release 元数据查询 `api.github.com` | [`app/data.mjs`](./app/data.mjs) · [`app/translate.mjs`](./app/translate.mjs) |
| **更新检查外联（自 `v0.23.0` 起）** | 仅显式 `prismctl update --check` 触发一次只读 GET 到 `api.github.com` 查询最新标签；不携带机器标识或任何本地数据；未认证接口按出口 IP 限流（约 60 次/小时）。`doctor` 与其余命令全程零联网 | [`app/prismctl`](./app/prismctl) |
| **本地驻留内容与生命周期** | 与正文有关的渲染层缓存只有两件：输入框草稿 `__zprism-pending-drafts`（15 分钟 TTL，用于温和重启续写）与思考原文+译文 FIFO 缓存 `__zprism-thought-cache`（上限 300 对）；两者都不出网、不进 daemon 状态文件，卸载脚本不碰宿主浏览器数据。另需声明一处固有例外：`__zprism-omni-meta` 缓存回环网关的 `{ baseUrl, token, wsRoot }`（注入层调用本网关的前提），它在元数据清空时删除；账号 API Key / JWT 不在此列。与正文无关但同样落盘的还有一件账户读数 `__zprism-start-plan`（体验套餐余额：桶名、剩余/总量、到期时刻，读自宿主设置页卡片，不含凭据，不进配置导出，读数不可读即删键，用于重启后恢复 HUD） | [`app/payload/src/15-drafts.js`](./app/payload/src/15-drafts.js) · [`app/payload/src/11-omni.js`](./app/payload/src/11-omni.js) · [`app/payload/src/08n-start-plan.js`](./app/payload/src/08n-start-plan.js) |
| **防死循环退避** | 连续重启失败按 `2min / 5min` 退避，3 连败自动 `suspend` 挂起并推送 macOS 通知 | [`app/daemon.mjs`](./app/daemon.mjs) |
| **防符号链接逃逸** | 读取用户 `custom.css` 使用 POSIX `O_NOFOLLOW` + 打开前后 `dev:ino` 一致性复检及 `256 KB` 上限 | [`app/custom-css.mjs`](./app/custom-css.mjs) |

---

## 配置速查与二次开发

日常偏好建议直接在 ZCode **原生设置页 → PRISM 控制中心** 中实时修改；若需排查底层配置，`app/config.json`（由 `.gitignore` 忽略，模板见 [`app/config.default.json`](./app/config.default.json)）包含如下关键项：

| 配置键 | 默认值 / 可选值 | 职责说明 |
| :--- | :--- | :--- |
| `scopes.dark` / `scopes.light` | `"prism"` \| `"forest"` \| `"ember"` | 暗/亮模式各自独立的光学配色主题 |
| `hudLang` | `"auto"` \| `"zh"` \| `"en"` | HUD 与浮层界面语言 |
| `omniModule` | `"on"` \| `"off"` | 是否开启 Omni 路径高亮与局部检视网关 |
| `mcpIframe` | `"on"` \| `"off"` | 是否向 `zcode-sandbox://plugin-*` iframe 注入主题同步载荷 |
| `peakBadge` | `"on"` \| `"off"` | 是否在模型选择器展示 Coding Plan 峰谷倍率徽标 |
| `customCss` | `"off"` \| `"on"` | 是否热重载用户 `custom.css` |
| `unreadBadge` | `"on"` \| `"off"` | 后台生成完成时是否更新标题 `(N)` 未读数 |
| `quotaRefresh` | `"on"` \| `"off"` | 是否允许人工触发配额数据刷新与 WAL 同步 |
| `draftCapacity` | `"on"` \| `"off"` | 草稿卡是否跟随所选模型写回目录容量（`off` 仍跟随 provider，仅容量保持 0） |
| `thoughtModel` | `null`（走配置默认）或指定模型 ID | 思考字幕启用 GLM 引擎时的自定义模型覆写 |

### 零重启热升级开发工作流

修改前端渲染层只需遵循 **`src` → `build` → `check` → `resume`** 闭环（**严禁手改 `app/payload/boot.js`**）：

```bash
# 1. 编辑 app/payload/src/00..20*.js 源模块
# 2. 机械拼接构建单文件 IIFE 注入载荷
node app/payload/build.mjs

# 3. 运行亚秒级静态契约、色彩棘轮、构建新鲜度与版本一致性门禁
node app/tools/check.mjs --fast

# 4. 运行当前系统支持的全部离线自动化测试套件
node app/tools/check.mjs

# 5. 让 daemon 热重注新代 payload（通过 16 位 SHA-256 指纹识别，ZCode 宿主零重启）
./app/prismctl resume
```

---

## 仓库目录结构

```text
zcode-prism/
├── app/
│   ├── daemon.mjs                  # 常驻状态机（macOS launchd / Linux systemd）：实例探测、确认、CDP 注入、WAL 增量推数
│   ├── platform.mjs                # 平台胶水层：路径、主进程识别、实例归属（lsof / /proc fd）、拉起与通知
│   ├── cdp.mjs                     # 极简原生 CDP WebSocket/HTTP 客户端（含辅助弹窗过滤）
│   ├── data.mjs                    # 只读数据面：Coding Plan 双池、SQLite WAL 上下文/速度/缓存/子代理解析
│   ├── omni.mjs                    # 127.0.0.1 流式网关（/meta、Range /stream、/viewer、/api/translate、/open-with）
│   ├── omni-workbench.mjs          # Omni 检视台单页应用生成器（表格/PDF/音视频/字体/HTML 沙盒）
│   ├── translate.mjs               # 思考字幕翻译引擎（4 遍 Markdown 掩码 + MT / GLM）
│   ├── custom-css.mjs              # 用户 custom.css TOCTOU 安全热重载读取器
│   ├── config-bridge.mjs           # 设置中心 ↔ config.json 7 键类型白名单校验桥接
│   ├── config.default.json         # 默认配置模板
│   ├── payload/
│   │   ├── src/                    # 48 个有序模块（主题、HUD、试管、缓存/压缩面板、体验套餐余额面、大纲、字幕、光学效果、设置中心）
│   │   ├── build.mjs               # 无依赖机械构建器（输出 boot.js）
│   │   ├── boot.js                 # 构建产物（严禁手动编辑）
│   │   └── sandbox.js              # zcode-sandbox://plugin-* iframe 主题同步载荷
│   ├── install.sh / uninstall.sh   # macOS launchd 生命周期安装与无损卸载脚本
│   ├── prismctl                    # 统一命令行控制台（含 macOS launcher 管理）
│   ├── install-linux.sh / uninstall-linux.sh / daemon-linux.sh / prismctl-linux
│   │                               # Linux：systemd user unit（XDG autostart 兜底）+ 控制/卸载脚本
│   └── tools/                      # check.mjs 统一编排器 + 全部离线测试 + 活体回归脚本
├── poc/
│   ├── showcase-stage/             # Clean-room 离线展示舞台（逐帧录制真实 boot.js 生成文档素材）
│   ├── settings-preview/           # 设置中心交互原型（三套方案静态预览）
│   ├── subagent-telemetry-preview/ # 子代理遥测与预测交互原型（纯合成样例）
│   ├── aura-preview/               # 输入框底光交互原型
│   ├── vial-align-preview/         # 试管对位交互原型
│   └── poc.mjs / racer.mjs / badge.mjs / run-poc.sh  # 最小化 CDP 注入原理复现脚本
├── docs/                           # 宿主行为实测（HOST_FACTS.md）、设计文档与归档交接记录
├── website/                        # Astro Starlight 在线文档站源码（全仓唯一持有 package.json，仅构建 GitHub Pages，不进入运行时与发布产物）
├── AGENT-INSTALL.md                # AI 助手安装合同（产物优先 / 校验 / 禁止代替激活）
├── INSTALL.md                      # 产物内安装说明（随 Release 分发）
├── assets/                         # 图标与 README 多分辨率 WebP 素材
├── ROADMAP.md                      # 对外三桶路线图（方向摘要，工程真源见 HANDOFF.md）
├── HANDOFF.md                      # 当前工程状态、验收基线与技术债面板
└── CHANGELOG.md                    # 逐版本发布记录
```

---

## 常见问题（FAQ）

### zcode-prism 会修改 `ZCode.app` 文件或破坏应用签名吗？
不会。`zcode-prism` 绝不修改安装包目录或 `app.asar` 内的任何文件；全部视觉、字幕与遥测能力通过 Chrome DevTools Protocol 在宿主进程内存中运行。停止守护进程并运行 `./app/uninstall.sh`，重新打开 ZCode 即可彻底恢复纯净原生状态。

### 它会触碰我的账号登录态或发起额外额度扣除吗？
不会。配额与会话遥测只通过本地只读文件读取（`~/.zcode/v2/config.json` 与 `~/.zcode/cli/db/db.sqlite`）；所有本地网关均限定绑定 `127.0.0.1` 随机端口并校验 `32-byte` 会话令牌与 `Host` 头，凭据永不回传至渲染前端或落盘日志。

### 我使用第三方 API Key（而非官方 Coding Plan）还能用吗？
可以。数据面检测到非 Coding Plan 通道或 API Key 模式时，会自动切换至 **今日用量精细流水 + 可收纳悬浮 Coding Plan 后台配额卡**（B+ 融合布局），同时保留 Tier-C 1M 上下文实体试管、缓存命中率分析、`/compact` 监控、大纲、Omni 文件检视台与思考字幕全部能力。

### Linux 能用吗？支持到什么程度？
可以。Linux 为 **Beta 级**支持：daemon、全部前端能力、控制/卸载脚本与离线 CI 均已在 Ubuntu 26.04 + `ZCode Linux Beta 4.1.2` 实机验证；systemd user unit 与 XDG autostart 两种守护模式都可用。已知差异（`/open-with` 编辑器发现为空、AppImage 需设 `ZPRISM_APP_PATH`、macOS launcher/TCC 相关能力不适用）见 [docs/LINUX.md](./docs/LINUX.md)。

### Windows 能用吗？支持到什么程度？

可以，同样是 **Beta 级**，且已在树内维护：`install-win.ps1` / `prismctl-win.ps1` / `uninstall-win.ps1` 三个 PowerShell 脚本 + `windows-fast` CI job。Windows 11 arm64 + `ZCode 4.1.2`（NSIS 安装包，默认落 `C:\Program Files\ZCode`）实机已跑通两条链：**离线全量** `--ci-windows` **36/36 全绿**（首轮实机只有 10/36，由此修掉 headless 端口发现、POSIX 专有假设、payload 路径识别与两处动态 `import` 等四类只有该平台才暴露的缺陷），以及 **端到端** `install → resume → 退出 ZCode → 从开始菜单重开 → 自动接管并恢复注入`（约 25 秒）。需要预先知道的行为差异：Windows 版 ZCode 默认「关窗隐藏到托盘」，所以 `taskkill`/WM_CLOSE **关不掉**它——daemon 改用 `WM_QUERYENDSESSION + WM_ENDSESSION`（注销/关机时那对消息）让它干净退出，实测 1 秒；且**绝不自动升级为强杀**（那会丢掉进行中的一轮对话）。细节见 [docs/WINDOWS.md](./docs/WINDOWS.md)。

### 安装后文件在哪里？删掉下载目录会坏吗？（产物方式，自 `v0.23.0` 起）
产物安装会把运行时复制到托管目录（macOS `~/Library/Application Support/zcode-prism/runtime`、Linux `${XDG_DATA_HOME:-~/.local/share}/zcode-prism/runtime`、Windows `%LOCALAPPDATA%\zcode-prism\runtime`），下载与解压目录可以随意删除。git clone 方式是原位安装：请把克隆目录放在固定位置，移动或删除它会让守护进程指向失效路径。

### 如何升级？（自 `v0.23.0` 起）
先运行 `./app/prismctl update --check`（Linux / Windows 对应变体）查看最新版本；有新版时下载新产物 → `shasum -a 256 -c SHA256SUMS` → 运行新版 install 脚本。安装器原地原子替换运行时并重启守护进程，`config.json` 与 `custom.css` 保留。

### 首次弹框选择“暂不重启”，或未来官方彻底移除调试端口怎么办？
拒绝重启确认框会立刻进入 30 分钟温和冷却，绝不抢焦点强关进程。即便强行接入失败（连续 3 次重试按 `2min / 5min` 退避后），daemon 也会自动切换到 `suspend` 挂起态并发送一条 macOS 系统通知停手。

### 安装了直启包装器（launcher）之后如何完全移除？
运行 `./app/uninstall.sh` 会同步清理守护进程、plist、运行状态并按托管标记安全卸载受控 launcher，同时默认保留你编写的用户 `custom.css`。

---

## 净室声明、非官方免责声明与致谢

- **非官方与风险自担声明**：`zcode-prism` 是独立、非官方的个人开源项目（单维护者 **Best-Effort** 维护，无商业 SLA），与 **ZCode**、**智谱 AI（Zhipu AI）**、**BigModel** 或 **Z.ai** 之间不存在任何隶属、授权、赞助或背书关系；文中产品名称与商标仅用于说明兼容性，版权归各自所有者（详见 [`NOTICE`](./NOTICE)）。本工具通过独立外部 CDP 协议驱动宿主进程（`GPL-3.0-only`），宿主更新导致的兼容失效、服务条款（ToS）边界以及开启 `custom.css` 加载外部资源的安全风险均由使用者自行评估与承担。
- **[RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism)** — 同类桌面端光学增强套件，也是本项目早期视觉体系与呈现形式的灵感来源。`reference/` 目录下的上游克隆仅作为架构研读参考（`app/` 与 `poc/` 全部为独立净室实现，零代码拷贝）。
- 本项目使用 **Zero-Dependency Node 24 ESM** 编写，核心测试体系运行在 [`app/tools/check.mjs`](./app/tools/check.mjs)。详细宿主发现、历史问题复盘与测试细节见 [`HANDOFF.md`](./HANDOFF.md) 与 [`docs/HOST_FACTS.md`](./docs/HOST_FACTS.md)。
- **参与协作**：欢迎通过 [`CONTRIBUTING.md`](./CONTRIBUTING.md) 提交 PR、在 [GitHub Discussions](https://github.com/Acfufu/zcode-prism/discussions) 提问或分享 `custom.css`（详见 [`.github/SUPPORT.md`](./.github/SUPPORT.md)）；所有社区互动须遵守 [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md)，安全漏洞请按 [`SECURITY.md`](./SECURITY.md) 私密上报。

## 许可证与引用

Copyright (C) 2026 Acfufu。本项目基于 **[GNU General Public License v3.0 (GPL-3.0-only)](./LICENSE)** 开源（附加声明见 [`NOTICE`](./NOTICE)）。如果在研究或工具链工作中参考了本项目（含 `v0.23.0` 架构），欢迎使用以下 BibTeX 引用：

```bibtex
@software{acfufu_zcode_prism_2026,
  author       = {Acfufu},
  title        = {zcode-prism: Clean-Room Optical Enhancement, Read-Only Telemetry & Omni Workbench Suite for ZCode Desktop},
  version      = {0.26.0},
  year         = {2026},
  url          = {https://github.com/Acfufu/zcode-prism}
}
```
