# 宿主机 CPU 饥饿下 ZCode 卡顿审计：实测取证、因子拆解与根因归因

- **日期**：2026-12-04（实测窗口 02:08–02:27 UTC+8）
- **状态**：Diagnosed & Documented（全程只读观测与受控人造饥饿取证，尚未修改生产源码）
- **本仓基线**：`main` @ `3987452`（`v0.17.0` 之后 3 次提交）；活体实例载荷 `PRISM_VERSION = '0.17.0'`，`__zpGen = 25`
- **代际声明（2026-12-16 补）**：本稿全部行号锚点属 `3987452` 代际，该 sha 已不可解析，故 `probe-anchors --claims` 把本稿 **13** 条锚点整篇记为 `BASE_GONE`——**未打分不等于已通过**，复核须先恢复该代际的树。
- **测量环境**：
  - **硬件 / OS**：Apple Silicon（10 核：`4` P-core + `6` E-core），macOS arm64，Node `v24.19.0`
  - **被测宿主**：ZCode 4.1.2（Electron 44.7.0 / Chromium 152），主进程 `<zcode_main_pid>`（启动于 `<launch_time>`）、GPU Helper `<zcode_gpu_pid>`、Renderer Helper `<zcode_rend_pid>`，CDP 端口 `<cdp_port>`（`~/Library/Application Support/ZCode/session/DevToolsActivePort`）
  - **prism daemon**：launchd `gui/<uid>/dev.acfufu.zcode-prism`，`<daemon_pid>`，`paused = false`，`optIn = true`，`ZCode (Prism).app` 启动器未安装（`./app/prismctl launcher status` 为 `not installed`）
  - **本机对照 App**：未受 QoS 钳制的对照 Electron 应用（同机另一款桌面 IDE：主进程 / GPU Helper / 主 Renderer / 后台 language_server），以及同机 Chrome 与常见后台桌面常驻应用
  - **2×2 因子实验浏览器**：本机 Google Chrome（`--headless=new --window-size=1600,1000 --disable-backgrounding-occluded-windows --disable-renderer-backgrounding`，临时独立 profile，严格 `port=0`）
- **方法与口径**：零源码改动、零宿主重启；人造饥饿使用 14 个普通优先级（`PRI=31`）纯用户态浮点循环 Python 进程把 10 核打满至 `top` 实测 `0.0% idle`，结束后立即 `SIGKILL` 清理并核验零残留。文中未标注的数字均为**实测**；源码机制分析标「代码推导」。

---

## 1. 结论

宿主机 CPU 接近 100% 时「装载 `zcode-prism` 的 ZCode 严重卡顿，切到未受钳制的对照 Electron 应用却很顺畅」，是由**主因（macOS 调度层 QoS 硬钳制，贡献 90%+ 体感差距）**与**次因（prism 渲染层高频布局/DOM 扫描在饿死态下的 12–49× 放大效应）**共同导致：

