# app/tools/AGENTS.md — 测试与探针开发规范

> 继承根目录 [AGENTS.md](../../AGENTS.md)。本目录平铺了三类工具脚本（保持路径不动以兼容历史文档与脚本引用），编写与执行时请严格区分其边界。

## 1. 脚本分类与 CI 契约

1. **统一校验入口**：`check.mjs`
   - 维护全部离线测试套件的显式有序清单 `SUITES`，并自动执行**未注册 `*-test.mjs` 孤儿检测**。
   - **新增任何离线测试 `*-test.mjs` 时，必须同步登记到 `check.mjs` 的 `SUITES` 清单中**，否则 `--fast` 与 CI 会直接报错拦截。
2. **离线测试套件（`*-test.mjs`，以 `check.mjs --list` 为唯一清单）**：零真机 ZCode 依赖，纯 Node 或自起 Headless Chrome / mock CDP。
   - 凡需浏览器者，必须通过 `find-chrome.mjs` 探测 Chrome/Chromium 与安全启动参数，并用其导出的 `rmRf()` 清理临时 profile（避免 SIGKILL 后 `ENOTEMPTY` 竞态）。
   - 凡断言依赖 `Date.now()` 派生时序（配额陈旧、刷新冷却、字幕退避/租约），必须复用 `virtual-clock.mjs` 的浏览器侧可控时钟而非 `sleep` 赌时间：注入后断言 `virtualClockHolds(probe, offsetMs)`、`finally` 还原后断言 `virtualClockRestored(probe)`（`performance.now` / rAF 不受影响，帧成本类断言不得借用）。**严禁 `probe.delta === 设定偏移` 严格相等**——`delta` 是「移位读数之后」再取一次原生时钟算出的下界，两次读跨毫秒边界时必然少 1（`third-party-provider` 在 `windows-fast` run `48315274695` 就因此假红，而载荷侧完全正确）；`virtualClockClean()` 现用两次原生读把真实偏移夹在 `[delta, max]` 内，谓词另要求区间宽度 ≤ `VIRTUAL_CLOCK_SPREAD_MS`，防「区间宽到什么都装得下」的假绿。**一个文件里多个注入段＝多个落地断言**，不得只证第一段（`third-party-provider` §7d 曾盲信 300s 针）。
   - 在 `CI=true` 环境下**禁止静默 SKIP**（缺浏览器直接 fail）。
   - **真机 VM 跑不了浏览器夹具族**：Parallels `prlctl exec` 以 `NT AUTHORITY\SYSTEM`（session 0）执行，Edge 在该上下文无论 `--headless=new`/`old`、加不加 `--no-sandbox`/`--no-zygote`/`--in-process-gpu`/`--enable-logging=stderr` 都是**秒退且零 stderr**、不生成 `DevToolsActivePort`（实测 2026-12-08，Win11 arm64 + `C:\Program Files (x86)\Microsoft\Edge`，`findChrome()` 解析正常）。因此 36 套 `--ci-windows` 中 25 套浏览器夹具在 VM 内必然红——VM 只用于证控制脚本/安装行为/真解析器门禁，浏览器面仍以 GitHub `windows-fast`（有交互会话 + Edge）为证；汇报时把两者分开写，不得把 VM 红计为产品红、也不得声称「VM 无浏览器」。
   - 凡向刚打开的 Headless Chrome 页面注入 `boot.js`，一律走 `find-chrome.mjs` 的**唯一通道**（2026-12-09 技术债 #11 收口：套件里不得再写本地副本，也不得 `sleep` 赌时间）：先 `waitForPageTarget(listTargets, port, { urlIncludes })` 按夹具 URL 命中选目标（省略该选项时行为逐字节照旧，单标签且起始为 `about:blank` 的夹具可不传），再 `ok(Boolean(await waitForFixtureDocument(c, needle, sel)), …)` 断言「URL 已提交 + 夹具标记 DOM 在场 + `readyState !== 'loading'`」，然后才 `ev(BOOT_SRC)`，随后等 `window.__zprism` 挂载。**门禁只 `await` 不 `ok` 视为未收口**——复发时必须在门禁处直报，避免健康基线级联假红掩盖根因（慢性线 `LESSONS#4` 三次命中后升格，`window-filter §4` 2026-12-08）。**`Page.reload` / `Page.navigate` 之后的重注同样要过门禁**（那是新文档；跨文档证明可用「预置哨兵全局消失 + 非 loading」）。**同类横扫按断言极性排序**——否定式断言（「拒绝挂载 / 不应存在」）在同款竞态下会假红、必须最先补门禁，正向断言只会凑绿因而长期潜伏。**单标签本地夹具证不了 URL 偏好**：选择逻辑提为纯函数 `pickPageTarget`，由 `window-filter §1` 用伪造 target 列表与脚本化探针做确定性断言（四刀 Break check 各自单红）。
   - **超时必须自带页面状态，不得只报「timeout」**：`find-chrome.mjs` 的 `waitForFixtureDocument` / `waitForPageTarget` 在耗尽预算时各打一行 `console.warn`（最后一次探针 `href/ready/hit`、或探针报错原文、或实际看到的 page URL 列表），**返回值契约不变**（仍 `null`/fallback），所以仪表化不可能造成假绿；套件本地 `until()` 同理走 `diag` 可选参数（`persist-orphan-test.mjs` 的 `pageReport`、`sandbox-test.mjs` 与 `omni-viewer-test.mjs` 的 `pageDiag`：readyState / visibility / `__zpGen` / 载荷身份 / cap 行 / 已注册 interval 数 / 挂载面命中），**挂载类等待必须挂 `diag`**。**2026-12-10 补第三种裸 timeout**：`waitForPageTarget` 原先只在传了 `urlIncludes` 时打 warn，`listTargets` 全程失败（零页面目标）时仍只回 `null`——warn 条件改为 `urlIncludes || !fallback`，命中路径照旧静默（`window-filter §1` 79 条双向钉住）。**仍开放的同类面**（技术债 #15）：7 个套件的 `until` 是位置参数签名 `until(fn, timeoutMs, stepMs)`、无 `diag` 通道（合计 39 处调用点，详见 HANDOFF #15），接手时换对象形 + 复制 `sandbox-test` 的 `pageDiag` 形状，一次一套、勿混进功能提交。动机是 `linux-fast` run `48331437172` 的 `persist-orphan`「timeout waiting for settings card mounted on page J」——裸消息零状态，同 commit 重跑即绿，只能靠插桩等下一次。**预算不因单次红而抬高**（LESSONS #24：先仪表化再猜）。反向红线：**故意构造超时的自测必须吞掉这行**（`window-filter §1` 的 `captureWarn`），否则绿灯输出里长期漂着假超时，真出现时反而没人看。
   - **资源三钉的取证细则**（原 `LESSONS #28`，2026-12-10 急性线升格移入；规则面见 [AGENTS.md](../../AGENTS.md) 验收纪律「资源三钉」）：断言「已释放」必须取**原生真相**而不是调用痕迹——fd 用 `fstatSync → EBADF`，不得用 open/close 计数差（`FileHandle` 的 `close` 事件早于原生结算，实测计数显示已关而 `fd:19` 仍被持有、`streams:[{destroyed:false}]`）；`AudioContext` 用 `closeCalls === closed && state === 'closed'` 且闭包引用置空（`close()` 异步，只数调用会把 `running` 记成已释放）；缓存槽断言写成「换代/换库后**必须为空**」而非「新值正确」（旧值回吐恰好通过后一种写法）。失败出口与**代际失效出口**（`close*()` 里 clear）逐个钉，否则测试与生产共用的复位路径会替假绿背书。竞态一律**门控制造**（`onOpen` 回调 / `Promise.withResolvers`），**不得靠 `sleep` 计时赌窗口**。现成实现：`omni-gateway-test` 的 `withOpenProbe()` / `fdReleased()` / `bounded()`、`data-plane-test` 的 32 会话 LRU 交错命中 + 换库归零、`omni-viewer-test` 的 `installAudioResourceProbe()`（六故障 ×3 重放）、`uitest-v08` 6b（同一故障语义的活体 Electron 面）。
   - **异构 CI 宿主的夹具基座两钉**（原 `LESSONS #14` 尚未升格的两半，2026-12-10 移入）：① 凡参与 `realpathSync` 字符串比对的夹具树，必须种在「**输入拼写 == realpath 展开**」的基座上——Windows 取 `process.env.USERPROFILE` 而非 `%TEMP%`（`%TEMP%` 常是 8.3 短名且含 `~`，会越过路径正则，`realpathSync.native` 对短名基座本身也不展开）；② 凡断言依赖动效/过渡的浏览器夹具，连上页面先显式钉死媒体查询 `Emulation.setEmulatedMedia({ features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })`，不得继承 runner 镜像默认（GH Windows 镜像「显示动画」关闭＝`reduce`，Edge 同族），收尾按 §2.7 用 `{ media: 'screen', features: [] }` 还原。现成实现：`omni-gateway-test` / `hud-i18n-quota-test` 的 win32 基座选择、`motion-axis-test` 的钉死。
