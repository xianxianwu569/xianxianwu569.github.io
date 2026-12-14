/**
 * 启动期「存量前台题四轮复习补录」无损迁移
 *
 * 【背景】统一入队钩子上线前录入的题目，以及通过「导入备份 / 云端合并」进入本机的题目，
 * 都不会经过 db.saveProblem()，因此可能缺少四轮复习记录（reviews）或缺少统一入队标记。
 * 本模块在启动时做一次**只增不改**的补录：
 *
 *   1. 前台题（isReserve !== true）若没有 reviews 记录 → 按统一入队器补建；
 *   2. 文言文难点若缺少入队标记（isReserve / inReview）→ 补齐标记，**保留既有 round / nextDue / history**；
 *   3. 后台储备题（isReserve: true）一律跳过，绝不拉进前台复习队列；
 *   4. 已入队的记录一律跳过 —— 天然幂等，可每次启动安全执行，无需版本号或一次性开关。
 *
 * 【铁律】本模块只新增 / 补齐复习字段，**绝不删除任何记录，绝不重置已推进的轮次**。
 */
import { db } from './db.js';
import { enrollToFourRoundReview, applyReviewStatus, isReserveRecord } from './review-enroll.js';
import { startOfDay, DAY } from './review.js';

/**
 * @param {{now?: number}} [opts]
 * @returns {Promise<{problemsScanned:number, problemsEnrolled:number, pointsScanned:number, pointsEnrolled:number, skippedReserve:number}>}
 */
export async function backfillFourRoundReview({ now = Date.now() } = {}) {
  const stats = {
    problemsScanned: 0,
    problemsEnrolled: 0,
    pointsScanned: 0,
    pointsEnrolled: 0,
    skippedReserve: 0,
  };

  const [problems, reviews, points] = await Promise.all([
    db.getAll('problems').catch(() => []),
    db.getAll('reviews').catch(() => []),
    db.getAll('classicalPoints').catch(() => []),
  ]);

  /* ---------- 数理错题：缺 reviews 记录就补建 ---------- */
  const enrolledIds = new Set(reviews.map((r) => r?.problemId).filter((id) => id !== undefined && id !== null));
  for (const p of problems) {
    stats.problemsScanned++;
    if (!p?.id) continue;
    if (isReserveRecord(p)) {
      stats.skippedReserve++;
      continue;
    }
    if (enrolledIds.has(p.id)) continue;

    // 与 db.saveProblem() 完全一致的入队参数，保证新旧题目排期口径统一
    await db.put(
      'reviews',
      enrollToFourRoundReview(
        {
          problemId: p.id,
          todayChecked: false,
          history: [],
          nextDue: startOfDay(now) + DAY,
        },
        now
      )
    );
    stats.problemsEnrolled++;
  }

  /* ---------- 文言文难点：缺入队标记就补齐（保留既有轮次与排期） ---------- */
  for (const pt of points) {
    stats.pointsScanned++;
    if (!pt?.id) continue;
    if (isReserveRecord(pt)) {
      stats.skippedReserve++;
      continue;
    }
    // 已入队过（两个标记都在）→ 跳过，保证幂等、不重复改写 updatedAt
    if (pt.isReserve !== undefined && pt.inReview !== undefined) continue;

    const enrolled = enrollToFourRoundReview(pt, now);
    // 毕业考点不得被重新标成「复习中」
    await db.put('classicalPoints', applyReviewStatus(enrolled, now));
    stats.pointsEnrolled++;
  }

  const day0Fixed = await remediateDay0Schedule({ now });
  return { ...stats, ...day0Fixed };
}

/**
 * 启动期 Day 0 / Day 1 调度边界自动纠偏（幂等、只顺延不删除）：
 * 凡录入日期 === 今天 且第 1 轮尚未完成（round === 0）的记录，
 * 若其到期日（nextDue）落在今天或更早，则自动顺延至明天（startOfDay(now) + DAY）。
 */
export async function remediateDay0Schedule({ now = Date.now(), dbRef = db } = {}) {
  const todayStart = startOfDay(now);
  const tomorrowStart = todayStart + DAY;
  const isTodayTs = (ts) => {
    const n = Number(ts);
    return Number.isFinite(n) && n >= todayStart && n < tomorrowStart;
  };
  const needsDefer = (rec, createdTs) => {
    if (!rec || rec.isReserve === true) return false;
    if (rec.inReview === false || rec.reviewStatus === 'not_enrolled' || rec.reviewStatus === 'graduated') return false;
    if (rec.mastered === true) return false;
    if ((Number(rec.round) || 0) !== 0) return false;
    if (!isTodayTs(createdTs)) return false;
    const due = Number(rec.nextDue);
    return Number.isFinite(due) && due < tomorrowStart;
  };

  const [cards, points, reviews, problems] = await Promise.all([
    dbRef.getAll('cards').catch(() => []),
    dbRef.getAll('classicalPoints').catch(() => []),
    dbRef.getAll('reviews').catch(() => []),
    dbRef.getAll('problems').catch(() => []),
  ]);
  const probMap = new Map((Array.isArray(problems) ? problems : []).map((p) => [p?.id, p]));

  let cardsDeferred = 0;
  let pointsDeferred = 0;
  let reviewsDeferred = 0;

  for (const c of Array.isArray(cards) ? cards : []) {
    if (c?.superseded) continue;
    const createdTs = c?.createdAt || c?.startAt;
    if (needsDefer(c, createdTs)) {
      await dbRef.put('cards', { ...c, nextDue: tomorrowStart, reviewUpdatedAt: now, updatedAt: now });
      cardsDeferred += 1;
    }
  }

  for (const pt of Array.isArray(points) ? points : []) {
    const createdTs = pt?.createdAt || pt?.startAt;
    if (needsDefer(pt, createdTs)) {
      await dbRef.put('classicalPoints', { ...pt, nextDue: tomorrowStart, reviewUpdatedAt: now, updatedAt: now });
      pointsDeferred += 1;
    }
  }

  for (const rev of Array.isArray(reviews) ? reviews : []) {
    const prob = probMap.get(rev?.problemId);
    if (prob?.isReserve === true) continue;
    const createdTs = prob?.createdAt || rev?.startAt;
    if (needsDefer(rev, createdTs)) {
      await dbRef.put('reviews', { ...rev, nextDue: tomorrowStart, reviewUpdatedAt: now, updatedAt: now });
      reviewsDeferred += 1;
    }
  }

  return {
    day0Deferred: cardsDeferred + pointsDeferred + reviewsDeferred,
    cardsDeferred,
    pointsDeferred,
    reviewsDeferred,
  };
}
