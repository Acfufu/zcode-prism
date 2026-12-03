/* sample-data.js — 子代理遥测预览样例数据（原型专用，不属于 app/ 交付物）。
 *
 * 通过 <script src> 以 window.ZP_SAMPLE 注入（file:// 下 fetch 会被拦，故不用 JSON）。
 * 全部数值、会话 ID、任务标题与预测均按 fetchSpeed() / fetchUsage() / forecastPool()
 * 的契约形状构造为纯合成演示样例：
 *   a          7 个 Explore，12–28 轮，0.9–2.6M tok，水位 8.4–14.8%；
 *   b          14 个 general-purpose，16–52 轮，0.7–3.2M tok，水位 4.5–11.2%；
 *   truncated  合成截断场景（总计 201 个子代理：汇总覆盖全部，明细展示前 16）；
 *   active     同 b 场景，末 3 个标为运行中；none 为无子会话场景。
 *
 * 快照形状对齐 fetchSpeed() 契约（★ 为本预览新增字段）：
 *   ownTokens ★ / subagentCount ★ / subagentAvgTps ★（对采样轮次按输出 token 加权） /
 *   subagentsTruncated ★ / subagentTypes ★ / subagents ★ / subPeakTps ★ / subCtxMaxPct ★
 *   （后两个取列出代理的极值）；today 对齐 fetchUsage() 的今日用量 ★ 主/子拆分。 */
