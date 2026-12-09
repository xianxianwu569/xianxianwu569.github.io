/**
 * 「重置作答与错因」单元测试
 * 运行：node tests/answer-reset.test.mjs
 *
 * 覆盖：
 * 1. 纯函数：字段白名单、脏值判定、重置后记录形态；
 * 2. 集成：只清 progress，题干 / 配图 / 指纹 / 出处 / 复习队列 / 认知卡全部保留；
 * 3. 屡错雷达同步更新（错因清空后计数下降）；
 * 4. 防回弹：与云端旧记录合并后错因不会复活。
 */
import assert from 'node:assert/strict';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const { db } = await import('../src/core/db.js');
const {
  RESETTABLE_FIELDS,
  hasResettableContent,
  buildResetProgress,
  resetAnswerAndMistakes,
} = await import('../src/core/answer-reset.js');
const { aggregateWeakness } = await import('../src/core/weakness-stats.js');
const { mergeStore } = await import('../src/core/merge.js');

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

const PID = 'P-RESET-1';
const NOW = 1_700_000_000_000;

console.log('\n[1] 纯函数：脏值判定与重置形态');

await t('没有任何作答/错因 → 判定为不可重置', async () => {
  assert.equal(hasResettableContent(null), false);
  assert.equal(hasResettableContent({ problemId: PID, mistakes: [] }), false);
  assert.equal(hasResettableContent({ problemId: PID, revealed: false, selected: [] }), false);
  assert.equal(hasResettableContent({ problemId: PID, decision: { mine: '', prescription: '' } }), false);
});

await t('有作答或错因 → 判定为可重置', async () => {
  assert.equal(hasResettableContent({ mistakes: [{ qid: 'a', errorType: '审题失误' }] }), true);
  assert.equal(hasResettableContent({ selected: ['A'] }), true);
  assert.equal(hasResettableContent({ revealed: true }), true);
  assert.equal(hasResettableContent({ solvedAudit: ['q1'] }), true);
  assert.equal(hasResettableContent({ decision: { mine: '漏看条件', prescription: '' } }), true);
  assert.equal(hasResettableContent({ decisionLog: { mine: '', prescription: '先求导' } }), true);
});

await t('重置只清白名单字段，视图偏好与主键保留', async () => {
  const prev = {
    problemId: PID,
    mistakes: [{ qid: 'opt-A', errorType: '审题失误', label: '漏看「光滑」' }],
    selected: ['A', 'C'],
    revealed: true,
    solvedAudit: ['q1', 'q2'],
    solvedModules: ['m1'],
    decision: { mine: '卡在受力分析', prescription: '先画受力图' },
    decisionLog: { mine: '病历', prescription: '处方' },
    zoomLevel: 3,
    unknownFutureField: 'keep-me',
  };
  const { next, cleared } = buildResetProgress(prev, NOW);

  assert.deepEqual(next.mistakes, []);
  assert.deepEqual(next.selected, []);
  assert.equal(next.revealed, false);
  assert.deepEqual(next.solvedAudit, []);
  assert.deepEqual(next.solvedModules, []);
  assert.deepEqual(next.decision, { mine: '', prescription: '' });
  assert.deepEqual(next.decisionLog, { mine: '', prescription: '' });
  assert.equal(next.problemId, PID, '主键必须保留');
  assert.equal(next.zoomLevel, 3, '缩放档位属于视图偏好，不重置');
  assert.equal(next.unknownFutureField, 'keep-me', '未知字段一律保留，不做破坏性清理');
  assert.equal(next.updatedAt, NOW, '必须盖时间戳，否则合并时会被当成最旧记录');
  for (const f of RESETTABLE_FIELDS) {
    assert.ok(cleared.includes(f), `${f} 应被标记为已清空`);
    assert.equal(next.clearedFields[f], NOW, `${f} 必须带清空意图标记`);
  }
});

await t('入参不被修改（纯函数）', async () => {
  const prev = { problemId: PID, mistakes: [{ qid: 'x' }], selected: ['A'] };
  const snapshot = JSON.stringify(prev);
  buildResetProgress(prev, NOW);
  assert.equal(JSON.stringify(prev), snapshot);
});

console.log('\n[2] 集成：题干 / 配图 / 指纹 / 出处 / 复习队列严格保留');

