# HANDOFF — zcode-prism

> 2026-11-25 · 接手目标:把「给 ZCode 桌面版做一个 obsidian-prism 同类插件」从可行性已证推进到可用交付。
> **v0.3.0 已交付且生产已热升级**(2026-11-26,0.2.1→0.3.0 零重启):composer 旁上下文试管(真数据)+ 配额行跳官方用量页 + 主题按亮暗作用域各选预设(跟随系统)。v0.2.1 基座:daemon 优雅降级 + 三预设 dark/light 全校准 + HUD 拖拽/设置面板 + 版本化注入热升级。

## 一句话现状

**生产环境激活运行:daemon watch → 用户点「启用」→ 温和重启带 CDP → 登录态真实 UI 注入,HUD 真实配额 + 试管真实上下文,payload 版本化热升级(0.2.0→0.2.1→0.3.0 两度实战)。** v0.3 回归 24/24(生产活实例)。存证 `app/evidence/`(v03-* 系列 + live-* / probe-*)。

## 快速上手

```bash
~/Projects/zcode-prism/app/prismctl status     # 看 daemon 状态与配置
~/Projects/zcode-prism/app/prismctl resume     # 激活:弹一次确认框 → 温和重启 ZCode → 注入
~/Projects/zcode-prism/app/prismctl pause      # 暂停(daemon 留守但不碰 app)
~/Projects/zcode-prism/app/uninstall.sh        # 完全还原:停 daemon + 删 plist + 清状态;ZCode 重开即净
open ~/Projects/zcode-prism/app/evidence/hud-prism-theme.png   # HUD + 主题效果
```

老 PoC(30 秒复现注入原语):`poc/run-poc.sh`,产物 `poc/evidence/`。

## 交付物(`app/`,净室,零 npm 依赖)

```
app/
├── daemon.mjs          # 状态机:watch → 确认 → TERM 重启 → 端口发现 → attach → 注入 → 推数据
│                       # v0.2: relaunch 失败退避(2min/5min)+ 3 连败挂起 + macOS 通知;ZPRISM_CONFIG 可指隔离配置
├── cdp.mjs             # 最小 CDP 客户端(/json/list、WS、evaluate、persist script、screenshot)
├── data.mjs            # quota 双接口(监控池 + MCP 日池)+ db.sqlite 只读今日用量 + fetchContext 活会话上下文快照
├── payload/boot.js     # 注入载荷(幂等):主题引擎(三预设 × 亮暗双作用域各选预设,宿主亮暗翻转自动切换)
│                       #   + HUD(可拖拽/设置面板/配额行点击跳官方用量页/sync 年龄行)
│                       #   + 上下文试管(composer 旁停靠,无 composer 退 HUD 上方;点击拆解浮层;阈值变色)+ window.__zprism API;v0.3.0
├── prismctl            # status|pause|resume|suspend|logs|config;suspend=硬停,resume 清挂起态
├── install.sh / uninstall.sh               # launchd 生命周期控制
├── tools/probe.mjs     # 对活实例只读补探:root 类/全部 --color-* 变量/选择器清点/截图;--emulate-light 零打扰抓亮色值
├── tools/uitest-v02.mjs # v0.2 时代 16 项 UI 回归(历史存证;面板结构已被 v0.3 双作用域布局取代)
├── tools/uitest-v03.mjs # 对活实例跑 24 项 UI 回归(双作用域跟随/迁移/官方跳转/试管停靠与浮层/阈值色/竞态容忍断言)
├── config.json         # {paused, theme};config.default.json 是模板;测试用 ZPRISM_CONFIG 指隔离副本
└── evidence/           # HUD 三主题 + v0.2 新截图(面板/亮色作用域)+ 注入链/重启链日志
```

## 已验证事实(全部实测,含 11-25 二次会话新增)

