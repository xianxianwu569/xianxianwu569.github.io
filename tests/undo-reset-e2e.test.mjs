/**
 * 「重置与撤销」端到端回归测试（用户实测反馈的 4 个失效场景）
 * 运行：node tests/undo-reset-e2e.test.mjs
 *
 * 覆盖：
 * ① 当天快刷毕业进 4 轮后再撤销 → 退回「当天快刷」待刷队列并撤出 4 轮队列；
 * ② 4 轮复习打卡后撤销 → round / nextDue 精准恢复；
 * ③ 重置错题 → 字段清空、题干/配图/指纹保留，且可写入新答案与新错因；
 * ④ 撤销 / 重置后与云端旧数据合并 → 不回弹（含云端缺时间戳的老记录）。
 */
import assert from 'node:assert/strict';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const { db } = await import('../src/core/db.js');
const { bus } = await import('../src/core/bus.js');
const { passRound } = await import('../src/core/review.js');
const { passPoint } = await import('../src/core/classical.js');
const { undoLastCheckin } = await import('../src/core/review-undo.js');
const { resetAnswerAndMistakes } = await import('../src/core/answer-reset.js');
const { mergeStore, REVIEW_TS_KEY, ANSWER_RESET_TS_KEY } = await import('../src/core/merge.js');
const { hasSnapshot } = await import('../src/core/review-snapshot.js');
const { startOfDay, DAY } = await import('../src/core/review.js');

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

console.log('\n[①] 当天快刷毕业 → 4 轮复习 → 撤销退回当天快刷');

await t('快照完整记录毕业前状态，撤销后立刻回到待刷列表且撤出 4 轮队列', async () => {
  const passageId = 'e2e-passage-1';
  const ptId = `${passageId}-pt-1`;
  await db.put('passages', {
    id: passageId,
    title: '廉颇蔺相如列传',
    pointIds: [ptId],
    todayDrilled: false,
    createdAt: NOW,
  });
  await db.put('classicalPoints', {
    id: ptId,
    passageId,
    term: '负',
    sentence: '臣诚恐见欺于王而负赵',
    day0Done: false,
    round: 0,
    totalRounds: 4,
    nextDue: TODAY,
    history: [],
    isReserve: false,
    inReview: false,
    reviewStatus: 'not_enrolled',
    updatedAt: NOW - 1000,
  });

  // 毕业打卡：当天快刷 → 正式进入 4 轮复习
  const graduated = await passPoint(ptId, NOW);
  assert.equal(graduated.completedDay0, true);
  const afterGrad = await db.get('classicalPoints', ptId);
  assert.equal(afterGrad.day0Done, true);
  assert.equal(afterGrad.inReview, true, '毕业后应进入 4 轮队列');
  assert.ok(afterGrad.nextDue >= TODAY + DAY);
  const snap = afterGrad.lastReviewSnapshot;
  assert.ok(snap, '毕业前必须留存快照');
  assert.equal(snap.day0Done, false, '快照要记录「尚未完成快刷」');
  assert.equal(snap.inReview, false, '快照要记录「未进入 4 轮队列」');
  assert.equal(snap.reviewStatus, 'not_enrolled');
  assert.equal(snap.round, 0);
  assert.equal(snap.nextDue, TODAY);
  assert.equal((await db.get('passages', passageId)).todayDrilled, true);

  // 云端已收到「毕业后」的旧数据（模拟误刷已同步）
  const cloudGraduated = JSON.parse(JSON.stringify(afterGrad));

  let event = null;
  const off = bus.on('review:changed', (p) => { event = p; });
  const undo = await undoLastCheckin('classical', ptId, NOW + 1000);
  off();
  assert.equal(undo.ok, true);
  assert.equal(undo.kind, 'day0-pass');
  assert.ok(event && event.id === ptId, '撤销必须广播以便视图重绘');

  const back = await db.get('classicalPoints', ptId);
  assert.equal(back.day0Done, false, '必须退回当天快刷待刷状态');
  assert.equal(back.inReview, false, '必须从 4 轮复习队列撤出');
  assert.equal(back.reviewStatus, 'not_enrolled');
  assert.equal(back.round, 0);
  assert.equal(back.nextDue, TODAY, 'nextDue 精准恢复');
  assert.equal(back.history.length, 0);
  assert.equal(hasSnapshot(back), false, '撤销后快照清空');
  assert.equal((await db.get('passages', passageId)).todayDrilled, false, '篇目退回待刷');

  // 与云端「毕业后」状态合并，不能回弹
  const merged = mergeStore('classicalPoints', [back], [cloudGraduated], null).records[0];
  assert.equal(merged.day0Done, false, '云端旧打卡不得复活');
  assert.equal(merged.inReview, false);
  assert.equal(merged.nextDue, TODAY);
  assert.equal(hasSnapshot(merged), false);
  assert.ok(Number.isFinite(merged[REVIEW_TS_KEY]), '撤销时间戳必须随合并传播');
});

