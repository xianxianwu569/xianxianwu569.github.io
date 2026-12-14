/**
 * IndexedDB 数据层底座（bojian-db v2）
 *
 * 【双设备绝对防丢铁律】
 * 1. 严禁整包快照覆盖：本文件不提供任何「清空后重写」的同步/导入路径；
 *    所有跨端数据一律走 mergeRecordsNoOverwrite（按 ID 并集、只增不减）。
 * 2. 严禁自动物理删除：任何自动逻辑都删不掉用户题目；
 *    物理删除只发生在「用户显式删除 + 二次确认」后，并同时写入墓碑（deletedIds）。
 * 3. 墓碑是唯一删除源：同步时只有命中墓碑的记录才会被过滤，其余永久保留。
 *
 * 对象库：
 * - 数据库：problems, images, progress, reviews, cards, notes,
 *          pastPapers, passages, classicalPoints, bookPackages, bookQuestions
 * - 元数据：tombstones（删除墓碑）, syncBackups（同步前备份，仅留最近 1 份）, syncMeta（版本号等）
 */
import { bus } from './bus.js';
import { inferSubject } from './schema.js';
import { extractCardsFromProblem } from './knowledge-extract.js';
import { startOfDay, DAY, TOTAL_ROUNDS } from './review.js';
import { enrollToFourRoundReview, applyReviewStatus } from './review-enroll.js';
import {
  KEY_FIELDS,
  mergeStore,
  mergeEbooks,
  mergeBankUsagePool,
  mergeActionLogs,
  mergeModernEssays,
  mergePauseNotes,
  mergeKeyedMap,
  mergeCalcCheckins,
  mergeTombstones,
  normalizeTombstones,
  serializeTombstones,
  tombKey,
} from './merge.js';

const DB_NAME = 'bojian-db';
const DB_VERSION = 2;
const PP_DB_NAME = 'bojian-past-papers';
const CLASSICAL_DB_NAME = 'bojian-classical';
const WORKBOOK_DB_NAME = 'bojian-workbooks';

const MAIN_STORES = {
  problems: { keyPath: 'id', indexes: ['type', 'domain', 'createdAt', 'isDemo'] },
  images: { keyPath: 'id', indexes: ['problemId'] },
  progress: { keyPath: 'problemId', indexes: [] },
  reviews: { keyPath: 'problemId', indexes: ['nextDue'] },
  cards: { keyPath: 'id', indexes: ['problemId', 'category'] },
  notes: { keyPath: 'id', indexes: ['tags'] },
};

/** 元数据对象库（不参与业务列表，也不触发自动上传） */
const META_STORES = {
  tombstones: { keyPath: 'id', indexes: [] },
  syncBackups: { keyPath: 'id', indexes: [] },
  syncMeta: { keyPath: 'id', indexes: [] },
};

const PP_STORES = {
  pastPapers: { keyPath: 'id', indexes: ['subject', 'year', 'topic'] },
};

const CLASSICAL_STORES = {
  passages: { keyPath: 'id', indexes: ['createdAt', 'isDemo'] },
  classicalPoints: { keyPath: 'id', indexes: ['passageId', 'category', 'nextDue'] },
};

const WORKBOOK_STORES = {
  bookPackages: { keyPath: 'id', indexes: ['subject', 'createdAt'] },
  bookQuestions: { keyPath: 'id', indexes: ['bookId', 'createdAt'] },
};

/** 业务数据表（参与导出 / 导入 / 合并 / 同步） */
const STORES = { ...MAIN_STORES, ...PP_STORES, ...CLASSICAL_STORES, ...WORKBOOK_STORES };
/** 全部对象库（含元数据，用于连接路由与 keyPath 查询） */
const ALL_STORES = { ...STORES, ...META_STORES };

const PRE_SYNC_BACKUP_ID = 'pre-sync';

let dbPromise = null;
let ppPromise = null;
let classicalPromise = null;
let workbookPromise = null;
let fallbackMode = false;
let silentImport = false;
const memStores = new Map(Object.keys(ALL_STORES).map((k) => [k, new Map()]));