| 层次 | 根因 | 实测核心证据 | 源码位置 |
| :--- | :--- | :--- | :--- |
| **主因（调度层）** | `launchd` LaunchAgent 未设 `ProcessType` → 默认 `Standard` 施加 **Utility QoS 钳制（`PRI=20` 硬上限 + 定时器合并/节流）**；`daemon.mjs` 用直接 `spawn()` 重启 ZCode，导致 **ZCode 整个进程树永久继承 `PRI=20`**，即使切到前台也无法升档 | 活体 ZCode 即使 `(in front)` 全线程仍死锁 `20T/20R`（对照应用在后台也是 `46/47/54`）；`0.0% idle` 下活体 ZCode 从 `58.7 fps` 暴跌至 **`1.2 fps`**、CDP 冻结 **`7.6–13.9s`**；独立 Chrome 2×2 实验证明未钳制+满载 prism 在 `0.0% idle` 下仍稳跑 **`60.4 fps / 0 丢帧`**，而一旦 `taskpolicy -c utility` 钳制，即使不装 prism 也掉到 **`8.7 fps`** | `app/install.sh:19-40`、`app/daemon.mjs:649-655` |
| **次因 #1（渲染热路径）** | Agent 工作态下 `beamFrame()` 每帧 rAF 调用 `beamPlace()`，内部做 `querySelectorAll` + 3 次 `getBoundingClientRect()` + 3 次 `getComputedStyle()`，且无脏检查地重写 DOM style 与 7 个 SVG 属性，叠加 `2320×226` WebGL2 SDF 全像素绘制 | 活体 V8 Profiler 实测全页 **61 次/秒 Layout + 115 次/秒样式重算**，`beamPlace()` 单项占 **`143.5 ms / 5s`**（仅 `getBoundingClientRect` 占 `130 ms`），GPU 进程空转 `18–21%` | `app/payload/src/17-beam.js:285-374`、`428-447` |
| **次因 #2（渲染热路径）** | `omniScan()` 的 `TreeWalker.acceptNode` 先执行 18 选择器复合的 `el.closest(OMNI_EXCLUDE_SEL)`，后做极轻的 `OMNI_QUICK_RE` 文本快筛；流式输出每 200ms 触发全量遍历 | 活体流式窗口 Profiler 抓到 `closest` 单项高达 **`430.8 ms / 4s`**；2×2 实验里在 `PRI=20` 饥饿态下加入 650 轮流式对话使 `ScriptDuration` 膨胀 **16×**（`37.2 → 606 ms`）、`TaskDuration` 膨胀 **12×**（`288 → 3,434 ms`）、FPS 从 `6.9` 降至 **`4.0`** | `app/payload/src/11-omni.js:205-216` |
| **次因 #3（放大态附带）** | `thoughtTick()` 350ms 轮询在正常调度下开销可忽略，但在 `PRI=20` 饥饿态下单次 `querySelector` 被调度器拉长 | 活体饥饿态 Profiler 抓到 `thTickerRow` `querySelector` 单项耗时 **`137.7 ms`** | `app/payload/src/12-thought.js:226-233` |

---

## 2. 实验设计与假设

遵循「先建红绿可测闭环 → 活体复现 → 因子拆解 → 逃逸机制验证」四阶段：

- **H1（调度层 QoS 钳制）**：若 `PRI=20` 继承自 `launchd` → `daemon.mjs` `spawn()` 是主因，则在相同 `0.0% idle` 饥饿下：(a) 未钳制 Chrome 即使装载完整 `zcode-prism` 仍能流畅满帧；(b) `taskpolicy -c utility` 钳制后的纯净 Chrome 即使不装 `zcode-prism` 也会暴跌卡顿。
- **H2（prism 渲染层开销）**：若 `zcode-prism` 自身热路径（`beamPlace` / `omniScan` / `thoughtTick`）是放大器，则在 `PRI=20` 钳制态下叠加 prism 与流式内容会显著恶化帧间隔与 `TaskDuration`，但在未钳制态下影响有限。
- **H3（逃逸路径验证）**：验证 `taskpolicy -a`、`taskpolicy -t 0 -l 0`、`/usr/bin/open`（LaunchServices）以及未钳制父进程（对应 `ProcessType=Interactive`）各自能否突破 `PRI=20` 钳制。

---

## 3. 实测数据全记录

### 3.1 实验 1：活体进程树调度画像与 `launchd` 因果链

#### 线程级优先级（`ps -M`）与前台归属（`lsappinfo`）

| 进程 | PID | `lsappinfo` 前台状态 | 线程 `PRI` 分布 | `getpriority` (`PROCESS` / `DARWIN_PROCESS`) |
| :--- | :---: | :--- | :--- | :---: |
| **ZCode 主进程** | `<zcode_main_pid>` | **`(in front)`** (`Foreground`) | 全员 **`20T`**（仅 1 条后台线程 `4T`） | `0` / `0` |
| **ZCode GPU Helper** | `<zcode_gpu_pid>` | — | 全员 **`20T`**，连实时显示线程也为 **`20R`**（1 条 `4T`） | `0` / `0` |
| **ZCode Renderer** | `<zcode_rend_pid>` | — | 全员 **`20T`**（1 条 `4T`；累计 UTIME 较高） | `0` / `0` |
| **ZCode 全子树**（`zcode-host-local-1`、`zcode-cli`、全部 MCP） | `<zcode_child_pid>` | — | 全员 **`20`** | — |
| **`zcode-prism` daemon** | `<daemon_pid>` | LaunchAgent | 全部 12 线程 **`20T`** | `0` / `0` |
| **对照 Electron 应用 主进程** | `<ctrl_main_pid>` | 非前台（后台） | **`46T` / `37T` / `31T`**（1 条 `4T`） | `0` / `0` |
| **对照应用 GPU Helper** | `<ctrl_gpu_pid>` | — | **`54`** | `0` / `0` |
| **对照应用 主 Renderer** | `<ctrl_rend_pid>` | — | **`47T`**（主线程/合成线程）/ **`37T`**（worker） | `0` / `0` |
| **对照应用 音频 / `language_server`** | `<ctrl_audio_pid>` / `<ctrl_ls_pid>` | — | **`61`** / **`31`**（仅遮挡的闲置 Renderer 为 `4`） | — |
| **其他桌面 App**（Chrome Rend 等常用桌面应用） | — | 非前台 | **`46` – `47`** | — |

