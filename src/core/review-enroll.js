/**
 * 统一四轮复习入队器（文言文难点 + 数学 + 物理 + 分阶训练错题共用）
 *
 * 【设计要点】
 * 1. 所有入队路径（文言文手动确认收入、数学/物理录入错题、分阶训练做错）统一走
 *    enrollToFourRoundReview()，保证复习字段一次写齐、行为一致。
 * 2. 显式标记 isReserve: false —— 明确属于前台正式错题/考点，
 *    绝不被后台储备题库过滤误伤（储备题为 isReserve: true）。
 * 3. 【字段口径】复习排期字段一律以项目既有原生字段为准：
 *    nextDue / round / totalRounds / startAt / history。
 *    历史上曾存在 nextReviewAt / reviewRound / maxRounds 三个别名做双写对齐，
 *    现已全部移除 —— 任何代码都不得再写入或读取这三个别名。
 */

/** 单日毫秒数（本地常量，避免与 review.js / db.js 形成循环依赖） */
const DAY_MS = 24 * 60 * 60 * 1000;

/** 4 轮复习间隔天数（与 review.js OFFSETS_DAYS / classical.js CLASSICAL_OFFSETS 一致） */
export const FOUR_ROUND_DAYS = [1, 3, 7, 15];

/** 总轮数 */
export const MAX_ROUNDS = 4;

/** 已被废弃的别名字段（仅用于迁移清洗与测试断言，禁止业务代码写入） */
export const DEPRECATED_ALIAS_FIELDS = ['nextReviewAt', 'reviewRound', 'maxRounds'];

/**
 * 统一入队：把任意来源的记录补齐为「四轮复习中」的标准记录。
 *
 * @param {object} record 原始记录（可只带业务字段）
 * @param {number} now    当前时间戳
 * @returns {object} 补齐复习字段后的新记录（不修改入参）
 */
export function enrollToFourRoundReview(record, now = Date.now()) {
  const src = record && typeof record === 'object' ? record : {};

  const round = Number.isFinite(src.round) ? src.round : 0;
  const totalRounds = src.totalRounds || MAX_ROUNDS;
  // 原生 nextDue 优先（文言文 day0 等场景由调用方显式指定）；
  // 显式 null 表示「已毕业」，必须保留；否则按第 1 轮间隔推算
  const nextDue = Number.isFinite(src.nextDue)
    ? src.nextDue
    : src.nextDue === null
      ? null
      : now + FOUR_ROUND_DAYS[0] * DAY_MS;

  const out = {
    ...src,

    /* ---------- 统一入队标记 ---------- */
    isReserve: false, // 明确属于前台正式错题/考点，绝不被后台题库过滤误伤
    inReview: round < totalRounds,
    reviewStatus: src.reviewStatus || (round >= totalRounds ? 'graduated' : 'active'),
    createdAt: src.createdAt || now,
    updatedAt: now,
    // 复习状态领域时间戳：合并时整组按它判新旧，防止撤销/回滚被云端旧进度顶回
    reviewUpdatedAt: now,

    /* ---------- 原生复习字段（唯一口径） ---------- */
    round,
    totalRounds,
    nextDue,
    startAt: src.startAt || src.createdAt || now,
    history: Array.isArray(src.history) ? src.history : [],
  };

  // 顺手清洗历史别名，避免旧记录把别名带到新代码里
  for (const k of DEPRECATED_ALIAS_FIELDS) delete out[k];
  return out;
}

/**
 * 轮次推进后刷新复习状态（passRound / resetRound / passPoint / failPoint 内部调用）。
 * 只维护 inReview / reviewStatus / updatedAt，**不写任何别名字段**。
 *
 * @param {object} rec  已经更新过 round / nextDue 的记录
 * @param {number} now
 */
export function applyReviewStatus(rec, now = Date.now()) {
  if (!rec || typeof rec !== 'object') return rec;
  const round = Number.isFinite(rec.round) ? rec.round : 0;
  const total = rec.totalRounds || MAX_ROUNDS;
  const out = {
    ...rec,
    inReview: round < total,
    reviewStatus: round >= total ? 'graduated' : (rec.reviewStatus || 'active'),
    updatedAt: now,
    // 复习状态领域时间戳（见 merge.js DOMAIN_TS_KEYS）
    reviewUpdatedAt: now,
  };
  for (const k of DEPRECATED_ALIAS_FIELDS) delete out[k];
  return out;
}

/**
 * 判断一条记录是否为「后台储备题」（非前台正式错题/考点）
 * 只有显式 isReserve === true 才算储备题；未标记的历史数据一律视为前台题，避免误伤。
 */
export function isReserveRecord(rec) {
  return Boolean(rec && rec.isReserve === true);
}

/** 只保留前台记录（自身未被标记为储备题） */
export function foregroundOnly(list) {
  return (Array.isArray(list) ? list : []).filter((r) => !isReserveRecord(r));
}

/**
 * 过滤掉「归属后台储备题」的衍生记录（认知卡 / 复习计划 / 答题进度等）。
 *
 * 双重判定，兼顾新旧数据：
 *   1. 记录自身 isReserve === true → 剔除；
 *   2. 记录通过 keyField 指向的题目是储备题 → 剔除（覆盖未打标的历史衍生记录）。
 *
 * @param {Array}  records  衍生记录列表
 * @param {Array|null} problems 题目列表；传 null 表示只按自身标记过滤
 * @param {string} keyField 衍生记录指向题目的字段名，默认 'problemId'
 */
export function excludeReserveDerived(records, problems = null, keyField = 'problemId') {
  const list = Array.isArray(records) ? records : [];
  if (!Array.isArray(problems)) return foregroundOnly(list);

  const fgIds = new Set(foregroundOnly(problems).map((p) => p?.id).filter((id) => id !== undefined && id !== null));
  return list.filter((r) => {
    if (isReserveRecord(r)) return false;
    const owner = r?.[keyField];
    // 无归属字段或独立录入（如文言文考点、极速录入概念闪卡 problemId: ''）不属于任何储备题，保留
    if (owner === undefined || owner === null || owner === '') return true;
    return fgIds.has(owner);
  });
}
