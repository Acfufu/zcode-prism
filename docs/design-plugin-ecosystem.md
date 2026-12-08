# 设计方案：本体功能 + 社区插件自选（插件生态评估）

> 状态：**评估 / 设计草案**（2026-12-09）。未实施、未新增运行时代码、未改动 `docs/DECISIONS.md`。
> 本文是"能不能做、按什么治理形状做、代价是多少"的深度评估；是否立项、首发范围与时间点由人类拍板（见 §9）。
> 参照系为同作者的 `magpie` / `magpie-plugins` 两仓（只读借鉴治理形状，不引入任何依赖、不拷贝代码）。

## 0. 结论摘要

### 0.1 与第一轮结论的关系

第一轮曾给出"zcode-prism 不适合改造成社区 JS 插件形态"的结论。以 magpie / magpie-plugins 的治理形状复核后**修正**为：

> **有条件可行——前提是插件运行时归 daemon / Omni 网关所有，绝不进入宿主渲染层同上下文。**

保留不变的判断：**渲染层同上下文插件（任意 JS 注入宿主页面）永久否决**（理由见 §3）。改变的判断：在 daemon / 网关一侧，"本体 + 社区插件自选"可以在现有硬红线（零 npm、单 IIFE、静态棘轮、零磁盘篡改）内成立——代价是新增一套生命周期、一个契约版本门和一个社区仓库的维护面。

### 0.2 四条硬结论

1. **真正的成本不在"运行时"，而在三处机械门禁的可枚举性**：单 IIFE 无 loader（`app/payload/build.mjs:98-100` 纯字符串拼接）、静态卸载对称（`daemon.mjs:91-110` + `01-core-runtime.js:326` 两处硬编码清单）、零 eval 单哈希注入（`daemon.mjs:84-85`）。任何动态第三方代码若进入渲染层，这三处同时失守。
2. **渲染层唯一的合法插件载体是"一个自家容器 + 沙盒子帧"**：容器 ID 加入 `zpSweepStale` 与 `UNMOUNT_SNIPPET` 两处清单后，静态棘轮 §2/§8 不需要为"动态插件 DOM"开任何口子。
3. **可借鉴 magpie 的不是代码而是四项治理决策**：核内 runtime + 类型化通道 + 版本化契约（`API "^1"` vs host `"1.0"`）+ **社区仓充当风险与法务气隙**（非官方订阅类插件移出核心仓，避免核心被连带封禁）。
4. **首发应止步于 L0（声明式包）**：主题 CSS 包、设置预设、数据包。L1（沙盒页）与 L2（受限子进程）各自引入新的安全叙事，建议在 L0 的生产反馈之后再分别立项。

### 0.3 一句话建议

若目标是"用户自选"，优先做实 L0 + 一个可审计的 registry 索引；L1/L2 先写契约不写实现。若评估后判定维护成本高于收益，**维持现状（custom.css + Discussions 分享）也是合理终局**——现状已覆盖约 70% 的"自选外观/数据"诉求。

## 1. 参照系：magpie / magpie-plugins 的治理形状

以下事实取自本机 `~/Codehub/magpie` 与 `~/Codehub/magpie-plugins`（只读，非本仓依赖）：

| 治理决策 | magpie 侧证据 | 可迁移到 zcode-prism 的形态 |
| :-- | :-- | :-- |
| 核内插件运行时，不外包 | `internal/pluginrt` 注册表 + Manifest（`ID`/`API`/`Requires`/`Provides`/`Essential`/`InUse`/`Apply`/`Parts`/`SetAt`/`Defaults`/`Settings`/`Client`） | daemon 侧一个 `app/plugins.mjs`（纯校验/发现）+ `prismctl plugin` 子命令 |
| 版本化契约 | 插件声明 `API "^1"`，宿主报 `"1.0"`；caret 范围匹配 | `PRISM_PLUGIN_API = '1'`，manifest `api: "^1"`，主版本不符拒载 |
| 生命周期与失败隔离 | `Reconcile`：off→pending→active→failed→disposed，逆序 dispose，单个失败不拖垮其他 | 同构状态机；L0 fail-open（坏包跳过），L1/L2 fail-closed |
| 预设集合 | `plugins.yml` 的 essentials / all 两档 | registry 的 `presets: ["essentials"]` 标记，首发只有 essentials |
| 设置 schema 归核 | `SchemaOf` 生成设置面板 | 插件设置由核内表单渲染（读 manifest 的 `settings` 声明），插件不渲染任意 UI |
| 社区仓 = 风险气隙 | `packages/*` monorepo + `registry.json` 目录 + `scripts/check.mjs` 免签校验 + 法务隔离（非官方订阅移出核心仓） | 独立 `zcode-prism-plugins` 仓；核心仓永不收录灰色服务插件 |
| 自有分发 | npm trusted publishing + `dist` 分支兜底（tgz + `index.json` + sha512） | **不可用 npm**（零依赖红线）：registry + `SHA256SUMS` + tgz，`prismctl plugin add` 校验后落盘 |

