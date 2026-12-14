/**
 * 屡错雷达（weakness_stats）—— 高频顽固点统计与定向权重联动
 *
 * 【统计口径（任务 3.1）】
 * 只统计**前台**数据，后台储备题（isReserve === true）一律排除：
 * 1. 前台错题本身：每道题进错题本即代表做错 1 次；
 * 2. `progress.mistakes[]`：每条审题踩坑记录额外 +1；
 * 3. `reviews.history[]` 中 `result === 'reset'`（四轮复习做错）：每条额外 +1。
 *
 * 聚合三个维度：`leadModel`（主角模型）、`pitfalls`（坑点）、`knowledgePoints`（知识点）。
 *
 * 【阈值（任务 3.2）】
 * 默认 `>= 2` 次标记为「高频顽固点」，可在设置页切换 2 或 3。
 *
 * 【权重联动（任务 3.3）】
 * `getBoostSets()` 的输出直接喂给 `similarity.js` 的 `scoreCandidate({boost})`，
 * 检索打分时自动拉高顽固点的匹配权重（坑点命中直接拉满）。
 *
 * 【红线】
 * 本模块全程只读，不写任何表；不改动 review-enroll / merge / db 的任何语义。
 */

import { inferPhysicsModelKey } from './past-papers.js';
import {
  PATHOLOGY_CODES,
  PHYSICS_FAULTS,
  PHYSICS_MODELS,
  MATH_FIVE_GRIDS,
  MATH_CALC_FAULTS,
  MATH_READING_FAULTS,
  MATH_WRITING_FAULTS,
  CHINESE_READING_ANOMALIES,
  CHINESE_READING_FAULTS,
  getSubjectDictionary,
  normalizeSubjectKey,
} from './taxonomy-dictionary.js';
import { containsBannedFaultWord, readActionLogs } from './bank-usage.js';

/** 允许的阈值档位 */
export const THRESHOLD_OPTIONS = [2, 3];
/** 默认阈值（保持与既有屡错雷达单测兼容） */
export const DEFAULT_THRESHOLD = 2;
/** 统一病灶总账「二次暴露预警」默认阈值（设置可在 2 / 3 间切换） */
export const DEFAULT_EXPOSURE_THRESHOLD = 3;

/** 复习历史中代表「做错」的 result 值 */
const WRONG_RESULTS = new Set(['reset', 'fail']);

function cleanList(val) {
  if (Array.isArray(val)) return val.map((s) => String(s || '').trim()).filter(Boolean);
  const s = String(val || '').trim();
  return s ? [s] : [];
}

function normalizeThreshold(val, fallback = DEFAULT_THRESHOLD) {
  const n = Number(val);
  return THRESHOLD_OPTIONS.includes(n) ? n : fallback;
}

/**
 * 精准解析题目的「主角模型」：
 * 优先读 `mistakeCardExt.leadModel` → `data.fingerprint.leadModel` → `data.meta.modules[0]`
 * → 封闭词典最长名称精准命中 → 最后才兜底 `inferPhysicsModelKey()`，
 * 彻底修复「斜面滑块」被旧关键词表误判成「板块相对滑动」的问题。
 */
export function resolveProblemLeadModel(rec) {
  const data = rec?.data || rec || {};
  const ext = rec?.mistakeCardExt || data?.mistakeCardExt || null;
  const fp = data?.fingerprint && typeof data.fingerprint === 'object' ? data.fingerprint : null;

  const explicit = String(ext?.leadModel || fp?.leadModel || '').trim();
  if (explicit && !explicit.startsWith('其他')) return explicit;

  const mods = cleanList(data?.meta?.modules);
  if (mods[0] && !mods[0].startsWith('其他')) return mods[0];

  const subj = normalizeSubjectKey(rec?.subject || data?.meta?.subject || fp?.subject);
  const dict = getSubjectDictionary(subj || 'physics');
  const titleText = `${rec?.title || ''} ${data?.meta?.title || ''} ${data?.calculation?.modelMap?.main || ''} ${data?.choice?.modeling?.motherModel || ''}`;
  if (dict && Array.isArray(dict.leadModels) && titleText.trim()) {
    // 按名称长度降序匹配，避免短词抢先误判
    const byLen = [...dict.leadModels].sort((a, b) => b.length - a.length);
    for (const m of byLen) {
      if (titleText.includes(m)) return m;
    }
  }

  try {
    const inferred = inferPhysicsModelKey(rec) || '';
    return inferred.startsWith('其他') || inferred === '待归类' ? '' : inferred;
  } catch {
    return '';
  }
}

