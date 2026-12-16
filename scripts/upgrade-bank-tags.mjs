#!/usr/bin/env node
/**
 * 现有 687 题后台题库批量标签升级脚本（纯 Node.js ESM，零重型第三方依赖）
 * ---------------------------------------------------------------------------
 * 【严格红线】
 * - 严禁修改 assets/bank/full_md_books.json、614 张 .webp 原图与 src/core/merge.js；
 * - 所有升级结果仅写入外置只读覆盖层（assets/bank/bank_taxonomy_overlay.json，与 reserve-bank.js 对接）
 *   及审校对照表（data/tag-upgrade/upgrade_audit.csv）与断点进度（data/tag-upgrade/progress.jsonl）。
 *
 * 用法示例：
 *   node scripts/upgrade-bank-tags.mjs --dry-run
 *   node scripts/upgrade-bank-tags.mjs --subject physics --limit 10 --batch-size 5
 *   node scripts/upgrade-bank-tags.mjs --subject all --only-weak --batch-size 8
 */
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  DICTIONARY_VERSION,
  DIFFICULTY_SCALE,
  BANK_OVERLAY_FIELDS,
  PHYSICS,
  MATH,
  getSubjectDictionary,
  isClosedTag,
  BANNED_FAULT_WORDS,
  findBannedFaultWord,
  PHYSICS_BANNED_VAGUE_FIRST_BLADES,
  isVaguePhysicsFirstBlade,
  MATH_BANNED_HINDSIGHT_WORDS,
  findMathHindsightWord,
} from '../src/core/taxonomy-dictionary.js';

import {
  TAXONOMY_OVERLAY_URLS,
  isDegenerateSkeleton,
  buildStemIndex,
  normalizeReserveItem,
  parseQuestionKey,
  inferTopicDomainFromDictionary,
} from '../src/core/reserve-bank.js';

import { parseTolerantJson } from '../src/core/safe-json.js';
import { DEFAULT_BASE_URL } from '../src/core/settings.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');

export const DEFAULT_BANK_PATH = path.join(REPO_ROOT, 'assets/bank/full_md_books.json');
export const DEFAULT_OVERLAY_PATH = path.join(
  REPO_ROOT,
  String(TAXONOMY_OVERLAY_URLS[0] || 'assets/bank/bank_taxonomy_overlay.json').replace(/^\.\//, '')
);
export const DEFAULT_PROGRESS_PATH = path.join(REPO_ROOT, 'data/tag-upgrade/progress.jsonl');
export const DEFAULT_CSV_PATH = path.join(REPO_ROOT, 'data/tag-upgrade/upgrade_audit.csv');

/** 与前端 MODEL_PRESETS 同步：默认 Gemini 4 Hydrogen（快速日常 · 性价比高），可用 --model gemini-4-neon 切换。 */
export const DEFAULT_MODEL = 'gemini-4-hydrogen';

export const AUDIT_CSV_HEADERS = Object.freeze([
  'id',
  '学科',
  '书名',
  '页码',
  '题号',
  '旧星级',
  '新星级',
  '旧主角模型',
  '新主角模型',
  '大专题',
  '配角接口',
  '核心工具',
  '知识点',
  '易错坑点',
  '触发信号',
  '去壳骨架',
  '高考出处',
  '校验告警',
]);

const DIFFICULTY_MIN = Math.min(...DIFFICULTY_SCALE.map((d) => d.level));
const DIFFICULTY_MAX = Math.max(...DIFFICULTY_SCALE.map((d) => d.level));

const EMPTY_ORIGIN_PLACEHOLDERS = new Set([
  '无',
  '暂无',
  '无出处',
  '无明确出处',
  '未知',
  '不详',
  'none',
  'null',
  'n/a',
  'na',
  '-',
  '—',
]);

const CHAPTER_ONLY_RE = /^第[一二三四五六七八九十百\d]+[章节讲单元篇]/;
const PAGE_COMMENT_RE = /<!--[\s\S]*?-->|第\s*\d+\s*页/;

/* -------------------------------------------------------------------------- */
/* CLI 参数解析                                                                */
/* -------------------------------------------------------------------------- */

export function parseCliArgs(argv = []) {
  const opts = {
    subject: 'all',
    limit: null,
    batchSize: 8,
    onlyWeak: false,
    dryRun: false,
    help: false,
    model: null,
    bankPath: DEFAULT_BANK_PATH,
    progressPath: DEFAULT_PROGRESS_PATH,
    overlayPath: DEFAULT_OVERLAY_PATH,
    csvPath: DEFAULT_CSV_PATH,
  };

  const args = Array.from(argv || []);
  for (let i = 0; i < args.length; i++) {
    const raw = String(args[i] ?? '');
    if (!raw) continue;
    const eqIdx = raw.indexOf('=');
    const key = eqIdx >= 0 ? raw.slice(0, eqIdx) : raw;
    const inlineVal = eqIdx >= 0 ? raw.slice(eqIdx + 1) : null;
    const takeVal = () => (inlineVal !== null ? inlineVal : args[++i]);

    switch (key) {
      case '--subject': {
        const v = String(takeVal() ?? 'all').trim().toLowerCase();
        if (!['physics', 'math', 'all'].includes(v)) {
          throw new Error(`非法 --subject 参数「${v}」，仅支持 physics | math | all`);
        }
        opts.subject = v;
        break;
      }
      case '--limit': {
        const n = Number(takeVal());
        if (!Number.isInteger(n) || n <= 0) {
          throw new Error(`非法 --limit 参数，必须为正整数`);
        }
        opts.limit = n;
        break;
      }
      case '--batch-size': {
        const n = Number(takeVal());
        if (!Number.isInteger(n) || n <= 0) {
          throw new Error(`非法 --batch-size 参数，必须为正整数`);
        }
        opts.batchSize = Math.min(30, n);
        break;
      }
      case '--only-weak':
        opts.onlyWeak = true;
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--model':
        opts.model = String(takeVal() ?? '').trim() || null;
        break;
      case '--bank':
        opts.bankPath = path.resolve(String(takeVal() ?? DEFAULT_BANK_PATH));
        break;
      case '--progress':
        opts.progressPath = path.resolve(String(takeVal() ?? DEFAULT_PROGRESS_PATH));
        break;
      case '--overlay-out':
        opts.overlayPath = path.resolve(String(takeVal() ?? DEFAULT_OVERLAY_PATH));
        break;
      case '--csv-out':
        opts.csvPath = path.resolve(String(takeVal() ?? DEFAULT_CSV_PATH));
        break;
      case '-h':
      case '--help':
        opts.help = true;
        break;
      default:
        if (key.startsWith('-')) {
          throw new Error(`未知参数：${key}（运行 --help 查看支持的参数）`);
        }
    }
  }
  return opts;
}

function printHelp() {
  console.log(`
思彦自学 · 687 题后台题库批量标签升级脚本（外置只读覆盖层方案）

用法：
  node scripts/upgrade-bank-tags.mjs [选项]

选项：
  --subject <physics|math|all>  目标学科（默认 all）
  --limit <N>                   试跑前 N 道待处理题（如 --limit 10）
  --batch-size <N>              每批打包发送给 AI 的题数（默认 8）
  --only-weak                   仅处理缺失 knowledgePoints/pitfalls/triggerSignals 或骨架退化的条目
  --dry-run                     0 费用只读扫描 687 题缺漏体检，不调用 AI
  --model <modelId>             指定 Gemini 模型（默认读取 GEMINI_MODEL 或 ${DEFAULT_MODEL}；可传 gemini-4-neon）
  --help, -h                    打印帮助信息

环境变量 / 本地配置（非 --dry-run 时读取，支持 .env / .env.local / 环境变量）：
  GEMINI_API_KEY（自动识别 AQ. 开头 Vertex AI Express 密钥与 AIzaSy 密钥）
  HTTPS_PROXY / HTTP_PROXY（检测到代理时优先 undici ProxyAgent，未安装则调用系统 curl.exe；无代理走原生 fetch）
  GEMINI_BASE_URL（可选自定义网关，未设置时 AQ. 默认 ${VERTEX_EXPRESS_BASE_URL}，其余默认 ${DEFAULT_BASE_URL}）
  GEMINI_MODEL（默认 ${DEFAULT_MODEL}，前端 Gemini 4 Hydrogen）
`.trim());
}

/* -------------------------------------------------------------------------- */
/* 本地配置与只读题库加载                                                      */
/* -------------------------------------------------------------------------- */

export function parseDotEnvText(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const eq = s.indexOf('=');
    if (eq <= 0) continue;
    const k = s.slice(0, eq).trim();
    let v = s.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (k) out[k] = v;
  }
  return out;
}

