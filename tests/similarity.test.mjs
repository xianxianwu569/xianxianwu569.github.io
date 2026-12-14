/**
 * 四维加权相似度打分 —— 单元测试
 * 验证：四维权重口径、0–100% 综合相似度、屡错加权、缺指纹降级、排序与排除。
 * 运行：node tests/similarity.test.mjs
 */
import assert from 'node:assert/strict';
import {
  DIM_WEIGHTS,
  scoreCandidate,
  scoreAndRank,
  buildQueryFingerprint,
  overlapRatio,
  termsHit,
  extractTerms,
  normalizeBoost,
} from '../src/core/similarity.js';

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

/** 与 full_md_books.json 第 001 题同构的候选 */
const CAND = {
  id: 'PHY-001',
  fingerprint: {
    subject: 'physics',
    leadModel: '斜面滑块',
    supportModels: [],
    subPattern: '静摩擦多解',
    tools: ['牛顿定律'],
    pitfalls: ['漏F=mgsinα静摩擦为零'],
    triggerSignals: ['力F沿斜面向上', '静止'],
    crossCuts: ['范围讨论'],
    knowledgePoints: ['共点力平衡'],
    skeleton: '倾角α斜面物块受向上力F静止，求静摩擦方向与大小范围',
    difficulty: 2,
  },
};

const QUERY_SAME = {
  fingerprint: {
    leadModel: '斜面滑块',
    supportModels: [],
    pitfalls: ['漏F=mgsinα静摩擦为零'],
    triggerSignals: ['力F沿斜面向上'],
    tools: ['牛顿定律'],
    knowledgePoints: ['共点力平衡'],
    difficulty: 2,
  },
};

const QUERY_DIFF = {
  fingerprint: {
    leadModel: '导轨棒与线框',
    supportModels: [],
    pitfalls: ['漏算安培力做功'],
    triggerSignals: ['匀速切割'],
    tools: ['动量定理'],
    knowledgePoints: ['电磁感应'],
    difficulty: 5,
  },
};

console.log('\n[1] 权重口径');
t('四维权重为 模型35 / 坑点35 / 方法20 / 难度10，合计 100', () => {
  assert.equal(DIM_WEIGHTS.model, 35);
  assert.equal(DIM_WEIGHTS.pitfall, 35);
  assert.equal(DIM_WEIGHTS.method, 20);
  assert.equal(DIM_WEIGHTS.difficulty, 10);
  const sum = Object.values(DIM_WEIGHTS).reduce((a, b) => a + b, 0);
  assert.equal(sum, 100);
});

console.log('\n[2] 基础词元匹配');
t('全等与双向包含均算命中', () => {
  assert.equal(termsHit('斜面滑块', '斜面滑块'), true);
  assert.equal(termsHit('牛顿定律', '牛顿定律与动能定理'), true);
  assert.equal(termsHit('斜面滑块', '导轨棒与线框'), false);
});
t('短词只做全等匹配，避免泛匹配', () => {
  assert.equal(termsHit('力', '静摩擦力'), false);
  assert.equal(termsHit('力', '力'), true);
});
t('overlapRatio 按查询侧命中率计算', () => {
  const r = overlapRatio(['牛顿定律', '动能定理'], ['牛顿定律']);
  assert.equal(r.hits.length, 1);
  assert.equal(r.ratio, 0.5);
});
t('任一侧为空时重合度为 0', () => {
  assert.equal(overlapRatio([], ['牛顿定律']).ratio, 0);
  assert.equal(overlapRatio(['牛顿定律'], []).ratio, 0);
});
t('extractTerms 过滤单字与纯数字', () => {
  const terms = extractTerms('斜面 滑块 a 123 静止');
  assert.deepEqual(terms, ['斜面', '滑块', '静止']);
});

