// context-ledger.mjs — bounded read-only rollout trajectory ledger (P2).
// Pure Node 24 standard library; zero npm dependencies.
// Parses up to 24 MiB tail of `~/.zcode/cli/rollout/model-io-<sid>.jsonl`,
// separates main_turn steps from auxiliary calls (session_title, compact),
// tracks continuous segments + tail continuation + entry stamps, computes
// incremental measured token accounting, and generates bounded replacement-
// block diffs + schema parameter / tool call audits.
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  classifySyntheticInjection,
  estimateTextTokens,
  rolloutDirPath,
} from './context-audit.mjs';

const SID_RE = /^sess_[A-Za-z0-9-]{6,80}$/;
const MAX_READ_BYTES = 24 * 1024 * 1024;
const MAX_LINE_BYTES = 8 * 1024 * 1024;
const MAX_CACHED_RECORDS = 120;
const MAX_CACHED_SESSIONS = 8;
const SUMMARY_STEPS_LIMIT = 60;
const BODY_CHUNK_MAX = 12_000;
const DIFF_LINES_CAP = 320;
const RESIDUAL_TOLERANCE_MIN = 16;
const RESIDUAL_TOLERANCE_RATIO = 0.002;

const _ledgerCache = new Map(); // sid -> { path, mtimeMs, size, parsed }

export function resetContextLedgerCacheForTest() {
  _ledgerCache.clear();
}

function safeRolloutPath(sid, baseDir = rolloutDirPath()) {
  if (typeof sid !== 'string' || !SID_RE.test(sid)) return null;
  return join(baseDir, `model-io-${sid}.jsonl`);
}

function readTailWindow(filePath, size) {
  const want = Math.min(size, MAX_READ_BYTES);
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
  return { text: buf.subarray(0, got).toString('utf8'), partialStart: offset > 0 };
}

/* ---- content normalization & item extraction --------------------------- */

function extractKeyArg(toolName, inputObj) {
  if (!inputObj || typeof inputObj !== 'object') return '';
  const keys = ['file_path', 'path', 'command', 'pattern', 'query', 'url', 'prompt', 'description'];
  for (const k of keys) {
    const v = inputObj[k];
    if (typeof v === 'string' && v.trim()) {
      const s = v.trim().replace(/\s+/g, ' ');
      return s.length > 52 ? `${s.slice(0, 49)}...` : s;
    }
  }
  return '';
}

function normalizeMessageText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content ? JSON.stringify(content) : '';
  const out = [];
  for (const b of content) {
    if (typeof b === 'string') { out.push(b); continue; }
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' && typeof b.text === 'string') out.push(b.text);
    else if (b.type === 'reasoning' && typeof b.text === 'string') out.push(`[thinking]\n${b.text}`);
    else if (b.type === 'thinking' && typeof b.thinking === 'string') out.push(`[thinking]\n${b.thinking}`);
    else if (b.type === 'image') out.push('[image]');
    else if (b.type === 'tool_use') out.push(`[tool_use ${b.name || ''}] ${JSON.stringify(b.input || {})}`);
    else if (b.type === 'tool_result') {
      const c = typeof b.content === 'string' ? b.content : JSON.stringify(b.content || '');
      out.push(c);
    } else {
      out.push(JSON.stringify(b));
    }
  }
  return out.join('\n');
}

function fnv1a(str) {
  let h = 2166136261;
  const n = Math.min(str.length, 4096);
  for (let i = 0; i < n; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36) + ':' + str.length;
}

function stableSystemSignature(blk) {
  if (typeof blk === 'string') return blk;
  if (!blk || typeof blk !== 'object') return String(blk || '');
  // Ignore moving prompt-cache breakpoint fields (cacheControl / cache_control)
  const copy = {};
  for (const k of Object.keys(blk)) {
    if (k === 'cacheControl' || k === 'cache_control') continue;
    copy[k] = blk[k];
  }
  return JSON.stringify(copy);
}

function stableMessageSignature(m) {
  if (!m || typeof m !== 'object') return '';
  return `${m.role || ''}|${m.toolCallId || m.tool_call_id || ''}|${normalizeMessageText(m.content)}`;
}

