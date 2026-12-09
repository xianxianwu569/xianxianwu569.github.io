/**
 * 屡错雷达（weakness_stats）—— 单元测试
 * 验证：只统计前台非储备题、出错次数口径、阈值 2/3 切换、boost 集合、横幅与详情页预警。
 * 运行：node tests/weakness-stats.test.mjs
 */
import assert from 'node:assert/strict';
import {
  aggregateWeakness,
  getBoostSets,
  buildWarnings,
  getWarningsForProblem,
  extractProblemSignals,
  countProblemErrors,
  readThresholdFromSettings,
  THRESHOLD_OPTIONS,
  DEFAULT_THRESHOLD,
} from '../src/core/weakness-stats.js';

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

/** 造一条带指纹的前台错题 */
const prob = (id, fp, extra = {}) => ({
  id,
  isReserve: false,
  title: `题 ${id}`,
  data: {
    meta: { id, subject: 'physics', title: `题 ${id}`, modules: [fp.leadModel || '综合'] },
    fingerprint: { difficulty: 3, supportModels: [], tools: ['牛顿定律'], triggerSignals: [], ...fp },
    ...extra,
  },
});

console.log('\n[1] 常量');
t('阈值档位只有 2 和 3，默认 2', () => {
  assert.deepEqual(THRESHOLD_OPTIONS, [2, 3]);
  assert.equal(DEFAULT_THRESHOLD, 2);
});
t('非法阈值回落到默认 2', () => {
  assert.equal(aggregateWeakness({ threshold: 5 }).threshold, 2);
  assert.equal(aggregateWeakness({ threshold: 'x' }).threshold, 2);
  assert.equal(aggregateWeakness({ threshold: 3 }).threshold, 3);
});
t('无 localStorage 时读取阈值不抛错', () => {
  assert.equal(readThresholdFromSettings(), 2);
});

console.log('\n[2] 出错次数口径');
t('错题本身计 1 次', () => {
  assert.equal(countProblemErrors(prob('p1', { leadModel: '斜面滑块' })), 1);
});
t('审题踩坑每条 +1', () => {
  const rec = prob('p1', { leadModel: '斜面滑块' });
  assert.equal(countProblemErrors(rec, { mistakes: [{ errorType: '审题失误' }, { errorType: '知识盲区' }] }), 3);
});
t('四轮复习做错（history.result=reset）每条 +1', () => {
  const rec = prob('p1', { leadModel: '斜面滑块' });
  const rev = { history: [{ result: 'reset' }, { result: 'pass' }, { result: 'reset' }] };
  assert.equal(countProblemErrors(rec, null, rev), 3);
});
t('history 中 pass 不计错', () => {
  const rec = prob('p1', { leadModel: '斜面滑块' });
  assert.equal(countProblemErrors(rec, null, { history: [{ result: 'pass' }, { result: 'pass_jump4' }] }), 1);
});

console.log('\n[3] 信号抽取与兜底');
t('优先读 fingerprint', () => {
  const sig = extractProblemSignals(prob('p1', { leadModel: '斜面滑块', pitfalls: ['漏F'], knowledgePoints: ['共点力平衡'] }));
  assert.equal(sig.leadModel, '斜面滑块');
  assert.deepEqual(sig.pitfalls, ['漏F']);
  assert.deepEqual(sig.knowledgePoints, ['共点力平衡']);
});
t('无指纹时从 calculation.pitfallSummary 兜底', () => {
  const rec = {
    id: 'p2',
    data: {
      meta: { id: 'p2', subject: 'physics', modules: ['斜面滑块'] },
      calculation: { pitfallSummary: ['漏算摩擦力'] },
    },
  };
  const sig = extractProblemSignals(rec);
  assert.equal(sig.leadModel, '斜面滑块');
  assert.deepEqual(sig.pitfalls, ['漏算摩擦力']);
});
t('无指纹时从 mathBook 兜底知识点', () => {
  const rec = {
    id: 'p3',
    data: { meta: { id: 'p3', subject: 'math', modules: ['导数'] }, mathBook: { knowledgePoints: ['切线方程'], pitfalls: ['漏讨论'] } },
  };
  const sig = extractProblemSignals(rec);
  assert.deepEqual(sig.knowledgePoints, ['切线方程']);
  assert.deepEqual(sig.pitfalls, ['漏讨论']);
});
t('结果去重', () => {
  const sig = extractProblemSignals(prob('p1', { leadModel: '斜面滑块', pitfalls: ['漏F', '漏F'] }));
  assert.deepEqual(sig.pitfalls, ['漏F']);
});