console.log('\n[3] 四维打分');
t('完全同构的题得满分 100%', () => {
  const s = scoreCandidate(QUERY_SAME, CAND);
  assert.equal(s.matchPct, 100);
  assert.equal(s.dims.model.pct, 35);
  assert.equal(s.dims.pitfall.pct, 35);
  assert.equal(s.dims.method.pct, 20);
  assert.equal(s.dims.difficulty.pct, 10);
});
t('完全无关的题模型/坑点/方法三维全 0', () => {
  const s = scoreCandidate(QUERY_DIFF, CAND);
  assert.equal(s.dims.model.pct, 0);
  assert.equal(s.dims.pitfall.pct, 0);
  assert.equal(s.dims.method.pct, 0);
  // 难度差 3 级 → 1 - 3/4 = 0.25 → 2.5 → 四舍五入 3
  assert.equal(s.dims.difficulty.pct, 3);
});
t('matchPct 恒在 0–100 之间', () => {
  for (const q of [QUERY_SAME, QUERY_DIFF, {}, { fingerprint: null, queryText: '斜面' }]) {
    const s = scoreCandidate(q, CAND);
    assert.ok(s.matchPct >= 0 && s.matchPct <= 100, `越界：${s.matchPct}`);
  }
});
t('命中明细带可读标签', () => {
  const s = scoreCandidate(QUERY_SAME, CAND);
  assert.ok(s.hits.some((x) => x.includes('同主角模型：斜面滑块')));
  assert.ok(s.hits.some((x) => x.includes('同坑点')));
  assert.ok(s.reasons.length > 0 && s.reasons.length <= 3);
});
t('难度未知时给中性分 0.5（10% 权重 → 5 分）', () => {
  const s = scoreCandidate({ fingerprint: { leadModel: '斜面滑块' } }, CAND);
  assert.equal(s.dims.difficulty.score, 0.5);
  assert.equal(s.dims.difficulty.pct, 5);
});

console.log('\n[4] 屡错加权（任务 3.3）');
t('命中顽固坑点 → 坑点维度直接拉满', () => {
  const q = {
    fingerprint: {
      leadModel: '斜面滑块',
      pitfalls: [], // 查询侧无坑点，本应得 0
      triggerSignals: [],
      tools: [],
      difficulty: 2,
    },
  };
  const base = scoreCandidate(q, CAND);
  assert.equal(base.dims.pitfall.pct, 0);
  const boosted = scoreCandidate(q, CAND, { boost: { pitfalls: new Set(['漏F=mgsinα静摩擦为零']) } });
  assert.equal(boosted.dims.pitfall.pct, 35);
  assert.equal(boosted.dims.pitfall.boosted, true);
  assert.equal(boosted.boosted, true);
  assert.ok(boosted.matchPct > base.matchPct);
});
t('顽固坑点标签排在 reasons 最前', () => {
  const s = scoreCandidate(QUERY_SAME, CAND, { boost: { pitfalls: new Set(['漏F=mgsinα静摩擦为零']) } });
  assert.ok(s.reasons[0].startsWith('顽固'));
});
t('命中顽固模型 → 模型维度加分但封顶 1.0', () => {
  const q = { fingerprint: { leadModel: '导轨棒与线框', difficulty: 2 } };
  const base = scoreCandidate(q, CAND);
  const boosted = scoreCandidate(q, CAND, { boost: { leadModel: new Set(['斜面滑块']) } });
  assert.equal(base.dims.model.pct, 0);
  assert.equal(boosted.dims.model.score, 0.35);
  assert.equal(boosted.dims.model.boosted, true);
  // 封顶：已满分时不再超出
  const full = scoreCandidate(QUERY_SAME, CAND, { boost: { leadModel: new Set(['斜面滑块']) } });
  assert.equal(full.dims.model.score, 1);
});
t('命中顽固知识点 → 方法维度加分', () => {
  const q = { fingerprint: { leadModel: '斜面滑块', difficulty: 2 } };
  const boosted = scoreCandidate(q, CAND, { boost: { knowledgePoints: new Set(['共点力平衡']) } });
  assert.equal(boosted.dims.method.boosted, true);
  assert.equal(boosted.dims.method.score, 0.3);
});
t('normalizeBoost 容忍 Set / Array / 普通对象', () => {
  for (const v of [new Set(['a']), ['a'], { a: 1 }]) {
    assert.ok(normalizeBoost({ pitfalls: v }).pitfalls.has('a'));
  }
});

