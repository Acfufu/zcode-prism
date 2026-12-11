# app/payload/AGENTS.md — 注入载荷开发规范

> 继承根目录 [AGENTS.md](../../AGENTS.md)。本文件仅涵盖 `app/payload/`（主渲染层载荷 `src/ → boot.js` 与沙盒载荷 `sandbox.js`）的专项约束。

## 1. `src/ → build.mjs → boot.js` 机械拼接模型

- **唯一编辑面**：只改 `app/payload/src/00..20*.js`；**严禁直接编辑 `app/payload/boot.js`**。
- **文档锚点只指源文件**：`app/payload/boot.js` 是拼接产物，任何载荷改动都让整片行号漂移，所以文档与台账里的载荷锚点一律写 `app/payload/src/NN-xxx.js:LINE`；产物行号只可以散文形式出现（如「产物第 1031 行」），`anchor-claims-test.mjs` 对 tracked 文档的产物锚点直接判红。
- **清单真源**：`app/payload/build.mjs` 中的 `MODULES` 数组是唯一拼接顺序真源，文件名必须零填充升序且与磁盘 `src/*.js` 100% 集合相等（多出孤儿文件或缺失都会导致构建与测试失败）。
- **单 IIFE 共享作用域**：`build.mjs` 做零转换纯文本拼接（`boot.js === cat src/00..src/20`），全部模块共处一个外层 IIFE 函数作用域内。跨接缝的 `var` 初始化与 helper 依赖对顺序敏感——除非明确核查依赖，否则不要重排 `MODULES`。
- **行尾与体积棘轮**：
  - 每个模块文件必须以 `\n` 结尾（防止接缝粘行）。
  - 单模块硬上限 **1,200 行**（`payload-build-test.mjs` 强制）；接近上限时在下一个 `/* ---- 段横幅 ---- */` 处拆出新模块并登记进 `MODULES`。

## 2. 注入契约与 `document-start` 纯声明纪律

以下不变式同时受 `payload-build-test.mjs` 与 `static-ratchet-test.mjs`（含 `node:vm` 仿真）双门禁保护：

- `var PRISM_HASH = '';` 在拼接后的 `boot.js` 中**必须且只能出现一次**（`daemon.mjs` 用字符串替换写入 16 位 SHA-256 指纹）。
- `var PRISM_VERSION = 'X.Y.Z';` 必须是合法 SemVer，且声明位置必须早于首次 `if (window.__zprism)` 守卫。
- 整个 payload 必须包裹在 `var zpBootMain = function () { ... };` 内，并在 `20-boot.js` 末尾通过 `document.readyState === 'loading'` 延迟到 `DOMContentLoaded` 执行。
- **顶层零 DOM 触碰**：`Page.addScriptToEvaluateOnNewDocument` 在 `document-start` 执行时，连 `document.documentElement` 都是 `null`（`body`/`head` 亦然），异常会被 Chromium 静默吞掉。顶层只许纯声明，一切 `observe`/`querySelector`/`appendChild` 必须落在 `zpBootMain` / `zpStart` 或导出方法内。
- **窗口守卫**：`00-header.js` 入口的 `windowKind`（拒绝 `update-status` 等辅助弹窗）与 `#/update-status` 守卫不可移除。

## 3. 代际隔离与资源回收（热升级零泄漏）

同文档在热升级或测试重注期间可能存在历史闭包，必须遵守双保险：