function firstLineSnippet(s, maxLen = 64) {
  const clean = String(s || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '(empty)';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 3)}...` : clean;
}

function extractSchemaParams(tool) {
  const schema = tool?.input_schema || tool?.function?.parameters || tool?.parameters || {};
  const props = schema && typeof schema.properties === 'object' ? schema.properties : {};
  const reqSet = new Set(Array.isArray(schema?.required) ? schema.required : []);
  return Object.keys(props).slice(0, 32).map((k) => ({
    name: k,
    type: String(props[k]?.type || 'any'),
    required: reqSet.has(k),
    desc: typeof props[k]?.description === 'string' ? props[k].description.slice(0, 120) : '',
  }));
}

function parseRecordItems(rec) {
  const req = rec?.request || {};
  const body = req.body || {};
  const items = [];
  const callIndex = new Map(); // callId -> { toolName, args }

  // 1. System prompt blocks (body.system)
  const sysBlocks = Array.isArray(body.system)
    ? body.system
    : (typeof body.system === 'string' && body.system ? [body.system] : []);
  sysBlocks.forEach((blk, idx) => {
    const bodyText = typeof blk === 'string' ? blk : (typeof blk?.text === 'string' ? blk.text : JSON.stringify(blk, null, 2));
    const sig = stableSystemSignature(blk);
    const est = estimateTextTokens(bodyText);
    items.push({
      id: `sys:${idx}:${fnv1a(sig)}`,
      identity: `sys:${fnv1a(sig)}`,
      cat: 'system',
      title: `System Block #${idx + 1} · ${firstLineSnippet(bodyText, 44)}`,
      estTokens: est,
      body: bodyText,
      raw: blk,
      absMsgIdx: null,
    });
  });

  // 2. Tool schemas (body.tools)
  const rawTools = Array.isArray(body.tools) ? body.tools : [];
  for (const t of rawTools) {
    if (!t || typeof t !== 'object') continue;
    const name = String(t.name || t.function?.name || '').trim();
    if (!name) continue;
    const desc = String(t.description || t.function?.description || '');
    const rawStr = JSON.stringify(t, null, 2);
    const est = estimateTextTokens(JSON.stringify(t));
    items.push({
      id: `sch:${name}`,
      identity: `sch:${name}:${fnv1a(rawStr)}`,
      cat: 'schemas',
      title: name,
      toolName: name,
      mcp: name.startsWith('mcp__'),
      estTokens: est,
      params: extractSchemaParams(t),
      body: desc || '(no description)',
      raw: t,
      absMsgIdx: null,
    });
  }

  // 3. Messages (normalized across Anthropic/OpenAI/ZCode rollout formats)
  const msgs = Array.isArray(req.messages) ? req.messages : [];
  const baseOffset = Number.isFinite(Number(req.messageOffset)) ? Number(req.messageOffset) : 0;

  // Pre-collect tool call metadata from assistant messages
  for (const m of msgs) {
    if (!m || m.role !== 'assistant') continue;
    const tcs = Array.isArray(m.toolCalls) ? m.toolCalls
      : (Array.isArray(m.tool_calls) ? m.tool_calls : []);
    for (const tc of tcs) {
      const cid = tc?.callId || tc?.id || tc?.toolCallId;
      const tname = tc?.toolName || tc?.name || tc?.function?.name;
      const args = tc?.input || tc?.arguments || tc?.function?.arguments || null;
      if (cid && !callIndex.has(cid)) {
        let parsedArgs = args;
        if (typeof args === 'string') {
          try { parsedArgs = JSON.parse(args); } catch { parsedArgs = { raw: args }; }
        }
        callIndex.set(cid, { toolName: String(tname || ''), args: parsedArgs });
      }
    }
    if (Array.isArray(m.content)) {
      for (const b of m.content) {
        if (b?.type === 'tool_use' && b.id && !callIndex.has(b.id)) {
          callIndex.set(b.id, { toolName: String(b.name || ''), args: b.input || null });
        }
      }
    }
  }

  msgs.forEach((m, i) => {
    if (!m || typeof m !== 'object') return;
    const absIdx = baseOffset + i;
    const role = String(m.role || 'user');
    const text = normalizeMessageText(m.content);
    const sig = stableMessageSignature(m);

    if (role === 'system') {
      items.push({
        id: `sysm:${absIdx}:${fnv1a(sig)}`,
        identity: `sysm:${absIdx}:${fnv1a(sig)}`,
        cat: 'system',
        title: `System Message · ${firstLineSnippet(text, 48)}`,
        estTokens: estimateTextTokens(text),
        body: text,
        raw: m,
        absMsgIdx: absIdx,
        msgSig: sig,
      });
      return;
    }

    if (role === 'tool') {
      const cid = m.toolCallId || m.tool_call_id || '';
      const paired = cid ? callIndex.get(cid) : null;
      const tname = String(m.toolName || paired?.toolName || 'Tool');
      const keyArg = extractKeyArg(tname, paired?.args);
      const title = keyArg ? `${tname} · ${keyArg}` : `${tname} result`;
      items.push({
        id: cid ? `tool:${cid}` : `tool:${absIdx}:${fnv1a(sig)}`,
        identity: cid ? `tool:${cid}:${fnv1a(text)}` : `tool:${absIdx}:${fnv1a(sig)}`,
        callId: cid || null,
        cat: 'tool',
        title,
        toolName: tname,
        mcp: tname.startsWith('mcp__'),
        isError: Boolean(m.isError),
        args: paired?.args || null,
        estTokens: estimateTextTokens(text),
        body: text,
        raw: m,
        absMsgIdx: absIdx,
        msgSig: sig,
      });
      return;
    }

    if (role === 'assistant') {
      const tcs = Array.isArray(m.toolCalls) ? m.toolCalls
        : (Array.isArray(m.tool_calls) ? m.tool_calls : []);
      const tcIds = [];
      for (const tc of tcs) {
        const cid = tc?.callId || tc?.id || tc?.toolCallId;
        if (cid) tcIds.push(cid);
      }
      const tcLabel = tcs.length
        ? ` · 调用 ${tcs.map((x) => x.toolName || x.name || x.function?.name || 'tool').slice(0, 2).join(', ')}${tcs.length > 2 ? ` +${tcs.length - 2}` : ''}`
        : '';
      const snippet = firstLineSnippet(text.replace(/^\[thinking\]\s*/i, ''), 48);
      const bodyStr = text + (tcs.length ? `\n\n[toolCalls]\n${JSON.stringify(tcs, null, 2)}` : '');
      items.push({
        id: `ast:${absIdx}:${fnv1a(sig)}`,
        identity: `ast:${absIdx}:${fnv1a(sig)}`,
        cat: 'assistant',
        title: `助手回复${tcLabel}${snippet && snippet !== '(empty)' ? ` · ${snippet}` : ''}`,
        estTokens: estimateTextTokens(bodyStr),
        body: bodyStr,
        raw: m,
        toolCallIds: tcIds,
        plainText: text,
        absMsgIdx: absIdx,
        msgSig: sig,
      });
      return;
    }

    // User message (may contain Anthropic tool_result blocks or system-reminder injections)
    if (Array.isArray(m.content) && m.content.some((b) => b?.type === 'tool_result')) {
      for (let bi = 0; bi < m.content.length; bi++) {
        const b = m.content[bi];
        if (!b) continue;
        if (b.type === 'tool_result') {
          const cid = b.tool_use_id || '';
          const paired = cid ? callIndex.get(cid) : null;
          const tname = String(paired?.toolName || 'Tool');
          const keyArg = extractKeyArg(tname, paired?.args);
          const bodyStr = typeof b.content === 'string' ? b.content : JSON.stringify(b.content || '');
          items.push({
            id: cid ? `tool:${cid}` : `tool:${absIdx}:${bi}:${fnv1a(bodyStr)}`,
            identity: cid ? `tool:${cid}:${fnv1a(bodyStr)}` : `tool:${absIdx}:${bi}:${fnv1a(bodyStr)}`,
            callId: cid || null,
            cat: 'tool',
            title: keyArg ? `${tname} · ${keyArg}` : `${tname} result`,
            toolName: tname,
            mcp: tname.startsWith('mcp__'),
            isError: Boolean(b.is_error),
            args: paired?.args || null,
            estTokens: estimateTextTokens(bodyStr),
            body: bodyStr,
            raw: b,
            absMsgIdx: absIdx,
            msgSig: sig,
          });
        } else if (b.type === 'text' && b.text) {
          const injKey = classifySyntheticInjection(b.text);
          const isInj = injKey !== 'other' || /^<system-reminder>/i.test(b.text.trimStart());
          items.push({
            id: `usr:${absIdx}:${bi}:${fnv1a(b.text)}`,
            identity: `usr:${absIdx}:${bi}:${fnv1a(b.text)}`,
            cat: 'user',
            isInjection: isInj,
            title: (isInj ? '↳ 注入 · ' : '用户提问 · ') + firstLineSnippet(b.text, 52),
            estTokens: estimateTextTokens(b.text),
            body: b.text,
            raw: b,
            absMsgIdx: absIdx,
            msgSig: sig,
          });
        }
      }
      return;
    }

    const cleanUserText = text.replace(/^<system-reminder>[\s\S]*?<\/system-reminder>\s*/i, '');
    const injKey = classifySyntheticInjection(text);
    const isInj = injKey !== 'other' || /^<system-reminder>/i.test(text.trimStart());
    items.push({
      id: `usr:${absIdx}:${fnv1a(sig)}`,
      identity: `usr:${absIdx}:${fnv1a(sig)}`,
      cat: 'user',
      isInjection: isInj,
      title: (isInj ? '↳ 注入 · ' : '用户提问 · ') + firstLineSnippet(cleanUserText || text, 54),
      estTokens: estimateTextTokens(text),
      body: text,
      raw: m,
      absMsgIdx: absIdx,
      msgSig: sig,
    });
  });

  return {
    items,
    msgs,
    baseOffset,
    messagesKind: String(req.messagesKind || 'unknown'),
    messageCount: Number.isFinite(Number(req.messageCount)) ? Number(req.messageCount) : msgs.length,
  };
}