console.log('\n[②] 4 轮复习打卡 → 撤销回原轮次与原到期时间');

await t('round / nextDue 精准恢复，并广播重绘', async () => {
  const pid = 'e2e-problem-2';
  const originalDue = TODAY + DAY;
  await db.put('problems', { id: pid, title: '含指数与三角函数的切线方程', subject: 'math', isReserve: false });
  await db.put('reviews', {
    problemId: pid,
    round: 1,
    totalRounds: 4,
    nextDue: originalDue,
    startAt: TODAY - 3 * DAY,
    todayChecked: true,
    // r2Failed=true 避免第 3 天一次做对直接跳到第 4 轮，确保 1 → 2 的单步推进
    r2Failed: true,
    skippedRounds: [],
    history: [{ round: 1, at: NOW - DAY, result: 'pass' }],
    isReserve: false,
    inReview: true,
    reviewStatus: 'active',
    updatedAt: NOW - 1000,
  });

  const pass = await passRound(pid, NOW);
  assert.equal(pass.round, 2);
  const afterPass = await db.get('reviews', pid);
  assert.ok(afterPass.nextDue > originalDue);
  assert.ok(hasSnapshot(afterPass));
  const cloudOld = JSON.parse(JSON.stringify(afterPass));

  let event = null;
  const off = bus.on('review:changed', (p) => { event = p; });
  const undo = await undoLastCheckin('problem', pid, NOW + 1000);
  off();
  assert.equal(undo.ok, true);
  assert.ok(event && event.id === pid);

  const back = await db.get('reviews', pid);
  assert.equal(back.round, 1, 'round 2 → 1');
  assert.equal(back.nextDue, originalDue, 'nextDue 精准恢复');
  assert.equal(back.history.length, 1, '新增的打卡日志被撤销');
  assert.equal(back.inReview, true);
  assert.equal(hasSnapshot(back), false);

  const merged = mergeStore('reviews', [back], [cloudOld], null).records[0];
  assert.equal(merged.round, 1, '云端 round 2 不得顶回');
  assert.equal(merged.nextDue, originalDue);
  assert.equal(merged.history.length, 1);
});

console.log('\n[③] 重置错题 → 字段清空 + 可重新作答 + 屡错计数更新');

