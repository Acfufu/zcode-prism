---
title: 隐私、出网与安全边界
description: 了解 zcode-prism 的本地信任边界、完整出网清单、本地存储生命周期与漏洞私密上报方式。
---

`zcode-prism` 没有任何自有后端服务器。整套系统的信任边界、完整披露与漏洞上报政策以仓库根目录 [`SECURITY.md`](https://github.com/Acfufu/zcode-prism/blob/main/SECURITY.md) 为权威真源；本页提供核心要点的结构化速览。

---

## 1. 本地安全防线

| 防线 | 工程实现 |
| :--- | :--- |
| **零宿主改写** | 绝不修改 `ZCode.app`、`app.asar` 或签名；退出并运行卸载脚本、重启 ZCode 即 100% 还原 |
| **环回端口隔离** | CDP 与 Omni 网关严格绑定 `127.0.0.1` 随机空闲端口，拒绝非环回来源 |
| **防 DNS Rebinding & 鉴权** | 网关检验 `32-byte` 随机会话令牌（`X-ZPrism-Token`，constant-time 比对）、钉死 `Host` 头并实施 `Origin` 门禁（拒绝外站、HTTPS、`localhost` 及通配 `*`） |
| **文件读取 vetting** | `/meta` 与 `/stream` 经过路径校验、`realpath` 复检、POSIX `O_NOFOLLOW` 与 `dev:ino` 防 TOCTOU，硬拦截 `.ssh` / `.aws` / `.gnupg` / `.zcode` / `.docker` / `.env*` / 历史记录；HTML 预览 `/sandbox/` 落入 root-jail |
| **实例归属保护** | 温和重启前通过平台原生通道（macOS `lsof` / Linux `/proc/<pid>/fd` / Windows `Win32_Process` + `--user-data-dir=`）校验实例归属，永不 force-kill |
| **诊断脱敏** | 设置中心「模块能力检查」复制摘要过滤字符集（不含 `/`、`\` 与空格），不会把本机路径或令牌写入剪贴板 |

---

## 2. 出网清单（所有对外请求）

1. **配额与重置状态观测**
   仅按当前账号配置读取本地 `~/.zcode/v2/config.json` 的 `quotaUrl[]`，向用户自身官方主机发起请求：`https://zcode.z.ai` 与 `https://open.bigmodel.cn` 或 `https://z.ai`。
2. **思考字幕翻译（出厂默认 `off`）**
   仅当用户在设置中主动开启时，才经本地 `/api/translate` 将已掩码的切片发往 `translate.googleapis.com`、`edge.microsoft.com` 或显式切换的 `api.z.ai`（仅 GLM 引擎在 daemon 进程内携带用户 API Key）。
3. **显式检查更新（自 `v0.23.0` 起）**
   只有亲自运行 `prismctl update --check`（及 Linux / Windows 对应变体）时，才向 `https://api.github.com/repos/Acfufu/zcode-prism/releases/latest` 发出一次只读 GET 查询，不附带本地数据或机器标识。`doctor` 与其他命令全程零联网。

---

## 3. 本地驻留存储与例外说明

注入层只在宿主渲染进程自己的 `localStorage` 保存与内容或网关衔接相关的三类键值（卸载脚本刻意不碰宿主浏览器站点数据）：

| 键名 | 用途与生命周期 |
| :--- | :--- |
| `__zprism-pending-drafts` | 温和重启前后的输入框草稿；读取时按 **15 分钟 TTL** 剪枝，清空即删 |
| `__zprism-thought-cache` | 思考原文与译文缓存；上限 **300 对 FIFO**，不出网 |
| `__zprism-omni-meta` | 固有例外：缓存本机回环网关 `{ baseUrl, token, wsRoot }` 供注入层调用网关（不含账号 API Key / JWT），元数据清空时删除 |

其余 `__zprism-*` 键仅保存界面偏好（主题、动效、字体、层级、页签、语言、面板宽度等）。

---

## 4. 漏洞上报与官方免责

- **请勿在公开 Issue 披露可利用细节**：请通过 [GitHub Security Advisories](https://github.com/Acfufu/zcode-prism/security/advisories/new) 私密报告安全漏洞（仅当前最新 `0.x` 次版本受 Best-Effort 安全维护）。
- **非官方声明**：`zcode-prism` 为独立个人开源项目（`GPL-3.0-only`），与 ZCode / 智谱 AI / BigModel / Z.ai 无隶属或背书关系；宿主升级带来的兼容变化与使用条款边界由使用者自行评估承担。
