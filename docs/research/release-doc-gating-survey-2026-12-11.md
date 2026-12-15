# 发版门禁 × 文档提交：社区治理调研

日期：2026-12-11
状态：调研报告（2026-12-11 未实施任何改动）→ **2026-12-12 补实测数字并更正一处断言；路线定为 S3（见 §6「S3」）**，仍未动 `.github/workflows/`。
同日另记两条排期拍板：**下一个 tag 与 #21 同批**（`v0.24.0` 之后的 9 个提交 + #21 的锚点改指面一并入账）；**S3 独立成批、落在 tag 之后**（§6 拍板轴第 4 条）。于是顺序钉死为：`#21 修面 → tag（三平台绿 → 正式）→ S3 批次（ci.yml + 分类器 + 首次远端实跑取证）`。
代际声明：本稿的 `file:NNN` 引用钉在 2026-12-11/12 的树上，后续批次改动这些文件时**不回头改指**——改指等于篡改一份研究记录的时代。入库时 ratchet 判本稿 15 条锚点：DRIFT_WEAK 12 · NOCLAIM 1 · VERIFIED 1 · BLOCK 1，**gated 0**，即漂移全部落在只读桶，显形而不门控；读到漂移不等于「该引用当初写错了」。
>
> **2026-12-12 05:13 复核（并发会话已推进）**：第一步 **完成** —— #21 落在 `68f3930`（该稿 23 条产物锚 → 17 个 `app/payload/src/**` 源位）+ `5d2b57c`（防复发判据：tracked 文档禁引 `boot.js` 行号）+ `047f87e`（台账并发旁证），三个提交**已推且 tip 三平台全绿**；`v0.24.0..HEAD` 共 12 文件、`boot.js` 代际未变。序列进入第二步 **tag**，第三步 S3 仍按拍板独立成批。
>
> **2026-12-16 复核（维护者「按推荐」批量采纳；本稿同批由 gitignored 转为入库，公共台账仍以 HANDOFF 为准）**：上面那条顺序的**第二步 tag 被推迟到下一个功能批**，第三步 S3 **已落地（未推送）**。改判理由是实测到的耦合而非排期偏好：`release.yml` 的 `Verify tag matches PRISM_VERSION` 拿 tag 名与 `app/payload/src/00-header.js` 的 `PRISM_VERSION` 对账，**所以打 tag 本身就要改载荷源文件并重建 `boot.js`**（`d800d0d7c04696a6` 必变），再牵动 7 张对外素材重渲与一次真机热升级授权——本稿第 5 行那句「下一个 tag 与 #21 同批」与 §6 拍板轴第 4 条都把这笔代价算漏了。S3 的落地形状与取证数字记在 HANDOFF 的 2026-12-16 卡：不带 `name:` 的 `classify` 前置 job + `app/tools/ci-paths.mjs`（fail-open 到全量）+ 67 条离线断言 + 三平台各一对 `if:` 分支，job 名与数量逐字不变故 `release.yml` 零改动；四记 Red check 全翻红、`cp` 快照还原逐字节一致。**本稿 §6「S3」那条 `Not run:`（子集路径未经真实 push 验证）仍未收**——它需要本批之后的一次纯文档 push，而本批改了 `.github/**` 属非惰性。

## 0. TL;DR

社区主流把两件事**分开**处理：

- **跑什么**（change selection）：只在跑一次很贵的地方做路径/影响面选择（CI 集群、预提交队列）；GitHub Actions 这种分钟免费的小矩阵，多数项目选择**整跑**。
- **什么算过**（release invariant）：发布不变式钉在「**要发布的产物对应一个已完整验证过的提交**」上，而**不是**「tag 那个 SHA 上恰好有三个 check」。

