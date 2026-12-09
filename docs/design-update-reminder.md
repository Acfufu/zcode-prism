# 更新提醒（B 方案）实施设计

- **日期**：2026-12-09
- **状态**：设计稿（未实现；决策轴 1 的推荐值已按复核修订为默认 `on`，待维护者拍板后定稿并落 `DECISIONS.md`）
- **基线**：`main @ 3c6f26d`
- **定位**：只提醒、不代劳更新。真正的升级动作仍由人（或按 `AGENT-INSTALL.md` 契约驱动的代理）执行 `INSTALL.md §5` 的三步。
- **口径**：实测 / 推算 / 代码推导 分列；资源基线引自 `docs/resource-usage-audit.md`（v0.13.1 快照，自带时效声明）与 `docs/deepening-cost-audit.md`（本轮实测出站 ~36 次/h）。

---

## 1. 已交付前提（v0.23.0）

B 不需要新建出站通道、披露口径或 URL 解析语义——以下均已就位：

| 能力 | 位置 |
| :--- | :--- |
| macOS / Linux 手动检查 | `app/prismctl:263` `update --check`（curl + sed；exit 0 最新 / 2 失败 / 3 有新版） |
| Linux 手动检查 | `app/prismctl-linux:192` 同语义 |
| Windows 手动检查 | `app/prismctl-win.ps1:332` `Invoke-RestMethod` |
| 公开披露 | `SECURITY.md:44`「更新检查外联（自 `v0.23.0` 起，仅显式触发）」已写明 URL 与 ~60 次/小时限流 |
| 门禁 | `app/tools/doctor-test.mjs:119` 钉死三端 URL 与 exit 3 |
| 升级流程 | `INSTALL.md:40-46`：下载产物 → `shasum -a 256 -c SHA256SUMS` → 跑新版 install；安装器原子替换运行时并重启 daemon，保留 `config.json` / `custom.css`（`app/install.sh:43-59`） |
| 校验和 | Release 资产含 `SHA256SUMS`（272B，`app/tools/package-user.mjs:138`） |
| 人类激活闸 | `AGENT-INSTALL.md:14`：代理可代劳安装，激活必须人类亲自 `resume` |

**B 的增量只有两件事：24h 自动检查 + 提醒投递。**

## 2. 目标与非目标

**目标**

- daemon 每 24h 静默检查一次最新 release tag（时间戳持久化，重启/热升级不重复外呼）。
- 发现有新版时：macOS / Linux 弹一次系统通知；**全端**在 `prismctl status` 落一行持久可见的 `update:` 信息（Windows 的可靠面）。
- 同一版本 ≥7 天才重复提醒；版本变化立即提醒。
- 可关闭：`app/config.json` 设 `"updateCheck": "off"`；关闭态零外呼。
- 不触碰渲染层：无 payload 改动、无需 `build.mjs`、无热升级代际影响、不触发 AGENTS.md 红线 5。

**非目标（明确不纳入）**

- 不下载、不替换、不重启自身（M2/M3 见 §9，另立项）。
- 不做 HUD / 设置中心徽标或开关（那是 C 方案，触发红线 5）。
- 不抓取 release notes / CHANGELOG 正文（多一次请求与解析面）。
- 不引入第三方 semver 依赖（红线 1）；不复制 `reference/` 下 GPL 代码（红线 2）。

## 3. 决策轴（2026-12-09）

| # | 轴 | 取值 | 状态 |
| :- | :--- | :--- | :--- |
| 1 | 默认值 | **默认 `on`，`updateCheck:"off"` 可关** | 推荐（初稿 `off` 已收回，理由见下） |
| 2 | 端点 | 复用已披露 `api.github.com/.../releases/latest` | 已确认（用户：其他没有歧义） |
| 3 | 提醒形态 | macOS/Linux 系统通知；Windows 与全端 `status` 行 | 已确认 |
| 4 | 频率闸 | 同版本 ≥7 天再提醒 | 已确认 |
| 5 | paused/suspended | 静默（沿用 tick 现有闸） | 已确认 |

轴 1 为何不是 `off`：B 无渲染层 → 无设置中心开关；`prismctl config` 只 `cat`（`app/prismctl:249`），无 setter；默认 `off` 的唯一开启路径是手改 JSON → 功能实质永不启用，提醒帮不到该帮的人。而默认 `on` 的代价仅是一次披露改写：`SECURITY.md:44` 是版本限定承诺（"自 v0.23.0 起"），v0.24.0 用一段话 + CHANGELOG 显式声明即可；`updateCheck` 不在 `CFG_BRIDGE_SPECS`（`app/config-bridge.mjs:82`）白名单，设置中心合并写保留未知键，用户手改的 `off` 不会被覆盖。默认已有约 2,880 次/天配额外呼，+1 次/24h 相对本轮实测 36 次/h 基线约 +0.1%，不构成预算问题。

