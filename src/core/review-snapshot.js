/**
 * 打卡前「单步快照」—— 支撑「误刷可撤销」（纯函数，零依赖）
 *
 * 【设计要点】
 * 1. 只保留最近 1 次打卡前的状态，写在记录自身的 `lastReviewSnapshot` 字段上，
 *    与记录同一次 db.put 落盘，避免「打卡成功但快照丢失」的中间态。
 * 2. 快照只存「恢复所必需的最小集合」：round / nextDue / 当天快刷状态 /
 *    最后一条打卡日志（historyLen + lastHistory），不复制整条 history，
 *    避免 JSON 膨胀。
 * 3. 本模块**不 import 任何其它模块**（避免 review.js ↔ classical.js ↔
 *    review-undo.js 形成循环依赖），只做纯数据变换。
 *
 * 【覆盖范围】
 * - 题目（problems）的 4 轮复习：`reviews` 表，字段 todayChecked / todayCheckedAt
 * - 语文文言文考点（classicalPoints）：当天快刷（day0Done）+ 4 轮复习
 */

export const SNAPSHOT_KEY = 'lastReviewSnapshot';

/**
 * 两种记录类型各自需要快照的字段（公共部分 + 类型专属部分）
 *
 * 【2026-12-09 补全】原快照只含轮次/排期，缺少「是否已进入 4 轮复习队列」的入队标记。
 * 撤销「当天快刷毕业 → 转入 4 轮复习」时，inReview / reviewStatus / isReserve / startAt
 * 若不被快照记录，就会被 applyReviewStatus 重算成「复习中」，条目再也退不回当天快刷待刷列表。
 */
const COMMON_FIELDS = [
  'round',
  'totalRounds',
  'nextDue',
  'startAt',
  'r2Failed',
  'skippedRounds',
  'inReview',
  'reviewStatus',
  'isReserve',
  'reviewTrack',
  'consecutivePasses',
  'clearedReason',
  'mastered',
];
const PROBLEM_EXTRA = ['todayChecked', 'todayCheckedAt'];
const CLASSICAL_EXTRA = ['day0Done'];

function hasOwn(obj, key) {
  return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

function cloneValue(v) {
  if (Array.isArray(v)) return v.map((x) => (x && typeof x === 'object' ? { ...x } : x));
  if (v && typeof v === 'object') return { ...v };
  return v;
}

/** 判断记录是否为文言文考点（classicalPoints） */
export function isClassicalRecord(rec) {
  return hasOwn(rec, 'day0Done');
}

/** 该记录类型需要快照的字段清单 */
export function snapshotFields(rec) {
  return isClassicalRecord(rec)
    ? [...COMMON_FIELDS, ...CLASSICAL_EXTRA]
    : [...COMMON_FIELDS, ...PROBLEM_EXTRA];
}

/**
 * 打卡前生成快照（纯函数，不修改入参）
 *
 * @param {object} rec  打卡**前**的记录（reviews 或 classicalPoints）
 * @param {string} kind 打卡类型：today-check / round-pass / round-reset / day0-pass / point-pass / point-fail
 * @param {number} now  打卡时间戳
 * @returns {object} 可直接挂到记录上的快照对象
 */
export function buildSnapshot(rec, kind = 'unknown', now = Date.now()) {
  const r = rec && typeof rec === 'object' ? rec : {};
  const history = Array.isArray(r.history) ? r.history : [];
  const snap = {
    at: now,
    kind: String(kind || 'unknown'),
    historyLen: history.length,
    lastHistory: history.length ? cloneValue(history[history.length - 1]) : null,
    // 打卡前本来就不存在的字段：撤销时必须删掉，而不是写成 null
    absent: [],
  };
  for (const f of snapshotFields(r)) {
    if (hasOwn(r, f)) {
      snap[f] = cloneValue(r[f]);
    } else {
      snap.absent.push(f);
    }
  }
  return snap;
}

/** 是否存在可撤销的快照 */
export function hasSnapshot(rec) {
  const snap = rec?.[SNAPSHOT_KEY];
  return Boolean(snap && typeof snap === 'object' && Number.isFinite(Number(snap.at)));
}

/**
 * 按快照还原记录（纯函数，不修改入参）
 *
 * - 只还原快照里真实存在的字段，不凭空造字段；
 * - history 按快照里的长度截断（长度不可用时退化为「按内容弹出最后一条」）；
 * - 还原后**删除快照**，杜绝无限回滚（同一份快照只能撤销一次）。
 *
 * @param {object} rec  当前（已打卡）记录
 * @param {object} snap 快照
 * @returns {object|null} 还原后的新记录；无快照时返回 null
 */
export function applySnapshot(rec, snap) {
  if (!rec || typeof rec !== 'object' || !snap || typeof snap !== 'object') return null;
  const next = { ...rec };
  const absent = new Set(Array.isArray(snap.absent) ? snap.absent : []);

  for (const f of snapshotFields(rec)) {
    if (absent.has(f)) {
      // 打卡前没有这个字段（打卡时才新增）→ 撤销时移除
      delete next[f];
      continue;
    }
    if (!hasOwn(snap, f)) continue;
    next[f] = cloneValue(snap[f]);
  }

  const history = Array.isArray(rec.history) ? rec.history : [];
  let restored = history;
  if (Number.isFinite(Number(snap.historyLen))) {
    restored = history.slice(0, Math.max(0, Number(snap.historyLen)));
  } else if (snap.lastHistory) {
    const last = history[history.length - 1];
    if (last && JSON.stringify(last) === JSON.stringify(snap.lastHistory)) {
      restored = history.slice(0, -1);
    }
  }
  next.history = restored;

  delete next[SNAPSHOT_KEY];
  return next;
}