export const VERTEX_EXPRESS_BASE_URL = 'https://aiplatform.googleapis.com';

export function isVertexExpressKey(apiKey) {
  return String(apiKey || '').trim().startsWith('AQ.');
}

/**
 * 兼容本地 .env.local / env.local.txt 中「AIzaSyAQ.」混合前缀密钥：
 * 这类密钥实际以 AQ. 开头，前面多带了 AIzaSy 前缀，网关只认去掉前缀后的值。
 * 标准 AIzaSy 密钥不受影响。
 */
export function normalizeGeminiDevKey(apiKey) {
  const key = String(apiKey || '').trim();
  return /^AIzaSyAQ\./.test(key) ? key.slice('AIzaSy'.length) : key;
}

/**
 * 根据 API Key 类型与 Base URL 构造实际请求地址与请求头：
 * - `AQ.` 开头（Google Vertex AI Express 密钥）：默认走 `https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent?key=...`
 * - `AIzaSy...` 等标准 Gemini Developer API 密钥：走 `{baseUrl}/v1beta/models/{model}:generateContent` + `x-goog-api-key` 请求头
 * - 若显式配置了自定义 `GEMINI_BASE_URL`（非默认 `generativelanguage.googleapis.com`），保留自定义代理前缀
 */
export function buildGeminiEndpoint({ apiKey, baseUrl = '', model = DEFAULT_MODEL } = {}) {
  const key = String(apiKey || '').trim();
  const mdl = String(model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const rawBase = String(baseUrl || '').trim().replace(/\/+$/, '');

  if (isVertexExpressKey(key)) {
    const effectiveBase = !rawBase || rawBase === DEFAULT_BASE_URL ? VERTEX_EXPRESS_BASE_URL : rawBase;
    const url = `${effectiveBase}/v1/publishers/google/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(key)}`;
    return {
      mode: 'vertex-express',
      baseUrl: effectiveBase,
      url,
      headers: {
        'Content-Type': 'application/json',
      },
    };
  }

  const effectiveBase = rawBase || DEFAULT_BASE_URL;
  const url = `${effectiveBase}/v1beta/models/${encodeURIComponent(mdl)}:generateContent`;
  return {
    mode: 'gemini-dev',
    baseUrl: effectiveBase,
    url,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': normalizeGeminiDevKey(key),
    },
  };
}

export function resolveApiConfig({ model = null, rootDir = REPO_ROOT, env = process.env } = {}) {
  const fileEnv = {};
  for (const rel of ['.env', '.env.local']) {
    const p = path.join(rootDir, rel);
    if (fs.existsSync(p)) {
      Object.assign(fileEnv, parseDotEnvText(fs.readFileSync(p, 'utf8')));
    }
  }
  let localJson = {};
  for (const rel of ['data/tag-upgrade/api-config.json', '.gemini.local.json']) {
    const p = path.join(rootDir, rel);
    if (fs.existsSync(p)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (parsed && typeof parsed === 'object') localJson = { ...localJson, ...parsed };
      } catch { /* ignore invalid local json */ }
    }
  }

  const mergedEnv = { ...fileEnv, ...env };
  const apiKey = String(
    mergedEnv.GEMINI_API_KEY ||
    mergedEnv.GOOGLE_API_KEY ||
    mergedEnv.AI_API_KEY ||
    mergedEnv.API_KEY ||
    localJson.apiKey ||
    ''
  ).trim();
  const explicitBaseUrl = String(
    mergedEnv.GEMINI_BASE_URL ||
    mergedEnv.GOOGLE_BASE_URL ||
    mergedEnv.API_BASE_URL ||
    localJson.baseUrl ||
    ''
  ).trim().replace(/\/+$/, '');
  const baseUrl =
    explicitBaseUrl || (isVertexExpressKey(apiKey) ? VERTEX_EXPRESS_BASE_URL : DEFAULT_BASE_URL);
  const resolvedModel = String(
    model ||
    mergedEnv.GEMINI_MODEL ||
    mergedEnv.AI_MODEL ||
    localJson.model ||
    DEFAULT_MODEL
  ).trim();
  const httpsProxy = String(
    mergedEnv.HTTPS_PROXY ||
    mergedEnv.https_proxy ||
    mergedEnv.HTTP_PROXY ||
    mergedEnv.http_proxy ||
    localJson.httpsProxy ||
    ''
  ).trim();

  return {
    apiKey,
    baseUrl,
    explicitBaseUrl,
    model: resolvedModel,
    httpsProxy,
    isVertexExpress: isVertexExpressKey(apiKey),
  };
}

/**
 * 只读加载 full_md_books.json 并通过 reserve-bank.js 的 normalizeReserveItem 归一化为统一条目列表。
 */
export function loadBankItems(bankPath = DEFAULT_BANK_PATH) {
  const books = JSON.parse(fs.readFileSync(bankPath, 'utf8'));
  const items = [];
  for (const book of Array.isArray(books) ? books : []) {
    const qMetaMap = book?.questionMeta;
    if (!qMetaMap || typeof qMetaMap !== 'object') continue;
    const keys = Object.keys(qMetaMap);
    if (!keys.length) continue;
    const stemIndex = buildStemIndex(book);
    for (const qKey of keys) {
      const qMeta = qMetaMap[qKey];
      const item = normalizeReserveItem(qKey, qMeta, book, stemIndex);
      if (!item) continue;
      const rawSkeleton = String(qMeta?.fingerprint?.skeleton || '').trim();
      const { num } = parseQuestionKey(qKey);
      item.rawSkeleton = rawSkeleton;
      item.questionNo = num;
      item.topicDomain =
        item.topicDomain ||
        inferTopicDomainFromDictionary(item.subject, item.fingerprint.leadModel, item.fingerprint.subPattern) ||
        '';
      items.push(item);
    }
  }
  return items;
}

/**
 * 判断题目是否属于 --only-weak 目标：
 * 缺失 knowledgePoints / pitfalls / triggerSignals 或 isDegenerateSkeleton 为真。
 */
export function isWeakBankItem(item) {
  const fp = item?.fingerprint || {};
  const rawSkel = item?.rawSkeleton !== undefined ? item.rawSkeleton : fp.skeleton;
  if (!Array.isArray(fp.knowledgePoints) || fp.knowledgePoints.length === 0) return true;
  if (!Array.isArray(fp.pitfalls) || fp.pitfalls.length === 0) return true;
  if (!Array.isArray(fp.triggerSignals) || fp.triggerSignals.length === 0) return true;
  if (isDegenerateSkeleton(rawSkel)) return true;
  return false;
}

export function analyzeBankStats(items = []) {
  const emptyBucket = () => ({
    total: 0,
    missingKnowledgePoints: 0,
    missingPitfalls: 0,
    missingTriggerSignals: 0,
    chapterOnlyTriggerSignals: 0,
    degenerateSkeleton: 0,
    missingExamOrigin: 0,
    nonClosedLeadModel: 0,
    nonClosedSupportModels: 0,
    weakItems: 0,
    difficultyDist: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  });

  const bySubject = { physics: emptyBucket(), math: emptyBucket(), total: emptyBucket() };

  for (const it of items) {
    const subj = it.subject === 'math' ? 'math' : 'physics';
    const buckets = [bySubject[subj], bySubject.total];
    const fp = it.fingerprint || {};
    const rawSkel = it.rawSkeleton !== undefined ? it.rawSkeleton : fp.skeleton;
    const noKp = !Array.isArray(fp.knowledgePoints) || fp.knowledgePoints.length === 0;
    const noPit = !Array.isArray(fp.pitfalls) || fp.pitfalls.length === 0;
    const noSig = !Array.isArray(fp.triggerSignals) || fp.triggerSignals.length === 0;
    const chOnlySig = !noSig && fp.triggerSignals.every((s) => CHAPTER_ONLY_RE.test(String(s || '').trim()));
    const degSkel = isDegenerateSkeleton(rawSkel);
    const noOrigin = !String(fp.examOrigin || '').trim();
    const badLead = !isClosedTag(subj, 'leadModel', fp.leadModel);
    const badSup = (fp.supportModels || []).some((s) => !isClosedTag(subj, 'supportModels', s));
    const weak = isWeakBankItem(it);
    const diff = Math.max(DIFFICULTY_MIN, Math.min(DIFFICULTY_MAX, Math.round(Number(fp.difficulty) || 3)));

    for (const b of buckets) {
      b.total++;
      if (noKp) b.missingKnowledgePoints++;
      if (noPit) b.missingPitfalls++;
      if (noSig) b.missingTriggerSignals++;
      if (chOnlySig) b.chapterOnlyTriggerSignals++;
      if (degSkel) b.degenerateSkeleton++;
      if (noOrigin) b.missingExamOrigin++;
      if (badLead) b.nonClosedLeadModel++;
      if (badSup) b.nonClosedSupportModels++;
      if (weak) b.weakItems++;
      b.difficultyDist[diff] = (b.difficultyDist[diff] || 0) + 1;
    }
  }
  return bySubject;
}

