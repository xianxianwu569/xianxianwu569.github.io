/**
 * 双设备绝对防丢铁律 —— 合并引擎（纯函数，零副作用）
 *
 * 核心原则：
 * 1. 只增不减：本地与云端按记录主键取并集，绝不因为另一端缺某条记录就删掉它；
 * 2. 冲突保留较新：同一主键两端都有时，以 updatedAt 较新者为准，
 *    并把较旧版本里的「非空字段」补齐到较新版本上（尽量保留用户填写内容）；
 * 3. 墓碑唯一删除源：只有显式存在于 deletedIds（墓碑名单）中的记录才会被过滤，
 *    任何自动逻辑都无法通过「另一端没有这条」来删除用户数据。
 */

/** 各对象库主键字段（progress / reviews 用 problemId） */
export const KEY_FIELDS = {
  problems: 'id',
  images: 'id',
  progress: 'problemId',
  reviews: 'problemId',
  cards: 'id',
  notes: 'id',
  pastPapers: 'id',
  passages: 'id',
  classicalPoints: 'id',
  bookPackages: 'id',
  bookQuestions: 'id',
};

/**
 * 删除某条主记录时需要连带过滤的子表（父记录被墓碑标记 → 子记录一并视为已删）
 * 避免「题目删了但云端又把它的卡片/进度合并回来」造成幽灵数据。
 */
export const CASCADE_PARENT = {
  images: { store: 'problems', field: 'problemId' },
  progress: { store: 'problems', field: 'problemId' },
  reviews: { store: 'problems', field: 'problemId' },
  cards: { store: 'problems', field: 'problemId' },
  classicalPoints: { store: 'passages', field: 'passageId' },
};

/** 判断字段值是否「空」——空值才允许被另一端补齐 */
export function isEmptyValue(v) {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string') return v.length === 0;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'number') return Number.isNaN(v);
  if (v instanceof Blob) return false;
  if (typeof v === 'object') return Object.keys(v).length === 0;
  return false;
}

/**
 * 取记录的时间戳：updatedAt 优先，其次 createdAt，再次 startAt。
 *
 * 【2026-12-09 修复】原先还把 `nextDue`（下次复习排期日）当成修改时间兜底，
 * 这是错的：nextDue 是**未来的排期日期**，任何缺 updatedAt/createdAt/startAt 的
 * 云端旧记录都会因此被判成「较新」，本地刚做的撤销 / 重置会被整体顶回
 * （实测：云端缺时间戳时 round 从 1 复活成 2，且 lastReviewSnapshot 一起复活）。
 */
export function recTime(rec) {
  if (!rec || typeof rec !== 'object') return 0;
  const cands = [rec.updatedAt, rec.createdAt, rec.startAt];
  for (const c of cands) {
    if (typeof c === 'number' && Number.isFinite(c)) return c;
    if (typeof c === 'string' && c) {
      const t = Date.parse(c);
      if (Number.isFinite(t)) return t;
    }
  }
  return 0;
}

/**
 * 墓碑键：按「对象库:主键」作用域，避免不同表的同 id 互相误删
 */
export function tombKey(store, id) {
  return `${store}:${id}`;
}

/**
 * 归一化墓碑名单 → Map<tombKey, deletedAt>
 * 兼容多种入参：Map、字符串数组、{id,deletedAt} 数组、已归一化对象。
 */
export function normalizeTombstones(input) {
  const map = new Map();
  if (!input) return map;
  // Map 直接复制（注意：Object.entries 对 Map 返回空数组，必须单独处理）
  if (input instanceof Map) {
    for (const [k, ts] of input.entries()) {
      const t = typeof ts === 'number' ? ts : Date.parse(ts || '') || 0;
      const prev = map.get(k);
      if (prev === undefined || t < prev) map.set(k, t);
    }
    return map;
  }
  let list = input;
  if (!Array.isArray(list)) {
    if (typeof list === 'object') list = Object.entries(list).map(([id, deletedAt]) => ({ id, deletedAt }));
    else return map;
  }
  for (const it of list) {
    if (typeof it === 'string') {
      if (it) map.set(it, 0);
    } else if (it && typeof it === 'object') {
      const raw = it.id ?? it.key;
      if (!raw) continue;
      const k = String(raw);
      const ts = typeof it.deletedAt === 'number' ? it.deletedAt : Date.parse(it.deletedAt || '') || 0;
      const prev = map.get(k);
      // 墓碑只增不减；同一 key 保留最早删除时间（更保守）
      if (prev === undefined || ts < prev) map.set(k, ts);
    }
  }
  return map;
}