/* ---- ledger construction & incremental measured accounting ------------- */

function canContinueTail(prevStep, curRawMsgs, curBaseOffset) {
  if (!prevStep || !Array.isArray(prevStep._msgSigs)) return false;
  const prevOffset = prevStep._baseOffset;
  const prevSigs = prevStep._msgSigs;
  const overlapStart = Math.max(prevOffset, curBaseOffset);
  const overlapEnd = Math.min(prevOffset + prevSigs.length, curBaseOffset + curRawMsgs.length);
  if (overlapEnd <= overlapStart) return false;
  for (let idx = overlapStart; idx < overlapEnd; idx++) {
    const pSig = prevSigs[idx - prevOffset];
    const cSig = stableMessageSignature(curRawMsgs[idx - curBaseOffset]);
    if (pSig !== cSig) return false;
  }
  return true;
}

function buildStepsLedger(rawRecords) {
  const mainSteps = [];
  const auxSteps = [];
  let prevMain = null;
  let turnNum = 0;
  let lastUserCount = 0;
  let pendingCompaction = false;
  let segmentId = 0;
  const entryMap = new Map(); // `${segmentId}|${identity}` -> { step, turn }

  for (const rec of rawRecords) {
    const src = String(rec?.querySource || rec?.request?.headers?.['x-zcode-query-source'] || 'main_turn');
    const modelId = String(typeof rec?.model === 'string' ? rec.model : (rec?.model?.modelId || rec?.model?.id || rec?.request?.body?.model || 'unknown'));
    const usage = rec?.response?.usage || rec?.usage || {};
    const rawIn = usage.inputTokens ?? usage.input_tokens;
    const actualInput = Number(rawIn);
    const hasActual = rawIn != null && Number.isFinite(actualInput) && actualInput > 0;
    const outputTokens = Number(usage.outputTokens ?? usage.output_tokens) || 0;
    const cacheReadTokens = Number(usage.cacheReadTokens ?? usage.cache_read_input_tokens) || 0;
    let parsed = parseRecordItems(rec);

    if (src !== 'main_turn') {
      if (src === 'compact') pendingCompaction = true;
      auxSteps.push({
        id: `AUX${auxSteps.length + 1}`,
        isAux: true,
        querySource: src,
        model: modelId,
        at: rec.completedAt || rec.startedAt || null,
        actualInput: hasActual ? actualInput : null,
        outputTokens,
        cacheReadTokens,
        items: parsed.items.map((it) => ({
          ...it,
          tokens: it.estTokens,
          sizeKind: 'estimate',
          sizeShare: null,
          entered: null,
          enteredBefore: true,
        })),
        partial: parsed.messagesKind === 'tail',
        recordedMessages: parsed.msgs.length,
        messageCount: parsed.messageCount,
      });
      continue;
    }

    const stepNum = mainSteps.length + 1;
    const stepId = `S${stepNum}`;
    const userPromptCount = parsed.items.filter((it) => it.cat === 'user' && !it.isInjection).length;
    if (stepNum === 1 || userPromptCount > lastUserCount || pendingCompaction) turnNum++;
    lastUserCount = userPromptCount;

    // Determine segment continuity & reconstruct delta rollouts
    let isTail = parsed.messagesKind === 'tail' && parsed.msgs.length < parsed.messageCount;
    let sameSegment = !pendingCompaction && prevMain && (
      (!isTail && !prevMain.partial) ||
      canContinueTail(prevMain, parsed.msgs, parsed.baseOffset)
    );
    if (
      parsed.messagesKind === 'delta' &&
      !pendingCompaction &&
      prevMain &&
      parsed.baseOffset > prevMain._baseOffset &&
      canContinueTail(prevMain, parsed.msgs, parsed.baseOffset)
    ) {
      const prefixCount = parsed.baseOffset - prevMain._baseOffset;
      if (Array.isArray(prevMain._rawMsgs) && prefixCount <= prevMain._rawMsgs.length) {
        const mergedMsgs = prevMain._rawMsgs.slice(0, prefixCount).concat(parsed.msgs);
        parsed = parseRecordItems({
          ...rec,
          request: {
            ...(rec.request || {}),
            messagesKind: prevMain.partial ? 'tail' : 'full',
            messageOffset: prevMain._baseOffset,
            messages: mergedMsgs,
          },
        });
        isTail = Boolean(prevMain.partial);
        sameSegment = true;
      }
    }
    if (!sameSegment) segmentId++;

    const compactedFrom = pendingCompaction && prevMain ? prevMain.id : null;
    pendingCompaction = false;

    // Assign entry stamps
    const items = parsed.items.map((it) => {
      const eKey = `${segmentId}|${it.identity}`;
      let ent = entryMap.get(eKey);
      if (!ent) {
        if (!sameSegment && prevMain) {
          ent = { earlier: true };
        } else if (stepNum === 1 || (!sameSegment && !prevMain)) {
          ent = { step: stepId, turn: turnNum };
        } else {
          ent = { step: stepId, turn: turnNum };
        }
        entryMap.set(eKey, ent);
      }
      return {
        ...it,
        tokens: it.estTokens,
        sizeKind: 'estimate',
        sizeShare: null,
        entered: ent.earlier ? null : ent,
        enteredBefore: Boolean(ent.earlier),
      };
    });

    // Incremental measured token accounting against prevMain when continuous & same model
    let residual = 0;
    const canMeasure = Boolean(
      sameSegment &&
      prevMain &&
      prevMain.hasActual &&
      hasActual &&
      prevMain.model === modelId &&
      !isTail &&
      !prevMain.partial,
    );

    if (canMeasure) {
      const prevMap = new Map(prevMain.items.map((x) => [x.identity, x]));
      const curSet = new Set(items.map((x) => x.identity));

      let leftTokens = 0;
      let allLeftMeasured = true;
      for (const px of prevMain.items) {
        if (!curSet.has(px.identity)) {
          leftTokens += px.tokens;
          if (px.sizeKind !== 'measured') allLeftMeasured = false;
        }
      }

      const addedItems = [];
      for (const cx of items) {
        const prevMatch = prevMap.get(cx.identity);
        if (prevMatch) {
          cx.tokens = prevMatch.tokens;
          cx.sizeKind = prevMatch.sizeKind;
          cx.sizeShare = prevMatch.sizeShare;
        } else {
          addedItems.push(cx);
        }
      }

      const delta = actualInput - prevMain.actualInput + leftTokens;
      if (delta > 0 && addedItems.length > 0) {
        let remaining = delta;
        const restAdded = [];

        // Book new assistant reply at previous step's outputTokens if valid
        if (prevMain.outputTokens > 0 && prevMain.outputTokens <= remaining) {
          const replyIdx = addedItems.findIndex((x) => x.cat === 'assistant');
          if (replyIdx >= 0) {
            const rep = addedItems[replyIdx];
            rep.tokens = prevMain.outputTokens;
            rep.sizeKind = 'measured';
            rep.sizeShare = null;
            remaining -= prevMain.outputTokens;
          }
        }
        for (const x of addedItems) {
          if (x.sizeKind !== 'measured') restAdded.push(x);
        }

        if (restAdded.length === 1 && allLeftMeasured && remaining > 0) {
          restAdded[0].tokens = remaining;
          restAdded[0].sizeKind = 'measured';
          restAdded[0].sizeShare = null;
          remaining = 0;
        } else if (restAdded.length > 0 && remaining > 0) {
          const estSum = Math.max(1, restAdded.reduce((a, b) => a + b.estTokens, 0));
          for (const x of restAdded) {
            x.tokens = Math.max(1, Math.round(remaining * (x.estTokens / estSum)));
            x.sizeKind = 'split';
            x.sizeShare = `${stepId} 新增增量 (${remaining} tok)`;
          }
          remaining = 0;
        }
        residual = Math.max(0, remaining);
      } else if (delta > 0 && addedItems.length === 0) {
        residual = delta;
      }

      // Sanity check against residual tolerance
      const tol = Math.max(RESIDUAL_TOLERANCE_MIN, Math.round(actualInput * RESIDUAL_TOLERANCE_RATIO));
      if (residual > tol) {
        const estTot = Math.max(1, items.reduce((a, b) => a + b.estTokens, 0));
        for (const x of items) {
          x.tokens = Math.max(1, Math.round(actualInput * (x.estTokens / estTot)));
          x.sizeKind = 'split';
          x.sizeShare = `${stepId} 实际输入 (${actualInput} tok)`;
        }
      }
    } else if (hasActual && !isTail) {
      // Complete step without continuous prior step: split reported actualInput by estimate
      const estTot = Math.max(1, items.reduce((a, b) => a + b.estTokens, 0));
      for (const x of items) {
        x.tokens = Math.max(1, Math.round(actualInput * (x.estTokens / estTot)));
        x.sizeKind = 'split';
        x.sizeShare = `${stepId} 实际输入 (${actualInput} tok)`;
      }
    }

    // Compute per-bucket totals and measured percentage
    const buckets = { system: 0, schemas: 0, user: 0, assistant: 0, tool: 0, unrecorded: 0 };
    let measuredTok = 0;
    let recordedTok = 0;
    for (const x of items) {
      buckets[x.cat] += x.tokens;
      recordedTok += x.tokens;
      if (x.sizeKind === 'measured') measuredTok += x.tokens;
    }
    if (isTail && hasActual && actualInput > recordedTok) {
      buckets.unrecorded = actualInput - recordedTok;
    }
    const measuredPct = recordedTok > 0 ? Math.floor((measuredTok / recordedTok) * 100) : 0;

    const stepObj = {
      id: stepId,
      step: stepNum,
      turn: turnNum,
      isAux: false,
      querySource: src,
      model: modelId,
      at: rec.completedAt || rec.startedAt || null,
      hasActual,
      actualInput: hasActual ? actualInput : recordedTok,
      outputTokens,
      cacheReadTokens,
      measuredPct,
      partial: isTail,
      recordedMessages: parsed.msgs.length,
      messageCount: parsed.messageCount,
      compactedFrom,
      segmentId,
      buckets,
      items,
      _baseOffset: parsed.baseOffset,
      _msgSigs: parsed.msgs.map(stableMessageSignature),
      _rawMsgs: parsed.msgs,
    };
    mainSteps.push(stepObj);
    prevMain = stepObj;
  }

  return { mainSteps, auxSteps };
}

