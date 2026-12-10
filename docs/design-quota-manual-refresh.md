# 设计方案:配额手动刷新 + 按需同步

> 状态:**已实现**(2026-12-04;实现落地记录见 §6)。本文档是唯一实现真源。

## 0. 背景与动机

用户观察到 PRISM 的额度显示(5小时/每周/MCP 今日/重置卡)慢于官方界面,特别是手动使用重置卡之后。逆向官方 ZCode 4.0.0.10870(`app.asar`)与上游 `reference/obsidian-prism`(GPL 只读,纯机制借鉴,零代码拷贝)后确认:

- **官方**:事件驱动 + 请求级去重 + 60s 新鲜度。`useUsageEntitlement` hook 无定时器,只在面板挂载 / 弹层打开 / 账号指纹变更 / 手动刷新按钮(force 语义)时拉取;`yyt = 6e4`(60s)为 access 新鲜度窗口;失败退避表 `[30s, 60s, 120s, 300s]`;请求超时 20s;加载成功头部 pill ✓ 闪 1s。重置卡 coordinator 唯一周期轮询 5min 且仅前台可见时跑;请求去重 TTL 1.5s;自带 `invalidateBalanceCache` force 参数。
- **上游 obsidian-prism**:纯按需拉取,daemon 0 idle CPU。UI 层 `refreshLiveTelemetrySnapshot(force, opts)` 冷却矩阵:常规 45s TTL、失败 15s 冷却、in-flight pending 复用、**手动刷新按钮 5s 节流 + force 全链穿透**、切 tab 20s 节流;store 层 `refreshQuota` 60s TTL;窗口失焦立即停表。
- **PRISM 现状**:daemon 每 5min 无条件轮询(`CFG.quotaMs`,app/daemon.mjs:43)+ 60s pushData 推送;`fetchResetStatus` 另有 120s TTL(data.mjs:630 `RESET_TTL_MS`)与失败指数退避(60s→10min);无任何手动刷新入口。

根因:官方面板打开即实时拉(60s 内才用缓存),PRISM 的 daemon 内存快照要等下一个 5min tick。

## 1. 已拍板决策(Q1–Q17)

| # | 维度 | 决定 |
| :-- | :--- | :--- |
| Q1 | 功能范围 | **B**:↻ 按钮 + 弹卡打开时 access 刷新(60s 新鲜度);不动 5min 后台保底轮询 |
| Q2 | 按钮位置 | **A**:弹卡标题行工具区,与 ⚙ 并列 |
| Q3 | 节流口径 | **A**:手动 5s 节流 + 失败 15s 冷却(上游验证值);in-flight 由 daemon `quotaFetching` 现有互斥兜底 |
| Q4 | force 范围 | **A**:仅远端(fetchQuota 的 monitor+MCP 并发无缓存层 + fetchResetStatus force);本地 SQLite 不重跑 |
| Q5/Q11 | UI 反馈 | **A(收窄)**:↻ 转圈 → ✓ 闪 1s → 恢复;失败轻状态提示(无弹窗);条形图靠既有 500ms width transition 自然滑动,**零新增色值**(不碰 boot.js 色值棘轮基线 23) |
| Q6 | access 新鲜度 | **A**:60s(官方 yyt 口径) |
| Q7 | 路由鉴权 | **A**:`POST /quota-refresh` 走 `/api/translate` 模式(全局 `_authed` 门后分发,query token 也收;`_readBody` 32KB cap;OPTIONS 预检已放行 POST + X-ZPrism-Token) |
| Q8/Q12 | 配置开关 | **A(维持)**:`quotaRefresh: 'on'/'off'` 字符串风格(同 unreadBadge,不踩 SECRET_KEY_RE);off = 隐藏按钮 + 禁 access 刷新;5 处改动(见 §3 步骤 6) |
| Q9 | force 层次 | **A**:`fetchResetStatus(force = false)` 加参,缓存语义留数据面模块内;daemon 透传 |
| Q10 | 排期 | **A**:本次交付,实现+离线测试+热升级;与 08d 子代理卡无文件冲突 |
| Q13 | 退避绕过 | **A**:force 同时绕 120s TTL **和** 失败退避 retryAt;401/403 指纹冻结(`checkAuthFreeze`)**不绕**,fail-closed 不变 |
| Q14 | paused 语义 | **A**:渲染层 `config.paused` 时直接隐藏按钮;provider 返回 `{ok, refreshed:false}` 兜底 |
| Q15 | 并发 | **A**:handler 不与 3s tick 加新互斥;共享状态竞态面已被现有互斥覆盖,重复 setData 渲染层幂等 |
| Q16 | access 触发点 | **A**:仅 `vialPopOpen`(08b:815);dock toggle 与 `__zpApi.open` 两入口天然覆盖;额度/趋势 tab 切换不触发 |
| Q17 | 测试范围 | **A**:4 套离线补断言;不加新活体套件,复用 uitest-v10 环境人工眼验三点 |

