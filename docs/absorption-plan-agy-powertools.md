# 外部参考评估与分期吸收计划：WhiteBr1ck/agy-powertools

- **日期**：2026-12-02
- **状态**：Completed（Phase A `v0.14.0`、Phase B `v0.14.1`、Phase C `v0.15.0` 已全部交付验收闭环；备忘候选按触发条件另立项）
- **评估对象**：[`WhiteBr1ck/agy-powertools`](https://github.com/WhiteBr1ck/agy-powertools)（静态源码审查基线：`v2.19.8` / `3a647a0`，MIT License，3,754 Stars，66,641 LOC，59 套测试）
- **本仓基线**：`zcode-prism` 工作区基线 `v0.13.1`（基于 `5222fc2`，9,447 LOC，零 npm 运行时依赖，`app/payload/boot.js` 4,483 行，色值棘轮基线 `boot.js: 28 / sandbox.js: 0 / omni-workbench.mjs: 133`）
- **法务边界**：虽 MIT 与 GPL-3.0 兼容，本计划延续 [`docs/absorption-plan-zcode-statusbar.md`](./absorption-plan-zcode-statusbar.md) 确立的**净室独立实现纪律**——仅吸收架构机制、算法口径、渲染与安全工程实践，**零代码拷贝**。

---

## 1. 参考项目核心评估摘要

> 完整评估基于仓库源码、发布历史、测试与 GitHub 元数据的只读静态审查（未在本机安装或执行其脚本及测试）。

### 1.1 架构与体量画像
- **产品形态**：面向 Antigravity 2.0 桌面端（Electron）的全功能原生界面增强套件，覆盖 13 种界面语言、上下文与吞吐监控、紧凑排版、会话分支与原位编辑、多账号 Keychain 切换、免 TUN 代理、多设备用量同步、SSH/WSL2 远端、自定义 CSS 热重载、外部子代理/Codex 桥接、思考翻译与意图预测、输入框/侧栏光学流光。
- **体量与栈**：66,641 行核心 JS/MJS（含 59 套 `node:test` 单测）；引入 `react-day-picker` 与 `esbuild`（仅用于打包日历组件）；核心渲染载荷高度集中（`native-ui.js` 7,936 行、`native-panels.js` 8,375 行、`native-beta-ai.js` 3,478 行、`native-sidebar-monitor.js` 2,294 行）。
- **零磁盘改写 + 深符号绑定架构**：
  1. 同样坚持**零客户端安装文件修改**，通过本地 `--remote-debugging-port=0` 与只读 SQLite/JSONL 解析运行；
  2. 借助 Antigravity 官方插件/Sidecar 机制保活，使用持久 CDP WebSocket + `Runtime.addBinding` 双向 RPC（含 `Runtime.executionContextCreated` 顶层上下文与同源校验）；
  3. **核心分歧点**：通过 `lib/native-bindings.js` 扫描 `globalThis` 并用 `Function.prototype.toString` 子串匹配 ~30 个混淆后的宿主 React 组件、Protobuf Schema、Lexical 编辑器内部对象及 `/powertools` 路由——换取了高度原生融合，但也引入了宿主更新即全线报 `compatibilityError` 的强耦合维护税。

### 1.2 值得借鉴的硬核实践
1. **技术文本无损翻译引擎**（`lib/translator.mjs`）：4 遍防冲突 `{{0}}` 占位符掩码（围栏代码块 / 行内代码 / URL / 文件路径）+ 宽容全角/空格还原 + 占位符完整性审计（丢占位符即切下一通道且绝不入缓存）+ 多免费通道粘性回退 + 剥离代码与缩写后的纯正文语种跳过 + 不劈断代码围栏的安全分段。
2. **外部编辑器精确跳行打开**（`lib/launcher.mjs`）：白名单扫描 macOS `/Applications` 与 `~/Applications` 下主流编辑器与终端，支持按各自 CLI 约定精确跳转到 `file:line:col` 或在目录打开终端。
3. **速率防失真与掉缓存诊断**（`lib/dashboard.mjs`、`lib/native-ui.js`）：`isBufferedTailFlush` 拦截缓冲尾包造成的假千级 TPS；IQR 围栏计算 `robustPeakTps`；短间隔（`<= 180s`）无压缩下的缓存骤降异常标注；纯原生 244×52 SVG 贝塞尔吞吐折线图（含 `xMidYMid meet` 坐标校正与 hover 十字准线）。
4. **热升级指纹与 WebGL 生命周期**（`lib/native-host.mjs`、`lib/native-ui.js`、`lib/atomic-fs.mjs`）：16 位 SHA-256 `bundleHash` 解决同版本修改不触发热更；WebGL 着色器圆角矩形 SDF 工作流光实现「空闲 0 GPU、隐藏暂停、失焦 20fps 降频、卸载显式调 `WEBGL_lose_context`、上下文丢失 SVG 回退」；统一 `wx` 原子写盘工具。
5. **macOS 无侵入一次直启与 `custom.css` 安全热重载**（`lib/launcher.mjs`、`lib/native-host.mjs`）：`~/Applications` 轻包装 `.app` 彻底消除冷启动二次重启打断；`custom.css` 读取采用 `lstatSync` 拒符号链接 + `O_NOFOLLOW | O_NONBLOCK` + `fstatSync` `dev:ino` TOCTOU 复检 + 256KB 上限 + 递增 `revision` 热推送。

### 1.3 必须避开的风险与反模式
1. **混淆宿主 JS 符号劫持**（`lib/native-bindings.js`）：强绑定宿主构建产物，脆弱性远高于 `zcode-prism` 的「247 个 `--color-*` 语义变量 + 稳定 `data-*` 锚点 + 只读 SQLite」路线。
2. **凭据面扩张与高危交互**（`accounts.mjs`、`credential-vault.mjs`、`native-auto-allow.mjs`）：解密 OS Keychain、管理多账号切换以及前端 DOM 自动点击权限审批按钮，直接违反本仓安全红线（`agy-powertools` 自身在 v2.19.6 曾修补自动允许 `once → session` 越权升级漏洞）。
3. **重型子系统范围蔓延**（`external-agent.mjs` / `codex-bridge.mjs` / `ai-provider.mjs` 合计 10.5k LOC；`native-panels.js` 8.4k LOC；`proxy*.mjs` / `usage-sync.mjs` / `ssh-remote.mjs` / `wsl.mjs` 合计 4k LOC；13 语全页 DOM 文本劫持）：偏离光学增强与精炼工作台定位，带来巨大维护税与 npm 依赖。
4. **第三方硬编码 Key 与无签名自更新执行**（`lib/translator.mjs:13` 的 `AIzaSy...` Google 客户端 Key；`lib/update-manager.mjs` 缺 Ed25519/Sigstore 独立签名）。

---

## 2. 吸收红线（Non-Goals）

在落地任何期次前锁定以下不变量：

- **零客户端篡改与零符号劫持**：不碰 `app.asar` 与宿主任何文件；绝不扫描或绑定宿主混淆 JS/React/Store 符号；继续沿用 `--remote-debugging-port=0` 随机端口 + `confirmedCdp + lstart` 防误杀三重门。
- **不扩大凭据面与外部密钥污染**：不触碰 OS Keychain，不引入多账号切换、自动允许权限审批、免 TUN 代理、外部子代理/Codex 桥接或全屏看板；翻译引擎**严禁**硬编码第三方 Google API Key，且免费 `mt` 模式失败**绝不**静默回退到消耗套餐额度的 GLM 引擎。
- **零 npm 运行时依赖 & 单文件克制**：继续纯 Node 24（含内置 `node:sqlite`）+ 浏览器原生能力；本轮三期维持 `app/payload/boot.js` 单文件零构建（完工预计 ~5,120 行），锁定 **6,000 行** 为后续专题拆仓硬阈值。
- **全量卸载对称与色值棘轮闭合**：所有新增 DOM ID、`<style>` ID、`data-zprism*`/`data-zp-*` 属性、WebGL 上下文与定时器必须 100% 接入 `zpDisposers`、`zpSweepStale()`、`daemon.mjs` `UNMOUNT_SNIPPET` 及 `static-ratchet-test.mjs`；所有新增 UI 严格使用 `--color-*` 语义变量（保持 `boot.js` 散落硬编码色值 `<= 28`）。

---

## 3. 分期实施路线图

按「价值密度 × 架构契合度 × 低风险」拆分为 3 个独立迭代 + 1 组备忘预研；每期独立验收、支持 `launchctl kickstart` 零重启热升级与独立回滚。

---

### Phase A（`v0.14.0`）：思考翻译引擎质变 + 热升级 / WebGL / 原子写盘加固

**目标**：根治当前思考翻译毁坏代码/路径与单点脆性，同步修补热升级指纹、WebGL2 上下文释放与隐藏态空转四处底层短板。

#### A.1 思考翻译引擎升级（`app/translate.mjs`）
- **四遍防冲突技术 Markdown 掩码**：
  - 新增 `maskTechnicalMarkdown(text)` / `unmaskTechnicalMarkdown(text, tokens)`：先扫描原文避开已有 `{{n}}` 编号，依次掩码：
    1. 围栏代码块（` ``` ` / `~~~`，逐行状态机、兼容 `\r\n`）与独立水平分隔线；
    2. 行内反引号代码（`` `...` ``）；
    3. HTTP/HTTPS URL（带括号配平的尾部标点剥离，避免把句末 `)`/`.` 吞进占位符）；
    4. POSIX 绝对/相对路径与常见项目文件路径。
  - 还原时宽容匹配 MT 漂移形态（`{ { 0 } }`、全角 `｛｛0｝｝`），并返回完整性审计 `{ text, ok, missing }`。
- **双免费通道回退 + 完整性审计**：
  - 主路 **Google GTX 改为 `POST`**（`Content-Type: application/x-www-form-urlencoded;charset=UTF-8`，解除 GET URL 长度上限）；
  - 次级回退增加 **Microsoft Edge 免费翻译端点**（`https://edge.microsoft.com/translate/translatetext?from=&to=...&isEnterpriseClient=false`，零 Key）；
  - 维护 10 分钟粘性优选通道（`TRANSPORT_STICKY_MS`）；任一通道请求失败或 `unmask.ok === false`（丢失占位符）自动尝试下一通道；**若所有免费通道均丢占位符，绝不写入缓存**，避免损坏译文固化；
  - 明确**不接入**硬编码第三方 Key 的 `google-html`；免费模式失败仅报 502，**绝不静默切换 GLM**。
