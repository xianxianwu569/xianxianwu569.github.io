/**
 * 「今日训练台」双引擎纯函数核心（Task 3）
 *
 * 引擎 A · 盲牌挑刀（严防上帝视角）：
 *  - `buildBlindCardPayload()`：物理剥离书名、页码、章节、模型标签、四格卡与步骤，确保裸题 DOM 零泄露；
 *  - `buildCrossChapterBlindQueue()`：Day 1 跨章节全裸 60 秒检索队列（优先活性错题，再补储备题）；
 *  - `buildHeterogeneousMixBatch()`：同专题「异法混排」，锁定 `topicDomain`，
 *    严格按 25%～35% 目标 `leadModel` + 65%～75% 同专题不同 `leadModel` 干扰题抽题洗牌。
 *
 * 引擎 B · 明牌用刀（单点动作连打 + A4 2×3 无提示画图纸）：
 *  - `selectActionDrillBatch()`：硬门槛命中目标 `supportModels`，优先带图题与 `difficulty <= maxDifficulty`；
 *  - `commitPartialDrillSession()`：落位题库复用池，仅写 `drilledActions` + `lastDrilledAt`，**绝不写 `fullDone = true`**；
 *  - `buildActionSheet2x3PrintHtml()`：精确 2 列 × 3 行单页 A4 无提示画图纸（零页脚、零提示线、不跨页）。
 */
import { escapeHTML, stripLeadingQuestionIndex } from './dom.js';
import { renderRichText } from './tex.js';
import {
  cleanStudyText,
  safeTruncateRichText,
  countEffectiveChars,
  isNoiseOrChapterLabel,
  extractFirstCleanSentence,
  locateClauseForCue,
  renderHighlightedStemHtml,
  filterRealSubQuestions,
} from './text-clean.js';
import { resolveProblemStemImages, collectReserveStemImages } from './image-resolver.js';

export {
  cleanStudyText,
  safeTruncateRichText,
  countEffectiveChars,
  locateClauseForCue,
  renderHighlightedStemHtml,
};
import { inferTopicDomainFromDictionary } from './reserve-bank.js';
import { normalizeSubjectKey, getSubjectDictionary } from './taxonomy-dictionary.js';
import { normalizeMistakeCard } from './mistake-card.js';
import { recordPartialDrill, recordPartialDrillInPool } from './bank-usage.js';
import { excludeReserveDerived } from './review-enroll.js';
import { isDue, startOfDay, DAY } from './review.js';
import { isDualTrackDue, getStarReviewLane, getEffectiveNextDue, TRACK_RETRIEVAL } from './dual-track-review.js';
import { isPointDue, isPointFinished } from './classical.js';
import { inferSubject } from './schema.js';

export const BLIND_TIMER_SECONDS = 60;
export const MIX_TARGET_MIN_RATIO = 0.25;
export const MIX_TARGET_MAX_RATIO = 0.35;
export const ACTION_SHEET_COUNT = 6;

