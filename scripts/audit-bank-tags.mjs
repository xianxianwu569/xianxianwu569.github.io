#!/usr/bin/env node
/**
 * 题库标签独立质检脚本（Gemini 4 Neon · 省流差异化质检 · 先审后改）
 * ---------------------------------------------------------------------------
 * 目标：对 assets/bank/bank_taxonomy_overlay.json 中的 687 题标签做「独立 AI 质检」，
 *      只让模型返回「有问题、需修订」的题目，合格题目直接跳过，最大限度节省输出 Token。
 *
 * 【硬红线】
 * - 只读 assets/bank/full_md_books.json、614 张原图与 src/core/merge.js，绝不修改；
 * - 默认模式（不传 --apply）只产出：
 *     1) data/tag-upgrade/neon_audit_progress.jsonl  （断点续检进度，每批实时追加）
 *     2) data/tag-upgrade/neon_audit_report.csv      （UTF-8 BOM 审校对照表）
 *     3) data/tag-upgrade/neon_fixes.json            （已通过封闭词典校验的修订包）
 *   绝不直接修改 assets/bank/bank_taxonomy_overlay.json；
 * - 只有人工确认报告无误后，运行 `node scripts/audit-bank-tags.mjs --apply`，
 *   才会把 neon_fixes.json 合并写入覆盖层与 upgrade_audit.csv（同时同步 progress.jsonl 的 newTags/overlay）。
 *
 * 【模型与网络】
 * - 默认模型：从前端 src/core/settings.js 的 MODEL_PRESETS 中动态读取 Gemini 4 Neon 的真实模型 ID（gemini-4-neon）；
 * - 复用 .env.local / .env 中的 GEMINI_API_KEY 与 HTTPS_PROXY 环境变量；
 * - 全部 HTTPS 请求统一走系统 `curl.exe --http1.1`，并在断连或 429/502/503/504 时
 *   按 2s / 4s / 6s 自动重试最多 3 次。
 *
 * 用法：
 *   node scripts/audit-bank-tags.mjs                     # 默认续检全部待审题（每批 15 题）
 *   node scripts/audit-bank-tags.mjs --limit 15          # 仅审 15 题（便于试跑控成本）
 *   node scripts/audit-bank-tags.mjs --subject physics   # 仅审物理
 *   node scripts/audit-bank-tags.mjs --dry-run           # 0 费用预检：只看待审数量/批次数
 *   node scripts/audit-bank-tags.mjs --apply             # 确认报告后，将 neon_fixes.json 合并写入
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  loadBankItems,
  resolveApiConfig,
  buildGeminiEndpoint,
  validateAndSanitizeResult,
  writeAuditCsv,
  escapeCsvCell,
  REPO_ROOT,
  DEFAULT_BANK_PATH,
  DEFAULT_OVERLAY_PATH,
  DEFAULT_PROGRESS_PATH,
  DEFAULT_CSV_PATH,
} from './upgrade-bank-tags.mjs';

import {
  BANK_OVERLAY_FIELDS,
  DIFFICULTY_LEVELS,
  BANNED_FAULT_WORDS,
  PHYSICS_BANNED_VAGUE_FIRST_BLADES,
  MATH_BANNED_HINDSIGHT_WORDS,
  getSubjectDictionary,
  isClosedTag,
  findBannedFaultWord,
  findMathHindsightWord,
  isVaguePhysicsFirstBlade,
} from '../src/core/taxonomy-dictionary.js';

import { isDegenerateSkeleton } from '../src/core/reserve-bank.js';
import { parseTolerantJson } from '../src/core/safe-json.js';
import { MODEL_PRESETS } from '../src/core/settings.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/* -------------------------------------------------------------------------- */
/* 路径与常量                                                                  */
/* -------------------------------------------------------------------------- */

export const NEON_AUDIT_PROGRESS_PATH = path.join(REPO_ROOT, 'data/tag-upgrade/neon_audit_progress.jsonl');
export const NEON_AUDIT_REPORT_CSV_PATH = path.join(REPO_ROOT, 'data/tag-upgrade/neon_audit_report.csv');
export const NEON_FIXES_PATH = path.join(REPO_ROOT, 'data/tag-upgrade/neon_fixes.json');

/**
 * 从前端 MODEL_PRESETS 动态读取「Gemini 4 Neon」对应的真实 API 模型 ID。
 * 前端 settings.js 中 Neon 预设 id 即真实模型 ID（gemini-4-neon）。
 */
export function resolveNeonModelId(presets = MODEL_PRESETS) {
  const list = Array.isArray(presets) ? presets : [];
  const hit = list.find(
    (p) => p && p.id && p.id !== 'custom' && (/neon/i.test(String(p.id)) || /neon/i.test(String(p.label || '')))
  );
  return hit ? String(hit.id) : 'gemini-4-neon';
}

export const NEON_MODEL_ID = resolveNeonModelId();

/** 每批默认 15 题（省流切片 + 断点续检）。 */
export const DEFAULT_BATCH_SIZE = 15;

/** 统一网络重试：断连或 429/502/503/504 时依次等待 2s / 4s / 6s，最多重试 3 次。 */
export const DEFAULT_RETRY_DELAYS_MS = Object.freeze([2000, 4000, 6000]);
export const RETRYABLE_HTTP_STATUS = Object.freeze([429, 502, 503, 504]);
const RETRYABLE_HTTP_SET = new Set(RETRYABLE_HTTP_STATUS);
const CURL_STATUS_MARKER = '\n__NEON_AUDIT_HTTP_STATUS__:';

/** 生造的大学学术缩写/名词堆砌（必须改写为高中一线教学大白话）。 */
export const PLAIN_LANGUAGE_BANNED_PHRASES = Object.freeze([
  '尾和上界估值',
  '上界估值',
  '估上界',
  '估下界',
  '下界放缩',
  '逐项累加',
  '逐项放缩',
  '分配上下界',
  '反代消参',
]);

/** 大学超纲黑话 / 已知错字（正则扫描，命中即拦截）。 */
export const BANNED_JARGON_REGEX = /上确界|下确界|尾和|超可加|洛必达|泰勒|角动量|麦克斯韦速率|端点心去|小车轮位移|número|∫/;

/** 已知错字（OCR/机翻残留），命中即拦截。 */
export const BANNED_TYPO_PHRASES = Object.freeze([
  '端点心去',
  '小车轮位移',
  'número',
]);

/** 返回命中的生硬黑话，未命中返回空串。 */
export function findPlainLanguageJargon(text) {
  const s = String(text ?? '');
  if (!s) return '';
  for (const phrase of PLAIN_LANGUAGE_BANNED_PHRASES) {
    if (s.includes(phrase)) return phrase;
  }
  if (s.includes('尾和')) return '尾和';
  return '';
}

/**
 * 正则扫描大学超纲黑话与已知错字（含「上确界/下确界/超可加/洛必达/泰勒/角动量/麦克斯韦速率/∫」等）。
 * 命中返回命中的黑话原文，未命中返回空串。
 */
export function findBannedJargon(text) {
  const s = String(text ?? '');
  if (!s) return '';
  const m = s.match(BANNED_JARGON_REGEX);
  return m ? m[0] : '';
}

