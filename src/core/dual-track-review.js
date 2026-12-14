/**
 * 后台双轨状态机、动态清出、防积压调度与 失误统计引擎（Task 5）
 *
 * 【双轨核心规则 · 严守原生字段口径】
 * 1. 记忆轨（TRACK_MEMORY = 'memory_1_3_7_15'）：
 *    - 适用：认知自测卡、文言文字词。
 *    - 节律：1 / 3 / 7 / 15 天（4 轮过关）；卡壳退回 Day 1，4 轮全通自动归档（mastered = true）。
 * 2. 检索轨（TRACK_RETRIEVAL = 'retrieval_1_7_30'）：
 *    - 适用：活性错题（含四格决策卡）。
 *    - 节律：1 / 7 / 30 天（3 轮动态清出：Day 1 60秒裸题盲测 → Day 7 独立整题/变式验收 → Day 30 跨单元抽查）。
 *    - 考前冲刺压缩：设置开启 `examSprintMode` 时，Day 30 临时压缩为 Day 15（即 1 / 7 / 15 天）。
 *    - 动态清出池：
 *      ① 走完检索轨 3 轮（round >= 3）自动移出活性主库 → `cardStatus = 'mastered'`；
 *      ② 连续 2 次独立全对（`independent = true` 且 `consecutivePasses >= 2`）直接触发动态清出池 → `cardStatus = 'mastered'`。
 *    - 卡壳 / 挂接「踩坑附例」：退回 Day 1（`round = 0`、`consecutivePasses = 0`、`nextDue = startOfDay(now) + DAY`），重新激活 `cardStatus = 'active'`。
 * 3. 原生字段红线：
 *    - 只读写原生字段 `nextDue / round / totalRounds / startAt / history`，绝不写任何历史别名（`nextReviewAt / reviewRound / maxRounds`）。
 *    - 每次流转均通过 `buildSnapshot()` 留存单步快照，100% 兼容 `review-undo.js` 5 秒撤销与事后回退。
 * 4. 防积压抗断更：
 *    - 按「暴露次数高 → 逾期最早」排序，单日 60 秒盲测推荐上限 8～10 题，平滑延后防待办雪崩。
 */
import { db } from './db.js';
import { bus } from './bus.js';
import { DAY, startOfDay } from './review.js';
import { applyReviewStatus, DEPRECATED_ALIAS_FIELDS } from './review-enroll.js';
import { buildSnapshot, SNAPSHOT_KEY } from './review-snapshot.js';
import { readActionLogs, recordActionMistake } from './bank-usage.js';
import { normalizeSubjectKey } from './taxonomy-dictionary.js';

export const TRACK_MEMORY = 'memory_1_3_7_15';
export const TRACK_RETRIEVAL = 'retrieval_1_7_30';

export const MEMORY_OFFSETS = Object.freeze([1, 3, 7, 15]);
export const RETRIEVAL_OFFSETS = Object.freeze([1, 7, 30]);
export const RETRIEVAL_SPRINT_OFFSETS = Object.freeze([1, 7, 15]);

/** V1.6 结构拼装星级 → 复习车道映射 */
export const STAR_REVIEW_LANES = Object.freeze({
  1: Object.freeze({
    level: 1,
    star: '★1',
    shortName: '单点直给',
    lane: 'suggest_memory',
    laneLabel: '建议归入 A 类认知自测本',
    preview: '提示：单点直给建议优先归入「A · 概念公式」，进入认知自测本 1 / 3 / 7 / 15 天 4 轮记忆轨',
    r2Mode: 'variant',
    r3Mode: 'mix',
  }),
  2: Object.freeze({
    level: 2,
    star: '★2',
    shortName: '标准单模',
    lane: 'fast_standard',
    laneLabel: '极简快车道',
    preview: '极简快车道：第 1 天裸题口述 → 第 7 天同模型变式验收 → 第 30 天脱标异法清账',
    r2Mode: 'variant',
    r3Mode: 'mix',
  }),
  3: Object.freeze({
    level: 3,
    star: '★3',
    shortName: '单模伪装',
    lane: 'fast_mid',
    laneLabel: '中档快车道',
    preview: '中档快车道：第 1 天裸题口述 → 第 7 天同模型变式验收 → 第 30 天脱敏清账',
    r2Mode: 'variant',
    r3Mode: 'mix',
  }),
  4: Object.freeze({
    level: 4,
    star: '★4',
    shortName: '多过程耦合',
    lane: 'deep_boss',
    laneLabel: '压轴深耕道',
    preview: '压轴深耕道：第 1 天遮罩口述 → 第 7 天压轴独立重做 → 第 30 天陌生压轴变式验收',
    r2Mode: 'independent_redo',
    r3Mode: 'unseen_boss_variant',
  }),
  5: Object.freeze({
    level: 5,
    star: '★5',
    shortName: '极端压轴',
    lane: 'deep_boss',
    laneLabel: '压轴深耕道 · 起手式与断点',
    preview: '压轴深耕道（侧重起手式与步骤分断点）：第 1 天遮罩口述 → 第 7 天独立重做 → 第 30 天陌生压轴验收',
    r2Mode: 'independent_redo',
    r3Mode: 'unseen_boss_variant',
  }),
});

export function getStarReviewLane(difficulty = 3) {
  const n = Math.max(1, Math.min(5, Math.round(Number(difficulty) || 3)));
  return STAR_REVIEW_LANES[n] || STAR_REVIEW_LANES[3];
}

export const CONSECUTIVE_CLEAR_TARGET = 2;
export const DEFAULT_DAILY_BLIND_CAP = 8;
export const MIN_DAILY_BLIND_CAP = 8;
export const MAX_DAILY_BLIND_CAP = 10;

export const CALC_CHECKINS_STORAGE_KEY = 'siyan.calcCheckins.v1';

/** 从本地设置读取「考前冲刺压缩开关」（Day 30 → Day 15） */
export function readExamSprintFromSettings() {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem('bojian.settings.v1');
    if (!raw) return false;
    return Boolean(JSON.parse(raw)?.examSprintMode);
  } catch {
    return false;
  }
}