/** 墓碑 Map → 可序列化数组 */
export function serializeTombstones(map) {
  return Array.from(map.entries()).map(([id, deletedAt]) => ({ id, deletedAt }));
}

/**
 * 合并双方墓碑名单（并集，只增不减）
 */
export function mergeTombstones(a, b) {
  const out = normalizeTombstones(a);
  for (const [k, ts] of normalizeTombstones(b).entries()) {
    const prev = out.get(k);
    if (prev === undefined || ts < prev) out.set(k, ts);
  }
  return out;
}

/**
 * 判断某条记录是否被墓碑（显式删除）命中
 * @param {string} store  对象库名
 * @param {object} rec    记录
 * @param {Map}   tombs   归一化墓碑 Map
 */
export function isTombstoned(store, rec, tombs) {
  if (!tombs || tombs.size === 0) return false;
  const keyField = KEY_FIELDS[store] || 'id';
  const id = rec?.[keyField];
  if (id !== undefined && id !== null && tombs.has(tombKey(store, id))) return true;
  // 级联：父记录被删 → 子记录一并视为已删
  const casc = CASCADE_PARENT[store];
  if (casc) {
    const pid = rec?.[casc.field];
    if (pid !== undefined && pid !== null && tombs.has(tombKey(casc.store, pid))) return true;
  }
  return false;
}

/* ==================== 清空意图标记（防回弹） ==================== */

/**
 * 「用户显式清空」意图标记的字段名。
 *
 * 【为什么需要】mergeOneRecord 的铁律是「较新者做基底 + 较旧者的非空字段补齐」。
 * 这条规则对「用户只是没填」是安全的，但对「用户主动清空」（重置作答与错因、
 * 撤销打卡把 history / nextDue 清空）是致命的：清空后的 [] / '' / null 会被判为「空」，
 * 下一次与云端合并时旧值会原样复活。
 *
 * 【做法】记录上带一份 `clearedFields: { 字段名: 清空时间戳 }`（只增不减，
 * 合并时取两端较大时间戳）。补齐前先看：若基底（较新）记录上该字段的清空时间
 * 不早于较旧记录的时间戳，说明「这次变空是用户主动干的」，跳过补齐。
 *
 * 【红线】本机制只阻止「旧值回填」，不删除任何记录、不改变按 ID 并集语义、
 * 也不触碰墓碑（墓碑仍是唯一删除源）。
 */
export const CLEARED_FIELDS_KEY = 'clearedFields';

/** 归一化 clearedFields → { 字段名: 时间戳 } */
export function normalizeClearedFields(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const [k, v] of Object.entries(input)) {
    if (!k) continue;
    const ts = typeof v === 'number' ? v : Date.parse(v || '');
    if (Number.isFinite(ts)) out[k] = ts;
  }
  return out;
}

/** 合并双方清空意图（并集，同字段保留较晚的清空时间） */
export function mergeClearedFields(a, b) {
  const out = normalizeClearedFields(a);
  for (const [k, ts] of Object.entries(normalizeClearedFields(b))) {
    if (!Number.isFinite(out[k]) || ts > out[k]) out[k] = ts;
  }
  return out;
}

/**
 * 给记录打上「这些字段已被用户显式清空」的标记（纯函数，不改入参）
 * @param {object} rec     记录
 * @param {string[]|string} fields 被清空的字段名
 * @param {number} now     清空时间戳
 */
export function withClearedFields(rec, fields, now = Date.now()) {
  const base = rec && typeof rec === 'object' ? { ...rec } : {};
  const list = (Array.isArray(fields) ? fields : [fields]).filter(Boolean);
  if (!list.length) return base;
  const patch = {};
  for (const f of list) patch[f] = now;
  const merged = mergeClearedFields(base[CLEARED_FIELDS_KEY], patch);
  if (Object.keys(merged).length) base[CLEARED_FIELDS_KEY] = merged;
  return base;
}

