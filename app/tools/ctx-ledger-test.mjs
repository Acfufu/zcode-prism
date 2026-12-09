#!/usr/bin/env node
// ctx-ledger-test.mjs — Phase 2 verification for context-ledger.mjs, data.mjs
// exports, OmniGateway /context + /api/ctx/* routes, Headless Chrome
// Context Inspector UI, and boot.js inspector triggers (#zp-v-audit-omni /
// [data-ca-omni]).
// Usage: node app/tools/ctx-ledger-test.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  getContextSummary,
  getContextStepDetail,
  getContextItemDetail,
  resetContextLedgerCacheForTest,
} from '../context-ledger.mjs';
import {
  getContextEvents,
  resetContextEventsCacheForTest,
} from '../context-events.mjs';
import {
  fetchContextLedgerSummary,
  fetchContextLedgerStep,
  fetchContextLedgerItem,
  fetchContextEvents,
  resetDataPlaneForTest,
} from '../data.mjs';
import { OmniGateway } from '../omni.mjs';
import { CdpClient, listTargets } from '../cdp.mjs';
import { chromeHeadlessArgs, findChrome, isCiEnvironment, readDevToolsPort, rmRf, waitForFixtureDocument, waitForPageTarget } from './find-chrome.mjs';

const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BOOT_SRC = readFileSync(join(APP_DIR, 'payload', 'boot.js'), 'utf8');
const DAEMON_SRC = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
const UNMOUNT_MATCH = DAEMON_SRC.match(/const UNMOUNT_SNIPPET =\s*([\s\S]*?);\nconst PORT_FILE/);
if (!UNMOUNT_MATCH) throw new Error('failed to extract UNMOUNT_SNIPPET from daemon.mjs');
const UNMOUNT_SNIPPET = Function(`return (${UNMOUNT_MATCH[1]});`)();

let pass = 0;
let fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 10_000, stepMs = 80) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

const tmpRoot = mkdtempSync(join(tmpdir(), 'zprism-ctxledger-'));
const rolloutDir = join(tmpRoot, 'rollout');
const logDir = join(tmpRoot, 'log');
const dbFile = join(tmpRoot, 'db.sqlite');
mkdirSync(rolloutDir, { recursive: true });
mkdirSync(logDir, { recursive: true });

const SID_FULL = 'sess_ledgerfull-1111-2222-3333-444444444444';
const SID_TAIL = 'sess_ledgertail-1111-2222-3333-444444444444';
const SID_DELTA = 'sess_ledgerdelta-1111-2222-3333-444444444444';
const SID_REVERT = 'sess_ledgerrev-1111-2222-3333-444444444444';