/* -------------------------------------------------------------------------- */
/* Prompt 构建（100% 动态读取 taxonomy-dictionary.js，严禁硬编码词表）          */
/* -------------------------------------------------------------------------- */

export function buildBatchTaggingPrompt(subject, batchItems = [], retryFeedbackMap = null) {
  const dict = getSubjectDictionary(subject);
  if (!dict) throw new Error(`不支持的学科：${subject}`);

  const subjectLabel = subject === 'math' ? '高中数学' : '高中物理';
  const topicLines = dict.topics
    .map((t) => `  - ${t.name}：${t.leadModels.join('、')}`)
    .join('\n');
  const leadEnum = dict.leadModels.join(' | ');
  const supportEnum = dict.supportModels.join(' | ');
  const diffLines = DIFFICULTY_SCALE
    .map((d) => `  - ${d.level}（${d.star} ${d.name}）：${d.description}`)
    .join('\n');

  const extraBannedRule =
    subject === 'physics'
      ? `4. 物理易错坑点 pitfalls 与触发信号 triggerSignals 严禁只写章节泛词（禁用泛词：${PHYSICS_BANNED_VAGUE_FIRST_BLADES.join('、')}），也严禁写「第X章…」章节标题；必须写题干里的具体可观测条件或可执行破题信号。`
      : `4. 数学所有字段严禁使用「马后炮」套话（禁用词：${MATH_BANNED_HINDSIGHT_WORDS.join('、')}），触发信号必须写题干显性式子/条件特征。`;

  const payload = batchItems.map((it) => {
    const fp = it.fingerprint || {};
    const entry = {
      id: it.id,
      subject: it.subject,
      bookName: it.bookName,
      printedPage: it.printedPage,
      questionNo: it.questionNo || it.qKey,
      source: it.source,
      stem: String(it.stem || '').slice(0, 1800),
      oldTags: {
        difficulty: fp.difficulty,
        topicDomain: it.topicDomain || fp.topicDomain || '',
        leadModel: fp.leadModel || '',
        supportModels: fp.supportModels || [],
        tools: fp.tools || [],
        knowledgePoints: fp.knowledgePoints || [],
        pitfalls: fp.pitfalls || [],
        triggerSignals: fp.triggerSignals || [],
        skeleton: isDegenerateSkeleton(it.rawSkeleton ?? fp.skeleton) ? '' : (fp.skeleton || ''),
        examOrigin: fp.examOrigin || '',
      },
    };
    if (retryFeedbackMap && retryFeedbackMap.has(it.id)) {
      entry.retryCorrectionRequired = retryFeedbackMap.get(it.id);
    }
    return entry;
  });

  const retryBanner = retryFeedbackMap
    ? `\n【纠偏重试模式】下列题目上一轮输出含越界标签或违规词，请务必根据每题的 retryCorrectionRequired 逐项修正，严格从下方封闭枚举中选取！\n`
    : '';

  return `你是${subjectLabel}教研标注专家。请为下方 ${batchItems.length} 道题完成封闭标签升级与补全。
${retryBanner}
【绝对硬约束（违反将被程序拦截）】
1. 严禁复述或改写题干正文，**仅输出合法 JSON 数组**（数组长度必须等于 ${batchItems.length}，每题按 id 一一对应，不要输出任何额外解释）。
2. 封闭词典枚举（必须逐字精确匹配，严禁自造或加前缀/连字符）：
   - topicDomain 允许的大专题及其下辖 leadModel：
${topicLines}
   - leadModel 唯一合法封闭枚举（必须精确选 1 个）：
     ${leadEnum}
   - supportModels 唯一合法封闭枚举（数组，可空，每个元素必须精确命中下表，严禁自造）：
     ${supportEnum}
3. difficulty 结构复杂度星级（必须为 ${DIFFICULTY_MIN}~${DIFFICULTY_MAX} 整数）：
${diffLines}
${extraBannedRule}
5. 全局禁用敷衍词（严禁出现在任何字段中）：${BANNED_FAULT_WORDS.join('、')}。
6. skeleton 必须是一句话去壳骨架（18~70 字，剥离生活外壳与人名，只留核心对象/条件/目标），**严禁出现 <!--第X页-->、页码、书名注释**。
7. examOrigin 仅当 source 或题干明确包含高考真题/省市联考/模拟题出处时提取（如「2024 福建优质大联考 19」「2026年天津高考数学20节选」），否则严格输出空字符串 ""，绝不编造。
8. skeleton、pitfalls、triggerSignals 三个字段必须使用**高中一线教学的平实大白话**：写清具体物理过程或代数变形动作（如「把 cos(1/k) 放大成 1−1/(2k²) 再相加」「把含参分式拆开配给 x₂ 的上界」），**严禁生造「尾和上界估值」「下界放缩」「逐项累加」「分配上下界反代消参」等晦涩的大学学术缩写词或名词堆砌**。

【六类高频缺陷防错硬规则（违反即拦截）】
A. 【压轴优先】多问解答题的 topicDomain 与 leadModel 必须由第(2)/(3)问的压轴考点决定，严禁被第(1)问「求切线/求切点」的送分点带偏。
B. 【配角宁缺毋滥】supportModels 只挂题目实际用到的辅助方法：严禁无图硬挂「图像斜率/图像面积」，严禁无极值边界硬挂「临界条件」，配角必须与主角不同名。
C. 【物理情景辨析】「恰好不相撞/追及」归「无模型题」而非「碰撞」；水平面/扶梯归「无模型题」而非「斜面滑块」；一维直线加速/静止悬浮归「静电场与电势」而非「带电粒子在电场偏转」；双极值点消参归「导数极值点偏移」而非「导数同构与指对放缩」。
D. 【骨架自洽与高中大白话】skeleton 必须写出核心变形/受力动作（禁止仅复述题干）；引入任何新字母/辅助函数（如 h(x)、H(t)）前必须先写明定义；全文严禁出现「上确界/下确界/洛必达/泰勒/超可加/角动量/麦克斯韦速率分布」及积分符号「∫」。

【每题输出 JSON Schema】
[
  {
    "id": "与输入完全一致的题目id",
    "difficulty": 3,
    "topicDomain": "合法大专题名",
    "leadModel": "合法封闭 leadModel",
    "supportModels": ["合法封闭 supportModel"],
    "tools": ["核心解题方法或定律工具（1~4条）"],
    "knowledgePoints": ["精准课标知识点（1~4条）"],
    "pitfalls": ["具体易错坑点（1~3条，禁写敷衍词，用大白话写清本题特有的临界/定义域/矢量方向陷阱）"],
    "triggerSignals": ["具体破题触发信号（1~3条，禁写泛词或章节名，用大白话写清破题第一刀的具体动作）"],
    "skeleton": "一句话去壳骨架（禁写页码/书名，用大白话写清具体物理过程或代数变形动作）",
    "examOrigin": "高考/模拟出处或空串"
  }
]

【待标注题目数据】
${JSON.stringify(payload, null, 2)}`;
}

/* -------------------------------------------------------------------------- */
/* 硬校验与纠偏闭环                                                            */
/* -------------------------------------------------------------------------- */

function toCleanStringArray(val) {
  if (Array.isArray(val)) {
    return [...new Set(val.map((x) => cleanMarkdownTableNoise(x)).filter(Boolean))];
  }
  if (typeof val === 'string') {
    const s = cleanMarkdownTableNoise(val);
    return s ? [s] : [];
  }
  return [];
}

function normalizeExamOrigin(val) {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (EMPTY_ORIGIN_PLACEHOLDERS.has(s.toLowerCase())) return '';
  return s;
}