/**
 * 判断某字段是否「被用户显式清空，且对方记录比这次清空更旧」
 * @param {object} rec       基底（较新）记录
 * @param {string} field     字段名
 * @param {number} otherTime 对方（较旧）记录的时间戳
 */
export function isFieldCleared(rec, field, otherTime = 0) {
  const ts = normalizeClearedFields(rec?.[CLEARED_FIELDS_KEY])[field];
  if (!Number.isFinite(ts)) return false;
  return ts >= (Number.isFinite(otherTime) ? otherTime : 0);
}

/* ==================== 领域时间戳（复习回滚 / 作答重置 防回弹） ==================== */

/**
 * 「复习状态」领域时间戳字段名 —— 每次改写 round / nextDue / 当天快刷标记 /
 * 撤销打卡时都必须盖上（review.js / classical.js / review-undo.js 统一写）。
 */
export const REVIEW_TS_KEY = 'reviewUpdatedAt';

/** 「作答与错因」领域时间戳字段名 —— 每次「重置作答与错因」时必须盖上。 */
export const ANSWER_RESET_TS_KEY = 'answerResetAt';

/** 复习状态域字段（整组一起回滚，不允许被旧端补齐或取 max） */
export const REVIEW_STATE_FIELDS = [
  'round',
  'totalRounds',
  'nextDue',
  'startAt',
  'r2Failed',
  'skippedRounds',
  'history',
  'todayChecked',
  'todayCheckedAt',
  'day0Done',
  'inReview',
  'reviewStatus',
  'isReserve',
  'reviewTrack',
  'roundEnteredAt',
  'consecutivePasses',
  'clearedReason',
  'mastered',
  'lastReviewSnapshot',
];

/** 作答与错因域字段（整组一起清空，不允许被旧端补齐） */
export const ANSWER_STATE_FIELDS = [
  'mistakes',
  'selected',
  'revealed',
  'solvedAudit',
  'solvedModules',
  'decision',
  'decisionLog',
];

export const DOMAIN_FIELDS = {
  review: REVIEW_STATE_FIELDS,
  answer: ANSWER_STATE_FIELDS,
};

export const DOMAIN_TS_KEYS = {
  review: REVIEW_TS_KEY,
  answer: ANSWER_RESET_TS_KEY,
};

const DOMAIN_FIELD_SET = new Set([...REVIEW_STATE_FIELDS, ...ANSWER_STATE_FIELDS]);

/** 该字段是否属于某个「显式回滚」领域 */
export function isDomainField(field) {
  return DOMAIN_FIELD_SET.has(field);
}

/**
 * 取某领域的有效时间戳：显式领域时间戳与通用 updatedAt 取较大者。
 * （重置后又重新作答 → updatedAt 更晚 → 新作答胜出，符合预期）
 */
export function domainTime(rec, domain) {
  if (!rec || typeof rec !== 'object') return 0;
  const ts = rec[DOMAIN_TS_KEYS[domain]];
  const explicit = typeof ts === 'number' && Number.isFinite(ts) ? ts : 0;
  return Math.max(explicit, recTime(rec));
}

/** 给记录盖上「复习状态已变更」时间戳（纯函数，不改入参） */
export function stampReviewState(rec, now = Date.now()) {
  const base = rec && typeof rec === 'object' ? { ...rec } : {};
  base[REVIEW_TS_KEY] = now;
  return base;
}

/** 给记录盖上「作答与错因已被显式重置」时间戳（纯函数，不改入参） */
export function stampAnswerReset(rec, now = Date.now()) {
  const base = rec && typeof rec === 'object' ? { ...rec } : {};
  base[ANSWER_RESET_TS_KEY] = now;
  return base;
}

