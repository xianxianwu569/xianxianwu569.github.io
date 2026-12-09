/**
 * 入队钩子集成验证：证明三类入口都真正走统一入队函数。
 * 运行：node tests/review-enroll-integration.test.mjs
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
const { addPointToPassage, saveClassicalPassage } = await import('../src/core/classical.js');
const { passRound, resetRound, isDue, startOfDay, DAY } = await import('../src/core/review.js');
const { passPoint } = await import('../src/core/classical.js');
const { savePastPaperToWrongBank } = await import('../src/core/past-papers.js');

let pass = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

const CONTRACT = ['isReserve', 'inReview', 'reviewStatus', 'round', 'totalRounds', 'nextDue'];
const ALIASES = ['reviewRound', 'maxRounds', 'nextReviewAt'];

await db.init();

console.log('\n[1] 入口一：数学/物理录入错题');
await t('saveProblem → reviews 记录写齐统一字段且无别名', async () => {
  await db.saveProblem({
    meta: { id: 'phy-1', type: 'calculation', domain: 'mechanics', title: '物理错题' },
    problem: { sentences: [], options: [], subQuestions: [] },
  });
  const rev = await db.get('reviews', 'phy-1');
  assert.ok(rev, '必须创建复习记录');
  for (const k of CONTRACT) assert.ok(k in rev, `缺少字段 ${k}`);
  for (const k of ALIASES) assert.equal(k in rev, false, `不得再写入别名字段 ${k}`);
  assert.equal(rev.isReserve, false);
  assert.equal(rev.inReview, true);
  assert.equal(rev.totalRounds, 4);
  assert.equal(rev.round, 0);
});

console.log('\n[2] 入口二：文言文手动确认收入（实词/活用/句式）');
await t('saveClassicalPassage → 考点写齐契约字段', async () => {
  await saveClassicalPassage({
    title: '廉颇蔺相如列传',
    points: [
      { category: 'shici', term: '走', sentence: '相如因持璧却立', meaning: '跑', misconception: '误作走路' },
      { category: 'huoyong', term: '名词作状语', sentence: '箕畚运于渤海之尾', meaning: '用箕畚', misconception: '' },
      { category: 'syntax', term: '宾语前置', sentence: '古之人不余欺也', meaning: '不欺骗我', misconception: '' },
    ],
  });
  const pts = await db.getAll('classicalPoints');
  assert.equal(pts.length, 3, '三类考点都应入队');
  for (const pt of pts) {
    for (const k of CONTRACT) assert.ok(k in pt, `考点 ${pt.term} 缺少字段 ${k}`);
    for (const k of ALIASES) assert.equal(k in pt, false, `考点 ${pt.term} 不得写入别名 ${k}`);
    assert.equal(pt.isReserve, false, '文言文考点必须 isReserve:false');
    assert.equal(pt.inReview, true);
    assert.equal(pt.totalRounds, 4);
  }
});

await t('addPointToPassage（手动补录）→ 同样写齐', async () => {
  const passages = await db.getAll('passages');
  await addPointToPassage(passages[0].id, {
    category: 'shici', term: '汤', sentence: '及其日中如探汤', meaning: '热水', misconception: '误作菜汤',
  });
  const pt = (await db.getAll('classicalPoints')).find((p) => p.term === '汤');
  assert.ok(pt, '补录考点应存在');
  assert.equal(pt.isReserve, false);
  assert.equal(pt.inReview, true);
  assert.equal(pt.totalRounds, 4);
});

console.log('\n[3] 入口三：分阶训练做错');
await t('savePastPaperToWrongBank → 写齐统一字段', async () => {
  await savePastPaperToWrongBank({
    id: 'pp-1', subject: 'physics', title: '三阶压轴', stem: '题干', tier: 3, topic: '导轨棒',
  });
  const revs = await db.getAll('reviews');
  const rev = revs.find((r) => r.problemId !== 'phy-1');
  assert.ok(rev, '分阶训练错题必须进入复习');
  for (const k of CONTRACT) assert.ok(k in rev, `缺少字段 ${k}`);
  for (const k of ALIASES) assert.equal(k in rev, false, `不得写入别名 ${k}`);
  assert.equal(rev.isReserve, false);
  assert.equal(rev.totalRounds, 4);
});

console.log('\n[4] 三类入口字段一致性（统一钩子生效）');
await t('所有入队记录的字段取值规则一致且无别名', async () => {
  const revs = await db.getAll('reviews');
  const pts = await db.getAll('classicalPoints');
  const all = [...revs, ...pts];
  assert.ok(all.length >= 5, '应有足够样本');
  for (const r of all) {
    assert.equal(r.isReserve, false, `${r.id || r.problemId} isReserve 必须 false`);
    assert.equal(r.totalRounds, 4);
    for (const k of ALIASES) assert.equal(k in r, false, `${r.id || r.problemId} 不得残留别名 ${k}`);
  }
});

console.log('\n[5] 轮次推进后字段不脱节');
await t('passRound 推进 → round / nextDue / 状态同步', async () => {
  const before = await db.get('reviews', 'phy-1');
  const after = await passRound('phy-1');
  assert.equal(after.round, (before.round || 0) + 1);
  assert.equal(after.inReview, true);
  assert.equal(after.reviewStatus, 'active');
  assert.equal(after.isReserve, false, '推进不得丢失 isReserve 标记');
  for (const k of ALIASES) assert.equal(k in after, false, `推进不得重新写入别名 ${k}`);
});

await t('resetRound 重置 → 状态仍一致', async () => {
  const after = await resetRound('phy-1');
  assert.equal(after.isReserve, false);
  assert.equal(after.inReview, true);
  for (const k of ALIASES) assert.equal(k in after, false);
});

await t('passPoint（文言文）推进 → 状态同步', async () => {
  const pts = await db.getAll('classicalPoints');
  const pt = pts[0];
  const after = await passPoint(pt.id);
  assert.equal(after.isReserve, false);
  for (const k of ALIASES) assert.equal(k in after, false);
});

console.log('\n[6] 后台储备题隔离');
await t('isReserve:true 的储备题不进四轮复习', async () => {
  await db.saveProblem(
    {
      meta: { id: 'reserve-1', type: 'calculation', domain: 'mechanics', title: '储备题' },
      problem: { sentences: [], options: [], subQuestions: [] },
    },
    { isReserve: true }
  );
  const rev = await db.get('reviews', 'reserve-1');
  assert.equal(rev, undefined, '储备题不应进入四轮复习队列');
  const prob = await db.get('problems', 'reserve-1');
  assert.equal(prob.isReserve, true, '题目本身应标记为储备题');
  // 储备题衍生卡片必须同步打标，前台自测本与统计据此过滤
  const cards = (await db.getAll('cards')).filter((c) => c.problemId === 'reserve-1');
  for (const c of cards) assert.equal(c.isReserve, true, '储备题衍生卡片必须标记 isReserve:true');
});

await t('前台错题不受储备题标记影响', async () => {
  const prob = await db.get('problems', 'phy-1');
  assert.equal(prob.isReserve, false, '前台错题必须保持 isReserve:false');
  const rev = await db.get('reviews', 'phy-1');
  assert.ok(rev, '前台错题复习记录必须存在');
});

console.log('\n[7] 既有调度未回归');
await t('入队记录可被 isDue 正常判定，且行为与改造前一致', async () => {
  const rev = await db.get('reviews', 'phy-1');
  assert.equal(typeof isDue(rev), 'boolean');
  // resetRound 语义（改造前后一致）：nextDue = startOfDay(now)+DAY → 明天到期，今天不 due
  assert.equal(rev.nextDue, startOfDay(Date.now()) + DAY, 'resetRound 排期语义未变');
  assert.equal(isDue(rev), false, '重置后为次日复习（非今日）');
});

await t('nextDue 为过去时间的记录判定为今日待复习', async () => {
  const rev = await db.get('reviews', 'phy-1');
  const overdue = { ...rev, nextDue: Date.now() - DAY };
  assert.equal(isDue(overdue), true, '到期判定必须仍生效');
});

console.log(`\n通过 ${pass} 项断言\n`);