- **纯正文语种跳过**：
  - 升级 `isMostlyCjk` / 新增 `shouldSkipTranslation(text, target)`：先执行技术掩码并剔除 `{{n}}` 与 2–6 位大写技术缩写（`API` / `JSON` / `HTTP` 等），仅统计 `\p{Script=Han}` 占比（默认目标 `zh-CN`：若存在显著日文假名或韩文谚文则不跳过，解决原 `cjkRatio` 误跳日韩与代码密集型中文误送译两类缺陷）。
- **为全文思考翻译预留原语**：
  - 升级安全分段器（绝不在围栏代码块或 `{{n}}` 内部劈断）；GLM 引擎支持可选 `contextPrev`（截取前文末尾 `<= 400` 字注入 system 提示词以保持术语连贯）。

#### A.2 底层生命周期与资源加固（`app/daemon.mjs`、`app/payload/boot.js`）
- **内容指纹热升级（`BOOT_HASH` / `SANDBOX_HASH`）**：
  - `daemon.mjs` 启动时计算 `BOOT_SOURCE` 与 `SANDBOX_SOURCE` 的 16 位 SHA-256 摘要，注入后挂载至 `window.__zprism.hash` / `window.__zprismSandbox.hash`；`attachToPages` / `attachToSandboxes` 同时校验 `version` 与 `hash`，同版本热改载荷也能自动卸载重注。
