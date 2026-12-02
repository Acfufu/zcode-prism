# ZCode 宿主实测事实与事故复盘（Host Facts & Postmortems）

> 本文件从 [HANDOFF.md](../HANDOFF.md) 独立沉淀，记录关于 ZCode 桌面版（Electron / Chromium / SQLite / CDP / Shadow DOM）的长期实测事实、历史事故教训、法务净室边界与安全模型。
> 日常开发红线与命令见 [AGENTS.md](../AGENTS.md)；当前项目状态与待办见 [HANDOFF.md](../HANDOFF.md)。

## 已验证事实(全部实测,含 11-25 二次会话新增)

1. **打包版 ZCode 接受 `--remote-debugging-port=0`**,随机端口写日志 `DevTools listening on ws://127.0.0.1:<port>/...`;**端口发现文件落 session 数据目录**(`ZCODE_DESKTOP_SESSION_DATA_DIR`,生产=`~/Library/Application Support/ZCode/session/DevToolsActivePort`),**不是 userData 根**。文件格式:首行端口、次行 browser WS path。文件在 app 退出后**残留**(stale),必须验活(`curl /json/version`)再用。
2. **⚠ `--user-data-dir` 是死路**(不变):主进程 `setPath("userData")` 覆盖 switch;并发测试必须 env 三件套 + `ZCODE_HOME`/`HOME` 兜底。
3. **进程检测坑**:Electron 把主进程 title 改写成 `ZCode`(ps args 看不到参数);**pgrep 对 LaunchServices 启动的新主进程失灵**,`ps -eo pid=,ppid=,comm=`(v0.10.2 由 BSD `ps -axo` 改为 POSIX `ps -eo` 以兼容 Linux CI)按 `comm==ZCode`(helpers 名字带后缀不误中)稳定。同 bundle 多实例无法从可执行路径区分——**判实例归属 = lsof 该 pid 打开文件是否落在本 daemon 管辖的 userData/session 目录**(35896 事件:文件都在 session 侧,`dirname(sessionDir)` 前缀同时罩住两目录)。
4. **渲染层有完整语义 token 体系**(247 个 CSS 自定义属性,shadcn 风格):`--color-background/panel/sidebar/brand/border/input/tab/menu/...`,Tailwind utility 引用这些变量 → **主题 = 变量覆盖**(`html.dark[data-zprism-theme="x"]` 作用域,注入 style 靠后天然赢 cascade)。最初「无语义变量」结论是探针只查了 8 个名字的假阴性。
5. **主窗口无 CSP meta**,`Page.addScriptToEvaluateOnNewDocument`(持久)+ `Runtime.evaluate`(即时)全通;Runtime.evaluate 取返回值路径 = `msg.result.result.value`(send 已剥一层 envelope,写错得 undefined)。
6. **数据面全通,凭证不需要解密**:`~/.zcode/v2/config.json` 里 `provider/builtin:bigmodel-coding-plan/options/apiKey`(明文套餐 key,监控接口 `Authorization: <key>` 裸头)+ `provider/builtin:bigmodel-start-plan/options/apiKey`(明文 JWT,MCP 日池 `Authorization: Bearer <jwt>` + `X-Bigmodel-Authorization: Bearer <key>` + `Bigmodel-Target-Type: PERSONAL`)。credentials.json 的 enc:v2 依旧解不开,但绕开了。usage=`~/.zcode/cli/db/db.sqlite`(WAL,readonly 打开不挡写;`model_usage.started_at` 是**毫秒**;日界用 Node `setHours(0,0,0,0)` 算,SQLite strftime 修饰符组合会返回空)。
7. **MCP Apps / Gen UI / Extension View 沙盒 iframe 通道已打通(v0.9.0 实测)**:ZCode 对三类沙盒均在主渲染器挂载 `<webview data-testid="plugin-ui-webview" src="zcode-sandbox://shell-<64hex>/instance/<sbId>/">`,内嵌跨源 `<iframe title="plugin" src="zcode-sandbox://plugin-<64hex>/instance/<sbId>/index.html">`——在 Electron 44 CDP `/json/list` 与 `Target.getTargets()` 中同时暴露为独立 `type:"webview"` 与 `type:"iframe"`(带 `webSocketDebuggerUrl`)。MCP App 控制器无 `MutationObserver`,Gen UI/Extension View 仅盯 `class`/`style`/`data-theme`,且 `gen-ui.js` / `@modelcontextprotocol/ext-apps` 会往 `documentElement.style` 写内联变量、`typst`/`presentations` 亦各自硬编码 `--z-accent`/`--z-agent`/`--popover` 等。现由 `daemon.mjs` 对 `zcode-sandbox://plugin-*` `type:"iframe"` 直注 `sandbox.js`,以 `:root[data-zprism-theme="..."]` + `!important` 统一同步三类沙盒,同时明确排除 `browser-webview` 与外部网页。
8. **(11-26)聊天围栏代码块渲染在 shadow DOM 里**:每条 assistant 消息的围栏代码进 per-row `diffs-container`(**open** shadow root),`pre[data-file=""]` 直接是 shadowRoot 子元素——chat 面根本没有 Streamdown code-block 包装(asar 里那套 header/actions/body 属于别的 surface),没有文件名头栏,没有 `.line` 元素(gutter 是窗口化渲染,行数不可测);light DOM 只漏一个孤立语言 token("js")。文件 diff 卡(`data-file="路径"`)自带折叠 UI,不碰。样式穿透用 `adoptedStyleSheets`(共享 CSSStyleSheet,标 `__zprism` 供卸载识别)。
9. **(11-26)timeline 虚拟化 + navigator 懒渲染**:只挂首条用户行 + 尾部窗口(row id 过 190 而节点仅十来个);宿主自带 turn navigator(`v4-turn-navigator`,aria「对话问题导航」)的 dot 懒渲染(`data-rendered-item-count=0`,强制可见+hover 模拟都不出)→ 不可依赖。跳转/大纲走自建注册表 + 滚动搜索(滚动移动窗口使目标行挂载)。
10. **(11-26)流式期间宿主强制吸底**:当前 turn 流式中,程序化滚动全被顶回(30 跳实测)——跳转/大纲在流式中不可靠,turn 结束后正常。
11. **(11-26)注册型自定义元素坑**:`diffs-container` 的 shadow 可能在构造器挂好,外部 `attachShadow` 会抛——payload/测试代码必须 try/catch 回退用现成 `shadowRoot`。
12. **(11-26)折叠几何:rect 高度会骗人,scrollHeight 只穿透内容裁剪**。折叠钳位(`max-height:176 + overflow:hidden`)下 `getBoundingClientRect()` 只见 176px;`scrollHeight` 能穿透**内容**裁剪(真实围栏块高度全由内容撑出,穿透有效),但穿透不了**盒子样式**的高度(fixture 曾用 `style="height:500px"` + 一行内容,折后 scrollHeight 仍 176——夹具必须内容撑高)。折叠块测高必须 `max(scrollHeight, rect.height)`,否则 harvest 判「不够高」→ 拆 bar 剥折叠 → 下轮恢复 → 无限振荡。
13. **(11-26)同版本 payload 副本可共存且哨兵不设防**。测试手工 UNMOUNT+BOOT 与 daemon tick 相互竞速时,同文档可同时活两个同版本闭包——stale 哨兵(`api.version !== PRISM_VERSION`)只防**版本差**,同版本副本双双过哨兵、各自闭包状态漂移互拆(一个建 bar 另一个拆)。修复口径:**localStorage 是共享真源**,harvest 每轮重读 LS(阈值+折叠记忆),副本自动收敛;写路径只有 API/点击(写 LS+闭包)。**v0.5 根治:文档级代际计数器** `window.__zpGen`(每次完整 BOOT +1,监听器捕获该数并比对 `zpStale()`)——同版本旧闭包自动变哑;配合 `stopImmediatePropagation` 防同代双动作。**(11-27 修正)**「哨兵挂遍 workbench」是当时的失实记载:全文 grep 复核发现 wb 区间(1392–1864)零挂载,v0.5 只盖了 omni/thought/vial/hud——wb 的 keydown、wbScheduleHarvest(4 个入口共用)、wbPlaceTrigger 900ms tick 全裸奔,同版本旧副本的 capture 键盘路径拆台 v04 Alt 断言达一天(活体取证:单文档 118 代 BOOT,117 个旧 wb keydown 叠挂);0.8.1 补挂三处收口。遗留低危:`effortRowSync` 等幂等写路径仍只有版本哨兵(读宿主 aria 写同一 DOM,副本自动收敛,不拆台)。
14. **(11-26)宿主自带原生思考程度滑块**(composer 右上模型按钮 → `composer-model-panel`,Radix popover):模型列表之外还有 `composer-thought-*` 控件组——`input[data-testid="composer-thought-slider"]` 是 **React 受控 `<input type=range>`**,`value/min/max/step = 2/0/2/1`(三档:`0=低`、`1=高`、`2=最高`,轨道 3 个 `composer-thought-slider-stop` 点),`aria-label=思考强度`,`aria-valuetext` 本地化档名;`composer-effort-shortcut` kbd 显示 ⌃T。**读档不开面板**:模型触发器 `chat-model-select-trigger` 的 aria 恒为 `<模型名> <档名>`(如「GLM-5.3-Flash 最高」),React 状态一变即刷。**写档**:裸设 `input.value=` + 派发 input/change **无效**(React 受控),必须 `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(inp, v)` + input 事件,宿主自行持久化。面板关闭用 body 上合成 pointerdown(外点)即可,勿用合成 ESC。
15. **(11-26)合成 Escape 键会自中断驱动它的工具调用**(本轮事故,四次「被拒」复盘实证):探针向 document 派发合成 ESC 关面板 → 桌面版 CLI 的「中断工具调用」快捷键被同一渲染层里的合成事件触发 → 调用被标「user doesn't want to proceed」,**但脚本进程照跑完**(JSON/log/截图全落盘)——工具返回值会撒谎,磁盘不会。铁律:**探针/测试一律纯鼠标合成事件;先落盘后关闭;工具结果与磁盘冲突时信磁盘**。
16. **(11-26)宿主渲染层放行 renderer→loopback HTTP**——Omni 面板路线的生产前提,file:// 页面里 `fetch('http://127.0.0.1:<port>/health')` 拿到网关 401 JSON、iframe load 事件正常触发。Electron 默认不拦 loopback,实测无需任何宿主侧放行配置。网关鉴权用 URL 令牌(`?t=<32B hex>`),iframe src 直接带令牌即可。
17. **(11-26)postMessage targetOrigin 限制的是「接收方」origin,方向别搞反**:iframe→parent 的 hello 必须用 `'*'`——父窗口是 file://,origin 序列化为 `"null"`,任何具体值(包括网关自己的 origin)都会让浏览器静默丢弃消息(watchdog 假报警的根因);反方向 parent→iframe 则必须钉死网关 origin。父侧校验靠 `ev.origin === 网关 origin` + 消息形状双验。
18. **(11-26)evalJson 曾把页面异常吞成 "ok"**:`Runtime.evaluate` 的 `exceptionDetails.text` 恒为无信息量的 `"Uncaught"`,真因在 `exceptionDetails.exception.description`——页面级 ReferenceError 曾被包装成「注入成功」(见 11-26 事故记录)。cdp.mjs 已改为透出 description(截 500 字符),daemon 附加 boot eval 失败日志。铁律延伸:**eval 返回 ok ≠ 挂载段执行完整,UI 存在性要用 DOM 断言验**。
19. **(11-26)宿主推理面 = 流式临时块,三件套 + 滚动 ticker**:思考流式期间挂载 Radix collapsible(`data-slot=collapsible` 默认 closed),头行 = `[data-reasoning-label]`(「正在思考」)+ `[data-reasoning-streaming-text]`(单行滚动 ticker,`whitespace-nowrap overflow-hidden`);全文容器 `[data-testid="chat-reasoning-content"]` closed 时**不挂载**(Radix 卸载 closed content)。**ticker 是流的「后缀滚动窗口」而非全文累积**(实测 300ms 采样:textContent 长度 2~340 振荡,tail 恒为最新句)。思考段结束后数秒整块卸载(turn 未结束也卸载),turn 结束后 DOM 零残留;宿主设置 `messageStreamShowReasoning=true`(`~/.zcode/v2/setting.json`);turn 中途 tool-result 重渲染可能把已冻结的推理块**重新挂载**(文本冻结,ttickers DOM 序先于测试夹具)。上游 obsidian-prism 的思考块是持久的(Antigravity),其静态转译形态不可照搬。
20. **(11-26)翻译通道双证**:gtx(`translate.googleapis.com/translate_a/single?client=gtx`)本机 200/1.0s 直达;coding-plan key(`builtin:bigmodel-coding-plan`)+ `https://api.z.ai/api/coding/paas/v4/chat/completions` 直授 `glm-5.3-flash` 补全(GLM-5.x 系**默认带思考**,翻译请求必须 `thinking:{type:"disabled"}`,否则 max_tokens 全被 reasoning_content 吃掉)。GLM 的思考即使任务目标语言是中文也用英文输出——本机看英文思考是常态,转译有真实价值。
21. **(11-27)workspace root 通道 = db.sqlite `session.directory`**(v0.18 schema 实测):每会话一行的 workspace 绝对路径,与 daemon 已开的只读连接同库——活会话识别沿用 `session_runtime_presence` 优先、全局最新兜底的口径(join `session.id`),零页面态读取。页面侧 localStorage 键名也带路径(`zcode-v4-last-session:v1:<path>` 等)可作备选通道,但键族多、当前项要猜,不如库直读。`fetchWorkspaceRoot()` 30s 缓存,返回 null 时 payload 解析自动退回旧行为。
22. **(11-27)Chromium 152 `Page.addScriptToEvaluateOnNewDocument` 必须前置 `Page.enable`**:未先调用 `Page.enable` 时,CDP 仍静默返回 `{ identifier: '1' }`,但目标 reload/新文档时持久脚本**完全不触发**(headless OOPIF 套件实测复现;`poc/poc.mjs` 原先带 `Page.enable`,而 `cdp.mjs` 漏了)。`cdp.mjs` `addScriptOnNewDocument` 已补前置 `Page.enable`。
23. **(11-27)UNMOUNT 正则提取边界(`uitest-v06.mjs` / `uitest-v10.mjs`)**:活体套件用 `/const UNMOUNT_SNIPPET =([\s\S]*?);\s*const PORT_FILE/` 从 `daemon.mjs` 截取代码串并用 `new Function` 解析,任何新常量若插在 `UNMOUNT_SNIPPET` 与 `PORT_FILE` 之间都会造成提取语法错误——新常量一律放在 `COOLDOWN_FILE` 之后。**v0.10.2 起已由 `static-ratchet-test.mjs` 纳入 CI 硬门禁**。
24. **(12-01)persist-script 在 document-start 连 `documentElement` 都为 null**:payload 顶层任何 DOM 触碰都活不过 document-start——`observe(document.documentElement, …)`(null 非 Node)即抛 TypeError,Chromium 把 persist-script 异常静默吞掉,零 console 零日志。v0.9.3 前 boot.js 以 persist-script 注册后**从未真正在新 document 自挂载过**,每次 reload 的「恢复」全是 daemon 3s poll 活体 eval 兜底;定位手段:error 捕获 persist-script 前置注册 + `MutationObserver.prototype.observe` monkey-patch 记栈(栈帧直指顶层调用行)。铁律:**凡 persist-script 化的 payload,顶层只许纯声明,一切 DOM/观察器初始化延到 DOMContentLoaded;「挂载恢复」的断言必须区分 persist-script 自愈与 daemon poll 兜底**。**v0.10.2 起已由 `static-ratchet-test.mjs`(静态大括号配平 + `node:vm` `documentElement=null` 仿真)纳入 CI 硬门禁**。
25. **(12-01)`model_usage.output_tokens` 已包含 `reasoning_tokens`(2,141 行实证)**:对本机 `db.sqlite` 全部 2,141 条含思考记录逐行核对,`computed_total_tokens === input_tokens + output_tokens` 100% 成立——不得将 `reasoning_tokens` 重复叠加进总消耗(`v0.10.0` 同步修正 `fetchContext()` 并定案 `fetchSpeed()` 子代理聚合口径)。含思考请求的速率窗口默认 `completed_at - started_at`,但若同 `provider_id` 历史有效思考样本 `>= 5` 且 `(reasoning_tokens, time_to_first_token_ms)` 最小二乘斜率 `< 2.0 ms/token`(首块即落章),则改用 `completed_at - first_token_at`。
26. **(12-01)编码套餐只读重置卡接口复用同源 PERSONAL 请求头**:`GET https://zcode.z.ai/api/v1/coding-plan/reset/status` 与 `fetchMcpPool()` 完全复用 `v2/config.json` 明文 `jwt`/`apiKey` 与 `Bigmodel-Target-Type: PERSONAL`,实测返回 `available_five_hour_resets` / `available_week_resets`;严守只读红线,不触碰核销/领取/写接口。