/**
 * 解析题目的配角接口列表（去重，自动排除与主角完全同名项）。
 */
export function resolveProblemSupportModels(rec) {
  const data = rec?.data || rec || {};
  const ext = rec?.mistakeCardExt || data?.mistakeCardExt || null;
  const fp = data?.fingerprint && typeof data.fingerprint === 'object' ? data.fingerprint : null;
  const lead = resolveProblemLeadModel(rec);
  const raw = [
    ...cleanList(ext?.supportModels),
    ...cleanList(fp?.supportModels),
  ];
  return [...new Set(raw)].filter((m) => m && m !== lead);
}

/**
 * 从一条题目记录抽取三维权信号。
 *
 * 优先读 `data.fingerprint`（导入题库包 / 电子书录入的题才有）；
 * 缺失时逐级兜底，保证前台手录错题也能进雷达：
 * - leadModel → `inferPhysicsModelKey()` / `meta.modules[0]`
 * - pitfalls → `calculation.pitfallSummary` / `choice.methodSummary.aiPerspective` / `mathBook.pitfalls`
 * - knowledgePoints → `mathBook.knowledgePoints` / `choice.methodSummary.knowledge`
 *
 * @param {object} rec problems 表记录
 * @returns {{leadModel: string, pitfalls: string[], knowledgePoints: string[]}}
 */
export function extractProblemSignals(rec) {
  const data = rec?.data || rec || {};
  const fp = data?.fingerprint && typeof data.fingerprint === 'object' ? data.fingerprint : null;

  let leadModel = String(fp?.leadModel || '').trim();
  if (!leadModel) {
    // 用户在录入时显式打的模块标签优先于关键词推断。
    // 【已知缺陷】`inferPhysicsModelKey()` 按词表顺序做关键词包含匹配，
    // 「斜面滑块」会先命中「板块相对滑动」的关键词「滑块」而被误判，
    // 因此只要 meta.modules 有值就不走关键词推断。
    const mods = cleanList(data?.meta?.modules);
    leadModel = mods[0] || '';
  }
  if (!leadModel) {
    try {
      leadModel = inferPhysicsModelKey(rec) || '';
    } catch {
      leadModel = '';
    }
  }
  if (leadModel.startsWith('其他') || leadModel === '待归类') leadModel = '';

  const pitfalls = [
    ...cleanList(fp?.pitfalls),
    ...cleanList(data?.calculation?.pitfallSummary),
    ...cleanList(data?.choice?.methodSummary?.aiPerspective),
    ...cleanList(data?.mathBook?.pitfalls),
  ];

  const knowledgePoints = [
    ...cleanList(fp?.knowledgePoints),
    ...cleanList(data?.mathBook?.knowledgePoints),
    ...cleanList(data?.choice?.methodSummary?.knowledge),
  ];

  return {
    leadModel: leadModel.trim(),
    pitfalls: [...new Set(pitfalls)],
    knowledgePoints: [...new Set(knowledgePoints)],
  };
}

/**
 * 计算一条题目累计出错次数。
 * @param {object} rec      problems 记录
 * @param {object|null} progress progress 记录（可空）
 * @param {object|null} review   reviews 记录（可空）
 * @returns {number}
 */
export function countProblemErrors(rec, progress = null, review = null) {
  let n = 1; // 错题本里的题，本身就是做错进来的
  if (Array.isArray(progress?.mistakes)) n += progress.mistakes.length;
  if (Array.isArray(review?.history)) {
    n += review.history.filter((h) => WRONG_RESULTS.has(String(h?.result || ''))).length;
  }
  return n;
}

/**
 * 聚合屡错统计（纯函数，便于单测）。
 *
 * @param {{problems: Array, progress: Array, reviews: Array, threshold?: number}} input
 * @returns {{threshold: number, leadModel: Map, pitfalls: Map, knowledgePoints: Map,
 *            stubborn: {leadModel: string[], pitfalls: string[], knowledgePoints: string[]},
 *            totalProblems: number, skippedReserve: number}}
 */