**分发是最大分歧点**：magpie-plugins 依赖 npm 生态；zcode-prism 的零 npm 红线意味着必须自建"registry 索引 + 校验和 + 原子落盘"这条最小分发链（参考现有发布产物的 `SHA256SUMS` 机制，见 `app/release-manifest.txt` 与 `user-artifact-test.mjs`）。

## 2. 现状约束清单（带 file:line）

### 2.1 注入模型

- 载荷是 46 个有序模块的**纯字符串拼接**，无 transform、无 eval、无模块加载器：`app/payload/build.mjs:36`（`MODULES`）、`:98-100`（`buildBundle` = `join('')`）。
- daemon 注入单一哈希字符串：`BOOT_HASH`（16 位 SHA-256，`daemon.mjs:84`）+ `BOOT_SOURCE`（`:85`），热升级靠哈希比对（`:1355`）。任何"按需拼入第三方代码"都会让哈希语义失效。

### 2.2 三处静态门禁

| 门禁 | 位置 | 锁死的语义 |
| :-- | :-- | :-- |
| 卸载对称 | `daemon.mjs:91-110`（`UNMOUNT_SNIPPET`）+ `01-core-runtime.js:326`（`zpSweepStale`） | 顶层 DOM ID / `data-zprism*` / CSS Highlights / `--zprism-sync` 必须两处对称列出 |
| 顶层 ID 提取 | `static-ratchet-test.mjs` §2（约 :389-437） | 从 `boot.js` 静态提取 `.id =` 赋值，与上述两份清单比对 |
| 零依赖路径 | `static-ratchet-test.mjs` §6a（:714-779） | 仅 `website/package.json` 放行；根 / `app/` / `poc/` 的 `package.json`、`node_modules` 一律拦截（仅扫描 git 跟踪文件） |
| 能力根归属 | §8（约 :1085-1114） | `ZP_CAPS` 的 roots 必须真实存在于宿主 |
| localStorage 披露 | §10 | `__zprism-*` 前缀键必须登记披露 |

### 2.3 信任边界

`SECURITY.md:49-52` 已声明：注入载荷以宿主渲染层权限运行、宿主无严格 CSP、`custom.css` 不得 `@import` 远程样式。这是"渲染层同上下文不可外包"的既有证据，新方案不得弱化它。

### 2.4 已有的"插件化"雏形（可复用资产）

| 资产 | 位置 | 对插件体系的意义 |
| :-- | :-- | :-- |
| 能力表 `ZP_CAPS` | `01-core-runtime.js:144-182` | 已是"needs/provides/na/degraded/failed"的自选+自检模型；插件可复用同一状态语义 |
| 设置桥白名单（9 键） | `config-bridge.mjs:82-92` | 写路径已是"有界、归一化、丢弃未知键"；插件设置必须走同构的独立命名空间，**不得扩这 9 键** |
| `custom.css` 热重载 | `custom-css.mjs` + `daemon.mjs:121/389`（TOCTOU 安全读 + `dev:ino` 复检） | L0 主题包的直接先行者：多文件版 = 每包一个 `theme.css`，同 watcher 模式 |
| Omni 沙盒挂载 | `omni.mjs:4xx`（192 位路径 token）与 CSP 分流 `:1333-1334`（`sandbox allow-scripts…` vs `default-src 'none'; sandbox`） | L1 页面载体的现成通道：`/sandbox/*` 自鉴权先于全局门（`:677-745`） |
| 发布产物模型 | `app/release-manifest.txt` + `user-artifact-test.mjs` | 自有分发链的格式先例：清单 + SHA256 + 平铺包 |

