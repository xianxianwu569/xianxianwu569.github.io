/**
 * 四维加权相似度打分引擎（纯函数，无副作用，可单测）
 *
 * 【权重口径（任务 1.2）】
 * - 主/配角模型重合度  35%：leadModel + supportModels
 * - 坑点与屡错命中度  35%：pitfalls + triggerSignals
 * - 核心方法与知识点  20%：tools + knowledgePoints
 * - 难度契合度        10%：结合 difficulty 评分
 *
 * 【屡错加权（任务 3.3）】
 * 传入 `boost`（由 weakness-stats.js 产出的高频顽固点集合）时：
 * - 候选题命中顽固**坑点** → 坑点维度直接拉满（规格要求「额外加权至满额」）；
 * - 候选题命中顽固**模型** → 模型维度额外加分（封顶 1.0）；
 * - 候选题命中顽固**知识点** → 方法维度额外加分（封顶 1.0）。
 *
 * 【降级路径】
 * 前台错题大多没有 fingerprint（只有导入题库包或从电子书录入的题才有），
 * 此时用 topic + queryText 抽取词元做「伪指纹」匹配，保证四维结构与打分口径一致，
 * 不会因为缺指纹就退化成另一套算法。
 */

export const DIM_WEIGHTS = Object.freeze({
  model: 35,
  pitfall: 35,
  method: 20,
  difficulty: 10,
});

export const DIM_LABELS = Object.freeze({
  model: '模型重合',
  pitfall: '坑点/信号',
  method: '方法/知识点',
  difficulty: '难度契合',
});

/** 命中顽固坑点时该维度的额外加权（直接拉满） */
export const PITFALL_BOOST_FULL = 1;
/** 命中顽固模型时模型维度的额外加分 */
export const MODEL_BOOST_BONUS = 0.35;
/** 命中顽固知识点时方法维度的额外加分 */
export const KNOWLEDGE_BOOST_BONUS = 0.3;

/** 低于该长度的词元只做全等匹配，避免「力」「场」这类单字造成泛匹配 */
const MIN_SUBSTRING_LEN = 3;

/**
 * 降级召回维度的权重（**不计入 DIM_WEIGHTS**，四维口径与既有断言保持不变）。
 * 仅在查询侧缺指纹（或指纹为空壳）时额外叠加，封顶 100。
 */
export const FALLBACK_WEIGHT = 60;

/** 关键词命中达到该条数即视为满分，避免长题干稀释命中率 */
const FALLBACK_KW_CAP = 8;
/** 专题命中达到该条数即视为满分 */
const FALLBACK_TOPIC_CAP = 4;
/** 专题完全对不上时的衰减系数 —— 坚持「同科同专题」，绝不跨专题硬凑 */
const TOPIC_MISMATCH_DECAY = 0.15;

/** CJK 连续片段 */
const CJK_RUN_RE = /[\u4e00-\u9fff]+/g;
/** ASCII 词（sin / cos / f / x 之类） */
const ASCII_WORD_RE = /[a-z][a-z0-9_]{1,}/g;

/**
 * 从自由文本抽取「关键词集合」：中文取二元字组，英文/公式取单词。
 *
 * 【为什么不用 extractTerms】中文题干往往整句无空格（"含指数与三角函数的切线方程…"），
 * `extractTerms` 会把它当成 1 个超长词元，与候选题的章节名（"导数-切线与公切线"）
 * 永远匹配不上 —— 这正是存量无指纹错题被打成 0 分的原因。
 *
 * @param {string} text
 * @returns {Set<string>}
 */
export function extractKeywords(text) {
  const s = String(text || '').toLowerCase();
  const out = new Set();
  for (const w of s.match(ASCII_WORD_RE) || []) out.add(w);
  for (const run of s.match(CJK_RUN_RE) || []) {
    if (run.length === 1) {
      out.add(run);
      continue;
    }
    for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2));
  }
  return out;
}

/**
 * 集合覆盖率（带上限）：命中 cap 条即满分，避免长文本稀释。
 * @param {Set<string>} query
 * @param {Set<string>} cand
 * @param {number} cap
 * @returns {{ratio: number, hits: string[]}}
 */