export function aggregateWeakness({ problems = [], progress = [], reviews = [], threshold = DEFAULT_THRESHOLD } = {}) {
  const th = normalizeThreshold(threshold);
  const progMap = new Map((Array.isArray(progress) ? progress : []).map((p) => [p?.problemId, p]));
  const revMap = new Map((Array.isArray(reviews) ? reviews : []).map((r) => [r?.problemId, r]));

  const leadModel = new Map();
  const pitfalls = new Map();
  const knowledgePoints = new Map();
  let totalProblems = 0;
  let skippedReserve = 0;

  const bump = (map, key, n) => {
    if (!key) return;
    map.set(key, (map.get(key) || 0) + n);
  };

  for (const rec of Array.isArray(problems) ? problems : []) {
    // 【红线】后台储备题绝不进屡错雷达
    if (rec?.isReserve === true) {
      skippedReserve += 1;
      continue;
    }
    totalProblems += 1;
    const n = countProblemErrors(rec, progMap.get(rec?.id), revMap.get(rec?.id));
    const sig = extractProblemSignals(rec);
    bump(leadModel, sig.leadModel, n);
    for (const p of sig.pitfalls) bump(pitfalls, p, n);
    for (const k of sig.knowledgePoints) bump(knowledgePoints, k, n);
  }

  const pick = (map) =>
    [...map.entries()]
      .filter(([, c]) => c >= th)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
      .map(([k]) => k);

  return {
    threshold: th,
    leadModel,
    pitfalls,
    knowledgePoints,
    stubborn: {
      leadModel: pick(leadModel),
      pitfalls: pick(pitfalls),
      knowledgePoints: pick(knowledgePoints),
    },
    totalProblems,
    skippedReserve,
  };
}

/**
 * 把统计结果转成 similarity.js 可用的 boost 集合。
 * @param {object} stats aggregateWeakness() 的返回值
 * @returns {{leadModel: Set, pitfalls: Set, knowledgePoints: Set}}
 */
export function getBoostSets(stats) {
  const s = stats?.stubborn || {};
  return {
    leadModel: new Set(s.leadModel || []),
    pitfalls: new Set(s.pitfalls || []),
    knowledgePoints: new Set(s.knowledgePoints || []),
  };
}

/**
 * 生成用于界面横幅的预警列表（按出错次数降序，跨三个维度合并）。
 * @param {object} stats
 * @param {{limit?: number}} [opts]
 * @returns {Array<{kind: string, kindLabel: string, name: string, count: number}>}
 */
export function buildWarnings(stats, { limit = 3 } = {}) {
  const th = stats?.threshold || DEFAULT_THRESHOLD;
  const KIND_LABEL = { leadModel: '模型', pitfalls: '坑点', knowledgePoints: '知识点' };
  const rows = [];
  for (const kind of ['leadModel', 'pitfalls', 'knowledgePoints']) {
    for (const [name, count] of stats?.[kind] || new Map()) {
      if (count >= th) rows.push({ kind, kindLabel: KIND_LABEL[kind], name, count });
    }
  }
  rows.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));
  return rows.slice(0, limit);
}

/**
 * 取某一道题命中的顽固点（用于错题详情页横幅）。
 * @param {object} rec problems 记录
 * @param {object} stats
 * @returns {Array<{kind: string, kindLabel: string, name: string, count: number}>}
 */
export function getWarningsForProblem(rec, stats) {
  const th = stats?.threshold || DEFAULT_THRESHOLD;
  const KIND_LABEL = { leadModel: '模型', pitfalls: '坑点', knowledgePoints: '知识点' };
  const sig = extractProblemSignals(rec);
  const out = [];
  const check = (kind, name) => {
    if (!name) return;
    const c = stats?.[kind]?.get(name) || 0;
    if (c >= th) out.push({ kind, kindLabel: KIND_LABEL[kind], name, count: c });
  };
  check('leadModel', sig.leadModel);
  for (const p of sig.pitfalls) check('pitfalls', p);
  for (const k of sig.knowledgePoints) check('knowledgePoints', k);
  out.sort((a, b) => b.count - a.count);
  return out;
}

/**
 * 从设置读取阈值（容错：设置模块不可用时回落到默认值）。
 * @returns {number}
 */
