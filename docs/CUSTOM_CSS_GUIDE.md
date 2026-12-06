# ZCode Prism 用户自定义样式指南 (`custom.css`)

> 适用版本：`zcode-prism >= v0.15.0`（Phase C）

## 1. 启用与存放路径

- **文件位置**：`~/Library/Application Support/zcode-prism/custom.css`
- **默认开关**：`app/config.json` 中 `"customCss": "off"`（安全默认关闭）
- **开启方法**：
  1. 在 `app/config.json` 中设置 `"customCss": "on"`；
  2. 执行 `launchctl kickstart -k "gui/$(id -u)/dev.acfufu.zcode-prism"` 使新配置生效；
  3. 此后每次编辑保存 `custom.css`，daemon 会在 **3 秒 tick** 内自动检测 `dev:ino:mtimeMs:ctimeMs:size` 指纹变化并热推送到主渲染器与所有 `zcode-sandbox://` 沙盒 iframe（无需重启 ZCode）。
- **安全与保留约束**：
  - 文件必须为普通文件，**拒绝符号链接**（`lstatSync` + `O_NOFOLLOW` + 后置 `dev:ino` TOCTOU 复检）；
  - UTF-8 体积上限 **256 KB**（超限会拒绝注入并在日志告警）；
  - **无宿主 CSP 防护（仅用可信本地 CSS）**：ZCode 主渲染页面本身不带限制外联资源的 `<meta CSP>`，因此 `custom.css` 内切勿加载来历不明的第三方远程 `@import`、外链字体或陌生 CSS 片段；
  - 注入节点 `<style id="zprism-custom-css">` 始终挂载于 `<head>` 末尾以压过宿主与主题预设的层叠顺序；
  - 仓库更新与默认卸载（`app/uninstall.sh`）**会保留用户 `custom.css`**，仅传入 `app/uninstall.sh --purge` 时才会一并删除。

---

## 2. 经验证的 ZCode 4.x 稳定选择器

以下选择器均通过 `probe.mjs` / `probe-working-state.mjs` 在活体 ZCode 4.x 中实证可用，优先推荐针对 `data-testid` / `data-*` 属性与语义变量编写规则（避免依赖易变的 Tailwind 混淆类名）：

| 区域 | 稳定选择器 | 说明 |
|---|---|---|
| 主会话窗格 | `[data-testid="v4-session-pane-workspace-main"]` | 含 `data-session-id`、`data-session-lifecycle` |
| 对话时间线 | `[data-testid="v4-timeline"]` | 虚拟滚动主容器（含 `[data-testid="conversation"]`） |
| 对话行条目 | `[data-testid^="v4-row-"]` | 时间线单条消息行（含 `data-row-id`） |
| 底部输入区域 | `[data-testid="v4-composer"]` | 外层区域容器（`.chat-composer-region`） |
| 输入卡片表面 | `[data-testid="v4-composer"] .chat-composer-input-surface` | 带圆角的外层输入框卡片 |
| Lexical 编辑框 | `[data-testid="v4-composer-input"]` | `contenteditable="true"` 富文本输入节点 |
| 发送 / 停止按钮 | `[data-testid="v4-composer-send"]` / `[data-testid="v4-stop"]` | 空闲为发送，生成中切换为停止 |
| 左侧边栏 | `[data-testid="sidebar"]` | 含 `[data-testid="task-list"]` 与项目树 |
| 模型选择弹层 | `[data-testid="composer-model-panel"]` | 含 `[data-testid="chat-model-select-trigger"]` 触发器 |
| 深色 / 亮色根作用域 | `html.dark` / `html:not(.dark)` | 宿主跟随系统外观切换的根类 |
| Prism 主题作用域 | `html[data-zprism-theme]` | Prism 当前激活主题属性（`prism`/`forest`/`ember`） |

---

## 3. 语义 CSS 变量体系（`--color-*`）

ZCode 4.x 渲染层在 `:root` / `html.dark` 上声明了完整语义化 `--color-*` 变量体系（活体实测当前版本 208 项语义变量，连同扩展/图表子项共计 240+ 变量槽位），Tailwind 工具类直接消费这些自定义属性。通过覆盖变量即可无痛定制整体色调，无需强写 `!important` 覆盖具体组件样式。

