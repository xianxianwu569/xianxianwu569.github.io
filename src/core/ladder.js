/**
 * 五阶单题动态闯关 —— 分桶算法与升降阶状态机（纯函数，无副作用，可单测）
 *
 * 【分桶口径（任务 4.1）】
 * 以题目 `difficulty`（1–5 级）为主轴映射到 一阶（基础筑基）～ 五阶（压轴通关）；
 * 每一阶内部**严格按综合相似度 matchPct 从高到低排序**，匹配度最高的排在最前面优先抽出。
 *
 * 【为什么需要「分位补齐」】
 * 实测 687 条储备题的 difficulty 只有 2 / 3 / 4 三档（5 / 542 / 140 条），**没有 1 和 5**。
 * 若严格一对一映射，一阶与五阶会天然空掉（一阶只剩 5 题）。因此采用：
 *   1. 全局按「难度升序 → 同难度内 matchPct 降序」排序；
 *   2. 按分位切成 5 段，每段一个阶梯 —— **跨阶难度单调不降**（低阶不会混进压轴题），
 *      且五阶题量均衡（687 条约每阶 137 题），不会开局就空阶；
 *   3. 每一阶内部**再按 matchPct 降序锁定顺序**，保证匹配度最高的题优先抽出。
 *
 * 【状态机（任务 4.2）】
 * - 一次只出 1 题：默认从一阶开始，每次展示当前阶梯 matchPct 最高且未做过的题；
 * - 「我做对了 → 升下一阶」：标记已击穿（持久化隐藏，绝不污染前台错题本），晋升 current+1；
 *   完成第五阶则提示五阶全部通关；
 * - 「我做错了 → 本阶再练一题」：留在当前阶梯，抽出同阶下一道 matchPct 最高的未做题；
 * - 支持随时手动跳转到任意阶梯；
 * - 空阶诚实兜底：提示「本阶后台题库暂缺 / 已刷完」，提供「跳至下一个有题的阶梯」
 *   与「由 AI 按本阶难度现场改编 1 题」，绝不拿无关题硬凑。
 *
 * 【红线】
 * 「已击穿」只写 localStorage（键 `siyan_ladder_cleared_v1`），
 * 与三阶讲义用的 `siyan_pp_passed_v1` 完全独立，互不影响；
 * 绝不向 problems / reviews / cards 写入任何记录。
 */

/** 五阶元数据（供界面进度条与卡片徽章使用） */
export const LADDER_LEVELS = Object.freeze([1, 2, 3, 4, 5]);

export const LADDER_META = Object.freeze([
  { key: 1, short: '一阶', label: '一阶 · 基础筑基', tone: 'ladder1', desc: '与原题最像的同模型题，先把基本动作练稳' },
  { key: 2, short: '二阶', label: '二阶 · 变式入门', tone: 'ladder2', desc: '同模型换情境，检验是否真懂' },
  { key: 3, short: '三阶', label: '三阶 · 变式提速', tone: 'ladder3', desc: '加一个隐藏条件或反问，压缩思考时间' },
  { key: 4, short: '四阶', label: '四阶 · 综合进阶', tone: 'ladder4', desc: '多模型叠加，开始处理干扰信息' },
  { key: 5, short: '五阶', label: '五阶 · 压轴通关', tone: 'ladder5', desc: '临界讨论与多过程综合，压轴拔高' },
]);

/** 已击穿题目的持久化键（与三阶讲义的 siyan_pp_passed_v1 刻意分开） */
export const CLEARED_STORAGE_KEY = 'siyan_ladder_cleared_v1';

/** 难度缺省值（与 schema.js / workbook.js 既有口径一致） */
export const DEFAULT_DIFFICULTY = 3;

/**
 * 取候选条目的题目本体。
 *
 * 【兼容两种入参形状（本次修复）】
 * - `scoreAndRank()` 产出 `{ item, matchPct, ... }`；
 * - `findSimilarPastPapers()` 产出 `{ paper, matchPct, ... }`（**没有 item 字段**）。
 * 过去分桶只认 `entry.item`，导致双池检索明明命中 202 道数学题，
 * `bucketByLadder()` 却把它们全部丢弃 → 五阶全「暂缺」。
 *
 * @param {object} entry
 * @returns {object|null}
 */
