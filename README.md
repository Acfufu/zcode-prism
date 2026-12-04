<div align="center">

<img src="assets/logo.svg" width="96" height="96" alt="zcode-prism Logo" />

# zcode-prism

**为 ZCode 桌面版打造的光学增强套件**

三套主题 · 亮暗双作用域 · 真实配额 HUD · 1M 光学上下文试管 · EFFORT 档位条 · 工作台增强 · Omni 检视台 · 思考字幕

[**简体中文**](./README.md) · [**English**](./README.en.md) · [**更新日志 (CHANGELOG)**](./CHANGELOG.md) · [**问题反馈 (Issues)**](https://github.com/Acfufu/zcode-prism/issues)

<p>
  <img src="https://img.shields.io/badge/Version-0.19.0-0f172a?style=flat-square" alt="Version 0.19.0" />
  <img src="https://img.shields.io/badge/Platform-macOS%20Apple%20Silicon-1e293b?style=flat-square" alt="Platform: macOS" />
  <img src="https://img.shields.io/badge/Node-24.x-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 24" />
  <a href="https://github.com/Acfufu/zcode-prism/actions"><img src="https://img.shields.io/github/actions/workflow/status/Acfufu/zcode-prism/ci.yml?branch=main&style=flat-square&label=CI" alt="CI Status" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-2563eb?style=flat-square" alt="License: GPL-3.0" /></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/hero-workbench.webp" />
  <source media="(prefers-color-scheme: light)" srcset="assets/screenshots/light-theme.webp" />
  <img src="assets/screenshots/hero-workbench.webp" width="100%" alt="zcode-prism 运行效果：主题化工作台 + 配额 HUD + Omni 检视台浮层面板" />
</picture>

<sub>以上为合成演示截图（假项目 / 假账号 / 假用量；真实截图不入库）：深色为 prism 主题 + Omni 检视台 CSV 面板，浅色为 prism 浅色作用域。左下角 HUD 显示配额与 EFFORT 档位。</sub>

</div>

> **非官方社区项目与商标免责声明 (Non-Affiliation Disclaimer)**
>
> **zcode-prism is an independent open-source project and is not affiliated with or endorsed by Z.ai.**
> 本项目为独立的开源社区工程，与 Z.ai 无任何隶属、赞助或官方背书关系；文中提及的 "ZCode"、"Z.ai" 与 "GLM" 仅作兼容性说明用途。

---

## 亮点

- **三套主题，亮暗双作用域**：`prism` 冷青、`forest` 松绿、`ember` 暖纸三套预设，深色与浅色各自独立选择，宿主亮暗翻转自动跟随；主题 = 247 个宿主语义 CSS 变量的作用域覆盖，零 DOM 篡改。
- **看得见的配额**：左下角可拖拽 HUD 实时显示 5 小时 / 周度 / MCP 日池三窗口配额与今日 Token 消耗（含缓存命中率），已用 / 剩余计数模式可切；EN/中文 双语界面，隐藏后缩成 ◆ 珠子一键还原，常驻浮件可选置顶或让位于宿主弹窗；配额与重置卡纯展示，重置走宿主原生面板，官方用量控制台链接按账号家族自动配对。
- **1M 光学上下文试管**：输入框旁的小试管实时显示当前查看会话的上下文填充（input + output 口径；output 已含 reasoning，不重复叠加），切换会话水位即时随动、空会话 / 草稿自动休眠；WebGL2 光学渲染——玻璃壳折射丝、品牌色液柱、弯月面刀锋、缓升气泡，液色随 60% / 85% 阈值滑向琥珀 / 红；点开可见逐项拆解，点击试管本身还会戳出涟漪；水面静止即泊车 rAF（零空转），无 WebGL2 / 减弱动态 / GPU 上下文丢失自动落回纯 CSS 液柱；容量按模型前缀可配置。
- **EFFORT 档位条**：桥接宿主原生「思考强度」滑块——HUD 一行显示当前档位，点击即循环 低→高→最高，并提供 `__zprism.effort` 编程 API。
- **更顺手的工作台**：会话大纲浮层 + 关键词过滤（会话身份直读宿主 `data-session-id`，跨会话不串台）、`Alt+↑` / `Alt+↓` 轮次跳转、长代码块手动折叠（吸顶条 + 折叠签名记忆，重启与流式重渲染后自动恢复）、折叠阈值可调。
- **Omni 检视台与外部工具联动**：会话里的文件路径 / URL 自动高亮可点，右键直达「在检视台打开 / 用外部编辑器或终端精确跳行打开 / 复制路径 / 作为 @引用插入」；本地流式网关加持，CSV/TSV/JSONL 冻结表头表格、视频/音频/图片/PDF 原生检视，应用内浮层面板与系统浏览器双通道。
- **思考字幕（沉浸 / 双语）**：AI 思考过程的实时翻译字幕——宿主思考内容只在流式期间存在，prism 差分捕获滚动 ticker、四遍技术 Markdown 掩码保代码与路径不损、句界分块送本地网关翻译，在思考行下方锚定字幕（双语原文+译文 / 沉浸只译文）；默认免费双通道 MT（Google GTX POST + Edge 回退）零配置零配额，可切 GLM 引擎（key 留在 daemon 侧，页面只见译文），中文思考自动跳过。
- **日常体验与光学增强**：支持 `prismctl launcher` 按需生成 macOS 直启包装器与重启草稿守护；支持用户 `custom.css`（TOCTOU 安全热重载，卸载默认保留）；输入框光学工作流光（WebGL2 SDF，Opt-In）与后台轮次完成标题未读 `(N)`；试管浮层内置微型吞吐折线图与掉缓存异常告警。
- **版本化 + 内容指纹热升级**：改 payload 不用重启 app——daemon 按版本号与 16 位 SHA-256 指纹自动卸载旧脚本、回收代际资源（含 WebGL2 显式释放）、重注入。自 v0.2.0 起四十余度实战升级，全程零重启，稳态综合 CPU 约 0.55% 个核。
- **轻、快、守规矩**：零 npm 依赖，纯 Node + Chrome DevTools Protocol；本地网关只监听 `127.0.0.1` 随机端口；激活需显式确认弹窗一次，随时 `prismctl pause` / 一键卸载还原。

---

## 界面预览

### 1. 上下文试管与用量拆解

光学试管停靠在输入框旁（WebGL2 玻璃 / 液柱 / 弯月面 / 气泡，阈值变色，静止即休眠），实时显示上下文填充比例；点击展开逐项拆解（fill / input / output / cache 读写），底部直达官方用量控制台。

<p align="center">
  <img src="assets/screenshots/vial-popover.webp" width="100%" alt="上下文试管浮层：逐项拆解与官方用量页直达" />
</p>

### 2. 工作台增强

左侧导轨独立大纲入口：关键词过滤、点击跳转；`Alt+↑` / `Alt+↓` 在轮次间快速移动，目标气泡脉冲定位。

<p align="center">
  <img src="assets/screenshots/outline.webp" width="100%" alt="会话大纲浮层与轮次跳转" />
</p>

### 3. Omni 检视台

裸链接、`@` 引用、`file://`、`路径#L10-L20` 行号尾自动高亮；右键一键在检视台打开、复制绝对路径、作为 `@引用` 填入输入框、在访达中显示。

<p align="center">
  <img src="assets/screenshots/omni-context-menu.webp" width="100%" alt="Omni 检视台：路径高亮与右键菜单" />
</p>

<details>
<summary><strong>技术细节：架构、安全边界与测试覆盖（点击展开）</strong></summary>

**zcode-prism (`v0.19.0`)** 在不改动宿主业务逻辑的前提下，通过 launchd 常驻 daemon + CDP（Chrome DevTools Protocol）为 ZCode 桌面版（Electron）提供主题化界面、配额遥测、工作台增强、本地文件检视与思考字幕能力：

- **三通道架构**：`daemon.mjs`（launchd 状态机：watch → 确认 → 温和重启带 `--remote-debugging-port=0` → 端口发现 → attach → 注入 → WAL 变动 2–3s 局部推送 + 60s 全量周期）+ `payload/boot.js`（幂等注入载荷：主题引擎 / HUD / 试管 / 工作台 / Omni 模块）+ `omni.mjs`（本地流式网关：`127.0.0.1` 随机端口 + 32 字节令牌 + `Range 206` 流式 + 检视台单页）。
- **主题引擎**：宿主渲染层自带 247 个 shadcn 风格语义 CSS 变量（`--color-*`），主题 = `html.dark[data-zprism-theme="x"]` 作用域变量覆盖，注入 `<style>` 靠后天然赢 cascade；dark / light 各自独立记忆预设，`prefers-color-scheme` 翻转经 `MutationObserver` 自动跟随。
- **配额遥测**：双接口聚合——监控池（5 小时 + 周度窗口）与 MCP 日池；今日 Token 从本机 `db.sqlite`（WAL 只读）取数；上下文口径经 300 行实测校准：**上下文填充 = input + output**（output 已含 reasoning，不再叠加；`cache_read` 是 input 的子集而非加项）；GLM-5.x 系默认容量 1M（配置键 `contextCapacity` 可按模型前缀覆盖）。
- **Omni 流式网关**：仅监听 `127.0.0.1`，URL 令牌鉴权（32B hex，constant-time 校验）；`Host` 钉死 + 敏感路径拦截（`.ssh` / `.aws` / `.gnupg` / `.kube` / 密钥类扩展）+ UNC 拒绝 + `realpath` 复检 + NUL 探测 binary 嗅探 + UTF-8 断尾修剪；`/stream` 支持 `Range: bytes=` 四形态与 `416`，检视台页带严格 CSP（裸 HTML/SVG `default-src 'none'; sandbox`）。链接激活走 CSS Custom Highlight API——零 DOM 篡改。
- **纵深安全边界**：CDP 仅 loopback、随机端口；激活需 osascript 显式确认弹窗一次，拒绝进 30 分钟冷却；daemon paused 启动，`prismctl resume` 才触碰 app；relaunch 只会 TERM「打开文件落在管辖目录」的实例且 TERM 前 pid 复检（TOCTOU 防护），永不 force-kill（25 秒温和退出窗口）；relaunch 失败退避 2min/5min，3 连败自动挂起 + macOS 通知——官方若收紧调试端口，最多 3 次尝试后自动停手。
- **版本化注入与热升级**：daemon 记录每个 target 的 persist-script identifier，payload 版本或内容指纹（`BOOT_HASH` / `SANDBOX_HASH`）不符 → remove 旧脚本 + `window.__zpCleanup` / UNMOUNT 快照清挂载 + 重注入；文档级代际计数器 `window.__zpGen` 让同版本旧闭包自动变哑，防升级期双绑定。自 0.2.0 起四十余度实战热升级零重启。
- **测试覆盖**：离线套件 17 套（含静态一致性棘轮、构建新鲜度、数据面、Omni 网关、思考翻译网关、会话跟随、sandbox、窗口过滤、persist 孤儿、检视台、HUD 双语/配额/层级、重启守卫、`custom.css`、macOS launcher、Phase C UI、大纲虚拟滚动穿透）由 GitHub Actions 双 Job CI 机械门禁（`node app/tools/check.mjs`）；生产活实例 UI 回归（uitest 系列）按版本存证。
- **已知限制**：timeline 虚拟化导致未滚到的轮次不入大纲注册表；流式吐字期间程序化滚动被宿主吸底覆盖，跳转在 turn 结束后执行；EFFORT 档位枚举硬编码当前宿主三档（官方加档需对齐 `EFF_LEVELS`）。

</details>

---

## 快速上手 (Quick Start)

原生兼容 **ZCode 桌面版（Electron，`4.0.0.10870` 实测）**，需系统预装 Node.js（`24.x` 实测）。刷新或重启客户端均自动生效，随时可无痕卸载还原：

```bash
git clone https://github.com/Acfufu/zcode-prism.git
cd zcode-prism/app

./install.sh        # 注册 launchd 守护进程（默认 paused，不碰 app）
./prismctl resume   # 激活：弹一次确认框 → 温和重启 ZCode → 注入
./prismctl status   # 查看 daemon 状态与配置
```

### 日常控制

| 命令 | 作用 |
| :--- | :--- |
| `./prismctl status` | daemon 状态、payload 版本、当前配置 |
| `./prismctl pause` | 暂停：daemon 留守但不再触碰 app |
| `./prismctl resume` | 激活：确认弹窗 → 温和重启带 CDP → 注入 |
| `./prismctl suspend` | 硬停：即使激活态也完全不碰 app，仅 `resume` 可解 |
| `./prismctl logs [n]` | 查看最近 n 行日志 |
| `./uninstall.sh` | 完全还原：停 daemon + 删 plist + 清状态，ZCode 重开即净 |

### 配置（`app/config.json`）

| 键值 | 说明 |
| :--- | :--- |
| `theme` | `null` = 跟随 HUD 主题选择器（亮暗双作用域各选，持久化）；`"prism"` / `"forest"` / `"ember"` = 每次 attach 强制 |
| `omniModule` | `"on"` / `"off"`：Omni 检视台与链接激活总开关 |
| `linkTarget` | `"panel"` = 应用内浮层面板（4.5s 无响应自动降级浏览器）；`"external"` = 始终系统浏览器 |
| `contextCapacity` | 可选 `{"<模型前缀>": tokens}` 覆盖试管容量；默认 1048576（GLM-5.x 1M） |

改 `config.json` 后 `./prismctl pause && ./prismctl resume` 生效；改 payload 先编辑 `app/payload/src/` 下的源模块（勿手改 `boot.js`，`payload-build-test` 新鲜度检查会拦下），`node app/payload/build.mjs` 重建后 `./prismctl resume` 重启 daemon，下一 tick 即自动热升级（app 零重启）。

> **首次重启说明**：激活时 daemon 会温和退出 ZCode 并自动带本地调试端口重启（仅 `127.0.0.1` 随机端口），你的会话与登录态不受影响。若弹窗被拒绝，30 分钟内不会再次询问。

<details>
<summary><strong>仓库目录结构与开发命令（点击展开）</strong></summary>

#### 仓库核心目录结构
```text
zcode-prism/
├── app/                            # 交付物主体（净室，零 npm 依赖）
│   ├── daemon.mjs                  # launchd 状态机：watch → 确认 → 重启 → attach → 注入 → 推数据
│   ├── cdp.mjs                     # 最小 CDP 客户端（/json/list、WS、evaluate、persist script、截图）
│   ├── data.mjs                    # 配额双接口聚合 + 本机 sqlite 今日用量 + 上下文快照
│   ├── omni.mjs                    # Omni 本地流式网关（令牌鉴权 / Range 206 / 路径 vetting / CSP）
│   ├── omni-workbench.mjs          # 检视台单页渲染器（原生查看器 + 冻结表头表格）
│   ├── payload/                    # 注入载荷：boot.js 为构建产物（勿手改）
│   │   ├── src/                    # 21 个源模块（00-header…20-boot：主题 / HUD / 试管 / 工作台 / Omni…）
│   │   ├── build.mjs               # 构建器：有序清单拼接 src/ → boot.js（零依赖零转换，--check 验新鲜度）
│   │   └── boot.js                 # daemon 注入的单文件载荷（= concat(src/)，由 build.mjs 生成）
│   ├── prismctl                    # status|pause|resume|suspend|logs|config
│   ├── install.sh / uninstall.sh   # launchd 生命周期
│   ├── tools/                      # 探针与回归测试（数据面/网关/思考/会话跟随/HUD 等离线套件 + 各版本活实例 UI 回归）
│   └── evidence/                   # 测试存证（仅本地不入库；v05-demo.csv 为演示 fixture）
├── poc/                            # 注入原理 PoC（30 秒复现）
├── assets/                         # Logo、social preview 与合成演示截图
├── CHANGELOG.md                    # 版本历史
└── HANDOFF.md                      # 工程交接日志（实测事实 / 事故复盘 / 测试坑）
```

#### 常用开发与验证命令
```bash
node app/payload/build.mjs             # 修改 app/payload/src/ 后重建 boot.js
node app/tools/check.mjs --fast        # 亚秒级静态与构建门禁（语法 / 新鲜度 / 棘轮 / 版本一致性）
node app/tools/check.mjs               # 运行本机全部离线测试套件（17 套）
node app/tools/probe.mjs               # 对活实例只读探针（变量 / 选择器 / 截图；--emulate-light 抓亮色）
```

</details>

---

## 开源协议与引用格式

### GNU General Public License v3.0 (`GPL-3.0-only`)

**zcode-prism**（`Copyright (C) 2026 Acfufu`）采用 **[GNU General Public License v3.0](./LICENSE)** 开源发布。基于本项目进行修改、二次开发或再分发时，须遵守 GPL-3.0 的同源开源义务（Copyleft）：任何衍生作品须同样以 `GPL-3.0` 免费开放完整对应源代码，并保留原作者署名与本仓库来源链接。

#### 引用格式 (`CITATION.cff` / BibTeX)
```bibtex
@software{acfufu_zcode_prism_2026,
  author       = {Acfufu},
  title        = {{zcode-prism: Optical Theme Suite, Quota HUD, Context Vial, Workbench Enhancements & Omni File Viewer for the ZCode Desktop App}},
  year         = {2026},
  version      = {0.19.0},
  license      = {GPL-3.0-only},
  url          = {https://github.com/Acfufu/zcode-prism}
}
```

---

## 致谢 (Credits)

- **[RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism)** — 同类 Antigravity 光学增强套件，本项目的架构灵感来源。`reference/` 目录下的上游克隆仅作架构研读（思路与机制不受版权限制），`app/` 全部为净室重写，未复制任何上游代码。
- 宿主调试面基于公开的 **Chrome DevTools Protocol**；数据面只读取 ZCode 本机自有的配置与 sqlite 文件。

---

## 开发日志

工程实测笔记（宿主行为探明事实、事故复盘、测试坑清单）完整保留在 [`HANDOFF.md`](./HANDOFF.md)；版本历史见 [`CHANGELOG.md`](./CHANGELOG.md)。欢迎通过 [Issues](https://github.com/Acfufu/zcode-prism/issues) 与 [Pull Requests](https://github.com/Acfufu/zcode-prism/pulls) 一起打磨！
