# HANDOFF — zcode-prism

> 2026-11-25 · 接手目标:把「给 ZCode 桌面版做一个 obsidian-prism 同类插件」从可行性已证推进到可用交付。
> **v0.4.4 已交付且生产已热升级**(2026-11-26,0.3.0→0.4.0→0.4.1→0.4.2→0.4.3→0.4.4 五度零重启):EFFORT 档位条——宿主原生思考程度滑块(模型面板内,三档 低/高/最高)的桥接:HUD 行显示当前档、点击循环换档(不开面板)、`__zprism.effort` API(读=aria 解析,写=React 受控 range 的原型 setter)。v0.4.3:工作台加固——折叠态按内容签名持久化(扛流式重渲染)、折叠阈值可调(HUD 设置步进器)、大纲融合 navigator aria 文案(可用时)、**折叠块穿越 harvest 不再被剥(v0.4.1 静默丢折叠的修复)**。v0.4.1:工作台增强——会话大纲浮层(过滤/点击跳转)+ Alt+↑↓ 跨虚拟化间隙跳转 + 围栏代码块折叠吸顶条(diffs-container shadow root 内)。v0.3.0:composer 旁上下文试管(真数据)+ 配额行跳官方用量页 + 主题按亮暗作用域各选预设。v0.2.1 基座:daemon 优雅降级 + 三预设全校准 + HUD + 版本化热升级。

## 一句话现状

