/**
 * 「撤销上次打卡」单元测试（4 轮复习 / 当天快刷 / 当天认知卡）
 * 运行：node tests/review-undo.test.mjs
 *
 * 覆盖：
 * 1. 快照纯函数：只存最小恢复集、还原后清空快照、打卡新增字段可被移除；
 * 2. 撤销「当天快刷」：退回待刷列表 + 回滚 4 轮入队 + 篇目 todayDrilled 重算；
 * 3. 撤销「4 轮复习」：round 与 nextDue 精准恢复（含毕业回退）；
 * 4. 撤销「当天认知卡」；
 * 5. 同一份快照只能撤销一次（杜绝无限回滚）；
 * 6. 防回弹：与云端旧状态合并后已撤销的打卡不复活。
 */
import assert from 'node:assert/strict';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const { db } = await import('../src/core/db.js');
const { passRound, resetRound, markTodayChecked, startOfDay, DAY } = await import('../src/core/review.js');
const { passPoint, failPoint, syncPassageDay0Flag } = await import('../src/core/classical.js');
const { undoLastCheckin, buildUndoRecord } = await import('../src/core/review-undo.js');
const { buildSnapshot, applySnapshot, hasSnapshot, SNAPSHOT_KEY } = await import('../src/core/review-snapshot.js');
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

const NOW = 1_700_000_000_000;
const TODAY = startOfDay(NOW);

console.log('\n[1] 快照纯函数');

await t('快照只存最小恢复集，不复制整条 history', async () => {
  const rev = {
    problemId: 'p',
    round: 1,
    totalRounds: 4,
    nextDue: TODAY + DAY,
    todayChecked: false,
    r2Failed: false,
    skippedRounds: [],
    history: [{ round: 1, at: 1, result: 'pass' }, { round: 2, at: 2, result: 'pass' }],
  };
  const snap = buildSnapshot(rev, 'round-pass', NOW);
  assert.equal(snap.round, 1);
  assert.equal(snap.nextDue, TODAY + DAY);
  assert.equal(snap.todayChecked, false);
  assert.equal(snap.historyLen, 2);
  assert.deepEqual(snap.lastHistory, { round: 2, at: 2, result: 'pass' });
  assert.equal(snap.history, undefined, '快照里不得带整条 history（避免 JSON 膨胀）');
});

await t('按快照还原并清空快照', async () => {
  const before = { problemId: 'p', round: 1, nextDue: TODAY + DAY, todayChecked: false, history: [{ round: 1, at: 1, result: 'pass' }] };
  const snap = buildSnapshot(before, 'round-pass', NOW);
  const after = { ...before, round: 2, nextDue: TODAY + 3 * DAY, history: [...before.history, { round: 2, at: 2, result: 'pass' }], [SNAPSHOT_KEY]: snap };
  const restored = applySnapshot(after, snap);
  assert.equal(restored.round, 1);
  assert.equal(restored.nextDue, TODAY + DAY);
  assert.equal(restored.history.length, 1, 'history 必须截断回打卡前');
  assert.equal(restored[SNAPSHOT_KEY], undefined, '还原后快照必须清空');
});

await t('打卡时新增的字段，撤销时被移除而不是写成 null', async () => {
  const before = { problemId: 'p', round: 1, nextDue: TODAY + DAY, history: [] };
  const snap = buildSnapshot(before, 'round-pass', NOW);
  assert.ok(snap.absent.includes('skippedRounds'));
  const after = { ...before, round: 3, skippedRounds: [2], history: [{ round: 3, at: 2, result: 'pass_jump4' }], [SNAPSHOT_KEY]: snap };
  const restored = applySnapshot(after, snap);
  assert.equal('skippedRounds' in restored, false, '打卡前不存在的字段应被移除');
  assert.equal(restored.round, 1);
});

await t('无快照的记录不可撤销', async () => {
  assert.equal(hasSnapshot({ round: 1 }), false);
  assert.equal(buildUndoRecord({ round: 1 }, NOW), null);
});

console.log('\n[2] 撤销「当天快刷」（语文文言文考点）');