function checkTextBannedWords(subject, fieldName, text) {
  const fault = findBannedFaultWord(text);
  if (fault) return `含全局禁词「${fault}」`;
  if (subject === 'math') {
    const hindsight = findMathHindsightWord(text);
    if (hindsight) return `含数学马后炮禁词「${hindsight}」`;
  }
  if (subject === 'physics' && (fieldName === 'triggerSignals' || fieldName === 'pitfalls')) {
    if (isVaguePhysicsFirstBlade(text)) return `含物理泛词「${text}」`;
    if (fieldName === 'triggerSignals' && CHAPTER_ONLY_RE.test(text)) {
      return `触发信号不能仅为章节名「${text}」`;
    }
  }
  // 大学超纲黑话 / 已知错字正则拦截（上确界/下确界/尾和/超可加/洛必达/泰勒/角动量/麦克斯韦速率/∫/端点心去/小车轮位移/número）
  const jargon = findBannedJargonInText(text);
  if (jargon) return `含超纲黑话或错字「${jargon}」`;
  return null;
}

/** 大学超纲黑话 / 已知错字正则（命中即拦截）。 */
export const BANNED_JARGON_REGEX = /上确界|下确界|尾和|超可加|洛必达|泰勒|角动量|麦克斯韦速率|端点心去|小车轮位移|número|∫/;

/** 返回命中的超纲黑话/错字原文，未命中返回空串。 */
export function findBannedJargonInText(text) {
  const s = String(text ?? '');
  if (!s) return '';
  const m = s.match(BANNED_JARGON_REGEX);
  return m ? m[0] : '';
}