zcode-prism 目前把两者耦合在 tag SHA 上：release.yml 轮询 tag SHA 的三平台 check（`conclusion === 'success'`），CHANGELOG 又必须进 tag 树，于是「证据闭环的文档提交」也被迫再拉一整轮 CI。**三平台绿作为代码不变式应保留；不合理的是让纯文档提交承担同一个门禁。** 原列两种拆法见 §6；**2026-12-12 的结论是两者都不取**——S1 的前提（文档无测试读取）经复核为假，S2 是为「tag 必须落在已绿祖先」买单而我们不需要付那个代价。改走 **S3：纯文档 push 只跑文档契约子集**（三个 check 名不变、仍以 `success` 完成，故 release.yml 零改动）。

## 1. 本仓现状（机制钉点）

| 机制 | 位置 | 后果 |
| --- | --- | --- |
| 任何 main push 触发三平台全量 | `.github/workflows/ci.yml:3-7` | 文档提交 = 一轮 10-15 min CI（**2026-12-12 实测单价见 §6「实测」**：样本 run `48843239836` 是一个只改 `HANDOFF.md` 的提交） |
| **§6f 宿主事实计数钉（跨文件）** | `app/tools/static-ratchet-test.mjs:865-883`（读 `docs/HOST_FACTS.md`@866 与 `HANDOFF.md`@877） | 把 `HANDOFF.md` 或 `docs/**` 排除出 CI，**恰好静默这条唯一以它们为输入的钉**；注释自陈已漂移两次（33→34、36→38） |
| **锚点棘轮盯的是 docs** | `app/tools/anchor-claims-test.mjs:267`（`ownJson.summary.gated === 0`） | 排除 `docs/**` 后，技术债 #18 的失败模式（行号漂走、文档未跟）回归，且红灯落到下一个无关批次 |
| 同 ref 并发取消 | `ci.yml:13-15`（`cancel-in-progress: true`） | 若用 job 级跳过，新 run 会**取消在跑的代码 CI**，销毁「代码已绿」证据 |
| 发布闸门只认 `success` | `release.yml:29-33, 73`（`REQUIRED_CHECKS`、`conclusion !== 'success'`） | `skipped` / `cancelled` 都不算过 |
| missing 45s grace 后失败、最多等 8 min | `release.yml:35-36, 92-98` | tag 的 SHA 上没有该 check run 直接拒绝 |
| CHANGELOG 从 **tag 树**提取 | `release.yml:137-153` | CHANGELOG 必须随 tag；缺失时静默回退通用文案（不报错） |
| static-ratchet 锁文档契约 | `app/tools/check.mjs:36`（`platform:'all'`，随 `--ci-linux` 跑） | CHANGELOG / DECISIONS / AGENTS 的格式断言挂在同一轮 CI 上 |
| website 独立构建 | `.github/workflows/pages.yml:5-10` | `website/**` 本就不进主 CI，先例已存在 |

## 2. 调研问题拆解

1. 大型项目是否因文档提交而整跑 CI？→ 有**workflow 级窄忽略**先例，但都很克制。
2. 哪些项目按变更面选跑？→ 只在**机器昂贵**的编排层（Prow/Chromium/Mozilla）做，且有分类器测试兜底。
3. 发布门禁如何定义「已验证」？→ 钉在**分支上已验证的提交**，由 tag/发布动作复用，而不是回查 tag SHA 的 check 列表。

## 3. 社区样本