function loadSessionLedger(sid, rolloutDir = rolloutDirPath()) {
  const filePath = safeRolloutPath(sid, rolloutDir);
  if (!filePath) return { available: false, reason: 'bad_sid', mainSteps: [], auxSteps: [] };
  let st;
  try {
    st = statSync(filePath);
  } catch {
    return { available: false, reason: 'missing', mainSteps: [], auxSteps: [] };
  }
  if (!st.isFile() || st.size <= 0) return { available: false, reason: 'empty', mainSteps: [], auxSteps: [] };

  const cached = _ledgerCache.get(sid);
  if (cached && cached.path === filePath && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    return cached.parsed;
  }

  const { text, partialStart } = readTailWindow(filePath, st.size);
  const rawLines = text.split('\n');
  const start = partialStart ? 1 : 0;
  const records = [];
  for (let i = start; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!line || line.length > MAX_LINE_BYTES) continue;
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object' && obj.request) records.push(obj);
    } catch { /* skip malformed JSONL line */ }
  }
  const bounded = records.length > MAX_CACHED_RECORDS
    ? records.slice(records.length - MAX_CACHED_RECORDS)
    : records;
  const { mainSteps, auxSteps } = buildStepsLedger(bounded);
  const parsed = {
    available: true,
    reason: 'ok',
    truncatedWindow: partialStart || records.length > MAX_CACHED_RECORDS,
    mainSteps,
    auxSteps,
  };

  if (_ledgerCache.has(sid)) _ledgerCache.delete(sid);
  if (_ledgerCache.size >= MAX_CACHED_SESSIONS) {
    _ledgerCache.delete(_ledgerCache.keys().next().value);
  }
  _ledgerCache.set(sid, { path: filePath, mtimeMs: st.mtimeMs, size: st.size, parsed });
  return parsed;
}