/** 自动清洗字符串字段中的 Markdown 表格符（|…|）与多余换行。 */
export function cleanMarkdownTableNoise(text) {
  const s = String(text ?? '');
  if (!s) return s;
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/^\s*\|[\s|\-:]*\|\s*$/gm, '')
    .replace(/\|[\s\-:]*\|/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * 严格校验单题 AI 输出：
 * - 封闭词典校验 leadModel / supportModels / topicDomain
 * - DIFFICULTY_SCALE 夹取 1~5
 * - isDegenerateSkeleton + 页码/书名泄漏校验 skeleton
 * - 禁词表过滤敷衍词、物理泛词、数学马后炮套话
 *
 * 返回：
 * - `retryReasons`: 若非空则触发本批 1 次纠偏重试
 * - `warnings`: 面向审校与 _warnings 的告警列表
 * - `overlay`: 仅含通过校验的合法字段（绝不静默写入非法标签）
 * - `newTags`: 完整快照（未通过校验的字段回退保留原值）
 */
export function validateAndSanitizeResult(item, aiObj) {
  const subject = item.subject === 'math' ? 'math' : 'physics';
  const dict = getSubjectDictionary(subject);
  const validTopics = new Set((dict?.topics || []).map((t) => t.name));
  const fp = item.fingerprint || {};
  const oldSkeleton = isDegenerateSkeleton(item.rawSkeleton ?? fp.skeleton) ? '' : String(fp.skeleton || '').trim();
  const oldTags = {
    difficulty: Number.isFinite(Number(fp.difficulty)) ? Number(fp.difficulty) : 3,
    topicDomain: String(item.topicDomain || fp.topicDomain || '').trim(),
    leadModel: String(fp.leadModel || '').trim(),
    supportModels: Array.isArray(fp.supportModels) ? [...fp.supportModels] : [],
    tools: Array.isArray(fp.tools) ? [...fp.tools] : [],
    knowledgePoints: Array.isArray(fp.knowledgePoints) ? [...fp.knowledgePoints] : [],
    pitfalls: Array.isArray(fp.pitfalls) ? [...fp.pitfalls] : [],
    triggerSignals: Array.isArray(fp.triggerSignals) ? [...fp.triggerSignals] : [],
    skeleton: oldSkeleton,
    examOrigin: String(fp.examOrigin || '').trim(),
  };

  const retryReasons = [];
  const warnings = [];
  const overlay = {};
  const newTags = { ...oldTags };

  if (!aiObj || typeof aiObj !== 'object') {
    const msg = 'AI 未返回该题对象';
    return { ok: false, retryReasons: [msg], warnings: [msg], overlay, newTags, oldTags };
  }

  // 1. difficulty（严格用 DIFFICULTY_SCALE 夹取 1~5）
  const rawDiff = aiObj.difficulty;
  if (rawDiff === null || rawDiff === undefined || rawDiff === '' || typeof rawDiff === 'boolean' || !Number.isFinite(Number(rawDiff))) {
    const msg = `difficulty 非法（${String(rawDiff)}），已保留原星级 ${oldTags.difficulty}`;
    retryReasons.push(`difficulty 必须为 ${DIFFICULTY_MIN}~${DIFFICULTY_MAX} 整数`);
    warnings.push(msg);
  } else {
    const numDiff = Number(rawDiff);
    const clamped = Math.max(DIFFICULTY_MIN, Math.min(DIFFICULTY_MAX, Math.round(numDiff)));
    if (numDiff < DIFFICULTY_MIN || numDiff > DIFFICULTY_MAX || !Number.isInteger(numDiff)) {
      retryReasons.push(`difficulty=${rawDiff} 超出 ${DIFFICULTY_MIN}~${DIFFICULTY_MAX} 整数范围`);
      warnings.push(`difficulty=${rawDiff} 已夹取为 ${clamped}`);
    }
    overlay.difficulty = clamped;
    newTags.difficulty = clamped;
  }

  // 2. leadModel（严格 isClosedTag 封闭校验）
  const candLead = String(aiObj.leadModel ?? '').trim();
  if (candLead && isClosedTag(subject, 'leadModel', candLead)) {
    overlay.leadModel = candLead;
    newTags.leadModel = candLead;
  } else {
    const msg = `leadModel 越界「${candLead || '(空)'}」，已拦截并保留原值「${oldTags.leadModel}」`;
    retryReasons.push(
      `leadModel「${candLead}」不在封闭词典内，必须精确选用：${dict.leadModels.join(' | ')}`
    );
    warnings.push(msg);
    // 绝不静默写入非法 leadModel 到 overlay
  }

  // 3. supportModels（逐项 isClosedTag 严格校验）
  const rawSupports = toCleanStringArray(aiObj.supportModels);
  const validSupports = [];
  const invalidSupports = [];
  for (const s of rawSupports) {
    if (isClosedTag(subject, 'supportModels', s)) validSupports.push(s);
    else invalidSupports.push(s);
  }
  if (invalidSupports.length > 0) {
    retryReasons.push(
      `supportModels 含越界标签「${invalidSupports.join('、')}」，仅允许：${dict.supportModels.join(' | ')}`
    );
    warnings.push(`supportModels 拦截越界标签：${invalidSupports.join('、')}`);
  }
  if (validSupports.length > 0) {
    overlay.supportModels = validSupports;
    newTags.supportModels = validSupports;
  } else if (invalidSupports.length === 0) {
    // AI 明确返回空配角且无越界：保留空数组（overlay 不覆盖原库非空）
    newTags.supportModels = oldTags.supportModels.filter((s) => isClosedTag(subject, 'supportModels', s));
  }

  // 4. topicDomain（封闭专题校验 + 从合法 leadModel 反推兜底）
  const candTopic = String(aiObj.topicDomain ?? '').trim();
  if (candTopic && validTopics.has(candTopic)) {
    overlay.topicDomain = candTopic;
    newTags.topicDomain = candTopic;
  } else {
    const inferred = inferTopicDomainFromDictionary(
      subject,
      overlay.leadModel || oldTags.leadModel,
      fp.subPattern
    );
    if (candTopic) {
      retryReasons.push(`topicDomain「${candTopic}」不在封闭专题内，仅允许：${[...validTopics].join(' | ')}`);
      warnings.push(`topicDomain 越界「${candTopic}」${inferred ? `，已按词典回推为「${inferred}」` : ''}`);
    } else if (!inferred) {
      retryReasons.push(`缺少 topicDomain，仅允许：${[...validTopics].join(' | ')}`);
      warnings.push('缺少 topicDomain');
    }
    if (inferred && validTopics.has(inferred)) {
      overlay.topicDomain = inferred;
      newTags.topicDomain = inferred;
    }
  }

  // 5. 数组文本字段：tools / knowledgePoints / pitfalls / triggerSignals（禁词表过滤）
  const arrayFieldSpecs = [
    { key: 'tools', label: '核心工具', required: true },
    { key: 'knowledgePoints', label: '知识点', required: true },
    { key: 'pitfalls', label: '易错坑点', required: true },
    { key: 'triggerSignals', label: '触发信号', required: true },
  ];

  for (const spec of arrayFieldSpecs) {
    const rawList = toCleanStringArray(aiObj[spec.key]);
    const clean = [];
    const rejected = [];
    for (const entry of rawList) {
      const reason = checkTextBannedWords(subject, spec.key, entry);
      if (reason) rejected.push(`${entry}（${reason}）`);
      else clean.push(entry);
    }
    if (rejected.length > 0) {
      retryReasons.push(`${spec.key} 命中禁词规则：${rejected.join('；')}`);
      warnings.push(`${spec.label}已拦截禁词项：${rejected.join('；')}`);
    }
    if (clean.length > 0) {
      overlay[spec.key] = clean;
      newTags[spec.key] = clean;
    } else if (spec.required) {
      retryReasons.push(`${spec.key} 有效项为空，请至少给出 1 条具体内容`);
      warnings.push(`${spec.label}无有效新值，保留原值`);
    }
  }

  // 6. skeleton（isDegenerateSkeleton + 禁页码/书名注释 + 禁词校验）
  const candSkel = String(aiObj.skeleton ?? '').trim();
  const bookShort = String(item.bookName || '').split(/[（(·]/)[0].trim();
  let skelErr = null;
  if (isDegenerateSkeleton(candSkel)) {
    skelErr = '骨架为空或退化为页码注释';
  } else if (PAGE_COMMENT_RE.test(candSkel)) {
    skelErr = '骨架包含页码/HTML注释';
  } else if (bookShort && bookShort.length >= 4 && candSkel.includes(bookShort)) {
    skelErr = `骨架泄漏书名「${bookShort}」`;
  } else {
    skelErr = checkTextBannedWords(subject, 'skeleton', candSkel);
  }
  if (skelErr) {
    retryReasons.push(`skeleton 不合规（${skelErr}），请改写为 18~70 字纯去壳骨架`);
    warnings.push(`skeleton 拦截（${skelErr}），保留原值`);
  } else {
    overlay.skeleton = candSkel;
    newTags.skeleton = candSkel;
  }

  // 7. examOrigin（字符串归一化 + 禁词校验）
  const candOrigin = normalizeExamOrigin(aiObj.examOrigin);
  if (candOrigin) {
    const originErr = findBannedFaultWord(candOrigin);
    if (originErr) {
      warnings.push(`examOrigin 含禁词「${originErr}」，已忽略`);
    } else {
      overlay.examOrigin = candOrigin;
      newTags.examOrigin = candOrigin;
    }
  } else {
    newTags.examOrigin = oldTags.examOrigin;
  }

  // 只保留 BANK_OVERLAY_FIELDS 白名单内的键
  const filteredOverlay = {};
  for (const field of BANK_OVERLAY_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(overlay, field)) {
      filteredOverlay[field] = overlay[field];
    }
  }

  return {
    ok: retryReasons.length === 0,
    retryReasons,
    warnings,
    overlay: filteredOverlay,
    newTags,
    oldTags,
  };
}

/* -------------------------------------------------------------------------- */
/* AI 通信与单批 1 次自动纠偏重试                                               */
/* -------------------------------------------------------------------------- */

/**
 * 代理地址解析：显式参数优先，其次读取进程环境变量。
 * Node 22 原生 fetch 不会自动使用 HTTPS_PROXY / HTTP_PROXY，这里显式接管，
 * 避免底层 undici 直连触发 AggregateError。
 */
export function resolveProxyUrl(explicit = '', env = process.env) {
  return String(
    explicit ||
    env.HTTPS_PROXY || env.https_proxy ||
    env.HTTP_PROXY || env.http_proxy ||
    ''
  ).trim();
}

let undiciAgentPromise = null;
async function getUndiciProxyAgent() {
  if (undiciAgentPromise === null) {
    undiciAgentPromise = (async () => {
      try {
        const mod = await import('undici');
        const ProxyAgent = mod.ProxyAgent || mod.default?.ProxyAgent;
        return typeof ProxyAgent === 'function' ? ProxyAgent : null;
      } catch {
        return null;
      }
    })();
  }
  return undiciAgentPromise;
}

let curlBinaryPromise = null;
async function getCurlBinary() {
  if (curlBinaryPromise === null) {
    curlBinaryPromise = (async () => {
      const candidates = process.platform === 'win32' ? ['curl.exe', 'curl'] : ['curl'];
      for (const bin of candidates) {
        const ok = await new Promise((resolve) => {
          let settled = false;
          const done = (v) => { if (!settled) { settled = true; resolve(v); } };
          try {
            const probe = spawn(bin, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
            probe.once('error', () => done(false));
            probe.once('close', (code) => done(code === 0));
          } catch {
            done(false);
          }
        });
        if (ok) return bin;
      }
      return null;
    })();
  }
  return curlBinaryPromise;
}

const CURL_STATUS_MARKER = '\n__UPGRADE_HTTP_STATUS__:';

/** 通过系统 curl.exe 发送 POST，代理行为与手工验证过的 curl.exe 命令完全一致。 */
async function postJsonViaCurl(targetUrl, { headers = {}, bodyText = '', timeoutMs = 120000, httpsProxy = '' } = {}) {
  const curlBin = await getCurlBinary();
  if (!curlBin) return null;

  const args = ['-sS', '-x', httpsProxy, '--noproxy', '', '-X', 'POST'];
  for (const [k, v] of Object.entries(headers || {})) {
    if (v !== undefined && v !== null) args.push('-H', `${k}: ${v}`);
  }
  args.push(
    '--data-binary', '@-',
    '--max-time', String(Math.max(1, Math.ceil(timeoutMs / 1000))),
    '-w', `${CURL_STATUS_MARKER}%{http_code}`,
    targetUrl
  );

  return new Promise((resolve, reject) => {
    const child = spawn(curlBin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const stdout = [];
    const stderr = [];
    let settled = false;
    const finishErr = (err) => { if (!settled) { settled = true; reject(err); } };
    child.stdout.on('data', (c) => stdout.push(c));
    child.stderr.on('data', (c) => stderr.push(c));
    child.on('error', (err) => finishErr(new Error(`AI 网络请求失败（curl 启动失败）：${err?.message || err}`)));
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      const out = Buffer.concat(stdout).toString('utf8');
      const errText = Buffer.concat(stderr).toString('utf8').trim();
      const idx = out.lastIndexOf(CURL_STATUS_MARKER);
      const status = idx >= 0 ? Number(out.slice(idx + CURL_STATUS_MARKER.length).trim()) || 0 : 0;
      const rawBody = idx >= 0 ? out.slice(0, idx) : out;
      if (code !== 0) {
        const tunnel =
          errText.match(/CONNECT tunnel failed, response (\d+)/i) ||
          errText.match(/Received HTTP code (\d+) from proxy after CONNECT/i);
        if (tunnel) return reject(new Error(`代理隧道建立失败（HTTP ${tunnel[1]}）`));
        if (/timed out|Operation timed out/i.test(errText)) {
          return reject(new Error(`AI 请求超时（>${Math.round(timeoutMs / 1000)}s）`));
        }
        if (/Could not connect|Failed to connect|Could not resolve proxy|Failed to resolve/i.test(errText)) {
          return reject(new Error(`代理连接失败（${httpsProxy}）：${errText || `curl 退出码 ${code}`}`));
        }
        return reject(new Error(`AI 网络请求失败：${errText || `curl 退出码 ${code}`}`));
      }
      resolve({ ok: status >= 200 && status < 300, status, rawBody });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(bodyText, 'utf8');
  });
}

/** 若环境已安装 undici，优先用其 ProxyAgent（Node 内置 fetch 兼容 dispatcher）。 */
async function postJsonViaUndiciProxy(targetUrl, { headers = {}, bodyText = '', timeoutMs = 120000, httpsProxy = '' } = {}) {
  const ProxyAgent = await getUndiciProxyAgent();
  if (!ProxyAgent) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let dispatcher = null;
  try {
    dispatcher = new ProxyAgent(httpsProxy);
    const resp = await fetch(targetUrl, {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: bodyText,
      dispatcher,
    });
    const rawBody = await resp.text().catch(() => '');
    return { ok: resp.ok, status: resp.status, rawBody };
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`AI 请求超时（>${Math.round(timeoutMs / 1000)}s）`);
    }
    throw new Error(`AI 网络请求失败（undici ProxyAgent）：${err?.message || err}`);
  } finally {
    clearTimeout(timer);
    dispatcher?.close?.();
  }
}

/**
 * 统一 POST 入口：无代理时走原生 fetch；有代理时优先 undici ProxyAgent，
 * 未安装 undici 则调用系统 curl.exe，最后才回退手工 CONNECT 隧道。
 */
export async function postJsonWithOptionalProxy(targetUrl, opts = {}) {
  const { headers = {}, bodyText = '', timeoutMs = 120000, httpsProxy = '' } = opts;
  const proxyStr = resolveProxyUrl(httpsProxy);
  if (!proxyStr) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(targetUrl, {
        method: 'POST',
        signal: controller.signal,
        headers,
        body: bodyText,
      });
      const rawBody = await resp.text().catch(() => '');
      return { ok: resp.ok, status: resp.status, rawBody };
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw new Error(`AI 请求超时（>${Math.round(timeoutMs / 1000)}s）`);
      }
      throw new Error(`AI 网络请求失败：${err?.message || err}`);
    } finally {
      clearTimeout(timer);
    }
  }

  const viaUndici = await postJsonViaUndiciProxy(targetUrl, { ...opts, httpsProxy: proxyStr });
  if (viaUndici) return viaUndici;
  const viaCurl = await postJsonViaCurl(targetUrl, { ...opts, httpsProxy: proxyStr });
  if (viaCurl) return viaCurl;
  return postJsonViaConnectTunnel(targetUrl, { ...opts, httpsProxy: proxyStr });
}