3. **活体 UI 回归（`uitest-v*.mjs`，逐个文件独立入口，不登记进 `check.mjs` 的离线 `SUITES`）**：依赖本机已登录的真实 ZCode 实例，永不进 CI。
4. **只读/维护探针（`probe*.mjs`，17 套）**：用于探查宿主 DOM/CSS/窗口/工作态或做幂等清理，除显式说明的清理/交互探针外默认不改动宿主状态。

5. **反假绿验收纪律（Red check / Break check / `Not run`）**：
   - **所有 `fix` 类 bug 修复**：新增或强化的离线断言必须完成 **Red check**（在未修代码或临时回退修补上验证以预期行为断言精准失败——语法错、环境错或被 skip 都不算），并顺手做 **同类横扫** 检查同族入口是否共病。
   - **三类高危 `feat` 守卫**：涉及**安全/路径过滤**、**进程/热升级代际隔离**、**缓存/状态失效**的新增测试，必须对核心守卫断言做一次 **Break check**（临时破坏守卫分支确认测试真红）。
   - **显式列出 `Not run`**：交付汇报、PR 与改 `app/` 的 commit 正文必须诚实写明未运行的检查面（例如 `omni-viewer-test`、活体 `uitest-v*`、浅色模式眼验），全覆盖则显式写 `Not run: none`。
   - **变异自证四查**（`LESSONS#8` 慢性线 3d 升格，2026-12-08 再现；④ 于 2026-12-09 因抹掉未提交插桩而补）：① **改前先证变异落地**——`perl -pi` / `sed -i` 静默不改与改错同样是假绿，跑之前必须 `grep` 到哨兵（实测：正则没匹配上，Red check 全程跑的是原代码，差点被当成「断言不敏感」的结论）；② **谓词方向自证**——打红前先确认谓词真的能拒（`if (!v || bad(v))` 里往 `bad` 方向加条件只会放行，要改成「必须等于不可能值」才有效）；③ **收尾固定三件套**——还原源码 → `node app/payload/build.mjs` → `build.mjs --check`，并 `sha256`/`grep` 复核，不得只看 `git status`；④ **还原只许 `cp` 快照 + `shasum -c`，严禁 `git checkout -- <file>`**——工作区里那轮**未提交**的插桩/新增断言会被一起抹掉（实测 2026-12-09：`persist-orphan` 的 `until(diag)` 块被抹后只能凭记忆重建，好在逐字节复核 `c981fba4…` 才确认复原），同理 `git stash` / `--hard` 也禁。

