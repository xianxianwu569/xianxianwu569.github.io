/**
 * 双端合并防回弹测试（重置作答与错因 / 撤销打卡 之后）
 * 运行：node tests/merge-antirebound.test.mjs
 *
 * 背景：mergeOneRecord 的铁律是「较新者做基底 + 较旧者的非空字段补齐」。
 * 用户显式清空（重置错因、撤销打卡）产生的 [] / '' / null 会被判为「空」而回弹，
 * 本测试验证 clearedFields 清空意图标记能挡住回弹，同时不破坏既有铁律：
 *   - 按 ID 并集、只增不减；
 *   - 墓碑仍是唯一删除源；
 *   - 没有清空意图时，旧值补齐规则保持不变；
 *   - 对方数据更新时，仍然以更新者为准（不吞用户新内容）。
 */
import assert from 'node:assert/strict';
import {
  mergeStore,
  mergeRecordsNoOverwrite,
  mergeOneRecord,
  withClearedFields,
  isFieldCleared,
  normalizeClearedFields,
  mergeClearedFields,
  normalizeTombstones,
  tombKey,
} from '../src/core/merge.js';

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

const NOW = 1_700_000_000_000;

console.log('\n[1] 清空意图标记本身');

t('withClearedFields 不修改入参，且只标记指定字段', () => {
  const rec = { id: 'a', mistakes: [], selected: [] };
  const out = withClearedFields(rec, ['mistakes'], NOW);
  assert.deepEqual(rec, { id: 'a', mistakes: [], selected: [] });
  assert.deepEqual(out.clearedFields, { mistakes: NOW });
  assert.equal(out.selected.length, 0);
});

t('多次清空同一字段保留较晚时间戳，不同字段并集保留', () => {
  const a = withClearedFields({ id: 'x' }, ['mistakes'], NOW);
  const b = withClearedFields(a, ['mistakes', 'decision'], NOW + 500);
  assert.equal(b.clearedFields.mistakes, NOW + 500);
  assert.equal(b.clearedFields.decision, NOW + 500);
});

t('normalizeClearedFields 忽略非法值', () => {
  assert.deepEqual(normalizeClearedFields({ a: NOW, b: 'not-a-date', c: null }), { a: NOW });
  assert.deepEqual(normalizeClearedFields(null), {});
});

t('mergeClearedFields 取两端较晚时间戳', () => {
  const m = mergeClearedFields({ mistakes: NOW }, { mistakes: NOW - 1000, history: NOW - 500 });
  assert.equal(m.mistakes, NOW);
  assert.equal(m.history, NOW - 500);
});

t('isFieldCleared 只挡住不比清空更新的旧记录', () => {
  const rec = { clearedFields: { mistakes: NOW } };
  assert.equal(isFieldCleared(rec, 'mistakes', NOW - 1), true);
  assert.equal(isFieldCleared(rec, 'mistakes', NOW), true);
  assert.equal(isFieldCleared(rec, 'mistakes', NOW + 1), false, '对方更新时不应被标记挡住');
  assert.equal(isFieldCleared(rec, 'other', NOW - 1), false);
});

console.log('\n[2] 合并层：清空不回弹');

t('progress：本地清空错因 + 云端旧错因 → 不回弹', () => {
  const local = { problemId: 'p1', mistakes: [], solvedAudit: [], updatedAt: NOW, clearedFields: { mistakes: NOW, solvedAudit: NOW } };
  const cloud = { problemId: 'p1', mistakes: [{ qid: 'a' }], solvedAudit: ['q1'], updatedAt: NOW - 10000 };
  const { records } = mergeStore('progress', [local], [cloud], new Map());
  assert.deepEqual(records[0].mistakes, []);
  assert.deepEqual(records[0].solvedAudit, []);
});