/**
 * 合并单条冲突记录：以较新者为基底，把较旧者的非空字段补齐进来
 * （被 clearedFields 标记为「用户显式清空」的字段不补齐，避免旧值回弹）
 *
 * 【2026-12-09 领域时间戳】复习状态与作答/错因是两组「会被用户显式回滚」的字段，
 * 一旦任一端带显式领域时间戳（reviewUpdatedAt / answerResetAt），这两组字段
 * **整组按领域时间戳较新的一方胜出**：
 * - 不再做「较旧者非空补齐」（否则清空/回滚会被旧值复活）；
 * - 不取 Math.max(round)、不取较长 history（否则撤销会被旧进度顶回）；
 * - 快照字段 lastReviewSnapshot 同属复习域，旧快照不会复活。
 * 两端都没有领域时间戳时（历史数据）保持既有铁律行为，兼容不变。
 */
/**
 * 安全合并 `mistakeCardExt` 嵌套扩展对象：
 * - 较新版本显式字段（含 isClassicMaster / cardStatus / generalizable 等布尔与枚举）优先；
 * - 较新版本为空的字符串/数组字段从较旧版本补齐；
 * - `pitfallExamples` 按 id 取并集（防止另一端挂接的踩坑附例被浅覆盖）；
 * - `masterAnatomy`（translations / slices / solutions）按子数组防丢合并。
 */