1. **打包版 ZCode 接受 `--remote-debugging-port=0`**,随机端口写日志 `DevTools listening on ws://127.0.0.1:<port>/...`;**端口发现文件落 session 数据目录**(`ZCODE_DESKTOP_SESSION_DATA_DIR`,生产=`~/Library/Application Support/ZCode/session/DevToolsActivePort`),**不是 userData 根**。文件格式:首行端口、次行 browser WS path。文件在 app 退出后**残留**(stale),必须验活(`curl /json/version`)再用。
2. **⚠ `--user-data-dir` 是死路**(不变):主进程 `setPath("userData")` 覆盖 switch;并发测试必须 env 三件套 + `ZCODE_HOME`/`HOME` 兜底。
3. **进程检测坑**:Electron 把主进程 title 改写成 `ZCode`(ps args 看不到参数);**pgrep 对 LaunchServices 启动的新主进程失灵**,`ps -axo pid=,ppid=,comm=` comm==`ZCode`(helpers 名字带后缀不误中)稳定。同 bundle 多实例无法从可执行路径区分——**判实例归属 = lsof 该 pid 打开文件是否落在本 daemon 管辖的 userData/session 目录**(35896 事件:文件都在 session 侧,`dirname(sessionDir)` 前缀同时罩住两目录)。
4. **渲染层有完整语义 token 体系**(247 个 CSS 自定义属性,shadcn 风格):`--color-background/panel/sidebar/brand/border/input/tab/menu/...`,Tailwind utility 引用这些变量 → **主题 = 变量覆盖**(`html.dark[data-zprism-theme="x"]` 作用域,注入 style 靠后天然赢 cascade)。最初「无语义变量」结论是探针只查了 8 个名字的假阴性。
5. **主窗口无 CSP meta**,`Page.addScriptToEvaluateOnNewDocument`(持久)+ `Runtime.evaluate`(即时)全通;Runtime.evaluate 取返回值路径 = `msg.result.result.value`(send 已剥一层 envelope,写错得 undefined)。
6. **数据面全通,凭证不需要解密**:`~/.zcode/v2/config.json` 里 `provider/builtin:bigmodel-coding-plan/options/apiKey`(明文套餐 key,监控接口 `Authorization: <key>` 裸头)+ `provider/builtin:bigmodel-start-plan/options/apiKey`(明文 JWT,MCP 日池 `Authorization: Bearer <jwt>` + `X-Bigmodel-Authorization: Bearer <key>` + `Bigmodel-Target-Type: PERSONAL`)。credentials.json 的 enc:v2 依旧解不开,但绕开了。usage=`~/.zcode/cli/db/db.sqlite`(WAL,readonly 打开不挡写;`model_usage.started_at` 是**毫秒**;日界用 Node `setHours(0,0,0,0)` 算,SQLite strftime 修饰符组合会返回空)。
7. MCP Apps/plugin 沙盒 iframe 依旧够不到(v0 未处理,独立 target)。

## ⚠ 事故记录(2026-11-25 04:24)

测试重启链时,daemon(AUTO_APPROVE 测试模式)把**真实 ZCode(本会话宿主)误判为目标实例并 TERM**——当时判别只看 bundle 路径(lsof txt),同 .app 多实例分不出谁是谁。已修:实例归属按「打开文件落在管辖 userData/session 目录」判 + relaunch 前 pid 复检(TOCTOU)。教训入库:**测试 daemon 不带 NO_RELAUNCH 运行前,实例判别必须先证明**。恢复:真实 app 被温和退出后由用户重开,无数据损失。

11-25 v0.2 复测:隔离三件套下 relaunch ENABLED + AUTO_APPROVE 全链路重跑两次,lsof 归属判别只命中隔离实例、真实 app 完好(检测计数=1),安全模型成立。

## ⚠ 事故记录(2026-11-25 23:22 · opt-in 弹窗首验即哑)

生产首次弹 opt-in 框:「无任何提示」但日志 46ms 内记 declined。两层雷:①osascript 命令内嵌 `2>/dev/null` 把真实错误喂给 /dev/null,catch 只见空 stderr;②真错误是 **AppleScript 语法 -2741:用了 JS 习惯的 `+` 拼字符串(那边要 `&`)**——弹窗代码从未真弹过(全部测试走 AUTO_APPROVE)。修:去内嵌重定向、记 stderr、拼成纯单字符串。复盘铁律:**用户可见的关键路径(弹窗/通知)必须有生产首验,测试替身(AUTO_APPROVE)不算覆盖**;osascript 错误要落日志。

## ⚠ 污染边界(法务)