/**
 * 自动清洗字符串字段中混入的 Markdown 表格符（|…|）与多余换行。
 * 返回清洗后的文本；若无变化返回原串。
 */
export function cleanMarkdownNoise(text) {
  const s = String(text ?? '');
  if (!s) return s;
  const cleaned = s
    .replace(/\r\n?/g, '\n')
    // 剔除 Markdown 表格分隔行（形如 |---|---| 或 |:--|--:|）
    .replace(/^\s*\|[\s|\-:]*\|\s*$/gm, '')
    // 剔除表格分隔竖线中夹带的横线/冒号（单个单元格内含 |---|---| 的片段）
    .replace(/\|[\s\-:]*\|/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return cleaned;
}

/**
 * 关键词误触复核：检测 leadModel 与题干信号是否冲突（如「碰撞」但题干含「不相撞/追及」）。
 * 命中返回告警描述，未命中返回空串。
 */
export function detectKeywordMisclassification(item, leadModel, stem = '') {
  const lead = String(leadModel || '');
  const text = String(stem || '');
  if (!lead || !text) return '';
  // 碰撞 vs 追及/不相撞：若归为「碰撞」但题干只有追及/不相撞且无碰后/反弹/粘连，则告警
  if (lead === '碰撞') {
    const hasAvoidOrChase = /不相撞|恰好不相撞|追及|恰好追上/.test(text);
    const hasImpactKeyword = /碰后|反弹|粘连|粘在一起|共同速度|碰撞后/.test(text);
    if (hasAvoidOrChase && !hasImpactKeyword) {
      return `leadModel「碰撞」与题干「不相撞/追及」语义冲突（无碰后/反弹/粘连信号），疑似应归「无模型题」`;
    }
  }
  // 切线 vs 压轴多问：若归为「导数切线与公切线」且难度≥4 但含第(2)/(3)问，可能被第(1)问求切线带偏
  if (lead === '导数切线与公切线') {
    const difficulty = Number(item?.fingerprint?.difficulty ?? item?.difficulty ?? 0);
    const hasFollowUp = /第\s*[（(]?[23][）)]?\s*问|（2）|（3）|\(2\)|\(3\)/.test(text);
    if (difficulty >= 4 && hasFollowUp) {
      return `leadModel「导数切线与公切线」且难度≥4 但含后续第(2)/(3)问，疑似被第(1)问求切线带偏，应复核压轴考点`;
    }
  }
  return '';
}

export const NEON_AUDIT_CSV_HEADERS = Object.freeze([
  'id',
  '学科',
  '题号',
  '书名',
  '页码',
  '采纳状态',
  '问题原因',
  '修改前字段',
  '建议修改后字段',
  '拦截原因',
  '审校时间',
]);

const REVISION_FIELD_SET = new Set(BANK_OVERLAY_FIELDS);
const SLEEP = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* -------------------------------------------------------------------------- */
/* CLI 参数解析                                                                */
/* -------------------------------------------------------------------------- */

export function parseCliArgs(argv = []) {
  const opts = {
    apply: false,
    dryRun: false,
    help: false,
    subject: 'all',
    limit: null,
    batchSize: DEFAULT_BATCH_SIZE,
    model: null,
  };
  const args = Array.from(argv || []);
  const nextVal = (i, flag) => {
    const v = args[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`参数 ${flag} 缺少取值`);
    return v;
  };
  for (let i = 0; i < args.length; i++) {
    const raw = String(args[i] ?? '').trim();
    if (!raw) continue;
    if (raw === '--apply') {
      opts.apply = true;
    } else if (raw === '--dry-run') {
      opts.dryRun = true;
    } else if (raw === '--help' || raw === '-h') {
      opts.help = true;
    } else if (raw === '--subject' || raw.startsWith('--subject=')) {
      const val = raw.includes('=') ? raw.slice(raw.indexOf('=') + 1) : nextVal(i++, '--subject');
      const s = String(val || '').trim().toLowerCase();
      if (!['all', 'physics', 'math'].includes(s)) throw new Error(`--subject 仅支持 all / physics / math，收到「${val}」`);
      opts.subject = s;
    } else if (raw === '--limit' || raw.startsWith('--limit=')) {
      const val = raw.includes('=') ? raw.slice(raw.indexOf('=') + 1) : nextVal(i++, '--limit');
      const n = Number(val);
      if (!Number.isInteger(n) || n <= 0) throw new Error(`--limit 必须为正整数，收到「${val}」`);
      opts.limit = n;
    } else if (raw === '--batch-size' || raw.startsWith('--batch-size=')) {
      const val = raw.includes('=') ? raw.slice(raw.indexOf('=') + 1) : nextVal(i++, '--batch-size');
      const n = Number(val);
      if (!Number.isInteger(n) || n <= 0) throw new Error(`--batch-size 必须为正整数，收到「${val}」`);
      opts.batchSize = n;
    } else if (raw === '--model' || raw.startsWith('--model=')) {
      const val = raw.includes('=') ? raw.slice(raw.indexOf('=') + 1) : nextVal(i++, '--model');
      opts.model = String(val || '').trim();
    } else {
      throw new Error(`未知参数：${raw}（使用 --help 查看用法）`);
    }
  }
  return opts;
}

export function buildHelpText() {
  return `题库标签独立质检脚本（Gemini 4 Neon · 省流差异化质检 · 先审后改）

用法：
  node scripts/audit-bank-tags.mjs [选项]

选项：
  --apply              确认报告后，将 data/tag-upgrade/neon_fixes.json 合并写入覆盖层与 upgrade_audit.csv
  --dry-run            0 费用预检（只统计待审题数、批次数与提示词大小，不发请求、不写文件）
  --subject <all|physics|math>   限定学科，默认 all
  --limit <N>          本次最多质检 N 道待审题（默认全部待审题）
  --batch-size <N>     每批题数，默认 ${DEFAULT_BATCH_SIZE}
  --model <modelId>    默认读取前端 MODEL_PRESETS 中 Gemini 4 Neon 的真实模型 ID（${NEON_MODEL_ID}）
  --help, -h           显示本帮助

产物（默认模式，不修改覆盖层）：
  data/tag-upgrade/neon_audit_progress.jsonl  断点续检进度（每批实时追加）
  data/tag-upgrade/neon_audit_report.csv      UTF-8 BOM 审校对照表（题号/问题原因/修改前/建议修改后）
  data/tag-upgrade/neon_fixes.json            经封闭词典校验的修订包（待 --apply）

环境变量 / 本地配置：
  GEMINI_API_KEY（读取 .env.local / .env）
  HTTPS_PROXY / HTTP_PROXY（网络统一走 curl.exe --http1.1，失败按 2s/4s/6s 重试最多 3 次）
  GEMINI_MODEL（可选覆盖默认 ${NEON_MODEL_ID}）
`;
}

/* -------------------------------------------------------------------------- */
/* 数据读取与当前标签归一化                                                    */
/* -------------------------------------------------------------------------- */

export function readJsonlRecords(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  const content = fs.readFileSync(filePath, 'utf8');
  const out = [];
  for (const line of content.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try {
      const obj = JSON.parse(t);
      if (obj && typeof obj === 'object') out.push(obj);
    } catch {
      // 容错跳过损坏行
    }
  }
  return out;
}

export function readOverlayJson(overlayPath = DEFAULT_OVERLAY_PATH) {
  if (!overlayPath || !fs.existsSync(overlayPath)) {
    return { schemaVersion: 'v2', readOnly: true, entries: {}, _meta: { upgradedCount: 0 } };
  }
  const data = JSON.parse(fs.readFileSync(overlayPath, 'utf8'));
  if (!data || typeof data !== 'object') throw new Error(`覆盖层文件格式异常：${overlayPath}`);
  if (!data.entries || typeof data.entries !== 'object') data.entries = {};
  return data;
}

/** 将「覆盖层当前值」与「原库 fingerprint」合成审核用 10 项当前标签（越界 supportModels 自动过滤）。 */
export function buildCurrentTags(item, entry = {}) {
  const e = entry && typeof entry === 'object' ? entry : {};
  const fp = item?.fingerprint && typeof item.fingerprint === 'object' ? item.fingerprint : {};
  const subject = item?.subject === 'math' ? 'math' : 'physics';
  const rawSupports = Array.isArray(e.supportModels) ? e.supportModels : Array.isArray(fp.supportModels) ? fp.supportModels : [];
  const supportModels = rawSupports.filter((s) => isClosedTag(subject, 'supportModels', s));
  const skeleton = e.skeleton || (isDegenerateSkeleton(fp.skeleton) ? '' : String(fp.skeleton || '').trim());
  const pickArray = (a, b) => (Array.isArray(a) ? [...a] : Array.isArray(b) ? [...b] : []);
  return {
    topicDomain: String(e.topicDomain || item?.topicDomain || fp.topicDomain || '').trim(),
    leadModel: String(e.leadModel || fp.leadModel || '').trim(),
    supportModels,
    tools: pickArray(e.tools, fp.tools),
    knowledgePoints: pickArray(e.knowledgePoints, fp.knowledgePoints),
    pitfalls: pickArray(e.pitfalls, fp.pitfalls),
    triggerSignals: pickArray(e.triggerSignals, fp.triggerSignals),
    difficulty: Number.isFinite(Number(e.difficulty)) ? Number(e.difficulty) : Number.isFinite(Number(fp.difficulty)) ? Number(fp.difficulty) : 3,
    skeleton: String(skeleton || '').trim(),
    examOrigin: String(e.examOrigin || fp.examOrigin || '').trim(),
  };
}

export function loadAuditQueue({ bankPath = DEFAULT_BANK_PATH, overlayPath = DEFAULT_OVERLAY_PATH, subject = 'all' } = {}) {
  const allItems = loadBankItems(bankPath);
  const overlay = readOverlayJson(overlayPath);
  const queue = [];
  for (const item of allItems) {
    if (subject !== 'all' && item.subject !== subject) continue;
    queue.push({
      item,
      currentTags: buildCurrentTags(item, overlay.entries[item.id]),
    });
  }
  return { allItems, overlay, queue };
}

export function collectAuditedIds(progressRecords = []) {
  const done = new Set();
  for (const rec of progressRecords) {
    if (!rec || rec.ok !== true) continue;
    if (Array.isArray(rec.ids)) for (const id of rec.ids) done.add(String(id));
    if (Array.isArray(rec.results)) for (const r of rec.results) if (r && r.id) done.add(String(r.id));
  }
  return done;
}

/* -------------------------------------------------------------------------- */
/* 质检提示词（消费导向：只返回有问题题目）                                     */
/* -------------------------------------------------------------------------- */

function clipText(val, maxLen) {
  const s = String(val ?? '').trim();
  if (s.length <= maxLen) return s;
  return s.slice(0, maxLen) + '…（后文略）';
}

function formatDictionaryLines(dict) {
  const topicLines = (dict?.topics || []).map((t) => `  - ${t.name}：${(t.leadModels || []).join('、')}`).join('\n');
  return `${topicLines}\n  配角接口 supportModels 允许值：${(dict?.supportModels || []).join(' | ')}`;
}

export function buildAuditPrompt(batch = []) {
  const physics = getSubjectDictionary('physics');
  const math = getSubjectDictionary('math');
  const itemsPayload = batch.map(({ item, currentTags }) => ({
    id: item.id,
    subject: item.subject,
    questionNo: item.questionNo || item.qKey,
    bookName: item.bookName,
    printedPage: item.printedPage,
    stem: clipText(item.stem, 1500),
    analysis: clipText(item.analysis, 2200),
    currentTags,
  }));

  return `你是高中物理/数学教研质检员。下面给出 ${batch.length} 道题目的题干、原解析与当前标签（已升级版本），请严格按 5 项指标逐题复核，只挑出「确有问题、需要修订」的题目。

【5 项质检指标】
a) topicDomain 与 leadModel 是否贴合物理/数学本质（是否主角选错、主次颠倒）；
b) difficulty（1~5 星）是否虚高或偏低；
c) skeleton（去壳骨架）是否写清具体物理过程或代数变形动作（是否退化/仅写章节套话）；
d) pitfalls（易错坑点）与 triggerSignals（触发信号）是否直击本题特有雷区与破题题眼；
e) 全文是否出现生造大学学术黑话（如「尾和上界估值」「上界估值」「逐项累加」「下界放缩」「分配上下界」「反代消参」等）或禁词；必须为高中一线教学能一眼看懂的平实大白话。

【封闭词典（硬约束，逐字精确匹配，严禁自造）】
1. 物理 topicDomain → 允许的 leadModel：
${formatDictionaryLines(physics)}
2. 数学 topicDomain → 允许的 leadModel：
${formatDictionaryLines(math)}
3. difficulty 必须为 1~5 整数。
4. 全局禁用敷衍词（任何字段严禁出现）：${BANNED_FAULT_WORDS.join('、')}。
5. 物理 pitfalls / triggerSignals 另禁用泛词：${PHYSICS_BANNED_VAGUE_FIRST_BLADES.join('、')}（且不得写「第X章…」章节名）。
6. 数学所有字段另禁用马后炮词：${MATH_BANNED_HINDSIGHT_WORDS.join('、')}。
7. skeleton 必须 18~70 字、纯去壳骨架（禁页码/HTML 注释/书名泄漏）；数组字段均须非空字符串数组。
8. 若仅措辞可更漂亮但无实质问题，不要输出，避免打扰。

【输出要求（极省流，必须遵守）】
- 只输出「存在问题、需要修订」的题目；合格题目直接跳过不要输出；如果全部合格，只返回 []。
- 每题输出：{"id":"题目id","reasons":["指标代号+具体问题，每条≤40字"],"revised":{仅写需要修改的字段，未改字段不要重复输出}}。
- revised 可包含字段：difficulty、topicDomain、leadModel、supportModels、tools、knowledgePoints、pitfalls、triggerSignals、skeleton、examOrigin。
- revised 必须遵守封闭词典与大白话要求；skeleton 18~70 字；数组字段至少 1 条。
- 只输出严格合法 JSON 数组，不要 Markdown 代码块，不要额外解释。

示例（仅示意格式）：
[{"id":"PHY-xxx","reasons":["c) 骨架只写章节名无过程动作"],"revised":{"skeleton":"物体沿倾角α斜面下滑，摩擦因数0.5，求滑到底端速度与时间。","difficulty":2}}]

【待质检题目数据】
${JSON.stringify(itemsPayload, null, 2)}`;
}

export function parseNeonAuditResponse(rawText) {
  const text = typeof rawText === 'string' ? rawText : JSON.stringify(rawText ?? '');
  if (!text.trim()) return { ok: false, entries: [], error: 'Neon 返回空内容' };
  const parsed = parseTolerantJson(text, { expect: 'array', label: 'Neon 质检 JSON 数组' });
  if (parsed.ok && Array.isArray(parsed.data)) return { ok: true, entries: parsed.data };
  if (parsed.ok && parsed.data && typeof parsed.data === 'object') {
    const list = parsed.data.items || parsed.data.fixes || parsed.data.results || parsed.data.questions;
    if (Array.isArray(list)) return { ok: true, entries: list };
  }
  return { ok: false, entries: [], error: parsed.error || '无法解析 Neon 返回的 JSON 数组' };
}

/* -------------------------------------------------------------------------- */
/* 封闭词典校验：只有 0 越界、0 禁词、0 黑话才采纳                               */
/* -------------------------------------------------------------------------- */

export function makeBeforeSnapshot(currentTags = {}, proposed = {}) {
  const before = {};
  if (!proposed || typeof proposed !== 'object' || Array.isArray(proposed)) return before;
  for (const key of Object.keys(proposed)) {
    if (REVISION_FIELD_SET.has(key)) before[key] = currentTags[key];
  }
  return before;
}

/**
 * 校验 Neon 返回的局部修订 patch。
 * 返回 { ok, patch(清洗后仅含合规字段), before, invalidReasons }。
 */
export function validateNeonPatch(item, currentTags = {}, proposedPatch = {}) {
  const subject = item?.subject === 'math' ? 'math' : 'physics';
  const dict = getSubjectDictionary(subject);
  const invalidReasons = [];
  const patch = {};
  const before = {};

  if (!proposedPatch || typeof proposedPatch !== 'object' || Array.isArray(proposedPatch)) {
    return { ok: false, patch: {}, before: {}, invalidReasons: ['revised 必须为对象'] };
  }
  const keys = Object.keys(proposedPatch);
  if (!keys.length) {
    return { ok: false, patch: {}, before: {}, invalidReasons: ['revised 为空，未给出任何修订字段'] };
  }
  for (const k of keys) {
    if (!REVISION_FIELD_SET.has(k)) invalidReasons.push(`越界字段「${k}」，不在 10 项覆盖层白名单内`);
  }

  const has = (k) => Object.prototype.hasOwnProperty.call(proposedPatch, k);

  // difficulty
  if (has('difficulty')) {
    const raw = proposedPatch.difficulty;
    const num = Number(raw);
    if (typeof raw === 'boolean' || raw === null || raw === '' || !Number.isInteger(num) || !DIFFICULTY_LEVELS.includes(num)) {
      invalidReasons.push(`difficulty 非法（${String(raw)}），必须为 1~5 整数`);
    } else {
      patch.difficulty = num;
      before.difficulty = currentTags.difficulty;
    }
  }

  // topicDomain / leadModel
  if (has('topicDomain')) {
    const v = String(proposedPatch.topicDomain ?? '').trim();
    if (!dict.topics.some((t) => t.name === v)) {
      invalidReasons.push(`topicDomain「${v}」不在封闭专题内`);
    } else {
      patch.topicDomain = v;
      before.topicDomain = currentTags.topicDomain;
    }
  }
  if (has('leadModel')) {
    const v = String(proposedPatch.leadModel ?? '').trim();
    if (!isClosedTag(subject, 'leadModel', v)) {
      invalidReasons.push(`leadModel「${v}」不在封闭词典内`);
    } else {
      patch.leadModel = v;
      before.leadModel = currentTags.leadModel;
    }
  }
  if (has('topicDomain') || has('leadModel')) {
    const topicName = patch.topicDomain !== undefined ? patch.topicDomain : currentTags.topicDomain;
    const lead = patch.leadModel !== undefined ? patch.leadModel : currentTags.leadModel;
    const topicObj = dict.topics.find((t) => t.name === topicName);
    if (!topicObj || !(topicObj.leadModels || []).includes(lead)) {
      invalidReasons.push(`topicDomain「${topicName}」与 leadModel「${lead}」不配对`);
    }
    // 关键词误触复核：检测 leadModel 与题干信号冲突（如「碰撞」但题干为追及/不相撞）
    const finalLead = patch.leadModel !== undefined ? patch.leadModel : String(currentTags.leadModel || '');
    const misclass = detectKeywordMisclassification(item, finalLead, item?.stem || item?.fingerprint?.stem || '');
    if (misclass) {
      invalidReasons.push(`关键词误触复核：${misclass}`);
    }
  }

  // supportModels
  if (has('supportModels')) {
    const raw = proposedPatch.supportModels;
    if (!Array.isArray(raw)) {
      invalidReasons.push('supportModels 必须为字符串数组');
    } else {
      const clean = [];
      let bad = false;
      for (const s of raw) {
        const str = typeof s === 'string' ? s.trim() : '';
        if (!str || !isClosedTag(subject, 'supportModels', str)) {
          invalidReasons.push(`supportModels 含越界标签「${String(s)}」`);
          bad = true;
        } else {
          clean.push(str);
        }
      }
      if (!bad) {
        // 自动剔除与 leadModel 相同的重复项（配角不允许与主角同名）
        const lead = String(patch.leadModel !== undefined ? patch.leadModel : (currentTags.leadModel || ''));
        const deduped = [...new Set(clean)].filter((s) => s !== lead);
        patch.supportModels = deduped;
        before.supportModels = currentTags.supportModels;
      }
    }
  }

  // tools / knowledgePoints / pitfalls / triggerSignals
  for (const key of ['tools', 'knowledgePoints', 'pitfalls', 'triggerSignals']) {
    if (!has(key)) continue;
    const raw = proposedPatch[key];
    if (!Array.isArray(raw) || raw.length === 0) {
      invalidReasons.push(`${key} 必须为非空字符串数组`);
      continue;
    }
    const clean = [];
    let bad = false;
    for (const entryRaw of raw) {
      if (typeof entryRaw !== 'string') {
        invalidReasons.push(`${key} 含非字符串项`);
        bad = true;
        continue;
      }
      const entry = entryRaw.trim();
      if (!entry) {
        invalidReasons.push(`${key} 含空白项`);
        bad = true;
        continue;
      }
      const banned = findBannedFaultWord(entry);
      if (banned) {
        invalidReasons.push(`${key} 含禁词「${banned}」：${entry}`);
        bad = true;
        continue;
      }
      if (subject === 'math') {
        const h = findMathHindsightWord(entry);
        if (h) {
          invalidReasons.push(`${key} 含数学马后炮词「${h}」：${entry}`);
          bad = true;
          continue;
        }
      }
      if (subject === 'physics' && (key === 'pitfalls' || key === 'triggerSignals')) {
        if (isVaguePhysicsFirstBlade(entry)) {
          invalidReasons.push(`${key} 含物理泛词/浅层信号：${entry}`);
          bad = true;
          continue;
        }
      }
      const jargon = findPlainLanguageJargon(entry);
      if (jargon) {
        invalidReasons.push(`${key} 含生硬学术黑话「${jargon}」：${entry}`);
        bad = true;
        continue;
      }
      const bannedJargon = findBannedJargon(entry);
      if (bannedJargon) {
        invalidReasons.push(`${key} 含超纲黑话/错字「${bannedJargon}」：${entry}`);
        bad = true;
        continue;
      }
      // 自动清洗 Markdown 表格符与多余换行（清洗后若仍含黑话则继续拦截）
      const cleanedEntry = cleanMarkdownNoise(entry);
      if (cleanedEntry !== entry) {
        const cleanedJargon = findBannedJargon(cleanedEntry);
        if (cleanedJargon) {
          invalidReasons.push(`${key} 清洗后仍含超纲黑话「${cleanedJargon}」：${cleanedEntry}`);
          bad = true;
          continue;
        }
      }
      clean.push(cleanedEntry);
    }
    if (!bad) {
      patch[key] = clean;
      before[key] = currentTags[key];
    }
  }

  // skeleton
  if (has('skeleton')) {
    const sk = String(proposedPatch.skeleton ?? '').trim();
    let bad = false;
    if (isDegenerateSkeleton(sk)) {
      invalidReasons.push('skeleton 为空或退化为页码注释');
      bad = true;
    } else if (sk.length < 18 || sk.length > 70) {
      invalidReasons.push(`skeleton 长度 ${sk.length} 不在 18~70 字`);
      bad = true;
    } else if (/<!--[\s\S]*?-->|第\s*\d+\s*页/.test(sk)) {
      invalidReasons.push('skeleton 含页码/HTML 注释');
      bad = true;
    } else {
      const bookShort = String(item?.bookName || '').split(/[（(·]/)[0].trim();
      if (bookShort && bookShort.length >= 4 && sk.includes(bookShort)) {
        invalidReasons.push(`skeleton 泄漏书名「${bookShort}」`);
        bad = true;
      } else {
        const banned = findBannedFaultWord(sk);
        if (banned) {
          invalidReasons.push(`skeleton 含禁词「${banned}」`);
          bad = true;
        }
        if (subject === 'math') {
          const h = findMathHindsightWord(sk);
          if (h) {
            invalidReasons.push(`skeleton 含数学马后炮词「${h}」`);
            bad = true;
          }
        }
        const jargon = findPlainLanguageJargon(sk);
        if (jargon) {
          invalidReasons.push(`skeleton 含生硬学术黑话「${jargon}」`);
          bad = true;
        }
        const bannedJargon = findBannedJargon(sk);
        if (bannedJargon) {
          invalidReasons.push(`skeleton 含超纲黑话/错字「${bannedJargon}」`);
          bad = true;
        }
      }
    }
    if (!bad) {
      patch.skeleton = sk;
      before.skeleton = currentTags.skeleton;
    }
  }

  // examOrigin
  if (has('examOrigin')) {
    const v = String(proposedPatch.examOrigin ?? '').trim();
    const banned = findBannedFaultWord(v);
    const jargon = findPlainLanguageJargon(v);
    if (banned) invalidReasons.push(`examOrigin 含禁词「${banned}」`);
    else if (jargon) invalidReasons.push(`examOrigin 含生硬学术黑话「${jargon}」`);
    else {
      patch.examOrigin = v;
      before.examOrigin = currentTags.examOrigin;
    }
  }

  // 第二道闸门：复用既有升级脚本的全字段校验（封闭词典/禁词/骨架退化）
  if (!invalidReasons.length) {
    const candidate = { ...currentTags, ...patch };
    const res = validateAndSanitizeResult(item, { id: item?.id, ...candidate });
    if (!res.ok) {
      for (const r of res.retryReasons) invalidReasons.push(`二次校验：${r}`);
    } else if (res.warnings.length) {
      for (const w of res.warnings) invalidReasons.push(`二次校验告警：${w}`);
    }
  }

  const ok = invalidReasons.length === 0 && Object.keys(patch).length > 0;
  return {
    ok,
    patch: ok ? patch : {},
    before,
    invalidReasons,
  };
}

/* -------------------------------------------------------------------------- */
/* 网络层：curl.exe --http1.1 + 2s/4s/6s 自动重试                              */
/* -------------------------------------------------------------------------- */

function runCurlOnce(targetUrl, { headers = {}, bodyText = '', timeoutMs = 180000, httpsProxy = '', curlBin = '' } = {}) {
  return new Promise((resolve, reject) => {
    const bin = curlBin || (process.platform === 'win32' ? 'curl.exe' : 'curl');
    const args = ['-sS', '--http1.1'];
    if (httpsProxy) args.push('-x', httpsProxy, '--noproxy', '');
    else args.push('--noproxy', '*');
    args.push('-X', 'POST');
    for (const [k, v] of Object.entries(headers || {})) {
      if (v !== undefined && v !== null) args.push('-H', `${k}: ${v}`);
    }
    args.push(
      '--connect-timeout', '20',
      '--max-time', String(Math.max(1, Math.ceil(timeoutMs / 1000))),
      '--data-binary', '@-',
      '-w', `${CURL_STATUS_MARKER}%{http_code}`,
      targetUrl
    );

    let child;
    try {
      child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      const e = new Error(`curl 启动失败：${err?.message || err}`);
      e.retryable = true;
      reject(e);
      return;
    }

    const stdout = [];
    const stderr = [];
    let settled = false;
    child.stdout.on('data', (c) => stdout.push(c));
    child.stderr.on('data', (c) => stderr.push(c));
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      const e = new Error(`curl 启动失败：${err?.message || err}`);
      e.retryable = true;
      reject(e);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      const out = Buffer.concat(stdout).toString('utf8');
      const errText = Buffer.concat(stderr).toString('utf8').trim();
      const idx = out.lastIndexOf(CURL_STATUS_MARKER);
      const status = idx >= 0 ? Number(out.slice(idx + CURL_STATUS_MARKER.length).trim()) || 0 : 0;
      const rawBody = idx >= 0 ? out.slice(0, idx) : out;
      if (code !== 0) {
        const e = new Error(`curl 请求失败（退出码 ${code}）：${errText || '连接断开或超时'}`);
        e.retryable = true;
        e.status = status;
        reject(e);
        return;
      }
      resolve({ status, rawBody });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(bodyText, 'utf8');
  });
}

function summarizeHttpError(status, rawBody = '') {
  let detail = '';
  try {
    const parsed = JSON.parse(rawBody);
    detail = parsed?.error?.message || parsed?.message || '';
  } catch {
    detail = String(rawBody || '').slice(0, 200);
  }
  return `Neon API 返回错误（HTTP ${status}）${detail ? `：${detail}` : ''}`;
}

/**
 * 统一 POST 入口：所有 HTTPS 请求一律通过 curl.exe --http1.1 发出；
 * 遇到断连/超时或 429/502/503/504 时，按 retryDelays（默认 2s/4s/6s）自动重试最多 3 次。
 */
export async function postJsonViaCurlHttp11(targetUrl, opts = {}) {
  const {
    retryDelays = DEFAULT_RETRY_DELAYS_MS,
    log = () => {},
    sleepFn = SLEEP,
  } = opts;
  const delays = Array.isArray(retryDelays) ? retryDelays : DEFAULT_RETRY_DELAYS_MS;
  const maxAttempts = delays.length + 1;
  let lastErr = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let outcome = null;
    try {
      outcome = await runCurlOnce(targetUrl, opts);
    } catch (err) {
      lastErr = err;
    }

    if (outcome) {
      const { status, rawBody } = outcome;
      if (status >= 200 && status < 300) {
        return { ok: true, status, rawBody, attempts: attempt };
      }
      const err = new Error(summarizeHttpError(status, rawBody));
      err.status = status;
      err.rawBody = rawBody;
      if (!RETRYABLE_HTTP_SET.has(status)) throw err;
      lastErr = err;
    }

    if (attempt <= delays.length) {
      const delay = Math.max(0, Number(delays[attempt - 1]) || 0);
      log(`[neon-audit] 第 ${attempt} 次请求失败（${lastErr?.message || '未知错误'}），${delay}ms 后重试（最多 ${delays.length} 次）`);
      if (delay > 0) await sleepFn(delay);
    }
  }
  throw new Error(`Neon 请求连续失败 ${maxAttempts} 次：${lastErr?.message || '未知错误'}`);
}

export async function callNeonAuditApi(promptText, cfg = {}, opts = {}) {
  if (!cfg.apiKey) {
    throw new Error('未检测到 GEMINI_API_KEY：请在项目根目录 .env.local 或环境变量中配置（复用前端同一密钥）。');
  }
  const {
    timeoutMs = 180000,
    retryDelays = DEFAULT_RETRY_DELAYS_MS,
    log = () => {},
    sleepFn = SLEEP,
    postFn = postJsonViaCurlHttp11,
  } = opts;
  const endpoint = buildGeminiEndpoint({
    apiKey: cfg.apiKey,
    baseUrl: cfg.baseUrl,
    model: cfg.model || NEON_MODEL_ID,
  });
  const bodyText = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: promptText }] }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
    },
  });
  const res = await postFn(endpoint.url, {
    headers: endpoint.headers,
    bodyText,
    timeoutMs,
    httpsProxy: cfg.httpsProxy || '',
    retryDelays,
    log,
    sleepFn,
  });
  let data = {};
  try {
    data = res.rawBody ? JSON.parse(res.rawBody) : {};
  } catch {
    data = {};
  }
  if (!res.ok) {
    throw new Error(summarizeHttpError(res.status, res.rawBody));
  }
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || '').join('');
  if (!text.trim()) {
    const reason = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason || '空响应';
    throw new Error(`Neon 返回空内容（${reason}）`);
  }
  return { text, attempts: res.attempts || 1, status: res.status };
}