export function mergeMistakeCardExt(newerExt, olderExt) {
  if (!newerExt || typeof newerExt !== 'object') return olderExt && typeof olderExt === 'object' ? { ...olderExt } : newerExt;
  if (!olderExt || typeof olderExt !== 'object') return { ...newerExt };
  const merged = { ...newerExt };
  for (const k of Object.keys(olderExt)) {
    if (k === 'pitfallExamples' || k === 'masterAnatomy' || k === 'fiveStepAnatomy' || k === 'originalAnalysisImages') continue;
    if (isEmptyValue(merged[k]) && !isEmptyValue(olderExt[k])) {
      merged[k] = olderExt[k];
    }
  }
  // originalAnalysisImages 按 src / imgId 去重并集
  const newerAnsImgs = Array.isArray(newerExt.originalAnalysisImages) ? newerExt.originalAnalysisImages : [];
  const olderAnsImgs = Array.isArray(olderExt.originalAnalysisImages) ? olderExt.originalAnalysisImages : [];
  if (newerAnsImgs.length || olderAnsImgs.length) {
    const seen = new Set();
    const imgOut = [];
    for (const im of [...newerAnsImgs, ...olderAnsImgs]) {
      if (!im) continue;
      const key = typeof im === 'string' ? im : (im.src || im.imgId || im.id || '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      imgOut.push(im);
    }
    merged.originalAnalysisImages = imgOut;
  }
  // fiveStepAnatomy 合并（按 updatedAt 优先，空步骤从旧版补齐防丢）
  const nf = newerExt.fiveStepAnatomy && typeof newerExt.fiveStepAnatomy === 'object' ? newerExt.fiveStepAnatomy : null;
  const of = olderExt.fiveStepAnatomy && typeof olderExt.fiveStepAnatomy === 'object' ? olderExt.fiveStepAnatomy : null;
  if (nf || of) {
    const winF = (Number(of?.updatedAt) || 0) > (Number(nf?.updatedAt) || 0) ? of : (nf || of);
    const loseF = winF === nf ? of : nf;
    const winSteps = winF?.steps && typeof winF.steps === 'object' ? winF.steps : {};
    const loseSteps = loseF?.steps && typeof loseF.steps === 'object' ? loseF.steps : {};
    const mergedSteps = { ...winSteps };
    for (const sk of ['entry', 'chain', 'knowledge', 'template', 'pitfalls']) {
      if (isEmptyValue(mergedSteps[sk]) && !isEmptyValue(loseSteps[sk])) {
        mergedSteps[sk] = loseSteps[sk];
      }
    }
    merged.fiveStepAnatomy = {
      ...winF,
      steps: mergedSteps,
      updatedAt: Math.max(Number(nf?.updatedAt) || 0, Number(of?.updatedAt) || 0),
    };
  }
  // pitfallExamples 按 id 并集去重
  const newerPitfalls = Array.isArray(newerExt.pitfallExamples) ? newerExt.pitfallExamples : [];
  const olderPitfalls = Array.isArray(olderExt.pitfallExamples) ? olderExt.pitfallExamples : [];
  if (newerPitfalls.length || olderPitfalls.length) {
    const pMap = new Map();
    for (const item of olderPitfalls) {
      if (item && typeof item === 'object' && item.id) pMap.set(item.id, item);
    }
    for (const item of newerPitfalls) {
      if (item && typeof item === 'object' && item.id) {
        const prev = pMap.get(item.id);
        pMap.set(item.id, prev ? { ...prev, ...item } : item);
      }
    }
    merged.pitfallExamples = Array.from(pMap.values()).sort((a, b) => (b.attachedAt || 0) - (a.attachedAt || 0));
  }
  // masterAnatomy 合并（保留两端不为空的翻译/切片/一题多解）
  const na = newerExt.masterAnatomy && typeof newerExt.masterAnatomy === 'object' ? newerExt.masterAnatomy : null;
  const oa = olderExt.masterAnatomy && typeof olderExt.masterAnatomy === 'object' ? olderExt.masterAnatomy : null;
  if (na || oa) {
    const mergeSubArr = (nArr, oArr) => {
      const a = Array.isArray(nArr) ? nArr : [];
      const b = Array.isArray(oArr) ? oArr : [];
      if (!a.length) return [...b];
      if (!b.length) return [...a];
      const map = new Map();
      for (const it of b) if (it && typeof it === 'object') map.set(it.id || JSON.stringify(it), it);
      for (const it of a) if (it && typeof it === 'object') map.set(it.id || JSON.stringify(it), it);
      return Array.from(map.values());
    };
    merged.masterAnatomy = {
      translations: mergeSubArr(na?.translations, oa?.translations),
      slices: mergeSubArr(na?.slices, oa?.slices),
      solutions: mergeSubArr(na?.solutions, oa?.solutions),
    };
  }
  return merged;
}

export function mergeOneRecord(localRec, remoteRec, keyField = 'id') {
  const lt = recTime(localRec);
  const rt = recTime(remoteRec);
  const newer = rt > lt ? remoteRec : localRec;
  const older = rt > lt ? localRec : remoteRec;
  const olderTime = Math.min(lt, rt);
  const merged = { ...newer };

  // ---------- 领域字段：整组胜出，不补齐、不取 max ----------
  // 只有任一端带「显式领域时间戳」时才锁定该域；两端都没有的历史记录
  // 必须继续走既有「非空补齐」铁律，否则会改变老数据的合并行为。
  const lockedFields = new Set();
  for (const domain of Object.keys(DOMAIN_FIELDS)) {
    const tsKey = DOMAIN_TS_KEYS[domain];
    const a = localRec?.[tsKey];
    const b = remoteRec?.[tsKey];
    const explicit = Number.isFinite(a) || Number.isFinite(b);
    if (!explicit) continue;
    for (const f of DOMAIN_FIELDS[domain]) lockedFields.add(f);
    const win = domainTime(localRec, domain) >= domainTime(remoteRec, domain) ? localRec : remoteRec;
    for (const f of DOMAIN_FIELDS[domain]) {
      if (win && Object.prototype.hasOwnProperty.call(win, f)) merged[f] = win[f];
      else delete merged[f];
    }
    // 领域时间戳按并集（取较大值）传播，保证「已回滚 / 已清空」的意图能同步到另一台设备
    const maxDomainTs = Math.max(Number.isFinite(a) ? a : 0, Number.isFinite(b) ? b : 0);
    if (maxDomainTs > 0) merged[tsKey] = maxDomainTs;
  }

  for (const k of Object.keys(older)) {
    if (k === keyField) continue;
    if (k === CLEARED_FIELDS_KEY) continue;
    if (lockedFields.has(k)) continue;
    if (k === 'mistakeCardExt' && merged.mistakeCardExt && older.mistakeCardExt) {
      merged.mistakeCardExt = mergeMistakeCardExt(merged.mistakeCardExt, older.mistakeCardExt);
      continue;
    }
    if (isEmptyValue(merged[k]) && !isEmptyValue(older[k]) && !isFieldCleared(newer, k, olderTime)) {
      merged[k] = older[k];
    }
  }
  // 同步合并 data.mistakeCardExt（若两端存在嵌套副本）
  if (merged.data && typeof merged.data === 'object' && (merged.mistakeCardExt || older?.data?.mistakeCardExt)) {
    const mergedExt = mergeMistakeCardExt(
      merged.mistakeCardExt || merged.data.mistakeCardExt,
      older?.mistakeCardExt || older?.data?.mistakeCardExt
    );
    if (mergedExt && typeof mergedExt === 'object') {
      merged.mistakeCardExt = mergedExt;
      merged.data = { ...merged.data, mistakeCardExt: mergedExt };
    }
  }
  // 清空意图标记本身按并集保留，保证意图能随同步传播到另一台设备
  const cleared = mergeClearedFields(newer[CLEARED_FIELDS_KEY], older[CLEARED_FIELDS_KEY]);
  if (Object.keys(cleared).length) merged[CLEARED_FIELDS_KEY] = cleared;
  else delete merged[CLEARED_FIELDS_KEY];
  merged[keyField] = newer[keyField] ?? older[keyField];
  // 合并后时间戳取两端较大值，保证后续同步仍能正确判定新旧
  const maxT = Math.max(lt, rt);
  if (maxT > 0 && typeof merged.updatedAt === 'number') merged.updatedAt = Math.max(merged.updatedAt || 0, maxT);
  return merged;
}

/**
 * 【铁律核心】双向按 ID 逐条并集合并 —— 严禁覆盖、只增不减
 *
 * @param {Array}  localList  本地记录
 * @param {Array}  remoteList 云端记录
 * @param {Map|Array|Object} deletedIds 墓碑名单（只有这里面的才会被过滤）
 * @param {string} keyField   主键字段名，默认 'id'
 * @param {string|null} store 对象库名；传入时启用墓碑 + 级联过滤
 * @returns {Array} 合并结果（并集）
 */
export function mergeRecordsNoOverwrite(localList, remoteList, deletedIds = null, keyField = 'id', store = null) {
  const tombs = deletedIds instanceof Map ? deletedIds : normalizeTombstones(deletedIds);
  const map = new Map();

  for (const rec of Array.isArray(localList) ? localList : []) {
    if (!rec || typeof rec !== 'object') continue;
    const id = rec[keyField];
    if (id === undefined || id === null) continue;
    map.set(id, rec);
  }
  for (const rec of Array.isArray(remoteList) ? remoteList : []) {
    if (!rec || typeof rec !== 'object') continue;
    const id = rec[keyField];
    if (id === undefined || id === null) continue;
    const local = map.get(id);
    map.set(id, local ? mergeOneRecord(local, rec, keyField) : rec);
  }

  const out = [];
  for (const rec of map.values()) {
    if (store && isTombstoned(store, rec, tombs)) continue;
    out.push(rec);
  }
  return out;
}

/**
 * 按对象库合并（推荐入口）：自动选择主键字段并做墓碑 + 级联过滤
 * @returns {{ records: Array, stats: {local:number, remote:number, merged:number, added:number, tombstoned:number} }}
 */
export function mergeStore(store, localList, remoteList, tombs) {
  const keyField = KEY_FIELDS[store] || 'id';
  const t = tombs instanceof Map ? tombs : normalizeTombstones(tombs);
  const local = Array.isArray(localList) ? localList : [];
  const remote = Array.isArray(remoteList) ? remoteList : [];

  const localMap = new Map();
  for (const r of local) {
    const id = r?.[keyField];
    if (id !== undefined && id !== null) localMap.set(id, r);
  }
  const remoteMap = new Map();
  for (const r of remote) {
    const id = r?.[keyField];
    if (id !== undefined && id !== null) remoteMap.set(id, r);
  }

  const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);
  const records = [];
  let added = 0;
  let merged = 0;
  let tombstoned = 0;

  for (const id of allIds) {
    const l = localMap.get(id);
    const r = remoteMap.get(id);
    let rec;
    if (l && r) {
      rec = mergeOneRecord(l, r, keyField);
      merged++;
    } else {
      rec = l || r;
      if (!l && r) added++;
    }
    if (isTombstoned(store, rec, t)) {
      tombstoned++;
      continue;
    }
    records.push(rec);
  }

  return {
    records,
    stats: { local: local.length, remote: remote.length, merged, added, tombstoned, total: records.length },
  };
}

