# 更新日志 (Changelog)

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.3.0/) 的章节风格，版本号采用语义化版本（0.x 阶段：次版本号 = 功能面扩展，修订号 = 修复与加固）。

## [0.7.2] - 2026-11-27

### 新增 — 光学上下文试管（试管美化；v0.7.0 → v0.7.2 三度热升级）
- **WebGL2 光学渲染**：输入框旁的 8px 纯 CSS 试管升级为 22×54 光学玻璃试管——净室重写的玻璃/液柱 shader（胶囊 SDF 玻璃壳 + 折射丝 + 外缘棱光、品牌色液柱垂直渐变 + 流动噪声、3D 液面椭圆 + 弯月面刀锋 + 液下折影、缓升气泡），调色跟随当前主题作用域的 `--color-brand`，阈值液色（琥珀/红）与 CSS 契约层同源
- **微物理水面**：16 节点浅水波 idle——填充变化缓动液位、rising fill 冒泡、点击试管戳出涟漪+气泡（`__zprism.vial.poke`）；settle 检测后 rAF 完全泊车（配合 `document.hidden` 可见性门，静止零空转）；`prefers-reduced-motion` 走静态光学帧
- **契约与降级**：`.zp-vfill` 仍是权威契约层（填充高度 + 阈值精确色，回归断言逐字保留），仅 GL 作画时视觉隐藏；无 WebGL2 / GPU 上下文丢失（`webglcontextlost` → CSS 顶上）/ 上下文恢复（重建程序）全路径降级保 v0.3 观感
- **API**：`__zprism.vial` = `{ mode() / poke() / state() }`（引擎模式、手动涟漪、物理+渲染状态快照，供测试与调试）
- **回归**：新套件 `uitest-v07.mjs` 15/15（引擎挂载/22×54 舞台、契约层、戳水→激发→泊车生命周期、阈值 tint/crit、暗色作用域翻转重取色、context-lost 降级与合成恢复不可用时的安全停靠、reduced-motion、fresh boot 重挂载）；遗产套件 v0.6.3 基线 A/B 全量对齐
- **热升级途中修（0.7.1/0.7.2）**：GLSL ES 保留字 `half` 作形参名致 shader 编译必挂（引擎静默降级 CSS）；GL 缺失/丢失时 `vialRenderGl` 未清 dirty 致 rAF 循环永不泊车；波能黏滞阻尼 1.4/s 过弱致 settle 轮询超时（提至 3.6/s）；GL 类容器 `border:none` 消除宿主 `border-box` 下的 2px 内容盒偏差；停靠断言升级为宽度无关（左缘 = composer 右缘 +10，旧式隐含 8px 宽度）

## [Unreleased]

### 变更
- README 演示截图全部换为合成 mock（假项目 / 假账号 / 假用量），不再包含真实会话画面
- 测试存证（`app/evidence`、`poc/evidence` 下的截图与日志）改为仅留本地不入库；`v05-demo.csv` 演示 fixture 保留

### 移除
- 全部历史中的真实截图与含机器元数据的存证日志 / JSON（历史已重写，提交 SHA 变更）

### 计划中
- 检视台深化：视频逐帧步进 + A-B 循环、音频波形 + 打点、字体样张、HTML 沙盒预览
- Omni 相对路径链接的 workspace 解析（待探明宿主 workspace root 获取通道）
- MCP iframe 侧注入（独立 target）

## [0.6.3] - 2026-11-26

