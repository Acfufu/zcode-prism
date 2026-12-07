# LESSONS.md — 动态工程错题本

> **AI 每次动手改代码前必读**（总行数由 `app/tools/static-ratchet-test.mjs` 硬锁 **≤ 150 行**）。
> - 与 `docs/HOST_FACTS.md` 的边界：`HOST_FACTS.md` 只记外部宿主客观事实（Electron / CDP / SQLite / DOM）；本文件只记**本仓开发与验证中暴露的工程失误模式与正例（`Done right`）**。
> - 与 `docs/DECISIONS.md` 的边界：已拍板的产品/UI/架构取舍记在 `docs/DECISIONS.md`（人类主权区，未经明确指令严禁删改）。
> - **三级升格漏斗**：
>   1. **L1 记入本文件**：平时返工/漏测随手追加，或阶段/发版前运行 `node app/tools/retro-digest.mjs` 复盘更新；同类问题每次复发递增命中数：`Seen N× / Dd (YYYY-MM-DD, ...)` —— **N = 累计命中次数**、**D = 括号内不同日期数**（同日多次命中只加 N、不加 D，括号内日期须与 D 逐一对应）。
>   2. **L2 升格硬规范（两条独立线）**：**慢性线**——同一活跃条目跨 **3 个不同日期**（`D ≥ 3`）即须升格进 `AGENTS.md` 或对应子目录 `AGENTS.md`；**急性线**——`N ≥ 3` 但 `D < 3`（一天内被多条独立证据坐实）只出提醒，是否升格由维护者判。
>   3. **L3 升格机械门禁**：凡能写成正则/AST/VM/单测守卫的，优先升格进 `app/tools/static-ratchet-test.mjs` 或 `check.mjs` 套件；**升格落地后即从本文件移出**，保持常驻短小。

## Active Lessons

1. **墙钟窗口状态不得仅靠写事件水位缓存**
   - `8f3c489` 的 `fetchSessionCatalog` 按 DB 写入水位缓存 `generating` 旗标，静默库下超 90s 窗口仍卡死 138s；`6f97686` 返工改为仅缓存重结构、读时轻算时间窗口。
   - 规则：凡含「距今 ≤N 秒」衰减语义的状态，缓存键须剥离墙钟态，读时做微秒级重算。
   - Done right: `6f97686` 保留目录结构水位缓存，读时仅补 presence + 单次窄索引复核。
   - Seen 1× / 1d (2026-12-06).

2. **窄栏 Grid 与动态高度浮层必做长文本防爆与切换后重锚**
   - 长模型名撑破试管右栏 grid 裁字（`fe58d4d`）、vial 切 breakdown 锚点漂移出 dock 上方（`e17a161`）、浮层设置卡被试管弹窗遮挡（`273136c`）、TPS 面板列表与详情卡高度失配（`35110b5`）。
   - 规则：新增或改写浮层/多栏卡片必带 `min-width:0` + 省略号防爆与内容切换后的锚点/高度复算，并顺手横扫同族弹层。
   - Done right: `8f3c489` 初版对泳道标题即落了 `16-char + min-width:0` 溢出自查；Q3 可信度详情行落 `grid-column:2 / -1 + min-width:0 + overflow-wrap:anywhere`，并以「360px 有无长句 overflow 完全相等」做证明（不是要求零溢出，旧溢出会被算成新账）。
   - Seen 2× / 2d (2026-12-05, 2026-12-06).

3. **关闭功能开关或切离宿主分页，不得只隐藏 DOM——须同步停队列、清定时、卸非托管挂载**
   - 切离设置页「外观」分页时 React 复用外层 wrapper 致 PRISM 卡片残留（`8f971d9`）；2026-12-05 实机审计确认关思考字幕开关后发送队列与段尾补发仍继续外发。
   - 规则：任何开关关闭、路由切离或热升级交接，必须同时验证「视觉不可见 + 队列/请求/rAF 归零」。
   - Seen 2× / 2d (2026-12-04, 2026-12-05).

