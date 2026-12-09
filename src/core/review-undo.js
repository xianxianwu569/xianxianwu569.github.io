/**
 * 撤销上一次打卡（4 轮复习 / 当天快刷 / 当天认知卡）
 *
 * 【能力】
 * 1. `undoLastCheckin('problem', problemId)`  —— 还原 `reviews` 表
 * 2. `undoLastCheckin('classical', pointId)`  —— 还原 `classicalPoints` 表（语文文言文考点）
 *
 * 【红线】
 * - 只还原快照里记录的字段，绝不删除任何记录、不写墓碑；
 * - 撤销成功后立即清空快照，同一份快照只能撤销一次（杜绝无限回滚）；
 * - 撤销会写 `updatedAt` 与 `clearedFields`，保证下一次与云端合并时
 *   旧状态（更大轮次 / 非空 history / 已打卡标记）不会回弹。
 */
import { db } from './db.js';
import { bus } from './bus.js';
import { applyReviewStatus } from './review-enroll.js';
import { startOfDay } from './review.js';
import { isEmptyValue, withClearedFields, stampReviewState, REVIEW_TS_KEY } from './merge.js';
import { SNAPSHOT_KEY, applySnapshot, hasSnapshot, snapshotFields } from './review-snapshot.js';

/** 撤销时需要重新计算的状态字段（由 applyReviewStatus 统一维护） */
const DERIVED_FIELDS = ['inReview', 'reviewStatus'];

/** 快照里是否明确记录了该字段（既存在、也不在 absent 名单里） */
function snapshotHas(snap, field) {
  if (!snap || typeof snap !== 'object') return false;
  if (Array.isArray(snap.absent) && snap.absent.includes(field)) return false;
  return Object.prototype.hasOwnProperty.call(snap, field);
}

/**
 * 按快照构造撤销后的记录（纯函数，便于单测）
 *
 * @param {object} rec 当前（已打卡）记录
 * @param {number} now 撤销时间戳
 * @returns {object|null} 撤销后的新记录；无可用快照时返回 null
 */
export function buildUndoRecord(rec, now = Date.now()) {
  const snap = rec?.[SNAPSHOT_KEY];
  if (!snap) return null;
  const restored = applySnapshot(rec, snap);
  if (!restored) return null;

  // 撤销后可能变成「空」的字段必须打清空标记，否则云端旧值会在下次合并时补齐回来。
  // 打卡时新增、撤销时被移除的字段（snap.absent）同样要标记，否则字段一消失就会被旧值补回。
  const absent = Array.isArray(snap.absent) ? snap.absent : [];
  const toClear = [SNAPSHOT_KEY, ...absent];
  for (const f of [...snapshotFields(restored), 'history']) {
    if (Object.prototype.hasOwnProperty.call(restored, f) && isEmptyValue(restored[f])) {
      toClear.push(f);
    }
  }

  let next = withClearedFields(restored, toClear, now);
  // 状态字段：快照里有明确值（打卡前「未进入 4 轮队列」等）→ 以快照为准，绝不重算成「复习中」；
  // 快照里没有才删掉旧值交给 applyReviewStatus 推导。
  const preserved = {};
  for (const f of DERIVED_FIELDS) {
    if (snapshotHas(snap, f)) preserved[f] = next[f];
    else delete next[f];
  }
  next = applyReviewStatus(next, now);
  Object.assign(next, preserved);
  next.updatedAt = now;
  next[REVIEW_TS_KEY] = now;
  return next;
}

/** 语文考点回退后必须重算所属篇目的「当天已刷」标记，否则仍留在 4 轮计划里 */
async function resyncClassicalPassage(rec, now) {
  if (!rec || !rec.passageId) return;
  try {
    const { syncPassageDay0Flag } = await import('./classical.js');
    await syncPassageDay0Flag(rec.passageId, now);
  } catch (err) {
    console.warn('[review-undo] 重算篇目当天快刷标记失败', err);
  }
}

/**
 * 无快照兜底：刚入队（round === 0）→ 撤回当天刷。
 * 把记录从 4 轮队列整组撤出，退回「当天快刷 / 当天认知卡」待办。
 * 纯函数，不修改入参。
 */