function coverage(query, cand, cap) {
  if (!query.size || !cand.size) return { ratio: 0, hits: [] };
  const hits = [];
  for (const k of query) if (cand.has(k)) hits.push(k);
  const need = Math.max(1, Math.min(query.size, cap));
  return { ratio: Math.min(1, hits.length / need), hits };
}

/** 查询侧是否属于「无指纹 / 空壳指纹」需要降级召回 */
export function isDegradedQuery(query = {}) {
  const fp = query?.fingerprint;
  if (!fp || typeof fp !== 'object') return true;
  const hasAny =
    String(fp.leadModel || '').trim() ||
    (Array.isArray(fp.pitfalls) && fp.pitfalls.length) ||
    (Array.isArray(fp.triggerSignals) && fp.triggerSignals.length) ||
    (Array.isArray(fp.tools) && fp.tools.length) ||
    (Array.isArray(fp.supportModels) && fp.supportModels.length);
  return !hasAny;
}

/** 候选题的「专题文本」：章节名 / 主角模型 / 标题 / 主题 */
function candTopicText(candidate, candFp) {
  const fp = candidate?.fingerprint || {};
  return [
    fp.subPattern,
    candFp.leadModel,
    candidate?.title,
    candidate?.topic,
    ...(candFp.supportModels || []),
  ]
    .filter(Boolean)
    .join(' ');
}

