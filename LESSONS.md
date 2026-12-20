# LESSONS.md — 动态工程错题本

> **AI 改码前必读**（总行数由 `app/tools/static-ratchet-test.mjs` 硬锁 **≤ 150 行**，达 **135 行**即出非阻塞预警 `HINT` 提醒运行 `retro-digest.mjs`）。
> - 边界：`docs/HOST_FACTS.md` 记外部宿主客观事实；`docs/DECISIONS.md` 为人类主权已拍板决策；本文件只记**本仓开发/验证暴露的工程失误模式与 `Done right` 正例**。
> - **三级升格漏斗**：**L1** 平时返工/漏测追加或跑 `node app/tools/retro-digest.mjs` 更新，`Seen N× / Dd (YYYY-MM-DD, ...)` 记累计命中 `N` 与不同日期数 `D`（同日再踩只加 `N`）；**L2** **慢性线** `D ≥ 3` 强制升格进 `AGENTS.md` 或子目录 `AGENTS.md`，**急性线** `N ≥ 3 && D < 3` 只出提醒由维护者裁决；**L3** 能写成正则/AST/VM/单测的优先升格进 `static-ratchet-test.mjs` 或 `check.mjs` 并移出本文件。

## Active Lessons

1. **墙钟窗口状态不得仅靠写事件水位缓存**
   - `8f3c489` 按 DB 写入水位缓存 `generating`，静默库超 90s 仍卡死 138s。**规则**：含「距今 ≤N 秒」衰减语义的状态，缓存键剥离墙钟态、读时轻算；Done right：`6f97686` 仅缓存重结构，读时补 presence + 单次窄索引复核。
   - Seen 1× / 1d (2026-12-06).

5. **安全过滤、路径归属与竞态测试须用对抗夹具做 Red check，防同构假阴性**
   - 12-05 审计暴露 `lsof` 子串误判 `ZCode-dev`、`SENSITIVE_NAMES` 漏 `.env.local/.env.production`、TOCTOU 响应按旧 `st.size` 截断致尾部检测假阴性。**规则**：安全/路径/竞态测试必含兄弟前缀、变体后缀、头部探针等对抗用例，且在未修代码精准打穿（Red check）。
   - Seen 1× / 1d (2026-12-05).

6. **macOS 系统归属与启发式文本识别须走原生语义或显式白名单**
   - 直接 spawn ZCode 致 TCC 麦克风归属错乱改走 LaunchServices（`8e17891`）；Omni 漏扩展名白名单致普通斜杠文本误高亮（`a6f0b51`）。**规则**：系统权限/进程拉起走原生语义通道；启发式正则加显式白名单收敛。
   - Seen 2× / 2d (2026-12-04, 2026-12-05).

7. **帧驱动（rAF）自停闭环须带非帧兜底；headless 与遮挡窗口会彻底饿死 rAF**
   - `perf-diag` 10s 窗口 16s 未收表：headless 只在有绘制损伤时派发 BeginFrame（静默页 1.2s 仅 4 个 rAF，加 1px 动画后 ~72）；遮挡/后台同理。**规则**：rAF 定时收表状态机须另挂 `setTimeout` 兜底并在 teardown 清理，切覆盖视图丢弃半程；Done right：`19f` `setTimeout(..., PD_MS+250)` + `pdOnCoverView()`。
   - Seen 1× / 1d (2026-12-06).

9. **依赖真实性能 API 的 UI，离线夹具必须能造出该 API 的真实条目，否则渲染分支与空态文案零覆盖**
   - Phase 2 103 条全绿却零真 LoAF 条目，「有长帧零脚本」分支在 12-06 实测才暴露谎称「PRISM 无长帧」。**规则**：读 `long-animation-frame` 等真实 API 时，先证夹具能产出真实条目（headless 只认 HTTP `<script src>` 具名函数，`//# sourceURL=` 不生效，见 HOST_FACTS #32），再对每个空态断言互异文案；Done right：`perf-diag-test` §4b。
   - Seen 1× / 1d (2026-12-06).

10. **图形会话环境不得假设守护进程继承；Electron 的 `/proc/<pid>/environ` 不是可信验证面**
    - systemd 早启无 `DISPLAY` 致 spawn 退出并反复 TERM 用户实例；且活 Electron 清空 `/proc/<pid>/environ`（0 字节）曾误判为 env 未传入。**规则**：Linux GUI spawn env 以 `systemctl --user show-environment` 兜底，无图形会话拒绝 TERM；验证用真实窗口（CDP `visibilityState` + 视口）而非 `/proc/environ`；Done right：2026-12-06 登录竞态恢复重启注入。
    - Seen 1× / 1d (2026-12-06).