## 2. 关键实现事实(侦察已核实,带 file:line)

### 2.1 omni 网关(app/omni.mjs)

- POST 先例两模式:`/open-with` header-only 在全局门前(:581-587,handler `_openWith` :699);`/api/translate` 走全局 `_authed` 门后(:592-595,handler `_apiTranslate` :648-680,body `_readBody` :630-646,32KB cap→413)。**quota-refresh 走 translate 模式**。
- 所有 POST 路由必须插在 `req.method !== 'GET' && req.method !== 'HEAD'` 的 405 兜底**之前**(:596-598)。
- 鉴权:32B token `crypto.randomBytes(32)`(:451),常量时间比较 `tokenEquals`(:388);`_authed(req,url)` 收 `x-zprism-token` header 或 `?token=` query(:517-521);Host 钉死 :549-553;OPTIONS 预检已放行 POST + X-ZPrism-Token(:557-566),渲染层跨 fetch 零额外处理。
- daemon 构造点:`app/daemon.mjs:431` `new OmniGateway({ translate: translateOpts(), sessionProvider: sessionSnapshotProvider })`;gateway 实例总是构造,start/stop 随 `config.omniModule`(daemon.mjs:441-452)。
- **新增 POST 路由动 4 处**:`_handle` 路由匹配(:546-619)、类上加 handler 方法(照 `_apiTranslate` 含 disabled 403 先例 :649)、构造器加 provider 参数(null→403,照 sessionProvider 注释模式 :450-475/461)、daemon 构造点传闭包(:338)。

### 2.2 daemon(app/daemon.mjs)

- 常量边界:UNMOUNT_SNIPPET :87-105;PORT_FILE :106;**COOLDOWN_FILE :108**(新常量放它之后;后面还有 CUSTOM_CSS_FILE :109、SANDBOX_UNMOUNT_SNIPPET :110-114)。
- `refreshRemoteQuota(force = false)` :1077-1097:`lastQuota = await fetchQuota()`(:1084)、`lastReset = await fetchResetStatus()`(:1089)、`lastQuotaFetchAt = Date.now()`(:1093)、finally 释放互斥(:1095)。**守卫 :1078 `config.paused || suspended || quotaFetching` 对 force=true 同样生效**——paused/suspended 时静默 no-op,provider 必须显式表达。
- `pushData` :1099-1114;`deliverDataToPages(prelistedPages = null, watermark = null)` :1055-1071 可无参调用(自行 `listTargets(attachedPort)` :1056),对未注入页面跳过(:1058),每页 evalJson setData + omniPushExpr + configPushExpr(:1063-1067)。
- omni handler 不能直接调 daemon 模块作用域函数——**必须照 sessionProvider 模式在构造点(:338)注入闭包**(函数声明有提升,闭包引用无时序问题)。
- 互斥/时间戳声明 :229-230;启动 warmup 已有 forced 先例 `refreshRemoteQuota(true)`(:1235)。
- config 键进入:`CONFIG_DEFAULTS` :66;`loadConfigFile()` :67-72;bridge 消费 `consumeConfigBridge` :152-178(白名单校验→merge 写→`config = loadConfigFile()` :173→`applyConfigEffects` :145-149→ack+push :183-201)。`SECRET_KEY_RE = /apikey|secret|token|password/i`(config-bridge.mjs:25)——`quotaRefresh` 不踩。
- **推送通道现成**:新数据经 setData → `__zpApi.setData`(19-api.js:26)→ `vialRefreshOpenPop`(08b:1117-1124)自动重画开着的弹卡。↻ 回调只需 POST + 等推送,**渲染层零新数据通道**。