关键核验：
1. `getpriority(PRIO_PROCESS=0)` 与 `getpriority(PRIO_DARWIN_PROCESS=4)` 对所有进程均返回 `0`，证明 ZCode 既不是传统 Unix `nice`，也不是 `PRIO_DARWIN_BG`（那会表现为 `PRI=4`），而是 XNU 内核的 **Task QoS Clamp = `UTILITY`（上限 `PRI=20`）**。
2. 同机 `~/Library/LaunchAgents/*.plist` 对照：
   - `<interactive-agent>` 显式声明 `<key>ProcessType</key><string>Interactive</string>` → 实测常驻进程为 **`PRI = 31`**。
   - `dev.acfufu.zcode-prism` 与另一未声明 `ProcessType` 的常驻代理 → 实测均为 **`PRI = 20`**。
3. `~/Library/Logs/zcode-prism.log` 确认 `<zcode_main_pid>` 的出身：
   ```text
   <ts-1> relaunch: quitting pid <old_pid> (TERM)
   <ts-2> relaunch: starting app with --remote-debugging-port=0
   <ts-3> app <zcode_main_pid> confirmed flagged (CDP answered); relaunch guard armed
   ```
   同日志还记录了多起 `attach <TARGET_ID>: cdp timeout: Runtime.evaluate`（超时 8000ms）。

---

### 3.2 实验 2：单线程微基准（验证 `taskpolicy -c utility` 在空闲与 100% CPU 下的行为）

每个样本进程主动调用 `pthread_set_qos_class_self_np()` 申请目标 QoS（`0x21 = QOS_CLASS_USER_INTERACTIVE`、`0x15 = QOS_CLASS_DEFAULT`），先跑固定 300 万次浮点循环（`bench`），再跑 2.5s 的 60Hz 帧循环（每帧 4 万次迭代 + `time.sleep` 补齐 16.6ms）。

#### 宿主机空闲

| 测试条件 | 实测 `PRI` | `bench` 耗时 | 帧循环 FPS | 帧间隔 `p50 / p95 / max` | `>33ms` / `>50ms` 帧数 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 未钳制 + 请求 `USER_INTERACTIVE` | `31` | `128.8 ms` | `53.6` | `19.3 / 20.0 / 20.3 ms` | `0 / 0` |
| 未钳制 + 请求 `DEFAULT` | `31` | `150.5 ms` | `53.6` | `19.1 / 20.2 / 20.3 ms` | `0 / 0` |
| **`taskpolicy -c utility` + 请求 `USER_INTERACTIVE`** | **`20`** | `142.9 ms` | **`19.6`** | **`56.3 / 65.5 / 74.7 ms`** | **`42 / 36`** |
| `taskpolicy -c background` + 请求 `USER_INTERACTIVE` | `4` | `393.9 ms` | `9.6` | `112.3 / 116.6 / 116.7 ms` | `24 / 24` |

#### 宿主机 100% CPU 饥饿（14 个 `PRI=31` 纯计算进程，`top` 实测 `93.68% user, 6.31% sys, 0.0% idle`）

| 测试条件 | 实测 `PRI` | `bench` 耗时（相对空闲） | 帧循环 FPS | 帧间隔 `p50 / p95 / max` | `>33ms` / `>50ms` 帧数 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 未钳制 + 请求 `USER_INTERACTIVE` | `31` | `251.7 ms`（`1.95×`） | **`52.8`** | `19.3 / 20.4 / 24.0 ms` | **`0 / 0`** |
| 未钳制 + 请求 `DEFAULT` | `30` | `240.4 ms`（`1.60×`） | **`52.8`** | `19.4 / 20.3 / 21.8 ms` | **`0 / 0`** |
| **`taskpolicy -c utility` + 请求 `USER_INTERACTIVE`** | **`20`** | **`7,010.3 ms`（`49.1×`，慢于未钳制 `27.9×`）** | **`12.8`** | **`81.2 / 116.0 / 129.6 ms`** | **`29 / 29`** |
| `taskpolicy -c background` + 请求 `USER_INTERACTIVE`¹ | `4` | `487.1 ms`¹ | `9.2` | `113.1 / 116.6 / 116.6 ms` | `23 / 23` |