11. **同镜像进程族判别须锚定显式入口，退出通道须先实测再写进状态机**
    - `ZCode.exe` 同镜像跑 `zcode.cjs` 与 `__zcode-plugin-host`，首版错杀子进程、二版拒位置参数又打红「打开文件」场景。**规则**：进程判别只认显式入口（`--type=`、打包 CLI、plugin-host）并双向测试；退出通道实测再写——托盘设置下 WM_CLOSE 3/3 失败，`WM_QUERYENDSESSION + WM_ENDSESSION` 1s 退出；Done right：`windowsRunsBundledCli` + `windowsQuitScript`（168 断言）。
    - Seen 1× / 1d (2026-12-06).

12. **重试/重启状态机的每个失败出口都必须计数，否则退避与三振停摆形同虚设**
    - 「退出未落地」与「spawn 失败」直返 `false` 未调 `recordRelaunchFail()`，形成 ~100s 无限重试。**规则**：逐个 exit 点核对计数并用源码正则把计数与 `return false` 绑定；Done right：`windows-runtime-test` `/recordRelaunchFail\(\)[\s\S]{0,120}?return false;/`。
    - Seen 1× / 1d (2026-12-06).

13. **「新鲜」类时间窗证明不了归属：必须拿写入者与当前对象比身份**
    - Chromium 退出不删 `DevToolsActivePort`，60s `portFileFresh()` 放行新实例致重开静默 57s。**规则**：短路前用 `pidStartMs()` 比文件 mtime 证写入者身份；普查超时返回 `undefined`（未知≠消失）并跳过本轮；Done right：`portFileFresh(app)` + `detectAppWindows` 双分支。
    - Seen 1× / 1d (2026-12-06).

15. **同 z-index 叠挂浮层的「后开者在上」必须靠 open 时重挂顶，首次 appendChild 顺序作数不了**
    - 已建面板复用时不重排 DOM，后建的确认卡永久压住面板（12-07 实机截图暴露）。**规则**：同层浮层每次 open 必须 `zpFloatRaise(el)`（`appendChild` 移到 `<html>` 末）；断言叠序用 `document.elementFromPoint` 命中测试；Done right：`01-core zpFloatRaise` + 6 处接线 + `compact-stack-test`。
    - Seen 1× / 1d (2026-12-07).

16. **ESM `Identifier 'x' has already been declared` 的报错文件不是肇事文件——先跑全量语法门禁**
    - 测试 `try` 跨节或 `omni.mjs` 同方法体变量重名时，loader 堆栈常无文件名/行号，反推消费者文件必找不到。**规则**：追加变量先 grep 同作用域（顶层 `try` 属同一作用域）；跨文件报 SyntaxError 先跑 `node app/tools/check.mjs --fast`。
    - Seen 1× / 1d (2026-12-07).

17. **退休/清理路径本身不得成为外呼源：无在途无积压就必须静默**
    - `thRetireSession → thCancelTask` 无条件发 `op:'cancel'` 致字幕关闭态切会话仍打网关（打红 `session-follow`）。**规则**：清理/热切发 HTTP 前以 `aborted || busy || queue.length` 真实态短路，横扫所有出站点并配「空闲零请求」断言；Done right：`12-thought thCancelTask` + `thought-trigger §12i` + `session-follow`。
    - Seen 1× / 1d (2026-12-07).

18. **非交互路径写入的可视状态必须同步重绘；「两个入口状态一致」断言不得停在双方 idle 上假绿**
    - `access` 退避设好却提前 return 致按钮看着可用实则拒点（`08f`）；T4 pump 走出的 `exhausted` 未调 `thNotifyDiag()` 致卡面滞留旧态；`uiLang` 漏进重绘签名致切语言不变。**规则**：后台/事件/他窗写入可视态必即时重绘（带 `{ until, kind }` 语义）且重绘签名覆盖全输入；「一致」断言必钉住期望态而非空态等值；Done right：`08f` `vialRefCool` + `third-party-provider §7c` 双向 Break。
    - Seen 1× / 1d (2026-12-07).