/* -------------------------------------------------------------------------- */
/* 单批结果处理、进度与报告构建                                                */
/* -------------------------------------------------------------------------- */

export function normalizeReasons(raw) {
  if (Array.isArray(raw)) return raw.map((x) => String(x ?? '').trim()).filter(Boolean);
  if (typeof raw === 'string') {
    const s = raw.trim();
    return s ? [s] : [];
  }
  return [];
}

/** 处理一批质检结果：未返回=合格；返回的逐条硬校验，0 越界才采纳。 */
export function processAuditBatchResults(batch = [], parsedEntries = []) {
  const entriesById = new Map();
  for (const entry of Array.isArray(parsedEntries) ? parsedEntries : []) {
    if (entry && typeof entry === 'object' && entry.id) {
      entriesById.set(String(entry.id).trim(), entry);
    }
  }
  const results = [];
  for (const { item, currentTags } of batch) {
    const entry = entriesById.get(String(item.id));
    if (!entry) {
      results.push({ id: item.id, status: 'pass' });
      continue;
    }
    const reasons = normalizeReasons(entry.reasons ?? entry.reason ?? entry.issues);
    const proposed = entry.revised ?? entry.patch ?? entry.after ?? null;
    const snapshotBefore = makeBeforeSnapshot(currentTags, proposed);
    if (!reasons.length) reasons.push('Neon 标记存在问题但未给出原因');
    if (!proposed || typeof proposed !== 'object' || Array.isArray(proposed)) {
      results.push({
        id: item.id,
        status: 'rejected',
        reasons,
        before: snapshotBefore,
        proposed: proposed ?? null,
        invalidReasons: ['缺少 revised 修订对象'],
      });
      continue;
    }
    const verdict = validateNeonPatch(item, currentTags, proposed);
    if (verdict.ok) {
      results.push({
        id: item.id,
        status: 'fixed',
        reasons,
        before: verdict.before,
        patch: verdict.patch,
      });
    } else {
      results.push({
        id: item.id,
        status: 'rejected',
        reasons,
        before: verdict.before && Object.keys(verdict.before).length ? verdict.before : snapshotBefore,
        proposed,
        invalidReasons: verdict.invalidReasons,
      });
    }
  }
  const stats = {
    pass: results.filter((r) => r.status === 'pass').length,
    fixed: results.filter((r) => r.status === 'fixed').length,
    rejected: results.filter((r) => r.status === 'rejected').length,
  };
  return { results, stats };
}