4. **Headless Chrome 离线套件禁赌固定延迟，须等真实事件或挂载条件**
   - `ambient=0` rAF 竞态（`5901220`）、`sandbox-test` 未等 `Target.targetCreated` OOPIF 就绪（`d6f023b`）、CI 冷启动与 `DOMContentLoaded` 等待不足（`f8b47a4`）、慢 runner reload 提交晚于 until 首轮轮询致旧文档弱条件提前通过、seed/注入全被蒸发，四套件连红（`c9d49ae`）。
   - 规则：新建或修改 Headless Chrome 套件一律按事件/状态轮询收口（离开 `about:blank` → 夹具就绪 → `window.__zprism` 挂载 → OOPIF/rAF 稳定）；reload 后的等待必须跨文档证明——reload 前盖 `window.__zpReloadGate` 章，等盖章消失 + readyState + body 三重门。
   - Done right: `persist-orphan-test` 的 `reloadAndWait` ×5 收口，横扫 sandbox OOPIF 与 hud Page.reload（`c9d49ae`）。
   - Seen 2× / 2d (2026-12-04, 2026-12-07).

5. **安全过滤、路径归属与竞态测试须用对抗夹具做 Red check，防同构假阴性**
   - 2026-12-05 实机审计暴露 `lsof` 子串匹配误判兄弟目录 `ZCode-dev`、`SENSITIVE_NAMES` 漏 `.env.local/.env.production`、TOCTOU 响应按旧 `st.size` 截断致尾部检测串假阴性。
   - 规则：写安全/路径/竞态守卫测试必含兄弟前缀、变体后缀、头部探针等对抗用例，且先在未修代码上确认精准打穿（Red check）。
   - Seen 1× / 1d (2026-12-05).

6. **macOS 系统归属与启发式文本识别须走原生语义或显式白名单**
   - 直接 spawn ZCode 致 macOS TCC 麦克风权限归属错乱改走 LaunchServices（`8e17891`）；Omni 路径识别漏扩展名白名单致普通斜杠文本误高亮（`a6f0b51`）。
   - 规则：涉及系统权限/进程拉起优先走原生语义通道；启发式正则扫描一律加显式白名单收敛。
   - Seen 2× / 2d (2026-12-04, 2026-12-05).

7. **帧驱动（rAF）自停闭环须带非帧兜底；headless 与遮挡窗口会彻底饿死 rAF**
   - `perf-diag` 套件首版 10s 体检窗口 16s 仍未收表（残留 5 个 document 监听器 + 2 个观察器）：headless Chrome 只在合成器有绘制损伤时派发 BeginFrame——探针实测静默页 1.2s 仅 4 个 rAF 回调，补一个 1px 离屏动画后 ~72；活体窗口被遮挡/退后台同理。
   - 规则：凡「采到 N 秒自动停」只靠 rAF 推进的状态机，必须另挂一次性 `setTimeout` 截止兜底并在 teardown 里 `clearTimeout`；切到覆盖视图要丢弃半程窗口而非继续空采。
   - Done right: `19f-perf-diag.js` 的 `st.timer = setTimeout(..., PD_MS + 250)` + `pdOnCoverView()` 丢弃并按 `fromArm` 决定是否保留 arm。
   - Seen 1× / 1d (2026-12-06).

8. **Break/Red check 收尾须还原源码并立即重链 `boot.js`，不得只看 `git status`**
   - 本轮 7 组反向变异（改 `pdClassSrc`、删 watchdog、跳过 `removeEventListener`、去 19d 边沿钩子、删 generation disposer）逐组 `cp` 还原源码后忘记重建，最后一组变异留在 `boot.js` 里，直到 `check.mjs` 的 `payload-build` 新鲜度门禁报 STALE 才暴露。
   - 规则：临时改坏源码验证时，还原步骤固定为「源码 sha 复核 → `node app/payload/build.mjs` → `build.mjs --check`」；未跟踪的新模块 git 看不见内容漂移，不能当校验手段。
   - 12-07 复发（更狠的两种形态）：① 变异编排脚本自身在「写入变异 → 跑套件」之间抛异常（ESM 里误用 `require`），teardown 从未执行，最后一组变异不仅留在源码里，还被 `build.mjs` 重链进 `boot.js`——于是 `--check` 报「payload fresh」，新鲜度门禁对「带着变异重建」完全失明；② zsh `noclobber` 拒绝了 `>` 重定向，脚本压根没跑，我却把上一轮的旧日志当本轮结果读。
   - 规则（追加）：变异循环整体包 `try { … } finally { restore(); rebuild(); }`（备份在脚本启动时重拍，不复用上一轮 `.bak`）；日志用 `>|` 或先 `rm`，读结果前核对 mtime/哨兵行；tally 解析成 `?` 一律判 INCONCLUSIVE 重跑，绝不当绿灯。删「未使用变量」后必须先跑一遍该套件——`js-syntax` 只解析语法，抓不到 `ReferenceError`。
   - Seen 2× / 2d (2026-12-06, 2026-12-07).