export function entryItem(entry) {
  if (!entry || typeof entry !== 'object') return null;
  return entry.item || entry.paper || null;
}

/** 取候选条目的题目 id */
export function entryId(entry) {
  return entryItem(entry)?.id || '';
}

/**
 * 取题目的难度等级（1–5 整数），缺失或越界时兜底为 3。
 * @param {object} item
 * @returns {number}
 */
export function normalizeDifficulty(item) {
  const raw = item?.fingerprint?.difficulty ?? item?.difficulty ?? item?.meta?.difficulty;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_DIFFICULTY;
  return Math.max(1, Math.min(5, Math.round(n)));
}

/**
 * 五阶分桶。
 *
 * 全局按「难度升序 → 同难度内 matchPct 降序」排序后按分位切成 5 段，
 * 保证跨阶难度单调不降、五阶题量均衡；每阶内部最终按 matchPct 降序锁定。
 *
 * @param {Array<{item?: object, paper?: object, matchPct: number}>} ranked scoreAndRank() / findSimilarPastPapers() 的输出
 * @returns {{1: Array, 2: Array, 3: Array, 4: Array, 5: Array}} 每阶内部按 matchPct 降序
 */
export function bucketByLadder(ranked) {
  const buckets = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  const list = (Array.isArray(ranked) ? ranked : []).filter((e) => entryItem(e));
  const n = list.length;
  if (!n) return buckets;

  // 1) 难度升序为主轴，同难度内 matchPct 降序
  const sorted = [...list].sort((a, b) => {
    const da = normalizeDifficulty(entryItem(a));
    const db = normalizeDifficulty(entryItem(b));
    if (da !== db) return da - db;
    return (b.matchPct || 0) - (a.matchPct || 0);
  });

  // 2) 按分位切成 5 段（题量不足 5 条时靠后的阶梯自然为空，由诚实兜底处理）
  const size = Math.ceil(n / LADDER_LEVELS.length);
  sorted.forEach((entry, i) => {
    const level = Math.min(LADDER_LEVELS.length, Math.floor(i / size) + 1);
    buckets[level].push(entry);
  });

  // 3) 每阶内部严格按 matchPct 降序锁定顺序
  for (const level of LADDER_LEVELS) {
    buckets[level].sort((a, b) => (b.matchPct || 0) - (a.matchPct || 0));
  }
  return buckets;
}

/**
 * 创建闯关状态。
 *
 * @param {{buckets: object, clearedIds?: Iterable<string>, startLevel?: number}} input
 * @returns {{level: number, buckets: object, cleared: Set<string>, served: Set<string>, finished: boolean}}
 */
export function createLadderState({ buckets, clearedIds = [], startLevel = 1 } = {}) {
  const level = LADDER_LEVELS.includes(Number(startLevel)) ? Number(startLevel) : 1;
  return {
    level,
    buckets: buckets || { 1: [], 2: [], 3: [], 4: [], 5: [] },
    cleared: new Set(clearedIds),
    /** 本次会话已出过的题（含做错的），用于「本阶再练一题」时跳过 */
    served: new Set(),
    finished: false,
  };
}

/**
 * 某阶剩余可练题数（未击穿且本会话未出过）。
 * @param {object} state
 * @param {number} level
 * @returns {number}
 */
export function remainingCount(state, level) {
  const arr = state?.buckets?.[level] || [];
  return arr.filter((e) => !state.cleared.has(entryId(e)) && !state.served.has(entryId(e))).length;
}

/**
 * 某阶总题数（不含已击穿）。
 * @param {object} state
 * @param {number} level
 * @returns {number}
 */
export function totalCount(state, level) {
  const arr = state?.buckets?.[level] || [];
  return arr.filter((e) => !state.cleared.has(entryId(e))).length;
}

/**
 * 抽出指定阶梯中 matchPct 最高且未做过的 1 题。
 * @param {object} state
 * @param {number} [level]
 * @returns {object|null} 形如 {item, matchPct, dims, hits, ...}；无题返回 null
 */
export function pickNext(state, level = state?.level) {
  const arr = state?.buckets?.[level] || [];
  const hit = arr.find((e) => !state.cleared.has(entryId(e)) && !state.served.has(entryId(e)));
  return hit || null;
}