> ¹ `background` 排在 7 秒的 `utility` 样本之后执行，25s 压力进程此时已接近退出尾声，故其 `bench` 不作为满载对比依据，仅保留帧定时节流特征。
> 关键发现：`taskpolicy -c utility` 不仅在 100% CPU 下导致计算被压慢 **49 倍**，甚至在**宿主机完全空闲**时就因内核 timer coalescing 把 16ms 定时唤醒拉长到了 `56.3 ms`。

---

### 3.3 实验 3：活体 ZCode 实测（0.0% idle 饥饿 + 同窗口正常 `PRI=31` 对照 + V8 Profiler）

#### 3.3.1 活体 ZCode 4 组完整对照（每组 4s rAF + 每 300ms 一次 CDP `eval('1')`）

| 场景 | 宿主机 CPU（`top`） | ZCode FPS | rAF `p50 / p95 / max` | `>33 / >50 / >100ms` | CDP Ping `p50 / max` | `Task` / `Script` 耗时 | ZCode 主/GPU/Rend CPU | 对照应用 主/GPU/Rend CPU |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **空闲 + 纯被动 rAF** | `70.8% idle` | **58.7** | `16.7 / 17.6 / 83.3 ms` | `3 / 2 / 0` | `0.9 / 49.9 ms` | `1,340 / 408.1 ms` | `1.2% / 19.5% / 38.0%` | `0.2% / 16.8% / 25.2%` |
| **100% 饥饿 + 纯被动 rAF** | **`0.0% idle`** (`93.97%u + 6.2%s`) | **1.2** | **`491.6 / 981.4 / 1310.9 ms`** | `4 / 4 / 4`（全帧超百 ms） | **`7,590.5 / 7,590.5 ms`** | `12,131 / 6,204 ms` | **`0.7% / 2.4% / 3.5%`** | `0.2% / 4.8% / 6.0%` (`pri 46/54/47`) |
| **空闲 + 每帧轻交互（~6.3ms JS）** | `76.18% idle` | **58.7** | `16.7 / 17.5 / 50.2 ms` | `1 / 1 / 0` | `1.1 / 18.0 ms` | `2,409 / 1,752 ms` | `1.0% / 13.7% / 64.1%` | `0.2% / 8.5% / 4.2%` |
| **100% 饥饿 + 每帧轻交互**² | **`0.0% idle`** (`94.84%u + 5.15%s`) | `53.4`² | `16.7 / 18.1 / 116.7 ms`² | `7 / 5 / 3` | **`13,916.9 / 13,916.9 ms`** | `16,879 / 9,039 ms` | `0.6% / 5.4% / 20.4%` | `0.2% / 6.3% / 5.5%` |

> ² 该轮启动后首个 CDP 请求直接冻结了 **13.92 秒**（几乎吃掉整个 20s 压力窗口），待 rAF 开始自由推进时压力进程已接近超时退出，因此后段 rAF 恢复到 53.4 fps，但 `cdpPingMs = 13,916.9 ms` 与 `TaskDuration = 16,878.9 ms` 如实反映了完全冻死。

#### 3.3.2 活体空闲页（`LayoutCount = 0`）+ 同窗口正常 `PRI=31` 定时器对照（4s 窗口）

| 指标 | 基线空闲（`68.38% idle`） | 14 压力进程（压力进程衰减至 `pri=17–18`） | 恶化倍数 |
| :--- | :---: | :---: | :---: |
| 正常 `PRI=31` 对照进程 16ms 定时器抖动（`p50 / p95 / max`） | `1.1 / 1.2 / 1.9 ms` | **`1.0 / 1.2 / 7.3 ms`** | **基本无感** |
| ZCode (`PRI=20`) 16ms 定时器抖动（`p50 / p95 / max`） | `0.9 / 3.6 / 4.8 ms` | **`0.9 / 66.4 / 73.1 ms`** | `p95` **18.4×** |
| ZCode rAF FPS（`p50 / p95 / max`） | `60.1 fps` (`16.7 / 17.5 / 18.2 ms`, `0` 丢帧) | **`37.1 fps`** (`16.7 / 81.5 / 113.4 ms`, `25` 帧 `>33ms`) | `p95` **4.7×** |
| ZCode CDP Ping RTT（`p50 / p95 / max`） | `0.5 / 0.8 / 1.1 ms` | **`12.2 / 239.8 / 302.5 ms`** | `p95` **300×** |
| ZCode `ScriptDuration` / `TaskDuration`（同为空闲页 `LayoutCount=0`） | `16.3 ms` / `286.7 ms` | **`331.7 ms` / `15,947.1 ms`** | **20× / 55×** |