## 3. 为什么渲染层同上下文插件永久否决

四个结构性冲突，任何一个单独成立就足以否决：

1. **无 loader**：单 IIFE 没有模块边界、没有命名空间隔离、没有卸载钩子；第三方代码与核内代码共享全部闭包与全局。
2. **静态卸载不可枚举**：插件新增任意顶层 ID / `data-zprism*` 属性就无法满足 §2 对称清单；给棘轮开口子等于废弃整条防线。
3. **哈希注入语义**：`BOOT_HASH` 是"核代码完整性"的锚；动态拼入第三方代码后哈希不再代表任何可审对象。
4. **信任边界**：以宿主渲染层权限运行任意社区 JS = 直接读取 DOM 里的会话内容、可发任意网络请求；`SECURITY.md` 现有威胁模型无法表述这种风险。

此外还有战略理由：`docs/DECISIONS.md:13` 已拍板**不并行双轨维护 ZCode 官方扩展壳（Phase 4）**。自建渲染层插件运行时等于在官方扩展壳之外再开一条平行轨道，与该决策冲突。

> 渲染层唯一允许的形态：核内代码创建**一个**容器（如 `#zprism-plugin-host`），插件内容只以**沙盒子帧**（L1）出现在容器内；容器自身列入两份卸载清单，插件 DOM 永远不是顶层。

## 4. 三层插件模型

| 层 | 载体 | 能力 | 生命周期归属 | 隔离 | 失败语义 | 门禁影响 |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| **L0 声明式** | 纯数据文件：`theme.css` / `preset.json` / `data.json` | 外观主题、9 键设置预设、数据包（峰谷规则、上下文容量、区域家族） | daemon 发现 + 核内应用器 | 无代码执行；值域由核内白名单归一化 | fail-open（坏包跳过并上报） | 几乎为零：沿用 custom.css watcher 模式；设置预设走既有 setter |
| **L1 沙盒页** | 网关托管的静态页（HTML/CSS/JS），装入 `#zprism-plugin-host` 的 iframe | 只读展示 + 受限交互；经 `postMessage` 桥读取核定数据子集 | daemon/网关挂载，核内容器持有 | opaque origin、`connect-src 'none'`、声明式 permissions | fail-closed（挂载失败即移除 iframe） | 新增 1 个顶层容器 ID（两处清单）；复用 `/sandbox/*` 通道 |
| **L2 受限进程** | 独立 Node 脚本，`child_process.spawn(process.execPath)`，stdio JSON 协议 | daemon 侧数据加工/导出/桥接；无宿主 DOM 访问 | daemon 启停，超时/退出即回收 | 独立进程、scrubbed env、无模块解析（禁 `node_modules`） | fail-closed + 退避重启上限 | 不触碰渲染层；新增 daemon 子模块与配置命名空间 |

**明确不进入任何层的形态**：

- 渲染层同上下文任意 JS（§3）；
- npm 包 / `node_modules` 解析（与零依赖红线冲突）；
- 修改宿主 `ZCode.app` / `asar` / `zcode.cjs`；
- 远程 `@import` / 远程脚本（`SECURITY.md` 既有禁令）;
- 需要写接口/核销的灰色服务集成（社区仓也不收，见 §6.3）。

## 5. 契约草案

### 5.1 manifest（每包根目录 `plugin.json`）

```json
{
  "id": "com.example.aurora-theme",
  "name": { "en": "Aurora Theme", "zh": "极光主题" },
  "version": "1.0.0",
  "api": "^1",
  "kind": "theme",
  "requires": [],
  "provides": ["theme:aurora"],
  "essential": false,
  "settings": { "vars": { "type": "object" } }
}
```

- `api` 语义对齐 magpie：插件写 caret 范围，宿主报 `PRISM_PLUGIN_API = '1'`；主版本不符**拒载并上报**，不做尽力兼容。
- `kind` 白名单：`theme` / `preset` / `data`（L0）、`page`（L1）、`service`（L2）。未知 kind 拒载。
- `id` 反域名 + 字符集 `^[a-z0-9][a-z0-9.-]{2,63}$`，防路径穿越（落盘目录名直接用 id，必须过此门）。