/**
 * 记录本题已出过（无论对错），避免「本阶再练」立刻重复同一题。
 * @param {object} state
 * @param {string} id
 * @returns {object} 新状态
 */
export function markServed(state, id) {
  const served = new Set(state.served);
  if (id) served.add(id);
  return { ...state, served };
}

/**
 * 「我做对了 → 升下一阶」：标记已击穿并晋升。
 *
 * @param {object} state
 * @param {string} id 本题 id
 * @returns {{state: object, nextLevel: number, allCleared: boolean, reachedTop: boolean}}
 */
export function advanceOnCorrect(state, id) {
  const cleared = new Set(state.cleared);
  if (id) cleared.add(id);
  const served = new Set(state.served);
  if (id) served.add(id);

  const next = { ...state, cleared, served };
  const reachedTop = state.level >= LADDER_LEVELS.length;

  // 优先晋升到「下一阶」；若下一阶已无未做题，则顺延到最近的有题阶梯
  let nextLevel = state.level;
  let allCleared = false;
  if (!reachedTop) {
    const found = findNextNonEmptyLevel(next, state.level + 1);
    if (found === null) {
      allCleared = true;
      nextLevel = state.level;
    } else {
      nextLevel = found;
    }
  } else {
    // 已在第五阶：检查是否还有未击穿的题
    const stillLeft = LADDER_LEVELS.some((lv) => remainingCount(next, lv) > 0);
    allCleared = !stillLeft;
    nextLevel = stillLeft ? (findNextNonEmptyLevel(next, state.level) ?? state.level) : state.level;
  }

  return {
    state: { ...next, level: nextLevel, finished: allCleared },
    nextLevel,
    allCleared,
    reachedTop,
  };
}

/**
 * 「我做错了 → 本阶再练一题」：留在当前阶梯，抽同阶下一道 matchPct 最高的未做题。
 *
 * @param {object} state
 * @param {string} id 刚做错的题 id
 * @returns {{state: object, next: object|null, exhausted: boolean}}
 */
export function nextOnWrong(state, id) {
  const next = markServed(state, id);
  const item = pickNext(next, next.level);
  return {
    state: next,
    next: item,
    /** 本阶已无未做题（需提示「本阶已刷完」并给出跳转 / AI 改编兜底） */
    exhausted: !item,
  };
}

/**
 * 从 fromLevel 起（含）向后找第一个还有未做题的阶梯。
 * @param {object} state
 * @param {number} [fromLevel]
 * @returns {number|null} 找不到返回 null
 */
export function findNextNonEmptyLevel(state, fromLevel = 1) {
  for (let lv = Math.max(1, Number(fromLevel) || 1); lv <= LADDER_LEVELS.length; lv++) {
    if (remainingCount(state, lv) > 0) return lv;
  }
  return null;
}

/**
 * 手动跳转到指定阶梯。
 * @param {object} state
 * @param {number} level
 * @returns {{state: object, ok: boolean}}
 */
export function jumpToLevel(state, level) {
  const lv = Number(level);
  if (!LADDER_LEVELS.includes(lv)) return { state, ok: false };
  return { state: { ...state, level: lv }, ok: true };
}

/**
 * 取阶梯元数据。
 * @param {number} level
 */
export function getLadderMeta(level) {
  return LADDER_META.find((m) => m.key === Number(level)) || LADDER_META[0];
}

/* ==================== 已击穿持久化（仅 localStorage，绝不写数据库） ==================== */

export function getClearedIds() {
  try {
    const raw = JSON.parse(localStorage.getItem(CLEARED_STORAGE_KEY) || '[]');
    return new Set(Array.isArray(raw) ? raw : []);
  } catch {
    return new Set();
  }
}

export function markCleared(id, cleared = true) {
  const s = getClearedIds();
  if (cleared) s.add(id);
  else s.delete(id);
  try {
    localStorage.setItem(CLEARED_STORAGE_KEY, JSON.stringify([...s]));
  } catch {
    // 隐私模式下写入失败可忽略：本次会话内状态仍然正确
  }
  return s;
}

export function clearAllCleared() {
  try {
    localStorage.removeItem(CLEARED_STORAGE_KEY);
  } catch {
    // ignore
  }
}