9. **依赖真实性能 API 的 UI，离线夹具必须能造出该 API 的真实条目，否则渲染分支与空态文案零覆盖**
   - Phase 2 的 103 条离线断言全绿，却从未产生过一条真实 LoAF 条目（`top` 恒空），归因表 DOM 一次也没渲染出真实行；空态文案只断言了「无长帧」那条，「有长帧但零脚本条目」分支零覆盖。用户 12-06 人工实测截图当场暴露：正是这条分支下界面写着「本次窗口内 PRISM 无长帧」——一句没有证据的归因结论。
   - 规则：新增「读 `long-animation-frame` / `PerformanceObserver` 等真实观测数据」的面板，测试第一步先证明夹具能产出**该 API 的真实条目**（headless 只认 HTTP 下发的 `<script src>` 文件里的具名函数，`//# sourceURL=` 标签在 headless 不生效，见 HOST_FACTS #32），再对每一个「空/零」分支断言**互不相同的文案**；Break check 只能打穿已有断言，覆盖空洞要靠真实数据反查。
   - Done right: `perf-diag-test.mjs` §4b——夹具服务器下发 `zcode-prism-fixture.js` / `host-fixture.js` 生成三桶真行，另用打标签 eval 生成「有长帧、无脚本」态，断言三条空态字符串两两不同且不提 PRISM。
   - Seen 1× / 1d (2026-12-06).

10. **图形会话环境不得假设守护进程继承；Electron 的 `/proc/<pid>/environ` 不是可信验证面**
   - systemd user unit 在登录早期启动时 env 只有 `XDG_RUNTIME_DIR`，无 `DISPLAY` 的 spawn 让 ZCode 4.1.2 立即 `Missing X server or $DISPLAY` 退出，用户看到的是「重启后 prism 没起来」，旧逻辑还会反复 TERM 用户正常实例；而 `readProcEnv(app.pid)` 对活着的 Electron 恒返回空（Chromium 置 non-dumpable 并清空 environ，实测 `/proc/<pid>/environ` 为 `400`、0 字节），曾把「读不到」误判成「env 没传进去」。
   - 规则：Linux GUI 宿主的 spawn env 以 `systemctl --user show-environment` 为权威兜底，拿不到 `DISPLAY`/`WAYLAND_DISPLAY` 时拒绝 TERM 用户实例、下一 tick 重试；验证环境是否真正生效要看真实窗口（CDP `visibilityState` + 视口尺寸），不要拿目标进程 `/proc/environ` 当证据。
   - Done right: 2026-12-06 登录竞态回归——daemon 无 `DISPLAY`，从 manager env 恢复后 TERM 5137 → 重启 5732 → 注入成功，探针 `visible` / 957×736。
   - Seen 1× / 1d (2026-12-06).

11. **同镜像进程族判别须锚定显式入口，退出通道须先实测再写进状态机**
   - Windows 人工 review「退出 ZCode 再打开不被接管」：`ZCode.exe` 同镜像还跑 `resources\glm\zcode.cjs` app-server 与 `__zcode-plugin-host`，首版主进程判别放行 9 个进程而 `detectAppWindows` 取首个 → 重启命令打到无窗口子进程，单实例锁让新起实例自杀，永不重注。第二版改「argv 后有位置参数即非主进程」又反打真实场景（用户「用 ZCode 打开文件」、mock `ZCode.exe <script.js>`），三个离线套件当场打红。
   - 规则：进程族判别只认显式入口标记（`--type=`、打包 CLI 路径、plugin-host 名），且用真实用例双向证明（main 接受 + 子进程拒绝）；退出通道必须实测后再写——托盘设置下 `taskkill`/WM_CLOSE 实测 3/3 打不断，`WM_QUERYENDSESSION` + `WM_ENDSESSION` 实测 1s 退出。
   - Done right: `windowsRunsBundledCli` + `windowsQuitScript`，`windows-runtime-test` 168 断言双向锁死。
   - Seen 1× / 1d (2026-12-06).

