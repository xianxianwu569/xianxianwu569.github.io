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
export const TRAIN_TIMER_PRESETS = Object.freeze([
  Object.freeze({ seconds: 45, label: '45s' }),
  Object.freeze({ seconds: 60, label: '60s' }),
  Object.freeze({ seconds: 90, label: '90s' }),
  Object.freeze({ seconds: 120, label: '120s' }),
  Object.freeze({ seconds: 0, label: '不限时' }),
]);
export const MIX_TARGET_MIN_RATIO = 0.25;
export const MIX_TARGET_MAX_RATIO = 0.35;
export const ACTION_SHEET_COUNT = 6;

const MATH_DEFORMATION_RE = /变形|同构|配方法|因式分解|化简|韦达|错位相减|裂项|三角恒等|均值不等式|代数|求导计算|纯计算|纯变形/;

/**
 * 裸题快辨推荐限时：
 * - 基础/中档题（★1~★3）默认 60 秒；
 * - 综合/压轴题（★4~★5）默认 90 秒。
 */
export function getRecommendedBlindTimerSeconds(itemOrDifficulty) {
  const raw = typeof itemOrDifficulty === 'number'
    ? itemOrDifficulty
    : Number(itemOrDifficulty?.difficulty ?? itemOrDifficulty?.meta?.difficulty ?? itemOrDifficulty?.fingerprint?.difficulty);
  if (Number.isFinite(raw) && raw >= 4) return 90;
  return 60;
}

/**
 * 动作特训推荐限时：
 * - 条件转译 / 找坑狙击 / 触发词快辨：默认 45 秒；
 * - 只做第一步 / 换刀 / 过程切分 / 物理单点连击：默认 90 秒；
 * - 数学纯变形专项（及数学单点连击）：默认 120 秒。
 */
export function getRecommendedActionTimerSeconds({ subTab = 'translate', subject = 'physics', actionName = '' } = {}) {
  const key = String(subTab || '').trim();
  const subj = normalizeSubjectKey(subject) || 'physics';
  const name = String(actionName || '').trim();
  if (key === 'translate' || key === 'pitfall_sniper' || key === 'trigger_quick') {
    return 45;
  }
  if (key === 'math_transform' || (subj === 'math' && (key === 'single_drill' || MATH_DEFORMATION_RE.test(name)))) {
    return 120;
  }
  if (key === 'first_step' || key === 'switch_blade' || key === 'process_segment' || key === 'single_drill') {
    return 90;
  }
  return 60;
}