## 2. 活体测试血泪铁律（来自真实事故复盘）

详见 [docs/HOST_FACTS.md](../../docs/HOST_FACTS.md)，写或跑任何 `uitest-*` / `probe-*` 必须严守：

0. **先钉住运行代际再断言**：活体页面可能仍在上一代 payload 上（`Page.addScriptToEvaluateOnNewDocument` 只影响新文档，daemon 进程早于最新提交时 `/health` 的 `build` 甚至为 `null`）。开场先读 `__zprism.hash` / `__zprism.modules()` 与 `node app/payload/build.mjs --check` 对照，不等就先 `./app/prismctl resume`，再从 daemon 日志取 `injected payload …（upgrade from …）` 与 `pushData … targets=1` 证明落地，之后的一切「新功能没生效」结论才成立。**注入 bundle 前必须打哈希戳**：用 `boot-stamp.mjs` 的 `readStampedBoot()` / `readStampedSandbox()`（与 `daemon.mjs` 同一 `sha256` 前 16 位算法），直接 eval 原始 `boot.js` / `sandbox.js` 会让 `__zprism.hash`（或 `__zprismSandbox.hash`）`=== null`，运行中的 daemon 于是每 tick 判定代际不符而反复重注（实测 2026-12-08：约每 3 秒一次），当场抹掉套件夹具并让 `uitest-v21/v22` 的钉代际门禁假红；`payload-build-test` 已机械拦截这种未戳注入。
1. **绝不派发合成 `Escape` 键**：合成 ESC 会触发宿主渲染层的「中断工具调用」快捷键，杀掉驱动测试的会话命令。关闭面板/弹层一律改用 `body` 外点合成 `pointerdown` / 纯鼠标事件。
2. **保护生产页面状态（测试租约 + LS 还原）**：
   - 跑涉及网关/主题/元数据的活体套件时，要么暂停生产 daemon（`./app/prismctl pause`），要么按 `uitest-v05/v06/v08` 范式在页面申领带 TTL 的 `window.__zprismTestLease`。
   - 开场捕获真实 `localStorage` 与主题/档位态，`finally` 无损还原；**严禁硬编码还原为 `prism/prism` 或某个档位**。