t('progress：历史记录没有 updatedAt 时，重置写入的时间戳让它成为较新者', () => {
  // 修复前：progress 无时间戳 → recTime 两端都是 0 → 永远本地做基底 + 云端补齐 → 必然回弹
  const localNoTs = { problemId: 'p2', mistakes: [] };
  const cloud = { problemId: 'p2', mistakes: [{ qid: 'a' }] };
  const withoutStamp = mergeStore('progress', [localNoTs], [cloud], new Map()).records[0];
  assert.equal(withoutStamp.mistakes.length, 1, '复现缺陷：不带时间戳且无清空标记时会被旧值补齐');

  const localFixed = { problemId: 'p2', mistakes: [], updatedAt: NOW, clearedFields: { mistakes: NOW } };
  const fixed = mergeStore('progress', [localFixed], [cloud], new Map()).records[0];
  assert.deepEqual(fixed.mistakes, [], '带时间戳 + 清空标记后不再回弹');
});

t('reviews：撤销轮次（2→1）+ 云端旧 round 2 → 不回弹', () => {
  const local = { problemId: 'p3', round: 1, nextDue: NOW, history: [], updatedAt: NOW, clearedFields: { history: NOW } };
  const cloud = { problemId: 'p3', round: 2, nextDue: NOW + 86400000, history: [{ round: 2, at: 1, result: 'pass' }], updatedAt: NOW - 10000 };
  const { records } = mergeStore('reviews', [local], [cloud], new Map());
  assert.equal(records[0].round, 1);
  assert.equal(records[0].nextDue, NOW);
  assert.deepEqual(records[0].history, []);
});

t('classicalPoints：撤销当天快刷（day0Done false）+ 云端 true → 不回弹', () => {
  const local = { id: 'pt1', day0Done: false, round: 0, nextDue: NOW, updatedAt: NOW };
  const cloud = { id: 'pt1', day0Done: true, round: 0, nextDue: NOW + 86400000, updatedAt: NOW - 10000 };
  const { records } = mergeStore('classicalPoints', [local], [cloud], new Map());
  assert.equal(records[0].day0Done, false, 'false 不算空值，本身不会被补齐');
  assert.equal(records[0].nextDue, NOW);
});

t('毕业（nextDue=null）+ 清空标记 → 云端旧排期不回填', () => {
  const local = { problemId: 'p4', round: 4, nextDue: null, updatedAt: NOW, clearedFields: { nextDue: NOW } };
  const cloud = { problemId: 'p4', round: 3, nextDue: NOW + 86400000, updatedAt: NOW - 10000 };
  const { records } = mergeStore('reviews', [local], [cloud], new Map());
  assert.equal(records[0].nextDue, null);
});

t('无清空标记时，旧值补齐规则保持不变（回归）', () => {
  const local = { id: 'p5', ocrText: '', updatedAt: 200 };
  const cloud = { id: 'p5', ocrText: '重要原文', updatedAt: 100 };
  const { records } = mergeStore('problems', [local], [cloud], new Map());
  assert.equal(records[0].ocrText, '重要原文');
});

t('对方数据更新时仍以更新者为准（不吞用户新内容）', () => {
  const local = { problemId: 'p6', mistakes: [], updatedAt: NOW, clearedFields: { mistakes: NOW } };
  const cloudNewer = { problemId: 'p6', mistakes: [{ qid: 'new' }], updatedAt: NOW + 5000 };
  const { records } = mergeStore('progress', [local], [cloudNewer], new Map());
  assert.equal(records[0].mistakes.length, 1, '另一台设备后来重新作答的内容必须保留');
});

console.log('\n[3] 双端全流程模拟（Pull-Merge → Push）');