function readToolCallsMap(db, sid) {
  const map = {};
  if (!db) return map;
  try {
    const rows = db.prepare(
      'SELECT tool_name AS name, COUNT(*) AS calls FROM tool_usage WHERE session_id = ? GROUP BY tool_name',
    ).all(sid);
    for (const r of rows) {
      if (r?.name) map[String(r.name)] = Number(r.calls) || 0;
    }
  } catch { /* optional table in test fixtures */ }
  return map;
}

function readRevertDigest(db, sid) {
  if (!db) return null;
  try {
    const row = db.prepare('SELECT revert FROM session WHERE id = ?').get(sid);
    if (!row?.revert) return null;
    const rev = typeof row.revert === 'string' ? JSON.parse(row.revert) : row.revert;
    if (rev && typeof rev === 'object' && (rev.messageID || rev.messageId || rev.at)) {
      return { active: true, messageId: rev.messageID || rev.messageId || null };
    }
  } catch { /* optional column/shape */ }
  return null;
}

/* ---- public HTTP query endpoints --------------------------------------- */

export function getContextSummary(sid, db = null, opts = {}) {
  const ledger = loadSessionLedger(sid, opts.rolloutDir);
  if (!ledger.available) {
    return {
      ok: true,
      sessionId: sid,
      available: false,
      reason: ledger.reason,
      steps: [],
      auxSteps: [],
      toolCallCounts: readToolCallsMap(db, sid),
      revert: readRevertDigest(db, sid),
    };
  }
  const limit = Math.max(1, Math.min(120, Number(opts.limit) || SUMMARY_STEPS_LIMIT));
  const tailSteps = ledger.mainSteps.slice(-limit);
  const steps = tailSteps.map((s, idx) => {
    const prev = idx > 0 ? tailSteps[idx - 1] : null;
    const crossModel = Boolean(prev && prev.model !== s.model);
    const delta = prev && !crossModel ? (s.actualInput - prev.actualInput) : null;
    return {
      id: s.id,
      step: s.step,
      turn: s.turn,
      model: s.model,
      at: s.at,
      actual: s.actualInput,
      hasActual: s.hasActual,
      delta,
      crossModel,
      output: s.outputTokens,
      cacheRead: s.cacheReadTokens,
      cachePct: s.actualInput > 0 ? Math.round((s.cacheReadTokens / s.actualInput) * 1000) / 10 : 0,
      measuredPct: s.measuredPct,
      partial: s.partial,
      recordedMessages: s.recordedMessages,
      messageCount: s.messageCount,
      compactedFrom: s.compactedFrom,
      buckets: s.buckets,
    };
  });
  const auxSteps = ledger.auxSteps.slice(-24).map((a) => ({
    id: a.id,
    querySource: a.querySource,
    model: a.model,
    at: a.at,
    actual: a.actualInput,
    output: a.outputTokens,
  }));
  const latest = steps.length ? steps[steps.length - 1] : null;
  return {
    ok: true,
    sessionId: sid,
    available: true,
    truncatedWindow: ledger.truncatedWindow,
    partial: Boolean(latest?.partial),
    latestStepId: latest?.id || null,
    steps,
    auxSteps,
    toolCallCounts: readToolCallsMap(db, sid),
    revert: readRevertDigest(db, sid),
  };
}