3. **崩套幂等自愈**：植入 DOM 夹具必须「**判空在前、暂存在后**」，开头加幂等预清扫段，且对未植入路径做空引用防护，避免异常跳过 `finally` 把合成夹具留在用户真实会话里。
4. **长会话是默认前提**：宿主 timeline 会虚拟化、navigator dot 会懒渲染；断言前做必要滚顶预处理，或按环境真实供给自适应，不要假设新开短会话。
5. **夹具与宿主细节**：
   - 测试夹具**不要**挂 `data-zprism-owned`（Omni 扫描器会自动跳过自家治理元素）。
   - `diffs-container` 可能是注册型自定义元素，`attachShadow` 必须 `try/catch` 回退复用现有 `shadowRoot`。
   - 折叠测高夹具必须用真实多行内容撑高（`scrollHeight` 穿透不了纯 CSS `height:` 盒高）。
   - `evalJson` 不会自动 await async IIFE，且不能只看 eval 无异常——必须断言真实 DOM 状态；对象返回值用 `JSON.stringify` 序列化回传更稳。
6. **端口与目录**：部分旧 `uitest`（`v02–v08`）可能读取 `ZPRISM_TEST_PORT`，运行前先看脚本头部注释；写截图前自行 `mkdirSync(..., { recursive: true })`；测试绝不写死 9222 端口，一律 `port=0` 随机。
7. **制造态三件套与取证补充**（[AGENTS.md](../../AGENTS.md) 验收纪律升格条款，细则见 [docs/HOST_FACTS.md](../../docs/HOST_FACTS.md) 事实 34）：凡先制造状态（浅色 / 窄窗 / 故障 / 折叠 / 动效关闭）再断言，必须 ①**来源真**——值取宿主自身声明的合并表或仓内既有实现（活体浅色的现成通道是 `probe.mjs --emulate-light`，别自己翻类）；②**落地真**——制造前后各读一次 `getComputedStyle` 必须不同、视口内截图位图必须互异，`captureBeyondViewport: true` 叠 `setDeviceMetricsOverride` 会吐出逐字节相同的旧位图（一律改 `scrollIntoView` + 视口内 clip + `captureBeyondViewport: false`）；同时用**忠实性 no-op 门禁**（把抽出的当前态 token map 原样贴回，计算样式必须零变化，避免遍历 `CSSStyleRule.cssRules` 下钻漏声明形成空 map 假绿）；③**未落地即声明**——状态没落成就输出 `not evaluated — state never manufactured`，严禁沿用上一态基线凑绿；**拿不到被测对象的像素就不许用别人的像素顶账**：`zcode-sandbox://plugin-*` guest 的位图在 CDP 下不可达（OOPIF target 拒绝 `captureScreenshot`，host clip 只是**一面纯色且会滞后**，实测 199,088 采样点仅 1 色），此时沙盒链的落地真只能是 guest 自己的 `getComputedStyle` 位移（三态必须把同一 token 推到三个不同值），clip 图只作信息性留存（HOST_FACTS 事实 37）。④**无头预览/自报几何补充**：页内自报几何数须取「整棵树落位后」最后一轮测量并与外部重测逐卡对齐（`reported == measured`）；headless 等帧用 `rAF` 与 `setTimeout` 竞速（防静默页 rAF 饿死导致半渲染），切态等完成标志位不赌固定 sleep；`evalJson` 先验返回值类型再比较（防对已返回字符串的 API 二次 `JSON.stringify`）。两个已知假阴性：`data-zprism-theme` 深浅两态恒为 `"prism"`（只查属性必然误判「模拟无效」），只翻宿主类不重渲染造的是「宿主浅 + 载荷深变量」杂交态。模拟媒体查询路线天然满足第 2 条 LS 还原铁律：全程零 `setTheme`、零 localStorage 写入，收尾用 `setEmulatedMedia({media:'screen',features:[]})`。⑤**活体前置条件缺失＝声明式跳过，不是红灯**：套件依赖宿主实时状态（模型面板里有没有原生 GLM 行、聚焦会话有没有用户轮次、有没有开着的 `zcode-sandbox://plugin-*` iframe）时，先用宿主自己的 DOM 探一次**结构性**判据（例：`uitest-v044` 开面板找 `input[data-testid="composer-thought-slider"]`），缺就打印 `SKIP … (declared): <判据>` 并跳过；严禁伪造状态（发消息 / 换模型属于人类主权区）。判据必须是「锚点不存在」而不是「我的调用失败了」，否则真回归会被一起跳过。⑥**要 clone 活体数据就得赶在申领 `__zprismTestLease` 之前**：lease 正是 daemon 停推的开关（`app/daemon.mjs` `TEST_LEASE_EXPR`），先申领再等 `__zprism.data` 在结构上永远等不到——实测 2026-12-08 `uitest-v22` 接在 `uitest-v21`（UNMOUNT + 重注）之后 75s 全程 `data-null`，把轮询挪到 lease 前 6s 就取到 19,979B 的真实数据对象。⑦**布尔轮询器不返回被测值**：`waitFor()` 只回 `true/false`，需要夹具内容时把结果写进闭包变量，别拿返回值当对象解构（`!!true.api` 恒假 → 假红）。⑧**写入侧也要归属**：`__zprismTestLease` 只挡 daemon 主题轮的**读**，挡不住 `syncSandboxesNow → attachToSandboxes(…, lastThemeSnapshot)` 用缓存快照的**写**（实测 300ms 内被推回旧 sig，HOST_FACTS 事实 38）——所以每次采集前重新 `apply` 目标快照、采集时同页读回被测状态再记账，读不回就 `not evaluated`；同时存在 retained target 时要按 `/instance/<sbId>/` 选**正在绘制**的那一个（关 TAB 不销毁沙盒，宿主留 `0×0` webview 且 target 仍列出）。⑨**网关工作台帧是自己独立的 CDP target**（2026-12-10 实测，`uitest-v08` 6b 依赖此通道）：`listTargets` 里 `type === 'iframe'` 且 `url` 以**被测网关** `baseUrl` 开头的那一条可直接 `new CdpClient(webSocketDebuggerUrl)`，随后 `Page.enable` / `Page.addScriptToEvaluateOnNewDocument` / `Page.navigate` 全通，因此页面级资源（`AudioContext` 等）能在文档构建前被 wrapper 住。两个陷阱：**必须按网关 `baseUrl` 前缀过滤**——生产 daemon 的检视台帧会同时在场，混帧等于把生产的绿灯记到夹具头上；`app/cdp.mjs` 的 `sandboxIframeTargets` 只匹配 `zcode-sandbox://plugin-*`，用它找网关帧会零命中。真机 Electron **不挡** `audio.play()`（离线自启 Chrome 才需要 `--autoplay-policy=no-user-gesture-required`），所以活体轮次无需任何解锁参数；若哪天宿主策略变了，按 ⑤ 走 `checkSkip` 声明，不得改判成产品红。⑩**判「ZCode 在不在跑」必须复用 `app/platform.mjs` 的既有实现，不许手写匹配式**（2026-12-10 真机 relaunch 取证时踩到；客观事实已在 [docs/HOST_FACTS.md](../../docs/HOST_FACTS.md) **事实 3** 在册，本条只补工具侧动作）：Electron 把主进程 title 改写成 `ZCode`，`ps args` 看不到参数，所以 `pgrep -f 'ZCode.app/Contents/MacOS/ZCode$'` **恒空**——我据此一度误判「app 已退出」「`open` 没拉起来」，差点把 relaunch 结论记歪。正解是复用既有实现而不是手写匹配式：**主进程判别**跨平台走 `app/platform.mjs` 的 `isMainAppProcess({ comm, cmdline, platform })`（macOS 只比 `comm === 'ZCode'`，Linux/Windows 另挡 `--type=` 子进程），采样命令按事实 3 用 `ps -eo pid=,ppid=,comm=`；**实例归属**分平台——macOS 是 `app/daemon.mjs::lsofHoldsDir()`（`lsof -F n`，未导出，脚本照它的形状写），Linux 是 `platform.mjs::procFdHoldsDir(pid, sessionDir)`（读 `/proc/<pid>/fd`，**macOS 上恒假**），Windows 是 `windowsProcessIsMain` + `parseUserDataDir`。现成断言参照 `relaunch-guard-test.mjs`（`lsof`/`ps`/`osascript` 三重门）与 `linux-runtime-test.mjs`。`pgrep -x ZCode` 实测能拿到 pid，但它**只回答「有没有任一实例在跑」**——同 bundle 的兄弟 profile（`ZCode-dev` / `ZCodePrismTest`）一样命中，**严禁用它判实例归属**（11-25 事故正是把真实 app 当成测试实例 TERM 掉）。顺带更正：提交 `2c9a327` 正文里「判别须用 `pgrep -x ZCode`」是当场误判后写下的次优处方，以本条为准。⑪**活体「保持性」断言要挡人类输入，测试 seam 要与渲染同规则**（2026-12-11 `uitest-v24` 两条实测，细则见 [docs/HOST_FACTS.md](../../docs/HOST_FACTS.md) 事实 41/42）：滚动位置/落点这类断言复测窗口内先挂 `wheel`/`pointerdown`/`keydown` 计数门（capture 注册、取值后摘除），计数 >0 就记声明式 SKIP——用户和你共用同一个 pane，把人类的滚动判成产品回归是最贵的一种假红；反过来，读 DOM 存在性的 seam 必须转调载荷自己的判定函数（`txHeadings` 曾直接读 map，把纯文字轮的 `h: []` 和未 `ready` 的索引都报成「有目录」，于是渲染全对而门禁红）。同族陷阱：`evalJson` 对页面异常只回 `{error}`，`.value` 静默 `undefined`——活体套件的 `ev()` 必须把异常打到输出里（`PAGE-EVAL-ERR`），否则「探针没数据」和「功能没实现」长得一模一样。⑫**scratch 活体探针的复原不是成功路径专属，且复原要回读「取样动作自己写进去的状态」**（2026-12-11 两次实录）：本轮一个 `/private/tmp` 探针调了 ZCode Chromium **不存在**的 `performance.getResourceTimingBufferSize()`，页面抛错 → `evalJson` 只回 `{error}` → 脚本在到达末尾复原段之前就已中断，把 OUTLINE 面板和 `__zprismTestLease` 留在了用户的活实例上（要另写一支复原脚本并复验才收尾）；同轮末次为取浅色 `<mark>` 样本**又打了一次搜索框**，末尾快照如实打印 `filter:"a"` 才暴露漏清。与「资源三钉」同构的三条：①**失败出口同样复原**（`try/finally` 或独立复原段，别把复原排在最后一行）；②**逐项回读**（除 `open:false / tx:idle / lease:false` 外，必须回读取样写下的输入框值、临时 `<style>`、模拟媒体、折叠态）；③**清空属于取样函数自身**（多轮取样时把 reset 放进该函数的 `finally`，不放脚本末尾）。