await t('撤销后退回当天待快刷，并回滚 4 轮入队 + 篇目标记', async () => {
  const passageId = 'cl-test-1';
  const ptId = `${passageId}-pt-1`;
  await db.put('passages', { id: passageId, title: '廉颇蔺相如列传', pointIds: [ptId], todayDrilled: false, todayDrilledAt: null, createdAt: NOW });
  await db.put('classicalPoints', {
    id: ptId,
    passageId,
    passageTitle: '廉颇蔺相如列传',
    category: 'shici',
    term: '负',
    sentence: '臣诚恐见欺于王而负赵',
    meaning: '辜负',
    day0Done: false,
    round: 0,
    totalRounds: 4,
    startAt: NOW,
    nextDue: TODAY,
    r2Failed: false,
    skippedRounds: [],
    history: [],
    isReserve: false,
    inReview: true,
    reviewStatus: 'active',
  });

  const res = await passPoint(ptId, NOW);
  assert.equal(res.completedDay0, true, '应走当天快刷分支');
  const afterPass = await db.get('classicalPoints', ptId);
  assert.equal(afterPass.day0Done, true);
  assert.ok(afterPass.nextDue >= TODAY + DAY, '快刷过关后应排入第 1 天');
  assert.ok(hasSnapshot(afterPass), '打卡必须留存快照');
  assert.equal((await db.get('passages', passageId)).todayDrilled, true, '篇目应标记为当天已快刷');

  const undo = await undoLastCheckin('classical', ptId, NOW + 1000);
  assert.equal(undo.ok, true);
  assert.equal(undo.kind, 'day0-pass');

  const restored = await db.get('classicalPoints', ptId);
  assert.equal(restored.day0Done, false, '必须退回当天待快刷');
  assert.equal(restored.round, 0);
  assert.equal(restored.nextDue, TODAY, 'nextDue 必须精准恢复');
  assert.equal(restored.history.length, 0, 'history 必须回滚');
  assert.equal(hasSnapshot(restored), false, '撤销后快照必须清空');
  assert.equal(restored.inReview, true);
  assert.equal((await db.get('passages', passageId)).todayDrilled, false, '篇目标记必须重算');

  const again = await undoLastCheckin('classical', ptId, NOW + 2000);
  assert.equal(again.ok, false, '同一份快照只能撤销一次');
  assert.equal(again.reason, 'no-snapshot');
});

await t('撤销「答错了」打卡：r2Failed 与 history 回滚', async () => {
  const passageId = 'cl-test-2';
  const ptId = `${passageId}-pt-1`;
  await db.put('passages', { id: passageId, title: '测试篇', pointIds: [ptId], todayDrilled: true, createdAt: NOW });
  await db.put('classicalPoints', {
    id: ptId,
    passageId,
    term: '见',
    sentence: '见欺于王',
    meaning: '被',
    day0Done: true,
    round: 1,
    totalRounds: 4,
    startAt: NOW - 3 * DAY,
    nextDue: TODAY,
    r2Failed: false,
    skippedRounds: [],
    history: [{ stage: 'day0', at: NOW - 3 * DAY, result: 'pass' }],
    isReserve: false,
  });

  const res = await failPoint(ptId, NOW);
  assert.equal(res.markedDay3Fail, true);
  assert.equal((await db.get('classicalPoints', ptId)).r2Failed, true);

  const undo = await undoLastCheckin('classical', ptId, NOW + 500);
  assert.equal(undo.ok, true);
  const restored = await db.get('classicalPoints', ptId);
  assert.equal(restored.r2Failed, false, '第 3 天做错标记必须撤销');
  assert.equal(restored.history.length, 1);
  assert.equal(restored.round, 1);
});

console.log('\n[3] 撤销「4 轮复习」（物理 / 数学等题目）');