### 2.3 数据面(app/data.mjs)

- `fetchResetStatus()` 无参 :383;TTL 检查 **:405-408**(`_resetCache.at > 0 && failCount === 0 && now - at < RESET_TTL_MS`,TTL=120s :318);失败退避 :409-411(`retryAt > now` → null);缓存写 :457;凭据指纹切换重置缓存 :395-397。
- **加 force 的最小改动点 = :405 的条件**(Q13A:force 同时跳过 :405 TTL 与 :409 退避;`checkAuthFreeze` :400-403 保持)。
- `fetchQuota` :239-249 = `Promise.allSettled([fetchMonitorPool(), fetchMcpPool()])`(:242),**无缓存层**,force 无需穿透;限速完全在 daemon(`CFG.quotaMs` + `lastQuotaFetchAt`)。

### 2.4 渲染层弹卡(app/payload/src/08b-vial-pop.js)

- 工具区 CSS :88-105(zp-vc-tools/pillbtn/gearbtn);DOM 构建 `buildVialPopSkeleton` :685-813,标题行工具区 innerHTML **:709-712**(现有 `#zp-vc-vialtoggle`、`#zp-vc-gear`);refs 收集 :738-763;**事件绑定同函数内** :766-788(gear :775-778 → `spOpenNative()`)。新 ↻ 照 gear 模式:innerHTML 加钮 + refs + 同处 addEventListener。
- 打开入口 `vialPopOpen(anchorEl)` :883-907(:886 建骨架,:891 renderVialPop,:892 place);`vialPopClose` :909-919。toggle 闭包在 dock(08c-vial-dock.js:25-26);另一入口 `__zpApi` 的 `open` 成员调 `vialPopOpen`(19-api.js:152)。外点关闭用 document pointerdown(08-vial.js:382-400,**禁合成 Escape 铁律不变**)。
- **弹卡内新增按钮(innerHTML id)不触发静态棘轮**:棘轮正则只收集 `.id =` 赋值 / `setAttribute('id',…)`(static-ratchet-test.mjs:404);innerHTML 字符串里的 `id="zp-vc-…"` 不匹配,且随父容器 `#zprism-vial-pop` 整体清除(zpSweepStale 36 个顶层 ID 含 zprism-vial-pop,01-core-runtime.js:329-342)。**但新增 `setAttribute('data-zp-*')` 属性必须 UNMOUNT_SNIPPET + zpSweepStale 两处对称补齐**(:445-462 断言)——方案不新增任何 data-zp-* 属性,按钮状态用 class/内联样式表达。
- 渲染层调本地网关先例:GET `/session` `zpSessionPull`(09-session.js:168-227,:196-197 fetch + `X-ZPrism-Token` header);POST `/api/translate` `thPump`(12-thought.js:375-458,:389-394 query token + header 双带)。**token 来源**:`omniMeta = { baseUrl, token }`(11-omni.js:60),daemon 每 tick `omniPushExpr` 推送(daemon.mjs:469-477 → 11-omni.js:875-894),localStorage `__zprism-omni-meta` 缓存恢复(11-omni.js:74-75)。omniMeta 缺失时 access 触发静默跳过。
- i18n:`UI_I18N = { en: {:54起}, zh: {:290起} }`,camelCase 键,`uiT(k)` 三级回退(:551-554);弹卡既有键样例 `vialCtxTitle/vialTabQuota/vialGearTip`(en :231-239,zh :467-475)。无 en/zh 奇偶自动校验,但 hud-i18n-quota-test.mjs:385 断言具体字符串——新键两份都加。

### 2.5 配置面(app/config.*)

- 实际 `app/config.json` 仅 `paused/theme/_comment`;模板 `app/config.default.json`(无 config.example.json)。
- 现有风格:`omniModule/mcpIframe/peakBadge/customCss/unreadBadge` 全是 `'on'|'off'` 字符串;`quotaRefresh` 随此风格,默认 `'on'`。