/** 格式化倒计时（如 01:00 / 00:09） */
export function formatCountdown(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/**
 * 格式化训练计时胶囊显示文案（绝不锁死交互，超时仅温和展示「已超时 +Ns」）
 */
export function formatTimerDisplay({ limitSeconds = 60, remainSeconds = 60, elapsedSeconds = 0, overtimeSeconds = 0, paused = false } = {}) {
  if (limitSeconds === 0) {
    const base = elapsedSeconds > 0 ? `不限时 · ${formatCountdown(elapsedSeconds)}` : '不限时';
    return paused ? `已暂停 · ${base}` : base;
  }
  if (overtimeSeconds > 0) {
    return paused ? `已暂停 · 已超时 +${overtimeSeconds}s` : `已超时 +${overtimeSeconds}s`;
  }
  const cd = formatCountdown(remainSeconds);
  return paused ? `已暂停 · ${cd}` : cd;
}

/**
 * 手动启动式训练计时控制器（纯逻辑，支持暂停/继续、切换档位、温和超时不锁死）：
 * - 构造后严格处于待机态（started=false, running=false），**绝不自动启动计时器**；
 * - 仅调用 start() 后开始计时；超时后进入 overtimeSeconds 温和累计，不中断交互。
 */
export function createManualTimerController({ limitSeconds = 60, onTick = null, setIntervalFn = setInterval, clearIntervalFn = clearInterval } = {}) {
  const normLimit = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n);
  };
  let limit = normLimit(limitSeconds);
  let started = false;
  let running = false;
  let paused = false;
  let remainSeconds = limit;
  let elapsedSeconds = 0;
  let overtimeSeconds = 0;
  let timerId = null;

  function snapshot() {
    return {
      started,
      running,
      paused,
      limitSeconds: limit,
      remainSeconds,
      elapsedSeconds,
      overtimeSeconds,
      isOvertime: limit > 0 && overtimeSeconds > 0,
      isUrgent: limit > 0 && overtimeSeconds === 0 && remainSeconds <= 10 && remainSeconds > 0,
      displayText: formatTimerDisplay({ limitSeconds: limit, remainSeconds, elapsedSeconds, overtimeSeconds, paused }),
    };
  }

  function emit() {
    onTick?.(snapshot());
  }

  function clearHandle() {
    if (timerId !== null) {
      clearIntervalFn(timerId);
      timerId = null;
    }
  }

  function tick() {
    if (!started || paused || !running) return snapshot();
    elapsedSeconds += 1;
    if (limit > 0) {
      if (remainSeconds > 0) {
        remainSeconds -= 1;
      } else {
        overtimeSeconds += 1;
      }
    }
    emit();
    return snapshot();
  }

  function start(overrideLimit) {
    if (overrideLimit !== undefined) {
      limit = normLimit(overrideLimit);
    }
    clearHandle();
    started = true;
    running = true;
    paused = false;
    remainSeconds = limit;
    elapsedSeconds = 0;
    overtimeSeconds = 0;
    timerId = setIntervalFn(tick, 1000);
    emit();
    return snapshot();
  }

  function pause() {
    if (!started || !running || paused) return snapshot();
    paused = true;
    running = false;
    clearHandle();
    emit();
    return snapshot();
  }

  function resume() {
    if (!started || !paused) return snapshot();
    paused = false;
    running = true;
    clearHandle();
    timerId = setIntervalFn(tick, 1000);
    emit();
    return snapshot();
  }

  function togglePause() {
    return paused ? resume() : pause();
  }

  function setLimit(nextLimit) {
    limit = normLimit(nextLimit);
    if (!started) {
      remainSeconds = limit;
      elapsedSeconds = 0;
      overtimeSeconds = 0;
    } else if (limit === 0) {
      remainSeconds = 0;
      overtimeSeconds = 0;
    } else if (elapsedSeconds < limit) {
      remainSeconds = limit - elapsedSeconds;
      overtimeSeconds = 0;
    } else {
      remainSeconds = 0;
      overtimeSeconds = elapsedSeconds - limit;
    }
    emit();
    return snapshot();
  }

  function stop() {
    clearHandle();
    running = false;
    return snapshot();
  }

  return {
    getState: snapshot,
    start,
    pause,
    resume,
    togglePause,
    setLimit,
    tick,
    stop,
  };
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

  const fallbackRight = cleanSkel || analysisLead || '';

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
 * - 语文：仅今日新筛文言文核心考点（!day0Done 或今日新录）；现代文反常识/妙句已彻底剥离，绝不再入队列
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

  // 现代文反常识 / 妙句彻底移出「当天快刷」与全站复习队列：
  // 不再读取 essay.annotations，也不再读取历史 pauseNotes（旧本地数据静默忽略，不报错、不丢失批注）。
  void modernEssays;
  void pauseNotes;

  const chinese = classicalToday;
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

/** 判定记录是否属于今天（Day 0）新录入且尚未进入第 1 轮复刷 */
export function isDay0FreshRecord(rec, now = Date.now()) {
  if (!rec) return false;
  const todayStart = startOfDay(now);
  const ts = Number(rec.createdAt || rec.startAt || 0);
  const createdToday = Number.isFinite(ts) && ts >= todayStart && ts < todayStart + DAY;
  return createdToday && (Number(rec.round) || 0) === 0;
}

/**
 * V1.6 栏 2「4 轮记忆复习」（1 / 3 / 7 / 15 天记忆轨，物理 | 数学 | 语文严格隔离，不设全部混排）
 * 【Day 0 / Day 1 边界铁律】：
 * 当天（Day 0）录入的 A 类概念卡与文言核心考点当天仅进「当天快刷」，第 1 轮到期日为「录入日 + 1 天」，
 * 绝不在录入当天出现在 4 轮记忆复习队列中。
 */