/** 从本地设置读取单日 60 秒盲测推荐上限（8～10 题） */
export function readDailyBlindCapFromSettings() {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_DAILY_BLIND_CAP;
    const raw = localStorage.getItem('bojian.settings.v1');
    if (!raw) return DEFAULT_DAILY_BLIND_CAP;
    const n = Number(JSON.parse(raw)?.dailyBlindCap);
    if (Number.isFinite(n) && n >= MIN_DAILY_BLIND_CAP && n <= MAX_DAILY_BLIND_CAP) return Math.round(n);
    return DEFAULT_DAILY_BLIND_CAP;
  } catch {
    return DEFAULT_DAILY_BLIND_CAP;
  }
}

/** 解析记录所属轨道 */
export function resolveTrack(rec) {
  if (rec?.reviewTrack === TRACK_RETRIEVAL) return TRACK_RETRIEVAL;
  if (rec?.reviewTrack === TRACK_MEMORY) return TRACK_MEMORY;
  if (rec?.pathology === 'A_knowledge' || rec?.quickCapture === true || Object.prototype.hasOwnProperty.call(rec || {}, 'day0Done')) {
    return TRACK_MEMORY;
  }
  return TRACK_MEMORY;
}

/** 获取指定轨道的阶梯间隔天数 */
export function getTrackOffsets(track = TRACK_MEMORY, { examSprint = false } = {}) {
  if (track === TRACK_RETRIEVAL) {
    return examSprint ? [...RETRIEVAL_SPRINT_OFFSETS] : [...RETRIEVAL_OFFSETS];
  }
  return [...MEMORY_OFFSETS];
}

/** 计算双轨排期时间戳数组 */
export function computeDualTrackSchedule(rec, { examSprint = false } = {}) {
  const track = resolveTrack(rec);
  const offsets = getTrackOffsets(track, { examSprint });
  const start = startOfDay(rec?.startAt || rec?.createdAt || rec?.nextDue || Date.now());
  return offsets.map((d) => start + d * DAY);
}

/**
 * 获取考虑「考前冲刺压缩」后的有效下次到期时间戳：
 * 当 `examSprint === true` 且处于检索轨第 3 轮（待 Day 30 抽查）时，动态将到期日压缩为 `startOfDay(startAt) + 15 * DAY`。
 */
export function getEffectiveNextDue(rec, { examSprint = false } = {}) {
  if (!rec) return null;
  const track = resolveTrack(rec);
  const offsets = getTrackOffsets(track, { examSprint });
  const total = track === TRACK_RETRIEVAL ? offsets.length : (rec.totalRounds || offsets.length);
  const round = Math.max(0, Number(rec.round) || 0);
  if (round >= total || rec.nextDue === null || rec.nextDue === undefined) return null;
  const rawDue = Number(rec.nextDue);
  if (!Number.isFinite(rawDue)) return null;

  if (examSprint && track === TRACK_RETRIEVAL && round === offsets.length - 1) {
    const anchor = startOfDay(rec.roundEnteredAt || rec.startAt || rec.createdAt || rawDue - 30 * DAY);
    const compressed = anchor + RETRIEVAL_SPRINT_OFFSETS[RETRIEVAL_SPRINT_OFFSETS.length - 1] * DAY;
    return Math.min(rawDue, compressed);
  }
  return rawDue;
}

/** 判定双轨记录在给定时间 `now` 是否到期（跨自然日 23:59:59 严格边界） */
export function isDualTrackDue(rec, now = Date.now(), { examSprint = false } = {}) {
  if (!rec || rec.isReserve === true) return false;
  if (rec.inReview === false || rec.reviewStatus === 'not_enrolled' || rec.reviewStatus === 'graduated') return false;
  if (rec.mastered === true) return false;
  const dueTs = getEffectiveNextDue(rec, { examSprint });
  if (dueTs === null) return false;
  return dueTs <= startOfDay(now) + DAY - 1;
}

function stripAliases(obj) {
  const out = { ...obj };
  for (const k of DEPRECATED_ALIAS_FIELDS) delete out[k];
  return out;
}

/**
 * 纯函数：记忆轨（1 / 3 / 7 / 15 天 · 4 轮）状态推进（认知自测卡 / 文言记忆轨）
 * - `outcome === 'pass'`：按 1 → 3 → 7 → 15 阶梯推进，第 4 轮过关自动归档（`mastered: true, nextDue: null`）；
 * - `outcome === 'fail'`：卡壳退回 Day 1（`round = 0`, `nextDue = startOfDay(now) + 1 * DAY`, `consecutivePasses = 0`）。
 */
export function stepMemoryTrack(rec, outcome = 'pass', now = Date.now()) {
  if (!rec || typeof rec !== 'object') return null;
  const total = MEMORY_OFFSETS.length;
  const prevRound = Math.max(0, Number(rec.round) || 0);
  const history = Array.isArray(rec.history) ? rec.history : [];
  const snapKind = outcome === 'pass' ? 'memory-pass' : 'memory-reset';
  const snap = buildSnapshot(rec, snapKind, now);

  if (outcome === 'fail' || outcome === 'reset') {
    const anchor = startOfDay(now);
    const next = applyReviewStatus(
      stripAliases({
        ...rec,
        reviewTrack: TRACK_MEMORY,
        round: 0,
        totalRounds: total,
        startAt: anchor,
        nextDue: anchor + MEMORY_OFFSETS[0] * DAY,
        consecutivePasses: 0,
        mastered: false,
        reviewStatus: 'active',
        [SNAPSHOT_KEY]: snap,
        history: [...history, { round: prevRound, at: now, result: 'reset', track: TRACK_MEMORY }],
      }),
      now
    );
    return { record: next, graduated: false, resetToDay1: true };
  }

  const nextRound = Math.min(prevRound + 1, total);
  const graduated = nextRound >= total;
  const anchor = startOfDay(rec.startAt || rec.createdAt || now);
  const nextDue = graduated
    ? null
    : Math.max(anchor + MEMORY_OFFSETS[nextRound] * DAY, startOfDay(now) + DAY);
  const consecutivePasses = (Number(rec.consecutivePasses) || 0) + 1;

  const next = applyReviewStatus(
    stripAliases({
      ...rec,
      reviewTrack: TRACK_MEMORY,
      round: nextRound,
      totalRounds: total,
      startAt: anchor,
      nextDue,
      consecutivePasses,
      mastered: graduated,
      reviewStatus: graduated ? 'graduated' : 'active',
      [SNAPSHOT_KEY]: snap,
      history: [...history, { round: nextRound, at: now, result: 'pass', track: TRACK_MEMORY }],
    }),
    now
  );
  return { record: next, graduated, resetToDay1: false };
}