console.log('\n[5] 缺指纹降级');
t('查询无指纹时用 topic + queryText 词元兜底', () => {
  const q = buildQueryFingerprint({ topic: '斜面滑块', queryText: '静摩擦 斜面' });
  assert.equal(q.hasRealFingerprint, false);
  assert.equal(q.leadModel, '斜面滑块');
  assert.ok(q.pitfalls.includes('静摩擦'));
});
t('降级后仍能命中同模型题', () => {
  const s = scoreCandidate({ topic: '斜面滑块', queryText: '斜面滑块 静摩擦' }, CAND);
  assert.ok(s.matchPct > 0, '降级路径不应得 0 分');
  assert.ok(s.dims.model.pct > 0);
});
t('候选无指纹时退到 pastPapers 字段', () => {
  const pp = {
    id: 'pp-1',
    topic: '斜面滑块',
    modelRole: { main: '斜面滑块', supporting: [], freeConditions: ['静止'] },
    pitfalls: ['漏F=mgsinα静摩擦为零'],
    toolSkeleton: ['牛顿定律'],
    anchors: ['力F沿斜面向上'],
  };
  const s = scoreCandidate(QUERY_SAME, pp);
  assert.ok(s.dims.model.pct > 0);
  assert.ok(s.dims.pitfall.pct > 0);
  assert.ok(s.dims.method.pct > 0);
});

console.log('\n[6] 批量排序与排除');
t('scoreAndRank 按 matchPct 降序', () => {
  const list = [
    { id: 'a', fingerprint: CAND.fingerprint },
    { id: 'b', fingerprint: { leadModel: '导轨棒与线框', difficulty: 5 } },
  ];
  const ranked = scoreAndRank(QUERY_SAME, list);
  assert.equal(ranked[0].item.id, 'a');
  assert.ok(ranked[0].matchPct >= ranked[1].matchPct);
});
t('excludeIds 排除原题本身', () => {
  const list = [{ id: 'self', fingerprint: CAND.fingerprint }, { id: 'other', fingerprint: CAND.fingerprint }];
  const ranked = scoreAndRank(QUERY_SAME, list, { excludeIds: ['self'] });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].item.id, 'other');
});
t('minPct 过滤低分候选', () => {
  const ranked = scoreAndRank(QUERY_DIFF, [{ id: 'a', fingerprint: CAND.fingerprint }], { minPct: 50 });
  assert.equal(ranked.length, 0);
});
t('空候选与非法输入不抛错', () => {
  assert.deepEqual(scoreAndRank(QUERY_SAME, []), []);
  assert.deepEqual(scoreAndRank(QUERY_SAME, null), []);
  assert.equal(scoreCandidate(null, null).matchPct >= 0, true);
});

console.log('\n[7] 与真实 687 条储备题同构的边界情况');
t('skeleton 缺失不影响其余三维打分', () => {
  const noSkel = { id: 'x', fingerprint: { ...CAND.fingerprint, skeleton: '' } };
  const s = scoreCandidate(QUERY_SAME, noSkel);
  assert.equal(s.dims.model.pct, 35);
  assert.equal(s.dims.pitfall.pct, 35);
  assert.equal(s.dims.method.pct, 20);
});
t('knowledgePoints 缺失（687 条原始数据均无）时方法维度只按 tools 计', () => {
  const noKp = { id: 'x', fingerprint: { ...CAND.fingerprint, knowledgePoints: [] } };
  const s = scoreCandidate({ fingerprint: { ...QUERY_SAME.fingerprint, knowledgePoints: ['共点力平衡'] } }, noKp);
  // tools 命中 0.6，知识点 0 → 20% * 0.6 = 12
  assert.equal(s.dims.method.pct, 12);
});
t('配角模型重合可带来额外加分', () => {
  const q = { fingerprint: { leadModel: '斜面滑块', supportModels: ['弹簧与振动'], difficulty: 2 } };
  const cand = { id: 'y', fingerprint: { ...CAND.fingerprint, supportModels: ['弹簧与振动'] } };
  const s = scoreCandidate(q, cand);
  assert.ok(s.dims.model.score > 0.75, `应高于仅主角命中的 0.75，实际 ${s.dims.model.score}`);
  assert.ok(s.hits.some((x) => x.includes('共同配角接口')));
});
t('难度差 0/1/2/4 级对应 1 / 0.75 / 0.5 / 0', () => {
  const mk = (d) => scoreCandidate({ fingerprint: { leadModel: '斜面滑块', difficulty: d } }, CAND).dims.difficulty.score;
  assert.equal(mk(2), 1);
  assert.equal(mk(3), 0.75);
  assert.equal(mk(4), 0.5);
  assert.equal(mk(6), 0);
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 27) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