## 4. 机制设计

### 4.1 挂载点

- 放在 `tick()`（`app/daemon.mjs:1655`）内、paused/suspended 闸（:1656-1657）之后、`detectApp` 之前：ZCode 没开也能提醒，暂停态绝不外呼。
- **fire-and-forget**：`checkForUpdateOnce().catch(...)` + 在途标志，绝不 `await` 进 tick 主链（避免一次超时卡住注入维护；串行 tick 防重叠事故见 `app/daemon.mjs:1800` 注释）。
- 新常量放在 `COOLDOWN_FILE`（`app/daemon.mjs:113`）之后，避开 `UNMOUNT_SNIPPET`–`PORT_FILE` 禁区（AGENTS.md 红线 5）。
- 不新增 24h `setInterval`——骑现有 3s tick + 时间戳闸，新增定时器为 0。

### 4.2 状态机

```
tick
└─ gate: updateCheck !== 'off' && !inflight && now - state.updateCheckedAt >= 24h
   └─ fetch latest tag（8s AbortSignal.timeout，不跟随重定向）
      ├─ 失败（网络/403/429/畸形 JSON/超时）：记录 updateCheckedAt，log 1 行，静默
      └─ 成功：
         ├─ tag 必须严格匹配 ^v?\d+\.\d+\.\d+$（含预发布后缀一律丢弃）
         ├─ 记录 updateCheckedAt + updateLatest
         └─ latest > current && (latest !== state.updateNotifiedVersion || now - state.updateNotifiedAt >= 7d)
            └─ 通知 + 记录 updateNotifiedVersion / updateNotifiedAt
```

- **current 取 `BOOT_VERSION`**（`app/daemon.mjs:86`，来自已安装 payload 的 `PRISM_VERSION`）。发布流水线硬校验 tag == `PRISM_VERSION`（`.github/workflows/release.yml`），因此它就是"已安装的 release 版本"。`BOOT_VERSION` 为 null 时跳过检查。
- **状态复用 `state.json`**（`app/daemon.mjs:505` 的 `saveState` 合并写 + `atomicWriteFile`）：新增 `updateCheckedAt` / `updateLatest` / `updateNotifiedVersion` / `updateNotifiedAt` 四个字段。不新增文件 → 三端卸载脚本（`app/uninstall.sh:60` 等）零改动。
- 版本比较为纯函数（三数字逐段数值比较），不引入 semver 依赖。

### 4.3 端点与解析

- 固定 `https://api.github.com/repos/Acfufu/zcode-prism/releases/latest`，与三端 CLI 和 `SECURITY.md:44` 逐字一致；`/latest` 天然排除 draft 与 prerelease。
- 响应按不可信输入处理：`JSON.parse` 后只取 `tag_name`；**验证通过才**拼入通知文案（Windows 侧文案会内插进 PowerShell 脚本，`notificationCommand` 只做单引号加倍，版本串必须先过白名单——LESSONS #5 对抗夹具同族）。
- 不跟随重定向（避免 302 → 170KB HTML）；不下载任何资产。
- 本机实测（2026-12-09）：API 路线 24,121B / 0.68s；`x-ratelimit-remaining` 当时 40/60（疑似共享出口）。403/429 一律走失败分支静默退避。
- 备选（仅限流挨打时启用）：`HEAD .../releases/latest` 读 302 的 `Location`（0B、不占 API 配额），但会引入第二个 URL、需再改披露，并与三端 CLI 分歧。`reference/plugins-src/WhiteBr1ck__agy-powertools/lib/updates.mjs:316` 有该思路旁证（只读研读，代码严禁复制）。

### 4.4 提醒投递与文案

- 复用 `notifyUser`（`app/daemon.mjs:526`）→ `notificationCommand`（`app/platform.mjs:388`）：macOS osascript、Linux notify-send、Windows `WScript.Shell.Popup`。
- **Windows 的 Popup 是 6 秒模态框，不是 toast**（`app/platform.mjs:390-400`）。因此 Windows 不发弹窗，只落 `status` 行；macOS/Linux 发系统通知（专注模式可能吞掉，与现有失败通知同命运，不视为缺陷）。
- 通知文案（中文，与现有 `notifyUser` 文案一致）：
  `ZCode Prism v<latest> 可用（当前 v<current>）。升级见 INSTALL.md §5；关闭提醒：config.json updateCheck=off`
- `status` 行（全端，英文键风格与现有输出一致，仅在有新版时出现）：
  `update: v<latest> available (current v<current>)`
- 关闭态 / 暂停态 / 失败态：不通知、不产出 `status` 行（`updateLatest` 仅在成功解析后写入）。

### 4.5 安全边界