- **WebGL2 上下文显式释放**：
  - `boot.js` 中 `vialInitGl()` 补全资源句柄记录（`prog`、`vbo`、`gl`），在 `zpAddDisposer` 中显式执行 `deleteBuffer` → `deleteProgram` → `gl.getExtension('WEBGL_lose_context')?.loseContext()`，杜绝多次热升级耗尽 Chromium 单页 WebGL 上下文槽位。
- **原子落盘工具**：
  - 抽取轻量 `atomicWriteFile`（同目录 `wx` 临时文件 + `0o600` 权限 + `renameSync` + `finally unlink`），替换 `daemon.mjs` 对 `state.json`、`cooldown` 的裸 `writeFileSync`。
- **隐藏态定时器降耗**：
  - `boot.js` 的 `zpAddInterval(fn, ms, opts)` 增加 `{ pauseWhenHidden: true }`，在 `document.hidden === true` 时跳过 `thoughtTick`（350ms）、`omniScan`（2.5s）、`effortRowSync`（2s）、`peakScan`（30s）的 DOM 轮询，并在 `visibilitychange` 恢复可见时即时补扫。

#### A.3 Phase A 验证门禁
- 扩展 `app/tools/thought-gateway-test.mjs`：覆盖 4 遍掩码/还原、全角与空格占位符恢复、代码围栏 CRLF、URL 括号配平、丢占位符自动切 Edge 且不入缓存、GTX POST 形态、日/韩文不误跳、高代码密度中文正确跳过、GLM `contextPrev` 透传、免费模式失败绝不调用 GLM。
- 扩展 `app/tools/persist-orphan-test.mjs`：覆盖同 `PRISM_VERSION` 不同 `hash` 触发升级卸载重注；验证 `zpCleanupSelf()` 调用 `WEBGL_lose_context`。
- 全套离线测试（含 `static-ratchet-test.mjs`）+ `launchctl kickstart` 零重启热升级验收。