| 项目 | 做法 | 原文要点 |
| --- | --- | --- |
| Node.js | workflow 级 `paths-ignore`，清单仅限真正惰性的文件（`.mailmap`、`README.md`、`tools/nix/**`、`**.nix`、`test/internet/**` 等） | `test-linux.yml` 的 push/pull_request 同清单；注意 `.github/**` 被忽略但用 `!.github/workflows/test-linux.yml` 例外保留自身 |
| Vite | job 级 `changed` 检测（tj-actions，SHA 固定），`test: if: needs.changed.outputs.should_skip != 'true'`；发布侧 detect-and-noop | `ci.yml` 忽略 `docs/**`、`**.md` 等；`publish.yml` 每次 main push 都跑，`detect release` 为假则空转 |
| Kubernetes / Prow | presubmit 级 `skip_if_only_changed: "^docs/\|\.(md\|adoc)$\|^(README\|LICENSE)$"`；Tide 只对「当前 PR 仍匹配该条件」的 job 要求通过 | Prow 文档示例；分支保护只强制**无条件** job |
| Chromium CQ | `gn analyze` 计算受影响 target + `location_filters` 强制映射；CQ 与 trybot 的覆盖范围显式不同 | `docs/infra/cq.md`；强调「选了就要被测过」而不是「悄悄跳过」 |
| Mozilla Taskgraph | 基于 files-changed 的 optimization，且同一个 decision task 记录「哪些 task 被优化掉了」 | `taskcluster/docs/taskgraph.md`、`optimization/index.md` |
| GitHub 官方语义 | 可接受的检查结论 = `success` / `skipped` / `neutral`；workflow 级 `paths`/`[skip ci]` 跳过后必需检查**停留在 Pending**；job 级 `if:` 跳过的 job 报告 Success；merge queue 需要额外 `merge_group` 触发器 | Docs: skip-workflow-runs、troubleshooting-required-status-checks、managing-a-merge-queue |

反模式（作为「不要这样」的对照）：

- semantic-release 的发布提交默认带 `[skip ci]`：会在发布提交上隐藏真实回归。
- release-please 用 `GITHUB_TOKEN` 创建的 PR 不触发 CI（issue #766）：需要显式换 token 才能拿到门禁。
- 第三方 changed-files action 有投毒先例：tj-actions/changed-files CVE-2025-30066 / GHSA-mrrh-fwg8-r2c3（≤45.0.7 受影响，46.0.1 修复，2025-03-14~15 波及 >23,000 仓，日志可泄 secrets）。零依赖仓若要选跑，宜自写分类器或只用固定 SHA 的 action。

**抽样中未观察到**「按 check 名称轮询 tag SHA」的发布闸门；常见形态是：分支/合并队列上已验证 → tag 指向那个提交 → 发布 job 直接打包（或 detect-and-noop）。这是抽样结论，不是普查。

## 4. GitHub 原语语义（决定可行域）

- workflow 级 `paths-ignore` 命中 → **不创建 run**，不占用 tag SHA 的 check 列表；因此不会触发 concurrency 取消。
- `[skip ci]` family 与 `skip-checks` trailer → 同样不创建 run（仅 push/pull_request 生效）。
- job 级 `if:` 跳过 → run 存在，job 报 Success/skipped；**但**它会参与 concurrency 组，可能取消在跑的代码 run（本仓 `ci.yml:15` 就是这种配置）。
- 本仓 release.yml 只认 `conclusion === 'success'`，所以即便把 job 跳过改用，也必须同步改闸门，否则 skipped 直接判 fail。
- 清单漂移是核心风险：**CI 忽略的路径** 与 **闸门认可的路径** 若各写一份，迟早不同步 → 要么静默放行未测代码，要么误拒发布。

## 5. 归纳：三种可复用模式

- **A. 惰性路径排除**（Node）：在 CI 入口用白名单式清单排除「改了什么都不会影响产物」的路径。简单、零新代码，但清单必须保守，且文档里被测试锁住的契约（本仓 CHANGELOG/DECISIONS）不能进清单。
- **B. 受影响任务选跑**（Prow/Chromium/Mozilla/Vite）：需要分类器 + 「分类器本身被测」+ 闸门语义配套（Tide 的条件要求 / 闸门接受 skipped）。在 GH Actions 上引入，收益主要是省时间；本仓 CI 分钟免费，收益低、风险高。
- **C. 发布不变式与 tag SHA 解耦**：把「已验证」定义为「存在一个已验证的祖先提交，且它到 tag 的 diff 全部属于惰性路径」，闸门按此判定；tag 可继续指向 tip。

## 6. 对 zcode-prism 的含义

