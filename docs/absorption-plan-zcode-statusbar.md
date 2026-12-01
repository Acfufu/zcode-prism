# 外部参考评估与分期吸收计划：ByteRax/zcode-token-usage-statusbar

- **日期**：2026-12-01（2026-12-02 闭环归档）
- **状态**：Completed（Phase 1 `v0.10.0`、Phase 2 `v0.10.1`、Phase 3 `v0.10.2` 已全部交付验收闭环；Phase 4 延后为备忘预案）
- **评估对象**：[`ByteRax/zcode-token-usage-statusbar`](https://github.com/ByteRax/zcode-token-usage-statusbar)（静态审查基线：`v1.5.29` / `2fcc6d0`）
- **本仓基线**：`zcode-prism` `v0.9.3`（`app/data.mjs`、`app/daemon.mjs`、`app/payload/boot.js`、`.github/workflows/ci.yml`）
- **法务边界**：严格遵循净室独立实现纪律——仅借鉴公开协议、统计口径、SQLite 优化思路与静态治理模式，**零代码拷贝**。

---

## 1. 参考项目核心评估摘要

> 完整评估基于仓库源码、规格文档、发布历史与 GitHub 元数据的只读静态审查（未在本机安装或执行其脚本及测试）。

### 1.1 架构与体量画像
- **产品形态**：名义为 Token 状态栏，实际已演进为重型全功能套件（速度 V3、20+ 厂商配额、系统/Electron/插件资源与性能中心、提示词润色、自动压缩阈值改写、模型拉取探测、项目自定义图标、SSH/WSL 远端、移动端油猴中继、WorkBuddy 适配）。
- **体量与栈**：零第三方运行时依赖（Python 3.8+ 标准库 + 原生 JS + Electron CJS）；核心代码 23.4 万+ 行，其中 `overlay.js` 达 45,413 行（3.5MB，45 个分片裸文本拼接共享双层 IIFE 闭包），配 263 个测试文件、157 份规格文档（3.0MB）与 8 份分层规则（372KB）。
- **四层混合注入架构**：
  1. ZCode 4.0 原生扩展壳（`extension-main.cjs`、`slots: nav.primary / sidePane.launcher`、`ui://` 沙箱页）+ MCP + 斜杠命令（卸载浮层后可退化为 Zero-Patch 模式）；
  2. 改写 `app.asar` 入口追加 ESM dynamic import + `renderer_bridge.py` 渲染桥（带 React Fiber 回退）；
  3. 按 SHA256 白名单直接改写 `<resources>/glm/zcode.cjs`（自动压缩阈值 + 默认关闭的 `fetch`/`http.request` 抓包钩子）；
  4. `inject-main.cjs`（唯一冷文件）+ 8 个主进程 `.cjs` 子模块按 `mtime` 热换 + 常驻 `zusage.py serve` JSON-line 进程。

### 1.2 值得借鉴的硬核实践
1. **SQLite 速率与聚合工程**：只读连接空闲 60s 释放防堵 WAL checkpoint；WAL 三件套 `mtime` 触发；`model_usage` 表 `max(rowid)` 水位缓存；速率窗口区分普通请求与含思考请求，并用 `(reasoning_tokens, TTFT)` 最小二乘斜率 `< 2.0 ms/token` 自动识别「首块即落章」provider；加权总计 `Σoutput / Σgen_ms` 杜绝算术平均失真；子代理通过 `session.parent_id` 与回执 `agentId:` 硬关联。
2. **高感知小件**：GLM Coding Plan 的编码套餐重置卡状态提醒与模型选择器峰谷时段倍率徽标。
3. **静态一致性棘轮（Ratchet）**：通过脚本 + 基线指纹约束样式与结构，只许收敛不许劣化；对实测证据诚实分级（Tier 1 `verified` vs Tier 2 `experimental`）。
4. **ZCode 4.0 原生扩展接口样本**：验证了官方已开放 `nav.primary` / `sidePane.launcher` 槽位与 `ui://` 沙箱页。

### 1.3 必须避开的风险与反模式
1. **强侵入二进制改写**：修改 `app.asar` 与 `zcode.cjs` 且 SessionStart 自动安装恒开；一旦官方开启 `EmbeddedAsarIntegrityValidation=1` 或收紧代码签名自检，主链路即失效。
2. **强制开启固定 CDP 端口 `9229`**：扩大本机提权与跨进程攻击面（显著弱于随机端口策略）。
3. **凭据面过宽与更新链缺签名**：在进程内解密宿主 `enc:v1`/`enc:v2` 与 OS Keychain、跨应用读 `~/.claude/.credentials.json`；自动更新仅验仓库/SHA256，缺 Ed25519 / Sigstore 独立签名。
4. **范围蔓延与单体维护税**：4.5 万行裸拼接 `overlay.js`、6 处分发清单强同步、15 家未真机验证的实验性额度适配器、缺失 GitHub Actions 测试 CI。

---

## 2. 吸收红线（Non-Goals）

在落地任何能力前锁定以下不变量：

- **零磁盘篡改**：不触碰 `app.asar` 与 `resources/glm/zcode.cjs`；坚持 launchd 外置 daemon + `--remote-debugging-port=0` 随机端口 + 显式确认弹窗 + 3 连败挂起。
- **不扩大凭据接触面**：只读现有 `~/.zcode/v2/config.json` 明文凭据；不解密 `credentials.json` / OS Keychain，不跨应用读取其他工具凭据，不铺开多厂商实验性配额适配器。
- **严守产品克制**：不引入系统监控中心、Electron 性能补丁、项目自定义图标、提示词润色、状态轮播、油猴远控、WorkBuddy 适配；所有新增能力服务于「光学美学 + 工作台效率 + 精炼遥测」主轴。
- **零 npm 运行时依赖**：继续纯 Node 24（含内置 `node:sqlite`）+ 浏览器原生能力，不引入 Python 运行时依赖。

---

## 3. 分期实施路线图

按「价值密度 × 架构契合度 × 低风险」拆分为 3 个主线迭代 + 1 个可选技术预研，每期均可独立交付、独立回滚，并通过现有 `launchctl kickstart` 零重启热升级验证。

---

### Phase 1（`v0.10.0`）：数据面工程加固 + 真实速率 / TTFT / 子代理遥测

**目标**：消除 `app/data.mjs` 四个底层短板，并基于本机 `db.sqlite` 已验证列补齐严谨的速率与子代理遥测。

> 已对本机 `~/.zcode/cli/db/db.sqlite` 执行 `PRAGMA table_info` 实证：
> - `model_usage` 实含：`session_id, turn_id, query_source, provider_id, model_id, status, started_at, first_token_at, completed_at, duration_ms, time_to_first_token_ms, input_tokens, output_tokens, reasoning_tokens, cache_creation_input_tokens, cache_read_input_tokens`
> - `session` 实含：`id, parent_id, directory, ...`

#### 1.1 `app/data.mjs` 底层加固
- **SQLite 只读句柄空闲释放**：当前模块级 `_db` 打开后永不关闭，可能阻塞 WAL checkpoint。改为记录最后查询时间戳，空闲超过 `60_000ms` 自动 `close()` 并置空，下次查询按需惰性重开；提供 `closeUsageDb()` 供测试与 daemon 退出收尾。
- **WAL `mtime` 感知 + `max(rowid)` 水位缓存**：
  - 导出 `dbStamp()`：同时 `statSync` 检查 `USAGE_DB` 与 `${USAGE_DB}-wal` 的最大 `mtimeMs`（文件缺失容错）。
  - 在 `app/daemon.mjs` 的 3s `tick()` 中比对 `dbStamp()`：数据库落盘变化时触发**局部数据推送**（仅刷新本地 `usage` / `ctx` / `speed`，不连带触发远程 quota HTTP 请求；受最小节流间隔如 `2500ms` 保护），将对话结束后的数值刷新延迟从最多 60s 降至 2–3s。
  - `fetchUsage()` / `fetchSpeed()` 使用 `(dbPath, maxRowid)` 水位缓存：流式阶段 `model_usage` 水位未变时直接复用上次聚合结果。
- **凭据热重载与 401/403 退避**：
  - `credentials()` 改为追踪 `V2_CONFIG` 的 `mtimeMs`（变动自动重读，不再因切换账号或 JWT 刷新而卡死旧凭据）。
  - 为远程接口按凭据指纹（`sha256` 前 16 位）维护 401/403 冻结状态：鉴权失败后暂停该源自动轮询，直到凭据指纹变化自动解冻。

#### 1.2 速率、TTFT 与子代理聚合口径（`fetchSpeed()`）
- **样本过滤**：仅纳入 `status = 'completed'` 且为主对话请求（排除 `query_source = 'subagent'` 及辅助请求）的有效段，有效生成耗时限定 `200ms <= gen_ms < 3_600_000ms`。
- **生成窗口判定**：
  - 普通请求（`reasoning_tokens = 0`）：`gen_ms = completed_at - first_token_at`。
  - 含思考请求（`reasoning_tokens > 0`）：默认 `gen_ms = completed_at - started_at`；若同一 `provider_id` 历史有效思考样本数 `>= 5` 且 `(reasoning_tokens, time_to_first_token_ms)` 最小二乘斜率 `< 2.0 ms/token`（说明首字在思考前流出，即「首块即落章」），则改用 `completed_at - first_token_at`，避免大上下文预处理时间拉低速率。
- **聚合方式**：当前活会话（沿用 `fetchContext()` 的 `session_runtime_presence` 优先、全局最新兜底口径）加权均速严格按 `Σoutput_tokens / (Σgen_ms / 1000)` 重算，不做逐轮算术平均；同时返回最近有效段的 `lastTps` 与 `lastTtftMs`。
- **子代理消耗**：按 `session.parent_id = 当前活会话 id` 聚合关联子会话在 `model_usage` 中的累计 `input_tokens + output_tokens`（注：`input` 已含 `cache_read`、`output` 已含 `reasoning` 或按库实测核对不重复相加），30s 内有完成/活跃记录时标 `subagentActive: true`。
- **返回快照形状**：
  ```js
  {
    sessionId,
    sessionAvgTps,   // number | null
    lastTps,         // number | null
    lastTtftMs,      // number | null
    sampleCount,     // number
    subagentTokens,  // number
    subagentActive,  // boolean
  }
  ```

#### 1.3 `app/payload/boot.js` UI 落点
- **HUD 紧凑遥测行**：在 HUD 面板配额/今日用量区增加一行精炼读数（例如 `68.4 t/s · TTFT 1.2s`）；无有效样本时整行隐藏，不占高度。
- **上下文试管 Popover 拆解**：在既有 `fill / input / output / cache` 拆解下方增加轻量速率区（会话均速 / 上轮速度 / TTFT），有子代理消耗时展示子代理累计行。
- **编程 API**：暴露 `window.__zprism.getSpeed()`；所有新 DOM 位于既有 HUD / 试管 Popover 容器内，无需新增顶层挂载节点。

#### 1.4 验证门禁
- 新增纯 Node 离线单测 `app/tools/data-plane-test.mjs`：覆盖 SQLite 句柄空闲关闭、WAL stamp 变更检测、水位缓存命中/失效、三类速率窗口与斜率判定、加权均速、子代理 `parent_id` 聚合、凭据 mtime 热重载与 401 指纹冻结/解冻。
- 新增活体回归 `app/tools/uitest-v10.mjs` + 既有全套回归（`v02`–`v08`）+ `launchctl kickstart` 零重启热升级实测。

---

### Phase 2（`v0.10.1`）：同源高感知配额小件（重置卡徽标 + 峰谷倍率）

**目标**：在不引入任何新凭据来源的前提下，落地两个日常感知极强的 GLM Coding Plan 实用提示。

#### 2.1 编码套餐重置卡状态（只读）
- **数据面**（`app/data.mjs`）：
  - 新增 `fetchResetStatus()`，仅调用只读接口 `https://zcode.z.ai/api/v1/coding-plan/reset/status`。
  - 请求头完全复用现有 `fetchMcpPool()` 契约：`Authorization: Bearer ${jwt}`、`X-Bigmodel-Authorization: Bearer ${apiKey}`、`Bigmodel-Target-Type: PERSONAL`。
  - **硬红线**：只做只读状态查询，绝不调用任何核销、领取或写接口。
  - 白名单解析 `available_five_hour_resets` / `available_week_resets` 并过滤已过期卡；独立 2min TTL + 失败退避；缺失 JWT、401/403、团队套餐或字段异常一律 fail-closed 返回 `null`。
- **UI 落点**（`app/payload/boot.js`）：
  - 按周期分挂两枚主题自适应胶囊徽标：`fiveHour > 0` 挂于 `5H` 配额行标题右侧（`#zp-reset-5h`，如 `↺ 1`），`weekly > 0` 挂于 `WEEK` 配额行标题右侧（`#zp-reset-week`，如 `↺ 2`），各自 hover/title 显示对应类型的张数与最近到期时间；
  - 若某周期配额行未拉取到但存在对应可用卡，回退渲染至单独 `RESET` 行；无卡、缺失 JWT 或失败时零渲染。

#### 2.2 模型选择器峰谷时段倍率徽标（纯本地计算）
- **前置核查**：复用并扩展 `app/tools/probe-model-menu2.mjs` 对当前活体 ZCode 4.x 做只读 DOM 复核，确认 `composer-model-panel` 内 GLM 模型条目的稳定 selector（`[role="option"][data-testid^="chat-model-select-item-"]`）与属性。
- **配置与计算**：
  - 在 `app/config.default.json` 中新增可选配置 `peakBadge`（默认 `"on"`，支持 `"off"` 关闭）与可选覆盖规则表 `peakBadgeRules`（默认内置 GLM Coding Plan 工作日 14:00–18:00 `Asia/Shanghai` 高峰 vs 非高峰双档参考倍率：`GLM-5.4` `2.00×/0.67×`、`GLM-5.3-Flash` `0.60×/0.20×`、`GLM-5.3` `3.00×/1.00×`、`GLM-5` `3.00×/2.00×`，按最长前缀大小写不敏感匹配，未收录模型静默不显示）。
  - 纯本地时间计算，零外部请求。
- **UI 落点**（`app/payload/boot.js`）：
  - 在模型选择器打开时，为匹配前缀的 GLM 模型行右侧注入轻量倍率胶囊（如 `0.67×` / `2.00×`），颜色严格使用 `--color-*` 语义变量适配暗/亮三套主题；tooltip 明示「参考倍率（高峰/非高峰时段）」。
  - `daemon.mjs` `UNMOUNT_SNIPPET` 与 `boot.js` `zpSweepStale()` 同步登记清理标记（`data-zprism-peak`）。

#### 2.3 验证门禁
- 扩展 `app/tools/data-plane-test.mjs`：覆盖重置卡 stub 正常/过期过滤/无卡/401/畸形载荷 fail-closed；覆盖峰谷时段边界（工作日 13:59 / 14:00 / 17:59 / 18:00、周末、自定义规则覆盖）。
- 扩展活体套件 `app/tools/uitest-v10.mjs`：覆盖重置卡徽标注入/隐藏、模型面板峰谷徽标渲染与主题跟随、unmount 零残留。

---

### Phase 3（`v0.10.2`）：工程护城河（静态一致性棘轮 + CI 门禁补全）

**目标**：建立轻量自动化静态守卫并接入 GitHub Actions，让架构红线由机器强制执行。

#### 3.1 新增纯 Node 静态校验套件 `app/tools/static-ratchet-test.mjs`
1. **UNMOUNT 闭合守卫**：静态提取 `boot.js` / `sandbox.js` 挂载的 DOM ID、`<style>` ID、`data-zprism-*` 属性，核对是否全部被 `daemon.mjs` `UNMOUNT_SNIPPET` 与 `boot.js` `zpSweepStale()` 覆盖。
2. **document-start 顶层纯声明守卫**：检查 `boot.js` / `sandbox.js` 在 `DOMContentLoaded` 回调之外无直接 DOM 读写（锁死 v0.9.3 根治的 document-start 挂载死锁）。
3. **脚本边界与版本守卫**：锁死 `daemon.mjs` 中 `UNMOUNT_SNIPPET` 与 `PORT_FILE` 的结构边界（防止破坏测试正则提取）；校验 `PRISM_VERSION` 合法性。
4. **样式/色值棘轮（精准计分 + 软收紧提示）**：扫描 `boot.js` / `sandbox.js` / `omni-workbench.mjs` 中脱离 `--color-*` 语义变量的散落硬编码色值，**豁免主题调色板定义块（`THEMES` / `:root` token 表）与 `var(--*, fallback)` 兜底参数**，配合 `app/tools/ratchet-baseline.json`（当前 `boot.js` 散落基线 28、`sandbox.js` 锁死 0）。计数高于基线即 FAIL（硬门禁）；低于基线仍 PASS 但输出 `can tighten baseline` 提示，并提供 `--update-baseline` 显式收紧。

#### 3.2 补全 `.github/workflows/ci.yml`（双 Job 拆分）
当前 CI 仅在 `ubuntu-latest` 运行了 `omni-gateway-test`、`thought-gateway-test`、`sandbox-test`，且 3 个带 Headless Chrome 的套件硬编码了 macOS Chrome 路径导致 Linux 下静默跳过；`relaunch-guard-test` 依赖 macOS `lsof`/`ps -o lstart=`/`osascript` 无法在 Linux 运行。改为双 Job 拆分，每次 push / PR 自动执行：
- **`ubuntu-latest` 快路径 Job**：语法检查 + `omni-gateway-test` + `thought-gateway-test` + `data-plane-test`（Phase 1/2）+ `static-ratchet-test`（Phase 3），并补齐跨平台 Chrome 路径探测后全量运行 `sandbox-test`、`window-filter-test`、`persist-orphan-test`（不再静默跳过 Headless Chrome 场景）。
- **`macos-latest` 原生守护 Job**：运行 macOS 专属的 `app/tools/relaunch-guard-test.mjs`。

---

### Phase 4（备忘预案 · 延后至触发事件另立项）：ZCode 4.0 原生扩展壳评估

> **决策状态**：不排入本轮迭代（本计划在 Phase 3 `v0.10.2` 闭环归档）；仅当官方释放封堵 `--remote-debugging-port=0` 信号或明确需要零 CDP 降级版时再另行立项 Spike。

**目标**：在不触碰 `app/` 生产代码、不增加发布维护税的前提下，用独立最小 PoC 验证战略退路——若未来官方封堵 `--remote-debugging-port=0`，ZCode 4.0 原生扩展 API 能否承担只读型能力的降级入口。

- **验证问题**：
  1. `.zcode-plugin/plugin.json` 注册的 `slots: nav.primary / sidePane.launcher` 与 `ui://` 沙箱页，能否稳定访问本机 `127.0.0.1` 的 `omni.mjs` 流式网关与 `data.mjs` 数据快照？
  2. 能否以零侵入方式承载 **Omni 检视台入口 + 配额/速率面板**（明确认知：主题引擎、WebGL 试管、思考字幕仍强依赖 CDP，无法由原生扩展替代）？
- **输出**：一份简明 Go / No-Go 结论，决定是否长期双轨。

---

## 4. 变更影响面总览

| 期次 | 目标版本 | 核心改动文件 | 新增/扩展测试 | 配置兼容 |
|---|---|---|---|---|
| Phase 1 | `v0.10.0` | `app/data.mjs`、`app/daemon.mjs`、`app/payload/boot.js` | `app/tools/data-plane-test.mjs`、`app/tools/uitest-v10.mjs` | 零破坏，全自动生效 |
| Phase 2 | `v0.10.1` | `app/data.mjs`、`app/daemon.mjs`、`app/payload/boot.js`、`app/config.default.json` | 扩展 `data-plane-test.mjs`、`uitest-v10.mjs` | 新增可选 `peakBadge`（默认 `"on"`）与 `peakBadgeRules` |
| Phase 3 | `v0.10.2` | `.github/workflows/ci.yml`、`app/tools/find-chrome.mjs`（接入 `sandbox-test`/`window-filter-test`/`persist-orphan-test`/`omni-viewer-test`）、`app/daemon.mjs`、`app/payload/boot.js` | `app/tools/static-ratchet-test.mjs`、`app/tools/ratchet-baseline.json` | 零破坏，卸载补齐 `data-zprism` 与 `ps -eo` POSIX 兼容 |
| Phase 4 | 备忘预案 | 延后至触发事件另立项（不动本轮主干） | 无 | 无 |

---

## 5. 已拍板决策记录（2026-12-01）

所有前置与分期设计项均已确认：

- [x] **分期终点与 Phase 4 去留**：本计划按 Phase 1 (`v0.10.0`) → Phase 2 (`v0.10.1`) → Phase 3 (`v0.10.2`) 拆分独立交付并在 Phase 3 闭环归档；Phase 4（ZCode 4.0 原生扩展 Spike）降为备忘预案，延后至触发事件再另立项。
- [x] **速率/TTFT UI 落点**：锁定仅放入 **HUD 紧凑行（`#zp-speed`）+ 试管 Popover 拆解**，彻底关闭「每轮助手回复末尾追加速率小字」，不侵入虚拟消息流。
- [x] **配额凭据边界**：维持只读 `v2/config.json` 同源凭据（BigModel / Z.ai + 只读重置卡 `reset/status`），不解密 Keychain / `credentials.json`，不扩展多厂商。
- [x] **Phase 2.1 重置卡胶囊形态**：按 `5H` / `WEEK` 周期分挂两枚胶囊（`#zp-reset-5h` / `#zp-reset-week`，无对应行时回退 `RESET` 行，无卡/失败零渲染）。
- [x] **Phase 2.2 峰谷倍率数据策略**：`peakBadge` 默认 `"on"` + 内置静态参考表 + `config.json` `peakBadgeRules` 覆盖 + tooltip 明示「参考倍率」；未收录模型静默不显示。
- [x] **Phase 3.1 色值棘轮口径**：精准计分（豁免 `THEMES` / `:root` 调色板定义块与 `var(--*, fallback)` 兜底，仅统计散落硬编码色值：`boot.js` 基线 28、`sandbox.js` 锁 0）+ 软收紧提示（超基线 FAIL，低于基线 PASS 并提示 `--update-baseline`）。
- [x] **Phase 3.2 CI 平台矩阵**：`ci.yml` 双 Job 拆分——`ubuntu-latest` 跑跨平台套件并补齐 Linux Chrome 路径探测；`macos-latest` 跑 macOS 专属 `relaunch-guard-test.mjs`。
- [x] **交付节奏**：Phase 2（`v0.10.1`）与 Phase 3（`v0.10.2`）拆两笔独立验收、热升级与收口。