12. **重试/重启状态机的每个失败出口都必须计数，否则退避与三振停摆形同虚设**
   - 同次 review：「退出没落地」与「spawn 失败」两条路径直接 `return false`，不计 `recordRelaunchFail()`；坏安装/log 显示每 ~100s 一次无限重试且无任何 backoff 迹象。
   - 规则：凡带退避或熔断的重试函数，逐个 exit 点核对是否落到计数；并用源码守卫正则把计数与 `return false` 绑定断言。
   - Done right: `windows-runtime-test` 对 quit 与 launch 两条路径各加 `/recordRelaunchFail\(\)[\s\S]{0,120}?return false;/` 断言。
   - Seen 1× / 1d (2026-12-06).

13. **「新鲜」类时间窗证明不了归属：必须拿写入者与当前对象比身份**
   - Chromium 退出**不删** `DevToolsActivePort`（实测干净退出后文件连同旧端口留着），`portFileFresh()` 只看 60s mtime 窗口，于是用户手开的新实例被「刚启动，等等」逻辑放行——日志实测重开到 daemon 第一次动作之间静默 **57 秒**，正是用户报的症状。
   - 规则：凡「文件/缓存刚写过所以先别动」的短路，都要回答「是谁写的」；能拿到对象启动时间就跟写入时间比（比文件新的对象必然不是写入者）。同时区分「查不到」与「不存在」：普查超时返回未知并跳过本轮，绝不当成对象消失去清状态。
   - Done right: `portFileFresh(app)` + `pidStartMs()`；`detectAppWindows` 普查失败 `return undefined`，tick 与 TOCTOU 守卫各一处显式分支。
   - Seen 1× / 1d (2026-12-06).

14. **异构 CI 宿主夹具纪律：路径比较基座必须「输入拼写 == realpath 展开」，浏览器媒体查询显式钉死**
   - GH windows-latest 四套件 CI 红本地绿，三轮迭代（`c9d49ae`→`e28f196`/`b99915e`→`1c74141`）收口：`%TEMP%` 是 8.3 短名目录，`~` 段不在 payload 路径正则字符类 `[\w.@+\-]`（linkify 零命中→右键菜单不建）；Node Windows 双 realpath——`fs.realpathSync` 保留输入拼写、`fs.promises.realpath`（vetFile 在用）展开真名，`realpathSync.native` 同 binding 但**对短名基座同样不展开**，换实现对齐无效（nodejs/node#50019 族）；Edge 镜像默认 `prefers-reduced-motion: reduce`，动效套件被产品逻辑按设计早退。
   - 规则：①夹具路径凡参与「与产品 realpath 输出的字符串等值比较」，整棵夹具树必须种在输入拼写==展开的基座上（win32 = `USERPROFILE` 而非 tmpdir）；行为面断言（状态码类）与拼写无关，可留旧基座。②活体套件连 CI 浏览器先 `Emulation.setEmulatedMedia` 钉 `no-preference`，不继承宿主 OS 动画设置。③CI 红不从本地重跑下结论：先读失败断言 extra JSON 找自洽解释，再逐轮加最小判别字段推探针链，用公开等价面（Highlight ranges / stats()）dump 不可达闭包状态。
   - Done right: hud-i18n-quota-test 与 omni-gateway-test 的 win32 `USERPROFILE` 夹具基座；motion-axis-test 的 setEmulatedMedia 钉死；探针链 v1–v9 逐层取证。
   - Seen 1× / 1d (2026-12-07).