19. **反向验证（Break check）才能抓出的假绿：键盘事件夹具的 `text`、「动作前/动作后快照」与「未归属的像素」**
    - `text: '\\r'` 发出反斜杠+r 两字符未进 Enter 激活；`focus()` 后未等重绘节拍直接按键吞不了焦点；副作用断言误取动作前快照恒真。**新增同族两刀（12-08 `uitest-v09`）**：③ 收尾断言拿「恢复动作之后再读一次快照」当基线（`restored.sig === restSnap.sig`）——构造上自洽，宿主预设根本没还原也恒绿，基线必须是动作前的 as-found 值；④ 位图证据只比 digest 不比状态，把「别的状态的帧」记成本状态的证据（host clip 是纯色且会滞后，`ember` 帧字节等于 `prism` 帧）。**规则**：按键 `keyDown` 用真实字符 `'\r'` 并钉监听记录；时序类断言跨 ≥2 个真实节拍并钉节点身份、先 Break check 打红再保留；副作用与恢复类断言的基线取自动作之前并在收尾读回真实状态；任何位图证据必须先声明它承载的是谁的像素、并在采集时同页读回被测状态做归属（读不回即 `not evaluated`，不得记绿）；Done right：`thought-diagnostics §5f/§5g` + 4 组 Break、`uitest-v09` as-found 基线 + teardown 读回 + 三态 token 分离断言。
    - Seen 2× / 2d (2026-12-07, 2026-12-08).

20. **披露类文档断言与进度播报必须由本人 `grep` 到 `file:line`，委托审计的结论只能当候选清单**
    - D1 委托审计多条臆造（不存在的 `__zprism-config`、`open-with/apps` 动态枚举、无 `build`/`0600`），而真漏的是 GLM 携 Bearer 与 `__zprism-omni-meta` 缓存网关令牌；V1 我本人也凭记忆误报 4 处内联时钟（实为 2）。**规则**：披露与播报的每条数字/文件/行号必亲自 `grep` 核实，并防过度保守漏报。**LS 键集合 ↔ `SECURITY.md` 核对已升格为 `static-ratchet-test.mjs` L3 门禁**；Done right：D1 按代码实证改写双语文档并记录弃用臆造项。
    - Seen 2× / 1d (2026-12-07).

21. **活体断言前先钉住运行代际，且断言词汇以源码为准**
    - 活体常停在旧代（`build:null` / 缺新 API）致「未生效」误判；凭常理写 `status !== 'ok'` 过滤真值 `ready/waiting/not-applicable` 险出误报。**规则**：活体验收先比 `ps lstart` 与目标提交 → 核 `__zprism.hash` → 不等则 `prismctl resume` 并取日志 `upgrade from` + `targets=1` 证据；枚举词汇先 `grep` 源码；Done right：计划 §V1 活体证据 + `/tmp` 只读探针。
    - Seen 1× / 1d (2026-12-07).

22. **跨平台控制脚本「正则验过」≠ 跑得通：真机行为 + 真解析器 + CLI 参数绑定三面都要落地**
   - 12-08 首台 Win11 arm64 实测一次性暴露 4 处 macOS 全绿门禁零覆盖的缺陷：`uninstall-win.ps1` 函数声明晚于首次调用（PowerShell 运行时绑定）→ 托管副本永不删除；非交互账号 `GetFolderPath('Startup')` 返回 `''` → `Join-Path` 抛错杀掉整段收尾；`-PathType Link` 仅 PS7 有 → 5.1 下状态清理整段死代码；`prismctl-win.ps1` 未声明 `[switch]`，把 `--json` / `--check` 吞成位置参数。**规则**：① 平台脚本在真宿主跑「安装→重装→卸载→`--purge`」行为断言（用 `ZPRISM_SKIP_TASK` / `ZPRISM_SKIP_SYSTEMD` / `ZPRISM_SKIP_LAUNCHCTL` 隔离，不注册监督器、不碰宿主）；② 门禁在 win32 上改用 `[Parser]::ParseFile` 真解析器而非正则近似；③ 文档里每种 CLI 拼写（`--flag` 与 `-Flag`）都必须有断言。Done right：`user-artifact-test` §6（7 项行为）+ `windows-runtime-test` 真解析器块（210/210）。
   - Seen 1× / 1d (2026-12-08).

