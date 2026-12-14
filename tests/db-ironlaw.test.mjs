/**
 * db.js 集成验证：证明同步/导入路径「只并集、绝不覆盖、绝不整表清空」
 * 用内存版 IndexedDB 垫片在 Node 中运行。
 * 运行：node tests/db-ironlaw.test.mjs
 */
import assert from 'node:assert/strict';

/* ---------- 最小 IndexedDB / localStorage 垫片 ---------- */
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
            const names = Array.isArray(storeName) ? storeName : [storeName];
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
globalThis.Blob = class Blob { constructor(p) { this.size = (p || []).join('').length; } };
globalThis.structuredClone = globalThis.structuredClone || ((v) => JSON.parse(JSON.stringify(v)));
globalThis.window = { addEventListener() {} };
globalThis.document = { addEventListener() {}, visibilityState: 'visible' };

const { db } = await import('../src/core/db.js');

let pass = 0;
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

await db.init();

console.log('\n[A] 导入 = 并集，绝不整表清空');
await t('本地 3 题 + 导入包含 2 道新题 → 5 题全在', async () => {
  await db.put('problems', { id: 'L1', title: '本地1', updatedAt: 100 });
  await db.put('problems', { id: 'L2', title: '本地2', updatedAt: 100 });
  await db.put('problems', { id: 'L3', title: '本地3', updatedAt: 100 });

  await db.importAll({
    stores: { problems: [{ id: 'R1', title: '云端1', updatedAt: 200 }, { id: 'R2', title: '云端2', updatedAt: 200 }] },
  }, { silent: true });

  const all = await db.getAll('problems');
  assert.equal(all.length, 5, `期望 5 题，实际 ${all.length}`);
  assert.ok(all.some((p) => p.id === 'L1'), '本地题不得丢失');
});

await t('导入不存在的表/字段不报错', async () => {
  await db.importAll({ stores: { problems: [], notAStore: [{ id: 'x' }] } }, { silent: true });
  assert.equal((await db.getAll('problems')).length, 5);
});

await t('二次导入同一包 → 幂等，不重复不丢失', async () => {
  const dump = { stores: { problems: [{ id: 'R1', title: '云端1', updatedAt: 200 }] } };
  await db.importAll(dump, { silent: true });
  await db.importAll(dump, { silent: true });
  assert.equal((await db.getAll('problems')).length, 5);
});

console.log('\n[B] 冲突：保留较新 + 补齐非空');
await t('云端较新 → 采用云端，但保留本地非空字段', async () => {
  await db.put('problems', { id: 'C1', title: '旧标题', ocrText: '本地原文', updatedAt: 100 });
  await db.importAll({
    stores: { problems: [{ id: 'C1', title: '新标题', ocrText: '', updatedAt: 500 }] },
  }, { silent: true });
  const rec = await db.get('problems', 'C1');
  assert.equal(rec.title, '新标题');
  assert.equal(rec.ocrText, '本地原文', '本地非空字段不得被空值覆盖');
});

console.log('\n[C] 墓碑：唯一删除源');
await t('未确认的删除被拒绝（自动逻辑删不掉题目）', async () => {
  await assert.rejects(() => db.deleteProblem('L1'), /二次确认/, 'deleteProblem 必须要求 confirmed');
  const rec = await db.get('problems', 'L1');
  assert.ok(rec, '未经确认的删除不得生效');
});

await t('确认删除 → 写墓碑 + 本地移除', async () => {
  await db.deleteProblem('L2', { confirmed: true });
  assert.equal(await db.get('problems', 'L2'), undefined);
  const tombs = await db.getTombstones();
  assert.ok(tombs.has('problems:L2'), '必须写入墓碑');
});

await t('已墓碑的题不会从云端复活', async () => {
  await db.importAll({
    stores: { problems: [{ id: 'L2', title: '幽灵题', updatedAt: 9999 }] },
  }, { silent: true });
  const rec = await db.get('problems', 'L2');
  assert.equal(rec, undefined, '墓碑记录不得被云端合并回来');
});

await t('墓碑随同步上传（exportAll 含 deletedIds）', async () => {
  const dump = await db.exportAll();
  assert.ok(Array.isArray(dump.deletedIds), '导出必须携带 deletedIds');
  assert.ok(dump.deletedIds.some((d) => d.id === 'problems:L2'));
  assert.equal(dump.mergePolicy, 'union-no-overwrite');
});

await t('远端墓碑并入本地（并集）', async () => {
  await db.importAll({
    stores: { problems: [] },
    deletedIds: [{ id: 'problems:R2', deletedAt: 12345 }],
  }, { silent: true });
  const tombs = await db.getTombstones();
  assert.ok(tombs.has('problems:R2'), '远端墓碑必须并入');
  assert.equal(await db.get('problems', 'R2'), undefined, '被远端墓碑的记录应被过滤');
});

await t('删除题目 → 其卡片/进度/复习级联移除', async () => {
  await db.put('cards', { id: 'card1', problemId: 'L3', category: 'x' });
  await db.put('progress', { problemId: 'L3', mistakes: [] });
  await db.put('reviews', { problemId: 'L3', round: 1 });
  await db.deleteProblem('L3', { confirmed: true });
  assert.equal((await db.getAll('cards')).filter((c) => c.problemId === 'L3').length, 0);
  assert.equal(await db.get('progress', 'L3'), undefined);
  assert.equal(await db.get('reviews', 'L3'), undefined);
});