## 3. 全目录脚本速查索引

### 编排器与公共设施
- `check.mjs` — 统一离线校验编排器（`--fast` / `--ci` / `--ci-linux` / `--ci-macos` / 默认全量 / `--list` / `--suite`）
- `retro-digest.mjs` — 只读复盘信号采集器（自动标出同 scope `fix` 返工簇、改 `app/` 但缺少验证/`Not run` 说明的提交，以及 `LESSONS.md` 中的待升格条目——按双轴 `Seen N× / Dd` 分**慢性**（`D ≥ 3`，强制升格）与**急性**（`N ≥ 3` 且 `D < 3`，仅提醒）两条线，并标出缺该行或 D 与日期列表不符的条目）
- `find-chrome.mjs` — 跨平台 Headless Chrome/Chromium 探测 + Linux 容器启动参数 + 共享 `rmRf` + 夹具 `makeMockZCodeApp` / `writeNodeFixture` + **页面挂载唯一通道** `pickPageTarget` / `waitForPageTarget({ urlIncludes })` / `waitForFixtureDocument`
- `virtual-clock.mjs` — 浏览器侧可控时钟注入源码（`virtualClock` / `virtualClockAdvance` / `virtualClockRestore` / `virtualClockClean` + Node 侧谓词 `virtualClockHolds` / `virtualClockRestored` / `VIRTUAL_CLOCK_SPREAD_MS`）：凡断言依赖 `Date.now()` 派生状态（配额陈旧、刷新退避、字幕恢复等待）一律用它推进，不用 `sleep` 猜时间；注入用 `virtualClockHolds()` 证落地，`finally` 必还原并用 `virtualClockRestored()` 证「包装已摘**且**旋钮归零」，不得写 `delta === 偏移`
- `ratchet-baseline.json` — `static-ratchet-test.mjs` 硬编码色值基线