**生产环境激活运行:daemon watch → 用户点「启用」→ 温和重启带 CDP → 登录态真实 UI 注入,HUD 真实配额 + EFFORT 档位条(原生滑块桥接)+ 试管真实上下文 + 工作台(大纲/跳转/代码折叠+签名记忆/阈值可调),payload 版本化热升级(0.2.0→0.2.1→0.3.0→0.4.0→0.4.1→0.4.2→0.4.3→0.4.4 八度实战)。** v0.4.4 回归 15/15 + v0.4.3 回归 26/26 + v0.4 回归 18/18(生产活实例)。存证 `app/evidence/`(uitest-v044.log + uitest-v043.log + logs/wb43-* / v44-* / v04-* / v03-* / live-* / probe-*)。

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
│                       #   + 上下文试管(composer 旁停靠,无 composer 退 HUD 上方;点击拆解浮层;阈值变色)
│                       #   + 工作台(v0.4):会话大纲浮层+Alt+↑↓(自建 turn 注册表,容忍 timeline 虚拟化)
│                       #   + 围栏代码块折叠吸顶条(穿透 diffs-container open shadow,adoptedStyleSheets)+ window.__zprism API
├── prismctl            # status|pause|resume|suspend|logs|config;suspend=硬停,resume 清挂起态
├── install.sh / uninstall.sh               # launchd 生命周期控制
├── tools/probe.mjs     # 对活实例只读补探:root 类/全部 --color-* 变量/选择器清点/截图;--emulate-light 零打扰抓亮色值
├── tools/probe-workbench.mjs # 会话面结构探针:navigator/消息行/滚动视口/代码块/虚拟化证据
├── tools/uitest-v02.mjs # v0.2 时代 16 项 UI 回归(历史存证;面板结构已被 v0.3 双作用域布局取代)
├── tools/uitest-v03.mjs # 对活实例跑 24 项 UI 回归(双作用域跟随/迁移/官方跳转/试管停靠与浮层/阈值色/竞态容忍断言)
├── tools/uitest-v04.mjs # 对活实例跑 18 项工作台回归(注册表/大纲/跳转/pulse/composer 守卫/折叠条/unmount shadow 清扫/重挂重建)
├── tools/uitest-v043.mjs # 对活实例跑 26 项加固回归(签名记忆含 unmount→fresh boot 循环/折叠抗 harvest 不振荡/阈值 API+步进器/aria 融合与计数失配丢弃)
├── tools/uitest-v044.mjs # 对活实例跑 15 项 EFFORT 回归(aria↔get 契约/原型 setter 落档/别名/click 循环含 wrap/无档位隐藏与恢复/fresh boot/还原)
├── tools/probe-model-menu.mjs      # 模型菜单触发器清点 + 开菜单清点条目(一探)
├── tools/probe-model-menu2.mjs     # composer-model-panel 全量结构(二探;先落盘再派发关闭事件——合成 ESC 会自中断调用)
├── tools/probe-thought-slider.mjs  # 原生思考滑条 DOM 树(stop 点/thumb/aria)(三探,纯鼠标事件)
├── tools/probe-thought-levels.mjs  # range input 属性契约 value/min/max/step(四探)
├── tools/probe-thought-setter.mjs  # React 原型 setter 扫档 label↔value 映射 + 还原(五探)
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
8. **(11-26)聊天围栏代码块渲染在 shadow DOM 里**:每条 assistant 消息的围栏代码进 per-row `diffs-container`(**open** shadow root),`pre[data-file=""]` 直接是 shadowRoot 子元素——chat 面根本没有 Streamdown code-block 包装(asar 里那套 header/actions/body 属于别的 surface),没有文件名头栏,没有 `.line` 元素(gutter 是窗口化渲染,行数不可测);light DOM 只漏一个孤立语言 token("js")。文件 diff 卡(`data-file="路径"`)自带折叠 UI,不碰。样式穿透用 `adoptedStyleSheets`(共享 CSSStyleSheet,标 `__zprism` 供卸载识别)。
9. **(11-26)timeline 虚拟化 + navigator 懒渲染**:只挂首条用户行 + 尾部窗口(row id 过 190 而节点仅十来个);宿主自带 turn navigator(`v4-turn-navigator`,aria「对话问题导航」)的 dot 懒渲染(`data-rendered-item-count=0`,强制可见+hover 模拟都不出)→ 不可依赖。跳转/大纲走自建注册表 + 滚动搜索(滚动移动窗口使目标行挂载)。
10. **(11-26)流式期间宿主强制吸底**:当前 turn 流式中,程序化滚动全被顶回(30 跳实测)——跳转/大纲在流式中不可靠,turn 结束后正常。
11. **(11-26)注册型自定义元素坑**:`diffs-container` 的 shadow 可能在构造器挂好,外部 `attachShadow` 会抛——payload/测试代码必须 try/catch 回退用现成 `shadowRoot`。
12. **(11-26)折叠几何:rect 高度会骗人,scrollHeight 只穿透内容裁剪**。折叠钳位(`max-height:176 + overflow:hidden`)下 `getBoundingClientRect()` 只见 176px;`scrollHeight` 能穿透**内容**裁剪(真实围栏块高度全由内容撑出,穿透有效),但穿透不了**盒子样式**的高度(fixture 曾用 `style="height:500px"` + 一行内容,折后 scrollHeight 仍 176——夹具必须内容撑高)。折叠块测高必须 `max(scrollHeight, rect.height)`,否则 harvest 判「不够高」→ 拆 bar 剥折叠 → 下轮恢复 → 无限振荡。
13. **(11-26)同版本 payload 副本可共存且哨兵不设防**。测试手工 UNMOUNT+BOOT 与 daemon tick 相互竞速时,同文档可同时活两个同版本闭包——stale 哨兵(`api.version !== PRISM_VERSION`)只防**版本差**,同版本副本双双过哨兵、各自闭包状态漂移互拆(一个建 bar 另一个拆)。修复口径:**localStorage 是共享真源**,harvest 每轮重读 LS(阈值+折叠记忆),副本自动收敛;写路径只有 API/点击(写 LS+闭包)。
14. **(11-26)宿主自带原生思考程度滑块**(composer 右上模型按钮 → `composer-model-panel`,Radix popover):模型列表之外还有 `composer-thought-*` 控件组——`input[data-testid="composer-thought-slider"]` 是 **React 受控 `<input type=range>`**,`value/min/max/step = 2/0/2/1`(三档:`0=低`、`1=高`、`2=最高`,轨道 3 个 `composer-thought-slider-stop` 点),`aria-label=思考强度`,`aria-valuetext` 本地化档名;`composer-effort-shortcut` kbd 显示 ⌃T。**读档不开面板**:模型触发器 `chat-model-select-trigger` 的 aria 恒为 `<模型名> <档名>`(如「GLM-5.3-Flash 最高」),React 状态一变即刷。**写档**:裸设 `input.value=` + 派发 input/change **无效**(React 受控),必须 `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(inp, v)` + input 事件,宿主自行持久化。面板关闭用 body 上合成 pointerdown(外点)即可,勿用合成 ESC。
15. **(11-26)合成 Escape 键会自中断驱动它的工具调用**(本轮事故,四次「被拒」复盘实证):探针向 document 派发合成 ESC 关面板 → 桌面版 CLI 的「中断工具调用」快捷键被同一渲染层里的合成事件触发 → 调用被标「user doesn't want to proceed」,**但脚本进程照跑完**(JSON/log/截图全落盘)——工具返回值会撒谎,磁盘不会。铁律:**探针/测试一律纯鼠标合成事件;先落盘后关闭;工具结果与磁盘冲突时信磁盘**。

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

## 验证记录(v0.4.1,2026-11-26,生产活实例)

