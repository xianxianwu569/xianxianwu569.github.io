/**
 * 「五阶闯关全阶暂缺」回归测试 —— 自动载入 / 学科归一化 / 无指纹降级召回
 *
 * 覆盖本次线上事故的三条链路：
 *   ① 自动载入：全新设备 `bookPackages` 为空时，只读拉取 `assets/bank/full_md_books.json` 兜底；
 *   ② 学科映射：前台中文「数学」/ 书名后缀 `math_daoshu` 与后台 `math` 归一化对齐；
 *   ③ 降级召回：无 leadModel/pitfalls 指纹的存量错题，靠「专题 + 题干关键词」仍能分桶召回，
 *      且 `bucketByLadder()` 必须同时接受 `{item}` 与 `{paper}` 两种候选形状。
 *
 * 运行：node tests/reserve-recall.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOOKS = JSON.parse(fs.readFileSync(path.join(__dirname, '../assets/bank/full_md_books.json'), 'utf8'));
const PHY_BOOK = BOOKS.find((b) => b.subject === 'physics');
const MATH_BOOK = BOOKS.find((b) => b.subject === 'math');

const { db } = await import('../src/core/db.js');
await db.init();

const {
  loadReservePool,
  getReservePool,
  clearReserveCache,
  fetchStaticBookPackages,
  RESERVE_STATIC_URLS,
} = await import('../src/core/reserve-bank.js');
const { normalizeSubjectKey, inferSubject } = await import('../src/core/schema.js');
const { bucketByLadder, entryItem, entryId, createLadderState, pickNext } = await import('../src/core/ladder.js');
const {
  scoreCandidate,
  extractKeywords,
  isDegradedQuery,
  scoreFallbackDim,
  FALLBACK_WEIGHT,
  DIM_WEIGHTS,
} = await import('../src/core/similarity.js');
const { findSimilarPastPapers, buildQueryFromProblem } = await import('../src/core/past-papers.js');

let pass = 0;
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}
async function at(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

/** 装一个 fetch 桩：命中静态题库地址时返回真实 JSON，其余抛错 */
function stubFetch({ onCall } = {}) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    onCall?.(String(url));
    if (RESERVE_STATIC_URLS.includes(String(url))) {
      return { ok: true, json: async () => JSON.parse(JSON.stringify(BOOKS)) };
    }
    throw new Error('unexpected url ' + url);
  };
  return () => { globalThis.fetch = real; };
}

/* ===================== ① 自动载入校验 ===================== */
console.log('\n[1] 自动载入兜底（只读，不写 bookPackages）');

await at('全新设备（bookPackages 为空）也能读到 687 道储备题', async () => {
  await db.clear?.('bookPackages');
  clearReserveCache();
  const restore = stubFetch();
  try {
    const pool = await loadReservePool();
    assert.equal(pool.length, 687, `实际 ${pool.length}`);
    assert.equal(pool.filter((x) => x.subject === 'math').length, 202);
    assert.equal(pool.filter((x) => x.subject === 'physics').length, 485);
  } finally {
    restore();
  }
});

await at('兜底是只读的：绝不回写 bookPackages', async () => {
  clearReserveCache();
  const before = (await db.getAll('bookPackages')).length;
  const restore = stubFetch();
  try {
    await loadReservePool();
  } finally {
    restore();
  }
  const after = (await db.getAll('bookPackages')).length;
  assert.equal(after, before, `bookPackages 被写入了 ${after - before} 条`);
});

await at('fetchStatic:false 时不发起任何网络请求', async () => {
  clearReserveCache();
  let calls = 0;
  const restore = stubFetch({ onCall: () => { calls++; } });
  try {
    const pool = await loadReservePool({ fetchStatic: false });
    assert.equal(pool.length, 0);
    assert.equal(calls, 0, `不应发起请求，实际 ${calls} 次`);
  } finally {
    restore();
  }
});

await at('静态地址全部失败时返回空数组而不是抛错', async () => {
  clearReserveCache();
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    assert.deepEqual(await fetchStaticBookPackages(), []);
    assert.deepEqual(await loadReservePool(), []);
  } finally {
    globalThis.fetch = real;
  }
});

await at('库里只导了无指纹的语文书时，仍补齐物理/数学两科', async () => {
  await db.put('bookPackages', { id: 'mdbook-cn-135-full', subject: 'chinese', bookName: '语文', pages: [] });
  clearReserveCache();
  const restore = stubFetch();
  try {
    const pool = await loadReservePool();
    assert.equal(pool.length, 687);
  } finally {
    restore();
  }
  await db.delete('bookPackages', 'mdbook-cn-135-full');
  clearReserveCache();
});

/* ===================== ② 学科映射校验 ===================== */
console.log('\n[2] 学科标识归一化');