---

### Phase B（`v0.14.1`）：Omni 外部编辑器精确跳行 + 数据面速度防失真 / 掉缓存异常 / 吞吐折线图

**目标**：在不破坏安全模型的前提下，补齐 Omni 到外部 IDE/终端的最后一公里，并用轻量统计加固与微型趋势图抬升上下文试管的信息密度。

#### B.1 Omni 外部编辑器与终端精确跳行（`app/omni.mjs`、`app/payload/boot.js`、`SECURITY.md`）
- **macOS 白名单应用发现（只读）**：
  - `omni.mjs` 新增 `discoverOpenWithApps()`（60s 缓存，扫描 `/Applications` 与 `~/Applications` 的静态白名单目录）：
    - 编辑器：VS Code / VS Code Insiders / Cursor / Windsurf / Trae（`cli -g file:L:C`）、Zed / Sublime Text（`cli file:L:C`）、IntelliJ IDEA / PyCharm / WebStorm / GoLand / Rider / CLion / Android Studio（`cli --line L --column C file`）、Xcode（`open -a`）；
    - 终端：iTerm / Ghostty / Warp / WezTerm / Kitty / Alacritty / Terminal（`open -a <App> <targetDir>`）。
- **纵深防护的 `POST /open-with` 契约**：
  - `GET /open-with/apps`：返回已检出的 `{ id, label, kind }` 列表（绝不向前端泄露完整本机可执行路径）；
  - `POST /open-with`（Body: `{ path, appId, line?, column? }`）：
    1. **强制 `X-ZPrism-Token` 请求头鉴权**（明确禁止 URL query 传 token，杜绝超链接/导航误触发）；
    2. `path` 必经既有 `vetFile()`（拦截 `.ssh`/`.aws`/`.env`/密钥后缀、UNC 路径与 `realpath` 穿越；目录目标单独校验 `isSensitivePath` + `realpath` + `isDirectory`）；
    3. `appId` 必须在实时白名单中命中，服务端自行构造 `command` 与 `args`，`line`/`column` 严检正整数（`1..1_000_000`），以 `spawn(command, args, { detached: true, stdio: 'ignore', shell: false })` 派生并 `.unref()`；
  - 同步更新 `SECURITY.md`，明确记录 Omni 网关的「白名单本地编辑器唤起」边界与防护矩阵。