function openSingleDB(name, version, storeDefs) {
  if (typeof indexedDB === 'undefined') {
    fallbackMode = true;
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = setTimeout(() => {
      fallbackMode = true;
      finish(null);
    }, 2500);
    try {
      const req = indexedDB.open(name, version);
      req.onupgradeneeded = () => {
        const d = req.result;
        for (const [sName, cfg] of Object.entries(storeDefs)) {
          if (!d.objectStoreNames.contains(sName)) {
            const store = d.createObjectStore(sName, { keyPath: cfg.keyPath });
            for (const idx of cfg.indexes) {
              store.createIndex(idx, idx, { multiEntry: idx === 'tags' });
            }
          }
        }
      };
      req.onsuccess = () => {
        clearTimeout(timer);
        const d = req.result;
        d.onversionchange = () => d.close();
        finish(d);
      };
      req.onblocked = () => {
        clearTimeout(timer);
        fallbackMode = true;
        finish(null);
      };
      req.onerror = () => {
        clearTimeout(timer);
        fallbackMode = true;
        finish(null);
      };
    } catch {
      clearTimeout(timer);
      fallbackMode = true;
      finish(null);
    }
  });
}

function openDB() {
  if (!dbPromise) dbPromise = openSingleDB(DB_NAME, DB_VERSION, { ...MAIN_STORES, ...META_STORES });
  return dbPromise;
}

function openPPDB() {
  if (!ppPromise) ppPromise = openSingleDB(PP_DB_NAME, 1, PP_STORES);
  return ppPromise;
}

function openClassicalDB() {
  if (!classicalPromise) classicalPromise = openSingleDB(CLASSICAL_DB_NAME, 1, CLASSICAL_STORES);
  return classicalPromise;
}

function openWorkbookDB() {
  if (!workbookPromise) workbookPromise = openSingleDB(WORKBOOK_DB_NAME, 1, WORKBOOK_STORES);
  return workbookPromise;
}

