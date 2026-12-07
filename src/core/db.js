/**
 * IndexedDB 数据层底座（bojian-db v1）
 * 6 个对象库：problems, images, progress, reviews, cards, notes
 * 当浏览器隐私模式禁用 IndexedDB 时自动降级为内存存储。
 */
import { bus } from './bus.js';
import { inferSubject } from './schema.js';
import { extractCardsFromProblem } from './knowledge-extract.js';
import { startOfDay, DAY, TOTAL_ROUNDS } from './review.js';

const DB_NAME = 'bojian-db';
const DB_VERSION = 1;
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

const STORES = { ...MAIN_STORES, ...PP_STORES, ...CLASSICAL_STORES, ...WORKBOOK_STORES };

let dbPromise = null;
let ppPromise = null;
let classicalPromise = null;
let workbookPromise = null;
let fallbackMode = false;
let silentImport = false;
const memStores = new Map(Object.keys(STORES).map((k) => [k, new Map()]));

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
  if (!dbPromise) dbPromise = openSingleDB(DB_NAME, DB_VERSION, MAIN_STORES);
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

async function runTx(storeName, mode, fn) {
  const d = await openDB();
  if (!d || fallbackMode) {
    return fn(null, memStores.get(storeName));
  }
  return new Promise((resolve, reject) => {
    const tx = d.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    try {
      result = fn(store, null);
    } catch (e) {
      reject(e);
      return;
    }
    tx.oncomplete = () => resolve(result?._resolved ?? result);
    tx.onerror = () => reject(tx.error);
  });
}