/**
 * 纯函数：检索轨（1 / 7 / 30 天，冲刺压缩 1 / 7 / 15 天）状态推进与动态清出（活性错题）
 * - `outcome === 'pass'`：
 *   - 若 `independent === true`（独立整题/变式全对），`consecutivePasses + 1`；
 *     一旦达到 `CONSECUTIVE_CLEAR_TARGET`（连续 2 次独立全对），**直接触发动态清出池**（`autoCleared = true`）；
 *   - 否则按 `1 → 7 → 30(15)` 节律推进，走完 3 轮后同样自动清出池；
 *   - `independent === false`（如 Day 1 仅 60 秒挑刀或借助线索）推进轮次但 `consecutivePasses` 归零，不误清出。
 * - `outcome === 'fail' | 'reset' | 'pitfall_reset'`：
 *   - 退回 Day 1（`round = 0`, `consecutivePasses = 0`, `nextDue = startOfDay(now) + DAY`），并保持/恢复 `active` 状态。
 */
export function stepRetrievalTrack(
  rec,
  outcome = 'pass',
  { independent = false, examSprint = false, prevCardStatus = 'active', now = Date.now() } = {}
) {
  if (!rec || typeof rec !== 'object') return null;
  const offsets = getTrackOffsets(TRACK_RETRIEVAL, { examSprint });
  const total = offsets.length; // 3
  const prevRound = Math.max(0, Number(rec.round) || 0);
  const history = Array.isArray(rec.history) ? rec.history : [];
  const snapKind =
    outcome === 'pitfall_reset'
      ? 'pitfall-reset'
      : outcome === 'pass'
        ? (independent ? 'retrieval-indep-pass' : 'retrieval-pass')
        : 'retrieval-reset';
  const snap = { ...buildSnapshot(rec, snapKind, now), prevCardStatus };

  if (outcome === 'fail' || outcome === 'reset' || outcome === 'pitfall_reset') {
    const anchor = startOfDay(now);
    const next = applyReviewStatus(
      stripAliases({
        ...rec,
        reviewTrack: TRACK_RETRIEVAL,
        round: 0,
        totalRounds: total,
        startAt: anchor,
        nextDue: anchor + offsets[0] * DAY,
        consecutivePasses: 0,
        clearedReason: '',
        reviewStatus: 'active',
        [SNAPSHOT_KEY]: snap,
        history: [
          ...history,
          {
            round: prevRound,
            at: now,
            result: 'reset',
            track: TRACK_RETRIEVAL,
            reason: outcome === 'pitfall_reset' ? 'pitfall_example' : 'stuck',
          },
        ],
      }),
      now
    );
    return {
      record: next,
      autoCleared: false,
      clearedReason: '',
      nextCardStatus: 'active',
      resetToDay1: true,
    };
  }

  const nextConsecutive = independent ? (Number(rec.consecutivePasses) || 0) + 1 : 0;
  const clearedByStreak = independent && nextConsecutive >= CONSECUTIVE_CLEAR_TARGET;
  const nextRound = clearedByStreak ? total : Math.min(prevRound + 1, total);
  const autoCleared = nextRound >= total;
  const clearedReason = autoCleared
    ? (clearedByStreak ? 'consecutive_2_independent_pass' : 'schedule_completed')
    : '';
  const anchor = startOfDay(rec.startAt || rec.createdAt || now);
  const nextDue = autoCleared
    ? null
    : Math.max(anchor + offsets[nextRound] * DAY, startOfDay(now) + DAY);

  const next = applyReviewStatus(
    stripAliases({
      ...rec,
      reviewTrack: TRACK_RETRIEVAL,
      round: nextRound,
      totalRounds: total,
      startAt: anchor,
      nextDue,
      consecutivePasses: nextConsecutive,
      clearedReason,
      reviewStatus: autoCleared ? 'graduated' : 'active',
      [SNAPSHOT_KEY]: snap,
      history: [
        ...history,
        {
          round: nextRound,
          at: now,
          result: clearedByStreak ? 'pass_clear_2x' : 'pass',
          independent: Boolean(independent),
          track: TRACK_RETRIEVAL,
          sprint: Boolean(examSprint),
        },
      ],
    }),
    now
  );

  return {
    record: next,
    autoCleared,
    clearedReason,
    nextCardStatus: autoCleared ? 'mastered' : 'active',
    resetToDay1: false,
  };
}

/** 同步更新 problems 表中的 `mistakeCardExt.cardStatus`（与动态清出/回退联动） */
async function syncProblemCardStatus(problemId, nextStatus, now, dbRef = db) {
  const prob = await dbRef.get('problems', problemId).catch(() => null);
  if (!prob) return null;
  const prevExt = prob.mistakeCardExt || prob.data?.mistakeCardExt || {};
  if (prevExt.cardStatus === nextStatus) return prob;
  const mistakeCardExt = { ...prevExt, cardStatus: nextStatus };
  const nextData = prob.data ? { ...prob.data, mistakeCardExt } : prob.data;
  const updated = { ...prob, mistakeCardExt, data: nextData, updatedAt: now };
  await dbRef.put('problems', updated);
  return updated;
}

/** 检索轨过关（写入 reviews + 自动清出时同步将活性错题移入 mastered 归档） */
export async function passRetrievalReview(
  problemId,
  { independent = false, examSprint = readExamSprintFromSettings(), now = Date.now(), dbRef = db } = {}
) {
  const rev = await dbRef.get('reviews', problemId);
  if (!rev) return null;
  const prob = await dbRef.get('problems', problemId).catch(() => null);
  const prevCardStatus = prob?.mistakeCardExt?.cardStatus || prob?.data?.mistakeCardExt?.cardStatus || 'active';

  const res = stepRetrievalTrack(rev, 'pass', { independent, examSprint, prevCardStatus, now });
  if (!res) return null;
  await dbRef.put('reviews', res.record);
  if (res.autoCleared) {
    await syncProblemCardStatus(problemId, 'mastered', now, dbRef);
    bus.emit('ledger:changed');
  }
  bus.emit('review:changed', { store: 'reviews', id: problemId, kind: 'retrieval-pass', at: now });
  return res;
}