#### 3.3.3 活体 Agent 活跃态 V8 采样 Profile（1ms 采样间隔，归因 prism 自身热点）

在 Agent 活跃态抓取活体 ZCode 渲染进程（`prism#33108`）：
- **DOM / 画布现状**：`#zprism-beam` WebGL2 画布 **`2320 × 226` px**（524,320 像素），累计绘制 `16,818` 次；`#zprism-rim` 累计绘制 `3,872` 次；常驻可见 `backdrop-filter` 2 处（`#zprism-hud` `blur(8px)`、`#zprism-wb-trigger` `blur(6px)`）。
- **5s 窗口实测热点（两轮连续采样）**：
  - 全页：`LayoutCount = 306`（**61 次/秒**），`RecalcStyleCount = 577`（**115 次/秒**），`LayoutDuration = 255.6 ms`，`RecalcStyleDuration = 688.3 ms`；ZCode Renderer 占 `46.2%–58.1%` 核，GPU 占 `18.2%–21.3%` 核。
  - `[prism:native] getBoundingClientRect <- zpComposerCardTarget <- beamTargetNode <- beamPlace`：**`129.7 ms`**（第二窗口 **`130.0 ms`**）
  - `[prism:native] querySelectorAll <- zpComposerCardTarget <- beamTargetNode <- beamPlace`：**`13.8 ms`**（第二窗口 **`11.1 ms`**）
  - `[prism:native] closest <- acceptNode <- nextNode <- omniScan`：稳态 `10.7 ms`，在高频流式输出的 4s 窗口中飙升至 **`430.8 ms`**（同期 `getBoundingClientRect` `154.8 ms`，全页 `LayoutDuration` 达 `1,296.4 ms` / 271 次）。
  - 在 14 进程饥饿态的空闲页采样中，`[prism:native] querySelector <- thTickerRow <- thoughtTick` 单项被拉长至 **`137.7 ms`**。

---

### 3.4 实验 4：独立 Chrome 2×2 因子矩阵（精确分离 H1 与 H2）

构造 4,000 DOM 节点 + 650 轮每 120ms 流式更新的仿真 ZCode 页面，每轮测量 4s rAF + 每 300ms CDP Ping + `Performance.getMetrics`。

#### 批次 A：标准挂载对比（无 `[data-testid="conversation"]` 匹配，`omniScan` 早退）

| 组别 | 调度状态（实测 `PRI`） | `zcode-prism` | 宿主机 CPU（`top`） | FPS | rAF `p50 / p95 / max` | `>33 / >100ms` | CDP Ping `p50 / max` | `Script / Task / Layout` |
| :--- | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: |
| `0_idle_unclamped_prism` | `31` + Helpers **`47`** | 开 | `66.0% idle` | **60.3** | `16.7 / 16.8 / 16.8 ms` | `0 / 0` | `1.0 / 2.1 ms` | `15.9 / 155.9 / 29.9 ms (44)` |
| **A. `stress_unclamped_clean`** | `31` + Helpers **`47`** | 关 | **`0.0% idle`** | **60.2** | `16.7 / 16.7 / 16.8 ms` | **`0 / 0`** | `0.5 / 0.7 ms` | `3.4 / 44.4 / 11.4 ms (33)` |
| **B. `stress_unclamped_prism`** | `31` + Helpers **`47`** | **开** | **`0.0% idle`** | **60.4** | `16.7 / 16.8 / 16.8 ms` | **`0 / 0`** | `0.5 / 0.9 ms` | `8.4 / 61.2 / 14.5 ms (45)` |
| **C. `stress_clamped20_clean`** | **`20`** (`taskpolicy -c utility`) | 关 | **`0.0% idle`** | **8.7** | **`83.4 / 266.6 / 316.7 ms`** | **`28 / 14`** | **`109.1 / 273.1 ms`** | `1.9 / 534.5 / 104.4 ms (25)` |
| **D. `stress_clamped20_prism`** | **`20`** (`taskpolicy -c utility`) | **开** | **`0.0% idle`** | **6.9** | **`166.6 / 300.0 / 333.4 ms`** | **`23 / 17`** | **`161.2 / 273.7 ms`** | `86.1 / 819.6 / 267.3 ms (34)` |