## ⚠ 事故记录(2026-11-25 04:24)

测试重启链时,daemon(AUTO_APPROVE 测试模式)把**真实 ZCode(本会话宿主)误判为目标实例并 TERM**——当时判别只看 bundle 路径(lsof txt),同 .app 多实例分不出谁是谁。已修:实例归属按「打开文件落在管辖 userData/session 目录」判 + relaunch 前 pid 复检(TOCTOU)。教训入库:**测试 daemon 不带 NO_RELAUNCH 运行前,实例判别必须先证明**。恢复:真实 app 被温和退出后由用户重开,无数据损失。

11-25 v0.2 复测:隔离三件套下 relaunch ENABLED + AUTO_APPROVE 全链路重跑两次,lsof 归属判别只命中隔离实例、真实 app 完好(检测计数=1),安全模型成立。

## ⚠ 事故记录(2026-11-25 23:22 · opt-in 弹窗首验即哑)

生产首次弹 opt-in 框:「无任何提示」但日志 46ms 内记 declined。两层雷:①osascript 命令内嵌 `2>/dev/null` 把真实错误喂给 /dev/null,catch 只见空 stderr;②真错误是 **AppleScript 语法 -2741:用了 JS 习惯的 `+` 拼字符串(那边要 `&`)**——弹窗代码从未真弹过(全部测试走 AUTO_APPROVE)。修:去内嵌重定向、记 stderr、拼成纯单字符串。复盘铁律:**用户可见的关键路径(弹窗/通知)必须有生产首验,测试替身(AUTO_APPROVE)不算覆盖**;osascript 错误要落日志。

