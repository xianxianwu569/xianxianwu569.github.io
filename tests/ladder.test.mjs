/**
 * 五阶分桶与升降阶状态机 —— 单元测试
 * 验证：五阶分桶（同阶按 matchPct 降序）、跨阶难度单调、一次只出 1 题、
 *       做对升阶 / 做错本阶再练 / 手选阶梯、空阶诚实兜底、已击穿持久化。
 * 运行：node tests/ladder.test.mjs
 */
import assert from 'node:assert/strict';
import {
  LADDER_LEVELS,
  LADDER_META,
  bucketByLadder,
  createLadderState,
  remainingCount,
  totalCount,
  pickNext,
  markServed,
  advanceOnCorrect,
  nextOnWrong,
  findNextNonEmptyLevel,
  jumpToLevel,
  getLadderMeta,
  normalizeDifficulty,
  getClearedIds,
  markCleared,
  clearAllCleared,
  CLEARED_STORAGE_KEY,
} from '../src/core/ladder.js';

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

/** 造一条候选（难度 d、相似度 pct） */
const cand = (id, d, pct) => ({ item: { id, fingerprint: { difficulty: d } }, matchPct: pct });

console.log('\n[1] 元数据与难度归一');
t('共 5 阶，元数据齐全', () => {
  assert.deepEqual(LADDER_LEVELS, [1, 2, 3, 4, 5]);
  assert.equal(LADDER_META.length, 5);
  assert.equal(getLadderMeta(1).short, '一阶');
  assert.equal(getLadderMeta(5).short, '五阶');
});
t('难度缺失 / 越界 / 非数字均兜底', () => {
  assert.equal(normalizeDifficulty({}), 3);
  assert.equal(normalizeDifficulty({ fingerprint: { difficulty: 9 } }), 5);
  assert.equal(normalizeDifficulty({ fingerprint: { difficulty: 0 } }), 1);
  assert.equal(normalizeDifficulty({ fingerprint: { difficulty: 'x' } }), 3);
  assert.equal(normalizeDifficulty({ difficulty: 2 }), 2);
});

console.log('\n[2] 五阶分桶');
const ranked = [];
for (let i = 0; i < 100; i++) {
  const d = i < 5 ? 2 : i < 80 ? 3 : 4; // 复刻真实分布：2/3/4 三档，无 1 和 5
  ranked.push(cand(`q${i}`, d, 100 - i));
}

t('五阶全部非空（真实数据只有 2/3/4 三档也不空阶）', () => {
  const b = bucketByLadder(ranked);
  for (const lv of LADDER_LEVELS) assert.ok(b[lv].length > 0, `第 ${lv} 阶为空`);
});
t('题量守恒：分桶后总数不变', () => {
  const b = bucketByLadder(ranked);
  const sum = LADDER_LEVELS.reduce((s, lv) => s + b[lv].length, 0);
  assert.equal(sum, ranked.length);
});
t('每一阶内部严格按 matchPct 降序', () => {
  const b = bucketByLadder(ranked);
  for (const lv of LADDER_LEVELS) {
    for (let i = 1; i < b[lv].length; i++) {
      assert.ok(b[lv][i - 1].matchPct >= b[lv][i].matchPct, `第 ${lv} 阶顺序错误`);
    }
  }
});
t('跨阶难度单调不降（低阶不混进压轴题）', () => {
  const b = bucketByLadder(ranked);
  let prevMax = 0;
  for (const lv of LADDER_LEVELS) {
    const max = Math.max(...b[lv].map((e) => normalizeDifficulty(e.item)));
    assert.ok(max >= prevMax, `第 ${lv} 阶难度回退：${max} < ${prevMax}`);
    prevMax = max;
  }
});
t('一阶以最简单的题开头，五阶全是最高难度', () => {
  const b = bucketByLadder(ranked);
  assert.equal(normalizeDifficulty(b[1][0].item), 2);
  assert.ok(b[5].every((e) => normalizeDifficulty(e.item) === 4));
});
t('空输入返回五个空桶', () => {
  const b = bucketByLadder([]);
  for (const lv of LADDER_LEVELS) assert.equal(b[lv].length, 0);
});
t('题量少于 5 条时从一阶起逐阶铺开，靠后的阶梯为空（由诚实兜底处理）', () => {
  // size = ceil(n / 5)，n < 5 时每阶 1 题：一阶 1 题、二阶 1 题，三～五阶为空
  const b = bucketByLadder([cand('a', 3, 90), cand('b', 3, 80)]);
  assert.equal(b[1].length, 1);
  assert.equal(b[2].length, 1);
  assert.equal(b[3].length, 0);
  assert.equal(b[5].length, 0);
  // 匹配度高的题仍在更低的阶梯
  assert.equal(b[1][0].item.id, 'a');
});
t('单条候选只落在一阶', () => {
  const b = bucketByLadder([cand('only', 3, 90)]);
  assert.equal(b[1].length, 1);
  assert.equal(b[2].length, 0);
});

console.log('\n[3] 一次只出 1 题');
const buckets = bucketByLadder(ranked);
let state = createLadderState({ buckets, startLevel: 1 });

