# HANDOFF — zcode-prism

> 2026-11-25 · 接手目标:把「给 ZCode 桌面版做一个 obsidian-prism 同类插件」从可行性已证推进到可用交付。
> **v0.16.0 已交付且生产已零重启热升级**(2026-12-03,0.15.0→0.16.0 第四十度零重启,daemon `resume` kickstart、ZCode PID 不变):**Q6 拆仓阈值触发——`boot.js`(6,104 行)模块化拆仓**。`app/payload/boot.js` 按既有段横幅**纯机械**切为 [app/payload/src/](app/payload/src/) **21 模块**(00-header…20-boot,接缝全部落在既有横幅/空行边界,零新增注释、零改码),新增 [app/payload/build.mjs](app/payload/build.mjs) 构建器(显式有序 MODULES 清单 + 孤儿/缺失校验 + 原子写 + `--check` 新鲜度;零依赖零转换,bundle 就是 `cat src/00…src/20`,daemon 单文件 CDP 注入契约不变)与 `app/tools/payload-build-test.mjs`(15 断言:清单完整性/bundle 逐字节新鲜度/注入契约不变式/单模块 ≤1200 行棘轮/CLI 双向),CI `linux-fast` 第 13 套;daemon 与 25 个 tools 消费者零改动。拆分初版 bundle 与原文件 `cmp` **逐字节相等**,后走 src→build 管线 bump `PRISM_VERSION 0.16.0`(diff 恰一行)。16 套离线套件全绿(新增 payload-build **15/15**;custom-css-test 25→**26**:补 BOOT eval 落 document-start 时 mount 被 defer 的挂载等待断言——今日 Chrome 时序抖动暴露的**测试侧竞态**,A/B 归因与拆分无关);活体 `uitest-v15` **6/8**,两个 FAIL 探针归因为套件静默会话假设被本轮对话打破(宿主真实 `v4-stop` 挂载 + `isWorking()===true`,beam 收杆与未读 (N) 依赖工作态下降沿),非回归;探针实锤活体 `v0.16.0 #135a1a9cabb4392f` HUD/试管/Omni 全挂载。README「改 boot.js 无需任何操作」口径同步修正(daemon 是进程启动时一次性读取 payload,热升级入口 = 改 src → build → `./prismctl resume`)。
> **v0.14.0–v0.15.0 + `cef1204` 已交付且生产已零重启热升级**(2026-12-02,`agy-powertools` 净室吸收计划三期闭环,详见 [docs/absorption-plan-agy-powertools.md](docs/absorption-plan-agy-powertools.md);ZCode `<zcode_pid>` 不变):**Phase A `v0.14.0`**(`38610c0`):`translate.mjs` 4 遍技术 Markdown 掩码 + Google GTX POST 主路 / Microsoft Edge 免 Key 回退 + 纯正文 `\p{Script=Han}` 跳过 + `splitSafeChunks()` / GLM `contextPrev`;`daemon.mjs` 16 位 SHA-256 `BOOT_HASH`/`SANDBOX_HASH` 指纹热更 + `atomicWriteFile()`;`boot.js` WebGL2 显式释放(`deleteBuffer`/`deleteProgram`/`WEBGL_lose_context`)与隐藏态定时器降耗。**Phase B `v0.14.1`**(`372c14f`):`omni.mjs`(`OMNI_GATEWAY_VERSION = '0.10.0'`)只读白名单 `GET /open-with/apps` + Header 鉴权 `POST /open-with`(精确 `:L:C` 跳行,`shell: false`)同步入 `SECURITY.md`;`data.mjs` `isBufferedTailFlush` 防失真 + IQR `peakTps` + `recent`(14 轮) + `cacheAnomaly`;试管 Popover 微型 SVG 贝塞尔吞吐折线图与掉缓存告警胶囊。**Phase C `v0.15.0`**(`8a1478f`):`prismctl launcher install|remove|status` macOS 直启包装器 + 重启前未发送草稿镜像恢复;新增 `app/custom-css.mjs` TOCTOU 安全热重载(`config.json` `customCss`,默认 `off`,`uninstall.sh` 默认保留用户 `custom.css` 仅 `--purge` 全清)与 [docs/CUSTOM_CSS_GUIDE.md](docs/CUSTOM_CSS_GUIDE.md);`ComposerWorkingBeam` 光学工作流光(WebGL2 SDF,Opt-In,默认 `OFF`)与后台轮次完成标题未读 `(N)`(`unreadBadge`,默认 `on`)。**后续增量 `cef1204`**:HUD 重置卡胶囊悬停展示精确到期时间戳与实时倒计时。离线套件扩至 15 套(含 `static-ratchet-test` **47/47**,色值基线 `28/0/133` 零增长,`launcher-test` 15、`custom-css-test` 25、`phase-c-ui-test` 22 及活体 `uitest-v15` 8/8);当前 `app/payload/boot.js` 已达 **6,104 行**,触发 Q6 锁定的 6,000 行模块化拆仓硬阈值。
> **v0.13.1 已交付且生产已零重启热升级**(2026-12-02,0.12.6→0.13.1 第三十九度零重启;ZCode `<zcode_pid>` 不变):**资源占用审计五项优化全落地**([docs/resource-usage-audit.md](docs/resource-usage-audit.md) §5/§9)——daemon 稳态免 `lsof` 重扫(45s 实测 0 次,原 ~3.6% 核)+ 合并配额拉取至单一 5 分钟通道(出站 ~174→~36 次/小时,清 `lastQuotaAt`)+ 单刷新复用增量窗口水位(近 2000 行 `MAX(completed_at)` + 60s 全表校准,两步子代理查询 17ms→0.077ms/0.855ms,稳定 provider OLS 10 分钟缓存,daemon 繁忙态 CPU 0.27% 个核);渲染层引入 `window.__zpCleanup` 代际资源统一回收(与 `UNMOUNT_SNIPPET` 对称并进棘轮)、`placeVial`/`wbPlaceTrigger` 改 `ResizeObserver` 去 700/900ms 轮询(活页新代 20.5s 0.28% wall,纯净 6 代热升级后活 scriptId=1 / 0.30% wall)、`__zprism-omni-open` 有界单键去 token + 清扫旧键、`thBuildSub` 防重;离线 12 套 `CI=true` **471/471** + 活体 6 套 **111/111** 全绿,稳态总 CPU 由 ~6–7% 降至 **~0.55% 个核**。
> **v0.13.0 已交付且数据面已刷新上线**(2026-12-02,daemon 侧 kickstart,payload 版本保持 0.12.6 无重注入):**账号家族(region)贯穿**——`data.mjs` 新增 `REGION_FAMILIES` 导出(bigmodel `open.bigmodel.cn` 活体验证 / zai `https://z.ai` 按 host 模式,**待首个 entitled zai 账号实证**,错了由既有 401/403 冻结 fail-closed);`credentials()` 家族化(provider id 从家族表取,返回带 `region`,**缓存键掺 region**——region 翻转而 v2 config mtime 未动时立即换家族不供旧 key,专门回归用例钉死);`MONITOR_URL` 改 `familyFor(region).monitorOrigin + MONITOR_PATH`;`ZPRISM_REGION=zai|bigmodel` 3 行强制覆盖钩子;对 bigmodel-only 用户零行为变化。data-plane §12 八断言(79/79);测试教训:夹具 mtime 同毫秒 + 同 size 撞车使 `path+mtime+size` 热载键误判「文件没变」,改单调序列号定值 bump。
> **v0.11.1–v0.12.6 已交付且生产已热升级**(2026-12-02,五度 kickstart 零重启;热升级累计三十八度):**v0.11.1** OUTLINE 会话串台修复(根因:宿主 `v4-session-title` 节点存在但渲染为空 → 全会话 key 同 `''` → `wbTurns` 永不清空,而 `data-row-id` 每会话独立复用被注册表拦下;`wbSessionKey()` 改读 pane 原生 `data-session-id` 与 v0.11 试管同源,title 文本仅作无 sid 回退,`zpOnSessionCheck` 顺带调度 wb 收割,开层切换强制重渲染;session-follow 增 5 断言至 26/26,判别回退恰 2 FAIL);**v0.12.3** HUD/试管双语 i18n(EN/中文 LS 持久化活体重渲染,mutation-observer 守卫压旧代英文回写)+ 配额计数模式(count-up/down,% + left/limit,超限钳 0%)+ 隐藏态改 ◆ 宝石珠子(`zp-hidden` class 替代 display:none,静置透明度 .55 + 挂 class 提示动画,点击还原/拖拽移位/LS 语义不变,boot 迁移已持久化隐藏态;probe-hud-pebble 首跑抓到 0.32 静置不可见促成下限;新 hud-i18n-quota-test 20/20);**v0.12.4** 裁撤 HUD 配额/重置行浏览器跳转(宿主原生重置面板是唯一重置入口;配额区纯展示;试管浮层显式「官方用量控制台」链接与 `__zprism.openUsage()` 保留;uitest-v03 §8 反转为无跳转断言);**v0.12.5** 常驻浮层层级开关(`documentElement[data-zp-layer="normal"]` 一颗属性翻转常驻三件,普通档 HUD/珠子/水位计/入口钮 42/41/40 保持相对次序,召唤件永远顶格;活体定值 probe-layer-z:宿主内容层 10/20 → prism 普通档 → radix 弹层 50 → 宿主浮层 9999;新 hud-layer-test 16/16);**v0.12.6** 官方用量控制台链接区域感知(`resolveRegion()`/`usageConsoleUrl()` 读宿主权益缓存 `entryStatus`(mtime 热载):仅 zai coding plan entitled → z.ai,其余一律 bigmodel 兜底永不抛错;daemon `dataPayloadFor` 附 `usageUrl` 随既有推送下发,payload 仅收 https 前缀;uitest-v03 24→26)。
> **v0.11.0 已交付且生产已热升级**(2026-12-02,0.10.2→0.11.0 kickstart 零重启;0.2.0 起累计三十一度):**上下文试管会话跟随**——`data-session-id` 直读(探针实测主 pane 唯一活节点、切换即翻、URL 不携带;同步支持未发送新建草稿哨兵 `draft` 零请求本地休眠);[app/data.mjs](app/data.mjs) `fetchContext/fetchSpeed/fetchWorkspaceRoot` 增 per-session 严格查询 + `empty`/`compacted` 无读数快照 + fill-source 过滤推广到全局路径 + 复合水位(修原地 completion UPDATE 冻结缓存);[app/daemon.mjs](app/daemon.mjs) 3s probe 读 `getSessionId()` per-target 记忆(主屏 sticky 冻结)+ `(session, dbStamp)` LRU memo + 切换单 tick 即时重推(兜底 ≤3s)+ 内建默认 `paused:true` fail-safe;[app/payload/boot.js](app/payload/boot.js) 暴露 `getSessionId()` + attribute observer + 网关 `GET /session` 快路径(seq + 落地 askSid 双守卫)+ stale-ctx guard(变量与渲染双路)+ 空会话/草稿休眠试管;`OMNI_GATEWAY_VERSION` 升 0.9.0。新增 `session-follow-test.mjs` **21/21**;离线 10 套 **402/402** 全绿;活体 `probe-v093-accept` **10/10** + `uitest-v10` **17/17**(夹具对齐 `getSessionId()`)全绿;CI `linux-fast` 8 套 + `concurrency` 取消组。同轮全面审计修复:omni-workbench `%%INIT%%` 函数型 replace(`$'`/`` $` `` 文件名打穿内联脚本)、网关 `FALLBACK_PAGE` 转义、boot.js 三处 `wbEsc`、共享 `rmRf` 清理(修 window-filter-test 全绿后收尾 ENOTEMPTY 崩溃)、install.sh node 探测在 `set -e` 下可达、设计文档/CHANGELOG/HANDOFF 口径对齐(详见 CHANGELOG `0.11.0`)。
> **v0.10.0–v0.10.2 已交付闭环且生产已热升级**(2026-12-01/02,0.9.3→0.10.0→0.10.1→0.10.2 kickstart 零重启三度;0.2.0 起累计三十度):**外部参考吸收计划三期全部验收归档**(详见 [docs/absorption-plan-zcode-statusbar.md](docs/absorption-plan-zcode-statusbar.md);Phase 4 原生扩展壳 Spike 拍板延后为备忘预案)——**Phase 1 `v0.10.0`**(`c97630e`):`data.mjs` SQLite 60s 空闲关闭 / WAL `mtime` 2–3s 局部推送 / `max(rowid)` 水位缓存 / v2 凭据热重载与 401/403 指纹冻结 + `fetchSpeed()`(OLS 斜率判定 + 加权均速 + `parent_id` 子代理聚合)落点 HUD `#zp-speed` 与试管 Popover;**Phase 2 `v0.10.1`**(`2efab69`):同源只读重置卡 `fetchResetStatus()`(HUD `5H`/`WEEK` 胶囊 `#zp-reset-5h`/`#zp-reset-week`) + 纯本地模型选择器峰谷倍率徽标(`[data-zprism-peak]`);**Phase 3 `v0.10.2`**(`ae34d71`):纯 Node 静态一致性棘轮 `static-ratchet-test.mjs`(44/44,UNMOUNT 闭合对称 + document-start 纯声明 + 脚本边界/版本 + 色值精准基线) + `data-zprism` 卸载补齐与 `ps -eo` POSIX 兼容 + `find-chrome.mjs` 跨平台探测 + `.github/workflows/ci.yml` 双 Job(`linux-fast` + `macos-guard`)。离线 9 套 `CI=true` 零 SKIP 合计 **353/353** 全绿。
> **v0.9.3 已交付且生产已热升级**(2026-12-01,0.9.2→0.9.3 kickstart 零重启;第二十七度):**技术债 6 收口 + document-start 挂载死锁根治**——`boot.js` 全量 defer 至 `DOMContentLoaded` + 异版本孤儿挂载期清扫,`daemon.mjs` fresh 进程无条件 claim persist-script;新增 `persist-orphan-test.mjs` 39/39,v04/v043 夹具泄漏事故后加固(预清扫段,基线 19/19、27/27)。
> **v0.9.2 已交付且生产已热升级**(2026-12-01,0.9.1→0.9.2 kickstart 零重启;payload `0.9.0→0.9.2`):**辅助弹窗排除(`update-status` 双份画面修复)**——查明 ZCode 升级弹窗(`openUpdateStatusWindow`)复用 `out/renderer/index.html` 并附 `?windowKind=update-status`;在 [app/cdp.mjs](app/cdp.mjs) 新增 `isMainRendererUrl` / `auxiliaryRendererPages` 过滤非主窗口 `windowKind`,在 [app/payload/boot.js](app/payload/boot.js) 入口补纵深守卫,并在 [app/daemon.mjs](app/daemon.mjs) 加 `cleanupAuxiliaryPages` 对热升级前已污染弹窗做一次性卸载且对后续新弹窗零连接。新增 `window-filter-test.mjs` 20/20、`sandbox-test.mjs` 29/29、`thought-gateway-test.mjs` 65/65、`omni-gateway-test.mjs` 71/71、`relaunch-guard-test.mjs` 12/12 全过。
> **v0.9.0 已交付且生产已热升级**(2026-11-27,0.8.1→0.9.0 kickstart 零重启;0.2.0 起累计二十五度):**MCP iframe 侧注入(独立 target)**——探明 ZCode 对 MCP Apps / Gen UI(`visualize`) / Extension Views 三类沙盒均采用 `<webview src="zcode-sandbox://shell-...">` 内嵌跨源 `<iframe src="zcode-sandbox://plugin-<64hex>/instance/<sbId>/">` 架构;新增 `app/payload/sandbox.js` 独立注入载荷与 `app/cdp.mjs` `sandboxIframeTargets` + `getBrowserWsUrl` + `CdpClient` 事件路由 + `addScriptOnNewDocument` 前置 `Page.enable` 修复(Chromium 152 未 enable 时静默返回 id 却在 reload 失灵);`daemon.mjs` 补齐 Browser-WS `Target.setDiscoverTargets` 秒级感知 + 沙盒打开期 `800ms` 主题轮询;主端 `boot.js` 暴露 `sandboxTheme()`(覆盖 ZCode `--color-*`、MCP Apps `--color-background-primary` 等 37 项、`--gen-ui-*` 15 项及 `typst`/`presentations` 等官方面板硬编码 token),并以 `--zprism-sync` 唤醒宿主原生 `Gen UI`/`Extension View` `MutationObserver`。活体 `Typst` 官方 MCP App 实测 `prism ↔ forest ↔ ember ↔ stock` 615–821ms 自动同步、`!important` 压过内联 `style` 与 `:root[data-theme=dark]` 硬编码且 `none`/卸载零残留。
> **v0.8.1 已交付且生产已热升级**(2026-11-27,0.8.0→0.8.1 kickstart 零重启;0.2.0 起累计二十四度):**payload 修真 bug + 套件现代化**——wb(workbench)模块在 v0.5 代际哨兵改造中被整漏(keydown/harvest 入口/900ms tick 三处只有版本哨兵),同版本旧闭包永生、capture 键盘路径被多代副本拆台(活体取证:单文档累积 118 代 BOOT);0.8.1 补挂三处 `zpStale()`。同轮把技术债 1(遗产套件断言现代化)清账:v02/v03 四条过时 panel 断言改结构不变式、v04 合成 Escape 改外点关闭(事实 15 自中断再现实录)、v043 navigator fixture 改 testid 暂存/还原。v02 16/16、v03 24/24、v04 18/18、v043 26/26、v044 15/15 历史首次全套全绿。
> **v0.8.0 已交付且生产已热升级**(2026-11-27,0.7.2→0.8.0 一度零重启):**检视台深化**——视频逐帧步进 + A-B 循环 + 抓帧 PNG + 打点、音频波形(离线峰值 + 实时兜底)+ scrub + 打点、字体样张(FontFace + 瀑布 + 连字开关)、HTML 沙盒预览(网关 sandbox 挂载 jail + 无 same-origin 的预览 iframe + 视口/三态切换)、workspace 相对路径解析(`session.directory` 直读 wsRoot 随 meta 下推);顺手修掉 v0.5 起媒体文件全进 binary 兜底的潜伏 bug。**光学上下文试管**已于 v0.7.2 交付(WebGL2 光学玻璃 + 浅水波微物理)。**思考字幕**已于 v0.6.3 交付(思考转译 v1,沉浸/双语)。**Omni 检视台底座**已于 v0.5.7 交付(路径高亮/右键菜单/流式网关/浮层面板)。v0.4.4:EFFORT 档位条(原生滑块桥接)。v0.4.3:工作台加固。v0.4.1:工作台增强。v0.3.0:上下文试管 + 官方用量页 + 双作用域主题。v0.2.1 基座:daemon 优雅降级 + 三预设全校准 + HUD + 版本化热升级。

## 一句话现状

**生产环境激活运行:daemon watch → 用户点「启用」→ 温和重启带 CDP → 登录态真实 UI 注入,HUD 真实配额(v0.12.3 EN/中文 双语 + 已用/剩余计数模式 + 隐藏缩 ◆ 珠子;v0.12.5 常驻浮件层级置顶/普通可切)+ 分周期只读重置卡胶囊(`5H`/`WEEK`,v0.10.1;v0.12.4 起纯展示不跳转,宿主原生重置面板是重置入口) + 单行速率/TTFT 遥测(WAL 变动 2–3s 局部刷新,v0.10.0) + EFFORT 档位条(原生滑块桥接) + 模型选择器峰谷倍率徽标(v0.10.1) + 光学试管(WebGL2 玻璃/液柱/弯月面/气泡 + 浅水波微物理,真实上下文 + 速率/子代理拆解;v0.11 会话跟随:水位随当前查看会话即时随动、空会话/草稿/compacted 无读数不串台) + 工作台(大纲/跳转/代码折叠+签名记忆/阈值可调;v0.11.1 大纲会话身份直读 `data-session-id` 防串台) + Omni 检视台(路径高亮点击/右键菜单/本地流式网关/浮层面板 + v0.8 深化:视频逐帧/A-B/抓帧、音频波形/scrub/打点、字体样张、HTML 沙盒预览、workspace 相对路径解析) + 思考字幕(滚动 ticker 差分捕获/句界分块/双引擎翻译/双语沉浸可切) + 区域感知数据面(v0.12.6/0.13.0:官方用量控制台链接 + REGION_FAMILIES credentials/monitor origin 按账号家族 bigmodel/zai 自动配对,zai 腿待实证)+ MCP 沙盒 iframe 主题同步(v0.9:独立 `zcode-sandbox://plugin-*` target 发现与即时同步),payload 版本化热升级(0.2.0→…→0.13.1 三十九度实战全零重启;v0.13.1 落地资源占用审计五项优化,稳态总 CPU ~6–7% 降至 ~0.55% 个核)。** 外部参考吸收计划([docs/absorption-plan-zcode-statusbar.md](docs/absorption-plan-zcode-statusbar.md))三期闭环归档(Phase 1 `v0.10.0` `c97630e`、Phase 2 `v0.10.1` `2efab69`、Phase 3 `v0.10.2` `ae34d71`,Phase 4 原生扩展壳 Spike 延后为备忘预案);工程防线由纯 Node 静态一致性棘轮 `static-ratchet-test.mjs`(45/45,含 `__zpCleanup` 对称门禁)与双 Job CI(`.github/workflows/ci.yml`:`linux-fast` 10 套 + `macos-guard`)机械锁死,12 套离线套件合计 **471/471** 全绿(2026-12-02 `v0.13.1` 实跑,本地 `CI=true` 零 SKIP:`static-ratchet-test` 45/45、`data-plane-test` 85/85、`omni-gateway-test` 86/86、`thought-gateway-test` 65/65、`sandbox-test` 29/29、`window-filter-test` 20/20、`persist-orphan-test` 46/46、`session-follow-test` 26/26、`hud-i18n-quota-test` 20/20、`hud-layer-test` 16/16、`omni-viewer-test` 21/21、`relaunch-guard-test` 12/12;`omni-viewer` 因 MediaRecorder 专有编解码依赖仅本地 macOS,`relaunch-guard` 在 CI 由 `macos-guard` Job 承担),活体 6 套(`probe-v093-accept` 10 + `uitest-v03` 26 + `v04` 19 + `v05` 24 + `v07` 15 + `v10` 17)合计 **111/111** 全绿。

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
│                       # v0.5: OmniGateway 生命周期 + omniPush(setMeta/configure 随 pushData 合并推送)+ boot eval 失败日志
│                       # v0.9: 沙盒 iframe 注入生命周期(attachToSandboxes + Browser-WS Target.setDiscoverTargets + 800ms 活体主题轮询)
│                       # v0.9.1–0.9.3: relaunch 防误杀三重门 + 辅助弹窗排除 + fresh 进程无条件 persist-script claim
│                       # v0.10.0–0.10.2: 3s tick WAL dbStamp() 局部推送(零远程 HTTP)+ reset/peak 下发 + UNMOUNT 补齐 data-zprism + ps -eo POSIX 兼容
│                       # v0.11.0: 会话跟随(attach probe 读 __zprism.getSessionId() per-target 记忆,主屏 sticky)+ (session,dbStamp) LRU memo + 切换单 tick 即时重推 + 默认 paused:true fail-safe
│                       # v0.12.6: dataPayloadFor 附带区域感知 usageUrl(随既有数据推送,零新增出站;v0.13.0 数据面家族化在 data.mjs,payload 不动)
│                       # v0.13.1: detectAppCached 稳态免 lsof 重扫 + 合并配额拉取至单一 5 分钟 refreshRemoteQuota + 单刷新复用 readUsageWatermark + UNMOUNT 对称调 __zpCleanup
├── cdp.mjs             # 最小 CDP 客户端(/json/list、/json/version、WS 事件订阅、evaluate、persist script、screenshot)
│                       # v0.5: evalJson 透出 exception.description(.text 恒为 "Uncaught",真因在 description)
│                       # v0.9: sandboxIframeTargets(仅 zcode-sandbox://plugin-*) + getBrowserWsUrl + addScriptOnNewDocument 前置 Page.enable
│                       # v0.9.2: isMainRendererUrl / auxiliaryRendererPages 排除 update-status 等非主窗口
├── data.mjs            # quota 双接口(监控池 + MCP 日池)+ db.sqlite 只读今日用量 + fetchContext 活会话上下文快照
│                       #   (v0.8)fetchWorkspaceRoot():session_runtime_presence 优先 → session.directory 读活会话 workspace 根(30s 缓存)
│                       #   (v0.10.0)SQLite 只读句柄 60s 空闲关闭(closeUsageDb) + WAL dbStamp() + (dbPath,max(rowid)) 水位缓存
│                       #     + v2 config mtime 热重载 & 401/403 凭据指纹冻结 + fetchSpeed()(OLS 斜率判定/加权均速/parent_id 子代理聚合)
│                       #   (v0.10.1)只读 fetchResetStatus()(PERSONAL 同源头/过期过滤/fail-closed) + 纯本地峰谷倍率计算(DEFAULT_PEAK_RULES/isPeakTime)
│                       #   (v0.11.0)fetchContext/fetchSpeed/fetchWorkspaceRoot 可选 sessionId 严格查询 + empty/compacted 无读数快照 + 复合水位 (rowid,COUNT,MAX(completed_at))(修原地 UPDATE 冻结缓存)
│                       #   (v0.12.6–0.13.0)resolveRegion()/usageConsoleUrl()(权益缓存 entryStatus mtime 热载,bigmodel 兜底永不抛错) + REGION_FAMILIES 家族化 credentials()/monitor origin(缓存键掺 region 防 stale-creds)+ ZPRISM_REGION 强制覆盖
│                       #   (v0.13.1)增量尾部窗口水位(近 2000 行 + 60s 全表校准)+ 导出 readUsageWatermark 复用 + 两步子代理查询(免 INDEXED BY)+ 稳定 provider OLS 10 分钟缓存
├── omni.mjs            # (v0.5)Omni 检视台本地流式网关:127.0.0.1 随机端口 + 32B 令牌(constant-time)+ Host 钉死
│                       #   /health /meta(JSON 切片)/stream(Range 206 + CSP)+ /viewer(检视台单页)
│                       #   (v0.6)+ POST /api/translate(思考字幕翻译;GET 405;关闭态 403;并发 ≤2;413 体量守卫)
│                       #   (v0.8)+ /sandbox/<id>/<tok>/<rel>(目录 jail:路径令牌自鉴权、realpath 包容性、
│                       #     每文件敏感拦截、LRU ≤12;html 挂 runnable-CSP,stream 保持 inert)+ font kind
│                       #   (v0.11)+ GET /session?sessionId=(token 鉴权 401 先于路由/sess_ 白名单 400 前置/provider 关闭 403/抛错 500 不倒监听/{ctx,speed,wsRoot} 缺失归并 null)
├── translate.mjs       # (v0.6)思考字幕翻译引擎:mt(gtx 免费 MT,默认)/ glm(coding-plan 补全,thinking disabled)/ mock(测试)
│                       #   CJK 占比跳过 + gtx 响应解析 + 句界切分 + 引擎端 LRU 缓存;fetch 可注入(离线测试零外网)
│                       #   敏感路径拦截(.ssh/.aws/密钥类)+ UNC 拒绝 + realpath 复检 + NUL 探测 binary 嗅探 + UTF-8 断尾修剪
├── omni-workbench.mjs  # (v0.5)检视台单页渲染器:顶栏(badge/复制路径/下载/明暗)+ 原生查看器
│                       #   video/audio/图片+SVG 棋盘格/PDF iframe/文本(行号定位)/CSV·TSV·JSONL 冻结表头表格/HTML 源码/binary 兜底
│                       #   (v0.8)媒体面板(±1帧/A-B 回卷/倍速/循环/毫秒时间码/抓帧 PNG/打点芯片;音频整文件
│                       #     decodeAudioData 720 峰值桶波形 + scrub + 实时 AnalyserNode 兜底)/字体样张
│                       #     (FontFace + 12–56px 瀑布 + 连字开关 + 字符格栅)/HTML 沙盒预览(预览·分屏·源码三态,
│                       #     桌面·768·390 视口,iframe sandbox 无 same-origin)/mount 流媒体 kind 误判修复
│                       #   iframe→parent hello(postMessage targetOrigin '*')接主题同步
│                       #   (v0.11.0 审计)%%INIT%% 改函数型 replacement(字符串型会把文件名里的 $' / $` / $& 当 replace token 打穿内联脚本)
├── payload/build.mjs   # (v0.16.0)Q6 拆仓构建器:显式有序 MODULES 清单拼接 src/ → boot.js(零依赖零转换/原子写/--check 新鲜度)
├── payload/src/        # (v0.16.0)21 源模块(00-header…20-boot):唯一编辑入口,接缝=既有段横幅/空行,勿手改 boot.js
├── payload/boot.js     # 注入载荷(构建产物 = concat(src/),幂等,v0.9.3 起外层 zpBootMain defer 至 DOMContentLoaded + zpSweepStale 孤儿清扫):
│                       #   主题引擎(三预设 × 亮暗双作用域各选预设,宿主亮暗翻转自动切换)
│                       #   + HUD(可拖拽/设置面板/sync 年龄行/EFFORT 档位条/v0.10.0 #zp-speed 速率行/v0.10.1 #zp-reset-5h&week 重置卡胶囊
│                       #     v0.12.3 EN/中文双语 + 配额计数模式(count-up/down)+ 隐藏态 ◆ 宝石珠子(zp-hidden class,静置 .55,点击还原/拖拽移位/LS 语义不变)
│                       #     v0.12.4 配额/重置行纯展示(浏览器跳转裁撤,宿主原生重置面板为入口;试管浮层显式控制台链接与 __zprism.openUsage() 保留)
│                       #     v0.12.5 层级开关 data-zp-layer 置顶/普通(普通档常驻三件 42/41/40,召唤件永远顶格)/v0.12.6 setData 收推送 usageUrl(仅 https))
│                       #   + 上下文试管(WebGL2 光学玻璃 + 浅水波;composer 旁停靠;点击拆解含 v0.10.0 速率/子代理
│                       #     v0.11.0 会话跟随:data-session-id 直读(含 draft 草稿哨兵)/空会话·草稿·compacted 休眠试管/GET /session 快路径 + stale-ctx guard)
│                       #   + 模型选择器峰谷倍率徽标(v0.10.1:[data-zprism-peak],--color-* 语义变量自适应,__zprism.peak API)
│                       #   + 工作台(v0.4):会话大纲浮层+Alt+↑↓(自建 turn 注册表,容忍 timeline 虚拟化;v0.11.1 会话身份改读 data-session-id 防跨会话串台,切换清空注册表/开层重渲染)
│                       #   + 围栏代码块折叠吸顶条(穿透 diffs-container open shadow,adoptedStyleSheets)
│                       #   + Omni 模块(v0.5):路径/URL 高亮(CSS Custom Highlight)+ 点击/右键菜单 + 浮层面板
│                       #     (拖拽/watchdog 4.5s 降级 external)+ __zprism.omni API + 代际计数器 __zpGen(zpStale 哑化旧闭包)
│                       #   + 思考字幕(v0.6):滚动 ticker 差分捕获(后缀/前缀最大重叠,8 字符信任阈值)/句界分块
│                       #     (600 字符 + 900ms 空闲冲刷 + 段尾冲刷)/字幕 portal(双语/沉浸)/可见性门(迟到响应不复活)
│                       #     /死网关 4 连败弃守段级复位/__zprism.thought API(stats.lastError 传输诊断)
│                       #   + (v0.9)sandboxTheme() 快照 + --zprism-sync 唤醒宿主 Gen UI / Extension View 观察器
│                       #   + (v0.13.1)window.__zpCleanup 代际资源统一回收(定时器/观察者/监听/rAF 100% 释放,touch 零分配)
│                       #     + placeVial/wbPlaceTrigger 改 ResizeObserver 去 700/900ms 轮询 + __zprism-omni-open 有界单键去 token + thBuildSub 防重
├── payload/sandbox.js  # (v0.9)zcode-sandbox://plugin-* 独立 iframe 载荷(幂等):同步主题 CSS tokens(!important
│                       #   压过宿主内联 style 与 :root[data-theme=dark],stock/unmount 无损还原)+ CSS 键值校验
├── prismctl            # status|pause|resume|suspend|logs|config;suspend=硬停,resume 清挂起态
├── install.sh / uninstall.sh               # launchd 生命周期控制
├── tools/static-ratchet-test.mjs  # (v0.10.2–v0.13.1)纯 Node 静态一致性棘轮 45 项(脚本边界/版本、UNMOUNT+__zpCleanup 闭合对称、document-start 静态+VM、色值精准棘轮)
├── tools/ratchet-baseline.json    # (v0.10.2)色值棘轮基线(boot.js 28 / sandbox.js 0 / omni-workbench.mjs 133,--update-baseline 收紧)
├── tools/find-chrome.mjs          # (v0.10.2)跨平台 Headless Chrome/Chromium 探测 + Linux 容器安全参数(CI=true 禁静默 SKIP)+ 共享 rmRf 清理(SIGKILL 后 profile ENOTEMPTY 竞态,v0.11 五套件接入)
├── tools/data-plane-test.mjs      # (v0.10.0–v0.13.1)纯 Node + node:sqlite 数据面单测 85 项(空闲关闭/WAL stamp/水位缓存/速率斜率与子代理/凭据热重载与 401 冻结/重置卡/峰谷时段/per-session pick 与 compacted/复合水位 UPDATE 击穿/§11 usageUrl 区域跟随/§12 REGION_FAMILIES/§13 增量水位·60s 校准·复用·两步子代理)
├── tools/session-follow-test.mjs  # (v0.11.0–0.11.1)会话跟随离线套件 26 项(headless Chrome 真 boot.js:guard/SPEED 行/快路径 GET /session/空会话·draft 休眠试管/de-focused pull;mock CDP + fixture sqlite:probe 兜底/切会话单 tick 重推;v0.11.1 +5 outline 跟随:注册表 prime/切换清空与同 row id 新文案/开层重渲染/jump 脉冲落当前会话)
├── tools/uitest-v10.mjs           # (v0.10.0–0.10.1)活体回归 17 项(速率 HUD+Popover/子代理/重置卡分周期胶囊与回退/模型面板峰谷徽标与主题跟随/unmount 零残留)
├── tools/persist-orphan-test.mjs  # (v0.9.3–v0.13.1)persist-script 孤儿中和与代际回收离线套件 46 项(静态契约 + Headless Chrome 6 场景,Scenario F 钉死多代热升级零泄漏/去轮询/有界 omni-open)
├── tools/relaunch-guard-test.mjs  # (v0.9.1)macOS 防误杀三重门隔离回归 12 项(S1 拖慢不误杀 / S2 真 unflagged 温和重启)
├── tools/window-filter-test.mjs   # (v0.9.2)辅助弹窗过滤回归 20 项(isMainRendererUrl/mock CDP 预污染卸载与零连接/headless Chrome boot.js 守卫)
├── tools/sandbox-test.mjs         # (v0.9)MCP iframe 离线套件 29 项(target 过滤/静态接线/sandbox.js VM 清洗/headless Chrome 跨源 OOPIF 主题切换+reload 持久化+卸载清扫)
├── tools/uitest-v09.mjs           # (v0.9)活体 MCP iframe 回归 8 项(对实时 Typst 沙盒 iframe:version/sandboxTheme/forest+ember+stock 实算验证/unmount 重注)
├── tools/omni-gateway-test.mjs    # 网关独立测试 86 项(鉴权/Host/405/vetting/meta 切片/UTF-8 断尾/NUL binary/Range 四形态/416/CSP/检视台结构/转义/lifecycle;v0.8 + sandbox jail 全套 + v0.11 /session 端点:401/403/400 边界/provider 500/字段归并)
├── tools/omni-viewer-test.mjs     # (v0.8)检视台离线套件 21 项:自起 headless Chrome 对真网关(webm 逐帧/A-B/抓帧、wav 波形/scrub/打点、ttf FontFace、html 沙盒资源)
├── tools/uitest-v08.mjs           # (v0.8)活实例 13 项:wsRoot 相对路径解析/API 面板/越级 dot-dot/无根回退/token 不漏/面板链路/卸载清扫
├── tools/probe-workspace.mjs      # (v0.8)只读探针:window 全局/web storage/DOM 普查 workspace 通道,daemon 侧 statSync 复核真目录
├── tools/thought-gateway-test.mjs # (v0.6)翻译面离线测试 65 项(纯函数/HTTP 契约/mt+glm stub/并发限流/静态接线烟测)
├── tools/uitest-v06.mjs           # 对活实例跑 25 项思考字幕回归(租约隔离/fresh boot/增长流/DELTA/CJK 零请求/glm stub/死网关弃守恢复/零残留还原)
├── tools/uitest-v05.mjs           # 对活实例跑 24 项 Omni 回归(租约隔离/高亮/命中测试/面板开合/watchdog/去重/API/零残留还原)
├── tools/probe.mjs                # 对活实例只读补探:root 类/全部 --color-* 变量/选择器清点/截图;--emulate-light 零打扰抓亮色值
├── tools/probe-workbench.mjs      # 会话面结构探针:navigator/消息行/滚动视口/代码块/虚拟化证据
├── tools/probe-thought.mjs        # (v0.6)思考面只读探针:testid/aria 普查 + 思考头文案扫描 + shadow 穿透(零合成事件)
├── tools/probe-v093-accept.mjs    # (v0.9.3)活页全模块验收探针 10 项(版本/模块/GL 试管/wb 停靠/omni meta 含 wsRoot 不透 token)
├── tools/probe-wb43-cleanup.mjs   # (v0.9.3)幂等夹具残留清理探针(v043 崩溃夹具残留自愈)
├── tools/uitest-v02.mjs           # v0.2 时代 16 项 UI 回归(v0.8.1 已现代化:双键真源 + 结构不变式)
├── tools/uitest-v03.mjs           # 对活实例跑 26 项 UI 回归(双作用域跟随/迁移/配额行纯展示(0.12.4 跳转裁撤)+ usageUrl 推送跟随(0.12.6)/试管停靠与浮层/阈值色/环境自适应)
├── tools/hud-i18n-quota-test.mjs  # (v0.12.3)HUD 双语+配额计数+珠子离线套件 20 项(渲染契约/模式边界/别名归一/LS 跨 reload/珠子契约与透明度下限)
├── tools/hud-layer-test.mjs       # (v0.12.5)浮层层级开关离线套件 16 项(常驻三件降档次序/召唤件顶格/合成遮罩 elementFromPoint 双向/别名与持久化)
├── tools/uitest-v07.mjs           # (v0.7.2)光学试管活体 15 项(GL 玻璃壳/阈值液色/戳水涟漪/settle 泊车/停靠宽度感知)
├── tools/probe-hud-pebble.mjs     # (v0.12.3)HUD 隐藏态只读探针(mount/class/几何/透明度/LS;首跑抓到 0.32 不可见促成 .55 下限)
├── tools/probe-layer-z.mjs        # (v0.12.5)活体 z 全景只读探针(宿主内容/装饰层 vs prism 普通档 vs radix 弹层 vs 宿主浮层级;测量后恢复置顶)
├── tools/uitest-v04.mjs           # 对活实例跑 19 项工作台回归(预清扫/注册表/大纲/跳转/pulse/composer 守卫/折叠条/unmount shadow 清扫/重挂重建)
├── tools/uitest-v043.mjs          # 对活实例跑 27 项加固回归(预清扫/签名记忆/折叠抗 harvest/阈值 API+步进器/aria 融合)
├── tools/uitest-v044.mjs          # 对活实例跑 15 项 EFFORT 回归(aria↔get 契约/原型 setter 落档/别名/click 循环/无档位隐藏与恢复/还原)
├── tools/probe-model-menu.mjs     # 模型菜单触发器清点 + 开菜单清点条目(一探)
├── tools/probe-model-menu2.mjs    # composer-model-panel 全量结构(二探;v0.10.1 扩展扫描 [role="option"] 并改外点 pointerdown 关闭)
├── tools/probe-thought-slider.mjs # 原生思考滑条 DOM 树(stop 点/thumb/aria)(三探,纯鼠标事件)
├── tools/probe-thought-levels.mjs # range input 属性契约 value/min/max/step(四探)
├── tools/probe-thought-setter.mjs # React 原型 setter 扫档 label↔value 映射 + 还原(五探)
├── config.json                    # {paused, theme, omniModule, mcpIframe, linkTarget, peakBadge, peakBadgeRules?, contextCapacity?, thoughtModel, customCss, unreadBadge};config.default.json 是模板
├── custom-css.mjs                 # (v0.15.0)用户 custom.css TOCTOU 安全读取(lstat/O_NOFOLLOW/fstat dev:ino 复检,256KB 上限)与热重载指纹
├── tools/custom-css-test.mjs      # (v0.15.0)custom.css 离线单测 26 项(v0.16.0 补 defer 挂载等待断言)
├── tools/payload-build-test.mjs   # (v0.16.0)Q6 拆仓守卫:src/ 清单完整性 + boot.js 逐字节新鲜度 + 注入契约不变式 + 单模块 ≤1200 行棘轮,15 项
├── tools/launcher-test.mjs        # (v0.15.0)macOS 直启包装器与 uninstall.sh 保留策略离线单测 15 项
├── tools/phase-c-ui-test.mjs      # (v0.15.0)光学流光/未读标题/草稿守护离线单测 22 项
├── tools/probe-working-state.mjs  # (v0.15.0)活体 ZCode 4.x 工作中 DOM 信号与 composer 几何只读探针
├── tools/uitest-v15.mjs           # (v0.15.0)Phase C 活体回归 8 项
└── evidence/                      # HUD 三主题 + 各版本截图 + 测试日志(logs/,本地不入库)
```

仓根关键治理文件:
- `.github/workflows/ci.yml`:双 Job CI(`linux-fast` 跑语法 + 离线套件;`macos-guard` 跑 macOS 专属 `relaunch-guard-test` 与 `zsh -n`)+ `concurrency` 取消组。
- [docs/absorption-plan-agy-powertools.md](docs/absorption-plan-agy-powertools.md):外部参考(`WhiteBr1ck/agy-powertools`)净室吸收计划与 Phase A–C(`v0.14.0`–`v0.15.0`)闭环记录及备忘候选。
- [docs/CUSTOM_CSS_GUIDE.md](docs/CUSTOM_CSS_GUIDE.md):用户 `custom.css` 稳定选择器、语义变量与即贴即用配方指南。
- [docs/absorption-plan-zcode-statusbar.md](docs/absorption-plan-zcode-statusbar.md):外部参考(`ByteRax/zcode-token-usage-statusbar`)静态评估、吸收红线、Phase 1–3(`v0.10.0`–`v0.10.2`)完整落地方案与 Phase 4(ZCode 4.0 原生扩展壳 Spike)备忘预案真源。
- [docs/resource-usage-audit.md](docs/resource-usage-audit.md):资源占用审计与优化验证真源(2026-12-02):初测三热点与优化建议(§1–§8) + `v0.13.1` 全量实施与复测对照(§9:lsof 0 次、daemon 0.27%、新代渲染层 0.28%、合计 ~0.55% 个核)。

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
- 外部参考 `ByteRax/zcode-token-usage-statusbar`(见 [docs/absorption-plan-zcode-statusbar.md](docs/absorption-plan-zcode-statusbar.md))仅作只读静态评估与机制借鉴,同样**零代码拷贝**并严守四条吸收红线:零磁盘篡改(不碰 `app.asar`/`zcode.cjs`)、不扩大凭据接触面(只读 `v2/config.json`)、严守产品克制、零 npm/Python 运行时依赖。
- 外部参考 `openchamber/openchamber`(见 [docs/design-context-vial-session-following.md](docs/design-context-vial-session-following.md))仅远程源码只读审查(未本地安装),借鉴「跟随当前查看会话 + 消息倒查 + other 桶」公开统计口径,零代码拷贝。
- `app/` 全部为净室重写,仅依赖公开协议(CDP)与实测结论。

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

## 验证记录(v0.5.0–v0.5.7 Omni 检视台,2026-11-26,生产活实例)

- **热升级链 0.4.4→0.5.0→0.5.1→0.5.2→0.5.3→0.5.4→0.5.5→0.5.6→0.5.7**:kickstart 零重启八度(0.5.7 为 resume 温和重启后全新文档首注,日志 `injected payload v0.5.7`);0.2.0 起累计十五度全零重启;
- **网关独立测试 46/46**(`evidence/logs/omni-gateway-test.log`,纯 Node 无浏览器):鉴权(无/错令牌 401、constant-time)/Host 钉死/405/敏感路径 vetting(.ssh/.aws/.gnupg/.kube/密钥扩展/UNC)/realpath 复检/meta 切片(offset+max)/UTF-8 断尾修剪/NUL 探测 binary/Range 四形态+416/CSP 头(裸 html/svg `default-src 'none'; sandbox`)/检视台页结构与 INIT 转义/lifecycle(start 幂等/stop 清 socket);
- **活实例回归 24/24**(`evidence/logs/uitest-v05.log`,生产活实例 + 测试网关,v0.5.7 上复验):URL 正则五形态(绝对/`@`引用/`file://`/相对/#L10-L20 行号尾+尾标点剥离)/高亮 range 数/caret 命中点击/右键菜单项/面板开合+拖拽/watchdog 降级与 configure 复位/external LS 400ms 按 URL 去重/API 全套(setMeta/meta 只回 baseUrl 不回 token)/meta 竞态容忍(60s push 不覆盖假数据)/unmount 清扫;
- **v0.5.7:omniBuild 同 id style 堆叠修复**(uitest-v05 首次跑全量时暴露):omniBuild 无查重,同文档多次 BOOT(测试 unmount→boot 循环)各插一个 `zprism-omni-style`,UNMOUNT 的 `getElementById` 只删树序第一个 → 堆到 3 个残留(querySelectorAll 实锤)。修:omniBuild 开头 querySelectorAll 全删旧 copy + daemon/测试两份 UNMOUNT_SNIPPET 的 omni style 改 sweep-all;回归 24/24 复验、旧三套 15/15+26/26+18/18 复验。旁证:HUD build 自带 `if (hud) return` 查重,theme style 是复用型——只有 omniBuild 漏了这层;
- **生产面板实测截图**(`evidence/v05-panel-live.png`):活实例上 `__zprism.omni.panel.open('/Users/<user>/Projects/zcode-prism/app/evidence/v05-demo.csv')` —— `~` 展开经网关、浮层面板内 CSV 冻结表头表格完整渲染(TABLE badge/复制路径/下载齐全),HUD 同框;
- **旧套件无回退**:v0.4.4 15/15 + v0.4.3 26/26 + v0.4 18/18 复跑全过(daemon UNMOUNT 清单加了 omni style/highlights/属性清理,旧功能零回归);
- **机制探明**:渲染层放行 loopback HTTP(事实 16);hello 的 targetOrigin 必须 `'*'`(事实 17);`omniScan` 原子更新(局部 fresh/ranges 成功后 swap,异常存 `_lastErr` 保旧态——扫描半途抛错不毁已有高亮);点击/右键命中后 `stopImmediatePropagation()` + external 按 URL 去重(同版本副本双动作防线,事实 13 代际计数器);
- **已知限制**:①相对路径链接依赖 daemon 进程 cwd 解析,launchd 下 cwd=/ 故大概率 404→toast(会话里的路径多为绝对/`@`引用,影响小);②`@`引用的 insertText 补全对真实 Lexical 编辑器仅验证到调用层(stub 捕获参数正确,未真插入过内容);③`panelBroken` 一旦置位会话内持久(4.5s watchdog),`configure({linkTarget:'panel'})` 显式复位;④网关端口与令牌随 daemon 重启轮换(daemon 启动即重推 meta,页面侧自愈);⑤v1 查看器为原生能力,上游的逐帧/A-B 循环/波形打点/字体样张/HTML 沙盒未移植(见下一步);
- **测试坑(带教训)**:①夹具带 `data-zprism-owned` 会被自家扫描排除——测试夹具不能用自家治理属性;②长路径在窄卡片折行,union-rect 中心落行缝 → 用 `Range.getClientRects()` 取真实行段中心;③**字体加载状态改变折行几何**(同字号两轮 caret 落点漂移)→ 夹具 `white-space:nowrap;width:max-content` 单行化;④测试期间必须 pause daemon——60s pushData 会用生产 meta 覆盖测试 meta(与 v0.3 教训同源);⑤hello watchdog 曾因 targetOrigin 反用而假报警(事实 17);⑥**脚本对「上次崩掉重跑」不幂等**:崩在半途残留的浮层面板(z-index 顶层)会挡住 fixture 卡 → hover/click 落在 panel 上,hover 假 FAIL、hits 假 FAIL、面板断言假 PASS——开头必须清扫残留 panel/menu/toast + setMeta(null);⑦stub 捕获类断言(复制路径/@引用 insertText)偶发时序抖动,复跑即过,复跑再 FAIL 才是真回归;⑧测试截图目录要自建(`mkdirSync(recursive)`)——曾因 `/tmp` 清理后目录缺失在 screenshot 处 ENOENT 崩掉整轮,连崩两轮才跑全。

## 验证记录(v0.6.0–v0.6.3 思考字幕,2026-11-26,生产活实例)

- **热升级链 0.5.7→0.6.0→0.6.1→0.6.2→0.6.3**:kickstart 零重启四度(日志 `injected payload v0.6.3 (upgrade from …)`);0.2.0 起累计十九度全零重启;
- **生产真引擎冒烟(0.6.0 落地即实战)**:热升级后数分钟内模块已对**本会话真实思考**工作——stats seg=4/req=6/chars=1128/fails=0(gtx 真调用),字幕在真实 ticker 下方实时出中文;截图 `evidence/v06-subtitle-live.png`(本地)。测试替身之外的生产首验自此覆盖(弹窗事故教训的同类应用);
- **离线套件 62/62**(`evidence/logs/thought-gateway-test.log`,纯 Node 零外网):纯函数(CJK 占比/gtx 解析/句界切分/缓存键/引擎分发含 mock 门控/glm thinking-disabled 断言)+ HTTP 契约(鉴权 401/GET 405/关闭态 403/bad JSON 400/超体 413/mock 端到端/mt 端到端+缓存命中/CJK 跳过零外呼/glm 端到端+端点断言/并发 MAX_INFLIGHT=2 → 2×200+2×429/无 key glm 400)+ 静态接线烟测;
- **活实例回归 23/23**(`evidence/logs/uitest-v06.log`,生产活实例 + 测试网关 mock/stub 双引擎):fresh boot 开场(UNMOUNT 从 daemon.mjs 正则提取+括号包裹——捕获串以换行开头时裸 `return` 会被 ASI 吞成 `return;` 静默空操作)/窗口仿真=「增长的流 + 振荡窗宽」(同终点后缀窗口在差分算法下永不重叠,首轮 5 FAIL 的根因之一)/nonce 混入每句(句界分块下流尾 nonce 防不了头部块跨轮缓存命中)/DELTA 断言(页面 stats 会话级累计)/ensureQuiet 外来 ticker 守卫(tool-result 重渲染会重挂冻结推理块,DOM 序先于夹具)/CJK 零请求/glm stub+thinking-disabled/死网关 4 连败弃守+恢复/卸载清扫+单一样式重建;
- **热升级途中修三件**:①idle 冲刷原挂在「ticker 有变化」分支内,流一冻结余量永不冲刷(改每 tick 检查——真实长思考靠 160 阈值冲刷掩盖了它,短段夹具暴露);②迟到翻译响应经 thRender 复活已隐藏字幕(可见性门 `thVisibleOk()`);③`stats.lastError` 传输诊断位;
- **机制探明**:见事实 19/20;测试网关 `allowMock` 构造器门控,mock 引擎生产 403;
- **已知限制**:①字幕源 = 滚动 ticker 尾部,思考开头未及观察的文本天然缺失(窗口 8 字符信任阈值以下的跳变按设计丢弃,宁缺勿重);②展开思考块的全文容器(closed 不挂载)v1 不翻译——用户展开时宿主才渲染全文,字幕面已覆盖默认可见面,展开翻译留 v2;③GLM 引擎走 coding-plan 配额(字幕场景量极小,HUD 可见);④gtx 依赖 translate.googleapis.com 可达性(本机 200 实测;不可达地区需切 GLM 引擎或补代理支持,上游有 OS 系统代理检测可后补);⑤多思考面并存(理论)取 DOM 序第一个,真实宿主单会话单活跃面;
- **测试坑(带教训)**:①evalJson 对返回对象的 snippet 直接给对象,套一层 `JSON.stringify` 再 parse;②daemon pause 后页面握着死掉的旧生产 meta——套件开场 setMeta 测试网关 + fresh boot,统计用 DELTA;③suite 崩溃会把脏状态(mode=off/giveUp/死 meta)留在活页面,后续调试脚本先 UNMOUNT+BOOT 复位;④`Date.now()%100000` 型 nonce 撑不过 2 分钟,套件重跑必缓存命中;⑤段界必须让 tick 观察到无行状态(REMOVE 后 sleep >1 tick),否则 thActive 不翻转、giveUp 带进下一段;
- **旧套件无回退**:v0.5 24/24(clipboard stub 抖动复跑过,教训⑦再现)+ v0.4.4 15/15 + v0.4.3 26/26 + v0.4 18/18 复跑全过(daemon UNMOUNT 清单加 thought style sweep,旧功能零回归)。

## 验证记录(v0.8.0 检视台深化,2026-11-27,生产活实例)

- **热升级 0.7.2→0.8.0**:daemon `launchctl kickstart -k` 重载(新网关路由 + fetchWorkspaceRoot),payload 版本差自动重注入;ZCode 零重启(0.2.0 起第二十三度);
- **wsRoot 生产链路活体验证**:daemon log `injected payload v0.8.0` → 活页面 DOM 断言全模块挂载(HUD/试管 GL canvas/EFFORT 行「最高」/工作台触发器/omni style×1)→ `__zprism.omni.meta()` = `{ baseUrl, wsRoot: '/Users/<user>/Projects/zcode-prism' }`(真库 session.directory 直出)→ 生产 panel 实开真文件:CSV(回归)与沙盒 HTML(兄弟 css/js 相对解析生效,截图 `v08-panel-html-live.png`);
- **离线三套件**:网关 71/71(46→71:sandbox 路径令牌 404 不泄漏存在性、同级/嵌套资源、jail 内符号链接放行、jail 外符号链接与 `%2e%2e` 编码逃逸 403、jail 内敏感文件 403、目录 400、jail 内 Range 206、stream html inert 回归、同根挂载复用、LRU 12 淘汰、font kind/mime/forced-binary、viewer INIT sandboxUrl 接线);检视台离线 21/21(headless Chrome + 真网关,webm 用 MediaRecorder 现场录制、wav 现场合成、ttf 取系统字体);thought 62/62(版本钉随 0.8.0 更新);
- **活实例套件**:v08 13/13(wsRoot 解析/两级 dot-dot/无 wsRoot 回退原样透传/meta() 透 wsRoot 不透 token/click caret 命中→面板解析 URL/html 面板网关命中 delta≥5/卸载清扫);旧套件 v04 18/18、v05 24/24、v06 23/23(0.7.2 时代的 LS 污染 fail 族本轮未复现)、v07 15/15、v043 26/26、v044 15/15 全过;v02 14/16 + v03 22/24 的 4 条 fail 与 0.6.3/0.7.2 基线日志**逐条同集**(台账内既有漂移,零真回归);
- **v0.5 起潜伏 bug 修复(重要)**:检视台 `mount()` 首行 `meta.binary ? 'binary'` 把强制二进制的流媒体 kind(video/audio/pdf/font/位图)全部送进 binary 兜底——**`<video>/<audio>/<img>` 查看器自 v0.5 交付起从未真正渲染过**;v05 时代套件只断言过 badge/网关契约,活实例也从未实开过媒体文件,故零暴露。同族第二发:`VIDEO_CONTAINER_HINTS` 是模块侧常量,页面脚本裸引用 → 媒体面板一开即 ReferenceError。两处均由本轮 headless 端到端首跑即暴露(离线套件从真渲染断言的价值实证);
- **已知限制**:①sandbox 挂载为内存态(daemon 重启后旧预览 iframe 资源 404,重开文件即愈);②LRU 12 淘汰最早挂载(超量开 HTML 后最早的预览失效);③音频 >64MB 或解码器不识别的格式无静态波形(播放期实时波形兜底);④逐帧步进按 30fps 假设(宿主无逐帧元数据通道);⑤抓帧的「复制帧」依赖宿主 iframe `allow="clipboard-write"`,失败自动转下载;⑥relaunch 换进程(kickstart)后上一进程注册的 persist-script identifier 蒸发,CDP 无枚举接口无法删除——若升级验收时 payload 先被测试手工 BOOT,daemon 会因「live==boot.js」跳过注册,残留旧版脚本将在每次新 document 先挂载、一个 tick 内被 UNMOUNT+重注自愈;**已于 v0.9.3 清账(技术债 6):daemon fresh 进程无条件 claim + boot.js 挂载期清扫孤儿,验收口径升级为「等 `injected payload vX` 或同版本 `claimed persist-script vX` 日志」**;
- **测试坑(带教训)**:①headless Chrome 的 DevTools 端口解析:给 stderr 挂空 `data` 监听会把流切入 flowing 模式把数据全吞掉——要累积捕获;②`fetch()`(undici)客户端会把独立 `%2e%2e` 路径段规范化掉,测服务端解码逃逸必须裸 `http.request`;③网关 `_handle` 里 `new URL()` 同样会规范化 `%2e`——sandbox 路由要在解析前用 raw `req.url` 分流;④fixture 断言数学:`../../` 从双层深的临时目录弹两层,与 `dirname` 只差一层,期望值要用 `join(fxDir,'..','..',…)` 直算;⑤自录 webm 夹具:MediaRecorder 在 headless 里可用,vp9→vp8→裸 webm 降级链选 mime,base64 经 evalJson 回传落盘(~100KB 量级无压力);⑥effort 行真实 id 是 `zp-eff`(断言凭记忆写 `#zp-effort-row` 即假阴性——DOM 断言的选择器也要核对源码);⑦headless 驱动自家页面可以直接 `el.click()`/`dispatchEvent`,无宿主 React 受控问题(与活实例合成事件纪律分界:离开自家页面一律纯鼠标事件)。

## 验证记录(v0.8.1 套件现代化 + wb 哨兵修复,2026-11-27,生产活实例)

- **起因 = 技术债 1(遗产套件断言现代化,优先)**:v02 14/16、v03 22/24 的 4 条常驻 fail 在 0.6.3/0.7.2/0.8.0 三版失败集全同,每轮回归被迫做 payload A/B 归因。本轮一并清账,并顺藤摸出两个真 bug。
- **热升级 0.8.0→0.8.1**:改 boot.js 后 daemon 无感(`daemon.mjs` 的 `BOOT_SOURCE` 是模块顶层一次性 readFileSync——运行中 daemon 看不见磁盘 payload 改动,这正是「kickstart 重载」存在的根因),`launchctl kickstart -k` 重启 daemon 后下一注入即 `injected payload v0.8.1 (upgrade from 0.8.0)`,ZCode 零重启(0.2.0 起第二十四度);验收按收口口径:活页面 DOM 断言 version/全模块 + jump 直调与键盘双路径。
- **真 bug ①:wb 模块漏挂代际哨兵**(v0.5 哨兵改造整漏 workbench,见事实 13 修正):修 boot.js 三处——wb keydown、`wbScheduleHarvest`(MutationObserver×2 + resize + timeline scroll 四入口共用)、`wbPlaceTrigger` 900ms tick,全部补 `zpStale()`。修后 unmount→boot 遗留的同版本旧副本彻底哑化,v04 Alt 断言不再被 capture 阶段的旧副本拆台。取证探针存证 `app/evidence/v08-suite-modern/probe-wb-dup.mjs`(gen=118 时 pulse=true 而 jumps 不动的「多代拆台」活体证据)。
- **真 bug ②(未修,降级为台账):v04 套件合成 Escape 自中断驱动工具调用**——03:08 批量跑套件时 v04 第 5 段向 document 派发合成 ESC,触发宿主渲染层「中断工具调用」快捷键,把驱动套件的 bash 调用当场杀掉(log 停在第 8 项,v043 未跑),事实 15 的模式原样再现一次。修法:改用 body 外点 pointerdown 关闭 outline(payload 本就有外点关闭路径,行为等价),全套件自此无合成按键地雷(tools/ 里仅剩 probe 类手动工具带合成 ESC,不在回归路径)。
- **断言现代化四处**:v02「LS 'none'」→ 读真源双键 `__zprism-theme-scopes`(v0.3 起 legacy 单键仅在双 scope 一致时镜像);v02/v03「panel 4 钮/2 行/8 钮」→ 结构不变式(`.zp-th[data-scope]` 数 = 2×(themes.length+1),主题 scope 行 = 2,panel 允许更多非主题行);v04 Alt jump → 派发前滚顶预处理(长会话虚拟化把早期 turn 卸载出 DOM,jump 的 40-hop 滚动搜索翻不过数小时会话,给断言一个目标可达环境);v04 trigger 停靠 → 4×950ms 轮询(一次性读数会读到布局瞬态,与「HUD 行断言必须轮询」同族)。
- **v043 navigator 融合 4 条的环境漂移**:2+ turns 后宿主 navigator 渲染 labeled dot(aria「跳转到第 N 条问题」,计数恰与 registry 匹配),`wbNavLabels` 取第一个带 labeled 的 navigator → 真实 nav 无视 DOM 顺序抢在合成 fixture 之前(事实 9「dot 懒渲染不可依赖」的镜像面:dot 也会**出现**)。修法:fixture 挂载期间把真实 navigator 的 `data-testid` **暂存摘除**(`window.__zpSavedNav`),section 10 还原并断言零残留;第 9 段「navigator removed」断言改环境自适应(nav copy 期望 = 真实供给数而非恒 0)。探针存证 `probe-nav-pos.mjs`(真实 nav 在 body 内、chain/labeledList 实录)。
- **套件结果(0.8.1 生产活实例,全部全绿)**:v02 **16/16**(历史首次,此前基线恒 14/16)、v03 **24/24**(历史首次,此前 22/24)、v04 **18/18**、v043 **26/26**、v044 **15/15**;v05/v06/v07 未复跑——0.8.1 改动仅 3 处 `zpStale()`(只哑「比当前更老的副本」,与这三套的 unmount 清扫断言方向一致,不构成新 fail 面),0.8.0 验收轮(同日 02:05)已全过。
- **测试坑(带教训)**:①合成 Escape 自中断再现——事实 15 不是孤例,凡「测试驱动着活实例」就成立,新套件一律纯鼠标事件;②长会话(数小时/多 turn)改变宿主虚拟化窗口与 navigator 渲染态,凌晨写的断言下午就漂——套件要么给预处理(滚顶)要么环境自适应(期望=真实供给);③「first-match」型查询(testid 选择器组)想钉死 fixture,抢 DOM 顺序不可靠,摘宿主属性 + 还原才是确定性方案;④编辑工具报「成功」不等于落盘——第 8 段 Edit 一度假成功,复跑才发现,文件改动以 grep 磁盘复核为准(全局纪律的又一实例);⑤daemon 运行中改 payload/daemon 源码一律要 kickstart(`BOOT_SOURCE` 顶层一次性读盘),靠 60s tick 等「自动重注」会白等。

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

## 验证记录(v0.9.0 MCP iframe 侧注入,2026-11-27,生产活实例)

- **热升级 0.8.1→0.9.0**:`launchctl kickstart -k` 重载 daemon,ZCode 零重启(0.2.0 起第二十五度);日志 `injected payload v0.9.0 … (upgrade from 0.8.1)` 与 `injected sandbox v0.9.0 into target …` 相隔 43ms 自动完成。
- **活体官方 MCP App (`Typst`) 验证**:
  - 探明 `typst-workbench` 运行在 `zcode-sandbox://shell-<64hex>/instance/<sbId>/` (`type:"webview"`) → 内嵌 `zcode-sandbox://plugin-<64hex>/instance/<sbId>/index.html` (`type:"iframe"`);宿主页与沙盒内独立 WS 均可直连。
  - **daemon 活体自动同步实测**(非手动 `apply`):主页面切换作用域预设时,daemon 800ms 轮询自动推送到 `Typst` iframe:`prism → forest` 615ms(`#101713` + `#34d399`),`forest → ember` 722ms(`#191411` + `#f59e0b`),`ember → prism` 821ms(`#161616` + `#2dd4bf`);压过 `Typst` 原生硬编码 `--z-accent: #60a5fa` 与 `--z-agent: #b39dfa`。截图存证 `app/evidence/v09-mcp-iframe/logs/v09-live-{forest,ember,restored}.png`(双面板底色完全一致)。
- **离线套件**:`sandbox-test.mjs` **28/28**(target 过滤/静态接线/sandbox.js VM 清洗+幂等/headless Chrome 跨源 OOPIF 主题切换+`--zprism-sync` 观察器唤醒+reload 持久脚本+卸载零残留)、`omni-gateway-test.mjs` **71/71**、`thought-gateway-test.mjs` **62/62**(version 断言放宽为 `>= 0.8.0`)、`omni-viewer-test.mjs` **21/21**。
- **活实例套件**:`uitest-v09.mjs` **8/8**;`uitest-v02` **16/16**、`v03` **24/24**、`v044` **15/15**、`v05` **24/24**、`v06` **23/23**(顺手暴露并修复 `daemon.mjs` 常量插入位置破坏 `uitest-v06` 正则提取的回归)、`v07` **15/15**、`v08` **13/13** 全绿;`uitest-v04` 9/18 与 `v043` 20/26 因测试时ZCode 切在空新建任务页(`turns=0`,无 `[data-testid="conversation"]`),其中 `v043` 合成折叠项 1–20 全过。
- **已知限制**:①沙盒打开后从 HUD 切预设依赖 daemon `800ms` 轮询(首次挂载则由 `Target.setDiscoverTargets` ~60ms 触发);②未对 MCP iframe 注入 Omni 路径高亮与代码块折叠(按设计刻意避免干扰交互式组件与 `connect-src 'none'` CSP);③`browser-webview` 与外站页面刻意排除。

## 验证记录(v0.9.1 relaunch 防误杀三重门,2026-12-01,生产活实例)

- **事故定性(三次 TERM 误杀,全部 prism 所为)**:11-30 18:52 UTC 杀 99383(26.5h 稳定实例)、18:53 未遂(25s 未退 abort)、12-01 19:45 UTC 杀 20043(宿主日志 `app-quit … count=3` 三个并行任务中断)。根因链:`tick()` 每 3s 同步 `execSync('lsof -p')`(实测 1.2–1.4s 冻结事件循环)→ 与上一 tick 在飞的 `isCdpAlive`(2s 超时)互相踩踏出假超时 → `discoverPort()` 返回 null → 超过 grace/portFileFresh 即 `handleUnflaggedApp` → optIn=true 直接 TERM。误杀签名:`injected.size>0` 时打 `app gone; detaching`;无重入锁的并发 tick 同毫秒双 `injected payload`。
- **修复 = 三重门**:①确认制 `confirmedCdp`(pid→lstart,应答过 CDP 或本 daemon 拉起即武装,之后探针失败只记 `holding`,永不 TERM 同进程——flag 是 spawn 期属性;lstart 复核防 pid 复用);②两级耐心探针(3s→6s)+未确认实例连续错过 3 次才 condemning;③`relaunchWithCdp` TERM 前最终守卫(端口文件端点此刻有活应答即 abort)。另:全部 `execSync` 改异步 `pexec`,`detectApp` 缓存 30s(signal-0 廉价探活),主循环 `ticking` 串行锁。
- **隔离回归 `app/tools/relaunch-guard-test.mjs` 12/12**:S1 事故复现(确认 flagged+端点拖 8s→45s 零 TERM 只记 holding);S2 原功能保留(真 unflagged+陈旧死端口文件→连续错过仍温和重启并武装新实例)。mock 隔离,零真实 ZCode 接触。
- **热升级 0.9.0→0.9.1**:kickstart 零重启(0.2.0 起第二十六度),4 秒内 `app `<zcode_pid>` confirmed flagged; relaunch guard armed`,pushData 无缝续推。payload 不动(0.9.0)。
- **新事实**:①`execSync('lsof -p <electron 主进程>')` 在本机实测 1.2–1.4s/次,加 `-n -P` 无改善(lsof 固有开销),同步调用等于每 tick 冻结事件循环;②误杀面在「已注入态」照样发生——冷却文件/退避只挡重试,不挡首次误判(12-01 三连击都在 injected>0 态);③「带调试口但 PPID=1 的 ZCode 实例」= app 自身 relaunch 形态(13:36 用户在更新弹窗点「退出并安装 4.1.2」,安装失败 OSStatus -60006,app 以原 argv 自行重启,flag 保留)——不是 daemon 拉起,勿据此判归属;归属判据仍是 userData 文件持有;④mock 实例扫描可用 `process.title='ZCode'`(ps comm 列认 title;ucomm 仍是 node);⑤mock DevTools HTTP handler 必须挂 `res.on('error')` 吞探针 abort。

## 验证记录(v0.9.3 技术债 6 收口:persist-script 代际蒸发 + document-start 死锁,2026-12-01,生产活实例)

- **起因 = 技术债 6(persist-script identifier 随 daemon 进程蒸发)**:长期修法立账时写的是「daemon 启动时无条件重注册」。实施中顺藤摸出一个更大的潜伏真 bug(见事实 24):boot.js 以 persist-script 注册后从未在新 document 自挂载成功过——顶层主题观察器 `observe(document.documentElement)` 在 document-start 即抛(null 非 Node),Chromium 静默吞异常,历次 reload 的「恢复」全是 daemon 3s poll 活体 eval 兜底。定位链:persist-orphan 离线套件首跑 reload 后 payload 缺席 → error 捕获 persist-script 抓到 TypeError → `MutationObserver.observe` monkey-patch 记栈实锤顶层 522 行。
- **修复双层**:①boot.js 外层 `zpBootMain` wrapper 全量 defer 到 `DOMContentLoaded`(loading 态;活体 eval 就绪文档立即执行;同 document 多脚本保持注册顺序),守卫对齐 sandbox.js(同版本 touch;异版本 `zpSweepStale()` 清扫后全新 boot,孤儿不再把旧版本活体留给 poll 治愈),`ZP_GEN` 挪至挂载期分配(顶层分配会静音先注册代的挂载),bump 0.9.3;②daemon `attachToPages`/`attachToSandboxes` 对「fresh 进程 + live 已同版本」目标无条件 claim 自己的 persist-script(`claimed persist-script vX … (no prior identifier; live mount already current)`),本代 identifier 不再蒸发,未来升级可 remove。
- **热升级 0.9.2→0.9.3**:kickstart 零重启(0.2.0 起第二十七度),`injected payload v0.9.3 (upgrade from 0.9.2)`;活页验收探针(`probe-v093-accept.mjs`)10/10(版本/全模块/GL 试管/wb 停靠/omni meta 含 wsRoot 不透 token)。
- **claim 路径活体实锤**:二次 kickstart(同版本)日志精确一条 `claimed persist-script v0.9.3 on target 56F9… (no prior identifier; live mount already current)`,零 `injected payload` 行,12s 窗与后续全部套件期间零重复——每 target 每进程恰一次。
- **离线套件**:新增 `persist-orphan-test.mjs` **39/39**(静态契约 + headless Chrome 五场景:孤儿挂旧版→新代清扫重 boot(gen 1→2)、同版本双脚本幂等 touch(gen 恒 1)、活体 eval 跨旧挂载清扫、同版本 eval 不重 boot、document-start 零异常 + persist-script 自挂载(gen 1));`sandbox-test` 29/29、`omni-gateway-test` 71/71、`thought-gateway-test` 65/65、`omni-viewer-test` 21/21(首跑 `dur:null` 为解码时序偶发,复跑全绿;该套件不加载 boot.js,与改动无关)、`window-filter-test` 20/20(首跑 windowKind 守卫项竞态偶发,复跑全绿,手工复现拒绝路径各时序均正确)、`relaunch-guard-test` 12/12。
- **活体套件**:v02 **16/16**、v03 **24/24**、v044 **15/15**、v05 **24/24**、v06 **25/25**、v07 **15/15**、v08 **13/13**;v04 9/18 与 v043 中断为宿主空新建任务页(`turns=0`,与 0.9.0 验收轮同因,v04 断言全在 turns 依赖项;非本轮回归);v09 需开着的 MCP/Gen-UI 面板,本轮无沙盒 target 未跑(sandbox claim 分支与 pages 同构,代码路径由 sandbox-test 覆盖)。
- **v03 环境自适应改造**:两条作用域断言与收尾还原原硬编码 `prism/prism`——本轮活页实际是 forest/forest,首跑不仅 2 条 fail,收尾还把用户主题**归一成 prism**(硬编码还原的环境污染实证);改为开场捕获真实 scopes、断言对比真实态、收尾还原真实态(legacy 单键镜像规则随动)。此后 profile 主题以套件跑时真实态为准,本轮结束态 prism/prism(如实记录:首跑已归一)。
- **测试坑(带教训)**:①`--headless=new` 的 persist-script 异常零表面,定位必须前置 error 捕获脚本 + 观察目标 API 的 monkey-patch 记栈,别靠猜;②顶层「纯声明」审查不能只 grep `document.body`——`documentElement` 在 document-start 同样为 null(本次真凶),凡是顶层执行的 `observe/appendChild/querySelector` 全是雷;③多脚本 defer 化后 `ZP_GEN` 类「eval 期全局」必须挪到挂载期,否则先注册代被后注册代顶层 bump 静音(设计 gen 语义时按「同 document 多代共存」推演);④uitest 截图目录 `/tmp/zprism-it*/logs` 套件不自建,新机器首跑先 mkdir;⑤部分 uitest(v02–v08)要 `ZPRISM_TEST_PORT` 环境变量,v09 自动发现——口径不一,复跑前先看套件头注释。
- **夹具泄漏事故(用户截图实证)与套件加固**:v043 在空新建页环境跑时,8 段的植入 eval **先暂存真实 navigator 的 testid(`data-zp-saved-nav`)再判 `turns()==0` 提前返回**——暂存态泄漏;9 段对未植入的 `#zp-wb-testnav` 空引用抛错 → 套件崩在 207 行,**10 段收尾清扫全没跑**,合成折叠夹具(`#zp-wb-testblock`,80 行 `const x0…` + fold bar + 折叠态)留在活会话时间线上。处置:专用清理探针 `probe-wb43-cleanup.mjs`(幂等:摘夹具/还原暂存 testid/按 wbSig 同算法重算签名从 LS `__zprism-wb-foldmemo` 剪除——本轮签名本就不在库里,套件流程后段展开态收尾已自清)一跑 CLEAN + 截图确认;加固:v04/v043 新增 1.5 段**预清扫**(幂等,崩套残留下次跑自愈),v043 8 段改「先判空再暂存」、9 段空引用防护。复跑:v043 **27/27**、v04 **19/19**(各 +1 预清扫项,历史基线 26/18 相应 +1)全绿,收尾后探针复核 CLEAN,活页验收探针 10/10。教训:**套件夹具的植入 eval 必须「判空在前、暂存在后」且对未植入路径空引用防护——eval 抛错会跳过一切收尾;预清扫是崩套残留的唯一可靠自愈位**。

## 验证记录(v0.10.0–v0.10.2 外部参考吸收计划三期闭环,2026-12-01/02)

- **设计真源与闭环决策**:见 [docs/absorption-plan-zcode-statusbar.md](docs/absorption-plan-zcode-statusbar.md)(状态 `Completed`:Phase 1–3 已全量交付并热升级验收,Phase 4 原生扩展壳 Spike 拍板延后为备忘预案,仅当官方释放封堵 `--remote-debugging-port=0` 信号时再另行立项)。
- **Phase 1(`v0.10.0`,`c97630e`)— 数据面加固 + 真实速率/TTFT/子代理遥测**:
  - `app/data.mjs`:只读 SQLite 句柄空闲 60s 自动 `close()` 防堵 WAL checkpoint + `closeUsageDb()` 退出收尾;WAL `dbStamp()` + `(dbPath, max(rowid))` 水位缓存;v2 `config.json` `mtime`/`size` 热重载 + `monitor`/`mcp` 按凭据指纹 401/403 独立冻结/解冻;`fetchSpeed()`(排除非主轮、OLS `< 2.0 ms/token` 首块即落章判定、加权均速 `Σoutput / (Σgen_ms/1000)`、递归 `session.parent_id` 子代理聚合,同步对齐 `fetchContext()` 的 `output_tokens` 口径,见事实 25)。
  - `app/daemon.mjs` & `app/payload/boot.js`:3s `tick()` 检测 `dbStamp()` 局部推送(`pushLocalData`,2.5s 节流、零远程 HTTP、`localDataSig()` 去重);HUD 单行 `#zp-speed`(无样本零高度)与上下文试管 Popover 速率/子代理拆解(打开态实时刷新),暴露 `getSpeed()`/`setSpeed()`。
  - 验证:热升级 `0.9.3 → 0.10.0`(第二十八度零重启),新增 `data-plane-test` 28/28、`uitest-v10` 8/8 与 7 套离线 + 活体回归全绿(`v04` 17/19 为 1 轮次会话跳过跨轮跳转,`v09` 无沙盒 target 跳过)。
- **Phase 2(`v0.10.1`,`2efab69`)— 同源只读重置卡 + 本地峰谷倍率徽标**:
  - `app/data.mjs`:只读 `fetchResetStatus()`(见事实 26,2min TTL + 指数退避 + 401/403 指纹冻结 + fail-closed);纯本地 `DEFAULT_PEAK_RULES` / `isPeakTime()` / `resolvePeakMultiplier()`(工作日 14:00–18:00 `Asia/Shanghai`,最长前缀大小写不敏感匹配,可选 `peakBadge`/`peakBadgeRules` 覆盖)。
  - `app/payload/boot.js` & `app/daemon.mjs`:HUD 按周期挂 `#zp-reset-5h` / `#zp-reset-week`(缺行回退 `RESET` 行,无卡零渲染)+ `getReset()`/`setReset()`;模型选择器 `[data-testid="composer-model-panel"]` 注入主题自适应 `[data-zprism-peak]` 胶囊 + `peak.{configure,state,scan,resolve}` API;同步清扫 `#zprism-peak-style`/`[data-zprism-peak]`。
  - 验证:热升级 `0.10.0 → 0.10.1`(第二十九度零重启,真实接口返回 `reset=3` 挂于 `WEEK` 行);8 套离线(`data-plane-test` 扩至 52/52)全绿;活体 `uitest-v10` **17/17** + `v02`–`v08` 全套回归全绿(`v09` 无沙盒 target 跳过)。
- **Phase 3(`v0.10.2`,`ae34d71`)— 静态一致性棘轮 + 双 Job CI 门禁**:
  - 新增 `app/tools/static-ratchet-test.mjs`(44/44)与 `app/tools/ratchet-baseline.json`:四重静态/VM 门禁——①`daemon.mjs` `UNMOUNT_SNIPPET..PORT_FILE` 与 `SANDBOX_UNMOUNT_SNIPPET` 边界 + `PRISM_VERSION`/`SANDBOX_VERSION` SemVer 校验;②`boot.js` 顶层 ID(12)/`[data-zprism-owned]`(4)/宿主属性(6)/CSS Highlights(2)/`--zprism-sync`/Shadow DOM 与 `sandbox.js` 卸载 100% 闭合且 `UNMOUNT_SNIPPET`↔`zpSweepStale()` 严格对称;③`boot.js`/`sandbox.js` document-start 顶层纯声明静态+`node:vm` 仿真;④色值精准棘轮(括号配平剥离 `var(--*, fallback)`,豁免 `THEMES`/`:root` token,基线 `boot.js` 28、`sandbox.js` 0、`omni-workbench.mjs` 133,超基线 FAIL、低于基线 PASS+tighten HINT、`--update-baseline` 收紧)。
  - 顺手闭合卸载缺口(`UNMOUNT_SNIPPET` 与 `zpSweepStale()` 同步补 `document.documentElement.removeAttribute('data-zprism')`)并将 `detectApp()` 由 BSD `ps -axo` 改 POSIX `ps -eo` 兼容 Linux CI。
  - 新增 `app/tools/find-chrome.mjs`(跨平台探测 + Linux `--no-sandbox`/`--disable-dev-shm-usage`/`--disable-gpu` + `CI=true` 禁止静默 SKIP),接入 `sandbox-test`/`window-filter-test`/`persist-orphan-test`/`omni-viewer-test`;`.github/workflows/ci.yml` 拆为 `linux-fast`(`ubuntu-latest` 语法 + 7 套)与 `macos-guard`(`macos-latest` `relaunch-guard-test`)。
  - 验证:语法检查通过;9 套离线套件 `CI=true` 零 SKIP 实跑全绿(合计 **353/353**:`static-ratchet` 44、`data-plane` 52、`omni-gateway` 71、`thought-gateway` 65、`sandbox` 29、`window-filter` 20、`persist-orphan` 39、`relaunch-guard` 12、`omni-viewer` 21);生产热升级 `0.10.1 → 0.10.2`(第三十度零重启,活体 ZCode `<zcode_pid>` 零重启)与 `probe-v093-accept` 10/10、`uitest-v10` 17/17 全绿(见 CHANGELOG `0.10.2`)。

## 验证记录(v0.11.1–v0.13.0 追补 + 2026-12-02 清点轮)

- **v0.11.1**(2026-12-02):活体 CDP 探针实锤 outline 串台根因(`v4-session-title` 节点存在但渲染为空 → 全会话 key 同 `''` → `wbTurns` 跨会话永不清空,`data-row-id` 每会话独立复用小整数被 `wbTurns.has(id)` 拦下);修复后 `session-follow` **26/26**(新增 5 条 outline 跟随断言,判别回退验证:还原旧 title-text identity 恰 2 FAIL);离线 10 套 407/407;活体热升级 0.11.0→0.11.1(第三十二度)。
- **v0.12.1–0.12.3**(2026-12-02):HUD 双语/配额计数/珠子交付;离线 10 套 406/406;活体热升级三连 kickstart(第三十三/三十四/三十五度),probe 实测珠子 viewport 内透明度 0.55;probe-hud-pebble 首跑抓到静置 0.32 不可见 → 透明度下限 + 提示动画;用户验收通过。
- **v0.12.4**(2026-12-02):配额行跳转裁撤;活体 `uitest-v03` 24/24(§8 无跳转反转断言)+ `probe-v093-accept` 10/10;热升级第三十六度。
- **v0.12.5**(2026-12-02):活体 z 全景定值(probe-layer-z:宿主内容/装饰层 `z=10/20` → prism 普通档 40-42 → radix 弹层 `z=50` → 宿主浮层级 `z=9999`);离线 12 套 443/443;热升级第三十七度(daemon `<daemon_pid>`,宿主 `<zcode_pid>` 不变);`probe-v093-accept` 10/10 + `uitest-v10` 17/17。
- **v0.12.6**(2026-12-02):data-plane §11 六断言(71/71)+ `uitest-v03` 24→26(推送跟随 + 非 https 忽略);热升级第三十八度(daemon 05:23 kickstart,日志 `claimed persist-script v0.12.6`)。
- **v0.13.0 + 清点轮**(2026-12-02,本会话):离线 12 套实跑 **457/457** 全绿(明细见「一句话现状」;验证口径 = 12/12 exit 0 + 逐一读到套件汇总行 N pass 0 fail);v0.13.0 数据面 daemon 侧 kickstart 刷新上线(payload 版本不变 0.12.6 无重注入,日志 `usage fetched in 22ms` + `pushData: quota=true reset=4 usage=true ctx[…=50K] targets=1`);`probe-v093-accept` **10/10**(版本 0.12.6/DOM 挂载/gen=99/GL 试管/wb 停靠/omni+thought 样式/主题响应/meta baseUrl/token 不漏/wsRoot)。文档追补:CHANGELOG 补记 0.12.3 条目(提交体素材回填),README 双语 + CITATION 版本口径对齐 0.13.0,本节与头部/现状/交付物树同步。

## 下一步(按优先级)

0. ~~遗产套件断言现代化~~已于 v0.8.1 清账(技术债 1);~~v06 stub 网关污染路径~~已清账(技术债 2,2026-12-01);~~技术债 6(daemon 启动重注册 persist-script)~~已清账(v0.9.3,2026-12-01,并顺带根治 document-start 挂载死锁);~~外部参考吸收计划主线三期(Phase 1–3)~~已于 `v0.10.0`–`v0.10.2`(2026-12-01/02)全部闭环归档(含静态一致性棘轮 44/44 与双 Job CI,详见 [docs/absorption-plan-zcode-statusbar.md](docs/absorption-plan-zcode-statusbar.md))。当前无阻断项;后续小修优先级建议:技术债 3(v05 clipboard 偶发抖动,若再复现改轮询重试)或技术债 4(真实浅色环境眼验光学试管 DAY 配色)。
1. ~~Omni 检视台~~已于 v0.5.7 交付(底座+原生查看器),**检视台深化**已于 v0.8.0 交付(视频逐帧/A-B 循环/抓帧、音频波形/scrub/打点、字体样张、HTML 沙盒预览、workspace 相对路径解析 = `session.directory` 直读)。剩余按需排期:上游还有表格深排(过滤/排序/分页)、mermaid 矢量镜、图片 pan-zoom/背景切换未移植;逐帧步进按 30fps 假设,若上游有逐帧元数据通道可对齐。
2. ~~思考转译(沉浸/双语)~~已于 v0.6.3 以「思考字幕」形态交付(宿主思考是流式临时块,静态转译不可照搬——见事实 19)。深化按需排期:展开思考块的全文翻译(closed 不挂载,需展开后分块转译)、思考存档(段终保留双语存档供回看)、OS 系统代理检测(gtx 不可达地区)、工具摘要/会话标题翻译(上游有,未移植)。~~推理滑块~~已于 v0.4.4 以「原生滑块桥接」形态交付(宿主面板自带滑块,prism 只做 HUD 行 + API,不重复造 UI);工作台增强四子项已于 v0.4.1 交付;加固三小项(签名持久化/阈值可调/aria 融合)已于 v0.4.3 交付。
3. ~~试管美化~~已于 v0.7.2 以「光学试管」形态交付(净室重写上游 optical water vial 机制:自研 shader + 16 节点浅水波,品牌色阈值液色,戳水交互,settle 泊车,CSS 降级)。深化按需排期:上游还有指针倾斜/下落光滴/内壁润湿三件物理修饰未移植(22px 小尺寸下收益存疑);悬停切片图例(逐项拆解在管身上标注)。
4. ~~MCP iframe 侧注入(独立 target)~~已于 v0.9.0 交付(覆盖 `zcode-sandbox://plugin-*` MCP Apps / Gen UI / Extension Views 主题同步)。按需深化:将「新建沙盒打开」与「HUD 切主题」合入更紧的事件通知、以及针对历史 Gen UI 会话做一轮活体卡片验收截图。
5. **战略备忘预案(Phase 4:ZCode 4.0 原生扩展壳 Spike)**:已拍板延后([docs/absorption-plan-zcode-statusbar.md](docs/absorption-plan-zcode-statusbar.md) §Phase 4),仅当官方释放封堵 `--remote-debugging-port=0` 信号或明确需要零 CDP 只读降级入口时再另立项,评估 `.zcode-plugin/plugin.json`(`nav.primary` / `sidePane.launcher` + `ui://` 沙箱页)承载 Omni 入口与配额/速率面板的 Go/No-Go。
6. 上游对齐观察:官方更新若动 `DevToolsActivePort`/renderer 路径/`v4-composer` testid/`diffs-container` 结构/`composer-model-panel` 结构,probe 一轮即知;优雅降级与静态棘轮已兜底。
7. 观察窗:优雅降级 fail 路径(3 连败挂起)上线后未活体触发过,日志出现 `backing off`/`suspending` 即为生效(11-26 复查仍零触发)。
8. **zai 腿实证**(v0.13.0 遗留,待外部条件):REGION_FAMILIES 的 zai 家族(monitor origin `https://z.ai`、header 同形性)系按 host app.asar `ZAI_*` 业务域常量模式实现 + 桩断言,待首个 entitled zai 账号活体回验;`ZPRISM_REGION=zai` 可单腿强制实测(拿到账号后 `prismctl pause && resume` 前设 env 即可),错了由既有 401/403 指纹冻结 fail-closed,不影响 bigmodel 腿。

## 技术债(2026-11-27 随 v0.7.2 交付立账;v0.8.0/v0.8.1 增补)

1. ~~**遗产套件断言现代化**~~ **已于 v0.8.1 清账**(2026-11-27):v02/v03 panel 断言改结构不变式(读真源双键、scope×(themes+1) 动态计数),v04 合成 Escape 改外点关闭 + Alt jump 滚顶预处理 + trigger 轮询,v043 navigator fixture 改 testid 暂存/还原 + 环境自适应断言。v02 16/16、v03 24/24、v04 18/18、v043 26/26 全绿,后续回归不再需要 payload A/B 归因。过程中挖出并修复 wb 模块漏挂代际哨兵的真 bug(见事实 13 修正);遗留低危:`effortRowSync` 等幂等写路径仍只有版本哨兵,不拆台,暂不动。
2. ~~**v06 stub 网关污染路径**~~ **已清账**(2026-12-01):交叉核对 `v07` 同期日志(`uitest-v05.{063,072}.log` + `uitest-v06.{063,072}.log`)与全仓 grep 实证根因 = `daemon.mjs` `attachToPages()` 稳态每 3s 无条件执行 `omniPushExpr()`(覆写内存 `omniMeta` 与 `LS['__zprism-omni-meta']`),在 daemon 未 pause 时 3s 内必然截胡 stub 网关(v05 测试端口 `60492`/`59080` 被覆写回生产端口 `60193`/`57116`,v06 ~20s 运行窗内全部转打真实 gtx/GLM 致 `gw 0→0`、`glmCalls=0`、`dead gateway fails=0`);并顺带修掉 `uitest-v06` 先 `thought.set` 再读 `saved` 的时序 bug 及测试假译文写入生产 `__zprism-thought-cache` 后未还原问题。修复:①`daemon.mjs` `attachToPages` 改为仅首次 attach/重注/`hasOmniMeta===false` 时推 `setData`/`omniPushExpr`(60s `pushData` 照旧),并在 `attachToPages`/`pushData`/`pollSandboxTheme` 中尊重带 TTL 的内存级页面测试租约 `window.__zprismTestLease`(崩溃自动过期,零重启 daemon、不蒸发 persist-script);②`uitest-v06`/`v05`/`v08` 开场申领租约 + 快照生产 LS + `finally` 无损还原,`v06` 以单次原子 eval 完成 `UNMOUNT` + stub meta/空缓存隔离 + `BOOT` 并新增 meta 钉死与零残留断言。验证(`daemon` 全程活跃 `paused=false`,kickstart 重载后):`thought-gateway-test` 65/65、`omni-gateway-test` 71/71、`sandbox-test` 28/28、`uitest-v06` 25/25、`uitest-v05` 24/24、`uitest-v08` 13/13 全绿,跑完活页 `meta.baseUrl`/`wsRoot`/`thought` 偏好零残留还原。
3. **v05 clipboard 偶发抖动族**:技术债 2 已根治原「LS meta cache survived」被活跃 daemon 3s 覆写的同源漂移;剩余「menu 复制路径→clipboard captured」如再偶发抖动,可改为轮询重试。
4. **光学试管深化**(按需):见下一步 3;浅色作用域光学视觉未眼验(宿主强制暗色挡住截图,`html.dark` flag 机制已断言覆盖),待真实浅色环境看 DAY 配色路径。
5. **合成 context-loss 恢复不可离线验证**:Chromium 152 上 `WEBGL_lose_context` 丢弃后 `restoreContext()` 无效(`isContextLost` 恒 true、restored 事件永不触发,探针存证 `app/evidence/v07-optical-vial/logs/`);真实 GPU 损失的恢复 handler 保留,只能活体观察——若生产出现试管永久 CSS 态,优先怀疑真实 context loss 后恢复路径未走通。
6. ~~**(v0.8.0 增补)persist-script identifier 随 daemon 进程蒸发**~~ **已清账(v0.9.3,2026-12-01)**:daemon `attachToPages`/`attachToSandboxes` 对 fresh 进程遇到的同版本已挂载 target 无条件 claim 自己的 persist-script(每 target 每进程恰一次,日志 `claimed persist-script vX …`),本代 identifier 不再蒸发;boot.js 同步根治 document-start 挂载死锁(事实 24)——payload 全量 defer 到 DOMContentLoaded,异版本孤儿由新代 `zpSweepStale()` 在挂载期清扫,不再依赖 daemon poll 自愈。验收:同版本二次 kickstart 恰一条 claim、离线 `persist-orphan-test` 39/39、活页 10/10。遗留低危:旧代(≤0.9.2)孤儿脚本在 CDP 里不可枚举永存,但 defer 化的新代脚本已使其要么 document-start 即死(旧代顶层 DOM 依赖)、要么被挂载期清扫,功能无害;同代多脚本在同 document 各多一次 touch no-op。
7. **(v0.8.0 增补)检视台媒体面无活体媒体夹具**:生产会话里真要开 mkv/avi 等宿主解不了的容器,面板仍只有下载提示(与 v0.5 相同);headless 套件用自录 webm 覆盖了可解容器路径,不可解容器路径(错误态 UI)仅离线断言过 error hint 文案。
8. **(v0.8.1 增补)长会话对套件环境的渗透**:本会话跨 10+ 小时/2+ turns 后,宿主虚拟化窗口、navigator dot 渲染态都会漂移,v04/v043 的断言已做预处理与环境自适应,但新写的活实例套件要把「会话可能很长」当默认环境设计(滚顶预处理、期望=真实供给),不能假设凌晨校准时的短会话形态。

## 建议技能

- `systematic-debugging`:官方更新后选择器漂移、注入失效、端口文件行为变化;
- `qa` / 无头截图配方:注入效果回归(截图对比三主题);
- `handoff`:下阶段收尾再写。

## 环境快照

- macOS 27.2 arm64,ZCode.app 4.0.0.10870(Electron 44.7.0 / Chromium 152),Node v24.19.0(nvm),launchd gui 域。
- launchd label `dev.acfufu.zcode-prism`,plist `~/Library/LaunchAgents/`,日志 `~/Library/Logs/zcode-prism.log`,状态 `~/Library/Application Support/zcode-prism/state.json`。
- 端口 9222 被本机 Chrome 占;测试一律 port=0 随机。
- 配方与坑的持久版:memory `zcode-desktop-cdp-injection-recipe.md`(~/.zcode/cli/memories/projects/zcode-ec21357791d34cad/memory/,已更新 11-25 新事实)。