共同前提（不变量，建议保留）：

- 发布产物必须对应「三平台全绿」的代码提交；
- CHANGELOG 必须进 tag 树（release.yml 消费它）；
- static-ratchet 对 CHANGELOG/DECISIONS/AGENTS 的格式断言不能因文档提交而被跳过太久。

### S1（最小改动）：CI 入口排除惰性文档，tag 指向已绿的提交 — **2026-12-12 否决**

- `ci.yml` 的 `push` 增加 workflow 级路径过滤。**注意 GitHub 文档语义：`!` 反选只允许出现在 `paths` 里，`paths-ignore` 不能配反选**（两者也不能同时用于同一事件）。因此两种写法二选一：
  - 简单型：`paths-ignore: ['HANDOFF.md', 'docs/**']`，接受「`docs/DECISIONS.md` 的改动要等下一次代码 push 才被 static-ratchet 复查」这一已知缺口；
  - 严格型：`paths: ['**', '!HANDOFF.md', '!docs/**', 'docs/DECISIONS.md']`（正-负-正顺序：全量 → 排除 HANDOFF 与 docs → 再把 DECISIONS 收回），保住 static-ratchet 不断档。
  - **`CHANGELOG.md` 在两种写法下都留在 CI 内**（static-ratchet 锁格式、release.yml 消费它）。
  - ~~已 grep 核实：`docs/` 下被测试读取的只有 `docs/DECISIONS.md`；`HANDOFF.md` 无测试读取（`settings-center-test.mjs:1029` 仅注释引用）。~~ **此断言已于 2026-12-12 复核为误，两处漏读**：
    - `HANDOFF.md` **确有测试读取**——`app/tools/static-ratchet-test.mjs:877` 在 §6f 里读它，并把「HANDOFF 中每一处 `N 条宿主实测事实`」与 `docs/HOST_FACTS.md` 的枚举条数逐项对齐（断言文本见 `:881`）。原引用行核对无误：`settings-center-test.mjs:1029` 确实只是注释。
    - `docs/` 下被真读的不止 DECISIONS：`static-ratchet-test.mjs:866` 读 `docs/HOST_FACTS.md`（计数 + 连续性 `n === i+1`）、`:1048-1049` 断言 `docs/DECISIONS.md` 存在、`:1057` 要求根 `AGENTS.md` 文本内出现 `docs/DECISIONS.md` 与 `retro-digest.mjs`。`agent-contract-test.mjs:162-164` 的 `docs/x/skills/SKILL.md` 是**合成夹具**，不构成对真实 `docs/` 的读取。
    - **推论（推翻本节原写法）**：S1 的两种写法都不安全——简单型打掉 DECISIONS + HOST_FACTS；「严格型」只把 DECISIONS 收回，仍打掉 `docs/HOST_FACTS.md`，而 **`!HANDOFF.md` 这一步本身就把 §6f 唯一的输入面排除在外**（该钉是「改了 HANDOFF 的计数措辞就该红」）。
- tag 打在「代码/CHANGELOG 已绿」的 SHA 上；HANDOFF 的 Ran/Not run 证据闭环作为 **tag 之后的独立批次**落地（与既有「post-tag commit is a new push batch」约定一致）。
- release.yml **零改动**；不使用 job 级跳过，规避 `cancel-in-progress` 取消风险。
- 变更面粗估：`ci.yml` 约 +5 行；无新依赖、无新测试；剩余风险是静态契约文件（`docs/DECISIONS.md`、`CHANGELOG.md`、根 `AGENTS.md`）意外落入排除面——严格型写法 + 一次清单扫描可封住。
- **否决理由（2026-12-12）**：上面那条 grep 核实本身站不住（见上一条更正）。§6f 与锚点棘轮是**仅有的两条以文档为输入的钉**，而 S1 的作用面正好是它们：省下的是一轮 9 分钟的机械活，赔掉的是「文档改了就该红」这件事在本仓的可证性。加上「tag 必须落在祖先」会把闸门从「查 tag SHA」变成「查祖先 SHA」——那是 S2 的活，不是 S1 的。