export function buildFixesPayload(progressRecords = [], itemsById = new Map(), meta = {}) {
  const byId = new Map();
  for (const rec of progressRecords) {
    if (!rec || rec.ok !== true || !Array.isArray(rec.results)) continue;
    for (const r of rec.results) {
      if (!r || r.status !== 'fixed' || !r.patch || typeof r.patch !== 'object' || !Object.keys(r.patch).length) continue;
      const item = itemsById.get(r.id) || {};
      byId.set(r.id, {
        id: r.id,
        subject: item.subject || '',
        questionNo: item.questionNo || '',
        bookName: item.bookName || '',
        printedPage: item.printedPage ?? '',
        reasons: Array.isArray(r.reasons) ? r.reasons : [],
        before: r.before || {},
        patch: r.patch,
        auditedAt: rec.auditedAt || rec.at || '',
        model: rec.model || meta.model || '',
      });
    }
  }
  const fixes = [...byId.values()];
  return {
    schemaVersion: 'v1',
    note: '由 scripts/audit-bank-tags.mjs 生成的待确认修订包；确认报告无误后执行 --apply 才会合并写入覆盖层与 upgrade_audit.csv。',
    model: meta.model || '',
    generatedAt: meta.generatedAt || new Date().toISOString(),
    count: fixes.length,
    fixes,
  };
}