await t('云端带来已删题目的子记录 → 不复活', async () => {
  await db.importAll({
    stores: { cards: [{ id: 'ghostcard', problemId: 'L3', category: 'x' }] },
  }, { silent: true });
  const ghost = await db.get('cards', 'ghostcard');
  assert.equal(ghost, undefined, '父题目已删，子记录不得复活');
});

console.log('\n[D] 重新录入可撤销墓碑');
await t('用户重新保存同 ID 题目 → 墓碑撤销', async () => {
  await db.saveProblem({
    meta: { id: 'L2', type: 'choice', domain: 'mechanics', title: '重新录入' },
    problem: { sentences: [], options: [], subQuestions: [] },
  });
  const tombs = await db.getTombstones();
  assert.ok(!tombs.has('problems:L2'), '重新录入应撤销墓碑');
  assert.ok(await db.get('problems', 'L2'), '题目应存在');
});

console.log('\n[E] 双保险：同步前备份');
await t('savePreSyncBackup 生成备份', async () => {
  const ok = await db.savePreSyncBackup('test');
  assert.equal(ok, true);
  const rec = await db.getPreSyncBackup();
  assert.ok(rec?.dump?.stores?.problems, '备份应含完整数据');
});

await t('从备份恢复 = 并集，不删新增数据', async () => {
  await db.put('problems', { id: 'AFTER', title: '备份后新增', updatedAt: 1 });
  const before = (await db.getAll('problems')).length;
  const res = await db.restoreFromPreSyncBackup();
  assert.equal(res.ok, true);
  const after = (await db.getAll('problems')).length;
  assert.ok(after >= before, `恢复不得减少数据（${before} → ${after}）`);
  assert.ok(await db.get('problems', 'AFTER'), '备份后新增的数据不得被恢复操作删除');
});

console.log('\n[F] 铁律守卫：清空接口已移除');
await t('db.clear / db.clearAll 不再存在', async () => {
  assert.equal(db.clear, undefined, 'clear 必须已移除');
  assert.equal(db.clearAll, undefined, 'clearAll 必须已移除');
});

await t('clearStoreWithTombstones 未经确认被拒绝', async () => {
  await assert.rejects(() => db.clearStoreWithTombstones('progress'), /二次确认/);
});

console.log('\n[G] 清空全部学习数据（含云端重置防回弹）');
await t('resetAllLearningData 未经确认被拒绝', async () => {
  await assert.rejects(() => db.resetAllLearningData(), /二次确认/, '必须要求二次确认');
});

await t('确认清空 → 业务表归零 + 全量墓碑 + 保留 API Key/同步配置', async () => {
  await db.put('problems', { id: 'K1', title: '待清题', updatedAt: 1 });
  await db.put('cards', { id: 'Kcard', problemId: 'K1', category: 'x' });
  await db.put('reviews', { problemId: 'K1', round: 1 });
  localStorage.setItem('siyan.actionLogs.v1', JSON.stringify([{ id: 'a1' }]));
  localStorage.setItem('bojian.settings.v1', JSON.stringify({ apiKey: 'sk-test' }));
  localStorage.setItem('siyan.cloudSync.v1', JSON.stringify({ syncKey: 'keep-me' }));

  const stats = await db.resetAllLearningData({ confirmed: true });
  assert.equal(typeof stats.problems, 'number', '应返回各表清空统计');
  assert.equal((await db.getAll('problems')).length, 0, '错题库必须归零');
  assert.equal((await db.getAll('cards')).length, 0, '认知自测本必须归零');
  assert.equal((await db.getAll('reviews')).length, 0, '复习队列必须归零');

  const tombs = await db.getTombstones();
  assert.ok(tombs.has('problems:K1'), '清空必须为每条记录写删除墓碑');

  assert.equal(localStorage.getItem('siyan.actionLogs.v1'), null, '失误日志键必须清空');
  assert.ok(localStorage.getItem('bojian.settings.v1'), 'API Key 配置必须保留');
  assert.ok(localStorage.getItem('siyan.cloudSync.v1'), '同步口令配置必须保留');
});

await t('pushResetSnapshot 覆盖推送空快照 + 全量墓碑 + 重置时间戳', async () => {
  await db.put('problems', { id: 'K2', title: '再清', updatedAt: 1 });
  await db.resetAllLearningData({ confirmed: true });

  let pushedPayload = null;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('siyan_pull')) return { ok: true, json: async () => [] };
    if (u.includes('siyan_push')) {
      pushedPayload = JSON.parse(opts.body).p_payload;
      return { ok: true, json: async () => '2026-12-14T00:00:00.000Z' };
    }
    return { ok: false, json: async () => ({}) };
  };
  try {
    const { pushResetSnapshot } = await import('../src/core/cloud-sync.js');
    const res = await pushResetSnapshot();
    assert.equal(res.ok, true);
    assert.ok(pushedPayload, '必须触发云端覆盖推送');
    assert.deepEqual(pushedPayload.stores, {}, '云端快照 stores 必须为空');
    assert.ok(Array.isArray(pushedPayload.deletedIds) && pushedPayload.deletedIds.length > 0, '必须携带全量墓碑防止回弹');
    assert.ok(Number(pushedPayload.resetAt) > 0, '必须携带重置时间戳');
    assert.ok(Number(pushedPayload.syncVersion) >= 100000, '重置快照版本号必须足够高以覆盖旧快照');
  } finally {
    globalThis.fetch = origFetch;
  }
});

console.log(`\n通过 ${pass} 项断言\n`);