### S2（完整）：路径分类器 + 闸门按「已验证祖先」判定

- 共享一个路径分类器（脚本 + 单测），CI 用它决定是否跳过，release.yml 用它判定「tag 与最近一个三平台全绿 SHA 之间的 diff 是否全在清单内」。
- 闸门 fail-closed：闸门认可清单 ⊆ CI 忽略清单；漂移只会**拒绝发布**，不会静默放行未测代码。
- tag 可继续等于 tip。
- 变更面粗估：约 50 行脚本 + 测试；release.yml 闸门逻辑重写（当前 8 分钟轮询保留给「找祖先 SHA」）；需处理 Windows flake 重跑（cancelled ≠ pass）与「多个候选祖先」的选序。
- 代价：把「发布前要等 CI」变成「发布前要证明 diff 惰性」，判定逻辑本身成为新的可错点，必须有 Red check。

### 实测（2026-12-12，`gh` 取远端 + 本机跑分，可复算）

**单价样本**：run `48843239836` = 提交 `b907038`，**只改 `HANDOFF.md`**。

| 项 | 实测 |
| :--- | :--- |
| Linux Fast Path | `18:04:52Z → 18:08:15Z` = **3m23s** |
| Windows Fast Path | `18:04:42Z → 18:09:06Z` = **4m24s** |
| macOS Native Relaunch & Launcher Guard | `18:17:58Z → 18:19:21Z` = **1m23s** |
| runner-minutes 合计 | **9m10s / 3 个 job** |
| 墙钟（run createdAt → 末 job 完成） | **15m02s** |
| 其中 macOS 排队（createdAt → job started） | **13m39s**（`runs-on: macos-latest`，`ci.yml:43`，公共 runner） |

**频次**（`git log --since=2026-11-28`，2026-12-12 止）：总 **222** 提交；纯文档面 **44**；只动 `HANDOFF.md` ∪ `docs/**` 且不含 `CHANGELOG.md` 的 **16**；只动 `HANDOFF.md` 的 **8**。折算 `16 × 9m10s ≈ 2.4 runner-小时 / 14 天 ≈ 10.5 分钟/天`。**结论：省下的分钟不是收益主体**——Actions 分钟对个人仓免费，且 macOS 那 13m39s 是排队而非算力。真正的收益只有两条：不占 macOS 队列位、以及下面这条劫持面。
- 口径提醒：以上是**提交**数。S1 的 workflow 级过滤与 S3 的分类器都按 **push 批次**判定（一次 push 里只要有一个非惰性提交就整批跑全量），所以实际可省批次 ≤ 16，取决于推送分组——git 侧不可考，本稿不把它折算成「省了几次 CI」。

**劫持实证**（`gh run list --limit 60` 中 `conclusion=cancelled`）：`2c9a327`（docs ledger，12-10 10:49Z）、`16af613` / `44a8fdb`（dependabot bumps，12-11 17:38Z）。同 ref 的 `cancel-in-progress: true`（`ci.yml:13-15`）意味着**一次纯文档 push 会取消正在跑的代码批次验证**——这才是本议题的真实代价。

**子集成本**：`node app/tools/check.mjs --suite static-ratchet,anchor-claims,docs-contract,agent-contract` → **4/4 通过 / 8.30s / rc=0**；对照 `--fast` 全 13 套 **7.17s**。即「把文档钉再跑一遍」的成本从来不是分钟级，S1 想省的其实只是**与文档无关的那 36 套**。

### S3（2026-12-12 采纳）：纯文档 → 只跑文档契约子集

问题重构：不是「排除 ⇒ 不跑 CI」，而是「改动碰不到产物 ⇒ 跑**恰好能证明文档钉**的那一小撮」。