function subjectLabel(subject) {
  if (subject === 'physics') return '物理';
  if (subject === 'math') return '数学';
  return String(subject || '');
}

export function buildNeonReportCsv(progressRecords = [], itemsById = new Map()) {
  const rows = [NEON_AUDIT_CSV_HEADERS.map(escapeCsvCell).join(',')];
  for (const rec of progressRecords) {
    if (!rec || rec.ok !== true || !Array.isArray(rec.results)) continue;
    for (const r of rec.results) {
      if (!r || (r.status !== 'fixed' && r.status !== 'rejected')) continue;
      const item = itemsById.get(r.id) || {};
      const cells = [
        r.id,
        subjectLabel(item.subject),
        item.questionNo || '',
        item.bookName || '',
        item.printedPage ?? '',
        r.status === 'fixed' ? '已采纳（0越界）' : '已拦截（未采纳）',
        (r.reasons || []).join('；'),
        JSON.stringify(r.before || {}),
        JSON.stringify(r.status === 'fixed' ? r.patch || {} : r.proposed ?? {}),
        (r.invalidReasons || []).join('；'),
        rec.auditedAt || rec.at || '',
      ];
      rows.push(cells.map(escapeCsvCell).join(','));
    }
  }
  return '\uFEFF' + rows.join('\r\n') + '\r\n';
}