function findStepById(ledger, stepId) {
  if (!stepId) return ledger.mainSteps[ledger.mainSteps.length - 1] || null;
  return ledger.mainSteps.find((s) => s.id === stepId) ||
    ledger.auxSteps.find((s) => s.id === stepId) ||
    ledger.mainSteps[ledger.mainSteps.length - 1] || null;
}

function resolveBaselineStep(ledger, step, baselineId) {
  if (!step || step.isAux) return null;
  const idx = ledger.mainSteps.indexOf(step);
  if (idx <= 0) return null;
  if (!baselineId || baselineId === 'prevStep') return ledger.mainSteps[idx - 1];
  if (baselineId === 'prevTurn') {
    for (let i = idx - 1; i >= 0; i--) {
      if (ledger.mainSteps[i].turn < step.turn) return ledger.mainSteps[i];
    }
    return ledger.mainSteps[0];
  }
  const exact = ledger.mainSteps.find((s) => s.id === baselineId);
  return exact && exact !== step ? exact : ledger.mainSteps[idx - 1];
}

function summarizeItem(it, diffStatus, callCounts) {
  const calls = it.cat === 'schemas' ? (callCounts[it.toolName] ?? 0) : null;
  return {
    id: it.id,
    cat: it.cat,
    title: it.title,
    tokens: it.tokens,
    sizeKind: it.sizeKind,
    sizeShare: it.sizeShare,
    entered: it.entered,
    enteredBefore: it.enteredBefore,
    diff: diffStatus,
    calls,
    mcp: Boolean(it.mcp),
    isInjection: Boolean(it.isInjection),
    isError: Boolean(it.isError),
    toolName: it.toolName || null,
  };
}