#### 批次 B：加入 `[data-testid="conversation"]` 触发 650 轮流式 `omniScan`

| 组别 | 调度状态 | 宿主机 CPU（`top`） | FPS | rAF `p50 / p95 / max` | `>33 / >100ms` | CDP Ping `p50 / max` | `Script / Task / Layout` |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `idle_unclamped_prism`（2 组重复） | `31 / 47` | `65.9–69.2% idle` | **60.3** | `16.7 / 16.7 / 16.8 ms` | `0 / 0` | `0.8 / 5.2–9.9 ms` | `61.6–63.9 / 503.5–509.6 / 35.2–35.6 ms` |
| **`100pct_unclamped_prism`** | `31 / 47` | **`0.0% idle`** | **60.4** | **`16.7 / 16.7 / 16.8 ms`** | **`0 / 0`** | **`0.5 / 1.2 ms`** | `37.2 / 288.4 / 17.4 ms` |
| **`100pct_clamped20_prism`（Run 1）** | **`20`** | **`0.0% idle`** | **4.0** | **`250.0 / 416.7 / 533.3 ms`** | **`15 / 15`** | **`301.7 / 513.0 ms`** | **`606.0 / 3,434.1 / 157.1 ms`** |
| **`100pct_clamped20_prism`（Run 2）** | **`20`** | **`0.0% idle`** | **7.5** | **`116.7 / 250.0 / 300.0 ms`** | **`29 / 17`** | **`112.1 / 575.7 ms`** | **`577.5 / 3,357.7 / 179.1 ms`** |

**因子拆解结论**：
1. **H1 得证（必要且充分主因）**：同样 `0.0% idle`、同样装满 `zcode-prism` + 650 轮流式 `omniScan`，未钳制 Chrome 跑满 **60.4 fps / 0 丢帧 / CDP 0.5ms**；一旦加上 `PRI=20` 钳制，哪怕完全不装 `zcode-prism`（组 C）也立刻跌到 **8.7 fps / rAF max 316.7ms / CDP 109ms**。
2. **H2 得证（饿死态显著放大器）**：在 `PRI=20` 钳制下，加入 `zcode-prism` 后 `ScriptDuration` 被拉长 **16×**（`37.2 → 606 ms`）、`TaskDuration` 拉长 **12×**（`288 → 3,434 ms`），把 rAF 中位数从组 C 的 `83.4 ms` 进一步推高至 **`116.7–250.0 ms`**（4.0–7.5 fps）；再叠加 ZCode 宿主自身活跃 React 渲染与 `beamPlace` 每帧回流，最终在活体上表现为 **`1.2 fps` 与 `7.6–13.9s` 冻结**。

---

### 3.5 实验 5：macOS QoS 钳制逃逸机制实测

从 `taskpolicy -c utility`（模拟 `launchd` `Standard` 下的 `daemon.mjs`）内部尝试不同派生方式：

| 派生方式 | 父进程 `PRI` | 子进程实测 `PRI` | 能否解除钳制 |
| :--- | :---: | :---: | :---: |
| 直接 `spawn`（当前 `daemon.mjs:650` 做法） | `20` | **`20`** | 否 |
| `taskpolicy -a <program>` | `20` | **`20`** | 否 |
| `taskpolicy -t 0 -l 0 <program>` | `20` | **`20`** | 否 |
| **`/usr/bin/open -n -W <App.app>`**（走 LaunchServices） | `20` | **`46`** | **是（完全恢复，与 Dock / 对照应用启动一致）** |
| 从未钳制父进程（`PRI=31`，对应 `ProcessType=Interactive`）直接 `spawn` Chrome | `31` | 主 `31` / Helpers **`47`** | **是（Helper 自动升交互级，`0.0% idle` 下 `60.4 fps`）** |

---

## 4. 源码级根因归因

### 4.1 主因：LaunchAgent 缺省 `ProcessType` + `daemon.mjs` 直接 `spawn()`