- 关闭或 paused 时**零请求**：配"opt-out 下 0 出站"断言（LESSONS #17 同族：清理/空闲路径不得成为外呼源）。
- 无下载、无执行、无 shell 解释；URL 硬编码，不接受配置/输入（无 SSRF 面）。
- 响应体不落盘、不进日志（只记 tag 与失败原因类别）。

## 5. 体积与运行时预算

| 项 | 增量 | 来源 |
| :--- | :--- | :--- |
| `app/update-check.mjs`（新）120–180 行 | 5.4–8.1KB 源码 → gzip 1.4–2.1KB | 推算（45B/行 × 实测 3.79× 压缩比） |
| `app/daemon.mjs` 接线 30–50 行 | 1.5–2.5KB 源码 → gzip 0.4–0.7KB | 推算 |
| 生产合计 | **+7–10.6KB 源码 / +1.8–2.8KB gzip / 产物 +0.4–0.65%**（按 macOS 产物 raw 1,542,404B 计；435,543B 是 gzip 量级，按它折算应为 +1.6–2.4%） | 推算 |
| 三端 `status` 行（P5） | +1.2–1.6KB 源码 / +0.3–0.4KB gzip | 推算 |
| payload / `boot.js` | **0**（不碰渲染层） | 代码推导 |
| 离线套件 | 180–280 行，不入产物 | 代码推导 |

| 运行时指标 | 增量 | 来源 |
| :--- | :--- | :--- |
| 出站频率 | +1 次/24h（现存配额外呼 ~2,880 次/天） | 实测基线 + 设计 |
| 单次耗时 | 24,121B / 0.68s（API） | 实测 2026-12-09 |
| CPU | 10–30ms/次 → 日均 <0.001% 个核 | 推算 |
| 内存 | 瞬态 24KB，RSS 85–111MB 下 <0.03%，稳态无可测变化 | 实测基线 + 推算 |
| 定时器 | 0 新增（骑 tick） | 代码推导 |
| 状态写 | 1 次/天（`atomicWriteFile` ≈1ms），不新增文件 | 代码推导 |
| 日志 | ≤2 行/天（对照现状 ~164KB/天、无轮转） | 实测基线 + 设计 |
| 通知 | 每新版本 1 次：mac/Linux ~0.1–0.2s CPU；Windows 0（不弹） | 代码推导 |

## 6. 分期变更面（按不可逆排序）

| 期 | 内容 | 文件 | CI |
| :--- | :--- | :--- | :--- |
| P1 | 纯模块 + 离线套件 | `app/update-check.mjs`（新）、`app/tools/update-check-test.mjs`（新） | 触发 |
| P2 | daemon 接线 + 配置键 + 清单 | `app/daemon.mjs`（常量在 :113 后；tick 闸；`CONFIG_DEFAULTS` :70 加 `updateCheck:'on'`）、`app/release-manifest.txt` +1（common） | 触发 |
| P3 | 套件注册 + URL 一致性钉死 | `app/tools/check.mjs` `SUITES` +1；`app/tools/doctor-test.mjs:119` 扩到第 4 个载体并与 `SECURITY.md` 逐字比对 | 触发 |
| P4 | **公开披露与文档**（发布后不可悄悄反悔） | `SECURITY.md:44` 改写默认状态与开关；`INSTALL.md` / `AGENT-INSTALL.md` / `README.md` / `README.en.md` 增"关闭提醒"与升级指引；`CHANGELOG.md` 显式声明行为变更 | 触发（docs-contract） |
| P5 | `status` 持久行 | `app/prismctl`、`app/prismctl-linux`、`app/prismctl-win.ps1` + 测试 | 触发 |
| P6 | 发版 | bump `PRISM_VERSION` → `build.mjs` → 全量 `check.mjs` → 活体探针 → tag → Draft Release | — |

依赖：P1 → P2 → P3 → P4；P5 与 P4 可并行；P6 最后。payload 零改动 → 无热升级代际影响；daemon 代码升级按既有重装/重启流程生效。

## 7. 测试与门禁

**离线套件 `update-check-test.mjs`（platform: all，建议 fast: true，离线注入）**

1. 版本比较：新版 / 相等 / 旧版 / 三数字逐段数值比较（0.23.10 vs 0.23.9）。
2. tag 严格匹配：`v0.24.0`、`0.24.0` 接受；`v0.24.0-rc1`、含引号/换行/`$()`/空格一律丢弃。
3. 解析：正常 JSON、缺 `tag_name`、畸形 JSON、劫持门户 HTML（200 + HTML）均不通知。
4. 闸门：`updateCheck:'off'` → 注入的 fetch 调用计数为 0；24h 内不重复；25h 后放行；时钟前跳/后跳。
5. 去重：同版本未满 7 天不提醒；满 7 天再提醒；版本变化立即提醒。
6. 失败：网络抛错 / 403 / 429 / 超时（AbortSignal）→ 记录尝试时间、零通知、单行日志。
7. 状态：合并写保留 `state.json` 既有字段；损坏 JSON 按"从未检查"处理并原子重写。
8. 安全：注入恶意 tag 断言通知文案只含合法版本串（Windows 单引号转义路径不漏）。