15. **同 z-index 叠挂浮层的「后开者在上」必须靠 open 时重挂顶，首次 appendChild 顺序作数不了**
   - v0.21.2 叠挂方案默认「后开者在上 = 后 appendChild」，但 open 路径对**已建节点**直接复用（`cmpPanelBuild` 幂等 return），重开不重排 DOM——确认卡建得晚就永久压住面板，用户点「查看压缩面板」看到的仍是确认卡（2026-12-07 人工 review 实机截图暴露）。
   - 规则：同一 z-index 层级的浮层互相叠挂时，每个 open 入口必须 `zpFloatRaise(el)`（appendChild 活节点即移动到 `<html>` 末尾）实现 last-opened-wins；断言叠序不能只看 classList，必须 `document.elementFromPoint` 命中测试重叠区落进谁。
   - Done right: `01-core zpFloatRaise` + 六处 open 面接线（08i/08j/08d/08g/08k/08m），`compact-stack-test.mjs` 双向叠序 + 命中测试锁死。
   - Seen 1× / 1d (2026-12-07).

16. **ESM `Identifier 'x' has already been declared` 的报错文件不是肇事文件——先跑全量语法门禁**
    - 2026-12-07 一次任务连撞三次同作用域重名：测试套件在共享顶层 `try` 里追加新节（`mcpBody`、`resetCalls`），以及 `omni.mjs` 的 `_quotaRefresh` 方法体内已有 `let body` 又补 `const body`。最后一次 `node --check` 只查了被测套件（通过），真实肇事模块 `app/omni.mjs` 的冲突以「无文件名、无行号的 loader 堆栈」冒出来，据此去 grep 测试文件必然找不到。
    - 规则：①在同一作用域追加标识符前先 grep 拟用名（测试套件的顶层 `try` 块是**一个**作用域，跨节复用短名必炸）；②跨文件改动后报 SyntaxError 时第一步跑 `node app/tools/check.mjs --fast`（js-syntax 覆盖全部源文件），不要从消费者套件的堆栈反推肇事文件。
    - Seen 1× / 1d (2026-12-07).

17. **退休/清理路径本身不得成为外呼源：无在途无积压就必须静默**
    - T3 把 `thRetireSession → thCancelTask` 接上后，全量回归的 `session-follow` 当场打红：`op:'cancel'` 是无条件下发的，于是「字幕关闭 / 空闲」的页面在每次切会话时仍打网关——正好违反同一切片要证的「opt-in 之外零出站」。
    - 规则：新增任何清理、切换、热升级交接类的 HTTP 通知，先问「此刻真有东西要取消吗」，用 `live = aborted || busy || queue.length` 一类真实状态短路；同类横扫所有出站点（提交 / 取消 / 重试 / 探测），并各配一条「空闲态零请求」断言。
    - Done right: `12-thought.js thCancelTask` live 门 + `thought-trigger-test` §12i（关闭态切会话零出站；真有在途才要求网关释放槽位），`session-follow-test` 草稿会话零 `/session` 请求。
    - Seen 1× / 1d (2026-12-07).

18. **非交互路径写入的可视状态必须同步重绘；「两个入口状态一致」断言不得停在双方 idle 上假绿**
    - Q3 `third-party-provider` §7c 首跑即红：试管打开时的 `access` 轮次返回 `partial`，`settle` 已武装 15s 退避，但 `if (!manual) return;` 使 `vialRefreshSyncBtn()` 从未执行——浮动卡 `↻` 仍挂默认文案「立即刷新额度与重置卡」，点击却被退避静默拒绝；同节「两入口状态一致」断言在两边都停在 idle 时等值通过，把缺陷读成绿灯。
    - 规则：①凡由后台轮询、事件回调、其他窗口推送等**非交互路径**写入的可视状态，写入处必须立即重绘并安排到期复原；只在点击路径重绘，等于让控件「看着可用却拒绝操作」。把裸 `xxxUntil` 时间戳换成 `{ until, kind }` 一类可渲染语义，退避才自带解释。②写「A 与 B 一致」断言时同时钉住期望值（如 `fail === true` + 具体 title），否则初始态相等即假绿。
    - Done right: `08f-vial-refresh.js` `vialRefCool = { until, kind: failed | partial }`，partial/failed 两支无条件 `vialRefreshSyncBtn()` + `vialRefSchedule()`；`third-party-provider-test` §7c 双向（后台不着色 Break、退避不共用 Break）均观察为红。
    - 同日再命中（T4，计 N 不新增 D）：思考字幕把通道状态镜像到设置诊断卡，`thNotifyDiag()` 只挂在用户动作上，pump 自己走出的 `exhausted` 从不推卡 → 卡停在上一条判决、pill 永久 disabled；补 `thSvcFrom/thSvcReset` 状态跃变处 `if (changed) thNotifyDiag()`。同理「重绘签名」必须把**所有被绘入的输入**算进去（`uiLang` 漏进签名 → 切语言后字幕里的恢复入口仍是旧文案）。
    - Seen 1× / 1d (2026-12-07).