1. **代际哨兵 `zpStale()`**：`ZP_GEN` 在 `zpStart()` 挂载期（而非 eval 顶层）递增写入 `window.__zpGen`。所有长生命周期监听、定时回调、异步回写都必须检查 `zpStale()`，旧代闭包自动变哑。
2. **统一回收 `window.__zpCleanup`**：凡挂载在宿主上的定时器、Observer、全局事件监听、rAF、WebGL2 上下文（`deleteBuffer`/`deleteProgram`/`WEBGL_lose_context`）等，必须通过 `01-core-runtime.js` 提供的 `zpAddObserver` / `zpAddInterval` / `zpAddEvent` / `zpAddDisposer` 注册，确保热升级与卸载 100% 释放，稳态零空转。
3. **重入查重**：各子模块 `*Build()` 必须幂等（先清理同名 `<style>` 或已有节点再建，避免重复堆叠）。
4. **偏好变更要走重绘闭包（LESSONS #3 升格，2026-12-04 / 05 / 09 三度同源）**：`setUiLang()` 这类偏好入口必须列举并重绘**所有 open 态覆盖层**（`*RefreshIfOpen()` 家族 + `vialRefreshOpenPop()`），或显式声明「延后到下一次数据推送」并在推送路径补齐。只在打开时一次性渲染本地化字符串的浮层（如 `tpsDashOpen()` → `tpdRender()`）若不在入口重绘就会留旧语言。对应断言必须**先开层、再只调偏好、中间不得 `setData`**——推送路径本身会重绘，带着推送的矩阵测不到这个缺口。已知未收口：`08j-compact-submit.js` 无 `RefreshIfOpen` 入口；`ctxData` 为空时 `*RefreshIfOpen` 家族被 `if (ctxData)` 整段跳过。

## 4. 卸载闭合对称门禁

新增任何可挂载物后，必须同步更新两处清理清单，否则 `static-ratchet-test.mjs` 直接失败：

- `app/payload/src/01-core-runtime.js` 的 `zpSweepStale()`
- `app/daemon.mjs` 的 `UNMOUNT_SNIPPET`（**切记不要在 `UNMOUNT_SNIPPET` 与 `PORT_FILE` 之间插入新常量**）

覆盖范围包括：所有 `zprism-*` 顶层节点/样式 ID、`[data-zprism-owned]` 元素、宿主根/节点上的 `data-zprism*` / `data-zp-*` 属性、`CSS.highlights` 名称、`--zprism-sync` 属性、以及 Shadow DOM 内标记 `__zprism` 的 `adoptedStyleSheets`。

## 5. 样式与色值棘轮

- UI 样式优先消费宿主 247 个 `--color-*` 语义变量（可写 `var(--color-xxx, fallback)`，scanner 自动豁免 `THEMES` 定义块、`:root` token 定义块与 `var()` 回退色）。
- 裸色值总数锁死在 `app/tools/ratchet-baseline.json`（超基线 FAIL；低于基线会提示可运行 `node app/tools/static-ratchet-test.mjs --update-baseline` 收紧）。
- 宿主常驻浮件层级遵循 `html[data-zp-layer="normal"]` 开关约定：常驻三件（HUD/珠子/试管/大纲入口）降档为 `42/41/40`，召唤件（面板/菜单/弹窗）保持顶格。
- **窄栏网格防爆（LESSONS #2 升格，2026-12-05 / 06 / 09 三度返工）**：`repeat(N,1fr)` 等价 `minmax(auto,1fr)`，min-content 地板会让轨道**永不收缩**，长标签与大数字在窄窗把卡片顶过右边界。固定列数的行/网格必须 `repeat(N,minmax(0,1fr))` + 子项 `min-width:0`（或断点降列），并在 360–440px 制造态用「计算轨道宽度 + 位图互异」双证；`repeat(auto-fit,minmax(Npx,1fr))` 的轨道数只由容器宽度推导，4 项窄窗会排成 3+1 孤儿行，不能当作防爆手段。

## 6. `sandbox.js` 独立沙盒载荷

- 面向 `zcode-sandbox://plugin-*` 跨源 iframe（MCP Apps / Gen UI / Extension Views），与 `boot.js` 独立。
- 同样必须遵守 `document-start` 纯声明、`SANDBOX_UNMOUNT_SNIPPET` 对称清理，且**裸色值基线锁死为 `0`**。
- 仅同步主题 CSS token 与 `--zprism-sync`，刻意不注入 Omni 路径高亮或代码块折叠（避免与交互式沙盒组件及 `connect-src 'none'` CSP 冲突）。

## 7. 修改后的标准验证顺序

```bash
node app/payload/build.mjs
node app/tools/check.mjs --fast
# 若改动涉及特定模块，补跑对应离线套件或直接跑全量：
node app/tools/check.mjs
```