**反向验证（强制）**

- **Break check**（缓存/状态失效类守卫）：临时改坏 24h 闸、去重分支、严格正则，逐一确认断言真红。
- 版本比较与恶意 tag 用对抗夹具做 **Red check**（LESSONS #5）。

**机械一致性**

- `check.mjs` 孤儿守卫（:106）要求套件登记；`release-manifest.txt` 必须与 import graph 一致（`user-artifact-test`）。
- URL 在 `prismctl`×2、`prismctl-win.ps1`、`update-check.mjs`、`SECURITY.md` 五处逐字一致（扩展现有 doctor-test 断言；LESSONS #20：披露数字与位置亲自 grep 核实）。

**CI 与活体**

- 新套件随 `--ci-linux` / `--ci-windows` / `--ci-macos` 自动纳入（`platform:'all'`），无需改 workflow，但会触发 CI。
- 可选 `probe-update-check.mjs`：本机真实端点、只读、不进 CI（按 `app/tools/AGENTS.md` 探针纪律）。

## 8. 验收标准

1. `node app/tools/check.mjs --fast` 与全量 `check.mjs` 全绿；CI 三平台绿。
2. Break / Red check 证据记入 commit/PR 正文（AGENTS.md 验收纪律）。
3. 活体：`prismctl logs` 每日出现一次 `update check:` 行；开启态无失败刷屏；关闭态 24h 内零 `update check` 行、零出站。
4. `prismctl status` 在有新版时出现唯一一行 `update: ... available`，无新版时不出现。
5. 通知每版本 1 次；同版本 ≥7 天才可能再次出现。
6. `grep` 五处 URL 一致；`SECURITY.md` 新版措辞与实际行为（默认开、开关名、频率、零数据）逐条对应。
7. 卸载/重装后 `state.json` 无 `update*` 残留异常（`--purge` 路径不变）。

## 9. 更新动作三档模型（提醒 ≠ 代劳）

| 档 | 谁执行更新 | 增量 | 边界 |
| :--- | :--- | :--- | :--- |
| **M1 提醒（= B）** | 人，或 AI 安装代理按 `INSTALL.md §5` 三步 | +2–3KB 产物（已估） | 零新执行面 |
| **M2 半自动**（另立项） | `prismctl update --apply`：下载 → SHA256 校验 → 调 install 脚本 | ~100–180 行 + 三端薄封装，+1–2KB gzip，0 常驻 | 校验和只证"与发布资产一致"，不证渠道未劫持（无签名）；失败在任何写盘前中止；保留人类 `resume` 闸 |
| **M3 全自动**（不建议） | daemon 自行下载、替换、重启 | 远超 B，需回滚/漂移状态机 | 打破"激活必须人类确认"，无人值守自替换攻面最大 |

## 10. 明确不做 / 刻意不写进去的

- 不做下载/自动安装（M2/M3 另立项）、不做渲染层徽标与设置中心开关（C 方案）、不抓 CHANGELOG 正文、不引入 semver 依赖、不复制 `reference/` 代码。
- 不新增状态文件（复用 `state.json`，避开三端卸载脚本改动）。
- 不新增定时器（骑 tick）。
- 不改变 `prismctl update --check` 的手动语义与退出码（doctor-test 现有断言保持绿）。

## 11. 拍板与后续

- 轴 1 确认后：在 `docs/DECISIONS.md` 对应模块追加 1–2 行结论与出处（按该文件惯例，不展开论证）。
- `CHANGELOG.md` 必须显式写明：v0.24.0 起更新检查默认每 24h 自动一次（v0.23.0 为"仅显式触发"），以及关闭方法。
- `HANDOFF.md` 顶部状态按发版流程更新。

## 12. Ran / Not run

- **Ran**：产物/压缩比实测（`gh release view`、`gzip -9`）；端点实测（API 24,121B/0.68s；HEAD 302/0B/0.51s；限流头 40/60）；源码 `file:line` 核对（三端 CLI、`SECURITY.md`、daemon、platform、config-bridge、check.mjs、doctor-test、install/uninstall、INSTALL/AGENT-INSTALL、release.yml）；现有 update 覆盖 grep。
- **Not run**：未写原型、未跑 `check.mjs`、未在活体 daemon 验证、未重测资源占用、未在真 Windows 验证 Popup 行为（仅源码推断）、未验证企业代理下 node fetch 失败路径。