t('设备 A 重置错因 → 上传 → 设备 B 拉取后错因被清空，不再回弹', () => {
  let phoneA = [{ problemId: 'q1', mistakes: [{ qid: 'a', errorType: '审题失误' }], selected: ['A'], updatedAt: NOW - 20000 }];
  let phoneB = JSON.parse(JSON.stringify(phoneA));
  let cloud = JSON.parse(JSON.stringify(phoneA));

  // A 重置并上传
  phoneA = [withClearedFields({ problemId: 'q1', mistakes: [], selected: [], updatedAt: NOW }, ['mistakes', 'selected'], NOW)];
  cloud = mergeStore('progress', phoneA, cloud, new Map()).records;
  assert.deepEqual(cloud[0].mistakes, [], '上传包里的错因必须已清空');

  // B 拉取合并（B 本地还留着旧错因）
  phoneB = mergeStore('progress', phoneB, cloud, new Map()).records;
  assert.deepEqual(phoneB[0].mistakes, [], 'B 拉取后不得被自己的旧值回弹');
  assert.deepEqual(phoneB[0].selected, []);

  // B 再上传，A 再拉取 —— 依然为空
  cloud = mergeStore('progress', phoneB, cloud, new Map()).records;
  phoneA = mergeStore('progress', phoneA, cloud, new Map()).records;
  assert.deepEqual(phoneA[0].mistakes, []);
});

t('设备 A 撤销打卡 → 上传 → 设备 B 拉取后轮次不被顶回', () => {
  const revA = { problemId: 'r1', round: 2, nextDue: NOW + 86400000, history: [{ round: 2, at: 1, result: 'pass' }], updatedAt: NOW };
  let phoneB = [JSON.parse(JSON.stringify(revA))];
  const undone = withClearedFields(
    { problemId: 'r1', round: 1, nextDue: NOW, history: [], updatedAt: NOW + 1000 },
    ['history'],
    NOW + 1000
  );
  let cloud = mergeStore('reviews', [undone], [revA], new Map()).records;
  phoneB = mergeStore('reviews', phoneB, cloud, new Map()).records;
  assert.equal(phoneB[0].round, 1, '已撤销的轮次不得被旧状态顶回');
  assert.deepEqual(phoneB[0].history, []);
});

console.log('\n[4] 红线：并集不丢题、墓碑仍是唯一删除源');

t('清空标记不删除任何记录，按 ID 并集保持完整', () => {
  const local = [
    withClearedFields({ id: 'L1', mistakes: [], updatedAt: NOW }, ['mistakes'], NOW),
    { id: 'L2', updatedAt: NOW },
  ];
  const remote = [{ id: 'R1', updatedAt: NOW }, { id: 'L1', mistakes: [{ qid: 'x' }], updatedAt: NOW - 5000 }];
  const out = mergeRecordsNoOverwrite(local, remote, null, 'id', 'problems');
  assert.deepEqual(out.map((r) => r.id).sort(), ['L1', 'L2', 'R1']);
});

t('墓碑语义不受影响：命中墓碑的记录仍被过滤', () => {
  const tombs = normalizeTombstones([{ id: tombKey('problems', 'gone'), deletedAt: 1 }]);
  const { records } = mergeStore('problems', [{ id: 'gone' }, { id: 'stay' }], [], tombs);
  assert.deepEqual(records.map((r) => r.id), ['stay']);
});

t('储备题库（bookPackages）合并不受清空标记影响', () => {
  const local = [{ id: 'mdbook-full-phy-jingdian', questionMeta: { '001': { images: [{ src: 'assets/bank/images/a.webp' }] } }, updatedAt: NOW }];
  const remote = [{ id: 'mdbook-full-math-daoshu', questionMeta: {}, updatedAt: NOW }];
  const { records } = mergeStore('bookPackages', local, remote, new Map());
  assert.equal(records.length, 2);
  assert.equal(records.find((r) => r.id === 'mdbook-full-phy-jingdian').questionMeta['001'].images[0].src, 'assets/bank/images/a.webp');
});

t('mergeOneRecord 合并后时间戳取两端较大值（回归）', () => {
  const merged = mergeOneRecord({ id: 'z', updatedAt: 100 }, { id: 'z', updatedAt: 300 }, 'id');
  assert.equal(merged.updatedAt, 300);
});

console.log(`\n通过 ${pass} 项断言\n`);