/** 格式化 60 秒倒计时（如 00:60 / 00:09） */
export function formatCountdown(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/** 轻量可复现洗牌（不传 rng 时用 Math.random） */
export function shuffleList(list, rng = Math.random) {
  const arr = [...(Array.isArray(list) ? list : [])];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * 统一解析候选条目（支持前台 problems 记录与后台 reserve-bank 储备题）的元信息，
 * 供内部路由与揭晓后复盘使用；裸题展示阶段**绝不**直接渲染这些字段！
 */
export function inspectTrainingItemMeta(item) {
  if (!item || typeof item !== 'object') return null;
  const isForeground = Boolean((item.data && item.data.problem) || (item.mistakeCardExt && item.isReserve !== true));
  if (isForeground) {
    const card = normalizeMistakeCard(item);
    const p = item.data?.problem || {};
    const rawStem = (p.sentences || []).map((s) => stripLeadingQuestionIndex(s.text)).join('\n') || item.ocrText || item.stem || '';
    const stem = cleanStudyText(rawStem, { stripQuestionIndex: true });
    const subQuestions = filterRealSubQuestions(p.subQuestions || [])
      .map((q) => cleanStudyText(stripLeadingQuestionIndex(q.text)))
      .filter(Boolean);
    const options = (p.options || []).map((o) => ({ key: o.key, text: cleanStudyText(o.text, { stripTrailingDangle: false }) }));
    const topicDomain =
      item.data?.fingerprint?.topicDomain ||
      inferTopicDomainFromDictionary(card.subject, card.leadModel, '') ||
      '';
    const rawAnalysis =
      item.data?.calculation?.analysis ||
      item.data?.calculation?.derivation?.summary ||
      item.analysis ||
      '';
    return {
      id: item.id,
      sourceKind: 'foreground',
      subject: card.subject,
      topicDomain,
      leadModel: card.leadModel,
      supportModels: card.supportModels,
      difficulty: card.difficulty,
      stem,
      analysis: cleanStudyText(rawAnalysis, { stripMarkdownHeading: true }),
      subQuestions,
      options,
      images: resolveProblemStemImages(item), // 同步保留书本原图 / 内联图（上传 blob 由视图层合并）
      sourceLabel: item.data?.meta?.source || '我的错题',
      wrongChain: cleanStudyText(card.wrongChain, { stripMarkdownHeading: true, stripTrailingDangle: false }),
      rightChain: cleanStudyText(card.rightChain, { stripMarkdownHeading: true, stripTrailingDangle: false }),
      triggerSignals: card.triggerSignals,
      relaySteps: card.relaySteps,
      raw: item,
    };
  }

  // 后台储备题（reserve-bank.js 规范化产物）
  const fp = item.fingerprint || {};
  const subject = normalizeSubjectKey(item.subject || fp.subject) || 'physics';
  const leadModel = String(fp.leadModel || item.leadModel || '').trim();
  const supportModels = Array.isArray(fp.supportModels) ? fp.supportModels.filter(Boolean) : [];
  const topicDomain =
    String(item.topicDomain || fp.topicDomain || '').trim() ||
    inferTopicDomainFromDictionary(subject, leadModel, fp.subPattern || '') ||
    '';
  const fallbackImgs = collectReserveStemImages(item);

  const cleanSkelRaw = cleanStudyText(fp.skeleton || '', { stripMarkdownHeading: true, stripTrailingDangle: false });
  const cleanSkel = !isNoiseOrChapterLabel(cleanSkelRaw) ? cleanSkelRaw : '';
  const cleanAnalysis = cleanStudyText(item.analysis || '', { stripMarkdownHeading: true });
  const analysisLead = extractFirstCleanSentence(item.analysis || '', 130);
  const cleanTools = Array.isArray(fp.tools)
    ? fp.tools.map((t) => cleanStudyText(t, { stripTrailingDangle: false })).filter(Boolean)
    : [];
  const cleanPitfalls = Array.isArray(fp.pitfalls)
    ? fp.pitfalls.map((p) => cleanStudyText(p, { stripTrailingDangle: false })).filter((p) => p && !isNoiseOrChapterLabel(p))
    : [];
  const cleanTriggers = Array.isArray(fp.triggerSignals)
    ? fp.triggerSignals.map((t) => cleanStudyText(t, { stripTrailingDangle: false })).filter((t) => t && !isNoiseOrChapterLabel(t))
    : [];

  const relaySteps = [
    cleanSkel ? `核心骨架：${cleanSkel}` : '',
    analysisLead ? `思路切入：${analysisLead}` : '',
    cleanTools.length ? `优先工具：${cleanTools.join(' / ')}` : '',
    cleanPitfalls.length ? `避坑提醒：${cleanPitfalls.join('；')}` : '',
  ].filter(Boolean);

  const fallbackRight =
    cleanSkel ||
    analysisLead ||
    (leadModel && cleanTools.length
      ? `识别核心模型【${leadModel}】，优先调用「${cleanTools.join(' + ')}」列出首步核心方程`
      : leadModel
        ? `识别核心模型【${leadModel}】，先定研究对象与受力/过程边界再列核心方程`
        : '');

  return {
    id: item.id,
    sourceKind: 'reserve',
    subject,
    topicDomain,
    leadModel,
    supportModels,
    difficulty: Number(fp.difficulty) || 3,
    stem: cleanStudyText(item.stem || '', { stripQuestionIndex: true }),
    analysis: cleanAnalysis,
    subQuestions: [],
    options: [],
    images: fallbackImgs,
    sourceLabel: [item.bookName || item.source || '', item.printedPage ? `P${item.printedPage}` : '', item.qKey ? `第${item.qKey}题` : ''].filter(Boolean).join(' · '),
    wrongChain: cleanPitfalls.length ? cleanPitfalls.join('；') : '',
    rightChain: fallbackRight,
    triggerSignals: cleanTriggers,
    relaySteps,
    raw: item,
  };
}

/**
 * 盲牌裸题去标签载荷（严防上帝视角红线）：
 * 仅保留 `id`、`stem`、`subQuestions`、`options`、`images`；
 * **物理剥离** `bookName`、`printedPage`、`source`、`subPattern`、`topicDomain`、
 * `leadModel`、`supportModels`、`wrongChain`、`rightChain`、`triggerSignals`、`relaySteps`、`title`。
 */
export function buildBlindCardPayload(item) {
  const meta = inspectTrainingItemMeta(item);
  if (!meta) return null;
  // 清洗题干开头可能带有的题号/书名标记，防止泄露章节信息
  const cleanStem = stripLeadingQuestionIndex(meta.stem || '');
  return Object.freeze({
    id: meta.id,
    sourceKind: meta.sourceKind,
    stem: cleanStem,
    subQuestions: [...meta.subQuestions],
    options: meta.options.map((o) => ({ key: o.key, text: o.text })),
    images: meta.images.map((im) => (typeof im === 'string' ? { src: im } : { src: im.src, w: im.w, h: im.h })),
  });
}

/**
 * 跨章节全裸 60 秒检索队列（Day 1 主力）：
 * 优先抽前台活性错题，不足时可按需用储备题补足，全程跨章节洗牌。
 */
export function buildCrossChapterBlindQueue(foregroundProblems = [], reservePool = [], { subject = 'all', limit = 10, rng = Math.random } = {}) {
  const fg = (Array.isArray(foregroundProblems) ? foregroundProblems : [])
    .filter((p) => p && p.isReserve !== true)
    .map(inspectTrainingItemMeta)
    .filter((m) => m && m.stem && (subject === 'all' || m.subject === subject));

  const picked = shuffleList(fg, rng).slice(0, limit);
  if (picked.length < Math.min(limit, 5) && Array.isArray(reservePool) && reservePool.length) {
    const need = Math.min(limit, 6) - picked.length;
    const have = new Set(picked.map((x) => x.id));
    const resCands = reservePool
      .map(inspectTrainingItemMeta)
      .filter((m) => m && m.stem && !have.has(m.id) && (subject === 'all' || m.subject === subject));
    picked.push(...shuffleList(resCands, rng).slice(0, need));
  }
  return shuffleList(picked, rng).map((meta) => ({
    meta,
    blind: buildBlindCardPayload(meta.raw),
  }));
}

/**
 * 同专题「异法混排」（预警 / 周末专项）：
 * - 锁定同一 `topicDomain`；
 * - 严格按 **25%～35% 目标 `leadModel`** + **65%～75% 同专题不同 `leadModel` 干扰题** 抽题洗牌；
 * - 干扰题硬门槛：`cand.topicDomain === topicDomain && cand.leadModel !== targetLeadModel`。
 * - 返回 `{ topicDomain, targetLeadModel, items, stats: { total, targetCount, distractorCount, targetRatio } }`。
 */
export function buildHeterogeneousMixBatch(
  pool = [],
  { subject = 'physics', topicDomain = '', targetLeadModel = '', count = 8, excludeIds = [], rng = Math.random } = {}
) {
  const subj = normalizeSubjectKey(subject) || 'physics';
  const excl = new Set(Array.isArray(excludeIds) ? excludeIds : []);
  const targetModel = String(targetLeadModel || '').trim();
  const resolvedTopic =
    String(topicDomain || '').trim() ||
    inferTopicDomainFromDictionary(subj, targetModel, '') ||
    getSubjectDictionary(subj)?.topics?.[0]?.name ||
    '';

  const allMeta = (Array.isArray(pool) ? pool : [])
    .map(inspectTrainingItemMeta)
    .filter((m) => m && m.stem && m.subject === subj && !excl.has(m.id));

  // 同专题池
  const sameTopic = allMeta.filter((m) => m.topicDomain === resolvedTopic);

  const isTarget = (m) => {
    if (!targetModel) return false;
    return m.leadModel === targetModel;
  };

  // 硬门槛：同专题且 leadModel 明确不同（绝不拿目标模型冒充干扰题）
  const targetPool = shuffleList(sameTopic.filter(isTarget), rng);
  const distractorPool = shuffleList(
    sameTopic.filter((m) => m.leadModel && m.leadModel !== targetModel),
    rng
  );

  // 目标题数量严格落在 25% ~ 35% 区间（如 8 题 -> 2~3 题，默认 30%）
  const desiredTotal = Math.max(4, Math.min(12, Number(count) || 8));
  let targetQuota = Math.max(1, Math.round(desiredTotal * 0.3));
  // 校验比例在 [0.25, 0.35] 内
  if (targetQuota / desiredTotal < MIX_TARGET_MIN_RATIO) targetQuota = Math.ceil(desiredTotal * MIX_TARGET_MIN_RATIO);
  if (targetQuota / desiredTotal > MIX_TARGET_MAX_RATIO) targetQuota = Math.floor(desiredTotal * MIX_TARGET_MAX_RATIO);
  const distractorQuota = desiredTotal - targetQuota;

  const pickedTargets = targetPool.slice(0, targetQuota);
  const pickedDistractors = distractorPool.slice(0, distractorQuota);

  // 若某一侧库存略少，按 30% 比例等比收缩，保持真异法且比例稳定
  let finalTargets = pickedTargets;
  let finalDistractors = pickedDistractors;
  if (finalTargets.length > 0 && finalDistractors.length > 0) {
    // 保证 targetRatio 尽量不超 0.35（即 distractor 至少约为 target * 2）
    const maxAllowedTargets = Math.max(1, Math.floor((finalDistractors.length * MIX_TARGET_MAX_RATIO) / (1 - MIX_TARGET_MAX_RATIO) + 1e-6));
    if (finalTargets.length > maxAllowedTargets) {
      finalTargets = finalTargets.slice(0, maxAllowedTargets);
    }
  }

  const combined = shuffleList(
    [
      ...finalTargets.map((meta) => ({ meta, role: 'target', blind: buildBlindCardPayload(meta.raw) })),
      ...finalDistractors.map((meta) => ({ meta, role: 'distractor', blind: buildBlindCardPayload(meta.raw) })),
    ],
    rng
  );

  const total = combined.length;
  const targetCount = finalTargets.length;
  const distractorCount = finalDistractors.length;

  return {
    subject: subj,
    topicDomain: resolvedTopic,
    targetLeadModel: targetModel,
    items: combined,
    stats: {
      total,
      targetCount,
      distractorCount,
      targetRatio: total > 0 ? Number((targetCount / total).toFixed(3)) : 0,
    },
  };
}

/**
 * 引擎 B · 明牌用刀：单点动作 6 题连打抽取器
 * 硬门槛：优先严格命中 `supportModels`；优先带原图题 + `difficulty <= maxDifficulty`。
 * 忽略 `leadModel` 与综合相似度总分（聚焦同一局部动作）。
 */
export function selectActionDrillBatch(
  pool = [],
  { subject = 'physics', actionName = '', maxDifficulty = 5, count = ACTION_SHEET_COUNT, excludeIds = [], lockedIds = [], rng = Math.random } = {}
) {
  const subj = normalizeSubjectKey(subject) || 'physics';
  const act = String(actionName || '').trim();
  const lockedList = Array.isArray(lockedIds) ? lockedIds.filter(Boolean) : [...(lockedIds || [])].filter(Boolean);
  const lockedSet = new Set(lockedList);
  const excl = new Set(Array.isArray(excludeIds) ? excludeIds : []);
  const maxD = Number.isFinite(Number(maxDifficulty)) ? Number(maxDifficulty) : 5;

  const subjMeta = (Array.isArray(pool) ? pool : [])
    .map(inspectTrainingItemMeta)
    .filter((m) => m && m.stem && m.subject === subj);

  // 先提取被用户勾选锁定的题目（按 lockedList 顺序保留，换一批绝不丢失）
  const metaById = new Map(subjMeta.map((m) => [m.id, m]));
  const lockedEntries = [];
  for (const lid of lockedList) {
    const m = metaById.get(lid);
    if (m) lockedEntries.push({ meta: m, matchKind: 'locked', locked: true });
  }

  const allMeta = subjMeta.filter((m) => !lockedSet.has(m.id) && !excl.has(m.id));

  // 第一级：严格命中 supportModels 且 difficulty <= maxDifficulty
  const strictHits = allMeta.filter(
    (m) => m.supportModels.some((s) => s === act || s.includes(act) || act.includes(s)) && m.difficulty <= maxD
  );
  // 第二级：严格命中 supportModels（不限难度，防止低星库偏少）
  const strictAnyDiff = allMeta.filter(
    (m) => m.supportModels.some((s) => s === act || s.includes(act) || act.includes(s)) && m.difficulty > maxD
  );
  // 第三级兜底（针对尚未完成外置覆盖层校准的原始题库）：命中 leadModel / tools / 题干关键词
  const softHits = act
    ? allMeta.filter((m) => {
        if (strictHits.includes(m) || strictAnyDiff.includes(m)) return false;
        const tools = Array.isArray(m.raw?.fingerprint?.tools) ? m.raw.fingerprint.tools.join(' ') : '';
        const hay = `${m.leadModel} ${tools} ${m.stem}`;
        return hay.includes(act) && m.difficulty <= maxD;
      })
    : [];

  // 带原图优先，同组内随机洗牌保证「换一批」有新鲜感
  const sortPreferImage = (arr) => {
    const withImg = shuffleList(arr.filter((m) => m.images.length > 0), rng);
    const noImg = shuffleList(arr.filter((m) => m.images.length === 0), rng);
    return [...withImg, ...noImg];
  };

  const ordered = [
    ...sortPreferImage(strictHits).map((m) => ({ meta: m, matchKind: 'support_exact', locked: false })),
    ...sortPreferImage(strictAnyDiff).map((m) => ({ meta: m, matchKind: 'support_high_diff', locked: false })),
    ...sortPreferImage(softHits).map((m) => ({ meta: m, matchKind: 'keyword_fallback', locked: false })),
  ];

  const targetCount = Math.max(1, Number(count) || ACTION_SHEET_COUNT);
  const need = Math.max(0, targetCount - lockedEntries.length);
  const picked = [...lockedEntries, ...ordered.slice(0, need)].slice(0, Math.max(targetCount, lockedEntries.length));
  return {
    subject: subj,
    actionName: act,
    items: picked,
    lockedCount: lockedEntries.length,
    strictCount: strictHits.length + strictAnyDiff.length,
  };
}

/** 根据用户勾选的 ID 集合筛选出要打印的动作题列表（纯函数） */
export function filterSelectedActionItems(batchItems = [], selectedIds = []) {
  const sel = selectedIds instanceof Set ? selectedIds : new Set(Array.isArray(selectedIds) ? selectedIds : []);
  return (Array.isArray(batchItems) ? batchItems : []).filter((entry) => {
    const id = entry?.meta?.id || entry?.id || '';
    return id && sel.has(id);
  });
}

/**
 * 彻底隔离「理数 A 类概念闪卡（物理/数学）」与「语文 4 轮复习（文言文按篇归组 + 现代文停顿句）」，
 * 严禁任何跨学科混排（纯函数）。
 */
export function partitionTrainingFlashcardQueues({
  cards = [],
  problems = [],
  classicalPoints = [],
  pauseNotes = [],
  now = Date.now(),
} = {}) {
  const fgCards = excludeReserveDerived(cards, problems).filter((c) => c && !c.superseded && !c.mastered);

  // 队列 1：仅物理 / 数学前景 A 类概念闪卡（绝不混入语文）
  const sciAll = fgCards.filter((c) => {
    const s = normalizeSubjectKey(c.subject);
    return s === 'physics' || s === 'math';
  });
  const sciExplicitA = sciAll.filter((c) => c.pathology === 'A_knowledge' || c.quickCapture === true);
  const scienceACards = sciExplicitA.length ? sciExplicitA : sciAll;

  // 队列 2：仅语文 4 轮复习（文言文未毕业考点按篇归组 + 现代文 7 天到期停顿句，绝不混入理数）
  const activeClassical = (Array.isArray(classicalPoints) ? classicalPoints : []).filter(
    (pt) => pt && pt.isReserve !== true && !isPointFinished(pt)
  );
  const byPassage = new Map();
  let chineseDueCount = 0;
  for (const pt of activeClassical) {
    const due = isPointDue(pt, now);
    if (due) chineseDueCount += 1;
    const pid = String(pt.passageId || 'unknown');
    const title = String(pt.passageTitle || '文言精读篇目').trim();
    if (!byPassage.has(pid)) {
      byPassage.set(pid, {
        passageId: pid,
        passageTitle: title,
        points: [],
        dueCount: 0,
        day0Count: 0,
        spacedCount: 0,
      });
    }
    const grp = byPassage.get(pid);
    grp.points.push({ ...pt, _isDue: due });
    if (due) grp.dueCount += 1;
    if (!pt.day0Done) grp.day0Count += 1;
    else grp.spacedCount += 1;
  }

  const chineseGroups = [...byPassage.values()].sort(
    (a, b) => b.dueCount - a.dueCount || b.points.length - a.points.length || a.passageTitle.localeCompare(b.passageTitle, 'zh-CN')
  );

  // 现代文已彻底取消 7 天复习机制，静默忽略历史残留的 pauseNotes 7 天复盘标记
  void pauseNotes;
  const dueModernNotes = [];
  const chineseTotalPending = activeClassical.length;

  return {
    scienceACards,
    chineseGroups,
    dueModernNotes,
    counts: {
      scienceA: scienceACards.length,
      sciencePhysics: scienceACards.filter((c) => normalizeSubjectKey(c.subject) === 'physics').length,
      scienceMath: scienceACards.filter((c) => normalizeSubjectKey(c.subject) === 'math').length,
      chinese: chineseTotalPending,
      chineseDue: chineseDueCount,
    },
  };
}

/**
 * V1.6 认知自测本单一真源（4 轮记忆轨总卡片库）：
 * 仅收纳：物理（A 类概念公式）、数学（A 类概念公式）、语文（文言核心考点），英语留筹备位。
 * 顶栏角标数与认知自测本页内各学科之和共用本函数，彻底杜绝计数差 1 条口径漂移！
 */
export function buildCognitiveNotebookEntries({
  cards = [],
  problems = [],
  classicalPoints = [],
} = {}) {
  const probList = Array.isArray(problems) ? problems : [];
  const probMap = new Map(probList.map((p) => [p.id, p]));
  const rawFgCards = excludeReserveDerived(cards, probList).filter((c) => c && !c.superseded);

  const physicsCards = [];
  const mathCards = [];

  for (const c of rawFgCards) {
    const prob = c.problemId ? probMap.get(c.problemId) : null;
    const rawSubj = c.subject || (prob ? inferSubject(prob) : 'physics');
    const subj = normalizeSubjectKey(rawSubj);
    if (subj === 'physics') {
      physicsCards.push({ ...c, subject: 'physics' });
    } else if (subj === 'math') {
      mathCards.push({ ...c, subject: 'math' });
    }
    // 语文走 classicalPoints，英语筹备中，其他非理数卡片不混入理数槽位
  }

  const chinesePoints = (Array.isArray(classicalPoints) ? classicalPoints : [])
    .filter((pt) => pt && pt.isReserve !== true && String(pt.term || pt.sentence || '').trim().length > 0);

  return {
    physicsCards,
    mathCards,
    chinesePoints,
    counts: {
      physics: physicsCards.length,
      math: mathCards.length,
      chinese: chinesePoints.length,
      total: physicsCards.length + mathCards.length + chinesePoints.length,
    },
  };
}

/**
 * 全站统一计数口径（首页学习脉搏 / 顶栏角标 / 认知自测本 / 复盘统计共用，消除多处口径漂移）：
 * - 严格排除后台储备题（isReserve: true）及其衍生卡片/复习记录；
 * - 严格排除已取代（superseded: true）的历史旧卡片；
 * - 严格排除已撤出/已毕业（inReview: false / not_enrolled / graduated）的复习记录；
 * - 认知自测本角标数 `cardsBadgeCount` 严格等于 `physics + math + chinese` 三科之和。
 */
export function computeGlobalCounts({
  problems = [],
  reviews = [],
  cards = [],
  passages = [],
  classicalPoints = [],
  pauseNotes = [],
  ledger = null,
  examSprint = false,
  now = Date.now(),
} = {}) {
  const fgProblems = (Array.isArray(problems) ? problems : []).filter(
    (p) => p && p.isReserve !== true && p.sourceArchiveOnly !== true && p.mistakeCardExt?.sourceArchiveOnly !== true
  );
  const fgReviews = excludeReserveDerived(reviews, problems);
  const notebook = buildCognitiveNotebookEntries({ cards, problems, classicalPoints });
  const sciCards = [...notebook.physicsCards, ...notebook.mathCards];

  const probDueCount = fgReviews.filter((r) => isDue(r, now) || isDualTrackDue(r, now, { examSprint })).length;
  const quickCardDueCount = sciCards.filter(
    (c) => !c.mastered && (c.quickCapture === true || c.pathology === 'A_knowledge') && isDualTrackDue(c, now)
  ).length;
  const sciActiveCardsCount = sciCards.filter(
    (c) => !c.mastered && (c.quickCapture === true || c.pathology === 'A_knowledge')
  ).length;

  const activeClassicalPts = notebook.chinesePoints;
  const day0PointsDue = activeClassicalPts.filter((p) => !isPointFinished(p) && !p.day0Done).length;
  const spacedClassicalDue = activeClassicalPts.filter((p) => !isPointFinished(p) && p.day0Done && isPointDue(p, now)).length;

  const pendingPassageIds = new Set(
    activeClassicalPts.filter((p) => !isPointFinished(p) && !p.day0Done && p.passageId).map((p) => p.passageId)
  );
  const pendingPassages = pendingPassageIds.size;

  // 现代文已彻底脱离 7 天到期复习机制：静默忽略历史 pauseNotes 残留标记，不计入角标与脉冲
  void pauseNotes;
  const dueModernCount = 0;
  const warningsCount = Array.isArray(ledger?.secondaryWarnings) ? ledger.secondaryWarnings.length : 0;

  const fourRoundDue = probDueCount + spacedClassicalDue + quickCardDueCount;
  const trainBadgeCount = fourRoundDue + day0PointsDue + warningsCount;
  const cardsBadgeCount = notebook.counts.total;

  return {
    fgProblemCount: fgProblems.length,
    probDueCount,
    quickCardDueCount,
    sciActiveCardsCount,
    day0PointsDue,
    pendingPassages,
    spacedClassicalDue,
    dueModernCount,
    warningsCount,
    fourRoundDue,
    trainBadgeCount,
    cardsBadgeCount,
    cardsBySubject: notebook.counts,
    totalPassages: Array.isArray(passages) ? passages.length : 0,
  };
}

/**
 * V1.6 栏 1「当天快刷」分科队列（仅汇总今天刚新学/新录的内容：语文 | 物理 | 数学）：
 * - 语文：今日新筛文言考点（!day0Done 或今日新录）+ 今日新录现代文反常识/妙句（历史 pauseNotes 静默忽略）
 * - 物理：今日新录或刚入队第 0 轮的物理 A 类概念卡
 * - 数学：今日新录或刚入队第 0 轮的数学 A 类概念卡
 */
export function buildTodayFlashQueues({
  cards = [],
  problems = [],
  classicalPoints = [],
  modernEssays = [],
  pauseNotes = [],
  now = Date.now(),
} = {}) {
  const todayStart = startOfDay(now);
  const notebook = buildCognitiveNotebookEntries({ cards, problems, classicalPoints });

  const isTodaySciCard = (c) => {
    if (!c || c.mastered) return false;
    const isA = c.pathology === 'A_knowledge' || c.quickCapture === true;
    if (!isA) return false;
    const createdToday = Number(c.createdAt || c.startAt || 0) >= todayStart;
    const brandNew = (Number(c.round) || 0) === 0 && !c.todayChecked;
    return createdToday || brandNew;
  };

  const physics = notebook.physicsCards.filter(isTodaySciCard);
  const math = notebook.mathCards.filter(isTodaySciCard);

  const classicalToday = notebook.chinesePoints
    .filter((pt) => !isPointFinished(pt) && (!pt.day0Done || Number(pt.startAt || pt.createdAt || 0) >= todayStart))
    .map((pt) => ({ kind: 'classical', id: pt.id, pt }));

  const modernToday = [];
  const seenQuotes = new Set();
  for (const essay of Array.isArray(modernEssays) ? modernEssays : []) {
    for (const ann of Array.isArray(essay?.annotations) ? essay.annotations : []) {
      const createdAt = Number(ann.createdAt || essay.createdAt || 0);
      if (createdAt >= todayStart && ann.quote && !seenQuotes.has(ann.quote)) {
        seenQuotes.add(ann.quote);
        modernToday.push({
          kind: 'modern',
          id: ann.id || `mod-${modernToday.length}`,
          essayId: essay.id,
          essayTitle: essay.title || '现代文精读',
          quote: ann.quote,
          annKind: ann.kind === 'anomaly' ? '反常识' : '妙句',
          plainRewrite: ann.plainRewrite || '',
          comment: ann.comment || '',
        });
      }
    }
  }
  // 旧本地 pauseNotes 7 天复盘标记静默忽略：既不再入当天快刷，也绝不计入任何到期角标
  void pauseNotes;

  const chinese = [...classicalToday, ...modernToday];
  return {
    chinese,
    physics,
    math,
    counts: {
      chinese: chinese.length,
      physics: physics.length,
      math: math.length,
      total: chinese.length + physics.length + math.length,
    },
  };
}

/**
 * V1.6 栏 2「4 轮记忆复习」（1 / 3 / 7 / 15 天记忆轨，物理 | 数学 | 语文严格隔离，不设全部混排）
 */
export function buildFourRoundMemoryQueues({
  cards = [],
  problems = [],
  classicalPoints = [],
  now = Date.now(),
} = {}) {
  const notebook = buildCognitiveNotebookEntries({ cards, problems, classicalPoints });
  const filterA = (list) => {
    const active = list.filter((c) => !c.mastered);
    const explicit = active.filter((c) => c.pathology === 'A_knowledge' || c.quickCapture === true);
    const pool = explicit.length ? explicit : active;
    return pool
      .map((c) => ({ ...c, _isDue: isDualTrackDue(c, now) }))
      .sort((a, b) => Number(b._isDue) - Number(a._isDue) || (a.nextDue || 0) - (b.nextDue || 0));
  };

  const physics = filterA(notebook.physicsCards);
  const math = filterA(notebook.mathCards);
  const chinese = notebook.chinesePoints
    .filter((pt) => !isPointFinished(pt))
    .map((pt) => ({ ...pt, _isDue: isPointDue(pt, now) }))
    .sort((a, b) => Number(b._isDue) - Number(a._isDue) || (a.nextDue || 0) - (b.nextDue || 0));

  return {
    physics,
    math,
    chinese,
    counts: {
      physics: physics.length,
      physicsDue: physics.filter((x) => x._isDue).length,
      math: math.length,
      mathDue: math.filter((x) => x._isDue).length,
      chinese: chinese.length,
      chineseDue: chinese.filter((x) => x._isDue).length,
      total: physics.length + math.length + chinese.length,
      totalDue:
        physics.filter((x) => x._isDue).length +
        math.filter((x) => x._isDue).length +
        chinese.filter((x) => x._isDue).length,
    },
  };
}

/**
 * V1.6 栏 3「裸题快辨 · 3 轮」队列构建器：
 * 按学科（物理 / 数学）与轮次（round 0=第1天口述 / round 1=第7天重做或变式 / round 2=第30天终极验收）分组，
 * 并按星级自动匹配：★2~★3 变式题、★4~★5 陌生压轴变式题。
 */
export function buildRetrievalRoundQueues({
  problems = [],
  reviews = [],
  reservePool = [],
  subject = 'physics',
  examSprint = false,
  now = Date.now(),
} = {}) {
  const subj = normalizeSubjectKey(subject) || 'physics';
  const revMap = new Map((Array.isArray(reviews) ? reviews : []).map((r) => [r.problemId, r]));
  const resMetas = (Array.isArray(reservePool) ? reservePool : [])
    .map(inspectTrainingItemMeta)
    .filter((m) => m && m.stem && m.subject === subj);

  const fg = (Array.isArray(problems) ? problems : []).filter((p) => {
    if (!p || p.isReserve === true) return false;
    const card = normalizeMistakeCard(p);
    if (card.subject !== subj) return false;
    if (card.cardStatus === 'mastered') return false;
    const rev = revMap.get(p.id);
    if (rev && (rev.reviewStatus === 'graduated' || rev.mastered === true || rev.inReview === false)) return false;
    return true;
  });

  const findVariantFor = (meta, { minDifficulty = 1 } = {}) => {
    const exact = resMetas.find(
      (r) => r.id !== meta.id && r.leadModel === meta.leadModel && r.difficulty >= minDifficulty
    );
    if (exact) return exact;
    const sameModel = resMetas.find((r) => r.id !== meta.id && r.leadModel === meta.leadModel);
    if (sameModel) return sameModel;
    return resMetas.find((r) => r.id !== meta.id && r.topicDomain && r.topicDomain === meta.topicDomain) || null;
  };

  const r1 = [];
  const r2 = [];
  const r3 = [];

  for (const p of fg) {
    const meta = inspectTrainingItemMeta(p);
    if (!meta) continue;
    const rev = revMap.get(p.id) || {
      problemId: p.id,
      reviewTrack: TRACK_RETRIEVAL,
      round: 0,
      totalRounds: 3,
      startAt: p.createdAt || now,
      nextDue: startOfDay(now),
      inReview: true,
      reviewStatus: 'active',
    };
    const roundIdx = Math.max(0, Math.min(2, Number(rev.round) || 0));
    const lane = getStarReviewLane(meta.difficulty);
    const due = isDualTrackDue(rev, now, { examSprint }) || isDue(rev, now);
    const effDue = getEffectiveNextDue(rev, { examSprint });

    const variant =
      roundIdx === 1 && lane.r2Mode === 'variant'
        ? findVariantFor(meta, { minDifficulty: Math.min(meta.difficulty, 3) })
        : roundIdx === 2 && lane.r3Mode === 'unseen_boss_variant'
          ? findVariantFor(meta, { minDifficulty: 4 })
          : null;

    const item = {
      id: p.id,
      problem: p,
      review: rev,
      meta,
      blind: buildBlindCardPayload(p),
      roundIdx,
      lane,
      due,
      effectiveNextDue: effDue,
      variantMeta: variant,
      variantBlind: variant ? buildBlindCardPayload(variant.raw) : null,
    };

    if (roundIdx === 0) r1.push(item);
    else if (roundIdx === 1) r2.push(item);
    else r3.push(item);
  }

  const sortRound = (arr) =>
    arr.sort((a, b) => Number(b.due) - Number(a.due) || (a.effectiveNextDue || 0) - (b.effectiveNextDue || 0));

  return {
    r1: sortRound(r1),
    r2: sortRound(r2),
    r3: sortRound(r3),
    counts: {
      r1: r1.length,
      r1Due: r1.filter((x) => x.due).length,
      r2: r2.length,
      r2Due: r2.filter((x) => x.due).length,
      r3: r3.length,
      r3Due: r3.filter((x) => x.due).length,
    },
  };
}

/* ==================== V1.6 动作特训 4 大子栏数据构造与卡顿状态持久化 ==================== */

export const ACTION_STUCK_STORAGE_KEY = 'siyan.actionStuck.v1';

export function loadActionStuckMap(storage) {
  const st = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!st) return {};
  try {
    const raw = st.getItem(ACTION_STUCK_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function setActionStuckState(itemId, isStuck, { elapsedMs = 0, storage = null } = {}) {
  const id = String(itemId || '').trim();
  if (!id) return {};
  const st = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  const all = loadActionStuckMap(st);
  all[id] = {
    stuck: Boolean(isStuck),
    lastElapsedMs: Math.max(0, Math.round(Number(elapsedMs) || 0)),
    updatedAt: Date.now(),
  };
  if (st) {
    try { st.setItem(ACTION_STUCK_STORAGE_KEY, JSON.stringify(all)); } catch { /* ignore */ }
  }
  return all;
}

const CONDITION_TRANSLATION_RULES = {
  physics: [
    { keyword: '光滑', pattern: /光滑/, translation: '无摩擦力（$f = 0$）：接触面仅存弹力，系统在该方向合外力为零时优先检验动量守恒或机械能守恒。' },
    { keyword: '匀速', pattern: /匀速/, translation: '加速度 $a = 0$，所受合外力 $F_{\\text{合}} = 0$（受力平衡）；若涉及匀速传送带，须先算共速时刻再判断静摩擦力方向突变。' },
    { keyword: '恰好', pattern: /恰好|刚好|临界/, translation: '临界极值条件：按对象立即写临界方程（脱离 $F_N=0$、轻绳最高点 $T=0$、恰好不滑出端速 $v=0$ 或与木板共速）。' },
    { keyword: '足够长', pattern: /足够长/, translation: '物体有充足距离完成减速或与木板/传送带共速，先求共速速度 $v_{\\text{共}}$ 与相对位移，再校验后续阶段受力。' },
    { keyword: '缓慢', pattern: /缓慢|准静态/, translation: '全过程每一时刻均近似受力平衡（$F_{\\text{合}} = 0$），优先画受力矢量三角形或动态平衡图追踪力的极值。' },
    { keyword: '阻力恒定', pattern: /阻力恒定|恒力/, translation: '恒力作用加速度恒定，优先直接用动能定理 $W_{\\text{合}}=\\Delta E_k$ 或动量定理 $I=\\Delta p$ 绕开中间复杂位移。' },
    { keyword: '轻绳', pattern: /轻绳|细绳/, translation: '轻绳仅提供沿绳方向的拉力（不可受压），绷紧瞬时两端沿绳分速度相等；竖直面最高点临界 $T=0 \\Rightarrow v=\\sqrt{gR}$。' },
    { keyword: '轻杆', pattern: /轻杆|细杆/, translation: '轻杆既可提供拉力也可提供支持力，竖直圆周最高点临界速度可降为 $v=0$。' },
    { keyword: '轻弹簧', pattern: /轻弹簧|弹簧/, translation: '弹簧弹力 $F=kx$ 不可突变（剪断瞬间保持原值），弹性势能 $E_p=\\frac{1}{2}kx^2$，双物块共速时形变量达极值。' },
    { keyword: '相切', pattern: /相切/, translation: '轨道或轨迹圆与边界相切：由圆心到边界（切线）的几何距离等于半径 $R$ 建立核心几何方程。' },
    { keyword: '不计一切阻力', pattern: /不计.*阻力|忽略.*阻力/, translation: '无空气阻力与耗散力：机械能守恒（或仅重力/电场力做功），直接由守恒方程或平抛独立运动分解求解。' },
    { keyword: '垂直', pattern: /垂直.*磁场|垂直边界/, translation: '带电粒子垂直进入匀强磁场做匀速圆周运动：$qvB=m\\frac{v^2}{R}$，先找圆心、定半径与偏转圆心角。' },
  ],
  math: [
    { keyword: '恒成立', pattern: /恒成立/, translation: '全称恒成立：转化为最值不等式（$f(x)\\ge a \\Leftrightarrow f(x)_{\\min}\\ge a$），优先分离参数或先用端点效应探求必要范围。' },
    { keyword: '能成立', pattern: /能成立|存在.*使/, translation: '存在性成立：转化为反向最值（存在 $x_0$ 使 $f(x_0)\\le a \\Leftrightarrow f(x)_{\\min}\\le a$），切勿与恒成立混淆。' },
    { keyword: '相切', pattern: /相切|切线/, translation: '先分清「在点处」（已知切点）还是「过点」（设切点 $(x_0, f(x_0))$），由 $k=f\'(x_0)$ 列切线方程并代入已知点坐标。' },
    { keyword: '隐零点', pattern: /隐零点/, translation: '导函数零点无法显式解出时设 $f\'(x_0)=0$，将超越项（$e^{x_0}$ 或 $\\ln x_0$）整体代换回原函数，再结合 $x_0$ 范围估最值。' },
    { keyword: '单调递增', pattern: /单调递增|单调递减/, translation: '区间单调等价于导函数保号（递增 $f\'(x)\\ge 0$、递减 $f\'(x)\\le 0$ 恒成立且不恒为零），先标定义域再分参或讨论。' },
    { keyword: '双极值点', pattern: /极值点|两个零点/, translation: '由 $f\'(x_1)=f\'(x_2)=0$ 联立消去参数，采用比值代换 $t=\\frac{x_2}{x_1}>1$ 或对称差函数 $g(x)=f(x)-f(2x_0-x)$ 化单变量。' },
    { keyword: '同构', pattern: /同构|放缩/, translation: '指对混合优先配成同结构函数（如 $g(t)=te^t$ 或 $t+\\ln t$），或用切线放缩 $e^x\\ge x+1$、$\\ln x\\le x-1$ 降维。' },
  ],
};

function findConditionRule(subject, text) {
  const rules = CONDITION_TRANSLATION_RULES[subject] || CONDITION_TRANSLATION_RULES.physics;
  const s = String(text || '');
  return rules.find((r) => r.pattern.test(s)) || null;
}

const BUILTIN_TRANSLATE_CARDS = {
  physics: [
    {
      id: 'bt-p1',
      cue: '恰好不滑出传送带顶端',
      stemText: '倾斜传送带以恒定速率向上运行，物块以初速度 $v_0$ 滑上传送带后，恰好不滑出传送带顶端。',
      highlightClause: '恰好不滑出传送带顶端',
      leadModel: '传送带',
      standard: '到达顶端时速度恰好减为 $v=0$，或先与传送带共速后比较 $\\mu$ 与 $\\tan\\theta$ 判断静摩擦力突变方向。',
      problemId: '',
    },
    {
      id: 'bt-p2',
      cue: '木块置于光滑的水平台面上',
      stemText: '质量为 $2m$、长为 $l$ 的木块置于光滑的水平台面上，质量为 $m$ 的子弹以初速度 $v_0$ 水平向右射向木块。',
      highlightClause: '质量为 $2m$、长为 $l$ 的木块置于光滑的水平台面上',
      leadModel: '子弹打木块',
      standard: '桌面光滑即水平方向无外力（$f_{\\text{地}}=0$），子弹与木块系统水平动量守恒：$mv_0 = mv_1 + 2mv_2$。',
      problemId: '',
    },
    {
      id: 'bt-p3',
      cue: '恰好不穿出右边界',
      stemText: '带电粒子以速率 $v_0$ 垂直边界进入宽为 $d$ 的匀强磁场，且恰好不穿出右边界。',
      highlightClause: '且恰好不穿出右边界',
      leadModel: '带电粒子在磁场圆周',
      standard: '轨迹圆与右边界相切：先找圆心、由 $qvB=m\\frac{v^2}{R}$ 标出半径 $R$ 与磁场宽度 $d$ 的几何关系（$R+R\\sin\\theta=d$）。',
      problemId: '',
    },
    {
      id: 'bt-p4',
      cue: '恰好通过最高点',
      stemText: '长为 $R$ 的轻绳拉着质量为 $m$ 的小球在竖直面内做圆周运动，小球恰好通过最高点。',
      highlightClause: '小球恰好通过最高点',
      leadModel: '竖直面圆周',
      standard: '轻绳只能提供拉力，最高点临界条件 $T = 0 \\Rightarrow mg = m\\frac{v^2}{R}$，解得临界速度 $v = \\sqrt{gR}$。',
      problemId: '',
    },
  ],
  math: [
    {
      id: 'bt-m1',
      cue: '存在 x0 使 f(x0) <= a 成立',
      stemText: '已知函数 $f(x)=x\\ln x$，若存在 $x_0 \\in (0, +\\infty)$ 使 $f(x_0) \\le a$ 成立，求实数 $a$ 的取值范围。',
      highlightClause: '若存在 $x_0 \\in (0, +\\infty)$ 使 $f(x_0) \\le a$ 成立',
      leadModel: '导数恒成立与能成立',
      standard: '能成立（存在性）等价于 $a \\ge f(x)_{\\min}$，而非最大值！先分离参数再求 $f(x)$ 在区间内的最小值。',
      problemId: '',
    },
    {
      id: 'bt-m2',
      cue: '过点 P 作曲线的切线',
      stemText: '已知曲线 $y = f(x) = \\ln x - 1$，若过点 $P(0, b)$ 的直线与曲线相切，求切线斜率的取值范围。',
      highlightClause: '若过点 $P(0, b)$ 的直线与曲线相切',
      leadModel: '导数切线与公切线',
      standard: '「过点 $P$」时 $P$ 未必是切点：必须先设切点 $(x_0, f(x_0))$，列切线方程 $y-f(x_0)=f\'(x_0)(x-x_0)$ 再代入 $P$ 点坐标。',
      problemId: '',
    },
    {
      id: 'bt-m3',
      cue: '恒成立',
      stemText: '已知 $x > 0$ 时不等式 $e^x - a\\ln x \\ge 0$ 恒成立，求参数 $a$ 的取值范围。',
      highlightClause: '不等式 $e^x - a\\ln x \\ge 0$ 恒成立',
      leadModel: '导数同构与指对放缩',
      standard: '指对混合先尝试同构：将 $e^x$ 与 $\\ln x$ 配成同结构单调函数 $g(t)=te^t$ 或 $t+\\ln t$，或用切线放缩降维。',
      problemId: '',
    },
    {
      id: 'bt-m4',
      cue: '单调递增',
      stemText: '已知函数 $f(x) = \\frac{2x^3}{3} - \\frac{ax^2}{2} + \\ln x$ 在 $(0, +\\infty)$ 上为单调递增函数，求实数 $a$ 的取值范围。',
      highlightClause: '在 $(0, +\\infty)$ 上为单调递增函数',
      leadModel: '导数单调性',
      standard: '区间单调递增等价于 $f\'(x)=2x^2-ax+\\frac{1}{x}\\ge 0$ 在 $(0,+\\infty)$ 恒成立，立即分离参数 $a \\le 2x + \\frac{1}{x^2}$ 求右侧最小值。',
      problemId: '',
    },
  ],
};

/** 最低有效字符准入门槛（严禁空白或残缺答案进入训练队列） */
export const MIN_ACTION_ANSWER_CHARS = 6;

/**
 * 构建 V1.6 动作特训子栏 1（审题转译）、子栏 2（首步破题）、子栏 4（坑点狙击）题卡池（0 API 自动抽取）
 * - 全部题干、高亮短句、标准答案均先经过 cleanStudyText 剥离 HTML 注释、页码与截断残字；
 * - 审题转译采用句内完整短句高亮（stemText + highlightClause），彻底取消单字浮窗；
 * - 首步破题与坑点狙击强制校验有效答案长度 >= 6 字符，彻底杜绝空白答案卡片。
 */
export function buildActionSubtabCards({
  problems = [],
  reservePool = [],
  subject = 'physics',
  subTab = 'translate',
  onlyStuck = false,
  stuckMap = null,
} = {}) {
  const subj = normalizeSubjectKey(subject) || 'physics';
  const stucks = stuckMap || loadActionStuckMap();
  const fgMetas = (Array.isArray(problems) ? problems : [])
    .filter((p) => p && p.isReserve !== true)
    .map(inspectTrainingItemMeta)
    .filter((m) => m && m.subject === subj);
  const resMetas = (Array.isArray(reservePool) ? reservePool : [])
    .map(inspectTrainingItemMeta)
    .filter((m) => m && m.stem && m.subject === subj);

  let items = [];

  if (subTab === 'translate') {
    const pushTranslateCard = (m, rawCue, isForeground) => {
      const cleanStem = cleanStudyText(m.stem || '', { stripQuestionIndex: true });
      const rawCueClean = cleanStudyText(rawCue || '', { stripTrailingDangle: false });
      const ruleFromCue = !isNoiseOrChapterLabel(rawCueClean) ? findConditionRule(subj, rawCueClean) : null;
      const ruleFromStem = findConditionRule(subj, cleanStem);
      const effectiveCue = (!isNoiseOrChapterLabel(rawCueClean) && rawCueClean) || ruleFromStem?.keyword || '';
      if (!effectiveCue && !cleanStem) return;

      const located = locateClauseForCue(cleanStem, effectiveCue);
      const clauseRule = findConditionRule(subj, located.highlightClause) || ruleFromCue || ruleFromStem;

      // 优先取四格决策卡中的正确触发路径，其次取规则转译映射，最后取清洗后的解析/骨架
      const cleanRight = cleanStudyText(m.rightChain || '', { stripMarkdownHeading: true, stripTrailingDangle: false });
      const analysisLead = extractFirstCleanSentence(m.analysis || m.raw?.analysis || '', 120);
      let standard = '';
      if (isForeground && countEffectiveChars(cleanRight) >= MIN_ACTION_ANSWER_CHARS && !isNoiseOrChapterLabel(cleanRight)) {
        standard = cleanRight;
      } else if (clauseRule?.translation) {
        standard = clauseRule.translation;
      } else if (countEffectiveChars(cleanRight) >= MIN_ACTION_ANSWER_CHARS && !isNoiseOrChapterLabel(cleanRight)) {
        standard = cleanRight;
      } else if (countEffectiveChars(analysisLead) >= MIN_ACTION_ANSWER_CHARS) {
        standard = analysisLead;
      }

      if (countEffectiveChars(standard) < MIN_ACTION_ANSWER_CHARS) return;
      if (countEffectiveChars(located.highlightClause) < 2) return;

      items.push({
        id: `${isForeground ? 'tr' : 'tr-res'}-${m.id}-${effectiveCue || 'main'}`,
        cue: effectiveCue || located.highlightClause,
        stemText: located.stemText,
        highlightClause: located.highlightClause,
        stemSnippet: located.stemText,
        leadModel: m.leadModel,
        standard,
        problemId: isForeground ? m.id : '',
      });
    };

    for (const m of fgMetas) {
      if (m.triggerSignals.length) {
        for (const sig of m.triggerSignals) pushTranslateCard(m, sig, true);
      } else if (m.rightChain || m.stem) {
        pushTranslateCard(m, '', true);
      }
    }
    for (const r of resMetas) {
      if (items.length >= 20) break;
      const validSig = (r.triggerSignals || []).find((s) => !isNoiseOrChapterLabel(s));
      const stemRule = findConditionRule(subj, r.stem);
      if (validSig || stemRule || r.rightChain) {
        pushTranslateCard(r, validSig || stemRule?.keyword || '', false);
      }
    }
    if (items.length < 4) {
      items.push(...(BUILTIN_TRANSLATE_CARDS[subj] || []));
    }
  } else if (subTab === 'first_step') {
    const pool = [...fgMetas, ...resMetas.slice(0, 36)];
    for (const m of pool) {
      const cleanStem = safeTruncateRichText(m.stem || '', 260);
      const analysisLead = extractFirstCleanSentence(m.analysis || m.raw?.analysis || '', 140);
      const cleanRight = cleanStudyText(m.rightChain || '', { stripMarkdownHeading: true, stripTrailingDangle: false });
      const cleanStep0 = cleanStudyText(m.relaySteps?.[0] || '', { stripMarkdownHeading: true, stripTrailingDangle: false });

      const firstMove = [cleanRight, cleanStep0, analysisLead].find(
        (cand) => cand && !isNoiseOrChapterLabel(cand) && countEffectiveChars(cand) >= MIN_ACTION_ANSWER_CHARS
      ) || '';

      // 严格非空准入：题干与标准第一刀均须 >= 6 有效字符
      if (countEffectiveChars(cleanStem) < MIN_ACTION_ANSWER_CHARS) continue;
      if (countEffectiveChars(firstMove) < MIN_ACTION_ANSWER_CHARS) continue;

      items.push({
        id: `fs-${m.id}`,
        leadModel: m.leadModel,
        supportModels: m.supportModels,
        stem: cleanStem,
        images: m.images,
        firstMove,
        checklist: subj === 'physics'
          ? ['① 选定研究对象与核心模型', '② 画受力分析 / 运动过程草图', '③ 列出首步临界方程或守恒判定']
          : ['① 确定主元与核心破题工具', '② 标出定义域 / 参数分类边界', '③ 写出首步求导或转化目标式'],
        problemId: m.sourceKind === 'foreground' ? m.id : '',
      });
      if (items.length >= 20) break;
    }
    if (!items.length) {
      items = (BUILTIN_TRANSLATE_CARDS[subj] || []).map((b) => ({
        id: `fs-${b.id}`,
        leadModel: b.leadModel,
        supportModels: [],
        stem: b.stemText,
        images: [],
        firstMove: b.standard,
        checklist: subj === 'physics'
          ? ['① 选定研究对象与核心模型', '② 画受力分析 / 运动过程草图', '③ 列出首步临界方程或守恒判定']
          : ['① 确定主元与核心破题工具', '② 标出定义域 / 参数分类边界', '③ 写出首步求导或转化目标式'],
        problemId: '',
      }));
    }
  } else if (subTab === 'pitfall_sniper') {
    const pushSniperCard = (m, rawTrap, isForeground) => {
      const cleanStem = safeTruncateRichText(m.stem || '', 200);
      const trap = cleanStudyText(rawTrap || '', { stripMarkdownHeading: true, stripTrailingDangle: false });
      const analysisLead = extractFirstCleanSentence(m.analysis || m.raw?.analysis || '', 130);
      const cleanRight = cleanStudyText(m.rightChain || '', { stripMarkdownHeading: true, stripTrailingDangle: false });
      const stemRule = findConditionRule(subj, cleanStem);

      const counter = [cleanRight, analysisLead, stemRule?.translation].find(
        (cand) => cand && !isNoiseOrChapterLabel(cand) && countEffectiveChars(cand) >= MIN_ACTION_ANSWER_CHARS
      ) || '';

      // 严格非空准入：题干、惯性陷阱与避坑第一刀均须 >= 6 有效字符
      if (countEffectiveChars(cleanStem) < MIN_ACTION_ANSWER_CHARS) return;
      if (countEffectiveChars(trap) < MIN_ACTION_ANSWER_CHARS || isNoiseOrChapterLabel(trap)) return;
      if (countEffectiveChars(counter) < MIN_ACTION_ANSWER_CHARS) return;

      items.push({
        id: `${isForeground ? 'ps' : 'ps-res'}-${m.id}`,
        leadModel: m.leadModel,
        stem: cleanStem,
        trap,
        counter,
        problemId: isForeground ? m.id : '',
      });
    };

    for (const m of fgMetas) {
      const pit = m.wrongChain || m.raw?.data?.calculation?.pitfallSummary?.[0] || m.raw?.data?.fingerprint?.pitfalls?.[0] || '';
      if (pit) pushSniperCard(m, pit, true);
    }
    for (const r of resMetas) {
      if (items.length >= 20) break;
      const fpPit = r.wrongChain || r.raw?.fingerprint?.pitfalls?.[0] || '';
      if (fpPit) pushSniperCard(r, fpPit, false);
    }
    if (!items.length) {
      items = (BUILTIN_TRANSLATE_CARDS[subj] || []).map((b) => ({
        id: `ps-${b.id}`,
        leadModel: b.leadModel,
        stem: b.stemText,
        trap: '容易凭题干表面印象跳过隐含约束校验，直接套用常规结论导致方向或临界条件出错。',
        counter: b.standard,
        problemId: '',
      }));
    }
  }

  items = items.map((it) => ({
    ...it,
    stuck: Boolean(stucks[it.id]?.stuck),
    lastElapsedMs: Number(stucks[it.id]?.lastElapsedMs || 0),
  }));

  if (onlyStuck) {
    items = items.filter((it) => it.stuck);
  }
  return items;
}

/**
 * 局部动作特训 / 60 秒盲测落位复用池：
 * 【红线】只写 `drilledActions` + `lastDrilledAt`，**绝不将 `fullDone` 设为 `true`**！
 */
export function commitPartialDrillSession(ids = [], actionTag = 'blind_60s', { pool = null, persist = true, now = Date.now() } = {}) {
  if (pool !== null) {
    let next = pool;
    for (const id of Array.isArray(ids) ? ids : []) {
      next = recordPartialDrillInPool(next, id, actionTag, now);
    }
    return next;
  }
  let latest = {};
  if (persist) {
    for (const id of Array.isArray(ids) ? ids : []) {
      latest = recordPartialDrill(id, actionTag, now);
    }
  }
  return latest;
}

/** 精简题干用于 A4 2×3 格子（公式安全截断 + 清洗注释，防止截断 $...$ 或挤破 1 页 A4） */
function trimStemFor2x3(stem, maxChars = 165) {
  return safeTruncateRichText(String(stem || '').replace(/\n+/g, ' '), maxChars, { stripQuestionIndex: true });
}

/**
 * 构建印刷级 A4 2×3 无提示画图纸 HTML（Task 3 引擎 B）：
 * - 严格 2 列 × 3 行网格（最多 6 格），每格等高、外框 1px 细灰线；
 * - 顶部极简眉题：`专题动作特训 · [动作名] · 日期`；
 * - 每格仅留：题号 + 出处 + 精简题干 + 高清原图 + 大面积纯白画图草稿区；
 * - 零多余页脚、零填空提示线、零答案剧透，确保一页 A4 绝不跨页溢出。
 */
export function buildActionSheet2x3PrintHtml(items = [], { actionName = '单点动作', dateLabel = '', resolveImageSrc = null } = {}) {
  const dateStr = dateLabel || new Date().toLocaleDateString('zh-CN');
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (list.length === 0) {
    return `
      <div class="a4-sheet a4-2x3-sheet">
        <div class="pr-2x3-page is-empty-sheet">
          <header class="pr-2x3-banner">
            <span class="pr-2x3-title">专题动作特训 · ${escapeHTML(actionName)}（已选 0 题）</span>
            <span class="pr-2x3-date">${escapeHTML(dateStr)}</span>
          </header>
          <div class="pr-2x3-empty-notice">请先在单点训练中勾选至少 1 道题目，再生成 A4 2×3 练习画图纸。</div>
        </div>
      </div>
    `;
  }

  const totalPages = Math.ceil(list.length / ACTION_SHEET_COUNT);
  const sheets = [];

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    const start = pageIdx * ACTION_SHEET_COUNT;
    const chunk = list.slice(start, start + ACTION_SHEET_COUNT);
    const cells = [];

    for (let i = 0; i < ACTION_SHEET_COUNT; i++) {
      const entry = chunk[i];
      const globalNo = String(start + i + 1).padStart(2, '0');
      if (!entry) {
        cells.push(`<article class="pr-2x3-cell is-empty"><div class="pr-2x3-head"><span class="pr-2x3-no">${globalNo}</span></div><div class="pr-2x3-canvas"></div></article>`);
        continue;
      }
      const meta = entry.meta || inspectTrainingItemMeta(entry);
      const resolvedSrc = meta.images[0]?.src || (typeof resolveImageSrc === 'function' ? resolveImageSrc(meta) : '');
      const stemShort = trimStemFor2x3(meta.stem, resolvedSrc ? 115 : 175);
      const firstImg = resolvedSrc ? `<div class="pr-2x3-fig"><img src="${escapeHTML(resolvedSrc)}" alt="题图" /></div>` : '';
      const srcText = meta.sourceLabel ? `<span class="pr-2x3-src">${escapeHTML(meta.sourceLabel)}</span>` : '';

      cells.push(`
        <article class="pr-2x3-cell" data-bank-id="${escapeHTML(meta.id || '')}">
          <div class="pr-2x3-head">
            <span class="pr-2x3-no">${globalNo}</span>
            ${srcText}
          </div>
          <div class="pr-2x3-stem">${renderRichText(stemShort)}</div>
          ${firstImg}
          <div class="pr-2x3-canvas" aria-label="画图草稿区"></div>
        </article>
      `);
    }

    const pageTag = totalPages > 1 ? ` · 第 ${pageIdx + 1}/${totalPages} 页` : '';
    sheets.push(`
      <div class="a4-sheet a4-2x3-sheet">
        <div class="pr-2x3-page">
          <header class="pr-2x3-banner">
            <span class="pr-2x3-title">专题动作特训 · ${escapeHTML(actionName)}（已选 ${list.length} 题${pageTag}）</span>
            <span class="pr-2x3-date">${escapeHTML(dateStr)}</span>
          </header>
          <div class="pr-2x3-grid">
            ${cells.join('')}
          </div>
        </div>
      </div>
    `);
  }

  return sheets.join('\n');
}