async function postJsonViaConnectTunnel(targetUrl, { headers = {}, bodyText = '', timeoutMs = 120000, httpsProxy = '' } = {}) {
  const proxyStr = String(httpsProxy || '').trim();
  if (!proxyStr) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(targetUrl, {
        method: 'POST',
        signal: controller.signal,
        headers,
        body: bodyText,
      });
      const rawBody = await resp.text().catch(() => '');
      return { ok: resp.ok, status: resp.status, rawBody };
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw new Error(`AI 请求超时（>${Math.round(timeoutMs / 1000)}s）`);
      }
      throw new Error(`AI 网络请求失败：${err?.message || err}`);
    } finally {
      clearTimeout(timer);
    }
  }

  const proxy = new URL(proxyStr);
  const target = new URL(targetUrl);
  const targetPort = Number(target.port || (target.protocol === 'https:' ? 443 : 80));
  const proxyPort = Number(proxy.port || (proxy.protocol === 'https:' ? 443 : 80));
  const proxyClient = proxy.protocol === 'https:' ? https : http;

  const connectHeaders = { Host: `${target.hostname}:${targetPort}` };
  if (proxy.username || proxy.password) {
    const auth = Buffer.from(
      `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
    ).toString('base64');
    connectHeaders['Proxy-Authorization'] = `Basic ${auth}`;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let activeSocket = null;
    let activeReq = null;
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeReq?.destroy();
      activeSocket?.destroy();
      reject(err);
    };
    const timer = setTimeout(() => {
      finishErr(new Error(`AI 请求超时（>${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);

    const connectReq = proxyClient.request({
      hostname: proxy.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      headers: connectHeaders,
    });

    connectReq.on('error', (err) => {
      finishErr(new Error(`代理连接失败（${proxyStr}）：${err?.message || err}`));
    });

    connectReq.on('connect', (res, socket) => {
      activeSocket = socket;
      if (res.statusCode !== 200) {
        finishErr(new Error(`代理隧道建立失败（HTTP ${res.statusCode}）`));
        return;
      }

      const transport = target.protocol === 'https:' ? https : http;
      const reqHeaders = {
        ...headers,
        'Content-Length': Buffer.byteLength(bodyText, 'utf8'),
      };
      const reqOpts = {
        hostname: target.hostname,
        port: targetPort,
        path: `${target.pathname}${target.search}`,
        method: 'POST',
        headers: reqHeaders,
        agent: false,
        createConnection: () =>
          target.protocol === 'https:'
            ? tls.connect({ socket, servername: target.hostname })
            : socket,
      };

      const req = transport.request(reqOpts, (resp) => {
        const chunks = [];
        resp.on('data', (c) => chunks.push(c));
        resp.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const rawBody = Buffer.concat(chunks).toString('utf8');
          const status = Number(resp.statusCode || 0);
          resolve({ ok: status >= 200 && status < 300, status, rawBody });
        });
      });
      activeReq = req;
      req.on('error', (err) => finishErr(new Error(`AI 网络请求失败：${err?.message || err}`)));
      req.write(bodyText);
      req.end();
    });

    connectReq.end();
  });
}

export async function callGeminiBatchApi(
  promptText,
  { apiKey, baseUrl = '', model = DEFAULT_MODEL, httpsProxy = '', timeoutMs = 120000 } = {}
) {
  if (!apiKey) {
    throw new Error(
      '未检测到 API Key！请先设置环境变量 GEMINI_API_KEY（PowerShell：$env:GEMINI_API_KEY="你的Key"），或在项目根目录 .env.local / data/tag-upgrade/api-config.json 中配置。'
    );
  }
  const endpoint = buildGeminiEndpoint({ apiKey, baseUrl, model });
  const bodyText = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: promptText }] }],
    generationConfig: {
      temperature: 0.15,
      responseMimeType: 'application/json',
    },
  });

  const { ok, status, rawBody } = await postJsonWithOptionalProxy(endpoint.url, {
    headers: endpoint.headers,
    bodyText,
    timeoutMs,
    httpsProxy,
  });

  let data = {};
  try {
    data = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    data = {};
  }
  if (!ok) {
    const detail = data?.error?.message || rawBody.slice(0, 200) || `HTTP ${status}`;
    throw new Error(`AI API 返回错误（HTTP ${status}）：${detail}`);
  }
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || '').join('');
  if (!text.trim()) {
    const reason = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason || '空响应';
    throw new Error(`AI 返回空内容（${reason}）`);
  }
  return text;
}

export function parseAiBatchResponse(rawText) {
  const arrParsed = parseTolerantJson(rawText, { expect: 'array', label: '批量打标 JSON 数组' });
  if (arrParsed.ok && Array.isArray(arrParsed.data)) {
    return { ok: true, items: arrParsed.data };
  }
  const objParsed = parseTolerantJson(rawText, { expect: 'object', label: '批量打标 JSON 对象' });
  if (objParsed.ok && objParsed.data) {
    const list = objParsed.data.items || objParsed.data.results || objParsed.data.questions || objParsed.data.data;
    if (Array.isArray(list)) return { ok: true, items: list };
  }
  return { ok: false, error: arrParsed.error || '无法解析 AI 返回的 JSON 数组', items: [] };
}

