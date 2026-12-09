/**
 * 启动期「存量前台题四轮复习补录」无损迁移 —— 集成测试
 * 验证：缺复习记录的前台题被补建、储备题被跳过、已入队记录不被改写、重复执行幂等。
 * 运行：node tests/review-backfill.test.mjs
 */
import assert from 'node:assert/strict';

/* ---------- 最小 IndexedDB / localStorage 垫片 ---------- */
const dbs = new Map();
function makeStore(name, keyPath) {
  const data = new Map();
  const asyncReq = (fn) => {
    const req = { onsuccess: null, onerror: null, result: undefined };
    queueMicrotask(() => {
      try { req.result = fn(); req.onsuccess && req.onsuccess(); }
      catch (e) { req.error = e; req.onerror && req.onerror(); }
    });
    return req;
  };
  return {
    name, keyPath, data,
    put(v) { return asyncReq(() => { data.set(v[keyPath], JSON.parse(JSON.stringify(v))); return v; }); },
    get(k) { return asyncReq(() => data.get(k)); },
    getAll() { return asyncReq(() => [...data.values()]); },
    delete(k) { return asyncReq(() => { data.delete(k); }); },
    count() { return asyncReq(() => data.size); },
    clear() { return asyncReq(() => { data.clear(); }); },
    createIndex() {},
  };
}
globalThis.indexedDB = {
  open(name) {
    const req = { onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null, result: null };
    queueMicrotask(() => {
      let db = dbs.get(name);
      const isNew = !db;
      if (!db) {
        db = {
          name, _stores: new Map(),
          get objectStoreNames() { return { contains: (n) => db._stores.has(n) }; },
          createObjectStore(n, { keyPath }) { const s = makeStore(n, keyPath); db._stores.set(n, s); return s; },
          transaction() { return { objectStore: (n) => db._stores.get(n), oncomplete: null, onerror: null }; },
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
globalThis.window = { addEventListener() {} };
globalThis.document = { addEventListener() {}, visibilityState: 'visible' };

const { db } = await import('../src/core/db.js');
const { backfillFourRoundReview } = await import('../src/core/review-backfill.js');
const { startOfDay, DAY } = await import('../src/core/review.js');

let pass = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

const NOW = Date.now();
await db.init();

/* ---------- 构造存量数据（模拟「统一入队钩子上线前」或「从备份/云端合并进来」的记录） ---------- */
// ① 前台题，没有 reviews 记录 → 应补建
await db.put('problems', { id: 'legacy-fg', title: '存量前台错题', createdAt: NOW - 10 * DAY, updatedAt: NOW - 10 * DAY });
// ② 前台题，已有 reviews 记录且已推进到第 2 轮 → 绝不能被重置
await db.put('problems', { id: 'enrolled-fg', title: '已入队错题', createdAt: NOW - 20 * DAY, updatedAt: NOW - 20 * DAY });
await db.put('reviews', {
  problemId: 'enrolled-fg', round: 2, totalRounds: 4, startAt: NOW - 20 * DAY,
  nextDue: NOW + 5 * DAY, history: [{ round: 1, at: NOW - 15 * DAY, result: 'pass' }],
  isReserve: false, inReview: true, reviewStatus: 'active', updatedAt: NOW - 15 * DAY,
});
// ③ 后台储备题 → 必须跳过
await db.put('problems', { id: 'legacy-reserve', title: '后台储备题', isReserve: true, createdAt: NOW, updatedAt: NOW });
// ④ 文言文难点，缺入队标记但已推进过 → 只补标记，保留轮次/排期/历史
await db.put('classicalPoints', {
  id: 'legacy-pt', passageId: 'ps-1', term: '走', meaning: '跑',
  round: 1, totalRounds: 4, startAt: NOW - 3 * DAY, nextDue: NOW + 2 * DAY,
  day0Done: true, history: [{ stage: 'day0', at: NOW - 3 * DAY, result: 'pass' }],
  createdAt: NOW - 3 * DAY, updatedAt: NOW - 3 * DAY,
});
// ⑤ 文言文难点，已毕业（nextDue: null）→ 不得被重新标成「复习中」
await db.put('classicalPoints', {
  id: 'graduated-pt', passageId: 'ps-1', term: '汤', meaning: '热水',
  round: 4, totalRounds: 4, startAt: NOW - 30 * DAY, nextDue: null,
  day0Done: true, history: [], createdAt: NOW - 30 * DAY, updatedAt: NOW - 30 * DAY,
});

console.log('\n[1] 存量前台题自动补录');
let stats;
await t('缺 reviews 的前台题被补建四轮复习记录', async () => {
  stats = await backfillFourRoundReview({ now: NOW });
  assert.equal(stats.problemsEnrolled, 1, '只应补建 1 条（legacy-fg）');
  const rev = await db.get('reviews', 'legacy-fg');
  assert.ok(rev, '必须补建复习记录');
  assert.equal(rev.isReserve, false);
  assert.equal(rev.inReview, true);
  assert.equal(rev.reviewStatus, 'active');
  assert.equal(rev.round, 0);
  assert.equal(rev.totalRounds, 4);
  assert.equal(rev.nextDue, startOfDay(NOW) + DAY, '排期口径与 saveProblem 一致');
});

await t('已入队的题目绝不被重置（无损）', async () => {
  const rev = await db.get('reviews', 'enrolled-fg');
  assert.equal(rev.round, 2, '轮次不得被重置');
  assert.equal(rev.nextDue, NOW + 5 * DAY, '排期不得被改写');
  assert.equal(rev.history.length, 1, '历史不得丢失');
  assert.equal(stats.problemsEnrolled, 1, '已入队题目不计入补建数');
});

await t('后台储备题一律跳过', async () => {
  assert.equal(await db.get('reviews', 'legacy-reserve'), undefined, '储备题不得进入四轮复习');
  assert.equal(stats.skippedReserve, 1);
});

console.log('\n[2] 文言文难点标记补齐（保留既有进度）');
await t('缺标记的考点补齐 isReserve/inReview，且轮次与排期不变', async () => {
  const pt = await db.get('classicalPoints', 'legacy-pt');
  assert.equal(pt.isReserve, false);
  assert.equal(pt.inReview, true);
  assert.equal(pt.reviewStatus, 'active');
  assert.equal(pt.round, 1, '既有轮次必须保留');
  assert.equal(pt.nextDue, NOW + 2 * DAY, '既有排期必须保留');
  assert.equal(pt.history.length, 1, '历史必须保留');
  assert.equal(pt.day0Done, true, '业务字段必须保留');
});

await t('已毕业考点不得被重新标成「复习中」', async () => {
  const pt = await db.get('classicalPoints', 'graduated-pt');
  assert.equal(pt.inReview, false);
  assert.equal(pt.reviewStatus, 'graduated');
  assert.equal(pt.nextDue, null, '毕业状态不得被改写');
  assert.equal(pt.round, 4);
});

console.log('\n[3] 幂等性');
await t('重复执行不产生任何改写', async () => {
  const before = {
    rev: await db.get('reviews', 'legacy-fg'),
    pt: await db.get('classicalPoints', 'legacy-pt'),
  };
  const again = await backfillFourRoundReview({ now: NOW + 1000 });
  assert.equal(again.problemsEnrolled, 0, '第二次不应再补建');
  assert.equal(again.pointsEnrolled, 0, '第二次不应再补标记');
  assert.deepEqual(await db.get('reviews', 'legacy-fg'), before.rev, '复习记录不得被改写');
  assert.deepEqual(await db.get('classicalPoints', 'legacy-pt'), before.pt, '考点不得被改写');
});

await t('补录全程不删除任何记录', async () => {
  const [problems, reviews, points] = await Promise.all([
    db.getAll('problems'),
    db.getAll('reviews'),
    db.getAll('classicalPoints'),
  ]);
  assert.equal(problems.length, 3, '题目数不变');
  assert.equal(reviews.length, 2, '复习记录只增不减');
  assert.equal(points.length, 2, '考点数不变');
});

console.log(`\n通过 ${pass} 项断言\n`);