19. **反向验证（Break check）才能抓出的两类假绿：键盘事件夹具的 `text` 与「动作前快照」**
    - T4 首版 `Input.dispatchKeyEvent({ text: '\\r' })` 打给聚焦按钮，Enter 断言恒红——源码里 `'\\r'` 是**反斜杠加 r** 两个字符，Chrome 只往 `text` 里取真实字符，按键根本没进激活路径；改成 `'\r'` 当场转绿。另一处更阴：为验证「重绘会吞焦点」加了签名守卫，但 Break check 把守卫删掉后套件仍全绿——因为夹具 `b.focus()` 后**立即**发键，350ms 的 tick 还没来得及重建节点；同理「拒绝动作不得留下句子」的断言用了点击**之前**拍的快照，无论产品怎么写都恒真。
    - 规则：①合成键盘测试的 `keyDown` 必须带真实字符（`'\r'`/`'\t'`），并把 `keydown`/`click` 记录器钉在目标节点上随失败一起 dump，区分「没送达」与「送达没处理」。②凡是「时序才会暴露」的缺陷（重绘吞焦点、防抖、退避），断言窗口必须跨过 ≥2 个真实节拍（`sleep` 到 2× 间隔）并钉**节点身份**（挂标记比 `===` 引用）；写完先做 Break check，把断言逐条打红再恢复，红不了的就是假绿。③凡断言动作的副作用（或无副作用），快照必须在动作之后取，动作前快照只用来钉前置状态。
    - Done right: `thought-diagnostics-test` §5g（`sameNode` + `stillFocused` 跨 800ms，再发 `'\r'`）、§5f healthy 支 `hPost` 动作后快照；四组 Break（去在途合并 / 去镜像同步 / 去无条件重绘 / 去语言重绘）逐条打红。
    - Seen 1× / 1d (2026-12-07).

20. **披露类文档断言必须由本人 `grep` 到 `file:line`，委托审计的结论只能当候选清单**
    - D1 收口时并行派出的代码/文档审计里出现了多条臆造结论：声称存在 `__zprism-config` 把账号密钥写进 localStorage（`grep -rhoE "localStorage\.setItem\(\s*[A-Za-z0-9_$'.\"\`-]+" app/payload/src/*.js | sort -u` 实测 30 个键常量，无此键）、声称 `/open-with/apps` 会动态枚举全部 `.app`（实为 `app/omni.mjs:211` 的 `OPEN_WITH_APPS` 硬编码 22 项白名单，只对指定 bundle 路径 `statSync`）、声称 `/health` 没有 `build` 字段（`omni.mjs` 已带）、声称 `state.json` 未设 `0600`（`atomicWriteFile(..., mode = 0o600)`）。若照抄，等于往公开安全文档里写进不存在的缺陷与不存在的结论。
    - 规则：安全/隐私/披露口径的每条断言，落笔前自己指到 `file:line`；`file:line` 编号与引文同样不可信，以 `grep` 命中为准。同时警惕**反向**过窄表述——本次真实缺陷是两处「写得比代码保守/绝对」：README 写「`/api/translate` 不夹带用户凭据」（GLM 支实际携带 `Authorization: Bearer`）、SECURITY 写「零凭据暴露于渲染层」（`__zprism-omni-meta` 按设计缓存回环网关 `{baseUrl, token, wsRoot}`），这类才是 D1 该修的对象。
    - Done right: 只把可指认的事实写进双语 README/SECURITY（`REGION_FAMILIES` / `MCP_USAGE_URL` / `RESET_STATUS_URL` / `GTX_URL` / `EDGE_URL` / `GLM_URL` / `LS_DRAFT_KEY` + `DRAFT_TTL_MS` / `LS_THOUGHT_CACHE_KEY` 300 上限），并在计划 D1 证据段落记下弃用的臆造项与弃用原因；后续可考虑把「LS 键集合 ↔ SECURITY 披露清单」升格为 `static-ratchet` 门禁（L3），避免新增键静默漏披露。
    - **同一规则对我自己也成立**：V1 收口时我在进度播报里写「浏览器侧可控时钟已有 4 处内联副本（含 `ctx-audit` / `thought-diagnostics`）」并给出 `:3695` / `:1981` 等行号——`grep -rn "__zpOff\|__zpRealNow" app/tools` 实测只有 2 个文件（`hud-i18n-quota-test.mjs` / `third-party-provider-test.mjs`），行号也是凭印象拼的。凭「我记得读过」发言与抄委托审计的臆造同源，播报前同样要 `grep` 一次。
    - Seen 2× / 1d (2026-12-07).