t('中英文与书名后缀写法都收敛到标准键', () => {
  assert.equal(normalizeSubjectKey('数学'), 'math');
  assert.equal(normalizeSubjectKey('math'), 'math');
  assert.equal(normalizeSubjectKey('math_daoshu'), 'math');
  assert.equal(normalizeSubjectKey('物理'), 'physics');
  assert.equal(normalizeSubjectKey('语文'), 'chinese');
  assert.equal(normalizeSubjectKey('英语'), 'english');
  assert.equal(normalizeSubjectKey('all'), null);
  assert.equal(normalizeSubjectKey(''), null);
  assert.equal(normalizeSubjectKey(null), null);
});

t('前台错题 meta.subject 写中文也能推断出标准键', () => {
  assert.equal(inferSubject({ meta: { subject: '数学', title: '导数切线' } }), 'math');
  assert.equal(inferSubject({ meta: { subject: '物理', title: '斜面滑块' } }), 'physics');
  assert.equal(inferSubject({ meta: { subject: 'math_daoshu', title: '导数' } }), 'math');
});

await at('getReservePool 支持中文/后缀写法，且绝不跨科', async () => {
  for (const b of BOOKS) await db.put('bookPackages', b);
  clearReserveCache();
  assert.equal((await getReservePool({ subject: '数学' })).length, 202);
  assert.equal((await getReservePool({ subject: 'math_daoshu' })).length, 202);
  assert.equal((await getReservePool({ subject: '物理' })).length, 485);
  const math = await getReservePool({ subject: 'math' });
  assert.ok(math.every((x) => x.subject === 'math'), '数学池混入了别科题');
  assert.equal((await getReservePool({ subject: 'all' })).length, 687);
});

/* ===================== ③ 五阶分桶形状兼容 ===================== */
console.log('\n[3] 五阶分桶必须接受 {paper} 形状（本次事故直接原因）');

t('entryItem / entryId 兼容两种形状', () => {
  assert.equal(entryItem({ item: { id: 'a' } }).id, 'a');
  assert.equal(entryItem({ paper: { id: 'b' } }).id, 'b');
  assert.equal(entryId({ paper: { id: 'b' } }), 'b');
  assert.equal(entryItem(null), null);
  assert.equal(entryId({}), '');
});

t('bucketByLadder 对 {paper} 形状不再全空', () => {
  const list = Array.from({ length: 25 }, (_, i) => ({
    paper: { id: `p${i}`, fingerprint: { difficulty: 2 + (i % 3) } },
    matchPct: 50 - i,
  }));
  const b = bucketByLadder(list);
  const total = [1, 2, 3, 4, 5].reduce((a, k) => a + b[k].length, 0);
  assert.equal(total, 25, `分桶丢题：${total}/25`);
});

/* ===================== ④ 存量无指纹错题的降级召回 ===================== */
console.log('\n[4] 无指纹错题降级打分');

t('isDegradedQuery 判定：无指纹 / 空壳指纹为 true', () => {
  assert.equal(isDegradedQuery({}), true);
  assert.equal(isDegradedQuery({ fingerprint: null }), true);
  assert.equal(isDegradedQuery({ fingerprint: { difficulty: 3 } }), true);
  assert.equal(isDegradedQuery({ fingerprint: { leadModel: '斜面滑块' } }), false);
  assert.equal(isDegradedQuery({ fingerprint: { pitfalls: ['漏F'] } }), false);
});

t('extractKeywords 对无空格中文题干产出二元字组', () => {
  const kw = extractKeywords('含指数与三角函数的切线方程');
  assert.ok(kw.has('切线'), '应含「切线」');
  assert.ok(kw.has('指数'), '应含「指数」');
  assert.ok(extractKeywords('f(x)=sin x').has('sin'));
});

t('降级维度权重独立于四维，不改变 DIM_WEIGHTS 口径', () => {
  assert.equal(Object.values(DIM_WEIGHTS).reduce((a, b) => a + b, 0), 100);
  assert.equal(FALLBACK_WEIGHT, 60);
});

t('有真实指纹的查询不走降级，四维口径与满分不变', () => {
  const cand = {
    id: 'PHY-001',
    fingerprint: {
      leadModel: '斜面滑块', supportModels: [], subPattern: '静摩擦多解',
      tools: ['牛顿定律'], pitfalls: ['漏F=mgsinα静摩擦为零'],
      triggerSignals: ['力F沿斜面向上'], knowledgePoints: ['共点力平衡'], difficulty: 2,
    },
  };
  const q = {
    fingerprint: {
      leadModel: '斜面滑块', supportModels: [], pitfalls: ['漏F=mgsinα静摩擦为零'],
      triggerSignals: ['力F沿斜面向上'], tools: ['牛顿定律'],
      knowledgePoints: ['共点力平衡'], difficulty: 2,
    },
  };
  const s = scoreCandidate(q, cand);
  assert.equal(s.matchPct, 100);
  assert.equal(s.degraded, false);
  assert.equal(s.dims.fallback, undefined, '有指纹时不应出现降级维度');
});