- **前端右键菜单接入（`app/payload/boot.js`）**：
  - 在文件类型右键菜单中追加紧凑的「用外部工具打开」分组（优先列出前 3–4 个已装编辑器 + 1 个终端，未检出任何应用时静默不渲染），自动带入链接已解析的 `lineStart`（及可选列号）。

#### B.2 数据面统计加固与微型吞吐折线图（`app/data.mjs`、`app/payload/boot.js`）
- **缓冲尾包过滤（`isBufferedTailFlush`）**：
  - `fetchSpeedQuery()` 对每个 completed 主对话样本计算全程耗时 `fullMs = completedAt - startedAt`；当 `genMs < 1500 && fullMs > 0 && (genMs / fullMs) < 0.06 && outputTokens >= 500` 时判定为缓冲尾包冲刷，回退采用 `fullMs` 参与 `lastTps` 与加权 `sessionAvgTps`，杜绝单次伪千级 TPS 飙峰。
- **稳健峰值与近 14 轮序列**：
  - `fetchSpeed()` 快照向后兼容扩展三个字段：
    - `peakTps`：对满足 `genMs >= 3000 && outputTokens >= 100` 的持续流式样本（不足时回退全体有效样本）应用 IQR 围栏（`max(Q3 + 1.5 * IQR, Q3 * 1.25)`）去离群后的稳健峰值；
    - `recent`：本会话最近最多 14 次有效主对话请求的精简数组 `[{ idx, tps, out, ttftMs, ts }]`；
    - `cacheAnomaly`：检查本会话最近一次有效主对话请求（距上一次同模型有效请求 `0 <= gapMs <= 180_000`、期间未发生 `compact`、上轮 `cacheRead >= 4000` 且命中率 `>= 50%`），若本轮缓存命中归零（`cleared`）或骤降 `>= 40pp` 且 `< 20%`（`dropped`），返回 `{ kind, prevHit, curHit, gapSec }`，否则 `null`。
- **试管 Popover 微型吞吐折线图与异常点（`app/payload/boot.js`）**：
  - 仅在 `recent.length >= 3` 时在试管 Popover 速率区渲染 240×48px 原生 SVG 贝塞尔面积折线图（均值虚线、末点光晕、hover 十字准线与单轮 `#idx / tok/s / TTFT` 读数，含 `xMidYMid meet` 坐标校正），全部配色走 `--color-brand` / `--color-foreground-subtle` 语义变量；
  - 若 `cacheAnomaly` 非空，在缓存读数行右侧挂一枚使用 `--color-warning` 的轻量告警胶囊与悬停拆解（如 `缓存骤降 82% → 0% · 间隔 42s`）。

#### B.3 Phase B 验证门禁
- 扩展 `app/tools/omni-gateway-test.mjs`：覆盖 `GET /open-with/apps`、`POST /open-with` 拒绝 query-token（仅认 Header）、敏感路径与符号链接拦截、非法 `appId`/越界行号 400、各类编辑器参数拼装单测（注入 mock `spawn` 不真起应用）。
- 扩展 `app/tools/data-plane-test.mjs`：覆盖 `isBufferedTailFlush` 边界、IQR `peakTps` 离群过滤、`recent` 14 点截断与 `cacheAnomaly` 正反例（`cleared` / `dropped` / 跨 `compact` 豁免 / 超 180s 豁免）。
- 扩展活体套件与 `static-ratchet-test.mjs`（确认色值计数不升反稳、`UNMOUNT` 闭合）。