### 5.2 生命周期

```
off → pending → active → failed → disabled
```

- 逆序 dispose（后启先停）；单包失败只标记自身，不影响其他包与核功能。
- L0 应用失败 → `failed` 并回滚到上一份已生效值；L1 挂载失败 → 移除 iframe；L2 非零退出 → 退避重启（30s/60s/120s，3 次后 `failed`）。
- 状态经既有推送通道展示在设置卡"插件"分页（新增 1 个 tab，见 §8）。

### 5.3 权限模型

| 层 | 读 | 写 | 网络 |
| :-- | :-- | :-- | :-- |
| L0 | 无（数据即内容） | 无效（核内应用器归一化后生效） | 无 |
| L1 | 核推入的**数据子集**（manifest `permissions` 声明，如 `usage:summary`） | 无（只读展示） | `connect-src 'none'`，桥只走 `postMessage` |
| L2 | 核注入的 stdio 输入 | 核校验后的 stdio 输出 | 默认禁止；manifest 显式 `network: "loopback-only"` 时才放行 127.0.0.1 |

**诚实边界**：L2 是同用户进程，不是沙箱——它能读 `~/.zcode/**`。因此 L2 的安全叙事只能是"可审计的社区代码 + registry 审核 + 校验和锁定"，不能宣称机密性隔离。L1 的隔离是真实浏览器隔离，可信度显著高于 L2。

### 5.4 配置命名空间

- 插件状态与设置**不进入** `config.json`，落在 `<stateDir>/plugins/<id>/`（`stateDir` 由 `platform.mjs:61-76` 决定，已天然在仓库外、不被 §6a 跟踪）。
- daemon 新增 `plugins.json` 索引（启用/禁用/版本/校验和），原子写；损坏时回退空索引并上报，绝不阻断 daemon 主循环。
- 设置卡的 9 键桥白名单**保持不变**；插件设置由 daemon 直接管理并经推送通道只读下发。

### 5.5 单一宿主容器（L1 专用）

- `#zprism-plugin-host`（`data-zprism-owned`）由核内创建，同一时刻最多一个激活页插件；切换插件 = 换 iframe `src`，不新增顶层节点。
- 必须对称补齐三处：`zpSweepStale` 清单、`UNMOUNT_SNIPPET` 清单、静态棘轮 §2 提取比对（这是常规动作，不是开口子）。
- 数据桥：`postMessage` + 每次挂载生成的随机 `channel` 值；iframe 侧桥脚本由网关注入（复用 sandbox 注入模式），不接受插件自带网络层。

### 5.6 分发（零 npm）

```
zcode-prism-plugins/
  registry.json          # { version: 1, plugins: [{ id, kind, package, sha256, summary{en,zh}, provides, presets }] }
  packages/<id>/...      # 源码 + 每包测试
  dist/                  # 发布分支产物：<id>-<version>.tgz + index.json（含 sha256）
```

- 安装：`prismctl plugin add <id>` → 取 registry → 下载 tgz → 校验 sha256 → 解到 `plugins/<id>/`（临时目录 + 原子 rename，沿用 TOCTOU 纪律）→ 校验 manifest → 落索引。
- 无 npm、无 `node_modules`、无 install 脚本执行；tgz 内容白名单（`plugin.json` + 声明文件 + 可选 `tests/`）。
- 卸载：`prismctl plugin remove <id>`，只删 `plugins/<id>/` 与索引条目，**不碰任何用户数据**。

## 6. 仓库治理：`zcode-prism-plugins`

### 6.1 定位

社区仓 = **第三方代码的登记处与审核线**。核心仓只保留 runtime 与契约，不含任何具体插件。首发目录只收 L0（主题/预设/数据包），L1 页面插件需逐包人工审核后入 registry。

### 6.2 审核机械

- `scripts/check.mjs`：以宿主同一份校验器加载每包 manifest 与内容白名单（免签、离线、零依赖），PR 必须全绿。
- 每包必须有测试（L0：归一化后值域断言；L1：桥权限面断言）。
- registry 合并即发布；`dist` 分支保存 tgz 与 `index.json`，sha256 与 registry 交叉校验。