(function () {
  'use strict';

  var NOW = Date.now();
  var CAPACITY = 1048576;

  var TODAY_ALL = { requests: 420, tokensIn: 48600000, tokensOut: 620000, cacheRead: 45200000, subagentRequests: 64, subagentTokensIn: 8400000, subagentTokensOut: 142000 };
  var TODAY_NONE = { requests: 420, tokensIn: 48600000, tokensOut: 620000, cacheRead: 45200000, subagentRequests: 0, subagentTokensIn: 0, subagentTokensOut: 0 };

  var TITLES = {
    a: ["检索 data.mjs 的速率与配额口径，确认 5 小时窗与每周池的 token 折算、峰谷倍率叠加顺序，整理弹卡可复用的字段","梳理 08b 弹卡的页签渲染链路，定位额度行、趋势行与水位条的 DOM 结构和类名约定，给出新增页签的最小改动路径","全库搜索 zp-vc 前缀样式，汇总弹卡的 CSS 变量与深浅色板，标出会被静态棘轮锁死的色值清单与允许浮动范围","排查 WAL 增量推数在长会话下的延迟来源，对比定期全量与增量两条路径的耗时分布，给出采样间隔与去抖参数建议","阅读 omni 网关 /stream 的 Range 分片与校验顺序，评估 206 响应下追加自定义头的兼容风险与回退方案","统计近 14 轮会话的首字延迟与峰值分布，找出离群样本的公共特征，比如长思考、工具调用与缓存未命中，输出一份可复核的摘要","检索 HOST_FACTS 中 document-start 注入时序记录，确认沙盒 iframe 主题同步的三种失败模式与护栏条款"],
    b: ["为 data.mjs 的双池配额解析补一组离线测试，覆盖重置卡冲抵、跨日翻窗、峰谷倍率边界与夏令时跳变四类样本，全部不依赖网络","汇总 04 号 i18n 字典里弹卡与 HUD 的全部键名，比对中英文案长度差异，标出会在窄列溢出的条目并给出等价缩写建议","把样例会话的速率序列转成 sparkline 规格说明，写清平滑系数、离群剔除阈值与坐标换算公式，让渲染层可以照抄实现","梳理 translate.mjs 四遍掩码流水线，画出每遍的输入输出契约，指出 GTX 与 Edge 通道的超时回退差异与重试代价","统计 db.sqlite 只读副本里子代理会话的轮数与 token 分布，按任务类型分组输出 CSV 样例与直方图，附口径说明","排查 custom.css 热重载指纹在 symlink 替换下的 TOCTOU 窗口，复现竞态并验证 inode 复检能否拦截","阅读弹卡活体回归的断言清单，补齐「子代理页签不出现」与「截断提示文案正确换行」两条用例的选择器与预期截图说明","对比 settings-preview 三个方案的控件行高与焦点样式，摘出能复用到弹卡页签的分段胶囊参数，标注需要改动的变量名","为 install.sh 的 launchd 标签生成唯一化改造方案，列出 plist 字段、端口文件路径与卸载脚本的清理顺序","检索 CDP 客户端里 persist-script 的注册时序，确认主窗与沙盒双目标下的注入顺序保证、失败重试路径与超时上限","把 evidence 目录里的演示 CSV 转成测试夹具，写一个不依赖网络的格式校验器，覆盖空行、引号转义与超长字段三类边界","梳理 data.mjs 区域家族解析的回退链，画出从模型名到区域键的判定树，标出两处大小写敏感隐患与对应回归样本","为弹卡趋势页的「打开用量控制台」链接补一份埋点说明，写清 omni /open-with 的参数签名、白名单校验与失败静默策略","汇总 payload 构建产物 boot.js 的模块拼接顺序，核对 00 到 20 号文件的依赖方向，标出顺序敏感的两处初始化"],
    g: ["把 omni-workbench 的表格渲染拆成独立模块，每改一处就跑离线套件，累计上百轮后汇总失败用例、修复顺序与回归清单","逐文件核对 payload 的 i18n 键覆盖，补齐缺失翻译并校验中英文长度，对会在窄列溢出的条目给出等价缩写","重跑全部活体回归并归档证据，对每条失败断言定位根因，区分真实回归与并发抖动，输出可复核的复现步骤","梳理 daemon 状态机的重启分支，补齐实例归属判定的边界用例，重写相关注释并给出时序图说明","为数据面新增只读探针，覆盖 WAL 增量、跨日翻窗与夏令时跳变三类场景，全部离线可复现","审计自定义样式的热重载链路，复现符号链接替换下的竞态，验证 inode 复检能否稳定拦截","整理上下文试管的着色器常量表，替换被保留字污染的标识符，逐个编译确认没有静默降级","对照上游设置中心逐键比对本地实现，列出缺口、命名差异与迁移风险，给出分批吸收的顺序建议","把演示夹具转成带序列号的生成器，避免同毫秒同大小的样本撞车，补上确定性身份与自检脚本","排查沙盒 iframe 主题同步的三种失败模式，补日志埋点，写明每种模式的触发条件与护栏","重构 HUD 的配额行渲染，抽出预测文案函数，覆盖耗尽、吃紧、正常、空闲与已重置五种状态","通读宿主设置页的路由实现，确认寄生卡在 React 重挂后的恢复时序，压测连续切换导航","为翻译通道补超时与回退测试，验证思考关闭参数生效，统计两条通道的成功率与首包延迟","核对安装脚本的 launchd 标签与端口文件路径，补卸载清理顺序说明，验证重复安装的幂等性","收敛测试租约机制，消除守护进程稳态推数对桩网关的干扰，补隔离快照的原子性断言","复核资源占用审计的结论，逐项复测优化前后的 CPU 与文件句柄数，标出仍未闭环的两项"]
  };

  var RAW = {
    a: {
      /* 合成主会话：own 12.4M tok · 均速 94.2 · 上轮 82.6 · 峰值 132.4 · 84 轮 */
      parent: { sessionAvgTps: 94.2, lastTps: 82.6, lastTtftMs: 1840, peakTps: 132.4, sampleCount: 84, ownTokens: 12400000,
        recent: [
          { tps: 112.4, out: 120, ttftMs: 2410, agoMs: 1620000 }, { tps: 96.2, out: 180, ttftMs: 2150, agoMs: 1560000 }, { tps: 88.5, out: 140, ttftMs: 2020, agoMs: 1500000 }, { tps: 91.0, out: 640, ttftMs: 1940, agoMs: 1440000 }, { tps: 132.4, out: 720, ttftMs: 1890, agoMs: 1380000 }, { tps: 98.4, out: 410, ttftMs: 1760, agoMs: 1320000 }, { tps: 92.8, out: 220, ttftMs: 1880, agoMs: 1260000 },
          { tps: 89.3, out: 310, ttftMs: 1920, agoMs: 1200000 }, { tps: 81.2, out: 260, ttftMs: 1850, agoMs: 1140000 }, { tps: 90.6, out: 480, ttftMs: 1910, agoMs: 960000 }, { tps: 101.8, out: 540, ttftMs: 1790, agoMs: 720000 }, { tps: 109.5, out: 890, ttftMs: 2040, agoMs: 480000 }, { tps: 79.4, out: 290, ttftMs: 1870, agoMs: 180000 }, { tps: 82.6, out: 320, ttftMs: 1840, agoMs: 90000 },
        ] },
      sub: { count: 7, tokens: 10500000, avgTps: 88.5, truncated: false, peakTps: 124.6, ctxMaxPct: 14.8 },
      types: [{"agent":"Explore","count":7,"tokens":10500000}],
      agents: [
        { turns: 28, tokens: 2600000, in: 2560000, out: 40000, avg: 94.1, last: 97.4, peak: 112.0, ttft: 1620, agoMs: 2400000, running: false, ctx: { tokens: 155000, capacity: 1048576, usedPct: 14.8, compacted: false } },
        { turns: 26, tokens: 1950000, in: 1918000, out: 32000, avg: 96.8, last: 95.2, peak: 124.6, ttft: 1380, agoMs: 1800000, running: false, ctx: { tokens: 118000, capacity: 1048576, usedPct: 11.3, compacted: false } },
        { turns: 20, tokens: 1450000, in: 1420000, out: 30000, avg: 88.4, last: 91.0, peak: 108.4, ttft: 1740, agoMs: 2200000, running: false, ctx: { tokens: 112000, capacity: 1048576, usedPct: 10.7, compacted: false } },
        { turns: 19, tokens: 1300000, in: 1272000, out: 28000, avg: 90.2, last: 94.8, peak: 103.5, ttft: 1590, agoMs: 2500000, running: false, ctx: { tokens: 106000, capacity: 1048576, usedPct: 10.1, compacted: false } },
        { turns: 18, tokens: 1200000, in: 1170000, out: 30000, avg: 64.5, last: 68.2, peak: 76.8, ttft: 2140, agoMs: 2100000, running: false, ctx: { tokens: 92000, capacity: 1048576, usedPct: 8.8, compacted: false } },
        { turns: 15, tokens: 1100000, in: 1074000, out: 26000, avg: 104.3, last: 102.1, peak: 119.2, ttft: 1490, agoMs: 2650000, running: false, ctx: { tokens: 96000, capacity: 1048576, usedPct: 9.2, compacted: false } },
        { turns: 12, tokens: 900000, in: 876000, out: 24000, avg: 89.6, last: 96.4, peak: 100.8, ttft: 1540, agoMs: 2700000, running: false, ctx: { tokens: 88000, capacity: 1048576, usedPct: 8.4, compacted: false } },
      ]
    },
    b: {
      /* 合成主会话：own 4.8M tok · 均速 68.4 · 上轮 65.8 · 峰值 96.2 · 44 轮 */
      parent: { sessionAvgTps: 68.4, lastTps: 65.8, lastTtftMs: 1480, peakTps: 96.2, sampleCount: 44, ownTokens: 4800000,
        recent: [
          { tps: 96.2, out: 90, ttftMs: 2180, agoMs: 2200000 }, { tps: 84.5, out: 280, ttftMs: 2040, agoMs: 1800000 }, { tps: 72.1, out: 140, ttftMs: 1960, agoMs: 1620000 }, { tps: 66.4, out: 310, ttftMs: 1890, agoMs: 1480000 }, { tps: 76.8, out: 190, ttftMs: 1750, agoMs: 1320000 }, { tps: 70.2, out: 340, ttftMs: 1620, agoMs: 960000 }, { tps: 71.8, out: 460, ttftMs: 1840, agoMs: 840000 },
          { tps: 73.4, out: 580, ttftMs: 1420, agoMs: 720000 }, { tps: 65.2, out: 420, ttftMs: 1960, agoMs: 600000 }, { tps: 61.9, out: 640, ttftMs: 1890, agoMs: 520000 }, { tps: 62.5, out: 210, ttftMs: 1510, agoMs: 450000 }, { tps: 69.8, out: 940, ttftMs: 1780, agoMs: 390000 }, { tps: 74.6, out: 320, ttftMs: 1410, agoMs: 340000 }, { tps: 65.8, out: 620, ttftMs: 1480, agoMs: 300000 },
        ] },
      sub: { count: 14, tokens: 23800000, avgTps: 62.5, truncated: false, peakTps: 121.4, ctxMaxPct: 11.2 },
      types: [{"agent":"general-purpose","count":14,"tokens":23800000}],
      agents: [
        { turns: 52, tokens: 3200000, in: 3168000, out: 32000, avg: 61.4, last: 70.2, peak: 84.0, ttft: 1640, agoMs: 4200000, running: false, ctx: { tokens: 92000, capacity: 1048576, usedPct: 8.8, compacted: false } },
        { turns: 48, tokens: 2950000, in: 2912000, out: 38000, avg: 62.0, last: 72.8, peak: 86.4, ttft: 2120, agoMs: 900000, running: false, ctx: { tokens: 88000, capacity: 1048576, usedPct: 8.4, compacted: false } },
        { turns: 40, tokens: 2600000, in: 2556000, out: 44000, avg: 58.6, last: 69.4, peak: 79.2, ttft: 1580, agoMs: 3900000, running: false, ctx: { tokens: 117000, capacity: 1048576, usedPct: 11.2, compacted: false } },
        { turns: 38, tokens: 2250000, in: 2219000, out: 31000, avg: 60.2, last: 78.5, peak: 81.6, ttft: 2240, agoMs: 5100000, running: false, ctx: { tokens: 84000, capacity: 1048576, usedPct: 8.0, compacted: false } },
        { turns: 36, tokens: 2050000, in: 2020000, out: 30000, avg: 75.4, last: 106.2, peak: 109.8, ttft: 2890, agoMs: 3600000, running: false, ctx: { tokens: 79000, capacity: 1048576, usedPct: 7.5, compacted: false } },
        { turns: 34, tokens: 1920000, in: 1890000, out: 30000, avg: 55.2, last: 64.8, peak: 77.4, ttft: 2340, agoMs: 1600000, running: false, ctx: { tokens: 94000, capacity: 1048576, usedPct: 9.0, compacted: false } },
        { turns: 32, tokens: 1740000, in: 1708000, out: 32000, avg: 63.0, last: 82.4, peak: 84.8, ttft: 2560, agoMs: 4900000, running: false, ctx: { tokens: 81000, capacity: 1048576, usedPct: 7.7, compacted: false } },
        { turns: 29, tokens: 1520000, in: 1492000, out: 28000, avg: 57.6, last: 63.2, peak: 75.0, ttft: 2480, agoMs: 2900000, running: false, ctx: { tokens: 72000, capacity: 1048576, usedPct: 6.9, compacted: false } },
        { turns: 26, tokens: 1340000, in: 1316000, out: 24000, avg: 53.4, last: 70.6, peak: 72.1, ttft: 2740, agoMs: 1750000, running: false, ctx: { tokens: 62000, capacity: 1048576, usedPct: 5.9, compacted: false } },
        { turns: 24, tokens: 1180000, in: 1158000, out: 22000, avg: 72.8, last: 118.4, peak: 121.4, ttft: 1210, agoMs: 3800000, running: false, ctx: { tokens: 64000, capacity: 1048576, usedPct: 6.1, compacted: false } },
        { turns: 22, tokens: 1060000, in: 1037000, out: 23000, avg: 67.2, last: 86.5, peak: 91.2, ttft: 1420, agoMs: 3100000, running: false, ctx: { tokens: 74000, capacity: 1048576, usedPct: 7.1, compacted: false } },
        { turns: 20, tokens: 840000, in: 822000, out: 18000, avg: 51.4, last: 69.2, peak: 71.0, ttft: 2960, agoMs: 2400000, running: false, ctx: { tokens: 47000, capacity: 1048576, usedPct: 4.5, compacted: false } },
        { turns: 18, tokens: 620000, in: 602000, out: 18000, avg: 60.8, last: 64.9, peak: 78.4, ttft: 2780, agoMs: 2200000, running: false, ctx: { tokens: 56000, capacity: 1048576, usedPct: 5.3, compacted: false } },
        { turns: 16, tokens: 530000, in: 513000, out: 17000, avg: 61.5, last: 68.4, peak: 72.6, ttft: 2420, agoMs: 3500000, running: false, ctx: { tokens: 58000, capacity: 1048576, usedPct: 5.5, compacted: false } },
      ]
    },
    truncated: {
      /* 合成主会话：own 36.2M tok · 均速 96.4 · 上轮 99.8 · 峰值 138.2 · 120 轮 */
      parent: { sessionAvgTps: 96.4, lastTps: 99.8, lastTtftMs: 2450, peakTps: 138.2, sampleCount: 120, ownTokens: 36200000,
        recent: [
          { tps: 90.2, out: 1120, ttftMs: 3200, agoMs: 3900000 }, { tps: 110.5, out: 280, ttftMs: 2980, agoMs: 3600000 }, { tps: 129.4, out: 520, ttftMs: 2640, agoMs: 3300000 }, { tps: 124.8, out: 490, ttftMs: 2820, agoMs: 3000000 }, { tps: 118.6, out: 640, ttftMs: 2710, agoMs: 2700000 }, { tps: 138.2, out: 430, ttftMs: 2540, agoMs: 2400000 }, { tps: 116.4, out: 980, ttftMs: 2480, agoMs: 2100000 },
          { tps: 126.0, out: 890, ttftMs: 2760, agoMs: 1800000 }, { tps: 121.2, out: 1040, ttftMs: 3180, agoMs: 1500000 }, { tps: 109.4, out: 240, ttftMs: 2620, agoMs: 1200000 }, { tps: 95.8, out: 180, ttftMs: 2490, agoMs: 960000 }, { tps: 86.2, out: 1420, ttftMs: 2880, agoMs: 840000 }, { tps: 72.4, out: 320, ttftMs: 2580, agoMs: 780000 }, { tps: 99.8, out: 920, ttftMs: 2450, agoMs: 720000 },
        ] },
      sub: { count: 201, tokens: 120400000, avgTps: 63.4, truncated: true, peakTps: 134.8, ctxMaxPct: 13.4 },
      types: [{"agent":"general-purpose","count":201,"tokens":120400000}],
      agents: [
        { turns: 96, tokens: 8400000, in: 8372000, out: 28000, avg: 88.4, last: 134.8, peak: 134.8, ttft: 2140, agoMs: 5600000, running: false, ctx: { tokens: 116000, capacity: 1048576, usedPct: 11.1, compacted: false } },
        { turns: 32, tokens: 2400000, in: 2382000, out: 18000, avg: 56.8, last: 64.2, peak: 74.5, ttft: 4820, agoMs: 9200000, running: false, ctx: { tokens: 140500, capacity: 1048576, usedPct: 13.4, compacted: false } },
        { turns: 44, tokens: 2150000, in: 2124000, out: 26000, avg: 55.9, last: 59.4, peak: 72.8, ttft: 1940, agoMs: 36000000, running: false, ctx: { tokens: 71000, capacity: 1048576, usedPct: 6.8, compacted: false } },
        { turns: 42, tokens: 2020000, in: 1998000, out: 22000, avg: 91.2, last: 108.4, peak: 114.6, ttft: 1520, agoMs: 28000000, running: false, ctx: { tokens: 70000, capacity: 1048576, usedPct: 6.7, compacted: false } },
        { turns: 48, tokens: 1960000, in: 1938000, out: 22000, avg: 48.2, last: 56.1, peak: 65.4, ttft: 2080, agoMs: 32000000, running: false, ctx: { tokens: 61500, capacity: 1048576, usedPct: 5.9, compacted: false } },
        { turns: 38, tokens: 1820000, in: 1796000, out: 24000, avg: 58.4, last: 65.8, peak: 75.2, ttft: 2380, agoMs: 34000000, running: false, ctx: { tokens: 72500, capacity: 1048576, usedPct: 6.9, compacted: false } },
        { turns: 38, tokens: 1700000, in: 1676000, out: 24000, avg: 56.1, last: 66.2, peak: 72.0, ttft: 1440, agoMs: 26000000, running: false, ctx: { tokens: 69000, capacity: 1048576, usedPct: 6.6, compacted: false } },
        { turns: 37, tokens: 1640000, in: 1618000, out: 22000, avg: 67.4, last: 79.8, peak: 81.4, ttft: 1580, agoMs: 19000000, running: false, ctx: { tokens: 67000, capacity: 1048576, usedPct: 6.4, compacted: false } },
        { turns: 41, tokens: 1590000, in: 1565000, out: 25000, avg: 58.8, last: 71.2, peak: 76.4, ttft: 4460, agoMs: 31000000, running: false, ctx: { tokens: 63000, capacity: 1048576, usedPct: 6.0, compacted: false } },
        { turns: 36, tokens: 1520000, in: 1498000, out: 22000, avg: 71.2, last: 84.0, peak: 98.6, ttft: 1320, agoMs: 11000000, running: false, ctx: { tokens: 58000, capacity: 1048576, usedPct: 5.5, compacted: false } },
        { turns: 30, tokens: 1480000, in: 1458000, out: 22000, avg: 54.6, last: 60.4, peak: 66.2, ttft: 2280, agoMs: 15000000, running: false, ctx: { tokens: 70000, capacity: 1048576, usedPct: 6.7, compacted: false } },
        { turns: 34, tokens: 1410000, in: 1387000, out: 23000, avg: 59.0, last: 73.6, peak: 75.8, ttft: 2340, agoMs: 18000000, running: false, ctx: { tokens: 62000, capacity: 1048576, usedPct: 5.9, compacted: false } },
        { turns: 37, tokens: 1360000, in: 1339000, out: 21000, avg: 92.4, last: 106.8, peak: 117.4, ttft: 3620, agoMs: 29000000, running: false, ctx: { tokens: 61500, capacity: 1048576, usedPct: 5.9, compacted: false } },
        { turns: 33, tokens: 1320000, in: 1292000, out: 28000, avg: 61.0, last: 70.4, peak: 75.6, ttft: 2290, agoMs: 35000000, running: false, ctx: { tokens: 66500, capacity: 1048576, usedPct: 6.3, compacted: false } },
        { turns: 28, tokens: 1270000, in: 1252000, out: 18000, avg: 69.8, last: 76.4, peak: 93.2, ttft: 1340, agoMs: 5200000, running: false, ctx: { tokens: 67000, capacity: 1048576, usedPct: 6.4, compacted: false } },
        { turns: 31, tokens: 1220000, in: 1199000, out: 21000, avg: 62.1, last: 68.0, peak: 72.4, ttft: 1260, agoMs: 2400000, running: false, ctx: { tokens: 61000, capacity: 1048576, usedPct: 5.8, compacted: false } },
      ]
    },
    active: {
      /* 合成主会话：同 b，末尾 3 个处于运行中 */
      parent: { sessionAvgTps: 68.4, lastTps: 65.8, lastTtftMs: 1480, peakTps: 96.2, sampleCount: 44, ownTokens: 4800000,
        recent: [
          { tps: 96.2, out: 90, ttftMs: 2180, agoMs: 2200000 }, { tps: 84.5, out: 280, ttftMs: 2040, agoMs: 1800000 }, { tps: 72.1, out: 140, ttftMs: 1960, agoMs: 1620000 }, { tps: 66.4, out: 310, ttftMs: 1890, agoMs: 1480000 }, { tps: 76.8, out: 190, ttftMs: 1750, agoMs: 1320000 }, { tps: 70.2, out: 340, ttftMs: 1620, agoMs: 960000 }, { tps: 71.8, out: 460, ttftMs: 1840, agoMs: 840000 },
          { tps: 73.4, out: 580, ttftMs: 1420, agoMs: 720000 }, { tps: 65.2, out: 420, ttftMs: 1960, agoMs: 600000 }, { tps: 61.9, out: 640, ttftMs: 1890, agoMs: 520000 }, { tps: 62.5, out: 210, ttftMs: 1510, agoMs: 450000 }, { tps: 69.8, out: 940, ttftMs: 1780, agoMs: 390000 }, { tps: 74.6, out: 320, ttftMs: 1410, agoMs: 340000 }, { tps: 65.8, out: 620, ttftMs: 1480, agoMs: 300000 },
        ] },
      sub: { count: 14, tokens: 23800000, avgTps: 62.5, truncated: false, peakTps: 121.4, ctxMaxPct: 11.2 },
      types: [{"agent":"general-purpose","count":14,"tokens":23800000}],
      agents: [
        { turns: 52, tokens: 3200000, in: 3168000, out: 32000, avg: 61.4, last: 70.2, peak: 84.0, ttft: 1640, agoMs: 4200000, running: false, ctx: { tokens: 92000, capacity: 1048576, usedPct: 8.8, compacted: false } },
        { turns: 48, tokens: 2950000, in: 2912000, out: 38000, avg: 62.0, last: 72.8, peak: 86.4, ttft: 2120, agoMs: 900000, running: false, ctx: { tokens: 88000, capacity: 1048576, usedPct: 8.4, compacted: false } },
        { turns: 40, tokens: 2600000, in: 2556000, out: 44000, avg: 58.6, last: 69.4, peak: 79.2, ttft: 1580, agoMs: 3900000, running: false, ctx: { tokens: 117000, capacity: 1048576, usedPct: 11.2, compacted: false } },
        { turns: 38, tokens: 2250000, in: 2219000, out: 31000, avg: 60.2, last: 78.5, peak: 81.6, ttft: 2240, agoMs: 5100000, running: false, ctx: { tokens: 84000, capacity: 1048576, usedPct: 8.0, compacted: false } },
        { turns: 36, tokens: 2050000, in: 2020000, out: 30000, avg: 75.4, last: 106.2, peak: 109.8, ttft: 2890, agoMs: 3600000, running: false, ctx: { tokens: 79000, capacity: 1048576, usedPct: 7.5, compacted: false } },
        { turns: 34, tokens: 1920000, in: 1890000, out: 30000, avg: 55.2, last: 64.8, peak: 77.4, ttft: 2340, agoMs: 1600000, running: false, ctx: { tokens: 94000, capacity: 1048576, usedPct: 9.0, compacted: false } },
        { turns: 32, tokens: 1740000, in: 1708000, out: 32000, avg: 63.0, last: 82.4, peak: 84.8, ttft: 2560, agoMs: 4900000, running: false, ctx: { tokens: 81000, capacity: 1048576, usedPct: 7.7, compacted: false } },
        { turns: 29, tokens: 1520000, in: 1492000, out: 28000, avg: 57.6, last: 63.2, peak: 75.0, ttft: 2480, agoMs: 2900000, running: false, ctx: { tokens: 72000, capacity: 1048576, usedPct: 6.9, compacted: false } },
        { turns: 26, tokens: 1340000, in: 1316000, out: 24000, avg: 53.4, last: 70.6, peak: 72.1, ttft: 2740, agoMs: 1750000, running: false, ctx: { tokens: 62000, capacity: 1048576, usedPct: 5.9, compacted: false } },
        { turns: 24, tokens: 1180000, in: 1158000, out: 22000, avg: 72.8, last: 118.4, peak: 121.4, ttft: 1210, agoMs: 3800000, running: false, ctx: { tokens: 64000, capacity: 1048576, usedPct: 6.1, compacted: false } },
        { turns: 22, tokens: 1060000, in: 1037000, out: 23000, avg: 67.2, last: 86.5, peak: 91.2, ttft: 1420, agoMs: 3100000, running: false, ctx: { tokens: 74000, capacity: 1048576, usedPct: 7.1, compacted: false } },
        { turns: 20, tokens: 840000, in: 822000, out: 18000, avg: 51.4, last: 69.2, peak: 71.0, ttft: 2960, agoMs: 4000, running: true, ctx: { tokens: 47000, capacity: 1048576, usedPct: 4.5, compacted: false } },
        { turns: 18, tokens: 620000, in: 602000, out: 18000, avg: 60.8, last: 64.9, peak: 78.4, ttft: 2780, agoMs: 11000, running: true, ctx: { tokens: 56000, capacity: 1048576, usedPct: 5.3, compacted: false } },
        { turns: 16, tokens: 530000, in: 513000, out: 17000, avg: 61.5, last: 68.4, peak: 72.6, ttft: 2420, agoMs: 23000, running: true, ctx: { tokens: 58000, capacity: 1048576, usedPct: 5.5, compacted: false } },
      ]
    }
  };

  var NONE = {
    parent: { sessionAvgTps: 64.0, lastTps: 60.5, lastTtftMs: 2100, peakTps: 94.0, sampleCount: 60, ownTokens: 9600000 },
    recent: [{"tps":70.2,"out":840,"ttftMs":2310,"agoMs":300000},{"tps":54.8,"out":360,"ttftMs":2480,"agoMs":280000},{"tps":55.6,"out":480,"ttftMs":2120,"agoMs":260000},{"tps":56.4,"out":520,"ttftMs":2340,"agoMs":240000},{"tps":59.2,"out":220,"ttftMs":1980,"agoMs":220000},{"tps":71.4,"out":780,"ttftMs":2620,"agoMs":200000},{"tps":63.8,"out":280,"ttftMs":2840,"agoMs":180000},{"tps":52.4,"out":640,"ttftMs":2920,"agoMs":165000},{"tps":57.1,"out":340,"ttftMs":1920,"agoMs":150000},{"tps":64.6,"out":210,"ttftMs":2040,"agoMs":135000},{"tps":55.8,"out":440,"ttftMs":2560,"agoMs":120000},{"tps":74.2,"out":260,"ttftMs":2210,"agoMs":110000},{"tps":58.9,"out":240,"ttftMs":2190,"agoMs":100000},{"tps":60.5,"out":820,"ttftMs":2100,"agoMs":90000}]
  };

  var IDSETS = {"a":["e4f19c2a","7b20de91","c03a8f54","9d71b2e6","5a8cc3f0","2e94ab17","f6c05d83"],"b":["b41c7e02","8d3f9a55","e90c42d8","17f6b3aa","c25de874","6a09f1c3","93be54d0","f8a2c761","0d47e9b8","52c8a1f4","7e30d96b","a164f08d","3fb7c259","d80a6e13"],"g":["00003039","9e37a9ea","3c6f239c","daa69d4d","78de16ff","171590b1","b54d0a62","53848414","f1bbfdc5","8ff37777","2e2af129","cc626ada","6a99e48c","08d15e3e","a708d7ef","454051a1"]};

  /* per-scene id list + titles */
  var scenes = {};
  Object.keys(RAW).forEach(function (key) {
    var sc = RAW[key];
    var ids = IDSETS[key === 'truncated' ? 'g' : key === 'active' ? 'b' : key];
    var titles = TITLES[key === 'truncated' ? 'g' : key === 'active' ? 'b' : key];
    scenes[key] = {
      parent: sc.parent, sub: sc.sub, types: sc.types, agents: sc.agents, ids: ids, titles: titles,
      active: key === 'active'
    };
  });

  function snapshot(key) {
    var sc = scenes[key];
    return {
      sessionId: '9f3ce21a',
      sessionAvgTps: sc.parent.sessionAvgTps,
      lastTps: sc.parent.lastTps,
      lastTtftMs: sc.parent.lastTtftMs,
      peakTps: sc.parent.peakTps,
      sampleCount: sc.parent.sampleCount,
      recent: sc.parent.recent.map(function (r) { return { tps: r.tps, out: r.out, ttftMs: r.ttftMs, ts: NOW - r.agoMs }; }),
      ownTokens: sc.parent.ownTokens,
      subagentTokens: sc.sub.tokens,
      subagentActive: sc.active,
      subagentCount: sc.sub.count,
      subagentAvgTps: sc.sub.avgTps,
      subagentsTruncated: sc.sub.truncated,
      subagentTypes: sc.types,
      subagents: sc.agents.map(function (a, i) {
        return {
          sessionId: sc.ids[i],
          title: sc.titles[i % sc.titles.length],
          agent: sc.types.length === 1 ? sc.types[0].agent : '',
          turns: a.turns, tokens: a.tokens, inputTokens: a.in, outputTokens: a.out,
          avgTps: a.avg, lastTps: a.last, peakTps: a.peak, lastTtftMs: a.ttft,
          lastAt: NOW - a.agoMs,
          running: a.running,
          ctx: a.ctx
        };
      }),
      subPeakTps: sc.sub.peakTps,
      subCtxMaxPct: sc.sub.ctxMaxPct
    };
  }

  var noneSnap = {
    sessionId: '9f3ce21a',
    sessionAvgTps: NONE.parent.sessionAvgTps,
    lastTps: NONE.parent.lastTps,
    lastTtftMs: NONE.parent.lastTtftMs,
    peakTps: NONE.parent.peakTps,
    sampleCount: NONE.parent.sampleCount,
    recent: NONE.recent.map(function (r) { return { tps: r.tps, out: r.out, ttftMs: r.ttftMs, ts: NOW - r.agoMs }; }),
    ownTokens: NONE.parent.ownTokens,
    subagentTokens: 0,
    subagentActive: false,
    subagentCount: 0,
    subagentAvgTps: null,
    subagentsTruncated: false,
    subagentTypes: [],
    subagents: [],
    subPeakTps: null,
    subCtxMaxPct: null,
    today: TODAY_NONE
  };

  window.ZP_SAMPLE = {
    note: '子代理遥测预览样例（纯合成数据，会话 id 与标题均为虚构）',
    capacity: CAPACITY,
    parent: {
      sessionId: '9f3ce21a',
      model: 'GLM-5.3-Flash',
      effort: '思考 · 最高',
      /* 弹卡左栏 / 上下文数字：原型固定场景（47/65/83/95% 档位），与样例无关 */
      ctx: { tokens: 426000, capacity: CAPACITY, input: 400000, output: 26000, cacheHit: 0.96 }
    },
    quotaPresets: {"loose":{"label":"宽松","fiveHour":{"used":0.24,"resetInMs":9660000,"forecast":{"status":"ok","willExhaust":false,"exhaustInMs":null,"projectedUsedPct":51.8,"leftMs":9660000}},"weekly":{"used":0,"resetInMs":439200000,"forecast":{"status":"idle","willExhaust":false,"exhaustInMs":null,"projectedUsedPct":0,"leftMs":439200000}},"mcp":{"used":0.64,"resetInMs":18000000,"forecast":{"status":"tight","willExhaust":false,"exhaustInMs":null,"projectedUsedPct":80.8,"leftMs":18000000}},"card5h":{"count":1,"expireInMs":4320000},"cardWeek":{"count":0,"expireInMs":0}},"hot":{"label":"高压","fiveHour":{"used":0.78,"resetInMs":7800000,"forecast":{"status":"exhaust","willExhaust":true,"exhaustInMs":2876923,"projectedUsedPct":137.6,"leftMs":7800000}},"weekly":{"used":0.6,"resetInMs":172800000,"forecast":{"status":"tight","willExhaust":false,"exhaustInMs":null,"projectedUsedPct":84,"leftMs":172800000}},"mcp":{"used":0.3,"resetInMs":40320000,"forecast":{"status":"ok","willExhaust":false,"exhaustInMs":null,"projectedUsedPct":56.3,"leftMs":40320000}},"card5h":{"count":2,"expireInMs":1080000},"cardWeek":{"count":1,"expireInMs":273600000}}},
    samples: {
      a: snapshot('a'),
      b: snapshot('b'),
      truncated: snapshot('truncated'),
      active: snapshot('active'),
      none: noneSnap
    }
  };
  window.ZP_SAMPLE.samples.a.today = TODAY_ALL;
  window.ZP_SAMPLE.samples.b.today = TODAY_ALL;
  window.ZP_SAMPLE.samples.truncated.today = TODAY_ALL;
  window.ZP_SAMPLE.samples.active.today = TODAY_ALL;
})();