/** 检索轨卡壳 / 踩坑附例退回 Day 1（写入 reviews + 确保活性错题为 active） */
export async function failRetrievalReview(
  problemId,
  { reason = 'fail', examSprint = readExamSprintFromSettings(), now = Date.now(), dbRef = db } = {}
) {
  const rev = await dbRef.get('reviews', problemId);
  if (!rev) return null;
  const prob = await dbRef.get('problems', problemId).catch(() => null);
  const prevCardStatus = prob?.mistakeCardExt?.cardStatus || prob?.data?.mistakeCardExt?.cardStatus || 'active';

  const outcome = reason === 'pitfall_example' ? 'pitfall_reset' : 'fail';
  const res = stepRetrievalTrack(rev, outcome, { examSprint, prevCardStatus, now });
  if (!res) return null;
  await dbRef.put('reviews', res.record);
  await syncProblemCardStatus(problemId, 'active', now, dbRef);
  bus.emit('ledger:changed');
  bus.emit('review:changed', { store: 'reviews', id: problemId, kind: outcome, at: now });
  return res;
}

/** 挂接「踩坑附例」时将原主卡退回 Day 1（复用检索轨，若尚无 review 记录则自动补建） */
export async function resetProblemByPitfallExample(
  problemId,
  { examSprint = readExamSprintFromSettings(), now = Date.now(), dbRef = db } = {}
) {
  let rev = await dbRef.get('reviews', problemId);
  if (!rev) {
    rev = {
      problemId,
      reviewTrack: TRACK_RETRIEVAL,
      round: 0,
      totalRounds: RETRIEVAL_OFFSETS.length,
      startAt: startOfDay(now),
      nextDue: startOfDay(now) + DAY,
      isReserve: false,
      inReview: true,
      reviewStatus: 'active',
      history: [],
    };
  }
  const prob = await dbRef.get('problems', problemId).catch(() => null);
  const prevCardStatus = prob?.mistakeCardExt?.cardStatus || prob?.data?.mistakeCardExt?.cardStatus || 'active';
  const res = stepRetrievalTrack({ ...rev, reviewTrack: TRACK_RETRIEVAL }, 'pitfall_reset', {
    examSprint,
    prevCardStatus,
    now,
  });
  await dbRef.put('reviews', res.record);
  await syncProblemCardStatus(problemId, 'active', now, dbRef);
  bus.emit('ledger:changed');
  bus.emit('review:changed', { store: 'reviews', id: problemId, kind: 'pitfall-reset', at: now });
  return res;
}

/** 认知自测卡（cards 表）记忆轨过关（1/3/7/15 阶梯推进，留存可撤销快照） */
export async function passMemoryCard(cardId, { now = Date.now(), dbRef = db } = {}) {
  const card = await dbRef.get('cards', cardId);
  if (!card) return null;
  const res = stepMemoryTrack(card, 'pass', now);
  if (!res) return null;
  await dbRef.put('cards', res.record);
  bus.emit('ledger:changed');
  bus.emit('review:changed', { store: 'cards', id: cardId, kind: 'memory-pass', at: now });
  return res;
}

/** 认知自测卡（cards 表）记忆轨卡壳退回 Day 1（留存可撤销快照） */
export async function failMemoryCard(cardId, { now = Date.now(), dbRef = db } = {}) {
  const card = await dbRef.get('cards', cardId);
  if (!card) return null;
  const res = stepMemoryTrack(card, 'fail', now);
  if (!res) return null;
  await dbRef.put('cards', res.record);
  bus.emit('ledger:changed');
  bus.emit('review:changed', { store: 'cards', id: cardId, kind: 'memory-reset', at: now });
  return res;
}

/* ==================== V1.6 相对间隔 + 第 3 轮错题降档 + 星级分道状态机 ==================== */

/**
 * V1.6 记忆轨（1 / 3 / 7 / 15 天相对间隔，从当次做题日重新起算）：
 * - pass: round 0→1 (+3天) / 1→2 (+7天) / 2→3 (+15天) / 3→4 (归档 mastered=true)
 * - fail: 退回第 1 轮 (round=0, nextDue=今天+1天)
 */
export function stepRelativeMemoryTrack(rec, outcome = 'pass', now = Date.now()) {
  if (!rec || typeof rec !== 'object') return null;
  const total = MEMORY_OFFSETS.length;
  const prevRound = Math.max(0, Number(rec.round) || 0);
  const today = startOfDay(now);
  const history = Array.isArray(rec.history) ? rec.history : [];
  const snap = buildSnapshot(rec, outcome === 'pass' ? 'memory-rel-pass' : 'memory-rel-reset', now);

  if (outcome === 'fail' || outcome === 'reset') {
    const next = applyReviewStatus(
      stripAliases({
        ...rec,
        reviewTrack: TRACK_MEMORY,
        round: 0,
        totalRounds: total,
        startAt: today,
        roundEnteredAt: today,
        nextDue: today + MEMORY_OFFSETS[0] * DAY,
        consecutivePasses: 0,
        mastered: false,
        reviewStatus: 'active',
        [SNAPSHOT_KEY]: snap,
        history: [...history, { round: prevRound, at: now, result: 'reset', track: TRACK_MEMORY }],
      }),
      now
    );
    return { record: next, graduated: false, resetToDay1: true, nextIntervalDays: MEMORY_OFFSETS[0] };
  }

  const nextRound = Math.min(prevRound + 1, total);
  const graduated = nextRound >= total;
  const nextIntervalDays = graduated ? 0 : MEMORY_OFFSETS[nextRound];
  const nextDue = graduated ? null : today + nextIntervalDays * DAY;
  const next = applyReviewStatus(
    stripAliases({
      ...rec,
      reviewTrack: TRACK_MEMORY,
      round: nextRound,
      totalRounds: total,
      startAt: rec.startAt || today,
      roundEnteredAt: today,
      nextDue,
      consecutivePasses: (Number(rec.consecutivePasses) || 0) + 1,
      mastered: graduated,
      reviewStatus: graduated ? 'graduated' : 'active',
      [SNAPSHOT_KEY]: snap,
      history: [...history, { round: nextRound, at: now, result: 'pass', track: TRACK_MEMORY }],
    }),
    now
  );
  return { record: next, graduated, resetToDay1: false, nextIntervalDays };
}