- **形状**：加一个 `classify` 前置 job（ubuntu，秒级）用 `git diff --name-only` 逐条比对惰性清单，**fail-open 到全量**（任何一条不在清单内即 `docs_only=false`）；三个平台 job **名字与数量都不变**，只把执行内容在「原全量清单」与 `check.mjs --suite static-ratchet,anchor-claims,docs-contract,agent-contract` 之间二选一。
- **为什么这样就同时解掉两轴**：check 名不变、且以 `success` 完成（不是 `skipped`，见 §4：本仓闸门只认 `success`）⇒ [release.yml:29-33] 的 `REQUIRED_CHECKS` 照样命中 ⇒ **tag 可以继续等于 tip**，不需要 S2 的祖先判定。
- **§6f 与锚点棘轮在每一次 push 上都仍活着**：S1 的代价归零，省掉的是与文档无关的重活与 macOS 上的 40 套排队。
- **清单初稿**：`HANDOFF.md` · `docs/**` · `README*.md` · `LESSONS.md` · `AGENTS.md` · `CLAUDE.md` · `CHANGELOG.md` · `CONTRIBUTING.md` · `SECURITY.md` · `INSTALL.md` · `AGENT-INSTALL.md` · `GLOSSARY.md` · `ROADMAP.md` · `CITATION.cff` · `NOTICE` · `website/**`；判据取反更稳——**非惰性 = `app/**` ∪ `.github/**` ∪ `poc/**` ∪ `assets/**`**。注意 `website/**` 里也有跨文件钉（`static-ratchet-test.mjs:860-863` 要求 `assets/social-preview.png` 与 `website/public/social-preview.png` **逐字节相同**），所以「非 app 代码」≠「无钉」——S3 下这类路径照样进子集被判，清单可以放宽。
- **变更面**：`app/tools/check.mjs` **零改动**（`--suite` 已存在，`check.mjs:327-328`）；`.github/workflows/ci.yml` 约 **+25 行**（1 job + 3 处参数选择）；分类器若落成 `app/tools/ci-paths.mjs` 约 +30 行并须登记离线断言。**不引第三方 paths-filter action**（AGENTS 红线：零运行时依赖 + 供应链面）。
- **验收**：Red check 至少两记——① 纯文档 diff 里塞一个 `app/daemon.mjs` → 必须翻全量；② 清单故意漏写 `docs/` → 必须翻全量。本机可证分类器与子集，**证不了 `if:` 与 concurrency 的交互**：首次上线需一次真实 push 观察「docs-only run 是否产出三个 success 的必需 check 名」，这条按惯例记进 `Not run:`。
- **残留风险**：① 分类器误判 → 方向上只会「少跑」，且 fail-open + Red check 兜住，不产生假绿；② job 级 `if` 仍创建 run ⇒ **`cancel-in-progress` 的劫持面没有消除**，只是代价从 9m10s 降到秒级——真要消除得改 concurrency 组（如把 `docs_only` 并入 group key），那是独立的一轴，别和这次混改；③ 本仓未开 branch protection，required-check 语义目前只由 release.yml 自查承担，若将来上 protection 须同步复核。

### 需要拍板的轴（原两轴 + 2026-12-12 新增两条，互相独立）

1. **tag 是否必须等于 tip？** 若可以「tag = 最近绿 SHA，证据闭环随后作为新批次」，S1 足够；若必须 tag = tip，则只能走 S2。
   - **拍板（2026-12-12）**：tag 仍等于 tip。S1 因此出局；S3 靠「保持三个 check 名并以 `success` 完成」把这一轴**绕开**而非回答，S2 的祖先判定不需要实施。
   - **升级为结构必需（2026-12-12 05:13 远端侧证）**：#21 那批是三个提交一次 push，`gh api repos/{owner}/{repo}/commits/<sha>/check-runs` 直接给出 **`68f3930` = 0 条 · `5d2b57c` = 0 条 · `047f87e` = 3 条**（`gh run list --limit 100` 同样只有 tip 一条 run，连 `cancelled` 记录都没有）。也就是说 push 事件只在被推的 ref tip 触发，批次中间 SHA **从未有过 check**，tag 落在中间会让 `REQUIRED_CHECKS` 三项全记 `missing`。故此轴与「是否排除惰性文档」无关，属 push 事件语义；取消形态另见 §6「劫持实证」。