t('同专题候选得分显著高于跨专题候选（不硬凑）', () => {
  const q = { topic: '导数', queryText: '含指数与三角函数的切线方程及切线放缩不等式证明 导数' };
  const same = {
    id: 'm1', title: '[P41·第11题]', stem: '求曲线 y=e^x 在点处的切线方程并证明放缩不等式',
    fingerprint: { leadModel: '导数-切线与公切线', subPattern: '导数-切线与公切线', difficulty: 3 },
  };
  const other = {
    id: 'm2', title: '[P7·第1题]', stem: '讨论函数单调区间与极值最值',
    fingerprint: { leadModel: '函数-单调性与极值最值', subPattern: '函数-单调性与极值最值', difficulty: 3 },
  };
  const a = scoreCandidate(q, same);
  const b = scoreCandidate(q, other);
  assert.equal(a.degraded, true);
  assert.ok(a.dims.fallback, '降级维度应存在');
  assert.ok(a.matchPct > b.matchPct, `同专题 ${a.matchPct} 应高于跨专题 ${b.matchPct}`);
  assert.ok(a.matchPct >= 40, `同专题得分过低：${a.matchPct}`);
  assert.ok(b.matchPct <= 20, `跨专题未降权：${b.matchPct}`);
});

t('scoreFallbackDim 对专题无交集的候选显式降权', () => {
  const r = scoreFallbackDim(
    { topic: '导数', queryText: '切线方程' },
    { fingerprint: { leadModel: '函数-单调性与极值最值', subPattern: '函数-单调性与极值最值' } },
    { leadModel: '函数-单调性与极值最值', supportModels: [], pitfalls: [], triggerSignals: [], tools: [], knowledgePoints: [] },
  );
  assert.equal(r.topicHit, 0);
  assert.ok(r.hits.some((h) => h.includes('降权')));
});

/* ===================== ⑤ 端到端：用户那道数学导数错题 ===================== */
console.log('\n[5] 端到端回归：数学导数错题五阶必须有题');

await at('数学导数错题（无指纹）→ 202 道储备题召回且五阶均非空', async () => {
  clearReserveCache();
  const q = buildQueryFromProblem({
    meta: { id: 'P-MATH-1', subject: 'math', title: '含指数与三角函数的切线方程及切线放缩不等式证明', modules: ['导数'] },
  });
  const ranked = await findSimilarPastPapers({ ...q, tier: 'all', limit: 0, minPct: 1, excludeIds: [q.selfId] });
  assert.ok(ranked.length >= 200, `召回不足：${ranked.length}`);
  assert.ok(ranked.every((r) => r.isReserve && r.paper.subject === 'math'), '混入了非数学储备题');
  assert.ok(ranked.every((r) => r.item && r.paper), '结果必须同时带 item 与 paper');

  const buckets = bucketByLadder(ranked);
  for (const lv of [1, 2, 3, 4, 5]) {
    assert.ok(buckets[lv].length > 0, `${lv} 阶为空（本次事故现象）`);
  }
  const state = createLadderState({ buckets, startLevel: 1 });
  const first = pickNext(state, 1);
  assert.ok(first && entryId(first), '一阶应能抽出题');
  assert.ok(first.matchPct > 0, '一阶首题相似度不应为 0');
});

await at('物理错题同样五阶均非空（回归）', async () => {
  clearReserveCache();
  const q = buildQueryFromProblem({
    meta: { id: 'P-PHY-1', subject: 'physics', title: '斜面滑块静摩擦方向与大小范围', modules: ['斜面滑块'] },
  });
  const ranked = await findSimilarPastPapers({ ...q, tier: 'all', limit: 0, minPct: 1, excludeIds: [q.selfId] });
  assert.ok(ranked.length >= 400, `物理召回不足：${ranked.length}`);
  const buckets = bucketByLadder(ranked);
  for (const lv of [1, 2, 3, 4, 5]) assert.ok(buckets[lv].length > 0, `物理 ${lv} 阶为空`);
});

await at('跨科不硬凑：数学错题不会召回物理储备题', async () => {
  clearReserveCache();
  const q = buildQueryFromProblem({ meta: { id: 'P-MATH-2', subject: 'math', title: '导数切线放缩', modules: ['导数'] } });
  const ranked = await findSimilarPastPapers({ ...q, tier: 'all', limit: 0, minPct: 1, excludeIds: [q.selfId] });
  assert.ok(ranked.length > 0);
  assert.ok(ranked.every((r) => r.paper.subject !== 'physics'), '数学检索混入了物理题');
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 19) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