/**
 * V1.6 裸题快辨 3 轮状态机（1 / 7 / 30 天相对间隔 + 错题降档重计 + 考前 15 天加速 + 星级分道）：
 * - 第 1 轮（round=0，+1 天裸题口述）：
 *   * pass → 进第 2 轮（round=1），nextDue = 今天 + 7 天
 *   * fail / stuck → 留第 1 轮（round=0），nextDue = 今天 + 2 天（自动累计暴露次数）
 * - 第 2 轮（round=1，+7 天按星级分层验收）：
 *   * ★2~★3（同模型变式）：pass → 进第 3 轮（今天 + 30 天 / 考前 + 15 天）；fail → 留第 2 轮（今天 + 7 天）
 *   * ★4~★5（压轴独立重做）：
 *     ① pass_independent / pass（独立走通）→ 进第 3 轮（今天 + 30 天 / 考前 + 15 天）
 *     ② calc_slip（思路对了，计算/细节翻车）→ 自动记 1 次至 C 类失误统计，不打回逻辑原点（进第 3 轮）
 *     ③ process_broken / fail（中途过程断了）→ 留第 2 轮（今天 + 7 天）并标记推至动作特训
 * - 第 3 轮（round=2，+30 天 / 考前 +15 天终极脱敏清账）：
 *   * pass / pass_independent → 自动清出至「已掌握」（mastered=true, nextDue=null）
 *   * fail / stuck（核心规则）→ 绝不原地再推 +30 天，而是**降档退回第 2 轮（round=1），重计「今天 + 7 天」**！
 */
export function stepV16RetrievalRound(
  rec,
  verdict = 'pass',
  { difficulty = 3, examSprint = false, prevCardStatus = 'active', now = Date.now() } = {}
) {
  if (!rec || typeof rec !== 'object') return null;
  const today = startOfDay(now);
  const total = RETRIEVAL_OFFSETS.length; // 3
  const prevRound = Math.max(0, Math.min(total - 1, Number(rec.round) || 0));
  const laneInfo = getStarReviewLane(difficulty);
  const r3Days = examSprint ? 15 : 30;
  const history = Array.isArray(rec.history) ? rec.history : [];
  const snap = { ...buildSnapshot(rec, `v16-r${prevRound + 1}-${verdict}`, now), prevCardStatus };

  const isPass = verdict === 'pass' || verdict === 'pass_independent';
  const isCalcSlip = verdict === 'calc_slip';
  const isProcessBroken = verdict === 'process_broken';

  let nextRound = prevRound;
  let nextDue = today + DAY;
  let nextIntervalDays = 1;
  let autoCleared = false;
  let downgradedToRound2 = false;
  let recordCMistake = false;
  let pushToActionDrill = false;
  let exposureIncrement = 0;
  let historyResult = 'pass';

  if (prevRound === 0) {
    // 第 1 轮（+1 天 · 裸题口述）
    if (isPass) {
      nextRound = 1;
      nextIntervalDays = 7;
      nextDue = today + 7 * DAY;
      historyResult = 'pass';
    } else {
      nextRound = 0;
      nextIntervalDays = 2;
      nextDue = today + 2 * DAY;
      exposureIncrement = 1;
      historyResult = 'reset';
    }
  } else if (prevRound === 1) {
    // 第 2 轮（+7 天 · 按星级分层验收）
    if (isPass) {
      nextRound = 2;
      nextIntervalDays = r3Days;
      nextDue = today + r3Days * DAY;
      historyResult = 'pass';
    } else if (isCalcSlip) {
      // 思路对了，计算/细节翻车：记 C 类失误统计，不打回逻辑原点
      nextRound = 2;
      nextIntervalDays = r3Days;
      nextDue = today + r3Days * DAY;
      recordCMistake = true;
      historyResult = 'pass_calc_slip';
    } else {
      // 变式做错或压轴中途过程断了 → 留第 2 轮，重计「今天 + 7 天」
      nextRound = 1;
      nextIntervalDays = 7;
      nextDue = today + 7 * DAY;
      exposureIncrement = 1;
      pushToActionDrill = isProcessBroken || laneInfo.lane === 'deep_boss';
      historyResult = 'reset';
    }
  } else {
    // 第 3 轮（+30 天 / 考前 +15 天 · 终极脱敏清账）
    if (isPass) {
      nextRound = total;
      nextIntervalDays = 0;
      nextDue = null;
      autoCleared = true;
      historyResult = 'pass';
    } else {
      // 核心规则：第 3 轮做错/卡壳 → 降档退回第 2 轮，重计「今天 + 7 天」
      nextRound = 1;
      nextIntervalDays = 7;
      nextDue = today + 7 * DAY;
      downgradedToRound2 = true;
      exposureIncrement = 1;
      historyResult = 'reset';
    }
  }

  const next = applyReviewStatus(
    stripAliases({
      ...rec,
      reviewTrack: TRACK_RETRIEVAL,
      round: nextRound,
      totalRounds: total,
      startAt: rec.startAt || today,
      roundEnteredAt: today,
      nextDue,
      consecutivePasses: isPass ? (Number(rec.consecutivePasses) || 0) + 1 : 0,
      clearedReason: autoCleared ? 'v16_3round_desensitized' : '',
      mastered: autoCleared,
      reviewStatus: autoCleared ? 'graduated' : 'active',
      inReview: !autoCleared,
      [SNAPSHOT_KEY]: snap,
      history: [
        ...history,
        {
          round: nextRound,
          fromRound: prevRound,
          at: now,
          result: historyResult,
          verdict,
          lane: laneInfo.lane,
          sprint: Boolean(examSprint),
          downgradedToRound2,
          track: TRACK_RETRIEVAL,
        },
      ],
    }),
    now
  );
  if (autoCleared) {
    next.inReview = false;
    next.reviewStatus = 'graduated';
    next.nextDue = null;
  }

  return {
    record: next,
    lane: laneInfo,
    nextRound,
    nextIntervalDays,
    autoCleared,
    downgradedToRound2,
    recordCMistake,
    pushToActionDrill,
    exposureIncrement,
    nextCardStatus: autoCleared ? 'mastered' : 'active',
  };
}

