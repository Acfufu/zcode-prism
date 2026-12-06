# 安全策略 (Security Policy)

> **English TL;DR**
> - Only the **latest `0.x` minor (`0.21.x`)** receives security fixes; please upgrade if you run an older release.
> - **Do not disclose exploitable details in public Issues.** Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/Acfufu/zcode-prism/security/advisories/new) (acknowledged within 48h; fix window 1–2 weeks depending on severity).
> - Trust boundary: loopback-only random-port CDP, `127.0.0.1` Omni gateway with 32-byte constant-time token + `Host` pinning + `O_NOFOLLOW`/`realpath` vetting, read-only local telemetry, and zero credentials exposed to the renderer or logs.

zcode-prism 通过本地调试协议（CDP）控制你自己机器上的 ZCode 桌面版，并运行一个本地 HTTP 网关。我们认真对待这条信任边界。

## 支持版本 (Supported Versions)

作为快速演进的 `0.x` 开源项目，我们仅对**当前最新次版本**提供安全修复；旧版请直接升级至最新版本。

| 版本 | 支持状态 |
| :--- | :--- |
| 0.21.x | ✅ 支持 / Supported |
| < 0.21 | ❌ 请升级 / Unsupported (please upgrade) |

## 报告漏洞

**请勿在公开 Issue 中描述可利用细节。** 请使用 [GitHub Security Advisories → Report a vulnerability](https://github.com/Acfufu/zcode-prism/security/advisories/new) 私密报告。

- 48 小时内确认收到；修复周期视严重程度 1–2 周；
- 修复发布后会在 CHANGELOG 致谢报告者（可要求匿名）。

## 安全模型要点

- CDP 仅 loopback，`--remote-debugging-port=0` 随机端口；daemon 只 attach 自己管辖实例；
- 激活需显式确认弹窗一次；daemon paused 出厂，`prismctl resume` 才触碰 app；
- Omni 网关仅监听 `127.0.0.1`，32 字节令牌 constant-time 校验 + `Host` 钉死；敏感路径（`.ssh` / `.aws` / 密钥类）硬拦截，`realpath` 复检防穿越；检视台页带严格 CSP；
- **白名单本地编辑器与终端唤起（`GET /open-with/apps`、`POST /open-with`，v0.14.1）**：
  - 仅扫描 macOS 静态白名单目录（`/Applications`、`~/Applications` 及内置 `Terminal.app` 路径），`GET /open-with/apps` 只返回 `{ id, label, kind }`，绝不向前端暴露本机可执行路径；
  - `POST /open-with` **强制 `X-ZPrism-Token` 请求头鉴权**，显式拒绝 URL `?token=` 查询参数，杜绝超链接或页面导航误触发外部程序；
  - 目标路径必经 `vetFile()`（或目录目标的敏感路径 + `realpath` 复检 + `isDirectory` 校验），`appId` 必须命中实时白名单，`line`/`column` 仅接受 `1..1_000_000` 正整数；
  - 命令行参数完全由服务端构造，以 `spawn(command, args, { detached: true, stdio: 'ignore', shell: false })` 派生且不经 shell 解释。
- relaunch 仅温和 TERM「打开文件落在管辖目录」的实例，TERM 前 pid 复检，永不 force-kill；
- **凭据隔离与网络边界**：
  - **只读数据面**：遥测读取的 API Key / JWT 仅存在于宿主自有配置文件（`~/.zcode/v2/config.json`），本项目不存储、不转发、不上报任何凭据至前端渲染层或日志；配额监控与重置状态查询仅发往 ZCode / BigModel / Z.ai 官方接口；
  - **思考字幕翻译外联（可选开关）**：仅当用户启用思考字幕且遇到非中文思考文本时，才会通过 daemon 网关（`app/translate.mjs`）将已掩码的思考文本切片发往 `translate.googleapis.com`（MT 主路）、`edge.microsoft.com`（Edge 回退）或用户显式切换的 `api.z.ai`（GLM 引擎）。Google/Edge 翻译请求绝不携带用户 API Key；关闭字幕即可保持零第三方外联。

## 已知取舍

- 注入载荷运行在宿主渲染层（与宿主自身前端同权限），这是 CDP 注入路线的固有形态；
- 相对路径链接自 `v0.8.0` 起优先基于只读 `db.sqlite` 中当前活跃会话的 `session.directory`（`wsRoot`）解析，缺少会话工作区根时回退并在浮层 toast 提示，不会向宿主抛出异常。