---

### Phase C（`v0.15.0`）：macOS 直启包装器 + `custom.css` 热重载 + 光学流光（Opt-In）+ 未读标题 `(N)`

**目标**：在不膨胀 HUD、不引入依赖的前提下，落地 4 项高感知日常与光学增强能力。

#### C.1 macOS 可选一键直启包装器 + 重启草稿守护（`app/prismctl`、`app/daemon.mjs`、`app/payload/boot.js`、`app/uninstall.sh`）
- **`prismctl launcher install | remove | status`**：
  - 纯按需执行（`install.sh` 不自动写 `~/Applications`），在 `~/Applications/ZCode (Prism).app` 生成极简 `.app` 包装器：
    - `Info.plist`：`LSUIElement=true`，独立 Bundle ID `dev.acfufu.zcode-prism.launcher`；
    - 图标：自动复制 `/Applications/ZCode.app/Contents/Resources/*.icns`；
    - `Contents/MacOS/launcher`：校验原版 `ZCode.app` 存在后执行 `exec /usr/bin/open -a "/Applications/ZCode.app" --args --remote-debugging-port=0 "$@"`；
    - 写入归属标记文件并用 `lsregister -f` + `mdimport` 注册至 Spotlight/Dock；`remove` 与 `uninstall.sh` 仅在校验归属标记且非符号链接后精准移除。
- **重启前未发送草稿保护**：
  - 在 `boot.js` 中对 `[data-testid="v4-composer-input"]` 做轻量防抖草稿镜像（`localStorage` 键 `__zprism-pending-drafts`，按 `data-session-id` 索引、15 分钟 TTL、本代标记防正常清空误回填）；daemon 温和重启并重新 attach 后，若目标会话输入框为空且存在未过期草稿，静默恢复并清除条目。

#### C.2 用户 `custom.css` 热重载 + 卸载防误删（`app/daemon.mjs`、`app/payload/boot.js`、`app/config.default.json`、`app/uninstall.sh`、`docs/CUSTOM_CSS_GUIDE.md`）
- **配置与存放路径**：
  - `config.default.json` 新增 `customCss`（默认 `"off"`，支持 `"on"` / `"off"`）；
  - 用户文件路径固定为 `~/Library/Application Support/zcode-prism/custom.css`（256KB UTF-8 上限，仓库升级永不覆盖）。
- **TOCTOU 安全读取与热推送**：
  - `daemon.mjs` 采用 `lstatSync` 拒绝符号链接 → `openSync(O_RDONLY | O_NOFOLLOW | O_NONBLOCK)` → `fstatSync` + 后置 `lstatSync` 校验 `dev:ino` 一致 → 256KB 封顶读取；
  - 3s tick 按 `dev:ino:mtimeMs:ctimeMs:size` 指纹检测变更，携带递增 `revision` 同步推送至主页面与 `sandbox.js`；注入节点 `<style id="zprism-custom-css">` 保证位于 `<head>` 末尾以赢过 cascade，关闭开关立即移除节点但不删磁盘文件。
- **卸载防误删改造（`app/uninstall.sh`）**：
  - 将原先粗暴的 `rm -rf "$HOME/Library/Application Support/zcode-prism"` 改为**精准清理运行态文件**（`state.json`、`cooldown`）与受管直启包装器，**默认保留用户 `custom.css`**；仅当显式传入 `--purge` 时才连同 `custom.css` 一并清除。
- **文档配套**：新增 `docs/CUSTOM_CSS_GUIDE.md`，收录经验证的 ZCode 稳定选择器、247 语义变量说明及「紧凑排版」「用户消息气泡微着色」即贴即用配方。