/** 提交 V1.6 裸题快辨轮次结算（写库 + 同步错题状态 + C 类失误自动计次 + 触发统一暴露账本） */
export async function commitV16RetrievalOutcome(
  problemId,
  verdict = 'pass',
  {
    difficulty = 3,
    examSprint = readExamSprintFromSettings(),
    subject = 'physics',
    leadModel = '',
    now = Date.now(),
    dbRef = db,
  } = {}
) {
  let rev = await dbRef.get('reviews', problemId).catch(() => null);
  const prob = await dbRef.get('problems', problemId).catch(() => null);
  const prevCardStatus = prob?.mistakeCardExt?.cardStatus || prob?.data?.mistakeCardExt?.cardStatus || 'active';
  const effDiff = Number(difficulty || prob?.mistakeCardExt?.difficulty || prob?.data?.fingerprint?.difficulty || 3);

  if (!rev) {
    const today = startOfDay(now);
    rev = {
      problemId,
      reviewTrack: TRACK_RETRIEVAL,
      round: 0,
      totalRounds: RETRIEVAL_OFFSETS.length,
      startAt: today,
      roundEnteredAt: today,
      nextDue: today,
      isReserve: false,
      inReview: true,
      reviewStatus: 'active',
      history: [],
    };
  }

  const res = stepV16RetrievalRound(rev, verdict, {
    difficulty: effDiff,
    examSprint,
    prevCardStatus,
    now,
  });
  if (!res) return null;

  await dbRef.put('reviews', res.record);
  await syncProblemCardStatus(problemId, res.nextCardStatus, now, dbRef);

  if (res.recordCMistake) {
    const subj = normalizeSubjectKey(subject || prob?.subject || prob?.data?.meta?.subject) || 'physics';
    const mdl = String(leadModel || prob?.mistakeCardExt?.leadModel || prob?.data?.fingerprint?.leadModel || '综合运算').trim();
    recordActionMistake(
      {
        subject: subj,
        model: mdl,
        action: '计算/细节翻车',
        pathology: 'P4_calc',
        note: `第 7 天压轴独立重做：思路正确但计算或细节失误（${prob?.title || problemId}）`,
      },
      now
    );
  }

  bus.emit('db:reviews-changed', { id: problemId });
  bus.emit('ledger:changed');
  bus.emit('review:changed', { store: 'reviews', id: problemId, kind: `v16-${verdict}`, at: now });
  return res;
}

/** 提交 V1.6 相对间隔 4 轮记忆轨打卡（物理/数学 A 类概念卡） */
export async function commitRelativeMemoryCard(cardId, outcome = 'pass', { now = Date.now(), dbRef = db } = {}) {
  const card = await dbRef.get('cards', cardId);
  if (!card) return null;
  const res = stepRelativeMemoryTrack(card, outcome, now);
  if (!res) return null;
  await dbRef.put('cards', res.record);
  bus.emit('db:cards-changed', { id: cardId });
  bus.emit('ledger:changed');
  bus.emit('review:changed', { store: 'cards', id: cardId, kind: `memory-rel-${outcome}`, at: now });
  return res;
}

/**
 * 手动编辑四格卡状态（待整理 ↔ 攻克中 ↔ 已掌握）时同步 reviews 队列状态：
 * - 切到 mastered：标记毕业并清空 nextDue，防止「已掌握」错题继续在今日复习/盲测弹窗中复活；
 * - 从 mastered 切回 active / inbox：恢复入队并排到第 1 天，避免重新激活后卡死在已毕业池。
 */
export async function syncReviewWithManualCardStatus(
  problemId,
  nextStatus,
  { prevStatus = '', now = Date.now(), dbRef = db } = {}
) {
  if (!problemId || !['inbox', 'active', 'mastered'].includes(nextStatus)) return null;
  const rev = await dbRef.get('reviews', problemId).catch(() => null);
  const track = rev?.reviewTrack === TRACK_RETRIEVAL ? TRACK_RETRIEVAL : TRACK_MEMORY;
  const total = track === TRACK_RETRIEVAL ? RETRIEVAL_OFFSETS.length : MEMORY_OFFSETS.length;

  if (nextStatus === 'mastered') {
    if (!rev) return null;
    if (rev.reviewStatus === 'graduated' && rev.nextDue === null) return rev;
    const snap = { ...buildSnapshot(rev, 'manual-master', now), prevCardStatus: prevStatus || 'active' };
    const next = applyReviewStatus(
      stripAliases({
        ...rev,
        round: total,
        totalRounds: total,
        nextDue: null,
        mastered: true,
        clearedReason: 'manual_mastered',
        reviewStatus: 'graduated',
        inReview: false,
        [SNAPSHOT_KEY]: snap,
        updatedAt: now,
        reviewUpdatedAt: now,
      }),
      now
    );
    next.inReview = false;
    next.reviewStatus = 'graduated';
    next.nextDue = null;
    await dbRef.put('reviews', next);
    bus.emit('review:changed', { store: 'reviews', id: problemId, kind: 'manual-master', at: now });
    return next;
  }

  // active 或 inbox：若原复习计划已毕业或缺失，重新激活并排到明天（第 1 天）
  if (!rev) {
    const created = applyReviewStatus(
      {
        problemId,
        reviewTrack: TRACK_RETRIEVAL,
        round: 0,
        totalRounds: RETRIEVAL_OFFSETS.length,
        startAt: startOfDay(now),
        nextDue: startOfDay(now) + DAY,
        consecutivePasses: 0,
        clearedReason: '',
        mastered: false,
        isReserve: false,
        inReview: true,
        reviewStatus: 'active',
        history: [],
        updatedAt: now,
        reviewUpdatedAt: now,
      },
      now
    );
    await dbRef.put('reviews', created);
    bus.emit('review:changed', { store: 'reviews', id: problemId, kind: 'manual-reactivate', at: now });
    return created;
  }

  const wasGraduated = rev.reviewStatus === 'graduated' || rev.nextDue === null || rev.mastered === true || rev.inReview === false;
  if (!wasGraduated) return rev;

  const snap = { ...buildSnapshot(rev, 'manual-reactivate', now), prevCardStatus: prevStatus || 'mastered' };
  const prevCleared = rev.clearedFields && typeof rev.clearedFields === 'object' ? rev.clearedFields : {};
  const next = applyReviewStatus(
    stripAliases({
      ...rev,
      round: 0,
      totalRounds: total,
      startAt: startOfDay(now),
      nextDue: startOfDay(now) + DAY,
      consecutivePasses: 0,
      clearedReason: '',
      mastered: false,
      inReview: true,
      reviewStatus: 'active',
      [SNAPSHOT_KEY]: snap,
      clearedFields: { ...prevCleared, clearedReason: now },
      updatedAt: now,
      reviewUpdatedAt: now,
    }),
    now
  );
  await dbRef.put('reviews', next);
  bus.emit('review:changed', { store: 'reviews', id: problemId, kind: 'manual-reactivate', at: now });
  return next;
}