export function writeNeonAuditOutputs({
  progressRecords = [],
  itemsById = new Map(),
  fixesPath = NEON_FIXES_PATH,
  reportCsvPath = NEON_AUDIT_REPORT_CSV_PATH,
  model = NEON_MODEL_ID,
  generatedAt = new Date().toISOString(),
} = {}) {
  const fixesPayload = buildFixesPayload(progressRecords, itemsById, { model, generatedAt });
  fs.mkdirSync(path.dirname(fixesPath), { recursive: true });
  fs.writeFileSync(fixesPath, JSON.stringify(fixesPayload, null, 2) + '\n', 'utf8');

  const csv = buildNeonReportCsv(progressRecords, itemsById);
  fs.mkdirSync(path.dirname(reportCsvPath), { recursive: true });
  fs.writeFileSync(reportCsvPath, csv, 'utf8');
  return { fixesPayload, csv };
}

/* -------------------------------------------------------------------------- */
/* 主流程：质检（默认，不修改覆盖层）                                           */
/* -------------------------------------------------------------------------- */

export async function runNeonAuditPipeline(opts = {}) {
  const {
    subject = 'all',
    limit = null,
    batchSize = DEFAULT_BATCH_SIZE,
    dryRun = false,
    model = null,
    rootDir = REPO_ROOT,
    env = process.env,
    bankPath = DEFAULT_BANK_PATH,
    overlayPath = DEFAULT_OVERLAY_PATH,
    progressPath = NEON_AUDIT_PROGRESS_PATH,
    reportCsvPath = NEON_AUDIT_REPORT_CSV_PATH,
    fixesPath = NEON_FIXES_PATH,
    callAi = null,
    retryDelays = DEFAULT_RETRY_DELAYS_MS,
    timeoutMs = 180000,
    log = console.log,
  } = opts;

  const { allItems, overlay, queue } = loadAuditQueue({ bankPath, overlayPath, subject });
  const itemsById = new Map(allItems.map((it) => [it.id, it]));
  const existingRecords = readJsonlRecords(progressPath);
  const doneIds = collectAuditedIds(existingRecords);

  let pending = queue.filter(({ item }) => !doneIds.has(String(item.id)));
  const remainingBefore = pending.length;
  if (Number.isInteger(limit) && limit > 0) pending = pending.slice(0, limit);

  const chunks = [];
  for (let i = 0; i < pending.length; i += batchSize) chunks.push(pending.slice(i, i + batchSize));

  const effectiveModel = String(model || env.GEMINI_MODEL || NEON_MODEL_ID).trim() || NEON_MODEL_ID;
  const totalQuestions = queue.length;
  const auditedBefore = queue.length - remainingBefore;

  log(
    `[neon-audit] 模型=${effectiveModel} | 学科=${subject} | 题库=${totalQuestions} 题 | 已审=${auditedBefore} 题 | 待审=${remainingBefore} 题 | 本次计划=${pending.length} 题（${chunks.length} 批，batchSize=${batchSize}）`
  );

  if (dryRun) {
    const previewChars = chunks[0] ? buildAuditPrompt(chunks[0]).length : 0;
    log(`[neon-audit] dry-run：不发请求、不写文件。第 1 批提示词长度约 ${previewChars} 字符。`);
    return {
      dryRun: true,
      model: effectiveModel,
      totalQuestions,
      auditedBefore,
      pendingBefore: remainingBefore,
      planned: pending.length,
      batchCount: chunks.length,
      previewChars,
    };
  }

  if (!pending.length) {
    writeNeonAuditOutputs({
      progressRecords: existingRecords,
      itemsById,
      fixesPath,
      reportCsvPath,
      model: effectiveModel,
    });
    log('[neon-audit] 全部题目均已质检，无需发起新请求；已按现有进度重导 neon_fixes.json 与报告 CSV。');
    return {
      dryRun: false,
      model: effectiveModel,
      totalQuestions,
      auditedBefore,
      pendingBefore: remainingBefore,
      processed: 0,
      batchCount: 0,
      fixed: 0,
      rejected: 0,
    };
  }

  let aiCaller = callAi;
  if (!aiCaller) {
    const cfg = resolveApiConfig({ model: effectiveModel, rootDir, env });
    if (!cfg.apiKey) {
      throw new Error('未检测到 GEMINI_API_KEY：请在项目根目录 .env.local/.env 或环境变量中设置（复用前端同一密钥）。');
    }
    const endpoint = buildGeminiEndpoint({ apiKey: cfg.apiKey, baseUrl: cfg.baseUrl, model: cfg.model });
    log(
      `[neon-audit] 接口模式=${endpoint.mode === 'vertex-express' ? 'Vertex AI Express (AQ.)' : 'Gemini Developer API'} | Base URL=${endpoint.baseUrl}${cfg.httpsProxy ? ` | 代理=${cfg.httpsProxy}` : ''} | 传输=curl.exe --http1.1`
    );
    aiCaller = async (promptText) => {
      const out = await callNeonAuditApi(promptText, cfg, { timeoutMs, retryDelays, log });
      return out.text;
    };
  }

  const records = [...existingRecords];
  let processed = 0;
  let fixedCount = 0;
  let rejectedCount = 0;

  for (let i = 0; i < chunks.length; i++) {
    const batch = chunks[i];
    const promptText = buildAuditPrompt(batch);
    const raw = await aiCaller(promptText, {
      batchIndex: i + 1,
      batchCount: chunks.length,
      ids: batch.map((b) => b.item.id),
      model: effectiveModel,
    });
    const rawText = typeof raw === 'string' ? raw : JSON.stringify(raw ?? []);
    const parsed = parseNeonAuditResponse(rawText);
    if (!parsed.ok) {
      throw new Error(`第 ${i + 1} 批 Neon 返回无法解析：${parsed.error}；原始输出前 300 字：${rawText.slice(0, 300)}`);
    }
    const { results, stats } = processAuditBatchResults(batch, parsed.entries);
    const record = {
      batch: records.length + 1,
      model: effectiveModel,
      auditedAt: new Date().toISOString(),
      ok: true,
      batchSize: batch.length,
      ids: batch.map((b) => b.item.id),
      stats,
      results,
    };
    records.push(record);
    fs.mkdirSync(path.dirname(progressPath), { recursive: true });
    fs.appendFileSync(progressPath, JSON.stringify(record) + '\n', 'utf8');

    processed += batch.length;
    fixedCount += stats.fixed;
    rejectedCount += stats.rejected;
    log(
      `[neon-audit] 批次 ${i + 1}/${chunks.length} 完成（${batch.length} 题）：合格跳过 ${stats.pass}，建议修订且已采纳 ${stats.fixed}，越界/违规被拦截 ${stats.rejected}；累计已落盘 ${records.length} 批`
    );
    if (stats.rejected > 0) {
      for (const r of results.filter((x) => x.status === 'rejected')) {
        log(`  - 拦截 ${r.id}：${(r.invalidReasons || []).join('；')}`);
      }
    }
  }

  const outputs = writeNeonAuditOutputs({
    progressRecords: records,
    itemsById,
    fixesPath,
    reportCsvPath,
    model: effectiveModel,
  });

  const auditedAfter = collectAuditedIds(records);
  const remainingAfter = queue.filter(({ item }) => !auditedAfter.has(String(item.id))).length;
  log(
    `[neon-audit] 本次质检完成：处理 ${processed} 题（采纳修订 ${fixedCount} 题，拦截 ${rejectedCount} 题）；累计已审 ${queue.length - remainingAfter} / ${queue.length}，剩余 ${remainingAfter} 题。`
  );
  log(`  1. 进度：${progressPath}`);
  log(`  2. 审校对照表：${reportCsvPath}（UTF-8 BOM，${outputs.fixesPayload.count} 条待确认修订）`);
  log(`  3. 修订包：${fixesPath}（默认不修改覆盖层；确认后执行 --apply）`);

  return {
    dryRun: false,
    model: effectiveModel,
    totalQuestions,
    auditedBefore,
    pendingBefore: remainingBefore,
    processed,
    batchCount: chunks.length,
    fixed: fixedCount,
    rejected: rejectedCount,
    remainingAfter,
    overlayUpgradedCount: overlay._meta?.upgradedCount ?? Object.keys(overlay.entries || {}).length,
    fixesCount: outputs.fixesPayload.count,
  };
}