### 离线测试套件（均登记于 `check.mjs`，执行 `node app/tools/check.mjs --list` 查看全量最新清单）
- **极速静态与构建门禁（`--fast` + Linux CI）**：
  - `payload-build-test.mjs` — `src/` 清单完整性、`boot.js` 逐字节新鲜度、注入契约、1200 行棘轮
  - `static-ratchet-test.mjs` — UNMOUNT 对称、`document-start` 纯声明、脚本边界、色值棘轮、文档版本一致性
  - `config-bridge-test.mjs` — 原生设置中心 ↔ `config.json` 桥接白名单与 outbox 校验（纯 Node）
  - `linux-runtime-test.mjs` — Linux 平台胶水（路径解析、`lsof`/`/proc` 边界安全归属、主进程匹配、启动/通知规格、会话环境恢复、脚本语法与静态守卫，82 断言；Linux 实机 85）
  - `windows-runtime-test.mjs` — Windows 平台胶水（路径解析、`Win32_Process` 边界安全归属、`--user-data-dir=` 提取、托盘关窗与 `WM_ENDSESSION` 退出规格、脚本语法与静态守卫）
- **纯 Node 离线单测（Linux CI）**：
  - `data-plane-test.mjs` — `data.mjs` SQLite/WAL/速率/重置卡/峰谷/缓存异常/`/compact`/会话跟随/区域家族
  - `omni-gateway-test.mjs` — `omni.mjs` 鉴权/Host/Range/路径 vetting/sandbox jail/`/session`/`/quota-refresh`/`/open-with`
  - `omni-linkify-test.mjs` — Omni 路径识别器扩展名白名单门禁
  - `thought-gateway-test.mjs` — `translate.mjs` 掩码/分块/双通道 MT/GLM/并发限流