### 2.6 测试套件(app/tools/)

| 套件 | 本次改动 |
| :--- | :--- |
| data-plane-test.mjs | fetchResetStatus force 三态:绕 TTL / 绕退避 / 401 冻结仍生效(既有 TTL/退避/冻结断言在 :500-613) |
| omni-gateway-test.mjs | 新路由契约:token 鉴权 / Host 钉死 / 405 兜底序 / 200 响应形状 / provider null→403(既有 auth/host/session :280-345、open-with :351+) |
| hud-i18n-quota-test.mjs | ↻ 按钮渲染 + i18n 双语键断言(该套件本就开弹卡,:351-386) |
| config-bridge-test.mjs | `quotaRefresh` 键白名单通过 + off 值透传(若 Q12=A,是) |
| 活体 | **不加新套件**;uitest-v10(uitest-v10.mjs:147-226 直接驱动弹卡)环境复用 + 热升级后人工眼验三点(force ✓ / 连点 5s 节流 / paused 隐藏) |

## 3. 实现顺序(8 步)

1. **app/data.mjs**:`fetchResetStatus(force = false)`——force 跳过 :405 TTL 与 :409 退避,保留 `checkAuthFreeze`。data-plane-test 补三态断言。
2. **app/daemon.mjs**:`refreshRemoteQuota` 内 `fetchResetStatus(force)` 透传;构造点 :338 注入 `quotaRefresh` provider 闭包:
   - `config.paused || suspended` → 返回 `{ ok: true, refreshed: false, reason: 'paused' }`;
   - `mode:'access'` 且 `lastQuotaFetchAt > 0 && Date.now() - lastQuotaFetchAt < 60_000` → `{ ok: true, refreshed: false, reason: 'fresh' }`(60s 判定在 daemon,渲染层不维护时间戳);
   - `mode:'force'` → `await refreshRemoteQuota(true)`(内部 quotaFetching 互斥天然防并发,撞在途时可返回 `{ ok: true, refreshed: false, reason: 'inflight' }` 或等待,实现时取简单者);
   - 刷新成功后 `await deliverDataToPages()`(新数据经 setData → vialRefreshOpenPop 自动重画)。
3. **app/omni.mjs**:构造器加 provider(null→403 照 sessionProvider 模式);`_quotaRefresh` handler(POST body `{ mode: 'force' | 'access' }`,经 `_readBody`;disabled 时 403);路由匹配插 :596 405 兜底前,照 translate 模式(全局 `_authed` 门后)。
4. **app/payload/src/08b-vial-pop.js**:skeleton innerHTML :709-712 加 ↻ 钮 + refs(:738-763)+ 绑定(:766-788);状态机 idle→loading→✓1s→idle / 失败态(class/内联样式,**不新增 data-zp-\***);渲染层节流:手动 5s + 失败 15s 冷却;`vialPopOpen`(:815)挂 access 触发(60s 新鲜度判定在 daemon,渲染层仅发 `{mode:'access'}` POST;omniMeta 缺失静默跳过);色值全用既有 CSS 变量。
5. **app/payload/src/04-i18n-format.js**:en/zh 各加键(照 `vialGearTip` 模式):tooltip(如 `vialQuotaRefreshTip`)与失败文案。
6. **配置面(4 文件 + 测试)**:`CONFIG_DEFAULTS`(daemon.mjs:70)+ `app/config.default.json`(含 `_comment` 文档行)+ `CFG_BRIDGE_SPECS`(config-bridge.mjs:82-92)+ `19c-settings-schema.js` 镜像行 + config-bridge-test 断言。off 判定走已推送到渲染层的 config 快照(configPushExpr 通道现成),隐藏按钮 + 禁 access。
7. **门禁**:`node app/payload/build.mjs` → `node app/tools/check.mjs --fast` → 全量 `node app/tools/check.mjs`;omni-gateway-test 补契约。
8. **热升级 + 眼验**:`./app/prismctl resume`;眼验三点(force 成功 ✓ 闪 / 连点 5s 节流 / paused 隐藏);daemon 日志应见 force 拉取 + pushData。