/* -------------------------------------------------------------------------- */
/* --apply：确认报告后合并写入覆盖层、progress.jsonl 与 upgrade_audit.csv       */
/* -------------------------------------------------------------------------- */

export function applyNeonFixesToOverlay(opts = {}) {
  const {
    bankPath = DEFAULT_BANK_PATH,
    overlayPath = DEFAULT_OVERLAY_PATH,
    fixesPath = NEON_FIXES_PATH,
    upgradeProgressPath = DEFAULT_PROGRESS_PATH,
    auditCsvPath = DEFAULT_CSV_PATH,
    now = new Date(),
  } = opts;

  if (!fs.existsSync(fixesPath)) {
    throw new Error(`未找到修订包：${fixesPath}（请先运行质检脚本生成）`);
  }
  const fixesData = JSON.parse(fs.readFileSync(fixesPath, 'utf8'));
  const fixes = Array.isArray(fixesData?.fixes) ? fixesData.fixes : [];
  const allItems = loadBankItems(bankPath);
  const itemsById = new Map(allItems.map((it) => [it.id, it]));
  const overlay = readOverlayJson(overlayPath);
  const progressRecords = readJsonlRecords(upgradeProgressPath);
  const recById = new Map(progressRecords.map((r) => [String(r.id), r]));

  const applied = [];
  const skipped = [];
  const timestamp = now.toISOString();

  for (const fix of fixes) {
    if (!fix || !fix.id) {
      skipped.push({ id: '', reasons: ['缺 id'] });
      continue;
    }
    const item = itemsById.get(fix.id);
    if (!item) {
      skipped.push({ id: fix.id, reasons: ['题库中不存在该 id'] });
      continue;
    }
    const entry = overlay.entries[fix.id] && typeof overlay.entries[fix.id] === 'object' ? overlay.entries[fix.id] : {};
    const currentTags = buildCurrentTags(item, entry);
    const verdict = validateNeonPatch(item, currentTags, fix.patch || {});
    if (!verdict.ok) {
      skipped.push({ id: fix.id, reasons: verdict.invalidReasons.length ? verdict.invalidReasons : ['revision 为空'] });
      continue;
    }
    const nextEntry = { ...entry, ...verdict.patch };
    overlay.entries[fix.id] = nextEntry;

    const rec = recById.get(String(fix.id));
    if (rec) {
      rec.newTags = { ...(rec.newTags || {}), ...verdict.patch };
      rec.overlay = { ...(rec.overlay || {}), ...verdict.patch };
      rec.updatedAt = timestamp;
    }
    applied.push(fix.id);
  }

  overlay._meta = {
    ...(overlay._meta && typeof overlay._meta === 'object' ? overlay._meta : {}),
    generatedAt: timestamp,
    upgradedCount: Object.keys(overlay.entries || {}).length,
  };
  fs.mkdirSync(path.dirname(overlayPath), { recursive: true });
  fs.writeFileSync(overlayPath, JSON.stringify(overlay, null, 2) + '\n', 'utf8');

  if (progressRecords.length) {
    fs.writeFileSync(
      upgradeProgressPath,
      progressRecords.map((r) => JSON.stringify(r)).join('\n') + '\n',
      'utf8'
    );
    writeAuditCsv(progressRecords, auditCsvPath);
  }

  return {
    applied,
    skipped,
    overlayPath,
    upgradeProgressPath,
    auditCsvPath,
    overlayCount: Object.keys(overlay.entries || {}).length,
    totalFixes: fixes.length,
  };
}

/* -------------------------------------------------------------------------- */
/* CLI 入口                                                                    */
/* -------------------------------------------------------------------------- */

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    if (opts.help) {
      console.log(buildHelpText());
      process.exit(0);
    }
    if (opts.apply) {
      const res = applyNeonFixesToOverlay();
      console.log(
        `[neon-audit] --apply 完成：采纳修订 ${res.applied.length} 题，跳过 ${res.skipped.length} 题；覆盖层条目 ${res.overlayCount}。`
      );
      for (const s of res.skipped) console.log(`  - 跳过 ${s.id}：${s.reasons.join('；')}`);
      console.log(`  已更新：${res.overlayPath}`);
      console.log(`  已重导：${res.upgradeProgressPath} 与 ${res.auditCsvPath}`);
      process.exit(0);
    }
    const summary = await runNeonAuditPipeline({
      subject: opts.subject,
      limit: opts.limit,
      batchSize: opts.batchSize,
      dryRun: opts.dryRun,
      model: opts.model,
    });
    if (summary.dryRun) process.exit(0);
    process.exit(0);
  } catch (err) {
    console.error(`[neon-audit] 错误：${err?.message || err}`);
    process.exit(1);
  }
}