21. **活体断言前先钉住运行代际，且断言词汇以源码为准**
    - 授权的活体只读验收开场，第一条探针 `__zprism.modules()` 就抛 `TypeError`：活体文档仍跑旧代 `#858fd06e`（日志 `2026-12-06T19:52Z` 注入，本地已是 12-07 03:52，早于 C1/C2），`GET /health` 的 `build` 为 `null`（旧 daemon 本地 03:51 启动，早于 C2 提交 09:07）。若不先比对代际，「旧载荷没有新 API」会被读成「新功能回归」。同一轮里我又用 `m.status !== 'ok'` 过滤必选模块，差点报出两条「必选未就绪」——真词汇是 `ready` / `waiting` / `not-applicable`。
    - 规则：活体验收固定三步——①`ps -o lstart` 比 daemon 启动时间与目标提交时间；②读页面自证 `__zprism.hash` 与新 API 是否存在；③不等先 `prismctl resume`，再以 daemon 日志的 `injected payload …（upgrade from …）` + `pushData … targets=1` 作落地证据，然后才开始断言。状态词汇、键名、行号同理：写比较式前先 `grep` 源码取值域，别拿「常理词汇」当真机词汇。
    - Done right: 计划 §V1 活体证据段留了 resume 前后的代际对照、三源版本一致、`modules()` 真机读数与残留计数；一次性只读探针放 `/tmp`，未进 `app/tools`、未派发任何事件。
    - Seen 1× / 1d (2026-12-07).

