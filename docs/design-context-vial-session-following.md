# 上下文试管「会话跟随」设计草案:data-session-id 直读 + 空会话预填充语义

- **日期**:2026-12-02
- **状态**:Implemented（v0.11.0 已按 §5 落地并热升级验证，同步补齐未发送空白草稿 `data-session-id="draft"` 零请求休眠；2026-12-02 离线 10 套 402/402 + 活体 `probe-v093-accept` 10/10 + `uitest-v10` 17/17 全绿，审计修复详见 CHANGELOG 0.11.0）
- **触发**:人工切换会话时试管水位不变——现状口径是「所有在场(live)会话中最近一次完成请求」,不是「当前查看会话」
- **本仓基线**:v0.10.2(`app/data.mjs`、`app/daemon.mjs`、`app/payload/boot.js`)
- **代际声明(2026-12-16 补)**:声明的基线 `v0.10.2` 已不可解析,但本稿**不含**本仓源文件的行号锚点,故 `probe-anchors --claims` 对本稿记 `BASE_GONE` **0** 条——基线死掉只意味着行号不可复原,不产生免检条目;仍标明代际,免得读者按今天的树去核当年的测量。
- **参考项目**:
  - [`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism)(本地克隆 `reference/obsidian-prism/`,仅研读,净室纪律同 absorption-plan)
  - [`openchamber/openchamber`](https://github.com/openchamber/openchamber)(仅远程源码只读审查,未本地安装)

---

## 1. 现状口径(v0.10.2)与问题

### 1.1 取数逻辑(`app/data.mjs` `fetchContext`)

- 数据源:usage 库 `db.sqlite` 的 `model_usage` 表,取 `status='completed'` 按 `started_at DESC, rowid DESC` 第一条;
- 会话筛选:优先限定在 `session_runtime_presence` 在场集合内,无在场行(app 关闭/在场过期)回退全局最新;
- 水位 = 该行 `input_tokens + output_tokens`(input 已含 cache 读写分解,output 已含 reasoning,均不重复叠加);
- 容量 = 按模型前缀查 `contextCapacity`,默认 1,048,576(GLM-5.x 1M 配置上限)。

### 1.2 为什么切会话水位不动

`db.sqlite` 只有「哪些会话在场」和「每次请求用量行」,没有「UI 当前聚焦哪个会话」;daemon 是只读库的外部进程,感知不到界面切换。因此在场集合里「最近完成请求」的会话持续占住水位,直到某会话产生新的完成行才跳变。推送侧同理:3s tick 只看 WAL mtime,纯切换不触发重算重推。

---

## 2. 探针结论(ZCode 桌面端,2026-12-02 实测)

### 2.1 当前会话 ID 有原生 DOM 锚点,零 Fiber 依赖

主对话面板节点直接携带:

```html
<div data-testid="v4-session-pane-workspace-main"
     data-session-id="sess_<uuid>"
     data-session-lifecycle="ready">
```

- 该节点同时包含 `[data-testid="v4-composer"]` 与 `[data-testid="v4-timeline"]`,故 `composer.closest('[data-session-id]')` 即可 O(1) 取得;
- 单窗口场景页面内**恒只有 1 个** `[data-session-id]` 节点(切换即替换,无隐藏僵尸面板);
- URL 不携带会话 ID(固定 `index.html?restoreSession=true...`),DOM 属性是唯一主真源;
- 切换会话时 `data-session-id` 立即变化(实测两次探针间从 `sess_bbbb2222…` 变为 `sess_aaaa1111…`)。

### 2.2 DOM ID 与 db.sqlite 精确对齐

实测三个会话用 DOM 读到的 `sess_<uuid>` 直查 `model_usage`(取该 session 最新完成行 input+output)与 `session.directory`:

| DOM 读到的 session | workspace | 最新完成行 tokens |
|---|---|---|
| `sess_aaaa1111-…` | `/Users/<user>/Projects/project-alpha` | 175.4K |
| `sess_bbbb2222-…` | `/Users/<user>/Projects/project-beta` | 45.2K |
| `sess_cccc3333-…` | `/Users/<user>/Projects/zcode-prism` | 100.3K |

结论:DOM ID 就是 `model_usage.session_id` / `session.id` 的原生格式,查询无需任何映射层。

### 2.3 顺带发现(备用信号,不采用)

- **`[data-testid="v4-session-title"]` 不能当会话身份**(v0.11.1 修复 outline 串台时发现):该节点在当前宿主构建中**存在但文本渲染为空**,任何会话读到的都是 `''`——工作台 outline 曾以 title 文本作会话 key,导致 `wbTurns` 跨切换不清空、`data-row-id`(每会话独立小整数)复用时新会话文案被上一会话条目遮蔽。会话身份唯一可信锚点是 `data-session-id`;
- React Fiber 树有 `activeSessionId` / `activeTaskId` / `sessionKey` 等属性(step≈83 的 workspace 级组件),可作为 DOM 属性失效时的备选,但脆弱性高于原生 DOM 属性,不作主路径;
- `localStorage` 有按 workspace 的 `zcode-v4-last-session:v1:<path>` 键,但它是「该 workspace 上次会话」而非「当前正在查看」,口径不符;
- `session_runtime_presence` 每行含 `process_id`,未来多窗口归属判定可用(见 §5.4)。

---

## 3. 上游做法对照

### 3.1 obsidian-prism(Antigravity):前端带 conversationId 主动拉

三段链路(见 `reference/obsidian-prism/pulse-vial-bridge.js`、`sidecars/daemon/main.mjs`、`vendor/pulse-dashboard/sidecars/panel/store.mjs`):

1. 前端从 `[data-cascade-id]` 或 URL `/c/<uuid>` 提取当前会话;首页则不挂载;
2. 页面经 CDP binding `__agPrismMetricsCall({ conversationId })` 主动拉取(Pull),daemon 查完经 `Runtime.evaluate` 回 `__agPrismMetricsResolve` 送回页面;
3. 后端 `snapshot({ conversationId })` 指定 ID 优先查询,未传才回退最近会话(`summaries[0]`)。

与我们现状的本质差别:**前端读会话标识 + 主动拉取**,daemon 不再盲推。

### 3.2 openchamber(OpenCode 系):currentSessionId + 消息内 tokens 走读

关键文件(`packages/ui/src`):

- `components/layout/useCurrentContextReading.ts`:`sessionId` 来自 `useSessionUIStore(state => state.currentSessionId)`,严格跟随当前查看会话;
- `stores/utils/tokenUtils.ts` `findLatestContextFill`:从消息列表**尾部倒查**,最近一条 `tokens.total > 0` 的 assistant 消息即上下文占用;倒查先遇 `role==='compaction'`(已完成无错)则状态为 `compacted`;
- `components/ui/contextUsageReading.ts`:无读数(空会话)时上游不渲染水位而非显示 0 或串台值;percentage 上限 clamp 999%;
- `components/layout/contextBreakdown.ts`:user / assistant / tool / **other** 四桶归因,`other = total - estimated` 兜底,**官方语义明确写明 prompt、tool/MCP schema、skills 落在 other 桶**,且四桶是估算非精确计数;
- 空会话(无任何 assistant tokens)→ `findLatestContextFill` 返回 `null` → 无读数。

### 3.3 吸收判断

- **采纳**(openchamber 口径):严格跟随当前查看会话;空会话显示「无读数」而不是 0 或别的会话值;`compacted` 作为独立状态;
- **采纳**(obsidian-prism 机制):前端 ↔ daemon 的双向通道形态(我们已有 OmniGateway 本地网关,可承载 Pull);
- **不采纳**:Fiber 走读作主路径、URL 解析(ZCode URL 无会话 ID)。

---

## 4. 空白新会话与「skills 等预填充」可见性

### 4.1 结论:预填充只在第一轮完成后才可测,之前无任何本地信号

- 空白新会话在 `db.sqlite` 中**零行**:`model_usage` 无行(首请求未发生),`message` 表最多只有 user 消息(assistant 消息及其 `tokens` 分解尚不存在);
- 预填充(system prompt + skills + tool/MCP schema + AGENTS.md 等)**不是独立记录的**,它只体现在第一次完成请求的 `input_tokens` 里;
- 因此「新会话能读到的 skills 预填充」答案是:**首轮完成前读不到;首轮完成后,`input_tokens` 就是该会话(模型+环境)预填充总量的一次性显影**。openchamber 同样如此——skills 只出现在 other 桶的估算里,无独立计数。

### 4.2 可选增强(记录备查,不承诺)

- **预填充基线参考值**:全库扫描同模型最小 main-turn `input_tokens`(实测 GLM-5.3-Flash ≈ 14.5K,deepseek-v4.1-flash 见过 0 的异常行需过滤)作为「裸预填充」经验值;新会话首轮完成后可用 `input_tokens - 基线` 粗估「本会话注入量」。属估算口径,若做须在浮层标注 estimate;
- `model_usage.status='running'` 行存在,但实测 token 字段在完成前置零,流中无增量可读,不能用来提前显示;
- ZCode `message.data`(assistant)自带 `tokens.total/input/output/cache` 分解,与 openchamber `findLatestContextFill` 同构——若未来想绕开 `model_usage` 直接走消息流(例如想拿到「每轮之后」而非「每请求」的占用),数据层已具备,暂无必要。

---

## 5. 目标设计(草案)

### 5.1 数据层(`app/data.mjs`)

`fetchContext(sessionId?)` / `fetchSpeed(sessionId?)` / `fetchWorkspaceRoot(sessionId?)` 增加可选显式会话参数:

- 传入 `sessionId`:`WHERE session_id = ?` 严格查询;无任何完成行 → 返回 `{ empty: true }` 之类的无读数快照(水位归隐,浮层显式「no completed turn yet」);
- 未传:维持 presence 集合 → 全局最新的口径,兼容非对话页/DOM 未就绪/多窗口外实例。落地时顺带修复:fill-source 过滤(排除 `session_title` / `compact` 行)同样应用到无 sid 的全局路径——v0.10.2 的无过滤全局 pick 可能把 ~235 token 的标题行读成近零水位;该处与 v0.10.2 非字节级兼容,属有意修复(见实现注释与 data-plane §10 断言)。

### 5.2 前端(`app/payload/boot.js`)

- 挂载后以 `composer.closest('[data-session-id]')`(或 `document.querySelector('[data-session-id]')`)读取当前会话 ID;
- `MutationObserver` 盯该属性(`attributes` 过滤 `data-session-id`;`data-session-lifecycle` 不单独订阅——lifecycle 翻转必伴随 id 翻转或数据推送,减一个过滤维度,变化即触发「会话切换」回调);
- 缓存于 `window.__zprism` 内部状态,随 setData 通道之外单独暴露 `__zprism.getSessionId()` 供 daemon 读取。

### 5.3 同步通道(双层,任一存活即工作)

1. **快路径(omni 开启时)**:OmniGateway 增加同 token 鉴权的只读端点(如 `GET /session?sessionId=…`),boot.js 在会话切换瞬间即时拉取 `{ ctx, speed, wsRoot }` 并本地渲染,切换零延迟;
2. **兜底路径(omniModule:'off' 也可用)**:daemon 3s tick 的 attach probe 里顺带 eval 读 `__zprism.getSessionId()`,记忆 per-target 的 `lastSessionId`;变化或 WAL 变动时按该 ID 重算并 `setData` 推送(延迟 ≤3s,可接受)。

### 5.4 多窗口与边界

- per-target 记忆 session ID,两个窗口各随各的面板,互不串台;
- `data-session-id` 缺失(首页/设置页)→ 落地取「sticky 冻结」语义:daemon 保留该 target 最后已知的会话 ID 继续取数,payload 侧守卫对 DOM 无 sid 时放行推送——主屏试管保持在离开前的会话上,而非回落全局口径或清空;这是三种可选语义(回落/清空/冻结)中有意选的一种,代价是主屏数字仍随后台会话跳动;
- 会话被 compact(`session.time_compacting` / compaction 消息)时沿用 openchamber 的 `compacted` 状态语义,水位显示「已压缩」而非错误值;
- 测试租约(`__zprismTestLease`)路径不引入新依赖;新增端点必须与既有 omni token 同源鉴权,不得新增裸端口。

### 5.5 验收口径(实现时展开)

- 切换会话 ≤3s(兜底)/即时(快路径)水位随动;
- 空白新会话显示无读数,不显示其他会话水位;
- 首轮完成后水位 = 该会话最新完成行 input+output,与 db 直查一致;
- omni 关闭时兜底路径仍工作;
- 既有离线套件(9 套)全绿 + 新增会话跟随单测(stub DOM 属性切换)。

---

## 6. 法务与纪律边界

- 本设计为净室重写:obsidian-prism 仅借鉴「前端带会话 ID 拉取」的机制形态;openchamber 仅借鉴「跟随当前会话 + 消息倒查 + other 桶语义」的公开统计口径,零代码拷贝;
- 不新增凭据接触面、不新增常驻端口、不触碰 app.asar(延续 absorption-plan 红线);
- 预填充基线等估算能力如落地,浮层必须显式标注估算属性,避免与精确计数混淆。
