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

  return stats;
}
