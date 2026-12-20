# 外部参考评估与分期吸收计划：RMvdesi/obsidian-prism 设置中心

- **日期**：2026-12-03（调查与拍板同日）
- **状态**：Delivered（P0+P1 随 `v0.17.0`、P2 随 `v0.18.0` 发布）；P3 已于 2026-12-04 复议拍板（结论见 §9 第二表），纳入通道诊断 / 触发时机双档 / 字体两轴 / 底光同源分层，攒发 `v0.19.0`
- **评估对象**：[`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism) 设置中心，审查基线 `v1.0.8`（`c9a3c0f`，GPL-3.0）；另比对 `v1.0.9-beta.2` 的 `settings-panel.js` 增量
- **本仓基线**：`zcode-prism` `v0.16.0` + `521b525`（`app/payload/src/19b-settings-page.js` 303 行，13 行设置的平铺卡）
- **法务边界**：延续 [`docs/absorption-plan-zcode-statusbar.md`](./absorption-plan-zcode-statusbar.md) 确立的**净室独立实现纪律**——只研读机制与信息架构，**零代码拷贝**；上游源码仅经 `git show v1.0.8:<path>` 只读导出到仓库外阅读，未进入 `app/`。
- **验证口径**：调查结论来自只读源码审查，**未运行任何行为套件或活体测试**（只跑过 `node app/tools/check.mjs --fast`，5/5 通过）。标「未活体复现」的条目是读代码得出的推断，落地前需先复现。
- **拍板依据**：控件形态看过三方案交互预览（`poc/settings-preview/`）后定；预览经无头 Chrome 渲染深色 / 浅色 / 窄列 / 「全部」页签截图核对，截图存 `/tmp`，未入库。

---

## 1. 结论

上游 v1.0.8 设置中心 = 47 个配置键 + 7 个页签 + 3 个场景预设 + 配置导入导出 + 关于页。PRISM 当前是一张 13 行的平铺卡。47 个键逐个比对：

| 判定 | 数量 | 键 |
| :--- | :--- | :--- |
| 已有且已在卡上 | 7 | palette、lightPreset、language、thoughtTranslate、thoughtView、telemetryQuotaMode、linkTarget |
| 已有但没暴露 | 1 | omniModule |
| 部分等价 | 5 | accentTone、thoughtTrigger、telemetryModule、effortSliderModule、effortMemory |
| 对 ZCode 有意义、可新建 | 11 | motionLevel、ambientIntensity、targetFps、ignoreReducedMotion、darkAuraStyle、darkAura、chatFont、chatFontCustom、codeFont、codeFontCustom、codeLigatures |
| Antigravity 宿主专属，不应搬 | 23 | 首页、桌宠、侧栏、宿主汉化、存储归档、自动更新等（全表见 §2.2） |

可新建的 11 个里，底光 2 项与字体 5 项建议先不做或待探针（§7 P3），真正缺口是动效档位、光效强度与语言跟随系统。

差距分三层：

1. **结构**：没有页签、场景预设、折叠摘要、联动置灰、动态提示、配置导入导出、关于区。
2. **真源**：偏好分裂在 localStorage 与 `app/config.json` 两处，后者只能手改；「链接打开方式」存在双真源覆盖（§5.1）。
3. **功能**：缺动效档位、光效强度、界面语言跟随系统。

建议分四期：P0 结构补齐、P1 真源统一与配置桥为主体，P2 新轴按需，P3 逐项再定。

2026-12-03 已拍板：P0 + P1 合并发 `v0.17.0`，P2 发 `v0.18.0`；控件采用 C 混合排版（原生下拉 + 分段胶囊 + 双段开关 + 滑动开关）。结论见 §9，目标形态见 §6。

## 2. 上游设置中心全量清单

### 2.1 结构

| 区块 | 内容 | 源码位置（`v1.0.8:settings-panel.js`） |
| :--- | :--- | :--- |
| 折叠头 | 品牌 SVG、标题、版本、更新角标、状态摘要、箭头；默认折叠，展开时才构建内容 | 546–570、3428–3447 |
| 状态摘要 | 「配色 · 浅色质感 · 动效」三段，折叠时一眼可见 | `ui-runtime.js:1282-1288` |
| 场景预设 | 完整光效 / 专注编码 / 静默省电，一键批量写入 | 2620–2632 |
| 页签 | 外观 / 交互 / 思考转译 / 实用模块 / Beta 内容 / 配置与关于 / 全部；页签存 localStorage；**所有行都构建**，按页签切 `hidden` | 2634–2660、2638–2644 |
| 分组 | 每组一个副标题 + 一张卡 | 2668–2696 |
| 行 | 标题 + 描述 + 分段按钮组；两值的行渲染为滑动开关；强调色行带色点；`aria-pressed` 标记选中 | 2489–2618 |
| 配置页脚 | 导出配置 JSON / 导入恢复 / 恢复默认 + 状态提示 | 3260–3394 |
| 关于页 | 见 §2.6 | 2698–3226 |
| 子 UI | 见 §2.7 | — |

挂载方式：寄生在宿主「外观」设置节末尾，标题文案匹配定位。`v1.0.9-beta.2` 改为先找 `data-prism-anchor="appearance"` 属性、文案匹配降为兜底——多语言下靠文案定位不可靠。PRISM 用 testid 定位，已规避此问题。

### 2.2 Schema 全表 × PRISM 判定

`★` 为默认值。「含义」据上游 zh-CN 描述归纳。

| # | 键 | 取值 | 页签 | 含义 | PRISM 判定 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | palette | obsidian★ / host / warm | 外观 | 主题配色方案 | **已有已暴露**。深/浅色各选 原生/棱镜/森林/余烬，维度更强 |
| 2 | lightPreset | crystal★ / alabaster | 外观 | 浅色模式下的表面质感 | **已有已暴露**，由「浅色主题」承担；缺「当前深色模式」提示 |
| 3 | darkAuraStyle | prism★ / neon | 外观 | 深色模式对话页底部极光的材质 | 可新建（可选）。最接近的是流光，但只在工作中出现 |
| 4 | accentTone | follow★ / cobalt / iris / amber / mono | 外观 | 按钮高亮、焦点环、图表主色的色相 | **部分等价**。强调色 = 主题预设的品牌色，无独立轴 |
| 5 | cornerStyle | sharp / balanced★ / soft | 外观 | 统一输入框、卡片、弹层的曲率 | 不适用。属整宿主重皮 |
| 6 | ambientIntensity | 0 / 35 / 70 / 100★ | 外观 | 背景极光与边缘光晕的不透明度 | 可新建。流光/边框/试管统一强度 |
| 7 | darkAura | subtle / balanced★ / vivid | 外观 | 深色底部极光的亮度与范围 | 可新建（可选），同 #3 |
| 8 | motionLevel | off / subtle / standard / ultra★ | 外观 | 交互动画、吐字、场景切换的动效档位 | 可新建。PRISM 无全局动效开关 |
| 9 | performanceMode | balanced★ / performance / quality | 外观（扩展行） | 性能模式 | 不适用。PRISM 已有失焦节流、试管休眠、隐藏暂停 |
| 10 | ignoreReducedMotion | false★ / true | 外观（扩展行） | 忽略系统「减弱动态」 | 可新建（可选小开关） |
| 11 | targetFps | 60 / 120 / 180★ / native | 外观 | 交互动画的活跃帧率上限 | 并入动效档位，不单列 |
| 12 | homeLayout | studio★ / classic / off | 外观 | 新对话首页版面 | 不适用 |
| 13 | homeRipple | true★ / false | 外观 | 首页字符点阵波纹 | 不适用 |
| 14 | homeGlow | true★ / false | 外观（扩展行） | 首页光晕 | 不适用 |
| 15 | convRipple | off★ / subtle / medium / full | 外观 | 对话页背景字符波纹 | 不适用 |
| 16 | logoInk | accent★ / foreground | 外观 | 首页问候星标着色 | 不适用 |
| 17 | language | auto★ + 8 语 | 外观 | 界面语言 | **已有已暴露**（en/zh）；缺「跟随系统」 |
| 18 | hostLocalization | auto★ / on / off | 外观 | 把宿主界面汉化 | 不适用。ZCode 自带中文 |
| 19 | composerRestyle | true★ / false | 交互 | 输入区与底部工具栏布局 | 不适用 |
| 20 | placeholderStyle | studio★ / host | 交互 | 输入框提示语风格 | 不适用 |
| 21 | smoothCaret | true★ / false | 交互 | 输入光标平滑位移 | 不适用 |
| 22 | scrollBottomMotion | smooth★ / instant | 交互 | 回到底部按钮的滚落动效 | 不适用 |
| 23 | contextMenu | true★ / false | 交互 | 右键拉起侧边会话与直通指令 | 不适用 |
| 24 | chatFont | default★ / system-sans / noto-sans / inter / harmony / custom | 交互（扩展行） | 正文字体栈 | 待探针：宿主有无字体 token |
| 25 | chatFontCustom | 字符串（≤160）★ 空 | 交互（扩展行） | 自定义正文字体 | 同 #24 |
| 26 | codeFont | default★ / jetbrains / cascadia / sfmono / custom | 交互 | 代码块与行内代码的等宽字体 | 同 #24 |
| 27 | codeFontCustom | 字符串（≤160）★ 空 | 交互（扩展行） | 自定义等宽字体 | 同 #24 |
| 28 | codeLigatures | false★ / true | 交互 | 代码块运算符连字 | 同 #24 |
| 29 | mascot | crab★ / minis / quad / quad-minis / off | 交互 | 输入框顶部的像素宠物 | 不适用 |
| 30 | sidebarRestyle | true★ / false | 交互 | 侧栏紧凑行距与悬停高亮 | 不适用 |
| 31 | sidebarCompact | false★ / true | 交互 | 进一步收紧侧栏行高 | 不适用 |
| 32 | sidebarNavFold | off★ / on | 交互 | 侧栏导航收纳 | 不适用 |
| 33 | projectPartitions | off★ / on | 交互（扩展行） | 项目分区 | 不适用 |
| 34 | thoughtTranslate | off★ / machine / ai | 思考转译 | 机翻或 AI 接口流式翻译 | **已有已暴露**。字幕模式 + 引擎两根轴 |
| 35 | thoughtTrigger | preload★ / expand | 思考转译 | 完结预译 / 点开按需 | **部分等价**。PRISM 仅流式实时字幕 |
| 36 | thoughtView | immersive★ / bilingual | 思考转译 | 沉浸纯译文 / 双语对照 | **已有已暴露**（字幕模式） |
| 37 | telemetryModule | auto★ / on / off | 实用模块 | 生成速度、缓存、上下文占用 | **部分等价**。「隐藏 HUD」实为收成珠子，非真关 |
| 38 | telemetryQuotaMode | compact★ / both | 实用模块（扩展行） | 只显示配额 / 配额加用量 | **已有已暴露**（同类轴：正计/倒计） |
| 39 | effortSliderModule | auto★ / on / off | 实用模块 | 模型菜单里的推理等级滑块 | **部分等价**。HUD 档位行恒开，无开关 |
| 40 | effortMemory | on★ / off | 实用模块 | 跨模型记住推理档位 | **部分等价→无需**。ZCode 宿主自己持久化档位 |
| 41 | periodicModelPicker | standard★ / keyboard3d / off | 实用模块 | 长按模型选择器打开 3D 周期表 | 不适用 |
| 42 | omniModule | on★ / off | 实用模块 | 链接与路径点击、右键、预览 | **已有未暴露**。`config.json` 的 `omniModule` |
| 43 | linkTarget | builtin★ / external | 实用模块 | 左键链接的打开位置 | **已有已暴露**，但存在真源问题（§5.1） |
| 44 | sidebarStudio | off★ / on | Beta | 侧栏顶部 Code / Chat 切换 | 不适用 |
| 45 | autoUpdate | off★ / on | 配置与关于 | 定期检测并自动热更新 | 不做（§8） |
| 46 | updateChannel | stable★ / beta | 配置与关于 | 正式版 / 尝鲜版 | 不做（§8） |
| 47 | autoArchiveOnExit | false★ / true | 配置与关于 | 宿主退出后自动离线归档旧子代理 | 不做。与数据面只读红线冲突 |

扩展行指 `v1.0.8:src/runtime/settings-ext-beta4.js` 在基础行之上追加的行（#9、#10、#14、#24、#25、#33、#38），文案在 `src/runtime/i18n-ext-beta4.js`。

### 2.3 场景预设

| 预设 | 写入的键 |
| :--- | :--- |
| 完整光效 | motionLevel=ultra、targetFps=180、homeRipple=true、homeGlow=true、mascot=crab、sidebarCompact=false、smoothCaret=true、ambientIntensity=100 |
| 专注编码 | motionLevel=subtle、targetFps=120、homeRipple=false、homeGlow=false、convRipple=off、mascot=off、sidebarCompact=true、smoothCaret=true、ambientIntensity=35 |
| 静默省电 | motionLevel=off、targetFps=60、homeRipple=false、homeGlow=false、convRipple=off、mascot=off、sidebarCompact=false、smoothCaret=false、ambientIntensity=0 |

高亮规则：预设包含的每个键都与当前值相等才高亮（`every`），否则三个都不亮。预设不碰配色与语言。

### 2.4 联动规则

置灰（透明度 0.55，只降透明度不禁点）：

| 行 | 条件 |
| :--- | :--- |
| placeholderStyle | composerRestyle 关 |
| sidebarCompact、sidebarNavFold | sidebarRestyle 关 |
| thoughtTrigger、thoughtView | 翻译模式 = 关 |
| homeRipple | 动效关闭，或 homeLayout 关 |
| convRipple | 动效关闭 |
| linkTarget | omniModule 关 |
| darkAura、darkAuraStyle | ambientIntensity = 0 |

动态描述：

| 行 | 条件 → 文案 |
| :--- | :--- |
| lightPreset | 深色模式 → 「当前处于深色模式，切换至浅色主题后生效」；浅色 + 暖岩 → 「…已自动启用暖白画册质感」；浅色 + 跟随 → 「当前跟随宿主主题…」 |
| darkAura、darkAuraStyle | 浅色模式 → 「当前处于浅色模式，切换至深色主题后生效」 |
| hostLocalization | 外部汉化插件接管、礼让态各有警示文案 |

### 2.5 配置导入导出与重置

- **导出**：`{ schema, version, exportedAt, settings, thought }`。`settings` 逐键过白名单与取值校验，非法回落默认；`thought` 只含风格、自定义 prompt、档案的 id/名称/地址/模型。API Key 永不导出，prompt 里的密钥样式串也会被打码。
- **导入**：限 128KB；根对象或 `{settings}` 均可；丢弃键名匹配 `apikey|secret|token|password` 的项与 `__proto__`/`constructor`/`prototype`；只收合法键；档案以空 Key 导入并保留现有 Key；无任何合法键则报错。
- **重置**：写入全部默认值。

### 2.6 关于页

| 区块 | 内容 | 对 ZCode 的意义 |
| :--- | :--- | :--- |
| 仓库信息 | 版本、分支与短 hash、远端状态芯片、同步按钮 | 版本与 hash 可做；同步按钮不做 |
| 更新 | 检查更新、立即更新、需手动更新时的下载链接 | 不做 |
| 自动更新 / 更新通道 | 两个设置行 | 不做 |
| 对话库体检 | 体积摘要、归档、归档并重启、按批次还原、退出自动归档、明细抽屉 | 不做 |
| GOMEMLIMIT | 宿主后台服务堆内存软限制 | 不做 |
| 致谢 | 上游开源项目与灵感来源 | 可做 |
| 许可 | GPL-3.0 条款摘要与保留署名 | 可做 |
| 卸载 | 可勾选「清除配置、API Key 与缓存」 | 不做，CLI 已有无损卸载 |

### 2.7 子 UI

| 子 UI | 位置 | 字段与操作 |
| :--- | :--- | :--- |
| AI 翻译配置盒 | 思考转译页签 | 风格（技术/精简/自定义）+ 自定义 prompt；档案列表（名称、Base URL、API Key、Model ID，可拉取模型）；保存、测试、清缓存；一键诊断；代理地址；工具摘要批量翻译开关；会话标题翻译开关 |
| 壁纸 | Beta 页签 | 选本地静态图或视频，不透明度与模糊滑杆 |
| 提示词建议器 | Beta 页签 | 独立设置面板 |
| 桌宠选角舞台 | 交互页签桌宠行 | 花名册与选角 |
| 字体定制 | 交互页签字体行 | 预览与自定义字体输入框 |

### 2.8 机制小结

1. **schema 驱动**：键、取值、默认、别名集中在一张表；行定义、导出、导入、重置全部从表生成。
2. **根属性消费**：设置写进 `<html>` 的 `data-ag-cs-*`，CSS 与运行时模块读属性（圆角 → `style.css:162-164`，氛围光 → `174-177`，动效档位 → `644-679`、`motion-engine.js:42,50`）。PRISM 的 `data-zp-layer` 已是同一做法。
3. **存储**：同样是双存储——localStorage 与经宿主桥写入的文件配置。差别在上游只有一条写入路径（`ui-runtime.js:237-251`），一次调用同时写两处并广播；PRISM 是两个写入者各写一处（§3.2、§5.1）。

## 3. PRISM 现状

### 3.1 设置卡形态

落点 `app/payload/src/19b-settings-page.js`（303 行）。

- 挂载：1s 轮询（`SET_TICK_MS`，L13），在 `[data-testid="settings-page"]` 的 `settings-section-nav-appearance` 激活时，把卡追加到内容栏 `div.mx-auto` 尾部；React 切节会整体重挂，靠轮询幂等恢复（`spMountAttempt`，L235–252）。
- 头：`◆ PRISM v0.16.0` + 箭头，折叠状态存 `__zprism-settings-open`。
- 体：13 行，原生 `<select>` 或开关，右列固定 192px（`spBodyHtml`，L120–150）。
- 同步：1s tick 把各模块当前值推回控件，漂移才写（`spSync`，L206–230）；语言切换整卡重建。
- 入口：HUD ⚙ 与试管弹层齿轮走 `spOpenNative`，纯合成鼠标事件（L257–285）。

### 3.2 偏好清单

**localStorage（渲染层）**

| 键 | 取值 | 默认 | 消费模块 | 卡上 |
| :--- | :--- | :--- | :--- | :--- |
| `__zprism-theme-scopes` | `{dark, light}`，各取 none/prism/forest/ember | prism/prism | `03-themes.js` | ✓ 深色主题 / 浅色主题 |
| `__zprism-theme` | v0.2 遗留单预设键 | — | 仅迁移读取与写回同步 | — |
| `__zprism-lang` | en / zh | en | `04`、`06` | ✓ |
| `__zprism-quota-mode` | used / remaining | used | `04`、`06` | ✓ |
| `__zprism-layer` | top / normal | top | `06` | ✓ |
| `__zprism-beam` | off / theme / quota | off | `17-beam.js` | ✓ |
| `__zprism-rim` | prism / theme / off | prism | `17b-rim.js` | ✓ |
| `__zprism-vial-mode` | vial / bar | vial | `08b-vial-pop.js` | ✓ |
| `__zprism-wb-foldmin` | 120–2000 px | 360 | `10-workbench.js` | ✓ |
| `__zprism-hud-hidden` | `1` = 收成珠子 | 未设 | `06-hud.js` | ✓ 开关 |
| `__zprism-thought-mode` | off / bilingual / immersive | bilingual | `12-thought.js` | ✓ |
| `__zprism-thought-engine` | mt / glm | mt | `12-thought.js` | ✓ |
| `__zprism-omni-linktarget` | panel / external | panel | `11-omni.js` | ✓ 有真源问题 |

同前缀下不是偏好的数据：`__zprism-hud-pos`、`__zprism-settings-open`、`__zprism-omni-panel`、`__zprism-omni-open`、`__zprism-wb-foldmemo`、`__zprism-pending-drafts`、`__zprism-thought-cache`、`__zprism-omni-meta`、`__zprism-start-plan`。**其中 `__zprism-pending-drafts`、`__zprism-thought-cache`、`__zprism-omni-meta` 分别是草稿正文、思考译文缓存、含网关 token 的元数据，`__zprism-start-plan` 是体验套餐余额读数（账户数字）；导出配置时这四个绝不能带上。**

**`app/config.json`（daemon 层）**

| 键 | 默认 | 作用 | 消费 | 卡上 |
| :--- | :--- | :--- | :--- | :--- |
| `paused` | true | daemon 总开关 | 全局 | ✗ 归 `prismctl` |
| `theme` | null | 强制主题 | `daemon.mjs:849-850` | ✗ |
| `omniModule` | on | 起网关并激活链接 | `daemon.mjs:458`、`461` | ✗ |
| `mcpIframe` | on | 沙盒 iframe 主题同步 | `daemon.mjs:436`、`1147`、`1156`、`1178` | ✗ |
| `linkTarget` | panel | 挂载时下发给页面 | `daemon.mjs:494` | 冲突源 |
| `peakBadge`（+`peakBadgeRules`） | on | 峰谷徽标 | `daemon.mjs:388-389` | ✗ |
| `customCss` | off | custom.css 热重载 | `daemon.mjs:159`、`396` | ✗ |
| `unreadBadge` | on | 后台未读标题 | `daemon.mjs:410` | ✗ |
| `thoughtModel` | null → `glm-5.3-flash` | GLM 字幕模型 | `daemon.mjs:425`、`translate.mjs:26` | ✗ |
| `contextCapacity` | 1048576 | 试管容量覆盖 | `data.mjs` | ✗ |

PRISM 独有、上游没有对应物的偏好：层级、流光、边框、试管卡片、折叠阈值（均在卡上）；沙盒主题同步、峰谷徽标、custom.css、未读标题、字幕模型（均未暴露）。

### 3.3 测试覆盖

4 套离线套件通过夹具页挂卡并断言，依赖的稳定锚点：

| 套件 | 用到的锚点 |
| :--- | :--- |
| `hud-i18n-quota-test.mjs`（L190–309、343–414、538–567） | `#zp-sc-th-dark`（含 option 数）、`#zp-sc-lang`、`#zp-sc-quota`、`#zp-sc-eng`、`.zp-sc-head`、`.zp-sc-flash`、`zp-sc-folded`、`__zprism-settings-open`、`settings.open()` 全流程 |
| `hud-layer-test.mjs`（L125–347） | `#zp-sc-layer`、`settings.mount/refresh` |
| `cursor-rim-test.mjs`（L105–179、320–322） | `#zp-sc-rim`、卡片文案含「rim / 边框」 |
| `phase-c-ui-test.mjs`（L109–201） | `#zp-sc-beam` |

写入方式统一是原生 setter + `change` 事件的 `fireSelect`。**改动控件形态或元素 ID 会同时波及这 4 套。**

对已定的 C 混合排版（§6），按当前工作树逐行统计的波及面：

| 套件 | `fireSelect` 调用 | 落在换控件行上的引用合计 |
| :--- | :--- | :--- |
| `hud-i18n-quota-test.mjs` | L253 `zp-sc-quota`、L352 `zp-sc-lang` 要换；L282 `zp-sc-th-dark` 不变 | 8 处（L237–238、253、266、286–287、352、357） |
| `hud-layer-test.mjs` | L213、L344 `zp-sc-layer` | 6 处（L198、213、221、312、344–345） |
| `cursor-rim-test.mjs` | L322 `zp-sc-rim` | 3 处（L157、170、322） |
| `phase-c-ui-test.mjs` | L201 `zp-sc-beam` | 2 处（L195、201） |

4 套各自持有一份 `SETTINGS_FIXTURE` 与 `fireSelect` 副本，没有共享 helper。

### 3.4 约束

| 约束 | 来源 | 对本计划的影响 |
| :--- | :--- | :--- |
| 新增顶层 DOM ID、根属性必须对称补进 `zpSweepStale` 与 `UNMOUNT_SNIPPET` | 根 AGENTS.md 红线 5 | `data-zp-motion`、`data-zp-ambient` 等新属性两处都要登记 |
| 禁止 700/900ms 周期 | `persist-orphan` F1 门禁 | 轮询维持 1000ms |
| React 切节整体重挂内容栏 | `docs/HOST_FACTS.md` #27 | 页签等 UI 状态存 localStorage，不存闭包 |
| 内容栏 `max-w-4xl`（896px） | 同上 | 卡片保持宿主宽度做响应式，不照搬上游双栏大弹窗 |
| 单模块上限 1200 行 | `app/payload/AGENTS.md` §1 | `19b` 预计超 600 行，需拆出 schema 模块 |
| 色值棘轮基线 `boot.js: 26` | `ratchet-baseline.json` | 新样式只写 `var(--color-*, fallback)`；色板放进 `THEMES` 定义块（扫描器豁免） |
| 顶层零 DOM 触碰 | `app/payload/AGENTS.md` §2 | 新模块顶层只放纯声明 |
| daemon 改动不经 `BOOT_HASH` 热更 | — | P1 需 `prismctl resume`，宿主不重启 |

## 4. 差距归纳

§2.2 表末列已逐键给出判定。需要对「部分等价」展开说明：

| 上游键 | PRISM 现状 | 差在哪 | 建议 |
| :--- | :--- | :--- | :--- |
| accentTone | 三个主题预设各带一套品牌色 | 换表面配色就必须接受配套强调色 | P2 可选：在当前预设之上叠加一层强调色覆盖，流光/边框读 `--color-brand` 自动跟随 |
| thoughtTrigger | 只有流式实时字幕（350ms 采一次 ticker，分块请求） | 没有「思考块结束后再译」或「展开时才译」 | P3，对应 HANDOFF 路线图「展开思考全文翻译」 |
| telemetryModule | 「隐藏 HUD」= 收成 ◆ 珠子 | 没有真正不渲染的状态 | P2 可选：升级为 显示 / 珠子 / 隐藏 三态。设置入口已迁到原生页，珠子作为找回入口的理由不再成立 |
| effortSliderModule | HUD 档位行恒开 | 无开关 | P2 可选小开关 |
| effortMemory | 读宿主真值，宿主自己持久化档位 | 无差距 | 不做 |

「可新建」11 项的处置：

| 键 | 处置 | 期 |
| :--- | :--- | :--- |
| motionLevel | 做。关闭 / 克制 / 完整 三档 | P2 |
| ambientIntensity | 做。4 档统一乘在流光、边框、试管的 alpha 上 | P2 |
| targetFps | 不单列，并入动效档位 | P2 |
| ignoreReducedMotion | 可选 | P2 |
| darkAuraStyle、darkAura | 暂不做。上游是整页底光；PRISM 的类比起步是输入框常驻底光，会与流光打架，先出视觉稿 | P3 |
| chatFont、chatFontCustom、codeFont、codeFontCustom、codeLigatures | 待探针。宿主有字体 token 则一行 CSS 变量，无则不做 | P3 |

## 5. 附带发现

调查中发现的现存问题，均为**读代码结论，未活体复现**。

### 5.1 「链接打开方式」会被 daemon 改回去

- daemon 在挂载或页面缺少 Omni 元数据时，把 `config.linkTarget`（默认 `panel`）下发给页面：`app/daemon.mjs:494`，触发条件 `needPush || probe.value?.hasOmniMeta === false`（`daemon.mjs:1395`）。
- 页面 `omniConfigure` 收到后写入 localStorage：`app/payload/src/11-omni.js:856-872`。
- 结果：在卡上选「外部浏览器」后，到下次热升级、daemon 重启或页面重载即被改回 `panel`。稳态不触发（`needPush` 只在挂载或新目标时为真）。

P1 一并修：daemon 只在 localStorage 未设置时下发该值作首次种子。

### 5.2 折叠头无法用键盘操作

`.zp-sc-head` 标了 `role="button" tabindex="0"`，但只挂了 `click`（`19b-settings-page.js:153-156`、`193`），没有 Enter / Space 处理。

### 5.3 选择框没有关联标签

`<select id="zp-sc-*">` 既无 `aria-label` 也无 `<label for>`，标签是同级 `div`（`19b-settings-page.js:110-118`）。读屏软件读不到控件名称。

### 5.4 遗留死代码

`thSettingsSync`（曾在 `12-thought.js`）指向已退役浮动面板的 `#zp-th-mode` / `#zp-th-eng`，全仓无生产者、无调用点。**已闭环（`4a2ca59`，2026-12-03）**：三个标识符在 `app/` 下现 0 命中（仅本文仍提到）。

### 5.5 文案过期

`langTitle` 写的是语言只影响「统计面板与水位胶囊」（原 `04-i18n-format.js` 的两处 `langTitle`），实际也驱动设置卡。**已闭环（`4a2ca59`）**：现两处文案（`04-i18n-format.js:111`、`592`）均已写入设置卡。

## 6. 目标形态

```
◆ PRISM v0.17.0   棱镜 · 完整 · 流光+边框                         ⌃
场景预设   [完整光效] [专注编码] [静默省电]
[外观] [光效] [功能模块] [思考字幕] [配置与关于] [全部]
┌ 外观与版面 ─────────────────────────────────────────┐
│ 深色主题                    [棱镜 ▾]    浅色主题   [棱镜 ▾]   │
│ 界面语言           (跟随系统 │ 中文 │ EN)                    │
│ 强调色倾向                  [● 跟随主题 ▾]                   │
│ custom.css 热重载  daemon                                 (●) │
└──────────────────────────────────────────────────────┘
… 配置：导出 JSON · 导入恢复 · 恢复默认
… 关于：版本 · hash · 文档与仓库 · 许可 · 致谢
```

视觉基准是交互预览 [`poc/settings-preview/option-c.html`](../poc/settings-preview/option-c.html)，同目录的 `option-a.html`（全原生下拉）、`option-b.html`（全分段胶囊）是落选方案，三页共用 `assets/preview.css` 与 `assets/preview.js`。预览里的版本号、构建 hash、通道统计是样例数据。预览不在 `check.mjs` 的扫描范围内（语法扫描仍计 59 个文件），`preview.js` 是手动 `node --check` 通过的，全目录无外链。

**结构**：6 个页签 + 顶部场景预设条 + 折叠态一行摘要，展开状态与所选页签都记在 localStorage；从 HUD 或试管齿轮进入时自动展开并定位。不设 Beta 页签。光效单独成页，是因为 PRISM 的光学旋钮有 6 个，塞进外观会过长。

**控件形态（C 混合排版）**：预设与页签用胶囊按钮，行内按取值数量选控件。

| 控件 | 用于 | 行 |
| :--- | :--- | :--- |
| 原生下拉 | ≥5 个选项，或选项是长文案、枚举预设 | 深色主题、浅色主题、强调色倾向（当前值带色点）、GLM 字幕模型 |
| 分段胶囊 | 3~4 个短选项 | 界面语言、动效档位、光效强度、输入框流光、边框辉光、字幕模式 |
| 双段开关 | 2 个选项 | 试管卡片、浮层层级、额度计数、链接打开方式、翻译引擎 |
| 滑动开关 | 纯布尔 | custom.css、推理档位条、峰谷徽标、后台未读标题、沙盒主题同步、Omni 链接激活 |
| 步进器 | 数值 | 代码折叠阈值 |

不选「全原生下拉」，是因为短选项要点开才看得到、页面偏平；不选「全分段胶囊」，是因为窄列（760px）下每行都折成两行，且与宿主原生卡割裂。代价是 §3.3 的 19 处测试引用要改。

**逐页行清单**（✓ 现有 · P1/P2/P3 为引入期 ·「可选」= 已拍板不排期）

| 页签 | 行 |
| :--- | :--- |
| 外观 | 深色主题 ✓、浅色主题 ✓（加当前深色提示）、界面语言 ✓（加跟随系统 P2）、强调色倾向（可选 P2）、custom.css（开关，P1） |
| 光效 | 动效档位（P2）、光效强度（P2）、输入框流光 ✓、边框辉光 ✓、试管卡片 ✓、浮层层级 ✓ |
| 功能模块 | 统计面板 ✓（现为开关「隐藏 HUD」，升三态为可选 P2）、额度计数 ✓、推理档位条（可选 P2）、峰谷徽标（P1）、后台未读标题（P1）、沙盒主题同步（P1）、Omni 链接激活（P1）、链接打开方式 ✓（P1 修真源）、代码折叠阈值 ✓ |
| 思考字幕 | 字幕模式 ✓、翻译引擎 ✓、GLM 字幕模型（下拉，P1）、通道诊断（P3，已纳入）、触发时机（按需再议） |
| 配置与关于 | 导出、导入、恢复默认（P0，P1 扩展到 daemon 键）；版本、hash、链接、许可、致谢（P0）；检查更新（按需再议） |
| 全部 | 以上平铺 |

## 7. 分期方案

### P0 结构补齐（纯 payload，不碰 daemon）

**范围**

- **schema 驱动**：新增 `app/payload/src/19c-settings-schema.js`，集中放行定义（键、存储键、取值、默认、读写函数、所属页签、置灰条件、文案键）、分组、预设、默认表、导入导出校验。`19b` 只留挂载、同步、页签切换。
- **页签**：所有行照常构建，按页签切 `hidden`。现有 4 套套件靠 `#zp-sc-*` 断言，隐藏元素仍在 DOM，断言不受影响。页签状态存 `__zprism-settings-tab`。
- **控件形态**：按 §6 的 C 混合排版落地。现有 `zp-sc-*` 元素 ID 保留在控件容器上，容器带 `data-value` 表示当前值，胶囊与双段的按钮带 `aria-pressed`。读值因此不依赖控件类型，§3.3 的 19 处引用只是机械替换（`fireSelect` → 点对应按钮，`.value` → `data-value`），断言语义不变。
- **折叠摘要**：主题 · 动效 · 光效。例「棱镜 · 完整 · 流光+边框」；原生主题显示「原生」；P2 之前没有动效轴，摘要暂为两段。
- **场景预设**（P0 先用现有轴，P2 落地后扩键）：

  | 预设 | 流光 | 边框 | 试管卡片 |
  | :--- | :--- | :--- | :--- |
  | 完整光效 | theme | prism | vial |
  | 专注编码 | off | theme | vial |
  | 静默省电 | off | off | bar |

  高亮沿用上游规则：全部键精确匹配才亮。预设不碰主题与 HUD。
- **联动置灰**：字幕关 → 引擎置灰；Omni 关 → 打开方式置灰。
- **动态提示**：浅色主题行在深色模式下提示「切换至浅色主题后生效」。
- **配置页脚**：导出、导入、恢复默认，P0 只覆盖 localStorage 偏好。
- **关于区**：版本、hash、仓库与文档链接、GPL-3.0、上游致谢。
- 顺手修 §5.2、§5.3、§5.4、§5.5。新控件一并做可达性：胶囊与双段组的容器标 `role="group"` 与 `aria-label`，下拉与开关补 `aria-label`。

**必须守的点**

- 导出走**白名单**，只导 §3.2 表里的偏好键。绝不能整包 dump `__zprism-*`：同前缀下有网关 token、草稿正文、思考译文缓存。
- 导入校验：未知键忽略；非法值回落默认；拒绝 `__proto__` / `constructor` / `prototype`；限 64KB。
- 导出格式：`{ schema: 'zcode-prism-settings-v1', version, exportedAt, settings }`。

**落点**

`19b-settings-page.js`、新 `19c-settings-schema.js`、`app/payload/build.mjs` 的 `MODULES`、`04-i18n-format.js`（中英双表）、`02-state.js`、`19-api.js`（`settings.*` 增设页签 / 预设 / 导出 / 导入 / 重置）。

**验收**

- `node app/tools/check.mjs` 全绿；原 4 套套件只改控件驱动方式（§3.3 的 19 处引用），断言条数与语义不变。
- 新增离线套件 `settings-center-test.mjs` 并登记进 `check.mjs`，覆盖：页签切换与持久化、预设写入与高亮、置灰、动态提示、导入拒绝非法键、导出不含 token、重置回默认、切语言整卡重建、全部行在隐藏页签下仍在 DOM。
- 活体：卡片 DOM 存在性断言；切页签后 React 重挂能恢复到原页签；浅色/深色下各截一张图，与 `poc/settings-preview/option-c.html` 同条件截图比对。
- 全程不派发合成 Escape。

**待核实**：ZCode 渲染层是否允许 `a.download` 触发下载。不允许则退到可复制的文本框。

### P1 真源统一与配置桥

**范围**

- **修 §5.1**：daemon 只在 localStorage 未设置时下发 `config.linkTarget` 作首次种子，之后以页面为准。
- **配置桥**：卡上改 daemon 开关时，页面写一条 localStorage 待办（`__zprism-cfg-outbox`，含 id 与补丁）；daemon 每 tick 读到后校验、原子写回 `config.json`、就地生效、写回执（`__zprism-cfg-ack`）；页面复用现有 1s 轮询读回执显示「已保存」或错误。同时 daemon 把当前 `config.json` 快照推给页面（`window.__zprism.config.snapshot()`），卡上控件以它为准。
- **纯函数校验**：白名单与归一化抽成独立 `.mjs`，像 `data.mjs` 一样可 Node 单测。
- **暴露 6 项**并接入导入导出。

**为什么走 daemon tick 而不是网关 POST**：`omniModule` 关掉后网关就不在了，卡再也打不开它。走 daemon 已有的 CDP 探测不新增网络面；`config.json` 仍是真源，手改继续有效。代价是延迟最长一个 tick（约 3 秒），卡上显示「保存中…」。

**白名单与就地生效**

| `config.json` 键 | 取值 | 就地生效动作 |
| :--- | :--- | :--- |
| `omniModule` | on / off | off：停网关并推 `omni.configure({enabled:false})`；on：起网关并推 meta |
| `mcpIframe` | on / off | 跳过 / 恢复沙盒注入循环 |
| `peakBadge` | on / off | 推 `peak.configure({enabled})` |
| `customCss` | on / off | 切 watcher 并推快照 |
| `unreadBadge` | on / off | 推 `unread.configure({enabled})` |
| `thoughtModel` | null 或 GLM 型号 | 重配网关翻译选项（待核实） |

不进桥：`paused`（归 `prismctl`）、`theme`、`peakBadgeRules`、`contextCapacity`、`linkTarget`（降为种子）、`_comment`。写回时合并而非整体覆盖，保留注释块与未知键，权限 0600。暂停态与测试租约期间不消费待办。

**落点**

`app/daemon.mjs`、新校验模块、`app/config.default.json` 注释、`11-omni.js`、卡片对应行与回执提示。

**验收**

- Node 单测：校验器对每个键的合法 / 非法 / 别名输入。
- 活体：卡上切换 → `config.json` 更新且权限 0600 → 效果即时生效；`omniModule` 关后仍能从卡上重开；`prismctl pause` 期间改动不落盘。
- §5.1 复现后修复：卡上选「外部浏览器」→ `prismctl resume` → 仍为「外部浏览器」。

**待核实**：`thoughtModel` 目前在网关构造时传入（`daemon.mjs:425`），热改需要网关提供重配入口。

### P2 新轴

| 新轴 | 取值 | 作用点 |
| :--- | :--- | :--- |
| 动效档位 | 关闭 / 克制 / 完整 | 关闭：流光、边框停 rAF，试管只做静态渲染，自有浮件去过渡动画。克制：流光降速、边框降 alpha、试管关气泡与唤醒。这是省电入口 |
| 光效强度 | 0 / 35 / 70 / 100 | 统一乘在流光 alpha、边框 alpha、试管辉光上；0 档等同零 GPU |
| 界面语言 | 增「跟随系统」 | 按 `navigator.language` 解析，zh* → 中文，其余 → 英文 |

可选、未排期：统计面板三态、推理档位条开关、强调色倾向、忽略系统减弱动态。前三项在预览 `option-c.html` 里已出效果，需要时再排。

落点：`17-beam.js`、`17b-rim.js`、`08-vial.js`、`08b-vial-pop.js`、`06-hud.js`、`03-themes.js`、`01-core-runtime.js` 与 `daemon.mjs` 的 `UNMOUNT_SNIPPET`（登记 `data-zp-motion`、`data-zp-ambient`）、`19c` 的行定义。

验收：新增离线套件断言各档位下 `beamDiagnostics().running`、`rimDiagnostics().running`、`vial.state().running` 与预期一致；资源占用复测对照 `docs/resource-usage-audit.md` 的口径；卸载后根属性清除。

### P3 逐项再定

| 项 | 说明 | 前置 |
| :--- | :--- | :--- |
| 字幕通道诊断 | 数据源已有（`__zprism.thought.stats()`），加网关连通性探测 | 无 |
| 字幕触发时机 / 展开按需翻译 | 新特性，对应 HANDOFF 路线图第 2 项 | 需挂思考折叠块的展开态 |
| 检查更新 | 只读。需在 daemon 里起 git | 评估进程面 |
| 字体覆盖 | 先探针宿主字体 token | 探针 |
| 输入框常驻底光 | 对应上游「深色表面材质」 | 先出视觉稿 |

2026-12-03 拍板：本表只纳入「字幕通道诊断」，排期单拎；其余四项按需再议。

2026-12-04 复议拍板，全表定案（逐项结论与细节见 §9 第二表）：

- **字幕通道诊断**：开工。纯 payload：`thought.stats()` 8 字段子卡 + `GET /health`（带 token）连通性探测，展开子卡自动探测一轮 + 「重新探测」按钮；不加网关路由，gtx/edge 归因不做。
- **字幕触发时机**：探活通过，纳入。双档「流式实时 / 展开按需」——按需档流式期间只缓存原文不翻译，展开思考块时对缓存全文走既有分块通道翻译，译文进 PRISM 自有浮层全文滚动态。挂点：`chat-reasoning-content` closed 不挂载（HOST_FACTS #19 活体背书）。
- **检查更新**：维持不做。daemon 现状零 git 调用，远程比对收益不抵进程面。
- **字体覆盖**：探针阳性（宿主 Tailwind v4 `--font-sans` / `--font-mono` 全链消费，覆写 `:root` 两变量即全局生效），纳入最小两轴「正文字体 / 代码字体」：跟随宿主 / 自定义（文本输入框）；预设栈与连字不做。
- **输入框常驻底光**：三案预览后拍板 C 同源分层（预览 `poc/aura-preview/index.html`）：底光静态基线 ×0.42、流光 ×0.66，一份 alpha 预算随光效强度整体乘，0 档=全灭。
- **发版**：上述纳入项攒发 `v0.19.0`，平时热升级。

### 发版

已定：P0 + P1 合并发 `v0.17.0`，P2 发 `v0.18.0`，按根 AGENTS.md 的发版同步清单走；P3 不绑版本。

## 8. 明确不做

| 类别 | 项 | 理由 |
| :--- | :--- | :--- |
| 宿主没有对应物 | 首页版面 / 波纹 / 光晕、桌宠、侧栏三项、项目分区、宿主汉化、周期表选模器、侧栏工作室、壁纸、问候标志着色 | ZCode 无 Antigravity Home Studio 等结构 |
| PRISM 不做整宿主重皮 | 全局圆角、输入框 / 提示语重排、平滑光标、回底动效、右键菜单总开关、性能模式 | 超出光学增强定位 |
| 与红线冲突 | 自定义 API Key 档案（凭据不回传前端）、存储健康 / 归档 / GOMEMLIMIT（数据面只读） | 根 AGENTS.md 红线 3 |
| 超出范围 | 自动更新与更新通道、Git 同步按钮、界面卸载 | 新子系统；CLI 已有无损卸载 |
| 宿主自带 | effortMemory | ZCode 自己持久化档位 |

2026-12-03 复核：以上五类全部维持不做。

## 9. 拍板记录

2026-12-03 拍板。控件形态一项在看过三方案预览后改选，其余按原建议通过。

| # | 事项 | 结论 | 备注 |
| :--- | :--- | :--- | :--- |
| 1 | 控件形态 | **C 混合排版**，规则见 §6 | 原建议「全原生下拉」作废；代价是 4 套离线套件 19 处引用要改（§3.3） |
| 2 | 页签与布局 | 6 页签 + 场景预设条 + 折叠摘要，记住展开状态与所选页签，不设 Beta 页签 | 视觉基准 `poc/settings-preview/option-c.html` |
| 3 | 配置桥通道 | 走 daemon tick 读 localStorage 待办，不走网关 POST | 理由见 P1 |
| 4 | P2 范围 | 做动效档位、光效强度、语言跟随系统 | 统计面板三态、推理档位条、强调色倾向、忽略系统减弱动态为可选，不排期 |
| 5 | P3 范围 | 只纳入「字幕通道诊断」 | 其余四项按需再议 |
| 6 | 推进节奏与发版 | P0 + P1 合并发 `v0.17.0`；P2 发 `v0.18.0`；P3 不绑版本 | — |
| 7 | 不做边界 | §8 五类全部维持不做 | — |

### 2026-12-04 复议拍板（P3 定案）

| # | 事项 | 结论 | 备注 |
| :--- | :--- | :--- | :--- |
| 1 | 字幕通道诊断 | 开工，纯页面侧 | `thought.stats()` 8 字段子卡；`GET /health`（带 token）连通性探测，展开自动一轮 + 「重新探测」；不加网关路由，gtx/edge 归因不做。页面→网关 fetch 可达性有实测背书（宿主无 CSP + loopback 放行 + 4 个生产模块先例） |
| 2 | 字幕触发时机 | 纳入，双档「流式实时 / 展开按需」 | 挂点 = `chat-reasoning-content` 挂载出现（HOST_FACTS #19）；按需档流式期只免费缓存原文，展开时对缓存全文走既有分块通道；段终数秒后宿主卸载思考块，是天然触发窗 |
| 3 | 检查更新 | 维持不做 | 全 `app/` 零 git 子进程调用，保持 |
| 4 | 字体覆盖 | 纳入最小两轴：正文字体 / 代码字体（跟随宿主 / 自定义） | 活体探针实证宿主 `--font-sans` / `--font-mono`（Tailwind v4）全链消费；覆写用 `html:root` 级特异性压过 `:root:lang(ja/ko)` 语种覆盖；KaTeX 硬编码区不动；预设栈与连字不做 |
| 5 | 输入框常驻底光 | C 同源分层 | 三案交互预览 `poc/aura-preview/index.html`（A 叠加 / B 互斥 / C 分层）；底光 ×0.42 / 流光 ×0.66 一份 alpha 预算，随光效强度整体乘，0 档=全灭 |
| 6 | P2 可选四项与思考字幕深化其余三子项 | 维持不排期 / 待排期 | 按需档原文缓存是「段终双语存档回看」的地基；系统代理检测属 daemon 面，另行再议 |
| 7 | 工作树处置 | `omni-viewer-test.mjs` 修复（`4687fe4`）+ `poc/subagent-telemetry-preview/`、`poc/aura-preview/` 归档（`f6f992f`）提交；`poc/third-party-provider-preview/` 属并行会话活动区，不碰 | 提交前实跑 `omni-viewer-test` 21/21 通过；截图按仓内先例不入库（`qa-shot.mjs` 可再生） |
| 8 | 发版 | 纳入项攒 `v0.19.0` 走发版清单，平时热升级 | — |

## 10. 证据索引

**上游（`git -C reference/obsidian-prism show v1.0.8:<path>`）**

| 内容 | 位置 |
| :--- | :--- |
| Schema、场景预设 | `settings-panel.js:143-197` |
| 存储键与卸载清理 | `settings-panel.js:8-46` |
| 导入校验与脱敏导出 | `settings-panel.js:1462-1560` |
| 同步、置灰、动态提示 | `settings-panel.js:1889-2010` |
| 行定义与分组 | `settings-panel.js:2419-2487` |
| 行渲染（开关、色点） | `settings-panel.js:2489-2618` |
| 预设条、页签 | `settings-panel.js:2620-2660` |
| 关于页 | `settings-panel.js:2698-3226` |
| 配置页脚 | `settings-panel.js:3260-3394` |
| 状态摘要 | `ui-runtime.js:1282-1288` |
| 配置写入路径 | `ui-runtime.js:237-251` |
| 圆角 / 氛围光 / 动效档位 CSS | `style.css:162-164`、`174-177`、`644-679` |
| 动效档位运行时 | `motion-engine.js:42,50`；`prism-rim-canvas.js:75,86` |
| 扩展行 | `src/runtime/settings-ext-beta4.js`；文案 `src/runtime/i18n-ext-beta4.js` |
| AI 翻译配置盒 | `vendor/thought-translator/thought-settings-ui.js:345` |
| 壁纸 | `vendor/wallpaper/wallpaper-settings-ui.js:317-318` |
| 建议器 | `vendor/prompt-suggester/suggester-settings-ui.js:164` |
| 中文文案 | `i18n-locales.js` 的 `UI_TABLE`（每键 9 语数组，下标 0 = zh-CN） |
| `v1.0.9-beta.2` 锚点改动 | `git diff v1.0.8 v1.0.9-beta.2 -- settings-panel.js`（24 行，仅锚点查找） |

**本仓**

| 内容 | 位置 |
| :--- | :--- |
| 设置卡 | `app/payload/src/19b-settings-page.js` |
| localStorage 键 | `app/payload/src/02-state.js:1-13`、`11-omni.js:9-11`、`12-thought.js:22-24` |
| 偏好默认值 | `app/payload/src/04-i18n-format.js:320-341` |
| 主题引擎 | `app/payload/src/03-themes.js:209-452` |
| 设置 API | `app/payload/src/19-api.js:312-323` |
| daemon 配置与下发 | `app/daemon.mjs:64`、`202-209`、`262-265`、`819`、`843-863` |
| 配置项说明 | `app/config.default.json` |
| 宿主设置页事实 | `docs/HOST_FACTS.md` #27 |
| 设置卡三方案预览 | `poc/settings-preview/`，行定义 `assets/preview.js:104-137`，控件类型判定 `:158-165` |
| 四套件对设置控件的引用 | `hud-i18n-quota-test.mjs:234-238`、`253`、`266`、`282-287`、`352-357`；`hud-layer-test.mjs:198`、`213`、`221`、`312`、`344-345`；`cursor-rim-test.mjs:157`、`170`、`322`；`phase-c-ui-test.mjs:195`、`201` |
| 相关记忆教训 | React 重挂幂等轮询、F1 周期禁令、`evalJson` 无 `awaitPromise` |