2. **CHANGELOG 是否允许留在 CI 范围之外？** 建议不允许（static-ratchet + release.yml 双重依赖）；这会限制 `docs/**` 类忽略清单能覆盖的面。
   - **拍板（2026-12-12）**：S3 下此轴不再是约束——清单内的路径**照跑文档子集**，`CHANGELOG.md` 的格式断言不会断档。原问题只在「排除即不跑」的框架里成立。
3. **（新增）`concurrency` 组是否随之改写？** S3 保留 job 级 `if`，劫持面只是变便宜没有消失。默认**不动**；若要动，单开一批并单独 Red check。
4. **S3 的实施批次归属**：S3 只改 `.github/workflows/ci.yml`（+ 可选 `app/tools/ci-paths.mjs` 与其离线断言），**零 `app/payload/**`、零 DOM**——按 §6 更正后的口径，它触发的是「重但无生产体改动」那一轮 CI，且首次上线本身要靠一次真实 push 取证。可与 #21 同批，也可独立成批；**注意与「下一个 tag 等 #21 同批」相互独立**：若把 S3 塞进发版批，等于让发布闸门的第一次实跑和 tag 撞在一起。
   - **拍板（2026-12-12）**：**独立成批、tag 之后**。理由即上面那条代价——发布闸门的 `REQUIRED_CHECKS` 命中与 S3 的新旧两形状混在一批，红了分不清是闸门还是分类器。落地后果：S3 那批**本身**要走一次全量三平台（它是 `.github/**` 改动，按清单属非惰性），并在那次 push 上观察「一个纯文档后续 push 是否产出三个 `success` 的必需 check 名」——这条观察只能延到 S3 之后的下一次文档批次，故 S3 批的 `Not run:` 会带一项「子集路径未经真实 push 验证」，属预期而非疏漏。

## 7. 证据质量