/**
 * 电子书（localStorage）合并：按 id 并集，不覆盖较新的本地条目
 */
export function mergeEbooks(localList, remoteList, tombs) {
  const t = tombs instanceof Map ? tombs : normalizeTombstones(tombs);
  const map = new Map();
  for (const b of Array.isArray(localList) ? localList : []) {
    if (b?.id) map.set(b.id, b);
  }
  for (const b of Array.isArray(remoteList) ? remoteList : []) {
    if (!b?.id) continue;
    const l = map.get(b.id);
    if (!l) {
      map.set(b.id, b);
      continue;
    }
    const lt = (l.updatedAt || l.createdAt || 0);
    const rt = (b.updatedAt || b.createdAt || 0);
    map.set(b.id, rt > lt ? { ...l, ...b } : { ...b, ...l });
  }
  const out = [];
  for (const b of map.values()) {
    if (t.has(tombKey('ebooks', b.id))) continue;
    out.push(b);
  }
  return out;
}

/* ==================== 双状态复用池（bankUsagePool）纯并集同步 ==================== */

/**
 * 合并双端 `bankUsagePool`（纯并集，绝不覆盖、绝不丢局部练习记录）：
 * - `fullDone`: 两端逻辑或（任一端做过整题/印卷即保持 true，只增不减）；
 * - `drilledActions`: 去重并集（保留两端全部已练局部动作）；
 * - `lastDrilledAt` / `lastUsedAt`: 取两端较大时间戳（冷却期判定以最近一次练习为准）。
 *
 * 【红线】不触碰既有记录合并、墓碑、clearedFields 与领域时间戳防回弹逻辑。
 */