### 新增 — 思考字幕（思考转译 v1，沉浸 / 双语；v0.6.0 → v0.6.3 四度热升级）
- **实时思考字幕**：宿主的推理块只在流式期间存在（`data-reasoning-streaming-text` 单行滚动 ticker，段结束整块卸载），prism 每 350ms 差分捕获滚动窗口的新增尾部（最大后缀/前缀重叠，8 字符信任阈值防误并），句界分块（~600 字符 + 900ms 空闲冲刷 + 段尾冲刷）送翻译，在 ticker 行下方锚定一行 prism 自有字幕（fixed 定位 portal，零 React DOM 篡改）：**双语** = 原文行 + 译文行，**沉浸** = 只译文；思考已是中文自动跳过（零请求零噪声）
- **双引擎 daemon 侧翻译**（`translate.mjs`，净室重写）：`mt` = 免费 gtx 机器翻译（零配置零配额，默认）；`glm` = coding-plan 端点 chat completions（复用配额监控已读的同一把 key，`thinking: disabled` 防翻译自烧推理配额）——**key 永不出 daemon**，页面只见译文；网关并发 ≤2，429 背压；引擎端哈希缓存（LRU 2000）+ 页面 LS 缓存（djb2 双签名，FIFO 300）
- **网关新路由** `POST /api/translate`（令牌鉴权 + Host 钉死沿用 Omni 通道；翻译关闭态 403；mock 引擎仅测试构造器放行；413/400 体量与内容守卫）
- **设置面**：HUD ⚙ 面板新增「字幕」(双语→沉浸→关) 与「引擎」(MT↔GLM) 两个循环钮，LS 持久化；API `__zprism.thought`（get / set / cycle / setEngine / stats 含 lastError 传输诊断 / scan）
- **韧性**：死网关 4 连败自动弃守（段级复位），恢复即续；迟到的翻译响应不复活已隐藏字幕（可见性门）；`UNMOUNT` 清单补 `#zprism-thought-style` sweep-all
- **热升级途中修**：idle 冲刷原挂在「ticker 有变化」分支内，流一冻结余量永不冲刷（改为每 tick 检查）；补 `stats.lastError` 传输诊断位

## [0.5.7] - 2026-11-26

### 新增 — Omni 检视台（v0.5.0 → v0.5.7 八度热升级）
- **路径 / URL 高亮激活**：会话文本中的本地路径、`@` 引用、`file://` URL、裸链接、`#L10-L20` 行号尾自动高亮可点（CSS Custom Highlight API，零 DOM 篡改）；五种 URL 形态识别，尾标点剥离
- **本地流式网关**（`omni.mjs`）：`127.0.0.1` 随机端口 + 32 字节 URL 令牌（constant-time 校验）+ `Host` 钉死 + 敏感路径拦截（`.ssh`/`.aws`/`.gnupg`/`.kube`/密钥扩展）+ UNC 拒绝 + `realpath` 复检 + NUL 探测 binary 嗅探 + UTF-8 断尾修剪 + `Range: bytes=` 四形态与 `416` + 检视台页严格 CSP
- **检视台查看器 v1**：video / audio / 图片（SVG 棋盘格）/ PDF / 文本（行号定位）/ CSV·TSV·JSONL 冻结表头表格 / HTML 源码视图 / binary 兜底；顶栏 badge、复制路径、下载、明暗切换
- **浮层面板**：应用内可拖拽 iframe 面板为主开面，`config.linkTarget` 可切系统浏览器；4.5s watchdog 无响应自动降级 external，`configure({linkTarget:'panel'})` 显式复位
- **右键菜单**：在检视台打开 / 复制绝对路径 / 作为 `@引用` 填入输入框 / 在访达中显示 / 用系统默认程序打开
- **API**：`__zprism.omni`（panel.open / configure / meta——meta 只回 `baseUrl` 不回令牌）
- **代际计数器**：`window.__zpGen` 文档级代际 + `zpStale()` 哑化旧闭包，根治同版本双闭包互拆（11 处哨兵挂遍 omni/workbench/hud）
- **修复**：`omniBuild` 同 id style 堆叠（unmount→boot 循环残留多个样式副本，改为 sweep-all 清理）；`evalJson` 透出 `exception.description`（此前页面异常被吞成 "ok"），daemon 附加 boot eval 失败日志

### 测试
- 网关独立测试 46/46（纯 Node 无浏览器）；活实例回归 24/24；旧套件 15/15 + 26/26 + 18/18 复跑全过

## [0.4.4] - 2026-11-26