export function buildFourRoundMemoryQueues({
  cards = [],
  problems = [],
  classicalPoints = [],
  now = Date.now(),
} = {}) {
  const notebook = buildCognitiveNotebookEntries({ cards, problems, classicalPoints });
  const filterA = (list) => {
    const active = list.filter((c) => !c.mastered && !isDay0FreshRecord(c, now));
    const explicit = active.filter((c) => c.pathology === 'A_knowledge' || c.quickCapture === true);
    const pool = explicit.length ? explicit : active;
    return pool
      .map((c) => ({ ...c, _isDue: isDualTrackDue(c, now) }))
      .sort((a, b) => Number(b._isDue) - Number(a._isDue) || (a.nextDue || 0) - (b.nextDue || 0));
  };

  const physics = filterA(notebook.physicsCards);
  const math = filterA(notebook.mathCards);
  const chinese = notebook.chinesePoints
    .filter((pt) => !isPointFinished(pt) && Boolean(pt.day0Done) && !isDay0FreshRecord(pt, now))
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
    const createdBase = p.createdAt || now;
    const rev = revMap.get(p.id) || {
      problemId: p.id,
      reviewTrack: TRACK_RETRIEVAL,
      round: 0,
      totalRounds: 3,
      startAt: createdBase,
      nextDue: startOfDay(createdBase) + DAY,
      inReview: true,
      reviewStatus: 'active',
    };
    const roundIdx = Math.max(0, Math.min(2, Number(rev.round) || 0));
    // Day 0 当天录入的理数 B 类错题：当天仅建档不进快刷、不强制盲测，第 1 轮严格顺延至明天（Day 1）
    if (roundIdx === 0 && isDay0FreshRecord({ createdAt: p.createdAt, startAt: rev.startAt, round: rev.round }, now)) {
      continue;
    }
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

/** 最低有效字符准入门槛（严禁空白或残缺答案进入训练队列） */
export const MIN_ACTION_ANSWER_CHARS = 6;

/**
 * 构建 V2.0 动作特训子栏 1（审题转译）、子栏 2（首步破题）、子栏 4（坑点狙击）题卡池（严格宁缺毋滥）
 * - 全部题干、高亮短句、标准答案均先经过 cleanStudyText 剥离 HTML 注释、页码与截断残字；
 * - 彻底删除本地写死规则转译表、内置示例假卡、写死 checklist 与万能假陷阱：无真实数据时诚实返回空数组 []；
 * - 首步破题与坑点狙击强制校验有效答案长度 >= 6 字符，彻底杜绝空白或捏造卡片。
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
      const effectiveCue = !isNoiseOrChapterLabel(rawCueClean) ? rawCueClean : '';
      if (!effectiveCue || !cleanStem) return;

      const located = locateClauseForCue(cleanStem, effectiveCue);
      const cleanRight = cleanStudyText(m.rightChain || '', { stripMarkdownHeading: true, stripTrailingDangle: false });
      const analysisLead = extractFirstCleanSentence(m.analysis || m.raw?.analysis || '', 120);
      let standard = '';
      if (isForeground && countEffectiveChars(cleanRight) >= MIN_ACTION_ANSWER_CHARS && !isNoiseOrChapterLabel(cleanRight)) {
        standard = cleanRight;
      } else if (countEffectiveChars(cleanRight) >= MIN_ACTION_ANSWER_CHARS && !isNoiseOrChapterLabel(cleanRight)) {
        standard = cleanRight;
      } else if (countEffectiveChars(analysisLead) >= MIN_ACTION_ANSWER_CHARS) {
        standard = analysisLead;
      }

      if (countEffectiveChars(standard) < MIN_ACTION_ANSWER_CHARS) return;
      if (countEffectiveChars(located.highlightClause) < 2) return;

      items.push({
        id: `${isForeground ? 'tr' : 'tr-res'}-${m.id}-${effectiveCue}`,
        cue: effectiveCue,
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
      }
    }
    for (const r of resMetas) {
      if (items.length >= 20) break;
      const validSig = (r.triggerSignals || []).find((s) => !isNoiseOrChapterLabel(s));
      if (validSig) {
        pushTranslateCard(r, validSig, false);
      }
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

      const realChecklist = (Array.isArray(m.relaySteps) ? m.relaySteps : [])
        .map((s) => cleanStudyText(s, { stripMarkdownHeading: true, stripTrailingDangle: false }))
        .filter((s) => s && !isNoiseOrChapterLabel(s) && countEffectiveChars(s) >= 4)
        .slice(0, 3);

      items.push({
        id: `fs-${m.id}`,
        leadModel: m.leadModel,
        supportModels: m.supportModels,
        stem: cleanStem,
        images: m.images,
        firstMove,
        checklist: realChecklist,
        problemId: m.sourceKind === 'foreground' ? m.id : '',
      });
      if (items.length >= 20) break;
    }
  } else if (subTab === 'pitfall_sniper') {
    const pushSniperCard = (m, rawTrap, isForeground) => {
      const cleanStem = safeTruncateRichText(m.stem || '', 200);
      const trap = cleanStudyText(rawTrap || '', { stripMarkdownHeading: true, stripTrailingDangle: false });
      const analysisLead = extractFirstCleanSentence(m.analysis || m.raw?.analysis || '', 130);
      const cleanRight = cleanStudyText(m.rightChain || '', { stripMarkdownHeading: true, stripTrailingDangle: false });

      const counter = [cleanRight, analysisLead].find(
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