export function readThresholdFromSettings() {
  try {
    // 动态引入，避免单测环境强依赖 localStorage
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('bojian.settings.v1') : null;
    if (!raw) return DEFAULT_THRESHOLD;
    return normalizeThreshold(JSON.parse(raw)?.weaknessThreshold);
  } catch {
    return DEFAULT_THRESHOLD;
  }
}

/**
 * 从数据库读取并聚合（异步入口，供视图调用）。
 *
 * @param {{db?: object, threshold?: number, problems?: Array, progress?: Array, reviews?: Array}} [deps]
 *   已读好的数组可直接传入（避免视图重复读库）；未传则从 db 现读。
 */
export async function loadWeaknessStats(deps = {}) {
  const needDb = !Array.isArray(deps.problems) || !Array.isArray(deps.progress) || !Array.isArray(deps.reviews);
  let problems = deps.problems;
  let progress = deps.progress;
  let reviews = deps.reviews;
  if (needDb) {
    const dbRef = deps.db || (await import('./db.js')).db;
    [problems, progress, reviews] = await Promise.all([
      dbRef.getAll('problems').catch(() => []),
      dbRef.getAll('progress').catch(() => []),
      dbRef.getAll('reviews').catch(() => []),
    ]);
  }
  const threshold = Number.isFinite(deps.threshold) ? deps.threshold : readThresholdFromSettings();
  return aggregateWeakness({ problems, progress, reviews, threshold });
}

/* ==================== 统一病灶总账（Task 1B 跨视图归口） ==================== */

/** 从设置读取统一病灶总账「二次暴露预警」阈值（默认 3，可切换 2 / 3） */
export function readExposureThresholdFromSettings() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('bojian.settings.v1') : null;
    if (!raw) return DEFAULT_EXPOSURE_THRESHOLD;
    const parsed = JSON.parse(raw);
    if (parsed?.exposureThreshold !== undefined) {
      return normalizeThreshold(parsed.exposureThreshold, DEFAULT_EXPOSURE_THRESHOLD);
    }
    return DEFAULT_EXPOSURE_THRESHOLD;
  } catch {
    return DEFAULT_EXPOSURE_THRESHOLD;
  }
}

/**
 * 统一病灶总账聚合（纯函数，前台分视图展示、后台四通道统一归口）：
 * 1. 前台活性错题主角模型（lead）—— 计入错题本身 + 审题踩坑 + 复习重置
 * 2. 前台错题配角接口（support）—— 配角接口命中 +1
 * 3. 认知自测卡（flashcard）—— 未熟记的 认知自测卡按关联模型 +1
 * 4. 失误动作/计算失误日志（action）—— 0 AI 极速计次按动作/模型 +count
 *
 * 同一模型/技能跨四通道累计失误 ≥ threshold（默认 3，设置可调 2/3）触发「二次暴露预警」。
 * 全程排除后台储备题（isReserve === true），且严格过滤禁词（粗心/马虎）。
 */