- 已验证（原文）：Node test-linux.yml、Vite ci.yml/publish.yml、Prow skip_if_only_changed 与 Tide 文档、Chromium cq.md、Mozilla taskgraph.md/optimization、GitHub 三篇 Docs、tj-actions 安全公告、semantic-release/git README、release-please #766 标题。
- 未取到：Go TryBots 的「按变更文件选择」一手文档（wiki 已迁移，只拿到 SlowBots 页与 x/build issue 标题作旁证）；Homebrew 当前测试 workflow（master 路径 404，未再追）；Kubernetes 仓内真实的 `skip_if_only_changed` 配置（只有 Prow 文档示例）。
- 本仓推断（非文档原文）：job 级跳过 + `cancel-in-progress` 会取消在跑代码 run——由 GH 并发语义 + 本仓配置推得，未做活体实验。**2026-12-12 补：这条已由远端记录侧证**——`gh run list --limit 60` 中 `2c9a327`（docs ledger）与 `16af613`/`44a8fdb`（dependabot）均为 `conclusion=cancelled`，且同 ref 只有一个并发组。S3 保留 job 级 `if`，故**这条风险不被 S3 消除**，只是单次代价从 9m10s 降到秒级；要消除须改 `concurrency` group key（§6 残留风险 ②）。
- **已核（本仓代码，2026-12-12 复核轮）**：`static-ratchet-test.mjs:865-883`（§6f 跨文件计数钉，同时读 `docs/HOST_FACTS.md`@866 与 `HANDOFF.md`@877）、`:1010`（LESSONS 150 行预算）、`:860-863`（social-preview 逐字节同步）；`anchor-claims-test.mjs:264-269`（本仓 `gated === 0` 棘轮）；`check.mjs:327-328`（`--suite` 早已存在 ⇒ 子集无需新代码）；`agent-contract-test.mjs:162-164` 的 `docs/` 命中经逐行读确认为**合成夹具**。
- **实测（2026-12-12）**：§6「实测」四个小节的取数命令逐条可复算——远端 `gh run view 48843239836 --json jobs` / `gh run list`、本机 `git log --since=2026-11-28 --name-only` 分类、`node app/tools/check.mjs --suite …` 与 `--fast` 跑分（`--fast` 两轮 5.80s / 7.17s；子集 8.30s，其中 `anchor-claims` 占 7.80s）。
- **本稿的已知错误与修正**：§6 S1 原文「`HANDOFF.md` 无测试读取」为**误**（漏掉 `static-ratchet-test.mjs:877`）；「`docs/` 下被测试读取的只有 `docs/DECISIONS.md`」同样不完整——原 grep 未覆盖 `readFileSync(join(REPO_ROOT, 'docs', 'HOST_FACTS.md'))` 这类**路径分段拼接**写法。两处已就地以更正块替代，并且该更正直接证伪 S1 的「严格型」写法（只把 DECISIONS 收回会打掉 §6f）。
- **另记一条本稿差点写错的推断（2026-12-12）**：初见「#21 批三个提交里两个 0 run」时我把它归入 `cancel-in-progress` 劫持证据——查核后**不成立**：`gh run list` 里根本没有该批的取消记录，且 `check-runs` 计数 0/0/3 说明中间 SHA 从未触发过 workflow。已改记为 push 语义（见 §6 轴 1 侧证），与本稿的取消型证据（`44a8fdb`/`16af613`/`2c9a327`）分开列。**教训**：「没有 run」有两种成因，只有 `conclusion=cancelled` 那条才叫劫持。
- **已核（远端日志 + 本机对拍，2026-12-12 05:13）**：tip run `48874714320` = `047f87e` 三 job 全 `success`（Linux 189s / Windows 280s / macOS 87s 墙钟）；逐 job 数 `##[group]anchor-claims` 段内 `PASS` 行得 **Linux 53 · Windows 53 · 0 FAIL**，与本机 `check.mjs --suite anchor-claims` 的 **53 passed** 逐字相同——并发会话写进 HANDOFF 的那行「CI 后补」数字对得上。本机 `probe-anchors --claims` 终态 **gated 0 · judgement-only 209 · era-only 6**、`--strict` 退 **0**；`boot.js` 代际 **`d800d0d7c04696a6` / 19,330 行 / 930,630 B** 与 `v0.24.0` 发布记录一致 ⇒ `v0.24.0..HEAD` 无载荷改动，下一版属纯治理/门禁增量（版本号口径归维护者）。

## 8. 来源

- https://raw.githubusercontent.com/nodejs/node/main/.github/workflows/test-linux.yml
- https://raw.githubusercontent.com/vitejs/vite/main/.github/workflows/ci.yml
- https://raw.githubusercontent.com/vitejs/vite/main/.github/workflows/publish.yml
- https://docs.prow.k8s.io/docs/jobs/（skip_if_only_changed 示例）
- https://github.com/kubernetes/test-infra/blob/master/prow/cmd/tide/README.md（条件要求语义）
- https://chromium.googlesource.com/chromium/src/+/main/docs/infra/cq.md
- https://raw.githubusercontent.com/mozilla-firefox/firefox/main/taskcluster/docs/taskgraph.md
- https://docs.github.com/en/actions/how-tos/manage-workflow-runs/skip-workflow-runs
- https://docs.github.com/en/actions/how-tos/troubleshoot-workflows/troubleshooting-required-status-checks
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue
- https://github.com/advisories/GHSA-mrrh-fwg8-r2c3
- https://github.com/semantic-release/git（README：`[skip ci]` 默认行为）
- https://github.com/googleapis/release-please/issues/766