export function mergeBankUsagePool(localPool, remotePool) {
  const out = {};
  const lp = localPool && typeof localPool === 'object' && !Array.isArray(localPool) ? localPool : {};
  const rp = remotePool && typeof remotePool === 'object' && !Array.isArray(remotePool) ? remotePool : {};
  const keys = new Set([...Object.keys(lp), ...Object.keys(rp)]);

  const normArr = (a) => (Array.isArray(a) ? a.map((s) => String(s || '').trim()).filter(Boolean) : []);
  const normTs = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);

  for (const id of keys) {
    if (!id) continue;
    const a = lp[id] && typeof lp[id] === 'object' ? lp[id] : {};
    const b = rp[id] && typeof rp[id] === 'object' ? rp[id] : {};
    const drilled = [...new Set([...normArr(a.drilledActions), ...normArr(b.drilledActions)])];
    const lastDrilledAt = Math.max(normTs(a.lastDrilledAt), normTs(b.lastDrilledAt));
    const lastUsedAt = Math.max(normTs(a.lastUsedAt), normTs(b.lastUsedAt), lastDrilledAt);
    out[id] = {
      fullDone: Boolean(a.fullDone) || Boolean(b.fullDone),
      drilledActions: drilled,
      lastDrilledAt,
      lastUsedAt,
    };
  }
  return out;
}

/**
 * 合并双端 执行失误动作日志（按 id 并集，只增不减，支持墓碑过滤）。
 */
export function mergeActionLogs(localLogs, remoteLogs, tombs) {
  const t = tombs instanceof Map ? tombs : normalizeTombstones(tombs);
  return mergeRecordsNoOverwrite(localLogs, remoteLogs, t, 'id', 'actionLogs');
}

/* ==================== V1.5 语文精读室 & 纯计算打卡并集同步 ==================== */

/**
 * 合并双端现代文全文精读篇目与批注（按篇目 id 并集，篇内 annotations 按 id 并集，较新版本胜出）。
 */