/* ==================== 防积压抗断更调度器 ==================== */

/**
 * 断更恢复与防待办雪崩调度器（纯函数）：
 * - 筛选当前到期项；
 * - 排序规则：① 统一总账暴露次数高优先 → ② 逾期最早（nextDue 最小）优先 → ③ 创建时间早优先；
 * - 施加单日 60 秒盲测推荐上限（8～10 题），超出部分平滑顺延，不一次性压垮学生。
 *
 * @param {Array<{id: string, review: object, exposureKey?: string, exposureCount?: number, createdAt?: number}>} items
 * @param {{exposureMap?: Map<string, {totalCount:number}>|object, dailyCap?: number, examSprint?: boolean, now?: number}} [opts]
 */
export function buildAntiBacklogQueue(
  items = [],
  { exposureMap = null, dailyCap = DEFAULT_DAILY_BLIND_CAP, examSprint = false, now = Date.now() } = {}
) {
  const cap = Math.max(1, Math.min(MAX_DAILY_BLIND_CAP, Math.round(Number(dailyCap) || DEFAULT_DAILY_BLIND_CAP)));
  const todayStart = startOfDay(now);

  const getExposure = (it) => {
    if (Number.isFinite(Number(it?.exposureCount))) return Number(it.exposureCount);
    const k = String(it?.exposureKey || '').trim();
    if (!k || !exposureMap) return 0;
    if (exposureMap instanceof Map) return Number(exposureMap.get(k)?.totalCount ?? exposureMap.get(k) ?? 0);
    return Number(exposureMap[k]?.totalCount ?? exposureMap[k] ?? 0);
  };

  const dueList = [];
  for (const it of Array.isArray(items) ? items : []) {
    const rev = it?.review || it;
    if (!isDualTrackDue(rev, now, { examSprint })) continue;
    const effDue = getEffectiveNextDue(rev, { examSprint }) ?? todayStart;
    const overdueDays = Math.max(0, Math.floor((todayStart - startOfDay(effDue)) / DAY));
    dueList.push({
      ...it,
      effectiveNextDue: effDue,
      overdueDays,
      exposureCount: getExposure(it),
    });
  }

  dueList.sort(
    (a, b) =>
      b.exposureCount - a.exposureCount ||
      a.effectiveNextDue - b.effectiveNextDue ||
      (a.createdAt || 0) - (b.createdAt || 0)
  );

  const todayBatch = dueList.slice(0, cap);
  const deferred = dueList.slice(cap);
  const maxOverdueDays = dueList.reduce((m, x) => Math.max(m, x.overdueDays), 0);

  return {
    dailyCap: cap,
    totalDue: dueList.length,
    todayBatch,
    deferred,
    deferredCount: deferred.length,
    maxOverdueDays,
  };
}

/* ==================== 执行失误率统计 + 10 分钟纯计算打卡 ==================== */

export function readPureCalcCheckins() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CALC_CHECKINS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x === 'object') : [];
  } catch {
    return [];
  }
}

export function writePureCalcCheckins(list, { silent = false } = {}) {
  const clean = (Array.isArray(list) ? list : []).slice(-120);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CALC_CHECKINS_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch { /* ignore */ }
  if (!silent) {
    bus.emit('calcCheckins:changed', clean);
    bus.emit('db:changed', { storeName: 'calcCheckins' });
  }
  return clean;
}

/** 记录一次「10 分钟纯计算打卡」+ 草稿纸分区规范自检 */
export function recordPureCalcCheckin(
  { subject = 'physics', minutes = 10, draftClean = true, note = '', problemId = '' } = {},
  now = Date.now()
) {
  const entry = {
    id: `calc_${now}_${Math.random().toString(36).slice(2, 6)}`,
    subject: normalizeSubjectKey(subject) || 'physics',
    minutes: Math.max(1, Math.min(60, Math.round(Number(minutes) || 10))),
    draftClean: Boolean(draftClean),
    note: String(note || '').trim(),
    problemId: String(problemId || '').trim(),
    at: now,
  };
  const next = writePureCalcCheckins([...readPureCalcCheckins(), entry]);
  return { entry, all: next };
}