function buildProgressRecord(item, validation, { retried = false } = {}) {
  return {
    id: item.id,
    subject: item.subject,
    bookId: item.bookId,
    bookName: item.bookName,
    printedPage: item.printedPage ?? '',
    qKey: item.qKey,
    questionNo: item.questionNo || item.qKey,
    oldTags: validation.oldTags,
    newTags: validation.newTags,
    overlay: validation.overlay,
    _warnings: validation.warnings,
    retried,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * 执行单批打标 + 自动打包越界题重试纠偏 1 次。
 * 仍不合规的字段绝不写入 overlay，并完整记入 _warnings。
 */
export async function processBatchWithRetry(subject, batchItems, callAiFn) {
  const prompt1 = buildBatchTaggingPrompt(subject, batchItems, null);
  const raw1 = await callAiFn(prompt1, { attempt: 1, subject, items: batchItems });
  const parsed1 = parseAiBatchResponse(raw1);

  const byId1 = new Map();
  if (parsed1.ok) {
    for (const row of parsed1.items) {
      if (row && typeof row === 'object' && row.id) {
        byId1.set(String(row.id).trim(), row);
      }
    }
  }

  const firstPass = new Map();
  const needRetryItems = [];
  const retryFeedbackMap = new Map();

  for (const it of batchItems) {
    const aiRow = byId1.get(it.id) || null;
    const res = validateAndSanitizeResult(it, aiRow);
    if (!parsed1.ok) {
      res.retryReasons.unshift(`首轮 JSON 解析失败：${parsed1.error}`);
      res.warnings.unshift(`首轮 JSON 解析失败：${parsed1.error}`);
    }
    firstPass.set(it.id, res);
    if (res.retryReasons.length > 0) {
      needRetryItems.push(it);
      retryFeedbackMap.set(it.id, res.retryReasons);
    }
  }

  const retriedIds = new Set();
  const finalValidation = new Map(firstPass);

  if (needRetryItems.length > 0) {
    const prompt2 = buildBatchTaggingPrompt(subject, needRetryItems, retryFeedbackMap);
    try {
      const raw2 = await callAiFn(prompt2, { attempt: 2, subject, items: needRetryItems });
      const parsed2 = parseAiBatchResponse(raw2);
      const byId2 = new Map();
      if (parsed2.ok) {
        for (const row of parsed2.items) {
          if (row && typeof row === 'object' && row.id) {
            byId2.set(String(row.id).trim(), row);
          }
        }
      }
      for (const it of needRetryItems) {
        retriedIds.add(it.id);
        const aiRow2 = byId2.get(it.id) || null;
        if (!aiRow2) {
          const prev = firstPass.get(it.id);
          prev.warnings = [...new Set([...prev.warnings, '纠偏重试未返回该题，已保留首轮合法字段/原值'])];
          finalValidation.set(it.id, prev);
          continue;
        }
        const res2 = validateAndSanitizeResult(it, aiRow2);
        const prev = firstPass.get(it.id);
        // 若纠偏后仍有个别字段失败，用首轮已通过的合法字段补位（仍绝不写入非法标签）
        const mergedOverlay = { ...prev.overlay, ...res2.overlay };
        const mergedNewTags = { ...prev.newTags };
        for (const [k, v] of Object.entries(mergedOverlay)) {
          mergedNewTags[k] = v;
        }
        finalValidation.set(it.id, {
          ...res2,
          overlay: mergedOverlay,
          newTags: mergedNewTags,
        });
      }
    } catch (err) {
      for (const it of needRetryItems) {
        retriedIds.add(it.id);
        const prev = firstPass.get(it.id);
        prev.warnings = [...new Set([...prev.warnings, `纠偏重试调用失败：${err.message}`])];
        finalValidation.set(it.id, prev);
      }
    }
  }

  return batchItems.map((it) =>
    buildProgressRecord(it, finalValidation.get(it.id), { retried: retriedIds.has(it.id) })
  );
}

/* -------------------------------------------------------------------------- */
/* 断点续传（progress.jsonl）与双份导出（Overlay JSON + UTF-8 BOM Audit CSV）  */
/* -------------------------------------------------------------------------- */

export function loadProgressJsonl(progressPath = DEFAULT_PROGRESS_PATH) {
  const byId = new Map();
  if (!progressPath || !fs.existsSync(progressPath)) {
    return { byId, completedIds: new Set() };
  }
  const content = fs.readFileSync(progressPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object' && obj.id) {
        byId.set(String(obj.id), obj);
      }
    } catch {
      // 容错跳过半截损坏行（如强行 Ctrl+C 中断）
    }
  }
  return { byId, completedIds: new Set(byId.keys()) };
}

export function appendProgressJsonl(records = [], progressPath = DEFAULT_PROGRESS_PATH) {
  if (!records.length) return;
  fs.mkdirSync(path.dirname(progressPath), { recursive: true });
  const lines = records.map((r) => JSON.stringify(r)).join('\n') + '\n';
  fs.appendFileSync(progressPath, lines, 'utf8');
}

export function buildOverlayFilePayload(records = [], { existingEntries = {}, generatedAt = new Date().toISOString() } = {}) {
  const entries = { ...(existingEntries && typeof existingEntries === 'object' ? existingEntries : {}) };
  for (const rec of records) {
    if (!rec || !rec.id || !rec.overlay || typeof rec.overlay !== 'object') continue;
    const cleanEntry = {};
    for (const field of BANK_OVERLAY_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(rec.overlay, field)) {
        cleanEntry[field] = rec.overlay[field];
      }
    }
    if (Object.keys(cleanEntry).length > 0) {
      entries[rec.id] = cleanEntry;
    }
  }

  return {
    schemaVersion: 'v2',
    dictionaryVersion: DICTIONARY_VERSION,
    readOnly: true,
    note: '外置只读分类校准覆盖层（10 字段白名单）。由 scripts/upgrade-bank-tags.mjs 批量生成，仅内存叠加，严禁回写 full_md_books.json。',
    keyFormat: 'id',
    overlayFields: [...BANK_OVERLAY_FIELDS],
    _meta: {
      generatedAt,
      dictionaryVersion: DICTIONARY_VERSION,
      upgradedCount: Object.keys(entries).length,
    },
    entries,
  };
}

export function writeOverlayFile(records = [], overlayPath = DEFAULT_OVERLAY_PATH) {
  let existingEntries = {};
  if (fs.existsSync(overlayPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(overlayPath, 'utf8'));
      if (existing && typeof existing === 'object' && existing.entries && typeof existing.entries === 'object') {
        existingEntries = existing.entries;
      }
    } catch { /* ignore */ }
  }
  const payload = buildOverlayFilePayload(records, { existingEntries });
  fs.mkdirSync(path.dirname(overlayPath), { recursive: true });
  fs.writeFileSync(overlayPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return payload;
}