`reference/obsidian-prism/` 是 **GPL-3.0 + NOTICE** 完整上游克隆。读学架构可以(思路/机制不受版权限制),**禁止复制任何代码进 `app/` 交付物**。app/ 全部为净室重写,仅依赖公开协议(CDP)与实测结论。

## 安全模型

- CDP 仅 loopback,`--remote-debugging-port=0` 随机端口,`DevToolsActivePort` 文件发现;
- 激活需显式确认弹窗一次(osascript),拒绝进 30 分钟冷却;opt-in 持久化,`uninstall.sh` 全撤;
- daemon paused 启动,`prismctl resume` 才触碰 app;`prismctl suspend` 或自动挂起后**完全不碰 app**,仅 resume 可解;
- relaunch 只会 TERM「打开文件落在管辖目录」的实例,且 TERM 前 pid 复检;永不 force-kill(25s 温和退出窗口,超时放弃重试);
- **v0.2 优雅降级**:relaunch 后 100s 内无活端口计一次失败,退避 2min/5min 再试,3 连败挂起 + 通知——官方若 fuse 掉 port=0,最多 3 次重启后自动停手,不死循环。

## 验证记录(v0.2,2026-11-25,隔离实例两轮)

- relaunch 链:检测→AUTO_APPROVE→TERM→重启→端口→注入→推数据,~6s(两次复跑稳定);
- UI 回归 16/16:双作用域(亮暗切换跟随/无 light map 退 stock/回 dark 重挂)、stock 持久化(LS "none")、面板开合+4 项、拖拽换位+不误触折叠、sync 年龄行;
- probe.mjs:登录墙下 208 个 `--color-*` 变量、root 类 `dark theme-zai-dark platform-mac-desktop`、composer 选择器 0 命中(登录墙,待激活后真探);
- 优雅降级 fail 路径(3 连败挂起+通知)为**代码走查验证**,未活体复现(需「重启后端口永不来」场景,真实二进制做不出);上线后靠日志观察;
- 测试坑(带教训):测试 daemon 会读生产 `config.json`(paused=true)→ 必须加 `ZPRISM_CONFIG`;zsh `set -o pipefail` + `grep -q` 管线 = SIGPIPE 假阴;`for x in "$(cmd)"` 多行输出不分词(要 `${(f)…}`);测试脚本别放自己 `rm -rf` 的目录里。

## 验证记录(v0.2.1,2026-11-25,生产登录态)

- **生产激活全链路**:resume→弹窗(修复后)→用户点「启用」→TERM→重启→登录态注入→每分钟推数据,HUD 真实数据显示(sync now 年龄行);
- **登录态探明**:root 类同前(`dark theme-zai-dark platform-mac-desktop font-smoothing-enabled`),变量仍 208(语义层在根上全量,登录态不增);composer 锚点 `data-testid="v4-composer"` / `"v4-composer-input"`(Lexical contenteditable);sidebar/modelMenu 命中,宿主无 quotaUi(HUD 即唯一用量面板);testid 丰富(sidebar-* 系列);
- **light 校准零打扰法**:CDP `Emulation.setEmulatedMedia({features:[{name:'prefers-color-scheme',value:'light'}]})` → app renderer 跟 matchMedia 挂类切 `theme-zai-light` → probe 抓值 → **`clearEmulatedMedia` 在本 Chromium 不存在(-32601),恢复=再 set 回原 scheme**;probe.mjs `--emulate-light` 已封装(try/finally 恢复原值);宿主 light 原生 brand 恰为 `#0d9488`,与 prism light 选择互证;
- **三主题 light 真机截图验证**(live-light-{forest,ember}.png):浅绿/暖纸两套全 UI 生效,对比度正常,HUD 自动浅化;dark/light 作用域互切正常;
- **版本化注入**:daemon 记录每 target 的 persist-script identifier,live version ≠ boot.js 版本 → remove 旧脚本 + UNMOUNT_SNIPPET 清挂载 + 重注入;实战 0.2.0→0.2.1 热升级,**改 payload 不用重启 app**。

## 验证记录(v0.3.0,2026-11-26,生产活实例)