console.log('\n[4] 聚合与储备题隔离（红线）');
const problems = [
  prob('p1', { leadModel: '斜面滑块', pitfalls: ['漏F=mgsinα静摩擦为零'] }),
  prob('p2', { leadModel: '斜面滑块', pitfalls: ['漏F=mgsinα静摩擦为零'] }),
  { ...prob('p3', { leadModel: '导轨棒与线框', pitfalls: ['漏算安培力'] }), isReserve: true },
];

t('储备题（isReserve:true）被完全跳过', () => {
  const s = aggregateWeakness({ problems });
  assert.equal(s.skippedReserve, 1);
  assert.equal(s.totalProblems, 2);
  assert.equal(s.leadModel.has('导轨棒与线框'), false);
  assert.equal(s.pitfalls.has('漏算安培力'), false);
});
t('前台题按模型与坑点累计次数', () => {
  const s = aggregateWeakness({ problems });
  assert.equal(s.leadModel.get('斜面滑块'), 2);
  assert.equal(s.pitfalls.get('漏F=mgsinα静摩擦为零'), 2);
});
t('阈值 2：累计 2 次即标记为顽固点', () => {
  const s = aggregateWeakness({ problems, threshold: 2 });
  assert.deepEqual(s.stubborn.leadModel, ['斜面滑块']);
  assert.deepEqual(s.stubborn.pitfalls, ['漏F=mgsinα静摩擦为零']);
});
t('阈值 3：累计 2 次不标记', () => {
  const s = aggregateWeakness({ problems, threshold: 3 });
  assert.deepEqual(s.stubborn.leadModel, []);
  assert.deepEqual(s.stubborn.pitfalls, []);
});
t('未标记的历史数据视为前台题（不误伤）', () => {
  const legacy = { id: 'legacy', data: { meta: { id: 'legacy', modules: ['斜面滑块'] } } };
  const s = aggregateWeakness({ problems: [legacy, legacy] });
  assert.equal(s.skippedReserve, 0);
  assert.equal(s.totalProblems, 2);
});
t('空输入不抛错', () => {
  const s = aggregateWeakness({});
  assert.equal(s.totalProblems, 0);
  assert.deepEqual(s.stubborn.leadModel, []);
});

console.log('\n[5] 定向权重联动（任务 3.3）');
t('getBoostSets 产出三个 Set', () => {
  const s = aggregateWeakness({ problems, threshold: 2 });
  const b = getBoostSets(s);
  assert.ok(b.leadModel instanceof Set);
  assert.ok(b.pitfalls instanceof Set);
  assert.ok(b.knowledgePoints instanceof Set);
  assert.ok(b.pitfalls.has('漏F=mgsinα静摩擦为零'));
});
t('空统计产出空集合', () => {
  const b = getBoostSets(null);
  assert.equal(b.leadModel.size, 0);
  assert.equal(b.pitfalls.size, 0);
  assert.equal(b.knowledgePoints.size, 0);
});

console.log('\n[6] 界面预警');
t('buildWarnings 按出错次数降序并限量', () => {
  const s = aggregateWeakness({ problems, threshold: 2 });
  const w = buildWarnings(s, { limit: 3 });
  assert.ok(w.length > 0 && w.length <= 3);
  assert.equal(w[0].count, 2);
  for (let i = 1; i < w.length; i++) assert.ok(w[i - 1].count >= w[i].count);
});
t('无顽固点时不产出预警', () => {
  const s = aggregateWeakness({ problems: [prob('p1', { leadModel: '斜面滑块' })], threshold: 2 });
  assert.deepEqual(buildWarnings(s), []);
});
t('getWarningsForProblem 只返回本题命中的顽固点', () => {
  const s = aggregateWeakness({ problems, threshold: 2 });
  const w = getWarningsForProblem(problems[0], s);
  assert.ok(w.some((x) => x.name === '斜面滑块'));
  assert.ok(w.some((x) => x.name === '漏F=mgsinα静摩擦为零'));
  assert.equal(w.some((x) => x.name === '导轨棒与线框'), false);
});
t('储备题不会出现在详情页预警里', () => {
  const s = aggregateWeakness({ problems, threshold: 2 });
  assert.deepEqual(getWarningsForProblem(problems[2], s), []);
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 22) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