### 新增 — EFFORT 档位条
- HUD 新行桥接宿主原生「思考强度」滑块：显示当前档名，点击循环 低→高→最高；档名真源 = 模型触发器 aria（2s tick 同步）
- `__zprism.effort` API：`levels / get / set / cycle / last`；set 接受 0/1/2、档名、英文别名；开面板→原型 setter→验 aria→关面板全程自动

## [0.4.3] - 2026-11-26

### 加固 — 工作台
- **折叠签名记忆**：djb2 签名（头 8192 + 尾 1024 采样 + 全长）+ localStorage 持久化，折叠态在流式重渲染 / unmount→fresh boot / 重启 app 后自动恢复
- **修复折叠无感测高**：`max(scrollHeight, rect.height)`——修复 v0.4.1 起每次 harvest 量到钳位高度而误拆用户手折块的振荡 bug
- **折叠阈值可调**：HUD 设置面板步进器（±60，clamp 120–2000，LS 持久化）+ `wb.foldMin()/setFoldMin()` API
- **大纲融合 navigator aria**：条目数匹配时吸收宿主原生导航文案，失配即丢弃不残留

## [0.4.1] - 2026-11-26

### 新增 — 工作台
- **会话大纲浮层**：☰ 触发器停靠 timeline，关键词过滤、点击跳转、Escape / 外点关闭；自建 turn 注册表（`data-row-id` 有序），容忍宿主 timeline 虚拟化与 navigator 懒渲染
- **`Alt+↑` / `Alt+↓` 轮次跳转**：滚动搜索移动窗口使目标行挂载；composer 聚焦守卫；目标气泡 950ms 脉冲
- **围栏代码块折叠**：穿透 per-row open shadow DOM（`adoptedStyleSheets` 共享样式），≥360px 手动折叠 + 吸顶条 + 底色跟随主题采样
- unmount shadow 清扫与重挂重建；document 级监听/interval 挂版本哨兵

## [0.3.0] - 2026-11-26

### 新增 — 上下文试管与双作用域主题
- **上下文试管**：composer 右缘停靠（无 composer 退 HUD 上方），实时上下文填充；点击拆解浮层（fill / input / output / cache 读写 + 容量口径说明）；60% / 85% 阈值变色
- **上下文口径校准**（300 行实测）：上下文填充 = input + output + reasoning；`cache_read` 是 input 子集而非加项（修正初版误读）
- **配额行跳官方用量页**：点击直达 `z.ai/manage-apikey/subscription`
- **亮暗双作用域主题**：DARK / LIGHT 各选预设，宿主亮暗翻转自动切换；v0.2 单键 LS 自动迁移；HUD 面板按屏幕边缘自适应锚定

## [0.2.1] - 2026-11-25

### 新增 — 基座
- **launchd 常驻 daemon 状态机**：watch → 确认弹窗（osascript，拒绝进 30 分钟冷却）→ 温和重启带 `--remote-debugging-port=0` → `DevToolsActivePort` 文件端口发现（stale 验活）→ attach → 注入 → 每分钟推数据
- **优雅降级**：relaunch 失败退避 2min/5min，3 连败挂起 + macOS 通知；`ZPRISM_CONFIG` 隔离配置
- **HUD 设置面板**：可拖拽、主题选择、sync 年龄行
- **版本化热注入**：daemon 记录 persist-script identifier，版本不符自动 remove + unmount + 重注入——改 payload 零重启

## [0.2.0] - 2026-11-25

### 新增
- relaunch 链路隔离实例全链路验证（AUTO_APPROVE 测试模式，两轮复跑）；实例归属判别改为「lsof 打开文件落管辖目录」（修复同 bundle 多实例误判事故）

## [0.1.0] - 2026-11-25

### 新增 — 原理验证
- CDP 注入原语 PoC（`poc/`，30 秒复现）：打包版 Electron 接受 `--remote-debugging-port=0`、渲染层 247 个语义 CSS 变量、无 CSP meta、数据面凭证可读
- 主题 + 配额 HUD 首版注入效果