### 6.3 法务气隙

- `reference/` 净室边界不变：任何 GPL 上游代码不得进入任一仓库的 `packages/`。
- 非官方订阅/核销类集成**核心仓与社区仓都不收**——沿用 magpie 的隔离逻辑：这类插件的风险不应传导至本体。
- 插件不得捆绑密钥、不得代持账号；配置里只允许出现用户自填的本地端点。

### 6.4 对本仓门禁的影响

- 运行时插件目录在 `stateDir`（仓库外），§6a 零依赖拦截**无需修改**。
- 社区仓独立持有自己的 CI 与 `package.json`（如有）——那不属于本仓红线范围；本仓零依赖不变。
- 本仓仅新增：runtime 模块、`prismctl plugin` 子命令、设置卡 tab、契约文档、离线套件与 manifest 条目。

## 7. 安全与威胁模型（按层）

| 威胁 | L0 | L1 | L2 |
| :-- | :-- | :-- | :-- |
| 恶意代码执行 | 不可能（纯数据） | 限于 opaque origin 沙盒，不能触宿主 DOM / 网关页面 | **可能**（同用户进程）；靠审核+校验和+版本锁定，不宣称隔离 |
| 路径穿越 / 覆盖 | id 字符集 + 目录名白名单 | 同左 | 同左 + cwd 钉死在包目录 |
| 数据外泄 | 无网络面 | `connect-src 'none'`，桥只收核允许字段 | 除显式 loopback 声明外禁网 |
| 供应链 | sha256 锁定；registry 审核 | 同左 | 同左；`dist` tgz 与索引交叉校验 |
| DoS（挂/刷） | 坏包跳过 | iframe 可随时移除；消息速率上限 | 超时 kill + 重启退避上限 |
| 设置污染 | 核内归一化，非法值落默认 | 无写面 | stdio 输出过核校验后才生效 |

`SECURITY.md` 需在实施时追加一节"插件信任分级"，把上表定稿为对外承诺；L2 的"非沙箱"表述必须显式写给用户。

## 8. 分期与变更面

> 变更面为**估算范围**（按现有文件粒度），实施前逐项复核。

| 阶段 | 内容 | 触及文件 | 新增文件 | 门禁动作 |
| :-- | :-- | :-- | :-- | :-- |
| **P0（半天）** | 契约定稿：manifest schema + `PRISM_PLUGIN_API` + 校验器（纯函数） | — | `app/plugins.mjs`（~250 行）、`app/tools/plugins-test.mjs`、check.mjs 注册 1 条 | 无 payload 变更 |
| **P1（L0 首发）** | 发现/应用主题包与预设；设置卡新增"插件"tab；`prismctl plugin list/enable/disable/remove` | `19c-settings-schema.js`（tab+行）、`19b`（渲染钩子）、i18n 两份、`prismctl`、`daemon.mjs`（watcher 接线）、`release-manifest.txt` | `app/plugin-store.mjs`（~300 行）、必要时 `prismctl` 子命令块 | payload 重建 + `UNMOUNT_SNIPPET`/`zpSweepStale`（若新增容器）；`payload-build-test`、`settings-center`、`static-ratchet` |
| **P2（L1）** | 页面插件挂载/桥/权限面 | `01-core-runtime.js`（容器+清扫）、`daemon.mjs`（卸载清单）、`omni.mjs`（plugin 静态服务路由） | `app/plugin-bridge.js`（注入桥） | 两处清单对称 + 新活体套件 |
| **P3（L2）** | 子进程管理/stdio 协议/退避 | `daemon.mjs`（启停接线） | `app/plugin-proc.mjs` | `doctor` 增插件健康项 |
| **社区仓** | registry + check + dist + 首批 3–5 个 L0 包 | — | 独立仓库 | 与本仓 CI 解耦 |

P1 是**唯一同时触发 payload 重建与版本发布面**的阶段；若只想验证需求，可以只做 P0 + 手工目录演练（不建 UI），两周内可得到真实使用信号。

## 9. 开放决策（人类主权，本文不代拍）

