/**
 * 测试用最小 IndexedDB / localStorage 垫片（与 db-ironlaw.test.mjs 保持一致）。
 * 必须在 import 任何 src/core 模块之前调用 installIdbShim()。
 */
const dbs = new Map();

function makeStore(name, keyPath, indexes) {
  const data = new Map();
  const asyncReq = (fn) => {
    const req = { onsuccess: null, onerror: null, result: undefined };
    queueMicrotask(() => {
      try {
        req.result = fn();
        req.onsuccess && req.onsuccess();
      } catch (e) {
        req.error = e;
        req.onerror && req.onerror();
      }
    });
    return req;
  };
  return {
    name, keyPath, data, indexes,
    put(v) {
      return asyncReq(() => {
        const k = v[keyPath];
        if (k === undefined || k === null) throw new Error(`缺少主键 ${keyPath}`);
        data.set(k, JSON.parse(JSON.stringify(v, (kk, vv) => (vv instanceof Blob ? { __blob: true, size: vv.size } : vv))));
        return v;
      });
    },
    get(k) { return asyncReq(() => data.get(k)); },
    getAll() { return asyncReq(() => [...data.values()]); },
    delete(k) { return asyncReq(() => { data.delete(k); }); },
    count() { return asyncReq(() => data.size); },
    clear() { return asyncReq(() => { data.clear(); }); },
    createIndex() {},
  };
}

export function installIdbShim() {
  globalThis.indexedDB = {
    open(name, version) {
      const req = { onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null, result: null };
      queueMicrotask(() => {
        let db = dbs.get(name);
        const isNew = !db;
        if (!db) {
          db = {
            name, version, _stores: new Map(),
            get objectStoreNames() { return { contains: (n) => db._stores.has(n) }; },
            createObjectStore(n, { keyPath }) { const s = makeStore(n, keyPath, []); db._stores.set(n, s); return s; },
            transaction(storeName) {
              return {
                objectStore(n) { return db._stores.get(n); },
                oncomplete: null, onerror: null,
              };
            },
            close() {},
          };
          dbs.set(name, db);
        }
        req.result = db;
        if (isNew && req.onupgradeneeded) req.onupgradeneeded();
        req.onsuccess && req.onsuccess();
      });
      return req;
    },
  };

  const ls = new Map();
  globalThis.localStorage = {
    getItem: (k) => (ls.has(k) ? ls.get(k) : null),
    setItem: (k, v) => ls.set(k, String(v)),
    removeItem: (k) => ls.delete(k),
  };
  globalThis.Blob = globalThis.Blob || class Blob { constructor(p) { this.size = (p || []).join('').length; } };
  globalThis.structuredClone = globalThis.structuredClone || ((v) => JSON.parse(JSON.stringify(v)));
  globalThis.window = globalThis.window || { addEventListener() {} };
  globalThis.document = globalThis.document || { addEventListener() {}, visibilityState: 'visible' };
}