- **热升级链 0.3.0→0.4.0→0.4.1**:kickstart 零重启两度;教训——**boot.js 任何改动必须 bump 版本号**:daemon 只按版本差重注入,0.4.0 内部改源不 bump 的话,重启 app 后旧 persist script 源码复活且永不自愈;
- **turn 注册表**:活会话 2 turn 实抓;snippet 从用户气泡取(整行会混入工具条「复制/编辑」文案);turn id = `data-row-id`(数值有序,排序即会话序);
- **大纲浮层**:开/条目数对齐注册表/过滤清零/Escape 关/外点关,触发器 ☰ 停靠 timeline 界内(900ms tick);
- **Alt+↑↓**:jump 计数 +1、目标气泡 pulse 动画(data-zprism-pulse 950ms);composer 聚焦时按键被守卫拦截(isContentEditable/INPUT 检查);
- **代码折叠吸顶条**:真 fixture 446→176px(maxH 176/overflow hidden/mask 渐隐);合成块确定性夹具 500→176;`▾ fold`↔`▴ expand` 标签翻转;吸顶条 sticky 生效、底色从 pre 采样跟随主题(root class 翻转 → harvest → 重采样);
- **unmount shadow 清扫**:注入条/共享 sheet/`zp-wfold` 类全清,重挂后注册表与折叠条重建(boot 400ms 首次 harvest);
- **回归 18/18**(`uitest-v04.log`,生产活实例;合成 diffs-container 夹具保证确定性,真实块做可跳过加分项);
- **已知限制**:流式重渲染会重建 shadow(折叠态丢失,静止时开关正常——**丢折叠实为 harvest 量错钳位高度所致,已于 v0.4.3 修复**);mount 前被跳过的 turn 只有滚过才进注册表;流式中跳转被吸底覆盖;折叠阈值按渲染高度(≥360px)而非行数(行数不可测,见事实 8);
- **陈旧载荷哨兵**:document 级监听/interval 挂版本号比较,热升级后旧副本自动怠工——防未来升级双绑定;
- **测试坑**:合成 keydown 要派发到聚焦元素本身(派到 body 时 target≠composer,守卫测的是假路径);探针必须写 shadow 穿透版(querySelectorAll/textContent 全被骗,fixture 曾「查无」);合成 diffs-container 要 attachShadow 守卫(事实 11)且须挂在 conversation 内(sync 只扫会话范围)。

## 验证记录(v0.4.4,2026-11-26,生产活实例)

