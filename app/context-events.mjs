// context-events.mjs — session-wide context lifecycle events & compaction
// summarized-message reconstruction (P3).
// Pure Node 24 standard library; zero npm dependencies.
// Sources (all read-only):
//   1. `db.sqlite` `part`, `message`, and `session.revert`:
//      - `synthetic: true` text injections (matched to rollout items by length + SHA-256)
//      - `compaction` boundary rows + active-branch summarized message list
//      - `timeline` (`model_change`) model switch events
//   2. Recent 3 days of `~/.zcode/cli/log/zcode-*.jsonl`:
//      - `mcp.tools.snapshot_applied` / `mcp.startup.completed` / `mcp.server.connected`
//      - `rewind.conversation.completed`
//      - `compact.completed` / `compact.auto.completed` (fallback if DB purged)
import { createHash } from 'node:crypto';
import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { classifySyntheticInjection, estimateTextTokens, rolloutDirPath, rolloutStamp } from './context-audit.mjs';
import { getContextItemDetail, getContextStepDetail, getContextSummary } from './context-ledger.mjs';

const SID_RE = /^sess_[A-Za-z0-9-]{6,80}$/;
const DEFAULT_LOG_DIR = join(homedir(), '.zcode', 'cli', 'log');
const MAX_LOG_FILES = 3;
const MAX_LOG_TAIL_BYTES = 8 * 1024 * 1024;
const MAX_CACHED_SESSIONS = 8;
const MAX_EVENTS = 80;
const MAX_SUMMARIZED_ITEMS = 60;
const FALLBACK_SNIPPET_MAX = 6000;

const _eventsCache = new Map(); // sid -> { key, value }

export function resetContextEventsCacheForTest() {
  _eventsCache.clear();
}

function logDirPath() {
  return process.env.ZPRISM_LOG_DIR || DEFAULT_LOG_DIR;
}

function sha256Hex(text) {
  return createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function shortSnippet(text, maxLen = 120) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '(空)';
  return s.length > maxLen ? `${s.slice(0, maxLen - 3)}...` : s;
}

function injectionTitle(catKey) {
  const map = {
    skills: 'Skill 清单注入',
    instructions: '项目指令注入 (AGENTS/CLAUDE)',
    deferred_tools: '延迟工具目录注入',
    subagents: '子代理目录注入',
    todowrite_nudge: 'TodoWrite 提醒注入',
    progress_nudge: '进度更新提醒注入',
    environment: '运行环境信息注入',
    git_status: 'Git 工作区状态注入',
    model_identity: '模型身份声明注入',
    date: '当前日期注入',
    other: '运行时隐式注入',
  };
  return map[catKey] || map.other;
}

/* ---- recent 3-day log scanner ------------------------------------------ */

function listRecentLogFiles(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const files = names
    .filter((n) => /^zcode-\d{4}-\d{2}-\d{2}\.jsonl$/.test(n))
    .sort()
    .slice(-MAX_LOG_FILES);
  const out = [];
  for (const name of files) {
    const p = join(dir, name);
    try {
      const st = statSync(p);
      if (st.isFile() && st.size > 0) out.push({ path: p, size: st.size, mtimeMs: st.mtimeMs });
    } catch {}
  }
  return out;
}

function readTailText(filePath, size) {
  const want = Math.min(size, MAX_LOG_TAIL_BYTES);
  const offset = Math.max(0, size - want);
  const buf = Buffer.allocUnsafe(want);
  const fd = openSync(filePath, 'r');
  let got = 0;
  try {
    while (got < want) {
      const n = readSync(fd, buf, got, want - got, offset + got);
      if (n <= 0) break;
      got += n;
    }
  } finally {
    closeSync(fd);
  }
  return { text: buf.subarray(0, got).toString('utf8'), partial: offset > 0 };
}

function parseTimestampMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw) {
    const t = Date.parse(raw);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

function readSessionLogs(sid, files) {
  const events = [];
  let latestMcpStartAt = 0;

  for (const f of files) {
    let chunk;
    try {
      chunk = readTailText(f.path, f.size);
    } catch {
      continue;
    }
    const lines = chunk.text.split('\n');
    const start = chunk.partial ? 1 : 0;
    for (let i = start; i < lines.length; i++) {
      const line = lines[i];
      if (!line || !line.includes(sid)) continue;
      let j;
      try {
        j = JSON.parse(line);
      } catch {
        continue;
      }
      if (!j || j.sessionId !== sid) continue;
      const evName = String(j.event || '');
      const ctx = (j.context && typeof j.context === 'object') ? j.context : {};
      const at = parseTimestampMs(j.timestamp);

      if (evName === 'mcp.tools.snapshot_applied') {
        const reg = Number(ctx.registeredToolCount) || 0;
        const srvCnt = Number(ctx.serverCount) || 0;
        if (at) latestMcpStartAt = at;
        events.push({
          kind: 'mcp',
          badge: 'MCP 注册',
          tone: 'brand',
          at,
          turnHint: Number.isFinite(Number(ctx.turnNumber)) ? Number(ctx.turnNumber) + 1 : null,
          title: `MCP 工具快照 · ${reg} 个工具${srvCnt ? ` (${srvCnt} 服务)` : ''}`,
          sub: `来源: 日志 ${evName}`,
        });
      } else if (evName === 'mcp.startup.completed') {
        const toolCnt = Number(ctx.toolCount) || 0;
        const srvCnt = Number(ctx.serverCount) || 0;
        if (at) latestMcpStartAt = at;
        events.push({
          kind: 'mcp',
          badge: 'MCP 启动',
          tone: 'brand',
          at,
          title: `MCP 初始化完成 · ${toolCnt} 工具 / ${srvCnt} 服务`,
          sub: j.durationMs ? `耗时 ${j.durationMs}ms · 来源: 日志` : '来源: 日志',
        });
      } else if (evName === 'mcp.server.connected' && (Number(ctx.toolCount) || 0) > 0) {
        if (at && Math.abs(at - latestMcpStartAt) <= 5000) continue;
        events.push({
          kind: 'mcp',
          badge: 'MCP 服务',
          tone: 'brand',
          at,
          title: `${ctx.mcpServerName || 'MCP 服务'} 已连接 (${ctx.toolCount} 工具)`,
          sub: j.durationMs ? `耗时 ${j.durationMs}ms` : '来源: 日志',
        });
      } else if (evName === 'rewind.conversation.completed') {
        const kept = Number(ctx.keptMessageCount);
        const gen = Number(ctx.branchGeneration);
        events.push({
          kind: 'rewind',
          badge: '会话回退',
          tone: 'warn',
          at,
          title: `对话回退${Number.isFinite(gen) ? ` (分支 #${gen})` : ''}`,
          sub: `${Number.isFinite(kept) ? `保留 ${kept} 条消息 · ` : ''}${ctx.targetMessageId || ''}`.trim(),
        });
      } else if (evName === 'compact.completed' || evName === 'compact.auto.completed') {
        events.push({
          kind: 'compact',
          badge: evName.includes('auto') ? '自动压缩' : '上下文压缩',
          tone: 'warn',
          at,
          fromLog: true,
          title: evName.includes('auto') ? '自动上下文压缩完成' : '手动上下文压缩完成',
          sub: j.durationMs ? `耗时 ${(Number(j.durationMs) / 1000).toFixed(1)}s · 来源: 日志` : '来源: 日志',
          summarizedItems: [],
        });
      }
    }
  }
  return events;
}

/* ---- SQLite session events & active-branch summarized messages --------- */

function loadActiveMessages(db, sid) {
  let rev = null;
  try {
    const sRow = db.prepare('SELECT revert FROM session WHERE id = ?').get(sid);
    if (sRow?.revert) rev = JSON.parse(sRow.revert);
  } catch {}

  let rows = [];
  try {
    rows = db.prepare(
      'SELECT id, sequence, time_created AS timeCreated, data FROM message WHERE session_id = ? ORDER BY sequence ASC, time_created ASC, rowid ASC',
    ).all(sid);
  } catch {
    return { msgs: [], hasRevert: Boolean(rev) };
  }

  let keptSet = null;
  let lastKeptSeq = -1;
  let lastKeptTime = -1;
  if (rev && Array.isArray(rev.keptMessageIDs) && rev.keptMessageIDs.length > 0) {
    keptSet = new Set(rev.keptMessageIDs);
    for (const r of rows) {
      if (keptSet.has(r.id)) {
        const seq = Number(r.sequence) || 0;
        const ts = Number(r.timeCreated) || 0;
        if (seq > lastKeptSeq) lastKeptSeq = seq;
        if (ts > lastKeptTime) lastKeptTime = ts;
      }
    }
  }
  const cutId = !keptSet ? (rev?.branchCutAfterMessageID || rev?.messageID || rev?.targetMessageID || null) : null;
  let cutPassed = false;

  const active = [];
  for (const r of rows) {
    if (keptSet) {
      if (!keptSet.has(r.id)) {
        const seq = Number(r.sequence) || 0;
        const ts = Number(r.timeCreated) || 0;
        // Pre-rewind orphaned branch messages fall within/before kept watermark
        if (ts <= lastKeptTime && (lastKeptSeq < 0 || seq <= lastKeptSeq)) continue;
      }
    } else if (cutId) {
      if (cutPassed) continue;
      if (r.id === cutId) cutPassed = true;
    }

    let j = {};
    try {
      j = r.data ? JSON.parse(r.data) : {};
    } catch {}
    active.push({
      id: r.id,
      sequence: Number(r.sequence) || 0,
      timeCreated: Number(r.timeCreated) || Number(j?.time?.created) || 0,
      role: String(j.role || 'user'),
      runtimeSource: j?.metadata?.runtimeMessage?.source || null,
    });
  }
  return { msgs: active, hasRevert: Boolean(rev && (rev.keptMessageIDs?.length || rev.messageID || rev.targetMessageID)) };
}

function extractDbEvents(db, sid) {
  if (!db) return { events: [], hasDb: false };
  const { msgs } = loadActiveMessages(db, sid);
  const activeMsgIds = new Set(msgs.map((m) => m.id));
  const msgSummaries = new Map(); // message_id -> { text, hasReasoning, tools }

  let partRows = [];
  try {
    partRows = db.prepare(
      'SELECT rowid, id, message_id AS msgId, time_created AS timeCreated, data FROM part WHERE session_id = ? ORDER BY rowid ASC',
    ).all(sid);
  } catch {
    return { events: [], hasDb: false };
  }

  const injections = [];
  const compactions = new Map(); // boundaryId -> merged slot
  const compactionOrder = [];
  const modelSwitches = [];

  for (const pr of partRows) {
    if (typeof pr.data !== 'string' || !pr.data) continue;
    let j;
    try {
      j = JSON.parse(pr.data);
    } catch {
      continue;
    }
    if (!j || typeof j !== 'object') continue;
    const type = j.type;
    const msgId = pr.msgId || null;

    if (type === 'text' && typeof j.text === 'string' && j.text.length > 0) {
      if (j.synthetic === true) {
        const cat = classifySyntheticInjection(j.text);
        const tok = estimateTextTokens(j.text);
        injections.push({
          kind: 'injection',
          badge: '隐式注入',
          tone: '',
          at: Number(j.time?.start) || Number(pr.timeCreated) || null,
          partId: pr.id,
          msgId,
          cat,
          textLen: j.text.length,
          shaHead: sha256Hex(j.text.slice(0, 4000)),
          shaFull: sha256Hex(j.text),
          estTokens: tok,
          title: `${injectionTitle(cat)} · ≈${tok} tok`,
          sub: shortSnippet(j.text, 96),
          fallbackText: j.text.slice(0, FALLBACK_SNIPPET_MAX),
        });
      } else if (msgId && activeMsgIds.has(msgId)) {
        let cur = msgSummaries.get(msgId);
        if (!cur) { cur = { text: '', hasReasoning: false, tools: new Map() }; msgSummaries.set(msgId, cur); }
        if (!cur.text) cur.text = shortSnippet(j.text, 100);
      }
      continue;
    }

    if (type === 'reasoning' && msgId && activeMsgIds.has(msgId)) {
      let cur = msgSummaries.get(msgId);
      if (!cur) { cur = { text: '', hasReasoning: false, tools: new Map() }; msgSummaries.set(msgId, cur); }
      cur.hasReasoning = true;
      continue;
    }

    if (type === 'tool' && msgId && activeMsgIds.has(msgId)) {
      let cur = msgSummaries.get(msgId);
      if (!cur) { cur = { text: '', hasReasoning: false, tools: new Map() }; msgSummaries.set(msgId, cur); }
      const tn = String(j.tool || j.name || 'tool');
      cur.tools.set(tn, (cur.tools.get(tn) || 0) + 1);
      continue;
    }

    if (type === 'compaction') {
      const b = (j.compactBoundary && typeof j.compactBoundary === 'object') ? j.compactBoundary : null;
      const bid = typeof j.boundaryId === 'string' ? j.boundaryId
        : (typeof b?.boundaryId === 'string' ? b.boundaryId : `cmp_row_${pr.rowid}`);
      let slot = compactions.get(bid);
      if (!slot) {
        slot = {
          boundaryId: bid,
          at: Number(j.time?.start) || Number(pr.timeCreated) || null,
          trigger: j.trigger || b?.trigger || null,
          tailStartId: j.tail_start_id || null,
          summaryMessageId: j.summaryMessageId || null,
          preTokens: null,
          postTokens: null,
          summarizedCount: null,
          summarySource: null,
        };
        compactions.set(bid, slot);
        compactionOrder.push(slot);
      }
      if (!slot.at && (j.time?.start || pr.timeCreated)) slot.at = Number(j.time?.start || pr.timeCreated);
      if (!slot.tailStartId && j.tail_start_id) slot.tailStartId = j.tail_start_id;
      if (!slot.summaryMessageId && j.summaryMessageId) slot.summaryMessageId = j.summaryMessageId;
      slot.preTokens = slot.preTokens ?? (Number.isFinite(Number(j.preCompactTokenCount)) ? Number(j.preCompactTokenCount) : null)
        ?? (Number.isFinite(Number(b?.preCompactTokenCount)) ? Number(b.preCompactTokenCount) : null);
      slot.postTokens = slot.postTokens
        ?? (Number.isFinite(Number(j.truePostCompactTokenCount)) ? Number(j.truePostCompactTokenCount) : null)
        ?? (Number.isFinite(Number(j.postCompactTokenCount)) ? Number(j.postCompactTokenCount) : null)
        ?? (Number.isFinite(Number(b?.truePostCompactTokenCount)) ? Number(b.truePostCompactTokenCount) : null)
        ?? (Number.isFinite(Number(b?.postCompactTokenCount)) ? Number(b.postCompactTokenCount) : null);
      slot.summarizedCount = slot.summarizedCount
        ?? (Number.isFinite(Number(b?.summarizedMessageCount)) ? Number(b.summarizedMessageCount) : null);
      if (!slot.summarySource && typeof b?.summarySource === 'string') slot.summarySource = b.summarySource;
      continue;
    }

    if (type === 'timeline' && j.timelineType === 'model_change') {
      const toM = String(j.toModel?.modelID || j.toModel?.label || '');
      const fromM = String(j.fromModel?.modelID || j.fromModel?.label || '');
      if (toM) {
        modelSwitches.push({
          kind: 'model',
          badge: '切换模型',
          tone: '',
          at: Number(j.time?.start) || Number(pr.timeCreated) || null,
          toModel: toM,
          fromModel: fromM,
          title: fromM ? `模型切换 · ${fromM} → ${toM}` : `切换模型 · ${toM}`,
          sub: j.toModel?.variant ? `推理档位: ${j.toModel.variant}` : '来自会话 timeline',
        });
      }
    }
  }

  // Reconstruct active-branch summarized messages per compaction boundary
  let prevBoundaryIdx = 0;
  const msgIdxById = new Map(msgs.map((m, i) => [m.id, i]));
  const cmpEvents = compactionOrder.map((c) => {
    let endIdx = msgs.length;
    if (c.tailStartId && msgIdxById.has(c.tailStartId)) {
      endIdx = msgIdxById.get(c.tailStartId);
    } else if (c.summaryMessageId && msgIdxById.has(c.summaryMessageId)) {
      endIdx = msgIdxById.get(c.summaryMessageId);
    } else if (c.at) {
      const found = msgs.findIndex((m, idx) => idx >= prevBoundaryIdx && m.timeCreated > c.at);
      if (found >= 0) endIdx = found;
    }
    const slice = msgs.slice(prevBoundaryIdx, Math.max(prevBoundaryIdx, endIdx));
    if (endIdx > prevBoundaryIdx) prevBoundaryIdx = endIdx;

    const nonSynth = slice.filter((m) => !m.runtimeSource);
    const items = nonSynth.slice(-MAX_SUMMARIZED_ITEMS).map((m) => {
      const info = msgSummaries.get(m.id);
      const roleLab = m.role === 'assistant' ? '助手' : (m.role === 'user' ? '用户' : m.role);
      const toolsStr = info && info.tools.size
        ? [...info.tools.entries()].map(([n, k]) => (k > 1 ? `${n}×${k}` : n)).join(', ')
        : '';
      const summary = info?.text
        || (toolsStr ? `工具调用: ${toolsStr}` : (info?.hasReasoning ? '(思考推理)' : '(无文本摘要)'));
      const metaParts = [];
      if (toolsStr && info?.text) metaParts.push(toolsStr);
      if (info?.hasReasoning && info?.text) metaParts.push('含思考');
      return { id: m.id, role: roleLab, summary, meta: metaParts.join(' · ') };
    });

    const trigLab = c.trigger === 'auto' ? '自动压缩' : (c.trigger === 'manual' ? '手动 /compact' : '上下文压缩');
    const preStr = c.preTokens != null ? `${Math.round(c.preTokens / 1000)}k` : '?';
    const postStr = c.postTokens != null ? `${Math.round(c.postTokens / 1000)}k` : '?';
    const sumN = c.summarizedCount ?? nonSynth.length;

    return {
      kind: 'compact',
      badge: trigLab,
      tone: 'warn',
      at: c.at,
      boundaryId: c.boundaryId,
      title: `${trigLab} · ${preStr} → ${postStr}`,
      sub: `${sumN} 条消息被摘要${c.summarySource ? ` · ${c.summarySource}` : ''}`,
      summarizedItems: items,
    };
  });

  return { events: [...injections, ...cmpEvents, ...modelSwitches], hasDb: true };
}

/* ---- step mapping onto rollout ledger ---------------------------------- */

function findStepByTimestamp(steps, at) {
  if (!steps.length) return null;
  if (!at) return steps[steps.length - 1];
  for (const s of steps) {
    if (s.at != null && s.at >= at - 2000) return s;
  }
  return steps[steps.length - 1];
}

function mapEventsToSteps(sid, rawEvents, db, opts) {
  const rolloutDir = opts.rolloutDir || rolloutDirPath();
  const sum = getContextSummary(sid, db, { rolloutDir, limit: 120 });
  const steps = sum?.available ? (sum.steps || []) : [];
  if (!steps.length) {
    return rawEvents.map((ev) => ({ ...ev, stepId: null, baselineId: null, itemId: null, stepHint: '已超出记录窗口' }));
  }

  // Lazy-load user/system item hashes for injection matching
  const stepItemsCache = new Map();
  const getStepInjectItems = (stepId) => {
    if (stepItemsCache.has(stepId)) return stepItemsCache.get(stepId);
    const det = getContextStepDetail(sid, db, { stepId, rolloutDir });
    const list = [];
    if (det?.available) {
      for (const c of det.categories || []) {
        if (c.id !== 'user' && c.id !== 'system') continue;
        for (const it of c.items || []) {
          if (!it.isInjection) continue;
          const idet = getContextItemDetail(sid, db, { stepId, itemId: it.id, rolloutDir });
          const body = idet?.item?.body || '';
          list.push({
            id: it.id,
            shaHead: sha256Hex(body.slice(0, 4000)),
            shaFull: sha256Hex(body),
            bodyHead: body.slice(0, 128),
          });
        }
      }
    }
    stepItemsCache.set(stepId, list);
    return list;
  };

  // Deduplicate/prefer DB compactions over log compactions within 30s
  const dbCmpTimes = rawEvents.filter((e) => e.kind === 'compact' && !e.fromLog && e.at).map((e) => e.at);
  const filtered = rawEvents.filter((e) => {
    if (e.kind === 'compact' && e.fromLog && e.at) {
      return !dbCmpTimes.some((t) => Math.abs(t - e.at) <= 30_000);
    }
    return true;
  });

  return filtered.map((ev) => {
    if (ev.kind === 'compact') {
      const cmpStep = steps.find((s) => s.compactedFrom && (!ev.at || !s.at || Math.abs(s.at - ev.at) <= 120_000))
        || findStepByTimestamp(steps, ev.at);
      return {
        ...ev,
        stepId: cmpStep?.id || null,
        baselineId: cmpStep?.compactedFrom || null,
        itemId: null,
        stepHint: cmpStep ? `${cmpStep.id} · T${cmpStep.turn}` : '压缩事件',
      };
    }

    if (ev.kind === 'model') {
      const mStep = steps.find((s) => s.model.includes(ev.toModel) && (!ev.at || !s.at || s.at >= ev.at - 5000))
        || findStepByTimestamp(steps, ev.at);
      return {
        ...ev,
        stepId: mStep?.id || null,
        baselineId: null,
        itemId: null,
        stepHint: mStep ? `${mStep.id} · T${mStep.turn}` : '模型切换',
      };
    }

    if (ev.kind === 'mcp') {
      const mStep = (ev.turnHint ? steps.find((s) => s.turn >= ev.turnHint) : null)
        || findStepByTimestamp(steps, ev.at);
      return {
        ...ev,
        stepId: mStep?.id || null,
        baselineId: null,
        itemId: null,
        stepHint: mStep ? `${mStep.id} · 仅看 MCP` : 'MCP 初始化',
      };
    }

    if (ev.kind === 'injection') {
      const targetStep = findStepByTimestamp(steps, ev.at);
      let matchedItem = null;
      if (targetStep) {
        const candidates = getStepInjectItems(targetStep.id);
        const evHead = (ev.fallbackText || '').slice(0, 64);
        matchedItem = candidates.find((it) =>
          it.shaHead === ev.shaHead ||
          it.shaFull === ev.shaFull ||
          (evHead && it.bodyHead && it.bodyHead.includes(evHead)),
        ) || null;
      }
      return {
        ...ev,
        stepId: matchedItem ? targetStep.id : null,
        baselineId: null,
        itemId: matchedItem ? matchedItem.id : null,
        stepHint: matchedItem ? `${targetStep.id} · T${targetStep.turn}` : '摘要预览 (已离开窗口)',
      };
    }

    const rStep = findStepByTimestamp(steps, ev.at);
    return {
      ...ev,
      stepId: rStep?.id || null,
      baselineId: null,
      itemId: null,
      stepHint: rStep ? `${rStep.id} · T${rStep.turn}` : '日志事件',
    };
  });
}

/* ---- public query entrypoint ------------------------------------------- */

export function getContextEvents(sid, db = null, opts = {}) {
  if (typeof sid !== 'string' || !SID_RE.test(sid)) {
    return { ok: true, sessionId: sid || '', available: false, reason: 'bad_sid', events: [] };
  }
  const logDir = opts.logDir || logDirPath();
  const rolloutDir = opts.rolloutDir || rolloutDirPath();
  const logFiles = listRecentLogFiles(logDir);

  let maxPartRowid = 0;
  let msgCount = 0;
  let revertFp = '';
  if (db) {
    try { maxPartRowid = Number(db.prepare('SELECT COALESCE(MAX(rowid), 0) AS m FROM part WHERE session_id = ?').get(sid)?.m || 0); } catch {}
    try { msgCount = Number(db.prepare('SELECT COUNT(*) AS c FROM message WHERE session_id = ?').get(sid)?.c || 0); } catch {}
    try { revertFp = String(db.prepare('SELECT COALESCE(revert, \'\') AS r FROM session WHERE id = ?').get(sid)?.r || '').slice(0, 120); } catch {}
  }

  const logFp = logFiles.map((f) => `${f.mtimeMs}:${f.size}`).join(',');
  const rStamp = rolloutStamp(sid, rolloutDir);
  const cacheKey = `${maxPartRowid}|${msgCount}|${revertFp}|${logFp}|${rStamp}`;
  const cached = _eventsCache.get(sid);
  if (cached && cached.key === cacheKey) {
    return cached.value;
  }

  const dbOut = extractDbEvents(db, sid);
  const logOut = readSessionLogs(sid, logFiles);
  const combined = [...dbOut.events, ...logOut];

  // Sort newest first; put entries without timestamp at end preserving discovery order
  combined.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  const bounded = combined.slice(0, MAX_EVENTS);
  const mapped = mapEventsToSteps(sid, bounded, db, { rolloutDir }).map((ev) => ({
    kind: ev.kind,
    badge: ev.badge,
    tone: ev.tone || '',
    at: ev.at || null,
    stepId: ev.stepId || null,
    baselineId: ev.baselineId || null,
    itemId: ev.itemId || null,
    stepHint: ev.stepHint || '',
    title: ev.title,
    sub: ev.sub || '',
    summarizedItems: ev.summarizedItems || null,
    fallbackText: ev.itemId ? null : (ev.fallbackText || null),
  }));

  const available = Boolean(dbOut.hasDb || logFiles.length > 0);
  const scopeParts = [];
  if (dbOut.hasDb) scopeParts.push('会话全量 (SQLite)');
  if (logFiles.length) scopeParts.push(`近 ${logFiles.length} 天日志`);

  const value = {
    ok: true,
    sessionId: sid,
    available,
    scopeLabel: scopeParts.join(' + ') || '整个会话',
    events: mapped,
  };

  if (_eventsCache.has(sid)) _eventsCache.delete(sid);
  if (_eventsCache.size >= MAX_CACHED_SESSIONS) {
    _eventsCache.delete(_eventsCache.keys().next().value);
  }
  _eventsCache.set(sid, { key: cacheKey, value });
  return value;
}
