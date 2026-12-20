# 安全策略 (Security Policy)

> **English TL;DR**
> - Only the **latest `0.x` minor (`0.25.x`)** receives best-effort security fixes from a single maintainer; please upgrade if you run an older release.
> - **Do not disclose exploitable details in public Issues.** Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/Acfufu/zcode-prism/security/advisories/new) (best-effort acknowledgment & fix turnaround, usually ~48h / 1–2 weeks when capacity allows).
> - Trust boundary: loopback-only random-port CDP, `127.0.0.1` Omni gateway with 32-byte constant-time token + `Host` pinning + loopback `Origin` gate (no `*` ACAO) + `O_NOFOLLOW`/`dev:ino`/`realpath` vetting, opt-in `off` default for Thought Subtitles, read-only local telemetry, and zero credentials exposed to the renderer or logs.
> - No server of ours exists: zcode-prism has no backend and never receives data. Outbound requests go only to the account hosts the quota panel reads (`zcode.z.ai`, `open.bigmodel.cn` / `z.ai`) and, when you turn Thought Subtitles on, to the translation host in use (`translate.googleapis.com`, `edge.microsoft.com`, or `api.z.ai` for GLM). One explicit exception (from `v0.23.0`): manually running `prismctl update --check` sends a single read-only GET to `api.github.com` for the latest release tag — no local data or identifiers.
> - Content at rest stays in the host's own renderer storage: composer drafts (`__zprism-pending-drafts`, 15-minute TTL) and translated thinking fragments (`__zprism-thought-cache`, FIFO cap 300 pairs). Neither is uploaded; both are removed with the host's site data, which the uninstaller deliberately does not touch. One more key keeps account figures rather than content: `__zprism-start-plan`, the last Start Plan balance reading (bucket names, remaining/total, expiry, read time) read off the host's own Settings card — never a credential, never part of the settings export, deleted the moment the reading is unreadable.
> - Credential nuance: the account API key / JWT never reaches the renderer or the logs (the GLM key is assembled inside the daemon). The loopback gateway token and the workspace root *are* cached renderer-side in `__zprism-omni-meta`, because that is how the injected layer is able to call its own `127.0.0.1` gateway; the key is deleted when the gateway metadata is cleared.

zcode-prism 通过本地调试协议（CDP）控制你自己机器上的 ZCode 桌面版，并运行一个本地 HTTP 网关。我们认真对待这条信任边界。

## 支持版本 (Supported Versions)

作为快速演进的 `0.x` 开源项目，我们仅对**当前最新次版本**提供安全修复；旧版请直接升级至最新版本。

| 版本 | 支持状态 |
| :--- | :--- |
| 0.25.x | ✅ 支持 / Supported |
| < 0.25 | ❌ 请升级 / Unsupported (please upgrade) |

## 报告漏洞