- **热升级链 0.4.3→0.4.4**:kickstart 零重启第五度(日志 `injected payload v0.4.4 … upgrade from 0.4.3`);
- **EFFORT 档位条**:HUD 新行(配额行下方,分隔线隔开)显示当前档名,点击循环 低→高→最高→低;档名真源是触发器 aria,每 2s tick + renderBody 后同步(同版本副本读同一 aria 自动收敛,事实 13 口径);
- **API**:`__zprism.effort = { levels:['低','高','最高'], get(), set(v), cycle(), last }`;get 同步返回 `{model, level, label} | null`;set 接受 0/1/2、档名、'low'/'high'/'max' 别名;**set/cycle 异步**(开面板→setter→验 aria→关面板),CDP 不能 await promise → 轮询 `last`(seq 推进 + pending 翻 false)后以触发器 aria 为准;
- **落档链路**:开面板(合成鼠标)→ 等滑条出现(≤2.4s)→ 原型 setter + input/change(裸 .value= 无效,事实 14)→ 轮询 aria 跟随(≤1.2s)→ body 外点关面板;自己开的面板自己关,用户已开着的不动;同档 no-op 即时返回;越界值按宿主 input.max wrap;
- **回归 15/15**(`uitest-v044.log`,生产活实例):aria↔get 契约/bad-level 即拒/三档落档+无残留面板/别名/click 循环含 wrap/无档位 aria→行隐藏+get null→还原恢复/fresh boot 重建/原档位还原(最高);
- **旧套件无回退**:v0.4.3 26/26 + v0.4 18/18 复跑全过(UNMOUNT 清单未变——effort 行在 #zp-body 内随 HUD 移除,无新 LS/监听);
- **已知限制**:档位枚举硬编码当前宿主三档(若官方加档,`EFF_LEVELS` 与 aria 正则 `\s(低|中|高|最高)$` 需对齐——中已进正则防显示层漏);依赖 `chat-model-select-trigger`/`composer-thought-slider` testid,官方改 testid 即失能(get 返回 null → 行隐藏,优雅降级);流式期间 set 与宿主状态机并发无防护(实测非流式路径稳定);
- **测试坑(带教训)**:HUD 行断言必须轮询(2s tick,一次性读数读到旧值——15/15 那次唯一 FAIL 就是这个);合成 ESC 自中断见事实 15;host aria 临时改写后要还原成**捕获值**而非硬编码(React 随时可能重渲染覆盖)。

## 验证记录(v0.4.2 + v0.4.3,2026-11-26,生产活实例)

- **热升级链 0.4.1→0.4.2→0.4.3**:kickstart 零重启两度(0.4.2 中途发现振荡 bug 后 bump 0.4.3 修复,再次印证「boot.js 任何改动必须 bump 版本号」);
- **折叠签名记忆**:折叠→replant(全新 shadow root+pre)→自动恢复折叠;UNMOUNT→fresh boot 循环后记忆仍生效(LS 持久化,重启 app 也活);unfold 后 replant 保持展开;签名为 djb2(头 8192+尾 1024 采样+全长),流式半成品内容哈希不同——设计使然,内容稳定后恢复;
- **v0.4.1 静默丢折叠 bug 修复(重要)**:v0.4.1 用户手折的块,任何 harvest(200ms 防抖,流式期间不断触发)都会量到钳位后的 176px < 360 → 判「不够高」→ 拆 bar+剥折叠。当时测试在单个 JS turn 内完成 fold+断言+unfold,完全没暴露;生产表现即 HANDOFF 里那条已知限制「折叠态丢失」。0.4.3 改 `max(scrollHeight, rect.height)` 折叠无感测高,夹具回归 `folded block SURVIVES harvest passes` 实证;
- **同版本副本共存战(事故+修复)**:首轮 23/24 复现 bar 忽有忽无;rect 探针抓到同毫秒 500/176 两次读数 + `distinctSheets=2` 实锤双闭包。修法见事实 13(LS 每轮重读);
- **折叠阈值可调**:HUD 设置面板 `fold − 360px +` 步进器(±60,clamp 120–2000),LS 持久化;API `wb.foldMin()/setFoldMin()`;动态阈值测试(块高 H:H+80 拆 bar / H−80 还 bar / clamp 2000 / 还原 360);
- **大纲融合 navigator aria**:当前视图 navigator 不存在(懒渲染/视图相关,事实 9 再证);合成 fixture(条目数=注册表数)→ 按序映射入 `turn.nav`,大纲 tooltip 取两者较长文案;计数失配/导航消失 → nav 文案丢弃不残留;
- **回归 26/26 + v0.4 套件 18/18**(`uitest-v043.log`,生产活实例);
- **已知限制更新**:流式重渲染仍重建 shadow,但折叠态由签名记忆恢复(流式中内容未稳时暂不恢复,稳定后下一轮 harvest 补上);折叠阈值语义 = 未折叠渲染高度,阈值调高会让已折叠但「不够高」的块连同 bar 一起被收(几何优先于记忆);折叠签名命中相同内容的块会一起折;
- **测试坑(带教训)**:rect 探针 hook 在元素上,读取路径要穿透 shadow(`pre.__zpLog` 不是 `window.__zpRectLog`);`scrollHeight` 穿透不了盒子样式高度,夹具必须内容撑高(80 行代码 ~1600px);CDP 内联 eval 引号地狱——调试脚本落文件跑,别 `node -e` 硬拼。

## 下一步(按优先级)

1. 上游对齐功能面(按需排期):思考转译(沉浸/双语)、Omni 检视台。~~推理滑块~~已于 v0.4.4 以「原生滑块桥接」形态交付(宿主面板自带滑块,prism 只做 HUD 行 + API,不重复造 UI);工作台增强四子项已于 v0.4.1 交付;加固三小项(签名持久化/阈值可调/aria 融合)已于 v0.4.3 交付。
2. 试管美化:上游 WebGL2 试管 shader(optical water vial)可作视觉升级;当前纯 CSS 已达标。
3. MCP iframe 侧注入(独立 target)。
4. 上游对齐观察:官方更新若动 `DevToolsActivePort`/renderer 路径/`v4-composer` testid/`diffs-container` 结构,probe 一轮即知;优雅降级已兜底。
5. 观察窗:优雅降级 fail 路径(3 连败挂起)上线后未活体触发过,日志出现 `backing off`/`suspending` 即为生效(11-26 复查仍零触发)。

## 建议技能

- `systematic-debugging`:官方更新后选择器漂移、注入失效、端口文件行为变化;
- `qa` / 无头截图配方:注入效果回归(截图对比三主题);
- `handoff`:下阶段收尾再写。

## 环境快照

- macOS 27.2 arm64,ZCode.app 4.0.0.10870(Electron 44.7.0 / Chromium 152),Node v24.19.0(nvm),launchd gui 域。
- launchd label `dev.acfufu.zcode-prism`,plist `~/Library/LaunchAgents/`,日志 `~/Library/Logs/zcode-prism.log`,状态 `~/Library/Application Support/zcode-prism/state.json`。
- 端口 9222 被本机 Chrome 占;测试一律 port=0 随机。
- 配方与坑的持久版:memory `zcode-desktop-cdp-injection-recipe.md`(~/.zcode/cli/memories/projects/zcode-ec21357791d34cad/memory/,已更新 11-25 新事实)。
