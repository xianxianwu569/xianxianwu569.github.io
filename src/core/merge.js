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
function isEmptyValue(v) {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string') return v.length === 0;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'number') return Number.isNaN(v);
  if (v instanceof Blob) return false;
  if (typeof v === 'object') return Object.keys(v).length === 0;
  return false;
}

/** 取记录的时间戳：updatedAt 优先，其次 createdAt，再次 startAt */
export function recTime(rec) {
  if (!rec || typeof rec !== 'object') return 0;
  const cands = [rec.updatedAt, rec.createdAt, rec.startAt, rec.nextDue];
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

/**
 * 合并单条冲突记录：以较新者为基底，把较旧者的非空字段补齐进来
 */
export function mergeOneRecord(localRec, remoteRec, keyField = 'id') {
  const lt = recTime(localRec);
  const rt = recTime(remoteRec);
  const newer = rt > lt ? remoteRec : localRec;
  const older = rt > lt ? localRec : remoteRec;
  const merged = { ...newer };
  for (const k of Object.keys(older)) {
    if (k === keyField) continue;
    if (isEmptyValue(merged[k]) && !isEmptyValue(older[k])) {
      merged[k] = older[k];
    }
  }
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