23. **依赖字体/环境度量的溢出制造态，夹具必须平台无关地保证「宽过盒子」；断言消息声称的行为须有独立子句证据**
    - Linux 无 CJK 字库时 23 字纯 CJK 按 0.6em tofu 折算 ≈145px 装得下 153px 盒，溢出未落地；`nameClipped` 也证不了「非 JS 截断」；凭数 21 字实 23 险撞 `LANE_TITLE_MAX=40`。**规则**：① 等宽溢出夹具按「字符数 × 0.5em > 盒宽」保证落地；② 断言每个声称配专属子句（`textContent === 原文`）；③ CJK 字数用探针实测不凭印象数；Done right：`session-catalog` `23 CJK + 'glm-5.3-flash-cp'` + 2 刀 Red check。
    - Seen 1× / 1d (2026-12-08).

24. **异构 CI 宿主的归档链先「仪表化让错误终止」，再修功能；PS 5.1 cmdlet 错误默认非终止可造假绿**
    - windows-fast 5 红收敛（run `48027307496`→`48032529038`）：`.NET ZipFile.CreateFromDirectory` 写 `\` 条目（Expand-Archive 解成字面文件名）→ bsdtar 修包后 runner 的 `Expand-Archive` cmdlet 自身 3 参重载炸（与 `-Force` 无关）→ `%TEMP%` 8.3 短路径 + PS 5.1 非终止错误 exit 0 零解包假绿，前两刀功能猜测都在被吞的日志里盲修。**规则**：① PS 5.1 夹具顶层 `$ErrorActionPreference='Stop'`，产物落 terminating 证据；② runner 零依赖归档创建用 bsdtar `tar -a -cf`（写 `/` 条目、保留顶层目录），解包直调 2 参 `[IO.Compression.ZipFile]::ExtractToDirectory`；③ 外部环境连环红先提交一版纯仪表化改动让真实报错可见，不做第二刀功能猜测。Done right：`fcf51fe`/`0cbc577` EAP Stop → `a361941` 一刀绿 40/40。
    - Seen 1× / 1d (2026-12-08).

25. **「写后立刻读」的外部 API 是最终一致：单次读必须换成带截止的轮询**
    - `release.yml` `createRelease` 后 17ms `listReleases` 看不到刚建的 draft，attach 失败并留下空壳 draft（run `48035690430`）。**规则**：外部系统 write→read 一律带截止轮询（本次 12×5s≈60s）且穷尽后显式 `setFailed`，禁止把单次读当同步保证。Done right：`1fc5bc2` attach 轮询。
    - Seen 1× / 1d (2026-12-08).

26. **夹具的墙钟断言不得拿「两次独立时钟读之差」与设定值做严格相等——要夹区间**
    - `windows-fast` run `48315274695` 报 `{"offset":40000,"delta":39999}`：`virtualClockClean().delta` 是先读移位值、**再**读一次原生时钟，两次跨毫秒边界就必然少 1，而载荷侧完全正确（同日 09:42 同一断言在绿基线上刚过＝间歇假红）。**规则**：① 可控时钟用两次原生读把真实偏移夹在 `[delta, max]` 并暴露谓词（`virtualClockHolds` / `virtualClockRestored`），断言写谓词不写等式；② 区间类断言必须自带**宽度上界**，否则「区间够宽就恒真」造出新假绿；③ 还原断言除核包装已摘外还要核旋钮归零（`__zpOff` 残留会阻断下一次注入）；④ 一个文件多个注入段就多个落地断言，不得只证第一段。Done right：`virtual-clock.mjs` 夹逼 + `window-filter §1` 12 条无浏览器确定性断言（含 Windows 那一刀的实测形状与「旧等式必红」反证）+ 三刀 Break（接缝失效 3 红 / 退回单读 2 红 / 还原漏旋钮 1+2+1 红）。
    - Seen 1× / 1d (2026-12-09).

27. **夹具超时的报错必须自带页面状态——裸 `timeout waiting for X` 在同 commit 重跑即绿时无解**
    - `linux-fast` run `48331437172` 唯一一次 `persist-orphan` 红：`Error: timeout waiting for settings card mounted on page J`（20.0s＝15s 预算烧尽），消息里零页面状态、无法区分「载荷没装上 / 装上了但 seam 未识别 / 后台标签被节流」，而重跑同一 commit 全绿＝永远拿不到第二次现场。**规则**：① 共享门禁 `waitForFixtureDocument` / `waitForPageTarget` 穷尽预算时各打一行 `console.warn`（最后探针 `href/ready/hit`、探针报错、或实际 page URL 列表），**返回值契约不动**，仪表化不可能转成假绿；② 套件本地 `until()` 一律开 `diag` 可选参数，挂载类等待必须挂（readyState / visibility / 代际 / 载荷身份 / cap 行 / interval 计数）；③ 断言极性照旧：成功路径零输出、绿灯自测必须 `captureWarn` 吞掉构造出的超时行，否则假超时长期漂在绿输出里；④ 一次 runner 红**不构成抬高预算的理由**——先让下一次红可归因（#24 同族：仪表化先于功能猜测）。Done right：`find-chrome.mjs` 两处 warn + `persist-orphan` 7 个挂载等待挂 `pageReport` + `sandbox-test` 4 处挂 `pageDiag`/target 列表；`window-filter §1` 新增 7 条契约断言（含「成功路径静默」与「无 `urlIncludes` 不算 miss」两条反向断言），Break check 摘掉两处 warn → 精准 5 红、还原 `shasum -c` 逐字节复核。**12-10 更正（同条再计一次）**：本条把「无 `urlIncludes`」整体判成非 miss 是过宽——`listTargets` 全程失败时 `waitForPageTarget` 仍只回 `null`，第三种裸 timeout 一直活着（唯一真实调用者正是当时带 WIP 的 `omni-viewer-test`）；warn 条件改为 `urlIncludes || !fallback`（零页面目标＝miss，命中仍静默，返回契约不动），`window-filter §1` 77 → **79** 同时钉两个方向，Break 仅删 `|| !fallback` → **78/1** 且唯一失败正是新那条。**根因是「否定式断言要写成缺席证明」**：写「不打 warn」时必须枚举它本该打的每一种形状，否则规则本身留下静默洞。
    - Seen 2× / 2d (2026-12-09, 2026-12-10).

29. **台账编辑不得插在全量校验中间；跑分只认独占日志与自己数过的行**
    - ophel 吸收批次先起后台 `check.mjs`、再去改 `HANDOFF.md`，套件里「HANDOFF 宿主事实计数须等于 HOST_FACTS 实际条数」的门禁读到半改完的台账（两处 39 只改了一处）→ 独占重跑实测 **43/44（1 红）**，而红灯与产品无关；同一批里第一份「44/44 / 1,204 断言」的记述取自同名 `/tmp` 日志的第二次追加（写方未确认独占），既不可复现也数不出来源。**规则**：① 跑全量前把**被门禁读取的文档**（`HANDOFF.md` / `README*.md` / `SECURITY.md` / `LESSONS.md` / `AGENTS.md`）改完，文档-only 的收尾改动至少补跑 `check.mjs --fast` 并在报告里说明全量与末次文档改动的先后；② 后台全量一律 `rm -f` 目标日志并每轮换名，终值只认套件自己打印的 `--- Summary ---` / `N/N passed` 行，不在管道里数 `^PASS`；③ 台账里每个总数都要写得出数法（哪条命令、哪一行），写不出就删成 `套件 x/y` 这种可直接对证的形状。**Done right**：改用 `/tmp/check-full2.log` 独占重跑并按 Summary 行认账、把 `boot.js` 增量从中间态的 `+464 行 / +20,826 B` 更正为 `git show HEAD:… | wc -lc` + `numstat` 实测的 `+440 行 / +20,385 B（+2.24%）`、断言总数不再引用未数过的 1,204。
    - Seen 1× / 1d (2026-12-11).

30. **本机跑 `--ci-windows` 清单不等于跑在 Windows 上：依赖平台 shell 语义的调用必须在源码形态上钉死**
    - `v0.24.0` tag 前首跑真实 `windows-fast`（run `48715196257`）唯一红是新套件 `anchor-claims` 28/6，六条全落 `BASE_GONE`；本机全量 46/46 与本机 `--ci-windows` 清单**都看不见**——因为清单只是「在 macOS 上执行 Windows 那份 suite 列表」。根因是 `probe-anchors.mjs` 用 `execSync('git rev-parse <ref>^{commit}')`：`cmd.exe` 把 `^` 当转义符吃掉，git 实收 `<ref>{commit>`，于是可达基线在 Windows 上解析不到，而 macOS/Linux 的 `sh` 里 `^` 不是元字符、判据完全正确。**规则**：① 凡向 shell 递参数，先问「这段字符串在三种 shell 里解析成什么」；能用 `execFileSync`/argv 就不用字符串拼接（`^{commit}`、`%VAR%`、`&`、`|`、`>`、反引号都是 cmd/PS 侧的活字符）；② 平台差异造不出本地复现时，**把调用形态本身提为断言**（源码守卫：argv 形式在场 + 任何 shell 拼接调用里不得出现该元字符），使红线在任何平台都红；③ 这类守卫必须配 Break check——退回旧形态确认它真能红，并如实写明「era 组在 macOS 仍全绿」即本地唯一信号就是守卫本身；④ 汇报时把「本机 `--ci-*` 实跑」与「真 runner 实证」分列，前者只证清单内容与结果，不证平台语义（与 #22 的「正则验过 ≠ 跑得通」、#24 的「异构 CI 宿主」同族）。Done right：改走 `execFileSync('git', ['rev-parse', …])` + `anchor-claims-test.mjs` 两条源码守卫（套件 34 → **36**）；Break check 退回 shell 形态 → 恰 **2 红**且只有这两条，`cp` 快照 + `shasum -a 256 -c` 逐字节还原后 36/36；宿主级实证随下一次 `windows-fast`。
    - Seen 1× / 1d (2026-12-11).

31. **形状门禁若只查「文本在场」，会被判据自己的定义与输出串满足**
    - 给活体规则 ⑤ 加离线门禁时，第一版判据写成「`ok(false, …)` 之前是否出现 `skipDeclared` 或 `(declared)`」：结果**摘掉全部调用点仍 30/30 绿**——emit 函数的定义行与它 `console.log` 模板里的 `(declared)` 字样本身就排在前面，等于用被检测对象的字符串把检测器喂绿。改成只认**调用点**（`skipDeclared(`/`checkSkip(`/`skip(`，定义行 `const f = (` 不匹配）且要求它落在**首个数据等待之前**，两刀变异（删调用点 / 把等待提到门前）各自精准打红。横扫同族：同一轮另一处判据若只 grep 关键字，需按同口径复核。
    - 同族的**反向一记（假红）**：#21 的产物锚点棘轮扫的是 tracked 文档，第一次跑就点名 3 处——全在**本轮新写的台账散文里**（裸写、半截路径、全拼写各一处举例如 `文件名:1234`）。根因同上：判据与「讲述判据的文字」共用同一份文本，只是这次表现为误伤而非凑绿。处置是**改台账的举例写法**（写「冒号行号」这类文字表述、贴 Red check 读数时不复制被禁拼写），**而不是给文档开豁免口**——豁免口一开，台账就成了下一代人照着跟的假指针。判据落地批次必须自带这一遍自检：跑绿不代表它扫不到东西，也可能是扫描面还没撞上自己。
    - Seen 2× / 2d (2026-12-11, 2026-12-12).

32. **活体探针抛错会被「无数据」兜底吸掉：终值计数分不清异常与声明式跳过**
    - 补跑技术债 #22 的 draft 腿时授权切进非聊天视图（宿主自己的插件市场入口）：`[data-session-id]` 节点数 0、`v4-timeline` 不在场，而 §6 落点探针第一步就是 `tl.querySelectorAll(...)` → `TypeError` → `evalJson` 只回 `{error}`、`.value` 静默 `undefined` → 外层 `if (!target || !target.scanned) note(...)` 把它当成「索引里没有标题轮」记账。**改前改后该现场终值都是 4 pass / 0 fail / 6 skip**，唯一线索是额外一行 `PAGE-EVAL-ERR`——也就是说「锚点不存在」「探针抛异常」「数据确实为空」三态在计数层完全同形，只要那行日志没被读，缺陷就永久隐形（比 #31 更阴，因为它连红都不造）。**规则**：① 数据依赖段落要先读宿主锚点再取数，缺锚点返回**显式哨兵**（`if (!tl) return { noTimeline: 1 }`），不得让异常与空结果共用同一个 `undefined` 出口；② 报告处按哨兵分岔，前置缺失走 `skipDeclared`、内容不满足才走 `note`，使日志**仅凭行本身**就能区分；③ 造新现场时把改前/改后两份日志都留在台账路径里——只有同场景 A/B 能证明判据改动是 load-bearing 而非装饰（本轮的判据正是改前那条 `PAGE-EVAL-ERR`）。**Done right**：`uitest-v24.mjs` §6 加 `noTimeline` 哨兵 + `noTimeline / indexed / !indexed` 三岔；同一片视图修后重跑零 `PAGE-EVAL-ERR` 且三条 `(declared)`，draft 现场仍 **4/0/6**、真会话配对仍 **12/0/2 且零 declared**（若新门会 blanket skip，这个数就掉到与 draft 同形）；`agent-contract` **30/30**、`--fast` **13/13** 不变。
    - Seen 1× / 1d (2026-12-12).

33. **取证脚本自己会造假绿：记账助手必须回传判定，跨面一致必须按对象取键**
    - 同一批里两处，都只在「取证层」而非产品层：① 无头对比页的 `ok()` 只累加计数器、不返回布尔，于是 `if (!ok(got, …)) continue` 这种「先记账再跳过该对象后续断言」的写法在依赖缺失时把整段吞掉——汇总仍打印 **11 passed / 0 failed**，而那一组本该跑 40 余条。它自己永远不会红，只有变异控制显形：把 pin 的中文句子换错、把 iframe 正文阈值抬到 99999、把期望顺序 reverse，三刀各自点名才说明断言真在跑（变异体 **65 passed / 5 failed**、退出 1）。**规则**：任何「记账 + 门控」双职的助手必须 `return Boolean(cond)`；取证脚本必须自带变异控制并披露红数，脚本绿不等于它跑过。② 面板 tooltip 的旧判据取「首个匹配节点」再要求几路文案全等，实际靠夹具里两条会话恰好同序侥幸成立（独立审核判假绿）；改成**按 sessionId 取键**逐一比并加 must-differ（主腿句 ≠ 蜂群腿句）后，「两条会话共用一句」与「池内圆点漂移于泳道圆点」两记变异分别精准翻红 **503/2**、**504/1**。**规则**：跨渲染面的一致性断言一律按 id 取键，不做「第一个 vs 第一个」——夹具只有一种形状时，侥幸全等与真等价在计数层同形（与 #31 的「文本在场」和 #32 的「计数同形」同族，这一条的特别处是假绿出在取证脚本里，产品测试全绿也救不回来）。
    - Seen 2× / 1d (2026-12-14).

34. **`process.exit()` 抢在管道 stdout flush 之前：取证脚本以 status 0 交出截断文档**
    - 锚点语料 JSON 是 65,618 B，越过 64 KiB 管道 flush 窗口 82 B。`probe-anchors.mjs --json` 写的是 `console.log(JSON.stringify(…))` 紧跟 `process.exit()`：stdout 接管道时异步写还没排空就被退出掐断，消费端只收到前 65,536 B，而**退出码 0、stderr 全空**。`anchor-claims-test` §4 经 `spawnSync` 管道吃这份 stdout，于是崩在 `JSON.parse` 的 `Unterminated string at position 65536`——既不点名探针也不点名体积，与「失败信息即规格」相悖。与 #33 同族（假绿出在取证层、产品测试全绿也救不回来）但机制不同：#33 是记账助手不回传判定，这条是**运行时替你把证据吞了**，且文件重定向对照（65,618 B 完好）会把「数据坏了」这个错误解释顶回来。**规则**：① 大输出的取证脚本不得 `console.log` + `process.exit`，改同步 fd 写（`writeSync(1, …)` 循环）或 `process.exitCode`；② 消费端先钉「status === 0 且输出以收尾符结束」并报出字节数再解析，解析失败要自己点名位置；③ 变异控制必须走**管道路径**，只测文件重定向会整类漏掉。**Done right**：JSONOUT 分支改 `Buffer` + `writeSync(1, …)` 写完再退出（该处 `process.exit` 保留，改 `exitCode` 会穿到散文段）；§4 换成显式断言 + `try/catch` + null 守卫（54 条）。Red check 还原分支 → 重定向仍 65,618 B、管道掉回 65,536 B、测试 51/2 且两条 FAIL 各自点名 65536，还原后 sha256 一致、回 54/0。散文分支同形改动只做严格性对照（输出仅 20,066 B，今天不是 load-bearing，已如实降级而非冒领 Red check）。
    - Seen 1× / 1d (2026-12-16).

37. **指引类文案必须把路径走通一遍才许写「即可」:读数器面向的入口可能藏在第二层导航里**
    - Start Plan 余额卡的未读/待刷新提示初版写「打开一次 ZCode 设置页即可读入/刷新」——依据是「卡片在设置页里」这个真命题,但活体验证发现卡片只挂在「模型设置 › Start Plan」子项后面(HOST_FACTS #44),照文案只打开设置页,读数器读到的仍是 `absent`,提示永远不兑现。三个相近的坑同源:① 子导航选中态(`aria-selected`)与分区导航(`aria-current`)是两套属性;② 已购卡的 `h3` 是套餐产品名,搜「体验套餐」找不到它;③ 离线夹具按逆向组件源码搭得出卡片结构,搭不出「它在哪个入口后面」——挂载面只有活体给得出来。**规则**:凡文案承诺「做 X 就会 Y」,验收必须真做 X(按用户可用的操作序列走到底)并断言 Y;逆向得来的 DOM 结构要配一条活体挂载面侦察,才允许写成指引。**Done right**:文案改为点名整条路径(zh:「打开 ZCode 设置的『模型设置』,选中『Start Plan』即可读入」);测试加 4 条断言(/模型设置/ 且 /Start Plan/,zh+en × 未读+待刷新),旧文案上 Red 4 败、各自点名缺的词,改后 Green 109/0;活体事实入 HOST_FACTS #44。
    - Seen 1× / 1d (2026-12-21).

35. **`gh run rerun` 会销毁 attempt 1 的取证面：CI 红灯必须先抓后重跑**
    - run `49835469040` 的 macOS job attempt 1 是 `cancelled` + `steps: []` + `check_run_id: null` + annotations 404，量到 `started_at 15:39:29 → completed_at 15:54:29` = **恰好 15m00s**，而 ci.yml 的 `macos-guard` 写 `timeout-minutes: 10`——「超时没按配置生效」是该失败唯一的量化证据。`gh run rerun --failed` 之后 `GET /actions/runs/{id}/jobs` 只剩 attempt 2，attempt 1 的时间戳与那四个 404 面**全部不可复得**；本轮抓在重跑之前才保住，顺序颠倒则 HANDOFF #23 的核心论据只剩「它红了」一句。**规则**：① 见 `cancelled`/`failure` 先按 `steps|length`、`check_run_id`、annotations、`--log-failed` 四路取证并落盘，再决定重跑；② 日志行是 job / step / ts / content 四列制表符分隔，抓套件计数要先 strip ANSI、`cut -f2|sort -u` 看跑的是哪条分支、`grep -v "Post Run"` 之后才 `tail -N`——本轮第一遍 `tail -28` 只剩 checkout 噪声，真计数被顶出窗口；③ `gh run view --json` 的字段是 `attempt` / `workflowName`（写成 `run_attempt` / `workflow` 会报 `Unknown JSON field`，属响亮的错），但 run 刚被重置时 `jobs` 返回空是**静默**的，别据此判「没有 job」；④ 取证循环别写 `for id in $IDS`——zsh 不对参数展开做词拆分，四个 id 会当成一个值，循环只跑一次（**同日同会话第二次**：写完这条不到一小时，取证脚本里又出现同款依赖——`set -- $pair` 形式的赋值在 zsh 下同样不拆词，job id 取空、日志取空，差点把「命令没拼对」读成「没有匹配行」；两条规则都还没有测试兜着，只有散文）。
    - Seen 2× / 1d (2026-12-16).

36. **新接入周期性「写入器」后，留在页面上的夹具会在等待窗口里改写被测状态——「注入状态 → 断言渲染」之前先撤夹具，并读回被测原值**
    - 体验套餐读数器挂上设置页的 1s tick 后，`start-plan-quota` 的纯渲染步（`setStartPlan()` 喂入读数）开始随机翻红：第 26 步搭的宿主卡片夹具还留在页面上，tick 在 `sleep(140)` 窗口内把夹具读数重新提交，盖掉注入值。对照实验：不撤夹具 **8 次跑 4 次红，且每次红在不同断言**（3 次 28b 对照、1 次 28c）；撤了 3/3 绿。读数器与渲染规则都没有错，第一反应「规则实现错了」会白查一轮；更阴的是断言 detail 只带了派生状态（`state`/`badge`），没带被测读数本身，在计数层分不清「规则错」与「被测对象被换掉」（与 #27「报错不带现场」同族）。**规则**：① 套件里一旦有 tick / interval 驱动的读数或同步，每段「直接注入 → 断言」之前先撤掉能触发它的夹具，并显式断言读回值等于注入值；② 注入类断言的 detail 必须带被测原值（这里是 `getStartPlan().at`），不能只带派生结果。**Done right**：`start-plan-quota-test` 第 27 步前的 `hostCard(null)` + 读回守卫，六条断言的 detail 各带 `at`。
    - Seen 1× / 1d (2026-12-21).