**请勿在公开 Issue 中描述可利用细节。** 请使用 [GitHub Security Advisories → Report a vulnerability](https://github.com/Acfufu/zcode-prism/security/advisories/new) 私密报告。

- 单维护者按 **Best-Effort** 原则响应：通常力争 48 小时内确认收到、视严重程度与业余维护时间在 1–2 周内修复（无商业 SLA 承诺）；
- 修复发布后会在 CHANGELOG 致谢报告者（可要求匿名）。

## 安全模型要点

- CDP 仅 loopback，`--remote-debugging-port=0` 随机端口；daemon 只 attach 自己管辖实例；外部 CDP 控制架构在进程与源码上独立于宿主本体（`GPL-3.0-only`）；
- 激活需显式确认弹窗一次；daemon paused 出厂，`prismctl resume` 才触碰 app；
- Omni 网关仅监听 `127.0.0.1`，32 字节令牌 constant-time 校验 + `Host` 钉死 + `Origin` 门禁（仅放行无 Origin、`null`、`http://127.0.0.1:*`，拒绝外站/HTTPS/`localhost` 与 `OPTIONS` 预检，绝不返回 `ACAO: *` 且附 `Vary: Origin`）；
- **文件读写校验与作用域区分**：`/meta` 与 `/stream` 本身设计为在当前登录用户权限内按需检视本机非敏感路径（并硬拦截 `.ssh` / `.aws` / `.gnupg` / `.zcode` / `.docker` / `.env*` / shell 历史 / 密钥类等敏感目录与文件），读取时叠加 `realpath` 复检 + POSIX `O_NOFOLLOW` + 打开前后 `dev:ino` 防 TOCTOU；而 HTML 相对资源预览 `/sandbox/<id>/<token>/` 额外实施严格的 root-jail 与不透明沙盒 CSP，阻止目录穿越至相邻目录之外；
- **白名单本地编辑器与终端唤起（`GET /open-with/apps`、`POST /open-with`，v0.14.1）**：
  - 仅扫描 macOS 静态白名单目录（`/Applications`、`~/Applications` 及内置 `Terminal.app` 路径），`GET /open-with/apps` 只返回 `{ id, label, kind }`，绝不向前端暴露本机可执行路径；
  - `POST /open-with` **强制 `X-ZPrism-Token` 请求头鉴权**，显式拒绝 URL `?token=` 查询参数，杜绝超链接或页面导航误触发外部程序；
  - 目标路径必经 `vetFile()`（或目录目标的敏感路径 + `realpath` 复检 + `isDirectory` 校验），`appId` 必须命中实时白名单，`line`/`column` 仅接受 `1..1_000_000` 正整数；
  - 命令行参数完全由服务端构造，以 `spawn(command, args, { detached: true, stdio: 'ignore', shell: false })` 派生且不经 shell 解释。
- relaunch 仅温和 TERM「打开文件落在管辖目录」的实例，TERM 前 pid 复检，永不 force-kill；
- **凭据隔离与网络边界**：
  - **只读数据面**：遥测指标全部本地计算，本项目不存储、不转发、不上报任何凭据至前端渲染层或日志；配额监控与重置状态查询仅发往宿主账号自身的官方主机——`https://zcode.z.ai`（MCP 用量与重置卡）、`https://open.bigmodel.cn` 或 `https://z.ai`（按 `REGION_FAMILIES` 区域家族的 `/api/monitor`），目标主机来自本机 `~/.zcode/v2/config.json` 的 `quotaUrl[]`，本项目自有服务端不存在；
  - **思考字幕翻译外联（出厂默认 `off`）**：出厂及首次安装默认关闭字幕（此路径零第三方外联）。仅当用户在设置中主动开启（`bilingual` / `zh`）且遇到非中文思考文本时，才会经由带 `X-ZPrism-Token` 请求头的 `/api/translate`（无 URL query token）将已掩码的思考切片发往 `translate.googleapis.com`（MT 主路）、`edge.microsoft.com`（Edge 回退）或用户显式切换的 `api.z.ai`（仅 GLM 引擎读取 `~/.zcode/v2/config.json` 密钥，并以 `Authorization: Bearer` 携带于该次请求）。Google/Edge 翻译请求绝不携带用户 API Key；调回 `off` 会立即清空待译队列并中止尾部冲刷。
- **更新检查外联（自 `v0.23.0` 起，仅显式触发）**：只有你亲自运行 `prismctl update --check`（及 Linux / Windows 等价变体）时，才会向 `https://api.github.com/repos/Acfufu/zcode-prism/releases/latest` 发出一次只读 GET 读取最新标签；不携带任何本地数据、令牌或机器标识。GitHub 未认证接口按出口 IP 限流（约 60 次/小时）。`doctor` 与其余命令全程零联网。
- **本地驻留内容与生命周期**：注入层只在宿主渲染进程自己的 `localStorage` 落与正文有关的两件东西——`__zprism-pending-drafts`（温和重启前后的输入框草稿，读取时按 15 分钟 TTL 剪枝，清空即自删键）与 `__zprism-thought-cache`（思考原文与其译文的 FIFO 缓存，上限 300 对，键为引擎名 + 内容哈希）。二者都不出网、不进 daemon 的状态文件；`uninstall` 只停注入与清自有状态，**不碰宿主浏览器数据**，故残留随宿主站点数据的清除而消失（用户主权，见 §已知取舍）。
- **`__zprism-omni-meta` 的例外要讲清楚**：它缓存网关 `{ baseUrl, token, wsRoot }`，也就是**回环令牌与工作区绝对路径**会存在于渲染层——这是注入层要能调本网关的固有前提（网关仅 `127.0.0.1` + 随机端口 + `Origin` 门禁），不等于账号凭据外泄：宿主的 **API Key / JWT 从不下发渲染层、从不写日志**（`/api/translate` 的 GLM 密钥只在 daemon 进程内组装进上游请求）。该键在元数据清空（`omniSetMeta(null)`）时随之删除。另有一件**账户读数** `__zprism-start-plan`：体验套餐余额（桶名、剩余/总量、到期时刻、读取时间），读自宿主自己的设置页卡片，不含任何凭据，不进配置导出（导出只走偏好表），读数变为不可读即删键——留存它只为重启后 HUD 不先掉回「未读取」。其余 `__zprism-*` 键只存偏好（主题/动效/字体/层级/页签/语言/面板几何一类）。
- **诊断输出的脱敏边界**：网关 `/health` 只回协议版本与 daemon 转交的载荷构建指纹（版本号 + 16 位内容哈希），不含路径与令牌；设置页「模块能力检查」子卡的复制摘要为纯 JSON（模块状态计数 + 同样的构建指纹），异常原文经字符集白名单（`^[A-Za-z0-9:_+.-]{1,40}$`，不含 `/` `\` 与空格）过滤后才渲染，故宿主绝对路径与令牌在结构上无法出现在卡片或剪贴板里。

## 已知取舍与风险边界

- 注入载荷运行在宿主渲染层（与宿主自身前端同权限），这是 CDP 注入路线的固有形态；
- 宿主页面自身不带严格远程来源限制的 `<meta CSP>`，开启 `customCss` 时请仅写入本人信任的本地 CSS，切勿直接导入来源不明的远程 `@import` 或第三方样式片段；
- `zcode-prism` 为非官方第三方外挂工具，依赖宿主公开调试端口与只读本地库结构——宿主版本升级破坏兼容或官方服务条款相关使用风险由用户自行评估与承担；
- 相对路径链接自 `v0.8.0` 起优先基于只读 `db.sqlite` 中当前活跃会话的 `session.directory`（`wsRoot`）解析，缺少会话工作区根时回退并在浮层 toast 提示，不会向宿主抛出异常。