function getConn(storeName) {
  if (PP_STORES[storeName]) return openPPDB();
  if (CLASSICAL_STORES[storeName]) return openClassicalDB();
  if (WORKBOOK_STORES[storeName]) return openWorkbookDB();
  return openDB();
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function isMetaStore(storeName) {
  return Boolean(META_STORES[storeName]);
}

/** 业务写入后的统一事件派发（元数据表不派发，避免触发同步回环） */
function emitAfterWrite(storeName) {
  if (isMetaStore(storeName)) return;
  if (storeName === 'problems') bus.emit('db:problems-changed');
  if (storeName === 'cards') bus.emit('db:cards-changed');
  if (storeName === 'reviews') bus.emit('db:reviews-changed');
  if (CLASSICAL_STORES[storeName]) bus.emit('db:classical-changed');
  if (!silentImport) bus.emit('db:changed', { storeName });
}

export const db = {
  async init() {
    await Promise.all([openDB(), openPPDB(), openClassicalDB(), openWorkbookDB()]);
    return { fallbackMode };
  },

  isFallback() {
    return fallbackMode;
  },

  /** 业务表名清单（不含元数据） */
  storeNames() {
    return Object.keys(STORES);
  },

  async put(storeName, value) {
    const keyPath = ALL_STORES[storeName].keyPath;
    const d = await getConn(storeName);
    if (!d || fallbackMode) {
      memStores.get(storeName).set(value[keyPath], structuredClone(value));
      emitAfterWrite(storeName);
      return value;
    }
    const tx = d.transaction(storeName, 'readwrite');
    await reqToPromise(tx.objectStore(storeName).put(value));
    emitAfterWrite(storeName);
    return value;
  },

  async get(storeName, key) {
    const d = await getConn(storeName);
    if (!d || fallbackMode) {
      const v = memStores.get(storeName).get(key);
      return v ? structuredClone(v) : undefined;
    }
    const tx = d.transaction(storeName, 'readonly');
    return reqToPromise(tx.objectStore(storeName).get(key));
  },

  async getAll(storeName) {
    const d = await getConn(storeName);
    if (!d || fallbackMode) {
      return Array.from(memStores.get(storeName).values()).map((v) => structuredClone(v));
    }
    const tx = d.transaction(storeName, 'readonly');
    return reqToPromise(tx.objectStore(storeName).getAll());
  },

  /**
   * 物理删除单条记录（内部使用）。
   * 【铁律】业务数据请走 db.delete()（会写墓碑）；本方法仅供元数据表与显式确认后的清理使用。
   */
  async hardDelete(storeName, key) {
    const d = await getConn(storeName);
    if (!d || fallbackMode) {
      memStores.get(storeName).delete(key);
      emitAfterWrite(storeName);
      return;
    }
    const tx = d.transaction(storeName, 'readwrite');
    await reqToPromise(tx.objectStore(storeName).delete(key));
    emitAfterWrite(storeName);
  },

  /**
   * 【显式删除】写入墓碑 + 本地物理移除。
   * 墓碑会随同步上传，保证另一端也不会把这条记录重新合并回来。
   */
  async delete(storeName, key) {
    if (isMetaStore(storeName)) return this.hardDelete(storeName, key);
    await this.addTombstone(storeName, key);
    await this.hardDelete(storeName, key);
  },

  async count(storeName) {
    const d = await getConn(storeName);
    if (!d || fallbackMode) {
      return memStores.get(storeName).size;
    }
    const tx = d.transaction(storeName, 'readonly');
    return reqToPromise(tx.objectStore(storeName).count());
  },

  /* ==================== 墓碑（deletedIds） ==================== */

  /** 读取全部墓碑 → Map<tombKey, deletedAt> */
  async getTombstones() {
    const list = await this.getAll('tombstones').catch(() => []);
    return normalizeTombstones(list);
  },

  async getTombstoneList() {
    const map = await this.getTombstones();
    return serializeTombstones(map);
  },

  /** 写入墓碑（只增不减；同一 key 保留最早删除时间） */
  async addTombstone(storeName, key, deletedAt = Date.now()) {
    if (key === undefined || key === null) return;
    const id = tombKey(storeName, key);
    const prev = await this.get('tombstones', id).catch(() => undefined);
    const ts = prev?.deletedAt ? Math.min(prev.deletedAt, deletedAt) : deletedAt;
    await this.put('tombstones', { id, store: storeName, recordId: String(key), deletedAt: ts });
  },

  /** 批量写入墓碑 */
  async addTombstones(entries) {
    for (const e of entries) {
      if (!e) continue;
      const [storeName, key] = Array.isArray(e) ? e : [e.store, e.id ?? e.recordId];
      await this.addTombstone(storeName, key, e?.deletedAt);
    }
  },

  /** 撤销墓碑（用户重新录入同 ID 记录时调用，避免「删了又加」被同步再次删掉） */
  async removeTombstone(storeName, key) {
    await this.hardDelete('tombstones', tombKey(storeName, key));
  },

  /** 合并远端墓碑（并集，只增不减） */
  async mergeTombstonesFrom(remoteList) {
    const local = await this.getTombstones();
    const merged = mergeTombstones(local, remoteList);
    for (const [id, deletedAt] of merged.entries()) {
      if (!local.has(id)) {
        const sep = id.indexOf(':');
        await this.put('tombstones', {
          id,
          store: sep > 0 ? id.slice(0, sep) : '',
          recordId: sep > 0 ? id.slice(sep + 1) : id,
          deletedAt,
        });
      }
    }
    return merged;
  },

  /* ==================== 同步元数据 / 备份 ==================== */

  async getSyncMeta(key, fallback = null) {
    const rec = await this.get('syncMeta', key).catch(() => undefined);
    return rec ? rec.value : fallback;
  },

  async setSyncMeta(key, value) {
    await this.put('syncMeta', { id: key, value, updatedAt: Date.now() });
  },

  /** 同步前备份：仅保留最近 1 份，防意外回滚 */
  async savePreSyncBackup(reason = 'sync') {
    try {
      const dump = await this.exportAll({ includeTombstones: true });
      await this.put('syncBackups', {
        id: PRE_SYNC_BACKUP_ID,
        createdAt: Date.now(),
        reason,
        dump,
      });
      return true;
    } catch (err) {
      console.warn('[db] 同步前备份失败', err);
      return false;
    }
  },

  async getPreSyncBackup() {
    return this.get('syncBackups', PRE_SYNC_BACKUP_ID).catch(() => undefined);
  },

  /**
   * 从同步前备份恢复：同样走并集合并（只并集、不覆盖），不会删掉备份之后新增的数据
   */
  async restoreFromPreSyncBackup() {
    const rec = await this.getPreSyncBackup();
    if (!rec?.dump) return { ok: false, message: '暂无可用的同步前备份' };
    const stats = await this.importAll(rec.dump, { silent: false });
    return { ok: true, createdAt: rec.createdAt, stats, message: '已从同步前备份合并恢复' };
  },

  /* ==================== 业务写入 ==================== */

  /**
   * 保存题目。
   * @param {object} problemData
   * @param {{isDemo?:boolean, files?:Array, ocrText?:string, isReserve?:boolean}} opts
   *   isReserve=true 表示后台储备题（不进四轮复习、不进前台错题列表）；
   *   默认 false —— 前台正式错题，统一走四轮复习入队器。
   */
  async saveProblem(problemData, { isDemo = false, files = null, ocrText = null, isReserve = false } = {}) {
    const now = Date.now();
    const prev = await this.get('problems', problemData.meta.id);
    // 用户显式录入/更新 → 撤销同 ID 墓碑，避免「删了又加」被同步再次过滤
    await this.removeTombstone('problems', problemData.meta.id);
    const record = {
      id: problemData.meta.id,
      subject: inferSubject(problemData),
      type: problemData.meta.type,
      domain: problemData.meta.domain,
      title: problemData.meta.title,
      isDemo: Boolean(isDemo || problemData.meta.isDemo),
      demoVersion: problemData.meta.demoVersion || 1,
      createdAt: problemData.meta.createdAt || prev?.createdAt || now,
      updatedAt: now,
      files: files || prev?.files || [],
      ocrText: ocrText ?? prev?.ocrText ?? problemData.problem?.ocrText ?? '',
      data: problemData,
      // 后台储备题标记：true=储备题（不入四轮复习），false=前台正式错题
      isReserve: Boolean(isReserve),
    };
    await this.put('problems', record);

    // 同步提取并写入认知自测卡片（保留已有「已熟记」状态）
    // 【铁律】不再物理删除「同题过期旧卡」，改为打 superseded 标记，由视图过滤
    const extracted = extractCardsFromProblem(problemData);
    const oldCards = (await this.getAll('cards')).filter((c) => c.problemId === record.id);
    const oldMap = new Map(oldCards.map((c) => [c.id, c]));
    const newIds = new Set(extracted.map((c) => c.id));
    for (const oc of oldCards) {
      if (!newIds.has(oc.id) && !oc.superseded) {
        await this.put('cards', { ...oc, superseded: true, isReserve: Boolean(isReserve), updatedAt: now });
      }
    }
    for (const card of extracted) {
      const old = oldMap.get(card.id);
      await this.put('cards', {
        ...card,
        mastered: Boolean(old?.mastered),
        superseded: false,
        // 储备题衍生卡片同步打标，前台自测本与统计据此过滤
        isReserve: Boolean(isReserve),
      });
    }

    // 同步初始化 4 轮过关复习计划 —— 统一走 enrollToFourRoundReview（与文言文/分阶训练同一入队函数）
    // 第 0 天用题末认知卡回顾，正式 4 轮为第 1 / 3 / 7 / 15 天
    // 【例外】后台储备题（isReserve: true）不进入四轮复习，避免储备题污染前台复习队列
    if (isReserve) return record;

    const existingRev = await this.get('reviews', record.id);
    if (!existingRev) {
      await this.put(
        'reviews',
        enrollToFourRoundReview(
          {
            problemId: record.id,
            todayChecked: false,
            history: [],
            nextDue: startOfDay(now) + DAY,
          },
          now
        )
      );
    } else {
      // 已有复习计划：只做兼容性修补，绝不重置用户已推进的轮次
      const patched = { ...existingRev, isReserve: false, updatedAt: now };
      if (!existingRev.startAt) patched.startAt = existingRev.nextDue || now;
      if ((existingRev.totalRounds || 5) > TOTAL_ROUNDS) {
        patched.totalRounds = TOTAL_ROUNDS;
        patched.round = Math.min(existingRev.round || 0, TOTAL_ROUNDS);
      }
      // 刷新复习状态（isReserve 已在入队时写为 false；此处不写任何别名字段）
      await this.put('reviews', applyReviewStatus(patched, now));
    }
    // 题目 + 卡片 + 复习记录全部落盘后再统一广播，消除「先写 problems 后写 cards/reviews」导致的角标竞态
    bus.emit('db:problems-changed');
    bus.emit('review:changed', { store: 'reviews', id: record.id, kind: 'save-problem', at: now });
    return record;
  },

  /**
   * 【显式删除单张认知自测卡】写入墓碑防回弹 + 本地移除。
   */
  async deleteCard(cardId, { confirmed = false } = {}) {
    if (!confirmed) {
      throw new Error('删除自测卡必须经过用户确认（confirmed: true）');
    }
    await this.delete('cards', cardId);
    bus.emit('db:cards-changed');
    bus.emit('review:changed', { store: 'cards', id: cardId, kind: 'delete-card', at: Date.now() });
    bus.emit('ledger:changed');
    return true;
  },

  /**
   * 【显式删除题目】必须由用户点击删除按钮并通过二次确认后调用。
   * 写入题目墓碑（子表通过级联规则自动视为已删），再本地物理移除。
   */
  async deleteProblem(id, { confirmed = false } = {}) {
    if (!confirmed) {
      throw new Error('删除题目必须经过用户二次确认（confirmed: true）');
    }
    await this.addTombstone('problems', id);
    const imgs = (await this.getAll('images')).filter((i) => i.problemId === id);
    for (const im of imgs) await this.hardDelete('images', im.id);
    const cards = (await this.getAll('cards')).filter((c) => c.problemId === id);
    for (const c of cards) {
      await this.addTombstone('cards', c.id);
      await this.hardDelete('cards', c.id);
    }
    await this.hardDelete('reviews', id);
    await this.hardDelete('progress', id);
    await this.hardDelete('problems', id);
    // 清理动作特训卡顿标记中关联本题的记录（若有）
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem('siyan.actionStuck.v1');
        if (raw) {
          const map = JSON.parse(raw);
          if (map && typeof map === 'object') {
            let dirty = false;
            for (const k of Object.keys(map)) {
              if (k === id || k.includes(String(id))) {
                delete map[k];
                dirty = true;
              }
            }
            if (dirty) localStorage.setItem('siyan.actionStuck.v1', JSON.stringify(map));
          }
        }
      }
    } catch { /* ignore */ }
    bus.emit('db:problems-changed');
    bus.emit('db:cards-changed');
    bus.emit('db:reviews-changed');
    bus.emit('review:changed', { store: 'problems', id, kind: 'delete-problem', at: Date.now() });
    bus.emit('ledger:changed');
    if (!silentImport) bus.emit('db:changed', { storeName: 'problems' });
  },

  /**
   * 【显式清空某张表】逐条写墓碑后再移除，供设置页「清除学习进度缓存」等确认后操作使用。
   * 严禁用于同步 / 导入 / 切换学科等自动逻辑。
   */
  async clearStoreWithTombstones(storeName, { confirmed = false } = {}) {
    if (!confirmed) {
      throw new Error('清空数据表必须经过用户二次确认（confirmed: true）');
    }
    const keyField = KEY_FIELDS[storeName] || 'id';
    const list = await this.getAll(storeName);
    for (const rec of list) {
      await this.addTombstone(storeName, rec[keyField]);
      await this.hardDelete(storeName, rec[keyField]);
    }
    return list.length;
  },

  /**
   * 【显式清空全部学习与复习数据】（含云端重置防回弹的前置步骤）。
   * 必须由用户点击设置页危险操作按钮并通过二次确认后调用。
   *
   * 行为：
   * 1. 逐表为每条业务记录写入删除墓碑（唯一删除源）后物理移除，绝不清空 bookPackages
   *    之外的书本静态资源（full_md_books.json 原图不受影响，下次打开选题会自动重载）；
   * 2. 清空所有 localStorage 学习键（错题/自录覆盖层/复习进度/自测/语文精读/失误统计），
   *    但【保留】 settings（API Key）与 cloudSync（同步口令）配置；
   * 3. 不触发「先拉后推」自动同步——由调用方随后调用 pushResetSnapshot() 覆盖推送空快照。
   */
  async resetAllLearningData({ confirmed = false } = {}) {
    if (!confirmed) {
      throw new Error('清空全部学习数据必须经过用户二次确认（confirmed: true）');
    }
    const stats = {};
    for (const name of Object.keys(STORES)) {
      const keyField = KEY_FIELDS[name] || 'id';
      const list = await this.getAll(name);
      for (const rec of list) {
        await this.addTombstone(name, rec?.[keyField]);
        await this.hardDelete(name, rec?.[keyField]);
      }
      stats[name] = list.length;
    }

    // localStorage 学习数据键（保留 bojian.settings.v1 与 siyan.cloudSync.v1）
    const LEARNING_LS_KEYS = [
      'siyan.bankUsagePool.v1',
      'siyan.actionLogs.v1',
      'siyan.actionStuck.v1',
      'siyan_ladder_cleared_v1',
      'siyan_pp_passed_v1',
      'siyan.calcCheckins.v1',
      'siyan-ebooks-v1',
      'bojian_bank_return_ctx_v1',
      'bojian_source_bank_overrides_v1',
      'bojian_chinese_pause_notes_v1',
      'bojian_chinese_para_notes_v1',
      'bojian_chinese_layer_cuts_v1',
      'bojian_chinese_layer_analysis_v1',
      'bojian_chinese_whitezone_sel_v1',
      'bojian_chinese_modern_essays_v1',
    ];
    for (const k of LEARNING_LS_KEYS) {
      try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(k);
      } catch { /* ignore */ }
    }

    bus.emit('db:problems-changed');
    bus.emit('db:classical-changed');
    bus.emit('chineseStudy:changed', { kind: 'resetAll' });
    bus.emit('ledger:changed');
    return stats;
  },

  /* ==================== 导出 / 导入（只并集，不覆盖） ==================== */

  /**
   * 全站备份导出（含图片 Base64；不导出 API Key）
   * @param {{includeTombstones?: boolean}} opts
   */
  async exportAll({ includeTombstones = true } = {}) {
    const { blobToDataURL } = await import('./image-utils.js');
    const dump = {
      app: 'bojian',
      exportedAt: new Date().toISOString(),
      version: DB_VERSION,
      mergePolicy: 'union-no-overwrite',
      stores: {},
    };
    for (const name of Object.keys(STORES)) {
      const list = await this.getAll(name);
      if (name === 'images') {
        const out = [];
        for (const im of list) {
          const { blob, ...rest } = im;
          out.push({ ...rest, dataUrl: blob ? await blobToDataURL(blob) : null });
        }
        dump.stores[name] = out;
      } else {
        dump.stores[name] = list;
      }
    }
    if (includeTombstones) {
      dump.deletedIds = await this.getTombstoneList();
    }
    try {
      const { exportEbooksSnapshot } = await import('./ebooks.js');
      dump.ebooks = exportEbooksSnapshot();
    } catch { /* ignore */ }
    try {
      const { readBankUsagePool, readActionLogs } = await import('./bank-usage.js');
      dump.bankUsagePool = readBankUsagePool();
      dump.actionLogs = readActionLogs();
    } catch { /* ignore */ }
    try {
      const {
        loadModernEssays,
        loadPauseNotes,
        loadLayerCuts,
        loadLayerAnalyses,
        loadWhiteZoneSelections,
      } = await import('./chinese-study.js');
      dump.modernEssays = loadModernEssays();
      dump.pauseNotes = loadPauseNotes();
      dump.classicalLayerCuts = loadLayerCuts();
      dump.classicalLayerAnalyses = loadLayerAnalyses();
      dump.classicalWhiteZoneSelections = loadWhiteZoneSelections();
    } catch { /* ignore */ }
    try {
      const { readPureCalcCheckins } = await import('./dual-track-review.js');
      dump.calcCheckins = readPureCalcCheckins();
    } catch { /* ignore */ }
    return dump;
  },

  /**
   * 【铁律】导入 = 并集合并，永不覆盖、永不清空。
   * 原 `replace` 参数已废除：任何调用方都无法再触发整包覆盖。
   *
   * @param {object} dump   备份 / 云端快照
   * @param {{silent?: boolean}} opts
   * @returns {Promise<object>} 各表合并统计
   */
  async importAll(dump, { silent = false } = {}) {
    if (!dump || typeof dump !== 'object' || !dump.stores) {
      throw new Error('备份文件格式不正确（缺少 stores）');
    }
    const { dataURLToBlob } = await import('./image-utils.js');
    const prevSilent = silentImport;
    silentImport = Boolean(silent);
    const stats = {};
    try {
      // 1. 先合并双方墓碑（并集），这是后续过滤的唯一删除依据
      const tombs = await this.mergeTombstonesFrom(dump.deletedIds || []);

      // 2. 逐表按 ID 并集合并
      for (const name of Object.keys(STORES)) {
        const remoteList = Array.isArray(dump.stores[name]) ? dump.stores[name] : [];
        const localList = await this.getAll(name);
        if (!remoteList.length && !localList.length) {
          stats[name] = { local: 0, remote: 0, merged: 0, added: 0, tombstoned: 0, total: 0 };
          continue;
        }

        // 图片先把 dataUrl 还原成 blob，再参与合并（合并后统一写回）
        let normalizedRemote = remoteList;
        if (name === 'images') {
          normalizedRemote = [];
          for (const item of remoteList) {
            if (!item || typeof item !== 'object') continue;
            const { dataUrl, ...rest } = item;
            if (dataUrl && !rest.blob) {
              try {
                rest.blob = await dataURLToBlob(dataUrl);
              } catch { /* 保留无图记录 */ }
            }
            normalizedRemote.push(rest);
          }
        }

        const { records, stats: st } = mergeStore(name, localList, normalizedRemote, tombs);
        stats[name] = st;

        for (const rec of records) {
          await this.put(name, rec);
        }

        // 3. 本地存在但已被墓碑命中的记录 → 同步时真正移除（唯一允许的自动删除）
        const keyField = KEY_FIELDS[name] || 'id';
        const keepIds = new Set(records.map((r) => r?.[keyField]));
        for (const rec of localList) {
          const id = rec?.[keyField];
          if (id !== undefined && id !== null && !keepIds.has(id)) {
            await this.hardDelete(name, id);
          }
        }
      }

      // 4. 电子书（localStorage）同样并集合并
      if (Array.isArray(dump.ebooks)) {
        try {
          const { exportEbooksSnapshot, importEbooksSnapshot } = await import('./ebooks.js');
          const localEbooks = exportEbooksSnapshot();
          const mergedEbooks = mergeEbooks(localEbooks, dump.ebooks, tombs);
          stats.ebooks = { total: mergedEbooks.length };
          importEbooksSnapshot(mergedEbooks, { writeMerged: true });
        } catch { /* ignore */ }
      }

      // 5. 双状态题库复用池（bankUsagePool）与 失误动作日志（actionLogs）按纯并集合并
      if (dump.bankUsagePool && typeof dump.bankUsagePool === 'object') {
        try {
          const { readBankUsagePool, writeBankUsagePool } = await import('./bank-usage.js');
          const mergedPool = mergeBankUsagePool(readBankUsagePool(), dump.bankUsagePool);
          writeBankUsagePool(mergedPool, { silent: true });
          stats.bankUsagePool = { total: Object.keys(mergedPool).length };
        } catch { /* ignore */ }
      }
      if (Array.isArray(dump.actionLogs)) {
        try {
          const { readActionLogs, writeActionLogs } = await import('./bank-usage.js');
          const mergedLogs = mergeActionLogs(readActionLogs(), dump.actionLogs, tombs);
          writeActionLogs(mergedLogs, { silent: true });
          stats.actionLogs = { total: mergedLogs.length };
        } catch { /* ignore */ }
      }

      // 6. V1.5 语文精读室（现代文全文批注 / 7 天还原复盘 / 文言拆层 / 三项结构分析 / 白区筛考点）按并集合并
      if (
        Array.isArray(dump.modernEssays) ||
        Array.isArray(dump.pauseNotes) ||
        (dump.classicalLayerCuts && typeof dump.classicalLayerCuts === 'object') ||
        (dump.classicalLayerAnalyses && typeof dump.classicalLayerAnalyses === 'object') ||
        (dump.classicalWhiteZoneSelections && typeof dump.classicalWhiteZoneSelections === 'object')
      ) {
        try {
          const cs = await import('./chinese-study.js');
          if (Array.isArray(dump.modernEssays)) {
            const mergedEssays = mergeModernEssays(cs.loadModernEssays(), dump.modernEssays, tombs);
            cs.saveModernEssays(mergedEssays, null, { silent: true });
            stats.modernEssays = { total: mergedEssays.length };
          }
          if (Array.isArray(dump.pauseNotes)) {
            const mergedNotes = mergePauseNotes(cs.loadPauseNotes(), dump.pauseNotes, tombs);
            cs.savePauseNotes(mergedNotes, null, { silent: true });
            stats.pauseNotes = { total: mergedNotes.length };
          }
          if (dump.classicalLayerCuts && typeof dump.classicalLayerCuts === 'object') {
            const mergedCuts = mergeKeyedMap(cs.loadLayerCuts(), dump.classicalLayerCuts);
            cs.writeLayerCutsMap(mergedCuts, null, { silent: true });
            stats.classicalLayerCuts = { total: Object.keys(mergedCuts).length };
          }
          if (dump.classicalLayerAnalyses && typeof dump.classicalLayerAnalyses === 'object') {
            const mergedAn = mergeKeyedMap(cs.loadLayerAnalyses(), dump.classicalLayerAnalyses);
            cs.writeLayerAnalysesMap(mergedAn, null, { silent: true });
            stats.classicalLayerAnalyses = { total: Object.keys(mergedAn).length };
          }
          if (dump.classicalWhiteZoneSelections && typeof dump.classicalWhiteZoneSelections === 'object') {
            const mergedWz = mergeKeyedMap(cs.loadWhiteZoneSelections(), dump.classicalWhiteZoneSelections);
            cs.writeWhiteZoneSelections(mergedWz, null, { silent: true });
            stats.classicalWhiteZoneSelections = { total: Object.keys(mergedWz).length };
          }
        } catch { /* ignore */ }
      }

      // 7. 10 分钟纯计算打卡记录按并集合并
      if (Array.isArray(dump.calcCheckins)) {
        try {
          const { readPureCalcCheckins, writePureCalcCheckins } = await import('./dual-track-review.js');
          const mergedCheckins = mergeCalcCheckins(readPureCalcCheckins(), dump.calcCheckins);
          writePureCalcCheckins(mergedCheckins, { silent: true });
          stats.calcCheckins = { total: mergedCheckins.length };
        } catch { /* ignore */ }
      }

      bus.emit('db:problems-changed');
      bus.emit('db:classical-changed');
      bus.emit('chineseStudy:changed', { kind: 'importAll' });
      bus.emit('ledger:changed');
    } finally {
      silentImport = prevSilent;
    }
    if (!silent) bus.emit('db:changed', { storeName: 'importAll' });
    return stats;
  },
};