## ⚠ 事故记录(2026-11-26 · buildOmni 引用错误被 evalJson 吞成 "ok",半天级)

v0.5.0 注入「成功」但 Omni UI 全无:挂载段调用了 `buildOmni()` 而函数实名是 `omniBuild()` → ReferenceError 打断挂载段后半(omni style/监听/主题引擎全没挂)。雪上加霜:旧版 evalJson 只透出 `exceptionDetails.text`(恒为 `"Uncaught"`),页面级异常被包装成正常返回 → daemon 日志、工具输出全部显示成功。三层修复:①函数名修正;②cdp.mjs 透出 `.exception.description`(事实 18);③daemon 对 boot eval 返回 `{error}` 时落日志。发现路径:直接在页面 eval `typeof window.__zprism.omni` 得 `undefined`,再 eval `omniBuild` 抛 ReferenceError 才现形。教训:**页面异常必须读 description;「工具返回值会撒谎」(事实 15)在此升级为「成功返回值也会撒谎」——注入类交付物的验收断言必须落在 DOM 存在性上,不能停在 eval 无异常**。

## ⚠ 污染边界(法务)

- `reference/obsidian-prism/` 是 **GPL-3.0 + NOTICE** 完整上游克隆。读学架构可以(思路/机制不受版权限制),**禁止复制任何代码进 `app/` 交付物**。
- 外部参考 `ByteRax/zcode-token-usage-statusbar`(见 [docs/absorption-plan-zcode-statusbar.md](./absorption-plan-zcode-statusbar.md))仅作只读静态评估与机制借鉴,同样**零代码拷贝**并严守四条吸收红线:零磁盘篡改(不碰 `app.asar`/`zcode.cjs`)、不扩大凭据接触面(只读 `v2/config.json`)、严守产品克制、零 npm/Python 运行时依赖。
- 外部参考 `openchamber/openchamber`(见 [docs/design-context-vial-session-following.md](./design-context-vial-session-following.md))仅远程源码只读审查(未本地安装),借鉴「跟随当前查看会话 + 消息倒查 + other 桶」公开统计口径,零代码拷贝。
- `app/` 全部为净室重写,仅依赖公开协议(CDP)与实测结论。

## 安全模型

- CDP 仅 loopback,`--remote-debugging-port=0` 随机端口,`DevToolsActivePort` 文件发现;
- 激活需显式确认弹窗一次(osascript),拒绝进 30 分钟冷却;opt-in 持久化,`uninstall.sh` 全撤;
- daemon paused 启动,`prismctl resume` 才触碰 app;`prismctl suspend` 或自动挂起后**完全不碰 app**,仅 resume 可解;
- relaunch 只会 TERM「打开文件落在管辖目录」的实例,且 TERM 前 pid 复检;永不 force-kill(25s 温和退出窗口,超时放弃重试);
- **v0.2 优雅降级**:relaunch 后 100s 内无活端口计一次失败,退避 2min/5min 再试,3 连败挂起 + 通知——官方若 fuse 掉 port=0,最多 3 次重启后自动停手,不死循环。