export function getContextStepDetail(sid, db = null, opts = {}) {
  const ledger = loadSessionLedger(sid, opts.rolloutDir);
  if (!ledger.available) {
    return { ok: true, sessionId: sid, available: false, reason: ledger.reason };
  }
  const step = findStepById(ledger, opts.stepId);
  if (!step) return { ok: true, sessionId: sid, available: false, reason: 'no_steps' };

  const callCounts = readToolCallsMap(db, sid);
  const baseline = resolveBaselineStep(ledger, step, opts.baselineId);
  const prevStep = !step.isAux && ledger.mainSteps.indexOf(step) > 0
    ? ledger.mainSteps[ledger.mainSteps.indexOf(step) - 1]
    : null;

  const canDiff = Boolean(
    baseline &&
    !step.isAux &&
    !step.partial &&
    !baseline.partial &&
    step.segmentId === baseline.segmentId,
  );
  const onlyChanges = opts.mode === 'changes';
  const query = String(opts.filter || '').trim().toLowerCase();
  const schemaSort = opts.schemaSort === 'calls' || opts.schemaSort === 'name' ? opts.schemaSort : 'size';

  const curIds = new Set(step.items.map((x) => x.identity));
  const baseIds = baseline ? new Set(baseline.items.map((x) => x.identity)) : new Set();

  // Unused schemas stats
  const schemaItems = step.items.filter((x) => x.cat === 'schemas');
  let unusedCount = 0;
  let unusedTokens = 0;
  for (const s of schemaItems) {
    if ((callCounts[s.toolName] ?? 0) === 0) {
      unusedCount++;
      unusedTokens += s.tokens;
    }
  }

  const cats = ['system', 'schemas', 'user', 'assistant', 'tool'];
  const categories = [];
  let totalAdded = 0;
  let totalRemoved = 0;

  for (const cat of cats) {
    const curList = step.items.filter((x) => x.cat === cat);
    const baseList = baseline ? baseline.items.filter((x) => x.cat === cat) : [];

    const added = curList.filter((x) => baseline && !baseIds.has(x.identity));
    const removed = canDiff ? baseList.filter((x) => !curIds.has(x.identity)) : [];
    totalAdded += added.length;
    totalRemoved += removed.length;

    let rows = [];
    if (onlyChanges && baseline) {
      for (const x of added) rows.push(summarizeItem(x, 'added', callCounts));
      for (const x of removed) rows.push(summarizeItem(x, 'removed', callCounts));
    } else {
      for (const x of curList) {
        const diffSt = baseline ? (baseIds.has(x.identity) ? 'same' : 'added') : 'same';
        rows.push(summarizeItem(x, diffSt, callCounts));
      }
    }

    if (query) {
      rows = rows.filter((r) => {
        if (r.title.toLowerCase().includes(query)) return true;
        const orig = curList.find((x) => x.id === r.id) || removed.find((x) => x.id === r.id);
        return Boolean(orig && orig.body && orig.body.toLowerCase().includes(query));
      });
    }

    if (cat === 'schemas') {
      rows.sort((a, b) => {
        if (schemaSort === 'calls') {
          if ((b.calls ?? 0) !== (a.calls ?? 0)) return (b.calls ?? 0) - (a.calls ?? 0);
        } else if (schemaSort === 'name') {
          return a.title.localeCompare(b.title);
        }
        return b.tokens - a.tokens;
      });
    }

    const catTok = curList.reduce((acc, x) => acc + x.tokens, 0);
    const baseTok = baseList.reduce((acc, x) => acc + x.tokens, 0);
    const sameModel = Boolean(baseline && baseline.model === step.model);
    categories.push({
      id: cat,
      totalCount: curList.length,
      shownCount: rows.length,
      addedCount: added.length,
      removedCount: removed.length,
      tokens: catTok,
      delta: canDiff && sameModel ? (catTok - baseTok) : null,
      items: rows,
    });
  }

  // Brief: Turn / In (entered this step) / Reply
  const userMsgs = step.items.filter((x) => x.cat === 'user' && !x.isInjection);
  const turnPrompt = userMsgs.length ? firstLineSnippet(userMsgs[userMsgs.length - 1].body, 96) : '—';
  const prevSet = prevStep ? new Set(prevStep.items.map((x) => x.identity)) : null;
  const addedThisStep = prevSet
    ? step.items.filter((x) => !prevSet.has(x.identity) && x.cat !== 'assistant').slice(0, 6)
        .map((x) => ({ id: x.id, cat: x.cat, title: x.title, tokens: x.tokens }))
    : [];
  const astMsgs = step.items.filter((x) => x.cat === 'assistant');
  const lastReply = astMsgs.length ? firstLineSnippet(astMsgs[astMsgs.length - 1].plainText || astMsgs[astMsgs.length - 1].title, 96) : '—';

  const crossModel = Boolean(prevStep && prevStep.model !== step.model);
  const stepDelta = prevStep && !crossModel ? (step.actualInput - prevStep.actualInput) : null;

  return {
    ok: true,
    sessionId: sid,
    available: true,
    step: {
      id: step.id,
      step: step.step || null,
      turn: step.turn || null,
      isAux: step.isAux,
      querySource: step.querySource,
      model: step.model,
      at: step.at,
      actual: step.actualInput,
      delta: stepDelta,
      crossModel,
      output: step.outputTokens,
      cacheRead: step.cacheReadTokens,
      cachePct: step.actualInput > 0 ? Math.round((step.cacheReadTokens / step.actualInput) * 1000) / 10 : 0,
      measuredPct: step.measuredPct || 0,
      partial: step.partial,
      recordedMessages: step.recordedMessages,
      messageCount: step.messageCount,
      compactedFrom: step.compactedFrom || null,
      buckets: step.buckets || null,
    },
    baselineId: baseline?.id || null,
    canDiff,
    partialDiffNotice: baseline && !canDiff
      ? (step.partial || baseline.partial
        ? '默认 tail 记录下无法跨步追踪移除项与正文 Diff'
        : '跨越压缩或记录断点，不支持完整移除对比')
      : null,
    changesSummary: { added: totalAdded, removed: totalRemoved },
    brief: { turn: turnPrompt, added: addedThisStep, reply: lastReply },
    unusedSchemas: {
      totalCount: schemaItems.length,
      unusedCount,
      unusedTokens,
    },
    categories,
  };
}