await t('重置后题干、配图、解析、指纹、出处、复习队列、认知卡完全不变', async () => {
  await db.put('problems', {
    id: PID,
    subject: 'physics',
    type: 'calculation',
    domain: 'mechanics',
    title: '斜面滑块问题',
    createdAt: NOW - 100000,
    updatedAt: NOW - 100000,
    files: [{ id: 'img-1', name: 'orig.jpg', size: 1234 }],
    ocrText: 'OCR 原文',
    isReserve: false,
    data: {
      meta: { id: PID, type: 'calculation', domain: 'mechanics', title: '斜面滑块问题', modules: ['斜面滑块'] },
      problem: { sentences: [{ text: '质量为 m 的滑块沿斜面下滑' }], originalImage: 'img-1' },
      calculation: { pitfallSummary: ['漏看光滑条件'] },
      fingerprint: { subject: 'physics', leadModel: '斜面滑块', pitfalls: ['漏看光滑条件'], knowledgePoints: ['牛顿第二定律'] },
      reviewCards: [{ q: '锚点是什么', a: '斜面受力分解' }],
    },
  });
  await db.put('images', { id: 'img-1', problemId: PID, name: 'orig.jpg', size: 1234 });
  await db.put('reviews', {
    problemId: PID,
    round: 2,
    totalRounds: 4,
    nextDue: NOW + 86400000,
    todayChecked: true,
    todayCheckedAt: NOW - 1000,
    history: [{ round: 1, at: NOW - 86400000, result: 'pass' }],
    startAt: NOW - 3 * 86400000,
    updatedAt: NOW - 1000,
    isReserve: false,
  });
  await db.put('cards', { id: 'card-1', problemId: PID, category: '方法类', q: '锚点', a: '受力分解', mastered: true });
  await db.put('progress', {
    problemId: PID,
    mistakes: [{ qid: 'opt-A', errorType: '审题失误', label: '漏看光滑' }],
    solvedAudit: ['q1'],
    decision: { mine: '卡在受力', prescription: '先画图' },
    zoomLevel: 2,
  });

  const before = {
    problem: await db.get('problems', PID),
    image: await db.get('images', 'img-1'),
    review: await db.get('reviews', PID),
    card: await db.get('cards', 'card-1'),
  };

  const res = await resetAnswerAndMistakes(PID, NOW);
  assert.equal(res.ok, true);

  const after = {
    problem: await db.get('problems', PID),
    image: await db.get('images', 'img-1'),
    review: await db.get('reviews', PID),
    card: await db.get('cards', 'card-1'),
  };
  assert.deepEqual(after.problem, before.problem, '题干/解析/指纹/出处不得变化');
  assert.deepEqual(after.image, before.image, '配图不得变化');
  assert.deepEqual(after.review, before.review, '复习队列状态不得变化');
  assert.deepEqual(after.card, before.card, '认知卡（含已熟记）不得变化');

  const prog = await db.get('progress', PID);
  assert.deepEqual(prog.mistakes, []);
  assert.deepEqual(prog.solvedAudit, []);
  assert.deepEqual(prog.decision, { mine: '', prescription: '' });
  assert.equal(prog.zoomLevel, 2);
});

await t('没有 progress 记录时安全返回，不凭空建库', async () => {
  const res = await resetAnswerAndMistakes('NO-SUCH-PROBLEM', NOW);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'no-progress');
  assert.equal(await db.get('progress', 'NO-SUCH-PROBLEM'), undefined);
});

console.log('\n[3] 屡错雷达同步更新');

await t('清空错因后，该题在雷达里的累计出错次数下降', async () => {
  const rec = await db.get('problems', PID);
  const withMistakes = aggregateWeakness({
    problems: [rec],
    progress: [{ problemId: PID, mistakes: [{ qid: 'a' }, { qid: 'b' }] }],
    reviews: [await db.get('reviews', PID)],
    threshold: 2,
  });
  const afterReset = aggregateWeakness({
    problems: [rec],
    progress: [await db.get('progress', PID)],
    reviews: [await db.get('reviews', PID)],
    threshold: 2,
  });
  const before = withMistakes.leadModel.get('斜面滑块');
  const after = afterReset.leadModel.get('斜面滑块');
  assert.ok(before > after, `重置前 ${before} 应大于重置后 ${after}`);
  assert.equal(after, 1 + 0 + 0, '仅保留「错题本身算错 1 次」+ 复习历史里的做错次数');
});

console.log('\n[4] 防回弹：与云端旧记录合并后错因不复活');

await t('本地已重置 + 云端仍有旧错因 → 合并后仍为空', async () => {
  const local = await db.get('progress', PID);
  const cloud = {
    problemId: PID,
    mistakes: [{ qid: 'opt-A', errorType: '审题失误', label: '云端旧错因' }],
    solvedAudit: ['q1'],
    decision: { mine: '云端旧笔记', prescription: '云端旧处方' },
    updatedAt: NOW - 50000,
  };
  const { records } = mergeStore('progress', [local], [cloud], new Map());
  assert.equal(records.length, 1);
  assert.deepEqual(records[0].mistakes, [], '错因不得被云端旧值补齐回来');
  assert.deepEqual(records[0].solvedAudit, []);
  assert.deepEqual(records[0].decision, { mine: '', prescription: '' });
});

await t('清空意图标记随合并传播到另一端', async () => {
  const local = await db.get('progress', PID);
  const cloud = { problemId: PID, mistakes: [{ qid: 'x' }], updatedAt: NOW - 50000 };
  const { records } = mergeStore('progress', [local], [cloud], new Map());
  assert.equal(records[0].clearedFields.mistakes, NOW);
});

console.log(`\n通过 ${pass} 项断言\n`);
