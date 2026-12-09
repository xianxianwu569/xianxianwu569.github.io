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

/** 允许的阈值档位 */
export const THRESHOLD_OPTIONS = [2, 3];
/** 默认阈值 */
export const DEFAULT_THRESHOLD = 2;

/** 复习历史中代表「做错」的 result 值 */
const WRONG_RESULTS = new Set(['reset', 'fail']);

function cleanList(val) {
  if (Array.isArray(val)) return val.map((s) => String(s || '').trim()).filter(Boolean);
  const s = String(val || '').trim();
  return s ? [s] : [];
}

function normalizeThreshold(val) {
  const n = Number(val);
  return THRESHOLD_OPTIONS.includes(n) ? n : DEFAULT_THRESHOLD;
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
  if (leadModel.startsWith('其他')) leadModel = '';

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
