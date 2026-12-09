/**
 * 双设备防丢铁律 —— 合并引擎单元测试
 * 运行：node tests/merge-ironlaw.test.mjs
 */
import assert from 'node:assert/strict';
import {
  mergeRecordsNoOverwrite,
  mergeStore,
  mergeTombstones,
  normalizeTombstones,
  serializeTombstones,
  tombKey,
  mergeEbooks,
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

console.log('\n[1] 只增不减：并集合并');
t('本地有、云端无 → 保留', () => {
  const r = mergeRecordsNoOverwrite([{ id: 'a', title: '本地题' }], []);
  assert.equal(r.length, 1);
  assert.equal(r[0].title, '本地题');
});
t('云端有、本地无 → 合并进来（绝不被本地缺失而删）', () => {
  const r = mergeRecordsNoOverwrite([], [{ id: 'b', title: '云端题' }]);
  assert.equal(r.length, 1);
  assert.equal(r[0].title, '云端题');
});
t('两端不同 ID → 完整并集', () => {
  const r = mergeRecordsNoOverwrite([{ id: 'a' }], [{ id: 'b' }]);
  assert.deepEqual(r.map((x) => x.id).sort(), ['a', 'b']);
});
t('空列表不产生幽灵数据', () => {
  assert.equal(mergeRecordsNoOverwrite([], []).length, 0);
  assert.equal(mergeRecordsNoOverwrite(null, undefined).length, 0);
});

console.log('\n[2] 冲突保留较新 + 补齐非空字段');
t('同 ID 保留 updatedAt 较新者', () => {
  const r = mergeRecordsNoOverwrite(
    [{ id: 'a', title: '旧', updatedAt: 100 }],
    [{ id: 'a', title: '新', updatedAt: 200 }]
  );
  assert.equal(r[0].title, '新');
});
t('本地较新时保留本地', () => {
  const r = mergeRecordsNoOverwrite(
    [{ id: 'a', title: '本地新', updatedAt: 300 }],
    [{ id: 'a', title: '云端旧', updatedAt: 100 }]
  );
  assert.equal(r[0].title, '本地新');
});
t('较新版本字段为空 → 用较旧版本非空值补齐', () => {
  const r = mergeRecordsNoOverwrite(
    [{ id: 'a', title: '旧标题', ocrText: '重要原文', updatedAt: 100 }],
    [{ id: 'a', title: '新标题', ocrText: '', updatedAt: 200 }]
  );
  assert.equal(r[0].title, '新标题', '较新者标题应保留');
  assert.equal(r[0].ocrText, '重要原文', '空字段应由旧版补齐，不丢用户内容');
});
t('较新版本字段非空 → 不被旧值覆盖', () => {
  const r = mergeRecordsNoOverwrite(
    [{ id: 'a', ocrText: '旧原文', updatedAt: 100 }],
    [{ id: 'a', ocrText: '新原文', updatedAt: 200 }]
  );
  assert.equal(r[0].ocrText, '新原文');
});
t('合并后时间戳取两端较大值', () => {
  const r = mergeRecordsNoOverwrite(
    [{ id: 'a', updatedAt: 100 }],
    [{ id: 'a', updatedAt: 200 }]
  );
  assert.equal(r[0].updatedAt, 200);
});
t('progress/review 表按 problemId 主键合并', () => {
  const { records } = mergeStore('progress',
    [{ problemId: 'p1', mistakes: [1], updatedAt: 10 }],
    [{ problemId: 'p2', mistakes: [2], updatedAt: 20 }],
    new Map()
  );
  assert.equal(records.length, 2);
});

console.log('\n[3] 墓碑是唯一删除源');
t('未进墓碑的记录永不被过滤', () => {
  const r = mergeRecordsNoOverwrite([{ id: 'a' }], [], []);
  assert.equal(r.length, 1, '另一端缺失绝不等于删除');
});
t('命中墓碑的记录被过滤', () => {
  const tombs = normalizeTombstones([{ id: tombKey('problems', 'a'), deletedAt: 1 }]);
  const { records, stats } = mergeStore('problems', [{ id: 'a' }, { id: 'b' }], [], tombs);
  assert.deepEqual(records.map((r) => r.id), ['b']);
  assert.equal(stats.tombstoned, 1);
});
t('云端带来已被本地墓碑的记录 → 不复活', () => {
  const tombs = normalizeTombstones([{ id: tombKey('problems', 'ghost'), deletedAt: 1 }]);
  const { records } = mergeStore('problems', [], [{ id: 'ghost', title: '幽灵题' }], tombs);
  assert.equal(records.length, 0, '已删除的题不能被云端合并回来');
});
t('题目被墓碑 → 其卡片/进度/复习级联过滤', () => {
  const tombs = normalizeTombstones([{ id: tombKey('problems', 'p1'), deletedAt: 1 }]);
  for (const store of ['cards', 'progress', 'reviews', 'images']) {
    const { records } = mergeStore(store, [{ id: 'c1', problemId: 'p1' }, { id: 'c2', problemId: 'p2' }], [], tombs);
    assert.equal(records.length, 1, `${store} 应级联过滤掉 p1 的子记录`);
    assert.equal(records[0].problemId, 'p2');
  }
});
t('不同表同 ID 墓碑互不误伤', () => {
  const tombs = normalizeTombstones([{ id: tombKey('cards', 'x'), deletedAt: 1 }]);
  const { records } = mergeStore('problems', [{ id: 'x', title: '题目仍在' }], [], tombs);
  assert.equal(records.length, 1, 'cards 的墓碑不应删掉 problems 的同 ID 记录');
});

console.log('\n[4] 墓碑合并只增不减');
t('双方墓碑取并集', () => {
  const m = mergeTombstones(
    [{ id: 'problems:a', deletedAt: 100 }],
    [{ id: 'problems:b', deletedAt: 200 }]
  );
  assert.equal(m.size, 2);
});
t('同一 key 保留最早删除时间', () => {
  const m = mergeTombstones([{ id: 'problems:a', deletedAt: 300 }], [{ id: 'problems:a', deletedAt: 100 }]);
  assert.equal(m.get('problems:a'), 100);
});
t('墓碑不会被合并操作丢失', () => {
  const m = mergeTombstones([{ id: 'problems:a' }], []);
  assert.equal(m.size, 1);
  assert.equal(serializeTombstones(m).length, 1);
});

console.log('\n[5] 电子书并集');
t('电子书按 id 并集且不复活墓碑项', () => {
  const tombs = normalizeTombstones([{ id: tombKey('ebooks', 'e2'), deletedAt: 1 }]);
  const out = mergeEbooks([{ id: 'e1', title: '本地书' }], [{ id: 'e2', title: '已删书' }, { id: 'e3', title: '云端书' }], tombs);
  assert.deepEqual(out.map((b) => b.id).sort(), ['e1', 'e3']);
});

console.log('\n[6] 模拟双手机互顶场景（回归验证）');
t('手机A新增题 + 手机B新增题 → 双向同步后双方都在', () => {
  const tombs = new Map();
  // 手机 A 本地
  let phoneA = [{ id: 'A1', title: 'A的题', updatedAt: 100 }];
  // 手机 B 本地（只有 B1）
  let phoneB = [{ id: 'B1', title: 'B的题', updatedAt: 100 }];

  // A 上传 → 云端 = A
  let cloud = phoneA;
  // B 先 Pull-Merge（并集）再 Push
  phoneB = mergeStore('problems', phoneB, cloud, tombs).records;
  cloud = phoneB;
  assert.deepEqual(phoneB.map((r) => r.id).sort(), ['A1', 'B1'], 'B 拉取后应含 A 的题');

  // A 再 Pull-Merge
  phoneA = mergeStore('problems', phoneA, cloud, tombs).records;
  assert.deepEqual(phoneA.map((r) => r.id).sort(), ['A1', 'B1'], 'A 拉取后应含 B 的题，且 A1 未丢');
});
t('旧标签页推本地缓存不再顶掉对方（先 Pull 后 Push）', () => {
  const tombs = new Map();
  const staleTabLocal = [{ id: 'A1', updatedAt: 100 }];
  const cloud = [{ id: 'A1', updatedAt: 100 }, { id: 'B1', title: 'B的题', updatedAt: 200 }];
  // 安全 Push：先合并云端
  const merged = mergeStore('problems', staleTabLocal, cloud, tombs).records;
  const uploaded = merged;
  assert.ok(uploaded.some((r) => r.id === 'B1'), '上传包必须包含云端已有记录，不能顶掉');
});

console.log(`\n通过 ${pass} 项断言\n`);
