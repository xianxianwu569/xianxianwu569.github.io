/**
 * 4 轮过关间隔复习（当天在题末做认知卡检测即算当天回顾）
 * 正式 4 轮排期：第 1 天（+1天，只复盘思路）、第 3 天（+3天，从头做一遍）、第 7 天（+7天，从头做一遍）、第 15 天（+15天，从头做一遍）
 */
import { db } from './db.js';
import { bus } from './bus.js';
import { applyReviewStatus, excludeReserveDerived } from './review-enroll.js';
import { buildSnapshot, SNAPSHOT_KEY } from './review-snapshot.js';

export const OFFSETS_DAYS = [1, 3, 7, 15];
export const TOTAL_ROUNDS = 4;
export const DAY = 86400000;

function readExamSprintFlag() {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem('bojian.settings.v1');
    return raw ? Boolean(JSON.parse(raw)?.examSprintMode) : false;
  } catch {
    return false;
  }
}

export function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function scheduleOf(rev, { examSprint } = {}) {
  const start = startOfDay(rev.startAt || rev.nextDue || Date.now());
  if (rev?.reviewTrack === 'retrieval_1_7_30') {
    const sprint = examSprint !== undefined ? Boolean(examSprint) : readExamSprintFlag();
    const offsets = sprint ? [1, 7, 15] : [1, 7, 30];
    return offsets.map((o) => start + o * DAY);
  }
  return OFFSETS_DAYS.map((o) => start + o * DAY);
}

export function getTotalRounds(rev) {
  if (rev?.reviewTrack === 'retrieval_1_7_30') return 3;
  return Math.min(TOTAL_ROUNDS, rev?.totalRounds || TOTAL_ROUNDS);
}

export function isFinished(rev) {
  if (!rev) return false;
  if (rev.reviewStatus === 'graduated' || rev.mastered === true) return true;
  return (rev.round || 0) >= getTotalRounds(rev);
}

export function isDue(rev, now = Date.now(), { examSprint } = {}) {
  if (!rev || isFinished(rev) || !rev.nextDue) return false;
  if (rev.inReview === false || rev.reviewStatus === 'not_enrolled' || rev.reviewStatus === 'graduated' || rev.mastered === true) {
    return false;
  }
  let dueTs = rev.nextDue;
  if (rev.reviewTrack === 'retrieval_1_7_30' && (rev.round || 0) === 2) {
    const sprint = examSprint !== undefined ? Boolean(examSprint) : readExamSprintFlag();
    if (sprint) {
      const anchor = startOfDay(rev.startAt || rev.createdAt || dueTs - 30 * DAY);
      dueTs = Math.min(dueTs, anchor + 15 * DAY);
    }
  }
  return dueTs <= startOfDay(now) + DAY - 1;
}

export function fmtDate(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/**
 * 标记「当天认知卡与解题思路回顾」已完成（第 0 天）
 */
export async function markTodayChecked(problemId, now = Date.now()) {
  const rev = await db.get('reviews', problemId);
  if (!rev || rev.todayChecked) return rev;
  // 打卡前留存单步快照（仅最近 1 次），供「撤销上次打卡」使用
  const next = applyReviewStatus(
    {
      ...rev,
      todayChecked: true,
      todayCheckedAt: now,
      [SNAPSHOT_KEY]: buildSnapshot(rev, 'today-check', now),
    },
    now
  );
  await db.put('reviews', next);
  bus.emit('review:changed', { store: 'reviews', id: problemId, kind: 'today-check', at: now });
  return next;
}

/**
 * 独立做对 / 回顾完成：
 * - 第 1 轮（第 1 天·思路）过关 → 进入第 2 轮（第 3 天从头做一遍）
 * - 第 2 轮（第 3 天，且此前未在第 3 天做错）做对 → 直接跳过第 3 轮（第 7 天），直达第 4 轮（第 15 天）
 * - 若第 3 天做错过（r2Failed=true），则过关后依次走第 3 轮（第 7 天）→ 第 4 轮（第 15 天）
 */
export async function passRound(problemId, now = Date.now()) {
  const rev = await db.get('reviews', problemId);
  if (!rev) return null;
  const total = getTotalRounds(rev);
  const prevRound = rev.round || 0;
  const jumpedToFinal = prevRound === 1 && !rev.r2Failed && total >= 4;
  const round = jumpedToFinal ? total - 1 : Math.min(prevRound + 1, total);

  const next = {
    ...rev,
    totalRounds: total,
    round,
    skippedRounds: jumpedToFinal ? [2] : (rev.skippedRounds || []),
    [SNAPSHOT_KEY]: buildSnapshot(rev, 'round-pass', now),
    history: [
      ...(rev.history || []),
      jumpedToFinal
        ? { round, jumpedFrom: 2, at: now, result: 'pass_jump4' }
        : { round, at: now, result: 'pass' },
    ],
  };
  if (round >= total) {
    next.nextDue = null;
  } else {
    const sched = scheduleOf(next);
    next.nextDue = Math.max(sched[round], startOfDay(now) + DAY);
  }
  // nextDue 定稿后刷新复习状态（inReview / reviewStatus）
  const finalRec = applyReviewStatus(next, now);
  await db.put('reviews', finalRec);
  bus.emit('review:changed', { store: 'reviews', id: problemId, kind: 'round-pass', at: now });
  return { ...finalRec, jumpedToFinal };
}

/**
 * 卡壳 / 做错 · 重置本轮：若在第 2 轮（第 3 天）出错，标记 r2Failed=true，后续将完整走第 7 天和第 15 天
 */
export async function resetRound(problemId, now = Date.now()) {
  const rev = await db.get('reviews', problemId);
  if (!rev) return null;
  const prevRound = rev.round || 0;
  const next = applyReviewStatus(
    {
      ...rev,
      totalRounds: getTotalRounds(rev),
      r2Failed: prevRound === 1 ? true : Boolean(rev.r2Failed),
      nextDue: startOfDay(now) + DAY,
      [SNAPSHOT_KEY]: buildSnapshot(rev, 'round-reset', now),
      history: [...(rev.history || []), { round: prevRound, at: now, result: 'reset' }],
    },
    now
  );
  await db.put('reviews', next);
  bus.emit('review:changed', { store: 'reviews', id: problemId, kind: 'round-reset', at: now });
  return next;
}

export async function countDue() {
  const [list, problems] = await Promise.all([
    db.getAll('reviews').catch(() => []),
    db.getAll('problems').catch(() => []),
  ]);
  // 后台储备题（isReserve: true）及其衍生复习计划不计入前台「今日待复习」
  return excludeReserveDerived(list, problems).filter((r) => isDue(r)).length;
}
