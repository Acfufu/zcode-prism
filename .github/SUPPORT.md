# 获取帮助与问题分流 (Support)

> **English TL;DR**
> - **Questions, troubleshooting, `custom.css` themes & ideas**: use [GitHub Discussions](https://github.com/Acfufu/zcode-prism/discussions).
> - **Reproducible bugs, ZCode update breakages & scoped feature proposals**: use the structured [Issue forms](https://github.com/Acfufu/zcode-prism/issues/new/choose).
> - **Security vulnerabilities**: **do not open a public issue** — report privately via [GitHub Security Advisories](https://github.com/Acfufu/zcode-prism/security/advisories/new).
> - Always redact private chats, quota numbers, tokens, and local paths before sharing logs or screenshots.

---

为了让 Issue 列表聚焦在可复现的缺陷与清晰的需求上，请按场景选择对应通道：

| 你的需求 | 推荐入口 |
| :--- | :--- |
| 安装/激活排查、使用问答、分享自定义 `custom.css` 皮肤、开放式想法讨论 | [GitHub Discussions](https://github.com/Acfufu/zcode-prism/discussions) |
| ZCode 官方版本升级后导致注入失效或模块异常 | [Host Breakage 表单](https://github.com/Acfufu/zcode-prism/issues/new?template=host_breakage.yml) |
| 可复现的 Bug、UI 错位或性能问题 | [Bug Report 表单](https://github.com/Acfufu/zcode-prism/issues/new?template=bug_report.yml) |
| 已有清晰痛点与方案的功能建议 | [Feature Request 表单](https://github.com/Acfufu/zcode-prism/issues/new?template=feature_request.yml) |
| 安全漏洞（本地网关鉴权、路径穿越、权限边界等） | [GitHub Security Advisories（私密上报）](https://github.com/Acfufu/zcode-prism/security/advisories/new) |

## 提问前快速自检

在发帖或提 Issue 前，建议先运行以下只读命令收集基础状态（有助于一次定位）：

```bash
./app/prismctl status         # 检查 daemon 状态、CDP 端口与 payload 版本
./app/prismctl logs 100       # 查看最近 100 行日志
node app/tools/check.mjs --fast  # 验证本地仓库静态与构建契约
```

也可以先翻阅：
- [README.md](../README.md)（[English](../README.en.md)）中的「常见问题（FAQ）」
- [docs/CUSTOM_CSS_GUIDE.md](../docs/CUSTOM_CSS_GUIDE.md)（`custom.css` 稳定选择器与配色配方）
- [docs/HOST_FACTS.md](../docs/HOST_FACTS.md)（已知 ZCode 宿主行为与限制）

> **隐私提醒**：粘贴日志或截图前，请务必移除或打码个人会话内容、配额数字、API 凭据及包含本机用户名的敏感路径。
