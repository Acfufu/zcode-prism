# HANDOFF — zcode-prism

> 2026-11-25 · 接手目标:把「给 ZCode 桌面版做一个 obsidian-prism 同类插件」从可行性已证推进到可用交付。
> **v0.1 已交付**(daemon + 主题层 + 数据面 + HUD 全链路活体验证);当前 launchd 已装、**paused**,等用户 `prismctl resume` 激活。

## 一句话现状

**可行性已活体证实,产品 v0.1 代码全链路验证通过。** daemon(launchd Agent)→ 发现无参 ZCode → 单次确认 → 温和重启带 `--remote-debugging-port=0` → 读 `DevToolsActivePort` 拿随机端口 → 注入 payload → HUD 显示真实配额(5h/周/MCP日池)+ 今日 token 用量 + 三套主题实时切换。全部在隔离实例上端到端跑通,截图存证在 `app/evidence/`。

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
├── cdp.mjs             # 最小 CDP 客户端(/json/list、WS、evaluate、persist script、screenshot)
├── data.mjs            # quota 双接口(监控池 + MCP 日池)+ db.sqlite 只读今日用量
├── payload/boot.js     # 注入载荷(幂等):主题引擎 3 预设 + HUD + window.__zprism API
├── install.sh / uninstall.sh / prismctl   # launchd 生命周期控制
├── config.json         # {paused, theme};config.default.json 是模板
└── evidence/           # HUD 三主题截图 + 注入链/重启链日志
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

## ⚠ 污染边界(法务)

`reference/obsidian-prism/` 是 **GPL-3.0 + NOTICE** 完整上游克隆。读学架构可以(思路/机制不受版权限制),**禁止复制任何代码进 `app/` 交付物**。app/ 全部为净室重写,仅依赖公开协议(CDP)与实测结论。

## 安全模型

- CDP 仅 loopback,`--remote-debugging-port=0` 随机端口,`DevToolsActivePort` 文件发现;
- 激活需显式确认弹窗一次(osascript),拒绝进 30 分钟冷却;opt-in 持久化,`uninstall.sh` 全撤;
- daemon paused 启动,`prismctl resume` 才触碰 app;
- relaunch 只会 TERM「打开文件落在管辖目录」的实例,且 TERM 前 pid 复检;永不 force-kill(25s 温和退出窗口,超时放弃重试)。

## 下一步(按优先级)

1. **用户激活**:`prismctl resume`(当前会话宿主就是 ZCode,激活会温和重启它——由用户自己挑时机)。
2. **真实登录态选择器补探**:HUD/主题已在登录墙+主 UI 空态验证;登录态下的 composer/侧栏细节可在激活后一轮 probe 校准预设变量。
3. **主题预设扩充**:预设机制是纯变量 map,加预设零成本;可加 light 模式支持(当前仅 dark 作用域)。
4. **HUD 交互升级**:拖拽/设置面板/点击跳转 quota 详情页。
5. **上游对齐观察**:官方已有关闭调试端口的意识(`ZCODE_DISABLE_FIXED_REMOTE_DEBUGGING_PORT`),未来可能 fuse 掉 port=0 → daemon 要优雅降级(检测注入失败→通知而非死循环重启)。
6. MCP iframe 侧注入(独立 target)、推理滑块(低优先,reasoning_effort 已存在)。

## 建议技能

- `systematic-debugging`:官方更新后选择器漂移、注入失效、端口文件行为变化;
- `qa` / 无头截图配方:注入效果回归(截图对比三主题);
- `handoff`:下阶段收尾再写。

## 环境快照

- macOS 27.2 arm64,ZCode.app 4.0.0.10870(Electron 44.7.0 / Chromium 152),Node v24.19.0(nvm),launchd gui 域。
- launchd label `dev.acfufu.zcode-prism`,plist `~/Library/LaunchAgents/`,日志 `~/Library/Logs/zcode-prism.log`,状态 `~/Library/Application Support/zcode-prism/state.json`。
- 端口 9222 被本机 Chrome 占;测试一律 port=0 随机。
- 配方与坑的持久版:memory `zcode-desktop-cdp-injection-recipe.md`(~/.zcode/cli/memories/projects/zcode-ec21357791d34cad/memory/,已更新 11-25 新事实)。