#### C.3 光学输入框工作流光（WebGL SDF，Opt-In）+ 后台未读标题 `(N)`（`app/payload/boot.js`、`app/config.default.json`）
- **前置探针门禁（必须先实测再写代码）**：
  - 编写只读探针 `app/tools/probe-working-state.mjs`，对活体 ZCode 4.x 采证完整的「Agent 工作中」DOM 信号（停止按钮 selector、流式容器属性与现有 `[data-reasoning-streaming-text]` 组合），确保思考、调工具与正文流式全阶段稳定触发且零误报。
- **光学工作流光（`ComposerWorkingBeam`）**：
  - 在 `[data-testid="v4-composer"]` 外框叠加轻量 WebGL 圆角矩形 SDF 片元着色器画布（`pointer-events: none`，随 `ResizeObserver` 贴合圆角与宽高，DPR 封顶 2）：
    - 仅在 Agent 活跃工作时淡入运转，结束后平滑淡出并**彻底泊车 rAF（空闲 0 GPU）**；
    - 三级功耗档：`document.hidden` → 100% 暂停；`!document.hasFocus()` → 降频至 ~20fps（`50ms`）；聚焦态 → 60fps；
    - `webglcontextlost` 或无 WebGL 自动降级为轻量 SVG 圆角路径描边；`zpAddDisposer` 显式调用 `deleteBuffer` / `deleteProgram` / `WEBGL_lose_context`；
    - HUD 齿轮面板新增 **1 行**（`BEAM`：`OFF` / `主题色` / `配额色`，`localStorage` 持久化，**默认 `OFF`**）；颜色由 `getComputedStyle` 实时采样 `--color-brand` / `--color-warning` / `--color-danger`（零新增硬编码 CSS 色值）。
- **后台轮次完成窗口标题未读提醒 `(N)`**：
  - `config.default.json` 新增 `unreadBadge`（默认 `"on"`，支持 `"off"`）；
  - 复用同一「工作中」状态机：当 `!document.hasFocus()` 且活跃轮次从运行转为完成时，为 `document.title` 添加 `(1) ` 前缀（带重入锁与 `<title>` `MutationObserver` 防宿主覆写）；窗口 `focus` 自动清空，卸载彻底剥离前缀。

#### C.4 Phase C 验证门禁
- 新增纯 Node 离线单测 `app/tools/custom-css-test.mjs`：覆盖符号链接拒绝、超 256KB 拦截、revision 乱序忽略、热重载推送、关停清除与 UNMOUNT 对称。
- 新增纯 Node 离线单测 `app/tools/launcher-test.mjs`：在临时沙箱目录验证 `ZCode (Prism).app` 生成、plist/marker 校验、图标复制、`remove` 防误删非受管目录与 `uninstall.sh` 默认保留 `custom.css` / `--purge` 全清契约。
- 扩展 Headless Chrome 套件与 `static-ratchet-test.mjs`：验证 Beam 启停、失焦降频/隐藏暂停、SVG 回退、未读标题 `(N)` 增减与还原、草稿保存/恢复、UNMOUNT 全量闭合及色值基线不超标；CI `linux-fast` / `macos-guard` 同步接入新套件。

---

### 备忘候选（不排入本轮主干，按触发条件另立项）

1. **Outline 突破虚拟滚动限制（SQLite 全量轮次 + 有预算搜索）**：借鉴 `lib/transcript-search.mjs` 的时间预算（`2500ms`）+ 事件循环让出 + Unicode 大小写偏移映射高亮，结合 ZCode `db.sqlite` 消息表根治「未滚到的轮次不入大纲」已知限制（需先做 `db.sqlite` 消息表结构与索引性能探针）。
2. **长文本粘贴转 `.txt` 附件 / 超大文件拖拽转 `@引用`**：需先实测 ZCode 4.x 原生剪贴板与拖拽附件机制，确认存在无侵入挂点后再立项。
3. **只读版本检查 `prismctl check-update`**：仅做 SemVer 2.0 对比与 GitHub Releases Web 回退提示，绝不做无独立签名的自动下载覆盖。

---

## 4. 变更影响面总览