| # | 问题 | 选项 | 我的倾向（仅供参考） |
| :-- | :-- | :-- | :-- |
| Q1 | 是否立项 | A 不立项，维持现状；B 只做 P0+P1；C 全量三层 | B —— 用 L0 实测"自选"需求真伪，再决定 L1/L2 |
| Q2 | 设置入口 | A 设置卡新增 tab；B 只走 `prismctl`；C 两者 | C（CLI 先行，UI 跟随） |
| Q3 | 社区仓时机 | A 与 P1 同步开；B P1 稳定后另开 | B —— 避免契约未稳就冻结社区面 |
| Q4 | L1 数据面 | A 只读展示；B 允许声明式交互（表单回写配置） | A —— 回写面需另立威胁模型 |
| Q5 | L2 是否保留 | A 砍掉；B 仅保留给"导出/加工"类 | B，且永不默认启用 |
| Q6 | 版本门严格度 | A 严格 major 匹配（magpie 同款）；B 尽力兼容 | A |

## 10. 明确不在范围

- ZCode 官方扩展壳（Phase 4）——`DECISIONS.md:13` 已延后，本方案不改变该判断；
- 渲染层同上下文任意 JS（永久否决，§3）;
- npm / `node_modules` 分发或解析；
- 插件市场托管服务、签名基础设施（首发只用 sha256 + registry 审核）;
- 修改 `docs/DECISIONS.md` 中任何既有条目；
- 宿主 `ZCode.app` 任何写操作。

## 11. 测试计划（实施时执行）

- **离线**：`plugins-test`（manifest 校验：id 字符集/路径穿越、api 范围、kind 白名单、坏 JSON）、`plugin-store`（原子落盘、索引损坏回退）、`plugin-l0`（归一化值域与回滚）；社区仓自带 `check.mjs`。
- **活体**：`uitest-plugin-host`——挂载/切换/移除 L1 iframe，断言容器存在性与插件 DOM 不在顶层；设置卡 tab 在 `settings-center-test` 扩展断言。
- **Red check**（按 LESSONS 纪律）：manifest 拒载断言须在"临时放宽校验"的旧行为上精准变红；容器卸载断言须在"删掉 UNMOUNT_SNIPPET 对应项"时变红。
- **Break check**（安全/代际类）：路径穿越守卫、api 主版本门、L2 退避上限各做一次改坏-变红。
- **制造态三件套**：插件"启用/禁用/失败"三态 UI 必须在真实挂载下截图互异，来源取自 daemon 推送快照，不得凭印象手写。

## 12. 证据索引

| 主题 | 文件:行 |
| :-- | :-- |
| 单 IIFE 拼接 | `app/payload/build.mjs:36,98-100` |
| 哈希注入 | `app/daemon.mjs:84-85,1355` |
| 卸载对称两清单 | `app/daemon.mjs:91-110`、`app/payload/src/01-core-runtime.js:326` |
| 静态棘轮 §2/§6a/§8/§10 | `app/tools/static-ratchet-test.mjs:389-437,714-779,1085-1114` |
| 设置桥 9 键白名单 | `app/config-bridge.mjs:82-92` |
| 能力表 | `app/payload/src/01-core-runtime.js:144-182` |
| 设置卡 tab 结构 | `app/payload/src/19c-settings-schema.js:14,31-34,62` |
| Omni 沙盒/CSP | `app/omni.mjs:677-745,1333-1334` |
| custom.css 热重载 | `app/daemon.mjs:121,389`、`app/custom-css.mjs` |
| 信任边界声明 | `SECURITY.md:49-52` |
| 扩展壳延后决策 | `docs/DECISIONS.md:13` |
| 发布产物清单模型 | `app/release-manifest.txt`、`app/tools/user-artifact-test.mjs` |
| 状态目录 | `app/platform.mjs:61-76`、`app/daemon.mjs:112-121` |
| magpie 插件运行时（只读参照） | `~/Codehub/magpie/docs/subsystems/plugin-runtime.md`、`gateway-middleware.md` |
| magpie-plugins 目录与审核 | `~/Codehub/magpie-plugins/registry.json`、`scripts/check.mjs`、`scripts/dist.mjs` |