export function buildEnrollmentRollbackRecord(rec, now = Date.now()) {
  if (!rec || typeof rec !== 'object') return null;
  const next = { ...rec };
  for (const f of [SNAPSHOT_KEY, 'startAt', 'nextDue', 'r2Failed', 'skippedRounds']) delete next[f];
  // 只有文言文考点才有 day0Done 字段；不要给题目记录凭空加这个字段，
  // 否则会被 review-snapshot 误判为文言文记录。
  if (Object.prototype.hasOwnProperty.call(rec, 'day0Done')) next.day0Done = false;
  next.round = 0;
  next.inReview = false;
  next.reviewStatus = 'not_enrolled';
  next.history = Array.isArray(rec.history) ? rec.history : [];
  next.updatedAt = now;
  return withClearedFields(
    stampReviewState(next, now),
    [SNAPSHOT_KEY, 'startAt', 'nextDue', 'r2Failed', 'skippedRounds'],
    now
  );
}

/**
 * 无快照兜底：已打卡至少 1 轮 → 步退 1 轮。
 * 移除该轮最后一条 history，清理由这一轮产生的排期分流标记，
 * nextDue 设为今天，使条目立即回到「今日待复习」。
 * 纯函数，不修改入参。
 */
export function buildStepBackRecord(rec, now = Date.now()) {
  if (!rec || typeof rec !== 'object') return null;
  const prevRound = Number.isFinite(rec.round) ? rec.round : 0;
  if (prevRound < 1) return null;
  const next = { ...rec };
  for (const f of [SNAPSHOT_KEY, 'r2Failed', 'skippedRounds']) delete next[f];
  next.round = prevRound - 1;
  next.history = (Array.isArray(rec.history) ? rec.history : []).slice(0, -1);
  next.nextDue = startOfDay(now);
  next.reviewStatus = 'active';
  next.updatedAt = now;
  return stampReviewState(
    applyReviewStatus(withClearedFields(next, [SNAPSHOT_KEY, 'r2Failed', 'skippedRounds'], now), now),
    now
  );
}

/**
 * 直接从「全部复习计划」卡片撤销：优先快照，无快照走兜底回退。
 *
 * @param {'problem'|'classical'} target 记录类型
 * @param {string} id                    problemId 或 classicalPoints.id
 * @param {number} [now]
 * @returns {Promise<{ok: boolean, reason?: string, record?: object, mode?: 'snapshot'|'fallback'}>}
 */
export async function rollbackReviewCard(target, id, now = Date.now()) {
  const store = target === 'classical' ? 'classicalPoints' : 'reviews';
  const rec = await db.get(store, id);
  if (!rec) return { ok: false, reason: 'not-found', store };

  // 有快照一律沿用既有单步回滚，保证历史行为完全不变
  if (hasSnapshot(rec)) {
    const res = await undoLastCheckin(target, id, now);
    return { ...res, mode: 'snapshot' };
  }

  const round = Number.isFinite(rec.round) ? rec.round : 0;
  const next = round === 0
    ? buildEnrollmentRollbackRecord(rec, now)
    : buildStepBackRecord(rec, now);
  if (!next) return { ok: false, reason: 'nothing-to-rollback', store };

  await db.put(store, next);
  if (store === 'classicalPoints') await resyncClassicalPassage(next, now);

  const kind = round === 0 ? 'enrollment-rollback' : 'step-back';
  bus.emit('review:changed', { store, id, kind, at: now });
  return { ok: true, store, record: next, kind, mode: 'fallback' };
}

/**
 * 撤销最近一次打卡
 *
 * @param {'problem'|'classical'} target 记录类型
 * @param {string} id                    problemId 或 classicalPoints.id
 * @param {number} [now]
 * @returns {Promise<{ok: boolean, reason?: string, record?: object, store?: string, kind?: string}>}
 */
export async function undoLastCheckin(target, id, now = Date.now()) {
  const store = target === 'classical' ? 'classicalPoints' : 'reviews';
  const rec = await db.get(store, id);
  if (!rec) return { ok: false, reason: 'not-found', store };
  if (!hasSnapshot(rec)) return { ok: false, reason: 'no-snapshot', store };

  const kind = rec[SNAPSHOT_KEY]?.kind || 'unknown';
  const next = buildUndoRecord(rec, now);
  if (!next) return { ok: false, reason: 'no-snapshot', store };

  await db.put(store, next);

  // 语文考点：撤销「当天快刷」后必须重算篇目的 todayDrilled 标记
  if (store === 'classicalPoints') await resyncClassicalPassage(next, now);

  // 广播「复习状态已回滚」：4 轮复习列表 / 详情页 / 精读页快刷列表据此立即重绘
  bus.emit('review:changed', { store, id, kind, at: now });

  return { ok: true, store, record: next, kind, mode: 'snapshot' };
}