function buildFixtureDb(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT, revert TEXT);
    CREATE TABLE tool_usage (id TEXT PRIMARY KEY, session_id TEXT, tool_name TEXT);
    CREATE TABLE model_usage (id TEXT PRIMARY KEY, session_id TEXT, query_source TEXT, model_id TEXT, status TEXT, started_at INTEGER, completed_at INTEGER, input_tokens INTEGER, output_tokens INTEGER, cache_read_input_tokens INTEGER, reasoning_tokens INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, sequence INTEGER, time_created INTEGER, data TEXT);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT);
  `);
  db.prepare('INSERT INTO session (id, directory, revert) VALUES (?, ?, ?)').run(SID_FULL, tmpRoot, null);
  db.prepare('INSERT INTO session (id, directory, revert) VALUES (?, ?, ?)').run(SID_TAIL, tmpRoot, JSON.stringify({ messageID: 'm-rev' }));
  db.prepare('INSERT INTO session (id, directory, revert) VALUES (?, ?, ?)').run(
    SID_REVERT,
    tmpRoot,
    JSON.stringify({ keptMessageIDs: ['rm_keep1', 'rm_keep2'], targetMessageID: 'rm_keep2' }),
  );
  // Read: 3 calls; mcp__alpha__search: 2 calls; Bash: 0 calls; mcp__beta__unused: 0 calls
  const tools = [
    ['t1', SID_FULL, 'Read'],
    ['t2', SID_FULL, 'Read'],
    ['t3', SID_FULL, 'Read'],
    ['t4', SID_FULL, 'mcp__alpha__search'],
    ['t5', SID_FULL, 'mcp__alpha__search'],
  ];
  const insTool = db.prepare('INSERT INTO tool_usage (id, session_id, tool_name) VALUES (?, ?, ?)');
  for (const row of tools) insTool.run(...row);

  // Messages + parts for SID_FULL (injection, compaction pair, model_change)
  const insMsg = db.prepare('INSERT INTO message (id, session_id, sequence, time_created, data) VALUES (?, ?, ?, ?, ?)');
  const insPart = db.prepare('INSERT INTO part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)');
  insMsg.run('fm_1', SID_FULL, 0, 1000, JSON.stringify({ role: 'user', time: { created: 1000 } }));
  insPart.run('fp_1', 'fm_1', SID_FULL, 1000, JSON.stringify({ type: 'text', synthetic: true, text: 'The following skills are available:\n- skill-a' }));
  insPart.run('fp_2', 'fm_1', SID_FULL, 1001, JSON.stringify({ type: 'text', text: 'Inspect the config loader please' }));
  insMsg.run('fm_2', SID_FULL, 1, 2000, JSON.stringify({ role: 'assistant', time: { created: 2000 } }));
  insPart.run('fp_3', 'fm_2', SID_FULL, 2000, JSON.stringify({ type: 'reasoning', text: 'Checking config' }));
  insPart.run('fp_4', 'fm_2', SID_FULL, 2001, JSON.stringify({ type: 'tool', tool: 'Read' }));
  insMsg.run('fm_3', SID_FULL, 2, 3000, JSON.stringify({ role: 'user', time: { created: 3000 } }));
  insPart.run('fp_5', 'fm_3', SID_FULL, 2500, JSON.stringify({
    type: 'compaction', trigger: 'manual', boundaryId: 'cmp_b1',
    tail_start_id: 'fm_3', time: { start: 2500 }, preCompactTokenCount: 2450, truePostCompactTokenCount: 1100,
  }));
  insPart.run('fp_6', 'fm_3', SID_FULL, 2550, JSON.stringify({
    type: 'compaction',
    compactBoundary: { boundaryId: 'cmp_b1', summarizedMessageCount: 2, summarySource: 'model', preCompactTokenCount: 2450, truePostCompactTokenCount: 1100 },
  }));
  insPart.run('fp_7', 'fm_3', SID_FULL, 3900, JSON.stringify({
    type: 'timeline', timelineType: 'model_change', time: { start: 3900 },
    fromModel: { modelID: 'zhipu/glm-5.3' }, toModel: { modelID: 'anthropic/claude-sonnet-4', variant: 'high' },
  }));
  // Out-of-window synthetic injection (far earlier text not in rollout S4)
  insPart.run('fp_old_inj', 'fm_1', SID_FULL, 500, JSON.stringify({
    type: 'text', synthetic: true, text: '# Environment\nPlatform: darwin\nCWD: /tmp/old-purged-step',
  }));

  // SID_REVERT messages: active rm_keep1/rm_keep2 vs dropped orphan rm_orphan
  insMsg.run('rm_keep1', SID_REVERT, 0, 100, JSON.stringify({ role: 'user' }));
  insPart.run('rp_1', 'rm_keep1', SID_REVERT, 100, JSON.stringify({ type: 'text', text: 'Kept turn before branch' }));
  insMsg.run('rm_orphan', SID_REVERT, 1, 150, JSON.stringify({ role: 'assistant' }));
  insPart.run('rp_2', 'rm_orphan', SID_REVERT, 150, JSON.stringify({ type: 'text', text: 'Orphaned rolled-back reply MUST BE EXCLUDED' }));
  insMsg.run('rm_keep2', SID_REVERT, 2, 200, JSON.stringify({ role: 'user' }));
  insPart.run('rp_3', 'rm_keep2', SID_REVERT, 200, JSON.stringify({ type: 'compaction', boundaryId: 'rev_cmp1', trigger: 'auto', time: { start: 250 }, preCompactTokenCount: 8000, postCompactTokenCount: 2000 }));
  return db;
}

function writeLogFixtures() {
  writeFileSync(join(logDir, 'zcode-2026-12-06.jsonl'), [
    JSON.stringify({ timestamp: new Date(3800).toISOString(), event: 'mcp.tools.snapshot_applied', sessionId: SID_FULL, context: { registeredToolCount: 159, serverCount: 13, turnNumber: 1 } }),
    JSON.stringify({ timestamp: new Date(4100).toISOString(), event: 'rewind.conversation.completed', sessionId: SID_FULL, context: { keptMessageCount: 2, branchGeneration: 1, targetMessageId: 'fm_2' } }),
    JSON.stringify({ timestamp: new Date(9000).toISOString(), event: 'mcp.tools.snapshot_applied', sessionId: SID_TAIL, context: { registeredToolCount: 42, serverCount: 3 } }),
  ].join('\n') + '\n', 'utf8');
}

function makeTools(ver = 1) {
  return [
    { name: 'Read', description: 'Read file lines carefully', input_schema: { type: 'object', properties: { filePath: { type: 'string' } }, required: ['filePath'] } },
    { name: 'Bash', description: 'Execute shell command '.repeat(30) + `v${ver}`, input_schema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } },
    { name: 'mcp__alpha__search', description: 'Search remote documentation', input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
    { name: 'mcp__beta__unused', description: 'Heavy unused MCP schema definition '.repeat(45), input_schema: { type: 'object', properties: { payload: { type: 'string' } } } },
  ];
}

function writeRollout(sid, records) {
  const path = join(rolloutDir, `model-io-${sid}.jsonl`);
  writeFileSync(path, records.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  return path;
}

let db = null;
let gw = null;
let chrome = null;
let cdp = null;
const profile = mkdtempSync(join(tmpdir(), 'zprism-ctxledger-chrome-'));

try {
  db = buildFixtureDb(dbFile);
  writeLogFixtures();

  const sysArr = [
    { text: 'You are ZCode assistant. '.repeat(20) },
    { text: 'System policies line 1\nline 2\nline 3' },
  ];
  const mUser1 = { role: 'user', content: [{ type: 'text', text: 'The following skills are available:\n- skill-a' }, { type: 'text', text: 'Inspect the config loader please' }] };
  const mAsst1 = { role: 'assistant', content: 'Let me read the file.', toolCalls: [{ callId: 'call_1', toolName: 'Read', input: { filePath: 'app/data.mjs' } }] };
  const mTool1 = { role: 'tool', toolCallId: 'call_1', toolName: 'Read', content: 'const x = 1;\n'.repeat(20), isError: false };
  const mUser2 = { role: 'user', content: 'Now check mcp search and summarize ' + 'Z'.repeat(16000) };
  const mAsst2 = {
    role: 'assistant',
    content: 'Calling searches now.',
    toolCalls: [
      { callId: 'call_2', toolName: 'mcp__alpha__search', input: { query: 'context ledger' } },
      { callId: 'call_3', toolName: 'mcp__alpha__search', input: { query: 'compaction events' } },
    ],
  };
  const mTool2 = { role: 'tool', toolCallId: 'call_2', toolName: 'mcp__alpha__search', content: 'Search result line A\nSearch result line B', isError: false };
  const mTool3 = { role: 'tool', toolCallId: 'call_3', toolName: 'mcp__alpha__search', content: 'Compact event docs line 1\nline 2\nline 3', isError: false };

  // Session FULL: S1..S4 (compaction boundary before S3, cross-model at S4, + aux compact)
  writeRollout(SID_FULL, [
    {
      querySource: 'main_turn', model: { modelId: 'zhipu/glm-5.3' }, startedAt: 1000,
      request: {
        messagesKind: 'full', messageOffset: 0, messageCount: 1,
        body: { system: sysArr, tools: makeTools(1) },
        messages: [mUser1],
      },
      response: { usage: { inputTokens: 1800, outputTokens: 120, cacheReadTokens: 1000 } },
    },
    {
      querySource: 'main_turn', model: { modelId: 'zhipu/glm-5.3' }, startedAt: 2000,
      request: {
        messagesKind: 'full', messageOffset: 0, messageCount: 3,
        body: { system: sysArr, tools: makeTools(1) },
        messages: [mUser1, mAsst1, mTool1],
      },
      response: { usage: { inputTokens: 2450, outputTokens: 180, cacheReadTokens: 1800 } },
    },
    {
      querySource: 'compact', model: { modelId: 'zhipu/glm-5.3' }, startedAt: 2500,
      request: {
        messagesKind: 'full', messageOffset: 0, messageCount: 1,
        body: { system: 'Compact prompt', tools: [] },
        messages: [{ role: 'user', content: 'Summarize above' }],
      },
      response: { usage: { inputTokens: 900, outputTokens: 240, cacheReadTokens: 0 } },
    },
    {
      querySource: 'main_turn', model: { modelId: 'zhipu/glm-5.3' }, startedAt: 3000,
      request: {
        messagesKind: 'full', messageOffset: 0, messageCount: 1,
        body: { system: sysArr, tools: makeTools(1) },
        messages: [mUser2], // dropped mUser1..mTool1 (compaction reset!)
      },
      response: { usage: { inputTokens: 6100, outputTokens: 220, cacheReadTokens: 1200 } },
    },
    {
      querySource: 'main_turn', model: { modelId: 'anthropic/claude-sonnet-4' }, startedAt: 4000,
      request: {
        messagesKind: 'full', messageOffset: 0, messageCount: 4,
        body: { system: sysArr, tools: makeTools(2) }, // Bash description changed from v1 -> v2
        messages: [mUser2, mAsst2, mTool2, mTool3],
      },
      response: { usage: { inputTokens: 7200, outputTokens: 310, cacheReadTokens: 3600 } },
    },
  ]);

  // Session TAIL: messagesKind='tail', messageOffset=5, actual > recorded
  writeRollout(SID_TAIL, [
    {
      querySource: 'main_turn', model: { modelId: 'zhipu/glm-5.3' }, startedAt: 5000,
      request: {
        messagesKind: 'tail', messageOffset: 5, messageCount: 7,
        body: { system: 'Core system', tools: makeTools(1) },
        messages: [mUser1, mAsst1],
      },
      response: { usage: { inputTokens: 45_000, outputTokens: 200, cacheReadTokens: 30_000 } },
    },
    {
      querySource: 'main_turn', model: { modelId: 'zhipu/glm-5.3' }, startedAt: 6000,
      request: {
        messagesKind: 'tail', messageOffset: 6, messageCount: 8,
        body: { system: 'Core system', tools: makeTools(1) },
        messages: [mAsst1, mTool1],
      },
      response: { usage: { inputTokens: 48_000, outputTokens: 210, cacheReadTokens: 32_000 } },
    },
  ]);

  // Session DELTA: S1 full, S2 delta continuing S1 with overlap
  writeRollout(SID_DELTA, [
    {
      querySource: 'main_turn', model: { modelId: 'zhipu/glm-5.3' }, startedAt: 7000,
      request: {
        messagesKind: 'full', messageOffset: 0, messageCount: 2,
        body: { system: 'Core sys', tools: makeTools(1) },
        messages: [mUser1, mAsst1],
      },
      response: { usage: { inputTokens: 1500, outputTokens: 90, cacheReadTokens: 500 } },
    },
    {
      querySource: 'main_turn', model: { modelId: 'zhipu/glm-5.3' }, startedAt: 8000,
      request: {
        messagesKind: 'delta', messageOffset: 1, messageCount: 3,
        body: { system: 'Core sys', tools: makeTools(1) },
        messages: [mAsst1, mTool1],
      },
      response: { usage: { inputTokens: 2100, outputTokens: 110, cacheReadTokens: 1200 } },
    },
  ]);

  console.log('1. Pure Node context-ledger unit assertions:');
  const sumFull = getContextSummary(SID_FULL, db, { rolloutDir });
  ok(sumFull.available && sumFull.steps.length === 4 && sumFull.auxSteps.length === 1,
    'full ledger separates 4 mainSteps + 1 compact auxStep', { steps: sumFull.steps.length, aux: sumFull.auxSteps.length });
  ok(sumFull.steps[1].delta === 650 && sumFull.steps[2].compactedFrom === 'S2' && sumFull.steps[3].crossModel === true && sumFull.steps[3].delta === null,
    'compaction boundary (compactedFrom=S2) and crossModel delta suppression work', {
      s2Delta: sumFull.steps[1].delta, s3Compacted: sumFull.steps[2].compactedFrom, s4Cross: sumFull.steps[3].crossModel, s4Delta: sumFull.steps[3].delta,
    });
  ok(sumFull.toolCallCounts.Read === 3 && sumFull.toolCallCounts.mcp__alpha__search === 2,
    'SQLite tool_usage call counts aggregated', sumFull.toolCallCounts);

  const detS2 = getContextStepDetail(SID_FULL, db, { stepId: 'S2', baselineId: 'S1', mode: 'changes', rolloutDir });
  ok(detS2.canDiff && detS2.changesSummary.added >= 2 && detS2.unusedSchemas.unusedCount === 2,
    'S2 diff vs S1 tracks added items & reports 2 unused schemas (Bash + mcp__beta__unused)', {
      canDiff: detS2.canDiff, added: detS2.changesSummary.added, unused: detS2.unusedSchemas,
    });
  const s2UserCat = detS2.categories.find((c) => c.id === 'user');
  const s2AsstCat = detS2.categories.find((c) => c.id === 'assistant');
  const s2ToolCat = detS2.categories.find((c) => c.id === 'tool');
  ok(s2ToolCat.items[0].entered.step === 'S2' && s2ToolCat.items[0].sizeKind === 'measured' && s2AsstCat.items[0].sizeKind === 'measured',
    'S2 sequential step assigns entered T·S stamp and measured accounting', { tool: s2ToolCat.items[0], asst: s2AsstCat.items[0] });

  // Verify T·S preserved from S1 in all mode on S2
  const detS2All = getContextStepDetail(SID_FULL, db, { stepId: 'S2', baselineId: 'S1', mode: 'all', schemaSort: 'calls', rolloutDir });
  const schAll = detS2All.categories.find((c) => c.id === 'schemas');
  ok(schAll.items[0].title === 'Read' && schAll.items[0].calls === 3,
    'schemaSort=calls orders most-called Read first', schAll.items[0]);
  const s2AllUser = detS2All.categories.find((c) => c.id === 'user');
  ok(s2AllUser.items[0].entered.step === 'S1' && s2AllUser.items[0].entered.turn === 1,
    'S1 user message keeps original entered {turn:1, step:S1} on S2', s2AllUser.items[0].entered);

  // Verify Bash schema linear diff between S3 and S4
  const bashSchema = schAll.items.find((x) => x.title === 'Bash');
  const bashItemDet = getContextItemDetail(SID_FULL, db, { stepId: 'S4', baselineId: 'S3', itemId: bashSchema.id, rolloutDir });
  ok(bashItemDet.ok && bashItemDet.item.diff && bashItemDet.item.diff.includes('- ') && bashItemDet.item.diff.includes('+ '),
    'linear prefix/suffix diff captures v1 -> v2 schema change', bashItemDet.item.diff?.slice(0, 120));

  // Verify chunking on long user2 message (>12,000 chars)
  const detS3 = getContextStepDetail(SID_FULL, db, { stepId: 'S3', baselineId: 'S2', rolloutDir });
  ok(detS3.canDiff === false && detS3.partialDiffNotice,
    'cross-compaction comparison sets canDiff=false with notice', { canDiff: detS3.canDiff, notice: detS3.partialDiffNotice });
  const bigUser = detS3.categories.find((c) => c.id === 'user').items[0];
  const chunk1 = getContextItemDetail(SID_FULL, db, { stepId: 'S3', itemId: bigUser.id, offset: 0, limit: 12000, rolloutDir });
  const chunk2 = chunk1.item.nextOffset != null
    ? getContextItemDetail(SID_FULL, db, { stepId: 'S3', itemId: bigUser.id, offset: chunk1.item.nextOffset, limit: 12000, rolloutDir })
    : null;
  ok(chunk1.item.truncated && chunk1.item.nextOffset === 12000 && chunk2 && !chunk2.item.truncated && chunk2.item.body.length > 4000,
    'item body chunking returns truncated chunk1 (12k) and remainder chunk2', {
      c1Len: chunk1.item.body.length, next: chunk1.item.nextOffset, c2Len: chunk2?.item?.body?.length,
    });

  // Tail retention mode
  const sumTail = getContextSummary(SID_TAIL, db, { rolloutDir });
  ok(sumTail.partial && sumTail.steps[0].buckets.unrecorded > 0 && sumTail.revert?.active === true,
    'tail retention surfaces partial=true, unrecorded bucket & revert badge', {
      partial: sumTail.partial, unrec: sumTail.steps[0].buckets.unrecorded, revert: sumTail.revert,
    });
  const detTail = getContextStepDetail(SID_TAIL, db, { stepId: 'S2', baselineId: 'S1', rolloutDir });
  ok(detTail.canDiff === false && detTail.categories.every((c) => c.removedCount === 0),
    'tail retention prevents false removed counts');

  // Delta continuation merges prefix cleanly (S2 delta after S1 full -> 3 messages)
  const detDelta = getContextStepDetail(SID_DELTA, db, { stepId: 'S2', baselineId: 'S1', rolloutDir });
  ok(detDelta.step.recordedMessages === 3 && !detDelta.step.partial && detDelta.canDiff === true,
    'delta continuation reconstructs all 3 messages without false partial degradation', {
      rec: detDelta.step.recordedMessages, partial: detDelta.step.partial, canDiff: detDelta.canDiff,
    });

  console.log('\n2. data.mjs exports, context-events (Phase 3) & OmniGateway HTTP endpoints:');
  process.env.ZPRISM_ROLLOUT_DIR = rolloutDir;
  process.env.ZPRISM_LOG_DIR = logDir;
  process.env.ZPRISM_USAGE_DB = dbFile;
  resetDataPlaneForTest();

  const dpSum = fetchContextLedgerSummary(SID_FULL);
  const dpStep = fetchContextLedgerStep(SID_FULL, { stepId: 'S2' });
  const dpItem = fetchContextLedgerItem(SID_FULL, { stepId: 'S2', itemId: bashSchema.id });
  const dpEv = fetchContextEvents(SID_FULL);
  ok(dpSum.available && dpStep.available && dpItem.ok && dpEv.available, 'data.mjs non-throwing wrappers delegate ledger & events cleanly');

  const revEv = getContextEvents(SID_REVERT, db, { rolloutDir, logDir });
  const revCmp = revEv.events.find((e) => e.kind === 'compact');
  const revTexts = (revCmp?.summarizedItems || []).map((x) => x.summary).join(' | ');
  ok(Boolean(revCmp) && revTexts.includes('Kept turn before branch') && !revTexts.includes('Orphaned rolled-back'),
    'revert keptMessageIDs excludes rolled-back orphaned branch messages from compaction summary', { revTexts });

  const cmpFull = dpEv.events.find((e) => e.kind === 'compact');
  const injSkill = dpEv.events.find((e) => e.kind === 'injection' && e.title.includes('Skill'));
  const injOld = dpEv.events.find((e) => e.kind === 'injection' && e.title.includes('运行环境'));
  const mcpEv = dpEv.events.find((e) => e.kind === 'mcp');
  const modEv = dpEv.events.find((e) => e.kind === 'model');
  const rewEv = dpEv.events.find((e) => e.kind === 'rewind');
  ok(Boolean(cmpFull && cmpFull.stepId === 'S3' && cmpFull.baselineId === 'S2' && cmpFull.summarizedItems?.length === 2),
    'compaction event maps stepId=S3 baselineId=S2 and pairs active summarizedItems', cmpFull);
  ok(Boolean(injSkill && injSkill.stepId === 'S1' && injSkill.itemId),
    'in-window synthetic injection matches step S1 and itemId', { stepId: injSkill?.stepId, itemId: injSkill?.itemId });
  ok(Boolean(injOld && !injOld.itemId && injOld.fallbackText && injOld.fallbackText.includes('old-purged-step')),
    'unmatched synthetic injection provides SQLite fallbackText preview', { itemId: injOld?.itemId, hasFb: Boolean(injOld?.fallbackText) });
  ok(Boolean(mcpEv && mcpEv.title.includes('159') && modEv && rewEv),
    'log MCP registration, model_change, and conversation rewind events reconstructed', { mcp: mcpEv?.title, mod: modEv?.title, rew: rewEv?.title });

  const gwDisabled = new OmniGateway();
  await gwDisabled.start();
  try {
    const r403 = await fetch(`${gwDisabled.baseUrl}/api/ctx/summary?token=${gwDisabled.token}&sessionId=${SID_FULL}`);
    ok(r403.status === 403, 'disabled contextProvider returns 403');
  } finally {
    await gwDisabled.stop();
  }

  gw = new OmniGateway({
    contextProvider: (action, sid, opts) => {
      if (action === 'summary') return fetchContextLedgerSummary(sid, opts);
      if (action === 'step') return fetchContextLedgerStep(sid, opts);
      if (action === 'item') return fetchContextLedgerItem(sid, opts);
      if (action === 'events') return fetchContextEvents(sid, opts);
      return null;
    },
  });
  await gw.start();

  const rUnauth = await fetch(`${gw.baseUrl}/api/ctx/summary?sessionId=${SID_FULL}`);
  ok(rUnauth.status === 401, 'missing gateway token returns 401');
  const rBadSid = await fetch(`${gw.baseUrl}/api/ctx/summary?sessionId=../etc/passwd`, { headers: { 'x-zprism-token': gw.token } });
  ok(rBadSid.status === 400, 'invalid sessionId returns 400');

  const rPage = await fetch(`${gw.baseUrl}/context?token=${gw.token}&sessionId=${SID_FULL}&theme=dark`);
  const pageHtml = await rPage.text();
  const pageCsp = rPage.headers.get('content-security-policy') || '';
  ok(rPage.status === 200 && pageCsp.includes("object-src 'none'") && pageHtml.includes('data-wb-theme="dark"') && pageHtml.includes('renderTrend'),
    'GET /context serves standalone HTML with strict CSP and theme attribute');

  const rApiSum = await fetch(`${gw.baseUrl}/api/ctx/summary?sessionId=${SID_FULL}`, { headers: { 'x-zprism-token': gw.token } });
  const jApiSum = await rApiSum.json();
  ok(rApiSum.status === 200 && jApiSum.latestStepId === 'S4', 'GET /api/ctx/summary returns JSON with latestStepId=S4');
  const rApiEv = await fetch(`${gw.baseUrl}/api/ctx/events?sessionId=${SID_FULL}`, { headers: { 'x-zprism-token': gw.token } });
  const jApiEv = await rApiEv.json();
  ok(rApiEv.status === 200 && jApiEv.available && jApiEv.events.length >= 6, 'GET /api/ctx/events returns session events', jApiEv?.events?.length);

  console.log('\n3. Headless Chrome UI verification (Inspector page + ZCode vial triggers):');
  const chromePath = findChrome();
  if (!chromePath) {
    if (isCiEnvironment()) {
      ok(false, 'headless Chrome binary must exist in CI (silent skip forbidden)');
    } else {
      console.log('  SKIP headless Chrome checks (binary not found locally)');
    }
  } else {
    // Part A: Launch Chrome on /context inspector directly
    chrome = spawn(chromePath, chromeHeadlessArgs(profile, [
      `${gw.baseUrl}/context?token=${gw.token}&sessionId=${SID_FULL}&theme=dark`,
    ]), { stdio: ['ignore', 'ignore', 'pipe'] });

    // Wait for DevToolsActivePort file created by Chrome in profile dir
    // Shared helper: handles the EBUSY race while the browser is still writing
    // the file, and gives Windows' slower cold start the same budget as the
    // other suites (this suite predates the helper and used a bare readFileSync).
    let devtoolsPort = 0;
    const portOk = await waitFor(() => {
      devtoolsPort = readDevToolsPort(profile, '') || 0;
      return devtoolsPort > 0;
    }, 25_000, 80);
    ok(portOk, 'Chrome DevToolsActivePort appeared');

    const pageTarget = await waitForPageTarget(listTargets, devtoolsPort, { urlIncludes: '/context?' });
    ok(Boolean(pageTarget), 'found headless page target');

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Runtime.enable');
    const pageErrors = [];
    cdp.on('Runtime.exceptionThrown', (p) => pageErrors.push(p?.exceptionDetails?.text || 'exception'));

    const ev = async (expr) => (await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }))?.result?.result?.value;
    const evObj = async (expr) => JSON.parse(await ev(`JSON.stringify(${expr})`) || 'null');

    // Wait for Inspector initial poll + step load + Phase 3 events
    const loaded = await waitFor(() => ev(`Boolean(document.querySelector('#ov-card .big') && document.querySelectorAll('#trend-svg [data-trend-step]').length === 4 && document.querySelectorAll('#events-list [data-ev-idx]').length >= 5)`), 8_000, 80);
    ok(loaded, 'Context Inspector renders overview metrics, 4 SVG trend steps, and Phase 3 event timeline');

    const initUi = await evObj(`({
      big: document.querySelector('#ov-card .big')?.textContent || '',
      follow: document.getElementById('follow-pill')?.textContent || '',
      eventsOpen: getComputedStyle(document.getElementById('events-card')).display === 'grid',
      evCount: document.querySelectorAll('#events-list [data-ev-idx]').length,
      compactionCut: document.querySelectorAll('#trend-svg text').length > 0 && document.getElementById('trend-svg').innerHTML.includes('✂'),
      cats: document.querySelectorAll('#br-cats .catbox').length,
    })`);
    ok(initUi.big === '7.2k' && initUi.follow.includes('跟随') && initUi.eventsOpen && initUi.evCount >= 5 && initUi.compactionCut && initUi.cats === 5,
      'Inspector shows 7.2k S4 latest step, #events-card timeline, ✂ compaction marker & 5 categories', initUi);

    // Click compact event -> opens #cmp-drawer with active summarized items & switches S2->S3 changes mode
    await ev(`[...document.querySelectorAll('#events-list [data-ev-idx]')].find(b => b.textContent.includes('手动 /compact')).click()`);
    const cmpOpen = await waitFor(() => ev(`document.getElementById('cmp-drawer')?.style.display === 'grid' && document.querySelectorAll('#cmp-drawer-list .cmprow').length === 2`), 5_000, 60);
    const cmpStripTxt = await ev(`document.getElementById('chg-strip')?.textContent || ''`);
    ok(cmpOpen && cmpStripTxt.includes('S2') && cmpStripTxt.includes('S3'),
      'clicking compact event opens #cmp-drawer with 2 summarized items & sets S2->S3 diff', { cmpOpen, cmpStripTxt });

    // Click MCP event -> opens #focus-banner and filters schemas category strictly to MCP tools
    await ev(`[...document.querySelectorAll('#events-list [data-ev-idx]')].find(b => b.textContent.includes('159 个工具')).click()`);
    const mcpFocused = await waitFor(() => ev(`document.getElementById('focus-banner')?.style.display === 'flex' && [...document.querySelectorAll('#br-cats [data-item-id]')].length === 2`), 5_000, 60);
    const mcpNames = await evObj(`[...document.querySelectorAll('#br-cats [data-item-id]')].map(b => b.textContent)`);
    ok(mcpFocused && mcpNames.every((t) => t.includes('mcp__')),
      'clicking MCP event enables #focus-banner and restricts schemas strictly to mcp__* tools', { mcpFocused, mcpNames });
    await ev(`document.getElementById('focus-close').click()`);
    await waitFor(() => ev(`document.getElementById('focus-banner')?.style.display === 'none'`), 3_000, 50);

    // Click Skill injection event -> jumps to S1 and opens #item-body-pre showing skill injection text
    await ev(`[...document.querySelectorAll('#events-list [data-ev-idx]')].find(b => b.textContent.includes('Skill 清单注入')).click()`);
    const injJumped = await waitFor(() => ev(`(document.getElementById('item-body-pre')?.textContent || '').includes('The following skills are available')`), 5_000, 60);
    ok(injJumped, 'clicking in-window injection event jumps to S1 and expands item body');
    await ev(`document.getElementById('btn-jump-latest').click()`);
    await waitFor(() => ev(`document.getElementById('ov-card')?.textContent?.includes('7.2k')`), 5_000, 60);

    // Stay on S4 (which changed Bash schema vs S3), switch to Changes mode & inspect Bash Diff sub-view
    await ev(`document.getElementById('br-chg').click()`);
    await waitFor(() => ev(`document.getElementById('chg-strip')?.style?.display === 'flex'`), 5_000, 60);
    const bashItemId = await ev(`[...document.querySelectorAll('#br-cats [data-item-id]')].find(b => b.textContent.includes('Bash'))?.getAttribute('data-item-id') || ''`);
    ok(Boolean(bashItemId), 'S4 changes view lists updated Bash schema item');
    if (bashItemId) {
      await ev(`document.querySelector('#br-cats [data-item-id="${bashItemId}"]').click()`);
      const hasDiffTab = await waitFor(() => ev(`Boolean(document.querySelector('[data-subv="diff"]'))`), 5_000, 60);
      ok(hasDiffTab, 'Diff sub-view tab rendered for S4 Bash schema');
      await ev(`document.querySelector('[data-subv="diff"]')?.click()`);
      const diffTxt = await ev(`document.getElementById('item-body-pre')?.textContent || ''`);
      ok(diffTxt.includes('+ ') && diffTxt.includes('- '), 'Diff sub-view displays inline prefix/suffix diff', diffTxt.slice(0, 80));
    }
    // Also verify clicking S2 bar in SVG switches step view
    await ev(`document.querySelector('#trend-svg [data-trend-step="S2"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    const s2Switched = await waitFor(() => ev(`document.getElementById('ov-card')?.textContent?.includes('T1 · S2')`), 5_000, 60);
    ok(s2Switched, 'clicking S2 bar in trend SVG switches Inspector step to T1 · S2');

    // Trend toggles (delta + adaptive)
    await ev(`document.getElementById('tr-del').click(); document.getElementById('tr-adp').click();`);
    const trState = await evObj(`({ delOn: document.getElementById('tr-del').classList.contains('on'), adpOn: document.getElementById('tr-adp').classList.contains('brand') })`);
    ok(trState.delOn && trState.adpOn, 'trend delta & adaptive buttons toggle active styling', trState);
    ok(pageErrors.length === 0, 'zero uncaught Runtime.exceptionThrown on /context page', pageErrors);

    // Part B: Navigate same Chrome tab to mock host HTML & verify boot.js triggers open #zprism-omni-panel -> /context
    const mockSrv = createServer((req, res) => {
      const html = `<!doctype html><html class="dark"><head><meta charset="utf-8"><style>
        :root{--color-foreground:#e5e5e5;--color-popover:#161616;--color-sidebar:#0a0a0a;--color-background:#0a0a0a;--color-brand:#2dd4bf;--color-warning:#f59e0b;--color-destructive:#ef4444}
        body{margin:0;height:100vh;background:#0f0f10}
      </style></head><body>
      <div id="root"></div>
      <div data-workspace-shell="true"><section data-workspace-conversation-frame="true">
        <div data-testid="v4-session-pane-workspace-main" data-session-id="${SID_FULL}" data-session-lifecycle="ready">
          <div data-testid="v4-timeline"></div>
          <div data-testid="v4-composer" style="position:fixed;left:40px;right:40px;bottom:20px;height:60px"></div>
        </div>
      </section></div></body></html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r));
    const mockPort = mockSrv.address().port;

    try {
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${mockPort}/index.html` });
      ok(Boolean(await waitForFixtureDocument(cdp, `127.0.0.1:${mockPort}/index.html`, '[data-testid="v4-composer"]')), 'mock host document committed before boot injection');
      await cdp.send('Runtime.evaluate', { expression: BOOT_SRC });
      await waitFor(() => ev(`Boolean(window.__zprism && window.__zprism.omni && document.getElementById('zprism-hud'))`), 5_000, 60);

      await ev(`window.__zprism.omni.setMeta({ baseUrl: ${JSON.stringify(gw.baseUrl)}, token: ${JSON.stringify(gw.token)} })`);
      const samplePayload = {
        ctx: { sessionId: SID_FULL, model: 'GLM-5.3', tokens: 50_200, capacity: 256_000, capacitySource: 'config', at: Date.now() },
        ctxBreak: {
          sessionId: SID_FULL, scanned: 10, truncated: false,
          messages: 10_000, injections: 1_000, systemTools: 2_000, mcpTools: 1_000,
          sysPromptChars: 1_000, toolSchemaChars: 3_000, total: 18_000,
          estTokens: { messages: 3_000, injections: 300, sysSchemas: 1_200, toolIo: 900, total: 5_400 },
          retention: 'full',
          toolAudit: { available: true, totalTools: 4, unusedCount: 2, unusedEstTokens: 800, totalEstTokens: 1200, usedOnly: [], items: [{ name: 'Bash', mcp: false, estTokens: 400, calls: 0, schemaChars: 1200 }] },
          injectionSummary: { totalCount: 1, groupCount: 1, estTokens: 300, groups: [{ key: 'skills', count: 1, chars: 1000, estTokens: 300, preview: 'Skills' }], recent: [] },
        },
        ts: Date.now(),
      };
      await ev(`window.__zprism.setData(${JSON.stringify(samplePayload)})`);
      await ev(`document.getElementById('zp-vd-ring')?.click()`);
      await waitFor(() => ev(`document.getElementById('zprism-vial-pop')?.style.display === 'block'`), 4_000, 50);
      await ev(`document.querySelector('#zprism-vial-pop [data-zp-brk-toggle]')?.click()`);

      const pillExists = await ev(`Boolean(document.getElementById('zp-v-audit-omni'))`);
      ok(pillExists, 'vial breakdown renders #zp-v-audit-omni Inspector pill');

      await ev(`document.getElementById('zp-v-audit-omni').click()`);
      const panelOpened = await waitFor(() => ev(`document.getElementById('zprism-omni-panel')?.style?.display === 'flex'`), 4_000, 50);
      const frameSrc = await ev(`document.getElementById('zp-omni-frame')?.src || ''`);
      ok(panelOpened && frameSrc.startsWith(`${gw.baseUrl}/context?`) && frameSrc.includes(`sessionId=${SID_FULL}`),
        'clicking #zp-v-audit-omni opens #zprism-omni-panel pointed at /context', { panelOpened, frameSrc: frameSrc.slice(0, 80) });

      await ev(`window.__zprism.omni.panel.close()`);
      await ev(`document.getElementById('zp-vd-ring')?.click()`);
      await waitFor(() => ev(`document.getElementById('zprism-vial-pop')?.style.display === 'block'`), 4_000, 50);
      await ev(`document.getElementById('zp-v-audit-waste').click()`);
      const auditHeaderBtn = await waitFor(() => ev(`Boolean(document.querySelector('#zprism-ctx-audit-card [data-ca-omni]'))`), 3_000, 50);
      ok(auditHeaderBtn, '#zprism-ctx-audit-card header renders [data-ca-omni] Inspector button');
      await ev(`document.querySelector('#zprism-ctx-audit-card [data-ca-omni]').click()`);
      const panelOpened2 = await waitFor(() => ev(`document.getElementById('zprism-omni-panel')?.style?.display === 'flex'`), 4_000, 50);
      ok(panelOpened2, 'clicking [data-ca-omni] opens #zprism-omni-panel Context Inspector');

      await ev(UNMOUNT_SNIPPET);
      const clean = await ev(`!document.getElementById('zprism-ctx-audit-card') && !document.getElementById('zprism-omni-panel')`);
      ok(clean, 'UNMOUNT_SNIPPET cleanly tears down all audit & omni elements');
    } finally {
      await new Promise((r) => mockSrv.close(() => r()));
    }
  }
} finally {
  resetDataPlaneForTest();
  resetContextLedgerCacheForTest();
  resetContextEventsCacheForTest();
  try { db?.close(); } catch {}
  try { await gw?.stop(); } catch {}
  try { cdp?.close(); } catch {}
  try { chrome?.kill('SIGKILL'); } catch {}
  rmRf(profile);
  rmRf(tmpRoot);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