- **热升级 0.2.1→0.3.0**:daemon kickstart 重载新代码后下一 tick 自动 remove+unmount+重注入,零重启;`pushData: ctx=96K` 起真数据在推(会话燃烧中 85.9K→123.5K 连续可见);
- **上下文语义(重要,300 行实测)**:`model_usage.input_tokens` 是**总 prompt(含缓存)**,`cache_read` 是其子集而非加项——判据:每行 cacheRead≈input 且差值随会话升温收敛(4445→331),input−cacheRead=每轮新增非缓存 token;`cache_creation` 恒 0。**上下文填充 = input+output+reasoning**,cache 字段只作拆解展示(最初「input 为非缓存增量、三项加总」的注释是错读,已修);
- **活会话识别**:`session_runtime_presence` 表(process_id 可对上 daemon 管辖实例);无行时退全局最新一条(app 已关/stale 场景);
- **容量口径**:GLM-5.x 系 1M 配置上限(zcode docs「GLM-5.4 稳定的 1M 上下文」+ Flash 1,048,576 config limit);上游「512K」是 Antigravity/Claude 口径,不盲抄。config.json `contextCapacity` 可按模型前缀覆盖;浮层明示「capacity configurable」;
- **试管停靠**:composer 右缘外 10px、底对齐(dx=18/dy=0 实测);登录态必有 composer;无 composer 场景(payload 级模拟)退 HUD 上方;弹出框开合循环(open/close/reopen/outside-close)四态实测;
- **官方用量页**:宿主自身引用 `https://z.ai/manage-apikey/subscription`(asar 内 `zaiTeamCodingPlanManageUrl`),`openExternal` 在宿主 58 处;配额行点击→`window.open(url,'_blank')`(stub 验证 URL+target;真实 openExternal 路由是宿主标准行为,未点真链接打扰桌面);
- **双作用域主题**:DARK/LIGHT 各选预设,宿主亮暗翻转(class MutationObserver)自动切换(实测 dark→prism / light→ember);v0.2 单键 LS 自动迁移;面板按 HUD 位置自适应锚边(贴左屏不再裁边);
- **回归 24/24**(`uitest-v03.log`):含 unmount→fresh boot 存活、迁移、跟随切换、面板 2×4、跳转 stub、试管全链路、60%/85% 阈值变色;
- **测试坑**:placement tick(700ms)之前断言停靠位=必挂(时序);daemon 60s 推送会覆盖测试假数据——断言改成「fill 与同 JS turn 内 getContext() 自洽」即竞态容忍;`(async()=>{})` IIFE 在本 CDP 客户端 evalJson 不 await promise(没开 awaitPromise),返回 `{}`,验证要用链式同步 eval。

## 下一步(按优先级)

1. 上游对齐功能面(按需排期):工作台增强(长代码块折叠/吸顶/会话大纲/`Alt+↑↓`)、思考转译(沉浸/双语)、Omni 检视台、推理滑块(模型菜单,锚点已有 `[class*="model" i]`)。
2. 试管美化:上游 WebGL2 试管 shader( optical water vial)可作视觉升级;当前纯 CSS 已达标。
3. MCP iframe 侧注入(独立 target)。
4. 上游对齐观察:官方更新若动 `DevToolsActivePort`/renderer 路径/`v4-composer` testid,probe 一轮即知;优雅降级已兜底。
5. 观察窗:优雅降级 fail 路径(3 连败挂起)上线后未活体触发过,日志出现 `backing off`/`suspending` 即为生效。

## 建议技能

- `systematic-debugging`:官方更新后选择器漂移、注入失效、端口文件行为变化;
- `qa` / 无头截图配方:注入效果回归(截图对比三主题);
- `handoff`:下阶段收尾再写。

## 环境快照

- macOS 27.2 arm64,ZCode.app 4.0.0.10870(Electron 44.7.0 / Chromium 152),Node v24.19.0(nvm),launchd gui 域。
- launchd label `dev.acfufu.zcode-prism`,plist `~/Library/LaunchAgents/`,日志 `~/Library/Logs/zcode-prism.log`,状态 `~/Library/Application Support/zcode-prism/state.json`。
- 端口 9222 被本机 Chrome 占;测试一律 port=0 随机。
- 配方与坑的持久版:memory `zcode-desktop-cdp-injection-recipe.md`(~/.zcode/cli/memories/projects/zcode-ec21357791d34cad/memory/,已更新 11-25 新事实)。