## 4. 验收口径

- 离线:全量 `check.mjs` 绿(20 套 + 4 处新增断言),声明 ALL PASS 时列明套件清单。
- 活体:真实 ZCode 点 ↻ → daemon 日志 force 拉取 + pushData → 弹卡进度条 500ms transition 滑到新值 → ✓ 闪 1s。
- 发版(bump PRISM_VERSION + CITATION/README×2/CHANGELOG/HANDOFF 同步)留到用户明确说发版时再做;开发期 BOOT_HASH 热升级无需 bump。

## 5. 边界与红线(实现时不可越)

- 净室:官方 asar / 上游 reference 仅机制借鉴,**零代码拷贝**;本方案的数值(5s/15s/60s/120s)与形态是事实记录,不是复制源码。
- 不新增顶层 DOM ID / data-zprism-owned / data-zp-* 属性 / CSS Highlights / Shadow DOM 产物(棘轮对称补齐成本);按钮全部活在 `#zprism-vial-pop` innerHTML 内。
- 绝不派发合成 Escape;外点关闭沿用 document pointerdown 既有通道。
- `checkAuthFreeze`(401/403 指纹冻结)不绕;零凭据经 omni 回传渲染层(token 是网关鉴权 token,非账号凭据)。
- boot.js 是构建产物:改 `src/` 后必须 `node app/payload/build.mjs`。

## 6. 实现落地记录(2026-12-04)

| 步骤 | 落地位置 |
| :--- | :--- |
| 1 | `app/data.mjs` `fetchResetStatus(force = false)`:force 跳过 TTL 与失败退避,`checkAuthFreeze` 不绕 |
| 2 | `app/daemon.mjs` `quotaRefreshProvider(mode)` + `QUOTA_ACCESS_FRESH_MS = 60_000`(声明在 `COOLDOWN_FILE` 之后,不碰 UNMOUNT/PORT_FILE 边界);`refreshRemoteQuota` 透传 `fetchResetStatus(force)`;构造点注入 provider |
| 3 | `app/omni.mjs` `POST /quota-refresh`(translate 模式:全局 `_authed` 门后、405 兜底前;`_readBody` 32KB;mode 只收 `force|access`;provider null→403) |
| 4 | `app/payload/src/08b-vial-pop.js` 加 ↻ 按钮 + CSS 状态类;状态机拆到新模块 `08f-vial-refresh.js`(08b 已 1179 行,逼近 1200 行棘轮);`vialPopOpen` 挂 access 触发 |
| 5 | `app/payload/src/04-i18n-format.js` en/zh 各 4 个弹卡键 + 2 个设置卡键 |
| 6 | `CONFIG_DEFAULTS` / `config.default.json`(+`_comment`)/ `CFG_BRIDGE_SPECS` / `19c` 三处(`SP_CFG_DEFS`、`SP_ROWS` modules 页签开关、`SP_PREFS` 导出导入白名单) |
| 7 | `node app/payload/build.mjs` + `check.mjs --fast` + 全量离线;4 套断言见下 |
| 8 | `./app/prismctl resume` 热升级(BOOT_HASH 变更自动重注,宿主零重启) |

与方案的两处实现取舍:

1. **paused 下发**:paused daemon 不 push 任何数据,渲染层理论上永远收不到 `paused:true`。为落实 Q14A 仍把 `paused` 作为**只读**字段随 `pickBridgeSnapshot` 下发(补丁白名单不变,paused 仍不可写),渲染层据此隐藏按钮;真正的权威闸门是 daemon provider 的 paused 分支。
2. **off 的粒度**:`quotaRefresh: "off"` 渲染层隐藏按钮并跳过 access;daemon 侧只拒 `mode:"access"`,`force` 仍接受(UI 已不可达,保留带外手动调用)。

测试落点:`data-plane-test`(force 三态)、`omni-gateway-test`(`/quota-refresh` 契约 9 项)、`hud-i18n-quota-test`(↻ 渲染/节流/✓/失败/off/paused 共 12 项)、`config-bridge-test`(七键白名单 + snapshot)、`settings-center-test`(行数/导出/重置 19 键)。