### 核心表面与文字变量
- `--color-background`、`--color-background-alt`、`--color-header`、`--color-panel`、`--color-sidebar`
- `--color-card`、`--color-card-selected`、`--color-card-border`
- `--color-popover`、`--color-popover-foreground`、`--color-popover-border`、`--color-popover-header`
- `--color-surface`、`--color-surface-hover`、`--color-hover`、`--color-selected`
- `--color-foreground`、`--color-foreground-subtle`、`--color-foreground-subtlest`、`--color-foreground-inverse`

### 输入框、边框与强调色
- `--color-brand`、`--color-accent`、`--color-primary`、`--color-primary-foreground`
- `--color-input`、`--color-input-focused`、`--color-input-border`、`--color-input-border-hover`、`--color-input-border-focused`
- `--color-border`、`--color-border-hover`、`--color-resize-handle`

### 状态与消息气泡变量
- `--color-user-message-bubble`（用户消息气泡背景，最适合做轻量微着色）
- `--color-warning`、`--color-warning-surface`、`--color-warning-surface-foreground`
- `--color-destructive`、`--color-destructive-surface`、`--color-destructive-surface-foreground`（注意：ZCode 4.x 宿主原生危险色名为 `--color-destructive`，而非 `--color-danger`）
- `--color-success`、`--color-success-surface`、`--color-success-surface-foreground`
- `--color-diff-added`、`--color-diff-removed`、`--color-terminal-bg`

> **提示**：若希望同时兼容 Prism 主题切换，请在规则中使用 `var(--color-brand)` 等语义变量（或在 `html.dark[data-zprism-theme]` / `:root` 中按需覆写对应 token）。

---

## 4. 即贴即用配方（Recipes）

将以下任意片段粘贴到 `~/Library/Application Support/zcode-prism/custom.css` 并保存即可生效：

### 配方 A：紧凑排版（Compact Layout）

收紧对话流、输入框边距与侧边栏行高，适合高密度信息浏览：

```css
/* 收紧输入区底部空白与卡片内距 */
[data-testid="v4-composer"] {
  padding-bottom: 8px;
}

[data-testid="v4-composer"] .chat-composer-input-surface form > div:last-child {
  padding: 8px 10px;
  gap: 6px;
}

[data-testid="v4-composer-input"] {
  min-height: 28px;
}

/* 收紧对话消息行与代码块间距 */
[data-testid="v4-timeline"] [data-testid^="v4-row-"] {
  padding-top: 6px;
  padding-bottom: 6px;
}

/* 收紧左侧任务列表条目的上下内距 */
[data-testid="task-list"] [data-testid^="task-item-"] {
  padding-top: 4px;
  padding-bottom: 4px;
}
```

### 配方 B：用户消息气泡微着色（Subtle User Bubble Tint）

利用宿主原生 `--color-user-message-bubble` 语义变量叠加品牌色微光，自动适配深浅主题：

```css
/* 深色模式下叠加 12% 品牌色微着色 */
html.dark {
  --color-user-message-bubble: color-mix(in srgb, var(--color-brand) 12%, transparent);
}

/* 亮色模式下使用更柔和的 8% 品牌色微着色 */
html:not(.dark) {
  --color-user-message-bubble: color-mix(in srgb, var(--color-brand) 8%, transparent);
}
```

### 配方 C：柔和自定义滚动条与高亮聚焦框

```css
[data-testid="v4-timeline"]::-webkit-scrollbar {
  width: 6px;
}

[data-testid="v4-timeline"]::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--color-foreground-subtle) 35%, transparent);
  border-radius: 999px;
}

[data-testid="v4-composer"]:focus-within .chat-composer-input-surface {
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-brand) 38%, transparent);
}
```

### 配方 D：侧栏开合零过渡（Instant Side Pane Toggle）

跳过右侧工作区面板展开/收起时的 `flex-grow` 动画，避免切换期间连续多帧重排（偏好瞬切体验时使用；不影响内容与数据）：

```css
[data-panel]:has([data-workspace-side-frame="true"]) {
  transition-duration: 0s !important;
}
```

### 配方 E：长回合离屏跳过绘制（实验性 · `content-visibility`）

跳过已完成回合内离屏行的绘制阶段（显式排除正在流式生成的活尾，并使用 `auto` 记住已测量高度以避开 virtualizer 高度失真）。注意：本规则仅减少绘制开销，不减少 DOM 节点或强制布局；滚入尚未渲染过的超长块时首次可能产生一次高度校准跳动：

```css
[data-v4-turn-unit="true"]:not([data-v4-running-live-tail]) [data-row-id] {
  content-visibility: auto;
  contain-intrinsic-size: auto 160px;
}
```