/** 候选题的「全文检索文本」 */
function candFullText(candidate, candFp) {
  const fp = candidate?.fingerprint || {};
  return [
    fp.subPattern,
    candFp.leadModel,
    candidate?.title,
    candidate?.topic,
    candidate?.bookName,
    candidate?.source,
    candidate?.stem,
    candidate?.idea,
    ...(candFp.tools || []),
    ...(candFp.pitfalls || []),
    ...(candFp.triggerSignals || []),
    ...(candFp.knowledgePoints || []),
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * 降级召回维度：学科 + 专题标签 + 题干/标题关键词。
 *
 * 【红线】学科过滤由调用方（getReservePool / findSimilarPastPapers）保证；
 * 这里再守一道「专题必须对得上」——专题完全无交集时大幅衰减，绝不跨专题硬凑。
 *
 * @param {object} query
 * @param {object} candidate
 * @param {object} candFp scoreCandidate() 已规范化的候选指纹
 * @returns {{score: number, hits: string[], topicHit: number, kwHit: number}}
 */
export function scoreFallbackDim(query, candidate, candFp) {
  const qTopic = extractKeywords(`${query?.topic || ''}`);
  const qFull = extractKeywords(`${query?.topic || ''} ${query?.queryText || ''} ${query?.title || ''}`);
  const cTopic = extractKeywords(candTopicText(candidate, candFp));
  const cFull = extractKeywords(candFullText(candidate, candFp));

  const topic = coverage(qTopic, cTopic, FALLBACK_TOPIC_CAP);
  const kw = coverage(qFull, cFull, FALLBACK_KW_CAP);

  let score = topic.ratio * 0.6 + kw.ratio * 0.4;
  const hits = [];
  if (topic.ratio > 0) {
    const name = String(candidate?.fingerprint?.subPattern || candFp.leadModel || candidate?.title || '').trim();
    hits.push(`同专题：${name || '命中'}`);
  }
  if (kw.hits.length) hits.push(`题干关键词命中 ${kw.hits.length} 处（${kw.hits.slice(0, 3).join(' / ')}）`);

  // 专题对不上 → 衰减，不硬凑
  if (qTopic.size && topic.ratio === 0) {
    score *= TOPIC_MISMATCH_DECAY;
    hits.push('专题未见交集，已降权');
  }

  return { score: Math.max(0, Math.min(1, score)), hits, topicHit: topic.ratio, kwHit: kw.ratio };
}

function norm(s) {
  return String(s || '')
    .replace(/\s+/g, '')
    .replace(/[（）()【】\[\]·・,，。；;：:！!？?"'“”‘’]/g, '')
    .toLowerCase();
}

function toCleanList(val) {
  if (Array.isArray(val)) return val.map((s) => String(s || '').trim()).filter(Boolean);
  const s = String(val || '').trim();
  return s ? [s] : [];
}

/**
 * 从自由文本抽取检索词元（与 past-papers.js 既有切词口径保持一致）
 * @param {string} text
 * @returns {string[]}
 */
export function extractTerms(text) {
  return String(text || '')
    .split(/[\s,，。、；;：:！？!?（）()【】\[\]→·]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && !/^\d+$/.test(s));
}

/**
 * 判定两个词元是否命中：全等，或（长度足够时）双向包含。
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function termsHit(a, b) {
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= MIN_SUBSTRING_LEN && nb.includes(na)) return true;
  if (nb.length >= MIN_SUBSTRING_LEN && na.includes(nb)) return true;
  return false;
}

/**
 * 计算查询词元列表对候选词元列表的重合度。
 * @param {string[]} queryItems
 * @param {string[]} candItems
 * @returns {{ratio: number, hits: string[]}} ratio ∈ [0,1]
 */
export function overlapRatio(queryItems, candItems) {
  const q = toCleanList(queryItems);
  const c = toCleanList(candItems);
  if (!q.length || !c.length) return { ratio: 0, hits: [] };
  const hits = [];
  for (const qi of q) {
    if (c.some((ci) => termsHit(qi, ci))) hits.push(qi);
  }
  return { ratio: hits.length / q.length, hits };
}

/**
 * 把检索入参规范化为统一的「查询指纹」。
 * 真实指纹优先；缺失时用 topic + queryText 词元兜底。
 *
 * @param {{fingerprint?: object|null, topic?: string, queryText?: string}} query
 * @returns {{leadModel: string, supportModels: string[], pitfalls: string[], triggerSignals: string[],
 *            tools: string[], knowledgePoints: string[], difficulty: number|null, terms: string[], hasRealFingerprint: boolean}}
 */
export function buildQueryFingerprint(query = {}) {
  const fp = query?.fingerprint && typeof query.fingerprint === 'object' ? query.fingerprint : null;
  const terms = extractTerms(`${query?.topic || ''} ${query?.queryText || ''}`);
  const topic = String(query?.topic || '').trim();

  if (!fp) {
    return {
      leadModel: topic,
      supportModels: [],
      pitfalls: terms,
      triggerSignals: terms,
      tools: terms,
      knowledgePoints: [],
      difficulty: null,
      terms,
      hasRealFingerprint: false,
    };
  }

  return {
    leadModel: String(fp.leadModel || '').trim() || topic,
    supportModels: toCleanList(fp.supportModels),
    pitfalls: [...toCleanList(fp.pitfalls), ...terms],
    triggerSignals: [...toCleanList(fp.triggerSignals), ...terms],
    tools: toCleanList(fp.tools),
    knowledgePoints: toCleanList(fp.knowledgePoints),
    difficulty: Number.isFinite(Number(fp.difficulty)) ? Number(fp.difficulty) : null,
    terms,
    hasRealFingerprint: true,
  };
}

/** 归一化 boost 入参，容忍 Set / Array / Map / 普通对象 */
function toBoostSet(val) {
  if (!val) return new Set();
  if (val instanceof Set) return val;
  if (Array.isArray(val)) return new Set(val.map((s) => String(s || '').trim()).filter(Boolean));
  if (val instanceof Map) return new Set([...val.keys()].map((s) => String(s || '').trim()).filter(Boolean));
  if (typeof val === 'object') return new Set(Object.keys(val));
  return new Set();
}

/**
 * 规范化 boost 结构：{ leadModel: Set, pitfalls: Set, knowledgePoints: Set }
 * @param {object} boost
 */
export function normalizeBoost(boost) {
  return {
    leadModel: toBoostSet(boost?.leadModel),
    pitfalls: toBoostSet(boost?.pitfalls),
    knowledgePoints: toBoostSet(boost?.knowledgePoints),
  };
}

/**
 * 模型维度（35%）：主角模型 + 配角模型重合度
 */
function scoreModelDim(qFp, candFp, boost) {
  const hits = [];
  let score = 0;

  if (qFp.leadModel && candFp.leadModel && termsHit(qFp.leadModel, candFp.leadModel)) {
    score += 0.75;
    hits.push(`同主角模型：${candFp.leadModel}`);
  }

  const supOverlap = overlapRatio(
    [...qFp.supportModels, qFp.leadModel].filter(Boolean),
    [...candFp.supportModels, candFp.leadModel].filter(Boolean)
  );
  if (supOverlap.hits.length) {
    score += Math.min(0.25, 0.25 * supOverlap.ratio);
    if (!hits.length || candFp.supportModels.length) hits.push(`含共同配角接口：${supOverlap.hits.slice(0, 2).join(' / ')}`);
  }

  // 屡错加权：候选题主角模型是高频顽固点
  if (candFp.leadModel && boost.leadModel.has(candFp.leadModel)) {
    score += MODEL_BOOST_BONUS;
    hits.push(`🔥 顽固模型：${candFp.leadModel}`);
  }

  return { score: Math.min(1, score), hits, boosted: Boolean(candFp.leadModel && boost.leadModel.has(candFp.leadModel)) };
}

/**
 * 坑点与信号维度（35%）：pitfalls + triggerSignals
 * 命中顽固坑点时直接拉满。
 */
function scorePitfallDim(qFp, candFp, boost) {
  const hits = [];
  const pit = overlapRatio(qFp.pitfalls, candFp.pitfalls);
  const sig = overlapRatio(qFp.triggerSignals, candFp.triggerSignals);

  // 坑点权重 0.6、触发信号权重 0.4（两者同属「命题人怎么设坑」这一维）
  let score = pit.ratio * 0.6 + sig.ratio * 0.4;
  if (pit.hits.length) hits.push(`同坑点：${pit.hits.slice(0, 2).join(' / ')}`);
  if (sig.hits.length) hits.push(`同触发信号：${sig.hits.slice(0, 2).join(' / ')}`);

  const boostedPitfalls = candFp.pitfalls.filter((p) => boost.pitfalls.has(p));
  const boosted = boostedPitfalls.length > 0;
  if (boosted) {
    score = PITFALL_BOOST_FULL;
    hits.unshift(`🔥 顽固坑点：${boostedPitfalls.slice(0, 2).join(' / ')}`);
  }

  return { score: Math.min(1, score), hits, boosted };
}

/**
 * 方法与知识点维度（20%）：tools + knowledgePoints
 */
function scoreMethodDim(qFp, candFp, boost) {
  const hits = [];
  const tool = overlapRatio(qFp.tools, candFp.tools);
  const kp = overlapRatio(qFp.knowledgePoints, candFp.knowledgePoints);

  let score = tool.ratio * 0.6 + kp.ratio * 0.4;
  if (tool.hits.length) hits.push(`同工具：${tool.hits.slice(0, 2).join(' / ')}`);
  if (kp.hits.length) hits.push(`同知识点：${kp.hits.slice(0, 2).join(' / ')}`);

  const boostedKp = candFp.knowledgePoints.filter((k) => boost.knowledgePoints.has(k));
  const boosted = boostedKp.length > 0;
  if (boosted) {
    score += KNOWLEDGE_BOOST_BONUS;
    hits.unshift(`🔥 顽固知识点：${boostedKp.slice(0, 2).join(' / ')}`);
  }

  return { score: Math.min(1, score), hits, boosted };
}

/**
 * 难度契合维度（10%）：难度差越小越契合。
 * 查询难度未知时给中性分 0.5，不惩罚也不奖励。
 */
function scoreDifficultyDim(qDiff, candDiff) {
  if (qDiff === null || qDiff === undefined || !Number.isFinite(Number(qDiff))) {
    return { score: 0.5, hits: ['难度未知，按中性计分'], boosted: false };
  }
  const d = Math.abs(Number(qDiff) - Number(candDiff));
  const score = Math.max(0, 1 - d / 4);
  const hits = d === 0 ? [`难度完全一致（${candDiff} 级）`] : d <= 1 ? [`难度相近（差 ${d} 级）`] : [];
  return { score, hits, boosted: false };
}

/**
 * 对一条候选题做四维加权打分。
 *
 * @param {object} query 检索入参 {fingerprint?, topic?, queryText?}
 * @param {object} candidate 候选题（储备题条目或 pastPapers 记录，需带 fingerprint 或可退化字段）
 * @param {{boost?: object}} [opts]
 * @returns {{matchPct: number, dims: object, hits: string[], boosted: boolean, reasons: string[]}}
 */
export function scoreCandidate(query, candidate, opts = {}) {
  const qFp = buildQueryFingerprint(query);
  const boost = normalizeBoost(opts.boost);
  const fp = candidate?.fingerprint && typeof candidate.fingerprint === 'object' ? candidate.fingerprint : {};

  const candFp = {
    leadModel: String(fp.leadModel || candidate?.topic || candidate?.modelRole?.main || '').trim(),
    supportModels: toCleanList(fp.supportModels || candidate?.modelRole?.supporting),
    pitfalls: toCleanList(fp.pitfalls || candidate?.pitfalls),
    triggerSignals: toCleanList(fp.triggerSignals || candidate?.anchors || candidate?.modelRole?.freeConditions),
    tools: toCleanList(fp.tools || candidate?.toolSkeleton),
    knowledgePoints: toCleanList(fp.knowledgePoints),
    difficulty: Number.isFinite(Number(fp.difficulty))
      ? Number(fp.difficulty)
      : Number.isFinite(Number(candidate?.difficulty))
        ? Number(candidate.difficulty)
        : 3,
  };

  const model = scoreModelDim(qFp, candFp, boost);
  const pitfall = scorePitfallDim(qFp, candFp, boost);
  const method = scoreMethodDim(qFp, candFp, boost);
  const difficulty = scoreDifficultyDim(qFp.difficulty, candFp.difficulty);

  const dims = {};
  let total = 0;
  for (const [key, dim] of Object.entries({ model, pitfall, method, difficulty })) {
    const w = DIM_WEIGHTS[key];
    const contrib = dim.score * w;
    total += contrib;
    dims[key] = {
      label: DIM_LABELS[key],
      weight: w,
      score: Number(dim.score.toFixed(4)),
      /** 该维度折算到 100 分制的得分 */
      pct: Math.round(contrib),
      hits: dim.hits,
      boosted: dim.boosted,
    };
  }

  // ---- 降级召回：查询侧无指纹 / 空壳指纹时，额外叠加「专题 + 关键词」维度 ----
  const degraded = isDegradedQuery(query);
  let fallback = null;
  if (degraded) {
    fallback = scoreFallbackDim(query, candidate, candFp);
    const contrib = fallback.score * FALLBACK_WEIGHT;
    total += contrib;
    dims.fallback = {
      label: '专题/关键词降级',
      weight: FALLBACK_WEIGHT,
      score: Number(fallback.score.toFixed(4)),
      pct: Math.round(contrib),
      hits: fallback.hits,
      boosted: false,
    };
  }

  const matchPct = Math.max(0, Math.min(100, Math.round(total)));
  const hits = [
    ...model.hits,
    ...pitfall.hits,
    ...method.hits,
    ...difficulty.hits,
    ...(fallback ? fallback.hits : []),
  ];
  const boosted = model.boosted || pitfall.boosted || method.boosted;

  return {
    matchPct,
    dims,
    hits,
    boosted,
    /** 本次打分是否走了降级召回路径（供界面与测试判断） */
    degraded,
    /** 供界面展示的精简命中理由（最多 3 条，顽固点优先） */
    reasons: hits.filter((h) => h.startsWith('🔥')).concat(hits.filter((h) => !h.startsWith('🔥'))).slice(0, 3),
  };
}

/**
 * 批量打分并按 matchPct 降序排序。
 * @param {object} query
 * @param {Array<object>} candidates
 * @param {{boost?: object, minPct?: number, excludeIds?: Set|Array}} [opts]
 * @returns {Array<object>} 形如 {item, matchPct, dims, hits, boosted, reasons}
 */
export function scoreAndRank(query, candidates, opts = {}) {
  const exclude = opts.excludeIds instanceof Set ? opts.excludeIds : new Set(opts.excludeIds || []);
  const minPct = Number.isFinite(opts.minPct) ? opts.minPct : 0;
  const out = [];
  for (const item of Array.isArray(candidates) ? candidates : []) {
    if (item?.id && exclude.has(item.id)) continue;
    const s = scoreCandidate(query, item, { boost: opts.boost });
    if (s.matchPct < minPct) continue;
    out.push({ item, ...s });
  }
  out.sort((a, b) => b.matchPct - a.matchPct);
  return out;
}