export function mergeModernEssays(localList, remoteList, tombs) {
  const t = tombs instanceof Map ? tombs : normalizeTombstones(tombs);
  const map = new Map();
  const mergeAnns = (newerAnns, olderAnns) => {
    const aMap = new Map();
    for (const item of Array.isArray(olderAnns) ? olderAnns : []) {
      if (item && typeof item === 'object' && item.id) aMap.set(item.id, item);
    }
    for (const item of Array.isArray(newerAnns) ? newerAnns : []) {
      if (!item || typeof item !== 'object' || !item.id) continue;
      const prev = aMap.get(item.id);
      if (!prev) {
        aMap.set(item.id, item);
      } else {
        const merged = { ...prev, ...item };
        for (const f of ['plainRewrite', 'comment', 'anomalyCode', 'pauseNoteId']) {
          if (isEmptyValue(merged[f]) && !isEmptyValue(prev[f])) merged[f] = prev[f];
        }
        aMap.set(item.id, merged);
      }
    }
    const outAnns = [];
    for (const ann of aMap.values()) {
      if (t.has(tombKey('modernAnnotations', ann.id))) continue;
      outAnns.push(ann);
    }
    return outAnns.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  };

  for (const item of Array.isArray(localList) ? localList : []) {
    if (item && typeof item === 'object' && item.id) map.set(item.id, item);
  }
  for (const item of Array.isArray(remoteList) ? remoteList : []) {
    if (!item || typeof item !== 'object' || !item.id) continue;
    const local = map.get(item.id);
    if (!local) {
      map.set(item.id, item);
      continue;
    }
    const lt = recTime(local);
    const rt = recTime(item);
    const newer = rt > lt ? item : local;
    const older = rt > lt ? local : item;
    const merged = mergeOneRecord(local, item, 'id');
    merged.annotations = mergeAnns(newer.annotations, older.annotations);
    map.set(item.id, merged);
  }
  const out = [];
  for (const essay of map.values()) {
    if (t.has(tombKey('modernEssays', essay.id))) continue;
    out.push(essay);
  }
  return out.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

/**
 * 合并双端现代文停顿句 7 天还原复盘列表（按 id 并集，restored 态与较新记录优先）。
 */
export function mergePauseNotes(localList, remoteList, tombs) {
  const t = tombs instanceof Map ? tombs : normalizeTombstones(tombs);
  return mergeRecordsNoOverwrite(localList, remoteList, t, 'id', 'pauseNotes');
}

/**
 * 合并双端键值对映射（如文言手动拆层、层次三项结构分析、白区核心考点勾选状态）：
 * 按键并集，冲突时比较 updatedAt 或保留本地（防止空值覆盖非空）。
 */
export function mergeKeyedMap(localMap, remoteMap) {
  const l = localMap && typeof localMap === 'object' && !Array.isArray(localMap) ? localMap : {};
  const r = remoteMap && typeof remoteMap === 'object' && !Array.isArray(remoteMap) ? remoteMap : {};
  const out = {};
  const keys = new Set([...Object.keys(l), ...Object.keys(r)]);
  for (const k of keys) {
    if (!k) continue;
    const lv = l[k];
    const rv = r[k];
    if (lv === undefined) {
      out[k] = rv;
    } else if (rv === undefined) {
      out[k] = lv;
    } else if (lv && rv && typeof lv === 'object' && typeof rv === 'object' && !Array.isArray(lv) && !Array.isArray(rv)) {
      const lt = recTime(lv);
      const rt = recTime(rv);
      const newer = rt > lt ? rv : lv;
      const older = rt > lt ? lv : rv;
      const merged = { ...newer };
      for (const fk of Object.keys(older)) {
        if (isEmptyValue(merged[fk]) && !isEmptyValue(older[fk])) merged[fk] = older[fk];
      }
      out[k] = merged;
    } else {
      // 数组（如拆层文本数组、勾选词列表）：优先保留非空，两端都有时本地优先
      out[k] = isEmptyValue(lv) && !isEmptyValue(rv) ? rv : lv;
    }
  }
  return out;
}

/**
 * 合并双端 10 分钟纯计算打卡记录（按 id 并集，按时间升序保留最近 120 条）。
 */
export function mergeCalcCheckins(localList, remoteList) {
  const merged = mergeRecordsNoOverwrite(localList, remoteList, null, 'id', null);
  return merged.sort((a, b) => (a.at || 0) - (b.at || 0)).slice(-120);
}