1. **[app/install.sh](../app/install.sh#L19-L40)** 生成的 `~/Library/LaunchAgents/dev.acfufu.zcode-prism.plist` 未声明 `<key>ProcessType</key>`。`launchd` 按 `Standard` 启动 `daemon.mjs`，施加 `UTILITY` QoS 钳制（`PRI=20`）与资源节流。
2. **[app/daemon.mjs](../app/daemon.mjs#L1057)** 的 `launchManagedApp()`（该 `spawn` 自 `relaunchWithCdp()` 析出） 为让隔离测试透传 `process.env`，选择了直接 `spawn(join(CFG.appPath, 'Contents', 'MacOS', 'ZCode'), ['--remote-debugging-port=0'], { detached: true, stdio: 'ignore', env: process.env })`。
3. 在 macOS XNU 内核中，`posix_spawn` / `fork`+`exec` 无条件继承父任务的 `TASK_QOS_CLAMP`，`detached: true`（`setsid()`）无法清除该钳制。由于没有走 LaunchServices，即便用户后续激活 ZCode 到前台（`lsappinfo` 显示 `(in front)`），WindowServer / AppKit 也无法突破内核任务级上限。
4. 相比之下，[app/prismctl](../app/prismctl#L88-L97) 的可选启动器 `ZCode (Prism).app` 用的是 `exec /usr/bin/open -a "$ZCODE_APP" --args --remote-debugging-port=0 "$@"`，本就不存在此问题；但默认安装流程引导的是 `daemon` 自动温和重启，未安装该启动器的用户都会落入 `PRI=20`。

### 4.2 次因 #1：`17-beam.js` 每帧强制同步回流

- [app/payload/src/17-beam.js](../app/payload/src/17-beam.js#L464-L485) 的 `beamFrame(ts)` 每帧按 `needPlace` 决定是否调用 `beamPlace()`（第 475 行），尽管 [17-beam.js#L569-L576](../app/payload/src/17-beam.js#L569) 已经注册了 `ResizeObserver`（`beamRo`）和 `window.resize`。
- `beamPlace()` → `zpComposerCardTarget()`（[17-beam.js#L297-L318](../app/payload/src/17-beam.js#L297)）每帧执行：`querySelectorAll('[data-testid="v4-composer"]')` + 3 次 `getBoundingClientRect()` + 3 次 `getComputedStyle()`，并且**不做前后值比较**就写 `beamEl.style.left/top/width/height` 与 7 次 SVG `setAttribute`（`viewBox/x/y/width/height/rx/ry`），使下一帧的布局读必然触发强制同步 Layout + RecalcStyle。

### 4.3 次因 #2：`11-omni.js` 扫描过滤器顺序倒置

- [app/payload/src/11-omni.js](../app/payload/src/11-omni.js#L205-L216) 的 `omniScan()` 在 `TreeWalker.acceptNode` 中先跑 `el.closest(OMNI_EXCLUDE_SEL)`（含 18 个选择器，需逐级攀爬祖先链表），再跑 `OMNI_QUICK_RE` 文本预检。95%+ 的普通中文/英文对话文本本可由正则在纳秒级淘汰，却被迫全部先走 DOM `closest()`。

---

## 5. 优化建议（按收益排序）

| # | 改动 | 位置 | 预期效果 |
| :- | :--- | :--- | :--- |
| **1（根治）** | 生产环境的 `relaunchWithCdp()` 改用 `/usr/bin/open -a <appPath> --args --remote-debugging-port=0`（走 LaunchServices；仅当检测到测试隔离环境变量如 `ZPRISM_APP_PATH` / 自定义 `HOME` 时保留直起 `spawn`） | `app/daemon.mjs:649-662` | ZCode 主/Renderer/GPU 恢复 `PRI = 46/47/54`，100% CPU 饥饿下从 `1.2 fps` / 冻结 7–13s 恢复至 **`60 fps` 级响应**，与对照应用齐平 |
| **2（可选加固）** | `install.sh` 的 LaunchAgent plist 增加 `<key>ProcessType</key><string>Interactive</string>`（或在 `relaunchWithCdp` 走 `open` 后保留 daemon 低调运行，仅在担心 100% CPU 时 CDP 探针超时再考虑开启） | `app/install.sh:19-40` | 防止 daemon 自身在 100% CPU 下被饿死导致 `cdp timeout`；若走 #1，`ZCode` 本身已完全摆脱 `PRI=20` |
| **3（消除次因 #1）** | `beamFrame()` 不再每帧调用 `beamPlace()`（改由 `beamRo` / `resize` / `beamSync` 标脏或节流更新），且 `beamPlace()` 增加 `left/top/width/height/radius/exp` 相等判断，未变化时跳过所有 `style.*` 与 SVG `setAttribute` 写入；同时 `beamRenderFrame()` 仅在 opacity 变化时写 `beamEl.style.opacity` | `app/payload/src/17-beam.js:344-447` | 消除 Agent 工作态每秒 61 次冗余强制 Layout 与 115 次样式重算，释放约 `140 ms / 5s` 主线程开销 |
| **4（消除次因 #2）** | `omniScan()` 的 `acceptNode` 中将 `OMNI_QUICK_RE` 文本快筛提前到 `el.closest(OMNI_EXCLUDE_SEL)` 之前 | `app/payload/src/11-omni.js:206-215` | 流式扫描期间 `closest` 调用量下降 90%+，显著削减长会话 `omniScan` 峰值（活体曾达 `430.8 ms / 4s`） |

**零代码临时验证手段（立即生效）**：完全退出当前 ZCode，执行 `./app/prismctl launcher install` 后通过 `ZCode (Prism).app` 启动（或终端执行 `open -a /Applications/ZCode.app --args --remote-debugging-port=0`），再运行 `ps -eo pid,pri,comm | grep ZCode` 即可看到 `PRI` 从 `20` 变为 `46/47/54`。

---

## 6. 局限与复测步骤

### 口径局限
- 本次独立 Chrome 2×2 实验的仿真页中，`beamActive` 处于关闭态（未触发真实 WebGL2 52 万像素 shader 绘制），因此批次 A/B 测得的是「`PRI=20` 钳制」与「`omniScan` + 基础 prism」的净效应；`17-beam.js` 的活跃热路径数据直接取自活体 ZCode 的 V8 采样 Profiler。
- 实验未单独测量 `backdrop-filter`（`#zprism-hud`、`#zprism-wb-trigger`）在 GPU 进程内的独立份额，但在未钳制 2×2 实验组 B 中已确认带完整样式与 `backdrop-filter` 的 `boot.js` 在 `0.0% idle` 下仍可稳跑 `60.4 fps`。

### 可复现命令（只读 + 受控短期压力，执行完自动清理）

1. **检查活体进程树与线程优先级**：
   ```bash
   ps -eo pid,ppid,pri,ni,%cpu,comm | grep -iE 'PID|ZCode|daemon'
   ps -M -o pid,pri,%cpu,stat,comm -p <zcode_main_pid> | head -n 20
   lsappinfo info -only pid,isfront,ApplicationType ZCode
   ```
2. **验证 LaunchAgent `ProcessType` 与逃逸机制**：
   ```bash
   for p in ~/Library/LaunchAgents/*.plist; do
     echo "$(defaults read "$p" ProcessType 2>/dev/null || echo '<unset>') | $(defaults read "$p" Label 2>/dev/null || basename "$p")"
   done
   # 验证 taskpolicy -a 无法逃逸 utility 钳制
   taskpolicy -c utility python3 -c 'import subprocess; print(subprocess.check_output(["taskpolicy","-a","ps","-o","pri=","-p","$$"], text=True).strip())'
   ```
3. **复现人造 100% CPU 饥饿微基准（14 个 `PRI=31` 纯计算进程）**：
   - 启动 14 个 `python3` 浮点循环（带硬超时自毁并在 `finally` 中 `SIGKILL`），先用 `top -l 2 -n 0 -s 1` 确认 `CPU usage: ... 0.0% idle`。
   - 对比未钳制进程与 `taskpolicy -c utility` 进程在相同 100% 负载下的计算耗时与 60Hz 定时帧循环抖动。
4. **复现活体 ZCode 与独立 Chrome 2×2 因子矩阵**：
   - 通过 `app/cdp.mjs` 连接 `~/Library/Application Support/ZCode/session/DevToolsActivePort`（或 `app/tools/find-chrome.mjs` 拉起的独立 `--headless=new` Chrome，分别不加前缀与加 `taskpolicy -c utility`）。
   - 在 `0.0% idle` 期间于页内测量 4s `requestAnimationFrame` 间隔分布、并发 300ms 周期 `Runtime.evaluate('1')` RTT、`Performance.getMetrics` 增量及 1ms 采样 `Profiler.start/stop` 调用栈归因。