await t('passRound 后撤销：round 与 nextDue 精准恢复', async () => {
  const pid = 'PR-1';
  const originalNextDue = TODAY + 2 * DAY;
  await db.put('reviews', {
    problemId: pid,
    round: 1,
    totalRounds: 4,
    nextDue: originalNextDue,
    startAt: TODAY - 3 * DAY,
    todayChecked: true,
    todayCheckedAt: NOW - 3 * DAY,
    r2Failed: false,
    skippedRounds: [],
    history: [{ round: 1, at: NOW - 3 * DAY, result: 'pass' }],
    isReserve: false,
  });

  const next = await passRound(pid, NOW);
  assert.equal(next.round, 3, '第 3 天一次做对应直跳第 4 轮');
  assert.equal(next.jumpedToFinal, true);
  const afterPass = await db.get('reviews', pid);
  assert.deepEqual(afterPass.skippedRounds, [2]);
  assert.equal(afterPass.history.length, 2);

  const undo = await undoLastCheckin('problem', pid, NOW + 1000);
  assert.equal(undo.ok, true);
  const restored = await db.get('reviews', pid);
  assert.equal(restored.round, 1, 'round 必须精准恢复');
  assert.equal(restored.nextDue, originalNextDue, 'nextDue 必须精准恢复');
  assert.deepEqual(restored.skippedRounds, [], '跳轮标记必须回滚');
  assert.equal(restored.history.length, 1, 'history 必须回滚');
  assert.equal(hasSnapshot(restored), false);
  assert.equal(restored.inReview, true);
  assert.equal(restored.reviewStatus, 'active');
});

await t('resetRound（卡壳重置本轮）后撤销：nextDue 与 r2Failed 恢复', async () => {
  const pid = 'PR-2';
  const originalNextDue = TODAY + DAY;
  await db.put('reviews', {
    problemId: pid,
    round: 2,
    totalRounds: 4,
    nextDue: originalNextDue,
    startAt: TODAY - 7 * DAY,
    todayChecked: true,
    r2Failed: false,
    skippedRounds: [],
    history: [],
    isReserve: false,
  });

  await resetRound(pid, NOW);
  const afterReset = await db.get('reviews', pid);
  assert.equal(afterReset.nextDue, TODAY + DAY, '重置本轮应排到明天');
  assert.equal(afterReset.history.at(-1).result, 'reset');

  const undo = await undoLastCheckin('problem', pid, NOW + 1000);
  assert.equal(undo.ok, true);
  const restored = await db.get('reviews', pid);
  assert.equal(restored.round, 2);
  assert.equal(restored.nextDue, originalNextDue);
  assert.equal(restored.history.length, 0, '「做错」日志必须撤销，屡错雷达不再重复计数');
});

await t('毕业（nextDue=null）后撤销：回到未毕业状态', async () => {
  const pid = 'PR-3';
  await db.put('reviews', {
    problemId: pid,
    round: 3,
    totalRounds: 4,
    nextDue: TODAY + DAY,
    startAt: TODAY - 15 * DAY,
    todayChecked: true,
    r2Failed: true,
    skippedRounds: [],
    history: [],
    isReserve: false,
  });

  const next = await passRound(pid, NOW);
  assert.equal(next.round, 4);
  const graduated = await db.get('reviews', pid);
  assert.equal(graduated.nextDue, null);
  assert.equal(graduated.reviewStatus, 'graduated');

  const undo = await undoLastCheckin('problem', pid, NOW + 1000);
  assert.equal(undo.ok, true);
  const restored = await db.get('reviews', pid);
  assert.equal(restored.round, 3);
  assert.equal(restored.nextDue, TODAY + DAY, '毕业撤销后必须恢复原排期');
  assert.equal(restored.inReview, true);
  assert.equal(restored.reviewStatus, 'active', '撤销毕业后不得仍显示已过关');
});

await t('撤销「当天认知卡」打卡', async () => {
  const pid = 'PR-4';
  await db.put('reviews', {
    problemId: pid,
    round: 0,
    totalRounds: 4,
    nextDue: TODAY + DAY,
    startAt: NOW,
    todayChecked: false,
    r2Failed: false,
    skippedRounds: [],
    history: [],
    isReserve: false,
  });

  await markTodayChecked(pid, NOW);
  const checked = await db.get('reviews', pid);
  assert.equal(checked.todayChecked, true);
  assert.equal(checked.todayCheckedAt, NOW);

  const undo = await undoLastCheckin('problem', pid, NOW + 1000);
  assert.equal(undo.ok, true);
  const restored = await db.get('reviews', pid);
  assert.equal(restored.todayChecked, false);
  assert.equal('todayCheckedAt' in restored, false, '打卡前不存在的字段，撤销后必须移除');
  assert.equal(restored.clearedFields.todayCheckedAt, NOW + 1000, '被移除的字段也要打清空标记，防止云端旧值补回');
});