function fmtDayKey(ts) {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * 计算各板块 动作与计算失误率与近 N 天折线趋势（纯函数）。
 */
export function computeCPathologyStats({
  problems = [],
  actionLogs = null,
  calcCheckins = null,
  now = Date.now(),
  days = 14,
} = {}) {
  const fgProblems = (Array.isArray(problems) ? problems : []).filter((p) => p && p.isReserve !== true);
  const logs = Array.isArray(actionLogs) ? actionLogs : readActionLogs();
  const checkins = Array.isArray(calcCheckins) ? calcCheckins : readPureCalcCheckins();

  // 按板块（模型 / 动作）统计总事件数与 失误事件数
  const sectionMap = new Map();
  const bumpSection = (name, isC, count = 1, subject = 'physics') => {
    const key = String(name || '').trim() || '综合运算';
    if (!sectionMap.has(key)) {
      sectionMap.set(key, { name: key, subject, cCount: 0, totalCount: 0 });
    }
    const row = sectionMap.get(key);
    row.totalCount += count;
    if (isC) row.cCount += count;
  };

  const C_CODES = new Set(['C_execution', 'P4_calc']);
  let totalCErrors = 0;

  for (const p of fgProblems) {
    const ext = p.mistakeCardExt || p.data?.mistakeCardExt || {};
    const subj = normalizeSubjectKey(p.subject || p.data?.meta?.subject) || 'physics';
    const sec = ext.leadModel || p.data?.fingerprint?.leadModel || p.data?.meta?.modules?.[0] || (subj === 'math' ? '数学综合' : '物理综合');
    const isC = C_CODES.has(ext.pathology);
    if (isC) totalCErrors += 1;
    bumpSection(sec, isC, 1, subj);
  }

  for (const log of logs) {
    if (!log || typeof log !== 'object') continue;
    const cnt = Math.max(1, Number(log.count) || 1);
    const subj = normalizeSubjectKey(log.subject) || 'physics';
    const sec = log.action || log.model || '动作执行';
    totalCErrors += cnt;
    bumpSection(sec, true, cnt, subj);
  }

  const bySection = [...sectionMap.values()]
    .map((r) => ({
      ...r,
      errorRatePct: r.totalCount > 0 ? Math.round((r.cCount / r.totalCount) * 100) : 0,
    }))
    .filter((r) => r.cCount > 0)
    .sort((a, b) => b.errorRatePct - a.errorRatePct || b.cCount - a.cCount || a.name.localeCompare(b.name, 'zh-CN'));

  // 近 N 天折线趋势
  const span = Math.max(3, Math.min(30, Number(days) || 14));
  const today0 = startOfDay(now);
  const buckets = new Map();
  const dailyTrend = [];
  for (let i = span - 1; i >= 0; i--) {
    const ts = today0 - i * DAY;
    const key = fmtDayKey(ts);
    const d = new Date(ts);
    const item = {
      dateKey: key,
      label: `${d.getMonth() + 1}/${d.getDate()}`,
      cCount: 0,
      totalEvents: 0,
      errorRatePct: 0,
    };
    buckets.set(key, item);
    dailyTrend.push(item);
  }

  for (const p of fgProblems) {
    const k = fmtDayKey(p.createdAt || p.updatedAt || now);
    const b = buckets.get(k);
    if (!b) continue;
    b.totalEvents += 1;
    const ext = p.mistakeCardExt || p.data?.mistakeCardExt || {};
    if (C_CODES.has(ext.pathology)) b.cCount += 1;
  }
  for (const log of logs) {
    const k = fmtDayKey(log.createdAt || log.updatedAt || now);
    const b = buckets.get(k);
    if (!b) continue;
    const cnt = Math.max(1, Number(log.count) || 1);
    b.totalEvents += cnt;
    b.cCount += cnt;
  }
  for (const ck of checkins) {
    const k = fmtDayKey(ck.at || now);
    const b = buckets.get(k);
    if (!b) continue;
    // 完成纯计算打卡计入分母，体现执行稳定度上升
    b.totalEvents += 1;
  }
  for (const b of dailyTrend) {
    b.errorRatePct = b.totalEvents > 0 ? Math.round((b.cCount / b.totalEvents) * 100) : 0;
  }

  const cleanCheckins = checkins.filter((c) => c.draftClean).length;
  const draftCleanRatePct = checkins.length > 0 ? Math.round((cleanCheckins / checkins.length) * 100) : 0;
  const todayKey = fmtDayKey(now);
  const todayCheckinCount = checkins.filter((c) => fmtDayKey(c.at) === todayKey).length;

  return {
    bySection,
    dailyTrend,
    summary: {
      totalCErrors,
      totalProblems: fgProblems.length,
      totalCalcCheckins: checkins.length,
      todayCheckinCount,
      draftCleanRatePct,
    },
  };
}

/** 生成简洁 Swiss Editorial 风格 SVG 折线趋势图（零第三方依赖） */
export function renderCPathologyTrendSvg(dailyTrend = []) {
  const list = Array.isArray(dailyTrend) ? dailyTrend : [];
  const W = 420;
  const H = 110;
  const padL = 26;
  const padR = 12;
  const padT = 12;
  const padB = 22;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const n = Math.max(1, list.length);

  const pts = list.map((d, i) => {
    const x = padL + (n > 1 ? (i / (n - 1)) * innerW : innerW / 2);
    const y = padT + innerH * (1 - Math.min(100, Math.max(0, d.errorRatePct || 0)) / 100);
    return { x, y, ...d };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = pts.length
    ? `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} Z`
    : '';

  const dots = pts
    .filter((p) => p.totalEvents > 0)
    .map(
      (p) =>
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3" fill="#B5493A"><title>${p.label}: 失误率 ${p.errorRatePct}% (${p.cCount}/${p.totalEvents})</title></circle>`
    )
    .join('');

  const xLabels = pts
    .filter((_, i) => i === 0 || i === Math.floor((n - 1) / 2) || i === n - 1)
    .map((p) => `<text x="${p.x.toFixed(1)}" y="${H - 5}" text-anchor="middle" font-size="9.5" fill="#7A827D">${p.label}</text>`)
    .join('');

  return `<svg class="mb-c-trend-svg" viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="近14天失误率趋势">
    <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="#EBE7DD" stroke-dasharray="2,3" />
    <line x1="${padL}" y1="${padT + innerH / 2}" x2="${W - padR}" y2="${padT + innerH / 2}" stroke="#EBE7DD" stroke-dasharray="2,3" />
    <line x1="${padL}" y1="${padT + innerH}" x2="${W - padR}" y2="${padT + innerH}" stroke="#E2DDD2" />
    <text x="${padL - 4}" y="${padT + 3}" text-anchor="end" font-size="9" fill="#8C938E">100%</text>
    <text x="${padL - 4}" y="${padT + innerH / 2 + 3}" text-anchor="end" font-size="9" fill="#8C938E">50%</text>
    <text x="${padL - 4}" y="${padT + innerH + 3}" text-anchor="end" font-size="9" fill="#8C938E">0%</text>
    ${areaPath ? `<path d="${areaPath}" fill="rgba(181,73,58,0.08)" />` : ''}
    ${linePath ? `<path d="${linePath}" fill="none" stroke="#B5493A" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />` : ''}
    ${dots}
    ${xLabels}
  </svg>`;
}