22. **制造出来的状态必须先自证「真的落进了像素」，否则断言会在旧状态上打绿**
    - V1 浅色/窄窗眼验连撞三堵墙：①**「`Emulation.setEmulatedMedia(prefers-color-scheme)` 对本载荷无效」这条结论本身是错的**，2026-12-07 真机重测推翻——全部事实（159ms 传递性翻转、`data-zprism-theme` 属性恒为 `"prism"` 的假阴性钩子、只翻宿主类不重渲染＝杂交态、`features:[]` 还原）已升格进 [docs/HOST_FACTS.md](docs/HOST_FACTS.md) 事实 34；本条只留教训形状：**信自己写过的结论而不去查事实账本与既有实现（`app/tools/probe.mjs --emulate-light`）就会走错路**。②`setDeviceMetricsOverride` + `captureScreenshot({captureBeyondViewport:true})` 连续两次返回**逐字节相同**的旧位图，`03-narrow-380-light.png` 与 `05-narrow-380-dark.png` md5 一致却「通过」；③手工发明的浅色 token 算出 1.25:1 假对比度。更早一轮抓 token 的遍历返回空表（Chrome 在 `CSSStyleRule` 上也暴露 `cssRules`，先下钻就把声明规则走丢了），空 map 让四项断言全部 vacuous 打绿。④同一模式的离线复刻版（2026-12-07 复刻预览页）：把测量改成异步渲染后逐卡采样，无头 Chrome 里 `requestAnimationFrame` 不触发（无合成帧）→ 页面只画出一半，门禁报「opts=2」被误读成产物坏了；且同帧测得的高度比稳态少一行（自报 869 vs 重测 892）。补一条：**页内自报的几何数字必须由「整棵树落位后」的最后一轮测量产生，并与外部重新测量逐卡对齐**（`reported == measured` 门禁）；无头里等帧一律用 `rAF` 与 `setTimeout` 竞速，切换状态后必须等「渲染完成」标志位而不是固定 sleep。
    - 规则：**「制造态三件套」（来源真 / 落地真 / 未落地即输出 `not evaluated`）已升格为 [AGENTS.md](AGENTS.md) 验收纪律常驻条款**，此处不再重复。未升格的补充：**忠实性 no-op 门禁**——把提取得到的「当前态」map 原样贴回，计算样式必须零变化，证明提取器读的是真值；`evalJson` 返回值先验类型再比较（`modDiag.summary()` 已返回字符串，二次 `JSON.stringify` 会把转义反斜杠数成「571 个路径分隔符」）。
    - Done right: `/tmp/live-light4.mjs`（18/18，含宿主浅色 map 合并、dark-map no-op 门禁、`rgb(43,43,43)`→`rgb(255,255,255)` 落地证明、截图 md5 必须互异、完整还原）与 `/tmp/color-audit.mjs`（扫 58 条 `zp-sc-*` 色值声明，0 例字面量越界，静态印证 DECISIONS.md:37「零新色值」）；复刻页 `/tmp/shot-preview.mjs` 28/28（含 reported==measured、中英口径差 +42/+58 双测）；体检卡文案的活体收口 `/tmp/zp-mdiag-live-final.mjs` 9/9（深浅双态各证「23 行原因格全空 + 无悬空分隔符 + 卡底提示 hidden 且文案等于顶行」，落地证明用 `features:[prefers-color-scheme:light]` 前后 `--color-brand`/`cardBg`/规则选择器三者同变，还原后逐项等于基线）。
    - Seen 4× / 1d (2026-12-07). **口径说明**：四次命中全在 2026-12-07 同日（①V1 活体浅色/窄窗眼验、④离线复刻预览页、本日活体浅色收口、uitest-v22 墨迹溢出不变式 red check 的配方注入与位图比对），走 L2 **急性线**（`N≥3` 但 `D=1`，未跨满 3 个不同日期、不触发慢性线），本次由维护者据当日实证拍板 **C + A** 升格（口径与否决理由见 [docs/DECISIONS.md](docs/DECISIONS.md) 工程治理节）：事实半 → [docs/HOST_FACTS.md](docs/HOST_FACTS.md) 事实 34；纪律半（制造态三件套）→ [AGENTS.md](AGENTS.md) 验收纪律。L3「可机械门禁即移出本文件」不适用——门禁已被否决（见 DECISIONS 否决①），故本条继续留未升格的现场三条：`captureBeyondViewport` 旧位图、手工 token 假对比、无头几何自报。

23. **依赖字体/环境度量的溢出制造态，夹具必须平台无关地保证「宽过盒子」；断言消息声称的行为须有独立子句证据**
    - Linux CI 首跑泳道套件即红（`d58f7e8` 修）：HUD 名行是等宽字体（0.6em ≈ 6.3px @10.5px），无 CJK 字库的 runner 上 CJK 落为等宽 tofu——23 字纯 CJK 标题 ≈145px 装得下 ~153px 名字盒，`scrollWidth > clientWidth` 制造态在 Linux 从未落地（macOS PingFang 全宽恒溢出，本地永远绿）。同轮揪出旧断言消息谎称「非 JS 截断」：JS 截到 30 字符仍溢出时 `nameClipped` 照样绿——溢出只证「CSS 在裁」，不证「JS 没截」；另凭印象把标题数成 21 字（实 23），+18 ASCII 本会撞 `LANE_TITLE_MAX=40` 触发 JS 截断，机械探针量出才免。
    - 规则：①凡「内容宽过盒子才落地」的制造态（ellipsis/spill/滚动条），夹具以平台无关度量保证溢出——等宽面按「字符数 × 0.5em ≤ 盒宽」最坏楼层算术进注释（本夹具 39×0.5em ≈ 205px > 153px），纯 CJK 夹具在无 CJK 字库的 CI 一律视为不落地；②断言消息里的每个声称都要有专属子句（`textContent === 夹具原文`）；③CJK 字数不数、量（canvas measureText/探针实测）。
    - Done right: `session-catalog-test` 夹具 `23 CJK + 'glm-5.3-flash-cp'`（39 字 < 40，DOM 守卫保持关）+ `nameText` 全文子句；Red check 两刀（MAX=12 两子句同红、MAX=30 时 nameClipped 仍 true 而新子句精准红——恰是旧断言守不住的口）。
    - Seen 1× / 1d (2026-12-08).