/* ---- linear common-prefix / common-suffix replacement-block diff ------- */

function computeLinearReplacementDiff(oldText, newText) {
  const aLines = String(oldText || '').split('\n');
  const bLines = String(newText || '').split('\n');
  const minLen = Math.min(aLines.length, bLines.length);
  let prefix = 0;
  while (prefix < minLen && aLines[prefix] === bLines[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < aLines.length - prefix &&
    suffix < bLines.length - prefix &&
    aLines[aLines.length - 1 - suffix] === bLines[bLines.length - 1 - suffix]
  ) {
    suffix++;
  }
  const ctxBefore = aLines.slice(Math.max(0, prefix - 2), prefix);
  const removed = aLines.slice(prefix, aLines.length - suffix);
  const added = bLines.slice(prefix, bLines.length - suffix);
  const ctxAfter = bLines.slice(bLines.length - suffix, Math.min(bLines.length, bLines.length - suffix + 2));

  const out = [];
  for (const l of ctxBefore) out.push(`  ${l}`);
  for (const l of removed.slice(0, DIFF_LINES_CAP)) out.push(`- ${l}`);
  if (removed.length > DIFF_LINES_CAP) out.push(`- ... (${removed.length - DIFF_LINES_CAP} more removed lines)`);
  for (const l of added.slice(0, DIFF_LINES_CAP)) out.push(`+ ${l}`);
  if (added.length > DIFF_LINES_CAP) out.push(`+ ... (${added.length - DIFF_LINES_CAP} more added lines)`);
  for (const l of ctxAfter) out.push(`  ${l}`);
  return out.join('\n').slice(0, BODY_CHUNK_MAX);
}

export function getContextItemDetail(sid, db = null, opts = {}) {
  const ledger = loadSessionLedger(sid, opts.rolloutDir);
  if (!ledger.available) return { ok: false, error: 'Rollout unavailable' };
  const step = findStepById(ledger, opts.stepId);
  if (!step) return { ok: false, error: 'Step not found' };
  const itemId = String(opts.itemId || '');
  const baseline = resolveBaselineStep(ledger, step, opts.baselineId);
  const item = step.items.find((x) => x.id === itemId) ||
    (baseline ? baseline.items.find((x) => x.id === itemId) : null);
  if (!item) return { ok: false, error: 'Item not found' };

  const offset = Math.max(0, Number(opts.offset) || 0);
  const limit = Math.max(256, Math.min(BODY_CHUNK_MAX, Number(opts.limit) || BODY_CHUNK_MAX));
  const fullBody = String(item.body || '');
  const slice = fullBody.slice(offset, offset + limit);
  const rawStr = JSON.stringify(item.raw || {}, null, 2).slice(0, BODY_CHUNK_MAX);

  let diff = null;
  const canDiff = Boolean(
    baseline &&
    !step.isAux &&
    !step.partial &&
    !baseline.partial &&
    step.segmentId === baseline.segmentId,
  );
  if (canDiff && item.cat === 'schemas') {
    const prevSchema = baseline.items.find((x) => x.cat === 'schemas' && x.toolName === item.toolName);
    if (prevSchema && prevSchema.body !== item.body) {
      diff = computeLinearReplacementDiff(prevSchema.body, item.body);
    }
  } else if (canDiff && item.callId) {
    const prevTool = baseline.items.find((x) => x.callId === item.callId);
    if (prevTool && prevTool.body !== item.body) {
      diff = computeLinearReplacementDiff(prevTool.body, item.body);
    }
  }

  return {
    ok: true,
    item: {
      id: item.id,
      cat: item.cat,
      title: item.title,
      tokens: item.tokens,
      sizeKind: item.sizeKind,
      sizeShare: item.sizeShare,
      entered: item.entered,
      enteredBefore: item.enteredBefore,
      args: item.args || null,
      params: item.params || null,
      isError: Boolean(item.isError),
      body: slice,
      totalChars: fullBody.length,
      offset,
      truncated: offset + slice.length < fullBody.length,
      nextOffset: offset + slice.length < fullBody.length ? offset + slice.length : null,
      rawJson: rawStr,
      diff,
    },
  };
}