| 期次 | 目标版本 | 核心改动文件 | 新增 / 扩展测试与文档 | 配置与兼容性 |
| :--- | :--- | :--- | :--- | :--- |
| **Phase A** | `v0.14.0` | `app/translate.mjs`、`app/daemon.mjs`、`app/payload/boot.js` | 扩展 `thought-gateway-test.mjs`、`persist-orphan-test.mjs`、`static-ratchet-test.mjs` | 零破坏，全自动生效 |
| **Phase B** | `v0.14.1` | `app/omni.mjs`、`app/data.mjs`、`app/payload/boot.js`、`SECURITY.md` | 扩展 `omni-gateway-test.mjs`、`data-plane-test.mjs`、活体回归 | 零破坏，`fetchSpeed()` 向后兼容增字段 |
| **Phase C** | `v0.15.0` | `app/prismctl`、`app/uninstall.sh`、`app/daemon.mjs`、`app/payload/boot.js`、`app/payload/sandbox.js`、`app/config.default.json`、`.github/workflows/ci.yml` | 新增 `probe-working-state.mjs`、`custom-css-test.mjs`、`launcher-test.mjs`、`docs/CUSTOM_CSS_GUIDE.md` | 新增 `customCss`（默认 `"off"`）、`unreadBadge`（默认 `"on"`）；HUD 增 1 行 `BEAM`（默认 `OFF`）；`uninstall.sh` 默认保留 `custom.css` |

---

## 5. 已拍板决策记录（2026-12-02）

全部前置评估与设计树分支（Q1–Q7）均已确认：

- [x] **Q1 吸收范围与交付节奏**：全量三期规划（Phase A `v0.14.0` → Phase B `v0.14.1` → Phase C `v0.15.0`），先落盘本规划文档，再按期独立交付、测试与零重启热升级验收。
- [x] **Q2 翻译引擎免费回退边界**：锁定 `Google GTX (POST)` 主路 + `Microsoft Edge` 免 Key 回退 + 4 遍技术 Markdown 占位符掩码与完整度审计 + 纯正文 `\p{Script=Han}` 跳过；拒用硬编码第三方 Google Key，免费模式失败绝不静默切至付费 GLM。
- [x] **Q3 Omni 外部编辑器执行边界**：`omni.mjs` 新增只读 `GET /open-with/apps` 与白名单 `POST /open-with`（仅 `X-ZPrism-Token` 请求头鉴权 + `vetFile()` 敏感路径拦截 + 预设 `appId` 目录白名单 + `shell: false`），并在 Phase B 同步更新 `SECURITY.md`。
- [x] **Q4 Phase C 入选功能集**：4 项 P1 全选（macOS 直启包装器 + 重启草稿守护、`custom.css` 热重载、光学输入框 WebGL SDF 工作流光、后台轮次完成标题未读 `(N)`）。
- [x] **Q5 `custom.css` 存放路径与卸载策略**：存放于 `~/Library/Application Support/zcode-prism/custom.css`；改造 `app/uninstall.sh` 改为精准删除 `state.json`/`cooldown`，默认保留 `custom.css`，仅传 `--purge` 时清除。
- [x] **Q6 `boot.js` 模块化阈值**：本轮三期（完工预计 ~5,120 行）继续维持单文件零构建，锁定 **6,000 行** 为后续专题拆仓硬阈值。（**2026-12-03 已触发并闭环**：`v0.16.0` 拆为 `src/` 21 模块 + `build.mjs` 构建器 + `payload-build-test` 15 断言，拆分初版与原文件逐字节相等，生产零重启热升级实测，详见 CHANGELOG 0.16.0）
- [x] **Q7 Phase C 控制面与默认开关**：仅 `BEAM` 进 HUD 齿轮面板增 1 行（`OFF` / `主题色` / `配额色`，默认 `OFF`）；`customCss` 走 `config.json`（默认 `"off"`）；`unreadBadge` 走 `config.json`（默认 `"on"`）；macOS 直启包装器走 `prismctl launcher` 按需创建。