- **Headless Chrome 离线套件（Linux CI）**：
  - `sandbox-test.mjs` — OOPIF 跨源沙盒主题注入、reload 持久与卸载
  - `window-filter-test.mjs` — 辅助弹窗（`update-status`）过滤与清扫
  - `persist-orphan-test.mjs` — persist-script 孤儿中和与多代热升级资源回收
  - `session-follow-test.mjs` — 试管与大纲跨会话跟随、`draft` 休眠与防串台
  - `hud-i18n-quota-test.mjs` — HUD 双语、配额计数模式、隐藏珠子、重置卡倒计时浮层
  - `hud-layer-test.mjs` — 常驻浮件置顶/普通层级切换与遮罩穿透
  - `custom-css-test.mjs` — 用户 `custom.css` TOCTOU 安全读取与热重载
  - `phase-c-ui-test.mjs` — 重启草稿守护、光学工作流光、后台未读标题 `(N)`
  - `cursor-rim-test.mjs` — 输入框光标跟随棱镜边框辉光
  - `view-gate-test.mjs` — 宿主设置/自动化全页路由浮层隐身门控
  - `settings-center-test.mjs` — 原生设置中心页签/预设/置灰/导入导出/重置，含模块能力检查子卡（折叠零构建 / 版本三源证据 / 单次探测 / 摘要脱敏）
  - `session-catalog-test.mjs` — 会话目录泳道、swarm 3/5 归组与 TPS 面板
  - `perf-diag-test.mjs` — 渲染性能体检子卡（待机零成本 / 武装 10s 采样 / 归因 / 零残留）
  - `ctx-audit-test.mjs` — P1 上下文审计拆解与工具浪费/注入堆叠卡
  - `ctx-ledger-test.mjs` — P2 Omni `/context` 检视台、账本引擎与差异浏览器
  - `compact-stack-test.mjs` — 压缩浮层绘制次序（面板/确认卡叠层抬升）
  - `fonts-test.mjs` — 正文与代码字体覆写两轴（sanitize / `html:root` / KaTeX 边界）
  - `thought-diagnostics-test.mjs` — 思考字幕通道诊断子卡（四态探测 / stats / token 零泄漏）
  - `thought-trigger-test.mjs` — 思考字幕触发时机双档（stream / expand、64KB 尾窗、热切）
  - `motion-axis-test.mjs` — P2 动效档位与光效强度轴（beam / rim / vial 泊车）
  - `aura-test.mjs` — 输入框常驻底光（C 案同源分层预算与生命周期）
  - `subagent-telemetry-test.mjs` — 子代理遥测明细卡、配额耗尽预测与 HUD 今日统计
  - `third-party-provider-test.mjs` — 第三方 API Key B+ 融合视图与后台配额浮卡
  - `start-plan-quota-test.mjs` — 体验套餐：档位轴（标签、空监控轮次不告警、草稿目录按档位、倍率徽标只留 Coding Plan 行）+ 余额面（HUD C 档摘要行/分桶抽屉、试管卡 B 档分组行、计数跟随全局开关、未读取/不可读/过期不渲染成 0）+ 设置页读数器（按宿主卡片组件搭夹具：结构与子元素位置取数、「剩余 / 总量」与进度条互校、Intl 月名词典解析多语言日期、周期未知走中性分组且不报将到期、仅限设置页内、tick 自主读入且不覆盖已有读数）+ 持久化（`__zprism-start-plan`：提交即写、不可读/清除即删键、换内容哈希重载后恢复并打印读取时间、损坏存储连键丢弃、篡改存储重新归一化、存储抛错不影响渲染、不进配置导出）
  - `outline-virtual-test.mjs` — 工作台大纲突破 timeline 虚拟化测试
- **macOS 专属 CI 套件（`macos-guard` Job）**：
  - `launcher-test.mjs` — macOS 直启包装器与 `uninstall.sh` 保留策略
  - `relaunch-guard-test.mjs` — relaunch 防误杀三重门隔离回归（`lsof`/`ps`/`osascript`）