export function aggregateUnifiedLedger({
  problems = [],
  progress = [],
  reviews = [],
  cards = [],
  actionLogs = [],
  threshold = DEFAULT_EXPOSURE_THRESHOLD,
} = {}) {
  const th = normalizeThreshold(threshold, DEFAULT_EXPOSURE_THRESHOLD);
  const progMap = new Map((Array.isArray(progress) ? progress : []).map((p) => [p?.problemId, p]));
  const revMap = new Map((Array.isArray(reviews) ? reviews : []).map((r) => [r?.problemId, r]));

  const byTag = new Map();
  const pathologyCounts = Object.fromEntries(PATHOLOGY_CODES.map((c) => [c, 0]));
  const reserveProblemIds = new Set();
  let totalProblems = 0;
  let skippedReserve = 0;
  let totalFlashcards = 0;
  let totalActionLogs = 0;

  const ensureEntry = (key) => {
    const clean = String(key || '').trim();
    if (!clean || containsBannedFaultWord(clean)) return null;
    if (!byTag.has(clean)) {
      byTag.set(clean, {
        key: clean,
        totalCount: 0,
        channels: { lead: 0, support: 0, flashcard: 0, action: 0 },
        triggered: false,
      });
    }
    return byTag.get(clean);
  };

  const addHit = (key, channel, count = 1) => {
    const entry = ensureEntry(key);
    if (!entry) return;
    const n = Math.max(0, Number(count) || 0);
    if (!n) return;
    entry.channels[channel] += n;
    entry.totalCount += n;
  };

  // 通道 1 & 2：前台错题（主角模型 + 配角接口）
  for (const rec of Array.isArray(problems) ? problems : []) {
    if (rec?.isReserve === true) {
      skippedReserve += 1;
      if (rec?.id) reserveProblemIds.add(rec.id);
      continue;
    }
    totalProblems += 1;
    const ext = rec?.mistakeCardExt || rec?.data?.mistakeCardExt || null;
    // 已清出归档的主卡不再持续触发活性预警，但仍保留在历史统计里；未归档（inbox/active/空）计入活性总账
    const isMastered = ext?.cardStatus === 'mastered';
    const pathCode = ext?.pathology;
    if (pathCode && Object.prototype.hasOwnProperty.call(pathologyCounts, pathCode)) {
      pathologyCounts[pathCode] += 1;
    }
    if (isMastered) continue;

    const errs = countProblemErrors(rec, progMap.get(rec?.id), revMap.get(rec?.id));
    const lead = resolveProblemLeadModel(rec);
    if (lead) addHit(lead, 'lead', errs);
    const supports = resolveProblemSupportModels(rec);
    for (const sup of supports) {
      addHit(sup, 'support', 1);
    }
  }

  // 通道 3：认知自测卡（排除储备题衍生卡与已归档/已熟记卡）
  for (const card of Array.isArray(cards) ? cards : []) {
    if (!card || card.isReserve === true || card.superseded) continue;
    if (card.problemId && reserveProblemIds.has(card.problemId)) continue;
    const isACard = card.pathology === 'A_knowledge' || card.quickCapture === true;
    if (!isACard) continue;
    totalFlashcards += 1;
    pathologyCounts.A_knowledge += 1;
    if (card.mastered) continue;
    const tag = String(card.leadModel || card.model || card.topic || '').trim();
    if (tag) addHit(tag, 'flashcard', 1);
  }

  // 通道 4：动作与计算失误极速日志
  for (const log of Array.isArray(actionLogs) ? actionLogs : []) {
    if (!log || typeof log !== 'object') continue;
    const cnt = Math.max(1, Number(log.count) || 1);
    const act = String(log.action || '').trim();
    const mdl = String(log.model || '').trim();
    if (containsBannedFaultWord(act) || containsBannedFaultWord(mdl)) continue;
    totalActionLogs += cnt;
    const pCode = PATHOLOGY_CODES.includes(log.pathology) ? log.pathology : 'C_execution';
    pathologyCounts[pCode] += cnt;
    if (act) addHit(act, 'action', cnt);
    if (mdl && mdl !== act) addHit(mdl, 'action', cnt);
  }

  const secondaryWarnings = [];
  for (const entry of byTag.values()) {
    entry.triggered = entry.totalCount >= th;
    if (entry.triggered) secondaryWarnings.push(entry);
  }
  secondaryWarnings.sort((a, b) => b.totalCount - a.totalCount || a.key.localeCompare(b.key, 'zh-CN'));

  return {
    threshold: th,
    byTag,
    secondaryWarnings,
    pathologyCounts,
    summary: {
      totalProblems,
      skippedReserve,
      totalFlashcards,
      totalActionLogs,
      warningCount: secondaryWarnings.length,
    },
  };
}

/** 异步读取全库 + 动作日志，计算统一病灶总账 */
export async function loadUnifiedLedger(deps = {}) {
  const dbRef = deps.db || (await import('./db.js')).db;
  const [problems, progress, reviews, cards] = await Promise.all([
    Array.isArray(deps.problems) ? deps.problems : dbRef.getAll('problems').catch(() => []),
    Array.isArray(deps.progress) ? deps.progress : dbRef.getAll('progress').catch(() => []),
    Array.isArray(deps.reviews) ? deps.reviews : dbRef.getAll('reviews').catch(() => []),
    Array.isArray(deps.cards) ? deps.cards : dbRef.getAll('cards').catch(() => []),
  ]);
  const actionLogs = Array.isArray(deps.actionLogs) ? deps.actionLogs : readActionLogs();
  const threshold = Number.isFinite(deps.threshold) ? deps.threshold : readExposureThresholdFromSettings();
  return aggregateUnifiedLedger({ problems, progress, reviews, cards, actionLogs, threshold });
}