t('默认从一阶开始', () => {
  assert.equal(state.level, 1);
});
t('pickNext 只返回 1 题，且是该阶 matchPct 最高的未做题', () => {
  const e = pickNext(state, 1);
  assert.ok(e && e.item);
  assert.equal(e.matchPct, buckets[1][0].matchPct);
});
t('markServed 后同阶不会再出同一题', () => {
  const first = pickNext(state, 1);
  const s2 = markServed(state, first.item.id);
  const second = pickNext(s2, 1);
  assert.notEqual(second.item.id, first.item.id);
});
t('已击穿的题不再出现', () => {
  const first = pickNext(state, 1);
  const res = advanceOnCorrect(state, first.item.id);
  assert.equal(pickNext(res.state, res.state.level)?.item.id !== first.item.id, true);
});
t('remainingCount 不含已击穿与本会话已出', () => {
  const before = remainingCount(state, 1);
  const first = pickNext(state, 1);
  const s2 = markServed(state, first.item.id);
  assert.equal(remainingCount(s2, 1), before - 1);
  const s3 = advanceOnCorrect(s2, first.item.id);
  assert.equal(remainingCount(s3.state, 1), before - 1);
});
t('totalCount 不含已击穿但含本会话已出', () => {
  const before = totalCount(state, 1);
  const first = pickNext(state, 1);
  const s2 = markServed(state, first.item.id);
  assert.equal(totalCount(s2, 1), before);
  const s3 = advanceOnCorrect(s2, first.item.id);
  assert.equal(totalCount(s3.state, 1), before - 1);
});

console.log('\n[4] 做对升阶 / 做错本阶再练');
t('做对 → 标记已击穿并晋升到下一阶', () => {
  const s = createLadderState({ buckets, startLevel: 1 });
  const first = pickNext(s, 1);
  const res = advanceOnCorrect(s, first.item.id);
  assert.equal(res.state.level, 2);
  assert.equal(res.allCleared, false);
  assert.ok(res.state.cleared.has(first.item.id));
});
t('做错 → 留在当前阶梯并抽出下一道未做题', () => {
  const s = createLadderState({ buckets, startLevel: 1 });
  const first = pickNext(s, 1);
  const res = nextOnWrong(s, first.item.id);
  assert.equal(res.state.level, 1);
  assert.ok(res.next && res.next.item.id !== first.item.id);
  assert.equal(res.exhausted, false);
  // 做错的题未被标记为已击穿
  assert.equal(res.state.cleared.has(first.item.id), false);
});
t('做错且本阶已无未做题 → exhausted=true（触发诚实兜底）', () => {
  const tiny = bucketByLadder([cand('only', 3, 90)]);
  const s = createLadderState({ buckets: tiny, startLevel: 1 });
  const res = nextOnWrong(s, 'only');
  assert.equal(res.exhausted, true);
  assert.equal(res.next, null);
});
t('第五阶做对 → reachedTop 且不越界', () => {
  const s = createLadderState({ buckets, startLevel: 5 });
  const first = pickNext(s, 5);
  const res = advanceOnCorrect(s, first.item.id);
  assert.equal(res.reachedTop, true);
  assert.ok(res.state.level <= 5);
});
t('全部击穿 → allCleared=true（提示五阶全部通关）', () => {
  const tiny = bucketByLadder([cand('a', 3, 90), cand('b', 3, 80)]);
  let s = createLadderState({ buckets: tiny, startLevel: 1 });
  const r1 = advanceOnCorrect(s, 'a');
  const r2 = advanceOnCorrect(r1.state, 'b');
  assert.equal(r2.allCleared, true);
  assert.equal(r2.state.finished, true);
});
t('下一阶为空时顺延到最近的有题阶梯', () => {
  const b = bucketByLadder(ranked);
  b[2] = []; // 人为掏空二阶
  const s = createLadderState({ buckets: b, startLevel: 1 });
  const res = advanceOnCorrect(s, pickNext(s, 1).item.id);
  assert.equal(res.state.level, 3);
});

console.log('\n[5] 手选阶梯与空阶兜底');
t('可手动跳转到任意阶梯', () => {
  const s = createLadderState({ buckets, startLevel: 1 });
  for (const lv of LADDER_LEVELS) {
    const res = jumpToLevel(s, lv);
    assert.equal(res.ok, true);
    assert.equal(res.state.level, lv);
  }
});
t('非法阶梯跳转被拒绝且状态不变', () => {
  const s = createLadderState({ buckets, startLevel: 1 });
  const res = jumpToLevel(s, 9);
  assert.equal(res.ok, false);
  assert.equal(res.state.level, 1);
});
t('findNextNonEmptyLevel 跳过空阶', () => {
  const b = bucketByLadder(ranked);
  b[2] = [];
  b[3] = [];
  const s = createLadderState({ buckets: b, startLevel: 1 });
  assert.equal(findNextNonEmptyLevel(s, 2), 4);
});
t('后面全空时返回 null（不拿无关题硬凑）', () => {
  const b = bucketByLadder([cand('a', 3, 90)]);
  const s = createLadderState({ buckets: b, startLevel: 1 });
  assert.equal(findNextNonEmptyLevel(s, 2), null);
});
t('空阶时 pickNext 返回 null', () => {
  const s = createLadderState({ buckets: { 1: [], 2: [], 3: [], 4: [], 5: [] }, startLevel: 1 });
  assert.equal(pickNext(s, 1), null);
  assert.equal(remainingCount(s, 1), 0);
});

console.log('\n[6] 已击穿持久化（仅 localStorage，不写数据库）');
t('存储键与三阶讲义的 siyan_pp_passed_v1 相互独立', () => {
  assert.equal(CLEARED_STORAGE_KEY, 'siyan_ladder_cleared_v1');
  assert.notEqual(CLEARED_STORAGE_KEY, 'siyan_pp_passed_v1');
});
t('无 localStorage 环境下读写均不抛错', () => {
  assert.equal(getClearedIds().size, 0);
  assert.doesNotThrow(() => markCleared('x', true));
  assert.doesNotThrow(() => clearAllCleared());
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 27) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