await t('清空后题干/配图/指纹完整保留，新答案与新错因能正常写入', async () => {
  const pid = 'e2e-problem-3';
  const problem = {
    id: pid,
    subject: 'physics',
    type: 'choice',
    title: '斜面滑块静摩擦方向',
    files: [{ id: 'e2e-img', name: 'orig.jpg' }],
    data: {
      meta: { id: pid, modules: ['斜面滑块'] },
      choice: { options: ['A', 'B', 'C', 'D'] },
      fingerprint: { subject: 'physics', leadModel: '斜面滑块', pitfalls: ['漏看光滑'] },
      reviewCards: [{ q: '锚点', a: '受力分解' }],
    },
    isReserve: false,
    updatedAt: NOW - 10000,
  };
  await db.put('problems', problem);
  await db.put('images', { id: 'e2e-img', problemId: pid, name: 'orig.jpg' });
  await db.put('reviews', {
    problemId: pid,
    round: 2,
    totalRounds: 4,
    nextDue: TODAY + DAY,
    history: [],
    updatedAt: NOW - 2000,
  });
  const oldProgress = {
    problemId: pid,
    selected: ['A', 'C'],
    revealed: true,
    mistakes: [{ qid: 'opt-A', errorType: '审题失误', label: '漏看「光滑」' }],
    decision: { mine: '卡在受力分析', prescription: '先画受力图' },
    zoomLevel: 3,
    updatedAt: NOW - 1000,
  };
  await db.put('progress', oldProgress);
  const cloudOld = JSON.parse(JSON.stringify(oldProgress));

  let event = null;
  const off = bus.on('progress:reset', (p) => { event = p; });
  const res = await resetAnswerAndMistakes(pid, NOW);
  off();
  assert.equal(res.ok, true);
  assert.ok(event && event.problemId === pid, '重置必须广播以便精析页重挂引擎');

  const cleared = await db.get('progress', pid);
  assert.deepEqual(cleared.selected, []);
  assert.equal(cleared.revealed, false);
  assert.deepEqual(cleared.mistakes, []);
  assert.deepEqual(cleared.decision, { mine: '', prescription: '' });
  assert.equal(cleared.zoomLevel, 3);
  assert.ok(Number.isFinite(cleared[ANSWER_RESET_TS_KEY]), '必须写 answerResetAt');
  assert.equal((await db.get('reviews', pid)).round, 2, '复习队列不动');

  // 重置后重新作答 + 重新勾选错因（模拟引擎 persist）
  const reanswered = {
    ...cleared,
    selected: ['B'],
    revealed: true,
    mistakes: [{ qid: 'opt-B', errorType: '概念混淆', label: '静摩擦方向判断错' }],
    decision: { mine: '重新做', prescription: '画图确认' },
    updatedAt: NOW + 1000,
  };
  await db.put('progress', reanswered);

  // 与云端「重置前」状态合并：新作答胜出，旧答案不复活
  const merged = mergeStore('progress', [reanswered], [cloudOld], null).records[0];
  assert.deepEqual(merged.selected, ['B'], '云端旧选项 A/C 不得复活');
  assert.deepEqual(merged.mistakes, [{ qid: 'opt-B', errorType: '概念混淆', label: '静摩擦方向判断错' }]);

  // 结构保留
  assert.deepEqual(await db.get('problems', pid), problem, '题干/配图/指纹/出处零改动');
  assert.ok(await db.get('images', 'e2e-img'), '配图记录仍在');

  // 空作答再次重置 → 可清空新写入的内容
  const again = await resetAnswerAndMistakes(pid, NOW + 2000);
  assert.equal(again.ok, true);
  const cleared2 = await db.get('progress', pid);
  assert.deepEqual(cleared2.selected, []);
  assert.deepEqual(cleared2.mistakes, []);
});

console.log('\n[④] 与云端旧数据合并（含缺时间戳老记录）不回弹');

await t('撤销 / 重置的时间戳压过云端旧轮次与旧错因', async () => {
  const pid = 'e2e-problem-4';
  const local = {
    problemId: pid,
    round: 1,
    nextDue: TODAY,
    history: [],
    inReview: true,
    reviewStatus: 'active',
    updatedAt: NOW,
    [REVIEW_TS_KEY]: NOW,
    clearedFields: { history: NOW },
    mistakes: [],
    selected: [],
    revealed: false,
    [ANSWER_RESET_TS_KEY]: NOW,
  };
  // 云端是老版本上传的记录：没有 updatedAt / 没有领域时间戳
  const cloud = {
    problemId: pid,
    round: 3,
    nextDue: TODAY + 7 * DAY,
    history: [{ round: 3, at: NOW - 1, result: 'pass' }],
    mistakes: [{ qid: 'opt-A', errorType: '审题失误', label: '旧错因' }],
    selected: ['A', 'C'],
    revealed: true,
  };
  const merged = mergeStore('reviews', [local], [cloud], null).records[0];
  assert.equal(merged.round, 1, '云端 round 3 不得复活');
  assert.equal(merged.nextDue, TODAY);
  assert.deepEqual(merged.history, []);

  const mergedAns = mergeStore('progress', [local], [cloud], null).records[0];
  assert.deepEqual(mergedAns.mistakes, [], '云端旧错因不得复活');
  assert.deepEqual(mergedAns.selected, []);
  assert.equal(mergedAns.revealed, false);
});

console.log(`\n通过 ${pass} 项断言\n`);