/**
 * V2.0 按学科切分真实归因分布统计（纯函数）：
 * - 物理：P1~P4 四类卡点分布 + 25+1 封闭模型分布；
 * - 数学：五格表失分分布 + 10 类运算故障频次（含「本月第 N 次」）+ 10 秒验算小卡纸汇总；
 * - 现代文：A~J 十类阅读错因分布 + R1~R9 九类语言反常覆盖盲区统计。
 */
export function buildSubjectAttributionStats({
  problems = [],
  actionLogs = [],
  modernEssays = [],
  now = Date.now(),
} = {}) {
  const dNow = new Date(now);
  const monthStart = new Date(dNow.getFullYear(), dNow.getMonth(), 1).getTime();

  const fgProblems = (Array.isArray(problems) ? problems : []).filter(
    (p) => p && p.isReserve !== true && p.sourceArchiveOnly !== true && p.mistakeCardExt?.sourceArchiveOnly !== true
  );
  const logs = Array.isArray(actionLogs) ? actionLogs : [];

  // 1. 物理：P1~P4 卡点 + 25+1 模型分布
  const phyFaultCounts = new Map(PHYSICS_FAULTS.map((f) => [f.code, 0]));
  const phyModelCounts = new Map(PHYSICS_MODELS.map((m) => [m.name, 0]));
  let phyTotal = 0;

  for (const rec of fgProblems) {
    const subj = normalizeSubjectKey(rec?.subject || rec?.data?.meta?.subject || rec?.data?.fingerprint?.subject) || 'physics';
    if (subj !== 'physics') continue;
    phyTotal += 1;
    const ext = rec?.mistakeCardExt || rec?.data?.mistakeCardExt || {};
    if (phyFaultCounts.has(ext.pathology)) {
      phyFaultCounts.set(ext.pathology, phyFaultCounts.get(ext.pathology) + 1);
    }
    const lead = resolveProblemLeadModel(rec);
    if (lead && phyModelCounts.has(lead)) {
      phyModelCounts.set(lead, phyModelCounts.get(lead) + 1);
    }
  }
  for (const log of logs) {
    const subj = normalizeSubjectKey(log?.subject) || '';
    if (subj && subj !== 'physics') continue;
    const cnt = Math.max(1, Number(log?.count) || 1);
    if (phyFaultCounts.has(log?.pathology)) {
      phyFaultCounts.set(log.pathology, phyFaultCounts.get(log.pathology) + cnt);
    }
  }

  const physics = {
    totalProblems: phyTotal,
    faults: PHYSICS_FAULTS.map((f) => ({
      code: f.code,
      short: f.short,
      label: f.label,
      count: phyFaultCounts.get(f.code) || 0,
    })),
    modelDistribution: PHYSICS_MODELS.map((m) => ({
      name: m.name,
      role: m.role,
      groupLabel: m.groupLabel,
      count: phyModelCounts.get(m.name) || 0,
    })).sort((a, b) => b.count - a.count),
  };

  // 2. 数学：五格表失分分布 + 10 类运算故障频次（含本月第 N 次）+ 10 秒验算小卡纸
  const gridCounts = new Map(MATH_FIVE_GRIDS.map((g) => [g.key, 0]));
  const calcFaultTotal = new Map(MATH_CALC_FAULTS.map((f) => [f, 0]));
  const calcFaultMonth = new Map(MATH_CALC_FAULTS.map((f) => [f, 0]));
  const verifyActionsSet = new Set();
  let mathTotal = 0;

  const bumpCalcFault = (detail, ts, cnt = 1) => {
    const d = String(detail || '').trim();
    if (!d) return;
    for (const f of MATH_CALC_FAULTS) {
      if (d === f || d.includes(f)) {
        calcFaultTotal.set(f, (calcFaultTotal.get(f) || 0) + cnt);
        if (Number(ts) >= monthStart) {
          calcFaultMonth.set(f, (calcFaultMonth.get(f) || 0) + cnt);
        }
      }
    }
  };

  for (const rec of fgProblems) {
    const subj = normalizeSubjectKey(rec?.subject || rec?.data?.meta?.subject || rec?.data?.fingerprint?.subject);
    if (subj !== 'math') continue;
    mathTotal += 1;
    const ext = rec?.mistakeCardExt || rec?.data?.mistakeCardExt || {};
    const mb = rec?.data?.mathBook || {};
    const ts = Number(rec?.updatedAt || rec?.createdAt || 0);
    const detail = String(ext.mathFaultDetail || '').trim();

    let gridKey = String(ext.mathGrid || '').trim();
    if (!gridCounts.has(gridKey)) {
      if (MATH_CALC_FAULTS.some((f) => detail.includes(f))) gridKey = 'calc';
      else if (MATH_READING_FAULTS.some((f) => detail.includes(f))) gridKey = 'reading';
      else if (MATH_WRITING_FAULTS.some((f) => detail.includes(f))) gridKey = 'writing';
      else if (ext.pathology === 'A_knowledge') gridKey = 'knowledge';
      else if (ext.pathology === 'C_execution') gridKey = 'calc';
      else gridKey = 'retrieval';
    }
    gridCounts.set(gridKey, (gridCounts.get(gridKey) || 0) + 1);
    if (detail) bumpCalcFault(detail, ts, 1);

    const va = String(ext.verifyAction || mb.verifyAction || '').trim();
    if (va) verifyActionsSet.add(va);
  }

  for (const log of logs) {
    const subj = normalizeSubjectKey(log?.subject);
    if (subj !== 'math') continue;
    const cnt = Math.max(1, Number(log?.count) || 1);
    const ts = Number(log?.updatedAt || log?.createdAt || log?.at || 0);
    const act = String(log?.action || log?.model || '').trim();
    if (MATH_CALC_FAULTS.some((f) => act.includes(f))) {
      gridCounts.set('calc', (gridCounts.get('calc') || 0) + cnt);
      bumpCalcFault(act, ts, cnt);
    } else if (MATH_READING_FAULTS.some((f) => act.includes(f))) {
      gridCounts.set('reading', (gridCounts.get('reading') || 0) + cnt);
    } else if (MATH_WRITING_FAULTS.some((f) => act.includes(f))) {
      gridCounts.set('writing', (gridCounts.get('writing') || 0) + cnt);
    }
  }

  const math = {
    totalProblems: mathTotal,
    fiveGrids: MATH_FIVE_GRIDS.map((g) => ({
      key: g.key,
      code: g.code,
      label: g.label,
      count: gridCounts.get(g.key) || 0,
    })),
    calcFaults: MATH_CALC_FAULTS.map((name) => ({
      name,
      totalCount: calcFaultTotal.get(name) || 0,
      monthCount: calcFaultMonth.get(name) || 0,
    })).sort((a, b) => b.monthCount - a.monthCount || b.totalCount - a.totalCount),
    verifyActions: [...verifyActionsSet],
  };

  // 3. 现代文：A~J 十类阅读错因 + R1~R9 覆盖盲区
  const essays = Array.isArray(modernEssays) ? modernEssays : [];
  const modFaultCounts = new Map(CHINESE_READING_FAULTS.map((f) => [f.code, 0]));
  const anomStats = new Map(
    CHINESE_READING_ANOMALIES.map((a) => [a.code, { code: a.code, label: a.label || a.name || a.short, short: a.short || a.label || a.name, name: a.name || a.label || a.short, userCount: 0, aiCount: 0, totalCount: 0 }])
  );
  for (const e of essays) {
    for (const rf of Array.isArray(e?.readingFaults) ? e.readingFaults : []) {
      const code = String(rf?.code || '').trim().toUpperCase();
      if (modFaultCounts.has(code)) modFaultCounts.set(code, modFaultCounts.get(code) + 1);
    }
    for (const ann of Array.isArray(e?.annotations) ? e.annotations : []) {
      const code = String(ann?.anomalyCode || '').trim().toUpperCase();
      if (!anomStats.has(code)) continue;
      const entry = anomStats.get(code);
      entry.totalCount += 1;
      if (ann.source === 'ai') entry.aiCount += 1;
      else entry.userCount += 1;
    }
  }

  const modern = {
    essayCount: essays.length,
    readingFaults: CHINESE_READING_FAULTS.map((f) => ({
      code: f.code,
      name: f.name,
      count: modFaultCounts.get(f.code) || 0,
    })).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
    anomalyCoverage: [...anomStats.values()].map((a) => ({
      ...a,
      isBlindSpot: a.aiCount > 0 && a.userCount === 0,
    })),
  };

  return { physics, math, modern };
}