- **本地 macOS 离线套件（因专有视频编解码依赖不跑 Linux CI）**：
  - `omni-viewer-test.mjs` — 检视台媒体（webm 逐帧/A-B/抓帧、wav 波形、字体样张、HTML 沙盒）

### 活体 UI 回归（14 套，需真实登录态 ZCode）
- `uitest-v02.mjs`（基座/HUD/主题）、`uitest-v03.mjs`（双作用域/试管/usageUrl）、`uitest-v04.mjs`（工作台大纲/跳转/折叠）、`uitest-v043.mjs`（折叠记忆/阈值/aria 融合）、`uitest-v044.mjs`（EFFORT 档位条）、`uitest-v05.mjs`（Omni 高亮/菜单/面板）、`uitest-v06.mjs`（思考字幕）、`uitest-v07.mjs`（WebGL2 光学试管）、`uitest-v08.mjs`（wsRoot/媒体/沙盒深化）、`uitest-v09.mjs`（活体 MCP iframe）、`uitest-v10.mjs`（速率/重置卡/峰谷徽标）、`uitest-v15.mjs`（Phase C 光学流光/未读/草稿）、`uitest-v21.mjs`（压缩提交 C 案：确认卡/外点关闭/busy 脉冲/面板第四段）、`uitest-v22.mjs`（HUD 定宽面板与 `hudWidth` 桥键：`minmax(0,1fr)`+`min-width:0` 溢出底座、两行泳道右对齐、原子模型 chips、深浅双态制造、域值 240/360/clamp/回落与 outbox 末值胜出）、`uitest-v24.mjs`（OUTLINE 标题目录活体版：`rows[].turnId ↔ message.id` 对齐与 caret/word-badge 同规则、会话内折叠往返（含当前轮自动展开态的首击折叠）且 0 个 localStorage 键、标题搜索揭示整轮目录、`txJump` 经真机虚拟器挂载后落在宿主自己的 `h1..h4` 上并在输入门内保持、网关 `/transcript` 的 405/401/400/空索引契约码）

### 诊断与维护探针（16 套）
- 通用/验收/清理：`probe.mjs`（CSS 变量与 `--emulate-light`）、`probe-perf.mjs`（按需 rAF/LoAF/CDP 布局指标与 4.1.2 宿主契约探针）、`probe-v093-accept.mjs`（活页 10 项全模块验收）、`probe-wb43-cleanup.mjs`（幂等清扫崩溃残留夹具）
- 专项 DOM 探针：`probe-cache-tab.mjs`、`probe-workbench.mjs`、`probe-workspace.mjs`、`probe-working-state.mjs`、`probe-hud-pebble.mjs`、`probe-layer-z.mjs`、`probe-thought.mjs`、`probe-thought-slider.mjs`、`probe-thought-levels.mjs`、`probe-thought-setter.mjs`、`probe-model-menu.mjs`、`probe-model-menu2.mjs`
- 文档一致性：`probe-anchors.mjs` — 审计全仓 `*.md` 里的 `file:line` / `file#LN` 锚点，**两条互不干扰的判定**：① 批次位移（默认，从 `git diff -U0 HEAD` 推导每个源文件的位移，按「HEAD 源文行 == 工作树新行」分成 **SHIFT（可机械重指向）** 与 **STALE（HEAD 时就已错）**，`--fix` 只重写 SHIFT、区间**两端同位移**、**跳过任何声明基线的文档**、按实际改动计数；`--strict` 遇 STALE 退 1）；② 批次无关的论断判定（`--claims`，**严格只读**，`--json` 为其机器可读口径）：在锚点**所在子句**内取标识符论据（中文 `，。、；—` 是硬边界，跨子句不得借词；出现 >8 次的词不作证据），分 **VERIFIED / NEAR(±4) / BLOCK**（被引块花括号内）与 **DRIFT / OUT_OF_RANGE / MISMATCH**（三条 gated）及判断类 **DRIFT_WEAK / NOCLAIM / OFFSITE / BASE_GONE**，`--strict` 只在 gated>0 时退 1。**声明基线的稿按「基线树 + 工作树取最优」打分**（首 24 行的 `基线|基准` + sha/版本 tag 即代际钉，日期型审计的行号是当时真值、**不回改**），只在基线树才绿、今天就 gated 的单列 **ERA_ONLY** 计数——宽纵必须显形。判定语义由 `anchor-claims-test.mjs` 在临时 git 仓里经 `ZPRISM_ANCHOR_ROOT` 缝逐桶钉住，并把**本仓 gated === 0** 锁成棘轮。