export function escapeCsvCell(value) {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function joinCsvList(val) {
  if (!Array.isArray(val)) return String(val ?? '').trim();
  return val.map((x) => String(x ?? '').trim()).filter(Boolean).join('；');
}

export function buildAuditCsv(records = []) {
  const rows = [AUDIT_CSV_HEADERS.map(escapeCsvCell).join(',')];
  for (const rec of records) {
    const oldT = rec.oldTags || {};
    const newT = rec.newTags || {};
    const subjectLabel = rec.subject === 'math' ? '数学' : rec.subject === 'physics' ? '物理' : String(rec.subject || '');
    const cells = [
      rec.id || '',
      subjectLabel,
      rec.bookName || '',
      rec.printedPage ?? '',
      rec.questionNo || rec.qKey || '',
      oldT.difficulty ?? '',
      newT.difficulty ?? '',
      oldT.leadModel || '',
      newT.leadModel || '',
      newT.topicDomain || '',
      joinCsvList(newT.supportModels),
      joinCsvList(newT.tools),
      joinCsvList(newT.knowledgePoints),
      joinCsvList(newT.pitfalls),
      joinCsvList(newT.triggerSignals),
      newT.skeleton || '',
      newT.examOrigin || '',
      joinCsvList(rec._warnings),
    ];
    rows.push(cells.map(escapeCsvCell).join(','));
  }
  return '\uFEFF' + rows.join('\r\n') + '\r\n';
}

export function writeAuditCsv(records = [], csvPath = DEFAULT_CSV_PATH) {
  const csv = buildAuditCsv(records);
  fs.mkdirSync(path.dirname(csvPath), { recursive: true });
  fs.writeFileSync(csvPath, csv, 'utf8');
  return csv;
}

/* -------------------------------------------------------------------------- */
/* 主流程编排（支持注入 callAiFn 以便无网单测）                                 */
/* -------------------------------------------------------------------------- */

export function selectTargetItems(allItems, { subject = 'all', onlyWeak = false, completedIds = new Set(), limit = null } = {}) {
  let list = allItems.filter((it) => subject === 'all' || it.subject === subject);
  if (onlyWeak) list = list.filter(isWeakBankItem);
  const skippedCompleted = list.filter((it) => completedIds.has(it.id)).length;
  let pending = list.filter((it) => !completedIds.has(it.id));
  if (Number.isInteger(limit) && limit > 0) {
    pending = pending.slice(0, limit);
  }
  return { matchedTotal: list.length, skippedCompleted, pending };
}

export function chunkBySubject(items = [], batchSize = 8) {
  const size = Math.max(1, Number(batchSize) || 8);
  const bySubj = { physics: [], math: [] };
  for (const it of items) {
    if (it.subject === 'math') bySubj.math.push(it);
    else bySubj.physics.push(it);
  }
  const batches = [];
  for (const subj of ['physics', 'math']) {
    const arr = bySubj[subj];
    for (let i = 0; i < arr.length; i += size) {
      batches.push({ subject: subj, items: arr.slice(i, i + size) });
    }
  }
  return batches;
}

export function formatDryRunReport(stats, { subject, onlyWeak, limit, batchSize, completedCount, matchedTotal, skippedCompleted, pendingCount, batchCount }) {
  const fmtDist = (d) => [1, 2, 3, 4, 5].map((k) => `★${k}:${d[k] || 0}`).join('  ');
  const expectedBatches = Number.isFinite(batchCount) ? batchCount : Math.ceil(pendingCount / batchSize);
  const lines = [
    '========================================================================',
    `思彦自学 · 687 题库标签缺漏只读体检报告（--dry-run，0 费用未调用 AI）`,
    `封闭词典版本：${DICTIONARY_VERSION} | 覆盖层白名单：${BANK_OVERLAY_FIELDS.length} 项（${BANK_OVERLAY_FIELDS.join(', ')}）`,
    `物理封闭词典：${PHYSICS.topics.length} 专题 / ${PHYSICS.leadModels.length} 主角 / ${PHYSICS.supportModels.length} 配角`,
    `数学封闭词典：${MATH.topics.length} 专题 / ${MATH.leadModels.length} 主角 / ${MATH.supportModels.length} 配角`,
    '------------------------------------------------------------------------',
    '【全库现状统计】',
    `  总题数：${stats.total.total} 题（物理 ${stats.physics.total} 题 + 数学 ${stats.math.total} 题）`,
    `  1. 缺失知识点 (knowledgePoints 为空)：${stats.total.missingKnowledgePoints} 题（物理 ${stats.physics.missingKnowledgePoints} / 数学 ${stats.math.missingKnowledgePoints}）`,
    `  2. 缺失易错坑点 (pitfalls 为空)：${stats.total.missingPitfalls} 题（物理 ${stats.physics.missingPitfalls} / 数学 ${stats.math.missingPitfalls}）`,
    `  3. 缺失触发信号 (triggerSignals 为空)：${stats.total.missingTriggerSignals} 题（物理 ${stats.physics.missingTriggerSignals} / 数学 ${stats.math.missingTriggerSignals}）`,
    `     └─ 注：其中 triggerSignals 仅为「第X章…」章节名的浅层信号：${stats.total.chapterOnlyTriggerSignals} 题（物理 ${stats.physics.chapterOnlyTriggerSignals} / 数学 ${stats.math.chapterOnlyTriggerSignals}）`,
    `  4. 退化骨架 (isDegenerateSkeleton=true)：${stats.total.degenerateSkeleton} 题（物理 ${stats.physics.degenerateSkeleton} / 数学 ${stats.math.degenerateSkeleton}）`,
    `  5. 缺失高考/模拟出处 (examOrigin 为空)：${stats.total.missingExamOrigin} 题（物理 ${stats.physics.missingExamOrigin} / 数学 ${stats.math.missingExamOrigin}）`,
    `  6. 非封闭词典主角模型 (leadModel 越界/旧称)：${stats.total.nonClosedLeadModel} 题（物理 ${stats.physics.nonClosedLeadModel} / 数学 ${stats.math.nonClosedLeadModel}）`,
    `  7. 含非封闭配角接口 (supportModels 越界/旧称)：${stats.total.nonClosedSupportModels} 题（物理 ${stats.physics.nonClosedSupportModels} / 数学 ${stats.math.nonClosedSupportModels}）`,
    `  8. 符合 --only-weak 口径条目数：${stats.total.weakItems} 题（物理 ${stats.physics.weakItems} / 数学 ${stats.math.weakItems}）`,
    `  9. 现有星级分布：`,
    `     全库：${fmtDist(stats.total.difficultyDist)}`,
    `     物理：${fmtDist(stats.physics.difficultyDist)}`,
    `     数学：${fmtDist(stats.math.difficultyDist)}`,
    '------------------------------------------------------------------------',
    '【本次过滤与断点续传预览】',
    `  参数：--subject ${subject}${onlyWeak ? ' --only-weak' : ''}${limit ? ` --limit ${limit}` : ''} --batch-size ${batchSize}`,
    `  匹配题数：${matchedTotal} | 断点已完成：${completedCount}（本轮跳过 ${skippedCompleted}）| 待处理：${pendingCount}`,
    `  预计批次数：${expectedBatches} 批（按学科分批）`,
    '========================================================================',
  ];
  return lines.join('\n');
}

export async function runUpgradePipeline(opts, { callAiFn = null, logger = console } = {}) {
  const allItems = loadBankItems(opts.bankPath);
  const stats = analyzeBankStats(allItems);
  const progress = loadProgressJsonl(opts.progressPath);
  const selection = selectTargetItems(allItems, {
    subject: opts.subject,
    onlyWeak: opts.onlyWeak,
    completedIds: progress.completedIds,
    limit: opts.limit,
  });

  if (opts.dryRun) {
    const batchCount = chunkBySubject(selection.pending, opts.batchSize).length;
    const report = formatDryRunReport(stats, {
      subject: opts.subject,
      onlyWeak: opts.onlyWeak,
      limit: opts.limit,
      batchSize: opts.batchSize,
      completedCount: progress.completedIds.size,
      matchedTotal: selection.matchedTotal,
      skippedCompleted: selection.skippedCompleted,
      pendingCount: selection.pending.length,
      batchCount,
    });
    logger.log(report);
    return { dryRun: true, stats, selection, report };
  }

  let aiCaller = callAiFn;
  if (!aiCaller) {
    const apiCfg = resolveApiConfig({ model: opts.model });
    if (!apiCfg.apiKey) {
      throw new Error(
        '未检测到 GEMINI_API_KEY！请先设置环境变量（如 PowerShell: $env:GEMINI_API_KEY="AQ...."）或在 .env.local / data/tag-upgrade/api-config.json 中提供 apiKey。'
      );
    }
    const ep = buildGeminiEndpoint(apiCfg);
    const modeLabel = ep.mode === 'vertex-express' ? 'Vertex AI Express (AQ.)' : 'Gemini Developer API';
    logger.log(
      `[upgrade-bank-tags] 接口模式：${modeLabel} | 模型：${apiCfg.model} | Base URL：${ep.baseUrl}${apiCfg.httpsProxy ? ` | 代理：${apiCfg.httpsProxy}` : ''}`
    );
    aiCaller = (prompt) => callGeminiBatchApi(prompt, apiCfg);
  }

  const batches = chunkBySubject(selection.pending, opts.batchSize);
  logger.log(
    `[upgrade-bank-tags] 匹配 ${selection.matchedTotal} 题，跳过已完成 ${selection.skippedCompleted} 题，本次待处理 ${selection.pending.length} 题（共 ${batches.length} 批，batchSize=${opts.batchSize}）`
  );

  let processedCount = 0;
  let warningItemCount = 0;

  for (let idx = 0; idx < batches.length; idx++) {
    const batch = batches[idx];
    logger.log(`[批次 ${idx + 1}/${batches.length}] 学科=${batch.subject}，题数=${batch.items.length}（${batch.items[0].id} …）`);
    const records = await processBatchWithRetry(batch.subject, batch.items, aiCaller);
    appendProgressJsonl(records, opts.progressPath);
    for (const rec of records) {
      progress.byId.set(rec.id, rec);
      processedCount++;
      if (rec._warnings && rec._warnings.length > 0) warningItemCount++;
    }
    logger.log(`  ✓ 已落盘 progress.jsonl（累计完成 ${progress.byId.size} 题，本批告警 ${records.filter((r) => r._warnings?.length).length} 题）`);
  }

  // 按原始题库顺序汇总全部已完成记录，导出双份产物
  const orderedRecords = [];
  const seen = new Set();
  for (const it of allItems) {
    const rec = progress.byId.get(it.id);
    if (rec) {
      orderedRecords.push(rec);
      seen.add(it.id);
    }
  }
  for (const [id, rec] of progress.byId.entries()) {
    if (!seen.has(id)) orderedRecords.push(rec);
  }

  const overlayPayload = writeOverlayFile(orderedRecords, opts.overlayPath);
  writeAuditCsv(orderedRecords, opts.csvPath);

  logger.log(
    `\n[upgrade-bank-tags] 全部完成！本次新处理 ${processedCount} 题（含告警 ${warningItemCount} 题），累计已校准 ${orderedRecords.length} 题。`
  );
  logger.log(`  1. 外置覆盖层：${opts.overlayPath}（upgradedCount=${overlayPayload._meta.upgradedCount}）`);
  logger.log(`  2. 审校对照表：${opts.csvPath}（UTF-8 BOM，可直接用 Excel / Notion 打开）`);

  return {
    dryRun: false,
    processedCount,
    warningItemCount,
    totalUpgraded: orderedRecords.length,
    overlayPayload,
    records: orderedRecords,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    if (opts.help) {
      printHelp();
      process.exit(0);
    }
    await runUpgradePipeline(opts);
  } catch (err) {
    console.error(`[upgrade-bank-tags] 错误：${err?.message || err}`);
    process.exit(1);
  }
}
