/**
 * 重置「作答与错因」（覆盖全学科：物理 / 数学 / 语文等所有走 problems 的错题）
 *
 * 【只动 progress 一张表】
 * 用户作答与错因全部落在 `progress`（keyPath: problemId）：
 * - 通用：`mistakes[]`（错因归类，元素 {qid, errorType, subFault?, label, manual?}）
 * - 计算大题（engines/calc）：`solvedAudit[]`、`solvedModules[]`、`decision{mine,prescription}`
 * - 选择 / 填空（engines/choice）：`selected[]`、`revealed`、`decision{mine,prescription}`
 * - 数学（engines/math）：`decisionLog{mine,prescription}`
 *
 * 题干 / 解析 / 结构指纹 / 书目出处在 `problems.data`，配图在 `images`，
 * 复习队列在 `reviews` 与 `cards` —— 本模块**一律不碰**，因此「严格保留」是结构性保证。
 *
 * 【防回弹】清空后的空值会被 merge 的「旧值补齐」规则复活，因此必须：
 * 1. 写 `updatedAt`（progress 历史记录没有时间戳，会被判定为最旧）；
 * 2. 写 `clearedFields` 清空意图标记，阻止云端旧值补齐。
 */
import { db } from './db.js';
import { bus } from './bus.js';
import { isEmptyValue, withClearedFields, stampAnswerReset } from './merge.js';

/** 允许被重置的字段白名单（只清作答与错因，不动任何视图偏好） */
export const RESETTABLE_FIELDS = [
  'mistakes',      // 错因归类（审题踩坑 / 选项错因 / 手动补记）
  'selected',      // 已选选项
  'revealed',      // 是否已提交核对
  'solvedAudit',   // 审题训练已答对条目
  'solvedModules', // 已点亮的模型模块
  'decision',      // 物理 / 选择：卡在哪一步 & 处方（错因笔记）
  'decisionLog',   // 数学：决策链病历 & 处方（错因笔记）
];

/** 各字段重置后的规范空值 */
const CANONICAL_EMPTY = {
  mistakes: () => [],
  selected: () => [],
  revealed: () => false,
  solvedAudit: () => [],
  solvedModules: () => [],
  decision: () => ({ mine: '', prescription: '' }),
  decisionLog: () => ({ mine: '', prescription: '' }),
};

function hasOwn(obj, key) {
  return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

/** 判断某字段是否真的有内容可清 */
function isFieldDirty(field, value) {
  if (value === null || value === undefined) return false;
  if (field === 'revealed') return value === true;
  if (field === 'decision' || field === 'decisionLog') {
    return Boolean(String(value?.mine || '').trim() || String(value?.prescription || '').trim());
  }
  if (Array.isArray(value)) return value.length > 0;
  return !isEmptyValue(value);
}

/**
 * 该题的作答 / 错因是否有内容可重置（用于决定按钮是否可用）
 * @param {object|null} progress progress 记录
 */
export function hasResettableContent(progress) {
  if (!progress || typeof progress !== 'object') return false;
  return RESETTABLE_FIELDS.some((f) => hasOwn(progress, f) && isFieldDirty(f, progress[f]));
}

/**
 * 构造重置后的 progress 记录（纯函数，不修改入参）
 *
 * @param {object} progress 现有 progress 记录
 * @param {number} now
 * @returns {{next: object, cleared: string[]}|null} 无记录时返回 null
 */
export function buildResetProgress(progress, now = Date.now()) {
  if (!progress || typeof progress !== 'object') return null;
  const base = { ...progress };
  const cleared = [];

  for (const f of RESETTABLE_FIELDS) {
    if (!hasOwn(base, f)) continue;
    base[f] = CANONICAL_EMPTY[f]();
    cleared.push(f);
  }
  // 详情页与屡错雷达都读 progress.mistakes，缺失时补一个空数组（同样打清空标记）
  if (!hasOwn(base, 'mistakes')) {
    base.mistakes = [];
    cleared.push('mistakes');
  }

  const next = withClearedFields(base, cleared, now);
  next.updatedAt = now;
  // 领域时间戳：合并时作答/错因整组按它判新旧，云端旧答案与旧错因不会再补齐回来
  const stamped = stampAnswerReset(next, now);
  return { next: stamped, cleared };
}

/**
 * 执行重置：只清空该题的作答与错因
 *
 * @param {string} problemId
 * @param {number} [now]
 * @returns {Promise<{ok: boolean, reason?: string, cleared?: string[], record?: object}>}
 */
export async function resetAnswerAndMistakes(problemId, now = Date.now()) {
  const progress = await db.get('progress', problemId);
  if (!progress) return { ok: false, reason: 'no-progress' };
  const built = buildResetProgress(progress, now);
  if (!built) return { ok: false, reason: 'no-progress' };
  await db.put('progress', built.next);
  // 广播「作答与错因已重置」：已挂载的精析页引擎据此清空内存态并解除选项/错因锁定
  bus.emit('progress:reset', { problemId, cleared: built.cleared, at: now });
  return { ok: true, cleared: built.cleared, record: built.next };
}