await t('记录不存在 / 无快照时安全返回', async () => {
  assert.deepEqual(
    await undoLastCheckin('problem', 'NO-SUCH', NOW),
    { ok: false, reason: 'not-found', store: 'reviews' }
  );
  await db.put('reviews', { problemId: 'PR-5', round: 0, totalRounds: 4, nextDue: TODAY, history: [] });
  const res = await undoLastCheckin('problem', 'PR-5', NOW);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'no-snapshot');
});

console.log('\n[4] 防回弹：云端旧状态不会复活已撤销的打卡');

await t('本地已撤销（round 2→1）+ 云端仍是 round 2 → 合并后保持 1', async () => {
  const pid = 'PR-6';
  await db.put('reviews', {
    problemId: pid,
    round: 1,
    totalRounds: 4,
    nextDue: TODAY + DAY,
    startAt: TODAY - 3 * DAY,
    todayChecked: true,
    r2Failed: false,
    skippedRounds: [],
    history: [{ round: 1, at: NOW - 3 * DAY, result: 'pass' }],
    isReserve: false,
    updatedAt: NOW - 3 * DAY,
  });
  await passRound(pid, NOW);
  await undoLastCheckin('problem', pid, NOW + 1000);
  const local = await db.get('reviews', pid);

  const cloud = {
    problemId: pid,
    round: 2,
    totalRounds: 4,
    nextDue: TODAY + 3 * DAY,
    startAt: TODAY - 3 * DAY,
    todayChecked: true,
    history: [{ round: 1, at: NOW - 3 * DAY, result: 'pass' }, { round: 2, at: NOW, result: 'pass' }],
    isReserve: false,
    updatedAt: NOW - 100,
  };
  const { records } = mergeStore('reviews', [local], [cloud], new Map());
  assert.equal(records.length, 1, '按 ID 并集，绝不丢记录');
  assert.equal(records[0].round, 1, '已撤销的轮次不得被云端旧值顶回');
  assert.equal(records[0].nextDue, TODAY + DAY);
  assert.equal(records[0].history.length, 1);
  assert.equal(records[0][SNAPSHOT_KEY], undefined, '快照不得从云端补齐回来');
});

await t('本地已撤销当天快刷（day0Done=false）+ 云端 true → 保持 false', async () => {
  const ptId = 'cl-test-1-pt-1';
  const local = await db.get('classicalPoints', ptId);
  const cloud = { ...local, day0Done: true, nextDue: TODAY + DAY, updatedAt: NOW - 5000 };
  const { records } = mergeStore('classicalPoints', [local], [cloud], new Map());
  assert.equal(records[0].day0Done, false, '当天快刷不得被云端旧状态复活');
});

await t('本地 history 被撤销为空 + 云端仍有日志 → 保持为空', async () => {
  const local = { problemId: 'PR-7', round: 0, nextDue: TODAY, history: [], updatedAt: NOW, clearedFields: { history: NOW, lastReviewSnapshot: NOW } };
  const cloud = { problemId: 'PR-7', round: 0, nextDue: TODAY, history: [{ round: 1, at: 1, result: 'pass' }], updatedAt: NOW - 9000 };
  const { records } = mergeStore('reviews', [local], [cloud], new Map());
  assert.deepEqual(records[0].history, []);
});

await t('本地毕业（nextDue=null 且已标记清空）+ 云端旧排期 → 保持 null', async () => {
  const local = { problemId: 'PR-8', round: 4, totalRounds: 4, nextDue: null, updatedAt: NOW, clearedFields: { nextDue: NOW } };
  const cloud = { problemId: 'PR-8', round: 3, totalRounds: 4, nextDue: TODAY + DAY, updatedAt: NOW - 9000 };
  const { records } = mergeStore('reviews', [local], [cloud], new Map());
  assert.equal(records[0].nextDue, null);
});

await t('无清空标记时仍按原铁律补齐（回归）', async () => {
  const local = { problemId: 'PR-9', round: 1, history: [], updatedAt: 200 };
  const cloud = { problemId: 'PR-9', round: 1, history: [{ round: 1, at: 1, result: 'pass' }], updatedAt: 100 };
  const { records } = mergeStore('reviews', [local], [cloud], new Map());
  assert.equal(records[0].history.length, 1, '没有清空意图时，旧值补齐规则不变');
});

console.log(`\n通过 ${pass} 项断言\n`);