export const db = {
  async init() {
    await Promise.all([openDB(), openPPDB(), openClassicalDB(), openWorkbookDB()]);
    return { fallbackMode };
  },

  isFallback() {
    return fallbackMode;
  },

  async put(storeName, value) {
    const keyPath = STORES[storeName].keyPath;
    const d = await getConn(storeName);
    if (!d || fallbackMode) {
      memStores.get(storeName).set(value[keyPath], structuredClone(value));
      if (storeName === 'problems') bus.emit('db:problems-changed');
      if (CLASSICAL_STORES[storeName]) bus.emit('db:classical-changed');
      if (!silentImport) bus.emit('db:changed', { storeName });
      return value;
    }
    const tx = d.transaction(storeName, 'readwrite');
    await reqToPromise(tx.objectStore(storeName).put(value));
    if (storeName === 'problems') bus.emit('db:problems-changed');
    if (CLASSICAL_STORES[storeName]) bus.emit('db:classical-changed');
    if (!silentImport) bus.emit('db:changed', { storeName });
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

  async delete(storeName, key) {
    const d = await getConn(storeName);
    if (!d || fallbackMode) {
      memStores.get(storeName).delete(key);
      if (storeName === 'problems') bus.emit('db:problems-changed');
      if (CLASSICAL_STORES[storeName]) bus.emit('db:classical-changed');
      if (!silentImport) bus.emit('db:changed', { storeName });
      return;
    }
    const tx = d.transaction(storeName, 'readwrite');
    await reqToPromise(tx.objectStore(storeName).delete(key));
    if (storeName === 'problems') bus.emit('db:problems-changed');
    if (CLASSICAL_STORES[storeName]) bus.emit('db:classical-changed');
    if (!silentImport) bus.emit('db:changed', { storeName });
  },

  async count(storeName) {
    const d = await getConn(storeName);
    if (!d || fallbackMode) {
      return memStores.get(storeName).size;
    }
    const tx = d.transaction(storeName, 'readonly');
    return reqToPromise(tx.objectStore(storeName).count());
  },

  async clear(storeName) {
    const d = await getConn(storeName);
    if (!d || fallbackMode) {
      memStores.get(storeName).clear();
      if (storeName === 'problems') bus.emit('db:problems-changed');
      return;
    }
    const tx = d.transaction(storeName, 'readwrite');
    await reqToPromise(tx.objectStore(storeName).clear());
    if (storeName === 'problems') bus.emit('db:problems-changed');
  },

  async clearAll() {
    for (const name of Object.keys(STORES)) {
      await this.clear(name);
    }
    bus.emit('db:problems-changed');
  },

  async saveProblem(problemData, { isDemo = false, files = null, ocrText = null } = {}) {
    const now = Date.now();
    const prev = await this.get('problems', problemData.meta.id);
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
    };
    await this.put('problems', record);

    // 同步提取并写入认知自测卡片（保留已有「已熟记」状态，自动清理同题过期旧卡）
    const extracted = extractCardsFromProblem(problemData);
    const oldCards = (await this.getAll('cards')).filter((c) => c.problemId === record.id);
    const oldMap = new Map(oldCards.map((c) => [c.id, c]));
    const newIds = new Set(extracted.map((c) => c.id));
    for (const oc of oldCards) {
      if (!newIds.has(oc.id)) await this.delete('cards', oc.id);
    }
    for (const card of extracted) {
      const old = oldMap.get(card.id);
      await this.put('cards', {
        ...card,
        mastered: Boolean(old?.mastered),
      });
    }

    // 同步初始化 4 轮过关复习计划（第 0 天用题末认知卡回顾，正式 4 轮为第 2 / 3 / 7 / 15 天）
    const existingRev = await this.get('reviews', record.id);
    if (!existingRev) {
      await this.put('reviews', {
        problemId: record.id,
        round: 0,
        totalRounds: TOTAL_ROUNDS,
        startAt: now,
        nextDue: startOfDay(now) + DAY,
        todayChecked: false,
        history: [],
      });
    } else if (!existingRev.startAt || (existingRev.totalRounds || 5) > TOTAL_ROUNDS) {
      await this.put('reviews', {
        ...existingRev,
        totalRounds: TOTAL_ROUNDS,
        round: Math.min(existingRev.round || 0, TOTAL_ROUNDS),
        startAt: existingRev.startAt || existingRev.nextDue || now,
      });
    }
    return record;
  },

  async deleteProblem(id) {
    const imgs = (await this.getAll('images')).filter((i) => i.problemId === id);
    for (const im of imgs) await this.delete('images', im.id);
    const cards = (await this.getAll('cards')).filter((c) => c.problemId === id);
    for (const c of cards) await this.delete('cards', c.id);
    await this.delete('reviews', id);
    await this.delete('progress', id);
    await this.delete('problems', id);
  },

  /**
   * 全站备份导出（含图片 Base64；不导出 API Key）
   */
  async exportAll() {
    const { blobToDataURL } = await import('./image-utils.js');
    const dump = { app: 'bojian', exportedAt: new Date().toISOString(), version: DB_VERSION, stores: {} };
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
    try {
      const { exportEbooksSnapshot } = await import('./ebooks.js');
      dump.ebooks = exportEbooksSnapshot();
    } catch { /* ignore */ }
    return dump;
  },

  async importAll(dump, { replace = false, silent = false } = {}) {
    if (!dump || typeof dump !== 'object' || !dump.stores) throw new Error('备份文件格式不正确（缺少 stores）');
    const { dataURLToBlob } = await import('./image-utils.js');
    let count = 0;
    const prevSilent = silentImport;
    silentImport = Boolean(silent);
    try {
      if (replace) {
        for (const name of Object.keys(STORES)) {
          await this.clear(name);
        }
      }
      for (const [name, list] of Object.entries(dump.stores)) {
        if (!STORES[name] || !Array.isArray(list)) continue;
        for (const item of list) {
          if (name === 'images') {
            const { dataUrl, ...rest } = item;
            if (dataUrl) rest.blob = await dataURLToBlob(dataUrl);
            await this.put(name, rest);
          } else {
            await this.put(name, item);
          }
          count++;
        }
      }
      if (Array.isArray(dump.ebooks)) {
        try {
          const { importEbooksSnapshot } = await import('./ebooks.js');
          count += importEbooksSnapshot(dump.ebooks);
        } catch { /* ignore */ }
      }
      bus.emit('db:problems-changed');
      bus.emit('db:classical-changed');
    } finally {
      silentImport = prevSilent;
    }
    if (!silent) bus.emit('db:changed', { storeName: 'importAll' });
    return count;
  },
};

// 保留 runTx 引用避免未使用警告
void runTx;
